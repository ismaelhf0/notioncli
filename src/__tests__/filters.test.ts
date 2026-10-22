import { describe, it, expect } from "vitest";
import { parseSchema } from "../notion/schema.js";
import { mapPage } from "../notion/mappers.js";
import { applyFilters, sortByDue } from "../lib/filters.js";
import { Task } from "../notion/types.js";

const RAW_PROPS = {
  "Task name": { type: "title" },
  Status: {
    type: "status",
    status: {
      options: [
        { name: "To Do" },
        { name: "In progress" },
        { name: "Done" },
        { name: "completed" },
      ],
    },
  },
  Priority: { type: "select", select: { options: [{ name: "High" }, { name: "Low" }] } },
  client: { type: "select", select: { options: [{ name: "acme" }, { name: "globex" }] } },
  "Task type": { type: "multi_select", multi_select: { options: [{ name: "Bug" }, { name: "Admin" }] } },
  "Due date": { type: "date" },
  Description: { type: "rich_text" },
};
const schema = parseSchema("ds", RAW_PROPS as any);

function task(
  id: string,
  title: string,
  status: string | null,
  opts: { prio?: string; client?: string; due?: string; types?: string[]; desc?: string } = {},
): Task {
  return mapPage(
    {
      id,
      url: `u/${id}`,
      properties: {
        "Task name": { type: "title", title: [{ plain_text: title }] },
        Status: status ? { type: "status", status: { name: status } } : { type: "status", status: null },
        Priority: { type: "select", select: opts.prio ? { name: opts.prio } : null },
        client: { type: "select", select: opts.client ? { name: opts.client } : null },
        "Task type": { type: "multi_select", multi_select: (opts.types ?? []).map((n) => ({ name: n })) },
        "Due date": { type: "date", date: opts.due ? { start: opts.due } : null },
        Description: { type: "rich_text", rich_text: opts.desc ? [{ plain_text: opts.desc }] : [] },
      },
    } as any,
    schema,
  );
}

const NOW_ISO = "2026-10-22";

const tasks = [
  task("1", "Alpha", "To Do", { prio: "High", client: "acme", due: "2026-10-20", types: ["Bug"] }),
  task("2", "Beta login fix", "In progress", { prio: "Low", client: "globex", due: "2026-10-22" }),
  task("3", "Gamma", "Done", { prio: "High", client: "acme", due: "2026-10-01" }),
  task("4", "Delta", "completed", { client: "globex" }),
  task("5", "Epsilon", "To Do", { client: "acme", desc: "login flow" }),
];

describe("applyFilters", () => {
  it("excludes done+completed by default", () => {
    const r = applyFilters(tasks, schema, { props: {} });
    expect(r.map((t) => t.id).sort()).toEqual(["1", "2", "5"]);
  });

  it("--all includes done", () => {
    const r = applyFilters(tasks, schema, { props: {}, all: true });
    expect(r).toHaveLength(5);
  });

  it("explicit status filter includes matching done", () => {
    const r = applyFilters(tasks, schema, { props: { Status: "done" } });
    expect(r.map((t) => t.id)).toEqual(["3"]);
  });

  it("filters by client with prefix", () => {
    const r = applyFilters(tasks, schema, { props: { client: "ac" } });
    expect(r.map((t) => t.id).sort()).toEqual(["1", "5"]);
  });

  it("filters by priority", () => {
    const r = applyFilters(tasks, schema, { props: { Priority: "hi" } });
    expect(r.map((t) => t.id)).toEqual(["1"]);
  });

  it("filters by multi_select membership", () => {
    const r = applyFilters(tasks, schema, { props: { "Task type": "bug" } });
    expect(r.map((t) => t.id)).toEqual(["1"]);
  });

  it("search spans title + description", () => {
    const r = applyFilters(tasks, schema, { props: {}, search: "login" });
    expect(r.map((t) => t.id).sort()).toEqual(["2", "5"]);
  });

  it("--today keeps due<=today and drops undated", () => {
    // task 1 (2026-10-20) is in the past -> always overdue; task 5 has no due.
    const r = applyFilters(tasks, schema, { props: {}, today: true });
    const ids = r.map((t) => t.id);
    expect(ids).toContain("1");
    expect(ids).not.toContain("5");
  });
});

describe("sortByDue", () => {
  it("sorts ascending, undated last", () => {
    const open = applyFilters(tasks, schema, { props: {}, all: true });
    const sorted = sortByDue(open, schema);
    const ids = sorted.map((t) => t.id);
    // 3(10-01), 1(10-20), 2(10-22), then undated 4,5 (order preserved)
    expect(ids.slice(0, 3)).toEqual(["3", "1", "2"]);
    expect(ids.slice(3).sort()).toEqual(["4", "5"]);
  });
});

// reference NOW_ISO so lint doesn't complain if unused in some runs
void NOW_ISO;
