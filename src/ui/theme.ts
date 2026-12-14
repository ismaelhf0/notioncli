import { ThemeName, effectiveTheme } from "../settings.js";
import { isDoneStatus } from "../notion/mappers.js";
import { isOverdue, isToday, dayPart } from "../lib/dates.js";

/**
 * Colors are exact hex values, never ANSI names ("yellow", "red"…): terminal
 * themes redefine the named colors (Omarchy's light "White" theme makes
 * yellow #4a4a4a), which on nt's dark background became unreadable.
 */
export type InkColor = string | undefined;

/** Fixed signal colors (errors, status, priority…), bright on a dark background. */
export const C = {
  red: "#ff5f5f",
  yellow: "#ffd75f",
  green: "#5fff87",
  blue: "#5f87ff",
  cyan: "#5fd7ff",
  magenta: "#ff5fd7",
  gray: "#949494",
} as const;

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
// `dim` is the muted text color: an explicit shade instead of the terminal's
// "faint" attribute, which some terminals render far too dark.
const PALETTE: Record<Mode, { bg: InkColor; fg: InkColor; dim: string; accent: InkColor; mono: boolean }> = {
  green: { bg: "#001400", fg: "#2bff5a", dim: "#1fa83f", accent: "#2bff5a", mono: true },
  amber: { bg: "#160f00", fg: "#ffb000", dim: "#b07a00", accent: "#ffb000", mono: true },
  blue: { bg: "#000093", fg: "#eaeaea", dim: "#a0a0d8", accent: "#5fffff", mono: false },
  color: { bg: "#000000", fg: "#e0e0e0", dim: "#8a8a8a", accent: C.magenta, mono: false },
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
export const muted: Style = { color: PALETTE[MODE].dim };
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
  Object.assign(muted, { color: PALETTE[mode].dim, dimColor: undefined });
  Object.assign(accentStyle, { color: ACCENT, bold: true });
  if (writeTerminal && process.stdout.isTTY) process.stdout.write(osc(10, TERM_FG) + osc(11, TERM_BG));
}

export function statusStyle(status: string | null): Style {
  const { mono } = PALETTE[MODE];
  if (!status) return muted;
  const s = status.toLowerCase();
  if (mono) {
    if (isDoneStatus(status)) return { color: PALETTE[MODE].dim };
    if (s === "in progress" || s === "waiting for validation") return { color: FG, bold: true };
    return { color: FG };
  }
  if (isDoneStatus(status)) return { color: C.green };
  if (s === "in progress") return { color: MODE === "blue" ? C.cyan : C.blue };
  if (s === "waiting for validation") return { color: C.cyan };
  return { color: FG };
}

export function priorityStyle(p: string): Style {
  const { mono } = PALETTE[MODE];
  const s = p.toLowerCase();
  if (mono) {
    if (s === "high") return { color: FG, bold: true };
    if (s === "low") return { color: PALETTE[MODE].dim };
    return { color: FG };
  }
  if (s === "high") return { color: C.red, bold: true };
  if (s === "medium") return { color: C.yellow };
  if (s === "low") return { color: C.gray };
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
  if (over) return { color: C.red, bold: true };
  if (today) return { color: C.yellow };
  return { color: FG };
}

export const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
