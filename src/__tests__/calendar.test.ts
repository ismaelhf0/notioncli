import { afterEach, describe, expect, it } from "vitest";
import {
  bar,
  dashboardStats,
  dayDiff,
  isoWeek,
  localDay,
  monthGrid,
  relativeDay,
  shiftDateString,
  shiftMonth,
  sparkline,
  tasksByDay,
} from "../lib/calendar.js";
import { bigText, clockParts } from "../ui/Dashboard.js";
import { fitSegments, helpPages, textWidth } from "../ui/App.js";
import { Schema, Task } from "../notion/types.js";

const schema: Schema = {
  dataSourceId: "ds",
  titleProp: "Task name",
  statusProp: "Status",
  fetchedAt: 0,
  props: [
    { name: "Task name", type: "title" },
    { name: "Status", type: "status", options: [{ name: "To Do" }, { name: "In progress" }, { name: "Done" }] },
    { name: "Priority", type: "select", options: [{ name: "High" }, { name: "Low" }] },
    { name: "Due date", type: "date" },
  ],
};
let n = 0;
const task = (status: string, start: string | null, extra: Partial<Task> = {}, end: string | null = null, prio = ""): Task => ({
  id: String(++n),
  url: "",
  title: `t${n}`,
  status,
  values: {
    "Due date": { type: "date", start, end },
    Priority: { type: "select", value: prio || null },
  },
  ...extra,
});

describe("month grid", () => {
  it("December 2026, weeks from Monday", () => {
    const g = monthGrid("2026-12-14");
    expect(g[0][0]).toBe("2026-11-30");
    expect(g.length).toBe(5);
    expect(g[4][6]).toBe("2027-01-03");
  });
  it("Sunday start and a 4-week February", () => {
    expect(monthGrid("2026-12-01", "sunday")[0][0]).toBe("2026-11-29");
    expect(monthGrid("2021-02-10").length).toBe(4); // Feb 2021 starts on a Monday
  });
  it("shiftMonth clamps the day and rolls the year", () => {
    expect(shiftMonth("2026-01-31", 1)).toBe("2026-02-28");
    expect(shiftMonth("2024-01-31", 1)).toBe("2024-02-29");
    expect(shiftMonth("2026-12-14", 1)).toBe("2027-01-14");
    expect(shiftMonth("2026-01-14", -1)).toBe("2025-12-14");
    expect(shiftMonth("2026-03-31", -13)).toBe("2025-02-28");
  });
  it("ISO week numbers", () => {
    expect(isoWeek("2026-12-14")).toBe(51);
    expect(isoWeek("2021-01-01")).toBe(53);
    expect(isoWeek("2026-01-01")).toBe(1);
    expect(isoWeek("2024-12-30")).toBe(1);
  });
});

describe("dates", () => {
  const tz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = tz;
  });
  it("date-times land on the local day", () => {
    expect(localDay("2026-12-14")).toBe("2026-12-14");
    process.env.TZ = "Asia/Tokyo";
    expect(localDay("2026-12-14T23:30:00.000Z")).toBe("2026-12-15");
    process.env.TZ = "America/New_York";
    expect(localDay("2026-12-14T03:00:00.000Z")).toBe("2026-12-13");
    expect(localDay("garbage")).toBeNull();
  });
  it("shiftDateString keeps the time and offset", () => {
    expect(shiftDateString("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDateString("2026-12-14T09:30:00.000+01:00", -1)).toBe("2026-12-13T09:30:00.000+01:00");
  });
  it("relative labels", () => {
    expect(relativeDay("2026-12-14", "2026-12-14")).toBe("today");
    expect(relativeDay("2026-12-15", "2026-12-14")).toBe("tomorrow");
    expect(relativeDay("2026-12-10", "2026-12-14")).toBe("4d late");
    expect(relativeDay("2026-12-30", "2026-12-14")).toBe("Wed 30 Dec");
    expect(dayDiff("2026-12-31", "2027-01-01")).toBe(1);
  });
});

