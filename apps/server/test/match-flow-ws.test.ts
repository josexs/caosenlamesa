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

test('3 clients over WebSocket: create, join, start, submit, vote stay in sync', async () => {
  const config = await makeConfig();
  const built = await buildAppWithDecks(
    config,
    async ({ studioStore, matchService }) => {
      await publishUnits(studioStore, matchService);
    },
  );
  const address = await built.app.listen({ host: '127.0.0.1', port: 0 });
  const wsUrl = address.replace('http', 'ws') + '/ws';
  const sockets: WebSocket[] = [];
  try {
    const connect = () =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        const inbox: any[] = [];
        (ws as any).inbox = inbox;
        ws.addEventListener('message', (ev) => {
          try {
            inbox.push(JSON.parse(String((ev as MessageEvent).data)));
          } catch {
            /* ignore */
          }
        });
        ws.addEventListener('open', () => resolve(ws));
        ws.addEventListener('error', (e) => reject(e));
        sockets.push(ws);
      });
    const send = (ws: WebSocket, msg: unknown) => ws.send(JSON.stringify(msg));
    const waitFor = (
      ws: WebSocket,
      predicate: (m: any) => boolean,
      timeoutMs = 5000,
    ) =>
      new Promise<any>((resolve, reject) => {
        const inbox = (ws as any).inbox as any[];
        const take = () => {
          const idx = inbox.findIndex(predicate);
          if (idx < 0) return null;
          const [found] = inbox.splice(idx, 1);
          return found;
        };
        const sync = take();
        if (sync) return resolve(sync);
        const timer = setTimeout(() => {
          ws.removeEventListener('message', check);
          reject(new Error('timeout waiting for message'));
        }, timeoutMs);
        const check = () => {
          const found = take();
          if (found) {
            clearTimeout(timer);
            ws.removeEventListener('message', check);
            resolve(found);
          }
        };
        ws.addEventListener('message', check);
      });

    const [host, p2, p3] = [await connect(), await connect(), await connect()];
    const req = (n: number) =>
      `req-${n}-${Math.random().toString(36).slice(2)}`;
    send(host, {
      v: '1.0',
      type: 'room.create',
      requestId: req(1),
      payload: { alias: 'Ana', config: { rounds: 2 } },
    });
    const created = await waitFor(host, (m) => m.type === 'room.created');
    const code = created.payload.room.code as string;
    const hostToken = created.payload.session.sessionToken as string;

    for (const [ws, alias, n] of [
      [p2, 'Beto', 2],
      [p3, 'Carla', 3],
    ] as const) {
      send(ws, {
        v: '1.0',
        type: 'room.join',
        requestId: req(n),
        payload: { code, alias },
      });
    }
    const joined2 = await waitFor(p2, (m) => m.type === 'room.joined');
    const joined3 = await waitFor(p3, (m) => m.type === 'room.joined');

    send(host, {
      v: '1.0',
      type: 'match.start',
      requestId: req(4),
      payload: { roomCode: code, sessionToken: hostToken },
    });
    const started = await waitFor(
      host,
      (m) =>
        m.type === 'match.state' && m.payload.match?.status === 'in_progress',
    );
    assert.equal(started.payload.match.round.phase, 'collecting_responses');
    // The unit offers the same 6 answers to every client; legacy match.hand is empty.
    const offered = started.payload.match.round.offeredAnswers as Array<{
      id: string;
    }>;
    assert.equal(offered.length, 6);
    const handMsg = await waitFor(host, (m) => m.type === 'match.hand');
    assert.equal(handMsg.payload.hand.length, 0);

    // Each client submits a different unit answer.
    const clients: Array<{ ws: WebSocket; token: string; n: number }> = [];
    // Tokens come from the room.joined sessions captured above.
    clients.push({ ws: host, token: hostToken, n: 5 });
    clients.push({ ws: p2, token: joined2.payload.session.sessionToken, n: 6 });
    clients.push({ ws: p3, token: joined3.payload.session.sessionToken, n: 7 });
    clients.forEach((c, i) => {
      send(c.ws, {
        v: '1.0',
        type: 'match.submit_answer',
        requestId: req(c.n),
        payload: {
          roomCode: code,
          sessionToken: c.token,
          kind: 'card',
          cardId: offered[i % offered.length]!.id,
        },
      });
    });
    // All submitted -> everyone observes the voting phase with anonymous answers.
    const voting = await waitFor(
      host,
      (m) =>
        m.type === 'match.state' && m.payload.match?.round?.phase === 'voting',
    );
    assert.equal(voting.payload.match.round.revealedAnswers.length, 3);
    for (const ws of [p2, p3]) {
      const v = await waitFor(
        ws,
        (m) =>
          m.type === 'match.state' &&
          m.payload.match?.round?.phase === 'voting',
      );
      assert.equal(v.payload.match.round.revealedAnswers.length, 3);
    }
    // Nobody sees authorship in the public projection.
    assert.ok(!JSON.stringify(voting.payload.match.round).includes('Ana'));
    assert.ok(
      !JSON.stringify(voting.payload.match.round.offeredAnswers).includes(
        'Ana',
      ),
    );

    // Everyone votes for the first answer that is not their own.
    // A self-vote is rejected at once with room.error (no authorship disclosed).
    for (const c of clients) {
      const playerId =
        c.ws === host
          ? created.payload.session.playerId
          : c.ws === p2
            ? joined2.payload.session.playerId
            : joined3.payload.session.playerId;
      let voted = false;
      for (const a of voting.payload.match.round.revealedAnswers) {
        send(c.ws, {
          v: '1.0',
          type: 'match.cast_vote',
          requestId: req(
            c.n + 10 + voting.payload.match.round.revealedAnswers.indexOf(a),
          ),
          payload: {
            roomCode: code,
            sessionToken: c.token,
            anonymousAnswerId: a.anonymousId,
          },
        });
        const outcome = await waitFor(
          c.ws,
          (m) =>
            (m.type === 'match.state' &&
              (
                (m.payload.match?.round?.votedPlayerIds ?? []) as string[]
              ).includes(playerId)) ||
            m.type === 'room.error',
          5000,
        );
        if (outcome.type === 'match.state') {
          voted = true;
          break;
        }
        // room.error -> self-vote rejected; try the next answer.
      }
      assert.ok(voted, 'each client manages to vote');
    }
    const results = await waitFor(
      host,
      (m) =>
        m.type === 'match.state' && m.payload.match?.round?.phase === 'results',
    );
    assert.ok(
      (results.payload.match.round.result.winnerPlayerIds ?? []).length >= 1,
    );
  } finally {
    for (const ws of sockets)
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    await new Promise((r) => setTimeout(r, 50));
    await built.app.close();
  }
});
