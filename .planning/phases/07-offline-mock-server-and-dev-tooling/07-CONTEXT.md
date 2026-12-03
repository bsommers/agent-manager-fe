# Phase 7: Offline Mock Server and Dev Tooling - Context

**Gathered:** 2026-12-03 (discuss-phase `--auto`; every decision is the recommended default, open to user override)
**Status:** Ready for planning

<domain>
## Phase Boundary

Full UI development and e2e testing with no real backend (INT-09):
1. `npm run dev:mock` serves the UI against a scriptable mock gateway (WS + the HTTP surface the FE uses) with scenarios `normal`, `flaky`, `auth-fail`, `slow`, `large-output`, `partial-broadcast-failure`, reproducible by seed.
2. The mock conforms to the shared protocol fixtures (`packages/protocol/fixtures/*.json`).
3. Playwright e2e (create, type, broadcast, search, reconnect) builds on the existing `qa/` driver and `npm run test:e2e` is green in CI.

Not in scope: new UI features, changes to the real gateway's behavior, changes to `packages/protocol` contract shapes.
</domain>

<decisions>
## Implementation Decisions

### Mock form and location
- **D-01:** The mock is a separate Node process speaking the real wire protocol (WS + HTTP), not the in-browser `MockAdapter`/`VITE_DEMO_MODE`. The FE runs unchanged through `WsAdapter`, pointed at the mock with `VITE_BACKEND_URL`. This exercises the real transport, reconnect, hello/auth and replay paths. `MockAdapter` and demo mode stay as they are.
- **D-02:** The code lives in `server/src/mock/` (entry `server/src/mock/index.ts`). It reuses `ws`, `express`, `tsx` and `@agent-manager/protocol` already in `server/package.json`, so no new runtime dependency. It must not import the real gateway services (no tmux, node-pty or ssh2). Shared pure helpers such as hello_ack builders may be imported if they are side-effect free.
- **D-03:** Mock agents are scripted fakes. Typed input is echoed back as output, with a small seeded prompt and response, so "type" is visible in e2e.

### Scenarios and determinism
- **D-04:** Select the scenario and seed with `--scenario <name> --seed <n>` flags or the `MOCK_SCENARIO`/`MOCK_SEED` env vars. The defaults are `normal` and seed 1.
- **D-05:** All randomness comes from one seeded PRNG (for example mulberry32) per scenario. The same seed gives the same frame sequence (types, ids, payload sizes, drop and failure points). Timing comes from scenario parameters, not `Math.random`.
- **D-06:** The scenarios mean:
  - `flaky`: drops the socket at seeded points, so the FE reconnects and replays.
  - `auth-fail`: requires a token, rejects the hello with `auth_failed` and closes with 4401, matching Phase 8.
  - `slow`: delays acks and output.
  - `large-output`: bursts output near the protocol limits in `limits.ts`.
  - `partial-broadcast-failure`: some targets of a broadcast return an error ack.
- **D-07:** A loopback-only control endpoint (`POST /__mock/...`) lets e2e switch the scenario, drop all sockets (the reconnect test) and reset state. It binds 127.0.0.1 only and exists only in the mock.

### Ports and dev script
- **D-08:** The default ports avoid the user's running stack: the mock uses 18190 and the mock-mode vite uses 13100, both overridable by env. The mock never touches 8088, 8089, 3000, 18090 or 13000.
- **D-09:** `npm run dev:mock` (root) starts the mock and vite together with `VITE_BACKEND_URL` pointed at the mock, and stops both on Ctrl-C. It uses a small Node launcher script and no new dependency such as `concurrently`.

### Conformance
- **D-10:** A server vitest suite drives the mock over a real WS client in each scenario. It validates every outbound frame with the protocol package's validators and schema, and checks that a fixture-driven exchange matches `packages/protocol/fixtures/server.json` shapes. A determinism test runs the same seed twice and expects identical frame logs.

