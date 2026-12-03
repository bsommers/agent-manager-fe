---
phase: 07-offline-mock-server-and-dev-tooling
plan: 04
subsystem: dev-tooling / CI
status: complete
tags: [mock, launcher, ci, e2e, docs, INT-09]
requires: ["07-01"]
provides:
  - "scripts/dev-mock.mjs: parseLauncherArgs(argv, env) -> { kind: 'run', mockPort, vitePort, forward } | { kind: 'help', text }"
  - "root npm scripts dev:mock and test:e2e"
  - "CI e2e job with failure-only upload-artifact (v4.6.2 SHA pin)"
affects: [07-05]
tech-stack:
  added: []
  patterns:
    - "Launcher children run detached (own process group); shutdown signals -pgid SIGTERM, then SIGKILL after 3 s"
    - "Port probes bind 127.0.0.1 briefly; never connect to other ports"
key-files:
  created:
    - scripts/dev-mock.mjs
    - scripts/__tests__/dev-mock.test.ts
  modified:
    - package.json
    - .github/workflows/ci.yml
    - packages/protocol/src/__tests__/ci-workflow.test.ts
    - docs/RUNNING.md
    - qa/README.md
    - server/README.md
decisions:
  - "Launcher exits 2 on bad arguments or reserved ports, 1 on a busy port, 0 after a signal, and the child's non-zero code (or 1) when a child exits on its own"
  - "dev:mock and test:e2e are inserted mid-scripts so the package.json diff is two pure additions"
  - "Real-launch test uses scenario slow when SCENARIO_NAMES has it, else normal (07-02 adds slow in parallel)"
metrics:
  duration: "~5 min"
  completed: 2026-12-03
actuals:
  tokens: 8500
  tasks: 3
  commits: 3
plan_head_before: 918d2ed7a9520fb475ee665255baa1e78ec9d740
plan_head_after: 6912112ea70a6e814537ca174509f4de2d92e898
---

# Phase 7 Plan 04: dev:mock launcher, root test:e2e, CI e2e job and docs Summary

`npm run dev:mock` starts the seeded offline mock and then vite pointed at it, using only Node built-ins. It refuses reserved, equal and busy ports before spawning anything, and stops both process groups on Ctrl-C, SIGTERM or SIGHUP. `npm run test:e2e` runs the qa mock suite. CI runs that suite in its own `e2e` job and uploads the Playwright report only when the job fails.

## What was built

- **Task 1 (tracer, 81726c0):** `scripts/dev-mock.mjs` and its test file, plus two root scripts.
  - The launcher spawns `npm --prefix server run mock -- --port <p> ...`, waits up to 60 s for `/api/health`, then spawns `node_modules/.bin/vite --strictPort --host 127.0.0.1` with `VITE_BACKEND_URL` set and `VITE_DEMO_MODE=0`. Each child is detached into its own process group.
  - It prints `UI: ... mock: ... (Ctrl-C stops both)` once vite starts.
  - `main()` runs only when the file is executed directly, so the test can import `parseLauncherArgs`.
  - `dev-mock.test.ts` has 35 cases: 33 fast and 2 real-launch cases gated behind `DEV_MOCK_LAUNCH_TEST`.
