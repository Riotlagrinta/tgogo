import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LightingPreset, MapData, MapRoadGraphNode } from '../../shared/types';
import type { DisposableRegistry } from '../DisposableRegistry';
import type { LightingController } from '../world/LightingController';
import type { EffectiveQuality, ProceduralTextures } from '../world/ProceduralTextures';
import { loadTrafficVehicleGeometries } from '../world/VehicleFactory';

const TRAFFIC_TAXI_COUNT = 12;
const TRAFFIC_PRADO_COUNT = 6;
const TRAFFIC_MINIBUS_COUNT = 8;
const TRAFFIC_MINIBUS_ECO_COUNT = 4;
const TRAFFIC_MOTO_COUNT = 10;
const TRAFFIC_CAR_COUNT = TRAFFIC_TAXI_COUNT + TRAFFIC_PRADO_COUNT;
const TOTAL_TRAFFIC_COUNT =
  TRAFFIC_TAXI_COUNT + TRAFFIC_PRADO_COUNT + TRAFFIC_MINIBUS_COUNT + TRAFFIC_MOTO_COUNT;

const DEKON_SPAWN_X = 1060;
const DEKON_SPAWN_Z = -884;
const DEKON_SPAWN_RADIUS = 280;

type TrafficVehicleKind = 'taxi' | 'prado' | 'minibus' | 'moto';

interface TrafficAgent {
  readonly index: number;
  readonly kind: TrafficVehicleKind;
  readonly kindIndex: number;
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

// 75 % jaune taxi Lomé + 25 % blanc/gris/bleu
const TAXI_PALETTE = [
  0xfacc15,
  0xeab308,
  0xdca20a,
  0xfacc15,
  0xeab308,
  0xdca20a,
  0xfacc15,
  0xeab308,
  0xdca20a,
  0xf8fafc, // Blanc
  0x94a3b8, // Gris métallisé
  0x1d4ed8, // Bleu
];

const PRADO_PALETTE = [
  0xf8fafc, // Blanc perle VIP
  0x1e293b, // Noir obsidienne
  0x64748b, // Gris titane
  0x15803d, // Vert foncé
  0x334155, // Anthracite
  0xd97706, // Champagne/sable
];

const MINIBUS_PALETTE = [
  0xf8fafc, // Blanc pur
  0xf5f0e1, // Crème tropical
  0xfffbeb, // Blanc cassé chaud
  0xf1f5f9, // Blanc glacier
];

const MOTO_PALETTE = [0xfacc15, 0xfacc15, 0xdc2626, 0x15803d, 0xea580c, 0x1e293b];

function buildMinibusBodyGeometry(): THREE.BufferGeometry {
  // Caisse minibus loméen (Sotral / Gbaka) : 1.92 × 1.88 × 4.95 m
  const body = new THREE.BoxGeometry(1.92, 1.48, 4.95);
  body.translate(0, 1.14, 0);
  return body;
}

function buildMinibusDetailGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const pushBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    hex: number
  ): void => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    parts.push(paintUniformVertexColor(g, hex));
  };

  // Pare-brise & vitres latérales foncées
  pushBox(1.95, 0.56, 3.85, 0, 1.46, 0.15, 0x142033);
  pushBox(1.74, 0.56, 0.12, 0, 1.46, 2.46, 0x162438);
  // Bande décorative latérale verte & jaune (Togo / transport urbain)
  pushBox(1.96, 0.15, 4.96, 0, 1.0, 0, 0x15803d);
  pushBox(1.96, 0.1, 4.96, 0, 0.87, 0, 0xfacc15);
  // Pare-chocs avant/arrière & bas de caisse
  pushBox(1.94, 0.24, 0.22, 0, 0.42, 2.48, 0x1e293b);
  pushBox(1.94, 0.24, 0.22, 0, 0.42, -2.48, 0x1e293b);
  // Galerie de toit métallique + barres
  pushBox(1.66, 0.12, 3.35, 0, 1.94, -0.22, 0x475569);
  pushBox(1.52, 0.08, 3.1, 0, 2.04, -0.22, 0x64748b);
  // 4 roues sombres
  for (const sx of [-0.9, 0.9]) {
    for (const sz of [-1.52, 1.52]) {
      const wheel = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 10);
      wheel.rotateZ(Math.PI / 2);
      wheel.translate(sx, 0.36, sz);
      parts.push(paintUniformVertexColor(wheel, 0x18181b));
    }
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) {
    p.dispose();
  }
  if (!merged) {
    const fallback = new THREE.BoxGeometry(1.88, 0.56, 3.8);
    fallback.translate(0, 1.46, 0);
    return paintUniformVertexColor(fallback, 0x142033);
  }
  merged.computeBoundingSphere();
  return merged;
}

