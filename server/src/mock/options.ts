// Mock CLI options (D-04, D-08). Pure: the caller passes argv and env, so nothing here reads the
// process, and a developer's exported variables never reach the tests.
import { SCENARIO_NAMES } from './scenarios.js';
import type { ScenarioName } from './scenarios.js';

export const DEFAULT_MOCK_PORT = 18190;
export const DEFAULT_MOCK_SEED = 1;
/** The user's running stack; the mock never binds, probes or stops these. */
export const FORBIDDEN_PORTS: readonly number[] = Object.freeze([8088, 8089, 3000, 18090, 13000]);
export { SCENARIO_NAMES } from './scenarios.js';
export type { ScenarioName } from './scenarios.js';
export const MAX_SEED = 4294967295;

export type MockCliResult =
  | { kind: 'options'; scenario: ScenarioName; seed: number; port: number }
  | { kind: 'help'; text: string };

export const HELP_TEXT = [
  'Usage: npm --prefix server run mock -- [--scenario <name>] [--seed <n>] [--port <p>]',
  '',
  `  --scenario <name>  one of: ${SCENARIO_NAMES.join(', ')} (env MOCK_SCENARIO, default normal)`,
  `  --seed <n>         integer 0..${MAX_SEED} (env MOCK_SEED, default ${DEFAULT_MOCK_SEED})`,
  `  --port <p>         integer 1024..65535 (env MOCK_PORT, default ${DEFAULT_MOCK_PORT});`,
  `                     ${FORBIDDEN_PORTS.join(', ')} are reserved and refused`,
  '  --help             print this text',
  '',
  'The mock binds 127.0.0.1 only.',
].join('\n');

export function parseScenario(name: unknown): ScenarioName {
  if (typeof name === 'string' && (SCENARIO_NAMES as readonly string[]).includes(name)) {
    return name as ScenarioName;
  }
  throw new Error(`unknown scenario (accepted: ${SCENARIO_NAMES.join(', ')})`);
}

/** The reserved-port refusal; the only message that names its input. */
export function assertPortAllowed(port: number): void {
  if (FORBIDDEN_PORTS.includes(port)) {
    throw new Error(`port ${port} is reserved for the running stack (${FORBIDDEN_PORTS.join(', ')}); pick another`);
  }
}

export function parsePort(text: string): number {
  if (!/^\d{1,5}$/.test(text)) throw new Error('port must be an integer in 1024..65535');
  const port = Number(text);
  assertPortAllowed(port);
  if (port < 1024 || port > 65535) throw new Error('port must be an integer in 1024..65535');
  return port;
}

export function isValidSeed(seed: unknown): seed is number {
  return typeof seed === 'number' && Number.isInteger(seed) && seed >= 0 && seed <= MAX_SEED;
}

export function parseSeed(text: string): number {
  const seed = /^\d{1,10}$/.test(text) ? Number(text) : NaN;
  if (!isValidSeed(seed)) throw new Error(`seed must be an integer in 0..${MAX_SEED}`);
  return seed;
}

const FLAGS = ['scenario', 'seed', 'port'] as const;
type Flag = (typeof FLAGS)[number];

export function parseMockOptions(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>
): MockCliResult {
  const given: Partial<Record<Flag, string>> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') return { kind: 'help', text: HELP_TEXT };
    const m = /^--([a-z]+)(?:=(.*))?$/s.exec(arg);
    if (!m || !(FLAGS as readonly string[]).includes(m[1])) {
      throw new Error('unknown option (accepted: --scenario, --seed, --port, --help)');
    }
    const flag = m[1] as Flag;
    let value = m[2];
    if (value === undefined) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) throw new Error(`--${flag} needs a value`);
      value = next;
      i += 1;
    }
    given[flag] = value;
  }

  const pick = (flag: Flag, envName: string): string | undefined => {
    if (given[flag] !== undefined) return given[flag];
    const v = env[envName];
    return v === undefined || v === '' ? undefined : v;
  };

  const scenarioText = pick('scenario', 'MOCK_SCENARIO');
  const seedText = pick('seed', 'MOCK_SEED');
  const portText = pick('port', 'MOCK_PORT');
  return {
    kind: 'options',
    scenario: scenarioText === undefined ? 'normal' : parseScenario(scenarioText),
    seed: seedText === undefined ? DEFAULT_MOCK_SEED : parseSeed(seedText),
    port: portText === undefined ? DEFAULT_MOCK_PORT : parsePort(portText),
  };
}
