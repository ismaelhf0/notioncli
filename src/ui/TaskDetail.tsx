import { useEffect, useMemo, useState } from "react";
import { Box, Text, useInput } from "ink";
import { PropSchema, Schema, Task } from "../notion/types.js";
import { propValueToString } from "../lib/display.js";
import { editText, isWritable } from "../lib/values.js";
import { TextInput } from "./TextInput.js";
import { OptionList } from "./OptionList.js";
import { priorityStyle, statusStyle, dueStyle, base, muted, ACCENT, Style } from "./theme.js";

interface Props {
  task: Task;
  schema: Schema;
  /** Save a field. Empty string clears it. */
  onSave: (propName: string, raw: string) => void;
  onBack: () => void;
  onOpen: () => void;
  onStatus: (status: "Done" | "In progress") => void;
  onUndo: () => void;
  onHelp: () => void;
  onTrash: () => void;
  onQuit: () => void;
  /** True while another overlay (help) owns the keyboard. */
  paused?: boolean;
}

const PLACEHOLDER: Partial<Record<PropSchema["type"], string>> = {
  date: "today / tomorrow / +3d / YYYY-MM-DD · empty clears",
  number: "a number · empty clears",
  checkbox: "yes / no",
  url: "https://… · empty clears",
  email: "name@example.com · empty clears",
  phone_number: "phone · empty clears",
  rich_text: "text · empty clears",
};


/**
 * Full view of one task. ↑↓ choose a field, enter/e edits it: option fields
 * open a picker, everything else a one-line editor pre-filled with the
 * current value. Read-only fields (formulas, timestamps, people) are shown
 * but skipped by the cursor.
 */
export function TaskDetail({ task, schema, onSave, onBack, onOpen, onStatus, onUndo, onHelp, onTrash, onQuit, paused }: Props) {
  // title first, then every property in schema order
  const fields = useMemo(() => {
    const title = schema.props.find((p) => p.name === schema.titleProp);
    const rest = schema.props.filter((p) => p.name !== schema.titleProp);
    return title ? [title, ...rest] : rest;
  }, [schema]);
  const editable = useMemo(() => fields.filter(isWritable), [fields]);
  // "› " + longest property name + gap
  const LABEL_W = Math.min(28, Math.max(...fields.map((p) => p.name.length), 4) + 4);

  const [cursor, setCursor] = useState(0);
  const [editing, setEditing] = useState<"text" | "pick" | null>(null);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    if (cursor >= editable.length) setCursor(Math.max(0, editable.length - 1));
  }, [editable.length, cursor]);

  const field = editable[cursor];
  const isOption = (p: PropSchema) => p.type === "select" || p.type === "status" || p.type === "multi_select";

  const startEdit = () => {
    if (!field) return;
    if (isOption(field)) setEditing("pick");
    else {
      setDraft(editText(task.values[field.name]));
      setEditing("text");
    }
  };

  // browsing keys
  useInput(
    (input, key) => {
      if (key.upArrow || input === "k") setCursor((c) => Math.max(0, c - 1));
      else if (key.downArrow || input === "j" || key.tab) setCursor((c) => Math.min(editable.length - 1, c + 1));
      else if (key.return || input === "e") startEdit();
      else if (key.escape || key.backspace) onBack();
      else if (input === "o") onOpen();
      else if (input === "d") onStatus("Done");
      else if (input === "s") onStatus("In progress");
      else if (input === "u") onUndo();
      else if (input === "?") onHelp();
      else if (input === "x") onTrash();
      else if (input === "q") onQuit();
    },
    { isActive: !editing && !paused },
  );

  // text editor keys (TextInput handles the characters)
  useInput(
    (_input, key) => {
      if (key.escape) setEditing(null);
      else if (key.return && field) {
        setEditing(null);
        if (draft !== editText(task.values[field.name])) onSave(field.name, draft);
      }
    },
    { isActive: editing === "text" && !paused },
  );

  const valueStyle = (p: PropSchema, text: string): Style => {
    if (schema.statusProp && p.name === schema.statusProp) return statusStyle(task.status);
    if (p.name === "Priority") return priorityStyle(text);
    if (p.type === "date") return dueStyle((task.values[p.name] as { start?: string } | undefined)?.start ?? null);
    return base;
  };

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={ACCENT} paddingX={1}>
      <Text {...base} bold color={ACCENT} wrap="truncate-end">
        ▓ {task.title}
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {fields.map((p) => {
          const writable = isWritable(p);
          const active = writable && field?.name === p.name;
          const text = propValueToString(task.values[p.name]);
          if (!text && !writable) return null; // empty read-only: nothing to show or do
          const label = p.name === schema.titleProp ? "Name" : p.name;
          return (
            <Box key={p.name}>
              <Box width={LABEL_W} flexShrink={0}>
                <Text {...(active ? { ...base, color: ACCENT, bold: true } : muted)} wrap="truncate-end">
                  {active ? "› " : "  "}
                  {label}
                </Text>
              </Box>
              <Box flexGrow={1}>
                {active && editing === "text" ? (
                  <TextInput value={draft} onChange={setDraft} focus placeholder={PLACEHOLDER[p.type] ?? ""} />
                ) : text ? (
                  <Text {...valueStyle(p, text)} inverse={active && !editing}>
                    {text}
                  </Text>
                ) : (
                  <Text {...muted} inverse={active && !editing}>
                    —
                  </Text>
                )}
              </Box>
            </Box>
          );
        })}
      </Box>
      {editing === "pick" && field ? (
        <Box marginLeft={LABEL_W}>
          <OptionList
            title={`Set ${field.name}`}
            options={(field.options ?? []).map((o) => o.name)}
            multi={field.type === "multi_select"}
            initialSelected={
              field.type === "multi_select"
                ? editText(task.values[field.name]).split(",").map((s) => s.trim()).filter(Boolean)
                : [editText(task.values[field.name])].filter(Boolean)
            }
            onConfirm={(vals) => {
              setEditing(null);
              const raw = vals.join(", ");
              if (raw !== editText(task.values[field.name])) onSave(field.name, raw);
            }}
            onCancel={() => setEditing(null)}
          />
        </Box>
      ) : null}
      <Box marginTop={1}>
        <Box width={LABEL_W} flexShrink={0}>
          <Text {...muted}>  url</Text>
        </Box>
        <Text {...base} underline wrap="truncate-end">
          {task.url}
        </Text>
      </Box>
      <Box marginTop={1}>
        <Text {...muted} wrap="truncate-end">
          {editing === "text"
            ? "enter save · esc cancel"
            : "↑↓ field · enter/e edit · esc back · d done · s start · u undo · x trash · o open in Notion · ? help"}
        </Text>
      </Box>
    </Box>
  );
}
