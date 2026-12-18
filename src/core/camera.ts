import * as THREE from 'three';
import { clamp, damp, dampAngle } from '../core/math';
import { Input } from '../core/input';
import { Physics } from '../world/physics';
import {
  parallelTransportBasis,
  resolveDominantSphericalBody,
  surfaceBasis,
  type DominantSphericalResult,
  type SphericalBody,
} from '../missions/tythonSphere';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _sFwd = new THREE.Vector3();
const _sRight = new THREE.Vector3();
const _sSouth = new THREE.Vector3();
const _camDomRes: DominantSphericalResult = {
  body: null as unknown as SphericalBody,
  up: new THREE.Vector3(0, 1, 0),
  dist: 0,
  surfaceR: 0,
  walkableR: 0,
  alt: 0,
  walkableAlt: 0,
  gravityStrength: 0,
};

/** Third-person camera: orbit (foot/combat), low Skate-3 follow, and smooth vehicle chase, with trauma shake. */
export class CameraRig {
  yaw = Math.PI;
  pitch = 0.25;
  dist = 4.5;
  private curDist = 4.5;
  private lookTarget = new THREE.Vector3();
  private chaseLastPos = new THREE.Vector3();
  private chaseFwd = new THREE.Vector3(0, 0, 1);
  private chaseUp = new THREE.Vector3(0, 1, 0);
  private chaseBack = 10;
  private chaseHeight = 2.5;
  private chaseInit = false;
  private shakeMag = 0;
  private shakeTime = 0;
  private shakeRoll = 0;
  private fovPunch = 0;
  private skateRoll = 0;
  lastMouseTime = 0;
  sensitivity = 0.0022;
  padSensitivity = 2.6; // rad/s at full deflection
  /** Optional provider for active 3D spherical bodies (set by Game, empty outside Tython). */
  sphericalBodiesProvider?: () => readonly SphericalBody[];
  private sphInit = false;
  private sphClearBoost = 0;
  private sphUp = new THREE.Vector3(0, 1, 0);
  private sphSouth = new THREE.Vector3(0, 0, 1);
  private sphEast = new THREE.Vector3(1, 0, 0);

  constructor(public camera: THREE.PerspectiveCamera, private phys: Physics) {}

  /** Initialize or reset the parallel-transported local tangent basis for spherical orbit camera. */
  resetSphericalBasis(surfUp: THREE.Vector3): void {
    this.sphUp.copy(surfUp).normalize();
    surfaceBasis(this.sphUp, this.sphEast, _v);
    this.sphSouth.copy(_v).negate();
    this.sphInit = true;
  }

  /** Retrieve current camera horizontal forward & screen-right tangent unit vectors in spherical mode. */
  getSphericalBasis(outFwd: THREE.Vector3, outRight: THREE.Vector3): void {
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    outFwd
      .set(
        this.sphSouth.x * cy + this.sphEast.x * sy,
        this.sphSouth.y * cy + this.sphEast.y * sy,
        this.sphSouth.z * cy + this.sphEast.z * sy,
      )
      .normalize();
    outRight.crossVectors(outFwd, this.sphUp).normalize();
  }

  /**
   * Gimbal-lock-free spherical third-person orbit camera using parallel-transported local basis.
   * Orbits cleanly across North Pole, Equator, South Pole, and Moon Ashla with radial terrain clamping.
   */
  orbitSpherical(
    target: THREE.Vector3,
    surfUp: THREE.Vector3,
    dist: number,
    dt: number,
    shoulder = 0,
    lockTarget?: THREE.Vector3 | null,
  ): void {
    if (!this.sphInit) {
      this.resetSphericalBasis(surfUp);
    } else {
      // Parallel-transport (sphSouth, sphEast) smoothly from previous radial up to new surfUp
      parallelTransportBasis(this.sphUp, surfUp, this.sphSouth, _v2);
      this.sphUp.copy(surfUp).normalize();
      // Right-handed local east = sphUp x sphSouth (matches Three.js +X at North Pole)
      this.sphEast.crossVectors(this.sphUp, this.sphSouth).normalize();
      this.sphSouth.crossVectors(this.sphEast, this.sphUp).normalize();
    }

    if (lockTarget) {
      _v.copy(lockTarget).sub(target);
      _v.addScaledVector(this.sphUp, -_v.dot(this.sphUp));
      if (_v.lengthSq() > 1e-4) {
        const wantYaw = Math.atan2(_v.dot(this.sphEast), _v.dot(this.sphSouth));
        this.yaw = dampAngle(this.yaw, wantYaw, 8, dt);
      }
      this.pitch = damp(this.pitch, 0.22, 6, dt);
    }

    this.curDist = damp(this.curDist, dist, 6, dt);
    this.getSphericalBasis(_sFwd, _sRight);
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);

