import fs from "node:fs";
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

export const credentialsPath = () => path.join(configDir(), "credentials.json");

export interface Credentials {
  token?: string;
  dataSourceId?: string;
}

/** Read saved credentials (written by the setup screen). Never throws. */
export function readCredentials(): Credentials {
  try {
    const raw = JSON.parse(fs.readFileSync(credentialsPath(), "utf8")) as Credentials;
    return {
      token: typeof raw.token === "string" && raw.token.trim() ? raw.token.trim() : undefined,
      dataSourceId:
        typeof raw.dataSourceId === "string" && raw.dataSourceId.trim()
          ? raw.dataSourceId.trim()
          : undefined,
    };
  } catch {
    return {};
  }
}

/**
 * Write a file under ~/.config/nt readable by the owner only (dir 700, file
 * 600). Everything nt stores (token, task titles, client names) is private.
 * Writes to a temp file then renames, so a crash never leaves a half file.
 */
export function writePrivateFile(file: string, data: string): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

/** Save credentials to ~/.config/nt/credentials.json, readable by the owner only. */
export function saveCredentials(creds: Credentials): void {
  writePrivateFile(credentialsPath(), JSON.stringify(creds, null, 2) + "\n");
}

/** Delete saved credentials. Returns true if a file was removed. */
export function deleteCredentials(): boolean {
  try {
    fs.unlinkSync(credentialsPath());
    return true;
  } catch {
    return false;
  }
}

/** Token from NOTION_TOKEN, else from the saved credentials file. */
export function getToken(): string | undefined {
  const t = process.env.NOTION_TOKEN;
  if (t && t.trim()) return t.trim();
  return readCredentials().token;
}

/** Data source id from NOTION_DATA_SOURCE_ID, else the saved credentials, else undefined. */
export function findDataSourceId(): string | undefined {
  const id = process.env.NOTION_DATA_SOURCE_ID;
  if (id && id.trim()) return id.trim();
  return readCredentials().dataSourceId;
}

export function getDataSourceId(): string {
  const id = findDataSourceId();
  if (!id) {
    throw new Error(
      "NOTION_DATA_SOURCE_ID is not set.\n" +
        "Run `nt login` to enter it, or: export NOTION_DATA_SOURCE_ID=...",
    );
  }
  return id;
}

/**
 * Strip terminal control characters from text that came from Notion. A task
 * title containing ESC sequences could otherwise retitle the terminal, write
 * the clipboard (OSC 52) or garble the screen. Newlines and tabs are kept.
 */
export function sanitizeText(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
}

export const hasCredentials = () => Boolean(getToken() && findDataSourceId());

/**
 * Pull a Notion id out of whatever was pasted: a bare id (with or without
 * dashes) or a notion.so URL. Returns the dashed UUID form, or null.
 */
export function extractNotionId(input: string): string | null {
  const s = input.trim();
  const dashed = s.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  const hex = dashed ? dashed[0].replace(/-/g, "") : s.match(/[0-9a-f]{32}/i)?.[0];
  if (!hex) return null;
  const h = hex.toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
