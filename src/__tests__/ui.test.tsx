import { describe, it, expect, vi, beforeEach } from "vitest";
import { createElement } from "react";
import { render } from "ink-testing-library";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Own config dir per test file: files run in parallel and settings are shared state.
process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "nt-test-"));

// disable retro animation timers for deterministic, handle-free tests
process.env.NT_FX = "off";

// Mock the network layer so the UI mounts without touching Notion.
vi.mock("../notion/schema.js", () => ({
  getSchema: vi.fn().mockResolvedValue({
    dataSourceId: "ds",
    titleProp: "Task name",
    statusProp: "Status",
    fetchedAt: Date.now(),
    props: [
      { name: "Task name", type: "title" },
      { name: "Status", type: "status", options: [{ name: "To Do" }, { name: "Done" }] },
      { name: "Priority", type: "select", options: [{ name: "High" }] },
      { name: "client", type: "select", options: [{ name: "globex" }, { name: "acme" }] },
      { name: "Due date", type: "date" },
    ],
  }),
}));

// A tiny fake Notion: remembers what was written so reads see it.
const fixture = () => [
  {
    id: "1",
    url: "u/1",
    title: "First task",
    status: "To Do",
    values: {
      "Task name": { type: "text", text: "First task" },
      Status: { type: "select", value: "To Do" },
      Priority: { type: "select", value: "High" },
      client: { type: "select", value: "globex" },
      "Due date": { type: "date", start: "2020-01-01", end: null },
    },
  },
];
const remote = { tasks: fixture() as any[] };

vi.mock("../notion/queries.js", () => ({
  pingNotion: vi.fn(async () => {}),
  queryAllTasks: vi.fn(async () => structuredClone(remote.tasks)),
  updateTask: vi.fn(async (id: string, props: Record<string, any>) => {
    const t = remote.tasks.find((x) => x.id === id);
    const { localFromPayload } = await import("../lib/values.js");
    for (const [name, payload] of Object.entries(props)) {
      const type = Object.keys(payload)[0];
      t.values[name] = localFromPayload(type, payload);
      if (name === "Status") t.status = t.values[name].value;
      if (name === "Task name") t.title = t.values[name].text;
    }
    return structuredClone(t);
  }),
  createTask: vi.fn(),
  trashTask: vi.fn(),
  getTask: vi.fn(async (id: string) => structuredClone(remote.tasks.find((x) => x.id === id))),
}));

// keep tests away from the real ~/.config/nt task cache
vi.mock("../lib/taskcache.js", () => ({ saveTasksCache: vi.fn(), readTasksCache: vi.fn(() => null) }));

const flush = () => new Promise((r) => setTimeout(r, 20));
/** Wait (up to 2s) until the frame shows `text`: avoids timing flakes under load. */
async function waitFor(lastFrame: () => string | undefined, text: string) {
  for (let i = 0; i < 100; i++) {
    if ((lastFrame() ?? "").includes(text)) {
      await flush(); // let the new screen attach its key handlers
      return;
    }
    await flush();
  }
}

