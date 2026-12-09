import * as THREE from 'three';
import type { Game } from '../game';
import { Avatar } from '../entities/avatar';
import { PAD } from '../core/input';
import { clamp, dampAngle, segSegDist } from '../core/math';
import { bladePose, poseAvatarToSaber, STANCES, Swing, swingFromInput } from '../combat/saber';
import { WATER_LEVEL } from '../world/terrain';
import type { GroundEnemy } from '../ai/enemies';

export type Mode = 'foot' | 'skate' | 'car' | 'ship' | 'hover';

const _g = { h: 0, normal: new THREE.Vector3(), structure: false };
const _h = new THREE.Vector3(), _d = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3();

/** Humanoid player avatar + on-foot movement + Jedi Academy-style energy-blade combat. */
export class Player {
  mode: Mode = 'foot';
  avatar: Avatar;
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

  // combat
  stance = 1;
  swing: Swing | null = null;
  lockTarget: GroundEnemy | null = null;
  private chain = 0;
  private recoverT = 0;
  private queued = false;
  blockHeld = false;
  private blockStartTime = -99;
  private autoBlock = 0;
  private spinCD = 0;
  private pushCD = 0;
  private rollT = 0;
  private rollCD = 0;
  private rollDir = new THREE.Vector3();
  private jumpQueued = false;
  private bladeActive = false;
  private lastTwistYaw = 0;
  private lastTwistPitch = 0;
  readonly bladeA = new THREE.Vector3();
  readonly bladeB = new THREE.Vector3();

  constructor(private game: Game) {
    this.avatar = new Avatar({ main: 0xdce3ec, joints: 0x2a4d7c, blade: 0x4fd8ff, bladeLight: true });
    game.scene.add(this.avatar.root);
    game.scene.add(this.avatar.saber.trail);
  }

