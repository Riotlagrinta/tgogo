import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { LeaderboardSubmitRequestSchema, type LeaderboardSubmitRequest } from '../schemas.js';

export interface AntiCheatValidationResult {
  ok: boolean;
  reasons: string[];
}

const MAX_SCORE_FCFA = 500_000;
const MAX_FCFA_PER_SEC = 600;
const MAX_COMBO = 100;

/**
 * Vérifie la cohérence métier des scores Rush / Carrière afin de bloquer les soumissions truquées.
 */
export function validateScorePlausibility(input: LeaderboardSubmitRequest): AntiCheatValidationResult {
  const reasons: string[] = [];

  if (input.durationSec < 10 || input.durationSec > 600) {
    reasons.push('Durée de session hors plage autorisée (10s..600s)');
  }

  if (input.scoreFcfa > MAX_SCORE_FCFA) {
    reasons.push(`Score (${input.scoreFcfa} FCFA) supérieur au plafond absolu (${MAX_SCORE_FCFA} FCFA)`);
  }

  if (input.durationSec > 0 && input.scoreFcfa / input.durationSec > MAX_FCFA_PER_SEC) {
    reasons.push(
      `Rythme de gain (${Math.round(input.scoreFcfa / input.durationSec)} FCFA/s) supérieur au plafond (${MAX_FCFA_PER_SEC} FCFA/s)`
    );
  }

  const maxDeliveries = Math.ceil(input.durationSec / 4) + 2;
  if (input.deliveries > maxDeliveries) {
    reasons.push(`Nombre de livraisons (${input.deliveries}) incohérent pour ${input.durationSec}s`);
  }

  const maxCombo = Math.min(MAX_COMBO, Math.max(5, input.deliveries + 5));
  if (input.bestCombo > maxCombo) {
    reasons.push(`Combo (${input.bestCombo}) incohérent pour ${input.deliveries} livraisons`);
  }

  const maxScoreFcfa = input.deliveries * 15_000 + input.bestCombo * 1_500 + 6_000;
  if (input.scoreFcfa > maxScoreFcfa) {
    reasons.push(
      `Score (${input.scoreFcfa} FCFA) supérieur au plafond cohérent (${maxScoreFcfa} FCFA)`
    );
  }

  return {
    ok: reasons.length === 0,
    reasons,
  };
}

/**
 * Middleware Express validant d'abord la structure Zod (400) puis la cohérence anti-triche (422).
 * Attache le corps validé sur `res.locals.leaderboardPayload`.
 */
export function createAntiCheatMiddleware(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = LeaderboardSubmitRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Charge utile de score invalide',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const check = validateScorePlausibility(parsed.data);
    if (!check.ok) {
      res.status(422).json({
        error: 'Score rejeté par la vérification anti-triche',
        code: 'ANTI_CHEAT_REJECTED',
        reasons: check.reasons,
      });
      return;
    }

    res.locals.leaderboardPayload = parsed.data;
    next();
  };
}
