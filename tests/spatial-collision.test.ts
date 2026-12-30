import { describe, expect, it } from 'vitest';
import lomeMapJson from '../public/map/lome-core.json';
import { SpatialGrid } from '../src/engine/sim/SpatialGrid';
import { VehiclePhysics } from '../src/engine/sim/VehiclePhysics';
import { sampleCoastlineZ } from '../src/engine/world/CityBuilder';
import type { StaticCircleCollider } from '../src/engine/world/LandmarksBuilder';
import {
  buyOrSelectOutfit,
  buyOrSelectVehicle,
  buyVehicleUpgrade,
} from '../src/services/saveService';
import {
  MAX_UPGRADE_LEVEL,
  OUTFITS,
  UPGRADE_COSTS,
  VEHICLES,
  createDefaultPlayerSave,
} from '../src/shared/catalog';
import { MAP_BOUNDS } from '../src/shared/geo';
import { MapDataSchema } from '../src/shared/schemas';
import type { MapBuilding, MapData, PlayerControlState, Vec2Tuple } from '../src/shared/types';

const mapData: MapData = MapDataSchema.parse(lomeMapJson);

/** Colliders statiques réels des 4 lieux cultes + 2 monuments (identiques à LandmarksBuilder) */
const LANDMARK_RADII: Record<string, number> = {
  hotel_2_fevrier: 26,
  garage_228: 12,
  maquis_mono: 14,
  grand_marche: 19,
  monument_independance: 13.5,
  palais_de_lome: 25,
};

const staticColliders: StaticCircleCollider[] = [
  ...mapData.landmarks.map((lm) => ({
    id: lm.id,
    x: lm.position[0],
    z: lm.position[1],
    radius: LANDMARK_RADII[lm.id] ?? 15,
  })),
  ...mapData.monuments.map((mon) => ({
    id: mon.id,
    x: mon.position[0],
    z: mon.position[1],
    radius: LANDMARK_RADII[mon.id] ?? 15,
  })),
];

function isPointInPolygon(px: number, pz: number, poly: readonly Vec2Tuple[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const pi = poly[i];
    const pj = poly[j];
    if (!pi || !pj) continue;
    const xi = pi[0];
    const zi = pi[1];
    const xj = pj[0];
    const zj = pj[1];
    const intersect =
      zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) {
      inside = !inside;
    }
  }
  return inside;
}

function minDistanceToPolygonEdges(px: number, pz: number, poly: readonly Vec2Tuple[]): number {
  let bestSq = Infinity;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (!a || !b) continue;
    const abx = b[0] - a[0];
    const abz = b[1] - a[1];
    const lenSq = abx * abx + abz * abz;
    let t = 0;
    if (lenSq > 1e-8) {
      t = Math.max(0, Math.min(1, ((px - a[0]) * abx + (pz - a[1]) * abz) / lenSq));
    }
    const cx = a[0] + abx * t;
    const cz = a[1] + abz * t;
    const dx = px - cx;
    const dz = pz - cz;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestSq) bestSq = dSq;
  }
  return Math.sqrt(bestSq);
}

/** Sélectionne un vrai bâtiment OSM bien à l'intérieur des terres avec son centroïde dans le polygone */
function findInteriorBuildings(count: number): MapBuilding[] {
  const result: MapBuilding[] = [];
  for (const b of mapData.buildings) {
    const [cx, cz] = b.centroid;
    const coastZ = sampleCoastlineZ(cx, mapData.coastline);
    if (
      cx > MAP_BOUNDS.minX + 120 &&
      cx < MAP_BOUNDS.maxX - 120 &&
      cz > MAP_BOUNDS.minZ + 120 &&
      cz < Math.min(MAP_BOUNDS.maxZ - 120, coastZ - 120) &&
      b.footprint.length >= 4 &&
      isPointInPolygon(cx, cz, b.footprint) &&
      minDistanceToPolygonEdges(cx, cz, b.footprint) >= 1.5
    ) {
      result.push(b);
      if (result.length >= count) break;
    }
  }
  return result;
}

