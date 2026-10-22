import { Box, Text } from "ink";
import { Schema, Task } from "../notion/types.js";
import { propValueToString } from "../lib/display.js";
import { dueDateProp } from "../lib/filters.js";
import { dayPart } from "../lib/dates.js";
import { dueStyle, priorityStyle, statusStyle, base, muted, ACCENT } from "./theme.js";

interface Props {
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

  // simple scroll window around the selection
  const half = Math.floor(rows / 2);
  let start = Math.max(0, selected - half);
  const end = Math.min(tasks.length, start + rows);
  start = Math.max(0, end - rows);
  const window = tasks.slice(start, end);

  return (
    <Box flexDirection="column">
      <Box>
        <Text {...muted}>{fit("#", numW)} </Text>
        <Text {...muted} bold>{fit("TASK", 42)} </Text>
        <Text {...muted} bold>{fit("STATUS", 22)} </Text>
        <Text {...muted} bold>{fit("PRIO", 7)} </Text>
        <Text {...muted} bold>{fit("CLIENT", 16)} </Text>
        <Text {...muted} bold>{fit("DUE", 10)}</Text>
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
              {fit(t.title, 42)}
            </Text>
            <Text {...base} {...fl}> </Text>
            <Text {...cell(statusStyle(t.status))} underline={isSel && colActive(schema.statusProp ?? "")}>
              {fit(status, 22)}
            </Text>
            <Text {...base} {...fl}> </Text>
            <Text {...cell(priorityStyle(prio))} underline={isSel && colActive("Priority")}>
              {fit(prio, 7)}
            </Text>
            <Text {...base} {...fl}> </Text>
            <Text {...cell(base)} underline={isSel && colActive("client")}>
              {fit(client, 16)}
            </Text>
            <Text {...base} {...fl}> </Text>
            <Text {...cell(dueStyle(dueStart))}>{fit(due, 10)}</Text>
          </Box>
        );
      })}
    </Box>
  );
}
