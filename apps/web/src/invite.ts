/**
 * Enlace de invitación absoluto de una sala.
 *
 * Usa la URL canónica configurada (VITE_SITE_URL) para que compartir/QR/OG
 * apunten siempre al dominio público.
 */
export function inviteLink(siteUrl: string, code: string): string {
  let end = siteUrl.length;
  while (end > 0 && siteUrl[end - 1] === '/') end--;
  const base = siteUrl.slice(0, end);
  return `${base}/join/${encodeURIComponent(code)}`;
}

/** Texto de invitación (tono del juego, corto). */
export function inviteShareText(code: string, modeLabel: string, link: string): string {
  return `🃏 Mesa montada en Caos en la Mesa (${modeLabel}). Código: ${code}. Entra sin registro: ${link}`;
}

export function whatsappShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function resultShareText(winner: string, link: string): string {
  return `🏆 ${winner} se ha llevado la corona en Caos en la Mesa. ¿Te atreves? ${link}`;
}
