import { expect, test } from '../fixtures/players';

test('E2E-HEADER · demo y app comparten geometría de header', async ({ newPlayer }) => {
  for (const viewport of [
    { width: 360, height: 800 },
    { width: 1366, height: 768 },
    { width: 1920, height: 900 },
  ] as const) {
    const label = `${viewport.width}x${viewport.height}`;
    const ana = await newPlayer(`Ana-${label}`, { contextOptions: { viewport } });
    const page = ana.page;

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Crear partida' }).first()).toBeVisible();
    const homeBrand = await page.locator('.topbar .brand').boundingBox();
    const homeInner = await page.locator('.topbar .topbar-inner').boundingBox();
    expect(homeBrand, `${label}: home brand`).not.toBeNull();
    expect(homeInner, `${label}: home inner`).not.toBeNull();

    await page.goto('/demo');
    await expect(page.getByRole('heading', { name: 'Tu jugada' })).toBeVisible();
    const demoBrand = await page.locator('.topbar .brand').boundingBox();
    const demoInner = await page.locator('.topbar .topbar-inner').boundingBox();
    const demoPill = await page.locator('.demo-pill').boundingBox();
    expect(demoBrand, `${label}: demo brand`).not.toBeNull();
    expect(demoInner, `${label}: demo inner`).not.toBeNull();
    expect(demoPill, `${label}: demo pill`).not.toBeNull();

    expect(Math.abs(demoBrand!.x - homeBrand!.x), `${label}: brand x`).toBeLessThanOrEqual(5);
    expect(Math.abs((demoInner!.x + demoInner!.width) - (homeInner!.x + homeInner!.width)), `${label}: inner right`).toBeLessThanOrEqual(5);
    expect(Math.abs(demoInner!.x - homeInner!.x), `${label}: inner left`).toBeLessThanOrEqual(5);

    // Píldora derecha dentro del contenedor (no pegada al borde full-width).
    expect(demoPill!.x + demoPill!.width).toBeLessThanOrEqual(demoInner!.x + demoInner!.width + 2);
  }
});
