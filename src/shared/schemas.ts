import { z } from 'zod';
import type {
  BuildingOverrideEntry,
  BuildingOverridesFile,
  BuildingTileFile,
  CompactOvertureBuilding,
  LeaderboardSubmission,
  MapData,
  MapTileMeta,
  MapTilesManifest,
  PlayerSave,
  VehicleUpgradeLevels,
} from './types';

const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;
const NICKNAME_REGEX = /^[\p{L}\p{N}_\-\s]+$/u;

export const Vec2TupleSchema = z.tuple([z.number().finite(), z.number().finite()]);

export const RoadKindSchema = z.enum(['primary', 'secondary', 'tertiary', 'residential']);

export const BuildingKindSchema = z.enum([
  'commercial',
  'residential',
  'civic',
  'landmark',
  'market',
]);

export const BuildingCategorySchema = z.enum([
  'house_tin',
  'compound',
  'shop_mid',
  'tower',
  'institution',
]);

export const RoofTypeSchema = z.enum(['gable', 'hip', 'flat']);

export const VehicleIdSchema = z.enum(['zem125', 'dr160', 'trail150', 'taxi', 'prado']);

export const InteriorIdSchema = z.enum([
  'hotel_2_fevrier',
  'garage_228',
  'maquis_mono',
  'grand_marche',
]);

export const OutfitIdSchema = z.enum([
  'zem_official',
  'pagne_wax',
  'boubou_royal',
  'street_228',
  'helmet_pro',
]);

export const LightingPresetSchema = z.enum(['sun', 'sunset', 'night']);

export const GameModeSchema = z.enum(['rush', 'career']);

export const QualityPresetSchema = z.enum(['auto', 'eco', 'high']);

export const RadioChannelSchema = z.enum(['afrobeats', 'lome_night', 'coast_chill', 'off']);

export const MapBoundsSchema = z
  .object({
    minX: z.number().finite(),
    maxX: z.number().finite(),
    minZ: z.number().finite(),
    maxZ: z.number().finite(),
  })
  .refine((b) => b.maxX > b.minX && b.maxZ > b.minZ, {
    message: 'Les bornes de carte doivent avoir maxX > minX et maxZ > minZ',
  });

export const MapRoadSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).optional(),
  kind: RoadKindSchema,
  width: z.number().positive().max(40),
  lanes: z.number().int().min(1).max(6),
  oneway: z.boolean().optional(),
  points: z.array(Vec2TupleSchema).min(2),
});

export const MapBuildingSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).optional(),
  kind: BuildingKindSchema,
  height: z.number().min(2).max(120),
  roofColor: z.string().regex(HEX_COLOR_REGEX),
  wallColor: z.string().regex(HEX_COLOR_REGEX),
  chunk: z.number().int().min(0).max(15),
  footprint: z.array(Vec2TupleSchema).min(3),
  centroid: Vec2TupleSchema,
});

export const MapGreenAreaSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).optional(),
  polygon: z.array(Vec2TupleSchema).min(3),
});

export const MapDistrictSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  position: Vec2TupleSchema,
});

export const MapLandmarkSchema = z.object({
  id: InteriorIdSchema,
  name: z.string().min(1),
  subtitle: z.string().min(1),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  position: Vec2TupleSchema,
  entrancePosition: Vec2TupleSchema,
  rotationY: z.number().finite(),
  exclusionRadius: z.number().positive().max(250),
  accentColor: z.string().regex(HEX_COLOR_REGEX),
});

export const MapMonumentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  subtitle: z.string().min(1),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  position: Vec2TupleSchema,
  rotationY: z.number().finite(),
  exclusionRadius: z.number().positive().max(250),
});

export const MapRoadGraphNodeSchema = z.object({
  id: z.number().int().nonnegative(),
  x: z.number().finite(),
  z: z.number().finite(),
  neighbors: z.array(z.number().int().nonnegative()),
});

export const MapRoadGraphEdgeSchema = z.object({
  from: z.number().int().nonnegative(),
  to: z.number().int().nonnegative(),
  length: z.number().positive(),
  kind: RoadKindSchema,
  roadName: z.string().min(1).optional(),
});

export const MapRoadGraphSchema = z.object({
  nodes: z.array(MapRoadGraphNodeSchema).min(2),
  edges: z.array(MapRoadGraphEdgeSchema).min(1),
});

