import { Router } from 'express';
import type { TgogoDatabase } from '../db.js';

const SERVER_VERSION = '1.0.0';

export function createHealthRouter(db: TgogoDatabase): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    const uptimeSec = Math.floor(process.uptime());
    try {
      const ok = db.ping();
      if (!ok) {
        res.status(503).json({
          ok: false,
          db: 'error',
          uptimeSec,
          version: SERVER_VERSION,
        });
        return;
      }
      res.status(200).json({
        ok: true,
        db: 'ok',
        uptimeSec,
        version: SERVER_VERSION,
      });
    } catch {
      res.status(503).json({
        ok: false,
        db: 'error',
        uptimeSec,
        version: SERVER_VERSION,
      });
    }
  });

  return router;
}
