#!/usr/bin/env node
/**
 * Simulador de jugadores para playtest.
 *
 * Conecta N bots a una sala existente como clientes WebSocket normales y
 * juega la partida completa: responden, votan y terminan. La partida la
 * empieza el humano desde el navegador.
 *
 *   npm run playtest:bots -- --room ABCDEF --bots 5 --profiles random,chaos,troll,conservative,varied --seed 42
 */
import { BotJoinError, SimBot } from './bot.js';
import { MAX_PLAYERS, assignProfiles, parseArgs, usage } from './config.js';

type BotConfig = ReturnType<typeof parseArgs>;
type BotRunResult =
  | { bot: SimBot; ok: true; finish: Awaited<ReturnType<SimBot['waitFinished']>> }
  | { bot: SimBot; ok: false; error: string };

interface StopState {
  stopping: boolean;
}

function log(alias: string, event: string, detail?: string): void {
  const stamp = new Date().toISOString().slice(11, 19);
  console.log(`[${stamp}] [${alias}] ${event}${detail ? ` — ${detail}` : ''}`);
}

function readConfig(): BotConfig | null {
  try {
    return parseArgs(process.argv.slice(2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === '__help__') {
      console.log(usage());
      process.exitCode = 0;
    } else {
      console.error(`Error: ${message}\n\n${usage()}`);
      process.exitCode = 1;
    }
    return null;
  }
}

function createBots(cfg: BotConfig): SimBot[] {
  const profiles = assignProfiles(cfg.botCount, cfg.profiles);
  console.log(`Sala: ${cfg.roomCode} · Bots solicitados: ${cfg.botCount} · Semilla: ${cfg.seed}`);
  console.log(`URL: ${cfg.url}${cfg.adultAccepted ? ' · +18 aceptado' : ''}`);
  profiles.forEach((profile, index) => console.log(`  - ${cfg.aliasPrefix}-${index + 1} (${profile})`));

  return profiles.map((profile, index) => new SimBot({
    url: cfg.url,
    roomCode: cfg.roomCode,
    alias: `${cfg.aliasPrefix}-${index + 1}`,
    profile,
    globalSeed: cfg.seed,
    botIndex: index,
    adultAccepted: cfg.adultAccepted,
    stay: cfg.stay,
    onEvent: log,
  }));
}

function createStopAll(bots: SimBot[], state: StopState): () => Promise<void> {
  return async () => {
    if (state.stopping) return;
    state.stopping = true;
    console.log('\nDeteniendo bots (salida limpia)…');
    await Promise.all(bots.map((bot) => bot.stop().catch(() => undefined)));
  };
}

function installSignalHandlers(stopAll: () => Promise<void>): void {
  process.on('SIGINT', () => {
    stopAll().then(() => process.exit(130)).catch((error: unknown) => {
      console.error('Error deteniendo bots:', error);
      process.exit(130);
    });
  });
  process.on('SIGTERM', () => {
    stopAll().then(() => process.exit(143)).catch((error: unknown) => {
      console.error('Error deteniendo bots:', error);
      process.exit(143);
    });
  });
}

async function joinBotsSequentially(bots: SimBot[], state: StopState): Promise<SimBot[]> {
  const active: SimBot[] = [];
  for (const bot of bots) {
    if (state.stopping) break;
    try {
      await bot.connect();
    } catch (error) {
      log(bot.alias, 'error', `sin conexión: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }

    try {
      await bot.join();
    } catch (error) {
      if (error instanceof BotJoinError && (error.code === 'ROOM_FULL' || error.code === 'ROOM_NOT_AVAILABLE')) {
        log(bot.alias, 'error', `la sala está llena (${error.code}); no entran más bots`);
        await bot.stop().catch(() => undefined);
        break;
      }
      log(bot.alias, 'error', `no pudo entrar: ${error instanceof Error ? error.message : String(error)}`);
      await bot.stop().catch(() => undefined);
      continue;
    }

    const info = bot.roomInfo;
    log(bot.alias, 'estado', `conectado e incorporado (${info?.players.length ?? '?'} / ${info?.maxPlayers ?? MAX_PLAYERS})`);
    active.push(bot);
    if (info && info.players.length >= info.maxPlayers) {
      console.log(`Sala llena (${info.players.length}/${info.maxPlayers}): no entran más bots.`);
      break;
    }
  }
  return active;
}

async function waitForBots(active: SimBot[]): Promise<BotRunResult[]> {
  return Promise.all(active.map(async (bot): Promise<BotRunResult> => {
    try {
      return { bot, ok: true, finish: await bot.waitFinished() };
    } catch (error) {
      return { bot, ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }));
}

function printSummary(results: BotRunResult[]): boolean {
  console.log('\n===== Resumen =====');
  let allOk = true;
  for (const result of results) {
    if (result.ok) {
      console.log(`  ${result.bot.alias} (${result.bot.profile}): ${result.finish.score} pts${result.finish.completed ? '' : ' (salida anticipada)'}`);
      if (!result.finish.completed) allOk = false;
    } else {
      console.log(`  ${result.bot.alias} (${result.bot.profile}): ERROR — ${result.error}`);
      allOk = false;
    }
  }

  const scored = results.filter((result): result is Extract<BotRunResult, { ok: true }> => result.ok);
  if (scored.length > 0) {
    const top = Math.max(...scored.map((result) => result.finish.score));
    const winners = scored.filter((result) => result.finish.score === top).map((result) => result.bot.alias);
    console.log(`Ganador(es) bot: ${winners.join(', ')} (${top} pts)`);
  }
  return allOk;
}

async function main(): Promise<number> {
  const cfg = readConfig();
  if (!cfg) return process.exitCode === 1 ? 1 : 0;

  const bots = createBots(cfg);
  const state: StopState = { stopping: false };
  const stopAll = createStopAll(bots, state);
  installSignalHandlers(stopAll);

  // Incorporación secuencial: respeta el máximo de la sala en vivo.
  const active = await joinBotsSequentially(bots, state);
  if (active.length === 0) {
    console.error('Ningún bot logró entrar en la sala.');
    return 1;
  }

  console.log(`\n${active.length} bot(s) en sala. Empieza la partida desde el navegador…\n`);
  const results = await waitForBots(active);
  const allOk = printSummary(results);

  if (cfg.stay) {
    console.log('\nBots en sala (modo --stay): pide la revancha desde el navegador. Ctrl+C para salir.');
    await new Promise(() => undefined);
  }

  await stopAll();
  return allOk ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(`Error fatal: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
