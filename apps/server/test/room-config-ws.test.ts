import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { ServerConfig } from '../src/config.ts';
import { buildAppWithDecks } from './app-with-decks.ts';
import { makeMongoConfig, closeTestMongo, publishUnits } from './mongo-test.ts';

after(async () => {
  await closeTestMongo();
});

// --- Sincronización por WebSocket ---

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
  const nextMessage = (predicate: (m: any) => boolean, timeoutMs = 5000) =>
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

test('WS: el invitado recibe la configuración y no puede cambiarla', async (t) => {
  const config = await makeConfig();
  const built = await buildAppWithDecks(
    config,
    async ({ studioStore, matchService }) => {
      await publishUnits(studioStore, matchService, {
        count: 4,
        prefix: 'rcws',
      });
    },
  );
  const address = await built.app.listen({ host: '127.0.0.1', port: 0 });
  const wsUrl = address.replace('http', 'ws') + '/ws';
  t.after(async () => {
    await new Promise((r) => setTimeout(r, 50));
    await built.app.close();
  });

  const a = connect(wsUrl);
  await a.open;
  a.send({
    v: '1.0',
    type: 'room.create',
    requestId: 'c1',
    payload: { alias: 'Ana' },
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
  const joined = await b.nextMessage((m) => m.type === 'room.joined');
  const tokenB: string = joined.payload.session.sessionToken;

  // Anfitrión actualiza: el invitado lo ve en tiempo real.
  a.send({
    v: '1.0',
    type: 'room.update_config',
    requestId: 'u1',
    payload: {
      roomCode: code,
      sessionToken: tokenA,
      config: { rounds: 4, resultsSeconds: 20 },
    },
  });
  const seen = await b.nextMessage(
    (m) =>
      (m.type === 'room.config_updated' || m.type === 'room.state') &&
      m.payload?.room?.config?.rounds === 4,
  );
  assert.equal(seen.payload.room.config.resultsSeconds, 20);

  // Invitado: rechazo comprensible y sin cambios.
  b.send({
    v: '1.0',
    type: 'room.update_config',
    requestId: 'u2',
    payload: { roomCode: code, sessionToken: tokenB, config: { rounds: 2 } },
  });
  const refused = await b.nextMessage(
    (m) => m.type === 'room.error' && m.requestId === 'u2',
  );
  assert.match(refused.payload.code, /UNAUTHORIZED/);

  // La partida usa la última configuración confirmada.
  a.send({
    v: '1.0',
    type: 'match.start',
    requestId: 's1',
    payload: { roomCode: code, sessionToken: tokenA },
  });
  const started = await a.nextMessage(
    (m) =>
      m.type === 'match.state' && m.payload?.match?.status === 'in_progress',
  );
  assert.equal(started.payload.match.config.rounds, 4);

  // Durante la partida: cambios rechazados.
  a.send({
    v: '1.0',
    type: 'room.update_config',
    requestId: 'u3',
    payload: { roomCode: code, sessionToken: tokenA, config: { rounds: 2 } },
  });
  const refused2 = await a.nextMessage(
    (m) => m.type === 'room.error' && m.requestId === 'u3',
  );
  assert.match(refused2.payload.code, /ROOM_NOT_AVAILABLE/);

  a.close();
  b.close();
});
