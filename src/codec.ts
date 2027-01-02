// Rows to text and back. JSON alone loses 64-bit integers, bytes and the SDK's
// classes; each is tagged on the way out and rebuilt on the way in.
import { ConnectionId, Identity, TimeDuration, Timestamp, Uuid } from "spacetimedb";

/** The SDK's wrapper classes, each recognised by its single own field. */
const CLASSES: Record<string, new (value: bigint) => unknown> = {
  __identity__: Identity,
  __connection_id__: ConnectionId,
  __timestamp_micros_since_unix_epoch__: Timestamp,
  __time_duration_micros__: TimeDuration,
  __uuid__: Uuid,
};

const toBase64 = (bytes: Uint8Array): string => {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text);
};

const fromBase64 = (text: string): Uint8Array =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

function tag(this: unknown, _key: string, value: unknown): unknown {
  if (typeof value === "bigint") return { $n: value.toString() };
  if (value instanceof Uint8Array) return { $b: toBase64(value) };
  if (typeof value === "number" && !Number.isFinite(value)) return { $f: String(value) };
  return value;
}

function untag(_key: string, value: any): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  const keys = Object.keys(value);
  if (keys.length !== 1) return value;
  const [only] = keys;
  if (only === "$n") return BigInt(value.$n);
  if (only === "$b") return fromBase64(value.$b);
  if (only === "$f") return Number(value.$f);
  // `$u` marks an absent array element (a `none` inside a list).
  if (only === "$u") return undefined;
  const Class = CLASSES[only];
  return Class ? new Class(value[only]) : value;
}

const markAbsent = function (this: unknown, key: string, value: unknown): unknown {
  return value === undefined && Array.isArray(this) ? { $u: 1 } : tag.call(this, key, value);
};

export const encodeRows = (rows: readonly unknown[]): string => JSON.stringify(rows, markAbsent);

export function decodeRows(text: string): unknown[] {
  const rows: unknown = JSON.parse(text, untag);
  if (!Array.isArray(rows)) throw new Error("not a list of rows");
  return rows;
}
