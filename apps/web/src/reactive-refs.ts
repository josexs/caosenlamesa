/**
 * Convierte refs/computed en una reacción plana para pasarlos a componentes.
 *
 * Las pantallas consumen `ui.room`, `ui.selectedAnswer`, etc. sin `.value`.
 * Las props escrituras (`v-model`) vuelven a la fuente original a través del
 * setter, así que no se duplica estado ni se rompe la single-source-of-truth.
 */
import { isRef, reactive, type Ref } from 'vue';

type Unwrapped<T> = T extends Ref<infer Value> ? Value : T;

export function reactiveRefs<T extends Record<string, unknown>>(
  source: T,
): { [K in keyof T]: Unwrapped<T[K]> } {
  const target: Record<string, unknown> = {};

  for (const key of Object.keys(source) as Array<keyof T>) {
    const value = source[key];
    if (isRef(value)) {
      Object.defineProperty(target, key, {
        get: () => value.value,
        set: (next) => {
          value.value = next;
        },
        enumerable: true,
        configurable: true,
      });
    } else {
      Object.defineProperty(target, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  }

  return reactive(target) as { [K in keyof T]: Unwrapped<T[K]> };
}