import * as THREE from 'three';
import type { Game } from '../game';
import { Avatar } from '../entities/avatar';
import { CloneTrooperSkin, loadCloneTrooperSource, type CloneGuardVariant } from '../entities/cloneTrooper';

export type TrooperVariant = CloneGuardVariant;
import { buildBlasterRifle } from '../entities/characterGear';
import { buildFotgFighterMesh, cloneFotgModel } from '../entities/fotgModels';
import { buildRogueLiteFighterMesh, buildTieInterceptorMesh } from '../entities/shipMeshes';
import { bladePose, poseAvatarToSaber, STANCES, Swing, swingForStance } from '../combat/saber';
import { makeGlintSprite, syncEnemyGlintSprites } from '../combat/glintFx';
import { clamp, dampAngle, mulberry32, segSegDist } from '../core/math';
import { TEMPLE } from '../world/layout';
import type { ForceProp } from '../world/builders';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _h = new THREE.Vector3(), _d = new THREE.Vector3();
const _pa = new THREE.Vector3(), _pb = new THREE.Vector3();
const _upV = new THREE.Vector3(), _leftV = new THREE.Vector3(), _fwdV = new THREE.Vector3(), _handP = new THREE.Vector3();
const _vReachL = new THREE.Vector3(), _vReachR = new THREE.Vector3();
const _vMuzzle = new THREE.Vector3(), _vTgt = new THREE.Vector3(), _vFace = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0), _xAxis = new THREE.Vector3(1, 0, 0);
const _qTmp = new THREE.Quaternion(), _qTmp2 = new THREE.Quaternion();
const _basisM = new THREE.Matrix4();
const _fDes = new THREE.Vector3(), _fPrev = new THREE.Vector3(), _fNeg = new THREE.Vector3();
const _fZero = new THREE.Vector3(), _fZAxis = new THREE.Vector3(0, 0, 1);
const _fM4 = new THREE.Matrix4(), _fQ1 = new THREE.Quaternion();
const _fMuz = new THREE.Vector3(), _fDir = new THREE.Vector3();
const _rdFwd = new THREE.Vector3(), _rdLeft = new THREE.Vector3(), _rdUp = new THREE.Vector3();
const _rdBounceP = new THREE.Vector3();
const _g = { h: 0, normal: new THREE.Vector3(), structure: false };
const rnd = mulberry32(2024);

/** Rich directional lightsaber strike payload passed from Player.updateBladeHits -> GroundEnemy.damage. */
export interface SaberHitInfo {
  from?: THREE.Vector3;
  sweepDir: THREE.Vector3;
  impactPos: THREE.Vector3;
  hitZone: 'head' | 'torso' | 'legs';
  arc: string;
  heavy: boolean;
  forceMag: number;
}

export interface EnemyAttackTelegraph {
  glint: 'blue' | 'red';
  progress: number;
  timeToImpact: number;
  parryWindow: boolean;
  perfectWindow: boolean;
  unblockable: boolean;
}

export interface TryBlockResult {
  blocked: boolean;
  staggered: boolean;
  counterMatch: boolean;
  recommendedStance: number;
}

export interface GroundEnemy {
  kind: 'droid' | 'duelist' | 'atst';
  alive: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  radius: number;
  yaw: number;
  /** Ghost of Tsushima counter stance (0=Stone, 1=Water, 2=Wind, 3=Moon). */
  counterStance?: number;
  /** True for spinning double-blade / polearm enemies (countered by Wind auto-parry). */
  isDoubleBlade?: boolean;
  /** True while White Posture / Stagger bar is shattered (2.8s staggered state). */
  staggered?: boolean;
  posturePct?: number;
  attackTelegraph?: EnemyAttackTelegraph | null;
  capsule(a: THREE.Vector3, b: THREE.Vector3): void;
  tryBlock(from: THREE.Vector3, staggerDmg: number, stanceId: number, isHeavy: boolean, unblockable?: boolean): TryBlockResult;
  applyStaggerDamage?(amount: number, from: THREE.Vector3, matchedCounter: boolean): boolean;
  onPerfectDodged?(): void;
  damage(n: number, from?: THREE.Vector3, hitInfo?: SaberHitInfo): void;
  knockback(v: THREE.Vector3): void;
  stagger?(dur?: number): void;
  beginForceGrab?(): void;
  updateForceGrab?(pos: THREE.Vector3, vel: THREE.Vector3): void;
  releaseForceGrab?(throwVel: THREE.Vector3, isThrow: boolean): void;
  /** Returns the cover ForceProp shielding this enemy from `attackerPos`, or null if exposed. */
  isProtectedByCover?(attackerPos: THREE.Vector3): ForceProp | null;
  crouching?: boolean;
  update(dt: number): void;
  isAttacking(): boolean;
}

/** Floating enemy health bar with Ghost of Tsushima White Posture / Stagger Bar right ABOVE HP. */
function makeHealthBar(color = '#ff4848', withPosture = false) {
  const c = document.createElement('canvas');
  c.width = 68; c.height = withPosture ? 16 : 10;
  const ctx = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: true, transparent: true, opacity: 0.90 }));
  spr.scale.set(0.76, withPosture ? 0.16 : 0.09, 1);
  spr.visible = false;
  let lastKey = '';
  const draw = (pct: number, posturePct = 1, broken = false) => {
    if (!ctx) return;
    const q = Math.round(clamp(pct, 0, 1) * 50);
    const pq = withPosture ? Math.round(clamp(posturePct, 0, 1) * 50) : -1;
    const key = `${q}:${pq}:${broken ? 1 : 0}`;
    if (key === lastKey) return;
    lastKey = key;
    ctx.clearRect(0, 0, c.width, c.height);
    if (withPosture) {
      // White Posture / Stagger Bar directly ABOVE the crimson HP bar
      ctx.fillStyle = 'rgba(0,0,0,0.74)';
      ctx.fillRect(0, 0, 68, 6);
      ctx.fillStyle = broken ? '#ffae38' : '#f4f8ff';
      ctx.fillRect(2, 1, Math.round(64 * (pq / 50)), 4);
      ctx.fillStyle = 'rgba(0,0,0,0.74)';
      ctx.fillRect(0, 7, 68, 9);
      ctx.fillStyle = color;
      ctx.fillRect(2, 9, Math.round(64 * (q / 50)), 5);
    } else {
      ctx.fillStyle = 'rgba(0,0,0,0.70)';
      ctx.fillRect(0, 0, 68, 10);
      ctx.fillStyle = color;
      ctx.fillRect(2, 2, Math.round(64 * (q / 50)), 6);
    }
    tex.needsUpdate = true;
  };
  return { spr, draw };
}

/** Procedural directional ragdoll collapse state for defeated humanoids. */
interface RagdollState {
  vel: THREE.Vector3;
  pitch: number;
  roll: number;
  pitchV: number;
  rollV: number;
  yawV: number;
  dirSign: number;
  age: number;
  targetPitch: number;
  sweepLocalX: number;
  sweepLocalY: number;
  sweepLocalZ: number;
  arc: string;
  hitZone: 'head' | 'torso' | 'legs';
  settledNormal: THREE.Vector3;
  wallBounceCD: number;
  dustDone: boolean;
}

/** Shared live directional hit reaction channel state (zero per-frame heap allocations). */
interface HitReactChannels {
  hitReactT: number;
  hitReactDur: number;
  hitReactYaw: number;
  hitReactPitch: number;
  hitReactRoll: number;
  hitReactBodyY: number;
  hitReactHeadYaw: number;
  hitReactHeadPitch: number;
  hitReactArmSide: number;
}

function computeDirectionalHitReact(
  ch: HitReactChannels,
  yaw: number,
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  game: Game,
  isDuelist: boolean,
  from?: THREE.Vector3,
  hitInfo?: SaberHitInfo,
): void {
  const dur = hitInfo?.heavy ? 0.44 : 0.36;
  ch.hitReactDur = dur;
  ch.hitReactT = dur;
  ch.hitReactRoll = 0;
  ch.hitReactBodyY = -0.07;
  ch.hitReactHeadYaw = 0;
  ch.hitReactHeadPitch = 0;
  ch.hitReactArmSide = 0;

  const c = Math.cos(yaw), s = Math.sin(yaw);
  if (hitInfo) {
    const sw = hitInfo.sweepDir;
    const sx = sw.x * c - sw.z * s; // + = sweeping toward enemy's LEFT, - = toward enemy's RIGHT
    const sy = sw.y;                // + = rising uppercut, - = overhead cleave
    const sz = sw.x * s + sw.z * c; // - = pushing enemy backward along -fwd
    const mag = clamp(hitInfo.forceMag || 1, 0.75, 1.65) * (hitInfo.heavy ? 1.18 : 1.0);
    const arc = hitInfo.arc || 'slash';
    const slideScale = isDuelist ? 0.58 : 1.0;

    if (arc === 'overhead' || arc === 'dfa' || sy < -0.58) {
      // Overhead cleave / DFA slam: compress knees & spine downward + head duck + ground dust puff
      ch.hitReactBodyY = -0.22 * clamp(mag, 0.8, 1.35);
      ch.hitReactPitch = 0.36 * mag;
      ch.hitReactYaw = clamp(sx * 0.42, -0.5, 0.5);
      ch.hitReactRoll = clamp(-sx * 0.22, -0.35, 0.35);
      ch.hitReactHeadPitch = 0.44;
      ch.hitReactHeadYaw = clamp(sx * 0.25, -0.4, 0.4);
      vel.x += sw.x * 2.4 * slideScale;
      vel.z += sw.z * 2.4 * slideScale;
      _rdBounceP.set(pos.x, pos.y + 0.08, pos.z);
      game.fx.burst(_rdBounceP, 0xc8bca4, 10, 3.6, { life: 0.32, gravity: 7 });
    } else if (arc === 'uppercut' || sy > 0.52) {
      // Rising uppercut: pop chin/chest upward & lift heels slightly
      ch.hitReactBodyY = 0.10;
      ch.hitReactPitch = -0.42 * clamp(mag, 0.8, 1.3);
      ch.hitReactYaw = clamp(sx * 0.65, -0.82, 0.82);
      ch.hitReactRoll = clamp(-sx * 0.24, -0.36, 0.36);
      ch.hitReactHeadPitch = -0.46;
      ch.hitReactHeadYaw = clamp(sx * 0.45, -0.55, 0.55);
      vel.x += sw.x * 3.2 * slideScale;
      vel.z += sw.z * 3.2 * slideScale;
      if (!isDuelist) vel.y = Math.max(vel.y, 2.3 * mag);
    } else if (arc === 'lowsweep' || hitInfo.hitZone === 'legs') {
      // Low sweep: buckle knees/hips sideways and tilt torso over swept leg
      const sSign = Math.abs(sx) > 0.12 ? Math.sign(sx) : (rnd() < 0.5 ? 1 : -1);
      ch.hitReactBodyY = -0.20;
      ch.hitReactYaw = clamp(sSign * 0.62, -0.85, 0.85);
      ch.hitReactRoll = clamp(-sSign * 0.46, -0.56, 0.56);
      ch.hitReactPitch = 0.24;
      ch.hitReactHeadYaw = -sSign * 0.38;
      ch.hitReactHeadPitch = 0.28;
      vel.x += sw.x * 3.8 * slideScale;
      vel.z += sw.z * 3.8 * slideScale;
    } else if (arc === 'thrust' || arc === 'riposte' || arc === 'heavenly_strike' || arc === 'dodge_counter' || arc === 'kick_cleave') {
      // Piercing thrust / Riposte / Heavenly Strike / Kick: sharp backward torso punch + stumble
      ch.hitReactBodyY = -0.09;
      ch.hitReactPitch = -0.44 * clamp(mag, 0.85, 1.35);
      ch.hitReactYaw = clamp(sx * 0.52, -0.68, 0.68);
      ch.hitReactRoll = clamp(-sx * 0.24, -0.34, 0.34);
      ch.hitReactHeadPitch = 0.34;
      ch.hitReactHeadYaw = clamp(sx * 0.32, -0.45, 0.45);
      const pushSpd = (arc === 'kick_cleave' ? 7.2 : 5.4) * mag * slideScale;
      vel.x += sw.x * pushSpd;
      vel.z += sw.z * pushSpd;
    } else {
      // Horizontal / diagonal slash: whip torso yaw, snap head along cut, recoil struck shoulder, slide along cut
      const sSign = Math.abs(sx) > 0.08 ? Math.sign(sx) : (rnd() < 0.5 ? 1 : -1);
      const latMag = Math.max(0.48, Math.abs(sx));
      ch.hitReactBodyY = -0.08;
      ch.hitReactYaw = clamp(sSign * latMag * 0.96 * mag, -1.05, 1.05);
      ch.hitReactPitch = clamp(sz * 0.32 - 0.16, -0.42, 0.36);
      ch.hitReactRoll = clamp(-sSign * latMag * 0.32 * mag, -0.42, 0.42);
      ch.hitReactHeadYaw = clamp(sSign * 0.58 * mag, -0.65, 0.65);
      ch.hitReactHeadPitch = hitInfo.hitZone === 'head' ? -0.34 : 0.16;
      ch.hitReactArmSide = -sSign;
      vel.x += sw.x * 4.0 * mag * slideScale;
      vel.z += sw.z * 4.0 * mag * slideScale;
    }

    // Directional cauterized saber sparks spraying along sweepDir from exact impactPos
    game.fx.burst(hitInfo.impactPos, hitInfo.heavy ? 0xffe488 : 0xffa850, hitInfo.heavy ? 24 : 15, hitInfo.heavy ? 8.8 : 6.8, {
      life: 0.34,
      gravity: 9.5,
      dir: hitInfo.sweepDir,
      spread: 0.44,
    });
    return;
  }

  // Fallback non-saber hit (blaster / cover rip)
  if (from) {
    const dx = pos.x - from.x, dz = pos.z - from.z;
    const l = Math.hypot(dx, dz) || 1;
    const localLeft = (dx * c - dz * s) / l;
    const localFwd = (dx * s + dz * c) / l;
    ch.hitReactYaw = clamp(-localLeft * 0.72 + (rnd() - 0.5) * 0.25, -0.85, 0.85);
    ch.hitReactPitch = clamp(localFwd * 0.36, -0.36, 0.36);
    ch.hitReactRoll = clamp(localLeft * 0.24, -0.32, 0.32);
    ch.hitReactHeadYaw = -localLeft * 0.35;
  } else {
    ch.hitReactYaw = (rnd() - 0.5) * 0.7;
    ch.hitReactPitch = -0.25;
  }
}

