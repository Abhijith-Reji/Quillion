import { buildApp } from './app.js';
import { closePool } from './db/pool.js';
import { getEnv } from './config/env.js';
import { recoverStaleJobs, startBackgroundWorker, stopBackgroundWorker } from './services/worker.js';

async function main(): Promise<void> {
  const env = getEnv();
  const app = await buildApp();

  try {
    await recoverStaleJobs(app.log);
  } catch (err) {
    app.log.warn({ err }, 'Could not recover stale jobs at startup (DB may still be initializing)');
  }

  startBackgroundWorker(app.log);

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down Quillion API...');
    stopBackgroundWorker();
    await app.close();
    await closePool();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: env.PORT, host: env.HOST });
}

main().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
