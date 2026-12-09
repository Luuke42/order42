import * as THREE from 'three';
import type { Game } from '../game';
import type { Bolt } from '../fx/bolts';
import { addInkOutline, toonMat } from '../core/toon';
import { clamp, distPointSeg3, lerp, mulberry32, smoothstep } from '../core/math';
import { buildAWingMesh, buildTieInterceptorMesh } from '../entities/shipMeshes';

export const SPACE_START_ALT = 300;
export const SPACE_FULL_ALT = 720;
export const ORBIT_Y = 1080;

export interface SpaceTarget {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  alive: boolean;
  radius: number;
  name: string;
  isCapitalPart?: boolean;
  damage(n: number): void;
}

export interface SpaceBattleStatus {
  enemyFighters: number;
  friendlyFighters: number;
  sdSystems: number;
  sdSystemsTotal: number;
  kills: number;
}

// Reusable scratch math objects (isolated per subsystem so nested calls never alias!)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _colLocal = new THREE.Vector3();
const _boltDir = new THREE.Vector3();
const _sfDesired = new THREE.Vector3();
const _sfTmpA = new THREE.Vector3();
const _sfTmpB = new THREE.Vector3();
const _sfAvoid = new THREE.Vector3();
const _sfPlayerVel = new THREE.Vector3();
const _sfOrigin = new THREE.Vector3(0, 0, 0);
const _prevFwd = new THREE.Vector3();
const _fwdUnit = new THREE.Vector3(0, 0, 1);
const _upUnit = new THREE.Vector3(0, 1, 0);
const _mat4 = new THREE.Matrix4();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _c1 = new THREE.Color();

const COL_SKY_LOW = new THREE.Color(0x9cc6e8);
const COL_SKY_MID = new THREE.Color(0x0b1634);
const COL_SKY_SPACE = new THREE.Color(0x02040a);
const COL_FOG_LOW = new THREE.Color(0xbcd3e6);
const COL_HEMI_SKY_LOW = new THREE.Color(0xd6ecff);
const COL_HEMI_SKY_SPACE = new THREE.Color(0x88b4ff);
const COL_HEMI_GND_LOW = new THREE.Color(0x7a6a55);
const COL_HEMI_GND_SPACE = new THREE.Color(0x1b2844);

// ============================================================================
// Destructible Capital-Ship Subsystem (Shield Domes & Heavy Turbolasers)
// ============================================================================
class CapitalSubsystem implements SpaceTarget {
  readonly isCapitalPart = true;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3(0, 0, 0);
  alive = true;
  hp: number;

  constructor(
    public readonly kind: 'shield_dome' | 'turbolaser',
    public readonly name: string,
    public readonly maxHp: number,
    public readonly radius: number,
    public readonly root: THREE.Group,
    public readonly intactGroup: THREE.Group,
    public readonly wreckGroup: THREE.Group,
    public readonly turretPivot: THREE.Group | null,
    public readonly localMuzzle: THREE.Vector3,
    public readonly pulseMesh: THREE.Mesh | null,
    private readonly onHit: (sub: CapitalSubsystem, destroyed: boolean) => void,
  ) {
    this.hp = maxHp;
    this.wreckGroup.visible = false;
  }

  syncWorldPos() {
    this.root.getWorldPosition(this.pos);
  }

  getWorldMuzzle(out: THREE.Vector3): THREE.Vector3 {
    out.copy(this.localMuzzle);
    if (this.turretPivot) {
      this.turretPivot.updateWorldMatrix(true, false);
      return out.applyMatrix4(this.turretPivot.matrixWorld);
    }
    this.root.updateWorldMatrix(true, false);
    return out.applyMatrix4(this.root.matrixWorld);
  }

  damage(n: number) {
    if (!this.alive) return;
    this.hp -= n;
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.intactGroup.visible = false;
      this.wreckGroup.visible = true;
      this.onHit(this, true);
    } else {
      this.onHit(this, false);
    }
  }

  restore() {
    this.hp = this.maxHp;
    this.alive = true;
    this.intactGroup.visible = true;
    this.wreckGroup.visible = false;
  }
}

// ============================================================================
// Lightweight Pooled Visual & AI-vs-AI Laser Bolts (Capital & Dogfight)
// ============================================================================
interface SpaceVisualBolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  prev: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  active: boolean;
  role: 'cap_imp' | 'cap_all' | 'ai_ally' | 'ai_enemy';
  damage: number;
  impactOnExpire: boolean;
  impactColor: number;
}

class SpaceVisualBoltPool {
  readonly list: SpaceVisualBolt[] = [];
  private readonly geo = new THREE.CylinderGeometry(0.08, 0.08, 1, 6).rotateX(Math.PI / 2);
  private readonly mats = new Map<number, THREE.MeshBasicMaterial>();

