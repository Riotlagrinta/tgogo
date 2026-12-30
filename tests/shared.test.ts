import { describe, expect, it } from 'vitest';
import lomeMapJson from '../public/map/lome-core.json';
import {
  INTERIORS_CATALOG,
  OUTFIT_LIST,
  UPGRADE_COSTS,
  VEHICLE_COLOR_SWATCHES,
  VEHICLE_LIST,
  VEHICLES,
  createDefaultPlayerSave,
  getEffectiveVehicleStats,
  getUpgradeCost,
} from '../src/shared/catalog';
import {
  MAP_BOUNDS,
  ORIGIN_LAT,
  ORIGIN_LON,
  computeChunkIndex,
  getGeoBounds,
  latLonToTileXY,
  projectLatLonToLocal,
  roundDecimeter,
  tileXYToLatLon,
  unprojectLocalToLatLon,
} from '../src/shared/geo';
import {
  LeaderboardQuerySchema,
  LeaderboardSubmitRequestSchema,
  MapDataSchema,
  PlayerSaveSchema,
  RegisterPlayerRequestSchema,
} from '../src/shared/schemas';

describe('shared/geo', () => {
  it('projette Place de l’Indépendance en (0, 0) et respecte +Z = Sud', () => {
    const [ox, oz] = projectLatLonToLocal(ORIGIN_LAT, ORIGIN_LON);
    expect(ox).toBeCloseTo(0, 6);
    expect(oz).toBeCloseTo(0, 6);

    // Plage du Mono (au Sud) doit avoir Z > 0
    const [, southZ] = projectLatLonToLocal(6.1218, 1.2155);
    expect(southZ).toBeGreaterThan(700);

    // Garage 228 / Deckon (au Nord) doit avoir Z < 0
    const [, northZ] = projectLatLonToLocal(6.1335, 1.2175);
    expect(northZ).toBeLessThan(-400);
  });

  it('inverse proprement projectLatLonToLocal <-> unprojectLocalToLatLon', () => {
    const lat = 6.1268;
    const lon = 1.2248;
    const [x, z] = projectLatLonToLocal(lat, lon);
    const back = unprojectLocalToLatLon(x, z);
    expect(back.lat).toBeCloseTo(lat, 6);
    expect(back.lon).toBeCloseTo(lon, 6);
  });

  it('convertit lat/lon en tuiles Web Mercator EPSG:3857 cohérentes', () => {
    const zoom = 16;
    const tile = latLonToTileXY(ORIGIN_LAT, ORIGIN_LON, zoom);
    const nw = tileXYToLatLon(tile.x, tile.y, zoom);
    const se = tileXYToLatLon(tile.x + 1, tile.y + 1, zoom);
    expect(ORIGIN_LAT).toBeLessThanOrEqual(nw.lat);
    expect(ORIGIN_LAT).toBeGreaterThanOrEqual(se.lat);
    expect(ORIGIN_LON).toBeGreaterThanOrEqual(nw.lon);
    expect(ORIGIN_LON).toBeLessThanOrEqual(se.lon);
  });

  it('calcule des chunks entre 0 et 15 sur toute la grille 4x4', () => {
    expect(computeChunkIndex(MAP_BOUNDS.minX, MAP_BOUNDS.minZ)).toBe(0);
    expect(computeChunkIndex(MAP_BOUNDS.maxX, MAP_BOUNDS.minZ)).toBe(3);
    expect(computeChunkIndex(MAP_BOUNDS.minX, MAP_BOUNDS.maxZ)).toBe(12);
    expect(computeChunkIndex(MAP_BOUNDS.maxX, MAP_BOUNDS.maxZ)).toBe(15);
    expect(roundDecimeter(12.349)).toBe(12.3);
    const geo = getGeoBounds();
    expect(geo.minLat).toBeCloseTo(6.118, 3);
    expect(geo.maxLat).toBeCloseTo(6.1398, 3);
  });
});

