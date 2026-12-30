import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import type { TgogoDatabase } from './db.js';
import { createHealthRouter } from './routes/health.js';
import { createLeaderboardRouter } from './routes/leaderboard.js';
import { createPlayersRouter } from './routes/players.js';

export interface CreateAppOptions {
  corsOrigin?: string;
  staticDir?: string;
}

function buildCorsOrigin(corsOrigin: string): boolean | string | string[] {
  const trimmed = corsOrigin.trim();
  if (!trimmed || trimmed === '*') {
    return true;
  }
  const list = trimmed
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return list.length === 1 ? (list[0] ?? true) : list;
}

interface HttpError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
}

/**
 * Factory Express testable sans ouvrir de port réseau.
 */
export function createApp(db: TgogoDatabase, options: CreateAppOptions = {}): Express {
  const app = express();
  const corsOrigin = options.corsOrigin ?? process.env.CORS_ORIGIN ?? '*';
  const staticDir = options.staticDir ?? process.env.STATIC_DIR;

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      // Autorise l'overlay satellite Esri 2D, les polices Google Fonts et les assets Vite si servi en tout-en-un
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin: buildCorsOrigin(corsOrigin),
      methods: ['GET', 'POST', 'PUT', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'X-Player-Id', 'X-Player-Token'],
      maxAge: 86_400,
    })
  );

  app.use(
    '/api',
    rateLimit({
      windowMs: 60 * 1000,
      limit: 120,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      message: { error: 'Trop de requêtes API. Ralentissez un instant.' },
    })
  );

  app.use(express.json({ limit: '32kb' }));

  app.use('/api', createHealthRouter(db));
  app.use('/api', createPlayersRouter(db));
  app.use('/api', createLeaderboardRouter(db));

  // 404 JSON propre pour toute route /api inconnue
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Route API introuvable' });
  });

  // Service optionnel des fichiers statiques SPA (déploiement tout-en-un ou derrière Caddy)
  if (staticDir) {
    const resolvedStatic = path.resolve(staticDir);
    const indexHtml = path.join(resolvedStatic, 'index.html');
    if (fs.existsSync(resolvedStatic)) {
      app.use(
        express.static(resolvedStatic, {
          maxAge: '1h',
          index: 'index.html',
        })
      );
      if (fs.existsSync(indexHtml)) {
        app.get(/^\/(?!api(?:\/|$)).*/, (_req, res) => {
          res.sendFile(indexHtml);
        });
      }
    }
  }

  // Gestionnaire d'erreurs global (payload trop volumineux, JSON malformé, erreur interne)
  app.use((err: HttpError, _req: Request, res: Response, _next: NextFunction) => {
    if (err.type === 'entity.too.large' || err.status === 413) {
      res.status(413).json({ error: 'Charge utile trop volumineuse (max 32 Ko)' });
      return;
    }
    if (err instanceof SyntaxError && err.status === 400) {
      res.status(400).json({ error: 'JSON malformé' });
      return;
    }
    const status = err.statusCode ?? err.status ?? 500;
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: status >= 500 ? 'Erreur interne du serveur' : err.message,
    });
  });

  return app;
}
