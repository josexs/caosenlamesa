/**
 * QR generado en cliente (sin servicios externos).
 * Usa qrcode-generator (MIT, Kazuhiko Arase) servido como script local en
 * /vendor/qrcode.js, cargado bajo demanda.
 */

export interface QRCodeInstance {
  addData(data: string): void;
  make(): void;
  getModuleCount(): number;
  isDark(row: number, col: number): boolean;
}

type QRCodeFactory = (typeNumber: number, errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H') => QRCodeInstance;

let loader: Promise<QRCodeFactory> | null = null;

function loadQrcode(): Promise<QRCodeFactory> {
  if (typeof window === 'undefined') return Promise.reject(new Error('QR requiere navegador'));
  const w = window as unknown as { qrcode?: QRCodeFactory };
  if (w.qrcode) return Promise.resolve(w.qrcode);
  if (!loader) {
    loader = new Promise<QRCodeFactory>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/vendor/qrcode.js';
      script.async = true;
      script.onload = () => (w.qrcode ? resolve(w.qrcode) : reject(new Error('QR no disponible')));
      script.onerror = () => reject(new Error('No se pudo cargar el generador QR'));
      document.head.appendChild(script);
    });
  }
  return loader;
}

export function qrToSvg(text: string, opts?: { size?: number; margin?: number; fg?: string; bg?: string }): string {
  const qr = qrcodeSync(text);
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

/** Sincronía solo cuando el script ya está cargado (llamado desde computed tras load). */
function qrcodeSync(text: string): QRCodeInstance {
  const factory = (window as unknown as { qrcode?: QRCodeFactory }).qrcode;
  if (!factory) throw new Error('Generador QR aún no cargado');
  const qr = factory(0, 'M');
  qr.addData(text);
  qr.make();
  return qr;
}

export async function qrToDataUrlAsync(
  text: string,
  opts?: { size?: number; margin?: number },
): Promise<string> {
  await loadQrcode();
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrToSvg(text, opts))}`;
}
