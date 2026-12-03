# QA drivers: live stack (docs/qa-test-plan.md section 5) and offline mock e2e

This package holds two Playwright drivers. The live-stack driver (`playwright.config.ts`, the sections Run, Layout
and Output below) drives the running stack. The mock e2e (`playwright.mock.config.ts`, section
[Mock e2e (offline)](#mock-e2e-offline)) starts its own offline mock gateway and vite. Each config ignores the
other's specs.


Playwright driver for the manual QA in `docs/qa-test-plan.md` (steps 1, 1a-1d, 2-13). It runs against the stack that is
already running (frontend, gateway, real tmux). It never starts or stops servers and never touches `qa-agent-*` tmux
sessions; it only creates and removes agents/sessions named `qa-e2e-*`. Step 12b asserts that closing an agent leaves its tmux session running, and step 13 exercises the "Kill tmux session..." control (Cancel keeps the session, Confirm ends it).

## Run

    cd qa && npm ci && npx playwright test

Env overrides: `QA_BASE_URL` (default `http://localhost:3000`), `QA_BACKEND_URL` (default `http://localhost:8089`),
Uses installed Google Chrome (`channel: 'chrome'`).

Prerequisites: tmux, Google Chrome, and a system `ffmpeg` with libvpx-vp9 (Playwright 1.64 wants its own ffmpeg build
at `~/.cache/ms-playwright/ffmpeg-1013`; if it is missing, run `npx playwright install ffmpeg`).

## Layout

- `e2e/manual-qa.e2e.ts` - one test, one page, steps run in order (`test.step`), so a single `video.webm` covers the whole session. A failing step is recorded and the run continues.
- `e2e/manual-qa-fixme.e2e.ts` - steps 1a and 1c as `test.fixme` (need the gateway stopped/restarted).
- Specs are named `*.e2e.ts` so root vitest (`*.test.*`/`*.spec.*`) never collects them.

## Output (git-ignored except QA-REPORT.md)

- `test-results/<test>/video.webm` - whole-run video
- `test-results/steps/*.png` - one screenshot per step; `test-results/step-results.json` - per-step PASS/FAIL
- `playwright-report/index.html` - html report (`npx playwright show-report`)
- `QA-REPORT.md` - written summary of the last run

## Mock e2e (offline)

    npm run test:e2e                  # from the repo root
    npm --prefix qa run test:mock     # same thing; or `npm run test:mock` inside qa/

`playwright.mock.config.ts` has two `webServer` entries: the offline mock gateway
(`npm --prefix server run mock -- --port <p> --scenario normal --seed 1`, which builds the protocol first) and the
repo's vite with `VITE_BACKEND_URL` pointed at the mock and `VITE_DEMO_MODE=0`. Both use `reuseExistingServer: false`,
so the run refuses to start when 18190 or 13100 is already in use, and both are stopped with SIGTERM afterwards.
`MOCK_PORT` and `MOCK_VITE_PORT` override the ports; 8088, 8089, 3000, 18090 and 13000 are refused when the config
loads. One worker, video off, trace and screenshot kept on failure. Local runs use the installed Google Chrome; with
`CI` set the bundled chromium is used (`npx playwright install --with-deps chromium`).

Scenarios the specs can switch to through the control endpoint (see
[server/README.md](../server/README.md#offline-mock-gateway)): `normal`, `flaky`, `auth-fail`, `slow`,
`large-output`, `partial-broadcast-failure`.

Layout:

- `e2e/mock/*.e2e.ts` - the mock specs; shared helpers go in `e2e/mock/support.ts`.
- Each test starts from a known world by resetting the mock through `POST /__mock/reset` (`{ scenario?, seed? }`);
  reconnect tests drop every socket with `POST /__mock/drop`.
- The live config (`playwright.config.ts`) ignores `e2e/mock`, and the mock config only collects `e2e/mock`.

Output (git-ignored):

- `test-results/mock/` - traces and screenshots of failed tests
- `playwright-report/mock/index.html` - html report (`npx playwright show-report playwright-report/mock`)

CI: the `e2e` job in `.github/workflows/ci.yml` installs root, server and qa dependencies and the bundled chromium,
runs `npm run test:e2e`, and on failure uploads `playwright-report/mock` and `test-results/mock` as the
`playwright-report-mock` artifact (kept 7 days).

Set `TMPDIR` to a disk-backed directory if `/tmp` is a RAM-backed tmpfs.
