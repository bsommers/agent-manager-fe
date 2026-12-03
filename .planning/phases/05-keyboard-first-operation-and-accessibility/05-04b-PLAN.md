---
phase: 05-keyboard-first-operation-and-accessibility
plan: 04b
type: execute
wave: 6
depends_on: ["05-04a"]
files_modified:
  - src/theme/motion.ts
  - src/theme/__tests__/motion.test.ts
  - src/styles/globals.css
  - src/a11y/__tests__/mainViews.test.tsx
  - docs/ACCESSIBILITY.md
  - src/App.tsx
  - src/components/agent/__tests__/TerminalViewMotion.test.tsx
  - src/components/agent/AddAgentModal.tsx
  - src/components/agent/AgentControls.tsx
  - src/components/agent/AgentPane.tsx
  - src/components/agent/TerminalView.tsx
  - src/components/layout/BroadcastBar.tsx
  - src/components/layout/CommandPalette.tsx
  - src/components/layout/ConnectionBanner.tsx
  - src/components/layout/ConnectionStatusChip.tsx
  - src/components/layout/DestructiveSafetyModal.tsx
  - src/components/layout/FloatingPane.tsx
  - src/components/layout/GlobalSearchModal.tsx
  - src/components/layout/Header.tsx
  - src/components/layout/NotificationToastManager.tsx
  - src/components/layout/OverlayPortal.tsx
  - src/components/layout/ShortcutHelp.tsx
  - src/components/layout/ThemeSelect.tsx
  - src/components/layout/TokenDialog.tsx
  - src/components/layout/Toolbar.tsx
  - src/components/layout/Workspace.tsx
autonomous: true
requirements: [UX-08]

estimate:
  tokens: 45000
  raw_tokens: 45000
  tasks: 2
  confidence: low

must_haves:
  truths:
    - "With the operating system set to reduce motion, no CSS animation or transition runs and the terminal cursor does not blink"
    - "An axe run (axe-core, colour-contrast rule excluded because jsdom has no layout) reports zero serious or critical issues on the workspace with panes, the broadcast bar, the palette, the shortcut help, global search, Add Agent, the destructive confirmation, the token dialog, the toast stack and the connection banner"
    - "No rule is silenced to get there: the only rule excluded is colour-contrast (covered by the 05-04a token tests), and the 05-04a negative control still proves the harness reports real violations"
    - "Reduced motion, the token system, how to run the audits, what jsdom cannot check and the live-browser procedure are documented in docs/ACCESSIBILITY.md"
  artifacts:
    - path: "src/theme/motion.ts"
      provides: "prefersReducedMotion and subscribeReducedMotion over matchMedia, safe when matchMedia is missing"
      exports: ["prefersReducedMotion", "subscribeReducedMotion"]
    - path: "src/a11y/__tests__/mainViews.test.tsx"
      provides: "Zero serious or critical axe issues on every main view"
      contains: "serious"
    - path: "docs/ACCESSIBILITY.md"
      provides: "Themes, tokens, reduced motion, audit procedure, WCAG criterion table"
  key_links:
    - from: "src/components/agent/TerminalView.tsx"
      to: "src/theme/motion.ts"
      via: "cursorBlink from prefersReducedMotion at creation and on change"
      pattern: "prefersReducedMotion"
    - from: "src/styles/globals.css"
      to: "src/components/layout/Header.tsx"
      via: "the reduced-motion block stops animate-pulse and transitions on every element"
      pattern: "prefers-reduced-motion"
    - from: "src/a11y/__tests__/mainViews.test.tsx"
      to: "src/a11y/axeHelper.ts"
      via: "runAxe over document.body for each view"
      pattern: "runAxe"
---

<objective>
Second half of Phase 5 criteria 3 and 4 for UX-08, after plan 05-04a: reduced motion, the axe audit with zero serious or critical issues on the main views (fixing what it finds) and docs/ACCESSIBILITY.md. This plan completes UX-08 pending the human live-browser check.

