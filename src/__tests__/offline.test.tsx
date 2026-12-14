import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { render } from "ink-testing-library";
import { NtError, OFFLINE_MESSAGE } from "../notion/client.js";

process.env.NT_FX = "off";
const schema = {
  dataSourceId: "ds",
  titleProp: "Task name",
  statusProp: "Status",
  fetchedAt: 0,
  props: [
    { name: "Task name", type: "title" },
    { name: "Status", type: "status", options: [{ name: "To Do" }, { name: "Done" }] },
  ],
};
vi.mock("../notion/schema.js", () => ({
  getSchema: vi.fn().mockRejectedValue(new (class extends Error {})("x")),
  getCachedSchemaSync: vi.fn(() => schema),
}));
vi.mock("../notion/queries.js", () => ({
  pingNotion: vi.fn(async () => {}),
  queryAllTasks: vi.fn(),
  updateTask: vi.fn(),
  getTask: vi.fn(),
  trashTask: vi.fn(),
  createTask: vi.fn(),
}));
vi.mock("../lib/taskcache.js", () => ({
  saveTasksCache: vi.fn(),
  readTasksCache: vi.fn(() => ({
    savedAt: new Date(2026, 11, 13, 9, 30).getTime(),
    tasks: [{ id: "1", url: "u", title: "Cached task", status: "To Do", values: { Status: { type: "select", value: "To Do" } } }],
  })),
}));

const flush = () => new Promise((r) => setTimeout(r, 30));

describe("offline start", () => {
  it("shows the last saved list read-only and refuses edits", async () => {
    const { getSchema } = await import("../notion/schema.js");
    vi.mocked(getSchema).mockRejectedValue(new NtError(OFFLINE_MESSAGE, "offline"));
    const { updateTask } = await import("../notion/queries.js");
    const { App } = await import("../ui/App.js");
    const { lastFrame, stdin } = render(createElement(App));
    await flush();
    const frame = lastFrame() ?? "";
    expect(frame).toContain("Cached task");
    expect(frame).toContain("offline · saved 09:30");
    stdin.write("d");
    await flush();
    expect(updateTask).not.toHaveBeenCalled();
    expect(lastFrame() ?? "").toContain("read-only");
  });
});
