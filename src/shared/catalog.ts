import type {
  EffectiveVehicleStats,
  InteriorCatalogItem,
  InteriorId,
  OutfitId,
  OutfitSpec,
  PlayerSave,
  UpgradeStatKey,
  VehicleColorSwatch,
  VehicleId,
  VehicleSpec,
  VehicleUpgradeLevels,
} from './types';

export const MAX_UPGRADE_LEVEL = 5;

export const DEFAULT_VEHICLE_UPGRADES: Readonly<VehicleUpgradeLevels> = {
  speed: 0,
  turbo: 0,
  drift: 0,
  tip: 0,
};

export const VEHICLES: Record<VehicleId, VehicleSpec> = {
  zem125: {
    id: 'zem125',
    name: 'Zem 125 Classic',
    tagline: 'La légende jaune de Lomé — agile dans les ruelles d’Assigamé.',
    category: 'moto',
    priceFcfa: 0,
    topSpeedKmh: 78,
    acceleration: 11.5,
    handling: 82,
    braking: 18,
    offroadGrip: 0.72,
    nitroCapacity: 3.2,
    nitroPower: 1.24,
    tipBonusPct: 0,
    durability: 65,
    defaultColor: '#FACC15',
    dimensions: { width: 0.85, height: 1.25, length: 2.05 },
  },
  dr160: {
    id: 'dr160',
    name: 'DR 160 Turbo',
    tagline: 'Sportive nerveuse taillée pour avaler l’Avenue de la Libération.',
    category: 'moto',
    priceFcfa: 2500,
    topSpeedKmh: 108,
    acceleration: 15.8,
    handling: 88,
    braking: 22,
    offroadGrip: 0.66,
    nitroCapacity: 4.0,
    nitroPower: 1.32,
    tipBonusPct: 10,
    durability: 72,
    defaultColor: '#DC2626',
    dimensions: { width: 0.88, height: 1.22, length: 2.12 },
  },
  trail150: {
    id: 'trail150',
    name: 'Trail 150 Mono',
    tagline: 'Suspensions hautes et grip sable : roi de la Plage du Mono.',
    category: 'moto',
    priceFcfa: 4500,
    topSpeedKmh: 98,
    acceleration: 14.2,
    handling: 90,
    braking: 20,
    offroadGrip: 0.96,
    nitroCapacity: 3.8,
    nitroPower: 1.28,
    tipBonusPct: 15,
    durability: 84,
    defaultColor: '#15803D',
    dimensions: { width: 0.92, height: 1.38, length: 2.18 },
  },
  taxi: {
    id: 'taxi',
    name: 'Taxi Lomé Clim',
    tagline: 'Berline jaune & noire climatisée — gros pourboires des clients pressés.',
    category: 'car',
    priceFcfa: 7500,
    topSpeedKmh: 118,
    acceleration: 13.6,
    handling: 76,
    braking: 21,
    offroadGrip: 0.62,
    nitroCapacity: 4.4,
    nitroPower: 1.28,
    tipBonusPct: 25,
    durability: 90,
    defaultColor: '#FACC15',
    dimensions: { width: 1.82, height: 1.48, length: 4.35 },
  },
  prado: {
    id: 'prado',
    name: 'Prado VIP 228',
    tagline: 'SUV de prestige de la Place de l’Indépendance — blindé et ultra-rapide.',
    category: 'car',
    priceFcfa: 14000,
    topSpeedKmh: 134,
    acceleration: 16.4,
    handling: 80,
    braking: 23,
    offroadGrip: 0.92,
    nitroCapacity: 5.0,
    nitroPower: 1.35,
    tipBonusPct: 40,
    durability: 100,
    defaultColor: '#F8FAFC',
    dimensions: { width: 2.02, height: 1.88, length: 4.85 },
  },
};

export const VEHICLE_LIST: readonly VehicleSpec[] = [
  VEHICLES.zem125,
  VEHICLES.dr160,
  VEHICLES.trail150,
  VEHICLES.taxi,
  VEHICLES.prado,
];

function clampUpgradeLevel(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(MAX_UPGRADE_LEVEL, Math.floor(value)));
}

/**
 * Calcule les statistiques effectives d'un véhicule en appliquant ses niveaux d'amélioration (0..5).
 */