function initRagdoll(
  pos: THREE.Vector3,
  from?: THREE.Vector3,
  impulse?: THREE.Vector3,
  hitInfo?: SaberHitInfo,
  yaw = 0,
): RagdollState {
  const vel = new THREE.Vector3();
  const c = Math.cos(yaw), s = Math.sin(yaw);
  let sx = 0, sy = 0, sz = -1;
  let arc = hitInfo?.arc ?? 'slash';
  const hitZone: 'head' | 'torso' | 'legs' = hitInfo?.hitZone ?? 'torso';
  let pitchV = -4.6 - rnd() * 2.2;
  let rollV = (rnd() < 0.5 ? 1 : -1) * (1.8 + rnd() * 2.0);
  let yawV = (rnd() - 0.5) * 3.6;
  let targetPitch = -Math.PI * 0.47;
  let dirSign = rnd() < 0.5 ? 1 : -1;

  if (impulse && impulse.lengthSq() > 0.5) {
    vel.copy(impulse);
  } else if (hitInfo) {
    const sw = hitInfo.sweepDir;
    const mag = clamp(hitInfo.forceMag || 1, 0.75, 1.75) * (hitInfo.heavy ? 1.2 : 1.0);
    sx = sw.x * c - sw.z * s;
    sy = sw.y;
    sz = sw.x * s + sw.z * c;
    dirSign = Math.abs(sx) > 0.08 ? Math.sign(sx) : (rnd() < 0.5 ? 1 : -1);

    // Away-from-attacker horizontal direction blended with real blade sweep direction
    _d.set(0, 0, 0);
    if (from) {
      _d.copy(pos).sub(from).setY(0);
      if (_d.lengthSq() > 1e-4) _d.normalize();
    }

    if (arc === 'overhead' || arc === 'dfa' || sy < -0.58) {
      // Overhead cleave / DFA slam: kneel & drop straight face-down with NO upward pop
      vel.set(sw.x * 0.55 + _d.x * 0.45, 0, sw.z * 0.55 + _d.z * 0.45);
      if (vel.lengthSq() > 1e-4) vel.normalize().multiplyScalar(2.1 * mag);
      vel.y = -2.6;
      pitchV = 4.6 * mag;
      targetPitch = Math.PI * 0.48;
      rollV = -sx * 1.1;
      yawV = sx * 0.9;
    } else if (arc === 'uppercut' || sy > 0.52) {
      // Rising uppercut: controlled upward stagger knockback
      vel.set(sw.x * 0.45 + _d.x * 0.55, 0, sw.z * 0.45 + _d.z * 0.55);
      if (vel.lengthSq() > 1e-4) vel.normalize().multiplyScalar(3.4 * mag);
      vel.y = clamp(2.1 * mag, 1.4, 2.8);
      pitchV = -5.2 * mag;
      targetPitch = -Math.PI * 0.48;
      rollV = -sx * 1.4;
      yawV = sx * 1.5;
    } else if (arc === 'lowsweep' || hitZone === 'legs') {
      // Low sweep: legs swept out sideways cleanly under gravity
      vel.set(sw.x * 0.8 + _d.x * 0.2, 0, sw.z * 0.8 + _d.z * 0.2);
      if (vel.lengthSq() > 1e-4) vel.normalize().multiplyScalar(3.4 * mag);
      vel.y = 0.65 * mag;
      pitchV = sz < 0 ? -3.4 : 3.4;
      targetPitch = sz < 0 ? -Math.PI * 0.48 : Math.PI * 0.48;
      rollV = -dirSign * (3.0 * mag);
      yawV = dirSign * (1.8 * mag);
    } else if (arc === 'thrust' || arc === 'riposte' || arc === 'heavenly_strike' || arc === 'dodge_counter' || arc === 'kick_cleave') {
      // Piercing thrust / Riposte / Heavenly Strike: grounded heavy backward collapse (no moon bounce!)
      const spd = (arc === 'heavenly_strike' || arc === 'riposte' ? 5.6 : arc === 'kick_cleave' ? 5.8 : 4.4) * mag;
      vel.set(sw.x * 0.72 + _d.x * 0.28, 0, sw.z * 0.72 + _d.z * 0.28);
      if (vel.lengthSq() > 1e-4) vel.normalize().multiplyScalar(spd);
      vel.y = clamp(0.65 * mag, 0.35, 0.95);
      pitchV = -4.2 * mag;
      targetPitch = -Math.PI * 0.48;
      rollV = -sx * 1.2;
      yawV = sx * 1.1;
    } else {
      // Horizontal / diagonal slash: heavy knee-buckle slump & directional fall (no helicopter spin!)
      const spd = (hitInfo.heavy ? 4.4 : 3.2) * mag;
      vel.set(sw.x * 0.76 + _d.x * 0.24, 0, sw.z * 0.76 + _d.z * 0.24);
      if (vel.lengthSq() > 1e-4) vel.normalize().multiplyScalar(spd);
      vel.y = clamp(0.50 * mag, 0.25, 0.85);
      const backHit = sz > 0.32;
      pitchV = backHit ? (3.8 * mag) : (-3.6 * mag);
      targetPitch = backHit ? Math.PI * 0.48 : -Math.PI * 0.48;
      rollV = -dirSign * clamp(1.4 + Math.abs(sx) * 1.4, 1.2, 2.8) * mag;
      yawV = dirSign * clamp(1.5 + Math.abs(sx) * 1.4, 1.2, 2.9) * mag;
    }

    if (hitZone === 'head') {
      yawV *= 1.32;
      pitchV *= 1.15;
    }
  } else if (from) {
    vel.copy(pos).sub(from).setY(0);
    if (vel.lengthSq() < 1e-4) vel.set(0, 0, -1);
    vel.normalize().multiplyScalar(5.8).setY(3.4);
  } else {
    vel.set((rnd() - 0.5) * 3, 2.8, (rnd() - 0.5) * 3);
  }

  return {
    vel,
    pitch: 0,
    roll: 0,
    pitchV,
    rollV,
    yawV,
    dirSign,
    age: 0,
    targetPitch,
    sweepLocalX: sx,
    sweepLocalY: sy,
    sweepLocalZ: sz,
    arc,
    hitZone,
    settledNormal: new THREE.Vector3(0, 1, 0),
    wallBounceCD: 0,
    dustDone: false,
  };
}

function stepRagdoll(
  rd: RagdollState,
  pos: THREE.Vector3,
  yawRef: { yaw: number },
  av: Avatar,
  game: Game,
  dt: number,
) {
  rd.age += dt;
  rd.wallBounceCD = Math.max(0, rd.wallBounceCD - dt);
  rd.vel.y -= 24 * dt;
  pos.addScaledVector(rd.vel, dt);

  // Obstacle / wall bounce with velocity reflection & spin reversal
  if (game.phys.pushOut(pos, 0.36, 0.9, 0.35, _wallNorm)) {
    const vn = rd.vel.dot(_wallNorm);
    if (vn < -1.5) {
      rd.vel.addScaledVector(_wallNorm, -1.45 * vn);
      rd.vel.multiplyScalar(0.55);
      rd.yawV *= -0.55;
      rd.rollV *= -0.45;
      if (rd.wallBounceCD <= 0) {
        rd.wallBounceCD = 0.25;
        _rdBounceP.set(pos.x, pos.y + 0.65, pos.z);
        game.fx.burst(_rdBounceP, 0xd8cdb8, 12, 4.5, { life: 0.32 });
      }
    }
  }

  const g = game.phys.ground(pos.x, pos.z, pos.y + 1.15, _g);
  const onGround = pos.y <= g.h + 0.02;
  if (pos.y <= g.h) {
    pos.y = g.h;
    if (rd.vel.y < -2.2) {
      if (!rd.dustDone) {
        rd.dustDone = true;
        _rdBounceP.set(pos.x, g.h + 0.12, pos.z);
        game.fx.burst(_rdBounceP, 0xcabfa8, 14, 4.2, { life: 0.36, gravity: 7 });
      }
      rd.vel.y = -rd.vel.y * 0.06;
      rd.pitchV *= 0.45;
      rd.rollV *= 0.45;
    } else {
      rd.vel.y = 0;
    }
    const damp = Math.exp(-7.4 * dt);
    rd.vel.x *= damp;
    rd.vel.z *= damp;
    rd.yawV *= Math.exp(-6.4 * dt);
  }

  rd.pitch = clamp(rd.pitch + rd.pitchV * dt, -Math.PI * 0.49, Math.PI * 0.49);
  rd.roll = clamp(rd.roll + rd.rollV * dt, -0.95, 0.95);
  rd.pitchV *= Math.exp(-4.0 * dt);
  rd.rollV *= Math.exp(-4.4 * dt);
  // Gently settle body down onto targetPitch once on ground and angular velocity fades
  if (onGround && Math.abs(rd.pitchV) < 1.2) {
    rd.pitch += (rd.targetPitch - rd.pitch) * Math.min(1, 5.5 * dt);
  }
  yawRef.yaw += rd.yawV * dt;

  // Align settled corpse smoothly to terrain slope / stair normal (g.normal) so corpses rest flush on slopes & stairs!
  const normRate = Math.min(1, (onGround ? 11 : 3.5) * dt);
  rd.settledNormal.lerp(g.normal, normRate).normalize();
  if (rd.settledNormal.y < 0.55) {
    rd.settledNormal.y = 0.55;
    rd.settledNormal.normalize();
  }

  _rdUp.copy(rd.settledNormal);
  _rdFwd.set(Math.sin(yawRef.yaw), 0, Math.cos(yawRef.yaw));
  _rdFwd.addScaledVector(_rdUp, -_rdFwd.dot(_rdUp));
  if (_rdFwd.lengthSq() < 1e-6) _rdFwd.set(0, 0, 1);
  else _rdFwd.normalize();
  _rdLeft.crossVectors(_rdUp, _rdFwd).normalize();
  _rdFwd.crossVectors(_rdLeft, _rdUp).normalize();
  _basisM.makeBasis(_rdLeft, _rdUp, _rdFwd);

  const tiltFrac = Math.min(1, Math.abs(rd.pitch) / (Math.PI * 0.46));
  const buckle = rd.age < 0.24 ? Math.sin((rd.age / 0.24) * Math.PI * 0.5) * (1 - tiltFrac) : 0;
  av.root.position.copy(pos);
  av.root.quaternion.setFromRotationMatrix(_basisM);
  av.body.position.set(0, 0.08 * tiltFrac, 0);
  av.body.rotation.set(rd.pitch, 0, rd.roll);
  av.update(dt * 0.22);
  if (buckle > 0.01) {
    av.applyHipsVerticalOffset(-0.28 * buckle);
  }

  // Dynamic asymmetric ragdoll limb sprawl laid flush against ground plane (never sticking straight up!)
  const flop = Math.min(1, rd.age * 4.5);
  const spinDrag = clamp(rd.yawV * 0.06, -0.28, 0.28);
  const faceDown = rd.pitch > 0.15;
  const gY = pos.y + 0.07;
  _vReachL.set(0.58 * flop + Math.max(0, rd.sweepLocalX) * 0.16, 0.12 + (1 - tiltFrac) * 0.72, (faceDown ? 0.36 : 0.22) * rd.dirSign - spinDrag);
  _vReachR.set(-0.56 * flop + Math.min(0, rd.sweepLocalX) * 0.16, 0.12 + (1 - tiltFrac) * 0.72, (faceDown ? 0.32 : -0.20) * rd.dirSign + spinDrag);
  if (tiltFrac > 0.45) {
    av.root.localToWorld(_vReachL);
    av.root.localToWorld(_vReachR);
    _vReachL.y = gY;
    _vReachR.y = gY;
    av.root.worldToLocal(_vReachL);
    av.root.worldToLocal(_vReachR);
  }
  av.reach('L', _vReachL, 0.90 * flop);
  av.reach('R', _vReachR, 0.90 * flop);

  // Spine curl (overhead/face-down) vs arch (uppercut/thrust) + cut-axis twist
  const isUpper = rd.arc === 'uppercut';
  const spinePitch = faceDown ? 0.20 * flop : isUpper ? -0.24 * flop : -0.14 * flop;
  const spineYaw = clamp(rd.dirSign * 0.26 * flop + spinDrag * 0.4, -0.46, 0.46);
  av.twist(spineYaw, spinePitch, rd.dirSign * 0.16 * flop);

  // Head whip from angular velocity then relaxed flop sideways
  const headWhipYaw = clamp(rd.dirSign * 0.40 * flop - spinDrag * 0.55, -0.68, 0.68);
  const headWhipPitch = faceDown ? -0.20 * flop : -0.22 * flop;
  av.look(headWhipYaw, headWhipPitch);

  // Crooked grounded knees splayed organically along floor plane (never rigid planks floating midair!)
  const kneeBiasL = rd.dirSign > 0 ? 0.24 : 0.12;
  const kneeBiasR = rd.dirSign > 0 ? 0.10 : 0.26;
  _footL.set(0.20 + kneeBiasL * 0.38 * flop, 0.08, (faceDown ? -0.26 : 0.24) * flop);
  _footR.set(-0.20 - kneeBiasR * 0.38 * flop, 0.08, (faceDown ? -0.20 : 0.16) * flop);
  av.root.localToWorld(_footL);
  av.root.localToWorld(_footR);
  if (tiltFrac > 0.35) {
    _footL.y = gY;
    _footR.y = gY;
  }
  _kneeL.copy(_rdFwd).multiplyScalar(faceDown ? -0.4 : 0.85).addScaledVector(_rdLeft, 0.45).addScaledVector(_rdUp, 0.22).normalize();
  _kneeR.copy(_rdFwd).multiplyScalar(faceDown ? -0.4 : 0.85).addScaledVector(_rdLeft, -0.45).addScaledVector(_rdUp, 0.22).normalize();
  av.plantFoot('L', _footL, _kneeL, 0.72 * flop);
  av.plantFoot('R', _footR, _kneeR, 0.72 * flop);
}

/**
 * Force Unleashed-style humanoid Force Grab lifecycle:
 *  - 'held': suspended mid-air spinning with ragdolly inertia tilt & frantic flailing arms/legs
 *  - 'thrown': ballistic ragdoll tumble, dealing real impact damage on wall slams / floor impacts
 *  - 'down': lying dazed & flat on the floor (~1.05 s)
 *  - 'getup': smooth 3-stage push-up -> low kneel -> stand-up recovery (~1.15 s)
 */
type GrabPhase = 'none' | 'held' | 'thrown' | 'down' | 'getup';

const _wallNorm = new THREE.Vector3();
const _footL = new THREE.Vector3(), _footR = new THREE.Vector3();
const _kneeL = new THREE.Vector3(), _kneeR = new THREE.Vector3();

class ForceGrabRig {
  phase: GrabPhase = 'none';
  t = 0;
  pitch = 0;
  roll = 0;
  pitchV = 0;
  rollV = 0;
  yawV = 0;
  private spinSign = 1;
  private grabVel = new THREE.Vector3();
  private throwVel = new THREE.Vector3();
  private isThrow = false;
  private wallHitCD = 0;
  private hitOthers = new Set<object>();
  private startPitch = -1.48;
  private startRoll = 0;

  get active(): boolean { return this.phase !== 'none'; }

  begin() {
    this.phase = 'held';
    this.t = 0;
    this.spinSign = rnd() < 0.5 ? 1 : -1;
    this.yawV = this.spinSign * (2.6 + rnd() * 1.4);
    this.pitchV = 0;
    this.rollV = 0;
    this.grabVel.set(0, 0, 0);
    this.hitOthers.clear();
  }

  trackHeld(vel: THREE.Vector3) {
    if (this.phase !== 'held') this.begin();
    this.grabVel.copy(vel);
  }

