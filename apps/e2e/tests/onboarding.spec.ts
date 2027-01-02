import { test, expect } from '../fixtures/players';
import { createRoom } from '../fixtures/room';

test('CAOS-13 · onboarding: primera vez en lobby, saltable y no se repite', async ({
  newPlayer,
}) => {
  const ana = await newPlayer('Ana');
  await createRoom(ana.page, 'Ana');

  const guide = ana.page.getByTestId('onboarding-tips');
  await expect(guide).toBeVisible();
  await expect(guide.getByText('Guía rápida')).toBeVisible();
  await expect(guide.getByText('Responde', { exact: true })).toBeVisible();
  await expect(guide.getByText('Vota', { exact: true })).toBeVisible();
  await expect(guide.getByText('Valora la pregunta', { exact: true })).toBeVisible();
  await expect(guide.getByText(/En mesas de 2 puedes votarte/)).toBeVisible();
  await expect(guide.getByText(/voto anónimo/i)).toBeVisible();

  await guide.getByTestId('onboarding-ok').click();
  await expect(guide).toBeHidden();

  // Guardado local: no se repite tras recargar/restaurar sesión.
  const seen = await ana.page.evaluate(() =>
    localStorage.getItem('caos.onboarding.v1.seen'),
  );
  expect(seen).toBe('1');

  await ana.page.reload();
  // La sesión guardada ofrece reanudar; al volver al lobby no debe repetirse.
  const resume = ana.page.getByRole('button', { name: 'Reanudar' });
  const lobbyHeading = ana.page.getByRole('heading', { name: 'La mesa.' });
  await expect(resume.or(lobbyHeading)).toBeVisible({ timeout: 15000 });
  if (await resume.isVisible()) {
    await resume.click();
  }
  await expect(lobbyHeading).toBeVisible({ timeout: 15000 });
  await expect(ana.page.getByTestId('onboarding-tips')).toHaveCount(0);
});
