import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPlayerNameTemplate } from '../src/services/player-name-template.js';

const rngSeq = (values: number[]) => {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)] ?? 0;
};

test('renderPlayerNameTemplate: sin token devuelve texto igual', () => {
  const res = renderPlayerNameTemplate({
    text: '¿Qué hay en la nevera?',
    players: [{ playerId: 'p1', alias: 'Ana', active: true }],
    usedProtagonistPlayerIds: [],
    rng: rngSeq([0]),
  });
  assert.equal(res.text, '¿Qué hay en la nevera?');
  assert.equal(res.protagonistPlayerId, null);
});

test('renderPlayerNameTemplate: sustituye {jugador} por alias de sala', () => {
  const res = renderPlayerNameTemplate({
    text: '¿Qué haría {jugador} con un micro abierto?',
    players: [
      { playerId: 'p1', alias: 'Ana', active: true },
      { playerId: 'p2', alias: 'Beto', active: true },
    ],
    usedProtagonistPlayerIds: [],
    rng: rngSeq([0]),
  });
  assert.equal(res.text, '¿Qué haría Ana con un micro abierto?');
  assert.equal(res.protagonistPlayerId, 'p1');
});

test('renderPlayerNameTemplate: no repite protagonista si hay alternativas', () => {
  const players = [
    { playerId: 'p1', alias: 'Ana', active: true },
    { playerId: 'p2', alias: 'Beto', active: true },
    { playerId: 'p3', alias: 'Carla', active: true },
  ];
  const first = renderPlayerNameTemplate({
    text: '¿Qué ocultaría {jugador}?',
    players,
    usedProtagonistPlayerIds: [],
    rng: rngSeq([0]), // Ana
  });
  const second = renderPlayerNameTemplate({
    text: '¿A quién acusaría {jugador}?',
    players,
    usedProtagonistPlayerIds: [first.protagonistPlayerId!],
    rng: rngSeq([0]), // Beto (Ana excluida)
  });
  const third = renderPlayerNameTemplate({
    text: '¿Qué cantaría {jugador}?',
    players,
    usedProtagonistPlayerIds: [first.protagonistPlayerId!, second.protagonistPlayerId!],
    rng: rngSeq([0]), // Carla
  });
  assert.equal(first.text, '¿Qué ocultaría Ana?');
  assert.equal(second.text, '¿A quién acusaría Beto?');
  assert.equal(third.text, '¿Qué cantaría Carla?');
  assert.deepEqual(
    [first.protagonistPlayerId, second.protagonistPlayerId, third.protagonistPlayerId],
    ['p1', 'p2', 'p3'],
  );
});

test('renderPlayerNameTemplate: si no hay alternativas permite repetir', () => {
  const players = [{ playerId: 'p1', alias: 'Ana', active: true }];
  const res = renderPlayerNameTemplate({
    text: '¿Qué haría {jugador} ahora?',
    players,
    usedProtagonistPlayerIds: ['p1'],
    rng: rngSeq([0]),
  });
  assert.equal(res.text, '¿Qué haría Ana ahora?');
  assert.equal(res.protagonistPlayerId, 'p1');
});

test('renderPlayerNameTemplate: trata alias como texto literal y reemplaza todas las apariciones', () => {
  const res = renderPlayerNameTemplate({
    text: '{jugador} mira a {jugador} y {jugador} finge calma.',
    players: [{ playerId: 'p1', alias: '<Beto & Co>', active: true }],
    usedProtagonistPlayerIds: [],
    rng: rngSeq([0]),
  });
  assert.equal(res.text, '<Beto & Co> mira a <Beto & Co> y <Beto & Co> finge calma.');
});

test('renderPlayerNameTemplate: fallback cuando no hay jugadores', () => {
  const res = renderPlayerNameTemplate({
    text: '¿Qué haría {jugador}?',
    players: [],
    usedProtagonistPlayerIds: [],
    rng: rngSeq([0]),
  });
  assert.equal(res.text, '¿Qué haría Alguien?');
  assert.equal(res.protagonistPlayerId, null);
});
