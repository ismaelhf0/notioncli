import { describe, it, expect } from "vitest";
import { coerceToProperty } from "../lib/coerce.js";
import { PropSchema } from "../notion/types.js";

const status: PropSchema = {
  name: "Status",
  type: "status",
  options: [{ name: "To Do" }, { name: "In progress" }, { name: "Done" }],
};
const priority: PropSchema = {
  name: "Priority",
  type: "select",
  options: [{ name: "High" }, { name: "Low" }],
};
const types: PropSchema = {
  name: "Task type",
  type: "multi_select",
  options: [{ name: "Bug" }, { name: "Admin" }],
};
const due: PropSchema = { name: "Due date", type: "date" };

describe("coerceToProperty keys by property name", () => {
  it("status payload is keyed by the property name", () => {
    expect(coerceToProperty(status, "prog")).toEqual({
      Status: { status: { name: "In progress" } },
    });
  });
  it("select keyed by name", () => {
    expect(coerceToProperty(priority, "hi")).toEqual({ Priority: { select: { name: "High" } } });
  });
  it("multi_select keyed by name", () => {
    expect(coerceToProperty(types, "bug, admin")).toEqual({
      "Task type": { multi_select: [{ name: "Bug" }, { name: "Admin" }] },
    });
  });
  it("date keyed by name", () => {
    expect(coerceToProperty(due, "2026-01-02")).toEqual({
      "Due date": { date: { start: "2026-01-02" } },
    });
  });
  it("never produces a top-level 'status'/'select' key", () => {
    const out = coerceToProperty(status, "done");
    expect(Object.keys(out)).toEqual(["Status"]);
  });
});
