import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { worldToTileCoords } from '../../shared/geo';
import { BuildingTileFileSchema } from '../../shared/schemas';
import type {
  BuildingTileFile,
  CompactOvertureBuilding,
  MapBounds,
  MapTileMeta,
  MapTilesManifest,
  Vec2Tuple,
} from '../../shared/types';
import type { DisposableRegistry } from '../DisposableRegistry';
import type { SpatialGrid } from '../sim/SpatialGrid';
import type { LightingController } from './LightingController';
import type { EffectiveQuality, ProceduralTextures } from './ProceduralTextures';

const MAX_CONCURRENT_FETCHES = 4;
const ERROR_BACKOFF_MS = 15_000;
const GROUND_AO = 0.7;
const COMPOUND_WALL_OFFSET = 1.2;
const COMPOUND_WALL_HEIGHT = 1.65;
const PARAPET_HEIGHT = 0.42;
const ROOFTOP_MAX_DESKTOP = 640;
const ROOFTOP_MAX_ECO = 220;

const WALL_NEUTRAL_TINT = new THREE.Color(0xfaf6f0);
const ROOF_NEUTRAL_TINT = new THREE.Color(0xf5f5f5);

export interface TileExclusionZone {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

interface RooftopPropPlacement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly scale: number;
}

function paintPropGeometry(geo: THREE.BufferGeometry, colorHex: number): THREE.BufferGeometry {
  const nonIdx = geo.index ? geo.toNonIndexed() : geo;
  if (nonIdx !== geo) {
    geo.dispose();
  }
  const pos = nonIdx.getAttribute('position');
  const col = new THREE.Color(colorHex);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 1) {
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  nonIdx.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return nonIdx;
}

function buildPolytankGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Socle béton gris posé sur la dalle du toit
  const plinth = new THREE.BoxGeometry(1.42, 0.24, 1.42);
  plinth.translate(0, 0.12, 0);
  parts.push(paintPropGeometry(plinth, 0x7b838d));

  // Corps cylindrique bleu Polytank (#1d6fb8)
  const tank = new THREE.CylinderGeometry(0.62, 0.64, 1.42, 10);
  tank.translate(0, 0.95, 0);
  parts.push(paintPropGeometry(tank, 0x1d6fb8));

  // Anneaux de rigidification bleu légèrement plus profond
  const ribLow = new THREE.CylinderGeometry(0.66, 0.66, 0.1, 10);
  ribLow.translate(0, 0.68, 0);
  parts.push(paintPropGeometry(ribLow, 0x175a96));

  const ribHigh = new THREE.CylinderGeometry(0.66, 0.66, 0.1, 10);
  ribHigh.translate(0, 1.24, 0);
  parts.push(paintPropGeometry(ribHigh, 0x175a96));

  // Dôme supérieur & couvercle noir
  const shoulder = new THREE.CylinderGeometry(0.32, 0.62, 0.18, 10);
  shoulder.translate(0, 1.75, 0);
  parts.push(paintPropGeometry(shoulder, 0x1d6fb8));

  const lid = new THREE.CylinderGeometry(0.28, 0.28, 0.1, 8);
  lid.translate(0, 1.88, 0);
  parts.push(paintPropGeometry(lid, 0x18181b));

  const merged = mergeGeometries(parts, false);
  for (const p of parts) {
    p.dispose();
  }
  if (!merged) {
    return paintPropGeometry(new THREE.CylinderGeometry(0.62, 0.64, 1.6, 8), 0x1d6fb8);
  }
  merged.computeBoundingSphere();
  return merged;
}

function buildRooftopHvacGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Caisson unité extérieure de climatisation
  const box = new THREE.BoxGeometry(1.15, 0.78, 0.68);
  box.translate(-0.28, 0.39, 0);
  parts.push(paintPropGeometry(box, 0xcbd5e1));

  // Grille ventilateur sombre en façade
  const grille = new THREE.BoxGeometry(0.56, 0.56, 0.06);
  grille.translate(-0.42, 0.41, 0.35);
  parts.push(paintPropGeometry(grille, 0x334155));

  // Mât métallique de parabole TV (Canal+ / satellite Lomé)
  const mast = new THREE.CylinderGeometry(0.04, 0.05, 1.05, 6);
  mast.translate(0.58, 0.52, -0.05);
  parts.push(paintPropGeometry(mast, 0x64748b));

  // Mini-parabole inclinée orientée sud-ouest
  const dish = new THREE.CylinderGeometry(0.46, 0.1, 0.16, 10);
  dish.rotateX(0.92);
  dish.translate(0.58, 1.08, 0.06);
  parts.push(paintPropGeometry(dish, 0xe2e8f0));

  const merged = mergeGeometries(parts, false);
  for (const p of parts) {
    p.dispose();
  }
  if (!merged) {
    return paintPropGeometry(new THREE.BoxGeometry(1.1, 0.75, 0.7), 0xcbd5e1);
  }
  merged.computeBoundingSphere();
  return merged;
}

const SUN_SHADE_DIR_X = 0.48;
const SUN_SHADE_DIR_Y = 0.74;
const SUN_SHADE_DIR_Z = -0.47;

interface GeometryAccumulator {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
}

function createAccumulator(): GeometryAccumulator {
  return { positions: [], normals: [], uvs: [], colors: [] };
}

function pushVertex(
  acc: GeometryAccumulator,
  x: number,
  y: number,
  z: number,
  nx: number,
  ny: number,
  nz: number,
  u: number,
  v: number,
  r: number,
  g: number,
  b: number
): void {
  acc.positions.push(x, y, z);
  acc.normals.push(nx, ny, nz);
  acc.uvs.push(u, v);
  acc.colors.push(r, g, b);
}

function buildBufferGeometry(acc: GeometryAccumulator): THREE.BufferGeometry | null {
  if (acc.positions.length === 0) {
    return null;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function extractCleanPolygon(fp: readonly number[]): Vec2Tuple[] {
  const pts: Vec2Tuple[] = [];
  const pairCount = Math.floor(fp.length / 2);
  for (let i = 0; i < pairCount * 2; i += 2) {
    const x = fp[i];
    const z = fp[i + 1];
    if (x === undefined || z === undefined) {
      continue;
    }
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(x - prev[0], z - prev[1]) > 0.2) {
      pts.push([x, z]);
    }
  }
  if (pts.length >= 3) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first && last && Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.2) {
      pts.pop();
    }
  }
  return pts;
}

function signedAreaXZ(pts: readonly Vec2Tuple[]): number {
  let area2 = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (!a || !b) {
      continue;
    }
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  return area2 * 0.5;
}

function pointInPolygonXZ(px: number, pz: number, poly: readonly Vec2Tuple[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const pi = poly[i];
    const pj = poly[j];
    if (!pi || !pj) {
      continue;
    }
    const intersect =
      pi[1] > pz !== pj[1] > pz &&
      px < ((pj[0] - pi[0]) * (pz - pi[1])) / (pj[1] - pi[1] + 1e-12) + pi[0];
    if (intersect) {
      inside = !inside;
    }
  }
  return inside;
}

interface OrientedBBox {
  readonly cx: number;
  readonly cz: number;
  readonly longX: number;
  readonly longZ: number;
  readonly shortX: number;
  readonly shortZ: number;
  readonly halfL: number;
  readonly halfW: number;
  readonly area: number;
}

