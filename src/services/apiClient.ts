/// <reference types="vite/client" />

import { z } from 'zod';
import {
  LeaderboardSubmitRequestSchema,
  PlayerSaveSchema,
} from '../shared/schemas';
import type {
  GameMode,
  LeaderboardEntry,
  LeaderboardSubmission,
  PlayerSave,
  VehicleId,
} from '../shared/types';

export const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';

const AUTH_STORAGE_KEY = 'tgogo_auth_v1';
const REQUEST_TIMEOUT_MS = 5000;

export interface PlayerAuth {
  playerId: string;
  playerToken: string;
}

const PlayerAuthSchema = z.object({
  playerId: z.string().min(4).max(64),
  playerToken: z.string().min(8).max(256),
});

const HealthResponseSchema = z.object({
  ok: z.boolean(),
  db: z.string().optional(),
  uptimeSec: z.number().optional(),
  version: z.string().optional(),
});

const RegisterResponseSchema = z.object({
  playerId: z.string().min(4),
  playerToken: z.string().min(8),
  save: PlayerSaveSchema,
});

const CloudSaveGetResponseSchema = z.object({
  save: PlayerSaveSchema,
  updatedAt: z.string(),
});

const CloudSavePutResponseSchema = z.object({
  ok: z.boolean(),
  updatedAt: z.string(),
});

const LeaderboardEntrySchema: z.ZodType<LeaderboardEntry> = z.object({
  id: z.number().int(),
  rank: z.number().int().positive(),
  playerId: z.string().min(1),
  nickname: z.string().min(1),
  mode: z.enum(['rush', 'career']),
  scoreFcfa: z.number().int().nonnegative(),
  deliveries: z.number().int().nonnegative(),
  bestCombo: z.number().int().nonnegative(),
  vehicleId: z.enum(['zem125', 'dr160', 'trail150', 'taxi', 'prado']),
  durationSec: z.number().int().positive(),
  createdAt: z.string(),
});

const LeaderboardGetResponseSchema = z.object({
  mode: z.enum(['rush', 'career']),
  vehicle: z.string(),
  entries: z.array(LeaderboardEntrySchema),
  totalPlayers: z.number().int().nonnegative(),
});

const LeaderboardPostResponseSchema = z.object({
  entry: LeaderboardEntrySchema,
  rank: z.number().int().positive(),
  isPersonalBest: z.boolean(),
});

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; offline: boolean; status?: number; error: string; unauthorized?: boolean };

function buildUrl(path: string): string {
  if (!API_BASE) {
    return path;
  }
  return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
}

export function loadStoredAuth(): PlayerAuth | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsedJson: unknown = JSON.parse(raw);
    const validated = PlayerAuthSchema.safeParse(parsedJson);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

export function saveStoredAuth(auth: PlayerAuth): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    const validated = PlayerAuthSchema.safeParse(auth);
    if (!validated.success) {
      return;
    }
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(validated.data));
  } catch {
    // Stockage plein ou bloqué : silencieux pour ne jamais bloquer le jeu
  }
}

export function clearStoredAuth(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {
    // Ignorer
  }
}

async function requestJson<T>(
  path: string,
  schema: z.ZodType<T>,
  init: RequestInit = {}
): Promise<ApiResult<T>> {
  try {
    const controller = new AbortController();
    const timeoutId = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    let signal: AbortSignal = controller.signal;
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      globalThis.clearTimeout(timeoutId);
    }

    const response = await fetch(buildUrl(path), {
      ...init,
      signal,
    }).finally(() => {
      globalThis.clearTimeout(timeoutId);
    });

    let payload: unknown = null;
    const text = await response.text();
    if (text.length > 0) {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        payload = null;
      }
    }

    if (!response.ok) {
      const serverMsg =
        typeof payload === 'object' &&
        payload !== null &&
        'error' in payload &&
        typeof (payload as { error?: unknown }).error === 'string'
          ? (payload as { error: string }).error
          : `Erreur serveur (${response.status})`;

      return {
        ok: false,
        offline: response.status >= 502,
        status: response.status,
        unauthorized: response.status === 401 || response.status === 403,
        error: serverMsg,
      };
    }

    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      return {
        ok: false,
        offline: false,
        status: response.status,
        error: 'Réponse API inattendue',
      };
    }

    return { ok: true, data: parsed.data };
  } catch (err) {
    const isAbort = err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return {
      ok: false,
      offline: true,
      error: isAbort ? 'Délai serveur dépassé (mode hors-ligne)' : 'Serveur TGOGO injoignable',
    };
  }
}

