function trimTrailingSlash(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === '/') end--;
  return url.slice(0, end);
}

const env = ((import.meta as unknown as { env?: Record<string, unknown> }).env) ?? {};
const isProd = (import.meta as unknown as { env?: { PROD?: boolean } }).env?.PROD === true;

const defaultSiteUrl = 'https://questions-web-zeta.vercel.app';

// Producción: sin fallback a localhost. Si la plataforma no inyecta las
// variables, el build sigue apuntando al servidor de Render (HTTPS/WSS reales),
// de modo que el bundle servido nunca use http://localhost:3002 en prod.
const PROD_API_URL = 'https://questions-server-vu0d.onrender.com';
const PROD_WS_URL = 'wss://questions-server-vu0d.onrender.com/ws';

function toWsUrl(value: string): string {
  return value.startsWith('https://') ? value.replace(/^https:\/\//, 'wss://') : value;
}

export const appConfig = {
  apiUrl: trimTrailingSlash((env.VITE_API_URL as string | undefined)?.trim() || (isProd ? PROD_API_URL : 'http://localhost:3002')),
  wsUrl: toWsUrl((env.VITE_WS_URL as string | undefined)?.trim() || (isProd ? PROD_WS_URL : 'ws://localhost:3002/ws')),
  /** URL canónica pública (sin barra final). Configurable por VITE_SITE_URL. */
  siteUrl: trimTrailingSlash(((env.VITE_SITE_URL as string | undefined) || defaultSiteUrl).trim()),
};
