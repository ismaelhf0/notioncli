import { useEffect, useMemo, useState } from "react";
import { TodoItem } from "../notion/blocks.js";
import { Checklist, isPendingItem } from "./useChecklist.js";
import { Box, Text, useInput } from "ink";
import { PropSchema, Schema, Task } from "../notion/types.js";
import { propValueToString } from "../lib/display.js";
import { editText, isWritable } from "../lib/values.js";
import { TextInput } from "./TextInput.js";
import { OptionList } from "./OptionList.js";
import { priorityStyle, statusStyle, dueStyle, base, muted, ACCENT, Style, C } from "./theme.js";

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
  /** Space the panel may use (columns / rows incl. border). */
  width: number;
  height: number;
  checklist?: Checklist;
  onChecklistLoad: () => void;
  onToggleItem: (id: string) => void;
  onEditItem: (id: string, text: string) => void;
  /** Resolves when Notion has the item (or it failed). */
  onAddItem: (text: string, afterId?: string) => Promise<string | null>;
  onDeleteItem: (id: string) => void;
}

// Width at which the checklist goes beside the fields instead of below.
const SIDE_BY_SIDE = 100;

/** Progress bar like ▰▰▰▱▱ for done/total. */
export function progressBar(done: number, total: number, width = 10): string {
  if (total <= 0) return "";
  const full = Math.round((done / total) * width);
  return "▰".repeat(full) + "▱".repeat(width - full);
}

