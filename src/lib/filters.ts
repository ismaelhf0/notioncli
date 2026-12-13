import { PropSchema, Schema, Task } from "../notion/types.js";
import { isDoneStatus } from "../notion/mappers.js";
import { matchOption } from "./options.js";
import { propValueToString } from "./display.js";
import { dayPart, isOverdue, isToday, isTodayOrOverdue, parseDueDate } from "./dates.js";

export interface FilterSpec {
  // keyed by exact property name -> raw user value
  props: Record<string, string>;
  search?: string; // -q, substring over title + rich_text
  today?: boolean; // due today or overdue
  all?: boolean; // include done tasks
}

/** The date property treated as "due date" for --today and default sort. */
export function dueDateProp(schema: Schema): PropSchema | undefined {
  return (
    schema.props.find((p) => p.name === "Due date") ??
    schema.props.find((p) => p.type === "date")
  );
}

function matchesProp(task: Task, prop: PropSchema, raw: string): boolean {
  const v = task.values[prop.name];
  switch (prop.type) {
    case "select":
    case "status": {
      const canonical = matchOption(raw, (prop.options ?? []).map((o) => o.name));
      const actual = v && v.type === "select" ? v.value : null;
      return actual != null && actual.toLowerCase() === canonical.toLowerCase();
    }
    case "multi_select": {
      const canonical = matchOption(raw, (prop.options ?? []).map((o) => o.name));
      const actual = v && v.type === "multi_select" ? v.values : [];
      return actual.some((a) => a.toLowerCase() === canonical.toLowerCase());
    }
    case "date": {
      const start = v && v.type === "date" ? v.start : null;
      return matchesDate(start, raw);
    }
    case "number": {
      const n = v && v.type === "number" ? v.value : null;
      return matchesNumber(n, raw);
    }
    case "checkbox": {
      const b = v && v.type === "checkbox" ? v.value : false;
      const want = /^(1|true|yes|y|on)$/i.test(raw.trim());
      return b === want;
    }
    default:
      return propValueToString(v).toLowerCase().includes(raw.trim().toLowerCase());
  }
}

function matchesDate(start: string | null, raw: string): boolean {
  const s = raw.trim().toLowerCase();
  if (s === "today") return isToday(start);
  if (s === "overdue") return isOverdue(start);
  if (s === "none" || s === "empty") return !start;
  const cmp = /^([<>])\s*(.+)$/.exec(s);
  if (cmp) {
    const target = parseDueDate(cmp[2]);
    const d = dayPart(start);
    if (!target || !d) return false;
    return cmp[1] === "<" ? d < target : d > target;
  }
  const exact = parseDueDate(s);
  if (!exact) return false;
  return dayPart(start) === exact;
}

function matchesNumber(n: number | null, raw: string): boolean {
  const s = raw.trim();
  const cmp = /^([<>])\s*(-?\d+(?:\.\d+)?)$/.exec(s);
  if (cmp) {
    if (n === null) return false;
    const t = Number(cmp[2]);
    return cmp[1] === "<" ? n < t : n > t;
  }
  const want = Number(s);
  if (!Number.isFinite(want)) return false;
  return n === want;
}

export function applyFilters(tasks: Task[], schema: Schema, spec: FilterSpec): Task[] {
  const propEntries = Object.entries(spec.props);
  const hasStatusFilter = schema.statusProp
    ? Object.prototype.hasOwnProperty.call(spec.props, schema.statusProp)
    : false;
  const dueProp = dueDateProp(schema);

  return tasks.filter((t) => {
    // Hide done unless --all or an explicit status filter is set.
    if (!spec.all && !hasStatusFilter && isDoneStatus(t.status)) return false;

    for (const [name, raw] of propEntries) {
      const prop = schema.props.find((p) => p.name === name);
      if (!prop) return false;
      if (!matchesProp(t, prop, raw)) return false;
    }

    if (spec.search) {
      const q = spec.search.toLowerCase();
      const hay = schema.props
        .filter((p) => p.type === "title" || p.type === "rich_text")
        .map((p) => propValueToString(t.values[p.name]))
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    if (spec.today) {
      const start = dueProp ? (t.values[dueProp.name] as any)?.start ?? null : null;
      if (!isTodayOrOverdue(start)) return false;
    }

    return true;
  });
}

/** Sort open tasks by due date ascending, undated last. */
export function sortByDue(tasks: Task[], schema: Schema): Task[] {
  const dueProp = dueDateProp(schema);
  if (!dueProp) return tasks;
  return [...tasks].sort((a, b) => {
    const da = (a.values[dueProp.name] as any)?.start ?? null;
    const db = (b.values[dueProp.name] as any)?.start ?? null;
    const pa = dayPart(da);
    const pb = dayPart(db);
    if (pa && pb) return pa < pb ? -1 : pa > pb ? 1 : 0;
    if (pa) return -1;
    if (pb) return 1;
    return 0;
  });
}

export type SortMode = "due" | "priority" | "recent" | "name";
export const SORT_MODES: SortMode[] = ["due", "priority", "recent", "name"];

/**
 * Sort for the list view. Ties fall back to due date, so "priority" means
 * "high first, then soonest due". Priority order follows the option order in
 * Notion (High, Medium, Low…); tasks without one sort last.
 */
export function sortTasks(tasks: Task[], schema: Schema, mode: SortMode = "due"): Task[] {
  const byDue = sortByDue(tasks, schema);
  if (mode === "due") return byDue;
  const dueRank = new Map(byDue.map((t, i) => [t.id, i]));
  const tie = (a: Task, b: Task) => (dueRank.get(a.id) ?? 0) - (dueRank.get(b.id) ?? 0);
  if (mode === "recent") {
    return [...byDue].sort((a, b) => (b.lastEditedTime ?? "").localeCompare(a.lastEditedTime ?? "") || tie(a, b));
  }
  if (mode === "name") {
    return [...byDue].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) || tie(a, b));
  }
  const prop = schema.props.find((p) => p.name === "Priority" && p.options);
  const order = new Map((prop?.options ?? []).map((o, i) => [o.name, i]));
  const rank = (t: Task) => {
    const v = propValueToString(t.values["Priority"]);
    return order.has(v) ? order.get(v)! : Number.MAX_SAFE_INTEGER;
  };
  return [...byDue].sort((a, b) => rank(a) - rank(b) || tie(a, b));
}