export function getEffectiveVehicleStats(
  spec: VehicleSpec,
  upgrades?: Partial<VehicleUpgradeLevels>
): EffectiveVehicleStats {
  const speedLvl = clampUpgradeLevel(upgrades?.speed);
  const turboLvl = clampUpgradeLevel(upgrades?.turbo);
  const driftLvl = clampUpgradeLevel(upgrades?.drift);
  const tipLvl = clampUpgradeLevel(upgrades?.tip);

  return {
    topSpeedKmh: Math.round(spec.topSpeedKmh * (1 + speedLvl * 0.045)),
    acceleration: Number((spec.acceleration * (1 + speedLvl * 0.06)).toFixed(2)),
    handling: Math.min(100, Math.round(spec.handling + driftLvl * 3.5)),
    braking: Number((spec.braking * (1 + driftLvl * 0.05)).toFixed(2)),
    offroadGrip: Number(Math.min(1, spec.offroadGrip + driftLvl * 0.03).toFixed(2)),
    nitroCapacity: Number((spec.nitroCapacity * (1 + turboLvl * 0.14)).toFixed(2)),
    nitroPower: Number((spec.nitroPower + turboLvl * 0.035).toFixed(3)),
    tipBonusPct: spec.tipBonusPct + tipLvl * 8,
    durability: Math.min(100, spec.durability + Math.floor(driftLvl * 2)),
  };
}

export const OUTFITS: Record<OutfitId, OutfitSpec> = {
  zem_official: {
    id: 'zem_official',
    name: 'Gilet Zem Officiel',
    description: 'Le gilet jaune haute visibilité iconique des conducteurs de Lomé.',
    priceFcfa: 0,
    primaryColor: '#FACC15',
    secondaryColor: '#1E293B',
    accentColor: '#15803D',
    hasHelmet: false,
  },
  pagne_wax: {
    id: 'pagne_wax',
    name: 'Chemise Pagne Wax',
    description: 'Tissu Wax coloré d’Assigamé aux motifs dorés et indigo.',
    priceFcfa: 800,
    primaryColor: '#EA580C',
    secondaryColor: '#1D4ED8',
    accentColor: '#FACC15',
    hasHelmet: false,
  },
  street_228: {
    id: 'street_228',
    name: 'Street 228 Deckon',
    description: 'Hoodie urbain noir asphalte aux liserés vert-jaune-rouge.',
    priceFcfa: 1200,
    primaryColor: '#18181B',
    secondaryColor: '#15803D',
    accentColor: '#DC2626',
    hasHelmet: false,
  },
  helmet_pro: {
    id: 'helmet_pro',
    name: 'Pilote Casque Pro',
    description: 'Veste racing respirante et casque intégral visière miroir.',
    priceFcfa: 1500,
    primaryColor: '#DC2626',
    secondaryColor: '#0F172A',
    accentColor: '#F8FAFC',
    hasHelmet: true,
    helmetColor: '#FACC15',
  },
  boubou_royal: {
    id: 'boubou_royal',
    name: 'Boubou Royal Brodé',
    description: 'Grand boubou blanc perle brodé fil d’or — classe absolue au 2 Février.',
    priceFcfa: 2200,
    primaryColor: '#F8FAFC',
    secondaryColor: '#CA8A04',
    accentColor: '#15803D',
    hasHelmet: false,
  },
};

export const OUTFIT_LIST: readonly OutfitSpec[] = [
  OUTFITS.zem_official,
  OUTFITS.pagne_wax,
  OUTFITS.street_228,
  OUTFITS.helmet_pro,
  OUTFITS.boubou_royal,
];

export const VEHICLE_COLOR_SWATCHES: readonly VehicleColorSwatch[] = [
  { id: 'jaune_zem', name: 'Jaune Zem', hex: '#FACC15' },
  { id: 'noir_asphalte', name: 'Noir Asphalte', hex: '#18181B' },
  { id: 'rouge_flamboyant', name: 'Rouge Flamboyant', hex: '#DC2626' },
  { id: 'vert_togo', name: 'Vert Togo', hex: '#15803D' },
  { id: 'bleu_atlantique', name: 'Bleu Atlantique', hex: '#1D4ED8' },
  { id: 'blanc_perle', name: 'Blanc Perle', hex: '#F8FAFC' },
  { id: 'orange_harmattan', name: 'Orange Harmattan', hex: '#EA580C' },
  { id: 'or_royal', name: 'Or Royal', hex: '#CA8A04' },
];

/** Coûts en FCFA des niveaux 1 à 5 pour chaque catégorie d'amélioration au Garage 228 */
export const UPGRADE_COSTS: Record<
  UpgradeStatKey,
  readonly [number, number, number, number, number]
> = {
  speed: [500, 1200, 2400, 4200, 7000],
  turbo: [450, 1100, 2200, 3800, 6500],
  drift: [400, 950, 1900, 3400, 5800],
  tip: [600, 1400, 2800, 5000, 8500],
};

export function getUpgradeCost(stat: UpgradeStatKey, currentLevel: number): number | null {
  if (currentLevel < 0 || currentLevel >= MAX_UPGRADE_LEVEL) {
    return null;
  }
  const cost = UPGRADE_COSTS[stat][currentLevel];
  return cost ?? null;
}