/** First row to show so the cursor stays visible in a window of `size` rows. */
export function windowStart(cursor: number, count: number, size: number): number {
  if (size <= 0 || count <= size) return 0;
  const half = Math.floor(size / 2);
  return Math.max(0, Math.min(cursor - half, count - size));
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
export function TaskDetail(props: Props) {
  const { task, schema, onSave, onBack, onOpen, onStatus, onUndo, onHelp, onTrash, onQuit, paused } = props;
  const { width, height, checklist } = props;
  // title first, then every property in schema order
  const fields = useMemo(() => {
    const title = schema.props.find((p) => p.name === schema.titleProp);
    const rest = schema.props.filter((p) => p.name !== schema.titleProp);
    return title ? [title, ...rest] : rest;
  }, [schema]);
  const editable = useMemo(() => fields.filter(isWritable), [fields]);
  // "› " + longest property name + gap
  const LABEL_W = Math.min(28, Math.max(...fields.map((p) => p.name.length), 4) + 4);

  // Cursor runs over the editable fields, then the checklist items.
  const [cursor, setCursor] = useState(0);
  const [editing, setEditing] = useState<"text" | "pick" | "item" | "new" | null>(null);
  const [draft, setDraft] = useState("");
  // where a new item goes: after this item id (undefined = end of the list)
  const [addAfter, setAddAfter] = useState<string | undefined>(undefined);

  // fresh checklist every time a task is opened (cached one shows meanwhile)
  useEffect(() => {
    props.onChecklistLoad();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id]);

  const items: TodoItem[] = checklist?.items ?? [];
  const total = editable.length + items.length;
  useEffect(() => {
    if (cursor >= total) setCursor(Math.max(0, total - 1));
  }, [total, cursor]);

  const field = cursor < editable.length ? editable[cursor] : undefined;
  const itemIdx = cursor - editable.length;
  const item = itemIdx >= 0 ? items[itemIdx] : undefined;
  const isOption = (p: PropSchema) => p.type === "select" || p.type === "status" || p.type === "multi_select";

  const startEdit = () => {
    if (!field) return;
    if (isOption(field)) setEditing("pick");
    else {
      setDraft(editText(task.values[field.name]));
      setEditing("text");
    }
  };

  const startAdd = () => {
    setAddAfter(item && !isPendingItem(item.id) ? item.id : items.length ? items[items.length - 1].id : undefined);
    setDraft("");
    setEditing("new");
  };

  // browsing keys
  useInput(
    (input, key) => {
      if (key.upArrow || input === "k") setCursor((c) => Math.max(0, c - 1));
      else if (key.downArrow || input === "j" || key.tab) setCursor((c) => Math.min(total - 1, c + 1));
      else if (input === "a") startAdd();
      else if (input === "r") props.onChecklistLoad();
      else if (item && (input === " " || key.return)) props.onToggleItem(item.id);
      else if (item && input === "e") {
        if (isPendingItem(item.id)) return;
        setDraft(item.text);
        setEditing("item");
      } else if (item && input === "x") props.onDeleteItem(item.id);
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

  // checklist editor keys: enter saves (and, when adding, opens the next one)
  useInput(
    (_input, key) => {
      if (key.escape) return setEditing(null);
      if (!key.return) return;
      if (editing === "item" && item) {
        setEditing(null);
        if (draft.trim() && draft !== item.text) props.onEditItem(item.id, draft);
        return;
      }
      if (editing === "new") {
        if (!draft.trim()) return setEditing(null);
        const at = addAfter ? items.findIndex((i) => i.id === addAfter) + 1 : items.length;
        const text = draft;
        setDraft("");
        setCursor(editable.length + (at > 0 ? at : items.length));
        // keep typing: the next item goes after this one once Notion has it
        setAddAfter(undefined);
        void props.onAddItem(text, addAfter).then((id) => id && setAddAfter(id));
      }
    },
    { isActive: (editing === "item" || editing === "new") && !paused },
  );

  const valueStyle = (p: PropSchema, text: string): Style => {
    if (schema.statusProp && p.name === schema.statusProp) return statusStyle(task.status);
    if (p.name === "Priority") return priorityStyle(text);
    if (p.type === "date") return dueStyle((task.values[p.name] as { start?: string } | undefined)?.start ?? null);
    return base;
  };

  // ── layout ──
  const shownFields = fields.filter((p) => isWritable(p) || propValueToString(task.values[p.name]));
  const wide = width >= SIDE_BY_SIDE;
  // border 2 + title 1 + gap 1 + hint (gap 1 + 1)
  const chrome = 2 + 1 + 1 + 2;
  const urlRows = 2; // gap + url line
  // rows left for checklist items (after its header, and its gap when stacked)
  // Narrow screens: while the cursor is in the checklist and the fields leave
  // it too little room, the fields fold into one line.
  const inList = Boolean(item) || editing === "new" || editing === "item";
  const fold = !wide && inList && height - chrome - shownFields.length - 2 - urlRows < Math.min(items.length + 1, 6);
  const fieldLines = fold ? 1 : shownFields.length;
  const stackedFree = height - chrome - fieldLines - 2;
  // the url line is dropped first when a short terminal needs the room
  const showUrl = wide || stackedFree - urlRows >= 3;
  const listRows = wide ? height - chrome - urlRows - 1 : stackedFree - (showUrl ? urlRows : 0);
  const inner = width - 4; // border + padding
  const fieldsW = wide ? Math.min(Math.floor(inner * 0.55), 70) : inner;
  const listW = wide ? inner - fieldsW - 2 : inner;

  const fieldRows = fields.map((p) => {
    const writable = isWritable(p);
    const active = writable && field?.name === p.name;
    const text = propValueToString(task.values[p.name]);
    if (!text && !writable) return null; // empty read-only: nothing to show or do
    const label = p.name === schema.titleProp ? "Name" : p.name;
    return (
      <Box key={p.name} height={1} overflow="hidden">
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
            <Text {...valueStyle(p, text)} inverse={active && !editing} wrap="truncate-end">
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
  });

  const done = items.filter((i) => i.checked).length;
  // rows of the checklist: items, plus the input line while adding
  type Row = { kind: "item"; item: TodoItem; idx: number } | { kind: "new" };
  const rows: Row[] = items.map((it, idx) => ({ kind: "item" as const, item: it, idx }));
  if (editing === "new") {
    const at = addAfter ? items.findIndex((i) => i.id === addAfter) + 1 : items.length;
    rows.splice(at > 0 ? at : items.length, 0, { kind: "new" });
  }
  const focusRow = editing === "new" ? rows.findIndex((r) => r.kind === "new") : Math.max(0, itemIdx);
  const room = Math.max(0, listRows);
  const needMore = rows.length > room;
  const win = needMore ? Math.max(0, room - 1) : room; // keep a line for "more"
  const first = windowStart(focusRow, rows.length, win);
  const visible = rows.slice(first, first + win);
  const hidden = rows.length - visible.length;

  const checklistBlock = (
    <Box flexDirection="column" width={listW} marginTop={wide ? 0 : 1} flexShrink={0}>
      <Box height={1} overflow="hidden">
        <Text {...muted} bold>
          CHECKLIST
        </Text>
        {items.length ? (
          <Text {...muted}>
            {"  "}
            {done}/{items.length} <Text {...base} color={ACCENT}>{progressBar(done, items.length)}</Text>
          </Text>
        ) : null}
        {checklist?.loading ? <Text {...muted}>{"  "}loading…</Text> : null}
        {checklist?.error ? <Text color={C.red}>{"  "}{checklist.error}</Text> : null}
      </Box>
      {room > 0 && checklist?.items && rows.length === 0 ? (
        <Text {...muted} wrap="truncate-end">
          {"  "}no checklist yet · a adds an item
        </Text>
      ) : null}
      {visible.map((r) => {
        if (r.kind === "new")
          return (
            <Box key="new" height={1} overflow="hidden">
              <Text {...base} color={ACCENT}>
                {"› ☐ "}
              </Text>
              <TextInput value={draft} onChange={setDraft} focus placeholder="new item · enter adds · esc stops" />
            </Box>
          );
        const active = editing !== "new" && r.idx === itemIdx;
        const pending = isPendingItem(r.item.id);
        if (active && editing === "item")
          return (
            <Box key={r.item.id} height={1} overflow="hidden">
              <Text {...base} color={ACCENT}>
                {"› "}
                {r.item.checked ? "☑ " : "☐ "}
              </Text>
              <TextInput value={draft} onChange={setDraft} focus />
            </Box>
          );
        return (
          <Box key={r.item.id} height={1} overflow="hidden">
            <Text {...(active ? { ...base, color: ACCENT, bold: true } : r.item.checked || pending ? muted : base)} wrap="truncate-end">
              {active ? "› " : "  "}
              {r.item.checked ? "☑ " : "☐ "}
              <Text strikethrough={r.item.checked} inverse={active && !editing}>
                {r.item.text || " "}
              </Text>
              {pending ? " · saving…" : ""}
            </Text>
          </Box>
        );
      })}
      {hidden > 0 && room > 0 ? (
        <Text {...muted}>
          {"  "}
          {first > 0 ? `↑ ${first} ` : ""}
          {hidden - first > 0 ? `↓ ${hidden - first} ` : ""}more
        </Text>
      ) : null}
    </Box>
  );

  const hint =
    editing === "text"
      ? "enter save · esc cancel"
      : editing === "new"
        ? "enter add (and type the next) · empty enter or esc stops"
        : editing === "item"
          ? "enter save · esc cancel"
          : item
            ? "space tick · e edit · a add · x delete · u undo · r reload · esc back"
            : "↑↓ field · enter/e edit · a add checklist item · esc back · d done · s start · u undo · x trash · o open in Notion · ? help";

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={ACCENT} paddingX={1} height={height} overflow="hidden">
      <Text {...base} bold color={ACCENT} wrap="truncate-end">
        ▓ {task.title}
      </Text>
      <Box marginTop={1} flexDirection={wide ? "row" : "column"} flexGrow={1} overflow="hidden">
        <Box flexDirection="column" width={fieldsW} flexShrink={0}>
          {fold ? (
            <Text {...muted} wrap="truncate-end">
              {"  "}
              {shownFields.length} fields hidden · ↑ to go back to them
            </Text>
          ) : (
            fieldRows
          )}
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
        </Box>
        {wide ? <Box width={2} flexShrink={0} /> : null}
        {editing === "pick" && !wide ? null : checklistBlock}
      </Box>
      {showUrl ? (
        <Box marginTop={1} height={1} overflow="hidden">
          <Box width={LABEL_W} flexShrink={0}>
            <Text {...muted}>  url</Text>
          </Box>
          <Text {...base} underline wrap="truncate-end">
            {task.url}
          </Text>
        </Box>
      ) : null}
      <Box marginTop={1} height={1} overflow="hidden">
        <Text {...muted} wrap="truncate-end">
          {hint}
        </Text>
      </Box>
    </Box>
  );
}
