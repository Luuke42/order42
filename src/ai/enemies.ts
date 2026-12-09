import * as THREE from 'three';
import type { Game } from '../game';
import { Humanoid } from '../entities/humanoid';
import { bladePose, poseArmsToSaber, Swing, swingFromInput } from '../combat/saber';
import { clamp, dampAngle, mulberry32, segSegDist } from '../core/math';
import { TEMPLE } from '../world/layout';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _h = new THREE.Vector3(), _d = new THREE.Vector3();
const _pa = new THREE.Vector3(), _pb = new THREE.Vector3();
const _g = { h: 0, normal: new THREE.Vector3(), structure: false };
const rnd = mulberry32(2024);

export interface GroundEnemy {
  kind: 'droid' | 'duelist';
  alive: boolean;
  pos: THREE.Vector3;
  radius: number;
  yaw: number;
  capsule(a: THREE.Vector3, b: THREE.Vector3): void;
  tryBlock(from: THREE.Vector3, blockBreak: number): boolean;
  damage(n: number, from?: THREE.Vector3): void;
  knockback(v: THREE.Vector3): void;
  update(dt: number): void;
  isAttacking(): boolean;
}

// ======================================================================= sentry droid
export class Droid implements GroundEnemy {
  kind = 'droid' as const;
  group = new THREE.Group();
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  hp = 40;
  alive = true;
  radius = 0.45;
  private wp = 0;
  private fireCD = 1 + rnd() * 2;
  private stun = 0;
  private respawnT = 0;
  private bob = rnd() * 10;
  private eye: THREE.Mesh;

