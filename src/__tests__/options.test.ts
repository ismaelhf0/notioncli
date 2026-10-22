import { describe, it, expect } from "vitest";
import { matchOption, OptionMatchError, slugifyProp } from "../lib/options.js";

const STATUS = [
  "Not started",
  "To Do",
  "in negociations",
  "In progress",
  "waiting for validation",
  "Done",
  "completed",
];

describe("matchOption", () => {
  it("matches exact case-insensitively", () => {
    expect(matchOption("done", STATUS)).toBe("Done");
    expect(matchOption("In Progress", STATUS)).toBe("In progress");
  });
  it("prefix matches", () => {
    expect(matchOption("wait", STATUS)).toBe("waiting for validation");
    expect(matchOption("hi", ["High", "Medium", "Low"])).toBe("High");
  });
  it("substring matches when unique", () => {
    expect(matchOption("negoc", STATUS)).toBe("in negociations");
  });
  it("throws with valid list on no match", () => {
    expect(() => matchOption("zzz", STATUS)).toThrow(OptionMatchError);
    try {
      matchOption("zzz", STATUS);
    } catch (e) {
      expect((e as OptionMatchError).valid).toEqual(STATUS);
    }
  });
  it("throws on ambiguous prefix", () => {
    // "co" would match "completed" only here, so use something ambiguous
    expect(() => matchOption("in", STATUS)).toThrow(OptionMatchError);
  });
});

describe("slugifyProp", () => {
  it("slugs property names", () => {
    expect(slugifyProp("Task name")).toBe("task-name");
    expect(slugifyProp("Task type")).toBe("task-type");
    expect(slugifyProp("Due date")).toBe("due-date");
    expect(slugifyProp("Effort level")).toBe("effort-level");
    expect(slugifyProp("client")).toBe("client");
  });
});