export const MapTileMetaSchema: z.ZodType<MapTileMeta> = z.object({
  row: z.number().int().nonnegative(),
  col: z.number().int().nonnegative(),
  file: z.string().min(1).optional(),
  count: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
});

export const MapTilesManifestSchema: z.ZodType<MapTilesManifest> = z.object({
  version: z.literal(1),
  source: z.literal('overture'),
  release: z.string().min(1),
  cols: z.number().int().min(1).max(32),
  rows: z.number().int().min(1).max(32),
  baseUrl: z.string().min(1),
  overridesUrl: z.string().min(1),
  totalBuildings: z.number().int().nonnegative(),
  tiles: z.array(MapTileMetaSchema),
});

export const CompactOvertureBuildingSchema: z.ZodType<CompactOvertureBuilding> = z.object({
  id: z.string().min(1).optional(),
  fp: z
    .array(z.number().finite())
    .min(6)
    .refine((arr) => arr.length % 2 === 0, {
      message: 'Le tableau fp doit contenir un nombre pair de coordonnées [x, z, ...]',
    }),
  c: Vec2TupleSchema.optional(),
  h: z.number().positive().max(250),
  cat: BuildingCategorySchema,
  rt: RoofTypeSchema,
  wc: z.string().regex(HEX_COLOR_REGEX),
  rc: z.string().regex(HEX_COLOR_REGEX),
  cw: z.literal(1).optional(),
  n: z.string().min(1).optional(),
});

export const BuildingTileFileSchema: z.ZodType<BuildingTileFile> = z.object({
  v: z.literal(1),
  row: z.number().int().nonnegative(),
  col: z.number().int().nonnegative(),
  b: z.array(CompactOvertureBuildingSchema),
});

export const BuildingOverrideEntrySchema: z.ZodType<BuildingOverrideEntry> = z.object({
  overtureId: z.string().min(1),
  label: z.string().min(1),
  modelUrl: z.string().min(1).nullable(),
  position: Vec2TupleSchema,
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  offsetY: z.number().finite(),
  rotationY: z.number().finite(),
  scale: z.number().positive().max(100),
  footprintRadius: z.number().positive().max(500),
  colliderRadius: z.number().positive().max(500).optional(),
  allowNearMonument: z.boolean().optional(),
});

export const BuildingOverridesFileSchema: z.ZodType<BuildingOverridesFile> = z.object({
  version: z.literal(1),
  overrides: z.array(BuildingOverrideEntrySchema),
});

export const MapDataSchema: z.ZodType<MapData> = z.object({
  version: z.literal(1),
  source: z.enum(['osm', 'fallback']),
  generatedAt: z.string().datetime(),
  origin: z.object({
    name: z.string().min(1),
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
  }),
  bounds: MapBoundsSchema,
  grid: z.object({
    cols: z.number().int().min(1).max(16),
    rows: z.number().int().min(1).max(16),
  }),
  coastline: z.array(Vec2TupleSchema).min(2),
  roads: z.array(MapRoadSchema).min(1),
  buildings: z.array(MapBuildingSchema).max(4000),
  parks: z.array(MapGreenAreaSchema),
  districts: z.array(MapDistrictSchema).min(1),
  landmarks: z.array(MapLandmarkSchema).length(4),
  monuments: z.array(MapMonumentSchema).min(2),
  roadGraph: MapRoadGraphSchema,
  tilesManifest: MapTilesManifestSchema.optional(),
  stats: z.object({
    roadCount: z.number().int().nonnegative(),
    buildingCount: z.number().int().nonnegative(),
    parkCount: z.number().int().nonnegative(),
    graphNodeCount: z.number().int().nonnegative(),
    graphEdgeCount: z.number().int().nonnegative(),
  }),
});

export const VehicleUpgradeLevelsSchema: z.ZodType<VehicleUpgradeLevels> = z.object({
  speed: z.number().int().min(0).max(5),
  turbo: z.number().int().min(0).max(5),
  drift: z.number().int().min(0).max(5),
  tip: z.number().int().min(0).max(5),
});

const NicknameSchema = z
  .string()
  .trim()
  .min(2, 'Le pseudo doit contenir au moins 2 caractères')
  .max(18, 'Le pseudo ne doit pas dépasser 18 caractères')
  .regex(NICKNAME_REGEX, 'Caractères non autorisés dans le pseudo');

