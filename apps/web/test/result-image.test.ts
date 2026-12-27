import test from 'node:test';
import assert from 'node:assert/strict';
import {
  drawResultImage,
  fitText,
  roundRect,
  wrapText,
  type Canvas2D,
  type ResultImageInput,
} from '../src/result-image.js';

class FakeCtx {
  width = 0;
  lines: string[] = [];
  fills: Array<{ style: unknown; text: string; x: number; y: number }> = [];
  rects: number[] = [];
  textAlign = 'left';
  font = '';
  fillStyle: unknown = '';
  private scale: number;
  constructor(scale = 10) { this.scale = scale; }
  measureText(text: string) { return { width: text.length * this.scale }; }
  fillText(text: string, x: number, y: number) {
    this.lines.push(text);
    this.fills.push({ style: this.fillStyle, text, x, y });
  }
  fillRect(x: number, y: number, w: number, h: number) { this.rects.push(x, y, w, h); }
  createLinearGradient() { return { addColorStop() {} }; }
  beginPath() {}
  moveTo() {}
  arcTo() {}
  closePath() {}
  fill() {}
  asCtx(): Canvas2D { return this as unknown as Canvas2D; }
}

const input: ResultImageInput = {
  winner: 'Bob',
  standings: [
    { position: 1, alias: 'Bob', score: 3, tied: false, you: false },
    { position: 2, alias: 'AnaExtremadamenteLargaNombreQueNoCabe', score: 0, tied: true, you: true },
  ],
  best: { question: '¿Qué harías para librarte de bajar la basura sin que nadie sospeche?', answer: 'Una respuesta larga de ejemplo para probar el ajuste de línea en la imagen', votes: 3 },
  url: 'https://questions-web-zeta.vercel.app',
};

test('fitText: no recorta si cabe y añade elipsis si desborda', () => {
  const ctx = new FakeCtx();
  assert.equal(fitText(ctx, 'Bob', 100), 'Bob');
  const long = fitText(ctx, 'AnaExtremadamenteLarga', 100);
  assert.ok(long.endsWith('…'));
  assert.ok(long.length < 'AnaExtremadamenteLarga'.length);
  assert.equal(fitText(ctx, 'Hola', 5), '');
});

test('wrapText: parte en líneas y recorta la última', () => {
  const ctx = new FakeCtx(10);
  wrapText(ctx, 'una dos tres cuatro cinco seis', 0, 0, 60, 30, 2);
  assert.ok(ctx.lines.length <= 2);
  assert.ok(ctx.lines.every((l) => l.length * 10 <= 60));
});

test('roundRect: traza el contorno sin lanzar', () => {
  const ctx = new FakeCtx();
  roundRect(ctx.asCtx(), 10, 20, 100, 50, 8);
  assert.ok(true);
});

test('drawResultImage: incluye marca, ganador, clasificación, mejor respuesta y URL canónica', () => {
  const ctx = new FakeCtx();
  drawResultImage(ctx.asCtx(), input);
  const joined = ctx.lines.join(' | ');
  assert.match(joined, /CAOS EN LA MESA/);
  assert.match(joined, /Resultado final/);
  assert.match(joined, /Bob/);
  assert.match(joined, /CLASIFICACIÓN/);
  assert.match(joined, /#1/);
  assert.match(joined, /3 pts/);
  assert.match(joined, /\(tú\) · empate/);
  assert.match(joined, /LA RESPUESTA MÁS VOTADA/);
  assert.match(joined, /¿Te atreves\?/);
  assert.ok(joined.includes(input.url));
  assert.equal(ctx.rects.length >= 4, true);
});

test('drawResultImage: sin mejor respuesta ni clasificación no rompe', () => {
  const ctx = new FakeCtx();
  drawResultImage(ctx.asCtx(), { winner: 'Nadie', standings: [], best: null, url: 'https://x.app' });
  assert.ok(ctx.lines.join(' ').includes('Nadie'));
  assert.ok(!ctx.lines.join(' ').includes('LA RESPUESTA MÁS VOTADA'));
});

test('drawResultImage: recorta nombres largos preservando sufijos', () => {
  // Escala de 30 px/carácter: fuerza el recorte del alias largo.
  const ctx = new FakeCtx(30);
  drawResultImage(ctx.asCtx(), input);
  const withSuffix = ctx.lines.find((l) => l.includes('(tú) · empate'));
  assert.ok(withSuffix);
  assert.ok(withSuffix.endsWith('(tú) · empate'));
  assert.ok(withSuffix.startsWith('Ana') && withSuffix.includes('…'));
});

test('drawResultImage: la pregunta y la respuesta no se solapan', () => {
  // Escala 30 px/carácter: la pregunta ocupa 2 líneas.
  const wide = new FakeCtx(30);
  drawResultImage(wide.asCtx(), input);
  const idxQ = wide.fills.findIndex((f) => f.text.startsWith('¿Qué harías'));
  const idxA = wide.fills.findIndex((f) => f.text.startsWith('«Respuesta') || f.text.startsWith('«Una respuesta'));
  assert.ok(idxQ >= 0 && idxA > idxQ);
  assert.ok(wide.fills[idxA]!.y - wide.fills[idxQ]!.y >= 80, 'separación insuficiente');
});