  constructor(private game: Game, private patrol: THREE.Vector3[]) {
    const shell = new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.5, metalness: 0.6 });
    const trim = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.4, metalness: 0.7 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.4, 0.9, 10), shell); body.position.y = 0.95;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 10), trim); head.position.y = 1.5;
    this.eye = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2a2a }));
    this.eye.position.set(0, 1.52, 0.26);
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.6), shell); gun.position.set(-0.42, 1.0, 0.25);
    const thruster = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.4, 10).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0x6fd0ff })); thruster.position.y = 0.35;
    this.group.add(body, head, this.eye, gun, thruster);
    this.group.traverse((o) => { o.castShadow = true; });
    game.scene.add(this.group);
    this.pos.copy(patrol[0]);
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3) { a.copy(this.pos).y += 0.45; b.copy(this.pos).y += 1.75; }
  tryBlock() { return false; }
  isAttacking() { return false; }
  knockback(v: THREE.Vector3) { this.vel.add(v); this.stun = 1.4; }

  damage(n: number, _from?: THREE.Vector3) {
    if (!this.alive) return;
    this.hp -= n;
    if (this.hp <= 0) {
      this.alive = false; this.respawnT = 40;
      this.group.visible = false;
      this.game.fx.explosion(this.pos.clone().setY(this.pos.y + 1), 0.5);
      this.game.audio.explosion();
      this.game.research.log('enemy_defeated', { kind: 'droid' });
    }
  }

  update(dt: number) {
    const game = this.game, player = game.player;
    if (!this.alive) {
      this.respawnT -= dt;
      if (this.respawnT <= 0 && player.pos.distanceTo(this.patrol[0]) > 80) {
        this.alive = true; this.hp = 40; this.pos.copy(this.patrol[0]); this.group.visible = true; this.vel.set(0, 0, 0);
      }
      return;
    }
    const toP = _d.copy(player.pos).sub(this.pos);
    const dist = toP.length();
    const engaged = (player.mode === 'foot' || player.mode === 'skate') && !player.dead && dist < 45;
    if (dist > 160) return; // dormant when far away
    this.stun -= dt;
    if (this.stun > 0) {
      this.vel.y -= 14 * dt;
    } else {
      let tx: number, tz: number, sp: number;
      if (engaged) {
        this.yaw = dampAngle(this.yaw, Math.atan2(toP.x, toP.z), 6, dt);
        // keep a shooting distance, strafe a bit
        const want = dist > 22 ? 1 : dist < 10 ? -1 : 0;
        const side = Math.sin(game.time * 0.7 + this.bob) * 0.8;
        tx = (toP.x / dist) * want + (toP.z / dist) * side;
        tz = (toP.z / dist) * want - (toP.x / dist) * side;
        sp = 2.6;
        this.fireCD -= dt;
        if (this.fireCD <= 0) { this.fire(); this.fireCD = 1.0 + rnd() * 0.9; }
      } else {
        const w = this.patrol[this.wp];
        const dx = w.x - this.pos.x, dz = w.z - this.pos.z, dl = Math.hypot(dx, dz);
        if (dl < 2) this.wp = (this.wp + 1) % this.patrol.length;
        tx = dx / (dl || 1); tz = dz / (dl || 1); sp = 1.8;
        this.yaw = dampAngle(this.yaw, Math.atan2(tx, tz), 3, dt);
      }
      this.vel.x += (tx * sp - this.vel.x) * Math.min(1, 3 * dt);
      this.vel.z += (tz * sp - this.vel.z) * Math.min(1, 3 * dt);
      this.vel.y = 0;
    }
    this.pos.addScaledVector(this.vel, dt);
    game.phys.pushOut(this.pos, 0.45, 1.7, 0.5);
    const g = game.phys.ground(this.pos.x, this.pos.z, this.pos.y + 1, _g);
    if (this.pos.y < g.h || this.stun <= 0) { this.pos.y = g.h; if (this.stun <= 0) this.vel.y = 0; }
    if (this.stun > 0 && this.pos.y <= g.h) { this.vel.x *= 0.9; this.vel.z *= 0.9; }
    this.bob += dt;
    this.group.position.set(this.pos.x, this.pos.y + Math.sin(this.bob * 2) * 0.08, this.pos.z);
    this.group.rotation.set(this.stun > 0 ? Math.sin(this.bob * 9) * 0.4 : 0, this.yaw, 0);
  }

  private fire() {
    const p = this.game.player;
    const muzzle = new THREE.Vector3(-0.42, 1.0, 0.6).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw).add(this.pos);
    const target = p.pos.clone().add(new THREE.Vector3((rnd() - 0.5) * 1.6, 1.1 + (rnd() - 0.5) * 0.8, (rnd() - 0.5) * 1.6));
    target.addScaledVector(p.vel, muzzle.distanceTo(target) / 38 * 0.6);
    const v = target.sub(muzzle).normalize().multiplyScalar(38);
    this.game.bolts.fire(muzzle, v, 'enemy', { damage: 8, life: 2.5, length: 1.4 });
    this.game.audio.blaster(this.pos);
  }
}

// ======================================================================= rogue duelist
export class Duelist implements GroundEnemy {
  kind = 'duelist' as const;
  h = new Humanoid({ shirt: 0x3a2a2a, pants: 0x1c1414, skin: 0xb07850, blade: 0xff3030 });
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  hp = 150;
  alive = true;
  radius = 0.38;
  swing: Swing | null = null;
  private attackCD = 1.5;
  private recoil = 0;
  private blockT = 0;
  private stun = 0;
  private respawnT = 0;
  private aggro = false;
  private strafeDir = 1;
  private hitPlayer = false;
  private home: THREE.Vector3;

  constructor(private game: Game, at: THREE.Vector3) {
    this.home = at.clone();
    this.pos.copy(at);
    game.scene.add(this.h.root);
    game.scene.add(this.h.saber.trail);
    this.h.saber.on = false;
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3) { a.copy(this.pos).y += 0.25; b.copy(this.pos).y += 1.6; }
  isAttacking() { return !!this.swing; }
  knockback(v: THREE.Vector3) { this.vel.add(v); this.stun = 1.0; this.swing = null; this.aggro = true; }