  release(vel: THREE.Vector3, isThrow: boolean) {
    this.phase = 'thrown';
    this.t = 0;
    this.isThrow = isThrow;
    this.throwVel.copy(vel);
    this.wallHitCD = 0;
    this.hitOthers.clear();
    const spd = vel.length();
    if (isThrow) {
      this.pitchV = -5.5 - Math.min(5, spd * 0.16);
      this.rollV = this.spinSign * (3.2 + Math.min(4, spd * 0.12));
      this.yawV = this.spinSign * (4.5 + Math.min(5, spd * 0.15));
    } else {
      this.pitchV = -2.8;
      this.rollV = this.spinSign * 1.5;
      this.yawV = this.spinSign * 1.8;
    }
  }

  reset() {
    this.phase = 'none';
    this.t = 0;
    this.pitch = 0;
    this.roll = 0;
  }

  /** Step active Force Grab / Throw / Down / Get-Up animation & physics. Returns true while controlling the enemy. */
  step(
    owner: GroundEnemy,
    av: Avatar,
    game: Game,
    dt: number,
    onDamage: (dmg: number, from?: THREE.Vector3) => void,
  ): boolean {
    if (this.phase === 'none') return false;
    this.t += dt;
    this.wallHitCD = Math.max(0, this.wallHitCD - dt);

    if (this.phase === 'held') {
      // Mid-air Force Unleashed spin + ragdolly inertia sway driven by player's whip velocity
      owner.yaw += this.yawV * dt;
      const gSpd = this.grabVel.length();
      const targetPitch = clamp(-0.22 - this.grabVel.y * 0.04 + Math.sin(this.t * 4.2) * 0.24, -0.95, 0.72);
      const targetRoll = clamp(Math.sin(this.t * 3.1) * 0.34 + clamp(gSpd * 0.025, 0, 0.38) * this.spinSign, -0.78, 0.78);
      const k = 1 - Math.exp(-7 * dt);
      this.pitch += (targetPitch - this.pitch) * k;
      this.roll += (targetRoll - this.roll) * k;

      av.root.position.copy(owner.pos);
      av.root.rotation.set(0, owner.yaw, 0);
      av.body.position.set(0, Math.sin(this.t * 6.5) * 0.06, 0);
      av.body.rotation.set(this.pitch, 0, this.roll);
      av.play('Idle_Loop', 0.06, 0.5);
      av.update(dt);

      // Frantic ragdolly flailing arms + kicking dangling legs + panicking spine/head twist!
      const flL = Math.sin(this.t * 11.5);
      const flR = Math.cos(this.t * 10.2 + 0.9);
      av.reach('L', _vReachL.set(0.42 + flL * 0.26, 1.38 + Math.cos(this.t * 9.3) * 0.28, 0.22 + flR * 0.22), 0.92);
      av.reach('R', _vReachR.set(-0.42 + flR * 0.26, 1.34 + Math.sin(this.t * 8.7) * 0.28, 0.20 - flL * 0.22), 0.92);
      // Dangling kicking feet in world space
      const kickL = Math.sin(this.t * 13.0);
      const kickR = Math.sin(this.t * 12.2 + Math.PI);
      _footL.set(0.18 + kickL * 0.14, 0.14 + Math.max(0, kickL) * 0.22, 0.18 * kickL);
      _footR.set(-0.18 + kickR * 0.14, 0.14 + Math.max(0, -kickR) * 0.22, 0.18 * kickR);
      av.root.localToWorld(_footL);
      av.root.localToWorld(_footR);
      _kneeL.set(Math.sin(owner.yaw), 0.1, Math.cos(owner.yaw));
      _kneeR.copy(_kneeL);
      av.plantFoot('L', _footL, _kneeL, 0.72);
      av.plantFoot('R', _footR, _kneeR, 0.72);
      av.twist(Math.sin(this.t * 7.8) * 0.32, Math.cos(this.t * 5.6) * 0.18, Math.sin(this.t * 6.4) * 0.22);
      av.look(Math.sin(this.t * 8.5) * 0.48, -0.25 + Math.sin(this.t * 6.0) * 0.22);
      return true;
    }

    if (this.phase === 'thrown') {
      this.throwVel.y -= 22 * dt;
      owner.pos.addScaledVector(this.throwVel, dt);
      owner.vel.copy(this.throwVel);

      // Wall / obstacle slam detection while flying!
      if (game.phys.pushOut(owner.pos, 0.44, 1.3, 0.35, _wallNorm) && this.wallHitCD <= 0) {
        const impactSpd = this.throwVel.length();
        if (impactSpd > 7.0) {
          this.wallHitCD = 0.28;
          const wallDmg = Math.round(clamp(16 + impactSpd * 1.15, 22, 46));
          game.fx.burst(owner.pos.clone().setY(owner.pos.y + 0.9), 0xffe098, 28, 8, { life: 0.42 });
          game.audio.hit();
          game.cam.shake(0.28);
          game.input.rumble(110, 0.5, 0.6);
          // Bounce off wall
          const vn = this.throwVel.dot(_wallNorm);
          if (vn < 0) this.throwVel.addScaledVector(_wallNorm, -1.45 * vn);
          this.throwVel.multiplyScalar(0.55);
          onDamage(wallDmg, owner.pos.clone().sub(_wallNorm));
          if (!owner.alive) { this.reset(); return false; }
        }
      }

      // Bowling into OTHER live enemies mid-flight!
      const curSpd = this.throwVel.length();
      if (curSpd > 8.5) {
        for (const other of game.enemies.ground) {
          if (other === owner || !other.alive || this.hitOthers.has(other)) continue;
          if (other.pos.distanceTo(owner.pos) < owner.radius + other.radius + 0.55) {
            this.hitOthers.add(other);
            other.damage(34, owner.pos);
            other.knockback(this.throwVel.clone().setY(4.5).clampLength(9, 18));
            game.fx.burst(other.pos.clone().setY(other.pos.y + 1), 0xffb870, 22, 7, { life: 0.38 });
            game.audio.hit();
          }
        }
      }

      // Tumbling ragdoll rotation in flight
      this.pitch = clamp(this.pitch + this.pitchV * dt, -Math.PI * 0.49, Math.PI * 0.49);
      this.roll = clamp(this.roll + this.rollV * dt, -0.92, 0.92);
      owner.yaw += this.yawV * dt;

      // Ground impact check
      const g = game.phys.ground(owner.pos.x, owner.pos.z, owner.pos.y + 1.4, _g);
      if (owner.pos.y <= g.h) {
        owner.pos.y = g.h;
        const impactSpd = Math.hypot(this.throwVel.x, this.throwVel.z) * 0.55 + Math.abs(this.throwVel.y);
        const floorDmg = this.isThrow
          ? Math.round(clamp(22 + impactSpd * 1.25, 32, 54))
          : (impactSpd > 6.5 ? Math.round(clamp((impactSpd - 5) * 2.4, 10, 24)) : 0);

        game.fx.burst(owner.pos.clone().setY(g.h + 0.15), 0xd8cdb8, this.isThrow ? 32 : 16, this.isThrow ? 7.5 : 4.2, { life: 0.45 });
        game.audio.hit();
        if (this.isThrow) {
          game.cam.shake(0.24);
          game.input.rumble(95, 0.45, 0.55);
        }

        if (floorDmg > 0) {
          onDamage(floorDmg, game.player.pos);
          if (!owner.alive) { this.reset(); return false; }
        }

        // Survived the slam -> bounce softly & enter 'down' state lying flat on the floor!
        this.phase = 'down';
        this.t = 0;
        this.throwVel.y = 0;
        this.throwVel.x *= 0.32;
        this.throwVel.z *= 0.32;
        this.pitch = this.pitch <= 0 ? -Math.PI * 0.47 : Math.PI * 0.47;
        this.roll = clamp(this.roll, -0.42, 0.42);
      }

      const tiltFrac = Math.min(1, Math.abs(this.pitch) / (Math.PI * 0.46));
      av.root.position.copy(owner.pos);
      av.root.rotation.set(0, owner.yaw, 0);
      av.body.position.set(0, 0.14 * tiltFrac, 0);
      av.body.rotation.set(this.pitch, 0, this.roll);
      av.update(dt * 0.35);
      // Sprawled flailing limbs during ballistic tumble
      av.reach('L', _vReachL.set(0.60, 1.18 + Math.sin(this.t * 14) * 0.18, 0.20), 0.85);
      av.reach('R', _vReachR.set(-0.60, 1.14 + Math.cos(this.t * 14) * 0.18, -0.18), 0.85);
      return true;
    }

    if (this.phase === 'down') {
      // Slide to a gentle stop while lying flat & dazed on the floor (~1.05 s)
      const damp = Math.exp(-8.5 * dt);
      this.throwVel.x *= damp;
      this.throwVel.z *= damp;
      owner.pos.addScaledVector(this.throwVel, dt);
      game.phys.pushOut(owner.pos, 0.42, 0.8, 0.35);
      const g = game.phys.ground(owner.pos.x, owner.pos.z, owner.pos.y + 1.0, _g);
      owner.pos.y = g.h;
      owner.vel.set(0, 0, 0);

      const targetPitch = this.pitch <= 0 ? -Math.PI * 0.47 : Math.PI * 0.47;
      this.pitch += (targetPitch - this.pitch) * Math.min(1, 10 * dt);
      av.root.position.copy(owner.pos);
      av.root.rotation.set(0, owner.yaw, 0);
      av.body.position.set(0, 0.15, 0);
      av.body.rotation.set(this.pitch, 0, this.roll);
      av.update(dt * 0.15);

      // Subtle dazed groan/twitch while sprawled on the ground
      const groan = Math.sin(this.t * 5.2) * 0.05;
      av.reach('L', _vReachL.set(0.54 + groan, 0.82, 0.26), 0.85);
      av.reach('R', _vReachR.set(-0.52 - groan, 0.86, 0.18), 0.85);
      av.look(Math.sin(this.t * 3.8) * 0.25, -0.18);

      if (this.t >= 1.05) {
        this.phase = 'getup';
        this.t = 0;
        this.startPitch = this.pitch;
        this.startRoll = this.roll;
      }
      return true;
    }

    // 'getup': Smooth 3-stage cinematic push-up -> low athletic kneel -> stand-up recovery (1.15 s)
    const dur = 1.15;
    const u = clamp(this.t / dur, 0, 1);
    const smooth = (a: number, b: number, x: number) => {
      const k = clamp((x - a) / (b - a), 0, 1);
      return k * k * (3 - 2 * k);
    };
    const g = game.phys.ground(owner.pos.x, owner.pos.z, owner.pos.y + 1.0, _g);
    owner.pos.y = g.h;
    owner.vel.set(0, 0, 0);

    let pitch: number, roll: number, bodyY: number;
    if (u < 0.36) {
      // Stage 1: Roll from back/side onto hands & knees
      const s = smooth(0, 0.36, u);
      pitch = this.startPitch * (1 - s) + (-0.78) * s;
      roll = this.startRoll * (1 - s) + (this.spinSign * 0.18) * s;
      bodyY = 0.15 * (1 - s) + (-0.08) * s;
    } else if (u < 0.72) {
      // Stage 2: Push up off the floor into a low combat kneel/crouch
      const s = smooth(0.36, 0.72, u);
      pitch = -0.78 * (1 - s) + (-0.22) * s;
      roll = (this.spinSign * 0.18) * (1 - s);
      bodyY = -0.08 * (1 - s) + (-0.26) * s;
    } else {
      // Stage 3: Rise smoothly from low crouch to upright combat stance!
      const s = smooth(0.72, 1.0, u);
      pitch = -0.22 * (1 - s);
      roll = 0;
      bodyY = -0.26 * (1 - s);
    }

    av.root.position.copy(owner.pos);
    av.root.rotation.set(0, owner.yaw, 0);
    av.body.position.set(0, bodyY, 0);
    av.body.rotation.set(pitch, 0, roll);
    av.play('Idle_Loop', 0.12, 0.7);
    av.update(dt);

    // Expressive arm/leg IK for push-up & knee-brace!
    if (u < 0.55) {
      const pushW = 1 - smooth(0.38, 0.55, u);
      // Plant both palms downward to push off the floor
      av.reach('L', _vReachL.set(0.30, 0.52, 0.42), 0.9 * pushW);
      av.reach('R', _vReachR.set(-0.30, 0.52, 0.42), 0.9 * pushW);
      av.twist(this.spinSign * 0.20 * pushW, 0.25 * pushW, 0);
    } else {
      const riseW = 1 - smooth(0.75, 1.0, u);
      // Left foot planted forward, right hand pushing off knee as torso straightens
      av.reach('R', _vReachR.set(-0.22, 0.76 + (1 - riseW) * 0.3, 0.34), 0.85 * riseW);
      av.reach('L', _vReachL.set(0.32, 0.95 + (1 - riseW) * 0.15, 0.22), 0.75 * riseW);
      av.twist(0, 0.18 * riseW, 0);
    }

    if (u >= 1) {
      av.body.position.set(0, 0, 0);
      av.body.rotation.set(0, 0, 0);
      this.reset();
      return false;
    }
    return true;
  }
}

// ======================================================================= Imperial Clone Trooper (animated CC0 Avatar rig + 3D Clone armor skin + blaster)
export class Droid implements GroundEnemy {
  kind = 'droid' as const;
  avatar: Avatar;
  rifle: THREE.Group;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  hp = 90;
  maxHp = 90;
  alive = true;
  enabled = true;
  radius = 0.42;
  counterStance = 1; // Fast Shoto (isolated blaster); upgraded to Double Staff when clustered >= 2 shooters
  guard = 60;
  maxGuard = 60;
  guardBrokenT = 0;
  get staggered(): boolean { return this.guardBrokenT > 0; }
  get posturePct(): number { return clamp(this.guard / this.maxGuard, 0, 1); }
  crouching = false;
  coverProp: ForceProp | null = null;
  private wp = 0;
  private fireCD = 0.9 + rnd() * 1.6;
  private stun = 0;
  private dyingT = 0;
  private respawnT = 0;
  private bob = rnd() * 10;
  private coverPhaseT = 1.6 + rnd() * 1.4;
  private coverHiding = true;
  private coverSearchCD = rnd() * 0.8;
  private crouchBlend = 0;
  private shootRecoil = 0;
  private hitReactT = 0;
  private hitReactDur = 0.38;
  private hitReactYaw = 0;
  private hitReactPitch = 0;
  private hitReactRoll = 0;
  private hitReactBodyY = -0.08;
  private hitReactHeadYaw = 0;
  private hitReactHeadPitch = 0;
  private hitReactArmSide = 0;
  private ragdoll: RagdollState | null = null;
  private lodToggle = 0;
  private grabRig = new ForceGrabRig();
  private bar = makeHealthBar('#ff5248', true);
  private cloneSkin: CloneTrooperSkin | null = null;
  private cloneSkinPromise: Promise<void> | null = null;
  private avatarSkinnedMeshes: THREE.Object3D[] = [];
  private disposed = false;

