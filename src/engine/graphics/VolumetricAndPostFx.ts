import * as THREE from 'three';
import type { LightingPreset, QualityPreset } from '../../shared/types';
import type { DisposableRegistry } from '../DisposableRegistry';

/**
 * Matériau de cône volumétrique doux (God Rays, phares, projecteurs Garage/Hôtel) :
 * - Atténuation Fresnel sur les bords (zéro arête dure)
 * - Dégradé longitudinal doux aux extrémités
 */
export function createVolumetricConeMaterial(
  colorHex: number,
  opacity: number
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 localPos = vec4(position, 1.0);
        vec3 localNormal = normal;
        #ifdef USE_INSTANCING
          localPos = instanceMatrix * localPos;
          localNormal = mat3(instanceMatrix) * localNormal;
        #endif
        vec4 mvPos = modelViewMatrix * localPos;
        vNormalView = normalize(normalMatrix * localNormal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        float fresnel = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 1.8);
        float verticalFade = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.06, vUv.y);
        float alpha = fresnel * verticalFade * uOpacity;
        if (alpha < 0.002) discard;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
}

/**
 * Rayons de soleil volumétriques (God Rays) au-dessus de la Place de l'Indépendance
 * et de l'Hôtel 2 Février (dorés/cinéma en sunset, lumineux en sun, masqués en night & eco).
 */
export class VolumetricGodRays {
  public readonly group = new THREE.Group();
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly meshes: THREE.Mesh[] = [];

  constructor(registry: DisposableRegistry) {
    this.group.name = 'VolumetricGodRays';

    const specs: ReadonlyArray<{ x: number; z: number; radiusTop: number; radiusBot: number; height: number }> = [
      { x: 10, z: -6, radiusTop: 14, radiusBot: 36, height: 150 },
      { x: 185, z: -98, radiusTop: 18, radiusBot: 44, height: 175 },
      { x: 96, z: -52, radiusTop: 15, radiusBot: 38, height: 160 },
      { x: 325, z: 760, radiusTop: 16, radiusBot: 42, height: 140 },
    ];

    for (const s of specs) {
      const geo = registry.trackGeometry(
        new THREE.CylinderGeometry(s.radiusTop, s.radiusBot, s.height, 14, 1, true)
      );
      const mat = registry.trackMaterial(createVolumetricConeMaterial(0xfff1c4, 0.12));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(s.x, s.height * 0.44, s.z);
      mesh.rotation.set(0.28, 0.25, -0.34);
      mesh.frustumCulled = true;
      this.group.add(mesh);
      this.materials.push(mat);
      this.meshes.push(mesh);
    }
  }

  public update(
    elapsedSec: number,
    lighting: LightingPreset,
    effectiveQuality: Exclude<QualityPreset, 'auto'>
  ): void {
    const visible = lighting !== 'night' && effectiveQuality !== 'eco';
    this.group.visible = visible;
    if (!visible) {
      return;
    }

    const isSunset = lighting === 'sunset';
    const baseOpacity = isSunset ? 0.21 : 0.11;
    const tint = isSunset ? 0xffa857 : 0xfff3cb;

    for (let i = 0; i < this.materials.length; i += 1) {
      const mat = this.materials[i];
      const mesh = this.meshes[i];
      if (!mat || !mesh) {
        continue;
      }
      const uColor = mat.uniforms.uColor;
      const uOpacity = mat.uniforms.uOpacity;
      if (uColor?.value instanceof THREE.Color) {
        uColor.value.setHex(tint);
      }
      if (uOpacity) {
        uOpacity.value = baseOpacity * (0.88 + Math.sin(elapsedSec * 0.7 + i * 1.4) * 0.12);
      }
      mesh.rotation.z = isSunset ? 0.48 : -0.32;
      mesh.rotation.x = isSunset ? -0.35 : 0.25;
    }
  }
}

export interface OceanShaderHandle {
  readonly material: THREE.ShaderMaterial;
  update(elapsedSec: number, lighting: LightingPreset, sunDir: THREE.Vector3): void;
}

