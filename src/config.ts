import os from "node:os";
import path from "node:path";

export const NOTION_VERSION = "2025-09-03";

// Statuses that both mean "finished".
export const DONE_STATUSES = ["Done", "completed"];

// How long a cached schema stays fresh before we re-pull it.
export const SCHEMA_TTL_MS = 10 * 60 * 1000;

export function configDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME;
  const base = xdg && xdg.trim() ? xdg : path.join(os.homedir(), ".config");
  return path.join(base, "nt");
}

export const schemaCachePath = () => path.join(configDir(), "schema.json");
export const lastListPath = () => path.join(configDir(), "last.json");

export function getToken(): string | undefined {
  const t = process.env.NOTION_TOKEN;
  return t && t.trim() ? t.trim() : undefined;
}

export function getDataSourceId(): string {
  const id = process.env.NOTION_DATA_SOURCE_ID;
  if (!id || !id.trim()) {
    throw new Error(
      "NOTION_DATA_SOURCE_ID is not set.\n" +
        "Copy your Tasks Tracker data source id from Notion and: export NOTION_DATA_SOURCE_ID=...",
    );
  }
  return id.trim();
}
