import fs from "node:fs";
import { getDataSourceId, tasksCachePath, writePrivateFile } from "../config.js";
import { Task } from "../notion/types.js";

/**
 * Last successfully loaded tasks, so nt can still show your list (read-only)
 * when Notion can't be reached. Owner-only file, removed by `nt logout`.
 */
interface Cache {
  dataSourceId: string;
  savedAt: number;
  tasks: Task[];
}

export function saveTasksCache(tasks: Task[]): void {
  try {
    const c: Cache = { dataSourceId: getDataSourceId(), savedAt: Date.now(), tasks };
    writePrivateFile(tasksCachePath(), JSON.stringify(c));
  } catch {
    /* a cache write failing must never break the app */
  }
}

export function readTasksCache(): { savedAt: number; tasks: Task[] } | null {
  try {
    const c = JSON.parse(fs.readFileSync(tasksCachePath(), "utf8")) as Cache;
    if (c.dataSourceId !== getDataSourceId() || !Array.isArray(c.tasks)) return null;
    return { savedAt: c.savedAt, tasks: c.tasks };
  } catch {
    return null;
  }
}
