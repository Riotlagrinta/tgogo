import * as THREE from 'three';
import type { QualityPreset } from '../../shared/types';
import {
  buildAoTextureFromHeight,
  buildNormalTextureFromHeight,
  buildRoughnessTextureFromHeight,
  generateTileableFbm,
} from '../graphics/NoiseGenerator';

export type EffectiveQuality = Exclude<QualityPreset, 'auto'>;

function loadImageSafe(url: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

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
  // Façades OSM PBR (legacy / fallback)
  public readonly facadeDiffuse: THREE.CanvasTexture;
  public readonly facadeNormal: THREE.CanvasTexture;
  public readonly facadeRoughness: THREE.CanvasTexture;
  public readonly facadeAo: THREE.CanvasTexture;
  public readonly facadeEmissive: THREE.CanvasTexture;

  // Sets PBR dédiés Lomé / Overture (maisons tôle, boutiques, tours, trottoirs, parcs)
  public readonly tinRoofDiffuse: THREE.CanvasTexture;
  public readonly tinRoofNormal: THREE.CanvasTexture;
  public readonly tinRoofRoughness: THREE.CanvasTexture;

  public readonly houseWallDiffuse: THREE.CanvasTexture;
  public readonly houseWallNormal: THREE.CanvasTexture;
  public readonly houseWallRoughness: THREE.CanvasTexture;
  public readonly houseWallEmissive: THREE.CanvasTexture;

  public readonly shopWallDiffuse: THREE.CanvasTexture;
  public readonly shopWallNormal: THREE.CanvasTexture;
  public readonly shopWallRoughness: THREE.CanvasTexture;
  public readonly shopWallEmissive: THREE.CanvasTexture;
  public readonly emissiveShop: THREE.CanvasTexture;

  public readonly towerWallDiffuse: THREE.CanvasTexture;
  public readonly towerWallNormal: THREE.CanvasTexture;
  public readonly towerWallRoughness: THREE.CanvasTexture;
  public readonly towerWallEmissive: THREE.CanvasTexture;

  public readonly sidewalkDiffuse: THREE.CanvasTexture;
  public readonly sidewalkNormal: THREE.CanvasTexture;
  public readonly sidewalkRoughness: THREE.CanvasTexture;

  public readonly parkGrassDiffuse: THREE.CanvasTexture;
  public readonly parkGrassNormal: THREE.CanvasTexture;
  public readonly parkGrassRoughness: THREE.CanvasTexture;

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

  // Textures PBR personnage (tissu coton & denim)
  public readonly characterFabricDiffuse: THREE.CanvasTexture;
  public readonly characterFabricNormal: THREE.CanvasTexture;
  public readonly characterDenimDiffuse: THREE.CanvasTexture;
  public readonly characterDenimNormal: THREE.CanvasTexture;

  // Motifs & effets spéciaux
  public readonly pagneWax: THREE.CanvasTexture;
  public readonly togoFlag: THREE.CanvasTexture;
  public readonly glowHalo: THREE.CanvasTexture;
  public readonly contactShadowTex: THREE.CanvasTexture;

  private readonly signCache = new Map<string, THREE.CanvasTexture>();
  private readonly ownedTextures: THREE.Texture[] = [];
  private disposed = false;
  private hydrationStarted = false;

  constructor() {
    const facade = this.buildFacadePbrSet();
    this.facadeDiffuse = facade.diffuse;
    this.facadeNormal = facade.normal;
    this.facadeRoughness = facade.roughness;
    this.facadeAo = facade.ao;
    this.facadeEmissive = facade.emissive;

    const tinRoof = this.buildTinRoofPbrSet();
    this.tinRoofDiffuse = tinRoof.diffuse;
    this.tinRoofNormal = tinRoof.normal;
    this.tinRoofRoughness = tinRoof.roughness;

    const houseWall = this.buildHouseWallPbrSet();
    this.houseWallDiffuse = houseWall.diffuse;
    this.houseWallNormal = houseWall.normal;
    this.houseWallRoughness = houseWall.roughness;
    this.houseWallEmissive = houseWall.emissive;

    const shopWall = this.buildShopWallPbrSet();
    this.shopWallDiffuse = shopWall.diffuse;
    this.shopWallNormal = shopWall.normal;
    this.shopWallRoughness = shopWall.roughness;
    this.shopWallEmissive = shopWall.emissive;
    this.emissiveShop = shopWall.emissive;

    const towerWall = this.buildTowerWallPbrSet();
    this.towerWallDiffuse = towerWall.diffuse;
    this.towerWallNormal = towerWall.normal;
    this.towerWallRoughness = towerWall.roughness;
    this.towerWallEmissive = towerWall.emissive;

    const sidewalk = this.buildSidewalkPbrSet();
    this.sidewalkDiffuse = sidewalk.diffuse;
    this.sidewalkNormal = sidewalk.normal;
    this.sidewalkRoughness = sidewalk.roughness;

    const parkGrass = this.buildParkGrassPbrSet();
    this.parkGrassDiffuse = parkGrass.diffuse;
    this.parkGrassNormal = parkGrass.normal;
    this.parkGrassRoughness = parkGrass.roughness;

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

    const charFabric = this.buildCharacterFabricPbrSet();
    this.characterFabricDiffuse = charFabric.diffuse;
    this.characterFabricNormal = charFabric.normal;

    const charDenim = this.buildCharacterDenimPbrSet();
    this.characterDenimDiffuse = charDenim.diffuse;
    this.characterDenimNormal = charDenim.normal;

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
      this.tinRoofDiffuse,
      this.tinRoofNormal,
      this.tinRoofRoughness,
      this.houseWallDiffuse,
      this.houseWallNormal,
      this.houseWallRoughness,
      this.houseWallEmissive,
      this.shopWallDiffuse,
      this.shopWallNormal,
      this.shopWallRoughness,
      this.shopWallEmissive,
      this.towerWallDiffuse,
      this.towerWallNormal,
      this.towerWallRoughness,
      this.towerWallEmissive,
      this.sidewalkDiffuse,
      this.sidewalkNormal,
      this.sidewalkRoughness,
      this.parkGrassDiffuse,
      this.parkGrassNormal,
      this.parkGrassRoughness,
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
      this.characterFabricDiffuse,
      this.characterFabricNormal,
      this.characterDenimDiffuse,
      this.characterDenimNormal,
      this.pagneWax,
      this.togoFlag,
      this.glowHalo,
      this.contactShadowTex
    );

    // Promouvoir toutes les CanvasTextures hydratables en 512x512 avant le 1er upload WebGL2
    // (évite GL_INVALID_VALUE texStorage2D immutable 256 -> 512 lors de hydratePhotoPbr).
    const hydratedTextures: THREE.CanvasTexture[] = [
      this.asphaltPrimary,
      this.asphaltSecondary,
      this.asphaltNormal,
      this.asphaltRoughness,
      this.urbanGroundMap,
      this.urbanGroundNormal,
      this.urbanGroundRoughness,
      this.tinRoofDiffuse,
      this.tinRoofNormal,
      this.tinRoofRoughness,
      this.houseWallDiffuse,
      this.houseWallNormal,
      this.houseWallRoughness,
      this.houseWallEmissive,
      this.shopWallDiffuse,
      this.shopWallNormal,
      this.shopWallRoughness,
      this.shopWallEmissive,
      this.towerWallDiffuse,
      this.towerWallNormal,
      this.towerWallRoughness,
      this.towerWallEmissive,
      this.hotel2FevrierDiffuse,
      this.hotel2FevrierEmissive,
      this.sandTexture,
      this.sandNormal,
      this.sandRoughness,
      this.sidewalkDiffuse,
      this.sidewalkNormal,
      this.sidewalkRoughness,
      this.parkGrassDiffuse,
      this.parkGrassNormal,
      this.parkGrassRoughness,
      this.characterFabricDiffuse,
      this.characterFabricNormal,
      this.characterDenimDiffuse,
      this.characterDenimNormal,
    ];
    for (const tex of hydratedTextures) {
      this.promoteCanvasToSize(tex, 512);
    }
  }

  private promoteCanvasToSize(tex: THREE.CanvasTexture, targetSize: number): void {
    const src = tex.image as HTMLCanvasElement | undefined;
    if (!src || (src.width === targetSize && src.height === targetSize)) {
      return;
    }
    const { canvas, ctx } = createCanvas(targetSize, targetSize);
    ctx.drawImage(src, 0, 0, targetSize, targetSize);
    tex.image = canvas;
    tex.needsUpdate = true;
  }

  /**
   * Hydrate progressivement les textures procédurales avec les vraies photos Nano Banana
   * (`/textures/photo/<name>_{diff,nor,rough,emis}.webp`) et les sols Poly Haven CC0
   * (`/textures/pbr/<name>_{diff,nor,rough}.webp`) par ordre de priorité P0 -> P1 -> P2.
   * Totalement non-bloquant et fail-safe (404/offline silencieux).
   */
  public hydratePhotoPbr(quality: EffectiveQuality, onUpgrade?: () => void): void {
    if (this.hydrationStarted || this.disposed) {
      return;
    }
    this.hydrationStarted = true;
    const skipLowPriorityRough = quality === 'eco';

    const updateTexImage = (
      tex: THREE.CanvasTexture,
      source: HTMLImageElement | HTMLCanvasElement
    ): void => {
      if (this.disposed) {
        return;
      }
      const target = tex.image as HTMLCanvasElement | undefined;
      if (target && typeof target.getContext === 'function') {
        const ctx = target.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, target.width, target.height);
          ctx.drawImage(source, 0, 0, target.width, target.height);
          tex.needsUpdate = true;
          return;
        }
      }
      tex.image = source;
      tex.needsUpdate = true;
    };

    const loadPbrSet = async (
      name: string,
      includeRough: boolean
    ): Promise<{
      diff: HTMLImageElement | null;
      nor: HTMLImageElement | null;
      rough: HTMLImageElement | null;
    }> => {
      const base = `/textures/pbr/${name}`;
      const [diff, nor, rough] = await Promise.all([
        loadImageSafe(`${base}_diff.webp`),
        loadImageSafe(`${base}_nor.webp`),
        includeRough ? loadImageSafe(`${base}_rough.webp`) : Promise.resolve(null),
      ]);
      return { diff, nor, rough };
    };

    const loadPhotoSet = async (
      name: string,
      includeRough: boolean,
      includeEmis: boolean
    ): Promise<{
      diff: HTMLImageElement | null;
      nor: HTMLImageElement | null;
      rough: HTMLImageElement | null;
      emis: HTMLImageElement | null;
    }> => {
      const base = `/textures/photo/${name}`;
      const [diff, nor, rough, emis] = await Promise.all([
        loadImageSafe(`${base}_diff.webp`),
        loadImageSafe(`${base}_nor.webp`),
        includeRough ? loadImageSafe(`${base}_rough.webp`) : Promise.resolve(null),
        includeEmis ? loadImageSafe(`${base}_emis.webp`) : Promise.resolve(null),
      ]);
      return { diff, nor, rough, emis };
    };

    const runHydration = async (): Promise<void> => {
      // === P0 : Routes, latérite, toits tôle rouillée & façades maisons/boutiques Nano Banana ===
      const [asphaltSet, lateriteSet, photoRoofSet, photoHouseSet, photoShopSet] =
        await Promise.all([
          loadPbrSet('asphalt', true),
          loadPbrSet('laterite', true),
          loadPhotoSet('rusted_tin_roof', true, false),
          loadPhotoSet('lome_house_facade', true, true),
          loadPhotoSet('dekon_shop_facade', true, true),
        ]);

      if (this.disposed) {
        return;
      }

      let p0Changed = false;
      if (asphaltSet.diff) {
        const prim = this.composePhotoAsphaltCanvas(asphaltSet.diff, true);
        const sec = this.composePhotoAsphaltCanvas(asphaltSet.diff, false);
        updateTexImage(this.asphaltPrimary, prim);
        updateTexImage(this.asphaltSecondary, sec);
        p0Changed = true;
      }
      if (asphaltSet.nor) {
        updateTexImage(this.asphaltNormal, asphaltSet.nor);
        p0Changed = true;
      }
      if (asphaltSet.rough) {
        updateTexImage(this.asphaltRoughness, asphaltSet.rough);
        p0Changed = true;
      }

      if (lateriteSet.diff) {
        updateTexImage(this.urbanGroundMap, lateriteSet.diff);
        p0Changed = true;
      }
      if (lateriteSet.nor) {
        updateTexImage(this.urbanGroundNormal, lateriteSet.nor);
        p0Changed = true;
      }
      if (lateriteSet.rough) {
        updateTexImage(this.urbanGroundRoughness, lateriteSet.rough);
        p0Changed = true;
      }

      // Toits tôle rouillée Nano Banana (prioritaire sur Poly Haven roof_iron)
      if (photoRoofSet.diff) {
        updateTexImage(this.tinRoofDiffuse, photoRoofSet.diff);
        p0Changed = true;
      }
      if (photoRoofSet.nor) {
        updateTexImage(this.tinRoofNormal, photoRoofSet.nor);
        p0Changed = true;
      }
      if (photoRoofSet.rough) {
        updateTexImage(this.tinRoofRoughness, photoRoofSet.rough);
        p0Changed = true;
      }

      // Maisons Lomé 100 % photo Nano Banana (sans fillRect / sans overlay procédural)
      if (photoHouseSet.diff) {
        updateTexImage(this.houseWallDiffuse, photoHouseSet.diff);
        p0Changed = true;
      }
      if (photoHouseSet.nor) {
        updateTexImage(this.houseWallNormal, photoHouseSet.nor);
        p0Changed = true;
      }
      if (photoHouseSet.rough) {
        updateTexImage(this.houseWallRoughness, photoHouseSet.rough);
        p0Changed = true;
      }
      if (photoHouseSet.emis) {
        updateTexImage(this.houseWallEmissive, photoHouseSet.emis);
        p0Changed = true;
      }

      // Boutiques Dékon 100 % photo Nano Banana (sans fillRect / sans overlay procédural)
      if (photoShopSet.diff) {
        updateTexImage(this.shopWallDiffuse, photoShopSet.diff);
        p0Changed = true;
      }
      if (photoShopSet.nor) {
        updateTexImage(this.shopWallNormal, photoShopSet.nor);
        p0Changed = true;
      }
      if (photoShopSet.rough) {
        updateTexImage(this.shopWallRoughness, photoShopSet.rough);
        p0Changed = true;
      }
      if (photoShopSet.emis) {
        updateTexImage(this.shopWallEmissive, photoShopSet.emis);
        p0Changed = true;
      }

      if (p0Changed) {
        onUpgrade?.();
      }

      // === P1 : Hôtel 2 Février / Tours, Personnage (tissu + denim) & Sable plage ===
      const [hotelCurtainSet, fabricSet, denimSet, sandSet] = await Promise.all([
        loadPhotoSet('hotel2fev_curtain', !skipLowPriorityRough, true),
        loadPhotoSet('character_fabric', false, false),
        loadPhotoSet('character_denim', false, false),
        loadPbrSet('sand', !skipLowPriorityRough),
      ]);

      if (this.disposed) {
        return;
      }

      let p1Changed = false;
      if (hotelCurtainSet.diff) {
        updateTexImage(this.hotel2FevrierDiffuse, hotelCurtainSet.diff);
        updateTexImage(this.towerWallDiffuse, hotelCurtainSet.diff);
        p1Changed = true;
      }
      if (hotelCurtainSet.nor) {
        updateTexImage(this.towerWallNormal, hotelCurtainSet.nor);
        p1Changed = true;
      }
      if (hotelCurtainSet.rough) {
        updateTexImage(this.towerWallRoughness, hotelCurtainSet.rough);
        p1Changed = true;
      }
      if (hotelCurtainSet.emis) {
        updateTexImage(this.hotel2FevrierEmissive, hotelCurtainSet.emis);
        updateTexImage(this.towerWallEmissive, hotelCurtainSet.emis);
        p1Changed = true;
      }

      if (fabricSet.diff) {
        updateTexImage(this.characterFabricDiffuse, fabricSet.diff);
        p1Changed = true;
      }
      if (fabricSet.nor) {
        updateTexImage(this.characterFabricNormal, fabricSet.nor);
        p1Changed = true;
      }

      if (denimSet.diff) {
        updateTexImage(this.characterDenimDiffuse, denimSet.diff);
        p1Changed = true;
      }
      if (denimSet.nor) {
        updateTexImage(this.characterDenimNormal, denimSet.nor);
        p1Changed = true;
      }

      if (sandSet.diff) {
        updateTexImage(this.sandTexture, sandSet.diff);
        p1Changed = true;
      }
      if (sandSet.nor) {
        updateTexImage(this.sandNormal, sandSet.nor);
        p1Changed = true;
      }
      if (sandSet.rough) {
        updateTexImage(this.sandRoughness, sandSet.rough);
        p1Changed = true;
      }

      if (p1Changed) {
        onUpgrade?.();
      }

      // === P2 : Trottoirs dallés Nano Banana & Herbe parcs Poly Haven ===
      const [sidewalkPhotoSet, parkSet] = await Promise.all([
        loadPhotoSet('sidewalk_tiles', !skipLowPriorityRough, false),
        loadPbrSet('park', !skipLowPriorityRough),
      ]);

      if (this.disposed) {
        return;
      }

      let p2Changed = false;
      if (sidewalkPhotoSet.diff) {
        updateTexImage(this.sidewalkDiffuse, sidewalkPhotoSet.diff);
        p2Changed = true;
      }
      if (sidewalkPhotoSet.nor) {
        updateTexImage(this.sidewalkNormal, sidewalkPhotoSet.nor);
        p2Changed = true;
      }
      if (sidewalkPhotoSet.rough) {
        updateTexImage(this.sidewalkRoughness, sidewalkPhotoSet.rough);
        p2Changed = true;
      }

      if (parkSet.diff) {
        updateTexImage(this.parkGrassDiffuse, parkSet.diff);
        p2Changed = true;
      }
      if (parkSet.nor) {
        updateTexImage(this.parkGrassNormal, parkSet.nor);
        p2Changed = true;
      }
      if (parkSet.rough) {
        updateTexImage(this.parkGrassRoughness, parkSet.rough);
        p2Changed = true;
      }

      if (p2Changed) {
        onUpgrade?.();
      }
    };

    void runHydration();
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

  private drawAsphaltMarkings(
    ctx: CanvasRenderingContext2D,
    size: number,
    isPrimary: boolean
  ): void {
    const s = size / 256;
    // Bordures trottoir latérales
    ctx.fillStyle = 'rgba(91, 100, 114, 0.85)';
    ctx.fillRect(0, 0, Math.round(12 * s), size);
    ctx.fillRect(size - Math.round(12 * s), 0, Math.round(12 * s), size);

    // Lignes de rive blanches patinées
    ctx.fillStyle = 'rgba(241, 245, 249, 0.82)';
    ctx.fillRect(Math.round(16 * s), 0, Math.max(2, Math.round(4 * s)), size);
    ctx.fillRect(size - Math.round(20 * s), 0, Math.max(2, Math.round(4 * s)), size);

    // Marquage axial Lomé
    if (isPrimary) {
      ctx.fillStyle = '#FACC15';
      const step = Math.round(64 * s);
      const dashLen = Math.round(38 * s);
      const lineW = Math.max(2, Math.round(5 * s));
      for (let y = Math.round(12 * s); y < size; y += step) {
        ctx.fillRect(Math.round(122 * s), y, lineW, dashLen);
        ctx.fillRect(Math.round(130 * s), y, lineW, dashLen);
      }
    } else {
      ctx.fillStyle = 'rgba(248, 250, 252, 0.84)';
      const step = Math.round(64 * s);
      const dashLen = Math.round(32 * s);
      const lineW = Math.max(2, Math.round(6 * s));
      for (let y = Math.round(16 * s); y < size; y += step) {
        ctx.fillRect(Math.round(125 * s), y, lineW, dashLen);
      }
    }
  }

  private composePhotoAsphaltCanvas(
    photo: HTMLImageElement,
    isPrimary: boolean
  ): HTMLCanvasElement {
    const size = 512;
    const { canvas, ctx } = createCanvas(size, size);
    ctx.drawImage(photo, 0, 0, size, size);
    // Légère patine sombre sur les axes primaires pour contraster le marquage jaune
    ctx.fillStyle = isPrimary ? 'rgba(15, 20, 28, 0.34)' : 'rgba(22, 28, 38, 0.24)';
    ctx.fillRect(0, 0, size, size);
    this.drawAsphaltMarkings(ctx, size, isPrimary);
    return canvas;
  }

  /**
   * Superpose des ouvertures résidentielles loméennes (fenêtres à persiennes, porte bois, plinthe)
   * sur un fond de crépi (procédural ou photo Poly Haven) pour éviter tout aspect "tour de bureaux".
   */
  private drawHouseWallOverlay(
    ctx: CanvasRenderingContext2D,
    size: number,
    emisCtx?: CanvasRenderingContext2D,
    heightMap?: Float32Array
  ): void {
    const s = size / 256;
    const setHeightRect = (x0: number, y0: number, w: number, h: number, val: number): void => {
      if (!heightMap) return;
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

    // Plinthe basse anti-éclaboussure de latérite/ciment
    const plinthH = Math.round(28 * s);
    ctx.fillStyle = 'rgba(116, 98, 82, 0.34)';
    ctx.fillRect(0, size - plinthH, size, plinthH);
    ctx.fillStyle = 'rgba(255, 250, 240, 0.25)';
    ctx.fillRect(0, size - plinthH, size, Math.max(1, Math.round(2 * s)));
    setHeightRect(0, size - plinthH, size, plinthH, 0.78);

    // Corniche haute légère sous toiture
    const eavesH = Math.round(12 * s);
    ctx.fillStyle = 'rgba(65, 55, 45, 0.30)';
    ctx.fillRect(0, 0, size, eavesH);
    setHeightRect(0, 0, size, eavesH, 0.85);

    // 2 fenêtres à persiennes/volets bois + 1 porte résidentielle (sur 1 unité 6m × 4m)
    const windows: ReadonlyArray<{ x: number; y: number; w: number; h: number; lit: boolean }> = [
      { x: 24 * s, y: 74 * s, w: 58 * s, h: 66 * s, lit: true },
      { x: 174 * s, y: 74 * s, w: 58 * s, h: 66 * s, lit: false },
    ];

    for (const win of windows) {
      // Encadrement maçonné clair
      ctx.fillStyle = 'rgba(250, 246, 238, 0.72)';
      ctx.fillRect(win.x - 5 * s, win.y - 5 * s, win.w + 10 * s, win.h + 10 * s);
      // Appui de fenêtre ombré
      ctx.fillStyle = 'rgba(70, 58, 48, 0.55)';
      ctx.fillRect(win.x - 7 * s, win.y + win.h + 2 * s, win.w + 14 * s, 6 * s);

      setHeightRect(win.x - 5 * s, win.y - 5 * s, win.w + 10 * s, win.h + 10 * s, 0.84);
      setHeightRect(win.x, win.y, win.w, win.h, 0.2);

      // Fond intérieur sombre / persiennes bois tropical
      ctx.fillStyle = '#2B241E';
      ctx.fillRect(win.x, win.y, win.w, win.h);

      // Lamelles persiennes bois/alu horizontales
      const slatStep = Math.max(4, Math.round(7 * s));
      ctx.fillStyle = '#5E4632';
      for (let sy = win.y + 3 * s; sy < win.y + win.h - 2 * s; sy += slatStep) {
        ctx.fillRect(win.x + 2 * s, sy, win.w - 4 * s, Math.max(2, Math.round(3.5 * s)));
      }

      // Montant central vertical
      ctx.fillStyle = '#7C5D42';
      ctx.fillRect(win.x + win.w * 0.5 - 2 * s, win.y, 4 * s, win.h);

      if (emisCtx && win.lit) {
        emisCtx.fillStyle = '#FCD34D';
        for (let sy = win.y + 5 * s; sy < win.y + win.h - 4 * s; sy += slatStep) {
          emisCtx.fillRect(win.x + 4 * s, sy, win.w - 8 * s, Math.max(1, Math.round(2 * s)));
        }
      }
    }

    // Porte d'entrée centrale (bois verni / métal peint)
    const doorX = 104 * s;
    const doorY = 108 * s;
    const doorW = 48 * s;
    const doorH = size - doorY - 4 * s;

    ctx.fillStyle = 'rgba(248, 244, 236, 0.65)';
    ctx.fillRect(doorX - 4 * s, doorY - 4 * s, doorW + 8 * s, doorH + 4 * s);
    setHeightRect(doorX - 4 * s, doorY - 4 * s, doorW + 8 * s, doorH + 4 * s, 0.82);
    setHeightRect(doorX, doorY, doorW, doorH, 0.28);

    ctx.fillStyle = '#4A3121';
    ctx.fillRect(doorX, doorY, doorW, doorH);
    ctx.strokeStyle = '#6B4831';
    ctx.lineWidth = Math.max(1.5, 2 * s);
    ctx.strokeRect(doorX + 6 * s, doorY + 8 * s, doorW - 12 * s, doorH * 0.42);
    ctx.strokeRect(doorX + 6 * s, doorY + doorH * 0.56, doorW - 12 * s, doorH * 0.34);

    // Imposte vitrée au-dessus de la porte (lumière douce la nuit)
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(doorX + 4 * s, doorY - 18 * s, doorW - 8 * s, 12 * s);
    if (emisCtx) {
      emisCtx.fillStyle = '#FDE68A';
      emisCtx.fillRect(doorX + 6 * s, doorY - 16 * s, doorW - 12 * s, 8 * s);
    }
  }

  /**
   * Superpose des devantures boutiques loméennes (auvents, vitrines, fenêtres étage)
   * sur un fond béton (procédural ou photo Poly Haven).
   */
  private drawShopWallOverlay(
    ctx: CanvasRenderingContext2D,
    size: number,
    emisCtx?: CanvasRenderingContext2D,
    heightMap?: Float32Array
  ): void {
    const s = size / 256;
    const setHeightRect = (x0: number, y0: number, w: number, h: number, val: number): void => {
      if (!heightMap) return;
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

    // Bandeau de séparation d'étage
    const midY = Math.round(126 * s);
    ctx.fillStyle = 'rgba(72, 66, 60, 0.36)';
    ctx.fillRect(0, midY, size, Math.round(7 * s));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.fillRect(0, midY + Math.round(7 * s), size, Math.round(3 * s));
    setHeightRect(0, midY, size, 10 * s, 0.9);

    // Étage supérieur : 3 baies vitrées / balcons résidentiels & bureaux
    const topCols = 3;
    const colW = size / topCols;
    for (let c = 0; c < topCols; c += 1) {
      const wx = c * colW + 14 * s;
      const wy = 24 * s;
      const ww = colW - 28 * s;
      const wh = 74 * s;

      ctx.fillStyle = 'rgba(245, 245, 245, 0.65)';
      ctx.fillRect(wx - 4 * s, wy - 4 * s, ww + 8 * s, wh + 8 * s);
      setHeightRect(wx - 4 * s, wy - 4 * s, ww + 8 * s, wh + 8 * s, 0.84);
      setHeightRect(wx, wy, ww, wh, 0.16);

      const g = ctx.createLinearGradient(wx, wy, wx, wy + wh);
      g.addColorStop(0, '#2C4969');
      g.addColorStop(1, '#142233');
      ctx.fillStyle = g;
      ctx.fillRect(wx, wy, ww, wh);

      // Garde-corps balcon métallique
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.7)';
      ctx.lineWidth = Math.max(1.5, 2 * s);
      ctx.strokeRect(wx - 2 * s, wy + wh * 0.64, ww + 4 * s, wh * 0.34);

      if (emisCtx && c !== 1) {
        emisCtx.fillStyle = c === 0 ? '#FDE68A' : '#BAE6FD';
        emisCtx.fillRect(wx + 3 * s, wy + 3 * s, ww - 6 * s, wh * 0.6);
      }
    }

    // Rez-de-chaussée : 2 devantures boutiques colorées avec auvents rayés
    const shops: ReadonlyArray<{
      x: number;
      w: number;
      banner: string;
      awningA: string;
      awningB: string;
    }> = [
      { x: 10 * s, w: 112 * s, banner: '#0F766E', awningA: '#DC2626', awningB: '#FEF3C7' },
      { x: 134 * s, w: 112 * s, banner: '#1D4ED8', awningA: '#15803D', awningB: '#FACC15' },
    ];

    for (const sh of shops) {
      const sy = 142 * s;
      const bannerH = 22 * s;
      // Enseigne colorée
      ctx.fillStyle = sh.banner;
      ctx.fillRect(sh.x, sy, sh.w, bannerH);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.fillRect(sh.x + 12 * s, sy + 7 * s, sh.w - 24 * s, 6 * s);

      // Auvent rayé
      const awnY = sy + bannerH;
      const awnH = 16 * s;
      const stripes = 6;
      const stW = sh.w / stripes;
      for (let i = 0; i < stripes; i += 1) {
        ctx.fillStyle = i % 2 === 0 ? sh.awningA : sh.awningB;
        ctx.fillRect(sh.x + i * stW, awnY, stW + 0.5, awnH);
      }
      setHeightRect(sh.x, awnY, sh.w, awnH, 0.94);

      // Vitrine boutique lumineuse
      const vitY = awnY + awnH + 2 * s;
      const vitH = size - vitY - 6 * s;
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(sh.x + 4 * s, vitY, sh.w - 8 * s, vitH);
      ctx.fillStyle = 'rgba(254, 240, 138, 0.25)';
      ctx.fillRect(sh.x + 8 * s, vitY + 4 * s, sh.w - 16 * s, vitH - 10 * s);
      setHeightRect(sh.x + 4 * s, vitY, sh.w - 8 * s, vitH, 0.14);

      if (emisCtx) {
        emisCtx.fillStyle = '#FBBF24';
        emisCtx.fillRect(sh.x + 8 * s, vitY + 4 * s, sh.w - 16 * s, vitH - 10 * s);
        emisCtx.fillStyle = '#FEF08A';
        emisCtx.fillRect(sh.x + 10 * s, sy + 5 * s, sh.w - 20 * s, 10 * s);
      }
    }
  }

  private buildTinRoofPbrSet(): {
    diffuse: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
  } {
    const size = 256;
    const weather = generateTileableFbm(size, 6, 4, 701);
    const heightMap = new Float32Array(size * size);
    const roughMap = new Float32Array(size * size);
    const { canvas, ctx } = createCanvas(size, size);
    const img = ctx.createImageData(size, size);

    const corrugations = 16;
    for (let y = 0; y < size; y += 1) {
      const seam = y % 64 < 3 ? 0.18 : 0;
      for (let x = 0; x < size; x += 1) {
        const i = y * size + x;
        const n = weather[i] ?? 0.5;
        // Ondulations sinusoïdales nettes de tôle galvanisée
        const wave = Math.sin((x / size) * Math.PI * 2 * corrugations) * 0.5 + 0.5;
        heightMap[i] = Math.max(0, Math.min(1, wave * 0.72 + n * 0.22 - seam));
        roughMap[i] = Math.max(0.22, Math.min(0.92, 0.36 + n * 0.44 + seam * 0.3));

        // Base neutre claire (195..245) afin de recevoir la teinte `rc` en vertexColors (rouille, zinc, bleu, vert)
        const base = 204 + wave * 34 + (n - 0.5) * 26 - seam * 55;
        const idx = i * 4;
        img.data[idx] = Math.max(0, Math.min(255, Math.round(base + 3)));
        img.data[idx + 1] = Math.max(0, Math.min(255, Math.round(base)));
        img.data[idx + 2] = Math.max(0, Math.min(255, Math.round(base - 3)));
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      diffuse: finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 4 }),
      normal: buildNormalTextureFromHeight(heightMap, size, 2.8),
      roughness: buildRoughnessTextureFromHeight(roughMap, size, 0.32, 0.85),
    };
  }

  private buildHouseWallPbrSet(): {
    diffuse: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
    emissive: THREE.CanvasTexture;
  } {
    const size = 256;
    const stucco = generateTileableFbm(size, 7, 4, 733);
    const heightMap = new Float32Array(size * size);
    const diff = createCanvas(size, size);
    const emis = createCanvas(size, size);

    const img = diff.ctx.createImageData(size, size);
    for (let i = 0; i < size * size; i += 1) {
      const n = stucco[i] ?? 0.5;
      heightMap[i] = 0.62 + (n - 0.5) * 0.24;
      const tone = Math.round(234 + (n - 0.5) * 26);
      const idx = i * 4;
      img.data[idx] = Math.min(255, tone + 4);
      img.data[idx + 1] = Math.min(255, tone);
      img.data[idx + 2] = Math.max(0, tone - 8);
      img.data[idx + 3] = 255;
    }
    diff.ctx.putImageData(img, 0, 0);

    emis.ctx.fillStyle = '#000000';
    emis.ctx.fillRect(0, 0, size, size);

    this.drawHouseWallOverlay(diff.ctx, size, emis.ctx, heightMap);

    return {
      diffuse: finalizeTexture(diff.canvas, { repeat: true, srgb: true, anisotropy: 4 }),
      normal: buildNormalTextureFromHeight(heightMap, size, 1.9),
      roughness: buildRoughnessTextureFromHeight(heightMap, size, 0.68, 0.94),
      emissive: finalizeTexture(emis.canvas, { repeat: true, srgb: true, anisotropy: 4 }),
    };
  }

  private buildShopWallPbrSet(): {
    diffuse: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
    emissive: THREE.CanvasTexture;
  } {
    const size = 256;
    const fbm = generateTileableFbm(size, 8, 4, 757);
    const heightMap = new Float32Array(size * size);
    const diff = createCanvas(size, size);
    const emis = createCanvas(size, size);

    const img = diff.ctx.createImageData(size, size);
    for (let i = 0; i < size * size; i += 1) {
      const n = fbm[i] ?? 0.5;
      heightMap[i] = 0.64 + (n - 0.5) * 0.2;
      const tone = Math.round(230 + (n - 0.5) * 24);
      const idx = i * 4;
      img.data[idx] = Math.min(255, tone + 2);
      img.data[idx + 1] = Math.min(255, tone);
      img.data[idx + 2] = Math.max(0, tone - 4);
      img.data[idx + 3] = 255;
    }
    diff.ctx.putImageData(img, 0, 0);

    emis.ctx.fillStyle = '#000000';
    emis.ctx.fillRect(0, 0, size, size);

    this.drawShopWallOverlay(diff.ctx, size, emis.ctx, heightMap);

    return {
      diffuse: finalizeTexture(diff.canvas, { repeat: true, srgb: true, anisotropy: 4 }),
      normal: buildNormalTextureFromHeight(heightMap, size, 2.0),
      roughness: buildRoughnessTextureFromHeight(heightMap, size, 0.35, 0.88),
      emissive: finalizeTexture(emis.canvas, { repeat: true, srgb: true, anisotropy: 4 }),
    };
  }

  private buildTowerWallPbrSet(): {
    diffuse: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
    emissive: THREE.CanvasTexture;
  } {
    const size = 256;
    const diff = createCanvas(size, size);
    const emis = createCanvas(size, size);
    const rough = createCanvas(size, size);
    const heightMap = new Float32Array(size * size);
    heightMap.fill(0.8);

    diff.ctx.fillStyle = '#D8E0E8';
    diff.ctx.fillRect(0, 0, size, size);
    rough.ctx.fillStyle = 'rgb(165, 165, 165)';
    rough.ctx.fillRect(0, 0, size, size);
    emis.ctx.fillStyle = '#000000';
    emis.ctx.fillRect(0, 0, size, size);

    const rows = 6;
    const cols = 4;
    const rowH = size / rows;
    const colW = size / cols;

    for (let r = 0; r < rows; r += 1) {
      const y = r * rowH;
      diff.ctx.fillStyle = '#CBD5E1';
      diff.ctx.fillRect(0, y, size, 7);
      for (let c = 0; c < cols; c += 1) {
        const x = c * colW;
        const wx = x + 5;
        const wy = y + 9;
        const ww = colW - 10;
        const wh = rowH - 12;

        const g = diff.ctx.createLinearGradient(wx, wy, wx + ww, wy + wh);
        g.addColorStop(0, '#38BDF8');
        g.addColorStop(0.45, '#0369A1');
        g.addColorStop(1, '#0F172A');
        diff.ctx.fillStyle = g;
        diff.ctx.fillRect(wx, wy, ww, wh);

        rough.ctx.fillStyle = 'rgb(30, 30, 30)';
        rough.ctx.fillRect(wx, wy, ww, wh);

        for (let py = Math.floor(wy); py < Math.min(size, Math.ceil(wy + wh)); py += 1) {
          for (let px = Math.floor(wx); px < Math.min(size, Math.ceil(wx + ww)); px += 1) {
            heightMap[py * size + px] = 0.2;
          }
        }

        if ((r * 19 + c * 11 + r * c) % 5 < 3) {
          emis.ctx.fillStyle = (r + c) % 3 === 0 ? '#BAE6FD' : '#FEF08A';
          emis.ctx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
        }
      }
    }

    return {
      diffuse: finalizeTexture(diff.canvas, { repeat: true, srgb: true, anisotropy: 4 }),
      normal: buildNormalTextureFromHeight(heightMap, size, 1.8),
      roughness: finalizeTexture(rough.canvas, { repeat: true, srgb: false, anisotropy: 4 }),
      emissive: finalizeTexture(emis.canvas, { repeat: true, srgb: true, anisotropy: 4 }),
    };
  }

  private buildSidewalkPbrSet(): {
    diffuse: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
  } {
    const size = 256;
    const fbm = generateTileableFbm(size, 10, 3, 811);
    const heightMap = new Float32Array(size * size);
    const { canvas, ctx } = createCanvas(size, size);
    const img = ctx.createImageData(size, size);

    for (let y = 0; y < size; y += 1) {
      const row = Math.floor(y / 32);
      const xShift = (row % 2) * 32;
      for (let x = 0; x < size; x += 1) {
        const i = y * size + x;
        const n = fbm[i] ?? 0.5;
        const isJoint = y % 32 < 2 || (x + xShift) % 64 < 2;
        heightMap[i] = isJoint ? 0.22 : 0.72 + (n - 0.5) * 0.22;
        const base = isJoint ? 128 : Math.round(182 + (n - 0.5) * 30);
        const idx = i * 4;
        img.data[idx] = Math.min(255, base + 4);
        img.data[idx + 1] = Math.min(255, base + 2);
        img.data[idx + 2] = Math.max(0, base - 4);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      diffuse: finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 4 }),
      normal: buildNormalTextureFromHeight(heightMap, size, 1.8),
      roughness: buildRoughnessTextureFromHeight(heightMap, size, 0.76, 0.96),
    };
  }

  private buildParkGrassPbrSet(): {
    diffuse: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
  } {
    const size = 256;
    const macro = generateTileableFbm(size, 5, 4, 853);
    const blades = generateTileableFbm(size, 26, 3, 863);
    const heightMap = new Float32Array(size * size);
    const { canvas, ctx } = createCanvas(size, size);
    const img = ctx.createImageData(size, size);

    for (let i = 0; i < size * size; i += 1) {
      const m = macro[i] ?? 0.5;
      const b = blades[i] ?? 0.5;
      heightMap[i] = m * 0.45 + b * 0.55;
      const idx = i * 4;
      img.data[idx] = Math.max(0, Math.min(255, Math.round(64 + (m - 0.5) * 28 + (b - 0.5) * 18)));
      img.data[idx + 1] = Math.max(0, Math.min(255, Math.round(138 + (m - 0.5) * 38 + (b - 0.5) * 24)));
      img.data[idx + 2] = Math.max(0, Math.min(255, Math.round(62 + (m - 0.5) * 20 + (b - 0.5) * 12)));
      img.data[idx + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);

    return {
      diffuse: finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 4 }),
      normal: buildNormalTextureFromHeight(heightMap, size, 1.5),
      roughness: buildRoughnessTextureFromHeight(heightMap, size, 0.84, 0.98),
    };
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
      this.drawAsphaltMarkings(ctx, size, isPrimary);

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

  private buildCharacterFabricPbrSet(): {
    diffuse: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
  } {
    const size = 256;
    const weaveNoise = generateTileableFbm(size, 14, 3, 919);
    const heightMap = new Float32Array(size * size);
    const { canvas, ctx } = createCanvas(size, size);
    const img = ctx.createImageData(size, size);

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const i = y * size + x;
        const n = weaveNoise[i] ?? 0.5;
        const warp = Math.sin(x * Math.PI * 0.5) * 0.5 + 0.5;
        const weft = Math.sin(y * Math.PI * 0.5) * 0.5 + 0.5;
        const weave = (x + y) % 2 === 0 ? warp : weft;
        heightMap[i] = weave * 0.55 + n * 0.45;
        const lum = Math.max(195, Math.min(250, Math.round(224 + (weave - 0.5) * 18 + (n - 0.5) * 16)));
        const idx = i * 4;
        img.data[idx] = lum;
        img.data[idx + 1] = lum;
        img.data[idx + 2] = Math.max(0, lum - 3);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      diffuse: finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 4 }),
      normal: buildNormalTextureFromHeight(heightMap, size, 1.4),
    };
  }

  private buildCharacterDenimPbrSet(): {
    diffuse: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
  } {
    const size = 256;
    const denimNoise = generateTileableFbm(size, 12, 3, 947);
    const heightMap = new Float32Array(size * size);
    const { canvas, ctx } = createCanvas(size, size);
    const img = ctx.createImageData(size, size);

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const i = y * size + x;
        const n = denimNoise[i] ?? 0.5;
        // Sergé diagonal typique du denim
        const twill = Math.sin(((x + y) / 4) * Math.PI) * 0.5 + 0.5;
        heightMap[i] = twill * 0.6 + n * 0.4;
        const idx = i * 4;
        img.data[idx] = Math.max(0, Math.min(255, Math.round(44 + twill * 18 + (n - 0.5) * 18)));
        img.data[idx + 1] = Math.max(0, Math.min(255, Math.round(62 + twill * 22 + (n - 0.5) * 20)));
        img.data[idx + 2] = Math.max(0, Math.min(255, Math.round(92 + twill * 28 + (n - 0.5) * 22)));
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      diffuse: finalizeTexture(canvas, { repeat: true, srgb: true, anisotropy: 4 }),
      normal: buildNormalTextureFromHeight(heightMap, size, 1.7),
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
    this.disposed = true;
    for (const tex of this.ownedTextures) {
      tex.dispose();
    }
    this.ownedTextures.length = 0;
    this.signCache.clear();
  }
}
