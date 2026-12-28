/**
 * Cold-start connection helpers.
 *
 * Render Free suspends the backend after inactivity, so the first visit must
 * wake it over HTTP before any WebSocket handshake. These pure helpers keep
 * that orchestration testable without a DOM:
 *
 * - `createBackendBoot` probes `/ready` with backoff inside a bounded budget,
 *   single-flights concurrent callers, and only opens the WebSocket once the
 *   backend has answered. The HTTP probe is what wakes Render; the WS is never
 *   used as the wake-up signal.
 * - `decideEntryAction` guarantees create/join never fire while offline and
 *   never double-fire on double clicks (room.create is not idempotent).
 */

export type BootPhase = 'connecting' | 'waking' | 'ready' | 'failed';

/** Qué lecturas resincronizar al recuperar transporte (idempotentes). */
export interface ReconnectResync {
  deckInfo: boolean;
  matchState: boolean;
}

/**
 * La resincronización tras reconectar solo relee datos públicos (deck_info en
 * create, match.get_state en partida). Nunca reenvía operaciones no
 * idempotentes (room.create / room.join / match.start / submit / vote).
 */
export function reconnectResync(
  view: string,
  online: boolean,
  hasSession: boolean,
): ReconnectResync {
  return {
    deckInfo: online && view === 'create',
    matchState: online && hasSession && view === 'game',
  };
}

/** Per-attempt WebSocket handshake budget (matches RoomSocket default). */
export const CONNECT_TIMEOUT_MS = 8_000;
/** HTTP /ready probe budget: long enough for a waking backend, bounded. */
export const HEALTH_TIMEOUT_MS = 60_000;
/** After this long without a connection, tell the user the backend is waking. */
export const WAKING_AFTER_MS = 6_000;
/**
 * Límite amplio de la secuencia de sondeo. Render Free suele tardar entre
 * medio minuto y un par de minutos en despertar (a veces más bajo carga): el
 * presupuesto cubre ese margen con holgura y nunca deja al visitante en un
 * callejón sin salida a los 90 s; si se agota, la capa de UI sigue
 * reintentando automáticamente.
 */
export const MAX_WAIT_MS = 300_000;

export const WAKING_MESSAGE =
  'Preparando la partida… El servidor se está despertando; la primera carga puede tardar entre medio minuto y un par de minutos, a veces más.';
export const OFFLINE_ACTION_MESSAGE =
  'Aún estamos conectando con el servidor. Espera a que desaparezca este aviso e inténtalo de nuevo.';
export const FAILED_MESSAGE =
  'No se pudo contactar con el servidor tras varios intentos. Seguimos reintentando automáticamente. Comprueba tu conexión si tarda demasiado.';

export function bootFailureMessage(code: string): string {
  return `No se pudo contactar con el servidor. Se reintentará automáticamente. Si sigue fallando, comprueba tu conexión. (Código: ${code})`;
}

export function bootDiagnosticCode(attempt: number, elapsedMs: number): string {
  const secs = Math.max(0, Math.round(elapsedMs / 1000));
  return `BOOT-${attempt}-${secs}s`;
}

/** Error de UI que solo significa "no había transporte al pulsar una acción".
 * Se limpia automáticamente al recuperar conexión; nunca se aplica a errores
 * de dominio ni a fallos de una operación ya enviada. */
export function isRecoverableOfflineError(message: string | null | undefined): boolean {
  return message === OFFLINE_ACTION_MESSAGE;
}

/** Promueve el boot a ready cuando el socket confirma conexión; conserva
 * 'ready' ante desconexiones posteriores (el banner de reconexión lo lleva
 * `connected`). */
export function reconcileBootPhaseOnStatus(
  current: BootPhase,
  online: boolean,
): BootPhase {
  if (online) return current === 'ready' ? 'ready' : 'ready';
  return current;
}

export class BackendUnreachableError extends Error {
  constructor() {
    super('backend unreachable after retries');
    this.name = 'BackendUnreachableError';
  }
}

