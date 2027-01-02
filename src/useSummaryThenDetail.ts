import type { Accessor } from "solid-js";
import type { Query, TypedTableDef } from "spacetimedb";
import { useTable, type UseTableCallbacks } from "./useTable";

/**
 * A small summary first, the detail after it. The detail query is not sent until
 * the server has answered the summary. Subscriptions cannot trim columns or
 * limit rows, so the summary is its own narrow table, view or `where`.
 */
export function useSummaryThenDetail<S extends TypedTableDef, D extends TypedTableDef>(
  summary: Query<S>,
  detail: Query<D>,
  detailOptions?: Omit<UseTableCallbacks<any>, "enabled">
) {
  const [summaryRows, summaryReady, summaryStale] = useTable(summary);
  const enabled: Accessor<boolean> = summaryReady;
  const [detailRows, detailReady, detailStale] = useTable(detail, { ...detailOptions, enabled });
  return { summaryRows, summaryReady, summaryStale, detailRows, detailReady, detailStale };
}
