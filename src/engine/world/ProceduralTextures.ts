import * as THREE from 'three';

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
 * Générateur et cache centralisé de textures procédurales (CanvasTexture) 100 % offline.
 * Aucun asset réseau externe requis.
 */
export class ProceduralTextures {
  public readonly facadeDiffuse: THREE.CanvasTexture;
  public readonly facadeEmissive: THREE.CanvasTexture;
  public readonly hotel2FevrierDiffuse: THREE.CanvasTexture;
  public readonly hotel2FevrierEmissive: THREE.CanvasTexture;
  public readonly asphaltPrimary: THREE.CanvasTexture;
  public readonly asphaltSecondary: THREE.CanvasTexture;
  public readonly pagneWax: THREE.CanvasTexture;
  public readonly togoFlag: THREE.CanvasTexture;
  public readonly glowHalo: THREE.CanvasTexture;
  public readonly sandTexture: THREE.CanvasTexture;
  public readonly marbleFloor: THREE.CanvasTexture;
  public readonly woodDeck: THREE.CanvasTexture;
  public readonly concreteWorkshop: THREE.CanvasTexture;

  private readonly signCache = new Map<string, THREE.CanvasTexture>();
  private readonly ownedTextures: THREE.Texture[] = [];

  constructor() {
    const facade = this.buildFacadePair();
    this.facadeDiffuse = facade.diffuse;
    this.facadeEmissive = facade.emissive;

    const hotel = this.buildHotel2FevrierPair();
    this.hotel2FevrierDiffuse = hotel.diffuse;
    this.hotel2FevrierEmissive = hotel.emissive;

    this.asphaltPrimary = this.buildAsphaltTexture(true);
    this.asphaltSecondary = this.buildAsphaltTexture(false);
    this.pagneWax = this.buildPagneWaxTexture();
    this.togoFlag = this.buildTogoFlagTexture();
    this.glowHalo = this.buildGlowHaloTexture();
    this.sandTexture = this.buildSandTexture();
    this.marbleFloor = this.buildMarbleFloorTexture();
    this.woodDeck = this.buildWoodDeckTexture();
    this.concreteWorkshop = this.buildConcreteWorkshopTexture();

    this.ownedTextures.push(
      this.facadeDiffuse,
      this.facadeEmissive,
      this.hotel2FevrierDiffuse,
      this.hotel2FevrierEmissive,
      this.asphaltPrimary,
      this.asphaltSecondary,
      this.pagneWax,
      this.togoFlag,
      this.glowHalo,
      this.sandTexture,
      this.marbleFloor,
      this.woodDeck,
      this.concreteWorkshop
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

    // Fond avec dégradé discret
    const grad = ctx.createLinearGradient(0, 0, 512, 160);
    grad.addColorStop(0, bgHex);
    grad.addColorStop(1, '#1E293B');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 160);

    // Bordure lumineuse accentuée
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, 496, 144);

    // Barre d'accent gauche
    ctx.fillStyle = accentHex;
    ctx.fillRect(20, 24, 12, 112);

    // Titre principal
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '800 42px "Segoe UI", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(title.toUpperCase(), 48, subtitle ? 64 : 82, 440);

    // Sous-titre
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