describe('shared/catalog & schemas', () => {
  it('fournit un catalogue complet et une sauvegarde par défaut valide', () => {
    expect(VEHICLE_LIST).toHaveLength(5);
    expect(OUTFIT_LIST).toHaveLength(5);
    expect(VEHICLE_COLOR_SWATCHES).toHaveLength(8);
    expect(Object.keys(INTERIORS_CATALOG)).toHaveLength(4);
    expect(UPGRADE_COSTS.speed).toHaveLength(5);
    expect(getUpgradeCost('speed', 0)).toBe(500);
    expect(getUpgradeCost('speed', 5)).toBeNull();

    const save = createDefaultPlayerSave('Kofi 228');
    const parsed = PlayerSaveSchema.parse(save);
    expect(parsed.nickname).toBe('Kofi 228');
    expect(parsed.selectedVehicleId).toBe('zem125');

    const baseStats = getEffectiveVehicleStats(VEHICLES.zem125);
    const maxStats = getEffectiveVehicleStats(VEHICLES.zem125, {
      speed: 5,
      turbo: 5,
      drift: 5,
      tip: 5,
    });
    expect(maxStats.topSpeedKmh).toBeGreaterThan(baseStats.topSpeedKmh);
    expect(maxStats.tipBonusPct).toBeGreaterThan(baseStats.tipBonusPct);
  });

  it('rejette les soumissions leaderboard truquées et valide les soumissions réalistes', () => {
    const valid = LeaderboardSubmitRequestSchema.safeParse({
      playerId: 'tg_abcdef1234',
      nickname: 'ZemKing',
      mode: 'rush',
      scoreFcfa: 14500,
      deliveries: 9,
      bestCombo: 5,
      vehicleId: 'dr160',
      durationSec: 180,
    });
    expect(valid.success).toBe(true);

    const cheated = LeaderboardSubmitRequestSchema.safeParse({
      playerId: 'tg_abcdef1234',
      nickname: 'Hacker',
      mode: 'rush',
      scoreFcfa: 499000,
      deliveries: 1,
      bestCombo: 99,
      vehicleId: 'zem125',
      durationSec: 15,
    });
    expect(cheated.success).toBe(false);

    expect(RegisterPlayerRequestSchema.safeParse({ nickname: 'A' }).success).toBe(false);
    expect(LeaderboardQuerySchema.parse({}).limit).toBe(20);
  });
});

describe('public/map/lome-core.json', () => {
  it('est valide selon MapDataSchema, léger (< 1,5 Mo), sans bâtiment en zone d’exclusion et graphe 100% connexe', () => {
    const raw = JSON.stringify(lomeMapJson);
    const byteLength = new TextEncoder().encode(raw).byteLength;
    expect(byteLength).toBeLessThan(1_500_000);

    const parsed = MapDataSchema.parse(lomeMapJson);
    expect(parsed.landmarks).toHaveLength(4);
    expect(parsed.monuments.length).toBeGreaterThanOrEqual(2);
    expect(parsed.buildings.length).toBeLessThanOrEqual(4000);

    // Vérifie l'exclusion des bâtiments génériques autour des 4 lieux cultes + 2 monuments
    const exclusionZones = [...parsed.landmarks, ...parsed.monuments];
    for (const b of parsed.buildings) {
      for (const zone of exclusionZones) {
        const dist = Math.hypot(
          b.centroid[0] - zone.position[0],
          b.centroid[1] - zone.position[1]
        );
        expect(dist).toBeGreaterThan(zone.exclusionRadius - 0.1);
      }
    }

    // Vérifie que roadGraph est 100% connexe
    const n = parsed.roadGraph.nodes.length;
    const visited = new Set<number>([0]);
    const queue = [0];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (cur === undefined) break;
      const node = parsed.roadGraph.nodes[cur];
      expect(node).toBeDefined();
      for (const nb of node?.neighbors ?? []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          queue.push(nb);
        }
      }
    }
    expect(visited.size).toBe(n);
  });
});
