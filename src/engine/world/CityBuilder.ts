import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type {
  LightingPreset,
  MapBuilding,
  MapData,
  MapRoad,
  RoadKind,
  Vec2Tuple,
} from '../../shared/types';
import type { DisposableRegistry } from '../DisposableRegistry';
import {
  type OceanShaderHandle,
  createOceanShaderMaterial,
  createVolumetricConeMaterial,
} from '../graphics/VolumetricAndPostFx';
import type { LightingController } from './LightingController';
import type { ProceduralTextures } from './ProceduralTextures';

/**
 * Interpole la coordonnée Z du trait de côte atlantique pour un X donné.
 * (+Z = Sud vers l'océan).
 */
export function sampleCoastlineZ(x: number, coastline: readonly Vec2Tuple[]): number {
  if (coastline.length === 0) {
    return 1150;
  }
  const first = coastline[0];
  const last = coastline[coastline.length - 1];
  if (!first || !last) {
    return 1150;
  }
  if (x <= first[0]) {
    return first[1];
  }
  if (x >= last[0]) {
    return last[1];
  }
  for (let i = 0; i < coastline.length - 1; i += 1) {
    const a = coastline[i];
    const b = coastline[i + 1];
    if (!a || !b) {
      continue;
    }
    if (x >= a[0] && x <= b[0]) {
      const span = b[0] - a[0];
      const t = span > 0.0001 ? (x - a[0]) / span : 0;
      return a[1] + (b[1] - a[1]) * t;
    }
  }
  return last[1];
}

/**
 * Détermine si un point (x, z) est situé sur la bande de sable de la Plage du Mono.
 */
export function isPositionOnSand(x: number, z: number, coastline: readonly Vec2Tuple[]): boolean {
  const coastZ = sampleCoastlineZ(x, coastline);
  return z >= coastZ - 210 && z <= coastZ + 18;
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

function cleanFootprint(raw: readonly Vec2Tuple[]): Vec2Tuple[] {
  const pts: Vec2Tuple[] = [];
  for (const p of raw) {
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.25) {
      pts.push(p);
    }
  }
  if (pts.length >= 3) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first && last && Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.25) {
      pts.pop();
    }
  }
  return pts;
}

