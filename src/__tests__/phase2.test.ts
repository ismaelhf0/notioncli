import { describe, expect, it } from "vitest";
import { listLayout } from "../ui/TaskList.js";
import { formFields } from "../ui/AddForm.js";
import { buildPayload, chunkText, localFromPayload, restorePayload, editText } from "../lib/values.js";
import { formatDate } from "../lib/display.js";
import { Schema } from "../notion/types.js";

const schema: Schema = {
  dataSourceId: "ds",
  titleProp: "Task name",
  statusProp: "Status",
  fetchedAt: 0,
  props: [
    { name: "Description", type: "rich_text" },
    { name: "Task name", type: "title" },
    { name: "Due date", type: "date" },
    { name: "Status", type: "status", options: [{ name: "To Do" }, { name: "Done" }] },
    { name: "Effort level", type: "select", options: [{ name: "Small" }] },
    { name: "Assignee", type: "people" },
    { name: "Last edited time", type: "last_edited_time" },
  ],
};

describe("listLayout", () => {
  it("shows every column on a wide terminal", () => {
    const L = listLayout(160, 2);
    expect(L.prio && L.client && L.due && L.status).toBeTruthy();
    expect(L.title).toBeGreaterThanOrEqual(16);
  });
  it("drops priority, then client, then due as the terminal narrows; never wraps", () => {
    for (const w of [40, 60, 70, 80, 100, 120, 200]) {
      const L = listLayout(w, 2);
      const used = 2 + 1 + 2 + 1 + L.title + [L.status, L.prio, L.client, L.due].filter(Boolean).reduce((a, x) => a + x + 1, 0);
      expect(used).toBeLessThanOrEqual(w);
      expect(L.status).toBeGreaterThan(0);
    }
    expect(listLayout(66, 2).prio).toBe(0);
    expect(listLayout(50, 2).client).toBe(0);
  });
});

describe("formFields", () => {
  it("builds the add form from the live schema: title first, options next, read-only skipped", () => {
    const names = formFields(schema).map((f) => f.label);
    expect(names[0]).toBe("Name");
    expect(names).toContain("Effort level");
    expect(names).toContain("Status");
    expect(names).not.toContain("Assignee");
    expect(names).not.toContain("Last edited time");
    expect(names.indexOf("Status")).toBeLessThan(names.indexOf("Due date"));
    expect(names.indexOf("Due date")).toBeLessThan(names.indexOf("Description"));
  });
});

describe("field values", () => {
  const prop = (name: string) => schema.props.find((p) => p.name === name)!;
  it("empty input clears clearable fields and refuses to clear the title", () => {
    expect(buildPayload(prop("Due date"), "  ")).toEqual({ date: null });
    expect(buildPayload(prop("Description"), "")).toEqual({ rich_text: [] });
    expect(() => buildPayload(prop("Task name"), "")).toThrow(/can't be empty/);
  });
  it("splits long text under Notion's 2000-character limit", () => {
    const parts = chunkText("x".repeat(4500));
    expect(parts.map((p) => p.text.content.length)).toEqual([2000, 2000, 500]);
    expect(buildPayload(prop("Description"), "y".repeat(2500))).toEqual({ rich_text: chunkText("y".repeat(2500)) });
  });
  it("round-trips text and dates through undo", () => {
    const prevText = { type: "text" as const, text: "old desc" };
    expect(localFromPayload("rich_text", restorePayload("rich_text", prevText))).toEqual(prevText);
    const prevDate = { type: "date" as const, start: "2026-01-02", end: null };
    expect(localFromPayload("date", restorePayload("date", prevDate))).toEqual(prevDate);
    expect(restorePayload("date", { type: "date", start: null, end: null })).toEqual({ date: null });
  });
  it("pre-fills editors the way you'd type the value", () => {
    expect(editText({ type: "date", start: "2026-08-06T10:00:00.000Z", end: null })).toBe("2026-08-06");
    expect(editText({ type: "multi_select", values: ["A", "B"] })).toBe("A, B");
  });
});

describe("formatDate", () => {
  it("keeps plain dates and shows date-times in local time without the ISO noise", () => {
    expect(formatDate("2026-08-06")).toBe("2026-08-06");
    expect(formatDate("2026-12-13T22:10:00.000Z")).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });
});
