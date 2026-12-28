#!/usr/bin/env node
/**
 * E2E de Questions sobre el protocolo WebSocket real (sin navegador).
 *
 * Tres clientes WebSocket independientes juegan una partida completa contra
 * un servidor ya levantado: crean sala, entran, configuran, juegan, votan,
 * terminan, hacen revancha y prueban reconexión, duplicados y concurrencia.
 * Uso:
 *   node scripts/qa/e2e.mjs [--ws ws://127.0.0.1:3200/ws]
 *
 * No toca Atlas ni datos reales: está pensado para el servidor aislado
 * (`npm run qa`, que lo levanta en memoria). Sale con código 0 si todos
 * los pasos superan, 1 en caso contrario, e imprime informe paso a paso.
 */
const WS_URL = process.argv.includes('--ws')
  ? process.argv[process.argv.indexOf('--ws') + 1]
  : (process.env.QA_WS_URL ?? 'ws://127.0.0.1:3200/ws');

const results = [];
function safeLogText(value) {
  return Array.from(String(value), (char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f ? ' ' : char;
  }).join('');
}

function step(name, ok, detail = '') {
  results.push({ name, ok, detail });
  const safeName = safeLogText(name);
  const safeDetail = safeLogText(detail);
  console.log(`${ok ? 'PASO OK  ' : 'PASO FAIL'} ${safeName}${safeDetail ? ' — ' + safeDetail : ''}`);
}
function fail(name, detail) { step(name, false, detail); }

function connect(url) {
  const ws = new WebSocket(url);
  const messages = [];
  const waiters = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    messages.push(msg);
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].pred(msg)) { const resolve = waiters[i].res; waiters.splice(i, 1); resolve(msg); }
    }
  });
  const open = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', reject);
  });
  const next = (predicate, timeoutMs = 15000) => new Promise((resolve, reject) => {
    const found = messages.find((message) => predicate(message));
    if (found) return resolve(found);
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    waiters.push({
      pred: (message) => {
        if (!predicate(message)) return false;
        clearTimeout(timer);
        return true;
      },
      res: resolve,
    });
  });
  const send = (message) => ws.send(JSON.stringify(message));
  const last = (type) => [...messages].reverse().find((message) => message.type === type);
  return { ws, messages, open, next, send, last, close: () => ws.close() };
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function checkHealth() {
  try {
    const httpUrl = WS_URL.replace(/^ws/, 'http').replace(/\/ws$/, '/health');
    const response = await fetch(httpUrl);
    const body = await response.json();
    if (body.status === 'ok' && body.checks?.db === 'ok') {
      step('S1 salud del servidor', true, `mongo ${body.checks.mongo?.version ?? '?'}`);
      return true;
    }
    fail('S1 salud del servidor', JSON.stringify(body).slice(0, 120));
  } catch (error) {
    fail('S1 salud del servidor', String(error).slice(0, 120));
  }
  return false;
}

