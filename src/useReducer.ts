import { createEffect, onCleanup, untrack } from "solid-js";
import { useSpacetimeDBContext } from "./provider";
import type { ParamsType } from "spacetimedb";

/**
 * Minimal structural type matching SpacetimeDB's UntypedReducerDef.
 * The full type is not exported from the SDK's public API.
 */
export interface ReducerDef {
  name: string;
  accessorName: string;
  params: any;
  paramsType: any;
}

/**
 * SolidJS hook to call a reducer on the SpacetimeDB connection.
 *
 * Returns a function that invokes the reducer. If the connection is not yet
 * active, the call is queued and will be flushed once the connection becomes
 * active.
 *
 * @param reducerDef - The reducer definition (from generated code).
 * @returns A function that calls the reducer with typed parameters.
 *
 * @example
 * ```tsx
 * const sendMessage = useReducer(reducerDefs.sendMessage);
 * sendMessage({ text: "hello" });
 * ```
 */
export function useReducer<RD extends ReducerDef>(
  reducerDef: RD
): (...params: ParamsType<RD>) => Promise<void> {
  const ctx = useSpacetimeDBContext();
  const reducerName = reducerDef.accessorName;

  // Queue for calls made before the connection is active
  const queue: Array<{
    params: any[];
    resolve: (v: void) => void;
    reject: (e: any) => void;
  }> = [];

  /** Send what was waiting, oldest first. */
  const flush = (conn: any) => {
    for (const item of queue.splice(0)) {
      conn.reducers[reducerName](...item.params).then(item.resolve, item.reject);
    }
  };
  const abandon = () => {
    for (const item of queue.splice(0)) item.reject(new Error("not connected"));
  };

  // Waiting calls go out as soon as there is a connection, without needing another call.
  createEffect(() => {
    const active = ctx.isActive();
    const stopped = ctx.isStopped?.() ?? false;
    untrack(() => {
      const conn = ctx.getConnection();
      if (stopped) abandon();
      else if (active && conn) flush(conn);
    });
  });
  onCleanup(abandon);

  return ((...params: any[]) => {
    const conn = ctx.getConnection();
    if (!conn) {
      return new Promise<void>((resolve, reject) => {
        queue.push({ params, resolve, reject });
      });
    }

    flush(conn);
    return (conn.reducers as any)[reducerName](...params);
  }) as (...params: ParamsType<RD>) => Promise<void>;
}
