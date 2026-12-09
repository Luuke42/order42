import * as THREE from 'three';
import { clamp, damp } from '../core/math';
import { Input } from '../core/input';
import { Physics } from '../world/physics';

/** Third-person camera: orbit (foot/skate) and chase (vehicles). */
export class CameraRig {
  yaw = Math.PI;
  pitch = 0.25;
  dist = 4.5;
  private curDist = 4.5;
  private lookTarget = new THREE.Vector3();
  private chasePos = new THREE.Vector3();
  private chaseInit = false;
  lastMouseTime = 0;
  sensitivity = 0.0022;

  constructor(public camera: THREE.PerspectiveCamera, private phys: Physics) {}

  mouseLook(input: Input, time: number, allow = true) {
    if (!allow) return;
    let dx = input.mouseDX, dy = input.mouseDY;
    if (input.pad.connected) { dx += input.pad.rx * 14; dy += input.pad.ry * 10; }
    if (dx !== 0 || dy !== 0) this.lastMouseTime = time;
    this.yaw -= dx * this.sensitivity;
    this.pitch = clamp(this.pitch + dy * this.sensitivity, -0.9, 1.25);
  }

  /** Orbit around target with smoothed distance and ground clearance. */
  orbit(target: THREE.Vector3, dist: number, dt: number, shoulder = 0) {
    this.curDist = damp(this.curDist, dist, 6, dt);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const fx = Math.sin(this.yaw) * cp, fz = Math.cos(this.yaw) * cp;
    const rx = -Math.cos(this.yaw), rz = Math.sin(this.yaw);
    this.lookTarget.lerp(target, 1 - Math.exp(-25 * dt));
    if (this.lookTarget.distanceToSquared(target) > 100) this.lookTarget.copy(target);
    const cam = this.camera.position;
    cam.set(
      this.lookTarget.x - fx * this.curDist + rx * shoulder,
      this.lookTarget.y + sp * this.curDist,
      this.lookTarget.z - fz * this.curDist + rz * shoulder,
    );
    const floor = this.phys.floorAt(cam.x, cam.z) + 0.4;
    if (cam.y < floor) cam.y = floor;
    this.camera.lookAt(this.lookTarget.x + rx * shoulder, this.lookTarget.y, this.lookTarget.z + rz * shoulder);
    this.chaseInit = false;
  }

  /** Smooth chase camera behind an object. */
  chase(pos: THREE.Vector3, fwd: THREE.Vector3, up: THREE.Vector3, back: number, height: number, look: number, dt: number, stiffness = 8) {
    const desired = new THREE.Vector3().copy(pos).addScaledVector(fwd, -back).addScaledVector(up, height);
    if (!this.chaseInit) { this.chasePos.copy(desired); this.chaseInit = true; }
    this.chasePos.lerp(desired, 1 - Math.exp(-stiffness * dt));
    const cam = this.camera.position;
    cam.copy(this.chasePos);
    const floor = this.phys.floorAt(cam.x, cam.z) + 0.5;
    if (cam.y < floor) cam.y = floor;
    this.camera.up.lerp(up, 1 - Math.exp(-4 * dt)).normalize();
    this.camera.lookAt(pos.x + fwd.x * look, pos.y + fwd.y * look + height * 0.25, pos.z + fwd.z * look);
    // keep orbit yaw roughly aligned so leaving a vehicle feels natural
    this.yaw = Math.atan2(fwd.x, fwd.z);
  }

  resetUp() { this.camera.up.set(0, 1, 0); }

  /** Camera forward vector (world). */
  forward(out = new THREE.Vector3()) { return this.camera.getWorldDirection(out); }
}
