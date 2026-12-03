---
gsd_state_version: "1.0"
milestone: v1.1
milestone_name: Fan-out Close-out (active)
current_phase_name: "wave 3: 02-03, 05-02, 05-03, plus pulled-forward Phase 10 slice 10-01/10-02"
status: Wave 2 merged and green. Phase 3 (transport + connection UI) is complete pending manual QA. Phase 1 complete (manual QA passed 2026-12-03).
stopped_at: Phase 8 complete (live browser QA passed 2026-11-17; INT-02 ticked)
last_updated: "2026-11-12T04:00:09.423Z"
last_activity: 2026-11-08
last_activity_desc: "Phase 2.1 complete (02.1-03 merged); gate passed (root 77 files / 1324 tests, server 13 / 208, tsc, builds, contract:check). INT-12 done. Flaky: server hardening liveness test under load"
state_head: ffc0dd556a405a52a505043e712d61473e20c797
progress:
  total_phases: 37
  completed_phases: 0
  total_plans: 27
  completed_plans: 27
---

# State

## Current Position

Milestone: v1.1 Fan-out Close-out (active, open only for a human QA checkpoint); v2.0 Live-Connected Command Center and v2.1 Multi-Backend and Fleet defined in ROADMAP.md
Phase: waves 1-3 merged (wave 3: 02-03, 05-02, 05-03, plus pulled-forward Phase 10 slice 10-01/10-02); wave 4 9.1 bug fixes merged; 02-04 merged (contract snapshot includes agent:kill killSession/confirm; contract:update was a no-op); Phase 2.1 wave 5 (02.1-01 JSON Schema, 02.1-02 operations catalog) merged; 02.1-03 (wave 6) merged, Phase 2.1 complete; Phase 6 plans 06-01..06-07 all merged (waves 7-10), live QA of W8+W9 passed; 05-04 planned as 05-04a/b; Phase 1 closed; Phase 7 (07-01..07-05, waves 14-16) merged, local gate green, awaiting first CI e2e run to tick INT-09
Status: Wave 2 merged and green. Phase 3 (transport + connection UI) is complete pending manual QA. Phase 1 complete (manual QA passed 2026-12-03).
Last activity: 2026-11-08 - Phase 2.1 complete (02.1-03 merged); gate passed (root 77 files / 1324 tests, server 13 / 208, tsc, builds, contract:check). INT-12 done. Flaky: server hardening liveness test under load

## Wave 1 results (merged, green)

| Plan | Result | Summary |
|------|--------|---------|
| 01-01 | Complete: VER-01 PASS, DOC-01 reconciled, manual QA (section 5) PASS 2026-12-03 | `.planning/phases/01-*/01-01-SUMMARY.md`, `01-EVIDENCE.md` |
| 02-01 | Complete: `packages/protocol` (`@agent-manager/protocol`) with hand-written table-driven validators for the 8 existing messages; FE (alias) and server (`file:` link to built dist) consume it | `02-01-SUMMARY.md` |
| 03-01 | Complete: Transport (500 ms x2 / 15 s full-jitter reconnect, 15 s ping / 10 s timeout heartbeat, 4401 auth_failed), WsAdapter, MockAdapter (explicit Demo mode), `connectionStore`, truthful `agentSocket` shim | `03-01-SUMMARY.md` |
| 04-01 | Complete: loopback-only bind (non-loopback HOST refused), Origin allowlist (403), 1 MiB frame cap (1009), app `pong`, hostile-frame guard, liveness reaping, `server/README.md` | `04-01-SUMMARY.md` |

Merged baseline (master 3beb488): root `npm test` 32 files / 311 tests, `npm --prefix server test` 8 files / 98 tests, `npx tsc --noEmit` clean, `npm run build` and `npm --prefix server run build` pass.

Not verified end to end: the FE heartbeat (03-01) and the gateway `pong` (04-01) are each covered by unit tests but have never run against each other; the first real check is manual QA or the Phase 7 e2e suite.

## Wave 2 results (merged, green)

| Plan | Result |
|------|--------|
| 02-02 | Complete: hello/hello_ack, capabilities, error codes, ping/update/history/approve client messages, reqId; protocol tests 70 -> 145; fixtures incl. 16 invalid cases |
| 03-02 | Complete: ConnectionStatusChip in Header, ConnectionBanner in App, RUNNING/ADR-007/ARCHITECTURE/README updated |
| 05-01 | Complete: `useModalFocus` focus trap/restore; DestructiveSafetyModal as alertdialog (initial focus Cancel), AddAgentModal and GlobalSearchModal dialog semantics |

Merged gate (master d17af86): root 39 files / 439 tests, server 8 files / 98 tests, tsc clean, build:protocol, root build and server build pass.

## Wave 3 results (merged, green)

