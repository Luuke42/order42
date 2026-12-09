import * as THREE from 'three';
import type { Game } from '../game';
import { clamp, damp } from '../core/math';
import { Surface } from '../world/terrain';
import { TRACK_WIDTH } from '../world/layout';

/**
 * GT3-style car: planar two-axle (bicycle) model with a Pacejka-like tyre curve,
 * longitudinal weight transfer, downforce, 6-speed sequential gearbox with rev limiter,
 * traction control / ABS and lap + sector timing. Clean-room simplified model; LibreCorsa's
 * AGPL-3.0 physics can later be ported for full fidelity.
 */
const M = 1300, IZ = 2100, A = 1.25, B = 1.35, L = A + B, HCG = 0.45, R = 0.34, G = 9.81;
const GEARS = [-3.0, 0, 3.1, 2.25, 1.75, 1.42, 1.19, 1.02]; // index 0 = R, 1 = N, 2.. = 1st..6th
const FINAL = 3.6, EFF = 0.88, IDLE = 1100, LIMIT = 8600;
const torqueAt = (rpm: number) => {
  const x = clamp(rpm, 1000, LIMIT);
  if (x < 6000) return 380 + (x - 1000) / 5000 * 180;
  return 560 - (x - 6000) / 2600 * 90;
};
const MU: Record<number, number> = { [Surface.Track]: 1.55, [Surface.Curb]: 1.35, [Surface.Road]: 1.45, [Surface.Paved]: 1.4, [Surface.Grass]: 0.75, [Surface.Sand]: 0.55, [Surface.Water]: 0.4 };
const tyre = (alpha: number) => Math.sin(1.9 * Math.atan(10 * Math.abs(alpha))) * Math.sign(alpha);

const _g = { h: 0, normal: new THREE.Vector3(), structure: false };
const _n = new THREE.Vector3();

export class Car {
  group = new THREE.Group();
  private chassis = new THREE.Group();
  private wheels: THREE.Object3D[] = [];
  private wheelSpin = 0;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3(); // horizontal world velocity (y unused)
  vy = 0;
  yaw = 0;
  yawRate = 0;
  steer = 0;
  throttle = 0;
  brake = 0;
  rpm = IDLE;
  gear = 1; // N
  auto = true;
  tc = true;
  occupied = false;
  airborne = false;
  private ax = 0;
  private shiftT = 0;
  private reverseHold = 0;
  private pitch = 0; private roll = 0;
  slip = 0;
  // timing
  lap = { active: false, start: 0, sector: 0, splits: [] as number[], last: 0, best: 0, valid: true, offT: 0, idx: -1, count: 0, delta: 0, bestSplits: [] as number[] };

