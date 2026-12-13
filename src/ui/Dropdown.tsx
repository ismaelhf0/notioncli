import { useState } from "react";
import { Box, Text, useInput } from "ink";
import { OptionList } from "./OptionList.js";
import { base, muted, ACCENT } from "./theme.js";

interface Props {
  label: string;
  options: string[];
  value: string; // comma-joined for multi
  onChange: (value: string) => void;
  focus: boolean;
  multi?: boolean;
  labelWidth?: number;
  placeholder?: string;
  onOpenChange?: (open: boolean) => void;
}

/**
 * A form field that shows the current value and opens a pop-up OptionList
 * when focused and the user presses enter/space. Reports open state so the
 * parent form can pause its own navigation while the list is open.
 */
export function Dropdown({
  label,
  options,
  value,
  onChange,
  focus,
  multi = false,
  labelWidth = 10,
  placeholder,
  onOpenChange,
}: Props) {
  const [open, setOpen] = useState(false);

  const setOpenState = (v: boolean) => {
    setOpen(v);
    onOpenChange?.(v);
  };

  useInput(
    (input, key) => {
      if (key.return || input === " ") setOpenState(true);
    },
    { isActive: focus && !open },
  );

  const current = value || "";
  const selected = multi
    ? current.split(",").map((s) => s.trim()).filter(Boolean)
    : current
      ? [current]
      : [];

  return (
    <Box flexDirection="column">
      <Box>
        <Box width={labelWidth} flexShrink={0}>
          <Text {...(focus ? { ...base, color: ACCENT, bold: true } : muted)} wrap="truncate-end">
            {focus ? "› " : "  "}
            {label}
          </Text>
        </Box>
        {current ? (
          <Text {...base} color={focus ? ACCENT : undefined}>{current} ▾</Text>
        ) : (
          <Text {...muted}>{placeholder ?? "—"} ▾</Text>
        )}
      </Box>
      {open ? (
        <Box marginLeft={labelWidth}>
          <OptionList
            options={options}
            multi={multi}
            initialSelected={selected}
            onConfirm={(vals) => {
              onChange(vals.join(", "));
              setOpenState(false);
            }}
            onCancel={() => setOpenState(false)}
          />
        </Box>
      ) : null}
    </Box>
  );
}
