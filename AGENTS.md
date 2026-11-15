# @marianmeres/fetch-store — Agent Guide

> Reactive store for async fetch operations. Tracks loading/error/success state, supports caching, polling, abort, deduplication, and streaming (SSE/WebSocket). Svelte-compatible but framework-agnostic.

## Quick Reference

- **Stack**: TypeScript (erasable-only), Node LTS (`.node-version`), pnpm, `node:test`, Biome
- **Runtime**: universal — web standards only (browser, Node, any ES2022 runtime); developed
  and tested on Node LTS
- **Install**: `pnpm install` | **Test**: `pnpm test` | **Check all**: `pnpm run ci` |
  **Build**: `pnpm run build` | **Release**: `pnpm run rp` (patch) / `pnpm run rpm` (minor),
  human only
- **Registries**: npm (built `dist/`, from `package.json`) and JSR (the `.ts` source, from
  `jsr.json`). `package.json` holds the version; `jsr.json` has none.
- **Dependencies**: [@marianmeres/store](https://www.npmjs.com/package/@marianmeres/store)
  (which brings [@marianmeres/pubsub](https://www.npmjs.com/package/@marianmeres/pubsub)):
  an npm dependency in `package.json` and a `jsr:` import in `jsr.json`; keep both ranges
  in step

## Project Structure

```
src/
├── mod.ts                  — Export barrel (types + both stores)
├── types.ts                — All public type definitions
├── fetch-store.ts          — createFetchStore (request-style: fetch, fetchOnce, polling)
└── fetch-stream-store.ts   — createFetchStreamStore (push-style: SSE/WebSocket)
tests/
├── fetch-store.test.ts     — Combined node:test suite for both stores
└── consumer/               — A downstream project's type check of the built package
dist/                       — `pnpm run build` output; gitignored; the only code npm gets
package.json                — Manifest of record: version, exports, scripts
tsconfig.json               — Typecheck view (src + tests, noEmit)
tsconfig.build.json         — Build: src -> dist (ESM + .d.ts)
jsr.json                    — JSR config: exports, store import, publish set (no version)
biome.json                  — Format + lint
```

## Critical Conventions

1. **Two stores, separate files** — `createFetchStore` (request/response) and `createFetchStreamStore` (push-based events). Do not merge; they have distinct lifecycles.
2. **Types live in `types.ts`** — Both stores re-export their public types from this single file. When adding a type, add it there and re-export in the implementation file for BC.
3. **Generation token pattern** — `fetch-store.ts` uses `_generation` to invalidate late-resolving fetches after `reset()`. Any new async path that writes to stores must honor it.
4. **Silent ≠ invisible** — `fetchSilent` skips `isFetching` but still updates `lastFetchStart`, `lastFetchEnd`, `successCounter`, so `fetchOnce`-style caching works.
5. **Two separate inflight promises** — `_inflightPromise` and `_inflightSilentPromise` are tracked independently; `fetchOnce` joins whichever is active.
6. **Tabs, 4-wide, 90-col** — See [biome.json](./biome.json). `pnpm run format` before
   committing; `pnpm run lint` is the read-only check CI runs. No lint warnings: a
   deliberate exception carries a `biome-ignore` with its reason.
7. **Published types must stand alone** — `pnpm run typecheck:consumer` builds `dist/` and
   type-checks [tests/consumer/index.ts](./tests/consumer/index.ts) against it by package
   name, with a plain `lib`, no `@types/node` and `skipLibCheck: false`. Our own typecheck
   loads `@types/node`, which hides missing lib types (e.g. `Symbol.dispose`, needed by
   store's `Unsubscribe` and declared via `/// <reference lib>` in `src/types.ts`).
8. **Never throw from worker cleanup** — stream worker's returned cancel function is wrapped in try/catch.
9. **Runtime policy** — Node at the keyboard, npm as the registry. No `Deno.*`, `Bun.*`,
   `jsr:` or `npm:` specifiers; erasable-only TS (`import type`, `.ts` import extensions,
   no `enum` / `namespace` / parameter properties). Node never checks types:
   `pnpm run typecheck` is the only type gate. Deno exists only for JSR: `test:deno` runs
   the same suite against the JSR dependency graph, and `publish:jsr` runs it first.
   Nothing is built or tested for Bun.

## Before Making Changes

- [ ] Read [docs/architecture.md](./docs/architecture.md) to understand the state-machine semantics
- [ ] Check [docs/conventions.md](./docs/conventions.md) for meta-update patterns
- [ ] Touching the public API or publish shape: also `pnpm run test:deno` and
      `pnpm run jsr:check`
- [ ] Run `pnpm run ci` (typecheck + lint + tests + consumer typecheck) — the suite covers every known edge case including late-resolve/generation bugs
- [ ] Update [CHANGELOG.md](./CHANGELOG.md) for any behavior change

## Documentation Index

- [Architecture](./docs/architecture.md) — State model, data flow, generation token
- [Conventions](./docs/conventions.md) — Code style, meta update rules, testing patterns
- [Tasks](./docs/tasks.md) — Add a method, fix a meta bug, release
- Domains:
  - [FetchStore](./docs/domains/fetch-store.md) — request-style store
  - [FetchStreamStore](./docs/domains/fetch-stream-store.md) — push-style store
- Human docs: [README.md](./README.md), [API.md](./API.md), [CHANGELOG.md](./CHANGELOG.md)
