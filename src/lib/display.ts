import { PropValue } from "../notion/types.js";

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
      return v.end ? `${v.start} → ${v.end}` : (v.start ?? "");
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