  constructor(
    private game: Game,
    private patrol: THREE.Vector3[],
    private noRespawn = false,
    public readonly trooperVariant: TrooperVariant = 'clone_p2',
  ) {
    this.avatar = new Avatar({ main: 0xebeef4, joints: 0x8c1e24 });
    this.avatar.model.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) {
        this.avatarSkinnedMeshes.push(o);
      }
    });
    this.avatar.saber.on = false;
    this.avatar.saber.group.visible = false;
    this.bar.spr.position.y = 2.18;
    this.avatar.root.add(this.bar.spr);
    game.scene.add(this.avatar.root);

    this.rifle = buildBlasterRifle();
    this.rifle.scale.setScalar(1.25);
    game.scene.add(this.rifle);

    this.pos.copy(patrol[0]);
    this.avatar.root.position.copy(this.pos);

    this.cloneSkinPromise = loadCloneTrooperSource(trooperVariant, game.input.isMobile)
      .then((src) => {
        if (!src || this.disposed) return;
        this.cloneSkin = new CloneTrooperSkin(src);
        this.avatar.body.add(this.cloneSkin.group);
        for (const sm of this.avatarSkinnedMeshes) {
          sm.visible = false;
        }
        this.syncGearTransforms();
      })
      .catch(() => {});
  }

  /** Wait until this trooper's rigged 3D Clone Trooper skin is attached (called behind loading screen). */
  public async ensureSkinReady(): Promise<void> {
    if (this.cloneSkinPromise) await this.cloneSkinPromise;
  }

  setEnabled(v: boolean) {
    this.enabled = v;
    const vis = v && (this.alive || this.dyingT > 0);
    this.avatar.setVisible(vis);
    this.rifle.visible = vis && this.alive;
  }

  dispose() {
    this.disposed = true;
    this.game.scene.remove(this.avatar.root);
    this.game.scene.remove(this.rifle);
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3) {
    a.copy(this.pos).y += 0.20;
    b.copy(this.pos).y += this.crouching ? 1.18 : 1.72;
  }
  tryBlock(from: THREE.Vector3, staggerDmg: number, stanceId: number, isHeavy: boolean): TryBlockResult {
    const rec = stanceId === 2 ? 2 : 1; // Both Fast (Shoto) and Double-Staff (Swarm) counter troopers
    const counterMatch = stanceId === 1 || stanceId === 2;
    let staggered = false;
    if (isHeavy && this.alive) {
      staggered = this.applyStaggerDamage(staggerDmg * (counterMatch ? 2.6 : 0.45), from, counterMatch);
    }
    return { blocked: false, staggered, counterMatch, recommendedStance: rec };
  }
  applyStaggerDamage(amount: number, _from: THREE.Vector3, matchedCounter: boolean): boolean {
    if (!this.alive) return false;
    this.guard = Math.max(0, this.guard - amount);
    this.bar.draw(this.hp / this.maxHp, this.guard / this.maxGuard, this.guard <= 0);
    if (this.guard <= 0 && this.guardBrokenT <= 0) {
      this.guardBrokenT = 2.8;
      this.stun = Math.max(this.stun, 2.8);
      this.crouching = false;
      this.avatar.oneShot('Hit_Chest', { timeScale: 0.72 });
      const mid = this.pos.clone().setY(this.pos.y + 1.15);
      this.game.fx.burst(mid, matchedCounter ? 0xfff0b0 : 0xdceeff, 26, 7.2, { life: 0.4 });
      this.game.audio.staggerCrack(mid);
      return true;
    }
    return false;
  }
  isAttacking() { return false; }

  /**
   * Returns the cover barrier shielding this crouched trooper from `attackerPos`, or null if exposed.
   * When crouched behind a grounded unheld ForceProp, deflected bolts & Force Push/Lightning are blocked!
   */
  isProtectedByCover(attackerPos: THREE.Vector3): ForceProp | null {
    if (!this.alive || !this.crouching || !this.coverProp) return null;
    const pr = this.coverProp;
    if (pr.held || pr.thrown) return null;
    const dxPE = this.pos.x - attackerPos.x, dzPE = this.pos.z - attackerPos.z;
    const distPE = Math.hypot(dxPE, dzPE);
    if (distPE < 2.0) return null; // Point-blank melee/flank bypasses cover
    const distPropE = Math.hypot(pr.pos.x - this.pos.x, pr.pos.z - this.pos.z);
    if (distPropE > pr.radius + 2.35) return null;
    // Check that the cover prop lies between attacker and trooper (dot > 0.35 and closer to attacker than trooper)
    const nx = dxPE / distPE, nz = dzPE / distPE;
    const toPropX = pr.pos.x - attackerPos.x, toPropZ = pr.pos.z - attackerPos.z;
    const proj = toPropX * nx + toPropZ * nz;
    if (proj <= 0.2 || proj >= distPE + 0.35) return null;
    const perp = Math.abs(toPropX * (-nz) + toPropZ * nx);
    return perp <= pr.radius + 1.15 ? pr : null;
  }
  knockback(v: THREE.Vector3) {
    if (!this.alive) {
      if (this.ragdoll) {
        this.ragdoll.vel.copy(v);
        this.ragdoll.pitchV = -7.2;
      }
      return;
    }
    // Replace residual walk velocity immediately so dash/Force hits never let enemies keep walking!
    this.vel.copy(v);
    this.stun = Math.max(this.stun, 1.35);
    this.avatar.play('Idle_Loop', 0.04);
    this.avatar.oneShot('Hit_Chest', { timeScale: 0.98 });
  }
  stagger(dur = 0.95) {
    this.vel.set(0, this.vel.y, 0);
    this.stun = Math.max(this.stun, dur);
    this.avatar.play('Idle_Loop', 0.04);
    this.avatar.oneShot('Hit_Chest', { timeScale: 0.9 });
  }
  beginForceGrab() {
    this.grabRig.begin();
    this.stun = 0;
    this.vel.set(0, 0, 0);
  }
  updateForceGrab(pos: THREE.Vector3, vel: THREE.Vector3) {
    this.pos.copy(pos);
    this.grabRig.trackHeld(vel);
  }
  releaseForceGrab(throwVel: THREE.Vector3, isThrow: boolean) {
    this.grabRig.release(throwVel, isThrow);
  }

  damage(n: number, from?: THREE.Vector3, hitInfo?: SaberHitInfo) {
    if (!this.alive) return;
    const wasStaggered = this.guardBrokenT > 0;
    const effDmg = wasStaggered ? Math.round(n * 2.2) : n;
    this.hp -= effDmg;
    // Dramatic finisher kill when staggered enemy drops below 45% HP!
    if (wasStaggered && this.hp > 0 && this.hp / this.maxHp < 0.45) {
      this.hp = 0;
    }
    this.bar.draw(this.hp / this.maxHp, this.guard / this.maxGuard, this.guardBrokenT > 0);
    if (this.hp > 0 && (hitInfo || n >= 14)) {
      this.vel.x *= 0.12; this.vel.z *= 0.12;
      this.stun = Math.max(this.stun, hitInfo?.heavy ? 0.48 : 0.38);
      this.crouching = false;
      computeDirectionalHitReact(
        this as unknown as HitReactChannels,
        this.yaw,
        this.pos,
        this.vel,
        this.game,
        false,
        from,
        hitInfo,
      );
      this.avatar.oneShot('Hit_Chest', { timeScale: 1.15 + rnd() * 0.25 });
    }
    if (this.hp <= 0) {
      this.alive = false;
      this.grabRig.reset();
      this.dyingT = 3.6;
      this.respawnT = this.noRespawn ? 99999 : 40;
      this.rifle.visible = false;
      this.bar.spr.visible = false;
      this.vel.set(0, 0, 0);
      this.avatar.clearShot(0);
      this.avatar.play('Idle_Loop', 0.03);
      this.ragdoll = initRagdoll(this.pos, from, undefined, hitInfo, this.yaw);
      if (hitInfo) {
        this.game.fx.burst(hitInfo.impactPos, 0xff8848, 30, 7.2, { life: 0.55, dir: hitInfo.sweepDir, spread: 0.55 });
      } else {
        this.game.fx.burst(this.pos.clone().setY(this.pos.y + 1.1), 0xff7040, 32, 5.5, { life: 0.65 });
      }
      this.game.audio.hit();
      this.game.player.onEnemyDefeated(this.pos);
      this.game.research.log('enemy_defeated', { kind: 'clone_trooper' });
    }
  }

  private syncGearTransforms() {
    const av = this.avatar;
    if (this.cloneSkin) {
      this.cloneSkin.syncFromAvatar(av);
      if (this.alive) {
        this.cloneSkin.getRightHandWorldPosition(_handP);
        this.rifle.position.copy(_handP);
        if (this.grabRig.active) {
          this.cloneSkin.getRightHandWorldQuaternion(this.rifle.quaternion);
        } else {
          this.cloneSkin.getLeftHandWorldPosition(_vReachL);
          _fwdV.subVectors(_vReachL, _handP);
          if (_fwdV.lengthSq() > 1e-4) {
            _fwdV.normalize();
          } else {
            _fwdV.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
          }
          _leftV.crossVectors(_yAxis, _fwdV);
          if (_leftV.lengthSq() < 1e-6) _leftV.copy(_xAxis);
          else _leftV.normalize();
          _upV.crossVectors(_fwdV, _leftV).normalize();
          _basisM.makeBasis(_leftV, _upV, _fwdV);
          _qTmp.setFromRotationMatrix(_basisM);
          const rk = this.shootRecoil * this.shootRecoil;
          if (rk > 0.005) {
            _qTmp2.setFromAxisAngle(_xAxis, -rk * 0.16);
            _qTmp.multiply(_qTmp2);
          }
          this.rifle.quaternion.copy(_qTmp);
        }
      }
      return;
    }

    if (this.alive) {
      av.arm.R[2].getWorldPosition(_handP);
      this.rifle.position.copy(_handP);
      if (this.grabRig.active) {
        av.arm.R[2].getWorldQuaternion(this.rifle.quaternion);
      } else {
        av.arm.L[2].getWorldPosition(_vReachL);
        _fwdV.subVectors(_vReachL, _handP);
        if (_fwdV.lengthSq() > 1e-4) {
          _fwdV.normalize();
        } else {
          _fwdV.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
        }
        _leftV.crossVectors(_yAxis, _fwdV);
        if (_leftV.lengthSq() < 1e-6) _leftV.copy(_xAxis);
        else _leftV.normalize();
        _upV.crossVectors(_fwdV, _leftV).normalize();
        _basisM.makeBasis(_leftV, _upV, _fwdV);
        _qTmp.setFromRotationMatrix(_basisM);
        const rk = this.shootRecoil * this.shootRecoil;
        if (rk > 0.005) {
          _qTmp2.setFromAxisAngle(_xAxis, -rk * 0.16);
          _qTmp.multiply(_qTmp2);
        }
        this.rifle.quaternion.copy(_qTmp);
      }
    }
  }

  update(dt: number) {
    if (!this.enabled) return;
    const game = this.game, player = game.player, av = this.avatar;
    if (!this.alive) {
      if (this.dyingT > 0) {
        this.dyingT -= dt;
        if (this.ragdoll) {
          stepRagdoll(this.ragdoll, this.pos, this, av, game, dt);
        } else {
          av.update(dt);
        }
        this.syncGearTransforms();
        if (this.dyingT <= 0) {
          av.body.position.set(0, 0, 0);
          av.body.rotation.set(0, 0, 0);
          av.setVisible(false);
          this.ragdoll = null;
        }
        return;
      }
      if (this.noRespawn) return;
      this.respawnT -= dt;
      if (this.respawnT <= 0 && player.pos.distanceTo(this.patrol[0]) > 80) {
        this.alive = true; this.hp = this.maxHp; this.guard = this.maxGuard; this.guardBrokenT = 0; this.pos.copy(this.patrol[0]);
        av.body.position.set(0, 0, 0); av.body.rotation.set(0, 0, 0);
        av.setVisible(true); av.clearShot(0); av.play('Idle_Loop', 0);
        this.rifle.visible = true;
        this.vel.set(0, 0, 0);
        this.ragdoll = null;
      }
      return;
    }

    const toP = _d.copy(player.pos).sub(this.pos);
    const dist = toP.length();
    const activeDist = game.isMobileGraphics ? (game.order66?.active ? 165 : 145) : (game.order66?.active ? 190 : 145);
    if (dist > activeDist) {
      av.setVisible(false);
      this.rifle.visible = false;
      return;
    }
    av.setVisible(true);
    this.rifle.visible = !this.grabRig.active || this.grabRig.phase === 'getup';

    if (this.grabRig.active) {
      this.bar.spr.visible = true;
      this.bar.draw(this.hp / this.maxHp);
      if (this.grabRig.step(this, av, game, dt, (dmg, from) => this.damage(dmg, from))) {
        this.syncGearTransforms();
        return;
      }
    }

    const engaged = (player.mode === 'foot' || player.mode === 'skate' || player.mode === 'hover') && !player.dead && dist < 52;
    this.bar.spr.visible = engaged && (this.hp < this.maxHp || this.guard < this.maxGuard);
    if (this.guardBrokenT > 0) {
      this.guardBrokenT = Math.max(0, this.guardBrokenT - dt);
      if (this.guardBrokenT <= 0) this.guard = this.maxGuard;
    } else if (this.guard < this.maxGuard && this.stun <= 0) {
      this.guard = Math.min(this.maxGuard, this.guard + 12 * dt);
    }
    this.bar.draw(this.hp / this.maxHp, this.guard / this.maxGuard, this.guardBrokenT > 0);

    this.stun -= dt;
    this.hitReactT = Math.max(0, this.hitReactT - dt);
    this.shootRecoil = Math.max(0, this.shootRecoil - dt * 5.8);
    this.coverSearchCD -= dt;
    let wantCrouch = false;

    if (this.stun > 0) {
      this.vel.y -= 16 * dt;
      this.crouching = false;
    } else {
      let tx = 0, tz = 0, sp = 0;
      if (engaged) {
        this.yaw = dampAngle(this.yaw, Math.atan2(toP.x, toP.z), 7.5, dt);

        // Validate existing cover prop: if player ripped it away with Force Grab, flinch & expose!
        if (this.coverProp) {
          const cp = this.coverProp;
          const distCP = Math.hypot(cp.pos.x - this.pos.x, cp.pos.z - this.pos.z);
          if (cp.held || cp.thrown || distCP > 18) {
            const wasHiding = this.crouching && distCP < 4.5;
            this.coverProp = null;
            this.crouching = false;
            if (wasHiding) {
              this.stagger(0.65);
              this.hitReactT = 0.42;
              this.hitReactPitch = -0.26;
              this.coverSearchCD = 2.6;
            }
          }
        }

        // Look for nearby grounded ForceProp barrier to crouch behind (when not point-blank)
        if (!this.coverProp && this.coverSearchCD <= 0 && dist > 4.2 && dist < 44) {
          this.coverSearchCD = 1.4 + rnd() * 0.8;
          const props = (game.world as { forceProps?: ForceProp[] }).forceProps;
          if (props) {
            let bestP: ForceProp | null = null, bestD = 16.5;
            for (const pr of props) {
              if (pr.held || pr.thrown || pr.radius < 0.5) continue;
              const d = Math.hypot(pr.pos.x - this.pos.x, pr.pos.z - this.pos.z);
              if (d < bestD && Math.hypot(pr.pos.x - player.pos.x, pr.pos.z - player.pos.z) > 3.2) {
                bestD = d;
                bestP = pr;
              }
            }
            if (bestP) {
              this.coverProp = bestP;
              this.coverHiding = true;
              this.coverPhaseT = 1.8 + rnd() * 1.1;
            }
          }
        }

        if (this.coverProp && dist > 3.4) {
          // Sprint to the side of the cover barrier opposite the player & crouch behind it!
          const pr = this.coverProp;
          let ax = pr.pos.x - player.pos.x, az = pr.pos.z - player.pos.z;
          const al = Math.hypot(ax, az) || 1;
          ax /= al; az /= al;
          const spotX = pr.pos.x + ax * (pr.radius + 0.82);
          const spotZ = pr.pos.z + az * (pr.radius + 0.82);
          const dxS = spotX - this.pos.x, dzS = spotZ - this.pos.z;
          const dSpot = Math.hypot(dxS, dzS);
          if (dSpot > 0.72) {
            tx = dxS / dSpot; tz = dzS / dSpot;
            sp = dSpot > 2.4 ? 3.8 : 2.3;
            wantCrouch = dSpot < 1.35 && this.coverHiding;
          } else {
            // In position behind cover: alternate hiding crouched (fully protected!) & peeking up to fire
            this.coverPhaseT -= dt;
            if (this.coverPhaseT <= 0) {
              this.coverHiding = !this.coverHiding;
              this.coverPhaseT = this.coverHiding ? (2.0 + rnd() * 1.1) : (1.15 + rnd() * 0.45);
            }
            wantCrouch = this.coverHiding;
            if (!this.coverHiding) {
              this.fireCD -= dt * 1.35;
              if (this.fireCD <= 0 && dist < 48) { this.fire(); this.fireCD = 0.55 + rnd() * 0.45; }
            }
          }
        } else {
          const want = dist > 20 ? 1 : dist < 9 ? -1 : 0;
          const side = Math.sin(game.time * 0.75 + this.bob) * 0.65;
          const invD = 1 / (dist || 1);
          tx = toP.x * invD * want + toP.z * invD * side;
          tz = toP.z * invD * want - toP.x * invD * side;
          sp = dist > 24 ? 3.1 : 1.9;
          this.fireCD -= dt;
          if (this.fireCD <= 0 && dist < 48) { this.fire(); this.fireCD = 0.95 + rnd() * 0.95; }
        }
      } else if (this.patrol.length > 1) {
        this.coverProp = null;
        const w = this.patrol[this.wp];
        const dx = w.x - this.pos.x, dz = w.z - this.pos.z, dl = Math.hypot(dx, dz);
        if (dl < 2) this.wp = (this.wp + 1) % this.patrol.length;
        tx = dx / (dl || 1); tz = dz / (dl || 1); sp = 1.5;
        this.yaw = dampAngle(this.yaw, Math.atan2(tx, tz), 3.5, dt);
      }
      this.vel.x += (tx * sp - this.vel.x) * Math.min(1, 6.5 * dt);
      this.vel.z += (tz * sp - this.vel.z) * Math.min(1, 6.5 * dt);
      this.vel.y = 0;
    }

    this.crouching = wantCrouch && this.stun <= 0;
    this.crouchBlend += ((this.crouching ? 1 : 0) - this.crouchBlend) * Math.min(1, 10 * dt);

    this.pos.addScaledVector(this.vel, dt);
    game.phys.pushOut(this.pos, 0.42, 1.72, 0.5);
    const g = game.phys.ground(this.pos.x, this.pos.z, this.pos.y + 1.2, _g);
    if (this.pos.y < g.h || this.stun <= 0) { this.pos.y = g.h; if (this.stun <= 0) this.vel.y = 0; }
    if (this.stun > 0 && this.pos.y <= g.h) { this.vel.x *= 0.88; this.vel.z *= 0.88; }
    this.bob += dt;

    const hrK = this.hitReactT > 0 ? Math.sin((this.hitReactT / Math.max(0.08, this.hitReactDur)) * Math.PI) : 0;
    const rk = this.shootRecoil * this.shootRecoil;
    av.root.position.copy(this.pos);
    av.root.rotation.set(0, this.yaw, 0);

    // Distance skeletal LOD: keep full frame-rate animation nearby (avoid 15Hz stutter on 30 FPS small screens)
    const lodDist = game.smallScreen ? 62 : game.isMobileGraphics ? 48 : 58;
    const farLod = dist > lodDist && hrK < 0.01 && rk < 0.01;
    this.lodToggle = (this.lodToggle + 1) & 1;
    if (!farLod || this.lodToggle === 0) {
      const animDt = farLod ? dt * 2 : dt;
      const spd = Math.hypot(this.vel.x, this.vel.z);
      const sinY = Math.sin(this.yaw), cosY = Math.cos(this.yaw);
      const localFwd = spd > 0.2 ? (this.vel.x * sinY + this.vel.z * cosY) / spd : 1;
      const localRight = spd > 0.2 ? (this.vel.x * (-cosY) + this.vel.z * sinY) / spd : 0;
      av.locomotion(spd, this.pos.y <= g.h + 0.15, false, this.vel.y, false, false, localFwd, localRight, animDt, this.crouching);
      // Apply cover-crouch & directional hit-stagger body offsets AFTER av.locomotion so they are never wiped!
      av.body.position.set(0, -0.38 * this.crouchBlend + this.hitReactBodyY * hrK, -0.04 * rk);
      av.body.rotation.set(
        0.18 * this.crouchBlend + this.hitReactPitch * 0.55 * hrK - 0.06 * rk,
        0,
        this.hitReactRoll * 0.65 * hrK,
      );
      av.update(animDt);

      // Low tactical crouch knee-bend & blaster rifle bracing behind cover
      if (this.crouchBlend > 0.05) {
        const fDir = _fwdV.set(Math.sin(this.yaw), 0.15, Math.cos(this.yaw));
        const lDir = _leftV.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
        _footL.copy(this.pos).addScaledVector(lDir, 0.22).addScaledVector(fDir, 0.24);
        _footR.copy(this.pos).addScaledVector(lDir, -0.24).addScaledVector(fDir, -0.18);
        av.plantFoot('L', _footL, fDir, 0.85 * this.crouchBlend);
        av.plantFoot('R', _footR, fDir, 0.85 * this.crouchBlend);
      }

      // Two-handed Stormtrooper / Clone blaster rifle stance + per-shot recoil kick + directional hit-stagger whip
      if (hrK > 0.02) {
        av.twist(this.hitReactYaw * hrK, this.hitReactPitch * hrK, this.hitReactRoll * hrK);
        av.look(this.hitReactHeadYaw * hrK, this.hitReactHeadPitch * hrK);
        if (this.hitReactArmSide > 0) {
          av.reach('L', _vReachL.set(0.46, 1.18, -0.26), 0.72 * hrK);
        } else if (this.hitReactArmSide < 0) {
          av.reach('R', _vReachR.set(-0.46, 1.18, -0.26), 0.72 * hrK);
        }
      } else if (this.stun <= 0) {
        if (engaged) {
          av.twist(0.22 - rk * 0.07, -rk * 0.14, 0);
          av.look(-0.18, 0);
          const aimY = 1.18 - 0.34 * this.crouchBlend + rk * 0.04;
          av.reach('R', _vReachR.set(-0.18, aimY, 0.18 - rk * 0.06), 0.95);
          av.reach('L', _vReachL.set(0.03, aimY - 0.03 + rk * 0.02, 0.42 - rk * 0.05), 0.92);
        } else {
          const patY = 1.05 - 0.34 * this.crouchBlend;
          av.reach('R', _vReachR.set(-0.18, patY, 0.18), 0.90);
          av.reach('L', _vReachL.set(0.05, patY - 0.06, 0.38), 0.88);
        }
      }
      this.syncGearTransforms();
    } else {
      av.body.position.set(0, -0.38 * this.crouchBlend + this.hitReactBodyY * hrK, 0);
      av.body.rotation.set(0.18 * this.crouchBlend + this.hitReactPitch * 0.55 * hrK, 0, this.hitReactRoll * 0.65 * hrK);
    }
  }

  private fire() {
    this.shootRecoil = 1.0;
    const p = this.game.player;
    _vMuzzle.set(-0.14, 1.30 - 0.36 * this.crouchBlend, 0.85).applyAxisAngle(_yAxis, this.yaw).add(this.pos);
    _vTgt.copy(p.pos);
    _vTgt.x += (rnd() - 0.5) * 1.5;
    _vTgt.y += 1.15 + (rnd() - 0.5) * 0.55;
    _vTgt.z += (rnd() - 0.5) * 1.5;
    _vTgt.addScaledVector(p.vel, (_vMuzzle.distanceTo(_vTgt) / 42) * 0.52);
    _vTgt.sub(_vMuzzle).normalize().multiplyScalar(42);
    this.game.bolts.fire(_vMuzzle, _vTgt, 'enemy', {
      damage: 8,
      life: 2.5,
      length: 1.65,
      color: 0x3898ff,
    });
    this.game.fx.flash(_vMuzzle, 0x54b8ff, 0.5, 0.06);
    this.game.audio.blaster(this.pos);
  }
}

