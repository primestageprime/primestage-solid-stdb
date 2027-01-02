import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { createLink, onChange, onReturnToScreen, type LinkOptions } from "./link";
import { fakeBuilders } from "./testLink";

const flush = () => vi.advanceTimersByTimeAsync(0);

function setup(more: Partial<LinkOptions<any>> = {}) {
  const server = fakeBuilders();
  let tokens = 0;
  let wake = () => {};
  let watching = 0;
  const link = createLink<any>({
    builder: server.builder,
    uri: "ws://db",
    db: "app",
    token: async () => `token-${++tokens}`,
    tables: ["q"],
    onReturn: (w) => {
      wake = w;
      watching++;
      return () => void watching--;
    },
    ...more,
  });
  /** One whole good connection. */
  const goLive = async () => {
    await flush();
    server.last().connect();
    server.last().apply();
  };
  return { link, server, goLive, wake: () => wake(), watching: () => watching };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("createLink", () => {
  test("is off and asks for nothing until started", async () => {
    const s = setup();
    await flush();
    expect([s.link.status(), s.server.attempts.length]).toEqual(["off", 0]);
  });

  test("is live only once the subscription is answered", async () => {
    const s = setup();
    s.link.start();
    expect(s.link.status()).toBe("connecting");
    await flush();
    const attempt = s.server.last();
    expect(attempt.seen).toMatchObject({ uri: "ws://db", db: "app", token: "token-1" });
    attempt.connect();
    expect([s.link.status(), s.link.connection()]).toEqual(["connecting", undefined]);
    expect(attempt.seen.subscribed).toEqual(["q"]);
    attempt.apply();
    expect(s.link.status()).toBe("live");
    expect(s.link.connection()).toBe(attempt.connection);
    expect([s.link.identity(), s.link.token()]).toEqual(["identity-1", "server-token"]);
  });

  test("with nothing to subscribe, is live once connected", async () => {
    const s = setup({ tables: undefined });
    s.link.start();
    await flush();
    s.server.last().connect();
    expect(s.link.status()).toBe("live");
  });

  test("with no token source, connects anonymously", async () => {
    const s = setup({ token: undefined });
    s.link.start();
    await flush();
    expect(s.server.last().seen.token).toBeUndefined();
  });

  test("retries after 1, 5, 15, then every 60 seconds, each with a fresh token", async () => {
    const s = setup();
    s.link.start();
    await flush();
    for (const wait of [1_000, 5_000, 15_000, 60_000, 60_000]) {
      const before = s.server.attempts.length;
      s.server.last().fail("refused");
      expect([s.link.status(), s.link.lastError()]).toEqual(["retrying", "refused"]);
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(s.server.attempts.length).toBe(before);
      await vi.advanceTimersByTimeAsync(1);
      expect(s.server.attempts.length).toBe(before + 1);
    }
    expect(s.server.attempts.map((a) => a.seen.token)).toEqual(
      [1, 2, 3, 4, 5, 6].map((n) => `token-${n}`)
    );
  });

  test("a good connection starts the ladder again and clears the error", async () => {
    const s = setup();
    s.link.start();
    await flush();
    s.server.last().fail("no");
    await vi.advanceTimersByTimeAsync(1_000);
    s.server.last().fail("no");
    await vi.advanceTimersByTimeAsync(5_000);
    await s.goLive();
    expect(s.link.lastError()).toBeUndefined();
    s.server.last().drop();
    expect([s.link.status(), s.link.lastError(), s.link.connection()]).toEqual([
      "retrying",
      "disconnected",
      undefined,
    ]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(s.server.attempts.length).toBe(4);
  });

  test("a refused subscription retries", async () => {
    const s = setup();
    s.link.start();
    await flush();
    s.server.last().connect();
    s.server.last().refuse();
    expect([s.link.status(), s.link.lastError()]).toEqual(["retrying", "subscription refused"]);
    expect(s.server.last().seen.disconnected).toBe(true);
  });

  test("a failing token is retried", async () => {
    let calls = 0;
    const s = setup({
      token: async () => {
        if (!calls++) throw new Error("not signed in");
        return "t";
      },
    });
    s.link.start();
    await flush();
    expect([s.link.status(), s.link.lastError()]).toEqual(["retrying", "not signed in"]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(s.server.last().seen.token).toBe("t");
  });

  test("an attempt that never finishes is given up and retried, and its late token is ignored", async () => {
    let release = (_t: string) => {};
    let calls = 0;
    const s = setup({
      token: () =>
        calls++ ? Promise.resolve("second") : new Promise<string>((r) => (release = r)),
    });
    s.link.start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect([s.link.status(), s.link.lastError()]).toEqual(["retrying", "timed out"]);
    await vi.advanceTimersByTimeAsync(1_000);
    release("first");
    await flush();
    expect(s.server.attempts.map((a) => a.seen.token)).toEqual(["second"]);
  });

  test("a slow first answer is waited for: the timeout covers only getting connected", async () => {
    const s = setup();
    s.link.start();
    await flush();
    s.server.last().connect();
    await vi.advanceTimersByTimeAsync(40_000);
    s.server.last().apply();
    expect([s.link.status(), s.server.attempts.length]).toEqual(["live", 1]);
  });

  test("a live connection never times out", async () => {
    const s = setup();
    s.link.start();
    await s.goLive();
    await vi.advanceTimersByTimeAsync(600_000);
    expect([s.link.status(), s.server.attempts.length]).toEqual(["live", 1]);
  });

  test("a builder that throws is retried", async () => {
    const s = setup({
      builder: () => {
        throw new Error("bad uri");
      },
    });
    s.link.start();
    await flush();
    expect([s.link.status(), s.link.lastError()]).toEqual(["retrying", "bad uri"]);
  });

  test("returning to the screen skips the wait; while live it does nothing", async () => {
    const s = setup();
    s.link.start();
    await flush();
    s.server.last().fail("no");
    s.wake();
    await flush();
    expect(s.server.attempts.length).toBe(2);
    await s.goLive();
    s.wake();
    await flush();
    expect(s.server.attempts.length).toBe(2);
  });

  test("stop ends retrying, forgets the session and ignores old callbacks", async () => {
    const s = setup();
    const told: unknown[] = [];
    s.link.onConnection((c) => told.push(c));
    s.link.start();
    await s.goLive();
    const old = s.server.last();
    s.link.stop();
    old.drop("closed");
    await vi.advanceTimersByTimeAsync(120_000);
    expect([s.link.status(), s.link.identity(), s.link.lastError(), s.server.attempts.length]).toEqual(
      ["off", undefined, undefined, 1]
    );
    expect(old.seen.disconnected).toBe(true);
    expect(told).toEqual([old.connection, undefined]);
    expect(s.watching()).toBe(0);
  });

  test("starting twice watches the screen once and keeps one connection", async () => {
    const s = setup();
    s.link.start();
    await flush();
    s.link.start();
    await flush();
    expect(s.watching()).toBe(1);
    expect(s.server.attempts[0].seen.disconnected).toBe(true);
    s.server.attempts[0].connect();
    s.server.attempts[0].apply();
    expect(s.link.status()).toBe("connecting");
  });

  test("subscribers hear each change until they leave", async () => {
    const s = setup();
    const heard: string[] = [];
    const off = s.link.subscribe(() => heard.push(s.link.status()));
    s.link.start();
    await s.goLive();
    off();
    s.link.stop();
    expect(heard).toEqual(["connecting", "live"]);
  });
});

describe("onReturnToScreen", () => {
  function target(state?: () => string) {
    const listeners = new Map<string, () => void>();
    return {
      listeners,
      get visibilityState() {
        return state?.();
      },
      addEventListener: (type: string, cb: () => void) => void listeners.set(type, cb),
      removeEventListener: (type: string) => void listeners.delete(type),
    };
  }

  test("wakes when the page shows again or the network returns", () => {
    let visibility = "hidden";
    const doc = target(() => visibility);
    const win = target();
    let woken = 0;
    const off = onReturnToScreen(() => woken++, doc, win);
    doc.listeners.get("visibilitychange")!();
    expect(woken).toBe(0);
    visibility = "visible";
    doc.listeners.get("visibilitychange")!();
    win.listeners.get("online")!();
    expect(woken).toBe(2);
    off();
    expect(doc.listeners.size + win.listeners.size).toBe(0);
  });

  test("does nothing outside a browser", () => {
    expect(() => onReturnToScreen(() => {}, undefined, undefined)()).not.toThrow();
  });
});

describe("onChange", () => {
  test("listens for inserts, deletes and updates on every view", () => {
    const heard: string[] = [];
    const view = (name: string) => ({
      onInsert: () => void heard.push(`${name} insert`),
      onDelete: () => void heard.push(`${name} delete`),
      onUpdate: () => void heard.push(`${name} update`),
    });
    onChange([view("a"), view("b")], () => {});
    expect(heard).toHaveLength(6);
  });
});
