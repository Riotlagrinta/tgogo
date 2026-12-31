import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { BuildingOverridesFileSchema } from '../../shared/schemas';
import type { BuildingOverrideEntry } from '../../shared/types';
import type { SpatialGrid } from '../sim/SpatialGrid';
import type { LightingController } from './LightingController';

/**
 * Gère les overrides de bâtiments Overture par ID (`/map/building-overrides.json`) :
 * remplace des bâtiments spécifiques (ex. Cathédrale de Lomé `cathedrale_lome.glb`)
 * par des modèles 3D GLB détaillés, avec alignement sol automatique, émissif nocturne
 * et collider circulaire dynamique dans `SpatialGrid`.
 */
export class BuildingOverrideManager {
  public readonly group = new THREE.Group();

  private readonly overridesUrl: string;
  private readonly spatialGrid: SpatialGrid;
  private readonly lighting: LightingController;
  private readonly loader = new GLTFLoader();
  private readonly fetchAbort = new AbortController();

  private readonly mountedRoots: THREE.Object3D[] = [];
  private readonly ownedGeometries = new Set<THREE.BufferGeometry>();
  private readonly ownedMaterials = new Set<THREE.Material>();
  private readonly ownedTextures = new Set<THREE.Texture>();
  private readonly nightEmissiveMats: Array<{
    readonly material: THREE.MeshStandardMaterial;
    readonly baseIntensity: number;
  }> = [];
  private readonly registeredColliderIds: string[] = [];

  private currentNightIntensity = 0;
  private disposed = false;

  constructor(
    overridesUrl: string,
    spatialGrid: SpatialGrid,
    lighting: LightingController
  ) {
    this.group.name = 'BuildingOverrides';
    this.overridesUrl = overridesUrl;
    this.spatialGrid = spatialGrid;
    this.lighting = lighting;
    this.currentNightIntensity = lighting.getNightFactor();

    void this.loadOverrides();
  }

  private async loadOverrides(): Promise<void> {
    try {
      const response = await fetch(this.overridesUrl, {
        signal: this.fetchAbort.signal,
      });
      if (!response.ok || this.disposed) {
        return;
      }
      const raw: unknown = await response.json();
      if (this.disposed) {
        return;
      }
      const parsed = BuildingOverridesFileSchema.safeParse(raw);
      if (!parsed.success) {
        return;
      }

      const entries = parsed.data.overrides.filter((entry) => entry.modelUrl !== null);
      await Promise.all(entries.map((entry) => this.mountOverrideEntry(entry)));
    } catch {
      // Fail-safe silencieux si absent (404), annulé ou hors-ligne
    }
  }

  private async mountOverrideEntry(entry: BuildingOverrideEntry): Promise<void> {
    if (!entry.modelUrl || this.disposed) {
      return;
    }

    try {
      const gltf = await this.loader.loadAsync(entry.modelUrl);
      if (this.disposed) {
        this.disposeSceneResources(gltf.scene);
        return;
      }

      const root = gltf.scene;
      root.name = `Override_${entry.overtureId}`;
      root.scale.setScalar(entry.scale);
      root.rotation.set(0, entry.rotationY, 0);
      root.position.set(0, 0, 0);
      root.updateMatrixWorld(true);

      // Aligne automatiquement la base du modèle sur y = 0 puis applique offsetY
      const bbox = new THREE.Box3().setFromObject(root);
      const minY = Number.isFinite(bbox.min.y) ? bbox.min.y : 0;
      root.position.set(entry.position[0], -minY + entry.offsetY, entry.position[1]);

      root.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) {
          return;
        }
        node.castShadow = true;
        node.receiveShadow = true;
        if (node.geometry instanceof THREE.BufferGeometry) {
          this.ownedGeometries.add(node.geometry);
        }

        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of mats) {
          if (!(mat instanceof THREE.Material)) {
            continue;
          }
          this.ownedMaterials.add(mat);
          this.collectMaterialTextures(mat);

          if (mat instanceof THREE.MeshStandardMaterial) {
            const lowerName = mat.name.toLowerCase();
            if (lowerName === 'window_emissive' || lowerName.includes('emissive')) {
              const baseScale = 1.45;
              if (mat.emissive.getHex() === 0x000000) {
                mat.emissive.setHex(0xffd27a);
              }
              this.lighting.registerEmissiveMaterial(mat, baseScale);
              this.nightEmissiveMats.push({ material: mat, baseIntensity: baseScale });
              mat.emissiveIntensity = Math.max(0.05, this.currentNightIntensity * baseScale);
            }
          }
        }
      });

      this.group.add(root);
      this.mountedRoots.push(root);

      const colliderId = `override_${entry.overtureId}`;
      const radius = entry.colliderRadius ?? entry.footprintRadius;
      this.spatialGrid.addStaticCircle({
        id: colliderId,
        x: entry.position[0],
        z: entry.position[1],
        radius,
      });
      this.registeredColliderIds.push(colliderId);
    } catch {
      // Fail-safe silencieux si le GLB n'est pas encore présent ou échoue au chargement
    }
  }

  private collectMaterialTextures(material: THREE.Material): void {
    const rec = material as unknown as Record<string, unknown>;
    const keys = [
      'map',
      'normalMap',
      'roughnessMap',
      'metalnessMap',
      'emissiveMap',
      'aoMap',
      'alphaMap',
    ] as const;
    for (const k of keys) {
      const val = rec[k];
      if (val instanceof THREE.Texture) {
        this.ownedTextures.add(val);
      }
    }
  }

  private disposeSceneResources(scene: THREE.Object3D): void {
    scene.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) {
        return;
      }
      if (node.geometry instanceof THREE.BufferGeometry) {
        node.geometry.dispose();
      }
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const mat of mats) {
        if (mat instanceof THREE.Material) {
          mat.dispose();
        }
      }
    });
  }

  /**
   * Synchronise l'intensité émissive des vitraux / fenêtres des overrides avec le cycle jour/nuit.
   */
  public setNightIntensity(night: number): void {
    const clamped = Math.max(0, Math.min(1, night));
    this.currentNightIntensity = clamped;
    for (const item of this.nightEmissiveMats) {
      item.material.emissiveIntensity = 0.04 + clamped * item.baseIntensity;
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.fetchAbort.abort();

    for (const id of this.registeredColliderIds) {
      this.spatialGrid.removeStaticCircle(id);
    }
    this.registeredColliderIds.length = 0;

    for (const root of this.mountedRoots) {
      this.group.remove(root);
    }
    this.mountedRoots.length = 0;
    this.nightEmissiveMats.length = 0;

    for (const geo of this.ownedGeometries) {
      geo.dispose();
    }
    this.ownedGeometries.clear();

    for (const mat of this.ownedMaterials) {
      mat.dispose();
    }
    this.ownedMaterials.clear();

    for (const tex of this.ownedTextures) {
      tex.dispose();
    }
    this.ownedTextures.clear();
  }
}
