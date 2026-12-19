import * as THREE from 'three';
import type { Game } from '../game';
import { PAD, type InputLike } from '../core/input';
import { clamp, damp, lerp } from '../core/math';
import type { Avatar } from '../entities/avatar';
import { Surface, WATER_LEVEL } from '../world/terrain';
import {
  parallelTransportBasis,
  quatFromUpForward,
  resolveDominantSphericalBody,
  surfaceBasis,
  walkablePos,
  type DominantSphericalResult,
  type SphericalBody,
} from '../missions/tythonSphere';
import { TRACK_WIDTH } from '../world/layout';
import { fmt } from './car';
import { clonePodracerParts } from '../entities/podracerModels';
import { applyPbrSurface } from '../world/pbrMaterials';

export interface HoverCraft {
  readonly kind: 'speeder' | 'podracer';
  readonly name: string;
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  readonly speed: number;
  boost: number; // 0..100
  heat: number;  // 0..1
  integrity: number; // 0..100
  boosting: boolean;
  repairing: boolean;
  onFire: boolean;
  destroyed: boolean;
  tilt: number; // -1..1 sideways roll amount
  occupied: boolean;
  inputOverride?: InputLike;
  readonly forward: THREE.Vector3;
  readonly up: THREE.Vector3;
  lap: {
    active: boolean;
    start: number;
    sector: number;
    splits: number[];
    last: number;
    best: number;
    valid: boolean;
    offT: number;
    idx: number;
    count: number;
    delta: number;
    bestSplits: number[];
  };
  reset(x: number, z: number, yaw: number): void;
  resetOnSphere(body: SphericalBody, dir: THREE.Vector3, yaw: number): void;
  launchJump?(impulseVy: number, lift?: number): void;
  pre(): void;
  fixed(h: number): void;
  syncVisual(dt: number): void;
  poseRider(avatar: Avatar, dt: number): void;
}

interface HoverConfig {
  hoverHeight: number;
  normalTopSpeed: number;
  boostTopSpeed: number;
  normalAccel: number;
  boostAccel: number;
  brakeDecel: number;
  reverseTopSpeed: number;
  reverseAccel: number;
  coastDrag: number;
  baseTurnRate: number;
  turnTaperSpeed: number;
  steerResponse: number;
  latGrip: number;
  carveLatGrip: number;
  carveTurnMult: number;
  maxBank: number;
  pitchAccelScale: number;
  boostDrain: number;
  boostRegen: number;
  heatRise: number;
  heatCool: number;
  overheatCooldown: number;
  colliderRadius: number;
  frontProbeZ: number;
  frontProbeRadius: number;
}

const G = 9.81;
const UP = new THREE.Vector3(0, 1, 0);
const _g = { h: 0, normal: new THREE.Vector3(), structure: false };
const _n = new THREE.Vector3();
const _probe = new THREE.Vector3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _hipsW = new THREE.Vector3();
const _seatW = new THREE.Vector3();
const _handLW = new THREE.Vector3();
const _handRW = new THREE.Vector3();
const _poleLW = new THREE.Vector3();
const _poleRW = new THREE.Vector3();
const _footLW = new THREE.Vector3();
const _footRW = new THREE.Vector3();
const _kneeLW = new THREE.Vector3();
const _kneeRW = new THREE.Vector3();
const _eHL = new THREE.Vector3();
const _eHR = new THREE.Vector3();
const _pHL = new THREE.Vector3();
const _pHR = new THREE.Vector3();
const _tipL = new THREE.Vector3();
const _tipR = new THREE.Vector3();
const _qChassis = new THREE.Quaternion();
const _qTmp = new THREE.Quaternion();
const _cPlumeA = new THREE.Color();
const _cPlumeB = new THREE.Color();
const _hvDomRes: DominantSphericalResult = {
  body: null as unknown as SphericalBody,
  up: new THREE.Vector3(0, 1, 0),
  dist: 0,
  surfaceR: 0,
  walkableR: 0,
  alt: 0,
  walkableAlt: 0,
  gravityStrength: 0,
};

function enableToonShadows(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    if (!mat) return;
    if (mat.side === THREE.BackSide || mat.transparent || m.userData.noShadow) {
      m.castShadow = false;
    } else {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });
}

abstract class HoverBase implements HoverCraft {
  abstract readonly kind: 'speeder' | 'podracer';
  group = new THREE.Group();
  protected chassis = new THREE.Group();
  pos = new THREE.Vector3();
  vel = new THREE.Vector3(); // horizontal world velocity (x, z)
  protected vy = 0;
  yaw = 0;
  protected yawRate = 0;
  protected steer = 0;       // smoothed steer input in [-1, 1], +1 = right, -1 = left
  protected throttle = 0;
  protected brake = 0;
  protected carving = false;
  protected ax = 0;
  protected pitch = 0;
  protected roll = 0;
  protected airborne = false;
  protected overheated = false;
  protected overheatT = 0;
  protected boostVis = 0;
  protected rumbleCD = 0;
  protected fxAcc = 0;
  protected phaseSeed = Math.random() * Math.PI * 2;
  protected sphUp = new THREE.Vector3(0, 1, 0);
  protected sphFwd = new THREE.Vector3(0, 0, 1);
  protected sphRight = new THREE.Vector3(-1, 0, 0);
  protected sphInit = false;

  boost = 100;
  heat = 0;
  integrity = 100;
  boosting = false;
  repairing = false;
  onFire = false;
  destroyed = false;
  tilt = 0;
  occupied = false;
  inputOverride?: InputLike;

  protected get inp(): InputLike {
    return this.inputOverride ?? this.game.input;
  }

  lap = {
    active: false,
    start: 0,
    sector: 0,
    splits: [] as number[],
    last: 0,
    best: 0,
    valid: true,
    offT: 0,
    idx: -1,
    count: 0,
    delta: 0,
    bestSplits: [] as number[],
  };

  constructor(
    protected game: Game,
    protected cfg: HoverConfig,
    public name: string,
  ) {
    this.group.add(this.chassis);
  }

