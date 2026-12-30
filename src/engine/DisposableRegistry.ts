import * as THREE from 'three';

type DisposeCallback = () => void;

/**
 * Registre strict de ressources WebGL (géométries, matériaux, textures, callbacks).
 * Garantit une libération complète VRAM lors du démontage d'une scène ou d'un intérieur.
 */
export class DisposableRegistry {
  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly materials = new Set<THREE.Material>();
  private readonly textures = new Set<THREE.Texture>();
  private readonly callbacks = new Set<DisposeCallback>();
  private disposed = false;

  public trackGeometry<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometries.add(geometry);
    return geometry;
  }

  public trackMaterial<T extends THREE.Material>(material: T): T {
    this.materials.add(material);
    return material;
  }

  public trackTexture<T extends THREE.Texture>(texture: T): T {
    this.textures.add(texture);
    return texture;
  }

  public trackCallback(callback: DisposeCallback): void {
    this.callbacks.add(callback);
  }

  /**
   * Parcourt récursivement un Object3D et enregistre ses géométries et matériaux.
   * Option `includeTextures` à false par défaut afin de ne pas détruire les textures partagées.
   */
  public trackObject<T extends THREE.Object3D>(object: T, includeTextures = false): T {
    object.traverse((node) => {
      if (
        node instanceof THREE.Mesh ||
        node instanceof THREE.Line ||
        node instanceof THREE.Points ||
        node instanceof THREE.InstancedMesh
      ) {
        if (node.geometry instanceof THREE.BufferGeometry) {
          this.geometries.add(node.geometry);
        }
        const rawMaterial = node.material;
        if (Array.isArray(rawMaterial)) {
          for (const mat of rawMaterial) {
            this.trackMaterialWithOptionalTextures(mat, includeTextures);
          }
        } else if (rawMaterial instanceof THREE.Material) {
          this.trackMaterialWithOptionalTextures(rawMaterial, includeTextures);
        }
      } else if (node instanceof THREE.Sprite) {
        this.trackMaterialWithOptionalTextures(node.material, includeTextures);
      }
    });
    return object;
  }

  private trackMaterialWithOptionalTextures(
    material: THREE.Material,
    includeTextures: boolean
  ): void {
    this.materials.add(material);
    if (!includeTextures) {
      return;
    }
    const candidate = material as unknown as Record<string, unknown>;
    const textureKeys = [
      'map',
      'emissiveMap',
      'alphaMap',
      'roughnessMap',
      'metalnessMap',
      'normalMap',
      'bumpMap',
    ] as const;
    for (const key of textureKeys) {
      const value = candidate[key];
      if (value instanceof THREE.Texture) {
        this.textures.add(value);
      }
    }
  }

  public disposeAll(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    for (const callback of this.callbacks) {
      try {
        callback();
      } catch {
        // Libération résiliente
      }
    }
    this.callbacks.clear();

    for (const geometry of this.geometries) {
      geometry.dispose();
    }
    this.geometries.clear();

    for (const material of this.materials) {
      material.dispose();
    }
    this.materials.clear();

    for (const texture of this.textures) {
      texture.dispose();
    }
    this.textures.clear();
  }
}
