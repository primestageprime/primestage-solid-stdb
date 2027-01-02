import { describe, test, expect, vi } from "vitest";
import { createRoot, createComponent } from "solid-js";
import { schema, table, t, makeQueryBuilder } from "spacetimedb";
import { createLink } from "./link";
import { SpacetimeLinkProvider } from "./linkProvider";
import { useLink } from "./solid";
import { useTable } from "./useTable";
import { useReducer } from "./useReducer";
import { useConnectionStatus } from "./useConnectionStatus";
import { fakeBuilders } from "./testLink";

const testSchema = schema({
  item: table({ accessor: "item", public: true }, { id: t.u64().primaryKey(), name: t.string() }),
});
const tables = makeQueryBuilder(testSchema.schemaType);

/** Give the latest attempt a table of `names`, then connect it. */
function serve(attempt: any, names: string[]) {
  const rows = names.map((name, i) => ({ id: BigInt(i), name }));
  const handle = {
    iter: () => rows[Symbol.iterator](),
    onInsert() {},
    onDelete() {},
    removeOnInsert() {},
    removeOnDelete() {},
  };
  const subscribed: string[] = [];
  let applied = () => {};
  const builder = {
    onApplied: (cb: () => void) => ((applied = cb), builder),
    onError: () => builder,
    subscribe: (sql: string) => (subscribed.push(sql), { unsubscribe() {} }),
  };
  Object.assign(attempt.connection, { db: { item: handle }, subscriptionBuilder: () => builder });
  attempt.connect();
  return { subscribed, apply: () => applied() };
}

const setup = () => {
  const server = fakeBuilders();
  const link = createLink<any>({ builder: server.builder, uri: "u", db: "d", onReturn: false });
  return { server, link };
};

describe("useLink", () => {
  test("follows the link until its owner is disposed", async () => {
    vi.useFakeTimers();
    const { server, link } = setup();
    let seen!: ReturnType<typeof useLink<any>>;
    const dispose = createRoot((done) => ((seen = useLink(link)), done));
    link.start();
    expect(seen.status()).toBe("connecting");
    await vi.advanceTimersByTimeAsync(0);
    server.last().connect();
    expect([seen.status(), seen.connection()]).toEqual(["live", server.last().connection]);
    server.last().drop("gone");
    expect([seen.status(), seen.lastError(), seen.connection()]).toEqual(["retrying", "gone", undefined]);
    dispose();
    link.stop();
    expect(seen.status()).toBe("retrying");
    vi.useRealTimers();
  });
});

describe("SpacetimeLinkProvider", () => {
  test("useTable subscribes again on each new connection and shows its rows", async () => {
    vi.useFakeTimers();
    const { server, link } = setup();
    let rows!: () => readonly any[];
    let status!: () => string;
    const dispose = createRoot((done) => {
      createComponent(SpacetimeLinkProvider, {
        link,
        get children() {
          [rows] = useTable(tables.item);
          status = useConnectionStatus();
          return null;
        },
      });
      return done;
    });
    expect(status()).toBe("disconnected");
    link.start();
    await vi.advanceTimersByTimeAsync(0);
    const first = serve(server.last(), ["a"]);
    first.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect([status(), rows().map((r) => r.name)]).toEqual(["connected", ["a"]]);

    server.last().drop();
    expect(status()).toBe("disconnected");
    await vi.advanceTimersByTimeAsync(1_000);
    const second = serve(server.last(), ["a", "b"]);
    second.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(second.subscribed).toHaveLength(1);
    expect(rows().map((r) => r.name)).toEqual(["a", "b"]);
    dispose();
    link.stop();
    vi.useRealTimers();
  });
});

describe("useReducer over a link", () => {
  const reducer = { name: "add", accessorName: "add", params: {}, paramsType: {} };
  const mountReducer = () => {
    const { server, link } = setup();
    let add!: (...p: any[]) => Promise<void>;
    const dispose = createRoot((done) => {
      createComponent(SpacetimeLinkProvider, {
        link,
        get children() {
          add = useReducer(reducer) as typeof add;
          return null;
        },
      });
      return done;
    });
    return { server, link, dispose, add: (...p: any[]) => add(...p) };
  };

  test("a call made while offline is sent once, when the link comes back", async () => {
    vi.useFakeTimers();
    const s = mountReducer();
    s.link.start();
    await vi.advanceTimersByTimeAsync(0);
    s.server.last().fail("no");
    const calls: unknown[] = [];
    let done = false;
    void s.add("x").then(() => (done = true));
    await vi.advanceTimersByTimeAsync(1_000);
    Object.assign(s.server.last().connection, { reducers: { add: async (p: unknown) => void calls.push(p) } });
    s.server.last().connect();
    await vi.advanceTimersByTimeAsync(0);
    expect([calls, done]).toEqual([["x"], true]);
    s.dispose();
    s.link.stop();
    vi.useRealTimers();
  });

  test("stopping rejects what was still waiting, so it is not sent after the next sign-in", async () => {
    vi.useFakeTimers();
    const s = mountReducer();
    s.link.start();
    const waiting = s.add("x").catch((e: Error) => e.message);
    s.link.stop();
    expect(await waiting).toBe("not connected");
    const calls: unknown[] = [];
    s.link.start();
    await vi.advanceTimersByTimeAsync(0);
    Object.assign(s.server.last().connection, { reducers: { add: async (p: unknown) => void calls.push(p) } });
    s.server.last().connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([]);
    s.dispose();
    s.link.stop();
    vi.useRealTimers();
  });
});
