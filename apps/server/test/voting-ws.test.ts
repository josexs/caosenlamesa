import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { ServerConfig } from '../src/config.ts';
import { buildAppWithDecks } from './app-with-decks.ts';
import { makeMongoConfig, closeTestMongo, publishUnits } from './mongo-test.ts';

after(async () => {
  await closeTestMongo();
});

// --- Flujo WS completo con 2 jugadores y autovoto ---

function connect(wsUrl: string) {
  const ws = new WebSocket(wsUrl);
  const messages: any[] = [];
  const waiters: Array<(msg: any) => void> = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    messages.push(msg);
    const waiter = waiters.shift();
    if (waiter) waiter(msg);
  });
  const open = new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', (e) => reject(e));
  });
  const nextMessage = (predicate: (m: any) => boolean, timeoutMs = 15000) =>
    new Promise<any>((resolve, reject) => {
      const found = messages.find(predicate);
      if (found) return resolve(found);
      const timer = setTimeout(
        () => reject(new Error('timeout waiting for message')),
        timeoutMs,
      );
      const check = (msg: any) => {
        if (predicate(msg)) {
          clearTimeout(timer);
          resolve(msg);
        } else waiters.push(check);
      };
      waiters.push(check);
    });
  const send = (msg: any) => ws.send(JSON.stringify(msg));
  const last = (type: string) =>
    [...messages].reverse().find((m) => m.type === type);
  return {
    ws,
    messages,
    open,
    nextMessage,
    send,
    last,
    close: () => ws.close(),
  };
}

async function makeConfig(
  overrides: Partial<ServerConfig> = {},
): Promise<ServerConfig> {
  const base = await makeMongoConfig();
  return { ...base, ...overrides };
}

test('WS: partida de 2 con autovoto termina y reparte puntos', async (t) => {
  const config = await makeConfig();
  const built = await buildAppWithDecks(
    config,
    async ({ studioStore, matchService }) => {
      await publishUnits(studioStore, matchService);
    },
  );
  const address = await built.app.listen({ host: '127.0.0.1', port: 0 });
  const wsUrl = address.replace('http', 'ws') + '/ws';
  t.after(async () => {
    await new Promise((r) => setTimeout(r, 50));
    await built.app.close();
  });

  const lastState = (ctx: ReturnType<typeof connect>) =>
    [...ctx.messages].reverse().find((m) => m.type === 'match.state');

  const a = connect(wsUrl);
  await a.open;
  a.send({
    v: '1.0',
    type: 'room.create',
    requestId: 'c1',
    payload: {
      alias: 'Ana',
      config: {
        rounds: 1,
        answerSeconds: 15,
        voteSeconds: 10,
        resultsSeconds: 3,
      },
    },
  });
  const created = await a.nextMessage((m) => m.type === 'room.created');
  const code: string = created.payload.room.code;
  const tokenA: string = created.payload.session.sessionToken;

  const b = connect(wsUrl);
  await b.open;
  b.send({
    v: '1.0',
    type: 'room.join',
    requestId: 'j1',
    payload: { code, alias: 'Beto' },
  });
  const joinedB = await b.nextMessage((m) => m.type === 'room.joined');
  const tokenB: string = joinedB.payload.session.sessionToken;
  const playerB: string = joinedB.payload.session.playerId;
  const playerA: string = created.payload.session.playerId;

  a.send({
    v: '1.0',
    type: 'match.start',
    requestId: 's1',
    payload: { roomCode: code, sessionToken: tokenA },
  });
  await a.nextMessage(
    (m) =>
      m.type === 'match.state' && m.payload?.match?.status === 'in_progress',
  );

  // Ambos envían texto libre (las unidades QA lo permiten).
  const texts = { a: 'respuesta de Ana', b: 'respuesta de Beto' };
  a.send({
    v: '1.0',
    type: 'match.submit_answer',
    requestId: 'qa',
    payload: {
      roomCode: code,
      sessionToken: tokenA,
      kind: 'free_text',
      text: texts.a,
    },
  });
  b.send({
    v: '1.0',
    type: 'match.submit_answer',
    requestId: 'qb',
    payload: {
      roomCode: code,
      sessionToken: tokenB,
      kind: 'free_text',
      text: texts.b,
    },
  });
  await new Promise((r) => setTimeout(r, 1500));
  const voting = lastState(a);
  assert.equal(voting?.payload?.match?.round?.phase, 'voting');

  // Con 2 votantes, cada uno puede votar la primera revelada (sea propia o no).
  const first = voting.payload.match.round.revealedAnswers[0].anonymousId;
  a.send({
    v: '1.0',
    type: 'match.cast_vote',
    requestId: 'v1',
    payload: { roomCode: code, sessionToken: tokenA, anonymousAnswerId: first },
  });
  // Votación todavía abierta (falta B): el payload real no filtra recuentos
  // para ninguno de los dos jugadores; la participación sí se publica.
  await a.nextMessage(
    (m) =>
      m.type === 'match.state' &&
      m.payload?.match?.round?.phase === 'voting' &&
      (m.payload.match.round.votedPlayerIds ?? []).includes(playerA),
  );
  for (const ctx of [a, b]) {
    const during = lastState(ctx);
    assert.deepEqual(during.payload.match.round.voteCountsByAnonymousId, {});
    assert.equal(during.payload.match.round.result, null);
  }
  b.send({
    v: '1.0',
    type: 'match.cast_vote',
    requestId: 'v2',
    payload: { roomCode: code, sessionToken: tokenB, anonymousAnswerId: first },
  });
  const fin = await a
    .nextMessage(
      (m) =>
        m.type === 'match.state' && m.payload?.match?.status === 'finished',
      30000,
    )
    .catch(() => null);
  // Cerrada la votación, el resultado oficial sí incluye los recuentos.
  assert.equal(
    fin?.payload?.match?.round?.result?.votesByAnonymousAnswerId?.[first],
    2,
  );
  assert.ok(fin, 'la partida de 2 termina');
  const total = Object.values(
    fin.payload.match.scoresByPlayerId as Record<string, number>,
  ).reduce((x, y) => x + y, 0);
  assert.ok(total === 3 || total === 6, `puntos coherentes, got ${total}`);

  a.close();
  b.close();
});
