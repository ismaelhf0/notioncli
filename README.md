# nt — Notion Tasks Tracker CLI

A fast, retro terminal front door to a Notion **Tasks Tracker** database.
Notion stays the single source of truth; `nt` just lets you see and change
tasks without leaving the terminal.

Schema-driven: it reads your database schema at startup, so new clients,
statuses, options — even brand-new columns — show up automatically. New
columns become new filter flags (`--your-column`) on the next run.

Two ways to use it: scriptable subcommands, and a full-screen interactive UI
(`nt` with no arguments).

## Setup

### 1. Create a Notion integration
1. Go to <https://www.notion.so/my-integrations> → **New integration**.
2. Pick the workspace, give it a name (e.g. `nt`). Type: **Internal**.
3. Copy the **Internal Integration Secret** (starts with `secret_` / `ntn_`).

### 2. Connect the integration to your database
Open the Tasks Tracker database in Notion → **•••** (top-right) →
**Connections** → add your integration. Without this you'll get a 404.

### 3. Enter the token
Run `nt` (or `nt login` any time later). If no credentials are found, a setup
screen asks for the token and the database link, checks them with Notion, and
saves them. The token goes into your desktop keyring (GNOME Keyring / KWallet via
`secret-tool`); without one it falls back to `~/.config/nt/credentials.json`
(owner-only, mode 600). Tokens saved in plain text by older versions are moved
into the keyring automatically. `nt logout` removes the token and all cached
task data. Set `NT_NO_KEYRING=1` to keep the token in the file. You can
paste the database URL; `nt` finds its data source id for you.

Or use environment variables instead (they take priority over the saved file):
```bash
export NOTION_TOKEN=secret_xxxxxxxx
# the data source id of your Tasks Tracker database (required):
export NOTION_DATA_SOURCE_ID=your_data_source_id
```
Find the data source id by opening the database as a full page in Notion and
copying it from the URL.
Put those in your `~/.zshrc` to persist them. See `.env.example`.

> Uses the Notion API version `2025-09-03` (data sources).

## Install
```bash
npm install
npm run install:local   # builds and installs a copy as ~/.local/bin/nt
```
Then `nt --help`. Run `npm run install:local` again to update. The installed
copy doesn't depend on the source folder (switching branches or a broken
build won't break `nt`) nor on the Node version manager's global folder.
`~/.local/bin` must be on your PATH.

During development, `npm link` runs `nt` straight from the source folder and
`npm run dev` rebuilds on save.

## Usage

```bash
nt ls                      # open tasks (excludes Done/completed), by due date
nt ls -c acme              # filter by client (prefix match: -c ac works)
nt ls -s wait              # status "waiting for validation"
nt ls -p hi                # priority High
nt ls -q login             # search name + description
nt ls --today              # due today or overdue
nt ls -a                   # include done tasks
nt ls --json               # machine-readable
nt ls --cols name,status,due,Effort\ level   # choose columns

nt show 3                  # details for task #3 from the last `nt ls`
nt show <page-id>          # or a raw Notion page id
nt show 3 --json

nt add "Fix the login bug" -c acme -p high -t "Bug,Client Work" -d tomorrow --desc "it 500s"
nt add "Ship v2" --set "Effort level=Large" --set "Due date=+3d"

nt start 2                 # -> In progress
nt done 2                  # -> Done
nt status 2 wait           # -> waiting for validation (prefix match)

nt refresh                 # re-pull schema after adding columns/options in Notion
```

### Interactive UI
Run `nt` with no arguments for a full-screen view:

```
▓▓ nt · notion tasks   client:everyone · 36 open
#   TASK                     STATUS        PRIO   CLIENT   DUE
› 1 Fix the login bug        In progress   High   acme     2026-10-20
  2 Ship v2                  To Do         Medium globex   2026-10-24
...
? help · enter open · d done · s start · u undo · a add · / search · c client · b board · r reload · q quit
```

Press `?` any time for the key reference.

