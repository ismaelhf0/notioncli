import { useCallback, useEffect, useRef, useState } from "react";
import { fx, GLOW_MS } from "./fx.js";
import { Schema, Task } from "../notion/types.js";
import { getSchema } from "../notion/schema.js";
import { queryAllTasks, updateTask } from "../notion/queries.js";
import { applyFilters, sortByDue, FilterSpec } from "../lib/filters.js";
import { resolveStatusName, statusPayload } from "../commands/context.js";
import { coerceToProperty } from "../lib/coerce.js";
import { PropValue } from "../notion/types.js";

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

  /** Optimistically set a task's status; roll back on API failure. */
  const mutateStatus = useCallback(
    async (taskId: string, statusInput: string) => {
      const schema = state.schema;
      if (!schema) return;
      let canonical: string;
      try {
        canonical = resolveStatusName(schema, statusInput);
      } catch (err) {
        setState((s) => ({ ...s, error: err instanceof Error ? err.message : String(err) }));
        return;
      }

      const prev = state.all;
      const next = prev.map((t) => (t.id === taskId ? { ...t, status: canonical } : t));
      setState((s) => ({ ...s, all: next, error: null, flash: `→ ${canonical}` }));
      triggerGlow(taskId);

      try {
        await updateTask(taskId, statusPayload(schema, canonical), schema);
      } catch (err) {
        // rollback
        setState((s) => ({
          ...s,
          all: prev,
          flash: null,
          error: `Update failed (rolled back): ${err instanceof Error ? err.message : String(err)}`,
        }));
      }
    },
    [state.schema, state.all],
  );

  /**
   * Optimistically set any option property (select/status/multi_select) on a
   * task, then persist; roll back on failure. `rawValue` is comma-joined for
   * multi_select.
   */
  const mutateProp = useCallback(
    async (taskId: string, propName: string, rawValue: string) => {
      const schema = state.schema;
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

      const localVal = optimisticValue(prop.type, rawValue);
      const prev = state.all;
      const next = prev.map((t) => {
        if (t.id !== taskId) return t;
        const updated = { ...t, values: { ...t.values, [propName]: localVal } };
        if (schema.statusProp === propName && localVal.type === "select") {
          updated.status = localVal.value;
        }
        return updated;
      });
      setState((s) => ({ ...s, all: next, error: null, flash: `${propName} → ${rawValue}` }));
      triggerGlow(taskId);

      try {
        await updateTask(taskId, property, schema);
      } catch (err) {
        setState((s) => ({
          ...s,
          all: prev,
          flash: null,
          error: `Update failed (rolled back): ${err instanceof Error ? err.message : String(err)}`,
        }));
      }
    },
    [state.schema, state.all],
  );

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
    addTaskLocal,
    setFlash,
    setError,
  };
}

function optimisticValue(type: string, raw: string): PropValue {
  if (type === "multi_select") {
    return { type: "multi_select", values: raw.split(",").map((s) => s.trim()).filter(Boolean) };
  }
  // select or status
  return { type: "select", value: raw };
}

export function visibleTasks(all: Task[], schema: Schema | null, spec: FilterSpec): Task[] {
  if (!schema) return [];
  return sortByDue(applyFilters(all, schema, spec), schema);
}
