import * as THREE from 'three';
import type { Game } from '../game';
import { Humanoid } from '../entities/humanoid';
import { clamp, dampAngle, segSegDist, wrapAngle } from '../core/math';
import { bladePose, poseArmsToSaber, STANCES, Swing, swingFromInput } from '../combat/saber';
import { WATER_LEVEL } from '../world/terrain';

export type Mode = 'foot' | 'skate' | 'car' | 'ship';

const _g = { h: 0, normal: new THREE.Vector3(), structure: false };
const _n = new THREE.Vector3();
const _h = new THREE.Vector3(), _d = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3();

/** The humanoid avatar plus on-foot movement and energy-blade combat. */
export class Player {
  mode: Mode = 'foot';
  humanoid = new Humanoid();
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = Math.PI;
  grounded = true;
  swimming = false;
  health = 100;
  force = 100;
  lastHurt = -99;
  dead = false;
  deadT = 0;
  respawnPoint = new THREE.Vector3();

  // blade combat
  stance = 1;
  swing: Swing | null = null;
  private chain = 0;
  private recoverT = 0;
  private queued = false;
  blockHeld = false;
  private autoBlock = 0; // visual block pose 0..1
  private spinCD = 0;
  private pushCD = 0;
  private jumpQueued = false;
  private bladeActive = false;
  readonly bladeA = new THREE.Vector3();
  readonly bladeB = new THREE.Vector3();

  constructor(private game: Game) {
    game.scene.add(this.humanoid.root);
    game.scene.add(this.humanoid.saber.trail);
  }

  get saberOn() { return this.humanoid.saber.on; }
  get forward() { return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }

