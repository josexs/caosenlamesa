<script setup lang="ts">
import OnboardingTips from '../components/OnboardingTips.vue';

defineProps<{ ui: any }>();
</script>

<template>
<!-- LOBBY -->
    <main v-if="ui.view === 'lobby' && ui.room" class="screen lobby">
      <div class="lobby-layout">
        <div class="lobby-main">
          <div class="lobby-head">
            <p class="eyebrow">Sala lista para el desastre</p>
            <h1 class="display">La mesa.</h1>
            <p class="lede">Comparte el código. Cuando haya al menos 2 personas, {{ ui.isHost ? 'pulsa empezar' : 'el anfitrión puede empezar' }}.</p>
          </div>
          <div v-if="ui.room.config.mode === 'adult'" class="adult-warning">
            <strong>🔞 Sala Adulto (+18)</strong>
            <p>Contenido para mayores de 18. Tu aceptación queda registrada al entrar.</p>
            <button v-if="ui.me && !ui.room.players.find((p: any) => p.id === ui.me!.playerId)?.adultAccepted" class="cta ghost" @click="ui.acceptAdultInLobby">Aceptar aviso +18</button>
          </div>

          <OnboardingTips context="lobby" />
          <div class="panel players-panel">
            <div class="panel-head">
              <h2>Jugadores <span class="count">{{ ui.connectedPlayers.length }}/{{ ui.room.config.maxPlayers }}</span></h2>
              <span class="live-dot">en vivo</span>
            </div>
            <div class="players">
              <div v-for="p in ui.room.players" :key="p.id" class="player-row" :class="{ offline: p.connectionStatus !== 'connected', you: p.id === ui.me?.playerId }">
                <div class="avatar">{{ p.alias.slice(0, 2).toUpperCase() }}</div>
                <div class="player-meta">
                  <strong>{{ p.alias }} <span v-if="p.id === ui.me?.playerId" class="you-tag">(tú)</span></strong>
                  <small>{{ p.connectionStatus === 'connected' ? 'En la sala' : 'Reconectando…' }}</small>
                </div>
                <div class="player-tags">
                  <span v-if="p.isHost" class="tag host">ANFITRIÓN</span>
                  <span v-if="ui.room.config.mode === 'adult'" class="tag" :class="p.adultAccepted ? 'on' : 'off'">{{ p.adultAccepted ? '+18 ✓' : '+18 …' }}</span>
                  <span class="tag" :class="p.connectionStatus === 'connected' ? 'on' : 'off'">{{ p.connectionStatus === 'connected' ? 'ONLINE' : 'OFF' }}</span>
                </div>
              </div>
            </div>
          </div>
          <div class="panel side-panel" :class="{ editing: ui.editingConfig }">
            <p class="eyebrow">Reglas de esta partida</p>
          <template v-if="!ui.editingConfig">
          <div class="rules">
            <div class="rule"><span>{{ ui.room.config.mode === 'adult' ? '🔞' : ui.room.config.mode === 'chaos' ? '🌀' : '🧸' }}</span><div><strong>Modo {{ ui.modeLabel }}</strong></div></div>
            <div class="rule"><span>🎯</span><div><strong>{{ ui.room.config.rounds }} rondas · respuestas de la unidad</strong></div></div>
            <div class="rule"><span>⏱️</span><div><strong>{{ ui.room.config.answerSeconds }}s / {{ ui.room.config.voteSeconds }}s</strong><small>Responder / votar.</small></div></div>
            <div class="rule"><span>🏁</span><div><strong>{{ ui.room.config.resultsSeconds }}s</strong><small>Resultados.</small></div></div>
            <div class="rule"><span>🕶️</span><div><strong>Voto anónimo</strong><small>Puedes votarte a ti mismo en mesas de 2. Un voto por jugador: sin duplicados.</small></div></div>
          </div>
          </template>
          <template v-else>
          <div class="field">
            <span>Modo de juego</span>
            <div class="mode-cards">
              <button class="mode-card" :class="{ selected: ui.configDraft.mode === 'familiar' }" :disabled="ui.savingConfig" @click="ui.setDraftMode('familiar')"><span class="mode-emoji">🧸</span><strong>Familiar</strong></button>
              <button class="mode-card adult" :class="{ selected: ui.configDraft.mode === 'adult' }" :disabled="ui.savingConfig" @click="ui.setDraftMode('adult')"><span class="mode-emoji">🔞</span><strong>Adulto +18</strong></button>
              <button class="mode-card chaos" :class="{ selected: ui.configDraft.mode === 'chaos' }" :disabled="ui.savingConfig" @click="ui.setDraftMode('chaos')"><span class="mode-emoji">🌀</span><strong>Caos</strong></button>
            </div>
          </div>
          <div v-if="ui.configDraft.mode === 'adult'" class="adult-warning">
            <strong>🔞 Modo Adulto (+18)</strong>
            <p>Solo para mayores de 18. Cada participante deberá aceptar el aviso.</p>
            <label class="check" for="config-adult-confirmed"><input id="config-adult-confirmed" type="checkbox" v-model="ui.configDraft.adultHostConfirmed" :disabled="ui.savingConfig" /> <span>Confirmo que esta partida es para mayores de 18.</span></label>
          </div>
          <p class="muted-note deck-hint" v-if="ui.deckForDraftMode">Mazo {{ ({ familiar: 'Familiar', adult: 'Adulto', chaos: 'Caos' } as Record<string, string>)[ui.configDraft.mode] }}: {{ ui.deckForDraftMode.questions }} unidades publicadas.</p>
          <label class="field" for="config-max-players">
            <div class="field-row"><span>Máx. jugadores</span><strong class="value">{{ ui.configDraft.maxPlayers }}</strong></div>
            <input id="config-max-players" type="range" min="2" max="10" v-model.number="ui.configDraft.maxPlayers" class="range" :disabled="ui.savingConfig" />
          </label>
          <label class="field" for="config-rounds">
            <div class="field-row"><span>Rondas</span><strong class="value">{{ ui.configDraft.rounds }}</strong></div>
            <input id="config-rounds" type="range" min="1" :max="ui.draftMaxRounds" v-model.number="ui.configDraft.rounds" class="range" :disabled="ui.savingConfig" />
          </label>
          <label class="field" for="config-answer-seconds">
            <div class="field-row"><span>Tiempo para responder</span><strong class="value">{{ ui.configDraft.answerSeconds }}s</strong></div>
            <input id="config-answer-seconds" type="range" min="15" max="90" step="5" v-model.number="ui.configDraft.answerSeconds" class="range" :disabled="ui.savingConfig" />
          </label>
          <label class="field" for="config-vote-seconds">
            <div class="field-row"><span>Tiempo para votar</span><strong class="value">{{ ui.configDraft.voteSeconds }}s</strong></div>
            <input id="config-vote-seconds" type="range" min="10" max="45" step="5" v-model.number="ui.configDraft.voteSeconds" class="range" :disabled="ui.savingConfig" />
          </label>
          <label class="field" for="config-results-seconds">
            <div class="field-row"><span>Tiempo de resultados</span><strong class="value">{{ ui.configDraft.resultsSeconds }}s</strong></div>
            <input id="config-results-seconds" type="range" min="3" max="30" v-model.number="ui.configDraft.resultsSeconds" class="range" :disabled="ui.savingConfig" />
          </label>
          <div class="lobby-cta-wrap">
            <button class="cta big full-mobile" :disabled="ui.savingConfig" @click="ui.saveConfig">{{ ui.savingConfig ? 'Guardando…' : 'Guardar cambios' }}</button>
            <button class="cta ghost full-mobile" :disabled="ui.savingConfig" @click="ui.cancelEditConfig">Cancelar</button>
          </div>
          </template>
          <div class="lobby-cta-wrap">
            <button v-if="ui.isHost && !ui.editingConfig && ui.room.status === 'waiting'" class="cta ghost full-mobile" :disabled="ui.actionLoading || ui.hostAction.status === 'sending'" @click="ui.startEditConfig">Editar configuración</button>
            <button v-if="ui.isHost" class="cta big full-mobile" :disabled="ui.hostAction.status === 'sending' || ui.savingConfig || ui.connectedPlayers.length < 2" @click="ui.startMatch">
              {{ ui.connectedPlayers.length < 2 ? 'Faltan jugadores (mín. 2)' : ui.hostAction.status === 'sending' ? 'Empezando…' : 'Empezar partida' }}
            </button>
            <p v-else class="muted-note">Esperando a que el anfitrión inicie la partida…</p>
            <p v-if="ui.isHost && ui.hostAction.status === 'unknown'" class="muted-note submit-note">
              No hemos recibido confirmación del servidor.
              <button class="link-btn" @click="ui.refreshMatch">Comprobar estado</button>
            </p>
            <button class="cta ghost big full-mobile" @click="ui.leave.request">Salir de la sala</button>
          </div>
          </div>
        </div>
        <div class="code-box">
          <span class="code-label">CÓDIGO DE SALA</span>
          <div class="code-row">
            <strong class="code">{{ ui.room.code }}</strong>
            <button class="copy-btn" @click="ui.copyCode">Copiar</button>
          </div>
          <div class="invite-block">
            <span class="code-label">INVITA A LA MESA</span>
            <p class="code-hint">Pásalo y que entren sin registro.</p>
            <div class="share-actions">
              <button class="cta share-btn" @click="ui.shareInvite">{{ ui.canNativeShare ? 'Compartir sala' : 'Compartir enlace' }}</button>
              <a class="cta ghost share-btn" :href="ui.whatsappUrl" target="_blank" rel="noopener noreferrer">WhatsApp</a>
              <button class="copy-btn" @click="ui.copyInviteLink">Copiar enlace</button>
            </div>
            <div class="invite-row">
              <code class="invite-url" data-testid="invite-link">{{ ui.inviteUrl }}</code>
            </div>
            <div v-if="ui.qrDataUrl" class="qr-block">
              <img :src="ui.qrDataUrl" width="180" height="180" alt="QR para unirse a la sala" class="qr-img" />
              <p class="code-hint">Escanéalo y entra directo a esta sala.</p>
            </div>
          </div>
        </div>
      </div>
    </main>

    </template>
