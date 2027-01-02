import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { OUTFITS, VEHICLES } from '../../shared/catalog';
import type { OutfitId, VehicleCategory, VehicleId } from '../../shared/types';
import { DisposableRegistry } from '../DisposableRegistry';
import { createVolumetricConeMaterial } from '../graphics/VolumetricAndPostFx';
import type { ProceduralTextures } from './ProceduralTextures';

export type BikeRiderStyle = 'zem' | 'sport' | 'trail';

export interface CharacterRig {
  readonly root: THREE.Group;
  readonly leftArm: THREE.Object3D;
  readonly rightArm: THREE.Object3D;
  readonly leftLeg: THREE.Object3D;
  readonly rightLeg: THREE.Object3D;
  setOutfit(outfitId: OutfitId): void;
  animateWalk(phase: number, speedNorm: number): void;
  setSeatedPose(seated: boolean, bikeStyle?: BikeRiderStyle): void;
  dispose(): void;
}

export interface TrafficVehicleGeometries {
  readonly bodyGeo: THREE.BufferGeometry | null;
  readonly detailGeo: THREE.BufferGeometry | null;
}

export interface VehicleRig {
  readonly id: VehicleId;
  readonly category: VehicleCategory;
  readonly root: THREE.Group;
  readonly bodyGroup: THREE.Group;
  readonly wheels: THREE.Object3D[];
  readonly frontSteerPivot: THREE.Object3D | null;
  readonly riderPivot: THREE.Object3D | null;
  readonly riderCharacter: CharacterRig | null;
  applyColor(hex: string): void;
  setOutfit(outfitId: OutfitId): void;
  setNightLights(intensity: number): void;
  setBraking(braking: boolean): void;
  setBoosting(boosting: boolean): void;
  dispose(): void;
}

const gltfLoader = new GLTFLoader();
const glbPromiseCache = new Map<string, Promise<THREE.Group | null>>();
const trafficGeoPromiseCache = new Map<string, Promise<TrafficVehicleGeometries | null>>();

const VEHICLE_GLB_CONFIG: Record<
  VehicleId,
  { readonly url: string; readonly scale: number; readonly rotY: number }
> = {
  zem125: { url: '/models/zem125.glb', scale: 1.0, rotY: 0 },
  dr160: { url: '/models/dr160.glb', scale: 1.0, rotY: 0 },
  trail150: { url: '/models/trail150.glb', scale: 1.0, rotY: 0 },
  taxi: { url: '/models/taxi.glb', scale: 1.0, rotY: 0 },
  prado: { url: '/models/prado.glb', scale: 1.0, rotY: 0 },
};

const GLB_WHEEL_NAMES = new Set([
  'wheel_front',
  'wheel_rear',
  'wheel_fl',
  'wheel_fr',
  'wheel_rl',
  'wheel_rr',
]);

/**
 * Charge et met en cache un modèle 3D `.glb` (Sculta / Blender) sans bloquer le rendu initial.
 */
export async function tryLoadCustomGlb(url: string): Promise<THREE.Group | null> {
  const existing = glbPromiseCache.get(url);
  if (existing) {
    return existing;
  }
  const promise = gltfLoader
    .loadAsync(url)
    .then((gltf) => gltf.scene)
    .catch(() => null);
  glbPromiseCache.set(url, promise);
  return promise;
}

function normalizeGeometryForTraffic(
  source: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4,
  vertexColor?: THREE.Color
): THREE.BufferGeometry {
  const cloned = source.index ? source.toNonIndexed() : source.clone();
  cloned.applyMatrix4(worldMatrix);
  if (!cloned.getAttribute('normal')) {
    cloned.computeVertexNormals();
  }

  const posAttr = cloned.getAttribute('position');
  const normAttr = cloned.getAttribute('normal');
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', posAttr.clone());
  if (normAttr) {
    out.setAttribute('normal', normAttr.clone());
  } else {
    out.computeVertexNormals();
  }

  if (vertexColor) {
    const count = posAttr.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      colors[i * 3] = vertexColor.r;
      colors[i * 3 + 1] = vertexColor.g;
      colors[i * 3 + 2] = vertexColor.b;
    }
    out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  cloned.dispose();
  return out;
}

function extractMaterialColor(mat: THREE.Material): THREE.Color {
  if (
    mat instanceof THREE.MeshStandardMaterial ||
    mat instanceof THREE.MeshPhysicalMaterial ||
    mat instanceof THREE.MeshBasicMaterial ||
    mat instanceof THREE.MeshLambertMaterial ||
    mat instanceof THREE.MeshPhongMaterial
  ) {
    return mat.color.clone();
  }
  return new THREE.Color(0x2b3445);
}

/**
 * Extrait et fusionne les géométries d'un modèle `.glb` Blender (`taxi.glb`, `prado.glb`, `zem125.glb`)
 * en 2 géométries optimisées pour `InstancedMesh` (`bodyGeo` recolorable + `detailGeo` vertex-colored),
 * orientation `+Z` vérifiée et semelles de roues calées exactement sur `y = 0`.
 */
export async function loadTrafficVehicleGeometries(
  url: string
): Promise<TrafficVehicleGeometries | null> {
  const cached = trafficGeoPromiseCache.get(url);
  if (cached) {
    return cached;
  }

  const promise = tryLoadCustomGlb(url).then((template) => {
    if (!template) {
      return null;
    }

    const clone = template.clone(true);
    clone.position.set(0, 0, 0);
    clone.rotation.set(0, 0, 0);
    clone.scale.setScalar(1);
    clone.updateMatrixWorld(true);

    const bbox = new THREE.Box3().setFromObject(clone);
    const minY = Number.isFinite(bbox.min.y) ? bbox.min.y : 0;
    if (Math.abs(minY) > 1e-4) {
      clone.position.y = -minY;
      clone.updateMatrixWorld(true);
    }

    const bodyParts: THREE.BufferGeometry[] = [];
    const detailParts: THREE.BufferGeometry[] = [];

    clone.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !(node.geometry instanceof THREE.BufferGeometry)) {
        return;
      }
      const primaryMat = Array.isArray(node.material) ? node.material[0] : node.material;
      if (!(primaryMat instanceof THREE.Material)) {
        return;
      }
      const lowerName = primaryMat.name.toLowerCase();
      const isPaint = lowerName === 'paint_primary' || lowerName.includes('paint');

      if (isPaint) {
        bodyParts.push(normalizeGeometryForTraffic(node.geometry, node.matrixWorld));
      } else {
        const col = extractMaterialColor(primaryMat);
        detailParts.push(normalizeGeometryForTraffic(node.geometry, node.matrixWorld, col));
      }
    });

    const mergeAndDispose = (list: THREE.BufferGeometry[]): THREE.BufferGeometry | null => {
      if (list.length === 0) {
        return null;
      }
      const merged = mergeGeometries(list, false);
      for (const g of list) {
        g.dispose();
      }
      if (merged) {
        merged.computeBoundingSphere();
      }
      return merged;
    };

    const bodyGeo = mergeAndDispose(bodyParts);
    const detailGeo = mergeAndDispose(detailParts);

    if (!bodyGeo && !detailGeo) {
      return null;
    }
    return { bodyGeo, detailGeo };
  });

  trafficGeoPromiseCache.set(url, promise);
  return promise;
}