function paintUniformVertexColor(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  if (nonIndexed !== geo) {
    geo.dispose();
  }
  const pos = nonIndexed.getAttribute('position');
  const col = new THREE.Color(hex);
  const arr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 1) {
    arr[i * 3] = col.r;
    arr[i * 3 + 1] = col.g;
    arr[i * 3 + 2] = col.b;
  }
  nonIndexed.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return nonIndexed;
}

/**
 * Système de trafic urbain IA : 28 véhicules (12 taxis + 6 SUV Prado + 10 motos Zem)
 * circulant sur le vrai graphe routier OSM (`mapData.roadGraph`) en InstancedMesh
 * (6 draw calls véhicules max, enrichis progressivement par `taxi.glb`, `prado.glb` et `zem125.glb`).
 */
export class TrafficSystem {
  public readonly group = new THREE.Group();

  private readonly nodesById = new Map<number, MapRoadGraphNode>();
  private readonly validNodes: MapRoadGraphNode[] = [];
  private readonly agents: TrafficAgent[] = [];

  private readonly taxiBodyInst: THREE.InstancedMesh;
  private readonly taxiDetailInst: THREE.InstancedMesh;
  private readonly pradoBodyInst: THREE.InstancedMesh;
  private readonly pradoDetailInst: THREE.InstancedMesh;
  private readonly minibusBodyInst: THREE.InstancedMesh;
  private readonly minibusDetailInst: THREE.InstancedMesh;
  private readonly motoBodyInst: THREE.InstancedMesh;
  private readonly motoDetailInst: THREE.InstancedMesh;
  private readonly headlightHaloInst: THREE.InstancedMesh;
  private readonly contactShadowInst: THREE.InstancedMesh;

  private readonly dummy = new THREE.Object3D();
  private activeMinibusLimit = TRAFFIC_MINIBUS_COUNT;
  private disposed = false;