describe("App (Ink)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    remote.tasks = fixture();
  });

  it("mounts and renders the task list", async () => {
    const { App } = await import("../ui/App.js");
    const { lastFrame } = render(createElement(App));
    await flush();
    const frame = lastFrame() ?? "";
    expect(frame).toContain("nt");
    expect(frame).toContain("First task");
    expect(frame).toContain("1 open");
  });

  it("shows the keybinding footer", async () => {
    const { App } = await import("../ui/App.js");
    const { lastFrame } = render(createElement(App));
    await flush();
    expect(lastFrame() ?? "").toContain("done");
  });

  it("opens the inline option picker on right-arrow then enter", async () => {
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("[C"); // right arrow -> select first editable column (Status)
    await flush();
    stdin.write("\r"); // enter -> open picker
    await flush();
    const frame = lastFrame() ?? "";
    expect(frame).toContain("Set Status");
    expect(frame).toContain("To Do");
  });

  it("switches to the kanban board with 'b' and shows status columns", async () => {
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("b");
    await flush();
    const frame = lastFrame() ?? "";
    // column headers are status names with counts
    expect(frame).toContain("To Do");
    expect(frame).toContain("Done");
    expect(frame).toContain("list"); // footer hint for board mode
  });

  it("d marks done, u puts the previous status back in Notion", async () => {
    const { updateTask } = await import("../notion/queries.js");
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("d");
    await flush();
    expect(updateTask).toHaveBeenLastCalledWith("1", { Status: { status: { name: "Done" } } }, expect.anything());
    expect(lastFrame() ?? "").toContain("u undo");
    stdin.write("u");
    await flush();
    expect(updateTask).toHaveBeenLastCalledWith("1", { Status: { status: { name: "To Do" } } }, expect.anything());
    expect(lastFrame() ?? "").toContain("First task");
    expect(lastFrame() ?? "").toContain("undone");
  });

  it("a failed save puts back only that task's field", async () => {
    const { updateTask } = await import("../notion/queries.js");
    vi.mocked(updateTask).mockRejectedValueOnce(new Error("boom"));
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("d");
    await flush();
    const frame = lastFrame() ?? "";
    expect(frame).toContain("Not saved");
    expect(frame).toContain("First task"); // back in the open list
  });

  it("u with nothing to undo says so and writes nothing", async () => {
    const { updateTask } = await import("../notion/queries.js");
    const { App } = await import("../ui/App.js");
    const { stdin, lastFrame } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("u");
    await flush();
    expect(updateTask).not.toHaveBeenCalled();
    expect(lastFrame() ?? "").toContain("nothing to undo");
  });

  it("? shows the help screen and any key closes it", async () => {
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("?");
    await flush();
    expect(lastFrame() ?? "").toContain("undo last change");
    stdin.write("x");
    await flush();
    expect(lastFrame() ?? "").toContain("First task");
  });

  it("c opens a client picker with open-task counts", async () => {
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("c");
    await flush();
    const frame = lastFrame() ?? "";
    expect(frame).toContain("Filter by client");
    expect(frame).toMatch(/globex\s+1 open/);
    expect(frame).toContain("every client");
    expect(frame).toMatch(/acme\s+0 open/);
  });

  it("esc in search clears the query", async () => {
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("/");
    await flush();
    stdin.write("zzz");
    await flush();
    expect(lastFrame() ?? "").toContain("0 open");
    stdin.write("\x1b");
    await flush();
    expect(lastFrame() ?? "").toContain("1 open");
  });

  it("task view edits a field and saves it to Notion", async () => {
    const { updateTask } = await import("../notion/queries.js");
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("\r"); // open task
    await waitFor(lastFrame, "Name");
    expect(lastFrame() ?? "").toContain("Name");
    stdin.write("e"); // edit Name (first field)
    await flush();
    stdin.write("!");
    await flush();
    stdin.write("\r");
    await flush();
    expect(updateTask).toHaveBeenLastCalledWith(
      "1",
      { "Task name": { title: [{ type: "text", text: { content: "First task!" } }] } },
      expect.anything(),
    );
    expect(lastFrame() ?? "").toContain("First task!");
  });

  it("x asks first, y moves the task to trash, u restores it", async () => {
    const { trashTask } = await import("../notion/queries.js");
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("x");
    await flush();
    expect(lastFrame() ?? "").toContain("to Notion trash?");
    stdin.write("n"); // cancel
    await flush();
    expect(trashTask).not.toHaveBeenCalled();
    stdin.write("x");
    await flush();
    stdin.write("y");
    await flush();
    expect(trashTask).toHaveBeenLastCalledWith("1", true);
    expect(lastFrame() ?? "").toContain("0 open");
    stdin.write("u");
    await flush();
    expect(trashTask).toHaveBeenLastCalledWith("1", false);
    expect(lastFrame() ?? "").toContain("First task");
  });

  it("refuses to overwrite a field someone changed in Notion meanwhile", async () => {
    const { getTask, updateTask } = await import("../notion/queries.js");
    vi.mocked(getTask).mockResolvedValueOnce({
      id: "1",
      url: "u/1",
      title: "First task",
      status: "Done",
      values: { "Task name": { type: "text", text: "First task" }, Status: { type: "select", value: "Done" } },
    } as never);
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("d"); // we think it's To Do, but Notion already says Done
    await flush();
    expect(updateTask).not.toHaveBeenCalled();
    expect(lastFrame() ?? "").toContain("was changed in Notion");
  });

  it("t filters to due today/overdue, v cycles the sort", async () => {
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("t");
    await flush();
    expect(lastFrame() ?? "").toContain("due≤today");
    expect(lastFrame() ?? "").toContain("First task"); // due 2020 = overdue
    stdin.write("v");
    await flush();
    expect(lastFrame() ?? "").toContain("sort:priority");
  });

  it("picks up changes made in Notion on the background refresh, keeping the cursor", async () => {
    vi.useFakeTimers({ toFake: ["setInterval"] });
    try {
      const { App } = await import("../ui/App.js");
      const { lastFrame } = render(createElement(App));
      await flush();
      remote.tasks[0].title = "Renamed in Notion";
      remote.tasks[0].values["Task name"] = { type: "text", text: "Renamed in Notion" };
      vi.advanceTimersByTime(61_000);
      await flush();
      expect(lastFrame() ?? "").toContain("Renamed in Notion");
    } finally {
      vi.useRealTimers();
    }
  });

  it(", opens settings; changing the default sort saves it", async () => {
    const { loadSettings, resetSettingsCache } = await import("../settings.js");
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write(",");
    await flush();
    const frame = lastFrame() ?? "";
    expect(frame).toContain("settings");
    expect(frame).toContain("Default sort");
    expect(frame).toContain("more"); // scrolls on a 24-row terminal
    // Theme row is first; move to "Default sort" (theme + 4 effects = 5 rows down)
    for (let i = 0; i < 5; i++) {
      stdin.write("\x1b[B");
      await flush();
    }
    stdin.write("\x1b[C"); // → next value
    await flush();
    expect(lastFrame() ?? "").toContain("‹ priority ›");
    resetSettingsCache();
    expect(loadSettings().defaultSort).toBe("priority");
    const { saveSettings, DEFAULTS } = await import("../settings.js");
    saveSettings({ ...DEFAULTS });
    stdin.write("\x1b"); // close
    await flush();
    expect(lastFrame() ?? "").toContain("First task");
  });

  it("asks before Done when that setting is on", async () => {
    const { saveSettings, DEFAULTS } = await import("../settings.js");
    saveSettings({ ...DEFAULTS, confirmDone: true });
    const { updateTask } = await import("../notion/queries.js");
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("d");
    await flush();
    expect(lastFrame() ?? "").toContain("Done?");
    expect(updateTask).not.toHaveBeenCalled();
    stdin.write("y");
    await flush();
    expect(updateTask).toHaveBeenCalled();
    saveSettings({ ...DEFAULTS });
  });

  it("the bottom message clears itself after a few seconds", async () => {
    const { NOTICE_MS } = await import("../ui/useTasks.js");
    const saved = { ...NOTICE_MS };
    Object.assign(NOTICE_MS, { info: 60, undo: 60, error: 60 }); // shorten for the test
    try {
      const { App } = await import("../ui/App.js");
      const { lastFrame, stdin } = render(createElement(App));
      await waitFor(lastFrame, "First task");
      stdin.write("u"); // "nothing to undo"
      await flush();
      expect(lastFrame() ?? "").toContain("nothing to undo");
      await new Promise((r) => setTimeout(r, 150));
      expect(lastFrame() ?? "").not.toContain("nothing to undo");
      expect(lastFrame() ?? "").toContain("? help"); // normal footer is back
    } finally {
      Object.assign(NOTICE_MS, saved);
    }
  });

  it("esc hides the bottom message right away", async () => {
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("d");
    await flush();
    expect(lastFrame() ?? "").toContain("u undo");
    stdin.write("\x1b");
    await flush();
    expect(lastFrame() ?? "").not.toContain("→ Done");
    expect(lastFrame() ?? "").toContain("? help");
  });

  it("4 opens the calendar on this month; < > move a task a day (undo restores)", async () => {
    const { todayISO, addDays } = await import("../lib/dates.js");
    const { monthTitle } = await import("../lib/calendar.js");
    const today = todayISO();
    remote.tasks[0].values["Due date"] = { type: "date", start: today, end: null };
    const { updateTask } = await import("../notion/queries.js");
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("4");
    await waitFor(lastFrame, monthTitle(today));
    expect(lastFrame() ?? "").toContain(monthTitle(today));
    stdin.write("\r"); // into the day's tasks
    await flush();
    stdin.write(">");
    await waitFor(lastFrame, "u undo");
    expect(updateTask).toHaveBeenLastCalledWith(
      "1",
      { "Due date": { date: { start: addDays(today, 1), end: null } } },
      expect.anything(),
    );
    stdin.write("u");
    await flush();
    await flush();
    expect(remote.tasks[0].values["Due date"].start).toBe(today);
  });

  it("task view opened from the calendar goes back to the calendar", async () => {
    const { todayISO } = await import("../lib/dates.js");
    const { monthTitle } = await import("../lib/calendar.js");
    remote.tasks[0].values["Due date"] = { type: "date", start: todayISO(), end: null };
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("4");
    await flush();
    stdin.write("\r");
    await flush();
    stdin.write("\r"); // open the task
    await waitFor(lastFrame, "Name");
    stdin.write("\x1b");
    await waitFor(lastFrame, monthTitle(todayISO()));
    expect(lastFrame() ?? "").toContain(monthTitle(todayISO()));
  });

  it("1 shows the dashboard; tab cycles back to the list", async () => {
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("1");
    await waitFor(lastFrame, "overdue");
    const frame = lastFrame() ?? "";
    expect(frame).toContain("FOCUS");
    expect(frame).toContain("First task"); // overdue since 2020
    stdin.write("\t");
    await waitFor(lastFrame, "TASK");
    expect(lastFrame() ?? "").toContain("TASK");
  });
  it("tab from the list goes to the board (not back to view 1)", async () => {
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    stdin.write("\t");
    await waitFor(lastFrame, "move card");
    expect(lastFrame() ?? "").toContain("move card"); // board footer
  });

  it("header light: online, offline after a failed save, back online on the next check", async () => {
    const { NtError, OFFLINE_MESSAGE } = await import("../notion/client.js");
    const { getTask, pingNotion } = await import("../notion/queries.js");
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await waitFor(lastFrame, "First task");
    expect(lastFrame() ?? "").toContain("● online");
    // only intervals are faked: the connection check runs on one
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      vi.mocked(getTask).mockRejectedValueOnce(new NtError(OFFLINE_MESSAGE, "offline"));
      stdin.write("d");
      await waitFor(lastFrame, "● offline");
      expect(lastFrame() ?? "").toContain("● offline");
      expect(pingNotion).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(10_000); // offline: checks every 10 s
      expect(pingNotion).toHaveBeenCalledTimes(1);
      await waitFor(lastFrame, "● online");
      expect(lastFrame() ?? "").toContain("● online");
    } finally {
      vi.useRealTimers();
    }
  });
});
