import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { ServerConfig } from './config.js';
import { connectMongo, openMongo, type MongoConnection } from './db/mongo.js';
import { MongoGameStore, MongoStudioStore, MongoRatingsStore } from './db/store.js';
import { MongoMetricsSettingsStore } from './db/metrics-settings-store.js';
import { AdminAuthStore } from './db/admin-store.js';
import { createStartupState, markPhase, healthRoutes, type StartupState } from './routes/health.js';
import { roomPreviewRoutes } from './routes/room-preview.js';
import { adminRoutes } from './routes/admin.js';
import { adminAuthRoutes } from './routes/admin-auth.js';
import { adminUsersRoutes } from './routes/admin-users.js';
import { StudioService } from './services/studio-service.js';
import { RatingsService } from './services/ratings-service.js';
import { wsPlugin } from './ws/ws-plugin.js';
import { RoomService } from './services/room-service.js';
import { MatchService } from './services/match-service.js';
import { RoomHub } from './ws/room-hub.js';
import { AdminAuthService } from './services/admin-auth-service.js';
import { RoomDiagnostics } from './services/room-diagnostics.js';
import { AnalyticsService } from './services/analytics-service.js';
import { sweepExpiredSessions } from './services/expiry-sweep.js';
import { purgeRoomNow, runRetentionSweep } from './services/retention-sweep.js';
import { KeyedMutex } from './services/mutex.js';

function resolveContentPacksDir(): string {
  // apps/server/src|dist -> repo root -> packages/content/packs
  // Solo lo usa el seed de apoyo a tests (BDs aisladas). El motor de
  // partidas y el arranque de producción ya no los leen: su única
  // fuente es MongoDB (ver setPublishedCards).
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', '..', '..', 'packages', 'content', 'packs');
}

export interface BuiltApp {
  app: FastifyInstance;
  mongo: MongoConnection;
  gameStore: MongoGameStore;
  studioStore: MongoStudioStore;
  metricsSettingsStore: MongoMetricsSettingsStore;
  diagnostics: RoomDiagnostics;
  analyticsService: AnalyticsService;
  roomService: RoomService;
  roomHub: RoomHub;
  matchService: MatchService;
  studioService: StudioService;
  ratingsStore: MongoRatingsStore;
  ratingsService: RatingsService;
  adminAuthStore: AdminAuthStore;
  adminAuthService: AdminAuthService;
}

interface StartupContext {
  app: FastifyInstance;
  config: ServerConfig;
  state: StartupState;
  locks: KeyedMutex;
}

const INIT_RETRY_BACKOFF_MS = [1_000, 2_000, 4_000];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createContext(config: ServerConfig): StartupContext {
  const app = Fastify({
    logger: { level: config.logLevel },
    trustProxy: config.adminAuth.trustProxy,
  });
  return { app, config, state: createStartupState(), locks: new KeyedMutex() };
}

async function shutdownState(state: StartupState): Promise<void> {
  state.stopTimers();
  state.roomHub?.close();
  state.matchService?.close();
  if (state.mongo) await state.mongo.close();
  state.mongo = null;
  state.roomHub = null;
  state.matchService = null;
}

async function registerCore(ctx: StartupContext): Promise<void> {
  const { app, config, state } = ctx;

  // Rutas de vida/readiness y CORS/cookie se registran antes de cualquier
  // inicialización pesada: el puerto debe abrirse pronto y /live no depende
  // de MongoDB. Las rutas de juego se registran también antes de escuchar,
  // pero quedan en 503 hasta que /ready pase a 200.
  await app.register(cors, {
    origin: config.allowedOrigins,
    credentials: true,
  });
  await app.register(cookie);
  app.addHook('onClose', async () => {
    await shutdownState(state);
  });
  await app.register(healthRoutes(state, config.appVersion));
}

/**
 * Construye los servicios y registra TODAS las rutas sin conectar MongoDB
 * todavía. Los constructores de los stores solo guardan el handle `Db`, así
 * que esto es rápido y permite escuchar antes de la inicialización pesada.
 * Las rutas de juego se bloquean con 503 hasta que warmUp marque ready.
 */