/**
 * Calcule la boîte englobante orientée (OBB) d'aire minimale d'une empreinte de bâtiment.
 */
function computeMinAreaOBB(pts: readonly Vec2Tuple[]): OrientedBBox | null {
  if (pts.length < 3) {
    return null;
  }
  let bestArea = Infinity;
  let bestUx = 1;
  let bestUz = 0;
  let bestMinU = 0;
  let bestMaxU = 0;
  let bestMinV = 0;
  let bestMaxV = 0;

  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (!a || !b) {
      continue;
    }
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.25) {
      continue;
    }
    const ux = dx / len;
    const uz = dz / len;
    const vx = -uz;
    const vz = ux;

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;

    for (const p of pts) {
      const pu = p[0] * ux + p[1] * uz;
      const pv = p[0] * vx + p[1] * vz;
      if (pu < minU) minU = pu;
      if (pu > maxU) maxU = pu;
      if (pv < minV) minV = pv;
      if (pv > maxV) maxV = pv;
    }

    const spanU = maxU - minU;
    const spanV = maxV - minV;
    const area = spanU * spanV;
    if (area < bestArea) {
      bestArea = area;
      bestUx = ux;
      bestUz = uz;
      bestMinU = minU;
      bestMaxU = maxU;
      bestMinV = minV;
      bestMaxV = maxV;
    }
  }

  if (!Number.isFinite(bestArea) || bestArea <= 0.1) {
    return null;
  }

  const bestVx = -bestUz;
  const bestVz = bestUx;
  const spanU = bestMaxU - bestMinU;
  const spanV = bestMaxV - bestMinV;
  const midU = (bestMinU + bestMaxU) * 0.5;
  const midV = (bestMinV + bestMaxV) * 0.5;
  const cx = bestUx * midU + bestVx * midV;
  const cz = bestUz * midU + bestVz * midV;

  if (spanU >= spanV) {
    return {
      cx,
      cz,
      longX: bestUx,
      longZ: bestUz,
      shortX: bestVx,
      shortZ: bestVz,
      halfL: spanU * 0.5,
      halfW: spanV * 0.5,
      area: bestArea,
    };
  }

  return {
    cx,
    cz,
    longX: bestVx,
    longZ: bestVz,
    shortX: -bestUx,
    shortZ: -bestUz,
    halfL: spanV * 0.5,
    halfW: spanU * 0.5,
    area: bestArea,
  };
}

/**
 * Ajoute un triangle de toit en garantissant une normale orientée vers le haut (`ny > 0`)
 * et en appliquant une légère nuance solaire sur la couleur de toit `rc`.
 */
function pushUpwardRoofTriangle(
  acc: GeometryAccumulator,
  x0: number,
  y0: number,
  z0: number,
  u0: number,
  v0: number,
  x1: number,
  y1: number,
  z1: number,
  u1: number,
  v1: number,
  x2: number,
  y2: number,
  z2: number,
  u2: number,
  v2: number,
  col: THREE.Color
): void {
  const e1x = x1 - x0;
  const e1y = y1 - y0;
  const e1z = z1 - z0;
  const e2x = x2 - x0;
  const e2y = y2 - y0;
  const e2z = z2 - z0;

  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;

  let swap = false;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
    swap = true;
  }

  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-6) {
    return;
  }
  nx /= len;
  ny /= len;
  nz /= len;

  const sunDot = nx * SUN_SHADE_DIR_X + ny * SUN_SHADE_DIR_Y + nz * SUN_SHADE_DIR_Z;
  const shade = clamp(0.88 + sunDot * 0.18, 0.82, 1.06);
  const r = Math.min(1, col.r * shade);
  const g = Math.min(1, col.g * shade);
  const b = Math.min(1, col.b * shade);

  if (!swap) {
    pushVertex(acc, x0, y0, z0, nx, ny, nz, u0, v0, r, g, b);
    pushVertex(acc, x1, y1, z1, nx, ny, nz, u1, v1, r, g, b);
    pushVertex(acc, x2, y2, z2, nx, ny, nz, u2, v2, r, g, b);
  } else {
    pushVertex(acc, x0, y0, z0, nx, ny, nz, u0, v0, r, g, b);
    pushVertex(acc, x2, y2, z2, nx, ny, nz, u2, v2, r, g, b);
    pushVertex(acc, x1, y1, z1, nx, ny, nz, u1, v1, r, g, b);
  }
}

/**
 * Ajoute un pignon triangulaire orienté vers l'extérieur (`outX, outZ`) dans le bucket mur.
 */
function pushGableTriangle(
  acc: GeometryAccumulator,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number,
  outX: number,
  outZ: number,
  col: THREE.Color
): void {
  const e1x = x1 - x0;
  const e1y = y1 - y0;
  const e1z = z1 - z0;
  const e2x = x2 - x0;
  const e2y = y2 - y0;
  const e2z = z2 - z0;
  const cx = e1y * e2z - e1z * e2y;
  const cz = e1x * e2y - e1y * e2x;
  const dot = cx * outX + cz * outZ;

  const baseSpan = Math.hypot(x1 - x0, z1 - z0) / 6;
  const ridgeSpan = Math.max(0.1, (y2 - y0) / 4);
  const r = col.r;
  const g = col.g;
  const b = col.b;

  if (dot >= 0) {
    pushVertex(acc, x0, y0, z0, outX, 0, outZ, 0, 0, r, g, b);
    pushVertex(acc, x1, y1, z1, outX, 0, outZ, baseSpan, 0, r, g, b);
    pushVertex(acc, x2, y2, z2, outX, 0, outZ, baseSpan * 0.5, ridgeSpan, r, g, b);
  } else {
    pushVertex(acc, x0, y0, z0, outX, 0, outZ, 0, 0, r, g, b);
    pushVertex(acc, x2, y2, z2, outX, 0, outZ, baseSpan * 0.5, ridgeSpan, r, g, b);
    pushVertex(acc, x1, y1, z1, outX, 0, outZ, baseSpan, 0, r, g, b);
  }
}

/**
 * Construit un muret de concession périmétrique décalé de +1.2 m autour de l'empreinte,
 * hauteur 1.65 m, ajouté directement dans le bucket `Walls_House`.
 */
