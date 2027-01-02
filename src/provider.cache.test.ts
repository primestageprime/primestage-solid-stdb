// The provider's device-cache rules. No renderer: the JSX it returns is stood in for
// by a function that hands back the context value.
import { describe, test, expect } from "vitest";
import { createRoot } from "solid-js";
import { SpacetimeDbProvider, type SpacetimeDbProviderProps, type SpacetimeDBContextValue } from "./provider";
import { memoryStorage } from "./testStorage";

(globalThis as any).__jsxNotExecutedInTests = (_type: unknown, props: { value: SpacetimeDBContextValue }) => props.value;

const TOKEN = `h.${btoa(JSON.stringify({ iss: "stdb", sub: "amy" }))}.s`;

function mount(token: string | undefined, deviceCache: SpacetimeDbProviderProps["deviceCache"]) {
  const connection = { token, disconnect() {} };
  const builder: any = {
    onConnect: () => builder,
    onConnectError: () => builder,
    onDisconnect: () => builder,
    build: () => connection,
  };
  let value!: SpacetimeDBContextValue;
  createRoot(() => {
    value = SpacetimeDbProvider({ connectionBuilder: builder, deviceCache, children: null }) as any;
  });
  return { cache: (table: string) => value.deviceCache!(table), connection };
}

describe("SpacetimeDbProvider deviceCache", () => {
  test("is off unless asked for", () => {
    expect(mount(TOKEN, undefined).cache("item")).toBeUndefined();
    expect(mount(TOKEN, false).cache("item")).toBeUndefined();
  });

  test("a later visit with the same token reads what was written; excluded tables never", () => {
    const storage = memoryStorage();
    mount(TOKEN, { storage }).cache("item")!.write("q", [1]);
    const next = mount(TOKEN, { storage, exclude: ["secret"] });
    expect(next.cache("item")!.read("q")).toEqual([1]);
    expect(next.cache("secret")).toBeUndefined();
  });

  test("starting without a token clears what was saved", () => {
    const storage = memoryStorage();
    let now = 1;
    mount(TOKEN, { storage, now: () => now }).cache("item")!.write("q", [1]);
    now = 2;
    mount(undefined, { storage, now: () => now });
    now = 3;
    expect(mount(TOKEN, { storage, now: () => now }).cache("item")!.read("q")).toBeUndefined();
  });

  test("a first visit can save once its token arrives", () => {
    const storage = memoryStorage();
    let now = 1;
    const first = mount(undefined, { storage, now: () => now });
    expect(first.cache("item")).toBeUndefined();
    now = 2;
    first.connection.token = TOKEN;
    first.cache("item")!.write("q", [1]);
    expect(first.cache("item")!.read("q")).toEqual([1]);
  });
});
