import { useCallback, useRef, useState } from "react";
import { addTodo, getTodo, listTodos, setTodoChecked, setTodoText, trashTodo, TodoItem, TODO_MAX_LEN } from "../notion/blocks.js";
import { isOffline } from "../notion/client.js";
import { sanitizeText } from "../config.js";

export interface Checklist {
  /** null until the first load finishes. */
  items: TodoItem[] | null;
  loading: boolean;
  error: string | null;
}

/** Item being created: shown right away, real id once Notion answers. */
export const isPendingItem = (id: string) => id.startsWith("pending-");

type WriteResult<T> = { ok: true; value: T } | { ok: false; error: string };

interface Store {
  write: <T>(fn: () => Promise<T>) => Promise<WriteResult<T>>;
  pushUndoAction: (run: () => Promise<void>) => void;
  setFlash: (msg: string | null) => void;
  setError: (msg: string | null) => void;
}

const short = (t: string) => {
  const s = t || "(empty)";
  return s.length > 32 ? s.slice(0, 31) + "…" : s;
};

/** Clean text typed by the user for a to-do: one line, no control chars, Notion's length limit. */
export function cleanTodoText(raw: string): string {
  return sanitizeText(raw).replace(/[\r\n\t]+/g, " ").trim().slice(0, TODO_MAX_LEN);
}

/**
 * Checklists (to-do blocks) of task pages, loaded when a task is opened and
 * kept per page so undo still works after leaving the task. Every change is
 * shown at once, saved through the shared write queue, re-checked against
 * Notion first (no overwriting a change made on the web) and undoable.
 */
