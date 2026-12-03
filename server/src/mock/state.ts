// The mock's world (D-03, D-05): roster, virtual clock, seeded ids and prompts, an echo shell per
// agent, and the reqId cache. Pure: no sockets, no timers, no wall clock, no unseeded randomness.
import { LIMITS } from '../protocol/wsProtocol.js';
import type { AckOp, Agent, AgentPatch, BroadcastResult, WSMessageClient, WSMessageServer } from '../protocol/wsProtocol.js';
import { repliesFor } from '../gateway/wsFrames.js';
import { IdempotencyCache, fingerprintOf } from '../gateway/idempotency.js';
import { errorFrame, fail } from '../services/serviceResult.js';
import type { ServiceError } from '../services/serviceResult.js';
import { createPrng } from './prng.js';
import type { Prng } from './prng.js';
import { INJECTED_FAILURE_MESSAGE, SCENARIOS } from './scenarios.js';
import type { LargeOutputSpec, ScenarioName, ScenarioSpec } from './scenarios.js';

export type Frame = WSMessageServer;

/** Frames for the requester and frames for every open socket, in send order. */
export interface Effects {
  reply: Frame[];
  publish: Frame[];
}

export interface LastBroadcast {
  reqId?: string;
  results: BroadcastResult[];
}

/** Structurally the gateway's DispatchOutcome, so repliesFor maps it exactly as the gateway does. */
type Outcome =
  | { ok: true; ack?: { op: AckOp; agent?: Agent }; results?: BroadcastResult[] }
  | { ok: false; error: ServiceError };

/** Virtual clock base: 2026-01-01T00:00:00Z. Each mutation advances it by one second. */
export const CLOCK_BASE_MS = 1_767_225_600_000;
export const CLOCK_STEP_MS = 1000;
/** The longest line the echo shell buffers; extra characters are dropped. */
export const MAX_LINE_CHARS = 4096;
const RESPONSE_PREVIEW_CHARS = 80;
/** large-output: printable ASCII that JSON never escapes (no quote, no backslash), so 1 char = 1 byte. */
const BURST_ALPHABET = Array.from({ length: 0x7f - 0x20 }, (_, i) => String.fromCharCode(0x20 + i)).filter(
  (ch) => ch !== '"' && ch !== '\\'
);
const BURST_CHUNK_CHARS = 64;
const BURST_LINE_CHARS = 76;
/** CR LF serializes to four JSON bytes. */
const CRLF_JSON_BYTES = 4;

const RESPONSE_WORDS = [
  'ok',
  'done',
  'noted',
  'queued',
  'running',
  'handled',
  'accepted',
  'processed',
] as const;

interface Shell {
  agent: Agent;
  line: string;
  promptHex: string;
}

