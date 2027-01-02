<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { appConfig } from '../config';
import { RoomSocket } from '../ws';
import { parseTvCodeFromPath } from '../router';
import { inviteLink } from '../invite';
import { qrToDataUrlAsync } from '../qr';
import { formatCountdown } from '../countdown';

type ConnectionStatus = 'connected' | 'disconnected' | 'left';
type RoomPlayer = { id: string; alias: string; isHost: boolean; connectionStatus: ConnectionStatus };
type Room = { code: string; status: string; players: RoomPlayer[]; config: { mode: string; rounds: number } };
type MatchPhase = 'collecting_responses' | 'responses_closed' | 'voting' | 'votes_closed' | 'results';
type RevealedAnswer = { anonymousId: string; text: string; kind: 'card' | 'free_text' };
type RoundResult = {
  winningAnonymousIds: string[];
  winnerPlayerIds: string[];
  pointsByPlayerId: Record<string, number>;
  votesByAnonymousAnswerId: Record<string, number>;
  scoresAfterRound: Record<string, number>;
};
type PublicRound = {
  roundIndex: number;
  question: { id: string; text: string; responseFormat: 'cards' | 'free_text' | 'hybrid' };
  mutator: 'surprise_x2' | 'double_vote' | 'mandatory_free_text' | null;
  phase: MatchPhase;
  responseDeadlineAtMs: number;
  voteDeadlineAtMs: number | null;
  resultsDeadlineAtMs: number | null;
  eligiblePlayerIds: string[];
  submittedPlayerIds: string[];
  revealedAnswers: RevealedAnswer[];
  voteCountsByAnonymousId: Record<string, number>;
  votedPlayerIds: string[];
  result: RoundResult | null;
};
type MatchSummary = {
  rounds: Array<{ roundIndex: number; questionText: string; winningAnswers: Array<{ anonymousId: string; text: string; votes: number }> }>;
  standings: Array<{ playerId: string; alias: string; score: number; position: number }>;
};
type PublicMatch = {
  status: 'pending' | 'in_progress' | 'finished';
  config: { rounds: number; mode: string };
  players: Array<{ playerId: string; alias: string; connected: boolean; active: boolean }>;
  scoresByPlayerId: Record<string, number>;
  currentRoundIndex: number;
  round: PublicRound | null;
  summary: MatchSummary | null;
};

const roomCode = (parseTvCodeFromPath(window.location.pathname) ?? '').toUpperCase();
const room = ref<Room | null>(null);
const match = ref<PublicMatch | null>(null);
const connected = ref(false);
const error = ref<string | null>(null);
const now = ref(Date.now());
const qrDataUrl = ref<string | null>(null);

const socket = new RoomSocket();
let offMsg: (() => void) | null = null;
let offStatus: (() => void) | null = null;
let nowTimer: number | null = null;
let reconnectTimer: number | null = null;

const joinUrl = computed(() => (roomCode ? inviteLink(appConfig.siteUrl, roomCode) : appConfig.siteUrl));

async function refreshQr(): Promise<void> {
  if (!roomCode) { qrDataUrl.value = null; return; }
  qrDataUrl.value = await qrToDataUrlAsync(joinUrl.value, { size: 280 });
}

function sendWatch(): void {
  if (!socket.connected || !roomCode) return;
  socket.send({ v: '1.0', type: 'tv.watch', requestId: `tv-${Date.now()}`, payload: { code: roomCode } });
}

async function ensureConnected(): Promise<void> {
  try {
    await socket.connect();
  } catch {
    // RoomSocket will retry; keep polling watch on reconnect.
  }
}

function scheduleWatchRetry(): void {
  if (reconnectTimer) window.clearTimeout(reconnectTimer);
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    if (!socket.connected) {
      void ensureConnected();
      scheduleWatchRetry();
      return;
    }
    sendWatch();
  }, 1500);
}

