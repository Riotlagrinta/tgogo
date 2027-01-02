import * as THREE from 'three';
import { VEHICLES } from '../shared/catalog';
import type {
  CameraMode,
  GameHudSnapshot,
  GameMode,
  GamePhase,
  InteractionPrompt,
  InteriorId,
  LightingPreset,
  MapData,
  MissionKind,
  PlayerControlState,
  PlayerSave,
  QualityPreset,
  RadioChannel,
  VehicleId,
} from '../shared/types';
import { DisposableRegistry } from './DisposableRegistry';
import { InputController } from './InputController';
import { SoundEngine } from './audio/SoundEngine';
import {
  ParticleSystem,
  PostFxPipeline,
  VolumetricGodRays,
} from './graphics/VolumetricAndPostFx';
import { InteriorManager } from './interiors/InteriorManager';
import { MissionManager } from './sim/MissionManager';
import { PedestrianSystem } from './sim/PedestrianSystem';
import { PlayerFootController } from './sim/PlayerFootController';
import { SpatialGrid } from './sim/SpatialGrid';
import { TrafficSystem } from './sim/TrafficSystem';
import { VehiclePhysics } from './sim/VehiclePhysics';
import { BuildingOverrideManager } from './world/BuildingOverrideManager';
import { CityBuilder } from './world/CityBuilder';
import { DekonHeroBuilder } from './world/DekonHeroBuilder';
import { LandmarksBuilder } from './world/LandmarksBuilder';
import { LightingController } from './world/LightingController';
import { ProceduralTextures } from './world/ProceduralTextures';
import { SatelliteGroundManager } from './world/SatelliteGroundManager';
import { type TileExclusionZone, TileStreamingManager } from './world/TileStreamingManager';
import {
  type CharacterRig,
  type VehicleRig,
  createCharacterMesh,
  createVehicleMesh,
} from './world/VehicleFactory';

interface DeviceProfile {
  readonly isIos: boolean;
  readonly isMobile: boolean;
}

function detectDeviceProfile(): DeviceProfile {
  if (typeof navigator === 'undefined') {
    return { isIos: false, isMobile: false };
  }
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const coarsePointer =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const isMobile =
    isIos ||
    /Android|Mobi|Mobile/i.test(ua) ||
    (coarsePointer && typeof window !== 'undefined' && window.innerWidth <= 1024);
  return { isIos, isMobile };
}

const INITIAL_SPAWN_TARGET: readonly [number, number] = [138, -78];
const INITIAL_SPAWN_HEADING = 0.68;

const TILE_EXCLUSION_ZONES: readonly TileExclusionZone[] = [
  // 4 immeubles d'angle Dékon (modèles Blender héroïques)
  { x: 1012, z: -932, radius: 28 },
  { x: 1108, z: -930, radius: 28 },
  { x: 1014, z: -835, radius: 28 },
  { x: 1112, z: -835, radius: 28 },
  // Rond-point central Carrefour de Dékon
  { x: 1060, z: -883.8, radius: 32 },
  // Parvis & tour Hôtel 2 Février
  { x: 199.2, z: -110.6, radius: 72 },
];

export interface EngineToastEvent {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly tone: 'gold' | 'emerald' | 'cyan' | 'amber' | 'rose';
}

