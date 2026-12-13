import { PropSchema, PropValue, WRITABLE_TYPES } from "../notion/types.js";
import { NtError } from "../notion/client.js";
import { chunkText, coerceToProperty } from "./coerce.js";

export { chunkText };

/** Can nt write this property from the UI? */
export const isWritable = (p: PropSchema) => WRITABLE_TYPES.includes(p.type);

/**
 * Payload for one property from what the user typed or picked. An empty value
 * clears the field (except the title, which Notion requires).
 */
export function buildPayload(prop: PropSchema, raw: string): unknown {
  if (raw.trim() === "") {
    const cleared = clearPayload(prop);
    if (cleared === undefined) throw new NtError(`${prop.name} can't be empty.`);
    return cleared;
  }
  return coerceToProperty(prop, raw)[prop.name];
}

/** Payload that empties a property, or undefined when it can't be emptied. */
export function clearPayload(prop: PropSchema): unknown {
  switch (prop.type) {
    case "rich_text":
      return { rich_text: [] };
    case "select":
      return { select: null };
    case "multi_select":
      return { multi_select: [] };
    case "date":
      return { date: null };
    case "number":
      return { number: null };
    case "checkbox":
      return { checkbox: false };
    case "url":
      return { url: null };
    case "email":
      return { email: null };
    case "phone_number":
      return { phone_number: null };
    default:
      return undefined; // title, status: Notion requires a value
  }
}

const richText = (rt: { text?: { content?: string } }[] | undefined) =>
  (rt ?? []).map((r) => r.text?.content ?? "").join("");

/** The local PropValue a Notion payload will produce (canonical names, not what was typed). */
export function localFromPayload(type: string, payload: unknown): PropValue {
  const p = (payload ?? {}) as Record<string, any>;
  switch (type) {
    case "title":
      return { type: "text", text: richText(p.title) };
    case "rich_text":
      return { type: "text", text: richText(p.rich_text) };
    case "multi_select":
      return { type: "multi_select", values: (p.multi_select ?? []).map((o: { name: string }) => o.name) };
    case "status":
      return { type: "select", value: p.status?.name ?? null };
    case "select":
      return { type: "select", value: p.select?.name ?? null };
    case "date":
      return { type: "date", start: p.date?.start ?? null, end: p.date?.end ?? null };
    case "number":
      return { type: "number", value: typeof p.number === "number" ? p.number : null };
    case "checkbox":
      return { type: "checkbox", value: Boolean(p.checkbox) };
    case "url":
    case "email":
    case "phone_number":
      return { type: "url", value: p[type] ?? null };
    default:
      return { type: "other", text: "" };
  }
}

/** Notion payload that puts a property back to a previous value (for undo). */
export function restorePayload(type: string, prev: PropValue | undefined): unknown | null {
  if (!prev) return null;
  const text = (content: string) => (content ? chunkText(content) : []);
  switch (type) {
    case "title":
      return prev.type === "text" && prev.text ? { title: text(prev.text) } : null;
    case "rich_text":
      return prev.type === "text" ? { rich_text: text(prev.text) } : null;
    case "status":
      return prev.type === "select" && prev.value ? { status: { name: prev.value } } : null;
    case "select":
      return prev.type === "select" ? { select: prev.value ? { name: prev.value } : null } : null;
    case "multi_select":
      return prev.type === "multi_select" ? { multi_select: prev.values.map((name) => ({ name })) } : null;
    case "date":
      return prev.type === "date" ? { date: prev.start ? { start: prev.start, end: prev.end } : null } : null;
    case "number":
      return prev.type === "number" ? { number: prev.value } : null;
    case "checkbox":
      return prev.type === "checkbox" ? { checkbox: prev.value } : null;
    case "url":
    case "email":
    case "phone_number":
      return prev.type === "url" ? { [type]: prev.value } : null;
    default:
      return null;
  }
}

/** Value to pre-fill an editor with, in the format the user would type it. */
export function editText(v: PropValue | undefined): string {
  if (!v) return "";
  switch (v.type) {
    case "text":
    case "other":
      return v.text;
    case "select":
    case "url":
      return v.value ?? "";
    case "multi_select":
      return v.values.join(", ");
    case "date":
      return v.start ? v.start.slice(0, 10) : "";
    case "number":
      return v.value == null ? "" : String(v.value);
    case "checkbox":
      return v.value ? "yes" : "no";
    case "people":
      return v.names.join(", ");
  }
}
