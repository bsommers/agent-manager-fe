---
phase: 05-keyboard-first-operation-and-accessibility
plan: 04a
type: execute
wave: 5
depends_on: ["05-01", "05-02", "05-03"]
files_modified:
  - package.json
  - package-lock.json
  - tailwind.config.js
  - index.html
  - src/main.tsx
  - src/App.tsx
  - src/styles/themes.css
  - src/styles/globals.css
  - src/styles/xterm-theme.css
  - src/theme/theme.ts
  - src/theme/contrast.ts
  - src/theme/__tests__/theme.test.ts
  - src/theme/__tests__/contrast.test.ts
  - src/theme/__tests__/themeTokens.test.ts
  - src/store/themeStore.ts
  - src/store/__tests__/themeStore.test.ts
  - src/a11y/axeHelper.ts
  - src/a11y/__tests__/axeHarness.test.tsx
  - src/components/layout/ThemeSelect.tsx
  - src/components/layout/__tests__/ThemeSelect.test.tsx
  - src/components/agent/__tests__/TerminalViewTheme.test.tsx
  - src/components/agent/AddAgentModal.tsx
  - src/components/agent/AgentControls.tsx
  - src/components/agent/AgentPane.tsx
  - src/components/agent/TerminalView.tsx
  - src/components/layout/BroadcastBar.tsx
  - src/components/layout/CommandPalette.tsx
  - src/components/layout/DestructiveSafetyModal.tsx
  - src/components/layout/FloatingPane.tsx
  - src/components/layout/GlobalSearchModal.tsx
  - src/components/layout/Header.tsx
  - src/components/layout/ShortcutHelp.tsx
  - src/components/layout/TokenDialog.tsx
  - src/components/layout/Toolbar.tsx
  - src/components/layout/Workspace.tsx
autonomous: false
requirements: [UX-08]

estimate:
  tokens: 60000
  raw_tokens: 60000
  tasks: 3
  confidence: low

must_haves:
  truths:
    - "A keyboard user can Tab to a Theme select in the header and choose Auto (system), Dark, Light or High contrast; the choice applies at once, survives a reload and survives logout"
    - "Auto follows the operating system live: prefers-color-scheme light gives Light, prefers-contrast more gives High contrast (it wins over light), otherwise Dark; an explicit choice ignores later OS changes"
    - "Every colour in the chrome (header, toolbar, panes, modals, palette, toasts, scrollbars, focus ring) and in the terminal comes from theme tokens; no hex colour literal remains in a component class string"
    - "Every text and surface pair the UI uses meets WCAG 2.1 AA contrast (4.5:1) in Dark and Light and 7:1 in High contrast, and the focus ring meets 3:1 (4.5:1 in High contrast); this is computed from the token file by tests, because jsdom cannot compute contrast"
    - "The axe harness is not vacuous: a negative-control fixture with an unnamed button is reported as critical, and the header with the Theme select has zero serious or critical issues"
    - "Dark looks as it does today: dark token values equal the colours in use now, except tokens recorded in the SUMMARY that had to change to pass contrast"
  artifacts:
    - path: "src/styles/themes.css"
      provides: "Three theme blocks of space-separated RGB channel tokens (surfaces, palette scales in use, borders, focus, terminal)"
      contains: "[data-theme=\"light\"]"
    - path: "src/store/themeStore.ts"
      provides: "Theme preference store: allow-listed persistence, data-theme and color-scheme on the root element, live system following"
      contains: "data-theme"
    - path: "src/components/layout/ThemeSelect.tsx"
      provides: "Native select named Theme with the four preferences"
      contains: "aria-label"
    - path: "src/theme/contrast.ts"
      provides: "WCAG 2.1 relative luminance and contrast ratio"
      exports: ["contrastRatio", "parseChannels"]
    - path: "src/a11y/axeHelper.ts"
      provides: "runAxe: axe-core over a root, colour-contrast excluded, blocking = serious and critical"
      exports: ["runAxe"]
  key_links:
    - from: "src/components/layout/ThemeSelect.tsx"
      to: "src/store/themeStore.ts"
      via: "setPreference on change; value from preference"
      pattern: "setPreference"
    - from: "src/store/themeStore.ts"
      to: "src/styles/themes.css"
      via: "data-theme attribute selects the token block"
      pattern: "data-theme"
    - from: "tailwind.config.js"
      to: "src/styles/themes.css"
      via: "palette entries are rgb(var(--c-...) / <alpha-value>); a test checks both directions"
      pattern: "var\\(--c-"
    - from: "src/components/agent/TerminalView.tsx"
      to: "src/theme/theme.ts"
      via: "terminalTheme(resolved) at creation and on theme change"
      pattern: "terminalTheme"
