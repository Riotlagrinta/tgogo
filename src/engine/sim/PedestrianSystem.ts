import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MapData } from '../../shared/types';
import type { DisposableRegistry } from '../DisposableRegistry';
import { sampleCoastlineZ } from '../world/CityBuilder';
import type { EffectiveQuality } from '../world/ProceduralTextures';

const MAX_PEDESTRIANS = 24;
const ECO_PEDESTRIANS = 12;
const RESPAWN_RADIUS_SQ = 120 * 120;
const MIN_SPAWN_DIST_SQ = 18 * 18;
const MAX_SPAWN_DIST_SQ = 105 * 105;

interface SidewalkSegment {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly midX: number;
  readonly midZ: number;
  readonly length: number;
  readonly dirX: number;
  readonly dirZ: number;
}

interface PedestrianAgent {
  segIdx: number;
  t: number;
  direction: 1 | -1;
  speedMs: number;
  walkPhase: number;
  scale: number;
  x: number;
  z: number;
  headingRad: number;
}

const WAX_OUTFIT_PALETTE = [
  0xfacc15, // Jaune Togo
  0x15803d, // Vert émeraude
  0xdc2626, // Rouge wax
  0x1d4ed8, // Bleu indigo
  0xea580c, // Orange soleil
  0x0f766e, // Turquoise golfe
  0xf8fafc, // Boubou blanc
  0x9333ea, // Violet fête
  0xd97706, // Ocre doré
  0xbe123c, // Carmin
];

function paintGeometry(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const nonIdx = geo.index ? geo.toNonIndexed() : geo;
  if (nonIdx !== geo) {
    geo.dispose();
  }
  const pos = nonIdx.getAttribute('position');
  const col = new THREE.Color(hex);
  const arr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 1) {
    arr[i * 3] = col.r;
    arr[i * 3 + 1] = col.g;
    arr[i * 3 + 2] = col.b;
  }
  nonIdx.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return nonIdx;
}

/**
 * Système de piétons loméens animés le long des trottoirs/bords de routes autour du joueur :
 * - 12 piétons en mode `eco`, 24 en `auto`/`high`
 * - Recyclage automatique autour du joueur si distance > 120 m (évite océan & centre des voies)
 * - Rendu ultra-léger en EXACTEMENT 4 `InstancedMesh` (tête/coiffure, buste/pagne, jambe G, jambe D)
 * - Zéro allocation objet par frame !
 */
export class PedestrianSystem {
  public readonly group = new THREE.Group();

  private readonly segments: SidewalkSegment[] = [];
  private readonly agents: PedestrianAgent[] = [];

  private readonly headInst: THREE.InstancedMesh;
  private readonly torsoInst: THREE.InstancedMesh;
  private readonly leftLegInst: THREE.InstancedMesh;
  private readonly rightLegInst: THREE.InstancedMesh;

  // Objets temporaires réutilisés à chaque frame (0 GC)
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpMatrix = new THREE.Matrix4();

  private activeCount = MAX_PEDESTRIANS;
  private scanCursor = 0;

