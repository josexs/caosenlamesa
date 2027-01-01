import crypto from 'node:crypto';
import type { Db } from 'mongodb';

/**
 * CAOS-7: analítica de embudo de salas con eventos anónimos.
 *
 * Privacidad (invariante): los documentos NO contienen alias, código de sala,
 * playerId, sessionId, IP ni ningún identificador de persona/sala. Solo el
 * tipo de evento y su marca temporal. No se guarda payload libre.
 *
 * Eventos del embudo (crear -> unir -> iniciar -> terminar; abandonar es lateral):
 * - room_created: se creó una sala.
 * - player_joined: un jugador se unió a una sala.
 * - match_started: se inició una partida (incluye revancha).
 * - match_finished: una partida terminó.
 * - player_left: un jugador abandonó la sala de forma explícita.
 */
export const ROOM_FUNNEL_EVENTS = [
  'room_created',
  'player_joined',
  'match_started',
  'match_finished',
  'player_left',
] as const;

export type RoomFunnelEventName = (typeof ROOM_FUNNEL_EVENTS)[number];

export interface AnalyticsEventDoc {
  _id: string;
  event: RoomFunnelEventName;
  /** Marca temporal ISO (UTC). */
  at: string;
  /** Día UTC YYYY-MM-DD, para agregación barata. */
  day: string;
}

export interface RoomFunnelCounts {
  room_created: number;
  player_joined: number;
  match_started: number;
  match_finished: number;
  player_left: number;
}

export interface RoomFunnelDayRow extends RoomFunnelCounts {
  day: string;
}

export interface RoomFunnelOverview {
  from: string | null;
  to: string;
  totals: RoomFunnelCounts;
  /** Serie diaria ordenada ascendente por día UTC. */
  days: RoomFunnelDayRow[];
}

const DAY_MS = 86_400_000;

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function emptyCounts(): RoomFunnelCounts {
  return {
    room_created: 0,
    player_joined: 0,
    match_started: 0,
    match_finished: 0,
    player_left: 0,
  };
}

function isEventName(value: unknown): value is RoomFunnelEventName {
  return typeof value === 'string' && (ROOM_FUNNEL_EVENTS as readonly string[]).includes(value);
}

function normalizeRange(from: Date | null, to: Date): { from: Date | null; to: Date } {
  if (!from) return { from: null, to };
  return from.getTime() <= to.getTime() ? { from, to } : { from: to, to: from };
}

/** Rango [from, to) en días naturales UTC; `from=null` = todo el histórico. */
export function resolveFunnelRange(
  period: '7d' | '30d' | '90d' | 'all',
  now: Date = new Date(),
): { from: Date | null; to: Date } {
  const to = new Date(now.getTime());
  if (period === 'all') return { from: null, to };
  const days = period === '7d' ? 7 : period === '90d' ? 90 : 30;
  return { from: new Date(to.getTime() - days * DAY_MS), to };
}

export class AnalyticsService {
  constructor(private db: Db) {}

  private collection() {
    return this.db.collection<AnalyticsEventDoc>('analytics_events');
  }

  async ensureIndexes(): Promise<void> {
    await this.collection().createIndex({ day: 1, event: 1 });
    await this.collection().createIndex({ at: 1 });
  }

  /**
   * Registra un evento anónimo. Solo acepta el nombre del evento: no hay
   * parámetro para alias/código ni ningún identificador.
   */
  async record(event: RoomFunnelEventName, now: Date = new Date()): Promise<void> {
    if (!isEventName(event)) throw new Error(`Evento de analítica desconocido: ${String(event)}`);
    const at = now.toISOString();
    const doc: AnalyticsEventDoc = {
      _id: crypto.randomUUID(),
      event,
      at,
      day: isoDay(now),
    };
    await this.collection().insertOne(doc);
  }

  /** Agrega el embudo por evento y por día dentro del rango [from, to). */
  async getRoomFunnelOverview(from: Date | null, to: Date): Promise<RoomFunnelOverview> {
    const range = normalizeRange(from, to);
    const match: Record<string, unknown> = { at: { $lt: range.to.toISOString() } };
    if (range.from) (match.at as Record<string, unknown>).$gte = range.from.toISOString();

    const rows = await this.collection().aggregate<{
      _id: { day: string; event: RoomFunnelEventName };
      count: number;
    }>([
      { $match: match },
      { $group: { _id: { day: '$day', event: '$event' }, count: { $sum: 1 } } },
      { $sort: { '_id.day': 1 } },
    ]).toArray();

    const totals = emptyCounts();
    const byDay = new Map<string, RoomFunnelDayRow>();
    for (const row of rows) {
      const day = row._id?.day;
      const event = row._id?.event;
      const count = typeof row.count === 'number' ? row.count : 0;
      if (typeof day !== 'string' || !isEventName(event)) continue;
      totals[event] += count;
      const entry = byDay.get(day) ?? { day, ...emptyCounts() };
      entry[event] += count;
      byDay.set(day, entry);
    }

    return {
      from: range.from ? range.from.toISOString() : null,
      to: range.to.toISOString(),
      totals,
      days: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
    };
  }
}

/** CSV simple (cabecera fija) para exportación admin. Sin identificadores. */
export function formatRoomFunnelCsv(overview: RoomFunnelOverview): string {
  const header = ['day', ...ROOM_FUNNEL_EVENTS].join(',');
  const lines = overview.days.map((row) =>
    [row.day, ...ROOM_FUNNEL_EVENTS.map((e) => String(row[e]))].join(','),
  );
  const totalLine = ['TOTAL', ...ROOM_FUNNEL_EVENTS.map((e) => String(overview.totals[e]))].join(',');
  return [header, ...lines, totalLine, ''].join('\n');
}

/**
 * Registro best-effort: la analítica nunca debe romper el flujo de juego.
 * Acepta solo el nombre del evento (sin identificadores).
 */
export async function safeRecordAnalyticsEvent(
  analytics: AnalyticsService | null | undefined,
  event: RoomFunnelEventName,
  log?: { warn: (obj: unknown, msg?: string) => void },
): Promise<void> {
  if (!analytics) return;
  try {
    await analytics.record(event);
  } catch (err) {
    log?.warn({ err, analyticsEvent: event }, 'analytics event record failed');
  }
}