function wrapPi(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export interface RushFinishedEvent {
  readonly scoreFcfa: number;
  readonly deliveries: number;
  readonly bestCombo: number;
  readonly durationSec: number;
  readonly vehicleId: VehicleId;
}

export interface InteriorStationEvent {
  readonly interiorId: InteriorId;
  readonly stationId: string;
  readonly label: string;
  readonly sublabel: string;
}

export interface EngineDebugStats {
  readonly fps: number;
  readonly drawCalls: number;
  readonly geometries: number;
  readonly textures: number;
  readonly loadedTiles: number;
  readonly streamedBuildings: number;
}

export interface EngineCallbacks {
  onHudUpdate: (snapshot: GameHudSnapshot) => void;
  onFcfaEarned: (
    deltaFcfa: number,
    reason: 'delivery' | 'near_miss' | 'bonus',
    meta?: {
      deliveryCompleted?: boolean;
      combo?: number;
      distanceDeltaKm?: number;
    }
  ) => void;
  onToast?: (event: EngineToastEvent) => void;
  onInteriorChanged?: (interiorId: InteriorId | null) => void;
  onInteriorStation?: (event: InteriorStationEvent) => void;
  onRushFinished?: (event: RushFinishedEvent) => void;
  onMapToggleRequested?: () => void;
  onPauseToggleRequested?: () => void;
  onDistanceDelta?: (kmDelta: number) => void;
}

const HUD_EMIT_INTERVAL_SEC = 0.065; // ~15 Hz fluide sans surcharger React

/**
 * Moteur 3D principal TGOGO Ultra Engine — orchestre la ville OSM de Lomé en PBR,
 * le ciel HDRI IBL, les lumières volumétriques, l'océan translucide Fresnel,
 * le post-processing single-pass (motion blur + color grading ACES), la physique arcade,
 * le trafic IA, les missions Rush/Carrière, les 4 intérieurs avec réflexion planaire
 * et l'audio Web Audio procédural (< 95 draw calls).
 */
export class TgogoEngine {
  private readonly container: HTMLElement;
  private readonly mapData: MapData;
  private readonly callbacks: EngineCallbacks;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly outdoorScene: THREE.Scene;
  private readonly outdoorRegistry = new DisposableRegistry();

  private readonly textures: ProceduralTextures;
  private readonly lighting: LightingController;
  private readonly city: CityBuilder;
  private readonly satelliteGround: SatelliteGroundManager;
  private readonly landmarks: LandmarksBuilder;
  private readonly dekonHero: DekonHeroBuilder;
  private readonly godRays: VolumetricGodRays;
  private readonly particles: ParticleSystem;
  private readonly postFx: PostFxPipeline;
  private readonly spatialGrid: SpatialGrid;
  private readonly tileStreamer: TileStreamingManager | null;
  private readonly overrideManager: BuildingOverrideManager | null;
  private readonly traffic: TrafficSystem;
  private readonly pedestrians: PedestrianSystem;
  private readonly missions: MissionManager;
  private readonly interiors: InteriorManager;
  private readonly sound: SoundEngine;
  private readonly input: InputController;
  private readonly deviceProfile: DeviceProfile;

  private readonly vehiclePhysics: VehiclePhysics;
  private readonly footController = new PlayerFootController();

  private playerVehicleRig: VehicleRig;
  private outdoorFootRig: CharacterRig;
  private interiorFootRig: CharacterRig | null = null;

  // État runtime
  private save: PlayerSave;
  private mode: GameMode = 'career';
  private phase: GamePhase = 'menu';
  private activeInterior: InteriorId | null = null;
  private isOnFootOutdoor = false;
  private cameraMode: CameraMode = 'chase';
  private effectiveQuality: Exclude<QualityPreset, 'auto'> = 'high';

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private elapsedSec = 0;
  private hudEmitAccum = 0;
  private distanceAccumMeters = 0;
  private toastSeq = 0;

  // Suivi FPS & auto-adaptation qualité
  private smoothedFps = 60;
  private lowFpsDurationSec = 0;

  // Caméra amortie + orbite libre tactile (côté droit) & souris (clic-glisser / molette)
  private readonly camCurrentPos = new THREE.Vector3(160, 75, 110);
  private readonly camCurrentLook = new THREE.Vector3(85, 22, -45);
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private camPointerId: number | null = null;
  private camLastClientX = 0;
  private camLastClientY = 0;
  private camOrbitYawOffset = 0;
  private camOrbitPitch = 0.28;
  private camFootYaw = Math.PI - 0.45;
  private camFootPitch = 0.3;
  private camInteriorYaw = 0;
  private camInteriorPitch = 0.38;
  private camZoomOffset = 0;
  private camLastDragSec = -100;

  // Cache localisation HUD
  private cachedDistrict = "Place de l'Indépendance";
  private cachedStreet = 'Avenue de la Libération';
  private locationRefreshAccum = 0;

  private readonly resizeObserver: ResizeObserver;
  private disposed = false;

  constructor(
    container: HTMLElement,
    mapData: MapData,
    initialSave: PlayerSave,
    callbacks: EngineCallbacks
  ) {
    this.container = container;
    this.mapData = mapData;
    this.save = { ...initialSave, settings: { ...initialSave.settings } };
    this.callbacks = callbacks;
    this.deviceProfile = detectDeviceProfile();

    // 1. Renderer WebGL optimisé Intel UHD Graphics / Safari iPhone iOS (zéro EffectComposer)
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.deviceProfile.isIos,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    this.container.appendChild(this.renderer.domElement);
    this.attachCameraDragControls();

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.25, 2800);

    // 2. Scène extérieure Lomé & systèmes Ultra Engine (HDRI IBL + PBR + Sol Satellite 3D + Post-FX)
    this.outdoorScene = new THREE.Scene();
    this.textures = new ProceduralTextures();
    this.lighting = new LightingController(
      this.renderer,
      this.outdoorScene,
      this.outdoorRegistry
    );

    this.city = new CityBuilder(mapData, this.textures, this.lighting, this.outdoorRegistry);
    this.outdoorScene.add(this.city.group);

    this.satelliteGround = new SatelliteGroundManager(
      mapData,
      this.textures,
      this.deviceProfile.isIos,
      this.outdoorRegistry
    );
    this.outdoorScene.add(this.satelliteGround.group);

    this.landmarks = new LandmarksBuilder(
      mapData,
      this.textures,
      this.lighting,
      this.outdoorRegistry
    );
    this.outdoorScene.add(this.landmarks.group);

    this.godRays = new VolumetricGodRays(this.outdoorRegistry);
    this.outdoorScene.add(this.godRays.group);

    this.spatialGrid = new SpatialGrid(mapData, this.landmarks.colliders, {
      skipCoreBuildings: Boolean(mapData.tilesManifest),
    });

    this.dekonHero = new DekonHeroBuilder(
      this.textures,
      this.lighting,
      this.spatialGrid,
      this.outdoorRegistry
    );
    this.outdoorScene.add(this.dekonHero.group);

    if (mapData.tilesManifest) {
      this.tileStreamer = new TileStreamingManager(
        mapData.tilesManifest,
        mapData.bounds,
        this.textures,
        this.lighting,
        this.spatialGrid,
        this.outdoorRegistry,
        TILE_EXCLUSION_ZONES
      );
      this.outdoorScene.add(this.tileStreamer.group);

      this.overrideManager = new BuildingOverrideManager(
        mapData.tilesManifest.overridesUrl,
        this.spatialGrid,
        this.lighting
      );
      this.outdoorScene.add(this.overrideManager.group);
    } else {
      this.tileStreamer = null;
      this.overrideManager = null;
    }

    this.traffic = new TrafficSystem(
      mapData,
      this.textures,
      this.lighting,
      this.outdoorRegistry
    );
    this.outdoorScene.add(this.traffic.group);

    this.pedestrians = new PedestrianSystem(mapData, this.outdoorRegistry);
    this.outdoorScene.add(this.pedestrians.group);

    this.missions = new MissionManager(
      mapData,
      this.spatialGrid,
      this.textures,
      this.outdoorRegistry
    );
    this.outdoorScene.add(this.missions.group);

    this.interiors = new InteriorManager(this.textures);
    this.sound = new SoundEngine();

    // 3. Particules multi-effets GPU (320 particules en 1 seul InstancedMesh) + Post-FX single-pass
    this.particles = new ParticleSystem(this.outdoorRegistry);
    this.outdoorScene.add(this.particles.mesh);

    this.postFx = new PostFxPipeline(
      this.renderer,
      width,
      height,
      Math.min(1.5, window.devicePixelRatio || 1),
      this.deviceProfile.isIos
    );

    // 4. Véhicule & avatar joueur (spawn face au parvis / fontaines / tour Hôtel 2 Février)
    const upgrades = this.save.vehicleUpgrades[this.save.selectedVehicleId];
    this.vehiclePhysics = new VehiclePhysics(this.save.selectedVehicleId, upgrades);

    const spawnPos = this.findSafeSpawnRoadPosition(
      INITIAL_SPAWN_TARGET[0],
      INITIAL_SPAWN_TARGET[1]
    );
    this.vehiclePhysics.resetAt(spawnPos[0], spawnPos[1], INITIAL_SPAWN_HEADING);

    this.playerVehicleRig = this.spawnVehicleRig(this.save.selectedVehicleId);
    this.syncVehicleMeshTransform();

    this.outdoorFootRig = createCharacterMesh(this.save.selectedOutfitId, this.textures);
    this.outdoorFootRig.root.visible = false;
    this.outdoorScene.add(this.outdoorFootRig.root);

    // 5. Contrôleur d'entrées clavier / tactile
    this.input = new InputController({
      onFirstGesture: () => this.sound.unlock(),
      onInteract: () => this.triggerInteract(),
      onToggleCamera: () => this.cycleCamera(),
      onHorn: () => this.triggerHorn(),
      onPauseToggle: () => {
        if (this.phase === 'playing' || this.phase === 'interior' || this.phase === 'paused') {
          this.callbacks.onPauseToggleRequested?.();
        }
      },
      onMapToggle: () => {
        if (this.phase === 'playing' || this.phase === 'interior') {
          this.callbacks.onMapToggleRequested?.();
        }
      },
    });

    // 6. Application des réglages initiaux & hydratation PBR Nano Banana / Poly Haven non-bloquante
    this.setQuality(this.save.settings.quality);
    this.setLighting(this.save.settings.lighting);
    this.setSatelliteGround(this.save.settings.satelliteGround);
    this.setRadio(this.save.settings.radio);
    this.sound.setVolumes(this.save.settings.sfxVolume, this.save.settings.musicVolume);
    this.sound.setVehicleCategory(VEHICLES[this.save.selectedVehicleId].category);

    this.tileStreamer?.prioritizeAt(spawnPos[0], spawnPos[1]);
    this.satelliteGround.prioritizeAt(spawnPos[0], spawnPos[1]);
    this.textures.hydratePhotoPbr(this.effectiveQuality, () => {
      if (!this.disposed) {
        this.city.refreshTextures();
        this.satelliteGround.refreshDetailTextures();
      }
    });

    // 7. ResizeObserver responsive (desktop & mobile)
    this.handleResize();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    // 8. Démarrage de la boucle 60 FPS (caméra orbitale live sur Lomé dès le menu !)
    this.lastFrameMs = performance.now();
    this.loop(this.lastFrameMs);
  }

  private findSafeSpawnRoadPosition(targetX: number, targetZ: number): [number, number] {
    let bestX = targetX;
    let bestZ = targetZ;
    let bestDistSq = Infinity;
    for (const node of this.mapData.roadGraph.nodes) {
      const dx = node.x - targetX;
      const dz = node.z - targetZ;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestX = node.x;
        bestZ = node.z;
      }
    }
    const resolved = this.spatialGrid.resolveCircle(bestX, bestZ, 2.2);
    return [resolved.x, resolved.z];
  }

  private spawnVehicleRig(vehicleId: VehicleId): VehicleRig {
    const colorHex = this.save.vehicleColors[vehicleId] ?? VEHICLES[vehicleId].defaultColor;
    const rig = createVehicleMesh(vehicleId, colorHex, this.save.selectedOutfitId, this.textures);
    rig.setNightLights(this.lighting.getNightFactor());
    this.outdoorScene.add(rig.root);
    return rig;
  }

  private handleResize(): void {
    if (this.disposed) {
      return;
    }
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.postFx.resize(w, h, this.renderer.getPixelRatio());
  }

  private applyEffectiveQuality(q: Exclude<QualityPreset, 'auto'>): void {
    this.effectiveQuality = q;
    const rawDpr = window.devicePixelRatio || 1;
    const preset = this.save.settings.quality;
    const isMobileOrIos = this.deviceProfile.isMobile || this.deviceProfile.isIos;
    const targetDpr =
      q === 'eco'
        ? 1.0
        : preset === 'high'
          ? Math.min(isMobileOrIos ? 1.75 : 2.0, rawDpr)
          : Math.min(1.5, rawDpr);
    this.renderer.setPixelRatio(targetDpr);

    // Shadow map : 512 en 'eco', 1024 en 'auto', 2048 en 'high'
    const shadowPreset: QualityPreset = q === 'eco' ? 'eco' : preset;
    this.lighting.setShadowQuality(shadowPreset);
    this.tileStreamer?.setQuality(q);
    this.satelliteGround.setQuality(q, isMobileOrIos);
    this.traffic.setQuality(q);
    this.pedestrians.setQuality(q);

    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.postFx.resize(w, h, targetDpr);
  }

  private emitToast(
    title: string,
    subtitle: string | undefined,
    tone: EngineToastEvent['tone']
  ): void {
    this.toastSeq += 1;
    this.callbacks.onToast?.({
      id: `toast_${this.toastSeq}_${Date.now()}`,
      title,
      subtitle,
      tone,
    });
  }

  // ==================== API PUBLIQUE CONSOMMÉE PAR src/ui/ ====================

  public startMode(mode: GameMode): void {
    this.sound.unlock();
    this.mode = mode;
    this.exitInteriorInternal(false);
    this.isOnFootOutdoor = false;
    this.outdoorFootRig.root.visible = false;
    if (this.playerVehicleRig.riderPivot) {
      this.playerVehicleRig.riderPivot.visible = true;
    }

    const spawn = this.findSafeSpawnRoadPosition(
      INITIAL_SPAWN_TARGET[0],
      INITIAL_SPAWN_TARGET[1]
    );
    this.vehiclePhysics.resetAt(spawn[0], spawn[1], INITIAL_SPAWN_HEADING);
    this.vehiclePhysics.addNitro(1);
    this.syncVehicleMeshTransform();
    this.tileStreamer?.prioritizeAt(spawn[0], spawn[1]);
    this.satelliteGround.prioritizeAt(spawn[0], spawn[1]);

    // Place la caméra directement derrière le véhicule pour une transition nette
    this.camOrbitYawOffset = this.cameraMode === 'orbit' ? Math.PI * 0.22 : 0;
    this.camOrbitPitch = this.cameraMode === 'orbit' ? 0.62 : 0.28;
    this.camZoomOffset = 0;
    this.camFootYaw = INITIAL_SPAWN_HEADING + Math.PI;
    this.camFootPitch = 0.3;
    const backX = spawn[0] - Math.sin(INITIAL_SPAWN_HEADING) * 9;
    const backZ = spawn[1] - Math.cos(INITIAL_SPAWN_HEADING) * 9;
    this.camCurrentPos.set(backX, 4.8, backZ);
    this.camCurrentLook.set(spawn[0], 1.4, spawn[1]);

    this.missions.startSession(mode, spawn[0], spawn[1]);
    this.phase = 'playing';
    this.sound.setPaused(false);
    this.sound.playPickup();

    this.emitToast(
      mode === 'rush' ? 'Street Rush 90 s lancé !' : 'Mode Carrière — Lomé Libre',
      mode === 'rush'
        ? 'Enchaînez les courses et les frôlements pour exploser le chrono !'
        : 'Explorez Lomé, visitez les 4 lieux cultes et préparez vos bolides.',
      mode === 'rush' ? 'gold' : 'emerald'
    );
    this.emitHudNow();
  }

  public returnToMenu(): void {
    this.exitInteriorInternal(false);
    this.isOnFootOutdoor = false;
    this.outdoorFootRig.root.visible = false;
    this.missions.clearSession();
    this.phase = 'menu';
    this.sound.updateEngine(0, false);
    this.sound.setDrifting(false);
    this.sound.setBoosting(false);
    this.emitHudNow();
  }

  public setPaused(paused: boolean): void {
    if (paused) {
      if (this.phase === 'playing' || this.phase === 'interior') {
        this.phase = 'paused';
        this.sound.setPaused(true);
        this.emitHudNow();
      }
    } else if (this.phase === 'paused') {
      this.phase = this.activeInterior ? 'interior' : 'playing';
      this.sound.setPaused(false);
      this.emitHudNow();
    }
  }

  public syncSave(save: PlayerSave): void {
    const prevVehicleId = this.save.selectedVehicleId;
    const prevColor = this.save.vehicleColors[prevVehicleId];
    const prevOutfit = this.save.selectedOutfitId;
    this.save = { ...save, settings: { ...save.settings } };

    const nextVehicleId = save.selectedVehicleId;
    const nextColor = save.vehicleColors[nextVehicleId] ?? VEHICLES[nextVehicleId].defaultColor;
    const nextUpgrades = save.vehicleUpgrades[nextVehicleId];

    // Changement de véhicule en live
    if (nextVehicleId !== prevVehicleId) {
      this.outdoorScene.remove(this.playerVehicleRig.root);
      this.playerVehicleRig.dispose();
      this.playerVehicleRig = this.spawnVehicleRig(nextVehicleId);
      this.vehiclePhysics.configure(nextVehicleId, nextUpgrades);
      this.sound.setVehicleCategory(VEHICLES[nextVehicleId].category);
      if (this.playerVehicleRig.riderPivot) {
        this.playerVehicleRig.riderPivot.visible = !this.isOnFootOutdoor;
      }
      this.syncVehicleMeshTransform();
    } else {
      this.vehiclePhysics.configure(nextVehicleId, nextUpgrades);
      if (nextColor !== prevColor) {
        this.playerVehicleRig.applyColor(nextColor);
      }
    }

    // Changement de tenue pilote / piéton en live
    if (save.selectedOutfitId !== prevOutfit) {
      this.playerVehicleRig.setOutfit(save.selectedOutfitId);
      this.outdoorFootRig.setOutfit(save.selectedOutfitId);
      this.interiorFootRig?.setOutfit(save.selectedOutfitId);
    }

    // Mise à jour live des ambiances / réglages
    this.setLighting(save.settings.lighting);
    this.setQuality(save.settings.quality);
    this.setSatelliteGround(save.settings.satelliteGround);
    this.setRadio(save.settings.radio);
    this.sound.setVolumes(save.settings.sfxVolume, save.settings.musicVolume);
    this.interiors.syncSave(save);
  }

  public setSatelliteGround(enabled: boolean): void {
    this.save.settings.satelliteGround = enabled;
    this.satelliteGround.setEnabled(enabled);
    this.city.setSatelliteActive(enabled);
  }

  public setLighting(preset: LightingPreset): void {
    this.save.settings.lighting = preset;
    this.lighting.applyPreset(preset);
    const night = this.lighting.getNightFactor();
    this.playerVehicleRig.setNightLights(night);
    this.overrideManager?.setNightIntensity(night);
  }

  public setQuality(preset: QualityPreset): void {
    this.save.settings.quality = preset;
    this.lowFpsDurationSec = 0;
    if (preset === 'eco') {
      this.applyEffectiveQuality('eco');
    } else {
      this.applyEffectiveQuality('high');
    }
  }

  public setRadio(channel: RadioChannel): void {
    this.save.settings.radio = channel;
    this.sound.setRadioChannel(channel);
  }

  public cycleCamera(): void {
    if (this.phase !== 'playing') {
      return;
    }
    this.camZoomOffset = 0;
    if (this.isOnFootOutdoor) {
      // À pied : bascule entre vue libre 3e personne ('chase') et Maquette 3/4 ('orbit')
      this.cameraMode = this.cameraMode === 'orbit' ? 'chase' : 'orbit';
      if (this.cameraMode === 'orbit') {
        this.camOrbitYawOffset = Math.PI * 0.22;
        this.camOrbitPitch = 0.62;
      } else {
        this.camOrbitYawOffset = 0;
        this.camFootYaw = this.footController.headingRad + Math.PI;
        this.camFootPitch = 0.3;
      }
      this.emitHudNow();
      return;
    }
    const order: readonly CameraMode[] = ['chase', 'hood', 'orbit'];
    const idx = order.indexOf(this.cameraMode);
    this.cameraMode = order[(idx + 1) % order.length] ?? 'chase';
    if (this.cameraMode === 'orbit') {
      this.camOrbitYawOffset = Math.PI * 0.22;
      this.camOrbitPitch = 0.62;
    } else {
      this.camOrbitYawOffset = 0;
      this.camOrbitPitch = 0.28;
    }
    this.emitHudNow();
  }

  public triggerHorn(): void {
    this.sound.unlock();
    if (this.phase === 'playing' && !this.isOnFootOutdoor) {
      this.sound.playHorn();
    }
  }

  public refillNitro(): void {
    this.vehiclePhysics.addNitro(1);
    this.sound.playPickup();
    this.emitToast('Nitro rechargé à 100 % !', 'Prêt à avaler le bitume de Lomé.', 'cyan');
    this.emitHudNow();
  }

  public startSpecialMission(kind: MissionKind, originLandmarkId?: InteriorId): void {
    const landmarkId = originLandmarkId ?? this.activeInterior ?? undefined;
    if (this.activeInterior) {
      this.exitInteriorInternal(true);
    }

    if (landmarkId) {
      const lm = this.mapData.landmarks.find((l) => l.id === landmarkId);
      if (lm) {
        const safe = this.spatialGrid.resolveCircle(
          lm.entrancePosition[0],
          lm.entrancePosition[1],
          this.vehiclePhysics.getRadius() + 0.5
        );
        this.vehiclePhysics.resetAt(safe.x, safe.z, lm.rotationY + Math.PI);
        this.syncVehicleMeshTransform();
        this.tileStreamer?.prioritizeAt(safe.x, safe.z);
        this.satelliteGround.prioritizeAt(safe.x, safe.z);
      }
    }

    this.isOnFootOutdoor = false;
    this.outdoorFootRig.root.visible = false;
    if (this.playerVehicleRig.riderPivot) {
      this.playerVehicleRig.riderPivot.visible = true;
    }

    const snap = this.missions.startSpecialMission(
      kind,
      this.vehiclePhysics.x,
      this.vehiclePhysics.z,
      landmarkId
    );
    this.sound.playPickup();

    if (snap) {
      this.emitToast(
        snap.title,
        `Destination : ${snap.dropoffLabel} (${snap.rewardFcfa.toLocaleString('fr-FR')} FCFA)`,
        kind === 'vip' ? 'gold' : 'amber'
      );
    }
    this.emitHudNow();
  }

  public teleportNearLandmark(id: InteriorId): void {
    const lm = this.mapData.landmarks.find((l) => l.id === id);
    if (!lm) {
      return;
    }
    const spawnOffset = 5.5;
    const targetX = lm.entrancePosition[0] - Math.sin(lm.rotationY) * spawnOffset;
    const targetZ = lm.entrancePosition[1] - Math.cos(lm.rotationY) * spawnOffset;
    this.teleportToCoords(
      targetX,
      targetZ,
      lm.rotationY,
      `Téléportation : ${lm.name}`,
      lm.subtitle
    );
  }

  public teleportToCoords(
    x: number,
    z: number,
    headingRad: number,
    title: string,
    subtitle: string
  ): void {
    if (this.activeInterior) {
      this.exitInteriorInternal(true);
    }
    this.isOnFootOutdoor = false;
    this.outdoorFootRig.root.visible = false;
    if (this.playerVehicleRig.riderPivot) {
      this.playerVehicleRig.riderPivot.visible = true;
    }

    const safe = this.spatialGrid.resolveCircle(
      x,
      z,
      this.vehiclePhysics.getRadius() + 0.5
    );
    this.vehiclePhysics.resetAt(safe.x, safe.z, headingRad);
    this.syncVehicleMeshTransform();
    this.tileStreamer?.prioritizeAt(safe.x, safe.z);
    this.satelliteGround.prioritizeAt(safe.x, safe.z);

    this.camZoomOffset = 0;
    if (this.cameraMode === 'orbit') {
      this.camOrbitYawOffset = Math.PI * 0.22;
      this.camOrbitPitch = 0.62;
      const orbitYaw = headingRad + Math.PI + this.camOrbitYawOffset;
      const dist = 36;
      this.camCurrentPos.set(
        safe.x + Math.sin(orbitYaw) * dist * Math.cos(this.camOrbitPitch),
        1.5 + Math.sin(this.camOrbitPitch) * dist,
        safe.z + Math.cos(orbitYaw) * dist * Math.cos(this.camOrbitPitch)
      );
      this.camCurrentLook.set(safe.x, 1.5, safe.z);
    } else {
      this.camOrbitYawOffset = 0;
      this.camOrbitPitch = 0.28;
      this.camCurrentPos.set(
        safe.x - Math.sin(headingRad) * 8.5,
        4.8,
        safe.z - Math.cos(headingRad) * 8.5
      );
      this.camCurrentLook.set(safe.x, 1.4, safe.z);
    }
    this.sound.playPortal();
    this.emitToast(title, subtitle, 'cyan');
    this.emitHudNow();
  }

  public exitInterior(): void {
    this.exitInteriorInternal(true);
  }

  public triggerInteract(): void {
    this.sound.unlock();
    if (this.phase === 'interior' && this.activeInterior) {
      const prox = this.interiors.findClosestInteraction(
        this.footController.x,
        this.footController.z
      );
      if (!prox) {
        return;
      }
      if (prox.kind === 'exit') {
        this.exitInteriorInternal(true);
      } else {
        this.sound.playPickup();
        if (prox.station.id === 'assigame_nitro') {
          this.refillNitro();
        }
        this.callbacks.onInteriorStation?.({
          interiorId: this.activeInterior,
          stationId: prox.station.id,
          label: prox.station.label,
          sublabel: prox.station.sublabel,
        });
      }
      return;
    }

    if (this.phase !== 'playing') {
      return;
    }

    const [px, pz] = this.getActiveOutdoorPosition();

    // 1. Entrée dans l'un des 4 lieux cultes si dans la zone portail (en véhicule ou à pied)
    const nearbyPortal = this.findNearestLandmarkPortal(px, pz, 14);
    if (nearbyPortal) {
      this.enterInterior(nearbyPortal.id);
      return;
    }

    // 2. À pied près du véhicule → Remonter dessus
    if (this.isOnFootOutdoor) {
      const distToVehicle = Math.hypot(px - this.vehiclePhysics.x, pz - this.vehiclePhysics.z);
      if (distToVehicle <= 6.5) {
        this.isOnFootOutdoor = false;
        this.outdoorFootRig.root.visible = false;
        if (this.playerVehicleRig.riderPivot) {
          this.playerVehicleRig.riderPivot.visible = true;
        }
        if (this.cameraMode !== 'orbit') {
          this.camOrbitYawOffset = 0;
          this.camOrbitPitch = 0.28;
        }
        this.sound.playPickup();
        this.emitHudNow();
      }
      return;
    }

    // 3. En véhicule à basse vitesse (< 18 km/h) → Descendre à pied dans Lomé !
    if (this.vehiclePhysics.speedKmh < 18) {
      this.isOnFootOutdoor = true;
      this.camFootYaw = this.vehiclePhysics.headingRad + Math.PI + this.camOrbitYawOffset;
      this.camFootPitch = 0.3;
      this.vehiclePhysics.vx = 0;
      this.vehiclePhysics.vz = 0;
      this.vehiclePhysics.speedMs = 0;
      this.vehiclePhysics.speedKmh = 0;

      const sideOffsetX = Math.cos(this.vehiclePhysics.headingRad) * 2.1;
      const sideOffsetZ = -Math.sin(this.vehiclePhysics.headingRad) * 2.1;
      const safeFoot = this.spatialGrid.resolveCircle(
        this.vehiclePhysics.x + sideOffsetX,
        this.vehiclePhysics.z + sideOffsetZ,
        0.5
      );
      this.footController.placeAt(safeFoot.x, safeFoot.z, this.vehiclePhysics.headingRad);
      this.outdoorFootRig.root.position.set(safeFoot.x, 0, safeFoot.z);
      this.outdoorFootRig.root.rotation.y = this.vehiclePhysics.headingRad;
      this.outdoorFootRig.root.visible = true;
      if (this.playerVehicleRig.riderPivot) {
        this.playerVehicleRig.riderPivot.visible = false;
      }
      this.sound.updateEngine(0, false);
      this.emitToast('Exploration à pied', 'Appuyez sur [E] près de votre véhicule pour remonter.', 'cyan');
      this.emitHudNow();
    }
  }

  public setTouchInput(input: Partial<PlayerControlState>): void {
    this.input.setTouchControls(input);
  }

  public getDebugStats(): EngineDebugStats {
    const streamStats = this.tileStreamer?.getStats();
    return {
      fps: Math.round(this.smoothedFps),
      drawCalls: this.postFx.getLastSceneDrawCalls(),
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      loadedTiles: streamStats?.loadedTiles ?? 0,
      streamedBuildings: streamStats?.streamedBuildings ?? this.mapData.buildings.length,
    };
  }

  // ==================== GESTION DES INTÉRIEURS ====================

  private enterInterior(id: InteriorId): void {
    const built = this.interiors.enter(id, this.save, this.effectiveQuality);
    // Partage la map IBL HDRI pour que les carrosseries clearcoat & chrome brillent aussi en intérieur
    built.scene.environment = this.outdoorScene.environment;
    built.scene.environmentIntensity = 0.85;
    this.activeInterior = id;
    this.phase = 'interior';

    // Stoppe moteur et véhicule proprement garé devant l'entrée
    this.vehiclePhysics.vx = 0;
    this.vehiclePhysics.vz = 0;
    this.vehiclePhysics.speedMs = 0;
    this.vehiclePhysics.speedKmh = 0;
    this.sound.updateEngine(0, false);
    this.sound.setDrifting(false);
    this.sound.setBoosting(false);
    this.sound.playPortal();

    // Instancie l'avatar piéton dans la scène intérieure (suivi par le registre de l'intérieur)
    this.interiorFootRig = createCharacterMesh(this.save.selectedOutfitId, this.textures);
    built.scene.add(this.interiorFootRig.root);
    built.registry.trackCallback(() => {
      this.interiorFootRig?.dispose();
      this.interiorFootRig = null;
    });

    this.footController.placeAt(built.spawnPoint[0], built.spawnPoint[1], built.spawnHeadingRad);
    this.interiorFootRig.root.position.set(built.spawnPoint[0], 0, built.spawnPoint[1]);
    this.interiorFootRig.root.rotation.y = built.spawnHeadingRad;

    this.camInteriorYaw = 0;
    this.camInteriorPitch = 0.38;
    this.camZoomOffset = 0;
    this.camCurrentPos.set(built.spawnPoint[0], 3.8, built.spawnPoint[1] + 5.2);
    this.camCurrentLook.set(built.spawnPoint[0], 1.4, built.spawnPoint[1] - 4);

    this.callbacks.onInteriorChanged?.(id);
    this.emitHudNow();
  }

  private exitInteriorInternal(emitEvents: boolean): void {
    if (!this.activeInterior) {
      return;
    }
    this.interiors.exit();
    this.interiorFootRig = null;
    this.activeInterior = null;
    if (this.phase === 'interior') {
      this.phase = 'playing';
    }
    if (emitEvents) {
      this.sound.playPortal();
      this.callbacks.onInteriorChanged?.(null);
      this.emitHudNow();
    }
  }

  // ==================== BOUCLE PRINCIPALE 60 FPS ====================

  private readonly loop = (nowMs: number): void => {
    if (this.disposed) {
      return;
    }
    this.rafId = window.requestAnimationFrame(this.loop);

    const rawDt = (nowMs - this.lastFrameMs) / 1000;
    this.lastFrameMs = nowMs;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    this.elapsedSec += dt;

    // Lissage FPS & auto-adaptation qualité en mode 'auto'
    const instantFps = 1 / Math.max(0.004, rawDt);
    this.smoothedFps += (instantFps - this.smoothedFps) * 0.08;

    if (this.save.settings.quality === 'auto' && this.effectiveQuality === 'high') {
      if (this.smoothedFps < 38) {
        this.lowFpsDurationSec += dt;
        if (this.lowFpsDurationSec >= 3.0) {
          this.applyEffectiveQuality('eco');
        }
      } else {
        this.lowFpsDurationSec = Math.max(0, this.lowFpsDurationSec - dt * 0.5);
      }
    }

    const currentLighting = this.lighting.getPreset();
    if (this.phase === 'menu') {
      this.updateMenuCinematic(dt);
      this.postFx.render(this.outdoorScene, this.camera, {
        quality: this.save.settings.quality,
        effectiveQuality: this.effectiveQuality,
        lighting: currentLighting,
        speedKmh: 0,
        isBoosting: false,
        isInterior: false,
      });
    } else if (this.phase === 'playing') {
      this.updateOutdoorGameplay(dt);
      this.postFx.render(this.outdoorScene, this.camera, {
        quality: this.save.settings.quality,
        effectiveQuality: this.effectiveQuality,
        lighting: currentLighting,
        speedKmh: this.isOnFootOutdoor ? 0 : this.vehiclePhysics.speedKmh,
        isBoosting: !this.isOnFootOutdoor && this.vehiclePhysics.isBoosting,
        isInterior: false,
      });
    } else if (this.phase === 'interior') {
      const activeScene = this.interiors.getActive()?.scene;
      this.updateInteriorGameplay(dt);
      this.postFx.render(activeScene ?? this.outdoorScene, this.camera, {
        quality: this.save.settings.quality,
        effectiveQuality: this.effectiveQuality,
        lighting: currentLighting,
        speedKmh: 0,
        isBoosting: false,
        isInterior: true,
      });
    } else {
      // 'paused' ou 'rush_summary' : conserve l'image courante figée
      const sceneToRender =
        this.activeInterior ? (this.interiors.getActive()?.scene ?? this.outdoorScene) : this.outdoorScene;
      this.postFx.render(sceneToRender, this.camera, {
        quality: this.save.settings.quality,
        effectiveQuality: this.effectiveQuality,
        lighting: currentLighting,
        speedKmh: 0,
        isBoosting: false,
        isInterior: Boolean(this.activeInterior),
      });
    }

    // Émission HUD cadencée ~15 Hz
    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= HUD_EMIT_INTERVAL_SEC) {
      this.hudEmitAccum = 0;
      this.emitHudNow();
    }
  };

  private updateMenuCinematic(dt: number): void {
    const preset = this.lighting.getPreset();
    const godRaysQuality: Exclude<QualityPreset, 'auto'> =
      this.deviceProfile.isIos && this.save.settings.quality !== 'high'
        ? 'eco'
        : this.effectiveQuality;
    this.lighting.followTarget(85, -45, this.elapsedSec);
    this.city.update(dt, this.elapsedSec, preset, this.lighting.getSunDirection());
    this.landmarks.update(dt, this.elapsedSec, preset);
    this.dekonHero.update(this.elapsedSec);
    this.godRays.update(this.elapsedSec, preset, godRaysQuality);
    this.tileStreamer?.update(92, -48);
    this.satelliteGround.update(92, -48);
    this.traffic.update(dt, 9999, 9999, preset);
    this.pedestrians.update(dt, 92, -48);
    this.particles.update(dt, {
      playerX: 92,
      playerZ: -48,
      headingRad: 0,
      speedKmh: 0,
      isCar: false,
      isDrifting: false,
      isBoosting: false,
      onSand: false,
      lighting: preset,
      quality: this.effectiveQuality,
      activeGameplay: false,
    });

    // Orbite cinématique fluide englobant Place de l'Indépendance (0,0) et Hôtel 2 Février (199,-110)
    const angle = this.elapsedSec * 0.14;
    const centerX = 92;
    const centerZ = -48;
    const radius = 178;
    const camX = centerX + Math.cos(angle) * radius;
    const camZ = centerZ + Math.sin(angle) * radius;
    const camY = 58 + Math.sin(this.elapsedSec * 0.25) * 14;

    this.camera.fov = 56;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(centerX, 24, centerZ);
  }

  private updateOutdoorGameplay(dt: number): void {
    const controls = this.input.getState();
    const preset = this.lighting.getPreset();

    if (this.isOnFootOutdoor) {
      // Marche à pied dans Lomé orientée directement par la caméra active (libre ou Maquette 3/4)
      const activeFootCamYaw =
        this.cameraMode === 'orbit'
          ? this.camFootYaw + this.camOrbitYawOffset
          : this.camFootYaw;
      this.footController.step(
        dt,
        controls,
        activeFootCamYaw,
        { kind: 'outdoor', spatialGrid: this.spatialGrid },
        this.outdoorFootRig
      );
      this.sound.updateEngine(0, false);
      this.sound.setDrifting(false);
      this.sound.setBoosting(false);
    } else {
      // Conduite du véhicule
      const stepRes = this.vehiclePhysics.step(
        dt,
        controls,
        this.spatialGrid,
        this.mapData.coastline
      );

      // Collision trafic IA & Near-Miss
      const trafficHit = this.traffic.resolvePlayerCollision(
        this.vehiclePhysics.x,
        this.vehiclePhysics.z,
        this.vehiclePhysics.getRadius(),
        this.elapsedSec
      );
      if (trafficHit.hit) {
        this.vehiclePhysics.x += trafficHit.pushX;
        this.vehiclePhysics.z += trafficHit.pushZ;
        if (Math.hypot(trafficHit.impulseX, trafficHit.impulseZ) > 0.1) {
          this.vehiclePhysics.applyImpulse(trafficHit.impulseX, trafficHit.impulseZ);
          this.sound.playBump();
        }
      } else if (stepRes.hitWall && stepRes.impactSpeed > 6.5) {
        this.sound.playBump();
      }

      const nearMiss = this.traffic.checkNearMiss(
        this.vehiclePhysics.x,
        this.vehiclePhysics.z,
        this.vehiclePhysics.speedKmh,
        this.vehiclePhysics.getRadius(),
        this.elapsedSec
      );
      if (nearMiss.triggered) {
        const res = this.missions.registerNearMiss(nearMiss.bonusFcfa);
        this.vehiclePhysics.addNitro(0.18);
        this.sound.playNearMiss();
        this.callbacks.onFcfaEarned(nearMiss.bonusFcfa, 'near_miss', { combo: res.combo });
        this.emitToast(
          `Frôlement ! +${nearMiss.bonusFcfa} FCFA`,
          `Combo ×${res.combo} • +18 % Nitro`,
          'cyan'
        );
      }

      // Cumul distance parcourue pour la sauvegarde
      this.distanceAccumMeters += stepRes.distanceMeters;
      if (this.distanceAccumMeters >= 100) {
        const km = Number((this.distanceAccumMeters / 1000).toFixed(3));
        this.distanceAccumMeters = 0;
        this.callbacks.onDistanceDelta?.(km);
      }

      this.syncVehicleMeshTransform();

      this.sound.updateEngine(this.vehiclePhysics.rpmNormalized, true);
      this.sound.setDrifting(this.vehiclePhysics.isDrifting);
      this.sound.setBoosting(this.vehiclePhysics.isBoosting);
    }

    const [px, pz] = this.getActiveOutdoorPosition();

    // Mise à jour environnement PBR/Volumétrique, particules, trafic & missions
    const godRaysQuality: Exclude<QualityPreset, 'auto'> =
      this.deviceProfile.isIos && this.save.settings.quality !== 'high'
        ? 'eco'
        : this.effectiveQuality;
    this.lighting.followTarget(px, pz, this.elapsedSec);
    this.city.update(dt, this.elapsedSec, preset, this.lighting.getSunDirection());
    this.landmarks.update(dt, this.elapsedSec, preset);
    this.dekonHero.update(this.elapsedSec);
    this.godRays.update(this.elapsedSec, preset, godRaysQuality);
    this.tileStreamer?.update(px, pz);
    this.satelliteGround.update(px, pz);
    this.traffic.update(dt, px, pz, preset);
    this.pedestrians.update(dt, px, pz);
    this.particles.update(dt, {
      playerX: px,
      playerZ: pz,
      headingRad: this.vehiclePhysics.headingRad,
      speedKmh: this.vehiclePhysics.speedKmh,
      isCar: this.playerVehicleRig.category === 'car',
      isDrifting: !this.isOnFootOutdoor && this.vehiclePhysics.isDrifting,
      isBoosting: !this.isOnFootOutdoor && this.vehiclePhysics.isBoosting,
      onSand: !this.isOnFootOutdoor && this.vehiclePhysics.onSand,
      lighting: preset,
      quality: this.effectiveQuality,
      activeGameplay: !this.isOnFootOutdoor,
    });

    const tipBonusPct = this.vehiclePhysics.getStats().tipBonusPct;
    const mEvents = this.missions.update(dt, this.elapsedSec, px, pz, tipBonusPct, true);

    if (mEvents.pickedUp) {
      this.sound.playPickup();
      this.emitToast(
        `${mEvents.pickedUp.passengerName} est à bord !`,
        `Direction : ${mEvents.pickedUp.dropoffLabel}`,
        'cyan'
      );
    }

    if (mEvents.delivered) {
      const d = mEvents.delivered;
      this.sound.playCash();
      this.callbacks.onFcfaEarned(d.totalFcfa, 'delivery', {
        deliveryCompleted: true,
        combo: d.combo,
      });
      const timeNote = d.bonusTimeSec > 0 ? ` • +${d.bonusTimeSec}s` : '';
      this.emitToast(
        `Course livrée ! +${d.totalFcfa.toLocaleString('fr-FR')} FCFA`,
        `Combo ×${d.combo} (Pourboire +${d.tipFcfa} F${timeNote})`,
        'gold'
      );
    }

    if (mEvents.expired) {
      this.emitToast('Temps écoulé sur cette course', 'Nouveau client disponible sur le radar.', 'rose');
    }

    if (mEvents.rushFinished) {
      this.phase = 'rush_summary';
      this.sound.updateEngine(0, false);
      this.sound.setDrifting(false);
      this.sound.setBoosting(false);
      this.sound.playCash();
      this.callbacks.onRushFinished?.({
        ...mEvents.rushFinished,
        vehicleId: this.save.selectedVehicleId,
      });
    }

    // Rafraîchit nom de rue / quartier toutes les 0.4s
    this.locationRefreshAccum += dt;
    if (this.locationRefreshAccum >= 0.4) {
      this.locationRefreshAccum = 0;
      this.cachedDistrict = this.spatialGrid.findNearestDistrict(px, pz);
      this.cachedStreet = this.spatialGrid.findNearestStreet(px, pz);
    }

    this.updateOutdoorCamera(dt);
  }

  private updateInteriorGameplay(dt: number): void {
    const built = this.interiors.getActive();
    if (!built) {
      return;
    }
    const controls = this.input.getState();

    // Orientation pilotée par la caméra intérieure libre (0 par défaut vers le fond -Z)
    this.footController.step(
      dt,
      controls,
      this.camInteriorYaw,
      { kind: 'interior', interiorManager: this.interiors },
      this.interiorFootRig
    );

    this.interiors.update(dt, this.elapsedSec);

    // Caméra intérieure orbitale fluide et strictement bornée dans la pièce (jamais dans les murs)
    const intDist = Math.max(3.6, Math.min(8.2, 5.8 + this.camZoomOffset * 0.65));
    const cosPitch = Math.cos(this.camInteriorPitch);
    const rawCamX = this.footController.x + Math.sin(this.camInteriorYaw) * intDist * cosPitch;
    const rawCamZ = this.footController.z + Math.cos(this.camInteriorYaw) * intDist * cosPitch;
    const rawCamY = 1.45 + Math.sin(this.camInteriorPitch) * intDist;

    const targetX = Math.max(
      built.bounds.minX + 0.9,
      Math.min(built.bounds.maxX - 0.9, rawCamX)
    );
    const targetZ = Math.max(
      built.bounds.minZ + 0.9,
      Math.min(built.bounds.maxZ - 0.6, rawCamZ)
    );
    const targetY = Math.max(1.2, Math.min(5.2, rawCamY));

    const lookAheadX = -Math.sin(this.camInteriorYaw) * 1.4;
    const lookAheadZ = -Math.cos(this.camInteriorYaw) * 1.4;
    this.tmpVecA.set(targetX, targetY, targetZ);
    this.tmpVecB.set(this.footController.x + lookAheadX, 1.38, this.footController.z + lookAheadZ);

    const smooth = 1 - Math.exp(-9 * dt);
    this.camCurrentPos.lerp(this.tmpVecA, smooth);
    this.camCurrentLook.lerp(this.tmpVecB, smooth);

    if (Math.abs(this.camera.fov - 58) > 0.1) {
      this.camera.fov = 58;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.copy(this.camCurrentPos);
    this.camera.lookAt(this.camCurrentLook);
  }

  private syncVehicleMeshTransform(): void {
    const rig = this.playerVehicleRig;
    const p = this.vehiclePhysics;

    rig.root.position.set(p.x, 0, p.z);
    rig.root.rotation.y = p.headingRad;
    rig.bodyGroup.rotation.z = p.leanAngleRad;
    rig.bodyGroup.rotation.x = p.pitchAngleRad;

    // Rotation des roues
    for (const w of rig.wheels) {
      w.rotation.x = p.wheelSpinRad;
    }

    // Braquage guidon moto ou roues avant voiture
    if (rig.frontSteerPivot) {
      const userData = rig.frontSteerPivot.userData as {
        leftPivot?: THREE.Object3D;
        rightPivot?: THREE.Object3D;
      };
      if (userData.leftPivot && userData.rightPivot) {
        userData.leftPivot.rotation.y = p.steerVisualRad;
        userData.rightPivot.rotation.y = p.steerVisualRad;
      } else {
        rig.frontSteerPivot.rotation.y = p.steerVisualRad;
      }
    }

    // Pilote penche légèrement dans les virages sur moto
    if (rig.riderPivot) {
      rig.riderPivot.rotation.z = p.leanAngleRad * 0.45;
    }

    rig.setBraking(p.isBraking);
    rig.setBoosting(p.isBoosting);
  }

  private updateOutdoorCamera(dt: number): void {
    const isDragging = this.camPointerId !== null;
    const smoothPos = 1 - Math.exp(-(isDragging ? 18 : 8.5) * dt);
    const smoothLook = 1 - Math.exp(-(isDragging ? 20 : 12) * dt);

    if (this.cameraMode === 'orbit') {
      // Mode Maquette / Diorama 3/4 (accessible en véhicule ET à pied, zéro recentrage auto)
      const targetX = this.isOnFootOutdoor ? this.footController.x : this.vehiclePhysics.x;
      const targetZ = this.isOnFootOutdoor ? this.footController.z : this.vehiclePhysics.z;

      const dist = Math.max(22, Math.min(58, 36 + this.camZoomOffset * 4.5));
      const pitch = Math.max(0.32, Math.min(1.05, this.camOrbitPitch));
      this.camOrbitPitch = pitch;

      const orbitYaw = this.isOnFootOutdoor
        ? this.camFootYaw + this.camOrbitYawOffset
        : this.vehiclePhysics.headingRad + Math.PI + this.camOrbitYawOffset;
      const cosPitch = Math.cos(pitch);
      const camX = targetX + Math.sin(orbitYaw) * dist * cosPitch;
      const camZ = targetZ + Math.cos(orbitYaw) * dist * cosPitch;
      const camY = Math.max(4.5, 1.5 + Math.sin(pitch) * dist);

      this.tmpVecA.set(camX, camY, camZ);
      this.tmpVecB.set(targetX, 1.6, targetZ);
      this.camCurrentPos.lerp(this.tmpVecA, smoothPos);
      this.camCurrentLook.lerp(this.tmpVecB, smoothLook);
      this.lerpFov(40, dt);
    } else if (this.isOnFootOutdoor) {
      const footDist = Math.max(3.2, Math.min(9.5, 5.4 + this.camZoomOffset * 0.8));
      const cosPitch = Math.cos(this.camFootPitch);
      const offX = Math.sin(this.camFootYaw) * footDist * cosPitch;
      const offZ = Math.cos(this.camFootYaw) * footDist * cosPitch;
      const camY = Math.max(0.75, 1.42 + Math.sin(this.camFootPitch) * footDist);

      this.tmpVecA.set(this.footController.x + offX, camY, this.footController.z + offZ);
      this.tmpVecB.set(this.footController.x, 1.38, this.footController.z);
      this.camCurrentPos.lerp(this.tmpVecA, smoothPos);
      this.camCurrentLook.lerp(this.tmpVecB, smoothLook);
      this.lerpFov(60, dt);
    } else {
      const p = this.vehiclePhysics;
      const isCar = this.playerVehicleRig.category === 'car';
      const defaultPitch = 0.28;

      // Recentrage progressif GTA dès qu'on roule (> 12 km/h) sans toucher la caméra depuis 2,4 s
      if (!isDragging && p.speedKmh > 12 && this.elapsedSec - this.camLastDragSec > 2.4) {
        const recenter = 1 - Math.exp(-2.6 * dt);
        this.camOrbitYawOffset += (0 - this.camOrbitYawOffset) * recenter;
        if (Math.abs(this.camOrbitYawOffset) < 0.004) {
          this.camOrbitYawOffset = 0;
        }
        this.camOrbitPitch += (defaultPitch - this.camOrbitPitch) * recenter;
      }

      const fwdX = Math.sin(p.headingRad);
      const fwdZ = Math.cos(p.headingRad);

      if (this.cameraMode === 'hood') {
        const hoodDist = isCar ? 0.85 : 0.4;
        const hoodY = isCar ? 1.55 : 1.38;
        const lookYaw = p.headingRad + Math.max(-1.25, Math.min(1.25, this.camOrbitYawOffset));
        const lookPitch = Math.max(-0.28, Math.min(0.28, this.camOrbitPitch - 0.28));
        this.camCurrentPos.set(p.x + fwdX * hoodDist, hoodY, p.z + fwdZ * hoodDist);
        this.camCurrentLook.set(
          p.x + Math.sin(lookYaw) * 18,
          hoodY - 0.15 - Math.sin(lookPitch) * 12,
          p.z + Math.cos(lookYaw) * 18
        );
        this.lerpFov(p.isBoosting ? 78 : 68, dt);
      } else {
        // 'chase' dynamique avec orbite libre 360° côté droit / souris !
        const speedStretch = Math.min(2.6, (p.speedKmh / 120) * 2.1);
        const baseDist = (isCar ? 9.6 : 7.0) + speedStretch + (p.isBoosting ? 1.2 : 0);
        const dist = Math.max(4.4, Math.min(16.0, baseDist + this.camZoomOffset));
        const orbitYaw = p.headingRad + Math.PI + this.camOrbitYawOffset;
        const cosPitch = Math.cos(this.camOrbitPitch);
        const camX = p.x + Math.sin(orbitYaw) * dist * cosPitch;
        const camZ = p.z + Math.cos(orbitYaw) * dist * cosPitch;
        const camY = Math.max(0.85, (isCar ? 1.55 : 1.32) + Math.sin(this.camOrbitPitch) * dist);

        // Regard légèrement devant le véhicule si centré, ou centré sur le véhicule lorsqu'on tourne la caméra
        const lookAheadWeight = Math.max(0, Math.cos(this.camOrbitYawOffset));
        const lookAhead = (isCar ? 4.8 : 4.2) * lookAheadWeight;

        this.tmpVecA.set(camX, camY, camZ);
        this.tmpVecB.set(p.x + fwdX * lookAhead, isCar ? 1.55 : 1.35, p.z + fwdZ * lookAhead);
        this.camCurrentPos.lerp(this.tmpVecA, smoothPos);
        this.camCurrentLook.lerp(this.tmpVecB, smoothLook);
        const targetFov = 61 + (p.speedKmh / 130) * 8 + (p.isBoosting ? 8 : 0);
        this.lerpFov(targetFov, dt);
      }
    }

    this.camera.position.copy(this.camCurrentPos);
    this.camera.lookAt(this.camCurrentLook);
  }

  private readonly handleCamPointerDown = (e: PointerEvent): void => {
    if (this.disposed || (this.phase !== 'playing' && this.phase !== 'interior')) {
      return;
    }
    if (this.camPointerId !== null) {
      return;
    }
    const canvas = this.renderer.domElement;
    if (e.pointerType === 'touch') {
      // Sur tactile : zone droite de l'écran (>= 42 % de la largeur) dédiée à la rotation caméra
      // pour ne jamais interférer avec le pouce gauche sur la direction.
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && e.clientX < rect.left + rect.width * 0.42) {
        return;
      }
    } else if (e.button !== 0 && e.button !== 2) {
      return;
    }

    this.sound.unlock();
    this.camPointerId = e.pointerId;
    this.camLastClientX = e.clientX;
    this.camLastClientY = e.clientY;
    this.camLastDragSec = this.elapsedSec;
    canvas.style.cursor = 'grabbing';
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignorer si pointerCapture non supporté
    }
  };

  private readonly handleCamPointerMove = (e: PointerEvent): void => {
    if (this.disposed || this.camPointerId !== e.pointerId) {
      return;
    }
    const dx = Math.max(-80, Math.min(80, e.clientX - this.camLastClientX));
    const dy = Math.max(-80, Math.min(80, e.clientY - this.camLastClientY));
    this.camLastClientX = e.clientX;
    this.camLastClientY = e.clientY;

    if (dx === 0 && dy === 0) {
      return;
    }

    const isTouch = e.pointerType === 'touch';
    const yawSens = isTouch ? 0.0068 : 0.0052;
    const pitchSens = isTouch ? 0.005 : 0.004;

    if (this.phase === 'interior') {
      this.camInteriorYaw = wrapPi(this.camInteriorYaw - dx * yawSens);
      this.camInteriorPitch = Math.max(0.12, Math.min(0.72, this.camInteriorPitch + dy * pitchSens));
    } else if (this.cameraMode === 'orbit') {
      this.camOrbitYawOffset = wrapPi(this.camOrbitYawOffset - dx * yawSens);
      this.camOrbitPitch = Math.max(0.32, Math.min(1.05, this.camOrbitPitch + dy * pitchSens));
    } else if (this.isOnFootOutdoor) {
      this.camFootYaw = wrapPi(this.camFootYaw - dx * yawSens);
      this.camFootPitch = Math.max(0.06, Math.min(0.75, this.camFootPitch + dy * pitchSens));
    } else {
      this.camOrbitYawOffset = wrapPi(this.camOrbitYawOffset - dx * yawSens);
      this.camOrbitPitch = Math.max(0.06, Math.min(0.78, this.camOrbitPitch + dy * pitchSens));
    }
    this.camLastDragSec = this.elapsedSec;
  };

  private readonly handleCamPointerUp = (e: PointerEvent): void => {
    if (this.camPointerId !== e.pointerId) {
      return;
    }
    this.camPointerId = null;
    this.renderer.domElement.style.cursor = '';
    try {
      if (this.renderer.domElement.hasPointerCapture(e.pointerId)) {
        this.renderer.domElement.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignorer
    }
  };

  private readonly handleCamWheel = (e: WheelEvent): void => {
    if (this.disposed || (this.phase !== 'playing' && this.phase !== 'interior')) {
      return;
    }
    if (Math.abs(e.deltaY) < 0.5) {
      return;
    }
    e.preventDefault();
    const minZoom = this.phase === 'playing' && this.cameraMode === 'orbit' ? -3.2 : -1.8;
    const maxZoom = this.phase === 'playing' && this.cameraMode === 'orbit' ? 5.0 : 3.5;
    this.camZoomOffset = Math.max(
      minZoom,
      Math.min(maxZoom, this.camZoomOffset + Math.sign(e.deltaY) * 0.45)
    );
  };

  private readonly handleCamContextMenu = (e: MouseEvent): void => {
    if (this.phase === 'playing' || this.phase === 'interior') {
      e.preventDefault();
    }
  };

  private attachCameraDragControls(): void {
    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', this.handleCamPointerDown);
    canvas.addEventListener('pointermove', this.handleCamPointerMove);
    canvas.addEventListener('pointerup', this.handleCamPointerUp);
    canvas.addEventListener('pointercancel', this.handleCamPointerUp);
    canvas.addEventListener('lostpointercapture', this.handleCamPointerUp);
    canvas.addEventListener('wheel', this.handleCamWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.handleCamContextMenu);
  }

  private detachCameraDragControls(): void {
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.handleCamPointerDown);
    canvas.removeEventListener('pointermove', this.handleCamPointerMove);
    canvas.removeEventListener('pointerup', this.handleCamPointerUp);
    canvas.removeEventListener('pointercancel', this.handleCamPointerUp);
    canvas.removeEventListener('lostpointercapture', this.handleCamPointerUp);
    canvas.removeEventListener('wheel', this.handleCamWheel);
    canvas.removeEventListener('contextmenu', this.handleCamContextMenu);
    this.camPointerId = null;
  }

  private lerpFov(targetFov: number, dt: number): void {
    const next = this.camera.fov + (targetFov - this.camera.fov) * Math.min(1, 7 * dt);
    if (Math.abs(next - this.camera.fov) > 0.04) {
      this.camera.fov = next;
      this.camera.updateProjectionMatrix();
    }
  }

  private getActiveOutdoorPosition(): [number, number] {
    if (this.isOnFootOutdoor) {
      return [this.footController.x, this.footController.z];
    }
    return [this.vehiclePhysics.x, this.vehiclePhysics.z];
  }

  private findNearestLandmarkPortal(
    x: number,
    z: number,
    maxRadius: number
  ): { id: InteriorId; name: string; subtitle: string; distance: number } | null {
    let best: { id: InteriorId; name: string; subtitle: string; distance: number } | null = null;
    for (const lm of this.mapData.landmarks) {
      const d = Math.hypot(x - lm.entrancePosition[0], z - lm.entrancePosition[1]);
      if (d <= maxRadius && (!best || d < best.distance)) {
        best = { id: lm.id, name: lm.name, subtitle: lm.subtitle, distance: d };
      }
    }
    return best;
  }

  private computeInteractionPrompt(): InteractionPrompt | null {
    if (this.phase === 'interior' && this.activeInterior) {
      const prox = this.interiors.findClosestInteraction(
        this.footController.x,
        this.footController.z
      );
      if (!prox) {
        return null;
      }
      if (prox.kind === 'exit') {
        return {
          kind: 'exit_interior',
          label: 'Sortir dans Lomé',
          sublabel: 'Retourner à votre véhicule',
          keyHint: 'E',
          targetId: this.activeInterior,
          distanceMeters: Number(prox.distance.toFixed(1)),
        };
      }
      return {
        kind: 'interior_action',
        label: prox.station.label,
        sublabel: prox.station.sublabel,
        keyHint: 'E',
        targetId: prox.station.id,
        distanceMeters: Number(prox.distance.toFixed(1)),
      };
    }

    if (this.phase !== 'playing') {
      return null;
    }

    const [px, pz] = this.getActiveOutdoorPosition();
    const portal = this.findNearestLandmarkPortal(px, pz, 14);
    if (portal) {
      return {
        kind: 'enter_interior',
        label: `Entrer — ${portal.name}`,
        sublabel: portal.subtitle,
        keyHint: 'E',
        targetId: portal.id,
        distanceMeters: Math.round(portal.distance),
      };
    }

    if (this.isOnFootOutdoor) {
      const distVeh = Math.hypot(px - this.vehiclePhysics.x, pz - this.vehiclePhysics.z);
      if (distVeh <= 6.5) {
        return {
          kind: 'interior_action',
          label: `Remonter — ${VEHICLES[this.save.selectedVehicleId].name}`,
          sublabel: 'Reprendre la route',
          keyHint: 'E',
          targetId: 'mount_vehicle',
          distanceMeters: Math.round(distVeh),
        };
      }
    }

    return null;
  }

  private emitHudNow(): void {
    const [px, pz] = this.getActiveOutdoorPosition();
    const heading = this.isOnFootOutdoor
      ? this.footController.headingRad
      : this.vehiclePhysics.headingRad;
    const tipPct = this.vehiclePhysics.getStats().tipBonusPct;

    const snapshot: GameHudSnapshot = {
      mode: this.mode,
      phase: this.phase,
      activeInterior: this.activeInterior,
      isOnFoot: this.isOnFootOutdoor,
      speedKmh: this.isOnFootOutdoor || this.activeInterior ? 0 : Math.round(this.vehiclePhysics.speedKmh),
      rpmNormalized: this.isOnFootOutdoor || this.activeInterior ? 0 : this.vehiclePhysics.rpmNormalized,
      nitroNormalized: this.vehiclePhysics.nitroNormalized,
      isDrifting: !this.isOnFootOutdoor && !this.activeInterior && this.vehiclePhysics.isDrifting,
      isBoosting: !this.isOnFootOutdoor && !this.activeInterior && this.vehiclePhysics.isBoosting,
      comboCount: this.missions.comboCount,
      comboTimerNormalized: this.missions.getComboTimerNormalized(),
      fcfa: this.save.fcfa,
      sessionEarningsFcfa: Math.round(this.missions.sessionEarningsFcfa),
      sessionDeliveries: this.missions.sessionDeliveries,
      rushTimeRemainingSec:
        this.missions.rushTimeRemainingSec !== null
          ? Math.ceil(this.missions.rushTimeRemainingSec)
          : null,
      playerPosition: [px, pz],
      playerHeadingRad: heading,
      currentDistrict: this.cachedDistrict,
      currentStreet: this.cachedStreet,
      activeMission: this.missions.getSnapshot(px, pz, tipPct),
      interactionPrompt: this.computeInteractionPrompt(),
      vehicleId: this.save.selectedVehicleId,
      lighting: this.lighting.getPreset(),
      quality: this.save.settings.quality,
      radio: this.save.settings.radio,
      fps: Math.round(this.smoothedFps),
      cameraMode: this.cameraMode,
      mapSource: this.mapData.source,
      satelliteEnabled: this.save.settings.satelliteOverlay,
    };

    this.callbacks.onHudUpdate(snapshot);
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    this.resizeObserver.disconnect();
    this.detachCameraDragControls();
    this.input.dispose();
    this.sound.dispose();
    this.interiors.dispose();
    this.postFx.dispose();
    this.playerVehicleRig.dispose();
    this.outdoorFootRig.dispose();
    this.satelliteGround.dispose();
    this.dekonHero.dispose();
    this.tileStreamer?.dispose();
    this.overrideManager?.dispose();
    this.outdoorRegistry.disposeAll();
    this.textures.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
