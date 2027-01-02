import { createSignal, createEffect, onCleanup, batch, untrack, type Accessor } from "solid-js";
import { useSpacetimeDBContext } from "./provider";
import {
  getQueryAccessorName,
  getQueryWhereClause,
  evaluateBooleanExpr,
  toSql,
} from "spacetimedb";
import type { Query, TypedTableDef, InferTypeOfRow } from "spacetimedb";

/** Flatten intersection types for better IDE display. */
type Prettify<T> = { [K in keyof T]: T[K] } & {};

/** Extract the row type from a TypedTableDef. */
type RowType<T extends TypedTableDef> = Prettify<InferTypeOfRow<T["columns"]>>;

export interface UseTableCallbacks<Row> {
  onInsert?: (row: Row) => void;
  onDelete?: (row: Row) => void;
  onUpdate?: (oldRow: Row, newRow: Row) => void;
  /** Subscribe only once this is true (for detail that follows a summary). */
  enabled?: Accessor<boolean>;
}

/** Names and types of a table's columns, so a changed schema misses the cache. */
const columnsOf = (query: any): string => {
  const cols = (query.table ?? query).cols ?? {};
  return JSON.stringify(
    Object.entries(cols).map(([name, col]: [string, any]) => [name, col.spacetimeType]),
    (_k, v) => (typeof v === "bigint" ? String(v) : v)
  );
};

const SAVE_DELAY_MS = 250;

/**
 * SolidJS hook to subscribe to a SpacetimeDB table and receive live updates.
 *
 * @param query - A query builder expression (table reference or filtered query).
 * @param callbacks - Optional callbacks for row insert, delete, and update events.
 * @returns [rows, isReady, isStale]. `isReady` means the server has answered.
 * `isStale` means the rows are the ones saved on this device last visit (the
 * provider's `deviceCache`); they are replaced when the server answers.
 *
 * @example
 * ```tsx
 * const [rows, isReady] = useTable(tables.user);
 * const [onlineUsers, isReady] = useTable(
 *   tables.user.where(r => r.online.eq(true)),
 *   { onInsert: (row) => console.log('New user:', row) }
 * );
 * ```
 */
export function useTable<TableDef extends TypedTableDef>(
  query: Query<TableDef>,
  callbacks?: UseTableCallbacks<RowType<TableDef>>
): [Accessor<readonly RowType<TableDef>[]>, Accessor<boolean>, Accessor<boolean>] {
  const ctx = useSpacetimeDBContext();
  const accessorName = getQueryAccessorName(query);
  const whereExpr = getQueryWhereClause(query);
  const querySql = toSql(query);

  const cacheKey = `${querySql}\n${columnsOf(query)}`;
  const cacheNow = () => ctx.deviceCache?.(accessorName);
  const saved = cacheNow()?.read(cacheKey) as RowType<TableDef>[] | undefined;

  const [rows, setRows] = createSignal<readonly RowType<TableDef>[]>(saved ?? []);
  const [isReady, setIsReady] = createSignal(false);
  const [isStale, setIsStale] = createSignal(saved !== undefined);

  // Saves are debounced, and flushed when the component goes away.
  let pending: readonly RowType<TableDef>[] | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flushSave = () => {
    clearTimeout(timer);
    timer = undefined;
    if (pending) cacheNow()?.write(cacheKey, pending);
    pending = undefined;
  };
  const save = (snapshot: readonly RowType<TableDef>[]) => {
    if (!cacheNow()) return;
    pending = snapshot;
    timer ??= setTimeout(flushSave, SAVE_DELAY_MS);
  };
  onCleanup(flushSave);

  const computeSnapshot = (): readonly RowType<TableDef>[] => {
    const connection = ctx.getConnection();
    if (!connection) return [];
    const table = (connection.db as any)[accessorName];
    if (!table) return [];
    const allRows = Array.from(table.iter()) as RowType<TableDef>[];
    if (whereExpr) {
      return allRows.filter((row: any) => evaluateBooleanExpr(whereExpr, row));
    }
    return allRows;
  };

  // Subscribe to the table when connected
  createEffect(() => {
    const connection = ctx.getConnection();
    const active = ctx.isActive();

    if (!active || !connection) return;
    if (callbacks?.enabled && !callbacks.enabled()) return;

    // The SDK fires one row callback per row — including the initial
    // subscription apply and bulk replaces, where thousands arrive in one
    // synchronous burst. Publishing a fresh snapshot per callback makes every
    // downstream memo rerun per row (O(n²)). Instead, coalesce: schedule ONE
    // snapshot per microtask, after the whole burst has been applied.
    let disposed = false;
    let snapshotQueued = false;
    let applied = false;
    const publish = () => {
      // Saved rows stay until this subscription has its own full answer.
      if (!applied && untrack(isStale)) return;
      const snapshot = computeSnapshot();
      setRows(snapshot);
      if (applied) save(snapshot);
    };
    const scheduleSnapshot = () => {
      if (snapshotQueued) return;
      snapshotQueued = true;
      queueMicrotask(() => {
        snapshotQueued = false;
        if (disposed) return;
        publish();
      });
    };

    // Set up subscription
    const builder = connection
      .subscriptionBuilder()
      .onApplied(() => {
        applied = true;
        // Fresh rows replace saved ones in the same update that marks them fresh.
        batch(() => {
          if (untrack(isStale)) {
            publish();
            setIsStale(false);
          }
          setIsReady(true);
        });
        scheduleSnapshot();
      });
    builder.onError?.(() => {
      // Refused: saved rows may be ones this identity can no longer see.
      pending = undefined;
      cacheNow()?.drop(cacheKey);
      if (untrack(isStale)) {
        batch(() => {
          setRows([]);
          setIsStale(false);
        });
      }
    });
    const subscription = builder.subscribe(querySql);

    // Listen for row changes
    const table = (connection.db as any)[accessorName];
    if (!table) return;

    const onInsert = (_ctx: any, row: any) => {
      if (whereExpr && !evaluateBooleanExpr(whereExpr, row)) return;
      callbacks?.onInsert?.(row);
      scheduleSnapshot();
    };

    const onDelete = (_ctx: any, row: any) => {
      if (whereExpr && !evaluateBooleanExpr(whereExpr, row)) return;
      callbacks?.onDelete?.(row);
      scheduleSnapshot();
    };

    const onUpdate = (_ctx: any, oldRow: any, newRow: any) => {
      if (whereExpr) {
        const oldIn = evaluateBooleanExpr(whereExpr, oldRow);
        const newIn = evaluateBooleanExpr(whereExpr, newRow);
        if (!oldIn && !newIn) return;
        if (oldIn && !newIn) callbacks?.onDelete?.(oldRow);
        else if (!oldIn && newIn) callbacks?.onInsert?.(newRow);
        else callbacks?.onUpdate?.(oldRow, newRow);
      } else {
        callbacks?.onUpdate?.(oldRow, newRow);
      }
      scheduleSnapshot();
    };

    table.onInsert(onInsert);
    table.onDelete(onDelete);
    table.onUpdate?.(onUpdate);

    onCleanup(() => {
      disposed = true;
      subscription.unsubscribe();
      table.removeOnInsert(onInsert);
      table.removeOnDelete(onDelete);
      table.removeOnUpdate?.(onUpdate);
    });
  });

  return [rows, isReady, isStale];
}
