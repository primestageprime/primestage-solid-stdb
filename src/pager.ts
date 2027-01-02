// Page at a time over a list whose rows are numbered 1..head without gaps, newest first. No framework: the
// subscribe call is passed in, so Solid 1 (`usePagedTable`), Solid 2 and tests share it.
//
// Why numbers: SpacetimeDB 2.19 uses an index for exact matches only, and has no LIMIT. A range query reads the
// whole table, so a page is one exact-match query per position, over an index on (list, position). Each page keeps
// its own subscription, so loaded rows stay live and nothing is re-sent when the next page is asked for.
//
// The position after the head is always subscribed too. A new row then arrives with the same update that raises the
// head, so a reader never sees the new head without its row.

export interface PagerOptions {
  pageSize: number;
  /** The exact-match query for one position. */
  queryFor: (position: number) => string;
  /** Subscribe to these queries together; returns how to end it. */
  subscribe: (queries: string[], applied: () => void, failed: () => void) => () => void;
  changed?: (state: PagerState) => void;
}

export interface PagerState {
  /** The newest position asked for; 0 before the first. */
  head: number;
  /** The oldest position asked for; 0 while nothing is. */
  lowest: number;
  loading: boolean;
  /** The server has answered the first page (or the list is empty). */
  ready: boolean;
  hasMore: boolean;
  /** The last request was refused; asking again retries it. */
  failed: boolean;
}

export interface Pager {
  /** The list's newest position, now and each time it changes. The first one loads the first page. */
  head(position: number): void;
  /** Load the next older page. Does nothing while a page is loading. */
  more(): void;
  /** Load everything down to this position (a link to an old row). */
  reach(position: number): void;
  state(): PagerState;
  dispose(): void;
}

/** `high` down to `low`, both included. */
export const positions = (low: number, high: number): number[] =>
  Array.from({ length: Math.max(0, high - low + 1) }, (_, i) => high - i);

export function createPager(options: PagerOptions): Pager {
  const size = Math.max(1, options.pageSize);
  const ends: (() => void)[] = [];
  let top = -1; // no head yet
  let floor = 0;
  let pending = 0;
  let ready = false;
  let failed = false;
  let disposed = false;

  const state = (): PagerState => ({ head: Math.max(0, top), lowest: floor, loading: pending > 0, ready, hasMore: floor > 1, failed });
  const notify = () => options.changed?.(state());

  /** Subscribe to `low..high`; `undo` puts the bounds back if the server refuses. */
  const load = (low: number, high: number, undo: () => void) => {
    pending++;
    failed = false;
    ends.push(
      options.subscribe(
        positions(low, high).map(options.queryFor),
        () => {
          pending--;
          ready = true;
          notify();
        },
        () => {
          pending--;
          failed = true;
          undo();
          notify();
        },
      ),
    );
    notify();
  };

  const extendDown = (low: number) => {
    const before = floor;
    floor = low;
    load(low, before - 1, () => {
      floor = before;
    });
  };

  return {
    head(position) {
      if (disposed || position <= top) return;
      const [before, beforeFloor] = [top, floor];
      const first = before < 0;
      const low = first ? Math.max(1, position - size + 1) : before + 2;
      top = position;
      if (first) floor = low;
      load(low, position + 1, () => {
        top = before;
        floor = beforeFloor;
      });
    },
    more() {
      if (disposed || pending > 0 || floor <= 1) return;
      extendDown(Math.max(1, floor - size));
    },
    reach(position) {
      if (disposed || position < 1 || position >= floor) return;
      extendDown(position);
    },
    state,
    dispose() {
      disposed = true;
      for (const end of ends.splice(0)) end();
    },
  };
}

type Observer = Pick<IntersectionObserver, "observe" | "unobserve" | "disconnect">;
type MakeObserver = (callback: (entries: { isIntersecting: boolean }[]) => void) => Observer;

/** How far ahead of the end the next page is asked for. */
export const NEAR_END_MARGIN = "400px";

// `rootMargin` widens the window's edge and `scrollMargin` a scrolling pane's; browsers without the second still
// load the page once the end is in view.
const browserObserver: MakeObserver = (callback) =>
  new IntersectionObserver(callback, { rootMargin: NEAR_END_MARGIN, scrollMargin: NEAR_END_MARGIN } as IntersectionObserverInit);

/** Call `near` when `end` (an element after the last row) comes close to view. An observer reports changes only, so
 *  call `recheck` after a page arrives: an end that is still in view then fires again. */
export function watchEnd(end: Element, near: () => void, make: MakeObserver = browserObserver) {
  const observer = make((entries) => {
    if (entries.some((e) => e.isIntersecting)) near();
  });
  observer.observe(end);
  return {
    recheck() {
      observer.unobserve(end);
      observer.observe(end);
    },
    stop: () => observer.disconnect(),
  };
}
