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
import { Calendar, CalendarState } from "./Calendar.js";
import { Dashboard } from "./Dashboard.js";
import { useNow } from "./useNow.js";
import { useChecklist } from "./useChecklist.js";
import { todayISO } from "../lib/dates.js";
import { SPINNER_FRAMES, ACCENT, base, muted, C } from "./theme.js";
import { fx } from "./fx.js";
import { FilterSpec, SORT_MODES, SortMode, dueDateProp } from "../lib/filters.js";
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

type Mode = "list" | "detail" | "add" | "search" | "board" | "calendar" | "dashboard";
type View = "list" | "board" | "calendar" | "dashboard";
const VIEW_ORDER: View[] = ["dashboard", "list", "board", "calendar"];
const isView = (m: Mode): m is View => (VIEW_ORDER as string[]).includes(m);
const NET_CHECK_MS = { online: 30_000, offline: 10_000 };
// No answer from Notion for this long (2 missed checks + slack) = "no answer".
const NET_STALE_MS = 75_000;

const HELP: { title: string; keys: [string, string][] }[] = [
  {
    title: "Everywhere",
    keys: [
      ["1 2 3 4 / tab", "dashboard · list · board · calendar"],
      ["a", "add a task"],
      ["/", "search (esc clears)"],
      ["c", "filter by client"],
      ["u", "undo last change (also trash)"],
      ["r", "reload from Notion"],
      [",", "settings"],
      ["?", "this help"],
      ["q", "quit"],
    ],
  },
  {
    title: "List",
    keys: [
      ["↑↓ / j k", "move"],
      ["enter", "open task (view + edit every field)"],
      ["←→ then enter", "pick Status / Priority / client inline"],
      ["d / s", "mark Done / In progress"],
      ["x", "move to Notion trash"],
      ["t", "only due today / overdue"],
      ["v", "sort: due → priority → recent → name"],
      ["o", "open in Notion"],
    ],
  },
  {
    title: "Calendar",
    keys: [
      ["←→ ↑↓", "day / week"],
      ["[ ] / pgup pgdn", "previous / next month"],
      ["t", "jump to today"],
      ["enter", "tasks of the day (enter again opens)"],
      ["< > / shift+←→", "move task one day earlier / later"],
      ["a", "add a task on that day"],
    ],
  },
  {
    title: "Task view",
    keys: [
      ["↑↓", "choose field, then checklist items"],
      ["enter / e", "edit field (empty value clears it)"],
      ["space / enter", "tick / untick checklist item"],
      ["e · x", "edit · delete checklist item"],
      ["a", "add checklist item (enter adds the next)"],
      ["r", "reload checklist"],
      ["esc", "back"],
    ],
  },
  {
    title: "Board",
    keys: [
      ["←→ ↑↓", "move between columns / cards"],
      ["shift+←→ or < >", "move card to next status"],
      ["enter", "open task"],
    ],
  },
  {
    title: "Dashboard",
    keys: [
      ["↑↓ enter", "pick from FOCUS and open it"],
      ["d s x o", "done · start · trash · open in Notion"],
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
    <Box borderStyle="round" borderColor={C.red} paddingX={1}>
      <Text color={C.red} bold wrap="truncate-end">
        {text} <Text {...muted}>y yes · any other key no</Text>
      </Text>
    </Box>
  );
}

const clock = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const HELP_COL_W = 58;

/**
 * Pack help sections into columns of at most `lines` rows, then into pages
 * of as many columns as the width allows. Pure, so it is testable.
 */
export function helpPages(lines: number, width: number): (typeof HELP)[number][][][] {
  const cols: (typeof HELP)[number][][] = [];
  let col: (typeof HELP)[number][] = [];
  let used = 0;
  for (const sec of HELP) {
    const h = sec.keys.length + 2; // title + keys + gap
    if (col.length && used + h > lines) {
      cols.push(col);
      col = [];
      used = 0;
    }
    col.push(sec);
    used += h;
  }
  if (col.length) cols.push(col);
  const per = Math.max(1, Math.floor(width / HELP_COL_W));
  const pages: (typeof HELP)[number][][][] = [];
  for (let i = 0; i < cols.length; i += per) pages.push(cols.slice(i, i + per));
  return pages;
}

/** Key reference, paged so it never overflows the terminal. */
function Help({ onClose, lines, width }: { onClose: () => void; lines: number; width: number }) {
  const pages = helpPages(Math.max(6, lines - 4), Math.max(HELP_COL_W, width - 4));
  const [page, setPage] = useState(0);
  const pg = Math.min(page, pages.length - 1);
  useInput((input, key) => {
    if (pages.length > 1 && (key.rightArrow || input === " " || key.pageDown)) return setPage((p) => (p + 1) % pages.length);
    if (pages.length > 1 && (key.leftArrow || key.pageUp)) return setPage((p) => (p - 1 + pages.length) % pages.length);
    onClose();
  });
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={ACCENT} paddingX={1} flexShrink={0}>
      <Text {...base} bold color={ACCENT}>
        ▓ keys{" "}
        <Text {...muted}>
          {pages.length > 1 ? `· page ${pg + 1}/${pages.length} · ←→ / space more · ` : "· "}any other key closes
        </Text>
      </Text>
      <Box marginTop={1} flexDirection="row">
        {pages[pg].map((col, i) => (
          <Box key={i} flexDirection="column" width={HELP_COL_W} flexShrink={0}>
            {col.map((sec) => (
              <HelpSection key={sec.title} sec={sec} />
            ))}
          </Box>
        ))}
      </Box>
    </Box>
  );
}

