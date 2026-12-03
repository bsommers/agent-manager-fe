// @vitest-environment node
// D-02 import boundary (plan 07-02): the mock imports only an allowlist (the protocol package via
// ../protocol/wsProtocol.js, ws, express, a fixed set of node built-ins, three pure gateway modules
// and its own siblings), and those three modules value-import nothing beyond the protocol and
// serviceResult. Expressed as an allowlist only, so a new terminal, SSH or process dependency fails.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const srcDir = fileURLToPath(new URL('../../', import.meta.url));
const mockDir = fileURLToPath(new URL('../', import.meta.url));

interface Imported {
  specifier: string;
  typeOnly: boolean;
}

/** The serviceLayerBoundary extractor (import/export ... from, dynamic import) plus side-effect imports. */
function importsOf(src: string): Imported[] {
  const out: Imported[] = [];
  for (const m of src.matchAll(/(?:^|\n)\s*((?:import|export)\s[^;]*?)from\s+['"]([^'"]+)['"]/g)) {
    out.push({ specifier: m[2], typeOnly: /^(?:import|export)\s+type\b/.test(m[1]) });
  }
  for (const m of src.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push({ specifier: m[1], typeOnly: false });
  for (const m of src.matchAll(/(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g)) out.push({ specifier: m[1], typeOnly: false });
  return out;
}

const BUILTINS = ['http', 'net', 'url', 'events', 'buffer', 'timers', 'process'];
const MOCK_ALLOWED = new Set<string>([
  'ws',
  'express',
  ...BUILTINS,
  ...BUILTINS.map((b) => `node:${b}`),
  '../protocol/wsProtocol.js',
  '../gateway/wsFrames.js',
  '../gateway/idempotency.js',
  '../services/serviceResult.js',
]);
const SIBLING = /^\.\/[A-Za-z0-9_-]+\.js$/;

/** Specifiers outside the mock allowlist (type-only imports included: they name modules too). */
function disallowedMockImports(src: string): string[] {
  return importsOf(src)
    .map((i) => i.specifier)
    .filter((s) => !MOCK_ALLOWED.has(s) && !SIBLING.test(s));
}

const REUSED = ['gateway/wsFrames.ts', 'gateway/idempotency.ts', 'services/serviceResult.ts'];
const REUSED_VALUE_ALLOWED = new Set(['../protocol/wsProtocol.js', '../services/serviceResult.js']);

const mockFiles = readdirSync(mockDir)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  .sort();

describe('mock import boundary (D-02)', () => {
  it('covers every source file of server/src/mock', () => {
    expect(mockFiles.length).toBeGreaterThanOrEqual(7);
    for (const f of ['server.ts', 'state.ts', 'options.ts', 'control.ts', 'index.ts', 'prng.ts', 'scenarios.ts']) {
      expect(mockFiles).toContain(f);
    }
  });

  it.each(mockFiles.map((f) => [f] as const))('%s imports only allowlisted modules', (file) => {
    const src = readFileSync(`${mockDir}${file}`, 'utf8');
    const found = importsOf(src);
    // The extractor must see every import statement the file has (prng.ts has none).
    if (/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s/.test(src) || /(?:^|\n)\s*import\s+['"]/.test(src)) {
      expect(found.length, `${file}: the extractor found no import`).toBeGreaterThan(0);
    }
    const bad = disallowedMockImports(src);
    expect(bad, `${file} imports outside the mock allowlist: ${bad.join(', ')}`).toEqual([]);
  });

  it('at least six mock files have imports to check', () => {
    const withImports = mockFiles.filter((f) => importsOf(readFileSync(`${mockDir}${f}`, 'utf8')).length > 0);
    expect(withImports.length).toBeGreaterThanOrEqual(6);
  });

  it.each(REUSED.map((f) => [f] as const))('the reused %s value-imports only the protocol and serviceResult', (file) => {
    const src = readFileSync(`${srcDir}${file}`, 'utf8');
    const values = importsOf(src).filter((i) => !i.typeOnly);
    expect(importsOf(src).length, `${file}: the extractor found no import`).toBeGreaterThan(0);
    const bad = values.map((i) => i.specifier).filter((s) => !REUSED_VALUE_ALLOWED.has(s));
    expect(bad, `${file} value-imports outside the allowlist: ${bad.join(', ')}`).toEqual([]);
  });

  it('the rule is not vacuous: a synthetic source reports exactly its one foreign specifier', () => {
    const synthetic = [
      "import { WebSocket } from 'ws';",
      "import type { Agent } from '../protocol/wsProtocol.js';",
      "import { createPrng } from './prng.js';",
      "import { spawn } from 'node-pty';",
      "export { x } from './state.js';",
    ].join('\n');
    expect(disallowedMockImports(synthetic)).toEqual(['node-pty']);
    expect(disallowedMockImports("import 'node:child_process';\n")).toEqual(['node:child_process']);
    expect(disallowedMockImports("const m = await import('ssh2');\n")).toEqual(['ssh2']);
  });

  it('type-only imports are told apart from value imports', () => {
    const found = importsOf("import type { A } from './a.js';\nimport { b } from './b.js';\nexport type { C } from './c.js';\n");
    expect(found).toEqual([
      { specifier: './a.js', typeOnly: true },
      { specifier: './b.js', typeOnly: false },
      { specifier: './c.js', typeOnly: true },
    ]);
  });
});
