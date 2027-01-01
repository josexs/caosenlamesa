import { ref } from 'vue';
import { appConfig } from '../config';
import { RoomSocket } from '../ws';
import { fetchReady } from '../health';
import { HEALTH_TIMEOUT_MS, bootDiagnosticCode, createBackendBoot, createWarmup, reconcileBootPhaseOnStatus } from '../connection';
import { ClockSync } from '../server-clock';
import { LivenessWatchdog } from '../liveness';

export type BootPhase = 'connecting' | 'waking' | 'ready' | 'failed';

export function useWebSocket(requestId: () => string) {
  const connected = ref(false);
  const bootPhase = ref<BootPhase>('connecting');
  const bootErrorCode = ref<string | null>(null);
  let bootAutoRetryTimer: number | null = null;
  const bootAttempts = ref(0);
  let bootStartedAt = 0;
  const BOOT_AUTO_RETRY_MS = [3000, 5000, 8000, 13000, 20000];

  const socket = new RoomSocket();
  const liveness = new LivenessWatchdog({
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (id) => window.clearTimeout(id),
    onDead: () => socket.drop(),
  });
  const clockSync = new ClockSync({
    send: (message) => {
      const sent = socket.send(message);
      if (sent) liveness.expectResponse();
      return sent;
    },
    now: () => Date.now(),
    mono: () => performance.now(),
    requestId,
  });
  let clockPingTimer: number | null = null;

  const backendBoot = createBackendBoot({
    probe: (remainingMs) => fetchReady(appConfig.apiUrl, Math.min(HEALTH_TIMEOUT_MS, remainingMs)),
    connect: () => socket.connect(),
    onPhase: (p) => { if (bootPhase.value === 'connecting') bootPhase.value = p; },
  });

  const warmBackendOnce = createWarmup(() => fetchReady(appConfig.apiUrl, HEALTH_TIMEOUT_MS));

  function clearBootAutoRetry() {
    if (bootAutoRetryTimer !== null) { clearTimeout(bootAutoRetryTimer); bootAutoRetryTimer = null; }
  }
  function hasBootAutoRetry() { return bootAutoRetryTimer !== null; }
  function setBootAutoRetry(fn: () => void, delay: number) { bootAutoRetryTimer = window.setTimeout(fn, delay); }
  function markBootStarted() { if (bootStartedAt === 0) bootStartedAt = Date.now(); bootAttempts.value += 1; }
  function resetBootSuccess() { bootPhase.value = 'ready'; connected.value = true; bootErrorCode.value = null; bootAttempts.value = 0; bootStartedAt = 0; clearBootAutoRetry(); }
  function markBootFailure() {
    connected.value = false;
    bootErrorCode.value = bootDiagnosticCode(bootAttempts.value, Date.now() - bootStartedAt);
    return !backendBoot.ready;
  }
  function noteConnected(online: boolean) {
    connected.value = online;
    if (online) bootPhase.value = reconcileBootPhaseOnStatus(bootPhase.value, true);
  }
  function startClockPing() {
    if (clockPingTimer !== null) return;
    clockPingTimer = window.setInterval(() => clockSync.ping(), 25_000);
  }
  function stopClockPing() {
    if (clockPingTimer !== null) { window.clearInterval(clockPingTimer); clockPingTimer = null; }
  }

  return {
    socket, liveness, clockSync, backendBoot,
    connected, bootPhase, bootErrorCode, bootAttempts,
    BOOT_AUTO_RETRY_MS,
    warmBackendOnce, clearBootAutoRetry, hasBootAutoRetry, setBootAutoRetry,
    markBootStarted, resetBootSuccess, markBootFailure, noteConnected,
    startClockPing, stopClockPing,
  };
}
