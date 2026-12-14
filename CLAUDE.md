# CLAUDE.md — project state & working notes

`nt`: retro CLI + full-screen TUI for a Notion "Tasks Tracker" database.
Node 20, TypeScript, ESM. Notion SDK `@notionhq/client` API `2025-09-03`
(data sources). Build with tsup → `dist/cli.js` (bin `nt`). Tests: vitest.

## Status: Parts 1 & 2 complete + 3 feature rounds done
- **Part 1** (scriptable commands) — done, tested on the real DB.
- **Part 2** (Ink TUI) — done.
- **Mods done:** fullscreen (alt-screen + OSC), dropdown pickers + inline list
  edit, green-phosphor CRT theme, Track-B ANSI animations, kanban board.
- 128 tests pass. `npm run typecheck`, `npm test`, `npm run build` all clean.

## How the user works (important)
- Likes **omarchy / retro CLI** aesthetic. Approves direction before big builds;
  likes a short plan + discussion first on large features.
- Wants **everything in the Tasks Tracker to appear here, and anything added via
  nt to land in Notion** → the whole thing is **schema-driven / dynamic**, do NOT
  hardcode option lists or columns.
- Caveman mode is ON in session (hook-enforced): terse replies, full technical
  substance. Code/commits/security written normally.

## Key decisions
- **Fully dynamic**: filter flags, table columns, dropdowns, board columns all
  derive from the live schema. New Notion column → new `--slug` flag + usable in
  UI after `nt refresh`. Formula/rollup/relation = read-only (shown, not editable).
- **Track B animations**: effects are pure ANSI bytes so they survive SSH / any
  terminal. Real CRT glow/scanlines only come from running inside
  cool-retro-term (local emulator, does NOT follow over SSH). Documented in README.
- **Fullscreen** via alt-screen buffer + OSC 10/11 to set terminal fg/bg
  (`<Box>` has no backgroundColor in this ink v5). Restored on exit.
- **Done = "Done" OR "completed"** everywhere (`DONE_STATUSES`, `isDoneStatus`).

## Config / env
- `NOTION_TOKEN` — required secret. Never log/hardcode/commit it. (A dev token
  was once pasted in chat — treat any such token as compromised and rotate it.)
- `NOTION_DATA_SOURCE_ID` — required (no hardcoded default; scrubbed for public repo).
- Both can instead come from `~/.config/nt/credentials.json` (mode 600), written
  by the setup screen (`ui/Setup.tsx`). Env vars win over the file. `nt` with no
  creds shows setup first; `nt login` re-runs it and exits. Setup accepts a
  database URL/id and resolves it to the first data source.
- `NT_THEME` = green (default) | amber | blue | color.
- `NT_FX` = (unset/on/all) | off/none | comma list of `boot,afterglow,blink,flicker`.
- Cache in `~/.config/nt/`: `schema.json` (10min TTL), `last.json` (ls numbering).

## Architecture
```
src/
  cli.ts             commander entry; builds dynamic flags from cached schema
  config.ts          paths, env, defaults, DONE_STATUSES, NOTION_VERSION
  notion/
    client.ts        SDK init, token guard, 429/5xx backoff, friendly errors (NtError)
    schema.ts        fetch+cache schema, parseSchema, getCachedSchemaSync
    queries.ts       dataSources.query (paginated), get/create/updateTask
    mappers.ts       Notion page -> Task (PropValue union), isDoneStatus
    types.ts         PropType/PropSchema/Schema/Task/PropValue
  lib/
    dates.ts         parseDueDate (YYYY-MM-DD|today|tomorrow|+Nd), overdue/today
    options.ts       matchOption (case-insens prefix/substring), slugifyProp
    coerce.ts        value -> Notion property payload (see GOTCHA below)
    filters.ts       applyFilters, sortByDue, dueDateProp
    display.ts       propValueToString (shared by filters + render)
    numcache.ts      resolveRef (# from last ls, or raw page id)
    schemaFlags.ts   schema -> commander flags, collectPropFilters
  commands/
    ls/show/add/mutate(start,done,status)/refresh.ts, context.ts, render.ts (chalk)
  ui/
    index.ts         startUI: non-TTY->cmdLs; else alt-screen + playBoot + render
    App.tsx          modes: list|detail|add|search|board; all keybindings
    TaskList.tsx     list table + inline-edit column highlight + fx
    Board.tsx        kanban: buildColumns, horizontal scroll, COL_W
    TaskDetail.tsx   detail panel
    AddForm.tsx      add form (text fields + Dropdown for option props)
    Dropdown.tsx / OptionList.tsx   collapsible picker / pop-up list (multi via space)
    TextInput.tsx    minimal controlled input
    useTasks.ts      load + optimistic mutateStatus/mutateProp + rollback + glow
    theme.ts         MODE/palette, Style bundles (base/muted/accent, *Style fns), OSC hex
    fx.ts            NT_FX gate + playBoot() CRT boot animation
```