async function setupRoom(socks) {
  const [host, playerTwo, playerThree] = socks;
  const aliases = ['QaHost', 'QaP2', 'QaP3'];
  host.send({ v: '1.0', type: 'room.create', requestId: 'qa-c', payload: { alias: aliases[0], config: { rounds: 2, resultsSeconds: 5 } } });
  const created = await host.next((message) => message.type === 'room.created').catch(() => null);
  if (!created || created.payload.room.code.length !== 6) {
    fail('S2 crear sala', 'sin room.created');
    throw new Error('No se pudo crear la sala de QA.');
  }

  const code = created.payload.room.code;
  const tokens = [created.payload.session.sessionToken];
  const playerIds = [created.payload.session.playerId];
  step('S2 crear sala', true, `código ${code}`);

  for (let index = 1; index <= 2; index++) {
    socks[index].send({ v: '1.0', type: 'room.join', requestId: 'qa-j' + index, payload: { code, alias: aliases[index] } });
    const joined = await socks[index].next((message) => message.type === 'room.joined').catch(() => null);
    if (!joined) {
      fail('S3 entrar jugadores', aliases[index] + ' sin room.joined');
      throw new Error('No se pudieron incorporar todos los jugadores.');
    }
    tokens.push(joined.payload.session.sessionToken);
    playerIds.push(joined.payload.session.playerId);
  }

  await sleep(600);
  const lobby = host.last('room.state');
  const names = (lobby?.payload?.room?.players ?? []).map((player) => player.alias).sort().join(',');
  step('S3 entrar jugadores', names === 'QaHost,QaP2,QaP3', `lobby: ${names}`);
  const joinedBroadcasts = host.messages.filter((message) => message.type === 'room.player_joined').length;
  step('S4 actualizaciones en tiempo real', joinedBroadcasts >= 2, `${joinedBroadcasts} avisos player_joined en anfitrión`);

  host.send({ v: '1.0', type: 'room.update_config', requestId: 'qa-u1', payload: { roomCode: code, sessionToken: tokens[0], config: { rounds: 1, resultsSeconds: 3 } } });
  const seenConfig = await playerTwo.next((message) => (message.type === 'room.config_updated' || message.type === 'room.state') && message.payload?.room?.config?.rounds === 1).catch(() => null);
  step('S5 configurar partida', !!seenConfig && seenConfig.payload.room.config.resultsSeconds === 3, seenConfig ? `rounds=1 results=${seenConfig.payload.room.config.resultsSeconds}s visibles para P2` : 'P2 no vio el cambio');

  playerTwo.send({ v: '1.0', type: 'room.update_config', requestId: 'qa-u2', payload: { roomCode: code, sessionToken: tokens[1], config: { rounds: 2 } } });
  const rejectedGuest = await playerTwo.next((message) => message.type === 'room.error').catch(() => null);
  step('S6a invitado no configura', !!rejectedGuest && /UNAUTHORIZED/i.test(rejectedGuest.payload?.code ?? ''), rejectedGuest?.payload?.code ?? 'sin error');

  host.send({ v: '1.0', type: 'room.update_config', requestId: 'qa-u3', payload: { roomCode: code, sessionToken: tokens[0], config: { rounds: 99 } } });
  const rejectedConfig = await host.next((message) => message.type === 'room.error').catch(() => null);
  step('S6b config inválida rechazada', !!rejectedConfig, (rejectedConfig?.payload?.code ?? 'sin error') + ' (rechazo a nivel protocolo, sin requestId)');

  host.send({ v: '1.0', type: 'room.update_config', requestId: 'qa-u4', payload: { roomCode: code, sessionToken: tokens[0], config: { mode: 'adult' } } });
  const rejectedAdult = await host.next((message) => message.type === 'room.error' && (message.payload?.requestId === 'qa-u4' || message.requestId === 'qa-u4')).catch(() => null);
  step('S6c adulto sin confirmación rechazado', !!rejectedAdult && /18|confirm/i.test(rejectedAdult.payload?.message ?? ''), rejectedAdult?.payload?.code ?? 'sin error');

  return { socks, aliases, code, tokens, playerIds };
}

async function startRound(context) {
  const { socks, code, tokens } = context;
  const [host] = socks;
  host.send({ v: '1.0', type: 'match.start', requestId: 'qa-s', payload: { roomCode: code, sessionToken: tokens[0] } });
  const started = await host.next((message) => message.type === 'match.state' && message.payload?.match?.status === 'in_progress').catch(() => null);
  step('S7 iniciar partida', !!started, started ? `fase=${started.payload.match.round?.phase}` : 'sin match in_progress');

  for (const socket of socks) socket.send({ v: '1.0', type: 'match.get_state', requestId: 'qa-g', payload: { roomCode: code } });
  await sleep(900);

  const offered = socks.map((socket) => socket.last('match.state')?.payload?.match?.round?.offeredAnswers ?? []);
  const offeredOk = offered.every((options) => options.length === 6);
  const identical = offered.every((options) => JSON.stringify(options.map((answer) => answer.id)) === JSON.stringify(offered[0].map((answer) => answer.id)));
  const noAuthors = offered.flat().every((answer) => answer.id && answer.text && !('playerId' in answer) && !('alias' in answer));
  const handEmpty = socks.every((socket) => (socket.last('match.hand')?.payload?.hand ?? []).length === 0);
  step('S8 respuestas de la unidad', offeredOk && identical && noAuthors && handEmpty, `opciones=${offered.map((options) => options.length).join('/')} idénticas=${identical} manoVacía=${handEmpty}`);

  const submittedTexts = [];
  for (let index = 0; index < 3; index++) {
    const options = socks[index].last('match.state')?.payload?.match?.round?.offeredAnswers ?? [];
    const pick = options[index % Math.max(options.length, 1)];
    submittedTexts.push(pick?.text ?? '');
    socks[index].send({ v: '1.0', type: 'match.submit_answer', requestId: 'qa-a' + index, payload: { roomCode: code, sessionToken: tokens[index], kind: 'card', cardId: pick?.id } });
  }
  await sleep(1800);
  const voting = host.last('match.state');
  const revealed = voting?.payload?.match?.round?.revealedAnswers ?? [];
  const anonymous = revealed.length === 3 && revealed.every((answer) => answer.anonymousId && !('playerId' in answer) && !('alias' in answer));
  step('S9 respuestas y revelado anónimo', voting?.payload?.match?.round?.phase === 'voting' && anonymous, `reveladas=${revealed.length}`);
  return { revealed, submittedTexts };
}