export async function checkApiHealth(): Promise<{
  ok: boolean;
  db?: string;
  uptimeSec?: number;
  version?: string;
}> {
  const res = await requestJson('/api/health', HealthResponseSchema, {
    method: 'GET',
  });
  if (!res.ok) {
    return { ok: false };
  }
  return {
    ok: res.data.ok,
    db: res.data.db,
    uptimeSec: res.data.uptimeSec,
    version: res.data.version,
  };
}

export async function registerPlayer(
  nickname: string
): Promise<ApiResult<{ auth: PlayerAuth; save: PlayerSave }>> {
  const cleaned = nickname.trim().slice(0, 18);
  const res = await requestJson('/api/players/register', RegisterResponseSchema, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ nickname: cleaned.length >= 2 ? cleaned : 'Pilote 228' }),
  });

  if (!res.ok) {
    return res;
  }

  const auth: PlayerAuth = {
    playerId: res.data.playerId,
    playerToken: res.data.playerToken,
  };
  saveStoredAuth(auth);

  return {
    ok: true,
    data: {
      auth,
      save: res.data.save,
    },
  };
}

export async function getCloudSave(
  auth: PlayerAuth
): Promise<ApiResult<{ save: PlayerSave; updatedAt: string }>> {
  return requestJson('/api/players/save', CloudSaveGetResponseSchema, {
    method: 'GET',
    headers: {
      'X-Player-Id': auth.playerId,
      'X-Player-Token': auth.playerToken,
    },
  });
}

export async function putCloudSave(
  auth: PlayerAuth,
  save: PlayerSave
): Promise<ApiResult<{ ok: boolean; updatedAt: string }>> {
  const validated = PlayerSaveSchema.safeParse(save);
  if (!validated.success) {
    return {
      ok: false,
      offline: false,
      error: 'Sauvegarde locale non conforme au schéma',
    };
  }

  return requestJson('/api/players/save', CloudSavePutResponseSchema, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Player-Id': auth.playerId,
      'X-Player-Token': auth.playerToken,
    },
    body: JSON.stringify(validated.data),
  });
}

export async function getLeaderboard(params: {
  mode: GameMode;
  limit?: number;
  vehicle?: VehicleId | 'all';
}): Promise<ApiResult<{ entries: LeaderboardEntry[]; totalPlayers: number }>> {
  const search = new URLSearchParams();
  search.set('mode', params.mode);
  if (typeof params.limit === 'number') {
    search.set('limit', String(Math.max(1, Math.min(100, Math.floor(params.limit)))));
  }
  if (params.vehicle && params.vehicle !== 'all') {
    search.set('vehicle', params.vehicle);
  }

  const res = await requestJson(
    `/api/leaderboard?${search.toString()}`,
    LeaderboardGetResponseSchema,
    { method: 'GET' }
  );

  if (!res.ok) {
    return res;
  }

  return {
    ok: true,
    data: {
      entries: res.data.entries,
      totalPlayers: res.data.totalPlayers,
    },
  };
}

export async function postLeaderboardScore(
  auth: PlayerAuth,
  submission: LeaderboardSubmission
): Promise<
  ApiResult<{ entry: LeaderboardEntry; rank: number; isPersonalBest: boolean }>
> {
  const validated = LeaderboardSubmitRequestSchema.safeParse(submission);
  if (!validated.success) {
    return {
      ok: false,
      offline: false,
      error: 'Données de score invalides',
    };
  }

  return requestJson('/api/leaderboard', LeaderboardPostResponseSchema, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Player-Id': auth.playerId,
      'X-Player-Token': auth.playerToken,
    },
    body: JSON.stringify(validated.data),
  });
}