## Commands (CLI)
`nt ls` (filters: `-c -s -p -t -d` + any `--slug`, `-q`, `--today`, `-a`, `--json`,
`--cols`), `nt show <#|id>`, `nt add "name" [-c -p -s -t -d --desc --set "Prop=val"]`,
`nt start/done/status <#>`, `nt trash <#> [--yes]`, `nt refresh`, `nt login`,
`nt logout`. `nt` no-args → TUI.

## TUI keys
`?` help everywhere. List: ↑↓ move · enter task view · ←→+enter inline pick
(Status/Priority/client) · d done · s start · u undo · x trash · t today · v sort ·
c client picker · / search (esc clears) · a add · b board · o open · r reload · q.
Task view (`TaskDetail`, owns its keys): ↑↓ field · enter/e edit (option → picker,
else TextInput; empty clears) · esc back.
Board: ←→ column · ↑↓ card · Shift+←→ or `<`/`>` move card · enter task view · b list.
Only the `›` arrow blinks (user asked: not the whole title).

## Phase 2 UX (2026-12-13)
- **Flicker fix**: full-screen roots use `height={rows - 1}`. If Ink output is
  ≥ terminal rows it clears the whole terminal every frame (ink.js `outputHeight
  >= rows`). Don't set height back to `rows`.
- `lib/values.ts`: buildPayload (empty → clear), localFromPayload, restorePayload
  (undo for every writable type), editText. `chunkText` (2000-char Notion limit)
  lives in coerce.ts (values imports coerce, not the reverse).
- `listLayout(width)` in TaskList: drops PRIO → CLIENT → DUE as width shrinks.
- AddForm is schema-driven (`formFields`): every writable prop, client pre-filled.
- OptionList: `maxVisible` scroll + `hint` (client picker counts).
- No-filter label is `ALL_CLIENTS` ("· every client ·"), NOT "all": the user's
  workspace has a real client option named "all".
- Help is two columns so it fits 24 rows (Ink squashes overflowing boxes and lines overlap).
- Titles trimmed; date-times shown local `YYYY-MM-DD HH:mm`.

## Calendar + Dashboard views (2026-12-14)
- Views: dashboard/list/board/calendar (`VIEW_ORDER`), keys 1-4 + tab/shift+tab
  (`globalKey` in App handles keys shared by every view; views call
  `onOtherKey`). `lastView` = where task view / add / search return to;
  `screen` decides content (detail wins over view). Search overlays any view.
- Pure maths in `lib/calendar.ts` (monthGrid, shiftMonth, isoWeek, tasksByDay
  with MAX_SPAN clip, localDay: date-times → local day, dashboardStats,
  sparkline/bar). Tested in calendar.test.ts.
- `ui/Calendar.tsx`: state lifted to App (`CalendarState`, selection by task id).
  `< >` → `store.shiftDate` (keeps time/end, undoable). Wide ≥100 cols: day panel
  beside grid; narrow: panel replaces grid while in a day.
- `ui/Dashboard.tsx`: `useNow(1000)` clock (aligned to the second); panels
  declare their height and `Column` packs them, so it never overflows.
  "done per day" uses lastEditedTime of done tasks (labelled as such).
