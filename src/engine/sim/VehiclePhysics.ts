import { getEffectiveVehicleStats, VEHICLES } from '../../shared/catalog';
import type {
  EffectiveVehicleStats,
  PlayerControlState,
  Vec2Tuple,
  VehicleId,
  VehicleUpgradeLevels,
} from '../../shared/types';
import { isPositionOnSand } from '../world/CityBuilder';
import type { SpatialGrid } from './SpatialGrid';

export interface VehiclePhysicsStepResult {
  readonly hitWall: boolean;
  readonly impactSpeed: number;
  readonly distanceMeters: number;
  readonly onSand: boolean;
}

/**
 * Physique arcade nerveuse et réactive pour motos (Zem 125, DR 160, Trail 150) et voitures (Taxi, Prado) :
 * - Inclinaison moto en virage + léger wheelie au turbo
 * - Drift au frein à main (Space) rechargeant la jauge nitro
 * - Turbo nitro (Shift) boostant vitesse max et accélération
 * - Ralentissement réaliste sur le sable (atténué par offroadGrip)
 * - Substeps anti-tunneling haute vitesse
 */
export class VehiclePhysics {
  public x = 0;
  public z = 0;
  public headingRad = 0;
  public vx = 0;
  public vz = 0;

  public speedMs = 0;
  public speedKmh = 0;
  public rpmNormalized = 0;
  public nitroNormalized = 1;
  public isDrifting = false;
  public isBoosting = false;
  public isBraking = false;
  public onSand = false;

  public steerVisualRad = 0;
  public leanAngleRad = 0;
  public pitchAngleRad = 0;
  public wheelSpinRad = 0;

  private vehicleId: VehicleId;
  private stats: EffectiveVehicleStats;
  private radius = 1.05;

  constructor(vehicleId: VehicleId, upgrades?: Partial<VehicleUpgradeLevels>) {
    this.vehicleId = vehicleId;
    const spec = VEHICLES[vehicleId];
    this.stats = getEffectiveVehicleStats(spec, upgrades);
    this.radius = spec.category === 'moto' ? 0.95 : 1.55;
  }

  public getVehicleId(): VehicleId {
    return this.vehicleId;
  }

  public getRadius(): number {
    return this.radius;
  }

  public getStats(): EffectiveVehicleStats {
    return this.stats;
  }

  public configure(vehicleId: VehicleId, upgrades?: Partial<VehicleUpgradeLevels>): void {
    this.vehicleId = vehicleId;
    const spec = VEHICLES[vehicleId];
    this.stats = getEffectiveVehicleStats(spec, upgrades);
    this.radius = spec.category === 'moto' ? 0.95 : 1.55;
  }

  public resetAt(x: number, z: number, headingRad: number): void {
    this.x = x;
    this.z = z;
    this.headingRad = headingRad;
    this.vx = 0;
    this.vz = 0;
    this.speedMs = 0;
    this.speedKmh = 0;
    this.rpmNormalized = 0.08;
    this.isDrifting = false;
    this.isBoosting = false;
    this.isBraking = false;
    this.leanAngleRad = 0;
    this.pitchAngleRad = 0;
    this.steerVisualRad = 0;
  }

  public addNitro(amountNormalized: number): void {
    this.nitroNormalized = Math.max(0, Math.min(1, this.nitroNormalized + amountNormalized));
  }

  public applyImpulse(ix: number, iz: number): void {
    this.vx += ix;
    this.vz += iz;
  }