  tryBlock(from: THREE.Vector3, blockBreak: number): boolean {
    this.aggro = true;
    if (this.swing || this.stun > 0 || !this.h.saber.on) return false;
    _d.copy(from).sub(this.pos).setY(0).normalize();
    const facing = _d.dot(new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)));
    if (facing < 0.3) return false;
    const chance = 0.7 * (1 - blockBreak) + 0.08;
    if (Math.random() < chance) { this.blockT = 0.35; this.attackCD = Math.min(this.attackCD, 0.35); return true; }
    return false;
  }

  /** For bolt deflection. */
  canDeflect(from: THREE.Vector3) {
    if (!this.alive || this.swing || this.stun > 0 || !this.h.saber.on) return false;
    _d.copy(from).sub(this.pos).setY(0).normalize();
    return _d.dot(new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw))) > 0.2 && Math.random() < 0.75;
  }

  damage(n: number, _from?: THREE.Vector3) {
    if (!this.alive) return;
    this.aggro = true;
    this.hp -= n;
    if (n >= 25) { this.recoil = 0.3; this.swing = null; }
    if (this.hp <= 0) {
      this.alive = false; this.respawnT = 45;
      this.h.root.visible = false;
      this.h.saber.on = false;
      this.game.fx.burst(this.pos.clone().setY(this.pos.y + 1), 0xff6040, 50, 6, { life: 0.8 });
      this.game.research.log('enemy_defeated', { kind: 'duelist' });
    }
  }

  update(dt: number) {
    const game = this.game, player = game.player, hm = this.h;
    if (!this.alive) {
      this.respawnT -= dt;
      if (this.respawnT <= 0 && player.pos.distanceTo(this.home) > 80) {
        this.alive = true; this.hp = 150; this.pos.copy(this.home); hm.root.visible = true; this.aggro = false;
      }
      return;
    }
    const toP = _d.copy(player.pos).sub(this.pos); toP.y = 0;
    const dist = toP.length();
    if (dist > 150) { hm.root.visible = false; return; }
    hm.root.visible = true;
    const canFight = player.mode === 'foot' && !player.dead;
    if (canFight && dist < 22) this.aggro = true;
    if (!canFight || dist > 50) this.aggro = false;
    hm.saber.on = this.aggro;
    this.stun -= dt; this.recoil -= dt; this.blockT -= dt; this.attackCD -= dt;
    let tx = 0, tz = 0, sp = 0;
    if (this.stun > 0) {
      this.vel.y -= 14 * dt;
    } else if (this.aggro) {
      this.yaw = dampAngle(this.yaw, Math.atan2(toP.x, toP.z), 8, dt);
      const nx = toP.x / (dist || 1), nz = toP.z / (dist || 1);
      if (dist > 2.4) { tx = nx; tz = nz; sp = dist > 6 ? 5 : 3; }
      else if (dist < 1.6) { tx = -nx; tz = -nz; sp = 2; }
      else { tx = nz * this.strafeDir; tz = -nx * this.strafeDir; sp = 1.6; if (Math.random() < dt * 0.4) this.strafeDir *= -1; }
      if (!this.swing && this.recoil <= 0 && this.attackCD <= 0 && dist < 2.9) {
        const r = swingFromInput(Math.round(rnd() * 2 - 1), Math.round(rnd() * 2 - 1), Math.floor(rnd() * 4));
        this.swing = { u: r.u, t: 0, dur: 0.5, dmg: 14, kind: 'normal', hit: new Set(), chain: 0, name: r.name };
        this.hitPlayer = false;
        this.attackCD = 0.9 + rnd() * 1.2;
      }
    } else {
      // idle meditation near home
      const dx = this.home.x - this.pos.x, dz = this.home.z - this.pos.z, dl = Math.hypot(dx, dz);
      if (dl > 1.5) { tx = dx / dl; tz = dz / dl; sp = 2; this.yaw = dampAngle(this.yaw, Math.atan2(tx, tz), 4, dt); }
    }
    if (this.stun <= 0) {
      if (this.swing) sp *= 0.4;
      this.vel.x += (tx * sp - this.vel.x) * Math.min(1, 8 * dt);
      this.vel.z += (tz * sp - this.vel.z) * Math.min(1, 8 * dt);
      this.vel.y = 0;
    }
    this.pos.addScaledVector(this.vel, dt);
    game.phys.pushOut(this.pos, 0.35, 1.7, 0.55);
    const g = game.phys.ground(this.pos.x, this.pos.z, this.pos.y + 0.7, _g);
    if (this.pos.y <= g.h || this.stun <= 0) { this.pos.y = g.h; this.vel.y = Math.max(0, this.vel.y); }

    // swing + hit test against the player
    let active = false;
    if (this.swing) {
      this.swing.t += dt;
      active = bladePose(this.swing, 1, 0, _h, _a);
      if (active && !this.hitPlayer) {
        const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
        _pa.set(this.pos.x + _h.x * c + _h.z * s, this.pos.y + _h.y, this.pos.z - _h.x * s + _h.z * c);
        _pb.set(_pa.x + (_a.x * c + _a.z * s) * 1.05, _pa.y + _a.y * 1.05, _pa.z + (-_a.x * s + _a.z * c) * 1.05);
        player.capsule(_a, _b);
        if (segSegDist(_pa, _pb, _a, _b) < 0.42) {
          this.hitPlayer = true;
          const mid = _pa.clone().lerp(_pb, 0.6);
          if (player.isBlocking(this.pos)) {
            player.onBlocked();
            game.fx.burst(mid, 0xfff2b0, 30, 7, { life: 0.35 });
            game.fx.flash(mid, 0xffffff, 0.6, 0.12);
            game.audio.clash();
            this.swing = null; this.recoil = 0.5;
          } else {
            player.takeDamage(this.swing.dmg);
            game.fx.burst(mid, 0xff8060, 14, 4, { life: 0.4 });
            game.audio.hit();
          }
        }
      }
      if (this.swing && this.swing.t >= this.swing.dur) this.swing = null;
    }
    // visuals
    hm.root.position.copy(this.pos);
    hm.root.rotation.set(0, this.yaw, 0);
    hm.locomotion(Math.hypot(this.vel.x, this.vel.z), dt, true, { l: !hm.saber.on, r: !hm.saber.on });
    if (hm.saber.on || hm.saber.extended > 0) {
      bladePose(this.swing, 1, this.blockT > 0 ? 1 : 0, _h, _a);
      hm.saber.pose(_h, _a);
      poseArmsToSaber(hm, true);
    }
    hm.saber.update(dt, hm.saber.on || hm.saber.extended > 0, active);
  }
}