  get forward(): THREE.Vector3 {
    if (this.game.isInSphericalMode() && this.sphInit) return this.sphFwd.clone();
    return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  get up(): THREE.Vector3 {
    if (this.game.isInSphericalMode() && this.sphInit) return this.sphUp.clone();
    return new THREE.Vector3(0, 1, 0);
  }

  get speed(): number {
    if (this.game.isInSphericalMode() && this.sphInit) {
      const vn = this.vel.dot(this.sphUp);
      const tx = this.vel.x - this.sphUp.x * vn;
      const ty = this.vel.y - this.sphUp.y * vn;
      const tz = this.vel.z - this.sphUp.z * vn;
      return Math.hypot(tx, ty, tz);
    }
    return Math.hypot(this.vel.x, this.vel.z);
  }

  protected surfaceHeightAt(x: number, z: number, fromY: number): number {
    const g = this.game.phys.ground(x, z, fromY, _g);
    return this.game.phys.suppressIsland ? g.h : Math.max(g.h, WATER_LEVEL);
  }

  reset(x: number, z: number, yaw: number): void {
    const surfH = this.surfaceHeightAt(x, z, 500);
    this.pos.set(x, surfH + this.cfg.hoverHeight, z);
    this.vel.set(0, 0, 0);
    this.vy = 0;
    this.yaw = yaw;
    this.yawRate = 0;
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.carving = false;
    this.ax = 0;
    this.pitch = 0;
    this.roll = 0;
    this.airborne = false;
    this.boosting = false;
    this.overheated = false;
    this.overheatT = 0;
    this.boostVis = 0;
    this.boost = 100;
    this.heat = 0;
    this.integrity = 100;
    this.repairing = false;
    this.onFire = false;
    this.destroyed = false;
    this.tilt = 0;
    this.chassis.visible = true;
    this.sphInit = false;
    this.sphUp.set(0, 1, 0);
    this.sphFwd.set(Math.sin(yaw), 0, Math.cos(yaw));
    this.sphRight.set(-Math.cos(yaw), 0, Math.sin(yaw));
    this.syncVisual(0);
  }

  /** Reset this hovercraft cleanly onto a 3D spherical body (Tython or Moon Ashla) along unit `dir` & tangent `yaw`. */
  resetOnSphere(body: SphericalBody, dir: THREE.Vector3, yaw: number): void {
    this.sphUp.copy(dir).normalize();
    walkablePos(body, this.sphUp, this.cfg.hoverHeight, this.pos);
    const e = new THREE.Vector3();
    const n = new THREE.Vector3();
    surfaceBasis(this.sphUp, e, n);
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    this.sphFwd
      .set(-n.x * cy + e.x * sy, -n.y * cy + e.y * sy, -n.z * cy + e.z * sy)
      .normalize();
    this.sphRight.crossVectors(this.sphFwd, this.sphUp).normalize();
    this.sphInit = true;
    this.vel.set(0, 0, 0);
    this.vy = 0;
    this.yaw = yaw;
    this.yawRate = 0;
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.carving = false;
    this.ax = 0;
    this.pitch = 0;
    this.roll = 0;
    this.airborne = false;
    this.boosting = false;
    this.overheated = false;
    this.overheatT = 0;
    this.boostVis = 0;
    this.boost = 100;
    this.heat = 0;
    this.integrity = 100;
    this.repairing = false;
    this.onFire = false;
    this.destroyed = false;
    this.tilt = 0;
    this.chassis.visible = true;
    this.syncVisual(0);
  }

  /** Apply an upward canyon launch ramp impulse cleanly from external track modes. */
  launchJump(impulseVy: number, lift = 0.45): void {
    this.vy = Math.max(this.vy, impulseVy);
    this.airborne = true;
    this.pos.y += lift;
  }

  pre(): void {
    if (!this.occupied) return;
    const inp = this.inp;
    if (inp.pressed('KeyR') || inp.padPressed(PAD.X)) {
      this.resetToTrack();
    }
  }

  protected resetToTrack(): void {
    const podrace = (this.game as unknown as {
      podrace?: { active: boolean; respawnPlayerOnTrack: (craft: HoverCraft) => void };
    }).podrace;
    if (podrace?.active) {
      podrace.respawnPlayerOnTrack(this);
      return;
    }
    const t = this.game.terrain.track;
    let best = 1e9;
    let bi = -1;
    for (let i = 0; i < t.length; i++) {
      const s = t[i];
      const d = Math.hypot(s.x - this.pos.x, s.z - this.pos.z);
      if (d < best) {
        best = d;
        bi = i;
      }
    }
    if (best < 75 && bi >= 0) {
      const s = t[bi];
      this.reset(s.x, s.z, Math.atan2(s.hx, s.hz));
    } else {
      this.reset(this.pos.x, this.pos.z, this.yaw);
    }
    this.lap.valid = false;
  }

  fixed(h: number): void {
    const sub = h > 1 / 85 ? 2 : 1;
    const dt = h / sub;
    const inp = this.inp;
    this.rumbleCD = Math.max(0, this.rumbleCD - h);

    const kbSteer =
      (inp.down('KeyD') || inp.down('ArrowRight') ? 1 : 0) -
      (inp.down('KeyA') || inp.down('ArrowLeft') ? 1 : 0);
    const hasAnalogSteer = inp.pad.connected || inp.virtualStick.active;
    const steerIn = this.occupied
      ? hasAnalogSteer && Math.abs(inp.pad.lx) > 0.003
        ? inp.pad.lx
        : kbSteer
      : 0;

    const kbTh = inp.down('KeyW') || inp.down('ArrowUp') ? 1 : 0;
    const kbBr = inp.down('KeyS') || inp.down('ArrowDown') ? 1 : 0;
    let thIn = this.occupied ? Math.max(kbTh, inp.pad.connected ? inp.pad.rt : 0) : 0;
    const brIn = this.occupied ? Math.max(kbBr, inp.pad.connected ? inp.pad.lt : 0) : 0.65;

    const carveIn =
      this.occupied && (inp.down('Space') || inp.padDown(PAD.A) || inp.padDown(PAD.B));
    const boostHeld =
      this.occupied &&
      (inp.down('ShiftLeft') ||
        inp.down('ShiftRight') ||
        inp.padDown(PAD.RB));

    if (this.overheated) {
      this.overheatT = Math.max(0, this.overheatT - h);
      if (this.overheatT <= 0 && this.heat <= 0.25) {
        this.overheated = false;
      }
    }

    const vLongNow = this.vel.x * Math.sin(this.yaw) + this.vel.z * Math.cos(this.yaw);
    const wasBoosting = this.boosting;
    const canBoost =
      boostHeld && !this.overheated && this.boost > (wasBoosting ? 0.5 : 8) && vLongNow > -3;
    this.boosting = canBoost;
    if (this.boosting) {
      thIn = Math.max(thIn, 1);
      this.boost = Math.max(0, this.boost - this.cfg.boostDrain * h);
      this.heat = Math.min(1, this.heat + this.cfg.heatRise * h);
      if (!wasBoosting) this.onBoostStart();
      if (this.heat >= 1) {
        this.heat = 1;
        this.boosting = false;
        this.overheated = true;
        this.overheatT = this.cfg.overheatCooldown;
        this.onOverheat();
      }
    } else {
      const regenMult = carveIn && this.speed > 10 ? 1.35 : 1;
      this.boost = Math.min(100, this.boost + this.cfg.boostRegen * regenMult * h);
      this.heat = Math.max(0, this.heat - this.cfg.heatCool * h);
    }

    this.carving = carveIn;
    this.throttle = damp(this.throttle, thIn, 14, h);
    this.brake = damp(this.brake, brIn, 16, h);

    for (let i = 0; i < sub; i++) {
      this.step(dt, steerIn, carveIn);
    }
  }

  protected onBoostStart(): void {
    if (!this.occupied) return;
    this.inp.rumble(75, 0.32, 0.45);
    this.game.cam.shake(this.kind === 'podracer' ? 0.2 : 0.13);
  }

  protected onOverheat(): void {
    if (this.occupied) {
      this.game.hud.toast('Engines overheating!', '#ff7830');
      this.game.audio.backfire();
      this.inp.rumble(190, 0.55, 0.8);
      this.game.cam.shake(0.24);
    }
  }

  protected getTurnMultiplier(carve: boolean): number {
    return carve ? this.cfg.carveTurnMult : 1;
  }

  protected getLatGrip(carve: boolean): number {
    return carve ? this.cfg.carveLatGrip : this.cfg.latGrip;
  }

  protected step(dt: number, steerIn: number, carve: boolean): void {
    if (this.game.isInSphericalMode()) {
      this.stepSpherical(dt, steerIn, carve);
      return;
    }
    const cfg = this.cfg;
    const phys = this.game.phys;
    const inp = this.inp;

    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    const fx = sy;
    const fz = cy;
    const lx = cy;
    const lz = -sy;

    let vLong = this.vel.x * fx + this.vel.z * fz;
    let vLat = this.vel.x * lx + this.vel.z * lz;
    const v = Math.hypot(vLong, vLat);

    // Steering & repulsor carving
    const steerRate =
      Math.abs(steerIn) < Math.abs(this.steer) || steerIn * this.steer < 0
        ? cfg.steerResponse * 1.35
        : cfg.steerResponse;
    this.steer = damp(this.steer, steerIn, steerRate, dt);

    const lowSpeedAuthority = 0.44 + 0.56 * clamp(v / 11, 0, 1);
    const highSpeedTaper = 1 / (1 + v / cfg.turnTaperSpeed);
    const carveMult = this.getTurnMultiplier(carve);
    const revSign = vLong < -2.2 ? -1 : 1;
    const targetYawRate =
      -this.steer * cfg.baseTurnRate * lowSpeedAuthority * highSpeedTaper * carveMult * revSign;
    this.yawRate = damp(this.yawRate, this.airborne ? targetYawRate * 0.55 : targetYawRate, 13, dt);

    const dYaw = this.yawRate * dt;
    this.yaw += dYaw;

    // Vector a fraction of horizontal velocity with nose rotation for crisp high-speed cornering,
    // while releasing lateral lock during drift/airbrake carves so the tail swings out cleanly.
    const vectorFactor = this.airborne ? 0.12 : carve ? 0.18 : 0.62;
    if (Math.abs(dYaw) > 1e-6) {
      const rot = dYaw * vectorFactor;
      const cr = Math.cos(rot);
      const sr = Math.sin(rot);
      const vx = this.vel.x;
      const vz = this.vel.z;
      this.vel.x = vx * cr + vz * sr;
      this.vel.z = -vx * sr + vz * cr;
    }

    const nfx = Math.sin(this.yaw);
    const nfz = Math.cos(this.yaw);
    const nlx = Math.cos(this.yaw);
    const nlz = -Math.sin(this.yaw);
    vLong = this.vel.x * nfx + this.vel.z * nfz;
    vLat = this.vel.x * nlx + this.vel.z * nlz;

    // Thrust, airbrake, reverse & drag
    const podraceLock = !!(this.game as unknown as {
      podrace?: { active: boolean; isCountdownLocked: () => boolean };
    }).podrace?.isCountdownLocked?.();
    if (podraceLock) {
      this.vel.set(0, 0, 0);
      this.yawRate = 0;
      const gHitLock = phys.ground(this.pos.x, this.pos.z, this.pos.y + 2.4, _g);
      this.pos.y = gHitLock.h + cfg.hoverHeight;
      this.vy = 0;
      this.airborne = false;
      return;
    }

    const surf = phys.suppressIsland ? Surface.Sand : this.game.terrain.surfaceAt(this.pos.x, this.pos.z);
    const overWater =
      !phys.suppressIsland &&
      (surf === Surface.Water || this.game.terrain.heightAt(this.pos.x, this.pos.z) < WATER_LEVEL);
    const topMult = overWater ? 0.97 : 1.0;

    let accelLong = 0;
    if (this.boosting) {
      const dragK = cfg.boostAccel / (cfg.boostTopSpeed * topMult);
      accelLong += cfg.boostAccel - dragK * Math.max(0, vLong);
    } else if (this.throttle > 0.01) {
      const dragK = cfg.normalAccel / (cfg.normalTopSpeed * topMult);
      accelLong += this.throttle * cfg.normalAccel - dragK * Math.max(0, vLong);
    } else {
      accelLong -= cfg.coastDrag * vLong;
    }

    if (this.repairing) {
      const repairTop = cfg.normalTopSpeed * 0.45 * topMult;
      if (vLong > repairTop) {
        accelLong -= (vLong - repairTop) * 2.4;
      }
    }

    if (this.brake > 0.01) {
      if (vLong > 1.1) {
        accelLong -= this.brake * cfg.brakeDecel;
      } else if (this.occupied && this.throttle < 0.1) {
        const revDrag = cfg.reverseAccel / cfg.reverseTopSpeed;
        accelLong -= this.brake * cfg.reverseAccel + revDrag * Math.min(0, vLong);
      } else {
        accelLong -= vLong * 5.5;
      }
    }

    if (carve && vLong > 6) {
      accelLong -= 0.16 * vLong;
    }

    // Subtle slope gravity influence along forward axis
    const hAhead = this.surfaceHeightAt(this.pos.x + nfx * 1.8, this.pos.z + nfz * 1.8, this.pos.y + 3);
    const hBehind = this.surfaceHeightAt(this.pos.x - nfx * 1.8, this.pos.z - nfz * 1.8, this.pos.y + 3);
    const slope = clamp((hAhead - hBehind) / 3.6, -0.55, 0.55);
    if (!this.airborne) {
      accelLong -= G * slope * 0.42;
    }

    vLong += accelLong * dt;
    const latDamp = this.airborne ? 0.55 : this.getLatGrip(carve);
    vLat *= Math.exp(-latDamp * dt);

    if (!this.occupied && Math.hypot(vLong, vLat) < 0.22) {
      vLong = 0;
      vLat = 0;
      this.yawRate = 0;
    }

    this.ax = damp(this.ax, accelLong, 10, dt);
    this.vel.x = nfx * vLong + nlx * vLat;
    this.vel.z = nfz * vLong + nlz * vLat;

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;

    // Repulsorlift spring-damper vertical hover over terrain & water
    const gHit = phys.ground(this.pos.x, this.pos.z, this.pos.y + 2.4, _g);
    const isWater = !phys.suppressIsland && gHit.h < WATER_LEVEL;
    const surfH = phys.suppressIsland ? gHit.h : Math.max(gHit.h, WATER_LEVEL);
    const targetY = surfH + cfg.hoverHeight;
    const clearance = this.pos.y - surfH;
    const wasAirborne = this.airborne;
    const prevVy = this.vy;

    let slopeVy = 0;
    if (!isWater && gHit.normal.y > 0.35 && (Math.abs(gHit.normal.x) > 1e-3 || Math.abs(gHit.normal.z) > 1e-3)) {
      slopeVy = clamp(
        -(this.vel.x * gHit.normal.x + this.vel.z * gHit.normal.z) / gHit.normal.y,
        -38,
        38,
      );
    } else if (phys.suppressIsland && v > 1.5) {
      // floorOverride returns flat (0,1,0) normal: sample true forward ground gradient so Podracers hug downhill slopes!
      const lookD = 2.0;
      const invV = lookD / v;
      const hFwd = this.surfaceHeightAt(
        this.pos.x + this.vel.x * invV,
        this.pos.z + this.vel.z * invV,
        this.pos.y + 4.5,
      );
      slopeVy = clamp(((hFwd - surfH) / lookD) * v, -44, 44);
    }

    const isPod = this.kind === 'podracer';
    const attachWindow = isPod ? 2.35 : 1.55;
    if (clearance <= cfg.hoverHeight + attachWindow) {
      this.airborne = false;
      const err = targetY - this.pos.y;
      const kSpring = isPod ? 138 : 72;
      const kDamp = isPod ? 18.5 : 11.8;
      const maxDownPull = isPod ? -G * 4.6 : -G * 1.25;
      const repulsorAcc = Math.max(maxDownPull, err * kSpring + (slopeVy - this.vy) * kDamp);
      this.vy += repulsorAcc * dt;
      if (wasAirborne && prevVy < -3.8 && this.occupied) {
        const jolt = clamp(-prevVy / 16, 0.16, 0.62);
        inp.rumble(85, jolt * 0.55, jolt);
        this.rumbleCD = 0.09;
      }
    } else {
      this.airborne = true;
      this.vy -= G * (isPod ? 2.15 : 1.42) * dt;
    }

    this.pos.y += this.vy * dt;

    // Bottom-out repulsor cushion floor
    const minClear = surfH + cfg.hoverHeight * 0.34;
    if (this.pos.y < minClear) {
      if (this.vy < -4.5) {
        this.game.fx.burst(
          _vA.set(this.pos.x, surfH + 0.25, this.pos.z),
          isWater ? 0x9ef0ff : 0x70e8ff,
          10,
          4.2,
          { life: 0.28, gravity: 2, drag: 3 },
        );
      }
      this.pos.y = minClear;
      this.vy = Math.max(0, -this.vy * 0.24);
      this.airborne = false;
    }

    // OBB wall collisions
    this.collideWalls(inp);

    // World bounds
    const worldLim = phys.suppressIsland ? 4800 : 1350;
    this.pos.x = clamp(this.pos.x, -worldLim, worldLim);
    this.pos.z = clamp(this.pos.z, -worldLim, worldLim);

    // Subtle continuous haptic feedback (boost roar, airbrake carve, curbs)
    if (this.occupied && this.rumbleCD <= 0) {
      let weak = 0;
      let strong = 0;
      if (this.boosting) {
        weak = Math.max(weak, this.kind === 'podracer' ? 0.26 : 0.19);
        strong = Math.max(strong, this.kind === 'podracer' ? 0.18 : 0.11);
      }
      if (!this.airborne && surf === Surface.Curb && v > 4) {
        const f = clamp(v / 45, 0.14, 0.42);
        weak = Math.max(weak, f);
        strong = Math.max(strong, f * 0.4);
      }
      const slideMag = clamp((Math.abs(vLat) - 3.5) / 14, 0, 1);
      if (carve && slideMag > 0.12 && v > 6) {
        weak = Math.max(weak, 0.12 + slideMag * 0.22);
        strong = Math.max(strong, 0.06 + slideMag * 0.12);
      }
      if (weak > 0.05 || strong > 0.05) {
        inp.rumble(60, weak, strong);
        this.rumbleCD = 0.058;
      }
    }

    this.timing(dt);
  }

  protected collideWalls(inp: InputLike): void {
    this.resolveWallProbe(0, 0, this.cfg.colliderRadius, inp);
    if (this.cfg.frontProbeZ > 0.1) {
      this.resolveWallProbe(0, this.cfg.frontProbeZ, this.cfg.frontProbeRadius, inp);
    }
  }

  protected resolveWallProbe(
    xOffset: number,
    zOffset: number,
    radius: number,
    inp: InputLike,
  ): void {
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const lx = Math.cos(this.yaw);
    const lz = -Math.sin(this.yaw);
    const probeY = this.pos.y - this.cfg.hoverHeight * 0.55;
    _probe.set(
      this.pos.x + fx * zOffset + lx * xOffset,
      probeY,
      this.pos.z + fz * zOffset + lz * xOffset,
    );
    const beforeX = _probe.x;
    const beforeZ = _probe.z;
    if (this.game.phys.pushOut(_probe, radius, 1.45, 0.38, _n)) {
      this.pos.x += _probe.x - beforeX;
      this.pos.z += _probe.z - beforeZ;
      const vn = this.vel.x * _n.x + this.vel.z * _n.z;
      if (vn < 0) {
        this.vel.x -= 1.32 * vn * _n.x;
        this.vel.z -= 1.32 * vn * _n.z;
        this.yawRate *= 0.5;
        if (this.occupied && vn < -2.5) {
          const hitMag = clamp(-vn / 22, 0.2, 0.95);
          inp.rumble(135, hitMag * 0.7, hitMag);
          this.rumbleCD = 0.13;
        }
        if (vn < -8.5) {
          this.game.fx.burst(
            _vB.set(_probe.x, this.pos.y + 0.25, _probe.z),
            0xffd080,
            22,
            6.5,
            { life: 0.35 },
          );
          this.game.audio.hit();
        }
      }
    }
  }

  // Meridian Ring lap + sector timing (matches Car.timing)
  protected timing(dt: number): void {
    if (!this.occupied) return;
    const T = this.game.terrain;
    const track = T.track;
    const n = track.length;
    const lap = this.lap;

    let best = 1e9;
    let bi = lap.idx;
    const scan = (i: number) => {
      const idx = ((i % n) + n) % n;
      const s = track[idx];
      const d = (s.x - this.pos.x) ** 2 + (s.z - this.pos.z) ** 2;
      if (d < best) {
        best = d;
        bi = idx;
      }
    };
    if (lap.idx < 0) {
      for (let i = 0; i < n; i++) scan(i);
    } else {
      for (let k = -32; k <= 32; k++) scan(lap.idx + k);
    }
    if (Math.sqrt(best) > 60) {
      lap.idx = -1;
      lap.active = false;
      return;
    }

    const start = this.game.world.trackStart;
    const rel = (i: number) => (i - start + n) % n;
    const prev = lap.idx;
    lap.idx = bi;
    if (prev < 0) return;

    const r0 = rel(prev);
    const r1 = rel(bi);
    const now = this.game.time;

    const surf = T.surfaceAt(this.pos.x, this.pos.z);
    if (surf !== Surface.Track && surf !== Surface.Curb && Math.sqrt(best) > TRACK_WIDTH / 2 + 1) {
      lap.offT += dt;
      if (lap.offT > 0.5 && lap.valid && lap.active) {
        lap.valid = false;
        this.game.hud.toast('Track limits - lap invalidated', '#ff6060');
        this.game.research.log('track_limits', { lap: lap.count, vehicle: this.kind });
      }
    } else {
      lap.offT = 0;
    }

    if (r0 > n - 45 && r1 < 45) {
      if (lap.active && lap.sector >= 2) {
        const t = now - lap.start;
        lap.last = t;
        lap.count++;
        const isBest = lap.valid && (lap.best === 0 || t < lap.best);
        if (isBest) {
          lap.best = t;
          lap.bestSplits = [...lap.splits, t];
        }
        this.game.hud.toast(
          `Lap ${lap.count}: ${fmt(t)}${lap.valid ? '' : ' (invalid)'}${isBest ? ' \u2013 best!' : ''}`,
          isBest ? '#b06cff' : '#ffffff',
        );
        this.game.research.log('lap_complete', {
          time: t,
          valid: lap.valid,
          lap: lap.count,
          vehicle: this.kind,
        });
      }
      lap.active = true;
      lap.start = now;
      lap.sector = 0;
      lap.splits = [];
      lap.valid = true;
    } else if (lap.active) {
      const sectors: [number, number][] = [
        [Math.floor(n / 3), 0],
        [Math.floor((2 * n) / 3), 1],
      ];
      for (const [s, si] of sectors) {
        if (lap.sector === si && r0 < s && r1 >= s && r1 - r0 < 45) {
          const t = now - lap.start;
          lap.splits.push(t);
          lap.sector++;
          const ref = lap.bestSplits[si];
          lap.delta = ref ? t - ref : 0;
        }
      }
    }
  }

  protected emitRepulsorSurfaceFX(dt: number, backOffset: number): void {
    if (dt <= 0 || this.airborne) return;
    const spd = this.speed;
    if (spd < 6 && !this.boosting) return;

    this.fxAcc += dt * (8 + spd * 0.38);
    if (this.fxAcc < 1) return;
    this.fxAcc -= Math.floor(this.fxAcc);

    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const wx = this.pos.x - fx * backOffset;
    const wz = this.pos.z - fz * backOffset;
    const th = this.game.terrain.heightAt(wx, wz);
    const surf = this.game.terrain.surfaceAt(wx, wz);

    if (th < WATER_LEVEL + 0.05 || surf === Surface.Water) {
      this.game.fx.burst(
        _vC.set(wx, WATER_LEVEL + 0.1, wz),
        0xa8f2ff,
        2,
        2.6 + spd * 0.05,
        { life: 0.45, gravity: 2.5, drag: 2.5, up: 1.4 },
      );
    } else if (surf === Surface.Sand || surf === Surface.Grass) {
      this.game.fx.burst(
        _vC.set(wx, th + 0.15, wz),
        surf === Surface.Sand ? 0xd9b382 : 0xa59d84,
        2,
        2.0 + spd * 0.04,
        { life: 0.55, gravity: -0.4, drag: 2.2, up: 0.8 },
      );
    } else if (this.carving && spd > 14) {
      this.game.fx.burst(
        _vC.set(wx, th + 0.14, wz),
        0x66e8ff,
        2,
        2.4,
        { life: 0.25, gravity: 0, drag: 3.5, up: 0.5 },
      );
    }
  }

  abstract syncVisual(dt: number): void;
  /** Opt-in 3D spherical repulsorlift hover physics (transports heading, velocity & suspension around curved planets/moons). */
  protected stepSpherical(dt: number, steerIn: number, carve: boolean): void {
    const cfg = this.cfg;
    const dom = resolveDominantSphericalBody(this.pos, this.game.activeSphericalBodies, _hvDomRes);
    if (!dom) return;

    if (!this.sphInit) {
      this.sphUp.copy(dom.up);
      surfaceBasis(this.sphUp, _vA, _vB);
      this.sphFwd.copy(_vB).negate();
      this.sphRight.crossVectors(this.sphFwd, this.sphUp).normalize();
      this.sphInit = true;
    } else {
      parallelTransportBasis(this.sphUp, dom.up, this.sphFwd, this.sphRight);
      this.sphUp.copy(dom.up);
    }

    // Local left axis = sphUp x sphFwd (matches flat lx = cos(yaw), lz = -sin(yaw))
    const leftAxis = _vB.crossVectors(this.sphUp, this.sphFwd).normalize();

    // Decompose tangent velocity into longitudinal & lateral components
    const vnOld = this.vel.dot(this.sphUp);
    _vA.copy(this.vel).addScaledVector(this.sphUp, -vnOld);
    let vLong = _vA.dot(this.sphFwd);
    let vLat = _vA.dot(leftAxis);
    const v = Math.hypot(vLong, vLat);

    // Steering & repulsor carving around radial sphUp
    const steerRate =
      Math.abs(steerIn) < Math.abs(this.steer) || steerIn * this.steer < 0
        ? cfg.steerResponse * 1.35
        : cfg.steerResponse;
    this.steer = damp(this.steer, steerIn, steerRate, dt);

    const lowSpeedAuthority = 0.44 + 0.56 * clamp(v / 11, 0, 1);
    const highSpeedTaper = 1 / (1 + v / cfg.turnTaperSpeed);
    const carveMult = this.getTurnMultiplier(carve);
    const revSign = vLong < -2.2 ? -1 : 1;
    const targetYawRate =
      -this.steer * cfg.baseTurnRate * lowSpeedAuthority * highSpeedTaper * carveMult * revSign;
    this.yawRate = damp(this.yawRate, this.airborne ? targetYawRate * 0.55 : targetYawRate, 13, dt);

    const dYaw = this.yawRate * dt;
    if (Math.abs(dYaw) > 1e-6) {
      this.sphFwd.applyAxisAngle(this.sphUp, dYaw).normalize();
      this.sphRight.crossVectors(this.sphFwd, this.sphUp).normalize();
      leftAxis.crossVectors(this.sphUp, this.sphFwd).normalize();
      const vectorFactor = this.airborne ? 0.12 : carve ? 0.18 : 0.62;
      _vA.applyAxisAngle(this.sphUp, dYaw * vectorFactor);
    }
    vLong = _vA.dot(this.sphFwd);
    vLat = _vA.dot(leftAxis);

    const overWater = dom.body.oceanRadius > 0 && dom.body.isWaterAt(dom.up);
    const topMult = overWater ? 0.97 : 1.0;

    let accelLong = 0;
    if (this.boosting) {
      const dragK = cfg.boostAccel / (cfg.boostTopSpeed * topMult);
      accelLong += cfg.boostAccel - dragK * Math.max(0, vLong);
    } else if (this.throttle > 0.01) {
      const dragK = cfg.normalAccel / (cfg.normalTopSpeed * topMult);
      accelLong += this.throttle * cfg.normalAccel - dragK * Math.max(0, vLong);
    } else {
      accelLong -= cfg.coastDrag * vLong;
    }

    if (this.brake > 0.01) {
      if (vLong > 1.1) {
        accelLong -= this.brake * cfg.brakeDecel;
      } else if (this.occupied && this.throttle < 0.1) {
        const revDrag = cfg.reverseAccel / cfg.reverseTopSpeed;
        accelLong -= this.brake * cfg.reverseAccel + revDrag * Math.min(0, vLong);
      } else {
        accelLong -= vLong * 5.5;
      }
    }
    if (carve && vLong > 6) accelLong -= 0.16 * vLong;

    // Subtle spherical slope gravity along forward heading
    const dAhead = _vC.copy(dom.up).addScaledVector(this.sphFwd, 2.2 / dom.body.radius).normalize();
    const dBehind = _vD.copy(dom.up).addScaledVector(this.sphFwd, -2.2 / dom.body.radius).normalize();
    const rAhead = Math.max(dom.body.walkableRadiusAt(dAhead), dom.body.oceanRadius);
    const rBehind = Math.max(dom.body.walkableRadiusAt(dBehind), dom.body.oceanRadius);
    const slope = clamp((rAhead - rBehind) / 4.4, -0.55, 0.55);
    const bodyG = dom.gravityStrength > 0.1 ? dom.gravityStrength : dom.body.gravity;
    if (!this.airborne) accelLong -= bodyG * slope * 0.40;

    vLong += accelLong * dt;
    const latDamp = this.airborne ? 0.55 : this.getLatGrip(carve);
    vLat *= Math.exp(-latDamp * dt);

    if (!this.occupied && Math.hypot(vLong, vLat) < 0.22) {
      vLong = 0;
      vLat = 0;
      this.yawRate = 0;
    }

    this.ax = damp(this.ax, accelLong, 10, dt);
    this.vel
      .copy(this.sphFwd)
      .multiplyScalar(vLong)
      .addScaledVector(leftAxis, vLat);
    this.pos.addScaledVector(this.vel, dt);

    // Re-evaluate radial hover height over curved sphere surface & ocean
    const newUp = _vC.subVectors(this.pos, dom.body.center);
    const curR = newUp.length();
    if (curR > 1e-4) newUp.divideScalar(curR);
    else newUp.copy(this.sphUp);

    const surfR = Math.max(dom.body.walkableRadiusAt(newUp), dom.body.oceanRadius);
    const targetR = surfR + cfg.hoverHeight;
    const clearance = curR - surfR;
    const isPod = this.kind === 'podracer';
    const attachWindow = isPod ? 2.6 : 1.75;

    if (clearance <= cfg.hoverHeight + attachWindow) {
      this.airborne = false;
      const err = targetR - curR;
      const kSpring = isPod ? 132 : 74;
      const kDamp = isPod ? 18.0 : 12.0;
      const maxDownPull = isPod ? -bodyG * 4.4 : -bodyG * 1.4;
      const slopeVr = clamp(slope * vLong, -40, 40);
      const repAcc = Math.max(maxDownPull, err * kSpring + (slopeVr - this.vy) * kDamp);
      this.vy += repAcc * dt;
    } else {
      this.airborne = true;
      this.vy -= bodyG * (isPod ? 1.8 : 1.3) * dt;
    }

    let nextR = curR + this.vy * dt;
    const minClearR = surfR + cfg.hoverHeight * 0.34;
    if (nextR < minClearR) {
      nextR = minClearR;
      this.vy = Math.max(0, -this.vy * 0.24);
      this.airborne = false;
    }
    this.pos.copy(newUp).multiplyScalar(nextR).add(dom.body.center);

    // Keep local yaw synced for HUD & audio
    const e = new THREE.Vector3(), n = new THREE.Vector3();
    surfaceBasis(newUp, e, n);
    this.yaw = Math.atan2(this.sphFwd.dot(e), -this.sphFwd.dot(n));
  }

  abstract poseRider(avatar: Avatar, dt: number): void;
}

// ============================================================================
// SPEEDER BIKE (2003 Clone Wars Lancer / 74-Z Inspired)
// ============================================================================

const SPEEDER_CFG: HoverConfig = {
  hoverHeight: 1.1,
  normalTopSpeed: 50,
  boostTopSpeed: 68,
  normalAccel: 35,
  boostAccel: 53,
  brakeDecel: 44,
  reverseTopSpeed: 14,
  reverseAccel: 22,
  coastDrag: 0.36,
  baseTurnRate: 2.8,
  turnTaperSpeed: 62,
  steerResponse: 16,
  latGrip: 10.2,
  carveLatGrip: 3.1,
  carveTurnMult: 1.46,
  maxBank: 0.65,
  pitchAccelScale: 0.0046,
  boostDrain: 25,
  boostRegen: 19,
  heatRise: 0.23,
  heatCool: 0.58,
  overheatCooldown: 1.2,
  colliderRadius: 0.95,
  frontProbeZ: 1.45,
  frontProbeRadius: 0.6,
};

export class SpeederBike extends HoverBase {
  readonly kind = 'speeder' as const;

  readonly handleL = new THREE.Object3D();
  readonly handleR = new THREE.Object3D();
  private readonly handlePivot = new THREE.Group();
  private readonly seatAnchor = new THREE.Object3D();
  private readonly pegL = new THREE.Object3D();
  private readonly pegR = new THREE.Object3D();
  private readonly elbowPoleL = new THREE.Object3D();
  private readonly elbowPoleR = new THREE.Object3D();

  private readonly frontVanes: THREE.Group[] = [];
  private readonly airbrakeFlaps: THREE.Mesh[] = [];
  private readonly exhaustPlume = new THREE.Group();
  private readonly plumeOuterMat: THREE.MeshBasicMaterial;
  private readonly plumeCoreMat: THREE.MeshBasicMaterial;
  private readonly nozzleGlowMat: THREE.MeshStandardMaterial;
  private readonly brakeLightMat: THREE.MeshStandardMaterial;