/**
 * Construit un avatar 3D stylisé articulé (pilote moto + piéton extérieur et intérieurs)
 * avec support dynamique des 5 tenues TGOGO (Gilet Zem, Pagne Wax, Boubou Royal, Street 228, Casque Pro).
 */
export function createCharacterMesh(
  outfitId: OutfitId,
  textures: ProceduralTextures
): CharacterRig {
  const registry = new DisposableRegistry();
  const root = new THREE.Group();
  root.name = 'TgogoCharacter';

  const skinMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x5c3721, roughness: 0.78 })
  );
  const torsoMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      map: textures.characterFabricDiffuse,
      normalMap: textures.characterFabricNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.86,
      metalness: 0.0,
    })
  );
  const secondaryMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.78 })
  );
  const pantsMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.characterDenimDiffuse,
      normalMap: textures.characterDenimNormal,
      normalScale: new THREE.Vector2(0.6, 0.6),
      roughness: 0.88,
      metalness: 0.0,
    })
  );
  const accentMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.65 })
  );
  const helmetMat = registry.trackMaterial(
    new THREE.MeshPhysicalMaterial({
      color: 0xfacc15,
      roughness: 0.24,
      metalness: 0.35,
      clearcoat: 0.85,
      clearcoatRoughness: 0.14,
    })
  );
  const visorMat = registry.trackMaterial(
    new THREE.MeshPhysicalMaterial({
      color: 0x0f172a,
      roughness: 0.08,
      metalness: 0.85,
      clearcoat: 1.0,
    })
  );
  const shoeMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.88 })
  );

  // Bassin / torse
  const torsoMesh = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(0.46, 0.56, 0.28)),
    torsoMat
  );
  torsoMesh.position.y = 1.06;
  torsoMesh.castShadow = true;
  root.add(torsoMesh);

  // Bande réfléchissante / broderie accent sur le torse
  const stripeMesh = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(0.48, 0.1, 0.3)),
    accentMat
  );
  stripeMesh.position.y = 1.08;
  root.add(stripeMesh);

  // Jupe/drapé bas du Boubou Royal (visible uniquement pour boubou_royal)
  const boubouSkirt = new THREE.Mesh(
    registry.trackGeometry(new THREE.CylinderGeometry(0.24, 0.34, 0.52, 8)),
    torsoMat
  );
  boubouSkirt.position.y = 0.64;
  boubouSkirt.visible = false;
  root.add(boubouSkirt);

  // Tête
  const headGroup = new THREE.Group();
  headGroup.position.y = 1.5;
  root.add(headGroup);

  const headMesh = new THREE.Mesh(
    registry.trackGeometry(new THREE.SphereGeometry(0.175, 10, 8)),
    skinMat
  );
  headMesh.castShadow = true;
  headGroup.add(headMesh);

  // Casque intégral Pro (visible selon tenue)
  const helmetGroup = new THREE.Group();
  const helmetShell = new THREE.Mesh(
    registry.trackGeometry(new THREE.SphereGeometry(0.215, 12, 10)),
    helmetMat
  );
  helmetGroup.add(helmetShell);

  const visor = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(0.28, 0.11, 0.16)),
    visorMat
  );
  visor.position.set(0, 0.01, 0.14);
  helmetGroup.add(visor);
  headGroup.add(helmetGroup);

  // Cheveux courts (visibles hors casque)
  const hairCap = new THREE.Mesh(
    registry.trackGeometry(new THREE.SphereGeometry(0.18, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55)),
    shoeMat
  );
  hairCap.position.y = 0.02;
  headGroup.add(hairCap);

  // Bras gauche & droit articulés (épaule + coude)
  const upperArmGeo = registry.trackGeometry(new THREE.BoxGeometry(0.13, 0.26, 0.13));
  upperArmGeo.translate(0, -0.13, 0);
  const forearmGeo = registry.trackGeometry(new THREE.BoxGeometry(0.11, 0.24, 0.11));
  forearmGeo.translate(0, -0.12, 0);
  const handGeo = registry.trackGeometry(new THREE.BoxGeometry(0.1, 0.1, 0.1));
  handGeo.translate(0, -0.26, 0);

  const leftArm = new THREE.Group();
  leftArm.position.set(-0.31, 1.3, 0);
  leftArm.add(new THREE.Mesh(upperArmGeo, torsoMat));
  const leftForearm = new THREE.Group();
  leftForearm.position.set(0, -0.25, 0);
  leftForearm.add(new THREE.Mesh(forearmGeo, skinMat), new THREE.Mesh(handGeo, skinMat));
  leftArm.add(leftForearm);
  root.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.31, 1.3, 0);
  rightArm.add(new THREE.Mesh(upperArmGeo, torsoMat));
  const rightForearm = new THREE.Group();
  rightForearm.position.set(0, -0.25, 0);
  rightForearm.add(new THREE.Mesh(forearmGeo, skinMat), new THREE.Mesh(handGeo, skinMat));
  rightArm.add(rightForearm);
  root.add(rightArm);

  // Jambes gauche & droite articulées (hanche/cuisse + genou/tibia)
  const thighGeo = registry.trackGeometry(new THREE.BoxGeometry(0.16, 0.34, 0.17));
  thighGeo.translate(0, -0.17, 0);
  const shinGeo = registry.trackGeometry(new THREE.BoxGeometry(0.14, 0.32, 0.15));
  shinGeo.translate(0, -0.16, 0);
  const footGeo = registry.trackGeometry(new THREE.BoxGeometry(0.16, 0.11, 0.24));
  footGeo.translate(0, -0.34, 0.04);

  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.12, 0.76, 0);
  leftLeg.add(new THREE.Mesh(thighGeo, pantsMat));
  const leftShin = new THREE.Group();
  leftShin.position.set(0, -0.34, 0);
  leftShin.add(new THREE.Mesh(shinGeo, pantsMat), new THREE.Mesh(footGeo, shoeMat));
  leftLeg.add(leftShin);
  root.add(leftLeg);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.12, 0.76, 0);
  rightLeg.add(new THREE.Mesh(thighGeo, pantsMat));
  const rightShin = new THREE.Group();
  rightShin.position.set(0, -0.34, 0);
  rightShin.add(new THREE.Mesh(shinGeo, pantsMat), new THREE.Mesh(footGeo, shoeMat));
  rightLeg.add(rightShin);
  root.add(rightLeg);

  // Ombre de contact AO douce sous le piéton (masquée lorsque le pilote est assis sur la moto)
  const footShadowGeo = registry.trackGeometry(new THREE.PlaneGeometry(0.95, 0.95));
  footShadowGeo.rotateX(-Math.PI / 2);
  const footShadowMat = registry.trackMaterial(
    new THREE.MeshBasicMaterial({
      map: textures.contactShadowTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    })
  );
  const footShadow = new THREE.Mesh(footShadowGeo, footShadowMat);
  footShadow.position.y = 0.03;
  root.add(footShadow);

  // Références vers le personnage articulé Blender (`character.glb`) chargé en enrichissement progressif
  // Supporte la nouvelle hiérarchie (ArmL/ForearmL, ThighL/ShinL, AccessoryBag) + fallback anciens noms
  const proceduralCharNodes: THREE.Object3D[] = [
    torsoMesh,
    stripeMesh,
    boubouSkirt,
    headGroup,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
  ];
  let glbArmL: THREE.Object3D | null = null;
  let glbForearmL: THREE.Object3D | null = null;
  let glbArmR: THREE.Object3D | null = null;
  let glbForearmR: THREE.Object3D | null = null;
  let glbThighL: THREE.Object3D | null = null;
  let glbShinL: THREE.Object3D | null = null;
  let glbThighR: THREE.Object3D | null = null;
  let glbShinR: THREE.Object3D | null = null;
  let glbHead: THREE.Object3D | null = null;
  let glbHelmet: THREE.Object3D | null = null;
  let glbBoubouSkirt: THREE.Object3D | null = null;
  let glbAccessoryBag: THREE.Object3D | null = null;
  let glbTorso: THREE.Object3D | null = null;

  let currentOutfit: OutfitId = outfitId;
  let isSeated = false;
  let currentBikeStyle: BikeRiderStyle = 'zem';
  let isCharDisposed = false;
  registry.trackCallback(() => {
    isCharDisposed = true;
  });

  const fabricLiftColor = new THREE.Color(0xffffff);

  const setOutfit = (nextId: OutfitId): void => {
    currentOutfit = nextId;
    const spec = OUTFITS[nextId];
    secondaryMat.color.set(spec.secondaryColor);
    pantsMat.color.setHex(0xffffff);
    accentMat.color.set(spec.accentColor);

    if (nextId === 'pagne_wax') {
      torsoMat.map = textures.pagneWax;
      torsoMat.normalMap = textures.characterFabricNormal;
      torsoMat.color.setHex(0xffffff);
    } else {
      torsoMat.map = textures.characterFabricDiffuse;
      torsoMat.normalMap = textures.characterFabricNormal;
      torsoMat.color.set(spec.primaryColor).lerp(fabricLiftColor, 0.22);
    }
    torsoMat.needsUpdate = true;

    boubouSkirt.visible = nextId === 'boubou_royal';
    helmetGroup.visible = spec.hasHelmet;
    hairCap.visible = !spec.hasHelmet;
    if (spec.helmetColor) {
      helmetMat.color.set(spec.helmetColor);
    }

    if (glbHelmet) {
      glbHelmet.visible = spec.hasHelmet;
    }
    if (glbHead) {
      glbHead.visible = !spec.hasHelmet;
    }
    if (glbBoubouSkirt) {
      glbBoubouSkirt.visible = nextId === 'boubou_royal';
    }
    if (glbAccessoryBag) {
      glbAccessoryBag.visible = nextId === 'street_228' || nextId === 'zem_official';
    }
  };

  setOutfit(outfitId);

  const setSeatedPose = (seated: boolean, bikeStyle?: BikeRiderStyle): void => {
    isSeated = seated;
    if (bikeStyle) {
      currentBikeStyle = bikeStyle;
    }
    footShadow.visible = !seated;

    if (seated) {
      // Paramètres cinématiques par style de moto : genoux pliés ~75°, cuisses enserrant le réservoir, mains au guidon
      const pose =
        currentBikeStyle === 'sport'
          ? {
              torsoPitch: 0.36,
              thighX: -1.18,
              thighY: 0.14,
              thighZ: 0.2,
              shinX: 1.44,
              armX: -1.06,
              armZ: 0.14,
              forearmX: -0.42,
            }
          : currentBikeStyle === 'trail'
            ? {
                torsoPitch: 0.12,
                thighX: -0.98,
                thighY: 0.2,
                thighZ: 0.26,
                shinX: 1.22,
                armX: -0.82,
                armZ: 0.18,
                forearmX: -0.32,
              }
            : {
                // 'zem' (Zemidjan 125)
                torsoPitch: 0.2,
                thighX: -1.08,
                thighY: 0.16,
                thighZ: 0.22,
                shinX: 1.32,
                armX: -0.92,
                armZ: 0.14,
                forearmX: -0.36,
              };

      // Rig procédural articulé
      leftLeg.rotation.set(pose.thighX, pose.thighY, -pose.thighZ);
      rightLeg.rotation.set(pose.thighX, -pose.thighY, pose.thighZ);
      leftShin.rotation.set(pose.shinX, 0, 0);
      rightShin.rotation.set(pose.shinX, 0, 0);
      leftArm.rotation.set(pose.armX, 0, pose.armZ);
      rightArm.rotation.set(pose.armX, 0, -pose.armZ);
      leftForearm.rotation.set(pose.forearmX, 0, 0);
      rightForearm.rotation.set(pose.forearmX, 0, 0);
      torsoMesh.rotation.set(pose.torsoPitch, 0, 0);

      // Rig Blender GLB articulé (`ThighL/ShinL`, `ArmL/ForearmL`, `Torso`)
      if (glbThighL) {
        glbThighL.rotation.set(pose.thighX, pose.thighY, -pose.thighZ);
      }
      if (glbThighR) {
        glbThighR.rotation.set(pose.thighX, -pose.thighY, pose.thighZ);
      }
      if (glbShinL) {
        glbShinL.rotation.set(pose.shinX, 0, 0);
      }
      if (glbShinR) {
        glbShinR.rotation.set(pose.shinX, 0, 0);
      }
      if (glbArmL) {
        glbArmL.rotation.set(pose.armX, 0, pose.armZ);
      }
      if (glbArmR) {
        glbArmR.rotation.set(pose.armX, 0, -pose.armZ);
      }
      if (glbForearmL) {
        glbForearmL.rotation.set(pose.forearmX, 0, 0);
      }
      if (glbForearmR) {
        glbForearmR.rotation.set(pose.forearmX, 0, 0);
      }
      if (glbTorso) {
        glbTorso.rotation.set(pose.torsoPitch, 0, 0);
      }
    } else {
      leftLeg.rotation.set(0, 0, 0);
      rightLeg.rotation.set(0, 0, 0);
      leftShin.rotation.set(0, 0, 0);
      rightShin.rotation.set(0, 0, 0);
      leftArm.rotation.set(0, 0, 0);
      rightArm.rotation.set(0, 0, 0);
      leftForearm.rotation.set(0, 0, 0);
      rightForearm.rotation.set(0, 0, 0);
      torsoMesh.rotation.set(0, 0, 0);

      if (glbThighL) glbThighL.rotation.set(0, 0, 0);
      if (glbThighR) glbThighR.rotation.set(0, 0, 0);
      if (glbShinL) glbShinL.rotation.set(0, 0, 0);
      if (glbShinR) glbShinR.rotation.set(0, 0, 0);
      if (glbArmL) glbArmL.rotation.set(0, 0, 0);
      if (glbArmR) glbArmR.rotation.set(0, 0, 0);
      if (glbForearmL) glbForearmL.rotation.set(0, 0, 0);
      if (glbForearmR) glbForearmR.rotation.set(0, 0, 0);
      if (glbTorso) glbTorso.rotation.set(0, 0, 0);
    }
  };

  const animateWalk = (phase: number, speedNorm: number): void => {
    const s = Math.min(1, Math.max(0, speedNorm));
    const amp = s * 0.68;
    const legSwing = Math.sin(phase) * amp;
    const armSwing = -Math.sin(phase) * amp * 0.85;

    // Genoux : flexion naturelle vers l'arrière (>= 0 uniquement !)
    const leftKneeBend = Math.max(0, -Math.sin(phase - 0.5)) * 0.92 * s;
    const rightKneeBend = Math.max(0, Math.sin(phase - 0.5)) * 0.92 * s;

    // Coudes : flexion naturelle vers l'avant (<= 0 uniquement !)
    const leftElbowBend = -0.14 * s - Math.max(0, Math.sin(phase)) * 0.52 * s;
    const rightElbowBend = -0.14 * s - Math.max(0, -Math.sin(phase)) * 0.52 * s;

    // Contre-rotation du buste & léger penchant vers l'avant en course
    const torsoTwist = Math.sin(phase) * 0.11 * s;
    const torsoLean = 0.06 * s;

    leftLeg.rotation.set(legSwing, 0, 0);
    rightLeg.rotation.set(-legSwing, 0, 0);
    leftShin.rotation.set(leftKneeBend, 0, 0);
    rightShin.rotation.set(rightKneeBend, 0, 0);
    leftArm.rotation.set(armSwing, 0, 0);
    rightArm.rotation.set(-armSwing, 0, 0);
    leftForearm.rotation.set(leftElbowBend, 0, 0);
    rightForearm.rotation.set(rightElbowBend, 0, 0);
    torsoMesh.rotation.set(torsoLean, torsoTwist, 0);

    if (glbThighL) glbThighL.rotation.set(legSwing, 0, 0);
    if (glbThighR) glbThighR.rotation.set(-legSwing, 0, 0);
    if (glbShinL) glbShinL.rotation.set(leftKneeBend, 0, 0);
    if (glbShinR) glbShinR.rotation.set(rightKneeBend, 0, 0);
    if (glbArmL) glbArmL.rotation.set(armSwing, 0, 0);
    if (glbArmR) glbArmR.rotation.set(-armSwing, 0, 0);
    if (glbForearmL) glbForearmL.rotation.set(leftElbowBend, 0, 0);
    if (glbForearmR) glbForearmR.rotation.set(rightElbowBend, 0, 0);
    if (glbTorso) glbTorso.rotation.set(torsoLean, torsoTwist, 0);

    root.position.y = Math.abs(Math.sin(phase)) * 0.045 * s;
  };

  // Enrichissement progressif avec le personnage articulé Blender (`public/models/character.glb`)
  const remapCharMat = (mat: THREE.Material): THREE.Material => {
    switch (mat.name) {
      case 'outfit_primary':
        return torsoMat;
      case 'outfit_secondary':
        return secondaryMat;
      case 'outfit_accent':
        return accentMat;
      case 'pants':
        return pantsMat;
      case 'helmet_shell':
        return helmetMat;
      case 'helmet_visor':
        return visorMat;
      case 'skin':
        return skinMat;
      default:
        return mat;
    }
  };

  void tryLoadCustomGlb('/models/character.glb').then((template) => {
    if (!template || isCharDisposed) {
      return;
    }
    const glbChar = template.clone(true);
    glbChar.scale.setScalar(1.0);
    glbChar.rotation.y = 0;

    glbChar.traverse((node) => {
      switch (node.name) {
        // Nouvelle hiérarchie articulée
        case 'ArmL':
          glbArmL = node;
          break;
        case 'ForearmL':
          glbForearmL = node;
          break;
        case 'ArmR':
          glbArmR = node;
          break;
        case 'ForearmR':
          glbForearmR = node;
          break;
        case 'ThighL':
          glbThighL = node;
          break;
        case 'ShinL':
          glbShinL = node;
          break;
        case 'ThighR':
          glbThighR = node;
          break;
        case 'ShinR':
          glbShinR = node;
          break;
        // Fallback anciens noms (100 % rétro-compatible)
        case 'LeftArm':
          if (!glbArmL) glbArmL = node;
          break;
        case 'RightArm':
          if (!glbArmR) glbArmR = node;
          break;
        case 'LeftLeg':
          if (!glbThighL) glbThighL = node;
          break;
        case 'RightLeg':
          if (!glbThighR) glbThighR = node;
          break;
        case 'Head':
          glbHead = node;
          break;
        case 'Helmet':
          glbHelmet = node;
          break;
        case 'BoubouSkirt':
          glbBoubouSkirt = node;
          break;
        case 'AccessoryBag':
          glbAccessoryBag = node;
          break;
        case 'Torso':
          glbTorso = node;
          break;
        default:
          break;
      }

      if (node instanceof THREE.Mesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        const origMat = node.material;
        if (Array.isArray(origMat)) {
          node.material = origMat.map((m) => (m instanceof THREE.Material ? remapCharMat(m) : m));
        } else if (origMat instanceof THREE.Material) {
          node.material = remapCharMat(origMat);
        }
      }
    });

    for (const proc of proceduralCharNodes) {
      proc.visible = false;
    }
    root.add(glbChar);

    // Ré-applique immédiatement la tenue et la pose courante (ex. pilote déjà assis sur sa moto)
    setOutfit(currentOutfit);
    setSeatedPose(isSeated, currentBikeStyle);
  });

  return {
    root,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    setOutfit,
    animateWalk,
    setSeatedPose,
    dispose: () => registry.disposeAll(),
  };
}

