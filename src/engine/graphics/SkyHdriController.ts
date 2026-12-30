import * as THREE from 'three';
import type { LightingPreset } from '../../shared/types';
import type { DisposableRegistry } from '../DisposableRegistry';

interface SkyThemeConfig {
  readonly zenithColor: number;
  readonly horizonColor: number;
  readonly nadirColor: number;
  readonly sunColor: number;
  readonly cloudTint: number;
  readonly cloudShadow: number;
  readonly cloudCoverage: number;
  readonly starIntensity: number;
  readonly sunDirection: [number, number, number];
  readonly envIntensity: number;
  readonly sunDiscSharpness: number;
  readonly mieStrength: number;
}

const SKY_THEMES: Record<LightingPreset, SkyThemeConfig> = {
  sun: {
    zenithColor: 0x0f67c4,
    horizonColor: 0xa6e1fa,
    nadirColor: 0xd9c6a3,
    sunColor: 0xfff3c4,
    cloudTint: 0xffffff,
    cloudShadow: 0xb9d7ee,
    cloudCoverage: 0.48,
    starIntensity: 0.0,
    sunDirection: [0.46, 0.78, -0.42],
    envIntensity: 1.05,
    sunDiscSharpness: 420.0,
    mieStrength: 0.55,
  },
  sunset: {
    zenithColor: 0x26174a,
    horizonColor: 0xff7b42,
    nadirColor: 0x4b2a3b,
    sunColor: 0xffbe68,
    cloudTint: 0xffc088,
    cloudShadow: 0x5c2c52,
    cloudCoverage: 0.56,
    starIntensity: 0.18,
    sunDirection: [-0.74, 0.27, 0.61],
    envIntensity: 1.12,
    sunDiscSharpness: 220.0,
    mieStrength: 1.15,
  },
  night: {
    zenithColor: 0x040b1d,
    horizonColor: 0x162d57,
    nadirColor: 0x121b30,
    sunColor: 0xdbeafe,
    cloudTint: 0x4a699e,
    cloudShadow: 0x0b1630,
    cloudCoverage: 0.42,
    starIntensity: 1.0,
    sunDirection: [-0.45, 0.68, 0.58],
    envIntensity: 0.78,
    sunDiscSharpness: 650.0,
    mieStrength: 0.32,
  },
};

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uNadir;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uCloudTint;
  uniform vec3 uCloudShadow;
  uniform float uCloudCoverage;
  uniform float uStarIntensity;
  uniform float uSunDiscSharpness;
  uniform float uMieStrength;
  uniform float uTime;

  varying vec3 vWorldDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbmClouds(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise2D(p);
      p = rot * p * 2.02 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    vec3 sunDir = normalize(uSunDir);
    float h = dir.y;

    // Diffusion atmosphérique Rayleigh (zénith -> horizon -> sol)
    vec3 sky = h >= 0.0
      ? mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.52))
      : mix(uHorizon, uNadir, clamp(-h * 3.5, 0.0, 1.0));

    // Halo Mie autour du soleil/lune et horizon chaud
    float sunDot = max(dot(dir, sunDir), 0.0);
    float mieHalo = pow(sunDot, 7.0) * 0.45 * uMieStrength + pow(sunDot, 42.0) * 0.65 * uMieStrength;
    float sunDisc = smoothstep(0.9965, 0.9992, sunDot) * (1.2 + uSunDiscSharpness * 0.002);
    sky += uSunColor * (mieHalo + sunDisc);

    // Étoiles fines la nuit
    if (uStarIntensity > 0.01 && h > 0.04) {
      vec2 starUv = floor(dir.xz / (h + 0.25) * 145.0);
      float st = hash21(starUv);
      float twinkle = 0.65 + 0.35 * sin(uTime * 2.5 + st * 40.0);
      float starMask = smoothstep(0.992, 0.999, st) * smoothstep(0.05, 0.32, h) * uStarIntensity;
      sky += vec3(0.88, 0.94, 1.0) * starMask * twinkle * 1.4;
    }

    // Nuages procéduraux fBm dérivant lentement sur le ciel de Lomé
    if (h > 0.02) {
      vec2 cloudUv = dir.xz / (h + 0.18) * 1.15 + vec2(uTime * 0.011, -uTime * 0.006);
      float n1 = fbmClouds(cloudUv);
      float n2 = fbmClouds(cloudUv * 2.1 + vec2(4.2, -2.7));
      float cloudDensity = smoothstep(1.0 - uCloudCoverage, 0.88, n1 * 0.72 + n2 * 0.28);
      float horizonFade = smoothstep(0.02, 0.22, h);
      float sunLit = 0.4 + 0.6 * pow(sunDot, 2.2);
      vec3 cloudCol = mix(uCloudShadow, uCloudTint, clamp(sunLit + n2 * 0.25, 0.0, 1.0));
      // Liseré doré sur les nuages proches du soleil
      cloudCol += uSunColor * pow(sunDot, 5.0) * 0.32 * uMieStrength;
      sky = mix(sky, cloudCol, cloudDensity * horizonFade * 0.78);
    }

    gl_FragColor = vec4(sky, 1.0);
  }