    // Keep target lock crisp along horizontal travel (eliminates dt-jittered fore/aft character twitch)
    if (this.lookTarget.distanceToSquared(target) > 100) {
      this.lookTarget.copy(target);
    } else if (dt > 0) {
      // Smooth only subtle vertical step jitter along local radial up, follow horizontal XY tightly
      _v.copy(this.lookTarget).sub(target);
      const radErr = _v.dot(this.sphUp);
      const radRate = 1 - Math.exp(-26 * dt);
      const smoothedRadErr = radErr * (1 - radRate);
      this.lookTarget.copy(target).addScaledVector(this.sphUp, smoothedRadErr);
    } else {
      this.lookTarget.copy(target);
    }

    const cam = this.camera.position;
    cam
      .copy(this.lookTarget)
      .addScaledVector(_sFwd, -cp * this.curDist)
      .addScaledVector(this.sphUp, sp * this.curDist)
      .addScaledVector(_sRight, shoulder);

    // Smooth radial terrain clearance clamp against dominant spherical body (zero per-frame alloc & zero hard-snap pops)
    const bodies = this.sphericalBodiesProvider?.();
    if (bodies && bodies.length > 0) {
      const dom = resolveDominantSphericalBody(cam, bodies, _camDomRes);
      if (dom) {
        const minR = Math.max(dom.surfaceR, dom.walkableR) + 0.52;
        const neededBoost = Math.max(0, minR - dom.dist);
        const boostRate = neededBoost > this.sphClearBoost ? 28 : 11;
        this.sphClearBoost = dt > 0 ? damp(this.sphClearBoost, neededBoost, boostRate, dt) : neededBoost;
        if (this.sphClearBoost > 0.002) {
          cam.addScaledVector(dom.up, this.sphClearBoost);
        }
      } else {
        this.sphClearBoost = 0;
      }
    } else {
      this.sphClearBoost = 0;
    }

    this.camera.up.copy(this.sphUp);
    this.applyShake(dt);