- **Task 2 (e652081):** a new `e2e` job, with the `test` job left byte-identical. The job uses the same checkout and setup-node pins, caches all three lockfiles, runs root, server and qa `npm ci` and `build:protocol`, installs chromium with `npx playwright install --with-deps chromium`, runs `npm run test:e2e`, and finally runs `Upload Playwright report` (`if: failure()`, upload-artifact `ea165f8...` # v4.6.2, 7 days, `if-no-files-found: ignore`). The upload SHA was re-checked with `git ls-remote`. The policy test now allows three unique action names and has two new cases: uploads happen only on failure, and the e2e job runs the mock e2e while the test job does not.
- **Task 3 (6912112):** docs.
  - RUNNING.md gains Method C (`dev:mock`) and an "End-to-end tests" section.
  - qa/README.md is retitled to cover both drivers and gains a "Mock e2e (offline)" section. The live-stack lines are unchanged.
  - server/README.md gains "Offline mock gateway": CLI and env, scenarios, control routes and their guards, guarantees and tests.
  - Scenario parameters are not copied; the docs link to `server/src/mock/scenarios.ts`, which 07-02 adds.

## Verification

- `DEV_MOCK_LAUNCH_TEST=1 npx vitest run scripts/__tests__/dev-mock.test.ts`: 35/35 passed. With SIGTERM and with SIGINT, the launcher exits 0 within 5 s and both ports are free afterwards. Without the flag: 33 passed, 2 skipped.
- `npm --prefix server test -- __tests__/mockServer.test.ts`: 50/50 passed.
- `MOCK_PORT=18197 MOCK_VITE_PORT=13107 npm run test:e2e`: 1/1 passed.
- Manual smoke: `MOCK_PORT=18197 MOCK_VITE_PORT=13107 npm run dev:mock -- --scenario normal --seed 7` served the UI with 200, and `/__mock/state` reported normal/7. After SIGTERM to that process group, both ports were free and no process from this worktree was left. With `--scenario flaky` (not yet accepted here), the mock exits 2, the launcher reports it and exits 2, and the ports stay free.
- `ci-workflow.test.ts`: 9/9 passed; 3 of them failed before the workflow edit. Ruby YAML parse lists jobs test and e2e. `npx vitest run packages/protocol`: 542/542 passed. `npm run contract:check`: OK.
- `npx tsc --noEmit` passes and `npm run build` succeeds.
- Root `npx vitest run`: 2391 passed, 2 skipped and 2 todo. One failure was the known `server/__tests__/hardening.test.ts` liveness flake; that file passed 47/47 on rerun.
- `check-wave-collisions.mjs --pending` exits 0.
- At the end nothing listens on 18190, 13100, 18195, 13105, 18197 or 13107. Nothing touched 8088, 8089, 3000, 18090 or 13000, and no tmux command was run.
- Acceptance: `git diff` on package.json adds two lines and removes none; every import in the launcher is `node:`; the lockfiles are unchanged; under packages only `ci-workflow.test.ts` changed; the upload-artifact pin and `npm run test:e2e` each appear once in ci.yml.

## Deviations from Plan

1. **[Rule 3 - Blocking] Launch scenario:** 07-02 runs in parallel, so this worktree's mock accepts only `normal`. The real-launch test uses `slow` when `SCENARIO_NAMES` includes it and `normal` otherwise, so it checks the intended scenario once 07-02 is merged. For the same reason, the manual smoke used `--scenario normal --seed 7` instead of `flaky`.
2. **Ports (orchestrator instruction):** manual and e2e runs used 18197/13107 instead of the plan's 18195/13105 or the 18190/13100 defaults, and the final `ss` check covered all six ports.
3. **TDD commit granularity:** each task has one commit. RED was confirmed before GREEN in both cases: the missing module in Task 1, and 3 failing policy cases in Task 2.
4. **Environment (not committed):** root `node_modules` is a real directory of per-entry symlinks into the main checkout, so vite's cache stays local. `server/node_modules` and `qa/node_modules` are plain symlinks.

## Known Stubs

None. The docs describe the six scenarios and `scenarios.ts`, both of which 07-02 delivers in the same wave.

## Threat Flags

None beyond the plan's threat model. T-07-11 and T-07-12 are mitigated: only the two spawned groups (negative pids) are signalled, ports are probed and refused before anything is spawned, and the tests assert the ports are free after shutdown. T-07-13 is mitigated by the SHA pin and the three-action allowlist test. T-07-SC: no package was added.

## Self-Check: PASSED

- Files: scripts/dev-mock.mjs and scripts/__tests__/dev-mock.test.ts exist, and all modified files are present.
- Commits 81726c0, e652081 and 6912112 are ancestors of HEAD.
