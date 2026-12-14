import fs from "node:fs";
import path from "node:path";
import { getClient, withNotion } from "./client.js";
import { PropSchema, PropType, Schema, OPTION_TYPES } from "./types.js";
import {
  SCHEMA_TTL_MS,
  configDir,
  getDataSourceId,
  sanitizeText,
  schemaCachePath,
  writePrivateFile,
} from "../config.js";

type RawProp = {
  type: string;
  select?: { options?: { id: string; name: string; color?: string }[] };
  status?: { options?: { id: string; name: string; color?: string }[] };
  multi_select?: { options?: { id: string; name: string; color?: string }[] };
};

export function parseSchema(dataSourceId: string, properties: Record<string, RawProp>): Schema {
  const props: PropSchema[] = [];
  let titleProp = "Task name";
  let statusProp: string | undefined;

  for (const [rawName, raw] of Object.entries(properties)) {
    const name = rawName; // exact: property names are API keys
    const type = raw.type as PropType;
    const p: PropSchema = { name, type };
    if (OPTION_TYPES.includes(type)) {
      const bag = (raw as Record<string, { options?: { id: string; name: string; color?: string }[] }>)[type];
      // Option names are written back to Notion by name, so keep them exact
      // unless they contain control characters (which Notion would never need).
      p.options = (bag?.options ?? []).map((o) => ({ id: o.id, name: sanitizeText(o.name), color: o.color }));
    }
    if (type === "title") titleProp = name;
    if (type === "status") statusProp = name;
    props.push(p);
  }

  return { dataSourceId, titleProp, statusProp, props, fetchedAt: Date.now() };
}

export async function fetchSchema(): Promise<Schema> {
  const dataSourceId = getDataSourceId();
  const client = getClient();
  const res = await withNotion(
    () => client.dataSources.retrieve({ data_source_id: dataSourceId }),
    "retrieve data source",
  );
  const raw = res as { properties: Record<string, RawProp>; title?: { plain_text?: string }[] };
  const schema = parseSchema(dataSourceId, raw.properties);
  schema.title = sanitizeText((raw.title ?? []).map((t) => t.plain_text ?? "").join("")) || undefined;
  await writeCache(schema);
  return schema;
}

function readCache(): Schema | null {
  try {
    const raw = fs.readFileSync(schemaCachePath(), "utf8");
    return JSON.parse(raw) as Schema;
  } catch {
    return null;
  }
}

async function writeCache(schema: Schema): Promise<void> {
  writePrivateFile(schemaCachePath(), JSON.stringify(schema, null, 2));
}

/**
 * Return a usable schema. Uses the cache when fresh (and for the right data
 * source). Set force=true (nt refresh) to always re-pull.
 */
export async function getSchema(force = false): Promise<Schema> {
  const dataSourceId = getDataSourceId();
  if (!force) {
    const cached = readCache();
    if (
      cached &&
      cached.dataSourceId === dataSourceId &&
      Date.now() - cached.fetchedAt < SCHEMA_TTL_MS
    ) {
      return cached;
    }
  }
  return fetchSchema();
}

/** Synchronous cached read used while building CLI flags; null if absent. */
export function getCachedSchemaSync(): Schema | null {
  const cached = readCache();
  if (!cached) return null;
  if (cached.dataSourceId !== getDataSourceId()) return null;
  return cached;
}

export function findProp(schema: Schema, name: string): PropSchema | undefined {
  return schema.props.find((p) => p.name === name);
}

export function hasSchemaCache(): boolean {
  return fs.existsSync(path.join(configDir(), "schema.json"));
}
