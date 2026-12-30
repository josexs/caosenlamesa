import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/players';
import { createRoom, expectPlayerCount, joinRoom } from '../fixtures/room';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  right: number;
  bottom: number;
}

interface LobbyMetrics {
  vw: number;
  vh: number;
  docScrollWidth: number;
  docClientWidth: number;
  docScrollHeight: number;
  lobbyDisplay: string;
  lobbyColumns: string;
  lobbyHead: Box;
  codeBox: Box;
  qrImg: Box;
  qrHint: Box | null;
  qrLayout: string;
  qrCssWidth: string;
  qrCssHeight: string;
  shareDisplay: string;
  shareButtons: Array<Box & { text: string; color: string; background: string }>;
  inviteUrl: Box;
  inviteUrlText: string;
  playersPanel: Box;
  playersClientHeight: number;
  playersScrollHeight: number;
  playerRows: number;
  start: (Box & { text: string }) | null;
  hostVisible: boolean;
  outside: Array<{ tag: string; cls: string; left: number; right: number }>;
}

async function lobbyMetrics(page: Page): Promise<LobbyMetrics> {
  return page.evaluate((): LobbyMetrics => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const box = (el: Element | null): Box => {
      const r = (el as Element).getBoundingClientRect();
      return {
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
        right: Math.round(r.right),
        bottom: Math.round(r.bottom),
      };
    };
    const q = (selector: string) => document.querySelector(selector);
    const qa = (selector: string) => Array.from(document.querySelectorAll(selector));
    const layout = q('.lobby-layout') as HTMLElement;
    const list = q('.players') as HTMLElement;
    const start = qa('button').find((b) =>
      /Empezar partida|Faltan jugadores/.test(b.textContent ?? ''),
    );
    const hostRow = q('.player-row');
    return {
      vw,
      vh,
      docScrollWidth: document.documentElement.scrollWidth,
      docClientWidth: document.documentElement.clientWidth,
      docScrollHeight: document.documentElement.scrollHeight,
      lobbyDisplay: getComputedStyle(layout).display,
      lobbyColumns: getComputedStyle(layout).gridTemplateColumns,
      lobbyHead: box(q('.lobby-head')),
      codeBox: box(q('.code-box')),
      qrImg: box(q('.qr-img')),
      qrHint: q('.qr-block .code-hint') ? box(q('.qr-block .code-hint')) : null,
      qrLayout: getComputedStyle(q('.qr-block') as Element).flexDirection,
      qrCssWidth: getComputedStyle(q('.qr-img') as Element).width,
      qrCssHeight: getComputedStyle(q('.qr-img') as Element).height,
      shareDisplay: getComputedStyle(q('.share-actions') as Element).display,
      shareButtons: qa('.share-actions button, .share-actions a').map((el) => {
        const style = getComputedStyle(el);
        return {
          ...box(el),
          text: (el.textContent ?? '').trim(),
          color: style.color,
          background: style.backgroundColor,
        };
      }),
      inviteUrl: box(q('.invite-url')),
      inviteUrlText: (q('.invite-url')?.textContent ?? '').trim(),
      playersPanel: box(q('.players-panel')),
      playersClientHeight: list.clientHeight,
      playersScrollHeight: list.scrollHeight,
      playerRows: qa('.player-row').length,
      start: start
        ? { ...box(start), text: (start.textContent ?? '').trim() }
        : null,
      hostVisible: hostRow
        ? hostRow.getBoundingClientRect().bottom <= vh &&
          hostRow.getBoundingClientRect().top >= 0
        : false,
      outside: qa('body *')
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.right > vw + 1 || r.left < -1);
        })
        .slice(0, 20)
        .map((el) => {
          const r = el.getBoundingClientRect();
          return {
            tag: el.tagName,
            cls: String(el.className ?? '').slice(0, 50),
            left: Math.round(r.left),
            right: Math.round(r.right),
          };
        }),
    };
  });
}

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(color: string): number {
  const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!match) return 0;
  const [, r, g, b] = match;
  return (
    0.2126 * channel(Number(r)) +
    0.7152 * channel(Number(g)) +
    0.0722 * channel(Number(b))
  );
}

function contrastRatio(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  const light = Math.max(a, b);
  const dark = Math.min(a, b);
  return (light + 0.05) / (dark + 0.05);
}