  place(x: number, z: number, yaw: number) {
    const g = this.game.phys.ground(x, z, 500, _g);
    this.pos.set(x, Math.max(g.h, WATER_LEVEL - 1.4), z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.game.cam.yaw = yaw;
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3) {
    a.copy(this.pos).y += 0.25;
    b.copy(this.pos).y += 1.6;
  }

  /** Whether the player would block an attack coming from `from`. */
  isBlocking(from: THREE.Vector3): boolean {
    if (this.mode !== 'foot' || this.dead || !this.saberOn || this.humanoid.saber.extended < 0.9) return false;
    if (this.swing && this.swing.kind !== 'normal') return false;
    if (this.swing && this.swing.t / this.swing.dur < 0.85) return false;
    _d.copy(from).sub(this.pos); _d.y = 0; _d.normalize();
    const c = _d.dot(this.forward);
    return c > (this.blockHeld ? -0.35 : 0.25);
  }

  onBlocked() { this.autoBlock = 1; }

  takeDamage(n: number) {
    if (this.dead) return;
    this.health -= n;
    this.lastHurt = this.game.time;
    this.game.hud.hurt();
    if (this.health <= 0) {
      this.health = 0;
      this.dead = true;
      this.deadT = 3;
      this.swing = null;
      this.game.research.log('player_down', { mode: this.mode });
      if (this.mode !== 'foot') this.game.forceFoot();
    }
  }

  // ------------------------------------------------------------------ per-frame input
  footPre(dt: number) {
    const inp = this.game.input;
    const sab = this.humanoid.saber;
    if (this.dead) return;
    if (inp.pressed('KeyQ') || inp.padPressed(4)) {
      sab.on = !sab.on;
      this.game.hud.toast(sab.on ? 'Blade ignited' : 'Blade holstered');
      this.game.research.log('blade_toggle', { on: sab.on });
    }
    if (sab.on && (inp.pressed('KeyE') || inp.padPressed(5))) {
      this.stance = (this.stance + 1) % 3;
      this.game.hud.toast(`${STANCES[this.stance].name} stance`, STANCES[this.stance].color);
    }
    if (inp.pressed('KeyG') || inp.padPressed(1)) this.forcePush();
    if (inp.pressed('Space') || inp.padPressed(0)) this.jumpQueued = true;
    this.blockHeld = sab.on && (inp.mouseDown(2) || inp.pad.lt > 0.5);
    const attack = inp.mousePressed(0) || inp.padPressed(2);
    if (attack) {
      if (!sab.on) { sab.on = true; }
      else if ((inp.mouseDown(2) || inp.mousePressed(2)) && this.spinCD <= 0 && this.force >= 25 && !this.swing) this.startSwing('spin');
      else if (this.swing) this.queued = true;
      else if (this.recoverT <= 0) this.startSwing('normal');
    }
    // chained attacks while holding the button in fast stance
    if (sab.on && !this.swing && this.recoverT <= 0 && inp.mouseDown(0) && this.chain > 0 && this.chain < STANCES[this.stance].chain) this.startSwing('normal');
  }

  private startSwing(kind: 'normal' | 'spin' | 'dfa') {
    const st = STANCES[this.stance];
    const mv = this.game.input.move();
    if (kind === 'normal' && this.stance === 2 && !this.grounded && mv.y > 0 && this.vel.y > 0) kind = 'dfa';
    if (kind === 'spin') {
      this.force -= 25; this.spinCD = 3;
      this.swing = { u: new THREE.Vector3(), t: 0, dur: 0.6, dmg: 35, kind, hit: new Set(), chain: 0, name: 'spin attack' };
    } else if (kind === 'dfa') {
      this.swing = { u: new THREE.Vector3(0, -1, 0), t: 0, dur: 0.6, dmg: 70, kind, hit: new Set(), chain: 0, name: 'death from above' };
      this.vel.y = Math.max(this.vel.y, 7);
    } else {
      const { u, name } = swingFromInput(mv.x, mv.y, this.chain);
      this.swing = { u, t: 0, dur: st.dur, dmg: st.dmg, kind, hit: new Set(), chain: this.chain, name };
      this.chain++;
    }
    this.queued = false;
    this.game.research.log('blade_attack', { kind, stance: st.name, dir: this.swing.name });
  }

  private forcePush() {
    if (this.pushCD > 0 || this.force < 30) return;
    this.force -= 30; this.pushCD = 1.5;
    const f = this.forward;
    const chest = this.pos.clone().add(new THREE.Vector3(0, 1.2, 0));
    this.game.fx.burst(chest.clone().addScaledVector(f, 1.5), 0x9fd8ff, 40, 10, { life: 0.4, gravity: 0 });
    let n = 0;
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      _d.copy(e.pos).sub(this.pos); const dist = _d.length(); _d.y = 0; _d.normalize();
      if (dist < 11 && _d.dot(f) > 0.6) { e.knockback(_d.clone().multiplyScalar(16).setY(5)); n++; }
    }
    for (const b of this.game.bolts.list) {
      if (!b.active || b.team !== 'enemy') continue;
      _d.copy(b.pos).sub(chest); const dist = _d.length(); _d.normalize();
      if (dist < 12 && _d.dot(f) > 0.4) { b.vel.reflect(_d).multiplyScalar(1.1); b.team = 'player'; b.deflected = true; }
    }
    this.game.research.log('force_push', { affected: n });
  }

