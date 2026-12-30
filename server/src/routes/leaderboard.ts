import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import type { TgogoDatabase } from '../db.js';
import { createAntiCheatMiddleware } from '../middleware/antiCheat.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import {
  LeaderboardQuerySchema,
  type LeaderboardSubmitRequest,
  type VehicleId,
} from '../schemas.js';

export function createLeaderboardRouter(db: TgogoDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  const validateAntiCheat = createAntiCheatMiddleware();

  const submitLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 40,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: 'Trop de soumissions de score. Patientez quelques minutes.',
    },
  });

  router.get('/leaderboard', (req, res) => {
    const parsed = LeaderboardQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Paramètres de classement invalides',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const { mode, limit, vehicle, vehicleId } = parsed.data;
    let vehicleFilter: VehicleId | null = null;
    if (vehicle && vehicle !== 'all') {
      vehicleFilter = vehicle;
    } else if (vehicleId) {
      vehicleFilter = vehicleId;
    }

    const { entries, totalPlayers } = db.getLeaderboard({
      mode,
      limit,
      vehicleFilter,
    });

    res.status(200).json({
      mode,
      vehicle: vehicleFilter ?? 'all',
      entries,
      totalPlayers,
    });
  });

  router.post(
    '/leaderboard',
    requireAuth,
    submitLimiter,
    validateAntiCheat,
    (req, res) => {
      const playerId = req.playerId;
      const player = req.player;
      const payload = res.locals.leaderboardPayload as LeaderboardSubmitRequest | undefined;

      if (!playerId || !player || !payload) {
        res.status(401).json({ error: 'Authentification requise' });
        return;
      }

      const previousBest = db.getPersonalBestScore(playerId, payload.mode);
      const isPersonalBest = previousBest === null || payload.scoreFcfa > previousBest;
      const createdAt = new Date().toISOString();

      // Force le playerId issu du jeton authentifié (jamais celui du body)
      const entry = db.insertLeaderboardScore({
        playerId,
        nickname: payload.nickname ?? player.nickname,
        mode: payload.mode,
        scoreFcfa: payload.scoreFcfa,
        deliveries: payload.deliveries,
        bestCombo: payload.bestCombo,
        vehicleId: payload.vehicleId,
        durationSec: payload.durationSec,
        createdAt,
      });

      res.status(201).json({
        entry,
        rank: entry.rank,
        isPersonalBest,
      });
    }
  );

  return router;
}
