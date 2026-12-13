import { PropSchema } from "../notion/types.js";
import { NtError } from "../notion/client.js";
import { matchOptionName } from "./options.js";
import { parseDueDate } from "./dates.js";

/**
 * Turn a user-supplied string into a Notion property payload for the given
 * property, using its schema type. Throws NtError for non-writable types or
 * bad values. Returns a single-key object ready to merge into `properties`.
 */
export function coerceToProperty(prop: PropSchema, value: string): Record<string, unknown> {
  return { [prop.name]: coercePayload(prop, value) };
}

/** The inner Notion property payload (without the property-name key). */
function coercePayload(prop: PropSchema, value: string): unknown {
  switch (prop.type) {
    case "title":
      return { title: chunkText(value) };
    case "rich_text":
      return { rich_text: chunkText(value) };
    case "select": {
      const name = matchOptionName(value, prop.options ?? []);
      return { select: { name } };
    }
    case "status": {
      const name = matchOptionName(value, prop.options ?? []);
      return { status: { name } };
    }
    case "multi_select": {
      const parts = value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const names = parts.map((p) => matchOptionName(p, prop.options ?? []));
      return { multi_select: names.map((name) => ({ name })) };
    }
    case "date": {
      const iso = parseDueDate(value);
      if (!iso) throw new NtError(`Invalid date "${value}". Use YYYY-MM-DD, today, tomorrow, or +Nd.`);
      return { date: { start: iso } };
    }
    case "number": {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new NtError(`Invalid number "${value}".`);
      return { number: n };
    }
    case "checkbox":
      return { checkbox: /^(1|true|yes|y|on)$/i.test(value.trim()) };
    case "url":
      return { url: value };
    case "email":
      return { email: value };
    case "phone_number":
      return { phone_number: value };
    default:
      throw new NtError(`Property "${prop.name}" (${prop.type}) is read-only and can't be set from nt.`);
  }
}

// Notion rejects a rich-text item longer than 2000 characters.
const NOTION_TEXT_LIMIT = 2000;

/** Rich-text items for any length of text, split under Notion's per-item limit. */
export function chunkText(content: string): { type: "text"; text: { content: string } }[] {
  const out: { type: "text"; text: { content: string } }[] = [];
  const chars = Array.from(content); // don't split surrogate pairs
  for (let i = 0; i < chars.length; i += NOTION_TEXT_LIMIT) {
    out.push({ type: "text", text: { content: chars.slice(i, i + NOTION_TEXT_LIMIT).join("") } });
  }
  return out;
}
