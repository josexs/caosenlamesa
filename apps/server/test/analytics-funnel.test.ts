import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from 'mongodb';
import {
  AnalyticsService,
  formatRoomFunnelCsv,
  resolveFunnelRange,
  type RoomFunnelEventName,
} from '../src/services/analytics-service.ts';
import { closeTestMongo, makeTestDb, openTestStores } from './mongo-test.ts';

after(async () => { await closeTestMongo(); });

async function withDb(run: (db: Db) => Promise<void>): Promise<void> {
  const { uri, dbName } = await makeTestDb();
  const { mongo } = await openTestStores(uri, dbName);
  try {
    await run(mongo.db);
  } finally {
    await mongo.close();
  }
}

test('analytics funnel: registra eventos anónimos sin alias/código/playerId', async () => {
  await withDb(async (db) => {
    const analytics = new AnalyticsService(db);
    await analytics.ensureIndexes();

    const at = new Date('2026-06-10T12:00:00.000Z');
    await analytics.record('room_created', at);
    await analytics.record('player_joined', at);
    await analytics.record('match_started', at);
    await analytics.record('match_finished', at);
    await analytics.record('player_left', at);

    const docs = await db.collection('analytics_events').find().sort({ event: 1 }).toArray();
    assert.equal(docs.length, 5);

    const forbidden = new Set(['roomCode', 'code', 'alias', 'playerId', 'sessionId', 'sessionToken', 'ip']);
    for (const doc of docs) {
      for (const key of Object.keys(doc)) {
        assert.equal(forbidden.has(key), false, `campo prohibido en analítica: ${key}`);
      }
      assert.equal(typeof doc._id, 'string');
      assert.equal(typeof doc.event, 'string');
      assert.equal(typeof doc.at, 'string');
      assert.equal(doc.day, '2026-06-10');
    }

    const names = docs.map((d) => d.event).sort();
    assert.deepEqual(names, [
      'match_finished',
      'match_started',
      'player_joined',
      'player_left',
      'room_created',
    ]);
  });
});

test('analytics funnel: agrega totales y serie diaria en rango', async () => {
  await withDb(async (db) => {
    const analytics = new AnalyticsService(db);

    // Dentro del rango
    await analytics.record('room_created', new Date('2026-06-10T10:00:00.000Z'));
    await analytics.record('player_joined', new Date('2026-06-10T10:01:00.000Z'));
    await analytics.record('player_joined', new Date('2026-06-10T10:02:00.000Z'));
    await analytics.record('match_started', new Date('2026-06-10T10:03:00.000Z'));
    await analytics.record('match_finished', new Date('2026-06-11T10:00:00.000Z'));
    await analytics.record('player_left', new Date('2026-06-11T10:01:00.000Z'));
    // Fuera del rango (antes)
    await analytics.record('room_created', new Date('2026-06-01T10:00:00.000Z'));
    // Fuera del rango (en el límite superior exclusivo)
    await analytics.record('room_created', new Date('2026-06-12T00:00:00.000Z'));

    const overview = await analytics.getRoomFunnelOverview(
      new Date('2026-06-10T00:00:00.000Z'),
      new Date('2026-06-12T00:00:00.000Z'),
    );

    assert.equal(overview.from, '2026-06-10T00:00:00.000Z');
    assert.equal(overview.to, '2026-06-12T00:00:00.000Z');
    assert.deepEqual(overview.totals, {
      room_created: 1,
      player_joined: 2,
      match_started: 1,
      match_finished: 1,
      player_left: 1,
    });
    assert.deepEqual(overview.days.map((d) => d.day), ['2026-06-10', '2026-06-11']);
    assert.deepEqual(overview.days[0], {
      day: '2026-06-10',
      room_created: 1,
      player_joined: 2,
      match_started: 1,
      match_finished: 0,
      player_left: 0,
    });
  });
});

test('analytics funnel: CSV exporta solo agregados, sin identificadores', async () => {
  const csv = formatRoomFunnelCsv({
    from: '2026-06-10T00:00:00.000Z',
    to: '2026-06-11T00:00:00.000Z',
    totals: { room_created: 2, player_joined: 3, match_started: 1, match_finished: 1, player_left: 0 },
    days: [
      { day: '2026-06-10', room_created: 2, player_joined: 3, match_started: 1, match_finished: 1, player_left: 0 },
    ],
  });

  assert.match(csv, /^day,room_created,player_joined,match_started,match_finished,player_left\n/);
  assert.match(csv, /\n2026-06-10,2,3,1,1,0\n/);
  assert.match(csv, /\nTOTAL,2,3,1,1,0\n/);
  assert.doesNotMatch(csv, /alias|roomCode|playerId|session/i);
});

test('analytics funnel: resolveFunnelRange soporta periodos', () => {
  const now = new Date('2026-06-10T12:00:00.000Z');
  const r7 = resolveFunnelRange('7d', now);
  assert.equal(r7.to.toISOString(), '2026-06-10T12:00:00.000Z');
  assert.equal(r7.from?.toISOString(), '2026-06-03T12:00:00.000Z');
  const rall = resolveFunnelRange('all', now);
  assert.equal(rall.from, null);
  assert.equal(rall.to.toISOString(), '2026-06-10T12:00:00.000Z');
});