  constructor(
    mapData: MapData,
    textures: ProceduralTextures,
    lighting: LightingController,
    registry: DisposableRegistry
  ) {
    this.group.name = 'LomeTraffic';
    registry.trackCallback(() => {
      this.disposed = true;
    });

    for (const node of mapData.roadGraph.nodes) {
      this.nodesById.set(node.id, node);
      if (node.neighbors.length > 0) {
        this.validNodes.push(node);
      }
    }

    const bodyMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        roughness: 0.28,
        metalness: 0.34,
        envMapIntensity: 1.25,
      })
    );
    const detailMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.38,
        metalness: 0.42,
        envMapIntensity: 1.2,
      })
    );

    // 1. Taxis / berlines (12 instances — 2 DC : carrosserie + détails)
    const taxiBodyGeo = registry.trackGeometry(new THREE.BoxGeometry(1.76, 0.7, 4.05));
    taxiBodyGeo.translate(0, 0.62, 0);
    this.taxiBodyInst = new THREE.InstancedMesh(taxiBodyGeo, bodyMat, TRAFFIC_TAXI_COUNT);
    this.taxiBodyInst.castShadow = true;
    this.taxiBodyInst.frustumCulled = false;

    const taxiDetailGeo = registry.trackGeometry(
      paintUniformVertexColor(new THREE.BoxGeometry(1.5, 0.52, 2.1), 0x162235)
    );
    taxiDetailGeo.translate(0, 1.22, -0.2);
    this.taxiDetailInst = new THREE.InstancedMesh(taxiDetailGeo, detailMat, TRAFFIC_TAXI_COUNT);
    this.taxiDetailInst.frustumCulled = false;

    // 2. Prado / 4x4 VIP (6 instances — 2 DC : carrosserie + détails)
    const pradoBodyGeo = registry.trackGeometry(new THREE.BoxGeometry(1.94, 0.84, 4.55));
    pradoBodyGeo.translate(0, 0.78, 0);
    this.pradoBodyInst = new THREE.InstancedMesh(pradoBodyGeo, bodyMat, TRAFFIC_PRADO_COUNT);
    this.pradoBodyInst.castShadow = true;
    this.pradoBodyInst.frustumCulled = false;

    const pradoDetailGeo = registry.trackGeometry(
      paintUniformVertexColor(new THREE.BoxGeometry(1.7, 0.64, 2.75), 0x162235)
    );
    pradoDetailGeo.translate(0, 1.5, -0.32);
    this.pradoDetailInst = new THREE.InstancedMesh(pradoDetailGeo, detailMat, TRAFFIC_PRADO_COUNT);
    this.pradoDetailInst.frustumCulled = false;

    // 3. Minibus blancs/crème loméens (8 desktop / 4 eco — 2 DC : carrosserie + galerie/vitres/bandes)
    const minibusBodyGeo = registry.trackGeometry(buildMinibusBodyGeometry());
    this.minibusBodyInst = new THREE.InstancedMesh(
      minibusBodyGeo,
      bodyMat,
      TRAFFIC_MINIBUS_COUNT
    );
    this.minibusBodyInst.castShadow = true;
    this.minibusBodyInst.frustumCulled = false;

    const minibusDetailGeo = registry.trackGeometry(buildMinibusDetailGeometry());
    this.minibusDetailInst = new THREE.InstancedMesh(
      minibusDetailGeo,
      detailMat,
      TRAFFIC_MINIBUS_COUNT
    );
    this.minibusDetailInst.frustumCulled = false;

    // 4. Motos Zem IA (10 instances — 2 DC : carrosserie + détails)
    const motoBodyGeo = registry.trackGeometry(new THREE.BoxGeometry(0.58, 0.72, 1.85));
    motoBodyGeo.translate(0, 0.72, 0);
    this.motoBodyInst = new THREE.InstancedMesh(motoBodyGeo, bodyMat, TRAFFIC_MOTO_COUNT);
    this.motoBodyInst.castShadow = true;
    this.motoBodyInst.frustumCulled = false;

    const motoDetailGeo = registry.trackGeometry(
      paintUniformVertexColor(new THREE.BoxGeometry(0.42, 0.42, 1.75), 0x1e2430)
    );
    motoDetailGeo.translate(0, 0.32, 0);
    this.motoDetailInst = new THREE.InstancedMesh(motoDetailGeo, detailMat, TRAFFIC_MOTO_COUNT);
    this.motoDetailInst.frustumCulled = false;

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
      this.taxiBodyInst,
      this.taxiDetailInst,
      this.pradoBodyInst,
      this.pradoDetailInst,
      this.minibusBodyInst,
      this.minibusDetailInst,
      this.motoBodyInst,
      this.motoDetailInst,
      this.headlightHaloInst,
      this.contactShadowInst
    );

    // Initialisation immédiate des 36 agents sur les routes de Lomé (dont >= 8 autour de Dékon)
    this.spawnAgents();

    // Enrichissement progressif non-bloquant avec les vrais modèles GLB Blender (semelles y = 0, +Z avant)
    this.upgradeModelPair('/models/taxi.glb', this.taxiBodyInst, this.taxiDetailInst, registry);
    this.upgradeModelPair('/models/prado.glb', this.pradoBodyInst, this.pradoDetailInst, registry);
    this.upgradeModelPair('/models/zem125.glb', this.motoBodyInst, this.motoDetailInst, registry);
  }

  public setQuality(quality: EffectiveQuality): void {
    this.activeMinibusLimit =
      quality === 'eco' ? TRAFFIC_MINIBUS_ECO_COUNT : TRAFFIC_MINIBUS_COUNT;
    this.minibusBodyInst.count = this.activeMinibusLimit;
    this.minibusDetailInst.count = this.activeMinibusLimit;
  }

  private upgradeModelPair(
    url: string,
    bodyInst: THREE.InstancedMesh,
    detailInst: THREE.InstancedMesh,
    registry: DisposableRegistry
  ): void {
    void loadTrafficVehicleGeometries(url).then((geos) => {
      if (!geos || this.disposed) {
        return;
      }
      if (geos.bodyGeo) {
        const nextBody = registry.trackGeometry(geos.bodyGeo.clone());
        bodyInst.geometry = nextBody;
      }
      if (geos.detailGeo) {
        const nextDetail = registry.trackGeometry(geos.detailGeo.clone());
        detailInst.geometry = nextDetail;
      }
    });
  }

  private spawnAgents(): void {
    if (this.validNodes.length === 0) {
      return;
    }

    const dekonNodes = this.validNodes.filter(
      (n) => Math.hypot(n.x - DEKON_SPAWN_X, n.z - DEKON_SPAWN_Z) < DEKON_SPAWN_RADIUS
    );

    const tmpColor = new THREE.Color();
    let dekonCursor = 0;

    for (let i = 0; i < TOTAL_TRAFFIC_COUNT; i += 1) {
      let kind: TrafficVehicleKind;
      let kindIndex: number;
      if (i < TRAFFIC_TAXI_COUNT) {
        kind = 'taxi';
        kindIndex = i;
      } else if (i < TRAFFIC_CAR_COUNT) {
        kind = 'prado';
        kindIndex = i - TRAFFIC_TAXI_COUNT;
      } else if (i < TRAFFIC_CAR_COUNT + TRAFFIC_MINIBUS_COUNT) {
        kind = 'minibus';
        kindIndex = i - TRAFFIC_CAR_COUNT;
      } else {
        kind = 'moto';
        kindIndex = i - (TRAFFIC_CAR_COUNT + TRAFFIC_MINIBUS_COUNT);
      }

      const isMoto = kind === 'moto';
      // Garantit au moins 10 véhicules (4 taxis jaunes + 3 minibus blancs + 3 Zems) autour de Dékon
      const forceDekon =
        dekonNodes.length > 0 &&
        ((kind === 'taxi' && kindIndex < 4) ||
          (kind === 'minibus' && kindIndex < 3) ||
          (kind === 'moto' && kindIndex < 3));

      const startNode = forceDekon
        ? dekonNodes[(dekonCursor++ * 7) % dekonNodes.length]
        : this.validNodes[(i * 41) % this.validNodes.length];
      if (!startNode) {
        continue;
      }
      const nextId = startNode.neighbors[0] ?? startNode.id;
      const nextNode = this.nodesById.get(nextId) ?? startNode;
      const segLen = Math.max(1, Math.hypot(nextNode.x - startNode.x, nextNode.z - startNode.z));
      const baseSpeedMs = isMoto
        ? 8.5 + (i % 5) * 1.1
        : kind === 'minibus'
          ? 6.4 + (i % 4) * 0.75
          : 7.2 + (i % 6) * 0.9;

      const agent: TrafficAgent = {
        index: i,
        kind,
        kindIndex,
        isMoto,
        radius: isMoto ? 0.85 : kind === 'minibus' ? 1.8 : kind === 'prado' ? 1.65 : 1.5,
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

      if (kind === 'taxi') {
        // Les 4 taxis spawnés à Dékon sont garantis jaune taxi Lomé
        const hex =
          kindIndex < 4
            ? (TAXI_PALETTE[kindIndex % 3] ?? 0xfacc15)
            : (TAXI_PALETTE[kindIndex % TAXI_PALETTE.length] ?? 0xfacc15);
        tmpColor.setHex(hex);
        this.taxiBodyInst.setColorAt(kindIndex, tmpColor);
      } else if (kind === 'prado') {
        const hex = PRADO_PALETTE[kindIndex % PRADO_PALETTE.length] ?? 0xf8fafc;
        tmpColor.setHex(hex);
        this.pradoBodyInst.setColorAt(kindIndex, tmpColor);
      } else if (kind === 'minibus') {
        const hex = MINIBUS_PALETTE[kindIndex % MINIBUS_PALETTE.length] ?? 0xf8fafc;
        tmpColor.setHex(hex);
        this.minibusBodyInst.setColorAt(kindIndex, tmpColor);
      } else {
        const hex = MOTO_PALETTE[kindIndex % MOTO_PALETTE.length] ?? 0xfacc15;
        tmpColor.setHex(hex);
        this.motoBodyInst.setColorAt(kindIndex, tmpColor);
      }
    }

    if (this.taxiBodyInst.instanceColor) {
      this.taxiBodyInst.instanceColor.needsUpdate = true;
    }
    if (this.pradoBodyInst.instanceColor) {
      this.pradoBodyInst.instanceColor.needsUpdate = true;
    }
    if (this.minibusBodyInst.instanceColor) {
      this.minibusBodyInst.instanceColor.needsUpdate = true;
    }
    if (this.motoBodyInst.instanceColor) {
      this.motoBodyInst.instanceColor.needsUpdate = true;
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
    let taxiIdx = 0;
    let pradoIdx = 0;
    let minibusIdx = 0;
    let motoIdx = 0;

    for (let i = 0; i < this.agents.length; i += 1) {
      const a = this.agents[i];
      if (!a) {
        continue;
      }

      if (a.kind === 'minibus' && a.kindIndex >= this.activeMinibusLimit) {
        this.dummy.position.set(0, -100, 0);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(0.0001);
        this.dummy.updateMatrix();
        this.contactShadowInst.setMatrixAt(i, this.dummy.matrix);
        this.headlightHaloInst.setMatrixAt(i, this.dummy.matrix);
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

      if (a.kind === 'taxi' && taxiIdx < TRAFFIC_TAXI_COUNT) {
        this.taxiBodyInst.setMatrixAt(taxiIdx, this.dummy.matrix);
        this.taxiDetailInst.setMatrixAt(taxiIdx, this.dummy.matrix);
        taxiIdx += 1;
      } else if (a.kind === 'prado' && pradoIdx < TRAFFIC_PRADO_COUNT) {
        this.pradoBodyInst.setMatrixAt(pradoIdx, this.dummy.matrix);
        this.pradoDetailInst.setMatrixAt(pradoIdx, this.dummy.matrix);
        pradoIdx += 1;
      } else if (a.kind === 'minibus' && minibusIdx < this.activeMinibusLimit) {
        this.minibusBodyInst.setMatrixAt(minibusIdx, this.dummy.matrix);
        this.minibusDetailInst.setMatrixAt(minibusIdx, this.dummy.matrix);
        minibusIdx += 1;
      } else if (a.kind === 'moto' && motoIdx < TRAFFIC_MOTO_COUNT) {
        this.motoBodyInst.setMatrixAt(motoIdx, this.dummy.matrix);
        this.motoDetailInst.setMatrixAt(motoIdx, this.dummy.matrix);
        motoIdx += 1;
      }

      // Ombre de contact AO ancrant le véhicule IA sur le bitume
      this.dummy.position.set(a.x, 0.08, a.z);
      this.dummy.rotation.set(0, a.headingRad, 0);
      this.dummy.scale.set(
        a.isMoto ? 1.35 : a.kind === 'minibus' ? 2.68 : a.kind === 'prado' ? 2.75 : 2.48,
        1,
        a.isMoto ? 2.45 : a.kind === 'minibus' ? 5.75 : a.kind === 'prado' ? 5.3 : 4.85
      );
      this.dummy.updateMatrix();
      this.contactShadowInst.setMatrixAt(i, this.dummy.matrix);

      // Halo phares projeté juste devant le véhicule en mode nuit/sunset
      const beamDist = a.isMoto ? 2.6 : a.kind === 'minibus' ? 4.8 : 4.2;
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

    this.taxiBodyInst.instanceMatrix.needsUpdate = true;
    this.taxiDetailInst.instanceMatrix.needsUpdate = true;
    this.pradoBodyInst.instanceMatrix.needsUpdate = true;
    this.pradoDetailInst.instanceMatrix.needsUpdate = true;
    this.minibusBodyInst.instanceMatrix.needsUpdate = true;
    this.minibusDetailInst.instanceMatrix.needsUpdate = true;
    this.motoBodyInst.instanceMatrix.needsUpdate = true;
    this.motoDetailInst.instanceMatrix.needsUpdate = true;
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
      if (a.kind === 'minibus' && a.kindIndex >= this.activeMinibusLimit) {
        continue;
      }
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
      if (a.kind === 'minibus' && a.kindIndex >= this.activeMinibusLimit) {
        continue;
      }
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
