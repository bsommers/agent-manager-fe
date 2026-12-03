// Lock-step scripted WebSocket client for the offline mock (plan 07-02, D-10). Each step is sent,
// then a ping with a unique t; the next step waits for that pong, so the frame order on the socket
// fully determines the log. A socket closed mid-step is logged, reconnected (hello first) and the
// same step re-sent with the same reqId, at most maxAttempts times per step.
import { WebSocket } from 'ws';
import { CONTRACT_VERSION } from '@agent-manager/protocol';

export type Frame = { type: string; [key: string]: any };

export type LogEntry = { conn: number; frame: Frame } | { conn: number; close: number };

export interface ScriptContext {
  /** The agent:ack received for reqId (the first one, if it was answered more than once). */
  ack(reqId: string): Frame;
  /** The agent id of the create acknowledged under reqId. */
  agentId(reqId: string): string;
}

/** A message to send, or a function building one from earlier acks. */
export type Step = unknown | ((ctx: ScriptContext) => unknown);

export interface ScriptOptions {
  /** Reconnect and re-send the step when the socket closes mid-step (default true). */
  reconnect?: boolean;
  /** Attempts per step, the first included (default 10). */
  maxAttempts?: number;
  /** Longest wait for one step's barrier pong before the step counts as failed (default 5000 ms). */
  stepTimeoutMs?: number;
}

export interface ScriptResult {
  log: LogEntry[];
  /** Every received frame, in order. */
  frames: Frame[];
  /** Every close code, in order. */
  closes: number[];
  connections: number;
  /** False when a step ran out of attempts or reconnect was off and the socket closed. */
  completed: boolean;
}

export const BARRIER_BASE = 1e9;

export const helloFrame = () => ({ type: 'hello', contract: CONTRACT_VERSION });

/** The ws URL of a mock whose HTTP base URL is given (http://127.0.0.1:<port>). */
export const wsUrlOf = (httpUrl: string) => `${httpUrl.replace(/^http/, 'ws')}/ws`;

/**
 * The shared D-10 script: hello, two creates, inputs, a broadcast with and without reqId, update,
 * kill, history and a final ping.
 */
export const SHARED_SCRIPT: readonly Step[] = Object.freeze([
  helloFrame(),
  { type: 'agent:create', name: 'A', mode: 'tmux', targetHost: 'localhost:A', reqId: 'r1' },
  { type: 'agent:create', name: 'B', mode: 'tmux', targetHost: 'localhost:B', reqId: 'r2' },
  (c: ScriptContext) => ({ type: 'agent:input', agentId: c.agentId('r1'), data: 'echo det-1\r' }),
  (c: ScriptContext) => ({ type: 'agent:input', agentId: c.agentId('r1'), data: 'ls\r' }),
  (c: ScriptContext) => ({
    type: 'agent:broadcast',
    targetAgentIds: [c.agentId('r1'), c.agentId('r2')],
    data: 'echo det-2\r',
    reqId: 'r3',
  }),
  (c: ScriptContext) => ({
    type: 'agent:broadcast',
    targetAgentIds: [c.agentId('r1'), c.agentId('r2')],
    data: 'echo det-3\r',
  }),
  (c: ScriptContext) => ({ type: 'agent:update', agentId: c.agentId('r1'), name: 'A-renamed', reqId: 'r4' }),
  (c: ScriptContext) => ({ type: 'agent:kill', agentId: c.agentId('r2'), reqId: 'r5' }),
  (c: ScriptContext) => ({ type: 'agent:history', agentId: c.agentId('r1'), beforeSeq: 10, reqId: 'r6' }),
  { type: 'ping', t: 42 },
]);

interface Session {
  ws: WebSocket;
  conn: number;
  closed: Promise<number>;
  isClosed(): boolean;
}

