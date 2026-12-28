import { buildAppDeferred } from './app.js';
import { loadConfig } from './config.js';

async function main() {
  const config = loadConfig();
  const server = await buildAppDeferred(config);

  const close = async (signal: string) => {
    server.app.log.info({ signal }, 'shutting down');
    await server.app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void close('SIGINT'));
  process.on('SIGTERM', () => void close('SIGTERM'));

  // El puerto abre antes de Mongo/reconcile/resume/decks. /live es liveness
  // y responde de inmediato; /ready es readiness y pasa a 200 al terminar.
  await server.app.listen({ host: config.host, port: config.port });
  server.app.log.info(
    { host: config.host, port: config.port },
    'server listening: /live liveness and /ready readiness are available',
  );

  void server.start()
    .then(() => {
      server.app.log.info('ready: initialization complete; /ready is available');
    })
    .catch((err) => {
      server.app.log.error({ err }, 'startup failed: /live remains available, /ready returns 503');
    });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});