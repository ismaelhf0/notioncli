import { shiftDateString } from "../lib/calendar.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { fx, GLOW_MS } from "./fx.js";
import { PropValue, Schema, Task } from "../notion/types.js";
import { getCachedSchemaSync, getSchema } from "../notion/schema.js";
import { getTask, pingNotion, queryAllTasks, trashTask, updateTask } from "../notion/queries.js";
import { applyFilters, sortTasks, FilterSpec, SortMode } from "../lib/filters.js";
import { resolveStatusName, statusPayload } from "../commands/context.js";
import { buildPayload, localFromPayload, restorePayload } from "../lib/values.js";
import { propValueToString } from "../lib/display.js";
import { readTasksCache, saveTasksCache } from "../lib/taskcache.js";
import { isOffline } from "../notion/client.js";

interface State {
  schema: Schema | null;
  all: Task[]; // unfiltered
  loading: boolean; // blocking load (first load, or r)
  error: string | null;
  flash: string | null; // transient success/info line
  glowId: string | null; // task currently flashing (afterglow)
  /** Set while Notion can't be reached: when the shown data was saved. */
  offlineSince: number | null;
  /** Last time the list was loaded from Notion. */
  syncedAt: number | null;
  /** Last time Notion answered anything (load, save or connection check). */
  contactAt: number | null;
  /** When the current flash/error line disappears (epoch ms). */
  noticeUntil: number | null;
}

// How long the bottom message line stays, like a toast.
export const NOTICE_MS = { info: 4000, undo: 6000, error: 10000 };

type UndoEntry =
  | { kind: "field"; taskId: string; title: string; propName: string; prev: PropValue | undefined }
  | { kind: "trash"; task: Task; index: number }
  // changes made outside this hook (checklist items) bring their own undo
  | { kind: "custom"; run: () => Promise<void> };

const UNDO_LIMIT = 50;
const OFFLINE_EDIT = "Offline: showing your last saved list, read-only. Press r to retry.";

