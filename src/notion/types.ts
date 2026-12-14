// Domain-side representation. We keep the Notion shape out of the UI/commands.

export type PropType =
  | "title"
  | "rich_text"
  | "select"
  | "status"
  | "multi_select"
  | "date"
  | "number"
  | "checkbox"
  | "people"
  | "url"
  | "email"
  | "phone_number"
  | "formula"
  | "rollup"
  | "relation"
  | "files"
  | "created_time"
  | "last_edited_time"
  | "created_by"
  | "last_edited_by"
  | "unknown";

// Property types we know how to filter on and/or write to.
export const WRITABLE_TYPES: PropType[] = [
  "title",
  "rich_text",
  "select",
  "status",
  "multi_select",
  "date",
  "number",
  "checkbox",
  "url",
  "email",
  "phone_number",
];

// Option-bearing property types (select-like).
export const OPTION_TYPES: PropType[] = ["select", "status", "multi_select"];

export interface PropOption {
  id?: string;
  name: string;
  color?: string;
}

export interface PropSchema {
  name: string; // exact Notion property name, case-sensitive
  type: PropType;
  options?: PropOption[]; // for select/status/multi_select
}

export interface Schema {
  dataSourceId: string;
  /** Database name shown in Settings → Account. */
  title?: string;
  titleProp: string; // name of the title property
  statusProp?: string; // name of the status property, if any
  props: PropSchema[];
  fetchedAt: number; // epoch ms
}

// A single property value, normalized for display/filtering.
export type PropValue =
  | { type: "text"; text: string }
  | { type: "select"; value: string | null }
  | { type: "multi_select"; values: string[] }
  | { type: "date"; start: string | null; end: string | null }
  | { type: "number"; value: number | null }
  | { type: "checkbox"; value: boolean }
  | { type: "people"; names: string[] }
  | { type: "url"; value: string | null }
  | { type: "other"; text: string };

export interface Task {
  id: string;
  url: string;
  title: string;
  status: string | null;
  values: Record<string, PropValue>; // keyed by exact property name
  createdTime?: string;
  lastEditedTime?: string;
}
