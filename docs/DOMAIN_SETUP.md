# Dominio público

Estado actual (2026-12-30): la URL canónica pública es `https://caosenlamesa.vercel.app` (`VITE_SITE_URL` configurada en Vercel Production). `https://questions-web-zeta.vercel.app` permanece en el proyecto Vercel con redirect permanente (308) a la canónica.

Objetivo futuro opcional: servir también en un dominio propio (p. ej. `caosenlamesa.app`) manteniendo los alias `.vercel.app` funcionando.

## Punto único de cambio

- **`VITE_SITE_URL`** (variable de entorno de build/web): define la URL canónica pública **sin barra final**.
  - Se usa en: `apps/web/src/config.ts` (`appConfig.siteUrl`) → enlaces de invitación/compartir/QR/resultado; y en `apps/web/vite.config.ts` → meta OG/Twitter/canonical del HTML (`%SITE_URL%`).
- Valor por defecto en código: `https://caosenlamesa.vercel.app`.
- Para cambiar de dominio: **solo** actualizar `VITE_SITE_URL` en Vercel (y en `.env` local si se quiere) y redesplegar. No hay que tocar código.

## Pasos para un dominio propio futuro (no ejecutados)

1. **Comprar/poseer el dominio** (ej. `caosenlamesa.app`) en el registrador.
2. **Vercel (web, proyecto `questions-web`):**
   - Settings → Domains → añadir `caosenlamesa.app` y `www.caosenlamesa.app`.
   - Vercel indicará los registros DNS requeridos (A/ALIAS o CNAME según apex/www).
3. **DNS (en el registrador):**
   - Crear los registros que pida Vercel (típico: `A`/`ALIAS` para apex, `CNAME` para `www` → `cname.vercel-dns.com`).
   - Mantener TTL razonable.
4. **Redirección / convivencia:**
   - Marcar `caosenlamesa.app` (o el elegido) como dominio primario en Vercel.
   - Dejar `caosenlamesa.vercel.app` y `questions-web-zeta.vercel.app` activos/redirigidos: no borrar alias `.vercel.app` hasta confirmar.
5. **Actualizar canónica:**
   - En Vercel env vars (Production/Preview según se quiera): `VITE_SITE_URL=https://caosenlamesa.app`.
   - Redesplegar web.
6. **Backend CORS/origen (solo si cambia el origen web):**
   - Si el front pasa a servirse desde el nuevo dominio, añadir ese origen a la lista de orígenes permitidos del server (`ALLOWED_ORIGINS`/config) en Render. No cambiar nada más.

## OG / previa social (estado actual)

- Meta OG/Twitter **genéricas y seguras** en `index.html` (imagen `public/brand/og-image.png`, título/descripción de marca). No filtran alias, código ni datos de sala.
- Los enlaces de unión `/#/join/CODE` son una SPA: WhatsApp/Telegram leen el HTML estático, por lo que verán la **misma previa genérica** (seguro, sin fugas). Esto es intencional.
- **Mejora futura (no hecha):** si se quiere previa específica por sala (p. ej. “Te invitan a una mesa”), usar prerender/edge function que inyecte meta por ruta **sin** exponer alias ni estado interno. Requiere decidir proveedor (Vercel Edge/Function) y mantener la regla de no filtrar datos.

## Compartir / QR (estado actual)

- Compartir usa Web Share API cuando existe; fallback a copiar enlace.
- WhatsApp abre con texto prellenado.
- QR generado en cliente (`apps/web/src/qr.ts`), sin servicios externos.
- Resultado compartible como imagen canvas (cliente), descargable/compartible.
