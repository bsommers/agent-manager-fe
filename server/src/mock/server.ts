// Offline mock gateway (Phase 7, D-01): a separate Node process that speaks the real wire protocol of a
// no-token gateway so the unchanged FE runs through WsAdapter with VITE_BACKEND_URL pointed here. It
// imports no gateway service (no tmux, node-pty or ssh2), binds 127.0.0.1 only and logs nothing per frame.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { CONTRACT_VERSION, LIMITS, parseClientMessage } from '../protocol/wsProtocol.js';
import type { ErrorBody, HealthBody, AgentsBody } from '../protocol/wsProtocol.js';
import { rejectionFor } from '../gateway/wsFrames.js';
import { createControlRouter, isAllowedOrigin } from './control.js';
import type { ResetRequest } from './control.js';
import { DEFAULT_MOCK_SEED, assertPortAllowed, isValidSeed, parseScenario } from './options.js';
import type { ScenarioName, ScenarioSpec } from './scenarios.js';
import { MockWorld } from './state.js';
import type { Frame, LastBroadcast } from './state.js';

export { isAllowedOrigin, isLoopbackName } from './control.js';

export const MOCK_HOST = '127.0.0.1';
export const MOCK_SERVER_NAME = 'agent-manager-mock';
export const MOCK_SERVER_VERSION = '1.0.0';
/** auth-fail closes like the real gateway with a token configured (contract spec 2.6). */
export const MOCK_CLOSE_UNAUTHENTICATED = 4401;
export const MOCK_UNAUTHENTICATED_REASON = 'unauthenticated';
export const DEFAULT_HELLO_TIMEOUT_MS = 5000;

export interface MockOptions {
  /** 0 picks a free port (tests); a reserved port is refused before anything is created. */
  port: number;
  scenario?: string;
  seed?: number;
  /** Multiplies every scenario delay (finite, at least 0; 0 removes delays). Default 1. */
  timeScale?: number;
  /** auth-fail: a socket that stays silent this long is closed 4401. Default 5000. */
  helloTimeoutMs?: number;
}

export interface MockState {
  scenario: ScenarioName;
  seed: number;
  generation: number;
  epoch: string;
  connections: { total: number; open: number };
  agents: number;
  broadcasts: number;
  lastBroadcast: LastBroadcast | null;
}

export interface MockHandle {
  port: number;
  /** The bound address; always 127.0.0.1. */
  address: string;
  url: string;
  state(): MockState;
  /** Reseeds the world (empty roster), raises the generation, resets the counters and closes every socket. */
  reset(request?: ResetRequest): MockState;
  /** Closes every open socket and keeps the roster; returns how many were closed. */
  drop(): number;
  close(): Promise<void>;
}

/** One socket's ordered send path: every frame for this socket goes through send, in call order. */
interface Conn {
  ws: WebSocket;
  send(frame: Frame): void;
  /** Serializes message handling so replies never overtake earlier ones. */
  queue: Promise<void>;
  /** Clears the delay timer and discards queued frames; called on close, drop, reset and mock close. */
  dispose(): void;
}

/** The scenario delay a frame waits after the previous frame on its socket; hello_ack, init_list and pong have none. */
function delayOf(frame: Frame, spec: ScenarioSpec, timeScale: number): number {
  if (frame.type === 'agent:ack' || frame.type === 'agent:error') return spec.ackDelayMs * timeScale;
  if (frame.type === 'agent:output') return spec.outputDelayMs * timeScale;
  return 0;
}

/**
 * Builds a socket's send path. Frames go out strictly in call order; a frame with a scenario delay
 * waits that long after the previous frame was written (order never changes, only timing). With
 * `dropAfter`, the socket is terminated right after that many frames were written (flaky) and
 * anything still queued is discarded. The timer is unref'd and cleared by dispose.
 */
