import { useEffect, useMemo, useState } from "react";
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
import { FilterSpec } from "../lib/filters.js";
import { propValueToString } from "../lib/display.js";

type Mode = "list" | "detail" | "add" | "search" | "board";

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

export function App() {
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

  const spec: FilterSpec = useMemo(
    () => ({
      props: (clientFilter ? { client: clientFilter } : {}) as Record<string, string>,
      search: query || undefined,
    }),
    [clientFilter, query],
  );

  const tasks = useMemo(
    () => visibleTasks(store.all, store.schema, spec),
    [store.all, store.schema, spec],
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
    return buildColumns(statusNames, boardTasks);
  }, [store.all, store.schema, clientFilter, query]);

  const [detailId, setDetailId] = useState<string | null>(null);

  // keep selection in range
  useEffect(() => {
    if (selected >= tasks.length) setSelected(Math.max(0, tasks.length - 1));
  }, [tasks.length, selected]);

  const current = tasks[selected];
  const detailTask = store.all.find((t) => t.id === detailId) ?? current;
  // header(1) + margins(2) + footer(1) + padding(2) ≈ 6 chrome rows
  const viewRows = Math.max(3, rows - 7);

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
        setEditCol(null);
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
        if (current) void store.mutateStatus(current.id, "Done");
      } else if (input === "s") {
        if (current) void store.mutateStatus(current.id, "In progress");
      } else if (input === "u") {
        void store.undo();
      } else if (input === "c") {
        setClientIdx((i) => (i + 1) % Math.max(1, clientOptions.length));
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
    { isActive: mode === "list" && !store.loading && !picking },
  );

  // detail-mode keys
  useInput(
    (input, key) => {
      if (key.return || key.escape) setMode("list");
      else if (input === "o" && detailTask) openInBrowser(detailTask.url);
      else if (input === "d" && detailTask) void store.mutateStatus(detailTask.id, "Done");
      else if (input === "s" && detailTask) void store.mutateStatus(detailTask.id, "In progress");
      else if (input === "u") void store.undo();
      else if (input === "q") exit();
    },
    { isActive: mode === "detail" },
  );

  // search-mode keys (TextInput handles the characters)
  useInput(
    (_input, key) => {
      if (key.return || key.escape) setMode("list");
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
      else if (input === "b" || key.tab || key.escape) setMode("list");
      else if (input === "c") setClientIdx((i) => (i + 1) % Math.max(1, clientOptions.length));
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
    { isActive: mode === "board" && !store.loading && !picking },
  );

  if (store.schema == null && store.loading) {
    return (
      <Box width={cols} height={rows} alignItems="center" justifyContent="center">
        <Spinner />
        <Text {...base}> loading tasks…</Text>
      </Box>
    );
  }

  if (store.schema == null && store.error) {
    return (
      <Box width={cols} height={rows} flexDirection="column" alignItems="center" justifyContent="center">
        <Text color="red">✗ {store.error}</Text>
        <Text {...muted}>press q to quit</Text>
        <QuitOnly onQuit={() => exit()} />
      </Box>
    );
  }

  const schema = store.schema!;
  const clientLabel = clientFilter ?? "all";
  const activeProp = editCol !== null ? (editCols[editCol] ?? null) : null;
  const colsFit = Math.max(1, Math.floor((cols - 1) / COL_W));
  const boardOffset =
    colSel >= colsFit
      ? Math.min(colSel - colsFit + 1, Math.max(0, boardColumns.length - colsFit))
      : 0;

  return (
    <Box flexDirection="column" width={cols} height={rows} paddingX={1} paddingY={0}>
      {/* header */}
      <Box>
        <Text {...base} bold color={ACCENT}>
          ▓▓ nt
        </Text>
        <Text {...muted}> · notion tasks</Text>
        <Text {...base}>  </Text>
        <Text {...muted}>
          client:<Text {...base} color={ACCENT}>{clientLabel}</Text>
          {query ? (
            <Text {...muted}>
              {" "}
              · search:<Text {...base} color={ACCENT}>{query}</Text>
            </Text>
          ) : null}
          {" "}
          · {tasks.length} shown
        </Text>
        {store.loading ? (
          <Text {...muted}>
            {"  "}
            <Spinner /> refreshing
          </Text>
        ) : null}
      </Box>

      <Box marginTop={1} flexDirection="column" flexGrow={1}>
        {mode === "add" ? (
          <AddForm
            schema={schema}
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
          <TaskDetail task={detailTask} schema={schema} />
        ) : tasks.length === 0 ? (
          <Text {...muted}>  no tasks match · press c to change client, / to clear search, a to add</Text>
        ) : (
          <TaskList
            tasks={tasks}
            selected={selected}
            schema={schema}
            rows={viewRows}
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

      {/* search input line */}
      {mode === "search" ? (
        <Box marginTop={1}>
          <Text {...base} color={ACCENT}>/ </Text>
          <TextInput value={query} onChange={setQuery} focus placeholder="type to filter, enter/esc to apply" />
        </Box>
      ) : null}

      {/* footer */}
      <Box marginTop={1}>
        {store.error ? (
          <Text color="red">✗ {store.error}</Text>
        ) : store.flash ? (
          <Text {...base} bold>✓ {store.flash}</Text>
        ) : mode === "list" ? (
          activeProp ? (
            <Text {...muted}>
              ←→ column (<Text {...base} color={ACCENT}>{activeProp}</Text>) · enter edit · esc cancel · d done · s start · u undo · q quit
            </Text>
          ) : (
            <Text {...muted}>↑↓ move · ←→ edit column · enter details · d done · s start · u undo · b board · c client · / search · a add · o open · r refresh · q quit</Text>
          )
        ) : mode === "board" ? (
          <Text {...muted}>←→ column · ↑↓ card · shift+←→ (or {"<>"}) move card · u undo · enter details · b list · c client · a add · q quit</Text>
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
