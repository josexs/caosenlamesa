import { test, expect, openSecondTab } from '../fixtures/players';
import { createRoom, expectPlayerCount, joinRoom } from '../fixtures/room';

test('E2E-M3 · segunda pestaña no propietaria: entrar como otro y unirse como jugador nuevo', async ({
  newPlayer,
}) => {
  const ana = await newPlayer('Ana');
  const code = await createRoom(ana.page, 'Ana');
  await expectPlayerCount(ana.page, 1);

  const second = await openSecondTab(ana);
  await expect(second.getByText(/en otra pestaña/)).toBeVisible();

  // «Entrar como otro» desvincula esta pestaña de la sesión compartida y no
  // debe cerrar ni revocar la sesión de la otra pestaña.
  await second.getByRole('button', { name: 'Entrar como otro' }).click();
  await expect(second.getByRole('heading', { name: /Tus amigos tienen/ })).toBeVisible();
  expect(
    await second.evaluate(() => sessionStorage.getItem('party.detached')),
  ).toBe('1');
  await expectPlayerCount(ana.page, 1);

  // Puede entrar como un jugador nuevo sin quedarse en "Entrando…" (antes el
  // lock de sesión compartida bloqueaba la entrada y no se enviaba room.join).
  await second.getByLabel('Código de sala').fill(code);
  await second.getByLabel('Tu alias').fill('Beto');
  await second.getByRole('button', { name: 'Unirse a la partida' }).click();

  await expect(second.getByRole('heading', { name: 'La mesa.' })).toBeVisible();
  await expectPlayerCount(second, 2);
  await expectPlayerCount(ana.page, 2);
});

test('E2E-M4 · error de dominio en entrada: sale de "Entrando…" y permite reintentar', async ({
  newPlayer,
}) => {
  const ana = await newPlayer('Ana');
  const code = await createRoom(ana.page, 'Ana');

  // Segunda pestaña con la sesión compartida: entra como otro y prueba un
  // código inexistente. El servidor responde con un error de dominio, no con
  // timeout; el intento no debe quedarse colgado en "Entrando…".
  // (El timeout de 20 s, su mensaje y la cancelación del timer se cubren en
  // apps/web/test/entry-flow.test.ts con cron virtual.)
  const second = await openSecondTab(ana);
  await second.getByRole('button', { name: 'Entrar como otro' }).click();
  await second.getByLabel('Código de sala').fill('ZZZZZZ');
  await second.getByLabel('Tu alias').fill('Caro');
  await second.getByRole('button', { name: 'Unirse a la partida' }).click();

  await expect(second.getByText(/La sala no existe|Revisa el código/i)).toBeVisible();
  await expect(second.getByRole('heading', { name: /Tus amigos tienen/ })).toBeVisible();

  // Y un intento válido después del error funciona (reintento manual).
  await second.getByLabel('Código de sala').fill(code);
  await second.getByLabel('Tu alias').fill('Caro');
  await second.getByRole('button', { name: 'Unirse a la partida' }).click();
  await expect(second.getByRole('heading', { name: 'La mesa.' })).toBeVisible();
  await expectPlayerCount(second, 2);
});