const env = ((import.meta as unknown as { env?: Record<string, unknown> }).env) ?? {};

const defaultSiteUrl = 'https://questions-web-zeta.vercel.app';

export const appConfig = {
  apiUrl: (env.VITE_API_URL as string | undefined) ?? 'http://localhost:3002',
  wsUrl: (env.VITE_WS_URL as string | undefined) ?? 'ws://localhost:3002/ws',
  /** URL canónica pública (sin barra final). Configurable por VITE_SITE_URL. */
  siteUrl: ((env.VITE_SITE_URL as string | undefined) || defaultSiteUrl).trim().replace(/\/+$/, ''),
};
