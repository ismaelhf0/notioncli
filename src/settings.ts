import fs from "node:fs";
import path from "node:path";
import { configDir, writePrivateFile } from "./config.js";

export type ThemeName = "green" | "amber" | "blue" | "color";
export type SortName = "due" | "priority" | "recent" | "name";
export type FxName = "boot" | "afterglow" | "blink" | "flicker";
export type ViewName = "list" | "board" | "calendar" | "dashboard";
export type WeekStartName = "monday" | "sunday";

export interface Settings {
  theme: ThemeName;
  effects: Record<FxName, boolean>;
  defaultSort: SortName;
  startToday: boolean;
  /** Client filter applied on start; null = every client. */
  defaultClient: string | null;
  boardShowDone: boolean;
  /** Background refresh in seconds; 0 = off. */
  refreshSecs: number;
  confirmDone: boolean;
  confirmTrash: boolean;
  /** View shown when nt opens. */
  startView: ViewName;
  weekStart: WeekStartName;
  clock24: boolean;
}

export const THEMES: ThemeName[] = ["green", "amber", "blue", "color"];
export const SORTS: SortName[] = ["due", "priority", "recent", "name"];
export const REFRESH_CHOICES = [0, 30, 60, 300];
export const FX_NAMES: FxName[] = ["boot", "blink", "flicker", "afterglow"];
export const VIEWS: ViewName[] = ["dashboard", "list", "board", "calendar"];
export const WEEK_STARTS: WeekStartName[] = ["monday", "sunday"];

export const DEFAULTS: Settings = {
  theme: "green",
  effects: { boot: true, afterglow: true, blink: true, flicker: true },
  defaultSort: "due",
  startToday: false,
  defaultClient: null,
  boardShowDone: true,
  refreshSecs: 60,
  confirmDone: false,
  confirmTrash: true,
  startView: "list",
  weekStart: "monday",
  clock24: true,
};

export const settingsPath = () => path.join(configDir(), "settings.json");

const pick = <T,>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);

/** Keep only known keys with valid values; anything else gets the default. */
export function sanitizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const fx = (r.effects && typeof r.effects === "object" ? r.effects : {}) as Record<string, unknown>;
  const secs = Number(r.refreshSecs);
  return {
    theme: pick(r.theme, THEMES, DEFAULTS.theme),
    effects: {
      boot: bool(fx.boot, true),
      afterglow: bool(fx.afterglow, true),
      blink: bool(fx.blink, true),
      flicker: bool(fx.flicker, true),
    },
    defaultSort: pick(r.defaultSort, SORTS, DEFAULTS.defaultSort),
    startToday: bool(r.startToday, DEFAULTS.startToday),
    defaultClient: typeof r.defaultClient === "string" && r.defaultClient ? r.defaultClient : null,
    boardShowDone: bool(r.boardShowDone, DEFAULTS.boardShowDone),
    refreshSecs: Number.isFinite(secs) && secs >= 0 ? (secs === 0 ? 0 : Math.max(15, Math.round(secs))) : DEFAULTS.refreshSecs,
    confirmDone: bool(r.confirmDone, DEFAULTS.confirmDone),
    confirmTrash: bool(r.confirmTrash, DEFAULTS.confirmTrash),
    startView: pick(r.startView, VIEWS, DEFAULTS.startView),
    weekStart: pick(r.weekStart, WEEK_STARTS, DEFAULTS.weekStart),
    clock24: bool(r.clock24, DEFAULTS.clock24),
  };
}

let cached: Settings | null = null;

/** Saved settings (defaults for anything missing or invalid). Never throws. */
export function loadSettings(): Settings {
  if (cached) return cached;
  try {
    cached = sanitizeSettings(JSON.parse(fs.readFileSync(settingsPath(), "utf8")));
  } catch {
    cached = sanitizeSettings({});
  }
  return cached;
}

export function saveSettings(next: Settings): Settings {
  cached = sanitizeSettings(next);
  writePrivateFile(settingsPath(), JSON.stringify(cached, null, 2) + "\n");
  return cached;
}

/** For tests and after logout. */
export function resetSettingsCache(): void {
  cached = null;
}

// Environment variables still win, so scripts and one-off runs can override.
export const envOverrides = () => ({
  theme: process.env.NT_THEME ? "NT_THEME" : null,
  effects: process.env.NT_FX !== undefined ? "NT_FX" : null,
  refreshSecs: process.env.NT_REFRESH !== undefined ? "NT_REFRESH" : null,
});

/** The theme actually in use: NT_THEME if valid, else the setting. */
export function effectiveTheme(s: Settings = loadSettings()): ThemeName {
  const env = (process.env.NT_THEME ?? "").toLowerCase();
  return THEMES.includes(env as ThemeName) ? (env as ThemeName) : s.theme;
}

/** Refresh interval actually in use, in ms (0 = off). */
export function effectiveRefreshMs(s: Settings = loadSettings()): number {
  const raw = process.env.NT_REFRESH;
  const secs = raw !== undefined ? Number(raw) : s.refreshSecs;
  if (!Number.isFinite(secs) || secs <= 0) return 0;
  return Math.max(15, secs) * 1000;
}

/** Is a CRT effect on? NT_FX (on/off/list) overrides the per-effect settings. */
export function effectOn(name: FxName, s: Settings = loadSettings()): boolean {
  const raw = process.env.NT_FX;
  if (raw !== undefined) {
    const v = raw.toLowerCase().trim();
    if (v === "" || v === "on" || v === "all") return true;
    if (v === "off" || v === "none" || v === "0") return false;
    return v.split(",").map((x) => x.trim()).includes(name);
  }
  return s.effects[name];
}
