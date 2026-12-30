import * as THREE from 'three';
import type {
  ActiveMissionSnapshot,
  GameMode,
  InteriorId,
  MapData,
  MapRoadGraphNode,
  MissionKind,
  Vec2Tuple,
} from '../../shared/types';
import type { DisposableRegistry } from '../DisposableRegistry';
import { sampleCoastlineZ } from '../world/CityBuilder';
import type { ProceduralTextures } from '../world/ProceduralTextures';
import { type CharacterRig, createCharacterMesh } from '../world/VehicleFactory';
import type { SpatialGrid } from './SpatialGrid';

const TOGOLESE_PASSENGER_NAMES = [
  'Koffi',
  'Afi',
  'Komlan',
  'Akossiwa',
  'Yao',
  'Sika',
  'Edem',
  'Mawuli',
  'Kossi',
  'Ablavi',
  'Mensah',
  'Dzifa',
  'Kodjo',
  'Essi',
  'Abla',
  'Koku',
] as const;

const RUSH_START_TIME_SEC = 90;
const RUSH_MAX_SESSION_SEC = 580; // Respecte la limite de cohérence leaderboard (<= 600s)
const COMBO_DECAY_SEC = 18;

export interface MissionStepEvents {
  readonly pickedUp?: { passengerName: string; dropoffLabel: string };
  readonly delivered?: {
    passengerName: string;
    totalFcfa: number;
    tipFcfa: number;
    bonusTimeSec: number;
    combo: number;
    kind: MissionKind;
  };
  readonly expired?: { title: string };
  readonly rushFinished?: {
    scoreFcfa: number;
    deliveries: number;
    bestCombo: number;
    durationSec: number;
  };
}

interface InternalMission {
  readonly id: string;
  readonly kind: MissionKind;
  readonly title: string;
  readonly passengerName: string;
  readonly pickupPos: Vec2Tuple;
  readonly pickupLabel: string;
  readonly dropoffPos: Vec2Tuple;
  readonly dropoffLabel: string;
  stage: 'to_pickup' | 'to_dropoff';
  timeRemainingSec: number;
  readonly timeLimitSec: number;
  readonly baseRewardFcfa: number;
}

/**
 * Gère les courses & livraisons sur les vraies routes OSM de Lomé :
 * - Mode Street Rush (90 s + bonus temps par course + combos + fin de session)
 * - Mode Carrière / Balade Libre (sans Game Over)
 * - Missions spéciales déclenchées depuis les intérieurs (VIP ×2.8, Express Assigamé, Défi Côtier)
 * - Visuels 3D : passager animé qui fait signe, faisceau lumineux cyan/or, flèche 3D au-dessus du véhicule
 */
export class MissionManager {
  public readonly group = new THREE.Group();

  private readonly mapData: MapData;
  private readonly spatialGrid: SpatialGrid;
  private readonly candidateNodes: MapRoadGraphNode[];

  private mode: GameMode = 'career';
  private activeMission: InternalMission | null = null;
  private missionCounter = 0;

  public sessionEarningsFcfa = 0;
  public sessionDeliveries = 0;
  public comboCount = 0;
  public bestCombo = 0;
  public comboTimerSec = 0;
  public rushTimeRemainingSec: number | null = null;
  private sessionElapsedSec = 0;
  private rushEnded = false;

  // Visuels 3D de mission
  private readonly beaconGroup = new THREE.Group();
  private readonly beaconBeamMat: THREE.MeshBasicMaterial;
  private readonly beaconRing: THREE.Mesh;
  private readonly beaconRingMat: THREE.MeshBasicMaterial;
  private readonly passengerRig: CharacterRig;
  private readonly arrowPivot = new THREE.Group();
  private readonly arrowMat: THREE.MeshStandardMaterial;

