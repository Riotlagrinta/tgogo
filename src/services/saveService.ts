import {
  DEFAULT_VEHICLE_UPGRADES,
  MAX_UPGRADE_LEVEL,
  OUTFITS,
  VEHICLES,
  createDefaultPlayerSave,
  getUpgradeCost,
} from '../shared/catalog';
import { PlayerSaveSchema } from '../shared/schemas';
import type {
  InteriorId,
  OutfitId,
  PlayerSave,
  UpgradeStatKey,
  VehicleId,
  VehicleUpgradeLevels,
} from '../shared/types';
import {
  type PlayerAuth,
  checkApiHealth,
  clearStoredAuth,
  getCloudSave,
  loadStoredAuth,
  putCloudSave,
  registerPlayer,
} from './apiClient';

const SAVE_STORAGE_KEY = 'tgogo_save_v1';
const CLOUD_SYNC_DEBOUNCE_MS = 2000;

let cloudSyncTimer: ReturnType<typeof setTimeout> | null = null;
let latestPendingSave: PlayerSave | null = null;
let syncInFlight = false;

export interface SaveMutationResult {
  readonly save: PlayerSave;
  readonly changed: boolean;
  readonly error?: string;
}

export function loadLocalSave(): PlayerSave {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return createDefaultPlayerSave();
    }
    const raw = window.localStorage.getItem(SAVE_STORAGE_KEY);
    if (!raw) {
      const fresh = createDefaultPlayerSave();
      persistLocalSave(fresh);
      return fresh;
    }
    const parsedJson: unknown = JSON.parse(raw);
    const validated = PlayerSaveSchema.safeParse(parsedJson);
    if (validated.success) {
      return validated.data;
    }
    const fallback = createDefaultPlayerSave();
    persistLocalSave(fallback);
    return fallback;
  } catch {
    return createDefaultPlayerSave();
  }
}

export function persistLocalSave(save: PlayerSave): PlayerSave {
  const normalized: PlayerSave = {
    ...save,
    updatedAt: new Date().toISOString(),
  };
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const validated = PlayerSaveSchema.safeParse(normalized);
      if (validated.success) {
        window.localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(validated.data));
        return validated.data;
      }
    }
  } catch {
    // Stockage saturé : on conserve l'état en mémoire
  }
  return normalized;
}

async function ensureAuthAndPush(
  save: PlayerSave
): Promise<{ save: PlayerSave; online: boolean }> {
  let auth: PlayerAuth | null = loadStoredAuth();

  if (!auth) {
    const reg = await registerPlayer(save.nickname);
    if (!reg.ok) {
      return { save, online: false };
    }
    auth = reg.data.auth;
  }

  const alignedSave: PlayerSave =
    save.playerId === auth.playerId
      ? save
      : persistLocalSave({
          ...save,
          playerId: auth.playerId,
        });

  const putRes = await putCloudSave(auth, alignedSave);
  if (putRes.ok) {
    return { save: alignedSave, online: true };
  }

  // Si le jeton local n'est plus reconnu par le serveur (ex. base réinitialisée), on ré-enregistre proprement
  if (putRes.unauthorized) {
    clearStoredAuth();
    const reReg = await registerPlayer(alignedSave.nickname);
    if (!reReg.ok) {
      return { save: alignedSave, online: false };
    }
    const reAligned = persistLocalSave({
      ...alignedSave,
      playerId: reReg.data.auth.playerId,
    });
    const retryPut = await putCloudSave(reReg.data.auth, reAligned);
    return { save: reAligned, online: retryPut.ok };
  }

  return { save: alignedSave, online: !putRes.offline };
}

export function scheduleCloudSync(
  save: PlayerSave,
  onSyncComplete?: (result: { save: PlayerSave; online: boolean }) => void
): void {
  latestPendingSave = save;
  if (cloudSyncTimer !== null) {
    clearTimeout(cloudSyncTimer);
  }
  cloudSyncTimer = setTimeout(() => {
    cloudSyncTimer = null;
    void flushCloudSync(onSyncComplete);
  }, CLOUD_SYNC_DEBOUNCE_MS);
}

export async function flushCloudSync(
  onSyncComplete?: (result: { save: PlayerSave; online: boolean }) => void
): Promise<{ save: PlayerSave; online: boolean } | null> {
  if (syncInFlight || !latestPendingSave) {
    return null;
  }
  const target = latestPendingSave;
  latestPendingSave = null;
  syncInFlight = true;
  try {
    const result = await ensureAuthAndPush(target);
    onSyncComplete?.(result);
    return result;
  } finally {
    syncInFlight = false;
    if (latestPendingSave) {
      scheduleCloudSync(latestPendingSave, onSyncComplete);
    }
  }
}

