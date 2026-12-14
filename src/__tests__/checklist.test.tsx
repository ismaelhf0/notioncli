import { describe, it, expect, vi, beforeEach } from "vitest";
import { createElement } from "react";
import { render } from "ink-testing-library";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "nt-test-"));
process.env.NT_FX = "off";

vi.mock("../notion/schema.js", () => ({
  getSchema: vi.fn().mockResolvedValue({
    dataSourceId: "ds",
    titleProp: "Task name",
    statusProp: "Status",
    fetchedAt: Date.now(),
    props: [
      { name: "Task name", type: "title" },
      { name: "Status", type: "status", options: [{ name: "To Do" }, { name: "Done" }] },
    ],
  }),
}));
vi.mock("../notion/queries.js", () => ({
  pingNotion: vi.fn(async () => {}),
  queryAllTasks: vi.fn(async () => [
    {
      id: "1",
      url: "u/1",
      title: "First task",
      status: "To Do",
      values: { "Task name": { type: "text", text: "First task" }, Status: { type: "select", value: "To Do" } },
    },
  ]),
  updateTask: vi.fn(),
  createTask: vi.fn(),
  trashTask: vi.fn(),
  getTask: vi.fn(),
}));
vi.mock("../lib/taskcache.js", () => ({ saveTasksCache: vi.fn(), readTasksCache: vi.fn(() => null) }));

// Fake page body: what Notion "has", so re-checks see earlier writes.
type Item = { id: string; text: string; checked: boolean; plain: boolean; trashed?: boolean };
const page = { items: [] as Item[], next: 100 };
const live = () => page.items.filter((i) => !i.trashed).map(({ trashed: _t, ...i }) => ({ ...i }));
vi.mock("../notion/blocks.js", async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    listTodos: vi.fn(async () => live()),
    getTodo: vi.fn(async (id: string) => live().find((i) => i.id === id) ?? null),
    setTodoChecked: vi.fn(async (id: string, checked: boolean) => {
      page.items.find((i) => i.id === id)!.checked = checked;
    }),
    setTodoText: vi.fn(async (id: string, text: string) => {
      page.items.find((i) => i.id === id)!.text = text;
    }),
    addTodo: vi.fn(async (_page: string, text: string, after?: string) => {
      const item = { id: `b${page.next++}`, text, checked: false, plain: true };
      const at = after ? page.items.findIndex((i) => i.id === after) + 1 : page.items.length;
      page.items.splice(at, 0, item);
      return { ...item };
    }),
    trashTodo: vi.fn(async (id: string, inTrash: boolean) => {
      page.items.find((i) => i.id === id)!.trashed = inTrash;
    }),
  };
});

const flush = () => new Promise((r) => setTimeout(r, 20));
async function waitFor(lastFrame: () => string | undefined, text: string) {
  for (let i = 0; i < 100; i++) {
    if ((lastFrame() ?? "").includes(text)) return flush();
    await flush();
  }
}
const DOWN = "\u001b[B";

async function openTask() {
  const { App } = await import("../ui/App.js");
  const r = render(createElement(App));
  await waitFor(r.lastFrame, "First task");
  r.stdin.write("2"); // list view
  await flush();
  r.stdin.write("\r"); // task view
  await waitFor(r.lastFrame, "CHECKLIST");
  return r;
}

