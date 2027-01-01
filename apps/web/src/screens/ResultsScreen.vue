<script setup lang="ts">
import { roundHasTie } from '../results';
import { votesLabel } from '../voting';
import { resultsTimerText } from '../countdown';

defineProps<{ ui: any }>();
</script>

<template>
<!-- FINISHED -->
      <template v-if="ui.match.status === 'finished'">
        <div class="winner-stage final-stage">
          <p class="eyebrow">Partida terminada</p>
          <h1 class="display winner-title">🏆 {{ ui.finalTitle }}</h1>
          <p class="lede">
            {{ ui.finalChampions.length > 1 ? 'Empate en lo más alto. Precioso.' : 'Se lleva la corona del caos.' }}
            {{ ui.finalChampions[0]?.score }} puntos.
          </p>
        </div>

        <div class="panel leaderboard final-standings">
          <div class="panel-head">
            <h2>Clasificación final</h2>
            <span v-if="ui.finalStandings.some((p: any) => p.tied)" class="muted-note">Los empates comparten posición.</span>
          </div>
          <div class="score-list">
            <div v-for="p in ui.finalStandings" :key="p.playerId" class="score-row" :class="{ top: p.position === 1, you: p.you }">
              <span class="rank">#{{ p.position }}</span>
              <strong class="score-name">{{ p.alias }} <span v-if="p.you" class="you-tag">(tú)</span> <span v-if="p.tied" class="tie-badge">empate</span></strong>
              <span class="score-pts">{{ p.score }} pts</span>
            </div>
          </div>
        </div>

        <details v-if="ui.finalRounds.length" class="panel rounds-summary">
          <summary>
            <span>Respuestas destacadas</span>
            <span class="muted-note">{{ ui.finalRounds.length }} ronda{{ ui.finalRounds.length === 1 ? '' : 's' }} · toca para ver</span>
          </summary>
          <ul class="summary-rounds">
            <li v-for="r in ui.finalRounds" :key="r.roundIndex" class="summary-round">
              <span class="summary-round-n">R{{ r.roundIndex + 1 }}</span>
              <div class="summary-round-body">
                <p class="summary-question">{{ r.questionText }}</p>
                <p v-for="w in r.winningAnswers" :key="w.anonymousId" class="summary-answer">
                  «{{ w.text }}» <span class="summary-votes">{{ votesLabel(w.votes) }}</span>
                </p>
                <span v-if="roundHasTie(r)" class="tie-badge">empate en votos</span>
              </div>
            </li>
          </ul>
        </details>

        <div class="action-row final-actions">
          <template v-if="ui.isHost">
            <button class="cta big full-mobile" :disabled="ui.hostAction.status === 'sending'" @click="ui.requestRematch">{{ ui.hostAction.status === 'sending' ? 'Empezando…' : 'Jugar revancha' }}</button>
            <p v-if="ui.hostAction.status === 'unknown'" class="muted-note submit-note">
              No hemos recibido confirmación del servidor.
              <button class="link-btn" @click="ui.refreshMatch">Comprobar estado</button>
            </p>
            <p class="muted-note">Tú decides cuándo: la revancha mantiene la configuración y el modo actuales.</p>
          </template>
          <p v-else class="muted-note waiting-host">Esperando a que el anfitrión inicie la revancha…</p>
          <button class="cta ghost big full-mobile" @click="ui.shareResultImage">Compartir resultado</button>
          <button class="cta ghost big full-mobile" @click="ui.leave.request">Volver al inicio</button>
        </div>
      </template>

      </template>
