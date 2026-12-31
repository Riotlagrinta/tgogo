import type {
  CompactOvertureBuilding,
  MapBounds,
  MapData,
  MapDistrict,
  Vec2Tuple,
} from '../../shared/types';
import { sampleCoastlineZ } from '../world/CityBuilder';
import type { StaticCircleCollider } from '../world/LandmarksBuilder';

const CELL_SIZE = 40;

export interface SpatialGridOptions {
  readonly skipCoreBuildings?: boolean;
}

interface IndexedPolygon {
  readonly id: string;
  readonly tileKey?: string;
  readonly points: readonly Vec2Tuple[];
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

interface StreetSegment {
  readonly name: string;
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
}

export interface CollisionResolution {
  readonly x: number;
  readonly z: number;
  readonly hit: boolean;
  readonly normalX: number;
  readonly normalZ: number;
}

function pointInPolygonXZ(px: number, pz: number, poly: readonly Vec2Tuple[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const pi = poly[i];
    const pj = poly[j];
    if (!pi || !pj) {
      continue;
    }
    const xi = pi[0];
    const zi = pi[1];
    const xj = pj[0];
    const zj = pj[1];
    const intersect =
      zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) {
      inside = !inside;
    }
  }
  return inside;
}

function closestPointOnSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): { x: number; z: number; distSq: number } {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  let t = 0;
  if (lenSq > 1e-8) {
    t = ((px - ax) * abx + (pz - az) * abz) / lenSq;
    t = Math.max(0, Math.min(1, t));
  }
  const cx = ax + abx * t;
  const cz = az + abz * t;
  const dx = px - cx;
  const dz = pz - cz;
  return { x: cx, z: cz, distSq: dx * dx + dz * dz };
}

/**
 * Grille spatiale 40 m × 40 m indexant les 4 000 bâtiments OSM, les monuments/landmarks,
 * les limites de la carte (et trait de côte océanique) ainsi que les rues nommées de Lomé.
 * Résolution Circle-vs-Polygon avec MTV (Minimum Translation Vector) et glissement fluide.
 */
export class SpatialGrid {
  private readonly bounds: MapBounds;
  private readonly coastline: readonly Vec2Tuple[];
  private readonly districts: readonly MapDistrict[];
  private readonly polyCells = new Map<string, IndexedPolygon[]>();
  private readonly tileCellKeys = new Map<string, Set<string>>();
  private readonly circleCells = new Map<string, StaticCircleCollider[]>();
  private readonly circleCellKeys = new Map<string, Set<string>>();
  private readonly streetCells = new Map<string, StreetSegment[]>();
  private readonly seenIds = new Set<string>();

  constructor(
    mapData: MapData,
    staticCircles: readonly StaticCircleCollider[],
    options?: SpatialGridOptions
  ) {
    this.bounds = mapData.bounds;
    this.coastline = mapData.coastline;
    this.districts = mapData.districts;

    // 1. Indexe tous les bâtiments OSM dans la grille 40×40m (sauf si délégué au TileStreamingManager)
    if (!options?.skipCoreBuildings) {
      for (const b of mapData.buildings) {
        if (b.footprint.length < 3) {
          continue;
        }
        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (const p of b.footprint) {
          if (p[0] < minX) minX = p[0];
          if (p[0] > maxX) maxX = p[0];
          if (p[1] < minZ) minZ = p[1];
          if (p[1] > maxZ) maxZ = p[1];
        }
        const indexed: IndexedPolygon = {
          id: b.id,
          points: b.footprint,
          minX,
          maxX,
          minZ,
          maxZ,
        };
        this.insertAabb(this.polyCells, indexed, minX, maxX, minZ, maxZ);
      }
    }

    // 2. Indexe les colliders circulaires des monuments & lieux cultes
    for (const c of staticCircles) {
      this.addStaticCircle(c);
    }

    // 3. Indexe les segments de routes nommées (lookup HUD rapide < 0.02 ms)
    for (const road of mapData.roads) {
      if (!road.name || road.points.length < 2) {
        continue;
      }
      for (let i = 0; i < road.points.length - 1; i += 1) {
        const a = road.points[i];
        const b = road.points[i + 1];
        if (!a || !b) {
          continue;
        }
        const seg: StreetSegment = {
          name: road.name,
          ax: a[0],
          az: a[1],
          bx: b[0],
          bz: b[1],
        };
        const minX = Math.min(a[0], b[0]) - 15;
        const maxX = Math.max(a[0], b[0]) + 15;
        const minZ = Math.min(a[1], b[1]) - 15;
        const maxZ = Math.max(a[1], b[1]) + 15;
        this.insertAabb(this.streetCells, seg, minX, maxX, minZ, maxZ);
      }
    }
  }

