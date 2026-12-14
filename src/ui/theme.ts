import { ThemeName, effectiveTheme } from "../settings.js";
import { isDoneStatus } from "../notion/mappers.js";
import { isOverdue, isToday, dayPart } from "../lib/dates.js";

export type InkColor =
  | "red"
  | "yellow"
  | "blue"
  | "green"
  | "cyan"
  | "magenta"
  | "gray"
  | "white"
  | "black"
  | undefined;

/** A bundle of ink <Text> styling props. */
export interface Style {
  color?: InkColor;
  backgroundColor?: InkColor;
  bold?: boolean;
  dimColor?: boolean;
  inverse?: boolean;
}

type Mode = ThemeName;

// These are `let` on purpose: applyTheme() reassigns them and every importer
// sees the new value (ES module live bindings), so the theme can change while
// the app runs. Components re-read them on the next render.
export let MODE: Mode = effectiveTheme();

// Per-mode base palette.
const PALETTE: Record<Mode, { bg: InkColor; fg: InkColor; accent: InkColor; mono: boolean }> = {
  green: { bg: "black", fg: "green", accent: "green", mono: true },
  amber: { bg: "black", fg: "yellow", accent: "yellow", mono: true },
  blue: { bg: "blue", fg: "white", accent: "cyan", mono: false },
  color: { bg: "black", fg: undefined, accent: "magenta", mono: false },
};

export let BACKGROUND: InkColor = PALETTE[MODE].bg;
export let FG: InkColor = PALETTE[MODE].fg;
export let ACCENT: InkColor = PALETTE[MODE].accent;

// Actual terminal fg/bg (hex) applied via OSC escapes for the full-window
// phosphor look. Restored on exit.
const HEX: Record<Mode, { fg: string; bg: string }> = {
  green: { fg: "#2bff5a", bg: "#001400" },
  amber: { fg: "#ffb000", bg: "#160f00" },
  blue: { fg: "#eaeaea", bg: "#000093" },
  color: { fg: "#e0e0e0", bg: "#000000" },
};
export let TERM_FG = HEX[MODE].fg;
export let TERM_BG = HEX[MODE].bg;

/** Base text style every component starts from (sets the phosphor color). */
export const base: Style = { color: FG };
export const muted: Style = { color: FG, dimColor: true };
export const accentStyle: Style = { color: ACCENT, bold: true };

const osc = (code: number, color: string) => `\x1b]${code};${color}\x07`;

/**
 * Switch the palette now. Style objects are updated in place (components hold
 * references to them) and, when running full-screen, the terminal's own
 * foreground/background are re-sent so the whole window changes.
 */
export function applyTheme(mode: Mode, writeTerminal = true): void {
  MODE = mode;
  BACKGROUND = PALETTE[mode].bg;
  FG = PALETTE[mode].fg;
  ACCENT = PALETTE[mode].accent;
  TERM_FG = HEX[mode].fg;
  TERM_BG = HEX[mode].bg;
  Object.assign(base, { color: FG });
  Object.assign(muted, { color: FG, dimColor: true });
  Object.assign(accentStyle, { color: ACCENT, bold: true });
  if (writeTerminal && process.stdout.isTTY) process.stdout.write(osc(10, TERM_FG) + osc(11, TERM_BG));
}

export function statusStyle(status: string | null): Style {
  const { mono } = PALETTE[MODE];
  if (!status) return muted;
  const s = status.toLowerCase();
  if (mono) {
    if (isDoneStatus(status)) return { color: FG, dimColor: true };
    if (s === "in progress" || s === "waiting for validation") return { color: FG, bold: true };
    return { color: FG };
  }
  if (isDoneStatus(status)) return { color: "green" };
  if (s === "in progress") return { color: MODE === "blue" ? "cyan" : "blue" };
  if (s === "waiting for validation") return { color: "cyan" };
  return { color: FG };
}

export function priorityStyle(p: string): Style {
  const { mono } = PALETTE[MODE];
  const s = p.toLowerCase();
  if (mono) {
    if (s === "high") return { color: FG, bold: true };
    if (s === "low") return { color: FG, dimColor: true };
    return { color: FG };
  }
  if (s === "high") return { color: "red", bold: true };
  if (s === "medium") return { color: "yellow" };
  if (s === "low") return { color: "gray" };
  return { color: FG };
}

export function dueStyle(start: string | null): Style {
  const { mono } = PALETTE[MODE];
  if (!dayPart(start)) return muted;
  const over = isOverdue(start);
  const today = isToday(start);
  if (mono) {
    if (over || today) return { color: FG, bold: true };
    return { color: FG };
  }
  if (over) return { color: "red", bold: true };
  if (today) return { color: "yellow" };
  return { color: FG };
}

export const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