- Header = segments with priorities (`fitSegments`): tabs shrink to numbers
  before client/search/sort/offline get dropped. Each segment in a
  non-shrinking Box (Ink squeezes sibling Texts otherwise).
- Help is paged (`helpPages`) to the terminal height.
- Measured: dashboard ticking = 0 full clears (only the initial one).

## Checklists in the task view (2026-12-14, issue #2)
- `notion/blocks.ts`: top-level `to_do` blocks only (`listTodos`, ≤10×100 blocks),
  `mapTodo` sanitizes + flags `plain` (no links/annotations) — only plain items
  are editable (rewriting rich_text would drop formatting). Add uses `after`
  (deprecated in newer API versions in favour of `position`, fine on 2025-09-03)
  and `idempotent: false`. Delete/restore = `blocks.update in_trash`.
- `ui/useChecklist.ts` (in App, per page id so undo works after leaving the
  task): optimistic, `store.write` (shared queue + offline refusal + light),
  re-reads the block first (conflict → show Notion's version), undo via
  useTasks `{kind:"custom", run}` entries. Pending adds have `pending-N` ids.
- TaskDetail: one cursor over fields then items; side-by-side ≥100 cols, else
  stacked and the fields fold to one line while the cursor is in the list.
- `TextInput` builds on a ref of the latest value: fast typing / paste used to
  lose characters (state closure was stale between keys).

## Bottom message line = toast (2026-12-14)
- User LOVES the "✓ … · u undo" line after actions: every new action should report
  what it did there. It must behave like a toast: auto-clears after
  `NOTICE_MS` (info 4s, with "u undo" 6s, errors 10s), dims in its last second,
  Esc dismisses (list: Esc clears inline column → search → message), a new
  message restarts the timer. Logic in useTasks (effect on flash/error,
  `dismissNotice`, `noticeUntil`); fade tick in App only while a message shows.
- Tests shorten NOTICE_MS by mutating the exported object.

## Settings (2026-12-13)
- `src/settings.ts`: settings.json (writePrivateFile), `sanitizeSettings` drops
  bad values, refresh clamped ≥15s. Env NT_THEME/NT_FX/NT_REFRESH override
  (`effectiveTheme`, `effectOn`, `effectiveRefreshMs`); the screen shows the
  effective value + "set by …" and locks the row.
- `ui/SettingsScreen.tsx` (`,` key / `nt settings`): rows scroll (`maxLines`) so it
  fits 24 rows. Account actions: re-login (Root shows Setup, App remounts via
  `key`), move token keyring⇄file (`moveToken`; `preferFile` stops auto-migration),
  log out (confirm y). Logout keeps settings.json (preferences, not secrets).
- Theme switches live: theme.ts exports are `let` + `applyTheme()` (ESM live
  bindings; style objects mutated in place). Don't turn them back into const.
- d asks first when `confirmDone`; x asks unless `confirmTrash` is off (generic
  `confirm` overlay in App).
- vitest.config sets XDG_CONFIG_HOME to a temp dir: tests never touch ~/.config/nt.

## Phase 3 (2026-12-13)
- **Keyring** (`lib/keyring.ts`, secret-tool): token stored under
  service=nt-notioncli account=notion-token; credentials.json then has
  `tokenIn: "keyring"` and no token. Plain-text tokens migrate on every CLI start
  (`migrateTokenToKeyring`). `secret-tool` has NO `--version` (no-args → usage,
  exit 2): availability = "spawns at all". Tests set NT_NO_KEYRING=1 (vitest.config)
  and use a fake secret-tool on PATH — never the real keyring.
- **Offline**: `NtError(code "offline")`; `lib/taskcache.ts` saves tasks.json after
  every successful load; TUI + `nt ls` fall back to it read-only (`offlineSince`).
- **Connection light** (header, prio 90): `useTasks.checkConnection()` pings
  `users.me` (`pingNotion`) every 30 s online / 10 s offline (App interval).
  Ping ok while offline → quiet reload clears offline. `contactAt` = last answer;
  older than 75 s → yellow "no answer". A save failing with an offline error
  also flips the light. Gotcha: `"1234".indexOf("")` is 0, so `globalKey`
  checks `input.length === 1` (tab used to jump to view 1).
- **Auto-refresh**: quiet `load(false, true)` every NT_REFRESH s (default 60, min 15,
  0 off); skipped while writes pending or a form/picker/overlay is open. Cursor
  follows the task id across refreshes/re-sorts.
- **Conflict check**: applyChange re-reads the page (getTask) inside the write
  queue; if that field differs from what we showed (`sameValue`), no write, view
  updated, error explains.
- **Trash**: `x` (confirm y) → pages.update in_trash; undo entry kind "trash".
  CLI `nt trash <ref> [--yes]` (refuses without --yes when not a TTY).
- **Sort/Today**: `v` cycles SORT_MODES (`sortTasks` in filters.ts), `t` toggles
  spec.today. Header is flat sibling <Text>s: nested truncating Text gets
  mis-measured by Ink and wraps or cuts early.
- UI tests use a stateful fake Notion (`remote.tasks`) so conflict checks see writes.

## Phase 1 hardening (2026-12-13)
- **Undo**: `u` in list/board/detail reverts the last inline edit (stack of 50,
  `useTasks.undo`). d/s on a task already in that status is a no-op.
- **Writes are serialized** (`enqueue` in useTasks) and a failed write rolls back
  only that task's field, never the whole list. Callbacks read `stateRef`.
- **No duplicate creates**: `withNotion(fn, label, { idempotent: false })` for
  `pages.create` — never retried on timeout/5xx/network, only on 429.
- **Offline** → `OFFLINE_MESSAGE` (NtError). SDK logger silenced unless `NT_DEBUG=1`.
- **Sanitize**: all Notion text goes through `sanitizeText` in `mapPropValue`
  (strips control chars → no ESC/OSC injection from task titles).
- **Private files**: everything in ~/.config/nt written via `writePrivateFile`
  (dir 700, file 600, atomic temp+rename).
- **Key bursts**: `ui/keys.ts` proxies stdin so Ink gets one key per read
  (Ink 5 otherwise drops all but the first key in a chunk).
- Terminal colors restored on SIGTERM/SIGHUP/crash too. `nt logout` added.

## GOTCHAS (bugs already hit — don't reintroduce)
- **TUI colors are hex only** (`theme.ts` `PALETTE` + `C`). Named ANSI colors
  ("yellow", "red") get remapped by the terminal theme: Omarchy's light "White"
  theme makes yellow `#4a4a4a` → unreadable on nt's dark OSC background. `muted`
  is an explicit `dim` shade, not SGR faint. The CLI (`render.ts`, chalk) keeps
  named colors: it prints on the terminal's own background, so theme colors fit.
- `coerceToProperty` MUST return `{ [prop.name]: payload }`, NOT the bare
  `{ select: {...} }`. Bare form caused `status is not a property that exists`.
  Locked by `coerce.test.ts`.
- `<Box>` in this ink version has no `backgroundColor` — use OSC for bg, not Box.
- react-jsx runtime: do NOT `import React` in .tsx (noUnusedLocals errors);
  `index.ts` uses `React.createElement` so it keeps the import.
- `ui.test.tsx` sets `process.env.NT_FX="off"` at module top so animation timers
  don't leak; keep that.
- Tests mock `notion/schema.js` + `notion/queries.js`; pure logic tested directly.

## Open thread
- The user's long-ago "also make some kind of…" turned out to be the kanban
  board — now done. Nothing else pending unless they raise it.
- Is a git repo (cloned from github.com/ismaelhf0/notioncli, PUBLIC: never commit secrets).
- Branch `hardening` (pushed): Phase 1 f3f571e, Phase 2 a066a37, Phase 3 1f07175,
  then Settings + toast messages. Remaining from audit: 2 untitled tasks in the user's DB (data).
