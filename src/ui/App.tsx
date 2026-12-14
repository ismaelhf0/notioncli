import { useEffect, useMemo, useRef, useState } from "react";
import { Box, Text, useApp, useInput, useStdout } from "ink";
import { spawn } from "node:child_process";
import { useTasks, visibleTasks } from "./useTasks.js";
import { TaskList } from "./TaskList.js";
import { TaskDetail } from "./TaskDetail.js";
import { AddForm } from "./AddForm.js";
import { TextInput } from "./TextInput.js";
import { OptionList } from "./OptionList.js";
import { Board, buildColumns, COL_W } from "./Board.js";
import { SPINNER_FRAMES, ACCENT, base, muted } from "./theme.js";
import { fx } from "./fx.js";
import { FilterSpec, SORT_MODES, SortMode } from "../lib/filters.js";
import { Task } from "../notion/types.js";
import { propValueToString } from "../lib/display.js";
import { isDoneStatus } from "../notion/mappers.js";
import { SettingsScreen } from "./SettingsScreen.js";
import { Settings, effectiveRefreshMs, effectiveTheme, loadSettings, saveSettings } from "../settings.js";
import { applyTheme } from "./theme.js";
import { deleteCredentials, moveToken, tokenLocation } from "../config.js";
import { keyringAvailable } from "../lib/keyring.js";
import { resetClient } from "../notion/client.js";

// Label for "no client filter". Not "all": a real client can be named that.
const ALL_CLIENTS = "· every client ·";

type Mode = "list" | "detail" | "add" | "search" | "board";

const HELP: { title: string; keys: [string, string][] }[] = [
  {
    title: "List",
    keys: [
      ["↑↓ / j k", "move"],
      ["enter", "open task (view + edit every field)"],
      ["←→ then enter", "pick Status / Priority / client inline"],
      ["d / s", "mark Done / In progress"],
      ["u", "undo last change (also trash)"],
      ["x", "move to Notion trash (asks first)"],
      ["t", "only due today / overdue"],
      ["v", "sort: due → priority → recent → name"],
      ["a", "add a task"],
      ["/", "search (esc clears)"],
      ["c", "filter by client"],
      ["b", "kanban board"],
      ["o", "open in Notion"],
      [",", "settings"],
      ["r", "reload from Notion"],
      ["q", "quit"],
    ],
  },
  {
    title: "Task view",
    keys: [
      ["↑↓", "choose field"],
      ["enter / e", "edit field (empty value clears it)"],
      ["esc", "back to list"],
    ],
  },
  {
    title: "Board",
    keys: [
      ["←→ ↑↓", "move between columns / cards"],
      ["shift+←→ or < >", "move card to next status"],
      ["enter", "open task"],
      ["b / esc", "back to list"],
    ],
  },
];

function HelpSection({ sec }: { sec: (typeof HELP)[number] }) {
  return (
    <Box flexDirection="column" marginBottom={1} flexShrink={0}>
      <Text {...base} bold>
        {sec.title}
      </Text>
      {sec.keys.map(([k, what]) => (
        <Box key={k} flexShrink={0}>
          <Box width={18} flexShrink={0}>
            <Text {...base} color={ACCENT}>
              {"  "}
              {k}
            </Text>
          </Box>
          <Text {...muted} wrap="truncate-end">
            {what}
          </Text>
        </Box>
      ))}
    </Box>
  );
}

/** y confirms, anything else cancels. */
function Confirm({ text, onYes, onNo }: { text: string; onYes: () => void; onNo: () => void }) {
  useInput((input) => (input === "y" || input === "Y" ? onYes() : onNo()));
  return (
    <Box borderStyle="round" borderColor="red" paddingX={1}>
      <Text color="red" bold wrap="truncate-end">
        {text} <Text {...muted}>y yes · any other key no</Text>
      </Text>
    </Box>
  );
}

