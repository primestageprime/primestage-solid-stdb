// useTable must coalesce row-event snapshots: the SpacetimeDB SDK fires one
// onInsert/onDelete callback per row when a subscription applies (and on bulk
// replaces), so recomputing + publishing a snapshot per event is O(n²) in
// downstream memos. These tests drive N synchronous insert events through a
// fake connection and assert the published snapshot updates O(1) times.
import { describe, test, expect } from "vitest";
import { createRoot, createComponent, createMemo, createEffect } from "solid-js";
import { schema, table, t, makeQueryBuilder } from "spacetimedb";
import { useTable } from "./useTable";
import { SpacetimeDBContext, type SpacetimeDBContextValue } from "./provider";

const testSchema = schema({
  item: table(
    { accessor: "item", public: true },
    {
      id: t.u64().primaryKey(),
      reportCode: t.string(),
      cells: t.string(),
    }
  ),
});
const tables = makeQueryBuilder(testSchema.schemaType);

interface FakeRow {
  id: bigint;
  reportCode: string;
  cells: string;
}

/** Minimal stand-in for the SDK's client-cache table handle used by useTable. */
function makeFakeTable() {
  const rows: FakeRow[] = [];
  const insertCbs: Array<(ctx: unknown, row: FakeRow) => void> = [];
  const deleteCbs: Array<(ctx: unknown, row: FakeRow) => void> = [];
  let iterCalls = 0;
  return {
    rows,
    get iterCalls() {
      return iterCalls;
    },
    iter: () => {
      iterCalls++;
      return rows[Symbol.iterator]();
    },
    onInsert: (cb: (ctx: unknown, row: FakeRow) => void) => insertCbs.push(cb),
    onDelete: (cb: (ctx: unknown, row: FakeRow) => void) => deleteCbs.push(cb),
    removeOnInsert: (cb: (ctx: unknown, row: FakeRow) => void) => {
      const i = insertCbs.indexOf(cb);
      if (i >= 0) insertCbs.splice(i, 1);
    },
    removeOnDelete: (cb: (ctx: unknown, row: FakeRow) => void) => {
      const i = deleteCbs.indexOf(cb);
      if (i >= 0) deleteCbs.splice(i, 1);
    },
    // Simulate the SDK applying a transaction: mutate the cache, then fire one
    // callback per row — exactly what applyOperations does.
    insertRows(newRows: FakeRow[]) {
      for (const r of newRows) {
        rows.push(r);
        for (const cb of [...insertCbs]) cb(undefined, r);
      }
    },
  };
}

function makeFakeCtx(fakeTable: ReturnType<typeof makeFakeTable>): {
  ctx: SpacetimeDBContextValue;
  applied: () => void;
} {
  let appliedCb: (() => void) | null = null;
  const connection = {
    db: { item: fakeTable },
    subscriptionBuilder: () => {
      const builder = {
        onApplied(cb: () => void) {
          appliedCb = cb;
          return builder;
        },
        subscribe(_sql: string) {
          return { unsubscribe() {} };
        },
      };
      return builder;
    },
  };
  return {
    ctx: {
      getConnection: () => connection as any,
      status: () => "connected" as const,
      identity: () => undefined,
      token: () => undefined,
      isActive: () => true,
    },
    applied: () => appliedCb?.(),
  };
}

/** Mount useTable under a fake provider; count downstream memo recomputes. */
function mount(query: any, fakeCtx: SpacetimeDBContextValue) {
  let rows!: () => readonly any[];
  let isReady!: () => boolean;
  let memoRuns = 0;
  const inserted: FakeRow[] = [];
  const dispose = createRoot((d) => {
    createComponent(SpacetimeDBContext.Provider, {
      value: fakeCtx,
      get children() {
        [rows, isReady] = useTable(query, {
          onInsert: (row: any) => inserted.push(row as FakeRow),
        });
        // Downstream memo that does per-row work (like the app's JSON.parse) —
        // kept hot by an effect, so it recomputes on every rows() publish.
        const parsed = createMemo(() => {
          memoRuns++;
          return rows().map((r) => JSON.parse(r.cells));
        });
        createEffect(() => parsed());
        return null;
      },
    });
    return d;
  });
  return { rows: () => rows(), isReady: () => isReady(), memoRuns: () => memoRuns, inserted, dispose };
}

const flushMicrotasks = () => new Promise<void>((r) => setTimeout(r, 0));

describe("useTable snapshot batching", () => {
  test("N synchronous insert events publish O(1) snapshots, not N", async () => {
    const N = 500;
    const fakeTable = makeFakeTable();
    const { ctx, applied } = makeFakeCtx(fakeTable);
    const m = mount(tables.item, ctx);

    applied(); // subscription applied on the (empty) cache
    await flushMicrotasks();
    const runsBeforeStorm = m.memoRuns();

    fakeTable.insertRows(
      Array.from({ length: N }, (_, i) => ({
        id: BigInt(i),
        reportCode: "SR-01a",
        cells: `["2026-01-01","${i}","$${i}"]`,
      }))
    );
    await flushMicrotasks();

    expect(m.rows().length).toBe(N); // correctness: full snapshot lands
    expect(m.inserted.length).toBe(N); // per-row user callbacks still fire
    // The whole point: downstream work is O(1) per batch, not O(N).
    expect(m.memoRuns() - runsBeforeStorm).toBeLessThanOrEqual(3);
    expect(fakeTable.iterCalls).toBeLessThanOrEqual(runsBeforeStorm + 3);

    m.dispose();
  });

  test("where-filtered query still filters and batches", async () => {
    const N = 200;
    const fakeTable = makeFakeTable();
    const { ctx, applied } = makeFakeCtx(fakeTable);
    const m = mount(
      tables.item.where((r: any) => r.reportCode.eq("SR-01a")),
      ctx
    );

    applied();
    await flushMicrotasks();
    const runsBeforeStorm = m.memoRuns();

    fakeTable.insertRows(
      Array.from({ length: N }, (_, i) => ({
        id: BigInt(i),
        reportCode: i % 2 === 0 ? "SR-01a" : "SR-01b",
        cells: `[${i}]`,
      }))
    );
    await flushMicrotasks();

    expect(m.rows().length).toBe(N / 2);
    expect(m.inserted.length).toBe(N / 2); // callback only for matching rows
    expect(m.memoRuns() - runsBeforeStorm).toBeLessThanOrEqual(3);

    m.dispose();
  });

  test("no snapshot published after dispose", async () => {
    const fakeTable = makeFakeTable();
    const { ctx, applied } = makeFakeCtx(fakeTable);
    const m = mount(tables.item, ctx);
    applied();
    await flushMicrotasks();

    // Fire an event, dispose before the microtask flushes — must not throw or
    // publish into a disposed root.
    fakeTable.insertRows([{ id: 1n, reportCode: "x", cells: "[1]" }]);
    m.dispose();
    await flushMicrotasks();
    // Nothing to assert beyond "didn't throw"; rows stays at its last value.
  });
});
