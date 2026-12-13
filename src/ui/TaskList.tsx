import { Box, Text } from "ink";
import { Schema, Task } from "../notion/types.js";
import { propValueToString } from "../lib/display.js";
import { dueDateProp } from "../lib/filters.js";
import { dayPart } from "../lib/dates.js";
import { dueStyle, priorityStyle, statusStyle, base, muted, ACCENT } from "./theme.js";

export interface ListLayout {
  title: number;
  status: number; // 0 = hidden
  prio: number;
  client: number;
  due: number;
}

/**
 * Column widths for a terminal `width` columns wide. The title gets whatever
 * is left; when space runs out, columns shrink and then drop in this order:
 * priority, client, due date. Status always stays (it is what you act on).
 */
export function listLayout(width: number, numW: number): ListLayout {
  // paddingX(2) + cursor(1) + number + space
  const avail = width - 2 - 1 - numW - 1;
  const MIN_TITLE = 16;
  const candidates: ListLayout[] = [
    { title: 0, status: 22, prio: 7, client: 16, due: 10 },
    { title: 0, status: 14, prio: 6, client: 12, due: 10 },
    { title: 0, status: 14, prio: 0, client: 12, due: 10 },
    { title: 0, status: 14, prio: 0, client: 0, due: 10 },
    { title: 0, status: 12, prio: 0, client: 0, due: 0 },
  ];
  for (const c of candidates) {
    const cols = [c.status, c.prio, c.client, c.due].filter((w) => w > 0);
    const used = cols.reduce((a, w) => a + w + 1, 0); // +1 gap before each
    const title = avail - used;
    if (title >= MIN_TITLE) return { ...c, title: Math.min(title, 80) };
  }
  const last = candidates[candidates.length - 1];
  return { ...last, title: Math.max(8, avail - last.status - 1) };
}

interface Props {
  width: number;
  tasks: Task[];
  selected: number;
  schema: Schema;
  rows: number; // viewport height
  activeProp?: string | null; // column being edited inline (highlight it)
  cursorOn?: boolean; // blinking cursor phase
  flicker?: boolean; // whole-list brightness dip this frame
  glowId?: string | null; // task flashing from a recent change (afterglow)
}

function fit(s: string, w: number): string {
  if (s.length === w) return s;
  if (s.length < w) return s + " ".repeat(w - s.length);
  return s.slice(0, Math.max(0, w - 1)) + "…";
}

export function TaskList({
  width,
  tasks,
  selected,
  schema,
  rows,
  activeProp,
  cursorOn = true,
  flicker = false,
  glowId = null,
}: Props) {
  const dp = dueDateProp(schema);
  const colActive = (name: string) => !!activeProp && activeProp === name;
  const fl = flicker ? { dimColor: true } : {};
  const glowStyle = { color: ACCENT, bold: true };
  const numW = Math.max(2, String(tasks.length).length);
  const L = listLayout(width, numW);

  // simple scroll window around the selection
  const half = Math.floor(rows / 2);
  let start = Math.max(0, selected - half);
  const end = Math.min(tasks.length, start + rows);
  start = Math.max(0, end - rows);
  const window = tasks.slice(start, end);

  return (
    <Box flexDirection="column">
      <Box>
        <Text {...muted}> {fit("#", numW)} </Text>
        <Text {...muted} bold>{fit("TASK", L.title)}</Text>
        {L.status ? <Text {...muted} bold> {fit("STATUS", L.status)}</Text> : null}
        {L.prio ? <Text {...muted} bold> {fit("PRIO", L.prio)}</Text> : null}
        {L.client ? <Text {...muted} bold> {fit("CLIENT", L.client)}</Text> : null}
        {L.due ? <Text {...muted} bold> {fit("DUE", L.due)}</Text> : null}
      </Box>
      {window.map((t, i) => {
        const idx = start + i;
        const isSel = idx === selected;
        const status = t.status ?? "—";
        const prio = propValueToString(t.values["Priority"]) || "—";
        const client = propValueToString(t.values["client"]) || "—";
        const dueStart = dp ? ((t.values[dp.name] as any)?.start ?? null) : null;
        const due = dayPart(dueStart) ?? "—";
        const isGlow = !!glowId && t.id === glowId;
        const cell = (style: object) => (isGlow ? { ...glowStyle, ...fl } : { ...style, ...fl });
        return (
          <Box key={t.id}>
            <Text {...fl}>
              <Text
                color={isSel ? ACCENT : undefined}
                {...(isSel ? { bold: cursorOn, dimColor: !cursorOn } : muted)}
              >
                {isSel ? "›" : " "}
              </Text>
              <Text {...(isSel ? { color: ACCENT } : muted)}>
                {fit(String(idx + 1), numW)}{" "}
              </Text>
            </Text>
            <Text {...cell(base)} bold={isSel || isGlow} inverse={isSel}>
              {fit(t.title, L.title)}
            </Text>
            {L.status ? (
              <>
                <Text {...base} {...fl}> </Text>
                <Text {...cell(statusStyle(t.status))} underline={isSel && colActive(schema.statusProp ?? "")}>
                  {fit(status, L.status)}
                </Text>
              </>
            ) : null}
            {L.prio ? (
              <>
                <Text {...base} {...fl}> </Text>
                <Text {...cell(priorityStyle(prio))} underline={isSel && colActive("Priority")}>
                  {fit(prio, L.prio)}
                </Text>
              </>
            ) : null}
            {L.client ? (
              <>
                <Text {...base} {...fl}> </Text>
                <Text {...cell(base)} underline={isSel && colActive("client")}>
                  {fit(client, L.client)}
                </Text>
              </>
            ) : null}
            {L.due ? (
              <>
                <Text {...base} {...fl}> </Text>
                <Text {...cell(dueStyle(dueStart))}>{fit(due, L.due)}</Text>
              </>
            ) : null}
          </Box>
        );
      })}
    </Box>
  );
}
