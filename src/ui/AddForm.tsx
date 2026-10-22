import { useState } from "react";
import { Box, Text, useInput } from "ink";
import { Schema, Task, PropSchema } from "../notion/types.js";
import { TextInput } from "./TextInput.js";
import { Dropdown } from "./Dropdown.js";
import { coerceToProperty } from "../lib/coerce.js";
import { createTask } from "../notion/queries.js";
import { base, muted, ACCENT } from "./theme.js";

type FieldKind = "text" | "select" | "multi";

interface Field {
  key: string;
  label: string;
  kind: FieldKind;
  propNames: string[]; // candidate schema prop names ([] for the title)
  placeholder?: string;
}

const FIELDS: Field[] = [
  { key: "name", label: "Name", kind: "text", propNames: [], placeholder: "task name (required)" },
  { key: "client", label: "Client", kind: "select", propNames: ["client"] },
  { key: "priority", label: "Priority", kind: "select", propNames: ["Priority"] },
  { key: "type", label: "Type", kind: "multi", propNames: ["Task type"] },
  { key: "due", label: "Due", kind: "text", propNames: ["Due date"], placeholder: "today / +3d / YYYY-MM-DD" },
  { key: "desc", label: "Desc", kind: "text", propNames: ["Description"], placeholder: "optional" },
];

interface Props {
  schema: Schema;
  onCreated: (task: Task) => void;
  onCancel: () => void;
}

function findProp(schema: Schema, names: string[]): PropSchema | undefined {
  return names.map((n) => schema.props.find((p) => p.name === n)).find(Boolean);
}

export function AddForm({ schema, onCreated, onCancel }: Props) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [focus, setFocus] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const setVal = (key: string, v: string) => setValues((s) => ({ ...s, [key]: v }));

  const submit = async () => {
    const name = (values.name ?? "").trim();
    if (!name) {
      setError("Name is required");
      setFocus(0);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const properties: Record<string, unknown> = {
        [schema.titleProp]: { title: [{ type: "text", text: { content: name } }] },
      };
      for (const f of FIELDS) {
        if (f.key === "name") continue;
        const raw = (values[f.key] ?? "").trim();
        if (!raw) continue;
        const prop = findProp(schema, f.propNames);
        if (!prop) continue;
        Object.assign(properties, coerceToProperty(prop, raw));
      }
      const task = await createTask(properties, schema);
      onCreated(task);
    } catch (err) {
      setSaving(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  // Form-level navigation — paused while a dropdown is open or saving.
  useInput(
    (_input, key) => {
      if (key.escape) {
        onCancel();
        return;
      }
      if (key.upArrow) {
        setFocus((f) => (f - 1 + FIELDS.length) % FIELDS.length);
        return;
      }
      if (key.downArrow || key.tab) {
        setFocus((f) => (f + 1) % FIELDS.length);
        return;
      }
      if (key.return) {
        // dropdown fields handle their own enter (to open)
        if (FIELDS[focus].kind !== "text") return;
        if (focus === FIELDS.length - 1) void submit();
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
        {FIELDS.map((f, i) => {
          if (f.kind === "text") {
            return (
              <Box key={f.key}>
                <Box width={10}>
                  <Text {...(i === focus ? { ...base, color: ACCENT, bold: true } : muted)}>
                    {i === focus ? "› " : "  "}
                    {f.label}
                  </Text>
                </Box>
                <TextInput
                  value={values[f.key] ?? ""}
                  onChange={(v) => setVal(f.key, v)}
                  focus={i === focus && !saving && !dropdownOpen}
                  placeholder={f.placeholder}
                />
              </Box>
            );
          }
          const prop = findProp(schema, f.propNames);
          const options = (prop?.options ?? []).map((o) => o.name);
          return (
            <Dropdown
              key={f.key}
              label={f.label}
              options={options}
              value={values[f.key] ?? ""}
              onChange={(v) => setVal(f.key, v)}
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
          <Text color="red">✗ {error}</Text>
        ) : (
          <Text {...muted}>↑↓ move · enter: open picker / next / submit · esc cancel</Text>
        )}
      </Box>
    </Box>
  );
}
