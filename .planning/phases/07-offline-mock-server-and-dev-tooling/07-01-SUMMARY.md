---
phase: 07-offline-mock-server-and-dev-tooling
plan: 01
subsystem: dev-tooling / mock gateway
status: complete
tags: [mock, websocket, playwright, e2e, determinism, INT-09]
requires: ["06-07", "08-02"]
provides:
  - "startMock(options) -> MockHandle { port, address, url, state(), reset(), drop(), close() }"
  - "MockWorld (server/src/mock/state.ts) with the echo contract and broadcast reply rule"
  - "createPrng (mulberry32), parseMockOptions, FORBIDDEN_PORTS, DEFAULT_MOCK_PORT, SCENARIO_NAMES, parseScenario"
  - "/__mock/state, /__mock/reset, /__mock/drop control routes"
  - "qa/playwright.mock.config.ts and npm --prefix qa run test:mock"
affects: [07-02, 07-03, 07-04, 07-05]
tech-stack:
  added: []
  patterns:
    - "Mock reuses gateway pure modules: rejectionFor/repliesFor (wsFrames), IdempotencyCache/fingerprintOf, fail/errorFrame"
    - "Per-socket promise queue serializes handling; one ordered send function per socket"
    - "Virtual clock (base 2026-01-01, +1 s per mutation) and one seeded PRNG per world"
key-files:
  created:
    - server/src/mock/server.ts
    - server/src/mock/index.ts
    - server/src/mock/state.ts
    - server/src/mock/prng.ts
    - server/src/mock/control.ts
    - server/src/mock/options.ts
    - server/__tests__/mockServer.test.ts
    - qa/playwright.mock.config.ts
    - qa/e2e/mock/create-type.e2e.ts
  modified:
    - server/package.json
    - qa/playwright.config.ts
    - qa/package.json
decisions:
  - "Origin helpers isLoopbackName/isAllowedOrigin live in control.ts (re-exported by server.ts) to avoid a server<->control import cycle"
  - "Mock agent:output is published to every open socket (as the real gateway does), so a requester gets ack, added, then the banner"
  - "MockState.agents is a count (number), matching /api/health"
  - "reset() replaces the MockWorld (new PRNG, roster, reqId cache) and sets connections.total to 0"
metrics:
  duration: "~8 min"
  completed: 2026-12-03
actuals:
  tokens: 17500
  tasks: 3
  commits: 4
plan_head_before: abef4119254c27bc9ee13ad80a9598203f9d9956
plan_head_after: 60961e58aa11e026f32fcc97a37abbbf19e00828
---

# Phase 7 Plan 01: Offline Mock Gateway Core Summary

A loopback-only, seed-deterministic Node mock gateway (`server/src/mock/`) that speaks the real no-token wire protocol. The unchanged FE, served by vite on 13100 with `VITE_BACKEND_URL` pointed at it, creates an agent and echoes typed commands in real Chrome under `npm --prefix qa run test:mock`.

## What was built

- **Tracer (Task 1):** `startMock` serves `/ws` and `/api/health` on 127.0.0.1. `qa/playwright.mock.config.ts` starts the mock (`npm --prefix <server> run mock`) and the local vite binary as two `webServer` entries with `reuseExistingServer: false`. It refuses reserved ports when the config loads. The live driver config ignores `**/mock/**`, and its `--list` count is still 3 tests in 2 files.
- **Protocol (Task 2):** `MockWorld` handles create, kill, update, input, resize, broadcast, history and approve:
  - Gateway parity: `kill` with `killSession: true` needs `confirm: true` (USAGE otherwise). Unknown agents get NOT_FOUND. `history` and `approve` get UNSUPPORTED. Invalid frames go through `rejectionFor`, which returns USAGE or PAYLOAD_TOO_LARGE. Non-JSON frames and unknown types get no reply.
  - Idempotency: a repeated reqId goes through the gateway's `IdempotencyCache` and returns the cached outcome. Reusing a reqId for a different request gives CONFLICT.
  - Determinism: ids are `m-` plus 8 seeded hex digits, prompts are `<name>@mock-<4 hex>$ `, and response words are seeded. All timestamps come from the virtual clock. Nothing in `server/src/mock` uses `Math.random` or `Date.now`.
  - HTTP: `/api/agents` exists, and any other `/api` path returns a 404 ErrorBody.
