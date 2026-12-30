/**
 * Recursos de navegador de un solo uso (reloj + listener de ubicación).
 *
 * Content Studio y el juego comparten la misma instancia de App.vue: volver
 * del admin debe reanudar el juego sin duplicar timers ni listeners, y dispose
 * debe liberarlos exactamente una vez. Sin DOM para poder probarlo con un fake.
 */
export interface OnceResourceTarget {
  setInterval(handler: () => void, ms: number): number;
  clearInterval(id: number): void;
  addEventListener(type: 'popstate', handler: () => void): void;
  removeEventListener(type: 'popstate', handler: () => void): void;
}

export interface OnceResources {
  /** Arranca el reloj como máximo una vez; llamadas posteriores son no-op. */
  ensureClock(tick: () => void, ms?: number): void;
  /** Adjunta el listener de ubicación (popstate) como máximo una vez. */
  ensureLocationListener(handler: () => void): void;
  /** Libera lo que se haya arrancado. Seguro llamarlo más de una vez. */
  dispose(): void;
}

export function createOnceResources(target: OnceResourceTarget): OnceResources {
  let clockId: number | null = null;
  let locationHandler: (() => void) | null = null;
  return {
    ensureClock(tick, ms = 500) {
      if (clockId !== null) return;
      clockId = target.setInterval(tick, ms);
    },
    ensureLocationListener(handler) {
      if (locationHandler) return;
      locationHandler = handler;
      target.addEventListener('popstate', handler);
    },
    dispose() {
      if (clockId !== null) target.clearInterval(clockId);
      clockId = null;
      if (locationHandler) target.removeEventListener('popstate', locationHandler);
      locationHandler = null;
    },
  };
}
