import { PropValue } from "../notion/types.js";

/**
 * Show a Notion date as the user reads it: "2026-08-06" stays as is, a
 * date-time ("2026-12-13T22:10:00.000Z") becomes local "2026-12-13 23:10".
 */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  if (!iso.includes("T")) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Flatten a PropValue into a plain string for display and substring search. */
export function propValueToString(v: PropValue | undefined): string {
  if (!v) return "";
  switch (v.type) {
    case "text":
      return v.text;
    case "select":
      return v.value ?? "";
    case "multi_select":
      return v.values.join(", ");
    case "date":
      return v.end ? `${formatDate(v.start)} → ${formatDate(v.end)}` : formatDate(v.start);
    case "number":
      return v.value === null ? "" : String(v.value);
    case "checkbox":
      return v.value ? "✓" : "✗";
    case "people":
      return v.names.join(", ");
    case "url":
      return v.value ?? "";
    case "other":
      return v.text;
  }
}