function appendCompoundWall(
  acc: GeometryAccumulator,
  ordered: readonly Vec2Tuple[],
  wallColor: THREE.Color
): void {
  const n = ordered.length;
  if (n < 3) {
    return;
  }

  const outer: Vec2Tuple[] = [];
  const inner: Vec2Tuple[] = [];
  const thickness = 0.2;

  for (let i = 0; i < n; i += 1) {
    const prev = ordered[(i - 1 + n) % n];
    const curr = ordered[i];
    const next = ordered[(i + 1) % n];
    if (!prev || !curr || !next) {
      continue;
    }

    const d1x = curr[0] - prev[0];
    const d1z = curr[1] - prev[1];
    const l1 = Math.hypot(d1x, d1z) || 1;
    const n1x = d1z / l1;
    const n1z = -d1x / l1;

    const d2x = next[0] - curr[0];
    const d2z = next[1] - curr[1];
    const l2 = Math.hypot(d2x, d2z) || 1;
    const n2x = d2z / l2;
    const n2z = -d2x / l2;

    let bx = n1x + n2x;
    let bz = n1z + n2z;
    const bLen = Math.hypot(bx, bz);
    let miter = 1;
    if (bLen > 1e-4) {
      bx /= bLen;
      bz /= bLen;
      const dot = Math.max(0.45, bx * n1x + bz * n1z);
      miter = Math.min(1.65, 1 / dot);
    } else {
      bx = n1x;
      bz = n1z;
    }

    const offOut = COMPOUND_WALL_OFFSET * miter;
    const offIn = (COMPOUND_WALL_OFFSET - thickness) * miter;
    outer.push([curr[0] + bx * offOut, curr[1] + bz * offOut]);
    inner.push([curr[0] + bx * offIn, curr[1] + bz * offIn]);
  }

  if (outer.length !== n || inner.length !== n) {
    return;
  }

  const h = COMPOUND_WALL_HEIGHT;
  const rBot = wallColor.r * 0.54;
  const gBot = wallColor.g * 0.52;
  const bBot = wallColor.b * 0.48;
  const rTop = wallColor.r * 0.84;
  const gTop = wallColor.g * 0.81;
  const bTop = wallColor.b * 0.76;

  for (let i = 0; i < n; i += 1) {
    const oA = outer[i];
    const oB = outer[(i + 1) % n];
    const iA = inner[i];
    const iB = inner[(i + 1) % n];
    if (!oA || !oB || !iA || !iB) {
      continue;
    }

    const dx = oB[0] - oA[0];
    const dz = oB[1] - oA[1];
    const segLen = Math.hypot(dx, dz) || 1;
    const nx = dz / segLen;
    const nz = -dx / segLen;
    const uSpan = segLen / 6;
    const vSpan = h / 4;

    // Face extérieure du muret
    pushVertex(acc, oA[0], 0, oA[1], nx, 0, nz, 0, 0, rBot, gBot, bBot);
    pushVertex(acc, oB[0], h, oB[1], nx, 0, nz, uSpan, vSpan, rTop, gTop, bTop);
    pushVertex(acc, oB[0], 0, oB[1], nx, 0, nz, uSpan, 0, rBot, gBot, bBot);

    pushVertex(acc, oA[0], 0, oA[1], nx, 0, nz, 0, 0, rBot, gBot, bBot);
    pushVertex(acc, oA[0], h, oA[1], nx, 0, nz, 0, vSpan, rTop, gTop, bTop);
    pushVertex(acc, oB[0], h, oB[1], nx, 0, nz, uSpan, vSpan, rTop, gTop, bTop);

    // Face intérieure du muret
    pushVertex(acc, iA[0], 0, iA[1], -nx, 0, -nz, 0, 0, rBot, gBot, bBot);
    pushVertex(acc, iB[0], 0, iB[1], -nx, 0, -nz, uSpan, 0, rBot, gBot, bBot);
    pushVertex(acc, iB[0], h, iB[1], -nx, 0, -nz, uSpan, vSpan, rTop, gTop, bTop);

    pushVertex(acc, iA[0], 0, iA[1], -nx, 0, -nz, 0, 0, rBot, gBot, bBot);
    pushVertex(acc, iB[0], h, iB[1], -nx, 0, -nz, uSpan, vSpan, rTop, gTop, bTop);
    pushVertex(acc, iA[0], h, iA[1], -nx, 0, -nz, 0, vSpan, rTop, gTop, bTop);

    // Chaperon supérieur du muret
    pushVertex(acc, oA[0], h, oA[1], 0, 1, 0, 0, 0, rTop, gTop, bTop);
    pushVertex(acc, iB[0], h, iB[1], 0, 1, 0, uSpan, 0.1, rTop, gTop, bTop);
    pushVertex(acc, oB[0], h, oB[1], 0, 1, 0, uSpan, 0, rTop, gTop, bTop);

    pushVertex(acc, oA[0], h, oA[1], 0, 1, 0, 0, 0, rTop, gTop, bTop);
    pushVertex(acc, iA[0], h, iA[1], 0, 1, 0, 0, 0.1, rTop, gTop, bTop);
    pushVertex(acc, iB[0], h, iB[1], 0, 1, 0, uSpan, 0.1, rTop, gTop, bTop);
  }
}

interface LoadedTileEntry {
  readonly key: string;
  readonly row: number;
  readonly col: number;
  readonly buildingCount: number;
  readonly group: THREE.Group;
  readonly meshes: THREE.Mesh[];
  readonly geometries: THREE.BufferGeometry[];
  readonly polytanks: readonly RooftopPropPlacement[];
  readonly hvacs: readonly RooftopPropPlacement[];
  lastTouchedFrame: number;
}

interface PendingBuildItem {
  readonly key: string;
  readonly row: number;
  readonly col: number;
  readonly data: BuildingTileFile;
}

export interface TileStreamingStats {
  readonly loadedTiles: number;
  readonly streamedBuildings: number;
  readonly pendingFetches: number;
  readonly queuedBuilds: number;
}

/**
 * Gère le streaming spatial LRU 6×6 des 17 341 bâtiments réels Overture Maps de Lomé :
 * - 4 matériaux PBR globaux partagés (jamais clonés par tuile)
 * - Max 4 meshes fusionnés par tuile (Walls_House, Roofs_Tin, Walls_Shop, Walls_Tower)
 * - Vrais toits 3D inclinés (gable 2 pans + pignons, hip croupe, flat + acrotère) + murets de concession
 * - Concurrence max 4 fetchs + AbortController + backoff 15 s + time-slicing (max 1 tuile construite/frame)
 * - Mise à jour dynamique de `SpatialGrid` au chargement et à l'éviction LRU avec hystérésis
 */
export class TileStreamingManager {
  public readonly group = new THREE.Group();

  private readonly manifest: MapTilesManifest;
  private readonly bounds: MapBounds;
  private readonly spatialGrid: SpatialGrid;
  private readonly exclusionZones: ReadonlyArray<TileExclusionZone>;

  // 4 matériaux globaux partagés (possédés par DisposableRegistry)
  private readonly houseWallMat: THREE.MeshStandardMaterial;
  private readonly tinRoofMat: THREE.MeshStandardMaterial;
  private readonly shopWallMat: THREE.MeshStandardMaterial;
  private readonly towerGlassMat: THREE.MeshStandardMaterial;

  // 2 InstancedMesh globaux de props de toits (+2 DC total)
  private readonly polytankInst: THREE.InstancedMesh;
  private readonly rooftopHvacInst: THREE.InstancedMesh;
  private readonly propDummy = new THREE.Object3D();

  private readonly tileMetaByKey = new Map<string, MapTileMeta>();
  private readonly loaded = new Map<string, LoadedTileEntry>();
  private readonly inFlight = new Map<string, AbortController>();
  private readonly failedUntilMs = new Map<string, number>();
  private readonly buildQueue: PendingBuildItem[] = [];
  private readonly queuedKeys = new Set<string>();

  private quality: EffectiveQuality = 'high';
  private radius = 2;
  private lruMax = 28;
  private lastPlayerRow = -999;
  private lastPlayerCol = -999;
  private lastPlayerX = 0;
  private lastPlayerZ = 0;
  private frameCounter = 0;
  private totalStreamedBuildings = 0;
  private disposed = false;

