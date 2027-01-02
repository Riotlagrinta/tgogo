import * as THREE from 'three';
import {
  latLonToTileXY,
  projectLatLonToLocal,
  tileXYToLatLon,
  unprojectLocalToLatLon,
} from '../../shared/geo';
import type { MapData, Vec2Tuple } from '../../shared/types';
import type { DisposableRegistry } from '../DisposableRegistry';
import { sampleCoastlineZ } from './CityBuilder';
import type { EffectiveQuality, ProceduralTextures } from './ProceduralTextures';

const SAT_ZOOM = 17;
const SAT_GROUND_Y = 0.006;
const SEAM_OVERLAP_METERS = 0.35;
const COAST_CLIP_MARGIN = 14;
const COAST_IGNORE_NORTH_MARGIN = 10;
const COAST_SUBDIV_COLS = 8;
const MAX_CONCURRENT_LOADS = 4;
const ERROR_BACKOFF_MS = 20_000;

interface LoadedSatTile {
  readonly key: string;
  readonly tx: number;
  readonly ty: number;
  readonly mesh: THREE.Mesh;
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.MeshStandardMaterial;
  readonly texture: THREE.Texture;
  lastTouchedFrame: number;
}

interface InFlightSatTile {
  readonly key: string;
  readonly tx: number;
  readonly ty: number;
  readonly img: HTMLImageElement;
  readonly geometry: THREE.BufferGeometry;
  cancelled: boolean;
}

/**
 * Sol satellite 3D Esri World Imagery (zoom 17 Web Mercator) projeté exactement
 * sur le repère métrique de Lomé (`y = 0.006`), avec clipping géométrique côtier
 * à 8 colonnes (zéro débordement sur l'océan Atlantique) et budget VRAM strict iPhone Safari iOS.
 */
export class SatelliteGroundManager {
  public readonly group = new THREE.Group();

  private readonly coastline: readonly Vec2Tuple[];
  private readonly maxCoastZ: number;
  private readonly isIos: boolean;

  private readonly sourceNormal: THREE.Texture;
  private readonly sourceRoughness: THREE.Texture;
  private readonly detailNormal: THREE.Texture;
  private readonly detailRoughness: THREE.Texture;

  private readonly loaded = new Map<string, LoadedSatTile>();
  private readonly inFlight = new Map<string, InFlightSatTile>();
  private readonly failedUntilMs = new Map<string, number>();

  private radius = 1;
  private lruMax = 12;
  private enabled = true;
  private frameCounter = 0;
  private lastCenterTx = -999_999;
  private lastCenterTy = -999_999;
  private lastPlayerX = 0;
  private lastPlayerZ = 0;
  private disposed = false;

  constructor(
    mapData: MapData,
    textures: ProceduralTextures,
    isIos: boolean,
    registry: DisposableRegistry
  ) {
    this.group.name = 'SatelliteGround3D';
    this.coastline = mapData.coastline;
    this.isIos = isIos;

    let maxZ = -Infinity;
    for (const pt of mapData.coastline) {
      if (pt[1] > maxZ) {
        maxZ = pt[1];
      }
    }
    this.maxCoastZ = Number.isFinite(maxZ) ? maxZ : 1150;

    this.sourceNormal = textures.urbanGroundNormal;
    this.sourceRoughness = textures.urbanGroundRoughness;

    this.detailNormal = textures.urbanGroundNormal.clone();
    this.detailNormal.wrapS = THREE.RepeatWrapping;
    this.detailNormal.wrapT = THREE.RepeatWrapping;
    this.detailNormal.repeat.set(18, 18);
    this.detailNormal.needsUpdate = true;
    registry.trackTexture(this.detailNormal);

    this.detailRoughness = textures.urbanGroundRoughness.clone();
    this.detailRoughness.wrapS = THREE.RepeatWrapping;
    this.detailRoughness.wrapT = THREE.RepeatWrapping;
    this.detailRoughness.repeat.set(18, 18);
    this.detailRoughness.needsUpdate = true;
    registry.trackTexture(this.detailRoughness);
  }

  public refreshDetailTextures(): void {
    if (this.disposed) {
      return;
    }
    if (this.detailNormal.image !== this.sourceNormal.image) {
      this.detailNormal.image = this.sourceNormal.image;
    }
    this.detailNormal.needsUpdate = true;

    if (this.detailRoughness.image !== this.sourceRoughness.image) {
      this.detailRoughness.image = this.sourceRoughness.image;
    }
    this.detailRoughness.needsUpdate = true;
  }