export const INTERIORS_CATALOG: Record<InteriorId, InteriorCatalogItem> = {
  hotel_2_fevrier: {
    id: 'hotel_2_fevrier',
    name: 'Hôtel 2 Février',
    shortName: 'Hôtel 2 Fév.',
    district: "Place de l'Indépendance",
    tagline: 'Tour emblématique de 36 étages dominant toute la capitale.',
    description:
      'Explorez le grand lobby marbré, acceptez des contrats de transport VIP à forte prime FCFA et admirez le panorama de Lomé.',
    activities: [
      'Contrats VIP haute rémunération',
      'Salon panoramique & conciergerie',
      'Bonus prestige sur les courses Prado & Taxi',
    ],
    lat: 6.1299,
    lon: 1.2143,
    accentColor: '#CA8A04',
    iconName: 'building',
  },
  garage_228: {
    id: 'garage_228',
    name: 'Garage 228 Moto Lab',
    shortName: 'Garage 228',
    district: 'Deckon / Av. de la Libération',
    tagline: 'L’atelier culte des mécanos de Lomé — peinture, turbo et prépa.',
    description:
      'Achetez vos motos et voitures, changez de livrée parmi 8 teintes togolaises et poussez moteur, turbo, drift et pourboire au niveau 5.',
    activities: [
      'Concessionnaire 5 véhicules (Zem 125 au Prado VIP)',
      'Cabine peinture 8 couleurs vibrantes',
      'Préparation moteur, turbo, drift & pourboire (Niv. 1-5)',
    ],
    lat: 6.1335,
    lon: 1.2175,
    accentColor: '#DC2626',
    iconName: 'wrench',
  },
  maquis_mono: {
    id: 'maquis_mono',
    name: 'Maquis Plage du Mono',
    shortName: 'Maquis Mono',
    district: 'Boulevard du Mono',
    tagline: 'Grillades braisées, brise de l’Atlantique et style 228.',
    description:
      'Faites une pause face aux cocotiers du Boulevard du Mono, essayez les tenues togolaises (Wax, Boubou, Street 228) et écoutez les radios locales.',
    activities: [
      'Boutique de 5 tenues togolaises pour votre pilote',
      'Ambiance bord de mer & changement de station radio',
      'Défis chrono côtiers sur le Boulevard du Mono',
    ],
    lat: 6.1218,
    lon: 1.2155,
    accentColor: '#15803D',
    iconName: 'utensils',
  },
  grand_marche: {
    id: 'grand_marche',
    name: 'Grand Marché Assigamé',
    shortName: 'Assigamé',
    district: 'Assigamé',
    tagline: 'Cœur battant du commerce loméen et des Nana Benz.',
    description:
      'Plongez dans l’effervescence des étals de tissus Wax et d’épices : récupérez des livraisons express en chaîne pour faire exploser votre combo FCFA.',
    activities: [
      'Livraisons express multi-combos FCFA',
      'Étal des Nana Benz & bonus colis fragiles',
      'Point de ravitaillement nitro instantané',
    ],
    lat: 6.1268,
    lon: 1.2248,
    accentColor: '#EA580C',
    iconName: 'shopping-bag',
  },
};

export const INTERIOR_LIST: readonly InteriorCatalogItem[] = [
  INTERIORS_CATALOG.hotel_2_fevrier,
  INTERIORS_CATALOG.garage_228,
  INTERIORS_CATALOG.maquis_mono,
  INTERIORS_CATALOG.grand_marche,
];

function generatePlayerId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `tg_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  const rand = Math.random().toString(36).slice(2, 12);
  return `tg_${Date.now().toString(36)}_${rand}`;
}

function sanitizeNickname(nickname?: string): string {
  const cleaned = (nickname ?? '')
    .trim()
    .replace(/[^\p{L}\p{N}_\-\s]/gu, '')
    .slice(0, 18)
    .trim();
  return cleaned.length >= 2 ? cleaned : 'Pilote 228';
}

/**
 * Crée une sauvegarde joueur neuve et strictement conforme à `PlayerSaveSchema`.
 */
export function createDefaultPlayerSave(nickname?: string): PlayerSave {
  return {
    schemaVersion: 1,
    playerId: generatePlayerId(),
    nickname: sanitizeNickname(nickname),
    fcfa: 0,
    totalEarnedFcfa: 0,
    totalDeliveries: 0,
    bestRushScoreFcfa: 0,
    bestCombo: 0,
    totalDistanceKm: 0,
    selectedVehicleId: 'zem125',
    ownedVehicles: ['zem125'],
    vehicleColors: {
      zem125: VEHICLES.zem125.defaultColor,
    },
    vehicleUpgrades: {
      zem125: { ...DEFAULT_VEHICLE_UPGRADES },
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
      satelliteGround: true,
    },
    updatedAt: new Date().toISOString(),
  };
}