async function createServices(ctx: StartupContext, mongo: MongoConnection): Promise<Omit<BuiltApp, 'app'>> {
  const { app, config } = ctx;

  const gameStore = new MongoGameStore(mongo.db);
  const studioStore = new MongoStudioStore(mongo.db);
  const metricsSettingsStore = new MongoMetricsSettingsStore(mongo.db);
  const diagnostics = new RoomDiagnostics(app.log, config.appVersion);
  // Analítica anónima de embudo (CAOS-7): sin alias/código/playerId.
  const analyticsService = new AnalyticsService(mongo.db);
  // Un único lock por sala para todos los servicios y el barrido de retención.
  const roomLocks = ctx.locks;
  const roomService = new RoomService(gameStore, config.reconnectGraceMs, diagnostics, roomLocks, analyticsService);

  const roomHub = new RoomHub(roomService, config.reconnectGraceMs, diagnostics);
  ctx.state.roomHub = roomHub;

  // Valoraciones editoriales: índices de las colecciones nuevas (idempotente).
  const ratingsStore = new MongoRatingsStore(mongo.db);
  const ratingsService = new RatingsService(gameStore, ratingsStore, roomLocks);
  roomHub.setRatingsService(ratingsService);

  // Server-authoritative match loop. Decks come exclusively from MongoDB
  // published cards (Content Studio); no JSON fallback at runtime.
  // ratingsStore pondera la selección de preguntas por valoraciones (suave).
  const matchService = new MatchService(gameStore, [], { diagnostics, locks: roomLocks, analytics: analyticsService, ratingsStore });
  ctx.state.matchService = matchService;
  roomHub.setMatchService(matchService);
  matchService.onChange = (roomCode: string) => { void roomHub.broadcastMatch(roomCode); };

  // Content Studio: biblioteca editorial + propuestas.
  // Sin file-seed en producción: MongoDB es la única fuente editorial.
  // Los base-*.json son formato portable legado y nunca se leen en arranque:
  // una base vacía permanece vacía y el contenido nuevo nace exclusivamente
  // en Content Studio (crear borrador → aprobar → publicar).
  const studioService = new StudioService(studioStore, resolveContentPacksDir());
  const adminAuthStore = new AdminAuthStore(mongo.db);
  const adminAuthService = new AdminAuthService(adminAuthStore, config.adminAuth);

  await app.register(async (game) => {
    // Antes de estar listo no se aceptan acciones de juego ni conexiones WS:
    // evita crear salas con mazos o estado a medio inicializar.
    game.addHook('onRequest', async (_req, reply) => {
      if (!ctx.state.ready || !ctx.state.decksReady) {
        return reply.code(503).send({ status: 'not_ready', reason: 'initializing' });
      }
    });

    await game.register(wsPlugin(roomHub, {
      maxPayloadBytes: config.wsMaxPayloadBytes,
      heartbeatMs: config.wsHeartbeatMs,
      allowedOrigins: config.allowedOrigins,
      allowNoOrigin: config.allowNoOrigin,
    }));
    await game.register(roomPreviewRoutes(gameStore));
  });

  await app.register(async (admin) => {
    // El panel admin solo requiere Mongo conectado (no mazos publicados):
    // permite purgar salas y gestionar contenido con base vacía.
    admin.addHook('onRequest', async (_req, reply) => {
      if (!ctx.state.ready) {
        return reply.code(503).send({ status: 'not_ready', reason: 'initializing' });
      }
    });

    // Content Studio: biblioteca editorial + propuestas.
    await admin.register(adminAuthRoutes({
      authService: adminAuthService,
      allowedOrigins: config.allowedOrigins,
      config: config.adminAuth,
    }));
    await admin.register(adminUsersRoutes({
      authService: adminAuthService,
      cookieName: config.adminAuth.cookieName,
      allowedOrigins: config.allowedOrigins,
    }));
    await admin.register(adminRoutes({
      studio: studioService,
      ratings: ratingsService,
      studioStore,
      matchService,
      mongoDb: mongo.db,
      metricsSettings: metricsSettingsStore,
      analytics: analyticsService,
      purgeRoom: (input) =>
        purgeRoomNow({
          store: gameStore,
          locks: roomLocks,
          code: input.code,
          allowInProgress: input.allowInProgress === true,
        }),
      authService: adminAuthService,
      allowedOrigins: config.allowedOrigins,
      adminAuthConfig: config.adminAuth,
    }));
  });

  return {
    mongo,
    gameStore,
    studioStore,
    metricsSettingsStore,
    diagnostics,
    analyticsService,
    roomService,
    roomHub,
    matchService,
    studioService,
    ratingsStore,
    ratingsService,
    adminAuthStore,
    adminAuthService,
  };
}

