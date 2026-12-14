import { ReactNode, useMemo } from "react";
import { Box, Key, Text, useInput } from "ink";
import { Schema, Task } from "../notion/types.js";
import { propValueToString } from "../lib/display.js";
import { todayISO } from "../lib/dates.js";
import { bar, dashboardStats, isoWeek, longDay, relativeDay, sparkline } from "../lib/calendar.js";
import { ACCENT, base, muted, statusStyle } from "./theme.js";
import { useNow } from "./useNow.js";

interface Props {
  tasks: Task[];
  schema: Schema;
  width: number;
  height: number;
  selId: string | null;
  setSelId: (id: string | null) => void;
  active: boolean;
  clock24: boolean;
  blink: boolean;
  syncedAt: number | null;
  offlineSince: number | null;
  refreshMs: number;
  clientLabel: string;
  onOpen: (t: Task) => void;
  onDone: (t: Task) => void;
  onStart: (t: Task) => void;
  onTrash: (t: Task) => void;
  onBrowser: (t: Task) => void;
  onBack: () => void;
  onOtherKey: (input: string, key: Key) => void;
}

// ── big clock ────────────────────────────────────────────────────────────
const FONT: Record<string, string[]> = {
  "0": ["###", "# #", "# #", "# #", "###"],
  "1": [" # ", "## ", " # ", " # ", "###"],
  "2": ["###", "  #", "###", "#  ", "###"],
  "3": ["###", "  #", "###", "  #", "###"],
  "4": ["# #", "# #", "###", "  #", "  #"],
  "5": ["###", "#  ", "###", "  #", "###"],
  "6": ["###", "#  ", "###", "# #", "###"],
  "7": ["###", "  #", "  #", "  #", "  #"],
  "8": ["###", "# #", "###", "# #", "###"],
  "9": ["###", "# #", "###", "  #", "###"],
  ":": [" ", "#", " ", "#", " "],
};

