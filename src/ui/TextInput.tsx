import { Text, useInput } from "ink";
import { base, muted } from "./theme.js";

interface Props {
  value: string;
  onChange: (v: string) => void;
  focus: boolean;
  placeholder?: string;
}

/** Minimal single-line text input (ink has no built-in). */
export function TextInput({ value, onChange, focus, placeholder }: Props) {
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
      {showPlaceholder ? <Text {...muted}>{placeholder}</Text> : value}
      {focus ? <Text inverse> </Text> : ""}
    </Text>
  );
}
