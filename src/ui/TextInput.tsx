import { useRef } from "react";
import { Text, useInput } from "ink";
import { base, muted } from "./theme.js";

interface Props {
  value: string;
  onChange: (v: string) => void;
  focus: boolean;
  placeholder?: string;
  /** Show this character instead of each typed one (for secrets). */
  mask?: string;
}

/** Minimal single-line text input (ink has no built-in). */
export function TextInput({ value, onChange, focus, placeholder, mask }: Props) {
  // Keys can arrive faster than React re-renders (fast typing, paste): build
  // on the latest value we produced, not the one from the last render, or
  // characters get lost.
  const latest = useRef(value);
  latest.current = value;
  const set = (v: string) => {
    latest.current = v;
    onChange(v);
  };
  useInput(
    (input, key) => {
      if (key.return || key.tab || key.upArrow || key.downArrow || key.escape) return;
      if (key.backspace || key.delete) {
        set(latest.current.slice(0, -1));
        return;
      }
      if (input && !key.ctrl && !key.meta) {
        set(latest.current + input);
      }
    },
    { isActive: focus },
  );

  const showPlaceholder = value.length === 0 && placeholder;
  return (
    <Text {...base}>
      {showPlaceholder ? <Text {...muted}>{placeholder}</Text> : mask ? mask.repeat(value.length) : value}
      {focus ? <Text inverse> </Text> : ""}
    </Text>
  );
}