### E2E and CI
- **D-11:** The mock e2e specs go in `qa/e2e/mock/*.e2e.ts`. They run under a new Playwright project, or a separate config `qa/playwright.mock.config.ts`, whose `webServer` launches the mock and vite. The existing live-stack specs (`manual-qa*.e2e.ts`) are unchanged and excluded from the mock run.
- **D-12:** The browser is local `channel: 'chrome'`, as today. In CI it is the bundled Playwright chromium (`npx playwright install --with-deps chromium`), selected by `CI` env.
- **D-13:** Root `npm run test:e2e` runs the qa package's mock e2e (`npm --prefix qa run test:mock`). Video recording is off for the mock project, with trace on failure.
- **D-14:** CI gets a separate `e2e` job in `.github/workflows/ci.yml` (so unit-test failures stay readable), using the same pinned action SHAs. It uploads the Playwright report as an artifact on failure. — **Reversibility:** reversible
- **D-15:** The e2e covers create, type, broadcast (including the partial-failure scenario), search, and reconnect (via the control endpoint drop). It has one auth-fail spec that shows the token dialog and no reconnect storm.

### Claude's Discretion
- The exact scenario parameter values, the PRNG choice, the control-endpoint paths and the launcher implementation.
- Whether the mock reuses gateway pure modules or reimplements them minimally, as long as the D-10 conformance test passes.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Requirement and roadmap
- `.planning/ROADMAP.md`: Phase 7 success criteria.
- `.planning/REQUIREMENTS.md`: INT-09.

### Protocol
- `packages/protocol/README.md`, `packages/protocol/SCHEMA.md`: message shapes and the validators.
- `packages/protocol/fixtures/{client,server,http,invalid}.json`: the conformance fixtures.
- `packages/protocol/src/limits.ts`: the size limits for `large-output`.
- `.planning/phases/08-auth-and-secure-transport/08-CONTEXT.md`: hello/hello_ack, token in the hello body, 4401/4429 and loopback rules.

### FE transport
- `src/services/backend.ts`: `VITE_BACKEND_URL` resolution and the loopback `ws://` rule.
- `src/services/adapters/WsAdapter.ts`, `src/services/adapters/MockAdapter.ts`: the existing in-browser mock, kept.

### Existing QA driver
- `qa/README.md`, `qa/playwright.config.ts`, `qa/e2e/manual-qa.e2e.ts`: the driver to build on.
- `docs/qa-test-plan.md`: the manual QA steps that the e2e mirrors.
- `.github/workflows/ci.yml`: the current CI job, with pinned action SHAs.

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `server/` already depends on `ws`, `express`, `tsx` and `@agent-manager/protocol`, which is everything the mock needs.
- `server/src/gateway`, `server/src/protocol`, `server/src/http` hold the real hello and ack logic, a reference for the mock's frames.
- `qa/` is a standalone Playwright 1.64.1 package with a single worker, specs in `*.e2e.ts` (never collected by vitest) and `QA_BASE_URL`.

### Established Patterns
- Tests sit in `__tests__/` next to the code they cover. The server uses vitest.
- No new package installs without need. The protocol must not change (`npm run contract:check` must show no diff).

### Integration Points
- Root `package.json` scripts get `dev:mock` and `test:e2e`. `server/package.json` gets a `mock` script.
- CI gets the e2e job.

</code_context>

<specifics>
## Specific Ideas

- Safety rules for any live run: leave 8088, 8089 and 3000 alone, and leave the tmux sessions qa-agent-1, qa-agent-2 and bilterm alone. The mock uses no tmux.

</specifics>

<deferred>
## Deferred Ideas

- Porting the live-stack manual QA (`manual-qa.e2e.ts`) to run against the mock: a later phase, if wanted.
- The pane-stacking bug after a gateway restart, found in Phase 1 QA: a separate fix, not Phase 7.

</deferred>

---

*Phase: 07-offline-mock-server-and-dev-tooling*
*Context gathered: 2026-12-03*