async function loadPublishedCards(studioService: StudioService): Promise<Array<{
  id: string; kind: string; mode: string; text: string; response_format: string | null;
  answers?: Array<{ id: string; text: string }>; allow_free_text?: boolean | null; is_unit?: boolean;
}>> {
  // Paginado como en admin reload: listCards topa en 200/500 por página y
  // la biblioteca puede crecer por encima.
  let all: Array<{
    id: string; kind: string; mode: string; text: string; response_format: string | null;
    answers?: Array<{ id: string; text: string }>; allow_free_text?: boolean | null; is_unit?: boolean;
  }> = [];
  let offset = 0;
  for (;;) {
    const page = await studioService.listCards({ status: 'published', limit: 200, offset });
    all.push(...page.cards);
    offset += page.cards.length;
    if (offset >= page.total || page.cards.length === 0) break;
  }
  return all;
}

async function startTimers(ctx: StartupContext, services: Omit<BuiltApp, 'app'>): Promise<void> {
  const { app, config, state } = ctx;

  const sweepTimer = setInterval(() => {
    void (async () => {
      try {
        await sweepExpiredSessions({ roomService: services.roomService, roomHub: services.roomHub });
      } catch (err) {
        app.log.error({ err }, 'expiry sweep failed');
      }
    })();
  }, config.expirySweepMs);
  state.timers.add(sweepTimer);
  // Do not keep the Node process alive only because of the sweeper.
  sweepTimer.unref?.();

  // Retención: desactivada por defecto (RETENTION_SWEEP_MS=0) y fail-closed.
  if (config.retention.sweepMs > 0) {
    const retentionPolicy = {
      waitingExpireMs: config.retention.waitingExpireMs,
      expiredPurgeMs: config.retention.expiredPurgeMs,
      finishedPurgeMs: config.retention.finishedPurgeMs,
      matchHistoryRetentionMs: config.retention.matchHistoryRetentionMs,
      reconnectGraceMs: config.reconnectGraceMs,
    };
    if (config.retention.notes.length > 0) {
      app.log.warn({ notes: config.retention.notes }, 'retention sweep constrained');
    }
    let retentionRunning = false;
    const retentionTimer = setInterval(() => {
      if (retentionRunning) return;
      retentionRunning = true;
      void runRetentionSweep({
        store: services.gameStore,
        locks: ctx.locks,
        dryRun: config.retention.dryRun,
        policy: retentionPolicy,
      })
        .then((result) => app.log.info({ retention: result }, 'retention sweep'))
        .catch((err) => app.log.error({ err }, 'retention sweep failed'))
        .finally(() => { retentionRunning = false; });
    }, config.retention.sweepMs);
    retentionTimer.unref?.();
    state.timers.add(retentionTimer);
  } else if (config.retention.notes.length > 0) {
    app.log.error({ reasons: config.retention.notes }, 'retention sweep disabled');
  }
}

/**
 * Inicialización pesada: conexión Mongo + migraciones, reconcile, resume,
 * carga de mazos publicados y arranque de barridos. Solo debe ejecutarse
 * DESPUÉS de que el puerto esté escuchando (ver buildAppDeferred/start).
 * Al terminar, state.ready y state.decksReady permiten que /ready y las
 * rutas de juego acepten tráfico.
 */