  /** Backward-compatible alias for any callers referencing `.humanoid`. */
  get humanoid() { return this.avatar; }
  get saberOn() { return this.avatar.saber.on; }
  get forward() { return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
  get isRolling() { return this.rollT > 0; }

  place(x: number, z: number, yaw: number) {
    const g = this.game.phys.ground(x, z, 500, _g);
    this.pos.set(x, Math.max(g.h, WATER_LEVEL - 1.4), z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.game.cam.yaw = yaw;
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3) {
    a.copy(this.pos).y += 0.25;
    b.copy(this.pos).y += 1.65;
  }

  /** True if the player blocks an incoming melee/ranged attack from `from`. */
  isBlocking(from: THREE.Vector3): boolean {
    if (this.mode !== 'foot' || this.dead || this.isRolling || !this.saberOn || this.avatar.saber.extended < 0.85) return false;
    if (this.swing && this.swing.kind !== 'normal') return false;
    if (this.swing && this.swing.t / this.swing.dur < 0.78) return false;
    _d.copy(from).sub(this.pos); _d.y = 0;
    if (_d.lengthSq() < 1e-6) return true;
    _d.normalize();
    const c = _d.dot(this.forward);
    return c > (this.blockHeld ? -0.4 : 0.2);
  }

  /** Perfect parry window: manual block tapped within 0.24 s of impact. */
  isPerfectParry(): boolean {
    return this.blockHeld && (this.game.time - this.blockStartTime) < 0.24;
  }

  onBlocked(perfect = false) {
    this.autoBlock = 1;
    if (perfect) {
      this.force = Math.min(100, this.force + 22);
      this.game.hitStop(0.055);
      this.game.cam.shake(0.45);
      this.game.input.rumble(140, 0.7, 0.8);
      this.game.hud.toast('PERFECT PARRY!', '#7fffff');
    } else {
      this.game.hitStop(0.03);
      this.game.cam.shake(0.22);
      this.game.input.rumble(80, 0.4, 0.4);
    }
  }

  takeDamage(n: number) {
    if (this.dead || this.isRolling) return;
    this.health -= n;
    this.lastHurt = this.game.time;
    this.game.hud.hurt();
    this.game.cam.shake(0.35);
    this.game.input.rumble(130, 0.5, 0.75);
    if (this.health <= 0) {
      this.health = 0;
      this.dead = true;
      this.deadT = 3.0;
      this.swing = null;
      this.lockTarget = null;
      this.avatar.oneShot('Death01', { hold: true });
      this.game.research.log('player_down', { mode: this.mode });
      if (this.mode !== 'foot') this.game.forceFoot();
    } else {
      this.avatar.oneShot('Hit_Chest', { timeScale: 1.25 });
    }
  }

  private toggleLockOn() {
    if (this.lockTarget && this.lockTarget.alive) {
      this.lockTarget = null;
      return;
    }
    let best: GroundEnemy | null = null, bestD = 26;
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      const d = e.pos.distanceTo(this.pos);
      if (d < bestD) { bestD = d; best = e; }
    }
    this.lockTarget = best;
    if (best) this.game.hud.toast('Locked onto target', '#ffd84f');
  }

  // ------------------------------------------------------------------ per-frame input
  footPre(_dt: number) {
    const inp = this.game.input;
    const sab = this.avatar.saber;
    if (this.dead) return;

    if (this.lockTarget && (!this.lockTarget.alive || this.lockTarget.pos.distanceTo(this.pos) > 34)) {
      this.lockTarget = null;
    }

    // Ignite / holster blade: Q or D-pad Right
    if (inp.pressed('KeyQ') || inp.padPressed(PAD.RIGHT)) {
      sab.on = !sab.on;
      this.game.audio.ignite(sab.on);
      this.game.input.rumble(70, 0.25, 0.2);
      this.game.hud.toast(sab.on ? `Blade ignited (${STANCES[this.stance].name})` : 'Blade holstered', sab.on ? STANCES[this.stance].color : '#ffffff');
      this.game.research.log('blade_toggle', { on: sab.on });
    }

    // Cycle stance: E or LB (when blade lit)
    if (sab.on && (inp.pressed('KeyE') || inp.padPressed(PAD.LB))) {
      this.stance = (this.stance + 1) % STANCES.length;
      this.game.hud.toast(`${STANCES[this.stance].name} stance`, STANCES[this.stance].color);
    }

    // Lock-on: Tab or R3
    if (inp.pressed('Tab') || inp.padPressed(PAD.R3)) {
      this.toggleLockOn();
    }

    // Force push: G or RB (or B when standing still / not rolling)
    const mv = inp.move();
    const moving = Math.hypot(mv.x, mv.y) > 0.25;
    if (inp.pressed('KeyG') || inp.padPressed(PAD.RB)) {
      this.forcePush();
    }

    // Dodge roll: KeyC / AltLeft or B on gamepad while moving
    if ((inp.pressed('KeyC') || inp.pressed('AltLeft') || (inp.padPressed(PAD.B) && moving)) && this.grounded && !this.swimming && this.rollCD <= 0 && !this.isRolling) {
      this.startRoll(mv.x, mv.y);
    } else if (inp.padPressed(PAD.B) && !moving) {
      this.forcePush();
    }

    if (inp.pressed('Space') || inp.padPressed(PAD.A)) this.jumpQueued = true;

    const prevBlock = this.blockHeld;
    this.blockHeld = sab.on && (inp.mouseDown(2) || inp.pad.lt > 0.45);
    if (this.blockHeld && !prevBlock) this.blockStartTime = this.game.time;

    const attackPressed = inp.mousePressed(0) || inp.padPressed(PAD.X) || inp.rtPressed(0.45);
    const attackHeld = inp.mouseDown(0) || inp.padDown(PAD.X) || inp.pad.rt > 0.45;
    const spinCombo = (inp.mouseDown(2) || inp.mousePressed(2) || inp.pad.lt > 0.45 || inp.padDown(PAD.LB));

    if (attackPressed && !this.isRolling) {
      if (!sab.on) {
        sab.on = true;
        this.game.audio.ignite(true);
      } else if (spinCombo && this.spinCD <= 0 && this.force >= 25 && !this.swing) {
        this.startSwing('spin');
      } else if (this.swing) {
        this.queued = true;
      } else if (this.recoverT <= 0) {
        this.startSwing('normal');
      }
    }

    // Hold-to-chain in Fast/Medium stance
    if (sab.on && !this.swing && !this.isRolling && this.recoverT <= 0 && attackHeld && this.chain > 0 && this.chain < STANCES[this.stance].chain) {
      this.startSwing('normal');
    }
  }

  private startRoll(mx: number, my: number) {
    const camYaw = this.game.cam.yaw;
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
    let wx = fx * my + rx * mx, wz = fz * my + rz * mx;
    const l = Math.hypot(wx, wz);
    if (l > 0.01) { wx /= l; wz /= l; } else { wx = Math.sin(this.yaw); wz = Math.cos(this.yaw); }
    this.rollDir.set(wx, 0, wz);
    this.yaw = Math.atan2(wx, wz);
    this.rollT = 0.46;
    this.rollCD = 0.85;
    this.swing = null;
    this.avatar.oneShot('Roll', { timeScale: 2.2 });
    this.game.input.rumble(60, 0.25, 0.2);
  }

  private startSwing(kind: 'normal' | 'spin' | 'dfa') {
    const st = STANCES[this.stance];
    const mv = this.game.input.move();
    if (kind === 'normal' && this.stance === 2 && !this.grounded && mv.y > 0.25 && this.vel.y > -2) kind = 'dfa';
    if (kind === 'spin') {
      this.force -= 25; this.spinCD = 2.6;
      this.swing = { u: new THREE.Vector3(), t: 0, dur: 0.56, dmg: 38, kind, hit: new Set(), chain: 0, name: 'spin attack', lungeDone: false, whooshed: false };
    } else if (kind === 'dfa') {
      this.swing = { u: new THREE.Vector3(0, -1, 0), t: 0, dur: 0.62, dmg: 75, kind, hit: new Set(), chain: 0, name: 'death from above', lungeDone: false, whooshed: false };
      this.vel.y = Math.max(this.vel.y, 7.6);
    } else {
      const { u, name } = swingFromInput(mv.x, mv.y, this.chain);
      this.swing = { u, t: 0, dur: st.dur, dmg: st.dmg, kind, hit: new Set(), chain: this.chain, name, lungeDone: false, whooshed: false };
      this.chain++;
    }
    this.queued = false;
    this.game.research.log('blade_attack', { kind, stance: st.name, dir: this.swing.name });
  }

  private forcePush() {
    if (this.pushCD > 0 || this.force < 28) return;
    this.force -= 28; this.pushCD = 1.4;
    const f = this.forward;
    const chest = this.pos.clone().add(new THREE.Vector3(0, 1.25, 0));
    this.game.fx.burst(chest.clone().addScaledVector(f, 1.5), 0x9fd8ff, 55, 13, { life: 0.45, gravity: 0 });
    this.game.fx.flash(chest.clone().addScaledVector(f, 1.1), 0x8ad8ff, 1.4, 0.22);
    this.game.audio.forcePush();
    this.game.cam.shake(0.28);
    this.game.input.rumble(140, 0.5, 0.7);
    this.avatar.oneShot('Spell_Simple_Shoot', { timeScale: 1.8 });
    let n = 0;
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      _d.copy(e.pos).sub(this.pos); const dist = _d.length(); _d.y = 0; _d.normalize();
      if (dist < 12.5 && _d.dot(f) > 0.55) { e.knockback(_d.clone().multiplyScalar(17).setY(5.5)); n++; }
    }
    for (const b of this.game.bolts.list) {
      if (!b.active || b.team !== 'enemy') continue;
      _d.copy(b.pos).sub(chest); const dist = _d.length(); _d.normalize();
      if (dist < 13 && _d.dot(f) > 0.35) { b.vel.reflect(_d).multiplyScalar(1.2); b.team = 'player'; b.deflected = true; }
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
    this.spinCD -= h; this.pushCD -= h; this.recoverT -= h; this.rollCD -= h;
    this.force = Math.min(100, this.force + 12 * h);
    if (game.time - this.lastHurt > 4.5) this.health = Math.min(100, this.health + 6 * h);

    if (this.rollT > 0) {
      this.rollT -= h;
      const spd = 9.2 * (0.55 + 0.45 * (this.rollT / 0.46));
      this.vel.x = this.rollDir.x * spd;
      this.vel.z = this.rollDir.z * spd;
    } else {
      const mv = inp.move();
      const camYaw = game.cam.yaw;
      const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
      const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
      let wx = fx * mv.y + rx * mv.x, wz = fz * mv.y + rz * mv.x;
      const ml = Math.hypot(wx, wz);
      if (ml > 1) { wx /= ml; wz /= ml; }
      const sprint = inp.down('ShiftLeft') || inp.padDown(PAD.L3);
      let speed = sprint ? 8.6 : 5.3;
      if (this.saberOn) speed = sprint ? 7.2 : 4.8;
      if (this.swing) speed *= this.swing.kind === 'spin' ? 0.55 : STANCES[this.stance].moveMul;
      if (this.blockHeld) speed *= 0.55;
      if (this.swimming) speed = 2.8;
      const tx = wx * speed, tz = wz * speed;
      const acc = this.grounded || this.swimming ? 46 : 9;
      const dvx = tx - this.vel.x, dvz = tz - this.vel.z;
      const dl = Math.hypot(dvx, dvz), maxD = acc * h;
      if (dl > maxD) { this.vel.x += (dvx / dl) * maxD; this.vel.z += (dvz / dl) * maxD; }
      else { this.vel.x = tx; this.vel.z = tz; }

      // Forward lunge during swing windup -> strike
      if (this.swing && !this.swing.lungeDone && this.swing.t >= this.swing.dur * 0.16) {
        this.swing.lungeDone = true;
        const f = this.forward;
        const lunge = this.swing.kind === 'spin' ? 4.5 : STANCES[this.stance].lunge;
        this.vel.x += f.x * lunge;
        this.vel.z += f.z * lunge;
      }

      // Facing: locked onto duel target > strafe-locked to camera when blade lit > movement direction
      if (this.lockTarget && this.lockTarget.alive) {
        const toT = _d.copy(this.lockTarget.pos).sub(this.pos);
        this.yaw = dampAngle(this.yaw, Math.atan2(toT.x, toT.z), 18, h);
      } else if (this.saberOn) {
        this.yaw = dampAngle(this.yaw, camYaw, 18, h);
      } else if (ml > 0.1) {
        this.yaw = dampAngle(this.yaw, Math.atan2(wx, wz), 12, h);
      }
    }

    if (this.jumpQueued) {
      if (this.grounded && !this.swimming && !this.isRolling) {
        this.vel.y = this.saberOn ? 7.2 : 6.4;
        this.grounded = false;
      }
      this.jumpQueued = false;
    }
    this.vel.y -= 18 * h;

    const oldX = this.pos.x, oldZ = this.pos.z, oldY = this.pos.y;
    this.pos.addScaledVector(this.vel, h);
    phys.pushOut(this.pos, 0.35, 1.7, 0.55);

    const g = phys.ground(this.pos.x, this.pos.z, oldY + 0.65, _g);
    if (this.grounded && g.h > oldY + 0.6) {
      this.pos.x = oldX; this.pos.z = oldZ;
    } else if (g.structure && g.normal.y < 0.55 && g.h > oldY + 0.05 && this.grounded) {
      this.pos.x = oldX; this.pos.z = oldZ;
    }
    const g2 = phys.ground(this.pos.x, this.pos.z, Math.max(oldY, this.pos.y) + 0.65, _g);
    const snap = this.grounded ? 0.35 : 0;
    if (this.pos.y <= g2.h + snap && this.vel.y <= 0.01) {
      if (!this.grounded && this.swing?.kind === 'dfa') this.dfaImpact();
      this.pos.y = g2.h; this.vel.y = 0; this.grounded = true;
    } else {
      this.grounded = false;
    }

    this.swimming = false;
    if (g2.h < WATER_LEVEL - 1.4 && this.pos.y < WATER_LEVEL - 1.4) {
      this.pos.y = WATER_LEVEL - 1.4; this.vel.y = Math.max(0, this.vel.y); this.swimming = true; this.grounded = false;
    }
    this.clampWorld();

    // Swing progression
    if (this.swing) {
      this.swing.t += h;
      if (!this.swing.whooshed && this.swing.t >= this.swing.dur * 0.18) {
        this.swing.whooshed = true;
        game.audio.swing(this.stance === 2 ? 1.45 : this.stance === 0 ? 0.9 : 1.15);
      }
      const done = this.swing.kind === 'dfa' ? this.grounded && this.swing.t > 0.25 : this.swing.t >= this.swing.dur;
      if (done) {
        const st = STANCES[this.stance];
        const kind = this.swing.kind;
        this.swing = null;
        if (kind === 'normal' && this.queued && this.chain < st.chain) this.startSwing('normal');
        else { this.chain = 0; this.recoverT = st.recover; this.queued = false; }
      }
    } else if (this.recoverT < -0.45) {
      this.chain = 0;
    }

    this.updateBladeHits();
  }

  private dfaImpact() {
    const p = this.pos.clone();
    this.game.fx.burst(p.clone().setY(p.y + 0.25), 0xffe0a0, 85, 11, { life: 0.65 });
    this.game.fx.flash(p.clone().setY(p.y + 0.5), 0xffb060, 2.2, 0.25);
    this.game.cam.shake(0.65);
    this.game.hitStop(0.055);
    this.game.input.rumble(200, 0.8, 1.0);
    this.game.audio.clash();
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      const d = e.pos.distanceTo(p);
      if (d < 4.2) {
        e.damage(68, this.pos);
        _d.copy(e.pos).sub(p).setY(0).normalize();
        e.knockback(_d.multiplyScalar(10).setY(4.5));
      }
    }
  }

