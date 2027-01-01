import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { ServerConfig } from '../src/config.ts';
import { MatchService } from '../src/services/match-service.js';
import { RoomService } from '../src/services/room-service.js';
import { makeMongoConfig, makeTestDb, closeTestMongo, openTestStores, publishUnits } from './mongo-test.ts';

after(async () => { await closeTestMongo(); });

function seededRng(seed = 11) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

async function setupServices() {
  const { uri, dbName } = await makeTestDb();
  const direct = await openTestStores(uri, dbName);
  const roomService = new RoomService(direct.gameStore, 120_000);
  const matchService = new MatchService(direct.gameStore, [], { rng: seededRng(11) });
  await publishUnits(direct.studioStore, matchService, { count: 4, prefix: 'rc' });
  await publishUnits(direct.studioStore, matchService, { mode: 'chaos', count: 1, prefix: 'rcc' });
  return { ...direct, roomService, matchService };
}

async function cleanup(ctx: Awaited<ReturnType<typeof setupServices>>) {
  ctx.matchService.close();
  await ctx.mongo.close();
}

test('anfitrión actualiza rondas, resultados y modo; persiste', async () => {
  const ctx = await setupServices();
  try {
    const host = await ctx.roomService.createRoom('Ana');
    const joined = await ctx.roomService.joinRoom(host.session.roomCode, 'Beto');
    assert.equal(joined.room.config.rounds, 10);
    const updated = await ctx.roomService.updateConfig(host.session.roomCode, host.session.sessionToken, {
      rounds: 3, resultsSeconds: 12, mode: 'chaos',
    });
    assert.equal(updated.config.rounds, 3);
    assert.equal(updated.config.resultsSeconds, 12);
    assert.equal(updated.config.mode, 'chaos');
    const reread = await ctx.roomService.getRoomStateByCode(host.session.roomCode);
    assert.equal(reread.config.rounds, 3);
  } finally {
    await cleanup(ctx);
  }
});

test('un jugador normal no puede actualizar', async () => {
  const ctx = await setupServices();
  try {
    const host = await ctx.roomService.createRoom('Ana');
    const other = await ctx.roomService.joinRoom(host.session.roomCode, 'Beto');
    await assert.rejects(
      () => ctx.roomService.updateConfig(host.session.roomCode, other.session.sessionToken, { rounds: 2 }),
      /anfitrión/i,
    );
  } finally {
    await cleanup(ctx);
  }
});

test('rechazada durante la partida en curso', async () => {
  const ctx = await setupServices();
  try {
    const host = await ctx.roomService.createRoom('Ana', { rounds: 1, handSize: 3 });
    await ctx.roomService.joinRoom(host.session.roomCode, 'Beto');
    await ctx.matchService.startMatch(host.session.roomCode, host.session.sessionToken);
    await assert.rejects(
      () => ctx.roomService.updateConfig(host.session.roomCode, host.session.sessionToken, { rounds: 2 }),
      /no acepta cambios|esperando/i,
    );
  } finally {
    await cleanup(ctx);
  }
});

test('valores fuera de rango y modo no permitido', async () => {
  const ctx = await setupServices();
  try {
    const host = await ctx.roomService.createRoom('Ana');
    await ctx.roomService.joinRoom(host.session.roomCode, 'Beto');
    await assert.rejects(
      () => ctx.roomService.updateConfig(host.session.roomCode, host.session.sessionToken, { rounds: 99 }),
      /rango/i,
    );
    await assert.rejects(
      () => ctx.roomService.updateConfig(host.session.roomCode, host.session.sessionToken, { mode: 'espacial' as never }),
      /Modo inválido/i,
    );
    const room = await ctx.roomService.getRoomStateByCode(host.session.roomCode);
    assert.equal(room.config.rounds, 10, 'el rechazo no muta nada');
  } finally {
    await cleanup(ctx);
  }
});

test('pasar a adulto exige confirmación 18+', async () => {
  const ctx = await setupServices();
  try {
    const host = await ctx.roomService.createRoom('Ana');
    await ctx.roomService.joinRoom(host.session.roomCode, 'Beto');
    await assert.rejects(
      () => ctx.roomService.updateConfig(host.session.roomCode, host.session.sessionToken, { mode: 'adult' }),
      /18\+/i,
    );
    const ok = await ctx.roomService.updateConfig(host.session.roomCode, host.session.sessionToken, { mode: 'adult', adultHostConfirmed: true });
    assert.equal(ok.config.mode, 'adult');
  } finally {
    await cleanup(ctx);
  }
});

test('peticiones concurrentes: serializadas y coherentes', async () => {
  const ctx = await setupServices();
  try {
    const host = await ctx.roomService.createRoom('Ana');
    await ctx.roomService.joinRoom(host.session.roomCode, 'Beto');
    const [r1, r2] = await Promise.all([
      ctx.roomService.updateConfig(host.session.roomCode, host.session.sessionToken, { rounds: 5 }),
      ctx.roomService.updateConfig(host.session.roomCode, host.session.sessionToken, { handSize: 4 }),
    ]);
    assert.ok(r1 && r2);
    const room = await ctx.roomService.getRoomStateByCode(host.session.roomCode);
    assert.equal(room.config.rounds, 5, 'ninguna escritura parcial se pierde');
    assert.equal(room.config.handSize, 4, 'ninguna escritura parcial se pierde');
  } finally {
    await cleanup(ctx);
  }
});

test('la partida arranca con la última configuración confirmada', async () => {
  const ctx = await setupServices();
  try {
    const host = await ctx.roomService.createRoom('Ana');
    await ctx.roomService.joinRoom(host.session.roomCode, 'Beto');
    await ctx.roomService.updateConfig(host.session.roomCode, host.session.sessionToken, { rounds: 1, handSize: 3 });
    const view = await ctx.matchService.startMatch(host.session.roomCode, host.session.sessionToken);
    assert.equal(view.match?.config.rounds, 1);
    assert.equal(view.match?.currentRoundIndex, 0);
  } finally {
    await cleanup(ctx);
  }
});

test('configuración incompatible con el mazo se rechaza al iniciar', async () => {
  const ctx = await setupServices();
  try {
    const host = await ctx.roomService.createRoom('Ana');
    await ctx.roomService.joinRoom(host.session.roomCode, 'Beto');
    await ctx.roomService.updateConfig(host.session.roomCode, host.session.sessionToken, { rounds: 30, mode: 'chaos' });
    await assert.rejects(
      () => ctx.matchService.startMatch(host.session.roomCode, host.session.sessionToken),
      /insuficientes para 30 rondas/,
    );
  } finally {
    await cleanup(ctx);
  }
});
