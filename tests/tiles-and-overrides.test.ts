/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import lomeMapJson from '../public/map/lome-core.json';
import { SpatialGrid } from '../src/engine/sim/SpatialGrid';
import {
  MAP_BOUNDS,
  TILE_GRID_COLS,
  TILE_GRID_ROWS,
  computeChunkIndex,
  worldToTileCoords,
} from '../src/shared/geo';
import { createDefaultPlayerSave } from '../src/shared/catalog';
import {
  BuildingOverridesFileSchema,
  BuildingTileFileSchema,
  MapDataSchema,
  MapTilesManifestSchema,
  PlayerSaveSchema,
} from '../src/shared/schemas';
import type { CompactOvertureBuilding, MapData } from '../src/shared/types';

const mapData: MapData = MapDataSchema.parse(lomeMapJson);

describe('worldToTileCoords (grille 6×6 Overture)', () => {
  it('conserve computeChunkIndex 4×4 intact et mappe les 4 coins + centre en 6×6', () => {
    expect(TILE_GRID_COLS).toBe(6);
    expect(TILE_GRID_ROWS).toBe(6);

    // Rétro-compatibilité computeChunkIndex 4×4
    expect(computeChunkIndex(MAP_BOUNDS.minX, MAP_BOUNDS.minZ)).toBe(0);
    expect(computeChunkIndex(MAP_BOUNDS.maxX, MAP_BOUNDS.maxZ)).toBe(15);

    // 4 coins de MAP_BOUNDS
    const nw = worldToTileCoords(MAP_BOUNDS.minX, MAP_BOUNDS.minZ);
    expect(nw).toEqual({ row: 0, col: 0, key: 'tile_0_0' });

    const ne = worldToTileCoords(MAP_BOUNDS.maxX, MAP_BOUNDS.minZ);
    expect(ne).toEqual({ row: 0, col: 5, key: 'tile_0_5' });

    const sw = worldToTileCoords(MAP_BOUNDS.minX, MAP_BOUNDS.maxZ);
    expect(sw).toEqual({ row: 5, col: 0, key: 'tile_5_0' });

    const se = worldToTileCoords(MAP_BOUNDS.maxX, MAP_BOUNDS.maxZ);
    expect(se).toEqual({ row: 5, col: 5, key: 'tile_5_5' });

    // Centre de Lomé (Place de l'Indépendance = (0, 0))
    const center = worldToTileCoords(0, 0);
    expect(center.row).toBe(3);
    expect(center.col).toBe(2);
    expect(center.key).toBe('tile_3_2');

    // Clamping hors bornes
    expect(worldToTileCoords(MAP_BOUNDS.minX - 5000, MAP_BOUNDS.minZ - 5000)).toEqual({
      row: 0,
      col: 0,
      key: 'tile_0_0',
    });
    expect(worldToTileCoords(MAP_BOUNDS.maxX + 5000, MAP_BOUNDS.maxZ + 5000)).toEqual({
      row: 5,
      col: 5,
      key: 'tile_5_5',
    });
  });
});

