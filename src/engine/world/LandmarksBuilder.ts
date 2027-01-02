import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { InteriorId, LightingPreset, MapData, MapLandmark, MapMonument } from '../../shared/types';
import type { DisposableRegistry } from '../DisposableRegistry';
import type { LightingController } from './LightingController';
import type { ProceduralTextures } from './ProceduralTextures';
import { tryLoadCustomGlb } from './VehicleFactory';

export interface StaticCircleCollider {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

interface PortalVisual {
  readonly id: InteriorId;
  readonly ring: THREE.Mesh;
  readonly beam: THREE.Mesh;
  readonly signGroup: THREE.Group;
  readonly baseY: number;
}

function buildColoredBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  rotY = 0
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  if (rotY !== 0) {
    geo.rotateY(rotY);
  }
  geo.translate(x, y, z);
  paintGeometry(geo, colorHex);
  return geo;
}

function buildColoredCylinder(
  rt: number,
  rb: number,
  h: number,
  radialSegments: number,
  x: number,
  y: number,
  z: number,
  colorHex: number
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(rt, rb, h, radialSegments).toNonIndexed();
  geo.translate(x, y, z);
  paintGeometry(geo, colorHex);
  return geo;
}

function paintGeometry(geo: THREE.BufferGeometry, colorHex: number): void {
  const pos = geo.getAttribute('position');
  const count = pos.count;
  const col = new THREE.Color(colorHex);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function mergeStaticParts(
  parts: THREE.BufferGeometry[],
  material: THREE.Material,
  registry: DisposableRegistry,
  castShadow = true
): THREE.Mesh | null {
  if (parts.length === 0) {
    return null;
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) {
    p.dispose();
  }
  if (!merged) {
    return null;
  }
  merged.computeBoundingSphere();
  registry.trackGeometry(merged);
  const mesh = new THREE.Mesh(merged, material);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Construit les 4 lieux cultes visitables (Hôtel 2 Février, Garage 228, Maquis Plage du Mono,
 * Grand Marché Assigamé), les 2 monuments (Monument de l'Indépendance, Palais de Lomé)
 * ainsi que les 4 portails d'entrée 3D animés.
 */
export class LandmarksBuilder {
  public readonly group = new THREE.Group();
  public readonly colliders: StaticCircleCollider[] = [];

  private readonly portals: PortalVisual[] = [];
  private readonly animatedFlags: THREE.Mesh[] = [];
  private flameMesh: THREE.Mesh | null = null;
  private festoonMat: THREE.MeshStandardMaterial | null = null;

  constructor(
    mapData: MapData,
    textures: ProceduralTextures,
    lighting: LightingController,
    registry: DisposableRegistry
  ) {
    this.group.name = 'LomeLandmarks';

    const sharedOpaqueMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.78,
        metalness: 0.08,
      })
    );

    const sharedFlagMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: textures.togoFlag,
        roughness: 0.65,
        side: THREE.DoubleSide,
      })
    );

    for (const landmark of mapData.landmarks) {
      switch (landmark.id) {
        case 'hotel_2_fevrier':
          this.buildHotel2Fevrier(landmark, textures, lighting, sharedOpaqueMat, sharedFlagMat, registry);
          break;
        case 'garage_228':
          this.buildGarage228(landmark, textures, lighting, sharedOpaqueMat, registry);
          break;
        case 'maquis_mono':
          this.buildMaquisMono(landmark, textures, lighting, sharedOpaqueMat, registry);
          break;
        case 'grand_marche':
          this.buildGrandMarche(landmark, textures, lighting, sharedOpaqueMat, registry);
          break;
      }
      this.buildEntryPortal(landmark, textures, registry);
    }

    for (const monument of mapData.monuments) {
      if (monument.id === 'monument_independance' || monument.id === 'place_independance') {
        this.buildMonumentIndependance(monument, lighting, sharedOpaqueMat, sharedFlagMat, registry);
      } else if (monument.id === 'palais_de_lome') {
        this.buildPalaisDeLome(monument, lighting, sharedOpaqueMat, registry);
      }
    }
  }

  /**
   * Charge un modèle `.glb` Blender en enrichissement progressif pour un lieu culte ou monument,
   * active les ombres, enregistre les matériaux émissifs pour le mode nuit et masque les maillages procéduraux.
   */
  private attachLandmarksGlb(
    root: THREE.Group,
    url: string,
    scale: number,
    proceduralNodesToHide: ReadonlyArray<THREE.Object3D | null>,
    lighting: LightingController,
    registry: DisposableRegistry,
    onLoaded?: () => void
  ): void {
    let disposed = false;
    registry.trackCallback(() => {
      disposed = true;
    });

    const enhanceMat = (mat: THREE.Material): THREE.Material => {
      if (!(mat instanceof THREE.MeshStandardMaterial)) {
        return mat;
      }
      if (
        mat.name === 'headlight_emissive' ||
        mat.name === 'lamp_emissive' ||
        mat.name === 'flame_emissive' ||
        mat.name.includes('emissive') ||
        (mat.emissive.getHex() !== 0x000000 && mat.emissiveIntensity > 0.01)
      ) {
        const cloned = registry.trackMaterial(mat.clone());
        if (mat.name === 'flame_emissive') {
          cloned.emissive.set(0xf59e0b);
          lighting.registerEmissiveMaterial(cloned, 1.9);
        } else {
          if (cloned.emissive.getHex() === 0x000000) {
            cloned.emissive.set(0xfef08a);
          }
          lighting.registerEmissiveMaterial(cloned, 1.55);
        }
        return cloned;
      }
      if (mat.name === 'glass_tint') {
        const clonedGlass = registry.trackMaterial(mat.clone());
        clonedGlass.roughness = 0.14;
        clonedGlass.metalness = 0.55;
        clonedGlass.envMapIntensity = 1.45;
        return clonedGlass;
      }
      return mat;
    };

    void tryLoadCustomGlb(url).then((template) => {
      if (!template || disposed) {
        return;
      }
      const glbScene = template.clone(true);
      glbScene.scale.setScalar(scale);
      glbScene.rotation.y = 0;

      glbScene.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          node.castShadow = true;
          node.receiveShadow = true;
          const origMat = node.material;
          if (Array.isArray(origMat)) {
            node.material = origMat.map((m) => (m instanceof THREE.Material ? enhanceMat(m) : m));
          } else if (origMat instanceof THREE.Material) {
            node.material = enhanceMat(origMat);
          }
        }
      });

      for (const proc of proceduralNodesToHide) {
        if (proc) {
          proc.visible = false;
        }
      }

      onLoaded?.();
      root.add(glbScene);
    });
  }

  private addFlagMast(
    parent: THREE.Group,
    x: number,
    z: number,
    height: number,
    flagMat: THREE.Material,
    registry: DisposableRegistry
  ): void {
    const poleGeo = registry.trackGeometry(new THREE.CylinderGeometry(0.08, 0.11, height, 6));
    const poleMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.7, roughness: 0.3 })
    );
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.set(x, height * 0.5, z);
    parent.add(pole);

    const flagGeo = registry.trackGeometry(new THREE.PlaneGeometry(3.4, 2.1, 4, 1));
    flagGeo.translate(1.7, 0, 0);
    const flag = new THREE.Mesh(flagGeo, flagMat);
    flag.position.set(x, height - 1.15, z);
    parent.add(flag);
    this.animatedFlags.push(flag);
  }

  private buildHotel2Fevrier(
    lm: MapLandmark,
    textures: ProceduralTextures,
    lighting: LightingController,
    opaqueMat: THREE.Material,
    flagMat: THREE.Material,
    registry: DisposableRegistry
  ): void {
    const root = new THREE.Group();
    root.position.set(lm.position[0], 0, lm.position[1]);
    root.rotation.y = lm.rotationY;

    // Podium monumental blanc & crème + ailes latérales + couronne sommitale fusionnés
    const parts: THREE.BufferGeometry[] = [
      // Parvis surélevé marbré
      buildColoredBox(58, 1.2, 48, 0, 0.6, 0, 0xe8dfd1),
      // Podium bas (2 étages)
      buildColoredBox(46, 9, 34, 0, 5.7, 0, 0xf8fafc),
      // Auvent d'entrée VIP doré
      buildColoredBox(16, 1.4, 8, 0, 5.4, 20, 0xca8a04),
      // Piliers portique
      buildColoredBox(1.2, 5.2, 1.2, -6.5, 2.6, 23, 0xf1f5f9),
      buildColoredBox(1.2, 5.2, 1.2, 6.5, 2.6, 23, 0xf1f5f9),
      // Noyaux béton latéraux blancs de la tour (36 étages ~95m)
      buildColoredBox(5.5, 92, 16, -13.5, 47, 0, 0xf8fafc),
      buildColoredBox(5.5, 92, 16, 13.5, 47, 0, 0xf8fafc),
      // Couronne panoramique & terrasse sommitale
      buildColoredBox(30, 5.5, 20, 0, 94.5, 0, 0xe2e8f0),
      buildColoredBox(18, 4.5, 13, 0, 99.5, 0, 0xca8a04),
      // Flèche / antenne emblématique
      buildColoredCylinder(0.25, 0.7, 14, 6, 0, 108, 0, 0xf8fafc),
    ];

    const structMesh = mergeStaticParts(parts, opaqueMat, registry, true);
    if (structMesh) {
      root.add(structMesh);
    }

    // Corps principal vitré de la tour (~88 m de hauteur au-dessus du podium) avec fenêtres nocturnes !
    const towerGlassGeo = registry.trackGeometry(new THREE.BoxGeometry(23.5, 84, 15.6));
    const uvs = towerGlassGeo.getAttribute('uv');
    for (let i = 0; i < uvs.count; i += 1) {
      uvs.setXY(i, uvs.getX(i) * 3.2, uvs.getY(i) * 7.5);
    }
    const towerGlassMat = lighting.registerEmissiveMaterial(
      registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: textures.hotel2FevrierDiffuse,
          emissiveMap: textures.hotel2FevrierEmissive,
          emissive: new THREE.Color(0xfcd34d),
          emissiveIntensity: 0.08,
          roughness: 0.25,
          metalness: 0.45,
        })
      ),
      1.35
    );
    const towerGlass = new THREE.Mesh(towerGlassGeo, towerGlassMat);
    towerGlass.position.set(0, 51, 0);
    towerGlass.castShadow = true;
    towerGlass.receiveShadow = true;
    root.add(towerGlass);

    // Enseigne lumineuse "2 FÉVRIER" en façade et au sommet
    const signTex = textures.getSignTexture('HÔTEL 2 FÉVRIER', 'LOMÉ • 5 ÉTOILES', '#FACC15', '#0B132B');
    const signMat = lighting.registerEmissiveMaterial(
      registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: signTex,
          emissiveMap: signTex,
          emissive: new THREE.Color(0xffdfa0),
          emissiveIntensity: 0.5,
          roughness: 0.3,
        })
      ),
      1.2
    );
    const crownSign = new THREE.Mesh(registry.trackGeometry(new THREE.PlaneGeometry(18, 4.8)), signMat);
    crownSign.position.set(0, 94.5, 10.2);
    root.add(crownSign);

    const crownSignBack = crownSign.clone();
    crownSignBack.position.set(0, 94.5, -10.2);
    crownSignBack.rotation.y = Math.PI;
    root.add(crownSignBack);

    const canopySign = new THREE.Mesh(registry.trackGeometry(new THREE.PlaneGeometry(11, 2.8)), signMat);
    canopySign.position.set(0, 7.6, 20.4);
    root.add(canopySign);

    // Enrichissement progressif avec le modèle Blender ultra-détaillé de l'Hôtel 2 Février
    this.attachLandmarksGlb(
      root,
      '/models/hotel_2_fevrier.glb',
      1.0,
      [structMesh, towerGlass, crownSign, crownSignBack, canopySign],
      lighting,
      registry
    );

    // Rangée protocolaire de mâts avec drapeaux du Togo
    for (const fx of [-16, -9, 9, 16]) {
      this.addFlagMast(root, fx, 27, 11.5, flagMat, registry);
    }

    this.group.add(root);
    this.colliders.push({
      id: lm.id,
      x: lm.position[0],
      z: lm.position[1],
      radius: 26,
    });
  }

  private buildGarage228(
    lm: MapLandmark,
    textures: ProceduralTextures,
    lighting: LightingController,
    opaqueMat: THREE.Material,
    registry: DisposableRegistry
  ): void {
    const root = new THREE.Group();
    root.position.set(lm.position[0], 0, lm.position[1]);
    root.rotation.y = lm.rotationY;

    const parts: THREE.BufferGeometry[] = [
      // Dalle béton atelier
      buildColoredBox(26, 0.5, 22, 0, 0.25, 0, 0x334155),
      // Corps principal atelier moderne gris anthracite & rouge
      buildColoredBox(20, 7.8, 13, 0, 4.15, -2.5, 0x1e293b),
      // Bandeau rouge vif et jaune 228
      buildColoredBox(21.2, 1.5, 14.2, 0, 8.2, -2.5, 0xdc2626),
      buildColoredBox(21.5, 0.5, 14.5, 0, 7.1, -2.5, 0xfacc15),
      // Grand auvent avant abritant la vitrine motos
      buildColoredBox(22, 0.7, 8, 0, 5.6, 7.2, 0xb91c1c),
      // Piliers jaunes de l'auvent
      buildColoredBox(0.7, 5.4, 0.7, -9.8, 2.7, 10.6, 0xfacc15),
      buildColoredBox(0.7, 5.4, 0.7, 0, 2.7, 10.6, 0xfacc15),
      buildColoredBox(0.7, 5.4, 0.7, 9.8, 2.7, 10.6, 0xfacc15),
      // Baies de garage métalliques ouvertes (encadrements)
      buildColoredBox(5.4, 4.2, 0.4, -5.2, 2.3, 4.1, 0x0f172a),
      buildColoredBox(5.4, 4.2, 0.4, 5.2, 2.3, 4.1, 0x0f172a),
      // Piles de pneus déco sur le côté
      buildColoredCylinder(0.7, 0.7, 2.2, 10, -11.5, 1.1, 4.5, 0x111827),
      buildColoredCylinder(0.65, 0.65, 1.6, 10, -11.5, 0.8, 6.2, 0x18181b),
      // 2 motos stylisées en vitrine sous l'auvent (silhouettes rapides)
      buildColoredBox(0.8, 0.9, 2.1, -4.5, 0.9, 7.5, 0xfacc15, 0.35),
      buildColoredBox(0.8, 0.9, 2.1, 4.5, 0.9, 7.5, 0xdc2626, -0.35),
    ];

    const mesh = mergeStaticParts(parts, opaqueMat, registry, true);
    if (mesh) {
      root.add(mesh);
    }

    // Enseigne néon 228 MOTO LAB
    const signTex = textures.getSignTexture('228 MOTO LAB', 'GARAGE • TURBO • PEINTURE', '#FACC15', '#991B1B');
    const neonMat = lighting.registerEmissiveMaterial(
      registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: signTex,
          emissiveMap: signTex,
          emissive: new THREE.Color(0xffc940),
          emissiveIntensity: 0.65,
          roughness: 0.25,
        })
      ),
      1.35
    );
    const sign = new THREE.Mesh(registry.trackGeometry(new THREE.PlaneGeometry(14, 3.6)), neonMat);
    sign.position.set(0, 7.7, 11.3);
    root.add(sign);

    this.attachLandmarksGlb(
      root,
      '/models/garage_228.glb',
      1.0,
      [mesh],
      lighting,
      registry,
      () => {
        // Cale l'enseigne lumineuse 228 MOTO LAB au ras du bandeau avant du modèle Blender
        sign.position.set(0, 7.6, 8.2);
      }
    );

    this.group.add(root);
    this.colliders.push({
      id: lm.id,
      x: lm.position[0],
      z: lm.position[1],
      radius: 12,
    });
  }

  private buildMaquisMono(
    lm: MapLandmark,
    textures: ProceduralTextures,
    lighting: LightingController,
    opaqueMat: THREE.Material,
    registry: DisposableRegistry
  ): void {
    const root = new THREE.Group();
    root.position.set(lm.position[0], 0, lm.position[1]);
    root.rotation.y = lm.rotationY;

    const parts: THREE.BufferGeometry[] = [
      // Terrasse bois sur pilotis bas
      buildColoredBox(24, 0.7, 18, 0, 0.35, 0, 0x8c5630),
      // Piliers bois de la grande paillote
      buildColoredCylinder(0.28, 0.34, 5.2, 7, -9.5, 2.9, -6.5, 0x5c361c),
      buildColoredCylinder(0.28, 0.34, 5.2, 7, 9.5, 2.9, -6.5, 0x5c361c),
      buildColoredCylinder(0.28, 0.34, 5.2, 7, -9.5, 2.9, 6.5, 0x5c361c),
      buildColoredCylinder(0.28, 0.34, 5.2, 7, 9.5, 2.9, 6.5, 0x5c361c),
      // Comptoir bar / grillades central
      buildColoredBox(9, 1.3, 2.2, 0, 1.3, -4.2, 0x6b3e22),
      // Grand toit de chaume conique/pyramidal tropical
      buildColoredCylinder(1.2, 16.5, 5.6, 8, 0, 8.1, 0, 0xc2954b),
      // Tables & parasols côté plage
      buildColoredCylinder(1.6, 1.6, 0.14, 8, -7, 1.45, 11.5, 0x15803d),
      buildColoredCylinder(0.1, 0.1, 2.8, 6, -7, 2.2, 11.5, 0x78350f),
      buildColoredCylinder(0.2, 2.6, 0.9, 8, -7, 3.8, 11.5, 0xfacc15),
      buildColoredCylinder(1.6, 1.6, 0.14, 8, 7, 1.45, 11.5, 0x15803d),
      buildColoredCylinder(0.1, 0.1, 2.8, 6, 7, 2.2, 11.5, 0x78350f),
      buildColoredCylinder(0.2, 2.6, 0.9, 8, 7, 3.8, 11.5, 0xea580c),
    ];

    const mesh = mergeStaticParts(parts, opaqueMat, registry, true);
    if (mesh) {
      root.add(mesh);
    }

    // Guirlandes lumineuses chaudes autour de la paillote (1 seul geometry fusionné!)
    const bulbGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 16; i += 1) {
      const a = (i / 16) * Math.PI * 2;
      const g = new THREE.SphereGeometry(0.22, 6, 5).toNonIndexed();
      g.translate(Math.cos(a) * 11.2, 5.3 + Math.sin(i * 1.4) * 0.25, Math.sin(a) * 8.2);
      bulbGeos.push(g);
    }
    const bulbsMerged = mergeGeometries(bulbGeos, false);
    for (const bg of bulbGeos) {
      bg.dispose();
    }
    let bulbsMesh: THREE.Mesh | null = null;
    if (bulbsMerged) {
      registry.trackGeometry(bulbsMerged);
      this.festoonMat = lighting.registerEmissiveMaterial(
        registry.trackMaterial(
          new THREE.MeshStandardMaterial({
            color: 0xfef08a,
            emissive: new THREE.Color(0xf59e0b),
            emissiveIntensity: 0.7,
            roughness: 0.3,
          })
        ),
        1.6
      );
      bulbsMesh = new THREE.Mesh(bulbsMerged, this.festoonMat);
      root.add(bulbsMesh);
    }

    // Panneau Maquis
    const signTex = textures.getSignTexture('MAQUIS DU MONO', 'PLAGE • RADIO • TENUES', '#4ADE80', '#14532D');
    const signMat = lighting.registerEmissiveMaterial(
      registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: signTex,
          emissiveMap: signTex,
          emissive: new THREE.Color(0x86efac),
          emissiveIntensity: 0.55,
          roughness: 0.35,
        })
      ),
      1.15
    );
    const sign = new THREE.Mesh(registry.trackGeometry(new THREE.PlaneGeometry(10.5, 2.8)), signMat);
    sign.position.set(0, 6.2, 9.6);
    root.add(sign);

    this.attachLandmarksGlb(
      root,
      '/models/maquis_mono.glb',
      1.0,
      [mesh],
      lighting,
      registry,
      () => {
        // Ajuste les guirlandes lumineuses et l'enseigne à l'emprise 18×14 m de la paillote Blender
        if (bulbsMesh) {
          bulbsMesh.scale.set(0.76, 0.72, 0.82);
        }
        sign.position.set(0, 5.1, 7.35);
      }
    );

    this.group.add(root);
    this.colliders.push({
      id: lm.id,
      x: lm.position[0],
      z: lm.position[1],
      radius: 14,
    });
  }

  private buildGrandMarche(
    lm: MapLandmark,
    textures: ProceduralTextures,
    lighting: LightingController,
    opaqueMat: THREE.Material,
    registry: DisposableRegistry
  ): void {
    const root = new THREE.Group();
    root.position.set(lm.position[0], 0, lm.position[1]);
    root.rotation.y = lm.rotationY;

    const parts: THREE.BufferGeometry[] = [
      // Esplanade pavée du marché
      buildColoredBox(38, 0.5, 32, 0, 0.25, 0, 0xd6c7b2),
      // Pavillon central d'Assigamé (ocre chaud & arches)
      buildColoredBox(24, 9.5, 18, 0, 5.0, 0, 0xf3d5a5),
      buildColoredBox(25.5, 1.4, 19.5, 0, 10.2, 0, 0xea580c),
      buildColoredBox(16, 3.2, 11, 0, 12.2, 0, 0xb45309),
      // Étals périphériques bois
      buildColoredBox(4.2, 1.1, 2.4, -14.5, 0.8, -8, 0x78350f),
      buildColoredBox(4.2, 1.1, 2.4, -14.5, 0.8, 0, 0x78350f),
      buildColoredBox(4.2, 1.1, 2.4, -14.5, 0.8, 8, 0x78350f),
      buildColoredBox(4.2, 1.1, 2.4, 14.5, 0.8, -8, 0x78350f),
      buildColoredBox(4.2, 1.1, 2.4, 14.5, 0.8, 0, 0x78350f),
      buildColoredBox(4.2, 1.1, 2.4, 14.5, 0.8, 8, 0x78350f),
    ];

    const mesh = mergeStaticParts(parts, opaqueMat, registry, true);
    if (mesh) {
      root.add(mesh);
    }

    // Parasols & auvents en tissu Pagne Wax vibrant (1 seul mesh fusionné avec textures.pagneWax!)
    const canopyGeos: THREE.BufferGeometry[] = [];
    const stallCoords: Array<[number, number]> = [
      [-14.5, -8],
      [-14.5, 0],
      [-14.5, 8],
      [14.5, -8],
      [14.5, 0],
      [14.5, 8],
      [-7, 12.5],
      [7, 12.5],
    ];
    for (const [sx, sz] of stallCoords) {
      const c = new THREE.ConeGeometry(2.8, 1.3, 4).toNonIndexed();
      c.rotateY(Math.PI / 4);
      c.translate(sx, 3.6, sz);
      canopyGeos.push(c);
    }
    const mergedCanopies = mergeGeometries(canopyGeos, false);
    for (const cg of canopyGeos) {
      cg.dispose();
    }
    let canopyMesh: THREE.Mesh | null = null;
    if (mergedCanopies) {
      registry.trackGeometry(mergedCanopies);
      const waxMat = registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: textures.pagneWax,
          roughness: 0.72,
          side: THREE.DoubleSide,
        })
      );
      canopyMesh = new THREE.Mesh(mergedCanopies, waxMat);
      canopyMesh.castShadow = true;
      root.add(canopyMesh);
    }

    // Enseigne Grand Marché Assigamé
    const signTex = textures.getSignTexture('GRAND MARCHÉ', 'ASSIGAMÉ • EXPRESS 228', '#FACC15', '#9A3412');
    const signMat = lighting.registerEmissiveMaterial(
      registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: signTex,
          emissiveMap: signTex,
          emissive: new THREE.Color(0xfdba74),
          emissiveIntensity: 0.55,
          roughness: 0.35,
        })
      ),
      1.15
    );
    const sign = new THREE.Mesh(registry.trackGeometry(new THREE.PlaneGeometry(13, 3.2)), signMat);
    sign.position.set(0, 10.2, 10.1);
    root.add(sign);

    this.attachLandmarksGlb(
      root,
      '/models/grand_marche.glb',
      1.0,
      [mesh, canopyMesh],
      lighting,
      registry,
      () => {
        // Place l'enseigne en façade du pavillon Blender (emprise Z = ±13 m)
        sign.position.set(0, 10.6, 13.3);
      }
    );

    this.group.add(root);
    this.colliders.push({
      id: lm.id,
      x: lm.position[0],
      z: lm.position[1],
      radius: 19,
    });
  }

  private buildMonumentIndependance(
    mon: MapMonument,
    lighting: LightingController,
    opaqueMat: THREE.Material,
    flagMat: THREE.Material,
    registry: DisposableRegistry
  ): void {
    const root = new THREE.Group();
    root.position.set(mon.position[0], 0, mon.position[1]);
    root.rotation.y = mon.rotationY;

    const parts: THREE.BufferGeometry[] = [
      // Grande esplanade circulaire à gradins
      buildColoredCylinder(34, 36, 0.45, 28, 0, 0.22, 0, 0xe7dec8),
      buildColoredCylinder(18, 20, 1.0, 20, 0, 0.85, 0, 0xf8fafc),
      // Socle monumental central
      buildColoredCylinder(9, 10.5, 2.2, 12, 0, 2.2, 0, 0xf1f5f9),
      // 4 arches/contreforts emblématiques entourant l'obélisque
      buildColoredBox(1.8, 17, 4.2, 6.2, 11.2, 0, 0xf8fafc),
      buildColoredBox(1.8, 17, 4.2, -6.2, 11.2, 0, 0xf8fafc),
      buildColoredBox(4.2, 17, 1.8, 0, 11.2, 6.2, 0xf8fafc),
      buildColoredBox(4.2, 17, 1.8, 0, 11.2, -6.2, 0xf8fafc),
      // Couronne supérieure dorée liant les arches
      buildColoredCylinder(7.6, 7.6, 1.6, 16, 0, 19.6, 0, 0xca8a04),
      // Obélisque central blanc & or s'élançant vers le ciel
      buildColoredCylinder(1.1, 3.0, 26, 4, 0, 16, 0, 0xf8fafc),
      buildColoredCylinder(0.2, 1.3, 4.5, 4, 0, 31.2, 0, 0xfacc15),
    ];

    // Colonnes décoratives et palmiers en pourtour de l'esplanade
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const r = 27.5;
      const px = Math.cos(a) * r;
      const pz = Math.sin(a) * r;
      parts.push(
        buildColoredCylinder(0.22, 0.32, 6.2, 6, px, 3.3, pz, 0x7c5434),
        buildColoredCylinder(0.4, 2.5, 1.6, 7, px, 6.9, pz, 0x227337)
      );
    }

    const mesh = mergeStaticParts(parts, opaqueMat, registry, true);
    if (mesh) {
      root.add(mesh);
    }

    // Flamme / Halo doré central au sommet de l'obélisque
    const flameGeo = registry.trackGeometry(new THREE.OctahedronGeometry(1.65, 1));
    const flameMat = lighting.registerEmissiveMaterial(
      registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          color: 0xfef08a,
          emissive: new THREE.Color(0xf59e0b),
          emissiveIntensity: 1.2,
          roughness: 0.2,
        })
      ),
      1.8
    );
    this.flameMesh = new THREE.Mesh(flameGeo, flameMat);
    this.flameMesh.position.set(0, 34.4, 0);
    root.add(this.flameMesh);

    // Enrichissement progressif avec le Monument de l'Indépendance sculpté via Sculta (.glb)
    let monumentDisposed = false;
    registry.trackCallback(() => {
      monumentDisposed = true;
    });
    void tryLoadCustomGlb('/models/monument_independance.glb').then((template) => {
      if (!template || monumentDisposed) {
        return;
      }
      const glbMonument = template.clone(true);
      glbMonument.scale.setScalar(1.38);
      glbMonument.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          node.castShadow = true;
          node.receiveShadow = true;
          const mat = node.material;
          if (mat instanceof THREE.MeshStandardMaterial) {
            if (mat.name === 'flame_emissive') {
              const clonedFlame = registry.trackMaterial(mat.clone());
              clonedFlame.emissive.set(0xf59e0b);
              clonedFlame.emissiveIntensity = 1.25;
              lighting.registerEmissiveMaterial(clonedFlame, 1.9);
              node.material = clonedFlame;
            } else if (mat.name === 'lamp_emissive') {
              const clonedLamp = registry.trackMaterial(mat.clone());
              clonedLamp.emissive.set(0xfef08a);
              clonedLamp.emissiveIntensity = 0.25;
              lighting.registerEmissiveMaterial(clonedLamp, 1.6);
              node.material = clonedLamp;
            }
          }
        }
      });
      if (mesh) {
        mesh.visible = false;
      }
      if (this.flameMesh) {
        this.flameMesh.visible = false;
      }
      root.add(glbMonument);
    });

    // 4 drapeaux du Togo encadrant la Place de l'Indépendance
    for (let i = 0; i < 4; i += 1) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      this.addFlagMast(root, Math.cos(a) * 16.5, Math.sin(a) * 16.5, 12.5, flagMat, registry);
    }

    this.group.add(root);
    this.colliders.push({
      id: mon.id,
      x: mon.position[0],
      z: mon.position[1],
      radius: 13.5,
    });
  }

  private buildPalaisDeLome(
    mon: MapMonument,
    lighting: LightingController,
    opaqueMat: THREE.Material,
    registry: DisposableRegistry
  ): void {
    const root = new THREE.Group();
    root.position.set(mon.position[0], 0, mon.position[1]);
    root.rotation.y = mon.rotationY;

    const parts: THREE.BufferGeometry[] = [
      // Pelouse / parc royal
      buildColoredBox(62, 0.3, 46, 0, 0.15, 0, 0x2e7d32),
      // Terrasses blanches + grand escalier d'honneur
      buildColoredBox(44, 1.4, 24, 0, 0.85, 0, 0xf1f5f9),
      buildColoredBox(12, 1.2, 6, 0, 0.65, 14, 0xe2e8f0),
      // Corps principal colonial blanc à deux niveaux
      buildColoredBox(38, 10.5, 17, 0, 6.7, 0, 0xf8fafc),
      // Ailes symétriques
      buildColoredBox(11, 11.5, 21, -18, 7.2, 1, 0xf8fafc),
      buildColoredBox(11, 11.5, 21, 18, 7.2, 1, 0xf8fafc),
      // Toiture terracotta majestueuse
      buildColoredCylinder(1.5, 19, 4.8, 4, 0, 14.3, 0, 0xb4532a),
      buildColoredBox(48, 1.6, 22, 0, 12.6, 0.5, 0xa84824),
    ];

    // Colonnades blanches en façade Sud & Nord
    for (let cx = -13; cx <= 13; cx += 3.25) {
      parts.push(
        buildColoredCylinder(0.32, 0.36, 9.6, 6, cx, 6.3, 9.6, 0xffffff),
        buildColoredCylinder(0.32, 0.36, 9.6, 6, cx, 6.3, -9.6, 0xffffff)
      );
    }

    const mesh = mergeStaticParts(parts, opaqueMat, registry, true);
    if (mesh) {
      root.add(mesh);
    }

    this.attachLandmarksGlb(root, '/models/palais_de_lome.glb', 1.0, [mesh], lighting, registry);

    this.group.add(root);
    this.colliders.push({
      id: mon.id,
      x: mon.position[0],
      z: mon.position[1],
      radius: 25,
    });
  }

  private buildEntryPortal(
    lm: MapLandmark,
    textures: ProceduralTextures,
    registry: DisposableRegistry
  ): void {
    const [ex, ez] = lm.entrancePosition;
    const accent = new THREE.Color(lm.accentColor);

    const portalGroup = new THREE.Group();
    portalGroup.position.set(ex, 0, ez);

    // Anneau lumineux posé bien à plat sur le sol (rotation.x = PI/2, y = 0.08)
    const ringGeo = registry.trackGeometry(new THREE.TorusGeometry(3.2, 0.22, 10, 32));
    const ringMat = registry.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.92,
      })
    );
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.08;
    portalGroup.add(ring);

    // Disque intérieur subtil au ras du sol
    const discGeo = registry.trackGeometry(new THREE.CircleGeometry(2.9, 24));
    discGeo.rotateX(-Math.PI / 2);
    const discMat = registry.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.18,
        depthWrite: false,
      })
    );
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.position.y = 0.05;
    portalGroup.add(disc);

    // Faisceau lumineux vertical très doux (compact et subtil pour ne jamais gêner la vue)
    const beamGeo = registry.trackGeometry(new THREE.CylinderGeometry(2.5, 2.9, 6.0, 18, 1, true));
    beamGeo.translate(0, 3.0, 0);
    const beamMat = registry.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.09,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const beam = new THREE.Mesh(beamGeo, beamMat);
    portalGroup.add(beam);

    // Panneau flottant lisible des deux côtés (2 faces FrontSide dos à dos : jamais de texte inversé)
    const signGroup = new THREE.Group();
    const baseY = 6.0;
    signGroup.position.set(0, baseY, 0);
    const tex = textures.getSignTexture(lm.name, 'ENTRER [E]', lm.accentColor, '#0F172A');
    const signMat = registry.trackMaterial(
      new THREE.MeshBasicMaterial({
        map: tex,
        side: THREE.FrontSide,
      })
    );
    const signGeo = registry.trackGeometry(new THREE.PlaneGeometry(4.6, 1.4));
    const signFront = new THREE.Mesh(signGeo, signMat);
    signFront.position.z = 0.03;
    const signBack = new THREE.Mesh(signGeo, signMat);
    signBack.position.z = -0.03;
    signBack.rotation.y = Math.PI;
    signGroup.add(signFront, signBack);
    portalGroup.add(signGroup);

    this.group.add(portalGroup);
    this.portals.push({
      id: lm.id,
      ring,
      beam,
      signGroup,
      baseY,
    });
  }

  public update(_dt: number, elapsedSec: number, lighting: LightingPreset): void {
    // Ondulation douce des drapeaux togolais
    for (let i = 0; i < this.animatedFlags.length; i += 1) {
      const flag = this.animatedFlags[i];
      if (!flag) {
        continue;
      }
      flag.rotation.y = Math.sin(elapsedSec * 2.4 + i * 0.9) * 0.22;
    }

    // Animation de la flamme du Monument de l'Indépendance
    if (this.flameMesh) {
      this.flameMesh.rotation.y = elapsedSec * 1.1;
      const pulse = 1 + Math.sin(elapsedSec * 4.2) * 0.12;
      this.flameMesh.scale.set(pulse, 1.15 + Math.cos(elapsedSec * 3.5) * 0.12, pulse);
    }

    // Animation des 4 portails d'entrée (anneau plat + pulsation douce + faisceau discret)
    const beamBoost = lighting === 'night' ? 0.16 : 0.12;
    for (let i = 0; i < this.portals.length; i += 1) {
      const p = this.portals[i];
      if (!p) {
        continue;
      }
      p.ring.rotation.z = elapsedSec * 0.7 + i;
      const scalePulse = 1 + Math.sin(elapsedSec * 2.8 + i) * 0.045;
      p.ring.scale.setScalar(scalePulse);
      p.signGroup.position.y = p.baseY + Math.sin(elapsedSec * 2.2 + i) * 0.35;
      p.signGroup.rotation.y = elapsedSec * 0.55 + i * 0.7;

      const mat = p.beam.material;
      if (mat instanceof THREE.MeshBasicMaterial) {
        mat.opacity = beamBoost + Math.sin(elapsedSec * 3.0 + i) * 0.02;
      }
    }
  }
}