describe('SpatialGrid sur le vrai public/map/lome-core.json (4 000 bâtiments + monuments)', () => {
  const grid = new SpatialGrid(mapData, staticColliders);

  it('charge intégralement les 4 000 bâtiments OSM et les 2 monuments', () => {
    expect(mapData.source).toBe('osm');
    expect(mapData.buildings.length).toBe(4000);
    expect(mapData.monuments.length).toBeGreaterThanOrEqual(2);
    expect(staticColliders.length).toBe(6);
  });

  it('1. Place de l’Indépendance, entrées des lieux cultes et routes principales : aucun blocage aberrant', () => {
    const motoRadius = 0.95;

    // Anneau libre autour du Monument de l'Indépendance (exclusionRadius = 62 m, collider = 13,5 m)
    const placePositions: Vec2Tuple[] = [
      [25, 0],
      [-25, 0],
      [0, 25],
      [0, -25],
      [40, 30],
    ];
    for (const [px, pz] of placePositions) {
      const res = grid.resolveCircle(px, pz, motoRadius);
      expect(res.hit).toBe(false);
      expect(res.x).toBe(px);
      expect(res.z).toBe(pz);
      expect(res.normalX).toBe(0);
      expect(res.normalZ).toBe(0);
    }

    // Les 4 portails d'entrée des lieux cultes doivent rester accessibles sans blocage
    for (const lm of mapData.landmarks) {
      const [ex, ez] = lm.entrancePosition;
      const res = grid.resolveCircle(ex, ez, motoRadius);
      expect(res.hit).toBe(false);
      expect(res.x).toBeCloseTo(ex, 4);
      expect(res.z).toBeCloseTo(ez, 4);
    }

    // Échantillon de routes principales OSM situées à l'intérieur des bornes jouables
    const primaryRoads = mapData.roads.filter((r) => r.kind === 'primary');
    expect(primaryRoads.length).toBeGreaterThan(10);

    let testedRoadPoints = 0;
    let clearRoadPoints = 0;
    for (const road of primaryRoads) {
      const mid = road.points[Math.floor(road.points.length / 2)];
      if (!mid) continue;
      const [rx, rz] = mid;
      const coastLimit = Math.min(MAP_BOUNDS.maxZ - 20, sampleCoastlineZ(rx, mapData.coastline) - 20);
      if (
        rx <= MAP_BOUNDS.minX + 20 ||
        rx >= MAP_BOUNDS.maxX - 20 ||
        rz <= MAP_BOUNDS.minZ + 20 ||
        rz >= coastLimit
      ) {
        continue;
      }
      testedRoadPoints += 1;
      const res = grid.resolveCircle(rx, rz, motoRadius);
      expect(Number.isFinite(res.x)).toBe(true);
      expect(Number.isFinite(res.z)).toBe(true);
      if (!res.hit) {
        clearRoadPoints += 1;
      }
    }

    expect(testedRoadPoints).toBeGreaterThan(20);
    // Au moins 95 % des points milieux des routes principales doivent être totalement dégagés
    expect(clearRoadPoints / testedRoadPoints).toBeGreaterThanOrEqual(0.95);
    expect(grid.findNearestDistrict(0, 0)).toBeTruthy();
    expect(grid.findNearestStreet(25, 0)).toBeTruthy();
  });

  it('2. Pénétration dans un vrai bâtiment OSM : MTV repousse hors du polygone et glissement sans NaN/Infinity', () => {
    const buildings = findInteriorBuildings(5);
    expect(buildings.length).toBe(5);
    const vehicleRadius = 1.05;

    for (const b of buildings) {
      const [cx, cz] = b.centroid;
      expect(isPointInPolygon(cx, cz, b.footprint)).toBe(true);

      // 2a. Pénétration franche au centroïde du bâtiment
      const res = grid.resolveCircle(cx, cz, vehicleRadius);
      expect(res.hit).toBe(true);
      expect(Number.isFinite(res.x)).toBe(true);
      expect(Number.isFinite(res.z)).toBe(true);
      expect(Number.isFinite(res.normalX)).toBe(true);
      expect(Number.isFinite(res.normalZ)).toBe(true);
      expect(Math.hypot(res.normalX, res.normalZ)).toBeCloseTo(1, 3);
      expect(isPointInPolygon(res.x, res.z, b.footprint)).toBe(false);

      // 2b. Cas singulier : point exactement sur le milieu d'une arête (distSq === 0)
      const p0 = b.footprint[0];
      const p1 = b.footprint[1];
      if (p0 && p1) {
        const mx = (p0[0] + p1[0]) * 0.5;
        const mz = (p0[1] + p1[1]) * 0.5;
        const edgeRes = grid.resolveCircle(mx, mz, vehicleRadius);
        expect(edgeRes.hit).toBe(true);
        expect(Number.isFinite(edgeRes.x)).toBe(true);
        expect(Number.isFinite(edgeRes.z)).toBe(true);
        expect(Math.hypot(edgeRes.normalX, edgeRes.normalZ)).toBeCloseTo(1, 3);
        expect(Math.hypot(edgeRes.x - mx, edgeRes.z - mz)).toBeGreaterThan(vehicleRadius * 0.5);
      }
    }

    // 2c. Cas singulier : centre exact d'un collider circulaire monument (0, 0)
    const monument = mapData.monuments.find((m) => m.id === 'monument_independance');
    expect(monument).toBeDefined();
    if (monument) {
      const monRes = grid.resolveCircle(monument.position[0], monument.position[1], vehicleRadius);
      expect(monRes.hit).toBe(true);
      expect(Number.isFinite(monRes.x)).toBe(true);
      expect(Number.isFinite(monRes.z)).toBe(true);
      expect(Math.hypot(monRes.normalX, monRes.normalZ)).toBeCloseTo(1, 3);
      const distFromCenter = Math.hypot(
        monRes.x - monument.position[0],
        monRes.z - monument.position[1]
      );
      expect(distFromCenter).toBeGreaterThanOrEqual(13.5 + vehicleRadius - 0.05);
    }

    // 2d. Glissement réel via VehiclePhysics contre la façade d'un bâtiment OSM sans blocage ni NaN
    const targetBuilding = buildings[0];
    expect(targetBuilding).toBeDefined();
    if (targetBuilding) {
      const [bx, bz] = targetBuilding.centroid;
      // Place le véhicule juste à l'extérieur puis roule en biais vers le bâtiment
      const outside = grid.resolveCircle(bx, bz, 3.0);
      const toCenterX = bx - outside.x;
      const toCenterZ = bz - outside.z;
      // Angle légèrement oblique (+0.45 rad) pour déclencher un glissement mural
      const obliqueHeading = Math.atan2(toCenterX, toCenterZ) + 0.45;

      const physics = new VehiclePhysics('dr160');
      physics.resetAt(outside.x, outside.z, obliqueHeading);

      const controls: PlayerControlState = {
        throttle: 1,
        brake: 0,
        steer: 0,
        boost: false,
        handbrake: false,
        horn: false,
        interact: false,
        toggleCamera: false,
        moveX: 0,
        moveZ: 0,
      };

      let sawHit = false;
      for (let i = 0; i < 45; i += 1) {
        const step = physics.step(1 / 60, controls, grid, mapData.coastline);
        if (step.hitWall) sawHit = true;
        expect(Number.isFinite(physics.x)).toBe(true);
        expect(Number.isFinite(physics.z)).toBe(true);
        expect(Number.isFinite(physics.vx)).toBe(true);
        expect(Number.isFinite(physics.vz)).toBe(true);
        expect(Number.isFinite(physics.speedKmh)).toBe(true);
        expect(isPointInPolygon(physics.x, physics.z, targetBuilding.footprint)).toBe(false);
      }
      expect(sawHit).toBe(true);
    }
  });

  it('3. Collision aux limites MAP_BOUNDS et protection côte océanique Atlantique', () => {
    const r = 1.0;

    // Bordure Ouest
    const west = grid.resolveCircle(MAP_BOUNDS.minX - 100, 0, r);
    expect(west.hit).toBe(true);
    expect(west.x).toBeGreaterThanOrEqual(MAP_BOUNDS.minX + 12);
    expect(west.normalX).toBeGreaterThan(0.5);

    // Bordure Est
    const east = grid.resolveCircle(MAP_BOUNDS.maxX + 150, -200, r);
    expect(east.hit).toBe(true);
    expect(east.x).toBeLessThanOrEqual(MAP_BOUNDS.maxX - 12);
    expect(east.normalX).toBeLessThan(-0.5);

    // Bordure Nord
    const north = grid.resolveCircle(0, MAP_BOUNDS.minZ - 80, r);
    expect(north.hit).toBe(true);
    expect(north.z).toBeGreaterThanOrEqual(MAP_BOUNDS.minZ + 12);
    expect(north.normalZ).toBeGreaterThan(0.5);

    // Coin Nord-Ouest simultané
    const nw = grid.resolveCircle(MAP_BOUNDS.minX - 50, MAP_BOUNDS.minZ - 50, r);
    expect(nw.hit).toBe(true);
    expect(nw.x).toBeGreaterThanOrEqual(MAP_BOUNDS.minX + 12);
    expect(nw.z).toBeGreaterThanOrEqual(MAP_BOUNDS.minZ + 12);
    expect(Math.hypot(nw.normalX, nw.normalZ)).toBeCloseTo(1, 3);

    // Barrière océanique Sud le long de la côte de Lomé (Ouest, Centre, Est)
    for (const sampleX of [-600, 200, 1200]) {
      const coastZ = sampleCoastlineZ(sampleX, mapData.coastline);
      const expectedLimitZ = Math.min(MAP_BOUNDS.maxZ - 12, coastZ - 10);
      const ocean = grid.resolveCircle(sampleX, coastZ + 250, r);
      expect(ocean.hit).toBe(true);
      expect(ocean.z).toBeLessThanOrEqual(expectedLimitZ + 0.01);
      expect(ocean.normalZ).toBeLessThan(-0.5);
      expect(Number.isFinite(ocean.x)).toBe(true);
      expect(Number.isFinite(ocean.z)).toBe(true);
    }
  });

  it('4. Performance réelle : 1 000 résolutions de collisions en moins de 50 ms (< 0,05 ms/tick)', () => {
    const sampleCount = 1000;
    const queries: Vec2Tuple[] = [];
    const spanX = MAP_BOUNDS.maxX - MAP_BOUNDS.minX - 60;
    const spanZ = MAP_BOUNDS.maxZ - MAP_BOUNDS.minZ - 60;

    // Échantillon déterministe couvrant routes, quartiers denses, bâtiments et côte
    for (let i = 0; i < sampleCount; i += 1) {
      if (i % 4 === 0) {
        const b = mapData.buildings[i % mapData.buildings.length];
        if (b) {
          queries.push([b.centroid[0], b.centroid[1]]);
          continue;
        }
      }
      const gx = MAP_BOUNDS.minX + 30 + ((i * 73) % Math.floor(spanX));
      const gz = MAP_BOUNDS.minZ + 30 + ((i * 137) % Math.floor(spanZ));
      queries.push([gx, gz]);
    }

    // Warmup JIT léger
    for (let i = 0; i < 50; i += 1) {
      const q = queries[i];
      if (q) grid.resolveCircle(q[0], q[1], 1.05);
    }

    const t0 = performance.now();
    let finiteCheck = 0;
    for (let i = 0; i < queries.length; i += 1) {
      const q = queries[i];
      if (!q) continue;
      const res = grid.resolveCircle(q[0], q[1], 1.05);
      if (Number.isFinite(res.x) && Number.isFinite(res.z)) {
        finiteCheck += 1;
      }
    }
    const elapsedMs = performance.now() - t0;

    expect(finiteCheck).toBe(sampleCount);
    expect(elapsedMs).toBeLessThan(50);
  });
});

