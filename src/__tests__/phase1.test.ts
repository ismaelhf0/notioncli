import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APIErrorCode, ClientErrorCode, APIResponseError, RequestTimeoutError } from "@notionhq/client";
import { splitKeys } from "../ui/keys.js";
import { sanitizeText, writePrivateFile } from "../config.js";
import { localFromPayload, restorePayload } from "../ui/useTasks.js";
import { mapPropValue } from "../notion/mappers.js";
import { withNotion, isNetworkError, NtError } from "../notion/client.js";

describe("splitKeys", () => {
  it("splits a burst of arrows + enter into separate keys", () => {
    expect(splitKeys("\x1b[B\x1b[B\x1b[B\r")).toEqual(["\x1b[B", "\x1b[B", "\x1b[B", "\r"]);
  });
  it("splits repeated letters and keeps multi-byte chars whole", () => {
    expect(splitKeys("ddé")).toEqual(["d", "d", "é"]);
  });
  it("keeps modifier sequences intact (shift+right)", () => {
    expect(splitKeys("\x1b[1;2C")).toEqual(["\x1b[1;2C"]);
  });
  it("keeps a lone escape", () => {
    expect(splitKeys("\x1b")).toEqual(["\x1b"]);
  });
});

describe("sanitizeText", () => {
  it("strips escape sequences' control bytes but keeps newlines and tabs", () => {
    const evil = "Task\x1b]52;c;ZXZpbA==\x07 name\n\tnext";
    expect(sanitizeText(evil)).toBe("Task]52;c;ZXZpbA== name\n\tnext");
  });
  it("is applied to Notion titles", () => {
    const v = mapPropValue({ type: "title", title: [{ plain_text: "a\x1b[2Jb" }] });
    expect(v).toEqual({ type: "text", text: "a[2Jb" });
  });
});

describe("undo payloads", () => {
  it("restores status, select (incl. empty) and multi_select", () => {
    expect(restorePayload("status", { type: "select", value: "To Do" })).toEqual({ status: { name: "To Do" } });
    expect(restorePayload("select", { type: "select", value: null })).toEqual({ select: null });
    expect(restorePayload("multi_select", { type: "multi_select", values: ["A", "B"] })).toEqual({
      multi_select: [{ name: "A" }, { name: "B" }],
    });
    expect(restorePayload("status", { type: "select", value: null })).toBeNull();
  });
  it("reads canonical names back from a payload", () => {
    expect(localFromPayload("status", { status: { name: "In progress" } })).toEqual({ type: "select", value: "In progress" });
    expect(localFromPayload("multi_select", { multi_select: [{ name: "Bug" }] })).toEqual({
      type: "multi_select",
      values: ["Bug"],
    });
  });
});

describe("withNotion retries", () => {
  const timeout = () => new RequestTimeoutError();

  it("retries reads after a timeout", async () => {
    vi.useFakeTimers();
    const fn = vi.fn().mockRejectedValueOnce(timeout()).mockResolvedValueOnce("ok");
    const p = withNotion(fn, "read");
    await vi.runAllTimersAsync();
    await expect(p).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("never retries a create after a timeout (would duplicate the task)", async () => {
    const fn = vi.fn().mockRejectedValue(timeout());
    await expect(withNotion(fn, "create", { idempotent: false })).rejects.toThrow(/may or may not have been saved/);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("turns 'fetch failed' into a friendly offline error", async () => {
    vi.useFakeTimers();
    const err = Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
    expect(isNetworkError(err)).toBe(true);
    const fn = vi.fn().mockRejectedValue(err);
    const p = withNotion(fn, "read");
    const assertion = expect(p).rejects.toThrow(/Can't reach Notion/);
    await vi.runAllTimersAsync();
    await assertion;
    vi.useRealTimers();
  });

  it("points a 401 at nt login", async () => {
    const err = new APIResponseError({
      code: APIErrorCode.Unauthorized,
      status: 401,
      message: "API token is invalid.",
      headers: {},
      rawBodyText: "",
    } as never);
    await expect(withNotion(() => Promise.reject(err))).rejects.toThrow(/nt login/);
  });
  void ClientErrorCode;
  void NtError;
});

describe("private files", () => {
  let dir: string;
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  it("writes owner-only files in an owner-only dir", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "nt-priv-"));
    const file = path.join(dir, "nt", "last.json");
    writePrivateFile(file, "{}");
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
    writePrivateFile(file, "{\"a\":1}");
    expect(fs.readFileSync(file, "utf8")).toBe("{\"a\":1}");
    expect(fs.readdirSync(path.dirname(file))).toEqual(["last.json"]);
  });
});