async function castVotes(context, round) {
  const { socks, code, tokens, playerIds } = context;
  const { revealed, submittedTexts } = round;
  let selfRejected = 0;
  let validVotes = 0;

  for (let index = 0; index < 3; index++) {
    const ownIndex = revealed.findIndex((answer) => answer.text === submittedTexts[index]);
    const order = ownIndex >= 0 ? [ownIndex, ...[0, 1, 2].filter((candidate) => candidate !== ownIndex)] : [0, 1, 2];
    if (ownIndex >= 0) {
      socks[index].send({ v: '1.0', type: 'match.cast_vote', requestId: 'qa-self' + index, payload: { roomCode: code, sessionToken: tokens[index], anonymousAnswerId: revealed[ownIndex].anonymousId } });
      const error = await socks[index].next((message) => message.type === 'room.error').catch(() => null);
      if (error) selfRejected++;
    }

    for (const candidate of order) {
      if (candidate === ownIndex) continue;
      socks[index].send({ v: '1.0', type: 'match.cast_vote', requestId: 'qa-v' + index + candidate, payload: { roomCode: code, sessionToken: tokens[index], anonymousAnswerId: revealed[candidate].anonymousId } });
      await sleep(500);
      const current = socks[index].last('match.state');
      if ((current?.payload?.match?.round?.votedPlayerIds ?? []).includes(playerIds[index])) {
        validVotes++;
        break;
      }
    }
  }

  step('S10a auto-voto rechazado', selfRejected === 3, `rechazos=${selfRejected}/3`);
  step('S10b votos válidos', validVotes === 3, `${validVotes}/3 votaron`);

  socks[0].send({ v: '1.0', type: 'match.cast_vote', requestId: 'qa-dup', payload: { roomCode: code, sessionToken: tokens[0], anonymousAnswerId: revealed[0].anonymousId } });
  const duplicateError = await socks[0].next((message) => message.type === 'room.error').catch(() => null);
  step('S11 voto duplicado rechazado', !!duplicateError, duplicateError?.payload?.code ?? 'sin error');
}

async function verifyResultsAndRematch(context) {
  const { socks, code, tokens } = context;
  const [host, playerTwo] = socks;
  await sleep(1200);
  const resultViews = socks.map((socket) => socket.last('match.state')?.payload?.match);
  const allResults = resultViews.every((match) => match?.round?.phase === 'results' && match?.round?.result);
  const winnerIds = JSON.stringify(resultViews[0]?.round?.result?.winnerPlayerIds);
  const sameWinners = resultViews.every((match) => JSON.stringify(match?.round?.result?.winnerPlayerIds) === winnerIds);
  step('S12 resultados y puntuación', allResults && sameWinners, `ganadores=${winnerIds} puntos=${JSON.stringify(resultViews[0]?.round?.result?.pointsByPlayerId)}`);

  const finished = await host.next((message) => message.type === 'match.state' && message.payload?.match?.status === 'finished', 30000).catch(() => null);
  const oldId = finished?.payload?.match?.id;
  step('S13 final de partida', !!finished, oldId ? `id=${String(oldId).slice(0, 8)}…` : 'sin finished');

  playerTwo.send({ v: '1.0', type: 'match.rematch', requestId: 'qa-rx', payload: { roomCode: code, sessionToken: tokens[1] } });
  const rejectedRematch = await playerTwo.next((message) => message.type === 'room.error').catch(() => null);
  step('S14a revancha no-anfitrión rechazada', !!rejectedRematch && /UNAUTHORIZED|ROOM_NOT_AVAILABLE|INVALID_COMMAND/.test(rejectedRematch.payload?.code ?? ''), rejectedRematch?.payload?.code ?? 'sin error');

  host.send({ v: '1.0', type: 'match.rematch', requestId: 'qa-r1', payload: { roomCode: code, sessionToken: tokens[0] } });
  const rematch = await host.next((message) => message.type === 'match.state' && message.payload?.match?.status === 'in_progress' && message.payload?.match?.id !== oldId, 15000).catch(() => null);
  const cleanState = rematch && rematch.payload.match.currentRoundIndex === 0 && Object.values(rematch.payload.match.scoresByPlayerId ?? {}).every((score) => score === 0);
  step('S14b revancha del anfitrión', !!rematch && !!cleanState, rematch ? 'nuevo id, ronda 0, puntos a cero' : 'sin rematch');
  const stillValid = await playerTwo.next((message) => message.type === 'match.state' && message.payload?.match?.id === rematch?.payload?.match?.id, 8000).catch(() => null);
  step('S14c sesiones siguen válidas', !!stillValid, 'P2 ve la nueva partida');
  return rematch;
}

