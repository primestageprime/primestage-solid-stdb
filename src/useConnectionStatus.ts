import type { Accessor } from "solid-js";
import { useSpacetimeDBContext, type ConnectionStatus } from "./provider";

/**
 * SolidJS hook returning the current connection status as a reactive signal.
 *
 * @returns Accessor for "connecting" | "connected" | "disconnected"
 *
 * @example
 * ```tsx
 * const status = useConnectionStatus();
 * <p>Status: {status()}</p>
 * ```
 */
export function useConnectionStatus(): Accessor<ConnectionStatus> {
  const ctx = useSpacetimeDBContext();
  return ctx.status;
}
