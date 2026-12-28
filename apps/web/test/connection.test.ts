import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BackendUnreachableError,
  FAILED_MESSAGE,
  FALLBACK_DECK_INFO,
  MAX_WAIT_MS,
  OFFLINE_ACTION_MESSAGE,
  WAKING_AFTER_MS,
  WAKING_MESSAGE,
  backoffDelayMs,
  bootDiagnosticCode,
  bootFailureMessage,
  createBackendBoot,
  createWarmup,
  decideEntryAction,
  decideGameResume,
  isRecoverableOfflineError,
  phaseForElapsed,
  readDeckCache,
  reconcileBootPhaseOnStatus,
  reconnectResync,
  resolveDeckInfo,
  settlePendingEntry,
  writeDeckCache,
} from '../src/connection.js';

/** Virtual clock: deterministic sleeps without real waiting. */
function virtualTime() {
  let t = 0;
  return {
    now: () => t,
    sleep: (ms: number): Promise<void> => {
      t += ms;
      return Promise.resolve();
    },
    elapsed: () => t,
  };
}

// --- Despertar HTTP del backend antes de abrir el WebSocket ---

test('1. backend disponible desde la primera petición: un sondeo y listo', async () => {
  const vt = virtualTime();
  let probes = 0;
  let connects = 0;
  const boot = createBackendBoot({
    probe: () => {
      probes += 1;
      return Promise.resolve('ok');
    },
    connect: () => {
      connects += 1;
      return Promise.resolve();
    },
    now: vt.now,
    sleep: vt.sleep,
  });

  await boot.boot();

  assert.equal(probes, 1);
  assert.equal(connects, 1);
  assert.equal(boot.ready, true);
});

test('2. backend dormido que tarda en arrancar: reintenta hasta despertar', async () => {
  const vt = virtualTime();
  const phases: Array<'connecting' | 'waking'> = [];
  let probes = 0;
  let connects = 0;
  const boot = createBackendBoot({
    probe: () => {
      probes += 1;
      // Render tarda ~10 s en contestar mientras arranca.
      return vt.elapsed() < 10_000
        ? Promise.reject(new Error('suspended'))
        : Promise.resolve('ok');
    },
    connect: () => {
      connects += 1;
      return Promise.resolve();
    },
    onPhase: (p) => phases.push(p),
    now: vt.now,
    sleep: vt.sleep,
    random: () => 0.5,
    maxWaitMs: 90_000,
  });

  await boot.boot();

  assert.ok(probes >= 2, `probes=${probes}`);
  assert.equal(connects, 1);
  // El aviso discreto aparece tras el umbral, no de inmediato.
  assert.deepEqual(phases, ['waking']);
  assert.ok(vt.elapsed() >= 10_000);
});

test('3. errores transitorios: se reintenta con backoff y termina bien', async () => {
  const vt = virtualTime();
  let probes = 0;
  const boot = createBackendBoot({
    probe: () => {
      probes += 1;
      return probes <= 2 ? Promise.reject(new Error('reset')) : Promise.resolve('ok');
    },
    connect: () => Promise.resolve(),
    now: vt.now,
    sleep: vt.sleep,
    maxWaitMs: 30_000,
  });

  await boot.boot();

  assert.equal(probes, 3);
  assert.equal(boot.ready, true);
});

test('4. timeout agotado: BackendUnreachableError y nunca se abre el WebSocket', async () => {
  const vt = virtualTime();
  let probes = 0;
  let connects = 0;
  const boot = createBackendBoot({
    probe: () => {
      probes += 1;
      return Promise.reject(new Error('down'));
    },
    connect: () => {
      connects += 1;
      return Promise.resolve();
    },
    now: vt.now,
    sleep: vt.sleep,
    maxWaitMs: 5_000,
  });

  await assert.rejects(
    () => boot.boot(),
    (err: unknown) => err instanceof BackendUnreachableError,
  );

  assert.ok(probes > 1 && probes < 20, `probes=${probes}`);
  assert.equal(connects, 0);
  assert.equal(boot.ready, false);
  assert.ok(vt.elapsed() >= 5_000);
});