export async function bootstrapCloudSync(
  localSave: PlayerSave
): Promise<{ save: PlayerSave; online: boolean }> {
  const health = await checkApiHealth();
  if (!health.ok) {
    return { save: localSave, online: false };
  }

  const existingAuth = loadStoredAuth();
  if (!existingAuth) {
    return ensureAuthAndPush(localSave);
  }

  const remoteRes = await getCloudSave(existingAuth);
  if (remoteRes.ok) {
    const remoteSave = remoteRes.data.save;
    const localRichness = localSave.totalEarnedFcfa + localSave.totalDeliveries * 100;
    const remoteRichness = remoteSave.totalEarnedFcfa + remoteSave.totalDeliveries * 100;

    if (remoteRichness > localRichness) {
      const merged = persistLocalSave(remoteSave);
      return { save: merged, online: true };
    }
    return ensureAuthAndPush(localSave);
  }

  if (remoteRes.unauthorized) {
    clearStoredAuth();
    return ensureAuthAndPush(localSave);
  }

  return { save: localSave, online: !remoteRes.offline };
}

// ==================== MUTATIONS IMMUTABLES PURES DU PLAYERSAVE ====================

export function updatePlayerNickname(save: PlayerSave, rawNickname: string): SaveMutationResult {
  const cleaned = rawNickname
    .trim()
    .replace(/[^\p{L}\p{N}_\-\s]/gu, '')
    .slice(0, 18)
    .trim();

  if (cleaned.length < 2) {
    return {
      save,
      changed: false,
      error: 'Le pseudo doit contenir au moins 2 caractères.',
    };
  }
  if (cleaned === save.nickname) {
    return { save, changed: false };
  }
  return {
    save: {
      ...save,
      nickname: cleaned,
      updatedAt: new Date().toISOString(),
    },
    changed: true,
  };
}

export function buyOrSelectVehicle(save: PlayerSave, vehicleId: VehicleId): SaveMutationResult {
  const spec = VEHICLES[vehicleId];
  const alreadyOwned = save.ownedVehicles.includes(vehicleId);

  if (alreadyOwned) {
    if (save.selectedVehicleId === vehicleId) {
      return { save, changed: false };
    }
    return {
      save: {
        ...save,
        selectedVehicleId: vehicleId,
        vehicleColors: {
          ...save.vehicleColors,
          [vehicleId]: save.vehicleColors[vehicleId] ?? spec.defaultColor,
        },
        vehicleUpgrades: {
          ...save.vehicleUpgrades,
          [vehicleId]: save.vehicleUpgrades[vehicleId] ?? { ...DEFAULT_VEHICLE_UPGRADES },
        },
        updatedAt: new Date().toISOString(),
      },
      changed: true,
    };
  }

  if (save.fcfa < spec.priceFcfa) {
    const missing = spec.priceFcfa - save.fcfa;
    return {
      save,
      changed: false,
      error: `Il manque ${missing.toLocaleString('fr-FR')} FCFA pour acheter ${spec.name}.`,
    };
  }

  return {
    save: {
      ...save,
      fcfa: save.fcfa - spec.priceFcfa,
      selectedVehicleId: vehicleId,
      ownedVehicles: [...save.ownedVehicles, vehicleId],
      vehicleColors: {
        ...save.vehicleColors,
        [vehicleId]: save.vehicleColors[vehicleId] ?? spec.defaultColor,
      },
      vehicleUpgrades: {
        ...save.vehicleUpgrades,
        [vehicleId]: save.vehicleUpgrades[vehicleId] ?? { ...DEFAULT_VEHICLE_UPGRADES },
      },
      updatedAt: new Date().toISOString(),
    },
    changed: true,
  };
}

export function setVehicleColor(
  save: PlayerSave,
  vehicleId: VehicleId,
  hexColor: string
): SaveMutationResult {
  if (!/^#[0-9A-Fa-f]{6}$/.test(hexColor)) {
    return { save, changed: false, error: 'Couleur invalide.' };
  }
  if (!save.ownedVehicles.includes(vehicleId)) {
    return { save, changed: false, error: 'Achetez ce véhicule avant de le repeindre.' };
  }
  if (save.vehicleColors[vehicleId]?.toUpperCase() === hexColor.toUpperCase()) {
    return { save, changed: false };
  }

  return {
    save: {
      ...save,
      vehicleColors: {
        ...save.vehicleColors,
        [vehicleId]: hexColor,
      },
      updatedAt: new Date().toISOString(),
    },
    changed: true,
  };
}