export interface DuelistOptions {
  maxHp?: number;
  maxGuard?: number;
  noRespawn?: boolean;
  mainColor?: number;
  jointColor?: number;
  bladeColor?: number;
  scale?: number;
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
  enabled = true;
  noRespawn = false;
  radius = 0.38;
  counterStance = 0; // Stone Stance (Form II Makashi) counters single-blade Sith Duelists
  isDoubleBlade = false;
  stance = 0;
  attackTelegraph: EnemyAttackTelegraph | null = null;
  swing: Swing | null = null;
  private attackCD = 1.25;
  private comboStep = 0;
  private recoil = 0;
  private blockT = 0;
  private stun = 0;
  private dyingT = 0;
  private respawnT = 0;
  private aggro = false;
  private strafeDir = 1;
  private hitPlayer = false;
  private glintSoundPlayed = false;
  private stanceT = 4;
  private home: THREE.Vector3;
  private ragdoll: RagdollState | null = null;
  private grabRig = new ForceGrabRig();
  private hitReactT = 0;
  private hitReactDur = 0.36;
  private hitReactYaw = 0;
  private hitReactPitch = 0;
  private hitReactRoll = 0;
  private hitReactBodyY = -0.07;
  private hitReactHeadYaw = 0;
  private hitReactHeadPitch = 0;
  private hitReactArmSide = 0;
  guard = 100;
  maxGuard = 100;
  guardBrokenT = 0;
  get staggered(): boolean { return this.guardBrokenT > 0; }
  get posturePct(): number { return clamp(this.guard / this.maxGuard, 0, 1); }
  private lastGuardHitT = -99;
  private bar = makeHealthBar('#ff4858', true);
  private blueGlintSpr: THREE.Sprite;
  private redGlintSpr: THREE.Sprite;

  constructor(private game: Game, at: THREE.Vector3, opts?: DuelistOptions) {
    this.home = at.clone();
    this.pos.copy(at);
    if (opts?.maxHp && opts.maxHp > 0) {
      this.maxHp = opts.maxHp;
      this.hp = opts.maxHp;
    }
    if (opts?.maxGuard && opts.maxGuard > 0) {
      this.maxGuard = opts.maxGuard;
      this.guard = opts.maxGuard;
    }
    if (opts?.noRespawn) {
      this.noRespawn = true;
    }
    this.avatar = new Avatar({
      main: opts?.mainColor ?? 0x26222a,
      joints: opts?.jointColor ?? 0x992630,
      blade: opts?.bladeColor ?? 0xff3038,
      bladeLight: true,
    });
    if (opts?.scale && opts.scale > 0) {
      this.avatar.root.scale.setScalar(opts.scale);
    }
    this.bar.spr.position.y = 2.12;
    this.avatar.root.add(this.bar.spr);
    this.blueGlintSpr = makeGlintSprite('blue');
    this.blueGlintSpr.position.set(0, 1.44, 0.28);
    this.redGlintSpr = makeGlintSprite('red');
    this.redGlintSpr.position.set(0, 1.44, 0.28);
    this.avatar.root.add(this.blueGlintSpr, this.redGlintSpr);
    game.scene.add(this.avatar.root);
    game.scene.add(this.avatar.saber.trail);
    this.avatar.saber.on = false;
    this.avatar.root.position.copy(this.pos);
    this.bar.draw(1, 1, false);
  }

  reset(at?: THREE.Vector3, yaw = 0): void {
    if (at) this.home.copy(at);
    this.pos.copy(this.home);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.alive = true;
    this.enabled = true;
    this.hp = this.maxHp;
    this.guard = this.maxGuard;
    this.guardBrokenT = 0;
    this.dyingT = 0;
    this.respawnT = 0;
    this.aggro = false;
    this.swing = null;
    this.attackTelegraph = null;
    this.ragdoll = null;
    this.grabRig.reset();
    this.stun = 0;
    this.recoil = 0;
    this.blockT = 0;
    this.hitReactT = 0;
    this.avatar.body.position.set(0, 0, 0);
    this.avatar.body.rotation.set(0, 0, 0);
    this.avatar.root.position.copy(this.pos);
    this.avatar.root.rotation.set(0, this.yaw, 0);
    this.avatar.setVisible(true);
    this.avatar.saber.on = false;
    this.avatar.clearShot(0);
    this.avatar.play('Idle_Loop', 0);
    this.bar.spr.visible = false;
    this.blueGlintSpr.visible = false;
    this.redGlintSpr.visible = false;
    this.bar.draw(1, 1, false);
  }

  dispose(): void {
    this.enabled = false;
    this.alive = false;
    this.swing = null;
    this.attackTelegraph = null;
    this.blueGlintSpr.visible = false;
    this.redGlintSpr.visible = false;
    this.avatar.saber.on = false;
    this.avatar.root.parent?.remove(this.avatar.root);
    this.avatar.saber.trail.parent?.remove(this.avatar.saber.trail);
  }

  setEnabled(v: boolean) {
    this.enabled = v;
    this.avatar.setVisible(v && (this.alive || this.dyingT > 0));
    if (!v) {
      this.avatar.saber.on = false;
      this.blueGlintSpr.visible = false;
      this.redGlintSpr.visible = false;
    }
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3) { a.copy(this.pos).y += 0.25; b.copy(this.pos).y += 1.65; }
  isAttacking() { return !!this.swing; }
  isProtectedByCover(): ForceProp | null { return null; }
  knockback(v: THREE.Vector3) {
    if (!this.alive) {
      if (this.ragdoll) { this.ragdoll.vel.copy(v); this.ragdoll.pitchV = -7.0; }
      return;
    }
    this.vel.copy(v);
    this.stun = Math.max(this.stun, 1.15);
    this.swing = null;
    this.aggro = true;
    this.avatar.play('Idle_Loop', 0.04);
    this.avatar.oneShot('Hit_Chest');
  }
  stagger(dur = 0.95) { this.vel.x *= 0.1; this.vel.z *= 0.1; this.recoil = Math.max(this.recoil, dur); this.swing = null; this.avatar.oneShot('Hit_Chest', { timeScale: 0.7 }); }
  beginForceGrab() {
    this.grabRig.begin();
    this.swing = null;
    this.stun = 0;
    this.aggro = true;
    this.vel.set(0, 0, 0);
  }
  updateForceGrab(pos: THREE.Vector3, vel: THREE.Vector3) {
    this.pos.copy(pos);
    this.grabRig.trackHeld(vel);
  }
  releaseForceGrab(throwVel: THREE.Vector3, isThrow: boolean) {
    this.grabRig.release(throwVel, isThrow);
  }

