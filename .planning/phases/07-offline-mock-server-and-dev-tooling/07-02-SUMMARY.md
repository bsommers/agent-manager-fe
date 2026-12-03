---
phase: 07-offline-mock-server-and-dev-tooling
plan: 02
subsystem: dev-tooling / mock gateway
status: complete
tags: [mock, websocket, scenarios, conformance, determinism, INT-09]
requires: ["07-01"]
provides:
  - "server/src/mock/scenarios.ts: SCENARIO_NAMES (six D-06 names), SCENARIOS spec table, ScenarioName, ScenarioSpec, INJECTED_FAILURE_MESSAGE"
  - "startMock options timeScale (default 1) and helloTimeoutMs (default 5000)"
  - "MockWorld.spec and MockWorld.drawInt (per-connection PRNG draws)"
  - "server/__tests__/helpers/mockClient.ts: runScript, SHARED_SCRIPT, httpJson, wsUrlOf, helloFrame"
affects: [07-03, 07-04, 07-05]
tech-stack:
  added: []
  patterns:
    - "Per-socket delayed send queue: a frame waits its scenario delay after the previous frame, so order never changes"
    - "flaky drop = terminate in the send callback of the Nth written frame; queued frames discarded"
    - "large-output frames hit a seeded exact serialized size (1 JSON byte per char, 4 per CR LF)"
key-files:
  created:
    - server/src/mock/scenarios.ts
    - server/__tests__/mockScenarios.test.ts
    - server/__tests__/helpers/mockClient.ts
    - server/__tests__/mockConformance.test.ts
    - server/__tests__/mockDeterminism.test.ts
    - server/src/mock/__tests__/boundary.test.ts
  modified:
    - server/src/mock/options.ts
    - server/src/mock/server.ts
    - server/src/mock/state.ts
decisions:
  - "auth-fail answers every /api path except health with 401 UNAUTHENTICATED + WWW-Authenticate: Bearer (real gateway parity), not only /api/agents"
  - "large-output inserts the burst between the banner/response and the fresh prompt, so the terminal still ends on a prompt"
  - "connections.open counts auth-fail sockets until their close event"
  - "flaky drop points are drawn from the world PRNG at connection time, interleaved deterministically with world draws"
metrics:
  duration: "~25 min"
  completed: 2026-12-03
actuals:
  tokens: 17800
  tasks: 3
  commits: 4
plan_head_before: 918d2ed7a9520fb475ee665255baa1e78ec9d740
plan_head_after: 59e9f8fab233ac3f31d009128a5de355f4fcd3a7
---

# Phase 7 Plan 02: Mock Scenarios, Conformance and Determinism Summary

All six D-06 scenarios run from one table: normal, flaky, auth-fail, slow, large-output and partial-broadcast-failure. The server suite shows that in every scenario the mock's frames and HTTP bodies conform to the shared fixtures and to contract.schema.json, and that the same seed replays the same session byte for byte.

## What was built

- **Tracer (Task 1, 53ccf6f):**
  - `scenarios.ts` is the single source of scenario names and parameters, and `options.ts` re-exports `SCENARIO_NAMES` and `ScenarioName` from it.
  - The per-socket send path in `server.ts` delays agent:ack and agent:error by `ackDelayMs × timeScale`, and agent:output by `outputDelayMs × timeScale`. hello_ack, init_list and pong get no delay of their own. The delay timer is unref'd and cleared on close, drop, reset and mock close.
  - auth-fail never sends a frame. On the first frame, or after `helloTimeoutMs`, it closes the socket 4401 `unauthenticated`. Health is served without `agents`, and `/api/*` returns 401 with a Bearer challenge.