test('5. sin peticiones duplicadas: llamadas concurrentes comparten una sola secuencia', async () => {
  const vt = virtualTime();
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  let probes = 0;
  let connects = 0;
  const boot = createBackendBoot({
    probe: async () => {
      probes += 1;
      if (probes === 1) await hold;
    },
    connect: () => {
      connects += 1;
      return Promise.resolve();
    },
    now: vt.now,
    sleep: vt.sleep,
  });

  const first = boot.boot();
  const second = boot.boot();
  assert.equal(first, second, 'las llamadas concurrentes comparten la misma promesa');
  release();
  await Promise.all([first, second]);

  assert.equal(probes, 1);
  assert.equal(connects, 1);
});

test('6. el WebSocket no se establece antes de estar disponible el backend', async () => {
  const vt = virtualTime();
  const events: string[] = [];
  let awake = false;
  const boot = createBackendBoot({
    probe: () => {
      events.push('probe');
      if (vt.elapsed() < 6_000) return Promise.reject(new Error('sleeping'));
      awake = true;
      return Promise.resolve('ok');
    },
    connect: () => {
      events.push('connect');
      assert.equal(awake, true, 'el WS no puede abrirse antes de la respuesta HTTP');
      return Promise.resolve();
    },
    now: vt.now,
    sleep: vt.sleep,
    maxWaitMs: 30_000,
  });

  await boot.boot();

  const firstConnect = events.indexOf('connect');
  assert.ok(firstConnect > 0);
  assert.deepEqual(events.slice(firstConnect), ['connect']);
  assert.ok(events.slice(0, firstConnect).every((event) => event === 'probe'));
});

test('7. reintento tras fallo total: la siguiente llamada vuelve a intentarlo', async () => {
  const vt = virtualTime();
  let failing = true;
  const boot = createBackendBoot({
    probe: () =>
      failing ? Promise.reject(new Error('down')) : Promise.resolve('ok'),
    connect: () => Promise.resolve(),
    now: vt.now,
    sleep: vt.sleep,
    maxWaitMs: 2_000,
  });

  await assert.rejects(
    () => boot.boot(),
    (err: unknown) => err instanceof BackendUnreachableError,
  );
  failing = false;
  await boot.boot();

  assert.equal(boot.ready, true);
});

test('8. tras despertar no se repite el sondeo HTTP; el socket se re-asegura', async () => {
  const vt = virtualTime();
  let probes = 0;
  let connects = 0;
  const boot = createBackendBoot({
    probe: () => {
      probes += 1;
      return Promise.resolve('ok');
    },
    connect: () => {
      connects += 1;
      return Promise.resolve();
    },
    now: vt.now,
    sleep: vt.sleep,
  });

  await boot.boot();
  await boot.boot();

  // El backend ya está despierto: no se le vuelve a sondear.
  assert.equal(probes, 1);
  // connect() es single-flight/no-op si el socket ya está OPEN (RoomSocket).
  assert.equal(connects, 2);
});

// --- Entrada en salas: comportamiento habitual intacto ---

test('9. crear sala antes de conectar: bloqueado con mensaje, nada que enviar', () => {
  const d = decideEntryAction(false, false);
  assert.equal(d.ok, false);
  assert.equal(d.silent, false);
  assert.ok(d.ok === false && !d.silent && d.message.length > 0);
  assert.equal(d.ok === false && !d.silent ? d.message : '', OFFLINE_ACTION_MESSAGE);
});

test('10. unirse antes de conectar: bloqueado; conectado y libre: permitido', () => {
  const blocked = decideEntryAction(false, false);
  assert.equal(blocked.ok, false);
  const allowed = decideEntryAction(true, false);
  assert.deepEqual(allowed, { ok: true });
});

test('11. doble clic en caliente: el segundo se ignora en silencio', () => {
  const second = decideEntryAction(true, true);
  assert.equal(second.ok, false);
  assert.equal(second.silent, true);
});

test('12. error offline recuperable: solo se limpia el aviso de conexión', () => {
  assert.equal(isRecoverableOfflineError(OFFLINE_ACTION_MESSAGE), true);
  assert.equal(isRecoverableOfflineError('Error de dominio: sala llena'), false);
  assert.equal(isRecoverableOfflineError('No se pudo contactar con la sala. Comprueba tu conexión e inténtalo de nuevo.'), false);
  assert.equal(isRecoverableOfflineError(null), false);
});

// --- Fases visuales y presupuesto ---

