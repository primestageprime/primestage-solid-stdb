import { describe, test, expect } from "vitest";
import { ConnectionId, Identity, TimeDuration, Timestamp, Uuid } from "spacetimedb";
import { decodeRows, encodeRows } from "./codec";

const roundTrip = (rows: unknown[]) => decodeRows(encodeRows(rows)) as any[];

describe("row codec", () => {
  test("keeps 64-bit numbers, bytes, enums and options", () => {
    const row = {
      id: 18446744073709551615n,
      bytes: new Uint8Array([0, 127, 255]),
      status: { tag: "Active", value: 3n },
      none: undefined,
      many: [1n, undefined, 2n],
      odd: [NaN, Infinity, -Infinity],
      text: "plain",
      flag: false,
      empty: null,
    };
    const [out] = roundTrip([row]);
    expect(out).toEqual(row);
    expect(out.bytes).toBeInstanceOf(Uint8Array);
  });

  test("gives the SDK's classes back their methods", () => {
    const [out] = roundTrip([
      {
        who: new Identity(255n),
        conn: new ConnectionId(7n),
        at: new Timestamp(1_000_000n),
        took: new TimeDuration(5n),
        uuid: new Uuid(9n),
      },
    ]);
    expect(out.who).toBeInstanceOf(Identity);
    expect(out.who.toHexString()).toBe(new Identity(255n).toHexString());
    expect(out.conn).toBeInstanceOf(ConnectionId);
    expect(out.at.toDate().getTime()).toBe(1000);
    expect(out.took).toBeInstanceOf(TimeDuration);
    expect(out.uuid.toString()).toBe(new Uuid(9n).toString());
  });

  test("a damaged entry throws", () => {
    expect(() => decodeRows("[{")).toThrow();
    expect(() => decodeRows('{"not":"rows"}')).toThrow();
  });
});
