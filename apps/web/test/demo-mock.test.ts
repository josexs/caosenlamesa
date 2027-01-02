import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_ROUNDS, pickDemoRound, renderDemoRound } from '../src/prototype/mock.js';

test('demo rounds have no blank markers and use complete Q/A content', () => {
  assert.ok(DEMO_ROUNDS.length >= 3);
  const ids = new Set<string>();
  for (const round of DEMO_ROUNDS) {
    assert.ok(!ids.has(round.id));
    ids.add(round.id);
    // Las plantillas {jugador} se permiten en origen; se resuelven al renderizar.
    const rendered = renderDemoRound(round).round;
    assert.equal(/_{2,}/.test(rendered.question.text), false, rendered.question.text);
    assert.equal(/\{jugador\}/.test(rendered.question.text), false, rendered.question.text);
    assert.ok(rendered.question.text.length >= 10);
    assert.ok(round.hand.length >= 4);
    for (const card of round.hand) {
      assert.equal(/_{2,}/.test(card.text), false, card.text);
      assert.ok(card.text.length >= 2);
    }
    assert.ok(round.votingAnswers.length >= 2);
    for (const a of round.votingAnswers) {
      assert.equal(/_{2,}/.test(a.text), false, a.text);
    }
    assert.ok(round.result.winningText.length > 0);
    assert.ok(round.result.reactions.length > 0);
  }
});

test('pickDemoRound rota y devuelve ronda renderizada', () => {
  const first = DEMO_ROUNDS[0]!;
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) seen.add(pickDemoRound(first.id).round.id);
  assert.equal(seen.has(first.id), false);
  assert.ok(seen.size >= 1);
});

test('renderDemoRound sustituye {jugador} por nombre ficticio y no repite protagonista si hay alternativas', () => {
  const template = DEMO_ROUNDS.find((r) => r.question.text.includes('{jugador}'));
  assert.ok(template, 'debe existir una ronda demo con plantilla {jugador}');

  const a = renderDemoRound(template);
  assert.ok(a.protagonist);
  assert.match(a.round.question.text, /¿Qué escondería .+ si vinieran visitas sorpresa\?/);
  assert.doesNotMatch(a.round.question.text, /\{jugador\}/);

  const b = renderDemoRound(template, a.protagonist ?? undefined);
  assert.ok(b.protagonist);
  assert.notEqual(b.protagonist, a.protagonist);
  assert.doesNotMatch(b.round.question.text, /\{jugador\}/);
});
