import { describe, test, expect } from "vitest";
import { clearDeviceCache, openDeviceCache, tokenSubject } from "./deviceCache";
import { memoryStorage } from "./testStorage";

const token = (sub: string) =>
  `h.${btoa(JSON.stringify({ iss: "stdb", sub }))}.s`;

describe("tokenSubject", () => {
  test("is the issuer and subject, not the token", () => {
    expect(tokenSubject(token("amy"))).toBe("stdb|amy");
  });
  test("is undefined without a readable token", () => {
    expect(tokenSubject(undefined)).toBeUndefined();
    expect(tokenSubject("nonsense")).toBeUndefined();
    expect(tokenSubject("a.b.c")).toBeUndefined();
  });
});

describe("device cache", () => {
  const open = (storage: Storage, who = "amy", more = {}) =>
    openDeviceCache({ token: token(who), storage, ...more })!;

  test("returns what was written, to the same person only", () => {
    const storage = memoryStorage();
    open(storage).write("q", [{ id: 1n }]);
    expect(open(storage).read("q")).toEqual([{ id: 1n }]);
    expect(open(storage, "bob").read("q")).toBeUndefined();
    expect(open(storage, "amy", { database: "other" }).read("q")).toBeUndefined();
  });

  test("keeps an empty answer", () => {
    const storage = memoryStorage();
    open(storage).write("q", []);
    expect(open(storage).read("q")).toEqual([]);
  });

  test("there is no cache without a signed-in token or storage", () => {
    expect(openDeviceCache({ token: undefined, storage: memoryStorage() })).toBeUndefined();
    expect(openDeviceCache({ token: token("amy") })).toBeUndefined();
  });

  test("drops an entry past its age or damaged", () => {
    const storage = memoryStorage();
    let now = 1000;
    const cache = open(storage, "amy", { maxAgeMs: 100, now: () => now });
    cache.write("q", [1]);
    now = 1101;
    expect(cache.read("q")).toBeUndefined();
    expect(storage.length).toBe(0);
    cache.write("q", [1]);
    storage.setItem(storage.key(0)!, "1101\n[{");
    expect(cache.read("q")).toBeUndefined();
    expect(storage.length).toBe(0);
  });

  test("an entry too large removes the older one", () => {
    const storage = memoryStorage();
    const cache = open(storage, "amy", { maxEntryChars: 50 });
    cache.write("q", ["small"]);
    cache.write("q", ["x".repeat(100)]);
    expect(cache.read("q")).toBeUndefined();
  });

  test("past the total cap the oldest entries go first", () => {
    const storage = memoryStorage();
    let now = 0;
    const cache = open(storage, "amy", { maxTotalChars: 100, now: () => ++now });
    for (const q of ["a", "b", "c", "d"]) cache.write(q, ["x".repeat(30)]);
    expect(cache.read("a")).toBeUndefined();
    expect(cache.read("d")).toBeDefined();
  });

  test("a full storage is not an error", () => {
    const storage = memoryStorage();
    storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    expect(() => open(storage).write("q", [1])).not.toThrow();
  });

  test("clearing removes every saved row, leaves other keys, and stops late writes", () => {
    const storage = memoryStorage();
    storage.setItem("app-token", "t");
    let now = 5;
    const cache = open(storage, "amy", { now: () => now });
    cache.write("q", [1]);
    clearDeviceCache(storage, () => now);
    cache.write("q", [2]);
    expect(cache.read("q")).toBeUndefined();
    expect(storage.getItem("app-token")).toBe("t");
    now = 6;
    const after = open(storage, "amy", { now: () => now });
    after.write("q", [3]);
    expect(after.read("q")).toEqual([3]);
  });
});
