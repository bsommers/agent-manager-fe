# Checkpoint 2026-11-15 (agent-manager-fe) - Phase 8 all 3 waves merged (local, unpushed; gate green)

## Decisions (user, standing)
- Per wave: plan (gsd-planner) -> check (gsd-plan-checker) -> parallel gsd-executor worktrees (ff-only to master sha first) -> merge --no-ff -> full gate -> push only on explicit user go-ahead (each push needs a fresh "yes"; approvals expire).
- Subagents: Sonnet 5.5 default (planner too), Opus only for hard tasks, haiku mechanical; always pass explicit `model`; terse output. User wants parallel subagents as much as possible.
- Closing an agent must not kill tmux; gateway enforces destructive ops (confirm exactly true); port 8088 is the user's nginx, also do not touch :8089 gateway / :3000 vite or tmux qa-agent-1/qa-agent-2; no token in URL.
- Live QA runs on own ports (gateway 18090, vite 13000) with Playwright in the scratchpad (`.../scratchpad/qa/qa.mjs`, `qa2.mjs`); tear down only what I started.

## State (verified)
- Branch master, tree clean. origin/master = local master = 6c71bf7 (pushed). No worktrees besides main; no background jobs; my ports 18090/13000 free.
- Phase 6 complete: all 7 plans (06-01..06-07) merged. INT-03 and GW-04 ticked; GW-05 left unticked (MCP surface pending Phase 21). ROADMAP 06-0x and STATE.md updated.
- Review-fix pass (9 findings from wave 8-9 review, all real) merged and pushed: Host guard on /api, DELETE Idempotency-Key, idempotency cache never evicts in-flight (RATE_LIMITED when full), dispatch logs exceptions, AgentService late-callback guard + initialCmd timer cleared/unref, FE replay-ack fixes (no ghost agent, no stale update overwrite, pane layout kept).
- Gate on master: root 94 files / 1898 tests, server 26 / 643, tsc root+server, both builds, build:protocol, contract:check OK, tmuxKill count 0.
- Live QA PASSED after fixes: 1e two-tab sync, HTTP POST/DELETE live, 1b reload, 1c gateway restart/banner, Host guard, DELETE idempotency.
- Flaky: server hardening.test.ts "never terminates a responsive client" (re-run once, never edit).

## Deviations to remember
- FE create-ack fix depends on agent:added arriving before the ack on the same connection (server publishes in that order).
- Edited pinned tests on purpose: index.test.ts (waits for agent:added), agentStoreRoster.test.ts (agent:added before ack), operations.test.ts (removed "destructive ops have no HTTP binding" invariant).
- Logging uses console.error (repo has no logger).

## Open
1. RESOLVED: daemons-menu request was for the bilterm session, not this repo (ignore).
2. xterm pageerror `reading 'dimensions'` (stack: xterm Viewport.syncScrollArea -> renderService.dimensions; headless on pane mount). Not fixed, cause unconfirmed (suspect dispose/rAF race).
3. Not live-tested: RATE_LIMITED eviction path, FE replay-ack races (unit-tested only); QA steps 1a, 1d, broadcast/destructive modal, ack-timeout paths.
4. Plan 05-04; Phase 1 close (01-EVIDENCE.md); Phase 8 (auth); Phase 7.

## Push command
`GH_TOKEN=$(gh auth token --user bsommers) git push origin master` (active gh account nonont1010 has no write access). Ask first.


## Phase 8 (auth) status 2026-11-12
- Pushed: origin/master = 84193b1 (d8a04ac checkpoint + xterm dimensions fix 1345b39 + Phase 8 CONTEXT).
- Local only (ahead of origin): D-13 lock (hello body), 08-RESEARCH, 5 plans (08-01..05) checked, wave 11 merged (08-01 server auth core, 08-03 FE token/transport). Gate green: root 104 files/2123 tests (+1 todo), server 30/749, tsc x2, builds, contract:check OK, tmuxKill 0.
- User confirmed the 8 default decisions (08-01 PLANS-NOTES). Token delivery = hello body.
- Next: wave 12 = 08-02 (server wiring, owns index.ts/apiRouter.ts) + 08-04 (FE dialog/logout) in parallel worktrees (ff-only to master sha), merge, gate; then wave 13 = 08-05 (smoke, docs, QA). Push only on fresh "yes".
- Executor worktrees symlink node_modules; old worktrees under .claude/worktrees/ can be removed after merge.

- Verified 2026-11-13: tree clean at d4a57f1, master 16 ahead of origin (84193b1), no extra worktrees. Resume: "start wave 12".

