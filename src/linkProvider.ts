// `useTable` and the other hooks over a link, so they resubscribe on every new
// connection. Solid 1.9, like those hooks.

import { batch, createComponent, createSignal, onCleanup, type JSX } from "solid-js";
import type { DbConnectionImpl, Identity } from "spacetimedb";
import type { Link, LinkStatus } from "./link";
import { SpacetimeDBContext, type ConnectionStatus } from "./provider";

const AS_CONNECTION_STATUS: Record<LinkStatus, ConnectionStatus> = {
  off: "disconnected",
  connecting: "connecting",
  live: "connected",
  retrying: "disconnected",
};

export interface SpacetimeLinkProviderProps {
  /** The app starts and stops it (on sign-in and sign-out); the provider only listens. */
  link: Link<DbConnectionImpl<any>>;
  children: JSX.Element;
}

export function SpacetimeLinkProvider(props: SpacetimeLinkProviderProps): JSX.Element {
  const link = props.link;
  const [status, setStatus] = createSignal(link.status());
  const [identity, setIdentity] = createSignal<Identity | undefined>(link.identity());
  const [token, setToken] = createSignal(link.token());
  onCleanup(
    link.subscribe(() =>
      batch(() => {
        setStatus(link.status());
        setIdentity(() => link.identity());
        setToken(link.token());
      })
    )
  );
  return createComponent(SpacetimeDBContext.Provider, {
    value: {
      getConnection: () => link.connection() ?? null,
      status: () => AS_CONNECTION_STATUS[status()],
      identity,
      token,
      isActive: () => status() === "live",
      isStopped: () => status() === "off",
    },
    get children() {
      return props.children;
    },
  });
}
