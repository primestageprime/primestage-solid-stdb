import type { Accessor } from "solid-js";
import type { Query, TypedTableDef } from "spacetimedb";
import { useTable, type UseTableCallbacks } from "./useTable";

type Table<T extends TypedTableDef> = ReturnType<typeof useTable<T>>;

export interface SummaryThenDetail<S extends TypedTableDef, D extends TypedTableDef> {
  summaryRows: Table<S>[0];
  summaryReady: Accessor<boolean>;
  summaryStale: Accessor<boolean>;
  detailRows: Table<D>[0];
  detailReady: Accessor<boolean>;
  detailStale: Accessor<boolean>;
}

/**
 * A small summary first, the detail after it. The detail query is not sent until
 * the server has answered the summary. Subscriptions cannot trim columns or
 * limit rows, so the summary is its own narrow table, view or `where`.
 */
export function useSummaryThenDetail<S extends TypedTableDef, D extends TypedTableDef>(
  summary: Query<S>,
  detail: Query<D>,
  detailOptions?: Omit<UseTableCallbacks<any>, "enabled">
): SummaryThenDetail<S, D> {
  const [summaryRows, summaryReady, summaryStale] = useTable(summary);
  const enabled: Accessor<boolean> = summaryReady;
  const [detailRows, detailReady, detailStale] = useTable(detail, { ...detailOptions, enabled });
  return { summaryRows, summaryReady, summaryStale, detailRows, detailReady, detailStale };
}