  constructor(game: Game, x = 0, z = 0, yaw = 0, name = 'Speeder Bike') {
    super(game, SPEEDER_CFG, name);

    const isMobBike = game.isMobileGraphics;
    const ivoryM = isMobBike
      ? new THREE.MeshStandardMaterial({ color: 0xf3efe4, roughness: 0.24, metalness: 0.14 })
      : new THREE.MeshPhysicalMaterial({ color: 0xf3efe4, roughness: 0.16, metalness: 0.18, clearcoat: 1.0, clearcoatRoughness: 0.12, envMapIntensity: 1.45 });
    const crimsonM = isMobBike
      ? new THREE.MeshStandardMaterial({ color: 0xc92626, roughness: 0.24, metalness: 0.18 })
      : new THREE.MeshPhysicalMaterial({ color: 0xc92626, roughness: 0.16, metalness: 0.22, clearcoat: 1.0, clearcoatRoughness: 0.12, envMapIntensity: 1.45 });
    const charcoalM = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x1d222b, roughness: 0.42, metalness: 0.72 }), 'imperialDarkSteel', { repeatX: 2, repeatY: 2 });
    const slateM = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x4d5766, roughness: 0.36, metalness: 0.78 }), 'imperialDarkSteel', { repeatX: 2, repeatY: 2 });
    const saddleM = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x2b2527, roughness: 0.78, metalness: 0.08 }), 'leatherWrap', { repeatX: 2, repeatY: 2 });
    const cyanCoilM = new THREE.MeshStandardMaterial({ color: 0x52ecff, roughness: 0.18, metalness: 0.2, emissive: 0x16b8ff, emissiveIntensity: 1.65 });
    this.nozzleGlowMat = new THREE.MeshStandardMaterial({ color: 0x6cf4ff, roughness: 0.18, metalness: 0.2, emissive: 0x22d4ff, emissiveIntensity: 1.85 });
    this.brakeLightMat = new THREE.MeshStandardMaterial({ color: 0x881414, roughness: 0.22, metalness: 0.15, emissive: 0x990c0c, emissiveIntensity: 0.65 });

    this.plumeOuterMat = new THREE.MeshBasicMaterial({
      color: 0x1fd8ff,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.plumeCoreMat = new THREE.MeshBasicMaterial({
      color: 0xe6ffff,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // ---- Central structural spine & repulsor belly (~3.8 m total: z = -1.62 .. +2.20) ----
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 2.38), charcoalM);
    spine.position.set(0, -0.02, -0.15);

    const bellySkid = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.08, 1.85), slateM);
    bellySkid.position.set(0, -0.17, -0.08);

    const ventralGlow = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.03, 1.38), cyanCoilM);
    ventralGlow.position.set(0, -0.215, 0.02);

    // ---- Sculpted forward armored cowling (ivory + crimson military stripe) ----
    const mainCowl = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.25, 1.24), ivoryM);
    mainCowl.position.set(0, 0.16, 0.44);
    mainCowl.rotation.x = 0.12;

    const dorsalStripe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.035, 1.22), crimsonM);
    dorsalStripe.position.set(0, 0.282, 0.44);
    dorsalStripe.rotation.x = 0.12;

    const noseWedge = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.62), ivoryM);
    noseWedge.position.set(0, 0.07, 1.18);
    noseWedge.rotation.x = 0.19;

    const noseStripe = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.03, 0.58), crimsonM);
    noseStripe.position.set(0, 0.148, 1.18);
    noseStripe.rotation.x = 0.19;

    const noseSensor = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.065, 0.14), cyanCoilM);
    noseSensor.position.set(0, 0.02, 1.46);

    // ---- Slim contoured saddle seat & rear armored tail cowling ----
    const saddleBase = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.11, 0.72), saddleM);
    saddleBase.position.set(0, 0.14, -0.44);
    const saddleBolster = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.13, 0.18), saddleM);
    saddleBolster.position.set(0, 0.21, -0.78);
    saddleBolster.rotation.x = -0.25;

    const tailCowl = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.84), ivoryM);
    tailCowl.position.set(0, 0.16, -1.16);
    tailCowl.rotation.x = -0.1;

    const tailStripe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.035, 0.8), crimsonM);
    tailStripe.position.set(0, 0.278, -1.16);
    tailStripe.rotation.x = -0.1;

    const dorsalFin = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.22, 0.54), crimsonM);
    dorsalFin.position.set(0, 0.36, -1.28);
    dorsalFin.rotation.x = -0.22;

    const brakeBar = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.055, 0.05), this.brakeLightMat);
    brakeBar.position.set(0, 0.22, -1.58);

    this.chassis.add(
      spine,
      bellySkid,
      ventralGlow,
      mainCowl,
      dorsalStripe,
      noseWedge,
      noseStripe,
      noseSensor,
      saddleBase,
      saddleBolster,
      tailCowl,
      tailStripe,
      dorsalFin,
      brakeBar,
    );

    // ---- Elongated twin front outrigger steering forks + pivoting forward vanes ----
    const crossBrace = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.055, 0.1), charcoalM);
    crossBrace.position.set(0, 0.02, 1.62);
    this.chassis.add(crossBrace);

    for (const side of [1, -1]) {
      // side = +1 is Left (+X), side = -1 is Right (-X)
      const cowlFlank = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.18, 0.96), crimsonM);
      cowlFlank.position.set(side * 0.28, 0.11, 0.36);
      cowlFlank.rotation.set(0.1, side * 0.04, 0);

      // Angled twin-spar outrigger fork booms reaching to z = +2.18
      const upperBoom = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.065, 1.38), charcoalM);
      upperBoom.position.set(side * 0.25, 0.06, 1.42);
      upperBoom.rotation.set(0.05, side * 0.055, 0);

      const lowerBoom = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.05, 1.34), slateM);
      lowerBoom.position.set(side * 0.23, -0.04, 1.4);
      lowerBoom.rotation.set(0.09, side * 0.055, 0);

      const boomShield = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 0.88), ivoryM);
      boomShield.position.set(side * 0.27, 0.075, 1.46);
      boomShield.rotation.set(0.05, side * 0.055, 0);

      // Forward outrigger steering vane pivot at nose tip (z = +2.02 .. +2.22)
      const vanePivot = new THREE.Group();
      vanePivot.position.set(side * 0.31, 0.06, 2.04);

      const vaneMain = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.26, 0.36), ivoryM);
      vaneMain.position.set(0, 0.03, 0.02);
      vaneMain.rotation.z = side * -0.24;

      const vaneAccent = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.09, 0.32), crimsonM);
      vaneAccent.position.set(side * 0.02, 0.11, 0.04);
      vaneAccent.rotation.z = side * -0.24;

      const canardBlade = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.035, 0.26), charcoalM);
      canardBlade.position.set(side * 0.08, -0.04, 0.04);
      canardBlade.rotation.z = side * 0.14;

      vanePivot.add(vaneMain, vaneAccent, canardBlade);
      this.frontVanes.push(vanePivot);

      // Side thruster pods, louvered vents & flaring airbrake flaps
      const sidePod = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, 0.86), ivoryM);
      sidePod.position.set(side * 0.31, 0.05, -0.84);

      const intakeThroat = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.12), charcoalM);
      intakeThroat.position.set(side * 0.32, 0.05, -0.4);

      const ventGlow = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.09, 0.52), cyanCoilM);
      ventGlow.position.set(side * 0.405, 0.05, -0.86);

      const airFlap = new THREE.Mesh(
        new THREE.BoxGeometry(0.035, 0.17, 0.34).translate(0, 0, -0.17),
        crimsonM,
      );
      airFlap.position.set(side * 0.4, 0.07, -0.87);
      this.airbrakeFlaps.push(airFlap);

      // Rear-set footpeg strut & peg anchor
      const pegStrut = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.045, 0.07), charcoalM);
      pegStrut.position.set(side * 0.21, -0.22, -0.3);
      const pegTip = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.022, 0.11, 8).rotateZ(Math.PI / 2),
        slateM,
      );
      pegTip.position.set(side * 0.25, -0.22, -0.3);

      this.chassis.add(
        cowlFlank,
        upperBoom,
        lowerBoom,
        boomShield,
        vanePivot,
        sidePod,
        intakeThroat,
        ventGlow,
        airFlap,
        pegStrut,
        pegTip,
      );
    }

    // ---- Steering column, holo-gauge & handlebars with handleL / handleR anchors ----
    const riser = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.26, 0.1), charcoalM);
    riser.position.set(0, 0.35, 0.24);
    riser.rotation.x = -0.24;

    const holoScreen = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, 0.03), cyanCoilM);
    holoScreen.position.set(0, 0.42, 0.31);
    holoScreen.rotation.x = -0.46;

    this.handlePivot.position.set(0, 0.47, 0.21);
    const barCenter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, 0.36, 8).rotateZ(Math.PI / 2),
      charcoalM,
    );
    this.handlePivot.add(barCenter);

    for (const side of [1, -1]) {
      const gripTube = new THREE.Mesh(
        new THREE.CylinderGeometry(0.024, 0.024, 0.18, 8).rotateZ(Math.PI / 2),
        saddleM,
      );
      gripTube.position.set(side * 0.25, -0.01, -0.03);
      gripTube.rotation.y = side * -0.22;

      const handGuard = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.055, 0.04), ivoryM);
      handGuard.position.set(side * 0.27, 0.0, 0.04);
      handGuard.rotation.y = side * -0.22;

      this.handlePivot.add(gripTube, handGuard);
    }

    // Exact hand grip anchors (+X = Left hand, -X = Right hand)
    this.handleL.position.set(0.26, -0.01, -0.04);
    this.handleR.position.set(-0.26, -0.01, -0.04);
    this.handlePivot.add(this.handleL, this.handleR);
    this.chassis.add(riser, holoScreen, this.handlePivot);

    // Rider IK anchors in chassis space
    this.seatAnchor.position.set(0, 0.33, -0.46);
    this.pegL.position.set(0.25, -0.22, -0.3);
    this.pegR.position.set(-0.25, -0.22, -0.3);
    this.elbowPoleL.position.set(0.56, 0.34, -0.26);
    this.elbowPoleR.position.set(-0.56, 0.34, -0.26);
    this.chassis.add(this.seatAnchor, this.pegL, this.pegR, this.elbowPoleL, this.elbowPoleR);

    // ---- Rear repulsor nozzle & glowing cyan exhaust cone ----
    const nozzleShroud = new THREE.Mesh(
      new THREE.CylinderGeometry(0.19, 0.23, 0.26, 10).rotateX(Math.PI / 2),
      charcoalM,
    );
    nozzleShroud.position.set(0, 0.08, -1.52);

    const nozzleRing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.16, 0.14, 10).rotateX(Math.PI / 2),
      this.nozzleGlowMat,
    );
    nozzleRing.position.set(0, 0.08, -1.61);

    this.exhaustPlume.position.set(0, 0.08, -1.64);
    const coneOuterG = new THREE.ConeGeometry(0.2, 1.35, 12, 1, true)
      .translate(0, 0.675, 0)
      .rotateX(-Math.PI / 2);
    const coneCoreG = new THREE.ConeGeometry(0.11, 0.88, 10)
      .translate(0, 0.44, 0)
      .rotateX(-Math.PI / 2);
    const coneOuter = new THREE.Mesh(coneOuterG, this.plumeOuterMat);
    const coneCore = new THREE.Mesh(coneCoreG, this.plumeCoreMat);
    coneOuter.userData.noShadow = true;
    coneCore.userData.noShadow = true;
    this.exhaustPlume.add(coneOuter, coneCore);

    this.chassis.add(nozzleShroud, nozzleRing, this.exhaustPlume);

    enableToonShadows(this.group);
    game.scene.add(this.group);
    this.reset(x, z, yaw);
  }

  syncVisual(dt: number): void {
    const t = this.game.time + this.phaseSeed;
    const idleBob = Math.sin(t * 3.4) * 0.038;

    const isSph = this.game.isInSphericalMode() && this.sphInit;
    if (isSph) {
      this.group.position.copy(this.pos).addScaledVector(this.sphUp, idleBob);
      quatFromUpForward(this.sphUp, this.sphFwd, this.group.quaternion);
    } else {
      this.group.position.set(this.pos.x, this.pos.y + idleBob, this.pos.z);
      this.group.rotation.set(0, this.yaw, 0);
    }

    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const spd = this.speed;

    // Terrain pitch alignment + acceleration squat / airbrake nose-dive
    let terrainPitch = 0;
    if (!this.airborne) {
      if (isSph) {
        const dom = resolveDominantSphericalBody(this.pos, this.game.activeSphericalBodies, _hvDomRes);
        if (dom) {
          const dF = _vA.copy(dom.up).addScaledVector(this.sphFwd, 1.4 / dom.body.radius).normalize();
          const dB = _vB.copy(dom.up).addScaledVector(this.sphFwd, -1.4 / dom.body.radius).normalize();
          const rF = Math.max(dom.body.walkableRadiusAt(dF), dom.body.oceanRadius);
          const rB = Math.max(dom.body.walkableRadiusAt(dB), dom.body.oceanRadius);
          terrainPitch = -Math.atan2(rF - rB, 2.8) * 0.72;
        }
      } else {
        const hF = this.surfaceHeightAt(this.pos.x + fx * 1.4, this.pos.z + fz * 1.4, this.pos.y + 2);
        const hB = this.surfaceHeightAt(this.pos.x - fx * 1.4, this.pos.z - fz * 1.4, this.pos.y + 2);
        terrainPitch = -Math.atan2(hF - hB, 2.8) * 0.72;
      }
    }
    const accelPitch = clamp(-this.ax * this.cfg.pitchAccelScale, -0.14, 0.16);
    const boostPitch = this.boosting ? -0.05 : 0;
    const targetPitch = clamp(terrainPitch + accelPitch + boostPitch, -0.45, 0.45);

    // Deep motorcycle-style banking into corners (roll up to +/-0.65 rad; +roll leans top right -X)
    const speedBankFactor = clamp(spd / 20, 0.12, 1);
    const carveBoost = this.carving ? 1.18 : 1.0;
    const targetRoll = clamp(
      (this.steer * 0.52 * speedBankFactor - this.yawRate * 0.14 * speedBankFactor) * carveBoost,
      -this.cfg.maxBank,
      this.cfg.maxBank,
    );

    this.pitch = dt > 0 ? damp(this.pitch, targetPitch, 11, dt) : targetPitch;
    this.roll = dt > 0 ? damp(this.roll, targetRoll, 12, dt) : targetRoll;
    this.chassis.rotation.set(this.pitch, 0, this.roll);

    // Handlebar & forward outrigger steering vane deflection
    const barAngle = -this.steer * 0.34;
    this.handlePivot.rotation.y = barAngle;
    for (const v of this.frontVanes) {
      v.rotation.y = -this.steer * 0.42;
      v.rotation.z = this.steer * 0.18;
    }

    // Flaring side airbrake flaps (hinged at leading edge so trailing edges swing outward)
    const flapOpen = clamp(this.brake * 0.55 + (this.carving ? 0.45 : 0), 0, 0.85);
    this.airbrakeFlaps[0].rotation.y = -flapOpen;
    this.airbrakeFlaps[1].rotation.y = flapOpen;

    // Brake light strip
    const braking = this.brake > 0.12 || this.carving;
    this.brakeLightMat.color.setHex(braking ? 0xff3224 : 0x7c1212);
    this.brakeLightMat.emissive.setHex(braking ? 0xff2210 : 0x880808);
    this.brakeLightMat.emissiveIntensity = braking ? 2.8 : 0.45;

    // Glowing cyan rear repulsor exhaust cone (flares bright white-blue during boost)
    this.boostVis = dt > 0 ? damp(this.boostVis, this.boosting ? 1 : 0, 14, dt) : this.boosting ? 1 : 0;
    const thrustLoad = clamp(0.28 + this.throttle * 0.62 + this.boostVis * 0.95, 0.22, 1.85);
    const flicker = 0.92 + Math.sin(t * 43) * 0.08 + (dt > 0 ? (Math.random() - 0.5) * 0.1 : 0);

    this.plumeOuterMat.color.setHex(this.boostVis > 0.45 ? 0x86f6ff : 0x1fd8ff);
    this.plumeOuterMat.opacity = clamp(0.46 + thrustLoad * 0.28, 0.4, 0.95);
    this.plumeCoreMat.color.setHex(this.boostVis > 0.3 ? 0xffffff : 0xd6fcff);
    this.nozzleGlowMat.emissiveIntensity = 1.1 + this.boostVis * 1.9;

    const xyScale = (0.78 + this.boostVis * 0.52) * (0.95 + ( flicker - 0.92 ) * 0.5);
    const zScale = thrustLoad * (1 + this.boostVis * 0.65) * flicker;
    this.exhaustPlume.scale.set(xyScale, xyScale, zScale);
    this.group.updateMatrixWorld(true);

    // Boost exhaust sparks + surface repulsor wake
    if (this.boosting && dt > 0 && Math.random() < 0.65) {
      this.exhaustPlume.getWorldPosition(_vD);
      this.game.fx.burst(_vD, 0x7ef6ff, 2, 4.5, { life: 0.18, gravity: 0, drag: 3.5 });
    }
    this.emitRepulsorSurfaceFX(dt, 1.1);
  }

  poseRider(avatar: Avatar, dt: number): void {
    this.group.updateMatrixWorld(true);
    avatar.setVisible(true);
    avatar.saber.on = false;

    const clip = avatar.has('Driving_Loop') ? 'Driving_Loop' : 'Crouch_Idle_Loop';
    avatar.play(clip, 0.14);

    this.chassis.getWorldQuaternion(_qChassis);
    avatar.root.quaternion.copy(_qChassis);
    avatar.root.position.copy(this.pos);

    // Aggressive forward speeder-tuck lean + subtle cornering body shift
    const tuck = 0.50 + this.boostVis * 0.10 + clamp(this.speed / 85, 0, 0.08);
    avatar.body.position.set(-this.steer * 0.045, 0, 0);
    avatar.body.rotation.set(tuck, 0, this.steer * 0.12);
    avatar.update(dt);

    // Seat DEF-hips flush onto the speeder saddle
    avatar.boneWorld(avatar.hips, _hipsW);
    this.seatAnchor.getWorldPosition(_seatW);
    avatar.root.position.add(_seatW).sub(_hipsW);
    avatar.root.updateMatrixWorld(true);

    // Lock both hands onto the handlebars
    this.handleL.getWorldPosition(_handLW);
    this.handleR.getWorldPosition(_handRW);
    this.elbowPoleL.getWorldPosition(_poleLW);
    this.elbowPoleR.getWorldPosition(_poleRW);
    avatar.reachWorld('L', _handLW, _poleLW, 1);
    avatar.reachWorld('R', _handRW, _poleRW, 1);

    // Plant both feet onto the rear-set footpegs with knees tucked outward/forward straddling the cowling
    this.pegL.getWorldPosition(_footLW);
    this.pegR.getWorldPosition(_footRW);
    _kneeLW.set(0.42, 0.22, 0.88).applyQuaternion(_qChassis).normalize();
    _kneeRW.set(-0.42, 0.22, 0.88).applyQuaternion(_qChassis).normalize();
    avatar.plantFoot('L', _footLW, _kneeLW, 1);
    avatar.plantFoot('R', _footRW, _kneeRW, 1);

    // Raise chin to counter deeper torso tuck and look into the turn
    avatar.look(-this.steer * 0.28, -0.38 - this.boostVis * 0.08);
    avatar.syncMaceWinduVehiclePose(
      {
        seatWorld: _seatW,
        handLWorld: _handLW,
        handRWorld: _handRW,
        elbowPoleLWorld: _poleLW,
        elbowPoleRWorld: _poleRW,
        footLWorld: _footLW,
        footRWorld: _footRW,
        kneeDirLWorld: _kneeLW,
        kneeDirRWorld: _kneeRW,
        chassisQuat: _qChassis,
      },
      dt,
    );
    avatar.saber.update(dt, false, false);
  }
}

// ============================================================================
// PODRACER (Twin-Turbine Hover Racer with Crackling Energy Binders)
// ============================================================================

const PODRACER_MAX_TILT = 1.35; // ~77.3 deg dramatic Episode I: Racer sideways canyon squeeze!

const PODRACER_CFG: HoverConfig = {
  hoverHeight: 0.64,
  normalTopSpeed: 79,
  boostTopSpeed: 122,
  normalAccel: 46,
  boostAccel: 136,
  brakeDecel: 78,
  reverseTopSpeed: 16,
  reverseAccel: 24,
  coastDrag: 0.34,
  baseTurnRate: 2.38,
  turnTaperSpeed: 54,
  steerResponse: 13.8,
  latGrip: 9.8,
  carveLatGrip: 3.1,
  carveTurnMult: 1.74,
  maxBank: 0.2,
  pitchAccelScale: 0.0034,
  boostDrain: 26,
  boostRegen: 36,
  heatRise: 0.34,
  heatCool: 0.48,
  overheatCooldown: 1.65,
  colliderRadius: 1.35,
  frontProbeZ: 3.85,
  frontProbeRadius: 2.1,
};

export type PodracerId = 'anakin' | 'sebulba' | 'gasgano' | 'bumpy' | 'quadinaros' | 'teemto';

export interface PodracerSpec {
  id: PodracerId;
  pilotName: string;
  craftName: string;
  displayName: string;
  shortPilot: string;
  role: string;
  accent: string;
  stats: {
    speed: number;
    handling: number;
    stability: number;
    boost: number;
  };
  primaryHex: number;
  secondaryHex: number;
  binderHex: number;
  plumeHex: number;
  nacelleSpan: number;
  nacelleScale: [number, number, number];
  splitX: boolean;
  quadEngines: boolean;
  ramHorns: boolean;
  sidePods: boolean;
  normalTopSpeed: number;
  boostTopSpeed: number;
  normalAccel: number;
  boostAccel: number;
  brakeDecel: number;
  baseTurnRate: number;
  turnTaperSpeed: number;
  steerResponse: number;
  carveTurnMult: number;
  latGrip: number;
  carveLatGrip: number;
  boostDrain: number;
  boostRegen: number;
  heatRise: number;
  heatCool: number;
  damageTakenMult: number;
  ramDamageMult: number;
  knockbackMult: number;
  aiBasePace: number;
  aiCornerGripG: number;
}

