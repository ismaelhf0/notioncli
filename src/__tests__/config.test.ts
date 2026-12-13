import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  credentialsPath,
  extractNotionId,
  findDataSourceId,
  getToken,
  hasCredentials,
  saveCredentials,
} from "../config.js";

const ID = "1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d";
const HEX = ID.replace(/-/g, "");

describe("extractNotionId", () => {
  it("accepts a bare 32-char id", () => expect(extractNotionId(HEX)).toBe(ID));
  it("accepts a dashed id", () => expect(extractNotionId(ID.toUpperCase())).toBe(ID));
  it("pulls the id out of a notion URL", () => {
    expect(extractNotionId(`https://www.notion.so/team/Tasks-Tracker-${HEX}?v=abc`)).toBe(ID);
  });
  it("returns null when there is no id", () => expect(extractNotionId("not an id")).toBeNull());
});

describe("credentials file", () => {
  let dir: string;
  const saved = { ...process.env };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "nt-cfg-"));
    process.env.XDG_CONFIG_HOME = dir;
    delete process.env.NOTION_TOKEN;
    delete process.env.NOTION_DATA_SOURCE_ID;
  });
  afterEach(() => {
    process.env = { ...saved };
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("is missing until saved", () => {
    expect(hasCredentials()).toBe(false);
    expect(getToken()).toBeUndefined();
  });

  it("round-trips and is owner-only", () => {
    saveCredentials({ token: "ntn_test", dataSourceId: ID });
    expect(getToken()).toBe("ntn_test");
    expect(findDataSourceId()).toBe(ID);
    expect(hasCredentials()).toBe(true);
    expect(fs.statSync(credentialsPath()).mode & 0o777).toBe(0o600);
  });

  it("env vars take priority over the file", () => {
    saveCredentials({ token: "ntn_file", dataSourceId: ID });
    process.env.NOTION_TOKEN = "ntn_env";
    expect(getToken()).toBe("ntn_env");
  });
});