  constructor(
    mapData: MapData,
    spatialGrid: SpatialGrid,
    textures: ProceduralTextures,
    registry: DisposableRegistry
  ) {
    this.mapData = mapData;
    this.spatialGrid = spatialGrid;
    this.candidateNodes = mapData.roadGraph.nodes.filter((n) => n.neighbors.length >= 2);
    this.group.name = 'MissionVisuals';

    // 1. Faisceau cylindrique vertical + anneau au sol
    const beamGeo = registry.trackGeometry(new THREE.CylinderGeometry(2.4, 2.8, 34, 18, 1, true));
    beamGeo.translate(0, 17, 0);
    this.beaconBeamMat = registry.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0x06b6d4,
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.beaconGroup.add(new THREE.Mesh(beamGeo, this.beaconBeamMat));

    const ringGeo = registry.trackGeometry(new THREE.TorusGeometry(3.2, 0.22, 8, 28));
    this.beaconRingMat = registry.trackMaterial(
      new THREE.MeshBasicMaterial({ color: 0x06b6d4 })
    );
    this.beaconRing = new THREE.Mesh(ringGeo, this.beaconRingMat);
    this.beaconRing.rotation.x = Math.PI / 2;
    this.beaconRing.position.y = 0.08;
    this.beaconGroup.add(this.beaconRing);

    // 2. Passager animé qui fait signe au point de prise en charge
    this.passengerRig = createCharacterMesh('pagne_wax', textures);
    this.passengerRig.root.position.set(1.6, 0, 0);
    this.beaconGroup.add(this.passengerRig.root);
    registry.trackCallback(() => this.passengerRig.dispose());

    this.beaconGroup.visible = false;
    this.group.add(this.beaconGroup);

    // 3. Flèche 3D directionnelle élancée façon Crazy Taxi dans le tiers supérieur
    const arrowCone = registry.trackGeometry(new THREE.ConeGeometry(0.18, 0.54, 6));
    arrowCone.rotateX(Math.PI / 2);
    arrowCone.translate(0, 0, 0.26);
    const arrowShaft = registry.trackGeometry(new THREE.BoxGeometry(0.09, 0.08, 0.34));
    arrowShaft.translate(0, 0, -0.14);

    this.arrowMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x06b6d4,
        emissive: new THREE.Color(0x06b6d4),
        emissiveIntensity: 0.75,
        roughness: 0.25,
      })
    );
    this.arrowPivot.add(
      new THREE.Mesh(arrowCone, this.arrowMat),
      new THREE.Mesh(arrowShaft, this.arrowMat)
    );
    this.arrowPivot.visible = false;
    this.group.add(this.arrowPivot);
  }

  public startSession(mode: GameMode, playerX: number, playerZ: number): void {
    this.mode = mode;
    this.sessionEarningsFcfa = 0;
    this.sessionDeliveries = 0;
    this.comboCount = 0;
    this.bestCombo = 0;
    this.comboTimerSec = 0;
    this.sessionElapsedSec = 0;
    this.rushEnded = false;
    this.rushTimeRemainingSec = mode === 'rush' ? RUSH_START_TIME_SEC : null;

    this.spawnStandardMission(playerX, playerZ);
  }

  public clearSession(): void {
    this.activeMission = null;
    this.beaconGroup.visible = false;
    this.arrowPivot.visible = false;
    this.rushTimeRemainingSec = null;
  }

  /**
   * Ajoute un gain Near-Miss en respectant le plafond de cohérence combo du classement.
   */
  public registerNearMiss(bonusFcfa: number): { combo: number } {
    this.sessionEarningsFcfa += bonusFcfa;
    const maxPlausibleCombo = this.sessionDeliveries === 0 ? 5 : this.sessionDeliveries + 5;
    if (this.comboCount < maxPlausibleCombo) {
      this.comboCount += 1;
      if (this.comboCount > this.bestCombo) {
        this.bestCombo = this.comboCount;
      }
    }
    this.comboTimerSec = COMBO_DECAY_SEC;
    return { combo: this.comboCount };
  }

  public getComboTimerNormalized(): number {
    if (this.comboCount <= 0) {
      return 0;
    }
    return Math.max(0, Math.min(1, this.comboTimerSec / COMBO_DECAY_SEC));
  }

  private pickRandomNodeInRange(
    originX: number,
    originZ: number,
    minDist: number,
    maxDist: number,
    coastalOnly = false
  ): MapRoadGraphNode {
    const pool = this.candidateNodes.length > 0 ? this.candidateNodes : this.mapData.roadGraph.nodes;
    const matches: MapRoadGraphNode[] = [];
    for (const n of pool) {
      const d = Math.hypot(n.x - originX, n.z - originZ);
      if (d < minDist || d > maxDist) {
        continue;
      }
      if (coastalOnly) {
        const cz = sampleCoastlineZ(n.x, this.mapData.coastline);
        if (n.z < cz - 420) {
          continue;
        }
      }
      matches.push(n);
    }
    const chosenPool = matches.length > 0 ? matches : pool;
    const picked = chosenPool[Math.floor(Math.random() * chosenPool.length)];
    return picked ?? { id: 0, x: originX + 260, z: originZ, neighbors: [] };
  }

  private formatPlaceLabel(x: number, z: number): string {
    const district = this.spatialGrid.findNearestDistrict(x, z);
    const street = this.spatialGrid.findNearestStreet(x, z);
    return street && street !== 'Boulevard de Lomé' ? `${street} • ${district}` : district;
  }

  public spawnStandardMission(playerX: number, playerZ: number): void {
    const pickupNode = this.pickRandomNodeInRange(playerX, playerZ, 130, 420);
    const dropoffNode = this.pickRandomNodeInRange(pickupNode.x, pickupNode.z, 260, 780);
    const dist = Math.hypot(dropoffNode.x - pickupNode.x, dropoffNode.z - pickupNode.z);

    this.missionCounter += 1;
    const passengerName =
      TOGOLESE_PASSENGER_NAMES[this.missionCounter % TOGOLESE_PASSENGER_NAMES.length] ?? 'Koffi';
    const baseReward = Math.round(250 + dist * 0.65);
    const timeLimitSec = Math.max(38, Math.round(28 + dist / 14));

    this.activeMission = {
      id: `m_${this.missionCounter}`,
      kind: 'pickup',
      title: `Course Zem — ${passengerName}`,
      passengerName,
      pickupPos: [pickupNode.x, pickupNode.z],
      pickupLabel: this.formatPlaceLabel(pickupNode.x, pickupNode.z),
      dropoffPos: [dropoffNode.x, dropoffNode.z],
      dropoffLabel: this.formatPlaceLabel(dropoffNode.x, dropoffNode.z),
      stage: 'to_pickup',
      timeRemainingSec: timeLimitSec,
      timeLimitSec,
      baseRewardFcfa: baseReward,
    };
    this.syncVisualTarget();
  }

  /**
   * Lance une mission spéciale depuis l'un des intérieurs (VIP ×2.8, Express Assigamé, Défi Côtier).
   */
  public startSpecialMission(
    kind: MissionKind,
    playerX: number,
    playerZ: number,
    originLandmarkId?: InteriorId
  ): ActiveMissionSnapshot | null {
    const isCoastal = originLandmarkId === 'maquis_mono';
    const dropoffNode = this.pickRandomNodeInRange(
      playerX,
      playerZ,
      kind === 'vip' ? 420 : 280,
      kind === 'vip' ? 980 : 760,
      isCoastal
    );
    const dist = Math.hypot(dropoffNode.x - playerX, dropoffNode.z - playerZ);

    this.missionCounter += 1;
    const passengerName =
      TOGOLESE_PASSENGER_NAMES[(this.missionCounter * 3) % TOGOLESE_PASSENGER_NAMES.length] ?? 'Afi';

    let title = `Course Spéciale — ${passengerName}`;
    let rewardMult = 1.4;
    let timeFactor = 1.0;

    if (kind === 'vip') {
      title = `Contrat VIP 2 Février — ${passengerName}`;
      rewardMult = 2.8;
      timeFactor = 1.1;
    } else if (kind === 'express') {
      title = `Livraison Express Assigamé — ${passengerName}`;
      rewardMult = 1.95;
      timeFactor = 0.85;
    } else if (isCoastal) {
      title = `Défi Côtier du Mono — ${passengerName}`;
      rewardMult = 1.75;
      timeFactor = 0.92;
    }

    const baseReward = Math.round((360 + dist * 0.72) * rewardMult);
    const timeLimitSec = Math.max(32, Math.round((24 + dist / 15) * timeFactor));

    // Démarre directement en phase 'to_dropoff' puisque le contrat vient d'être pris au comptoir !
    this.activeMission = {
      id: `ms_${this.missionCounter}`,
      kind,
      title,
      passengerName,
      pickupPos: [playerX, playerZ],
      pickupLabel: this.formatPlaceLabel(playerX, playerZ),
      dropoffPos: [dropoffNode.x, dropoffNode.z],
      dropoffLabel: this.formatPlaceLabel(dropoffNode.x, dropoffNode.z),
      stage: 'to_dropoff',
      timeRemainingSec: timeLimitSec,
      timeLimitSec,
      baseRewardFcfa: baseReward,
    };

    this.syncVisualTarget();
    return this.getSnapshot(playerX, playerZ, 0);
  }

  private syncVisualTarget(): void {
    const m = this.activeMission;
    if (!m) {
      this.beaconGroup.visible = false;
      this.arrowPivot.visible = false;
      return;
    }

    const isPickup = m.stage === 'to_pickup';
    const [tx, tz] = isPickup ? m.pickupPos : m.dropoffPos;
    this.beaconGroup.position.set(tx, 0, tz);
    this.beaconGroup.visible = true;
    this.passengerRig.root.visible = isPickup;

    const targetColorHex =
      m.kind === 'vip' ? 0xf59e0b : isPickup ? 0x06b6d4 : 0xfacc15;
    this.beaconBeamMat.color.setHex(targetColorHex);
    this.beaconRingMat.color.setHex(targetColorHex);
    this.arrowMat.color.setHex(targetColorHex);
    this.arrowMat.emissive.setHex(targetColorHex);
  }

  public update(
    dt: number,
    elapsedSec: number,
    playerX: number,
    playerZ: number,
    tipBonusPct: number,
    isOutdoors: boolean
  ): MissionStepEvents {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const events: {
      pickedUp?: MissionStepEvents['pickedUp'];
      delivered?: MissionStepEvents['delivered'];
      expired?: MissionStepEvents['expired'];
      rushFinished?: MissionStepEvents['rushFinished'];
    } = {};

    this.sessionElapsedSec += safeDt;

    // Décroissance douce du timer de combo
    if (this.comboCount > 0) {
      this.comboTimerSec -= safeDt;
      if (this.comboTimerSec <= 0) {
        this.comboCount = 0;
        this.comboTimerSec = 0;
      }
    }

    // Mode Rush Chrono : décompte du temps global
    if (this.mode === 'rush' && this.rushTimeRemainingSec !== null && !this.rushEnded) {
      this.rushTimeRemainingSec = Math.max(0, this.rushTimeRemainingSec - safeDt);
      if (this.rushTimeRemainingSec <= 0 || this.sessionElapsedSec >= RUSH_MAX_SESSION_SEC) {
        this.rushEnded = true;
        events.rushFinished = {
          scoreFcfa: Math.round(this.sessionEarningsFcfa),
          deliveries: this.sessionDeliveries,
          bestCombo: this.bestCombo,
          durationSec: Math.max(10, Math.round(this.sessionElapsedSec)),
        };
        return events;
      }
    }

    if (!this.activeMission) {
      if (isOutdoors) {
        this.spawnStandardMission(playerX, playerZ);
      }
      return events;
    }

    const m = this.activeMission;
    m.timeRemainingSec = Math.max(0, m.timeRemainingSec - safeDt);

    // Visuels animés en extérieur
    this.beaconGroup.visible = isOutdoors;
    this.arrowPivot.visible = isOutdoors;

    if (isOutdoors) {
      this.beaconRing.rotation.z = elapsedSec * 1.4;
      const pulse = 1 + Math.sin(elapsedSec * 4) * 0.08;
      this.beaconRing.scale.setScalar(pulse);

      // Le passager lève le bras et fait signe au Zem !
      if (m.stage === 'to_pickup') {
        this.passengerRig.rightArm.rotation.x = -Math.PI * 0.85;
        this.passengerRig.rightArm.rotation.z = Math.sin(elapsedSec * 8) * 0.35;
        this.passengerRig.root.lookAt(playerX, 0, playerZ);
      }

      // Flèche 3D élégante positionnée haut (+3.4 m au-dessus du véhicule) sans gêner la route
      const [tx, tz] = m.stage === 'to_pickup' ? m.pickupPos : m.dropoffPos;
      this.arrowPivot.position.set(playerX, 4.15 + Math.sin(elapsedSec * 4.5) * 0.1, playerZ);
      const yawToTarget = Math.atan2(tx - playerX, tz - playerZ);
      this.arrowPivot.rotation.set(0, yawToTarget, 0);

      // Vérification arrivée au point de prise en charge ou de dépôt
      const distToTarget = Math.hypot(playerX - tx, playerZ - tz);
      if (distToTarget <= 8.5) {
        if (m.stage === 'to_pickup') {
          m.stage = 'to_dropoff';
          m.timeRemainingSec = m.timeLimitSec;
          this.syncVisualTarget();
          events.pickedUp = {
            passengerName: m.passengerName,
            dropoffLabel: m.dropoffLabel,
          };
        } else {
          // Livraison réussie !
          this.sessionDeliveries += 1;
          const speedRatio = m.timeLimitSec > 0 ? m.timeRemainingSec / m.timeLimitSec : 0;
          const maxComboCap = this.sessionDeliveries + 5;
          this.comboCount = Math.min(maxComboCap, this.comboCount + 1);
          if (this.comboCount > this.bestCombo) {
            this.bestCombo = this.comboCount;
          }
          this.comboTimerSec = COMBO_DECAY_SEC;

          const comboMult = 1 + Math.min(1.5, (this.comboCount - 1) * 0.18);
          const speedTip = Math.round(m.baseRewardFcfa * speedRatio * 0.35);
          const vehicleTip = Math.round(m.baseRewardFcfa * (tipBonusPct / 100));
          const tipFcfa = speedTip + vehicleTip;
          const totalFcfa = Math.round((m.baseRewardFcfa + tipFcfa) * comboMult);

          this.sessionEarningsFcfa += totalFcfa;

          let bonusTimeSec = 0;
          if (this.mode === 'rush' && this.rushTimeRemainingSec !== null) {
            bonusTimeSec = Math.round(12 + speedRatio * 8);
            this.rushTimeRemainingSec = Math.min(140, this.rushTimeRemainingSec + bonusTimeSec);
          }

          events.delivered = {
            passengerName: m.passengerName,
            totalFcfa,
            tipFcfa,
            bonusTimeSec,
            combo: this.comboCount,
            kind: m.kind,
          };

          // Enchaîne immédiatement une nouvelle course sur la carte réelle
          this.spawnStandardMission(playerX, playerZ);
        }
      } else if (m.timeRemainingSec <= 0 && m.stage === 'to_dropoff') {
        events.expired = { title: m.title };
        this.comboCount = 0;
        this.spawnStandardMission(playerX, playerZ);
      }
    }

    return events;
  }

  public getSnapshot(
    playerX: number,
    playerZ: number,
    tipBonusPct: number
  ): ActiveMissionSnapshot | null {
    const m = this.activeMission;
    if (!m) {
      return null;
    }
    const targetPosition = m.stage === 'to_pickup' ? m.pickupPos : m.dropoffPos;
    const distanceMeters = Math.round(
      Math.hypot(playerX - targetPosition[0], playerZ - targetPosition[1])
    );
    const comboMultiplier = Number((1 + Math.min(1.5, Math.max(0, this.comboCount) * 0.18)).toFixed(2));
    const tipBonusFcfa = Math.round(m.baseRewardFcfa * (tipBonusPct / 100));

    return {
      id: m.id,
      kind: m.kind,
      title: m.title,
      passengerName: m.passengerName,
      pickupLabel: m.pickupLabel,
      dropoffLabel: m.dropoffLabel,
      stage: m.stage,
      targetPosition,
      distanceMeters,
      timeRemainingSec: Math.ceil(m.timeRemainingSec),
      timeLimitSec: m.timeLimitSec,
      rewardFcfa: m.baseRewardFcfa,
      tipBonusFcfa,
      comboMultiplier,
    };
  }
}