export const PODRACER_ROSTER: PodracerSpec[] = [
  {
    id: 'anakin',
    pilotName: 'Anakin Skywalker',
    craftName: 'Radon-Ulzer 620C',
    displayName: 'Anakin - Radon-Ulzer 620C',
    shortPilot: 'ANAKIN',
    role: 'Agile Custom Racer',
    accent: '#66ecff',
    stats: { speed: 82, handling: 92, stability: 68, boost: 86 },
    primaryHex: 0x2b5d9e,
    secondaryHex: 0xd48b28,
    binderHex: 0xd838ff,
    plumeHex: 0xff862c,
    nacelleSpan: 1.75,
    nacelleScale: [1.0, 1.0, 1.0],
    splitX: false,
    quadEngines: false,
    ramHorns: false,
    sidePods: false,
    normalTopSpeed: 80.0,
    boostTopSpeed: 125.5,
    normalAccel: 50.0,
    boostAccel: 142.0,
    brakeDecel: 83.0,
    baseTurnRate: 2.56,
    turnTaperSpeed: 59.0,
    steerResponse: 15.6,
    carveTurnMult: 1.82,
    latGrip: 10.2,
    carveLatGrip: 3.2,
    boostDrain: 21.0,
    boostRegen: 40.0,
    heatRise: 0.27,
    heatCool: 0.54,
    damageTakenMult: 1.06,
    ramDamageMult: 0.95,
    knockbackMult: 1.08,
    aiBasePace: 84.0,
    aiCornerGripG: 77,
  },
  {
    id: 'sebulba',
    pilotName: 'Sebulba',
    craftName: 'Plug-F Mammoth',
    displayName: 'Sebulba - Plug-F Mammoth',
    shortPilot: 'SEBULBA',
    role: 'Heavy Split-X Juggernaut',
    accent: '#ff8c38',
    stats: { speed: 96, handling: 64, stability: 96, boost: 74 },
    primaryHex: 0xd95a1b,
    secondaryHex: 0x23272e,
    binderHex: 0xff52f2,
    plumeHex: 0xff8224,
    nacelleSpan: 2.12,
    nacelleScale: [1.22, 1.22, 1.16],
    splitX: true,
    quadEngines: false,
    ramHorns: false,
    sidePods: true,
    normalTopSpeed: 86.5,
    boostTopSpeed: 132.5,
    normalAccel: 45.0,
    boostAccel: 136.0,
    brakeDecel: 72.0,
    baseTurnRate: 1.98,
    turnTaperSpeed: 48.0,
    steerResponse: 11.2,
    carveTurnMult: 1.66,
    latGrip: 12.6,
    carveLatGrip: 3.95,
    boostDrain: 28.0,
    boostRegen: 33.0,
    heatRise: 0.36,
    heatCool: 0.45,
    damageTakenMult: 0.60,
    ramDamageMult: 1.36,
    knockbackMult: 0.66,
    aiBasePace: 84.8,
    aiCornerGripG: 73,
  },
  {
    id: 'gasgano',
    pilotName: 'Gasgano',
    craftName: 'Ord Pedrovia Custom',
    displayName: 'Gasgano - Ord Pedrovia',
    shortPilot: 'GASGANO',
    role: 'Precision Cornering Ace',
    accent: '#52f09a',
    stats: { speed: 80, handling: 98, stability: 84, boost: 72 },
    primaryHex: 0x247f4d,
    secondaryHex: 0xc69634,
    binderHex: 0xd462ff,
    plumeHex: 0xff9d42,
    nacelleSpan: 1.56,
    nacelleScale: [0.86, 0.86, 1.12],
    splitX: false,
    quadEngines: false,
    ramHorns: false,
    sidePods: false,
    normalTopSpeed: 78.5,
    boostTopSpeed: 121.0,
    normalAccel: 51.5,
    boostAccel: 132.0,
    brakeDecel: 88.0,
    baseTurnRate: 2.76,
    turnTaperSpeed: 65.0,
    steerResponse: 17.2,
    carveTurnMult: 1.90,
    latGrip: 13.2,
    carveLatGrip: 3.85,
    boostDrain: 29.5,
    boostRegen: 34.0,
    heatRise: 0.38,
    heatCool: 0.46,
    damageTakenMult: 0.80,
    ramDamageMult: 1.04,
    knockbackMult: 0.82,
    aiBasePace: 83.2,
    aiCornerGripG: 80,
  },
  {
    id: 'bumpy',
    pilotName: 'Ark "Bumpy" Roose',
    craftName: 'Plug-8G 927 Cluster',
    displayName: 'Bumpy Roose - Plug-8G 927',
    shortPilot: 'BUMPY',
    role: 'Cluster-Turbine Brawler',
    accent: '#ff8a48',
    stats: { speed: 92, handling: 70, stability: 76, boost: 94 },
    primaryHex: 0x3b6064,
    secondaryHex: 0xd96b27,
    binderHex: 0xd84cff,
    plumeHex: 0xff8c38,
    nacelleSpan: 2.16,
    nacelleScale: [1.0, 1.0, 1.0],
    splitX: false,
    quadEngines: false,
    ramHorns: false,
    sidePods: false,
    normalTopSpeed: 84.5,
    boostTopSpeed: 135.0,
    normalAccel: 46.0,
    boostAccel: 152.0,
    brakeDecel: 75.0,
    baseTurnRate: 2.12,
    turnTaperSpeed: 51.0,
    steerResponse: 12.2,
    carveTurnMult: 1.70,
    latGrip: 10.8,
    carveLatGrip: 3.35,
    boostDrain: 17.5,
    boostRegen: 43.0,
    heatRise: 0.22,
    heatCool: 0.58,
    damageTakenMult: 0.90,
    ramDamageMult: 1.12,
    knockbackMult: 0.90,
    aiBasePace: 83.0,
    aiCornerGripG: 71,
  },
  {
    id: 'quadinaros',
    pilotName: 'Ben Quadinaros',
    craftName: 'BT310 Quadra-Pod',
    displayName: 'Quadinaros - BT310 Quadra-Pod',
    shortPilot: 'QUADINAROS',
    role: 'Quad-Turbine Boost Rocket',
    accent: '#ffd84d',
    stats: { speed: 94, handling: 68, stability: 58, boost: 98 },
    primaryHex: 0xe0a61e,
    secondaryHex: 0x265690,
    binderHex: 0x52e8ff,
    plumeHex: 0xffa838,
    nacelleSpan: 1.86,
    nacelleScale: [0.88, 0.88, 1.05],
    splitX: false,
    quadEngines: true,
    ramHorns: false,
    sidePods: false,
    normalTopSpeed: 85.0,
    boostTopSpeed: 137.0,
    normalAccel: 48.0,
    boostAccel: 164.0,
    brakeDecel: 73.0,
    baseTurnRate: 2.08,
    turnTaperSpeed: 50.0,
    steerResponse: 12.0,
    carveTurnMult: 1.72,
    latGrip: 8.2,
    carveLatGrip: 2.6,
    boostDrain: 15.5,
    boostRegen: 46.0,
    heatRise: 0.195,
    heatCool: 0.62,
    damageTakenMult: 1.28,
    ramDamageMult: 0.84,
    knockbackMult: 1.26,
    aiBasePace: 83.8,
    aiCornerGripG: 69,
  },
  {
    id: 'teemto',
    pilotName: 'Teemto Pagalies',
    craftName: 'IPG-X1131 Longtail',
    displayName: 'Teemto Pagalies - IPG-X1131',
    shortPilot: 'TEEMTO',
    role: 'Gyro-Ring Precision Racer',
    accent: '#6ae4ff',
    stats: { speed: 86, handling: 88, stability: 92, boost: 80 },
    primaryHex: 0x3b4858,
    secondaryHex: 0xc29e4a,
    binderHex: 0xd458ff,
    plumeHex: 0x58dcff,
    nacelleSpan: 1.72,
    nacelleScale: [1.0, 1.0, 1.0],
    splitX: false,
    quadEngines: false,
    ramHorns: false,
    sidePods: false,
    normalTopSpeed: 82.8,
    boostTopSpeed: 128.0,
    normalAccel: 49.2,
    boostAccel: 141.0,
    brakeDecel: 85.5,
    baseTurnRate: 2.46,
    turnTaperSpeed: 58.5,
    steerResponse: 15.2,
    carveTurnMult: 1.82,
    latGrip: 12.8,
    carveLatGrip: 4.0,
    boostDrain: 24.0,
    boostRegen: 37.5,
    heatRise: 0.31,
    heatCool: 0.51,
    damageTakenMult: 0.68,
    ramDamageMult: 1.24,
    knockbackMult: 0.72,
    aiBasePace: 83.1,
    aiCornerGripG: 77,
  },
];

export function getPodracerSpec(id: PodracerId): PodracerSpec {
  return PODRACER_ROSTER.find((p) => p.id === id) ?? PODRACER_ROSTER[0];
}

interface TurbineNacelle {
  side: 1 | -1; // +1 = Left (+X), -1 = Right (-X)
  root: THREE.Group;
  fan: THREE.Group;
  radFlaps: THREE.Group[];
  plume: THREE.Group;
  binderTip: THREE.Object3D;
  cableHitch: THREE.Object3D;
  exhaustOrigin: THREE.Object3D;
  splitXGroup: THREE.Group;
  ramHornGroup: THREE.Group;
  upperQuadGroup: THREE.Group;
  upperFan: THREE.Group;
  upperPlume: THREE.Group;
}

const BINDER_SEGS = 16;

let _podWeatheredAlbedo: THREE.CanvasTexture | null = null;
let _podWeatheredBump: THREE.CanvasTexture | null = null;

function getPodWeatheredTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  if (_podWeatheredAlbedo && _podWeatheredBump) {
    return { map: _podWeatheredAlbedo, bump: _podWeatheredBump };
  }
  const sz = 256;
  const cA = document.createElement('canvas');
  const cB = document.createElement('canvas');
  cA.width = cA.height = sz;
  cB.width = cB.height = sz;
  const gA = cA.getContext('2d')!;
  const gB = cB.getContext('2d')!;

  gA.fillStyle = '#d4d8de';
  gA.fillRect(0, 0, sz, sz);
  gB.fillStyle = '#808080';
  gB.fillRect(0, 0, sz, sz);

  // Brushed metal micro-grain, desert sand scratches, and heat-soot gradient toward aft nozzle
  let seed = 90421;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 1100; i++) {
    const x = rnd() * sz;
    const y = rnd() * sz;
    const len = 4 + rnd() * 26;
    const bright = rnd() > 0.45;
    gA.fillStyle = bright ? 'rgba(255,255,255,0.12)' : 'rgba(38,32,28,0.16)';
    gA.fillRect(x, y, 1.4, len);
    gB.fillStyle = bright ? 'rgba(215,215,215,0.22)' : 'rgba(45,45,45,0.22)';
    gB.fillRect(x, y, 1.4, len);
  }

  // Panel seam lines & rivet rows
  gA.strokeStyle = 'rgba(24,26,32,0.52)';
  gB.strokeStyle = 'rgba(24,24,24,0.85)';
  gA.lineWidth = 1.6;
  gB.lineWidth = 2.0;
  for (const py of [52, 118, 186]) {
    gA.beginPath(); gA.moveTo(0, py); gA.lineTo(sz, py); gA.stroke();
    gB.beginPath(); gB.moveTo(0, py); gB.lineTo(sz, py); gB.stroke();
    for (let rx = 8; rx < sz; rx += 16) {
      gA.fillStyle = 'rgba(40,44,52,0.55)';
      gA.fillRect(rx, py - 5, 2.2, 2.2);
      gA.fillRect(rx, py + 3, 2.2, 2.2);
      gB.fillStyle = '#d8d8d8';
      gB.fillRect(rx, py - 5, 2.2, 2.2);
      gB.fillRect(rx, py + 3, 2.2, 2.2);
    }
  }
  for (const px of [64, 128, 192]) {
    gA.beginPath(); gA.moveTo(px, 0); gA.lineTo(px, sz); gA.stroke();
    gB.beginPath(); gB.moveTo(px, 0); gB.lineTo(px, sz); gB.stroke();
  }

  // Rear turbine exhaust soot darkening
  const soot = gA.createLinearGradient(0, 0, 0, sz);
  soot.addColorStop(0.0, 'rgba(20,16,14,0.48)');
  soot.addColorStop(0.28, 'rgba(34,28,22,0.14)');
  soot.addColorStop(0.75, 'rgba(255,248,236,0.0)');
  soot.addColorStop(1.0, 'rgba(30,26,22,0.18)');
  gA.fillStyle = soot;
  gA.fillRect(0, 0, sz, sz);

  const tA = new THREE.CanvasTexture(cA);
  tA.wrapS = tA.wrapT = THREE.RepeatWrapping;
  tA.colorSpace = THREE.SRGBColorSpace;
  tA.anisotropy = 4;

  const tB = new THREE.CanvasTexture(cB);
  tB.wrapS = tB.wrapT = THREE.RepeatWrapping;
  tB.anisotropy = 4;

  _podWeatheredAlbedo = tA;
  _podWeatheredBump = tB;
  return { map: tA, bump: tB };
}

export class Podracer extends HoverBase {
  readonly kind = 'podracer' as const;
  variantId: PodracerId = 'anakin';
  spec: PodracerSpec = PODRACER_ROSTER[0];
  private nacelleSpan = 1.75;

  private readonly podGroup = new THREE.Group();
  private readonly sidePodsGroup = new THREE.Group();
  private readonly nacelles: [TurbineNacelle, TurbineNacelle];
  private readonly flexCables: [
    { mesh: THREE.Mesh; pos: Float32Array; pts: THREE.Vector3[]; segs: number; sides: number },
    { mesh: THREE.Mesh; pos: Float32Array; pts: THREE.Vector3[]; segs: number; sides: number },
  ];
  private readonly podHitchL = new THREE.Object3D();
  private readonly podHitchR = new THREE.Object3D();
  private readonly paintPrimaryM: THREE.MeshStandardMaterial;
  private readonly paintSecondaryM: THREE.MeshStandardMaterial;

  // Cockpit rider IK anchors & VR First-Person interior telemetry/limb rig
  private readonly seatAnchor = new THREE.Object3D();
  private readonly cockpitEyeAnchor = new THREE.Object3D();
  private readonly fpPilotGroup = new THREE.Group();
  private readonly fpHelmetGroup = new THREE.Group();
  private readonly fpHandL = new THREE.Group();
  private readonly fpHandR = new THREE.Group();
  private firstPersonMode = false;
  private dashCanvas: HTMLCanvasElement | null = null;
  private dashCtx: CanvasRenderingContext2D | null = null;
  private dashTex: THREE.CanvasTexture | null = null;
  private dashAcc = 0;
  private dialNeedleL: THREE.Mesh | null = null;
  private dialNeedleR: THREE.Mesh | null = null;
  private readonly leverPivotL = new THREE.Group();
  private readonly leverPivotR = new THREE.Group();
  readonly leverL = new THREE.Object3D();
  readonly leverR = new THREE.Object3D();
  private readonly pedalL = new THREE.Object3D();
  private readonly pedalR = new THREE.Object3D();
  private readonly elbowPoleL = new THREE.Object3D();
  private readonly elbowPoleR = new THREE.Object3D();

  // Crackling purple & electric-cyan energy coupling binder between front engine noses (z = +5.1)
  private readonly binderArcA: THREE.Line;
  private readonly binderArcB: THREE.Line;
  private readonly binderArcC: THREE.Line;
  private readonly binderArcPosA = new Float32Array((BINDER_SEGS + 1) * 3);
  private readonly binderArcPosB = new Float32Array((BINDER_SEGS + 1) * 3);
  private readonly binderArcPosC = new Float32Array((BINDER_SEGS + 1) * 3);
  private readonly binderBeam = new THREE.Group();
  private readonly binderCoreMat: THREE.MeshBasicMaterial;
  private readonly binderHaloMat: THREE.MeshBasicMaterial;

  // Wobbly 2nd-order spring-damper physics linking trailing cockpit pod to independent left/right turbine engines
  private podLagX = 0;
  private podLagVx = 0;
  private podLagY = 0;
  private podLagVy = 0;
  private podLagZ = 0;
  private podLagVz = 0;
  private podLagRoll = 0;
  private podLagRollV = 0;
  private podLagYaw = 0;
  private podLagYawV = 0;
  private engSpringY: [number, number] = [0, 0];
  private engSpringVy: [number, number] = [0, 0];
  private engSpringX: [number, number] = [0, 0];
  private engSpringVx: [number, number] = [0, 0];
  private prevVyForBounce = 0;
  private wasAirbornePrev = false;
  private overheatBeepCD = 0;
  private fxBinderSparkAcc = 0;

  // Shared turbine plasma & heat materials
  private readonly plasmaOuterMat: THREE.MeshBasicMaterial;
  private readonly plasmaCyanMat: THREE.MeshBasicMaterial;
  private readonly plasmaCoreMat: THREE.MeshBasicMaterial;
  private turbineHeatMat: THREE.MeshStandardMaterial;
  private readonly heatGaugeMat: THREE.MeshStandardMaterial;
  private fanAngle = 0;
  private appliedGlbVariant: PodracerId | null = null;
  private procHullHidden: THREE.Object3D[] = [];
  private glbSkinMounts: THREE.Object3D[] = [];

  // Episode I: Racer mouse steering / sideways tilt, overheat fire & destruction state
  private mouseSteer = 0;
  private mouseTilt = 0;
  private manualTilt = 0;
  private respawnT = 0;
  private fxBoostAcc = 0;
  private fxWarnAcc = 0;
  private fxFireAcc = 0;
  private fxRepairAcc = 0;

