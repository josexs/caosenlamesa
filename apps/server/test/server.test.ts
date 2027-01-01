import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.ts';
import type { ServerConfig } from '../src/config.ts';
import { connectMongo } from '../src/db/mongo.js';
import { MongoStudioStore } from '../src/db/store.js';
import { makeMongoConfig, publishUnits, closeTestMongo } from './mongo-test.ts';

after(async () => {
  await closeTestMongo();
});

async function makeConfig(): Promise<ServerConfig> {
  return makeMongoConfig();
}

/** Config con mazos publicados para que /ready sea 200. */
async function makeReadyConfig(): Promise<ServerConfig> {
  const config = await makeMongoConfig();
  const mongo = await connectMongo(config.mongodbUri, config.mongodbDb);
  try {
    const studioStore = new MongoStudioStore(mongo.db);
    await publishUnits(studioStore, null, {
      count: 4,
      answersPerUnit: 6,
      prefix: 'ready',
    });
  } finally {
    await mongo.close();
  }
  return config;
}

test('server starts, /live is liveness and /ready reports MongoDB + decks', async (t) => {
  const config = await makeReadyConfig();
  const { app } = await buildApp(config);
  t.after(async () => {
    await app.close();
  });

  await app.listen({ host: config.host, port: 0 });
  const live = await app.inject({ method: 'GET', url: '/live' });
  assert.equal(live.statusCode, 200);
  assert.equal(live.json().status, 'ok');
  assert.equal(live.json().readiness, 'ready');

  const res = await app.inject({ method: 'GET', url: '/ready' });
  assert.equal(res.statusCode, 200);
  const body = res.json() as any;
  assert.equal(body.ready, true);
  assert.equal(body.checks.db, 'ok');
  assert.ok(body.checks.mongo?.version, '/ready expone la versión de MongoDB');
  assert.ok(body.init.decksCount > 0, '/ready exige decks cargados');
});

test('WebSocket accepts connection and responds to ping', async (t) => {
  const config = await makeReadyConfig();
  const { app } = await buildApp(config);
  t.after(async () => {
    await app.close();
  });

  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const wsUrl = address.replace('http', 'ws') + '/ws';

  const messages: any[] = [];
  const ws = new WebSocket(wsUrl);

  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', (e) => reject(e));
  });

  ws.addEventListener('message', (event) => {
    messages.push(JSON.parse(String(event.data)));
  });

  // wait for welcome
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(messages[0]?.type, 'server.welcome');
  assert.equal(messages[0]?.payload?.protocolVersion, '1.0');

  ws.send(
    JSON.stringify({
      v: '1.0',
      type: 'client.ping',
      requestId: 'r1',
      payload: { ts: 123 },
    }),
  );
  await new Promise((r) => setTimeout(r, 100));

  const pong = messages.find((m) => m.type === 'server.pong');
  assert.ok(pong);
  assert.equal(pong.payload.ts, 123);
  assert.equal(pong.requestId, 'r1');

  ws.close();
});