/**
 * Shader Océan Atlantique Translucide & Réfléchissant (Fresnel ciel/soleil/lune +
 * eau turquoise peu profonde près du rivage + écume côtière animée + bleu profond au large).
 */
export function createOceanShaderMaterial(registry: DisposableRegistry): OceanShaderHandle {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.46, 0.78, -0.42).normalize() },
    uSunColor: { value: new THREE.Color(0xfff4c9) },
    uSkyColor: { value: new THREE.Color(0x7fd4fa) },
    uShallowColor: { value: new THREE.Color(0x28b8c5) },
    uDeepColor: { value: new THREE.Color(0x064875) },
    uSandColor: { value: new THREE.Color(0xe6c88c) },
    uFoamColor: { value: new THREE.Color(0xf0fbff) },
  };

  const material = registry.trackMaterial(
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: true,
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vWorldPos;
        varying float vShoreT;
        varying vec2 vWaveUv;

        void main() {
          // uv.y vaut 0 au rivage et 1 au large
          vShoreT = uv.y;
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          float amp = mix(0.08, 0.45, smoothstep(0.0, 0.25, vShoreT));
          float w1 = sin(worldPos.x * 0.022 + uTime * 1.45) * cos(worldPos.z * 0.018 - uTime * 1.1);
          float w2 = sin((worldPos.x * 0.045 - worldPos.z * 0.032) + uTime * 2.1) * 0.45;
          worldPos.y += (w1 + w2) * amp;

          vWorldPos = worldPos.xyz;
          vWaveUv = worldPos.xz * 0.035;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uSkyColor;
        uniform vec3 uShallowColor;
        uniform vec3 uDeepColor;
        uniform vec3 uSandColor;
        uniform vec3 uFoamColor;

        varying vec3 vWorldPos;
        varying float vShoreT;
        varying vec2 vWaveUv;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.12);
          return fract(p.x * p.y);
        }

        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float waveFbm(vec2 p) {
          float n = 0.0;
          n += 0.55 * vnoise(p + vec2(uTime * 0.35, -uTime * 0.28));
          n += 0.30 * vnoise(p * 2.3 + vec2(-uTime * 0.42, uTime * 0.51));
          n += 0.15 * vnoise(p * 4.7 + vec2(uTime * 0.7, uTime * 0.32));
          return n;
        }

        void main() {
          // Perturbation normale double fBm pour miroitements réalistes
          float eps = 0.12;
          float hC = waveFbm(vWaveUv);
          float hX = waveFbm(vWaveUv + vec2(eps, 0.0));
          float hZ = waveFbm(vWaveUv + vec2(0.0, eps));
          vec3 N = normalize(vec3((hC - hX) * 2.6, 1.0, (hC - hZ) * 2.6));

          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(uSunDir);
          vec3 H = normalize(L + V);

          // Fresnel eau (Schlick)
          float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 4.2);

          // Profondeur & translucidité côtière
          float depthFactor = smoothstep(0.0, 0.18, vShoreT);
          vec3 waterBody = mix(uShallowColor, uDeepColor, depthFactor);

          // Fond sableux visible par transparence sur les premiers mètres de la plage
          float sandReveal = 1.0 - smoothstep(0.0, 0.075, vShoreT);
          vec3 refracted = mix(waterBody, mix(uSandColor, uShallowColor, 0.42), sandReveal * 0.78);

          // Réflexion du ciel + scintillement spéculaire soleil/lune
          float spec = pow(max(dot(N, H), 0.0), 110.0) * 1.65 + pow(max(dot(N, H), 0.0), 22.0) * 0.25;
          vec3 color = mix(refracted, uSkyColor, clamp(fresnel * 0.82, 0.0, 0.88));
          color += uSunColor * spec;

          // Écume blanche animée léchant le rivage
          float foamWave = sin(vShoreT * 75.0 - uTime * 3.1 + hC * 4.5);
          float shoreFoam = smoothstep(0.045, 0.002, vShoreT) * smoothstep(-0.2, 0.65, foamWave);
          float crestFoam = smoothstep(0.76, 0.92, hC) * 0.28;
          color = mix(color, uFoamColor, clamp(shoreFoam * 0.85 + crestFoam, 0.0, 0.92));

          float alpha = smoothstep(0.0, 0.018, vShoreT) * 0.88 + 0.12;
          gl_FragColor = vec4(color, alpha);
        }
      `,
    })
  );

  return {
    material,
    update(elapsedSec: number, lighting: LightingPreset, sunDir: THREE.Vector3) {
      uniforms.uTime.value = elapsedSec;
      uniforms.uSunDir.value.copy(sunDir).normalize();
      if (lighting === 'night') {
        uniforms.uSunColor.value.setHex(0xcbe2ff);
        uniforms.uSkyColor.value.setHex(0x16315e);
        uniforms.uShallowColor.value.setHex(0x0f5c78);
        uniforms.uDeepColor.value.setHex(0x041d38);
        uniforms.uFoamColor.value.setHex(0x94b8db);
      } else if (lighting === 'sunset') {
        uniforms.uSunColor.value.setHex(0xffb454);
        uniforms.uSkyColor.value.setHex(0xd46b5c);
        uniforms.uShallowColor.value.setHex(0x28869c);
        uniforms.uDeepColor.value.setHex(0x103357);
        uniforms.uFoamColor.value.setHex(0xffe1c2);
      } else {
        uniforms.uSunColor.value.setHex(0xfff5d4);
        uniforms.uSkyColor.value.setHex(0x8cd9ff);
        uniforms.uShallowColor.value.setHex(0x22b8c8);
        uniforms.uDeepColor.value.setHex(0x064c7d);
        uniforms.uFoamColor.value.setHex(0xf2fcff);
      }
    },
  };
}

type ParticleKind = 'drift' | 'nitro' | 'dust' | 'ambient';

interface PooledParticle {
  active: boolean;
  kind: ParticleKind;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  baseScale: number;
}

const PARTICLE_POOL_SIZE = 320;

/**
 * Système de particules multi-effets GPU (1 seul InstancedMesh = 1 draw call) :
 * - Fumée de drift blanche/grise
 * - Étincelles Nitro cyan/or
 * - Poussière de sable/latérite hors-route
 * - Motes atmosphériques (poussière d'Harmattan dorée le jour / lucioles lumineuses la nuit)
 */
export class ParticleSystem {
  public readonly mesh: THREE.InstancedMesh;
  private readonly particles: PooledParticle[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private cursor = 0;
  private vehicleEmitAccum = 0;
  private ambientEmitAccum = 0;

  constructor(registry: DisposableRegistry) {
    const geo = registry.trackGeometry(new THREE.IcosahedronGeometry(0.24, 0));
    const mat = registry.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
      })
    );
    this.mesh = new THREE.InstancedMesh(geo, mat, PARTICLE_POOL_SIZE);
    this.mesh.frustumCulled = false;

    const initColor = new THREE.Color(0xffffff);
    for (let i = 0; i < PARTICLE_POOL_SIZE; i += 1) {
      this.particles.push({
        active: false,
        kind: 'drift',
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 1,
        baseScale: 1,
      });
      this.dummy.position.set(0, -100, 0);
      this.dummy.scale.setScalar(0.0001);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, initColor);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  private spawn(
    kind: ParticleKind,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    baseScale: number,
    colorHex: number
  ): void {
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % PARTICLE_POOL_SIZE;
    const p = this.particles[idx];
    if (!p) {
      return;
    }
    p.active = true;
    p.kind = kind;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.life = life;
    p.baseScale = baseScale;

    this.tmpColor.setHex(colorHex);
    this.mesh.setColorAt(idx, this.tmpColor);
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  public update(
    dt: number,
    params: {
      playerX: number;
      playerZ: number;
      headingRad: number;
      speedKmh: number;
      isCar: boolean;
      isDrifting: boolean;
      isBoosting: boolean;
      onSand: boolean;
      lighting: LightingPreset;
      quality: Exclude<QualityPreset, 'auto'>;
      activeGameplay: boolean;
    }
  ): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const emitMult = params.quality === 'eco' ? 0.45 : 1.0;

    // 1. Particules véhicule (drift, nitro, poussière sable)
    if (params.activeGameplay) {
      const backDist = params.isCar ? 2.3 : 1.1;
      const sinH = Math.sin(params.headingRad);
      const cosH = Math.cos(params.headingRad);

      this.vehicleEmitAccum += safeDt * emitMult;
      if (this.vehicleEmitAccum >= 0.022) {
        this.vehicleEmitAccum = 0;

        if (params.isDrifting) {
          const spreads = params.isCar ? [-0.72, 0.72] : [0];
          for (const lat of spreads) {
            const sx = params.playerX - sinH * backDist + cosH * lat;
            const sz = params.playerZ - cosH * backDist - sinH * lat;
            this.spawn(
              'drift',
              sx + (Math.random() - 0.5) * 0.25,
              0.22,
              sz + (Math.random() - 0.5) * 0.25,
              (Math.random() - 0.5) * 1.4,
              0.9 + Math.random() * 1.1,
              (Math.random() - 0.5) * 1.4,
              0.62,
              0.95 + Math.random() * 0.45,
              params.onSand ? 0xe6c88c : 0xe2e8f0
            );
          }
        }

        if (params.isBoosting) {
          const sx = params.playerX - sinH * (backDist + 0.3);
          const sz = params.playerZ - cosH * (backDist + 0.3);
          const isCyan = Math.random() > 0.35;
          this.spawn(
            'nitro',
            sx + (Math.random() - 0.5) * 0.35,
            0.38 + Math.random() * 0.25,
            sz + (Math.random() - 0.5) * 0.35,
            -sinH * 6 + (Math.random() - 0.5) * 2.4,
            0.5 + Math.random() * 1.5,
            -cosH * 6 + (Math.random() - 0.5) * 2.4,
            0.28,
            0.52 + Math.random() * 0.35,
            isCyan ? 0x38bdf8 : 0xfacc15
          );
        }

        if (params.onSand && params.speedKmh > 18 && !params.isDrifting) {
          const sx = params.playerX - sinH * backDist;
          const sz = params.playerZ - cosH * backDist;
          this.spawn(
            'dust',
            sx + (Math.random() - 0.5) * 0.6,
            0.18,
            sz + (Math.random() - 0.5) * 0.6,
            (Math.random() - 0.5) * 1.6,
            1.1 + Math.random() * 0.9,
            (Math.random() - 0.5) * 1.6,
            0.55,
            0.85,
            0xdcb97b
          );
        }
      }
    }

    // 2. Particules atmosphériques d'ambiance (Harmattan doré / lucioles nocturnes)
    this.ambientEmitAccum += safeDt * emitMult;
    if (this.ambientEmitAccum >= 0.085) {
      this.ambientEmitAccum = 0;
      const angle = Math.random() * Math.PI * 2;
      const dist = 6 + Math.random() * 28;
      const ax = params.playerX + Math.cos(angle) * dist;
      const az = params.playerZ + Math.sin(angle) * dist;
      const ay = 1.2 + Math.random() * 7.5;
      const ambientColor =
        params.lighting === 'night'
          ? Math.random() > 0.45
            ? 0xfde047
            : 0x38bdf8
          : params.lighting === 'sunset'
            ? 0xffbd75
            : 0xfff5d6;

      this.spawn(
        'ambient',
        ax,
        ay,
        az,
        (Math.random() - 0.5) * 0.7,
        0.15 + (Math.random() - 0.5) * 0.35,
        (Math.random() - 0.5) * 0.7,
        2.6 + Math.random() * 1.6,
        params.lighting === 'night' ? 0.24 : 0.18,
        ambientColor
      );
    }

    // 3. Intégration & mise à jour de l'InstancedMesh
    for (let i = 0; i < PARTICLE_POOL_SIZE; i += 1) {
      const p = this.particles[i];
      if (!p) {
        continue;
      }
      if (!p.active) {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0.0001);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0.0001);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;

      const t = p.age / p.life;
      let s = p.baseScale;
      if (p.kind === 'drift' || p.kind === 'dust') {
        s = p.baseScale * (0.55 + t * 1.6) * (1 - t);
      } else if (p.kind === 'nitro') {
        s = p.baseScale * (1 - t);
      } else {
        // ambient mote : apparition & disparition sinusoïdale douce
        s = p.baseScale * Math.sin(t * Math.PI);
      }

      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.scale.setScalar(Math.max(0.001, s));
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

const POST_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const POST_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float uBlurStrength;
  uniform int uBlurTaps;
  uniform int uPresetMode; // 0 = sun, 1 = sunset, 2 = night
  uniform float uAcesScale;
  uniform float uVignette;

  varying vec2 vUv;

  vec3 acesFilm(vec3 x) {
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  vec3 linearToSrgb(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  }

  void main() {
    vec2 center = vec2(0.5, 0.48);
    vec2 toCenter = vUv - center;
    float dist = length(toCenter);

    // Centre de la route parfaitement net ; flou radial uniquement en périphérie à haute vitesse / nitro
    float edgeMask = smoothstep(0.16, 0.78, dist);
    float blurAmt = uBlurStrength * edgeMask;

    vec3 col = texture2D(tDiffuse, vUv).rgb;
    if (blurAmt > 0.0005 && uBlurTaps > 1) {
      vec3 acc = col;
      float weightSum = 1.0;
      vec2 stepDir = toCenter * blurAmt;
      for (int i = 1; i < 10; i++) {
        if (i >= uBlurTaps) break;
        float fi = float(i) / float(uBlurTaps);
        float w = 1.0 - fi * 0.65;
        vec2 sampleUv = clamp(vUv - stepDir * fi, vec2(0.001), vec2(0.999));
        acc += texture2D(tDiffuse, sampleUv).rgb * w;
        weightSum += w;
      }
      col = acc / weightSum;
    }

    // Étalonnage chromatique cinéma par ambiance (sun / sunset / night)
    if (uPresetMode == 0) {
      // Sun : colorimétrie naturelle équilibrée pour photos satellite & Nano Banana
      col *= vec3(1.02, 1.01, 0.985);
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(lum), col, 1.03);
    } else if (uPresetMode == 1) {
      // Sunset : or/corail sur hautes lumières + nuance violette dans les ombres
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 shadowTint = vec3(0.96, 0.88, 1.08);
      vec3 highlightTint = vec3(1.14, 0.98, 0.84);
      col *= mix(shadowTint, highlightTint, smoothstep(0.08, 0.75, lum));
      col = mix(vec3(lum), col, 1.18);
    } else {
      // Night : ombres bleu profond atlantique + néons lumineux vibrants
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 deepNight = vec3(0.90, 0.96, 1.14);
      vec3 neonBoost = vec3(1.12, 1.07, 1.04);
      col *= mix(deepNight, neonBoost, smoothstep(0.18, 0.85, lum));
      col = mix(vec3(lum), col, 1.16);
    }

    // ACES Filmic Tone Mapping + vignette cinématique subtile
    col = acesFilm(col * uAcesScale);
    float vig = 1.0 - smoothstep(0.52, 1.12, dist) * uVignette;
    col *= vig;

    gl_FragColor = vec4(linearToSrgb(col), 1.0);
  }
`;

