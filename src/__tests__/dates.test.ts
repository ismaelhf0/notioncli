import { describe, it, expect } from "vitest";
import {
  parseDueDate,
  addDays,
  isOverdue,
  isToday,
  isTodayOrOverdue,
  todayISO,
} from "../lib/dates.js";

const NOW = new Date("2026-10-22T12:00:00");

describe("parseDueDate", () => {
  it("parses explicit dates", () => {
    expect(parseDueDate("2026-01-05")).toBe("2026-01-05");
  });
  it("rejects invalid calendar dates", () => {
    expect(parseDueDate("2026-13-40")).toBeNull();
    expect(parseDueDate("2026-02-30")).toBeNull();
  });
  it("handles today / tomorrow", () => {
    expect(parseDueDate("today", NOW)).toBe("2026-10-22");
    expect(parseDueDate("tomorrow", NOW)).toBe("2026-10-23");
    expect(parseDueDate("TODAY", NOW)).toBe("2026-10-22");
  });
  it("handles +Nd", () => {
    expect(parseDueDate("+3d", NOW)).toBe("2026-10-25");
    expect(parseDueDate("+0d", NOW)).toBe("2026-10-22");
  });
  it("returns null on garbage", () => {
    expect(parseDueDate("next week", NOW)).toBeNull();
    expect(parseDueDate("", NOW)).toBeNull();
  });
});

describe("addDays", () => {
  it("crosses month boundaries", () => {
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
  });
});

describe("overdue / today", () => {
  it("detects overdue", () => {
    expect(isOverdue("2026-10-21", NOW)).toBe(true);
    expect(isOverdue("2026-10-22", NOW)).toBe(false);
    expect(isOverdue("2026-10-23", NOW)).toBe(false);
    expect(isOverdue(null, NOW)).toBe(false);
  });
  it("detects today", () => {
    expect(isToday("2026-10-22", NOW)).toBe(true);
    expect(isToday("2026-10-22T09:00:00.000Z", NOW)).toBe(true);
    expect(isToday("2026-10-23", NOW)).toBe(false);
  });
  it("todayOrOverdue", () => {
    expect(isTodayOrOverdue("2026-10-20", NOW)).toBe(true);
    expect(isTodayOrOverdue("2026-10-22", NOW)).toBe(true);
    expect(isTodayOrOverdue("2026-10-25", NOW)).toBe(false);
  });
});

describe("todayISO", () => {
  it("pads", () => {
    expect(todayISO(new Date("2026-03-05T00:00:00"))).toBe("2026-03-05");
  });
});
