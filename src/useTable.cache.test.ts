// Saved rows show first and are marked stale; only the subscription's own answer
// replaces them.
import { describe, test, expect } from "vitest";
import { createRoot, createComponent, createSignal } from "solid-js";
import { schema, table, t, makeQueryBuilder } from "spacetimedb";
import { useTable } from "./useTable";
import { useSummaryThenDetail } from "./useSummaryThenDetail";
import { SpacetimeDBContext, type SpacetimeDBContextValue } from "./provider";
import { clearDeviceCache, openDeviceCache } from "./deviceCache";
import { memoryStorage } from "./testStorage";

const testSchema = schema({
  item: table({ accessor: "item", public: true }, { id: t.u64().primaryKey(), name: t.string() }),
  note: table({ accessor: "note", public: true }, { id: t.u64().primaryKey(), text: t.string() }),
});
const tables = makeQueryBuilder(testSchema.schemaType);

const TOKEN = `h.${btoa(JSON.stringify({ iss: "stdb", sub: "amy" }))}.s`;

/** A connection whose server answers when the test says so. */
function fakeServer(storage: Storage) {
  const rows: Record<string, any[]> = { item: [], note: [] };
  const inserts: Record<string, Array<(c: unknown, r: any) => void>> = { item: [], note: [] };
  const answers = new Map<string, { applied: () => void; refused: () => void }>();
  const handle = (name: string) => ({
    iter: () => rows[name][Symbol.iterator](),
    onInsert: (cb: any) => inserts[name].push(cb),
    onDelete: () => {},
    removeOnInsert: () => {},
    removeOnDelete: () => {},
  });
  const connection = {
    db: { item: handle("item"), note: handle("note") },
    subscriptionBuilder: () => {
      let applied = () => {};
      let refused = () => {};
      const builder = {
        onApplied: (cb: () => void) => ((applied = cb), builder),
        onError: (cb: () => void) => ((refused = cb), builder),
        subscribe: (sql: string) => {
          answers.set(sql.includes("note") ? "note" : "item", { applied, refused });
          return { unsubscribe() {} };
        },
      };
      return builder;
    },
  };
  const cache = openDeviceCache({ token: TOKEN, storage });
  const [active, setActive] = createSignal(false);
  const ctx: SpacetimeDBContextValue = {
    getConnection: () => connection as any,
    status: () => "connected",
    identity: () => undefined,
    token: () => TOKEN,
    isActive: active,
    deviceCache: () => cache,
  };
  return {
    ctx,
    connect: () => setActive(true),
    asked: (name: string) => answers.has(name),
    answer: (name: string) => answers.get(name)!.applied(),
    refuse: (name: string) => answers.get(name)!.refused(),
    arrive(name: string, row: any) {
      rows[name].push(row);
      for (const cb of inserts[name]) cb(undefined, row);
    },
  };
}

function mount<T>(ctx: SpacetimeDBContextValue, hook: () => T) {
  let value!: T;
  const dispose = createRoot((d) => {
    createComponent(SpacetimeDBContext.Provider, {
      value: ctx,
      get children() {
        value = hook();
        return null;
      },
    });
    return d;
  });
  return { value, dispose };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** One full visit that sees `names`, leaving them saved. */
async function visit(storage: Storage, names: string[]) {
  const server = fakeServer(storage);
  const m = mount(server.ctx, () => useTable(tables.item));
  server.connect();
  names.forEach((name, i) => server.arrive("item", { id: BigInt(i), name }));
  server.answer("item");
  await tick();
  m.dispose();
}

const names = (rows: readonly any[]) => rows.map((r) => r.name);

describe("useTable with a device cache", () => {
  test("a first visit has nothing saved and is not stale", () => {
    const server = fakeServer(memoryStorage());
    const m = mount(server.ctx, () => useTable(tables.item));
    const [rows, isReady, isStale] = m.value;
    expect([rows(), isReady(), isStale()]).toEqual([[], false, false]);
  });

  test("a second visit shows saved rows before the server, until it answers", async () => {
    const storage = memoryStorage();
    await visit(storage, ["a", "b"]);
    const server = fakeServer(storage);
    const inserted: any[] = [];
    const m = mount(server.ctx, () => useTable(tables.item, { onInsert: (r: any) => inserted.push(r) }));
    const [rows, isReady, isStale] = m.value;
    expect(names(rows())).toEqual(["a", "b"]);
    expect([isReady(), isStale(), inserted.length]).toEqual([false, true, 0]);

    server.connect();
    // Rows arriving ahead of the answer must not replace the saved ones with a part.
    server.arrive("item", { id: 9n, name: "c" });
    await tick();
    expect(names(rows())).toEqual(["a", "b"]);

    server.answer("item");
    expect(names(rows())).toEqual(["c"]);
    expect([isReady(), isStale()]).toEqual([true, false]);
    m.dispose();
  });

  test("an empty answer clears the saved rows, now and next time", async () => {
    const storage = memoryStorage();
    await visit(storage, ["a"]);
    await visit(storage, []);
    const m = mount(fakeServer(storage).ctx, () => useTable(tables.item));
    expect(m.value[0]()).toEqual([]);
    expect(m.value[2]()).toBe(true);
  });

  test("a refused subscription drops the saved rows", async () => {
    const storage = memoryStorage();
    await visit(storage, ["a"]);
    const server = fakeServer(storage);
    const m = mount(server.ctx, () => useTable(tables.item));
    server.connect();
    server.refuse("item");
    expect(m.value[0]()).toEqual([]);
    expect(m.value[2]()).toBe(false);
    expect(storage.length).toBe(0);
  });

  test("signing out leaves nothing, even with a save still waiting", async () => {
    const storage = memoryStorage();
    const server = fakeServer(storage);
    const m = mount(server.ctx, () => useTable(tables.item));
    server.connect();
    server.arrive("item", { id: 1n, name: "a" });
    server.answer("item");
    await tick();
    clearDeviceCache(storage);
    m.dispose();
    const next = mount(fakeServer(storage).ctx, () => useTable(tables.item));
    expect(next.value[0]()).toEqual([]);
    expect(next.value[2]()).toBe(false);
  });

  test("the detail is asked for only after the summary is answered", async () => {
    const server = fakeServer(memoryStorage());
    const m = mount(server.ctx, () => useSummaryThenDetail(tables.item, tables.note));
    server.connect();
    expect([server.asked("item"), server.asked("note")]).toEqual([true, false]);
    server.answer("item");
    expect(server.asked("note")).toBe(true);
    server.arrive("note", { id: 1n, text: "t" });
    server.answer("note");
    await tick();
    expect(m.value.detailRows().length).toBe(1);
    expect(m.value.detailReady()).toBe(true);
    m.dispose();
  });
});