  tryBlock(from: THREE.Vector3, staggerDmg: number, stanceId: number, isHeavy: boolean, unblockable = false): TryBlockResult {
    this.aggro = true;
    const counterMatch = stanceId === this.counterStance;
    if (unblockable) {
      if (isHeavy) this.applyStaggerDamage(staggerDmg * 1.4, from, true);
      return { blocked: false, staggered: this.guardBrokenT > 0, counterMatch: true, recommendedStance: this.counterStance };
    }
    if (this.swing || this.stun > 0 || this.recoil > 0 || this.guardBrokenT > 0 || !this.avatar.saber.on) {
      return { blocked: false, staggered: this.guardBrokenT > 0, counterMatch, recommendedStance: this.counterStance };
    }
    _d.copy(from).sub(this.pos).setY(0).normalize();
    const facing = _d.dot(_vFace.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)));
    if (facing < 0.20) {
      return { blocked: false, staggered: false, counterMatch, recommendedStance: this.counterStance };
    }

    // Ghost of Tsushima Stagger System: Heavy attacks in matching counter stance (Stone) deal 2.6x Posture dmg!
    const effStagger = isHeavy
      ? staggerDmg * (counterMatch ? 2.6 : 0.45)
      : staggerDmg * (counterMatch ? 0.55 : 0.25);

    const blockChance = isHeavy ? (counterMatch ? 0.85 : 0.92) : 0.62;
    if (Math.random() < blockChance) {
      const broke = this.applyStaggerDamage(effStagger, from, counterMatch);
      if (broke) {
        return { blocked: false, staggered: true, counterMatch, recommendedStance: this.counterStance };
      }
      this.blockT = 0.36;
      this.attackCD = Math.min(this.attackCD, 0.42);
      return { blocked: true, staggered: false, counterMatch, recommendedStance: this.counterStance };
    }
    return { blocked: false, staggered: false, counterMatch, recommendedStance: this.counterStance };
  }

  applyStaggerDamage(amount: number, _from: THREE.Vector3, matchedCounter: boolean): boolean {
    if (!this.alive) return false;
    this.lastGuardHitT = this.game.time;
    this.guard = Math.max(0, this.guard - amount);
    this.bar.draw(this.hp / this.maxHp, this.guard / this.maxGuard, this.guard <= 0);
    if (this.guard <= 0 && this.guardBrokenT <= 0) {
      this.triggerGuardBreak(matchedCounter);
      return true;
    }
    return false;
  }

  onPerfectDodged(): void {
    this.hitPlayer = true;
    this.swing = null;
    this.attackTelegraph = null;
    this.blueGlintSpr.visible = false;
    this.redGlintSpr.visible = false;
    this.recoil = Math.max(this.recoil, 0.85);
  }

  private triggerGuardBreak(matchedCounter = true) {
    this.guard = 0;
    this.guardBrokenT = 2.8;
    this.recoil = 2.8;
    this.swing = null;
    this.attackTelegraph = null;
    this.blueGlintSpr.visible = false;
    this.redGlintSpr.visible = false;
    this.hitReactT = 0.48;
    this.hitReactPitch = -0.35;
    this.avatar.oneShot('Hit_Chest', { timeScale: 0.68 });
    const mid = this.pos.clone().setY(this.pos.y + 1.25);
    this.game.fx.burst(mid, matchedCounter ? 0xfff0b0 : 0xdceeff, 52, 9.5, { life: 0.52 });
    this.game.fx.flash(mid, 0xffffff, 1.38, 0.22);
    this.game.hud.flare('#ffe888', 0.68, 0.5, 0.48, 0.34);
    this.game.audio.staggerCrack(mid);
    this.game.hitStop(0.062);
    this.game.cam.shake(0.45);
    this.game.input.rumble(180, 0.75, 0.9);
    this.game.player.addResolve(0.5);
    this.game.hud.flashCombatBanner('STAGGERED!', '#ffe478');
  }

  canDeflect(from: THREE.Vector3) {
    if (!this.alive || this.swing || this.stun > 0 || this.recoil > 0 || this.guardBrokenT > 0 || !this.avatar.saber.on) return false;
    _d.copy(from).sub(this.pos).setY(0).normalize();
    return _d.dot(_vFace.set(Math.sin(this.yaw), 0, Math.cos(this.yaw))) > 0.2 && Math.random() < 0.72;
  }

  damage(n: number, from?: THREE.Vector3, hitInfo?: SaberHitInfo) {
    if (!this.alive) return;
    this.aggro = true;
    // Ghost of Tsushima Staggered Punish: 2.2x damage + dramatic finisher kill if HP drops below 45%!
    const wasBroken = this.guardBrokenT > 0;
    const dmg = wasBroken ? Math.round(n * 2.2) : n;
    this.hp -= dmg;
    if (wasBroken && this.hp > 0 && this.hp / this.maxHp < 0.45) {
      this.hp = 0;
    }
    if (wasBroken && this.hp > 0) {
      this.guardBrokenT = Math.min(this.guardBrokenT, 0.9);
      this.game.hud.flare('#ffd468', 0.55, 0.5, 0.48, 0.26);
    }
    this.bar.draw(this.hp / this.maxHp, this.guard / this.maxGuard, this.guardBrokenT > 0);
    if (this.hp > 0 && (hitInfo || n >= 22)) {
      if (hitInfo?.heavy || n >= 22) {
        this.recoil = Math.max(this.recoil, hitInfo?.heavy ? 0.42 : 0.32);
        this.swing = null;
      } else {
        this.recoil = Math.max(this.recoil, 0.24);
      }
      computeDirectionalHitReact(
        this as unknown as HitReactChannels,
        this.yaw,
        this.pos,
        this.vel,
        this.game,
        true,
        from,
        hitInfo,
      );
      const hitClip = hitInfo?.hitZone === 'head' && this.avatar.has('Hit_Head') ? 'Hit_Head' : 'Hit_Chest';
      this.avatar.oneShot(hitClip, { timeScale: 0.95 });
    }
    if (this.hp <= 0) {
      this.alive = false; this.grabRig.reset(); this.dyingT = 3.6; this.respawnT = 45;
      this.swing = null;
      this.attackTelegraph = null;
      this.blueGlintSpr.visible = false;
      this.redGlintSpr.visible = false;
      this.vel.set(0, 0, 0);
      this.avatar.saber.on = false;
      this.bar.spr.visible = false;
      this.avatar.clearShot(0);
      this.avatar.play('Idle_Loop', 0.03);
      this.ragdoll = initRagdoll(this.pos, from, undefined, hitInfo, this.yaw);
      if (hitInfo) {
        this.game.fx.burst(hitInfo.impactPos, 0xff7048, 46, 8.2, { life: 0.72, dir: hitInfo.sweepDir, spread: 0.58 });
      } else {
        this.game.fx.burst(this.pos.clone().setY(this.pos.y + 1), 0xff6040, 55, 6.5, { life: 0.8 });
      }
      this.game.player.onEnemyDefeated(this.pos);
      this.game.research.log('enemy_defeated', { kind: 'duelist' });
    }
  }

  update(dt: number) {
    if (!this.enabled) return;
    const game = this.game, player = game.player, av = this.avatar;
    if (!this.alive) {
      if (this.dyingT > 0) {
        this.dyingT -= dt;
        if (this.ragdoll) {
          stepRagdoll(this.ragdoll, this.pos, this, av, game, dt);
          av.arm.R[2].getWorldPosition(_handP);
          av.root.worldToLocal(_handP);
          av.saber.group.position.copy(_handP);
          av.saber.group.visible = av.saber.extended > 0.08;
        } else av.update(dt);
        av.saber.update(dt, av.saber.extended > 0, false);
        if (this.dyingT <= 0) {
          av.body.position.set(0, 0, 0);
          av.body.rotation.set(0, 0, 0);
          av.root.visible = false;
          this.ragdoll = null;
        }
        return;
      }
      if (this.noRespawn) return;
      this.respawnT -= dt;
      if (this.respawnT <= 0 && player.pos.distanceTo(this.home) > 80) {
        this.alive = true; this.hp = this.maxHp; this.pos.copy(this.home);
        av.body.position.set(0, 0, 0); av.body.rotation.set(0, 0, 0);
        av.root.visible = true; av.clearShot(0); av.play('Idle_Loop', 0);
        this.aggro = false;
        this.ragdoll = null;
      }
      return;
    }

    const toP = _d.copy(player.pos).sub(this.pos); toP.y = 0;
    const dist = toP.length();
    if (dist > (game.isMobileGraphics ? 140 : 150)) { av.root.visible = false; return; }
    av.root.visible = true;

    if (this.grabRig.active) {
      this.bar.spr.visible = true;
      this.bar.draw(this.hp / this.maxHp);
      av.saber.on = false;
      if (this.grabRig.step(this, av, game, dt, (dmg, from) => this.damage(dmg, from))) {
        av.saber.update(dt, av.saber.extended > 0, false);
        return;
      }
    }

    const canFight = player.mode === 'foot' && !player.dead;
    const wasAggro = this.aggro;
    if (canFight && dist < 24) this.aggro = true;
    if (!canFight || dist > 52) this.aggro = false;
    if (this.aggro !== wasAggro) {
      av.setSaberOn(this.aggro, game.audio, this.pos);
    } else {
      av.saber.on = this.aggro;
    }
    this.bar.spr.visible = this.aggro;
    if (this.guardBrokenT > 0) {
      this.guardBrokenT = Math.max(0, this.guardBrokenT - dt);
      if (this.guardBrokenT <= 0) this.guard = Math.round(this.maxGuard * 0.6);
    } else if (game.time - this.lastGuardHitT > 2.4 && this.guard < this.maxGuard) {
      this.guard = Math.min(this.maxGuard, this.guard + 16 * dt);
    }
    this.bar.draw(this.hp / this.maxHp, this.guard / this.maxGuard, this.guardBrokenT > 0);

    this.stun -= dt; this.recoil -= dt; this.blockT -= dt; this.attackCD -= dt; this.stanceT -= dt;
    this.hitReactT = Math.max(0, this.hitReactT - dt);
    if (this.aggro && this.stanceT <= 0 && !this.swing) {
      this.stance = Math.floor(rnd() * 4);
      this.stanceT = 4 + rnd() * 4;
    }

    let tx = 0, tz = 0, sp = 0;
    if (this.stun > 0) {
      this.vel.y -= 14 * dt;
    } else if (this.aggro && this.recoil <= 0 && this.guardBrokenT <= 0) {
      this.yaw = dampAngle(this.yaw, Math.atan2(toP.x, toP.z), 9, dt);
      const nx = toP.x / (dist || 1), nz = toP.z / (dist || 1);
      if (dist > 2.5) { tx = nx; tz = nz; sp = dist > 6.5 ? 4.1 : 2.6; }
      else if (dist < 1.55) { tx = -nx; tz = -nz; sp = 1.7; }
      else {
        tx = nz * this.strafeDir; tz = -nx * this.strafeDir; sp = 1.5;
        if (Math.random() < dt * 0.45) this.strafeDir *= -1;
      }
      if (!this.swing && this.attackCD <= 0 && dist < 3.25) {
        const st = STANCES[this.stance % 4];
        const isHeavy = this.comboStep === 2 || rnd() < 0.32;
        const unblockable = isHeavy && (this.comboStep === 2 || rnd() < 0.42);
        const r = swingForStance(this.stance, isHeavy ? 'heavy' : 'light', this.comboStep);
        this.swing = {
          u: r.u,
          t: 0,
          dur: Math.max(0.72, st.dur * (unblockable ? 1.95 : isHeavy ? 1.68 : 1.52)),
          dmg: Math.round(st.dmg * (unblockable ? 0.78 : isHeavy ? 0.62 : 0.46)),
          staggerDmg: 16,
          stanceId: this.stance,
          kind: isHeavy ? 'heavy' : 'normal',
          arc: r.arc,
          weight: isHeavy ? 'heavy' : 'light',
          unblockable,
          hit: new Set(),
          chain: this.comboStep,
          name: r.name,
          lungeDone: false,
          whooshed: false,
          bodyDip: r.bodyDip,
          bodyLeanX: r.bodyLeanX,
          bodyLeanZ: r.bodyLeanZ,
        };
        this.comboStep = (this.comboStep + 1) % 3;
        this.hitPlayer = false;
        this.glintSoundPlayed = false;
        this.attackCD = isHeavy ? (1.15 + rnd() * 0.90) : (0.78 + rnd() * 0.80);
      }
    } else if (!this.aggro) {
      const dx = this.home.x - this.pos.x, dz = this.home.z - this.pos.z, dl = Math.hypot(dx, dz);
      if (dl > 1.5) { tx = dx / dl; tz = dz / dl; sp = 1.6; this.yaw = dampAngle(this.yaw, Math.atan2(tx, tz), 4, dt); }
    }

    if (this.stun <= 0) {
      if (this.swing) sp *= 0.42;
      if (this.recoil > 0 || this.guardBrokenT > 0) sp = 0;
      this.vel.x += (tx * sp - this.vel.x) * Math.min(1, 7.2 * dt);
      this.vel.z += (tz * sp - this.vel.z) * Math.min(1, 7.2 * dt);
      this.vel.y = 0;
    }

    if (this.swing && !this.swing.lungeDone && this.swing.t >= this.swing.dur * 0.30) {
      this.swing.lungeDone = true;
      this.vel.x += Math.sin(this.yaw) * 2.8;
      this.vel.z += Math.cos(this.yaw) * 2.8;
    }

    this.pos.addScaledVector(this.vel, dt);
    game.phys.pushOut(this.pos, 0.35, 1.7, 0.55);
    const g = game.phys.ground(this.pos.x, this.pos.z, this.pos.y + 0.7, _g);
    if (this.pos.y <= g.h || this.stun <= 0) { this.pos.y = g.h; this.vel.y = Math.max(0, this.vel.y); }

    let active = false;
    let twistYaw = 0, twistPitch = 0;
    this.attackTelegraph = null;
    if (this.swing) {
      this.swing.t += dt;
      const p = clamp(this.swing.t / this.swing.dur, 0, 1);
      const isHeavy = this.swing.weight === 'heavy' || this.swing.kind === 'heavy';
      const impactFrac = isHeavy ? 0.52 : 0.44;
      const impactTime = this.swing.dur * impactFrac;
      const timeToImpact = Math.max(0, impactTime - this.swing.t);
      const glint: 'blue' | 'red' = this.swing.unblockable ? 'red' : 'blue';

      if (p < impactFrac && !this.hitPlayer) {
        if (!this.glintSoundPlayed && p >= 0.06) {
          this.glintSoundPlayed = true;
          if (glint === 'red') game.audio.unblockableGlint(this.pos);
          else game.audio.parryGlint(this.pos);
        }
        this.attackTelegraph = {
          glint,
          progress: clamp(p / impactFrac, 0, 1),
          timeToImpact,
          parryWindow: glint === 'blue' && timeToImpact <= 0.32,
          perfectWindow: glint === 'red' ? timeToImpact <= 0.22 : timeToImpact <= 0.15,
          unblockable: glint === 'red',
        };
        syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, glint, this.attackTelegraph.progress, game.time);
      } else {
        syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, game.time);
      }

      if (!this.swing.whooshed && this.swing.t >= this.swing.dur * (isHeavy ? 0.34 : 0.24)) {
        this.swing.whooshed = true;
        game.audio.swing(isHeavy ? 1.32 : 0.96);
      }
      const pr = bladePose(this.swing, this.stance, 0, _h, _a, game.time, 0, false);
      active = pr.active; twistYaw = pr.twistYaw; twistPitch = pr.twistPitch;
      if (active && !this.hitPlayer) {
        const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
        _pa.set(this.pos.x + _h.x * c + _h.z * s, this.pos.y + _h.y, this.pos.z - _h.x * s + _h.z * c);
        _pb.set(_pa.x + (_a.x * c + _a.z * s) * 1.1, _pa.y + _a.y * 1.1, _pa.z + (-_a.x * s + _a.z * c) * 1.1);
        player.capsule(_a, _b);
        if (segSegDist(_pa, _pb, _a, _b) < 0.50) {
          this.hitPlayer = true;
          const mid = _pa.clone().lerp(_pb, 0.6);
          const outcome = player.resolveIncomingStrike(this.pos, this.swing.dmg, glint, this);
          if (outcome === 'perfect_parry') {
            this.swing = null;
            this.attackTelegraph = null;
            syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, game.time);
            this.applyStaggerDamage(999, player.pos, true);
          } else if (outcome === 'parry') {
            this.swing = null;
            this.attackTelegraph = null;
            syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, game.time);
            if (!this.applyStaggerDamage(48, player.pos, true)) {
              this.stagger(1.35);
            }
          } else if (outcome === 'perfect_dodge') {
            this.swing = null;
            this.attackTelegraph = null;
            syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, game.time);
            this.stagger(0.85);
          } else if (outcome === 'block') {
            game.fx.burst(mid, 0xfff2b0, 32, 7.5, { life: 0.36 });
            game.fx.flash(mid, 0xffffff, 0.72, 0.14);
            game.audio.clash(mid);
            this.swing = null;
            this.attackTelegraph = null;
            syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, game.time);
            this.applyStaggerDamage(14, player.pos, false);
            this.stagger(0.38);
          } else if (outcome === 'hit') {
            game.fx.burst(mid, 0xff8060, 20, 5.5, { life: 0.4 });
            game.audio.hit(mid);
          }
        }
      }
      if (this.swing && this.swing.t >= this.swing.dur) {
        this.swing = null;
        this.attackTelegraph = null;
        syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, game.time);
      }
    } else {
      syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, game.time);
    }

    const dHr = this.hitReactT > 0 ? Math.sin((this.hitReactT / Math.max(0.08, this.hitReactDur)) * Math.PI) : 0;
    const stagSlump = this.guardBrokenT > 0 ? clamp(this.guardBrokenT / 0.35, 0, 1) : 0;
    const armed = av.saber.on || av.saber.extended > 0;
    const pr = armed ? bladePose(this.swing, this.stance, this.blockT > 0 ? 1 : 0, _h, _a, game.time, 0, false) : null;
    av.root.position.copy(this.pos);
    av.root.rotation.set(0, this.yaw, 0);
    const dSpd = Math.hypot(this.vel.x, this.vel.z);
    const dSinY = Math.sin(this.yaw), dCosY = Math.cos(this.yaw);
    const dFwd = dSpd > 0.2 ? (this.vel.x * dSinY + this.vel.z * dCosY) / dSpd : 1;
    const dRight = dSpd > 0.2 ? (this.vel.x * (-dCosY) + this.vel.z * dSinY) / dSpd : 0;
    av.locomotion(dSpd, true, false, 0, av.saber.on, this.blockT > 0, dFwd, dRight, dt, false);
    // Ground Duelist cleanly through hips vertical drop + Two-Foot Grounding IK (NEVER sink boots via body.position.y!)
    const duelistDrop = clamp(-0.22 * stagSlump - (pr?.bodyDip ?? 0) * 0.55 + this.hitReactBodyY * dHr, -0.34, 0.02);
    av.body.position.set(0, 0, 0);
    av.body.rotation.set(0, pr?.bodySpinYaw ?? 0, 0);
    av.update(dt);
    if (Math.abs(duelistDrop) > 0.002) {
      av.applyHipsVerticalOffset(duelistDrop);
    }
    const dPitch = this.hitReactPitch * 0.55 * dHr - 0.26 * stagSlump + (pr?.bodyLeanZ ?? 0) * 0.45;
    const dRoll = this.hitReactRoll * 0.65 * dHr + Math.sin(game.time * 5.2) * 0.06 * stagSlump + (pr?.bodyLeanX ?? 0) * 0.45;
    if (Math.abs(dPitch) + Math.abs(dRoll) > 0.002) {
      av.twist(0, dPitch, dRoll);
    }
    av.saber.unblockableGlow = this.swing?.unblockable ? 1 : 0;
    if (armed && pr) {
      if (stagSlump > 0.08) {
        // Dramatic Guard-Break stagger: open chest, saber flung wide right & low!
        _h.set(-0.46, Math.max(0.68, 0.92 + duelistDrop * 0.5), 0.12);
        _a.set(-0.78, -0.42, 0.45).normalize();
      } else {
        _h.y = Math.max(0.46, _h.y + duelistDrop);
      }
      av.saber.pose(_h, _a);
      poseAvatarToSaber(av, stagSlump <= 0.12, (this.swing ? twistYaw : pr.twistYaw) + this.hitReactYaw * dHr, (this.swing ? twistPitch : pr.twistPitch) + this.hitReactPitch * dHr - 0.18 * stagSlump, pr);
      const lookYawTotal = (dHr > 0.02 ? this.hitReactHeadYaw * dHr : 0) + (pr.headCounterYaw ?? 0) + 0.28 * stagSlump;
      const lookPitchTotal = (dHr > 0.02 ? this.hitReactHeadPitch * dHr : 0) + 0.22 * stagSlump;
      if (Math.abs(lookYawTotal) > 0.01 || Math.abs(lookPitchTotal) > 0.01) {
        av.look(clamp(lookYawTotal, -0.68, 0.68), lookPitchTotal);
      }
      if (dHr > 0.02) {
        av.twist(0, 0, this.hitReactRoll * 0.7 * dHr);
      }
    } else if (dHr > 0.02) {
      av.twist(this.hitReactYaw * dHr, this.hitReactPitch * dHr, this.hitReactRoll * dHr);
      av.look(this.hitReactHeadYaw * dHr, this.hitReactHeadPitch * dHr);
    }
    // Pin both Duelist boots cleanly to floor plane when planted
    if (dSpd < 0.8) {
      _footL.set(this.pos.x + 0.22 * dCosY + 0.14 * dSinY, g.h, this.pos.z - 0.22 * dSinY + 0.14 * dCosY);
      _footR.set(this.pos.x - 0.22 * dCosY - 0.14 * dSinY, g.h, this.pos.z + 0.22 * dSinY - 0.14 * dCosY);
      _kneeL.set(dSinY, 0.16, dCosY).normalize();
      _kneeR.set(dSinY, 0.16, dCosY).normalize();
      av.plantFoot('L', _footL, _kneeL, 0.92);
      av.plantFoot('R', _footR, _kneeR, 0.92);
    }
    av.saber.update(dt, armed, active);
  }
}