describe('Schémas Zod Overture (Manifest, Tuiles & Overrides)', () => {
  it('valide un MapTilesManifest complet et rejette une source invalide', () => {
    const valid = MapTilesManifestSchema.safeParse({
      version: 1,
      source: 'overture',
      release: '2026-03-18.0',
      cols: 6,
      rows: 6,
      baseUrl: '/map/tiles',
      overridesUrl: '/map/building-overrides.json',
      totalBuildings: 17341,
      tiles: [
        { row: 3, col: 2, count: 642, bytes: 98210 },
        { row: 3, col: 3, count: 511, bytes: 81400 },
      ],
    });
    expect(valid.success).toBe(true);

    const invalid = MapTilesManifestSchema.safeParse({
      version: 1,
      source: 'osm',
      release: '2026-03-18.0',
      cols: 6,
      rows: 6,
      baseUrl: '/map/tiles',
      overridesUrl: '/map/building-overrides.json',
      totalBuildings: -5,
      tiles: [],
    });
    expect(invalid.success).toBe(false);
  });

  it('valide un BuildingTileFile et rejette un footprint impair ou couleur non hex', () => {
    const validTile = BuildingTileFileSchema.safeParse({
      v: 1,
      row: 3,
      col: 2,
      b: [
        {
          id: 'ov_lome_001',
          fp: [20, 20, 32, 20, 32, 30, 20, 30],
          c: [26, 25],
          h: 4.2,
          cat: 'house_tin',
          rt: 'gable',
          wc: '#E8D6BC',
          rc: '#9B4D32',
          cw: 1,
        },
        {
          id: 'ov_lome_002',
          fp: [50, 10, 66, 10, 66, 26, 50, 26],
          c: [58, 18],
          h: 11.5,
          cat: 'shop_mid',
          rt: 'flat',
          wc: '#DCE2E8',
          rc: '#64748B',
          n: 'Pharmacie du Centre',
        },
      ],
    });
    expect(validTile.success).toBe(true);

    // Footprint avec nombre impair de valeurs -> rejeté
    const oddFp = BuildingTileFileSchema.safeParse({
      v: 1,
      row: 3,
      col: 2,
      b: [
        {
          id: 'bad_fp',
          fp: [0, 0, 10, 0, 10],
          c: [5, 5],
          h: 4,
          cat: 'compound',
          rt: 'hip',
          wc: '#E8D6BC',
          rc: '#9B4D32',
        },
      ],
    });
    expect(oddFp.success).toBe(false);

    // Couleur non-hex -> rejetée
    const badColor = BuildingTileFileSchema.safeParse({
      v: 1,
      row: 3,
      col: 2,
      b: [
        {
          id: 'bad_col',
          fp: [0, 0, 10, 0, 10, 10],
          c: [5, 5],
          h: 4,
          cat: 'house_tin',
          rt: 'gable',
          wc: 'red',
          rc: '#9B4D32',
        },
      ],
    });
    expect(badColor.success).toBe(false);
  });

  it('valide un BuildingOverridesFile (ex. Cathédrale de Lomé) et rejette un scale <= 0', () => {
    const validOverrides = BuildingOverridesFileSchema.safeParse({
      version: 1,
      overrides: [
        {
          overtureId: '7e03dd4c-0223-4023-910a-41b49fceab97',
          label: 'Cathédrale du Sacré-Cœur de Lomé',
          modelUrl: '/models/cathedrale_lome.glb',
          position: [845.2, 412.6],
          lat: 6.12517,
          lon: 1.22014,
          offsetY: 0,
          rotationY: 0.42,
          scale: 1,
          footprintRadius: 24,
          colliderRadius: 22,
          allowNearMonument: false,
        },
      ],
    });
    expect(validOverrides.success).toBe(true);

    const badScale = BuildingOverridesFileSchema.safeParse({
      version: 1,
      overrides: [
        {
          overtureId: 'bad_id',
          label: 'Test',
          modelUrl: null,
          position: [0, 0],
          lat: 6.12,
          lon: 1.21,
          offsetY: 0,
          rotationY: 0,
          scale: 0,
          footprintRadius: 12,
        },
      ],
    });
    expect(badScale.success).toBe(false);
  });
});