describe("tasks on days", () => {
  it("ranges cover every day, clipped to the window, open tasks first", () => {
    const range = task("To Do", "2026-11-28", {}, "2026-12-02");
    const done = task("Done", "2026-12-01");
    const high = task("To Do", "2026-12-01", {}, null, "High");
    const undated = task("To Do", null);
    const m = tasksByDay([range, done, high, undated], schema, "2026-11-30", "2026-12-31");
    expect(m.get("2026-11-30")?.map((t) => t.id)).toEqual([range.id]);
    expect(m.get("2026-12-02")?.map((t) => t.id)).toEqual([range.id]);
    expect(m.get("2026-12-03")).toBeUndefined();
    expect(m.get("2026-12-01")?.map((t) => t.id)).toEqual([high.id, range.id, done.id]);
    expect([...m.values()].flat()).not.toContain(undated);
  });
  it("a huge range doesn't loop forever", () => {
    const m = tasksByDay([task("To Do", "1900-01-01", {}, "2999-12-31")], schema, "2026-11-30", "2027-01-03");
    expect(m.size).toBe(35);
  });
});

describe("dashboard stats", () => {
  it("counts overdue / today / next 7 / undated and done per day", () => {
    const now = new Date(2026, 11, 14, 12);
    const all = [
      task("To Do", "2026-12-01"), // overdue
      task("In progress", "2026-12-14"), // today
      task("To Do", "2026-12-20"), // next 7
      task("To Do", "2027-02-01"), // later
      task("To Do", null), // undated
      task("Done", "2026-12-01", { lastEditedTime: "2026-12-14T08:00:00.000Z" }),
      task("Done", null, { lastEditedTime: "2026-12-10T08:00:00.000Z" }),
      task("Done", null, { lastEditedTime: "2026-10-01T08:00:00.000Z" }),
    ];
    const s = dashboardStats(all, schema, now);
    expect([s.overdue, s.dueToday, s.next7, s.undated, s.open]).toEqual([1, 1, 1, 1, 5]);
    expect([s.doneToday, s.doneWeek, s.doneTotal]).toEqual([1, 2, 3]);
    expect(s.focus.map((f) => f.day)).toEqual(["2026-12-01", "2026-12-14", "2026-12-20"]);
    expect(s.donePerDay).toHaveLength(14);
    expect(s.donePerDay.at(-1)).toEqual({ day: "2026-12-14", count: 1 });
    expect(s.byStatus.find((b) => b.name === "To Do")?.count).toBe(4);
  });
});

describe("drawing helpers", () => {
  it("sparkline and bars", () => {
    expect(sparkline([0, 0])).toBe("▁▁");
    expect(sparkline([0, 4, 8])).toBe("▁▅█");
    expect(bar(10, 10, 4)).toBe("████");
    expect(bar(0, 10, 4)).toBe("");
    expect(bar(1, 100, 4)).toBe("▏"); // tiny but visible
  });
  it("big clock font and 12-hour clock", () => {
    const rows = bigText("12:34");
    expect(rows).toHaveLength(5);
    expect(new Set(rows.map((r) => r.length)).size).toBe(1);
    expect(clockParts(new Date(2026, 0, 1, 0, 5, 9), false)).toEqual({ hm: "12:05", ss: "09", ampm: "AM" });
    expect(clockParts(new Date(2026, 0, 1, 13, 5, 9), false).hm).toBe("1:05");
    expect(clockParts(new Date(2026, 0, 1, 13, 5, 9), true).hm).toBe("13:05");
  });
});

describe("layout helpers", () => {
  it("header drops low-priority parts to fit", () => {
    const segs = [
      { prio: 100, text: "▓▓ nt" },
      { prio: 95, text: " 1 list 2 board " },
      { prio: 80, text: " client:acme" },
      { prio: 40, text: " sort:name" },
    ];
    expect(fitSegments(segs, 200)).toHaveLength(4);
    expect(fitSegments(segs, 33)?.map((s) => s.prio)).toEqual([100, 95, 80]);
    expect(fitSegments(segs, 10)).toBeNull();
    expect(textWidth("💅 ab")).toBe(5);
  });
  it("help pages never exceed the height", () => {
    for (const lines of [10, 14, 30]) {
      for (const page of helpPages(lines, 120)) {
        for (const col of page) {
          const h = col.reduce((n, sec) => n + sec.keys.length + 2, 0);
          expect(col.length === 1 || h <= lines).toBe(true);
        }
      }
    }
    expect(helpPages(40, 200)).toHaveLength(1);
  });
});