function failure(code: ServiceError['code'], message: string, agentId?: string): Outcome {
  const r = fail(code, message, agentId === undefined ? {} : { agentId });
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

/** True for C0 controls and DEL; these are never echoed. */
function isControl(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return c < 0x20 || c === 0x7f || (c >= 0x80 && c < 0xa0);
}

export class MockWorld {
  readonly seed: number;
  readonly scenario: ScenarioName;
  /** The active scenario's parameters (from the table in scenarios.ts). */
  readonly spec: ScenarioSpec;
  private readonly prng: Prng;
  private clock = CLOCK_BASE_MS;
  private readonly roster = new Map<string, Shell>();
  private readonly cache: IdempotencyCache;
  private broadcastCount = 0;
  private last: LastBroadcast | null = null;

  constructor(options: { seed: number; scenario: ScenarioName }) {
    this.seed = options.seed;
    this.scenario = options.scenario;
    this.spec = SCENARIOS[options.scenario];
    this.prng = createPrng(options.seed);
    this.cache = new IdempotencyCache({ now: () => this.clock });
  }

  /**
   * An integer in [min, max] from the world's one PRNG (D-05); the server draws per-connection values
   * (flaky drop points) here, so they interleave deterministically with the world's own draws.
   */
  drawInt(min: number, max: number): number {
    return this.prng.int(min, max);
  }

  get size(): number {
    return this.roster.size;
  }

  get broadcasts(): number {
    return this.broadcastCount;
  }

  get lastBroadcast(): LastBroadcast | null {
    return this.last === null ? null : { ...this.last, results: this.last.results.map((r) => ({ ...r })) };
  }

  agents(): Agent[] {
    return [...this.roster.values()].map((s) => ({ ...s.agent }));
  }

  /** Executes one validated client message other than hello and ping. */
  async handle(msg: WSMessageClient): Promise<Effects> {
    const publish: Frame[] = [];
    switch (msg.type) {
      case 'hello':
      case 'ping':
        return { reply: [], publish };
      case 'agent:input':
        this.input(msg.agentId, msg.data, publish);
        return { reply: [], publish };
      case 'agent:resize':
        return { reply: [], publish };
      case 'agent:history':
        return { reply: repliesFor(msg, failure('UNSUPPORTED', 'history is not supported', msg.agentId)), publish };
      case 'agent:approve':
        return { reply: repliesFor(msg, failure('UNSUPPORTED', 'approve is not supported', msg.agentId)), publish };
      case 'agent:broadcast':
        return this.broadcast(msg, publish);
      case 'agent:kill':
        if (msg.killSession === true && msg.confirm !== true) {
          return { reply: repliesFor(msg, failure('USAGE', 'killSession requires confirm: true', msg.agentId)), publish };
        }
        return { reply: repliesFor(msg, await this.once(msg, () => this.kill(msg.agentId, publish))), publish };
      case 'agent:create':
        return { reply: repliesFor(msg, await this.once(msg, () => this.create(msg, publish))), publish };
      case 'agent:update':
        return { reply: repliesFor(msg, await this.once(msg, () => this.update(msg, publish))), publish };
    }
  }

  /** Runs exec once per reqId: a repeat replays the stored outcome, a different request is CONFLICT. */
  private once(msg: WSMessageClient & { reqId?: string }, exec: () => Outcome): Promise<Outcome> {
    if (msg.reqId === undefined) return Promise.resolve(exec());
    return this.cache.run(msg.reqId, fingerprintOf(msg.type, msg), () => Promise.resolve(exec()));
  }

  private tick(): number {
    this.clock += CLOCK_STEP_MS;
    return this.clock;
  }

  private prompt(shell: Shell): string {
    return `${shell.agent.name}@mock-${shell.promptHex}$ `;
  }

  private create(msg: Extract<WSMessageClient, { type: 'agent:create' }>, publish: Frame[]): Outcome {
    if (this.roster.size >= LIMITS.MAX_AGENTS) return failure('CONFLICT', 'agent limit reached');
    let id = `m-${this.prng.hex(8)}`;
    while (this.roster.has(id)) id = `m-${this.prng.hex(8)}`;
    const at = this.tick();
    const agent: Agent = {
      id,
      name: msg.name,
      mode: msg.mode,
      targetHost: msg.targetHost,
      status: 'running',
      unreadOutput: false,
      layout: { isFloating: false },
      createdAt: at,
      lastActivity: at,
    };
    const shell: Shell = { agent, line: '', promptHex: this.prng.hex(4) };
    this.roster.set(id, shell);
    publish.push({ type: 'agent:added', agent: { ...agent } });
    if (this.spec.largeOutput) {
      // large-output: the burst goes between the banner and the prompt, so the terminal ends on a prompt.
      publish.push({ type: 'agent:output', agentId: id, data: '[mock] session started\r\n' });
      this.burst(id, this.spec.largeOutput, publish);
      publish.push({ type: 'agent:output', agentId: id, data: this.prompt(shell) });
    } else {
      publish.push({ type: 'agent:output', agentId: id, data: `[mock] session started\r\n${this.prompt(shell)}` });
    }
    return { ok: true, ack: { op: 'create', agent: { ...agent } } };
  }

  private kill(agentId: string, publish: Frame[]): Outcome {
    if (!this.roster.has(agentId)) return failure('NOT_FOUND', 'agent not found', agentId);
    this.tick();
    this.roster.delete(agentId);
    publish.push({ type: 'agent:removed', agentId, reason: 'killed' });
    return { ok: true, ack: { op: 'kill' } };
  }

  private update(msg: Extract<WSMessageClient, { type: 'agent:update' }>, publish: Frame[]): Outcome {
    const shell = this.roster.get(msg.agentId);
    if (!shell) return failure('NOT_FOUND', 'agent not found', msg.agentId);
    const patch: AgentPatch = {};
    if (msg.name !== undefined) patch.name = msg.name;
    if (msg.tags !== undefined) patch.tags = [...msg.tags];
    if (msg.group !== undefined) patch.group = msg.group;
    if (Object.keys(patch).length === 0) return failure('USAGE', 'nothing to update', msg.agentId);
    shell.agent = { ...shell.agent, ...patch, lastActivity: this.tick() };
    publish.push({ type: 'agent:updated', agentId: msg.agentId, patch });
    return { ok: true, ack: { op: 'update', agent: { ...shell.agent } } };
  }

  private async broadcast(
    msg: Extract<WSMessageClient, { type: 'agent:broadcast' }>,
    publish: Frame[]
  ): Promise<Effects> {
    const exec = (): Outcome => {
      this.tick();
      const injected = this.spec.broadcastFailures ? this.injectedFailures(msg.targetAgentIds) : new Set<string>();
      const results: BroadcastResult[] = msg.targetAgentIds.map((agentId): BroadcastResult => {
        if (!this.roster.has(agentId)) return { agentId, status: 'failed', code: 'NOT_FOUND', message: 'agent not found' };
        if (injected.has(agentId)) return { agentId, status: 'failed', code: 'INTERNAL', message: INJECTED_FAILURE_MESSAGE };
        return { agentId, status: 'sent' };
      });
      for (const r of results) if (r.status === 'sent') this.input(r.agentId, msg.data, publish);
      this.broadcastCount += 1;
      this.last = { ...(msg.reqId !== undefined ? { reqId: msg.reqId } : {}), results };
      return { ok: true, results };
    };
    const outcome = await this.once(msg, exec);
    if (!outcome.ok) return { reply: [errorFrame(outcome.error, msg.reqId)], publish };
    const results = outcome.results ?? [];
    if (msg.reqId !== undefined) {
      return {
        reply: [{ type: 'agent:ack', reqId: msg.reqId, op: 'broadcast', ok: true, results: results.map((r) => ({ ...r })) }],
        publish,
      };
    }
    const reply: Frame[] = [];
    for (const r of results) {
      if (r.status === 'sent') continue;
      const e = fail(r.code ?? 'INTERNAL', r.message ?? 'broadcast failed', { agentId: r.agentId });
      if (!e.ok) reply.push(errorFrame(e.error));
    }
    return { reply, publish };
  }

  /**
   * partial-broadcast-failure (D-06): among the n known targets, n = 1 fails it and n >= 2 fails a
   * seeded count in 1..n-1 chosen by a seeded shuffle, so every broadcast to several agents is partial.
   */
  private injectedFailures(targets: readonly string[]): Set<string> {
    const known = [...new Set(targets)].filter((id) => this.roster.has(id));
    if (known.length <= 1) return new Set(known);
    const count = this.prng.int(1, known.length - 1);
    for (let i = known.length - 1; i > 0; i--) {
      const j = this.prng.int(0, i);
      [known[i], known[j]] = [known[j], known[i]];
    }
    return new Set(known.slice(0, count));
  }

  /** large-output: a seeded count of output frames, each sized into [minFrameBytes, MAX_FRAME_BYTES]. */
  private burst(agentId: string, spec: LargeOutputSpec, publish: Frame[]): void {
    const frames = this.prng.int(spec.burstFrames[0], spec.burstFrames[1]);
    for (let k = 0; k < frames; k++) publish.push(this.burstFrame(agentId, spec.minFrameBytes));
  }

  /**
   * One near-limit output frame of seeded printable ASCII lines ending in CR LF. The serialized UTF-8
   * size is drawn in [minBytes, LIMITS.MAX_FRAME_BYTES] and hit exactly: every data character costs one
   * JSON byte and every CR LF four.
   */
  private burstFrame(agentId: string, minBytes: number): Frame {
    const target = this.prng.int(minBytes, LIMITS.MAX_FRAME_BYTES);
    const empty: Frame = { type: 'agent:output', agentId, data: '' };
    let budget = target - Buffer.byteLength(JSON.stringify(empty), 'utf8');
    let chunk = '';
    for (let i = 0; i < BURST_CHUNK_CHARS; i++) chunk += BURST_ALPHABET[this.prng.int(0, BURST_ALPHABET.length - 1)];
    const source = chunk.repeat(4);
    const lengths: number[] = [];
    while (budget >= BURST_LINE_CHARS + CRLF_JSON_BYTES) {
      lengths.push(BURST_LINE_CHARS);
      budget -= BURST_LINE_CHARS + CRLF_JSON_BYTES;
    }
    // The remainder is below one line: a short last line, or (under four bytes) a longer previous line.
    if (budget >= CRLF_JSON_BYTES || lengths.length === 0) lengths.push(budget - CRLF_JSON_BYTES);
    else lengths[lengths.length - 1] += budget;
    const lines = lengths.map((len, i) => `${source.slice(i % BURST_CHUNK_CHARS, (i % BURST_CHUNK_CHARS) + len)}\r\n`);
    const frame: Frame = { type: 'agent:output', agentId, data: lines.join('') };
    if (Buffer.byteLength(JSON.stringify(frame), 'utf8') > LIMITS.MAX_FRAME_BYTES) {
      throw new Error('large-output frame over the frame limit');
    }
    return frame;
  }

  /**
   * The echo shell (07-01 echo contract): printable input is echoed; CR commits the line and prints
   * CR LF, the response and the prompt; `echo <text>` responds with exactly <text>; another non-empty
   * line responds with `[mock] <seeded word> <line, first 80 characters>`; Ctrl+C prints ^C and a
   * fresh prompt; backspace erases one character; other control characters and escape sequences are
   * not echoed. Unknown agents produce nothing.
   */
  private input(agentId: string, data: string, publish: Frame[]): void {
    const shell = this.roster.get(agentId);
    if (!shell) return;
    const chars = Array.from(data);
    let out = '';
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (ch === '\r') {
        out += `\r\n${this.respond(shell.line)}`;
        shell.line = '';
        if (this.spec.largeOutput) {
          // large-output: a burst follows every committed line, before the fresh prompt.
          publish.push({ type: 'agent:output', agentId, data: out });
          this.burst(agentId, this.spec.largeOutput, publish);
          out = '';
        }
        out += this.prompt(shell);
      } else if (ch === '\x03') {
        out += `^C\r\n${this.prompt(shell)}`;
        shell.line = '';
      } else if (ch === '\x7f' || ch === '\b') {
        if (shell.line.length > 0) {
          shell.line = Array.from(shell.line).slice(0, -1).join('');
          out += '\b \b';
        }
      } else if (ch === '\x1b') {
        // Skip a CSI (ESC [ params final) or a two-character escape.
        if (chars[i + 1] === '[') {
          i += 2;
          while (i < chars.length && !/[@-~]/.test(chars[i])) i++;
        } else {
          i += 1;
        }
      } else if (!isControl(ch)) {
        if (shell.line.length + ch.length <= MAX_LINE_CHARS) {
          shell.line += ch;
          out += ch;
        }
      }
    }
    if (out !== '') publish.push({ type: 'agent:output', agentId, data: out });
  }

  private respond(line: string): string {
    const echo = /^\s*echo(?:\s+(.*?))?\s*$/.exec(line);
    if (echo) return `${echo[1] ?? ''}\r\n`;
    if (line.trim() === '') return '';
    return `[mock] ${this.prng.pick(RESPONSE_WORDS)} ${Array.from(line.trim()).slice(0, RESPONSE_PREVIEW_CHARS).join('')}\r\n`;
  }
}
