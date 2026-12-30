import * as THREE from 'three';
import { DisposableRegistry } from '../../DisposableRegistry';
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
 * Intérieur 4 : Grand Marché Assigamé — Galerie couverte vibrante aux tissus Pagne Wax,
 * étals des Nana Benz, livraisons express multi-combos et borne recharge nitro gratuite ! (24 m × 22 m)
 */
export function buildGrandMarcheInterior(ctx: InteriorBuildContext): BuiltInterior {
  const registry = new DisposableRegistry();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x2a1810);
  scene.fog = new THREE.Fog(0x2a1810, 22, 54);

  const halfW = 12;
  const halfD = 11;
  const ceilingH = 7.4;

  // Éclairage marché chaud, lumineux et coloré
  scene.add(new THREE.HemisphereLight(0xfff1d6, 0x452212, 1.25));
  const dirLight = new THREE.DirectionalLight(0xffe1a8, 1.35);
  dirLight.position.set(7, 11, 5);
  scene.add(dirLight);
  const centerGlow = new THREE.PointLight(0xffb454, 1.5, 28, 1.4);
  centerGlow.position.set(0, 5.8, -1);
  scene.add(centerGlow);

  // Sol pavé ocre du Grand Marché
  const floor = new THREE.Mesh(
    registry.trackGeometry(new THREE.PlaneGeometry(halfW * 2, halfD * 2)),
    registry.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xd6bfa2, roughness: 0.9 })
    )
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  // Murs ocre chaud + charpente métallique couverte
  const wallMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xe6b882, roughness: 0.84 })
  );
  const terracottaMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xc2410c, roughness: 0.72 })
  );
  const woodMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x6b3e1f, roughness: 0.85 })
  );
  const waxMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: ctx.textures.pagneWax,
      roughness: 0.68,
      side: THREE.DoubleSide,
    })
  );

  const northWall = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(halfW * 2, ceilingH, 0.4)),
    wallMat
  );
  northWall.position.set(0, ceilingH * 0.5, -halfD);
  const southWall = northWall.clone();
  southWall.position.z = halfD;
  const westWall = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(0.4, ceilingH, halfD * 2)),
    wallMat
  );
  westWall.position.set(-halfW, ceilingH * 0.5, 0);
  const eastWall = westWall.clone();
  eastWall.position.x = halfW;

  const roof = new THREE.Mesh(
    registry.trackGeometry(new THREE.PlaneGeometry(halfW * 2, halfD * 2)),
    terracottaMat
  );
  roof.rotation.x = Math.PI / 2;
  roof.position.y = ceilingH;
  scene.add(northWall, southWall, westWall, eastWall, roof);

  // Arches et poutres de la halle couverte
  const beamMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x431407, roughness: 0.7 })
  );
  for (let bz = -7; bz <= 7; bz += 4.6) {
    const beam = new THREE.Mesh(
      registry.trackGeometry(new THREE.BoxGeometry(halfW * 2 - 0.5, 0.35, 0.35)),
      beamMat
    );
    beam.position.set(0, ceilingH - 0.6, bz);
    scene.add(beam);
  }

  // Grande bannière Assigamé au fond
  const bannerTex = ctx.textures.getSignTexture(
    'GRAND MARCHÉ ASSIGAMÉ',
    'NANA BENZ • TISSUS WAX • EXPRESS 228',
    '#FACC15',
    '#9A3412'
  );
  const banner = new THREE.Mesh(
    registry.trackGeometry(new THREE.PlaneGeometry(11.5, 2.5)),
    registry.trackMaterial(new THREE.MeshBasicMaterial({ map: bannerTex }))
  );
  banner.position.set(0, 5.2, -halfD + 0.35);
  scene.add(banner);

  // Étals colorés garnis de tissus Wax & paniers d'épices sur les côtés Est/Ouest et Nord
  const obstacles: InteriorObstacle[] = [];
  const spiceColors = [0xea580c, 0xfacc15, 0x15803d, 0xdc2626, 0x1d4ed8];

  const addStall = (x: number, z: number, rotY: number): void => {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.rotation.y = rotY;

    const counter = new THREE.Mesh(
      registry.trackGeometry(new THREE.BoxGeometry(3.4, 1.05, 1.5)),
      woodMat
    );
    counter.position.y = 0.525;
    group.add(counter);

    // Auvent tissu Pagne Wax incliné
    const awning = new THREE.Mesh(
      registry.trackGeometry(new THREE.PlaneGeometry(3.8, 2.3)),
      waxMat
    );
    awning.position.set(0, 2.95, 0.35);
    awning.rotation.x = -Math.PI * 0.38;
    group.add(awning);

    // Rouleaux de tissus Wax empilés sur l'étal
    for (let i = 0; i < 3; i += 1) {
      const col = spiceColors[(Math.abs(Math.floor(x + z)) + i) % spiceColors.length] ?? 0xea580c;
      const roll = new THREE.Mesh(
        registry.trackGeometry(new THREE.CylinderGeometry(0.18, 0.18, 0.9, 8)),
        registry.trackMaterial(new THREE.MeshStandardMaterial({ color: col, roughness: 0.72 }))
      );
      roll.rotation.z = Math.PI / 2;
      roll.position.set(-1.0 + i * 1.0, 1.24, 0);
      group.add(roll);
    }

    // Poteaux de l'étal
    const postGeo = registry.trackGeometry(new THREE.CylinderGeometry(0.07, 0.08, 3.1, 6));
    for (const sx of [-1.6, 1.6]) {
      const post = new THREE.Mesh(postGeo, woodMat);
      post.position.set(sx, 1.55, -0.6);
      group.add(post);
    }

    scene.add(group);
  };

  // Étals Ouest & Est + Comptoir Central Express Nord
  addStall(-9.4, -4.5, Math.PI / 2);
  addStall(-9.4, 1.8, Math.PI / 2);
  addStall(9.4, -4.5, -Math.PI / 2);
  addStall(9.4, 1.8, -Math.PI / 2);
  addStall(0, -8.2, 0);

  obstacles.push(
    { minX: -11.0, maxX: -8.0, minZ: -6.4, maxZ: -2.6 },
    { minX: -11.0, maxX: -8.0, minZ: -0.1, maxZ: 3.7 },
    { minX: 8.0, maxX: 11.0, minZ: -6.4, maxZ: -2.6 },
    { minX: 8.0, maxX: 11.0, minZ: -0.1, maxZ: 3.7 },
    { minX: -2.2, maxX: 2.2, minZ: -9.4, maxZ: -7.0 }
  );

  // Borne cylindrique Nitro Bleue (Ravitaillement Nitro Gratuit) côté Est
  const nitroTank = new THREE.Mesh(
    registry.trackGeometry(new THREE.CylinderGeometry(0.55, 0.55, 2.2, 14)),
    registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x0284c7,
        emissive: new THREE.Color(0x38bdf8),
        emissiveIntensity: 0.75,
        roughness: 0.25,
        metalness: 0.5,
      })
    )
  );
  nitroTank.position.set(9.2, 1.1, 6.2);
  scene.add(nitroTank);
  obstacles.push({ minX: 8.3, maxX: 10.1, minZ: 5.3, maxZ: 7.1 });

  const stations: InteriorStation[] = [
    {
      id: 'assigame_express',
      label: 'EXPRESS ASSIGAMÉ',
      sublabel: 'LIVRAISON MULTI-COMBO [E]',
      x: 0,
      z: -5.4,
      radius: 2.8,
      accentColor: '#EA580C',
    },
    {
      id: 'assigame_outfits',
      label: 'ATELIER PAGNE WAX',
      sublabel: 'ESSAYER LES TENUES 228 [E]',
      x: -6.4,
      z: -1.4,
      radius: 2.5,
      accentColor: '#FACC15',
    },
    {
      id: 'assigame_nitro',
      label: 'RAVITAILLEMENT NITRO',
      sublabel: 'RECHARGE GRATUITE 100 % [E]',
      x: 6.8,
      z: 5.6,
      radius: 2.6,
      accentColor: '#38BDF8',
    },
  ];

  const exitZone = { x: 0, z: halfD - 1.8, radius: 2.3 };
  const animHandles: AnimatedBeaconHandle[] = [
    createExitDoorVisual(scene, exitZone, halfD - 0.2, ctx.textures, registry),
  ];
  for (const st of stations) {
    animHandles.push(createStationBeacon(scene, st, ctx.textures, registry));
  }

  return {
    id: 'grand_marche',
    scene,
    bounds: {
      minX: -halfW + 0.9,
      maxX: halfW - 0.9,
      minZ: -halfD + 0.9,
      maxZ: halfD - 0.9,
    },
    obstacles,
    spawnPoint: [0, halfD - 3.6],
    spawnHeadingRad: Math.PI,
    exitZone,
    stations,
    registry,
    update(_dt: number, elapsedSec: number) {
      nitroTank.rotation.y = elapsedSec * 1.4;
      for (const h of animHandles) {
        h.update(elapsedSec);
      }
    },
  };
}
