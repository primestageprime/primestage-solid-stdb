# @primestage/solid-stdb

SolidJS reactive hooks wrapping the SpacetimeDB TypeScript SDK v2.

## Commands
- `npm run typecheck` — Run TypeScript type checking
- `npm test` — Vitest

## Architecture
- `src/provider.tsx` — SpacetimeDbProvider context provider, creates and manages DbConnection
- `src/useTable.ts` — Subscribe to a table: `[rows, isReady, isStale]`
- `src/usePagedTable.ts`, `src/pager.ts` — A list a page at a time, newest first. `pager.ts` imports nothing (also `primestage-solid-stdb/pager`)
- `src/useSummaryThenDetail.ts` — A small query first, a large one after it
- `src/deviceCache.ts`, `src/codec.ts` — Last rows kept on the device
- `src/useReducer.ts` — Call a reducer on the connection
- `src/useIdentity.ts` — Reactive signal of the current identity
- `src/useConnectionStatus.ts` — Reactive signal of connection status
- `src/link.ts` — `createLink`: a connection that stays up (also `primestage-solid-stdb/link`, no framework)
- `src/solid.ts` — `useLink`: a link as signals, Solid 1.9 and 2 (also `primestage-solid-stdb/solid`)
- `src/linkProvider.ts` — `SpacetimeLinkProvider`: the hooks over a link
- `src/index.ts` — Re-exports all hooks and providers

## Dependencies
- `spacetimedb` (>=2.1.0) — peer dependency
- `solid-js` (^1.9.0 or ^2.0.0) — peer dependency. The hooks and providers are Solid 1.9; a Solid 2 app takes
  `/link`, `/solid` and `/pager`, never the main entry

## A connection that stays up
```ts
const link = createLink({
  builder: () => DbConnection.builder(), // the app's generated class
  uri, db,
  token: idToken,                        // asked before every attempt; leave out for anonymous
  tables: [tables.myStatus],             // "live" waits for these
});
link.start();                            // after sign-in
link.stop();                             // on sign-out
```
- Retries after 1, 5, 15 then every 60 s; an attempt that takes 30 s is dropped.
- Retries at once when the page shows again or the network returns. An app can pass its own `onReturn`
  (for example Capacitor's `appStateChange`).
- `link.connection()` is for reducer calls and is undefined unless live.
- `link.onConnection(c => ...)` adds subscriptions to each new connection; `onChange(views, changed)` hears rows change.
- Do not also turn on the SDK's `withAutomaticReconnect()`: the link replaces it.
- Solid 1 with `useTable` and friends: `<SpacetimeLinkProvider link={link}>` instead of `<SpacetimeDbProvider>`.
  It has no device cache yet.

## Instant second visits
`<SpacetimeDbProvider deviceCache ...>` keeps each table's last rows in the browser's storage, under the identity
that received them. The next visit shows them at once with `isStale()` true, until the server answers.
Call `clearDeviceCache()` when the person signs out, before any redirect. Leave a secret table out with
`deviceCache={{ exclude: ["secret"] }}`. `isReady` still means the server has answered; never decide permissions
from saved rows. An app with its own row store uses `openDeviceCache({ token })` directly.

## Paging
SpacetimeDB 2.19 uses an index for exact matches only and has no LIMIT, so a range query reads the whole table.
A paged list is numbered 1..head without gaps, has a btree index on (list, position), and gets one exact-match
query per row of a page.

## Publishing
Published to GitHub Packages as @primestage/solid-stdb.