onMounted(() => {
  void refreshQr();
  nowTimer = window.setInterval(() => { now.value = Date.now(); }, 250);
  offStatus = socket.onStatus((online) => {
    connected.value = online;
    if (online) {
      sendWatch();
    } else {
      scheduleWatchRetry();
    }
  });
  offMsg = socket.on((msg: any) => {
    if (msg?.type === 'room.state') room.value = msg.payload?.room ?? room.value;
    if (msg?.type === 'match.state') {
      if (msg.payload?.room) room.value = msg.payload.room;
      match.value = msg.payload?.match ?? null;
    }
    if (msg?.type === 'room.error') {
      const code = msg.payload?.code;
      if (code === 'ROOM_NOT_FOUND') error.value = 'No encontramos esa sala. Revisa el código.';
      else if (code === 'ROOM_EXPIRED') error.value = 'Esta sala ha caducado.';
      else error.value = msg.payload?.message ?? 'No se pudo cargar la sala.';
    }
  });
  void ensureConnected();
  scheduleWatchRetry();
});

onUnmounted(() => {
  if (nowTimer) window.clearInterval(nowTimer);
  if (reconnectTimer) window.clearTimeout(reconnectTimer);
  offMsg?.();
  offStatus?.();
  socket.close();
});

const round = computed(() => match.value?.round ?? null);
const phase = computed(() => round.value?.phase ?? null);

const phaseLabel = computed(() => {
  switch (phase.value) {
    case 'collecting_responses': return 'Respondiendo';
    case 'responses_closed': return 'Cerrando respuestas';
    case 'voting': return 'Votación';
    case 'votes_closed': return 'Cerrando votos';
    case 'results': return 'Resultados';
    default: return 'En sala';
  }
});

const deadlineMs = computed<number | null>(() => {
  const r = round.value;
  if (!r) return null;
  if (r.phase === 'collecting_responses' || r.phase === 'responses_closed') return r.responseDeadlineAtMs;
  if (r.phase === 'voting' || r.phase === 'votes_closed') return r.voteDeadlineAtMs;
  if (r.phase === 'results') return r.resultsDeadlineAtMs;
  return null;
});

const timeLeftMs = computed(() => {
  if (deadlineMs.value == null) return null;
  return Math.max(0, deadlineMs.value - now.value);
});
const timeLeftLabel = computed(() => (timeLeftMs.value == null ? '' : formatCountdown(timeLeftMs.value)));

const submittedCount = computed(() => round.value?.submittedPlayerIds.length ?? 0);
const eligibleCount = computed(() => round.value?.eligiblePlayerIds.length ?? 0);
const votedCount = computed(() => round.value?.votedPlayerIds.length ?? 0);

const showAnswers = computed(() => {
  const p = phase.value;
  return p === 'voting' || p === 'votes_closed' || p === 'results';
});

const answers = computed(() => round.value?.revealedAnswers ?? []);

function votesFor(anonymousId: string): number {
  const r = round.value;
  if (!r) return 0;
  if (r.result) return r.result.votesByAnonymousAnswerId[anonymousId] ?? r.voteCountsByAnonymousId[anonymousId] ?? 0;
  return r.voteCountsByAnonymousId[anonymousId] ?? 0;
}

function isWinner(anonymousId: string): boolean {
  return !!round.value?.result?.winningAnonymousIds.includes(anonymousId);
}

function winnerNames(): string[] {
  const r = round.value;
  const m = match.value;
  if (!r?.result || !m) return [];
  return r.result.winnerPlayerIds.map((id) => m.players.find((p) => p.playerId === id)?.alias ?? 'Jugador');
}

const rankingRows = computed(() => {
  const m = match.value;
  if (!m) return [] as Array<{ playerId?: string; position: number; alias: string; score: number }>;
  if (m.status === 'finished' && m.summary?.standings?.length) return m.summary.standings;
  const rows = (m.players ?? []).map((p) => ({
    playerId: p.playerId,
    alias: p.alias,
    score: (m.scoresByPlayerId ?? {})[p.playerId] ?? 0,
  }));
  rows.sort((a, b) => b.score - a.score || a.alias.localeCompare(b.alias, 'es'));
  return rows.map((row) => ({ ...row, position: 1 + rows.filter((r) => r.score > row.score).length }));
});

