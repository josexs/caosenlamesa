/**
 * QR generado en cliente (sin servicios externos).
 * Wrapper sobre qrcode-generator (MIT, Kazuhiko Arase) vendorizado en ./vendor/qrcode.cjs.
 */
// @ts-ignore - vendored CJS module
import qrcodeFactory from './vendor/qrcode.cjs';

const qrcode: (typeNumber: number, errorCorrectionLevel: string) => any =
  typeof qrcodeFactory === 'function' ? qrcodeFactory : (qrcodeFactory as any).default ?? qrcodeFactory;

export function qrToSvg(text: string, opts?: { size?: number; margin?: number; fg?: string; bg?: string }): string {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count: number = qr.getModuleCount();
  const margin = opts?.margin ?? 4;
  const size = opts?.size ?? 240;
  const fg = opts?.fg ?? '#121018';
  const bg = opts?.bg ?? '#ffffff';
  const cell = size / (count + margin * 2);
  let path = '';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) {
        const x = (margin + c) * cell;
        const y = (margin + r) * cell;
        path += `M${x},${y}h${cell}v${cell}h-${cell}z `;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="${bg}"/><path d="${path}" fill="${fg}"/></svg>`;
}

export function qrToDataUrl(text: string, opts?: { size?: number; margin?: number }): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrToSvg(text, opts))}`;
}
