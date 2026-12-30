import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OUTFITS, VEHICLES } from '../../shared/catalog';
import type { OutfitId, VehicleCategory, VehicleId } from '../../shared/types';
import { DisposableRegistry } from '../DisposableRegistry';
import { createVolumetricConeMaterial } from '../graphics/VolumetricAndPostFx';
import type { ProceduralTextures } from './ProceduralTextures';

export interface CharacterRig {
  readonly root: THREE.Group;
  readonly leftArm: THREE.Object3D;
  readonly rightArm: THREE.Object3D;
  readonly leftLeg: THREE.Object3D;
  readonly rightLeg: THREE.Object3D;
  setOutfit(outfitId: OutfitId): void;
  animateWalk(phase: number, speedNorm: number): void;
  setSeatedPose(seated: boolean): void;
  dispose(): void;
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

const VEHICLE_GLB_CONFIG: Partial<
  Record<VehicleId, { readonly url: string; readonly scale: number; readonly rotY: number }>
> = {
  dr160: { url: '/models/dr160.glb', scale: 1.06, rotY: Math.PI },
};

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
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.72 })
  );
  const pantsMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 })
  );
  const accentMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.65 })
  );
  const helmetMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.28, metalness: 0.35 })
  );
  const visorMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.12,
      metalness: 0.85,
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

  // Bras gauche & droit (pivots à l'épaule)
  const armGeo = registry.trackGeometry(new THREE.BoxGeometry(0.13, 0.48, 0.13));
  armGeo.translate(0, -0.22, 0);
  const handGeo = registry.trackGeometry(new THREE.BoxGeometry(0.11, 0.11, 0.11));
  handGeo.translate(0, -0.48, 0);

  const leftArm = new THREE.Group();
  leftArm.position.set(-0.31, 1.3, 0);
  leftArm.add(new THREE.Mesh(armGeo, torsoMat), new THREE.Mesh(handGeo, skinMat));
  root.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.31, 1.3, 0);
  rightArm.add(new THREE.Mesh(armGeo, torsoMat), new THREE.Mesh(handGeo, skinMat));
  root.add(rightArm);

  // Jambes gauche & droite (pivots aux hanches)
  const legGeo = registry.trackGeometry(new THREE.BoxGeometry(0.16, 0.64, 0.17));
  legGeo.translate(0, -0.32, 0);
  const footGeo = registry.trackGeometry(new THREE.BoxGeometry(0.17, 0.12, 0.25));
  footGeo.translate(0, -0.68, 0.04);

  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.12, 0.76, 0);
  leftLeg.add(new THREE.Mesh(legGeo, pantsMat), new THREE.Mesh(footGeo, shoeMat));
  root.add(leftLeg);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.12, 0.76, 0);
  rightLeg.add(new THREE.Mesh(legGeo, pantsMat), new THREE.Mesh(footGeo, shoeMat));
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

  const setOutfit = (nextId: OutfitId): void => {
    const spec = OUTFITS[nextId];
    torsoMat.color.set(spec.primaryColor);
    pantsMat.color.set(spec.secondaryColor);
    accentMat.color.set(spec.accentColor);

    if (nextId === 'pagne_wax') {
      torsoMat.map = textures.pagneWax;
      torsoMat.color.setHex(0xffffff);
    } else {
      torsoMat.map = null;
    }
    torsoMat.needsUpdate = true;

    boubouSkirt.visible = nextId === 'boubou_royal';
    helmetGroup.visible = spec.hasHelmet;
    hairCap.visible = !spec.hasHelmet;
    if (spec.helmetColor) {
      helmetMat.color.set(spec.helmetColor);
    }
  };

  setOutfit(outfitId);

  const setSeatedPose = (seated: boolean): void => {
    footShadow.visible = !seated;
    if (seated) {
      leftLeg.rotation.x = -0.82;
      rightLeg.rotation.x = -0.82;
      leftLeg.rotation.z = -0.18;
      rightLeg.rotation.z = 0.18;
      leftArm.rotation.x = -0.78;
      rightArm.rotation.x = -0.78;
      leftArm.rotation.z = 0.12;
      rightArm.rotation.z = -0.12;
      torsoMesh.rotation.x = 0.18;
    } else {
      leftLeg.rotation.set(0, 0, 0);
      rightLeg.rotation.set(0, 0, 0);
      leftArm.rotation.set(0, 0, 0);
      rightArm.rotation.set(0, 0, 0);
      torsoMesh.rotation.x = 0;
    }
  };

  const animateWalk = (phase: number, speedNorm: number): void => {
    const amp = Math.min(1, Math.max(0, speedNorm)) * 0.65;
    leftLeg.rotation.x = Math.sin(phase) * amp;
    rightLeg.rotation.x = -Math.sin(phase) * amp;
    leftArm.rotation.x = -Math.sin(phase) * amp * 0.8;
    rightArm.rotation.x = Math.sin(phase) * amp * 0.8;
    root.position.y = Math.abs(Math.sin(phase)) * 0.04 * speedNorm;
  };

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

    // Pilote animé assis sur la moto
    riderPivot = new THREE.Group();
    riderPivot.position.set(0, 0.34 + baseLift, -0.2);
    bodyGroup.add(riderPivot);

    riderCharacter = createCharacterMesh(outfitId, textures);
    riderCharacter.setSeatedPose(true);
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

  // Enrichissement progressif via modèle `.glb` Sculta / Blender s'il existe pour ce véhicule
  const glbConfig = VEHICLE_GLB_CONFIG[vehicleId];
  if (glbConfig) {
    for (const child of bodyGroup.children) {
      if (
        child !== riderPivot &&
        !nitroFlames.includes(child as THREE.Mesh) &&
        !child.userData.keepWithGlb
      ) {
        proceduralOnlyNodes.push(child);
      }
    }

    void tryLoadCustomGlb(glbConfig.url).then((template) => {
      if (!template || isDisposed) {
        return;
      }
      const glbScene = template.clone(true);
      glbScene.rotation.y = glbConfig.rotY;
      glbScene.scale.setScalar(glbConfig.scale);

      const glbWheels: THREE.Object3D[] = [];
      glbScene.traverse((node) => {
        if (node.name === 'wheel_front' || node.name === 'wheel_rear') {
          glbWheels.push(node);
        }
        if (node instanceof THREE.Mesh) {
          node.castShadow = true;
          node.receiveShadow = true;
          const origMat = node.material;
          if (origMat instanceof THREE.Material) {
            if (origMat.name === 'paint_primary') {
              node.material = paintMat;
            } else if (origMat.name === 'headlight_emissive') {
              node.material = headlightMat;
            } else if (origMat.name === 'taillight_emissive') {
              node.material = brakeLightMat;
            }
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
  }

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
