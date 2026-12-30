import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import type { TgogoDatabase } from '../db.js';
import { createAuthMiddleware, generatePlayerCredentials } from '../middleware/auth.js';
import {
  PlayerSaveSchema,
  RegisterPlayerRequestSchema,
  createDefaultServerSave,
} from '../schemas.js';

export function createPlayersRouter(db: TgogoDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  const registerLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 15,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: 'Trop d’inscriptions depuis cette adresse. Réessayez dans 15 minutes.',
    },
  });

  router.post('/players/register', registerLimiter, (req, res) => {
    const parsed = RegisterPlayerRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Pseudo invalide',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const { playerId, playerToken, tokenHash } = generatePlayerCredentials();
    const save = createDefaultServerSave(playerId, parsed.data.nickname);
    const nowIso = save.updatedAt;

    db.createPlayer({
      id: playerId,
      tokenHash,
      nickname: save.nickname,
      save,
      nowIso,
    });

    res.status(201).json({
      playerId,
      playerToken,
      save,
    });
  });

  router.get('/players/save', requireAuth, (req, res) => {
    const player = req.player;
    if (!player) {
      res.status(401).json({ error: 'Authentification requise' });
      return;
    }

    try {
      const parsedSave = PlayerSaveSchema.parse(JSON.parse(player.save_json));
      res.status(200).json({
        save: parsedSave,
        updatedAt: player.updated_at,
      });
    } catch {
      res.status(500).json({ error: 'Sauvegarde corrompue sur le serveur' });
    }
  });

  router.put(
    '/players/save',
    requireAuth,
    express.json({ limit: '32kb' }),
    (req, res) => {
      const playerId = req.playerId;
      if (!playerId) {
        res.status(401).json({ error: 'Authentification requise' });
        return;
      }

      const rawBody: unknown = req.body;
      const candidate =
        typeof rawBody === 'object' &&
        rawBody !== null &&
        'save' in rawBody &&
        typeof (rawBody as { save?: unknown }).save === 'object'
          ? (rawBody as { save: unknown }).save
          : rawBody;

      const parsed = PlayerSaveSchema.safeParse(candidate);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Sauvegarde invalide',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      // Protection anti-IDOR stricte : le playerId de la sauvegarde doit correspondre au jeton authentifié
      if (parsed.data.playerId !== playerId) {
        res.status(401).json({
          error: 'Identifiant joueur de la sauvegarde non autorisé',
        });
        return;
      }

      const updatedAt = new Date().toISOString();
      const saveToPersist = {
        ...parsed.data,
        playerId,
        updatedAt,
      };

      const updated = db.updatePlayerSave({
        id: playerId,
        nickname: saveToPersist.nickname,
        saveJson: JSON.stringify(saveToPersist),
        updatedAt,
      });

      if (!updated) {
        res.status(404).json({ error: 'Joueur introuvable' });
        return;
      }

      res.status(200).json({
        ok: true,
        updatedAt,
      });
    }
  );

  return router;
}
