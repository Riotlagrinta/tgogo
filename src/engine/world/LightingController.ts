import * as THREE from 'three';
import type { LightingPreset, QualityPreset } from '../../shared/types';
import type { DisposableRegistry } from '../DisposableRegistry';

interface LightingConfig {
  skyTop: number;
  skyHorizon: number;
  fogColor: number;
  fogNear: number;
  fogFar: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunColor: number;
  sunIntensity: number;
  sunOffset: [number, number, number];
  ambientColor: number;
  ambientIntensity: number;
  emissiveStrength: number;
  nightFactor: number;
  sunDiscColor: number;
  sunDiscScale: number;
}

const LIGHTING_CONFIGS: Record<LightingPreset, LightingConfig> = {
  sun: {
    skyTop: 0x1e88e5,
    skyHorizon: 0x9be2ff,
    fogColor: 0xbfe7fb,
    fogNear: 260,
    fogFar: 1350,
    hemiSky: 0xdff5ff,
    hemiGround: 0x9a7b56,
    hemiIntensity: 1.05,
    sunColor: 0xfff5dd,
    sunIntensity: 1.85,
    sunOffset: [120, 180, -90],
    ambientColor: 0xe6f2ff,
    ambientIntensity: 0.25,
    emissiveStrength: 0.04,
    nightFactor: 0,
    sunDiscColor: 0xfff8cc,
    sunDiscScale: 1,
  },
  sunset: {
    skyTop: 0x3b1f5c,
    skyHorizon: 0xff8a4c,
    fogColor: 0xe38a63,
    fogNear: 220,
    fogFar: 1200,
    hemiSky: 0xffb38a,
    hemiGround: 0x4b2e3d,
    hemiIntensity: 0.9,
    sunColor: 0xff9a44,
    sunIntensity: 1.55,
    sunOffset: [-170, 62, 110],
    ambientColor: 0x6d3c5c,
    ambientIntensity: 0.32,
    emissiveStrength: 0.55,
    nightFactor: 0.55,
    sunDiscColor: 0xffc168,
    sunDiscScale: 1.4,
  },
  night: {
    // Nuit bleu profond atlantique : lisible, vibrante, jamais noir bouché
    skyTop: 0x07122a,
    skyHorizon: 0x18305a,
    fogColor: 0x112344,
    fogNear: 190,
    fogFar: 1050,
    hemiSky: 0x4f7cc4,
    hemiGround: 0x1c2338,
    hemiIntensity: 0.78,
    sunColor: 0x9ec5ff,
    sunIntensity: 0.68,
    sunOffset: [-95, 130, 85],
    ambientColor: 0x263f73,
    ambientIntensity: 0.45,
    emissiveStrength: 1.35,
    nightFactor: 1,
    sunDiscColor: 0xdbeafe,
    sunDiscScale: 0.72,
  },
};

const SHADOW_FRUSTUM_HALF = 110;

/**
 * Contrôleur d'ambiance lumineuse live ('sun' | 'sunset' | 'night') optimisé GPU modeste :
 * - 1 seule DirectionalLight (shadow map 1024 / 512 en 'eco') qui suit le joueur (snap texel)
 * - Dôme céleste dégradé léger (zéro post-processing / EffectComposer)
 * - Pilotage centralisé des matériaux émissifs (fenêtres, enseignes) et halos nocturnes
 */
export class LightingController {
  private readonly scene: THREE.Scene;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly ambientLight: THREE.AmbientLight;
  private readonly skyMesh: THREE.Mesh;
  private readonly skyUniforms: {
    topColor: { value: THREE.Color };
    horizonColor: { value: THREE.Color };
    bottomColor: { value: THREE.Color };
  };
  private readonly sunDisc: THREE.Mesh;
  private readonly sunDiscMat: THREE.MeshBasicMaterial;
  private readonly fog: THREE.Fog;

  private readonly emissiveMaterials = new Map<THREE.MeshStandardMaterial, number>();
  private readonly nightOnlyObjects = new Set<THREE.Object3D>();

  private currentPreset: LightingPreset = 'sun';
  private shadowMapSize = 1024;
  private sunOffset = new THREE.Vector3(120, 180, -90);