describe("checklist in the task view", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    page.items = [
      { id: "b1", text: "write the brief", checked: true, plain: true },
      { id: "b2", text: "send to client", checked: false, plain: true },
      { id: "b3", text: "**bold** item", checked: false, plain: false },
    ];
  });

  it("loads the page's to-dos with progress", async () => {
    const { lastFrame } = await openTask();
    await waitFor(lastFrame, "send to client");
    const f = lastFrame() ?? "";
    expect(f).toContain("☑");
    expect(f).toContain("write the brief");
    expect(f).toContain("☐");
    expect(f).toContain("1/3");
  });

  it("space ticks an item (saved), u unticks it", async () => {
    const blocks = await import("../notion/blocks.js");
    const { lastFrame, stdin } = await openTask();
    await waitFor(lastFrame, "send to client");
    // fields: Name, Status → items start at the 3rd row
    for (let i = 0; i < 3; i++) {
      stdin.write(DOWN);
      await flush();
    }
    stdin.write(" ");
    await waitFor(lastFrame, "2/3");
    await flush();
    expect(blocks.setTodoChecked).toHaveBeenLastCalledWith("b2", true);
    expect(page.items[1].checked).toBe(true);
    stdin.write("u");
    await waitFor(lastFrame, "1/3");
    await flush();
    expect(blocks.setTodoChecked).toHaveBeenLastCalledWith("b2", false);
    expect(page.items[1].checked).toBe(false);
  });

  it("does not overwrite an item ticked on the web meanwhile", async () => {
    const blocks = await import("../notion/blocks.js");
    const { lastFrame, stdin } = await openTask();
    await waitFor(lastFrame, "send to client");
    for (let i = 0; i < 3; i++) {
      stdin.write(DOWN);
      await flush();
    }
    page.items[1].checked = true; // someone ticked it in Notion
    stdin.write(" "); // we'd tick it too, from the stale view
    await waitFor(lastFrame, "changed in Notion");
    expect(blocks.setTodoChecked).not.toHaveBeenCalled();
    expect(lastFrame() ?? "").toContain("2/3"); // now shows Notion's state
  });

  it("a adds items after the selected one, enter keeps adding; u removes the last", async () => {
    const blocks = await import("../notion/blocks.js");
    const { lastFrame, stdin } = await openTask();
    await waitFor(lastFrame, "send to client");
    stdin.write(DOWN);
    await flush();
    stdin.write(DOWN);
    await flush(); // on "write the brief"
    stdin.write("a");
    await waitFor(lastFrame, "new item");
    for (const ch of "call") stdin.write(ch);
    await flush();
    stdin.write("\r");
    await waitFor(lastFrame, "/4");
    for (const ch of "pay") stdin.write(ch);
    await flush();
    stdin.write("\r");
    await waitFor(lastFrame, "/5");
    stdin.write("\u001b"); // esc stops adding
    await flush();
    expect(blocks.addTodo).toHaveBeenNthCalledWith(1, "1", "call", "b1");
    expect(blocks.addTodo).toHaveBeenNthCalledWith(2, "1", "pay", "b100");
    expect(live().map((i) => i.text)).toEqual(["write the brief", "call", "pay", "send to client", "**bold** item"]);
    stdin.write("u");
    await waitFor(lastFrame, "/4");
    await flush();
    expect(live().map((i) => i.text)).not.toContain("pay");
  });

  it("x deletes an item, u restores it in place", async () => {
    const { lastFrame, stdin } = await openTask();
    await waitFor(lastFrame, "send to client");
    for (let i = 0; i < 3; i++) {
      stdin.write(DOWN);
      await flush();
    }
    stdin.write("x");
    await waitFor(lastFrame, "deleted");
    await flush();
    expect(live().map((i) => i.id)).toEqual(["b1", "b3"]);
    expect(lastFrame() ?? "").not.toContain("☐ send to client");
    stdin.write("u");
    await waitFor(lastFrame, "send to client");
    await flush();
    expect(live().map((i) => i.id)).toEqual(["b1", "b2", "b3"]);
  });

  it("e edits plain text; formatted items are refused", async () => {
    const blocks = await import("../notion/blocks.js");
    const { lastFrame, stdin } = await openTask();
    await waitFor(lastFrame, "send to client");
    for (let i = 0; i < 3; i++) {
      stdin.write(DOWN);
      await flush();
    }
    stdin.write("e");
    await flush();
    stdin.write("!");
    await flush();
    stdin.write("\r");
    await waitFor(lastFrame, "send to client!");
    await flush();
    expect(blocks.setTodoText).toHaveBeenLastCalledWith("b2", "send to client!");
    stdin.write(DOWN);
    await flush();
    stdin.write("e");
    await flush();
    stdin.write("x");
    await flush();
    stdin.write("\r");
    await waitFor(lastFrame, "formatting");
    expect(blocks.setTodoText).toHaveBeenCalledTimes(1);
  });
});

describe("checklist helpers", () => {
  it("mapTodo: plain vs formatted, sanitized, skips trashed and non to-dos", async () => {
    const { mapTodo } = await import("../notion/blocks.js");
    const rt = (content: string, extra: any = {}) => ({
      type: "text",
      plain_text: content,
      text: { content, link: null },
      annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: "default" },
      ...extra,
    });
    expect(mapTodo({ id: "a", type: "to_do", to_do: { rich_text: [rt("hi\u001b[31m\nthere")], checked: true } })).toEqual({
      id: "a",
      text: "hi[31m there",
      checked: true,
      plain: true,
    });
    const bold = rt("b");
    bold.annotations.bold = true;
    expect(mapTodo({ id: "b", type: "to_do", to_do: { rich_text: [bold], checked: false } })?.plain).toBe(false);
    expect(mapTodo({ id: "c", type: "to_do", to_do: { rich_text: [rt("l", { text: { content: "l", link: { url: "x" } } })] } })?.plain).toBe(false);
    expect(mapTodo({ id: "d", type: "paragraph", paragraph: {} })).toBeNull();
    expect(mapTodo({ id: "e", type: "to_do", in_trash: true, to_do: { rich_text: [] } })).toBeNull();
  });

  it("cleanTodoText trims, strips control chars and caps length", async () => {
    const { cleanTodoText } = await import("../ui/useChecklist.js");
    expect(cleanTodoText("  a\u0007b\nc  ")).toBe("ab c");
    expect(cleanTodoText("x".repeat(3000)).length).toBe(2000);
  });

  it("progressBar and windowStart", async () => {
    const { progressBar, windowStart } = await import("../ui/TaskDetail.js");
    expect(progressBar(1, 4, 8)).toBe("▰▰▱▱▱▱▱▱");
    expect(progressBar(0, 0)).toBe("");
    expect(windowStart(0, 50, 10)).toBe(0);
    expect(windowStart(25, 50, 10)).toBe(20);
    expect(windowStart(49, 50, 10)).toBe(40);
    expect(windowStart(3, 5, 10)).toBe(0);
  });
});
