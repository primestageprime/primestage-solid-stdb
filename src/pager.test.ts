import { describe, test, expect } from "vitest";
import { createPager, positions, watchEnd, type PagerState } from "./pager";

/** A server that records each subscription and answers when told to. */
function fakeServer(pageSize = 3) {
  const subs: { queries: string[]; applied: () => void; failed: () => void; open: boolean }[] = [];
  const states: PagerState[] = [];
  const pager = createPager({
    pageSize,
    queryFor: (n) => `q${n}`,
    subscribe: (queries, applied, failed) => {
      const sub = { queries, applied, failed, open: true };
      subs.push(sub);
      return () => {
        sub.open = false;
      };
    },
    changed: (s) => states.push(s),
  });
  const asked = () => subs.map((s) => s.queries.join(" "));
  const answer = () => subs[subs.length - 1].applied();
  return { pager, subs, states, asked, answer };
}

describe("positions", () => {
  test("newest first, both ends included", () => {
    expect(positions(3, 5)).toEqual([5, 4, 3]);
    expect(positions(4, 4)).toEqual([4]);
    expect(positions(5, 4)).toEqual([]);
  });
});

describe("createPager", () => {
  test("the first head asks for the newest page only", () => {
    const s = fakeServer();
    s.pager.head(147);
    expect(s.asked()).toEqual(["q147 q146 q145"]);
    expect(s.pager.state()).toMatchObject({ lowest: 145, head: 147, loading: true, hasMore: true, ready: false });
    s.answer();
    expect(s.pager.state()).toMatchObject({ loading: false, ready: true });
  });

  test("a short list is one page with nothing after it", () => {
    const s = fakeServer();
    s.pager.head(2);
    expect(s.asked()).toEqual(["q2 q1"]);
    expect(s.pager.state().hasMore).toBe(false);
  });

  test("an empty list asks for nothing and is ready", () => {
    const s = fakeServer();
    s.pager.head(0);
    expect(s.asked()).toEqual([]);
    expect(s.pager.state()).toMatchObject({ ready: true, loading: false, hasMore: false });
  });

  test("more() asks for the page below, down to 1", () => {
    const s = fakeServer();
    s.pager.head(7);
    s.answer();
    s.pager.more();
    s.answer();
    s.pager.more();
    s.answer();
    s.pager.more();
    expect(s.asked()).toEqual(["q7 q6 q5", "q4 q3 q2", "q1"]);
    expect(s.pager.state().hasMore).toBe(false);
  });

  test("a second more() while one is loading does nothing", () => {
    const s = fakeServer();
    s.pager.head(10);
    s.answer();
    s.pager.more();
    s.pager.more();
    expect(s.subs.length).toBe(2);
  });

  test("a new row is asked for when the head rises, and only that row", () => {
    const s = fakeServer();
    s.pager.head(10);
    s.answer();
    s.pager.head(11);
    s.pager.head(11);
    expect(s.asked()).toEqual(["q10 q9 q8", "q11"]);
    expect(s.pager.state()).toMatchObject({ head: 11, lowest: 8 });
  });

  test("a head added to an empty list starts the first page", () => {
    const s = fakeServer();
    s.pager.head(0);
    s.pager.head(1);
    expect(s.asked()).toEqual(["q1"]);
  });

  test("reach() loads everything down to a position, once", () => {
    const s = fakeServer();
    s.pager.head(20);
    s.answer();
    s.pager.reach(14);
    s.pager.reach(16);
    expect(s.asked()).toEqual(["q20 q19 q18", "q17 q16 q15 q14"]);
    s.pager.reach(0);
    expect(s.subs.length).toBe(2);
  });

  test("a refused page can be asked for again", () => {
    const s = fakeServer();
    s.pager.head(10);
    s.answer();
    s.pager.more();
    s.subs[1].failed();
    expect(s.pager.state()).toMatchObject({ failed: true, loading: false, lowest: 8, hasMore: true });
    s.pager.more();
    expect(s.asked()[2]).toBe("q7 q6 q5");
    expect(s.pager.state().failed).toBe(false);
  });

  test("dispose ends every subscription and asks for no more", () => {
    const s = fakeServer();
    s.pager.head(10);
    s.answer();
    s.pager.more();
    s.pager.dispose();
    s.pager.more();
    s.pager.head(12);
    expect(s.subs.map((x) => x.open)).toEqual([false, false]);
  });
});

describe("watchEnd", () => {
  function fakeObserver() {
    const seen: string[] = [];
    let fire: (entries: { isIntersecting: boolean }[]) => void = () => {};
    const make = (callback: typeof fire) => {
      fire = callback;
      return {
        observe: () => seen.push("observe"),
        unobserve: () => seen.push("unobserve"),
        disconnect: () => seen.push("disconnect"),
      };
    };
    return { make, seen, show: (isIntersecting: boolean) => fire([{ isIntersecting }]) };
  }

  test("calls near only when the end is in view", () => {
    const o = fakeObserver();
    let calls = 0;
    watchEnd({} as Element, () => calls++, o.make);
    o.show(false);
    o.show(true);
    expect(calls).toBe(1);
  });

  test("recheck observes again, so an end still in view fires again", () => {
    const o = fakeObserver();
    const watch = watchEnd({} as Element, () => {}, o.make);
    watch.recheck();
    watch.stop();
    expect(o.seen).toEqual(["observe", "unobserve", "observe", "disconnect"]);
  });
});