// ======================================================================= interceptor
export class Fighter {
  group = new THREE.Group();
  pos = new THREE.Vector3();
  fwd = new THREE.Vector3(1, 0, 0);
  vel = new THREE.Vector3();
  speed = 95;
  hp = 30;
  alive = true;
  private mode: 'patrol' | 'attack' | 'evade' = 'patrol';
  private modeT = 0;
  private fireCD = 0;
  private burst = 0;
  private respawnT = 0;
  private phase: number;
  private bankV = 0;

  constructor(private game: Game, private cx: number, private cz: number, private radius: number, private alt: number, phase: number) {
    this.phase = phase;
    const hull = new THREE.MeshStandardMaterial({ color: 0x30343a, roughness: 0.5, metalness: 0.5 });
    const red = new THREE.MeshStandardMaterial({ color: 0x8a1f1f, roughness: 0.6 });
    const body = new THREE.Mesh(new THREE.ConeGeometry(1.2, 6, 4).rotateX(Math.PI / 2).scale(1.6, 0.45, 1), hull);
    const wingG = new THREE.BoxGeometry(5.5, 0.12, 1.8);
    const wing = new THREE.Mesh(wingG, hull); wing.position.set(0, 0, -1.5);
    const finL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.6, 1.6), red); finL.position.set(2.7, 0.5, -1.6);
    const finR = finL.clone(); finR.position.x = -2.7;
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.5, 10), new THREE.MeshBasicMaterial({ color: 0xff5530 }));
    glow.position.set(0, 0, -3.05); glow.rotation.y = Math.PI;
    this.group.add(body, wing, finL, finR, glow);
    this.group.traverse((o) => { o.castShadow = true; });
    game.scene.add(this.group);
    this.respawn();
  }

  respawn() {
    this.alive = true; this.hp = 30; this.mode = 'patrol';
    this.pos.set(this.cx + Math.cos(this.phase) * this.radius, this.alt, this.cz + Math.sin(this.phase) * this.radius);
    this.fwd.set(-Math.sin(this.phase), 0, Math.cos(this.phase));
    this.group.visible = true;
  }

  damage(n: number, _from?: THREE.Vector3) {
    if (!this.alive) return;
    this.hp -= n;
    this.game.fx.burst(this.pos, 0xffb060, 10, 8, { life: 0.3, gravity: 0 });
    if (this.mode === 'patrol') this.mode = 'attack';
    if (this.hp <= 0) {
      this.alive = false; this.respawnT = 35;
      this.group.visible = false;
      this.game.fx.explosion(this.pos, 1.5);
      this.game.audio.explosion();
      this.game.hud.toast('Interceptor destroyed', '#ffd080');
      this.game.research.log('enemy_defeated', { kind: 'interceptor' });
    }
  }

  update(dt: number) {
    const game = this.game;
    if (!this.alive) {
      this.respawnT -= dt;
      if (this.respawnT <= 0) this.respawn();
      return;
    }
    const ship = game.ship;
    const playerFlying = game.player.mode === 'ship' && ship.state === 'flying';
    const toS = _d.copy(ship.pos).sub(this.pos);
    const dist = toS.length();
    this.modeT -= dt;
    const desired = new THREE.Vector3();
    if (this.mode === 'patrol') {
      this.phase += (this.speed / this.radius) * dt;
      const tgt = _a.set(this.cx + Math.cos(this.phase + 0.3) * this.radius, this.alt + Math.sin(this.phase * 2) * 20, this.cz + Math.sin(this.phase + 0.3) * this.radius);
      desired.copy(tgt).sub(this.pos).normalize();
      this.speed = 95;
      if (playerFlying && dist < 1000) this.mode = 'attack';
    } else if (this.mode === 'attack') {
      if (!playerFlying || dist > 1800) this.mode = 'patrol';
      const lead = _a.copy(ship.pos).addScaledVector(ship.forward, ship.speed * Math.min(2, dist / 350));
      desired.copy(lead).sub(this.pos).normalize();
      this.speed = dist > 300 ? 140 : 110;
      const ang = this.fwd.angleTo(_b.copy(ship.pos).sub(this.pos).normalize());
      this.fireCD -= dt;
      if (ang < 0.09 && dist < 650 && this.fireCD <= 0) {
        this.fire();
        this.burst++;
        this.fireCD = this.burst % 4 === 0 ? 1.2 : 0.16;
      }
      if (dist < 90) { this.mode = 'evade'; this.modeT = 2.5 + rnd() * 1.5; }
    } else {
      desired.copy(this.fwd).add(_a.set(rnd() - 0.5, 0.25, rnd() - 0.5)).normalize();
      this.speed = 150;
      if (this.modeT <= 0) this.mode = playerFlying ? 'attack' : 'patrol';
    }
    // terrain avoidance
    const ahead = _b.copy(this.pos).addScaledVector(this.fwd, 120);
    const floorAhead = Math.max(game.phys.floorAt(ahead.x, ahead.z), game.phys.floorAt(this.pos.x, this.pos.z));
    if (this.pos.y < floorAhead + 45) desired.y = Math.max(desired.y, 0.6);
    desired.normalize();
    const turn = 1.25 * dt;
    const ang = this.fwd.angleTo(desired);
    const prev = this.fwd.clone();
    if (ang > 1e-4) this.fwd.lerp(desired, Math.min(1, turn / ang)).normalize();
    const turnSide = prev.cross(this.fwd).y;
    this.bankV = THREE.MathUtils.lerp(this.bankV, clamp(-turnSide * 60, -1.2, 1.2), 1 - Math.exp(-4 * dt));
    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.pos.addScaledVector(this.vel, dt);
    if (this.pos.y < game.phys.floorAt(this.pos.x, this.pos.z) + 8) this.pos.y = game.phys.floorAt(this.pos.x, this.pos.z) + 8;
    // orient
    const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), this.fwd.clone().negate(), new THREE.Vector3(0, 1, 0));
    this.group.quaternion.setFromRotationMatrix(m).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), this.bankV));
    this.group.position.copy(this.pos);
  }

  private fire() {
    const ship = this.game.ship;
    const muzzle = this.pos.clone().addScaledVector(this.fwd, 3.5);
    const dir = ship.pos.clone().add(new THREE.Vector3((rnd() - 0.5) * 6, (rnd() - 0.5) * 6, (rnd() - 0.5) * 6)).sub(muzzle).normalize();
    this.game.bolts.fire(muzzle, dir.multiplyScalar(380), 'enemy', { damage: 6, life: 2.2, length: 4, width: 1.6, color: 0xff3a2a });
    this.game.audio.blaster(this.pos);
  }
}