  public step(
    dt: number,
    controls: PlayerControlState,
    spatialGrid: SpatialGrid,
    coastline: readonly Vec2Tuple[]
  ): VehiclePhysicsStepResult {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const spec = VEHICLES[this.vehicleId];
    const isMoto = spec.category === 'moto';

    this.onSand = isPositionOnSand(this.x, this.z, coastline);
    const sandFactor = this.onSand ? 0.56 + this.stats.offroadGrip * 0.44 : 1.0;

    // Gestion de la jauge Nitro
    const wantsBoost = controls.boost && controls.throttle > 0.1 && this.nitroNormalized > 0.03;
    this.isBoosting = wantsBoost;
    if (this.isBoosting) {
      const drainPerSec = 1 / Math.max(1.8, this.stats.nitroCapacity);
      this.nitroNormalized = Math.max(0, this.nitroNormalized - drainPerSec * safeDt);
    } else {
      // Légère régénération passive en conduite dynamique
      const passiveRegen = this.speedMs > 4 ? 0.035 : 0.015;
      this.nitroNormalized = Math.min(1, this.nitroNormalized + passiveRegen * safeDt);
    }

    const boostMult = this.isBoosting ? this.stats.nitroPower : 1.0;
    const maxSpeedMs = (this.stats.topSpeedKmh / 3.6) * boostMult * sandFactor;

    // Décomposition vitesse dans le repère local véhicule (+forward = (sin h, cos h), +right = (cos h, -sin h))
    const sinH = Math.sin(this.headingRad);
    const cosH = Math.cos(this.headingRad);
    let forwardSpeed = this.vx * sinH + this.vz * cosH;
    let lateralSpeed = this.vx * cosH - this.vz * sinH;

    // Accélération, freinage et marche arrière
    const accelForce = this.stats.acceleration * (this.isBoosting ? 1.55 : 1.0) * sandFactor;
    this.isBraking = false;

    if (controls.throttle > 0.01) {
      forwardSpeed += accelForce * controls.throttle * safeDt;
    }

    if (controls.brake > 0.01) {
      if (forwardSpeed > 1.2) {
        this.isBraking = true;
        forwardSpeed = Math.max(0, forwardSpeed - this.stats.braking * controls.brake * safeDt);
      } else {
        // Marche arrière maîtrisée
        forwardSpeed = Math.max(-7.5, forwardSpeed - accelForce * 0.55 * controls.brake * safeDt);
      }
    }

    // Frein à main / Drift
    const canDrift = controls.handbrake && Math.abs(forwardSpeed) > 6.5;
    this.isDrifting = canDrift && (Math.abs(controls.steer) > 0.15 || Math.abs(lateralSpeed) > 2.2);
    if (controls.handbrake) {
      this.isBraking = true;
      forwardSpeed *= Math.max(0.85, 1 - 1.15 * safeDt);
    }

    // Traînée aérodynamique & roulement
    const drag = this.onSand ? 1.15 : 0.42;
    forwardSpeed *= Math.max(0, 1 - drag * safeDt);
    if (forwardSpeed > maxSpeedMs) {
      forwardSpeed += (maxSpeedMs - forwardSpeed) * Math.min(1, 5.5 * safeDt);
    }

    // Direction nerveuse adaptée à la vitesse
    const speedNorm = Math.min(1, Math.abs(forwardSpeed) / 14);
    const baseTurnRate = (isMoto ? 2.55 : 2.15) * (0.72 + (this.stats.handling / 100) * 0.42);
    const driftTurnBonus = this.isDrifting ? 1.38 : 1.0;
    const highSpeedDamp = 1 - Math.min(0.32, Math.abs(forwardSpeed) / 68);
    const reverseSign = forwardSpeed >= -0.2 ? 1 : -1;

    // Convention : controls.steer > 0 => gauche (+heading), < 0 => droite (-heading)
    const yawRate = controls.steer * baseTurnRate * driftTurnBonus * highSpeedDamp * speedNorm * reverseSign;
    this.headingRad += yawRate * safeDt;

    // Glisse latérale réaliste + recharge nitro au drift !
    if (this.isDrifting) {
      lateralSpeed += -controls.steer * Math.abs(forwardSpeed) * 0.36 * safeDt;
      lateralSpeed *= Math.max(0, 1 - 2.35 * safeDt);
      this.nitroNormalized = Math.min(1, this.nitroNormalized + 0.19 * safeDt);
    } else {
      const lateralGrip = (isMoto ? 10.5 : 8.5) * sandFactor;
      lateralSpeed *= Math.max(0, 1 - lateralGrip * safeDt);
    }

    // Recomposition du vecteur vitesse monde
    const newSinH = Math.sin(this.headingRad);
    const newCosH = Math.cos(this.headingRad);
    this.vx = newSinH * forwardSpeed + newCosH * lateralSpeed;
    this.vz = newCosH * forwardSpeed - newSinH * lateralSpeed;

    // Intégration par sous-étapes (anti-tunneling haute vitesse)
    const currentSpeed = Math.hypot(this.vx, this.vz);
    const substeps = currentSpeed > 22 ? 2 : 1;
    const subDt = safeDt / substeps;

    let hitWall = false;
    let impactSpeed = 0;
    const prevX = this.x;
    const prevZ = this.z;

    for (let s = 0; s < substeps; s += 1) {
      this.x += this.vx * subDt;
      this.z += this.vz * subDt;

      const res = spatialGrid.resolveCircle(this.x, this.z, this.radius);
      this.x = res.x;
      this.z = res.z;

      if (res.hit) {
        hitWall = true;
        // Annule uniquement la composante vers le mur pour un glissement arcade fluide
        const vn = this.vx * res.normalX + this.vz * res.normalZ;
        if (vn < 0) {
          impactSpeed = Math.max(impactSpeed, -vn);
          this.vx -= res.normalX * vn * 1.25;
          this.vz -= res.normalZ * vn * 1.25;
          // Légère friction murale sans jamais bloquer le joueur
          this.vx *= 0.86;
          this.vz *= 0.86;
        }
      }
    }

    const distanceMeters = Math.hypot(this.x - prevX, this.z - prevZ);
    this.speedMs = Math.hypot(this.vx, this.vz);
    this.speedKmh = this.speedMs * 3.6;

    // Calcul RPM synthétique (boîte 5 rapports virtuelle pour un son moteur vivant)
    const speedRatio = Math.min(1.2, this.speedKmh / Math.max(40, this.stats.topSpeedKmh));
    const gearSaw = (speedRatio * 4.2) % 1;
    this.rpmNormalized = Math.min(
      1,
      0.14 + speedRatio * 0.62 + gearSaw * 0.22 + (this.isBoosting ? 0.14 : 0)
    );

    // Visuels dynamiques : inclinaison moto, wheelie turbo, roulis voiture, braquage & rotation roues
    const targetSteerVis = controls.steer * 0.48;
    this.steerVisualRad += (targetSteerVis - this.steerVisualRad) * Math.min(1, 14 * safeDt);

    const targetLean = isMoto
      ? -controls.steer * Math.min(0.46, 0.12 + speedNorm * 0.34) * (this.isDrifting ? 1.15 : 1)
      : controls.steer * Math.min(0.08, speedNorm * 0.08);
    this.leanAngleRad += (targetLean - this.leanAngleRad) * Math.min(1, 11 * safeDt);

    let targetPitch = 0;
    if (this.isBoosting && isMoto && forwardSpeed > 5) {
      targetPitch = -0.15; // Léger wheelie jouissif au nitro !
    } else if (this.isBraking && forwardSpeed > 3) {
      targetPitch = isMoto ? 0.08 : 0.04;
    } else if (controls.throttle > 0.3 && forwardSpeed < maxSpeedMs * 0.65) {
      targetPitch = isMoto ? -0.055 : -0.025;
    }
    this.pitchAngleRad += (targetPitch - this.pitchAngleRad) * Math.min(1, 9 * safeDt);

    const wheelSign = forwardSpeed >= -0.1 ? 1 : -1;
    this.wheelSpinRad += (this.speedMs / (isMoto ? 0.34 : 0.39)) * wheelSign * safeDt;

    return {
      hitWall,
      impactSpeed,
      distanceMeters,
      onSand: this.onSand,
    };
  }
}
