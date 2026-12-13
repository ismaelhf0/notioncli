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
  useInput(
    (input, key) => {
      if (key.return || key.tab || key.upArrow || key.downArrow || key.escape) return;
      if (key.backspace || key.delete) {
        onChange(value.slice(0, -1));
        return;
      }
      if (input && !key.ctrl && !key.meta) {
        onChange(value + input);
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
