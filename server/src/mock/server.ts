// Offline mock gateway (Phase 7, D-01): a separate Node process that speaks the real wire protocol so
// the unchanged FE can run through WsAdapter with VITE_BACKEND_URL pointed here. It imports no gateway
// service (no tmux, node-pty or ssh2) and binds 127.0.0.1 only.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { CONTRACT_VERSION, LIMITS, parseClientMessage } from '../protocol/wsProtocol.js';
import type { Agent, WSMessageServer } from '../protocol/wsProtocol.js';

export interface MockOptions {
  port: number;
  scenario?: string;
  seed?: number;
}

export interface MockHandle {
  port: number;
  url: string;
  close(): Promise<void>;
}

const HOST = '127.0.0.1';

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

export async function startMock(options: MockOptions): Promise<MockHandle> {
  const epoch = `mock-${options.scenario ?? 'normal'}-${options.seed ?? 1}-1`;
  const agents = new Map<string, Agent>();
  const lines = new Map<string, string>();
  let counter = 0;

  const app = express();
  app.disable('x-powered-by');
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, contract: CONTRACT_VERSION, epoch, backends: [{ id: 'mock', up: true }], agents: agents.size });
  });

  const server = createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: LIMITS.MAX_FRAME_BYTES,
    verifyClient: (info, cb) => (isAllowedOrigin(info.origin) ? cb(true) : cb(false, 403, 'Origin not allowed')),
  });

  const sendTo = (ws: WebSocket, frame: WSMessageServer) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
  };
  const publish = (frame: WSMessageServer) => {
    for (const c of wss.clients) sendTo(c, frame);
  };
  const prompt = (a: Agent) => `${a.name}@mock-0000$ `;

  wss.on('connection', (ws) => {
    sendTo(ws, { type: 'agent:init_list', agents: [...agents.values()] });
    ws.on('message', (data) => {
      let raw: unknown;
      try {
        raw = JSON.parse(data.toString());
      } catch {
        return;
      }
      const r = parseClientMessage(raw);
      if (!r.ok) return;
      const msg = r.msg;
      switch (msg.type) {
        case 'hello':
          sendTo(ws, {
            type: 'hello_ack',
            contract: CONTRACT_VERSION,
            epoch,
            server: { name: 'agent-manager-mock', version: '1.0.0' },
            auth: { required: false },
            limits: {
              maxFrameBytes: LIMITS.MAX_FRAME_BYTES,
              maxInputBytes: LIMITS.MAX_INPUT_BYTES,
              maxBroadcastTargets: LIMITS.MAX_BROADCAST_TARGETS,
            },
            backends: [{ id: 'mock', label: 'Mock', up: true, capabilities: ['terminal', 'broadcast'] }],
          });
          return;
        case 'ping':
          if (Number.isFinite(msg.t)) sendTo(ws, { type: 'pong', t: msg.t });
          return;
        case 'agent:create': {
          counter += 1;
          const agent: Agent = {
            id: `m-${String(counter).padStart(8, '0')}`,
            name: msg.name,
            mode: msg.mode,
            targetHost: msg.targetHost,
            status: 'running',
            unreadOutput: false,
            layout: { isFloating: false },
            createdAt: 0,
            lastActivity: 0,
          };
          agents.set(agent.id, agent);
          lines.set(agent.id, '');
          if (msg.reqId) sendTo(ws, { type: 'agent:ack', reqId: msg.reqId, op: 'create', ok: true, agent });
          publish({ type: 'agent:added', agent });
          sendTo(ws, { type: 'agent:output', agentId: agent.id, data: `mock agent ${agent.name}\r\n${prompt(agent)}` });
          return;
        }
        case 'agent:input': {
          const agent = agents.get(msg.agentId);
          if (!agent) return;
          let out = '';
          let line = lines.get(agent.id) ?? '';
          for (const ch of msg.data) {
            if (ch === '\r') {
              const m = /^echo (.*)$/.exec(line.trim());
              out += `\r\n${m ? m[1] : line.trim()}\r\n${prompt(agent)}`;
              line = '';
            } else if (ch >= ' ') {
              out += ch;
              line += ch;
            }
          }
          lines.set(agent.id, line);
          if (out) publish({ type: 'agent:output', agentId: agent.id, data: out });
          return;
        }
        default:
          return;
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, HOST, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;

  return {
    port,
    url: `http://${HOST}:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        for (const c of wss.clients) c.terminate();
        wss.close();
        server.close(() => resolve());
      }),
  };
}