test('E2E-LOBBY-01 · escritorio: dos columnas equilibradas, tarjeta compacta y CTA visibles', async ({
  newPlayer,
}) => {
  const ana = await newPlayer('Ana');
  const code = await createRoom(ana.page, 'Ana');
  await expect(ana.page.getByText('Modo Familiar')).toBeVisible();

  for (const viewport of [
    { width: 1920, height: 902, maxCardWidth: 520 },
    { width: 1366, height: 768, maxCardWidth: 560 },
  ]) {
    await ana.page.setViewportSize(viewport);
    await ana.page.waitForTimeout(150);
    const m = await lobbyMetrics(ana.page);
    const label = `${viewport.width}x${viewport.height}`;

    expect(m.docScrollWidth, `${label}: scroll horizontal`).toBe(
      m.docClientWidth,
    );
    expect(m.lobbyDisplay, `${label}: grid de dos columnas`).toBe('grid');
    expect(
      m.lobbyColumns.trim().split(/\s+/),
      `${label}: dos pistas`,
    ).toHaveLength(2);
    expect(m.codeBox.w, `${label}: tarjeta de invitación`).toBeLessThanOrEqual(
      viewport.maxCardWidth,
    );
    expect(m.codeBox.x, `${label}: tarjeta dentro`).toBeGreaterThanOrEqual(0);
    expect(m.codeBox.right, `${label}: tarjeta sin recorte`).toBeLessThanOrEqual(
      viewport.width,
    );
    expect(
      Math.abs(m.codeBox.y - m.lobbyHead.y),
      `${label}: cabecera y tarjeta alineadas arriba`,
    ).toBeLessThanOrEqual(24);
    expect(m.qrCssWidth, `${label}: QR CSS`).toMatch(/^\d+(\.\d+)?px$/);
    expect(m.qrImg.w, `${label}: QR`).toBeGreaterThanOrEqual(140);
    expect(m.qrImg.w, `${label}: QR`).toBeLessThanOrEqual(160);
    expect(m.qrLayout, `${label}: QR con texto al lado`).toBe('row');
    expect(m.qrHint, `${label}: texto junto al QR`).not.toBeNull();
    const qrGap = m.qrHint!.x - (m.qrImg.x + m.qrImg.w);
    expect(qrGap, `${label}: hueco junto al QR`).toBeGreaterThanOrEqual(0);
    expect(qrGap, `${label}: hueco junto al QR`).toBeLessThanOrEqual(32);
    expect(m.shareDisplay, `${label}: acciones compactas`).toBe('flex');
    expect(m.shareButtons.map((b) => b.text)).toEqual([
      'Compartir enlace',
      'WhatsApp',
      'Copiar enlace',
    ]);
    const rowTops = m.shareButtons.map((b) => b.y);
    expect(
      Math.max(...rowTops) - Math.min(...rowTops),
      `${label}: acciones en una fila`,
    ).toBeLessThanOrEqual(8);
    for (const button of m.shareButtons) {
      expect(
        contrastRatio(button.color, button.background),
        `${label}: contraste ${button.text}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
    expect(m.playerRows, `${label}: jugador listado`).toBe(1);
    expect(m.hostVisible, `${label}: anfitrión visible`).toBe(true);
    expect(m.start, `${label}: CTA de inicio presente`).not.toBeNull();
    expect(m.start!.bottom, `${label}: CTA visible sin scroll`).toBeLessThanOrEqual(
      viewport.height,
    );
    expect(m.start!.text, `${label}: CTA`).toMatch(
      /Empezar partida|Faltan jugadores/,
    );
  }

  expect(code).toMatch(/^[A-Z0-9]{6}$/);
});

test('E2E-LOBBY-02 · foco visible y acciones de compartir/copiar conservadas', async ({
  newPlayer,
}) => {
  const ana = await newPlayer('Ana', {
    contextOptions: {
      permissions: ['clipboard-read', 'clipboard-write'],
    },
  });
  const code = await createRoom(ana.page, 'Ana');
  const invite = ana.page.getByTestId('invite-link');
  await expect(invite).toBeVisible();
  const inviteUrl = ((await invite.textContent()) ?? '').trim();
  expect(inviteUrl).toContain(`/join/${code}`);
  expect(inviteUrl).not.toContain('#/join/');

  const whatsapp = ana.page.getByRole('link', { name: 'WhatsApp' });
  const expectedText = `🃏 Mesa montada en Caos en la Mesa (Familiar). Código: ${code}. Entra sin registro: ${inviteUrl}`;
  await expect(whatsapp).toHaveAttribute(
    'href',
    `https://wa.me/?text=${encodeURIComponent(expectedText)}`,
  );

  // Foco real con teclado: el anillo debe ser visible y sólido.
  let focusedShare = false;
  for (let i = 0; i < 40 && !focusedShare; i++) {
    await ana.page.keyboard.press('Tab');
    const focused = await ana.page.evaluate(() => {
      const el = document.activeElement;
      if (!el) return null;
      const style = getComputedStyle(el);
      return {
        text: (el.textContent ?? '').trim(),
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
      };
    });
    if (focused?.text === 'Compartir enlace') {
      focusedShare = true;
      expect(focused.outlineStyle).toBe('solid');
      expect(focused.outlineWidth).toBe('3px');
    }
  }
  expect(focusedShare, 'foco de teclado en Compartir').toBe(true);

  // En Chromium headless no hay navigator.share: debe caer al portapapeles.
  await ana.page.evaluate(() => {
    Object.defineProperty(navigator, 'share', {
      value: undefined,
      configurable: true,
    });
  });
  await ana.page.getByRole('button', { name: 'Compartir enlace' }).click();
  await expect(
    ana.page.getByText('Enlace copiado. Pégalo donde quieras.'),
  ).toBeVisible();
  expect(await ana.page.evaluate(() => navigator.clipboard.readText())).toBe(
    inviteUrl,
  );

  await ana.page.getByRole('button', { name: 'Copiar', exact: true }).click();
  await expect(ana.page.getByText(`Código ${code} copiado.`)).toBeVisible();
  expect(await ana.page.evaluate(() => navigator.clipboard.readText())).toBe(
    code,
  );

  await ana.page.getByRole('button', { name: 'Copiar enlace' }).click();
  expect(await ana.page.evaluate(() => navigator.clipboard.readText())).toBe(
    inviteUrl,
  );
});

test('E2E-LOBBY-03 · móvil 390x844: una columna, QR centrado y sin overflow', async ({
  newPlayer,
}) => {
  const ana = await newPlayer('Ana', {
    contextOptions: {
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 3,
    },
  });
  const code = await createRoom(ana.page, 'Ana');
  const m = await lobbyMetrics(ana.page);

  expect(m.docScrollWidth, 'sin scroll horizontal').toBe(m.docClientWidth);
  expect(m.outside, 'nada fuera del viewport').toEqual([]);
  expect(m.lobbyDisplay, 'una columna').toBe('flex');
  expect(m.qrImg.w, 'QR móvil').toBeGreaterThanOrEqual(160);
  expect(m.qrImg.w, 'QR móvil').toBeLessThanOrEqual(180);
  expect(m.qrLayout, 'QR apilado y centrado').toBe('column');
  const qrCenter = m.qrImg.x + m.qrImg.w / 2;
  const cardCenter = m.codeBox.x + m.codeBox.w / 2;
  expect(Math.abs(qrCenter - cardCenter), 'QR centrado').toBeLessThanOrEqual(8);
  expect(m.shareDisplay, 'botones en grid').toBe('grid');
  const [sharePrimary, shareSecondary, shareCopy] = m.shareButtons;
  expect(sharePrimary, 'botón compartir').toBeTruthy();
  expect(shareSecondary, 'botón WhatsApp').toBeTruthy();
  expect(shareCopy, 'botón copiar').toBeTruthy();
  expect(sharePrimary!.w, 'Compartir a ancho completo').toBeGreaterThan(
    shareSecondary!.w + 20,
  );
  expect(
    Math.abs(shareSecondary!.w - shareCopy!.w),
    'dos columnas',
  ).toBeLessThanOrEqual(2);
  expect(m.inviteUrlText).toContain(`/join/${code}`);
  expect(m.inviteUrlText).not.toContain('#/join/');
  expect(m.inviteUrl.right).toBeLessThanOrEqual(390);

  const start = ana.page.getByRole('button', {
    name: /Faltan jugadores|Empezar partida/,
  });
  await start.scrollIntoViewIfNeeded();
  await expect(start).toBeVisible();
});

test('E2E-LOBBY-04 · 10 jugadores: lista con scroll interno y CTA a la vista', async ({
  newPlayer,
}) => {
  test.slow();
  const ana = await newPlayer('Ana');
  const code = await createRoom(ana.page, 'Ana', { maxPlayers: 10 });
  for (let i = 1; i < 10; i++) {
    const guest = await newPlayer(`Jugador${i}`);
    await joinRoom(guest.page, code, `Jugador${i}`);
  }
  await expectPlayerCount(ana.page, 10);
  await ana.page.setViewportSize({ width: 1366, height: 768 });
  await ana.page.waitForTimeout(150);
  const m = await lobbyMetrics(ana.page);

  expect(m.playerRows, '10 filas').toBe(10);
  expect(
    m.playersScrollHeight,
    'lista con scroll interno',
  ).toBeGreaterThan(m.playersClientHeight);
  const start = ana.page.getByRole('button', { name: 'Empezar partida' });
  await expect(start).toBeVisible();
  const box = await start.boundingBox();
  expect(box, 'CTA localizable').not.toBeNull();
  expect(box!.y, 'CTA dentro del viewport').toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(768);
});
