import * as THREE from 'three';
import type { Game } from '../game';
import { Avatar } from '../entities/avatar';
import { bladePose, poseAvatarToSaber, STANCES, Swing, swingFromInput } from '../combat/saber';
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

/** Tiny floating health bar sprite above engaged enemies. */
function makeHealthBar(color = '#ff4848') {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 10;
  const ctx = c.getContext('2d')!;
  const tex = new THREE.CanvasTexture(c);
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  spr.scale.set(1.15, 0.16, 1);
  spr.visible = false;
  let last = -1;
  const draw = (pct: number) => {
    const q = Math.round(clamp(pct, 0, 1) * 50);
    if (q === last) return;
    last = q;
    ctx.clearRect(0, 0, 64, 10);
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(0, 0, 64, 10);
    ctx.fillStyle = color;
    ctx.fillRect(2, 2, Math.round(60 * (q / 50)), 6);
    tex.needsUpdate = true;
  };
  return { spr, draw };
}

// ======================================================================= sentry droid
export class Droid implements GroundEnemy {
  kind = 'droid' as const;
  group = new THREE.Group();
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  hp = 45;
  maxHp = 45;
  alive = true;
  radius = 0.45;
  private wp = 0;
  private fireCD = 1 + rnd() * 2;
  private stun = 0;
  private respawnT = 0;
  private bob = rnd() * 10;
  private eye: THREE.Mesh;
  private bar = makeHealthBar('#ff8a3a');

