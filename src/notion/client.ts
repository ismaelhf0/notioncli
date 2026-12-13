import { Client, APIErrorCode, ClientErrorCode, LogLevel, isNotionClientError } from "@notionhq/client";
import { NOTION_VERSION, getToken, readCredentials } from "../config.js";

export class NtError extends Error {
  /** "offline" when Notion couldn't be reached at all. */
  code?: "offline";
  constructor(message: string, code?: "offline") {
    super(message);
    this.name = "NtError";
    this.code = code;
  }
}

export const isOffline = (err: unknown) => err instanceof NtError && err.code === "offline";

let cached: Client | null = null;

/** Forget the cached client so the next call picks up newly saved credentials. */
export function resetClient(): void {
  cached = null;
}

export function getClient(): Client {
  if (cached) return cached;
  const token = getToken();
  if (!token && readCredentials().tokenIn === "keyring") {
    throw new NtError(
      "Couldn't read your Notion token from the system keyring (locked, or no desktop session here).\n" +
        "Unlock the keyring and try again, run `nt login`, or set NOTION_TOKEN.",
    );
  }
  if (!token) {
    throw new NtError(
      "NOTION_TOKEN is not set.\n" +
        "Run `nt login` to enter it (saved to ~/.config/nt/credentials.json),\n" +
        "or: export NOTION_TOKEN=secret_xxx",
    );
  }
  cached = makeClient(token);
  return cached;
}

/**
 * The SDK logs every failed request to stderr ("@notionhq/client warn: …")
 * before nt can show its own message. Keep it silent unless NT_DEBUG is set.
 */
export function makeClient(token: string): Client {
  const debug = Boolean(process.env.NT_DEBUG);
  return new Client({
    auth: token,
    notionVersion: NOTION_VERSION,
    logLevel: debug ? LogLevel.DEBUG : LogLevel.ERROR,
    logger: debug ? undefined : () => {},
  });
}

const NETWORK_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);

/** True for "couldn't reach Notion at all" errors (fetch failed, DNS, refused…). */
export function isNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const cause = (err as { cause?: { code?: string } }).cause;
  if (cause?.code && NETWORK_CODES.has(cause.code)) return true;
  const code = (err as { code?: string }).code;
  if (code && NETWORK_CODES.has(code)) return true;
  return err.name === "TypeError" && /fetch failed/i.test(err.message);
}

export const OFFLINE_MESSAGE = "Can't reach Notion. Check your internet connection and try again.";

export interface NotionCallOpts {
  /**
   * Safe to send twice? Reads and "set field to X" updates are; creating a
   * page is not: if a create times out it may still have gone through, and
   * retrying would make a duplicate task. Non-idempotent calls only retry on
   * 429 (Notion guarantees a rate-limited request was not processed).
   */
  idempotent?: boolean;
}

/**
 * Run a Notion API call with retry/backoff on rate limits (429) and transient
 * errors. Maps common failures to friendly NtError messages.
 */
export async function withNotion<T>(
  fn: () => Promise<T>,
  _label = "Notion request",
  opts: NotionCallOpts = {},
): Promise<T> {
  const idempotent = opts.idempotent ?? true;
  const maxAttempts = 5;
  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    attempt++;
    try {
      return await fn();
    } catch (err: unknown) {
      if (isNotionClientError(err)) {
        // Rate limited: honor Retry-After header, else exponential backoff.
        if (err.code === APIErrorCode.RateLimited && attempt < maxAttempts) {
          const retryAfter = retryAfterMs(err);
          await sleep(retryAfter ?? backoff(attempt));
          continue;
        }
        // Transient service issues: back off and retry (only when safe to repeat).
        if (
          idempotent &&
          (err.code === ClientErrorCode.RequestTimeout ||
            err.code === APIErrorCode.ServiceUnavailable ||
            err.code === APIErrorCode.InternalServerError) &&
          attempt < maxAttempts
        ) {
          await sleep(backoff(attempt));
          continue;
        }
        if (err.code === ClientErrorCode.RequestTimeout) {
          throw new NtError(
            idempotent
              ? "Notion took too long to answer. Try again."
              : "Notion took too long to answer. The change may or may not have been saved: press r (or run `nt ls`) to check before retrying.",
          );
        }
        throw mapNotionError(err);
      }
      if (isNetworkError(err)) {
        // Connection never established: nothing reached Notion, but stay
        // conservative for creates anyway.
        if (idempotent && attempt < 3) {
          await sleep(backoff(attempt));
          continue;
        }
        throw new NtError(OFFLINE_MESSAGE, "offline");
      }
      throw err;
    }
  }
}

export function mapNotionError(err: { code: string; message: string }): NtError {
  switch (err.code) {
    case APIErrorCode.Unauthorized:
      return new NtError(
        "Notion rejected the token (401). Run `nt login` to enter a new one" +
          (process.env.NOTION_TOKEN ? " (NOTION_TOKEN is set in your environment and overrides the saved token)." : "."),
      );
    case APIErrorCode.ObjectNotFound:
      return new NtError(
        "Not found (404). The integration is likely not connected to this database.\n" +
          "In Notion: open the database → ••• menu → Connections → add your integration.\n" +
          "Or the database id is wrong: run `nt login` to set it again.",
      );
    case APIErrorCode.RateLimited:
      return new NtError("Rate limited by Notion (429) and retries were exhausted. Try again shortly.");
    case APIErrorCode.ValidationError:
      return new NtError(`Notion rejected the request (validation): ${err.message}`);
    default:
      return new NtError(`Notion error (${err.code}): ${err.message}`);
  }
}

function retryAfterMs(err: unknown): number | null {
  const headers = (err as { headers?: Record<string, string> }).headers;
  const h = headers?.["retry-after"] ?? headers?.["Retry-After"];
  if (!h) return null;
  const secs = Number(h);
  return Number.isFinite(secs) ? secs * 1000 : null;
}

const backoff = (attempt: number) => Math.min(1000 * 2 ** (attempt - 1), 8000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
