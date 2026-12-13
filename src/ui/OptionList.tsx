import { useState } from "react";
import { Box, Text, useInput } from "ink";
import { base, muted, ACCENT } from "./theme.js";

interface Props {
  options: string[];
  multi?: boolean;
  initialSelected?: string[]; // currently chosen (for multi) or [value]
  title?: string;
  color?: string;
  /** Dim text shown after an option (e.g. a task count). */
  hint?: (option: string) => string;
  /** Show at most this many options at once; the list scrolls. */
  maxVisible?: number;
  onConfirm: (values: string[]) => void;
  onCancel: () => void;
}

/**
 * A pop-up list of options. Always "open" while mounted: ↑↓ move, enter
 * confirms, esc cancels. In multi mode, space toggles and enter confirms the
 * whole set.
 */
export function OptionList({
  options,
  multi = false,
  initialSelected = [],
  title,
  color = ACCENT as string,
  hint,
  maxVisible = 12,
  onConfirm,
  onCancel,
}: Props) {
  const startIdx = Math.max(
    0,
    options.findIndex((o) => initialSelected.includes(o)),
  );
  const [cursor, setCursor] = useState(startIdx);
  const [chosen, setChosen] = useState<string[]>(initialSelected);

  useInput((input, key) => {
    if (key.escape) {
      onCancel();
      return;
    }
    if (key.upArrow || input === "k") {
      setCursor((c) => (c - 1 + options.length) % options.length);
      return;
    }
    if (key.downArrow || input === "j") {
      setCursor((c) => (c + 1) % options.length);
      return;
    }
    if (multi && input === " ") {
      const opt = options[cursor];
      setChosen((cur) => (cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt]));
      return;
    }
    if (key.return) {
      if (multi) onConfirm(chosen);
      else onConfirm([options[cursor]]);
    }
  });

  const visible = Math.max(1, Math.min(maxVisible, options.length));
  const start = Math.min(Math.max(0, cursor - visible + 1), Math.max(0, options.length - visible));

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={color} paddingX={1}>
      {title ? (
        <Text {...base} bold color={color} wrap="truncate-end">
          {title}
        </Text>
      ) : null}
      {start > 0 ? <Text {...muted}>  ↑ {start} more</Text> : null}
      {options.slice(start, start + visible).map((o, j) => {
        const i = start + j;
        const active = i === cursor;
        const marked = multi && chosen.includes(o);
        return (
          <Text key={o} {...base} color={active ? color : undefined} bold={active} inverse={active}>
            {active ? "›" : " "} {multi ? (marked ? "◉" : "○") + " " : ""}
            {o}
            {hint ? <Text {...muted}>{"  "}{hint(o)}</Text> : null}
          </Text>
        );
      })}
      {start + visible < options.length ? (
        <Text {...muted}>  ↓ {options.length - start - visible} more</Text>
      ) : null}
      <Text {...muted}>
        ↑↓ move {multi ? "· space toggle " : ""}· enter pick · esc cancel
      </Text>
    </Box>
  );
}
