import { useMemo } from "react";
import { Box, Key, Text, useInput } from "ink";
import { Schema, Task } from "../notion/types.js";
import { isDoneStatus } from "../notion/mappers.js";
import { addDays } from "../lib/dates.js";
import { dueDateProp } from "../lib/filters.js";
import { propValueToString } from "../lib/display.js";
import {
  WeekStart,
  dayDiff,
  longDay,
  monthGrid,
  monthTitle,
  relativeDay,
  shiftMonth,
  taskSpan,
  tasksByDay,
  weekdayNames,
} from "../lib/calendar.js";
import { ACCENT, base, muted, priorityStyle, statusStyle } from "./theme.js";

export interface CalendarState {
  /** Cursor day, YYYY-MM-DD. */
  day: string;
  /** Moving between days, or between the tasks of the cursor day. */
  focus: "grid" | "day";
  /** Selected task in the day list (by id, so it survives refresh/moves). */
  selId: string | null;
}

interface Props {
  tasks: Task[];
  schema: Schema;
  width: number;
  height: number;
  today: string;
  weekStart: WeekStart;
  state: CalendarState;
  setState: (next: CalendarState) => void;
  active: boolean;
  glowId?: string | null;
  onOpen: (t: Task) => void;
  onDone: (t: Task) => void;
  onStart: (t: Task) => void;
  onTrash: (t: Task) => void;
  onBrowser: (t: Task) => void;
  onShift: (t: Task, days: number) => void;
  onAdd: (day: string) => void;
  onBack: () => void;
  onNotice: (msg: string) => void;
  /** Keys this view doesn't use (help, views, quit…). */
  onOtherKey: (input: string, key: Key) => void;
}

const PANEL_W = 38;

