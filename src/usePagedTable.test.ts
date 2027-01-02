// The hook over a fake connection: what it subscribes to, and which cached rows it shows.
import { describe, test, expect } from "vitest";
import { createRoot, createComponent, createSignal } from "solid-js";
import { schema, table, t, makeQueryBuilder, and } from "spacetimedb";
import { usePagedTable } from "./usePagedTable";
import { SpacetimeDBContext, type SpacetimeDBContextValue } from "./provider";

const testSchema = schema({
  rev: table(
    { accessor: "rev", public: true },
    { id: t.u64().primaryKey(), pageId: t.u32(), version: t.u32() }
  ),
});
const tables = makeQueryBuilder(testSchema.schemaType);

interface Rev {
  pageId: number;
  version: number;
}

function fake() {
  const rows: Rev[] = [];
  const inserts: Array<() => void> = [];
  const subs: string[][] = [];
  let applied: () => void = () => {};
  const connection = {
    db: {
      rev: {
        iter: () => rows[Symbol.iterator](),
        onInsert: (cb: () => void) => inserts.push(cb),
        onDelete: () => {},
        removeOnInsert: () => {},
        removeOnDelete: () => {},
      },
    },
    subscriptionBuilder: () => {
      const builder = {
        onApplied(cb: () => void) {
          applied = cb;
          return builder;
        },
        subscribe(queries: string[]) {
          subs.push(queries);
          return { unsubscribe() {} };
        },
      };
      return builder;
    },
  };
  return {
    ctx: { getConnection: () => connection as any, isActive: () => true } as SpacetimeDBContextValue,
    subs,
    /** Rows land in the cache, then the subscription reports applied. */
    answer(...versions: Rev[]) {
      rows.push(...versions);
      applied();
    },
    insert(row: Rev) {
      rows.push(row);
      for (const cb of inserts) cb();
    },
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("usePagedTable", () => {
  test("loads a page, then the next, and shows live rows of this list only", async () => {
    const server = fake();
    const [head, setHead] = createSignal(5);
    let list!: ReturnType<typeof usePagedTable>;
    const dispose = createRoot((done) => {
      createComponent(SpacetimeDBContext.Provider, {
        value: server.ctx,
        get children() {
          list = usePagedTable({
            head,
            pageSize: 2,
            queryFor: (n) => tables.rev.where((r) => and(r.pageId.eq(1), r.version.eq(n))),
            positionOf: (r: any) => (r.pageId === 1 ? r.version : undefined),
          });
          return undefined;
        },
      });
      return done;
    });
    await settle();
    expect(server.subs.length).toBe(1);
    expect(server.subs[0].length).toBe(3);
    expect(server.subs[0][0]).toContain('"version" = 6');

    server.answer({ pageId: 1, version: 5 }, { pageId: 1, version: 4 }, { pageId: 2, version: 5 });
    await settle();
    expect(list.rows().map((r: any) => r.version)).toEqual([5, 4]);
    expect(list.hasMore()).toBe(true);

    // A row another subscription put in the cache stays out until its page is loaded.
    server.insert({ pageId: 1, version: 1 });
    await settle();
    expect(list.rows().length).toBe(2);

    list.loadMore();
    expect(server.subs[1][0]).toContain('"version" = 3');
    server.answer({ pageId: 1, version: 3 }, { pageId: 1, version: 2 });
    await settle();
    expect(list.rows().map((r: any) => r.version)).toEqual([5, 4, 3, 2]);

    // Version 6 is already watched: its row shows as it lands, and the head rising asks only for 7.
    server.insert({ pageId: 1, version: 6 });
    setHead(6);
    await settle();
    expect(server.subs[2]).toHaveLength(1);
    expect(server.subs[2][0]).toContain('"version" = 7');
    expect(list.rows().map((r: any) => r.version)).toEqual([6, 5, 4, 3, 2]);
    dispose();
  });
});
