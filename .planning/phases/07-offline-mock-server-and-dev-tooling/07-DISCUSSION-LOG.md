# Phase 7 Discussion Log (--auto, 2026-12-03)

All gray areas auto-selected; each resolved with the recommended default (see 07-CONTEXT.md D-01..D-15).

- [auto] Mock form: separate Node WS+HTTP process in server/src/mock (not in-browser MockAdapter)
- [auto] Scenario selection: --scenario/--seed flags + MOCK_SCENARIO/MOCK_SEED env; single seeded PRNG
- [auto] Control: loopback-only /__mock control endpoint for e2e (scenario switch, drop sockets, reset)
- [auto] Ports: mock 18190, vite 13100 (avoid user stack and live-QA ports)
- [auto] Conformance: server vitest validating every outbound frame + same-seed determinism test
- [auto] E2E: qa/e2e/mock/*.e2e.ts, separate Playwright config with webServer; chrome locally, bundled chromium in CI
- [auto] CI: separate e2e job, report artifact on failure

Deferred: port manual-qa to mock; pane-stacking bug fix.