/** Render text in the 5-row block font; each pixel is two cells wide. */
export function bigText(text: string, colonOn = true): string[] {
  const rows = ["", "", "", "", ""];
  [...text].forEach((ch, i) => {
    const glyph = FONT[ch] ?? FONT["0"];
    for (let r = 0; r < 5; r++) {
      const px = ch === ":" && !colonOn ? " " : glyph[r];
      rows[r] += (i ? " " : "") + [...px].map((c) => (c === "#" ? "██" : "  ")).join("");
    }
  });
  return rows;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
export function clockParts(d: Date, h24: boolean): { hm: string; ss: string; ampm: string } {
  const h = d.getHours();
  const hh = h24 ? pad2(h) : String(h % 12 || 12);
  return { hm: `${hh}:${pad2(d.getMinutes())}`, ss: pad2(d.getSeconds()), ampm: h24 ? "" : h < 12 ? "AM" : "PM" };
}

const ago = (ms: number) => {
  const m = Math.floor(ms / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`;
};
const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

// ── panels: each knows its exact height, so columns never overflow ───────
type Line = ReactNode;
interface Panel {
  title: string;
  /** Lines for at most `max` rows (title not included). */
  render: (max: number, width: number) => Line[];
  /** Rows it would like; it may get fewer. */
  want: number;
  min?: number;
}

function Column({ panels, width, height }: { panels: Panel[]; width: number; height: number }) {
  const out: Line[] = [];
  let used = 0;
  for (const p of panels) {
    const gap = out.length ? 1 : 0;
    const room = height - used - gap - 1; // 1 for the title
    if (room < (p.min ?? 1)) break;
    const lines = p.render(Math.min(p.want, room), width);
    if (gap) out.push(<Text key={`gap-${p.title}`}> </Text>);
    out.push(
      <Text key={`t-${p.title}`} {...base} bold color={ACCENT} wrap="truncate-end">
        {p.title}
      </Text>,
    );
    lines.slice(0, room).forEach((l, i) => out.push(<Box key={`${p.title}-${i}`} flexShrink={0} width={width}>{l}</Box>));
    used += gap + 1 + Math.min(lines.length, room);
  }
  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden" flexShrink={0}>
      {out}
    </Box>
  );
}

function bars(rows: { name: string; count: number }[], max: number, width: number, style?: (n: string) => object): Line[] {
  const top = Math.max(1, ...rows.map((r) => r.count));
  const labelW = Math.min(16, Math.max(6, Math.floor(width * 0.38)));
  const barW = Math.max(1, width - labelW - 5);
  const shown = rows.length > max ? rows.slice(0, Math.max(1, max - 1)) : rows;
  const lines: Line[] = shown.map((r) => (
    <>
      <Box width={labelW} flexShrink={0}>
        <Text {...(style ? style(r.name) : base)} wrap="truncate-end">
          {r.name}
        </Text>
      </Box>
      <Box width={4} flexShrink={0} justifyContent="flex-end">
        <Text {...base} bold>
          {r.count}
        </Text>
      </Box>
      <Text {...base} color={ACCENT} wrap="truncate-end">
        {" "}
        {bar(r.count, top, barW)}
      </Text>
    </>
  ));
  if (rows.length > shown.length && lines.length < max) {
    const rest = rows.slice(shown.length).reduce((n, r) => n + r.count, 0);
    lines.push(
      <Text {...muted} wrap="truncate-end">
        +{rows.length - shown.length} more ({rest})
      </Text>,
    );
  }
  return lines;
}

export function Dashboard(p: Props) {
  const { tasks, schema, width, height, active } = p;
  const now = useNow(1000, true);
  const today = todayISO(now);
  // recompute on data change or a new day, not every second
  const stats = useMemo(() => dashboardStats(tasks, schema, new Date(`${today}T12:00:00`)), [tasks, schema, today]);

  const focus = stats.focus;
  const selIdx = Math.max(0, focus.findIndex((f) => f.task.id === p.selId));
  const sel = focus[selIdx]?.task;

  useInput(
    (input, key) => {
      if (key.upArrow || input === "k") return p.setSelId(focus[Math.max(0, selIdx - 1)]?.task.id ?? null);
      if (key.downArrow || input === "j")
        return p.setSelId(focus[Math.min(focus.length - 1, selIdx + 1)]?.task.id ?? null);
      if (key.escape) return p.onBack();
      if (sel) {
        if (key.return) return p.onOpen(sel);
        if (input === "d") return p.onDone(sel);
        if (input === "s") return p.onStart(sel);
        if (input === "x") return p.onTrash(sel);
        if (input === "o") return p.onBrowser(sel);
      }
      p.onOtherKey(input, key);
    },
    { isActive: active },
  );

  // ── top: clock + date + sync ──
  const big = height >= 24 && width >= 64;
  const { hm, ss, ampm } = clockParts(now, p.clock24);
  const colonOn = !p.blink || now.getSeconds() % 2 === 0;
  const clockRows = big ? bigText(hm, colonOn) : [];
  const clockW = big ? Math.max(...clockRows.map((r) => r.length)) : 0;
  const dayOfYear = Math.round(
    (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(now.getFullYear(), 0, 1)) / 86_400_000,
  ) + 1;
  const sync = p.offlineSince
    ? { text: `offline · data from ${hhmm(p.offlineSince)} · read-only`, bad: true }
    : p.syncedAt
      ? { text: `synced ${hhmm(p.syncedAt)} (${ago(now.getTime() - p.syncedAt)})`, bad: false }
      : { text: "not synced yet", bad: false };
  const info = (
    <Box flexDirection="column" flexGrow={1} paddingLeft={big ? 3 : 0} overflow="hidden">
      {big ? null : (
        <Text {...base} bold color={ACCENT}>
          {hm}
          <Text {...muted}>:{ss}</Text> {ampm}
        </Text>
      )}
      <Text {...base} bold wrap="truncate-end">
        {longDay(today)}
      </Text>
      <Text {...muted} wrap="truncate-end">
        week {isoWeek(today)} · day {dayOfYear} · {schema.title ?? "Notion"} · client: {p.clientLabel}
      </Text>
      <Text {...(sync.bad ? { color: "red" as const, bold: true } : muted)} wrap="truncate-end">
        ● {sync.text}
        {p.refreshMs ? ` · auto-refresh ${p.refreshMs >= 60_000 ? `${p.refreshMs / 60_000} min` : `${p.refreshMs / 1000}s`}` : " · auto-refresh off"}
      </Text>
      {big ? (
        <Text {...muted} wrap="truncate-end">
          {"\n"}
          {stats.total} tasks · {stats.open} open · {stats.doneTotal} done
        </Text>
      ) : null}
    </Box>
  );
  const top = (
    <Box flexShrink={0} height={big ? 5 : 4}>
      {big ? (
        <Box flexDirection="column" width={clockW + 6} flexShrink={0}>
          {clockRows.map((r, i) => (
            <Text key={i} {...base} color={ACCENT}>
              {r}
              {i === 4 ? (
                <Text {...muted}>
                  {" "}
                  {ss}
                  {ampm ? ` ${ampm}` : ""}
                </Text>
              ) : null}
            </Text>
          ))}
        </Box>
      ) : null}
      {info}
    </Box>
  );

  // ── tiles ──
  const tiles: { n: number; label: string; alert?: boolean }[] = [
    { n: stats.overdue, label: "overdue", alert: stats.overdue > 0 },
    { n: stats.dueToday, label: "due today", alert: stats.dueToday > 0 },
    { n: stats.next7, label: "next 7 days" },
    { n: stats.open, label: "open" },
    { n: stats.doneToday, label: "done today" },
    { n: stats.doneWeek, label: "done 7 days" },
    { n: stats.undated, label: "no date" },
    { n: stats.doneTotal, label: "done total" },
  ];
  const TILE_W = 13;
  const tileFit = Math.max(1, Math.floor(width / TILE_W));
  const tileRow = (
    <Box flexShrink={0} height={2}>
      {tiles.slice(0, tileFit).map((t) => (
        <Box key={t.label} width={TILE_W} flexDirection="column" flexShrink={0}>
          <Text {...base} bold color={t.alert ? "red" : ACCENT}>
            {t.n}
          </Text>
          <Text {...muted} wrap="truncate-end">
            {t.label}
          </Text>
        </Box>
      ))}
    </Box>
  );

  // ── panels ──
  const focusPanel: Panel = {
    title: `FOCUS · overdue, today, next 7 days${focus.length ? ` (${focus.length})` : ""}`,
    want: 40,
    min: 2,
    render: (max, w) => {
      if (!focus.length) return [<Text {...muted}>nothing due in the next 7 days</Text>];
      const first = Math.min(Math.max(0, selIdx - Math.floor(max / 2)), Math.max(0, focus.length - max));
      const clientW = w >= 50 ? 12 : 0;
      return focus.slice(first, first + max).map(({ task, day }) => {
        const on = task.id === sel?.id && active;
        const rel = relativeDay(day, today);
        const late = rel.endsWith("late");
        const client = propValueToString(task.values["client"]);
        return (
          <>
            <Box width={13} flexShrink={0}>
              <Text {...base} bold={late || rel === "today"} color={late ? "red" : undefined} wrap="truncate-end">
                {on ? "› " : "  "}
                {rel}
              </Text>
            </Box>
            <Box flexGrow={1} flexShrink={1}>
              <Text {...base} inverse={on} wrap="truncate-end">
                {task.title}
              </Text>
            </Box>
            {clientW ? (
              <Box width={clientW} flexShrink={0} paddingLeft={1}>
                <Text {...muted} wrap="truncate-end">
                  {client}
                </Text>
              </Box>
            ) : null}
          </>
        );
      });
    },
  };
  const statusPanel: Panel = {
    title: "STATUS",
    want: stats.byStatus.length,
    render: (max, w) => bars(stats.byStatus, max, w, (n) => statusStyle(n)),
  };
  // compact breakdowns first (Priority, Effort…), so more of them fit
  const breakdownPanels: Panel[] = [...stats.breakdowns]
    .sort((a, b) => a.rows.length - b.rows.length)
    .map((b) => ({
      title: `OPEN BY ${b.prop.toUpperCase()}`,
      want: Math.min(8, b.rows.length),
      // never show a panel squeezed down to just "+N more"
      min: Math.min(3, b.rows.length),
      render: (max, w) => bars(b.rows, max, w),
    }));
  const activityPanel: Panel = {
    title: "DONE · LAST 14 DAYS",
    want: 3,
    min: 2,
    render: (_max, w) => {
      const counts = stats.donePerDay.map((d) => d.count);
      const cell = Math.max(1, Math.min(3, Math.floor(w / counts.length)));
      const spark = [...sparkline(counts)].map((c) => c.repeat(cell)).join("");
      const sum = counts.reduce((a, b) => a + b, 0);
      return [
        <Text {...base} color={ACCENT}>
          {spark}
        </Text>,
        <Text {...muted} wrap="truncate-end">
          {"14d ago".padEnd(Math.max(8, spark.length - 5))}today
        </Text>,
        <Text {...muted} wrap="truncate-end">
          {sum} finished · counted by last edit
        </Text>,
      ];
    },
  };
  const recentPanel: Panel = {
    title: "RECENTLY DONE",
    want: stats.recentDone.length || 1,
    render: (max) =>
      stats.recentDone.length
        ? stats.recentDone.slice(0, max).map((t) => (
            <Text {...muted} wrap="truncate-end">
              ✓ {t.title}
            </Text>
          ))
        : [<Text {...muted}>nothing finished yet</Text>],
  };

  const bodyH = Math.max(3, height - (big ? 5 : 4) - 1 - 2 - 1);
  const nCols = width >= 120 ? 3 : width >= 76 ? 2 : 1;
  const gap = 3;
  const colW = Math.floor((width - gap * (nCols - 1)) / nCols);
  const layout: Panel[][] =
    nCols === 3
      ? [[focusPanel], [statusPanel, ...breakdownPanels], [activityPanel, recentPanel]]
      : nCols === 2
        ? [[focusPanel, activityPanel, recentPanel], [statusPanel, ...breakdownPanels]]
        : [[focusPanel, statusPanel, activityPanel, ...breakdownPanels, recentPanel]];

  return (
    <Box flexDirection="column" height={height} overflow="hidden" flexShrink={0}>
      {top}
      <Box height={1} flexShrink={0} />
      {tileRow}
      <Box height={1} flexShrink={0} />
      <Box flexShrink={0} height={bodyH}>
        {layout.map((panels, i) => (
          <Box key={i} flexShrink={0} marginLeft={i ? gap : 0}>
            <Column panels={panels} width={colW} height={bodyH} />
          </Box>
        ))}
      </Box>
    </Box>
  );
}