  constructor(private game: Game, color: number, x: number, z: number, yaw: number, public name: string) {
    const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.4 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.6 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x1d2a36, roughness: 0.1, metalness: 0.8 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.55, 4.5), paint); body.position.y = 0.55;
    const nose = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.3, 0.9), paint); nose.position.set(0, 0.4, 2.45);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.45, 1.9), glass); cabin.position.set(0, 1.03, -0.2);
    const splitter = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.05, 0.4), dark); splitter.position.set(0, 0.22, 2.75);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.06, 0.4), dark); wing.position.set(0, 1.28, -2.05);
    const wl = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.45, 0.3), dark); wl.position.set(0.7, 1.05, -2.05);
    const wr = wl.clone(); wr.position.x = -0.7;
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.56, 4.52), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 })); stripe.position.y = 0.552;
    const lights = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 0.05), new THREE.MeshBasicMaterial({ color: 0xff2020 })); lights.position.set(0, 0.7, -2.26);
    this.chassis.add(body, nose, cabin, splitter, wing, wl, wr, stripe, lights);
    const tyreG = new THREE.CylinderGeometry(R, R, 0.3, 16).rotateZ(Math.PI / 2);
    const tyreM = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
    const rimM = new THREE.MeshStandardMaterial({ color: 0xb0b6bc, metalness: 0.9, roughness: 0.3 });
    for (const [x, z] of [[0.85, 1.4], [-0.85, 1.4], [0.85, -1.35], [-0.85, -1.35]]) {
      const pivot = new THREE.Group(); pivot.position.set(x, R, z);
      const w = new THREE.Mesh(tyreG, tyreM);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.6, R * 0.6, 0.31, 6).rotateZ(Math.PI / 2), rimM);
      w.add(rim);
      pivot.add(w);
      this.chassis.add(pivot);
      this.wheels.push(pivot);
    }
    this.group.add(this.chassis);
    this.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; } });
    game.scene.add(this.group);
    this.reset(x, z, yaw);
  }

  reset(x: number, z: number, yaw: number) {
    const g = this.game.phys.ground(x, z, 500, _g);
    this.pos.set(x, g.h, z);
    this.vel.set(0, 0, 0); this.vy = 0; this.yaw = yaw; this.yawRate = 0; this.steer = 0;
    this.gear = this.occupied ? 2 : 1;
    this.syncVisual(0);
  }

  get forward() { return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
  get speed() { return Math.hypot(this.vel.x, this.vel.z); }
  get gearLabel() { return this.gear === 0 ? 'R' : this.gear === 1 ? 'N' : String(this.gear - 1); }

  // ---------------------------------------------------------------- per-frame input
  pre() {
    const inp = this.game.input;
    if (inp.pressed('KeyE') || inp.padPressed(5)) this.shift(1);
    if (inp.pressed('KeyQ') || inp.padPressed(4)) this.shift(-1);
    if (inp.pressed('KeyT')) { this.auto = !this.auto; this.game.hud.toast(this.auto ? 'Automatic gearbox' : 'Manual gearbox (E/Q)'); }
    if (inp.pressed('KeyC')) { this.tc = !this.tc; this.game.hud.toast(this.tc ? 'Traction control ON' : 'Traction control OFF'); }
    if (inp.pressed('KeyR')) this.resetToTrack();
  }

  private shift(d: number) {
    const ng = clamp(this.gear + d, this.speed < 3 ? 0 : 1, GEARS.length - 1);
    if (ng !== this.gear) { this.gear = ng; this.shiftT = 0.08; }
  }

  private resetToTrack() {
    const t = this.game.terrain.track;
    let best = 1e9, bi = -1;
    t.forEach((s, i) => { const d = Math.hypot(s.x - this.pos.x, s.z - this.pos.z); if (d < best) { best = d; bi = i; } });
    if (best < 60) { const s = t[bi]; this.reset(s.x, s.z, Math.atan2(s.hx, s.hz)); }
    else this.reset(this.pos.x, this.pos.z, this.yaw);
    this.lap.valid = false;
  }

  // ---------------------------------------------------------------- fixed-step physics (called at 120 Hz, 2 substeps)
  fixed(h: number) {
    const sub = 2, dt = h / sub;
    const inp = this.game.input;
    const mv = this.occupied ? inp.move() : { x: 0, y: 0 };
    let thIn = Math.max(0, mv.y), brIn = this.occupied ? Math.max(0, -mv.y) : 1;
    if (this.occupied && inp.pad.connected) { thIn = Math.max(thIn, inp.pad.rt); brIn = Math.max(brIn, inp.pad.lt); }
    const hand = this.occupied && (inp.down('Space') || inp.padDown(1));
    // reverse logic: hold brake at standstill to engage R; in R the pedals swap
    const vLong0 = this.vel.x * Math.sin(this.yaw) + this.vel.z * Math.cos(this.yaw);
    if (this.occupied) {
      if (this.gear >= 1 && brIn > 0.5 && Math.abs(vLong0) < 0.6) { this.reverseHold += h; if (this.reverseHold > 0.35) { this.gear = 0; this.reverseHold = 0; } }
      else this.reverseHold = 0;
      if (this.gear === 0 && thIn > 0.5 && vLong0 > -0.6) this.gear = 2;
      if (this.gear === 1) this.gear = 2;
    }
    if (this.gear === 0) { const t = thIn; thIn = brIn; brIn = t; }
    this.throttle = damp(this.throttle, thIn, 10, h);
    this.brake = damp(this.brake, brIn, 14, h);
    for (let i = 0; i < sub; i++) this.step(dt, mv.x, hand);
  }

  private step(dt: number, steerIn: number, hand: boolean) {
    const phys = this.game.phys;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const fx = sy, fz = cy;      // forward
    const lx = cy, lz = -sy;     // left
    let vLong = this.vel.x * fx + this.vel.z * fz;
    let vLat = this.vel.x * lx + this.vel.z * lz;
    const v = Math.hypot(vLong, vLat);
    // steering (speed-sensitive lock)
    const maxSteer = 0.55 / (1 + v / 14);
    this.steer = damp(this.steer, -steerIn * maxSteer, 9, dt);
    const surf = this.game.terrain.surfaceAt(this.pos.x, this.pos.z);
    const mu = MU[surf] ?? 1.0;
    const offroad = surf === Surface.Grass || surf === Surface.Sand;
    // loads
    const df = 1.6 * v * v;
    const dW = clamp(M * this.ax * HCG / L, -4000, 4000);
    let fzF = M * G * B / L - dW + df * 0.45;
    let fzR = M * G * A / L + dW + df * 0.55;
    fzF = Math.max(200, fzF); fzR = Math.max(200, fzR);

    let fLong = 0, fLat = 0, torque = 0;
    // engine
    const ratio = GEARS[this.gear] * FINAL;
    const wheelRpm = Math.abs(vLong) / R * 60 / (Math.PI * 2);
    let engRpm = Math.max(IDLE, wheelRpm * Math.abs(ratio));
    if (this.gear !== 1 && engRpm < 3000 && this.throttle > 0.05) engRpm = Math.max(engRpm, 1800 + this.throttle * 3000); // clutch slip at launch
    if (this.gear === 1) engRpm = IDLE + this.throttle * 6000;
    this.rpm = damp(this.rpm, engRpm, 18, dt);
    this.shiftT -= dt;
    let drive = 0;
    if (this.gear !== 1 && this.shiftT <= 0 && this.rpm < LIMIT) drive = torqueAt(this.rpm) * this.throttle * ratio * EFF / R;
    if (this.auto && this.gear >= 2) {
      if (this.rpm > 8200 && this.gear < GEARS.length - 1) { this.gear++; this.shiftT = 0.08; }
      else if (this.rpm < 4000 && this.gear > 2) { this.gear--; this.shiftT = 0.05; }
    }
    // tyres
    const absV = Math.max(Math.abs(vLong), 1.5);
    const sgn = vLong >= 0 ? 1 : -1;
    const alphaF = Math.atan2(vLat + this.yawRate * A, absV) - this.steer * sgn;
    const alphaR = Math.atan2(vLat - this.yawRate * B, absV);
    let fyF = -mu * fzF * tyre(alphaF);
    let fyR = -mu * fzR * tyre(alphaR) * (hand ? 0.35 : 1);
    // longitudinal: brakes on both axles, drive on rear
    let brakeF = this.brake * 1.25 * M * G;
    if (hand) brakeF += 0.4 * M * G;
    const maxBrake = mu * (fzF + fzR) * 0.98; // ABS
    brakeF = Math.min(brakeF, maxBrake);
    const brakeForce = Math.abs(vLong) > 0.2 ? -Math.sign(vLong) * brakeF : -vLong * M * 2;
    const rearCap = Math.sqrt(Math.max(0, (mu * fzR) ** 2 - fyR * fyR));
    this.slip = 0;
    if (Math.abs(drive) > rearCap) {
      if (this.tc) drive = Math.sign(drive) * rearCap;
      else { this.slip = Math.min(1, (Math.abs(drive) - rearCap) / rearCap); drive = Math.sign(drive) * rearCap * 0.85; fyR *= 0.45; }
    }
    if (this.airborne) { fyF = 0; fyR = 0; drive = 0; }
    fLong += drive + (this.airborne ? 0 : brakeForce) - fyF * Math.sin(this.steer);
    fLat += fyF * Math.cos(this.steer) + fyR;
    torque += A * fyF * Math.cos(this.steer) - B * fyR;
    // resistances
    const drag = 0.55 * v;
    fLong -= drag * vLong + (offroad ? 160 : 14) * vLong;
    fLat -= drag * vLat;
    // slope
    if (!this.airborne) {
      const hf = phys.ground(this.pos.x + fx * 1.4, this.pos.z + fz * 1.4, this.pos.y + 1.5, _g).h;
      const hr = phys.ground(this.pos.x - fx * 1.4, this.pos.z - fz * 1.4, this.pos.y + 1.5, _g).h;
      fLong -= M * G * clamp((hf - hr) / 2.8, -0.6, 0.6);
    }
    this.ax = damp(this.ax, fLong / M, 8, dt);
    this.vel.x += ((fx * fLong + lx * fLat) / M) * dt;
    this.vel.z += ((fz * fLong + lz * fLat) / M) * dt;
    this.yawRate += (torque / IZ) * dt;
    // low speed: blend to kinematic steering to avoid jitter
    vLong = this.vel.x * fx + this.vel.z * fz;
    if (Math.abs(vLong) < 4 && !this.airborne) {
      const kin = vLong * Math.tan(this.steer) / L;
      this.yawRate = damp(this.yawRate, kin, 10 * (1 - Math.abs(vLong) / 4) + 2, dt);
    }
    if (this.airborne) this.yawRate *= Math.exp(-0.5 * dt);
    if (v < 0.25 && this.throttle < 0.05) { this.vel.set(0, 0, 0); this.yawRate = 0; }
    this.yaw += this.yawRate * dt;
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    // vertical
    const prevY = this.pos.y;
    const g = phys.ground(this.pos.x, this.pos.z, this.pos.y + 1.2, _g);
    this.vy -= G * dt;
    this.pos.y += this.vy * dt;
    if (!this.airborne && this.pos.y - g.h < 0.3 + v * dt * 0.5) {
      this.vy = clamp((g.h - prevY) / dt, -30, 30);
      this.pos.y = g.h;
    } else if (this.pos.y <= g.h) {
      this.pos.y = g.h; this.vy = 0; this.airborne = false;
    } else this.airborne = true;
    if (!this.airborne && this.pos.y < g.h + 0.01) this.airborne = false;
    // walls
    if (phys.pushOut(this.pos, 1.7, 1.3, 0.45, _n)) {
      const vn = this.vel.x * _n.x + this.vel.z * _n.z;
      if (vn < 0) {
        this.vel.x -= 1.35 * vn * _n.x; this.vel.z -= 1.35 * vn * _n.z;
        this.yawRate *= 0.5;
        if (vn < -8) { this.game.fx.burst(this.pos.clone().setY(this.pos.y + 0.6), 0xffd080, 25, 6); this.game.audio.hit(); }
      }
    }
    if (this.game.terrain.heightAt(this.pos.x, this.pos.z) < -1.2) { this.vel.multiplyScalar(Math.exp(-3 * dt)); }
    this.pos.x = clamp(this.pos.x, -1350, 1350); this.pos.z = clamp(this.pos.z, -1350, 1350);
    this.timing(dt);
  }

  // ---------------------------------------------------------------- lap timing
  private timing(dt: number) {
    if (!this.occupied) return;
    const T = this.game.terrain, track = T.track, n = track.length;
    const lap = this.lap;
    // windowed nearest-sample search
    let best = 1e9, bi = lap.idx;
    const scan = (i: number) => { const s = track[(i + n) % n]; const d = (s.x - this.pos.x) ** 2 + (s.z - this.pos.z) ** 2; if (d < best) { best = d; bi = (i + n) % n; } };
    if (lap.idx < 0) for (let i = 0; i < n; i++) scan(i);
    else for (let k = -25; k <= 25; k++) scan(lap.idx + k);
    if (Math.sqrt(best) > 60) { lap.idx = -1; lap.active = false; return; }
    const start = this.game.world.trackStart;
    const rel = (i: number) => (i - start + n) % n;
    const prev = lap.idx;
    lap.idx = bi;
    if (prev < 0) return;
    const r0 = rel(prev), r1 = rel(bi);
    const now = this.game.time;
    // track limits
    const surf = T.surfaceAt(this.pos.x, this.pos.z);
    if (surf !== Surface.Track && surf !== Surface.Curb && Math.sqrt(best) > TRACK_WIDTH / 2 + 1) {
      lap.offT += dt;
      if (lap.offT > 0.5 && lap.valid && lap.active) { lap.valid = false; this.game.hud.toast('Track limits \u2013 lap invalidated', '#ff6060'); this.game.research.log('track_limits', { lap: lap.count }); }
    } else lap.offT = 0;
    // crossing start/finish forwards
    if (r0 > n - 40 && r1 < 40) {
      if (lap.active && lap.sector >= 2) {
        const t = now - lap.start;
        lap.last = t; lap.count++;
        const isBest = lap.valid && (lap.best === 0 || t < lap.best);
        if (isBest) { lap.best = t; lap.bestSplits = [...lap.splits, t]; }
        this.game.hud.toast(`Lap ${lap.count}: ${fmt(t)}${lap.valid ? '' : ' (invalid)'}${isBest ? ' \u2013 best!' : ''}`, isBest ? '#b06cff' : '#ffffff');
        this.game.research.log('lap_complete', { time: t, valid: lap.valid, lap: lap.count });
      }
      lap.active = true; lap.start = now; lap.sector = 0; lap.splits = []; lap.valid = true;
    } else if (lap.active) {
      for (const [s, si] of [[Math.floor(n / 3), 0], [Math.floor((2 * n) / 3), 1]] as [number, number][]) {
        if (lap.sector === si && r0 < s && r1 >= s && r1 - r0 < 40) {
          const t = now - lap.start;
          lap.splits.push(t); lap.sector++;
          const ref = lap.bestSplits[si];
          lap.delta = ref ? t - ref : 0;
        }
      }
    }
  }

  // ---------------------------------------------------------------- visuals
  syncVisual(dt: number) {
    const phys = this.game.phys;
    this.group.position.copy(this.pos);
    this.group.rotation.set(0, this.yaw, 0);
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const lx = Math.cos(this.yaw), lz = -Math.sin(this.yaw);
    if (!this.airborne) {
      const y0 = this.pos.y + 1.5;
      const hF = phys.ground(this.pos.x + fx * 1.4, this.pos.z + fz * 1.4, y0, _g).h;
      const hB = phys.ground(this.pos.x - fx * 1.4, this.pos.z - fz * 1.4, y0, _g).h;
      const hL = phys.ground(this.pos.x + lx * 0.85, this.pos.z + lz * 0.85, y0, _g).h;
      const hR = phys.ground(this.pos.x - lx * 0.85, this.pos.z - lz * 0.85, y0, _g).h;
      const tp = -Math.atan2(hF - hB, 2.8) + clamp(this.ax * 0.004, -0.03, 0.03);
      const tr = Math.atan2(hL - hR, 1.7);
      this.pitch = dt > 0 ? damp(this.pitch, tp, 12, dt) : tp;
      this.roll = dt > 0 ? damp(this.roll, tr, 12, dt) : tr;
    }
    this.chassis.rotation.set(this.pitch, 0, this.roll);
    const vLong = this.vel.x * fx + this.vel.z * fz;
    this.wheelSpin += (vLong / R) * dt;
    this.wheels.forEach((w, i) => {
      w.rotation.set(0, i < 2 ? this.steer : 0, 0);
      w.children[0].rotation.x = this.wheelSpin;
    });
    // tyre smoke when sliding
    const vLat = this.vel.x * lx + this.vel.z * lz;
    if (!this.airborne && (Math.abs(vLat) > 4 || this.slip > 0.3) && Math.random() < 0.5) {
      this.game.fx.burst(new THREE.Vector3(this.pos.x - fx * 1.4, this.pos.y + 0.3, this.pos.z - fz * 1.4), 0x999999, 2, 1.5, { life: 1.2, gravity: -0.5, drag: 1 });
    }
  }
}

export const fmt = (t: number) => {
  if (!t) return '--:--.---';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
};