  private updateBladeHits() {
    const sab = this.avatar.saber;
    const pose = bladePose(this.swing, this.stance, Math.max(this.blockHeld ? 1 : 0, this.autoBlock), _h, _d, this.game.time);
    this.bladeActive = pose.active;
    this.lastTwistYaw = pose.twistYaw;
    this.lastTwistPitch = pose.twistPitch;

    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    this.bladeA.set(this.pos.x + _h.x * c + _h.z * s, this.pos.y + _h.y, this.pos.z - _h.x * s + _h.z * c);
    const dx = _d.x * c + _d.z * s, dz = -_d.x * s + _d.z * c;
    this.bladeB.set(this.bladeA.x + dx * sab.length, this.bladeA.y + _d.y * sab.length, this.bladeA.z + dz * sab.length);

    if (!this.swing || !this.bladeActive || !sab.on) return;

    // Ground scorch sparks if blade tip grazes the floor
    const gh = this.game.phys.floorAt(this.bladeB.x, this.bladeB.z);
    if (this.bladeB.y < gh + 0.2 && Math.random() < 0.35) {
      this.game.fx.burst(new THREE.Vector3(this.bladeB.x, gh + 0.05, this.bladeB.z), 0xffb860, 4, 4, { life: 0.25 });
    }

    for (const e of this.game.enemies.ground) {
      if (!e.alive || this.swing.hit.has(e)) continue;
      if (e.pos.distanceToSquared(this.pos) > 18) continue;
      e.capsule(_a, _b);
      if (segSegDist(this.bladeA, this.bladeB, _a, _b) < e.radius + 0.1) {
        this.swing.hit.add(e);
        const mid = _a.clone().lerp(_b, 0.55);
        if (e.tryBlock(this.pos, STANCES[this.stance].blockBreak)) {
          this.game.fx.burst(mid, 0xfff2b0, 40, 8, { life: 0.4 });
          this.game.fx.flash(mid, 0xffffff, 0.9, 0.14);
          this.game.audio.clash();
          this.game.hitStop(0.042);
          this.game.cam.shake(0.32);
          this.game.input.rumble(110, 0.6, 0.65);
          // Slight mutual recoil on clash
          const back = _d.copy(this.pos).sub(e.pos).setY(0).normalize();
          this.vel.addScaledVector(back, 3.2);
          if (this.swing.kind === 'normal' && this.stance < 2) {
            this.swing = null; this.recoverT = 0.2; this.chain = 0;
          }
          return;
        }
        e.damage(this.swing.dmg, this.pos);
        this.game.fx.burst(mid, 0xffa060, 26, 6, { life: 0.42 });
        this.game.fx.flash(mid, STANCES[this.stance].hex, 0.65, 0.12);
        this.game.audio.hit();
        this.game.hitStop(this.stance === 2 ? 0.052 : 0.032);
        this.game.cam.shake(this.stance === 2 ? 0.42 : 0.2);
        this.game.input.rumble(this.stance === 2 ? 150 : 85, 0.5, this.stance === 2 ? 0.85 : 0.45);
      }
    }
  }