---

<objective>
First half of Phase 5 success criterion 4 for UX-08: light, dark and high-contrast themes, plus the axe tooling that plan 05-04b uses for criterion 3 (zero serious or critical issues on the main views). Criteria 1 and 2 and the pane-chrome part of 3 shipped in 05-01, 05-02 and 05-03. Reduced motion, the full axe audit, the fixes it finds and docs/ACCESSIBILITY.md are plan 05-04b (wave 6, depends on this plan).

Purpose: the chrome hard-codes one dark palette (slate and accent classes plus arbitrary hex surfaces), so WCAG 2.1 1.4.3 (contrast) and 1.4.11 (focus indicator) are unverified and no light or high-contrast option exists.

Output: a token-based theme system (CSS variables behind the existing Tailwind classes, so components change only where they used hex), a Theme select in the header, contrast tests computed from the token file, a themed terminal, and the axe harness with a negative control.

Source audit: GOAL (everything operable without a mouse, chrome meets WCAG 2.1 AA) covered by 05-01..05-04b; REQ UX-08 covered (listed on this plan and on 05-04b, which completes it); criterion 4 themes here, reduced motion in 05-04b; criterion 3 harness here, audit in 05-04b. No CONTEXT.md and no RESEARCH.md exist for Phase 5, so there are no locked decisions (no D-NN) and choices below are planner discretion fixed here: a native select in the header (no new palette command, so no keyboard registry change), the terminal follows the app theme, the theme key lives outside the logout-swept storage prefix.

Hard boundaries: this plan must not edit src/keyboard/commands.ts (ROADMAP: owned by 02.1-03, merged), anything under server/ or packages/, docs, or any existing test body.

Package gate: RESEARCH.md (and its Package Legitimacy Audit) does not exist, so per the fallback policy axe-core is treated as unverified and Task 1 is a blocking human checkpoint before any install. Planner pre-check, not a substitute for the human check: npm shows axe-core 4.14.1, MPL-2.0, repository dequelabs/axe-core, Deque maintainers, no dependencies, no install scripts.
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@.planning/PROJECT.md
@.planning/ROADMAP.md
@.planning/STATE.md
@tailwind.config.js
@index.html
@src/main.tsx
@src/App.tsx
@src/styles/globals.css
@src/styles/xterm-theme.css
@src/components/layout/Header.tsx
@src/components/agent/TerminalView.tsx
@src/store/uiStore.ts
@src/services/auth/tokenStore.ts
@src/services/session/logout.ts
@.planning/phases/05-keyboard-first-operation-and-accessibility/05-03-SUMMARY.md

Facts the tasks rely on (verified in the tree):
- Tailwind 3.4 with an empty theme extension; `index.html` has class dark on html and the hex surface on body; the stylesheet has no theme rule. matchMedia is mocked in setupTests.ts (matches false); tests override window.matchMedia themselves, setupTests.ts is not edited.
- Hard-coded surface hex in class strings: 15 uses of #0d1322, 14 of #090d16, 7 of #131b2e, and 8 near-duplicates (#0d1424, #070b14, #0e1424, #090d18, #080d19), in the 14 component files and App.tsx listed in files_modified; 13 hex literals in TerminalView's xterm theme; hex in globals.css and xterm-theme.css. No rgb(), hsl() or inline colour styles exist in components. Everything else uses the stock palette classes (slate, cyan, purple, emerald, amber, red), some with opacity modifiers, so remapping the palette to CSS variables recolours them without editing components.
- logout sweeps every localStorage and sessionStorage key starting with STORAGE_PREFIX ('agent-manager.'); the theme key must not start with it.
- Overlays render through OverlayPortal into document.body, so axe runs over document.body, not the render container.
- Baseline: record `npm test` and `npm --prefix server test` totals before the first change (counts only grow). `server/__tests__/hardening.test.ts` "never terminates a responsive client" is a known timing flake: rerun it alone once before treating a failure as real.
- axe-core cannot compute colour-contrast in jsdom (no layout): contrast is covered by the token tests here, plus a pending-human live-browser pass recorded by 05-04b.
</context>

