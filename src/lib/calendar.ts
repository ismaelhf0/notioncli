// Pure calendar + dashboard maths. No Ink, no Notion calls: easy to test.
import { Schema, Task } from "../notion/types.js";
import { isDoneStatus } from "../notion/mappers.js";
import { addDays, todayISO } from "./dates.js";
import { dueDateProp } from "./filters.js";
import { propValueToString } from "./display.js";

export type WeekStart = "monday" | "sunday";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The local calendar day of a Notion date string. Plain dates ("2026-12-14")
 * are already a day; date-times are converted to this machine's time zone so
 * a 23:30 UTC task lands on the day the user sees on their clock.
 */
export function localDay(value: string | null | undefined): string | null {
  if (!value) return null;
  if (DAY_RE.test(value)) return value;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? (DAY_RE.test(value.slice(0, 10)) ? value.slice(0, 10) : null) : todayISO(d);
}

/** Days between two YYYY-MM-DD dates (b - a). */
export function dayDiff(a: string, b: string): number {
  const ms = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((ms(b) - ms(a)) / 86_400_000);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayMon(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function firstOfMonth(iso: string): string {
  return iso.slice(0, 8) + "01";
}

export function daysInMonth(iso: string): number {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Same day-of-month n months away, clamped (Jan 31 + 1 month = Feb 28/29). */
export function shiftMonth(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const first = `${String(ny).padStart(4, "0")}-${String(nm).padStart(2, "0")}-01`;
  const day = Math.min(d, daysInMonth(first));
  return first.slice(0, 8) + String(day).padStart(2, "0");
}

/** The weeks shown for the month containing `iso`: 4–6 rows of 7 days. */
export function monthGrid(iso: string, weekStart: WeekStart = "monday"): string[][] {
  const first = firstOfMonth(iso);
  const lead = (weekdayMon(first) + (weekStart === "sunday" ? 1 : 0)) % 7;
  const start = addDays(first, -lead);
  const cells = lead + daysInMonth(first);
  const weeks = Math.ceil(cells / 7);
  return Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)));
}

