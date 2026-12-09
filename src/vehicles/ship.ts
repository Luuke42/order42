import * as THREE from 'three';
import type { Game } from '../game';
import { clamp, damp } from '../core/math';
import { WATER_LEVEL } from '../world/terrain';
import type { Fighter } from '../ai/enemies';

/**
 * Arcade starfighter in the spirit of Rogue Squadron / Battlefront II (2017) starfighter assault:
 * mouse steers the nose, auto-banking, throttle + boost, alternating wing lasers with overheat,
 * lock-on missiles, vertical take-off and landing. Clean-room implementation.
 */
type State = 'landed' | 'takeoff' | 'flying' | 'landing' | 'destroyed';
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion(), _e = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0);
const _g = { h: 0, normal: new THREE.Vector3(), structure: false };

export class Ship {
  group = new THREE.Group();
  private model = new THREE.Group();
  private engines: THREE.Mesh[] = [];
  pos = new THREE.Vector3();
  q = new THREE.Quaternion();
  speed = 0;
  throttle = 0.4;
  boost = 100;
  heat = 0;
  overheated = false;
  shields = 100;
  hull = 100;
  state: State = 'landed';
  private stateT = 0;
  stick = new THREE.Vector2();
  private roll = 0;
  private fireCD = 0;
  private wing = 0;
  missileCD = 0;
  lock: { target: Fighter | null; t: number } = { target: null, t: 0 };
  occupied = false;
  boosting = false;
  private lastHit = -99;
  private home = { x: 0, z: 0, yaw: 0 };