interface Seg {
  key: string;
  /** Higher = kept longer when space runs out. */
  prio: number;
  /** Plain text, used to measure the width. */
  text: string;
  node: JSX.Element;
}

/** Display width: emoji and CJK take two cells. */
export function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    w += /\p{Extended_Pictographic}|[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/u.test(ch) ? 2 : 1;
  }
  return w;
}

/**
 * Drop the lowest-priority segments until the rest fit `width`. Returns null
 * if even the essentials (prio ≥ 95) don't fit, unless `force` is set.
 */
export function fitSegments<T extends { prio: number; text: string }>(segs: T[], width: number, force = false): T[] | null {
  const kept = [...segs];
  const total = () => kept.reduce((n, s) => n + textWidth(s.text), 0);
  while (total() > width) {
    let low = -1;
    kept.forEach((s, i) => {
      if (s.prio < 95 && (low < 0 || s.prio < kept[low].prio)) low = i;
    });
    if (low < 0) return force ? kept : null;
    kept.splice(low, 1);
  }
  return kept;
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
  const checklist = useChecklist(store);
  const [mode, setModeRaw] = useState<Mode>(() => loadSettings().startView);
  // the view to come back to from task view / add form / search
  const [lastView, setLastView] = useState<View>(() => loadSettings().startView);
  const setMode = (m: Mode) => {
    if (isView(m)) setLastView(m);
    setModeRaw(m);
  };
  const back = () => setMode(lastView);
  const [cal, setCal] = useState<CalendarState>(() => ({ day: todayISO(), focus: "grid", selId: null }));
  const [dashSel, setDashSel] = useState<string | null>(null);
  // "today" for the calendar: ticks on the minute so midnight rolls over
  const dayNow = useNow(60_000, mode === "calendar");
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
      if (mode === "detail") back();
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

  // every task (done too) under the client filter + search: board, calendar, dashboard
  const scopedAll = useMemo(
    () =>
      store.schema
        ? visibleTasks(store.all, store.schema, {
            props: (clientFilter ? { client: clientFilter } : {}) as Record<string, string>,
            search: query || undefined,
            all: true,
          })
        : [],
    [store.all, store.schema, clientFilter, query],
  );

  // board: group tasks (incl. done) into status columns
  const boardColumns = useMemo(() => {
    const schema = store.schema;
    if (!schema || !schema.statusProp) return [];
    const statusNames = (
      schema.props.find((p) => p.name === schema.statusProp)?.options ?? []
    ).map((o) => o.name);
    const boardTasks = scopedAll;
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
  }, [store.schema, scopedAll, settings.boardShowDone]);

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
  // Connection check: every 30 s while online, every 10 s while offline so
  // nt notices quickly when the internet comes back.
  const offline = store.offlineSince !== null;
  useEffect(() => {
    const t = setInterval(() => void store.checkConnection(), offline ? NET_CHECK_MS.offline : NET_CHECK_MS.online);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offline]);
  const netNow = useNow(15_000, true);
  const detailTask = store.all.find((t) => t.id === detailId) ?? current;
  // header(1) + margins(2) + footer(1) + table header(1) + spare row(1) + 1
  const viewRows = Math.max(3, rows - 8);

  /** Keys that work the same in every view. Returns true when handled. */
  const globalKey = (input: string, key: { tab?: boolean; shift?: boolean }): boolean => {
    // input is "" for tab/arrows, and "1234".indexOf("") is 0: check length
    const n = input.length === 1 ? "1234".indexOf(input) : -1;
    if (n >= 0) return switchView(VIEW_ORDER[n]), true;
    if (key.tab) {
      const i = VIEW_ORDER.indexOf(lastView);
      return switchView(VIEW_ORDER[(i + (key.shift ? -1 : 1) + VIEW_ORDER.length) % VIEW_ORDER.length]), true;
    }
    if (input === "?") return setHelp(true), true;
    if (input === ",") return setSettingsOpen(true), true;
    if (input === "c") return setClientPicking(true), true;
    if (input === "u") return void store.undo(), true;
    if (input === "/") {
      store.setError(null);
      setModeRaw("search");
      return true;
    }
    if (input === "a") return openAdd(), true;
    if (input === "r") {
      store.setFlash(null);
      void store.load(true);
      return true;
    }
    if (input === "q") return exit(), true;
    return false;
  };
  const switchView = (v: View) => {
    if (v === "board") {
      setColSel(0);
      setCardSel(0);
    }
    if (v === "calendar") setCal((c) => ({ ...c, focus: "grid" }));
    setMode(v);
  };
  const [addDefaults, setAddDefaults] = useState<Record<string, string>>({});
  const openAdd = (extra: Record<string, string> = {}) => {
    store.setError(null);
    setAddDefaults({ ...(clientFilter ? { client: clientFilter } : {}), ...extra });
    setModeRaw("add");
  };
  const openTask = (t: Task) => {
    setDetailId(t.id);
    setModeRaw("detail");
  };
  const browse = (t: Task) => {
    openInBrowser(t.url);
    store.setFlash("opened in browser");
  };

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
        else if (current) openTask(current);
      } else if (input === "b") {
        switchView("board");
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
      } else if (input === "o") {
        if (current) browse(current);
      } else globalKey(input, key);
    },
    { isActive: mode === "list" && !store.loading && !picking && !overlay },
  );

  // search-mode keys (TextInput handles the characters)
  useInput(
    (_input, key) => {
      if (key.escape) {
        setQuery("");
        back();
      } else if (key.return) back();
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
        if (t) openTask(t);
      } else if (input === "x") askTrash(cur?.cards[cardSel]);
      else if (input === "b" || key.escape) {
        if (key.escape) store.dismissNotice();
        switchView("list");
      } else if (input === "o") {
        const t = cur?.cards[cardSel];
        if (t) browse(t);
      } else globalKey(input, key);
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
        <Text color={C.red}>✗ {store.error}</Text>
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
  const view: View = mode === "search" ? lastView : isView(mode) ? mode : lastView;
  // content area: header 1 + gap 1 + footer gap 1 + footer 1 + spare 1
  const contentRows = Math.max(6, rows - 6);
  const screen = mode === "detail" ? "detail" : view;
  const activeProp = editCol !== null ? (editCols[editCol] ?? null) : null;
  const colsFit = Math.max(1, Math.floor((cols - 1) / COL_W));
  const boardOffset =
    colSel >= colsFit
      ? Math.min(colSel - colsFit + 1, Math.max(0, boardColumns.length - colsFit))
      : 0;

  const openCount =
    view === "board"
      ? `${boardColumns.reduce((n, c) => n + c.cards.length, 0)} on board`
      : view === "list"
        ? `${tasks.length} open`
        : `${scopedAll.filter((t) => !isDoneStatus(t.status)).length} open`;
  const shortQuery = query.length > 20 ? query.slice(0, 19) + "…" : query;
  const tabs = (compact: boolean): Seg => ({
    key: "tabs",
    prio: 95,
    text: VIEW_ORDER.map((v, i) => (compact && v !== view ? ` ${i + 1} ` : ` ${i + 1} ${v} `)).join(""),
    node: (
      <>
        {VIEW_ORDER.map((v, i) => (
          <Text key={v} {...(v === view ? { ...base, color: ACCENT, bold: true } : muted)} inverse={v === view}>
            {compact && v !== view ? ` ${i + 1} ` : ` ${i + 1} ${v} `}
          </Text>
        ))}
      </>
    ),
  });
  const accentSeg = (key: string, prio: number, label: string, value: string): Seg => ({
    key,
    prio,
    text: label + value,
    node: (
      <Text>
        <Text {...muted}>{label}</Text>
        <Text {...base} color={ACCENT}>
          {value}
        </Text>
      </Text>
    ),
  });
  // Connection light: always shown, so you never have to guess.
  const connectionSegs = (): Seg[] => {
    const light = (color: string, label: string): Seg => ({
      key: "net",
      prio: 90,
      text: `  ● ${label}`,
      node: (
        <Text color={color} bold>
          {"  "}● {label}
        </Text>
      ),
    });
    const detail = (text: string, prio = 45): Seg => ({
      key: "netDetail",
      prio,
      text,
      node: <Text {...muted}>{text}</Text>,
    });
    if (store.offlineSince)
      return [light(C.red, "offline"), detail(` · saved ${clock(store.offlineSince)} · read-only`, 85)];
    const contact = store.contactAt;
    if (!contact) return [light(C.yellow, "connecting…")];
    if (netNow.getTime() - contact > NET_STALE_MS)
      return [light(C.yellow, "no answer"), detail(` · since ${clock(contact)}`)];
    return [light(C.green, "online"), detail(` · checked ${clock(contact)}`)];
  };
  const segs = (compact: boolean): Seg[] =>
    [
      { key: "brand", prio: 100, text: "▓▓ nt", node: <Text {...base} bold color={ACCENT}>▓▓ nt</Text> },
      tabs(compact),
      accentSeg("client", 80, "  client:", clientLabel),
      today ? accentSeg("today", 70, " · ", "due≤today") : null,
      sort !== "due" ? accentSeg("sort", 65, " · sort:", sort) : null,
      query ? accentSeg("search", 75, " · search:", shortQuery) : null,
      { key: "count", prio: 60, text: ` · ${openCount}`, node: <Text {...muted}> · {openCount}</Text> },
      ...connectionSegs(),
      store.loading
        ? {
            key: "loading",
            prio: 30,
            text: "  ⠋ refreshing",
            node: (
              <Text {...muted}>
                {"  "}
                <Spinner /> refreshing
              </Text>
            ),
          }
        : null,
    ].filter((x): x is Seg => x !== null);
  // Full tab names unless that would hide something important (client,
  // search, offline…); then the tabs shrink to numbers first.
  const fullSegs = segs(false);
  const fullFit = fitSegments(fullSegs, cols - 2);
  const headerSegments =
    fullFit && fullSegs.every((sg) => sg.prio < 60 || fullFit.includes(sg))
      ? fullFit
      : fitSegments(segs(true), cols - 2, true)!;

  return (
    // Height is one row short of the terminal on purpose: when Ink's output
    // fills the whole screen it clears the terminal on every frame (flicker).
    <Box flexDirection="column" width={cols} height={rows - 1} paddingX={1} paddingY={0}>
      {/* header: segments that never shrink; the least important ones are
          dropped when the terminal is too narrow (Ink would squeeze them) */}
      <Box flexShrink={0} overflow="hidden" height={1}>
        {headerSegments.map((seg) => (
          <Box key={seg.key} flexShrink={0}>
            {seg.node}
          </Box>
        ))}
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
          <Help onClose={() => setHelp(false)} lines={rows - 6} width={cols - 2} />
        ) : mode === "add" ? (
          <AddForm
            schema={schema}
            defaults={addDefaults}
            onCreated={(t) => {
              store.addTaskLocal(t);
              back();
            }}
            onCancel={back}
          />
        ) : screen === "calendar" ? (
          <Calendar
            tasks={scopedAll}
            schema={schema}
            width={cols - 2}
            height={contentRows - overlayRows}
            today={todayISO(dayNow)}
            weekStart={settings.weekStart}
            state={cal}
            setState={setCal}
            active={mode === "calendar" && !store.loading && !picking && !overlay}
            glowId={store.glowId}
            onOpen={openTask}
            onDone={markDone}
            onStart={(t) => void store.mutateStatus(t.id, "In progress")}
            onTrash={askTrash}
            onBrowser={browse}
            onShift={(t, d) => {
              const due = dueDateProp(schema)?.name;
              if (due) void store.shiftDate(t.id, due, d);
            }}
            onAdd={(day) => {
              const due = dueDateProp(schema)?.name;
              openAdd(due ? { [due]: day } : {});
            }}
            onBack={() => {
              store.dismissNotice();
              switchView("list");
            }}
            onNotice={(m) => store.setFlash(m)}
            onOtherKey={(i, k) => void globalKey(i, k)}
          />
        ) : screen === "dashboard" ? (
          <Dashboard
            tasks={scopedAll}
            schema={schema}
            width={cols - 2}
            height={contentRows - overlayRows}
            selId={dashSel}
            setSelId={setDashSel}
            active={mode === "dashboard" && !store.loading && !picking && !overlay}
            clock24={settings.clock24}
            blink={fx("blink")}
            syncedAt={store.syncedAt}
            offlineSince={store.offlineSince}
            refreshMs={refreshMs}
            clientLabel={clientLabel}
            onOpen={openTask}
            onDone={markDone}
            onStart={(t) => void store.mutateStatus(t.id, "In progress")}
            onTrash={askTrash}
            onBrowser={browse}
            onBack={() => {
              store.dismissNotice();
              switchView("list");
            }}
            onOtherKey={(i, k) => void globalKey(i, k)}
          />
        ) : screen === "board" ? (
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
              back();
            }}
            onOpen={() => browse(detailTask)}
            onStatus={(st) => (st === "Done" ? markDone(detailTask) : void store.mutateStatus(detailTask.id, st))}
            onUndo={() => void store.undo()}
            onHelp={() => setHelp(true)}
            onTrash={() => askTrash(detailTask)}
            onQuit={() => exit()}
            width={cols - 2}
            height={contentRows}
            checklist={checklist.lists[detailTask.id]}
            onChecklistLoad={() => void checklist.load(detailTask.id)}
            onToggleItem={(id) => void checklist.toggle(detailTask.id, id)}
            onEditItem={(id, text) => void checklist.edit(detailTask.id, id, text)}
            onAddItem={(text, after) => checklist.add(detailTask.id, text, after)}
            onDeleteItem={(id) => void checklist.remove(detailTask.id, id)}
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
          <Text color={C.red} dimColor={noticeFading} wrap="truncate-end">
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
              ? help · enter open · d done · s start · u undo · a add · / search{query ? " (esc clears)" : ""} · t today · v sort · c client · tab view · x trash · , settings · q quit
            </Text>
          )
        ) : mode === "board" ? (
          <Text {...muted} wrap="truncate-end">
            ? help · ←→ ↑↓ move · {"< >"} move card · enter open · u undo · x trash · tab view · c client · a add · q quit
          </Text>
        ) : mode === "calendar" ? (
          <Text {...muted} wrap="truncate-end">
            {cal.focus === "day"
              ? "↑↓ task · enter open · < > move a day · d done · s start · x trash · u undo · esc back to days"
              : "? help · ←→ ↑↓ day/week · [ ] month · t today · enter day's tasks · a add on day · tab view · q quit"}
          </Text>
        ) : mode === "dashboard" ? (
          <Text {...muted} wrap="truncate-end">
            ? help · ↑↓ focus list · enter open · d done · s start · o Notion · tab view · c client · r reload · q quit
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