/**
 * Pipeline Post-Processing Single-Pass ultra-léger (1 WebGLRenderTarget + 1 Quad GLSL) :
 * - Bypass complet en preset 'eco' (0 surcoût GPU)
 * - Flou de mouvement radial (6 taps en 'auto', 10 taps en 'high') piloté par vitesse & nitro
 * - Étalonnage chromatique par ambiance + ACES Filmic Tone Mapping + vignette subtile
 */
export class PostFxPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private renderTarget: THREE.WebGLRenderTarget;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadGeo: THREE.PlaneGeometry;
  private readonly quadMat: THREE.ShaderMaterial;

  private readonly uniforms = {
    tDiffuse: { value: null as THREE.Texture | null },
    uBlurStrength: { value: 0 },
    uBlurTaps: { value: 6 },
    uPresetMode: { value: 0 },
    uAcesScale: { value: 1.02 },
    uVignette: { value: 0.14 },
  };

  private lastSceneDrawCalls = 0;

  public getLastSceneDrawCalls(): number {
    return this.lastSceneDrawCalls;
  }

  constructor(
    renderer: THREE.WebGLRenderer,
    width: number,
    height: number,
    dpr: number,
    isIos = false
  ) {
    this.renderer = renderer;
    const rtW = Math.max(2, Math.floor(width * dpr));
    const rtH = Math.max(2, Math.floor(height * dpr));

    this.renderTarget = new THREE.WebGLRenderTarget(rtW, rtH, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: !isIos && renderer.capabilities.isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.uniforms.tDiffuse.value = this.renderTarget.texture;

    this.quadGeo = new THREE.PlaneGeometry(2, 2);
    this.quadMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: POST_VERTEX_SHADER,
      fragmentShader: POST_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(this.quadGeo, this.quadMat);
    quad.frustumCulled = false;
    this.quadScene.add(quad);
  }

  public resize(width: number, height: number, dpr: number): void {
    const rtW = Math.max(2, Math.floor(width * dpr));
    const rtH = Math.max(2, Math.floor(height * dpr));
    this.renderTarget.setSize(rtW, rtH);
  }

  public render(
    scene: THREE.Scene,
    camera: THREE.Camera,
    options: {
      quality: QualityPreset;
      effectiveQuality: Exclude<QualityPreset, 'auto'>;
      lighting: LightingPreset;
      speedKmh: number;
      isBoosting: boolean;
      isInterior: boolean;
    }
  ): void {
    // Bypass total en preset 'eco' (0 surcoût mémoire/fillrate sur GPU modeste)
    if (options.quality === 'eco' || options.effectiveQuality === 'eco') {
      this.renderer.setRenderTarget(null);
      this.renderer.render(scene, camera);
      this.lastSceneDrawCalls = this.renderer.info.render.calls;
      return;
    }

    // Calcul du flou de mouvement radial (> 60 km/h, intensifié au Nitro, désactivé en intérieur)
    let blur = 0;
    if (!options.isInterior) {
      const over60 = Math.max(0, (options.speedKmh - 60) / 85);
      blur = Math.min(0.036, over60 * 0.022);
      if (options.isBoosting) {
        blur = Math.min(0.058, blur + 0.026);
      }
    }

    this.uniforms.uBlurStrength.value = blur;
    this.uniforms.uBlurTaps.value = options.quality === 'high' ? 10 : 6;
    this.uniforms.uPresetMode.value =
      options.lighting === 'sun' ? 0 : options.lighting === 'sunset' ? 1 : 2;
    this.uniforms.uAcesScale.value = options.lighting === 'sun' ? 1.02 : 1.06;
    const baseVignette = options.lighting === 'sun' ? 0.14 : 0.22;
    this.uniforms.uVignette.value = options.isInterior
      ? 0.14
      : options.isBoosting
        ? Math.min(0.28, baseVignette + 0.12)
        : baseVignette;

    // 1. Passe scène linéaire vers RenderTarget (sans double tone-mapping)
    const prevToneMapping = this.renderer.toneMapping;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setRenderTarget(this.renderTarget);
    this.renderer.render(scene, camera);
    this.lastSceneDrawCalls = this.renderer.info.render.calls + 1;

    // 2. Passe finale écran unique (Motion Blur + Color Grading + ACES + sRGB)
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quadScene, this.quadCamera);
    this.renderer.toneMapping = prevToneMapping;
  }

  public dispose(): void {
    this.renderTarget.dispose();
    this.quadGeo.dispose();
    this.quadMat.dispose();
  }
}
