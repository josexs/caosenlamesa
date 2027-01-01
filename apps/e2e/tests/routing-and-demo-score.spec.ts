import { expect, test } from '../fixtures/players';
import { createRoom } from '../fixtures/room';

const BASE: Record<string, number> = {
  Tú: 6,
  Lau: 9,
  Migue: 3,
  Sara: 6,
  Rober: 0,
};

test('E2E-ROUTING+DEMO · rutas limpias, compat hash y puntuación demo', async ({
  newPlayer,
}) => {
  const ana = await newPlayer('Ana');
  const page = ana.page;

  // Home -> demo sin recarga (marker sobrevive).
  await page.evaluate(() => {
    (window as unknown as { __noReload?: string }).__noReload = 'alive';
  });
  await page.getByRole('button', { name: 'Probar una ronda (demo)' }).click();
  await expect(page).toHaveURL(/\/demo$/);
  await expect(page.getByRole('heading', { name: 'Tu jugada' })).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { __noReload?: string }).__noReload,
    ),
  ).toBe('alive');

  // Recarga directa /demo.
  await page.reload();
  await expect(page).toHaveURL(/\/demo$/);
  await expect(page.getByRole('heading', { name: 'Tu jugada' })).toBeVisible();

  // Demo completa: ganador recibe +3 y clasificación ordenada.
  await page.locator('.hand .answer-card').first().click();
  await page.getByRole('button', { name: 'Enviar respuesta' }).click();
  await page.getByRole('button', { name: 'Ver votación →' }).click();
  await page.locator('.vote-grid .vote-card:not(.mine)').first().click();
  await page.getByRole('button', { name: 'Confirmar voto' }).click();
  await expect(page.getByText('Fin de la demo')).toBeVisible();

  const winnerText = (await page.locator('.winner-author').textContent()) || '';
  const winnerName =
    Object.keys(BASE).find((n) => winnerText.includes(n)) || '';
  expect(winnerName, `winner name in "${winnerText}"`).not.toBe('');

  const rows = page.locator('.score-row');
  const count = await rows.count();
  const seen: Array<{ name: string; score: number }> = [];
  for (let i = 0; i < count; i++) {
    const name = (
      (await rows.nth(i).locator('.score-name').textContent()) || ''
    ).trim();
    const score = Number(
      ((await rows.nth(i).locator('.score-pts').textContent()) || '').trim(),
    );
    seen.push({ name, score });
  }
  // ganador suma +3; resto base.
  for (const row of seen) {
    const base = BASE[row.name] ?? 0;
    const expected = base + (row.name === winnerName ? 3 : 0);
    expect(row.score, `score ${row.name}`).toBe(expected);
  }
  // orden desc por score, empate por nombre.
  const sorted = [...seen].sort(
    (a, b) => b.score - a.score || a.name.localeCompare(b.name),
  );
  expect(seen.map((r) => r.name)).toEqual(sorted.map((r) => r.name));

  // Atrás/adelante entre demo y home.
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole('button', { name: 'Crear partida' }).first(),
  ).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/demo$/);
  await expect(page.getByRole('heading', { name: 'Tu jugada' })).toBeVisible();

  // Enlace viejo hash -> redirige a ruta limpia.
  await page.goto('/#/demo');
  await expect(page).toHaveURL(/\/demo$/);
  await expect(page.getByRole('heading', { name: 'Tu jugada' })).toBeVisible();

  // /join/CODIGO preview + enlace viejo hash de join.
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: 'Crear partida' }).first(),
  ).toBeVisible();
  const code = await createRoom(page, 'Ana');
  const invite = page.getByTestId('invite-link');
  await expect(invite).toContainText(`/join/${code}`);
  await expect(invite).not.toContainText('#/join/');

  const inviteHref = ((await invite.textContent()) || '').trim();
  expect(inviteHref).toContain(`/join/${code}`);
  expect(inviteHref).not.toContain('#');

  const shareHref = await page
    .getByRole('link', { name: 'WhatsApp' })
    .getAttribute('href');
  expect(shareHref || '').toContain(encodeURIComponent(`/join/${code}`));
  expect(shareHref || '').not.toContain(encodeURIComponent('#/join/'));

  // QR src es data URL pero se genera del link limpio (lo validamos por el link visible y por navegación).
  await page.goto(`/join/${code}`);
  await expect(page).toHaveURL(new RegExp(`/join/${code}$`));
  await expect(page.getByLabel('Código de sala')).toHaveValue(code);
  await expect(page.getByLabel('Tu alias')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Unirse a la partida', exact: true }),
  ).toBeVisible();
  // Pantalla directa: sin hero/crear/demo compitiendo.
  await expect(page.getByRole('heading', { name: /tus amigos tienen la respuesta/i })).toHaveCount(0);

  // Enlace viejo hash join -> migra a ruta limpia.
  await page.goto(`/#/join/${code}`);
  await expect(page).toHaveURL(new RegExp(`/join/${code}$`));
  await expect(page.getByLabel('Código de sala')).toHaveValue(code);

  // Ruta desconocida: mensaje claro (no portada silenciosa).
  await page.goto('/esta-ruta-no-existe');
  await expect(page.getByText(/Ruta no encontrada/)).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});
