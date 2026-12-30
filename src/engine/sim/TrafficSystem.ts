import * as THREE from 'three';
import type { LightingPreset, MapData, MapRoadGraphNode } from '../../shared/types';
import type { DisposableRegistry } from '../DisposableRegistry';
import type { LightingController } from '../world/LightingController';
import type { ProceduralTextures } from '../world/ProceduralTextures';

const TRAFFIC_CAR_COUNT = 18;
const TRAFFIC_MOTO_COUNT = 10;
const TOTAL_TRAFFIC_COUNT = TRAFFIC_CAR_COUNT + TRAFFIC_MOTO_COUNT;

interface TrafficAgent {
  readonly index: number;
  readonly isMoto: boolean;
  readonly radius: number;
  fromNodeId: number;
  toNodeId: number;
  progress: number;
  segmentLength: number;
  baseSpeedMs: number;
  currentSpeedMs: number;
  x: number;
  z: number;
  headingRad: number;
  nearMissCooldownUntil: number;
  collisionCooldownUntil: number;
}

export interface TrafficPlayerCollision {
  readonly hit: boolean;
  readonly pushX: number;
  readonly pushZ: number;
  readonly impulseX: number;
  readonly impulseZ: number;
}

export interface NearMissResult {
  readonly triggered: boolean;
  readonly bonusFcfa: number;
}

const CAR_PALETTE = [
  0xfacc15, // Taxi Lomé jaune
  0xfacc15, // Taxi Lomé jaune
  0xfacc15, // Taxi Lomé jaune
  0xf8fafc, // Blanc
  0x94a3b8, // Gris métallisé
  0x1d4ed8, // Bleu
  0xdc2626, // Rouge
  0x15803d, // Vert
  0x334155, // Anthracite
];

const MOTO_PALETTE = [0xfacc15, 0xfacc15, 0xdc2626, 0x15803d, 0xea580c, 0x1e293b];

/**
 * Système de trafic urbain IA : 28 véhicules (18 voitures/taxis + 10 motos Zem)
 * circulant sur le vrai graphe routier OSM (`mapData.roadGraph`) en InstancedMesh
 * (4 draw calls au total pour les 28 véhicules + halos de phares nocturnes).
 */
export class TrafficSystem {
  public readonly group = new THREE.Group();

  private readonly nodesById = new Map<number, MapRoadGraphNode>();
  private readonly validNodes: MapRoadGraphNode[] = [];
  private readonly agents: TrafficAgent[] = [];

  private readonly carBodyInst: THREE.InstancedMesh;
  private readonly carCabinInst: THREE.InstancedMesh;
  private readonly motoInst: THREE.InstancedMesh;
  private readonly headlightHaloInst: THREE.InstancedMesh;
  private readonly contactShadowInst: THREE.InstancedMesh;

  private readonly dummy = new THREE.Object3D();