export async function runScript(url: string, steps: readonly Step[], options: ScriptOptions = {}): Promise<ScriptResult> {
  const reconnect = options.reconnect ?? true;
  const maxAttempts = options.maxAttempts ?? 10;
  const stepTimeoutMs = options.stepTimeoutMs ?? 5000;
  const log: LogEntry[] = [];
  const frames: Frame[] = [];
  const closes: number[] = [];
  const acks = new Map<string, Frame>();
  const waiters: Array<{ pred: (f: Frame) => boolean; resolve: () => void }> = [];
  let connections = 0;
  let barrier = 0;
  /** The script's own final terminate is not part of the session and is not logged. */
  let ending = false;

  const ctx: ScriptContext = {
    ack: (reqId) => {
      const a = acks.get(reqId);
      if (!a) throw new Error(`no ack for ${reqId}`);
      return a;
    },
    agentId: (reqId) => {
      const id = ctx.ack(reqId).agent?.id;
      if (typeof id !== 'string') throw new Error(`ack ${reqId} carries no agent`);
      return id;
    },
  };

  const open = (): Promise<Session> => {
    connections += 1;
    const conn = connections;
    const ws = new WebSocket(url);
    let closedFlag = false;
    ws.on('message', (data) => {
      const frame = JSON.parse(data.toString()) as Frame;
      frames.push(frame);
      log.push({ conn, frame });
      if (frame.type === 'agent:ack' && typeof frame.reqId === 'string' && !acks.has(frame.reqId)) acks.set(frame.reqId, frame);
      for (const w of [...waiters]) {
        if (w.pred(frame)) {
          waiters.splice(waiters.indexOf(w), 1);
          w.resolve();
        }
      }
    });
    const closed = new Promise<number>((resolve) => {
      ws.on('close', (code) => {
        closedFlag = true;
        if (!ending) {
          closes.push(code);
          log.push({ conn, close: code });
        }
        resolve(code);
      });
    });
    ws.on('error', () => undefined);
    return new Promise((resolve, reject) => {
      ws.once('open', () => resolve({ ws, conn, closed, isClosed: () => closedFlag }));
      ws.once('unexpected-response', () => reject(new Error('upgrade refused')));
      closed.then(() => reject(new Error('closed before open')), () => undefined);
    });
  };

  const sendIfOpen = (s: Session, msg: unknown) => {
    if (s.ws.readyState === WebSocket.OPEN) s.ws.send(JSON.stringify(msg));
  };

  /** Resolves 'pong' when the barrier answers, 'closed' when the socket closes first, 'timeout' otherwise. */
  const awaitBarrier = (s: Session): Promise<'pong' | 'closed' | 'timeout'> => {
    barrier += 1;
    const t = BARRIER_BASE + barrier;
    return new Promise((resolve) => {
      const waiter = { pred: (f: Frame) => f.type === 'pong' && f.t === t, resolve: () => finish('pong') };
      const timer = setTimeout(() => finish('timeout'), stepTimeoutMs);
      let done = false;
      function finish(r: 'pong' | 'closed' | 'timeout') {
        if (done) return;
        done = true;
        clearTimeout(timer);
        const i = waiters.indexOf(waiter);
        if (i >= 0) waiters.splice(i, 1);
        resolve(r);
      }
      waiters.push(waiter);
      void s.closed.then(() => finish('closed'));
      sendIfOpen(s, { type: 'ping', t });
    });
  };

  let session: Session | null = null;
  let completed = true;
  try {
    session = await open();
    outer: for (const step of steps) {
      for (let attempt = 1; ; attempt++) {
        if (session === null || session.isClosed()) {
          if (!reconnect || attempt > maxAttempts) {
            completed = false;
            break outer;
          }
          try {
            session = await open();
          } catch {
            session = null;
            continue;
          }
          sendIfOpen(session, helloFrame());
        }
        const msg = typeof step === 'function' ? (step as (c: ScriptContext) => unknown)(ctx) : step;
        sendIfOpen(session, msg);
        const r = await awaitBarrier(session);
        if (r === 'pong') break;
        if (r === 'timeout') {
          completed = false;
          break outer;
        }
        // Closed mid-step: wait for the close entry, then retry on a fresh socket.
        await session.closed;
        if (!reconnect || attempt >= maxAttempts) {
          completed = false;
          break outer;
        }
      }
    }
  } finally {
    if (session !== null && !session.isClosed()) {
      ending = true;
      session.ws.terminate();
      await session.closed;
    }
  }
  return { log, frames, closes, connections, completed };
}

export interface HttpResult {
  status: number;
  headers: Headers;
  body: unknown;
}

export async function httpJson(url: string): Promise<HttpResult> {
  const res = await fetch(url);
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, headers: res.headers, body };
}
