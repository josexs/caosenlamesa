import { expect, test } from '../fixtures/players';
import { createRoom, joinRoom, expectPlayerCount } from '../fixtures/room';

test('E2E-TV · /tv/CODIGO muestra sala en modo espectador sin controles de jugador', async ({
  newPlayer,
  browser,
}) => {
  const ana = await newPlayer('Ana');
  const code = await createRoom(ana.page, 'Ana');
  const luis = await newPlayer('Luis');
  await joinRoom(luis.page, code, 'Luis');
  await expectPlayerCount(ana.page, 2);

  const tvContext = await browser.newContext();
  const tv = await tvContext.newPage();
  await tv.goto(`/tv/${code}`);
  await expect(tv).toHaveURL(new RegExp(`/tv/${code}$`));
  await expect(tv.getByTestId('tv-phase')).toBeVisible();
  await expect(tv.locator('.tv-code')).toHaveText(code);
  await expect(tv.getByTestId('tv-lobby')).toBeVisible();
  await expect(tv.locator('.tv-player-chip', { hasText: 'Ana' })).toBeVisible();
  await expect(tv.locator('.tv-player-chip', { hasText: 'Luis' })).toBeVisible();
  await expect(tv.locator('img.tv-qr')).toBeVisible();
  await expect(tv.locator('.tv-join-url')).toContainText(`/join/${code}`);

  // Sin controles de jugador.
  await expect(tv.getByRole('button', { name: /Unirse|Crear sala|Empezar|Enviar|Votar|Confirmar voto|Siguiente/i })).toHaveCount(0);
  await expect(tv.getByRole('textbox', { name: 'Tu alias' })).toHaveCount(0);
  await expect(tv.getByRole('textbox', { name: 'Código de sala' })).toHaveCount(0);
  await expect(tv.getByRole('button', { name: /Copiar enlace|WhatsApp|Compartir resultado/i })).toHaveCount(0);

  await tvContext.close();
});