  constructor(
    mapData: MapData,
    textures: ProceduralTextures,
    lighting: LightingController,
    registry: DisposableRegistry
  ) {
    this.group.name = 'LomeTraffic';

    for (const node of mapData.roadGraph.nodes) {
      this.nodesById.set(node.id, node);
      if (node.neighbors.length > 0) {
        this.validNodes.push(node);
      }
    }

    // 1. InstancedMesh carrosseries voitures/taxis (reflets HDRI clairs)
    const carBodyGeo = registry.trackGeometry(new THREE.BoxGeometry(1.78, 0.72, 4.1));
    carBodyGeo.translate(0, 0.62, 0);
    const carBodyMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        roughness: 0.28,
        metalness: 0.32,
        envMapIntensity: 1.25,
      })
    );
    this.carBodyInst = new THREE.InstancedMesh(carBodyGeo, carBodyMat, TRAFFIC_CAR_COUNT);
    this.carBodyInst.castShadow = true;
    this.carBodyInst.frustumCulled = false;

    // 2. InstancedMesh cabines vitrées voitures
    const carCabinGeo = registry.trackGeometry(new THREE.BoxGeometry(1.52, 0.54, 2.15));
    carCabinGeo.translate(0, 1.24, -0.2);
    const carCabinMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x162235,
        roughness: 0.12,
        metalness: 0.72,
        envMapIntensity: 1.4,
      })
    );
    this.carCabinInst = new THREE.InstancedMesh(carCabinGeo, carCabinMat, TRAFFIC_CAR_COUNT);
    this.carCabinInst.frustumCulled = false;

    // 3. InstancedMesh motos Zem IA
    const motoGeo = registry.trackGeometry(new THREE.BoxGeometry(0.68, 1.12, 1.95));
    motoGeo.translate(0, 0.74, 0);
    const motoMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        roughness: 0.34,
        metalness: 0.28,
        envMapIntensity: 1.15,
      })
    );
    this.motoInst = new THREE.InstancedMesh(motoGeo, motoMat, TRAFFIC_MOTO_COUNT);
    this.motoInst.castShadow = true;
    this.motoInst.frustumCulled = false;

    // 4. Halos phares nocturnes pour tout le trafic (1 draw call)
    const haloGeo = registry.trackGeometry(new THREE.PlaneGeometry(3.2, 3.2));
    haloGeo.rotateX(-Math.PI / 2);
    const haloMat = registry.trackMaterial(
      new THREE.MeshBasicMaterial({
        map: textures.glowHalo,
        color: 0xfff5c0,
        transparent: true,
        opacity: 0.48,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.headlightHaloInst = new THREE.InstancedMesh(haloGeo, haloMat, TOTAL_TRAFFIC_COUNT);
    this.headlightHaloInst.frustumCulled = false;
    lighting.registerNightObject(this.headlightHaloInst);

    // 5. Ombres de contact AO sous les 28 véhicules IA (1 draw call)
    const shadowGeo = registry.trackGeometry(new THREE.PlaneGeometry(1, 1));
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = registry.trackMaterial(
      new THREE.MeshBasicMaterial({
        map: textures.contactShadowTex,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      })
    );
    this.contactShadowInst = new THREE.InstancedMesh(shadowGeo, shadowMat, TOTAL_TRAFFIC_COUNT);
    this.contactShadowInst.frustumCulled = false;
    this.contactShadowInst.renderOrder = 1;

    this.group.add(
      this.carBodyInst,
      this.carCabinInst,
      this.motoInst,
      this.headlightHaloInst,
      this.contactShadowInst
    );

    // Initialisation des 28 agents sur les routes de Lomé
    this.spawnAgents();
  }

  private spawnAgents(): void {
    if (this.validNodes.length === 0) {
      return;
    }

    const tmpColor = new THREE.Color();
    for (let i = 0; i < TOTAL_TRAFFIC_COUNT; i += 1) {
      const isMoto = i >= TRAFFIC_CAR_COUNT;
      const startNode = this.validNodes[(i * 41) % this.validNodes.length];
      if (!startNode) {
        continue;
      }
      const nextId = startNode.neighbors[0] ?? startNode.id;
      const nextNode = this.nodesById.get(nextId) ?? startNode;
      const segLen = Math.max(1, Math.hypot(nextNode.x - startNode.x, nextNode.z - startNode.z));
      const baseSpeedMs = isMoto ? 8.5 + (i % 5) * 1.1 : 7.2 + (i % 6) * 0.9;

      const agent: TrafficAgent = {
        index: i,
        isMoto,
        radius: isMoto ? 0.85 : 1.55,
        fromNodeId: startNode.id,
        toNodeId: nextNode.id,
        progress: (i * 0.17) % 1,
        segmentLength: segLen,
        baseSpeedMs,
        currentSpeedMs: baseSpeedMs,
        x: startNode.x,
        z: startNode.z,
        headingRad: Math.atan2(nextNode.x - startNode.x, nextNode.z - startNode.z),
        nearMissCooldownUntil: 0,
        collisionCooldownUntil: 0,
      };
      this.agents.push(agent);

      if (!isMoto) {
        const hex = CAR_PALETTE[i % CAR_PALETTE.length] ?? 0xfacc15;
        tmpColor.setHex(hex);
        this.carBodyInst.setColorAt(i, tmpColor);
      } else {
        const motoIdx = i - TRAFFIC_CAR_COUNT;
        const hex = MOTO_PALETTE[motoIdx % MOTO_PALETTE.length] ?? 0xfacc15;
        tmpColor.setHex(hex);
        this.motoInst.setColorAt(motoIdx, tmpColor);
      }
    }

    if (this.carBodyInst.instanceColor) {
      this.carBodyInst.instanceColor.needsUpdate = true;
    }
    if (this.motoInst.instanceColor) {
      this.motoInst.instanceColor.needsUpdate = true;
    }
  }

  private pickNextNode(currentId: number, cameFromId: number): number {
    const node = this.nodesById.get(currentId);
    if (!node || node.neighbors.length === 0) {
      return cameFromId;
    }
    if (node.neighbors.length === 1) {
      return node.neighbors[0] ?? cameFromId;
    }
    const candidates = node.neighbors.filter((n) => n !== cameFromId);
    const pool = candidates.length > 0 ? candidates : node.neighbors;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    return chosen ?? cameFromId;
  }

  public update(
    dt: number,
    playerX: number,
    playerZ: number,
    _lighting: LightingPreset
  ): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    let carIdx = 0;
    let motoIdx = 0;

    for (let i = 0; i < this.agents.length; i += 1) {
      const a = this.agents[i];
      if (!a) {
        continue;
      }

      const fromNode = this.nodesById.get(a.fromNodeId);
      const toNode = this.nodesById.get(a.toNodeId);
      if (!fromNode || !toNode) {
        continue;
      }

      // Freinage léger si le joueur bloque la voie devant l'agent IA
      const dxP = playerX - a.x;
      const dzP = playerZ - a.z;
      const distP = Math.hypot(dxP, dzP);
      const fwdX = Math.sin(a.headingRad);
      const fwdZ = Math.cos(a.headingRad);
      const aheadDot = distP > 0.1 ? (dxP * fwdX + dzP * fwdZ) / distP : 0;

      const blockedByPlayer = distP < 13 && aheadDot > 0.65;
      const targetSpeed = blockedByPlayer ? 0.5 : a.baseSpeedMs;
      a.currentSpeedMs += (targetSpeed - a.currentSpeedMs) * Math.min(1, 5 * safeDt);

      // Avance le long de l'arête routière
      a.progress += (a.currentSpeedMs * safeDt) / Math.max(1, a.segmentLength);
      if (a.progress >= 1) {
        const nextId = this.pickNextNode(a.toNodeId, a.fromNodeId);
        const nextNode = this.nodesById.get(nextId);
        a.fromNodeId = a.toNodeId;
        a.toNodeId = nextId;
        a.progress -= 1;
        if (nextNode) {
          a.segmentLength = Math.max(1, Math.hypot(nextNode.x - toNode.x, nextNode.z - toNode.z));
        }
      }

      const curFrom = this.nodesById.get(a.fromNodeId);
      const curTo = this.nodesById.get(a.toNodeId);
      if (!curFrom || !curTo) {
        continue;
      }

      const segDx = curTo.x - curFrom.x;
      const segDz = curTo.z - curFrom.z;
      const segLen = Math.hypot(segDx, segDz) || 1;
      a.headingRad = Math.atan2(segDx, segDz);

      // Décalage voie de droite (circulation à droite au Togo !)
      const rightX = -segDz / segLen;
      const rightZ = segDx / segLen;
      const laneOffset = a.isMoto ? 1.5 : 2.15;

      const t = Math.max(0, Math.min(1, a.progress));
      a.x = curFrom.x + segDx * t + rightX * laneOffset;
      a.z = curFrom.z + segDz * t + rightZ * laneOffset;

      // Mise à jour matrices InstancedMesh
      this.dummy.position.set(a.x, 0, a.z);
      this.dummy.rotation.set(0, a.headingRad, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();

      if (!a.isMoto && carIdx < TRAFFIC_CAR_COUNT) {
        this.carBodyInst.setMatrixAt(carIdx, this.dummy.matrix);
        this.carCabinInst.setMatrixAt(carIdx, this.dummy.matrix);
        carIdx += 1;
      } else if (a.isMoto && motoIdx < TRAFFIC_MOTO_COUNT) {
        this.motoInst.setMatrixAt(motoIdx, this.dummy.matrix);
        motoIdx += 1;
      }

      // Ombre de contact AO ancrant le véhicule IA sur le bitume
      this.dummy.position.set(a.x, 0.08, a.z);
      this.dummy.rotation.set(0, a.headingRad, 0);
      this.dummy.scale.set(a.isMoto ? 1.35 : 2.55, 1, a.isMoto ? 2.5 : 4.95);
      this.dummy.updateMatrix();
      this.contactShadowInst.setMatrixAt(i, this.dummy.matrix);

      // Halo phares projeté juste devant le véhicule en mode nuit/sunset
      const beamDist = a.isMoto ? 2.6 : 4.2;
      this.dummy.position.set(
        a.x + Math.sin(a.headingRad) * beamDist,
        0.14,
        a.z + Math.cos(a.headingRad) * beamDist
      );
      this.dummy.rotation.set(0, a.headingRad, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.headlightHaloInst.setMatrixAt(i, this.dummy.matrix);
    }

    this.carBodyInst.instanceMatrix.needsUpdate = true;
    this.carCabinInst.instanceMatrix.needsUpdate = true;
    this.motoInst.instanceMatrix.needsUpdate = true;
    this.headlightHaloInst.instanceMatrix.needsUpdate = true;
    this.contactShadowInst.instanceMatrix.needsUpdate = true;
  }

  /**
   * Collision douce avec rebond arcade contre le trafic IA.
   */
  public resolvePlayerCollision(
    playerX: number,
    playerZ: number,
    playerRadius: number,
    nowSec: number
  ): TrafficPlayerCollision {
    for (const a of this.agents) {
      const dx = playerX - a.x;
      const dz = playerZ - a.z;
      const minDist = playerRadius + a.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq) || 0.001;
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = minDist - dist + 0.05;
        const triggerImpulse = nowSec > a.collisionCooldownUntil;
        a.collisionCooldownUntil = nowSec + 0.35;
        a.currentSpeedMs = 0;
        return {
          hit: true,
          pushX: nx * overlap,
          pushZ: nz * overlap,
          impulseX: triggerImpulse ? nx * 5.2 : 0,
          impulseZ: triggerImpulse ? nz * 5.2 : 0,
        };
      }
    }
    return { hit: false, pushX: 0, pushZ: 0, impulseX: 0, impulseZ: 0 };
  }

  /**
   * Détecte un frôlement à haute vitesse (> 38 km/h) d'un véhicule IA → +50 FCFA + combo + nitro !
   */
  public checkNearMiss(
    playerX: number,
    playerZ: number,
    playerSpeedKmh: number,
    playerRadius: number,
    nowSec: number
  ): NearMissResult {
    if (playerSpeedKmh < 38) {
      return { triggered: false, bonusFcfa: 0 };
    }
    for (const a of this.agents) {
      if (nowSec < a.nearMissCooldownUntil) {
        continue;
      }
      const dist = Math.hypot(playerX - a.x, playerZ - a.z);
      const minTouch = playerRadius + a.radius;
      const maxNear = minTouch + 2.75;
      if (dist > minTouch + 0.08 && dist <= maxNear) {
        a.nearMissCooldownUntil = nowSec + 3.2;
        return { triggered: true, bonusFcfa: 50 };
      }
    }
    return { triggered: false, bonusFcfa: 0 };
  }
}