function createConn(
  ws: WebSocket,
  spec: ScenarioSpec,
  timeScale: number,
  dropAfter: number | null,
  onDrop: (conn: Conn) => void
): Conn {
  const pending: Frame[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let headWaited = false;
  let written = 0;
  let dead = false;

  const dispose = () => {
    dead = true;
    pending.length = 0;
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const write = (frame: Frame) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    const text = JSON.stringify(frame);
    written += 1;
    if (dropAfter !== null && written >= dropAfter) {
      dispose();
      onDrop(conn);
      // Terminate once this frame is handed to the socket, so the client sees exactly dropAfter frames.
      ws.send(text, () => ws.terminate());
      return;
    }
    ws.send(text);
  };

  const pump = () => {
    while (!dead && pending.length > 0) {
      const head = pending[0];
      const delay = delayOf(head, spec, timeScale);
      if (delay > 0 && !headWaited) {
        headWaited = true;
        timer = setTimeout(() => {
          timer = null;
          pump();
        }, delay);
        timer.unref();
        return;
      }
      headWaited = false;
      pending.shift();
      write(head);
    }
  };

  const conn: Conn = {
    ws,
    send: (frame) => {
      if (dead) return;
      pending.push(frame);
      if (timer === null) pump();
    },
    queue: Promise.resolve(),
    dispose,
  };
  return conn;
}

function errorBody(code: ErrorBody['error']['code'], message: string): ErrorBody {
  return { ok: false, error: { code, message, retryable: false } };
}

function epochOf(scenario: string, seed: number, generation: number): string {
  return `mock-${scenario}-${seed}-${generation}`;
}

export async function startMock(options: MockOptions): Promise<MockHandle> {
  // Defense in depth: options.ts refuses these too, but no caller may bind the user's stack.
  assertPortAllowed(options.port);
  let scenario: ScenarioName = parseScenario(options.scenario ?? 'normal');
  const timeScale = options.timeScale ?? 1;
  if (typeof timeScale !== 'number' || !Number.isFinite(timeScale) || timeScale < 0) {
    throw new Error('timeScale must be a finite number at least 0');
  }
  const helloTimeoutMs = options.helloTimeoutMs ?? DEFAULT_HELLO_TIMEOUT_MS;
  if (typeof helloTimeoutMs !== 'number' || !Number.isFinite(helloTimeoutMs) || helloTimeoutMs < 0) {
    throw new Error('helloTimeoutMs must be a finite number at least 0');
  }
  const initialSeed = options.seed ?? DEFAULT_MOCK_SEED;
  if (!isValidSeed(initialSeed)) throw new Error('seed must be an integer in 0..4294967295');
  let seed = initialSeed;
  let generation = 1;
  let epoch = epochOf(scenario, seed, generation);
  let world = new MockWorld({ seed, scenario });
  const conns = new Set<Conn>();
  /** auth-fail sockets: never registered for publishing, closed 4401 on their first frame or deadline. */
  const rejected = new Set<WebSocket>();
  let total = 0;

  const helloAck = (): Frame => ({
    type: 'hello_ack',
    contract: CONTRACT_VERSION,
    epoch,
    server: { name: MOCK_SERVER_NAME, version: MOCK_SERVER_VERSION },
    auth: { required: false },
    limits: {
      maxFrameBytes: LIMITS.MAX_FRAME_BYTES,
      maxInputBytes: LIMITS.MAX_INPUT_BYTES,
      maxBroadcastTargets: LIMITS.MAX_BROADCAST_TARGETS,
    },
    backends: [{ id: 'mock', label: 'Mock', up: true, capabilities: ['terminal', 'broadcast'] }],
  });

  const state = (): MockState => ({
    scenario,
    seed,
    generation,
    epoch,
    connections: { total, open: conns.size + rejected.size },
    agents: world.size,
    broadcasts: world.broadcasts,
    lastBroadcast: world.lastBroadcast,
  });

  const dropAll = (): number => {
    const n = conns.size + rejected.size;
    for (const c of conns) {
      c.dispose();
      c.ws.terminate();
    }
    conns.clear();
    for (const ws of rejected) ws.terminate();
    rejected.clear();
    return n;
  };

  const reset = (request: ResetRequest = {}): MockState => {
    const nextScenario = request.scenario === undefined ? scenario : parseScenario(request.scenario);
    const nextSeed = request.seed === undefined ? seed : request.seed;
    if (!isValidSeed(nextSeed)) throw new Error('seed must be an integer in 0..4294967295');
    dropAll();
    scenario = nextScenario;
    seed = nextSeed;
    generation += 1;
    epoch = epochOf(scenario, seed, generation);
    world = new MockWorld({ seed, scenario });
    total = 0;
    return state();
  };

  const app = express();
  app.disable('x-powered-by');
  app.get('/api/health', (_req, res) => {
    const body: HealthBody = {
      ok: true,
      contract: CONTRACT_VERSION,
      epoch,
      backends: [{ id: 'mock', up: true }],
    };
    // auth-fail: the agent count is roster information that needs a token, as on the real gateway.
    if (!world.spec.rejectAllHellos) body.agents = world.size;
    res.json(body);
  });
  // auth-fail: everything under /api except the minimal health is 401, as on the real gateway with a token.
  app.use('/api', (_req, res, next) => {
    if (!world.spec.rejectAllHellos) {
      next();
      return;
    }
    res.setHeader('WWW-Authenticate', 'Bearer');
    res.status(401).json(errorBody('UNAUTHENTICATED', 'authentication required'));
  });
  app.get('/api/agents', (_req, res) => {
    const body: AgentsBody = { ok: true, agents: world.agents() };
    res.json(body);
  });
  app.use('/api', (_req, res) => {
    res.status(404).json(errorBody('NOT_FOUND', 'not found'));
  });
  app.use('/__mock', createControlRouter({ state, reset, drop: dropAll }));

  const server = createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: LIMITS.MAX_FRAME_BYTES,
    verifyClient: (info, cb) => (isAllowedOrigin(info.origin) ? cb(true) : cb(false, 403, 'Origin not allowed')),
  });

  const publish = (frame: Frame) => {
    for (const c of conns) c.send(frame);
  };

  const handleText = async (conn: Conn, text: string): Promise<void> => {
    // A socket closed by drop or reset no longer acts on the world.
    if (!conns.has(conn)) return;
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return;
    }
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) {
      const rejection = rejectionFor(raw, parsed);
      if (rejection) conn.send(rejection);
      return;
    }
    const msg = parsed.msg;
    if (msg.type === 'hello') {
      conn.send(helloAck());
      return;
    }
    if (msg.type === 'ping') {
      if (Number.isFinite(msg.t)) conn.send({ type: 'pong', t: msg.t });
      return;
    }
    const effects = await world.handle(msg);
    for (const f of effects.reply) conn.send(f);
    for (const f of effects.publish) publish(f);
  };

  const acceptRejected = (ws: WebSocket) => {
    // auth-fail (D-06): no frame before auth and no hello is ever accepted; the first frame of any kind,
    // or silence until the deadline, closes 4401 with the gateway's fixed reason.
    rejected.add(ws);
    const closeUnauthenticated = () => {
      clearTimeout(deadline);
      if (ws.readyState === WebSocket.OPEN) ws.close(MOCK_CLOSE_UNAUTHENTICATED, MOCK_UNAUTHENTICATED_REASON);
    };
    const deadline = setTimeout(closeUnauthenticated, helloTimeoutMs);
    deadline.unref();
    ws.once('message', closeUnauthenticated);
    const forget = () => {
      clearTimeout(deadline);
      rejected.delete(ws);
    };
    ws.on('close', forget);
    ws.on('error', forget);
  };

  wss.on('connection', (ws) => {
    total += 1;
    if (world.spec.rejectAllHellos) {
      acceptRejected(ws);
      return;
    }
    // flaky: the drop point is drawn per connection from the world's one PRNG (D-05).
    const range = world.spec.dropAfterFrames;
    const dropAfter = range === null ? null : world.drawInt(range[0], range[1]);
    const conn = createConn(ws, world.spec, timeScale, dropAfter, (c) => conns.delete(c));
    conns.add(conn);
    const forget = () => {
      conn.dispose();
      conns.delete(conn);
    };
    ws.on('close', forget);
    ws.on('error', forget);
    conn.send({ type: 'agent:init_list', agents: world.agents() });
    ws.on('message', (data) => {
      const text = data.toString();
      conn.queue = conn.queue.then(() => handleText(conn, text)).catch(() => undefined);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, MOCK_HOST, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const bound = server.address() as AddressInfo;

  return {
    port: bound.port,
    address: bound.address,
    url: `http://${MOCK_HOST}:${bound.port}`,
    state,
    reset,
    drop: dropAll,
    close: () =>
      new Promise<void>((resolve) => {
        dropAll();
        wss.close();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