  constructor(private game: Game, x: number, z: number, yaw: number) {
    this.home = { x, z, yaw };
    const hullM = new THREE.MeshStandardMaterial({ color: 0xd8dde3, roughness: 0.45, metalness: 0.5 });
    const accent = new THREE.MeshStandardMaterial({ color: 0xd4572a, roughness: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a2f36, roughness: 0.6 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x0f2233, roughness: 0.05, metalness: 0.9 });
    const fus = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.9, 7.5, 8).rotateX(Math.PI / 2), hullM);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.55, 2.4, 8).rotateX(Math.PI / 2), hullM); nose.position.z = 4.9;
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.6, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.9, 0.8, 2), glass); canopy.position.set(0, 0.45, 1.2);
    this.model.add(fus, nose, canopy);
    for (const side of [1, -1]) {
      const wingG = new THREE.BoxGeometry(3.4, 0.12, 2.2);
      const w = new THREE.Mesh(wingG, hullM);
      w.position.set(side * 2.2, 0, -1.2); w.rotation.z = side * 0.12; w.rotation.y = side * -0.25;
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.13, 2.0), accent); stripe.position.set(side * 3.2, 0.12, -1.1); stripe.rotation.copy(w.rotation);
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.45, 3.4, 10).rotateX(Math.PI / 2), dark); pod.position.set(side * 1.25, -0.15, -2.4);
      const glow = new THREE.Mesh(new THREE.CircleGeometry(0.34, 12), new THREE.MeshBasicMaterial({ color: 0x8fd0ff }));
      glow.position.set(side * 1.25, -0.15, -4.11); glow.rotation.y = Math.PI;
      const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.4, 6).rotateX(Math.PI / 2), dark); cannon.position.set(side * 3.9, 0.25, 0.3);
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.1, 1.4), accent); fin.position.set(side * 0.5, 0.75, -3.0); fin.rotation.z = side * -0.3;
      this.model.add(w, stripe, pod, glow, cannon, fin);
      this.engines.push(glow);
    }
    const gear = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.0, 0.2), dark); gear.position.set(0, -1.0, 2.5);
    const gl = gear.clone(); gl.position.set(1.3, -1.0, -2.2); const gr = gear.clone(); gr.position.set(-1.3, -1.0, -2.2);
    gear.name = gl.name = gr.name = 'gear';
    this.model.add(gear, gl, gr);
    this.model.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    this.group.add(this.model);
    game.scene.add(this.group);
    this.resetHome();
  }

  resetHome() {
    const g = this.game.phys.ground(this.home.x, this.home.z, 500, _g);
    this.pos.set(this.home.x, g.h + 1.5, this.home.z);
    this.q.setFromAxisAngle(UP, this.home.yaw);
    this.state = 'landed'; this.speed = 0; this.throttle = 0.4; this.hull = 100; this.shields = 100; this.heat = 0; this.boost = 100;
    this.group.visible = true;
    this.sync();
  }

  get forward() { return _v.set(0, 0, 1).applyQuaternion(this.q).clone(); }
  get up() { return _v.set(0, 1, 0).applyQuaternion(this.q).clone(); }
  get altitude() { return this.pos.y - this.game.phys.floorAt(this.pos.x, this.pos.z); }

  // ---------------------------------------------------------------- input (per frame)
  pre(dt: number) {
    const inp = this.game.input;
    let dx = inp.mouseDX, dy = inp.mouseDY;
    if (inp.pad.connected) { dx += inp.pad.lx * 12; dy += inp.pad.ly * 12; }
    this.stick.x = clamp(this.stick.x + dx * 0.0065, -1, 1);
    this.stick.y = clamp(this.stick.y + dy * 0.0065, -1, 1);
    this.stick.multiplyScalar(Math.exp(-3.5 * dt));
    if (this.state === 'landed' && (inp.pressed('Space') || inp.pressed('KeyW') || inp.padPressed(0))) {
      this.state = 'takeoff'; this.stateT = 0;
      this.game.hud.toast('Lift-off');
      this.game.research.log('ship_takeoff', {});
    }
  }

  tryLand(): boolean {
    if (this.state !== 'flying') return false;
    const g = this.game.phys.ground(this.pos.x, this.pos.z, this.pos.y, _g);
    if (this.speed < 90 && this.pos.y - Math.max(g.h, WATER_LEVEL) < 45 && g.h > WATER_LEVEL + 0.5 && g.normal.y > 0.9) {
      this.state = 'landing'; this.stateT = 0;
      this.game.hud.toast('Landing\u2026');
      return true;
    }
    this.game.hud.toast('Too fast or too high to land (slow down, < 45 m above flat ground)', '#ffb060');
    return false;
  }

  damage(n: number) {
    if (this.state === 'destroyed') return;
    this.lastHit = this.game.time;
    if (this.shields > 0) { this.shields -= n; if (this.shields < 0) { this.hull += this.shields; this.shields = 0; } }
    else this.hull -= n;
    if (this.occupied) this.game.hud.hurt();
    if (this.hull <= 0) this.destroy();
  }

  private destroy() {
    this.state = 'destroyed'; this.stateT = 0;
    this.game.fx.explosion(this.pos, 2);
    this.game.audio.explosion();
    this.group.visible = false;
    this.game.research.log('ship_destroyed', {});
    if (this.occupied) this.game.hud.toast('Ship destroyed \u2013 returning to the Skyport', '#ff6060');
  }

  // ---------------------------------------------------------------- physics
  fixed(h: number) {
    const game = this.game, inp = game.input;
    this.stateT += h;
    this.fireCD -= h; this.missileCD -= h;
    this.heat = Math.max(0, this.heat - (this.overheated ? 0.35 : 0.22) * h);
    if (this.overheated && this.heat < 0.25) this.overheated = false;
    if (game.time - this.lastHit > 4) this.shields = Math.min(100, this.shields + 12 * h);

    switch (this.state) {
      case 'destroyed':
        if (this.stateT > 3) { if (this.occupied) game.forceFoot(); this.resetHome(); }
        return;
      case 'landed':
        this.speed = 0;
        return;
      case 'takeoff': {
        this.pos.y += 7 * h;
        this.levelOut(h, 3);
        if (this.stateT > 3.5) { this.state = 'flying'; this.speed = 45; this.throttle = 0.35; }
        this.sync();
        return;
      }
      case 'landing': {
        this.speed = damp(this.speed, 0, 2, h);
        this.pos.addScaledVector(this.forward, this.speed * h);
        this.levelOut(h, 3);
        const g = game.phys.ground(this.pos.x, this.pos.z, this.pos.y + 1, _g);
        const target = g.h + 1.5;
        this.pos.y = Math.max(target, this.pos.y - Math.max(2, (this.pos.y - target) * 1.2) * h);
        if (this.pos.y <= target + 0.02 && this.speed < 2) { this.state = 'landed'; this.speed = 0; game.hud.toast('Landed \u2013 press F to exit'); game.research.log('ship_landed', {}); }
        this.sync();
        return;
      }
    }
    // ---- flying ----
    if (!this.occupied) { this.state = 'landing'; return; }
    const mv = inp.move();
    this.throttle = clamp(this.throttle + mv.y * 0.6 * h, 0, 1);
    this.boosting = (inp.down('ShiftLeft') || inp.padDown(10)) && this.boost > 0;
    if (this.boosting) this.boost = Math.max(0, this.boost - 28 * h); else this.boost = Math.min(100, this.boost + 9 * h);
    const target = this.boosting ? 210 : 35 + this.throttle * 105;
    this.speed = damp(this.speed, target, this.boosting ? 1.5 : 1.0, h);
    // rotation rates (local)
    const agility = clamp(1.25 - this.speed / 400, 0.7, 1.2);
    const pitchRate = this.stick.y * 1.7 * agility;
    const yawRate = -this.stick.x * 0.8 * agility;
    let rollRate = mv.x * 2.6;
    // auto-bank into turns, auto-level otherwise
    const fwd = this.forward, right = _v2.set(-1, 0, 0).applyQuaternion(this.q);
    const bank = Math.asin(clamp(-right.y, -1, 1));
    if (Math.abs(mv.x) < 0.05 && Math.abs(fwd.y) < 0.9) {
      const targetBank = clamp(this.stick.x * 1.1, -1.1, 1.1);
      rollRate += (targetBank - bank) * 3.0;
    }
    _q.setFromEuler(_e.set(pitchRate * h, yawRate * h, rollRate * h, 'XYZ'));
    this.q.multiply(_q).normalize();
    // coordinated turn: banked flight turns the nose around world up
    _q.setFromAxisAngle(UP, -bank * 0.75 * h * Math.min(1, this.speed / 60));
    this.q.premultiply(_q).normalize();
    this.roll = bank;
    this.pos.addScaledVector(this.forward, this.speed * h);
    if (this.pos.y > 1400) this.pos.y = 1400;
    const lim = 2600;
    if (Math.abs(this.pos.x) > lim || Math.abs(this.pos.z) > lim) {
      // soft boundary: turn back towards the island
      _v.set(-this.pos.x, 0, -this.pos.z).normalize();
      const look = new THREE.Matrix4().lookAt(new THREE.Vector3(), _v.negate(), UP);
      this.q.slerp(_q.setFromRotationMatrix(look), 1 - Math.exp(-1.5 * h));
      if (this.occupied && Math.random() < 0.01) game.hud.toast('Leaving the area \u2013 turning back', '#ffb060');
    }
    // crashes
    const floor = game.phys.floorAt(this.pos.x, this.pos.z);
    if (this.pos.y < floor + 1.8 || game.phys.insideOBB(this.pos, 1.0)) { this.hull = 0; this.destroy(); return; }
    // weapons
    if ((inp.mouseDown(0) || inp.pad.rt > 0.5) && this.fireCD <= 0 && !this.overheated) this.fireLaser();
    this.updateLock(h);
    this.sync();
  }

  private levelOut(h: number, rate: number) {
    const f = this.forward; f.y = 0;
    if (f.lengthSq() < 1e-4) f.set(0, 0, 1);
    f.normalize();
    _q.setFromAxisAngle(UP, Math.atan2(f.x, f.z));
    this.q.slerp(_q, 1 - Math.exp(-rate * h));
  }

  private fireLaser() {
    this.fireCD = 0.11;
    this.wing ^= 1;
    const side = this.wing ? 1 : -1;
    const muzzle = new THREE.Vector3(side * 3.9, 0.25, 1.6).applyQuaternion(this.q).add(this.pos);
    // converge on a point 250 m ahead (slight aim assist toward the lead marker if close)
    let aim = this.pos.clone().addScaledVector(this.forward, 250);
    const lead = this.game.enemies.leadPoint(this.pos, this.forward, 560 + this.speed);
    if (lead && lead.angle < 0.05) aim = lead.point;
    const dir = aim.sub(muzzle).normalize();
    this.game.bolts.fire(muzzle, dir.multiplyScalar(560 + this.speed), 'player', { color: 0x50ff70, damage: 10, life: 1.6, length: 5, width: 1.6 });
    this.heat += 0.055;
    if (this.heat >= 1) { this.overheated = true; this.heat = 1; this.game.hud.toast('Lasers overheated!', '#ff8040'); }
    this.game.audio.laser();
  }

  private updateLock(h: number) {
    const inp = this.game.input;
    const holding = inp.mouseDown(2) || inp.pad.lt > 0.5;
    if (holding && this.missileCD <= 0) {
      const cand = this.game.enemies.bestTarget(this.pos, this.forward, 1300, 0.18);
      if (cand && cand === this.lock.target) this.lock.t += h;
      else { this.lock.target = cand; this.lock.t = 0; }
    } else if (!holding) {
      if (this.lock.target && this.lock.t >= 1.0 && this.lock.target.alive) this.fireMissile(this.lock.target);
      this.lock.target = null; this.lock.t = 0;
    }
  }

  private fireMissile(t: Fighter) {
    this.missileCD = 3.5;
    const muzzle = new THREE.Vector3(0, -0.6, 2).applyQuaternion(this.q).add(this.pos);
    this.game.bolts.fire(muzzle, this.forward.multiplyScalar(this.speed + 120), 'player', { kind: 'missile', damage: 100, life: 7, homing: { target: t, turn: 2.8 } });
    this.game.hud.toast('Missile away');
    this.game.audio.missile();
  }

  sync() {
    this.group.position.copy(this.pos);
    this.group.quaternion.copy(this.q);
    const showGear = this.state === 'landed' || this.state === 'landing' || (this.state === 'takeoff' && this.stateT < 1.2);
    this.model.children.forEach((c) => { if (c.name === 'gear') c.visible = showGear; });
  }

  frame(dt: number) {
    const glow = this.boosting ? 0xffffff : this.state === 'landed' ? 0x334455 : 0x8fd0ff;
    for (const e of this.engines) {
      (e.material as THREE.MeshBasicMaterial).color.setHex(glow);
      e.scale.setScalar(this.boosting ? 1.4 : 1);
    }
    if (!this.occupied) return;
    const cam = this.game.cam;
    if (this.state === 'landed' || this.state === 'destroyed') {
      cam.mouseLook(this.game.input, this.game.time);
      cam.resetUp();
      cam.orbit(this.pos.clone().setY(this.pos.y + 1.5), 16, dt);
    } else {
      const fwd = this.forward, up = this.up;
      const fov = 70 + (this.boosting ? 12 : 0) + this.speed * 0.03;
      cam.camera.fov = damp(cam.camera.fov, fov, 4, dt);
      cam.camera.updateProjectionMatrix();
      cam.chase(this.pos, fwd, up, 14 + this.speed * 0.015, 3.6, 40, dt, 7);
    }
  }
}