## Update 2026-11-15: wave 12 merged
- 08-02 (server wiring) and 08-04 (FE dialog/logout) merged --no-ff; master 27 ahead of origin (84193b1), unpushed.
- Gate: root 113 files / 2281 tests (+2 todo), server 33 / 845, tsc x2, builds, build:protocol, contract:check OK, tmuxKill 0.
- Next: wave 13 = 08-05 (smoke-auth.mjs, operator docs + nginx, ADR-013, QA checklist, 08-EVIDENCE.md). Must record: Phase 13 workspace storage keys must be named `agent-manager.*` (logout prefix sweep). Then review, verify, Phase 8 live QA (18090/13000). Push needs fresh "yes".

## Update 2026-11-15: wave 13 merged (Phase 8 code+docs complete)
- 08-05 merged; smoke-auth.mjs 9/9 PASS; gate: root 113/2281, server 33/845, tsc x2, builds, contract OK, tmuxKill 0. Master ~34 ahead of origin (84193b1), unpushed.
- 08-EVIDENCE.md: 12 browser QA steps PENDING-HUMAN (7, 11 pass via smoke; 2, 5 server-side only).
- Remaining for Phase 8: code review, verify, live QA on 18090/13000, STATE.md + REQUIREMENTS INT-02 tick. Hand-offs: Phase 13 keys `agent-manager.*`; Phase 21 Copy diagnostics via redact.ts.
- Push needs fresh "yes".

## Refresh (verified): tree clean, master 35 ahead of origin (84193b1), single worktree, no background jobs.
- Next step: "review and verify" for Phase 8 (code-review + verifier agents, sonnet, parallel), then live QA 18090/13000, then STATE.md + INT-02 tick. Push only on fresh "yes".

## Update 2026-11-15 (review + verify done)
- Verifier: 4/4 roadmap criteria, no code gaps, human_needed (browser QA in 08-EVIDENCE.md). Reviewer: 0 critical, 4 WR, 6 IN (08-REVIEW.md).
- Fixed and merged (9fc262b): WR-01 (auto-trust XFF only from loopback peer; TRUST_PROXY=0 disables), WR-02, WR-03, WR-04, IN-01, IN-06a/c. Not fixed: IN-02..05, IN-06b (listed in 08-FIXES.md).
- Gate green after merge: root 113/2307, server 33/858, tsc, builds, protocol, contract OK, tmuxKill 0, smoke-auth 9/9. Fix worktree removed.
- INT-02 deliberately left unticked until live browser QA. Master ahead of origin (unpushed; push needs fresh "yes").
- Next: Phase 8 live QA on 18090/13000, tick INT-02, then push.

## Refresh 2026-11-17 (verified)
- Tree clean, one worktree, no background jobs, ports 18090/13000 free. Master ahead of origin (unpushed; push needs fresh "yes").
- State unchanged from "Update 2026-11-15 (review + verify done)": review fixes merged, gate green, INT-02 unticked pending browser QA.
- Next: Phase 8 live QA on 18090/13000 (Playwright in scratchpad), tick INT-02, then ask about push.

## Refresh 2026-11-17 (pre-compact, verified)
- Tree clean, one worktree, no background jobs. Master ahead of origin, unpushed (push needs fresh "yes").
- Unchanged: Phase 8 review fixes merged (9fc262b), gate green, INT-02 unticked pending live browser QA.
- Next: Phase 8 live QA on 18090/13000, tick INT-02, ask about push.

## Refresh 2026-11-20 (post Phase 8 live QA)
- Phase 8 COMPLETE: live browser QA passed 2026-11-17 (steps 1-6, 8-10; 12 optional TLS not run); results in 08-EVIDENCE.md section D. INT-02 ticked (REQUIREMENTS.md line 23), STATE.md updated.
- Master 51 ahead of origin (84193b1), NOTHING pushed. Push needs a fresh explicit "yes": `GH_TOKEN=$(gh auth token --user bsommers) git push origin master`.
- Tree clean, 1 worktree, no background jobs, my ports 18090/13000/13001 free. QA scripts in scratchpad qa/ (qa8.mjs, qa8b.mjs).
- Unfixed review items: IN-02..05, IN-06b (see 08-FIXES.md).
- Next candidates (user has not chosen): plan 05-04, Phase 1 close (01-EVIDENCE.md), Phase 7, remaining live-QA gaps; GW-05 open until Phase 21.

