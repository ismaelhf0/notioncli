import { useState } from "react";
import { Box, Text, useInput } from "ink";
import {
  FX_NAMES,
  FxName,
  REFRESH_CHOICES,
  SORTS,
  Settings,
  THEMES,
  VIEWS,
  WEEK_STARTS,
  effectOn,
  effectiveRefreshMs,
  effectiveTheme,
  envOverrides,
  settingsPath,
} from "../settings.js";
import { base, muted, accentStyle, ACCENT } from "./theme.js";

type Row =
  | { kind: "section"; label: string }
  | {
      kind: "choice";
      key: string;
      label: string;
      value: string;
      /** Step to the previous (-1) or next (+1) value. */
      step: (dir: 1 | -1) => void;
      lockedBy?: string | null;
    }
  | { kind: "toggle"; key: string; label: string; on: boolean; flip: () => void; lockedBy?: string | null }
  | { kind: "action"; key: string; label: string; value: string; run: () => void; danger?: boolean; disabled?: string };

interface Props {
  settings: Settings;
  onChange: (next: Settings) => void;
  clients: string[];
  account: {
    database: string;
    tokenIn: "env" | "keyring" | "file" | "none";
    keyringAvailable: boolean;
  };
  onRelogin: () => void;
  onMoveToken: (to: "keyring" | "file") => void;
  onLogout: () => void;
  onClose: () => void;
  /** Lines available for the rows; the list scrolls with the cursor. */
  maxLines?: number;
}

const FX_LABEL: Record<FxName, string> = {
  boot: "Boot animation",
  blink: "Blinking cursor",
  flicker: "Screen flicker",
  afterglow: "Afterglow on changes",
};

const refreshLabel = (s: number) => (s === 0 ? "off" : s < 60 ? `${s}s` : `${s / 60} min`);
const cycle = <T,>(list: readonly T[], cur: T, dir: 1 | -1): T =>
  list[(list.indexOf(cur) + dir + list.length) % list.length];

/**
 * Settings, saved to ~/.config/nt/settings.json as you change them.
 * ↑↓ move · ←→ change · enter toggle / run · esc close.
 */