  private respawn() {
    this.dead = false;
    this.health = 100; this.force = 100;
    this.avatar.clearShot(0);
    this.avatar.play('Idle_Loop', 0);
    this.place(this.respawnPoint.x, this.respawnPoint.z, this.yaw);
  }

  clampWorld() {
    const lim = 1350;
    this.pos.x = clamp(this.pos.x, -lim, lim);
    this.pos.z = clamp(this.pos.z, -lim, lim);
  }

  // ------------------------------------------------------------------ render-rate visuals
  footFrame(dt: number) {
    const av = this.avatar, sab = av.saber;
    av.root.visible = true;
    av.root.position.copy(this.pos);
    av.root.rotation.set(0, this.yaw, 0);

    if (this.dead) {
      av.update(dt);
      sab.on = false;
      sab.update(dt, true, false);
      return;
    }

    const horiz = Math.hypot(this.vel.x, this.vel.z);
    this.autoBlock = Math.max(0, this.autoBlock - dt * 3.5);
    const armed = sab.on || sab.extended > 0;

    if (!this.isRolling) {
      av.locomotion(horiz, this.grounded, this.swimming, this.vel.y, armed);
    }
    av.update(dt);

    if (armed && !this.isRolling) {
      const pose = bladePose(this.swing, this.stance, Math.max(this.blockHeld ? 1 : 0, this.autoBlock), _h, _d, this.game.time);
      sab.pose(_h, _d);
      const twoHanded = STANCES[this.stance].twoHanded || !!this.swing || this.blockHeld;
      poseAvatarToSaber(av, twoHanded, pose.twistYaw, pose.twistPitch);
    }
    sab.update(dt, armed && !this.isRolling, !!this.swing && this.bladeActive);
  }
}