  constructor(private readonly parent: THREE.Group, capacity = 96) {
    const defaultMat = this.getMat(0x42ff64);
    for (let i = 0; i < capacity; i++) {
      const mesh = new THREE.Mesh(this.geo, defaultMat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.parent.add(mesh);
      this.list.push({
        mesh,
        pos: new THREE.Vector3(),
        prev: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        active: false,
        role: 'cap_imp',
        damage: 0,
        impactOnExpire: false,
        impactColor: 0x6ad8ff,
      });
    }
  }

  private getMat(hex: number): THREE.MeshBasicMaterial {
    let m = this.mats.get(hex);
    if (!m) {
      m = new THREE.MeshBasicMaterial({
        color: hex,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      this.mats.set(hex, m);
    }
    return m;
  }

  spawn(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    opts: {
      color: number;
      length: number;
      width: number;
      life: number;
      role: SpaceVisualBolt['role'];
      damage?: number;
      impactOnExpire?: boolean;
      impactColor?: number;
    },
  ) {
    let slot: SpaceVisualBolt | null = null;
    for (let i = 0; i < this.list.length; i++) {
      if (!this.list[i].active) {
        slot = this.list[i];
        break;
      }
    }
    if (!slot) return;

    slot.active = true;
    slot.pos.copy(pos);
    slot.prev.copy(pos);
    slot.vel.copy(vel);
    slot.life = opts.life;
    slot.role = opts.role;
    slot.damage = opts.damage ?? 0;
    slot.impactOnExpire = !!opts.impactOnExpire;
    slot.impactColor = opts.impactColor ?? opts.color;

    slot.mesh.material = this.getMat(opts.color);
    slot.mesh.scale.set(opts.width, opts.width, opts.length);
    slot.mesh.position.copy(pos);
    const spd = vel.length();
    if (spd > 1e-4) {
      slot.mesh.quaternion.setFromUnitVectors(_fwdUnit, _boltDir.copy(vel).divideScalar(spd));
    }
    slot.mesh.visible = true;
  }
}

// ============================================================================
// 3D Orbital AI Dogfighter (8 Friendly A-Wings + 10 Hostile TIE Interceptors)
// ============================================================================
class SpaceFighter implements SpaceTarget {
  readonly group = new THREE.Group();
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly fwd = new THREE.Vector3(0, 0, 1);
  readonly radius = 5.8;
  readonly name: string;
  alive = true;
  hp: number;
  readonly maxHp: number;
  speed = 125;

  private mode: 'engage' | 'strafe' | 'evade' = 'engage';
  private modeT = 0;
  private retargetT = 0;
  private targetFighter: SpaceFighter | null = null;
  private chasingPlayer = false;
  private strafeGoal = new THREE.Vector3();
  private evadeOffset = new THREE.Vector3();
  private bankV = 0;
  private fireCD = 0;
  private burstCount = 0;
  private muzzleIdx = 0;
  private respawnT = 0;
  private readonly plumes: THREE.Group[];
  private readonly muzzleFlashes: THREE.Group[];
  private readonly muzzleOffsets: THREE.Vector3[];
  private readonly muzzleTimers: number[];

  constructor(
    private readonly sector: SpaceSector,
    private readonly game: Game,
    public readonly team: 'ally' | 'enemy',
    public readonly index: number,
    public readonly elite: boolean,
    private readonly rnd: () => number,
  ) {
    this.maxHp = team === 'enemy' ? (elite ? 46 : 36) : 42;
    this.hp = this.maxHp;
    this.name = team === 'enemy' ? (elite ? 'Elite TIE Interceptor' : 'Imperial TIE Interceptor') : 'Alliance A-Wing';

    const built = team === 'ally' ? buildAWingMesh() : buildTieInterceptorMesh({ eliteStripe: elite });
    built.model.children.forEach((c) => {
      if (c.name === 'gear') c.visible = false;
    });
    for (const p of built.plumes) {
      p.visible = true;
      p.scale.set(0.95, 0.95, 1.05);
    }
    this.plumes = built.plumes;
    this.muzzleFlashes = built.muzzleFlashes;
    this.muzzleOffsets = built.muzzleOffsets;
    this.muzzleTimers = new Array(built.muzzleFlashes.length).fill(0);

    this.group.add(built.model);
    this.sector.group.add(this.group);
    this.spawnInitial();
  }

  private spawnInitial() {
    this.alive = true;
    this.hp = this.maxHp;
    const angle = (this.index / (this.team === 'ally' ? 8 : 10)) * Math.PI * 2 + (this.team === 'ally' ? 0.4 : 2.1);
    const r = 160 + this.rnd() * 210;
    const cx = this.team === 'ally' ? 110 : -45;
    const cz = this.team === 'ally' ? 40 : -200;
    this.pos.set(
      cx + Math.cos(angle) * r,
      ORBIT_Y + (this.rnd() - 0.5) * 150,
      cz + Math.sin(angle) * r,
    );
    this.fwd.set(-Math.sin(angle), (this.rnd() - 0.5) * 0.2, Math.cos(angle)).normalize();
    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.fireCD = this.rnd() * 1.1;
    this.retargetT = this.rnd() * 1.5;
    this.syncTransform();
  }

  respawnWave() {
    this.alive = true;
    this.hp = this.maxHp;
    this.chasingPlayer = false;
    this.targetFighter = null;
    this.group.visible = true;

    if (this.team === 'enemy') {
      // Launch directly out of the Star Destroyer's illuminated ventral hangar bay!
      const spreadX = ((this.index % 3) - 1) * 9 + (this.rnd() - 0.5) * 4;
      const spreadZ = 34 + (this.index % 2) * 16;
      this.sector.sdLocalToWorld(spreadX, -15, spreadZ, this.pos);
      this.sector.sdLocalDirToWorld((this.rnd() - 0.5) * 0.25, -0.36, 0.92, this.fwd).normalize();
      this.mode = 'evade';
      this.modeT = 1.6;
      this.evadeOffset.copy(this.fwd);
    } else {
      // Arrive in fresh reinforcement formation alongside the Alliance Flagship Cruiser!
      const side = this.index % 2 === 0 ? 1 : -1;
      const rank = Math.floor(this.index / 2);
      this.pos.set(
        this.sector.allianceCruiserPos.x + side * (42 + rank * 8),
        this.sector.allianceCruiserPos.y + 18 + (this.rnd() - 0.5) * 20,
        this.sector.allianceCruiserPos.z + 75 + rank * 14,
      );
      this.fwd.copy(this.sector.starDestroyerPos).sub(this.pos).normalize();
      this.mode = 'engage';
      this.modeT = 3.5;
    }
    this.speed = 138;
    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.syncTransform();
  }

  /** Player / SpaceTarget damage callback (awards player kill credit & HUD toast). */
  damage(n: number) {
    this.applyDamage(n, true);
  }

  /** AI-on-AI dogfight damage (explodes dramatically without inflating player kill score). */
  damageFromAI(n: number) {
    this.applyDamage(n, false);
  }

  private applyDamage(n: number, byPlayer: boolean) {
    if (!this.alive) return;
    this.hp -= n;
    if (this.sector.group.visible) {
      this.game.fx.burst(this.pos, this.team === 'enemy' ? 0xffb060 : 0x70d8ff, 10, 9, { life: 0.28, gravity: 0 });
    }
    if (byPlayer && this.team === 'enemy') {
      this.chasingPlayer = true;
      if (this.rnd() < 0.45 && this.mode !== 'evade') {
        this.enterEvade(1.5 + this.rnd());
      }
    }
    if (this.hp <= 0) {
      this.alive = false;
      this.hp = 0;
      this.group.visible = false;
      this.respawnT = 13 + this.rnd() * 8;
      for (const f of this.muzzleFlashes) f.visible = false;

      if (this.sector.group.visible) {
        this.game.fx.explosion(this.pos, 1.75);
        const camDist = this.game.camera.position.distanceTo(this.pos);
        if (byPlayer || camDist < 560) {
          this.game.audio.explosion();
        }
      }

      if (byPlayer && this.team === 'enemy') {
        this.sector.kills++;
        this.game.input.rumble(180, 0.72, 0.9);
        this.game.hud.toast(
          this.elite ? 'Elite TIE Interceptor destroyed!' : 'Imperial TIE Interceptor destroyed!',
          '#ffd080',
        );
        this.game.research.log('enemy_defeated', {
          kind: this.elite ? 'space_tie_elite' : 'space_tie',
          kills: this.sector.kills,
        });
      }
    }
  }

  private enterEvade(dur: number) {
    this.mode = 'evade';
    this.modeT = dur;
    this.evadeOffset
      .copy(this.fwd)
      .add(_sfTmpA.set((this.rnd() - 0.5) * 1.5, (this.rnd() - 0.35) * 0.95, (this.rnd() - 0.5) * 1.5))
      .normalize();
  }

  private pickTarget(opponents: SpaceFighter[], playerInSpace: boolean, activePlayerChasers: number): boolean {
    this.chasingPlayer = false;
    this.targetFighter = null;

    // Up to 3 hostile TIEs actively hunt the player when the player is dogfighting in orbit
    if (this.team === 'enemy' && playerInSpace && activePlayerChasers < 3) {
      const dPlayer = this.pos.distanceTo(this.game.ship.pos);
      if (dPlayer < 900 && (this.index % 3 === 0 || dPlayer < 360)) {
        this.chasingPlayer = true;
        this.mode = 'engage';
        this.modeT = 4 + this.rnd() * 3;
        return true;
      }
    }

    // 25% chance to perform a dramatic trench/broadside strafing run on the opposing capital ship
    if (this.rnd() < 0.24) {
      this.mode = 'strafe';
      this.modeT = 4.5 + this.rnd() * 2.5;
      if (this.team === 'ally') {
        this.sector.sdLocalToWorld((this.rnd() - 0.5) * 85, 28 + this.rnd() * 28, -95 + this.rnd() * 160, this.strafeGoal);
      } else {
        this.strafeGoal.copy(this.sector.allianceCruiserPos).add(
          _sfTmpA.set((this.rnd() - 0.5) * 70, 18 + this.rnd() * 24, (this.rnd() - 0.5) * 70),
        );
      }
      return false;
    }

    // Pick closest/best opposing AI starfighter
    let best: SpaceFighter | null = null;
    let bestScore = 1e9;
    for (let i = 0; i < opponents.length; i++) {
      const opp = opponents[i];
      if (!opp.alive) continue;
      // Friendly A-Wings prioritize peeling TIEs off the player's tail!
      const peelBonus = this.team === 'ally' && opp.chasingPlayer ? -260 : 0;
      const score = this.pos.distanceTo(opp.pos) + peelBonus + this.rnd() * 140;
      if (score < bestScore) {
        bestScore = score;
        best = opp;
      }
    }

    if (best) {
      this.targetFighter = best;
      this.mode = 'engage';
      this.modeT = 4 + this.rnd() * 3.5;
    } else {
      this.mode = 'strafe';
      this.modeT = 3.5;
      this.strafeGoal.copy(this.sector.center).add(
        _sfTmpA.set((this.rnd() - 0.5) * 320, (this.rnd() - 0.5) * 110, (this.rnd() - 0.5) * 320),
      );
    }
    return false;
  }

  update(
    dt: number,
    opponents: SpaceFighter[],
    boltPool: SpaceVisualBoltPool,
    playerInSpace: boolean,
    activePlayerChasers: number,
  ): boolean {
    if (!this.alive) {
      this.respawnT -= dt;
      if (this.respawnT <= 0) this.respawnWave();
      return false;
    }

    this.modeT -= dt;
    this.retargetT -= dt;
    this.fireCD -= dt;

    // Decay wingtip/side laser muzzle flashes
    for (let i = 0; i < this.muzzleTimers.length; i++) {
      if (this.muzzleTimers[i] > 0) {
        this.muzzleTimers[i] = Math.max(0, this.muzzleTimers[i] - dt);
        this.muzzleFlashes[i].visible = this.muzzleTimers[i] > 0;
      }
    }

    if (this.chasingPlayer && !playerInSpace) {
      this.chasingPlayer = false;
      this.retargetT = 0;
    }
    if (this.mode === 'engage' && !this.chasingPlayer && (!this.targetFighter || !this.targetFighter.alive)) {
      this.retargetT = 0;
    }
    if (this.retargetT <= 0 || this.modeT <= 0) {
      this.retargetT = 2.6 + this.rnd() * 2.4;
      this.pickTarget(opponents, playerInSpace, activePlayerChasers);
    }

    const desired = _sfDesired.copy(this.fwd);
    let targetPos: THREE.Vector3 | null = null;
    let targetVel: THREE.Vector3 | null = null;
    let firingAtPlayer = false;

    if (this.mode === 'evade') {
      desired.copy(this.evadeOffset);
      this.speed = lerp(this.speed, this.team === 'ally' ? 156 : 150, 1 - Math.exp(-3 * dt));
    } else if (this.mode === 'strafe') {
      _sfTmpA.copy(this.strafeGoal).sub(this.pos);
      const d = _sfTmpA.length();
      if (d < 85) {
        this.enterEvade(1.8 + this.rnd());
      } else {
        desired.copy(_sfTmpA).divideScalar(d);
        targetPos = this.strafeGoal;
      }
      this.speed = lerp(this.speed, 138, 1 - Math.exp(-2.5 * dt));
    } else if (this.chasingPlayer && playerInSpace) {
      const ship = this.game.ship;
      targetPos = ship.pos;
      targetVel = _sfPlayerVel.copy(ship.forward).multiplyScalar(ship.speed);
      firingAtPlayer = true;
      const dist = this.pos.distanceTo(ship.pos);
      if (dist < 82) {
        this.enterEvade(2.1 + this.rnd() * 1.2);
      } else {
        const leadT = Math.min(1.5, dist / 420);
        desired.copy(ship.pos).addScaledVector(targetVel, leadT).sub(this.pos).normalize();
        this.speed = lerp(this.speed, dist > 260 ? 148 : 116, 1 - Math.exp(-2.5 * dt));
      }
    } else if (this.targetFighter && this.targetFighter.alive) {
      const tf = this.targetFighter;
      targetPos = tf.pos;
      targetVel = tf.vel;
      const dist = this.pos.distanceTo(tf.pos);
      if (dist < 68) {
        this.enterEvade(1.7 + this.rnd() * 1.3);
      } else {
        const leadT = Math.min(1.4, dist / 430);
        desired.copy(tf.pos).addScaledVector(tf.vel, leadT).sub(this.pos).normalize();
        this.speed = lerp(this.speed, dist > 240 ? 144 : 118, 1 - Math.exp(-2.5 * dt));
      }
    }

    // Keep dogfighters inside the orbital battle sphere and safely above atmosphere
    const fromCenter = _sfTmpA.copy(this.pos).sub(this.sector.center);
    const radialDist = fromCenter.length();
    if (radialDist > 620) {
      desired.lerp(fromCenter.negate().normalize(), clamp((radialDist - 620) / 220, 0, 0.85)).normalize();
    }
    if (this.pos.y < ORBIT_Y - 210) {
      desired.y = Math.max(desired.y, 0.55);
      desired.normalize();
    } else if (this.pos.y > ORBIT_Y + 250) {
      desired.y = Math.min(desired.y, -0.45);
      desired.normalize();
    }

    // Capital-ship & asteroid hull avoidance so fighters bank cleanly around the Star Destroyer bridge & trenches
    _sfTmpA.copy(this.pos).addScaledVector(this.fwd, 88);
    if (this.sector.shipCollision(_sfTmpA, 20, _sfAvoid)) {
      desired.addScaledVector(_sfAvoid, 2.2).normalize();
    }

    // Smooth angular turn + dynamic Clone Wars banking roll
    _prevFwd.copy(this.fwd);
    const maxTurn = (this.team === 'ally' ? 1.85 : 1.72) * dt;
    const ang = this.fwd.angleTo(desired);
    if (ang > 1e-4) {
      this.fwd.lerp(desired, Math.min(1, maxTurn / ang)).normalize();
    }
    const turnSide = _prevFwd.cross(this.fwd).y;
    this.bankV = lerp(this.bankV, clamp(-turnSide * 58, -1.28, 1.28), 1 - Math.exp(-4.5 * dt));

    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.pos.addScaledVector(this.vel, dt);

    // Push out if a fighter still grazes a hull boundary
    if (this.sector.shipCollision(this.pos, 7, _sfAvoid)) {
      this.pos.addScaledVector(_sfAvoid, 14 * dt + 1.2);
      this.fwd.addScaledVector(_sfAvoid, 0.5).normalize();
    }

    // Engine plume pulse
    const plumeScale = 0.88 + (this.speed / 155) * 0.42 + Math.sin(this.game.time * 42 + this.index) * 0.06;
    for (let i = 0; i < this.plumes.length; i++) {
      this.plumes[i].scale.set(0.95, 0.95, plumeScale);
    }

    this.syncTransform();

    // Fire rapid laser bursts when lined up on target
    if (targetPos && this.fireCD <= 0 && this.sector.group.visible) {
      _sfTmpA.copy(targetPos).sub(this.pos);
      const dist = _sfTmpA.length();
      if (dist > 25 && dist < 560) {
        const aimAng = this.fwd.angleTo(_sfTmpA.divideScalar(dist));
        if (aimAng < (this.mode === 'strafe' ? 0.22 : 0.14)) {
          this.fireLaser(targetPos, targetVel, firingAtPlayer, boltPool);
          this.burstCount++;
          this.fireCD = this.burstCount % 4 === 0 ? 0.95 + this.rnd() * 0.65 : 0.13;
        }
      }
    }

    return this.chasingPlayer;
  }

  private fireLaser(
    targetPos: THREE.Vector3,
    targetVel: THREE.Vector3 | null,
    firingAtPlayer: boolean,
    boltPool: SpaceVisualBoltPool,
  ) {
    const count = this.muzzleOffsets.length;
    this.muzzleIdx = (this.muzzleIdx + 1) % count;
    this.muzzleTimers[this.muzzleIdx] = 0.06;
    this.muzzleFlashes[this.muzzleIdx].visible = true;

    const muzzle = _sfTmpA.copy(this.muzzleOffsets[this.muzzleIdx]).applyQuaternion(this.group.quaternion).add(this.pos);
    const boltSpeed = 430;
    const dist = muzzle.distanceTo(targetPos);
    const aim = _sfTmpB.copy(targetPos);
    if (targetVel) aim.addScaledVector(targetVel, (dist / boltSpeed) * 0.82);
    const spread = firingAtPlayer ? 6.5 : 4.2;
    aim.x += (this.rnd() - 0.5) * spread;
    aim.y += (this.rnd() - 0.5) * spread;
    aim.z += (this.rnd() - 0.5) * spread;

    const vel = aim.sub(muzzle).normalize().multiplyScalar(boltSpeed);
    const color = this.team === 'ally' ? 0xff4646 : 0x3eff5c;

    if (firingAtPlayer && this.team === 'enemy') {
      // Real enemy projectile so player shields/hull & deflection/HUD warnings react natively
      this.game.bolts.fire(muzzle, vel, 'enemy', {
        color,
        damage: this.elite ? 7 : 5,
        life: 2.1,
        length: 5.5,
        width: 1.7,
      });
    } else {
      boltPool.spawn(muzzle, vel, {
        color,
        length: 6.2,
        width: 1.7,
        life: 1.55,
        role: this.team === 'ally' ? 'ai_ally' : 'ai_enemy',
        damage: 11,
        impactOnExpire: this.mode === 'strafe',
        impactColor: this.team === 'ally' ? 0x6ad8ff : 0xff9448,
      });
    }

    if (this.game.camera.position.distanceToSquared(this.pos) < 380 * 380) {
      this.game.audio.blaster(this.pos);
    }
  }

  private syncTransform() {
    _mat4.lookAt(
      _sfOrigin,
      _sfTmpA.copy(this.fwd).negate(),
      _upUnit,
    );
    _q1.setFromRotationMatrix(_mat4);
    _q2.setFromAxisAngle(_fwdUnit, this.bankV);
    this.group.quaternion.copy(_q1).multiply(_q2);
    this.group.position.copy(this.pos);
  }
}

// ============================================================================
// SpaceSector — Seamless Atmosphere-to-Orbit Transition & Capital Fleet Battle
// ============================================================================
interface OrbitalAsteroid {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  radius: number;
  rotAxis: THREE.Vector3;
  rotSpeed: number;
}

export class SpaceSector {
  /** Orbital capital-ship & dogfight battle container (visible whenever altitude > 220 m). */
  readonly group = new THREE.Group();
  readonly center = new THREE.Vector3(0, ORBIT_Y, -120);
  readonly starDestroyerPos = new THREE.Vector3(0, ORBIT_Y + 25, -340);
  readonly starDestroyerYaw = 0.25;
  readonly allianceCruiserPos = new THREE.Vector3(230, ORBIT_Y - 25, 190);
  readonly escortFrigatePos = new THREE.Vector3(-240, ORBIT_Y + 75, -140);

  spaceFactor = 0;
  inSpace = false;
  kills = 0;

  /** All enemy space TIE Interceptors + destructible Star Destroyer subsystems. */
  readonly targets: SpaceTarget[] = [];

  private readonly rnd = mulberry32(2003077);
  private readonly bgColor = new THREE.Color(0x9cc6e8);

  // Sky / Celestial environment objects
  private atmosphereDome!: THREE.Mesh;
  private atmosphereDomeMat!: THREE.MeshBasicMaterial;
  private starGroup = new THREE.Group();
  private starFineMat!: THREE.PointsMaterial;
  private starBrightMat!: THREE.PointsMaterial;
  private nebulaMats: THREE.SpriteMaterial[] = [];
  private planetLimbGroup = new THREE.Group();
  private planetLimbMats: { mat: THREE.Material; baseOpacity: number }[] = [];

  // Cached scene references (safe fallback if WorldBuild sky/hemi are added or present in scene)
  private cachedSky: THREE.Object3D | null = null;
  private cachedHemi: THREE.HemisphereLight | null = null;

  // Transition state & toast hysteresis
  private prevAltitude: number | null = null;
  private streakAcc = 0;
  private upperAtmoToasted = false;
  private orbitToasted = false;
  private visitedSpace = false;

  // Capital ship transforms & animated elements
  private readonly sdGroup = new THREE.Group();
  private readonly sdCos = Math.cos(0.25);
  private readonly sdSin = Math.sin(0.25);
  private readonly cruiserGroup = new THREE.Group();
  private readonly cruiserInvQuat = new THREE.Quaternion();
  private readonly frigateGroup = new THREE.Group();
  private readonly frigateInvQuat = new THREE.Quaternion();

  private readonly subsystems: CapitalSubsystem[] = [];
  private readonly sdEnginePlumes: THREE.Mesh[] = [];
  private readonly cruiserMuzzles: THREE.Vector3[] = [];
  private readonly cruiserEnginePlumes: THREE.Mesh[] = [];
  private readonly frigateMuzzles: THREE.Vector3[] = [];
  private readonly frigateEnginePlumes: THREE.Mesh[] = [];
  private readonly asteroids: OrbitalAsteroid[] = [];

  // Battle pools, AI squadrons & timers
  private readonly visualBolts: SpaceVisualBoltPool;
  private readonly friendlyFighters: SpaceFighter[] = [];
  private readonly enemyFighters: SpaceFighter[] = [];
  private sdSalvoCD = 0.2;
  private allianceSalvoCD = 0.25;
  private flakCD = 1.0;
  private sdResetTimer = 0;
  private crippledSparkCD = 0;

  constructor(private readonly game: Game) {
    this.game.scene.background = this.bgColor;

    this.buildAtmosphereAndCelestialSphere();
    this.buildPlanetHorizonLimb();

    this.group.visible = false;
    this.game.scene.add(this.group);

    this.buildStarDestroyer();
    this.buildAllianceCruiser();
    this.buildEscortFrigate();
    this.buildOrbitalAsteroids();

    // Update world matrices once so subsystem positions & inverse transforms are immediately valid
    this.group.updateMatrixWorld(true);
    for (const sub of this.subsystems) {
      sub.syncWorldPos();
      this.targets.push(sub);
    }

    this.visualBolts = new SpaceVisualBoltPool(this.group, 96);

    // 8 Friendly Alliance A-Wings
    for (let i = 0; i < 8; i++) {
      this.friendlyFighters.push(new SpaceFighter(this, this.game, 'ally', i, false, this.rnd));
    }
    // 10 Hostile Imperial TIE Interceptors (first 3 with crimson elite squadron stripes!)
    for (let i = 0; i < 10; i++) {
      const tie = new SpaceFighter(this, this.game, 'enemy', i, i < 3, this.rnd);
      this.enemyFighters.push(tie);
      this.targets.push(tie);
    }
  }

  // --------------------------------------------------------------------------
  // Coordinate Helpers for the Imperial Star Destroyer
  // --------------------------------------------------------------------------
  sdLocalToWorld(lx: number, ly: number, lz: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(
      this.starDestroyerPos.x + lx * this.sdCos + lz * this.sdSin,
      this.starDestroyerPos.y + ly,
      this.starDestroyerPos.z - lx * this.sdSin + lz * this.sdCos,
    );
  }

  sdLocalDirToWorld(dx: number, dy: number, dz: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(dx * this.sdCos + dz * this.sdSin, dy, -dx * this.sdSin + dz * this.sdCos);
  }

  private worldToSdLocal(p: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
    const dx = p.x - this.starDestroyerPos.x;
    const dy = p.y - this.starDestroyerPos.y;
    const dz = p.z - this.starDestroyerPos.z;
    return out.set(dx * this.sdCos - dz * this.sdSin, dy, dx * this.sdSin + dz * this.sdCos);
  }

  // --------------------------------------------------------------------------
  // Celestial Sphere: Atmosphere Dome, 2,400 Stars, Nebulae & Planet Limb
  // --------------------------------------------------------------------------
  private makeGlowTexture(innerRgba: string, midRgba: string, outerRgba = 'rgba(0,0,0,0)', size = 64): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d')!;
    const h = size / 2;
    const g = ctx.createRadialGradient(h, h, 0, h, h, h);
    g.addColorStop(0, innerRgba);
    g.addColorStop(0.38, midRgba);
    g.addColorStop(1, outerRgba);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildAtmosphereAndCelestialSphere() {
    // 1. Translucent atmospheric horizon dome (seamless bridge from Sky shader -> deep black space)
    const domeGeo = new THREE.SphereGeometry(6800, 36, 24);
    const posAttr = domeGeo.attributes.position;
    const domeColors = new Float32Array(posAttr.count * 3);
    const cZenith = new THREE.Color(0x02050e);
    const cUpper = new THREE.Color(0x0a1838);
    const cHorizon = new THREE.Color(0x4d9be3);
    const cNadir = new THREE.Color(0x061124);

    for (let i = 0; i < posAttr.count; i++) {
      const ny = posAttr.getY(i) / 6800; // -1..+1
      if (ny >= 0.30) {
        _c1.copy(cUpper).lerp(cZenith, smoothstep(0.30, 0.72, ny));
      } else if (ny >= -0.02) {
        _c1.copy(cHorizon).lerp(cUpper, smoothstep(-0.02, 0.30, ny));
      } else {
        _c1.copy(cNadir).lerp(cHorizon, smoothstep(-0.26, -0.02, ny));
      }
      domeColors[i * 3] = _c1.r;
      domeColors[i * 3 + 1] = _c1.g;
      domeColors[i * 3 + 2] = _c1.b;
    }
    domeGeo.setAttribute('color', new THREE.BufferAttribute(domeColors, 3));

    this.atmosphereDomeMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    this.atmosphereDome = new THREE.Mesh(domeGeo, this.atmosphereDomeMat);
    this.atmosphereDome.renderOrder = -10;
    this.atmosphereDome.frustumCulled = false;
    this.atmosphereDome.visible = false;
    this.game.scene.add(this.atmosphereDome);

    // 2. 3D Starfield (~2,400 crisp stars in spherical shell radius 2600..4200: white, pale cyan, warm gold)
    const starTex = this.makeGlowTexture('rgba(255,255,255,1)', 'rgba(220,242,255,0.58)', 'rgba(255,255,255,0)', 32);
    const palette = [
      new THREE.Color(0xffffff),
      new THREE.Color(0xeaf6ff),
      new THREE.Color(0x9ee8ff),
      new THREE.Color(0xffe4a8),
      new THREE.Color(0xcfdcff),
    ];

    const buildStarLayer = (count: number, size: number, renderOrder: number) => {
      const positions = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const u = this.rnd() * 2 - 1;
        // Bias slightly toward upper & orbital sky while keeping full 3D sphere coverage
        const yNorm = u < -0.35 ? lerp(u, Math.abs(u), 0.35) : u;
        const theta = this.rnd() * Math.PI * 2;
        const rPlanar = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
        const rad = 2600 + this.rnd() * 1600; // 2600..4200
        positions[i * 3] = rPlanar * Math.cos(theta) * rad;
        positions[i * 3 + 1] = yNorm * rad;
        positions[i * 3 + 2] = rPlanar * Math.sin(theta) * rad;

        const baseCol = palette[Math.floor(this.rnd() * palette.length)];
        const bright = 0.72 + this.rnd() * 0.28;
        colors[i * 3] = baseCol.r * bright;
        colors[i * 3 + 1] = baseCol.g * bright;
        colors[i * 3 + 2] = baseCol.b * bright;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const m = new THREE.PointsMaterial({
        size,
        map: starTex,
        vertexColors: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
        fog: false,
      });
      const pts = new THREE.Points(g, m);
      pts.renderOrder = renderOrder;
      pts.frustumCulled = false;
      this.starGroup.add(pts);
      return m;
    };

    this.starFineMat = buildStarLayer(1960, 22, -8);
    this.starBrightMat = buildStarLayer(440, 38, -7);

    // 3. Subtle translucent additive blue-violet nebula clouds
    const nebulaSpecs: [string, string, number, number, number, number][] = [
      ['rgba(68,128,255,0.42)', 'rgba(42,68,190,0.14)', -1500, 950, -2500, 1750],
      ['rgba(132,74,255,0.36)', 'rgba(64,38,165,0.12)', -650, 1280, -2850, 1550],
      ['rgba(52,196,255,0.34)', 'rgba(28,88,196,0.11)', 1450, 860, -2400, 1650],
      ['rgba(108,82,245,0.32)', 'rgba(38,68,175,0.10)', 2200, 720, 1650, 1850],
      ['rgba(58,154,255,0.30)', 'rgba(32,56,150,0.10)', -2350, 820, 1400, 1700],
      ['rgba(146,88,255,0.28)', 'rgba(48,40,145,0.09)', 320, 1850, 2100, 1600],
    ];
    for (const [inner, mid, nx, ny, nz, scale] of nebulaSpecs) {
      const tex = this.makeGlowTexture(inner, mid, 'rgba(0,0,0,0)', 128);
      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const spr = new THREE.Sprite(mat);
      spr.position.set(nx, ny, nz);
      spr.scale.set(scale * 1.35, scale * 0.82, 1);
      spr.renderOrder = -9;
      this.starGroup.add(spr);
      this.nebulaMats.push(mat);
    }

    this.starGroup.position.set(0, ORBIT_Y, 0);
    this.starGroup.visible = false;
    this.game.scene.add(this.starGroup);
  }

  private buildPlanetHorizonLimb() {
    // Soft radial ring texture so Meridian Isle's planetary limb at (y = 580, radius = 1800) glows with zero hard edges
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 16;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 256, 0);
    grad.addColorStop(0.0, 'rgba(30,140,255,0)');
    grad.addColorStop(0.32, 'rgba(54,195,255,0.42)');
    grad.addColorStop(0.55, 'rgba(132,242,255,0.95)');
    grad.addColorStop(0.76, 'rgba(46,138,255,0.48)');
    grad.addColorStop(1.0, 'rgba(12,40,120,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 16);
    const ringTex = new THREE.CanvasTexture(c);
    ringTex.colorSpace = THREE.SRGBColorSpace;

    // Orient radial UVs from inner->outer radius on RingGeometry
    const ringGeo = new THREE.RingGeometry(1360, 2280, 96, 1);
    const pos = ringGeo.attributes.position;
    const uv = ringGeo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const r = Math.hypot(pos.getX(i), pos.getY(i));
      uv.setXY(i, clamp((r - 1360) / (2280 - 1360), 0, 1), 0.5);
    }
    ringGeo.rotateX(-Math.PI / 2);

    const ringMat = new THREE.MeshBasicMaterial({
      map: ringTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const limbDisk = new THREE.Mesh(ringGeo, ringMat);
    limbDisk.renderOrder = 2;
    this.planetLimbGroup.add(limbDisk);
    this.planetLimbMats.push({ mat: ringMat, baseOpacity: 0.58 });

    // Crisp bright cyan atmospheric curvature rim torus at exact radius 1800
    const rimMat = new THREE.MeshBasicMaterial({
      color: 0x6ef0ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const rimTorus = new THREE.Mesh(new THREE.TorusGeometry(1800, 20, 10, 96).rotateX(Math.PI / 2), rimMat);
    rimTorus.renderOrder = 2;
    this.planetLimbGroup.add(rimTorus);
    this.planetLimbMats.push({ mat: rimMat, baseOpacity: 0.36 });

    // Outer deep azure scattering wall cylinder for vertical depth when viewing horizon obliquely
    const wallGeo = new THREE.CylinderGeometry(1820, 1920, 115, 72, 1, true);
    const wallMat = new THREE.MeshBasicMaterial({
      color: 0x2a96ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const wallMesh = new THREE.Mesh(wallGeo, wallMat);
    wallMesh.position.y = -24;
    wallMesh.renderOrder = 2;
    this.planetLimbGroup.add(wallMesh);
    this.planetLimbMats.push({ mat: wallMat, baseOpacity: 0.16 });

    this.planetLimbGroup.position.set(0, 580, 0);
    this.planetLimbGroup.visible = false;
    this.game.scene.add(this.planetLimbGroup);
  }

  // --------------------------------------------------------------------------
  // 2003 Clone Wars Cel-Shaded Capital Ships & Orbital Asteroids
  // --------------------------------------------------------------------------
  private buildIonPlume(radius: number, length: number, coreHex = 0xdffbff, outerHex = 0x2ec4ff): THREE.Mesh {
    const outerMat = new THREE.MeshBasicMaterial({
      color: outerHex,
      transparent: true,
      opacity: 0.56,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: coreHex,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(
      new THREE.ConeGeometry(radius, length, 14, 1, true).translate(0, length / 2, 0).rotateX(-Math.PI / 2),
      outerMat,
    );
    const core = new THREE.Mesh(
      new THREE.ConeGeometry(radius * 0.56, length * 0.65, 12).translate(0, (length * 0.65) / 2, 0).rotateX(-Math.PI / 2),
      coreMat,
    );
    outer.add(core);
    return outer;
  }

  private buildStarDestroyer() {
    this.sdGroup.position.copy(this.starDestroyerPos);
    this.sdGroup.rotation.y = this.starDestroyerYaw;
    this.group.add(this.sdGroup);

    const hullLight = toonMat(0xd0d7e0);
    const hullMid = toonMat(0xa5b0be);
    const trenchSlate = toonMat(0x556070);
    const darkMetal = toonMat(0x232a35);
    const scorched = toonMat(0x1a1d22);
    const cyanWindow = new THREE.MeshBasicMaterial({ color: 0x92f4ff });
    const warmWindow = new THREE.MeshBasicMaterial({ color: 0xffe9b0 });
    const hangarField = new THREE.MeshBasicMaterial({ color: 0x62e6ff });
    const shieldCyan = new THREE.MeshBasicMaterial({ color: 0x56f0ff });
    const shieldAuraMat = new THREE.MeshBasicMaterial({
      color: 0x38d6ff,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const turboGreen = new THREE.MeshBasicMaterial({ color: 0x52ff74 });

    // 1. Sculpted 360m Triangular Wedge Hull (+Z bow at +185, -Z stern at -175, beam 224m)
    const wedgeShape = new THREE.Shape();
    wedgeShape.moveTo(0, 185);
    wedgeShape.lineTo(112, -135);
    wedgeShape.lineTo(86, -175);
    wedgeShape.lineTo(-86, -175);
    wedgeShape.lineTo(-112, -135);
    wedgeShape.closePath();

    const hullGeo = new THREE.ExtrudeGeometry(wedgeShape, {
      depth: 28,
      bevelEnabled: true,
      bevelThickness: 3.0,
      bevelSize: 2.2,
      bevelSegments: 1,
    });
    hullGeo.rotateX(Math.PI / 2);
    hullGeo.translate(0, 14, 0);

    // Taper wedge vertically toward the razor bow AND laterally toward the port/starboard trenches
    const hp = hullGeo.attributes.position;
    for (let i = 0; i < hp.count; i++) {
      const x = hp.getX(i);
      const y = hp.getY(i);
      const z = hp.getZ(i);
      const u = clamp((z + 175) / 360, 0, 1); // 0 at stern -> 1 at nose
      const maxEdgeX = z < -135 ? lerp(86, 112, (z + 175) / 40) : Math.max(2.5, lerp(112, 1.5, (z + 135) / 320));
      const latFrac = clamp(Math.abs(x) / maxEdgeX, 0, 1);
      const longScale = lerp(1.08, 0.14, Math.pow(u, 0.92));
      const latScale = 1.0 - 0.56 * Math.pow(latFrac, 0.9);
      hp.setY(i, y * longScale * latScale);
    }
    hullGeo.computeVertexNormals();

    const mainHull = new THREE.Mesh(hullGeo, hullLight);
    addInkOutline(mainHull, 1.014);
    this.sdGroup.add(mainHull);

    // Dorsal armor spine ridge & lateral dark mechanical side trenches
    const spine = new THREE.Mesh(new THREE.BoxGeometry(10, 4.2, 265), hullMid);
    spine.position.set(0, 12.2, 12);
    spine.rotation.x = 0.042;
    this.sdGroup.add(spine);

    for (const side of [-1, 1]) {
      const trenchLen = 336;
      const trenchAngle = Math.atan2(112, 320); // ~0.337 rad
      const trench = new THREE.Mesh(new THREE.BoxGeometry(5.5, 5.2, trenchLen), darkMetal);
      trench.position.set(side * 55, 0, 24);
      trench.rotation.y = side * -trenchAngle;
      this.sdGroup.add(trench);

      // Micro city-light viewport clusters along the lateral trenches for colossal scale
      for (let k = 0; k < 10; k++) {
        const f = (k + 0.5) / 10;
        const wz = lerp(-124, 162, f);
        const wx = side * lerp(108, 9, f);
        const lit = new THREE.Mesh(
          new THREE.BoxGeometry(1.4, 0.95, 9.5),
          k % 3 === 0 ? warmWindow : cyanWindow,
        );
        lit.position.set(wx, 0.3, wz);
        lit.rotation.y = side * -trenchAngle;
        this.sdGroup.add(lit);
      }
    }

    // 2. Ventral Illuminated Main Hangar Bay Recess + Secondary Forward Bay + Aft Reactor Bulb
    const hangarFrame = new THREE.Mesh(new THREE.BoxGeometry(46, 7.5, 78), darkMetal);
    hangarFrame.position.set(0, -8.5, 46);
    addInkOutline(hangarFrame, 1.022);
    const hangarVoid = new THREE.Mesh(new THREE.BoxGeometry(36, 4.5, 68), scorched);
    hangarVoid.position.set(0, -10.8, 46);
    const hangarGlowMesh = new THREE.Mesh(new THREE.PlaneGeometry(33, 64).rotateX(Math.PI / 2), hangarField);
    hangarGlowMesh.position.set(0, -12.8, 46);
    // Secondary forward launch bay
    const fwdBay = new THREE.Mesh(new THREE.BoxGeometry(20, 5.2, 24), darkMetal);
    fwdBay.position.set(0, -6.5, 108);
    const fwdBayGlow = new THREE.Mesh(new THREE.PlaneGeometry(15, 19).rotateX(Math.PI / 2), hangarField);
    fwdBayGlow.position.set(0, -9.2, 108);
    // Aft ventral solar ionization reactor bulb
    const reactorDome = new THREE.Mesh(
      new THREE.SphereGeometry(21, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55).rotateX(Math.PI),
      hullMid,
    );
    reactorDome.position.set(0, -12.5, -58);
    addInkOutline(reactorDome, 1.025);
    this.sdGroup.add(hangarFrame, hangarVoid, hangarGlowMesh, fwdBay, fwdBayGlow, reactorDome);

    // 3. Stepped Dorsal Command Superstructure Terraces (3 graphic cel-shaded tiers)
    const tiers: [number, number, number, number, number, number][] = [
      // [rearHalfW, frontHalfW, zRear, zFront, yBase, height]
      [54, 18, -148, 42, 13.5, 6.5],
      [38, 12, -138, 14, 20.0, 5.8],
      [24, 8, -128, -18, 25.8, 5.2],
    ];
    tiers.forEach(([rw, fw, zr, zf, yb, th], idx) => {
      const ts = new THREE.Shape();
      ts.moveTo(-fw, zf);
      ts.lineTo(fw, zf);
      ts.lineTo(rw, zr);
      ts.lineTo(-rw, zr);
      ts.closePath();
      const tg = new THREE.ExtrudeGeometry(ts, { depth: th, bevelEnabled: true, bevelThickness: 0.8, bevelSize: 0.8, bevelSegments: 1 });
      tg.rotateX(Math.PI / 2);
      tg.translate(0, yb + th, 0);
      const tm = new THREE.Mesh(tg, idx % 2 === 0 ? hullMid : hullLight);
      addInkOutline(tm, 1.02);
      this.sdGroup.add(tm);

      // Recessed dark greeble fascia & glowing command window slits on each step
      const fascia = new THREE.Mesh(new THREE.BoxGeometry(fw * 1.65, th * 0.55, 1.8), trenchSlate);
      fascia.position.set(0, yb + th * 0.48, zf + 0.3);
      const slit = new THREE.Mesh(new THREE.BoxGeometry(fw * 1.25, 0.85, 2.0), cyanWindow);
      slit.position.set(0, yb + th * 0.52, zf + 0.35);
      this.sdGroup.add(fascia, slit);
    });

    // 4. Tall Bridge Neck + Wide Horizontal Hammerhead Bridge Tower + Glowing Cyan Slit Windows
    const bridgeNeck = new THREE.Mesh(new THREE.BoxGeometry(17, 25, 13), trenchSlate);
    bridgeNeck.position.set(0, 41.5, -112);
    bridgeNeck.rotation.x = -0.10;
    addInkOutline(bridgeNeck, 1.028);

    const neckSpine = new THREE.Mesh(new THREE.BoxGeometry(6.5, 26, 15.5), hullMid);
    neckSpine.position.set(0, 41.5, -112);
    neckSpine.rotation.x = -0.10;

    // Wide horizontal hammerhead bridge module (58m wide!)
    const bridgeShape = new THREE.Shape();
    bridgeShape.moveTo(-22, 6.5);
    bridgeShape.lineTo(22, 6.5);
    bridgeShape.lineTo(29, 1.2);
    bridgeShape.lineTo(29, -2.5);
    bridgeShape.lineTo(23, -6.5);
    bridgeShape.lineTo(-23, -6.5);
    bridgeShape.lineTo(-29, -2.5);
    bridgeShape.lineTo(-29, 1.2);
    bridgeShape.closePath();
    const bridgeGeo = new THREE.ExtrudeGeometry(bridgeShape, {
      depth: 16,
      bevelEnabled: true,
      bevelThickness: 1.2,
      bevelSize: 1.0,
      bevelSegments: 1,
    });
    bridgeGeo.translate(0, 0, -8);
    const bridgeTower = new THREE.Mesh(bridgeGeo, hullLight);
    bridgeTower.position.set(0, 58, -110);
    addInkOutline(bridgeTower, 1.022);

    // Forward recessed command viewport bay + glowing cyan bridge slit windows
    const bridgeVisorRecess = new THREE.Mesh(new THREE.BoxGeometry(34, 4.4, 2.2), darkMetal);
    bridgeVisorRecess.position.set(0, 58.4, -101.2);
    const mainBridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(28, 1.35, 2.5), cyanWindow);
    mainBridgeSlit.position.set(0, 59.0, -101.0);
    const lowerBridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(20, 0.75, 2.5), cyanWindow);
    lowerBridgeSlit.position.set(0, 57.1, -101.0);
    this.sdGroup.add(bridgeNeck, neckSpine, bridgeTower, bridgeVisorRecess, mainBridgeSlit, lowerBridgeSlit);

    // 5. Two Destructible Deflector Shield Generator Domes atop the Bridge (hp = 160 each)
    for (const side of [-1, 1]) {
      const label = side > 0 ? 'Star Destroyer Port Shield Dome' : 'Star Destroyer Starboard Shield Dome';
      const root = new THREE.Group();
      root.position.set(side * 20, 69.5, -110);
      this.sdGroup.add(root);

      const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 4.6, 5.2, 8), trenchSlate);
      pedestal.position.y = -3.8;
      root.add(pedestal);

      const intact = new THREE.Group();
      const dome = new THREE.Mesh(new THREE.IcosahedronGeometry(6.8, 1), hullLight);
      addInkOutline(dome, 1.035);
      const eqRing = new THREE.Mesh(new THREE.TorusGeometry(7.5, 0.52, 8, 24).rotateX(Math.PI / 2), shieldCyan);
      const vertVane1 = new THREE.Mesh(new THREE.TorusGeometry(7.1, 0.25, 6, 18), shieldCyan);
      const aura = new THREE.Mesh(new THREE.SphereGeometry(9.4, 14, 10), shieldAuraMat);
      intact.add(dome, eqRing, vertVane1, aura);

      const wreck = new THREE.Group();
      const crater = new THREE.Mesh(new THREE.DodecahedronGeometry(4.2, 0), scorched);
      crater.scale.set(1.1, 0.55, 1.1);
      crater.position.y = -1.5;
      const shard1 = new THREE.Mesh(new THREE.BoxGeometry(1.2, 4.2, 1.0), darkMetal);
      shard1.position.set(1.2, 0.4, 0.5);
      shard1.rotation.z = -0.4;
      wreck.add(crater, shard1);

      root.add(intact, wreck);

      this.subsystems.push(
        new CapitalSubsystem(
          'shield_dome',
          label,
          160,
          12.5,
          root,
          intact,
          wreck,
          null,
          new THREE.Vector3(0, 0, 0),
          aura,
          (sub, destroyed) => this.handleSubsystemHit(sub, destroyed),
        ),
      );
    }

    // 6. Six Destructible Heavy Turbolaser Batteries along the Dorsal Trenches (hp = 90 each)
    const batteryCoords: [number, number, number][] = [
      [44, 16.5, -88],
      [-44, 16.5, -88],
      [35, 15.8, -36],
      [-35, 15.8, -36],
      [25, 14.8, 16],
      [-25, 14.8, 16],
    ];
    batteryCoords.forEach(([bx, by, bz], idx) => {
      const side = bx >= 0 ? 1 : -1;
      const root = new THREE.Group();
      root.position.set(bx, by, bz);
      this.sdGroup.add(root);

      const barbette = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 5.8, 3.6, 8), trenchSlate);
      barbette.position.y = -1.2;
      addInkOutline(barbette, 1.03);
      root.add(barbette);

      const intact = new THREE.Group();
      const pivot = new THREE.Group();
      pivot.rotation.y = side > 0 ? 0.38 : -0.18;

      const house = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.6, 7.6), hullMid);
      house.position.y = 1.6;
      addInkOutline(house, 1.035);

      const capRing = new THREE.Mesh(new THREE.TorusGeometry(3.8, 0.28, 6, 16).rotateX(Math.PI / 2), turboGreen);
      capRing.position.y = 0.2;

      for (const gx of [-1.85, 1.85]) {
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.58, 9.2, 8).rotateX(Math.PI / 2), darkMetal);
        barrel.position.set(gx, 2.1, 5.2);
        barrel.rotation.x = -0.12;
        const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 1.1, 8).rotateX(Math.PI / 2), turboGreen);
        tip.position.set(gx, 2.6, 9.6);
        pivot.add(barrel, tip);
      }
      pivot.add(house, capRing);
      intact.add(pivot);

      const wreck = new THREE.Group();
      const burnt = new THREE.Mesh(new THREE.DodecahedronGeometry(3.5, 0), scorched);
      burnt.scale.set(1.2, 0.6, 1.2);
      burnt.position.y = 0.8;
      const bentBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.5, 5.5, 6).rotateX(Math.PI / 2), scorched);
      bentBarrel.position.set(0.8, 1.4, 2.6);
      bentBarrel.rotation.set(0.35, 0.4, 0);
      wreck.add(burnt, bentBarrel);

      root.add(intact, wreck);

      this.subsystems.push(
        new CapitalSubsystem(
          'turbolaser',
          `Heavy Turbolaser Battery #${idx + 1}`,
          90,
          9.5,
          root,
          intact,
          wreck,
          pivot,
          new THREE.Vector3(0, 2.5, 10.2),
          capRing,
          (sub, destroyed) => this.handleSubsystemHit(sub, destroyed),
        ),
      );
    });

    // 7. Stern Bulkhead: 3 Massive Glowing Cyan Main Ion Engines + 4 Auxiliary Engine Nozzles
    const sternPlate = new THREE.Mesh(new THREE.BoxGeometry(162, 22, 6), darkMetal);
    sternPlate.position.set(0, 0.5, -174);
    this.sdGroup.add(sternPlate);

    const ionDiscMat = new THREE.MeshBasicMaterial({ color: 0xbaf6ff });
    for (const mx of [-42, 0, 42]) {
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(12.5, 14.8, 18, 16).rotateX(Math.PI / 2), trenchSlate);
      bell.position.set(mx, 1.0, -181);
      addInkOutline(bell, 1.028);
      const inner = new THREE.Mesh(new THREE.CircleGeometry(11.4, 18), ionDiscMat);
      inner.position.set(mx, 1.0, -190.2);
      inner.rotation.y = Math.PI;
      const plume = this.buildIonPlume(12.2, 46);
      plume.position.set(mx, 1.0, -190);
      this.sdGroup.add(bell, inner, plume);
      this.sdEnginePlumes.push(plume);
    }
    for (const [ax, ay] of [
      [-68, 2.5],
      [-21, -3.5],
      [21, -3.5],
      [68, 2.5],
    ]) {
      const auxBell = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 7.6, 12, 12).rotateX(Math.PI / 2), darkMetal);
      auxBell.position.set(ax, ay, -179);
      addInkOutline(auxBell, 1.03);
      const auxDisc = new THREE.Mesh(new THREE.CircleGeometry(5.5, 14), ionDiscMat);
      auxDisc.position.set(ax, ay, -185.2);
      auxDisc.rotation.y = Math.PI;
      const auxPlume = this.buildIonPlume(5.8, 24);
      auxPlume.position.set(ax, ay, -185);
      this.sdGroup.add(auxBell, auxDisc, auxPlume);
      this.sdEnginePlumes.push(auxPlume);
    }
  }

  private buildAllianceCruiser() {
    // ~190m long 2003 Clone Wars cel-shaded Republic/Alliance Flagship Cruiser (crimson & cream livery)
    this.cruiserGroup.position.copy(this.allianceCruiserPos);
    this.cruiserGroup.rotation.set(0.03, -2.52, -0.08, 'YXZ');
    this.cruiserGroup.updateMatrixWorld(true);
    this.cruiserInvQuat.copy(this.cruiserGroup.quaternion).invert();
    this.group.add(this.cruiserGroup);

    const cream = toonMat(0xe8e2d5);
    const crimson = toonMat(0xc2272c);
    const slate = toonMat(0x5b6675);
    const dark = toonMat(0x232934);
    const bridgeCyan = new THREE.MeshBasicMaterial({ color: 0x8ff5ff });
    const ionDiscMat = new THREE.MeshBasicMaterial({ color: 0xbef7ff });

    // Sleek 190m spearhead cruiser hull (-95..+95)
    const hullShape = new THREE.Shape();
    hullShape.moveTo(0, 95);
    hullShape.lineTo(10, 84);
    hullShape.lineTo(25, 18);
    hullShape.lineTo(28, -32);
    hullShape.lineTo(20, -90);
    hullShape.lineTo(-20, -90);
    hullShape.lineTo(-28, -32);
    hullShape.lineTo(-25, 18);
    hullShape.lineTo(-10, 84);
    hullShape.closePath();

    const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
      depth: 18,
      bevelEnabled: true,
      bevelThickness: 2.6,
      bevelSize: 2.2,
      bevelSegments: 1,
    });
    hullGeo.rotateX(Math.PI / 2);
    hullGeo.translate(0, 9, 0);

    const hp = hullGeo.attributes.position;
    for (let i = 0; i < hp.count; i++) {
      const x = hp.getX(i);
      const y = hp.getY(i);
      const z = hp.getZ(i);
      const fwdT = smoothstep(20, 95, z);
      const latT = clamp(Math.abs(x) / 30, 0, 1);
      hp.setY(i, y * (1 - 0.48 * fwdT) * (1 - 0.34 * latT));
    }
    hullGeo.computeVertexNormals();

    const hull = new THREE.Mesh(hullGeo, cream);
    addInkOutline(hull, 1.018);
    this.cruiserGroup.add(hull);

    // Bold crimson Clone Wars Republic/Alliance prow armor & dorsal command stripe
    const prowCap = new THREE.Mesh(new THREE.BoxGeometry(15.5, 10.5, 36), crimson);
    prowCap.position.set(0, 0.5, 72);
    addInkOutline(prowCap, 1.025);
    const dorsalStripe = new THREE.Mesh(new THREE.BoxGeometry(11.5, 3.2, 148), crimson);
    dorsalStripe.position.set(0, 10.2, 4);
    const keelFin = new THREE.Mesh(new THREE.BoxGeometry(6.5, 7.5, 86), slate);
    keelFin.position.set(0, -10.8, -10);
    addInkOutline(keelFin, 1.024);
    this.cruiserGroup.add(prowCap, dorsalStripe, keelFin);

    // Broadside Gun Decks + Heavy Sponsons (store world muzzles for broadside salvos!)
    const localMuzzles: THREE.Vector3[] = [];
    for (const side of [-1, 1]) {
      const sponson = new THREE.Mesh(new THREE.BoxGeometry(8.5, 7.2, 74), slate);
      sponson.position.set(side * 28.5, 0.5, -8);
      addInkOutline(sponson, 1.028);
      const crimsonBand = new THREE.Mesh(new THREE.BoxGeometry(9.0, 2.2, 54), crimson);
      crimsonBand.position.set(side * 28.6, 1.2, -6);
      this.cruiserGroup.add(sponson, crimsonBand);

      for (const gz of [-30, -8, 16, 42]) {
        const turret = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.8, 4.8), cream);
        turret.position.set(side * 25, 6.2, gz);
        addInkOutline(turret, 1.035);
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 6.4, 6).rotateX(Math.PI / 2), dark);
        barrel.position.set(side * 26.2, 6.6, gz + 3.4);
        this.cruiserGroup.add(turret, barrel);
        localMuzzles.push(new THREE.Vector3(side * 26.5, 6.8, gz + 6.5));
      }
    }

    // Dorsal Command Spire with glowing cyan bridge windows
    const spireNeck = new THREE.Mesh(new THREE.BoxGeometry(9.5, 14, 15), slate);
    spireNeck.position.set(0, 16.5, -46);
    spireNeck.rotation.x = -0.14;
    addInkOutline(spireNeck, 1.03);

    const spireBridge = new THREE.Mesh(new THREE.BoxGeometry(24, 6.2, 12), cream);
    spireBridge.position.set(0, 24.8, -48);
    addInkOutline(spireBridge, 1.03);

    const spireCap = new THREE.Mesh(new THREE.BoxGeometry(18, 2.0, 10), crimson);
    spireCap.position.set(0, 28.5, -48.5);
    const bridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(19, 1.2, 12.6), bridgeCyan);
    bridgeSlit.position.set(0, 25.2, -47.9);
    this.cruiserGroup.add(spireNeck, spireBridge, spireCap, bridgeSlit);

    // Twin Massive Glowing Cyan Rear Engines + 2 Outboard Trim Nozzles
    for (const side of [-1, 1]) {
      const mainPod = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 8.4, 22, 14).rotateX(Math.PI / 2), slate);
      mainPod.position.set(side * 10.5, 1.2, -89);
      addInkOutline(mainPod, 1.03);
      const glow = new THREE.Mesh(new THREE.CircleGeometry(6.5, 16), ionDiscMat);
      glow.position.set(side * 10.5, 1.2, -100.2);
      glow.rotation.y = Math.PI;
      const plume = this.buildIonPlume(6.8, 30);
      plume.position.set(side * 10.5, 1.2, -100);

      const trimPod = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 4.4, 15, 12).rotateX(Math.PI / 2), dark);
      trimPod.position.set(side * 21.5, -0.5, -87);
      const trimGlow = new THREE.Mesh(new THREE.CircleGeometry(3.3, 12), ionDiscMat);
      trimGlow.position.set(side * 21.5, -0.5, -94.7);
      trimGlow.rotation.y = Math.PI;
      const trimPlume = this.buildIonPlume(3.5, 16);
      trimPlume.position.set(side * 21.5, -0.5, -94.6);

      this.cruiserGroup.add(mainPod, glow, plume, trimPod, trimGlow, trimPlume);
      this.cruiserEnginePlumes.push(plume, trimPlume);
    }

    this.cruiserGroup.updateMatrixWorld(true);
    for (const lm of localMuzzles) {
      this.cruiserMuzzles.push(lm.applyMatrix4(this.cruiserGroup.matrixWorld));
    }
  }

  private buildEscortFrigate() {
    // ~110m long Alliance Escort Frigate flanking the Star Destroyer at (-240, ORBIT_Y + 75, -140)
    this.frigateGroup.position.copy(this.escortFrigatePos);
    this.frigateGroup.rotation.set(-0.04, 2.22, 0.07, 'YXZ');
    this.frigateGroup.updateMatrixWorld(true);
    this.frigateInvQuat.copy(this.frigateGroup.quaternion).invert();
    this.group.add(this.frigateGroup);

    const cream = toonMat(0xe5dfd2);
    const goldAccent = toonMat(0xd99b2e);
    const crimson = toonMat(0xb9282c);
    const slate = toonMat(0x5a6574);
    const dark = toonMat(0x232a34);
    const cyanLit = new THREE.MeshBasicMaterial({ color: 0x8ef4ff });
    const ionDiscMat = new THREE.MeshBasicMaterial({ color: 0xbaf6ff });

    // Forward armored hammerhead prow (+10..+55) + deep ventral keel blade
    const prow = new THREE.Mesh(new THREE.BoxGeometry(22, 16, 44), cream);
    prow.position.set(0, 1, 33);
    addInkOutline(prow, 1.024);

    const noseWedge = new THREE.Mesh(new THREE.BoxGeometry(16, 10, 12), crimson);
    noseWedge.position.set(0, 1, 53);
    addInkOutline(noseWedge, 1.03);

    const goldChevron = new THREE.Mesh(new THREE.BoxGeometry(22.6, 3.2, 24), goldAccent);
    goldChevron.position.set(0, 3.8, 32);

    const ventralBlade = new THREE.Mesh(new THREE.BoxGeometry(5.2, 24, 24), slate);
    ventralBlade.position.set(0, -17, 30);
    addInkOutline(ventralBlade, 1.03);

    const bladeWindow = new THREE.Mesh(new THREE.BoxGeometry(5.6, 6.5, 1.8), cyanLit);
    bladeWindow.position.set(0, -21, 42.1);

    // Reinforced central connecting spinal spar (-26..+12)
    const spine = new THREE.Mesh(new THREE.BoxGeometry(8.5, 8.2, 42), slate);
    spine.position.set(0, 1.5, -8);
    addInkOutline(spine, 1.03);

    // Aft engineering & reactor block (-55..-24) + dorsal bridge pod
    const aftBlock = new THREE.Mesh(new THREE.BoxGeometry(25, 15, 32), cream);
    aftBlock.position.set(0, 2, -39);
    addInkOutline(aftBlock, 1.024);

    const bridgePod = new THREE.Mesh(new THREE.BoxGeometry(13, 6, 12), slate);
    bridgePod.position.set(0, 12, -36);
    addInkOutline(bridgePod, 1.035);
    const podSlit = new THREE.Mesh(new THREE.BoxGeometry(10, 1.1, 12.4), cyanLit);
    podSlit.position.set(0, 12.6, -35.9);

    this.frigateGroup.add(prow, noseWedge, goldChevron, ventralBlade, bladeWindow, spine, aftBlock, bridgePod, podSlit);

    // 3 Glowing Cyan Rear Thrusters at z = -55
    for (const ex of [-7.8, 0, 7.8]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 4.3, 10, 12).rotateX(Math.PI / 2), dark);
      pod.position.set(ex, 2, -55);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(3.2, 12), ionDiscMat);
      disc.position.set(ex, 2, -60.2);
      disc.rotation.y = Math.PI;
      const plume = this.buildIonPlume(3.4, 18);
      plume.position.set(ex, 2, -60);
      this.frigateGroup.add(pod, disc, plume);
      this.frigateEnginePlumes.push(plume);
    }

    this.frigateGroup.updateMatrixWorld(true);
    for (const side of [-1, 1]) {
      this.frigateMuzzles.push(new THREE.Vector3(side * 12, 3, 36).applyMatrix4(this.frigateGroup.matrixWorld));
    }
  }

  private buildOrbitalAsteroids() {
    const rockMatA = toonMat(0x59606c);
    const rockMatB = toonMat(0x434954);

    for (let i = 0; i < 14; i++) {
      const angle = (i / 14) * Math.PI * 2 + this.rnd() * 0.32;
      const dist = 365 + this.rnd() * 310;
      const radius = 9 + this.rnd() * 19;
      const geo = new THREE.IcosahedronGeometry(radius, 1);
      const pos = geo.attributes.position;
      // Deterministic faceted perturbation so every asteroid is an angular Clone Wars rock
      const sx = 0.78 + this.rnd() * 0.5;
      const sy = 0.65 + this.rnd() * 0.5;
      const sz = 0.78 + this.rnd() * 0.5;
      for (let k = 0; k < pos.count; k++) {
        const vx = pos.getX(k);
        const vy = pos.getY(k);
        const vz = pos.getZ(k);
        const bump = 0.84 + 0.30 * Math.sin(vx * 0.37 + vy * 0.51 + i) * Math.cos(vz * 0.41 - i);
        pos.setXYZ(k, vx * sx * bump, vy * sy * bump, vz * sz * bump);
      }
      geo.computeVertexNormals();

      const mesh = new THREE.Mesh(geo, i % 2 === 0 ? rockMatA : rockMatB);
      addInkOutline(mesh, 1.032);
      const worldPos = new THREE.Vector3(
        this.center.x + Math.cos(angle) * dist,
        ORBIT_Y + (this.rnd() - 0.5) * 230,
        this.center.z + Math.sin(angle) * dist,
      );
      mesh.position.copy(worldPos);
      mesh.rotation.set(this.rnd() * 6, this.rnd() * 6, this.rnd() * 6);
      this.group.add(mesh);

      this.asteroids.push({
        mesh,
        pos: worldPos,
        radius: radius * Math.max(sx, sy, sz),
        rotAxis: new THREE.Vector3(this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5).normalize(),
        rotSpeed: 0.05 + this.rnd() * 0.14,
      });
    }
  }

  // --------------------------------------------------------------------------
  // Subsystem Damage, Celebratory Bridge Explosion & 45s Reset
  // --------------------------------------------------------------------------
  private handleSubsystemHit(sub: CapitalSubsystem, destroyed: boolean) {
    sub.syncWorldPos();
    if (!destroyed) {
      this.game.fx.burst(sub.pos, sub.kind === 'shield_dome' ? 0x62f0ff : 0x70ff88, 16, 12, { life: 0.35, gravity: 0 });
      return;
    }

    this.kills++;
    const isDome = sub.kind === 'shield_dome';
    this.game.fx.explosion(sub.pos, isDome ? 3.8 : 2.6);
    this.game.fx.flash(sub.pos, isDome ? 0x58f0ff : 0x60ff80, isDome ? 18 : 11, 0.42);
    this.game.fx.burst(sub.pos, isDome ? 0x58f0ff : 0xffb858, isDome ? 85 : 55, 28, { life: 1.1, gravity: 0, drag: 1.1 });
    this.game.audio.explosion();
    this.game.input.rumble(260, 0.82, 0.96);

    const remaining = this.subsystems.filter((s) => s.alive).length;
    this.game.hud.toast(
      isDome
        ? `Star Destroyer Shield Dome Destroyed! (${remaining}/${this.subsystems.length} systems left)`
        : `Star Destroyer Turbolaser Destroyed! (${remaining}/${this.subsystems.length} systems left)`,
      isDome ? '#6ff4ff' : '#ffd268',
    );
    this.game.research.log('capital_subsystem_destroyed', { kind: sub.kind, remaining });

    if (remaining === 0 && this.sdResetTimer <= 0) {
      this.triggerStarDestroyerCrippled();
    }
  }

  private triggerStarDestroyerCrippled() {
    this.sdResetTimer = 45;
    this.crippledSparkCD = 0.25;

    // Massive celebratory chain-reaction explosion across the Star Destroyer bridge & dorsal superstructure!
    const blastPoints: [number, number, number, number][] = [
      [0, 60, -108, 5.2],
      [-24, 59, -110, 4.0],
      [24, 59, -110, 4.0],
      [0, 32, -62, 4.4],
      [0, 22, -4, 3.8],
    ];
    for (const [lx, ly, lz, sc] of blastPoints) {
      const wp = this.sdLocalToWorld(lx, ly, lz, new THREE.Vector3());
      this.game.fx.explosion(wp, sc);
      this.game.fx.flash(wp, 0x70f2ff, sc * 5.2, 0.65);
    }
    this.game.audio.explosion();
    this.game.input.rumble(450, 0.95, 1.0);
    this.game.hud.toast('STAR DESTROYER CRIPPLED! Bridge offline — repairs in 45s!', '#ffd84f');
    this.game.research.log('star_destroyer_crippled', { kills: this.kills });
  }

  // --------------------------------------------------------------------------
  // Bounding Wedge / Hull / Asteroid Collision Test
  // --------------------------------------------------------------------------
  shipCollision(pos: THREE.Vector3, radius = 3.5, outNormal?: THREE.Vector3): boolean {
    if (pos.y < ORBIT_Y - 260 || pos.y > ORBIT_Y + 320) return false;

    // 1. Imperial Star Destroyer (sculpted 3D wedge + ventral hangar cutout + dorsal terraces + bridge tower)
    const sd = this.worldToSdLocal(pos, _colLocal);
    if (Math.abs(sd.x) <= 125 + radius && Math.abs(sd.y) <= 85 + radius && sd.z >= -196 - radius && sd.z <= 192 + radius) {
      // Main triangular wedge core
      if (sd.z >= -184 - radius && sd.z <= 185 + radius) {
        const u = clamp((sd.z + 175) / 360, 0, 1);
        const halfW = sd.z < -135 ? lerp(84, 110, clamp((sd.z + 175) / 40, 0, 1)) : lerp(110, 2, clamp((sd.z + 135) / 320, 0, 1));
        if (Math.abs(sd.x) <= halfW + radius) {
          const latFrac = clamp(Math.abs(sd.x) / Math.max(4, halfW), 0, 1);
          const halfH = Math.max(2.0, 13.5 * lerp(1.05, 0.14, Math.pow(u, 0.92)) * (1.0 - 0.55 * latFrac));
          // Allow flying cleanly inside the recessed ventral hangar mouth
          const inHangarPocket = sd.z > 12 && sd.z < 80 && Math.abs(sd.x) < 18 && sd.y < -3.5;
          if (!inHangarPocket && Math.abs(sd.y) <= halfH + radius) {
            if (outNormal) this.sdLocalDirToWorld(Math.sign(sd.x) * 0.25, sd.y >= 0 ? 1 : -1, 0.1, outNormal).normalize();
            return true;
          }
        }
      }
      // Aft ventral reactor dome
      const rdx = sd.x;
      const rdy = sd.y + 12.5;
      const rdz = sd.z + 58;
      if (rdx * rdx + rdy * rdy + rdz * rdz <= (18.5 + radius) * (18.5 + radius)) {
        if (outNormal) this.sdLocalDirToWorld(rdx, rdy, rdz, outNormal).normalize();
        return true;
      }
      // Stepped dorsal command terraces
      if (sd.z >= -146 - radius && sd.z <= 38 + radius && sd.y >= 11 && sd.y <= 30 + radius) {
        const terrW = lerp(46, 14, clamp((sd.z + 146) / 184, 0, 1));
        if (Math.abs(sd.x) <= terrW + radius) {
          if (outNormal) this.sdLocalDirToWorld(Math.sign(sd.x) * 0.4, 1, 0.2, outNormal).normalize();
          return true;
        }
      }
      // Tall bridge neck
      if (Math.abs(sd.x) <= 9.5 + radius && sd.y >= 28 && sd.y <= 53 && sd.z >= -121 - radius && sd.z <= -103 + radius) {
        if (outNormal) this.sdLocalDirToWorld(Math.sign(sd.x) || 1, 0.2, 0.4, outNormal).normalize();
        return true;
      }
      // Wide horizontal hammerhead bridge tower
      if (Math.abs(sd.x) <= 29 + radius && sd.y >= 51 - radius && sd.y <= 64.5 + radius && sd.z >= -119 - radius && sd.z <= -101 + radius) {
        if (outNormal) this.sdLocalDirToWorld(0, sd.y >= 58 ? 1 : -0.5, 0.6, outNormal).normalize();
        return true;
      }
    }

    // 2. Alliance Flagship Cruiser
    if (pos.distanceToSquared(this.allianceCruiserPos) <= (112 + radius) * (112 + radius)) {
      _colLocal.copy(pos).sub(this.allianceCruiserPos).applyQuaternion(this.cruiserInvQuat);
      if (_colLocal.z >= -96 - radius && _colLocal.z <= 94 + radius) {
        const t = clamp((_colLocal.z + 40) / 134, 0, 1);
        const hw = lerp(26, 5.5, t);
        const hh = lerp(10.5, 4.2, t);
        if (Math.abs(_colLocal.x) <= hw + radius && Math.abs(_colLocal.y) <= hh + radius) {
          if (outNormal) outNormal.copy(pos).sub(this.allianceCruiserPos).normalize();
          return true;
        }
      }
      // Cruiser dorsal spire
      if (Math.abs(_colLocal.x) <= 12 + radius && _colLocal.y >= 9 && _colLocal.y <= 29 + radius && _colLocal.z >= -56 - radius && _colLocal.z <= -39 + radius) {
        if (outNormal) outNormal.set(0, 1, 0);
        return true;
      }
    }

    // 3. Alliance Escort Frigate
    if (pos.distanceToSquared(this.escortFrigatePos) <= (74 + radius) * (74 + radius)) {
      _colLocal.copy(pos).sub(this.escortFrigatePos).applyQuaternion(this.frigateInvQuat);
      const hitProw = Math.abs(_colLocal.x) <= 11.5 + radius && _colLocal.y >= -8 - radius && _colLocal.y <= 10 + radius && _colLocal.z >= 10 - radius && _colLocal.z <= 56 + radius;
      const hitBlade = Math.abs(_colLocal.x) <= 3.2 + radius && _colLocal.y >= -29 - radius && _colLocal.y <= -7 && _colLocal.z >= 17 - radius && _colLocal.z <= 43 + radius;
      const hitSpine = Math.abs(_colLocal.x) <= 5 + radius && Math.abs(_colLocal.y - 1.5) <= 5 + radius && _colLocal.z >= -26 && _colLocal.z <= 12;
      const hitAft = Math.abs(_colLocal.x) <= 13 + radius && _colLocal.y >= -6 - radius && _colLocal.y <= 14 + radius && _colLocal.z >= -58 - radius && _colLocal.z <= -23 + radius;
      if (hitProw || hitBlade || hitSpine || hitAft) {
        if (outNormal) outNormal.copy(pos).sub(this.escortFrigatePos).normalize();
        return true;
      }
    }

    // 4. Peripheral Orbital Asteroids
    for (let i = 0; i < this.asteroids.length; i++) {
      const ast = this.asteroids[i];
      const hitR = ast.radius * 0.78 + radius;
      if (pos.distanceToSquared(ast.pos) <= hitR * hitR) {
        if (outNormal) outNormal.copy(pos).sub(ast.pos).normalize();
        return true;
      }
    }

    return false;
  }

  // --------------------------------------------------------------------------
  // Seamless Atmosphere -> Space Transition
  // --------------------------------------------------------------------------
  private resolveWorldSkyAndHemi() {
    const worldAny = this.game.world as { sky?: THREE.Object3D; hemi?: THREE.HemisphereLight };
    if (worldAny.sky) this.cachedSky = worldAny.sky;
    if (worldAny.hemi) this.cachedHemi = worldAny.hemi;

    if (!this.cachedSky || !this.cachedHemi) {
      for (const child of this.game.scene.children) {
        if (!this.cachedHemi && (child as THREE.HemisphereLight).isHemisphereLight) {
          this.cachedHemi = child as THREE.HemisphereLight;
        }
        if (!this.cachedSky && (child as unknown as { isSky?: boolean }).isSky) {
          this.cachedSky = child;
        }
      }
    }
  }

  updateEnvironment(altitude: number, dt: number, shipSpeed?: number, climbRate?: number) {
    this.resolveWorldSkyAndHemi();

    const effectiveSpeed = shipSpeed ?? (this.game.player?.mode === 'ship' ? this.game.ship.speed : 0);
    const effectiveClimb =
      climbRate ??
      (this.prevAltitude !== null && dt > 1e-4 ? (altitude - this.prevAltitude) / dt : 0);
    this.prevAltitude = altitude;

    this.spaceFactor = smoothstep(SPACE_START_ALT, SPACE_FULL_ALT, altitude);
    this.inSpace = altitude > 580;
    if (this.inSpace) this.visitedSpace = true;

    // Keep orbital capital battle visible from upper-atmosphere ascent (altitude > 220 m)
    this.group.visible = altitude > 220;

    // 1. Scene background color: #9cc6e8 -> #0b1634 -> #02040a
    if (this.spaceFactor < 0.55) {
      this.bgColor.copy(COL_SKY_LOW).lerp(COL_SKY_MID, this.spaceFactor / 0.55);
    } else {
      this.bgColor.copy(COL_SKY_MID).lerp(COL_SKY_SPACE, (this.spaceFactor - 0.55) / 0.45);
    }
    this.game.scene.background = this.bgColor;

    // 2. Sky shader + translucent atmospheric horizon dome (zero pop across spaceFactor = 0.72!)
    const sf = this.spaceFactor;
    if (this.cachedSky) {
      this.cachedSky.visible = sf <= 0.72;
      const skyMat = (this.cachedSky as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
      if (skyMat && skyMat.uniforms) {
        const fade = clamp(sf / 0.72, 0, 1);
        if (skyMat.uniforms['rayleigh']) skyMat.uniforms['rayleigh'].value = lerp(1.2, 0.14, fade);
        if (skyMat.uniforms['turbidity']) skyMat.uniforms['turbidity'].value = lerp(3.0, 1.0, fade);
        if (skyMat.uniforms['mieCoefficient']) skyMat.uniforms['mieCoefficient'].value = lerp(0.004, 0.0005, fade);
      }
    }

    const camPos = this.game.camera.position;
    this.atmosphereDome.position.copy(camPos);
    const domeOpacity =
      sf <= 0.005
        ? 0
        : sf <= 0.72
          ? smoothstep(0.005, 0.72, sf) * 0.96
          : lerp(0.96, 0.50, smoothstep(0.72, 1.0, sf));
    this.atmosphereDome.visible = domeOpacity > 0.004;
    this.atmosphereDomeMat.opacity = domeOpacity;

    // 3. Scene Fog: color #bcd3e6 -> #02040a, near 400 -> 3800, far 3200 -> 15000
    const fog = this.game.scene.fog;
    if (fog instanceof THREE.Fog) {
      fog.color.copy(COL_FOG_LOW).lerp(COL_SKY_SPACE, sf);
      fog.near = lerp(400, 3800, sf);
      fog.far = lerp(3200, 15000, sf);
    }

    // 4. Hemisphere light: intensity 2.0 -> 0.85, tint toward cool starlight 0x88b4ff
    if (this.cachedHemi) {
      this.cachedHemi.intensity = lerp(2.0, 0.85, sf);
      this.cachedHemi.color.copy(COL_HEMI_SKY_LOW).lerp(COL_HEMI_SKY_SPACE, sf);
      this.cachedHemi.groundColor.copy(COL_HEMI_GND_LOW).lerp(COL_HEMI_GND_SPACE, sf);
    }

    // 5. 3D Starfield + Nebula Clouds (fades smoothly 0 -> 1 as spaceFactor goes 0.12 -> 0.92)
    const starAlpha = smoothstep(0.12, 0.92, sf);
    this.starGroup.visible = starAlpha > 0.003;
    if (this.starGroup.visible) {
      this.starGroup.position.set(camPos.x, lerp(ORBIT_Y, camPos.y, 0.85), camPos.z);
      this.starFineMat.opacity = starAlpha * 0.92;
      this.starBrightMat.opacity = starAlpha;
      for (let i = 0; i < this.nebulaMats.length; i++) {
        this.nebulaMats[i].opacity = starAlpha * 0.24;
      }
    }

    // 6. Planetary Atmosphere Limb Ring far below (y = 580, radius 1800)
    const limbAlpha = smoothstep(0.32, 0.94, sf);
    this.planetLimbGroup.visible = limbAlpha > 0.004;
    if (this.planetLimbGroup.visible) {
      for (let i = 0; i < this.planetLimbMats.length; i++) {
        const entry = this.planetLimbMats[i];
        (entry.mat as THREE.MeshBasicMaterial).opacity = entry.baseOpacity * limbAlpha;
      }
    }

    // 7. Atmospheric Ascent & Fiery Re-Entry Wind/Plasma Streaks (altitude 320..660, shipSpeed > 40)
    const flyingShip = this.game.player?.mode === 'ship' && this.game.ship?.state === 'flying';
    if (flyingShip && dt > 0 && altitude >= 320 && altitude <= 660 && effectiveSpeed > 40) {
      const rate = clamp(effectiveSpeed / 85, 0.55, 2.5);
      this.streakAcc = Math.min(0.1, this.streakAcc + dt * rate);
      const isReentryDive = effectiveClimb < -6;
      const streakColor = isReentryDive ? 0xff9440 : 0xc8ecff;

      while (this.streakAcc >= 0.022) {
        this.streakAcc -= 0.022;
        const ship = this.game.ship;
        const fwd = ship.forward;
        const up = ship.up;
        _v2.crossVectors(up, fwd).normalize(); // local +X left
        _v1
          .copy(ship.pos)
          .addScaledVector(fwd, 9 + this.rnd() * 9)
          .addScaledVector(_v2, (this.rnd() - 0.5) * 11)
          .addScaledVector(up, (this.rnd() - 0.5) * 4.5);
        this.game.fx.burst(_v1, streakColor, isReentryDive ? 3 : 2, isReentryDive ? 11 : 7, {
          life: isReentryDive ? 0.28 : 0.22,
          gravity: 0,
          drag: 2.8,
        });
      }
    } else {
      this.streakAcc = 0;
    }

    // 8. Clean One-Shot HUD Toasts across Atmospheric & Orbital Boundaries
    if (altitude < 260) {
      this.upperAtmoToasted = false;
    }
    if (altitude < 480) {
      this.orbitToasted = false;
    }
    if (flyingShip) {
      if (altitude >= 350 && altitude < 620 && !this.upperAtmoToasted && !this.visitedSpace) {
        this.upperAtmoToasted = true;
        this.game.hud.toast('Upper Atmosphere — Keep climbing toward Meridian Orbit!', '#9fd8ff');
      }
      if (altitude >= 660 && !this.orbitToasted) {
        this.orbitToasted = true;
        this.visitedSpace = true;
        this.game.hud.toast('Meridian Orbit — Capital Fleet Battle!', '#6ff4ff');
      }
    }
    if (altitude < 330 && this.visitedSpace) {
      this.visitedSpace = false;
      this.upperAtmoToasted = false;
      this.orbitToasted = false;
      this.game.hud.toast('Atmospheric Re-Entry — Returning to Meridian Isle', '#ffb068');
    }
  }

  // --------------------------------------------------------------------------
  // Ongoing Space Battle Update (Capital Salvos, Flak, 18 AI Starfighters)
  // --------------------------------------------------------------------------
  update(dt: number) {
    if (dt <= 0) return;

    const t = this.game.time;

    // 1. Animate capital-ship ion engine plumes, shield auras & tumbling asteroids
    const sdPulse = 0.92 + Math.sin(t * 26) * 0.08;
    for (let i = 0; i < this.sdEnginePlumes.length; i++) {
      this.sdEnginePlumes[i].scale.set(1, 1, sdPulse);
    }
    const alPulse = 0.92 + Math.sin(t * 31 + 1.4) * 0.08;
    for (let i = 0; i < this.cruiserEnginePlumes.length; i++) {
      this.cruiserEnginePlumes[i].scale.set(1, 1, alPulse);
    }
    for (let i = 0; i < this.frigateEnginePlumes.length; i++) {
      this.frigateEnginePlumes[i].scale.set(1, 1, alPulse);
    }

    for (let i = 0; i < this.subsystems.length; i++) {
      const sub = this.subsystems[i];
      if (!sub.alive) continue;
      if (sub.kind === 'shield_dome') {
        sub.intactGroup.rotation.y += dt * 0.55;
        if (sub.pulseMesh) {
          const mat = sub.pulseMesh.material as THREE.MeshBasicMaterial;
          mat.opacity = 0.18 + 0.10 * Math.sin(t * 4.2 + i);
        }
      } else if (sub.turretPivot) {
        const baseYaw = sub.root.position.x >= 0 ? 0.36 : -0.16;
        sub.turretPivot.rotation.y = baseYaw + Math.sin(t * 0.8 + i * 1.3) * 0.22;
      }
    }

    for (let i = 0; i < this.asteroids.length; i++) {
      const ast = this.asteroids[i];
      ast.mesh.rotateOnAxis(ast.rotAxis, ast.rotSpeed * dt);
    }

    // 2. Crippled Star Destroyer sparks & 45-second subsystem repair reset
    if (this.sdResetTimer > 0) {
      this.sdResetTimer -= dt;
      this.crippledSparkCD -= dt;
      if (this.crippledSparkCD <= 0 && this.group.visible) {
        this.crippledSparkCD = 0.45 + this.rnd() * 0.55;
        this.sdLocalToWorld((this.rnd() - 0.5) * 48, 56 + this.rnd() * 10, -110 + (this.rnd() - 0.5) * 12, _v1);
        this.game.fx.burst(_v1, 0x6af0ff, 18, 14, { life: 0.55, gravity: 0 });
      }
      if (this.sdResetTimer <= 0) {
        this.sdResetTimer = 0;
        for (const sub of this.subsystems) sub.restore();
        if (this.group.visible) {
          this.sdLocalToWorld(0, 62, -110, _v1);
          this.game.fx.flash(_v1, 0x62f2ff, 22, 0.5);
          if (this.inSpace) {
            this.game.hud.toast('Star Destroyer shield generators & batteries restored!', '#70e8ff');
          }
        }
      }
    }

    // 3. Capital-Ship Heavy Turbolaser Exchanges (only emit visual bolts when orbital group is visible)
    const playerFlying = this.game.player?.mode === 'ship' && this.game.ship?.state === 'flying';
    const playerInOrbit = playerFlying && this.inSpace;

    if (this.group.visible) {
      this.sdSalvoCD -= dt;
      if (this.sdSalvoCD <= 0) {
        this.fireStarDestroyerTurbolaser();
      }

      this.allianceSalvoCD -= dt;
      if (this.allianceSalvoCD <= 0) {
        this.fireAllianceTurbolaser();
        this.allianceSalvoCD = 0.20 + this.rnd() * 0.17;
      }
    }

    // Occasional threatening green flak bolt when player flies close to an active Star Destroyer
    if (playerInOrbit) {
      this.flakCD -= dt;
      if (this.flakCD <= 0) {
        this.flakCD = 0.9 + this.rnd() * 0.55;
        const ship = this.game.ship;
        const distToSD = ship.pos.distanceTo(this.starDestroyerPos);
        if (distToSD < 540) {
          const activeTurrets = this.subsystems.filter((s) => s.alive && s.kind === 'turbolaser');
          if (activeTurrets.length > 0) {
            const tur = activeTurrets[Math.floor(this.rnd() * activeTurrets.length)];
            const muzzle = tur.getWorldMuzzle(_v1);
            const boltSpd = 415;
            const d = muzzle.distanceTo(ship.pos);
            const aim = _v2
              .copy(ship.pos)
              .addScaledVector(ship.forward, ship.speed * (d / boltSpd) * 0.75)
              .add(_v3.set((this.rnd() - 0.5) * 14, (this.rnd() - 0.5) * 14, (this.rnd() - 0.5) * 14));
            const vel = aim.sub(muzzle).normalize().multiplyScalar(boltSpd);
            this.game.bolts.fire(muzzle, vel, 'enemy', {
              color: 0x42ff64,
              damage: 8,
              life: 2.1,
              length: 10,
              width: 2.2,
            });
            this.game.fx.flash(muzzle, 0x4eff70, 3.2, 0.12);
            if (d < 420) this.game.audio.blaster(muzzle);
          }
        }
      }
    }

    // 4. Update all 18 AI Dogfighting Starfighters
    for (let i = 0; i < this.friendlyFighters.length; i++) {
      this.friendlyFighters[i].update(dt, this.enemyFighters, this.visualBolts, playerInOrbit, 0);
    }
    let chasers = 0;
    for (let i = 0; i < this.enemyFighters.length; i++) {
      if (this.enemyFighters[i].update(dt, this.friendlyFighters, this.visualBolts, playerInOrbit, chasers)) {
        chasers++;
      }
    }

    // 5. Advance pooled capital & AI dogfight bolts + AI-vs-AI hit detection & shield-impact flashes
    this.updateVisualBolts(dt);
  }

  private fireStarDestroyerTurbolaser() {
    const aliveTurrets = this.subsystems.filter((s) => s.alive && s.kind === 'turbolaser');
    if (aliveTurrets.length > 0) {
      this.sdSalvoCD = 0.18 + this.rnd() * 0.17;
      const tur = aliveTurrets[Math.floor(this.rnd() * aliveTurrets.length)];
      tur.getWorldMuzzle(_v1);
    } else {
      // Secondary trench cannon trickle when all 6 main dorsal batteries are knocked out
      this.sdSalvoCD = 0.62 + this.rnd() * 0.35;
      const side = this.rnd() < 0.5 ? 1 : -1;
      const f = this.rnd();
      this.sdLocalToWorld(side * lerp(95, 22, f), 1.5, lerp(-95, 120, f), _v1);
    }

    // 80% target Alliance Flagship Cruiser, 20% target flanking Escort Frigate
    const hitFrigate = this.rnd() < 0.22;
    const baseTarget = hitFrigate ? this.escortFrigatePos : this.allianceCruiserPos;
    const spread = hitFrigate ? 34 : 62;
    _v2.set(
      baseTarget.x + (this.rnd() - 0.5) * spread,
      baseTarget.y + (this.rnd() - 0.5) * 18,
      baseTarget.z + (this.rnd() - 0.5) * spread,
    );

    const dist = _v1.distanceTo(_v2);
    const speed = 530;
    const vel = _v3.copy(_v2).sub(_v1).divideScalar(Math.max(1, dist)).multiplyScalar(speed);

    this.visualBolts.spawn(_v1, vel, {
      color: 0x42ff64,
      length: 22,
      width: 3.2,
      life: dist / speed,
      role: 'cap_imp',
      impactOnExpire: true,
      impactColor: 0x5ee6ff,
    });

    if (this.game.camera.position.distanceToSquared(_v1) < 1900 * 1900) {
      this.game.fx.flash(_v1, 0x4eff72, 3.6, 0.11);
    }
  }

  private fireAllianceTurbolaser() {
    const fromFrigate = this.rnd() < 0.25 && this.frigateMuzzles.length > 0;
    const bank = fromFrigate ? this.frigateMuzzles : this.cruiserMuzzles;
    if (bank.length === 0) return;

    _v1.copy(bank[Math.floor(this.rnd() * bank.length)]);
    // Aim across the Star Destroyer's dorsal hull, trenches & superstructure
    const f = this.rnd();
    const maxW = lerp(82, 12, f);
    this.sdLocalToWorld((this.rnd() * 2 - 1) * maxW, 6 + this.rnd() * 22, lerp(-130, 145, f), _v2);

    const dist = _v1.distanceTo(_v2);
    const speed = 510;
    const vel = _v3.copy(_v2).sub(_v1).divideScalar(Math.max(1, dist)).multiplyScalar(speed);
    const boltColor = this.rnd() < 0.68 ? 0xff443a : 0x46c8ff;

    this.visualBolts.spawn(_v1, vel, {
      color: boltColor,
      length: fromFrigate ? 17 : 21,
      width: fromFrigate ? 2.6 : 3.1,
      life: dist / speed,
      role: 'cap_all',
      impactOnExpire: true,
      impactColor: boltColor === 0xff443a ? 0xff9a48 : 0x6ce8ff,
    });

    if (this.game.camera.position.distanceToSquared(_v1) < 1900 * 1900) {
      this.game.fx.flash(_v1, boltColor, 3.3, 0.11);
    }
  }

  private updateVisualBolts(dt: number) {
    const camPos = this.game.camera.position;
    const list = this.visualBolts.list;

    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b.active) continue;

      b.prev.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      b.life -= dt;

      // AI-vs-AI fighter dogfight hit detection
      if (b.role === 'ai_ally' || b.role === 'ai_enemy') {
        const pool = b.role === 'ai_ally' ? this.enemyFighters : this.friendlyFighters;
        let consumed = false;
        for (let k = 0; k < pool.length; k++) {
          const f = pool[k];
          if (!f.alive) continue;
          if (distPointSeg3(f.pos, b.prev, b.pos).d < 5.6) {
            f.damageFromAI(b.damage);
            b.active = false;
            b.mesh.visible = false;
            consumed = true;
            break;
          }
        }
        if (consumed) continue;
      }

      if (b.life <= 0) {
        b.active = false;
        b.mesh.visible = false;
        if (b.impactOnExpire && this.group.visible && camPos.distanceToSquared(b.pos) < 2100 * 2100) {
          this.game.fx.flash(b.pos, b.impactColor, b.role.startsWith('cap') ? 5.6 : 2.5, 0.17);
          this.game.fx.burst(b.pos, b.impactColor, b.role.startsWith('cap') ? 10 : 5, 16, {
            life: 0.32,
            gravity: 0,
            drag: 1.8,
          });
        }
        continue;
      }

      b.mesh.position.copy(b.pos);
    }
  }

  // --------------------------------------------------------------------------
  // Player Targeting, Deflection Lead & Projectile Collision API
  // --------------------------------------------------------------------------
  bestTarget(origin: THREE.Vector3, forward: THREE.Vector3, maxDist: number, maxAngle: number): SpaceTarget | null {
    if (!this.group.visible) return null;
    let best: SpaceTarget | null = null;
    let bestAngle = maxAngle;

    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (!t.alive) continue;
      _v1.copy(t.pos).sub(origin);
      const d = _v1.length();
      if (d > maxDist || d < 1e-3) continue;
      const ang = forward.angleTo(_v1.divideScalar(d));
      if (ang < bestAngle) {
        bestAngle = ang;
        best = t;
      }
    }
    return best;
  }

  leadPoint(
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    projSpeed: number,
  ): { point: THREE.Vector3; angle: number; target: SpaceTarget } | null {
    const t = this.bestTarget(origin, forward, 1600, 0.5);
    if (!t) return null;
    const d = t.pos.distanceTo(origin);
    const travelTime = projSpeed > 1 ? d / projSpeed : 0;
    const point = t.pos.clone().addScaledVector(t.vel, travelTime);
    const angle = forward.angleTo(_v1.copy(point).sub(origin).normalize());
    return { point, angle, target: t };
  }

  hitTestBolt(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (b.team !== 'player' || !this.group.visible) return false;
    if (Math.max(from.y, to.y) < ORBIT_Y - 420) return false;

    const isMissile = b.kind === 'missile';

    // 1. Test destructible Star Destroyer subsystems & enemy space TIE Interceptors first
    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (!t.alive) continue;
      const hitRadius = t.isCapitalPart
        ? t.radius + (isMissile ? 5.5 : 1.5)
        : isMissile
          ? 9.5
          : t.radius;
      if (distPointSeg3(t.pos, from, to).d <= hitRadius) {
        this.game.fx.burst(to, t.isCapitalPart ? 0x70f0ff : 0xffb060, isMissile ? 28 : 12, 11, {
          life: 0.32,
          gravity: 0,
        });
        t.damage(b.damage);
        return true;
      }
    }

    // 2. Stop player bolts cleanly with armor sparks when striking solid capital-ship hulls or asteroids
    if (this.shipCollision(to, 0.6)) {
      this.game.fx.burst(to, 0x82dcff, 9, 9, { life: 0.24, gravity: 0 });
      return true;
    }

    return false;
  }

  getBattleStatus(): SpaceBattleStatus {
    let enemyAlive = 0;
    for (let i = 0; i < this.enemyFighters.length; i++) {
      if (this.enemyFighters[i].alive) enemyAlive++;
    }
    let friendlyAlive = 0;
    for (let i = 0; i < this.friendlyFighters.length; i++) {
      if (this.friendlyFighters[i].alive) friendlyAlive++;
    }
    let sdAlive = 0;
    for (let i = 0; i < this.subsystems.length; i++) {
      if (this.subsystems[i].alive) sdAlive++;
    }
    return {
      enemyFighters: enemyAlive,
      friendlyFighters: friendlyAlive,
      sdSystems: sdAlive,
      sdSystemsTotal: this.subsystems.length,
      kills: this.kills,
    };
  }
}