export function SettingsScreen({ settings: s, onChange, clients, account, onRelogin, onMoveToken, onLogout, onClose, maxLines = 40 }: Props) {
  const env = envOverrides();
  const set = (patch: Partial<Settings>) => onChange({ ...s, ...patch });
  const [confirmLogout, setConfirmLogout] = useState(false);

  const clientChoices = [null, ...clients];
  const rows: Row[] = [
    { kind: "section", label: "Look & feel" },
    {
      kind: "choice",
      key: "theme",
      label: "Theme",
      // when NT_THEME overrides, show the theme actually in use
      value: env.theme ? effectiveTheme(s) : s.theme,
      step: (d) => set({ theme: cycle(THEMES, s.theme, d) }),
      lockedBy: env.theme,
    },
    ...FX_NAMES.map(
      (name): Row => ({
        kind: "toggle",
        key: `fx-${name}`,
        label: FX_LABEL[name],
        on: env.effects ? effectOn(name, s) : s.effects[name],
        flip: () => set({ effects: { ...s.effects, [name]: !s.effects[name] } }),
        lockedBy: env.effects,
      }),
    ),

    { kind: "section", label: "List" },
    {
      kind: "choice",
      key: "sort",
      label: "Default sort",
      value: s.defaultSort,
      step: (d) => set({ defaultSort: cycle(SORTS, s.defaultSort, d) }),
    },
    { kind: "toggle", key: "today", label: "Start with Today filter", on: s.startToday, flip: () => set({ startToday: !s.startToday }) },
    {
      kind: "choice",
      key: "client",
      label: "Default client",
      value: s.defaultClient ?? "every client",
      step: (d) => set({ defaultClient: cycle(clientChoices, clientChoices.includes(s.defaultClient) ? s.defaultClient : null, d) }),
    },
    { kind: "toggle", key: "done", label: "Board shows Done", on: s.boardShowDone, flip: () => set({ boardShowDone: !s.boardShowDone }) },

    { kind: "section", label: "Views" },
    {
      kind: "choice",
      key: "startView",
      label: "Open nt on",
      value: s.startView,
      step: (d) => set({ startView: cycle(VIEWS, s.startView, d) }),
    },
    {
      kind: "choice",
      key: "weekStart",
      label: "Week starts on",
      value: s.weekStart,
      step: (d) => set({ weekStart: cycle(WEEK_STARTS, s.weekStart, d) }),
    },
    {
      kind: "choice",
      key: "clock",
      label: "Clock",
      value: s.clock24 ? "24-hour" : "12-hour",
      step: () => set({ clock24: !s.clock24 }),
    },

    { kind: "section", label: "Sync & safety" },
    {
      kind: "choice",
      key: "refresh",
      label: "Auto-refresh",
      value: env.refreshSecs ? refreshLabel(effectiveRefreshMs(s) / 1000) : refreshLabel(s.refreshSecs),
      step: (d) =>
        set({ refreshSecs: cycle(REFRESH_CHOICES, REFRESH_CHOICES.includes(s.refreshSecs) ? s.refreshSecs : 60, d) }),
      lockedBy: env.refreshSecs,
    },
    { kind: "toggle", key: "confirmDone", label: "Ask before marking Done", on: s.confirmDone, flip: () => set({ confirmDone: !s.confirmDone }) },
    { kind: "toggle", key: "confirmTrash", label: "Ask before trash", on: s.confirmTrash, flip: () => set({ confirmTrash: !s.confirmTrash }) },

    { kind: "section", label: "Account" },
    { kind: "action", key: "db", label: "Database", value: account.database, run: onRelogin },
    {
      kind: "action",
      key: "token",
      label: "Token stored in",
      value:
        account.tokenIn === "keyring"
          ? "system keyring"
          : account.tokenIn === "file"
            ? "file (owner-only)"
            : account.tokenIn === "env"
              ? "NOTION_TOKEN variable"
              : "—",
      run: () => onMoveToken(account.tokenIn === "keyring" ? "file" : "keyring"),
      disabled:
        account.tokenIn === "env"
          ? "set by NOTION_TOKEN"
          : account.tokenIn === "file" && !account.keyringAvailable
            ? "no keyring on this system"
            : undefined,
    },
    { kind: "action", key: "logout", label: "Log out", value: "", run: () => setConfirmLogout(true), danger: true },
  ];

  const selectable = rows.map((r, i) => (r.kind === "section" ? -1 : i)).filter((i) => i >= 0);
  const [pos, setPos] = useState(0);
  const row = rows[selectable[pos]];

  useInput(
    (input, key) => {
      if (key.escape || input === "q" || input === ",") return onClose();
      if (key.upArrow || input === "k") return setPos((p) => Math.max(0, p - 1));
      if (key.downArrow || input === "j" || key.tab) return setPos((p) => Math.min(selectable.length - 1, p + 1));
      if (!row || row.kind === "section") return;
      if ((row.kind === "choice" || row.kind === "toggle") && row.lockedBy) return;
      if (row.kind === "choice" && (key.leftArrow || key.rightArrow || key.return || input === " ")) {
        row.step(key.leftArrow ? -1 : 1);
      } else if (row.kind === "toggle" && (key.leftArrow || key.rightArrow || key.return || input === " ")) {
        row.flip();
      } else if (row.kind === "action" && (key.return || input === " ") && !row.disabled) {
        row.run();
      }
    },
    { isActive: !confirmLogout },
  );

  useInput(
    (input) => {
      setConfirmLogout(false);
      if (input === "y" || input === "Y") onLogout();
    },
    { isActive: confirmLogout },
  );

  const LABEL_W = 28;
  // Scroll window: keep the cursor (and its section header) on screen.
  const lines = Math.max(5, maxLines);
  const cur = selectable[pos] ?? 0;
  let first = 0;
  if (rows.length > lines) {
    first = Math.min(Math.max(0, cur - Math.floor(lines / 2)), rows.length - lines);
    if (first > 0 && rows[first - 1]?.kind === "section" && cur - first < lines - 1) first -= 1;
  }
  const shown = rows.slice(first, first + lines);
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={ACCENT} paddingX={1} flexShrink={0}>
      <Text {...accentStyle}>
        ▓ settings
        {rows.length > lines ? <Text {...muted}>{`  ${first > 0 ? "↑" : " "}${first + lines < rows.length ? "↓" : " "} more`}</Text> : null}
      </Text>
      {shown.map((r, j) => {
        const i = first + j;
        if (r.kind === "section") {
          return (
            <Box key={`s-${r.label}`} flexShrink={0}>
              <Text {...base} bold color={ACCENT}>
                {r.label}
              </Text>
            </Box>
          );
        }
        const active = selectable[pos] === i;
        const locked = (r.kind === "choice" || r.kind === "toggle") && r.lockedBy ? r.lockedBy : null;
        const value =
          r.kind === "toggle" ? (r.on ? "● on" : "○ off") : r.kind === "choice" ? `‹ ${r.value} ›` : r.value;
        const note = locked ? `set by ${locked}` : r.kind === "action" ? r.disabled : undefined;
        return (
          <Box key={r.key} flexShrink={0}>
            <Box width={LABEL_W} flexShrink={0}>
              <Text {...(active ? { ...base, color: ACCENT, bold: true } : muted)} wrap="truncate-end">
                {active ? "› " : "  "}
                {r.label}
              </Text>
            </Box>
            <Text
              {...(r.kind === "action" && r.danger ? { color: "red" as const } : base)}
              inverse={active}
              dimColor={Boolean(locked)}
              wrap="truncate-end"
            >
              {r.kind === "action" && r.danger ? "log out of Notion" : value}
            </Text>
            {note ? <Text {...muted}>{"  "}({note})</Text> : null}
          </Box>
        );
      })}
      <Box marginTop={1} flexShrink={0}>
        {confirmLogout ? (
          <Text color="red" bold>
            Log out? This removes your token and cached tasks. y yes · any other key no
          </Text>
        ) : (
          <Text {...muted} wrap="truncate-end">
            ↑↓ move · ←→ change · enter toggle/open · esc close · saved to {settingsPath()}
          </Text>
        )}
      </Box>
    </Box>
  );
}
