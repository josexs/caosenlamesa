import { appConfig } from './config';

export interface HealthResponse {
  status: string;
  ready: boolean;
  service: string;
  timestamp: string;
  checks?: {
    db?: string;
    mongo?: { version?: string };
  };
  init?: {
    decksReady?: boolean;
    decksCount?: number;
    error?: string | null;
    phases?: Array<{ name: string; durationMs: number }>;
  };
}

/**
 * Sondeo de READINESS (/ready), no de liveness: espera a que Mongo esté
 * conectado y los mazos estén cargados antes de abrir el WebSocket.
 * Una respuesta no OK se rechaza para que el boot no conecte a media
 * inicialización. Nunca se usa caché: el probe debe despertar Render.
 */
export async function fetchReady(apiUrl = appConfig.apiUrl, timeoutMs = 10_000): Promise<HealthResponse> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${apiUrl}/ready`, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`Readiness check failed: ${res.status}`);
    }
    return (await res.json()) as HealthResponse;
  } finally {
    clearTimeout(timer);
  }
}