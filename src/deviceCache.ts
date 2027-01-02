// The last rows the server sent this signed-in identity, kept on the device so a
// second visit can show them before the server answers.
import { decodeRows, encodeRows } from "./codec";

const PREFIX = "ps-rows:v1:";
const CLEARED_AT = "ps-rows:cleared";

export interface DeviceCacheOptions {
  /** Distinguishes databases served from one origin. */
  database?: string;
  /** Table accessor names never saved. */
  exclude?: readonly string[];
  maxAgeMs?: number;
  maxEntryChars?: number;
  maxTotalChars?: number;
  storage?: Storage;
  now?: () => number;
}

export interface DeviceCache {
  read(query: string): unknown[] | undefined;
  write(query: string, rows: readonly unknown[]): void;
  drop(query: string): void;
}

const browserStorage = (): Storage | undefined => {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined; // storage blocked
  }
};

/** Who a SpacetimeDB token names (issuer and subject); the token itself may change. */
export function tokenSubject(token: string | undefined): string | undefined {
  const payload = token?.split(".")[1];
  if (!payload) return undefined;
  try {
    const { iss, sub } = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof sub === "string" ? `${iss ?? ""}|${sub}` : undefined;
  } catch {
    return undefined;
  }
}

const ownKeys = (storage: Storage): string[] =>
  Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(
    (k): k is string => k !== null && k.startsWith(PREFIX)
  );

const savedAt = (value: string | null): number => Number(value?.slice(0, value.indexOf("\n")) ?? 0);

/** Remove everything saved on this device. Call it when the person signs out. */
export function clearDeviceCache(
  storage: Storage | undefined = browserStorage(),
  now: () => number = Date.now
): void {
  if (!storage) return;
  try {
    // Caches opened up to now (this tab or another) may no longer write.
    storage.setItem(CLEARED_AT, String(now()));
    for (const key of ownKeys(storage)) storage.removeItem(key);
  } catch {
    // Storage blocked: nothing could have been saved.
  }
}

/** Remove the oldest entries until the total fits. */
function trim(storage: Storage, maxChars: number): void {
  const entries = ownKeys(storage)
    .map((key) => {
      const value = storage.getItem(key);
      return { key, at: savedAt(value), size: value?.length ?? 0 };
    })
    .sort((a, b) => a.at - b.at);
  let total = entries.reduce((sum, e) => sum + e.size, 0);
  for (const e of entries) {
    if (total <= maxChars) return;
    storage.removeItem(e.key);
    total -= e.size;
  }
}

/** The cache for the identity in `token`; undefined when there is nobody or nowhere to save for. */
export function openDeviceCache(
  options: DeviceCacheOptions & { token: string | undefined }
): DeviceCache | undefined {
  const {
    token,
    database = "",
    maxAgeMs = 7 * 24 * 60 * 60 * 1000,
    maxEntryChars = 500_000,
    maxTotalChars = 2_000_000,
    storage = browserStorage(),
    now = Date.now,
  } = options;
  const subject = tokenSubject(token);
  if (!subject || !storage) return undefined;

  const openedAt = now();
  const keyOf = (query: string) => `${PREFIX}${subject}|${database}|${query}`;
  const cleared = () => {
    const at = storage.getItem(CLEARED_AT);
    return at !== null && Number(at) >= openedAt;
  };
  const drop = (query: string) => {
    try {
      storage.removeItem(keyOf(query));
    } catch {
      // Storage blocked.
    }
  };

  return {
    drop,
    read(query) {
      try {
        const value = storage.getItem(keyOf(query));
        if (value === null) return undefined;
        if (now() - savedAt(value) > maxAgeMs) return void drop(query);
        return decodeRows(value.slice(value.indexOf("\n") + 1));
      } catch {
        return void drop(query);
      }
    },
    write(query, rows) {
      try {
        if (cleared()) return;
        const value = `${now()}\n${encodeRows(rows)}`;
        if (value.length > maxEntryChars) return drop(query);
        storage.setItem(keyOf(query), value);
        trim(storage, maxTotalChars);
      } catch {
        drop(query); // full or blocked: better nothing than an old answer
      }
    },
  };
}