  // ------------------------------------------------------------------ fixed-step physics
  footFixed(h: number) {
    const game = this.game, inp = game.input, phys = game.phys;
    if (this.dead) {
      this.deadT -= h;
      this.vel.x *= 0.9; this.vel.z *= 0.9;
      if (this.deadT <= 0) this.respawn();
      return;
    }
    this.spinCD -= h; this.pushCD -= h; this.recoverT -= h;
    this.force = Math.min(100, this.force + 10 * h);
    if (game.time - this.lastHurt > 5) this.health = Math.min(100, this.health + 5 * h);

    const mv = inp.move();
    const camYaw = game.cam.yaw;
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
    let wx = fx * mv.y + rx * mv.x, wz = fz * mv.y + rz * mv.x;
    const ml = Math.hypot(wx, wz);
    if (ml > 1) { wx /= ml; wz /= ml; }
    const sprint = inp.down('ShiftLeft') || inp.padDown(10);
    let speed = sprint ? 8.5 : 5.2;
    if (this.saberOn) speed = sprint ? 7 : 4.6;
    if (this.swing) speed *= this.swing.kind === 'spin' ? 0.5 : STANCES[this.stance].moveMul;
    if (this.blockHeld) speed *= 0.55;
    if (this.swimming) speed = 2.6;
    const tx = wx * speed, tz = wz * speed;
    const acc = this.grounded || this.swimming ? 45 : 8;
    const dvx = tx - this.vel.x, dvz = tz - this.vel.z;
    const dl = Math.hypot(dvx, dvz), maxD = acc * h;
    if (dl > maxD) { this.vel.x += (dvx / dl) * maxD; this.vel.z += (dvz / dl) * maxD; }
    else { this.vel.x = tx; this.vel.z = tz; }

    // facing: strafe-locked to camera while the blade is lit (JKA style)
    if (this.saberOn) this.yaw = dampAngle(this.yaw, camYaw, 18, h);
    else if (ml > 0.1) this.yaw = dampAngle(this.yaw, Math.atan2(wx, wz), 12, h);

    if (this.jumpQueued) {
      if (this.grounded && !this.swimming) { this.vel.y = 6.2; this.grounded = false; }
      this.jumpQueued = false;
    }
    this.vel.y -= 18 * h;

    const oldX = this.pos.x, oldZ = this.pos.z, oldY = this.pos.y;
    this.pos.addScaledVector(this.vel, h);
    phys.pushOut(this.pos, 0.35, 1.7, 0.55);
    // ground
    const g = phys.ground(this.pos.x, this.pos.z, oldY + 0.65, _g);
    if (this.grounded && g.h > oldY + 0.6) {
      // too high to step: block horizontal movement
      this.pos.x = oldX; this.pos.z = oldZ;
    } else if (g.structure && g.normal.y < 0.55 && g.h > oldY + 0.05 && this.grounded) {
      this.pos.x = oldX; this.pos.z = oldZ; // too steep
    }
    const g2 = phys.ground(this.pos.x, this.pos.z, Math.max(oldY, this.pos.y) + 0.65, _g);
    const snap = this.grounded ? 0.35 : 0;
    if (this.pos.y <= g2.h + snap && this.vel.y <= 0.01) {
      if (!this.grounded && this.swing?.kind === 'dfa') this.dfaImpact();
      this.pos.y = g2.h; this.vel.y = 0; this.grounded = true;
    } else this.grounded = false;
    // water
    this.swimming = false;
    if (g2.h < WATER_LEVEL - 1.4 && this.pos.y < WATER_LEVEL - 1.4) {
      this.pos.y = WATER_LEVEL - 1.4; this.vel.y = Math.max(0, this.vel.y); this.swimming = true; this.grounded = false;
    }
    this.clampWorld();

    // swing progression
    if (this.swing) {
      this.swing.t += h;
      const done = this.swing.kind === 'dfa' ? this.grounded && this.swing.t > 0.25 : this.swing.t >= this.swing.dur;
      if (done) {
        const st = STANCES[this.stance];
        const kind = this.swing.kind;
        this.swing = null;
        if (kind === 'normal' && this.queued && this.chain < st.chain) this.startSwing('normal');
        else { this.chain = 0; this.recoverT = st.recover; this.queued = false; }
      }
    } else if (this.recoverT < -0.4) this.chain = 0;

    this.updateBladeHits();
  }

