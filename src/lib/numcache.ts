import fs from "node:fs";
import fsp from "node:fs/promises";
import { configDir, getDataSourceId, lastListPath } from "../config.js";

export interface ListEntry {
  num: number;
  id: string;
  title: string;
}

interface LastList {
  dataSourceId: string;
  savedAt: number;
  entries: ListEntry[];
}

export async function saveLastList(entries: ListEntry[]): Promise<void> {
  await fsp.mkdir(configDir(), { recursive: true });
  const payload: LastList = {
    dataSourceId: getDataSourceId(),
    savedAt: Date.now(),
    entries,
  };
  await fsp.writeFile(lastListPath(), JSON.stringify(payload, null, 2), "utf8");
}

function readLastList(): LastList | null {
  try {
    return JSON.parse(fs.readFileSync(lastListPath(), "utf8")) as LastList;
  } catch {
    return null;
  }
}

const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

/**
 * Resolve a `nt show/start/done <ref>` argument into a Notion page id.
 * A raw UUID (dashed or not) passes through; a number maps via the last list.
 */
export function resolveRef(ref: string): string {
  const s = ref.trim();
  if (UUID_RE.test(s)) return normalizeId(s);

  const n = Number(s);
  if (!Number.isInteger(n)) {
    throw new Error(`"${ref}" is not a task number or id. Run \`nt ls\` first.`);
  }
  const last = readLastList();
  if (!last || last.entries.length === 0) {
    throw new Error("No cached list. Run `nt ls` first, then use the shown numbers.");
  }
  const hit = last.entries.find((e) => e.num === n);
  if (!hit) {
    throw new Error(`No task #${n} in the last list (it had ${last.entries.length} items). Run \`nt ls\` again.`);
  }
  return hit.id;
}

function normalizeId(id: string): string {
  const hex = id.replace(/-/g, "").toLowerCase();
  if (hex.length !== 32) return id;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
