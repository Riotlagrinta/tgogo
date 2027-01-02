export type Vec2Tuple = [number, number];

export type RoadKind = 'primary' | 'secondary' | 'tertiary' | 'residential';

export type BuildingKind = 'commercial' | 'residential' | 'civic' | 'landmark' | 'market';

export type BuildingCategory = 'house_tin' | 'compound' | 'shop_mid' | 'tower' | 'institution';

export type RoofType = 'gable' | 'hip' | 'flat';

export type VehicleId = 'zem125' | 'dr160' | 'trail150' | 'taxi' | 'prado';

export type VehicleCategory = 'moto' | 'car';

export type InteriorId = 'hotel_2_fevrier' | 'garage_228' | 'maquis_mono' | 'grand_marche';

export type OutfitId = 'zem_official' | 'pagne_wax' | 'boubou_royal' | 'street_228' | 'helmet_pro';

export type LightingPreset = 'sun' | 'sunset' | 'night';

export type GameMode = 'rush' | 'career';

export type QualityPreset = 'auto' | 'eco' | 'high';

export type RadioChannel = 'afrobeats' | 'lome_night' | 'coast_chill' | 'off';

export type UpgradeStatKey = 'speed' | 'turbo' | 'drift' | 'tip';

export type GamePhase = 'menu' | 'playing' | 'interior' | 'paused' | 'rush_summary';

export type CameraMode = 'chase' | 'hood' | 'orbit';

export type MissionKind = 'pickup' | 'dropoff' | 'express' | 'vip';

export interface PlayerControlState {
  throttle: number;
  brake: number;
  steer: number;
  boost: boolean;
  handbrake: boolean;
  horn: boolean;
  interact: boolean;
  toggleCamera: boolean;
  moveX: number;
  moveZ: number;
}

export interface MapBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface MapRoad {
  id: string;
  name?: string;
  kind: RoadKind;
  width: number;
  lanes: number;
  oneway?: boolean;
  points: Vec2Tuple[];
}

export interface MapBuilding {
  id: string;
  name?: string;
  kind: BuildingKind;
  height: number;
  roofColor: string;
  wallColor: string;
  chunk: number;
  footprint: Vec2Tuple[];
  centroid: Vec2Tuple;
}

export interface MapGreenArea {
  id: string;
  name?: string;
  polygon: Vec2Tuple[];
}

export interface MapDistrict {
  id: string;
  name: string;
  position: Vec2Tuple;
}

export interface MapLandmark {
  id: InteriorId;
  name: string;
  subtitle: string;
  lat: number;
  lon: number;
  position: Vec2Tuple;
  entrancePosition: Vec2Tuple;
  rotationY: number;
  exclusionRadius: number;
  accentColor: string;
}

export interface MapMonument {
  id: string;
  name: string;
  subtitle: string;
  lat: number;
  lon: number;
  position: Vec2Tuple;
  rotationY: number;
  exclusionRadius: number;
}

export interface MapRoadGraphNode {
  id: number;
  x: number;
  z: number;
  neighbors: number[];
}

export interface MapRoadGraphEdge {
  from: number;
  to: number;
  length: number;
  kind: RoadKind;
  roadName?: string;
}

export interface MapRoadGraph {
  nodes: MapRoadGraphNode[];
  edges: MapRoadGraphEdge[];
}

export interface MapTileMeta {
  row: number;
  col: number;
  file?: string;
  count: number;
  bytes: number;
}

export interface MapTilesManifest {
  version: 1;
  source: 'overture';
  release: string;
  cols: number;
  rows: number;
  baseUrl: string;
  overridesUrl: string;
  totalBuildings: number;
  tiles: MapTileMeta[];
}

export interface CompactOvertureBuilding {
  id?: string;
  fp: number[];
  c?: Vec2Tuple;
  h: number;
  cat: BuildingCategory;
  rt: RoofType;
  wc: string;
  rc: string;
  cw?: 1;
  n?: string;
}

export interface BuildingTileFile {
  v: 1;
  row: number;
  col: number;
  b: CompactOvertureBuilding[];
}

export interface BuildingOverrideEntry {
  overtureId: string;
  label: string;
  modelUrl: string | null;
  position: Vec2Tuple;
  lat: number;
  lon: number;
  offsetY: number;
  rotationY: number;
  scale: number;
  footprintRadius: number;
  colliderRadius?: number;
  allowNearMonument?: boolean;
}

export interface BuildingOverridesFile {
  version: 1;
  overrides: BuildingOverrideEntry[];
}

