import { computed, ref } from 'vue';

export type ViewName = 'home' | 'create' | 'joinInvite' | 'join' | 'lobby' | 'game' | 'admin';
export type LegalDoc = null | 'privacy' | 'terms' | 'contact' | 'adult';

export function useHistory() {
  const view = ref<ViewName>('home');
  const legalDoc = ref<LegalDoc>(null);
  const legalTitle = computed(() => ({
    privacy: 'Privacidad',
    terms: 'Términos de uso',
    contact: 'Contacto',
    adult: 'Modo +18',
  } as const)[legalDoc.value ?? 'privacy']);

  function replacePath(path: string): void {
    if (window.location.pathname !== path || window.location.hash) {
      window.history.replaceState(null, '', path);
    }
  }

  return { view, legalDoc, legalTitle, replacePath };
}
