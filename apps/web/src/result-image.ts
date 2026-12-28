/** Dibujo de la imagen de resultado compartible (canvas, 100% en cliente). */
export interface ResultImageStanding {
  position: number;
  alias: string;
  score: number;
  tied: boolean;
  you: boolean;
}

export interface ResultImageBestAnswer {
  question: string;
  answer: string;
  votes: number;
}

export interface ResultImageInput {
  winner: string;
  standings: ResultImageStanding[];
  best: ResultImageBestAnswer | null;
  url: string;
}

export type Canvas2D = CanvasRenderingContext2D;

export function canonicalSiteUrl(value: string | undefined): string {
  let url = (value || '').trim();
  while (url.endsWith('/')) url = url.slice(0, -1);
  return url;
}

/** Recorta con elipsis midiendo texto real, sin partir etiquetas ni desbordar. */
export function fitText(ctx: { measureText(text: string): { width: number } }, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid) + '…').width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? text.slice(0, lo).trimEnd() + '…' : '';
}

/** Envuelve en hasta maxLines líneas, recortando la última si hace falta. */
export function wrapText(
  ctx: { measureText(text: string): { width: number }; fillText(text: string, x: number, y: number): void },
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number,
): void {
  const words = text.split(' ');
  let line = '';
  let lines = 0;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, y);
      line = word;
      y += lineHeight;
      lines++;
      if (lines >= maxLines - 1) break;
    } else line = test;
  }
  if (lines < maxLines) ctx.fillText(fitText(ctx, line, maxWidth), x, y);
}

export function roundRect(ctx: Canvas2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBackdrop(ctx: Canvas2D, W: number, H: number, pad: number): void {
  ctx.fillStyle = '#121018';
  ctx.fillRect(0, 0, W, H);
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#2a1430');
  g.addColorStop(1, '#121018');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#FF5CA8';
  ctx.font = '700 34px "DM Sans", sans-serif';
  ctx.fillText('CAOS EN LA MESA', pad, 100);

  ctx.fillStyle = '#f5f1ea';
  ctx.font = '800 72px "Bricolage Grotesque", sans-serif';
  ctx.fillText('🏆 Resultado final', pad, 190);
}

function drawStandings(ctx: Canvas2D, rows: ResultImageStanding[], pad: number, W: number, y0: number): number {
  let y = y0;
  ctx.fillStyle = '#f5f1ea';
  ctx.font = '700 30px "DM Sans", sans-serif';
  ctx.fillText('CLASIFICACIÓN', pad, y);
  for (const row of rows.slice(0, 8)) {
    y += 84;
    ctx.fillStyle = row.position === 1 ? '#2a2a18' : '#1f1b2b';
    roundRect(ctx, pad, y - 38, W - pad * 2, 48, 12);
    ctx.fill();
    ctx.fillStyle = row.position === 1 ? '#d7ff5f' : '#f5f1ea';
    ctx.font = '700 30px "DM Sans", sans-serif';
    ctx.fillText(`#${row.position}`, pad + 18, y - 6);
    ctx.fillStyle = '#f5f1ea';
    ctx.font = '500 30px "DM Sans", sans-serif';
    const suffix = `${row.you ? ' (tú)' : ''}${row.tied ? ' · empate' : ''}`;
    const nameMaxWidth = W - pad * 2 - 90 - 150;
    const alias = fitText(ctx, row.alias, nameMaxWidth - ctx.measureText(suffix).width);
    ctx.fillText(`${alias}${suffix}`, pad + 90, y - 6);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#d7ff5f';
    ctx.font = '700 30px "DM Sans", sans-serif';
    ctx.fillText(`${row.score} pts`, W - pad - 18, y - 6);
    ctx.textAlign = 'left';
  }
  return y;
}

function drawBestAnswer(ctx: Canvas2D, best: ResultImageBestAnswer, pad: number, W: number, y0: number): void {
  const y = y0 + 80;
  ctx.fillStyle = '#f5f1ea';
  ctx.font = '700 30px "DM Sans", sans-serif';
  ctx.fillText('LA RESPUESTA MÁS VOTADA', pad, y);
  const boxY = y + 24;
  ctx.fillStyle = '#1f1b2b';
  const boxH = 200;
  roundRect(ctx, pad, boxY, W - pad * 2, boxH, 18);
  ctx.fill();
  ctx.fillStyle = '#b8b2c8';
  ctx.font = '400 26px "DM Sans", sans-serif';
  wrapText(ctx, best.question, pad + 24, boxY + 40, W - pad * 2 - 48, 32, 2);
  ctx.fillStyle = '#f5f1ea';
  ctx.font = '700 34px "DM Sans", sans-serif';
  wrapText(ctx, `«${best.answer}»`, pad + 24, boxY + 128, W - pad * 2 - 48, 42, 2);
}

function drawFooter(ctx: Canvas2D, url: string, pad: number, H: number): void {
  ctx.fillStyle = '#b8b2c8';
  ctx.font = '400 28px "DM Sans", sans-serif';
  ctx.fillText('¿Te atreves? Entra y monta tu mesa.', pad, H - 90);
  ctx.fillStyle = '#ff5ca8';
  ctx.font = '700 28px "DM Sans", sans-serif';
  ctx.fillText(url, pad, H - 52);
}

/** Renderiza la imagen de resultado en el canvas dado. */
export function drawResultImage(ctx: Canvas2D, input: ResultImageInput): void {
  const W = 1080;
  const H = 1350;
  const pad = 72;
  drawBackdrop(ctx, W, H, pad);
  ctx.fillStyle = '#d7ff5f';
  ctx.font = '800 54px "Bricolage Grotesque", sans-serif';
  ctx.fillText(fitText(ctx, input.winner, W - pad * 2), pad, 270);
  const y = drawStandings(ctx, input.standings, pad, W, 360);
  if (input.best) drawBestAnswer(ctx, input.best, pad, W, y);
  drawFooter(ctx, input.url, pad, H);
}
