import { createEffect, createSignal, onCleanup, untrack, type Accessor } from "solid-js";
import { toSql, getQueryAccessorName } from "spacetimedb";
import type { Query, TypedTableDef, InferTypeOfRow } from "spacetimedb";
import { useSpacetimeDBContext } from "./provider";
import { createPager, watchEnd, type Pager, type PagerState } from "./pager";

type Row<T extends TypedTableDef> = InferTypeOfRow<T["columns"]>;

export interface PagedTableOptions<T extends TypedTableDef> {
  /** The list's newest position (for example a page's head version). The list is numbered 1..head. */
  head: Accessor<number | undefined>;
  /** The exact-match query for one position, over an index on (list, position). */
  queryFor: (position: number) => Query<T>;
  /** A row's position in this list; undefined when the row belongs to another list. */
  positionOf: (row: Row<T>) => number | undefined;
  pageSize?: number;
}

export interface PagedTable<Row> {
  rows: Accessor<readonly Row[]>;
  state: Accessor<PagerState>;
  hasMore: () => boolean;
  isReady: () => boolean;
  loadMore: () => void;
  reach: (position: number) => void;
  /** Ref for an element after the last row. */
  end: (element: Element) => void;
}

const DEFAULT_PAGE_SIZE = 50;
const EMPTY: PagerState = { head: 0, lowest: 0, loading: false, ready: false, hasMore: false, failed: false };

/**
 * A list a page at a time, newest first, live. Put `end` on an element after the last row and the next page loads
 * as the reader nears it.
 *
 * @example
 * ```tsx
 * const history = usePagedTable({
 *   head: () => page().headVersion,
 *   queryFor: (n) => tables.page_revision.where((r) => and(r.pageId.eq(id), r.version.eq(n))),
 *   positionOf: (r) => (r.pageId === id ? r.version : undefined),
 * });
 * <For each={history.rows()}>{...}</For>
 * <div ref={history.end} />
 * ```
 * Give a new component per list: `queryFor` and `positionOf` are read once.
 */
export function usePagedTable<T extends TypedTableDef>(options: PagedTableOptions<T>): PagedTable<Row<T>> {
  const ctx = useSpacetimeDBContext();
  const [rows, setRows] = createSignal<readonly Row<T>[]>([]);
  const [state, setState] = createSignal<PagerState>(EMPTY);
  let pager: Pager | undefined;
  let endWatch: ReturnType<typeof watchEnd> | undefined;
  let endElement: Element | undefined;

  createEffect(() => {
    const connection = ctx.getConnection();
    if (!ctx.isActive() || !connection) return;

    const accessor = getQueryAccessorName(untrack(() => options.queryFor(1)));
    const table = (connection.db as any)[accessor];
    if (!table) return;

    let disposed = false;
    let queued = false;
    const publish = () => {
      queued = false;
      if (disposed) return;
      const { lowest } = pager!.state();
      const inList: [number, Row<T>][] = [];
      for (const row of table.iter() as Iterable<Row<T>>) {
        const at = options.positionOf(row);
        // Other subscriptions share the client cache: keep only what this list has loaded.
        // No upper bound: a row past the head is the new one, here before the head is read.
        if (at !== undefined && lowest > 0 && at >= lowest) inList.push([at, row]);
      }
      setRows(inList.sort((a, b) => b[0] - a[0]).map(([, row]) => row));
    };
    // One snapshot per burst of row callbacks, as in useTable.
    const schedule = () => {
      if (queued) return;
      queued = true;
      queueMicrotask(publish);
    };

    pager = createPager({
      pageSize: options.pageSize ?? DEFAULT_PAGE_SIZE,
      queryFor: (n) => toSql(options.queryFor(n)),
      subscribe: (queries, applied, failed) => {
        const builder = connection.subscriptionBuilder().onApplied(() => {
          applied();
          schedule();
        });
        builder.onError?.(() => failed());
        const subscription = builder.subscribe(queries);
        return () => subscription.unsubscribe();
      },
      changed: (next) => {
        const arrived = !next.loading && next.ready && !next.failed;
        setState(next);
        if (arrived) queueMicrotask(() => endWatch?.recheck());
      },
    });

    table.onInsert(schedule);
    table.onDelete(schedule);
    table.onUpdate?.(schedule);

    createEffect(() => {
      const head = options.head();
      if (head !== undefined) untrack(() => pager!.head(head));
    });

    onCleanup(() => {
      disposed = true;
      pager?.dispose();
      pager = undefined;
      table.removeOnInsert(schedule);
      table.removeOnDelete(schedule);
      table.removeOnUpdate?.(schedule);
    });
  });

  onCleanup(() => endWatch?.stop());

  return {
    rows,
    state,
    hasMore: () => state().hasMore,
    isReady: () => state().ready,
    loadMore: () => pager?.more(),
    reach: (position: number) => pager?.reach(position),
    /** Ref for an element after the last row. */
    end: (element: Element) => {
      if (element === endElement || typeof IntersectionObserver === "undefined") return;
      endWatch?.stop();
      endElement = element;
      endWatch = watchEnd(element, () => pager?.more());
    },
  };
}
