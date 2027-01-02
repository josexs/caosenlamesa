import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { MatchService } from '../src/services/match-service.js';
import { RoomService } from '../src/services/room-service.js';
import { closeTestMongo, makeTestDb, openTestStores, publishUnits } from './mongo-test.ts';

after(async () => { await closeTestMongo(); });

function seededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

async function setup() {
  const { uri, dbName } = await makeTestDb();
  const direct = await openTestStores(uri, dbName);
  const roomService = new RoomService(direct.gameStore, 120_000);
  const matchService = new MatchService(direct.gameStore, [], { rng: seededRng(9) });
  return { ...direct, roomService, matchService };
}

async function cleanup(ctx: Awaited<ReturnType<typeof setup>>) {
  ctx.matchService.close();
  await ctx.mongo.close();
}

test('match: plantilla {jugador} se sustituye en servidor y no repite protagonista con alternativas', async () => {
  const ctx = await setup();
  try {
    const ts = new Date().toISOString();
    for (let i = 0; i < 2; i++) {
      const qid = `tpl-q${i + 1}`;
      await ctx.studioStore.insertCard({
        _id: qid,
        kind: 'question',
        mode: 'familiar',
        responseFormat: null,
        text: `¿Qué haría {jugador} en la ronda ${i + 1}?`,
        category: 'test',
        status: 'published',
        source: 'manual',
        effect: null,
        contentRating: 'familiar',
        tags: ['test'],
        allowFreeText: true,
        answers: Array.from({ length: 5 }, (_, j) => ({
          id: `${qid}-a${j + 1}`,
          text: `Respuesta ${j + 1}`,
          category: 'test',
          createdAt: ts,
          updatedAt: ts,
        })),
        createdAt: ts,
        updatedAt: ts,
      } as any);
    }

    // Recarga mazos desde lo publicado en store.
    await publishUnits(ctx.studioStore, ctx.matchService, { count: 0 });

    const host = await ctx.roomService.createRoom('Ana', { rounds: 2 });
    await ctx.roomService.joinRoom(host.session.roomCode, 'Beto');
    await ctx.roomService.joinRoom(host.session.roomCode, 'Carla');

    const started = await ctx.matchService.startMatch(host.session.roomCode, host.session.sessionToken);
    const q1 = started.match!.round!.question.text;
    assert.match(q1, /^¿Qué haría (Ana|Beto|Carla) en la ronda \d\?$/);
    assert.doesNotMatch(q1, /\{jugador\}/);

    const matchDoc = await ctx.gameStore.findMatch(started.roomId);
    assert.ok(matchDoc);
    const q2 = matchDoc!.state.questionQueue?.[0]?.text ?? '';
    assert.match(q2, /^¿Qué haría (Ana|Beto|Carla) en la ronda \d\?$/);
    assert.doesNotMatch(q2, /\{jugador\}/);

    const n1 = q1.match(/haría (.+) en/)?.[1];
    const n2 = q2.match(/haría (.+) en/)?.[1];
    assert.ok(n1 && n2);
    assert.notEqual(n1, n2, 'no debe repetir protagonista si hay alternativas');

    // Proyección pública también entrega texto renderizado.
    const pub = await ctx.matchService.getPublicMatch(started.roomId);
    assert.equal(pub!.round!.question.text, q1);
  } finally {
    await cleanup(ctx);
  }
});