    if (lockTarget) {
      _v3.copy(this.lookTarget).lerp(lockTarget, 0.32).addScaledVector(this.sphUp, 0.25);
    } else {
      _v3.copy(this.lookTarget).addScaledVector(_sRight, shoulder);
    }
    this.camera.lookAt(_v3);
    if (Math.abs(this.shakeRoll) > 1e-4) this.camera.rotateZ(this.shakeRoll);
    this.chaseInit = false;
  }

  shake(amount: number) {
    this.shakeMag = Math.min(1.0, Math.max(this.shakeMag, amount));
  }

  /** Transient FOV impulse (negative = brief heavy strike punch-in, positive = dash push-out). */
  punchFov(deg: number) {
    this.fovPunch = clamp(this.fovPunch + deg, -4.0, 5.0);
  }

  getFovPunch(): number {
    return this.fovPunch;
  }

  private applyShake(dt: number) {
    if (dt > 0 && Math.abs(this.fovPunch) > 0.005) {
      this.fovPunch = damp(this.fovPunch, 0, 10.5, dt);
    } else if (dt > 0) {
      this.fovPunch = 0;
    }
    if (this.shakeMag <= 0.001) {
      this.shakeMag = 0;
      this.shakeRoll = 0;
      return;
    }
    this.shakeTime += dt * 34;
    const s = this.shakeMag * this.shakeMag * 0.25;
    this.camera.position.x += Math.sin(this.shakeTime * 1.25) * s;
    this.camera.position.y += Math.cos(this.shakeTime * 1.75) * s;
    this.camera.position.z += Math.sin(this.shakeTime * 2.15) * s * 0.55;
    this.shakeRoll = this.shakeMag * this.shakeMag * 0.022 * Math.sin(this.shakeTime * 0.95);
    this.shakeMag = Math.max(0, this.shakeMag - dt * 2.3);
  }

  mouseLook(input: Input, time: number, allow = true, dt = 1 / 60, allowPadRightStick = true) {
    if (!allow) return;
    const dx = input.mouseDX, dy = input.mouseDY;
    if (dx !== 0 || dy !== 0) {
      this.lastMouseTime = time;
      this.yaw -= dx * this.sensitivity;
      this.pitch = clamp(this.pitch + dy * this.sensitivity, -0.85, 1.25);
    }
    if (allowPadRightStick && (input.pad.connected || input.virtualStick.rightActive) && (Math.abs(input.pad.rx) > 0.004 || Math.abs(input.pad.ry) > 0.004)) {
      this.lastMouseTime = time;
      const sens = input.virtualStick.rightActive && !input.pad.connected ? 2.0 : this.padSensitivity;
      this.yaw -= input.pad.rx * sens * dt;
      this.pitch = clamp(this.pitch + input.pad.ry * sens * 0.72 * dt, -0.85, 1.25);
    }
  }

  /** Orbit around target with smoothed distance, optional over-shoulder offset & lock-on target framing. */
  orbit(target: THREE.Vector3, dist: number, dt: number, shoulder = 0, lockTarget?: THREE.Vector3 | null) {
    if (lockTarget) {
      const toT = _v.copy(lockTarget).sub(target);
      const wantYaw = Math.atan2(toT.x, toT.z);
      this.yaw = dampAngle(this.yaw, wantYaw, 8, dt);
      this.pitch = damp(this.pitch, 0.22, 6, dt);
    }
    this.curDist = damp(this.curDist, dist, 5.2, dt);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const fx = Math.sin(this.yaw) * cp, fz = Math.cos(this.yaw) * cp;
    const rx = -Math.cos(this.yaw), rz = Math.sin(this.yaw);
    this.lookTarget.lerp(target, 1 - Math.exp(-18.5 * dt));
    if (this.lookTarget.distanceToSquared(target) > 100) this.lookTarget.copy(target);
    const cam = this.camera.position;
    cam.set(
      this.lookTarget.x - fx * this.curDist + rx * shoulder,
      this.lookTarget.y + sp * this.curDist,
      this.lookTarget.z - fz * this.curDist + rz * shoulder,
    );
    const floor = this.phys.floorAt(cam.x, cam.z) + 0.35;
    if (cam.y < floor) cam.y = floor;
    this.camera.up.set(0, 1, 0);
    this.applyShake(dt);
    const lx = lockTarget ? THREE.MathUtils.lerp(this.lookTarget.x, lockTarget.x, 0.32) : this.lookTarget.x + rx * shoulder;
    const ly = lockTarget ? THREE.MathUtils.lerp(this.lookTarget.y, lockTarget.y + 1.0, 0.25) : this.lookTarget.y;
    const lz = lockTarget ? THREE.MathUtils.lerp(this.lookTarget.z, lockTarget.z, 0.32) : this.lookTarget.z + rz * shoulder;
    this.camera.lookAt(lx, ly, lz);
    if (Math.abs(this.shakeRoll) > 1e-4) this.camera.rotateZ(this.shakeRoll);
    this.chaseInit = false;
  }

  /**
   * Skate 3 / Skater XL low-angle dynamic follow camera:
   * sits slightly low behind the board so feet, deck flips, and upcoming rails frame cleanly,
   * widens FOV slightly with speed, and leans subtly into carves.
   */
  skateCam(boardPos: THREE.Vector3, travelDir: THREE.Vector3, speed: number, carveLean: number, inAir: boolean, dt: number) {
    const wantFov = clamp(72 + speed * 0.9 + (inAir ? 3 : 0), 72, 86);
    if (Math.abs(this.camera.fov - wantFov) > 0.05) {
      this.camera.fov = damp(this.camera.fov, wantFov, 4, dt);
      this.camera.updateProjectionMatrix();
    }
    const dist = clamp(2.9 + speed * 0.055 + (inAir ? 0.35 : 0), 2.9, 4.1);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const fx = Math.sin(this.yaw) * cp, fz = Math.cos(this.yaw) * cp;
    // Slight forward lead so upcoming rails/ledges are always visible
    const lead = clamp(speed * 0.06, 0, 0.85);
    const target = _v.set(
      boardPos.x + travelDir.x * lead,
      boardPos.y + (inAir ? 0.92 : 0.84),
      boardPos.z + travelDir.z * lead,
    );
    this.lookTarget.lerp(target, 1 - Math.exp(-16 * dt));
    if (this.lookTarget.distanceToSquared(target) > 100) this.lookTarget.copy(target);
    this.curDist = damp(this.curDist, dist, 6, dt);
    const cam = this.camera.position;
    cam.set(
      this.lookTarget.x - fx * this.curDist,
      this.lookTarget.y + Math.max(0.18, sp * this.curDist * 0.72),
      this.lookTarget.z - fz * this.curDist,
    );
    const floor = this.phys.floorAt(cam.x, cam.z) + 0.32;
    if (cam.y < floor) cam.y = floor;
    this.skateRoll = damp(this.skateRoll, clamp(carveLean * 0.06, -0.07, 0.07), 5, dt);
    this.camera.up.set(Math.sin(this.skateRoll), Math.cos(this.skateRoll), 0);
    this.applyShake(dt);
    this.camera.lookAt(this.lookTarget.x, this.lookTarget.y + 0.12, this.lookTarget.z);
    this.chaseInit = false;
  }

  /**
   * Target-relative smooth chase camera behind a starfighter, hovercraft, or car.
   * Damps angular follow orientation (`chaseFwd`, `chaseUp`) and rig offsets (`chaseBack`, `chaseHeight`)
   * relative to the vehicle's exact live `pos` rather than lerping in world space, completely eliminating
   * high-speed longitudinal front/back rubber-banding and the old >30 m boost teleport snap.
   */
  chase(pos: THREE.Vector3, fwd: THREE.Vector3, up: THREE.Vector3, back: number, height: number, look: number, dt: number, stiffness = 8) {
    const maxStep = Math.max(90, 800 * Math.max(dt, 0.016));
    if (!this.chaseInit || pos.distanceToSquared(this.chaseLastPos) > maxStep * maxStep) {
      this.chaseFwd.copy(fwd).normalize();
      this.chaseUp.copy(up).normalize();
      this.chaseBack = back;
      this.chaseHeight = height;
      this.camera.up.copy(this.chaseUp);
      this.chaseInit = true;
    }
    this.chaseLastPos.copy(pos);

    const rotAlpha = 1 - Math.exp(-stiffness * dt);
    if (this.chaseFwd.dot(fwd) < -0.85) {
      _v.crossVectors(this.chaseUp, fwd);
      if (_v.lengthSq() < 1e-6) _v.set(1, 0, 0);
      this.chaseFwd.addScaledVector(_v.normalize(), 0.25).normalize();
    }
    this.chaseFwd.lerp(fwd, rotAlpha).normalize();
    this.chaseUp.lerp(up, 1 - Math.exp(-Math.max(4.5, stiffness * 0.58) * dt)).normalize();
    this.chaseBack = damp(this.chaseBack, back, stiffness, dt);
    this.chaseHeight = damp(this.chaseHeight, height, stiffness, dt);

    const cam = this.camera.position;
    cam
      .copy(pos)
      .addScaledVector(this.chaseFwd, -this.chaseBack)
      .addScaledVector(this.chaseUp, this.chaseHeight);
    const sphBodies = this.sphericalBodiesProvider?.();
    if (sphBodies && sphBodies.length > 0) {
      const dom = resolveDominantSphericalBody(cam, sphBodies, _camDomRes);
      if (dom) {
        const minR = Math.max(dom.surfaceR, dom.walkableR) + 0.65;
        if (dom.dist < minR) {
          cam.copy(dom.up).multiplyScalar(minR).add(dom.body.center);
        }
      }
    } else {
      const floor = this.phys.floorAt(cam.x, cam.z) + 0.5;
      if (cam.y < floor) cam.y = floor;
    }
    this.camera.up.copy(this.chaseUp);
    this.applyShake(dt);
    _v.copy(pos)
      .addScaledVector(fwd, look)
      .addScaledVector(this.chaseUp, this.chaseHeight * 0.25);
    this.camera.lookAt(_v);
    this.yaw = Math.atan2(this.chaseFwd.x, this.chaseFwd.z);
  }

  /** First-person cockpit camera locked to the pilot eye point with shake support. */
  firstPerson(eyePos: THREE.Vector3, fwd: THREE.Vector3, up: THREE.Vector3, dt: number) {
    const cam = this.camera.position;
    cam.copy(eyePos);
    this.camera.up.copy(up).normalize();
    this.applyShake(dt);
    this.camera.lookAt(cam.x + fwd.x * 120, cam.y + fwd.y * 120, cam.z + fwd.z * 120);
    this.yaw = Math.atan2(fwd.x, fwd.z);
    this.chaseInit = false;
  }

  resetUp() { this.camera.up.set(0, 1, 0); this.chaseInit = false; this.sphInit = false; }

  forward(out = new THREE.Vector3()) { return this.camera.getWorldDirection(out); }
}
