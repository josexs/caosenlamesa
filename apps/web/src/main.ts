import { createApp, type App as VueApp } from 'vue';
import './style.css';
import './app.css';
import { isAdminPath, isDemoPath, isPrototypePath, isTvPath, migrateLegacyHash, normalizePathname, parseJoinCodeFromPath } from './router';

type AppKind = 'prototype-demo' | 'prototype-lab' | 'tv' | 'real';

let mounted: VueApp | null = null;
let mountedKind: AppKind | null = null;

function loadPrototypeFonts(): void {
  const preconnectGoogle = 'https://fonts.googleapis.com';
  const preconnectGstatic = 'https://fonts.gstatic.com';
  const stylesheet =
    'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@500;700;800&family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,700&display=swap';
  if (document.querySelector(`link[href="${stylesheet}"]`)) return;

  const pre1 = document.createElement('link');
  pre1.rel = 'preconnect';
  pre1.href = preconnectGoogle;
  const pre2 = document.createElement('link');
  pre2.rel = 'preconnect';
  pre2.href = preconnectGstatic;
  pre2.crossOrigin = 'anonymous';
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = stylesheet;
  document.head.append(pre1, pre2, css);
}

function kindForPath(pathname: string): AppKind {
  if (isDemoPath(pathname)) return 'prototype-demo';
  if (isPrototypePath(pathname)) return 'prototype-lab';
  if (isTvPath(pathname)) return 'tv';
  return 'real';
}

async function mountKind(kind: AppKind): Promise<void> {
  if (mounted) {
    mounted.unmount();
    mounted = null;
  }
  mountedKind = kind;
  const host = document.getElementById('app');
  if (!host) throw new Error('Missing #app host');
  host.innerHTML = '';

  if (kind === 'prototype-demo' || kind === 'prototype-lab') {
    document.body.classList.add('prototype-mode');
    document.title = kind === 'prototype-demo' ? 'Caos en la Mesa — demo en solitario' : 'Caos en la Mesa — prototipo visual';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#121018');
    loadPrototypeFonts();
    await import('./prototype/base.css');
    const { default: PrototypeApp } = await import('./prototype/PrototypeApp.vue');
    mounted = createApp(PrototypeApp, kind === 'prototype-demo' ? { demo: true } : {});
    mounted.mount(host);
    return;
  }

  if (kind === 'tv') {
    document.body.classList.remove('prototype-mode');
    document.body.classList.add('tv-mode');
    document.title = 'Caos en la Mesa — pantalla de sala';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#121018');
    const { default: TvApp } = await import('./tv/TvApp.vue');
    mounted = createApp(TvApp);
    mounted.mount(host);
    return;
  }

  document.body.classList.remove('prototype-mode');
  document.body.classList.remove('tv-mode');
  document.title = 'Caos en la Mesa — juego de cartas para amigos';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#121018');
  const { default: App } = await import('./App.vue');
  mounted = createApp(App);
  mounted.mount(host);
}

async function sync(): Promise<void> {
  const kind = kindForPath(window.location.pathname);
  if (kind === mountedKind) return;
  await mountKind(kind);
}

function boot(): void {
  migrateLegacyHash();
  // Rutas desconocidas: mantener URL visible pero mostrar la app real en home.
  // La app real decide la vista; no redirigimos silenciosamente para no ocultar el error.
  void sync().catch((error: unknown) => {
    console.error('No se pudo iniciar la aplicación:', error);
  });
  window.addEventListener('popstate', () => {
    void sync().catch((error: unknown) => {
      console.error('No se pudo cambiar de ruta:', error);
    });
  });
  window.addEventListener('hashchange', () => {
    const migrated = migrateLegacyHash();
    if (migrated) {
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  });
}

boot();