Purpose: the chrome pulses (animate-pulse in 6 places) and the xterm cursor blinks whatever the OS motion setting says (WCAG 2.3.3, and the OS setting is the user's request), and nothing has ever audited the rendered DOM against axe rules (WCAG 4.1.2 and related).

Output: a prefers-reduced-motion CSS rule and a terminal cursor that follows it, an audit test per main view with fixes in the owning components, and the accessibility docs.

Source audit: criterion 3 (axe) and the reduced-motion half of criterion 4 covered here; the theme half of criterion 4 and the harness are 05-04a; criteria 1 and 2 are 05-01 and 05-02; REQ UX-08 covered. No CONTEXT.md and no RESEARCH.md exist for Phase 5, so there are no locked decisions (no D-NN); fixed here as planner discretion: the OS setting alone drives reduced motion (no manual override, no new binding).

Hard boundaries: this plan installs no package (axe-core came with 05-04a), must not edit src/keyboard/commands.ts, anything under server/ or packages/, docs/KEYBOARD.md, or any existing test body. The component files in files_modified are the only places an audit fix may land; the new motion tests and mainViews test are the only new tests.
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@.planning/PROJECT.md
@.planning/ROADMAP.md
@.planning/STATE.md
@.planning/phases/05-keyboard-first-operation-and-accessibility/05-04a-PLAN.md
@src/styles/globals.css
@src/a11y/axeHelper.ts
@src/App.tsx
@src/components/agent/TerminalView.tsx
@src/components/layout/NotificationToastManager.tsx
@src/components/layout/BroadcastBar.tsx
@src/components/layout/DestructiveSafetyModal.tsx
@src/components/layout/TokenDialog.tsx
@docs/KEYBOARD.md

Facts the tasks rely on (verified in the tree):
- Animations in use: animate-pulse (6 places) and animate-in (2, a no-op without a plugin); the xterm option cursorBlink is true. No component listens for transitionend or animationend, so a near-zero duration (not zero) is safe. Baseline: no prefers-reduced-motion rule in src/styles, in xterm.css or in the built CSS.
- Overlays render through OverlayPortal into document.body, so axe runs over document.body. The uiStore Overlay values are palette, help, search, addAgent, token; the destructive confirmation, the broadcast bar (uiStore isBroadcastOpen), the toast stack and the connection banner are separate components. Tests run in Demo mode (setupTests stubs VITE_DEMO_MODE).
- runAxe (05-04a) returns all violations plus blocking (serious and critical) and excludes only colour-contrast. jsdom has no layout, so rules that need geometry (such as scrollable-region-focusable) cannot fire here; the live-browser pass in the verification list covers them.
- Baseline: record `npm test` and `npm --prefix server test` totals before the first change (counts only grow). `server/__tests__/hardening.test.ts` "never terminates a responsive client" is a known timing flake: rerun it alone once before treating a failure as real.
</context>

<tasks>

<task type="tracer" tdd="true">
  <name>Task 1: Tracer - the OS reduce-motion setting stops motion in CSS and in the terminal</name>
  <files>src/theme/motion.ts, src/theme/__tests__/motion.test.ts, src/styles/globals.css, src/components/agent/TerminalView.tsx, src/components/agent/__tests__/TerminalViewMotion.test.tsx</files>
  <read_first>src/styles/globals.css, src/components/agent/TerminalView.tsx, src/components/agent/__tests__/TerminalViewTheme.test.tsx, src/theme/theme.ts</read_first>
  <precondition>Plan 05-04a is merged: test -f src/a11y/axeHelper.ts and test -f src/styles/themes.css.</precondition>
  <behavior>
    - prefersReducedMotion() is true only when matchMedia('(prefers-reduced-motion: reduce)') matches, and is false when matchMedia is missing or throws; subscribeReducedMotion(callback) calls back with the new value on a change event and returns an unsubscribe that removes the listener
    - globals.css contains a prefers-reduced-motion reduce block (the test extracts that block by balanced braces, then asserts inside it) that sets animation-duration and transition-duration to a near-zero value (not zero), animation-iteration-count to 1 and scroll-behavior to auto, each with important, for all elements and both pseudo-elements, so animate-pulse stops pulsing
    - TerminalView passes cursorBlink false when reduced motion is requested and true otherwise, and updates term.options.cursorBlink when the setting changes, guarding for test doubles that lack options; the unsubscribe runs on unmount
    - the existing TerminalView, AgentPane, FloatingPane and Workspace tests pass untouched
  </behavior>
  <action>
RED first: write motion.test.ts (matchMedia fake with a controllable matches value and working add and remove listeners; missing and throwing matchMedia; subscribe and unsubscribe) and TerminalViewMotion.test.tsx (copy the vi.mock blocks from TerminalViewTheme.test.tsx so the Terminal double records constructor options and exposes an options object; cases: blink on by default, off when reduced motion is requested, option updated on a change event, listener removed on unmount). Include the CSS block assertion in motion.test.ts, reading globals.css with node fs. Run them and confirm they fail.

GREEN: create motion.ts, add the block to globals.css below the rules 05-04a added (extend, do not rewrite), and wire TerminalView (initial cursorBlink from prefersReducedMotion, a subscription in the same effect that creates the terminal, cleanup on unmount). Run the whole src/components, src/theme and src/a11y groups, tsc, and `npm run build`; confirm the built CSS contains the rule. Commit.
  </action>
  <verify>
    <automated>npx vitest run src/theme src/components src/a11y && npx tsc --noEmit && npm run build && grep -q -e 'prefers-reduced-motion' dist/assets/*.css</automated>
  </verify>
  <acceptance_criteria>
    - motion.test.ts at least 6 cases (including the CSS block) and TerminalViewMotion.test.tsx at least 4 (baseline: neither file exists)
    - the built CSS contains the prefers-reduced-motion rule (baseline: 0)
    - all existing test bodies pass untouched
  </acceptance_criteria>
  <done>The OS reduce-motion setting stops CSS animations and transitions and the terminal cursor blink, proven by tests and present in the built CSS.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Axe audit on every main view, fixes, docs and the full gate</name>
  <files>src/a11y/__tests__/mainViews.test.tsx, docs/ACCESSIBILITY.md, src/App.tsx, src/components/agent/AddAgentModal.tsx, src/components/agent/AgentControls.tsx, src/components/agent/AgentPane.tsx, src/components/agent/TerminalView.tsx, src/components/layout/BroadcastBar.tsx, src/components/layout/CommandPalette.tsx, src/components/layout/ConnectionBanner.tsx, src/components/layout/ConnectionStatusChip.tsx, src/components/layout/DestructiveSafetyModal.tsx, src/components/layout/FloatingPane.tsx, src/components/layout/GlobalSearchModal.tsx, src/components/layout/Header.tsx, src/components/layout/NotificationToastManager.tsx, src/components/layout/OverlayPortal.tsx, src/components/layout/ShortcutHelp.tsx, src/components/layout/ThemeSelect.tsx, src/components/layout/TokenDialog.tsx, src/components/layout/Toolbar.tsx, src/components/layout/Workspace.tsx</files>
  <read_first>src/a11y/axeHelper.ts, src/App.tsx, src/components/layout/NotificationToastManager.tsx, src/components/layout/BroadcastBar.tsx, src/components/layout/DestructiveSafetyModal.tsx, src/components/layout/TokenDialog.tsx, src/components/layout/ConnectionBanner.tsx, docs/KEYBOARD.md</read_first>
  <behavior>
    - mainViews.test.tsx runs runAxe on each view and asserts blocking is empty: (1) the workspace in Demo mode with at least two agents and floating panes, (2) the broadcast bar open, (3) command palette, (4) shortcut help, (5) global search with results, (6) Add Agent, (7) destructive confirmation, (8) token dialog, (9) a toast stack with an error and a disconnected toast, (10) the connection banner in a live disconnected state
    - a drift guard in the same file fails when the covered views do not include every uiStore overlay value (palette, help, search, addAgent, token) plus the broadcast bar, destructive confirmation, toasts and banner
    - moderate and minor findings are collected into the test output for the SUMMARY and do not fail the test
    - after the fixes every view passes with the 05-04a negative control still reporting a critical violation (the harness is not weakened)
  </behavior>
  <action>
RED first: write mainViews.test.tsx (timeout of 30 s per view; open overlays through the uiStore inside act, render the destructive modal and token dialog with the props or state they need, seed toasts and the live disconnected banner the way their existing tests do, run axe over document.body). Run it and record every serious or critical finding per view with its rule id and node.

GREEN. For each recorded finding make the smallest fix in the owning component from the files in this task (accessible names, roles, label association, focusable regions, duplicate ids, aria-hidden on focusable content, and so on). Never silence a rule, never add a rule exclusion beyond colour-contrast, and never change a visible text or title that an existing test queries; if a fix would force an existing test body to change, stop and record the conflict in the SUMMARY instead of editing that test.

Write docs/ACCESSIBILITY.md: how the three themes and Auto are chosen, the storage key and why it sits outside the logout prefix, the token system (themes.css, tailwind.config.js, how to add a colour and the tests that will ask for it), the reduced-motion rule, how to run the audits (`npx vitest run src/a11y src/theme`), what jsdom cannot check, and the live-browser procedure (run axe with colour-contrast enabled in each theme and with the OS reduce-motion setting on and off), with a WCAG 2.1 criterion table (1.4.1, 1.4.3, 1.4.11, 2.1.1, 2.3.3, 2.4.3, 2.4.7, 4.1.2) naming the test or file that covers each. Do not add rows to docs/KEYBOARD.md: no binding was added.

Run the full gate and commit.
  </action>
  <verify>
    <automated>npm run build:protocol && npm test && npx tsc --noEmit && npm run build && npm --prefix server test && npm --prefix server run build</automated>
  </verify>
  <acceptance_criteria>
    - mainViews.test.tsx has at least 10 view cases plus the drift guard, each view with zero serious or critical violations (baseline: the file does not exist)
    - root suite file and test totals are at least the recorded baseline plus the new files; server suite counts unchanged; tsc and both builds exit 0
    - git diff against the starting commit touches only files in files_modified, and does not list src/keyboard/commands.ts, anything under server/ or packages/, docs/KEYBOARD.md or any existing test file
    - docs/ACCESSIBILITY.md exists and names every test file added by plans 05-04a and 05-04b
  </acceptance_criteria>
  <done>Every main view passes axe with no serious or critical issue, the accessibility system is documented, and the full gate is green.</done>
</task>

</tasks>

<threat_model>
## Trust Boundaries

| Boundary | Description |
|----------|-------------|
| global stylesheet -> every element | A catch-all reduced-motion rule applies to all rendered content |
| audit test -> release decision | A weakened audit would report green while the UI is not accessible |

## STRIDE Threat Register

Threat IDs continue the phase numbering from 05-04a (T-05-11..T-05-13).

| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-05-14 | Tampering | Axe audit weakened to pass (silenced rules, narrowed scope) | medium | mitigate | The only excluded rule is colour-contrast (covered by 05-04a token tests); the 05-04a negative control still must report a critical violation; a drift guard fails when a view is missing; fixes land in components, never in the helper |
| T-05-15 | Denial of Service | Catch-all reduced-motion rule breaking behaviour that waits for animation events | low | mitigate | Durations are near-zero rather than zero so animation and transition events still fire; no component listens for them (checked at plan time) and a test asserts the declarations |
| T-05-SC | Tampering | npm/pip/cargo installs | high | accept | No package is installed in this plan; axe-core was vetted and pinned by the 05-04a human checkpoint, and the verification below re-runs the absence-from-bundle guard |
</threat_model>

<verification>
- [ ] npx vitest run src/theme src/a11y src/components (new and existing tests green, existing test bodies unedited)
- [ ] npm run build:protocol && npm test && npx tsc --noEmit && npm run build && npm --prefix server test && npm --prefix server run build
- [ ] node .planning/tools/check-wave-collisions.mjs --pending exits 0
- [ ] built JavaScript does not contain axe-core: `grep -l -e 'axe-core' -e 'axe.run' dist/assets/*.js` finds nothing (an absence guard, baseline 0 by design; meaningful because axe-core is installed by 05-04a)
- [ ] git diff shows no change to src/keyboard/commands.ts, server/, packages/ or docs/KEYBOARD.md
- [ ] Manual, recorded as pending-human and not a gate: in a real browser, cycle Auto, Dark, Light and High contrast; run axe with colour-contrast enabled in each theme (zero serious or critical); toggle the OS reduce-motion setting and confirm the pulses and the terminal cursor stop; Tab to the Theme select and change it with the keyboard; Tab through the app and confirm a visible focus ring in every theme
</verification>

<success_criteria>
Phase 5 criteria 3 and 4 hold: axe reports zero serious or critical issues on the main views (colour contrast proven by the 05-04a token tests, with the live-browser pass recorded as pending-human), reduced motion is honoured in CSS and in the terminal, and the themes work. With 05-01 to 05-04a this completes UX-08 pending the human live-browser check.
</success_criteria>

<output>
Create `.planning/phases/05-keyboard-first-operation-and-accessibility/05-04b-SUMMARY.md` when done
</output>
