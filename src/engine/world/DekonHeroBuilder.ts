import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { DisposableRegistry } from '../DisposableRegistry';
import type { SpatialGrid } from '../sim/SpatialGrid';
import type { LightingController } from './LightingController';
import type { ProceduralTextures } from './ProceduralTextures';
import { loadTrafficVehicleGeometries } from './VehicleFactory';

export const DEKON_CENTER_X = 1060.0;
export const DEKON_CENTER_Z = -883.8;
const DEKON_ISLAND_RADIUS = 14.0;
const DEKON_ISLAND_COLLIDER_RADIUS = 14.5;
const DEKON_ISLAND_COLLIDER_ID = 'dekon_roundabout_island';

const PARKED_ZEM_COUNT = 8;
const SIGNAL_CYCLE_SEC = 12.0;

function paintGeo(geo: THREE.BufferGeometry, colorHex: number): THREE.BufferGeometry {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  if (nonIndexed !== geo) {
    geo.dispose();
  }
  const pos = nonIndexed.getAttribute('position');
  const col = new THREE.Color(colorHex);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 1) {
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  nonIndexed.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return nonIndexed;
}

function makeBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  rotY = 0
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  if (rotY !== 0) {
    geo.rotateY(rotY);
  }
  geo.translate(x, y, z);
  return paintGeo(geo, colorHex);
}

function makeCylinder(
  rt: number,
  rb: number,
  h: number,
  segs: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  rotX = 0,
  rotZ = 0
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(rt, rb, h, segs);
  if (rotX !== 0) geo.rotateX(rotX);
  if (rotZ !== 0) geo.rotateZ(rotZ);
  geo.translate(x, y, z);
  return paintGeo(geo, colorHex);
}

function makeSphere(
  r: number,
  wSegs: number,
  hSegs: number,
  x: number,
  y: number,
  z: number,
  scaleX: number,
  scaleY: number,
  scaleZ: number,
  colorHex: number
): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(r, wSegs, hSegs);
  geo.scale(scaleX, scaleY, scaleZ);
  geo.translate(x, y, z);
  return paintGeo(geo, colorHex);
}

interface TrafficSignalSpec {
  readonly baseX: number;
  readonly baseZ: number;
  readonly armDirX: number;
  readonly armDirZ: number;
  readonly axis: 'ns' | 'ew';
}

/**
 * Aménagement héroïque du Carrefour de Dékon (`1060.0, -883.8`, ~9 DC max, zéro blocage chaussée) :
 * - Terre-plein central paysager (r = 14 m, bordure blanc/rouge, 6 palmiers, 5 flamboyants rouges, mât drapeau togolais)
 * - 4 passages piétons zébrés aux entrées exactes N/S/O/E (1 mesh fusionné)
 * - 4 feux tricolores sur potences métalliques avec cycle vert/orange/rouge alterné en temps réel
 * - Trottoirs dallés béton continus reliant les 4 angles
 * - Poteaux électriques + câbles aériens en chaînette (`THREE.LineSegments`)
 * - 2 panneaux publicitaires 4×3 + 4 kiosques mobiles jaunes/bleus + 8 motos Zem garées (`zem125.glb`)
 */
export class DekonHeroBuilder {
  public readonly group = new THREE.Group();

  private readonly spatialGrid: SpatialGrid;
  private readonly animatedFlag: THREE.Mesh;
  private readonly signalLightsInst: THREE.InstancedMesh;
  private readonly parkedZemBodyInst: THREE.InstancedMesh;
  private readonly parkedZemDetailInst: THREE.InstancedMesh;

  private readonly signalColors = {
    redOn: new THREE.Color(0xff3b30),
    redOff: new THREE.Color(0x2d0d0d),
    amberOn: new THREE.Color(0xffaa00),
    amberOff: new THREE.Color(0x2b1e06),
    greenOn: new THREE.Color(0x22e560),
    greenOff: new THREE.Color(0x0b2614),
  };

  private lastSignalStateKey = '';
  private disposed = false;

