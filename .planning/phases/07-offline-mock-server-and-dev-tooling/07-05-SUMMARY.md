---
phase: 07-offline-mock-server-and-dev-tooling
plan: 05
subsystem: qa / mock e2e
status: complete
tags: [mock, playwright, e2e, broadcast, auth, INT-09]
requires: ["07-02", "07-03", "07-04"]
provides:
  - "qa/e2e/mock/partial-broadcast.e2e.ts: partial-broadcast-failure checked per target against the mock's lastBroadcast"
  - "qa/e2e/mock/auth-fail.e2e.ts: token dialog on auth_failed, no reconnect storm (mock connections.total), one attempt per submitted token"
  - "Phase 7 gate green locally"
affects: []
tech-stack:
  added: []
  patterns:
    - "Reconnect-storm check reads the mock's connections counter after open sockets reach 0, never UI timing"
    - "Expected pane contents come from the mock's per-target broadcast results"
key-files:
  created:
    - qa/e2e/mock/partial-broadcast.e2e.ts
    - qa/e2e/mock/auth-fail.e2e.ts
  modified: []
decisions:
  - "auth-fail spec waits for connections.open == 0 before reading t1, so a late StrictMode socket cannot bump the count during the quiet window"
  - "Banner located by CSS role=alert with 'Authentication failed' and 'Enter token', since the modal dialog sits over it"
metrics:
  duration: "~12 min"
  completed: 2026-12-03
actuals:
  tokens: 1450
  tasks: 2
  commits: 2
plan_head_before: a8b4d47f2614da71479ef52ba1a200ad9445f18a
plan_head_after: ea763594d41e60db179103c3895e1febc3fa1efd
---

# Phase 7 Plan 05: Partial broadcast failure and auth-fail e2e, Phase 7 gate Summary

Two mock specs cover the last D-15 flows. Under seed 1 partial-broadcast-failure, a broadcast to three agents echoes only in the panes the mock reports as `sent`, and a gateway-error roster notice appears for the injected INTERNAL failure. Under auth-fail, the token dialog opens by itself and the mock's connection count stays flat while idle. A wrong token makes exactly one more attempt and never reaches the URL. The full Phase 7 gate is green locally.

## What was built

- **Task 1 (tracer, 0427326), `partial-broadcast.e2e.ts`:**
  - Creates `mock-p1..p3`, opens the broadcast bar (All, `3 agents targeted`) and sends `echo mock-partial-ok`.
  - Polls until `broadcasts` is 1. Then it requires three results, at least one `sent` and at least one `failed` (INTERNAL, `injected broadcast failure`). It maps ids to names through the mock's `/api/agents`, and the sent and failed names together must be exactly the three agents.
  - Each sent pane must show the line. Once those lines appear and 1.5 s pass, no failed pane contains the line. At least one `[data-testid^="roster-notice-"]` with the injected message is visible.
  - `afterEach` resets the mock to normal with seed 1.
- **Task 2 (ea76359), `auth-fail.e2e.ts`:**
  - Startup checks: the chip shows `auth_failed`, the `Authentication required` dialog is visible, and the banner shows `Authentication failed` / `Enter token`.
  - First quiet window: once `connections.open` is 0, t1 is in {1, 2}. After 5 s idle, the total still equals t1.
  - Wrong token: `mock-wrong-token-0123456789abcdef` is submitted. The re-opened dialog shows `Authentication failed` (role status) within 10 s.
  - Second quiet window: the total reaches t1 + 1 and still equals t1 + 1 after 5 s idle, with the chip still `auth_failed`.
  - `page.url()` never contains the token.
  - `afterEach` resets the mock to normal with seed 1.

## Phase gate (run in order from the repo root)

| Command | Result |
|---|---|
| `npm run build:protocol` | OK |
| `npx vitest run` | 119 files, 2462 passed, 2 skipped, 2 todo (baseline 113 files) |
| `npm --prefix server test` | 38 files, 978/978 (baseline 33 files); the hardening flake did not occur |
| `npx tsc --noEmit` | clean |
| `npx tsc --noEmit -p server` | clean |
| `npm run build` | built (chunk-size warning only) |
| `npm --prefix server run build` | OK |
| `npm run contract:check` | `OK relative to HEAD` (no surface change) |
| `npm run test:e2e` (local Chrome, `MOCK_PORT=18199 MOCK_VITE_PORT=13109`, `TMPDIR=/datanapps/claude-tmp/agent-manager-fe-e2e`) | 9/9 passed, twice in a row (auth-fail, broadcast x2, create-type x2, partial-broadcast, reconnect x2, search) |
| `node .planning/tools/check-wave-collisions.mjs --pending` | exit 0 |

- **Scope check.** `git log --name-only -E --grep='^[a-z]+\(07-0[1-5]\)' -- src packages server/src` lists only `packages/protocol/src/__tests__/ci-workflow.test.ts` and files under `server/src/mock/`. `git diff abef411 HEAD` over the same paths gives the same list.
- **Ports.** After the runs, nothing is listening on 18199, 13109, 18190 or 13100. Nothing touched 8088, 8089, 3000, 18090 or 13000, and no tmux command was run.
- **CI.** The `e2e` job runs on the next push (not observed here).

## Deviations from Plan

1. **Ports (orchestrator instruction):** the e2e runs used 18199/13109, not the default 18190/13100.
2. **[Rule 1 - flake guard] auth-fail t1:** the spec waits for `connections.open` to reach 0 before it reads t1. Without that wait, a slow second StrictMode socket could arrive inside the quiet window and look like a storm.
3. **Environment (not committed):** set up the same way as in earlier waves. Root `node_modules` is a directory of per-entry symlinks into the main checkout, and `server/node_modules` and `qa/node_modules` are symlinks. The plan-head ledger was written to the session scratchpad rather than `.git/worktrees`. The base is a8b4d47.

## Known Stubs

None.

## Threat Flags

None. T-07-15 is mitigated: the mock's connection counter is checked flat for 5 s before and after a submitted token. T-07-16 is mitigated: the spec asserts that `page.url()` never contains the token. T-07-SC: nothing was installed.

## Self-Check: PASSED

- `qa/e2e/mock/partial-broadcast.e2e.ts` and `qa/e2e/mock/auth-fail.e2e.ts` exist.
- Commits 0427326 and ea76359 are ancestors of HEAD.
