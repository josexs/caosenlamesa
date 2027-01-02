import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { RoomService } from '../src/services/room-service.js';
import { MatchService } from '../src/services/match-service.js';
import { MongoRatingsStore } from '../src/db/store.js';
import { makeTestDb, closeTestMongo, openTestStores, publishUnits } from './mongo-test.ts';

after(async () => { await closeTestMongo(); });

function seededRng(seed = 7) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

async function setup(seed = 7) {
  const { uri, dbName } = await makeTestDb();
  const direct = await openTestStores(uri, dbName);
  const ratingsStore = new MongoRatingsStore(direct.mongo.db);
  const roomService = new RoomService(direct.gameStore, 120_000);
  const matchService = new MatchService(direct.gameStore, [], { rng: seededRng(seed), ratingsStore });
  return { roomService, matchService, studioStore: direct.studioStore, gameStore: direct.gameStore, ratingsStore, mongo: direct.mongo };
}

async function cleanup(ctx: Awaited<ReturnType<typeof setup>>) {
  ctx.matchService.close();
  await ctx.mongo.close();
}

async function playFullMatch(ctx: Awaited<ReturnType<typeof setup>>, code: string, sessions: Array<{ sessionToken: string; playerId: string }>) {
  const { matchService } = ctx;
  const seenQuestions: string[] = [];
  let guard = 0;
  for (;;) {
    if (++guard > 200) throw new Error('match did not finish (safety guard)');
    const probe = await matchService.forPlayer(code, sessions[0]!.sessionToken, true);
    if (probe.match?.status === 'finished') return { probe, seenQuestions };
    const round = probe.match?.round;
    if (!round) throw new Error('no active round while match in progress');
    if (!seenQuestions.includes(round.question.id)) seenQuestions.push(round.question.id);
    if (round.phase === 'collecting_responses') {
      let submitIdx = 0;
      for (const s of sessions) {
        const view = await matchService.forPlayer(code, s.sessionToken, true);
        if (view.match?.round?.phase !== 'collecting_responses') break;
        if ((view.match.round.submittedPlayerIds as string[]).includes(s.playerId)) continue;
        const offered = view.match.round.offeredAnswers;
        await matchService.submitAnswer(code, s.sessionToken, { kind: 'card', cardId: offered[submitIdx++ % offered.length]!.id });
      }
    } else if (round.phase === 'voting') {
      for (const s of sessions) {
        const view = await matchService.forPlayer(code, s.sessionToken, true);
        if (view.match?.round?.phase !== 'voting') break;
        if ((view.match.round.votedPlayerIds as string[]).includes(s.playerId)) continue;
        for (const a of view.match.round.revealedAnswers) {
          try {
            await matchService.castVote(code, s.sessionToken, a.anonymousId);
            break;
          } catch { /* own answer: try the next one */ }
        }
      }
    } else {
      await matchService.tick(code, Date.now() + 3_600_000);
    }
  }
}

async function createRoomWithPlayers(ctx: Awaited<ReturnType<typeof setup>>, names: string[], config: Record<string, unknown>) {
  const host = await ctx.roomService.createRoom(names[0]!, config);
  const sessions = [host.session];
  for (const name of names.slice(1)) {
    sessions.push((await ctx.roomService.joinRoom(host.session.roomCode, name)).session);
  }
  return { code: host.session.roomCode, sessions };
}

test('rematch evita preguntas recientes de la misma sala/modo cuando hay alternativas', async () => {
  const ctx = await setup(11);
  try {
    const ids = await publishUnits(ctx.studioStore, ctx.matchService, { count: 4, prefix: 'recent' });
    const { code, sessions } = await createRoomWithPlayers(ctx, ['Ana', 'Beto', 'Carla'], { rounds: 2 });

    await ctx.matchService.startMatch(code, sessions[0]!.sessionToken);
    const first = await playFullMatch(ctx, code, sessions);
    assert.equal(first.seenQuestions.length, 2);

    await ctx.matchService.rematch(code, sessions[0]!.sessionToken);
    const second = await playFullMatch(ctx, code, sessions);
    assert.equal(second.seenQuestions.length, 2);

    // Con 4 unidades totales y 2 por partida, la revancha debe usar las 2 no recientes.
    assert.deepEqual([...second.seenQuestions].sort(), [...ids.filter((id) => !first.seenQuestions.includes(id))].sort());
    // Y nunca repetir dentro de la misma partida.
    assert.equal(new Set(second.seenQuestions).size, 2);
  } finally {
    await cleanup(ctx);
  }
});