async function reconnectAndTestConcurrency(context, rematch) {
  const { socks, code, tokens, aliases } = context;
  const previousPlayerThree = socks[2];
  previousPlayerThree.close();
  await sleep(400);
  const reconnectedPlayer = connect(WS_URL);
  await reconnectedPlayer.open;
  socks[2] = reconnectedPlayer;
  reconnectedPlayer.send({ v: '1.0', type: 'room.reconnect', requestId: 'qa-re', payload: { roomCode: code, sessionToken: tokens[2] } });
  const rejoined = await reconnectedPlayer.next((message) => message.type === 'room.joined').catch(() => null);
  reconnectedPlayer.send({ v: '1.0', type: 'match.get_state', requestId: 'qa-g2', payload: { roomCode: code } });
  await sleep(800);
  const restoredView = reconnectedPlayer.last('match.state');
  step('S15 reconexión', !!rejoined && restoredView?.payload?.match?.id === rematch?.payload?.match?.id, 'P3 reconecta y ve la revancha');

  const options = reconnectedPlayer.last('match.state')?.payload?.match?.round?.offeredAnswers ?? [];
  const cardPayload = (index) => ({ roomCode: code, sessionToken: tokens[index], kind: 'card', cardId: options[index % Math.max(options.length, 1)]?.id });
  const freeTextPayload = (index, tag) => ({ roomCode: code, sessionToken: tokens[index], kind: 'free_text', text: 'respuesta extra de ' + aliases[index] + ' ' + tag });
  socks[0].send({ v: '1.0', type: 'match.submit_answer', requestId: 'qa-d1', payload: cardPayload(0) });
  socks[0].send({ v: '1.0', type: 'match.submit_answer', requestId: 'qa-d2', payload: cardPayload(0) });
  await Promise.all([0, 1].map(() => sleep(200)));
  await Promise.all([
    (async () => socks[1].send({ v: '1.0', type: 'match.submit_answer', requestId: 'qa-cc1', payload: freeTextPayload(1, 'c') }))(),
    (async () => socks[2].send({ v: '1.0', type: 'match.submit_answer', requestId: 'qa-cc2', payload: cardPayload(2) }))(),
  ]);
  await sleep(1500);
  const afterDuplicate = socks[0].last('match.state');
  const submitted = afterDuplicate?.payload?.match?.round?.submittedPlayerIds ?? [];
  const uniqueSubmitted = new Set(submitted).size;
  step('S16 duplicados y concurrencia', uniqueSubmitted === 3 && afterDuplicate?.payload?.match?.round?.phase === 'voting', `envíos únicos=${uniqueSubmitted}/3 fase=${afterDuplicate?.payload?.match?.round?.phase}`);
}

async function main() {
  if (!(await checkHealth())) {
    process.exitCode = 1;
    return;
  }

  const sockets = [connect(WS_URL), connect(WS_URL), connect(WS_URL)];
  try {
    for (const socket of sockets) await socket.open;
    const context = await setupRoom(sockets);
    const round = await startRound(context);
    await castVotes(context, round);
    const rematch = await verifyResultsAndRematch(context);
    await reconnectAndTestConcurrency(context, rematch);
  } finally {
    for (const socket of new Set(sockets)) {
      try { socket.close(); } catch { /* noop */ }
    }
  }

  const failed = results.filter((result) => !result.ok);
  console.log(`\nINFORME: ${results.length - failed.length}/${results.length} pasos superados${failed.length ? ' — FALLAN: ' + failed.map((result) => result.name).join(', ') : ''}.`);
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((error) => {
  console.error('E2E_ERROR', safeLogText(String(error)).slice(0, 200));
  process.exitCode = 1;
});
