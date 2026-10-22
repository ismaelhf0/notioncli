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

type Mode = "green" | "amber" | "blue" | "color";

function resolveMode(): Mode {
  const m = (process.env.NT_THEME ?? "green").toLowerCase();
  if (m === "amber" || m === "blue" || m === "color") return m;
  return "green";
}

export const MODE: Mode = resolveMode();

// Per-mode base palette.
const PALETTE: Record<Mode, { bg: InkColor; fg: InkColor; accent: InkColor; mono: boolean }> = {
  green: { bg: "black", fg: "green", accent: "green", mono: true },
  amber: { bg: "black", fg: "yellow", accent: "yellow", mono: true },
  blue: { bg: "blue", fg: "white", accent: "cyan", mono: false },
  color: { bg: "black", fg: undefined, accent: "magenta", mono: false },
};

export const BACKGROUND: InkColor = PALETTE[MODE].bg;
export const FG: InkColor = PALETTE[MODE].fg;
export const ACCENT: InkColor = PALETTE[MODE].accent;

// Actual terminal fg/bg (hex) applied via OSC escapes for the full-window
// phosphor look. Restored on exit.
const HEX: Record<Mode, { fg: string; bg: string }> = {
  green: { fg: "#2bff5a", bg: "#001400" },
  amber: { fg: "#ffb000", bg: "#160f00" },
  blue: { fg: "#eaeaea", bg: "#000093" },
  color: { fg: "#e0e0e0", bg: "#000000" },
};
export const TERM_FG = HEX[MODE].fg;
export const TERM_BG = HEX[MODE].bg;

/** Base text style every component starts from (sets the phosphor color). */
export const base: Style = { color: FG };
export const muted: Style = { color: FG, dimColor: true };
export const accentStyle: Style = { color: ACCENT, bold: true };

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
