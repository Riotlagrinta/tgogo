import * as THREE from 'three';
import type {
  InteriorId,
  OutfitId,
  PlayerSave,
  QualityPreset,
  Vec2Tuple,
} from '../../shared/types';
import type { DisposableRegistry } from '../DisposableRegistry';
import type { ProceduralTextures } from '../world/ProceduralTextures';

export interface InteriorStation {
  readonly id: string;
  readonly label: string;
  readonly sublabel: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly accentColor: string;
}

export interface InteriorBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface InteriorObstacle {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface InteriorExitZone {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export interface BuiltInterior {
  readonly id: InteriorId;
  readonly scene: THREE.Scene;
  readonly bounds: InteriorBounds;
  readonly obstacles: InteriorObstacle[];
  readonly spawnPoint: Vec2Tuple;
  readonly spawnHeadingRad: number;
  readonly exitZone: InteriorExitZone;
  readonly stations: InteriorStation[];
  readonly registry: DisposableRegistry;
  update(dt: number, elapsedSec: number): void;
  syncSave?(save: PlayerSave): void;
}

export interface InteriorBuildContext {
  readonly textures: ProceduralTextures;
  readonly save: PlayerSave;
  readonly outfitId: OutfitId;
  readonly quality: QualityPreset;
  readonly effectiveQuality: Exclude<QualityPreset, 'auto'>;
}

export interface AnimatedBeaconHandle {
  update(elapsedSec: number): void;
}

/**
 * Ajoute un repère visuel lumineux (anneau sol + faisceau léger + panneau flottant)
 * pour une borne interactive intérieure.
 */
export function createStationBeacon(
  scene: THREE.Scene,
  station: InteriorStation,
  textures: ProceduralTextures,
  registry: DisposableRegistry
): AnimatedBeaconHandle {
  const accent = new THREE.Color(station.accentColor);
  const group = new THREE.Group();
  group.position.set(station.x, 0, station.z);

  const ringGeo = registry.trackGeometry(new THREE.TorusGeometry(1.15, 0.075, 8, 28));
  const ringMat = registry.trackMaterial(
    new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.92 })
  );
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.08;
  group.add(ring);

  const discGeo = registry.trackGeometry(new THREE.CircleGeometry(1.05, 24));
  discGeo.rotateX(-Math.PI / 2);
  const discMat = registry.trackMaterial(
    new THREE.MeshBasicMaterial({
      color: accent,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    })
  );
  const disc = new THREE.Mesh(discGeo, discMat);
  disc.position.y = 0.04;
  group.add(disc);

  const signTex = textures.getSignTexture(station.label, station.sublabel, station.accentColor, '#0F172A');
  const signMat = registry.trackMaterial(
    new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide })
  );
  const sign = new THREE.Mesh(registry.trackGeometry(new THREE.PlaneGeometry(2.8, 0.9)), signMat);
  sign.position.set(0, 2.55, 0);
  group.add(sign);

  scene.add(group);

  return {
    update(elapsedSec: number) {
      ring.rotation.z = elapsedSec * 0.9;
      const pulse = 1 + Math.sin(elapsedSec * 3.4) * 0.06;
      ring.scale.setScalar(pulse);
      sign.position.y = 2.55 + Math.sin(elapsedSec * 2.2 + station.x) * 0.12;
    },
  };
}

/**
 * Crée la porte de sortie lumineuse standard au mur Sud d'un intérieur.
 */
export function createExitDoorVisual(
  scene: THREE.Scene,
  exitZone: InteriorExitZone,
  wallZ: number,
  textures: ProceduralTextures,
  registry: DisposableRegistry
): AnimatedBeaconHandle {
  const group = new THREE.Group();

  // Encadrement porte lumineux
  const frameMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      emissive: new THREE.Color(0x22c55e),
      emissiveIntensity: 0.45,
      roughness: 0.4,
    })
  );
  const leftPost = new THREE.Mesh(registry.trackGeometry(new THREE.BoxGeometry(0.28, 3.4, 0.36)), frameMat);
  leftPost.position.set(exitZone.x - 1.55, 1.7, wallZ - 0.1);
  const rightPost = leftPost.clone();
  rightPost.position.x = exitZone.x + 1.55;
  const topBar = new THREE.Mesh(registry.trackGeometry(new THREE.BoxGeometry(3.4, 0.32, 0.36)), frameMat);
  topBar.position.set(exitZone.x, 3.45, wallZ - 0.1);
  group.add(leftPost, rightPost, topBar);

  // Voile lumineux de portail de sortie
  const doorGlowMat = registry.trackMaterial(
    new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  const doorGlow = new THREE.Mesh(registry.trackGeometry(new THREE.PlaneGeometry(2.9, 3.3)), doorGlowMat);
  doorGlow.position.set(exitZone.x, 1.65, wallZ - 0.14);
  group.add(doorGlow);

  // Panneau SORTIE [E]
  const signTex = textures.getSignTexture('SORTIE LOMÉ', 'APPUYER SUR [E]', '#4ADE80', '#052E16');
  const signMat = registry.trackMaterial(
    new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide })
  );
  const sign = new THREE.Mesh(registry.trackGeometry(new THREE.PlaneGeometry(2.8, 0.85)), signMat);
  sign.position.set(exitZone.x, 4.15, wallZ - 0.18);
  sign.rotation.y = Math.PI;
  group.add(sign);

  // Anneau sol de sortie bien à plat sur le sol (rotation.x = PI/2, y = 0.08)
  const ringGeo = registry.trackGeometry(new THREE.TorusGeometry(1.35, 0.075, 8, 28));
  const ringMat = registry.trackMaterial(
    new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.9 })
  );
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(exitZone.x, 0.08, exitZone.z);
  group.add(ring);

  scene.add(group);

  return {
    update(elapsedSec: number) {
      ring.rotation.z = -elapsedSec * 0.9;
      const pulse = 1 + Math.sin(elapsedSec * 3.0) * 0.045;
      ring.scale.setScalar(pulse);
      doorGlowMat.opacity = 0.14 + Math.sin(elapsedSec * 3.0) * 0.04;
    },
  };
}
