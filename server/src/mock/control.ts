// Loopback-only control endpoint for e2e (D-07), mounted at /__mock and present only in the mock.
// Guards run first on every route: a present, non-loopback Origin is 403; a POST that is not
// application/json is 415 (which also forces a CORS preflight the mock never answers); bodies are
// capped at 1 KiB. Error replies use the ErrorBody envelope with fixed messages.
import express from 'express';
import type { NextFunction, Request, Response, Router } from 'express';
import type { ErrorBody } from '../protocol/wsProtocol.js';
import { isValidSeed, parseScenario } from './options.js';
import type { ScenarioName } from './options.js';

/** True for localhost, 127.0.0.0/8 and ::1 (bare or bracketed); anchored, no suffix match. */
export function isLoopbackName(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '::1' || h === '[::1]') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const octets = m.slice(1).map(Number);
  return octets[0] === 127 && octets.every((o) => o >= 0 && o <= 255);
}

/** A missing Origin (non-browser tool) or an http(s) Origin on a loopback host; used by HTTP and WS. */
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

export interface ResetRequest {
  scenario?: ScenarioName;
  seed?: number;
}

/** What the router drives; startMock's handle provides it. */
export interface ControlTarget<S> {
  state(): S;
  reset(request: ResetRequest): S;
  drop(): number;
}

function sendError(res: Response, status: number, code: ErrorBody['error']['code'], message: string): void {
  const body: ErrorBody = { ok: false, error: { code, message, retryable: false } };
  res.status(status).json(body);
}

export function createControlRouter<S>(target: ControlTarget<S>): Router {
  const router = express.Router();

  router.use((req: Request, res: Response, next: NextFunction) => {
    if (!isAllowedOrigin(req.get('origin'))) {
      sendError(res, 403, 'FORBIDDEN', 'origin not allowed');
      return;
    }
    if (req.method === 'POST' && !req.is('application/json')) {
      sendError(res, 415, 'USAGE', 'content-type must be application/json');
      return;
    }
    next();
  });
  router.use(express.json({ limit: '1kb', strict: true }));

  router.get('/state', (_req, res) => {
    res.json(target.state());
  });

  router.post('/drop', (_req, res) => {
    res.json({ dropped: target.drop() });
  });

  router.post('/reset', (req, res) => {
    const body: unknown = req.body;
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      sendError(res, 400, 'USAGE', 'body must be a JSON object');
      return;
    }
    const raw = body as Record<string, unknown>;
    const request: ResetRequest = {};
    if (Object.prototype.hasOwnProperty.call(raw, 'scenario')) {
      try {
        request.scenario = parseScenario(raw.scenario);
      } catch (err) {
        sendError(res, 400, 'USAGE', (err as Error).message);
        return;
      }
    }
    if (Object.prototype.hasOwnProperty.call(raw, 'seed')) {
      if (!isValidSeed(raw.seed)) {
        sendError(res, 400, 'USAGE', 'seed must be an integer in 0..4294967295');
        return;
      }
      request.seed = raw.seed;
    }
    res.json(target.reset(request));
  });

  router.use((_req, res) => {
    sendError(res, 404, 'NOT_FOUND', 'not found');
  });

  // body-parser errors: 413 over the limit, 400 for malformed JSON; never echo the error text.
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: unknown } | null)?.status;
    if (status === 413) {
      sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'body over 1 KiB');
      return;
    }
    if (status === 400) {
      sendError(res, 400, 'USAGE', 'malformed JSON body');
      return;
    }
    sendError(res, 500, 'INTERNAL', 'internal error');
  });

  return router;
}