export function useChecklist(store: Store) {
  const [lists, setLists] = useState<Record<string, Checklist>>({});
  const listsRef = useRef(lists);
  listsRef.current = lists;
  const seq = useRef(0);

  const patch = useCallback((pageId: string, fn: (c: Checklist) => Checklist) => {
    setLists((all) => {
      const cur = all[pageId] ?? { items: null, loading: false, error: null };
      return { ...all, [pageId]: fn(cur) };
    });
  }, []);
  const mapItems = (pageId: string, fn: (items: TodoItem[]) => TodoItem[]) =>
    patch(pageId, (c) => ({ ...c, items: fn(c.items ?? []) }));
  const findItem = (pageId: string, id: string) => listsRef.current[pageId]?.items?.find((i) => i.id === id);

  const load = useCallback(
    async (pageId: string) => {
      patch(pageId, (c) => ({ ...c, loading: true, error: null }));
      try {
        const items = await listTodos(pageId);
        patch(pageId, () => ({ items, loading: false, error: null }));
      } catch (err) {
        const msg = isOffline(err)
          ? "offline: checklist not loaded"
          : `checklist not loaded: ${err instanceof Error ? err.message : String(err)}`;
        patch(pageId, (c) => ({ ...c, loading: false, error: msg }));
      }
    },
    [patch],
  );

  /** Remote item changed or vanished since we showed it: show Notion's version, explain. */
  const conflict = (pageId: string, id: string, remote: TodoItem | null) => {
    if (remote) mapItems(pageId, (items) => items.map((i) => (i.id === id ? remote : i)));
    else mapItems(pageId, (items) => items.filter((i) => i.id !== id));
    store.setFlash(null);
    store.setError(
      remote
        ? `Not saved: "${short(remote.text)}" was changed in Notion meanwhile. Your view now shows that.`
        : "Not saved: that item was deleted in Notion meanwhile.",
    );
  };

  const toggle = useCallback(
    async (pageId: string, id: string, record = true): Promise<void> => {
      const item = findItem(pageId, id);
      if (!item || isPendingItem(id)) return;
      const next = !item.checked;
      mapItems(pageId, (items) => items.map((i) => (i.id === id ? { ...i, checked: next } : i)));
      store.setError(null);
      store.setFlash(`${next ? "☑" : "☐"} ${short(item.text)}${record ? " · u undo" : " · undone"}`);
      const res = await store.write(async () => {
        const remote = await getTodo(id);
        if (!remote || remote.checked !== item.checked) return { conflict: true as const, remote };
        await setTodoChecked(id, next);
        return { conflict: false as const, remote };
      });
      if (!res.ok) {
        mapItems(pageId, (items) => items.map((i) => (i.id === id ? { ...i, checked: item.checked } : i)));
        store.setFlash(null);
        store.setError(`Not saved, change undone: ${res.error}`);
        return;
      }
      if (res.value.conflict) return conflict(pageId, id, res.value.remote);
      if (record) store.pushUndoAction(() => toggle(pageId, id, false));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store],
  );

  const edit = useCallback(
    async (pageId: string, id: string, raw: string, record = true): Promise<void> => {
      const item = findItem(pageId, id);
      const text = cleanTodoText(raw);
      if (!item || isPendingItem(id) || !text || text === item.text) return;
      if (!item.plain) {
        store.setError("This item has formatting or links: edit it in Notion (o) so nothing is lost.");
        return;
      }
      mapItems(pageId, (items) => items.map((i) => (i.id === id ? { ...i, text } : i)));
      store.setError(null);
      store.setFlash(`✎ ${short(text)}${record ? " · u undo" : " · undone"}`);
      const res = await store.write(async () => {
        const remote = await getTodo(id);
        if (!remote || remote.text !== item.text) return { conflict: true as const, remote };
        await setTodoText(id, text);
        return { conflict: false as const, remote };
      });
      if (!res.ok) {
        mapItems(pageId, (items) => items.map((i) => (i.id === id ? { ...i, text: item.text } : i)));
        store.setFlash(null);
        store.setError(`Not saved, change undone: ${res.error}`);
        return;
      }
      if (res.value.conflict) return conflict(pageId, id, res.value.remote);
      if (record) store.pushUndoAction(() => edit(pageId, id, item.text, false));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store],
  );

  /** Add an item after `afterId` (or at the end). Resolves to the new item's id. */
  const add = useCallback(
    async (pageId: string, raw: string, afterId?: string): Promise<string | null> => {
      const text = cleanTodoText(raw);
      if (!text) return null;
      const after = afterId && !isPendingItem(afterId) ? afterId : undefined;
      const tempId = `pending-${++seq.current}`;
      const temp: TodoItem = { id: tempId, text, checked: false, plain: true };
      mapItems(pageId, (items) => {
        const at = after ? items.findIndex((i) => i.id === after) + 1 : items.length;
        const i = at > 0 ? at : items.length;
        return [...items.slice(0, i), temp, ...items.slice(i)];
      });
      store.setError(null);
      store.setFlash(`+ ${short(text)} · saving…`);
      const res = await store.write(() => addTodo(pageId, text, after));
      if (!res.ok) {
        mapItems(pageId, (items) => items.filter((i) => i.id !== tempId));
        store.setFlash(null);
        store.setError(`Not added: ${res.error}`);
        return null;
      }
      const created = res.value;
      mapItems(pageId, (items) => items.map((i) => (i.id === tempId ? created : i)));
      store.setFlash(`+ ${short(text)} · u undo`);
      store.pushUndoAction(() => remove(pageId, created.id, false));
      return created.id;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store],
  );

  /** Delete an item (Notion trash). Undo puts it back in the same place. */
  const remove = useCallback(
    async (pageId: string, id: string, record = true): Promise<void> => {
      const items = listsRef.current[pageId]?.items ?? [];
      const index = items.findIndex((i) => i.id === id);
      const item = items[index];
      if (!item || isPendingItem(id)) return;
      mapItems(pageId, (list) => list.filter((i) => i.id !== id));
      store.setError(null);
      store.setFlash(`✕ ${short(item.text)}${record ? " deleted · u undo" : " · undone"}`);
      const res = await store.write(() => trashTodo(id, true));
      if (!res.ok) {
        mapItems(pageId, (list) => insertAt(list, item, index));
        store.setFlash(null);
        store.setError(`Not deleted: ${res.error}`);
        return;
      }
      if (record) store.pushUndoAction(() => restore(pageId, item, index));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store],
  );

  const restore = useCallback(
    async (pageId: string, item: TodoItem, index: number): Promise<void> => {
      mapItems(pageId, (list) => insertAt(list, item, index));
      store.setError(null);
      store.setFlash(`restored ${short(item.text)}`);
      const res = await store.write(() => trashTodo(item.id, false));
      if (!res.ok) {
        mapItems(pageId, (list) => list.filter((i) => i.id !== item.id));
        store.setFlash(null);
        store.setError(`Couldn't restore "${short(item.text)}": ${res.error}. It is still in Notion's trash.`);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store],
  );

  return { lists, load, toggle, edit, add, remove };
}

function insertAt(list: TodoItem[], item: TodoItem, index: number): TodoItem[] {
  if (list.some((i) => i.id === item.id)) return list;
  const i = Math.max(0, Math.min(index, list.length));
  return [...list.slice(0, i), item, ...list.slice(i)];
}