  constructor(mapData: MapData, registry: DisposableRegistry) {
    this.group.name = 'LomePedestrians';
    this.extractSidewalkSegments(mapData);

    // 1. Géométrie tête + coiffure fusionnée (vertexColors peau/cheveux)
    const skull = paintGeometry(new THREE.SphereGeometry(0.155, 8, 6), 0x5c3721);
    const hair = paintGeometry(
      new THREE.SphereGeometry(0.165, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.56),
      0x141418
    );
    hair.translate(0, 0.025, -0.01);
    const headGeo = mergeGeometries([skull, hair], false) ?? skull;
    if (headGeo !== skull) {
      skull.dispose();
    }
    hair.dispose();
    registry.trackGeometry(headGeo);

    const headMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.78,
        metalness: 0.02,
      })
    );
    this.headInst = new THREE.InstancedMesh(headGeo, headMat, MAX_PEDESTRIANS);
    this.headInst.frustumCulled = false;

    // 2. Géométrie buste / pagne coloré via instanceColor
    const torsoCore = new THREE.BoxGeometry(0.42, 0.56, 0.25).toNonIndexed();
    torsoCore.translate(0, 0, 0);
    const shoulderL = new THREE.BoxGeometry(0.11, 0.42, 0.12).toNonIndexed();
    shoulderL.translate(-0.26, -0.04, 0);
    const shoulderR = new THREE.BoxGeometry(0.11, 0.42, 0.12).toNonIndexed();
    shoulderR.translate(0.26, -0.04, 0);
    const torsoGeo = mergeGeometries([torsoCore, shoulderL, shoulderR], false) ?? torsoCore;
    if (torsoGeo !== torsoCore) {
      torsoCore.dispose();
    }
    shoulderL.dispose();
    shoulderR.dispose();
    registry.trackGeometry(torsoGeo);

    const torsoMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        roughness: 0.72,
        metalness: 0.04,
      })
    );
    this.torsoInst = new THREE.InstancedMesh(torsoGeo, torsoMat, MAX_PEDESTRIANS);
    this.torsoInst.castShadow = true;
    this.torsoInst.frustumCulled = false;

    // 3 & 4. Jambes gauche et droite (pivotées à la hanche y = 0 local -> descend de 0.72 m)
    const legGeo = registry.trackGeometry(new THREE.BoxGeometry(0.14, 0.72, 0.16));
    legGeo.translate(0, -0.36, 0);
    const legMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.86,
        metalness: 0.02,
      })
    );
    this.leftLegInst = new THREE.InstancedMesh(legGeo, legMat, MAX_PEDESTRIANS);
    this.leftLegInst.frustumCulled = false;
    this.rightLegInst = new THREE.InstancedMesh(legGeo, legMat, MAX_PEDESTRIANS);
    this.rightLegInst.frustumCulled = false;

    const tmpColor = new THREE.Color();
    for (let i = 0; i < MAX_PEDESTRIANS; i += 1) {
      const hex = WAX_OUTFIT_PALETTE[i % WAX_OUTFIT_PALETTE.length] ?? 0xfacc15;
      tmpColor.setHex(hex);
      this.torsoInst.setColorAt(i, tmpColor);

      const segIdx = this.segments.length > 0 ? (i * 19) % this.segments.length : -1;
      const seg = segIdx >= 0 ? this.segments[segIdx] : undefined;
      const t = (i * 0.17) % 1;
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;

      this.agents.push({
        segIdx,
        t,
        direction: dir,
        speedMs: 1.25 + (i % 5) * 0.11,
        walkPhase: i * 1.37,
        scale: 0.92 + (i % 4) * 0.05,
        x: seg ? seg.ax + (seg.bx - seg.ax) * t : 0,
        z: seg ? seg.az + (seg.bz - seg.az) * t : 0,
        headingRad: seg ? Math.atan2(seg.dirX * dir, seg.dirZ * dir) : 0,
      });
    }
    if (this.torsoInst.instanceColor) {
      this.torsoInst.instanceColor.needsUpdate = true;
    }

    this.group.add(this.headInst, this.torsoInst, this.leftLegInst, this.rightLegInst);
    this.setQuality('high');
  }

  private extractSidewalkSegments(mapData: MapData): void {
    const isNearMonument = (x: number, z: number): boolean => {
      for (const mon of mapData.monuments) {
        const dx = x - mon.position[0];
        const dz = z - mon.position[1];
        if (dx * dx + dz * dz < mon.exclusionRadius * mon.exclusionRadius * 0.3) {
          return true;
        }
      }
      return false;
    };

    for (const road of mapData.roads) {
      if (road.kind !== 'primary' && road.kind !== 'secondary' && road.kind !== 'tertiary') {
        continue;
      }
      const sidewalkOffset = road.width * 0.5 + 1.45;
      for (let i = 0; i < road.points.length - 1; i += 1) {
        const a = road.points[i];
        const b = road.points[i + 1];
        if (!a || !b) {
          continue;
        }
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 8) {
          continue;
        }
        const dirX = dx / len;
        const dirZ = dz / len;
        const nx = -dirZ;
        const nz = dirX;

        for (const side of [-1, 1] as const) {
          const ax = a[0] + nx * sidewalkOffset * side;
          const az = a[1] + nz * sidewalkOffset * side;
          const bx = b[0] + nx * sidewalkOffset * side;
          const bz = b[1] + nz * sidewalkOffset * side;
          const midX = (ax + bx) * 0.5;
          const midZ = (az + bz) * 0.5;

          const coastZ = sampleCoastlineZ(midX, mapData.coastline);
          if (midZ >= coastZ - 22 || isNearMonument(midX, midZ)) {
            continue;
          }

          this.segments.push({
            ax,
            az,
            bx,
            bz,
            midX,
            midZ,
            length: len,
            dirX,
            dirZ,
          });
        }
      }
    }
  }

  public setQuality(quality: EffectiveQuality): void {
    this.activeCount = quality === 'eco' ? ECO_PEDESTRIANS : MAX_PEDESTRIANS;
    this.headInst.count = this.activeCount;
    this.torsoInst.count = this.activeCount;
    this.leftLegInst.count = this.activeCount;
    this.rightLegInst.count = this.activeCount;
  }

  private findNearbySegmentIndex(playerX: number, playerZ: number): number {
    const total = this.segments.length;
    if (total === 0) {
      return -1;
    }

    // Parcours circulaire rapide (jusqu'à 96 segments) pour trouver un trottoir proche
    const maxProbes = Math.min(total, 96);
    let fallbackIdx = -1;
    let fallbackDistSq = Infinity;

    for (let step = 0; step < maxProbes; step += 1) {
      const idx = (this.scanCursor + step) % total;
      const seg = this.segments[idx];
      if (!seg) {
        continue;
      }
      const dx = seg.midX - playerX;
      const dz = seg.midZ - playerZ;
      const dSq = dx * dx + dz * dz;
      if (dSq >= MIN_SPAWN_DIST_SQ && dSq <= MAX_SPAWN_DIST_SQ) {
        this.scanCursor = (idx + 7) % total;
        return idx;
      }
      if (dSq < fallbackDistSq) {
        fallbackDistSq = dSq;
        fallbackIdx = idx;
      }
    }

    this.scanCursor = (this.scanCursor + maxProbes) % total;
    return fallbackIdx;
  }

  public update(dt: number, playerX: number, playerZ: number): void {
    if (this.segments.length === 0) {
      return;
    }
    const safeDt = Math.min(0.05, Math.max(0.001, dt));

    for (let i = 0; i < this.activeCount; i += 1) {
      const a = this.agents[i];
      if (!a) {
        continue;
      }

      // Téléportation silencieuse autour du joueur si le piéton sort du rayon de 120 m
      const distSq = (a.x - playerX) * (a.x - playerX) + (a.z - playerZ) * (a.z - playerZ);
      if (a.segIdx < 0 || distSq > RESPAWN_RADIUS_SQ) {
        const nextIdx = this.findNearbySegmentIndex(playerX, playerZ);
        if (nextIdx >= 0) {
          a.segIdx = nextIdx;
          a.t = (i * 0.23 + this.scanCursor * 0.07) % 1;
          a.direction = i % 2 === 0 ? 1 : -1;
        }
      }

      const seg = this.segments[a.segIdx];
      if (!seg) {
        continue;
      }

      a.t += (a.speedMs * safeDt * a.direction) / Math.max(1, seg.length);
      if (a.t > 1) {
        a.t = 1;
        a.direction = -1;
      } else if (a.t < 0) {
        a.t = 0;
        a.direction = 1;
      }

      a.x = seg.ax + (seg.bx - seg.ax) * a.t;
      a.z = seg.az + (seg.bz - seg.az) * a.t;
      a.headingRad = Math.atan2(seg.dirX * a.direction, seg.dirZ * a.direction);
      a.walkPhase += safeDt * a.speedMs * 4.6;

      const s = a.scale;
      const bob = Math.abs(Math.sin(a.walkPhase)) * 0.035 * s;
      const legSwing = Math.sin(a.walkPhase) * 0.56;
      const rightX = Math.cos(a.headingRad);
      const rightZ = -Math.sin(a.headingRad);

      // 1. Tête
      this.tmpPos.set(a.x, 1.52 * s + bob, a.z);
      this.tmpEuler.set(0, a.headingRad, 0);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpScale.setScalar(s);
      this.tmpMatrix.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.headInst.setMatrixAt(i, this.tmpMatrix);

      // 2. Buste / pagne (légère contre-rotation marche)
      this.tmpPos.set(a.x, 1.06 * s + bob, a.z);
      this.tmpEuler.set(0.04, a.headingRad + Math.sin(a.walkPhase) * 0.08, 0);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpMatrix.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.torsoInst.setMatrixAt(i, this.tmpMatrix);

      // 3. Jambe gauche (pivot à la hanche)
      const hipY = 0.74 * s + bob * 0.4;
      const hipOffset = 0.11 * s;
      this.tmpPos.set(a.x - rightX * hipOffset, hipY, a.z - rightZ * hipOffset);
      this.tmpEuler.set(legSwing, a.headingRad, 0);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpMatrix.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.leftLegInst.setMatrixAt(i, this.tmpMatrix);

      // 4. Jambe droite (pivot à la hanche)
      this.tmpPos.set(a.x + rightX * hipOffset, hipY, a.z + rightZ * hipOffset);
      this.tmpEuler.set(-legSwing, a.headingRad, 0);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpMatrix.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.rightLegInst.setMatrixAt(i, this.tmpMatrix);
    }

    this.headInst.instanceMatrix.needsUpdate = true;
    this.torsoInst.instanceMatrix.needsUpdate = true;
    this.leftLegInst.instanceMatrix.needsUpdate = true;
    this.rightLegInst.instanceMatrix.needsUpdate = true;
  }
}
