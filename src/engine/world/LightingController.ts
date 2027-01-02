import * as THREE from 'three';
import type { LightingPreset, QualityPreset } from '../../shared/types';
import type { DisposableRegistry } from '../DisposableRegistry';
import { SkyHdriController } from '../graphics/SkyHdriController';

interface LightingConfig {
  fogColor: number;
  fogNear: number;
  fogFar: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunColor: number;
  sunIntensity: number;
  sunDistance: number;
  ambientColor: number;
  ambientIntensity: number;
  emissiveStrength: number;
  nightFactor: number;
  exposure: number;
}

const LIGHTING_CONFIGS: Record<LightingPreset, LightingConfig> = {
  sun: {
    fogColor: 0xd4e4ee,
    fogNear: 340,
    fogFar: 1750,
    hemiSky: 0xdff5ff,
    hemiGround: 0x9b7a52,
    hemiIntensity: 0.76,
    sunColor: 0xfff3d6,
    sunIntensity: 2.35,
    sunDistance: 210,
    ambientColor: 0xe6f2ff,
    ambientIntensity: 0.08,
    emissiveStrength: 0.04,
    nightFactor: 0,
    exposure: 0.98,
  },
  sunset: {
    fogColor: 0xe48058,
    fogNear: 230,
    fogFar: 1250,
    hemiSky: 0xffb38a,
    hemiGround: 0x4b2a3c,
    hemiIntensity: 0.85,
    sunColor: 0xff9d4a,
    sunIntensity: 1.85,
    sunDistance: 220,
    ambientColor: 0x6b3a58,
    ambientIntensity: 0.24,
    emissiveStrength: 0.62,
    nightFactor: 0.55,
    exposure: 1.04,
  },
  night: {
    // Nuit bleu profond atlantique : lisible, vibrante, néons & phares éclatants
    fogColor: 0x112446,
    fogNear: 195,
    fogFar: 1080,
    hemiSky: 0x4d7ac4,
    hemiGround: 0x1a2238,
    hemiIntensity: 0.7,
    sunColor: 0x9ec5ff,
    sunIntensity: 0.74,
    sunDistance: 190,
    ambientColor: 0x223b6e,
    ambientIntensity: 0.36,
    emissiveStrength: 1.5,
    nightFactor: 1,
    exposure: 1.04,
  },
};

const SHADOW_FRUSTUM_HALF = 95;

/**
 * Contrôleur d'ambiance lumineuse Ultra Engine ('sun' | 'sunset' | 'night') :
 * - Synchronise SkyHdriController (Dôme atmosphérique GLSL + HDRI IBL via PMREMGenerator)
 * - 1 seule DirectionalLight PCFSoftShadowMap (512 eco / 1024 auto / 2048 high),
 *   frustum serré ±95 m snapé au texel, shadow.radius = 3.2 pour ombres douces sans scintillement
 * - Pilotage centralisé des matériaux émissifs et halos/cônes nocturnes
 */
export class LightingController {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly skyHdri: SkyHdriController;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly ambientLight: THREE.AmbientLight;
  private readonly fog: THREE.Fog;

  private readonly emissiveMaterials = new Map<THREE.MeshStandardMaterial, number>();
  private readonly nightOnlyObjects = new Set<THREE.Object3D>();