| Key | Action |
|---|---|
| `↑`/`↓` (or `k`/`j`) | move selection |
| `enter` | open the task: every field shown, ↑↓ to pick one, `enter`/`e` to edit it (empty value clears it) |
| `←`/`→` then `enter` | quick-pick Status / Priority / client right in the list; `esc` deselects |
| `d` / `s` | mark Done / In progress |
| `u` | **undo** the last change (status, field edit, board move, trash) |
| `x` | move the task to Notion's trash (asks first; `u` brings it back) |
| `t` | only tasks due today or overdue |
| `v` | sort: due → priority → recently edited → name |
| `c` | filter by client (picker with open-task counts) |
| `/` | search as you type; `enter` keeps it, `esc` clears it |
| `a` | add a task: one field per writable column in your database, client pre-filled from the filter; `ctrl+s` saves |
| `o` | open the task in Notion |
| `r` | reload from Notion |
| `b` | kanban board |
| `1` `2` `3` `4` / `tab` | switch view: dashboard · list · board · calendar |
| `,` | settings (also `nt settings`) |
| `?` | help |
| `q` | quit |

The list refreshes from Notion every 60 seconds (set `NT_REFRESH=<seconds>`,
`0` turns it off), so edits made elsewhere show up on their own. Before saving a
change, nt checks Notion still has the value you were looking at; if someone
changed that field meanwhile, nothing is overwritten and your view updates.

The light at the top right always says whether nt can reach Notion:
green **● online** (with the time of the last answer), yellow **● connecting…**
or **● no answer**, red **● offline**. nt checks every 30 seconds (every 10
while offline) with a tiny request, so it notices when the connection drops
and when it comes back.

Offline? nt shows the last list it loaded, marked read-only, and `nt ls` does
the same.

The table adapts to the terminal width: on narrow terminals Priority, then
Client, then Due are dropped so rows never wrap.

#### Kanban board (`b`)
A column-per-status board. Columns follow your Status options (so new statuses
appear automatically). More columns than fit the terminal scroll horizontally.

| Key | Action |
|---|---|
| `←`/`→` | move between columns (scrolls when you hit the edge) |
| `↑`/`↓` | move between cards in a column |
| `Shift`+`←`/`→` | **move the selected card** to the previous/next status (optimistic, persists to Notion) |
| `<` / `>` | same as Shift+arrows (fallback for terminals that eat Shift+arrow) |
| `enter` | card details · `u` undo · `b` back to list · `c` client · `a` add · `q` quit |

The board respects the active client filter and search. Done columns show the
most recently finished tasks first.

Changes are **optimistic**: the list updates instantly; if Notion rejects the
call, only that field is put back and an error line explains why. `u` undoes. Piping `nt` to a non-TTY falls
back to the plain `nt ls` list.

#### Calendar (`4`)
A month grid with every dated task on its day (ranges on every day they
cover; `!` overdue, `✓` done, `↔` range). `←→ ↑↓` day/week, `[ ]` month,
`t` today. `enter` lists the day's tasks: `enter` opens one, `<` `>` move it a
day earlier/later (time and end date kept, `u` undoes), `d` `s` `x` `o` as in
the list. `a` adds a task already due on the selected day. Wide terminals
show the day beside the month.

#### Dashboard (`1`)
Big clock, date and week, sync status, tiles (overdue, due today, next 7
days, open, done today / 7 days, no date, done total), a FOCUS list
(overdue → next 7 days; `↑↓ enter` opens, `d s x o` act on it), status bars,
open tasks by every select property (Priority, client, …), a 14-day "done"
sparkline (counted by last edit) and recently finished tasks. Panels are
packed to the window, so nothing overflows at any size.

Client filter and search apply to every view.

#### Checklists (task view)
The task view (`enter` on a task) shows the page's checklist, Notion's to-do
blocks, with progress (`2/4 ▰▰▰▰▰▱▱▱▱▱`). It sits beside the fields on wide
terminals and below them on narrow ones. `↓` past the last field moves into it:
`space`/`enter` ticks, `e` edits, `x` deletes, `a` adds an item below (`enter`
saves and starts the next, `esc` stops), `r` reloads, `u` undoes any of these.
Before saving, nt checks the item wasn't changed on the web meanwhile. Items
with formatting or links are shown but edited in Notion (`o`), so nothing is
lost. Only top-level to-dos are shown; nested items stay in Notion.

#### Settings (`,` or `nt settings`)
Changes apply right away and are saved to `~/.config/nt/settings.json`
(owner-only):

- **Look & feel**: theme (green / amber / blue / color), boot animation,
  blinking cursor, flicker, afterglow.
- **List**: default sort, start with the Today filter, default client, show the
  Done column on the board.
