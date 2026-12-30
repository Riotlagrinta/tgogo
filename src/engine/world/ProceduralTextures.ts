import * as THREE from 'three';
import {
  buildAoTextureFromHeight,
  buildNormalTextureFromHeight,
  buildRoughnessTextureFromHeight,
  generateTileableFbm,
} from '../graphics/NoiseGenerator';

function createCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Impossible d’initialiser le contexte 2D Canvas pour les textures procédurales');
  }
  return { canvas, ctx };
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  options: {
    repeat?: boolean;
    srgb?: boolean;
    anisotropy?: number;
  } = {}
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = options.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  if (options.repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  } else {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  tex.anisotropy = options.anisotropy ?? 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Générateur et cache centralisé de sets de textures PBR procédurales (CanvasTexture) 100 % offline.
 * Fournit diffuse + normalMap + roughnessMap + aoMap + emissiveMap sans aucun asset réseau externe.
 */
export class ProceduralTextures {
  // Façades OSM PBR
  public readonly facadeDiffuse: THREE.CanvasTexture;
  public readonly facadeNormal: THREE.CanvasTexture;
  public readonly facadeRoughness: THREE.CanvasTexture;
  public readonly facadeAo: THREE.CanvasTexture;
  public readonly facadeEmissive: THREE.CanvasTexture;

  // Hôtel 2 Février
  public readonly hotel2FevrierDiffuse: THREE.CanvasTexture;
  public readonly hotel2FevrierEmissive: THREE.CanvasTexture;

  // Asphalte Lomé PBR
  public readonly asphaltPrimary: THREE.CanvasTexture;
  public readonly asphaltSecondary: THREE.CanvasTexture;
  public readonly asphaltNormal: THREE.CanvasTexture;
  public readonly asphaltRoughness: THREE.CanvasTexture;

  // Sol urbain organique latérite + végétation PBR (sans répétition damier)
  public readonly urbanGroundMap: THREE.CanvasTexture;
  public readonly urbanGroundNormal: THREE.CanvasTexture;
  public readonly urbanGroundRoughness: THREE.CanvasTexture;

  // Plage sable doré PBR
  public readonly sandTexture: THREE.CanvasTexture;
  public readonly sandNormal: THREE.CanvasTexture;
  public readonly sandRoughness: THREE.CanvasTexture;

  // Feuillage tropical découpé alpha
  public readonly foliageColorMap: THREE.CanvasTexture;
  public readonly foliageAlphaMap: THREE.CanvasTexture;

  // Intérieurs PBR (Marbre Hôtel 2 Février, Bois Maquis, Béton Garage 228)
  public readonly marbleFloor: THREE.CanvasTexture;
  public readonly marbleNormal: THREE.CanvasTexture;
  public readonly marbleRoughness: THREE.CanvasTexture;
  public readonly woodDeck: THREE.CanvasTexture;
  public readonly concreteWorkshop: THREE.CanvasTexture;
  public readonly concreteNormal: THREE.CanvasTexture;
  public readonly concreteRoughness: THREE.CanvasTexture;

  // Motifs & effets spéciaux
  public readonly pagneWax: THREE.CanvasTexture;
  public readonly togoFlag: THREE.CanvasTexture;
  public readonly glowHalo: THREE.CanvasTexture;
  public readonly contactShadowTex: THREE.CanvasTexture;

  private readonly signCache = new Map<string, THREE.CanvasTexture>();
  private readonly ownedTextures: THREE.Texture[] = [];

  constructor() {
    const facade = this.buildFacadePbrSet();
    this.facadeDiffuse = facade.diffuse;
    this.facadeNormal = facade.normal;
    this.facadeRoughness = facade.roughness;
    this.facadeAo = facade.ao;
    this.facadeEmissive = facade.emissive;

    const hotel = this.buildHotel2FevrierPair();
    this.hotel2FevrierDiffuse = hotel.diffuse;
    this.hotel2FevrierEmissive = hotel.emissive;

    const asphalt = this.buildAsphaltPbrSet();
    this.asphaltPrimary = asphalt.primary;
    this.asphaltSecondary = asphalt.secondary;
    this.asphaltNormal = asphalt.normal;
    this.asphaltRoughness = asphalt.roughness;

    const urban = this.buildUrbanGroundPbrSet();
    this.urbanGroundMap = urban.diffuse;
    this.urbanGroundNormal = urban.normal;
    this.urbanGroundRoughness = urban.roughness;

    const sand = this.buildSandPbrSet();
    this.sandTexture = sand.diffuse;
    this.sandNormal = sand.normal;
    this.sandRoughness = sand.roughness;

    const foliage = this.buildTropicalFoliagePair();
    this.foliageColorMap = foliage.color;
    this.foliageAlphaMap = foliage.alpha;

    const marble = this.buildMarblePbrSet();
    this.marbleFloor = marble.diffuse;
    this.marbleNormal = marble.normal;
    this.marbleRoughness = marble.roughness;

    const concrete = this.buildConcreteWorkshopPbrSet();
    this.concreteWorkshop = concrete.diffuse;
    this.concreteNormal = concrete.normal;
    this.concreteRoughness = concrete.roughness;

    this.woodDeck = this.buildWoodDeckTexture();
    this.pagneWax = this.buildPagneWaxTexture();
    this.togoFlag = this.buildTogoFlagTexture();
    this.glowHalo = this.buildGlowHaloTexture();
    this.contactShadowTex = this.buildContactShadowTexture();

    this.ownedTextures.push(
      this.facadeDiffuse,
      this.facadeNormal,
      this.facadeRoughness,
      this.facadeAo,
      this.facadeEmissive,
      this.hotel2FevrierDiffuse,
      this.hotel2FevrierEmissive,
      this.asphaltPrimary,
      this.asphaltSecondary,
      this.asphaltNormal,
      this.asphaltRoughness,
      this.urbanGroundMap,
      this.urbanGroundNormal,
      this.urbanGroundRoughness,
      this.sandTexture,
      this.sandNormal,
      this.sandRoughness,
      this.foliageColorMap,
      this.foliageAlphaMap,
      this.marbleFloor,
      this.marbleNormal,
      this.marbleRoughness,
      this.woodDeck,
      this.concreteWorkshop,
      this.concreteNormal,
      this.concreteRoughness,
      this.pagneWax,
      this.togoFlag,
      this.glowHalo,
      this.contactShadowTex
    );
  }

  /**
   * Génère et met en cache une texture d'enseigne / panneau lisible (Hôtel 2 Février, Garage 228, portails...).
   */
  public getSignTexture(
    title: string,
    subtitle: string,
    accentHex: string,
    bgHex = '#0F172A'
  ): THREE.CanvasTexture {
    const key = `${title}|${subtitle}|${accentHex}|${bgHex}`;
    const cached = this.signCache.get(key);
    if (cached) {
      return cached;
    }

    const { canvas, ctx } = createCanvas(512, 160);

    const grad = ctx.createLinearGradient(0, 0, 512, 160);
    grad.addColorStop(0, bgHex);
    grad.addColorStop(1, '#1E293B');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 160);

    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, 496, 144);

    ctx.fillStyle = accentHex;
    ctx.fillRect(20, 24, 12, 112);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '800 42px "Segoe UI", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(title.toUpperCase(), 48, subtitle ? 64 : 82, 440);

    if (subtitle) {
      ctx.fillStyle = accentHex;
      ctx.font = '700 24px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(subtitle, 48, 114, 440);
    }

    const tex = finalizeTexture(canvas, { repeat: false, srgb: true, anisotropy: 4 });
    this.signCache.set(key, tex);
    this.ownedTextures.push(tex);
    return tex;
  }

  private buildFacadePbrSet(): {
    diffuse: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
    ao: THREE.CanvasTexture;
    emissive: THREE.CanvasTexture;
  } {
    const size = 256;
    const diff = createCanvas(size, size);
    const emis = createCanvas(size, size);
    const rough = createCanvas(size, size);

    const stuccoFbm = generateTileableFbm(size, 8, 4, 101);
    const heightMap = new Float32Array(size * size);

    // Base crépi organique sans motif artificiel
    const diffImg = diff.ctx.createImageData(size, size);
    const roughImg = rough.ctx.createImageData(size, size);
    for (let i = 0; i < size * size; i += 1) {
      const n = stuccoFbm[i] ?? 0.5;
      heightMap[i] = 0.65 + (n - 0.5) * 0.22;
      const tone = Math.round(226 + (n - 0.5) * 28);
      const idx = i * 4;
      diffImg.data[idx] = Math.min(255, tone + 5);
      diffImg.data[idx + 1] = Math.min(255, tone);
      diffImg.data[idx + 2] = Math.max(0, tone - 11);
      diffImg.data[idx + 3] = 255;

      // Stucco mat (roughness ~0.82..0.94)
      const rByte = Math.round((0.8 + n * 0.14) * 255);
      roughImg.data[idx] = rByte;
      roughImg.data[idx + 1] = rByte;
      roughImg.data[idx + 2] = rByte;
      roughImg.data[idx + 3] = 255;
    }
    diff.ctx.putImageData(diffImg, 0, 0);
    rough.ctx.putImageData(roughImg, 0, 0);

    emis.ctx.fillStyle = '#000000';
    emis.ctx.fillRect(0, 0, size, size);

    const floors = 4;
    const cols = 4;
    const floorH = size / floors;
    const colW = size / cols;

    const setHeightRect = (x0: number, y0: number, w: number, h: number, val: number): void => {
      const sx = Math.max(0, Math.floor(x0));
      const sy = Math.max(0, Math.floor(y0));
      const ex = Math.min(size, Math.ceil(x0 + w));
      const ey = Math.min(size, Math.ceil(y0 + h));
      for (let y = sy; y < ey; y += 1) {
        for (let x = sx; x < ex; x += 1) {
          heightMap[y * size + x] = val;
        }
      }
    };

    for (let f = 0; f < floors; f += 1) {
      const yBase = f * floorH;
      // Corniche béton en saillie entre étages
      diff.ctx.fillStyle = 'rgba(72, 62, 52, 0.28)';
      diff.ctx.fillRect(0, yBase, size, 6);
      diff.ctx.fillStyle = 'rgba(255, 252, 245, 0.2)';
      diff.ctx.fillRect(0, yBase + 6, size, 3);
      setHeightRect(0, yBase, size, 7, 0.92);

      for (let c = 0; c < cols; c += 1) {
        const xBase = c * colW;
        const winX = xBase + 12;
        const winY = yBase + 16;
        const winW = colW - 24;
        const winH = floorH - 26;

        // Encadrement en relief + embrasure fenêtre creusée dans la heightmap
        diff.ctx.fillStyle = 'rgba(55, 50, 45, 0.42)';
        diff.ctx.fillRect(winX - 3, winY - 3, winW + 6, winH + 6);
        setHeightRect(winX - 3, winY - 3, winW + 6, winH + 6, 0.85);
        setHeightRect(winX, winY, winW, winH, 0.14);

        // Vitre bleutée/sombre avec reflet spéculaire (faible rugosité !)
        const glassGrad = diff.ctx.createLinearGradient(winX, winY, winX, winY + winH);
        glassGrad.addColorStop(0, '#2B4C6F');
        glassGrad.addColorStop(1, '#162538');
        diff.ctx.fillStyle = glassGrad;
        diff.ctx.fillRect(winX, winY, winW, winH);

        diff.ctx.fillStyle = 'rgba(186, 230, 253, 0.26)';
        diff.ctx.fillRect(winX + 3, winY + 3, winW * 0.35, winH * 0.35);

        // Vitre brillante dans la roughnessMap (0.14 = ~36/255)
        rough.ctx.fillStyle = 'rgb(36, 36, 36)';
        rough.ctx.fillRect(winX, winY, winW, winH);

        // Allumage nocturne sélectif
        const hash = (f * 17 + c * 31 + f * c * 7) % 11;
        if (hash < 6) {
          const warm = hash % 3 !== 0;
          emis.ctx.fillStyle = warm ? '#FDE68A' : '#BAE6FD';
          emis.ctx.fillRect(winX + 2, winY + 2, winW - 4, winH - 4);
          emis.ctx.fillStyle = warm ? '#F59E0B' : '#38BDF8';
          emis.ctx.fillRect(winX + 6, winY + winH * 0.45, winW - 12, winH * 0.4);
        }
      }
    }

    return {
      diffuse: finalizeTexture(diff.canvas, { repeat: true, srgb: true, anisotropy: 4 }),
      normal: buildNormalTextureFromHeight(heightMap, size, 2.2),
      roughness: finalizeTexture(rough.canvas, { repeat: true, srgb: false, anisotropy: 4 }),
      ao: buildAoTextureFromHeight(heightMap, size, 0.9),
      emissive: finalizeTexture(emis.canvas, { repeat: true, srgb: true, anisotropy: 4 }),
    };
  }

  private buildHotel2FevrierPair(): {
    diffuse: THREE.CanvasTexture;
    emissive: THREE.CanvasTexture;
  } {
    const size = 256;
    const diff = createCanvas(size, size);
    const emis = createCanvas(size, size);

    diff.ctx.fillStyle = '#F1F5F9';
    diff.ctx.fillRect(0, 0, size, size);

    emis.ctx.fillStyle = '#000000';
    emis.ctx.fillRect(0, 0, size, size);

    const rows = 8;
    const cols = 6;
    const rowH = size / rows;
    const colW = size / cols;

    for (let r = 0; r < rows; r += 1) {
      const y = r * rowH;
      diff.ctx.fillStyle = '#E2E8F0';
      diff.ctx.fillRect(0, y, size, 8);
      diff.ctx.fillStyle = '#CBD5E1';
      diff.ctx.fillRect(0, y + 8, size, 2);

      for (let c = 0; c < cols; c += 1) {
        const x = c * colW;
        const padX = 5;
        const w = colW - padX * 2;
        const h = rowH - 13;
        const wy = y + 11;

        const g = diff.ctx.createLinearGradient(x, wy, x + w, wy + h);
        g.addColorStop(0, '#0284C7');
        g.addColorStop(0.5, '#0369A1');
        g.addColorStop(1, '#0F172A');
        diff.ctx.fillStyle = g;
        diff.ctx.fillRect(x + padX, wy, w, h);

        diff.ctx.fillStyle = 'rgba(224, 242, 254, 0.35)';
        diff.ctx.fillRect(x + padX + 2, wy + 2, w - 4, 4);

        const pattern = (r * 13 + c * 29 + r * c * 5) % 10;
        if (pattern < 7) {
          emis.ctx.fillStyle = pattern % 4 === 0 ? '#FEF08A' : '#FBBF24';
          emis.ctx.fillRect(x + padX + 2, wy + 2, w - 4, h - 4);
        }
      }
    }

    return {
      diffuse: finalizeTexture(diff.canvas, { repeat: true, srgb: true, anisotropy: 4 }),
      emissive: finalizeTexture(emis.canvas, { repeat: true, srgb: true, anisotropy: 4 }),
    };
  }

  private buildAsphaltPbrSet(): {
    primary: THREE.CanvasTexture;
    secondary: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
  } {
    const size = 256;
    const coarse = generateTileableFbm(size, 6, 4, 211);
    const fine = generateTileableFbm(size, 28, 3, 223);
    const heightMap = new Float32Array(size * size);
    const roughHeight = new Float32Array(size * size);

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const i = y * size + x;
        const c = coarse[i] ?? 0.5;
        const f = fine[i] ?? 0.5;
        // Traces de roulement plus lisses au centre des deux voies (x ≈ 68 et x ≈ 188)
        const dLaneL = Math.abs(x - 68) / 28;
        const dLaneR = Math.abs(x - 188) / 28;
        const tireWear =
          Math.exp(-dLaneL * dLaneL) * 0.42 + Math.exp(-dLaneR * dLaneR) * 0.42;

        heightMap[i] = c * 0.45 + f * 0.55;
        // Les bandes de pneus reflètent légèrement la lumière rasante au sunset/nuit !
        roughHeight[i] = Math.max(0.05, Math.min(1, 0.72 + (f - 0.5) * 0.25 - tireWear * 0.45));
      }
    }

    const paintAsphalt = (isPrimary: boolean): THREE.CanvasTexture => {
      const { canvas, ctx } = createCanvas(size, size);
      const img = ctx.createImageData(size, size);
      const baseLum = isPrimary ? 38 : 49;

      for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) {
          const i = y * size + x;
          const h = heightMap[i] ?? 0.5;
          const dLaneL = Math.abs(x - 68) / 28;
          const dLaneR = Math.abs(x - 188) / 28;
          const wear = Math.exp(-dLaneL * dLaneL) + Math.exp(-dLaneR * dLaneR);
          const lum = Math.max(18, Math.min(92, Math.round(baseLum + (h - 0.5) * 24 - wear * 5)));
          const idx = i * 4;
          img.data[idx] = lum;
          img.data[idx + 1] = lum + 2;
          img.data[idx + 2] = lum + 6;
          img.data[idx + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);

      // Bordures trottoir latérales
      ctx.fillStyle = '#5B6472';
      ctx.fillRect(0, 0, 12, size);
      ctx.fillRect(size - 12, 0, 12, size);

      // Lignes de rive blanches légèrement patinées
      ctx.fillStyle = 'rgba(241, 245, 249, 0.76)';
      ctx.fillRect(16, 0, 4, size);
      ctx.fillRect(size - 20, 0, 4, size);

      // Marquage axial Lomé
      if (isPrimary) {
        ctx.fillStyle = '#FACC15';
        for (let y = 12; y < size; y += 64) {
          ctx.fillRect(122, y, 5, 38);
          ctx.fillRect(130, y, 5, 38);
        }
      } else {
        ctx.fillStyle = 'rgba(248, 250, 252, 0.8)';
        for (let y = 16; y < size; y += 64) {
          ctx.fillRect(125, y, 6, 32);
        }
      }

      return finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 8 });
    };

    return {
      primary: paintAsphalt(true),
      secondary: paintAsphalt(false),
      normal: buildNormalTextureFromHeight(heightMap, size, 1.9),
      roughness: buildRoughnessTextureFromHeight(roughHeight, size, 0.42, 0.92),
    };
  }

  /**
   * Sol urbain organique sans quadrillage artificiel :
   * mélange naturel latérite chaude de Lomé, poussière ocre et touches d'herbe tropicale.
   */
  private buildUrbanGroundPbrSet(): {
    diffuse: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
  } {
    const size = 256;
    const macro = generateTileableFbm(size, 4, 4, 307);
    const micro = generateTileableFbm(size, 18, 3, 317);
    const grassMask = generateTileableFbm(size, 5, 3, 331);
    const heightMap = new Float32Array(size * size);

    const { canvas, ctx } = createCanvas(size, size);
    const img = ctx.createImageData(size, size);

    for (let i = 0; i < size * size; i += 1) {
      const m = macro[i] ?? 0.5;
      const g = micro[i] ?? 0.5;
      const gm = grassMask[i] ?? 0.5;

      heightMap[i] = m * 0.6 + g * 0.4;

      // Terre latérite chaude / sable compacté (#C9A87E -> #B78458)
      let r = 196 + (m - 0.5) * 34 + (g - 0.5) * 16;
      let gr = 166 + (m - 0.5) * 28 + (g - 0.5) * 14;
      let b = 126 + (m - 0.5) * 22 + (g - 0.5) * 12;

      // Touches d'herbe tropicale naturelle sur les zones de végétation
      const veg = Math.max(0, Math.min(1, (gm - 0.56) * 3.4));
      if (veg > 0) {
        const grassR = 96 + (g - 0.5) * 24;
        const grassG = 132 + (g - 0.5) * 28;
        const grassB = 72 + (g - 0.5) * 16;
        r = r + (grassR - r) * veg * 0.62;
        gr = gr + (grassG - gr) * veg * 0.62;
        b = b + (grassB - b) * veg * 0.62;
      }

      const idx = i * 4;
      img.data[idx] = Math.max(0, Math.min(255, Math.round(r)));
      img.data[idx + 1] = Math.max(0, Math.min(255, Math.round(gr)));
      img.data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      img.data[idx + 3] = 255;
    }

    ctx.putImageData(img, 0, 0);

    return {
      diffuse: finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 4 }),
      normal: buildNormalTextureFromHeight(heightMap, size, 1.6),
      roughness: buildRoughnessTextureFromHeight(heightMap, size, 0.82, 0.98),
    };
  }

  private buildSandPbrSet(): {
    diffuse: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
  } {
    const size = 256;
    const fbm = generateTileableFbm(size, 7, 4, 401);
    const heightMap = new Float32Array(size * size);
    const { canvas, ctx } = createCanvas(size, size);
    const img = ctx.createImageData(size, size);

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const i = y * size + x;
        const n = fbm[i] ?? 0.5;
        // Ondulations naturelles du vent marin
        const ripple = Math.sin((y / size) * Math.PI * 16 + n * 4.2) * 0.5 + 0.5;
        const h = ripple * 0.45 + n * 0.55;
        heightMap[i] = h;

        const idx = i * 4;
        img.data[idx] = Math.min(255, Math.round(220 + (h - 0.5) * 32));
        img.data[idx + 1] = Math.min(255, Math.round(190 + (h - 0.5) * 28));
        img.data[idx + 2] = Math.min(255, Math.round(134 + (h - 0.5) * 24));
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      diffuse: finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 4 }),
      normal: buildNormalTextureFromHeight(heightMap, size, 1.5),
      roughness: buildRoughnessTextureFromHeight(heightMap, size, 0.78, 0.96),
    };
  }

  /**
   * Grappe de feuillage tropical organique avec canal alpha net (`alphaTest: 0.45`)
   * pour couronnes feuillues réalistes d'arbres & cocotiers.
   */
  private buildTropicalFoliagePair(): {
    color: THREE.CanvasTexture;
    alpha: THREE.CanvasTexture;
  } {
    const size = 256;
    const col = createCanvas(size, size);
    const alp = createCanvas(size, size);

    col.ctx.fillStyle = '#1E5B2D';
    col.ctx.fillRect(0, 0, size, size);
    alp.ctx.fillStyle = '#000000';
    alp.ctx.fillRect(0, 0, size, size);

    const cx = size * 0.5;
    const cy = size * 0.5;
    const leafGreens = ['#1F6E35', '#288540', '#319B4B', '#1B5D2D', '#43A854'];

    // Dessine 36 feuilles tropicales rayonnantes en grappe dense
    for (let i = 0; i < 36; i += 1) {
      const angle = (i / 36) * Math.PI * 2 + (i % 3) * 0.14;
      const dist = 16 + ((i * 29) % 62);
      const lx = cx + Math.cos(angle) * dist;
      const ly = cy + Math.sin(angle) * dist;
      const rx = 28 + (i % 4) * 7;
      const ry = 13 + (i % 3) * 4;

      col.ctx.save();
      col.ctx.translate(lx, ly);
      col.ctx.rotate(angle);
      col.ctx.fillStyle = leafGreens[i % leafGreens.length] ?? '#288540';
      col.ctx.beginPath();
      col.ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      col.ctx.fill();
      // Nervure centrale claire pour effet translucide soleil
      col.ctx.strokeStyle = 'rgba(187, 247, 208, 0.35)';
      col.ctx.lineWidth = 2;
      col.ctx.beginPath();
      col.ctx.moveTo(-rx * 0.75, 0);
      col.ctx.lineTo(rx * 0.75, 0);
      col.ctx.stroke();
      col.ctx.restore();

      alp.ctx.save();
      alp.ctx.translate(lx, ly);
      alp.ctx.rotate(angle);
      alp.ctx.fillStyle = '#FFFFFF';
      alp.ctx.beginPath();
      alp.ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      alp.ctx.fill();
      alp.ctx.restore();
    }

    // Cœur central plein pour éviter les trous au centre de la couronne
    col.ctx.fillStyle = '#1B5E2E';
    col.ctx.beginPath();
    col.ctx.arc(cx, cy, 46, 0, Math.PI * 2);
    col.ctx.fill();

    alp.ctx.fillStyle = '#FFFFFF';
    alp.ctx.beginPath();
    alp.ctx.arc(cx, cy, 46, 0, Math.PI * 2);
    alp.ctx.fill();

    return {
      color: finalizeTexture(col.canvas, { repeat: false, srgb: true, anisotropy: 4 }),
      alpha: finalizeTexture(alp.canvas, { repeat: false, srgb: false, anisotropy: 4 }),
    };
  }

  private buildMarblePbrSet(): {
    diffuse: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
  } {
    const size = 256;
    const fbm = generateTileableFbm(size, 5, 4, 503);
    const heightMap = new Float32Array(size * size);
    const { canvas, ctx } = createCanvas(size, size);
    const img = ctx.createImageData(size, size);

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const i = y * size + x;
        const n = fbm[i] ?? 0.5;
        // Veines marbre organiques par domaine sinus déformé
        const vein = Math.abs(Math.sin((x * 0.035 + y * 0.025) + n * 7.5));
        const veinDark = Math.pow(1 - vein, 5.0);
        // Joints fins de dalles 128×128
        const isJoint = x % 128 < 2 || y % 128 < 2;
        heightMap[i] = isJoint ? 0.25 : 0.72 - veinDark * 0.14;

        const r = isJoint ? 176 : Math.round(244 - veinDark * 48);
        const g = isJoint ? 144 : Math.round(237 - veinDark * 46);
        const b = isJoint ? 90 : Math.round(224 - veinDark * 42);
        const idx = i * 4;
        img.data[idx] = r;
        img.data[idx + 1] = g;
        img.data[idx + 2] = b;
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      diffuse: finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 4 }),
      normal: buildNormalTextureFromHeight(heightMap, size, 1.3),
      roughness: buildRoughnessTextureFromHeight(heightMap, size, 0.12, 0.42, true),
    };
  }

  private buildConcreteWorkshopPbrSet(): {
    diffuse: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
  } {
    const size = 256;
    const fbm = generateTileableFbm(size, 8, 4, 601);
    const heightMap = new Float32Array(size * size);
    const { canvas, ctx } = createCanvas(size, size);
    const img = ctx.createImageData(size, size);

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const i = y * size + x;
        const n = fbm[i] ?? 0.5;
        const isJoint = x % 64 < 2 || y % 64 < 2;
        heightMap[i] = isJoint ? 0.3 : 0.68 + (n - 0.5) * 0.18;

        const base = isJoint ? 66 : Math.round(44 + (n - 0.5) * 18);
        const idx = i * 4;
        img.data[idx] = base;
        img.data[idx + 1] = base + 5;
        img.data[idx + 2] = base + 12;
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      diffuse: finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 4 }),
      normal: buildNormalTextureFromHeight(heightMap, size, 1.4),
      roughness: buildRoughnessTextureFromHeight(heightMap, size, 0.2, 0.52, true),
    };
  }

  private buildPagneWaxTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = createCanvas(256, 256);
    ctx.fillStyle = '#1E3A8A';
    ctx.fillRect(0, 0, 256, 256);

    const step = 64;
    for (let y = 0; y < 256; y += step) {
      for (let x = 0; x < 256; x += step) {
        const cx = x + step / 2;
        const cy = y + step / 2;

        ctx.fillStyle = '#EA580C';
        ctx.beginPath();
        ctx.moveTo(cx, y + 4);
        ctx.lineTo(x + step - 4, cy);
        ctx.lineTo(cx, y + step - 4);
        ctx.lineTo(x + 4, cy);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = '#FACC15';
        ctx.lineWidth = 3;
        ctx.stroke();

        ctx.fillStyle = '#15803D';
        ctx.beginPath();
        ctx.arc(cx, cy, 14, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#FEF08A';
        ctx.beginPath();
        ctx.arc(cx, cy, 5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#DC2626';
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    return finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 4 });
  }

  private buildTogoFlagTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = createCanvas(320, 200);
    const stripeH = 200 / 5;

    for (let i = 0; i < 5; i += 1) {
      ctx.fillStyle = i % 2 === 0 ? '#006A4E' : '#FFCE00';
      ctx.fillRect(0, i * stripeH, 320, stripeH + 1);
    }

    const cantonSize = stripeH * 3;
    ctx.fillStyle = '#D21034';
    ctx.fillRect(0, 0, cantonSize, cantonSize);

    const cx = cantonSize / 2;
    const cy = cantonSize / 2;
    const outerR = cantonSize * 0.34;
    const innerR = outerR * 0.382;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const r = i % 2 === 0 ? outerR : innerR;
      const angle = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = cx + Math.cos(angle) * r;
      const py = cy + Math.sin(angle) * r;
      if (i === 0) {
        ctx.moveTo(px, py);
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.closePath();
    ctx.fill();

    return finalizeTexture(canvas, { repeat: false, srgb: true, anisotropy: 4 });
  }

  private buildGlowHaloTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = createCanvas(128, 128);
    const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255, 245, 200, 1)');
    grad.addColorStop(0.28, 'rgba(253, 210, 110, 0.72)');
    grad.addColorStop(0.65, 'rgba(245, 158, 11, 0.18)');
    grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    return finalizeTexture(canvas, { repeat: false, srgb: true, anisotropy: 1 });
  }

  /**
   * Ombre de contact AO douce (dégradé radial noir) ancrant chaque véhicule/piéton sur l'asphalte.
   */
  private buildContactShadowTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = createCanvas(128, 128);
    const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
    grad.addColorStop(0, 'rgba(4, 8, 18, 0.72)');
    grad.addColorStop(0.55, 'rgba(6, 10, 20, 0.38)');
    grad.addColorStop(0.85, 'rgba(6, 10, 20, 0.1)');
    grad.addColorStop(1, 'rgba(6, 10, 20, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    return finalizeTexture(canvas, { repeat: false, srgb: true, anisotropy: 1 });
  }

  private buildWoodDeckTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = createCanvas(256, 256);
    ctx.fillStyle = '#9A6338';
    ctx.fillRect(0, 0, 256, 256);

    const plankH = 32;
    for (let row = 0; row < 8; row += 1) {
      const y = row * plankH;
      ctx.fillStyle = row % 2 === 0 ? '#A46B3E' : '#8C5730';
      ctx.fillRect(0, y, 256, plankH - 2);
      ctx.fillStyle = '#4B2B15';
      ctx.fillRect(0, y + plankH - 2, 256, 2);

      const seamX = (row * 96 + 40) % 256;
      ctx.fillRect(seamX, y, 2, plankH);
    }
    return finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 4 });
  }

  public dispose(): void {
    for (const tex of this.ownedTextures) {
      tex.dispose();
    }
    this.ownedTextures.length = 0;
    this.signCache.clear();
  }
}
