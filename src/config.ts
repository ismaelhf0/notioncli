import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { keyringClear, keyringLookup, keyringStore } from "./lib/keyring.js";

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
export const tasksCachePath = () => path.join(configDir(), "tasks.json");

export const credentialsPath = () => path.join(configDir(), "credentials.json");

export interface Credentials {
  token?: string;
  dataSourceId?: string;
  /** "keyring" when the token lives in the desktop keyring, not this file. */
  tokenIn?: "keyring";
  /** The user chose to keep the token in this file (Settings → Account). */
  preferFile?: boolean;
}

/** Read saved credentials (written by the setup screen). Never throws. */
export function readCredentials(): Credentials {
  try {
    const raw = JSON.parse(fs.readFileSync(credentialsPath(), "utf8")) as Credentials;
    return {
      preferFile: raw.preferFile === true ? true : undefined,
      tokenIn: raw.tokenIn === "keyring" ? "keyring" : undefined,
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

/**
 * Save credentials. The token goes to the desktop keyring when one is
 * available, otherwise into ~/.config/nt/credentials.json (owner-only).
 * Returns where the token ended up.
 */
export function saveCredentials(creds: Credentials): "keyring" | "file" {
  const { token, dataSourceId } = creds;
  if (token && keyringStore(token)) {
    writePrivateFile(credentialsPath(), JSON.stringify({ dataSourceId, tokenIn: "keyring" }, null, 2) + "\n");
    return "keyring";
  }
  writePrivateFile(credentialsPath(), JSON.stringify({ token, dataSourceId }, null, 2) + "\n");
  return "file";
}

/** Where the token in use comes from. */
export function tokenLocation(): "env" | "keyring" | "file" | "none" {
  if (process.env.NOTION_TOKEN && process.env.NOTION_TOKEN.trim()) return "env";
  const c = readCredentials();
  if (c.token) return "file";
  if (c.tokenIn === "keyring") return "keyring";
  return "none";
}

/**
 * Move the saved token between the keyring and the private file.
 * Returns where it ended up (unchanged when the keyring isn't available).
 */
export function moveToken(to: "keyring" | "file"): "keyring" | "file" | "none" {
  const c = readCredentials();
  const token = c.token ?? (c.tokenIn === "keyring" ? keyringLookup() : undefined);
  if (!token) return "none";
  if (to === "keyring") return saveCredentials({ token, dataSourceId: c.dataSourceId });
  writePrivateFile(
    credentialsPath(),
    JSON.stringify({ token, dataSourceId: c.dataSourceId, preferFile: true }, null, 2) + "\n",
  );
  if (c.tokenIn === "keyring") keyringClear();
  return "file";
}

/**
 * Move a token saved in plain text (older nt versions) into the keyring.
 * Returns true when it moved. Safe to call on every start.
 */
export function migrateTokenToKeyring(): boolean {
  const c = readCredentials();
  if (!c.token || c.tokenIn === "keyring" || c.preferFile) return false;
  return saveCredentials({ token: c.token, dataSourceId: c.dataSourceId }) === "keyring";
}

/** Delete saved credentials. Returns true if a file was removed. */
export function deleteCredentials(): boolean {
  const hadKeyring = readCredentials().tokenIn === "keyring";
  if (hadKeyring) keyringClear();
  // cached task data is private too: remove it with the login
  for (const f of ["schema.json", "last.json", "tasks.json"]) {
    try {
      fs.unlinkSync(path.join(configDir(), f));
    } catch {
      /* not there */
    }
  }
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
  const c = readCredentials();
  if (c.token) return c.token;
  return c.tokenIn === "keyring" ? keyringLookup() : undefined;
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