export function Calendar(props: Props) {
  const { tasks, schema, width, height, today, weekStart, state, setState, active } = props;
  const due = dueDateProp(schema)?.name;
  const weeks = useMemo(() => monthGrid(state.day, weekStart), [state.day, weekStart]);
  const from = weeks[0][0];
  const to = weeks[weeks.length - 1][6];
  const byDay = useMemo(() => tasksByDay(tasks, schema, from, to), [tasks, schema, from, to]);
  const undated = useMemo(
    () => (due ? tasks.filter((t) => !isDoneStatus(t.status) && !taskSpan(t, due)).length : 0),
    [tasks, due],
  );

  const dayTasks = byDay.get(state.day) ?? [];
  const selIdx = Math.max(0, dayTasks.findIndex((t) => t.id === state.selId));
  const selTask = state.focus === "day" ? dayTasks[selIdx] : undefined;

  const go = (day: string) => setState({ day, focus: "grid", selId: null });

  useInput(
    (input, key) => {
      if (state.focus === "day") {
        if (!dayTasks.length || key.escape || key.backspace) return setState({ ...state, focus: "grid" });
        const move = (d: number) =>
          setState({ ...state, selId: dayTasks[Math.max(0, Math.min(dayTasks.length - 1, selIdx + d))].id });
        if (key.upArrow || input === "k") return move(-1);
        if (key.downArrow || input === "j") return move(1);
        const t = dayTasks[selIdx];
        if ((key.leftArrow && key.shift) || input === "<" || (key.rightArrow && key.shift) || input === ">") {
          const d = key.leftArrow || input === "<" ? -1 : 1;
          props.onShift(t, d);
          // follow the task to its new day
          return setState({ day: addDays(state.day, d), focus: "day", selId: t.id });
        }
        if (key.return) return props.onOpen(t);
        if (input === "d") return props.onDone(t);
        if (input === "s") return props.onStart(t);
        if (input === "x") return props.onTrash(t);
        if (input === "o") return props.onBrowser(t);
        if (input === "a") return props.onAdd(state.day);
        return props.onOtherKey(input, key);
      }
      if (key.leftArrow || input === "h") return go(addDays(state.day, -1));
      if (key.rightArrow || input === "l") return go(addDays(state.day, 1));
      if (key.upArrow || input === "k") return go(addDays(state.day, -7));
      if (key.downArrow || input === "j") return go(addDays(state.day, 7));
      if (input === "[" || key.pageUp) return go(shiftMonth(state.day, -1));
      if (input === "]" || key.pageDown) return go(shiftMonth(state.day, 1));
      if (input === "t") return go(today);
      if (input === "a") return props.onAdd(state.day);
      if (key.escape) return props.onBack();
      if (key.return) {
        if (!dayTasks.length) return props.onNotice(`nothing on ${longDay(state.day)} · a adds a task here`);
        return setState({ ...state, focus: "day", selId: dayTasks[0].id });
      }
      props.onOtherKey(input, key);
    },
    { isActive: active },
  );

  if (!due) {
    return (
      <Text {...muted}>
        {"  "}this database has no date property, so there is nothing to put on a calendar
      </Text>
    );
  }

  // Wide terminals get the day panel beside the month; narrow ones swap the
  // month for the day list while you're inside a day.
  const wide = width >= 100;
  const showGrid = wide || state.focus === "grid";
  const gridW = wide ? width - PANEL_W - 1 : width;
  const cw = Math.max(4, Math.floor(gridW / 7));
  const cellH = Math.max(2, Math.min(9, Math.floor((height - 2) / weeks.length)));
  const month = state.day.slice(0, 7);
  const names = weekdayNames(weekStart);

  const grid = (
    <Box flexDirection="column" width={cw * 7} flexShrink={0}>
      <Box flexShrink={0}>
        <Text {...base} bold color={ACCENT}>
          {monthTitle(state.day)}
        </Text>
        <Text {...muted} wrap="truncate-end">
          {"  "}[ ] month · t today
          {undated ? ` · ${undated} open without a date` : ""}
        </Text>
      </Box>
      <Box flexShrink={0}>
        {names.map((n) => (
          <Box key={n} width={cw} flexShrink={0}>
            <Text {...muted} bold={n !== "Sat" && n !== "Sun"}>
              {n.slice(0, Math.max(1, cw - 1))}
            </Text>
          </Box>
        ))}
      </Box>
      {weeks.map((week) => (
        <Box key={week[0]} flexShrink={0} height={cellH}>
          {week.map((day) => (
            <DayCell
              key={day}
              day={day}
              width={cw}
              height={cellH}
              tasks={byDay.get(day) ?? []}
              inMonth={day.slice(0, 7) === month}
              isToday={day === today}
              isCursor={day === state.day}
              selId={day === state.day ? (selTask?.id ?? null) : null}
              today={today}
              due={due}
              glowId={props.glowId ?? null}
            />
          ))}
        </Box>
      ))}
    </Box>
  );

  const panel = (
    <DayPanel
      day={state.day}
      today={today}
      tasks={dayTasks}
      width={wide ? PANEL_W : width}
      height={height}
      focused={state.focus === "day"}
      selId={selTask?.id ?? null}
      due={due}
    />
  );

  return (
    <Box height={height} overflow="hidden" flexShrink={0}>
      {showGrid ? grid : null}
      {wide ? <Box width={1} flexShrink={0} /> : null}
      {wide || state.focus === "day" ? panel : null}
    </Box>
  );
}

function DayCell({
  day,
  width,
  height,
  tasks,
  inMonth,
  isToday,
  isCursor,
  selId,
  today,
  due,
  glowId,
}: {
  day: string;
  width: number;
  height: number;
  tasks: Task[];
  inMonth: boolean;
  isToday: boolean;
  isCursor: boolean;
  selId: string | null;
  today: string;
  due: string;
  glowId: string | null;
}) {
  const inner = width - 1; // 1-column gutter between days
  const num = String(Number(day.slice(8, 10)));
  const room = height - 1;
  const shown = tasks.length > room ? tasks.slice(0, Math.max(0, room - 1)) : tasks;
  const more = tasks.length - shown.length;
  const rule = (isCursor ? "━" : "─").repeat(Math.max(0, inner - num.length - 1));
  return (
    <Box flexDirection="column" width={width} height={height} paddingRight={1} flexShrink={0} overflow="hidden">
      <Box flexShrink={0}>
        <Text
          {...(isCursor ? { ...base, color: ACCENT } : inMonth ? base : muted)}
          bold={isToday || isCursor}
          inverse={isToday}
        >
          {num}
        </Text>
        <Text {...(isCursor ? { ...base, color: ACCENT } : muted)} wrap="truncate-end">
          {" "}
          {rule}
        </Text>
      </Box>
      {shown.map((t) => {
        const done = isDoneStatus(t.status);
        const span = taskSpan(t, due);
        const late = !done && span !== null && dayDiff(today, span.end) < 0;
        const mark = done ? "✓" : late ? "!" : span && span.start !== span.end ? "↔" : "•";
        return (
          <Text
            key={t.id}
            {...(done || !inMonth ? muted : late ? { ...base, bold: true } : base)}
            inverse={t.id === selId || t.id === glowId}
            wrap="truncate-end"
          >
            {mark} {t.title}
          </Text>
        );
      })}
      {more > 0 ? (
        <Text {...muted} wrap="truncate-end">
          +{more} more
        </Text>
      ) : null}
    </Box>
  );
}