test('13. fase visual: connecting → waking según el tiempo; mensajes claros y honestos', () => {
  assert.equal(phaseForElapsed(0), 'connecting');
  assert.equal(phaseForElapsed(WAKING_AFTER_MS - 1), 'connecting');
  assert.equal(phaseForElapsed(WAKING_AFTER_MS), 'waking');
  assert.equal(phaseForElapsed(60_000), 'waking');
  assert.match(WAKING_MESSAGE, /Preparando la partida/);
  assert.match(WAKING_MESSAGE, /despertar|servidor/i);
  // Sin promesa de segundos exactos: rango honesto.
  assert.doesNotMatch(WAKING_MESSAGE, /\b\d+\s*s\b/i);
  assert.match(WAKING_MESSAGE, /minuto/i);
  assert.match(FAILED_MESSAGE, /reintent/i);
  assert.ok(OFFLINE_ACTION_MESSAGE.length > 0);
});

test('13b. código y mensaje de diagnóstico de boot son explícitos', () => {
  assert.equal(bootDiagnosticCode(1, 0), 'BOOT-1-0s');
  assert.equal(bootDiagnosticCode(3, 90_400), 'BOOT-3-90s');
  const msg = bootFailureMessage('BOOT-2-30s');
  assert.match(msg, /reintentará automáticamente/i);
  assert.match(msg, /BOOT-2-30s/);
});

test('14. presupuesto por defecto: margen amplio para arranque en frío, nunca callejón a los 90 s', () => {
  // Render Free puede tardar 30 s–2 min y a veces más: el presupuesto no se
  // agota a los 90 s (el fallo reportado) pero sigue acotado.
  assert.ok(MAX_WAIT_MS > 120_000, `MAX_WAIT_MS=${MAX_WAIT_MS}`);
  assert.ok(MAX_WAIT_MS <= 600_000, `MAX_WAIT_MS=${MAX_WAIT_MS}`);
});

test('15. reconciliación de boot: un online real promueve a ready; la caída posterior conserva ready', () => {
  assert.equal(reconcileBootPhaseOnStatus('connecting', true), 'ready');
  assert.equal(reconcileBootPhaseOnStatus('waking', true), 'ready');
  assert.equal(reconcileBootPhaseOnStatus('failed', true), 'ready');
  assert.equal(reconcileBootPhaseOnStatus('ready', true), 'ready');
  // Tras estar operativo, una caída no revierte a failed (la UI muestra reconectando).
  assert.equal(reconcileBootPhaseOnStatus('ready', false), 'ready');
  assert.equal(reconcileBootPhaseOnStatus('failed', false), 'failed');
});

test('16. resincronización: solo lecturas idempotentes, nunca acciones', () => {
  // En create se relee el mazo; en partida con sesión, el estado del match.
  assert.deepEqual(reconnectResync('create', true, false), { deckInfo: true, matchState: false });
  assert.deepEqual(reconnectResync('game', true, true), { deckInfo: false, matchState: true });
  // Sin conexión no se pide nada; sin sesión no se pide estado de partida.
  assert.deepEqual(reconnectResync('create', false, false), { deckInfo: false, matchState: false });
  assert.deepEqual(reconnectResync('game', false, true), { deckInfo: false, matchState: false });
  assert.deepEqual(reconnectResync('game', true, false), { deckInfo: false, matchState: false });
  // Home/lobby: ninguna lectura automática.
  assert.deepEqual(reconnectResync('home', true, false), { deckInfo: false, matchState: false });
  assert.deepEqual(reconnectResync('lobby', true, true), { deckInfo: false, matchState: false });
});

test('17. reanudar el juego: admin no conecta ni restaura; home decide transporte', () => {
  // En administración el Studio (HTTP) sigue funcionando sin WebSocket y
  // ninguna restauración puede cambiar la vista.
  assert.equal(decideGameResume({ view: 'admin', socketConnected: false, resuming: false }), 'skip');
  assert.equal(decideGameResume({ view: 'admin', socketConnected: true, resuming: false }), 'skip');
  // Al volver con transporte abierto solo falta re-vincular la sesión.
  assert.equal(decideGameResume({ view: 'home', socketConnected: true, resuming: false }), 'restore');
  // Sin transporte se arranca una conexión...
  assert.equal(decideGameResume({ view: 'home', socketConnected: false, resuming: false }), 'connect');
  // ...pero nunca dos orquestaciones en paralelo.
  assert.equal(decideGameResume({ view: 'home', socketConnected: false, resuming: true }), 'wait');
});

