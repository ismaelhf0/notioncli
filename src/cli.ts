import { Command, Option } from "commander";
import { getCachedSchemaSync } from "./notion/schema.js";
import { buildFlagDefs, flagSpec, FlagDef } from "./lib/schemaFlags.js";
import { PropType } from "./notion/types.js";
import { NtError } from "./notion/client.js";
import { OptionMatchError } from "./lib/options.js";
import { errline } from "./commands/render.js";

import { cmdLs } from "./commands/ls.js";
import { cmdShow } from "./commands/show.js";
import { cmdAdd } from "./commands/add.js";
import { cmdStart, cmdDone, cmdStatus } from "./commands/mutate.js";
import { cmdRefresh } from "./commands/refresh.js";
import { cmdTrash } from "./commands/trash.js";
import { migrateTokenToKeyring } from "./config.js";

// When no schema cache exists yet, offer the documented known flags so the
// very first run still filters. After the first fetch, flags come from schema.
const FALLBACK_DEFS: FlagDef[] = [
  { propName: "client", long: "client", short: "c", type: "select" as PropType },
  { propName: "Status", long: "status", short: "s", type: "status" as PropType },
  { propName: "Priority", long: "priority", short: "p", type: "select" as PropType },
  { propName: "Task type", long: "task-type", short: "t", type: "multi_select" as PropType },
  { propName: "Due date", long: "due-date", short: "d", type: "date" as PropType },
];

function dynamicFilterDefs(): FlagDef[] {
  const cached = getCachedSchemaSync();
  return cached ? buildFlagDefs(cached) : FALLBACK_DEFS;
}

async function run(fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof NtError || err instanceof OptionMatchError) {
      console.error(errline(err.message));
    } else if (err instanceof Error) {
      console.error(errline(err.message));
    } else {
      console.error(errline(String(err)));
    }
    process.exitCode = 1;
  }
}

function main(): void {
  // Older versions kept the token in a plain file: move it to the keyring.
  try {
    if (migrateTokenToKeyring()) console.error("nt: moved your Notion token into the system keyring.");
  } catch {
    /* keep using the file */
  }
  const program = new Command();
  program
    .name("nt")
    .description("nt — a fast retro CLI for your Notion Tasks Tracker")
    .version("0.1.0");

  const defs = dynamicFilterDefs();

  // nt ls
  const ls = program
    .command("ls")
    .description("list open tasks (excludes done), sorted by due date")
    .option("-q, --search <text>", "substring search over task name + description")
    .option("--today", "due today or overdue")
    .option("-a, --all", "include done tasks")
    .option("--json", "output JSON")
    .option("--cols <list>", "comma-separated columns (name,status,priority,client,due,<prop>)");
  for (const def of defs) {
    ls.addOption(new Option(flagSpec(def), `filter by ${def.propName}`));
  }
  ls.action((opts) => run(() => cmdLs(opts)));

  // nt show <#|id>
  program
    .command("show <ref>")
    .description("show full details for a task (number from last ls, or page id)")
    .option("--json", "output JSON")
    .action((ref, opts) => run(() => cmdShow(ref, opts)));

  // nt add "name"
  program
    .command("add <name>")
    .description("add a task")
    .option("-c, --client <value>")
    .option("-p, --priority <value>")
    .option("-s, --status <value>")
    .option("-t, --type <value>", "task type (multi: comma-separated)")
    .option("-d, --due <value>", "YYYY-MM-DD | today | tomorrow | +Nd")
    .option("--desc <value>", "description")
    .option("--set <pair...>", 'set any property: --set "Prop=value" (repeatable)')
    .action((name, opts) => run(() => cmdAdd(name, opts)));

  // nt start / done / status
  program
    .command("start <ref>")
    .description("set status to In progress")
    .action((ref) => run(() => cmdStart(ref)));
  program
    .command("done <ref>")
    .description("set status to Done")
    .action((ref) => run(() => cmdDone(ref)));
  program
    .command("status <ref> <status>")
    .description("set status (case-insensitive, prefix match)")
    .action((ref, status) => run(() => cmdStatus(ref, status)));

  // nt refresh
  program
    .command("refresh")
    .description("re-pull the database schema (new columns / options)")
    .action(() => run(() => cmdRefresh()));

  // nt login — (re)enter the Notion token and database
  program
    .command("login")
    .description("enter your Notion token and database (saved to ~/.config/nt/credentials.json)")
    .action(() =>
      run(async () => {
        const { startUI } = await import("./ui/index.js");
        await startUI({ forceSetup: true });
      }),
    );

  // nt trash <ref>
  program
    .command("trash <ref>")
    .description("move a task to Notion's trash (restorable in Notion for 30 days)")
    .option("-y, --yes", "don't ask for confirmation")
    .action((ref, opts) => run(() => cmdTrash(ref, opts)));

  // nt settings — the settings screen (prints them when not a terminal)
  program
    .command("settings")
    .description("change theme, list defaults, sync and account settings")
    .action(() =>
      run(async () => {
        if (!process.stdout.isTTY) {
          const { loadSettings } = await import("./settings.js");
          process.stdout.write(JSON.stringify(loadSettings(), null, 2) + "\n");
          return;
        }
        const { startUI } = await import("./ui/index.js");
        await startUI({ settings: true });
      }),
    );

  // nt logout — forget the saved token and database
  program
    .command("logout")
    .description("delete the saved Notion token and database")
    .action(() =>
      run(async () => {
        const { deleteCredentials, credentialsPath } = await import("./config.js");
        const removed = deleteCredentials();
        console.log(
          removed
            ? `Logged out: removed ${credentialsPath()}, the keyring entry and cached task data.`
            : "No saved credentials.",
        );
        if (process.env.NOTION_TOKEN || process.env.NOTION_DATA_SOURCE_ID) {
          console.log("Note: NOTION_TOKEN / NOTION_DATA_SOURCE_ID are still set in your environment.");
        }
      }),
    );

  // nt with no args -> interactive Ink UI (plain list when not a TTY)
  program.action(() =>
    run(async () => {
      const { startUI } = await import("./ui/index.js");
      await startUI();
    }),
  );

  program.parseAsync(process.argv);
}

main();
