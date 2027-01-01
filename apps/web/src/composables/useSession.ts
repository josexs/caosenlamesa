import { reactive, ref } from 'vue';
import { createSessionRequestLog } from '../entry-flow';

export interface SessionIdentity {
  playerId: string;
  roomCode: string;
  sessionToken: string;
  alias: string;
}

export function useSession() {
  const room = ref<any>(null);
  const me = ref<SessionIdentity | null>(null);
  const match = ref<any>(null);
  const lastRoundIndex = ref(-1);
  const selectedAnswer = ref<string | null>(null);
  const votedId = ref<string | null>(null);
  const mySubmittedAnswerText = ref<string | null>(null);
  const freeText = ref('');
  const showAnswerForm = ref(false);
  const form = reactive({ alias: '', code: '', maxPlayers: 10, rounds: 10, handSize: 7, answerSeconds: 60, voteSeconds: 30 });

  const restoringSession = ref(false);
  const restoreOffer = ref<{ roomCode: string; alias: string } | null>(null);
  const pendingRestoreRequestId = ref<string | null>(null);
  const pendingJoinRequestId = ref<string | null>(null);
  const pendingRebindRequestId = ref<string | null>(null);
  const pendingCreateRequestId = ref<string | null>(null);
  const ignoredEntryRequestIds = new Set<string>();
  const consumedEntryResponseIds = new Set<string>();
  const sessionRequestLog = createSessionRequestLog();

  function loadSession() {
    try { const raw = localStorage.getItem('party.session'); return raw ? JSON.parse(raw) : null; } catch { return null; }
  }

  return {
    room, me, match, lastRoundIndex,
    selectedAnswer, votedId, mySubmittedAnswerText, freeText, showAnswerForm,
    form,
    restoringSession, restoreOffer,
    pendingRestoreRequestId, pendingJoinRequestId, pendingRebindRequestId, pendingCreateRequestId,
    ignoredEntryRequestIds, consumedEntryResponseIds, sessionRequestLog,
    loadSession,
  };
}
