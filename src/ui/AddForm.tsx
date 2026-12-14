import { useMemo, useState } from "react";
import { Box, Text, useInput } from "ink";
import { PropSchema, Schema, Task } from "../notion/types.js";
import { TextInput } from "./TextInput.js";
import { Dropdown } from "./Dropdown.js";
import { coerceToProperty } from "../lib/coerce.js";
import { isWritable } from "../lib/values.js";
import { createTask } from "../notion/queries.js";
import { base, muted, ACCENT, C } from "./theme.js";

type FieldKind = "text" | "select" | "multi";

interface Field {
  prop: PropSchema;
  label: string;
  kind: FieldKind;
  placeholder?: string;
}

const PLACEHOLDER: Partial<Record<PropSchema["type"], string>> = {
  title: "task name (required)",
  date: "today / tomorrow / +3d / YYYY-MM-DD",
  number: "a number",
  checkbox: "yes / no",
  url: "https://…",
  email: "name@example.com",
  rich_text: "optional",
};

// Option fields first (quick to pick), then dates, then free text.
const ORDER: Partial<Record<PropSchema["type"], number>> = {
  title: 0,
  status: 1,
  select: 2,
  multi_select: 3,
  date: 4,
  number: 5,
  checkbox: 6,
};

/** One form field per writable property in the live schema. */
export function formFields(schema: Schema): Field[] {
  return schema.props
    .filter(isWritable)
    .map((prop, i) => ({ prop, i }))
    .sort((a, b) => (ORDER[a.prop.type] ?? 9) - (ORDER[b.prop.type] ?? 9) || a.i - b.i)
    .map(({ prop }) => ({
      prop,
      label: prop.name === schema.titleProp ? "Name" : prop.name,
      kind:
        prop.type === "multi_select"
          ? "multi"
          : prop.type === "select" || prop.type === "status"
            ? "select"
            : "text",
      placeholder: PLACEHOLDER[prop.type] ?? "optional",
    }));
}

interface Props {
  schema: Schema;
  /** Pre-filled values by property name (e.g. the client being filtered on). */
  defaults?: Record<string, string>;
  onCreated: (task: Task) => void;
  onCancel: () => void;
}

export function AddForm({ schema, defaults = {}, onCreated, onCancel }: Props) {
  const fields = useMemo(() => formFields(schema), [schema]);
  const labelW = Math.min(22, Math.max(8, ...fields.map((f) => f.label.length)) + 3);
  const [values, setValues] = useState<Record<string, string>>(defaults);
  const [focus, setFocus] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const setVal = (key: string, v: string) => setValues((s) => ({ ...s, [key]: v }));

  const submit = async () => {
    const name = (values[schema.titleProp] ?? "").trim();
    if (!name) {
      setError("Name is required");
      setFocus(0);
      return;
    }
    setError(null);
    let properties: Record<string, unknown> = {};
    // validate every field before sending anything
    for (const [i, f] of fields.entries()) {
      const raw = (values[f.prop.name] ?? "").trim();
      if (!raw) continue;
      try {
        properties = { ...properties, ...coerceToProperty(f.prop, raw) };
      } catch (err) {
        setError(`${f.label}: ${err instanceof Error ? err.message : String(err)}`);
        setFocus(i);
        return;
      }
    }
    setSaving(true);
    try {
      const task = await createTask(properties, schema);
      onCreated(task);
    } catch (err) {
      setSaving(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  // Form-level navigation — paused while a dropdown is open or saving.
  useInput(
    (input, key) => {
      if (key.escape) {
        onCancel();
        return;
      }
      if (key.upArrow) {
        setFocus((f) => (f - 1 + fields.length) % fields.length);
        return;
      }
      if (key.downArrow || key.tab) {
        setFocus((f) => (f + 1) % fields.length);
        return;
      }
      // ctrl+s saves from any field
      if (key.ctrl && input === "s") {
        void submit();
        return;
      }
      if (key.return) {
        // dropdown fields handle their own enter (to open)
        if (fields[focus].kind !== "text") return;
        if (focus === fields.length - 1) void submit();
        else setFocus((f) => f + 1);
      }
    },
    { isActive: !dropdownOpen && !saving },
  );

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={ACCENT} paddingX={1}>
      <Text {...base} bold color={ACCENT}>
        + new task
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {fields.map((f, i) => {
          const key = f.prop.name;
          if (f.kind === "text") {
            return (
              <Box key={key}>
                <Box width={labelW} flexShrink={0}>
                  <Text {...(i === focus ? { ...base, color: ACCENT, bold: true } : muted)} wrap="truncate-end">
                    {i === focus ? "› " : "  "}
                    {f.label}
                  </Text>
                </Box>
                <TextInput
                  value={values[key] ?? ""}
                  onChange={(v) => setVal(key, v)}
                  focus={i === focus && !saving && !dropdownOpen}
                  placeholder={f.placeholder}
                />
              </Box>
            );
          }
          return (
            <Dropdown
              key={key}
              label={f.label}
              labelWidth={labelW}
              options={(f.prop.options ?? []).map((o) => o.name)}
              value={values[key] ?? ""}
              onChange={(v) => setVal(key, v)}
              focus={i === focus && !saving}
              multi={f.kind === "multi"}
              placeholder="pick"
              onOpenChange={setDropdownOpen}
            />
          );
        })}
      </Box>
      <Box marginTop={1}>
        {saving ? (
          <Text {...base} bold>saving…</Text>
        ) : error ? (
          <Text color={C.red}>✗ {error}</Text>
        ) : (
          <Text {...muted} wrap="truncate-end">
            ↑↓ field · enter pick / next · enter on last field or ctrl+s save · esc cancel
          </Text>
        )}
      </Box>
    </Box>
  );
}
