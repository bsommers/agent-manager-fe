---
phase: 07-offline-mock-server-and-dev-tooling
plan: 03
subsystem: qa / mock e2e
status: complete
tags: [mock, playwright, e2e, reconnect, broadcast, search, INT-09]
requires: ["07-01"]
provides:
  - "qa/e2e/mock/support.ts: MOCK_PORT, mockState, resetMock, dropAll, mockAgents, chip, openApp, paneOf, termText, addAgent, typeInPane, expectLine, openBroadcastSelected, recordChipStates, chipStatesSeen"
  - "Mock specs: create-type (2), broadcast (2), search (1), reconnect (2)"
affects: [07-04, 07-05]
tech-stack:
  added: []
  patterns:
    - "Per-test POST /__mock/reset through openApp (order-independent specs)"
    - "UI assertions paired with mock state (broadcasts, lastBroadcast, agents, connections)"
    - "In-page MutationObserver records chip data-state history across a fast reconnect"
    - "Reconnect waits poll the mock's connections.total, never a fixed delay against the backoff"
key-files:
  created:
    - qa/e2e/mock/support.ts
    - qa/e2e/mock/broadcast.e2e.ts
    - qa/e2e/mock/search.e2e.ts
    - qa/e2e/mock/reconnect.e2e.ts
  modified:
    - qa/e2e/mock/create-type.e2e.ts
decisions:
  - "Double-drop test fires the second drop as soon as the mock counts the FE's replacement socket, not 300 ms after the first (the FE uses full-jitter backoff 0..500 ms, so a fixed gap may hit nothing)"
  - "Broadcast results are matched to agent ids through the mock's GET /api/agents (mockAgents helper)"
  - "Search spec types in mock-b before mock-a so mock-a is active, making the jump-to-mock-b focus check meaningful"
metrics:
  duration: "~20 min"
  completed: 2026-12-03
actuals:
  tokens: 6500
  tasks: 3
  commits: 3
plan_head_before: 918d2ed7a9520fb475ee665255baa1e78ec9d740
plan_head_after: 951a7a7
---

# Phase 7 Plan 03: Mock E2E Specs (create, type, broadcast, search, reconnect) Summary

Seven Playwright specs drive the unchanged FE in real Chrome against the offline mock. They share one guarded support module, reset the mock before each test, and check the UI against the mock's own state.

## What was built

- **support.ts:** the control client (GET state, POST reset/drop with JSON and no Origin) with the same reserved-port guard as the mock config. It also has the UI helpers that follow manual-qa.e2e.ts and a chip-state recorder (a MutationObserver on the document, filtered to `data-state`).
- **create-type.e2e.ts:** rewritten onto support.ts. Added a reload case: after the reload there is one pane after a 1.5 s settle, no starting state, `agents` is 1, and the restored pane takes input.
- **broadcast.e2e.ts:** a broadcast to the two Selected agents shows the line in both panes. `broadcasts` is 1 and `lastBroadcast.results` holds exactly both ids (from `/api/agents`), each `sent`. With `sudo mock-never-run`, the alertdialog shows the command; after Cancel, neither pane shows it and `broadcasts` is still 1.
- **search.e2e.ts:** a plain query shows only the mock-a group, a regex shows both groups, and an invalid regex shows the alert with no results. Choosing a mock-b hit closes the dialog and moves the `ring-1` focus from mock-a to mock-b.
- **reconnect.e2e.ts:** a single drop reports `dropped >= 1`. The mock's `connections.total` rises, the chip history has a non-open state and ends `open`, one pane remains with `before-drop`, and typing works. In the double-drop test, the second drop hits the replacement socket during the reconnect handshake. The app still converges.

## Verification

- `cd qa && npx tsc --noEmit -p tsconfig.json`: clean.
- `npm --prefix qa run test:mock` (MOCK_PORT=18196, MOCK_VITE_PORT=13106 because other worktrees ran in parallel): 7/7 passed on two full runs in a row, and 4/4 then 5/5 on the earlier per-task runs.
- Reconnect flake check: `--repeat-each 5` on reconnect.e2e.ts passed 10/10.
- Live `npx playwright test --list`: `Total: 3 tests in 2 files`.
- `node .planning/tools/check-wave-collisions.mjs --pending`: OK.
- `git diff 918d2ed --name-only` lists only the five qa/e2e/mock files.
- Nothing was left listening on 18196 or 13106 after the runs. Nothing touched 8088, 8089, 3000, 18090 or 13000, and no tmux command was run.

## Deviations from Plan

1. **Double-drop timing (checker note):** the plan put the two drops 300 ms apart. The FE's first reconnect delay is full-jitter 0..500 ms, so a fixed 300 ms gap might hit nothing or might race. The second drop now waits on `mockState().connections.total` increasing, then fires, and asserts `dropped >= 1`, so it always hits the reconnecting socket.
2. **Broadcast split into two tests:** the destructive-cancel test first repeats the plain broadcast, so the "count still 1" check stands on its own without depending on test order.
3. **Extra helper `mockAgents()`** (GET /api/agents) maps names to ids for the `lastBroadcast` check. `chip()` and `MOCK_PORT` are exported too.
4. **Environment (not committed):** set up the same way as 07-01. Root `node_modules` is a directory of per-entry symlinks to the main checkout; `server/node_modules` and `qa/node_modules` are symlinks. The plan-head ledger file was not written under `.git/worktrees` because the sandbox blocks it, so the base is recorded here as 918d2ed.

## Known Stubs

None.

## Threat Flags

None. T-07-09 is mitigated: support.ts derives its URL only from MOCK_PORT with the reserved-port guard, the page URL comes from the mock config's baseURL, and no spec runs a shell or tmux command. T-07-10 is mitigated: there is a reset per test, two consecutive runs plus a repeat-each run, and the observer records transient states instead of relying on timing.

## Self-Check: PASSED

- All five files exist under qa/e2e/mock/.
- Commits 64ea261, ab29fe2 and 951a7a7 are ancestors of HEAD.