function createWheel(
  radius: number,
  width: number,
  registry: DisposableRegistry
): THREE.Group {
  const wheel = new THREE.Group();
  const tireGeo = registry.trackGeometry(new THREE.CylinderGeometry(radius, radius, width, 14));
  tireGeo.rotateZ(Math.PI / 2);
  const tireMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x17191e, roughness: 0.9, metalness: 0.08 })
  );
  const tireMesh = new THREE.Mesh(tireGeo, tireMat);
  tireMesh.castShadow = true;
  wheel.add(tireMesh);

  const rimGeo = registry.trackGeometry(
    new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.02, 10)
  );
  rimGeo.rotateZ(Math.PI / 2);
  const rimMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.32, metalness: 0.72 })
  );
  wheel.add(new THREE.Mesh(rimGeo, rimMat));

  // Repère visuel pour percevoir la rotation des roues
  const spokeGeo = registry.trackGeometry(new THREE.BoxGeometry(width + 0.03, radius * 0.95, 0.06));
  wheel.add(new THREE.Mesh(spokeGeo, rimMat));

  return wheel;
}

function createPlateMesh(
  textures: ProceduralTextures,
  registry: DisposableRegistry,
  width: number,
  height: number
): THREE.Mesh {
  const tex = textures.getSignTexture('TG-228', 'LOMÉ', '#FACC15', '#111827');
  const mat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, metalness: 0.1 })
  );
  return new THREE.Mesh(registry.trackGeometry(new THREE.PlaneGeometry(width, height)), mat);
}

