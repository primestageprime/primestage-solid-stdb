import { createContext, useContext, createSignal, onCleanup, type JSX } from "solid-js";
import {
  DbConnectionBuilder,
  DbConnectionImpl,
} from "spacetimedb";
import type { Identity } from "spacetimedb";
import {
  clearDeviceCache,
  openDeviceCache,
  type DeviceCache,
  type DeviceCacheOptions,
} from "./deviceCache";

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

export interface SpacetimeDBContextValue {
  getConnection: () => DbConnectionImpl<any> | null;
  status: () => ConnectionStatus;
  identity: () => Identity | undefined;
  token: () => string | undefined;
  isActive: () => boolean;
  /** The app has disconnected on purpose (sign-out): waiting calls are dropped. */
  isStopped?: () => boolean;
  /** Rows saved on this device for the current identity, when the app turned it on. */
  deviceCache?: (table: string) => DeviceCache | undefined;
}

// Exported so tests can provide a fake connection without a real websocket.
export const SpacetimeDBContext = createContext<SpacetimeDBContextValue>();

export function useSpacetimeDBContext(): SpacetimeDBContextValue {
  const ctx = useContext(SpacetimeDBContext);
  if (!ctx) {
    throw new Error(
      "useSpacetimeDBContext must be used within a SpacetimeDbProvider. " +
        "Did you forget to add a <SpacetimeDbProvider> to your component tree?"
    );
  }
  return ctx;
}

export interface SpacetimeDbProviderProps {
  connectionBuilder: DbConnectionBuilder<any>;
  children: JSX.Element;
  /**
   * Keep each table's last rows on this device, so a second visit shows them
   * (marked stale) before the server answers. Off by default. An app that turns
   * it on calls `clearDeviceCache()` when the person signs out.
   */
  deviceCache?: boolean | DeviceCacheOptions;
}

/**
 * SolidJS context provider for SpacetimeDB connections.
 *
 * Builds a connection from the provided DbConnectionBuilder, tracks connection
 * status, identity, and token reactively, and exposes them via context.
 *
 * @example
 * ```tsx
 * const builder = DbConnection.builder()
 *   .withUri("http://localhost:3000")
 *   .withDatabaseName("my_db")
 *   .withToken(savedToken);
 *
 * <SpacetimeDbProvider connectionBuilder={builder}>
 *   <App />
 * </SpacetimeDbProvider>
 * ```
 */
export function SpacetimeDbProvider(props: SpacetimeDbProviderProps): JSX.Element {
  const [status, setStatus] = createSignal<ConnectionStatus>("connecting");
  const [identity, setIdentity] = createSignal<Identity | undefined>(undefined);
  const [token, setToken] = createSignal<string | undefined>(undefined);
  const [isActive, setIsActive] = createSignal(false);

  let connection: DbConnectionImpl<any> | null = null;

  // Hook into the builder's lifecycle callbacks before building
  const builder = props.connectionBuilder
    .onConnect((conn: DbConnectionImpl<any>, id: Identity, tok: string) => {
      connection = conn;
      setStatus("connected");
      setIdentity(() => id);
      setToken(tok);
      setIsActive(true);
    })
    .onConnectError((_ctx: any, _error: Error) => {
      setStatus("disconnected");
      setIsActive(false);
    })
    .onDisconnect((_ctx: any, _error?: Error) => {
      setStatus("disconnected");
      setIsActive(false);
    });

  // Build initiates the connection
  connection = builder.build();

  const options = props.deviceCache === true ? {} : props.deviceCache || undefined;
  // Starting without a token means nobody is signed in here: leave nothing behind.
  if (options && !(connection as DbConnectionImpl<any>).token) {
    clearDeviceCache(options.storage, options.now);
  }

  // One cache per token: a first visit gets its token only once connected.
  let opened: { token: string | undefined; cache: DeviceCache | undefined } | undefined;
  const deviceCache = (table: string): DeviceCache | undefined => {
    if (!options || options.exclude?.includes(table)) return undefined;
    const current = connection?.token;
    if (!opened || opened.token !== current) {
      opened = { token: current, cache: openDeviceCache({ ...options, token: current }) };
    }
    return opened.cache;
  };
  // Open at mount, so a clear made from now on stops this cache's writes.
  deviceCache("");

  onCleanup(() => {
    if (connection) {
      connection.disconnect();
      connection = null;
    }
  });

  const getConnection = (): DbConnectionImpl<any> | null => {
    return connection;
  };

  const contextValue: SpacetimeDBContextValue = {
    getConnection,
    status,
    identity,
    token,
    isActive,
    deviceCache,
  };

  return (
    <SpacetimeDBContext.Provider value={contextValue}>
      {props.children}
    </SpacetimeDBContext.Provider>
  );
}
