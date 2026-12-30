import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { GameMode, LeaderboardEntry, PlayerSave, VehicleId } from './schemas.js';

export interface PlayerRow {
  id: string;
  token_hash: string;
  nickname: string;
  save_json: string;
  updated_at: string;
  created_at: string;
}

interface RawLeaderboardRow {
  id: number;
  player_id: string;
  nickname: string;
  mode: string;
  score_fcfa: number;
  deliveries: number;
  best_combo: number;
  vehicle_id: string;
  duration_sec: number;
  created_at: string;
}

export interface TgogoDatabase {
  readonly raw: DatabaseSync;
  ping(): boolean;
  createPlayer(params: {
    id: string;
    tokenHash: string;
    nickname: string;
    save: PlayerSave;
    nowIso: string;
  }): void;
  getPlayerById(id: string): PlayerRow | null;
  updatePlayerSave(params: {
    id: string;
    nickname: string;
    saveJson: string;
    updatedAt: string;
  }): boolean;
  getPersonalBestScore(playerId: string, mode: GameMode): number | null;
  insertLeaderboardScore(params: {
    playerId: string;
    nickname: string;
    mode: GameMode;
    scoreFcfa: number;
    deliveries: number;
    bestCombo: number;
    vehicleId: VehicleId;
    durationSec: number;
    createdAt: string;
  }): LeaderboardEntry;
  getPlayerRank(playerId: string, mode: GameMode): number;
  getLeaderboard(params: {
    mode: GameMode;
    limit: number;
    vehicleFilter: VehicleId | null;
  }): { entries: LeaderboardEntry[]; totalPlayers: number };
  close(): void;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  nickname TEXT NOT NULL,
  save_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS leaderboard_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  nickname TEXT NOT NULL,
  mode TEXT NOT NULL,
  score_fcfa INTEGER NOT NULL,
  deliveries INTEGER NOT NULL,
  best_combo INTEGER NOT NULL,
  vehicle_id TEXT NOT NULL,
  duration_sec INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_leaderboard_mode_score
  ON leaderboard_scores (mode, score_fcfa DESC, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_leaderboard_player_mode_score
  ON leaderboard_scores (player_id, mode, score_fcfa DESC);
`;

function mapLeaderboardRow(row: RawLeaderboardRow, rank: number): LeaderboardEntry {
  return {
    id: Number(row.id),
    rank,
    playerId: row.player_id,
    nickname: row.nickname,
    mode: row.mode as GameMode,
    scoreFcfa: Number(row.score_fcfa),
    deliveries: Number(row.deliveries),
    bestCombo: Number(row.best_combo),
    vehicleId: row.vehicle_id as VehicleId,
    durationSec: Number(row.duration_sec),
    createdAt: row.created_at,
  };
}

/**
 * Ouvre (ou initialise) la base SQLite native via `node:sqlite` (zéro dépendance C++).
 * Crée le dossier parent automatiquement sauf pour `:memory:`.
 */
export function createDatabase(dbPath: string): TgogoDatabase {
  const isMemory = dbPath === ':memory:';
  if (!isMemory) {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (!isMemory) {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA_SQL);

  const stmtPing = db.prepare('SELECT 1 AS ok');
  const stmtInsertPlayer = db.prepare(`
    INSERT INTO players (id, token_hash, nickname, save_json, updated_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const stmtGetPlayer = db.prepare(`
    SELECT id, token_hash, nickname, save_json, updated_at, created_at
    FROM players
    WHERE id = ?
  `);
  const stmtUpdatePlayerSave = db.prepare(`
    UPDATE players
    SET nickname = ?, save_json = ?, updated_at = ?
    WHERE id = ?
  `);
  const stmtPersonalBest = db.prepare(`
    SELECT MAX(score_fcfa) AS best_score
    FROM leaderboard_scores
    WHERE player_id = ? AND mode = ?
  `);
  const stmtInsertScore = db.prepare(`
    INSERT INTO leaderboard_scores (
      player_id, nickname, mode, score_fcfa, deliveries, best_combo, vehicle_id, duration_sec, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtLeaderboard = db.prepare(`
    WITH ranked_per_player AS (
      SELECT
        id,
        player_id,
        nickname,
        mode,
        score_fcfa,
        deliveries,
        best_combo,
        vehicle_id,
        duration_sec,
        created_at,
        ROW_NUMBER() OVER (
          PARTITION BY player_id
          ORDER BY score_fcfa DESC, created_at ASC, id ASC
        ) AS rn
      FROM leaderboard_scores
      WHERE mode = ?
        AND (? IS NULL OR vehicle_id = ?)
    )
    SELECT
      id,
      player_id,
      nickname,
      mode,
      score_fcfa,
      deliveries,
      best_combo,
      vehicle_id,
      duration_sec,
      created_at
    FROM ranked_per_player
    WHERE rn = 1
    ORDER BY score_fcfa DESC, created_at ASC, id ASC
    LIMIT ?
  `);
  const stmtTotalPlayers = db.prepare(`
    SELECT COUNT(DISTINCT player_id) AS total
    FROM leaderboard_scores
    WHERE mode = ?
      AND (? IS NULL OR vehicle_id = ?)
  `);
  const stmtPlayerRank = db.prepare(`
    WITH best_per_player AS (
      SELECT
        player_id,
        score_fcfa,
        created_at,
        id,
        ROW_NUMBER() OVER (
          PARTITION BY player_id
          ORDER BY score_fcfa DESC, created_at ASC, id ASC
        ) AS rn
      FROM leaderboard_scores
      WHERE mode = ?
    ),
    ranked AS (
      SELECT
        player_id,
        ROW_NUMBER() OVER (
          ORDER BY score_fcfa DESC, created_at ASC, id ASC
        ) AS global_rank
      FROM best_per_player
      WHERE rn = 1
    )
    SELECT global_rank
    FROM ranked
    WHERE player_id = ?
  `);

  return {
    raw: db,

    ping(): boolean {
      const row = stmtPing.get() as { ok?: number } | undefined;
      return row?.ok === 1;
    },

    createPlayer({ id, tokenHash, nickname, save, nowIso }): void {
      stmtInsertPlayer.run(id, tokenHash, nickname, JSON.stringify(save), nowIso, nowIso);
    },

    getPlayerById(id: string): PlayerRow | null {
      const row = stmtGetPlayer.get(id) as PlayerRow | undefined;
      return row ?? null;
    },

    updatePlayerSave({ id, nickname, saveJson, updatedAt }): boolean {
      const result = stmtUpdatePlayerSave.run(nickname, saveJson, updatedAt, id);
      return Number(result.changes) > 0;
    },

    getPersonalBestScore(playerId: string, mode: GameMode): number | null {
      const row = stmtPersonalBest.get(playerId, mode) as { best_score: number | null } | undefined;
      if (!row || row.best_score === null || row.best_score === undefined) {
        return null;
      }
      return Number(row.best_score);
    },

    insertLeaderboardScore(params): LeaderboardEntry {
      const res = stmtInsertScore.run(
        params.playerId,
        params.nickname,
        params.mode,
        params.scoreFcfa,
        params.deliveries,
        params.bestCombo,
        params.vehicleId,
        params.durationSec,
        params.createdAt
      );
      const insertedId = Number(res.lastInsertRowid);
      const rank = this.getPlayerRank(params.playerId, params.mode);
      return {
        id: insertedId,
        rank,
        playerId: params.playerId,
        nickname: params.nickname,
        mode: params.mode,
        scoreFcfa: params.scoreFcfa,
        deliveries: params.deliveries,
        bestCombo: params.bestCombo,
        vehicleId: params.vehicleId,
        durationSec: params.durationSec,
        createdAt: params.createdAt,
      };
    },

    getPlayerRank(playerId: string, mode: GameMode): number {
      const row = stmtPlayerRank.get(mode, playerId) as { global_rank?: number } | undefined;
      return row?.global_rank ? Number(row.global_rank) : 0;
    },

    getLeaderboard({ mode, limit, vehicleFilter }): {
      entries: LeaderboardEntry[];
      totalPlayers: number;
    } {
      const rows = stmtLeaderboard.all(
        mode,
        vehicleFilter,
        vehicleFilter,
        limit
      ) as unknown as RawLeaderboardRow[];
      const countRow = stmtTotalPlayers.get(mode, vehicleFilter, vehicleFilter) as
        | { total?: number }
        | undefined;
      const entries = rows.map((row, idx) => mapLeaderboardRow(row, idx + 1));
      return {
        entries,
        totalPlayers: Number(countRow?.total ?? 0),
      };
    },

    close(): void {
      db.close();
    },
  };
}
