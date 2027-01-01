import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { ServerConfig } from '../src/config.ts';
import { buildAppWithDecks } from './app-with-decks.ts';
import { makeMongoConfig, closeTestMongo, publishUnits } from './mongo-test.ts';
async function makeConfig(
  overrides: Partial<ServerConfig> = {},
): Promise<ServerConfig> {
  const base = await makeMongoConfig();
  return { ...base, ...overrides };
}

after(async () => {
  await closeTestMongo();
});

// ---------------------------------------------------------------- WS real

function connectWs(wsUrl: string) {
  const ws = new WebSocket(wsUrl);
  const messages: unknown[] = [];
  ws.addEventListener('message', (ev) => {
    try {
      messages.push(JSON.parse(String(ev.data)));
    } catch {
      /* ignore */
    }
  });
  const open = new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', (e) => reject(e));
  });
  const next = (
    pred: (m: { type?: string; payload?: unknown }) => boolean,
    timeoutMs = 5000,
  ) =>
    new Promise<{ type?: string; payload?: unknown; requestId?: string }>(
      (resolve, reject) => {
        const start = Date.now();
        const tickFn = (): void => {
          const found = (
            messages as Array<{
              type?: string;
              payload?: unknown;
              requestId?: string;
            }>
          ).find(pred);
          if (found) {
            resolve(found);
            return;
          }
          if (Date.now() - start > timeoutMs) {
            reject(new Error('timeout esperando mensaje'));
            return;
          }
          setTimeout(tickFn, 20);
        };
        tickFn();
      },
    );
  return {
    ws,
    open,
    next,
    send: (msg: unknown) => ws.send(JSON.stringify(msg)),
  };
}

test('WS: rate_question y my_rating de extremo a extremo; valor inválido se rechaza', async (t) => {
  const config = await makeConfig();
  const built = await buildAppWithDecks(
    config,
    async ({ studioStore, matchService }) => {
      await publishUnits(studioStore, matchService, { count: 2 });
    },
  );
  const address = await built.app.listen({ host: '127.0.0.1', port: 0 });
  t.after(async () => {
    await new Promise((r) => setTimeout(r, 50));
    await built.app.close();
  });
  const wsUrl = address.replace('http', 'ws') + '/ws';

  const A = connectWs(wsUrl);
  await A.open;
  A.send({
    v: '1.0',
    type: 'room.create',
    requestId: 'a1',
    payload: { alias: 'Ana', config: { rounds: 1 } },
  });
  const created = await A.next((m) => m.type === 'room.created');
  const code = (created.payload as { room: { code: string } }).room.code;
  const tokenA = (created.payload as { session: { sessionToken: string } })
    .session.sessionToken;

  const B = connectWs(wsUrl);
  await B.open;
  B.send({
    v: '1.0',
    type: 'room.join',
    requestId: 'b1',
    payload: { code, alias: 'Beto' },
  });
  const joinedB = await B.next((m) => m.type === 'room.joined');
  const tokenB = (joinedB.payload as { session: { sessionToken: string } })
    .session.sessionToken;

  A.send({
    v: '1.0',
    type: 'match.start',
    requestId: 'a2',
    payload: { roomCode: code, sessionToken: tokenA },
  });
  let state = await A.next(
    (m) =>
      m.type === 'match.state' &&
      !!(m.payload as { match?: { round?: unknown } } | undefined)?.match
        ?.round,
  );
  for (const [client, token] of [
    [A, tokenA],
    [B, tokenB],
  ] as const) {
    const offered = (
      state.payload as {
        match: { round: { offeredAnswers: Array<{ id: string }> } };
      }
    ).match.round.offeredAnswers;
    client.send({
      v: '1.0',
      type: 'match.submit_answer',
      requestId: `s-${token.slice(0, 4)}`,
      payload: {
        roomCode: code,
        sessionToken: token,
        kind: 'card',
        cardId: offered[0]!.id,
      },
    });
    state = await A.next(
      (m) =>
        m.type === 'match.state' &&
        ((
          m.payload as
            | { match?: { round?: { submittedPlayerIds?: string[] } } }
            | undefined
        )?.match?.round?.submittedPlayerIds?.length ?? 0) > 0,
    );
  }
  const revealed = await A.next((m) => {
    const r = (
      m.payload as
        | { match?: { round?: { revealedAnswers?: unknown[] } | null } }
        | undefined
    )?.match?.round;
    return (
      m.type === 'match.state' && !!r && (r.revealedAnswers?.length ?? 0) > 0
    );
  });
  const qid = (
    revealed.payload as { match: { round: { question: { id: string } } } }
  ).match.round.question.id;

  // Antes del reveal ya pasó; valor inválido de protocolo se rechaza.
  B.send({
    v: '1.0',
    type: 'match.rate_question',
    requestId: 'bad1',
    payload: { roomCode: code, sessionToken: tokenB, value: 'meh' },
  });
  const errBad = await B.next(
    (m) => m.type === 'room.error' || m.type === 'server.error',
  );
  assert.ok(errBad, 'valor fuera de esquema rechazado');

  A.send({
    v: '1.0',
    type: 'match.rate_question',
    requestId: 'r1',
    payload: { roomCode: code, sessionToken: tokenA, value: 'up' },
  });
  const confirmed = await A.next((m) => m.type === 'match.rating_confirmed');
  assert.deepEqual(confirmed.payload, { questionCardId: qid, value: 'up' });

  B.send({
    v: '1.0',
    type: 'match.my_rating',
    requestId: 'm1',
    payload: { roomCode: code, sessionToken: tokenB },
  });
  const mineNone = await B.next((m) => m.type === 'match.my_rating');
  assert.deepEqual(mineNone.payload, { questionCardId: qid, value: null });

  B.send({
    v: '1.0',
    type: 'match.rate_question',
    requestId: 'r2',
    payload: { roomCode: code, sessionToken: tokenB, value: 'down' },
  });
  await B.next((m) => m.type === 'match.rating_confirmed');
  B.send({
    v: '1.0',
    type: 'match.my_rating',
    requestId: 'm2',
    payload: { roomCode: code, sessionToken: tokenB },
  });
  const mineDown = await B.next(
    (m) =>
      m.type === 'match.my_rating' &&
      (m.payload as { value: unknown }).value === 'down',
  );
  assert.deepEqual(mineDown.payload, { questionCardId: qid, value: 'down' });

  A.ws.close();
  B.ws.close();
});
