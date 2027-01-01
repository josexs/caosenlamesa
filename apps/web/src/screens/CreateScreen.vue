<script setup lang="ts">
defineProps<{ ui: any }>();
</script>

<template>
<!-- CREATE -->
    <main v-if="ui.view === 'create'" class="screen create">
      <button class="back" @click="ui.goHome">← Volver</button>
      <div class="section-head narrow">
        <p class="eyebrow">Nueva partida</p>
        <h1 class="display">Monta la <span class="acid">mesa.</span></h1>
      </div>
      <div class="create-layout">
        <div class="panel">
          <label class="field" for="create-alias">
            <span>Tu alias (anfitrión)</span>
            <input id="create-alias" v-model="ui.form.alias" class="input" maxlength="16" placeholder="Ej: La Tía del Tupper" />
          </label>
          <div class="field">
            <span>Modo de juego</span>
            <div class="mode-cards">
              <button class="mode-card" :class="{ selected: ui.createMode === 'familiar' }" @click="ui.createMode = 'familiar'">
                <span class="mode-emoji">🧸</span><strong>Familiar</strong><small>Absurdo para todos los públicos.</small>
              </button>
              <button class="mode-card adult" :class="{ selected: ui.createMode === 'adult' }" @click="ui.createMode = 'adult'">
                <span class="mode-emoji">🔞</span><strong>Adulto +18</strong><small>Humor picante. Solo mayores.</small>
              </button>
              <button class="mode-card chaos" :class="{ selected: ui.createMode === 'chaos' }" @click="ui.createMode = 'chaos'">
                <span class="mode-emoji">🌀</span><strong>Caos</strong><small>Reglas raras, risas peores.</small>
              </button>
            </div>
          </div>
          <div v-if="ui.createMode === 'adult'" class="adult-warning">
            <strong>🔞 Modo Adulto (+18)</strong>
            <p>Solo para personas mayores de 18 años. Cada participante deberá aceptar el aviso antes de jugar.</p>
            <label class="check" for="create-adult-confirmed"><input id="create-adult-confirmed" type="checkbox" v-model="ui.createAdultConfirmed" /> <span>Confirmo que esta partida es para mayores de 18.</span></label>
          </div>
          <div class="sliders">
            <p class="muted-note deck-hint" v-if="ui.deckForMode">Mazo {{ ({ familiar: 'Familiar', adult: 'Adulto', chaos: 'Caos' } as Record<string, string>)[ui.createMode] }}: {{ ui.deckForMode.questions }} unidades publicadas. Los límites se ajustan a lo que el mazo puede ofrecer.</p>
            <p class="muted-note deck-hint" v-else-if="ui.bootPhase === 'failed'">No se pudo cargar el tamaño del mazo (sin conexión con el servidor). Se reintentará automáticamente. <button class="link-btn" type="button" @click="ui.retryConnection">Reintentar ahora</button></p>
            <p class="muted-note deck-hint" v-else-if="ui.bootPhase === 'waking' || ui.bootPhase === 'connecting'">Despertando el servidor para cargar el mazo…</p>
            <p class="muted-note deck-hint" v-else>Cargando tamaño del mazo…</p>
            <p v-if="ui.deckForMode && ui.deckForMode.questions === 0" class="muted-note deck-hint">⚠️ Sin unidades publicadas para este modo: publica desde Content Studio antes de jugar.</p>
            <label class="field" for="create-max-players">
              <div class="field-row"><span>Máx. jugadores</span><strong class="value">{{ ui.form.maxPlayers }}</strong></div>
              <input id="create-max-players" type="range" min="2" max="10" v-model.number="ui.form.maxPlayers" class="range" />
            </label>
            <label class="field" for="create-rounds">
              <div class="field-row"><span>Rondas</span><strong class="value">{{ ui.form.rounds }}</strong></div>
              <input id="create-rounds" type="range" min="1" :max="ui.maxRounds" v-model.number="ui.form.rounds" class="range" />
            </label>
            <label class="field" for="create-answer-seconds">
              <div class="field-row"><span>Tiempo para responder</span><strong class="value">{{ ui.form.answerSeconds }}s</strong></div>
              <input id="create-answer-seconds" type="range" min="15" max="90" step="5" v-model.number="ui.form.answerSeconds" class="range" />
            </label>
            <label class="field" for="create-vote-seconds">
              <div class="field-row"><span>Tiempo para votar</span><strong class="value">{{ ui.form.voteSeconds }}s</strong></div>
              <input id="create-vote-seconds" type="range" min="10" max="45" step="5" v-model.number="ui.form.voteSeconds" class="range" />
            </label>
          </div>
          <button class="cta big full-mobile" :disabled="ui.loading || !ui.form.alias.trim()" @click="ui.createRoom">
            {{ ui.loading ? 'Creando sala…' : 'Crear sala' }}
          </button>
        </div>
      </div>
    </main>

    </template>