describe('SpatialGrid dynamique (tuiles Overture + colliders statiques)', () => {
  it('supporte skipCoreBuildings, addTileBuildings, removeTileBuildings et add/removeStaticCircle', () => {
    const grid = new SpatialGrid(mapData, [], { skipCoreBuildings: true });

    // Vérifie qu'un vrai bâtiment core de lome-core.json est ignoré quand skipCoreBuildings: true
    const sampleCore = mapData.buildings[0];
    if (sampleCore) {
      const [cx, cz] = sampleCore.centroid;
      const before = grid.resolveCircle(cx, cz, 0.9);
      // En intérieur des terres (hors limites carte/côte), aucune collision ne doit survenir
      if (cx > MAP_BOUNDS.minX + 30 && cx < MAP_BOUNDS.maxX - 30 && cz > MAP_BOUNDS.minZ + 30 && cz < 400) {
        expect(before.hit).toBe(false);
      }
    }

    // Zone totalement libre près de (35, 35)
    expect(grid.resolveCircle(35, 35, 1.0).hit).toBe(false);

    // Ajoute dynamiquement deux tuiles Overture distinctes
    const tileABuilding: CompactOvertureBuilding = {
      id: 'ov_tile_a_1',
      fp: [30, 30, 42, 30, 42, 42, 30, 42],
      c: [36, 36],
      h: 4.5,
      cat: 'house_tin',
      rt: 'gable',
      wc: '#E5D3B3',
      rc: '#A64B2A',
      cw: 1,
    };

    const tileBBuilding: CompactOvertureBuilding = {
      id: 'ov_tile_b_1',
      fp: [-60, -60, -48, -60, -48, -48, -60, -48],
      c: [-54, -54],
      h: 9.0,
      cat: 'shop_mid',
      rt: 'flat',
      wc: '#D8E0E8',
      rc: '#64748B',
    };

    grid.addTileBuildings('tile_3_2', [tileABuilding]);
    grid.addTileBuildings('tile_2_2', [tileBBuilding]);

    // Collision réelle détectée contre le bâtiment de tile_3_2
    const hitA = grid.resolveCircle(36, 36, 1.0);
    expect(hitA.hit).toBe(true);
    expect(Number.isFinite(hitA.x)).toBe(true);
    expect(Number.isFinite(hitA.z)).toBe(true);
    expect(Math.hypot(hitA.normalX, hitA.normalZ)).toBeCloseTo(1, 3);
    // Le véhicule doit avoir été repoussé hors du carré [30..42]×[30..42]
    const stillInsideA = hitA.x > 30 && hitA.x < 42 && hitA.z > 30 && hitA.z < 42;
    expect(stillInsideA).toBe(false);

    // Collision réelle détectée contre le bâtiment de tile_2_2
    expect(grid.resolveCircle(-54, -54, 1.0).hit).toBe(true);

    // Éviction de tile_3_2 -> la collision disparaît TOTALEMENT, mais tile_2_2 reste intacte !
    grid.removeTileBuildings('tile_3_2');
    const afterEvictA = grid.resolveCircle(36, 36, 1.0);
    expect(afterEvictA.hit).toBe(false);
    expect(afterEvictA.x).toBe(36);
    expect(afterEvictA.z).toBe(36);
    expect(grid.resolveCircle(-54, -54, 1.0).hit).toBe(true);

    // Éviction de tile_2_2 -> plus aucune collision
    grid.removeTileBuildings('tile_2_2');
    expect(grid.resolveCircle(-54, -54, 1.0).hit).toBe(false);

    // Test addStaticCircle / removeStaticCircle (ex. override Cathédrale de Lomé)
    const circleId = 'override_cathedrale_test';
    expect(grid.resolveCircle(120, -80, 1.0).hit).toBe(false);

    grid.addStaticCircle({ id: circleId, x: 120, z: -80, radius: 18 });
    const hitCircle = grid.resolveCircle(125, -80, 1.0);
    expect(hitCircle.hit).toBe(true);
    expect(Math.hypot(hitCircle.x - 120, hitCircle.z - -80)).toBeGreaterThanOrEqual(18.95);

    grid.removeStaticCircle(circleId);
    const afterCircleRemove = grid.resolveCircle(125, -80, 1.0);
    expect(afterCircleRemove.hit).toBe(false);
  });
});

describe('PlayerSaveSchema — réglage satelliteGround & rétro-compatibilité', () => {
  it('définit satelliteGround à true par défaut et hydrate les anciennes sauvegardes sans ce champ', () => {
    const fresh = createDefaultPlayerSave('Pilote Dekon');
    expect(fresh.settings.satelliteGround).toBe(true);

    const parsedFresh = PlayerSaveSchema.parse(fresh);
    expect(parsedFresh.settings.satelliteGround).toBe(true);

    // Ancienne sauvegarde sans `settings.satelliteGround` : doit être validée avec défaut `true`
    const { satelliteGround: _omitted, ...legacySettings } = fresh.settings;
    const legacySavePayload = {
      ...fresh,
      settings: legacySettings,
    };
    const parsedLegacy = PlayerSaveSchema.safeParse(legacySavePayload);
    expect(parsedLegacy.success).toBe(true);
    if (parsedLegacy.success) {
      expect(parsedLegacy.data.settings.satelliteGround).toBe(true);
    }

    // Sauvegarde explicite avec satelliteGround = false conservée intacte
    const disabledParsed = PlayerSaveSchema.parse({
      ...fresh,
      settings: {
        ...fresh.settings,
        satelliteGround: false,
      },
    });
    expect(disabledParsed.settings.satelliteGround).toBe(false);
  });
});

describe('Validation conditionnelle des fichiers générés sur disque (public/map/)', () => {
  const overrideModules = import.meta.glob<unknown>('../public/map/building-overrides.json', {
    eager: true,
    import: 'default',
  });
  const tileModules = import.meta.glob<unknown>('../public/map/tiles/*.json', {
    eager: true,
    import: 'default',
  });

  it('valide public/map/building-overrides.json contre BuildingOverridesFileSchema s’il existe', () => {
    const entries = Object.entries(overrideModules);
    for (const [filePath, raw] of entries) {
      const parsed = BuildingOverridesFileSchema.safeParse(raw);
      expect(parsed.success, `Overrides invalide : ${filePath}`).toBe(true);
    }
  });

  it('valide les tuiles JSON de public/map/tiles/ contre BuildingTileFileSchema si présentes', () => {
    const entries = Object.entries(tileModules);
    for (const [filePath, raw] of entries) {
      const parsed = BuildingTileFileSchema.safeParse(raw);
      expect(parsed.success, `Tuile invalide : ${filePath}`).toBe(true);
    }
  });
});