- **Seeded scenarios (Task 2, RED 5c7669c, GREEN 9a0c5e7):**
  - **flaky:** each connection draws its drop point N in 6..14. The socket is terminated (1006) after the Nth written frame. The roster and reqId cache survive.
  - **large-output:** 2 to 4 frames, each sized exactly into [MAX−2048, MAX], are sent after the create banner and after every committed line. The data is printable ASCII lines ending in CR LF.
  - **partial-broadcast-failure:** among the known targets, a seeded non-empty proper subset fails with `INTERNAL` / `injected broadcast failure (mock)`. With n = 1, that one target fails. Failed targets receive no input.
- **Suites (Task 3, 59e9f8f):**
  - `mockClient.ts`: a lock-step `runScript` with ping barriers, reconnect plus hello plus re-send on a close (at most 10 attempts per step) and a connection-numbered log.
  - `mockConformance.test.ts`: runs the shared script and the fixture exchange (client.json, then client-direction invalid.json) in each scenario, plus the HTTP checks.
  - `mockDeterminism.test.ts`: compares seed 1 with seed 1 and seed 1 with seed 2.
  - `boundary.test.ts`: the import allowlist, plus a synthetic-source check that the rule catches a foreign import.

## Verification

- `npm --prefix server test`: 38 files, 978/978 passed on the final run. The Task 2 suite passed twice (35 files, 943 each). The known hardening flake did not occur.
- mockScenarios: 35 cases. mockConformance: 15. mockDeterminism: 6. boundary: 14. mockServer.test.ts: 50/50, unchanged (`git diff 918d2ed --quiet` exits 0).
- The root `npx vitest run` over the four new files passed 70/70.
- `npx tsc --noEmit -p server` is clean, `npm --prefix server run build` succeeds and `npm run contract:check` reports OK.
- `npm --prefix qa run test:mock` (normal create-type e2e) passed 1/1 after each task.
- `node .planning/tools/check-wave-collisions.mjs --pending` reports OK. The changed files are exactly the plan's 9 `files_modified`. The diff over packages, src, qa, gateway, services, http, index, config and package.json is empty.
- Ports 18190 and 13100 were free after each run. No port in 8088, 8089, 3000, 18090 or 13000 was touched, and no tmux command was run.

## Deviations from Plan

1. **[Rule 1 - Boundary rule] prng.ts has no imports.** The plan's boundary behavior says "at least 7 files, each with at least one import", but `server/src/mock/prng.ts` imports nothing, and it is not in this plan's files. The test now requires:
   - at least 7 files;
   - at least 6 files with imports;
   - for every file that contains an import statement, the extractor finds at least one.
2. **Extractor broadened.** The serviceLayerBoundary regex is reused, extended to record whether an import is type-only, and also given side-effect imports (`import 'x'`). That makes it stricter.
3. **auth-fail HTTP:** every `/api` path except health returns 401, not only `/api/agents`, as the real gateway does with a token. The conformance HTTP check accepts any error status for `/api/nope`.
4. **Task 3 TDD:** the suites are test-only and passed against the Task 1 and 2 implementation on their first run, so there was no failing RED step for them. Their non-vacuity checks (synthetic violations, required frame types, required close, injected failure and near-limit frame) stand in for RED. Task 2 had a committed RED (12 failing cases).
5. **Fixture key rule:** no valid optional field was rejected. Every key the mock emits is used by some server.json fixture of the same type, so no fixture or protocol edits were needed.
6. **Environment (not committed):** root `node_modules` is a real directory of per-entry symlinks into the main checkout, with `.vite` excluded. `server/node_modules` and `qa/node_modules` are plain symlinks.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model:
- T-07-06: burst frames are sized from their serialized length and throw if over the limit, and conformance checks the cap on every frame.
- T-07-07: every timer is unref'd and cleared, and the suites exit.
- T-07-08: boundary.test.ts enforces the import allowlist.

## Self-Check: PASSED

- All 6 created files and all 3 modified files exist.
- Commits 53ccf6f, 5c7669c, 9a0c5e7 and 59e9f8f are ancestors of HEAD.