  private readonly wallColorTmp = new THREE.Color();
  private readonly roofColorTmp = new THREE.Color();

  constructor(
    manifest: MapTilesManifest,
    bounds: MapBounds,
    textures: ProceduralTextures,
    lighting: LightingController,
    spatialGrid: SpatialGrid,
    registry: DisposableRegistry,
    exclusionZones: ReadonlyArray<TileExclusionZone> = []
  ) {
    this.group.name = 'OvertureTilesStream';
    this.manifest = manifest;
    this.bounds = bounds;
    this.spatialGrid = spatialGrid;
    this.exclusionZones = exclusionZones;

    for (const meta of manifest.tiles) {
      if (meta.count > 0) {
        this.tileMetaByKey.set(`tile_${meta.row}_${meta.col}`, meta);
      }
    }

    // 1. Murs résidentiels loméens (crépi PBR + persiennes/portes + émissif nuit doux)
    this.houseWallMat = lighting.registerEmissiveMaterial(
      registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: textures.houseWallDiffuse,
          normalMap: textures.houseWallNormal,
          normalScale: new THREE.Vector2(0.85, 0.85),
          roughnessMap: textures.houseWallRoughness,
          emissiveMap: textures.houseWallEmissive,
          emissive: new THREE.Color(0xffd78c),
          emissiveIntensity: 0.04,
          vertexColors: true,
          roughness: 1.0,
          metalness: 0.04,
          envMapIntensity: 0.85,
        })
      ),
      0.72
    );

    // 2. Toits en tôle ondulée PBR (métallique patiné / rouille tropicale)
    this.tinRoofMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: textures.tinRoofDiffuse,
        normalMap: textures.tinRoofNormal,
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap: textures.tinRoofRoughness,
        vertexColors: true,
        metalness: 0.28,
        roughness: 0.58,
        envMapIntensity: 1.1,
      })
    );

    // 3. Façades boutiques & immeubles R+1..R+3 (devantures colorées + émissif nuit)
    this.shopWallMat = lighting.registerEmissiveMaterial(
      registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: textures.shopWallDiffuse,
          normalMap: textures.shopWallNormal,
          normalScale: new THREE.Vector2(0.9, 0.9),
          roughnessMap: textures.shopWallRoughness,
          emissiveMap: textures.shopWallEmissive,
          emissive: new THREE.Color(0xffe09c),
          emissiveIntensity: 0.04,
          vertexColors: true,
          roughness: 0.92,
          metalness: 0.08,
          envMapIntensity: 0.95,
        })
      ),
      1.05
    );

    // 4. Tours R+5+ (façades verrières / béton moderne)
    this.towerGlassMat = lighting.registerEmissiveMaterial(
      registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: textures.towerWallDiffuse,
          normalMap: textures.towerWallNormal,
          normalScale: new THREE.Vector2(0.75, 0.75),
          roughnessMap: textures.towerWallRoughness,
          emissiveMap: textures.towerWallEmissive,
          emissive: new THREE.Color(0xffe8b0),
          emissiveIntensity: 0.05,
          vertexColors: true,
          metalness: 0.42,
          roughness: 0.24,
          envMapIntensity: 1.3,
        })
      ),
      1.18
    );

    // 5. Props de toits plats globaux (Polytank bleu + caissons clim/paraboles — +2 DC total)
    const rooftopPropMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.62,
        metalness: 0.16,
      })
    );

    const polytankGeo = registry.trackGeometry(buildPolytankGeometry());
    this.polytankInst = new THREE.InstancedMesh(polytankGeo, rooftopPropMat, ROOFTOP_MAX_DESKTOP);
    this.polytankInst.name = 'RooftopPolytanks';
    this.polytankInst.count = 0;
    this.polytankInst.castShadow = false;
    this.polytankInst.receiveShadow = true;
    this.polytankInst.frustumCulled = false;

    const hvacGeo = registry.trackGeometry(buildRooftopHvacGeometry());
    this.rooftopHvacInst = new THREE.InstancedMesh(hvacGeo, rooftopPropMat, ROOFTOP_MAX_DESKTOP);
    this.rooftopHvacInst.name = 'RooftopHvacAndDishes';
    this.rooftopHvacInst.count = 0;
    this.rooftopHvacInst.castShadow = false;
    this.rooftopHvacInst.receiveShadow = true;
    this.rooftopHvacInst.frustumCulled = false;

    this.group.add(this.polytankInst, this.rooftopHvacInst);
  }

  public setQuality(quality: EffectiveQuality): void {
    this.quality = quality;
    if (quality === 'eco') {
      this.radius = 1;
      this.lruMax = 12;
    } else {
      this.radius = 2;
      this.lruMax = 28;
    }
    this.evictIfNeeded(this.lastPlayerRow, this.lastPlayerCol);
    this.syncRooftopInstances();
  }

  public getQuality(): EffectiveQuality {
    return this.quality;
  }

  public getStats(): TileStreamingStats {
    return {
      loadedTiles: this.loaded.size,
      streamedBuildings: this.totalStreamedBuildings,
      pendingFetches: this.inFlight.size,
      queuedBuilds: this.buildQueue.length,
    };
  }

  /**
   * Réoriente immédiatement les priorités de streaming autour de (x, z) (ex. téléportation).
   */
  public prioritizeAt(x: number, z: number): void {
    if (this.disposed) {
      return;
    }
    this.lastPlayerX = x;
    this.lastPlayerZ = z;
    const coords = worldToTileCoords(x, z, this.bounds, this.manifest.cols, this.manifest.rows);
    this.lastPlayerRow = coords.row;
    this.lastPlayerCol = coords.col;

    // Avorte les fetchs trop éloignés de la nouvelle position
    for (const [key, ctrl] of this.inFlight.entries()) {
      const meta = this.tileMetaByKey.get(key);
      if (!meta) {
        continue;
      }
      const cheb = Math.max(Math.abs(meta.row - coords.row), Math.abs(meta.col - coords.col));
      if (cheb > this.radius + 1) {
        ctrl.abort();
        this.inFlight.delete(key);
      }
    }

    this.sortBuildQueue();
    this.updateShadowFlags(coords.row, coords.col);
    this.scheduleMissingTiles(coords.row, coords.col);
    this.evictIfNeeded(coords.row, coords.col);
  }

  /**
   * Appelé à chaque frame : vérifie la tuile joueur, planifie jusqu'à 4 fetchs parallèles,
   * et construit au MAXIMUM 1 tuile par frame (time-slicing sans saccade).
   */
  public update(playerX: number, playerZ: number): void {
    if (this.disposed) {
      return;
    }
    this.frameCounter += 1;
    this.lastPlayerX = playerX;
    this.lastPlayerZ = playerZ;

    const coords = worldToTileCoords(
      playerX,
      playerZ,
      this.bounds,
      this.manifest.cols,
      this.manifest.rows
    );
    const tileChanged = coords.row !== this.lastPlayerRow || coords.col !== this.lastPlayerCol;
    if (tileChanged) {
      this.lastPlayerRow = coords.row;
      this.lastPlayerCol = coords.col;
      this.updateShadowFlags(coords.row, coords.col);
    }

    // Marque les tuiles dans le rayon courant comme récemment utilisées
    for (let r = coords.row - this.radius; r <= coords.row + this.radius; r += 1) {
      for (let c = coords.col - this.radius; c <= coords.col + this.radius; c += 1) {
        const entry = this.loaded.get(`tile_${r}_${c}`);
        if (entry) {
          entry.lastTouchedFrame = this.frameCounter;
        }
      }
    }

    // Lance les fetchs manquants si créneaux disponibles
    if (this.inFlight.size < MAX_CONCURRENT_FETCHES) {
      this.scheduleMissingTiles(coords.row, coords.col);
    }

    // Time-slicing : construit AU MAX 1 tuile par frame depuis la buildQueue triée
    if (this.buildQueue.length > 0) {
      this.sortBuildQueue();
      const next = this.buildQueue.shift();
      if (next) {
        this.queuedKeys.delete(next.key);
        if (!this.loaded.has(next.key)) {
          this.buildAndMountTile(next);
          this.evictIfNeeded(coords.row, coords.col);
        }
      }
    } else if (tileChanged) {
      this.evictIfNeeded(coords.row, coords.col);
    }
  }

  private tileCenterWorld(row: number, col: number): [number, number] {
    const cellW = (this.bounds.maxX - this.bounds.minX) / this.manifest.cols;
    const cellD = (this.bounds.maxZ - this.bounds.minZ) / this.manifest.rows;
    return [
      this.bounds.minX + (col + 0.5) * cellW,
      this.bounds.minZ + (row + 0.5) * cellD,
    ];
  }

  private sortBuildQueue(): void {
    if (this.buildQueue.length <= 1) {
      return;
    }
    const px = this.lastPlayerX;
    const pz = this.lastPlayerZ;
    this.buildQueue.sort((a, b) => {
      const [ax, az] = this.tileCenterWorld(a.row, a.col);
      const [bx, bz] = this.tileCenterWorld(b.row, b.col);
      const da = (ax - px) * (ax - px) + (az - pz) * (az - pz);
      const db = (bx - px) * (bx - px) + (bz - pz) * (bz - pz);
      return da - db;
    });
  }

  private scheduleMissingTiles(centerRow: number, centerCol: number): void {
    if (this.inFlight.size >= MAX_CONCURRENT_FETCHES) {
      return;
    }

    const nowMs = Date.now();
    const candidates: Array<{ meta: MapTileMeta; key: string; distSq: number }> = [];

    for (let r = centerRow - this.radius; r <= centerRow + this.radius; r += 1) {
      if (r < 0 || r >= this.manifest.rows) {
        continue;
      }
      for (let c = centerCol - this.radius; c <= centerCol + this.radius; c += 1) {
        if (c < 0 || c >= this.manifest.cols) {
          continue;
        }
        const key = `tile_${r}_${c}`;
        const meta = this.tileMetaByKey.get(key);
        if (!meta) {
          continue;
        }
        if (this.loaded.has(key) || this.inFlight.has(key) || this.queuedKeys.has(key)) {
          continue;
        }
        const retryAfter = this.failedUntilMs.get(key);
        if (retryAfter !== undefined && nowMs < retryAfter) {
          continue;
        }
        const [tx, tz] = this.tileCenterWorld(r, c);
        const dx = tx - this.lastPlayerX;
        const dz = tz - this.lastPlayerZ;
        candidates.push({ meta, key, distSq: dx * dx + dz * dz });
      }
    }

    if (candidates.length === 0) {
      return;
    }
    candidates.sort((a, b) => a.distSq - b.distSq);

    for (const cand of candidates) {
      if (this.inFlight.size >= MAX_CONCURRENT_FETCHES) {
        break;
      }
      this.startFetch(cand.key, cand.meta);
    }
  }

  private startFetch(key: string, meta: MapTileMeta): void {
    const controller = new AbortController();
    this.inFlight.set(key, controller);

    const base = this.manifest.baseUrl.endsWith('/')
      ? this.manifest.baseUrl.slice(0, -1)
      : this.manifest.baseUrl;
    const fileName = meta.file ?? `${key}.json`;
    const url = `${base}/${fileName}`;

    void fetch(url, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json: unknown = await res.json();
        const parsed = BuildingTileFileSchema.safeParse(json);
        if (!parsed.success) {
          throw new Error('Schéma tuile invalide');
        }
        return parsed.data;
      })
      .then((tileData) => {
        this.inFlight.delete(key);
        if (this.disposed || this.loaded.has(key) || this.queuedKeys.has(key)) {
          return;
        }
        this.failedUntilMs.delete(key);
        this.queuedKeys.add(key);
        this.buildQueue.push({
          key,
          row: meta.row,
          col: meta.col,
          data: tileData,
        });
      })
      .catch((err: unknown) => {
        this.inFlight.delete(key);
        if (this.disposed) {
          return;
        }
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        this.failedUntilMs.set(key, Date.now() + ERROR_BACKOFF_MS);
      });
  }

  private updateShadowFlags(playerRow: number, playerCol: number): void {
    for (const entry of this.loaded.values()) {
      const cheb = Math.max(
        Math.abs(entry.row - playerRow),
        Math.abs(entry.col - playerCol)
      );
      const enableShadow = cheb <= 1;
      for (const mesh of entry.meshes) {
        mesh.castShadow = enableShadow;
      }
    }
  }

  private evictIfNeeded(playerRow: number, playerCol: number): void {
    if (this.loaded.size <= this.lruMax) {
      return;
    }

    // Hystérésis : n'évince QUE les tuiles à distance Chebyshev > radius + 1
    const evictable: LoadedTileEntry[] = [];
    for (const entry of this.loaded.values()) {
      const cheb = Math.max(
        Math.abs(entry.row - playerRow),
        Math.abs(entry.col - playerCol)
      );
      if (cheb > this.radius + 1) {
        evictable.push(entry);
      }
    }

    if (evictable.length === 0) {
      return;
    }

    evictable.sort((a, b) => a.lastTouchedFrame - b.lastTouchedFrame);

    let evictedAny = false;
    for (const entry of evictable) {
      if (this.loaded.size <= this.lruMax) {
        break;
      }
      this.unmountAndDisposeTile(entry);
      evictedAny = true;
    }
    if (evictedAny) {
      this.syncRooftopInstances();
    }
  }

  private isExcludedBuilding(b: CompactOvertureBuilding): boolean {
    if (this.exclusionZones.length === 0) {
      return false;
    }
    let cx = 0;
    let cz = 0;
    if (b.c) {
      cx = b.c[0];
      cz = b.c[1];
    } else {
      const pairCount = Math.floor(b.fp.length / 2);
      if (pairCount === 0) {
        return false;
      }
      for (let i = 0; i < pairCount * 2; i += 2) {
        cx += b.fp[i] ?? 0;
        cz += b.fp[i + 1] ?? 0;
      }
      cx /= pairCount;
      cz /= pairCount;
    }

    for (const zone of this.exclusionZones) {
      const dx = cx - zone.x;
      const dz = cz - zone.z;
      if (dx * dx + dz * dz <= zone.radius * zone.radius) {
        return true;
      }
    }
    return false;
  }

  private syncRooftopInstances(): void {
    const cap = this.quality === 'eco' ? ROOFTOP_MAX_ECO : ROOFTOP_MAX_DESKTOP;
    let polyIdx = 0;
    let hvacIdx = 0;

    // Priorise les tuiles les plus proches du joueur pour le remplissage du budget props
    const orderedTiles = Array.from(this.loaded.values()).sort((a, b) => {
      const da =
        Math.abs(a.row - this.lastPlayerRow) + Math.abs(a.col - this.lastPlayerCol);
      const db =
        Math.abs(b.row - this.lastPlayerRow) + Math.abs(b.col - this.lastPlayerCol);
      return da - db;
    });

    for (const entry of orderedTiles) {
      if (polyIdx >= cap && hvacIdx >= cap) {
        break;
      }
      for (const p of entry.polytanks) {
        if (polyIdx >= cap) {
          break;
        }
        this.propDummy.position.set(p.x, p.y, p.z);
        this.propDummy.rotation.set(0, p.yaw, 0);
        this.propDummy.scale.setScalar(p.scale);
        this.propDummy.updateMatrix();
        this.polytankInst.setMatrixAt(polyIdx, this.propDummy.matrix);
        polyIdx += 1;
      }
      for (const h of entry.hvacs) {
        if (hvacIdx >= cap) {
          break;
        }
        this.propDummy.position.set(h.x, h.y, h.z);
        this.propDummy.rotation.set(0, h.yaw, 0);
        this.propDummy.scale.setScalar(h.scale);
        this.propDummy.updateMatrix();
        this.rooftopHvacInst.setMatrixAt(hvacIdx, this.propDummy.matrix);
        hvacIdx += 1;
      }
    }

    this.polytankInst.count = polyIdx;
    this.polytankInst.instanceMatrix.needsUpdate = true;
    this.rooftopHvacInst.count = hvacIdx;
    this.rooftopHvacInst.instanceMatrix.needsUpdate = true;
  }

  private unmountAndDisposeTile(entry: LoadedTileEntry): void {
    this.loaded.delete(entry.key);
    this.totalStreamedBuildings = Math.max(0, this.totalStreamedBuildings - entry.buildingCount);
    this.spatialGrid.removeTileBuildings(entry.key);
    this.group.remove(entry.group);

    // Dispose uniquement les BufferGeometry de la tuile — JAMAIS les 4 matériaux globaux !
    for (const geo of entry.geometries) {
      geo.dispose();
    }
  }

  private buildAndMountTile(item: PendingBuildItem): void {
    const houseAcc = createAccumulator();
    const tinRoofAcc = createAccumulator();
    const shopAcc = createAccumulator();
    const towerAcc = createAccumulator();
    const polytanks: RooftopPropPlacement[] = [];
    const hvacs: RooftopPropPlacement[] = [];

    // Filtre strict des bâtiments dans les zones d'exclusion AVANT géométrie ET SpatialGrid
    const filteredBuildings =
      this.exclusionZones.length > 0
        ? item.data.b.filter((b) => !this.isExcludedBuilding(b))
        : item.data.b;

    for (const building of filteredBuildings) {
      this.appendBuildingGeometry(
        building,
        houseAcc,
        tinRoofAcc,
        shopAcc,
        towerAcc,
        polytanks,
        hvacs
      );
    }

    const tileGroup = new THREE.Group();
    tileGroup.name = `OvertureTile_${item.key}`;
    const meshes: THREE.Mesh[] = [];
    const geometries: THREE.BufferGeometry[] = [];

    const cheb = Math.max(
      Math.abs(item.row - this.lastPlayerRow),
      Math.abs(item.col - this.lastPlayerCol)
    );
    const castShadow = cheb <= 1;

    const mountBucket = (
      acc: GeometryAccumulator,
      mat: THREE.MeshStandardMaterial,
      name: string
    ): void => {
      const geo = buildBufferGeometry(acc);
      if (!geo) {
        return;
      }
      geometries.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `${name}_${item.key}`;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      mesh.frustumCulled = true;
      tileGroup.add(mesh);
      meshes.push(mesh);
    };

    mountBucket(houseAcc, this.houseWallMat, 'Walls_House');
    mountBucket(tinRoofAcc, this.tinRoofMat, 'Roofs_Tin');
    mountBucket(shopAcc, this.shopWallMat, 'Walls_Shop');
    mountBucket(towerAcc, this.towerGlassMat, 'Walls_Tower');

    this.group.add(tileGroup);
    this.spatialGrid.addTileBuildings(item.key, filteredBuildings);

    this.loaded.set(item.key, {
      key: item.key,
      row: item.row,
      col: item.col,
      buildingCount: filteredBuildings.length,
      group: tileGroup,
      meshes,
      geometries,
      polytanks,
      hvacs,
      lastTouchedFrame: this.frameCounter,
    });
    this.totalStreamedBuildings += filteredBuildings.length;
    this.syncRooftopInstances();
  }

  private appendBuildingGeometry(
    b: CompactOvertureBuilding,
    houseAcc: GeometryAccumulator,
    tinRoofAcc: GeometryAccumulator,
    shopAcc: GeometryAccumulator,
    towerAcc: GeometryAccumulator,
    polytanks: RooftopPropPlacement[],
    hvacs: RooftopPropPlacement[]
  ): void {
    const rawPts = extractCleanPolygon(b.fp);
    if (rawPts.length < 3) {
      return;
    }

    const area = signedAreaXZ(rawPts);
    const absArea = Math.abs(area);
    if (absArea < 2.2) {
      return;
    }

    const ordered = area > 0 ? rawPts : [...rawPts].reverse();
    const h = Math.max(2.6, b.h);

    // Calibration vertexColors sur photos Nano Banana (évite l'assombrissement boueux)
    this.wallColorTmp.set(b.wc).lerp(WALL_NEUTRAL_TINT, 0.65);
    this.roofColorTmp.set(b.rc).lerp(ROOF_NEUTRAL_TINT, 0.55);

    const wallAcc =
      b.cat === 'tower' ? towerAcc : b.cat === 'shop_mid' ? shopAcc : houseAcc;

    // 1. Murs extrudés avec UVs calibrés sur l'échelle réelle des façades Nano Banana
    const uDivisor = b.cat === 'shop_mid' ? 14 : b.cat === 'tower' ? 12 : 10;
    const vDivisor = b.cat === 'shop_mid' ? 9.5 : b.cat === 'tower' ? 12 : 4.2;

    const wr = this.wallColorTmp.r;
    const wg = this.wallColorTmp.g;
    const wb = this.wallColorTmp.b;
    const wrBot = wr * GROUND_AO;
    const wgBot = wg * GROUND_AO;
    const wbBot = wb * GROUND_AO;
    const vTop = h / vDivisor;

    let distU = 0;
    for (let i = 0; i < ordered.length; i += 1) {
      const a = ordered[i];
      const bPt = ordered[(i + 1) % ordered.length];
      if (!a || !bPt) {
        continue;
      }
      const dx = bPt[0] - a[0];
      const dz = bPt[1] - a[1];
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.05) {
        continue;
      }
      const nx = dz / segLen;
      const nz = -dx / segLen;
      const u0 = distU / uDivisor;
      distU += segLen;
      const u1 = distU / uDivisor;

      // Triangle 1 (A_bot, B_top, B_bot)
      pushVertex(wallAcc, a[0], 0, a[1], nx, 0, nz, u0, 0, wrBot, wgBot, wbBot);
      pushVertex(wallAcc, bPt[0], h, bPt[1], nx, 0, nz, u1, vTop, wr, wg, wb);
      pushVertex(wallAcc, bPt[0], 0, bPt[1], nx, 0, nz, u1, 0, wrBot, wgBot, wbBot);

      // Triangle 2 (A_bot, A_top, B_top)
      pushVertex(wallAcc, a[0], 0, a[1], nx, 0, nz, u0, 0, wrBot, wgBot, wbBot);
      pushVertex(wallAcc, a[0], h, a[1], nx, 0, nz, u0, vTop, wr, wg, wb);
      pushVertex(wallAcc, bPt[0], h, bPt[1], nx, 0, nz, u1, vTop, wr, wg, wb);
    }

    // 2. Murets de concession si cw === 1
    if (b.cw === 1) {
      appendCompoundWall(houseAcc, ordered, this.wallColorTmp);
    }

    // 3. Toiture réaliste selon catégorie & type (gable / hip / flat + acrotère)
    const wantsPitchedRoof =
      b.cat === 'house_tin' ||
      b.cat === 'compound' ||
      b.cat === 'institution' ||
      (b.cat === 'shop_mid' && b.rt === 'hip');

    if (wantsPitchedRoof && b.rt === 'gable') {
      const obb = computeMinAreaOBB(ordered);
      if (obb && obb.halfW * 2 >= 2.2 && absArea / obb.area >= 0.58) {
        this.appendGableRoof(obb, h, tinRoofAcc, wallAcc);
        return;
      }
      // Empreinte trop irrégulière pour un gable OBB : repli propre en croupe (hip)
      if (this.appendHipRoof(ordered, b.c, absArea, h, tinRoofAcc)) {
        return;
      }
    } else if (wantsPitchedRoof && b.rt === 'hip') {
      if (this.appendHipRoof(ordered, b.c, absArea, h, tinRoofAcc)) {
        return;
      }
    }

    // Toit plat + léger acrotère 0.42 m sur shop_mid & tower
    const flatRoofAcc = b.cat === 'tower' || b.cat === 'shop_mid' ? wallAcc : tinRoofAcc;
    this.appendFlatRoof(ordered, h, flatRoofAcc, b.cat === 'shop_mid' || b.cat === 'tower');

    // Props de toits plats loméens (Polytanks bleus & clim/paraboles)
    if (b.rt === 'flat' && absArea >= 26) {
      let cx: number;
      let cz: number;
      if (b.c) {
        cx = b.c[0];
        cz = b.c[1];
      } else {
        let sx = 0;
        let sz = 0;
        for (const pt of ordered) {
          sx += pt[0];
          sz += pt[1];
        }
        cx = sx / ordered.length;
        cz = sz / ordered.length;
      }
      if (pointInPolygonXZ(cx, cz, ordered)) {
        const hash = Math.abs(Math.floor(cx * 13.7 + cz * 29.3));
        const yaw = ((hash % 360) * Math.PI) / 180;
        if (hash % 3 !== 0) {
          const px = cx + Math.cos(yaw) * 1.1;
          const pz = cz + Math.sin(yaw) * 1.1;
          const tx = pointInPolygonXZ(px, pz, ordered) ? px : cx;
          const tz = pointInPolygonXZ(px, pz, ordered) ? pz : cz;
          polytanks.push({
            x: tx,
            y: h,
            z: tz,
            yaw,
            scale: 0.92 + (hash % 4) * 0.08,
          });
        }
        if (hash % 2 === 0 || absArea >= 80) {
          const hx = cx - Math.cos(yaw) * 1.3;
          const hz = cz - Math.sin(yaw) * 1.3;
          const fx = pointInPolygonXZ(hx, hz, ordered) ? hx : cx;
          const fz = pointInPolygonXZ(hx, hz, ordered) ? hz : cz;
          hvacs.push({
            x: fx,
            y: h,
            z: fz,
            yaw: yaw + 1.1,
            scale: 0.95 + (hash % 3) * 0.1,
          });
        }
      }
    }
  }

  /**
   * Toit à 2 pans (`gable`) aligné sur l'OBB de l'empreinte + 2 pignons triangulaires sans trou.
   */
  private appendGableRoof(
    obb: OrientedBBox,
    h: number,
    roofAcc: GeometryAccumulator,
    gableWallAcc: GeometryAccumulator
  ): void {
    const minWidth = obb.halfW * 2;
    const ridgeH = h + clamp(minWidth * 0.26, 1.1, 2.5);
    const overhang = 0.25;

    const extL = obb.halfL + overhang;
    const extW = obb.halfW + overhang;
    const eaveY = h - 0.08;

    // Extrémités du faîtage (avec débord)
    const r0x = obb.cx - obb.longX * extL;
    const r0z = obb.cz - obb.longZ * extL;
    const r1x = obb.cx + obb.longX * extL;
    const r1z = obb.cz + obb.longZ * extL;

    // Côté +short (pan 1)
    const p0x = r0x + obb.shortX * extW;
    const p0z = r0z + obb.shortZ * extW;
    const p1x = r1x + obb.shortX * extW;
    const p1z = r1z + obb.shortZ * extW;

    // Côté -short (pan 2)
    const m0x = r0x - obb.shortX * extW;
    const m0z = r0z - obb.shortZ * extW;
    const m1x = r1x - obb.shortX * extW;
    const m1z = r1z - obb.shortZ * extW;

    const uLen = (extL * 2) / 3.2;
    const slopeLen = Math.hypot(extW, ridgeH - eaveY) / 3.2;

    // Pan 1 (2 triangles) : U le long du faîtage, V dans le sens de la pente (ondulations verticales !)
    pushUpwardRoofTriangle(
      roofAcc,
      r0x, ridgeH, r0z, 0, 0,
      r1x, ridgeH, r1z, uLen, 0,
      p1x, eaveY, p1z, uLen, slopeLen,
      this.roofColorTmp
    );
    pushUpwardRoofTriangle(
      roofAcc,
      r0x, ridgeH, r0z, 0, 0,
      p1x, eaveY, p1z, uLen, slopeLen,
      p0x, eaveY, p0z, 0, slopeLen,
      this.roofColorTmp
    );

    // Pan 2 (2 triangles)
    pushUpwardRoofTriangle(
      roofAcc,
      r0x, ridgeH, r0z, 0, 0,
      m1x, eaveY, m1z, uLen, slopeLen,
      r1x, ridgeH, r1z, uLen, 0,
      this.roofColorTmp
    );
    pushUpwardRoofTriangle(
      roofAcc,
      r0x, ridgeH, r0z, 0, 0,
      m0x, eaveY, m0z, 0, slopeLen,
      m1x, eaveY, m1z, uLen, slopeLen,
      this.roofColorTmp
    );

    // 2 pignons triangulaires fermant hermétiquement les extrémités dans le bucket mur
    const g0Rx = obb.cx - obb.longX * obb.halfL;
    const g0Rz = obb.cz - obb.longZ * obb.halfL;
    const g1Rx = obb.cx + obb.longX * obb.halfL;
    const g1Rz = obb.cz + obb.longZ * obb.halfL;

    pushGableTriangle(
      gableWallAcc,
      g0Rx - obb.shortX * obb.halfW, h, g0Rz - obb.shortZ * obb.halfW,
      g0Rx + obb.shortX * obb.halfW, h, g0Rz + obb.shortZ * obb.halfW,
      g0Rx, ridgeH, g0Rz,
      -obb.longX, -obb.longZ,
      this.wallColorTmp
    );

    pushGableTriangle(
      gableWallAcc,
      g1Rx + obb.shortX * obb.halfW, h, g1Rz + obb.shortZ * obb.halfW,
      g1Rx - obb.shortX * obb.halfW, h, g1Rz - obb.shortZ * obb.halfW,
      g1Rx, ridgeH, g1Rz,
      obb.longX, obb.longZ,
      this.wallColorTmp
    );
  }

  /**
   * Toit en croupe (`hip`) convergeant vers le centroïde de l'empreinte.
   */
  private appendHipRoof(
    ordered: readonly Vec2Tuple[],
    centroid: Vec2Tuple | undefined,
    absArea: number,
    h: number,
    roofAcc: GeometryAccumulator
  ): boolean {
    let cx: number;
    let cz: number;
    if (centroid && pointInPolygonXZ(centroid[0], centroid[1], ordered)) {
      cx = centroid[0];
      cz = centroid[1];
    } else {
      let sx = 0;
      let sz = 0;
      for (const p of ordered) {
        sx += p[0];
        sz += p[1];
      }
      cx = sx / ordered.length;
      cz = sz / ordered.length;
      if (!pointInPolygonXZ(cx, cz, ordered)) {
        return false;
      }
    }

    const ridgeH = h + clamp(Math.sqrt(absArea) * 0.17, 1.0, 2.3);

    for (let i = 0; i < ordered.length; i += 1) {
      const a = ordered[i];
      const bPt = ordered[(i + 1) % ordered.length];
      if (!a || !bPt) {
        continue;
      }
      const edgeLen = Math.hypot(bPt[0] - a[0], bPt[1] - a[1]);
      if (edgeLen < 0.05) {
        continue;
      }
      const midX = (a[0] + bPt[0]) * 0.5;
      const midZ = (a[1] + bPt[1]) * 0.5;
      const slopeLen = Math.hypot(cx - midX, cz - midZ, ridgeH - h) / 3.2;
      const uLen = edgeLen / 3.2;

      pushUpwardRoofTriangle(
        roofAcc,
        a[0], h, a[1], 0, slopeLen,
        cx, ridgeH, cz, uLen * 0.5, 0,
        bPt[0], h, bPt[1], uLen, slopeLen,
        this.roofColorTmp
      );
    }

    return true;
  }

  /**
   * Dalle de toit plat triangulée + acrotère périmétrique (0.42 m) sur boutiques & tours.
   */
  private appendFlatRoof(
    ordered: readonly Vec2Tuple[],
    h: number,
    roofAcc: GeometryAccumulator,
    withParapet: boolean
  ): void {
    const contour = ordered.map((p) => new THREE.Vector2(p[0], p[1]));
    const faces = THREE.ShapeUtils.triangulateShape(contour, []);
    const cr = this.roofColorTmp.r;
    const cg = this.roofColorTmp.g;
    const cb = this.roofColorTmp.b;

    for (const tri of faces) {
      const i0 = tri[0];
      const i1 = tri[1];
      const i2 = tri[2];
      if (i0 === undefined || i1 === undefined || i2 === undefined) {
        continue;
      }
      const p0 = ordered[i0];
      const p1 = ordered[i1];
      const p2 = ordered[i2];
      if (!p0 || !p1 || !p2) {
        continue;
      }
      pushUpwardRoofTriangle(
        roofAcc,
        p0[0], h, p0[1], p0[0] * 0.08, p0[1] * 0.08,
        p1[0], h, p1[1], p1[0] * 0.08, p1[1] * 0.08,
        p2[0], h, p2[1], p2[0] * 0.08, p2[1] * 0.08,
        this.roofColorTmp
      );
    }

    if (!withParapet) {
      return;
    }

    const topH = h + PARAPET_HEIGHT;
    const pr = cr * 0.92;
    const pg = cg * 0.92;
    const pb = cb * 0.92;

    for (let i = 0; i < ordered.length; i += 1) {
      const a = ordered[i];
      const bPt = ordered[(i + 1) % ordered.length];
      if (!a || !bPt) {
        continue;
      }
      const dx = bPt[0] - a[0];
      const dz = bPt[1] - a[1];
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.05) {
        continue;
      }
      const nx = dz / segLen;
      const nz = -dx / segLen;
      const uSpan = segLen / 6;
      const vSpan = PARAPET_HEIGHT / 4;

      // Face extérieure de l'acrotère
      pushVertex(roofAcc, a[0], h, a[1], nx, 0, nz, 0, 0, pr, pg, pb);
      pushVertex(roofAcc, bPt[0], topH, bPt[1], nx, 0, nz, uSpan, vSpan, pr, pg, pb);
      pushVertex(roofAcc, bPt[0], h, bPt[1], nx, 0, nz, uSpan, 0, pr, pg, pb);

      pushVertex(roofAcc, a[0], h, a[1], nx, 0, nz, 0, 0, pr, pg, pb);
      pushVertex(roofAcc, a[0], topH, a[1], nx, 0, nz, 0, vSpan, pr, pg, pb);
      pushVertex(roofAcc, bPt[0], topH, bPt[1], nx, 0, nz, uSpan, vSpan, pr, pg, pb);

      // Face intérieure de l'acrotère (évite la transparence vue de dessus)
      pushVertex(roofAcc, a[0], h, a[1], -nx, 0, -nz, 0, 0, pr * 0.82, pg * 0.82, pb * 0.82);
      pushVertex(roofAcc, bPt[0], h, bPt[1], -nx, 0, -nz, uSpan, 0, pr * 0.82, pg * 0.82, pb * 0.82);
      pushVertex(roofAcc, bPt[0], topH, bPt[1], -nx, 0, -nz, uSpan, vSpan, pr * 0.82, pg * 0.82, pb * 0.82);

      pushVertex(roofAcc, a[0], h, a[1], -nx, 0, -nz, 0, 0, pr * 0.82, pg * 0.82, pb * 0.82);
      pushVertex(roofAcc, bPt[0], topH, bPt[1], -nx, 0, -nz, uSpan, vSpan, pr * 0.82, pg * 0.82, pb * 0.82);
      pushVertex(roofAcc, a[0], topH, a[1], -nx, 0, -nz, 0, vSpan, pr * 0.82, pg * 0.82, pb * 0.82);
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    for (const ctrl of this.inFlight.values()) {
      ctrl.abort();
    }
    this.inFlight.clear();
    this.buildQueue.length = 0;
    this.queuedKeys.clear();
    this.failedUntilMs.clear();

    const entries = Array.from(this.loaded.values());
    for (const entry of entries) {
      this.unmountAndDisposeTile(entry);
    }
    this.polytankInst.count = 0;
    this.rooftopHvacInst.count = 0;
  }
}
