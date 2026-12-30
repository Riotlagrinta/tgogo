import type { PlayerControlState, Vec2Tuple } from '../../shared/types';
import type { InteriorManager } from '../interiors/InteriorManager';
import type { CharacterRig } from '../world/VehicleFactory';
import type { SpatialGrid } from './SpatialGrid';

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Contrôleur de marche fluide à la 3e personne (TPS) utilisé :
 * - À l'extérieur lorsque le joueur descend de son véhicule ([E])
 * - Dans l'ensemble des 4 intérieurs visitables
 */
export class PlayerFootController {
  public x = 0;
  public z = 0;
  public headingRad = 0;
  public speedMs = 0;

  private walkPhase = 0;
  private readonly walkSpeedMs = 5.4;
  private readonly sprintSpeedMs = 8.0;
  private readonly radius = 0.45;

  public placeAt(x: number, z: number, headingRad: number): void {
    this.x = x;
    this.z = z;
    this.headingRad = headingRad;
    this.speedMs = 0;
  }

  /**
   * Déplace le personnage relativement à l'orientation de la caméra (`cameraYawRad`).
   */
  public step(
    dt: number,
    controls: PlayerControlState,
    cameraYawRad: number,
    collider:
      | { kind: 'outdoor'; spatialGrid: SpatialGrid }
      | { kind: 'interior'; interiorManager: InteriorManager },
    characterRig: CharacterRig | null
  ): Vec2Tuple {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));

    // moveX: droite (+1) / gauche (-1), moveZ: avancer (+1) / reculer (-1)
    let inputX = controls.moveX;
    let inputZ = controls.moveZ;
    const mag = Math.hypot(inputX, inputZ);
    if (mag > 1) {
      inputX /= mag;
      inputZ /= mag;
    }

    if (mag > 0.05) {
      const targetSpeed = controls.boost ? this.sprintSpeedMs : this.walkSpeedMs;

      // Vecteur avant de la caméra sur XZ : (-sin(yaw), -cos(yaw)) ; droite : (cos(yaw), -sin(yaw))
      const forwardX = -Math.sin(cameraYawRad);
      const forwardZ = -Math.cos(cameraYawRad);
      const rightX = Math.cos(cameraYawRad);
      const rightZ = -Math.sin(cameraYawRad);

      const moveDirX = forwardX * inputZ + rightX * inputX;
      const moveDirZ = forwardZ * inputZ + rightZ * inputX;
      const dirLen = Math.hypot(moveDirX, moveDirZ) || 1;
      const nx = moveDirX / dirLen;
      const nz = moveDirZ / dirLen;

      const stepSpeed = targetSpeed * Math.min(1, mag);
      this.x += nx * stepSpeed * safeDt;
      this.z += nz * stepSpeed * safeDt;
      this.speedMs = stepSpeed;

      // Interpolation douce de l'orientation vers la direction de marche
      const targetHeading = Math.atan2(nx, nz);
      const diff = normalizeAngle(targetHeading - this.headingRad);
      this.headingRad += diff * Math.min(1, 14 * safeDt);
      this.walkPhase += safeDt * (controls.boost ? 13 : 9.5);
    } else {
      this.speedMs = 0;
    }

    // Résolution des collisions (extérieur ou intérieur)
    if (collider.kind === 'outdoor') {
      const res = collider.spatialGrid.resolveCircle(this.x, this.z, this.radius);
      this.x = res.x;
      this.z = res.z;
    } else {
      const [cx, cz] = collider.interiorManager.constrainPosition(this.x, this.z, this.radius);
      this.x = cx;
      this.z = cz;
    }

    // Synchronisation du mesh avatar 3D
    if (characterRig) {
      characterRig.root.position.set(this.x, 0, this.z);
      characterRig.root.rotation.y = this.headingRad;
      characterRig.animateWalk(this.walkPhase, this.speedMs / this.sprintSpeedMs);
    }

    return [this.x, this.z];
  }
}
