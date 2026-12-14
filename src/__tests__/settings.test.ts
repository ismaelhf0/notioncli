import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULTS,
  effectOn,
  effectiveRefreshMs,
  effectiveTheme,
  loadSettings,
  resetSettingsCache,
  sanitizeSettings,
  saveSettings,
  settingsPath,
} from "../settings.js";
import { applyTheme, base, muted, ACCENT } from "../ui/theme.js";
import * as theme from "../ui/theme.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Own config dir per test file: files run in parallel and settings are shared state.
process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "nt-test-"));

const env = { ...process.env };
afterEach(() => {
  process.env = { ...env };
  resetSettingsCache();
});

describe("settings file", () => {
  it("fills in defaults and drops invalid values", () => {
    const s = sanitizeSettings({ theme: "pink", refreshSecs: 5, defaultSort: "priority", effects: { boot: false }, extra: 1 });
    expect(s.theme).toBe("green");
    expect(s.refreshSecs).toBe(15); // clamped: protects Notion's rate limit
    expect(s.defaultSort).toBe("priority");
    expect(s.effects).toEqual({ ...DEFAULTS.effects, boot: false });
    expect(s).not.toHaveProperty("extra");
  });

  it("saves owner-only and reads back", () => {
    saveSettings({ ...DEFAULTS, theme: "amber", confirmDone: true });
    expect(fs.statSync(settingsPath()).mode & 0o777).toBe(0o600);
    resetSettingsCache();
    expect(loadSettings().theme).toBe("amber");
    expect(loadSettings().confirmDone).toBe(true);
  });

  it("survives a corrupt file", () => {
    fs.writeFileSync(settingsPath(), "{nope");
    resetSettingsCache();
    expect(loadSettings()).toEqual(sanitizeSettings({}));
  });
});

describe("environment overrides", () => {
  const s = { ...DEFAULTS, theme: "amber" as const, refreshSecs: 300, effects: { ...DEFAULTS.effects, blink: false } };
  it("NT_THEME / NT_REFRESH / NT_FX win over the file", () => {
    expect(effectiveTheme(s)).toBe("amber");
    process.env.NT_THEME = "blue";
    expect(effectiveTheme(s)).toBe("blue");
    delete process.env.NT_REFRESH;
    expect(effectiveRefreshMs(s)).toBe(300_000);
    process.env.NT_REFRESH = "0";
    expect(effectiveRefreshMs(s)).toBe(0);
    delete process.env.NT_FX;
    expect(effectOn("blink", s)).toBe(false);
    process.env.NT_FX = "blink";
    expect(effectOn("blink", s)).toBe(true);
    expect(effectOn("boot", s)).toBe(false);
  });
});

describe("live theme switch", () => {
  it("updates exported colors and shared styles in place", () => {
    applyTheme("amber", false);
    expect(theme.ACCENT).toBe("#ffb000");
    expect(base.color).toBe("#ffb000");
    applyTheme("green", false);
    expect(theme.ACCENT).toBe("#2bff5a");
    void ACCENT;
  });

  it("uses exact hex colors only: terminal themes can't remap them", () => {
    for (const mode of ["green", "amber", "blue", "color"] as const) {
      applyTheme(mode, false);
      for (const c of [theme.FG, theme.ACCENT, base.color, muted.color]) expect(c).toMatch(/^#[0-9a-f]{6}$/);
      expect(muted.dimColor).toBeFalsy(); // muted is its own shade, not the faint attribute
    }
    applyTheme("green", false);
  });
});
