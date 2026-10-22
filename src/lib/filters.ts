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
