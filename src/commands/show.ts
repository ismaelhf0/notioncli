import { loadSchema } from "./context.js";
import { getTask } from "../notion/queries.js";
import { resolveRef } from "../lib/numcache.js";
import { renderTaskDetail } from "./render.js";
import { propValueToString } from "../lib/display.js";

export async function cmdShow(ref: string, opts: { json?: boolean }): Promise<void> {
  const schema = await loadSchema();
  const id = resolveRef(ref);
  const task = await getTask(id, schema);

  if (opts.json) {
    process.stdout.write(
      JSON.stringify(
        {
          id: task.id,
          url: task.url,
          title: task.title,
          status: task.status,
          properties: Object.fromEntries(
            schema.props.map((p) => [p.name, propValueToString(task.values[p.name])]),
          ),
        },
        null,
        2,
      ) + "\n",
    );
    return;
  }

  console.log("");
  console.log(renderTaskDetail(task, schema));
  console.log("");
}
