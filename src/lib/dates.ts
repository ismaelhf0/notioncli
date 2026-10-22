// Date parsing + due-date helpers. All "day" comparisons are done on the
// local calendar date (YYYY-MM-DD), ignoring time.

export function todayISO(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Parse a user due-date token into a YYYY-MM-DD string.
 * Accepts: YYYY-MM-DD | today | tomorrow | +Nd (N days from today).
 * Returns null if it doesn't match.
 */
export function parseDueDate(input: string, now: Date = new Date()): string | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;

  if (s === "today") return todayISO(now);
  if (s === "tomorrow") return addDays(todayISO(now), 1);

  const rel = /^\+(\d+)d$/.exec(s);
  if (rel) return addDays(todayISO(now), Number(rel[1]));

  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    // validate it's a real calendar date
    const [y, m, d] = s.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return s;
    }
  }
  return null;
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/** Just the date part of a Notion date string (which may include time/zone). */
export function dayPart(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  return dateStr.slice(0, 10);
}

export function isOverdue(due: string | null | undefined, now: Date = new Date()): boolean {
  const d = dayPart(due);
  if (!d) return false;
  return d < todayISO(now);
}

export function isToday(due: string | null | undefined, now: Date = new Date()): boolean {
  const d = dayPart(due);
  if (!d) return false;
  return d === todayISO(now);
}

/** Due today or overdue (used by --today). */
export function isTodayOrOverdue(due: string | null | undefined, now: Date = new Date()): boolean {
  const d = dayPart(due);
  if (!d) return false;
  return d <= todayISO(now);
}

/** Sort comparator: earliest due first; tasks with no due date sort last. */
export function compareByDue(a: string | null | undefined, b: string | null | undefined): number {
  const da = dayPart(a);
  const db = dayPart(b);
  if (da && db) return da < db ? -1 : da > db ? 1 : 0;
  if (da) return -1;
  if (db) return 1;
  return 0;
}
