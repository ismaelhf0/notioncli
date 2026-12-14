import { getClient, withNotion } from "./client.js";
import { mapPage } from "./mappers.js";
import { Schema, Task } from "./types.js";
import { getDataSourceId } from "../config.js";

/**
 * Smallest request Notion offers (who am I). Used only to check that Notion
 * is reachable; the answer is ignored.
 */
export async function pingNotion(): Promise<void> {
  await withNotion(() => getClient().users.me({}), "ping");
}

/** Fetch all pages in the data source (paginated), mapped to Tasks. */
export async function queryAllTasks(schema: Schema): Promise<Task[]> {
  const client = getClient();
  const dataSourceId = getDataSourceId();
  const tasks: Task[] = [];
  let cursor: string | undefined;

  do {
    const res: any = await withNotion(
      () =>
        client.dataSources.query({
          data_source_id: dataSourceId,
          start_cursor: cursor,
          page_size: 100,
        }),
      "query data source",
    );
    for (const page of res.results) {
      if (page.object === "page") tasks.push(mapPage(page, schema));
    }
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);

  return tasks;
}

export async function getTask(pageId: string, schema: Schema): Promise<Task> {
  const client = getClient();
  const page: any = await withNotion(() => client.pages.retrieve({ page_id: pageId }), "retrieve page");
  return mapPage(page, schema);
}

export async function createTask(
  properties: Record<string, unknown>,
  schema: Schema,
): Promise<Task> {
  const client = getClient();
  const page: any = await withNotion(
    () =>
      client.pages.create({
        parent: { type: "data_source_id", data_source_id: schema.dataSourceId } as any,
        properties: properties as any,
      }),
    "create page",
    { idempotent: false },
  );
  return mapPage(page, schema);
}

/** Move a task to Notion's trash (restorable there for 30 days), or back out. */
export async function trashTask(pageId: string, inTrash: boolean): Promise<void> {
  const client = getClient();
  await withNotion(
    () => client.pages.update({ page_id: pageId, in_trash: inTrash } as any),
    inTrash ? "trash page" : "restore page",
  );
}

export async function updateTask(
  pageId: string,
  properties: Record<string, unknown>,
  schema: Schema,
): Promise<Task> {
  const client = getClient();
  const page: any = await withNotion(
    () => client.pages.update({ page_id: pageId, properties: properties as any }),
    "update page",
  );
  return mapPage(page, schema);
}