  constructor(private game: Game, private patrol: THREE.Vector3[]) {
    const shell = new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.45, metalness: 0.65 });
    const trim = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.35, metalness: 0.75 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.9, 12), shell); body.position.y = 0.95;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 10), trim); head.position.y = 1.5;
    this.eye = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2a2a }));
    this.eye.position.set(0, 1.52, 0.26);
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.62), shell); gun.position.set(-0.42, 1.0, 0.26);
    const thruster = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.42, 10).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0x6fd0ff })); thruster.position.y = 0.35;
    this.bar.spr.position.y = 2.15;
    this.group.add(body, head, this.eye, gun, thruster, this.bar.spr);
    this.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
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
    this.bar.draw(this.hp / this.maxHp);
    if (this.hp <= 0) {
      this.alive = false; this.respawnT = 40;
      this.group.visible = false;
      this.game.fx.explosion(this.pos.clone().setY(this.pos.y + 1), 0.55);
      this.game.audio.explosion();
      this.game.research.log('enemy_defeated', { kind: 'droid' });
    }
  }

  update(dt: number) {
    const game = this.game, player = game.player;
    if (!this.alive) {
      this.respawnT -= dt;
      if (this.respawnT <= 0 && player.pos.distanceTo(this.patrol[0]) > 80) {
        this.alive = true; this.hp = this.maxHp; this.pos.copy(this.patrol[0]); this.group.visible = true; this.vel.set(0, 0, 0);
      }
      return;
    }
    const toP = _d.copy(player.pos).sub(this.pos);
    const dist = toP.length();
    const engaged = (player.mode === 'foot' || player.mode === 'skate') && !player.dead && dist < 45;
    this.bar.spr.visible = engaged && this.hp < this.maxHp;
    if (dist > 160) return;
    this.stun -= dt;
    if (this.stun > 0) {
      this.vel.y -= 14 * dt;
    } else {
      let tx: number, tz: number, sp: number;
      if (engaged) {
        this.yaw = dampAngle(this.yaw, Math.atan2(toP.x, toP.z), 6, dt);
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
    const target = p.pos.clone().add(new THREE.Vector3((rnd() - 0.5) * 1.4, 1.15 + (rnd() - 0.5) * 0.6, (rnd() - 0.5) * 1.4));
    target.addScaledVector(p.vel, (muzzle.distanceTo(target) / 38) * 0.55);
    const v = target.sub(muzzle).normalize().multiplyScalar(38);
    this.game.bolts.fire(muzzle, v, 'enemy', { damage: 8, life: 2.5, length: 1.5 });
    this.game.audio.blaster(this.pos);
  }
}

// ======================================================================= rogue duelist (animated CC0 Avatar)
export class Duelist implements GroundEnemy {
  kind = 'duelist' as const;
  avatar: Avatar;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  hp = 160;
  maxHp = 160;
  alive = true;
  radius = 0.38;
  stance = 1;
  swing: Swing | null = null;
  private attackCD = 1.3;
  private recoil = 0;
  private blockT = 0;
  private stun = 0;
  private dyingT = 0;
  private respawnT = 0;
  private aggro = false;
  private strafeDir = 1;
  private hitPlayer = false;
  private stanceT = 4;
  private home: THREE.Vector3;
  private bar = makeHealthBar('#ff4858');

  constructor(private game: Game, at: THREE.Vector3) {
    this.home = at.clone();
    this.pos.copy(at);
    this.avatar = new Avatar({ main: 0x26222a, joints: 0x992630, blade: 0xff3038, bladeLight: true });
    this.bar.spr.position.y = 2.08;
    this.avatar.root.add(this.bar.spr);
    game.scene.add(this.avatar.root);
    game.scene.add(this.avatar.saber.trail);
    this.avatar.saber.on = false;
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3) { a.copy(this.pos).y += 0.25; b.copy(this.pos).y += 1.65; }
  isAttacking() { return !!this.swing; }
  knockback(v: THREE.Vector3) { this.vel.add(v); this.stun = 1.05; this.swing = null; this.aggro = true; this.avatar.oneShot('Hit_Chest'); }
  stagger(dur = 0.95) { this.recoil = Math.max(this.recoil, dur); this.swing = null; this.avatar.oneShot('Hit_Chest', { timeScale: 0.7 }); }

  tryBlock(from: THREE.Vector3, blockBreak: number): boolean {
    this.aggro = true;
    if (this.swing || this.stun > 0 || this.recoil > 0 || !this.avatar.saber.on) return false;
    _d.copy(from).sub(this.pos).setY(0).normalize();
    const facing = _d.dot(new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)));
    if (facing < 0.28) return false;
    const chance = 0.68 * (1 - blockBreak) + 0.08;
    if (Math.random() < chance) {
      this.blockT = 0.35;
      this.attackCD = Math.min(this.attackCD, 0.32);
      return true;
    }
    return false;
  }

  canDeflect(from: THREE.Vector3) {
    if (!this.alive || this.swing || this.stun > 0 || this.recoil > 0 || !this.avatar.saber.on) return false;
    _d.copy(from).sub(this.pos).setY(0).normalize();
    return _d.dot(new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw))) > 0.2 && Math.random() < 0.72;
  }

  damage(n: number, _from?: THREE.Vector3) {
    if (!this.alive) return;
    this.aggro = true;
    this.hp -= n;
    this.bar.draw(this.hp / this.maxHp);
    if (n >= 26) {
      this.recoil = 0.34;
      this.swing = null;
      this.avatar.oneShot('Hit_Chest', { timeScale: 1.15 });
    }
    if (this.hp <= 0) {
      this.alive = false; this.dyingT = 2.4; this.respawnT = 45;
      this.swing = null;
      this.avatar.saber.on = false;
      this.bar.spr.visible = false;
      this.avatar.oneShot('Death01', { hold: true });
      this.game.fx.burst(this.pos.clone().setY(this.pos.y + 1), 0xff6040, 55, 6.5, { life: 0.8 });
      this.game.research.log('enemy_defeated', { kind: 'duelist' });
    }
  }

  update(dt: number) {
    const game = this.game, player = game.player, av = this.avatar;
    if (!this.alive) {
      if (this.dyingT > 0) {
        this.dyingT -= dt;
        av.update(dt);
        av.saber.update(dt, av.saber.extended > 0, false);
        if (this.dyingT <= 0) av.root.visible = false;
        return;
      }
      this.respawnT -= dt;
      if (this.respawnT <= 0 && player.pos.distanceTo(this.home) > 80) {
        this.alive = true; this.hp = this.maxHp; this.pos.copy(this.home);
        av.root.visible = true; av.clearShot(0); av.play('Idle_Loop', 0);
        this.aggro = false;
      }
      return;
    }

    const toP = _d.copy(player.pos).sub(this.pos); toP.y = 0;
    const dist = toP.length();
    if (dist > 150) { av.root.visible = false; return; }
    av.root.visible = true;

    const canFight = player.mode === 'foot' && !player.dead;
    const wasAggro = this.aggro;
    if (canFight && dist < 24) this.aggro = true;
    if (!canFight || dist > 52) this.aggro = false;
    if (this.aggro && !wasAggro) game.audio.ignite(true);
    av.saber.on = this.aggro;
    this.bar.spr.visible = this.aggro;
    this.bar.draw(this.hp / this.maxHp);

    this.stun -= dt; this.recoil -= dt; this.blockT -= dt; this.attackCD -= dt; this.stanceT -= dt;
    if (this.aggro && this.stanceT <= 0 && !this.swing) {
      this.stance = Math.floor(rnd() * 3);
      this.stanceT = 4 + rnd() * 4;
    }

    let tx = 0, tz = 0, sp = 0;
    if (this.stun > 0) {
      this.vel.y -= 14 * dt;
    } else if (this.aggro && this.recoil <= 0) {
      this.yaw = dampAngle(this.yaw, Math.atan2(toP.x, toP.z), 9, dt);
      const nx = toP.x / (dist || 1), nz = toP.z / (dist || 1);
      if (dist > 2.5) { tx = nx; tz = nz; sp = dist > 6.5 ? 5.2 : 3.2; }
      else if (dist < 1.55) { tx = -nx; tz = -nz; sp = 2.1; }
      else {
        tx = nz * this.strafeDir; tz = -nx * this.strafeDir; sp = 1.9;
        if (Math.random() < dt * 0.45) this.strafeDir *= -1;
      }
      if (!this.swing && this.attackCD <= 0 && dist < 3.0) {
        const st = STANCES[this.stance];
        const r = swingFromInput(Math.round(rnd() * 2 - 1), Math.round(rnd() * 2 - 1), Math.floor(rnd() * 4));
        this.swing = { u: r.u, t: 0, dur: st.dur * 1.15, dmg: Math.round(st.dmg * 0.48), kind: 'normal', hit: new Set(), chain: 0, name: r.name, lungeDone: false, whooshed: false };
        this.hitPlayer = false;
        this.attackCD = 0.85 + rnd() * 1.15;
      }
    } else if (!this.aggro) {
      const dx = this.home.x - this.pos.x, dz = this.home.z - this.pos.z, dl = Math.hypot(dx, dz);
      if (dl > 1.5) { tx = dx / dl; tz = dz / dl; sp = 2; this.yaw = dampAngle(this.yaw, Math.atan2(tx, tz), 4, dt); }
    }

    if (this.stun <= 0) {
      if (this.swing) sp *= 0.42;
      if (this.recoil > 0) sp = 0;
      this.vel.x += (tx * sp - this.vel.x) * Math.min(1, 8 * dt);
      this.vel.z += (tz * sp - this.vel.z) * Math.min(1, 8 * dt);
      this.vel.y = 0;
    }

    if (this.swing && !this.swing.lungeDone && this.swing.t >= this.swing.dur * 0.18) {
      this.swing.lungeDone = true;
      this.vel.x += Math.sin(this.yaw) * 3.8;
      this.vel.z += Math.cos(this.yaw) * 3.8;
    }

    this.pos.addScaledVector(this.vel, dt);
    game.phys.pushOut(this.pos, 0.35, 1.7, 0.55);
    const g = game.phys.ground(this.pos.x, this.pos.z, this.pos.y + 0.7, _g);
    if (this.pos.y <= g.h || this.stun <= 0) { this.pos.y = g.h; this.vel.y = Math.max(0, this.vel.y); }

    let active = false;
    let twistYaw = 0, twistPitch = 0;
    if (this.swing) {
      this.swing.t += dt;
      if (!this.swing.whooshed && this.swing.t >= this.swing.dur * 0.2) {
        this.swing.whooshed = true;
        game.audio.swing(0.95);
      }
      const pr = bladePose(this.swing, this.stance, 0, _h, _a, game.time);
      active = pr.active; twistYaw = pr.twistYaw; twistPitch = pr.twistPitch;
      if (active && !this.hitPlayer) {
        const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
        _pa.set(this.pos.x + _h.x * c + _h.z * s, this.pos.y + _h.y, this.pos.z - _h.x * s + _h.z * c);
        _pb.set(_pa.x + (_a.x * c + _a.z * s) * 1.1, _pa.y + _a.y * 1.1, _pa.z + (-_a.x * s + _a.z * c) * 1.1);
        player.capsule(_a, _b);
        if (segSegDist(_pa, _pb, _a, _b) < 0.44) {
          this.hitPlayer = true;
          const mid = _pa.clone().lerp(_pb, 0.6);
          if (player.isBlocking(this.pos)) {
            const perfect = player.isPerfectParry();
            player.onBlocked(perfect);
            game.fx.burst(mid, perfect ? 0x90ffff : 0xfff2b0, perfect ? 55 : 34, 8, { life: 0.4 });
            game.fx.flash(mid, 0xffffff, perfect ? 1.2 : 0.7, 0.14);
            game.audio.clash();
            this.swing = null;
            this.stagger(perfect ? 1.0 : 0.48);
          } else {
            player.takeDamage(this.swing.dmg);
            game.fx.burst(mid, 0xff8060, 18, 5, { life: 0.4 });
            game.audio.hit();
          }
        }
      }
      if (this.swing && this.swing.t >= this.swing.dur) this.swing = null;
    }

    av.root.position.copy(this.pos);
    av.root.rotation.set(0, this.yaw, 0);
    av.locomotion(Math.hypot(this.vel.x, this.vel.z), true, false, 0, av.saber.on);
    av.update(dt);
    const armed = av.saber.on || av.saber.extended > 0;
    if (armed) {
      const pr = bladePose(this.swing, this.stance, this.blockT > 0 ? 1 : 0, _h, _a, game.time);
      av.saber.pose(_h, _a);
      poseAvatarToSaber(av, true, this.swing ? twistYaw : pr.twistYaw, this.swing ? twistPitch : pr.twistPitch);
    }
    av.saber.update(dt, armed, active);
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
    const hull = new THREE.MeshStandardMaterial({ color: 0x30343a, roughness: 0.45, metalness: 0.55 });
    const red = new THREE.MeshStandardMaterial({ color: 0x9a2020, roughness: 0.5 });
    const body = new THREE.Mesh(new THREE.ConeGeometry(1.2, 6, 4).rotateX(Math.PI / 2).scale(1.6, 0.45, 1), hull);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.12, 1.8), hull); wing.position.set(0, 0, -1.5);
    const finL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.6, 1.6), red); finL.position.set(2.75, 0.5, -1.6);
    const finR = finL.clone(); finR.position.x = -2.75;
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

  damage(n: number) {
    if (!this.alive) return;
    this.hp -= n;
    this.game.fx.burst(this.pos, 0xffb060, 12, 8, { life: 0.3, gravity: 0 });
    if (this.mode === 'patrol') this.mode = 'attack';
    if (this.hp <= 0) {
      this.alive = false; this.respawnT = 35;
      this.group.visible = false;
      this.game.fx.explosion(this.pos, 1.6);
      this.game.audio.explosion();
      this.game.input.rumble(180, 0.7, 0.9);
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
    for (const [px, pz] of [[-560, -330], [-600, -200]]) {
      const pts = [new THREE.Vector3(px, 0, pz), new THREE.Vector3(px + 20, 0, pz + 15)];
      pts.forEach((p) => { p.y = game.terrain.heightAt(p.x, p.z); });
      this.ground.push(new Droid(game, pts));
    }
    for (const [dx, dz] of [[-9, 27], [9, 27]]) {
      const d = new Duelist(game, new THREE.Vector3(x + dx, tY, z + dz));
      this.ground.push(d); this.duelists.push(d);
    }
    for (let i = 0; i < 4; i++) this.fighters.push(new Fighter(game, 300, -1150, 320, 160, (i / 4) * Math.PI * 2));
    for (let i = 0; i < 3; i++) this.fighters.push(new Fighter(game, -160, -480, 300, 130, (i / 3) * Math.PI * 2));
  }

  update(dt: number) {
    for (const e of this.ground) e.update(dt);
    for (const f of this.fighters) f.update(dt);
  }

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

  leadPoint(pos: THREE.Vector3, fwd: THREE.Vector3, boltSpeed: number): { point: THREE.Vector3; angle: number; target: Fighter } | null {
    const t = this.bestTarget(pos, fwd, 1200, 0.5);
    if (!t) return null;
    const d = t.pos.distanceTo(pos);
    const point = t.pos.clone().addScaledVector(t.vel, d / boltSpeed);
    const angle = fwd.angleTo(point.clone().sub(pos).normalize());
    return { point, angle, target: t };
  }
}
