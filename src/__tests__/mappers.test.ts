import { describe, it, expect } from "vitest";
import { parseSchema } from "../notion/schema.js";
import { mapPage, isDoneStatus, mapPropValue } from "../notion/mappers.js";

const RAW_PROPS = {
  "Task name": { type: "title" },
  Status: {
    type: "status",
    status: { options: [{ id: "1", name: "In progress" }, { id: "2", name: "Done" }] },
  },
  Priority: { type: "select", select: { options: [{ id: "h", name: "High" }] } },
  client: { type: "select", select: { options: [{ id: "a", name: "acme" }] } },
  "Task type": {
    type: "multi_select",
    multi_select: { options: [{ id: "c", name: "Client Work" }, { id: "b", name: "🐞 Bug" }] },
  },
  "Due date": { type: "date" },
  "Effort level": { type: "select", select: { options: [{ id: "s", name: "Small" }] } },
  Description: { type: "rich_text" },
};

const schema = parseSchema("ds-1", RAW_PROPS as any);

describe("parseSchema", () => {
  it("identifies title and status props", () => {
    expect(schema.titleProp).toBe("Task name");
    expect(schema.statusProp).toBe("Status");
  });
  it("captures options", () => {
    const prio = schema.props.find((p) => p.name === "Priority");
    expect(prio?.options?.map((o) => o.name)).toEqual(["High"]);
    const tt = schema.props.find((p) => p.name === "Task type");
    expect(tt?.options?.map((o) => o.name)).toContain("🐞 Bug");
  });
});

describe("isDoneStatus", () => {
  it("treats Done and completed as done", () => {
    expect(isDoneStatus("Done")).toBe(true);
    expect(isDoneStatus("completed")).toBe(true);
    expect(isDoneStatus("COMPLETED")).toBe(true);
    expect(isDoneStatus("In progress")).toBe(false);
    expect(isDoneStatus(null)).toBe(false);
  });
});

describe("mapPropValue", () => {
  it("maps each type", () => {
    expect(mapPropValue({ type: "select", select: { name: "High" } })).toEqual({
      type: "select",
      value: "High",
    });
    expect(mapPropValue({ type: "multi_select", multi_select: [{ name: "A" }, { name: "B" }] })).toEqual({
      type: "multi_select",
      values: ["A", "B"],
    });
    expect(mapPropValue({ type: "checkbox", checkbox: true })).toEqual({ type: "checkbox", value: true });
    expect(mapPropValue({ type: "number", number: 3 })).toEqual({ type: "number", value: 3 });
  });
});

describe("mapPage", () => {
  const page = {
    id: "abc",
    url: "https://notion.so/abc",
    properties: {
      "Task name": { type: "title", title: [{ plain_text: "Fix login" }] },
      Status: { type: "status", status: { name: "In progress" } },
      Priority: { type: "select", select: { name: "High" } },
      client: { type: "select", select: { name: "acme" } },
      "Task type": { type: "multi_select", multi_select: [{ name: "🐞 Bug" }] },
      "Due date": { type: "date", date: { start: "2026-10-01" } },
      "Effort level": { type: "select", select: null },
      Description: { type: "rich_text", rich_text: [{ plain_text: "the thing" }] },
    },
  };

  it("maps title, status, and values", () => {
    const t = mapPage(page as any, schema);
    expect(t.title).toBe("Fix login");
    expect(t.status).toBe("In progress");
    expect(t.values["Priority"]).toEqual({ type: "select", value: "High" });
    expect(t.values["Due date"]).toEqual({ type: "date", start: "2026-10-01", end: null });
    expect(t.values["Task type"]).toEqual({ type: "multi_select", values: ["🐞 Bug"] });
  });

  it("falls back to untitled", () => {
    const t = mapPage({ id: "x", properties: { "Task name": { type: "title", title: [] } } } as any, schema);
    expect(t.title).toBe("(untitled)");
  });
});
