import { useCallback, useEffect, useRef, useState } from "react";
import { fx, GLOW_MS } from "./fx.js";
import { Schema, Task } from "../notion/types.js";
import { getSchema } from "../notion/schema.js";
import { queryAllTasks, updateTask } from "../notion/queries.js";
import { applyFilters, sortByDue, FilterSpec } from "../lib/filters.js";
import { resolveStatusName, statusPayload } from "../commands/context.js";
import { coerceToProperty } from "../lib/coerce.js";
import { PropValue } from "../notion/types.js";
import { propValueToString } from "../lib/display.js";

interface State {
  schema: Schema | null;
  all: Task[]; // unfiltered
  loading: boolean;
  error: string | null;
  flash: string | null; // transient success/info line
  glowId: string | null; // task currently flashing (afterglow)
}

export function useTasks() {
  const [state, setState] = useState<State>({
    schema: null,
    all: [],
    loading: true,
    error: null,
    flash: null,
    glowId: null,
  });
  const glowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerGlow = useCallback((taskId: string) => {
    if (!fx("afterglow")) return;
    setState((s) => ({ ...s, glowId: taskId }));
    if (glowTimer.current) clearTimeout(glowTimer.current);
    glowTimer.current = setTimeout(() => {
      setState((s) => ({ ...s, glowId: null }));
    }, GLOW_MS);
  }, []);

  const load = useCallback(async (force = false) => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const schema = await getSchema(force);
      const tasks = await queryAllTasks(schema);
      setState((s) => ({ ...s, schema, all: tasks, loading: false }));
    } catch (err) {
      setState((s) => ({
        ...s,
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const setFlash = useCallback((msg: string | null) => {
    setState((s) => ({ ...s, flash: msg }));
  }, []);

  const setError = useCallback((msg: string | null) => {
    setState((s) => ({ ...s, error: msg }));
  }, []);

  // Latest state for callbacks fired between renders (fast key presses).
  const stateRef = useRef(state);
  stateRef.current = state;

  // Notion writes go out one at a time, in key-press order, so a fast
  // "d d u" can never land out of order.
  const writeQueue = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const run = writeQueue.current.then(fn, fn);
    writeQueue.current = run.catch(() => undefined);
    return run;
  }, []);

  const undoStack = useRef<UndoEntry[]>([]);

  /**
   * Shared path for every inline edit: set the value locally right away,
   * persist it, and on failure put back only that task's field (so other
   * edits made in the meantime survive). Records an undo entry unless
   * `recordUndo` is false (i.e. we are undoing).
   */
  const applyChange = useCallback(
    async (
      taskId: string,
      propName: string,
      local: PropValue,
      property: Record<string, unknown>,
      flash: string,
      recordUndo: boolean,
    ) => {
      const schema = stateRef.current.schema;
      if (!schema) return;
      const before = stateRef.current.all.find((t) => t.id === taskId);
      if (!before) return;
      const isStatus = schema.statusProp === propName;
      const prevValue = before.values[propName];
      const prevStatus = before.status;

      if (recordUndo) {
        undoStack.current.push({ taskId, title: before.title, propName, prev: prevValue });
        if (undoStack.current.length > UNDO_LIMIT) undoStack.current.shift();
      }

      const setField = (t: Task, v: PropValue | undefined, status: string | null): Task => {
        const values = { ...t.values };
        if (v === undefined) delete values[propName];
        else values[propName] = v;
        return { ...t, values, status: isStatus ? status : t.status };
      };
      const newStatus = isStatus && local.type === "select" ? local.value : prevStatus;
      setState((s) => ({
        ...s,
        all: s.all.map((t) => (t.id === taskId ? setField(t, local, newStatus) : t)),
        error: null,
        flash,
      }));
      triggerGlow(taskId);

      try {
        await enqueue(() => updateTask(taskId, property, schema));
      } catch (err) {
        if (recordUndo) {
          const i = undoStack.current.findIndex((e) => e.taskId === taskId && e.propName === propName);
          if (i >= 0) undoStack.current.splice(i, 1);
        }
        setState((s) => ({
          ...s,
          all: s.all.map((t) => (t.id === taskId ? setField(t, prevValue, prevStatus) : t)),
          flash: null,
          error: `Not saved, change undone: ${err instanceof Error ? err.message : String(err)}`,
        }));
      }
    },
    [enqueue, triggerGlow],
  );

  /** Set a task's status (prefix-matched against the schema's options). */
  const mutateStatus = useCallback(
    async (taskId: string, statusInput: string) => {
      const schema = stateRef.current.schema;
      if (!schema || !schema.statusProp) return;
      let canonical: string;
      try {
        canonical = resolveStatusName(schema, statusInput);
      } catch (err) {
        setState((s) => ({ ...s, error: err instanceof Error ? err.message : String(err) }));
        return;
      }
      const task = stateRef.current.all.find((t) => t.id === taskId);
      if (!task || task.status === canonical) return; // nothing to change, nothing to undo
      await applyChange(
        taskId,
        schema.statusProp,
        { type: "select", value: canonical },
        statusPayload(schema, canonical),
        `${short(task.title)} → ${canonical} · u undo`,
        true,
      );
    },
    [applyChange],
  );

  /**
   * Set any option property (select/status/multi_select) on a task.
   * `rawValue` is comma-joined for multi_select.
   */
  const mutateProp = useCallback(
    async (taskId: string, propName: string, rawValue: string) => {
      const schema = stateRef.current.schema;
      if (!schema) return;
      const prop = schema.props.find((p) => p.name === propName);
      if (!prop) return;
      let property: Record<string, unknown>;
      try {
        property = coerceToProperty(prop, rawValue);
      } catch (err) {
        setState((s) => ({ ...s, error: err instanceof Error ? err.message : String(err) }));
        return;
      }
      const task = stateRef.current.all.find((t) => t.id === taskId);
      if (!task) return;
      // Show the canonical option names Notion will store, not what was typed.
      const local = localFromPayload(prop.type, property[propName]);
      if (sameValue(task.values[propName], local)) return;
      await applyChange(
        taskId,
        propName,
        local,
        property,
        `${short(task.title)} · ${propName} → ${propValueToString(local) || "—"} · u undo`,
        true,
      );
    },
    [applyChange],
  );

  /** Revert the most recent inline edit (status, priority, board move…). */
  const undo = useCallback(async () => {
    const schema = stateRef.current.schema;
    const entry = undoStack.current.pop();
    if (!schema || !entry) {
      setState((s) => ({ ...s, flash: "nothing to undo" }));
      return;
    }
    const prop = schema.props.find((p) => p.name === entry.propName);
    const payload = prop ? restorePayload(prop.type, entry.prev) : null;
    if (!prop || !payload || !entry.prev) {
      setState((s) => ({ ...s, error: `Can't undo the change to "${entry.title}".` }));
      return;
    }
    await applyChange(
      entry.taskId,
      entry.propName,
      entry.prev,
      { [entry.propName]: payload },
      `undone · ${short(entry.title)} → ${propValueToString(entry.prev) || "—"}`,
      false,
    );
  }, [applyChange]);

  /** Insert a freshly created task at the top of the list. */
  const addTaskLocal = useCallback(
    (task: Task) => {
      setState((s) => ({ ...s, all: [task, ...s.all], flash: `added "${task.title}"` }));
      triggerGlow(task.id);
    },
    [triggerGlow],
  );

  return {
    ...state,
    load,
    mutateStatus,
    mutateProp,
    undo,
    canUndo: () => undoStack.current.length > 0,
    addTaskLocal,
    setFlash,
    setError,
  };
}

const UNDO_LIMIT = 50;

interface UndoEntry {
  taskId: string;
  title: string;
  propName: string;
  prev: PropValue | undefined;
}

const short = (title: string) => (title.length > 32 ? title.slice(0, 31) + "…" : title);

/** Local PropValue matching a Notion payload built by coerceToProperty. */
export function localFromPayload(type: string, payload: unknown): PropValue {
  const p = payload as Record<string, any>;
  if (type === "multi_select") {
    return { type: "multi_select", values: (p.multi_select ?? []).map((o: { name: string }) => o.name) };
  }
  const opt = type === "status" ? p.status : p.select;
  return { type: "select", value: opt?.name ?? null };
}

/** Notion payload that puts a property back to a previous value. */
export function restorePayload(type: string, prev: PropValue | undefined): unknown | null {
  if (!prev) return null;
  if (type === "status") {
    return prev.type === "select" && prev.value ? { status: { name: prev.value } } : null;
  }
  if (type === "select") {
    return prev.type === "select" ? { select: prev.value ? { name: prev.value } : null } : null;
  }
  if (type === "multi_select") {
    return prev.type === "multi_select" ? { multi_select: prev.values.map((name) => ({ name })) } : null;
  }
  return null;
}

function sameValue(a: PropValue | undefined, b: PropValue): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b);
}

export function visibleTasks(all: Task[], schema: Schema | null, spec: FilterSpec): Task[] {
  if (!schema) return [];
  return sortByDue(applyFilters(all, schema, spec), schema);
}