async function warmUp(ctx: StartupContext, services: Omit<BuiltApp, 'app'>): Promise<void> {
  const { app, config, state } = ctx;
  markPhase(state, app.log, 'startup:start');

  const mongo = services.mongo;
  state.mongo = mongo;
  await mongo.connect(); // connect + ping + migraciones de índices, con reintentos
  markPhase(state, app.log, 'mongo:connected');

  // Startup reconciliation: clean up expired/disconnected sessions from previous runs.
  const reconciled = await services.roomService.reconcileOnStartup();
  markPhase(state, app.log, 'reconcile:completed', { count: reconciled.length });

  try {
    await services.ratingsStore.ensureRatingIndexes();
    markPhase(state, app.log, 'ratings:indexes:completed');
  } catch (err) {
    app.log.error({ err }, 'rating indexes could not be ensured');
    markPhase(state, app.log, 'ratings:indexes:failed');
  }

  try {
    await services.analyticsService.ensureIndexes();
    markPhase(state, app.log, 'analytics:indexes:completed');
  } catch (err) {
    app.log.error({ err }, 'analytics indexes could not be ensured');
    markPhase(state, app.log, 'analytics:indexes:failed');
  }

  // Resume in-progress matches after a restart (deadlines re-armed from stored state).
  const resumed = await services.matchService.resumeAll();
  markPhase(state, app.log, 'resume:completed', { count: resumed.length });
  for (const code of resumed) void services.roomHub.broadcastMatch(code);

  // Única fuente del motor: publicadas de MongoDB. Sin fallback a JSON.
  const all = await loadPublishedCards(services.studioService);
  services.matchService.setPublishedCards(all);
  state.decksCount = all.length;
  state.decksReady = all.length > 0;
  markPhase(state, app.log, 'decks:loaded', { count: all.length, decksReady: state.decksReady });
  if (!state.decksReady) {
    // Sin contenido publicado las partidas se rechazan hasta que haya:
    // /ready y las rutas de juego quedan en 503.
    app.log.warn({ count: 0 }, 'startup: no published cards; games will be rejected until publishing');
  }

  startTimers(ctx, services);

  state.ready = true;
  markPhase(state, app.log, 'ready', { decksCount: state.decksCount, decksReady: state.decksReady });
}

async function initializeWithRetries(
  ctx: StartupContext,
  services: Omit<BuiltApp, 'app'>,
  attempts: number,
): Promise<BuiltApp> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await warmUp(ctx, services);
      return { app: ctx.app, ...services };
    } catch (err) {
      lastErr = err;
      ctx.state.error = err instanceof Error ? err.message : String(err);
      ctx.app.log.error({ err, attempt }, 'startup initialization failed');
      if (attempt >= attempts) break;
      await sleep(INIT_RETRY_BACKOFF_MS[attempt - 1] ?? 1_000);
    }
  }
  throw lastErr;
}

/**
 * Comportamiento para tests/tasks que necesitan la app ya inicializada:
 * conecta Mongo, inicializa servicios y rutas, y espera a que /ready sea 200.
 */
export async function buildApp(config: ServerConfig): Promise<BuiltApp> {
  const ctx = createContext(config);
  await registerCore(ctx);
  const mongo = await connectMongo(config.mongodbUri, config.mongodbDb, {
    attempts: config.mongodbConnectAttempts ?? 1,
    serverSelectionTimeoutMS: config.mongodbServerSelectionTimeoutMs ?? 5_000,
    onAttempt: (attempt, err) => {
      ctx.app.log.warn(
        { attempt, errorMessage: err instanceof Error ? err.message : String(err) },
        'mongo connect attempt failed',
      );
    },
  });
  ctx.state.mongo = mongo;
  const services = await createServices(ctx, mongo);
  return initializeWithRetries(ctx, services, 1);
}

export interface DeferredServer {
  app: FastifyInstance;
  /** Debe llamarse después de app.listen(); inicia la inicialización pesada. */
  start: () => Promise<BuiltApp>;
}

/**
 * Arranque de producción: construye servicios y registra rutas sin conectar
 * Mongo (rápido) para que el puerto pueda abrirse enseguida. La
 * inicialización pesada (connect, reconcile, resume, decks) se dispara con
 * start() después de escuchar. /live responde 200 de inmediato; /ready (y
 * las rutas de juego) quedan en 503 hasta que esté listo. Reintenta el init
 * completo un número acotado de veces.
 */
export async function buildAppDeferred(config: ServerConfig): Promise<DeferredServer> {
  const ctx = createContext(config);
  await registerCore(ctx);
  const mongo = await openMongo(config.mongodbUri, config.mongodbDb, {
    attempts: config.mongodbConnectAttempts ?? 4,
    serverSelectionTimeoutMS: config.mongodbServerSelectionTimeoutMs ?? 5_000,
    onAttempt: (attempt, err) => {
      ctx.app.log.warn(
        { attempt, errorMessage: err instanceof Error ? err.message : String(err) },
        'mongo connect attempt failed',
      );
    },
  });
  ctx.state.mongo = mongo;
  const services = await createServices(ctx, mongo);

  let started: Promise<BuiltApp> | null = null;
  const start = (): Promise<BuiltApp> => {
    if (!started) started = initializeWithRetries(ctx, services, config.startupInitAttempts ?? 3);
    return started;
  };

  return { app: ctx.app, start };
}