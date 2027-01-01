import { buildApp, type BuiltApp } from '../src/app.ts';
import type { MongoStudioStore } from '../src/db/store.js';
import { MatchService } from '../src/services/match-service.js';
import type { ServerConfig } from '../src/config.ts';
import { openTestStores } from './mongo-test.ts';

export interface SeedDeckContext {
  studioStore: MongoStudioStore;
  matchService: MatchService;
}

/**
 * Siempre publica el contenido ANTES del warm-up de `buildApp`.
 *
 * `buildApp` inicializa los mazos al arrancar y expone `decksReady`; si el
 * test publica después, las conexiones WebSocket se quedan colgadas en el
 * hook de "not ready" aunque el contenido ya exista para el MatchService.
 * Esta helper siembra la BD con una conexión directa, cierra esa conexión y
 * solo entonces construye la app para que el warm-up vea los mazos publicados.
 */
export async function buildAppWithDecks(
  config: ServerConfig,
  seed: (ctx: SeedDeckContext) => Promise<void>,
): Promise<BuiltApp> {
  const direct = await openTestStores(config.mongodbUri, config.mongodbDb);
  try {
    const matchService = new MatchService(direct.gameStore, [], {});
    await seed({ studioStore: direct.studioStore, matchService });
  } finally {
    await direct.mongo.close();
  }
  return buildApp(config);
}
