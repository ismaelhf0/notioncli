import { spawnSync } from "node:child_process";

/**
 * Store the Notion token in the desktop keyring (Secret Service: GNOME
 * Keyring, KWallet…) through `secret-tool`, instead of a plain file.
 * Everything here fails soft: no secret-tool, no D-Bus session (SSH), or a
 * locked keyring the user dismisses → callers fall back to the 0600 file.
 * Set NT_NO_KEYRING=1 to never touch the keyring.
 */
const ATTRS = ["service", "nt-notioncli", "account", "notion-token"];

const disabled = () => Boolean(process.env.NT_NO_KEYRING);

function run(args: string[], input?: string, timeoutMs = 60_000) {
  return spawnSync("secret-tool", args, {
    input,
    encoding: "utf8",
    timeout: timeoutMs, // a locked keyring may show an unlock prompt
    stdio: ["pipe", "pipe", "pipe"],
  });
}

let available: boolean | null = null;
export function keyringAvailable(): boolean {
  if (disabled()) return false;
  if (available !== null) return available;
  if (!process.env.DBUS_SESSION_BUS_ADDRESS && !process.env.XDG_RUNTIME_DIR) return (available = false);
  // secret-tool has no --version: with no arguments it prints usage and
  // exits 2. Only "not installed" (spawn error) means unavailable; whether a
  // keyring service actually answers is learned from store/lookup.
  const r = run([], undefined, 5_000);
  available = !r.error;
  return available;
}

let cachedToken: string | null | undefined;

export function keyringStore(token: string): boolean {
  if (!keyringAvailable()) return false;
  const r = run(["store", "--label=nt: Notion integration token", ...ATTRS], token);
  if (r.error || r.status !== 0) return false;
  cachedToken = token;
  return true;
}

export function keyringLookup(): string | undefined {
  if (cachedToken !== undefined) return cachedToken ?? undefined;
  if (!keyringAvailable()) return undefined;
  const r = run(["lookup", ...ATTRS]);
  const t = !r.error && r.status === 0 ? r.stdout.trim() : "";
  cachedToken = t || null;
  return t || undefined;
}

export function keyringClear(): boolean {
  cachedToken = null;
  if (!keyringAvailable()) return false;
  const r = run(["clear", ...ATTRS]);
  return !r.error && r.status === 0;
}