test('18. intención encolada: espera al arranque y se ejecuta una sola vez', () => {
  // Mientras despierta, falla o no hay transporte, la intención se conserva.
  assert.deepEqual(settlePendingEntry('create', 'connecting', false, false), { run: null, next: 'create' });
  assert.deepEqual(settlePendingEntry('create', 'waking', false, false), { run: null, next: 'create' });
  assert.deepEqual(settlePendingEntry('create', 'failed', false, false), { run: null, next: 'create' });
  assert.deepEqual(settlePendingEntry('create', 'ready', false, false), { run: null, next: 'create' });
  // Con otra operación en curso tampoco se dispara.
  assert.deepEqual(settlePendingEntry('create', 'ready', true, true), { run: null, next: 'create' });
  // Lista: se ejecuta exactamente una vez (next queda vacío).
  assert.deepEqual(settlePendingEntry('create', 'ready', true, false), { run: 'create', next: null });
  assert.deepEqual(settlePendingEntry('join', 'ready', true, false), { run: 'join', next: null });
  // Sin intención no se ejecuta nada.
  assert.deepEqual(settlePendingEntry(null, 'ready', true, false), { run: null, next: null });
});

test('17. warm-up se dispara una vez y deduplica entre rutas/llamadas', async () => {
  let calls = 0;
  const warm = createWarmup(async () => { calls += 1; });
  await Promise.all([warm(), warm(), warm()]);
  assert.equal(calls, 1);
  await warm();
  assert.equal(calls, 1);
});

test('18. warm-up no propaga fallos (el boot real reintenta)', async () => {
  let calls = 0;
  const warm = createWarmup(async () => { calls += 1; throw new Error('offline'); });
  await assert.doesNotReject(() => warm());
  await warm(); // deduplicado aunque haya fallado: no martillea
  assert.equal(calls, 1);
});

test('19. backoff exponencial con jitter acotado', () => {
  const a = backoffDelayMs(1, () => 0);   // min jitter
  const b = backoffDelayMs(1, () => 1);   // max jitter
  const c = backoffDelayMs(4, () => 0.5);
  assert.ok(a >= 250 && a <= 1500, `a=${a}`);
  assert.ok(b >= a && b <= 1500, `b=${b}`);
  assert.ok(c > b, `c=${c}`);
});

test('20. mazo de respaldo: usa dato real, si no caché, si no constante segura', () => {
  const mem = (() => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
  })();
  const live = [{ mode: 'familiar', questions: 12, answers: 20 }];
  assert.deepEqual(resolveDeckInfo(live, mem), live);
  assert.deepEqual(resolveDeckInfo([], mem), FALLBACK_DECK_INFO);
  writeDeckCache(mem, live);
  assert.deepEqual(resolveDeckInfo([], mem), live);
  assert.deepEqual(resolveDeckInfo(null, mem), live);
});

test('21. caché de mazo ignora basura y no rompe sin almacenamiento', () => {
  const bad = { getItem: () => '{nope', setItem: () => { throw new Error('no'); } };
  assert.equal(readDeckCache(bad), null);
  assert.doesNotThrow(() => writeDeckCache(bad, FALLBACK_DECK_INFO));
  assert.deepEqual(resolveDeckInfo(null, bad), FALLBACK_DECK_INFO);
});

test('22. boot reintenta hasta éxito tras fallos simulados (sin rendirse a los 90 s)', async () => {
  const vt = virtualTime();
  let probes = 0;
  const boot = createBackendBoot({
    probe: () => {
      probes += 1;
      // Falla durante ~100 s simulados (más que el antiguo límite de 90 s) y luego despierta.
      return vt.elapsed() < 100_000 ? Promise.reject(new Error('suspended')) : Promise.resolve('ok');
    },
    connect: () => Promise.resolve(),
    now: vt.now,
    sleep: vt.sleep,
    random: () => 0.5,
    maxWaitMs: 300_000,
  });
  await boot.boot();
  assert.equal(boot.ready, true);
  assert.ok(vt.elapsed() >= 100_000, `elapsed=${vt.elapsed()}`);
  assert.ok(probes > 3);
});
