import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { DisposableRegistry } from '../../DisposableRegistry';
import { createVolumetricConeMaterial } from '../../graphics/VolumetricAndPostFx';
import {
  type AnimatedBeaconHandle,
  type BuiltInterior,
  type InteriorBuildContext,
  type InteriorObstacle,
  type InteriorStation,
  createExitDoorVisual,
  createStationBeacon,
} from '../InteriorTypes';

/**
 * Intérieur 1 : Hôtel 2 Février — Grand Lobby Marbré & Salon Panoramique VIP (24 m × 22 m).
 */
export function buildHotelVipInterior(ctx: InteriorBuildContext): BuiltInterior {
  const registry = new DisposableRegistry();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x161c2e);
  scene.fog = new THREE.Fog(0x161c2e, 24, 58);

  const halfW = 12;
  const halfD = 11;
  const ceilingH = 7.8;

  // Éclairage luxueux chaud + reflets panoramiques
  scene.add(new THREE.HemisphereLight(0xfff5dc, 0x3b2f26, 1.15));
  const dirLight = new THREE.DirectionalLight(0xffe7b8, 1.25);
  dirLight.position.set(6, 11, 4);
  scene.add(dirLight);
  const lobbyGlow = new THREE.PointLight(0xffd275, 1.8, 28, 1.4);
  lobbyGlow.position.set(0, 6.4, 0);
  scene.add(lobbyGlow);

  // Sol marbre beige/or PBR + Réflexion Planaire (Reflector 512×512 en 'auto'/'high', coupé en 'eco')
  const usePlanarReflection = ctx.quality !== 'eco' && ctx.effectiveQuality !== 'eco';
  if (usePlanarReflection) {
    const mirrorGeo = registry.trackGeometry(new THREE.PlaneGeometry(halfW * 2 - 0.6, halfD * 2 - 0.6));
    const reflector = new Reflector(mirrorGeo, {
      color: 0x9b9284,
      textureWidth: 512,
      textureHeight: 512,
      clipBias: 0.003,
      multisample: 0,
    });
    reflector.rotation.x = -Math.PI / 2;
    reflector.position.y = -0.01;
    scene.add(reflector);
    registry.trackCallback(() => reflector.dispose());
  }

  const marbleTex = ctx.textures.marbleFloor.clone();
  marbleTex.repeat.set(7, 7);
  marbleTex.needsUpdate = true;
  registry.trackTexture(marbleTex);

  const marbleNorm = ctx.textures.marbleNormal.clone();
  marbleNorm.repeat.set(7, 7);
  marbleNorm.needsUpdate = true;
  registry.trackTexture(marbleNorm);

  const marbleRough = ctx.textures.marbleRoughness.clone();
  marbleRough.repeat.set(7, 7);
  marbleRough.needsUpdate = true;
  registry.trackTexture(marbleRough);

  const floorMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: marbleTex,
      normalMap: marbleNorm,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: marbleRough,
      roughness: 0.35,
      metalness: 0.16,
      transparent: usePlanarReflection,
      opacity: usePlanarReflection ? 0.72 : 1.0,
    })
  );
  const floor = new THREE.Mesh(registry.trackGeometry(new THREE.PlaneGeometry(halfW * 2, halfD * 2)), floorMat);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  // Tapis rouge/or d'honneur au centre
  const carpetMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.88 })
  );
  const carpet = new THREE.Mesh(registry.trackGeometry(new THREE.PlaneGeometry(4.4, 15.5)), carpetMat);
  carpet.rotation.x = -Math.PI / 2;
  carpet.position.set(0, 0.02, 1.2);
  scene.add(carpet);

  // Murs crème / doré & plafond à caissons
  const wallMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xeae1d1, roughness: 0.72 })
  );
  const goldMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xd4a234, roughness: 0.28, metalness: 0.78 })
  );
  const darkWoodMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x3b2416, roughness: 0.65 })
  );

  // Mur Sud (entrée/sortie) + Murs Est/Ouest
  const southWall = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(halfW * 2, ceilingH, 0.4)),
    wallMat
  );
  southWall.position.set(0, ceilingH * 0.5, halfD);
  const westWall = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(0.4, ceilingH, halfD * 2)),
    wallMat
  );
  westWall.position.set(-halfW, ceilingH * 0.5, 0);
  const eastWall = westWall.clone();
  eastWall.position.x = halfW;

  const ceiling = new THREE.Mesh(
    registry.trackGeometry(new THREE.PlaneGeometry(halfW * 2, halfD * 2)),
    registry.trackMaterial(new THREE.MeshStandardMaterial({ color: 0xf8f3e9, roughness: 0.85 }))
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = ceilingH;
  scene.add(southWall, westWall, eastWall, ceiling);

  // Grande baie vitrée panoramique au Nord surplombant la silhouette illuminée de Lomé
  const windowGlassMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.24,
      roughness: 0.1,
      metalness: 0.7,
    })
  );
  const panoramicWindow = new THREE.Mesh(
    registry.trackGeometry(new THREE.PlaneGeometry(halfW * 2 - 1, ceilingH - 1)),
    windowGlassMat
  );
  panoramicWindow.position.set(0, ceilingH * 0.5, -halfD + 0.15);
  scene.add(panoramicWindow);

  // Montants dorés de la baie vitrée + rayons de lumière volumétriques traversant la baie
  for (let x = -10; x <= 10; x += 4) {
    const mullion = new THREE.Mesh(
      registry.trackGeometry(new THREE.BoxGeometry(0.24, ceilingH, 0.3)),
      goldMat
    );
    mullion.position.set(x, ceilingH * 0.5, -halfD + 0.15);
    scene.add(mullion);
  }

  if (usePlanarReflection) {
    const shaftMat = registry.trackMaterial(createVolumetricConeMaterial(0xffe6b3, 0.15));
    const shaftGeo = registry.trackGeometry(new THREE.CylinderGeometry(1.1, 2.8, 9.5, 12, 1, true));
    for (const sx of [-6.5, 0, 6.5]) {
      const shaft = new THREE.Mesh(shaftGeo, shaftMat);
      shaft.position.set(sx, 3.8, -halfD + 2.8);
      shaft.rotation.x = 0.55;
      scene.add(shaft);
    }
  }

  // Skyline de Lomé stylisée derrière la baie panoramique
  const skylineGroup = new THREE.Group();
  skylineGroup.position.set(0, -1, -halfD - 14);
  const skyBuildingMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: ctx.textures.facadeDiffuse,
      emissiveMap: ctx.textures.facadeEmissive,
      emissive: new THREE.Color(0xfcd34d),
      emissiveIntensity: 0.9,
      color: 0x64748b,
      roughness: 0.6,
    })
  );
  const skyHeights = [14, 22, 11, 28, 18, 25, 16, 20, 12];
  for (let i = 0; i < skyHeights.length; i += 1) {
    const h = skyHeights[i] ?? 15;
    const bx = -20 + i * 5;
    const tower = new THREE.Mesh(
      registry.trackGeometry(new THREE.BoxGeometry(3.8, h, 3.8)),
      skyBuildingMat
    );
    tower.position.set(bx, h * 0.5 - 6, -(i % 3) * 4);
    skylineGroup.add(tower);
  }
  scene.add(skylineGroup);

  // Colonnes marbrées à chapiteaux dorés
  const colGeo = registry.trackGeometry(new THREE.CylinderGeometry(0.5, 0.56, ceilingH, 12));
  const capGeo = registry.trackGeometry(new THREE.CylinderGeometry(0.75, 0.55, 0.45, 12));
  const colCoords: Array<[number, number]> = [
    [-7.5, -5.5],
    [7.5, -5.5],
    [-7.5, 3.5],
    [7.5, 3.5],
  ];
  for (const [cx, cz] of colCoords) {
    const col = new THREE.Mesh(colGeo, wallMat);
    col.position.set(cx, ceilingH * 0.5, cz);
    const capTop = new THREE.Mesh(capGeo, goldMat);
    capTop.position.set(cx, ceilingH - 0.25, cz);
    const capBot = new THREE.Mesh(capGeo, goldMat);
    capBot.position.set(cx, 0.22, cz);
    scene.add(col, capTop, capBot);
  }

  // Lustre doré monumental suspendu au centre
  const chandelier = new THREE.Group();
  chandelier.position.set(0, ceilingH - 1.4, -0.5);
  const ring1 = new THREE.Mesh(registry.trackGeometry(new THREE.TorusGeometry(2.3, 0.12, 8, 24)), goldMat);
  ring1.rotation.x = Math.PI / 2;
  const ring2 = new THREE.Mesh(registry.trackGeometry(new THREE.TorusGeometry(1.4, 0.1, 8, 20)), goldMat);
  ring2.rotation.x = Math.PI / 2;
  ring2.position.y = -0.65;
  const bulbMat = registry.trackMaterial(
    new THREE.MeshBasicMaterial({ color: 0xfef3c7 })
  );
  const coreBulb = new THREE.Mesh(registry.trackGeometry(new THREE.SphereGeometry(0.45, 10, 8)), bulbMat);
  coreBulb.position.y = -0.35;
  chandelier.add(ring1, ring2, coreBulb);
  scene.add(chandelier);

  // Comptoir Conciergerie VIP (au Nord-Centre)
  const desk = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(6.8, 1.25, 1.9)),
    darkWoodMat
  );
  desk.position.set(0, 0.625, -6.2);
  const deskTop = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(7.1, 0.14, 2.1)),
    goldMat
  );
  deskTop.position.set(0, 1.28, -6.2);
  scene.add(desk, deskTop);

  // Enseigne Conciergerie VIP derrière le comptoir
  const vipSignTex = ctx.textures.getSignTexture(
    'CONCIERGERIE VIP',
    'CONTRATS ×2.8 FCFA • 2 FÉVRIER',
    '#FACC15',
    '#1E1B4B'
  );
  const vipSign = new THREE.Mesh(
    registry.trackGeometry(new THREE.PlaneGeometry(5.6, 1.65)),
    registry.trackMaterial(new THREE.MeshBasicMaterial({ map: vipSignTex }))
  );
  vipSign.position.set(0, 3.2, -7.2);
  scene.add(vipSign);

  // Drapeau du Togo protocolaire dans le lobby
  const flagPole = new THREE.Mesh(
    registry.trackGeometry(new THREE.CylinderGeometry(0.05, 0.06, 3.8, 8)),
    goldMat
  );
  flagPole.position.set(-4.6, 1.9, -6.8);
  const flagCloth = new THREE.Mesh(
    registry.trackGeometry(new THREE.PlaneGeometry(1.5, 0.95)),
    registry.trackMaterial(
      new THREE.MeshStandardMaterial({ map: ctx.textures.togoFlag, side: THREE.DoubleSide })
    )
  );
  flagCloth.position.set(-3.85, 3.2, -6.8);
  scene.add(flagPole, flagCloth);

  // Salon lounge gauche & droite (canapés velours + tables basses)
  const sofaMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.85 })
  );
  for (const side of [-1, 1]) {
    const sofa = new THREE.Mesh(registry.trackGeometry(new THREE.BoxGeometry(1.3, 0.95, 4.4)), sofaMat);
    sofa.position.set(side * 9.5, 0.48, -0.5);
    const table = new THREE.Mesh(registry.trackGeometry(new THREE.BoxGeometry(1.2, 0.48, 2.2)), goldMat);
    table.position.set(side * 7.6, 0.24, -0.5);
    scene.add(sofa, table);
  }

  const stations: InteriorStation[] = [
    {
      id: 'vip_mission',
      label: 'CONTRAT VIP ×2.8',
      sublabel: 'LANCER COURSE PRESTIGE [E]',
      x: 0,
      z: -3.6,
      radius: 2.8,
      accentColor: '#FACC15',
    },
  ];

  const exitZone = { x: 0, z: halfD - 1.8, radius: 2.3 };
  const animHandles: AnimatedBeaconHandle[] = [
    createExitDoorVisual(scene, exitZone, halfD - 0.2, ctx.textures, registry),
  ];
  for (const st of stations) {
    animHandles.push(createStationBeacon(scene, st, ctx.textures, registry));
  }

  const obstacles: InteriorObstacle[] = [
    // Comptoir conciergerie
    { minX: -3.8, maxX: 3.8, minZ: -7.5, maxZ: -5.0 },
    // Salons latéraux
    { minX: -10.8, maxX: -6.8, minZ: -3.0, maxZ: 2.0 },
    { minX: 6.8, maxX: 10.8, minZ: -3.0, maxZ: 2.0 },
  ];

  return {
    id: 'hotel_2_fevrier',
    scene,
    bounds: {
      minX: -halfW + 0.9,
      maxX: halfW - 0.9,
      minZ: -halfD + 0.9,
      maxZ: halfD - 0.9,
    },
    obstacles,
    spawnPoint: [0, halfD - 3.6],
    spawnHeadingRad: Math.PI, // Regarde vers -Z (conciergerie & baie vitrée)
    exitZone,
    stations,
    registry,
    update(_dt: number, elapsedSec: number) {
      chandelier.rotation.y = elapsedSec * 0.25;
      for (const h of animHandles) {
        h.update(elapsedSec);
      }
    },
  };
}
