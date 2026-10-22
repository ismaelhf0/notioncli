import { Box, Text } from "ink";
import { Schema, Task } from "../notion/types.js";
import { propValueToString } from "../lib/display.js";
import { base, muted, ACCENT, statusStyle, priorityStyle } from "./theme.js";

export const COL_W = 22; // column width incl. 1-space gutter
const CARD_W = COL_W - 2;

export interface Column {
  name: string;
  cards: Task[];
}

/** Group filtered tasks into columns by status option order. */
export function buildColumns(statusNames: string[], tasks: Task[]): Column[] {
  const cols: Column[] = statusNames.map((name) => ({ name, cards: [] }));
  const byName = new Map(cols.map((c) => [c.name.toLowerCase(), c]));
  for (const t of tasks) {
    const key = (t.status ?? "").toLowerCase();
    const col = byName.get(key) ?? cols[0];
    if (col) col.cards.push(t);
  }
  return cols;
}

function fit(s: string, w: number): string {
  if (s.length === w) return s;
  if (s.length < w) return s + " ".repeat(w - s.length);
  return s.slice(0, Math.max(0, w - 1)) + "…";
}

interface Props {
  columns: Column[];
  colSel: number;
  cardSel: number;
  offset: number; // first visible column
  colsFit: number; // visible column count
  rows: number; // viewport height
  schema: Schema;
  cursorOn?: boolean;
  flicker?: boolean;
  glowId?: string | null;
}

export function Board({
  columns,
  colSel,
  cardSel,
  offset,
  colsFit,
  rows,
  cursorOn = true,
  flicker = false,
  glowId = null,
}: Props) {
  const fl = flicker ? { dimColor: true } : {};
  const maxCards = Math.max(1, rows - 2);
  const visible = columns.slice(offset, offset + colsFit);

  return (
    <Box flexDirection="row">
      {visible.map((col, vi) => {
        const ci = offset + vi;
        const isSelCol = ci === colSel;
        // scroll within the selected column so the active card stays visible
        const start = isSelCol ? Math.max(0, cardSel - maxCards + 1) : 0;
        const slice = col.cards.slice(start, start + maxCards);
        const hidden = col.cards.length - (start + slice.length);
        const head = statusStyle(col.name);
        return (
          <Box key={col.name} flexDirection="column" width={COL_W}>
            <Text {...head} {...fl} bold underline={isSelCol}>
              {fit(`${col.name} (${col.cards.length})`, CARD_W)}
            </Text>
            {slice.map((t, i) => {
              const idx = start + i;
              const isSel = isSelCol && idx === cardSel;
              const isGlow = !!glowId && t.id === glowId;
              const prio = propValueToString(t.values["Priority"]);
              const dot = prio ? "•" : " ";
              const titleStyle = isGlow ? { color: ACCENT, bold: true } : base;
              return (
                <Box key={t.id}>
                  <Text
                    {...(isSel ? { color: ACCENT, bold: cursorOn, dimColor: !cursorOn } : muted)}
                    {...fl}
                  >
                    {isSel ? "›" : " "}
                  </Text>
                  <Text {...priorityStyle(prio)} {...fl}>
                    {dot}
                  </Text>
                  <Text {...titleStyle} {...fl} inverse={isSel}>
                    {fit(t.title, CARD_W - 2)}
                  </Text>
                </Box>
              );
            })}
            {hidden > 0 ? <Text {...muted}>  +{hidden} more</Text> : null}
          </Box>
        );
      })}
    </Box>
  );
}
