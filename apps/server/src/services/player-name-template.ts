export const PLAYER_NAME_TOKEN = '{jugador}';

export interface TemplatePlayer {
  playerId: string;
  alias: string;
  active: boolean;
}

export interface RenderPlayerNameTemplateInput {
  text: string;
  players: TemplatePlayer[];
  /** Player ids already used as protagonist in previous template rounds. */
  usedProtagonistPlayerIds: readonly string[];
  /** Returns [0,1) like Math.random; used only when a choice is needed. */
  rng: () => number;
}

export interface RenderPlayerNameTemplateResult {
  text: string;
  /** The chosen protagonist, or null when the template has no player token. */
  protagonistPlayerId: string | null;
}

function safeAlias(alias: string): string {
  // Alias is already validated server-side; normalize defensively as plain text.
  const normalized = alias.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return normalized || 'Alguien';
}

function pickProtagonist(
  players: TemplatePlayer[],
  usedProtagonistPlayerIds: readonly string[],
  rng: () => number,
): TemplatePlayer | null {
  const active = players.filter((p) => p.active);
  const pool = active.length > 0 ? active : players;
  if (pool.length === 0) return null;

  const used = new Set(usedProtagonistPlayerIds);
  const fresh = pool.filter((p) => !used.has(p.playerId));
  const candidates = fresh.length > 0 ? fresh : pool;

  if (candidates.length === 1) {
    // Keep RNG sequence stable with "pick one of N" behavior? No random draw needed.
    return candidates[0] ?? null;
  }

  const raw = rng();
  const r = Number.isFinite(raw) && raw >= 0 && raw < 1 ? raw : 0;
  const idx = Math.floor(r * candidates.length);
  return candidates[Math.max(0, Math.min(candidates.length - 1, idx))] ?? candidates[0] ?? null;
}

/**
 * Replaces `{jugador}` placeholders in question text with a room player's alias.
 *
 * - Server-authoritative: the client never receives the unresolved template.
 * - No protagonist repetition when there are alternatives.
 * - Literal string replacement (no regex) so alias text is treated as plain text.
 */
export function renderPlayerNameTemplate(
  input: RenderPlayerNameTemplateInput,
): RenderPlayerNameTemplateResult {
  if (!input.text.includes(PLAYER_NAME_TOKEN)) {
    return { text: input.text, protagonistPlayerId: null };
  }

  const protagonist = pickProtagonist(input.players, input.usedProtagonistPlayerIds, input.rng);
  if (!protagonist) {
    // No known players: keep text stable rather than breaking the round.
    return { text: input.text.split(PLAYER_NAME_TOKEN).join('Alguien'), protagonistPlayerId: null };
  }

  return {
    text: input.text.split(PLAYER_NAME_TOKEN).join(safeAlias(protagonist.alias)),
    protagonistPlayerId: protagonist.playerId,
  };
}