/**
 * Fabrique les 5 véhicules TGOGO en 3D Low-Poly stylisé :
 * - zem125, dr160, trail150 (motos + pilote animé)
 * - taxi, prado (voitures + cabine + phares + enseigne)
 * Orientation locale standard : avant vers +Z, haut +Y, gauche +X.
 */
export function createVehicleMesh(
  vehicleId: VehicleId,
  colorHex: string | undefined,
  outfitId: OutfitId,
  textures: ProceduralTextures
): VehicleRig {
  const spec = VEHICLES[vehicleId];
  const registry = new DisposableRegistry();
  const root = new THREE.Group();
  root.name = `Vehicle_${vehicleId}`;

  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  // Ombre de contact AO douce ancrant le véhicule au sol (reste à plat même en virage/wheelie)
  const contactW = spec.dimensions.width * (spec.category === 'moto' ? 1.55 : 1.32);
  const contactL = spec.dimensions.length * 1.24;
  const contactGeo = registry.trackGeometry(new THREE.PlaneGeometry(contactW, contactL));
  contactGeo.rotateX(-Math.PI / 2);
  const contactMat = registry.trackMaterial(
    new THREE.MeshBasicMaterial({
      map: textures.contactShadowTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    })
  );
  const contactShadow = new THREE.Mesh(contactGeo, contactMat);
  contactShadow.position.set(0, 0.075, 0);
  contactShadow.renderOrder = 1;
  root.add(contactShadow);

  // Carrosserie Physical Clearcoat : reflets directs du ciel HDRI de Lomé !
  const paintMat = registry.trackMaterial(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(colorHex ?? spec.defaultColor),
      roughness: 0.28,
      metalness: 0.32,
      clearcoat: 0.92,
      clearcoatRoughness: 0.14,
      envMapIntensity: 1.4,
    })
  );
  const darkMetalMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x1e2430, roughness: 0.58, metalness: 0.6 })
  );
  const chromeMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.18,
      metalness: 0.92,
      envMapIntensity: 1.5,
    })
  );
  const seatMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.9 })
  );
  // Vitres translucides Fresnel haute brillance
  const glassMat = registry.trackMaterial(
    new THREE.MeshPhysicalMaterial({
      color: 0x0f1c2e,
      transparent: true,
      opacity: 0.62,
      roughness: 0.08,
      metalness: 0.15,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.65,
    })
  );
  const headlightMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xfffbeb,
      emissive: new THREE.Color(0xfef08a),
      emissiveIntensity: 0.35,
      roughness: 0.2,
    })
  );
  const brakeLightMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0x991b1b,
      emissive: new THREE.Color(0xef4444),
      emissiveIntensity: 0.25,
      roughness: 0.35,
    })
  );
  // Cône de phares volumétrique Fresnel sans arête dure
  const beamMat = registry.trackMaterial(createVolumetricConeMaterial(0xfff4bd, 0.0));
  const nitroMat = registry.trackMaterial(
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );

  const wheels: THREE.Object3D[] = [];
  let frontSteerPivot: THREE.Object3D | null = null;
  let riderPivot: THREE.Object3D | null = null;
  let riderCharacter: CharacterRig | null = null;
  const nitroFlames: THREE.Mesh[] = [];
  const proceduralOnlyNodes: THREE.Object3D[] = [];
  let isDisposed = false;
  registry.trackCallback(() => {
    isDisposed = true;
  });

  // Vrai projecteur dynamique nocturne (éclaire le relief du bitume devant le véhicule sans coût d'ombre)
  const nightHeadlight = new THREE.SpotLight(0xfff1c2, 0, 44, Math.PI / 4.1, 0.68, 1.45);
  nightHeadlight.position.set(0, 1.05, spec.category === 'moto' ? 0.92 : spec.dimensions.length * 0.48);
  const nightHeadlightTarget = new THREE.Object3D();
  nightHeadlightTarget.position.set(0, 0, 16);
  nightHeadlight.target = nightHeadlightTarget;
  nightHeadlight.visible = false;
  nightHeadlight.userData.keepWithGlb = true;
  nightHeadlightTarget.userData.keepWithGlb = true;
  bodyGroup.add(nightHeadlight, nightHeadlightTarget);

  const nightTaillightGlow = new THREE.PointLight(0xff2a2a, 0, 4.5, 1.8);
  nightTaillightGlow.position.set(0, 0.82, spec.category === 'moto' ? -1.15 : -spec.dimensions.length * 0.54);
  nightTaillightGlow.visible = false;
  nightTaillightGlow.userData.keepWithGlb = true;
  bodyGroup.add(nightTaillightGlow);

  const addHeadlightBeam = (parent: THREE.Object3D, x: number, y: number, z: number, len: number): void => {
    const coneGeo = registry.trackGeometry(new THREE.ConeGeometry(len * 0.26, len, 10, 1, true));
    coneGeo.rotateX(-Math.PI / 2);
    coneGeo.translate(0, 0, len * 0.5);
    const cone = new THREE.Mesh(coneGeo, beamMat);
    cone.position.set(x, y, z);
    cone.userData.keepWithGlb = true;
    parent.add(cone);
  };

  if (spec.category === 'moto') {
    const isTrail = vehicleId === 'trail150';
    const isSport = vehicleId === 'dr160';
    const wheelR = isTrail ? 0.37 : 0.33;
    const wheelW = isTrail ? 0.17 : 0.15;
    const baseLift = isTrail ? 0.12 : 0;

    // Roue arrière
    const rearWheel = createWheel(wheelR, wheelW, registry);
    rearWheel.position.set(0, wheelR, -0.74);
    bodyGroup.add(rearWheel);
    wheels.push(rearWheel);

    // Châssis & bloc moteur
    const engineBlock = new THREE.Mesh(
      registry.trackGeometry(new THREE.BoxGeometry(0.32, 0.34, 0.62)),
      darkMetalMat
    );
    engineBlock.position.set(0, 0.44 + baseLift, -0.05);
    engineBlock.castShadow = true;
    bodyGroup.add(engineBlock);

    // Pot d'échappement chromé
    const exhaust = new THREE.Mesh(
      registry.trackGeometry(new THREE.CylinderGeometry(0.055, 0.07, 0.85, 8)),
      chromeMat
    );
    exhaust.rotation.x = Math.PI / 2 - (isSport ? 0.24 : 0.08);
    exhaust.position.set(-0.22, 0.42 + baseLift, -0.45);
    bodyGroup.add(exhaust);

    // Flamme nitro à la sortie d'échappement
    const flameGeo = registry.trackGeometry(new THREE.ConeGeometry(0.11, 0.72, 7));
    flameGeo.rotateX(-Math.PI / 2);
    const flame = new THREE.Mesh(flameGeo, nitroMat);
    flame.position.set(-0.22, 0.44 + baseLift, -1.05);
    flame.visible = false;
    bodyGroup.add(flame);
    nitroFlames.push(flame);

    // Réservoir & carénage principal (recolorable)
    const tankGeo = isSport
      ? new THREE.BoxGeometry(0.38, 0.32, 0.74)
      : new THREE.BoxGeometry(0.34, 0.28, 0.64);
    const tank = new THREE.Mesh(registry.trackGeometry(tankGeo), paintMat);
    tank.position.set(0, 0.78 + baseLift, 0.14);
    tank.castShadow = true;
    bodyGroup.add(tank);

    // Flancs sportifs sur DR 160
    if (isSport) {
      const fairing = new THREE.Mesh(
        registry.trackGeometry(new THREE.BoxGeometry(0.46, 0.36, 0.54)),
        paintMat
      );
      fairing.position.set(0, 0.66 + baseLift, 0.36);
      fairing.rotation.x = -0.22;
      fairing.castShadow = true;
      bodyGroup.add(fairing);
    }

    // Selle biplace
    const seat = new THREE.Mesh(
      registry.trackGeometry(new THREE.BoxGeometry(0.34, 0.14, 0.78)),
      seatMat
    );
    seat.position.set(0, 0.74 + baseLift, -0.42);
    seat.castShadow = true;
    bodyGroup.add(seat);

    // Garde-boue arrière & porte-bagage Zem
    const rearFender = new THREE.Mesh(
      registry.trackGeometry(new THREE.BoxGeometry(0.28, 0.08, 0.42)),
      paintMat
    );
    rearFender.position.set(0, 0.68 + baseLift, -0.84);
    rearFender.rotation.x = -0.28;
    bodyGroup.add(rearFender);

    // Feu stop arrière
    const tailLight = new THREE.Mesh(
      registry.trackGeometry(new THREE.BoxGeometry(0.18, 0.1, 0.08)),
      brakeLightMat
    );
    tailLight.position.set(0, 0.73 + baseLift, -0.96);
    bodyGroup.add(tailLight);

    // Plaque TG-228
    const plate = createPlateMesh(textures, registry, 0.24, 0.12);
    plate.position.set(0, 0.56 + baseLift, -0.98);
    plate.rotation.y = Math.PI;
    bodyGroup.add(plate);

    // Ensemble fourche avant + guidon + roue avant directrice
    frontSteerPivot = new THREE.Group();
    frontSteerPivot.position.set(0, 0, 0.68);
    bodyGroup.add(frontSteerPivot);

    const frontWheel = createWheel(wheelR, wheelW, registry);
    frontWheel.position.set(0, wheelR, 0.06);
    frontSteerPivot.add(frontWheel);
    wheels.push(frontWheel);

    const forkGeo = registry.trackGeometry(new THREE.CylinderGeometry(0.032, 0.032, 0.82 + baseLift, 6));
    const leftFork = new THREE.Mesh(forkGeo, chromeMat);
    leftFork.position.set(0.12, 0.68 + baseLift * 0.5, -0.04);
    leftFork.rotation.x = 0.26;
    const rightFork = leftFork.clone();
    rightFork.position.x = -0.12;
    frontSteerPivot.add(leftFork, rightFork);

    // Garde-boue avant (haut sur Trail 150)
    const frontFender = new THREE.Mesh(
      registry.trackGeometry(new THREE.BoxGeometry(0.22, 0.07, 0.48)),
      paintMat
    );
    frontFender.position.set(0, isTrail ? 0.82 + baseLift : wheelR * 2 + 0.05, 0.08);
    frontFender.rotation.x = isTrail ? -0.15 : 0.1;
    frontSteerPivot.add(frontFender);

    // Guidon
    const handlebar = new THREE.Mesh(
      registry.trackGeometry(new THREE.CylinderGeometry(0.025, 0.025, 0.78, 6)),
      darkMetalMat
    );
    handlebar.rotation.z = Math.PI / 2;
    handlebar.position.set(0, 1.04 + baseLift, -0.12);
    frontSteerPivot.add(handlebar);

    // Tête de phare
    const headCowl = new THREE.Mesh(
      registry.trackGeometry(new THREE.BoxGeometry(0.28, 0.22, 0.22)),
      paintMat
    );
    headCowl.position.set(0, 0.96 + baseLift, 0.04);
    frontSteerPivot.add(headCowl);

    const lamp = new THREE.Mesh(
      registry.trackGeometry(new THREE.BoxGeometry(0.2, 0.14, 0.06)),
      headlightMat
    );
    lamp.position.set(0, 0.96 + baseLift, 0.16);
    frontSteerPivot.add(lamp);
    addHeadlightBeam(frontSteerPivot, 0, 0.92 + baseLift, 0.2, 11);

    // Pilote animé assis sur la moto (calé sur la selle des motos Blender)
    riderPivot = new THREE.Group();
    riderPivot.position.set(0, isTrail ? 0.34 : 0.24, -0.22);
    bodyGroup.add(riderPivot);

    const bikeStyle: BikeRiderStyle = isSport ? 'sport' : isTrail ? 'trail' : 'zem';
    riderCharacter = createCharacterMesh(outfitId, textures);
    riderCharacter.setSeatedPose(true, bikeStyle);
    riderPivot.add(riderCharacter.root);
    registry.trackCallback(() => riderCharacter?.dispose());
  } else {
    // Voitures : Taxi Lomé Clim ou Prado VIP 228
    const isPrado = vehicleId === 'prado';
    const w = spec.dimensions.width;
    const l = spec.dimensions.length;
    const wheelR = isPrado ? 0.44 : 0.36;
    const wheelW = isPrado ? 0.28 : 0.23;

    // 4 roues (avant directrices)
    const axleZFront = l * 0.31;
    const axleZRear = -l * 0.31;
    const trackHalfX = w * 0.48;

    const flPivot = new THREE.Group();
    flPivot.position.set(trackHalfX, wheelR, axleZFront);
    const flWheel = createWheel(wheelR, wheelW, registry);
    flPivot.add(flWheel);

    const frPivot = new THREE.Group();
    frPivot.position.set(-trackHalfX, wheelR, axleZFront);
    const frWheel = createWheel(wheelR, wheelW, registry);
    frPivot.add(frWheel);

    // Groupe conteneur pour synchroniser le braquage des 2 roues avant
    frontSteerPivot = new THREE.Group();
    bodyGroup.add(flPivot, frPivot);
    wheels.push(flWheel, frWheel);

    // Astuce propre : on synchronise flPivot/frPivot via un Proxy-hook sur frontSteerPivot.userData
    frontSteerPivot.userData = { leftPivot: flPivot, rightPivot: frPivot };

    const rlWheel = createWheel(wheelR, wheelW, registry);
    rlWheel.position.set(trackHalfX, wheelR, axleZRear);
    const rrWheel = createWheel(wheelR, wheelW, registry);
    rrWheel.position.set(-trackHalfX, wheelR, axleZRear);
    bodyGroup.add(rlWheel, rrWheel);
    wheels.push(rlWheel, rrWheel);

    // Bas de caisse
    const chassisH = isPrado ? 0.68 : 0.56;
    const chassisY = wheelR + chassisH * 0.46;
    const lowerBody = new THREE.Mesh(
      registry.trackGeometry(new THREE.BoxGeometry(w, chassisH, l)),
      paintMat
    );
    lowerBody.position.y = chassisY;
    lowerBody.castShadow = true;
    lowerBody.receiveShadow = true;
    bodyGroup.add(lowerBody);

    // Cabine haute
    const cabinW = w * 0.88;
    const cabinH = isPrado ? 0.68 : 0.52;
    const cabinL = isPrado ? l * 0.64 : l * 0.52;
    const cabinZ = isPrado ? -0.35 : -0.2;
    const cabin = new THREE.Mesh(
      registry.trackGeometry(new THREE.BoxGeometry(cabinW, cabinH, cabinL)),
      paintMat
    );
    cabin.position.set(0, chassisY + chassisH * 0.5 + cabinH * 0.48, cabinZ);
    cabin.castShadow = true;
    bodyGroup.add(cabin);

    // Vitres teintées (pare-brise, lunette et vitres latérales)
    const windows = new THREE.Mesh(
      registry.trackGeometry(new THREE.BoxGeometry(cabinW + 0.03, cabinH * 0.72, cabinL * 0.92)),
      glassMat
    );
    windows.position.set(0, cabin.position.y + 0.02, cabinZ);
    bodyGroup.add(windows);

    // Pare-chocs avant & arrière
    const bumperGeo = registry.trackGeometry(new THREE.BoxGeometry(w + 0.06, 0.24, 0.22));
    const frontBumper = new THREE.Mesh(bumperGeo, isPrado ? chromeMat : darkMetalMat);
    frontBumper.position.set(0, wheelR + 0.06, l * 0.5);
    const rearBumper = new THREE.Mesh(bumperGeo, isPrado ? chromeMat : darkMetalMat);
    rearBumper.position.set(0, wheelR + 0.06, -l * 0.5);
    bodyGroup.add(frontBumper, rearBumper);

    if (isPrado) {
      // Calandre chromée VIP + barres de toit + marchepieds
      const grille = new THREE.Mesh(
        registry.trackGeometry(new THREE.BoxGeometry(w * 0.62, 0.36, 0.08)),
        chromeMat
      );
      grille.position.set(0, chassisY + 0.06, l * 0.5 + 0.02);
      bodyGroup.add(grille);

      const railGeo = registry.trackGeometry(new THREE.BoxGeometry(0.08, 0.08, cabinL * 0.85));
      const railL = new THREE.Mesh(railGeo, chromeMat);
      railL.position.set(cabinW * 0.42, cabin.position.y + cabinH * 0.54, cabinZ);
      const railR = railL.clone();
      railR.position.x = -cabinW * 0.42;
      bodyGroup.add(railL, railR);
    } else {
      // Taxi Lomé : bandes noires latérales + enseigne lumineuse TAXI sur le toit
      const sideStripeGeo = registry.trackGeometry(new THREE.BoxGeometry(w + 0.04, 0.14, l * 0.94));
      const sideStripe = new THREE.Mesh(sideStripeGeo, darkMetalMat);
      sideStripe.position.set(0, chassisY + 0.04, 0);
      bodyGroup.add(sideStripe);

      const taxiTex = textures.getSignTexture('TAXI', 'LOMÉ 228', '#FACC15', '#111827');
      const taxiSignMat = registry.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: taxiTex,
          emissive: new THREE.Color(0xfacc15),
          emissiveIntensity: 0.45,
          roughness: 0.3,
        })
      );
      const taxiSign = new THREE.Mesh(
        registry.trackGeometry(new THREE.BoxGeometry(0.76, 0.24, 0.3)),
        taxiSignMat
      );
      taxiSign.position.set(0, cabin.position.y + cabinH * 0.5 + 0.12, 0.15);
      bodyGroup.add(taxiSign);
    }

    // Phares avant gauche & droite + faisceaux
    const lampGeo = registry.trackGeometry(new THREE.BoxGeometry(0.36, 0.18, 0.08));
    for (const side of [-1, 1]) {
      const hx = side * (w * 0.34);
      const hy = chassisY + 0.08;
      const lamp = new THREE.Mesh(lampGeo, headlightMat);
      lamp.position.set(hx, hy, l * 0.5 + 0.02);
      bodyGroup.add(lamp);
      addHeadlightBeam(bodyGroup, hx, hy - 0.04, l * 0.5 + 0.05, 13.5);

      const tail = new THREE.Mesh(lampGeo, brakeLightMat);
      tail.position.set(hx, hy, -l * 0.5 - 0.02);
      bodyGroup.add(tail);

      // Flammes nitro doubles à l'arrière
      const flameGeo = registry.trackGeometry(new THREE.ConeGeometry(0.14, 0.95, 7));
      flameGeo.rotateX(-Math.PI / 2);
      const flame = new THREE.Mesh(flameGeo, nitroMat);
      flame.position.set(side * 0.42, wheelR - 0.04, -l * 0.5 - 0.55);
      flame.visible = false;
      bodyGroup.add(flame);
      nitroFlames.push(flame);
    }

    // Plaque TG-228 arrière
    const plate = createPlateMesh(textures, registry, 0.52, 0.2);
    plate.position.set(0, chassisY - 0.08, -l * 0.5 - 0.05);
    plate.rotation.y = Math.PI;
    bodyGroup.add(plate);
  }

  // Enrichissement progressif via les 5 modèles `.glb` Blender (rotY = 0, avant +Z, base y = 0)
  const glbConfig = VEHICLE_GLB_CONFIG[vehicleId];
  for (const child of bodyGroup.children) {
    if (
      child !== riderPivot &&
      !nitroFlames.includes(child as THREE.Mesh) &&
      !child.userData.keepWithGlb
    ) {
      proceduralOnlyNodes.push(child);
    }
  }

  const remapVehicleMat = (mat: THREE.Material): THREE.Material => {
    switch (mat.name) {
      case 'paint_primary':
        return paintMat;
      case 'glass_tint':
        return glassMat;
      case 'headlight_emissive':
        return headlightMat;
      case 'taillight_emissive':
        return brakeLightMat;
      case 'chrome_metal':
        return chromeMat;
      default:
        return mat;
    }
  };

  void tryLoadCustomGlb(glbConfig.url).then((template) => {
    if (!template || isDisposed) {
      return;
    }
    const glbScene = template.clone(true);
    glbScene.rotation.y = glbConfig.rotY;
    glbScene.scale.setScalar(glbConfig.scale);

    const glbWheels: THREE.Object3D[] = [];
    glbScene.traverse((node) => {
      if (GLB_WHEEL_NAMES.has(node.name)) {
        glbWheels.push(node);
      }
      if (node instanceof THREE.Mesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        const origMat = node.material;
        if (Array.isArray(origMat)) {
          node.material = origMat.map((m) => (m instanceof THREE.Material ? remapVehicleMat(m) : m));
        } else if (origMat instanceof THREE.Material) {
          node.material = remapVehicleMat(origMat);
        }
      }
    });

    for (const procNode of proceduralOnlyNodes) {
      if (procNode === frontSteerPivot) {
        for (const sub of procNode.children) {
          if (!sub.userData.keepWithGlb) {
            sub.visible = false;
          }
        }
      } else {
        procNode.visible = false;
      }
    }

    if (glbWheels.length > 0) {
      wheels.length = 0;
      wheels.push(...glbWheels);
    }

    bodyGroup.add(glbScene);
  });

  return {
    id: vehicleId,
    category: spec.category,
    root,
    bodyGroup,
    wheels,
    frontSteerPivot,
    riderPivot,
    riderCharacter,
    applyColor(hex: string) {
      paintMat.color.set(hex);
    },
    setOutfit(nextOutfit: OutfitId) {
      riderCharacter?.setOutfit(nextOutfit);
    },
    setNightLights(intensity: number) {
      const clamped = Math.max(0, Math.min(1, intensity));
      headlightMat.emissiveIntensity = 0.25 + clamped * 2.1;
      const uOpacity = beamMat.uniforms.uOpacity;
      if (uOpacity) {
        uOpacity.value = clamped * 0.34;
      }
      const lightsOn = clamped > 0.05;
      nightHeadlight.visible = lightsOn;
      nightHeadlight.intensity = clamped * 55;
      nightTaillightGlow.visible = lightsOn;
      nightTaillightGlow.intensity = clamped * 2.4;
    },
    setBraking(braking: boolean) {
      brakeLightMat.emissiveIntensity = braking ? 2.2 : 0.35;
    },
    setBoosting(boosting: boolean) {
      for (const flame of nitroFlames) {
        flame.visible = boosting;
        if (boosting) {
          flame.scale.set(1, 1, 0.8 + Math.random() * 0.55);
        }
      }
    },
    dispose() {
      registry.disposeAll();
    },
  };
}
