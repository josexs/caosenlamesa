import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { ServerConfig } from '../src/config.ts';
import { buildAppWithDecks } from './app-with-decks.ts';
import { makeMongoConfig, closeTestMongo, publishUnits } from './mongo-test.ts';

async function makeConfig(overrides: Partial<ServerConfig> = {}): Promise<ServerConfig> {
  const base = await makeMongoConfig();
  return { ...base, ...overrides };
}

after(async () => {
  await closeTestMongo();
});

test('tv.watch recibe estado público de sala y sigue broadcasts sin sesión de jugador', async () => {
  const config = await makeConfig();
  const built = await buildAppWithDecks(config, async ({ studioStore, matchService }) => {
    await publishUnits(studioStore, matchService);
  });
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
          try { inbox.push(JSON.parse(String((ev as MessageEvent).data))); } catch { /* ignore */ }
        });
        ws.addEventListener('open', () => resolve(ws));
        ws.addEventListener('error', (e) => reject(e));
        sockets.push(ws);
      });
    const send = (ws: WebSocket, msg: unknown) => ws.send(JSON.stringify(msg));
    const waitFor = (ws: WebSocket, predicate: (m: any) => boolean, timeoutMs = 5000) =>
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
        const started = Date.now();
        const interval = setInterval(() => {
          const found = take();
          if (found) { clearInterval(interval); resolve(found); return; }
          if (Date.now() - started > timeoutMs) { clearInterval(interval); reject(new Error('timeout waiting for message')); }
        }, 20);
      });

    const host = await connect();
    const tv = await connect();

    send(host, {
      v: '1.0', type: 'room.create', requestId: 'c1',
      payload: { alias: 'Host', config: { maxPlayers: 4, rounds: 1, handSize: 3, answerSeconds: 60, voteSeconds: 30, resultsSeconds: 15, mode: 'familiar', adultHostConfirmed: false } },
    });
    const created = await waitFor(host, (m) => m.type === 'room.created' && m.requestId === 'c1');
    const roomCode = created.payload.room.code as string;
    const session = created.payload.session as { sessionToken: string; roomCode: string; playerId: string };

    send(tv, { v: '1.0', type: 'tv.watch', requestId: 'tv1', payload: { code: roomCode } });
    const tvRoom = await waitFor(tv, (m) => m.type === 'room.state' && m.requestId === 'tv1');
    assert.equal(tvRoom.payload.room.code, roomCode);
    const tvMatch = await waitFor(tv, (m) => m.type === 'match.state');
    assert.equal(tvMatch.payload.match, null);

    const p2 = await connect();
    send(p2, { v: '1.0', type: 'room.join', requestId: 'j1', payload: { code: roomCode, alias: 'Ana' } });
    await waitFor(p2, (m) => m.type === 'room.joined' && m.requestId === 'j1');
    const afterJoin = await waitFor(tv, (m) => m.type === 'room.state' && m.payload?.room?.players?.length === 2);
    assert.equal(afterJoin.payload.room.players.length, 2);

    send(host, { v: '1.0', type: 'match.start', requestId: 's1', payload: { roomCode: session.roomCode, sessionToken: session.sessionToken } });
    await waitFor(host, (m) => m.type === 'room.state' && m.requestId === 's1');
    const tvMatchStarted = await waitFor(tv, (m) => m.type === 'match.state' && m.payload?.match?.status === 'in_progress');
    assert.equal(tvMatchStarted.payload.match.status, 'in_progress');
    assert.ok(tvMatchStarted.payload.match.round.question.text.length > 0);
    const tvInbox = (tv as any).inbox as any[];
    assert.equal(tvInbox.some((m) => m.type === 'match.hand'), false);
  } finally {
    for (const ws of sockets) { try { ws.close(); } catch { /* ignore */ } }
    await built.app.close();
  }
});

test('tv.watch con código inexistente devuelve ROOM_NOT_FOUND', async () => {
  const config = await makeConfig();
  const built = await buildAppWithDecks(config, async ({ studioStore, matchService }) => {
    await publishUnits(studioStore, matchService);
  });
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
          try { inbox.push(JSON.parse(String((ev as MessageEvent).data))); } catch { /* ignore */ }
        });
        ws.addEventListener('open', () => resolve(ws));
        ws.addEventListener('error', (e) => reject(e));
        sockets.push(ws);
      });
    const send = (ws: WebSocket, msg: unknown) => ws.send(JSON.stringify(msg));
    const waitFor = (ws: WebSocket, predicate: (m: any) => boolean, timeoutMs = 5000) =>
      new Promise<any>((resolve, reject) => {
        const inbox = (ws as any).inbox as any[];
        const started = Date.now();
        const interval = setInterval(() => {
          const idx = inbox.findIndex(predicate);
          if (idx >= 0) { clearInterval(interval); const [found] = inbox.splice(idx, 1); resolve(found); return; }
          if (Date.now() - started > timeoutMs) { clearInterval(interval); reject(new Error('timeout waiting for message')); }
        }, 20);
      });

    const tv = await connect();
    send(tv, { v: '1.0', type: 'tv.watch', requestId: 'tv404', payload: { code: 'NOPE' } });
    const err = await waitFor(tv, (m) => m.type === 'room.error' && m.requestId === 'tv404');
    assert.equal(err.payload.code, 'ROOM_NOT_FOUND');
  } finally {
    for (const ws of sockets) { try { ws.close(); } catch { /* ignore */ } }
    await built.app.close();
  }
});
