import { Schema, PropType } from "../notion/types.js";
import { slugifyProp } from "./options.js";

// Short aliases for the common, known properties (spec).
const SHORT_ALIASES: Record<string, string> = {
  client: "c",
  Status: "s",
  Priority: "p",
  "Task type": "t",
  "Due date": "d",
};

// Property types we expose as filter flags.
const FILTERABLE: PropType[] = [
  "select",
  "status",
  "multi_select",
  "date",
  "number",
  "checkbox",
  "rich_text",
  "url",
  "email",
  "phone_number",
  "people",
];

export interface FlagDef {
  propName: string;
  long: string; // e.g. "task-type"
  short?: string; // e.g. "t"
  type: PropType;
}

/** Build the set of dynamic flags from the schema (one per filterable prop). */
export function buildFlagDefs(schema: Schema): FlagDef[] {
  const used = new Set<string>();
  const defs: FlagDef[] = [];
  for (const p of schema.props) {
    if (p.name === schema.titleProp) continue; // title handled by -q/search
    if (!FILTERABLE.includes(p.type)) continue;
    const long = slugifyProp(p.name);
    if (!long || used.has(long)) continue;
    used.add(long);
    defs.push({ propName: p.name, long, short: SHORT_ALIASES[p.name], type: p.type });
  }
  return defs;
}

/** commander option spec string, e.g. "-c, --client <value>". */
export function flagSpec(def: FlagDef): string {
  const value = `<value>`;
  return def.short ? `-${def.short}, --${def.long} ${value}` : `--${def.long} ${value}`;
}

/** Map parsed commander opts back to { propName: value } using flag defs. */
export function collectPropFilters(
  defs: FlagDef[],
  opts: Record<string, unknown>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const def of defs) {
    // commander camelCases long flags: "task-type" -> "taskType"
    const key = camel(def.long);
    const val = opts[key];
    if (typeof val === "string" && val.length) out[def.propName] = val;
  }
  return out;
}

export function camel(s: string): string {
  return s.replace(/-([a-z0-9])/g, (_, ch) => ch.toUpperCase());
}
