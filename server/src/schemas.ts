import { z } from 'zod';

const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;
const NICKNAME_REGEX = /^[\p{L}\p{N}_\-\s]+$/u;
const PLAYER_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export const VehicleIdSchema = z.enum(['zem125', 'dr160', 'trail150', 'taxi', 'prado']);
export type VehicleId = z.infer<typeof VehicleIdSchema>;

export const InteriorIdSchema = z.enum([
  'hotel_2_fevrier',
  'garage_228',
  'maquis_mono',
  'grand_marche',
]);
export type InteriorId = z.infer<typeof InteriorIdSchema>;

export const OutfitIdSchema = z.enum([
  'zem_official',
  'pagne_wax',
  'boubou_royal',
  'street_228',
  'helmet_pro',
]);
export type OutfitId = z.infer<typeof OutfitIdSchema>;

export const LightingPresetSchema = z.enum(['sun', 'sunset', 'night']);
export const GameModeSchema = z.enum(['rush', 'career']);
export type GameMode = z.infer<typeof GameModeSchema>;

export const QualityPresetSchema = z.enum(['auto', 'eco', 'high']);
export const RadioChannelSchema = z.enum(['afrobeats', 'lome_night', 'coast_chill', 'off']);

export const VehicleUpgradeLevelsSchema = z.object({
  speed: z.number().int().min(0).max(5),
  turbo: z.number().int().min(0).max(5),
  drift: z.number().int().min(0).max(5),
  tip: z.number().int().min(0).max(5),
});

export const NicknameSchema = z
  .string()
  .trim()
  .min(2, 'Le pseudo doit contenir au moins 2 caractères')
  .max(18, 'Le pseudo ne doit pas dépasser 18 caractères')
  .regex(NICKNAME_REGEX, 'Caractères non autorisés dans le pseudo');

export const PlayerIdSchema = z
  .string()
  .trim()
  .min(4)
  .max(64)
  .regex(PLAYER_ID_REGEX, 'Identifiant joueur invalide');

export const PlayerSaveSchema = z.object({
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
  }),
  updatedAt: z.string().datetime(),
});
export type PlayerSave = z.infer<typeof PlayerSaveSchema>;

export const RegisterPlayerRequestSchema = z.object({
  playerId: PlayerIdSchema.optional(),
  nickname: NicknameSchema,
});
export type RegisterPlayerRequest = z.infer<typeof RegisterPlayerRequestSchema>;

/**
 * Validation structurelle (400) pour POST /api/leaderboard.
 * Les bornes de vraisemblance métier anti-triche (422) sont vérifiées dans middleware/antiCheat.ts.
 */
export const LeaderboardSubmitRequestSchema = z.object({
  playerId: PlayerIdSchema.optional(),
  nickname: NicknameSchema.optional(),
  mode: GameModeSchema,
  scoreFcfa: z.number().int().min(0).max(50_000_000),
  deliveries: z.number().int().min(0).max(10_000),
  bestCombo: z.number().int().min(0).max(10_000),
  vehicleId: VehicleIdSchema,
  durationSec: z.number().int().min(1).max(86_400),
});
export type LeaderboardSubmitRequest = z.infer<typeof LeaderboardSubmitRequestSchema>;

export const LeaderboardVehicleFilterSchema = z.union([z.literal('all'), VehicleIdSchema]);

export const LeaderboardQuerySchema = z.object({
  mode: GameModeSchema.default('rush'),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  vehicle: LeaderboardVehicleFilterSchema.optional(),
  vehicleId: VehicleIdSchema.optional(),
});
export type LeaderboardQuery = z.infer<typeof LeaderboardQuerySchema>;

export interface LeaderboardEntry {
  id: number;
  rank: number;
  playerId: string;
  nickname: string;
  mode: GameMode;
  scoreFcfa: number;
  deliveries: number;
  bestCombo: number;
  vehicleId: VehicleId;
  durationSec: number;
  createdAt: string;
}

/**
 * Crée une sauvegarde initiale côté serveur, strictement conforme à PlayerSaveSchema.
 */
export function createDefaultServerSave(playerId: string, nickname: string): PlayerSave {
  return {
    schemaVersion: 1,
    playerId,
    nickname: nickname.trim(),
    fcfa: 0,
    totalEarnedFcfa: 0,
    totalDeliveries: 0,
    bestRushScoreFcfa: 0,
    bestCombo: 0,
    totalDistanceKm: 0,
    selectedVehicleId: 'zem125',
    ownedVehicles: ['zem125'],
    vehicleColors: {
      zem125: '#FACC15',
    },
    vehicleUpgrades: {
      zem125: { speed: 0, turbo: 0, drift: 0, tip: 0 },
    },
    selectedOutfitId: 'zem_official',
    ownedOutfits: ['zem_official'],
    visitedInteriors: [],
    settings: {
      lighting: 'sun',
      quality: 'auto',
      radio: 'afrobeats',
      sfxVolume: 0.75,
      musicVolume: 0.55,
      satelliteOverlay: false,
    },
    updatedAt: new Date().toISOString(),
  };
}