/** 'connecting' until WAKING_AFTER_MS elapse, then 'waking'. */
export function phaseForElapsed(elapsedMs: number): 'connecting' | 'waking' {
  return elapsedMs >= WAKING_AFTER_MS ? 'waking' : 'connecting';
}

export type EntryDecision =
  | { ok: true }
  | { ok: false; silent: false; message: string }
  | { ok: false; silent: true };

/**
 * Single gate for create/join clicks.
 * - offline → visible message, nothing is sent (send() would drop it silently);
 * - busy (a request is already in flight) → silent ignore, no double room.
 */
export function decideEntryAction(connected: boolean, busy: boolean): EntryDecision {
  if (!connected) return { ok: false, silent: false, message: OFFLINE_ACTION_MESSAGE };
  if (busy) return { ok: false, silent: true };
  return { ok: true };
}

export type PendingEntryKind = 'create' | 'join';

export interface PendingEntrySettlement {
  /** Acción que debe ejecutarse ahora, o null si debe seguir esperando. */
  run: PendingEntryKind | null;
  /** Intención que queda pendiente tras esta evaluación. */
  next: PendingEntryKind | null;
}

/**
 * Resuelve una intención de entrada encolada mientras el backend despertaba:
 * se ejecuta una sola vez, cuando el transporte está listo y no hay otra
 * operación en curso. Nunca reintenta una acción ya enviada.
 */
export function settlePendingEntry(
  pending: PendingEntryKind | null,
  phase: BootPhase,
  connected: boolean,
  busy: boolean,
): PendingEntrySettlement {
  if (!pending || phase !== 'ready' || !connected || busy) {
    return { run: null, next: pending };
  }
  return { run: pending, next: null };
}

export type GameResumeAction = 'skip' | 'wait' | 'restore' | 'connect';

/**
 * Decide qué debe hacer el juego al reanudar tras volver del Content Studio
 * (o en la entrada normal).
 *
 * - `skip`: se sigue en administración. El Studio es HTTP-only, así que no se
 *   abre WebSocket ni se restaura sesión que pueda cambiar la vista.
 * - `wait`: ya hay una orquestación de arranque en curso; no duplicarla.
 * - `restore`: el transporte ya está abierto; solo falta re-vincular sesión.
 * - `connect`: no hay transporte; hay que ejecutar ensureSocket().
 *
 * Nunca decide reenviar acciones no idempotentes: solo transporte/restauración.
 */
export function decideGameResume(opts: {
  view: string;
  socketConnected: boolean;
  resuming: boolean;
}): GameResumeAction {
  if (opts.view === 'admin') return 'skip';
  if (opts.socketConnected) return 'restore';
  if (opts.resuming) return 'wait';
  return 'connect';
}

export interface BackendBootDeps {
  /**
   * HTTP health probe (wakes Render). Receives the remaining budget in ms and
   * must bound itself to it, so the overall wait never exceeds `maxWaitMs`.
   */
  probe: (remainingMs: number) => Promise<unknown>;
  /** WebSocket handshake. Never called before a probe has succeeded. */
  connect: () => Promise<void>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Inyectable para tests; por defecto Math.random. */
  random?: () => number;
  onPhase?: (phase: 'connecting' | 'waking') => void;
  maxWaitMs?: number;
}

export interface BackendBoot {
  /**
   * Single-flight: concurrent callers share one probe chain. Retryable after
   * a failure. Once the backend is awake, later calls skip the HTTP probe and
   * only re-ensure the WebSocket (itself single-flight / a no-op if OPEN).
   */
  boot(): Promise<void>;
  /** True once `/ready` has answered (the backend is awake and initialized). */
  readonly ready: boolean;
}

const BACKOFF_MS = [1000, 2000, 4000, 8000, 12000];

/** Backoff exponencial con jitter (±25%) para no martillear al despertar. */
export function backoffDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = BACKOFF_MS[Math.min(Math.max(0, attempt - 1), BACKOFF_MS.length - 1)] ?? 12000;
  const jitter = 0.75 + random() * 0.5; // 0.75..1.25
  return Math.max(250, Math.round(base * jitter));
}