function buildRoadRibbonGeometry(road: MapRoad, yOffset: number): THREE.BufferGeometry | null {
  const pts = road.points;
  if (pts.length < 2) {
    return null;
  }

  const halfW = Math.max(2.2, road.width * 0.5);
  const leftPts: Vec2Tuple[] = [];
  const rightPts: Vec2Tuple[] = [];
  const dists: number[] = [];

  let accumDist = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const curr = pts[i];
    if (!curr) {
      continue;
    }
    const prev = i > 0 ? pts[i - 1] : undefined;
    const next = i < pts.length - 1 ? pts[i + 1] : undefined;

    if (prev) {
      accumDist += Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
    }
    dists.push(accumDist);

    let tx = 0;
    let tz = 0;
    if (prev) {
      const dx = curr[0] - prev[0];
      const dz = curr[1] - prev[1];
      const len = Math.hypot(dx, dz) || 1;
      tx += dx / len;
      tz += dz / len;
    }
    if (next) {
      const dx = next[0] - curr[0];
      const dz = next[1] - curr[1];
      const len = Math.hypot(dx, dz) || 1;
      tx += dx / len;
      tz += dz / len;
    }

    const tLen = Math.hypot(tx, tz) || 1;
    tx /= tLen;
    tz /= tLen;

    const nx = -tz;
    const nz = tx;

    leftPts.push([curr[0] + nx * halfW, curr[1] + nz * halfW]);
    rightPts.push([curr[0] - nx * halfW, curr[1] - nz * halfW]);
  }

  if (leftPts.length < 2) {
    return null;
  }

  const segCount = leftPts.length - 1;
  const positions = new Float32Array(segCount * 6 * 3);
  const normals = new Float32Array(segCount * 6 * 3);
  const uvs = new Float32Array(segCount * 6 * 2);

  let pIdx = 0;
  let uIdx = 0;
  const uvScaleV = 0.085;

  const pushVertex = (x: number, z: number, u: number, v: number): void => {
    positions[pIdx] = x;
    positions[pIdx + 1] = yOffset;
    positions[pIdx + 2] = z;
    normals[pIdx] = 0;
    normals[pIdx + 1] = 1;
    normals[pIdx + 2] = 0;
    pIdx += 3;
    uvs[uIdx] = u;
    uvs[uIdx + 1] = v;
    uIdx += 2;
  };

  for (let i = 0; i < segCount; i += 1) {
    const l0 = leftPts[i];
    const r0 = rightPts[i];
    const l1 = leftPts[i + 1];
    const r1 = rightPts[i + 1];
    const d0 = dists[i] ?? 0;
    const d1 = dists[i + 1] ?? d0;
    if (!l0 || !r0 || !l1 || !r1) {
      continue;
    }

    const v0 = d0 * uvScaleV;
    const v1 = d1 * uvScaleV;

    pushVertex(l0[0], l0[1], 0, v0);
    pushVertex(r1[0], r1[1], 1, v1);
    pushVertex(r0[0], r0[1], 1, v0);

    pushVertex(l0[0], l0[1], 0, v0);
    pushVertex(l1[0], l1[1], 0, v1);
    pushVertex(r1[0], r1[1], 1, v1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

/**
 * Extrude un bâtiment OSM en murs + toit avec AO bakée en vertex colors (0.58 au sol -> 1.0 au sommet)
 * pour ancrer réalistement les 4 000 bâtiments sur la rue à 0 ms GPU !
 */
function buildBuildingParts(
  building: MapBuilding,
  wallColorTmp: THREE.Color,
  roofColorTmp: THREE.Color
): { wallGeo: THREE.BufferGeometry; roofGeo: THREE.BufferGeometry | null } | null {
  const pts = cleanFootprint(building.footprint);
  if (pts.length < 3) {
    return null;
  }

  const area = signedAreaXZ(pts);
  if (Math.abs(area) < 4) {
    return null;
  }
  const ordered = area > 0 ? pts : [...pts].reverse();
  const h = Math.max(3, building.height);

  wallColorTmp.set(building.wallColor);
  roofColorTmp.set(building.roofColor);

  const edgeCount = ordered.length;
  const wallPositions = new Float32Array(edgeCount * 6 * 3);
  const wallNormals = new Float32Array(edgeCount * 6 * 3);
  const wallUvs = new Float32Array(edgeCount * 6 * 2);
  const wallColors = new Float32Array(edgeCount * 6 * 3);

  let wp = 0;
  let wu = 0;
  const uvMeters = 12;
  const GROUND_AO = 0.58;

  const pushWallVert = (
    x: number,
    y: number,
    z: number,
    nx: number,
    nz: number,
    u: number,
    v: number,
    aoFactor: number
  ): void => {
    wallPositions[wp] = x;
    wallPositions[wp + 1] = y;
    wallPositions[wp + 2] = z;
    wallNormals[wp] = nx;
    wallNormals[wp + 1] = 0;
    wallNormals[wp + 2] = nz;
    wallColors[wp] = wallColorTmp.r * aoFactor;
    wallColors[wp + 1] = wallColorTmp.g * aoFactor;
    wallColors[wp + 2] = wallColorTmp.b * aoFactor;
    wp += 3;
    wallUvs[wu] = u;
    wallUvs[wu + 1] = v;
    wu += 2;
  };

  for (let i = 0; i < edgeCount; i += 1) {
    const a = ordered[i];
    const b = ordered[(i + 1) % edgeCount];
    if (!a || !b) {
      continue;
    }
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const segLen = Math.hypot(dx, dz) || 1;
    const nx = dz / segLen;
    const nz = -dx / segLen;
    const uSpan = segLen / uvMeters;
    const vSpan = h / uvMeters;

    // Triangle 1 (A_bot, B_top, B_bot) avec gradient d'occlusion ambiante sol->sommet
    pushWallVert(a[0], 0, a[1], nx, nz, 0, 0, GROUND_AO);
    pushWallVert(b[0], h, b[1], nx, nz, uSpan, vSpan, 1.0);
    pushWallVert(b[0], 0, b[1], nx, nz, uSpan, 0, GROUND_AO);

    // Triangle 2 (A_bot, A_top, B_top)
    pushWallVert(a[0], 0, a[1], nx, nz, 0, 0, GROUND_AO);
    pushWallVert(a[0], h, a[1], nx, nz, 0, vSpan, 1.0);
    pushWallVert(b[0], h, b[1], nx, nz, uSpan, vSpan, 1.0);
  }

  const wallGeo = new THREE.BufferGeometry();
  wallGeo.setAttribute('position', new THREE.BufferAttribute(wallPositions, 3));
  wallGeo.setAttribute('normal', new THREE.BufferAttribute(wallNormals, 3));
  wallGeo.setAttribute('uv', new THREE.BufferAttribute(wallUvs, 2));
  wallGeo.setAttribute('color', new THREE.BufferAttribute(wallColors, 3));

  const contour = ordered.map((p) => new THREE.Vector2(p[0], p[1]));
  const faces = THREE.ShapeUtils.triangulateShape(contour, []);
  if (faces.length === 0) {
    return { wallGeo, roofGeo: null };
  }

  const roofPositions = new Float32Array(faces.length * 3 * 3);
  const roofNormals = new Float32Array(faces.length * 3 * 3);
  const roofUvs = new Float32Array(faces.length * 3 * 2);
  const roofColors = new Float32Array(faces.length * 3 * 3);

  let rp = 0;
  let ru = 0;

  const pushRoofVert = (x: number, z: number): void => {
    roofPositions[rp] = x;
    roofPositions[rp + 1] = h;
    roofPositions[rp + 2] = z;
    roofNormals[rp] = 0;
    roofNormals[rp + 1] = 1;
    roofNormals[rp + 2] = 0;
    roofColors[rp] = roofColorTmp.r;
    roofColors[rp + 1] = roofColorTmp.g;
    roofColors[rp + 2] = roofColorTmp.b;
    rp += 3;
    roofUvs[ru] = x * 0.05;
    roofUvs[ru + 1] = z * 0.05;
    ru += 2;
  };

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
    const ny = (p1[1] - p0[1]) * (p2[0] - p0[0]) - (p1[0] - p0[0]) * (p2[1] - p0[1]);
    if (ny >= 0) {
      pushRoofVert(p0[0], p0[1]);
      pushRoofVert(p1[0], p1[1]);
      pushRoofVert(p2[0], p2[1]);
    } else {
      pushRoofVert(p0[0], p0[1]);
      pushRoofVert(p2[0], p2[1]);
      pushRoofVert(p1[0], p1[1]);
    }
  }

  const roofGeo = new THREE.BufferGeometry();
  roofGeo.setAttribute('position', new THREE.BufferAttribute(roofPositions, 3));
  roofGeo.setAttribute('normal', new THREE.BufferAttribute(roofNormals, 3));
  roofGeo.setAttribute('uv', new THREE.BufferAttribute(roofUvs, 2));
  roofGeo.setAttribute('color', new THREE.BufferAttribute(roofColors, 3));

  return { wallGeo, roofGeo };
}

function buildPolygonFlatGeometry(
  polygon: readonly Vec2Tuple[],
  yLevel: number
): THREE.BufferGeometry | null {
  const pts = cleanFootprint(polygon);
  if (pts.length < 3) {
    return null;
  }
  const contour = pts.map((p) => new THREE.Vector2(p[0], p[1]));
  const faces = THREE.ShapeUtils.triangulateShape(contour, []);
  if (faces.length === 0) {
    return null;
  }

  const positions = new Float32Array(faces.length * 3 * 3);
  const normals = new Float32Array(faces.length * 3 * 3);
  const uvs = new Float32Array(faces.length * 3 * 2);

  let pi = 0;
  let ui = 0;
  const push = (x: number, z: number): void => {
    positions[pi] = x;
    positions[pi + 1] = yLevel;
    positions[pi + 2] = z;
    normals[pi] = 0;
    normals[pi + 1] = 1;
    normals[pi + 2] = 0;
    pi += 3;
    uvs[ui] = x * 0.04;
    uvs[ui + 1] = z * 0.04;
    ui += 2;
  };

  for (const tri of faces) {
    const i0 = tri[0];
    const i1 = tri[1];
    const i2 = tri[2];
    if (i0 === undefined || i1 === undefined || i2 === undefined) {
      continue;
    }
    const p0 = pts[i0];
    const p1 = pts[i1];
    const p2 = pts[i2];
    if (!p0 || !p1 || !p2) {
      continue;
    }
    const ny = (p1[1] - p0[1]) * (p2[0] - p0[0]) - (p1[0] - p0[0]) * (p2[1] - p0[1]);
    if (ny >= 0) {
      push(p0[0], p0[1]);
      push(p1[0], p1[1]);
      push(p2[0], p2[1]);
    } else {
      push(p0[0], p0[1]);
      push(p2[0], p2[1]);
      push(p1[0], p1[1]);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

/**
 * Construit toute la ville OSM de Lomé (TGOGO Ultra Engine, < 95 draw calls) :
 * - Sol urbain organique PBR sans couture + Plage PBR + Océan Atlantique Translucide Fresnel GLSL
 * - Parcs fusionnés en 1 seul Mesh
 * - Routes OSM PBR (normal + roughness traces pneus) fusionnées par classe via mergeGeometries
 * - 4 000 bâtiments OSM PBR + AO bakée en vertex colors sur 16 chunks 4×4
 * - Arbres tropicaux feuillus multi-couronnes alphaTest + lampadaires volumétriques + piles de pneus en InstancedMesh
 */
export class CityBuilder {
  public readonly group = new THREE.Group();

  private oceanHandle: OceanShaderHandle | null = null;
  private streetConeMat: THREE.ShaderMaterial | null = null;
  private streetBulbMat: THREE.MeshStandardMaterial | null = null;
  private parkMat: THREE.MeshStandardMaterial | null = null;
  private readonly clonedTexturePairs: Array<{
    readonly clone: THREE.Texture;
    readonly source: THREE.Texture;
  }> = [];
  private readonly refreshableMaterials: THREE.MeshStandardMaterial[] = [];

  constructor(
    mapData: MapData,
    textures: ProceduralTextures,
    lighting: LightingController,
    registry: DisposableRegistry
  ) {
    this.group.name = 'LomeCity';

    this.buildTerrainBeachAndOcean(mapData, textures, registry);
    this.buildParks(mapData, textures, registry);
    this.buildRoads(mapData, textures, registry);
    this.buildLomeCurbsAndSidewalks(mapData, textures, registry);
    if (!mapData.tilesManifest) {
      this.buildChunkedBuildings(mapData, textures, lighting, registry);
    }
    this.buildLomeProps(mapData, textures, lighting, registry);
  }

  /**
   * Synchronise les clones de textures répétées (sol latérite, herbe parcs) et marque
   * les matériaux urbains à rafraîchir après l'hydratation PBR Poly Haven (`hydratePhotoPbr`).
   */
  public refreshTextures(): void {
    for (const pair of this.clonedTexturePairs) {
      if (pair.clone.image !== pair.source.image) {
        pair.clone.image = pair.source.image;
      }
      pair.clone.needsUpdate = true;
    }
    for (const mat of this.refreshableMaterials) {
      mat.needsUpdate = true;
    }
  }

  public setSatelliteActive(active: boolean): void {
    if (!this.parkMat) {
      return;
    }
    this.parkMat.transparent = active;
    this.parkMat.opacity = active ? 0.28 : 1.0;
    this.parkMat.depthWrite = !active;
    this.parkMat.needsUpdate = true;
  }

  private cloneRepeatedTexture(
    source: THREE.Texture,
    repeatX: number,
    repeatY: number,
    registry: DisposableRegistry
  ): THREE.Texture {
    const cloned = source.clone();
    cloned.repeat.set(repeatX, repeatY);
    cloned.wrapS = THREE.RepeatWrapping;
    cloned.wrapT = THREE.RepeatWrapping;
    cloned.needsUpdate = true;
    registry.trackTexture(cloned);
    this.clonedTexturePairs.push({ clone: cloned, source });
    return cloned;
  }

  private buildTerrainBeachAndOcean(
    mapData: MapData,
    textures: ProceduralTextures,
    registry: DisposableRegistry
  ): void {
    const b = mapData.bounds;
    const centerX = (b.minX + b.maxX) * 0.5;
    const centerZ = (b.minZ + b.maxZ) * 0.5;
    const width = b.maxX - b.minX + 1400;
    const depth = b.maxZ - b.minZ + 1400;

    // 1. Sol urbain organique PBR (latérite + végétation tuilable sans effet damier)
    const groundMap = this.cloneRepeatedTexture(textures.urbanGroundMap, 240, 220, registry);
    const groundNormal = this.cloneRepeatedTexture(textures.urbanGroundNormal, 240, 220, registry);
    const groundRough = this.cloneRepeatedTexture(textures.urbanGroundRoughness, 240, 220, registry);

    const groundGeo = registry.trackGeometry(new THREE.PlaneGeometry(width, depth));
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: groundMap,
        normalMap: groundNormal,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: groundRough,
        roughness: 1.0,
        metalness: 0.0,
      })
    );
    this.refreshableMaterials.push(groundMat);
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.position.set(centerX, -0.02, centerZ);
    groundMesh.receiveShadow = true;
    this.group.add(groundMesh);

    // 2. Plage de sable doré PBR suivant le vrai trait de côte OSM
    const coastSteps = 44;
    const xStart = b.minX - 600;
    const xEnd = b.maxX + 600;
    const beachPos = new Float32Array((coastSteps + 1) * 2 * 3);
    const beachNorm = new Float32Array((coastSteps + 1) * 2 * 3);
    const beachUv = new Float32Array((coastSteps + 1) * 2 * 2);
    const beachIdx: number[] = [];

    for (let i = 0; i <= coastSteps; i += 1) {
      const t = i / coastSteps;
      const x = xStart + (xEnd - xStart) * t;
      const cz = sampleCoastlineZ(x, mapData.coastline);
      const zNorth = cz - 215;
      const zSouth = cz + 55; // Prolongé sous l'eau peu profonde pour la translucidité côtière

      const baseV = i * 2;
      beachPos[baseV * 3] = x;
      beachPos[baseV * 3 + 1] = 0.014;
      beachPos[baseV * 3 + 2] = zNorth;
      beachNorm[baseV * 3 + 1] = 1;
      beachUv[baseV * 2] = t * 34;
      beachUv[baseV * 2 + 1] = 0;

      beachPos[(baseV + 1) * 3] = x;
      beachPos[(baseV + 1) * 3 + 1] = -0.35;
      beachPos[(baseV + 1) * 3 + 2] = zSouth;
      beachNorm[(baseV + 1) * 3 + 1] = 1;
      beachUv[(baseV + 1) * 2] = t * 34;
      beachUv[(baseV + 1) * 2 + 1] = 5;

      if (i < coastSteps) {
        const a = baseV;
        const bIdx = baseV + 1;
        const c = baseV + 2;
        const d = baseV + 3;
        beachIdx.push(a, bIdx, d, a, d, c);
      }
    }

    const beachGeo = registry.trackGeometry(new THREE.BufferGeometry());
    beachGeo.setAttribute('position', new THREE.BufferAttribute(beachPos, 3));
    beachGeo.setAttribute('normal', new THREE.BufferAttribute(beachNorm, 3));
    beachGeo.setAttribute('uv', new THREE.BufferAttribute(beachUv, 2));
    beachGeo.setIndex(beachIdx);

    const beachMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: textures.sandTexture,
        normalMap: textures.sandNormal,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: textures.sandRoughness,
        roughness: 1.0,
        metalness: 0.02,
      })
    );
    this.refreshableMaterials.push(beachMat);
    const beachMesh = new THREE.Mesh(beachGeo, beachMat);
    beachMesh.receiveShadow = true;
    this.group.add(beachMesh);

    // 3. Océan Atlantique Translucide & Réfléchissant (Shader Fresnel temps réel + écume côtière intégrée)
    const oceanCols = 42;
    const oceanRows = 16;
    const oceanVerts = (oceanCols + 1) * (oceanRows + 1);
    const oceanPos = new Float32Array(oceanVerts * 3);
    const oceanNorm = new Float32Array(oceanVerts * 3);
    const oceanUv = new Float32Array(oceanVerts * 2);
    const oceanIndices: number[] = [];

    for (let r = 0; r <= oceanRows; r += 1) {
      const rt = r / oceanRows;
      // Répartition non linéaire : plus dense près du rivage pour de belles vagues côtières
      const distOffshore = Math.pow(rt, 1.55) * 1650;
      for (let c = 0; c <= oceanCols; c += 1) {
        const ct = c / oceanCols;
        const x = xStart + (xEnd - xStart) * ct;
        const cz = sampleCoastlineZ(x, mapData.coastline);
        const z = cz - 14 + distOffshore;
        const idx = r * (oceanCols + 1) + c;
        oceanPos[idx * 3] = x;
        oceanPos[idx * 3 + 1] = -0.05;
        oceanPos[idx * 3 + 2] = z;
        oceanNorm[idx * 3 + 1] = 1;
        oceanUv[idx * 2] = ct;
        oceanUv[idx * 2 + 1] = rt; // 0 = rivage, 1 = large

        if (r < oceanRows && c < oceanCols) {
          const i0 = idx;
          const i1 = idx + 1;
          const i2 = idx + (oceanCols + 1);
          const i3 = i2 + 1;
          oceanIndices.push(i0, i2, i3, i0, i3, i1);
        }
      }
    }

    const oceanGeo = registry.trackGeometry(new THREE.BufferGeometry());
    oceanGeo.setAttribute('position', new THREE.BufferAttribute(oceanPos, 3));
    oceanGeo.setAttribute('normal', new THREE.BufferAttribute(oceanNorm, 3));
    oceanGeo.setAttribute('uv', new THREE.BufferAttribute(oceanUv, 2));
    oceanGeo.setIndex(oceanIndices);

    this.oceanHandle = createOceanShaderMaterial(registry);
    const oceanMesh = new THREE.Mesh(oceanGeo, this.oceanHandle.material);
    oceanMesh.renderOrder = 2;
    this.group.add(oceanMesh);
  }

  private buildParks(
    mapData: MapData,
    textures: ProceduralTextures,
    registry: DisposableRegistry
  ): void {
    const parkGeos: THREE.BufferGeometry[] = [];
    for (const park of mapData.parks) {
      const geo = buildPolygonFlatGeometry(park.polygon, 0.018);
      if (geo) {
        parkGeos.push(geo);
      }
    }
    if (parkGeos.length === 0) {
      return;
    }

    const merged = mergeGeometries(parkGeos, false);
    for (const g of parkGeos) {
      g.dispose();
    }
    if (!merged) {
      return;
    }

    registry.trackGeometry(merged);
    const parkMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: textures.parkGrassDiffuse,
        normalMap: textures.parkGrassNormal,
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughnessMap: textures.parkGrassRoughness,
        color: 0x6b7d4e,
        roughness: 0.94,
        metalness: 0.0,
      })
    );
    this.parkMat = parkMat;
    this.refreshableMaterials.push(parkMat);
    const parkMesh = new THREE.Mesh(merged, parkMat);
    parkMesh.receiveShadow = true;
    this.group.add(parkMesh);
  }

  private buildRoads(
    mapData: MapData,
    textures: ProceduralTextures,
    registry: DisposableRegistry
  ): void {
    const classes: ReadonlyArray<{
      kind: RoadKind;
      y: number;
      texture: THREE.CanvasTexture;
      color: number;
      polygonOffsetFactor: number;
    }> = [
      {
        kind: 'primary',
        y: 0.06,
        texture: textures.asphaltPrimary,
        color: 0xcdd2d8,
        polygonOffsetFactor: -4,
      },
      {
        kind: 'secondary',
        y: 0.05,
        texture: textures.asphaltSecondary,
        color: 0xc2c7cd,
        polygonOffsetFactor: -3,
      },
      {
        kind: 'tertiary',
        y: 0.04,
        texture: textures.asphaltSecondary,
        color: 0xdce0e6,
        polygonOffsetFactor: -2,
      },
      {
        kind: 'residential',
        y: 0.03,
        texture: textures.asphaltSecondary,
        color: 0xc8ced6,
        polygonOffsetFactor: -1,
      },
    ];

    const grouped: Record<RoadKind, THREE.BufferGeometry[]> = {
      primary: [],
      secondary: [],
      tertiary: [],
      residential: [],
    };

    const yLookup: Record<RoadKind, number> = {
      primary: 0.06,
      secondary: 0.05,
      tertiary: 0.04,
      residential: 0.03,
    };

    for (const road of mapData.roads) {
      const geo = buildRoadRibbonGeometry(road, yLookup[road.kind]);
      if (geo) {
        grouped[road.kind].push(geo);
      }
    }

    for (const cfg of classes) {
      const list = grouped[cfg.kind];
      if (list.length === 0) {
        continue;
      }
      const merged = mergeGeometries(list, false);
      for (const g of list) {
        g.dispose();
      }
      if (!merged) {
        continue;
      }
      registry.trackGeometry(merged);

      // Asphalte PBR complet : normalMap grain bitume + roughnessMap traces pneus
      const mat = registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: cfg.texture,
          normalMap: textures.asphaltNormal,
          normalScale: new THREE.Vector2(0.85, 0.85),
          roughnessMap: textures.asphaltRoughness,
          roughness: 0.94,
          metalness: 0.03,
          envMapIntensity: 0.62,
          color: cfg.color,
          polygonOffset: true,
          polygonOffsetFactor: cfg.polygonOffsetFactor,
          polygonOffsetUnits: -1,
        })
      );
      this.refreshableMaterials.push(mat);

      const mesh = new THREE.Mesh(merged, mat);
      mesh.receiveShadow = true;
      mesh.name = `Roads_${cfg.kind}`;
      this.group.add(mesh);
    }
  }

  /**
   * Construit en 1 seul mesh fusionné les bordures rouge-blanc iconiques des avenues de Lomé
   * (`#C82828` / `#F1F5F9` en vertexColors, 0.15 m de haut) + trottoirs pavés le long des axes
   * `primary` et `secondary` (en retrait du bitume pour une lisibilité façon Ride 228).
   */
  private buildLomeCurbsAndSidewalks(
    mapData: MapData,
    textures: ProceduralTextures,
    registry: DisposableRegistry
  ): void {
    const curbPos: number[] = [];
    const curbNorm: number[] = [];
    const curbUv: number[] = [];
    const curbCol: number[] = [];

    const walkPos: number[] = [];
    const walkNorm: number[] = [];
    const walkUv: number[] = [];

    const redCol = new THREE.Color('#C82828');
    const whiteCol = new THREE.Color('#F1F5F9');

    const curbH = 0.15;
    const curbW = 0.24;
    const sidewalkW = 1.55;
    const walkY = 0.125;
    const stripeLen = 2.4;

    const pushCurbVert = (
      x: number,
      y: number,
      z: number,
      nx: number,
      ny: number,
      nz: number,
      u: number,
      v: number,
      col: THREE.Color
    ): void => {
      curbPos.push(x, y, z);
      curbNorm.push(nx, ny, nz);
      curbUv.push(u, v);
      curbCol.push(col.r, col.g, col.b);
    };

    const pushWalkVert = (x: number, z: number, u: number, v: number): void => {
      walkPos.push(x, walkY, z);
      walkNorm.push(0, 1, 0);
      walkUv.push(u, v);
    };

    for (const road of mapData.roads) {
      if (road.kind !== 'primary' && road.kind !== 'secondary') {
        continue;
      }
      const pts = road.points;
      if (pts.length < 2) {
        continue;
      }
      const halfW = Math.max(2.6, road.width * 0.5);
      const curbInner = halfW + 0.08;
      const curbOuter = curbInner + curbW;
      const walkOuter = curbOuter + sidewalkW;

      let stripeIdx = 0;
      for (let i = 0; i < pts.length - 1; i += 1) {
        const a = pts[i];
        const b = pts[i + 1];
        if (!a || !b) {
          continue;
        }
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const segLen = Math.hypot(dx, dz);
        if (segLen < 4.5) {
          continue;
        }
        const tx = dx / segLen;
        const tz = dz / segLen;
        const nxBase = -tz;
        const nzBase = tx;

        const steps = Math.max(1, Math.min(28, Math.round(segLen / stripeLen)));
        const stepLen = segLen / steps;

        for (const side of [-1, 1] as const) {
          const sx = nxBase * side;
          const sz = nzBase * side;

          // Trottoir pavé continu le long du segment
          const wIn0x = a[0] + sx * curbOuter;
          const wIn0z = a[1] + sz * curbOuter;
          const wOut0x = a[0] + sx * walkOuter;
          const wOut0z = a[1] + sz * walkOuter;
          const wIn1x = b[0] + sx * curbOuter;
          const wIn1z = b[1] + sz * curbOuter;
          const wOut1x = b[0] + sx * walkOuter;
          const wOut1z = b[1] + sz * walkOuter;

          const uWalk = segLen / 3.2;
          const vWalk = sidewalkW / 3.2;
          if (side > 0) {
            pushWalkVert(wIn0x, wIn0z, 0, 0);
            pushWalkVert(wOut1x, wOut1z, uWalk, vWalk);
            pushWalkVert(wOut0x, wOut0z, 0, vWalk);

            pushWalkVert(wIn0x, wIn0z, 0, 0);
            pushWalkVert(wIn1x, wIn1z, uWalk, 0);
            pushWalkVert(wOut1x, wOut1z, uWalk, vWalk);
          } else {
            pushWalkVert(wIn0x, wIn0z, 0, 0);
            pushWalkVert(wOut0x, wOut0z, 0, vWalk);
            pushWalkVert(wOut1x, wOut1z, uWalk, vWalk);

            pushWalkVert(wIn0x, wIn0z, 0, 0);
            pushWalkVert(wOut1x, wOut1z, uWalk, vWalk);
            pushWalkVert(wIn1x, wIn1z, uWalk, 0);
          }

          // Bordure alternée rouge #C82828 / blanc #F1F5F9 (dessus + face tournée vers la route)
          for (let s = 0; s < steps; s += 1) {
            const t0 = s * stepLen;
            const t1 = (s + 1) * stepLen;
            const col = (stripeIdx + s) % 2 === 0 ? redCol : whiteCol;

            const p0x = a[0] + tx * t0;
            const p0z = a[1] + tz * t0;
            const p1x = a[0] + tx * t1;
            const p1z = a[1] + tz * t1;

            const in0x = p0x + sx * curbInner;
            const in0z = p0z + sz * curbInner;
            const out0x = p0x + sx * curbOuter;
            const out0z = p0z + sz * curbOuter;
            const in1x = p1x + sx * curbInner;
            const in1z = p1z + sz * curbInner;
            const out1x = p1x + sx * curbOuter;
            const out1z = p1z + sz * curbOuter;

            const u0 = t0 * 0.25;
            const u1 = t1 * 0.25;

            // Face supérieure de la bordure (normale +Y)
            if (side > 0) {
              pushCurbVert(in0x, curbH, in0z, 0, 1, 0, u0, 0, col);
              pushCurbVert(out1x, curbH, out1z, 0, 1, 0, u1, 1, col);
              pushCurbVert(out0x, curbH, out0z, 0, 1, 0, u0, 1, col);

              pushCurbVert(in0x, curbH, in0z, 0, 1, 0, u0, 0, col);
              pushCurbVert(in1x, curbH, in1z, 0, 1, 0, u1, 0, col);
              pushCurbVert(out1x, curbH, out1z, 0, 1, 0, u1, 1, col);

              // Face verticale côté chaussée (normale -sx, -sz)
              pushCurbVert(in0x, 0.02, in0z, -sx, 0, -sz, u0, 0, col);
              pushCurbVert(in1x, curbH, in1z, -sx, 0, -sz, u1, 1, col);
              pushCurbVert(in1x, 0.02, in1z, -sx, 0, -sz, u1, 0, col);

              pushCurbVert(in0x, 0.02, in0z, -sx, 0, -sz, u0, 0, col);
              pushCurbVert(in0x, curbH, in0z, -sx, 0, -sz, u0, 1, col);
              pushCurbVert(in1x, curbH, in1z, -sx, 0, -sz, u1, 1, col);
            } else {
              pushCurbVert(in0x, curbH, in0z, 0, 1, 0, u0, 0, col);
              pushCurbVert(out0x, curbH, out0z, 0, 1, 0, u0, 1, col);
              pushCurbVert(out1x, curbH, out1z, 0, 1, 0, u1, 1, col);

              pushCurbVert(in0x, curbH, in0z, 0, 1, 0, u0, 0, col);
              pushCurbVert(out1x, curbH, out1z, 0, 1, 0, u1, 1, col);
              pushCurbVert(in1x, curbH, in1z, 0, 1, 0, u1, 0, col);

              // Face verticale côté chaussée (normale -sx, -sz)
              pushCurbVert(in0x, 0.02, in0z, -sx, 0, -sz, u0, 0, col);
              pushCurbVert(in1x, 0.02, in1z, -sx, 0, -sz, u1, 0, col);
              pushCurbVert(in1x, curbH, in1z, -sx, 0, -sz, u1, 1, col);

              pushCurbVert(in0x, 0.02, in0z, -sx, 0, -sz, u0, 0, col);
              pushCurbVert(in1x, curbH, in1z, -sx, 0, -sz, u1, 1, col);
              pushCurbVert(in0x, curbH, in0z, -sx, 0, -sz, u0, 1, col);
            }
          }
        }
        stripeIdx += steps;
      }
    }

    if (curbPos.length > 0) {
      const curbGeo = registry.trackGeometry(new THREE.BufferGeometry());
      curbGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbPos, 3));
      curbGeo.setAttribute('normal', new THREE.Float32BufferAttribute(curbNorm, 3));
      curbGeo.setAttribute('uv', new THREE.Float32BufferAttribute(curbUv, 2));
      curbGeo.setAttribute('color', new THREE.Float32BufferAttribute(curbCol, 3));
      curbGeo.computeBoundingSphere();

      const curbMat = registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          normalMap: textures.sidewalkNormal,
          normalScale: new THREE.Vector2(0.45, 0.45),
          roughness: 0.78,
          metalness: 0.04,
        })
      );
      this.refreshableMaterials.push(curbMat);
      const curbMesh = new THREE.Mesh(curbGeo, curbMat);
      curbMesh.name = 'LomeRedWhiteCurbs';
      curbMesh.receiveShadow = true;
      this.group.add(curbMesh);
    }

    if (walkPos.length > 0) {
      const walkGeo = registry.trackGeometry(new THREE.BufferGeometry());
      walkGeo.setAttribute('position', new THREE.Float32BufferAttribute(walkPos, 3));
      walkGeo.setAttribute('normal', new THREE.Float32BufferAttribute(walkNorm, 3));
      walkGeo.setAttribute('uv', new THREE.Float32BufferAttribute(walkUv, 2));
      walkGeo.computeBoundingSphere();

      const walkMat = registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: textures.sidewalkDiffuse,
          normalMap: textures.sidewalkNormal,
          normalScale: new THREE.Vector2(0.65, 0.65),
          roughnessMap: textures.sidewalkRoughness,
          roughness: 0.92,
          metalness: 0.02,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        })
      );
      this.refreshableMaterials.push(walkMat);
      const walkMesh = new THREE.Mesh(walkGeo, walkMat);
      walkMesh.name = 'LomeSidewalks';
      walkMesh.receiveShadow = true;
      this.group.add(walkMesh);
    }
  }

  private buildChunkedBuildings(
    mapData: MapData,
    textures: ProceduralTextures,
    lighting: LightingController,
    registry: DisposableRegistry
  ): void {
    const chunkCount = Math.max(1, mapData.grid.cols * mapData.grid.rows);
    const wallBuckets: THREE.BufferGeometry[][] = Array.from({ length: chunkCount }, () => []);
    const roofBuckets: THREE.BufferGeometry[][] = Array.from({ length: chunkCount }, () => []);

    const wallColorTmp = new THREE.Color();
    const roofColorTmp = new THREE.Color();

    for (const bldg of mapData.buildings) {
      const parts = buildBuildingParts(bldg, wallColorTmp, roofColorTmp);
      if (!parts) {
        continue;
      }
      const cIdx = Math.max(0, Math.min(chunkCount - 1, bldg.chunk));
      wallBuckets[cIdx]?.push(parts.wallGeo);
      if (parts.roofGeo) {
        roofBuckets[cIdx]?.push(parts.roofGeo);
      }
    }

    // Façades PBR : crépi normalMap + fenêtres brillantes roughnessMap + AO bakée en vertex colors + fenêtres nuit
    const sharedWallMat = lighting.registerEmissiveMaterial(
      registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: textures.facadeDiffuse,
          normalMap: textures.facadeNormal,
          normalScale: new THREE.Vector2(0.95, 0.95),
          roughnessMap: textures.facadeRoughness,
          emissiveMap: textures.facadeEmissive,
          emissive: new THREE.Color(0xffdfa0),
          emissiveIntensity: 0.04,
          vertexColors: true,
          roughness: 1.0,
          metalness: 0.14,
          envMapIntensity: 1.0,
        })
      ),
      1.05
    );

    const sharedRoofMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        normalMap: textures.urbanGroundNormal,
        normalScale: new THREE.Vector2(0.45, 0.45),
        vertexColors: true,
        roughness: 0.88,
        metalness: 0.04,
      })
    );

    for (let c = 0; c < chunkCount; c += 1) {
      const walls = wallBuckets[c];
      if (walls && walls.length > 0) {
        const mergedWalls = mergeGeometries(walls, false);
        for (const g of walls) {
          g.dispose();
        }
        if (mergedWalls) {
          mergedWalls.computeBoundingSphere();
          registry.trackGeometry(mergedWalls);
          const wallMesh = new THREE.Mesh(mergedWalls, sharedWallMat);
          wallMesh.castShadow = true;
          wallMesh.receiveShadow = true;
          wallMesh.frustumCulled = true;
          wallMesh.name = `BuildingsWalls_Chunk_${c}`;
          this.group.add(wallMesh);
        }
      }

      const roofs = roofBuckets[c];
      if (roofs && roofs.length > 0) {
        const mergedRoofs = mergeGeometries(roofs, false);
        for (const g of roofs) {
          g.dispose();
        }
        if (mergedRoofs) {
          mergedRoofs.computeBoundingSphere();
          registry.trackGeometry(mergedRoofs);
          const roofMesh = new THREE.Mesh(mergedRoofs, sharedRoofMat);
          roofMesh.receiveShadow = true;
          roofMesh.frustumCulled = true;
          roofMesh.name = `BuildingsRoofs_Chunk_${c}`;
          this.group.add(roofMesh);
        }
      }
    }
  }

  private buildLomeProps(
    mapData: MapData,
    textures: ProceduralTextures,
    lighting: LightingController,
    registry: DisposableRegistry
  ): void {
    // 1. Arbres tropicaux & cocotiers multi-couronnes feuillues (alphaTest) — 2 InstancedMesh
    const palmCoords: Array<{ x: number; z: number; scale: number; rotY: number }> = [];
    for (let x = mapData.bounds.minX + 60; x <= mapData.bounds.maxX - 40; x += 28) {
      const cz = sampleCoastlineZ(x, mapData.coastline);
      const jitterX = Math.sin(x * 0.13) * 6;
      const jitterZ = Math.cos(x * 0.09) * 16;
      palmCoords.push({
        x: x + jitterX,
        z: cz - 52 + jitterZ,
        scale: 0.9 + ((Math.abs(Math.floor(x)) % 5) * 0.08),
        rotY: (x * 0.37) % (Math.PI * 2),
      });
      if (Math.floor(x) % 2 === 0) {
        palmCoords.push({
          x: x - jitterX * 0.8,
          z: cz - 142 - jitterZ * 0.6,
          scale: 0.94 + ((Math.abs(Math.floor(x)) % 4) * 0.07),
          rotY: (x * 0.53) % (Math.PI * 2),
        });
      }
    }

    const isNearProtectedLandmark = (px: number, pz: number): boolean => {
      for (const lm of mapData.landmarks) {
        if (Math.hypot(px - lm.position[0], pz - lm.position[1]) < lm.exclusionRadius * 0.65) {
          return true;
        }
        if (Math.hypot(px - lm.entrancePosition[0], pz - lm.entrancePosition[1]) < 16) {
          return true;
        }
      }
      for (const mon of mapData.monuments) {
        if (Math.hypot(px - mon.position[0], pz - mon.position[1]) < mon.exclusionRadius * 0.65) {
          return true;
        }
      }
      return false;
    };

    // Helper : vérifie qu'un prop ne tombe pas sur la chaussée d'une route principale/secondaire
    const majorRoadSegs: Array<{ ax: number; az: number; bx: number; bz: number; clearanceSq: number }> = [];
    for (const road of mapData.roads) {
      if (road.kind !== 'primary' && road.kind !== 'secondary') {
        continue;
      }
      const clearance = road.width * 0.5 + 1.15;
      const clearanceSq = clearance * clearance;
      for (let i = 0; i < road.points.length - 1; i += 1) {
        const a = road.points[i];
        const b = road.points[i + 1];
        if (a && b) {
          majorRoadSegs.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], clearanceSq });
        }
      }
    }

    const isOnMajorRoad = (px: number, pz: number): boolean => {
      for (const s of majorRoadSegs) {
        const abx = s.bx - s.ax;
        const abz = s.bz - s.az;
        const lenSq = abx * abx + abz * abz;
        let t = 0;
        if (lenSq > 1e-6) {
          t = Math.max(0, Math.min(1, ((px - s.ax) * abx + (pz - s.az) * abz) / lenSq));
        }
        const dx = px - (s.ax + abx * t);
        const dz = pz - (s.az + abz * t);
        if (dx * dx + dz * dz < s.clearanceSq) {
          return true;
        }
      }
      return false;
    };

    let avenueTreeCount = 0;
    const maxAvenueTrees = 210;
    for (const road of mapData.roads) {
      if (road.kind !== 'primary' && road.kind !== 'secondary') {
        continue;
      }
      if (avenueTreeCount >= maxAvenueTrees) {
        break;
      }
      const sidewalkOffset = road.width * 0.5 + 3.4;
      let distAcc = 22;
      for (let i = 0; i < road.points.length - 1 && avenueTreeCount < maxAvenueTrees; i += 1) {
        const a = road.points[i];
        const b = road.points[i + 1];
        if (!a || !b) {
          continue;
        }
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const segLen = Math.hypot(dx, dz);
        if (segLen < 10) {
          continue;
        }
        distAcc += segLen;
        if (distAcc >= 42) {
          distAcc = 0;
          const mx = (a[0] + b[0]) * 0.5;
          const mz = (a[1] + b[1]) * 0.5;
          const nx = -dz / segLen;
          const nz = dx / segLen;
          const side = avenueTreeCount % 2 === 0 ? 1 : -1;
          const tx = mx + nx * sidewalkOffset * side;
          const tz = mz + nz * sidewalkOffset * side;
          if (!isNearProtectedLandmark(tx, tz) && !isOnMajorRoad(tx, tz)) {
            palmCoords.push({
              x: tx,
              z: tz,
              scale: 0.84 + (avenueTreeCount % 4) * 0.08,
              rotY: (avenueTreeCount * 1.13) % (Math.PI * 2),
            });
            avenueTreeCount += 1;
          }
        }
      }
    }

    // Arbres tropicaux additionnels dans les parcs OSM (densité naturelle)
    let parkTreeCount = 0;
    const maxParkTrees = 80;
    for (const park of mapData.parks) {
      if (parkTreeCount >= maxParkTrees || park.polygon.length < 3) {
        break;
      }
      let cx = 0;
      let cz = 0;
      for (const p of park.polygon) {
        cx += p[0];
        cz += p[1];
      }
      cx /= park.polygon.length;
      cz /= park.polygon.length;
      const samples: Vec2Tuple[] = [[cx, cz]];
      for (let i = 0; i < Math.min(3, park.polygon.length); i += 1) {
        const p = park.polygon[i];
        if (p) {
          samples.push([(cx + p[0]) * 0.5, (cz + p[1]) * 0.5]);
        }
      }
      for (const s of samples) {
        if (parkTreeCount >= maxParkTrees) {
          break;
        }
        if (
          s[1] < sampleCoastlineZ(s[0], mapData.coastline) - 24 &&
          !isNearProtectedLandmark(s[0], s[1]) &&
          !isOnMajorRoad(s[0], s[1])
        ) {
          palmCoords.push({
            x: s[0],
            z: s[1],
            scale: 0.92 + (parkTreeCount % 4) * 0.09,
            rotY: (parkTreeCount * 1.7) % (Math.PI * 2),
          });
          parkTreeCount += 1;
        }
      }
    }

    if (palmCoords.length > 0) {
      const trunkGeo = registry.trackGeometry(new THREE.CylinderGeometry(0.18, 0.34, 6.8, 7));
      trunkGeo.translate(0, 3.4, 0);
      const trunkMat = registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          color: 0x6f4a2e,
          normalMap: textures.urbanGroundNormal,
          normalScale: new THREE.Vector2(0.8, 0.8),
          roughness: 0.94,
        })
      );
      const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, palmCoords.length);
      trunkInst.castShadow = true;

      // Multi-couronne feuillue tropicale plus dense et naturelle (7 plans croisés multi-niveaux)
      const crownParts: THREE.BufferGeometry[] = [];
      const layerSpecs: ReadonlyArray<{ w: number; h: number; y: number; tilt: number; yaw: number }> = [
        { w: 6.2, h: 6.2, y: 0.25, tilt: Math.PI / 2, yaw: 0 },
        { w: 5.6, h: 5.6, y: 0.85, tilt: Math.PI / 2 + 0.3, yaw: 0.55 },
        { w: 5.6, h: 5.6, y: 0.85, tilt: Math.PI / 2 - 0.3, yaw: 2.05 },
        { w: 4.8, h: 4.8, y: 1.45, tilt: Math.PI / 2 + 0.18, yaw: 1.3 },
        { w: 5.0, h: 5.0, y: 0.65, tilt: 0.52, yaw: 0.85 },
        { w: 5.0, h: 5.0, y: 0.65, tilt: -0.52, yaw: 2.4 },
        { w: 4.4, h: 4.4, y: 1.15, tilt: 0.42, yaw: 1.65 },
      ];
      for (const ls of layerSpecs) {
        const plane = new THREE.PlaneGeometry(ls.w, ls.h).toNonIndexed();
        plane.rotateX(ls.tilt);
        plane.rotateY(ls.yaw);
        plane.translate(0, ls.y, 0);
        crownParts.push(plane);
      }

      const crownGeo = mergeGeometries(crownParts, false);
      for (const cg of crownParts) {
        cg.dispose();
      }
      if (crownGeo) {
        registry.trackGeometry(crownGeo);
        const crownMat = registry.trackMaterial(
          new THREE.MeshStandardMaterial({
            map: textures.foliageColorMap,
            alphaMap: textures.foliageAlphaMap,
            alphaTest: 0.45,
            color: 0x4f6b3a,
            side: THREE.DoubleSide,
            roughness: 0.78,
            metalness: 0.0,
            emissive: new THREE.Color(0x164a22),
            emissiveIntensity: 0.02,
          })
        );
        const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, palmCoords.length);
        crownInst.castShadow = true;

        const dummy = new THREE.Object3D();
        const leafTint = new THREE.Color();
        const tintPalette = [0xffffff, 0xe8f5e9, 0xdcedc8, 0xf1f8e9];

        for (let i = 0; i < palmCoords.length; i += 1) {
          const p = palmCoords[i];
          if (!p) {
            continue;
          }
          dummy.position.set(p.x, 0, p.z);
          dummy.rotation.set(0.06 * Math.sin(p.rotY), p.rotY, 0.06 * Math.cos(p.rotY));
          dummy.scale.setScalar(p.scale);
          dummy.updateMatrix();
          trunkInst.setMatrixAt(i, dummy.matrix);

          dummy.position.set(
            p.x + Math.sin(p.rotY) * 0.35 * p.scale,
            6.6 * p.scale,
            p.z + Math.cos(p.rotY) * 0.35 * p.scale
          );
          dummy.rotation.set(0, p.rotY, 0);
          dummy.scale.setScalar(p.scale);
          dummy.updateMatrix();
          crownInst.setMatrixAt(i, dummy.matrix);

          leafTint.setHex(tintPalette[i % tintPalette.length] ?? 0xffffff);
          crownInst.setColorAt(i, leafTint);
        }
        trunkInst.instanceMatrix.needsUpdate = true;
        crownInst.instanceMatrix.needsUpdate = true;
        if (crownInst.instanceColor) {
          crownInst.instanceColor.needsUpdate = true;
        }
        this.group.add(trunkInst, crownInst);
      }
    }

    // 2. Lampadaires le long des routes principales et secondaires + cônes volumétriques Fresnel nuit !
    const lampPositions: Array<{ x: number; z: number; yaw: number }> = [];
    const maxLamps = 150;
    for (const road of mapData.roads) {
      if (road.kind !== 'primary' && road.kind !== 'secondary') {
        continue;
      }
      if (lampPositions.length >= maxLamps) {
        break;
      }
      const offsetSide = road.width * 0.5 + 1.3;
      let distAcc = 0;
      for (let i = 0; i < road.points.length - 1; i += 1) {
        const a = road.points[i];
        const b = road.points[i + 1];
        if (!a || !b) {
          continue;
        }
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const segLen = Math.hypot(dx, dz);
        if (segLen < 8) {
          continue;
        }
        distAcc += segLen;
        if (distAcc >= 58 && lampPositions.length < maxLamps) {
          distAcc = 0;
          const mx = (a[0] + b[0]) * 0.5;
          const mz = (a[1] + b[1]) * 0.5;
          const nx = -dz / segLen;
          const nz = dx / segLen;
          lampPositions.push({
            x: mx + nx * offsetSide,
            z: mz + nz * offsetSide,
            yaw: Math.atan2(dx, dz),
          });
        }
      }
    }

    if (lampPositions.length > 0) {
      const poleGeo = registry.trackGeometry(new THREE.CylinderGeometry(0.11, 0.16, 7.6, 5));
      poleGeo.translate(0, 3.8, 0);
      const poleMat = registry.trackMaterial(
        new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.52, metalness: 0.6 })
      );
      const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, lampPositions.length);

      const bulbGeo = registry.trackGeometry(new THREE.BoxGeometry(0.85, 0.24, 0.45));
      this.streetBulbMat = lighting.registerEmissiveMaterial(
        registry.trackMaterial(
          new THREE.MeshStandardMaterial({
            color: 0xfef08a,
            emissive: new THREE.Color(0xfbbf24),
            emissiveIntensity: 0.1,
            roughness: 0.35,
          })
        ),
        1.6
      );
      const bulbInst = new THREE.InstancedMesh(bulbGeo, this.streetBulbMat, lampPositions.length);

      // Cônes de lumière volumétrique Fresnel doux sous chaque lampadaire (1 seul InstancedMesh !)
      const coneGeo = registry.trackGeometry(new THREE.CylinderGeometry(0.35, 4.2, 7.4, 10, 1, true));
      coneGeo.translate(0, -3.7, 0);
      this.streetConeMat = registry.trackMaterial(createVolumetricConeMaterial(0xffcf70, 0.28));
      const coneInst = new THREE.InstancedMesh(coneGeo, this.streetConeMat, lampPositions.length);
      lighting.registerNightObject(coneInst);

      const dummy = new THREE.Object3D();
      for (let i = 0; i < lampPositions.length; i += 1) {
        const lp = lampPositions[i];
        if (!lp) {
          continue;
        }
        dummy.position.set(lp.x, 0, lp.z);
        dummy.rotation.set(0, lp.yaw, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        poleInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(lp.x, 7.6, lp.z);
        dummy.updateMatrix();
        bulbInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(lp.x, 7.5, lp.z);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        coneInst.setMatrixAt(i, dummy.matrix);
      }
      poleInst.instanceMatrix.needsUpdate = true;
      bulbInst.instanceMatrix.needsUpdate = true;
      coneInst.instanceMatrix.needsUpdate = true;
      this.group.add(poleInst, bulbInst, coneInst);
    }

    // 3. Stands de vulcanisateurs (piles de pneus iconiques de Lomé) en 1 InstancedMesh
    const tirePositions: Array<{ x: number; z: number; y: number; rotX: number; rotZ: number }> = [];
    for (let i = 0; i < lampPositions.length; i += 5) {
      const lp = lampPositions[i];
      if (!lp) {
        continue;
      }
      const stackHeight = 3 + (i % 3);
      for (let t = 0; t < stackHeight; t += 1) {
        tirePositions.push({
          x: lp.x + 1.45 + (t % 2) * 0.08,
          z: lp.z + 0.9,
          y: 0.22 + t * 0.32,
          rotX: Math.PI / 2,
          rotZ: t * 0.4,
        });
      }
    }

    if (tirePositions.length > 0) {
      const tireGeo = registry.trackGeometry(new THREE.TorusGeometry(0.42, 0.16, 6, 12));
      const tireMat = registry.trackMaterial(
        new THREE.MeshStandardMaterial({ color: 0x1c1e24, roughness: 0.92, metalness: 0.06 })
      );
      const tireInst = new THREE.InstancedMesh(tireGeo, tireMat, tirePositions.length);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < tirePositions.length; i += 1) {
        const tp = tirePositions[i];
        if (!tp) {
          continue;
        }
        dummy.position.set(tp.x, tp.y, tp.z);
        dummy.rotation.set(tp.rotX, 0, tp.rotZ);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        tireInst.setMatrixAt(i, dummy.matrix);
      }
      tireInst.instanceMatrix.needsUpdate = true;
      this.group.add(tireInst);
    }

    // 4. Kiosques, étals de rue & parasols colorés wax sur les bas-côtés des avenues principales (2 InstancedMesh)
    const kioskSpots: Array<{ x: number; z: number; yaw: number; scale: number }> = [];
    const maxKiosks = 72;
    for (const road of mapData.roads) {
      if (road.kind !== 'primary' && road.kind !== 'secondary') {
        continue;
      }
      if (kioskSpots.length >= maxKiosks) {
        break;
      }
      const stallOffset = road.width * 0.5 + 3.05;
      let distAcc = 36;
      for (let i = 0; i < road.points.length - 1 && kioskSpots.length < maxKiosks; i += 1) {
        const a = road.points[i];
        const b = road.points[i + 1];
        if (!a || !b) {
          continue;
        }
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const segLen = Math.hypot(dx, dz);
        if (segLen < 12) {
          continue;
        }
        distAcc += segLen;
        if (distAcc >= 78) {
          distAcc = 0;
          const mx = (a[0] + b[0]) * 0.5;
          const mz = (a[1] + b[1]) * 0.5;
          const nx = -dz / segLen;
          const nz = dx / segLen;
          const side = kioskSpots.length % 2 === 0 ? -1 : 1;
          const kx = mx + nx * stallOffset * side;
          const kz = mz + nz * stallOffset * side;
          const coastZ = sampleCoastlineZ(kx, mapData.coastline);
          if (
            kz < coastZ - 26 &&
            !isNearProtectedLandmark(kx, kz) &&
            !isOnMajorRoad(kx, kz)
          ) {
            kioskSpots.push({
              x: kx,
              z: kz,
              yaw: Math.atan2(dx, dz),
              scale: 0.92 + (kioskSpots.length % 3) * 0.08,
            });
          }
        }
      }
    }

    if (kioskSpots.length > 0) {
      // Structure bois + mât central de parasol fusionnée en 1 géométrie
      const postGeo = new THREE.CylinderGeometry(0.055, 0.065, 2.55, 6).toNonIndexed();
      postGeo.translate(0, 1.28, 0);
      const tableTopGeo = new THREE.BoxGeometry(1.7, 0.12, 0.95).toNonIndexed();
      tableTopGeo.translate(0, 0.88, 0);
      const tableBaseGeo = new THREE.BoxGeometry(1.52, 0.82, 0.82).toNonIndexed();
      tableBaseGeo.translate(0, 0.41, 0);
      const frameMerged = mergeGeometries([postGeo, tableTopGeo, tableBaseGeo], false);
      postGeo.dispose();
      tableTopGeo.dispose();
      tableBaseGeo.dispose();

      const canopyGeo = registry.trackGeometry(new THREE.ConeGeometry(1.65, 0.65, 8));
      canopyGeo.translate(0, 2.68, 0);

      if (frameMerged) {
        registry.trackGeometry(frameMerged);
        const frameMat = registry.trackMaterial(
          new THREE.MeshStandardMaterial({
            map: textures.woodDeck,
            color: 0xd4a373,
            roughness: 0.88,
            metalness: 0.04,
          })
        );
        const canopyMat = registry.trackMaterial(
          new THREE.MeshStandardMaterial({
            map: textures.pagneWax,
            roughness: 0.72,
            metalness: 0.02,
          })
        );

        const frameInst = new THREE.InstancedMesh(frameMerged, frameMat, kioskSpots.length);
        const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyMat, kioskSpots.length);
        frameInst.castShadow = false;
        canopyInst.castShadow = true;

        const dummy = new THREE.Object3D();
        const tint = new THREE.Color();
        const parasolColors = [0xfef08a, 0xfca5a5, 0x86efac, 0x93c5fd, 0xfdba74, 0xffffff];

        for (let i = 0; i < kioskSpots.length; i += 1) {
          const ks = kioskSpots[i];
          if (!ks) {
            continue;
          }
          dummy.position.set(ks.x, 0.05, ks.z);
          dummy.rotation.set(0, ks.yaw, 0);
          dummy.scale.setScalar(ks.scale);
          dummy.updateMatrix();
          frameInst.setMatrixAt(i, dummy.matrix);
          canopyInst.setMatrixAt(i, dummy.matrix);

          tint.setHex(parasolColors[i % parasolColors.length] ?? 0xffffff);
          canopyInst.setColorAt(i, tint);
        }
        frameInst.instanceMatrix.needsUpdate = true;
        canopyInst.instanceMatrix.needsUpdate = true;
        if (canopyInst.instanceColor) {
          canopyInst.instanceColor.needsUpdate = true;
        }
        this.group.add(frameInst, canopyInst);
      }
    }
  }

  public update(
    _dt: number,
    elapsedSec: number,
    lighting: LightingPreset,
    sunDir: THREE.Vector3
  ): void {
    this.oceanHandle?.update(elapsedSec, lighting, sunDir);

    if (this.streetConeMat) {
      const uOpacity = this.streetConeMat.uniforms.uOpacity;
      if (uOpacity) {
        uOpacity.value = lighting === 'night' ? 0.32 : 0.14;
      }
    }
  }
}