  public setQuality(q: EffectiveQuality, isMobileOrIos: boolean): void {
    if (isMobileOrIos || this.isIos || q === 'eco') {
      // Budget VRAM Safari iPhone iOS : 3×3 = 9 tuiles, LRU max 12 (~4,2 Mo VRAM max)
      this.radius = 1;
      this.lruMax = 12;
    } else {
      // Desktop high : 5×5 = 25 tuiles, LRU max 28 (~9,7 Mo VRAM max)
      this.radius = 2;
      this.lruMax = 28;
    }
    this.evictIfNeeded(this.lastCenterTx, this.lastCenterTy);
    if (this.enabled && this.lastCenterTx > -900_000) {
      this.scheduleMissingTiles(this.lastCenterTx, this.lastCenterTy);
    }
  }

  public setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) {
      return;
    }
    this.enabled = enabled;
    this.group.visible = enabled;

    if (!enabled) {
      this.cancelAllInFlight();
      return;
    }

    if (this.lastCenterTx > -900_000) {
      this.scheduleMissingTiles(this.lastCenterTx, this.lastCenterTy);
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getLoadedCount(): number {
    return this.loaded.size;
  }

  public prioritizeAt(x: number, z: number): void {
    if (this.disposed) {
      return;
    }
    this.lastPlayerX = x;
    this.lastPlayerZ = z;

    const geo = unprojectLocalToLatLon(x, z);
    const center = latLonToTileXY(geo.lat, geo.lon, SAT_ZOOM);
    this.lastCenterTx = center.x;
    this.lastCenterTy = center.y;

    // Annule les images en vol désormais hors rayon autour de la nouvelle destination
    for (const [key, req] of this.inFlight.entries()) {
      const cheb = Math.max(Math.abs(req.tx - center.x), Math.abs(req.ty - center.y));
      if (cheb > this.radius + 1) {
        this.cancelInFlightRequest(key, req);
      }
    }

    this.evictIfNeeded(center.x, center.y);
    if (this.enabled) {
      this.scheduleMissingTiles(center.x, center.y);
    }
  }

  public update(playerX: number, playerZ: number): void {
    if (this.disposed || !this.enabled) {
      return;
    }
    this.frameCounter += 1;
    this.lastPlayerX = playerX;
    this.lastPlayerZ = playerZ;

    const geo = unprojectLocalToLatLon(playerX, playerZ);
    const center = latLonToTileXY(geo.lat, geo.lon, SAT_ZOOM);
    const changed = center.x !== this.lastCenterTx || center.y !== this.lastCenterTy;
    if (changed) {
      this.lastCenterTx = center.x;
      this.lastCenterTy = center.y;
    }

    for (let dy = -this.radius; dy <= this.radius; dy += 1) {
      for (let dx = -this.radius; dx <= this.radius; dx += 1) {
        const entry = this.loaded.get(`${center.x + dx}_${center.y + dy}`);
        if (entry) {
          entry.lastTouchedFrame = this.frameCounter;
        }
      }
    }

    if (this.inFlight.size < MAX_CONCURRENT_LOADS) {
      this.scheduleMissingTiles(center.x, center.y);
    }

    if (changed) {
      this.evictIfNeeded(center.x, center.y);
    }
  }

  private computeTileWorldBounds(
    tx: number,
    ty: number
  ): { wx0: number; wz0: number; wx1: number; wz1: number } {
    const nw = tileXYToLatLon(tx, ty, SAT_ZOOM);
    const se = tileXYToLatLon(tx + 1, ty + 1, SAT_ZOOM);
    const [wx0, wz0] = projectLatLonToLocal(nw.lat, nw.lon);
    const [wx1, wz1] = projectLatLonToLocal(se.lat, se.lon);
    return { wx0, wz0, wx1, wz1 };
  }

  /**
   * Construit la géométrie d'une tuile satellite à `y = 0.006` avec chevauchement +0.35 m
   * anti-couture et clipping côtier à 8 colonnes (UV.y recalculé linéairement).
   * Retourne `null` si la tuile est entièrement en mer.
   */
  private buildTileGeometry(tx: number, ty: number): THREE.BufferGeometry | null {
    const { wx0, wz0, wx1, wz1 } = this.computeTileWorldBounds(tx, ty);
    if (wz0 > this.maxCoastZ - COAST_IGNORE_NORTH_MARGIN) {
      return null;
    }

    const halfOverlap = SEAM_OVERLAP_METERS * 0.5;
    const x0 = wx0 - halfOverlap;
    const x1 = wx1 + halfOverlap;
    const z0 = wz0 - halfOverlap;
    const z1 = wz1 + halfOverlap;
    const spanZ = Math.max(0.001, z1 - z0);

    const midX = (x0 + x1) * 0.5;
    let crossesCoast = wz1 > sampleCoastlineZ(midX, this.coastline) - COAST_CLIP_MARGIN;
    if (!crossesCoast) {
      for (let i = 0; i <= COAST_SUBDIV_COLS; i += 1) {
        const sx = x0 + ((x1 - x0) * i) / COAST_SUBDIV_COLS;
        if (wz1 > sampleCoastlineZ(sx, this.coastline) - COAST_CLIP_MARGIN) {
          crossesCoast = true;
          break;
        }
      }
    }

    const cols = crossesCoast ? COAST_SUBDIV_COLS : 1;
    const vertCount = (cols + 1) * 2;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    let hasVisibleLand = false;

    for (let i = 0; i <= cols; i += 1) {
      const u = i / cols;
      const x = x0 + (x1 - x0) * u;
      let zSouth = z1;

      if (crossesCoast) {
        const coastLimit = sampleCoastlineZ(x, this.coastline) - COAST_CLIP_MARGIN;
        zSouth = Math.min(z1, coastLimit);
        if (zSouth < z0) {
          zSouth = z0;
        }
      }

      if (zSouth - z0 > 0.2) {
        hasVisibleLand = true;
      }

      // flipY = true par défaut sur THREE.Texture : v = 1 au Nord (z0), v = 0 au Sud (z1)
      const vNorth = 1.0;
      const vSouth = Math.max(0, Math.min(1, 1.0 - (zSouth - z0) / spanZ));

      const base = i * 2;
      // Sommet Nord
      positions[base * 3] = x;
      positions[base * 3 + 1] = SAT_GROUND_Y;
      positions[base * 3 + 2] = z0;
      normals[base * 3] = 0;
      normals[base * 3 + 1] = 1;
      normals[base * 3 + 2] = 0;
      uvs[base * 2] = u;
      uvs[base * 2 + 1] = vNorth;

      // Sommet Sud (clampé à la côte si nécessaire)
      positions[(base + 1) * 3] = x;
      positions[(base + 1) * 3 + 1] = SAT_GROUND_Y;
      positions[(base + 1) * 3 + 2] = zSouth;
      normals[(base + 1) * 3] = 0;
      normals[(base + 1) * 3 + 1] = 1;
      normals[(base + 1) * 3 + 2] = 0;
      uvs[(base + 1) * 2] = u;
      uvs[(base + 1) * 2 + 1] = vSouth;

      if (i < cols) {
        const n0 = base;
        const s0 = base + 1;
        const n1 = base + 2;
        const s1 = base + 3;
        // Winding +Y vers le haut : (n0, s0, s1) & (n0, s1, n1)
        indices.push(n0, s0, s1, n0, s1, n1);
      }
    }

    if (!hasVisibleLand) {
      return null;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    return geo;
  }

  private scheduleMissingTiles(centerTx: number, centerTy: number): void {
    if (this.disposed || !this.enabled || this.inFlight.size >= MAX_CONCURRENT_LOADS) {
      return;
    }
    if (typeof Image === 'undefined') {
      return;
    }

    const nowMs = Date.now();
    const maxTileIdx = (1 << SAT_ZOOM) - 1;
    const candidates: Array<{ tx: number; ty: number; key: string; distSq: number }> = [];

    for (let dy = -this.radius; dy <= this.radius; dy += 1) {
      const ty = centerTy + dy;
      if (ty < 0 || ty > maxTileIdx) {
        continue;
      }
      for (let dx = -this.radius; dx <= this.radius; dx += 1) {
        const tx = centerTx + dx;
        if (tx < 0 || tx > maxTileIdx) {
          continue;
        }
        const key = `${tx}_${ty}`;
        if (this.loaded.has(key) || this.inFlight.has(key)) {
          continue;
        }
        const retryAt = this.failedUntilMs.get(key);
        if (retryAt !== undefined && nowMs < retryAt) {
          continue;
        }

        const bounds = this.computeTileWorldBounds(tx, ty);
        if (bounds.wz0 > this.maxCoastZ - COAST_IGNORE_NORTH_MARGIN) {
          continue;
        }
        const midX = (bounds.wx0 + bounds.wx1) * 0.5;
        const midZ = (bounds.wz0 + bounds.wz1) * 0.5;
        const ddx = midX - this.lastPlayerX;
        const ddz = midZ - this.lastPlayerZ;
        candidates.push({ tx, ty, key, distSq: ddx * ddx + ddz * ddz });
      }
    }

    if (candidates.length === 0) {
      return;
    }
    candidates.sort((a, b) => a.distSq - b.distSq);

    for (const cand of candidates) {
      if (this.inFlight.size >= MAX_CONCURRENT_LOADS) {
        break;
      }
      this.startTileLoad(cand.key, cand.tx, cand.ty);
    }
  }

  private startTileLoad(key: string, tx: number, ty: number): void {
    const geometry = this.buildTileGeometry(tx, ty);
    if (!geometry) {
      // Tuile entièrement en mer : mémorise pour éviter de recalculer en boucle
      this.failedUntilMs.set(key, Date.now() + 600_000);
      return;
    }

    const img = new Image();
    const req: InFlightSatTile = {
      key,
      tx,
      ty,
      img,
      geometry,
      cancelled: false,
    };
    this.inFlight.set(key, req);

    // CRITIQUE CORS : toujours définir crossOrigin AVANT src !
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';

    img.onload = () => {
      this.inFlight.delete(key);
      if (req.cancelled || this.disposed || !this.enabled || this.loaded.has(key)) {
        geometry.dispose();
        return;
      }

      const cheb = Math.max(Math.abs(tx - this.lastCenterTx), Math.abs(ty - this.lastCenterTy));
      if (cheb > this.radius + 1) {
        geometry.dispose();
        return;
      }

      this.failedUntilMs.delete(key);

      const texture = new THREE.Texture(img);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.anisotropy = this.isIos ? 2 : 4;
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.needsUpdate = true;

      const material = new THREE.MeshStandardMaterial({
        map: texture,
        normalMap: this.detailNormal,
        normalScale: new THREE.Vector2(0.35, 0.35),
        roughnessMap: this.detailRoughness,
        roughness: 0.96,
        metalness: 0.0,
        color: 0xf4f0e8,
      });

      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `SatGround_${key}`;
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      mesh.frustumCulled = true;
      this.group.add(mesh);

      this.loaded.set(key, {
        key,
        tx,
        ty,
        mesh,
        geometry,
        material,
        texture,
        lastTouchedFrame: this.frameCounter,
      });

      this.evictIfNeeded(this.lastCenterTx, this.lastCenterTy);
    };

    img.onerror = () => {
      this.inFlight.delete(key);
      geometry.dispose();
      if (!req.cancelled && !this.disposed) {
        this.failedUntilMs.set(key, Date.now() + ERROR_BACKOFF_MS);
      }
    };

    img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${SAT_ZOOM}/${ty}/${tx}`;
  }

  private cancelInFlightRequest(key: string, req: InFlightSatTile): void {
    req.cancelled = true;
    req.img.onload = null;
    req.img.onerror = null;
    req.img.src = '';
    req.geometry.dispose();
    this.inFlight.delete(key);
  }

  private cancelAllInFlight(): void {
    for (const [key, req] of Array.from(this.inFlight.entries())) {
      this.cancelInFlightRequest(key, req);
    }
  }

  private evictIfNeeded(centerTx: number, centerTy: number): void {
    if (this.loaded.size <= this.lruMax) {
      return;
    }

    const evictable: LoadedSatTile[] = [];
    for (const entry of this.loaded.values()) {
      const cheb = Math.max(
        Math.abs(entry.tx - centerTx),
        Math.abs(entry.ty - centerTy)
      );
      if (cheb > this.radius + 1) {
        evictable.push(entry);
      }
    }

    if (evictable.length === 0) {
      return;
    }

    evictable.sort((a, b) => a.lastTouchedFrame - b.lastTouchedFrame);

    for (const entry of evictable) {
      if (this.loaded.size <= this.lruMax) {
        break;
      }
      this.disposeTileEntry(entry);
    }
  }

  private disposeTileEntry(entry: LoadedSatTile): void {
    this.loaded.delete(entry.key);
    this.group.remove(entry.mesh);
    entry.geometry.dispose();
    entry.material.dispose();
    entry.texture.dispose();
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.cancelAllInFlight();
    this.failedUntilMs.clear();

    for (const entry of Array.from(this.loaded.values())) {
      this.disposeTileEntry(entry);
    }
  }
}
