import path from 'node:path';
import { createApp } from './app.js';
import { createDatabase } from './db.js';

const PORT = Number.parseInt(process.env.PORT ?? '8228', 10);
const DB_PATH = process.env.DB_PATH ?? path.resolve(process.cwd(), 'data', 'tgogo.db');
const STATIC_DIR = process.env.STATIC_DIR;
const CORS_ORIGIN = process.env.CORS_ORIGIN ?? '*';

const db = createDatabase(DB_PATH);
const app = createApp(db, {
  corsOrigin: CORS_ORIGIN,
  ...(STATIC_DIR ? { staticDir: STATIC_DIR } : {}),
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(
    `[tgogo-server] API prête sur http://0.0.0.0:${PORT} | DB=${DB_PATH}${STATIC_DIR ? ` | STATIC=${STATIC_DIR}` : ''}`
  );
});

let shuttingDown = false;
function gracefulShutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[tgogo-server] Signal ${signal} reçu, arrêt gracieux...`);

  const forceTimer = setTimeout(() => {
    console.error('[tgogo-server] Fermeture forcée après expiration du délai');
    process.exit(1);
  }, 8_000);
  forceTimer.unref();

  server.close(() => {
    try {
      db.close();
    } catch (err) {
      console.error('[tgogo-server] Erreur fermeture SQLite :', err);
    }
    clearTimeout(forceTimer);
    console.log('[tgogo-server] Arrêt propre terminé.');
    process.exit(0);
  });
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