<tasks>

<task type="checkpoint:human-verify" gate="blocking-human">
  <name>Task 1: Verify the axe-core package before install</name>
  <what-built>Nothing yet. Task 2 needs one new devDependency, axe-core (test-only, never imported by production code).</what-built>
  <how-to-verify>
1. Open https://www.npmjs.com/package/axe-core and confirm the publisher is Deque (dequelabs), the repository link is https://github.com/dequelabs/axe-core, and weekly downloads are in the millions.
2. Run `npm view axe-core version license dependencies scripts` and confirm: no dependencies, no preinstall, install or postinstall script, license MPL-2.0 (acceptable for a devDependency that is not redistributed in the bundle).
3. Confirm the exact version to pin (planner saw 4.14.1 as latest).
  </how-to-verify>
  <resume-signal>Type "approved axe-core@VERSION" with the version to pin, or describe the concern. A rejection stops the plan: success criterion 3 requires an axe run, so the executor returns the question instead of choosing another package.</resume-signal>
</task>

<task type="tracer" tdd="true">
  <name>Task 2: Tracer - choose a theme in the header and see it applied, with a real axe run</name>
  <files>package.json, package-lock.json, tailwind.config.js, index.html, src/main.tsx, src/App.tsx, src/styles/themes.css, src/theme/theme.ts, src/theme/__tests__/theme.test.ts, src/store/themeStore.ts, src/store/__tests__/themeStore.test.ts, src/components/layout/ThemeSelect.tsx, src/components/layout/__tests__/ThemeSelect.test.tsx, src/components/layout/Header.tsx, src/a11y/axeHelper.ts, src/a11y/__tests__/axeHarness.test.tsx</files>
  <read_first>tailwind.config.js, index.html, src/main.tsx, src/App.tsx, src/components/layout/Header.tsx, src/services/auth/tokenStore.ts, src/store/uiStore.ts</read_first>
  <precondition>Task 1 returned approved with a pinned axe-core version; the install below is the only package change.</precondition>
  <behavior>
    - theme.ts exports ThemeId (dark, light, high-contrast), ThemePreference (those plus system), THEME_STORAGE_KEY ('agent-manager-theme'), parseThemePreference(raw) accepting only the four literals (anything else, including null, empty, wrong case, markup and a 10 000-character string, gives system) and resolveTheme(preference, prefersLight, prefersMoreContrast): explicit preferences win; system gives high-contrast when prefersMoreContrast, else light when prefersLight, else dark
    - THEME_STORAGE_KEY does not start with STORAGE_PREFIX, so logout's prefix sweep keeps it
    - themeStore: initTheme() reads storage through the parser, resolves, writes data-theme and style.colorScheme (light for light, dark otherwise) on document.documentElement, and returns a cleanup; setPreference persists, resolves and applies at once; a storage that throws on get or set still works in memory; while the preference is system the store re-resolves on matchMedia change events for prefers-color-scheme light and prefers-contrast more, and after an explicit choice OS changes are ignored; cleanup removes the listeners
    - ThemeSelect is a native select with accessible name Theme and options in the order Auto (system), Dark, Light, High contrast; changing it by keyboard or pointer calls setPreference; it renders the stored value
    - Header contains ThemeSelect in its right-hand action group; the existing Header tests pass untouched
    - runAxe(root) runs axe-core over document.body by default with the colour-contrast rule off and returns all violations plus blocking (impact serious or critical); the negative control (an unnamed button) yields a critical button-name violation, a labelled control yields none; Header with ThemeSelect has zero blocking violations
    - the four surface tokens canvas, surface, raised and deep exist in all three themes and are wired through Tailwind (bg-canvas, bg-surface, bg-raised, bg-deep); the built CSS references them
  </behavior>
  <action>
