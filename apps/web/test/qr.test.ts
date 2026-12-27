import test from 'node:test';
import assert from 'node:assert/strict';
import { qrToDataUrlAsync, qrToSvg } from '../src/qr.js';

type QRInstance = {
  addData(data: string): void;
  make(): void;
  getModuleCount(): number;
  isDark(row: number, col: number): boolean;
};
type QRFactory = (typeNumber: number, level: 'L' | 'M' | 'Q' | 'H') => QRInstance;

function installFakeQr(factory: QRFactory) {
  const fakeWindow = { qrcode: factory } as unknown as Window & typeof globalThis;
  (globalThis as unknown as { window?: typeof fakeWindow }).window = fakeWindow;
  (globalThis as unknown as { document?: unknown }).document = {
    createElement: () => ({ set src(_v: string) {}, async: false, onload: null, onerror: null }),
    head: { appendChild() {} },
  };
}

const simpleFactory: QRFactory = () => ({
  addData() {},
  make() {},
  getModuleCount: () => 3,
  isDark: (row, col) => (row + col) % 2 === 0,
});

test('qrToSvg: genera SVG con rejilla y colores configurables', () => {
  installFakeQr(simpleFactory);
  const svg = qrToSvg('https://questions-web-zeta.vercel.app/#/join/ABC123', { size: 220, margin: 2, fg: '#ff0000', bg: '#00ff00' });
  assert.match(svg, /^<svg /);
  assert.match(svg, /viewBox="0 0 220 220"/);
  assert.match(svg, /fill="#00ff00"/);
  assert.match(svg, /fill="#ff0000"/);
  assert.match(svg, /<path d="M/);
  assert.ok(svg.endsWith('</svg>'));
});

test('qrToDataUrlAsync: usa el generador ya cargado y devuelve data URL', async () => {
  installFakeQr(simpleFactory);
  const url = await qrToDataUrlAsync('https://questions-web-zeta.vercel.app/#/join/ABC123');
  assert.ok(url.startsWith('data:image/svg+xml;charset=utf-8,'));
  assert.ok(decodeURIComponent(url).includes('<svg'));
});

test('qrToSvg: lanza si el generador no está disponible', () => {
  installFakeQr(simpleFactory);
  (globalThis as unknown as { window?: unknown }).window = {};
  assert.throws(() => qrToSvg('x'), /Generador QR aún no cargado/);
});
