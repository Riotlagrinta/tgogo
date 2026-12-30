import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { VEHICLE_LIST } from '../../../shared/catalog';
import type { PlayerSave, VehicleId } from '../../../shared/types';
import { DisposableRegistry } from '../../DisposableRegistry';
import { createVolumetricConeMaterial } from '../../graphics/VolumetricAndPostFx';
import { type VehicleRig, createVehicleMesh } from '../../world/VehicleFactory';
import {
  type AnimatedBeaconHandle,
  type BuiltInterior,
  type InteriorBuildContext,
  type InteriorObstacle,
  type InteriorStation,
  createExitDoorVisual,
  createStationBeacon,
} from '../InteriorTypes';

interface TurntableDisplay {
  readonly id: VehicleId;
  readonly pivot: THREE.Group;
  readonly rig: VehicleRig;
  readonly ringMat: THREE.MeshBasicMaterial;
}

/**
 * Intérieur 2 : Garage 228 Moto Lab — Atelier Mécanique & Showroom avec les 5 véhicules TGOGO
 * exposés sur 5 podiums 3D rotatifs bien espacés sous projecteurs ! (29 m × 22 m)
 */
export function buildGarageInterior(ctx: InteriorBuildContext): BuiltInterior {
  const registry = new DisposableRegistry();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x111827);
  scene.fog = new THREE.Fog(0x111827, 26, 56);

  const halfW = 14.5;
  const halfD = 11;
  const ceilingH = 6.8;

  scene.add(new THREE.HemisphereLight(0xf1f5f9, 0x1f2937, 1.05));
  const dirLight = new THREE.DirectionalLight(0xfffbeb, 1.3);
  dirLight.position.set(5, 10, 6);
  scene.add(dirLight);
  const warmSpot = new THREE.PointLight(0xfef08a, 1.6, 26, 1.3);
  warmSpot.position.set(0, 5.8, -1.5);
  scene.add(warmSpot);

  // Sol époxy atelier PBR + Réflexion Planaire (Reflector 512×512 en 'auto'/'high', désactivé en 'eco')
  const usePlanarReflection = ctx.quality !== 'eco' && ctx.effectiveQuality !== 'eco';
  if (usePlanarReflection) {
    const mirrorGeo = registry.trackGeometry(new THREE.PlaneGeometry(halfW * 2 - 2.4, halfD * 2 - 3.0));
    const reflector = new Reflector(mirrorGeo, {
      color: 0x526072,
      textureWidth: 512,
      textureHeight: 512,
      clipBias: 0.003,
      multisample: 0,
    });
    reflector.rotation.x = -Math.PI / 2;
    reflector.position.set(0, -0.01, -0.5);
    scene.add(reflector);
    registry.trackCallback(() => reflector.dispose());
  }

  const floorTex = ctx.textures.concreteWorkshop.clone();
  floorTex.repeat.set(9, 8);
  floorTex.needsUpdate = true;
  registry.trackTexture(floorTex);

  const floorNorm = ctx.textures.concreteNormal.clone();
  floorNorm.repeat.set(9, 8);
  floorNorm.needsUpdate = true;
  registry.trackTexture(floorNorm);

  const floorRough = ctx.textures.concreteRoughness.clone();
  floorRough.repeat.set(9, 8);
  floorRough.needsUpdate = true;
  registry.trackTexture(floorRough);

  const floor = new THREE.Mesh(
    registry.trackGeometry(new THREE.PlaneGeometry(halfW * 2, halfD * 2)),
    registry.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: floorTex,
        normalMap: floorNorm,
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughnessMap: floorRough,
        roughness: 0.45,
        metalness: 0.22,
        transparent: usePlanarReflection,
        opacity: usePlanarReflection ? 0.78 : 1.0,
      })
    )
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  // Murs industriels gris acier + bandeau rouge/jaune 228
  const wallMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.78 })
  );
  const redTrimMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.55 })
  );
  const yellowTrimMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.5 })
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

  const ceiling = new THREE.Mesh(
    registry.trackGeometry(new THREE.PlaneGeometry(halfW * 2, halfD * 2)),
    registry.trackMaterial(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9 }))
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = ceilingH;
  scene.add(northWall, southWall, westWall, eastWall, ceiling);

  // Bandes décoratives rouge et jaune sur les murs
  const stripeNorthRed = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(halfW * 2 - 0.5, 0.65, 0.46)),
    redTrimMat
  );
  stripeNorthRed.position.set(0, 4.6, -halfD + 0.05);
  const stripeNorthYellow = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(halfW * 2 - 0.5, 0.22, 0.48)),
    yellowTrimMat
  );
  stripeNorthYellow.position.set(0, 4.1, -halfD + 0.05);
  scene.add(stripeNorthRed, stripeNorthYellow);

  // Grande enseigne néon murale 228 MOTO LAB
  const bannerTex = ctx.textures.getSignTexture(
    'GARAGE 228 MOTO LAB',
    'SHOWROOM 5 VÉHICULES • PEINTURE • PRÉPA',
    '#FACC15',
    '#7F1D1D'
  );
  const banner = new THREE.Mesh(
    registry.trackGeometry(new THREE.PlaneGeometry(11.5, 2.5)),
    registry.trackMaterial(new THREE.MeshBasicMaterial({ map: bannerTex }))
  );
  banner.position.set(0, 5.4, -halfD + 0.35);
  scene.add(banner);

  // 5 podiums 3D rotatifs largement espacés (~5.2 m) pour que chaque véhicule respire sans chevauchement
  const podiumCoords: ReadonlyArray<[number, number, number]> = [
    [-10.6, -5.2, 1.85], // zem125
    [-5.5, -7.0, 1.85],  // dr160
    [-0.3, -7.5, 1.9],   // trail150
    [5.1, -6.7, 2.5],    // taxi
    [10.7, -4.4, 2.7],   // prado
  ];

  const podiumBaseMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.3, metalness: 0.68 })
  );
  const spotConeMat = registry.trackMaterial(createVolumetricConeMaterial(0xfef08a, 0.16));

  const turntables: TurntableDisplay[] = [];
  const obstacles: InteriorObstacle[] = [];

  for (let i = 0; i < VEHICLE_LIST.length; i += 1) {
    const spec = VEHICLE_LIST[i];
    const coord = podiumCoords[i];
    if (!spec || !coord) {
      continue;
    }
    const [px, pz, rad] = coord;

    const podiumMesh = new THREE.Mesh(
      registry.trackGeometry(new THREE.CylinderGeometry(rad, rad + 0.16, 0.32, 24)),
      podiumBaseMat
    );
    podiumMesh.position.set(px, 0.16, pz);
    scene.add(podiumMesh);

    const isSelected = ctx.save.selectedVehicleId === spec.id;
    const ringMat = registry.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: isSelected ? 0xfacc15 : 0x38bdf8,
      })
    );
    const ring = new THREE.Mesh(
      registry.trackGeometry(new THREE.TorusGeometry(rad + 0.04, 0.06, 8, 28)),
      ringMat
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(px, 0.33, pz);
    scene.add(ring);

    // Projecteur conique doux au-dessus du véhicule
    const cone = new THREE.Mesh(
      registry.trackGeometry(new THREE.ConeGeometry(rad * 1.15, ceilingH - 0.5, 16, 1, true)),
      spotConeMat
    );
    cone.position.set(px, ceilingH * 0.5 + 0.2, pz);
    scene.add(cone);

    const pivot = new THREE.Group();
    pivot.position.set(px, 0.34, pz);
    pivot.rotation.y = i * 0.6;
    scene.add(pivot);

    const colorHex = ctx.save.vehicleColors[spec.id] ?? spec.defaultColor;
    const rig = createVehicleMesh(spec.id, colorHex, ctx.save.selectedOutfitId, ctx.textures);
    rig.setNightLights(0.45);
    pivot.add(rig.root);
    registry.trackCallback(() => rig.dispose());

    turntables.push({ id: spec.id, pivot, rig, ringMat });
    obstacles.push({
      minX: px - rad - 0.3,
      maxX: px + rad + 0.3,
      minZ: pz - rad - 0.3,
      maxZ: pz + rad + 0.3,
    });
  }

  // Établi mécanique & piles de pneus le long des murs latéraux élargis
  const bench = new THREE.Mesh(
    registry.trackGeometry(new THREE.BoxGeometry(1.4, 1.05, 5.2)),
    redTrimMat
  );
  bench.position.set(-13.3, 0.525, 2.8);
  scene.add(bench);
  obstacles.push({ minX: -14.2, maxX: -12.3, minZ: 0.0, maxZ: 5.6 });

  const tireMat = registry.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92 })
  );
  const tireGeo = registry.trackGeometry(new THREE.TorusGeometry(0.42, 0.16, 8, 14));
  for (let t = 0; t < 4; t += 1) {
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.rotation.x = Math.PI / 2;
    tire.position.set(13.0, 0.2 + t * 0.33, 4.0);
    scene.add(tire);
  }

  // Borne interactive Atelier & Concessionnaire Garage 228
  const stations: InteriorStation[] = [
    {
      id: 'garage_shop',
      label: 'ATELIER & CONCESSIONNAIRE',
      sublabel: 'VÉHICULES • PEINTURE • PRÉPA [E]',
      x: 0,
      z: 0.8,
      radius: 3.1,
      accentColor: '#DC2626',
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
    id: 'garage_228',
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
    update(dt: number, elapsedSec: number) {
      for (let i = 0; i < turntables.length; i += 1) {
        const tt = turntables[i];
        if (!tt) {
          continue;
        }
        tt.pivot.rotation.y += dt * 0.48;
      }
      for (const h of animHandles) {
        h.update(elapsedSec);
      }
    },
    syncSave(save: PlayerSave) {
      for (const tt of turntables) {
        const col = save.vehicleColors[tt.id];
        if (col) {
          tt.rig.applyColor(col);
        }
        tt.rig.setOutfit(save.selectedOutfitId);
        tt.ringMat.color.setHex(save.selectedVehicleId === tt.id ? 0xfacc15 : 0x38bdf8);
      }
    },
  };
}
