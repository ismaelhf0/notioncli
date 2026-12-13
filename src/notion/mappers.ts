import { DONE_STATUSES, sanitizeText } from "../config.js";
import { PropValue, Schema, Task } from "./types.js";

type RichText = { plain_text?: string }[];

interface RawPage {
  id: string;
  url?: string;
  created_time?: string;
  last_edited_time?: string;
  properties: Record<string, any>;
}

export function isDoneStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return DONE_STATUSES.some((d) => d.toLowerCase() === status.toLowerCase());
}

function richToText(rt: RichText | undefined): string {
  if (!rt || !Array.isArray(rt)) return "";
  return rt.map((r) => r.plain_text ?? "").join("");
}

/** Normalize one Notion property value into our PropValue union, with control characters stripped. */
export function mapPropValue(raw: any): PropValue {
  return cleanValue(mapRawValue(raw));
}

function cleanValue(v: PropValue): PropValue {
  switch (v.type) {
    case "text":
    case "other":
      return { ...v, text: sanitizeText(v.text) };
    case "select":
    case "url":
      return { ...v, value: v.value == null ? null : sanitizeText(v.value) };
    case "multi_select":
      return { ...v, values: v.values.map(sanitizeText) };
    case "people":
      return { ...v, names: v.names.map(sanitizeText) };
    default:
      return v;
  }
}

function mapRawValue(raw: any): PropValue {
  if (!raw || typeof raw !== "object") return { type: "other", text: "" };
  switch (raw.type) {
    case "title":
      return { type: "text", text: richToText(raw.title) };
    case "rich_text":
      return { type: "text", text: richToText(raw.rich_text) };
    case "select":
      return { type: "select", value: raw.select?.name ?? null };
    case "status":
      return { type: "select", value: raw.status?.name ?? null };
    case "multi_select":
      return { type: "multi_select", values: (raw.multi_select ?? []).map((o: any) => o.name) };
    case "date":
      return { type: "date", start: raw.date?.start ?? null, end: raw.date?.end ?? null };
    case "number":
      return { type: "number", value: typeof raw.number === "number" ? raw.number : null };
    case "checkbox":
      return { type: "checkbox", value: Boolean(raw.checkbox) };
    case "people":
      return { type: "people", names: (raw.people ?? []).map((p: any) => p.name ?? p.id) };
    case "url":
      return { type: "url", value: raw.url ?? null };
    case "email":
      return { type: "url", value: raw.email ?? null };
    case "phone_number":
      return { type: "url", value: raw.phone_number ?? null };
    case "created_time":
      return { type: "date", start: raw.created_time ?? null, end: null };
    case "last_edited_time":
      return { type: "date", start: raw.last_edited_time ?? null, end: null };
    case "formula":
      return mapFormula(raw.formula);
    case "rollup":
      return { type: "other", text: summarizeRollup(raw.rollup) };
    case "relation":
      return { type: "other", text: `${(raw.relation ?? []).length} linked` };
    case "files":
      return { type: "other", text: (raw.files ?? []).map((f: any) => f.name).join(", ") };
    default:
      return { type: "other", text: "" };
  }
}

function mapFormula(f: any): PropValue {
  if (!f) return { type: "other", text: "" };
  switch (f.type) {
    case "string":
      return { type: "text", text: f.string ?? "" };
    case "number":
      return { type: "number", value: typeof f.number === "number" ? f.number : null };
    case "boolean":
      return { type: "checkbox", value: Boolean(f.boolean) };
    case "date":
      return { type: "date", start: f.date?.start ?? null, end: f.date?.end ?? null };
    default:
      return { type: "other", text: "" };
  }
}

function summarizeRollup(r: any): string {
  if (!r) return "";
  if (r.type === "number") return String(r.number ?? "");
  if (r.type === "array") return `${(r.array ?? []).length} items`;
  if (r.type === "date") return r.date?.start ?? "";
  return "";
}

export function mapPage(page: RawPage, schema: Schema): Task {
  const values: Record<string, PropValue> = {};
  for (const p of schema.props) {
    const raw = page.properties[p.name];
    values[p.name] = mapPropValue(raw);
  }

  const titleVal = values[schema.titleProp];
  const title = titleVal && titleVal.type === "text" ? titleVal.text : "(untitled)";

  let status: string | null = null;
  if (schema.statusProp) {
    const s = values[schema.statusProp];
    if (s && s.type === "select") status = s.value;
  }

  return {
    id: page.id,
    url: page.url ?? `https://www.notion.so/${page.id.replace(/-/g, "")}`,
    title: title || "(untitled)",
    status,
    values,
    createdTime: page.created_time,
    lastEditedTime: page.last_edited_time,
  };
}