  private currentPreset: LightingPreset = 'sun';
  private shadowMapSize = 1024;
  private sunOffset = new THREE.Vector3(96, 165, -88);

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    registry: DisposableRegistry
  ) {
    this.renderer = renderer;
    this.scene = scene;

    // Force PCFSoftShadowMap & ACES Filmic Tone Mapping sur le renderer
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.98;

    this.fog = new THREE.Fog(0xd4e4ee, 340, 1750);
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(0xd4e4ee);

    this.skyHdri = new SkyHdriController(renderer, scene, registry);
    registry.trackCallback(() => this.skyHdri.dispose());

    this.hemiLight = new THREE.HemisphereLight(0xdff5ff, 0x9b7a52, 0.76);
    this.scene.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight(0xe6f2ff, 0.08);
    this.scene.add(this.ambientLight);

    // 1 seule DirectionalLight avec ombres douces calibrées
    this.sunLight = new THREE.DirectionalLight(0xfff3d6, 2.35);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(this.shadowMapSize, this.shadowMapSize);
    this.sunLight.shadow.camera.near = 18;
    this.sunLight.shadow.camera.far = 520;
    this.sunLight.shadow.camera.left = -SHADOW_FRUSTUM_HALF;
    this.sunLight.shadow.camera.right = SHADOW_FRUSTUM_HALF;
    this.sunLight.shadow.camera.top = SHADOW_FRUSTUM_HALF;
    this.sunLight.shadow.camera.bottom = -SHADOW_FRUSTUM_HALF;
    this.sunLight.shadow.radius = 2.4;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.applyPreset('sun');
  }

  public registerEmissiveMaterial(
    material: THREE.MeshStandardMaterial,
    baseScale = 1
  ): THREE.MeshStandardMaterial {
    this.emissiveMaterials.set(material, baseScale);
    const cfg = LIGHTING_CONFIGS[this.currentPreset];
    material.emissiveIntensity = cfg.emissiveStrength * baseScale;
    return material;
  }

  public registerNightObject(obj: THREE.Object3D): void {
    this.nightOnlyObjects.add(obj);
    const cfg = LIGHTING_CONFIGS[this.currentPreset];
    obj.visible = cfg.nightFactor > 0.1;
  }

  public getPreset(): LightingPreset {
    return this.currentPreset;
  }

  public getNightFactor(): number {
    return LIGHTING_CONFIGS[this.currentPreset].nightFactor;
  }

  public getSunDirection(): THREE.Vector3 {
    return this.skyHdri.getSunDirection();
  }

  public applyPreset(preset: LightingPreset): void {
    this.currentPreset = preset;
    const cfg = LIGHTING_CONFIGS[preset];

    this.skyHdri.applyPreset(preset);
    this.renderer.toneMappingExposure = cfg.exposure;

    this.fog.color.setHex(cfg.fogColor);
    this.fog.near = cfg.fogNear;
    this.fog.far = cfg.fogFar;
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.setHex(cfg.fogColor);
    }

    this.hemiLight.color.setHex(cfg.hemiSky);
    this.hemiLight.groundColor.setHex(cfg.hemiGround);
    this.hemiLight.intensity = cfg.hemiIntensity;

    this.ambientLight.color.setHex(cfg.ambientColor);
    this.ambientLight.intensity = cfg.ambientIntensity;

    this.sunLight.color.setHex(cfg.sunColor);
    this.sunLight.intensity = cfg.sunIntensity;
    this.sunOffset
      .copy(this.skyHdri.getSunDirection())
      .multiplyScalar(cfg.sunDistance);

    for (const [mat, scale] of this.emissiveMaterials) {
      mat.emissiveIntensity = cfg.emissiveStrength * scale;
    }

    const showNight = cfg.nightFactor > 0.1;
    for (const obj of this.nightOnlyObjects) {
      obj.visible = showNight;
    }
  }

  /**
   * Résolution shadow map par preset : 512 ('eco'), 1024 ('auto'), 2048 ('high').
   */
  public setShadowQuality(preset: QualityPreset): void {
    const targetSize = preset === 'eco' ? 512 : preset === 'high' ? 2048 : 1024;
    if (targetSize === this.shadowMapSize) {
      return;
    }
    this.shadowMapSize = targetSize;
    this.sunLight.shadow.mapSize.set(targetSize, targetSize);
    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }
    this.sunLight.shadow.needsUpdate = true;
  }

  /**
   * Aligne le frustum d'ombre ±95 m sur le joueur (snapé au texel) et anime les nuages du ciel.
   */
  public followTarget(x: number, z: number, elapsedSec = 0): void {
    const worldUnitsPerTexel = (SHADOW_FRUSTUM_HALF * 2) / this.shadowMapSize;
    const snappedX = Math.round(x / worldUnitsPerTexel) * worldUnitsPerTexel;
    const snappedZ = Math.round(z / worldUnitsPerTexel) * worldUnitsPerTexel;

    this.sunLight.target.position.set(snappedX, 0, snappedZ);
    this.sunLight.position.set(
      snappedX + this.sunOffset.x,
      Math.max(48, this.sunOffset.y),
      snappedZ + this.sunOffset.z
    );
    this.sunLight.target.updateMatrixWorld();

    this.skyHdri.update(elapsedSec, x, z);
  }
}
