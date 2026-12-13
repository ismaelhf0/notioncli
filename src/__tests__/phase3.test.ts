import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sortTasks } from "../lib/filters.js";
import { sameValue } from "../ui/useTasks.js";
import { Schema, Task } from "../notion/types.js";

const schema: Schema = {
  dataSourceId: "ds",
  titleProp: "Task name",
  statusProp: "Status",
  fetchedAt: 0,
  props: [
    { name: "Task name", type: "title" },
    { name: "Priority", type: "select", options: [{ name: "High" }, { name: "Medium" }, { name: "Low" }] },
    { name: "Due date", type: "date" },
  ],
};
const task = (id: string, title: string, prio: string | null, due: string | null, edited: string): Task => ({
  id,
  url: "",
  title,
  status: "To Do",
  lastEditedTime: edited,
  values: {
    Priority: { type: "select", value: prio },
    "Due date": { type: "date", start: due, end: null },
  },
});
const T = [
  task("a", "beta", "Low", "2026-01-01", "2026-12-01"),
  task("b", "Alpha", "High", "2026-03-01", "2026-12-03"),
  task("c", "gamma", null, null, "2026-12-02"),
  task("d", "delta", "High", "2026-02-01", "2026-11-01"),
];

describe("sortTasks", () => {
  const ids = (mode: Parameters<typeof sortTasks>[2]) => sortTasks(T, schema, mode).map((t) => t.id);
  it("due: soonest first, undated last", () => expect(ids("due")).toEqual(["a", "d", "b", "c"]));
  it("priority: Notion option order, ties by due, none last", () => expect(ids("priority")).toEqual(["d", "b", "a", "c"]));
  it("recent: last edited first", () => expect(ids("recent")).toEqual(["b", "c", "a", "d"]));
  it("name: case-insensitive", () => expect(ids("name")).toEqual(["b", "a", "d", "c"]));
});

describe("sameValue (conflict check)", () => {
  it("treats empty and missing as equal, compares content otherwise", () => {
    expect(sameValue(undefined, { type: "select", value: null })).toBe(true);
    expect(sameValue({ type: "multi_select", values: ["a", "b"] }, { type: "multi_select", values: ["b", "a"] })).toBe(true);
    expect(sameValue({ type: "select", value: "To Do" }, { type: "select", value: "Done" })).toBe(false);
    expect(sameValue({ type: "date", start: "2026-01-01", end: null }, { type: "date", start: "2026-01-02", end: null })).toBe(false);
  });
});

describe("task cache + keyring (isolated config dir, fake secret-tool)", () => {
  let dir: string;
  const env = { ...process.env };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "nt-p3-"));
    process.env.XDG_CONFIG_HOME = path.join(dir, "cfg");
    process.env.NOTION_DATA_SOURCE_ID = "11111111-1111-1111-1111-111111111111";
    delete process.env.NOTION_TOKEN;
    vi.resetModules();
  });
  afterEach(() => {
    process.env = { ...env };
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("saves and reads the task cache owner-only, and ignores another database's cache", async () => {
    const { saveTasksCache, readTasksCache } = await import("../lib/taskcache.js");
    saveTasksCache(T);
    const file = path.join(dir, "cfg", "nt", "tasks.json");
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(readTasksCache()?.tasks.map((t) => t.id)).toEqual(["a", "b", "c", "d"]);
    process.env.NOTION_DATA_SOURCE_ID = "22222222-2222-2222-2222-222222222222";
    expect(readTasksCache()).toBeNull();
  });

  /** A fake secret-tool that keeps the secret in a file. */
  function fakeSecretTool() {
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    const store = path.join(dir, "secret");
    fs.writeFileSync(
      path.join(bin, "secret-tool"),
      `#!/bin/sh
# behaves like the real tool: no --version, usage + exit 2 without arguments
[ $# -eq 0 ] && { echo "usage: secret-tool store ..." >&2; exit 2; }
case "$1" in
  store) cat > "${store}"; exit 0;;
  lookup) [ -f "${store}" ] && cat "${store}" && exit 0; exit 1;;
  clear) rm -f "${store}"; exit 0;;
esac
exit 2
`,
      { mode: 0o755 },
    );
    process.env.PATH = `${bin}:${process.env.PATH}`;
    process.env.DBUS_SESSION_BUS_ADDRESS = "fake";
    delete process.env.NT_NO_KEYRING;
    return store;
  }

  it("stores the token in the keyring, not the file, and reads it back", async () => {
    const store = fakeSecretTool();
    const cfg = await import("../config.js");
    expect(cfg.saveCredentials({ token: "ntn_secret", dataSourceId: "ds-1" })).toBe("keyring");
    const file = fs.readFileSync(cfg.credentialsPath(), "utf8");
    expect(file).not.toContain("ntn_secret");
    expect(fs.readFileSync(store, "utf8")).toBe("ntn_secret");
    vi.resetModules(); // new process: no cached token
    const fresh = await import("../config.js");
    expect(fresh.getToken()).toBe("ntn_secret");
  });

  it("moves a plain-text token into the keyring once", async () => {
    const store = fakeSecretTool();
    const cfg = await import("../config.js");
    cfg.writePrivateFile(cfg.credentialsPath(), JSON.stringify({ token: "ntn_old", dataSourceId: "ds-1" }));
    expect(cfg.migrateTokenToKeyring()).toBe(true);
    expect(fs.readFileSync(cfg.credentialsPath(), "utf8")).not.toContain("ntn_old");
    expect(fs.readFileSync(store, "utf8")).toBe("ntn_old");
    expect(cfg.migrateTokenToKeyring()).toBe(false);
  });

  it("falls back to the 0600 file when there is no keyring", async () => {
    process.env.NT_NO_KEYRING = "1";
    const cfg = await import("../config.js");
    expect(cfg.saveCredentials({ token: "ntn_file", dataSourceId: "ds-1" })).toBe("file");
    expect(cfg.getToken()).toBe("ntn_file");
  });

  it("logout removes the keyring entry and every cached file", async () => {
    const store = fakeSecretTool();
    const cfg = await import("../config.js");
    cfg.saveCredentials({ token: "ntn_x", dataSourceId: "ds-1" });
    const { saveTasksCache } = await import("../lib/taskcache.js");
    saveTasksCache(T);
    expect(cfg.deleteCredentials()).toBe(true);
    expect(fs.existsSync(store)).toBe(false);
    expect(fs.readdirSync(path.join(dir, "cfg", "nt"))).toEqual([]);
  });
});