const clock = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** Key reference. Two columns so it fits a 24-row terminal. */
function Help({ onClose }: { onClose: () => void }) {
  useInput(() => onClose());
  const [list, ...others] = HELP;
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={ACCENT} paddingX={1} flexShrink={0}>
      <Text {...base} bold color={ACCENT}>
        ▓ keys <Text {...muted}>· any key to close</Text>
      </Text>
      <Box marginTop={1} flexDirection="row" flexWrap="wrap">
        <Box flexDirection="column" width={58} flexShrink={0}>
          <HelpSection sec={list} />
        </Box>
        <Box flexDirection="column" width={58} flexShrink={0}>
          {others.map((sec) => (
            <HelpSection key={sec.title} sec={sec} />
          ))}
        </Box>
      </Box>
    </Box>
  );
}

/** Terminal size that updates on resize. */
function useDimensions(): { cols: number; rows: number } {
  const { stdout } = useStdout();
  const [dims, setDims] = useState({
    cols: stdout?.columns ?? 80,
    rows: stdout?.rows ?? 24,
  });
  useEffect(() => {
    if (!stdout) return;
    const onResize = () => setDims({ cols: stdout.columns, rows: stdout.rows });
    stdout.on("resize", onResize);
    return () => {
      stdout.off("resize", onResize);
    };
  }, [stdout]);
  return dims;
}

function Spinner() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((x) => (x + 1) % SPINNER_FRAMES.length), 80);
    return () => clearInterval(t);
  }, []);
  return <Text color={ACCENT}>{SPINNER_FRAMES[i]}</Text>;
}

function openInBrowser(url: string) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  spawn(cmd, [url], { detached: true, stdio: "ignore" }).unref();
}

export interface AppProps {
  /** Switch database / re-enter token (shows the setup screen). */
  onRelogin?: () => void;
  /** Credentials were deleted: show the setup screen. */
  onLoggedOut?: () => void;
  /** Open straight into Settings (`nt settings`). */
  startInSettings?: boolean;
}

