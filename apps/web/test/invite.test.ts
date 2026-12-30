import test from 'node:test';
import assert from 'node:assert/strict';
import { inviteLink, inviteShareText, resultShareText, whatsappShareUrl } from '../src/invite.js';

test('enlace de invitación: usa URL canónica y ruta limpia /join/CODE', () => {
  assert.equal(
    inviteLink('https://caosenlamesa.app', 'ABCD-12'),
    'https://caosenlamesa.app/join/ABCD-12',
  );
});

test('enlace de invitación: recorta barra final', () => {
  assert.equal(
    inviteLink('https://questions-web-zeta.vercel.app/', 'CAOS-42'),
    'https://questions-web-zeta.vercel.app/join/CAOS-42',
  );
});

test('texto de invitación incluye modo, código y enlace limpio', () => {
  const t = inviteShareText('CAOS-42', 'Familiar', 'https://x.app/join/CAOS-42');
  assert.match(t, /CAOS-42/);
  assert.match(t, /Familiar/);
  assert.match(t, /https:\/\/x\.app\/join\/CAOS-42/);
  assert.match(t, /sin registro/i);
  assert.doesNotMatch(t, /#\/join/);
});

test('whatsapp share url codifica el texto', () => {
  const u = whatsappShareUrl('hola mundo');
  assert.equal(u, 'https://wa.me/?text=hola%20mundo');
});

test('texto de resultado incluye ganador y enlace', () => {
  const t = resultShareText('Ana', 'https://x.app');
  assert.match(t, /Ana/);
  assert.match(t, /https:\/\/x\.app/);
});
