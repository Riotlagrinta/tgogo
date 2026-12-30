import type { InteriorId, PlayerSave, QualityPreset, Vec2Tuple } from '../../shared/types';
import type { ProceduralTextures } from '../world/ProceduralTextures';
import type { BuiltInterior, InteriorStation } from './InteriorTypes';
import { buildGarageInterior } from './builders/GarageInterior';
import { buildGrandMarcheInterior } from './builders/GrandMarcheInterior';
import { buildHotelVipInterior } from './builders/HotelVipInterior';
import { buildMaquisInterior } from './builders/MaquisInterior';

export type InteriorProximityResult =
  | { kind: 'exit'; distance: number }
  | { kind: 'station'; station: InteriorStation; distance: number }
  | null;

/**
 * Gestionnaire de chargement à la demande des 4 scènes d'intérieurs 3D.
 * Garantit la libération intégrale VRAM (`DisposableRegistry.disposeAll()`) à chaque sortie.
 */
export class InteriorManager {
  private active: BuiltInterior | null = null;
  private readonly textures: ProceduralTextures;

  constructor(textures: ProceduralTextures) {
    this.textures = textures;
  }

  public getActive(): BuiltInterior | null {
    return this.active;
  }

  public enter(
    id: InteriorId,
    save: PlayerSave,
    effectiveQuality: Exclude<QualityPreset, 'auto'> = 'high'
  ): BuiltInterior {
    this.exit();

    const ctx = {
      textures: this.textures,
      save,
      outfitId: save.selectedOutfitId,
      quality: save.settings.quality,
      effectiveQuality,
    };

    switch (id) {
      case 'hotel_2_fevrier':
        this.active = buildHotelVipInterior(ctx);
        break;
      case 'garage_228':
        this.active = buildGarageInterior(ctx);
        break;
      case 'maquis_mono':
        this.active = buildMaquisInterior(ctx);
        break;
      case 'grand_marche':
        this.active = buildGrandMarcheInterior(ctx);
        break;
    }

    return this.active;
  }

  public syncSave(save: PlayerSave): void {
    this.active?.syncSave?.(save);
  }

  public exit(): void {
    if (!this.active) {
      return;
    }
    this.active.registry.disposeAll();
    this.active = null;
  }

  public update(dt: number, elapsedSec: number): void {
    this.active?.update(dt, elapsedSec);
  }

  /**
   * Résout la position (x, z) du piéton contre les limites de la pièce et ses obstacles internes.
   */
  public constrainPosition(x: number, z: number, playerRadius: number): Vec2Tuple {
    if (!this.active) {
      return [x, z];
    }

    const { bounds, obstacles } = this.active;
    let cx = Math.max(bounds.minX + playerRadius, Math.min(bounds.maxX - playerRadius, x));
    let cz = Math.max(bounds.minZ + playerRadius, Math.min(bounds.maxZ - playerRadius, z));

    for (const box of obstacles) {
      const nearestX = Math.max(box.minX, Math.min(cx, box.maxX));
      const nearestZ = Math.max(box.minZ, Math.min(cz, box.maxZ));
      const dx = cx - nearestX;
      const dz = cz - nearestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < playerRadius * playerRadius) {
        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const push = playerRadius - dist;
          cx += (dx / dist) * push;
          cz += (dz / dist) * push;
        } else {
          // À l'intérieur de la boîte : repousse vers le bord le plus proche
          const penLeft = Math.abs(cx - box.minX);
          const penRight = Math.abs(box.maxX - cx);
          const penTop = Math.abs(cz - box.minZ);
          const penBottom = Math.abs(box.maxZ - cz);
          const minPen = Math.min(penLeft, penRight, penTop, penBottom);
          if (minPen === penLeft) {
            cx = box.minX - playerRadius;
          } else if (minPen === penRight) {
            cx = box.maxX + playerRadius;
          } else if (minPen === penTop) {
            cz = box.minZ - playerRadius;
          } else {
            cz = box.maxZ + playerRadius;
          }
        }
      }
    }

    cx = Math.max(bounds.minX + playerRadius, Math.min(bounds.maxX - playerRadius, cx));
    cz = Math.max(bounds.minZ + playerRadius, Math.min(bounds.maxZ - playerRadius, cz));
    return [cx, cz];
  }

  /**
   * Détecte si le joueur est à portée de la porte de sortie ou d'une borne interactive.
   */
  public findClosestInteraction(x: number, z: number): InteriorProximityResult {
    if (!this.active) {
      return null;
    }

    const exitDist = Math.hypot(x - this.active.exitZone.x, z - this.active.exitZone.z);
    if (exitDist <= this.active.exitZone.radius) {
      return { kind: 'exit', distance: exitDist };
    }

    let best: { station: InteriorStation; distance: number } | null = null;
    for (const station of this.active.stations) {
      const dist = Math.hypot(x - station.x, z - station.z);
      if (dist <= station.radius && (!best || dist < best.distance)) {
        best = { station, distance: dist };
      }
    }

    if (best) {
      return { kind: 'station', station: best.station, distance: best.distance };
    }
    return null;
  }

  public dispose(): void {
    this.exit();
  }
}