// ======================================================================= Imperial AT-ST Scout Walker (articulated CC-BY 4.0 GLB)
export class AtStWalkerEnemy implements GroundEnemy {
  kind = 'atst' as const;
  group = new THREE.Group();
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  hp = 260;
  maxHp = 260;
  alive = true;
  enabled = true;
  radius = 2.15;
  counterStance = 3; // Heavy Crossguard counters heavy armored walkers
  beginForceGrab?: () => void;
  isProtectedByCover?: (attackerPos: THREE.Vector3) => ForceProp | null;
  private wp = 0;
  private walkPhase = rnd() * 6.28;
  private headYaw = 0;
  private headPitch = 0;
  private fireCD = 1.4 + rnd() * 1.2;
  private dyingT = 0;
  private respawnT = 0;
  private fallDir = rnd() < 0.5 ? 1 : -1;
  private modelBuilt = false;
  private headNode: THREE.Object3D | null = null;
  private legL: THREE.Object3D | null = null;
  private legR: THREE.Object3D | null = null;
  private chinMuzzles: THREE.Object3D[] = [];
  private bar = makeHealthBar('#ff6838');

  constructor(private game: Game, private patrol: THREE.Vector3[]) {
    this.pos.copy(patrol[0]);
    this.group.position.copy(this.pos);
    this.bar.spr.position.y = 9.8;
    this.bar.spr.scale.set(2.4, 0.36, 1);
    this.group.add(this.bar.spr);
    game.scene.add(this.group);
    this.ensureModel();
  }

  private ensureModel() {
    if (this.modelBuilt) return;
    const fotg = cloneFotgModel('atst');
    if (!fotg) return;
    this.modelBuilt = true;
    fotg.scale.setScalar(1.05); // ~9.2 m tall (1:1 scale relative to 1.8 m Jedi on foot)
    this.headNode = fotg.getObjectByName('Head') ?? null;
    this.legL = fotg.getObjectByName('LegLeft') ?? null;
    this.legR = fotg.getObjectByName('LegRight') ?? null;
    this.chinMuzzles = [];
    for (const side of [-1, 1]) {
      const m = new THREE.Object3D();
      if (this.headNode) {
        m.position.set(side * 0.28, -0.55, 2.98);
        this.headNode.add(m);
      } else {
        m.position.set(side * 0.3, 5.5, 3.2);
        this.group.add(m);
      }
      this.chinMuzzles.push(m);
    }
    this.group.add(fotg);
  }

  setEnabled(v: boolean) {
    this.enabled = v;
    this.group.visible = v && (this.alive || this.dyingT > 0);
  }

  dispose() {
    this.game.scene.remove(this.group);
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3) {
    a.copy(this.pos).y += 0.45;
    b.copy(this.pos).y += 8.6;
  }

  tryBlock(_from: THREE.Vector3, _staggerDmg: number, stanceId: number): TryBlockResult {
    return { blocked: false, staggered: false, counterMatch: stanceId === 3, recommendedStance: 3 };
  }
  isAttacking() { return false; }
  knockback() { /* Heavy 9-meter armored walker ignores infantry knockback */ }
  stagger() { /* Resists stagger */ }

  damage(n: number) {
    if (!this.alive) return;
    this.hp -= n;
    this.bar.draw(this.hp / this.maxHp);
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.dyingT = 1.6;
      this.respawnT = 28;
      this.bar.spr.visible = false;
      const boomPos = this.pos.clone().setY(this.pos.y + 5.8);
      this.game.fx.explosion(boomPos, 2.1);
      this.game.debris?.burst(boomPos, 7, 0.9, 28);
      this.game.audio.explosion(boomPos);
      this.game.hud.toast('Imperial AT-ST Scout Walker destroyed!', '#ffd84f');
    }
  }

  update(dt: number) {
    if (!this.enabled) return;
    this.ensureModel();

    if (!this.alive) {
      if (this.dyingT > 0) {
        this.dyingT -= dt;
        const p = clamp(1 - this.dyingT / 1.6, 0, 1);
        const ease = p * p;
        this.group.rotation.z = this.fallDir * ease * 1.24;
        this.group.rotation.x = ease * 0.22;
        this.group.position.y = this.pos.y - ease * 2.4;
        if (this.dyingT <= 0) this.group.visible = false;
      } else {
        this.respawnT -= dt;
        if (this.respawnT <= 0) {
          this.alive = true;
          this.hp = this.maxHp;
          this.pos.copy(this.patrol[0]);
          this.pos.y = this.game.terrain.heightAt(this.pos.x, this.pos.z);
          this.group.position.copy(this.pos);
          this.group.rotation.set(0, this.yaw, 0);
          this.group.visible = this.enabled;
        }
      }
      return;
    }

    const ship = this.game.activeShip;
    const inShip = !!(ship && ship.occupied && ship.state === 'flying');
    const tgtPos = inShip ? ship!.pos : this.game.player.pos;
    const tgtVel = inShip ? _d.copy(ship!.forward).multiplyScalar(ship!.speed) : this.game.player.vel;
    const engageRange = inShip ? 165 : 68;

    const dxP = tgtPos.x - this.pos.x;
    const dzP = tgtPos.z - this.pos.z;
    const distP = Math.hypot(dxP, dzP);
    if (this.game.isMobileGraphics) {
      const showMob = distP <= 520;
      this.group.visible = showMob;
      if (!showMob) {
        this.bar.spr.visible = false;
        return;
      }
    } else if (!this.group.visible) {
      this.group.visible = true;
    }
    const engaged = !this.game.player.dead && distP < engageRange;

    this.bar.spr.visible = this.hp < this.maxHp && distP < 95;

    // Patrol along route (or hold firing stance if player is very close)
    let moving = false;
    if (this.patrol.length > 1 && (!engaged || distP > 24)) {
      const w = this.patrol[this.wp];
      const wx = w.x - this.pos.x;
      const wz = w.z - this.pos.z;
      const wl = Math.hypot(wx, wz);
      if (wl < 3.0) this.wp = (this.wp + 1) % this.patrol.length;
      const tx = wx / (wl || 1);
      const tz = wz / (wl || 1);
      const walkSpd = engaged ? 3.2 : 2.5;
      this.yaw = dampAngle(this.yaw, engaged ? Math.atan2(dxP, dzP) : Math.atan2(tx, tz), 1.8, dt);
      const fwdX = Math.sin(this.yaw);
      const fwdZ = Math.cos(this.yaw);
      this.vel.set(fwdX * walkSpd, 0, fwdZ * walkSpd);
      this.pos.x += this.vel.x * dt;
      this.pos.z += this.vel.z * dt;
      moving = true;
    } else if (engaged) {
      this.yaw = dampAngle(this.yaw, Math.atan2(dxP, dzP), 1.8, dt);
      this.vel.set(0, 0, 0);
    }

    this.pos.y = this.game.terrain.heightAt(this.pos.x, this.pos.z);

    if (moving) {
      this.walkPhase += dt * 2.6;
      const s = Math.sin(this.walkPhase);
      if (this.legL) this.legL.rotation.x = s * 0.34;
      if (this.legR) this.legR.rotation.x = -s * 0.34;
      this.group.position.set(this.pos.x, this.pos.y + Math.abs(s) * 0.24, this.pos.z);
      this.group.rotation.set(Math.sin(this.walkPhase * 2) * 0.02, this.yaw, Math.cos(this.walkPhase) * 0.032);
    } else {
      if (this.legL) this.legL.rotation.x *= Math.max(0, 1 - dt * 5);
      if (this.legR) this.legR.rotation.x *= Math.max(0, 1 - dt * 5);
      this.group.position.copy(this.pos);
      this.group.rotation.set(0, this.yaw, 0);
    }

    let wantHeadYaw = Math.sin(this.game.time * 0.7 + this.walkPhase * 0.2) * 0.35;
    let wantHeadPitch = 0;
    let canFire = false;
    if (engaged) {
      const headY = this.pos.y + 6.1;
      const aimY = inShip ? tgtPos.y : tgtPos.y + 1.15;
      let relYaw = Math.atan2(dxP, dzP) - this.yaw;
      while (relYaw > Math.PI) relYaw -= Math.PI * 2;
      while (relYaw < -Math.PI) relYaw += Math.PI * 2;
      if (Math.abs(relYaw) < 1.25) {
        wantHeadYaw = clamp(relYaw, -1.12, 1.12);
        wantHeadPitch = clamp(-Math.atan2(aimY - headY, Math.max(4, distP)), -0.55, 0.45);
        canFire = true;
      }
    }
    this.headYaw += (wantHeadYaw - this.headYaw) * Math.min(1, dt * 4.5);
    this.headPitch += (wantHeadPitch - this.headPitch) * Math.min(1, dt * 4.5);
    if (this.headNode) {
      this.headNode.rotation.y = this.headYaw;
      this.headNode.rotation.x = this.headPitch;
    }

    if (canFire) {
      this.fireCD -= dt;
      if (this.fireCD <= 0) {
        this.fireCD = 1.25 + rnd() * 0.75;
        this.group.updateMatrixWorld(true);
        const boltSpd = inShip ? 210 : 48;
        const aimBase = _a.copy(tgtPos);
        if (!inShip) aimBase.y += 1.15;
        aimBase.addScaledVector(tgtVel, (distP / boltSpd) * 0.48);
        for (let m = 0; m < this.chinMuzzles.length; m++) {
          this.chinMuzzles[m].getWorldPosition(_b);
          const dir = _h.copy(aimBase).add(
            new THREE.Vector3((rnd() - 0.5) * 1.4, (rnd() - 0.5) * 0.9, (rnd() - 0.5) * 1.4),
          ).sub(_b).normalize().multiplyScalar(boltSpd);
          this.game.bolts.fire(_b, dir, 'enemy', {
            damage: 10,
            life: 2.6,
            length: 2.4,
            width: 1.35,
            color: 0xff2e24,
          });
          this.game.fx.flash(_b, 0xff4030, 0.85, 0.08);
        }
        this.game.audio.blaster(this.pos);
      }
    }
  }
}

