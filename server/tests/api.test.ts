import type { AddressInfo } from 'node:net';
import type http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDatabase, type TgogoDatabase } from '../src/db.js';
import type { LeaderboardEntry, PlayerSave } from '../src/schemas.js';

interface RegisterResponse {
  playerId: string;
  playerToken: string;
  save: PlayerSave;
}

describe('TGOGO Backend API (intégration SQLite :memory: + HTTP réel)', () => {
  let db: TgogoDatabase;
  let server: http.Server;
  let baseUrl: string;

  let player1: RegisterResponse;
  let player2: RegisterResponse;

  beforeAll(async () => {
    db = createDatabase(':memory:');
    const app = createApp(db, { corsOrigin: '*' });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    db.close();
  });

  it('1. GET /api/health retourne 200 avec db="ok"', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      db: string;
      uptimeSec: number;
      version: string;
    };
    expect(body.ok).toBe(true);
    expect(body.db).toBe('ok');
    expect(body.version).toBe('1.0.0');
    expect(typeof body.uptimeSec).toBe('number');
  });

  it('2. POST /api/players/register crée un joueur (201) et retourne un jeton 64 hex', async () => {
    const res1 = await fetch(`${baseUrl}/api/players/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'Kofi Zem' }),
    });
    expect(res1.status).toBe(201);
    player1 = (await res1.json()) as RegisterResponse;
    expect(player1.playerId).toMatch(/^tg_[0-9a-f]{16}$/);
    expect(player1.playerToken).toMatch(/^[0-9a-f]{64}$/);
    expect(player1.save.playerId).toBe(player1.playerId);
    expect(player1.save.nickname).toBe('Kofi Zem');

    const res2 = await fetch(`${baseUrl}/api/players/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'Amina 228' }),
    });
    expect(res2.status).toBe(201);
    player2 = (await res2.json()) as RegisterResponse;

    // Vérifie que la base démarre propre (0 faux compte / 0 faux score dans leaderboard)
    const lbEmpty = await fetch(`${baseUrl}/api/leaderboard?mode=rush`);
    expect(lbEmpty.status).toBe(200);
    const lbEmptyBody = (await lbEmpty.json()) as {
      entries: LeaderboardEntry[];
      totalPlayers: number;
    };
    expect(lbEmptyBody.entries).toEqual([]);
    expect(lbEmptyBody.totalPlayers).toBe(0);
  });

  it('3. PUT /api/players/save + GET /api/players/save persiste la progression', async () => {
    const updatedSave: PlayerSave = {
      ...player1.save,
      fcfa: 4200,
      totalEarnedFcfa: 6800,
      totalDeliveries: 12,
      selectedVehicleId: 'dr160',
      ownedVehicles: ['zem125', 'dr160'],
      visitedInteriors: ['garage_228', 'maquis_mono'],
    };

    const putRes = await fetch(`${baseUrl}/api/players/save`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Player-Id': player1.playerId,
        'X-Player-Token': player1.playerToken,
      },
      body: JSON.stringify(updatedSave),
    });
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as { ok: boolean; updatedAt: string };
    expect(putBody.ok).toBe(true);
    expect(typeof putBody.updatedAt).toBe('string');

    const getRes = await fetch(`${baseUrl}/api/players/save`, {
      headers: {
        'X-Player-Id': player1.playerId,
        'X-Player-Token': player1.playerToken,
      },
    });
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as { save: PlayerSave; updatedAt: string };
    expect(getBody.save.fcfa).toBe(4200);
    expect(getBody.save.selectedVehicleId).toBe('dr160');
    expect(getBody.save.visitedInteriors).toEqual(['garage_228', 'maquis_mono']);
    expect(getBody.updatedAt).toBe(putBody.updatedAt);
  });

  it('4. Rejette les tentatives IDOR (401) : mauvais token, jeton croisé ou playerId altéré dans le body', async () => {
    // 4a. Mauvais token
    const badTokenRes = await fetch(`${baseUrl}/api/players/save`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Player-Id': player1.playerId,
        'X-Player-Token': '0'.repeat(64),
      },
      body: JSON.stringify(player1.save),
    });
    expect(badTokenRes.status).toBe(401);

    // 4b. Token de player2 utilisé avec X-Player-Id de player1
    const crossHeaderRes = await fetch(`${baseUrl}/api/players/save`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Player-Id': player1.playerId,
        'X-Player-Token': player2.playerToken,
      },
      body: JSON.stringify(player1.save),
    });
    expect(crossHeaderRes.status).toBe(401);

    // 4c. En-têtes valides de player1 mais body tentant d'écraser player2
    const spoofedBodyRes = await fetch(`${baseUrl}/api/players/save`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Player-Id': player1.playerId,
        'X-Player-Token': player1.playerToken,
      },
      body: JSON.stringify({
        ...player1.save,
        playerId: player2.playerId,
      }),
    });
    expect(spoofedBodyRes.status).toBe(401);
  });

  it('5. POST /api/leaderboard valide retourne 201 et apparaît en rank 1 dans GET /api/leaderboard', async () => {
    const postRes = await fetch(`${baseUrl}/api/leaderboard`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Player-Id': player1.playerId,
        'X-Player-Token': player1.playerToken,
      },
      body: JSON.stringify({
        mode: 'rush',
        scoreFcfa: 18500,
        deliveries: 9,
        bestCombo: 5,
        vehicleId: 'dr160',
        durationSec: 180,
      }),
    });
    expect(postRes.status).toBe(201);
    const postBody = (await postRes.json()) as {
      entry: LeaderboardEntry;
      rank: number;
      isPersonalBest: boolean;
    };
    expect(postBody.rank).toBe(1);
    expect(postBody.isPersonalBest).toBe(true);
    expect(postBody.entry.playerId).toBe(player1.playerId);
    expect(postBody.entry.scoreFcfa).toBe(18500);

    // Deuxième score plus faible du même joueur ne doit pas dupliquer le joueur dans le classement
    const secondRunRes = await fetch(`${baseUrl}/api/leaderboard`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Player-Id': player1.playerId,
        'X-Player-Token': player1.playerToken,
      },
      body: JSON.stringify({
        mode: 'rush',
        scoreFcfa: 9200,
        deliveries: 5,
        bestCombo: 3,
        vehicleId: 'zem125',
        durationSec: 120,
      }),
    });
    expect(secondRunRes.status).toBe(201);
    const secondRunBody = (await secondRunRes.json()) as { isPersonalBest: boolean };
    expect(secondRunBody.isPersonalBest).toBe(false);

    // Joueur 2 avec un score inférieur -> rank 2
    const p2Res = await fetch(`${baseUrl}/api/leaderboard`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Player-Id': player2.playerId,
        'X-Player-Token': player2.playerToken,
      },
      body: JSON.stringify({
        mode: 'rush',
        scoreFcfa: 12400,
        deliveries: 6,
        bestCombo: 4,
        vehicleId: 'zem125',
        durationSec: 150,
      }),
    });
    expect(p2Res.status).toBe(201);

    const lbRes = await fetch(`${baseUrl}/api/leaderboard?mode=rush&limit=20&vehicle=all`);
    expect(lbRes.status).toBe(200);
    const lbBody = (await lbRes.json()) as {
      mode: string;
      vehicle: string;
      entries: LeaderboardEntry[];
      totalPlayers: number;
    };
    expect(lbBody.totalPlayers).toBe(2);
    expect(lbBody.entries).toHaveLength(2);
    expect(lbBody.entries[0]?.rank).toBe(1);
    expect(lbBody.entries[0]?.playerId).toBe(player1.playerId);
    expect(lbBody.entries[0]?.scoreFcfa).toBe(18500);
    expect(lbBody.entries[1]?.rank).toBe(2);
    expect(lbBody.entries[1]?.playerId).toBe(player2.playerId);

    // Filtre par véhicule
    const lbFiltered = await fetch(`${baseUrl}/api/leaderboard?mode=rush&vehicle=dr160`);
    expect(lbFiltered.status).toBe(200);
    const lbFilteredBody = (await lbFiltered.json()) as {
      entries: LeaderboardEntry[];
      totalPlayers: number;
    };
    expect(lbFilteredBody.totalPlayers).toBe(1);
    expect(lbFilteredBody.entries[0]?.vehicleId).toBe('dr160');
  });

  it('6. POST /api/leaderboard triché (200 000 FCFA avec 1 livraison) est rejeté en 422', async () => {
    const cheatedRes = await fetch(`${baseUrl}/api/leaderboard`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Player-Id': player1.playerId,
        'X-Player-Token': player1.playerToken,
      },
      body: JSON.stringify({
        mode: 'rush',
        scoreFcfa: 200_000,
        deliveries: 1,
        bestCombo: 1,
        vehicleId: 'zem125',
        durationSec: 60,
      }),
    });
    expect(cheatedRes.status).toBe(422);
    const body = (await cheatedRes.json()) as { code: string; reasons: string[] };
    expect(body.code).toBe('ANTI_CHEAT_REJECTED');
    expect(body.reasons.length).toBeGreaterThan(0);
  });

  it('7. Anti-triche rejette les scores > 500 000 FCFA ou > 600 FCFA/s (non-régression contournement)', async () => {
    // 7a. Score absurde de 2,5 M FCFA en 600 s (4 166 FCFA/s) avec 152 livraisons
    const highCapRes = await fetch(`${baseUrl}/api/leaderboard`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Player-Id': player1.playerId,
        'X-Player-Token': player1.playerToken,
      },
      body: JSON.stringify({
        mode: 'rush',
        scoreFcfa: 2_500_000,
        deliveries: 152,
        bestCombo: 157,
        vehicleId: 'prado',
        durationSec: 600,
      }),
    });
    expect(highCapRes.status).toBe(422);
    const highCapBody = (await highCapRes.json()) as { code: string; reasons: string[] };
    expect(highCapBody.code).toBe('ANTI_CHEAT_REJECTED');

    // 7b. Débit irréaliste sur session courte (90 000 FCFA en 10 s = 9 000 FCFA/s)
    const fastRateRes = await fetch(`${baseUrl}/api/leaderboard`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Player-Id': player1.playerId,
        'X-Player-Token': player1.playerToken,
      },
      body: JSON.stringify({
        mode: 'rush',
        scoreFcfa: 90_000,
        deliveries: 5,
        bestCombo: 10,
        vehicleId: 'prado',
        durationSec: 10,
      }),
    });
    expect(fastRateRes.status).toBe(422);
  });

  it('8. Sécurité CORS (pas de réflexion arbitraire d’Origin) et rejet des payloads SQLi/XSS', async () => {
    const corsRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(corsRes.status).toBe(200);
    expect(corsRes.headers.get('access-control-allow-origin')).toBe('*');

    // Tentative SQLi dans le filtre véhicule -> 400 Zod
    const sqliQuery = await fetch(
      `${baseUrl}/api/leaderboard?mode=rush&vehicle=${encodeURIComponent("zem125' OR '1'='1")}`
    );
    expect(sqliQuery.status).toBe(400);

    // Tentative XSS dans le pseudo d'inscription -> 400 Zod
    const xssReg = await fetch(`${baseUrl}/api/players/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: '<script>alert(1)</script>' }),
    });
    expect(xssReg.status).toBe(400);
  });
});