export function useTasks() {
  const [state, setState] = useState<State>({
    schema: null,
    all: [],
    loading: true,
    error: null,
    flash: null,
    glowId: null,
    offlineSince: null,
    syncedAt: null,
    contactAt: null,
    noticeUntil: null,
  });
  const glowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Latest state for callbacks fired between renders (fast key presses).
  const stateRef = useRef(state);
  stateRef.current = state;

  const triggerGlow = useCallback((taskId: string) => {
    if (!fx("afterglow")) return;
    setState((s) => ({ ...s, glowId: taskId }));
    if (glowTimer.current) clearTimeout(glowTimer.current);
    glowTimer.current = setTimeout(() => {
      setState((s) => ({ ...s, glowId: null }));
    }, GLOW_MS);
  }, []);

  // Notion writes go out one at a time, in key-press order, so a fast
  // "d d u" can never land out of order. `pending` lets background refresh
  // wait until local changes have been saved.
  const writeQueue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);
  const enqueue = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    pending.current++;
    const run = writeQueue.current.then(fn, fn).finally(() => {
      pending.current--;
    });
    writeQueue.current = run.catch(() => undefined);
    return run;
  }, []);

  /**
   * Load everything from Notion. `quiet` is the background refresh: no
   * spinner, input stays live, errors don't replace the list.
   */
  const load = useCallback(async (force = false, quiet = false) => {
    if (quiet && pending.current > 0) return; // don't overwrite unsaved changes
    if (!quiet) setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const schema = await getSchema(force);
      const tasks = await queryAllTasks(schema);
      if (quiet && pending.current > 0) return; // a change started meanwhile
      saveTasksCache(tasks);
      setState((s) => ({
        ...s,
        schema,
        all: tasks,
        loading: false,
        offlineSince: null,
        syncedAt: Date.now(),
        contactAt: Date.now(),
        error: s.offlineSince ? null : s.error,
        flash: s.offlineSince ? "back online" : s.flash,
      }));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (isOffline(err)) {
        // Fall back to the last saved list (read-only) if we have nothing on screen.
        const have = stateRef.current.all.length > 0 && stateRef.current.schema;
        const cache = have ? null : readTasksCache();
        const schema = have ? stateRef.current.schema : getCachedSchemaSync();
        if (have || (cache && schema)) {
          setState((s) => ({
            ...s,
            schema: schema ?? s.schema,
            all: cache ? cache.tasks : s.all,
            loading: false,
            offlineSince: s.offlineSince ?? (cache ? cache.savedAt : (s.syncedAt ?? Date.now())),
            error: quiet ? s.error : null,
          }));
          return;
        }
      }
      if (quiet) return; // background refresh: keep what's on screen
      setState((s) => ({ ...s, loading: false, error: message }));
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  // Messages behave like toasts: each new one starts its own timer and
  // clears itself (unless something newer replaced it first).
  useEffect(() => {
    const { flash, error } = state;
    if (!flash && !error) {
      if (stateRef.current.noticeUntil !== null) setState((s) => ({ ...s, noticeUntil: null }));
      return;
    }
    const ms = error ? NOTICE_MS.error : flash?.includes("u undo") ? NOTICE_MS.undo : NOTICE_MS.info;
    setState((s) => ({ ...s, noticeUntil: Date.now() + ms }));
    const t = setTimeout(() => {
      setState((s) =>
        s.flash === flash && s.error === error ? { ...s, flash: null, error: null, noticeUntil: null } : s,
      );
    }, ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.flash, state.error]);

  /** Esc: hide the message now. */
  const dismissNotice = useCallback(() => {
    setState((s) => (s.flash || s.error ? { ...s, flash: null, error: null, noticeUntil: null } : s));
  }, []);

  const setFlash = useCallback((msg: string | null) => {
    setState((s) => ({ ...s, flash: msg }));
  }, []);

  const setError = useCallback((msg: string | null) => {
    setState((s) => ({ ...s, error: msg }));
  }, []);

  const undoStack = useRef<UndoEntry[]>([]);
  const pushUndo = (e: UndoEntry) => {
    undoStack.current.push(e);
    if (undoStack.current.length > UNDO_LIMIT) undoStack.current.shift();
  };

  /**
   * Shared path for every field edit: show it right away, check Notion still
   * has the value we last saw (someone may have changed it elsewhere), save
   * it, and on failure put back only that task's field. Records an undo
   * entry unless `recordUndo` is false (i.e. we are undoing).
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
      if (stateRef.current.offlineSince) {
        setState((s) => ({ ...s, error: OFFLINE_EDIT }));
        return;
      }
      const before = stateRef.current.all.find((t) => t.id === taskId);
      if (!before) return;
      const isStatus = schema.statusProp === propName;
      const prevValue = before.values[propName];
      const prevStatus = before.status;

      const entry: UndoEntry = { kind: "field", taskId, title: before.title, propName, prev: prevValue };
      if (recordUndo) pushUndo(entry);
      const dropUndo = () => {
        const i = undoStack.current.indexOf(entry);
        if (i >= 0) undoStack.current.splice(i, 1);
      };

      const setField = (t: Task, v: PropValue | undefined, status: string | null): Task => {
        const values = { ...t.values };
        if (v === undefined) delete values[propName];
        else values[propName] = v;
        const title =
          propName === schema.titleProp && v?.type === "text" ? v.text.trim() || "(untitled)" : t.title;
        return { ...t, values, title, status: isStatus ? status : t.status };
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
        const outcome = await enqueue(async () => {
          // Conflict check: only this field matters, other fields may change freely.
          const remote = await getTask(taskId, schema);
          if (!sameValue(remote.values[propName], prevValue ?? null)) return { conflict: remote };
          await updateTask(taskId, property, schema);
          return { conflict: null };
        });
        if (outcome.conflict) {
          const remote = outcome.conflict;
          if (recordUndo) dropUndo();
          setState((s) => ({
            ...s,
            all: s.all.map((t) => (t.id === taskId ? remote : t)),
            flash: null,
            error: `Not saved: "${short(remote.title)}" ${propName} was changed in Notion to "${
              propValueToString(remote.values[propName]) || "empty"
            }". Your view now shows that.`,
          }));
        }
      } catch (err) {
        if (recordUndo) dropUndo();
        setState((s) => ({
          ...s,
          all: s.all.map((t) => (t.id === taskId ? setField(t, prevValue, prevStatus) : t)),
          flash: null,
          error: `Not saved, change undone: ${err instanceof Error ? err.message : String(err)}`,
          // the save couldn't reach Notion: say so in the header right away
          offlineSince: isOffline(err) ? (s.offlineSince ?? s.syncedAt ?? Date.now()) : s.offlineSince,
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
   * Set any writable property on a task from what the user typed or picked
   * (comma-joined for multi_select). An empty value clears the field.
   */
  const mutateProp = useCallback(
    async (taskId: string, propName: string, rawValue: string) => {
      const schema = stateRef.current.schema;
      if (!schema) return;
      const prop = schema.props.find((p) => p.name === propName);
      if (!prop) return;
      let property: Record<string, unknown>;
      try {
        property = { [propName]: buildPayload(prop, rawValue) };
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

  /**
   * Move a task's date by `days`, keeping its time and end date (a range
   * moves as a whole). Undoable like any edit.
   */
  const shiftDate = useCallback(
    async (taskId: string, propName: string, days: number) => {
      const task = stateRef.current.all.find((t) => t.id === taskId);
      const v = task?.values[propName];
      if (!task || !v || v.type !== "date" || !v.start || days === 0) return;
      const start = shiftDateString(v.start, days);
      const end = v.end ? shiftDateString(v.end, days) : null;
      const local: PropValue = { type: "date", start, end };
      await applyChange(
        taskId,
        propName,
        local,
        { [propName]: { date: { start, end } } },
        `${short(task.title)} → ${start.slice(0, 10)} · u undo`,
        true,
      );
    },
    [applyChange],
  );

  /** Move a task to Notion's trash (u brings it back). */
  const trash = useCallback(
    async (taskId: string, recordUndo = true) => {
      if (stateRef.current.offlineSince) {
        setState((s) => ({ ...s, error: OFFLINE_EDIT }));
        return;
      }
      const index = stateRef.current.all.findIndex((t) => t.id === taskId);
      const task = stateRef.current.all[index];
      if (!task) return;
      const entry: UndoEntry = { kind: "trash", task, index };
      if (recordUndo) pushUndo(entry);
      setState((s) => ({
        ...s,
        all: s.all.filter((t) => t.id !== taskId),
        error: null,
        flash: `"${short(task.title)}" moved to Notion trash · u undo`,
      }));
      try {
        await enqueue(() => trashTask(taskId, true));
      } catch (err) {
        const i = undoStack.current.indexOf(entry);
        if (i >= 0) undoStack.current.splice(i, 1);
        setState((s) => ({
          ...s,
          all: insertAt(s.all, task, index),
          flash: null,
          error: `Not moved to trash: ${err instanceof Error ? err.message : String(err)}`,
        }));
      }
    },
    [enqueue],
  );

  /** Revert the most recent change (field edit, status, board move, trash). */
  const undo = useCallback(async () => {
    const schema = stateRef.current.schema;
    const entry = undoStack.current.pop();
    if (!schema || !entry) {
      setState((s) => ({ ...s, flash: "nothing to undo" }));
      return;
    }
    if (stateRef.current.offlineSince) {
      undoStack.current.push(entry);
      setState((s) => ({ ...s, error: OFFLINE_EDIT }));
      return;
    }
    if (entry.kind === "custom") {
      await entry.run();
      return;
    }
    if (entry.kind === "trash") {
      const { task, index } = entry;
      setState((s) => ({
        ...s,
        all: insertAt(s.all, task, index),
        error: null,
        flash: `restored "${short(task.title)}" from trash`,
      }));
      triggerGlow(task.id);
      try {
        await enqueue(() => trashTask(task.id, false));
      } catch (err) {
        setState((s) => ({
          ...s,
          all: s.all.filter((t) => t.id !== task.id),
          flash: null,
          error: `Couldn't restore "${short(task.title)}": ${err instanceof Error ? err.message : String(err)}. It is still in Notion's trash.`,
        }));
      }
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
  }, [applyChange, enqueue, triggerGlow]);

  /** Insert a freshly created task at the top of the list. */
  const addTaskLocal = useCallback(
    (task: Task) => {
      setState((s) => ({ ...s, all: [task, ...s.all], flash: `added "${task.title}"` }));
      triggerGlow(task.id);
    },
    [triggerGlow],
  );

  /**
   * Ask Notion if it's there (tiny request). Keeps the header's online light
   * honest even when auto-refresh is off, and notices when the connection
   * comes back: then the list is reloaded and edits are allowed again.
   */
  const checking = useRef(false);
  const checkConnection = useCallback(async () => {
    if (checking.current) return;
    checking.current = true;
    let reachable = true;
    try {
      await pingNotion();
    } catch (err) {
      // Any answer from Notion (even an error) means the network is fine.
      reachable = !isOffline(err);
    } finally {
      checking.current = false;
    }
    if (!reachable) {
      setState((s) => (s.offlineSince ? s : { ...s, offlineSince: s.syncedAt ?? Date.now() }));
    } else if (stateRef.current.offlineSince) {
      await load(false, true); // clears offline + "back online" on success
    } else {
      setState((s) => ({ ...s, contactAt: Date.now() }));
    }
  }, [load]);

  /**
   * For edits that live outside the task list (checklists): run `fn` in the
   * same write queue as every other save, refuse while offline, and flip the
   * header light if the save can't reach Notion. Returns false when refused.
   */
  const write = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> => {
      if (stateRef.current.offlineSince) {
        setState((s) => ({ ...s, error: OFFLINE_EDIT }));
        return { ok: false, error: OFFLINE_EDIT };
      }
      try {
        const value = await enqueue(fn);
        setState((s) => ({ ...s, contactAt: Date.now() }));
        return { ok: true, value };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (isOffline(err)) setState((s) => ({ ...s, offlineSince: s.offlineSince ?? s.syncedAt ?? Date.now() }));
        return { ok: false, error: message };
      }
    },
    [enqueue],
  );
  const pushUndoAction = useCallback((run: () => Promise<void>) => pushUndo({ kind: "custom", run }), []);

  return {
    ...state,
    load,
    write,
    pushUndoAction,
    checkConnection,
    mutateStatus,
    mutateProp,
    shiftDate,
    trash,
    undo,
    canUndo: () => undoStack.current.length > 0,
    addTaskLocal,
    setFlash,
    setError,
    dismissNotice,
  };
}

const short = (title: string) => (title.length > 32 ? title.slice(0, 31) + "…" : title);

function insertAt(list: Task[], task: Task, index: number): Task[] {
  if (list.some((t) => t.id === task.id)) return list;
  const i = Math.max(0, Math.min(index, list.length));
  return [...list.slice(0, i), task, ...list.slice(i)];
}

/** Compare two field values the way Notion stores them (empty == missing). */
export function sameValue(a: PropValue | undefined | null, b: PropValue | undefined | null): boolean {
  return normalize(a) === normalize(b);
}

function normalize(v: PropValue | undefined | null): string {
  if (!v) return "";
  switch (v.type) {
    case "text":
    case "other":
      return v.text;
    case "select":
    case "url":
      return v.value ?? "";
    case "multi_select":
      return [...v.values].sort().join("\u0000");
    case "date":
      return v.start ? `${v.start}|${v.end ?? ""}` : "";
    case "number":
      return v.value == null ? "" : String(v.value);
    case "checkbox":
      return v.value ? "1" : "";
    case "people":
      return v.names.join("\u0000");
  }
}

export function visibleTasks(
  all: Task[],
  schema: Schema | null,
  spec: FilterSpec,
  sort: SortMode = "due",
): Task[] {
  if (!schema) return [];
  return sortTasks(applyFilters(all, schema, spec), schema, sort);
}