const playersInRoom = computed(() => (room.value?.players ?? []).filter((p) => p.connectionStatus !== 'left'));
const statusLine = computed(() => {
  if (error.value) return error.value;
  if (!connected.value) return 'Conectando con la sala…';
  if (!room.value) return 'Cargando sala…';
  return null;
});
const showLobby = computed(() => !match.value || match.value.status === 'pending' || (!round.value && match.value.status !== 'finished'));
const showFinished = computed(() => match.value?.status === 'finished');
const showRound = computed(() => !!round.value && match.value?.status === 'in_progress');
const mutatorLabel = computed(() => {
  switch (round.value?.mutator) {
    case 'surprise_x2': return '🔥 Ronda x2';
    case 'double_vote': return '🗳️ Voto doble';
    case 'mandatory_free_text': return '✍️ Solo texto libre';
    default: return null;
  }
});
</script>

<template>
  <div class="tv-shell">
    <header class="tv-header">
      <div class="tv-brand">
        <div class="tv-kicker">Caos en la Mesa</div>
        <h1 class="tv-title">Pantalla de sala</h1>
      </div>
      <div class="tv-room-code" aria-label="Código de sala">
        <span class="tv-code-label">Sala</span>
        <strong class="tv-code">{{ roomCode || '----' }}</strong>
      </div>
    </header>

    <main class="tv-main">
      <section class="tv-stage">
        <div v-if="statusLine" class="tv-card tv-status">{{ statusLine }}</div>

        <template v-else>
          <div class="tv-meta-row">
            <span class="tv-pill" data-testid="tv-phase">{{ phaseLabel }}</span>
            <span v-if="round" class="tv-pill">Ronda {{ round.roundIndex + 1 }} / {{ match?.config.rounds ?? '—' }}</span>
            <span v-if="mutatorLabel" class="tv-pill tv-pill-accent">{{ mutatorLabel }}</span>
            <span v-if="timeLeftLabel" class="tv-timer" data-testid="tv-timer">{{ timeLeftLabel }}</span>
          </div>

          <div v-if="showLobby" class="tv-card tv-lobby" data-testid="tv-lobby">
            <h2 class="tv-question">Escanea y entra a la sala</h2>
            <p class="tv-sub">Cuando el anfitrión arranque, la partida aparecerá aquí automáticamente.</p>
            <div class="tv-players">
              <span v-for="p in playersInRoom" :key="p.id" class="tv-player-chip">{{ p.alias }}</span>
              <span v-if="playersInRoom.length === 0" class="tv-muted">Esperando jugadores…</span>
            </div>
          </div>

          <div v-else-if="showRound && round" class="tv-card tv-round" data-testid="tv-round">
            <p class="tv-question-label">Pregunta</p>
            <h2 class="tv-question" data-testid="tv-question">{{ round.question.text }}</h2>

            <div v-if="phase === 'collecting_responses' || phase === 'responses_closed'" class="tv-progress" data-testid="tv-collecting">
              <div class="tv-progress-big">{{ submittedCount }} / {{ eligibleCount }}</div>
              <div class="tv-muted">respuestas recibidas</div>
            </div>

            <div v-if="showAnswers" class="tv-answers" data-testid="tv-answers">
              <article
                v-for="(a, i) in answers"
                :key="a.anonymousId"
                class="tv-answer"
                :class="{ 'is-winner': phase === 'results' && isWinner(a.anonymousId) }"
              >
                <div class="tv-answer-index">{{ i + 1 }}</div>
                <div class="tv-answer-body">
                  <p class="tv-answer-text">{{ a.text }}</p>
                  <p v-if="phase === 'results'" class="tv-answer-votes">
                    {{ votesFor(a.anonymousId) }} {{ votesFor(a.anonymousId) === 1 ? 'voto' : 'votos' }}
                    <span v-if="isWinner(a.anonymousId)" class="tv-winner-badge">Ganadora</span>
                  </p>
                </div>
              </article>
              <p v-if="answers.length === 0" class="tv-muted">Sin respuestas reveladas todavía.</p>
            </div>

            <div v-if="phase === 'voting' || phase === 'votes_closed'" class="tv-progress" data-testid="tv-voting">
              <div class="tv-progress-big">{{ votedCount }} / {{ eligibleCount }}</div>
              <div class="tv-muted">votos recibidos</div>
            </div>

            <div v-if="phase === 'results' && round.result" class="tv-result-banner" data-testid="tv-round-result">
              <span v-if="winnerNames().length > 0">Punto para: <strong>{{ winnerNames().join(', ') }}</strong></span>
              <span v-else>Ronda sin puntos.</span>
            </div>
          </div>

          <div v-if="showFinished" class="tv-card tv-finished" data-testid="tv-finished">
            <p class="tv-question-label">Partida terminada</p>
            <h2 class="tv-question">Clasificación final</h2>
          </div>
        </template>
      </section>

      <aside class="tv-side">
        <div class="tv-card tv-qr-card">
          <img v-if="qrDataUrl" :src="qrDataUrl" alt="QR para unirse a la sala" class="tv-qr" />
          <div v-else class="tv-qr-placeholder">QR</div>
          <p class="tv-join-label">Entra en</p>
          <p class="tv-join-url">{{ joinUrl }}</p>
          <p class="tv-join-code">Código: <strong>{{ roomCode }}</strong></p>
        </div>

        <div class="tv-card tv-ranking" data-testid="tv-ranking">
          <h3 class="tv-ranking-title">Clasificación</h3>
          <ol v-if="rankingRows.length > 0" class="tv-ranking-list">
            <li v-for="row in rankingRows" :key="(row.playerId ?? row.alias) + '-' + row.position" class="tv-ranking-row">
              <span class="tv-rank-pos">#{{ row.position }}</span>
              <span class="tv-rank-name">{{ row.alias }}</span>
              <span class="tv-rank-score">{{ row.score }}</span>
            </li>
          </ol>
          <p v-else class="tv-muted">La clasificación aparecerá cuando empiece la partida.</p>
        </div>
      </aside>
    </main>
  </div>
