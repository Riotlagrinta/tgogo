import * as THREE from 'three';

function hash2D(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  n = (n ^ (n >>> 16)) >>> 0;
  return n / 4294967295;
}

function quintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function wrapInt(v: number, period: number): number {
  const m = v % period;
  return m < 0 ? m + period : m;
}

function sampleTileableValueNoise(
  u: number,
  v: number,
  period: number,
  seed: number
): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = quintic(x - x0);
  const fy = quintic(y - y0);

  const ix0 = wrapInt(x0, period);
  const iy0 = wrapInt(y0, period);
  const ix1 = wrapInt(x0 + 1, period);
  const iy1 = wrapInt(y0 + 1, period);

  const v00 = hash2D(ix0, iy0, seed);
  const v10 = hash2D(ix1, iy0, seed);
  const v01 = hash2D(ix0, iy1, seed);
  const v11 = hash2D(ix1, iy1, seed);

  const nx0 = v00 + (v10 - v00) * fx;
  const nx1 = v01 + (v11 - v01) * fx;
  return nx0 + (nx1 - nx0) * fy;
}

/**
 * Génère une carte de hauteur 2D tuilable (sans couture) en fBm multi-octaves [0..1].
 * Déterministe et rapide pour génération procédurale offline.
 */
export function generateTileableFbm(
  size: number,
  freq: number,
  octaves: number,
  seed: number
): Float32Array {
  const out = new Float32Array(size * size);
  const basePeriod = Math.max(1, Math.round(freq));
  const safeOctaves = Math.max(1, Math.min(8, Math.floor(octaves)));

  let ampSum = 0;
  for (let o = 0; o < safeOctaves; o += 1) {
    ampSum += Math.pow(0.5, o);
  }
  const invAmpSum = ampSum > 0 ? 1 / ampSum : 1;

  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      let val = 0;
      let amp = 1;
      let period = basePeriod;
      for (let o = 0; o < safeOctaves; o += 1) {
        val += sampleTileableValueNoise(u, v, period, seed + o * 97) * amp;
        period *= 2;
        amp *= 0.5;
      }
      out[y * size + x] = val * invAmpSum;
    }
  }
  return out;
}

function createOffscreenCanvas(size: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexte 2D indisponible pour NoiseGenerator');
  }
  return { canvas, ctx };
}

function configureDataTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Calcule une vraie normalMap PBR (espace tangent bleu/violet) via filtre de Sobel 3×3 tuilable.
 */
export function buildNormalTextureFromHeight(
  height: Float32Array,
  size: number,
  strength: number
): THREE.CanvasTexture {
  const { canvas, ctx } = createOffscreenCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const sampleH = (x: number, y: number): number => {
    const wx = wrapInt(x, size);
    const wy = wrapInt(y, size);
    return height[wy * size + wx] ?? 0.5;
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const tl = sampleH(x - 1, y - 1);
      const t = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l = sampleH(x - 1, y);
      const r = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const b = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      // Gradients Sobel
      const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureDataTexture(canvas);
}

/**
 * Construit une vraie roughnessMap PBR à partir d'une heightmap normalisée [0..1].
 */
export function buildRoughnessTextureFromHeight(
  height: Float32Array,
  size: number,
  minR: number,
  maxR: number,
  invert = false
): THREE.CanvasTexture {
  const { canvas, ctx } = createOffscreenCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const lo = Math.max(0, Math.min(1, minR));
  const hi = Math.max(0, Math.min(1, maxR));

  for (let i = 0; i < size * size; i += 1) {
    const raw = height[i] ?? 0.5;
    const h = invert ? 1 - raw : raw;
    const rough = lo + (hi - lo) * h;
    const byte = Math.max(0, Math.min(255, Math.round(rough * 255)));
    const idx = i * 4;
    data[idx] = byte;
    data[idx + 1] = byte;
    data[idx + 2] = byte;
    data[idx + 3] = 255;
  }

  ctx.putImageData(img, 0, 0);
  return configureDataTexture(canvas);
}

/**
 * Construit une carte d'occlusion ambiante (aoMap) assombrissant les creux et micro-cavités.
 */
export function buildAoTextureFromHeight(
  height: Float32Array,
  size: number,
  strength: number
): THREE.CanvasTexture {
  const { canvas, ctx } = createOffscreenCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const sampleH = (x: number, y: number): number => {
    const wx = wrapInt(x, size);
    const wy = wrapInt(y, size);
    return height[wy * size + wx] ?? 0.5;
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const c = sampleH(x, y);
      const avgNeighbors =
        (sampleH(x - 2, y) +
          sampleH(x + 2, y) +
          sampleH(x, y - 2) +
          sampleH(x, y + 2) +
          sampleH(x - 1, y - 1) +
          sampleH(x + 1, y - 1) +
          sampleH(x - 1, y + 1) +
          sampleH(x + 1, y + 1)) *
        0.125;

      // Plus le pixel est en creux par rapport au voisinage, plus l'AO l'assombrit
      const cavity = Math.max(0, avgNeighbors - c);
      const ao = Math.max(0.25, Math.min(1, 1 - cavity * strength * 4.5));
      const byte = Math.round(ao * 255);
      const idx = (y * size + x) * 4;
      data[idx] = byte;
      data[idx + 1] = byte;
      data[idx + 2] = byte;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureDataTexture(canvas);
}