  /**
   * Ajoute dynamiquement les bâtiments d'une tuile Overture dans la grille spatiale.
   * Idempotent : remplace proprement les entrées précédentes si `tileKey` existait déjà.
   */
  public addTileBuildings(
    tileKey: string,
    buildings: readonly CompactOvertureBuilding[]
  ): void {
    if (this.tileCellKeys.has(tileKey)) {
      this.removeTileBuildings(tileKey);
    }

    const touchedCells = new Set<string>();
    for (let idx = 0; idx < buildings.length; idx += 1) {
      const b = buildings[idx];
      if (!b) {
        continue;
      }
      const pairCount = Math.floor(b.fp.length / 2);
      if (pairCount < 3) {
        continue;
      }
      const points: Vec2Tuple[] = [];
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;

      for (let i = 0; i < pairCount * 2; i += 2) {
        const x = b.fp[i];
        const z = b.fp[i + 1];
        if (x === undefined || z === undefined) {
          continue;
        }
        points.push([x, z]);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }

      if (points.length < 3) {
        continue;
      }

      const indexed: IndexedPolygon = {
        id: b.id ?? `${tileKey}_${idx}`,
        tileKey,
        points,
        minX,
        maxX,
        minZ,
        maxZ,
      };
      this.insertAabb(this.polyCells, indexed, minX, maxX, minZ, maxZ, touchedCells);
    }

    if (touchedCells.size > 0) {
      this.tileCellKeys.set(tileKey, touchedCells);
    }
  }

  /**
   * Retire en O(nb_cellules_tuile) tous les bâtiments liés à une tuile évincée.
   */
  public removeTileBuildings(tileKey: string): void {
    const keys = this.tileCellKeys.get(tileKey);
    if (!keys) {
      return;
    }
    for (const cellKey of keys) {
      const bucket = this.polyCells.get(cellKey);
      if (!bucket) {
        continue;
      }
      let writeIdx = 0;
      for (let i = 0; i < bucket.length; i += 1) {
        const item = bucket[i];
        if (item && item.tileKey !== tileKey) {
          bucket[writeIdx] = item;
          writeIdx += 1;
        }
      }
      if (writeIdx === 0) {
        this.polyCells.delete(cellKey);
      } else {
        bucket.length = writeIdx;
      }
    }
    this.tileCellKeys.delete(tileKey);
  }

  /**
   * Ajoute (ou remplace) un collider circulaire statique (monument ou bâtiment override GLB).
   */
  public addStaticCircle(collider: StaticCircleCollider): void {
    if (this.circleCellKeys.has(collider.id)) {
      this.removeStaticCircle(collider.id);
    }
    const touchedCells = new Set<string>();
    this.insertAabb(
      this.circleCells,
      collider,
      collider.x - collider.radius,
      collider.x + collider.radius,
      collider.z - collider.radius,
      collider.z + collider.radius,
      touchedCells
    );
    if (touchedCells.size > 0) {
      this.circleCellKeys.set(collider.id, touchedCells);
    }
  }

  /**
   * Supprime un collider circulaire statique par son identifiant en O(nb_cellules).
   */
  public removeStaticCircle(id: string): void {
    const keys = this.circleCellKeys.get(id);
    if (!keys) {
      return;
    }
    for (const cellKey of keys) {
      const bucket = this.circleCells.get(cellKey);
      if (!bucket) {
        continue;
      }
      let writeIdx = 0;
      for (let i = 0; i < bucket.length; i += 1) {
        const item = bucket[i];
        if (item && item.id !== id) {
          bucket[writeIdx] = item;
          writeIdx += 1;
        }
      }
      if (writeIdx === 0) {
        this.circleCells.delete(cellKey);
      } else {
        bucket.length = writeIdx;
      }
    }
    this.circleCellKeys.delete(id);
  }

