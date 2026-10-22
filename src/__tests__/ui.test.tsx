import { describe, it, expect, vi, beforeEach } from "vitest";
import { createElement } from "react";
import { render } from "ink-testing-library";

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

vi.mock("../notion/queries.js", () => ({
  queryAllTasks: vi.fn().mockResolvedValue([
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
  ]),
  updateTask: vi.fn(),
  createTask: vi.fn(),
}));

const flush = () => new Promise((r) => setTimeout(r, 20));

describe("App (Ink)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("mounts and renders the task list", async () => {
    const { App } = await import("../ui/App.js");
    const { lastFrame } = render(createElement(App));
    await flush();
    const frame = lastFrame() ?? "";
    expect(frame).toContain("nt");
    expect(frame).toContain("First task");
    expect(frame).toContain("1 shown");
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
    await flush();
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
    await flush();
    stdin.write("b");
    await flush();
    const frame = lastFrame() ?? "";
    // column headers are status names with counts
    expect(frame).toContain("To Do");
    expect(frame).toContain("Done");
    expect(frame).toContain("list"); // footer hint for board mode
  });
});