/**
 * Warm-up de deduplicación por sesión: dispara el sondeo como mucho una vez.
 * Los fallos se silencian (el boot real reintenta); nunca bloquea la UI.
 */
export function createWarmup(probe: () => Promise<unknown>): () => Promise<void> {
  let done: Promise<void> | null = null;
  return () => {
    if (!done) {
      done = Promise.resolve()
        .then(() => probe())
        .then(() => undefined)
        .catch(() => undefined);
    }
    return done;
  };
}

export interface DeckInfoEntry { mode: string; questions: number; answers: number; }

/** Respaldo conservador: el servidor revalida al arrancar. Permite crear sala sin esperar al mazo real. */
export const FALLBACK_DECK_INFO: DeckInfoEntry[] = [
  { mode: 'familiar', questions: 30, answers: 30 },
  { mode: 'adult', questions: 30, answers: 30 },
  { mode: 'chaos', questions: 30, answers: 30 },
];

const DECK_CACHE_KEY = 'party.deckInfo.v1';

function isDeckInfoEntry(v: unknown): v is DeckInfoEntry {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return typeof r.mode === 'string' && typeof r.questions === 'number' && typeof r.answers === 'number';
}

export function readDeckCache(storage: Pick<Storage, 'getItem'>): DeckInfoEntry[] | null {
  try {
    const raw = storage.getItem(DECK_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const decks = parsed.filter(isDeckInfoEntry);
    return decks.length > 0 ? decks : null;
  } catch {
    return null;
  }
}

export function writeDeckCache(storage: Pick<Storage, 'setItem'>, decks: DeckInfoEntry[]): void {
  try {
    const safe = decks.filter(isDeckInfoEntry);
    if (safe.length > 0) storage.setItem(DECK_CACHE_KEY, JSON.stringify(safe));
  } catch {
    // almacenamiento no disponible
  }
}

/** Mazo efectivo: dato real > caché local > respaldo conservador. */
export function resolveDeckInfo(
  live: DeckInfoEntry[] | null | undefined,
  storage: Pick<Storage, 'getItem'>,
): DeckInfoEntry[] {
  if (Array.isArray(live) && live.length > 0) return live;
  return readDeckCache(storage) ?? FALLBACK_DECK_INFO;
}

/**
 * Wake the backend over HTTP with bounded backoff, then open the WebSocket.
 * Throws BackendUnreachableError when the budget is exhausted. No keepalive
 * and no polling once ready: the backend is not kept awake artificially.
 */
export function createBackendBoot(deps: BackendBootDeps): BackendBoot {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = deps.random ?? Math.random;
  const maxWaitMs = deps.maxWaitMs ?? MAX_WAIT_MS;
  let inFlight: Promise<void> | null = null;
  let ready = false;

  async function waitUntilAwake(): Promise<void> {
    const start = now();
    let attempt = 0;
    let wakingNotified = false;
    for (;;) {
      const remaining = maxWaitMs - (now() - start);
      if (remaining <= 0) throw new BackendUnreachableError();
      attempt += 1;
      try {
        await deps.probe(remaining);
        return;
      } catch {
        // Backend still suspended (or a transient network error): retry.
      }
      const elapsed = now() - start;
      if (elapsed >= maxWaitMs) throw new BackendUnreachableError();
      if (!wakingNotified && elapsed >= WAKING_AFTER_MS) {
        wakingNotified = true;
        deps.onPhase?.('waking');
      }
      const left = maxWaitMs - elapsed;
      if (left <= 0) throw new BackendUnreachableError();
      const step = backoffDelayMs(attempt, random);
      await sleep(Math.min(step, left));
    }
  }

  async function run(): Promise<void> {
    if (!ready) {
      await waitUntilAwake();
      // The backend answered HTTP: only now may the WebSocket be opened.
      ready = true;
    }
    await deps.connect();
  }

  return {
    boot() {
      if (inFlight) return inFlight;
      inFlight = run().finally(() => { inFlight = null; });
      return inFlight;
    },
    get ready() { return ready; },
  };
}