| Plan | Result |
|------|--------|
| 02-03 | Gateway-to-client messages, additive Agent fields, HTTP shapes (`http.json` fixtures), full spec section 8 `LIMITS`, FE and gateway drift guards (`contractConstants.test.ts`); `AGENT_SPEC` exported |
| 05-02 | `uiStore`, shortcut registry (`src/keyboard`), Ctrl+K command palette, Ctrl+/ help overlay, xterm custom key handler for registered chords, `docs/KEYBOARD.md` |
| 05-03 | Keyboard move/resize of floating panes (10 px, Shift 50 px; no focus steal), named pane controls, status as text |

Merged gate (master after 05-02 merge): root 58 files / 753 tests, server 10 / 108, tsc, build:protocol, builds, collision check pass. Watch: `server/__tests__/hardening.test.ts` "never terminates a responsive client" flaked once under load in a worktree.

## Phase 9.1 results (QA bug fixes, merged, green)

| Plan | Result |
|------|--------|
| 09.1-01 | xterm parser handlers consume terminal queries (DA1/DA2/OSC 10/11 etc.), so no reply is forwarded as `agent:input` (QA-01) |
| 09.1-02 | `src/styles/zLayers.ts` single scale, overlays portalled to `document.body`, bounded `bringToFront` (QA-02, ADR-009) |
| 09.1-03 | `agent:kill {agentId, killSession, confirm}`; gateway refuses `killSession` without `confirm: true`; `execFile` argv `kill-session -t =<name>`, strict name, registry agents only (QA-03 gateway) |
| 09.1-04 | "Kill tmux session..." control via DestructiveSafetyModal; close still leaves tmux running; QA driver steps 12b and 13 (QA-03 UI) |

Gate (master 467d0d0): root 68 files / 1037 tests, server 13 / 208, tsc, builds pass. Live QA re-run: 17 PASS, 0 FAIL, 2 FIXME (`qa/QA-REPORT.md`). Pending after 02-04 merges: `npm run contract:update`, check the only diff is `killSession`/`confirm` on `agent:kill`, then `contract:check`. The FE does not handle `agent:error` yet (a refused kill shows the 10 s notice).

## Phase 10 slice results (pulled forward 2026-11-07, merged, green)

| Plan | Result |
|------|--------|
| 10-01 | Live roster starts empty and follows `agent:init_list`; Add Agent sends `agent:create` with a pending pane, reconciled by name/mode/targetHost (FIFO, new ids only) or rolled back with a toast at 10 s; kill via gateway; status badges; Demo mode unchanged. Known limit: create timeout starts at send time |
| 10-02 | `server/__tests__/rosterContract.test.ts` pins gateway behavior (full init_list after create/kill/connect, `agent:update` ignored); RUNNING, ARCHITECTURE, ADR-008 and QA plan (steps 1a-1c) updated |

Deferred from Phase 10: reqId correlation, typed errors, `agent:added/removed/updated` (Phase 6), rename/tags/group via `agent:update` (gateway lacks it), stale markers, auth (Phase 8). Known gateway bug: a failed driver spawn registers an unannounced agent that can appear in a later snapshot.

## Wave 2 plan set (execute in parallel worktrees; file ownership is disjoint, checked by `node .planning/tools/check-wave-collisions.mjs --pending`)

| Plan | Phase | Wave | Depends on | Owns |
|------|-------|------|------------|------|
| 02-02 | 2 Shared Protocol Package | 2 | 02-01 (done) | `packages/protocol/src/{fieldspec,validate,capabilities,errors,messages,index}.ts`, `packages/protocol/src/__tests__/{conformance,validate-v2,errors}.test.ts`, `packages/protocol/fixtures/{client,server,invalid}.json`, the contract spec doc (corrections only) |
| 03-02 | 3 Transport and Connection State | 2 | 03-01 (done) | `ConnectionStatusChip.tsx`, `ConnectionBanner.tsx` (+ tests), `Header.tsx`, `Header.test.tsx`, `App.tsx`, `App.test.tsx`, `docs/RUNNING.md`, `docs/RATIONALE_AND_DESIGN_DECISIONS.md`, `docs/ARCHITECTURE.md`, `README.md` |
| 05-01 | 5 Keyboard-First and Accessibility | 2 | - (no functional dependency; shares no file with 03-02 or the package.json owners) | `src/hooks/useModalFocus.ts` (+ test), `DestructiveSafetyModal.tsx`, `AddAgentModal.tsx`, `GlobalSearchModal.tsx` and their tests |

Owned by nobody in wave 2 (do not touch): `package.json`, lockfiles, `vite.config.ts`, `tsconfig.json`, `src/setupTests.ts`, `server/**`, `.github/**`, `Toolbar.tsx`.

Later plans already written (not wave 2): 02-03 (wave 3, needs 02-02: gateway-to-client messages, Agent fields, HTTP shapes, limits, drift guards), 02-04 (wave 4, needs 02-03: surface snapshot, `contract:check`, CI, owns root `package.json`). To plan after wave 2 merges: 05-02 and 05-03 (wave 3), Phase 6 (wave 4), 05-04 and Phase 8 (wave 5), Phase 7 (wave 6); see ROADMAP.md "Plan-level schedule".