  private dfaImpact() {
    const p = this.pos.clone();
    this.game.fx.burst(p.clone().setY(p.y + 0.2), 0xffe0a0, 60, 9, { life: 0.6 });
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      const d = e.pos.distanceTo(p);
      if (d < 3.5) { e.damage(60, this.pos); _d.copy(e.pos).sub(p).setY(0).normalize(); e.knockback(_d.multiplyScalar(8).setY(4)); }
    }
  }

  private updateBladeHits() {
    const sab = this.humanoid.saber;
    this.bladeActive = bladePose(this.swing, this.stance, Math.max(this.blockHeld ? 1 : 0, this.autoBlock), _h, _d);
    // local -> world
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    this.bladeA.set(this.pos.x + _h.x * c + _h.z * s, this.pos.y + _h.y, this.pos.z - _h.x * s + _h.z * c);
    const dx = _d.x * c + _d.z * s, dz = -_d.x * s + _d.z * c;
    this.bladeB.set(this.bladeA.x + dx * sab.length, this.bladeA.y + _d.y * sab.length, this.bladeA.z + dz * sab.length);
    if (!this.swing || !this.bladeActive || !sab.on) return;
    for (const e of this.game.enemies.ground) {
      if (!e.alive || this.swing.hit.has(e)) continue;
      if (e.pos.distanceToSquared(this.pos) > 16) continue;
      e.capsule(_a, _b);
      if (segSegDist(this.bladeA, this.bladeB, _a, _b) < e.radius + 0.06) {
        this.swing.hit.add(e);
        const mid = _a.clone().lerp(_b, 0.55);
        if (e.tryBlock(this.pos, STANCES[this.stance].blockBreak)) {
          this.game.fx.burst(mid, 0xfff2b0, 30, 7, { life: 0.35 });
          this.game.fx.flash(mid, 0xffffff, 0.6, 0.12);
          this.game.audio.clash();
          if (this.swing.kind === 'normal') { this.swing = null; this.recoverT = 0.25; this.chain = 0; }
          return;
        }
        e.damage(this.swing.dmg, this.pos);
        this.game.fx.burst(mid, 0xffa060, 18, 5, { life: 0.4 });
        this.game.audio.hit();
      }
    }
  }

  private respawn() {
    this.dead = false;
    this.health = 100; this.force = 100;
    this.humanoid.root.rotation.set(0, 0, 0);
    this.place(this.respawnPoint.x, this.respawnPoint.z, this.yaw);
  }

  clampWorld() {
    const lim = 1350;
    this.pos.x = clamp(this.pos.x, -lim, lim);
    this.pos.z = clamp(this.pos.z, -lim, lim);
  }

  // ------------------------------------------------------------------ render-rate visuals
  footFrame(dt: number) {
    const hm = this.humanoid, sab = hm.saber;
    hm.root.visible = true;
    hm.root.position.copy(this.pos);
    hm.root.rotation.set(0, this.yaw, 0);
    if (this.dead) {
      hm.body.rotation.x = Math.min(Math.PI / 2, hm.body.rotation.x + dt * 4);
      hm.body.position.y = 0.15;
      sab.on = false;
      sab.update(dt, true, false);
      return;
    }
    const horiz = Math.hypot(this.vel.x, this.vel.z);
    this.autoBlock = Math.max(0, this.autoBlock - dt * 3);
    const armed = sab.on || sab.extended > 0;
    hm.locomotion(horiz, dt, this.grounded || this.swimming, { l: !(armed && (this.stance > 0 || this.swing)), r: !armed });
    if (this.swimming) { hm.body.rotation.x = 1.2; hm.body.position.y = 0.6; }
    if (armed) {
      bladePose(this.swing, this.stance, Math.max(this.blockHeld ? 1 : 0, this.autoBlock), _h, _d);
      sab.pose(_h, _d);
      poseArmsToSaber(hm, this.stance > 0 || !!this.swing);
      // twist the body into swings a little
      if (this.swing) hm.body.rotation.y = wrapAngle(Math.atan2(_d.x, _d.z)) * 0.25;
      else hm.body.rotation.y = 0;
    } else hm.body.rotation.y = 0;
    sab.update(dt, armed, !!this.swing && this.bladeActive);
  }
}
