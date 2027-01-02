# @primestage/solid-stdb

SolidJS reactive hooks wrapping the SpacetimeDB TypeScript SDK v2.

## Commands
- `npm run typecheck` — Run TypeScript type checking

## Architecture
- `src/provider.tsx` — SpacetimeDbProvider context provider, creates and manages DbConnection
- `src/useTable.ts` — Subscribe to a table: `[rows, isReady, isStale]`
- `src/useSummaryThenDetail.ts` — A small query first, a large one after it
- `src/deviceCache.ts`, `src/codec.ts` — Last rows kept on the device
- `src/useReducer.ts` — Call a reducer on the connection
- `src/useIdentity.ts` — Reactive signal of the current identity
- `src/useConnectionStatus.ts` — Reactive signal of connection status
- `src/index.ts` — Re-exports all hooks and provider

## Dependencies
- `spacetimedb` (>=2.1.0) — peer dependency
- `solid-js` (^1.9.0) — peer dependency

## Instant second visits
`<SpacetimeDbProvider deviceCache ...>` keeps each table's last rows in the browser's storage, under the identity
that received them. The next visit shows them at once with `isStale()` true, until the server answers.
Call `clearDeviceCache()` when the person signs out, before any redirect. Leave a secret table out with
`deviceCache={{ exclude: ["secret"] }}`. `isReady` still means the server has answered; never decide permissions
from saved rows. An app with its own row store uses `openDeviceCache({ token })` directly.

## Publishing
Published to GitHub Packages as @primestage/solid-stdb.