test('con mazo corto permite repetir recientes entre partidas pero nunca dentro de la misma', async () => {
  const ctx = await setup(23);
  try {
    const ids = await publishUnits(ctx.studioStore, ctx.matchService, { count: 3, prefix: 'short' });
    const { code, sessions } = await createRoomWithPlayers(ctx, ['Ana', 'Beto', 'Carla'], { rounds: 2 });

    await ctx.matchService.startMatch(code, sessions[0]!.sessionToken);
    const first = await playFullMatch(ctx, code, sessions);
    assert.equal(new Set(first.seenQuestions).size, 2);

    await ctx.matchService.rematch(code, sessions[0]!.sessionToken);
    const second = await playFullMatch(ctx, code, sessions);
    assert.equal(second.seenQuestions.length, 2);
    // No repetición intra-partida aunque haya fallback por mazo corto.
    assert.equal(new Set(second.seenQuestions).size, 2);
    for (const qid of second.seenQuestions) assert.ok(ids.includes(qid));

    // Una tercera revancha sigue funcionando (fallback estable).
    await ctx.matchService.rematch(code, sessions[0]!.sessionToken);
    const third = await playFullMatch(ctx, code, sessions);
    assert.equal(new Set(third.seenQuestions).size, 2);
  } finally {
    await cleanup(ctx);
  }
});

test('pondera mejor valoradas sin sesgar demasiado (las peores siguen saliendo)', async () => {
  const ctx = await setup(99);
  try {
    const ids = await publishUnits(ctx.studioStore, ctx.matchService, { count: 2, prefix: 'rated' });
    const good = ids[0]!;
    const bad = ids[1]!;

    // Señal fuerte pero no absoluta: good muy valorada, bad muy mal valorada.
    for (let i = 0; i < 5; i++) {
      await ctx.ratingsStore.applyStatsDelta(good, 1, 0, new Date().toISOString());
      await ctx.ratingsStore.applyStatsDelta(bad, 0, 1, new Date().toISOString());
    }

    const counts = new Map<string, number>([[good, 0], [bad, 0]]);
    const runs = 40;
    for (let i = 0; i < runs; i++) {
      const host = await ctx.roomService.createRoom(`Ana${i}`, { rounds: 1 });
      const s2 = (await ctx.roomService.joinRoom(host.session.roomCode, `Beto${i}`)).session;
      const sessions = [host.session, s2];
      await ctx.matchService.startMatch(host.session.roomCode, host.session.sessionToken);
      const view = await ctx.matchService.forPlayer(host.session.roomCode, host.session.sessionToken, true);
      const qid = view.match!.round!.question.id;
      counts.set(qid, (counts.get(qid) ?? 0) + 1);
      await playFullMatch(ctx, host.session.roomCode, sessions);
    }

    const goodCount = counts.get(good) ?? 0;
    const badCount = counts.get(bad) ?? 0;
    assert.equal(goodCount + badCount, runs);
    // Sesgo suave: la buena debe salir más, pero la mala no debe quedar excluida.
    assert.ok(goodCount > badCount, `esperaba que la mejor valorada saliera más: good=${goodCount} bad=${badCount}`);
    assert.ok(badCount >= 6, `sesgo excesivo: la peor casi nunca sale (good=${goodCount} bad=${badCount})`);
    assert.ok(goodCount <= 34, `sesgo excesivo: la mejor casi siempre sale (good=${goodCount} bad=${badCount})`);
  } finally {
    await cleanup(ctx);
  }
});
