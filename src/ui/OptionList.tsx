import { useState } from "react";
import { Box, Text, useInput } from "ink";
import { base, muted, ACCENT } from "./theme.js";

interface Props {
  options: string[];
  multi?: boolean;
  initialSelected?: string[]; // currently chosen (for multi) or [value]
  title?: string;
  color?: string;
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

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={color} paddingX={1}>
      {title ? (
        <Text {...base} bold color={color}>
          {title}
        </Text>
      ) : null}
      {options.map((o, i) => {
        const active = i === cursor;
        const marked = multi && chosen.includes(o);
        return (
          <Text key={o} {...base} color={active ? color : undefined} bold={active} inverse={active}>
            {active ? "›" : " "} {multi ? (marked ? "◉" : "○") + " " : ""}
            {o}
          </Text>
        );
      })}
      <Text {...muted}>
        ↑↓ move {multi ? "· space toggle " : ""}· enter pick · esc cancel
      </Text>
    </Box>
  );
}
