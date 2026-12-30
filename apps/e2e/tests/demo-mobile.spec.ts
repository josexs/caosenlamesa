import { expect, test } from '../fixtures/players';

test('E2E-DEMO-MOBILE · demo 390x844 y 360x800 sin solape ni botones cubiertos', async ({
  newPlayer,
}) => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 360, height: 800 },
  ] as const) {
    const label = `${viewport.width}x${viewport.height}`;
    const ana = await newPlayer(`Ana-${label}`, {
      contextOptions: { viewport },
    });
    const page = ana.page;

    await page.goto('/demo');
    await expect(
      page.getByRole('heading', { name: 'Tu jugada' }),
    ).toBeVisible();
    await expect(
      page.getByText('Caos en la Mesa · demo en solitario').first(),
    ).toHaveCount(0);

    const sticky = page.locator('.sticky-action');
    await expect(sticky).toBeVisible();

    // El temporizador de respuesta debe descontar (no quedarse congelado).
    const timerBefore = (
      await page.locator('.timer strong').textContent()
    )?.trim();
    await page.waitForTimeout(1600);
    const timerAfter = (
      await page.locator('.timer strong').textContent()
    )?.trim();
    expect(timerAfter, `${label}: timer debe cambiar`).not.toBe(timerBefore);

    // Selecciona carta y baja al final: el botón debe ser clicable (no cubierto).
    await page.locator('.hand .answer-card').first().click();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const send = page.getByRole('button', { name: 'Enviar respuesta' });
    await expect(send).toBeVisible();
    await expect(send).toBeEnabled();

    const sendBox = await send.boundingBox();
    const stickyBox = await sticky.boundingBox();
    expect(sendBox, `${label}: send box`).not.toBeNull();
    expect(stickyBox, `${label}: sticky box`).not.toBeNull();
    // El botón debe quedar dentro del viewport y dentro de la barra.
    expect(sendBox!.y).toBeGreaterThanOrEqual(0);
    expect(sendBox!.y + sendBox!.height).toBeLessThanOrEqual(
      viewport.height + 1,
    );
    expect(sendBox!.y).toBeGreaterThanOrEqual(stickyBox!.y - 1);

    // No debe haber solape horizontal de documento.
    const scrollWidth = await page.evaluate(() => ({
      inner: window.innerWidth,
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
    }));
    expect(scrollWidth.scroll, `${label}: scrollWidth`).toBeLessThanOrEqual(
      scrollWidth.client + 1,
    );
    await send.click();
    await expect(
      page.getByText('Respuesta enviada. Ahora finge tranquilidad.'),
    ).toBeVisible();
    // Etiqueta residual "Elige una carta" no debe aparecer en la fase enviada.
    await expect(page.locator('.question-foot')).not.toContainText(
      'Elige una carta',
    );
    await expect(page.locator('.question-foot')).toContainText(
      'Respuesta enviada',
    );

    // Ir a votar.
    await page.getByRole('button', { name: 'Ver votación →' }).click();
    await expect(
      page.getByRole('heading', { name: /¿Cuál merece/ }),
    ).toBeVisible();
    await expect(
      page.getByText('Caos en la Mesa · demo en solitario').first(),
    ).toHaveCount(0);

    // La última respuesta debe ser visible completa (no tapada por la barra) al hacer scroll.
    const lastAnswer = page.locator('.vote-grid .vote-card').last();
    await lastAnswer.scrollIntoViewIfNeeded();
    await page.evaluate(() => {
      const el = document.querySelector('.vote-grid .vote-card:last-child');
      const bar = document.querySelector('.sticky-action');
      if (!el || !bar) return;
      const r = el.getBoundingClientRect();
      const b = bar.getBoundingClientRect();
      const overlap = r.bottom - (b.top - 8);
      if (overlap > 0) window.scrollBy(0, overlap);
      // si quedó muy arriba, no hace falta ajustar
    });
    await page.waitForTimeout(50);
    await expect(lastAnswer).toBeVisible();
    const lastBox = await lastAnswer.boundingBox();
    const stickyBoxVote = await page.locator('.sticky-action').boundingBox();
    expect(lastBox, `${label}: last answer box`).not.toBeNull();
    expect(stickyBoxVote, `${label}: sticky vote box`).not.toBeNull();
    expect(lastBox!.y + lastBox!.height).toBeLessThanOrEqual(
      stickyBoxVote!.y + 8,
    );

    // Elegir la última respuesta y confirmar desde el final del scroll.
    await lastAnswer.click();
    await expect(page.getByText('SELECCIONADA')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const confirm = page.getByRole('button', { name: 'Confirmar voto' });
    await expect(confirm).toBeVisible();
    await expect(confirm).toBeEnabled();
    const confirmBox = await confirm.boundingBox();
    expect(confirmBox, `${label}: confirm box`).not.toBeNull();
    expect(confirmBox!.y + confirmBox!.height).toBeLessThanOrEqual(
      viewport.height + 1,
    );
    await confirm.click();
    await expect(page.getByText('Fin de la demo')).toBeVisible();
    // En resultados no hay barra fija: el footer puede volver.
    await expect(page.locator('.sticky-action')).toHaveCount(0);
  }
});