// ======================================================================= TIE Interceptor enemy
export class Fighter {
  group = new THREE.Group();
  pos = new THREE.Vector3();
  fwd = new THREE.Vector3(1, 0, 0);
  vel = new THREE.Vector3();
  speed = 105;
  hp = 35;
  alive = true;
  enabled = true;
  mode: 'patrol' | 'attack' | 'evade' = 'patrol';
  private modeT = 0;
  private fireCD = 0;
  private burst = 0;
  private respawnT = 0;
  private phase: number;
  private bankV = 0;
  private plumes: THREE.Group[] = [];

  constructor(private game: Game, private cx: number, private cz: number, private radius: number, private alt: number, phase: number, elite = false) {
    this.phase = phase;
    const built =
      buildFotgFighterMesh('tie_interceptor', true) ??
      (game.isMobileGraphics
        ? buildRogueLiteFighterMesh('tie_interceptor', elite)
        : buildTieInterceptorMesh({ eliteStripe: elite }));
    built.model.traverse((c) => { if (c.name === 'gear') c.visible = false; });
    for (const p of built.plumes) {
      p.visible = true;
      p.scale.set(game.isMobileGraphics ? 1 : 0.95, game.isMobileGraphics ? 1 : 0.95, 0.9);
    }
    this.plumes = built.plumes;
    this.group.add(built.model);
    game.scene.add(this.group);
    this.respawn();
  }

  respawn() {
    this.alive = true; this.hp = 35; this.mode = 'patrol';
    this.pos.set(this.cx + Math.cos(this.phase) * this.radius, this.alt, this.cz + Math.sin(this.phase) * this.radius);
    this.fwd.set(-Math.sin(this.phase), 0, Math.cos(this.phase));
    this.group.visible = this.enabled;
  }

  damage(n: number, hitPoint?: THREE.Vector3, overkill = false) {
    if (!this.alive) return;
    this.hp -= n;
    this.game.fx.burst(hitPoint ?? this.pos, 0xffb060, 12, 8, { life: 0.3, gravity: 0 });
    if (this.mode === 'patrol') this.mode = 'attack';
    if (this.hp <= 0 || (this.hp <= 9 && rnd() < 0.36)) {
      this.hp = 0;
      this.alive = false; this.respawnT = 35;
      this.group.visible = false;
      if (this.game.crashes) {
        this.game.crashes.spawn({
          variant: 'tie_interceptor',
          pos: this.pos,
          quat: this.group.quaternion,
          vel: this.vel,
          hitPoint,
          overkill,
          inSpace: false,
          preferProcedural: true,
          floorAt: (x, z) => this.game.phys.floorAt(x, z),
          waterAt: () => -1.5,
        });
      } else {
        this.game.fx.explosion(this.pos, 1.6);
        this.game.audio.explosion();
      }
      this.game.input.rumble(180, 0.7, 0.9);
      this.game.hud.toast('TIE Interceptor destroyed', '#ffd080');
      this.game.research.log('enemy_defeated', { kind: 'tie_interceptor' });
    }
  }

  update(dt: number) {
    if (!this.enabled) return;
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
    const desired = _fDes;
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
    const prev = _fPrev.copy(this.fwd);
    if (ang > 1e-4) this.fwd.lerp(desired, Math.min(1, turn / ang)).normalize();
    const turnSide = prev.cross(this.fwd).y;
    this.bankV = THREE.MathUtils.lerp(this.bankV, clamp(-turnSide * 60, -1.2, 1.2), 1 - Math.exp(-4 * dt));
    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.pos.addScaledVector(this.vel, dt);
    const floorHere = game.phys.floorAt(this.pos.x, this.pos.z);
    if (this.pos.y < floorHere + 8) this.pos.y = floorHere + 8;
    _fNeg.copy(this.fwd).negate();
    _fM4.lookAt(_fZero, _fNeg, _yAxis);
    _fQ1.setFromAxisAngle(_fZAxis, this.bankV);
    this.group.quaternion.setFromRotationMatrix(_fM4).multiply(_fQ1);
    this.group.position.copy(this.pos);
  }

  private fire() {
    const ship = this.game.ship;
    const muzzle = _fMuz.copy(this.pos).addScaledVector(this.fwd, 3.8);
    const dir = _fDir.copy(ship.pos);
    dir.x += (rnd() - 0.5) * 6;
    dir.y += (rnd() - 0.5) * 6;
    dir.z += (rnd() - 0.5) * 6;
    dir.sub(muzzle).normalize().multiplyScalar(400);
    this.game.bolts.fire(muzzle, dir, 'enemy', { damage: 6, life: 2.2, length: 4.5, width: 1.6, color: 0x3eff5c });
    this.game.audio.blaster(this.pos);
  }
}

// ======================================================================= manager
export class EnemyManager {
  ground: GroundEnemy[] = [];
  duelists: Duelist[] = [];
  walkers: AtStWalkerEnemy[] = [];
  fighters: Fighter[] = [];
  private sandboxGround: (Droid | Duelist | AtStWalkerEnemy)[] = [];
  private missionTroopers: Droid[] = [];
  private customGround: GroundEnemy[] = [];

  constructor(private game: Game) {
    const tY = game.terrain.zoneHeight['temple'];
    const { x, z } = TEMPLE;
    // 10 Clone Trooper defenders across the Grand Temple Ruins courtyard, amphitheater & flanks
    for (let i = 0; i < 10; i++) {
      const a0 = (i / 10) * Math.PI * 2;
      const r = i < 6 ? (22 + (i % 2) * 10) : (38 + (i % 2) * 8);
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k < 4; k++) { const a = a0 + k * 0.45; pts.push(new THREE.Vector3(x + Math.cos(a) * r, tY, z + Math.sin(a) * r)); }
      pts.push(...pts.slice(1, -1).reverse());
      const templeVariant: TrooperVariant = i % 3 === 2 ? 'clone_p1' : 'clone_p2';
      this.sandboxGround.push(new Droid(game, pts, false, templeVariant));
    }
    // 4 Town Plaza & Outpost Clone Trooper patrols
    for (const [px, pz] of [[-560, -330], [-600, -200], [-14, 316], [14, 322]]) {
      const pts = [new THREE.Vector3(px, 0, pz), new THREE.Vector3(px + 14, 0, pz + 10)];
      pts.forEach((p) => { p.y = game.terrain.heightAt(p.x, p.z); });
      this.sandboxGround.push(new Droid(game, pts, false, 'clone_p2'));
    }
    // 4 Rogue Sith Duelists around the Temple steps & upper dueling plaza
    for (const [dx, dz] of [[-9, 27], [9, 27], [-14, 44], [14, 44]]) {
      const d = new Duelist(game, new THREE.Vector3(x + dx, tY, z + dz));
      this.sandboxGround.push(d); this.duelists.push(d);
    }
    this.ground = [...this.sandboxGround];
    // 12 patrolling Imperial TIE Interceptors in Meridian Isle skies (4 active in Mobile mode)
    for (let i = 0; i < 6; i++) this.fighters.push(new Fighter(game, 300, -1150, 340, 155 + (i % 2) * 28, (i / 6) * Math.PI * 2, i % 2 === 0));
    for (let i = 0; i < 6; i++) this.fighters.push(new Fighter(game, -160, -480, 310, 130 + (i % 3) * 24, (i / 6) * Math.PI * 2, i % 3 === 0));
    this.syncGraphicsTier();
  }

  syncGraphicsTier() {
    const lite = this.game.isMobileGraphics;
    const inOrder66 = !!(this.game.order66?.active || this.game.campaign?.active);
    const inDedicatedMode = !!(
      this.game.assault?.active ||
      this.game.nonnah?.active ||
      this.game.sullust?.active ||
      this.game.corellia?.active ||
      this.game.kile2?.active ||
      this.game.jediStarfighter?.active ||
      this.game.republicCommando?.active ||
      this.game.podrace?.active ||
      this.game.coruscantCity?.active
    );
    if (inDedicatedMode) {
      for (const e of this.sandboxGround) e.setEnabled(false);
      for (const f of this.fighters) {
        f.enabled = false;
        f.group.visible = false;
      }
      for (const t of this.missionTroopers) t.setEnabled(false);
      return;
    }
    if (inOrder66) {
      for (const e of this.sandboxGround) e.setEnabled(false);
      for (const f of this.fighters) {
        f.enabled = false;
        f.group.visible = false;
      }
      for (let i = 0; i < this.missionTroopers.length; i++) {
        // In Mobile mode keep 12 of 18 tactical defenders spread evenly across Acts 1-4
        this.missionTroopers[i].setEnabled(!lite || i % 3 !== 2);
      }
    } else {
      let droidIdx = 0;
      let duelistIdx = 0;
      let walkerIdx = 0;
      for (let i = 0; i < this.sandboxGround.length; i++) {
        const e = this.sandboxGround[i];
        if (!lite) {
          e.setEnabled(true);
        } else if (e.kind === 'duelist') {
          e.setEnabled(duelistIdx++ < 2);
        } else if (e.kind === 'atst') {
          e.setEnabled(walkerIdx++ < 2);
        } else {
          // Keep 6 Temple/Town Stormtroopers in Mobile mode (balanced for 30 FPS small screens)
          e.setEnabled(droidIdx % 2 === 0 && droidIdx < 12);
          droidIdx++;
        }
      }
      for (let i = 0; i < this.fighters.length; i++) {
        const f = this.fighters[i];
        const en = !lite || i % 2 === 0; // 6 sky TIEs in Mobile mode vs 12 in Standard/Quality
        f.enabled = en;
        f.group.visible = en && f.alive;
      }
    }
  }

  setOrder66Mode(
    active: boolean,
    spawns: THREE.Vector3[] = [],
    forcedVariant?: TrooperVariant,
    extraEnemies: GroundEnemy[] = [],
  ) {
    for (const e of this.sandboxGround) e.setEnabled(!active);
    for (const f of this.fighters) f.group.visible = !active && f.alive;
    for (const t of this.missionTroopers) t.dispose();
    this.missionTroopers = [];
    this.customGround = active ? [...extraEnemies] : [];
    if (active) {
      for (let i = 0; i < spawns.length; i++) {
        const sp = spawns[i];
        const p2 = sp.clone().add(new THREE.Vector3(4, 0, -4));
        const cloneVariant: TrooperVariant = forcedVariant ?? (i % 3 === 2 ? 'clone_p1' : 'clone_p2');
        const trooper = new Droid(this.game, [sp.clone(), p2], true, cloneVariant);
        this.missionTroopers.push(trooper);
      }
      this.ground = [...this.missionTroopers, ...this.customGround];
    } else {
      this.ground = [...this.sandboxGround];
    }
    this.syncGraphicsTier();
  }

  /** Register custom mission GroundEnemy instances (e.g., Act III Tython Inquisitors, Scout Troopers & Droids). */
  setCustomGroundEnemies(enemies: GroundEnemy[]): void {
    for (const e of this.sandboxGround) e.setEnabled(false);
    for (const f of this.fighters) {
      f.enabled = false;
      f.group.visible = false;
    }
    for (const t of this.missionTroopers) t.dispose();
    this.missionTroopers = [];
    this.customGround = [...enemies];
    this.ground = [...this.customGround];
  }

  /** Await all active ground troopers' 3D Clone Trooper skins behind the loading screen so spawning never stutters. */
  public async ensureTrooperSkinsReady(): Promise<void> {
    const tasks: Promise<void>[] = [];
    for (const e of this.ground) {
      if (e instanceof Droid) tasks.push(e.ensureSkinReady());
    }
    if (tasks.length > 0) await Promise.all(tasks);
  }

  update(dt: number) {
    for (const e of this.ground) e.update(dt);
    if (!this.game.order66?.active && !this.game.campaign?.active) {
      for (const f of this.fighters) f.update(dt);
    }
  }

  bestTarget(pos: THREE.Vector3, fwd: THREE.Vector3, range: number, maxAngle: number): Fighter | null {
    let best: Fighter | null = null, bestA = maxAngle;
    for (const f of this.fighters) {
      if (!f.enabled || !f.alive) continue;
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

  visitEnemyShips(cb: (pos: THREE.Vector3, vel: THREE.Vector3, hitRadius: number, chasingPlayer: boolean) => void): void {
    if (this.game.order66?.active || this.game.campaign?.active) return;
    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (!f.enabled || !f.alive) continue;
      cb(f.pos, f.vel, 5.8, f.mode === 'attack');
    }
  }
}