- **Views**: which view nt opens on, week starts Monday/Sunday, 24/12-hour clock.
- **Sync & safety**: auto-refresh (off / 30s / 1 min / 5 min), ask before
  marking Done, ask before trash.
- **Account**: which database you're connected to (enter to switch database or
  token), where the token is stored (enter moves it between the keyring and
  the owner-only file), log out.

`NT_THEME`, `NT_FX` and `NT_REFRESH` still override the saved settings; the
screen marks those rows "set by …". `nt settings` piped prints the settings as JSON.

#### Retro CRT theme
The UI runs full-screen with a phosphor look. It sets the terminal's own
foreground/background (via OSC escapes) on launch and restores them on quit.
Choose a palette with `NT_THEME`:

| `NT_THEME` | Look |
|---|---|
| `green` (default) | green-on-black phosphor (VT100/Apple II) |
| `amber` | amber-on-black phosphor (P3) |
| `blue` | white/cyan on blue (Norton Commander / DOS) |
| `color` | keep semantic colors (red overdue, blue in-progress…) on black |

```bash
NT_THEME=amber nt
```
Monochrome themes (green/amber) show emphasis with bold/dim/inverse instead of
hue, so overdue and High-priority items read as bright, done items as dim.

#### Animations (NT_FX)
Pure-ANSI retro motion effects — they're just bytes, so they **work over SSH
and in any terminal** (unlike GPU shader effects, which only exist if your
*local* terminal is something like cool-retro-term):

- **boot** — CRT power-on on launch: scanline sweep + typed boot log, then the
  list. Skippable with any key.
- **afterglow** — a changed row (done/start/inline edit/add) flashes bright for
  a moment, like phosphor burn-in.
- **blink** — blinking cursor on the selected row.
- **flicker** — occasional subtle whole-list brightness dip.

All on by default. Control with `NT_FX`:
```bash
NT_FX=off nt                 # no animations (fast; good for slow links)
NT_FX=boot,afterglow nt      # only these
```
Animations auto-disable when output isn't an interactive terminal.

> Want real glow/scanlines/curvature too? Run `nt` inside
> [cool-retro-term](https://github.com/Swordfish90/cool-retro-term) — its
> shaders sit *under* our output and stack with the green theme. That layer is
> local to wherever you're sitting, so it won't follow you over SSH; the
> `NT_FX` effects above will.

### How numbers work
`nt ls` prints a numbered list and caches the id→number map in
`~/.config/nt/last.json`. `show`/`start`/`done`/`status` accept those numbers
or a raw page id. Re-run `nt ls` if the list is stale.

### Dynamic flags
Every filterable property becomes a flag, named from the property
(`Task type` → `--task-type`, `Due date` → `--due-date`). Common ones also get
short aliases: `-c` client, `-s` status, `-p` priority, `-t` task type,
`-d` due date. Add a `Sprint` select in Notion, run `nt refresh`, and
`nt ls --sprint foo` just works.

Option values are case-insensitive with prefix/substring matching; a bad value
prints the list of valid options. Formula / rollup / relation columns are
read-only: shown in `nt show` and `--json`, but not filterable or settable.

### Colors
Red = overdue / High priority. Yellow = due today / Medium. Blue = In progress.
Green = done. Colors turn off automatically when output isn't a TTY (pipes,
redirects) or when `NO_COLOR` is set.

## Config & env
| Var | Meaning |
|---|---|
| `NOTION_TOKEN` | Integration secret (required) |
| `NOTION_DATA_SOURCE_ID` | Data source id of your Tasks Tracker (required) |
| `NO_COLOR` | Disable color |
| `XDG_CONFIG_HOME` | Overrides where `~/.config/nt` lives |

Cache lives in `~/.config/nt/` (`schema.json`, `last.json`). Schema is
re-pulled automatically after 10 minutes, or on demand with `nt refresh`.

## Develop
```bash
npm test          # vitest (mappers, filters, dates, option matching)
npm run typecheck
npm run build
```

## Project layout
```
src/
  cli.ts            commander entry, builds dynamic flags from the schema
  config.ts         paths, env, defaults
  notion/           client (auth, backoff, errors), schema, queries, mappers
  lib/              dates, options, coerce, filters, display, numcache, schemaFlags
  commands/         ls, show, add, mutate (start/done/status), refresh, render
  ui/               App, TaskList, TaskDetail, AddForm, TextInput, useTasks, theme
```