- **Control and CLI (Task 3):**
  - Routes: `GET /__mock/state`, `POST /__mock/reset` (`{scenario?, seed?}`) and `POST /__mock/drop` (`{dropped}`).
  - Route guards: a foreign Origin gets 403, a POST that is not JSON gets 415, a body over 1 KiB gets 413, malformed JSON gets 400 and an unknown path gets 404.
  - `parseMockOptions` reads flags first, then `MOCK_*` env. It refuses reserved ports, bad ports, bad seeds, unknown scenarios and unknown flags, and supports `--help`.
  - The CLI exits 2 on bad options. On SIGINT/SIGTERM it closes and exits 0, with an unref'd 2 s fallback.

## Interfaces for 07-02 to 07-05 (names as planned)

- `MockHandle`: `port`, `address`, `url`, `state()`, `reset({scenario?, seed?})`, `drop()`, `close()`. `address` was added; nothing was renamed.
- State body: `{ scenario, seed, generation, epoch, connections: {total, open}, agents (number), broadcasts, lastBroadcast: null | { reqId?, results } }`. The epoch is `mock-<scenario>-<seed>-<generation>`.
- Ordered send path: `Conn.send` in server.ts. Message handling is serialized per socket by `conn.queue`, which is where 07-02 can add delays.
- `SCENARIO_NAMES` (only `normal` for now) and `parseScenario` are in options.ts. control.ts validates `reset` through `parseScenario`.

## Verification

- `npx tsc --noEmit -p server`: clean. `cd qa && npx tsc --noEmit -p tsconfig.json`: clean.
- `npm --prefix server test -- __tests__/mockServer.test.ts`: 50/50 passed (27 in Task 2, 23 in Task 3).
- `npm --prefix server test`: 34 files, 908/908 passed, on two runs. The known hardening flake did not occur.
- Root `npx vitest run server/__tests__/mockServer.test.ts`: 50/50 passed.
- `npm --prefix qa run test:mock`: 1/1 passed on each of three runs. Live `npx playwright test --list` shows `Total: 3 tests in 2 files`.
- `npm run contract:check`: OK. The diff gates over `src`, `packages`, manual-qa specs, lockfiles, `.github` and `server/src` outside `mock/` are empty.
- After each run, nothing is left listening on 18190 or 13100. Nothing touched 8088, 8089, 3000, 18090 or 13000, and no tmux command was run.

## Deviations from Plan

1. **[Rule 3 - Blocking] Test frame fix:** the plan's `agent:history` example had neither `beforeSeq` nor `afterSeq`, which the protocol requires, so it is a USAGE rejection rather than UNSUPPORTED. The test now sends `beforeSeq: 10`. No production code changed.
2. **[Rule 2] `MockHandle.address`** was added so the "binds 127.0.0.1" check reads the real bound address.
3. **Origin helpers placement:** `isLoopbackName` and `isAllowedOrigin` live in `control.ts` (re-exported from server.ts). Both control.ts and server.ts need them, and a separate file is not in `files_modified`.
4. **TDD commit granularity:** Task 2's tests and implementation went into one commit (5e2752a); RED was confirmed before GREEN but not committed separately. Task 3 has a separate RED commit (296116d) and GREEN commit (60961e5).
5. **qa/package.json:** the `scripts` object is on one line, so adding `test:mock` changed that line (one line removed, one added) instead of adding a pure new line.
6. **Environment (not committed):** the worktree's root `node_modules` is a real directory of per-entry symlinks into the main checkout. It is not a single symlink, so vite's optimizer cache (`node_modules/.vite`) stays in the worktree and never touches the main checkout's cache. `server/node_modules` and `qa/node_modules` are plain symlinks.

## Known Stubs

None. Scenarios other than `normal` are intentionally out of scope; 07-02 adds them.

## Threat Flags

None beyond the plan's threat model. T-07-01 to T-07-05 are mitigated as planned: reserved ports are refused in options, `startMock` and the Playwright config; Origin and JSON guards protect the control routes; the WS Origin check is in place; the roster, line buffer, reqId cache and frame size are capped; and imports are limited to the protocol package and the pure modules wsFrames, idempotency and serviceResult.

## Self-Check: PASSED

- All 9 created files and 3 modified files exist.
- Commits fc44f11, 5e2752a, 296116d and 60961e5 are ancestors of HEAD.