// ======================================================================= manager
export class EnemyManager {
  ground: (Droid | Duelist)[] = [];
  duelists: Duelist[] = [];
  fighters: Fighter[] = [];

  constructor(private game: Game) {
    const tY = game.terrain.zoneHeight['temple'];
    const { x, z } = TEMPLE;
    for (let i = 0; i < 6; i++) {
      const a0 = (i / 6) * Math.PI * 2;
      const r = 24 + (i % 2) * 8;
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k < 4; k++) { const a = a0 + k * 0.5; pts.push(new THREE.Vector3(x + Math.cos(a) * r, tY, z + Math.sin(a) * r)); }
      pts.push(...pts.slice(1, -1).reverse());
      this.ground.push(new Droid(game, pts));
    }
    // a couple of droids outside the ruins along the mountain road
    for (const [px, pz] of [[-560, -330], [-600, -200]]) {
      const pts = [new THREE.Vector3(px, 0, pz), new THREE.Vector3(px + 20, 0, pz + 15)];
      pts.forEach((p) => { p.y = game.terrain.heightAt(p.x, p.z); });
      this.ground.push(new Droid(game, pts));
    }
    for (const [dx, dz] of [[-9, 27], [9, 27]]) {
      const d = new Duelist(game, new THREE.Vector3(x + dx, tY, z + dz));
      this.ground.push(d); this.duelists.push(d);
    }
    // interceptor squadrons: Corsair Rock and Red Canyon
    for (let i = 0; i < 4; i++) this.fighters.push(new Fighter(game, 300, -1150, 320, 160, (i / 4) * Math.PI * 2));
    for (let i = 0; i < 3; i++) this.fighters.push(new Fighter(game, -160, -480, 300, 130, (i / 3) * Math.PI * 2));
  }

  update(dt: number) {
    for (const e of this.ground) e.update(dt);
    for (const f of this.fighters) f.update(dt);
  }

  /** Best lock-on candidate inside a cone. */
  bestTarget(pos: THREE.Vector3, fwd: THREE.Vector3, range: number, maxAngle: number): Fighter | null {
    let best: Fighter | null = null, bestA = maxAngle;
    for (const f of this.fighters) {
      if (!f.alive) continue;
      _a.copy(f.pos).sub(pos);
      const d = _a.length();
      if (d > range) continue;
      const a = fwd.angleTo(_a.divideScalar(d));
      if (a < bestA) { bestA = a; best = f; }
    }
    return best;
  }

  /** Lead-intercept point for the fighter closest to the crosshair. */
  leadPoint(pos: THREE.Vector3, fwd: THREE.Vector3, boltSpeed: number): { point: THREE.Vector3; angle: number; target: Fighter } | null {
    const t = this.bestTarget(pos, fwd, 1200, 0.5);
    if (!t) return null;
    const d = t.pos.distanceTo(pos);
    const point = t.pos.clone().addScaledVector(t.vel, d / boltSpeed);
    const angle = fwd.angleTo(point.clone().sub(pos).normalize());
    return { point, angle, target: t };
  }
}