RED first. Write theme.test.ts, themeStore.test.ts, ThemeSelect.test.tsx and axeHarness.test.tsx for the behavior list. The store test overrides window.matchMedia per test with a controllable fake (query-aware matches plus working addEventListener and removeEventListener) and uses jsdom localStorage; the Header axe case renders Header and calls runAxe. Run them and confirm they fail because the modules do not exist.

Install: `npm install --save-dev --save-exact axe-core@<approved version>`; confirm package.json gains exactly that one devDependency and nothing else changes except package-lock.json. Only src/a11y/axeHelper.ts imports it.

GREEN. Create src/theme/theme.ts, src/store/themeStore.ts (zustand, same style as uiStore) and src/components/layout/ThemeSelect.tsx (lucide Palette icon with aria-hidden next to the select, native option elements, a title explaining Auto follows the system setting). Insert ThemeSelect into Header.tsx and nothing else there. Create src/a11y/axeHelper.ts.

Create src/styles/themes.css with one block per theme: `:root, [data-theme="dark"]`, `[data-theme="light"]` and `[data-theme="high-contrast"]`, each defining --c-canvas, --c-surface, --c-raised and --c-deep as space-separated RGB channels (so Tailwind opacity modifiers work). Dark values are the colours used today (#090d16, #0d1322, #131b2e, #070b14). Light and high-contrast get real values chosen for the contrast thresholds in the must-haves; Task 3 tests and tunes them. In tailwind.config.js extend colors with canvas, surface, raised and deep as rgb(var(--c-NAME) / <alpha-value>). In main.tsx import themes.css before globals.css and call initTheme() before createRoot().render so there is no flash. Replace the body hex class in index.html and the root hex class in App.tsx with bg-canvas.

Run the new tests, then `npm run build` and confirm the built CSS references --c-surface. Existing Header, App and Toolbar tests must pass untouched. Commit.
  </action>
  <verify>
    <automated>npx vitest run src/theme src/store/__tests__/themeStore.test.ts src/components/layout/__tests__/ThemeSelect.test.tsx src/components/__tests__/Header.test.tsx src/App.test.tsx src/a11y/__tests__/axeHarness.test.tsx && npx tsc --noEmit && npm run build && grep -q -e '--c-surface' dist/assets/*.css</automated>
  </verify>
  <acceptance_criteria>
    - theme.test.ts at least 8 cases, themeStore.test.ts at least 8, ThemeSelect.test.tsx at least 5, axeHarness.test.tsx at least 3 (baseline: none of these files exist)
    - the tracer path holds end to end: select change, then store, then data-theme and color-scheme on the root element, then the token the built CSS exposes; and the negative control proves axe is wired
    - package.json differs from the start commit by exactly one devDependencies line; no file outside files_modified is changed
    - the built CSS contains --c-surface (baseline: the token does not exist, count 0)
  </acceptance_criteria>
  <done>A user can pick a theme from the keyboard in the header, the choice is applied, persisted and survives logout, and a real axe run works against the app.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Complete light, dark and high-contrast themes with contrast tests, and a themed terminal</name>
  <files>tailwind.config.js, src/styles/themes.css, src/styles/globals.css, src/styles/xterm-theme.css, src/theme/theme.ts, src/theme/contrast.ts, src/theme/__tests__/contrast.test.ts, src/theme/__tests__/themeTokens.test.ts, src/components/agent/__tests__/TerminalViewTheme.test.tsx, src/components/agent/AddAgentModal.tsx, src/components/agent/AgentControls.tsx, src/components/agent/AgentPane.tsx, src/components/agent/TerminalView.tsx, src/components/layout/BroadcastBar.tsx, src/components/layout/CommandPalette.tsx, src/components/layout/DestructiveSafetyModal.tsx, src/components/layout/FloatingPane.tsx, src/components/layout/GlobalSearchModal.tsx, src/components/layout/Header.tsx, src/components/layout/ShortcutHelp.tsx, src/components/layout/TokenDialog.tsx, src/components/layout/Toolbar.tsx, src/components/layout/Workspace.tsx, src/App.tsx</files>
  <read_first>tailwind.config.js, src/styles/themes.css, src/styles/globals.css, src/styles/xterm-theme.css, src/theme/theme.ts, src/store/themeStore.ts, src/components/agent/TerminalView.tsx, src/components/agent/__tests__/AgentPane.test.tsx</read_first>
  <behavior>
    - contrastRatio(a, b) implements the WCAG 2.1 formula on parsed channels: black on white 21, equal colours 1, #767676 on white about 4.54, symmetric; parseChannels reads "R G B" and #rrggbb and rejects anything else
    - themes.css defines, in all three theme blocks, every colour token Tailwind references: the four surfaces, every palette scale and shade used by a class in src (slate, cyan, purple, emerald, amber, red and any other found by scanning), border tokens (--b-NAME, same names as the palette) so high contrast can strengthen borders without breaking fills, --c-focus, and the terminal tokens (--c-term-bg and the other terminal colours the xterm theme needs)
    - tailwind.config.js builds the colors and borderColor maps from one list of scales and shades, each value rgb(var(--c-SCALE-SHADE) / <alpha-value>); a test imports the config dynamically (typed as unknown, so tsc needs no JS typing), and asserts every variable it names is defined in all three themes and every defined --c- or --b- variable is referenced by the config (no orphans)
    - a drift guard scans every non-test source under src for palette classes and fails if one names a scale or shade the config does not define, and fails on any hex, rgb() or hsl() literal inside a class string
    - light is the inverted slate scale with darker accent shades for text; high contrast is a black canvas, white text, strong accents and borders; dark equals today's colours except tokens changed to pass contrast
    - contrast table in themeTokens.test.ts: every text token in use (found by the scan) against each of the four surfaces, plus every badge or chip pair the components use (accent text on its tinted accent background over a surface, derived by scanning classes such as a 950 tint with 60 percent alpha beside a 300 text) is at least 4.5:1 in dark and light and 7:1 in high contrast; --c-focus is at least 3:1 (4.5:1 in high contrast) against each surface; in high contrast every border token in use is at least 4.5:1 against each surface; in dark and light border tokens equal their fill counterparts
    - terminalTheme(id) returns the xterm theme object for each theme; terminal background equals --c-term-bg and foreground equals the matching token in each theme (parsed from themes.css, drift guard); foreground and cursor are at least 4.5:1 against the background (7:1 in high contrast) and each named ANSI colour except black and white is at least 3:1 (4.5:1 in high contrast)
    - TerminalView creates the terminal with terminalTheme of the current resolved theme and reassigns term.options.theme when the theme changes, guarding for test doubles that lack options; AgentPane, FloatingPane and Workspace tests pass untouched
  </behavior>
  <action>
RED first: write contrast.test.ts, themeTokens.test.ts (reading themes.css and the source files with node fs, extracting each theme block by balanced-brace matching before asserting inside it, so a token present in only one block cannot satisfy another) and TerminalViewTheme.test.tsx beside the existing TerminalView tests (copy the vi.mock blocks, make the Terminal double record constructor options and expose an options object). Run them and confirm they fail.

GREEN. Create contrast.ts. Extend themes.css so all three themes are complete, and tailwind.config.js so palette and border maps come from one list. Derive that list by scanning src for the classes in use rather than guessing; keep Tailwind opacity modifiers working. Migrate the hex class strings in the components listed in this task, App.tsx and the three stylesheets to the tokens: the four surfaces map directly, the near-duplicate hexes fold into the nearest surface token (record each fold in the SUMMARY; the colour moves by a few levels at most), scrollbar colours and the xterm viewport background come from tokens, and white and black utilities stay literal unless they sit on a themed surface. Add a global :focus-visible outline rule using --c-focus; controls that remove the default outline keep their own visible focus change. Add terminalTheme to theme.ts and wire TerminalView.

Fix every failing contrast pair by tuning the token in the failing theme (never by dropping the pair from the table or the scan); list each tuned token with before and after values in the SUMMARY. Do not add a palette command or any other keyboard binding.

Run the whole src suite, tsc and the build. Commit.
  </action>
  <verify>
    <automated>npx vitest run src && npx tsc --noEmit && npm run build && grep -q -e 'var(--c-slate-' dist/assets/*.css</automated>
  </verify>
  <acceptance_criteria>
    - contrast.test.ts at least 6 cases; themeTokens.test.ts passes the config and CSS agreement, class scan, literal-colour scan and contrast tables for all three themes; TerminalViewTheme.test.tsx has at least 3 cases (baseline: none of these exist)
    - the drift guard finds zero hex literals in class strings under src (baseline: 43 uses at plan time)
    - all existing test bodies pass untouched; the built CSS references --c-slate- (baseline: 0)
    - SUMMARY lists every folded surface hex and every contrast-tuned token
    - git diff against the starting commit touches only files in files_modified
  </acceptance_criteria>
  <done>Light, dark and high-contrast themes are complete, recolour the whole UI and the terminal, and are proven against WCAG contrast by tests computed from the token file.</done>
</task>

</tasks>

<threat_model>
## Trust Boundaries

| Boundary | Description |
|----------|-------------|
| localStorage -> theme state | A stored preference string is untrusted input that reaches a DOM attribute |
| npm registry -> devDependency | A new package enters the toolchain |

## STRIDE Threat Register

Threat IDs continue the phase numbering (05-03 used T-05-08..T-05-10); 05-04b continues from T-05-14.

| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-05-11 | Tampering | Stored theme preference reaching data-theme | low | mitigate | Allow-list parser: only the four literals are accepted, everything else (markup, wrong case, empty, 10 000 characters) resolves to system; only resolved ids from the fixed set are written to the attribute; tests pin both |
| T-05-12 | Denial of Service | A theme or token edit that makes text unreadable and strands the user | low | mitigate | Contrast tests cover every text and surface pair, focus ring, borders and terminal in all three themes; the Theme select is itself tokenised and reachable by Tab, and Auto can always be re-selected |
| T-05-13 | Information Disclosure | Theme key surviving logout | low | accept | The key holds one enum value and no session data; it is deliberately outside the swept prefix so a user's display needs persist, and a test pins that it is outside it |
| T-05-SC | Tampering | npm install of axe-core | high | mitigate | RESEARCH.md audit absent, so the package is treated as unverified: Task 1 is a blocking human checkpoint (never auto-approved); install is exact-pinned to the approved version; it is a devDependency imported only from src/a11y and absent from the production bundle (build output checked below and again in 05-04b) |
</threat_model>

<verification>
- [ ] npx vitest run src (new and existing tests green, existing test bodies unedited)
- [ ] npm run build:protocol && npm test && npx tsc --noEmit && npm run build && npm --prefix server test && npm --prefix server run build
- [ ] node .planning/tools/check-wave-collisions.mjs --pending exits 0
- [ ] built JavaScript does not contain axe-core: `grep -l -e 'axe-core' -e 'axe.run' dist/assets/*.js` finds nothing (an absence guard, baseline 0 by design; it only means something after the install, so run it after Task 2)
- [ ] git diff shows no change to src/keyboard/commands.ts, server/, packages/ or docs/
</verification>

<success_criteria>
Light, dark and high-contrast themes work: every colour comes from tokens, contrast is proven for all three themes by tests, the terminal follows the theme, the choice persists across reload and logout, and dark looks as it does today apart from recorded contrast fixes. The axe harness is installed, vetted by a human and proven non-vacuous, ready for the 05-04b audit.
</success_criteria>

<output>
Create `.planning/phases/05-keyboard-first-operation-and-accessibility/05-04a-SUMMARY.md` when done
</output>
