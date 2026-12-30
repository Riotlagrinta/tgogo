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

    // Normale latérale sur le plan XZ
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

    // Triangle 1 (winding vers +Y)
    pushVertex(l0[0], l0[1], 0, v0);
    pushVertex(r1[0], r1[1], 1, v1);
    pushVertex(r0[0], r0[1], 1, v0);

    // Triangle 2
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

function buildBuildingParts(
  building: MapBuilding,
  wallColorTmp: THREE.Color,
  roofColorTmp: THREE.Color
): { wallGeo: THREE.BufferGeometry; roofGeo: THREE.BufferGeometry | null } | null {
  const pts = cleanFootprint(building.footprint);
  if (pts.length < 3) {
    return null;
  }

  // Uniformise le sens pour garantir des normales orientées vers l'extérieur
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

  const pushWallVert = (
    x: number,
    y: number,
    z: number,
    nx: number,
    nz: number,
    u: number,
    v: number
  ): void => {
    wallPositions[wp] = x;
    wallPositions[wp + 1] = y;
    wallPositions[wp + 2] = z;
    wallNormals[wp] = nx;
    wallNormals[wp + 1] = 0;
    wallNormals[wp + 2] = nz;
    wallColors[wp] = wallColorTmp.r;
    wallColors[wp + 1] = wallColorTmp.g;
    wallColors[wp + 2] = wallColorTmp.b;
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
    // Avec aire > 0 en XZ, la normale sortante est (+dz, 0, -dx)
    const nx = dz / segLen;
    const nz = -dx / segLen;
    const uSpan = segLen / uvMeters;
    const vSpan = h / uvMeters;

    // Triangle 1 (A_bot, B_top, B_bot) => normale sortante
    pushWallVert(a[0], 0, a[1], nx, nz, 0, 0);
    pushWallVert(b[0], h, b[1], nx, nz, uSpan, vSpan);
    pushWallVert(b[0], 0, b[1], nx, nz, uSpan, 0);

    // Triangle 2 (A_bot, A_top, B_top)
    pushWallVert(a[0], 0, a[1], nx, nz, 0, 0);
    pushWallVert(a[0], h, a[1], nx, nz, 0, vSpan);
    pushWallVert(b[0], h, b[1], nx, nz, uSpan, vSpan);
  }

  const wallGeo = new THREE.BufferGeometry();
  wallGeo.setAttribute('position', new THREE.BufferAttribute(wallPositions, 3));
  wallGeo.setAttribute('normal', new THREE.BufferAttribute(wallNormals, 3));
  wallGeo.setAttribute('uv', new THREE.BufferAttribute(wallUvs, 2));
  wallGeo.setAttribute('color', new THREE.BufferAttribute(wallColors, 3));

  // Triangulation du toit terrasse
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
    // Vérifie la composante Y du produit vectoriel pour forcer une normale +Y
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
 * Construit toute la ville OSM de Lomé en respectant un budget strict (< 80 draw calls) :
 * - Sol urbain + Plage dorée + Océan Atlantique animé au Sud
 * - Parcs fusionnés en 1 seul Mesh
 * - Routes OSM fusionnées par classe via mergeGeometries
 * - 4 000 bâtiments OSM fusionnés en 16 chunks 4×4 (murs + toits)
 * - Props loméens (cocotiers, lampadaires + halos nuit, piles de pneus) en InstancedMesh
 */
export class CityBuilder {
  public readonly group = new THREE.Group();

  private oceanMesh: THREE.Mesh | null = null;
  private oceanBaseZ: Float32Array | null = null;
  private foamMesh: THREE.Mesh | null = null;
  private oceanMat: THREE.MeshStandardMaterial | null = null;
  private streetHaloMat: THREE.MeshBasicMaterial | null = null;
  private streetBulbMat: THREE.MeshStandardMaterial | null = null;

  constructor(
    mapData: MapData,
    textures: ProceduralTextures,
    lighting: LightingController,
    registry: DisposableRegistry
  ) {
    this.group.name = 'LomeCity';

    this.buildTerrainBeachAndOcean(mapData, textures, registry);
    this.buildParks(mapData, registry);
    this.buildRoads(mapData, textures, registry);
    this.buildChunkedBuildings(mapData, textures, lighting, registry);
    this.buildLomeProps(mapData, textures, lighting, registry);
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

    // 1. Sol urbain de base avec texture procédurale subtile latérite / dalles chaudes de Lomé
    const urbanGroundTex = this.createUrbanGroundTexture(registry);
    const groundGeo = registry.trackGeometry(new THREE.PlaneGeometry(width, depth));
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: urbanGroundTex,
        color: 0xe6d9c2,
        roughness: 0.95,
        metalness: 0.0,
      })
    );
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.position.set(centerX, -0.02, centerZ);
    groundMesh.receiveShadow = true;
    this.group.add(groundMesh);

    // 2. Plage de sable doré suivant le vrai trait de côte OSM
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
      const zSouth = cz + 30;

      const baseV = i * 2;
      beachPos[baseV * 3] = x;
      beachPos[baseV * 3 + 1] = 0.008;
      beachPos[baseV * 3 + 2] = zNorth;
      beachNorm[baseV * 3 + 1] = 1;
      beachUv[baseV * 2] = t * 28;
      beachUv[baseV * 2 + 1] = 0;

      beachPos[(baseV + 1) * 3] = x;
      beachPos[(baseV + 1) * 3 + 1] = -0.14;
      beachPos[(baseV + 1) * 3 + 2] = zSouth;
      beachNorm[(baseV + 1) * 3 + 1] = 1;
      beachUv[(baseV + 1) * 2] = t * 28;
      beachUv[(baseV + 1) * 2 + 1] = 4;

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
        color: 0xf4dca5,
        roughness: 0.94,
        metalness: 0.02,
      })
    );
    const beachMesh = new THREE.Mesh(beachGeo, beachMat);
    beachMesh.receiveShadow = true;
    this.group.add(beachMesh);

    // 3. Océan Atlantique (Sud, +Z après coastline) avec bande d'écume + vagues animées
    const oceanCols = 36;
    const oceanRows = 12;
    const oceanVerts = (oceanCols + 1) * (oceanRows + 1);
    const oceanPos = new Float32Array(oceanVerts * 3);
    const oceanNorm = new Float32Array(oceanVerts * 3);
    const oceanUv = new Float32Array(oceanVerts * 2);
    const oceanIndices: number[] = [];

    for (let r = 0; r <= oceanRows; r += 1) {
      const rt = r / oceanRows;
      for (let c = 0; c <= oceanCols; c += 1) {
        const ct = c / oceanCols;
        const x = xStart + (xEnd - xStart) * ct;
        const cz = sampleCoastlineZ(x, mapData.coastline);
        const z = cz - 8 + rt * 1550;
        const idx = r * (oceanCols + 1) + c;
        oceanPos[idx * 3] = x;
        oceanPos[idx * 3 + 1] = -0.1;
        oceanPos[idx * 3 + 2] = z;
        oceanNorm[idx * 3 + 1] = 1;
        oceanUv[idx * 2] = ct * 32;
        oceanUv[idx * 2 + 1] = rt * 22;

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
    this.oceanBaseZ = new Float32Array(oceanVerts);
    for (let i = 0; i < oceanVerts; i += 1) {
      this.oceanBaseZ[i] = oceanPos[i * 3 + 2] ?? 0;
    }

    this.oceanMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x0b7fa8,
        roughness: 0.28,
        metalness: 0.22,
      })
    );
    this.oceanMesh = new THREE.Mesh(oceanGeo, this.oceanMat);
    this.oceanMesh.receiveShadow = false;
    this.group.add(this.oceanMesh);

    // Ligne d'écume blanche côtière (1 draw call)
    const foamPos = new Float32Array((coastSteps + 1) * 2 * 3);
    const foamIdx: number[] = [];
    for (let i = 0; i <= coastSteps; i += 1) {
      const t = i / coastSteps;
      const x = xStart + (xEnd - xStart) * t;
      const cz = sampleCoastlineZ(x, mapData.coastline);
      const baseV = i * 2;
      foamPos[baseV * 3] = x;
      foamPos[baseV * 3 + 1] = -0.02;
      foamPos[baseV * 3 + 2] = cz - 14;
      foamPos[(baseV + 1) * 3] = x;
      foamPos[(baseV + 1) * 3 + 1] = -0.02;
      foamPos[(baseV + 1) * 3 + 2] = cz + 6;
      if (i < coastSteps) {
        foamIdx.push(baseV, baseV + 1, baseV + 3, baseV, baseV + 3, baseV + 2);
      }
    }
    const foamGeo = registry.trackGeometry(new THREE.BufferGeometry());
    foamGeo.setAttribute('position', new THREE.BufferAttribute(foamPos, 3));
    foamGeo.setIndex(foamIdx);
    foamGeo.computeVertexNormals();
    const foamMat = registry.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0xe0f7ff,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      })
    );
    this.foamMesh = new THREE.Mesh(foamGeo, foamMat);
    this.group.add(this.foamMesh);
  }

  private buildParks(mapData: MapData, registry: DisposableRegistry): void {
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
        color: 0x3b8c47,
        roughness: 0.92,
        metalness: 0.0,
      })
    );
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
        color: 0xffffff,
        polygonOffsetFactor: -4,
      },
      {
        kind: 'secondary',
        y: 0.05,
        texture: textures.asphaltSecondary,
        color: 0xf4f4f6,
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

      const mat = registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: cfg.texture,
          color: cfg.color,
          roughness: 0.88,
          metalness: 0.04,
          polygonOffset: true,
          polygonOffsetFactor: cfg.polygonOffsetFactor,
          polygonOffsetUnits: -1,
        })
      );

      const mesh = new THREE.Mesh(merged, mat);
      mesh.receiveShadow = true;
      mesh.name = `Roads_${cfg.kind}`;
      this.group.add(mesh);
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

    const sharedWallMat = lighting.registerEmissiveMaterial(
      registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: textures.facadeDiffuse,
          emissiveMap: textures.facadeEmissive,
          emissive: new THREE.Color(0xffdfa0),
          emissiveIntensity: 0.04,
          vertexColors: true,
          roughness: 0.85,
          metalness: 0.05,
        })
      ),
      1.0
    );

    const sharedRoofMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.02,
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
    // 1. Cocotiers bord de mer + alignements d'arbres/palmiers le long des avenues principales (toujours 2 InstancedMesh = 0 draw call en plus !)
    const palmCoords: Array<{ x: number; z: number; scale: number; rotY: number }> = [];
    for (let x = mapData.bounds.minX + 60; x <= mapData.bounds.maxX - 40; x += 28) {
      const cz = sampleCoastlineZ(x, mapData.coastline);
      const jitterX = Math.sin(x * 0.13) * 6;
      const jitterZ = Math.cos(x * 0.09) * 16;
      // Rangée bord de plage
      palmCoords.push({
        x: x + jitterX,
        z: cz - 52 + jitterZ,
        scale: 0.88 + ((Math.abs(Math.floor(x)) % 5) * 0.07),
        rotY: (x * 0.37) % (Math.PI * 2),
      });
      // Deuxième rangée près du boulevard côtier
      if (Math.floor(x) % 2 === 0) {
        palmCoords.push({
          x: x - jitterX * 0.8,
          z: cz - 142 - jitterZ * 0.6,
          scale: 0.92 + ((Math.abs(Math.floor(x)) % 4) * 0.07),
          rotY: (x * 0.53) % (Math.PI * 2),
        });
      }
    }

    // Alignements de cocotiers / palmiers urbains le long des grandes avenues (primary & secondary)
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

    let avenueTreeCount = 0;
    const maxAvenueTrees = 160;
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
        if (distAcc >= 48) {
          distAcc = 0;
          const mx = (a[0] + b[0]) * 0.5;
          const mz = (a[1] + b[1]) * 0.5;
          const nx = -dz / segLen;
          const nz = dx / segLen;
          const side = avenueTreeCount % 2 === 0 ? 1 : -1;
          const tx = mx + nx * sidewalkOffset * side;
          const tz = mz + nz * sidewalkOffset * side;
          if (!isNearProtectedLandmark(tx, tz)) {
            palmCoords.push({
              x: tx,
              z: tz,
              scale: 0.78 + (avenueTreeCount % 4) * 0.08,
              rotY: (avenueTreeCount * 1.13) % (Math.PI * 2),
            });
            avenueTreeCount += 1;
          }
        }
      }
    }

    if (palmCoords.length > 0) {
      const trunkGeo = registry.trackGeometry(new THREE.CylinderGeometry(0.18, 0.34, 7.2, 6));
      trunkGeo.translate(0, 3.6, 0);
      const trunkMat = registry.trackMaterial(
        new THREE.MeshStandardMaterial({ color: 0x7c5434, roughness: 0.92 })
      );
      const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, palmCoords.length);
      trunkInst.castShadow = true;

      // Couronne de palmes fusionnée (5 frondes inclinées -> 1 seul InstancedMesh!)
      const frondParts: THREE.BufferGeometry[] = [];
      for (let f = 0; f < 6; f += 1) {
        const angle = (f / 6) * Math.PI * 2;
        const frond = new THREE.ConeGeometry(0.85, 3.8, 4);
        frond.scale(1, 1, 0.25);
        frond.rotateX(Math.PI * 0.42);
        frond.translate(0, 0, 1.8);
        frond.rotateY(angle);
        frondParts.push(frond);
      }
      const crownGeo = mergeGeometries(frondParts, false);
      for (const fg of frondParts) {
        fg.dispose();
      }
      if (crownGeo) {
        registry.trackGeometry(crownGeo);
        const crownMat = registry.trackMaterial(
          new THREE.MeshStandardMaterial({ color: 0x267339, roughness: 0.82 })
        );
        const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, palmCoords.length);
        crownInst.castShadow = true;

        const dummy = new THREE.Object3D();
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
            p.x + Math.sin(p.rotY) * 0.4 * p.scale,
            7.1 * p.scale,
            p.z + Math.cos(p.rotY) * 0.4 * p.scale
          );
          dummy.rotation.set(0, p.rotY, 0);
          dummy.scale.setScalar(p.scale);
          dummy.updateMatrix();
          crownInst.setMatrixAt(i, dummy.matrix);
        }
        trunkInst.instanceMatrix.needsUpdate = true;
        crownInst.instanceMatrix.needsUpdate = true;
        this.group.add(trunkInst, crownInst);
      }
    }

    // 2. Lampadaires le long des routes principales et secondaires (3 InstancedMesh)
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
        new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6, metalness: 0.5 })
      );
      const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, lampPositions.length);

      const bulbGeo = registry.trackGeometry(new THREE.BoxGeometry(0.85, 0.24, 0.45));
      this.streetBulbMat = lighting.registerEmissiveMaterial(
        registry.trackMaterial(
          new THREE.MeshStandardMaterial({
            color: 0xfef08a,
            emissive: new THREE.Color(0xfbbf24),
            emissiveIntensity: 0.1,
            roughness: 0.4,
          })
        ),
        1.5
      );
      const bulbInst = new THREE.InstancedMesh(bulbGeo, this.streetBulbMat, lampPositions.length);

      // Halos lumineux nocturnes en croix (1 seul InstancedMesh pour tous les lampadaires !)
      const haloA = new THREE.PlaneGeometry(6.8, 6.8);
      const haloB = new THREE.PlaneGeometry(6.8, 6.8);
      haloB.rotateY(Math.PI / 2);
      const haloGeo = mergeGeometries([haloA, haloB], false);
      haloA.dispose();
      haloB.dispose();

      let haloInst: THREE.InstancedMesh | null = null;
      if (haloGeo) {
        registry.trackGeometry(haloGeo);
        this.streetHaloMat = registry.trackMaterial(
          new THREE.MeshBasicMaterial({
            map: textures.glowHalo,
            color: 0xffd27d,
            transparent: true,
            opacity: 0.62,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
          })
        );
        haloInst = new THREE.InstancedMesh(haloGeo, this.streetHaloMat, lampPositions.length);
        lighting.registerNightObject(haloInst);
      }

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

        if (haloInst) {
          dummy.position.set(lp.x, 7.2, lp.z);
          dummy.updateMatrix();
          haloInst.setMatrixAt(i, dummy.matrix);
        }
      }
      poleInst.instanceMatrix.needsUpdate = true;
      bulbInst.instanceMatrix.needsUpdate = true;
      this.group.add(poleInst, bulbInst);
      if (haloInst) {
        haloInst.instanceMatrix.needsUpdate = true;
        this.group.add(haloInst);
      }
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
        new THREE.MeshStandardMaterial({ color: 0x1c1e24, roughness: 0.94, metalness: 0.05 })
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
  }

  private createUrbanGroundTexture(registry: DisposableRegistry): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      // Base terre ocre / latérite claire loméenne
      ctx.fillStyle = '#D8C7AB';
      ctx.fillRect(0, 0, size, size);

      // Dalles / pavés urbains subtils (4×4 blocs)
      const tile = 64;
      for (let y = 0; y < size; y += tile) {
        for (let x = 0; x < size; x += tile) {
          const shade = ((x / tile + y / tile) % 2 === 0) ? 'rgba(255,248,234,0.14)' : 'rgba(155,112,72,0.09)';
          ctx.fillStyle = shade;
          ctx.fillRect(x + 1, y + 1, tile - 2, tile - 2);
          ctx.strokeStyle = 'rgba(120, 92, 64, 0.14)';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x + 0.75, y + 0.75, tile - 1.5, tile - 1.5);
        }
      }

      // Grain minéral latérite chaud et discret
      for (let i = 0; i < 1400; i += 1) {
        const gx = (i * 83) % size;
        const gy = (i * 157) % size;
        ctx.fillStyle =
          i % 3 === 0
            ? 'rgba(182, 114, 62, 0.11)'
            : i % 3 === 1
              ? 'rgba(255, 250, 240, 0.12)'
              : 'rgba(110, 88, 65, 0.08)';
        ctx.fillRect(gx, gy, 2, 2);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(165, 165);
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return registry.trackTexture(tex);
  }

  public update(_dt: number, elapsedSec: number, lighting: LightingPreset): void {
    // Ondulation légère de l'Océan Atlantique et va-et-vient de l'écume côtière
    if (this.oceanMesh && this.oceanBaseZ) {
      const posAttr = this.oceanMesh.geometry.getAttribute('position');
      if (posAttr instanceof THREE.BufferAttribute) {
        const count = posAttr.count;
        for (let i = 0; i < count; i += 1) {
          const x = posAttr.getX(i);
          const bz = this.oceanBaseZ[i] ?? 0;
          const wave = Math.sin(x * 0.015 + elapsedSec * 1.4) * 0.24 +
            Math.cos(bz * 0.02 - elapsedSec * 1.1) * 0.18;
          posAttr.setY(i, -0.1 + wave);
        }
        posAttr.needsUpdate = true;
      }
    }

    if (this.foamMesh) {
      this.foamMesh.position.z = Math.sin(elapsedSec * 1.35) * 3.8;
    }

    if (this.oceanMat) {
      if (lighting === 'night') {
        this.oceanMat.color.setHex(0x073452);
      } else if (lighting === 'sunset') {
        this.oceanMat.color.setHex(0x1b5c7a);
      } else {
        this.oceanMat.color.setHex(0x0b7fa8);
      }
    }

    if (this.streetHaloMat) {
      this.streetHaloMat.opacity = lighting === 'night' ? 0.68 : 0.36;
    }
  }
}
