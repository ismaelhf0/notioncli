import { loadSchema } from "./context.js";
import { createTask } from "../notion/queries.js";
import { coerceToProperty } from "../lib/coerce.js";
import { NtError } from "../notion/client.js";
import { Schema } from "../notion/types.js";
import { info } from "./render.js";

export interface AddOpts {
  client?: string;
  priority?: string;
  status?: string;
  type?: string;
  due?: string;
  desc?: string;
  set?: string[]; // repeatable "Prop=value"
}

// friendly flag -> candidate property names (first match in schema wins)
const FRIENDLY: Record<keyof Omit<AddOpts, "set">, string[]> = {
  client: ["client"],
  priority: ["Priority"],
  status: ["Status"],
  type: ["Task type"],
  due: ["Due date"],
  desc: ["Description"],
};

function findPropByNames(schema: Schema, candidates: string[]) {
  for (const name of candidates) {
    const p =
      schema.props.find((x) => x.name === name) ??
      schema.props.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (p) return p;
  }
  return undefined;
}

export async function cmdAdd(name: string, opts: AddOpts): Promise<void> {
  const schema = await loadSchema();
  const title = name.trim();
  if (!title) throw new NtError("Task name is required: nt add \"My task\"");

  const properties: Record<string, unknown> = {
    [schema.titleProp]: { title: [{ type: "text", text: { content: title } }] },
  };

  for (const [flag, candidates] of Object.entries(FRIENDLY) as [keyof typeof FRIENDLY, string[]][]) {
    const raw = opts[flag];
    if (raw == null) continue;
    const prop = findPropByNames(schema, candidates);
    if (!prop) throw new NtError(`No "${candidates[0]}" property in this database.`);
    Object.assign(properties, coerceToProperty(prop, raw));
  }

  for (const entry of opts.set ?? []) {
    const eq = entry.indexOf("=");
    if (eq < 0) throw new NtError(`--set expects "Prop=value", got "${entry}"`);
    const propName = entry.slice(0, eq).trim();
    const value = entry.slice(eq + 1);
    const prop =
      schema.props.find((p) => p.name === propName) ??
      schema.props.find((p) => p.name.toLowerCase() === propName.toLowerCase());
    if (!prop) {
      throw new NtError(
        `No property "${propName}". Available: ${schema.props.map((p) => p.name).join(", ")}`,
      );
    }
    Object.assign(properties, coerceToProperty(prop, value));
  }

  const task = await createTask(properties, schema);
  console.log(info(`Added "${task.title}"`));
  console.log(`  ${task.url}`);
}
