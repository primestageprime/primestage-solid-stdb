import { createSignal, createEffect, onCleanup, type Accessor } from "solid-js";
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
}

/**
 * SolidJS hook to subscribe to a SpacetimeDB table and receive live updates.
 *
 * @param query - A query builder expression (table reference or filtered query).
 * @param callbacks - Optional callbacks for row insert, delete, and update events.
 * @returns A tuple of [rows accessor, isReady accessor].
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
): [Accessor<readonly RowType<TableDef>[]>, Accessor<boolean>] {
  const ctx = useSpacetimeDBContext();
  const accessorName = getQueryAccessorName(query);
  const whereExpr = getQueryWhereClause(query);
  const querySql = toSql(query);

  const [rows, setRows] = createSignal<readonly RowType<TableDef>[]>([]);
  const [isReady, setIsReady] = createSignal(false);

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

    // Set up subscription
    const handle = connection
      .subscriptionBuilder()
      .onApplied(() => {
        setIsReady(true);
        setRows(computeSnapshot());
      })
      .subscribe(querySql);

    // Listen for row changes
    const table = (connection.db as any)[accessorName];
    if (!table) return;

    const onInsert = (_ctx: any, row: any) => {
      if (whereExpr && !evaluateBooleanExpr(whereExpr, row)) return;
      callbacks?.onInsert?.(row);
      setRows(computeSnapshot());
    };

    const onDelete = (_ctx: any, row: any) => {
      if (whereExpr && !evaluateBooleanExpr(whereExpr, row)) return;
      callbacks?.onDelete?.(row);
      setRows(computeSnapshot());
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
      setRows(computeSnapshot());
    };

    table.onInsert(onInsert);
    table.onDelete(onDelete);
    table.onUpdate?.(onUpdate);

    onCleanup(() => {
      handle.unsubscribe();
      table.removeOnInsert(onInsert);
      table.removeOnDelete(onDelete);
      table.removeOnUpdate?.(onUpdate);
    });
  });

  return [rows, isReady];
}