  private cellKey(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  private insertAabb<T>(
    map: Map<string, T[]>,
    item: T,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    recordKeys?: Set<string>
  ): void {
    const cx0 = Math.floor(minX / CELL_SIZE);
    const cx1 = Math.floor(maxX / CELL_SIZE);
    const cz0 = Math.floor(minZ / CELL_SIZE);
    const cz1 = Math.floor(maxZ / CELL_SIZE);
    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cz = cz0; cz <= cz1; cz += 1) {
        const key = this.cellKey(cx, cz);
        let bucket = map.get(key);
        if (!bucket) {
          bucket = [];
          map.set(key, bucket);
        }
        bucket.push(item);
        recordKeys?.add(key);
      }
    }
  }

  /**
   * Résout la position d'un cercle (véhicule ou piéton) contre bâtiments, monuments,
   * frontières de la carte et bord de mer atlantique (MTV + glissement fluide).
   */
  public resolveCircle(x: number, z: number, radius: number): CollisionResolution {
    let rx = x;
    let rz = z;
    let hit = false;
    let accNx = 0;
    let accNz = 0;

    // 1. Limites de la carte OSM + barrière océanique Sud
    const margin = 12;
    if (rx < this.bounds.minX + margin) {
      rx = this.bounds.minX + margin;
      hit = true;
      accNx += 1;
    } else if (rx > this.bounds.maxX - margin) {
      rx = this.bounds.maxX - margin;
      hit = true;
      accNx -= 1;
    }

    if (rz < this.bounds.minZ + margin) {
      rz = this.bounds.minZ + margin;
      hit = true;
      accNz += 1;
    }

    const coastLimitZ = Math.min(this.bounds.maxZ - margin, sampleCoastlineZ(rx, this.coastline) - 10);
    if (rz > coastLimitZ) {
      rz = coastLimitZ;
      hit = true;
      accNz -= 1;
    }

    // 2. Requêtes grille spatiale locale (1 ou 4 cellules maximum)
    const cx0 = Math.floor((rx - radius - 1) / CELL_SIZE);
    const cx1 = Math.floor((rx + radius + 1) / CELL_SIZE);
    const cz0 = Math.floor((rz - radius - 1) / CELL_SIZE);
    const cz1 = Math.floor((rz + radius + 1) / CELL_SIZE);

    this.seenIds.clear();

    // Colliders circulaires (monuments & landmarks)
    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cz = cz0; cz <= cz1; cz += 1) {
        const circles = this.circleCells.get(this.cellKey(cx, cz));
        if (!circles) {
          continue;
        }
        for (const c of circles) {
          if (this.seenIds.has(c.id)) {
            continue;
          }
          this.seenIds.add(c.id);
          const dx = rx - c.x;
          const dz = rz - c.z;
          const minDist = radius + c.radius;
          const distSq = dx * dx + dz * dz;
          if (distSq < minDist * minDist) {
            let nx = 1;
            let nz = 0;
            let dist = 0;
            if (distSq > 1e-10) {
              dist = Math.sqrt(distSq);
              nx = dx / dist;
              nz = dz / dist;
            }
            const push = minDist - dist;
            rx += nx * push;
            rz += nz * push;
            hit = true;
            accNx += nx;
            accNz += nz;
          }
        }
      }
    }

    // Colliders polygonaux (bâtiments OSM) avec MTV exact
    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cz = cz0; cz <= cz1; cz += 1) {
        const polys = this.polyCells.get(this.cellKey(cx, cz));
        if (!polys) {
          continue;
        }
        for (const poly of polys) {
          if (this.seenIds.has(poly.id)) {
            continue;
          }
          this.seenIds.add(poly.id);

          // Rejet AABB rapide
          if (
            rx + radius < poly.minX ||
            rx - radius > poly.maxX ||
            rz + radius < poly.minZ ||
            rz - radius > poly.maxZ
          ) {
            continue;
          }

          let bestDistSq = Infinity;
          let bestCx = rx;
          let bestCz = rz;
          let bestAx = rx;
          let bestAz = rz;
          let bestBx = rx;
          let bestBz = rz;

          const pts = poly.points;
          for (let i = 0; i < pts.length; i += 1) {
            const a = pts[i];
            const b = pts[(i + 1) % pts.length];
            if (!a || !b) {
              continue;
            }
            const cp = closestPointOnSegment(rx, rz, a[0], a[1], b[0], b[1]);
            if (cp.distSq < bestDistSq) {
              bestDistSq = cp.distSq;
              bestCx = cp.x;
              bestCz = cp.z;
              bestAx = a[0];
              bestAz = a[1];
              bestBx = b[0];
              bestBz = b[1];
            }
          }

          const inside = pointInPolygonXZ(rx, rz, pts);
          if (inside || bestDistSq < radius * radius) {
            let nx = 1;
            let nz = 0;
            let push = radius + 0.04;

            if (bestDistSq > 1e-10) {
              const dist = Math.sqrt(bestDistSq);
              if (inside) {
                nx = (bestCx - rx) / dist;
                nz = (bestCz - rz) / dist;
                push = dist + radius + 0.04;
              } else {
                nx = (rx - bestCx) / dist;
                nz = (rz - bestCz) / dist;
                push = radius - dist + 0.02;
              }
            } else {
              // Cas singulier : centre exactement sur une arête -> normale sortante de l'arête
              const ex = bestBx - bestAx;
              const ez = bestBz - bestAz;
              const eLen = Math.hypot(ex, ez);
              if (eLen > 1e-6) {
                const candNx = -ez / eLen;
                const candNz = ex / eLen;
                if (!pointInPolygonXZ(rx + candNx * 0.05, rz + candNz * 0.05, pts)) {
                  nx = candNx;
                  nz = candNz;
                } else {
                  nx = -candNx;
                  nz = -candNz;
                }
              }
            }

            rx += nx * push;
            rz += nz * push;
            hit = true;
            accNx += nx;
            accNz += nz;
          }
        }
      }
    }

    // Re-verrouillage de sécurité sur les limites de carte et la côte océanique après MTV
    if (rx < this.bounds.minX + margin) {
      rx = this.bounds.minX + margin;
      hit = true;
      accNx += 1;
    } else if (rx > this.bounds.maxX - margin) {
      rx = this.bounds.maxX - margin;
      hit = true;
      accNx -= 1;
    }
    if (rz < this.bounds.minZ + margin) {
      rz = this.bounds.minZ + margin;
      hit = true;
      accNz += 1;
    }
    const postCoastLimitZ = Math.min(
      this.bounds.maxZ - margin,
      sampleCoastlineZ(rx, this.coastline) - 10
    );
    if (rz > postCoastLimitZ) {
      rz = postCoastLimitZ;
      hit = true;
      accNz -= 1;
    }

    const nLen = Math.hypot(accNx, accNz);
    return {
      x: rx,
      z: rz,
      hit,
      normalX: nLen > 1e-5 ? accNx / nLen : 0,
      normalZ: nLen > 1e-5 ? accNz / nLen : 0,
    };
  }

  public findNearestDistrict(x: number, z: number): string {
    let bestName = 'Lomé Centre';
    let bestDistSq = Infinity;
    for (const d of this.districts) {
      const dx = x - d.position[0];
      const dz = z - d.position[1];
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestName = d.name;
      }
    }
    return bestName;
  }

  public findNearestStreet(x: number, z: number): string {
    const cx = Math.floor(x / CELL_SIZE);
    const cz = Math.floor(z / CELL_SIZE);
    let bestName = 'Boulevard de Lomé';
    let bestDistSq = 90 * 90;

    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const bucket = this.streetCells.get(this.cellKey(cx + dx, cz + dz));
        if (!bucket) {
          continue;
        }
        for (const seg of bucket) {
          const cp = closestPointOnSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz);
          if (cp.distSq < bestDistSq) {
            bestDistSq = cp.distSq;
            bestName = seg.name;
          }
        }
      }
    }
    return bestName;
  }
}
