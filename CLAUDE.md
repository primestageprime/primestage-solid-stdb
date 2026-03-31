# @primestage/solid-stdb

SolidJS reactive hooks wrapping the SpacetimeDB TypeScript SDK v2.

## Commands
- `npm run typecheck` — Run TypeScript type checking

## Architecture
- `src/provider.tsx` — SpacetimeDbProvider context provider, creates and manages DbConnection
- `src/useTable.ts` — Subscribe to a table, returns reactive signal of rows
- `src/useReducer.ts` — Call a reducer on the connection
- `src/useIdentity.ts` — Reactive signal of the current identity
- `src/useConnectionStatus.ts` — Reactive signal of connection status
- `src/index.ts` — Re-exports all hooks and provider

## Dependencies
- `spacetimedb` (^2.0.3) — SpacetimeDB TypeScript SDK v2
- `solid-js` (^1.9.0) — peer dependency

## Publishing
Published to GitHub Packages as @primestage/solid-stdb.
