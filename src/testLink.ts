// A stand-in for an app's generated `DbConnection.builder()`: each attempt is
// recorded, and the test plays the server.

export function fakeBuilders() {
  const attempts: ReturnType<typeof attempt>[] = [];
  function attempt() {
    const seen = {
      uri: "",
      db: "",
      token: undefined as string | undefined,
      disconnected: false,
      subscribed: undefined as unknown,
    };
    let onConnect: (c: any, identity: any, token: string) => void = () => {};
    let onConnectError: (ctx: unknown, e: Error) => void = () => {};
    let onDisconnect: (ctx: unknown, e?: Error) => void = () => {};
    let applied = () => {};
    let refused = () => {};
    const subscription = {
      onApplied: (cb: () => void) => ((applied = cb), subscription),
      onError: (cb: () => void) => ((refused = cb), subscription),
      subscribe: (queries: unknown) => ((seen.subscribed = queries), { unsubscribe() {} }),
    };
    const connection = {
      subscriptionBuilder: () => subscription,
      disconnect: () => void (seen.disconnected = true),
    };
    const builder = {
      withUri: (u: string) => ((seen.uri = u), builder),
      withDatabaseName: (d: string) => ((seen.db = d), builder),
      withToken: (t?: string) => ((seen.token = t), builder),
      onConnect: (cb: typeof onConnect) => ((onConnect = cb), builder),
      onConnectError: (cb: typeof onConnectError) => ((onConnectError = cb), builder),
      onDisconnect: (cb: typeof onDisconnect) => ((onDisconnect = cb), builder),
      build: () => connection,
    };
    return {
      seen,
      connection,
      builder,
      connect: () => onConnect(connection, "identity-1", "server-token"),
      apply: () => applied(),
      refuse: () => refused(),
      fail: (message: string) => onConnectError({}, new Error(message)),
      drop: (message?: string) => onDisconnect({}, message ? new Error(message) : undefined),
    };
  }
  return {
    attempts,
    last: () => attempts[attempts.length - 1],
    builder: (): any => {
      attempts.push(attempt());
      return attempts[attempts.length - 1].builder;
    },
  };
}