</template>

<style scoped>
.tv-shell { min-height: 100vh; padding: 24px 28px 32px; color: #f5efe7; background: radial-gradient(1200px 500px at 10% -10%, rgba(255, 183, 77, 0.18), transparent 60%), linear-gradient(180deg, #16131a 0%, #0f0d12 100%); box-sizing: border-box; }
.tv-header { display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; margin-bottom: 20px; }
.tv-kicker { font-size: 14px; letter-spacing: 0.12em; text-transform: uppercase; color: #d8c7a0; margin-bottom: 4px; }
.tv-title { margin: 0; font-size: clamp(28px, 4vw, 48px); line-height: 1; }
.tv-room-code { text-align: right; }
.tv-code-label { display: block; font-size: 14px; color: #d8c7a0; text-transform: uppercase; letter-spacing: 0.1em; }
.tv-code { display: block; font-size: clamp(40px, 6vw, 72px); line-height: 1; letter-spacing: 0.08em; color: #ffcf7a; }
.tv-main { display: grid; grid-template-columns: minmax(0, 2.2fr) minmax(280px, 1fr); gap: 24px; align-items: start; }
.tv-card { background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.1); border-radius: 24px; padding: 24px; backdrop-filter: blur(6px); }
.tv-meta-row { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-bottom: 16px; }
.tv-pill { display: inline-flex; align-items: center; padding: 8px 14px; border-radius: 999px; background: rgba(255,255,255,0.1); font-size: 16px; font-weight: 700; }
.tv-pill-accent { background: rgba(255, 183, 77, 0.2); color: #ffd58a; }
.tv-timer { margin-left: auto; font-size: clamp(28px, 4vw, 52px); font-weight: 800; font-variant-numeric: tabular-nums; color: #ffcf7a; }
.tv-question-label { margin: 0 0 8px; font-size: 14px; letter-spacing: 0.12em; text-transform: uppercase; color: #d8c7a0; }
.tv-question { margin: 0; font-size: clamp(32px, 4.8vw, 68px); line-height: 1.08; overflow-wrap: anywhere; }
.tv-sub { margin: 16px 0 0; font-size: 22px; color: #d9d1c7; }
.tv-muted { color: #cfc7bc; font-size: 20px; }
.tv-players { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
.tv-player-chip { padding: 10px 16px; border-radius: 999px; background: rgba(255,255,255,0.09); font-size: 20px; font-weight: 600; }
.tv-progress { margin-top: 28px; }
.tv-progress-big { font-size: clamp(40px, 6vw, 80px); font-weight: 800; line-height: 1; color: #ffcf7a; }
.tv-answers { display: grid; gap: 14px; margin-top: 28px; }
.tv-answer { display: grid; grid-template-columns: 56px minmax(0, 1fr); gap: 16px; align-items: start; padding: 18px 20px; border-radius: 18px; background: rgba(0,0,0,0.2); border: 1px solid rgba(255,255,255,0.06); }
.tv-answer.is-winner { background: rgba(255, 183, 77, 0.16); border-color: rgba(255, 207, 122, 0.6); box-shadow: 0 0 0 2px rgba(255, 207, 122, 0.15); }
.tv-answer-index { width: 56px; height: 56px; border-radius: 16px; display: grid; place-items: center; background: rgba(255,255,255,0.1); font-size: 24px; font-weight: 800; }
.tv-answer-text { margin: 0; font-size: clamp(24px, 2.8vw, 40px); line-height: 1.2; overflow-wrap: anywhere; }
.tv-answer-votes { margin: 10px 0 0; font-size: 20px; color: #f0d9a8; font-weight: 700; }
.tv-winner-badge { margin-left: 10px; padding: 4px 10px; border-radius: 999px; background: #ffcf7a; color: #2a1a00; font-size: 14px; text-transform: uppercase; letter-spacing: 0.04em; }
.tv-result-banner { margin-top: 24px; padding: 18px 20px; border-radius: 16px; background: rgba(255, 183, 77, 0.14); font-size: clamp(22px, 2.5vw, 34px); }
.tv-side { display: grid; gap: 20px; }
.tv-qr-card { text-align: center; }
.tv-qr { width: min(100%, 280px); height: auto; border-radius: 16px; background: white; padding: 10px; box-sizing: border-box; }
.tv-qr-placeholder { width: 220px; height: 220px; margin: 0 auto; border-radius: 16px; background: rgba(255,255,255,0.1); display: grid; place-items: center; }
.tv-join-label { margin: 16px 0 4px; color: #d8c7a0; font-size: 14px; text-transform: uppercase; letter-spacing: 0.1em; }
.tv-join-url { margin: 0; font-size: 16px; word-break: break-all; color: #f5efe7; }
.tv-join-code { margin: 10px 0 0; font-size: 20px; color: #ffcf7a; }
.tv-ranking-title { margin: 0 0 16px; font-size: 24px; }
.tv-ranking-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.tv-ranking-row { display: grid; grid-template-columns: 64px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 14px 16px; border-radius: 14px; background: rgba(0,0,0,0.18); font-size: 24px; }
.tv-rank-pos { font-weight: 800; color: #ffcf7a; font-variant-numeric: tabular-nums; }
.tv-rank-name { font-weight: 700; overflow-wrap: anywhere; }
.tv-rank-score { font-weight: 800; font-variant-numeric: tabular-nums; font-size: 30px; }
.tv-status { font-size: 28px; }
@media (max-width: 980px) { .tv-main { grid-template-columns: 1fr; } .tv-timer { margin-left: 0; } }
</style>
