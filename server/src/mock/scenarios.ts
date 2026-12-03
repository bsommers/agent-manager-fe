// The mock's scenario table (D-04, D-06): the single source of scenario names and of every timing,
// drop and failure parameter. Pure data and types; server.ts multiplies the delays by timeScale and
// draws every seeded value from the world's one PRNG (D-05).
import { LIMITS } from '../protocol/wsProtocol.js';

/** Accepted scenario names, in D-06 order. */
export const SCENARIO_NAMES = Object.freeze([
  'normal',
  'flaky',
  'auth-fail',
  'slow',
  'large-output',
  'partial-broadcast-failure',
] as const);
export type ScenarioName = (typeof SCENARIO_NAMES)[number];

export interface LargeOutputSpec {
  /** Inclusive [min, max] count of output frames per burst. */
  readonly burstFrames: readonly [number, number];
  /** Smallest serialized UTF-8 size of a burst frame; the largest is LIMITS.MAX_FRAME_BYTES. */
  readonly minFrameBytes: number;
}

export interface ScenarioSpec {
  /** Delay of each agent:ack and agent:error after the previous frame on the socket (ms, before timeScale). */
  readonly ackDelayMs: number;
  /** Delay of each agent:output after the previous frame on the socket (ms, before timeScale). */
  readonly outputDelayMs: number;
  /** Inclusive [min, max] frame count after which a connection is terminated; drawn per connection. */
  readonly dropAfterFrames: readonly [number, number] | null;
  /** Every hello is rejected: no frame is sent and every connection is closed 4401. */
  readonly rejectAllHellos: boolean;
  /** Bursts of near-limit output frames after the create banner and after every committed line. */
  readonly largeOutput: LargeOutputSpec | null;
  /** A seeded non-empty proper subset of known broadcast targets fails (all of them when n = 1). */
  readonly broadcastFailures: boolean;
}

const BASE: ScenarioSpec = Object.freeze({
  ackDelayMs: 0,
  outputDelayMs: 0,
  dropAfterFrames: null,
  rejectAllHellos: false,
  largeOutput: null,
  broadcastFailures: false,
});

export const SCENARIOS: Readonly<Record<ScenarioName, ScenarioSpec>> = Object.freeze({
  normal: BASE,
  flaky: Object.freeze({ ...BASE, dropAfterFrames: Object.freeze([6, 14] as const) }),
  'auth-fail': Object.freeze({ ...BASE, rejectAllHellos: true }),
  // Below the FE's 10 s request timeout; hello_ack is never delayed, so the 3 s hello watchdog holds.
  slow: Object.freeze({ ...BASE, ackDelayMs: 1200, outputDelayMs: 250 }),
  'large-output': Object.freeze({
    ...BASE,
    largeOutput: Object.freeze({
      burstFrames: Object.freeze([2, 4] as const),
      minFrameBytes: LIMITS.MAX_FRAME_BYTES - 2048,
    }),
  }),
  'partial-broadcast-failure': Object.freeze({ ...BASE, broadcastFailures: true }),
});

/** The fixed message of an injected broadcast failure. */
export const INJECTED_FAILURE_MESSAGE = 'injected broadcast failure (mock)';
