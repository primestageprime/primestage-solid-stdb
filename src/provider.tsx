import { createContext, useContext, createSignal, onCleanup, type JSX } from "solid-js";
import {
  DbConnectionBuilder,
  DbConnectionImpl,
} from "spacetimedb";
import type { Identity } from "spacetimedb";

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

export interface SpacetimeDBContextValue {
  getConnection: () => DbConnectionImpl<any> | null;
  status: () => ConnectionStatus;
  identity: () => Identity | undefined;
  token: () => string | undefined;
  isActive: () => boolean;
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
  };

  return (
    <SpacetimeDBContext.Provider value={contextValue}>
      {props.children}
    </SpacetimeDBContext.Provider>
  );
}
