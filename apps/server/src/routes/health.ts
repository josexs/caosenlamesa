import type { FastifyPluginAsync } from 'fastify';
import type { MongoConnection } from '../db/mongo.js';

export interface StartupPhase {
  name: string;
  durationMs: number;
  detail?: Record<string, unknown>;
}

export interface StartupState {
  ready: boolean;
  mongo: MongoConnection | null;
  decksReady: boolean;
  decksCount: number;
  error: string | null;
  startedAt: number;
  lastPhaseAt: number;
  phases: StartupPhase[];
  timers: Set<NodeJS.Timeout>;
  stopTimers: () => void;
  roomHub: { close: () => void } | null;
  matchService: { close: () => void } | null;
}

export function createStartupState(): StartupState {
  const timers = new Set<NodeJS.Timeout>();
  return {
    ready: false,
    mongo: null,
    decksReady: false,
    decksCount: 0,
    error: null,
    startedAt: Date.now(),
    lastPhaseAt: Date.now(),
    phases: [],
    timers,
    stopTimers: () => {
      for (const timer of timers) clearInterval(timer);
      timers.clear();
    },
    roomHub: null,
    matchService: null,
  };
}

export function markPhase(
  state: StartupState,
  log: { info: (obj: Record<string, unknown>, msg: string) => void },
  name: string,
  detail?: Record<string, unknown>,
): void {
  const now = Date.now();
  const durationMs = now - state.lastPhaseAt;
  state.lastPhaseAt = now;
  state.phases.push({ name, durationMs, ...(detail ? { detail } : {}) });
  log.info({ phase: name, durationMs, ...detail }, `startup: ${name}`);
}

const READY_DB_TIMEOUT_MS = 1_500;

async function pingReady(state: StartupState): Promise<boolean> {
  if (!state.mongo) return false;
  let timer: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      state.mongo.ping().then(() => true).catch(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), READY_DB_TIMEOUT_MS);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * `/live` es liveness: no toca MongoDB ni init. Debe responder 200 en cuanto
 * el puerto está abierto, incluso si la inicialización aún no terminó.
 *
 * `/ready` es readiness: 200 solo con Mongo reachable y decks cargados.
 * `/health` se mantiene como alias de `/live` para monitores antiguos; no
 * declara que una sala puede crearse (para eso usa /ready).
 */
export const healthRoutes = (state: StartupState, version = 'dev'): FastifyPluginAsync => async (app) => {
  const liveness = () => ({
    status: 'ok',
    service: 'party-server',
    version,
    timestamp: new Date().toISOString(),
    uptimeS: Math.round(process.uptime()),
    readiness: state.ready ? 'ready' : 'initializing',
  });

  app.get('/live', liveness);
  app.get('/health', liveness);

  app.get('/ready', async (_req, reply) => {
    const base = {
      status: state.ready && state.decksReady ? 'ok' : 'not_ready',
      service: 'party-server',
      version,
      timestamp: new Date().toISOString(),
      ready: state.ready && state.decksReady,
      init: {
        decksReady: state.decksReady,
        decksCount: state.decksCount,
        error: state.error,
        phases: state.phases,
      },
    };

    if (!state.ready || !state.mongo) {
      return reply.status(503).send({ ...base, checks: { db: state.mongo ? 'unknown' : 'skipped' } });
    }
    if (!(await pingReady(state))) {
      return reply.status(503).send({ ...base, ready: false, status: 'not_ready', checks: { db: 'error' } });
    }
    if (!state.decksReady) {
      return reply.status(503).send({ ...base, ready: false, status: 'not_ready', checks: { db: 'ok', decks: 'error' } });
    }
    const info = await state.mongo.db.command({ buildInfo: 1 }).catch(() => null);
    return reply.status(200).send({
      ...base,
      ready: true,
      status: 'ok',
      checks: { db: 'ok', mongo: { version: (info as { version?: string } | null)?.version ?? 'unknown' } },
    });
  });
};