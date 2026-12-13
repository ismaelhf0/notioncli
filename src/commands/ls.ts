import { loadSchema } from "./context.js";
import { queryAllTasks } from "../notion/queries.js";
import { applyFilters, sortByDue, FilterSpec } from "../lib/filters.js";
import { buildFlagDefs, collectPropFilters } from "../lib/schemaFlags.js";
import { saveLastList } from "../lib/numcache.js";
import { banner, renderTaskTable } from "./render.js";
import { propValueToString } from "../lib/display.js";
import { readTasksCache, saveTasksCache } from "../lib/taskcache.js";
import { isOffline } from "../notion/client.js";
import { Task } from "../notion/types.js";

export interface LsOpts {
  search?: string;
  today?: boolean;
  all?: boolean;
  json?: boolean;
  cols?: string;
  [key: string]: unknown; // dynamic per-prop flags
}

export async function cmdLs(opts: LsOpts): Promise<void> {
  const schema = await loadSchema();
  const defs = buildFlagDefs(schema);
  const propFilters = collectPropFilters(defs, opts);

  const spec: FilterSpec = {
    props: propFilters,
    search: opts.search,
    today: Boolean(opts.today),
    all: Boolean(opts.all),
  };

  let all: Task[];
  try {
    all = await queryAllTasks(schema);
    saveTasksCache(all);
  } catch (err) {
    const cache = isOffline(err) ? readTasksCache() : null;
    if (!cache) throw err;
    all = cache.tasks;
    const at = new Date(cache.savedAt).toLocaleString();
    console.error(`nt: offline, showing the list saved ${at}.`);
  }
  const filtered = sortByDue(applyFilters(all, schema, spec), schema);

  // cache numbering for subsequent commands
  await saveLastList(filtered.map((t, i) => ({ num: i + 1, id: t.id, title: t.title })));

  if (opts.json) {
    const out = filtered.map((t) => ({
      id: t.id,
      url: t.url,
      title: t.title,
      status: t.status,
      properties: Object.fromEntries(
        schema.props.map((p) => [p.name, propValueToString(t.values[p.name])]),
      ),
    }));
    process.stdout.write(JSON.stringify(out, null, 2) + "\n");
    return;
  }

  const sub = describeFilters(spec);
  console.log(banner(sub));
  console.log("");
  if (filtered.length === 0) {
    console.log("  (no tasks match)  ·  try `nt ls -a` for everything");
    return;
  }
  console.log(renderTaskTable(filtered, schema, splitCols(opts.cols)));
  console.log("");
  console.log(`  ${filtered.length} task${filtered.length === 1 ? "" : "s"}`);
}

function splitCols(cols?: string): string[] | undefined {
  if (!cols) return undefined;
  return cols.split(",").map((s) => s.trim()).filter(Boolean);
}

function describeFilters(spec: FilterSpec): string {
  const parts: string[] = [];
  if (spec.all) parts.push("all");
  else parts.push("open");
  if (spec.today) parts.push("due≤today");
  for (const [k, v] of Object.entries(spec.props)) parts.push(`${k}=${v}`);
  if (spec.search) parts.push(`"${spec.search}"`);
  return parts.join(" · ");
}
