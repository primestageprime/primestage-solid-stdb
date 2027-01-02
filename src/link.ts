// A SpacetimeDB connection that stays up: a fresh token for every attempt, a
// retry ladder, and another go as soon as the app is back on screen. No
// framework and no runtime imports, so any app and any test can use it.

import type { DbConnectionBuilder, DbConnectionImpl, Identity } from "spacetimedb";

/** "off" until `start()`; "live" once the server has answered. */
export type LinkStatus = "off" | "connecting" | "live" | "retrying";

export interface LinkOptions<C extends DbConnectionImpl<any>> {
  /** The app's generated builder: `() => DbConnection.builder()`. */
  builder: () => DbConnectionBuilder<C>;
  uri: string;
  db: string;
  /** Asked before every attempt, so return a fresh one. Leave out to connect anonymously. */
  token?: () => Promise<string | undefined>;
  /** Subscribed on each connection; "live" then waits for the answer. */
  tables?: readonly unknown[];
  retryMs?: readonly number[];
  /** Getting a token and connecting may take this long before the attempt is dropped and retried. */
  attemptTimeoutMs?: number;
  /** Calls `wake` when the app is back on screen; returns how to stop. `false` turns it off. */
  onReturn?: ((wake: () => void) => () => void) | false;
}

export interface Link<C> {
  /** Connect, and keep connecting until `stop()`. Calling it again starts over. */
  start(): void;
  /** Disconnect and forget the session: on sign-out. */
  stop(): void;
  /** Don't wait out a retry delay. */
  reconnectNow(): void;
  status(): LinkStatus;
  /** Why the last attempt failed; cleared once live. */
  lastError(): string | undefined;
  /** For reducer calls; undefined unless live. */
  connection(): C | undefined;
  identity(): Identity | undefined;
  /** The token the server handed back; an anonymous app saves it to stay the same person. */
  token(): string | undefined;
  /** Told after every change of the above. Returns how to stop. */
  subscribe(listener: () => void): () => void;
  /** Told of each new connection, to subscribe to more, and of `stop()` (undefined). Returns how to stop. */
  onConnection(watcher: (connection: C | undefined) => void): () => void;
}

export const DEFAULT_RETRY_MS: readonly number[] = [1_000, 5_000, 15_000, 60_000];
const DEFAULT_ATTEMPT_TIMEOUT_MS = 30_000;

type Listening = Pick<EventTarget, "addEventListener" | "removeEventListener">;

/** The default `onReturn`: the page shows again, or the network comes back. */
export function onReturnToScreen(
  wake: () => void,
  page: (Listening & { readonly visibilityState?: string }) | undefined = globalThis.document,
  view: Listening | undefined = globalThis.window
): () => void {
  const shown = () => {
    if (page?.visibilityState === "visible") wake();
  };
  page?.addEventListener("visibilitychange", shown);
  view?.addEventListener("online", wake);
  return () => {
    page?.removeEventListener("visibilitychange", shown);
    view?.removeEventListener("online", wake);
  };
}

/** A table or view handle that can say its rows changed. */
export interface Watched {
  onInsert(listener: () => void): void;
  onDelete(listener: () => void): void;
  /** Only tables with a primary key have it. */
  onUpdate?(listener: () => void): void;
}

/** A row changed in place arrives as an update, so all three must be heard. */
export function onChange(views: readonly Watched[], changed: () => void): void {
  for (const view of views) {
    view.onInsert(changed);
    view.onDelete(changed);
    view.onUpdate?.(changed);
  }
}

export function createLink<C extends DbConnectionImpl<any>>(options: LinkOptions<C>): Link<C> {
  const retryMs = options.retryMs ?? DEFAULT_RETRY_MS;
  const timeoutMs = options.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  const onReturn = options.onReturn ?? onReturnToScreen;
  const listeners = new Set<() => void>();
  const watchers = new Set<(connection: C | undefined) => void>();

  let status: LinkStatus = "off";
  let lastError: string | undefined;
  let conn: C | undefined;
  let identity: Identity | undefined;
  let token: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let unwatch: (() => void) | undefined;
  /** Bumped by every drop, so callbacks of an older attempt are ignored. */
  let generation = 0;

  const set = (next: LinkStatus) => {
    status = next;
    for (const listener of listeners) listener();
  };

  const drop = () => {
    generation++;
    clearTimeout(timer);
    conn?.disconnect();
    conn = undefined;
  };

  const retry = (why: string) => {
    drop();
    lastError = why;
    timer = setTimeout(() => void open(), retryMs[Math.min(failures, retryMs.length - 1)]);
    failures++;
    set("retrying");
  };

  async function open(): Promise<void> {
    drop();
    const mine = generation;
    const current = () => mine === generation;
    const fail = (why: string) => {
      if (current()) retry(why);
    };
    const live = () => {
      failures = 0;
      lastError = undefined;
      set("live");
    };
    timer = setTimeout(() => fail("timed out"), timeoutMs);
    set(failures ? "retrying" : "connecting");
    try {
      const fresh = await options.token?.();
      if (!current()) return;
      conn = options
        .builder()
        .withUri(options.uri)
        .withDatabaseName(options.db)
        .withToken(fresh)
        .onConnect((c: any, who: Identity, issued: string) => {
          if (!current()) return;
          // Connected: a large first subscription may take as long as it takes.
          clearTimeout(timer);
          identity = who;
          token = issued;
          if (options.tables?.length) {
            c.subscriptionBuilder()
              .onApplied(() => {
                if (current()) live();
              })
              .onError(() => fail("subscription refused"))
              .subscribe(options.tables);
          } else live();
          for (const watcher of watchers) watcher(c);
        })
        .onConnectError((_ctx: unknown, error: Error) => fail(error.message))
        .onDisconnect((_ctx: unknown, error?: Error) => fail(error?.message ?? "disconnected"))
        .build();
    } catch (error) {
      fail((error as Error).message);
    }
  }

  const reconnectNow = () => {
    if (status === "retrying") void open();
  };

  return {
    start() {
      failures = 0;
      if (onReturn) unwatch ??= onReturn(reconnectNow);
      void open();
    },
    stop() {
      unwatch?.();
      unwatch = undefined;
      drop();
      failures = 0;
      lastError = identity = token = undefined;
      for (const watcher of watchers) watcher(undefined);
      set("off");
    },
    reconnectNow,
    status: () => status,
    lastError: () => lastError,
    connection: () => (status === "live" ? conn : undefined),
    identity: () => identity,
    token: () => token,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    onConnection(watcher) {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
  };
}
