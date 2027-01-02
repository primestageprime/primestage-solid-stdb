// A link as Solid signals. Only `createSignal` and `onCleanup`, which Solid 1.9
// and Solid 2 both have, so one build serves both.

import { createSignal, onCleanup, type Accessor } from "solid-js";
import type { Link, LinkStatus } from "./link";

export interface LinkSignals<C> {
  status: Accessor<LinkStatus>;
  lastError: Accessor<string | undefined>;
  /** Undefined unless live; changes with every new connection. */
  connection: Accessor<C | undefined>;
}

export function useLink<C>(link: Link<C>): LinkSignals<C> {
  // `ownedWrite` lets Solid 2 take a write while a component is being set up
  // (a `start()` in its body); Solid 1 ignores it.
  const options = { ownedWrite: true } as {};
  const [status, setStatus] = createSignal<LinkStatus>(link.status(), options);
  const [lastError, setLastError] = createSignal(link.lastError(), options);
  const [connection, setConnection] = createSignal(link.connection(), options);
  onCleanup(
    link.subscribe(() => {
      setStatus(() => link.status());
      setLastError(() => link.lastError());
      setConnection(() => link.connection());
    })
  );
  return { status, lastError, connection };
}
