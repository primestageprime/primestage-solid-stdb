import type { Accessor } from "solid-js";
import type { Identity } from "spacetimedb";
import { useSpacetimeDBContext } from "./provider";

/**
 * SolidJS hook returning the current connection's identity as a reactive signal.
 *
 * @returns Accessor for the current Identity, or undefined if not yet connected.
 *
 * @example
 * ```tsx
 * const identity = useIdentity();
 * <Show when={identity()}>
 *   <p>Connected as {identity()!.toHexString()}</p>
 * </Show>
 * ```
 */
export function useIdentity(): Accessor<Identity | undefined> {
  const ctx = useSpacetimeDBContext();
  return ctx.identity;
}
