import { getClient, withNotion } from "./client.js";
import { sanitizeText } from "../config.js";

/** One checklist item: a top-level to-do block in a task's page body. */
export interface TodoItem {
  id: string;
  text: string;
  checked: boolean;
  /**
   * True when the text is plain (no links, mentions, bold…). Only plain items
   * can be edited from nt: rewriting the text would drop that formatting.
   */
  plain: boolean;
}

/** Notion's limit for one piece of rich text. */
export const TODO_MAX_LEN = 2000;
// Safety cap: a task page with more than this many blocks is not a checklist.
const MAX_PAGES = 10; // × 100 blocks

const DEFAULT_ANNOTATIONS = {
  bold: false,
  italic: false,
  strikethrough: false,
  underline: false,
  code: false,
  color: "default",
};

/** Map a raw block to a TodoItem; null for anything that isn't a live to-do. */
export function mapTodo(block: any): TodoItem | null {
  if (!block || block.type !== "to_do" || block.in_trash || block.archived) return null;
  const rich: any[] = block.to_do?.rich_text ?? [];
  const text = rich.map((r) => r?.plain_text ?? "").join("");
  const plain = rich.every(
    (r) =>
      r?.type === "text" &&
      !r.text?.link &&
      Object.entries(DEFAULT_ANNOTATIONS).every(([k, v]) => (r.annotations?.[k] ?? v) === v),
  );
  return {
    id: block.id,
    // one line in the terminal: no control characters, no line breaks
    text: sanitizeText(text).replace(/[\r\n\t]+/g, " "),
    checked: Boolean(block.to_do?.checked),
    plain,
  };
}

/** The to-do items at the top level of a page, in page order. */
export async function listTodos(pageId: string): Promise<TodoItem[]> {
  const client = getClient();
  const items: TodoItem[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res: any = await withNotion(
      () => client.blocks.children.list({ block_id: pageId, start_cursor: cursor, page_size: 100 }),
      "read checklist",
    );
    for (const b of res.results ?? []) {
      const item = mapTodo(b);
      if (item) items.push(item);
    }
    if (!res.has_more || !res.next_cursor) break;
    cursor = res.next_cursor;
  }
  return items;
}

/** Current state of one to-do (for the "changed on the web meanwhile?" check). */
export async function getTodo(blockId: string): Promise<TodoItem | null> {
  const client = getClient();
  const b = await withNotion(() => client.blocks.retrieve({ block_id: blockId }), "read checklist item");
  return mapTodo(b);
}

const richText = (text: string) => [{ type: "text" as const, text: { content: text } }];

export async function setTodoChecked(blockId: string, checked: boolean): Promise<void> {
  const client = getClient();
  await withNotion(() => client.blocks.update({ block_id: blockId, to_do: { checked } } as any), "tick item");
}

export async function setTodoText(blockId: string, text: string): Promise<void> {
  const client = getClient();
  await withNotion(
    () => client.blocks.update({ block_id: blockId, to_do: { rich_text: richText(text) } } as any),
    "edit item",
  );
}

/**
 * Add an unchecked to-do to the page, right after `afterId` when given
 * (else at the end of the page). Not retried on timeouts: a retry could
 * add the item twice.
 */
export async function addTodo(pageId: string, text: string, afterId?: string): Promise<TodoItem> {
  const client = getClient();
  const res: any = await withNotion(
    () =>
      client.blocks.children.append({
        block_id: pageId,
        children: [{ type: "to_do", to_do: { rich_text: richText(text), checked: false } }],
        ...(afterId ? { after: afterId } : {}),
      } as any),
    "add item",
    { idempotent: false },
  );
  const created = (res.results ?? []).map(mapTodo).find((x: TodoItem | null) => x && x.text === text) ?? null;
  if (!created) throw new Error("Notion didn't return the new item. Press r in the task to reload it.");
  return created;
}

/** Move a to-do to Notion's trash, or back out (undo). */
export async function trashTodo(blockId: string, inTrash: boolean): Promise<void> {
  const client = getClient();
  await withNotion(
    () => client.blocks.update({ block_id: blockId, in_trash: inTrash } as any),
    inTrash ? "delete item" : "restore item",
  );
}
