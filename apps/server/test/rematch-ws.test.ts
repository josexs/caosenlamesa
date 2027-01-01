import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { ServerConfig } from '../src/config.ts';
import { buildAppWithDecks } from './app-with-decks.ts';
import { makeMongoConfig, closeTestMongo, publishUnits } from './mongo-test.ts';

after(async () => {
  await closeTestMongo();
});

// --- Flujo WS de cliente ---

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
  return { ws, messages, open, nextMessage, send, close: () => ws.close() };
}

async function makeConfig(
  overrides: Partial<ServerConfig> = {},
): Promise<ServerConfig> {
  const base = await makeMongoConfig();
  return { ...base, ...overrides };
}

test('flujo WS: terminar, revancha del anfitrión y estado sincronizado', async (t) => {
  const config = await makeConfig();
  const built = await buildAppWithDecks(
    config,
    async ({ studioStore, matchService }) => {
      await publishUnits(studioStore, matchService, {
        count: 2,
        prefix: 'remws',
      });
    },
  );
  const address = await built.app.listen({ host: '127.0.0.1', port: 0 });
  const wsUrl = address.replace('http', 'ws') + '/ws';
  t.after(async () => {
    await new Promise((r) => setTimeout(r, 50));
    await built.app.close();
  });

  const lastMatchState = (ctx: ReturnType<typeof connect>) =>
    [...ctx.messages].reverse().find((m) => m.type === 'match.state');
  const lastHand = (ctx: ReturnType<typeof connect>) =>
    [...ctx.messages].reverse().find((m) => m.type === 'match.hand');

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
        handSize: 3,
        answerSeconds: 15,
        voteSeconds: 10,
        resultsSeconds: 3,
      },
    },
  });
  const created = await a.nextMessage((m) => m.type === 'room.created');
  const code: string = created.payload.room.code;
  const tokenA: string = created.payload.session.sessionToken;

  const socks: Array<{
    ctx: ReturnType<typeof connect>;
    token: string;
    playerId: string;
  }> = [{ ctx: a, token: tokenA, playerId: created.payload.session.playerId }];
  for (const [alias, rid] of [
    ['Beto', 'j1'],
    ['Carla', 'j2'],
  ] as const) {
    const c = connect(wsUrl);
    await c.open;
    c.send({
      v: '1.0',
      type: 'room.join',
      requestId: rid,
      payload: { code, alias },
    });
    const joined = await c.nextMessage((m) => m.type === 'room.joined');
    socks.push({
      ctx: c,
      token: joined.payload.session.sessionToken,
      playerId: joined.payload.session.playerId,
    });
  }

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

  for (const s of socks) {
    s.ctx.send({
      v: '1.0',
      type: 'match.get_state',
      requestId: 'g',
      payload: { roomCode: code, sessionToken: s.token },
    });
  }
  await new Promise((r) => setTimeout(r, 800));
  for (const [i, s] of socks.entries()) {
    const mst = lastMatchState(s.ctx);
    const offered = mst?.payload?.match?.round?.offeredAnswers ?? [];
    s.ctx.send({
      v: '1.0',
      type: 'match.submit_answer',
      requestId: 'a',
      payload: {
        roomCode: code,
        sessionToken: s.token,
        kind: 'card',
        cardId: offered[i % Math.max(offered.length, 1)]?.id,
      },
    });
  }
  await new Promise((r) => setTimeout(r, 1500));
  const voting = lastMatchState(a);
  assert.equal(voting?.payload?.match?.round?.phase, 'voting');
  for (const s of socks) {
    for (const ans of voting!.payload.match.round.revealedAnswers) {
      s.ctx.send({
        v: '1.0',
        type: 'match.cast_vote',
        requestId: 'v',
        payload: {
          roomCode: code,
          sessionToken: s.token,
          anonymousAnswerId: ans.anonymousId,
        },
      });
      await new Promise((r) => setTimeout(r, 400));
      const cur = lastMatchState(s.ctx);
      if (
        (cur?.payload?.match?.round?.votedPlayerIds ?? []).includes(s.playerId)
      )
        break;
    }
  }
  const finished = await a.nextMessage(
    (m) => m.type === 'match.state' && m.payload?.match?.status === 'finished',
    30000,
  );
  const oldId: string = finished.payload.match.id;
  const summary = finished.payload.match.summary;
  assert.ok(summary, 'el broadcast final incluye el resumen');
  for (const s of socks) {
    const fin = await s.ctx.nextMessage(
      (m) =>
        m.type === 'match.state' && m.payload?.match?.status === 'finished',
      5000,
    );
    assert.deepEqual(
      fin.payload.match.summary,
      summary,
      'mismo resumen para todos',
    );
  }

  // No anfitrión: rechazo comprensible.
  const bSock = socks[1]!;
  bSock.ctx.send({
    v: '1.0',
    type: 'match.rematch',
    requestId: 'rx',
    payload: { roomCode: code, sessionToken: bSock.token },
  });
  const refused = await bSock.ctx.nextMessage(
    (m) => m.type === 'room.error' && m.requestId === 'rx',
  );
  assert.match(
    refused.payload.code,
    /UNAUTHORIZED|ROOM_NOT_AVAILABLE|INVALID_COMMAND/,
  );

  // Anfitrión: revancha con id nuevo y estado limpio.
  a.send({
    v: '1.0',
    type: 'match.rematch',
    requestId: 'r1',
    payload: { roomCode: code, sessionToken: tokenA },
  });
  const restarted = await a.nextMessage(
    (m) =>
      m.type === 'match.state' &&
      m.payload?.match?.status === 'in_progress' &&
      m.payload?.match?.id !== oldId,
    15000,
  );
  assert.notEqual(restarted.payload.match.id, oldId);
  assert.equal(restarted.payload.match.currentRoundIndex, 0);
  assert.deepEqual(
    Object.values(restarted.payload.match.scoresByPlayerId),
    [0, 0, 0],
  );

  for (const s of socks) s.ctx.close();
});