export function buyVehicleUpgrade(
  save: PlayerSave,
  vehicleId: VehicleId,
  statKey: UpgradeStatKey
): SaveMutationResult {
  if (!save.ownedVehicles.includes(vehicleId)) {
    return { save, changed: false, error: 'Véhicule non possédé.' };
  }

  const currentLevels: VehicleUpgradeLevels = {
    ...(save.vehicleUpgrades[vehicleId] ?? DEFAULT_VEHICLE_UPGRADES),
  };
  const currentLvl = currentLevels[statKey];

  if (currentLvl >= MAX_UPGRADE_LEVEL) {
    return { save, changed: false, error: 'Niveau maximum (5/5) déjà atteint.' };
  }

  const cost = getUpgradeCost(statKey, currentLvl);
  if (cost === null) {
    return { save, changed: false, error: 'Amélioration indisponible.' };
  }

  if (save.fcfa < cost) {
    const missing = cost - save.fcfa;
    return {
      save,
      changed: false,
      error: `Il manque ${missing.toLocaleString('fr-FR')} FCFA pour cette préparation.`,
    };
  }

  const nextLevels: VehicleUpgradeLevels = {
    ...currentLevels,
    [statKey]: currentLvl + 1,
  };

  return {
    save: {
      ...save,
      fcfa: save.fcfa - cost,
      vehicleUpgrades: {
        ...save.vehicleUpgrades,
        [vehicleId]: nextLevels,
      },
      updatedAt: new Date().toISOString(),
    },
    changed: true,
  };
}

export function buyOrSelectOutfit(save: PlayerSave, outfitId: OutfitId): SaveMutationResult {
  const spec = OUTFITS[outfitId];
  const alreadyOwned = save.ownedOutfits.includes(outfitId);

  if (alreadyOwned) {
    if (save.selectedOutfitId === outfitId) {
      return { save, changed: false };
    }
    return {
      save: {
        ...save,
        selectedOutfitId: outfitId,
        updatedAt: new Date().toISOString(),
      },
      changed: true,
    };
  }

  if (save.fcfa < spec.priceFcfa) {
    const missing = spec.priceFcfa - save.fcfa;
    return {
      save,
      changed: false,
      error: `Il manque ${missing.toLocaleString('fr-FR')} FCFA pour ${spec.name}.`,
    };
  }

  return {
    save: {
      ...save,
      fcfa: save.fcfa - spec.priceFcfa,
      selectedOutfitId: outfitId,
      ownedOutfits: [...save.ownedOutfits, outfitId],
      updatedAt: new Date().toISOString(),
    },
    changed: true,
  };
}

export function updatePlayerSettings(
  save: PlayerSave,
  partial: Partial<PlayerSave['settings']>
): PlayerSave {
  return {
    ...save,
    settings: {
      ...save.settings,
      ...partial,
      sfxVolume: Math.max(0, Math.min(1, partial.sfxVolume ?? save.settings.sfxVolume)),
      musicVolume: Math.max(0, Math.min(1, partial.musicVolume ?? save.settings.musicVolume)),
    },
    updatedAt: new Date().toISOString(),
  };
}

export function recordSessionEarnings(
  save: PlayerSave,
  payload: {
    deltaFcfa?: number;
    deliveryCompleted?: boolean;
    combo?: number;
    rushScoreFcfa?: number;
    distanceDeltaKm?: number;
  }
): PlayerSave {
  const safeDelta = Math.max(0, Math.round(payload.deltaFcfa ?? 0));
  const safeDist = Math.max(0, payload.distanceDeltaKm ?? 0);
  const nextCombo = Math.max(save.bestCombo, Math.round(payload.combo ?? 0));
  const nextRush = Math.max(save.bestRushScoreFcfa, Math.round(payload.rushScoreFcfa ?? 0));

  return {
    ...save,
    fcfa: Math.min(50_000_000, save.fcfa + safeDelta),
    totalEarnedFcfa: Math.min(500_000_000, save.totalEarnedFcfa + safeDelta),
    totalDeliveries: save.totalDeliveries + (payload.deliveryCompleted ? 1 : 0),
    bestCombo: nextCombo,
    bestRushScoreFcfa: nextRush,
    totalDistanceKm: Number((save.totalDistanceKm + safeDist).toFixed(3)),
    updatedAt: new Date().toISOString(),
  };
}

export function markInteriorVisited(save: PlayerSave, interiorId: InteriorId): PlayerSave {
  if (save.visitedInteriors.includes(interiorId)) {
    return save;
  }
  return {
    ...save,
    visitedInteriors: [...save.visitedInteriors, interiorId],
    updatedAt: new Date().toISOString(),
  };
}
