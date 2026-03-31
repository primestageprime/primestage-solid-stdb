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

  return ((...params: any[]) => {
    const conn = ctx.getConnection();
    if (!conn) {
      return new Promise<void>((resolve, reject) => {
        queue.push({ params, resolve, reject });
      });
    }

    // Flush any queued calls
    if (queue.length > 0) {
      const pending = queue.splice(0);
      const reducerFn = (conn.reducers as any)[reducerName];
      for (const item of pending) {
        reducerFn(...item.params).then(item.resolve, item.reject);
      }
    }

    const reducerFn = (conn.reducers as any)[reducerName];
    return reducerFn(...params);
  }) as (...params: ParamsType<RD>) => Promise<void>;
}