describe('saveService — mutations économiques pures (véhicules, améliorations, tenues)', () => {
  describe('buyOrSelectVehicle', () => {
    it('refuse l’achat si les FCFA sont insuffisants sans modifier le solde ni la flotte', () => {
      const initial = { ...createDefaultPlayerSave('Kofi'), fcfa: VEHICLES.dr160.priceFcfa - 1 };
      const res = buyOrSelectVehicle(initial, 'dr160');

      expect(res.changed).toBe(false);
      expect(res.error).toBeTruthy();
      expect(res.save.fcfa).toBe(VEHICLES.dr160.priceFcfa - 1);
      expect(res.save.ownedVehicles).toEqual(['zem125']);
      expect(res.save.selectedVehicleId).toBe('zem125');
    });

    it('débite exactement le prix FCFA à l’achat et interdit tout achat en double', () => {
      const initial = { ...createDefaultPlayerSave('Kofi'), fcfa: 10_000 };

      // Achat DR 160 (2 500 FCFA)
      const bought = buyOrSelectVehicle(initial, 'dr160');
      expect(bought.changed).toBe(true);
      expect(bought.error).toBeUndefined();
      expect(bought.save.fcfa).toBe(10_000 - VEHICLES.dr160.priceFcfa);
      expect(bought.save.selectedVehicleId).toBe('dr160');
      expect(bought.save.ownedVehicles).toEqual(['zem125', 'dr160']);
      expect(bought.save.vehicleColors.dr160).toBe(VEHICLES.dr160.defaultColor);
      expect(bought.save.vehicleUpgrades.dr160).toEqual({ speed: 0, turbo: 0, drift: 0, tip: 0 });

      // Re-sélectionner le véhicule déjà sélectionné : no-op sans débit
      const sameAgain = buyOrSelectVehicle(bought.save, 'dr160');
      expect(sameAgain.changed).toBe(false);
      expect(sameAgain.save.fcfa).toBe(bought.save.fcfa);
      expect(sameAgain.save.ownedVehicles).toEqual(['zem125', 'dr160']);

      // Revenir sur zem125 puis repasser sur dr160 : changement de sélection gratuit sans doublon
      const backToZem = buyOrSelectVehicle(bought.save, 'zem125');
      expect(backToZem.changed).toBe(true);
      expect(backToZem.save.fcfa).toBe(bought.save.fcfa);
      expect(backToZem.save.selectedVehicleId).toBe('zem125');

      const reselectDr = buyOrSelectVehicle(backToZem.save, 'dr160');
      expect(reselectDr.changed).toBe(true);
      expect(reselectDr.save.fcfa).toBe(bought.save.fcfa);
      expect(reselectDr.save.selectedVehicleId).toBe('dr160');
      expect(reselectDr.save.ownedVehicles).toEqual(['zem125', 'dr160']);
    });

    it('accepte l’achat au centime exact (solde résiduel = 0 FCFA)', () => {
      const initial = { ...createDefaultPlayerSave('Amina'), fcfa: VEHICLES.prado.priceFcfa };
      const res = buyOrSelectVehicle(initial, 'prado');
      expect(res.changed).toBe(true);
      expect(res.save.fcfa).toBe(0);
      expect(res.save.ownedVehicles).toContain('prado');
      expect(res.save.selectedVehicleId).toBe('prado');
    });
  });

  describe('buyVehicleUpgrade', () => {
    it('refuse l’amélioration sur un véhicule non possédé ou si FCFA insuffisants', () => {
      const base = { ...createDefaultPlayerSave('Kofi'), fcfa: 50_000 };

      const notOwned = buyVehicleUpgrade(base, 'taxi', 'speed');
      expect(notOwned.changed).toBe(false);
      expect(notOwned.error).toBeTruthy();
      expect(notOwned.save.fcfa).toBe(50_000);

      const broke = { ...createDefaultPlayerSave('Kofi'), fcfa: UPGRADE_COSTS.speed[0] - 1 };
      const insufficient = buyVehicleUpgrade(broke, 'zem125', 'speed');
      expect(insufficient.changed).toBe(false);
      expect(insufficient.error).toBeTruthy();
      expect(insufficient.save.fcfa).toBe(UPGRADE_COSTS.speed[0] - 1);
      expect(insufficient.save.vehicleUpgrades.zem125?.speed).toBe(0);
    });

    it('débite chaque palier exactement jusqu’au niveau 5 puis bloque strictement au-delà', () => {
      const totalSpeedCost = UPGRADE_COSTS.speed.reduce((acc, c) => acc + c, 0);
      let current = { ...createDefaultPlayerSave('Kofi'), fcfa: totalSpeedCost + 10_000 };
      let expectedFcfa = current.fcfa;

      for (let lvl = 0; lvl < MAX_UPGRADE_LEVEL; lvl += 1) {
        const expectedCost = UPGRADE_COSTS.speed[lvl] ?? 0;
        const step = buyVehicleUpgrade(current, 'zem125', 'speed');
        expect(step.changed).toBe(true);
        expect(step.error).toBeUndefined();
        expectedFcfa -= expectedCost;
        expect(step.save.fcfa).toBe(expectedFcfa);
        expect(step.save.vehicleUpgrades.zem125?.speed).toBe(lvl + 1);
        current = step.save;
      }

      expect(current.fcfa).toBe(10_000);
      expect(current.vehicleUpgrades.zem125?.speed).toBe(5);

      // Tentative d'achat niveau 6 : refusée même avec 10 000 FCFA disponibles
      const capped = buyVehicleUpgrade(current, 'zem125', 'speed');
      expect(capped.changed).toBe(false);
      expect(capped.error).toContain('5/5');
      expect(capped.save.fcfa).toBe(10_000);
      expect(capped.save.vehicleUpgrades.zem125?.speed).toBe(5);
    });
  });

  describe('buyOrSelectOutfit', () => {
    it('refuse l’achat si FCFA insuffisants sans altérer la sauvegarde', () => {
      const initial = {
        ...createDefaultPlayerSave('Kofi'),
        fcfa: OUTFITS.boubou_royal.priceFcfa - 1,
      };
      const res = buyOrSelectOutfit(initial, 'boubou_royal');

      expect(res.changed).toBe(false);
      expect(res.error).toBeTruthy();
      expect(res.save.fcfa).toBe(OUTFITS.boubou_royal.priceFcfa - 1);
      expect(res.save.ownedOutfits).toEqual(['zem_official']);
      expect(res.save.selectedOutfitId).toBe('zem_official');
    });

    it('débite exactement à l’achat puis sélectionne gratuitement sans doublon', () => {
      const initial = { ...createDefaultPlayerSave('Kofi'), fcfa: 3_000 };

      const bought = buyOrSelectOutfit(initial, 'pagne_wax');
      expect(bought.changed).toBe(true);
      expect(bought.error).toBeUndefined();
      expect(bought.save.fcfa).toBe(3_000 - OUTFITS.pagne_wax.priceFcfa);
      expect(bought.save.selectedOutfitId).toBe('pagne_wax');
      expect(bought.save.ownedOutfits).toEqual(['zem_official', 'pagne_wax']);

      // Re-sélection de la tenue déjà équipée : no-op
      const same = buyOrSelectOutfit(bought.save, 'pagne_wax');
      expect(same.changed).toBe(false);
      expect(same.save.fcfa).toBe(bought.save.fcfa);

      // Aller-retour vers zem_official puis pagne_wax : aucun second débit, aucun doublon
      const switchDefault = buyOrSelectOutfit(bought.save, 'zem_official');
      expect(switchDefault.changed).toBe(true);
      expect(switchDefault.save.fcfa).toBe(bought.save.fcfa);

      const reselectWax = buyOrSelectOutfit(switchDefault.save, 'pagne_wax');
      expect(reselectWax.changed).toBe(true);
      expect(reselectWax.save.fcfa).toBe(bought.save.fcfa);
      expect(reselectWax.save.selectedOutfitId).toBe('pagne_wax');
      expect(reselectWax.save.ownedOutfits).toEqual(['zem_official', 'pagne_wax']);
    });
  });
});
