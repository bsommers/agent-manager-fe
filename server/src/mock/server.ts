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
import { MockWorld } from './state.js';
import type { Frame, LastBroadcast } from './state.js';

export const MOCK_HOST = '127.0.0.1';
export const MOCK_SERVER_NAME = 'agent-manager-mock';
export const MOCK_SERVER_VERSION = '1.0.0';

export interface MockOptions {
  port: number;
  scenario?: string;
  seed?: number;
}

export interface MockState {
  scenario: string;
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
  url: string;
  state(): MockState;
  close(): Promise<void>;
}

/** One socket's ordered send path: every frame for this socket goes through send, in call order. */
interface Conn {
  ws: WebSocket;
  send(frame: Frame): void;
  /** Serializes message handling so replies never overtake earlier ones. */
  queue: Promise<void>;
}

/** True for localhost, 127.0.0.0/8 and ::1 (bare or bracketed); anchored, no suffix match. */
export function isLoopbackName(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '::1' || h === '[::1]') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const octets = m.slice(1).map(Number);
  return octets[0] === 127 && octets.every((o) => o >= 0 && o <= 255);
}

/** A missing Origin (non-browser tool) or an http(s) Origin on a loopback host. */
export function isAllowedOrigin(origin: string | undefined): boolean {
  if (origin === undefined || origin === '') return true;
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  return isLoopbackName(u.hostname);
}

function errorBody(code: ErrorBody['error']['code'], message: string): ErrorBody {
  return { ok: false, error: { code, message, retryable: false } };
}

export async function startMock(options: MockOptions): Promise<MockHandle> {
  const scenario = options.scenario ?? 'normal';
  const seed = options.seed ?? 1;
  const generation = 1;
  const epoch = `mock-${scenario}-${seed}-${generation}`;
  const world = new MockWorld({ seed, scenario });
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
  const port = (server.address() as AddressInfo).port;

  return {
    port,
    url: `http://${MOCK_HOST}:${port}`,
    state: () => ({
      scenario,
      seed,
      generation,
      epoch,
      connections: { total, open: conns.size },
      agents: world.size,
      broadcasts: world.broadcasts,
      lastBroadcast: world.lastBroadcast,
    }),
    close: () =>
      new Promise<void>((resolve) => {
        for (const c of conns) c.ws.terminate();
        conns.clear();
        wss.close();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
