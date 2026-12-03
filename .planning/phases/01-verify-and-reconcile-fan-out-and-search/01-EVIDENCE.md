# Phase 1 Evidence: Fan-out and Search Baseline

- Git short SHA: 95521d0
- Date: 2026-11-07

## Command results (VER-01)

| # | Command | Exit | Test Files | Tests |
|---|---------|------|-----------|-------|
| 1 | `npm test` (vitest run) | 0 | 23 passed (23) | 132 passed (132) |
| 2 | `npx tsc --noEmit` | 0 | - | - |
| 3 | `npm run build` (tsc + vite build) | 0 | - | - |
| 4 | `npm --prefix server test` | 0 | 7 passed (7) | 51 passed (51) |
| 5 | `npm --prefix server run build` (tsc) | 0 | - | - |

Counts equal the planning baseline (root 23 files / 132 tests, server 7 files / 51 tests).

## VER-01 status

PASS

## DOC-01 status

Docs reconciled (commit 340be4b). All deliverables verified present on disk before ticking: SessionManager `agent:broadcast` case, logBufferStore, BroadcastBar, DestructiveSafetyModal, GlobalSearchModal, NotificationToastManager (mounted in App.tsx), and matching tests. 27 steps ticked (planning baseline said 28; the 28th match was the checkbox-syntax example in the document header, not a step). No "DOC-01 gaps".

Source check found two plan wording claims not matching code, so README states what the code does: global search has a regex toggle but no case-sensitivity option (`caseSensitive: false` is fixed), and toasts are in-app only (no browser Notification API use).

## Manual QA

PASS (all 18 steps of docs/qa-test-plan.md section 5 passed live on 2026-12-03; see "Manual QA results" below).

## Manual QA results (2026-12-03, git 63d78cd)

Run by an agent with Playwright (headless Chromium, chrome-headless-shell 1255) against a private stack: gateway on 127.0.0.1:18090 (no token, loopback), vite on 13000 (`VITE_BACKEND_URL=http://localhost:18090`, `ALLOWED_ORIGINS=http://localhost:13000`). The gateway used an isolated tmux server (`TMUX_TMPDIR` on /datanapps) so its tmux discovery could not attach to the user's own sessions; `qa_a`/`qa_b` lived only there. Driver and screenshots: scratchpad `qa/run.cjs`, `qa/shots/`.

| Step | Result | Note |
|------|--------|------|
| 1 | PASS | qa-a / qa-b panes became ready with a shell prompt; sessions qa_a, qa_b created |
| 1a | PASS | Gateway stopped: Add Agent produced the create_failed notice "not connected", no pane; none appeared after restart |
| 1b | PASS | Reload restored qa-a and qa-b once each, no duplicates |
| 1c | PASS | After gateway-only restart UI panes = /api/agents snapshot = [Tmux: qa_a, Tmux: qa_b], no duplicates |
| 1d | PASS | No `N;Nc` fragments at either prompt; first typed command echoed unaltered |
| 1e | PASS | Agent created in tab 1 appeared in tab 2; closed from tab 2, vanished from tab 1 |
| 2 | PASS | Broadcast mode Selected, "2 agents targeted" |
| 3 | PASS | `qa-broadcast-ok` printed in both panes |
| 4 | PASS | `sudo qa-never-run` opened the safety modal |
| 5 | PASS | Cancel closed the modal; command not sent to either pane |
| 6 | PASS | Ctrl+Shift+F opened global search |
| 7 | PASS | Hits grouped under qa-a and qa-b (6 hits incl. command echoes and an extra group, see note) |
| 8 | PASS | Regex `qa-broadcast-.+` returned results |
| 9 | PASS | `qa-(` showed "Invalid regular expression", empty list, no crash |
| 10 | PASS | Choosing a qa-b hit closed the modal and focused qa-b |
| 11 | PASS | `exit` in qa-b raised toast "qa-b DISCONNECTED" |
| 12 / 12b | PASS | Both panes removed via UI; qa_a still listed, qa_b gone |
| 13 | PASS | Kill tmux session confirm named qa_a; Cancel kept it; Kill session removed pane and session |

Page errors: none (0 `pageerror` events; the known xterm "reading 'dimensions'" error did not occur). Console errors: 6, all `ERR_CONNECTION_REFUSED` WebSocket reconnect attempts while the gateway was deliberately stopped in 1a/1c.

Observations (not step failures):
- After the 1c reconnect the two discovered panes (`Tmux: qa_a`, `Tmux: qa_b`) were rendered stacked at the same position in Grid view, so `Tmux: qa_b` covered `Tmux: qa_a` and its Close button could not be clicked (pointer intercepted); `Tmux: qa_b` also showed an empty terminal above the tmux status line. Worth a look as a layout bug.
- Because that pane could not be closed, `Tmux: qa_a` stayed attached to qa_a during steps 2-13; it appeared as a third search group in step 7 and showed DISCONNECTED after step 13 killed qa_a. Steps were judged on qa-a / qa-b only.