export function weekdayNames(weekStart: WeekStart = "monday"): string[] {
  const mon = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  return weekStart === "sunday" ? ["Sun", ...mon.slice(0, 6)] : mon;
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const monthTitle = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
export const longDay = (iso: string) =>
  `${WEEKDAYS[weekdayMon(iso)]} ${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
export const shortDay = (iso: string) =>
  `${WEEKDAYS[weekdayMon(iso)].slice(0, 3)} ${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)}`;

/** ISO-8601 week number. */
export function isoWeek(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + 3 - ((dt.getUTCDay() + 6) % 7)); // Thursday of this week
  const jan4 = new Date(Date.UTC(dt.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((dt.getTime() - jan4.getTime()) / 86_400_000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
}

/** Start and end day of a task's due date (end = start for single days). */
export function taskSpan(task: Task, dueProp: string): { start: string; end: string } | null {
  const v = task.values[dueProp];
  if (!v || v.type !== "date") return null;
  const start = localDay(v.start);
  if (!start) return null;
  const end = localDay(v.end) ?? start;
  return end < start ? { start, end: start } : { start, end };
}

const MAX_SPAN = 62; // a range longer than two months still shows, just clipped

/**
 * Tasks on each day between `from` and `to` (inclusive). Multi-day ranges
 * appear on every day they cover. Open tasks first, then by priority/title.
 */
export function tasksByDay(tasks: Task[], schema: Schema, from: string, to: string): Map<string, Task[]> {
  const out = new Map<string, Task[]>();
  const due = dueDateProp(schema)?.name;
  if (!due) return out;
  for (const t of tasks) {
    const span = taskSpan(t, due);
    if (!span || span.end < from || span.start > to) continue;
    let day = span.start < from ? from : span.start;
    const last = span.end > to ? to : span.end;
    for (let i = 0; day <= last && i < MAX_SPAN; i++, day = addDays(day, 1)) {
      const list = out.get(day) ?? [];
      list.push(t);
      out.set(day, list);
    }
  }
  for (const list of out.values()) list.sort(byOpenThenPriority);
  return out;
}

const PRIO: Record<string, number> = { high: 0, medium: 1, low: 2 };
function prioRank(t: Task): number {
  return PRIO[propValueToString(t.values["Priority"]).toLowerCase()] ?? 3;
}
export function byOpenThenPriority(a: Task, b: Task): number {
  const da = isDoneStatus(a.status) ? 1 : 0;
  const db = isDoneStatus(b.status) ? 1 : 0;
  return da - db || prioRank(a) - prioRank(b) || a.title.localeCompare(b.title);
}

/** Shift the day part of a Notion date string, keeping any time/offset. */
export function shiftDateString(value: string, days: number): string {
  if (!DAY_RE.test(value.slice(0, 10))) return value;
  return addDays(value.slice(0, 10), days) + value.slice(10);
}

/** "today", "tomorrow", "3d late", "in 5d", "Thu 18 Dec". */
export function relativeDay(day: string, today: string): string {
  const n = dayDiff(today, day);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  if (n < 0) return `${-n}d late`;
  if (n < 7) return `in ${n}d`;
  return shortDay(day);
}

// ── dashboard ────────────────────────────────────────────────────────────

export interface Breakdown {
  prop: string;
  rows: { name: string; count: number }[];
}

export interface DashboardStats {
  open: number;
  overdue: number;
  dueToday: number;
  next7: number;
  undated: number;
  doneToday: number;
  doneWeek: number;
  doneTotal: number;
  total: number;
  /** Every status option in schema order, with counts (all tasks). */
  byStatus: { name: string; count: number; done: boolean }[];
  /** Open tasks per select property (Priority, client, …), biggest first. */
  breakdowns: Breakdown[];
  /** Tasks finished per day, oldest → today (by last edit of done tasks). */
  donePerDay: { day: string; count: number }[];
  /** Overdue, today and the next 7 days, open only, soonest first. */
  focus: { task: Task; day: string }[];
  recentDone: Task[];
}

export function dashboardStats(all: Task[], schema: Schema, now: Date = new Date(), days = 14): DashboardStats {
  const today = todayISO(now);
  const due = dueDateProp(schema)?.name;
  const open = all.filter((t) => !isDoneStatus(t.status));
  const done = all.filter((t) => isDoneStatus(t.status));
  const dayOf = (t: Task) => (due ? (taskSpan(t, due)?.start ?? null) : null);

  const focus: { task: Task; day: string }[] = [];
  let overdue = 0;
  let dueToday = 0;
  let next7 = 0;
  let undated = 0;
  for (const t of open) {
    const d = dayOf(t);
    if (!d) {
      undated++;
      continue;
    }
    const n = dayDiff(today, d);
    if (n < 0) overdue++;
    else if (n === 0) dueToday++;
    else if (n <= 7) next7++;
    if (n <= 7) focus.push({ task: t, day: d });
  }
  focus.sort((a, b) => a.day.localeCompare(b.day) || byOpenThenPriority(a.task, b.task));

  const editedDay = (t: Task) => localDay(t.lastEditedTime ?? null);
  const weekAgo = addDays(today, -6);
  const doneToday = done.filter((t) => editedDay(t) === today).length;
  const doneWeek = done.filter((t) => (editedDay(t) ?? "") >= weekAgo).length;

  const first = addDays(today, -(days - 1));
  const perDay = new Map<string, number>();
  for (const t of done) {
    const d = editedDay(t);
    if (d && d >= first && d <= today) perDay.set(d, (perDay.get(d) ?? 0) + 1);
  }
  const donePerDay = Array.from({ length: days }, (_, i) => {
    const day = addDays(first, i);
    return { day, count: perDay.get(day) ?? 0 };
  });

  const statusOptions = schema.statusProp
    ? (schema.props.find((p) => p.name === schema.statusProp)?.options ?? []).map((o) => o.name)
    : [];
  const byStatus = statusOptions.map((name) => ({
    name,
    count: all.filter((t) => (t.status ?? "").toLowerCase() === name.toLowerCase()).length,
    done: isDoneStatus(name),
  }));

  const breakdowns: Breakdown[] = schema.props
    .filter((p) => (p.type === "select" || p.type === "multi_select") && p.name !== schema.statusProp)
    .map((p) => {
      const counts = new Map<string, number>();
      for (const t of open) {
        const v = t.values[p.name];
        const names = v?.type === "multi_select" ? v.values : v?.type === "select" && v.value ? [v.value] : [];
        for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
      }
      const rows = [...counts].map(([name, count]) => ({ name, count }));
      rows.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
      return { prop: p.name, rows };
    })
    .filter((b) => b.rows.length > 0);

  const recentDone = [...done]
    .sort((a, b) => (b.lastEditedTime ?? "").localeCompare(a.lastEditedTime ?? ""))
    .slice(0, 8);

  return {
    open: open.length,
    overdue,
    dueToday,
    next7,
    undated,
    doneToday,
    doneWeek,
    doneTotal: done.length,
    total: all.length,
    byStatus,
    breakdowns,
    donePerDay,
    focus,
    recentDone,
  };
}

const SPARK = "▁▂▃▄▅▆▇█";
/** One character per value, scaled to the largest. Zero stays the lowest bar. */
export function sparkline(values: number[]): string {
  const max = Math.max(0, ...values);
  if (max === 0) return SPARK[0].repeat(values.length);
  return values.map((v) => SPARK[Math.min(SPARK.length - 1, Math.round((v / max) * (SPARK.length - 1)))]).join("");
}

/** A bar of `width` cells for value/max, using eighth blocks for smoothness. */
export function bar(value: number, max: number, width: number): string {
  if (max <= 0 || width <= 0 || value <= 0) return "";
  const eighths = Math.max(1, Math.round((value / max) * width * 8));
  const full = Math.floor(eighths / 8);
  const rest = eighths % 8;
  return "█".repeat(full) + (rest ? "▏▎▍▌▋▊▉"[rest - 1] : "");
}
