import chalk, { Chalk, ChalkInstance } from "chalk";
import { Schema, Task } from "../notion/types.js";
import { isDoneStatus } from "../notion/mappers.js";
import { propValueToString } from "../lib/display.js";
import { dayPart, isOverdue, isToday } from "../lib/dates.js";
import { dueDateProp } from "../lib/filters.js";

export function shouldColor(): boolean {
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR) return true;
  return Boolean(process.stdout.isTTY);
}

function c(): ChalkInstance {
  return shouldColor() ? chalk : new Chalk({ level: 0 });
}

const BOX = { h: "─", v: "│", tl: "┌", tr: "┐", bl: "└", br: "┘", lt: "├", rt: "┤" };

export function banner(subtitle: string): string {
  const x = c();
  const title = x.bold.magenta("▓▓ nt") + x.dim(" · notion tasks");
  return `${title}  ${x.dim(subtitle)}`;
}

function visualWidth(s: string): number {
  // strip ANSI, then count. good enough for our ascii-ish output
  // eslint-disable-next-line no-control-regex
  return s.replace(/\[[0-9;]*m/g, "").length;
}

function pad(s: string, width: number): string {
  const w = visualWidth(s);
  return w >= width ? s : s + " ".repeat(width - w);
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, Math.max(0, max - 1)) + "…";
}

interface Cell {
  text: string; // plain
  color?: (s: string) => string;
}

function statusColor(status: string | null): ((s: string) => string) | undefined {
  const x = c();
  if (!status) return undefined;
  const s = status.toLowerCase();
  if (isDoneStatus(status)) return (t) => x.green(t);
  if (s === "in progress") return (t) => x.blue(t);
  if (s === "waiting for validation") return (t) => x.cyan(t);
  return undefined;
}

function priorityColor(p: string): ((s: string) => string) | undefined {
  const x = c();
  const s = p.toLowerCase();
  if (s === "high") return (t) => x.red.bold(t);
  if (s === "medium") return (t) => x.yellow(t);
  if (s === "low") return (t) => x.dim(t);
  return undefined;
}

function dueCell(start: string | null): Cell {
  const x = c();
  const d = dayPart(start);
  if (!d) return { text: "—", color: (t) => x.dim(t) };
  if (isOverdue(start)) return { text: d, color: (t) => x.red.bold(t) };
  if (isToday(start)) return { text: d, color: (t) => x.yellow(t) };
  return { text: d };
}

interface Column {
  header: string;
  cell: (t: Task) => Cell;
  max: number;
  min: number;
}

function buildColumns(schema: Schema, wanted?: string[]): Column[] {
  const has = (name: string) => schema.props.some((p) => p.name === name);
  const dp = dueDateProp(schema);

  const library: Record<string, Column> = {
    name: {
      header: "TASK",
      min: 10,
      max: 48,
      cell: (t) => ({ text: t.title }),
    },
    status: {
      header: "STATUS",
      min: 6,
      max: 22,
      cell: (t) => ({ text: t.status ?? "—", color: statusColor(t.status) }),
    },
    priority: {
      header: "PRIO",
      min: 4,
      max: 8,
      cell: (t) => {
        const p = propValueToString(t.values["Priority"]);
        return { text: p || "—", color: p ? priorityColor(p) : undefined };
      },
    },
    client: {
      header: "CLIENT",
      min: 6,
      max: 16,
      cell: (t) => ({ text: propValueToString(t.values["client"]) || "—" }),
    },
    due: {
      header: "DUE",
      min: 10,
      max: 12,
      cell: (t) => dueCell(dp ? (t.values[dp.name] as any)?.start ?? null : null),
    },
  };

  if (wanted && wanted.length) {
    const cols: Column[] = [];
    for (const key of wanted) {
      const k = key.trim();
      if (library[k]) {
        cols.push(library[k]);
        continue;
      }
      // allow any schema property name as a generic column
      const prop = schema.props.find((p) => p.name === k || p.name.toLowerCase() === k.toLowerCase());
      if (prop) {
        cols.push({
          header: prop.name.toUpperCase(),
          min: 4,
          max: 24,
          cell: (t) => ({ text: propValueToString(t.values[prop.name]) || "—" }),
        });
      }
    }
    return cols;
  }

  const def: Column[] = [library.name];
  if (schema.statusProp) def.push(library.status);
  if (has("Priority")) def.push(library.priority);
  if (has("client")) def.push(library.client);
  if (dp) def.push(library.due);
  return def;
}

export function renderTaskTable(tasks: Task[], schema: Schema, cols?: string[]): string {
  const x = c();
  const columns = buildColumns(schema, cols);
  const numW = Math.max(2, String(tasks.length).length);

  // compute widths
  const widths = columns.map((col) => {
    let w = col.header.length;
    for (const t of tasks) w = Math.max(w, visualWidth(col.cell(t).text));
    return Math.min(col.max, Math.max(col.min, w));
  });

  const lines: string[] = [];

  // header
  const head =
    x.dim(pad("#", numW)) +
    "  " +
    columns.map((col, i) => x.bold.dim(pad(col.header, widths[i]))).join("  ");
  lines.push(head);
  lines.push(x.dim(BOX.h.repeat(numW + 2 + widths.reduce((a, b) => a + b + 2, 0) - 2)));

  tasks.forEach((t, idx) => {
    const num = x.dim(pad(String(idx + 1), numW));
    const cells = columns.map((col, i) => {
      const cell = col.cell(t);
      const text = truncate(cell.text, widths[i]);
      const padded = pad(text, widths[i]);
      return cell.color ? cell.color(padded) : padded;
    });
    lines.push(`${num}  ${cells.join("  ")}`);
  });

  return lines.join("\n");
}

export function renderTaskDetail(task: Task, schema: Schema): string {
  const x = c();
  const lines: string[] = [];
  lines.push(x.bold.magenta(`▓ ${task.title}`));
  lines.push(x.dim(BOX.h.repeat(Math.max(8, Math.min(60, task.title.length + 4)))));

  const label = (s: string) => x.dim(pad(s, 16) + (s.length >= 16 ? "  " : ""));
  for (const p of schema.props) {
    if (p.name === schema.titleProp) continue;
    const text = propValueToString(task.values[p.name]);
    if (!text) continue;
    let colored = text;
    if (schema.statusProp && p.name === schema.statusProp) {
      const fn = statusColor(task.status);
      if (fn) colored = fn(text);
    } else if (p.name === "Priority") {
      const fn = priorityColor(text);
      if (fn) colored = fn(text);
    } else if (p.type === "date") {
      const dc = dueCell((task.values[p.name] as any)?.start ?? null);
      colored = dc.color ? dc.color(dc.text) : dc.text;
    }
    lines.push(`${label(p.name)}${colored}`);
  }
  lines.push("");
  lines.push(`${label("url")}${x.blue.underline(task.url)}`);
  lines.push(x.dim(`${pad("id", 16)}${task.id}`));
  return lines.join("\n");
}

export function info(msg: string): string {
  return c().green("✓ ") + msg;
}
export function warn(msg: string): string {
  return c().yellow("! ") + msg;
}
export function errline(msg: string): string {
  return c().red("✗ ") + msg;
}
