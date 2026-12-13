import readline from "node:readline/promises";
import { resolveRef } from "../lib/numcache.js";
import { getTask, trashTask } from "../notion/queries.js";
import { loadSchema } from "./context.js";
import { NtError } from "../notion/client.js";
import { info } from "./render.js";

export async function cmdTrash(ref: string, opts: { yes?: boolean }): Promise<void> {
  const schema = await loadSchema();
  const id = resolveRef(ref);
  const task = await getTask(id, schema);
  if (!opts.yes) {
    if (!process.stdin.isTTY) throw new NtError("Refusing to trash without confirmation: add --yes.");
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`Move "${task.title}" to Notion trash? [y/N] `);
    rl.close();
    if (!/^y(es)?$/i.test(answer.trim())) {
      console.log("Cancelled.");
      return;
    }
  }
  await trashTask(id, true);
  console.log(info(`"${task.title}" moved to Notion trash (restore it from Notion's Trash within 30 days).`));
}