export interface MapData {
  version: 1;
  source: 'osm' | 'fallback';
  generatedAt: string;
  origin: {
    name: string;
    lat: number;
    lon: number;
  };
  bounds: MapBounds;
  grid: {
    cols: number;
    rows: number;
  };
  coastline: Vec2Tuple[];
  roads: MapRoad[];
  buildings: MapBuilding[];
  parks: MapGreenArea[];
  districts: MapDistrict[];
  landmarks: MapLandmark[];
  monuments: MapMonument[];
  roadGraph: MapRoadGraph;
  tilesManifest?: MapTilesManifest;
  stats: {
    roadCount: number;
    buildingCount: number;
    parkCount: number;
    graphNodeCount: number;
    graphEdgeCount: number;
  };
}

export interface VehicleUpgradeLevels {
  speed: number;
  turbo: number;
  drift: number;
  tip: number;
}

export interface VehicleSpec {
  id: VehicleId;
  name: string;
  tagline: string;
  category: VehicleCategory;
  priceFcfa: number;
  topSpeedKmh: number;
  acceleration: number;
  handling: number;
  braking: number;
  offroadGrip: number;
  nitroCapacity: number;
  nitroPower: number;
  tipBonusPct: number;
  durability: number;
  defaultColor: string;
  dimensions: {
    width: number;
    height: number;
    length: number;
  };
}

export interface EffectiveVehicleStats {
  topSpeedKmh: number;
  acceleration: number;
  handling: number;
  braking: number;
  offroadGrip: number;
  nitroCapacity: number;
  nitroPower: number;
  tipBonusPct: number;
  durability: number;
}

export interface VehicleColorSwatch {
  id: string;
  name: string;
  hex: string;
}

export interface OutfitSpec {
  id: OutfitId;
  name: string;
  description: string;
  priceFcfa: number;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  hasHelmet: boolean;
  helmetColor?: string;
}

export interface InteriorCatalogItem {
  id: InteriorId;
  name: string;
  shortName: string;
  district: string;
  tagline: string;
  description: string;
  activities: string[];
  lat: number;
  lon: number;
  accentColor: string;
  iconName: 'building' | 'wrench' | 'utensils' | 'shopping-bag';
}

export interface ActiveMissionSnapshot {
  id: string;
  kind: MissionKind;
  title: string;
  passengerName: string;
  pickupLabel: string;
  dropoffLabel: string;
  stage: 'to_pickup' | 'to_dropoff';
  targetPosition: Vec2Tuple;
  distanceMeters: number;
  timeRemainingSec: number;
  timeLimitSec: number;
  rewardFcfa: number;
  tipBonusFcfa: number;
  comboMultiplier: number;
}

export interface InteractionPrompt {
  kind: 'enter_interior' | 'exit_interior' | 'interior_action' | 'pickup_passenger';
  label: string;
  sublabel?: string;
  keyHint: string;
  targetId: string;
  distanceMeters: number;
}

export interface GameHudSnapshot {
  mode: GameMode;
  phase: GamePhase;
  activeInterior: InteriorId | null;
  isOnFoot?: boolean;
  speedKmh: number;
  rpmNormalized: number;
  nitroNormalized: number;
  isDrifting: boolean;
  isBoosting: boolean;
  comboCount: number;
  comboTimerNormalized: number;
  fcfa: number;
  sessionEarningsFcfa: number;
  sessionDeliveries: number;
  rushTimeRemainingSec: number | null;
  playerPosition: Vec2Tuple;
  playerHeadingRad: number;
  currentDistrict: string;
  currentStreet: string;
  activeMission: ActiveMissionSnapshot | null;
  interactionPrompt: InteractionPrompt | null;
  vehicleId: VehicleId;
  lighting: LightingPreset;
  quality: QualityPreset;
  radio: RadioChannel;
  fps: number;
  cameraMode: CameraMode;
  mapSource: 'osm' | 'fallback';
  satelliteEnabled: boolean;
}

export interface PlayerSave {
  schemaVersion: 1;
  playerId: string;
  nickname: string;
  fcfa: number;
  totalEarnedFcfa: number;
  totalDeliveries: number;
  bestRushScoreFcfa: number;
  bestCombo: number;
  totalDistanceKm: number;
  selectedVehicleId: VehicleId;
  ownedVehicles: VehicleId[];
  vehicleColors: Partial<Record<VehicleId, string>>;
  vehicleUpgrades: Partial<Record<VehicleId, VehicleUpgradeLevels>>;
  selectedOutfitId: OutfitId;
  ownedOutfits: OutfitId[];
  visitedInteriors: InteriorId[];
  settings: {
    lighting: LightingPreset;
    quality: QualityPreset;
    radio: RadioChannel;
    sfxVolume: number;
    musicVolume: number;
    satelliteOverlay: boolean;
    satelliteGround: boolean;
  };
  updatedAt: string;
}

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

export interface LeaderboardSubmission {
  playerId: string;
  nickname: string;
  mode: GameMode;
  scoreFcfa: number;
  deliveries: number;
  bestCombo: number;
  vehicleId: VehicleId;
  durationSec: number;
}