`;

/**
 * Contrôleur de Ciel Atmosphérique & HDRI IBL (`PMREMGenerator`) :
 * - Dôme céleste GLSL avec Rayleigh/Mie, nuages fBm animés, soleil/lune & étoiles
 * - Génère une vraie Environment Map HDRI via `PMREMGenerator.fromScene()` assignée à `scene.environment`
 * - Libère proprement les WebGLRenderTarget précédents à chaque changement d'ambiance et au `dispose()`
 */
export class SkyHdriController {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly pmremGenerator: THREE.PMREMGenerator;

  private readonly skyMesh: THREE.Mesh;
  private readonly skyUniforms: {
    uZenith: { value: THREE.Color };
    uHorizon: { value: THREE.Color };
    uNadir: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uCloudTint: { value: THREE.Color };
    uCloudShadow: { value: THREE.Color };
    uCloudCoverage: { value: number };
    uStarIntensity: { value: number };
    uSunDiscSharpness: { value: number };
    uMieStrength: { value: number };
    uTime: { value: number };
  };

  private readonly envCache = new Map<LightingPreset, THREE.WebGLRenderTarget>();
  private currentPreset: LightingPreset = 'sun';

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    registry: DisposableRegistry
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.pmremGenerator = new THREE.PMREMGenerator(renderer);
    this.pmremGenerator.compileEquirectangularShader();

    const init = SKY_THEMES.sun;
    this.skyUniforms = {
      uZenith: { value: new THREE.Color(init.zenithColor) },
      uHorizon: { value: new THREE.Color(init.horizonColor) },
      uNadir: { value: new THREE.Color(init.nadirColor) },
      uSunDir: {
        value: new THREE.Vector3(...init.sunDirection).normalize(),
      },
      uSunColor: { value: new THREE.Color(init.sunColor) },
      uCloudTint: { value: new THREE.Color(init.cloudTint) },
      uCloudShadow: { value: new THREE.Color(init.cloudShadow) },
      uCloudCoverage: { value: init.cloudCoverage },
      uStarIntensity: { value: init.starIntensity },
      uSunDiscSharpness: { value: init.sunDiscSharpness },
      uMieStrength: { value: init.mieStrength },
      uTime: { value: 0 },
    };

    const skyGeo = registry.trackGeometry(new THREE.SphereGeometry(2450, 28, 18));
    const skyMat = registry.trackMaterial(
      new THREE.ShaderMaterial({
        uniforms: this.skyUniforms,
        vertexShader: SKY_VERTEX_SHADER,
        fragmentShader: SKY_FRAGMENT_SHADER,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      })
    );

    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -20;
    this.scene.add(this.skyMesh);
  }

  public getSunDirection(): THREE.Vector3 {
    return this.skyUniforms.uSunDir.value;
  }

  public getHorizonColorHex(preset: LightingPreset): number {
    return SKY_THEMES[preset].horizonColor;
  }

  public applyPreset(preset: LightingPreset): void {
    this.currentPreset = preset;
    const cfg = SKY_THEMES[preset];

    this.skyUniforms.uZenith.value.setHex(cfg.zenithColor);
    this.skyUniforms.uHorizon.value.setHex(cfg.horizonColor);
    this.skyUniforms.uNadir.value.setHex(cfg.nadirColor);
    this.skyUniforms.uSunDir.value.set(...cfg.sunDirection).normalize();
    this.skyUniforms.uSunColor.value.setHex(cfg.sunColor);
    this.skyUniforms.uCloudTint.value.setHex(cfg.cloudTint);
    this.skyUniforms.uCloudShadow.value.setHex(cfg.cloudShadow);
    this.skyUniforms.uCloudCoverage.value = cfg.cloudCoverage;
    this.skyUniforms.uStarIntensity.value = cfg.starIntensity;
    this.skyUniforms.uSunDiscSharpness.value = cfg.sunDiscSharpness;
    this.skyUniforms.uMieStrength.value = cfg.mieStrength;

    // Génère ou réutilise la texture HDRI IBL PMREM calibrée pour ce preset
    let envRt = this.envCache.get(preset);
    if (!envRt) {
      envRt = this.buildHdriEnvForPreset(preset, cfg);
      this.envCache.set(preset, envRt);
    }
    this.scene.environment = envRt.texture;
    this.scene.environmentIntensity = cfg.envIntensity;
  }

  private buildHdriEnvForPreset(
    preset: LightingPreset,
    cfg: SkyThemeConfig
  ): THREE.WebGLRenderTarget {
    const hdriScene = new THREE.Scene();

    // Dôme gradient HDRI + carte lumineuse solaire/lunaire + rebond chaud latérite
    const domeGeo = new THREE.SphereGeometry(20, 20, 14);
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        uZenith: { value: new THREE.Color(cfg.zenithColor) },
        uHorizon: { value: new THREE.Color(cfg.horizonColor) },
        uNadir: { value: new THREE.Color(cfg.nadirColor) },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uNadir;
        varying vec3 vDir;
        void main() {
          float h = vDir.y;
          vec3 col = h >= 0.0
            ? mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55))
            : mix(uHorizon, uNadir, clamp(-h * 2.5, 0.0, 1.0));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    hdriScene.add(new THREE.Mesh(domeGeo, domeMat));

    // Pic lumineux HDR (soleil / lune) pour reflets spéculaires nets sur clearcoat carrosserie
    const sunDir = new THREE.Vector3(...cfg.sunDirection).normalize();
    const sunCardGeo = new THREE.CircleGeometry(preset === 'sunset' ? 4.2 : 2.8, 16);
    const sunPeakBoost = preset === 'night' ? 2.2 : preset === 'sunset' ? 4.5 : 5.2;
    const sunCol = new THREE.Color(cfg.sunColor).multiplyScalar(sunPeakBoost);
    const sunCardMat = new THREE.MeshBasicMaterial({ color: sunCol, side: THREE.DoubleSide });
    const sunCard = new THREE.Mesh(sunCardGeo, sunCardMat);
    sunCard.position.copy(sunDir).multiplyScalar(15);
    sunCard.lookAt(0, 0, 0);
    hdriScene.add(sunCard);

    // En mode nuit : cartes néons chauds/cyan simulant les lumières urbaines de Lomé dans les reflets
    const extraGeos: THREE.BufferGeometry[] = [];
    const extraMats: THREE.Material[] = [];
    if (preset === 'night') {
      const neonSpecs: ReadonlyArray<{ pos: [number, number, number]; color: number }> = [
        { pos: [12, 2.5, 6], color: 0xf59e0b },
        { pos: [-11, 2.2, -7], color: 0x38bdf8 },
        { pos: [5, 1.8, -12], color: 0xfacc15 },
      ];
      for (const n of neonSpecs) {
        const g = new THREE.PlaneGeometry(5, 1.8);
        const m = new THREE.MeshBasicMaterial({
          color: new THREE.Color(n.color).multiplyScalar(2.2),
          side: THREE.DoubleSide,
        });
        const card = new THREE.Mesh(g, m);
        card.position.set(...n.pos);
        card.lookAt(0, 0, 0);
        hdriScene.add(card);
        extraGeos.push(g);
        extraMats.push(m);
      }
    }

    const prevToneMapping = this.renderer.toneMapping;
    this.renderer.toneMapping = THREE.NoToneMapping;
    const envRt = this.pmremGenerator.fromScene(hdriScene, 0.035);
    this.renderer.toneMapping = prevToneMapping;

    // Nettoyage immédiat de la mini-scène de capture HDRI
    domeGeo.dispose();
    domeMat.dispose();
    sunCardGeo.dispose();
    sunCardMat.dispose();
    for (const g of extraGeos) g.dispose();
    for (const m of extraMats) m.dispose();

    return envRt;
  }

  public getCurrentPreset(): LightingPreset {
    return this.currentPreset;
  }

  public update(elapsedSec: number, followX: number, followZ: number): void {
    this.skyUniforms.uTime.value = elapsedSec;
    this.skyMesh.position.set(followX, 0, followZ);
  }

  public dispose(): void {
    this.scene.environment = null;
    for (const rt of this.envCache.values()) {
      rt.dispose();
    }
    this.envCache.clear();
    this.pmremGenerator.dispose();
  }
}
