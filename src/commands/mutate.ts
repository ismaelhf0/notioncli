import { loadSchema, resolveStatusName, statusPayload } from "./context.js";
import { updateTask } from "../notion/queries.js";
import { resolveRef } from "../lib/numcache.js";
import { info } from "./render.js";

async function setStatus(ref: string, statusInput: string): Promise<void> {
  const schema = await loadSchema();
  const id = resolveRef(ref);
  const name = resolveStatusName(schema, statusInput);
  const task = await updateTask(id, statusPayload(schema, name), schema);
  console.log(info(`"${task.title}" → ${name}`));
}

export async function cmdStart(ref: string): Promise<void> {
  await setStatus(ref, "In progress");
}

export async function cmdDone(ref: string): Promise<void> {
  await setStatus(ref, "Done");
}

export async function cmdStatus(ref: string, status: string): Promise<void> {
  await setStatus(ref, status);
}
