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
import type { ScenarioName } from './options.js';
import { MockWorld } from './state.js';
import type { Frame, LastBroadcast } from './state.js';

export { isAllowedOrigin, isLoopbackName } from './control.js';

export const MOCK_HOST = '127.0.0.1';
export const MOCK_SERVER_NAME = 'agent-manager-mock';
export const MOCK_SERVER_VERSION = '1.0.0';

export interface MockOptions {
  /** 0 picks a free port (tests); a reserved port is refused before anything is created. */
  port: number;
  scenario?: string;
  seed?: number;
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
  const initialSeed = options.seed ?? DEFAULT_MOCK_SEED;
  if (!isValidSeed(initialSeed)) throw new Error('seed must be an integer in 0..4294967295');
  let seed = initialSeed;
  let generation = 1;
  let epoch = epochOf(scenario, seed, generation);
  let world = new MockWorld({ seed, scenario });
  const conns = new Set<Conn>();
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
    connections: { total, open: conns.size },
    agents: world.size,
    broadcasts: world.broadcasts,
    lastBroadcast: world.lastBroadcast,
  });

  const dropAll = (): number => {
    const n = conns.size;
    for (const c of conns) c.ws.terminate();
    conns.clear();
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
      agents: world.size,
    };
    res.json(body);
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

  wss.on('connection', (ws) => {
    total += 1;
    const conn: Conn = {
      ws,
      send: (frame) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
      },
      queue: Promise.resolve(),
    };
    conns.add(conn);
    ws.on('close', () => conns.delete(conn));
    ws.on('error', () => conns.delete(conn));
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