Merge gate after each wave (run from the repo root after `npm ci` in the root and in `server/`): `npm run build:protocol && npm test && npx tsc --noEmit && npm run build && npm --prefix server test && npm --prefix server run build`, plus the collision script for the next wave. Expected counts only grow from 311 (root) and 98 (server).

## Decisions

- Contract: `docs/superpowers/specs/2026-11-07-fe-be-contract.md` reconciles the backend integration plan and the UI/integration milestones (log in its section 15).
- Port 8088 is canonical (code + ADR-006); `VITE_BACKEND_URL` is the FE setting, `VITE_WS_URL` stays as deprecated alias.
- Shared schema lives in `packages/protocol` (`@agent-manager/protocol`); FE resolves it by Vite alias + tsconfig paths, server by `file:` dependency to the built `dist`.
- Auth is first-message `hello` (token never in a URL). Non-loopback bind is refused until Phase 8.
- Requirement keys: `UX-nn` for UI milestones (the UI plan's `UI-nn` collides with shipped `UI-01`), `INT-nn`, `GW-nn`, `ADP-nn`.
- Plans are scheduled with one global wave counter (ROADMAP "Plan-level schedule"), not per phase, so later plans of a phase can overlap other phases' plans when files are disjoint.
- Phase 2 re-cut (2026-11-07): the unreviewed original 02-02 held ~25 messages, HTTP shapes and limits in 3 tasks of 8+ files, so it was split into 02-02 (engine, hello tracer, errors, client messages), 02-03 (server messages, Agent fields, HTTP, limits, drift guards) and 02-04 (the original 02-03: surface snapshot, `contract:check`, CI). Fixes made while re-verifying: the original had `agent:error` using an error list that was only created in a later task (reordered), omitted `BackendInfo.agentSpecs`, applied `reqId` to messages the spec does not give it, assumed the field-spec vocabulary (map, enum list, literal, JSON, tag-dispatched variants, cross-field rules) existed when it does not, and listed stale baselines.
- Phase 3 plan 03-02 gained README.md and docs/ARCHITECTURE.md updates (both still described the removed automatic mock fallback) and a precondition; CI in 02-04 uses Node 22 (Node 20 is past end of life).
- Phase 5 is split by file ownership: 05-01 (modal focus and labels) is the only part that shares nothing with Header.tsx, App.tsx or package.json, so it runs in wave 2; the palette, pane chrome and axe/theme work follow once 03-02 and 02-04 own those files.
- No registry packages are added in waves 1-2 (validators and the focus trap are hand-written); 05-04 and Phase 7 add devDependencies and need a Package Legitimacy Audit in their RESEARCH.md.
- Drift guards: 02-03 adds tests pinning `DEFAULT_BACKOFF`/`DEFAULT_HEARTBEAT` (FE) and `MAX_PAYLOAD_BYTES` (gateway) to the package's `LIMITS`.
- External repos (cvm, climah, mads, mad) are read-only inputs; adapters use recorded fixtures committed here.

## Open items for a human

1. DONE 2026-12-03: Phase 1 manual QA passed (01-EVIDENCE.md). Follow-up: panes stacked in Grid view after gateway-restart rediscovery (see 01-EVIDENCE.md notes).
2. When creating worktrees for wave 2, base them on current master: wave-1 executors started from the pre-planning commit 95521d0 and had to fast-forward before they could read their plans.

## Open questions (from the backend plan, to resolve in Phases 24-26)

1. Does climah expose an approve/deny command for gates, or must one be added upstream?
2. Is a climah `Agent` per run, per level or per agent name within a run (proposed: per agent name)?
3. cvm interactive attach (WS PTY) is out of scope; track as upstream feature.
4. mads has no remote; it needs one before becoming a hard dependency (Phase 26 is optional).

## Interim behavior to remember

- Since the Phase 10 slice, live mode starts with an empty roster filled from the gateway; Demo mode (`VITE_DEMO_MODE=1`) keeps the seed agents.
- Until 03-02 merges there is no visible connection indicator in the UI (the state exists in `connectionStore` only).

## Notes

- Onboarded 2026-11-07. Fan-out/search code merged on master; docs plan checkboxes ticked by plan 01-01.
- Other agents write new files in docs/superpowers/plans/; do not commit them from GSD.
- Original baseline at 05b3782: root 23 files / 132 tests, server 7 files / 51 tests.

## Session

**Last session:** 2026-11-12T04:00:09.373Z
**Stopped at:** Phase 8 merged, review fixes merged (08-FIXES.md), verification human_needed; INT-02 left unticked until browser QA
**Resume file:** docs/CHECKPOINT.md