  constructor(
    textures: ProceduralTextures,
    lighting: LightingController,
    spatialGrid: SpatialGrid,
    registry: DisposableRegistry
  ) {
    this.group.name = 'DekonHeroIntersection';
    this.spatialGrid = spatialGrid;

    registry.trackCallback(() => {
      this.dispose();
    });

    // Collider du terre-plein central dans SpatialGrid
    this.spatialGrid.addStaticCircle({
      id: DEKON_ISLAND_COLLIDER_ID,
      x: DEKON_CENTER_X,
      z: DEKON_CENTER_Z,
      radius: DEKON_ISLAND_COLLIDER_RADIUS,
    });

    const structParts: THREE.BufferGeometry[] = [];

    // ==================== 1. TERRE-PLEIN CENTRAL PAYSAGER ====================
    this.appendCentralIslandParts(structParts);

    // ==================== 2. 4 FEUX TRICOLORES SUR POTENCES ====================
    const signalSpecs: readonly TrafficSignalSpec[] = [
      // Entrée Nord (1055, -922) : poteau sur trottoir NW, potence au-dessus de la voie Nord
      { baseX: 1041.5, baseZ: -916.5, armDirX: 1, armDirZ: 0, axis: 'ns' },
      // Entrée Sud (1068, -845) : poteau sur trottoir SE, potence au-dessus de la voie Sud
      { baseX: 1081.5, baseZ: -850.5, armDirX: -1, armDirZ: 0, axis: 'ns' },
      // Entrée Ouest (1016, -880) : poteau sur trottoir SW, potence au-dessus de la voie Ouest
      { baseX: 1023.5, baseZ: -866.5, armDirX: 0, armDirZ: -1, axis: 'ew' },
      // Entrée Est (1103, -882) : poteau sur trottoir NE, potence au-dessus de la voie Est
      { baseX: 1096.5, baseZ: -898.5, armDirX: 0, armDirZ: 1, axis: 'ew' },
    ];
    const lightPositions = this.appendTrafficSignalStructures(structParts, signalSpecs);

    // ==================== 3. POTEAUX ÉLECTRIQUES + CÂBLES EN CHAÎNETTE ====================
    const poles: ReadonlyArray<[number, number]> = [
      [1032, -914],
      [1088, -914],
      [1092, -898],
      [1092, -862],
      [1088, -852],
      [1032, -852],
      [1026, -864],
      [1026, -898],
    ];
    this.appendUtilityPoles(structParts, poles);
    this.buildPowerLines(poles, registry);

    // ==================== 4. 4 KIOSQUES MOBILES JAUNES / BLEUS ====================
    this.appendMobileKiosks(structParts);

    // ==================== 5. 2 PANNEAUX PUBLICITAIRES 4×3 ====================
    this.appendBillboards(structParts, textures, lighting, registry);

    // Montage de l'unique mesh structurel opaque fusionné (1 DC !)
    const mergedStruct = mergeGeometries(structParts, false);
    for (const p of structParts) {
      p.dispose();
    }
    if (mergedStruct) {
      mergedStruct.computeBoundingSphere();
      registry.trackGeometry(mergedStruct);
      const structMat = registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.78,
          metalness: 0.12,
        })
      );
      const structMesh = new THREE.Mesh(mergedStruct, structMat);
      structMesh.name = 'DekonHeroStructures';
      structMesh.castShadow = true;
      structMesh.receiveShadow = true;
      this.group.add(structMesh);
    }

    // ==================== 6. DRAPEAU TOGOLAIS AU CENTRE ====================
    const flagGeo = registry.trackGeometry(new THREE.PlaneGeometry(3.6, 2.2, 4, 1));
    flagGeo.translate(1.8, 0, 0);
    const flagMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: textures.togoFlag,
        roughness: 0.62,
        side: THREE.DoubleSide,
      })
    );
    this.animatedFlag = new THREE.Mesh(flagGeo, flagMat);
    this.animatedFlag.position.set(DEKON_CENTER_X, 11.4, DEKON_CENTER_Z);
    this.group.add(this.animatedFlag);

    // ==================== 7. LENTILLES FEUX TRICOLORES ANIMÉES (1 DC) ====================
    const bulbGeo = registry.trackGeometry(new THREE.SphereGeometry(0.16, 8, 6));
    const bulbMat = registry.trackMaterial(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    this.signalLightsInst = new THREE.InstancedMesh(bulbGeo, bulbMat, lightPositions.length);
    this.signalLightsInst.name = 'DekonTrafficSignalBulbs';
    const dummy = new THREE.Object3D();
    for (let i = 0; i < lightPositions.length; i += 1) {
      const lp = lightPositions[i];
      if (!lp) continue;
      dummy.position.set(lp.x, lp.y, lp.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      this.signalLightsInst.setMatrixAt(i, dummy.matrix);
    }
    this.signalLightsInst.instanceMatrix.needsUpdate = true;
    this.group.add(this.signalLightsInst);

    // ==================== 8. 4 PASSAGES PIÉTONS ZÉBRÉS (1 DC) ====================
    this.buildZebraCrossings(registry);

    // ==================== 9. TROTTOIRS DALLÉS BÉTON CONTINUS (1 DC) ====================
    this.buildCornerSidewalks(textures, registry);

    // ==================== 10. 8 MOTOS ZEM GARÉES EN RANGÉE (2 DC) ====================
    const { bodyInst, detailInst } = this.buildParkedZemFleet(registry);
    this.parkedZemBodyInst = bodyInst;
    this.parkedZemDetailInst = detailInst;

    // État initial des feux tricolores
    this.update(0);
  }

  private appendCentralIslandParts(parts: THREE.BufferGeometry[]): void {
    const cx = DEKON_CENTER_X;
    const cz = DEKON_CENTER_Z;

    // Pelouse centrale olive tropicale naturelle (r = 14.0 m)
    parts.push(makeCylinder(DEKON_ISLAND_RADIUS, DEKON_ISLAND_RADIUS, 0.22, 32, cx, 0.11, cz, 0x5d7242));

    // Bordure béton alternée blanc / rouge tout autour du rond-point (32 segments)
    const curbSegs = 32;
    const curbRadius = DEKON_ISLAND_RADIUS + 0.18;
    const segLen = (2 * Math.PI * curbRadius) / curbSegs + 0.06;
    for (let i = 0; i < curbSegs; i += 1) {
      const angle = (i / curbSegs) * Math.PI * 2;
      const sx = cx + Math.cos(angle) * curbRadius;
      const sz = cz + Math.sin(angle) * curbRadius;
      const color = i % 2 === 0 ? 0xf1f5f9 : 0xc82828;
      parts.push(makeBox(0.36, 0.24, segLen, sx, 0.12, sz, color, -angle));
    }

    // Socle central maçonné + mât drapeau togolais (H = 12.5 m)
    parts.push(
      makeCylinder(2.6, 3.1, 0.55, 16, cx, 0.48, cz, 0xe2ddd2),
      makeCylinder(1.5, 1.8, 0.55, 12, cx, 0.98, cz, 0xf1ece1),
      makeCylinder(0.09, 0.14, 12.4, 8, cx, 6.4, cz, 0xe2e8f0),
      makeSphere(0.18, 8, 6, cx, 12.65, cz, 1, 1, 1, 0xfacc15)
    );

    // 6 Palmiers sur le terre-plein central (r = 9.4 m)
    for (let i = 0; i < 6; i += 1) {
      const angle = (i / 6) * Math.PI * 2 + 0.25;
      const r = 9.2 + (i % 2) * 1.1;
      const px = cx + Math.cos(angle) * r;
      const pz = cz + Math.sin(angle) * r;
      const h = 6.2 + (i % 3) * 0.7;
      parts.push(makeCylinder(0.16, 0.28, h, 7, px, h * 0.5 + 0.2, pz, 0x6f4a2e));

      // Couronne de 6 palmes arquées vert tropical naturel
      for (let f = 0; f < 6; f += 1) {
        const fa = (f / 6) * Math.PI * 2 + i * 0.4;
        const fx = px + Math.cos(fa) * 1.55;
        const fz = pz + Math.sin(fa) * 1.55;
        const leafColor = f % 2 === 0 ? 0x4b6a38 : 0x5c7c42;
        parts.push(
          makeSphere(1.15, 7, 5, fx, h + 0.35, fz, 1.45, 0.32, 0.65, leafColor)
        );
      }
      parts.push(makeSphere(1.1, 7, 5, px, h + 0.75, pz, 1.2, 0.55, 1.2, 0x486634));
    }

    // 5 Flamboyants rouges fleuris (#c93822 / #df4b24) — signature visuelle Dékon
    for (let i = 0; i < 5; i += 1) {
      const angle = (i / 5) * Math.PI * 2 + 0.72;
      const r = 5.4 + (i % 2) * 2.2;
      const fx = cx + Math.cos(angle) * r;
      const fz = cz + Math.sin(angle) * r;
      const trunkH = 3.4 + (i % 2) * 0.55;

      // Tronc + branches principales
      parts.push(
        makeCylinder(0.18, 0.28, trunkH, 7, fx, trunkH * 0.5 + 0.2, fz, 0x5a3e28),
        makeCylinder(0.1, 0.14, 1.8, 5, fx + 0.45, trunkH + 0.5, fz + 0.2, 0x5a3e28, 0.2, -0.45),
        makeCylinder(0.1, 0.14, 1.8, 5, fx - 0.45, trunkH + 0.5, fz - 0.2, 0x5a3e28, -0.2, 0.45)
      );

      // Sous-feuillage vert sombre + large ombrelle de fleurs rouge-corail vif
      parts.push(
        makeSphere(2.15, 8, 6, fx, trunkH + 0.85, fz, 1.25, 0.42, 1.25, 0x3f5d2d),
        makeSphere(2.35, 9, 6, fx, trunkH + 1.38, fz, 1.32, 0.46, 1.32, i % 2 === 0 ? 0xc93822 : 0xdf4b24),
        makeSphere(1.55, 8, 5, fx + 0.9, trunkH + 1.55, fz - 0.65, 1.2, 0.42, 1.1, 0xdf4b24),
        makeSphere(1.45, 8, 5, fx - 0.85, trunkH + 1.48, fz + 0.75, 1.15, 0.4, 1.15, 0xc93822)
      );
    }
  }

  private appendTrafficSignalStructures(
    parts: THREE.BufferGeometry[],
    specs: readonly TrafficSignalSpec[]
  ): Array<{ x: number; y: number; z: number; axis: 'ns' | 'ew'; colorSlot: 0 | 1 | 2 }> {
    const bulbList: Array<{ x: number; y: number; z: number; axis: 'ns' | 'ew'; colorSlot: 0 | 1 | 2 }> = [];
    const poleH = 6.2;
    const armLen = 5.4;

    for (const s of specs) {
      // Mât vertical galvanisé + socle béton sur trottoir
      parts.push(
        makeBox(0.65, 0.45, 0.65, s.baseX, 0.22, s.baseZ, 0x94a3b8),
        makeCylinder(0.11, 0.14, poleH, 7, s.baseX, poleH * 0.5, s.baseZ, 0x475569)
      );

      // Potence horizontale au-dessus de la voie (hauteur libre ~5.8 m)
      const armMidX = s.baseX + s.armDirX * (armLen * 0.5);
      const armMidZ = s.baseZ + s.armDirZ * (armLen * 0.5);
      const armW = s.armDirX !== 0 ? armLen : 0.16;
      const armD = s.armDirZ !== 0 ? armLen : 0.16;
      parts.push(makeBox(armW, 0.16, armD, armMidX, poleH - 0.25, armMidZ, 0x475569));

      // Boîtier tricolore suspendu au bout de la potence
      const headX = s.baseX + s.armDirX * (armLen - 0.55);
      const headZ = s.baseZ + s.armDirZ * (armLen - 0.55);
      const headY = poleH - 0.9;
      parts.push(makeBox(0.46, 1.24, 0.46, headX, headY, headZ, 0x1e293b));

      // 3 ampoules (0 = Rouge haut, 1 = Orange milieu, 2 = Vert bas) visibles des deux côtés
      const faceOffX = s.armDirZ !== 0 ? 0.24 : 0;
      const faceOffZ = s.armDirX !== 0 ? 0.24 : 0;
      const offsetsY: readonly number[] = [0.36, 0.0, -0.36];
      for (let slot = 0; slot < 3; slot += 1) {
        const y = headY + (offsetsY[slot] ?? 0);
        bulbList.push({
          x: headX + faceOffX,
          y,
          z: headZ + faceOffZ,
          axis: s.axis,
          colorSlot: slot as 0 | 1 | 2,
        });
        bulbList.push({
          x: headX - faceOffX,
          y,
          z: headZ - faceOffZ,
          axis: s.axis,
          colorSlot: slot as 0 | 1 | 2,
        });
      }
    }

    return bulbList;
  }

  private appendUtilityPoles(
    parts: THREE.BufferGeometry[],
    poles: ReadonlyArray<[number, number]>
  ): void {
    const h = 9.2;
    for (const [px, pz] of poles) {
      parts.push(
        makeCylinder(0.11, 0.16, h, 6, px, h * 0.5, pz, 0x64748b),
        makeBox(1.8, 0.12, 0.12, px, h - 0.4, pz, 0x334155),
        makeBox(1.4, 0.1, 0.1, px, h - 1.05, pz, 0x334155)
      );
    }
  }

  private buildPowerLines(
    poles: ReadonlyArray<[number, number]>,
    registry: DisposableRegistry
  ): void {
    const segPositions: number[] = [];
    const wireHeights: readonly number[] = [8.85, 8.2];
    const subdivisions = 8;

    const addCatenary = (ax: number, az: number, bx: number, bz: number, yBase: number): void => {
      const span = Math.hypot(bx - ax, bz - az);
      const sag = Math.min(1.35, span * 0.025);
      for (let s = 0; s < subdivisions; s += 1) {
        const t0 = s / subdivisions;
        const t1 = (s + 1) / subdivisions;
        const x0 = ax + (bx - ax) * t0;
        const z0 = az + (bz - az) * t0;
        const y0 = yBase - sag * 4 * t0 * (1 - t0);

        const x1 = ax + (bx - ax) * t1;
        const z1 = az + (bz - az) * t1;
        const y1 = yBase - sag * 4 * t1 * (1 - t1);

        segPositions.push(x0, y0, z0, x1, y1, z1);
      }
    };

    for (let i = 0; i < poles.length; i += 1) {
      const a = poles[i];
      const b = poles[(i + 1) % poles.length];
      if (!a || !b) continue;
      for (const yBase of wireHeights) {
        addCatenary(a[0], a[1], b[0], b[1], yBase);
      }
    }

    const lineGeo = registry.trackGeometry(new THREE.BufferGeometry());
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(segPositions, 3));
    const lineMat = registry.trackMaterial(
      new THREE.LineBasicMaterial({
        color: 0x1e293b,
        transparent: true,
        opacity: 0.85,
      })
    );
    const lines = new THREE.LineSegments(lineGeo, lineMat);
    lines.name = 'DekonPowerCables';
    this.group.add(lines);
  }

  private appendMobileKiosks(parts: THREE.BufferGeometry[]): void {
    // 4 kiosques Mobile Money (T-Money jaune #facc15 & Flooz bleu #0284c7) sur les 4 coins trottoir
    const kiosks: ReadonlyArray<{ x: number; z: number; rotY: number; isYellow: boolean }> = [
      { x: 1030.5, z: -909.0, rotY: Math.PI * 0.25, isYellow: true },
      { x: 1089.5, z: -907.5, rotY: -Math.PI * 0.25, isYellow: false },
      { x: 1030.0, z: -857.5, rotY: Math.PI * 0.75, isYellow: false },
      { x: 1091.0, z: -859.0, rotY: -Math.PI * 0.75, isYellow: true },
    ];

    for (const k of kiosks) {
      const primary = k.isYellow ? 0xfacc15 : 0x0284c7;
      const trim = k.isYellow ? 0x15803d : 0xf97316;
      const roof = k.isYellow ? 0xeab308 : 0x0369a1;

      parts.push(
        // Base comptoir + corps kiosque
        makeBox(2.2, 2.35, 1.8, k.x, 1.3, k.z, primary, k.rotY),
        // Bandeau coloré supérieur
        makeBox(2.34, 0.36, 1.94, k.x, 2.32, k.z, trim, k.rotY),
        // Toiture débordante de protection soleil
        makeBox(2.9, 0.16, 2.5, k.x, 2.58, k.z, roof, k.rotY),
        // Guichet vitré sombre
        makeBox(1.4, 0.85, 1.86, k.x, 1.55, k.z, 0x0f172a, k.rotY)
      );
    }
  }

  private appendBillboards(
    parts: THREE.BufferGeometry[],
    textures: ProceduralTextures,
    lighting: LightingController,
    registry: DisposableRegistry
  ): void {
    const boards: ReadonlyArray<{
      x: number;
      z: number;
      rotY: number;
      title: string;
      subtitle: string;
      accent: string;
      bg: string;
    }> = [
      {
        x: 1034.0,
        z: -918.5,
        rotY: Math.PI * 0.22,
        title: 'CARREFOUR DÉKON',
        subtitle: 'CŒUR COMMERÇANT • LOMÉ 228',
        accent: '#FACC15',
        bg: '#0F172A',
      },
      {
        x: 1088.5,
        z: -848.5,
        rotY: -Math.PI * 0.78,
        title: 'TGOGO EXPRESS',
        subtitle: 'ZEM • TAXI • BD DU 13 JANVIER',
        accent: '#FACC15',
        bg: '#7F1D1D',
      },
    ];

    const panelGeo = registry.trackGeometry(new THREE.PlaneGeometry(4.0, 2.8));

    for (const b of boards) {
      // Structure bipied acier + caisson 4×3 m fusionnés dans le mesh structurel
      parts.push(
        makeCylinder(0.16, 0.2, 3.6, 7, b.x, 1.8, b.z, 0x334155),
        makeBox(4.3, 3.1, 0.32, b.x, 4.9, b.z, 0x1e293b, b.rotY)
      );

      const signTex = textures.getSignTexture(b.title, b.subtitle, b.accent, b.bg);
      const signMat = lighting.registerEmissiveMaterial(
        registry.trackMaterial(
          new THREE.MeshStandardMaterial({
            map: signTex,
            emissiveMap: signTex,
            emissive: new THREE.Color(0xfff1c4),
            emissiveIntensity: 0.25,
            roughness: 0.38,
            side: THREE.FrontSide,
          })
        ),
        1.15
      );

      const nx = Math.sin(b.rotY) * 0.18;
      const nz = Math.cos(b.rotY) * 0.18;

      const front = new THREE.Mesh(panelGeo, signMat);
      front.position.set(b.x + nx, 4.9, b.z + nz);
      front.rotation.y = b.rotY;

      const back = new THREE.Mesh(panelGeo, signMat);
      back.position.set(b.x - nx, 4.9, b.z - nz);
      back.rotation.y = b.rotY + Math.PI;

      this.group.add(front, back);
    }
  }

  private buildZebraCrossings(registry: DisposableRegistry): void {
    // 4 passages piétons zébrés aux entrées exactes N, S, O, E (1 mesh fusionné, y = 0.075)
    const crossings: ReadonlyArray<{
      x: number;
      z: number;
      axis: 'ew' | 'ns';
      width: number;
    }> = [
      { x: 1055, z: -922, axis: 'ew', width: 12.5 }, // Nord
      { x: 1068, z: -845, axis: 'ew', width: 12.5 }, // Sud
      { x: 1016, z: -880, axis: 'ns', width: 12.0 }, // Ouest
      { x: 1103, z: -882, axis: 'ns', width: 12.0 }, // Est
    ];

    const stripeParts: THREE.BufferGeometry[] = [];
    const stripeW = 0.55;
    const stripeGap = 0.55;
    const stripeLen = 3.2;
    const step = stripeW + stripeGap;

    for (const c of crossings) {
      const count = Math.max(4, Math.floor(c.width / step));
      const totalSpan = (count - 1) * step;
      for (let i = 0; i < count; i += 1) {
        const offset = -totalSpan * 0.5 + i * step;
        const geo = new THREE.PlaneGeometry(
          c.axis === 'ew' ? stripeW : stripeLen,
          c.axis === 'ew' ? stripeLen : stripeW
        ).toNonIndexed();
        geo.rotateX(-Math.PI / 2);
        const sx = c.axis === 'ew' ? c.x + offset : c.x;
        const sz = c.axis === 'ew' ? c.z : c.z + offset;
        geo.translate(sx, 0.075, sz);
        stripeParts.push(geo);
      }
    }

    const merged = mergeGeometries(stripeParts, false);
    for (const p of stripeParts) {
      p.dispose();
    }
    if (!merged) {
      return;
    }

    merged.computeBoundingSphere();
    registry.trackGeometry(merged);
    const zebraMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xf1f5f9,
        roughness: 0.85,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -5,
        polygonOffsetUnits: -2,
      })
    );
    const zebraMesh = new THREE.Mesh(merged, zebraMat);
    zebraMesh.name = 'DekonZebraCrossings';
    zebraMesh.receiveShadow = true;
    this.group.add(zebraMesh);
  }

  private buildCornerSidewalks(
    textures: ProceduralTextures,
    registry: DisposableRegistry
  ): void {
    // 4 plateformes de trottoirs dallés béton (y = 0.13) reliant les 4 coins aux 4 immeubles Dékon
    // Strictement en dehors des 4 chaussées et de l'anneau giratoire !
    const pads: ReadonlyArray<{ x0: number; z0: number; x1: number; z1: number }> = [
      // Coin Nord-Ouest (autour de 1012, -932)
      { x0: 996, z0: -948, x1: 1039, z1: -904 },
      // Coin Nord-Est (autour de 1108, -930)
      { x0: 1083, z0: -948, x1: 1126, z1: -904 },
      // Coin Sud-Ouest (autour de 1014, -835)
      { x0: 996, z0: -862, x1: 1039, z1: -818 },
      // Coin Sud-Est (autour de 1112, -835)
      { x0: 1083, z0: -862, x1: 1126, z1: -818 },
    ];

    const walkGeos: THREE.BufferGeometry[] = [];
    for (const p of pads) {
      const w = p.x1 - p.x0;
      const d = p.z1 - p.z0;
      const geo = new THREE.PlaneGeometry(w, d).toNonIndexed();
      geo.rotateX(-Math.PI / 2);
      const uvAttr = geo.getAttribute('uv');
      for (let i = 0; i < uvAttr.count; i += 1) {
        uvAttr.setXY(i, uvAttr.getX(i) * (w / 3.4), uvAttr.getY(i) * (d / 3.4));
      }
      geo.translate((p.x0 + p.x1) * 0.5, 0.13, (p.z0 + p.z1) * 0.5);
      walkGeos.push(geo);
    }

    const merged = mergeGeometries(walkGeos, false);
    for (const g of walkGeos) {
      g.dispose();
    }
    if (!merged) {
      return;
    }

    merged.computeBoundingSphere();
    registry.trackGeometry(merged);
    const mat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: textures.sidewalkDiffuse,
        normalMap: textures.sidewalkNormal,
        normalScale: new THREE.Vector2(0.65, 0.65),
        roughnessMap: textures.sidewalkRoughness,
        color: 0xe6e2da,
        roughness: 0.92,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -1,
      })
    );
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = 'DekonCornerSidewalks';
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private buildParkedZemFleet(registry: DisposableRegistry): {
    bodyInst: THREE.InstancedMesh;
    detailInst: THREE.InstancedMesh;
  } {
    const bodyGeo: THREE.BufferGeometry = registry.trackGeometry(
      new THREE.BoxGeometry(0.58, 0.72, 1.85)
    );
    bodyGeo.translate(0, 0.72, 0);
    const detailGeo: THREE.BufferGeometry = registry.trackGeometry(
      paintGeo(new THREE.BoxGeometry(0.42, 0.42, 1.75), 0x1e2430)
    );
    detailGeo.translate(0, 0.32, 0);

    const bodyMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        roughness: 0.32,
        metalness: 0.34,
        envMapIntensity: 1.15,
      })
    );
    const detailMat = registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.45,
        metalness: 0.38,
      })
    );

    const bodyInst = new THREE.InstancedMesh(bodyGeo, bodyMat, PARKED_ZEM_COUNT);
    bodyInst.name = 'DekonParkedZemsBody';
    bodyInst.castShadow = true;
    bodyInst.receiveShadow = true;

    const detailInst = new THREE.InstancedMesh(detailGeo, detailMat, PARKED_ZEM_COUNT);
    detailInst.name = 'DekonParkedZemsDetail';

    // 8 motos Zem garées en 2 rangées propres sur les trottoirs d'angle (hors chaussée)
    const spots: ReadonlyArray<{ x: number; z: number; yaw: number; color: number }> = [
      // Rangée trottoir SW (4 motos en épi)
      { x: 1031.0, z: -861.2, yaw: 0.45, color: 0xfacc15 },
      { x: 1033.1, z: -861.2, yaw: 0.42, color: 0xeab308 },
      { x: 1035.2, z: -861.2, yaw: 0.48, color: 0xdc2626 },
      { x: 1037.3, z: -861.2, yaw: 0.44, color: 0xfacc15 },
      // Rangée trottoir NE (4 motos en épi)
      { x: 1084.5, z: -905.2, yaw: -2.65, color: 0xfacc15 },
      { x: 1086.6, z: -905.2, yaw: -2.7, color: 0x15803d },
      { x: 1088.7, z: -905.2, yaw: -2.62, color: 0xeab308 },
      { x: 1090.8, z: -905.2, yaw: -2.68, color: 0xfacc15 },
    ];

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    for (let i = 0; i < PARKED_ZEM_COUNT; i += 1) {
      const s = spots[i];
      if (!s) continue;
      dummy.position.set(s.x, 0.13, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      bodyInst.setMatrixAt(i, dummy.matrix);
      detailInst.setMatrixAt(i, dummy.matrix);

      col.setHex(s.color);
      bodyInst.setColorAt(i, col);
    }
    bodyInst.instanceMatrix.needsUpdate = true;
    detailInst.instanceMatrix.needsUpdate = true;
    if (bodyInst.instanceColor) {
      bodyInst.instanceColor.needsUpdate = true;
    }

    this.group.add(bodyInst, detailInst);

    // Enrichissement progressif avec le vrai modèle Blender `zem125.glb`
    void loadTrafficVehicleGeometries('/models/zem125.glb').then((geos) => {
      if (!geos || this.disposed) {
        return;
      }
      if (geos.bodyGeo) {
        bodyInst.geometry = registry.trackGeometry(geos.bodyGeo.clone());
      }
      if (geos.detailGeo) {
        detailInst.geometry = registry.trackGeometry(geos.detailGeo.clone());
      }
    });

    return { bodyInst, detailInst };
  }

  public update(elapsedSec: number): void {
    if (this.disposed) {
      return;
    }

    // Ondulation douce du drapeau togolais
    this.animatedFlag.rotation.y = Math.sin(elapsedSec * 2.5) * 0.24;

    // Cycle feux tricolores 12 s alterné N/S vs E/O :
    // 0..4.5s : NS Vert / EW Rouge
    // 4.5..6.0s : NS Orange / EW Rouge
    // 6.0..10.5s : NS Rouge / EW Vert
    // 10.5..12.0s : NS Rouge / EW Orange
    const t = ((elapsedSec % SIGNAL_CYCLE_SEC) + SIGNAL_CYCLE_SEC) % SIGNAL_CYCLE_SEC;
    const nsState: 'green' | 'amber' | 'red' = t < 4.5 ? 'green' : t < 6.0 ? 'amber' : 'red';
    const ewState: 'green' | 'amber' | 'red' = t < 6.0 ? 'red' : t < 10.5 ? 'green' : 'amber';
    const stateKey = `${nsState}_${ewState}`;

    if (stateKey === this.lastSignalStateKey) {
      return;
    }
    this.lastSignalStateKey = stateKey;

    // 4 feux × 3 slots × 2 faces = 24 instances (feux 0..1 = NS, feux 2..3 = EW)
    const count = this.signalLightsInst.count;
    for (let i = 0; i < count; i += 1) {
      const signalIdx = Math.floor(i / 6);
      const slot = Math.floor((i % 6) / 2); // 0 = red, 1 = amber, 2 = green
      const state = signalIdx < 2 ? nsState : ewState;

      let col: THREE.Color;
      if (slot === 0) {
        col = state === 'red' ? this.signalColors.redOn : this.signalColors.redOff;
      } else if (slot === 1) {
        col = state === 'amber' ? this.signalColors.amberOn : this.signalColors.amberOff;
      } else {
        col = state === 'green' ? this.signalColors.greenOn : this.signalColors.greenOff;
      }
      this.signalLightsInst.setColorAt(i, col);
    }

    if (this.signalLightsInst.instanceColor) {
      this.signalLightsInst.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.spatialGrid.removeStaticCircle(DEKON_ISLAND_COLLIDER_ID);
    this.parkedZemBodyInst.count = 0;
    this.parkedZemDetailInst.count = 0;
  }
}
