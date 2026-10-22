import { Client, APIErrorCode, ClientErrorCode, isNotionClientError } from "@notionhq/client";
import { NOTION_VERSION, getToken } from "../config.js";

export class NtError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NtError";
  }
}

let cached: Client | null = null;

export function getClient(): Client {
  if (cached) return cached;
  const token = getToken();
  if (!token) {
    throw new NtError(
      "NOTION_TOKEN is not set.\n" +
        "Create an internal integration at https://www.notion.so/my-integrations,\n" +
        "copy its token, then: export NOTION_TOKEN=secret_xxx",
    );
  }
  cached = new Client({ auth: token, notionVersion: NOTION_VERSION });
  return cached;
}

/**
 * Run a Notion API call with retry/backoff on rate limits (429) and transient
 * errors. Maps common failures to friendly NtError messages.
 */
export async function withNotion<T>(fn: () => Promise<T>, _label = "Notion request"): Promise<T> {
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
        // Transient service/network issues: back off and retry.
        if (
          (err.code === ClientErrorCode.RequestTimeout ||
            err.code === APIErrorCode.ServiceUnavailable ||
            err.code === APIErrorCode.InternalServerError) &&
          attempt < maxAttempts
        ) {
          await sleep(backoff(attempt));
          continue;
        }
        throw mapNotionError(err);
      }
      throw err;
    }
  }
}

function mapNotionError(err: { code: string; message: string }): NtError {
  switch (err.code) {
    case APIErrorCode.Unauthorized:
      return new NtError(
        "Notion rejected the token (401). Check NOTION_TOKEN is a valid internal integration secret.",
      );
    case APIErrorCode.ObjectNotFound:
      return new NtError(
        "Not found (404). The integration is likely not connected to this database.\n" +
          "In Notion: open the database → ••• menu → Connections → add your integration.\n" +
          "Also verify NOTION_DATA_SOURCE_ID is correct.",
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
