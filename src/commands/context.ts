import { getSchema } from "../notion/schema.js";
import { Schema } from "../notion/types.js";
import { matchOption } from "../lib/options.js";
import { NtError } from "../notion/client.js";

export async function loadSchema(force = false): Promise<Schema> {
  return getSchema(force);
}

/** Resolve a user status token to the canonical status name in the schema. */
export function resolveStatusName(schema: Schema, input: string): string {
  if (!schema.statusProp) throw new NtError("This database has no status property.");
  const prop = schema.props.find((p) => p.name === schema.statusProp);
  const options = (prop?.options ?? []).map((o) => o.name);
  return matchOption(input, options);
}

export function statusPayload(schema: Schema, name: string): Record<string, unknown> {
  return { [schema.statusProp as string]: { status: { name } } };
}