## Refresh 2026-11-21 (pre-compact)
- Unchanged since 2026-11-20 refresh: Phase 8 complete (INT-02 ticked), tree clean, master 52 ahead of origin (unpushed; push needs fresh "yes"), no worktrees/jobs. Next: user picks 05-04 / Phase 1 close / Phase 7.

## Refresh 2026-11-23 (pre-clear)
- State: master clean, 53 ahead of origin (84193b1), no worktrees/jobs/ports.
- User decision 2026-11-23: "1 then 2; then do Phase 7" = (1) push the 53 commits, (2) plan 05-04 + Phase 1 close (01-EVIDENCE.md), (3) then Phase 7 (full GSD flow). User asked to checkpoint and /clear first.
- Push approval was given before the clear: on resume, confirm once ("push 53 commits?") then run `GH_TOKEN=$(gh auth token --user bsommers) git push origin master`.
- First command after clear: verify `git status -sb`, then push, then plan 05-04.

## Refresh 2026-11-24 (pre-compact)
- Pushed: 54 commits, origin/master = local master = 1187345 (before this checkpoint commit). Push done via `GH_TOKEN=$(gh auth token --user bsommers) git push origin master`.
- Tree clean otherwise, no worktrees/jobs/ports.
- Next (user plan): plan 05-04 (gsd-planner, sonnet) -> Phase 1 close (01-EVIDENCE.md) -> Phase 7 full GSD flow. Pushes need a fresh "yes".

## Refresh 2026-12-03
- 63d78cd: plans 05-04a (wave 5, themes/tokens/terminal, Task 1 = axe-core human checkpoint) + 05-04b (wave 6, reduced motion, axe audit, docs, gate); both passed plan-checker. Not executed.
- Phase 1 closed: section 5 manual QA PASS live (18 steps, own stack 18090/13000, isolated TMUX_TMPDIR so tmux discovery cannot attach to user sessions like bilterm). Evidence in 01-EVIDENCE.md.
- New follow-up bug: after gateway restart (1c), rediscovered panes render stacked at the same Grid position (one covers the other's Close button, blank terminal).
- QA tip: start the QA gateway with TMUX_TMPDIR on /datanapps; otherwise discovery attaches to the user's tmux sessions.
- Next: Phase 7 full GSD flow. Pushes need a fresh "yes".

## Refresh 2026-12-03 (Phase 7 in progress)
- Pushed: origin/master = bda2b22. Local ahead: 2118d74 (07-CONTEXT, --auto defaults accepted by user), abef411 (plans 07-01..05, checker PASS; 07-04 slow real-launch test gated by DEV_MOCK_LAUNCH_TEST), 918d2ed (wave 14 merged: 07-01 mock gateway in server/src/mock).
- Gate after wave 14: root 114 files / 2357 (+2 todo), server 34 / 908, tsc x2, builds, build:protocol, contract:check OK; mock imports no tmux/pty/ssh (grep "tmuxKill" hit is the pre-existing AgentService import, not new).
- Wave 15 running in 3 parallel worktrees (base 918d2ed): 07-02 scenarios+conformance (server only), 07-03 qa mock e2e specs (ports 18196/13106), 07-04 dev:mock launcher + test:e2e + CI e2e job + docs (ports 18197/13107). Then wave 16: 07-05 (auth-fail + partial-broadcast specs, full gate incl. npm run test:e2e).
- User approved editing packages/protocol/src/__tests__/ci-workflow.test.ts (CI policy test) for the e2e job; contract files untouched.
- Push of local commits: classifier blocked one attempt; needs an unambiguous user "yes, push".

## Refresh 2026-12-03 (Phase 7 executed)
- All 5 Phase 7 plans merged on master (waves 14-16, last merge aaefec9). Worktrees removed. Local only, not pushed (origin/master = bda2b22).
- Gate on master: root 119 files / 2462 (+2 skipped, 2 todo), server 38 / 978, tsc x2, builds, build:protocol, contract:check OK, `npm run test:e2e` 9/9 (run with MOCK_PORT/MOCK_VITE_PORT overrides; defaults 18190/13100).
- Fixed a load-sensitive timing assertion in server/__tests__/mockScenarios.test.ts (a8b4d47).
- INT-09 left unticked until the CI `e2e` job runs green after a push (needs explicit user "yes, push").
- `npm run dev:mock` gives an offline UI; launcher real-launch tests need DEV_MOCK_LAUNCH_TEST=1.
- Next candidates: push + watch CI; 05-04a/b (needs axe-core sign-off); pane-stacking bug after gateway restart.
