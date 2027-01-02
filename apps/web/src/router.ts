import { legacyHashToPath, normalizePathname } from './entry-flow';

export { normalizePathname } from './entry-flow';

/** Navegación SPA sin recarga. Dispara popstate para que los listeners reaccionen. */
export function navigate(path: string, options?: { replace?: boolean }): void {
  const next = path.startsWith('/') ? path : `/${path}`;
  if (options?.replace) window.history.replaceState(null, '', next);
  else window.history.pushState(null, '', next);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/** Migra hashes legacy (#/join/CODE, #/demo, etc.) a rutas limpias. */
export function migrateLegacyHash(
  location: Location = window.location,
): string | null {
  const next = legacyHashToPath(location.hash);
  if (!next) return null;
  const search = location.search || '';
  window.history.replaceState(null, '', `${next}${search}`);
  return next;
}

export function isDemoPath(pathname: string): boolean {
  const p = normalizePathname(pathname);
  return p === '/demo';
}

export function isPrototypePath(pathname: string): boolean {
  const p = normalizePathname(pathname);
  return p === '/prototype';
}

export function isAdminPath(pathname: string): boolean {
  const p = normalizePathname(pathname);
  return p === '/admin';
}

export function parseJoinCodeFromPath(pathname: string): string | null {
  const p = normalizePathname(pathname);
  const m = /^\/join\/([A-Za-z0-9-]{1,16})$/.exec(p);
  if (!m?.[1]) return null;
  return m[1].toUpperCase();
}

export function parseTvCodeFromPath(pathname: string): string | null {
  const p = normalizePathname(pathname);
  const m = /^\/tv\/([A-Za-z0-9-]{1,16})$/.exec(p);
  if (!m?.[1]) return null;
  return m[1].toUpperCase();
}

export function isTvPath(pathname: string): boolean {
  return parseTvCodeFromPath(pathname) !== null;
}

export type AppRoute =
  | { name: 'demo' }
  | { name: 'prototype' }
  | { name: 'admin' }
  | { name: 'join'; code: string }
  | { name: 'tv'; code: string }
  | { name: 'home' }
  | { name: 'unknown'; path: string };

export function resolveRoute(pathname: string): AppRoute {
  const p = normalizePathname(pathname);
  if (p === '/demo') return { name: 'demo' };
  if (p === '/prototype') return { name: 'prototype' };
  if (p === '/admin') return { name: 'admin' };
  const join = parseJoinCodeFromPath(p);
  if (join) return { name: 'join', code: join };
  const tv = parseTvCodeFromPath(p);
  if (tv) return { name: 'tv', code: tv };
  if (p === '/' || p === '' || p === '/index.html') return { name: 'home' };
  return { name: 'unknown', path: p };
}