  constructor(game: Game, x = 0, z = 0, yaw = 0, name = 'Podracer') {
    super(game, { ...PODRACER_CFG }, name);

    // Realistic weathered PBR materials (brushed titanium, sand-abraded racing enamel, exposed oily mechanical steel)
    const { map: hullMap, bump: hullBump } = getPodWeatheredTextures();
    const isPodMob = game.isMobileGraphics;
    const paintBlueM = isPodMob
      ? new THREE.MeshStandardMaterial({
          color: 0x2b5d9e,
          map: hullMap,
          bumpMap: hullBump,
          bumpScale: 0.018,
          roughness: 0.42,
          metalness: 0.56,
        })
      : new THREE.MeshPhysicalMaterial({
          color: 0x2b5d9e,
          map: hullMap,
          bumpMap: hullBump,
          bumpScale: 0.018,
          roughness: 0.32,
          metalness: 0.56,
          clearcoat: 0.85,
          clearcoatRoughness: 0.16,
          envMapIntensity: 1.45,
        });
    const paintAmberM = isPodMob
      ? new THREE.MeshStandardMaterial({
          color: 0xd48b28,
          map: hullMap,
          bumpMap: hullBump,
          bumpScale: 0.016,
          roughness: 0.44,
          metalness: 0.52,
        })
      : new THREE.MeshPhysicalMaterial({
          color: 0xd48b28,
          map: hullMap,
          bumpMap: hullBump,
          bumpScale: 0.016,
          roughness: 0.34,
          metalness: 0.52,
          clearcoat: 0.85,
          clearcoatRoughness: 0.16,
          envMapIntensity: 1.45,
        });
    this.paintPrimaryM = paintBlueM;
    this.paintSecondaryM = paintAmberM;
    const brushedSteelM = new THREE.MeshStandardMaterial({
      color: 0xaab4c0,
      map: hullMap,
      bumpMap: hullBump,
      bumpScale: 0.015,
      roughness: 0.34,
      metalness: 0.84,
    });
    const darkMechM = new THREE.MeshStandardMaterial({
      color: 0x23272e,
      bumpMap: hullBump,
      bumpScale: 0.022,
      roughness: 0.48,
      metalness: 0.82,
    });
    const scorchedNozzleM = new THREE.MeshStandardMaterial({
      color: 0x1a1c22,
      bumpMap: hullBump,
      bumpScale: 0.02,
      roughness: 0.54,
      metalness: 0.86,
    });
    const copperPipeM = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x9b6b43,
        roughness: 0.38,
        metalness: 0.84,
      }),
      'agedBronze',
      { repeatX: 2, repeatY: 2 },
    );
    const decalCreamM = new THREE.MeshStandardMaterial({
      color: 0xe4ddd0,
      map: hullMap,
      roughness: 0.52,
      metalness: 0.22,
    });
    const leatherSeatM = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x2b201a,
        roughness: 0.78,
        metalness: 0.08,
      }),
      'leatherWrap',
      { repeatX: 2, repeatY: 2 },
    );
    const binderHousingM = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x9d6cd8,
        roughness: 0.34,
        metalness: 0.72,
        emissive: 0x6a28b8,
        emissiveIntensity: 0.55,
      }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );
    const binderEmitterM = new THREE.MeshStandardMaterial({
      color: 0xff86fa,
      roughness: 0.18,
      metalness: 0.2,
      emissive: 0xe62eff,
      emissiveIntensity: 2.2,
    });
    const glassM = new THREE.MeshStandardMaterial({
      color: 0x1b2e3d,
      roughness: 0.12,
      metalness: 0.35,
      transparent: true,
      opacity: 0.56,
    });

    this.turbineHeatMat = new THREE.MeshStandardMaterial({
      color: 0xff9e40,
      roughness: 0.25,
      metalness: 0.4,
      emissive: 0xff6a18,
      emissiveIntensity: 1.5,
    });
    this.heatGaugeMat = new THREE.MeshStandardMaterial({
      color: 0x3ce8ff,
      roughness: 0.22,
      metalness: 0.2,
      emissive: 0x18b8ff,
      emissiveIntensity: 1.35,
    });

    this.plasmaOuterMat = new THREE.MeshBasicMaterial({
      color: 0xff7824,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.plasmaCyanMat = new THREE.MeshBasicMaterial({
      color: 0xffbe64,
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.plasmaCoreMat = new THREE.MeshBasicMaterial({
      color: 0xfff8ea,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // ---- Two Massive Realistic Mechanical Front Turbine Nacelles (x = +/-1.75, z = +3.8) ----
    const buildNacelle = (side: 1 | -1): TurbineNacelle => {
      const root = new THREE.Group();
      root.position.set(side * 1.75, 0.06, 3.8);

      // Inner exposed dark gunmetal mechanical compressor drum + cooling ribs
      const coreBlock = new THREE.Mesh(
        new THREE.CylinderGeometry(0.55, 0.49, 2.92, 24).rotateX(Math.PI / 2),
        darkMechM,
      );
      coreBlock.position.z = -0.06;
      root.add(coreBlock);

      for (const rz of [-0.95, -0.52, -0.1, 0.34]) {
        const compRing = new THREE.Mesh(
          new THREE.CylinderGeometry(0.585, 0.585, 0.11, 24).rotateX(Math.PI / 2),
          brushedSteelM,
        );
        compRing.position.z = rz;
        root.add(compRing);
      }

      // Sculpted partial outer painted aerodynamic cowling shells (leaving inner mechanical engine block exposed!)
      const outerShell = new THREE.Mesh(
        new THREE.CylinderGeometry(0.635, 0.57, 2.15, 20, 1, true, side > 0 ? -0.35 : Math.PI - 0.85, Math.PI * 1.2)
          .rotateX(Math.PI / 2),
        paintBlueM,
      );
      outerShell.position.z = 0.22;
      outerShell.material = paintBlueM;

      // Forward tapered metallic nose cowl & heavy machined intake lip
      const noseCowl = new THREE.Mesh(
        new THREE.CylinderGeometry(0.71, 0.635, 0.68, 24).rotateX(Math.PI / 2),
        paintAmberM,
      );
      noseCowl.position.z = 1.08;

      const intakeShroud = new THREE.Mesh(
        new THREE.CylinderGeometry(0.78, 0.71, 0.42, 24, 1, true).rotateX(Math.PI / 2),
        brushedSteelM,
      );
      intakeShroud.position.z = 1.5;

      const intakeLip = new THREE.Mesh(
        new THREE.TorusGeometry(0.76, 0.048, 10, 24),
        brushedSteelM,
      );
      intakeLip.position.z = 1.69;

      const throatDark = new THREE.Mesh(
        new THREE.CircleGeometry(0.69, 20),
        new THREE.MeshBasicMaterial({ color: 0x07090d }),
      );
      throatDark.position.z = 1.28;

      // Exposed dorsal & inboard mechanical supercharger cylinders, manifolds & external fuel conduits
      const manifoldTop = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 1.85), darkMechM);
      manifoldTop.position.set(0, 0.58, -0.18);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.035, 1.55), decalCreamM);
      stripe.position.set(side * 0.12, 0.65, 0.35);
      root.add(outerShell, noseCowl, intakeShroud, intakeLip, throatDark, manifoldTop, stripe);

      for (let p = 0; p < 4; p++) {
        const cylHead = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.26, 10), brushedSteelM);
        cylHead.position.set(-side * 0.26, 0.56, 0.42 - p * 0.36);
        cylHead.rotation.z = side * 0.48;
        root.add(cylHead);
      }
      for (const py of [0.34, -0.32]) {
        const fuelPipe = new THREE.Mesh(
          new THREE.CylinderGeometry(0.036, 0.036, 2.28, 8).rotateX(Math.PI / 2),
          copperPipeM,
        );
        fuelPipe.position.set(-side * 0.54, py, -0.2);
        root.add(fuelPipe);
      }

      // 14-blade machined titanium turbofan rotor + central steel spinner cone
      const fan = new THREE.Group();
      fan.position.z = 1.38;
      fan.userData.keepForGlb = true;
      const spinner = new THREE.Mesh(
        new THREE.ConeGeometry(0.21, 0.52, 16).rotateX(Math.PI / 2),
        brushedSteelM,
      );
      spinner.position.z = 0.16;
      fan.add(spinner);
      for (let b = 0; b < 14; b++) {
        const ang = (b / 14) * Math.PI * 2;
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.49, 0.024), brushedSteelM);
        blade.position.set(Math.cos(ang) * 0.41, Math.sin(ang) * 0.41, 0);
        blade.rotation.z = ang + Math.PI / 2;
        blade.rotation.y = 0.42;
        fan.add(blade);
      }
      root.add(fan);

      // 3 articulated Radon-Ulzer airbrake / radiator vanes with hydraulic actuator struts
      const radFlaps: THREE.Group[] = [];
      const finAngles = [side * 0.48, side * 1.54, side * 2.52];
      for (let fi = 0; fi < finAngles.length; fi++) {
        const a = finAngles[fi];
        const finPivot = new THREE.Group();
        finPivot.position.set(Math.sin(a) * 0.67, Math.cos(a) * 0.67, 0.92);
        finPivot.rotation.z = -a;

        const finPlate = new THREE.Mesh(
          new THREE.BoxGeometry(0.055, 0.56, 1.34),
          fi === 1 ? paintAmberM : paintBlueM,
        );
        finPlate.position.set(0, 0.25, -0.36);

        const finLeading = new THREE.Mesh(
          new THREE.BoxGeometry(0.064, 0.09, 1.28),
          brushedSteelM,
        );
        finLeading.position.set(0, 0.51, -0.35);

        const actuator = new THREE.Mesh(
          new THREE.CylinderGeometry(0.025, 0.03, 0.42, 8),
          brushedSteelM,
        );
        actuator.position.set(0, 0.08, -0.62);
        actuator.rotation.x = 0.45;

        finPivot.add(finPlate, finLeading, actuator);
        root.add(finPivot);
        radFlaps.push(finPivot);
      }

      // Realistic inboard circular violet-steel electromagnetic energy-binder coupling coil (Reference Images 3 & 4)
      const binderMount = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.26, 0.54), darkMechM);
      binderMount.userData.keepForGlb = true;
      binderMount.position.set(-side * 0.56, 0.0, 1.16);
      const coilDrum = new THREE.Mesh(
        new THREE.CylinderGeometry(0.27, 0.31, 0.22, 18).rotateZ(Math.PI / 2),
        binderHousingM,
      );
      coilDrum.userData.keepForGlb = true;
      coilDrum.position.set(-side * 0.70, 0.0, 1.24);
      const coilRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.23, 0.042, 8, 18).rotateY(Math.PI / 2),
        brushedSteelM,
      );
      coilRing.userData.keepForGlb = true;
      coilRing.position.set(-side * 0.80, 0.0, 1.24);
      const emitterDisc = new THREE.Mesh(
        new THREE.CylinderGeometry(0.15, 0.15, 0.06, 14).rotateZ(Math.PI / 2),
        binderEmitterM,
      );
      emitterDisc.userData.keepForGlb = true;
      emitterDisc.position.set(-side * 0.81, 0.0, 1.24);

      const binderTip = new THREE.Object3D();
      binderTip.userData.keepForGlb = true;
      binderTip.position.set(-side * 0.84, 0.0, 1.24);

      // Aft inboard steel tether-cable hitch yoke
      const hitchPylon = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.42), darkMechM);
      hitchPylon.userData.keepForGlb = true;
      hitchPylon.position.set(-side * 0.44, -0.14, -1.24);
      const hitchShackle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.075, 0.18, 10).rotateX(Math.PI / 2),
        brushedSteelM,
      );
      hitchShackle.userData.keepForGlb = true;
      hitchShackle.position.set(-side * 0.54, -0.14, -1.38);
      const cableHitch = new THREE.Object3D();
      cableHitch.userData.keepForGlb = true;
      cableHitch.position.set(-side * 0.54, -0.14, -1.38);

      // 12-petal heat-scorched titanium afterburner nozzle + incandescent combustion core
      const exhaustShroud = new THREE.Mesh(
        new THREE.CylinderGeometry(0.51, 0.43, 0.58, 16).rotateX(Math.PI / 2),
        scorchedNozzleM,
      );
      exhaustShroud.position.z = -1.56;
      for (let p = 0; p < 12; p++) {
        const pa = (p / 12) * Math.PI * 2;
        const petal = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.032, 0.48), darkMechM);
        petal.position.set(Math.cos(pa) * 0.45, Math.sin(pa) * 0.45, -1.62);
        petal.rotation.z = pa + Math.PI / 2;
        root.add(petal);
      }

      const heatRing = new THREE.Mesh(
        new THREE.CylinderGeometry(0.39, 0.43, 0.18, 16).rotateX(Math.PI / 2),
        this.turbineHeatMat,
      );
      heatRing.position.z = -1.78;

      const plume = new THREE.Group();
      plume.userData.keepForGlb = true;
      plume.position.set(0, 0, -1.82);
      const outerG = new THREE.ConeGeometry(0.45, 2.75, 14, 1, true)
        .translate(0, 1.375, 0)
        .rotateX(-Math.PI / 2);
      const midG = new THREE.ConeGeometry(0.30, 2.05, 12, 1, true)
        .translate(0, 1.025, 0)
        .rotateX(-Math.PI / 2);
      const coreG = new THREE.ConeGeometry(0.17, 1.25, 10)
        .translate(0, 0.625, 0)
        .rotateX(-Math.PI / 2);

      const mOuter = new THREE.Mesh(outerG, this.plasmaOuterMat);
      const mCyan = new THREE.Mesh(midG, this.plasmaCyanMat);
      const mCore = new THREE.Mesh(coreG, this.plasmaCoreMat);
      mOuter.userData.noShadow = true;
      mCyan.userData.noShadow = true;
      mCore.userData.noShadow = true;
      plume.add(mOuter, mCyan, mCore);

      const exhaustOrigin = new THREE.Object3D();
      exhaustOrigin.userData.keepForGlb = true;
      exhaustOrigin.position.set(0, 0, -1.9);

      // Variant Attachment A: Sebulba's Split-X quad-blade forward intake cowling scoops
      const splitXGroup = new THREE.Group();
      splitXGroup.visible = false;
      for (const vAng of [0.68, -0.68, 2.46, -2.46]) {
        const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.13, 2.15), paintBlueM);
        scoop.position.set(Math.cos(vAng) * 0.70, Math.sin(vAng) * 0.70, 0.72);
        scoop.rotation.z = vAng + Math.PI * 0.5;
        scoop.rotation.y = Math.cos(vAng) * 0.14;
        const scoopEdge = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.05, 0.34), brushedSteelM);
        scoopEdge.position.set(Math.cos(vAng) * 0.72, Math.sin(vAng) * 0.72, 1.72);
        scoopEdge.rotation.z = vAng + Math.PI * 0.5;
        splitXGroup.add(scoop, scoopEdge);
      }

      // Variant Attachment B: Mawhonic's sculpted inward-swept armored ram-horn intake blades
      const ramHornGroup = new THREE.Group();
      ramHornGroup.visible = false;
      const hornBlade = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.24, 2.35), paintBlueM);
      hornBlade.position.set(side * 0.36, 0.08, 0.85);
      hornBlade.rotation.y = -side * 0.30;
      const hornProtrusion = new THREE.Mesh(
        new THREE.ConeGeometry(0.24, 1.15, 10).rotateX(Math.PI / 2),
        paintAmberM,
      );
      hornProtrusion.position.set(side * 0.10, 0.08, 2.15);
      ramHornGroup.add(hornBlade, hornProtrusion);

      // Variant Attachment C: Ben Quadinaros' BT310 stacked upper turbine pod (true 4-engine X-pod!)
      const upperQuadGroup = new THREE.Group();
      upperQuadGroup.position.set(-side * 0.16, 1.16, -0.14);
      upperQuadGroup.scale.setScalar(0.82);
      upperQuadGroup.visible = false;

      const uCore = new THREE.Mesh(
        new THREE.CylinderGeometry(0.54, 0.48, 2.75, 20).rotateX(Math.PI / 2),
        darkMechM,
      );
      const uShell = new THREE.Mesh(
        new THREE.CylinderGeometry(0.63, 0.56, 2.05, 18).rotateX(Math.PI / 2),
        paintBlueM,
      );
      uShell.position.z = 0.2;
      const uNose = new THREE.Mesh(
        new THREE.CylinderGeometry(0.70, 0.63, 0.62, 20).rotateX(Math.PI / 2),
        paintAmberM,
      );
      uNose.position.z = 1.04;
      const uLip = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.045, 8, 20), brushedSteelM);
      uLip.position.z = 1.42;
      const uStrut = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.72, 0.54), darkMechM);
      uStrut.position.set(side * 0.1, -0.68, 0.1);
      upperQuadGroup.add(uCore, uShell, uNose, uLip, uStrut);

      const upperFan = new THREE.Group();
      upperFan.position.z = 1.28;
      const uSpin = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.46, 14).rotateX(Math.PI / 2), brushedSteelM);
      uSpin.position.z = 0.14;
      upperFan.add(uSpin);
      for (let b = 0; b < 12; b++) {
        const ang = (b / 12) * Math.PI * 2;
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.46, 0.022), brushedSteelM);
        blade.position.set(Math.cos(ang) * 0.38, Math.sin(ang) * 0.38, 0);
        blade.rotation.z = ang + Math.PI / 2;
        blade.rotation.y = 0.4;
        upperFan.add(blade);
      }
      upperQuadGroup.add(upperFan);

      const uNozzle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.49, 0.42, 0.52, 16).rotateX(Math.PI / 2),
        scorchedNozzleM,
      );
      uNozzle.position.z = -1.48;
      upperQuadGroup.add(uNozzle);

      const upperPlume = new THREE.Group();
      upperPlume.position.set(0, 0, -1.72);
      const uOut = new THREE.Mesh(outerG, this.plasmaOuterMat);
      const uMid = new THREE.Mesh(midG, this.plasmaCyanMat);
      const uCor = new THREE.Mesh(coreG, this.plasmaCoreMat);
      uOut.userData.noShadow = true;
      uMid.userData.noShadow = true;
      uCor.userData.noShadow = true;
      upperPlume.add(uOut, uMid, uCor);
      upperQuadGroup.add(upperPlume);

      root.add(
        binderMount,
        coilDrum,
        coilRing,
        emitterDisc,
        binderTip,
        hitchPylon,
        hitchShackle,
        cableHitch,
        exhaustShroud,
        heatRing,
        plume,
        exhaustOrigin,
        splitXGroup,
        ramHornGroup,
        upperQuadGroup,
      );

      this.chassis.add(root);
      return {
        side,
        root,
        fan,
        radFlaps,
        plume,
        binderTip,
        cableHitch,
        exhaustOrigin,
        splitXGroup,
        ramHornGroup,
        upperQuadGroup,
        upperFan,
        upperPlume,
      };
    };

    this.nacelles = [buildNacelle(1), buildNacelle(-1)];

    // ---- Crackling Violet-Magenta Plasma Energy Binders (Reference Images 3, 4 & 5) ----
    const makeArcLine = (arr: Float32Array, color: number, opacity: number) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const mat = new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      return line;
    };
    this.binderArcA = makeArcLine(this.binderArcPosA, 0xe858ff, 0.96);
    this.binderArcB = makeArcLine(this.binderArcPosB, 0x4ef6ff, 0.94);
    this.binderArcC = makeArcLine(this.binderArcPosC, 0xc8a4ff, 0.86);

    this.binderHaloMat = new THREE.MeshBasicMaterial({
      color: 0xd838ff,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.binderCoreMat = new THREE.MeshBasicMaterial({
      color: 0xd8fcff,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beamHalo = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 1, 10), this.binderHaloMat);
    const beamCore = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1, 8), this.binderCoreMat);
    beamHalo.userData.noShadow = true;
    beamCore.userData.noShadow = true;
    this.binderBeam.add(beamHalo, beamCore);
    this.chassis.add(this.binderBeam, this.binderArcA, this.binderArcB, this.binderArcC);

    // ---- Two Flexing Multi-Segment Braided Brushed-Steel Tow Cables ----
    const makeFlexCable = () => {
      const segs = 10;
      const sides = 6;
      const vCount = (segs + 1) * sides;
      const pos = new Float32Array(vCount * 3);
      const indices: number[] = [];
      for (let i = 0; i < segs; i++) {
        for (let s = 0; s < sides; s++) {
          const a = i * sides + s;
          const b = i * sides + ((s + 1) % sides);
          const c = (i + 1) * sides + s;
          const d = (i + 1) * sides + ((s + 1) % sides);
          indices.push(a, c, b, b, c, d);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setIndex(indices);
      const mesh = new THREE.Mesh(geo, brushedSteelM);
      mesh.frustumCulled = false;
      this.chassis.add(mesh);
      const pts = Array.from({ length: segs + 1 }, () => new THREE.Vector3());
      return { mesh, pos, pts, segs, sides };
    };
    this.flexCables = [makeFlexCable(), makeFlexCable()];

    // ---- Realistic Mechanical Multi-Pod Racing Cockpit (centered around z = -2.2, true hollow VR tub!) ----
    this.podGroup.position.set(0, -0.1, -2.2);

    // Split outer fuselage fore & aft of the open cockpit tub (z = -0.64 .. +0.46) so VR & 1st-person look into a deep sculpted footwell!
    const podFwdHull = new THREE.Mesh(
      new THREE.CylinderGeometry(0.44, 0.49, 0.58, 18).rotateX(Math.PI / 2),
      paintBlueM,
    );
    podFwdHull.scale.set(1.06, 0.68, 1.0);
    podFwdHull.position.set(0, -0.04, 0.72);

    const podAftHull = new THREE.Mesh(
      new THREE.CylinderGeometry(0.50, 0.46, 0.68, 18).rotateX(Math.PI / 2),
      paintBlueM,
    );
    podAftHull.scale.set(1.08, 0.68, 1.0);
    podAftHull.position.set(0, -0.02, -0.94);

    // Sculpted painted outer cockpit tub side walls + recessed ribbed metal cockpit floor pan
    const tubFloor = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.08, 1.18), darkMechM);
    tubFloor.position.set(0, -0.20, -0.08);
    for (let r = 0; r < 5; r++) {
      const floorRib = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.018, 0.035), brushedSteelM);
      floorRib.position.set(0, -0.155, -0.44 + r * 0.19);
      this.podGroup.add(floorRib);
    }

    const tubFwdBulkhead = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.36, 0.10), darkMechM);
    tubFwdBulkhead.position.set(0, -0.01, 0.46);
    tubFwdBulkhead.rotation.x = -0.22;

    const tubAftBulkhead = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.42, 0.12), darkMechM);
    tubAftBulkhead.position.set(0, 0.02, -0.62);

    for (const side of [1, -1]) {
      const tubOuterWall = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.42, 1.16), paintBlueM);
      tubOuterWall.position.set(side * 0.43, 0.01, -0.08);
      tubOuterWall.rotation.z = side * -0.10;
      const tubInnerPad = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.32, 1.04), leatherSeatM);
      tubInnerPad.position.set(side * 0.36, 0.01, -0.08);
      // Side mechanical throttle quadrant slot box + brass hydraulic lines
      const quadBox = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.12, 0.38), darkMechM);
      quadBox.position.set(side * 0.23, -0.10, 0.14);
      const quadSlotTrim = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.016, 0.30), brushedSteelM);
      quadSlotTrim.position.set(side * 0.23, -0.038, 0.14);
      const hydroPipe = new THREE.Mesh(
        new THREE.CylinderGeometry(0.014, 0.014, 0.88, 8).rotateX(Math.PI / 2),
        copperPipeM,
      );
      hydroPipe.position.set(side * 0.33, 0.09, -0.02);
      // Footwell rudder / airbrake pedal assembly
      const pedalArm = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.12, 0.028), brushedSteelM);
      pedalArm.position.set(side * 0.16, -0.11, 0.38);
      pedalArm.rotation.x = -0.35;
      const pedalPad = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.024), brushedSteelM);
      pedalPad.position.set(side * 0.16, -0.09, 0.35);
      pedalPad.rotation.x = -0.45;
      this.podGroup.add(tubOuterWall, tubInnerPad, quadBox, quadSlotTrim, hydroPipe, pedalArm, pedalPad);
    }

    const podProw = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.44, 1.15, 16).rotateX(Math.PI / 2),
      paintAmberM,
    );
    podProw.scale.set(1.05, 0.66, 1.0);
    podProw.position.set(0, -0.04, 1.28);

    const prowNoseCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 14, 10),
      brushedSteelM,
    );
    prowNoseCap.scale.set(1.0, 0.68, 1.35);
    prowNoseCap.position.set(0, -0.04, 1.84);

    const prowStripe = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 1.42), decalCreamM);
    prowStripe.position.set(0, 0.16, 0.98);
    prowStripe.rotation.x = 0.07;

    const podBelly = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.10, 2.35), darkMechM);
    podBelly.position.set(0, -0.27, -0.08);

    const windScreen = new THREE.Mesh(
      new THREE.CylinderGeometry(0.37, 0.41, 0.34, 18, 1, true, -Math.PI * 0.42, Math.PI * 0.84),
      glassM,
    );
    windScreen.position.set(0, 0.33, 0.44);
    windScreen.rotation.x = -0.38;

    const windScreenRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.37, 0.016, 8, 20, Math.PI * 0.86),
      brushedSteelM,
    );
    windScreenRim.position.set(0, 0.45, 0.38);
    windScreenRim.rotation.set(Math.PI * 0.5 - 0.38, 0, Math.PI * 0.07);

    const consoleBox = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.22, 0.32), darkMechM);
    consoleBox.position.set(0, 0.20, 0.39);
    consoleBox.rotation.x = 0.36;

    const consoleHood = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.035, 0.24), brushedSteelM);
    consoleHood.position.set(0, 0.33, 0.34);
    consoleHood.rotation.x = 0.12;

    // Live 256x128 CanvasTexture Diegetic VR Podracer Telemetry Display (KM/H, Boost, Heat, Hull)
    if (typeof document !== 'undefined') {
      const cv = document.createElement('canvas');
      cv.width = 256;
      cv.height = 128;
      this.dashCanvas = cv;
      this.dashCtx = cv.getContext('2d');
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.dashTex = tex;
    }
    const holoScreenMat = this.dashTex
      ? new THREE.MeshBasicMaterial({ map: this.dashTex })
      : this.heatGaugeMat;
    const holoGauge = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.135), holoScreenMat);
    holoGauge.userData.keepForGlb = true;
    holoGauge.position.set(0, 0.255, 0.232);
    holoGauge.rotation.set(0.46, Math.PI, 0);

    const gaugeBezel = new THREE.Mesh(new THREE.BoxGeometry(0.37, 0.155, 0.03), brushedSteelM);
    gaugeBezel.userData.keepForGlb = true;
    gaugeBezel.position.set(0, 0.248, 0.248);
    gaugeBezel.rotation.x = 0.46;

    // Flanking backlit analog turbine RPM dials + warning lamps on console face
    const dialFaceMat = new THREE.MeshBasicMaterial({ color: 0x0b1622 });
    const needleMat = new THREE.MeshBasicMaterial({ color: 0xff9d3b });
    for (const side of [1, -1]) {
      const dialGroup = new THREE.Group();
      dialGroup.userData.keepForGlb = true;
      dialGroup.position.set(side * 0.245, 0.252, 0.236);
      dialGroup.rotation.set(0.46, Math.PI, 0);
      const bezel = new THREE.Mesh(new THREE.RingGeometry(0.044, 0.054, 18), brushedSteelM);
      const face = new THREE.Mesh(new THREE.CircleGeometry(0.045, 18), dialFaceMat);
      face.position.z = -0.002;
      const arc = new THREE.Mesh(
        new THREE.RingGeometry(0.033, 0.040, 16, 1, Math.PI * 0.2, Math.PI * 1.4),
        this.heatGaugeMat,
      );
      arc.position.z = 0.001;
      const needle = new THREE.Mesh(
        new THREE.BoxGeometry(0.006, 0.034, 0.004).translate(0, 0.014, 0),
        needleMat,
      );
      needle.position.z = 0.003;
      dialGroup.add(bezel, face, arc, needle);
      this.podGroup.add(dialGroup);
      if (side > 0) this.dialNeedleL = needle;
      else this.dialNeedleR = needle;
    }

    const seatCushion = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.09, 0.44), leatherSeatM);
    seatCushion.userData.keepForGlb = true;
    seatCushion.position.set(0, -0.10, -0.28);

    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.62, 0.12), leatherSeatM);
    seatBack.userData.keepForGlb = true;
    seatBack.position.set(0, 0.22, -0.52);
    seatBack.rotation.x = -0.18;

    const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.12), leatherSeatM);
    headrest.position.set(0, 0.58, -0.58);
    headrest.rotation.x = -0.18;

    // Tubular steel roll-hoop behind pilot headrest + rear repulsor exhaust cone
    const rollHoop = new THREE.Mesh(
      new THREE.TorusGeometry(0.30, 0.032, 8, 16, Math.PI),
      brushedSteelM,
    );
    rollHoop.position.set(0, 0.44, -0.64);

    const tailCone = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.42, 0.96, 16).rotateX(-Math.PI / 2),
      paintBlueM,
    );
    tailCone.scale.set(1.04, 0.72, 1.0);
    tailCone.position.set(0, 0.02, -1.52);

    const tailVent = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.19, 0.22, 14).rotateX(Math.PI / 2),
      scorchedNozzleM,
    );
    tailVent.position.set(0, 0.02, -2.0);

    this.podGroup.add(
      podFwdHull,
      podAftHull,
      tubFloor,
      tubFwdBulkhead,
      tubAftBulkhead,
      podProw,
      prowNoseCap,
      prowStripe,
      podBelly,
      windScreen,
      windScreenRim,
      consoleBox,
      consoleHood,
      holoGauge,
      gaugeBezel,
      seatCushion,
      seatBack,
      headrest,
      rollHoop,
      tailCone,
      tailVent,
    );

    for (const side of [1, -1]) {
      // Flanking cylindrical auxiliary repulsor/fuel pods (Reference Image 5 architecture!)
      const sidePod = new THREE.Mesh(
        new THREE.CylinderGeometry(0.23, 0.21, 1.52, 16).rotateX(Math.PI / 2),
        paintAmberM,
      );
      sidePod.position.set(side * 0.68, -0.06, -0.32);

      const sidePodRim = new THREE.Mesh(
        new THREE.TorusGeometry(0.22, 0.028, 8, 16),
        brushedSteelM,
      );
      sidePodRim.position.set(side * 0.68, -0.06, 0.44);

      const sidePodIntake = new THREE.Mesh(
        new THREE.CircleGeometry(0.20, 14),
        darkMechM,
      );
      sidePodIntake.position.set(side * 0.68, -0.06, 0.445);

      const sidePodNozzle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.14, 0.22, 14).rotateX(Math.PI / 2),
        scorchedNozzleM,
      );
      sidePodNozzle.position.set(side * 0.68, -0.06, -1.14);

      const crossStrut = new THREE.Mesh(
        new THREE.CylinderGeometry(0.036, 0.036, 0.42, 8).rotateZ(Math.PI / 2),
        darkMechM,
      );
      crossStrut.position.set(side * 0.50, -0.04, -0.25);

      // Cockpit brushed-metal side coaming rails & tubular steel Y-yoke cable booms
      const sill = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 1.2), brushedSteelM);
      sill.position.set(side * 0.43, 0.21, -0.12);

      const boom = new THREE.Mesh(
        new THREE.CylinderGeometry(0.042, 0.052, 0.96, 10).rotateX(Math.PI / 2),
        darkMechM,
      );
      boom.position.set(side * 0.46, 0.02, 0.84);
      boom.rotation.y = side * 0.22;

      const tensionCoil = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.075, 0.22, 12).rotateX(Math.PI / 2),
        brushedSteelM,
      );
      tensionCoil.position.set(side * 0.58, 0.02, 1.24);

      const dorsalStab = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.44, 0.72), paintBlueM);
      dorsalStab.position.set(side * 0.34, 0.34, -1.48);
      dorsalStab.rotation.set(-0.26, 0, side * -0.32);

      this.sidePodsGroup.add(
        sidePod,
        sidePodRim,
        sidePodIntake,
        sidePodNozzle,
        crossStrut,
      );

      this.podGroup.add(
        sill,
        boom,
        tensionCoil,
        dorsalStab,
      );
    }
    this.podGroup.add(this.sidePodsGroup);

    this.podHitchL.position.set(0.58, 0.02, 1.26);
    this.podHitchR.position.set(-0.58, 0.02, 1.26);
    this.podHitchL.userData.keepForGlb = true;
    this.podHitchR.userData.keepForGlb = true;
    this.leverPivotL.userData.keepForGlb = true;
    this.leverPivotR.userData.keepForGlb = true;
    this.fpPilotGroup.userData.keepForGlb = true;
    this.seatAnchor.userData.keepForGlb = true;
    this.cockpitEyeAnchor.userData.keepForGlb = true;
    this.pedalL.userData.keepForGlb = true;
    this.pedalR.userData.keepForGlb = true;
    this.elbowPoleL.userData.keepForGlb = true;
    this.elbowPoleR.userData.keepForGlb = true;
    this.podGroup.add(this.podHitchL, this.podHitchR);

    // ---- Dual Cockpit Throttle Levers (leverL at +X, leverR at -X) + VR Gloved Hands ----
    const fpSuitM = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x9b7a52, roughness: 0.78, metalness: 0.06 }), 'jediCloth', { repeatX: 2, repeatY: 2 });
    const fpLeatherM = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x3a2618, roughness: 0.68, metalness: 0.10 }), 'leatherWrap', { repeatX: 2, repeatY: 2 });
    const buildThrottleLever = (side: 1 | -1, pivot: THREE.Group, gripAnchor: THREE.Object3D, fpHand: THREE.Group) => {
      pivot.position.set(side * 0.23, -0.02, 0.14);
      const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.34, 0.032), brushedSteelM);
      stalk.position.set(0, 0.17, 0);
      const tGrip = new THREE.Mesh(
        new THREE.CylinderGeometry(0.024, 0.024, 0.13, 10).rotateZ(Math.PI / 2),
        darkMechM,
      );
      tGrip.position.set(0, 0.34, 0);
      const thumbBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.012, 8), this.turbineHeatMat);
      thumbBtn.position.set(-side * 0.045, 0.358, -0.008);
      gripAnchor.position.set(0, 0.34, 0);

      // Headless VR pilot gloved hand & forearm gripping the moving throttle lever!
      fpHand.visible = false;
      const glove = new THREE.Mesh(new THREE.SphereGeometry(0.044, 10, 8), fpLeatherM);
      glove.scale.set(1.12, 0.84, 1.15);
      glove.position.set(0, 0.345, -0.01);
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.046, 0.075, 10).rotateX(Math.PI * 0.38), fpLeatherM);
      cuff.position.set(side * 0.01, 0.31, -0.065);
      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.040, 0.048, 0.26, 10).rotateX(Math.PI * 0.40), fpSuitM);
      forearm.position.set(side * 0.025, 0.23, -0.19);
      forearm.rotation.z = side * 0.08;
      fpHand.add(glove, cuff, forearm);

      pivot.add(stalk, tGrip, thumbBtn, gripAnchor, fpHand);
      this.podGroup.add(pivot);
    };
    buildThrottleLever(1, this.leverPivotL, this.leverL, this.fpHandL);
    buildThrottleLever(-1, this.leverPivotR, this.leverR, this.fpHandR);

    // Headless First-Person / VR Pilot Lower Torso, Thighs, Shins & Racing Boots inside cockpit tub
    this.fpPilotGroup.visible = false;
    const fpPelvis = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.22), fpSuitM);
    fpPelvis.position.set(0, -0.03, -0.26);
    const fpChest = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 0.16), fpLeatherM);
    fpChest.position.set(0, 0.14, -0.35);
    fpChest.rotation.x = 0.14;
    this.fpHelmetGroup.visible = false;
    const helmShell = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 10), fpLeatherM);
    helmShell.position.set(0, 0.44, -0.34);
    const helmGoggles = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.055, 0.06), darkMechM);
    helmGoggles.position.set(0, 0.44, -0.24);
    this.fpHelmetGroup.add(helmShell, helmGoggles);
    this.fpPilotGroup.add(fpPelvis, fpChest, this.fpHelmetGroup);
    for (const side of [1, -1]) {
      const thigh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.064, 0.074, 0.34, 10).rotateX(Math.PI * 0.47),
        fpSuitM,
      );
      thigh.position.set(side * 0.115, -0.03, -0.06);
      thigh.rotation.y = side * -0.08;
      const knee = new THREE.Mesh(new THREE.SphereGeometry(0.056, 10, 8), fpLeatherM);
      knee.position.set(side * 0.135, -0.02, 0.11);
      const shin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.050, 0.058, 0.26, 10).rotateX(Math.PI * 0.34),
        fpSuitM,
      );
      shin.position.set(side * 0.15, -0.065, 0.23);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.072, 0.15), fpLeatherM);
      boot.position.set(side * 0.16, -0.095, 0.33);
      boot.rotation.x = -0.38;
      this.fpPilotGroup.add(thigh, knee, shin, boot);
    }
    this.podGroup.add(this.fpPilotGroup);

    // Cockpit seat, eye, pedal & elbow pole anchors (in podGroup local space)
    this.seatAnchor.position.set(0, 0.07, -0.30);
    this.cockpitEyeAnchor.position.set(0, 0.56, -0.34);
    this.pedalL.position.set(0.16, -0.11, 0.35);
    this.pedalR.position.set(-0.16, -0.11, 0.35);
    this.elbowPoleL.position.set(0.52, 0.16, -0.12);
    this.elbowPoleR.position.set(-0.52, 0.16, -0.12);
    this.podGroup.add(
      this.seatAnchor,
      this.cockpitEyeAnchor,
      this.pedalL,
      this.pedalR,
      this.elbowPoleL,
      this.elbowPoleR,
    );

    this.chassis.add(this.podGroup);
    enableToonShadows(this.group);
    game.scene.add(this.group);
    this.setVariant('anakin');
    this.reset(x, z, yaw);
  }

  /** Switch this Podracer's 3D silhouette, PBR livery, and physics handling/speed/stability/boost profile. */
  setVariant(id: PodracerId): void {
    const sp = getPodracerSpec(id);
    this.variantId = sp.id;
    this.spec = sp;
    this.name = sp.displayName;
    this.nacelleSpan = sp.nacelleSpan;

    this.cfg.normalTopSpeed = sp.normalTopSpeed;
    this.cfg.boostTopSpeed = sp.boostTopSpeed;
    this.cfg.normalAccel = sp.normalAccel;
    this.cfg.boostAccel = sp.boostAccel;
    this.cfg.brakeDecel = sp.brakeDecel;
    this.cfg.baseTurnRate = sp.baseTurnRate;
    this.cfg.turnTaperSpeed = sp.turnTaperSpeed;
    this.cfg.steerResponse = sp.steerResponse;
    this.cfg.carveTurnMult = sp.carveTurnMult;
    this.cfg.latGrip = sp.latGrip;
    this.cfg.carveLatGrip = sp.carveLatGrip;
    this.cfg.boostDrain = sp.boostDrain;
    this.cfg.boostRegen = sp.boostRegen;
    this.cfg.heatRise = sp.heatRise;
    this.cfg.heatCool = sp.heatCool;

    this.paintPrimaryM.color.setHex(sp.primaryHex);
    this.paintSecondaryM.color.setHex(sp.secondaryHex);
    this.binderHaloMat.color.setHex(sp.binderHex);
    (this.binderArcA.material as THREE.LineBasicMaterial).color.setHex(sp.binderHex);
    (this.binderArcB.material as THREE.LineBasicMaterial).color.setHex(0x4ef6ff);

    this.sidePodsGroup.visible = sp.sidePods;
    for (const nac of this.nacelles) {
      nac.root.scale.set(sp.nacelleScale[0], sp.nacelleScale[1], sp.nacelleScale[2]);
      nac.splitXGroup.visible = sp.splitX;
      nac.ramHornGroup.visible = sp.ramHorns;
      nac.upperQuadGroup.visible = sp.quadEngines;
    }
    this.applyGlbSkinIfReady(this.game.isMobileGraphics);
    this.syncVisual(0);
  }

  /**
   * Swap in baked AAA Blender GLB hulls & fans when `preloadPodracerAssets` has completed,
   * preserving live VR dashboard gauges, throttle levers, energy binder, tow cables, and exhaust plumes.
   */
  applyGlbSkinIfReady(isMobile = false): boolean {
    if (this.appliedGlbVariant === this.variantId && this.glbSkinMounts.length > 0) {
      return true;
    }
    for (const m of this.glbSkinMounts) {
      m.parent?.remove(m);
    }
    this.glbSkinMounts = [];
    for (const h of this.procHullHidden) {
      h.visible = true;
    }
    this.procHullHidden = [];
    this.appliedGlbVariant = null;

    const parts = clonePodracerParts(this.variantId, isMobile);
    if (!parts) return false;

    this.appliedGlbVariant = this.variantId;
    const hideNonKeep = (container: THREE.Object3D) => {
      for (const ch of container.children) {
        if (!ch.userData?.keepForGlb) {
          ch.visible = false;
          this.procHullHidden.push(ch);
        }
      }
    };

    hideNonKeep(this.podGroup);
    this.podGroup.add(parts.cockpit);
    this.glbSkinMounts.push(parts.cockpit);

    const engScale =
      this.variantId === 'sebulba' ? 1.08 : this.variantId === 'gasgano' ? 0.94 : 1.0;

    // nacelles[0] is Right (+X side=1), nacelles[1] is Left (-X side=-1)
    const pairs: [TurbineNacelle, THREE.Object3D, THREE.Object3D | null][] = [
      [this.nacelles[0], parts.engineR, parts.fanR],
      [this.nacelles[1], parts.engineL, parts.fanL],
    ];
    for (const [nac, engObj, fanObj] of pairs) {
      hideNonKeep(nac.root);
      nac.root.add(engObj);
      this.glbSkinMounts.push(engObj);
      nac.fan.position.z = 1.38 * engScale;
      for (const fc of nac.fan.children) {
        fc.visible = false;
        this.procHullHidden.push(fc);
      }
      if (fanObj) {
        nac.fan.add(fanObj);
        this.glbSkinMounts.push(fanObj);
      }
    }

    // Quadinaros quad turbines, Sebulba split-X, and Mawhonic ram horns are sculpted directly inside the Blender GLBs
    this.sidePodsGroup.visible = false;
    for (const nac of this.nacelles) {
      nac.splitXGroup.visible = false;
      nac.ramHornGroup.visible = false;
      nac.upperQuadGroup.visible = false;
    }
    return true;
  }

  override reset(x: number, z: number, yaw: number): void {
    this.mouseSteer = 0;
    this.mouseTilt = 0;
    this.manualTilt = 0;
    this.respawnT = 0;
    this.fxBoostAcc = 0;
    this.fxWarnAcc = 0;
    this.fxFireAcc = 0;
    this.fxRepairAcc = 0;
    this.fxBinderSparkAcc = 0;
    this.podLagX = 0;
    this.podLagVx = 0;
    this.podLagY = 0;
    this.podLagVy = 0;
    this.podLagZ = 0;
    this.podLagVz = 0;
    this.podLagRoll = 0;
    this.podLagRollV = 0;
    this.podLagYaw = 0;
    this.podLagYawV = 0;
    this.engSpringY = [0, 0];
    this.engSpringVy = [0, 0];
    this.engSpringX = [0, 0];
    this.engSpringVx = [0, 0];
    this.prevVyForBounce = 0;
    this.wasAirbornePrev = false;
    this.overheatBeepCD = 0;
    super.reset(x, z, yaw);
  }

  override resetOnSphere(body: SphericalBody, dir: THREE.Vector3, yaw: number): void {
    this.mouseSteer = 0;
    this.mouseTilt = 0;
    this.manualTilt = 0;
    this.respawnT = 0;
    this.podLagX = 0; this.podLagVx = 0;
    this.podLagY = 0; this.podLagVy = 0;
    this.podLagZ = 0; this.podLagVz = 0;
    this.podLagRoll = 0; this.podLagRollV = 0;
    this.podLagYaw = 0; this.podLagYawV = 0;
    this.engSpringY = [0, 0]; this.engSpringVy = [0, 0];
    this.engSpringX = [0, 0]; this.engSpringVx = [0, 0];
    this.prevVyForBounce = 0;
    this.wasAirbornePrev = false;
    this.overheatBeepCD = 0;
    super.resetOnSphere(body, dir, yaw);
  }

  protected override resetToTrack(): void {
    const wasDestroyed = this.destroyed;
    super.resetToTrack();
    if (wasDestroyed) {
      this.game.fx.burst(
        _vA.set(this.pos.x, this.pos.y + 0.6, this.pos.z),
        0x50f0ff,
        30,
        6.2,
        { life: 0.42, gravity: 0, drag: 2.5 },
      );
      if (this.occupied) {
        this.inp.rumble(110, 0.28, 0.38);
      }
    }
  }

  override pre(): void {
    super.pre();
    if (!this.occupied || this.destroyed) return;
    const inp = this.inp;
    if (inp.locked && inp.mouseDX !== 0) {
      if (inp.mouseDown(2)) {
        // Holding RMB + moving mouse X tilts the entire Podracer sideways (+mouseDX = right = +tilt)
        this.mouseTilt = clamp(this.mouseTilt + inp.mouseDX * 0.0085, -1, 1);
      } else {
        // Subtle mouse X blends smoothly into steering (+mouseDX = right = +steer)
        this.mouseSteer = clamp(this.mouseSteer + inp.mouseDX * 0.0052, -1, 1);
      }
    }
  }

  override fixed(h: number): void {
    const inp = this.inp;
    this.rumbleCD = Math.max(0, this.rumbleCD - h);

    if (this.destroyed) {
      this.vel.set(0, 0, 0);
      this.vy = 0;
      this.yawRate = 0;
      this.throttle = 0;
      this.brake = 0;
      this.boosting = false;
      this.repairing = false;
      this.onFire = false;
      this.chassis.visible = false;
      this.respawnT -= h;
      if (this.respawnT <= 0) {
        this.resetToTrack();
      }
      return;
    }

    // Smoothly decay mouse steering impulse; level mouse-tilt once RMB is released
    const steerDecay = this.occupied && inp.locked && !inp.mouseDown(2) ? 5.4 : 13;
    this.mouseSteer *= Math.exp(-steerDecay * h);
    if (Math.abs(this.mouseSteer) < 1e-4) this.mouseSteer = 0;

    if (!this.occupied || !inp.locked || !inp.mouseDown(2)) {
      this.mouseTilt = damp(this.mouseTilt, 0, 8.5, h);
      if (Math.abs(this.mouseTilt) < 1e-4) this.mouseTilt = 0;
    }

    // Left-stick / A-D / Mouse X steering (+1 = right, -1 = left)
    const kbSteer =
      (inp.down('KeyD') || inp.down('ArrowRight') ? 1 : 0) -
      (inp.down('KeyA') || inp.down('ArrowLeft') ? 1 : 0);
    const padSteer =
      (inp.pad.connected || inp.virtualStick.active) && Math.abs(inp.pad.lx) > 0.003 ? inp.pad.lx : 0;
    const baseSteer = Math.abs(padSteer) > 0.003 ? padSteer : kbSteer;
    const steerIn = this.occupied ? clamp(baseSteer + this.mouseSteer, -1, 1) : 0;

    // Dramatic Episode I: Racer sideways tilt: Q/E, LB/RB, RS-X, or RMB + Mouse X (+1 = right -> +roll leans top -X)
    const kbTilt = (inp.down('KeyE') ? 1 : 0) - (inp.down('KeyQ') ? 1 : 0);
    const padShoulderTilt = (inp.padDown(PAD.RB) ? 1 : 0) - (inp.padDown(PAD.LB) ? 1 : 0);
    const padStickTilt =
      (inp.pad.connected || inp.virtualStick.rightActive) && Math.abs(inp.pad.rx) > 0.003 ? inp.pad.rx : 0;
    const tiltTarget = this.occupied
      ? clamp(kbTilt + padShoulderTilt + padStickTilt + this.mouseTilt, -1, 1)
      : 0;
    this.manualTilt = damp(this.manualTilt, tiltTarget, 12, h);

    // Throttle / Brake / Airbrake Carve / Repair / Push-your-luck Boost
    const kbTh = inp.down('KeyW') || inp.down('ArrowUp') ? 1 : 0;
    const kbBr = inp.down('KeyS') || inp.down('ArrowDown') ? 1 : 0;
    let thIn = this.occupied ? Math.max(kbTh, inp.pad.connected ? inp.pad.rt : 0) : 0;
    const brIn = this.occupied ? Math.max(kbBr, inp.pad.connected ? inp.pad.lt : 0) : 0.65;

    // Keep Space (or R3 on pad) as airbrake carve/drift; PAD.A/L3 is Boost, PAD.B/KeyC is Repair, LB/RB is Tilt
    const carveIn = this.occupied && (inp.down('Space') || inp.padDown(PAD.R3));
    const repairHeld = this.occupied && (inp.down('KeyC') || inp.padDown(PAD.B));
    const boostHeld =
      this.occupied &&
      !repairHeld &&
      (inp.down('ShiftLeft') ||
        inp.down('ShiftRight') ||
        inp.padDown(PAD.A));

    if (repairHeld) {
      // Dedicated Repair droids: cancels boost, caps throttle/speed to ~45%, rapidly cools & welds integrity
      this.repairing = true;
      this.boosting = false;
      this.onFire = false;
      thIn = Math.min(thIn, 0.45);
      this.heat = Math.max(0, this.heat - 0.9 * h);
      this.integrity = Math.min(100, this.integrity + 44 * h);
      this.boost = Math.min(100, this.boost + this.cfg.boostRegen * h);
    } else {
      this.repairing = false;
      const vLongNow = this.vel.x * Math.sin(this.yaw) + this.vel.z * Math.cos(this.yaw);
      const wasBoosting = this.boosting;
      // Episode I: Racer push-your-luck boost: do NOT auto-cancel before heat = 1.0!
      this.boosting = boostHeld && vLongNow > -3;

      if (this.boosting) {
        thIn = Math.max(thIn, 1);
        this.boost = Math.max(0, this.boost - this.cfg.boostDrain * h);
        this.heat = Math.min(1, this.heat + this.cfg.heatRise * h);
        if (!wasBoosting) this.onBoostStart();
      } else {
        const regenMult = carveIn && this.speed > 10 ? 1.35 : 1;
        this.boost = Math.min(100, this.boost + this.cfg.boostRegen * regenMult * h);
        this.heat = Math.max(0, this.heat - this.cfg.heatCool * h);
      }

      // Overheat -> Engine Fire hysteresis (ignites > 0.82, clears once cooled < 0.72)
      const wasOnFire = this.onFire;
      if (this.heat > 0.82) {
        this.onFire = true;
      } else if (this.heat < 0.72) {
        this.onFire = false;
      }

      if (this.onFire) {
        if (!wasOnFire) this.onCatchFire();
        this.integrity = Math.max(0, this.integrity - 34 * h);
      }
    }

    // Catastrophic turbine explosion if boosted to heat >= 1.0 or integrity drained to 0!
    if (this.heat >= 1.0 || this.integrity <= 0) {
      this.destroyPodracer();
      return;
    }

    this.carving = carveIn;
    this.throttle = damp(this.throttle, thIn, 14, h);
    this.brake = damp(this.brake, brIn, 16, h);

    // Update pitch & dramatic sideways roll (+/-1.35 rad) before substeps so collision footprint & bite stay synced
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    let terrainPitch = 0;
    if (!this.airborne) {
      if (this.game.isInSphericalMode() && this.sphInit) {
        const dom = resolveDominantSphericalBody(this.pos, this.game.activeSphericalBodies, _hvDomRes);
        if (dom) {
          const dF = _vA.copy(dom.up).addScaledVector(this.sphFwd, 2.5 / dom.body.radius).normalize();
          const dB = _vB.copy(dom.up).addScaledVector(this.sphFwd, -2.5 / dom.body.radius).normalize();
          const rF = Math.max(dom.body.walkableRadiusAt(dF), dom.body.oceanRadius);
          const rB = Math.max(dom.body.walkableRadiusAt(dB), dom.body.oceanRadius);
          terrainPitch = -Math.atan2(rF - rB, 5.0) * 0.7;
        }
      } else {
        const hF = this.surfaceHeightAt(this.pos.x + fx * 2.5, this.pos.z + fz * 2.5, this.pos.y + 3);
        const hB = this.surfaceHeightAt(this.pos.x - fx * 2.5, this.pos.z - fz * 2.5, this.pos.y + 3);
        terrainPitch = -Math.atan2(hF - hB, 5.0) * 0.7;
      }
    }
    const accelPitch = clamp(-this.ax * this.cfg.pitchAccelScale, -0.1, 0.12);
    const boostPitch = this.boosting ? -0.035 : 0;
    const targetPitch = clamp(terrainPitch + accelPitch + boostPitch, -0.4, 0.4);

    const speedBank = clamp(this.speed / 26, 0.15, 1);
    const autoBank = clamp(
      (this.steer * 0.38 * speedBank - this.yawRate * 0.14 * speedBank) * (this.carving ? 1.2 : 1),
      -this.cfg.maxBank,
      this.cfg.maxBank,
    );
    const manualRoll = this.manualTilt * PODRACER_MAX_TILT;
    const targetRoll = clamp(
      manualRoll + autoBank * (1 - Math.abs(this.manualTilt) * 0.78),
      -PODRACER_MAX_TILT,
      PODRACER_MAX_TILT,
    );

    this.pitch = damp(this.pitch, targetPitch, 9.5, h);
    this.roll = damp(this.roll, targetRoll, 11.5, h);
    this.tilt = clamp(this.roll / PODRACER_MAX_TILT, -1, 1);

    const sub = h > 1 / 85 ? 2 : 1;
    const dt = h / sub;
    for (let i = 0; i < sub; i++) {
      this.step(dt, steerIn, carveIn);
    }

    // ---- Wobbly Spring-Damper Physics: Trailing Cockpit Pod <-> Twin Independent Turbine Engines ----
    const touchdownShock = this.wasAirbornePrev && !this.airborne ? clamp(-this.prevVyForBounce * 0.085, 0, 1.35) : 0;
    const bumpAccelY = clamp((this.vy - this.prevVyForBounce) / Math.max(0.004, h), -36, 36);
    this.prevVyForBounce = this.vy;
    this.wasAirbornePrev = this.airborne;

    const spdK = clamp(this.speed / 35, 0.15, 1.45);
    // Target lateral swing-out lag as trailing cockpit whips behind the steering engines
    const wantPodX = clamp((-this.steer * 0.44 + this.yawRate * 0.18) * spdK * (this.carving ? 1.35 : 1.0), -0.62, 0.62);
    const wantPodY = clamp(-bumpAccelY * 0.011 - (this.airborne ? 0.16 : 0), -0.34, 0.34);
    const wantPodZ = clamp(-(this.boosting ? 0.32 : this.throttle * 0.14) + this.brake * 0.24, -0.38, 0.28);
    const wantPodRoll = clamp(this.steer * 0.22 * spdK - this.manualTilt * 0.18, -0.45, 0.45);
    const wantPodYaw = clamp(this.steer * 0.14 * spdK - this.yawRate * 0.07, -0.26, 0.26);

    if (touchdownShock > 0.05) {
      this.podLagVy -= touchdownShock * 3.4;
      this.engSpringVy[0] -= touchdownShock * 4.1;
      this.engSpringVy[1] -= touchdownShock * 3.3;
      this.podLagVx += (Math.random() - 0.5) * touchdownShock * 1.4;
    }

    // Integrate underdamped 2nd-order spring-damper for juicy Star Wars podracer wobble!
    const stepSpring = (x: number, v: number, target: number, k: number, c: number): [number, number] => {
      const a = (target - x) * k - v * c;
      const nv = v + a * h;
      const nx = x + nv * h;
      return [nx, nv];
    };
    [this.podLagX, this.podLagVx] = stepSpring(this.podLagX, this.podLagVx, wantPodX, 46, 7.2);
    [this.podLagY, this.podLagVy] = stepSpring(this.podLagY, this.podLagVy, wantPodY, 54, 7.8);
    [this.podLagZ, this.podLagVz] = stepSpring(this.podLagZ, this.podLagVz, wantPodZ, 42, 7.4);
    [this.podLagRoll, this.podLagRollV] = stepSpring(this.podLagRoll, this.podLagRollV, wantPodRoll, 38, 6.4);
    [this.podLagYaw, this.podLagYawV] = stepSpring(this.podLagYaw, this.podLagYawV, wantPodYaw, 44, 7.0);
    this.podLagX = clamp(this.podLagX, -0.75, 0.75);
    this.podLagY = clamp(this.podLagY, -0.44, 0.44);
    this.podLagZ = clamp(this.podLagZ, -0.45, 0.36);

    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const tEngY = clamp(-bumpAccelY * 0.0085 + side * this.steer * 0.14 * spdK + (this.boosting ? 0.04 : 0), -0.34, 0.34);
      const tEngX = clamp(-this.steer * 0.18 * spdK + side * (this.boosting ? 0.07 : 0), -0.32, 0.32);
      [this.engSpringY[i], this.engSpringVy[i]] = stepSpring(this.engSpringY[i], this.engSpringVy[i], tEngY, 62 + i * 7, 8.2);
      [this.engSpringX[i], this.engSpringVx[i]] = stepSpring(this.engSpringX[i], this.engSpringVx[i], tEngX, 55, 7.8);
      this.engSpringY[i] = clamp(this.engSpringY[i], -0.42, 0.42);
      this.engSpringX[i] = clamp(this.engSpringX[i], -0.38, 0.38);
    }

    // ---- Escalating Acoustic Overheat Warning Beep / Klaxon BEFORE 100% meltdown ----
    this.overheatBeepCD = Math.max(0, this.overheatBeepCD - h);
    if (this.occupied && !this.repairing && (this.heat >= 0.68 || this.onFire)) {
      const urgency = clamp((this.heat - 0.68) / 0.30, 0, 1);
      if (this.overheatBeepCD <= 0) {
        this.game.audio.podOverheatWarning(urgency);
        this.overheatBeepCD = lerp(0.50, 0.15, urgency);
      }
    }

    // Urgent haptic rumble during engine fire or gentle pulsing arc-weld rumble while repairing
    if (this.occupied) {
      if (this.onFire) {
        this.game.cam.shake(0.08);
        if (this.rumbleCD <= 0) {
          inp.rumble(75, 0.52, 0.68);
          this.rumbleCD = 0.065;
        }
      } else if (this.repairing && this.rumbleCD <= 0) {
        const pulse = 0.5 + 0.5 * Math.sin(this.game.time * 22);
        inp.rumble(65, 0.09 + pulse * 0.17, 0.04 + pulse * 0.1);
        this.rumbleCD = 0.07;
      }
    }
  }

  protected override getTurnMultiplier(carve: boolean): number {
    const absTilt = Math.abs(this.tilt);
    const align = this.tilt * this.steer >= 0 ? 1.0 : 0.45;
    const tiltBite = 1 + absTilt * 0.22 * align;
    const baseMult = carve ? this.cfg.carveTurnMult + absTilt * 0.18 : 1;
    return baseMult * tiltBite;
  }

  protected override getLatGrip(carve: boolean): number {
    const base = carve ? this.cfg.carveLatGrip : this.cfg.latGrip;
    return base * (1 + Math.abs(this.tilt) * (carve ? 0.08 : 0.18));
  }

  protected override collideWalls(inp: InputLike): void {
    // Sideways roll stacks the twin engines vertically, narrowing the horizontal collision footprint!
    const absTilt = Math.abs(this.tilt);
    const cosRoll = Math.abs(Math.cos(this.roll));
    const nacX = this.nacelleSpan * cosRoll;
    const podRad = lerp(0.95, 0.74, absTilt);
    const midRad = lerp(1.1, 0.72, absTilt);
    const nacRad = lerp(0.92, 0.72, absTilt);

    this.resolveWallProbe(0, -2.2, podRad, inp);
    this.resolveWallProbe(0, 0.8, midRad, inp);
    this.resolveWallProbe(nacX, 3.8, nacRad, inp);
    this.resolveWallProbe(-nacX, 3.8, nacRad, inp);
  }

  protected override resolveWallProbe(
    xOffset: number,
    zOffset: number,
    radius: number,
    inp: InputLike,
  ): void {
    const vx0 = this.vel.x;
    const vz0 = this.vel.z;
    super.resolveWallProbe(xOffset, zOffset, radius, inp);
    if (this.vel.x !== vx0 || this.vel.z !== vz0) {
      const kb = this.spec.knockbackMult;
      this.vel.x = vx0 + (this.vel.x - vx0) * kb;
      this.vel.z = vz0 + (this.vel.z - vz0) * kb;
    }
  }

  private onCatchFire(): void {
    this.group.updateMatrixWorld(true);
    for (const nac of this.nacelles) {
      nac.root.getWorldPosition(_vA);
      _vA.y += 0.35;
      this.game.fx.flash(_vA, 0xff5418, 1.4, 0.2);
      this.game.fx.burst(_vA, 0xff7020, 20, 8.5, { life: 0.42, gravity: 4.5, drag: 2.1, up: 2.4 });
    }
    this.game.audio.backfire();
    if (this.occupied) {
      const btn = this.inp.usingGamepad ? 'B' : 'C';
      this.game.hud.toast(`ENGINES ON FIRE! Release boost or hold ${btn} to repair!`, '#ff7428');
      this.inp.rumble(180, 0.6, 0.82);
      this.game.cam.shake(0.26);
    }
  }

  applyCollisionDamage(dmg: number, reason = 'Hull integrity critical'): void {
    if (this.destroyed || dmg <= 0) return;
    const scaledDmg = dmg * this.spec.damageTakenMult;
    this.integrity = Math.max(0, this.integrity - scaledDmg);
    if (this.integrity <= 0) {
      this.destroyPodracer(reason);
    }
  }

  private destroyPodracer(reason = 'Overheated engines'): void {
    this.group.updateMatrixWorld(true);
    for (const nac of this.nacelles) {
      nac.root.getWorldPosition(_vA);
      this.game.fx.explosion(_vA, 1.45);
    }

    this.destroyed = true;
    this.respawnT = 2.2;
    this.onFire = false;
    this.repairing = false;
    this.boosting = false;
    this.boostVis = 0;
    this.vel.set(0, 0, 0);
    this.vy = 0;
    this.yawRate = 0;
    this.throttle = 0;
    this.brake = 0;
    this.chassis.visible = false;

    this.game.fx.explosion(this.pos, 2.3);
    this.game.audio.explosion();
    this.game.cam.shake(0.85);
    if (this.occupied) this.inp.rumble(450, 0.9, 1.0);
    this.game.hud.toast(`PODRACER WRECKED! ${reason} - respawning...`, '#ff4848');
  }

  private syncChassisPose(t: number): void {
    const podBob = Math.sin(t * 3.1) * 0.018;
    // Keep both engines & cockpit skimming ~15 cm above the sand; lift pivot proportionally with roll so lower engine never clips
    const rollLift = Math.max(0, Math.abs(Math.sin(this.roll)) * 1.66 - 0.03);

    this.group.position.set(this.pos.x, this.pos.y, this.pos.z);
    if (this.game.isInSphericalMode() && this.sphInit) {
      quatFromUpForward(this.sphUp, this.sphFwd, this.group.quaternion);
    } else {
      this.group.rotation.set(0, this.yaw, 0);
    }

    this.chassis.position.set(0, rollLift, 0);
    this.chassis.rotation.set(this.pitch, 0, this.roll);

    // Wobbly spring-damper trailing cockpit pod (lateral whip, bump recoil, boost stretch & compliant banking!)
    this.podGroup.position.set(
      this.podLagX,
      -0.1 + podBob + this.podLagY,
      -2.2 + this.podLagZ,
    );
    this.podGroup.rotation.set(
      clamp(-this.podLagVy * 0.045, -0.18, 0.18),
      this.podLagYaw,
      this.podLagRoll,
    );

    // Dual cockpit throttle levers tilt forward with throttle & differentially with steering
    const baseTilt = lerp(-0.22, 0.38, clamp(this.throttle + (this.boosting ? 0.3 : 0), 0, 1.25));
    // Turning right (+steer): left engine pulls harder (+tilt), right engine eases back (-tilt)
    this.leverPivotL.rotation.x = clamp(baseTilt + this.steer * 0.18 - this.brake * 0.28, -0.42, 0.5);
    this.leverPivotR.rotation.x = clamp(baseTilt - this.steer * 0.18 - this.brake * 0.28, -0.42, 0.5);
  }

  syncVisual(dt: number): void {
    const t = this.game.time + this.phaseSeed;

    if (this.destroyed) {
      this.chassis.visible = false;
      this.group.position.copy(this.pos);
      this.group.rotation.set(0, this.yaw, 0);
      if (dt > 0 && this.respawnT > 0.25 && Math.random() < Math.min(1, dt * 14)) {
        this.game.fx.burst(
          _vA.set(
            this.pos.x + (Math.random() - 0.5) * 2.4,
            this.pos.y + 0.2,
            this.pos.z + (Math.random() - 0.5) * 2.4,
          ),
          0x383c44,
          2,
          2.6,
          { life: 0.9, gravity: -1.4, drag: 1.5, up: 1.6 },
        );
      }
      return;
    }

    this.chassis.visible = true;
    const spd = this.speed;
    this.syncChassisPose(t);

    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const lx = Math.cos(this.yaw);
    const lz = -Math.sin(this.yaw);

    // Spin front turbine fan rings
    this.boostVis = dt > 0 ? damp(this.boostVis, this.boosting ? 1 : 0, 14, dt) : this.boosting ? 1 : 0;
    const fanOmega = 9 + this.throttle * 24 + spd * 0.35 + this.boostVis * 34;
    this.fanAngle += fanOmega * dt;

    // Heat / fire / repair color glow on turbine rings & cockpit telemetry gauge
    const heatT = clamp(this.heat, 0, 1);
    let ringHex = 0xffad58;
    if (this.onFire) {
      ringHex = Math.sin(t * 32) > 0 ? 0xff2810 : 0xff7a18;
    } else if (heatT > 0.65) {
      ringHex = 0xff5a18;
    } else if (heatT > 0.38) {
      ringHex = 0xff8828;
    }
    this.turbineHeatMat.color.setHex(ringHex);
    this.turbineHeatMat.emissive.setHex(ringHex);
    this.turbineHeatMat.emissiveIntensity = this.onFire ? 3.2 : 1.55 + heatT * 1.8;

    const gaugeHex = this.repairing ? 0x50f0ff : ringHex;
    this.heatGaugeMat.color.setHex(gaugeHex);
    this.heatGaugeMat.emissive.setHex(gaugeHex);
    this.heatGaugeMat.emissiveIntensity = this.repairing ? 2.2 : this.onFire ? 3.0 : 1.2 + heatT * 1.6;

    // Animate analog turbine RPM needles & live 3D VR cockpit telemetry screen
    const rpmNorm = clamp(0.18 + this.throttle * 0.56 + this.boostVis * 0.34, 0, 1.08);
    if (this.dialNeedleL && this.dialNeedleR) {
      const angL = lerp(2.15, -2.15, clamp(rpmNorm + this.steer * 0.12, 0, 1.08));
      const angR = lerp(2.15, -2.15, clamp(rpmNorm - this.steer * 0.12, 0, 1.08));
      this.dialNeedleL.rotation.z = angL;
      this.dialNeedleR.rotation.z = angR;
    }
    this.dashAcc += dt;
    if (this.dashCtx && this.dashTex && (dt === 0 || (this.occupied && this.dashAcc >= 0.065))) {
      this.dashAcc = 0;
      this.drawCockpitTelemetry(t);
    }

    // Realistic fiery white-amber jet exhaust cones (intensifying to scorching blue-white plasma on full boost)
    if (this.onFire) {
      this.plasmaOuterMat.color.setHex(0xff3410);
      this.plasmaCyanMat.color.setHex(0xffa030);
      this.plasmaCoreMat.color.setHex(0xfff2cc);
    } else {
      _cPlumeA.setHex(0xff741c).lerp(_cPlumeB.setHex(0xffa84c), this.boostVis);
      this.plasmaOuterMat.color.copy(_cPlumeA);
      _cPlumeA.setHex(0xffc66e).lerp(_cPlumeB.setHex(0xa8f2ff), this.boostVis);
      this.plasmaCyanMat.color.copy(_cPlumeA);
      this.plasmaCoreMat.color.setHex(this.boostVis > 0.25 ? 0xffffff : 0xfff8ea);
    }

    // Independent bobbing, differential surge, terrain contour & sway on the two front engines (in chassis space)
    const airFlapAngle = clamp(
      this.brake * 0.42 + (this.carving ? 0.32 : 0) + (this.repairing ? 0.38 : 0),
      0,
      0.68,
    );
    const plumeLoad = clamp(0.32 + this.throttle * 0.65 + this.boostVis * 1.1, 0.24, 2.05);
    const flatWeight = Math.max(0, Math.cos(this.roll));

    for (let i = 0; i < 2; i++) {
      const nac = this.nacelles[i];
      const s = nac.side; // +1 Left, -1 Right
      const phase = i === 0 ? 0 : 2.15;

      // Sample terrain beneath each front nacelle when relatively flat; fade out as engines stack vertically
      let localGroundDelta = 0;
      if (!this.airborne && flatWeight > 0.1 && !this.game.isInSphericalMode()) {
        const wx = this.pos.x + fx * 3.8 + lx * (s * this.nacelleSpan);
        const wz = this.pos.z + fz * 3.8 + lz * (s * this.nacelleSpan);
        const engSurf = this.surfaceHeightAt(wx, wz, this.pos.y + 3.5);
        const pitchAtNac = -Math.sin(this.pitch) * 3.8;
        localGroundDelta =
          clamp(engSurf + this.cfg.hoverHeight - (this.pos.y + pitchAtNac), -0.45, 0.55) *
          0.42 *
          flatWeight;
      }

      const fireJitter = this.onFire ? (Math.random() - 0.5) * 0.045 : 0;
      const bobY =
        Math.sin(t * 4.3 + phase) * 0.032 +
        Math.sin(t * 17.5 + phase) * (0.008 + this.boostVis * 0.016) +
        localGroundDelta +
        this.engSpringY[i] +
        fireJitter;
      // Independent forward turbine lateral & longitudinal spring compliance
      const swayX = s * this.nacelleSpan - this.steer * 0.18 * flatWeight + this.engSpringX[i];
      const surgeZ = 3.8 + s * this.steer * 0.26 + this.boostVis * 0.22 + (i === 0 ? 1 : -1) * Math.sin(t * 3.4) * 0.05;

      nac.root.position.set(swayX, 0.08 + bobY, surgeZ);
      nac.root.rotation.set(
        Math.sin(t * 3.6 + phase) * 0.03 + clamp(-this.engSpringVy[i] * 0.055, -0.16, 0.16),
        -this.steer * 0.14 + this.engSpringVx[i] * 0.08,
        s * Math.sin(t * 3.1 + phase) * 0.04 + clamp(this.engSpringX[i] * 0.28, -0.18, 0.18),
      );

      nac.fan.rotation.z = this.fanAngle * s;
      nac.upperFan.rotation.z = -this.fanAngle * s * 1.08;
      for (const rf of nac.radFlaps) {
        rf.rotation.x = airFlapAngle;
      }

      // Roaring plasma exhaust cones
      const flicker = 0.9 + Math.sin(t * 51 + phase) * 0.1 + (dt > 0 ? (Math.random() - 0.5) * 0.14 : 0);
      const xyS = (0.84 + this.boostVis * 0.54) * (0.96 + (flicker - 0.9) * 0.4);
      const zS = plumeLoad * (1 + this.boostVis * 0.85) * flicker;
      nac.plume.scale.set(xyS, xyS, zS);
      nac.upperPlume.scale.set(xyS, xyS, zS);
    }

    this.plasmaOuterMat.opacity = clamp(0.52 + plumeLoad * 0.26, 0.45, 0.96);
    this.plasmaCyanMat.opacity = clamp(0.65 + this.boostVis * 0.32, 0.55, 0.98);

    // Update matrices so binder & cable endpoints align with live bobbing/rolled nacelles in chassis space
    this.group.updateMatrixWorld(true);

    // ---- Flexing Multi-Segment Steel Tow Cables between Cockpit Pod & Independent Front Turbines ----
    const alignSpan = (meshGroup: THREE.Group, aLocal: THREE.Vector3, bLocal: THREE.Vector3) => {
      _vA.copy(aLocal).add(bLocal).multiplyScalar(0.5);
      _vB.copy(bLocal).sub(aLocal);
      const len = Math.max(0.05, _vB.length());
      meshGroup.position.copy(_vA);
      _qTmp.setFromUnitVectors(UP, _vB.divideScalar(len));
      meshGroup.quaternion.copy(_qTmp);
      meshGroup.scale.set(1, len, 1);
    };

    const eHitchL = this.chassis.worldToLocal(this.nacelles[0].cableHitch.getWorldPosition(_eHL));
    const eHitchR = this.chassis.worldToLocal(this.nacelles[1].cableHitch.getWorldPosition(_eHR));
    const pHitchL = this.chassis.worldToLocal(this.podHitchL.getWorldPosition(_pHL));
    const pHitchR = this.chassis.worldToLocal(this.podHitchR.getWorldPosition(_pHR));
    this.updateFlexCable(this.flexCables[0], pHitchL, eHitchL, t, 1);
    this.updateFlexCable(this.flexCables[1], pHitchR, eHitchR, t + 1.4, -1);

    // ---- Crackling Purple & Electric-Cyan Energy Coupling Binder + Additive Core Beam (z ~ +5.1) ----
    const tipL = this.chassis.worldToLocal(this.nacelles[0].binderTip.getWorldPosition(_tipL));
    const tipR = this.chassis.worldToLocal(this.nacelles[1].binderTip.getWorldPosition(_tipR));
    alignSpan(this.binderBeam, tipL, tipR);
    const engineWobble = Math.abs(this.engSpringY[0] - this.engSpringY[1]) + Math.abs(this.podLagX) * 0.45;
    const crackleAmp = 0.14 + this.boostVis * 0.08 + clamp(engineWobble * 0.26, 0, 0.18);
    const beamPulse = 0.82 + Math.sin(t * 62) * 0.24 + (dt > 0 ? Math.random() * 0.32 : 0) + engineWobble * 0.4;
    this.binderBeam.scale.x = beamPulse;
    this.binderBeam.scale.z = beamPulse;
    this.binderCoreMat.opacity = clamp(0.78 + beamPulse * 0.18, 0.68, 1);
    this.binderHaloMat.opacity = clamp(0.42 + beamPulse * 0.22, 0.34, 0.82);

    this.updateBinderArc(this.binderArcA, this.binderArcPosA, tipL, tipR, t * 42, crackleAmp);
    this.updateBinderArc(this.binderArcB, this.binderArcPosB, tipL, tipR, t * 59 + 1.9, crackleAmp * 1.25);
    this.updateBinderArc(this.binderArcC, this.binderArcPosC, tipL, tipR, t * 76 + 3.7, crackleAmp * 0.82);
    this.group.updateMatrixWorld(true);

    // Occasional crackling purple/cyan plasma sparks snapping off the Energy Coupling Binder under load!
    if (dt > 0 && (this.boosting || engineWobble > 0.12)) {
      this.fxBinderSparkAcc += dt * (this.boosting ? 22 : 10);
      while (this.fxBinderSparkAcc >= 1) {
        this.fxBinderSparkAcc -= 1;
        this.binderBeam.getWorldPosition(_vA);
        _vA.x += (Math.random() - 0.5) * 1.4;
        _vA.y += (Math.random() - 0.5) * 0.35;
        this.game.fx.burst(_vA, Math.random() < 0.52 ? 0xe658ff : 0x50f6ff, 2, 6.4, {
          life: 0.18,
          gravity: 0,
          drag: 3.5,
        });
      }
    } else {
      this.fxBinderSparkAcc = 0;
    }

    // ---- Episode I: Racer Particle FX: Boost Plasma, Heat Warning, Engine Fire & Repair Welding ----
    if (dt > 0) {
      // 1. Fiery white-cyan boost exhaust sparks
      if (this.boosting) {
        this.fxBoostAcc += dt * 38;
        while (this.fxBoostAcc >= 1) {
          this.fxBoostAcc -= 1;
          const nac = this.nacelles[Math.random() < 0.5 ? 0 : 1];
          nac.exhaustOrigin.getWorldPosition(_vA);
          this.game.fx.burst(
            _vA,
            Math.random() < 0.55 ? 0xe8ffff : 0x54f4ff,
            2,
            7.2,
            { life: 0.2, gravity: 0, drag: 3.0 },
          );
        }
      } else {
        this.fxBoostAcc = 0;
      }

      // 2. Engine Fire (heat > 0.82 -> until < 0.72): heavy orange-red flame + bright spark bursts on BOTH nacelles
      if (this.onFire) {
        this.fxFireAcc += dt * 30;
        while (this.fxFireAcc >= 1) {
          this.fxFireAcc -= 1;
          for (const nac of this.nacelles) {
            nac.root.getWorldPosition(_vA);
            _vA.x += (Math.random() - 0.5) * 0.55;
            _vA.y += 0.25 + (Math.random() - 0.5) * 0.35;
            _vA.z += (Math.random() - 0.5) * 1.3;
            this.game.fx.burst(
              _vA,
              Math.random() < 0.55 ? 0xff3610 : 0xff7818,
              3,
              5.4,
              { life: 0.38, gravity: -2.4, drag: 2.0, up: 2.4 },
            );
            this.game.fx.burst(
              _vA,
              Math.random() < 0.5 ? 0xffe060 : 0xffa024,
              2,
              9.5,
              { life: 0.32, gravity: 6.2, drag: 2.2, up: 2.0 },
            );
            if (Math.random() < 0.45) {
              this.game.fx.burst(_vA, 0x2a2d34, 1, 3.4, {
                life: 0.8,
                gravity: -1.6,
                drag: 1.5,
                up: 1.8,
              });
            }
            if (Math.random() < 0.16) {
              this.game.fx.flash(_vA, 0xff4c14, 0.85, 0.08);
            }
          }
        }
      } else {
        this.fxFireAcc = 0;
      }

      // 3. High-heat warning (heat > 0.65): dark smoke + orange warning sparks from BOTH nacelles
      if (this.heat > 0.65 && !this.onFire) {
        const warnRate = 12 + ((this.heat - 0.65) / 0.17) * 14;
        this.fxWarnAcc += dt * warnRate;
        while (this.fxWarnAcc >= 1) {
          this.fxWarnAcc -= 1;
          for (const nac of this.nacelles) {
            nac.root.getWorldPosition(_vA);
            _vA.x += (Math.random() - 0.5) * 0.45;
            _vA.y += 0.32;
            _vA.z += (Math.random() - 0.5) * 1.1;
            this.game.fx.burst(_vA, 0x353942, 2, 3.2, {
              life: 0.68,
              gravity: -1.4,
              drag: 1.7,
              up: 1.5,
            });
            this.game.fx.burst(_vA, 0xff9628, 2, 6.8, {
              life: 0.28,
              gravity: 4.8,
              drag: 2.4,
              up: 1.6,
            });
          }
        }
      } else {
        this.fxWarnAcc = 0;
      }

      // 4. Repair Droids welding (KeyC / PAD.B): bright cyan-electric & white sparks on BOTH nacelles
      if (this.repairing) {
        this.fxRepairAcc += dt * 26;
        while (this.fxRepairAcc >= 1) {
          this.fxRepairAcc -= 1;
          for (const nac of this.nacelles) {
            nac.root.getWorldPosition(_vA);
            _vA.x += (Math.random() - 0.5) * 0.65;
            _vA.y += 0.28 + (Math.random() - 0.5) * 0.35;
            _vA.z += (Math.random() - 0.5) * 1.5;
            this.game.fx.burst(
              _vA,
              Math.random() < 0.62 ? 0x50f0ff : 0xffffff,
              3,
              6.2,
              { life: 0.22, gravity: 5.5, drag: 2.8, up: 1.6 },
            );
            if (Math.random() < 0.22) {
              this.game.fx.flash(_vA, 0x50f0ff, 0.44, 0.07);
            }
          }
        }
      } else {
        this.fxRepairAcc = 0;
      }
    }

    this.emitRepulsorSurfaceFX(dt, 2.4);
  }

  private updateFlexCable(
    cable: { mesh: THREE.Mesh; pos: Float32Array; pts: THREE.Vector3[]; segs: number; sides: number },
    a: THREE.Vector3,
    b: THREE.Vector3,
    t: number,
    sideSign: number,
  ): void {
    const { segs, sides, pts, pos } = cable;
    // Dynamic catenary slack (tightens taut under boost/throttle, droops & whips under braking/sway)
    const tension = clamp(this.throttle * 0.65 + this.boostVis * 0.55 - this.brake * 0.45, 0, 1);
    const sagAmp = lerp(0.24, 0.035, tension);
    const whipX = this.podLagVx * 0.065 + Math.sin(t * 16 + sideSign) * (0.018 + Math.abs(this.podLagX) * 0.045);
    const whipY = this.podLagVy * 0.045 + Math.cos(t * 13 - sideSign) * 0.015;

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const env = Math.sin(u * Math.PI);
      pts[i].set(
        lerp(a.x, b.x, u) + whipX * env,
        lerp(a.y, b.y, u) - sagAmp * env + whipY * env,
        lerp(a.z, b.z, u),
      );
    }

    const rad = 0.028;
    const tangent = _vA;
    const sideVec = _vB;
    const upVec = _eHL;
    for (let i = 0; i <= segs; i++) {
      if (i === 0) tangent.subVectors(pts[1], pts[0]);
      else if (i === segs) tangent.subVectors(pts[segs], pts[segs - 1]);
      else tangent.subVectors(pts[i + 1], pts[i - 1]);
      tangent.normalize();
      sideVec.crossVectors(tangent, UP);
      if (sideVec.lengthSq() < 1e-4) sideVec.set(1, 0, 0);
      else sideVec.normalize();
      upVec.crossVectors(sideVec, tangent).normalize();

      const p = pts[i];
      for (let s = 0; s < sides; s++) {
        const ang = (s / sides) * Math.PI * 2;
        const ca = Math.cos(ang) * rad;
        const sa = Math.sin(ang) * rad;
        const idx = (i * sides + s) * 3;
        pos[idx] = p.x + sideVec.x * ca + upVec.x * sa;
        pos[idx + 1] = p.y + sideVec.y * ca + upVec.y * sa;
        pos[idx + 2] = p.z + sideVec.z * ca + upVec.z * sa;
      }
    }
    const attr = cable.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
    cable.mesh.geometry.computeVertexNormals();
  }

  private updateBinderArc(
    line: THREE.Line,
    buf: Float32Array,
    a: THREE.Vector3,
    b: THREE.Vector3,
    phase: number,
    amp: number,
  ): void {
    for (let i = 0; i <= BINDER_SEGS; i++) {
      const u = i / BINDER_SEGS;
      const env = Math.sin(u * Math.PI); // pinned tightly at both emitter tips
      let x = lerp(a.x, b.x, u);
      let y = lerp(a.y, b.y, u);
      let z = lerp(a.z, b.z, u);
      if (i > 0 && i < BINDER_SEGS) {
        const waveY = Math.sin(u * 13 + phase) * 0.5 + (Math.random() - 0.5) * 1.35;
        const waveZ = Math.cos(u * 17 - phase * 1.2) * 0.5 + (Math.random() - 0.5) * 1.35;
        y += waveY * amp * env;
        z += waveZ * amp * env;
        x += (Math.random() - 0.5) * 0.05 * env;
      }
      const o = i * 3;
      buf[o] = x;
      buf[o + 1] = y;
      buf[o + 2] = z;
    }
    (line.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  private drawCockpitTelemetry(t: number): void {
    const ctx = this.dashCtx;
    const tex = this.dashTex;
    if (!ctx || !tex) return;
    const W = 256;
    const H = 128;
    ctx.fillStyle = '#071019';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = this.onFire ? '#ff4220' : '#2aa6d6';
    ctx.lineWidth = 3;
    ctx.strokeRect(3, 3, W - 6, H - 6);

    const kmh = Math.round(this.speed * 3.6);
    ctx.fillStyle = this.boosting ? '#7ef8ff' : '#ecf8ff';
    ctx.font = 'bold 34px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${kmh}`, 14, 42);
    ctx.fillStyle = '#7bb8d4';
    ctx.font = 'bold 12px Consolas, monospace';
    ctx.fillText('KM/H', 94, 40);

    // Status pill top-right
    const statusText = this.onFire
      ? (Math.sin(t * 18) > 0 ? 'ENGINE FIRE' : 'HOLD REPAIR')
      : this.heat >= 0.68 && !this.repairing
        ? (Math.sin(t * 14) > 0 ? 'OVERHEAT WARN' : 'COOL ENGINES')
        : this.repairing
          ? 'REPAIRING'
          : this.boosting
            ? 'BOOSTING'
            : 'TURBINE OK';
    ctx.fillStyle = this.onFire ? '#ff3b1c' : this.heat >= 0.68 && !this.repairing ? '#ffaa28' : this.repairing ? '#4cf2ff' : this.boosting ? '#62f4ff' : '#4ad688';
    ctx.font = 'bold 13px Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(statusText, W - 14, 28);

    const drawBar = (y: number, label: string, frac: number, col: string) => {
      ctx.fillStyle = '#89b4cc';
      ctx.font = 'bold 11px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(label, 14, y + 11);
      ctx.fillStyle = '#122232';
      ctx.fillRect(66, y, 174, 13);
      ctx.fillStyle = col;
      ctx.fillRect(66, y, Math.round(174 * clamp(frac, 0, 1)), 13);
    };

    drawBar(56, 'BOOST', this.boost / 100, '#3ce8ff');
    drawBar(77, 'HEAT', this.heat, this.onFire ? '#ff2a14' : this.heat > 0.65 ? '#ff8420' : '#ffb838');
    drawBar(98, 'HULL', this.integrity / 100, this.integrity < 35 ? '#ff4438' : '#4ee28a');
    tex.needsUpdate = true;
  }

  /** Toggle headless first-person / VR cockpit limb rig vs full 3rd-person pilot avatar. */
  setFirstPersonMode(fp: boolean): void {
    this.firstPersonMode = fp;
    this.fpPilotGroup.visible = fp && !this.destroyed;
    this.fpHelmetGroup.visible = false;
    this.fpHandL.visible = fp && !this.destroyed;
    this.fpHandR.visible = fp && !this.destroyed;
  }

  /** Show built-in seated pilot body/hands (+ helmet in 3rd-person) for Splitscreen Player 2 Podracer. */
  setStandaloneRider(showBody: boolean, showHelmet: boolean): void {
    this.firstPersonMode = showBody && !showHelmet;
    const vis = showBody && !this.destroyed;
    this.fpPilotGroup.visible = vis;
    this.fpHelmetGroup.visible = vis && showHelmet;
    this.fpHandL.visible = vis;
    this.fpHandR.visible = vis;
  }

  /** Compute exact 1:1 world-space pilot eye pose inside the sculpted Podracer cockpit tub. */
  private static readonly _tmpWorldQuat = new THREE.Quaternion();

  getCockpitCameraPose(
    outPos: THREE.Vector3,
    outForward: THREE.Vector3,
    outUp: THREE.Vector3,
    outQuat?: THREE.Quaternion,
  ): void {
    this.syncChassisPose(this.game.time + this.phaseSeed);
    this.group.updateMatrixWorld(true);
    this.cockpitEyeAnchor.getWorldPosition(outPos);
    const q = outQuat ?? Podracer._tmpWorldQuat;
    this.podGroup.getWorldQuaternion(q);
    outForward.set(0, 0, 1).applyQuaternion(q).normalize();
    outUp.set(0, 1, 0).applyQuaternion(q).normalize();
  }

  poseRider(avatar: Avatar, dt: number): void {
    if (this.destroyed || this.firstPersonMode) {
      avatar.setVisible(false);
      avatar.saber.on = false;
      this.fpPilotGroup.visible = this.firstPersonMode && !this.destroyed;
      this.fpHandL.visible = this.firstPersonMode && !this.destroyed;
      this.fpHandR.visible = this.firstPersonMode && !this.destroyed;
      return;
    }
    this.fpPilotGroup.visible = false;
    this.fpHandL.visible = false;
    this.fpHandR.visible = false;

    this.syncChassisPose(this.game.time + this.phaseSeed);
    this.group.updateMatrixWorld(true);
    avatar.setVisible(true);
    avatar.saber.on = false;

    const clip = avatar.has('Driving_Loop') ? 'Driving_Loop' : 'Crouch_Idle_Loop';
    avatar.play(clip, 0.14);

    this.podGroup.getWorldQuaternion(_qChassis);
    avatar.root.quaternion.copy(_qChassis);
    avatar.root.position.copy(this.pos);

    // Seated inside the open cockpit pod leaning forward onto the dual throttle levers
    const cockpitLean = 0.16 + this.boostVis * 0.09;
    avatar.body.position.set(0, 0, 0);
    avatar.body.rotation.set(cockpitLean, 0, this.steer * 0.08 + this.tilt * 0.06);
    avatar.update(dt);

    // Lock DEF-hips directly onto the open cockpit bucket seat
    avatar.boneWorld(avatar.hips, _hipsW);
    this.seatAnchor.getWorldPosition(_seatW);
    avatar.root.position.add(_seatW).sub(_hipsW);
    avatar.root.updateMatrixWorld(true);

    // Reach both hands onto the pivoting dual cockpit throttle levers
    this.leverL.getWorldPosition(_handLW);
    this.leverR.getWorldPosition(_handRW);
    this.elbowPoleL.getWorldPosition(_poleLW);
    this.elbowPoleR.getWorldPosition(_poleRW);
    avatar.reachWorld('L', _handLW, _poleLW, 1);
    avatar.reachWorld('R', _handRW, _poleRW, 1);

    // Tuck feet cleanly onto the cockpit footwell pedals so legs stay inside the low-slung pod
    this.pedalL.getWorldPosition(_footLW);
    this.pedalR.getWorldPosition(_footRW);
    _kneeLW.set(0.16, 0.88, 0.44).applyQuaternion(_qChassis).normalize();
    _kneeRW.set(-0.16, 0.88, 0.44).applyQuaternion(_qChassis).normalize();
    avatar.plantFoot('L', _footLW, _kneeLW, 1);
    avatar.plantFoot('R', _footRW, _kneeRW, 1);

    avatar.look(-this.steer * 0.24 - this.tilt * 0.1, -0.06);
    avatar.syncMaceWinduVehiclePose(
      {
        seatWorld: _seatW,
        handLWorld: _handLW,
        handRWorld: _handRW,
        elbowPoleLWorld: _poleLW,
        elbowPoleRWorld: _poleRW,
        footLWorld: _footLW,
        footRWorld: _footRW,
        kneeDirLWorld: _kneeLW,
        kneeDirRWorld: _kneeRW,
        chassisQuat: _qChassis,
      },
      dt,
    );
    avatar.saber.update(dt, false, false);
  }
}
