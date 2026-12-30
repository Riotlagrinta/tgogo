import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { PlayerRow, TgogoDatabase } from '../db.js';
import { PlayerIdSchema } from '../schemas.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      playerId?: string;
      player?: PlayerRow;
    }
  }
}

const TOKEN_HEX_REGEX = /^[0-9a-fA-F]{64}$/;

/** Calcule le condensat SHA-256 hexadécimal d'un jeton joueur */
export function hashPlayerToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Génère un identifiant joueur et un jeton aléatoire de 32 octets (64 caractères hex) */
export function generatePlayerCredentials(): {
  playerId: string;
  playerToken: string;
  tokenHash: string;
} {
  const playerId = `tg_${crypto.randomBytes(8).toString('hex')}`;
  const playerToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashPlayerToken(playerToken);
  return { playerId, playerToken, tokenHash };
}

/** Comparaison à temps constant sur deux condensats SHA-256 hexadécimaux */
export function verifyTokenHashConstantTime(token: string, storedHexHash: string): boolean {
  const computedHex = hashPlayerToken(token);
  if (computedHex.length !== 64 || storedHexHash.length !== 64) {
    return false;
  }
  const computedBuf = Buffer.from(computedHex, 'hex');
  const storedBuf = Buffer.from(storedHexHash, 'hex');
  if (computedBuf.length !== 32 || storedBuf.length !== 32) {
    return false;
  }
  return crypto.timingSafeEqual(computedBuf, storedBuf);
}

/**
 * Middleware d'authentification joueur par en-têtes `X-Player-Id` + `X-Player-Token`.
 * Protège contre l'IDOR et les attaques temporelles (crypto.timingSafeEqual).
 */
export function createAuthMiddleware(db: TgogoDatabase): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const rawPlayerId = req.header('X-Player-Id')?.trim();
    const rawToken = req.header('X-Player-Token')?.trim();

    if (!rawPlayerId || !rawToken) {
      res.status(401).json({
        error: 'Authentification requise (en-têtes X-Player-Id et X-Player-Token)',
      });
      return;
    }

    const parsedId = PlayerIdSchema.safeParse(rawPlayerId);
    if (!parsedId.success || !TOKEN_HEX_REGEX.test(rawToken)) {
      res.status(401).json({ error: 'Identifiants joueur invalides' });
      return;
    }

    const player = db.getPlayerById(parsedId.data);
    if (!player) {
      res.status(401).json({ error: 'Identifiants joueur invalides' });
      return;
    }

    if (!verifyTokenHashConstantTime(rawToken, player.token_hash)) {
      res.status(401).json({ error: 'Identifiants joueur invalides' });
      return;
    }

    req.playerId = player.id;
    req.player = player;
    next();
  };
}