const PlayerIdSchema = z
  .string()
  .trim()
  .min(4)
  .max(64)
  .regex(/^[a-zA-Z0-9_-]+$/, 'Identifiant joueur invalide');

const PlayerSaveObjectSchema = z.object({
  schemaVersion: z.literal(1),
  playerId: PlayerIdSchema,
  nickname: NicknameSchema,
  fcfa: z.number().int().min(0).max(50_000_000),
  totalEarnedFcfa: z.number().int().min(0).max(500_000_000),
  totalDeliveries: z.number().int().min(0).max(1_000_000),
  bestRushScoreFcfa: z.number().int().min(0).max(5_000_000),
  bestCombo: z.number().int().min(0).max(500),
  totalDistanceKm: z.number().min(0).max(1_000_000),
  selectedVehicleId: VehicleIdSchema,
  ownedVehicles: z.array(VehicleIdSchema).min(1).max(5),
  vehicleColors: z.record(VehicleIdSchema, z.string().regex(HEX_COLOR_REGEX)),
  vehicleUpgrades: z.record(VehicleIdSchema, VehicleUpgradeLevelsSchema),
  selectedOutfitId: OutfitIdSchema,
  ownedOutfits: z.array(OutfitIdSchema).min(1).max(5),
  visitedInteriors: z.array(InteriorIdSchema).max(4),
  settings: z.object({
    lighting: LightingPresetSchema,
    quality: QualityPresetSchema,
    radio: RadioChannelSchema,
    sfxVolume: z.number().min(0).max(1),
    musicVolume: z.number().min(0).max(1),
    satelliteOverlay: z.boolean(),
    satelliteGround: z.boolean().default(true),
  }),
  updatedAt: z.string().datetime(),
});

// Vérification statique stricte de conformité de la sortie avec PlayerSave
const _assertPlayerSaveOutput: z.ZodType<PlayerSave, z.ZodTypeDef, unknown> =
  PlayerSaveObjectSchema;
void _assertPlayerSaveOutput;

export const PlayerSaveSchema: z.ZodType<PlayerSave> =
  PlayerSaveObjectSchema as unknown as z.ZodType<PlayerSave>;

export const RegisterPlayerRequestSchema = z.object({
  playerId: PlayerIdSchema.optional(),
  nickname: NicknameSchema,
});

export const LeaderboardSubmitRequestSchema: z.ZodType<LeaderboardSubmission> = z
  .object({
    playerId: PlayerIdSchema,
    nickname: NicknameSchema,
    mode: GameModeSchema,
    scoreFcfa: z.number().int().min(0).max(500_000),
    deliveries: z.number().int().min(0).max(200),
    bestCombo: z.number().int().min(0).max(100),
    vehicleId: VehicleIdSchema,
    durationSec: z.number().int().min(10).max(3600),
  })
  .superRefine((data, ctx) => {
    const fcfaPerSecond = data.scoreFcfa / data.durationSec;
    if (fcfaPerSecond > 600) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['scoreFcfa'],
        message: 'Score incohérent par rapport à la durée de session',
      });
    }

    if (data.mode === 'rush' && data.durationSec > 600) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['durationSec'],
        message: 'La durée maximale d’une session Street Rush est de 600 secondes',
      });
    }

    const maxPlausibleScore = Math.max(5_000, data.deliveries * 8_000 + data.bestCombo * 1_500);
    if (data.scoreFcfa > maxPlausibleScore) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['scoreFcfa'],
        message: 'Score supérieur au plafond cohérent pour ce nombre de courses',
      });
    }

    const maxPlausibleCombo = data.deliveries === 0 ? 5 : data.deliveries + 5;
    if (data.bestCombo > maxPlausibleCombo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['bestCombo'],
        message: 'Combo incohérent par rapport au nombre de courses',
      });
    }
  });

export const LeaderboardQuerySchema = z.object({
  mode: GameModeSchema.default('rush'),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  vehicleId: VehicleIdSchema.optional(),
});

export type RegisterPlayerRequest = z.infer<typeof RegisterPlayerRequestSchema>;
export type LeaderboardQuery = z.infer<typeof LeaderboardQuerySchema>;