  constructor(scene: THREE.Scene, registry: DisposableRegistry) {
    this.scene = scene;

    this.fog = new THREE.Fog(0xbfe7fb, 260, 1350);
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(0xbfe7fb);

    this.hemiLight = new THREE.HemisphereLight(0xdff5ff, 0x9a7b56, 1.05);
    this.scene.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight(0xe6f2ff, 0.25);
    this.scene.add(this.ambientLight);

    // 1 seule DirectionalLight pour toute la ville
    this.sunLight = new THREE.DirectionalLight(0xfff5dd, 1.85);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(this.shadowMapSize, this.shadowMapSize);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 520;
    this.sunLight.shadow.camera.left = -SHADOW_FRUSTUM_HALF;
    this.sunLight.shadow.camera.right = SHADOW_FRUSTUM_HALF;
    this.sunLight.shadow.camera.top = SHADOW_FRUSTUM_HALF;
    this.sunLight.shadow.camera.bottom = -SHADOW_FRUSTUM_HALF;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Dôme céleste Shader léger (1 draw call)
    this.skyUniforms = {
      topColor: { value: new THREE.Color(0x1e88e5) },
      horizonColor: { value: new THREE.Color(0x9be2ff) },
      bottomColor: { value: new THREE.Color(0x7cc6e8) },
    };

    const skyGeo = registry.trackGeometry(new THREE.SphereGeometry(2400, 20, 12));
    const skyMat = registry.trackMaterial(
      new THREE.ShaderMaterial({
        uniforms: this.skyUniforms,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        vertexShader: `
          varying vec3 vWorldDir;
          void main() {
            vWorldDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 topColor;
          uniform vec3 horizonColor;
          uniform vec3 bottomColor;
          varying vec3 vWorldDir;
          void main() {
            float h = vWorldDir.y;
            vec3 col = h >= 0.0
              ? mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.55))
              : mix(horizonColor, bottomColor, clamp(-h * 3.0, 0.0, 1.0));
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      })
    );
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -10;
    this.scene.add(this.skyMesh);

    // Disque solaire / lunaire discret
    const discGeo = registry.trackGeometry(new THREE.CircleGeometry(72, 24));
    this.sunDiscMat = registry.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0xfff8cc,
        fog: false,
        depthWrite: false,
      })
    );
    this.sunDisc = new THREE.Mesh(discGeo, this.sunDiscMat);
    this.sunDisc.frustumCulled = false;
    this.scene.add(this.sunDisc);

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

  public applyPreset(preset: LightingPreset): void {
    this.currentPreset = preset;
    const cfg = LIGHTING_CONFIGS[preset];

    this.skyUniforms.topColor.value.setHex(cfg.skyTop);
    this.skyUniforms.horizonColor.value.setHex(cfg.skyHorizon);
    this.skyUniforms.bottomColor.value.setHex(cfg.fogColor);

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
    this.sunOffset.set(cfg.sunOffset[0], cfg.sunOffset[1], cfg.sunOffset[2]);

    this.sunDiscMat.color.setHex(cfg.sunDiscColor);
    this.sunDisc.scale.setScalar(cfg.sunDiscScale);

    for (const [mat, scale] of this.emissiveMaterials) {
      mat.emissiveIntensity = cfg.emissiveStrength * scale;
    }

    const showNight = cfg.nightFactor > 0.1;
    for (const obj of this.nightOnlyObjects) {
      obj.visible = showNight;
    }
  }

  public setShadowQuality(quality: Exclude<QualityPreset, 'auto'>): void {
    const targetSize = quality === 'eco' ? 512 : 1024;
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
   * Aligne le frustum d'ombre sur la position du joueur (snapé au texel pour éviter le scintillement).
   */
  public followTarget(x: number, z: number): void {
    const worldUnitsPerTexel = (SHADOW_FRUSTUM_HALF * 2) / this.shadowMapSize;
    const snappedX = Math.round(x / worldUnitsPerTexel) * worldUnitsPerTexel;
    const snappedZ = Math.round(z / worldUnitsPerTexel) * worldUnitsPerTexel;

    this.sunLight.target.position.set(snappedX, 0, snappedZ);
    this.sunLight.position.set(
      snappedX + this.sunOffset.x,
      this.sunOffset.y,
      snappedZ + this.sunOffset.z
    );
    this.sunLight.target.updateMatrixWorld();

    this.skyMesh.position.set(x, 0, z);

    const sunDir = this.sunOffset.clone().normalize().multiplyScalar(1700);
    this.sunDisc.position.set(x + sunDir.x, Math.max(80, sunDir.y), z + sunDir.z);
    this.sunDisc.lookAt(x, 0, z);
  }
}