function DayPanel({
  day,
  today,
  tasks,
  width,
  height,
  focused,
  selId,
  due,
}: {
  day: string;
  today: string;
  tasks: Task[];
  width: number;
  height: number;
  focused: boolean;
  selId: string | null;
  due: string;
}) {
  // border 2 + title 1 + subtitle 1 + hint 1
  const room = Math.max(1, height - 5);
  const twoLines = tasks.length * 2 <= room;
  const per = twoLines ? 2 : 1;
  const fit = Math.max(1, Math.floor(room / per));
  const sel = Math.max(0, tasks.findIndex((t) => t.id === selId));
  const first = Math.min(Math.max(0, sel - Math.floor(fit / 2)), Math.max(0, tasks.length - fit));
  const shown = tasks.slice(first, first + fit);
  const open = tasks.filter((t) => !isDoneStatus(t.status)).length;
  // "today", "in 3d", "2d late"; nothing for far-off days (the title says it)
  const rel = Math.abs(dayDiff(today, day)) < 7 ? relativeDay(day, today) : "";
  return (
    <Box
      flexDirection="column"
      width={width}
      height={height}
      borderStyle="round"
      borderColor={focused ? ACCENT : undefined}
      borderDimColor={!focused}
      paddingX={1}
      flexShrink={0}
      overflow="hidden"
    >
      <Text {...base} bold color={ACCENT} wrap="truncate-end">
        {longDay(day)}
      </Text>
      <Text {...muted} wrap="truncate-end">
        {rel ? `${rel} · ` : ""}
        {tasks.length === 0 ? "nothing due" : `${open} open · ${tasks.length - open} done`}
        {tasks.length > fit ? ` · ${first + 1}-${first + shown.length} of ${tasks.length}` : ""}
      </Text>
      <Box flexDirection="column" flexGrow={1} overflow="hidden">
        {shown.map((t) => {
          const active = focused && t.id === selId;
          const prio = propValueToString(t.values["Priority"]);
          const client = propValueToString(t.values["client"]);
          const v = t.values[due];
          const time = v?.type === "date" && v.start && v.start.length > 10 ? v.start.slice(11, 16) : "";
          const span = taskSpan(t, due);
          const range = span && span.start !== span.end ? `${span.start.slice(5)} → ${span.end.slice(5)}` : "";
          return (
            <Box key={t.id} flexDirection="column" flexShrink={0}>
              <Text {...(isDoneStatus(t.status) ? muted : base)} inverse={active} bold={active} wrap="truncate-end">
                {active ? "›" : " "} {t.title}
              </Text>
              {twoLines ? (
                <Text wrap="truncate-end">
                  {"   "}
                  <Text {...statusStyle(t.status)}>{t.status ?? "—"}</Text>
                  {prio ? <Text {...muted}> · </Text> : null}
                  {prio ? <Text {...priorityStyle(prio)}>{prio}</Text> : null}
                  {client ? <Text {...muted}> · {client}</Text> : null}
                  {time ? <Text {...muted}> · {time}</Text> : null}
                  {range ? <Text {...muted}> · {range}</Text> : null}
                </Text>
              ) : null}
            </Box>
          );
        })}
      </Box>
      <Text {...muted} wrap="truncate-end">
        {focused ? "↑↓ · enter open · < > move day · d done · esc back" : tasks.length ? "enter select · a add here" : "a add a task here"}
      </Text>
    </Box>
  );
}