  private buildFacadePair(): { diffuse: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
    const size = 256;
    const diff = createCanvas(size, size);
    const emis = createCanvas(size, size);

    // Base mur blanc neutre (teinté par vertexColors des bâtiments OSM : ocre, crème, sable...)
    diff.ctx.fillStyle = '#EAE4D7';
    diff.ctx.fillRect(0, 0, size, size);

    // Nuit : fond noir (zéro émission sur les murs pleins)
    emis.ctx.fillStyle = '#000000';
    emis.ctx.fillRect(0, 0, size, size);

    // Grain crépi très léger
    for (let i = 0; i < 650; i += 1) {
      const gx = (i * 73) % size;
      const gy = (i * 137) % size;
      diff.ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(60,45,30,0.06)';
      diff.ctx.fillRect(gx, gy, 3, 2);
    }

    // Bandes de dalles horizontales (4 étages par tuile)
    const floors = 4;
    const cols = 4;
    const floorH = size / floors;
    const colW = size / cols;

    for (let f = 0; f < floors; f += 1) {
      const yBase = f * floorH;
      // Corniche / dalle béton entre étages
      diff.ctx.fillStyle = 'rgba(70, 62, 52, 0.24)';
      diff.ctx.fillRect(0, yBase, size, 6);
      diff.ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      diff.ctx.fillRect(0, yBase + 6, size, 3);

      for (let c = 0; c < cols; c += 1) {
        const xBase = c * colW;
        const winX = xBase + 12;
        const winY = yBase + 16;
        const winW = colW - 24;
        const winH = floorH - 26;

        // Encadrement fenêtre
        diff.ctx.fillStyle = 'rgba(55, 50, 45, 0.35)';
        diff.ctx.fillRect(winX - 2, winY - 2, winW + 4, winH + 4);

        // Vitre bleutée/sombre de jour
        const glassGrad = diff.ctx.createLinearGradient(winX, winY, winX, winY + winH);
        glassGrad.addColorStop(0, '#334E68');
        glassGrad.addColorStop(1, '#1E2F42');
        diff.ctx.fillStyle = glassGrad;
        diff.ctx.fillRect(winX, winY, winW, winH);

        // Reflet diagonal subtil
        diff.ctx.fillStyle = 'rgba(186, 230, 253, 0.25)';
        diff.ctx.fillRect(winX + 3, winY + 3, winW * 0.35, winH * 0.35);

        // Allumage nocturne sélectif (déterministe pour une silhouette urbaine vivante)
        const hash = (f * 17 + c * 31 + f * c * 7) % 11;
        if (hash < 6) {
          const warm = hash % 3 !== 0;
          emis.ctx.fillStyle = warm ? '#FDE68A' : '#BAE6FD';
          emis.ctx.fillRect(winX + 2, winY + 2, winW - 4, winH - 4);
          // Halo intérieur plus chaud au centre
          emis.ctx.fillStyle = warm ? '#F59E0B' : '#38BDF8';
          emis.ctx.fillRect(winX + 6, winY + winH * 0.45, winW - 12, winH * 0.4);
        }
      }
    }

    return {
      diffuse: finalizeTexture(diff.canvas, { repeat: true, srgb: true, anisotropy: 4 }),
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

    // Ossature blanche architecturale iconique de la tour du 2 Février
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
      // Bande béton blanc marquée entre chaque étage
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

        // Baie vitrée bleu-azur/reflet océan
        const g = diff.ctx.createLinearGradient(x, wy, x + w, wy + h);
        g.addColorStop(0, '#0284C7');
        g.addColorStop(0.5, '#0369A1');
        g.addColorStop(1, '#0F172A');
        diff.ctx.fillStyle = g;
        diff.ctx.fillRect(x + padX, wy, w, h);

        // Reflet ciel
        diff.ctx.fillStyle = 'rgba(224, 242, 254, 0.35)';
        diff.ctx.fillRect(x + padX + 2, wy + 2, w - 4, 4);

        // Fenêtres illuminées chaudes de nuit (chambres d'hôtel prestigieuses)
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

  private buildAsphaltTexture(isPrimary: boolean): THREE.CanvasTexture {
    const { canvas, ctx } = createCanvas(256, 256);

    // Bitume loméen foncé
    ctx.fillStyle = isPrimary ? '#262B34' : '#313742';
    ctx.fillRect(0, 0, 256, 256);

    // Granulométrie d'enrobé
    for (let i = 0; i < 1600; i += 1) {
      const x = (i * 97) % 256;
      const y = (i * 193) % 256;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.12)';
      ctx.fillRect(x, y, 2, 2);
    }

    // Bordures trottoir latérales
    ctx.fillStyle = '#525A66';
    ctx.fillRect(0, 0, 12, 256);
    ctx.fillRect(244, 0, 12, 256);

    // Lignes de rive blanches
    ctx.fillStyle = 'rgba(241, 245, 249, 0.72)';
    ctx.fillRect(16, 0, 4, 256);
    ctx.fillRect(236, 0, 4, 256);

    // Marquage axial (jaune double/pointillé sur grands axes, blanc pointillé sur secondaires)
    if (isPrimary) {
      ctx.fillStyle = '#FACC15';
      for (let y = 12; y < 256; y += 64) {
        ctx.fillRect(122, y, 5, 38);
        ctx.fillRect(130, y, 5, 38);
      }
    } else {
      ctx.fillStyle = 'rgba(248, 250, 252, 0.78)';
      for (let y = 16; y < 256; y += 64) {
        ctx.fillRect(125, y, 6, 32);
      }
    }

    return finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 8 });
  }

  private buildPagneWaxTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = createCanvas(256, 256);

    // Fond indigo profond Wax
    ctx.fillStyle = '#1E3A8A';
    ctx.fillRect(0, 0, 256, 256);

    // Motifs géométriques losanges et cercles dorés / orange / émeraude
    const step = 64;
    for (let y = 0; y < 256; y += step) {
      for (let x = 0; x < 256; x += step) {
        const cx = x + step / 2;
        const cy = y + step / 2;

        // Losange orange flamboyant
        ctx.fillStyle = '#EA580C';
        ctx.beginPath();
        ctx.moveTo(cx, y + 4);
        ctx.lineTo(x + step - 4, cy);
        ctx.lineTo(cx, y + step - 4);
        ctx.lineTo(x + 4, cy);
        ctx.closePath();
        ctx.fill();

        // Contour or
        ctx.strokeStyle = '#FACC15';
        ctx.lineWidth = 3;
        ctx.stroke();

        // Disque émeraude central
        ctx.fillStyle = '#15803D';
        ctx.beginPath();
        ctx.arc(cx, cy, 14, 0, Math.PI * 2);
        ctx.fill();

        // Point lumineux central
        ctx.fillStyle = '#FEF08A';
        ctx.beginPath();
        ctx.arc(cx, cy, 5, 0, Math.PI * 2);
        ctx.fill();

        // Motifs d'angle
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

    // 5 bandes horizontales alternées Vert (#006A4E) et Jaune (#FFCE00)
    for (let i = 0; i < 5; i += 1) {
      ctx.fillStyle = i % 2 === 0 ? '#006A4E' : '#FFCE00';
      ctx.fillRect(0, i * stripeH, 320, stripeH + 1);
    }

    // Canton rouge (#D21034) couvrant 3 bandes de haut en carré
    const cantonSize = stripeH * 3;
    ctx.fillStyle = '#D21034';
    ctx.fillRect(0, 0, cantonSize, cantonSize);

    // Étoile blanche à 5 branches centrée dans le canton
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

  private buildSandTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = createCanvas(256, 256);
    ctx.fillStyle = '#E6C88C';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2000; i += 1) {
      const x = (i * 89) % 256;
      const y = (i * 151) % 256;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,248,220,0.22)' : 'rgba(180,130,65,0.16)';
      ctx.fillRect(x, y, 2, 2);
    }
    // Légères ondulations de sable dues au vent marin
    ctx.strokeStyle = 'rgba(255, 244, 214, 0.18)';
    ctx.lineWidth = 3;
    for (let y = 16; y < 256; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.quadraticCurveTo(128, y + 8, 256, y);
      ctx.stroke();
    }
    return finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 4 });
  }

  private buildMarbleFloorTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = createCanvas(256, 256);
    ctx.fillStyle = '#F3ECE1';
    ctx.fillRect(0, 0, 256, 256);

    // Dalles marbrées + joints dorés subtils
    ctx.strokeStyle = 'rgba(180, 140, 75, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, 126, 126);
    ctx.strokeRect(129, 1, 126, 126);
    ctx.strokeRect(1, 129, 126, 126);
    ctx.strokeRect(129, 129, 126, 126);

    // Veines de marbre douces
    ctx.strokeStyle = 'rgba(160, 142, 118, 0.22)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 6; i += 1) {
      ctx.beginPath();
      ctx.moveTo((i * 47) % 256, 0);
      ctx.bezierCurveTo(
        (i * 71 + 40) % 256,
        85,
        (i * 37 + 120) % 256,
        170,
        (i * 83 + 20) % 256,
        256
      );
      ctx.stroke();
    }
    return finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 4 });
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

      // Joint vertical décalé
      const seamX = (row * 96 + 40) % 256;
      ctx.fillRect(seamX, y, 2, plankH);
    }
    return finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 4 });
  }

  private buildConcreteWorkshopTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = createCanvas(256, 256);
    ctx.fillStyle = '#2B323D';
    ctx.fillRect(0, 0, 256, 256);

    // Quadrillage dalles atelier époxy
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 2;
    for (let p = 0; p <= 256; p += 64) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 256);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(256, p);
      ctx.stroke();
    }

    // Fine texture sol
    for (let i = 0; i < 600; i += 1) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.07)';
      ctx.fillRect((i * 59) % 256, (i * 113) % 256, 2, 2);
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
