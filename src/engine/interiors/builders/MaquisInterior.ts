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
 * Intérieur 3 : Maquis Plage du Mono — Terrasse bois tropicale sous paillote illuminée
 * face à l'Océan Atlantique animé ! (22 m × 20 m)
 */
export function buildMaquisInterior(ctx: InteriorBuildContext): BuiltInterior {
  const registry = new DisposableRegistry();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1b2d4b);
  scene.fog = new THREE.Fog(0x1b2d4b, 22, 65);

  const halfW = 11;
  const halfD = 10;
  const roofY = 5.4;

  // Ambiance bord de mer chaleureuse (guirlandes ambrées + ciel atlantique)
  scene.add(new THREE.HemisphereLight(0xffe0b2, 0x263859, 1.1));
  const dirLight = new THREE.DirectionalLight(0xffb86c, 1.25);
  dirLight.position.set(-8, 9, -6);
  scene.add(dirLight);
  const warmBarLight = new THREE.PointLight(0xffad42, 1.9, 26, 1.3);
  warmBarLight.position.set(0, 4.4, -1.5);
  scene.add(warmBarLight);

  // Sol terrasse bois chaleureux
  const woodTex = ctx.textures.woodDeck.clone();
  woodTex.repeat.set(7, 7);
  woodTex.needsUpdate = true;
  registry.trackTexture(woodTex);

  const floor = new THREE.Mesh(
    registry.trackGeometry(new THREE.PlaneGeometry(halfW * 2, halfD * 2)),
    registry.trackMaterial(new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.78 }))
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  // Plage & Océan Atlantique animé au Nord (vue panoramique ouverte face au joueur !)
  const beachStrip = new THREE.Mesh(
    registry.trackGeometry(new THREE.PlaneGeometry(60, 14)),
    registry.trackMaterial(
      new THREE.MeshStandardMaterial({ map: ctx.textures.sandTexture, color: 0xf4dca5, roughness: 0.94 })
    )
  );
  beachStrip.rotation.x = -Math.PI / 2;
  beachStrip.position.set(0, -0.25, -halfD - 7);
  scene.add(beachStrip);

  const oceanGeo = registry.trackGeometry(new THREE.PlaneGeometry(80, 42, 24, 8));
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMesh = new THREE.Mesh(
    oceanGeo,
    registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x0e7490,
        roughness: 0.25,
        metalness: 0.28,
      })
    )
  );
  oceanMesh.position.set(0, -0.35, -halfD - 34);
  scene.add(oceanMesh);

  // Silhouettes cocotiers en bord de plage
  const trunkMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.9 })
  );
  const leafMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.8 })
  );
  for (const px of [-13, -7, 8, 14]) {
    const trunk = new THREE.Mesh(
      registry.trackGeometry(new THREE.CylinderGeometry(0.18, 0.3, 6.2, 6)),
      trunkMat
    );
    trunk.position.set(px, 2.9, -halfD - 4.5);
    trunk.rotation.z = px > 0 ? -0.12 : 0.12;
    const crown = new THREE.Mesh(
      registry.trackGeometry(new THREE.ConeGeometry(2.6, 1.5, 7)),
      leafMat
    );
    crown.position.set(px + (px > 0 ? 0.45 : -0.45), 6.2, -halfD - 4.5);
    scene.add(trunk, crown);
  }

  // Balustrade bois côté océan + murs bambou/bois côtés Est/Ouest/Sud
  const timberMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x5c361c, roughness: 0.84 })
  );
  const rail = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(halfW * 2, 1.05, 0.24)),
    timberMat
  );
  rail.position.set(0, 0.52, -halfD);
  scene.add(rail);

  // Piliers de la grande paillote
  const pillarGeo = registry.trackGeometry(new THREE.CylinderGeometry(0.24, 0.28, roofY, 8));
  for (const [px, pz] of [
    [-halfW + 0.4, -halfD + 0.4],
    [halfW - 0.4, -halfD + 0.4],
    [-halfW + 0.4, 0],
    [halfW - 0.4, 0],
    [-halfW + 0.4, halfD - 0.4],
    [halfW - 0.4, halfD - 0.4],
  ] as ReadonlyArray<[number, number]>) {
    const p = new THREE.Mesh(pillarGeo, timberMat);
    p.position.set(px, roofY * 0.5, pz);
    scene.add(p);
  }

  // Mur Sud semi-ouvert (porte de sortie) + mur Est des records
  const wallMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x7c4a26, roughness: 0.86 })
  );
  const southWall = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(halfW * 2, roofY, 0.35)),
    wallMat
  );
  southWall.position.set(0, roofY * 0.5, halfD);
  const eastWall = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(0.35, roofY, halfD * 2)),
    wallMat
  );
  eastWall.position.set(halfW, roofY * 0.5, 0);
  const westWall = eastWall.clone();
  westWall.position.x = -halfW;
  scene.add(southWall, eastWall, westWall);

  // Grand toit en chaume conique
  const thatchRoof = new THREE.Mesh(
    registry.trackGeometry(new THREE.ConeGeometry(16.5, 4.2, 8)),
    registry.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xb68942, roughness: 0.94, side: THREE.DoubleSide })
    )
  );
  thatchRoof.position.set(0, roofY + 1.8, 0);
  scene.add(thatchRoof);

  // Guirlandes lumineuses chaudes suspendues sous la paillote
  const bulbGeo = registry.trackGeometry(new THREE.SphereGeometry(0.16, 8, 6));
  const bulbMat = registry.trackMaterial(new THREE.MeshBasicMaterial({ color: 0xfde047 }));
  const bulbs: THREE.Mesh[] = [];
  for (let i = -8; i <= 8; i += 2) {
    const b1 = new THREE.Mesh(bulbGeo, bulbMat);
    b1.position.set(i, roofY - 0.55 + Math.abs(i) * 0.04, -5.5);
    const b2 = new THREE.Mesh(bulbGeo, bulbMat);
    b2.position.set(i, roofY - 0.55 + Math.abs(i) * 0.04, 2.5);
    scene.add(b1, b2);
    bulbs.push(b1, b2);
  }

  // Comptoir DJ / Radio & Mode côté Ouest
  const barDesk = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(2.2, 1.2, 6.2)),
    timberMat
  );
  barDesk.position.set(-8.6, 0.6, -1.5);
  scene.add(barDesk);

  // Enceintes DJ
  const speakerMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 })
  );
  const spL = new THREE.Mesh(registry.trackGeometry(new THREE.BoxGeometry(0.9, 1.8, 0.9)), speakerMat);
  spL.position.set(-9.5, 0.9, -5.4);
  const spR = spL.clone();
  spR.position.z = 2.4;
  scene.add(spL, spR);

  // Mur lumineux des Records côté Est
  const boardTex = ctx.textures.getSignTexture(
    'MUR DES RECORDS 228',
    'CLASSEMENT LOMÉ • TOP PILOTES',
    '#FACC15',
    '#14532D'
  );
  const recordBoard = new THREE.Mesh(
    registry.trackGeometry(new THREE.PlaneGeometry(5.6, 2.2)),
    registry.trackMaterial(new THREE.MeshBasicMaterial({ map: boardTex }))
  );
  recordBoard.position.set(halfW - 0.25, 2.6, -1.0);
  recordBoard.rotation.y = -Math.PI / 2;
  scene.add(recordBoard);

  // Tables en bois conviviales
  const tableTopGeo = registry.trackGeometry(new THREE.CylinderGeometry(1.05, 1.05, 0.12, 10));
  const tableLegGeo = registry.trackGeometry(new THREE.CylinderGeometry(0.14, 0.2, 0.9, 6));
  for (const [tx, tz] of [
    [-2.5, 2.2],
    [3.2, 2.4],
  ] as ReadonlyArray<[number, number]>) {
    const top = new THREE.Mesh(tableTopGeo, timberMat);
    top.position.set(tx, 0.92, tz);
    const leg = new THREE.Mesh(tableLegGeo, timberMat);
    leg.position.set(tx, 0.45, tz);
    scene.add(top, leg);
  }

  const stations: InteriorStation[] = [
    {
      id: 'maquis_radio',
      label: 'PLATINES DJ & RADIO',
      sublabel: 'CHANGER DE STATION [E]',
      x: -6.0,
      z: -3.2,
      radius: 2.3,
      accentColor: '#38BDF8',
    },
    {
      id: 'maquis_outfits',
      label: 'BOUTIQUE TENUES 228',
      sublabel: 'WAX • BOUBOU • CASQUE PRO [E]',
      x: -6.0,
      z: 1.0,
      radius: 2.3,
      accentColor: '#EA580C',
    },
    {
      id: 'maquis_leaderboard',
      label: 'MUR DES RECORDS',
      sublabel: 'VOIR LE CLASSEMENT [E]',
      x: 8.2,
      z: -1.0,
      radius: 2.5,
      accentColor: '#FACC15',
    },
    {
      id: 'coastal_mission',
      label: 'DÉFI CÔTIER DU MONO',
      sublabel: 'COURSE BORD DE MER [E]',
      x: 0,
      z: -6.8,
      radius: 2.6,
      accentColor: '#22C55E',
    },
  ];

  const exitZone = { x: 0, z: halfD - 1.7, radius: 2.3 };
  const animHandles: AnimatedBeaconHandle[] = [
    createExitDoorVisual(scene, exitZone, halfD - 0.2, ctx.textures, registry),
  ];
  for (const st of stations) {
    animHandles.push(createStationBeacon(scene, st, ctx.textures, registry));
  }

  const obstacles: InteriorObstacle[] = [
    // Bar DJ
    { minX: -10.2, maxX: -7.2, minZ: -5.8, maxZ: 2.8 },
    // Tables centrales
    { minX: -3.7, maxX: -1.3, minZ: 1.0, maxZ: 3.4 },
    { minX: 2.0, maxX: 4.4, minZ: 1.2, maxZ: 3.6 },
  ];

  return {
    id: 'maquis_mono',
    scene,
    bounds: {
      minX: -halfW + 0.9,
      maxX: halfW - 0.9,
      minZ: -halfD + 0.9,
      maxZ: halfD - 0.9,
    },
    obstacles,
    spawnPoint: [0, halfD - 3.4],
    spawnHeadingRad: Math.PI,
    exitZone,
    stations,
    registry,
    update(_dt: number, elapsedSec: number) {
      // Vagues légères sur l'Océan Atlantique
      const posAttr = oceanMesh.geometry.getAttribute('position');
      if (posAttr instanceof THREE.BufferAttribute) {
        for (let i = 0; i < posAttr.count; i += 1) {
          const ox = posAttr.getX(i);
          const oz = posAttr.getZ(i);
          posAttr.setY(i, Math.sin(ox * 0.2 + elapsedSec * 2.1) * 0.16 + Math.cos(oz * 0.25 - elapsedSec * 1.5) * 0.12);
        }
        posAttr.needsUpdate = true;
      }

      // Légère pulsation chaleureuse des guirlandes
      const pulse = 0.92 + Math.sin(elapsedSec * 4.5) * 0.08;
      for (const b of bulbs) {
        b.scale.setScalar(pulse);
      }

      for (const h of animHandles) {
        h.update(elapsedSec);
      }
    },
  };
}
