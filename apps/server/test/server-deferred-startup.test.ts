import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { buildAppDeferred } from '../src/app.ts';
import type { ServerConfig } from '../src/config.ts';
import { connectMongo } from '../src/db/mongo.js';
import { MongoStudioStore } from '../src/db/store.js';
import { makeMongoConfig, publishUnits, closeTestMongo } from './mongo-test.ts';

after(async () => { await closeTestMongo(); });

async function makeReadyConfig(): Promise<ServerConfig> {
  const config = await makeMongoConfig();
  const mongo = await connectMongo(config.mongodbUri, config.mongodbDb);
  try {
    const studioStore = new MongoStudioStore(mongo.db);
    await publishUnits(studioStore, null, { count: 4, answersPerUnit: 6, prefix: 'deferred' });
  } finally {
    await mongo.close();
  }
  return config;
}

test('deferred: port listens before heavy init and /ready becomes 200 with decks', async (t) => {
  const config = await makeReadyConfig();
  const { app, start } = await buildAppDeferred(config);
  t.after(async () => {
    await app.close();
    await start().catch(() => undefined);
  });

  await app.listen({ host: '127.0.0.1', port: 0 });

  // /live no depende de la init: debe responder 200 antes de start().
  const live = await app.inject({ method: 'GET', url: '/live' });
  assert.equal(live.statusCode, 200);
  assert.equal(live.json().status, 'ok');
  assert.ok(live.json().uptimeS >= 0);

  // Antes de iniciar la init pesada, readiness y rutas de juego siguen cerradas.
  const before = await app.inject({ method: 'GET', url: '/ready' });
  assert.equal(before.statusCode, 503);
  assert.equal(before.json().ready, false);

  await start();

  const deadline = Date.now() + 20_000;
  let res;
  do {
    res = await app.inject({ method: 'GET', url: '/ready' });
    if (res.statusCode === 200) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  } while (Date.now() < deadline);

  assert.equal(res.statusCode, 200, res.body);
  const body = res.json() as any;
  assert.equal(body.ready, true);
  assert.equal(body.checks.db, 'ok');
  assert.ok(body.checks.mongo?.version);
  assert.ok(body.init.decksCount > 0);
});

test('deferred: /live stays 200 and /ready is 503 when Mongo is unreachable', async (t) => {
  const base = await makeMongoConfig();
  const config: ServerConfig = {
    ...base,
    mongodbUri: 'mongodb://127.0.0.1:1/?directConnection=true',
    mongodbConnectAttempts: 1,
    mongodbServerSelectionTimeoutMs: 300,
    startupInitAttempts: 1,
  };
  const { app, start } = await buildAppDeferred(config);
  t.after(async () => {
    await app.close();
    await start().catch(() => undefined);
  });

  await app.listen({ host: '127.0.0.1', port: 0 });

  const live = await app.inject({ method: 'GET', url: '/live' });
  assert.equal(live.statusCode, 200);
  const health = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(health.statusCode, 200, '/health es liveness, no readiness');

  await assert.rejects(start());

  const res = await app.inject({ method: 'GET', url: '/ready' });
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().ready, false);
});