export function App({ onRelogin, onLoggedOut, startInSettings = false }: AppProps) {
  const { exit } = useApp();
  const { cols, rows } = useDimensions();
  const store = useTasks();
  const [mode, setMode] = useState<Mode>("list");
  const [selected, setSelected] = useState(0);
  const [clientIdx, setClientIdx] = useState(0); // 0 = all
  const [query, setQuery] = useState("");
  const [editCol, setEditCol] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  const [blinkOn, setBlinkOn] = useState(true);
  const [flicker, setFlicker] = useState(false);
  const [colSel, setColSel] = useState(0);
  const [cardSel, setCardSel] = useState(0);
  const [help, setHelp] = useState(false);
  const [clientPicking, setClientPicking] = useState(false);
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [settingsOpen, setSettingsOpen] = useState(startInSettings);
  const [confirm, setConfirm] = useState<{ text: string; run: () => void } | null>(null);
  const [today, setToday] = useState(settings.startToday);
  const [sort, setSort] = useState<SortMode>(settings.defaultSort);
  const overlay = help || clientPicking || confirm !== null || settingsOpen;

  const changeSettings = (next: Settings) => {
    const saved = saveSettings(next);
    if (effectiveTheme(saved) !== effectiveTheme(settings)) applyTheme(effectiveTheme(saved));
    setSettings(saved);
  };

  /** d: mark Done, asking first when that setting is on. */
  const markDone = (t: Task | undefined) => {
    if (!t) return;
    if (settings.confirmDone && !isDoneStatus(t.status)) {
      setConfirm({ text: `Mark "${t.title}" Done?`, run: () => void store.mutateStatus(t.id, "Done") });
    } else void store.mutateStatus(t.id, "Done");
  };
  /** x: move to trash, asking first unless that setting is off. */
  const askTrash = (t: Task | undefined) => {
    if (!t) return;
    const run = () => {
      if (mode === "detail") setMode("list");
      void store.trash(t.id);
    };
    if (settings.confirmTrash) setConfirm({ text: `Move "${t.title}" to Notion trash?`, run });
    else run();
  };

  // blinking cursor on the selected row
  useEffect(() => {
    if (!fx("blink")) return;
    const t = setInterval(() => setBlinkOn((b) => !b), 530);
    return () => clearInterval(t);
  }, []);

  // occasional brief whole-list brightness dip (phosphor flicker)
  useEffect(() => {
    if (!fx("flicker")) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        setFlicker(true);
        setTimeout(() => setFlicker(false), 70);
        schedule();
      }, 3000 + Math.random() * 4000);
    };
    schedule();
    return () => clearTimeout(timer);
  }, []);

  // columns editable inline in the list: single-select / status props shown
  const editCols = useMemo(() => {
    if (!store.schema) return [] as string[];
    const order = [store.schema.statusProp, "Priority", "client"].filter(Boolean) as string[];
    return order.filter((name) =>
      store.schema!.props.some((p) => p.name === name && (p.type === "select" || p.type === "status")),
    );
  }, [store.schema]);

  // client cycle options: [all, ...client option names]
  const clientOptions = useMemo(() => {
    const prop = store.schema?.props.find((p) => p.name === "client");
    return [null as string | null, ...((prop?.options ?? []).map((o) => o.name))];
  }, [store.schema]);
  const clientFilter = clientOptions[clientIdx % Math.max(1, clientOptions.length)] ?? null;
  const appliedDefaultClient = useRef(false);
  useEffect(() => {
    if (appliedDefaultClient.current || clientOptions.length < 2) return;
    appliedDefaultClient.current = true;
    const i = settings.defaultClient ? clientOptions.indexOf(settings.defaultClient) : -1;
    if (i > 0) setClientIdx(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientOptions]);

  const spec: FilterSpec = useMemo(
    () => ({
      props: (clientFilter ? { client: clientFilter } : {}) as Record<string, string>,
      search: query || undefined,
      today,
    }),
    [clientFilter, query, today],
  );

  const tasks = useMemo(
    () => visibleTasks(store.all, store.schema, spec, sort),
    [store.all, store.schema, spec, sort],
  );

  // board: group tasks (incl. done) into status columns
  const boardColumns = useMemo(() => {
    const schema = store.schema;
    if (!schema || !schema.statusProp) return [];
    const statusNames = (
      schema.props.find((p) => p.name === schema.statusProp)?.options ?? []
    ).map((o) => o.name);
    const boardTasks = visibleTasks(store.all, schema, {
      props: (clientFilter ? { client: clientFilter } : {}) as Record<string, string>,
      search: query || undefined,
      all: true,
    });
    // Done columns hold everything ever finished: show the latest first
    // (or hide them, per Settings → List → Board shows Done).
    return buildColumns(statusNames, boardTasks)
      .filter((col) => settings.boardShowDone || !isDoneStatus(col.name))
      .map((col) =>
      isDoneStatus(col.name)
        ? {
            ...col,
            cards: [...col.cards].sort((a, b) =>
              (b.lastEditedTime ?? "").localeCompare(a.lastEditedTime ?? ""),
            ),
          }
        : col,
    );
  }, [store.all, store.schema, clientFilter, query, settings.boardShowDone]);

  // open tasks per client, for the client picker
  const clientCounts = useMemo(() => {
    const counts = new Map<string, number>();
    const open = visibleTasks(store.all, store.schema, { props: {}, search: query || undefined });
    for (const t of open) {
      const c = propValueToString(t.values["client"]);
      if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    return { counts, total: open.length };
  }, [store.all, store.schema, query]);

  const [detailId, setDetailId] = useState<string | null>(null);

  // Keep the cursor on the same task when the list changes underneath it
  // (background refresh, re-sort); if that task left the list, stay in place.
  const selectedId = useRef<string | null>(null);
  useEffect(() => {
    const id = selectedId.current;
    const idx = id ? tasks.findIndex((t) => t.id === id) : -1;
    if (idx >= 0 && idx !== selected) setSelected(idx);
    else if (selected >= tasks.length) setSelected(Math.max(0, tasks.length - 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks]);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!store.noticeUntil) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [store.noticeUntil]);
  const noticeFading = store.noticeUntil !== null && store.noticeUntil - now < 1000;

  const current = tasks[selected];
  selectedId.current = current?.id ?? null;

  // Background refresh so edits made in Notion show up without pressing r.
  const busy = picking || overlay || mode === "add" || mode === "search";
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const refreshMs = effectiveRefreshMs(settings);
  useEffect(() => {
    if (!refreshMs) return;
    const t = setInterval(() => {
      if (!busyRef.current) void store.load(false, true);
    }, refreshMs);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshMs]);
  const detailTask = store.all.find((t) => t.id === detailId) ?? current;
  // header(1) + margins(2) + footer(1) + table header(1) + spare row(1) + 1
  const viewRows = Math.max(3, rows - 8);

  // list-mode keys
  useInput(
    (input, key) => {
      if (key.upArrow || input === "k") setSelected((s) => Math.max(0, s - 1));
      else if (key.downArrow || input === "j") setSelected((s) => Math.min(tasks.length - 1, s + 1));
      else if (key.leftArrow) {
        setEditCol((c) => (c === null ? editCols.length - 1 : c - 1 < 0 ? null : c - 1));
      } else if (key.rightArrow) {
        setEditCol((c) => (c === null ? 0 : c + 1 >= editCols.length ? null : c + 1));
      } else if (key.escape) {
        if (editCol !== null) setEditCol(null);
        else if (query) setQuery("");
        else store.dismissNotice();
      } else if (input === "?") {
        setHelp(true);
      } else if (key.return) {
        if (editCol !== null && editCols[editCol]) setPicking(true);
        else if (current) {
          setDetailId(current.id);
          setMode("detail");
        }
      } else if (input === "b") {
        setColSel(0);
        setCardSel(0);
        setMode("board");
      } else if (input === "d") {
        markDone(current);
      } else if (input === "s") {
        if (current) void store.mutateStatus(current.id, "In progress");
      } else if (input === "u") {
        void store.undo();
      } else if (input === "x") {
        askTrash(current);
      } else if (input === ",") {
        setSettingsOpen(true);
      } else if (input === "t") {
        setToday((v) => !v);
      } else if (input === "v") {
        setSort((m) => SORT_MODES[(SORT_MODES.indexOf(m) + 1) % SORT_MODES.length]);
      } else if (input === "c") {
        setClientPicking(true);
      } else if (input === "/") {
        store.setError(null);
        setMode("search");
      } else if (input === "a") {
        store.setError(null);
        setMode("add");
      } else if (input === "o") {
        if (current) {
          openInBrowser(current.url);
          store.setFlash("opened in browser");
        }
      } else if (input === "r") {
        store.setFlash(null);
        void store.load(true);
      } else if (input === "q") {
        exit();
      }
    },
    { isActive: mode === "list" && !store.loading && !picking && !overlay },
  );

  // search-mode keys (TextInput handles the characters)
  useInput(
    (_input, key) => {
      if (key.escape) {
        setQuery("");
        setMode("list");
      } else if (key.return) setMode("list");
    },
    { isActive: mode === "search" },
  );

  // board-mode keys
  const moveCard = (dir: number) => {
    const col = boardColumns[colSel];
    const card = col?.cards[cardSel];
    if (!card) return;
    const target = colSel + dir;
    if (target < 0 || target >= boardColumns.length) return;
    void store.mutateStatus(card.id, boardColumns[target].name);
    setColSel(target);
    setCardSel(0);
  };
  useInput(
    (input, key) => {
      const colCount = boardColumns.length;
      const cur = boardColumns[colSel];
      const cardCount = cur ? cur.cards.length : 0;
      if ((key.leftArrow && key.shift) || input === "<") moveCard(-1);
      else if ((key.rightArrow && key.shift) || input === ">") moveCard(1);
      else if (key.leftArrow) {
        setColSel((c) => Math.max(0, c - 1));
        setCardSel(0);
      } else if (key.rightArrow) {
        setColSel((c) => Math.min(colCount - 1, c + 1));
        setCardSel(0);
      } else if (key.upArrow || input === "k") setCardSel((s) => Math.max(0, s - 1));
      else if (key.downArrow || input === "j")
        setCardSel((s) => Math.min(Math.max(0, cardCount - 1), s + 1));
      else if (key.return) {
        const t = cur?.cards[cardSel];
        if (t) {
          setDetailId(t.id);
          setMode("detail");
        }
      } else if (input === "u") void store.undo();
      else if (input === "x") askTrash(cur?.cards[cardSel]);
      else if (input === ",") setSettingsOpen(true);
      else if (input === "?") setHelp(true);
      else if (input === "b" || key.tab || key.escape) {
        if (key.escape) store.dismissNotice();
        setMode("list");
      }
      else if (input === "c") setClientPicking(true);
      else if (input === "/") {
        store.setError(null);
        setMode("search");
      } else if (input === "a") {
        store.setError(null);
        setMode("add");
      } else if (input === "o") {
        const t = cur?.cards[cardSel];
        if (t) {
          openInBrowser(t.url);
          store.setFlash("opened in browser");
        }
      } else if (input === "r") {
        store.setFlash(null);
        void store.load(true);
      } else if (input === "q") exit();
    },
    { isActive: mode === "board" && !store.loading && !picking && !overlay },
  );

  if (store.schema == null && store.loading) {
    return (
      <Box width={cols} height={rows - 1} alignItems="center" justifyContent="center">
        <Spinner />
        <Text {...base}> loading tasks…</Text>
      </Box>
    );
  }

  if (store.schema == null && store.error) {
    return (
      <Box width={cols} height={rows - 1} flexDirection="column" alignItems="center" justifyContent="center">
        <Text color="red">✗ {store.error}</Text>
        <Text {...muted}>press q to quit</Text>
        <QuitOnly onQuit={() => exit()} />
      </Box>
    );
  }

  const schema = store.schema!;
  // rows taken by a pop-up under the list (border 2 + title 1 + footer 1 + options)
  const pickerOptions = (name: string | null) =>
    name ? (schema.props.find((p) => p.name === name)?.options ?? []).length : 0;
  const overlayRows = picking
    ? Math.min(12, pickerOptions(editCol !== null ? (editCols[editCol] ?? null) : null)) + 5
    : clientPicking
      ? Math.min(12, clientOptions.length) + 5
      : confirm
        ? 4
      : mode === "search"
        ? 2
        : 0;
  const clientLabel = clientFilter ?? "everyone";
  const activeProp = editCol !== null ? (editCols[editCol] ?? null) : null;
  const colsFit = Math.max(1, Math.floor((cols - 1) / COL_W));
  const boardOffset =
    colSel >= colsFit
      ? Math.min(colSel - colsFit + 1, Math.max(0, boardColumns.length - colsFit))
      : 0;

  return (
    // Height is one row short of the terminal on purpose: when Ink's output
    // fills the whole screen it clears the terminal on every frame (flicker).
    <Box flexDirection="column" width={cols} height={rows - 1} paddingX={1} paddingY={0}>
      {/* header: flat sibling texts (nested texts get mis-measured and wrap/cut) */}
      <Box flexShrink={0} overflow="hidden">
        <Text {...base} bold color={ACCENT}>
          ▓▓ nt
        </Text>
        <Text {...muted}> · notion tasks  client:</Text>
        <Text {...base} color={ACCENT}>
          {clientLabel}
        </Text>
        {today ? <Text {...muted}> · </Text> : null}
        {today ? (
          <Text {...base} color={ACCENT}>
            due≤today
          </Text>
        ) : null}
        {sort !== "due" ? <Text {...muted}> · sort:</Text> : null}
        {sort !== "due" ? (
          <Text {...base} color={ACCENT}>
            {sort}
          </Text>
        ) : null}
        {query ? <Text {...muted}> · search:</Text> : null}
        {query ? (
          <Text {...base} color={ACCENT}>
            {query}
          </Text>
        ) : null}
        <Text {...muted}>
          {" · "}
          {mode === "board" ? `${boardColumns.reduce((n, c) => n + c.cards.length, 0)} on board` : `${tasks.length} open`}
        </Text>
        {store.offlineSince ? (
          <Text color="red" bold>
            {"  "}● offline · saved {clock(store.offlineSince)} · read-only
          </Text>
        ) : null}
        {store.loading ? (
          <Text {...muted}>
            {"  "}
            <Spinner /> refreshing
          </Text>
        ) : null}
      </Box>

      <Box marginTop={1} flexDirection="column" flexGrow={1}>
        {settingsOpen ? (
          <SettingsScreen
            settings={settings}
            onChange={changeSettings}
            clients={clientOptions.filter((c): c is string => c !== null)}
            account={{
              database: `${schema.title ?? "database"} · ${schema.dataSourceId.slice(0, 8)}…`,
              tokenIn: tokenLocation(),
              keyringAvailable: keyringAvailable(),
            }}
            onRelogin={() => onRelogin?.()}
            onMoveToken={(to) => {
              const where = moveToken(to);
              store.setFlash(where === "keyring" ? "token moved to the system keyring" : where === "file" ? "token moved to the owner-only file" : "no saved token to move");
            }}
            onLogout={() => {
              deleteCredentials();
              resetClient();
              if (onLoggedOut) onLoggedOut();
              else exit();
            }}
            onClose={() => setSettingsOpen(false)}
            maxLines={rows - 9}
          />
        ) : help ? (
          <Help onClose={() => setHelp(false)} />
        ) : mode === "add" ? (
          <AddForm
            schema={schema}
            defaults={clientFilter ? { client: clientFilter } : {}}
            onCreated={(t) => {
              store.addTaskLocal(t);
              setMode("list");
            }}
            onCancel={() => setMode("list")}
          />
        ) : mode === "board" ? (
          <Board
            columns={boardColumns}
            colSel={colSel}
            cardSel={cardSel}
            offset={boardOffset}
            colsFit={colsFit}
            rows={viewRows}
            schema={schema}
            cursorOn={blinkOn}
            flicker={flicker}
            glowId={store.glowId}
          />
        ) : mode === "detail" && detailTask ? (
          <TaskDetail
            task={detailTask}
            schema={schema}
            paused={overlay}
            onSave={(prop, raw) => void store.mutateProp(detailTask.id, prop, raw)}
            onBack={() => {
              store.dismissNotice();
              setMode("list");
            }}
            onOpen={() => {
              openInBrowser(detailTask.url);
              store.setFlash("opened in browser");
            }}
            onStatus={(st) => (st === "Done" ? markDone(detailTask) : void store.mutateStatus(detailTask.id, st))}
            onUndo={() => void store.undo()}
            onHelp={() => setHelp(true)}
            onTrash={() => askTrash(detailTask)}
            onQuit={() => exit()}
          />
        ) : tasks.length === 0 ? (
          <Text {...muted}>
            {"  "}no tasks match{today ? " · t shows all dates" : ""}{query ? " · esc clears search" : ""} · c client · a add
          </Text>
        ) : (
          <TaskList
            width={cols}
            tasks={tasks}
            selected={selected}
            schema={schema}
            rows={Math.max(3, viewRows - overlayRows)}
            activeProp={activeProp}
            cursorOn={blinkOn}
            flicker={flicker}
            glowId={store.glowId}
          />
        )}
      </Box>

      {/* inline option picker */}
      {picking && current && activeProp ? (
        <Box marginTop={1}>
          <OptionList
            title={`Set ${activeProp} · ${current.title}`}
            options={(schema.props.find((p) => p.name === activeProp)?.options ?? []).map((o) => o.name)}
            initialSelected={
              activeProp === schema.statusProp
                ? current.status
                  ? [current.status]
                  : []
                : [propValueToString(current.values[activeProp])].filter(Boolean)
            }
            onConfirm={(vals) => {
              setPicking(false);
              if (vals.length) void store.mutateProp(current.id, activeProp, vals.join(", "));
            }}
            onCancel={() => setPicking(false)}
          />
        </Box>
      ) : null}

      {/* trash confirmation */}
      {confirm ? (
        <Box marginTop={1}>
          <Confirm
            text={confirm.text}
            onYes={() => {
              const c = confirm;
              setConfirm(null);
              c.run();
            }}
            onNo={() => setConfirm(null)}
          />
        </Box>
      ) : null}

      {/* client filter picker */}
      {clientPicking ? (
        <Box marginTop={1}>
          <OptionList
            title="Filter by client"
            options={clientOptions.map((c) => c ?? ALL_CLIENTS)}
            initialSelected={[clientFilter ?? ALL_CLIENTS]}
            hint={(o) =>
              String(o === ALL_CLIENTS ? clientCounts.total : (clientCounts.counts.get(o) ?? 0)) + " open"
            }
            onConfirm={([v]) => {
              setClientPicking(false);
              const idx = clientOptions.findIndex((c) => (c ?? ALL_CLIENTS) === v);
              setClientIdx(Math.max(0, idx));
              setSelected(0);
            }}
            onCancel={() => setClientPicking(false)}
          />
        </Box>
      ) : null}

      {/* search input line */}
      {mode === "search" ? (
        <Box marginTop={1}>
          <Text {...base} color={ACCENT}>/ </Text>
          <TextInput value={query} onChange={setQuery} focus placeholder="type to filter · enter keep · esc clear" />
        </Box>
      ) : null}

      {/* footer */}
      <Box marginTop={1}>
        {settingsOpen || help ? (
          <Text> </Text>
        ) : store.error ? (
          <Text color="red" dimColor={noticeFading} wrap="truncate-end">
            ✗ {store.error}
            <Text {...muted}>{"  "}esc</Text>
          </Text>
        ) : store.flash ? (
          <Text {...base} bold={!noticeFading} dimColor={noticeFading} wrap="truncate-end">
            ✓ {store.flash}
          </Text>
        ) : mode === "list" ? (
          activeProp ? (
            <Text {...muted} wrap="truncate-end">
              ←→ column (<Text {...base} color={ACCENT}>{activeProp}</Text>) · enter edit · esc cancel · d done · s start · u undo · q quit
            </Text>
          ) : (
            <Text {...muted} wrap="truncate-end">
              ? help · enter open · d done · s start · u undo · a add · / search{query ? " (esc clears)" : ""} · t today · v sort · c client · b board · x trash · , settings · q quit
            </Text>
          )
        ) : mode === "board" ? (
          <Text {...muted} wrap="truncate-end">
            ? help · ←→ ↑↓ move · {"< >"} move card · enter open · u undo · x trash · b list · c client · a add · q quit
          </Text>
        ) : (
          <Text {...muted}> </Text>
        )}
      </Box>
    </Box>
  );
}

// tiny helper so the fatal-error screen can still quit
function QuitOnly({ onQuit }: { onQuit: () => void }) {
  useInput((input) => {
    if (input === "q") onQuit();
  });
  return null;
}
