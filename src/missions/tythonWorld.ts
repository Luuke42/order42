import * as THREE from 'three';
import type { Game } from '../game';
import { clamp, dampAngle, distPointSeg3, lerp, mulberry32, segSegDist, smoothstep } from '../core/math';
import { PAD } from '../core/input';
import type { MusicTrack } from '../core/audio';
import { loadSaberConfig, saveSaberConfig } from '../core/saberConfig';
import { buildFotgFighterMesh, cloneFotgModel, protectCustomShaderMaterial } from '../entities/fotgModels';
import { buildRogueLiteFighterMesh } from '../entities/shipMeshes';
import {
  CharPoseState,
  CloneP1AotcSkin,
  DarthJarJarSkin,
  DroidEnemySkin,
  InquisitorSkin,
  preloadAct3CharSources,
  preloadAct4CharSources,
  ScoutTrooperSkin,
  ThrawnSkin,
  TythonBirdFlock,
  TythonStagHerd,
} from '../entities/campaignChars';
import type { MaceWinduSkin } from '../entities/maceWindu';
import { loadSamuraiJediSource } from '../entities/maceWindu';
import type { EnemyAttackTelegraph, GroundEnemy } from '../ai/enemies';
import type { GuardDir } from '../combat/saber';
import type { Bolt } from '../fx/bolts';
import { GlowingBolt } from '../fx/lightning';
import { openDialogue, isDialogueOpen, type DialogueTree } from '../ui/dialogue';
import { Ship, type LockableTarget, type ShipVariant } from '../vehicles/ship';
import { Podracer } from '../vehicles/hover';
import type { ForceProp } from '../world/builders';
import type { OBB } from '../world/physics';
import {
  addTerrainValleyAO,
  buildTythonHeightField,
  buildTythonSeaStacks,
  buildTythonTrees,
  createTythonFoliage,
  createTythonSharedUniforms,
  createTythonSky,
  createTythonWaterMaterial,
  upgradeTythonTerrainMaterial,
  type TythonSharedUniforms,
  type TythonSkyHandle,
} from './tythonVisuals';

export const TYTHON_WATER_Y = 0;

// Key Tython open-world POI coordinates (2400m x 2400m continent surrounded by ocean)
export const TYTHON_BASE_POS = new THREE.Vector3(0, 26, 380);
export const TYTHON_HOME_POS = new THREE.Vector3(-34, 26, 392);
export const TYTHON_WORKBENCH_POS = new THREE.Vector3(-34, 26, 392);
export const TYTHON_FIRST_TEMPLE_POS = new THREE.Vector3(-340, 38, 160);
export const TYTHON_SITH_TEMPLE_POS = new THREE.Vector3(480, 32, -320);
export const TYTHON_WHILLS_TEMPLE_POS = new THREE.Vector3(-460, 58, -480);
export const TYTHON_MONOLITH_POS = new THREE.Vector3(0, 148, -820);
export const TYTHON_MONOLITH_APPROACH_POS = new THREE.Vector3(0, 148, -765);
export const TYTHON_ATAT_CLIFF_POS = new THREE.Vector3(-660, 22, 160);
export const TYTHON_PODRACE_START = new THREE.Vector3(120, 18, 330);

export const TYTHON_TOWN_SPECS: readonly {
  id: string;
  name: string;
  pos: THREE.Vector3;
  elev: number;
}[] = [
  { id: 'coastal_port', name: 'Coastal Port Village', pos: new THREE.Vector3(310, 14, 340), elev: 14 },
  { id: 'canyon_refinery', name: 'Canyon Refinery Town', pos: new THREE.Vector3(180, 26, -140), elev: 26 },
  { id: 'northern_mining', name: 'Northern Mining Settlement', pos: new THREE.Vector3(-160, 34, -240), elev: 34 },
];

// Rebel Base starfighter unlock order (canon progression across Clone Wars -> Rebel Alliance)
const REBEL_BASE_FLEET: readonly {
  tier: number;
  variant: ShipVariant;
  label: string;
  padOffset: [number, number];
  yaw: number;
}[] = [
  { tier: 0, variant: 'eta2_mace', label: "Mace Windu's Purple Eta-2", padOffset: [0, 0], yaw: Math.PI },
  { tier: 1, variant: 'arc170', label: 'Clone Wars ARC-170', padOffset: [22, -6], yaw: Math.PI * 0.92 },
  { tier: 2, variant: 'vwing', label: 'Republic V-Wing', padOffset: [-20, -18], yaw: Math.PI * 1.08 },
  { tier: 3, variant: 'laat', label: 'Republic LAAT/i Gunship', padOffset: [38, -24], yaw: Math.PI * 0.84 },
  { tier: 4, variant: 'delta7', label: 'Delta-7 Aethersprite', padOffset: [-36, -34], yaw: Math.PI * 1.15 },
  { tier: 5, variant: 'starfighter', label: 'Rebel T-65 X-Wing', padOffset: [16, -36], yaw: Math.PI },
  { tier: 6, variant: 'ywing', label: 'Rebel Y-Wing', padOffset: [-10, -44], yaw: Math.PI },
  { tier: 7, variant: 'awing', label: 'Rebel A-Wing', padOffset: [34, -46], yaw: Math.PI * 0.9 },
];

// Procedural 2.2 km Tython Podrace Circuit control points (closed loop across southern coast & eastern canyon)
const PODRACE_GATES: readonly [number, number][] = [
  [120, 330],
  [215, 375],
  [365, 420],
  [510, 365],
  [560, 220],
  [520, 60],
  [445, -75],
  [345, -180],
  [265, -240],
  [125, -210],
  [45, -90],
  [75, 45],
  [155, 130],
  [125, 225],
];

export interface TythonProgressState {
  firstTempleDone: boolean;
  sithTempleDone: boolean;
  whillsTempleDone: boolean;
  townsLiberated: [boolean, boolean, boolean];
  podraceDone: boolean;
  atatDefeated: boolean;
  droidArmEquipped: boolean;
  samuraiOutfitEquipped: boolean;
  act4Completed?: boolean;
  act4Ending?: 'light' | 'dark' | 'passive' | null;
}

export function defaultTythonProgress(): TythonProgressState {
  return {
    firstTempleDone: false,
    sithTempleDone: false,
    whillsTempleDone: false,
    townsLiberated: [false, false, false],
    podraceDone: false,
    atatDefeated: false,
    droidArmEquipped: false,
    samuraiOutfitEquipped: false,
    act4Completed: false,
    act4Ending: null,
  };
}

/** Deterministic procedural heightmap for the Whills Planet Tython (2400m x 2400m island continent). */
export function tythonHeight(x: number, z: number): number {
  // Continental island footprint with organic bays & peninsulas
  const ang = Math.atan2(z, x);
  const coastNoise =
    Math.sin(ang * 3 + 0.6) * 115 +
    Math.cos(ang * 5 - 0.8) * 65 +
    Math.sin(ang * 7 + 1.4) * 34;
  const dist = Math.hypot(x * 0.95, (z + 60) * 0.92);
  const continentR = 850 + coastNoise;
  const islandMask = 1 - smoothstep(continentR - 230, continentR + 90, dist);

  // Carve a scenic southern bay in front of Mace's Cliffside Sanctuary (z > 445, |x| < 240)
  const bayDist = Math.hypot(x * 0.72, (z - 590) * 0.95);
  const bayCut = (1 - smoothstep(110, 260, bayDist)) * 34;

  // Carve steep western ocean drop right past the AT-AT cliffside arena (x < -715)
  const westDrop = smoothstep(-705, -785, x) * 32;

  // Multi-octave Tython ridges, canyons & highlands
  const n1 = Math.sin(x * 0.0052 + 0.4) * Math.cos(z * 0.0048 - 0.3) * 28;
  const n2 = Math.sin(x * 0.0115 - z * 0.0092) * 12;
  const n3 = Math.cos(x * 0.024 + z * 0.021) * 4.2;
  const ridge = Math.abs(Math.sin(x * 0.0044 - z * 0.0038)) * 24;

  // Northern mountain massif rising dramatically toward the Ominous Mountain Monolith (0, -820)
  const monoDist = Math.hypot(x * 0.85, z + 820);
  const monolithPeak = (1 - smoothstep(55, 360, monoDist)) * 124;

  // Eastern canyon groove for the Podrace circuit
  const canyonX = Math.abs(x - 105 - Math.sin(z * 0.009) * 48);
  const inCanyonZ = z > -240 && z < 260 ? 1 : 0;
  const canyonCut = inCanyonZ * (1 - smoothstep(26, 95, canyonX)) * 12;

  let h = -18 + islandMask * (34 + n1 + n2 + n3 + ridge + monolithPeak) - bayCut - westDrop - canyonCut;

  // Smooth plateau blending for all POIs so buildings, landing pads, temples & AT-AT rest cleanly
  const blendPlateau = (px: number, pz: number, innerR: number, outerR: number, targetH: number) => {
    const d = Math.hypot(x - px, z - pz);
    if (d < outerR) {
      const w = 1 - smoothstep(innerR, outerR, d);
      h = lerp(h, targetH, w);
    }
  };

  blendPlateau(TYTHON_BASE_POS.x, TYTHON_BASE_POS.z, 54, 115, TYTHON_BASE_POS.y);
  blendPlateau(TYTHON_FIRST_TEMPLE_POS.x, TYTHON_FIRST_TEMPLE_POS.z, 38, 86, TYTHON_FIRST_TEMPLE_POS.y);
  blendPlateau(TYTHON_SITH_TEMPLE_POS.x, TYTHON_SITH_TEMPLE_POS.z, 42, 92, TYTHON_SITH_TEMPLE_POS.y);
  blendPlateau(TYTHON_WHILLS_TEMPLE_POS.x, TYTHON_WHILLS_TEMPLE_POS.z, 40, 92, TYTHON_WHILLS_TEMPLE_POS.y);
  blendPlateau(TYTHON_MONOLITH_POS.x, TYTHON_MONOLITH_POS.z, 36, 82, TYTHON_MONOLITH_POS.y);
  blendPlateau(TYTHON_MONOLITH_APPROACH_POS.x, TYTHON_MONOLITH_APPROACH_POS.z, 16, 46, TYTHON_MONOLITH_APPROACH_POS.y);
  blendPlateau(TYTHON_ATAT_CLIFF_POS.x, TYTHON_ATAT_CLIFF_POS.z, 54, 108, TYTHON_ATAT_CLIFF_POS.y);
  blendPlateau(TYTHON_PODRACE_START.x, TYTHON_PODRACE_START.z, 24, 54, TYTHON_PODRACE_START.y);

  for (const t of TYTHON_TOWN_SPECS) {
    blendPlateau(t.pos.x, t.pos.z, 44, 92, t.elev);
  }

  return h;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _m1 = new THREE.Matrix4();
const _q1 = new THREE.Quaternion();
const _skyZen = new THREE.Color();
const _skyHor = new THREE.Color();
const _skyWhite = new THREE.Color(0xeaf4ff);

type TythonUnitRole = 'eleventh_sister' | 'twelfth_brother' | 'scout' | 'b1' | 'b2';

interface TythonAgent extends GroundEnemy {
  enabled: boolean;
  readonly group: THREE.Group;
}

/**
 * GroundEnemy-compatible combatant for Tython (Chiss Inquisitors, Scout Troopers, B1 & B2 Battle Droids).
 * Integrates natively with Player's For-Honor Guard Widget, Lock-on, Parry/Deflect, Force Push, Force Grab, and Saber combos!
 */
class TythonGroundUnit implements TythonAgent {
  readonly kind: 'droid' | 'duelist';
  alive = true;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  radius = 0.55;
  yaw = 0;
  guardDir: GuardDir = 'top';
  attackTelegraph: EnemyAttackTelegraph | null = null;
  crouching = false;

  hp: number;
  maxHp: number;
  readonly group = new THREE.Group();
  readonly home = new THREE.Vector3();
  enabled = true;
  aggroRange = 46;
  private skin: InquisitorSkin | ThrawnSkin | ScoutTrooperSkin | DroidEnemySkin;
  private staggerT = 0;
  private hitFlashT = 0;
  private fireCD = 1.4;
  private attackState: 'idle' | 'windup' | 'strike' | 'recover' = 'idle';
  private attackT = 0;
  private attackDir: GuardDir = 'top';
  private strikeApplied = false;
  private grabbed = false;
  private hpBarSpr: THREE.Sprite;
  private hpBarCtx: CanvasRenderingContext2D;
  private hpBarTex: THREE.CanvasTexture;
  private lastHpPct = -1;
  onDefeated?: () => void;
  onPlayerParriedStrike?: (perfect: boolean) => void;
  tutorialHoldBack = false;

  constructor(
    private game: Game,
    public readonly role: TythonUnitRole,
    spawnPos: THREE.Vector3,
    public readonly tag: string,
    isMobile: boolean,
  ) {
    this.kind = role === 'eleventh_sister' || role === 'twelfth_brother' ? 'duelist' : 'droid';
    this.maxHp =
      role === 'eleventh_sister'
        ? 240
        : role === 'twelfth_brother'
          ? 210
          : role === 'b2'
            ? 85
            : role === 'scout'
              ? 60
              : 45;
    this.hp = this.maxHp;
    this.pos.copy(spawnPos);
    this.pos.y = tythonHeight(spawnPos.x, spawnPos.z);
    this.home.copy(this.pos);
    this.group.position.copy(this.pos);

    if (role === 'eleventh_sister') {
      this.skin = new InquisitorSkin(isMobile);
    } else if (role === 'twelfth_brother') {
      this.skin = new ThrawnSkin(false, isMobile);
    } else if (role === 'scout') {
      this.skin = new ScoutTrooperSkin(isMobile);
    } else {
      this.skin = new DroidEnemySkin(role, false, isMobile);
    }
    this.group.add(this.skin.group);

    // Compact overhead health bar
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 10;
    this.hpBarCtx = c.getContext('2d')!;
    this.hpBarTex = new THREE.CanvasTexture(c);
    this.hpBarSpr = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.hpBarTex, depthTest: true, transparent: true, opacity: 0.9 }),
    );
    this.hpBarSpr.scale.set(this.kind === 'duelist' ? 1.15 : 0.72, 0.12, 1);
    this.hpBarSpr.position.y = this.kind === 'duelist' ? 2.25 : 2.1;
    this.hpBarSpr.visible = false;
    this.group.add(this.hpBarSpr);
  }

  private updateHpBar(): void {
    const pct = Math.round(clamp(this.hp / this.maxHp, 0, 1) * 50);
    if (pct === this.lastHpPct) return;
    this.lastHpPct = pct;
    const ctx = this.hpBarCtx;
    ctx.clearRect(0, 0, 64, 10);
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.fillRect(0, 0, 64, 10);
    ctx.fillStyle = this.kind === 'duelist' ? '#ff3a54' : '#ff6848';
    ctx.fillRect(2, 2, Math.round(60 * (pct / 50)), 6);
    this.hpBarTex.needsUpdate = true;
  }

  reset(): void {
    this.alive = true;
    this.hp = this.maxHp;
    this.pos.copy(this.home);
    this.vel.set(0, 0, 0);
    this.staggerT = 0;
    this.hitFlashT = 0;
    this.attackState = 'idle';
    this.attackTelegraph = null;
    this.grabbed = false;
    this.group.visible = this.enabled;
    this.group.position.copy(this.pos);
    this.hpBarSpr.visible = false;
    this.lastHpPct = -1;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.group.visible = on;
    if (!on) this.attackTelegraph = null;
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3): void {
    a.copy(this.pos).y += 0.25;
    b.copy(this.pos).y += 1.75;
  }

  tryBlock(from: THREE.Vector3, blockBreak: number, attackDir?: GuardDir, unblockable?: boolean): boolean {
    if (!this.alive || this.kind !== 'duelist' || this.staggerT > 0 || this.grabbed || unblockable) return false;
    _v1.copy(from).sub(this.pos).setY(0).normalize();
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    if (_v1.x * fwdX + _v1.z * fwdZ < 0.1) return false;
    const matched = !attackDir || attackDir === this.guardDir;
    if (matched && Math.random() > blockBreak * 0.65) {
      this.game.audio.clash(this.pos);
      this.game.fx.burst(this.pos.clone().add(new THREE.Vector3(0, 1.3, 0)), 0xffa8b8, 16, 6, { life: 0.26 });
      return true;
    }
    return false;
  }

  guardShove(_from: THREE.Vector3): void {
    this.stagger(1.15);
  }

  stagger(dur = 0.85): void {
    this.staggerT = Math.max(this.staggerT, dur);
    this.attackState = 'idle';
    this.attackTelegraph = null;
  }

  knockback(v: THREE.Vector3): void {
    this.vel.addScaledVector(v, this.kind === 'duelist' ? 0.55 : 0.95);
  }

  beginForceGrab(): void {
    this.grabbed = true;
    this.staggerT = 1.2;
    this.attackTelegraph = null;
  }

  updateForceGrab(pos: THREE.Vector3, _vel: THREE.Vector3): void {
    this.pos.copy(pos);
    this.group.position.copy(this.pos);
  }

  releaseForceGrab(throwVel: THREE.Vector3, isThrow: boolean): void {
    this.grabbed = false;
    if (isThrow) {
      this.vel.copy(throwVel);
      this.damage(this.kind === 'duelist' ? 24 : 42, this.game.player.pos);
    }
  }

  damage(n: number, from?: THREE.Vector3): void {
    if (!this.alive || !this.enabled) return;
    // During First Temple parry tutorial, cap Inquisitor HP above 35% until player learns to block/parry!
    const effDmg = this.tutorialHoldBack ? Math.min(n, Math.max(0, this.hp - this.maxHp * 0.35)) : n;
    this.hp -= effDmg;
    this.hitFlashT = 0.26;
    this.hpBarSpr.visible = true;
    this.updateHpBar();
    if (from) {
      _v1.copy(this.pos).sub(from).setY(0);
      if (_v1.lengthSq() > 0.01) {
        _v1.normalize();
        this.vel.addScaledVector(_v1, this.kind === 'duelist' ? 2.4 : 4.2);
      }
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.attackTelegraph = null;
      this.hpBarSpr.visible = false;
      this.game.fx.burst(this.pos.clone().add(new THREE.Vector3(0, 1.1, 0)), this.kind === 'duelist' ? 0xff4862 : 0xffaa48, 28, 7.5, { life: 0.45 });
      this.onDefeated?.();
    }
  }

  isAttacking(): boolean {
    return this.attackState === 'windup' || this.attackState === 'strike';
  }

  update(dt: number): void {
    if (!this.enabled) return;
    const t = this.game.time;

    if (!this.alive) {
      this.skin.syncPose(t, 'dead', dt);
      return;
    }

    if (this.grabbed) {
      this.skin.syncPose(t, 'hit', dt);
      return;
    }

    // Physics integration & ground clamp
    this.vel.y -= 22 * dt;
    this.pos.addScaledVector(this.vel, dt);
    const groundY = tythonHeight(this.pos.x, this.pos.z);
    if (this.pos.y <= groundY) {
      this.pos.y = groundY;
      this.vel.y = 0;
      const damp = Math.exp(-8 * dt);
      this.vel.x *= damp;
      this.vel.z *= damp;
    }
    this.group.position.copy(this.pos);

    if (this.staggerT > 0) this.staggerT = Math.max(0, this.staggerT - dt);
    if (this.hitFlashT > 0) this.hitFlashT = Math.max(0, this.hitFlashT - dt);

    const p = this.game.player;
    const toPlayer = _v1.copy(p.pos).sub(this.pos);
    const flatDist = Math.hypot(toPlayer.x, toPlayer.z);
    const playerTargetable = !p.dead && (p.mode === 'foot' || p.mode === 'hover');

    let pose: CharPoseState = 'idle';

    if (this.hitFlashT > 0) {
      pose = 'hit';
    } else if (this.staggerT > 0) {
      pose = 'hit';
    } else if (playerTargetable && flatDist < this.aggroRange) {
      const targetYaw = Math.atan2(toPlayer.x, toPlayer.z);
      this.yaw = dampAngle(this.yaw, targetYaw, 8, dt);
      this.hpBarSpr.visible = flatDist < 36;
      this.updateHpBar();

      if (this.kind === 'duelist') {
        // For-Honor 3-direction saber duelist AI
        if (this.attackState === 'idle') {
          if (flatDist > 3.0) {
            const spd = this.role === 'eleventh_sister' ? 5.6 : 4.8;
            this.pos.x += (toPlayer.x / flatDist) * spd * dt;
            this.pos.z += (toPlayer.z / flatDist) * spd * dt;
            this.pos.y = tythonHeight(this.pos.x, this.pos.z);
            pose = 'walk';
          } else {
            this.fireCD -= dt;
            if (this.fireCD <= 0) {
              const dirs: GuardDir[] = ['top', 'left', 'right'];
              this.attackDir = dirs[Math.floor(Math.random() * 3)];
              this.guardDir = this.attackDir;
              this.attackState = 'windup';
              this.attackT = 0;
              this.strikeApplied = false;
            }
          }
        } else if (this.attackState === 'windup') {
          const windDur = this.tutorialHoldBack ? 0.78 : 0.56;
          this.attackT += dt;
          const prog = clamp(this.attackT / windDur, 0, 1);
          this.attackTelegraph = {
            dir: this.attackDir,
            progress: prog,
            parryWindow: prog > 0.52,
            unblockable: false,
          };
          pose = this.attackDir === 'top' ? 'attack_top' : this.attackDir === 'left' ? 'attack_left' : 'attack_right';
          if (this.attackT >= windDur) {
            this.attackState = 'strike';
            this.attackT = 0;
          }
        } else if (this.attackState === 'strike') {
          this.attackT += dt;
          pose = this.attackDir === 'top' ? 'attack_top' : this.attackDir === 'left' ? 'attack_left' : 'attack_right';
          if (!this.strikeApplied && this.attackT >= 0.06) {
            this.strikeApplied = true;
            this.attackTelegraph = null;
            if (flatDist < 3.6 && p.mode === 'foot') {
              const dmg = this.tutorialHoldBack ? 8 : 16;
              const res = p.resolveIncomingStrike(this.pos, dmg, this.attackDir, false);
              if (res === 'parry') {
                this.stagger(1.35);
                this.game.audio.clash(this.pos);
                this.onPlayerParriedStrike?.(true);
              } else if (res === 'block') {
                this.game.audio.clash(this.pos);
                this.onPlayerParriedStrike?.(false);
              }
            }
          }
          if (this.attackT >= 0.34) {
            this.attackState = 'recover';
            this.attackT = 0;
          }
        } else {
          this.attackT += dt;
          pose = 'parry';
          if (this.attackT >= 0.45) {
            this.attackState = 'idle';
            this.fireCD = this.tutorialHoldBack ? 1.35 : 0.95;
          }
        }
      } else {
        // Ranged Scout Trooper / B1 / B2 Battle Droid AI
        if (flatDist > 22) {
          const spd = this.role === 'scout' ? 4.4 : 3.2;
          this.pos.x += (toPlayer.x / flatDist) * spd * dt;
          this.pos.z += (toPlayer.z / flatDist) * spd * dt;
          this.pos.y = tythonHeight(this.pos.x, this.pos.z);
          pose = 'walk';
        }
        this.fireCD -= dt;
        if (this.fireCD <= 0 && flatDist < 42) {
          this.fireCD = this.role === 'b2' ? 1.55 : 2.1 + Math.random() * 0.7;
          pose = 'shoot';
          const muzzle =
            this.skin instanceof ScoutTrooperSkin || this.skin instanceof DroidEnemySkin
              ? this.skin.getMuzzleWorldPos(_v2)
              : _v2.copy(this.pos).add(new THREE.Vector3(0, 1.35, 0));
          const aim = _v3.copy(p.pos).add(new THREE.Vector3(0, 1.15, 0)).sub(muzzle).normalize();
          aim.x += (Math.random() - 0.5) * 0.05;
          aim.y += (Math.random() - 0.5) * 0.04;
          aim.z += (Math.random() - 0.5) * 0.05;
          aim.normalize().multiplyScalar(this.tutorialHoldBack ? 34 : 46);
          this.game.bolts.fire(muzzle, aim, 'enemy', {
            color: 0xff3238,
            damage: this.tutorialHoldBack ? 6 : this.role === 'b2' ? 11 : 8,
            length: 2.2,
            width: 0.22,
            life: 2.4,
          });
          this.game.audio.blaster(muzzle);
        }
      }
    } else {
      this.attackTelegraph = null;
      this.hpBarSpr.visible = false;
    }

    this.group.rotation.y = this.yaw;
    this.group.position.copy(this.pos);
    this.skin.syncPose(t, pose, dt);
  }
}

/**
 * Darth Jar Jar - Shadow Master Final Boss (Act IV Monolith Duel).
 * Implements `TythonAgent` / `GroundEnemy` natively for For-Honor 3-direction combat,
 * timed Parry, Guard Break, Vaapad Form VII, Force Powers, and 3 distinct boss phases:
 * - Phase 1 (100% -> 65% HP): Drunken-Master Sith Acrobatic Duel (feint switches + Force Leap slams)
 * - Phase 2 (65% -> 30% HP): Crimson Force Barrier + sweeping Sith Force Lightning + Obsidian Shard shatter mechanic
 * - Phase 3 (30% -> 0% HP): Shatterpoint Climax (unblockable heavy strikes + rapid triple combos)
 */
class DarthJarJarBossUnit implements TythonAgent {
  readonly kind = 'duelist' as const;
  alive = false;
  enabled = false;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  radius = 0.68;
  yaw = 0;
  guardDir: GuardDir = 'top';
  attackTelegraph: EnemyAttackTelegraph | null = null;
  crouching = false;

  hp = 520;
  readonly maxHp = 520;
  bossPhase: 1 | 2 | 3 = 1;
  barrierActive = false;
  barrierHp = 100;
  readonly group = new THREE.Group();
  readonly home = new THREE.Vector3();
  readonly skin: DarthJarJarSkin;

  private barrierMesh: THREE.Mesh;
  private barrierRing: THREE.Mesh;
  private leapShockRing: THREE.Mesh;
  private leapShockT = 0;

  private staggerT = 0;
  private hitFlashT = 0;
  private actionCD = 1.1;
  private strafeDir = 1;
  private strafeTimer = 1.6;
  private attackState: 'idle' | 'windup' | 'strike' | 'recover' | 'leap_up' | 'leap_slam' = 'idle';
  private attackT = 0;
  private attackDir: GuardDir = 'top';
  private attackUnblockable = false;
  private feintSwitched = false;
  private comboRemaining = 0;
  private strikeApplied = false;
  private leapCD = 6.2;
  private leapTarget = new THREE.Vector3();
  private leapStart = new THREE.Vector3();
  private lightningCD = 1.8;
  private lightningSweepT = 0;
  private phase2Triggered = false;
  private phase3Triggered = false;
  private barrierToastCD = 0;
  private hpBarSpr: THREE.Sprite;
  private hpBarCtx: CanvasRenderingContext2D;
  private hpBarTex: THREE.CanvasTexture;
  private lastHpKey = '';

  onPhaseChanged?: (phase: 1 | 2 | 3, barrierOn: boolean) => void;
  onBarrierShattered?: () => void;
  onDefeated?: () => void;

  constructor(private game: Game, homePos: THREE.Vector3, isMobile: boolean) {
    this.home.copy(homePos);
    this.pos.copy(homePos);
    this.group.position.copy(this.pos);
    this.group.visible = false;

    this.skin = new DarthJarJarSkin(isMobile);
    this.group.add(this.skin.group);

    // Pulsing Crimson Sith Force Barrier dome (Phase 2) - ZERO dynamic lights!
    this.barrierMesh = new THREE.Mesh(
      new THREE.SphereGeometry(2.35, 22, 16),
      new THREE.MeshBasicMaterial({
        color: 0xff1c34,
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.barrierMesh.position.y = 1.35;
    this.barrierMesh.visible = false;
    this.barrierRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.45, 0.08, 8, 32).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color: 0xff647a,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.barrierRing.position.y = 1.15;
    this.barrierRing.visible = false;
    this.group.add(this.barrierMesh, this.barrierRing);

    // Crimson Force Leap impact shockwave ring
    this.leapShockRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.0, 0.14, 8, 28).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color: 0xff2842,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.leapShockRing.position.y = 0.25;
    this.leapShockRing.visible = false;
    this.group.add(this.leapShockRing);

    // Overhead Boss Health + Barrier Bar
    const c = document.createElement('canvas');
    c.width = 96;
    c.height = 14;
    this.hpBarCtx = c.getContext('2d')!;
    this.hpBarTex = new THREE.CanvasTexture(c);
    this.hpBarSpr = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.hpBarTex, depthTest: true, transparent: true, opacity: 0.94 }),
    );
    this.hpBarSpr.scale.set(1.65, 0.22, 1);
    this.hpBarSpr.position.y = 2.65;
    this.hpBarSpr.visible = false;
    this.group.add(this.hpBarSpr);
  }

  private updateHpBar(): void {
    const pct = Math.round(clamp(this.hp / this.maxHp, 0, 1) * 80);
    const bp = this.barrierActive ? Math.round(clamp(this.barrierHp / 100, 0, 1) * 80) : 0;
    const key = `${pct}:${bp}`;
    if (key === this.lastHpKey) return;
    this.lastHpKey = key;
    const ctx = this.hpBarCtx;
    ctx.clearRect(0, 0, 96, 14);
    ctx.fillStyle = 'rgba(0,0,0,0.78)';
    ctx.fillRect(0, 0, 96, 14);
    ctx.fillStyle = '#e62238';
    ctx.fillRect(2, 2, Math.round(92 * (pct / 80)), 7);
    if (this.barrierActive) {
      ctx.fillStyle = '#ff88a2';
      ctx.fillRect(2, 10, Math.round(92 * (bp / 80)), 3);
    }
    this.hpBarTex.needsUpdate = true;
  }

  resetForCutscene(pos: THREE.Vector3, yaw: number): void {
    this.alive = false;
    this.enabled = false;
    this.hp = this.maxHp;
    this.bossPhase = 1;
    this.barrierActive = false;
    this.barrierHp = 100;
    this.phase2Triggered = false;
    this.phase3Triggered = false;
    this.staggerT = 0;
    this.hitFlashT = 0;
    this.attackState = 'idle';
    this.attackTelegraph = null;
    this.barrierMesh.visible = false;
    this.barrierRing.visible = false;
    this.leapShockRing.visible = false;
    this.hpBarSpr.visible = false;
    this.pos.copy(pos);
    this.yaw = yaw;
    this.vel.set(0, 0, 0);
    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
    this.group.visible = true;
    this.skin.setKneeling(false);
    this.skin.revealHood(false);
    this.skin.setSaberIgnited(false);
    this.lastHpKey = '';
  }

  beginDuel(): void {
    this.alive = true;
    this.enabled = true;
    this.hp = this.maxHp;
    this.bossPhase = 1;
    this.barrierActive = false;
    this.barrierHp = 100;
    this.phase2Triggered = false;
    this.phase3Triggered = false;
    this.staggerT = 0;
    this.actionCD = 0.85;
    this.leapCD = 5.5;
    this.attackState = 'idle';
    this.attackTelegraph = null;
    this.skin.setKneeling(false);
    this.skin.revealHood(true);
    this.skin.setSaberIgnited(true);
    this.group.visible = true;
    this.hpBarSpr.visible = true;
    this.updateHpBar();
  }

  hide(): void {
    this.alive = false;
    this.enabled = false;
    this.attackTelegraph = null;
    this.barrierActive = false;
    this.barrierMesh.visible = false;
    this.barrierRing.visible = false;
    this.hpBarSpr.visible = false;
    this.group.visible = false;
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3): void {
    a.copy(this.pos).y += 0.25;
    b.copy(this.pos).y += 2.0;
  }

  tryBlock(from: THREE.Vector3, blockBreak: number, attackDir?: GuardDir, unblockable?: boolean): boolean {
    if (!this.alive || !this.enabled) return false;
    if (this.barrierActive) {
      this.game.audio.clash(this.pos);
      this.game.fx.burst(this.pos.clone().add(new THREE.Vector3(0, 1.35, 0)), 0xff2842, 22, 9, { life: 0.34 });
      if (this.barrierToastCD <= 0) {
        this.barrierToastCD = 2.6;
        this.game.hud.toast('CRIMSON BARRIER! Force PUSH / GRAB the Obsidian Shards or deflect Sith Bolts!', '#ff7a8a');
      }
      return true;
    }
    if (this.staggerT > 0 || unblockable) return false;
    _v1.copy(from).sub(this.pos).setY(0).normalize();
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    if (_v1.x * fwdX + _v1.z * fwdZ < 0.05) return false;
    const matched = !attackDir || attackDir === this.guardDir;
    const blockChance = this.bossPhase === 3 ? 0.55 : 0.65;
    if (matched && Math.random() < blockChance - blockBreak * 0.4) {
      this.game.audio.clash(this.pos);
      this.game.fx.burst(this.pos.clone().add(new THREE.Vector3(0, 1.4, 0)), 0xff6278, 18, 7, { life: 0.28 });
      return true;
    }
    return false;
  }

  guardShove(_from: THREE.Vector3): void {
    if (this.barrierActive) return;
    this.stagger(1.05);
  }

  stagger(dur = 0.95): void {
    this.staggerT = Math.max(this.staggerT, dur);
    this.attackState = 'idle';
    this.attackTelegraph = null;
    this.comboRemaining = 0;
  }

  knockback(v: THREE.Vector3): void {
    if (this.barrierActive) return;
    this.vel.addScaledVector(v, 0.35);
  }

  /** Called when a Force-hurled Obsidian Shard or deflected Sith bolt strikes Darth Jar Jar's Phase 2 Barrier! */
  hitBarrier(dmgPct: number, impactPos: THREE.Vector3): void {
    if (!this.alive || !this.barrierActive) return;
    this.barrierHp = Math.max(0, this.barrierHp - dmgPct);
    this.game.fx.burst(impactPos, 0xff546a, 42, 13, { life: 0.52 });
    this.game.fx.burst(impactPos, 0x90f0ff, 24, 10, { life: 0.42 });
    this.game.audio.spaceExplosion(0.75, impactPos);
    this.game.cam.shake(0.42);
    this.updateHpBar();

    if (this.barrierHp <= 0) {
      this.barrierActive = false;
      this.barrierMesh.visible = false;
      this.barrierRing.visible = false;
      this.stagger(3.4);
      this.hp = Math.max(this.maxHp * 0.26, this.hp - 72);
      this.updateHpBar();
      this.game.fx.burst(this.pos.clone().add(new THREE.Vector3(0, 1.4, 0)), 0xff2842, 75, 16, { life: 0.8 });
      this.game.hud.flare('#ff687c', 0.85, 0.5, 0.5, 0.42);
      this.game.cam.shake(0.68);
      this.game.audio.spaceExplosion(1.25, this.pos);
      this.game.hud.toast('SITH BARRIER SHATTERED! DARTH JAR JAR IS STAGGERED - STRIKE NOW!', '#ffe078');
      this.onBarrierShattered?.();
      this.checkPhaseTransitions();
    } else {
      this.game.hud.toast(`Sith Barrier Integrity: ${Math.round(this.barrierHp)}%`, '#ff8090');
    }
  }

  damage(n: number, from?: THREE.Vector3): void {
    if (!this.alive || !this.enabled) return;
    if (this.barrierActive) {
      if (this.barrierToastCD <= 0) {
        this.barrierToastCD = 2.6;
        this.game.hud.toast('Barrier repels strikes! Hurl the 3 Obsidian Shards with Force PUSH / GRAB!', '#ff7a8a');
      }
      return;
    }
    const mult = this.staggerT > 0.2 ? 1.35 : 1.0;
    this.hp = Math.max(0, this.hp - n * mult);
    this.hitFlashT = 0.22;
    this.hpBarSpr.visible = true;
    this.updateHpBar();
    if (from) {
      _v1.copy(this.pos).sub(from).setY(0);
      if (_v1.lengthSq() > 0.01) {
        _v1.normalize();
        this.vel.addScaledVector(_v1, 1.8);
      }
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.enabled = false;
      this.barrierActive = false;
      this.barrierMesh.visible = false;
      this.barrierRing.visible = false;
      this.attackTelegraph = null;
      this.hpBarSpr.visible = false;
      this.skin.setSaberIgnited(false);
      this.skin.setKneeling(true);
      this.game.fx.burst(this.pos.clone().add(new THREE.Vector3(0, 1.3, 0)), 0xff4058, 55, 12, { life: 0.72 });
      this.game.audio.saberOff(this.pos);
      this.onDefeated?.();
      return;
    }
    this.checkPhaseTransitions();
  }

  private checkPhaseTransitions(): void {
    const pct = this.hp / this.maxHp;
    if (!this.phase2Triggered && pct <= 0.65) {
      this.phase2Triggered = true;
      this.bossPhase = 2;
      this.barrierActive = true;
      this.barrierHp = 100;
      this.barrierMesh.visible = true;
      this.barrierRing.visible = true;
      this.attackState = 'idle';
      this.attackTelegraph = null;
      this.staggerT = 0;
      this.lightningCD = 1.4;
      this.lightningSweepT = 0;
      this.game.fx.burst(this.pos.clone().add(new THREE.Vector3(0, 1.4, 0)), 0xff1e34, 65, 15, { life: 0.75 });
      this.game.audio.forceLightningArc();
      this.game.cam.shake(0.5);
      this.game.hud.toast('PHASE 2: OBSIDIAN BARRIER! Force PUSH / GRAB the 3 Shards or slash Sith Bolts!', '#ff687c');
      this.onPhaseChanged?.(2, true);
    } else if (!this.phase3Triggered && pct <= 0.30) {
      this.phase3Triggered = true;
      this.bossPhase = 3;
      this.barrierActive = false;
      this.barrierMesh.visible = false;
      this.barrierRing.visible = false;
      this.attackState = 'idle';
      this.attackTelegraph = null;
      this.staggerT = 0;
      this.actionCD = 0.6;
      this.game.fx.burst(this.pos.clone().add(new THREE.Vector3(0, 1.4, 0)), 0xff3818, 70, 16, { life: 0.75 });
      this.game.hud.flare('#ff5428', 0.75, 0.5, 0.5, 0.42);
      this.game.cam.shake(0.58);
      this.game.hud.toast('PHASE 3: SHATTERPOINT CLIMAX! Dodge or Timed-Parry Unblockable Strikes!', '#ff9a42');
      this.onPhaseChanged?.(3, false);
    }
  }

  isAttacking(): boolean {
    return this.attackState === 'windup' || this.attackState === 'strike' || this.attackState === 'leap_slam';
  }

  update(dt: number): void {
    const t = this.game.time;
    if (this.barrierToastCD > 0) this.barrierToastCD = Math.max(0, this.barrierToastCD - dt);

    // Leap shockwave fade
    if (this.leapShockT > 0) {
      this.leapShockT = Math.max(0, this.leapShockT - dt * 2.1);
      this.leapShockRing.visible = this.leapShockT > 0.01;
      const u = 1 - this.leapShockT;
      this.leapShockRing.scale.setScalar(1 + u * 3.6);
      (this.leapShockRing.material as THREE.MeshBasicMaterial).opacity = this.leapShockT * 0.85;
    }

    if (!this.enabled || !this.alive) {
      if (this.group.visible) {
        this.skin.syncPose(t, 'idle', dt);
      }
      return;
    }

    // Clamp inside r=30m Monolith arena ring
    const floorY = TYTHON_MONOLITH_POS.y + 0.7;
    if (this.attackState !== 'leap_up') {
      this.vel.y -= 24 * dt;
      this.pos.addScaledVector(this.vel, dt);
      if (this.pos.y <= floorY) {
        this.pos.y = floorY;
        this.vel.y = 0;
        const damp = Math.exp(-8 * dt);
        this.vel.x *= damp;
        this.vel.z *= damp;
      }
      const adx = this.pos.x - TYTHON_MONOLITH_POS.x;
      const adz = this.pos.z - TYTHON_MONOLITH_POS.z;
      const aDist = Math.hypot(adx, adz);
      if (aDist > 29) {
        this.pos.x = TYTHON_MONOLITH_POS.x + (adx / aDist) * 29;
        this.pos.z = TYTHON_MONOLITH_POS.z + (adz / aDist) * 29;
      }
    }

    if (this.staggerT > 0) this.staggerT = Math.max(0, this.staggerT - dt);
    if (this.hitFlashT > 0) this.hitFlashT = Math.max(0, this.hitFlashT - dt);

    const p = this.game.player;
    const toPlayer = _v1.copy(p.pos).sub(this.pos);
    const flatDist = Math.hypot(toPlayer.x, toPlayer.z);
    const targetYaw = Math.atan2(toPlayer.x, toPlayer.z);
    this.yaw = dampAngle(this.yaw, targetYaw, 9.5, dt);

    let pose: CharPoseState = 'idle';

    // Phase 2: Retreat to Monolith Altar inside pulsing Crimson Force Barrier & cast Sith Force Lightning!
    if (this.barrierActive) {
      const altarPos = _v2.set(TYTHON_MONOLITH_POS.x, floorY, TYTHON_MONOLITH_POS.z - 10);
      this.pos.lerp(altarPos, clamp(dt * 3.5, 0, 1));
      this.barrierMesh.visible = true;
      this.barrierRing.visible = true;
      this.barrierMesh.rotation.y += dt * 1.4;
      this.barrierRing.rotation.z -= dt * 2.2;
      const pulse = 0.96 + Math.sin(t * 7.5) * 0.04;
      this.barrierMesh.scale.setScalar(pulse);
      (this.barrierMesh.material as THREE.MeshBasicMaterial).opacity = 0.22 + Math.sin(t * 6) * 0.07;

      pose = 'lightning';
      this.lightningSweepT += dt;
      this.lightningCD -= dt;
      if (this.lightningCD <= 0 && !p.dead && p.mode === 'foot') {
        this.lightningCD = 1.65;
        const handPos = this.skin.getHandWorldPos(_v2);
        const aim = _v3.copy(p.pos).add(new THREE.Vector3(0, 1.15, 0)).sub(handPos).normalize();
        // Fire deflectable crimson Sith lightning bolts so Mace can slash/deflect them back into the barrier!
        this.game.bolts.fire(handPos, aim.multiplyScalar(32), 'enemy', {
          color: 0xff2244,
          damage: 11,
          length: 3.1,
          width: 0.34,
          life: 2.8,
        });
        this.game.audio.forceLightningArc();
      }
    } else if (this.hitFlashT > 0 || this.staggerT > 0) {
      pose = 'hit';
    } else if (!p.dead && p.mode === 'foot') {
      if (this.attackState === 'leap_up') {
        const leapDur = 0.78;
        this.attackT += dt;
        const u = clamp(this.attackT / leapDur, 0, 1);
        this.pos.x = lerp(this.leapStart.x, this.leapTarget.x, u);
        this.pos.z = lerp(this.leapStart.z, this.leapTarget.z, u);
        this.pos.y = floorY + Math.sin(u * Math.PI) * 6.8;
        pose = 'leap';
        if (u >= 1) {
          this.attackState = 'leap_slam';
          this.attackT = 0;
          this.pos.y = floorY;
          this.leapShockT = 1.0;
          this.leapShockRing.visible = true;
          this.game.fx.burst(this.pos.clone().add(new THREE.Vector3(0, 0.5, 0)), 0xff2440, 48, 12, { life: 0.5 });
          this.game.audio.spaceExplosion(0.65, this.pos);
          this.game.cam.shake(0.45);
          if (flatDist < 4.8 && !p.isRolling) {
            p.resolveIncomingStrike(this.pos, 18, 'top', false);
          }
        }
      } else if (this.attackState === 'leap_slam') {
        this.attackT += dt;
        pose = 'attack_top';
        if (this.attackT >= 0.42) {
          this.attackState = 'idle';
          this.actionCD = 0.75;
        }
      } else if (this.attackState === 'idle') {
        this.leapCD -= dt;
        this.strafeTimer -= dt;
        if (this.strafeTimer <= 0) {
          this.strafeTimer = 1.2 + Math.random() * 1.1;
          this.strafeDir = -this.strafeDir;
        }

        // Agile Force Leap slam when mid-range in Phase 1 or Phase 3
        if (this.leapCD <= 0 && flatDist > 7.5 && flatDist < 22) {
          this.leapCD = this.bossPhase === 3 ? 6.2 : 8.0;
          this.attackState = 'leap_up';
          this.attackT = 0;
          this.leapStart.copy(this.pos);
          // Land 2.4m in front of Mace
          const nx = toPlayer.x / Math.max(0.1, flatDist);
          const nz = toPlayer.z / Math.max(0.1, flatDist);
          this.leapTarget.set(p.pos.x - nx * 2.2, floorY, p.pos.z - nz * 2.2);
          this.game.audio.swing(0.75);
          pose = 'leap';
        } else if (flatDist > 3.2) {
          const spd = this.bossPhase === 3 ? 7.2 : 6.2;
          const nx = toPlayer.x / flatDist;
          const nz = toPlayer.z / flatDist;
          // Drunken-master weaving approach
          const sx = -nz * this.strafeDir * 0.42;
          const sz = nx * this.strafeDir * 0.42;
          this.pos.x += (nx + sx) * spd * dt;
          this.pos.z += (nz + sz) * spd * dt;
          pose = 'walk';
        } else {
          // Close drunken-master strafe while waiting for next combo window
          const nx = toPlayer.x / Math.max(0.1, flatDist);
          const nz = toPlayer.z / Math.max(0.1, flatDist);
          this.pos.x += -nz * this.strafeDir * 2.4 * dt;
          this.pos.z += nx * this.strafeDir * 2.4 * dt;
          pose = 'walk';
          this.actionCD -= dt;
          if (this.actionCD <= 0) {
            const dirs: GuardDir[] = ['top', 'left', 'right'];
            this.attackDir = dirs[Math.floor(Math.random() * 3)];
            this.guardDir = this.attackDir;
            this.comboRemaining = this.bossPhase === 3 ? 2 : 1;
            this.attackUnblockable = this.bossPhase === 3 && Math.random() < 0.48;
            this.feintSwitched = false;
            this.attackState = 'windup';
            this.attackT = 0;
            this.strikeApplied = false;
          }
        }
      } else if (this.attackState === 'windup') {
        const windDur = this.attackUnblockable ? 0.72 : this.bossPhase === 3 ? 0.48 : 0.54;
        this.attackT += dt;
        const prog = clamp(this.attackT / windDur, 0, 1);

        // Drunken-master deceptive guard switch mid-windup (only on non-unblockable strikes, 30% chance)
        if (!this.feintSwitched && !this.attackUnblockable && prog > 0.28 && prog < 0.42) {
          this.feintSwitched = true;
          if (Math.random() < 0.34) {
            const alt: GuardDir[] = (['top', 'left', 'right'] as GuardDir[]).filter((d) => d !== this.attackDir);
            this.attackDir = alt[Math.floor(Math.random() * alt.length)];
            this.guardDir = this.attackDir;
          }
        }

        this.attackTelegraph = {
          dir: this.attackDir,
          progress: prog,
          parryWindow: prog > 0.52,
          unblockable: this.attackUnblockable,
        };
        pose = this.attackDir === 'top' ? 'attack_top' : this.attackDir === 'left' ? 'attack_left' : 'attack_right';
        if (this.attackT >= windDur) {
          this.attackState = 'strike';
          this.attackT = 0;
        }
      } else if (this.attackState === 'strike') {
        this.attackT += dt;
        pose = this.attackDir === 'top' ? 'attack_top' : this.attackDir === 'left' ? 'attack_left' : 'attack_right';
        if (!this.strikeApplied && this.attackT >= 0.05) {
          this.strikeApplied = true;
          this.attackTelegraph = null;
          this.game.audio.swing(this.attackUnblockable ? 0.72 : 1.05);
          if (flatDist < 4.0) {
            const dmg = this.attackUnblockable ? 24 : this.bossPhase === 3 ? 17 : 14;
            const res = p.resolveIncomingStrike(this.pos, dmg, this.attackDir, this.attackUnblockable);
            if (res === 'parry') {
              this.stagger(1.55);
              this.game.audio.clash(this.pos);
              this.comboRemaining = 0;
            } else if (res === 'block') {
              this.game.audio.clash(this.pos);
            }
          }
        }
        if (this.attackT >= 0.28) {
          if (this.comboRemaining > 0 && flatDist < 4.6) {
            this.comboRemaining--;
            const dirs: GuardDir[] = ['top', 'left', 'right'];
            this.attackDir = dirs[Math.floor(Math.random() * 3)];
            this.guardDir = this.attackDir;
            this.attackUnblockable = this.bossPhase === 3 && this.comboRemaining === 0 && Math.random() < 0.6;
            this.feintSwitched = true;
            this.attackState = 'windup';
            this.attackT = 0;
            this.strikeApplied = false;
          } else {
            this.attackState = 'recover';
            this.attackT = 0;
          }
        }
      } else {
        this.attackT += dt;
        pose = 'parry';
        if (this.attackT >= 0.42) {
          this.attackState = 'idle';
          this.actionCD = this.bossPhase === 3 ? 0.55 : 0.85;
        }
      }
    }

    this.group.rotation.y = this.yaw;
    this.group.position.copy(this.pos);
    this.skin.syncPose(t, pose, dt);
  }
}

interface TythonTown {
  id: string;
  name: string;
  pos: THREE.Vector3;
  liberated: boolean;
  units: TythonGroundUnit[];
  impBanner: THREE.Mesh;
  rebBanner: THREE.Mesh;
  beaconBeam: THREE.Mesh;
}

interface TythonTiePatrolUnit {
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  fwd: THREE.Vector3;
  squad: number;
  slot: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnT: number;
  fireCD: number;
  flybyCD: number;
  sprayAcc: number;
}

interface WhillsPillar {
  group: THREE.Group;
  crystal: THREE.Mesh;
  crystalMat: THREE.MeshStandardMaterial;
  pos: THREE.Vector3;
  aligned: boolean;
}

/**
 * Explorable Whills Planet "Tython" (Act III of Escape the Order):
 * - 2400m x 2400m continent with forests, canyons, mountains, coastal cliffs, and realistic animated wind-wake water
 * - Mace's Cliffside Home + Fallen-Order Saber Workbench + 8-tier Growing Rebel Base with timeline starfighter unlocks
 * - 3 Sacred Temples (First Temple B1 Arm + Samurai-Jedi + Chiss Inquisitor Parry Tutorial, Sith Temple Thrawn Hologram, Whills Sanctuary Pillar Puzzle)
 * - 3 Liberatable Imperial-Occupied Towns, 2.2 km Podrace Circuit, Wildlife (birds & stags), Ground-Safe 4-Ship TIE Patrols
 * - Stormy Western Cliffs AT-AT Boss (Phase 1 Knee Actuator Counter-Strike -> Phase 2 Force-Unleashed Force Grab Sideways Topple)
 */
export class TythonWorld {
  readonly group = new THREE.Group();
  readonly obbs: OBB[] = [];

  active = false;
  freeRoamMode = false;
  private built = false;
  private elapsed = 0;

  progress: TythonProgressState = defaultTythonProgress();

  // Animated wind-wake ocean shader uniforms (6 active ship wake slots)
  private visShared: TythonSharedUniforms | null = null;
  private sky: TythonSkyHandle | null = null;
  private waterUniforms = {
    uTime: { value: 0 },
    uWindWake: {
      value: [
        new THREE.Vector4(0, 0, 0, 0),
        new THREE.Vector4(0, 0, 0, 0),
        new THREE.Vector4(0, 0, 0, 0),
        new THREE.Vector4(0, 0, 0, 0),
        new THREE.Vector4(0, 0, 0, 0),
        new THREE.Vector4(0, 0, 0, 0),
      ],
    },
  };

  // Wildlife
  private birds: TythonBirdFlock | null = null;
  private stags: TythonStagHerd | null = null;

  // Rebel Base growing tiers & unlocked playable starfighters
  private baseTierGroups: THREE.Group[] = [];
  private baseShips: { tier: number; variant: ShipVariant; ship: Ship; padPos: THREE.Vector3; yaw: number }[] = [];
  private workbenchHolocrystal!: THREE.Mesh;

  // First Temple: Slumped B1 Droid + Chiss Inquisitors Ambush + For-Honor Parry/Deflect Tutorial
  private b1SalvageProp: DroidEnemySkin | null = null;
  private b1SalvageBeacon!: THREE.Mesh;
  private firstTempleStage: 'salvage' | 'tutorial' | 'duel' | 'done' = 'salvage';
  private tutorialDeflects = 0;
  private tutorialParries = 0;
  private eleventhSister: TythonGroundUnit | null = null;
  private twelfthBrother: TythonGroundUnit | null = null;
  private firstTempleScouts: TythonGroundUnit[] = [];

  // Ancient Sith Temple: Thrawn Hologram Fakeout
  private thrawnHolo: ThrawnSkin | null = null;
  private sithConduits: { bolt: GlowingBolt; pts: Float32Array; a: THREE.Vector3; b: THREE.Vector3 }[] = [];
  private sithGuards: TythonGroundUnit[] = [];
  private sithHoloTriggered = false;

  // Whills Sanctuary Temple: Force Push 3 Resonance Pillars
  private whillsPillars: WhillsPillar[] = [];
  private whillsOrbs: { mesh: THREE.Mesh; angle: number; rad: number; height: number }[] = [];
  private whillsBeams: { bolt: GlowingBolt; pts: Float32Array }[] = [];
  private whillsDialogueOpened = false;

  // 3 Liberatable Towns
  private towns: TythonTown[] = [];

  // All ground combat units registered into game.enemies.ground
  private allUnits: TythonAgent[] = [];

  // AOTC Phase I Clone Honor Guards (Tython Rebel Base tier >= 2 & Monolith summit approach)
  private cloneGuards: { skin: CloneP1AotcSkin; baseYaw: number }[] = [];

  // Act IV: Mountain Monolith Arena, Thrawn Fakeout & Darth Jar Jar Boss Finale
  private act4Stage:
    | 'idle'
    | 'monolith_thrawn_fakeout'
    | 'monolith_jarjar_reveal'
    | 'monolith_jarjar_duel'
    | 'monolith_final_choice'
    | 'monolith_epilogue'
    | 'done' = 'idle';
  private act4PhaseT = 0;
  private act4RevealMusicTriggered = false;
  private act4ThrawnBlasted = false;
  private act4ThrawnDialogueOpened = false;
  private act4FinalDialogueOpened = false;
  private act4EpilogueCompleteFired = false;
  private monolithThrawn: ThrawnSkin | null = null;
  private monolithThrawnPos = new THREE.Vector3();
  private monolithThrawnVel = new THREE.Vector3();
  private monolithThrawnState: CharPoseState = 'idle';
  private darthJarJar: DarthJarJarBossUnit | null = null;
  private monolithFloatPillars: { mesh: THREE.Object3D; baseY: number; phase: number; speed: number }[] = [];
  private monolithConduits: { bolt: GlowingBolt; pts: Float32Array; a: THREE.Vector3; b: THREE.Vector3 }[] = [];
  private monolithRevealBolt!: GlowingBolt;
  private monolithRevealPts = new Float32Array(13 * 3);
  private monolithSithLightning: { bolt: GlowingBolt; pts: Float32Array }[] = [];
  private monolithShards: { prop: ForceProp; home: THREE.Vector3; active: boolean; respawnT: number }[] = [];
  private monolithForceProps: ForceProp[] = [];
  private monolithRuneMat!: THREE.MeshBasicMaterial;
  private monolithHalo!: THREE.Mesh;
  private monolithEndingBeam!: THREE.Mesh;
  private monolithEndingHalo!: THREE.Mesh;
  private monolithLightningFlash = 0;

  // Ground-safe 4-ship TIE patrols (2 squadrons x 4 TIEs = 8)
  private tieUnits: TythonTiePatrolUnit[] = [];
  private squadAngles = [0, Math.PI];

  // Tython Podrace Circuit
  private tythonPodracer: Podracer | null = null;
  private podraceGateMeshes: { pos: THREE.Vector3; ring: THREE.Mesh; mat: THREE.MeshBasicMaterial }[] = [];
  private podraceActive = false;
  private podraceGateIdx = 0;
  private podraceLap = 0;
  private podraceTime = 0;
  private boostPads: THREE.Vector3[] = [];

  // Stormy Coastal Cliff AT-AT Boss
  private atatGroup = new THREE.Group();
  private atatPivot = new THREE.Group();
  private atatState: 'dormant' | 'phase1_combat' | 'phase2_grab' | 'toppling' | 'defeated' = 'dormant';
  private atatPos = new THREE.Vector3();
  private atatYaw = Math.PI * 0.48;
  private atatKneeHp = 100;
  private atatFireCD = 2.0;
  private atatStrugglePct = 0; // 0..100
  private atatToppleT = 0;
  private atatExplTimer = 0;
  private atatKneeBeaconL!: THREE.Mesh;
  private atatKneeBeaconR!: THREE.Mesh;
  private atatForceBolts: { bolt: GlowingBolt; pts: Float32Array }[] = [];
  private atatForceRing!: THREE.Mesh;
  private atatStormRain!: THREE.LineSegments;
  private atatRainOffsets = new Float32Array(320 * 3);
  private atatLightningFlash = 0;
  private meleeHitCD = 0;

  // Callbacks to EscapeOrderCampaign
  onMilestoneSaved?: (cp: number, toastMsg: string) => void;
  onAtAtDefeated?: () => void;
  onAct4Complete?: (ending: 'light' | 'dark' | 'passive') => void;
  onCutsceneBannerChange?: (open: boolean, speaker: string, line: string, hint: string) => void;

  private rnd = mulberry32(909042);

  constructor(
    private game: Game,
    private fxLightA: THREE.PointLight,
    private fxLightB: THREE.PointLight,
  ) {
    this.group.name = 'tython-planet-world';
    this.group.visible = false;
  }

  async preloadAssets(): Promise<void> {
    await Promise.all([
      preloadAct3CharSources(this.game.input.isMobile),
      preloadAct4CharSources(this.game.input.isMobile),
      loadSamuraiJediSource(this.game.input.isMobile),
    ]);
  }

  getForceProps(): ForceProp[] {
    return this.monolithForceProps;
  }

  isCutsceneActive(): boolean {
    return (
      this.active &&
      (this.act4Stage === 'monolith_thrawn_fakeout' ||
        this.act4Stage === 'monolith_jarjar_reveal' ||
        this.act4Stage === 'monolith_epilogue')
    );
  }

  isAct4Active(): boolean {
    return this.active && this.act4Stage !== 'idle' && this.act4Stage !== 'done';
  }

  getRebelBaseTier(): number {
    if (this.freeRoamMode) return 7;
    let tier = 0;
    if (this.progress.firstTempleDone) tier++;
    if (this.progress.townsLiberated[0]) tier++;
    if (this.progress.townsLiberated[1]) tier++;
    if (this.progress.townsLiberated[2]) tier++;
    if (this.progress.sithTempleDone) tier++;
    if (this.progress.whillsTempleDone) tier++;
    if (this.progress.atatDefeated) tier++;
    return clamp(tier, 0, 7);
  }

  isStormBossNear(): boolean {
    if (!this.active) return false;
    if (this.atatState === 'phase1_combat' || this.atatState === 'phase2_grab' || this.atatState === 'toppling') {
      return true;
    }
    return this.game.focusPos().distanceTo(TYTHON_ATAT_CLIFF_POS) < 220;
  }

  getDesiredMusic(): MusicTrack {
    if (this.act4Stage === 'monolith_epilogue') return 'victory';
    if (
      this.act4Stage === 'monolith_jarjar_duel' ||
      this.act4Stage === 'monolith_final_choice' ||
      (this.act4Stage === 'monolith_jarjar_reveal' && this.act4RevealMusicTriggered)
    ) {
      return 'darth_jar_jar';
    }
    if (this.act4Stage === 'monolith_thrawn_fakeout' || this.act4Stage === 'monolith_jarjar_reveal') {
      return 'dark_scene';
    }
    if (this.atatState === 'phase1_combat' || this.atatState === 'phase2_grab' || this.atatState === 'toppling') {
      return 'assault_storm';
    }
    if (this.firstTempleStage === 'tutorial' || this.firstTempleStage === 'duel') {
      return 'sith_encounter';
    }
    if (this.podraceActive) return 'podrace';
    const fp = this.game.focusPos();
    if (fp.distanceTo(TYTHON_MONOLITH_POS) < 130 && !this.progress.act4Completed) return 'dark_scene';
    if (fp.distanceTo(TYTHON_SITH_TEMPLE_POS) < 110) return 'dark_scene';
    if (fp.distanceTo(TYTHON_WHILLS_TEMPLE_POS) < 120) return 'whills_temple';
    if (fp.distanceTo(TYTHON_BASE_POS) < 120) return 'rebel_base';
    return 'open_world';
  }

  getDesiredRainLevel(): number {
    if (!this.active) return 0;
    if (this.act4Stage === 'monolith_epilogue') return 0;
    if (this.isAct4Active()) return 0.42;
    if (this.atatState === 'phase1_combat' || this.atatState === 'phase2_grab' || this.atatState === 'toppling') {
      return 0.85;
    }
    const d = this.game.focusPos().distanceTo(TYTHON_ATAT_CLIFF_POS);
    if (d < 210) return (1 - smoothstep(95, 210, d)) * 0.65;
    return 0;
  }

  /** Activate Tython planet at a specific Act III/IV checkpoint (5..9 Act III, 10 Act IV Monolith Finale, 11 Complete Free-Roam, or freeRoam = true sandbox). */
  enter(
    maceEta2: Ship | null,
    maceSkin: MaceWinduSkin | null,
    savedProgress: TythonProgressState | null,
    startCp: number,
    freeRoam = false,
  ): void {
    if (!this.built) {
      this.buildWorld(maceEta2);
      this.built = true;
    }
    this.active = true;
    this.freeRoamMode = freeRoam;
    this.group.visible = true;
    this.elapsed = 0;

    // Apply saved or checkpoint-derived Tython progress
    this.progress = savedProgress ? { ...defaultTythonProgress(), ...savedProgress, townsLiberated: [...savedProgress.townsLiberated] as [boolean, boolean, boolean] } : defaultTythonProgress();

    if (freeRoam) {
      // Tython Free Roam: Full Samurai-Jedi armor, Battle-Droid arm, purified white staff, ALL Rebel ships unlocked,
      // all temples / towns / patrols active, and ZERO forced linear story cutscene locks!
      this.progress.droidArmEquipped = true;
      this.progress.samuraiOutfitEquipped = true;
      this.progress.act4Completed = true;
      this.progress.act4Ending = 'light';
    } else {
      if (startCp >= 6) {
        this.progress.firstTempleDone = true;
        this.progress.droidArmEquipped = true;
        this.progress.samuraiOutfitEquipped = true;
      }
      if (startCp >= 7) {
        this.progress.sithTempleDone = true;
        this.progress.whillsTempleDone = true;
      }
      if (startCp >= 9) {
        this.progress.atatDefeated = true;
      }
      if (startCp === 10) {
        this.progress.act4Completed = false;
      }
      if (startCp >= 11) {
        this.progress.act4Completed = true;
      }
    }

    // Apply Mace Windu Act III/IV outfit & arm state
    if (maceSkin) {
      if (this.progress.droidArmEquipped) {
        maceSkin.setProstheticDroidArm(true);
        this.game.player.avatar.maceWinduMissingArm = false;
      } else {
        maceSkin.setMissingRightArm(true);
        this.game.player.avatar.maceWinduMissingArm = true;
      }
      maceSkin.setSamuraiJediOutfit(this.progress.samuraiOutfitEquipped);
    }

    // Ensure white lightsaber (and staff if First Temple completed or Free Roam active)
    const cfg = loadSaberConfig();
    cfg.crystalColor = 'white';
    if (this.progress.firstTempleDone || freeRoam) cfg.bladeConfig = 'staff';
    saveSaberConfig(cfg);
    this.game.player.applySaberConfig(cfg);
    this.game.player.setSaberLocked(false);

    // Sync First Temple, Sith Temple, Whills Temple, Towns, AT-AT & Act IV Monolith states
    this.syncWorldFromProgress();

    // Register all Tython ground units into game.enemies.ground for native For-Honor / Saber / Force combat!
    this.game.enemies.setCustomGroundEnemies(this.allUnits);

    // Show Tython Rebel Base ships (only unlocked tiers visible) & Tython Podracer
    for (const s of this.game.ships) s.group.visible = false;
    this.syncRebelBaseTiers();
    for (const hv of this.game.hovers) {
      hv.group.visible = hv === this.tythonPodracer;
    }
    if (this.tythonPodracer) {
      this.tythonPodracer.reset(
        TYTHON_PODRACE_START.x,
        TYTHON_PODRACE_START.z,
        Math.atan2(215 - 120, 375 - 330),
      );
      this.tythonPodracer.group.visible = true;
    }

    // Position player according to startCp
    const p = this.game.player;
    this.game.forceFoot();
    if (startCp === 10) {
      // Act IV: Spawn right at the Monolith Summit Sanctuary Approach overlooking the obsidian ritual arena!
      const sx = TYTHON_MONOLITH_APPROACH_POS.x;
      const sz = TYTHON_MONOLITH_APPROACH_POS.z;
      const sy = tythonHeight(sx, sz);
      p.place(sx, sz, Math.PI, sy + 2.5);
      p.respawnPoint.set(sx, sy, sz);
      p.avatar.setSaberOn(true, this.game.audio, p.pos);
    } else if (startCp === 8 && !this.progress.atatDefeated) {
      // Direct drop to Stormy Western Cliffs AT-AT Boss!
      const sx = TYTHON_ATAT_CLIFF_POS.x + 42;
      const sz = TYTHON_ATAT_CLIFF_POS.z + 18;
      p.place(sx, sz, -Math.PI * 0.55, tythonHeight(sx, sz) + 4);
      p.respawnPoint.set(sx, tythonHeight(sx, sz), sz);
      this.startAtAtBossEncounter();
    } else {
      // Spawn at Mace's Cliffside Sanctuary overlooking the bay & growing Rebel Base!
      const sx = TYTHON_BASE_POS.x - 14;
      const sz = TYTHON_BASE_POS.z + 14;
      p.place(sx, sz, Math.PI * 1.12, tythonHeight(sx, sz) + 4);
      p.respawnPoint.set(sx, tythonHeight(sx, sz), sz);
    }
  }

  exit(): void {
    this.active = false;
    this.freeRoamMode = false;
    this.group.visible = false;
    this.podraceActive = false;
    this.act4Stage = 'idle';
    this.onCutsceneBannerChange?.(false, '', '', '');
    this.darthJarJar?.hide();
    for (const bs of this.baseShips) {
      if (bs.ship.occupied) this.game.forceFoot();
      bs.ship.group.visible = false;
    }
    if (this.tythonPodracer) {
      if (this.tythonPodracer.occupied) this.game.forceFoot();
      this.tythonPodracer.group.visible = false;
    }
  }

  applyAtmosphereOverrides(): void {
    const sc = this.game.scene;
    const sun = this.game.world?.sun;
    const hemi = this.game.world?.hemi;
    const fp = this.game.focusPos();
    const monoDist = fp.distanceTo(TYTHON_MONOLITH_POS);
    const monoBlend =
      this.act4Stage === 'monolith_epilogue'
        ? 1
        : this.isAct4Active()
          ? 1
          : !this.progress.act4Completed && monoDist < 180
            ? 1 - smoothstep(55, 180, monoDist)
            : 0;

    if (this.act4Stage === 'monolith_epilogue') {
      const endKind = this.progress.act4Ending ?? 'light';
      const skyHex = endKind === 'dark' ? 0x260c28 : endKind === 'passive' ? 0x4e667c : 0x3b7ab8;
      const fogHex = endKind === 'dark' ? 0x321034 : endKind === 'passive' ? 0x6c8296 : 0x5696cc;
      const sunHex = endKind === 'dark' ? 0xff7088 : endKind === 'passive' ? 0xe8f4ff : 0xffeeb8;
      if (!sc.background || !(sc.background as THREE.Color).isColor) sc.background = new THREE.Color(skyHex);
      else (sc.background as THREE.Color).setHex(skyHex);
      sc.fog = new THREE.FogExp2(fogHex, 0.00055);
      if (sun) {
        sun.color.setHex(sunHex);
        sun.intensity = 2.4;
      }
      if (hemi) {
        hemi.color.setHex(endKind === 'dark' ? 0xb85288 : 0x9cd8ff);
        hemi.groundColor.setHex(0x282634);
        hemi.intensity = 1.05;
      }
      this.syncSkyVisuals(new THREE.Color(skyHex), new THREE.Color(fogHex), endKind === 'dark' ? 0.6 : 0.1, endKind === 'dark' ? 1 : 0, 0, new THREE.Color(sunHex));
      return;
    }

    const stormAmt = this.getDesiredRainLevel();

    // Blend between sunlit ancient Whills Tython sky, stormy Western Cliffs, and dark crimson/violet Monolith summit!
    const skyCol = new THREE.Color(0x5d94c8).lerp(new THREE.Color(0x1b2434), stormAmt);
    const fogCol = new THREE.Color(0x6e9bc2).lerp(new THREE.Color(0x1f2836), stormAmt);
    if (monoBlend > 0.01) {
      skyCol.lerp(new THREE.Color(0x18091e), monoBlend * 0.92);
      fogCol.lerp(new THREE.Color(0x280d28), monoBlend * 0.92);
    }
    const flash = Math.max(this.atatLightningFlash, this.monolithLightningFlash);
    if (flash > 0.02) {
      skyCol.lerp(new THREE.Color(monoBlend > 0.4 ? 0xff98aa : 0xcce8ff), flash * 0.55);
    }
    if (!sc.background || !(sc.background as THREE.Color).isColor) sc.background = skyCol.clone();
    else (sc.background as THREE.Color).copy(skyCol);

    const fogDens = lerp(lerp(0.00048, 0.00185, stormAmt), 0.00145, monoBlend);
    sc.fog = new THREE.FogExp2(fogCol.getHex(), fogDens);

    if (sun) {
      sun.color.setHex(monoBlend > 0.5 ? 0xd488a8 : stormAmt > 0.45 ? 0x9ab4d4 : 0xfff0d4);
      sun.intensity = lerp(lerp(2.35, 1.05, stormAmt), 1.15, monoBlend) + flash * 1.8;
    }
    if (hemi) {
      hemi.color.setHex(monoBlend > 0.5 ? 0x924c88 : stormAmt > 0.45 ? 0x5c7292 : 0x8cc8ff);
      hemi.groundColor.setHex(monoBlend > 0.5 ? 0x241020 : 0x2d3a28);
      hemi.intensity = lerp(lerp(0.95, 0.58, stormAmt), 0.72, monoBlend);
    }
    this.syncSkyVisuals(
      skyCol,
      fogCol,
      stormAmt,
      monoBlend,
      flash,
      new THREE.Color(monoBlend > 0.4 ? 0xff98aa : 0xcce8ff),
      sun ? sun.color : undefined,
    );
  }

  /** Drive the scattering sky dome, moons & ocean reflection tint from the live atmosphere blend. */
  private syncSkyVisuals(
    skyCol: THREE.Color,
    fogCol: THREE.Color,
    storm: number,
    mono: number,
    flash: number,
    flashCol: THREE.Color,
    sunCol?: THREE.Color,
  ): void {
    const zenith = _skyZen.copy(skyCol).multiplyScalar(0.72);
    const horizon = _skyHor.copy(fogCol).lerp(_skyWhite, 0.28 * (1 - storm));
    this.sky?.setAtmosphere(zenith, horizon, storm, mono, flash, flashCol);
    const sh = this.visShared;
    if (sh) {
      sh.uSkyCol.value.copy(horizon);
      sh.uStorm.value = storm;
      if (sunCol) sh.uSunCol.value.copy(sunCol);
    }
  }

  // ---------------------------------------------------------------------------
  // World Construction (called once lazily)
  // ---------------------------------------------------------------------------
  private buildWorld(maceEta2: Ship | null): void {
    const isMob = this.game.input.isMobile;
    // Key-art atmospheric scattering sky dome + canonical Force moons Ashla & Bogan (zero lights)
    this.sky = createTythonSky(isMob);
    this.group.add(this.sky.group);
    this.buildTerrainAndForests(isMob);
    this.buildAnimatedWater(isMob);
    this.buildMaceHomeAndRebelBase(maceEta2);
    this.buildFirstTemple(isMob);
    this.buildSithTemple(isMob);
    this.buildWhillsTemple();
    this.buildMountainMonolith(isMob);
    this.buildImperialTowns(isMob);
    this.buildTiePatrols();
    this.buildPodraceCircuit();
    this.buildAtAtBossArena();
    this.buildWildlife();
  }

  private buildTerrainAndForests(isMobile: boolean): void {
    const segs = isMobile ? 120 : 168;
    const size = 2400;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI * 0.5);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const cols = new Float32Array(pos.count * 3);
    const cSand = new THREE.Color(0xc2b086);
    const cGrass = new THREE.Color(0x3a6439);
    const cForest = new THREE.Color(0x28482e);
    const cRock = new THREE.Color(0x4b525c);
    const cVolc = new THREE.Color(0x2a242c);
    const cSnow = new THREE.Color(0xdce6f0);
    const tmpC = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = tythonHeight(x, z);
      pos.setY(i, h);

      const sithD = Math.hypot(x - TYTHON_SITH_TEMPLE_POS.x, z - TYTHON_SITH_TEMPLE_POS.z);
      const cliffD = Math.hypot(x - TYTHON_ATAT_CLIFF_POS.x, z - TYTHON_ATAT_CLIFF_POS.z);

      if (h < 2.6) {
        tmpC.copy(cSand);
      } else if (h < 16) {
        tmpC.copy(cSand).lerp(cGrass, smoothstep(2.6, 11, h));
      } else if (h < 68) {
        const fMix = smoothstep(18, 48, h);
        tmpC.copy(cGrass).lerp(cForest, fMix);
      } else if (h < 112) {
        tmpC.copy(cForest).lerp(cRock, smoothstep(64, 96, h));
      } else {
        tmpC.copy(cRock).lerp(cSnow, smoothstep(108, 138, h));
      }

      if (sithD < 150) {
        tmpC.lerp(cVolc, (1 - smoothstep(45, 150, sithD)) * 0.85);
      }
      if (cliffD < 135) {
        tmpC.lerp(cRock, (1 - smoothstep(45, 135, cliffD)) * 0.72);
      }

      cols[i * 3] = tmpC.r;
      cols[i * 3 + 1] = tmpC.g;
      cols[i * 3 + 2] = tmpC.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.computeVertexNormals();
    addTerrainValleyAO(geo, segs);

    // Shared height / foliage-mask / slope field baked on the exact terrain vertex grid (GPU foliage,
    // ocean depth absorption & shoreline foam all sample it - zero per-frame CPU cost)
    const clearings: [number, number, number][] = [
      [TYTHON_BASE_POS.x, TYTHON_BASE_POS.z, 64],
      [TYTHON_FIRST_TEMPLE_POS.x, TYTHON_FIRST_TEMPLE_POS.z, 26],
      [TYTHON_SITH_TEMPLE_POS.x, TYTHON_SITH_TEMPLE_POS.z, 52],
      [TYTHON_WHILLS_TEMPLE_POS.x, TYTHON_WHILLS_TEMPLE_POS.z, 30],
      [TYTHON_MONOLITH_POS.x, TYTHON_MONOLITH_POS.z, 64],
      [TYTHON_ATAT_CLIFF_POS.x, TYTHON_ATAT_CLIFF_POS.z, 44],
      [TYTHON_PODRACE_START.x, TYTHON_PODRACE_START.z, 30],
      ...TYTHON_TOWN_SPECS.map((t): [number, number, number] => [t.pos.x, t.pos.z, 58]),
    ];
    const field = buildTythonHeightField(segs, tythonHeight, (x, z) => {
      let m = 1;
      for (const c of clearings) {
        const d = Math.hypot(x - c[0], z - c[1]);
        if (d < c[2]) m = Math.min(m, smoothstep(c[2] * 0.72, c[2], d));
      }
      return m;
    });
    const shared = createTythonSharedUniforms(field);
    shared.uTime = this.waterUniforms.uTime;
    this.visShared = shared;

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.02,
    });
    // Photogrammetry tri-planar PBR: wet sand, basalt strata, mossy rock, grass & clover, valley AO
    upgradeTythonTerrainMaterial(terrainMat);
    const terrainMesh = new THREE.Mesh(geo, terrainMat);
    terrainMesh.receiveShadow = true;
    this.group.add(terrainMesh);

    // Wind-animated GPU-wrapped grass tufts, coastal ferns & wildflowers (distance faded)
    const foliage = createTythonFoliage(shared, isMobile, this.rnd);
    this.group.add(foliage.grass, foliage.ferns, foliage.flowers);

    // Stratified basalt sea stacks & column clusters along the western storm coast
    for (const o of buildTythonSeaStacks(tythonHeight, isMobile, this.rnd)) this.group.add(o);

    // Organic multi-branch broadleaf & tiered conifer forests (skipping POIs, water, and Monolith)
    const maxTrees = isMobile ? 650 : 1750;
    const treeHeights: number[] = [];
    const treeTransforms: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    const excludePts: [number, number, number][] = [
      [TYTHON_BASE_POS.x, TYTHON_BASE_POS.z, 92],
      [TYTHON_FIRST_TEMPLE_POS.x, TYTHON_FIRST_TEMPLE_POS.z, 62],
      [TYTHON_SITH_TEMPLE_POS.x, TYTHON_SITH_TEMPLE_POS.z, 76],
      [TYTHON_WHILLS_TEMPLE_POS.x, TYTHON_WHILLS_TEMPLE_POS.z, 64],
      [TYTHON_MONOLITH_POS.x, TYTHON_MONOLITH_POS.z, 95],
      [TYTHON_ATAT_CLIFF_POS.x, TYTHON_ATAT_CLIFF_POS.z, 96],
      [TYTHON_PODRACE_START.x, TYTHON_PODRACE_START.z, 46],
      ...TYTHON_TOWN_SPECS.map((t): [number, number, number] => [t.pos.x, t.pos.z, 70]),
    ];

    for (let attempt = 0; attempt < maxTrees * 3 && treeTransforms.length < maxTrees; attempt++) {
      const tx = (this.rnd() - 0.5) * 1680;
      const tz = (this.rnd() - 0.5) * 1680;
      const ty = tythonHeight(tx, tz);
      if (ty < 7.5 || ty > 78) continue;

      let blocked = false;
      for (let k = 0; k < excludePts.length; k++) {
        const ep = excludePts[k];
        if (Math.hypot(tx - ep[0], tz - ep[1]) < ep[2]) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      // Keep podrace corridor clear
      for (let g = 0; g < PODRACE_GATES.length; g++) {
        if (Math.hypot(tx - PODRACE_GATES[g][0], tz - PODRACE_GATES[g][1]) < 32) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      const sc = 0.75 + this.rnd() * 0.95;
      dummy.position.set(tx, ty - 0.4, tz);
      dummy.rotation.set((this.rnd() - 0.5) * 0.08, this.rnd() * Math.PI * 2, (this.rnd() - 0.5) * 0.08);
      dummy.scale.set(sc, sc * (0.85 + this.rnd() * 0.4), sc);
      dummy.updateMatrix();
      treeTransforms.push(dummy.matrix.clone());
      treeHeights.push(ty);
    }

    if (treeTransforms.length > 0) {
      for (const o of buildTythonTrees(treeTransforms, treeHeights, shared, isMobile, this.rnd)) {
        this.group.add(o);
      }
    }
  }

  private buildAnimatedWater(isMobile: boolean): void {
    const segs = isMobile ? 104 : 168;
    const geo = new THREE.PlaneGeometry(5400, 5400, segs, segs);
    geo.rotateX(-Math.PI * 0.5);

    // Turquoise-to-emerald Gerstner ocean with depth absorption, glitter path & shoreline foam rings
    const shared = this.visShared;
    if (shared) {
      const ocean = new THREE.Mesh(geo, createTythonWaterMaterial(shared, this.waterUniforms));
      ocean.position.y = TYTHON_WATER_Y;
      ocean.receiveShadow = true;
      ocean.frustumCulled = false;
      this.group.add(ocean);
      return;
    }

    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x124d6c,
      roughness: 0.16,
      metalness: 0.24,
      transparent: true,
      opacity: 0.92,
    });

    const uniforms = this.waterUniforms;
    waterMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uniforms.uTime;
      shader.uniforms.uWindWake = uniforms.uWindWake;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform vec4 uWindWake[6];
          varying vec3 vWaterWorldPos;
          varying float vWakeRipple;
          varying float vWaveCrest;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec3 wPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          float sw1 = sin(wPos.x * 0.036 + uTime * 1.65) * 0.58;
          float sw2 = cos(wPos.z * 0.042 - uTime * 1.35 + wPos.x * 0.015) * 0.46;
          float sw3 = sin((wPos.x - wPos.z) * 0.085 + uTime * 2.4) * 0.22;
          float wakeDisp = 0.0;
          float wakeGlow = 0.0;
          for (int wi = 0; wi < 6; wi++) {
            float ws = uWindWake[wi].w;
            if (ws > 0.01) {
              float wd = length(wPos.xz - uWindWake[wi].xz);
              float env = exp(-wd * 0.028) * ws;
              float ring = sin(wd * 0.46 - uTime * 11.5);
              wakeDisp += ring * env * 1.15;
              wakeGlow += (0.5 + 0.5 * ring) * env;
            }
          }
          float totalWave = sw1 + sw2 + sw3 + wakeDisp;
          transformed.y += totalWave;
          vWaterWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vWakeRipple = clamp(wakeGlow, 0.0, 1.5);
          vWaveCrest = clamp((sw1 + sw2 + sw3) * 0.45 + 0.5, 0.0, 1.0);`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform vec4 uWindWake[6];
          varying vec3 vWaterWorldPos;
          varying float vWakeRipple;
          varying float vWaveCrest;`,
        )
        .replace(
          '#include <dithering_fragment>',
          `vec3 viewDirW = normalize(cameraPosition - vWaterWorldPos);
          float fresnel = pow(1.0 - max(dot(viewDirW, vec3(0.0, 1.0, 0.0)), 0.0), 3.2);
          vec3 skyTint = vec3(0.46, 0.72, 0.92);
          float shimmer = 0.5 + 0.5 * sin(vWaterWorldPos.x * 0.22 + vWaterWorldPos.z * 0.19 - uTime * 2.8);
          float crestFoam = smoothstep(0.76, 0.96, vWaveCrest) * 0.24 * shimmer;
          float wakeFoam = smoothstep(0.14, 0.85, vWakeRipple) * 0.78;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, skyTint, fresnel * 0.52);
          gl_FragColor.rgb += vec3(0.84, 0.96, 1.0) * (crestFoam + wakeFoam);
          #include <dithering_fragment>`,
        );
    };
    protectCustomShaderMaterial(waterMat);

    const ocean = new THREE.Mesh(geo, waterMat);
    ocean.position.y = TYTHON_WATER_Y;
    ocean.receiveShadow = true;
    this.group.add(ocean);
  }

  private buildMaceHomeAndRebelBase(maceEta2: Ship | null): void {
    const baseG = new THREE.Group();
    baseG.position.copy(TYTHON_BASE_POS);
    this.group.add(baseG);

    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x767268, roughness: 0.84, metalness: 0.08 });
    const timberMat = new THREE.MeshStandardMaterial({ color: 0x563d2a, roughness: 0.82, metalness: 0.05 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x5c6672, roughness: 0.44, metalness: 0.68 });
    const padMat = new THREE.MeshStandardMaterial({ color: 0x3b424c, roughness: 0.52, metalness: 0.58 });
    const cyanGlow = new THREE.MeshBasicMaterial({ color: 0x5ce8ff });
    const goldGlow = new THREE.MeshBasicMaterial({ color: 0xffd268 });
    const rebelOrange = new THREE.MeshStandardMaterial({ color: 0xd4622a, roughness: 0.5, metalness: 0.2 });

    // 1. Mace's Cliffside Jedi Home (-34, 0, +12 relative to TYTHON_BASE_POS -> TYTHON_HOME_POS)
    const homeG = new THREE.Group();
    homeG.position.set(TYTHON_HOME_POS.x - TYTHON_BASE_POS.x, 0, TYTHON_HOME_POS.z - TYTHON_BASE_POS.z);

    // Circular stone foundation + open sanctuary pavilion roof + timber pillars so player walks straight in!
    const homeFloor = new THREE.Mesh(new THREE.CylinderGeometry(8.2, 8.8, 0.5, 16), stoneMat);
    homeFloor.position.y = 0.25;
    homeG.add(homeFloor);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.28;
      // Leave front doorway clear on +X/+Z side
      const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 4.4, 8), timberMat);
      pil.position.set(Math.cos(a) * 6.8, 2.4, Math.sin(a) * 6.8);
      homeG.add(pil);
    }
    // Curved rear stone wall arc
    const rearWall = new THREE.Mesh(
      new THREE.CylinderGeometry(7.2, 7.2, 4.2, 12, 1, true, Math.PI * 0.75, Math.PI * 1.15),
      stoneMat,
    );
    rearWall.material.side = THREE.DoubleSide;
    rearWall.position.y = 2.3;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(9.4, 3.2, 12), timberMat);
    roof.position.y = 5.9;
    homeG.add(rearWall, roof);

    // Physical Fallen-Order 3D Lightsaber Workbench inside Mace's Home!
    const benchBase = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.05, 1.15), metalMat);
    benchBase.position.set(0, 1.0, 0);
    const benchTop = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.14, 1.28), padMat);
    benchTop.position.set(0, 1.56, 0);
    const holoRing = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.58, 24).rotateX(-Math.PI * 0.5), cyanGlow);
    holoRing.position.set(0, 1.66, 0);
    this.workbenchHolocrystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.24, 0),
      new THREE.MeshBasicMaterial({ color: 0xeef8ff, wireframe: false }),
    );
    this.workbenchHolocrystal.position.set(0, 2.25, 0);
    homeG.add(benchBase, benchTop, holoRing, this.workbenchHolocrystal);
    baseG.add(homeG);

    // 2. Growing Rebel Base Tiers (0..7) with landing pads, bunkers, radar dish, turrets & playable starfighters!
    for (let tier = 0; tier <= 7; tier++) {
      const tg = new THREE.Group();
      const spec = REBEL_BASE_FLEET[tier];
      const px = spec.padOffset[0];
      const pz = spec.padOffset[1];
      const worldX = TYTHON_BASE_POS.x + px;
      const worldZ = TYTHON_BASE_POS.z + pz;
      const worldY = tythonHeight(worldX, worldZ);

      // Landing pad deck + glowing perimeter ring
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 9.4, 0.45, 18), padMat);
      pad.position.set(px, worldY - TYTHON_BASE_POS.y + 0.22, pz);
      const padGlow = new THREE.Mesh(
        new THREE.RingGeometry(7.2, 7.9, 28).rotateX(-Math.PI * 0.5),
        tier === 0 ? cyanGlow : goldGlow,
      );
      padGlow.position.set(px, worldY - TYTHON_BASE_POS.y + 0.48, pz);
      tg.add(pad, padGlow);

      // Progressive Rebel Outpost structures unlocked at each tier!
      if (tier === 1) {
        // Tier 1: Rebel Comm Relay Dish
        const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.1, 8.5, 8), metalMat);
        tower.position.set(16, 4.2, 16);
        const dish = new THREE.Mesh(new THREE.ConeGeometry(3.2, 1.4, 14, 1, true), metalMat);
        dish.position.set(16, 8.8, 16);
        dish.rotation.x = Math.PI * 0.65;
        tg.add(tower, dish);
      } else if (tier === 2) {
        // Tier 2: Rebel Supply Bunker, Fuel Tanks & Republic-Remnant AOTC Phase I Clone Honor Guards!
        const bunker = new THREE.Mesh(new THREE.BoxGeometry(10, 4.2, 7), stoneMat);
        bunker.position.set(-18, 2.1, 14);
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.5, 7.2), rebelOrange);
        stripe.position.set(-18, 3.6, 14);
        tg.add(bunker, stripe);

        const isMob = this.game.input.isMobile;
        const guardOffsets: [number, number, number][] = [
          [-11, 16, 0.3],
          [-25, 11, -0.5],
          [11, 14, -0.35],
          [-8, -14, Math.PI * 0.85],
        ];
        for (let gi = 0; gi < guardOffsets.length; gi++) {
          const [gx, gz, gyaw] = guardOffsets[gi];
          const gy = tythonHeight(TYTHON_BASE_POS.x + gx, TYTHON_BASE_POS.z + gz) - TYTHON_BASE_POS.y;
          const clone = new CloneP1AotcSkin(isMob, gi * 1.4);
          clone.group.position.set(gx, gy, gz);
          clone.group.rotation.y = gyaw;
          tg.add(clone.group);
          this.cloneGuards.push({ skin: clone, baseYaw: gyaw });
        }
      } else if (tier === 3) {
        // Tier 3: Command Shelter & Medbay Canopy
        const cmd = new THREE.Mesh(new THREE.BoxGeometry(12, 4.8, 8.5), padMat);
        cmd.position.set(34, 2.4, 8);
        const beacon = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.3, 0.4), cyanGlow);
        beacon.position.set(34, 4.9, 12.2);
        tg.add(cmd, beacon);
      } else if (tier === 4) {
        // Tier 4: Perimeter Defense Turrets
        for (const tx of [-38, 44]) {
          const baseT = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.3, 2.4, 10), metalMat);
          baseT.position.set(tx, 1.2, -14);
          const dome = new THREE.Mesh(new THREE.SphereGeometry(1.6, 12, 8), padMat);
          dome.position.set(tx, 2.6, -14);
          const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.25, 3.6, 8).rotateX(Math.PI * 0.5), metalMat);
          barrel.position.set(tx, 2.7, -16.4);
          tg.add(baseT, dome, barrel);
        }
      } else if (tier === 5) {
        // Tier 5: Rebel Tactical Holotable Plaza
        const table = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 3.2, 1.1, 16), padMat);
        table.position.set(0, 0.55, -22);
        const holo = new THREE.Mesh(
          new THREE.SphereGeometry(1.4, 12, 10),
          new THREE.MeshBasicMaterial({ color: 0x48e4ff, wireframe: true, transparent: true, opacity: 0.65 }),
        );
        holo.position.set(0, 2.6, -22);
        tg.add(table, holo);
      } else if (tier === 6) {
        // Tier 6: Rebel Alliance Banner Pylons & Sensor Array
        for (const bx of [-14, 14]) {
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 9, 6), metalMat);
          pole.position.set(bx, 4.5, 22);
          const flag = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.6, 0.12), rebelOrange);
          flag.position.set(bx + 1.3, 7.0, 22);
          tg.add(pole, flag);
        }
      } else if (tier === 7) {
        // Tier 7: Grand Outpost Beacon Arch
        const arch = new THREE.Mesh(new THREE.TorusGeometry(14, 0.65, 8, 28, Math.PI), metalMat);
        arch.position.set(0, 0, -54);
        const archGlow = new THREE.Mesh(new THREE.TorusGeometry(13.2, 0.18, 6, 28, Math.PI), goldGlow);
        archGlow.position.set(0, 0, -54);
        tg.add(arch, archGlow);
      }

      baseG.add(tg);
      this.baseTierGroups.push(tg);

      // Instantiate or reuse Mace's Eta-2 for tier 0, and dedicated playable Ships for tiers 1..7!
      let ship: Ship;
      if (tier === 0 && maceEta2) {
        ship = maceEta2;
      } else {
        ship = new Ship(this.game, worldX, worldZ, spec.yaw, spec.variant);
        ship.group.visible = false;
        this.game.ships.push(ship);
      }
      this.baseShips.push({
        tier,
        variant: spec.variant,
        ship,
        padPos: new THREE.Vector3(worldX, worldY, worldZ),
        yaw: spec.yaw,
      });
    }
  }

  private buildFirstTemple(isMobile: boolean): void {
    const g = new THREE.Group();
    g.position.copy(TYTHON_FIRST_TEMPLE_POS);
    this.group.add(g);

    const mossyStone = new THREE.MeshStandardMaterial({ color: 0x626c58, roughness: 0.9, metalness: 0.06 });
    const darkStone = new THREE.MeshStandardMaterial({ color: 0x424844, roughness: 0.88, metalness: 0.08 });
    const glowCyan = new THREE.MeshBasicMaterial({ color: 0x72f2ff });

    // Ancient Jedi terraced stone courtyard + broken monolithic pillars
    const dais = new THREE.Mesh(new THREE.CylinderGeometry(24, 27, 1.4, 16), mossyStone);
    dais.position.y = 0.7;
    g.add(dais);

    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const r = 21;
      const h = i % 3 === 0 ? 5.5 : 10.5 + (i % 2) * 3;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.25, h, 8), mossyStone);
      col.position.set(Math.cos(a) * r, h * 0.5 + 0.8, Math.sin(a) * r);
      if (i % 4 === 1) col.rotation.z = 0.14;
      g.add(col);
    }

    // Central Force Holocron Brazier
    const altar = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.4, 1.8, 8), darkStone);
    altar.position.y = 1.6;
    const brazierRing = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.12, 8, 28).rotateX(Math.PI * 0.5), glowCyan);
    brazierRing.position.y = 2.6;
    g.add(altar, brazierRing);

    // Slumped Defective B1 Battle Droid (Mace salvages its metallic right arm!)
    this.b1SalvageProp = new DroidEnemySkin('b1', true, isMobile);
    this.b1SalvageProp.group.position.set(0, 1.4, 6.2);
    g.add(this.b1SalvageProp.group);

    this.b1SalvageBeacon = new THREE.Mesh(
      new THREE.RingGeometry(1.4, 1.75, 24).rotateX(-Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: 0xffe478, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    );
    this.b1SalvageBeacon.position.set(0, 1.5, 6.2);
    g.add(this.b1SalvageBeacon);

    // Chiss Inquisitors Ambush Squad (hidden until B1 droid arm assembly triggers!)
    const sister = new TythonGroundUnit(
      this.game,
      'eleventh_sister',
      TYTHON_FIRST_TEMPLE_POS.clone().add(new THREE.Vector3(-8, 0, -10)),
      'Eleventh Sister',
      isMobile,
    );
    sister.setEnabled(false);
    sister.onPlayerParriedStrike = (perfect) => this.recordTutorialParry(perfect);
    this.group.add(sister.group);
    this.eleventhSister = sister;
    this.allUnits.push(sister);

    const brother = new TythonGroundUnit(
      this.game,
      'twelfth_brother',
      TYTHON_FIRST_TEMPLE_POS.clone().add(new THREE.Vector3(8, 0, -10)),
      'Twelfth Brother',
      isMobile,
    );
    brother.setEnabled(false);
    brother.onPlayerParriedStrike = (perfect) => this.recordTutorialParry(perfect);
    this.group.add(brother.group);
    this.twelfthBrother = brother;
    this.allUnits.push(brother);

    for (const [ox, oz] of [[-14, -6], [14, -6]]) {
      const sc = new TythonGroundUnit(
        this.game,
        'scout',
        TYTHON_FIRST_TEMPLE_POS.clone().add(new THREE.Vector3(ox, 0, oz)),
        'Inquisitorius Scout',
        isMobile,
      );
      sc.setEnabled(false);
      this.group.add(sc.group);
      this.firstTempleScouts.push(sc);
      this.allUnits.push(sc);
    }
  }

  private buildSithTemple(isMobile: boolean): void {
    const g = new THREE.Group();
    g.position.copy(TYTHON_SITH_TEMPLE_POS);
    this.group.add(g);

    const obsMat = new THREE.MeshStandardMaterial({ color: 0x18151d, roughness: 0.34, metalness: 0.58 });
    const trimRed = new THREE.MeshBasicMaterial({ color: 0xff2838 });

    // Stepped obsidian Sith ziggurat sanctuary + jagged spires
    const base = new THREE.Mesh(new THREE.BoxGeometry(36, 2.2, 36), obsMat);
    base.position.y = 1.1;
    g.add(base);

    for (let i = 0; i < 4; i++) {
      const sx = i < 2 ? -15 : 15;
      const sz = i % 2 === 0 ? -15 : 15;
      const obelisk = new THREE.Mesh(new THREE.ConeGeometry(2.8, 19, 4), obsMat);
      obelisk.position.set(sx, 10.5, sz);
      const vein = new THREE.Mesh(new THREE.BoxGeometry(0.28, 15, 0.28), trimRed);
      vein.position.set(sx, 8.5, sz);
      g.add(obelisk, vein);

      const bolt = new GlowingBolt(10, 0xff2a3c, 0.08, 0.36, 0xffd0d4);
      bolt.visible = true;
      this.group.add(bolt.group);
      this.sithConduits.push({
        bolt,
        pts: new Float32Array(11 * 3),
        a: TYTHON_SITH_TEMPLE_POS.clone().add(new THREE.Vector3(sx, 18.5, sz)),
        b: TYTHON_SITH_TEMPLE_POS.clone().add(new THREE.Vector3(0, 6.2, 0)),
      });
    }

    // Holotable projector with Grand Admiral Thrawn Hologram (Shadow Master fakeout!)
    const holoPedestal = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, 1.3, 12), obsMat);
    holoPedestal.position.y = 2.6;
    g.add(holoPedestal);

    this.thrawnHolo = new ThrawnSkin(true, isMobile);
    this.thrawnHolo.group.position.set(0, 3.3, 0);
    this.thrawnHolo.group.scale.setScalar(1.38);
    g.add(this.thrawnHolo.group);

    // Guarding B2 Super Battle Droids & Scout Troopers
    const guardDefs: [TythonUnitRole, number, number][] = [
      ['b2', -10, 11],
      ['b2', 10, 11],
      ['b2', 0, -11],
      ['scout', -14, 0],
      ['scout', 14, 0],
    ];
    for (const [role, ox, oz] of guardDefs) {
      const u = new TythonGroundUnit(
        this.game,
        role,
        TYTHON_SITH_TEMPLE_POS.clone().add(new THREE.Vector3(ox, 0, oz)),
        'Sith Temple Guard',
        isMobile,
      );
      this.group.add(u.group);
      this.sithGuards.push(u);
      this.allUnits.push(u);
    }
  }

  private buildWhillsTemple(): void {
    const g = new THREE.Group();
    g.position.copy(TYTHON_WHILLS_TEMPLE_POS);
    this.group.add(g);

    const marble = new THREE.MeshStandardMaterial({ color: 0x9ea8b2, roughness: 0.65, metalness: 0.14 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xe6be5c, roughness: 0.34, metalness: 0.72 });

    // Misty Whills stone dais & 3 grand arched gateways
    const floor = new THREE.Mesh(new THREE.CylinderGeometry(26, 29, 1.2, 20), marble);
    floor.position.y = 0.6;
    g.add(floor);

    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const arch = new THREE.Mesh(new THREE.TorusGeometry(9.5, 0.9, 8, 24, Math.PI), marble);
      arch.position.set(Math.cos(a) * 19, 1.0, Math.sin(a) * 19);
      arch.rotation.y = -a + Math.PI * 0.5;
      g.add(arch);
    }

    // 3 Force-Push Resonance Pillars (aligning all 3 unlocks the Whills Lorekeeper & Monolith coords!)
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
      const px = Math.cos(a) * 13.5;
      const pz = Math.sin(a) * 13.5;
      const pg = new THREE.Group();
      pg.position.set(px, 1.2, pz);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.4, 3.8, 8), marble);
      base.position.y = 1.9;
      const cMat = new THREE.MeshStandardMaterial({
        color: 0x5c7a98,
        emissive: 0x244260,
        emissiveIntensity: 0.55,
        roughness: 0.25,
        metalness: 0.35,
      });
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 0), cMat);
      crystal.position.y = 4.9;
      pg.add(base, crystal);
      g.add(pg);

      const worldPos = TYTHON_WHILLS_TEMPLE_POS.clone().add(new THREE.Vector3(px, 1.2, pz));
      this.whillsPillars.push({ group: pg, crystal, crystalMat: cMat, pos: worldPos, aligned: false });

      const bolt = new GlowingBolt(10, 0xffe078, 0.10, 0.42, 0xffffff);
      bolt.visible = false;
      this.group.add(bolt.group);
      this.whillsBeams.push({ bolt, pts: new Float32Array(11 * 3) });
    }

    // Central Lorekeeper Shrine & circling luminescent Force orbs
    const shrine = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.0, 2.2, 12), goldMat);
    shrine.position.y = 1.8;
    g.add(shrine);

    const orbMat = new THREE.MeshBasicMaterial({ color: 0xb0f4ff });
    for (let i = 0; i < 6; i++) {
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), orbMat);
      g.add(orb);
      this.whillsOrbs.push({ mesh: orb, angle: (i / 6) * Math.PI * 2, rad: 6 + (i % 2) * 3.5, height: 5.5 + (i % 3) * 2.2 });
    }
  }

  private buildMountainMonolith(isMobile: boolean): void {
    // Dramatic high-altitude Act IV Boss Arena crowning Tython's northern summit (r=34m carved obsidian altar ring!)
    // Uses ZERO added scene lights - modulates permanent scene-root fxLightA / fxLightB only!
    const g = new THREE.Group();
    g.position.copy(TYTHON_MONOLITH_POS);
    const obs = new THREE.MeshStandardMaterial({ color: 0x101118, roughness: 0.32, metalness: 0.62 });
    const darkStone = new THREE.MeshStandardMaterial({ color: 0x1c1a24, roughness: 0.62, metalness: 0.34 });
    this.monolithRuneMat = new THREE.MeshBasicMaterial({ color: 0xd8284e });
    const violetGlow = new THREE.MeshBasicMaterial({
      color: 0x9c48ff,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // 1. Carved r=34m obsidian altar ring floor + etched ritual sigil bands
    const arenaFloor = new THREE.Mesh(new THREE.CylinderGeometry(34, 37.5, 1.4, 36), darkStone);
    arenaFloor.position.y = 0;
    arenaFloor.receiveShadow = true;
    const outerSigil = new THREE.Mesh(
      new THREE.RingGeometry(31.2, 33.2, 48).rotateX(-Math.PI * 0.5),
      this.monolithRuneMat,
    );
    outerSigil.position.y = 0.74;
    const innerSigil = new THREE.Mesh(
      new THREE.RingGeometry(11.6, 12.6, 36).rotateX(-Math.PI * 0.5),
      violetGlow,
    );
    innerSigil.position.y = 0.74;
    g.add(arenaFloor, outerSigil, innerSigil);

    // Southern entrance causeway linking Monolith Approach (0, 148, -765) to the altar ring
    const causeway = new THREE.Mesh(new THREE.BoxGeometry(11, 1.4, 24), darkStone);
    causeway.position.set(0, 0, 44);
    causeway.receiveShadow = true;
    g.add(causeway);

    // Stepped obsidian throne stairs on north edge leading up to the towering Monolith slab
    for (let st = 0; st < 4; st++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(18 - st * 2, 0.9, 4.2), obs);
      step.position.set(0, 0.7 + st * 0.85, -14 - st * 2.4);
      g.add(step);
    }

    // 2. Towering 96m Obsidian Monolith Slab & Crown perched on the northern rim of the altar
    const monolithZ = -24;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(22, 96, 12), obs);
    slab.position.set(0, 44, monolithZ);
    const crown = new THREE.Mesh(new THREE.ConeGeometry(14, 24, 4), obs);
    crown.rotation.y = Math.PI * 0.25;
    crown.position.set(0, 104, monolithZ);
    const rune = new THREE.Mesh(new THREE.BoxGeometry(1.4, 72, 12.6), this.monolithRuneMat);
    rune.position.set(0, 46, monolithZ);
    this.monolithHalo = new THREE.Mesh(
      new THREE.TorusGeometry(24, 0.85, 8, 36).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color: 0x9c48ff,
        transparent: true,
        opacity: 0.48,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.monolithHalo.position.set(0, 82, monolithZ);
    g.add(slab, crown, rune, this.monolithHalo);

    // Ending sky beam & aurora halo (hidden until Final 3-Choice Whills Ending!)
    this.monolithEndingBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(3.2, 6.8, 280, 18, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x72f4ff,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.monolithEndingBeam.position.set(0, 140, monolithZ);
    this.monolithEndingBeam.visible = false;
    this.monolithEndingHalo = new THREE.Mesh(
      new THREE.TorusGeometry(32, 1.4, 10, 44).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color: 0xffe488,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.monolithEndingHalo.position.set(0, 16, 0);
    this.monolithEndingHalo.visible = false;
    g.add(this.monolithEndingBeam, this.monolithEndingHalo);

    // 3. 8 Floating Fractured Whills Obsidian Pillars orbiting the r=34m arena perimeter
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + Math.PI * 0.125;
      const rad = 35.5 + (i % 2) * 3.0;
      const pGroup = new THREE.Group();
      const baseH = 9 + (i % 3) * 4.5;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.65, baseH, 6), obs);
      const cap = new THREE.Mesh(new THREE.OctahedronGeometry(1.4, 0), this.monolithRuneMat);
      cap.position.y = baseH * 0.5 + 1.5;
      pGroup.add(col, cap);
      const floatY = 6.5 + (i % 3) * 2.2;
      pGroup.position.set(Math.cos(ang) * rad, floatY, Math.sin(ang) * rad);
      pGroup.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.08;
      g.add(pGroup);
      this.monolithFloatPillars.push({
        mesh: pGroup,
        baseY: floatY,
        phase: i * 0.85,
        speed: 1.1 + (i % 3) * 0.25,
      });
    }

    // 4. 3 Outer Lightning Spires feeding 3 crackling GlowingBolt conduits into the Monolith crown!
    const spireCoords: [number, number][] = [
      [-32, -8],
      [32, -8],
      [0, 32],
    ];
    for (const [sx, sz] of spireCoords) {
      const spire = new THREE.Mesh(new THREE.ConeGeometry(2.4, 24, 5), obs);
      spire.position.set(sx, 12, sz);
      const tip = new THREE.Mesh(new THREE.OctahedronGeometry(1.1, 0), this.monolithRuneMat);
      tip.position.set(sx, 24.5, sz);
      g.add(spire, tip);

      const bolt = new GlowingBolt(12, 0xff2c58, 0.12, 0.52, 0xffe4ec);
      bolt.visible = true;
      this.group.add(bolt.group);
      this.monolithConduits.push({
        bolt,
        pts: new Float32Array(13 * 3),
        a: TYTHON_MONOLITH_POS.clone().add(new THREE.Vector3(sx, 24.5, sz)),
        b: TYTHON_MONOLITH_POS.clone().add(new THREE.Vector3(0, 88, monolithZ)),
      });
    }

    // 5. Reveal Sith Lightning Bolt (blasts Thrawn from the Monolith crown!) & 2 Phase-2 Sweeping Sith Lightning Bolts
    this.monolithRevealBolt = new GlowingBolt(12, 0xff1c30, 0.22, 0.88, 0xffffff);
    this.monolithRevealBolt.visible = false;
    this.group.add(this.monolithRevealBolt.group);

    for (let i = 0; i < 2; i++) {
      const bolt = new GlowingBolt(12, 0xff1e38, 0.14, 0.58, 0xffd0da);
      bolt.visible = false;
      this.group.add(bolt.group);
      this.monolithSithLightning.push({ bolt, pts: new Float32Array(13 * 3) });
    }

    // 6. 3 Crimson-Lit Obsidian Force Shards suspended around the altar ring (Force PUSH / GRAB to shatter Phase 2 Barrier!)
    const shardMat = new THREE.MeshStandardMaterial({
      color: 0x16101c,
      emissive: 0xcc1830,
      emissiveIntensity: 0.95,
      roughness: 0.26,
      metalness: 0.52,
    });
    const shardRimMat = new THREE.MeshBasicMaterial({
      color: 0xff4662,
      wireframe: true,
      transparent: true,
      opacity: 0.55,
    });
    const shardOffsets: [number, number, number][] = [
      [-13.5, 2.8, 4.5],
      [13.5, 2.8, 4.5],
      [0, 2.8, 12.5],
    ];
    for (let i = 0; i < shardOffsets.length; i++) {
      const [ox, oy, oz] = shardOffsets[i];
      const shardMesh = new THREE.Mesh(new THREE.OctahedronGeometry(1.05, 0), shardMat);
      shardMesh.scale.set(0.85, 1.55, 0.85);
      const cage = new THREE.Mesh(new THREE.OctahedronGeometry(1.25, 0), shardRimMat);
      shardMesh.add(cage);
      const home = TYTHON_MONOLITH_POS.clone().add(new THREE.Vector3(ox, oy, oz));
      shardMesh.position.copy(home);
      shardMesh.visible = false;
      this.group.add(shardMesh);

      const fp: ForceProp = {
        mesh: shardMesh,
        pos: home.clone(),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        home: home.clone(),
        radius: 1.1,
        mass: 1.0,
        held: false,
        thrown: false,
        name: 'Obsidian Force Shard',
      };
      this.monolithShards.push({ prop: fp, home, active: false, respawnT: 0 });
      this.monolithForceProps.push(fp);
    }

    // 7. 2 AOTC Phase I Clone Perimeter Guards stationed at the Monolith Summit Approach
    const approachGuards: [number, number, number][] = [
      [-10.5, -756, Math.PI * 0.92],
      [10.5, -756, Math.PI * 1.08],
    ];
    for (let gi = 0; gi < approachGuards.length; gi++) {
      const [ax, az, ayaw] = approachGuards[gi];
      const ay = tythonHeight(ax, az);
      const cg = new CloneP1AotcSkin(isMobile, 2.5 + gi * 1.9);
      cg.group.position.set(ax, ay, az);
      cg.group.rotation.y = ayaw;
      this.group.add(cg.group);
      this.cloneGuards.push({ skin: cg, baseYaw: ayaw });
    }

    // 8. Grand Admiral Thrawn in person (white Grand Admiral uniform) awaiting before the Monolith!
    this.monolithThrawn = new ThrawnSkin(false, isMobile, true);
    this.monolithThrawnPos.copy(TYTHON_MONOLITH_POS).add(new THREE.Vector3(0, 0.7, -8));
    this.monolithThrawn.group.position.copy(this.monolithThrawnPos);
    this.monolithThrawn.group.visible = false;
    this.group.add(this.monolithThrawn.group);

    // 9. Darth Jar Jar Boss Unit (Mixamo rigged, hooded until reveal, registered into allUnits for For-Honor combat!)
    const boss = new DarthJarJarBossUnit(
      this.game,
      TYTHON_MONOLITH_POS.clone().add(new THREE.Vector3(0, 0.7, -14)),
      isMobile,
    );
    boss.onPhaseChanged = (_phase, barrierOn) => {
      if (barrierOn) {
        this.activateMonolithShards(true);
      } else {
        this.activateMonolithShards(false);
      }
    };
    boss.onBarrierShattered = () => {
      this.activateMonolithShards(false);
    };
    boss.onDefeated = () => {
      this.activateMonolithShards(false);
      this.act4Stage = 'monolith_final_choice';
      this.act4PhaseT = 0;
      if (!this.act4FinalDialogueOpened) {
        this.openAct4FinalWhillsDialogue();
      }
    };
    this.group.add(boss.group);
    this.darthJarJar = boss;
    this.allUnits.push(boss);

    this.group.add(g);
  }

  private buildImperialTowns(isMobile: boolean): void {
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x7a766e, roughness: 0.8, metalness: 0.12 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x424a56, roughness: 0.6, metalness: 0.4 });
    const impRedMat = new THREE.MeshBasicMaterial({ color: 0xff2834 });
    const rebBlueMat = new THREE.MeshBasicMaterial({ color: 0x4ae0ff });

    for (let idx = 0; idx < TYTHON_TOWN_SPECS.length; idx++) {
      const spec = TYTHON_TOWN_SPECS[idx];
      const tg = new THREE.Group();
      tg.position.copy(spec.pos);
      this.group.add(tg);

      // Town buildings tailored per outpost
      for (let b = 0; b < 5; b++) {
        const a = (b / 5) * Math.PI * 2 + 0.4;
        const r = 22 + (b % 2) * 8;
        const w = 9 + (b % 3) * 3;
        const h = 4.5 + (b % 2) * 2.8;
        const d = 8 + (b % 2) * 3;
        const house = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
        house.position.set(Math.cos(a) * r, h * 0.5, Math.sin(a) * r);
        house.rotation.y = -a;
        const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 0.7, d + 0.6), roofMat);
        roof.position.y = h * 0.5 + 0.35;
        house.add(roof);
        tg.add(house);
      }

      // Central flag pole & liberation beacon
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 14, 8), roofMat);
      pole.position.y = 7;
      const impBanner = new THREE.Mesh(new THREE.BoxGeometry(3.2, 4.4, 0.14), impRedMat);
      impBanner.position.set(1.7, 11.2, 0);
      const rebBanner = new THREE.Mesh(new THREE.BoxGeometry(3.2, 4.4, 0.14), rebBlueMat);
      rebBanner.position.set(1.7, 11.2, 0);
      rebBanner.visible = false;
      const beaconBeam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.8, 2.2, 95, 12, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xff3844,
          transparent: true,
          opacity: 0.16,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      beaconBeam.position.y = 48;
      tg.add(pole, impBanner, rebBanner, beaconBeam);

      // Garrison squad: mix of Scout Troopers, B1 and B2 Battle Droids
      const roles: TythonUnitRole[] =
        idx === 0
          ? ['scout', 'scout', 'b1', 'b1', 'b2']
          : idx === 1
            ? ['scout', 'b1', 'b2', 'b2', 'scout']
            : ['scout', 'scout', 'b2', 'b2', 'b1'];
      const units: TythonGroundUnit[] = [];
      for (let u = 0; u < roles.length; u++) {
        const ua = (u / roles.length) * Math.PI * 2;
        const ur = 10 + (u % 2) * 6;
        const upos = spec.pos.clone().add(new THREE.Vector3(Math.cos(ua) * ur, 0, Math.sin(ua) * ur));
        const unit = new TythonGroundUnit(this.game, roles[u], upos, `${spec.name} Garrison`, isMobile);
        unit.onDefeated = () => this.checkTownLiberation(idx);
        this.group.add(unit.group);
        units.push(unit);
        this.allUnits.push(unit);
      }

      this.towns.push({
        id: spec.id,
        name: spec.name,
        pos: spec.pos.clone(),
        liberated: false,
        units,
        impBanner,
        rebBanner,
        beaconBeam,
      });
    }
  }

  private buildTiePatrols(): void {
    // 2 Squadrons of 4 Imperial TIE Fighters patrolling Tython's skies & bays
    for (let sq = 0; sq < 2; sq++) {
      for (let slot = 0; slot < 4; slot++) {
        const built = buildFotgFighterMesh('tie_fighter', true) ?? buildRogueLiteFighterMesh('tie_fighter');
        const g = built.model;
        this.group.add(g);
        this.tieUnits.push({
          group: g,
          pos: new THREE.Vector3(0, 75, 0),
          vel: new THREE.Vector3(0, 0, 1),
          fwd: new THREE.Vector3(0, 0, 1),
          squad: sq,
          slot,
          hp: 42,
          maxHp: 42,
          alive: true,
          respawnT: 0,
          fireCD: 2.0 + slot * 0.4,
          flybyCD: 0,
          sprayAcc: 0,
        });
      }
    }
  }

  private buildPodraceCircuit(): void {
    // Park a dedicated playable Anakin Podracer at Tython's Podrace Start Gantry
    this.tythonPodracer = new Podracer(
      this.game,
      TYTHON_PODRACE_START.x,
      TYTHON_PODRACE_START.z,
      Math.atan2(215 - 120, 375 - 330),
    );
    this.tythonPodracer.group.visible = false;
    this.game.hovers.push(this.tythonPodracer);

    // 14 Glowing Podrace Checkpoint Arches + 4 Emerald Boost Pads
    for (let i = 0; i < PODRACE_GATES.length; i++) {
      const [gx, gz] = PODRACE_GATES[i];
      const [nx, nz] = PODRACE_GATES[(i + 1) % PODRACE_GATES.length];
      const gy = Math.max(TYTHON_WATER_Y + 2, tythonHeight(gx, gz));
      const yaw = Math.atan2(nx - gx, nz - gz);

      const mat = new THREE.MeshBasicMaterial({
        color: i === 0 ? 0xffd250 : 0x58e4ff,
        transparent: true,
        opacity: i === 0 ? 0.85 : 0.45,
        blending: THREE.AdditiveBlending,
      });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(11, 0.55, 8, 28, Math.PI), mat);
      ring.position.set(gx, gy + 0.5, gz);
      ring.rotation.y = yaw;
      this.group.add(ring);

      this.podraceGateMeshes.push({ pos: new THREE.Vector3(gx, gy, gz), ring, mat });

      if (i % 3 === 1) {
        const pad = new THREE.Mesh(
          new THREE.BoxGeometry(8.5, 0.25, 14),
          new THREE.MeshBasicMaterial({ color: 0x42ff94, transparent: true, opacity: 0.72 }),
        );
        pad.position.set(gx, gy + 0.3, gz);
        pad.rotation.y = yaw;
        this.group.add(pad);
        this.boostPads.push(new THREE.Vector3(gx, gy, gz));
      }
    }
  }

  private buildAtAtBossArena(): void {
    // Sea boulders along Western Basalt Cliffs for tactical cover against AT-AT chin-blasters!
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x3b404a, roughness: 0.86, metalness: 0.1 });
    const boulderOffsets: [number, number, number][] = [
      [18, 12, 3.6],
      [28, -10, 4.2],
      [10, -24, 3.8],
      [34, 24, 4.0],
      [-8, 28, 4.4],
      [44, 4, 3.4],
    ];
    for (const [ox, oz, rad] of boulderOffsets) {
      const bx = TYTHON_ATAT_CLIFF_POS.x + ox;
      const bz = TYTHON_ATAT_CLIFF_POS.z + oz;
      const by = tythonHeight(bx, bz);
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(rad, 1), rockMat);
      rock.scale.set(1.2, 0.85, 1.0);
      rock.position.set(bx, by + rad * 0.45, bz);
      rock.castShadow = !this.game.input.isMobile;
      rock.receiveShadow = true;
      this.group.add(rock);
    }

    // Massive Imperial AT-AT Walker (`assets/fotg/atat.glb` normalized cleanly to 22.5m tall, feet at Y=0)
    this.atatGroup.add(this.atatPivot);
    const fotgAtAt = cloneFotgModel('atat');
    if (fotgAtAt) {
      const box = new THREE.Box3().setFromObject(fotgAtAt);
      const sz = box.getSize(new THREE.Vector3());
      const scale = 22.5 / Math.max(1, sz.y);
      fotgAtAt.scale.setScalar(scale);
      const cx = (box.min.x + box.max.x) * 0.5;
      const cz = (box.min.z + box.max.z) * 0.5;
      fotgAtAt.position.set(-cx * scale, -box.min.y * scale, -cz * scale);
      this.atatPivot.add(fotgAtAt);
    } else {
      // Crisp procedural AT-AT fallback
      const hullMat = new THREE.MeshStandardMaterial({ color: 0x8e96a0, roughness: 0.52, metalness: 0.5 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(6.8, 6.2, 14.5), hullMat);
      body.position.set(0, 15.5, 0);
      const head = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.6, 5.2), hullMat);
      head.position.set(0, 14.8, 10.2);
      this.atatPivot.add(body, head);
      for (const [lx, lz] of [[-3.1, 5.2], [3.1, 5.2], [-3.1, -5.2], [3.1, -5.2]]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(1.4, 13.5, 1.8), hullMat);
        leg.position.set(lx, 6.75, lz);
        this.atatPivot.add(leg);
      }
    }

    // Glowing target rings highlighting front knee actuators during Phase 1!
    const kneeMat = new THREE.MeshBasicMaterial({
      color: 0xffaa38,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
    });
    this.atatKneeBeaconL = new THREE.Mesh(new THREE.TorusGeometry(2.0, 0.22, 8, 22), kneeMat);
    this.atatKneeBeaconL.position.set(-3.2, 5.4, 5.2);
    this.atatKneeBeaconR = new THREE.Mesh(new THREE.TorusGeometry(2.0, 0.22, 8, 22), kneeMat);
    this.atatKneeBeaconR.position.set(3.2, 5.4, 5.2);
    this.atatPivot.add(this.atatKneeBeaconL, this.atatKneeBeaconR);

    // Phase 2 Force-Unleashed Force Grab beams & shockwave ring
    for (let i = 0; i < 3; i++) {
      const bolt = new GlowingBolt(12, i === 0 ? 0xeef8ff : 0x62e8ff, 0.14, 0.65, 0xffffff);
      bolt.visible = false;
      this.group.add(bolt.group);
      this.atatForceBolts.push({ bolt, pts: new Float32Array(13 * 3) });
    }
    this.atatForceRing = new THREE.Mesh(
      new THREE.TorusGeometry(3.5, 0.28, 8, 32).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color: 0x90f0ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.atatForceRing.visible = false;
    this.group.add(this.atatForceRing);

    // Stormy coastal rain streaks around AT-AT boss arena
    const rainPos = new Float32Array(320 * 6);
    for (let i = 0; i < 320; i++) {
      this.atatRainOffsets[i * 3] = (this.rnd() - 0.5) * 76;
      this.atatRainOffsets[i * 3 + 1] = (this.rnd() - 0.5) * 38;
      this.atatRainOffsets[i * 3 + 2] = (this.rnd() - 0.5) * 76;
    }
    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
    this.atatStormRain = new THREE.LineSegments(
      rGeo,
      new THREE.LineBasicMaterial({ color: 0x9ac8eb, transparent: true, opacity: 0.42 }),
    );
    this.atatStormRain.frustumCulled = false;
    this.atatStormRain.visible = false;
    this.group.add(this.atatStormRain);

    this.atatGroup.visible = false;
    this.group.add(this.atatGroup);
  }

  private buildWildlife(): void {
    const birdAnchors = [
      TYTHON_BASE_POS.clone().add(new THREE.Vector3(0, 12, 65)),
      TYTHON_FIRST_TEMPLE_POS.clone(),
      TYTHON_WHILLS_TEMPLE_POS.clone(),
      TYTHON_ATAT_CLIFF_POS.clone(),
      new THREE.Vector3(240, 22, 160),
    ];
    this.birds = new TythonBirdFlock(this.game.input.isMobile ? 12 : 22, birdAnchors, () => this.rnd());
    this.group.add(this.birds.group);

    const stagSpawns = [
      new THREE.Vector3(-120, 0, 260),
      new THREE.Vector3(-145, 0, 235),
      new THREE.Vector3(-210, 0, 80),
      new THREE.Vector3(-185, 0, 45),
      new THREE.Vector3(95, 0, 180),
      new THREE.Vector3(120, 0, 155),
      new THREE.Vector3(-80, 0, -60),
      new THREE.Vector3(-55, 0, -90),
      new THREE.Vector3(-260, 0, -140),
      new THREE.Vector3(-290, 0, -170),
      new THREE.Vector3(220, 0, 60),
      new THREE.Vector3(250, 0, 25),
    ];
    this.stags = new TythonStagHerd(stagSpawns, tythonHeight, () => this.rnd());
    this.group.add(this.stags.group);
  }

  // ---------------------------------------------------------------------------
  // State Synchronization & Rebel Base Expansion
  // ---------------------------------------------------------------------------
  private syncWorldFromProgress(): void {
    // First Temple
    if (this.progress.firstTempleDone) {
      this.firstTempleStage = 'done';
      if (this.b1SalvageProp) this.b1SalvageProp.group.visible = false;
      this.b1SalvageBeacon.visible = false;
      this.eleventhSister?.setEnabled(false);
      this.twelfthBrother?.setEnabled(false);
      for (const sc of this.firstTempleScouts) sc.setEnabled(false);
    } else {
      this.firstTempleStage = 'salvage';
      if (this.b1SalvageProp) this.b1SalvageProp.group.visible = true;
      this.b1SalvageBeacon.visible = true;
      this.eleventhSister?.reset();
      this.eleventhSister?.setEnabled(false);
      this.twelfthBrother?.reset();
      this.twelfthBrother?.setEnabled(false);
      for (const sc of this.firstTempleScouts) {
        sc.reset();
        sc.setEnabled(false);
      }
    }

    // Sith Temple
    this.sithHoloTriggered = this.progress.sithTempleDone;
    for (const g of this.sithGuards) {
      if (this.progress.sithTempleDone) {
        g.alive = false;
        g.setEnabled(false);
      } else {
        g.reset();
        g.setEnabled(true);
      }
    }

    // Whills Temple
    this.whillsDialogueOpened = this.progress.whillsTempleDone;
    for (let i = 0; i < this.whillsPillars.length; i++) {
      const pl = this.whillsPillars[i];
      pl.aligned = this.progress.whillsTempleDone;
      pl.crystalMat.color.setHex(pl.aligned ? 0xffe47a : 0x5c7a98);
      pl.crystalMat.emissive.setHex(pl.aligned ? 0xffb838 : 0x244260);
      this.whillsBeams[i].bolt.visible = pl.aligned;
    }

    // 3 Towns
    for (let i = 0; i < this.towns.length; i++) {
      const t = this.towns[i];
      t.liberated = this.progress.townsLiberated[i];
      t.impBanner.visible = !t.liberated;
      t.rebBanner.visible = t.liberated;
      (t.beaconBeam.material as THREE.MeshBasicMaterial).color.setHex(t.liberated ? 0x4ae6ff : 0xff3844);
      for (const u of t.units) {
        if (t.liberated) {
          u.alive = false;
          u.setEnabled(false);
        } else {
          u.reset();
          u.setEnabled(true);
        }
      }
    }

    // AT-AT Boss
    if (this.progress.atatDefeated) {
      this.atatState = 'defeated';
      this.atatGroup.visible = true;
      const ax = TYTHON_ATAT_CLIFF_POS.x - 18;
      const az = TYTHON_ATAT_CLIFF_POS.z;
      const ay = Math.max(tythonHeight(ax, az), TYTHON_WATER_Y - 1.5) + 4.4;
      this.atatPos.set(ax, ay, az);
      this.atatGroup.position.copy(this.atatPos);
      this.atatGroup.rotation.set(0, this.atatYaw, 0);
      this.atatPivot.rotation.set(0, 0, 1.48);
      this.atatKneeBeaconL.visible = false;
      this.atatKneeBeaconR.visible = false;
    } else {
      this.atatState = 'dormant';
      this.atatGroup.visible = false;
    }

    // Act IV Mountain Monolith Finale state
    this.act4PhaseT = 0;
    this.act4RevealMusicTriggered = false;
    this.act4ThrawnBlasted = false;
    this.act4ThrawnDialogueOpened = false;
    this.act4FinalDialogueOpened = false;
    this.act4EpilogueCompleteFired = false;
    this.monolithRevealBolt.visible = false;
    for (const sl of this.monolithSithLightning) sl.bolt.visible = false;
    this.activateMonolithShards(false);
    this.darthJarJar?.hide();

    if (this.progress.act4Completed) {
      this.act4Stage = 'done';
      if (this.monolithThrawn) this.monolithThrawn.group.visible = false;
      this.applyMonolithEndingVisuals(this.progress.act4Ending ?? 'light');
    } else {
      this.act4Stage = 'idle';
      this.monolithEndingBeam.visible = false;
      this.monolithEndingHalo.visible = false;
      this.monolithRuneMat.color.setHex(0xd8284e);
      if (this.monolithThrawn) {
        this.monolithThrawnPos.copy(TYTHON_MONOLITH_POS).add(new THREE.Vector3(0, 0.7, -8));
        this.monolithThrawnVel.set(0, 0, 0);
        this.monolithThrawnState = 'idle';
        this.monolithThrawn.group.position.copy(this.monolithThrawnPos);
        this.monolithThrawn.group.rotation.set(0, 0, 0);
        this.monolithThrawn.group.visible = true;
      }
    }
  }

  private syncRebelBaseTiers(): void {
    const tier = this.getRebelBaseTier();
    for (let i = 0; i < this.baseTierGroups.length; i++) {
      this.baseTierGroups[i].visible = i <= tier;
    }
    for (const bs of this.baseShips) {
      const unlocked = bs.tier <= tier;
      bs.ship.group.visible = unlocked;
      if (unlocked && !bs.ship.occupied && bs.ship.state !== 'flying') {
        bs.ship.hull = bs.ship.spec.maxHull;
        bs.ship.shields = bs.ship.spec.maxShields;
        bs.ship.placeLanded(bs.padPos.x, bs.padPos.z, bs.yaw, bs.padPos.y + 8);
      }
    }
  }

  private announceRebelBaseUpgrade(): void {
    const tier = this.getRebelBaseTier();
    this.syncRebelBaseTiers();
    const spec = REBEL_BASE_FLEET[tier];
    if (spec && tier > 0) {
      this.game.hud.toast(`REBEL BASE TIER ${tier}/7: ${spec.label} landed at Tython Base!`, '#70f2ff');
    }
  }

  // ---------------------------------------------------------------------------
  // Combat, Force Push & Deflect Hooks
  // ---------------------------------------------------------------------------
  onPlayerDeflectedBolt(_perfect: boolean): void {
    if (!this.active) return;
    if (this.firstTempleStage === 'tutorial') {
      this.tutorialDeflects++;
      this.game.hud.toast(`Blaster Deflected (${Math.min(2, this.tutorialDeflects)}/2)!`, '#70f2ff');
      this.checkTutorialGraduation();
    }
  }

  private recordTutorialParry(perfect: boolean): void {
    if (this.firstTempleStage !== 'tutorial') return;
    this.tutorialParries++;
    this.game.hud.toast(
      `${perfect ? 'Timed Parry' : 'Guard Block'} (${Math.min(2, this.tutorialParries)}/2)!`,
      '#90f8ff',
    );
    this.checkTutorialGraduation();
  }

  private checkTutorialGraduation(): void {
    if (this.firstTempleStage !== 'tutorial') return;
    if (this.tutorialDeflects >= 2 && this.tutorialParries >= 2) {
      this.firstTempleStage = 'duel';
      if (this.eleventhSister) this.eleventhSister.tutorialHoldBack = false;
      if (this.twelfthBrother) this.twelfthBrother.tutorialHoldBack = false;
      for (const sc of this.firstTempleScouts) sc.tutorialHoldBack = false;
      this.game.audio.dialogueChime('light');
      this.game.hud.toast('PARRY & DEFLECT MASTERED! Defeat the Chiss Inquisitors!', '#ffe078');
    }
  }

  handlePlayerForcePush(origin: THREE.Vector3, dir: THREE.Vector3): void {
    if (!this.active) return;

    // 1. Whills Sanctuary Temple: Force Push aligns the 3 Resonance Pillars!
    if (!this.progress.whillsTempleDone && origin.distanceTo(TYTHON_WHILLS_TEMPLE_POS) < 55) {
      for (let i = 0; i < this.whillsPillars.length; i++) {
        const pl = this.whillsPillars[i];
        if (pl.aligned) continue;
        _v1.copy(pl.pos).sub(origin);
        const dist = _v1.length();
        if (dist < 22 && _v1.normalize().dot(dir) > 0.35) {
          pl.aligned = true;
          pl.crystalMat.color.setHex(0xffe47a);
          pl.crystalMat.emissive.setHex(0xffb838);
          this.whillsBeams[i].bolt.visible = true;
          this.game.fx.burst(pl.pos.clone().add(new THREE.Vector3(0, 4.8, 0)), 0xffe478, 38, 12, { life: 0.65 });
          this.game.audio.dialogueChime('light');
          const count = this.whillsPillars.filter((x) => x.aligned).length;
          this.game.hud.toast(`Whills Resonance Pillar Aligned (${count}/3)!`, '#ffe478');
          if (count >= 3 && !this.whillsDialogueOpened) {
            this.openWhillsSanctuaryDialogue();
          }
        }
      }
    }

    // 2. AT-AT Boss Phase 1: Force Push slams the AT-AT's front knee actuators!
    if (this.atatState === 'phase1_combat') {
      _v1.copy(this.atatPos).sub(origin);
      const dist = _v1.length();
      if (dist < 32 && _v1.normalize().dot(dir) > 0.35) {
        this.damageAtAtKnees(38, this.atatPos.clone().add(new THREE.Vector3(0, 5.5, 0)));
      }
    }

    // 3. Act IV Phase 2: Force Push hurls suspended Obsidian Force Shards directly into Darth Jar Jar's Barrier!
    if (this.act4Stage === 'monolith_jarjar_duel' && this.darthJarJar?.barrierActive) {
      for (const sh of this.monolithShards) {
        if (!sh.active || sh.prop.held) continue;
        _v1.copy(sh.prop.pos).sub(origin);
        const dist = _v1.length();
        if (dist < 24 && _v1.normalize().dot(dir) > 0.32) {
          const toBoss = _v2.copy(this.darthJarJar.pos).add(new THREE.Vector3(0, 1.5, 0)).sub(sh.prop.pos).normalize();
          sh.prop.vel.copy(toBoss).multiplyScalar(32);
          sh.prop.thrown = true;
          this.game.fx.burst(sh.prop.pos, 0x80f0ff, 22, 9, { life: 0.38 });
          this.game.hud.toast('Obsidian Shard hurled toward Darth Jar Jar!', '#80f4ff');
        }
      }
    }
  }

  getEnemyTargets(): { pos: THREE.Vector3; alive: boolean }[] {
    if (!this.active) return [];
    const out: { pos: THREE.Vector3; alive: boolean }[] = [];
    const inShip = this.game.player.mode === 'ship';
    if (inShip) {
      for (const t of this.tieUnits) {
        if (t.alive) out.push({ pos: t.pos, alive: true });
      }
    }
    if (this.atatState === 'phase1_combat') {
      out.push({ pos: this.atatPos.clone().add(new THREE.Vector3(0, 12, 0)), alive: true });
    }
    for (const u of this.allUnits) {
      if (u.enabled && u.alive) out.push({ pos: u.pos, alive: true });
    }
    return out;
  }

  bestTarget(pos: THREE.Vector3, fwd: THREE.Vector3, range: number, maxAngle: number): LockableTarget | null {
    if (!this.active || this.game.player.mode !== 'ship') return null;
    let best: LockableTarget | null = null;
    let bestA = maxAngle;
    for (const t of this.tieUnits) {
      if (!t.alive) continue;
      _v1.copy(t.pos).sub(pos);
      const d = _v1.length();
      if (d > range || d < 4) continue;
      const a = fwd.angleTo(_v1.divideScalar(d));
      if (a < bestA) {
        bestA = a;
        best = { pos: t.pos, vel: t.vel, alive: true };
      }
    }
    if (this.atatState === 'phase1_combat') {
      const atPos = this.atatPos.clone().add(new THREE.Vector3(0, 11, 0));
      _v1.copy(atPos).sub(pos);
      const d = _v1.length();
      if (d <= range && d > 8) {
        const a = fwd.angleTo(_v1.divideScalar(d));
        if (a < bestA) {
          bestA = a;
          best = { pos: atPos, vel: new THREE.Vector3(), alive: true, isCapitalPart: true };
        }
      }
    }
    return best;
  }

  checkBoltHit(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (!this.active) return false;

    // 1. Airborne TIE Patrol Fighters (hit by starfighter weapons)
    for (const t of this.tieUnits) {
      if (!t.alive) continue;
      const hitR = b.kind === 'missile' ? 11 : 6.8;
      if (distPointSeg3(t.pos, from, to).d < hitR) {
        t.hp -= b.damage * (b.kind === 'missile' ? 2.5 : 1.3);
        this.game.fx.burst(to, 0x72ff96, 12, 8, { life: 0.3, gravity: 0 });
        if (t.hp <= 0) {
          t.alive = false;
          t.group.visible = false;
          t.respawnT = 18;
          this.game.fx.burst(t.pos, 0xff8028, 46, 18, { life: 0.72, gravity: 0 });
          this.game.debris.burst(t.pos, 5, 1.0, 36);
          this.game.audio.spaceExplosion(0.9, t.pos);
          this.game.hud.toast('Imperial TIE Patrol Destroyed!', '#80f0ff');
        }
        return true;
      }
    }

    // 2. AT-AT Boss knees/hull (hit by deflected bolts OR starfighter strafing)
    if (this.atatState === 'phase1_combat') {
      const center = _v1.copy(this.atatPos).add(new THREE.Vector3(0, 9.5, 0));
      if (distPointSeg3(center, from, to).d < 11.5) {
        this.damageAtAtKnees(b.deflected ? 22 : b.damage * 0.65, to);
        return true;
      }
    }

    // 3. Act IV Darth Jar Jar Boss: deflected crimson Sith bolts crack his Phase 2 Barrier!
    if (this.act4Stage === 'monolith_jarjar_duel' && this.darthJarJar?.alive && b.team === 'player') {
      const bCenter = _v1.copy(this.darthJarJar.pos).add(new THREE.Vector3(0, 1.35, 0));
      const hitR = this.darthJarJar.barrierActive ? 2.85 : 1.45;
      if (distPointSeg3(bCenter, from, to).d < hitR) {
        if (this.darthJarJar.barrierActive) {
          this.darthJarJar.hitBarrier(b.deflected ? 36 : 24, to);
        } else {
          this.darthJarJar.damage(b.deflected ? 28 : b.damage, from);
        }
        return true;
      }
    }

    return false;
  }

  private damageAtAtKnees(dmg: number, hitPos: THREE.Vector3): void {
    if (this.atatState !== 'phase1_combat') return;
    this.atatKneeHp = Math.max(0, this.atatKneeHp - dmg);
    this.game.fx.burst(hitPos, 0xffb042, 26, 10, { life: 0.45 });
    this.game.audio.clash(hitPos);
    this.game.cam.shake(0.32);

    if (this.atatKneeHp <= 0) {
      // Stagger AT-AT at the cliff precipice -> Phase 2 Force Grab Struggle!
      this.atatState = 'phase2_grab';
      this.atatStrugglePct = 0;
      this.atatKneeBeaconL.visible = false;
      this.atatKneeBeaconR.visible = false;
      this.game.fx.burst(this.atatPos.clone().add(new THREE.Vector3(0, 6, 0)), 0xff8428, 65, 16, { life: 0.85 });
      this.game.audio.spaceExplosion(1.1, this.atatPos);
      this.game.cam.shake(0.65);
      this.game.hud.toast('KNEE ACTUATORS SHATTERED! HOLD F / RMB (FORCE GRAB) TO TOPPLE THE AT-AT!', '#80f4ff');
    } else {
      this.game.hud.toast(`AT-AT Knee Integrity: ${Math.round(this.atatKneeHp)}%`, '#ffb860');
    }
  }

  // ---------------------------------------------------------------------------
  // Prompts & Objectives
  // ---------------------------------------------------------------------------
  getCustomInteractPrompt(): string {
    if (!this.active) return '';
    const p = this.game.player;
    const gp = this.game.input.usingGamepad;
    const btn = gp ? 'Y' : 'F';

    if (p.mode === 'foot') {
      // Mace's Cliffside Home Lightsaber Workbench
      if (p.pos.distanceTo(TYTHON_WORKBENCH_POS) < 4.8) {
        return `[<b>${btn}</b>] Fallen-Order Lightsaber Workbench`;
      }
      // First Temple Slumped B1 Battle Droid
      if (this.firstTempleStage === 'salvage') {
        const b1World = TYTHON_FIRST_TEMPLE_POS.clone().add(new THREE.Vector3(0, 1.4, 6.2));
        if (p.pos.distanceTo(b1World) < 6.2) {
          return `Press <b>${btn}</b> - Salvage B1 Battle Droid Arm &amp; Don Samurai-Jedi Armor`;
        }
      }
      // Ancient Sith Temple Thrawn Hologram
      if (!this.progress.sithTempleDone && p.pos.distanceTo(TYTHON_SITH_TEMPLE_POS) < 9.5) {
        return `Press <b>${btn}</b> - Inspect Grand Admiral Thrawn Hologram Transmission`;
      }
      // AT-AT Boss Phase 2: Force-Unleashed Force Grab Struggle!
      if (this.atatState === 'phase2_grab' && p.pos.distanceTo(this.atatPos) < 60) {
        const pct = Math.round(this.atatStrugglePct);
        return `HOLD <b>${gp ? 'R2 / L2 / Y' : 'F / RMB'}</b> (FORCE GRAB) - Topple AT-AT Over the Cliff! (<b>${pct}%</b>)`;
      }
    }
    return '';
  }

  getObjective(): {
    stageTag: string;
    title: string;
    detail: string;
    progressLabel?: string;
    progressPct?: number;
    waypoint: THREE.Vector3 | null;
    waypointLabel?: string;
    completed: boolean;
  } {
    const tier = this.getRebelBaseTier();
    const townsDone = this.towns.filter((t) => t.liberated).length;

    // Act IV Monolith Summit Finale objectives
    if (this.act4Stage === 'monolith_thrawn_fakeout') {
      return {
        stageTag: 'ACT IV // TYTHON SUMMIT MONOLITH',
        title: 'Confront Grand Admiral Thrawn',
        detail: 'Before the obsidian Monolith stands Grand Admiral Thrawn, claiming command of the Empire and the Whills nexus.',
        waypoint: null,
        completed: false,
      };
    }
    if (this.act4Stage === 'monolith_jarjar_reveal') {
      return {
        stageTag: 'ACT IV // THE SHADOW MASTER',
        title: 'Darth Jar Jar Revealed',
        detail: 'Crimson Sith lightning blasts Thrawn aside as the true Master of the Emperor descends the Monolith steps!',
        waypoint: null,
        completed: false,
      };
    }
    if (this.act4Stage === 'monolith_jarjar_duel' && this.darthJarJar) {
      const hpPct = Math.round(clamp((this.darthJarJar.hp / this.darthJarJar.maxHp) * 100, 0, 100));
      if (this.darthJarJar.barrierActive) {
        return {
          stageTag: 'ACT IV BOSS // PHASE 2 - OBSIDIAN BARRIER',
          title: `Shatter Darth Jar Jar's Force Barrier (${Math.round(this.darthJarJar.barrierHp)}%)`,
          detail: 'Use Force PUSH (Q/E -> F) or Force GRAB on the 3 crimson Obsidian Shards - or deflect his Sith Lightning bolts - to shatter the barrier!',
          progressLabel: 'DARTH JAR JAR',
          progressPct: hpPct,
          waypoint: this.darthJarJar.pos.clone().add(new THREE.Vector3(0, 2.8, 0)),
          waypointLabel: 'DARTH JAR JAR',
          completed: false,
        };
      }
      const pTag =
        this.darthJarJar.bossPhase === 3
          ? 'ACT IV BOSS // PHASE 3 - SHATTERPOINT CLIMAX'
          : 'ACT IV BOSS // PHASE 1 - DRUNKEN-MASTER SITH';
      const pDetail =
        this.darthJarJar.bossPhase === 3
          ? 'Dodge or timed-parry his unblockable heavy strikes and finish the Shadow Master with Vaapad Form VII!'
          : 'Read his deceptive For-Honor guard switches, parry his double-bladed crimson staff, and dodge his Force Leap slams!';
      return {
        stageTag: pTag,
        title: 'Defeat Darth Jar Jar - Shadow of the Whills',
        detail: pDetail,
        progressLabel: 'DARTH JAR JAR',
        progressPct: hpPct,
        waypoint: this.darthJarJar.pos.clone().add(new THREE.Vector3(0, 2.8, 0)),
        waypointLabel: 'DARTH JAR JAR',
        completed: false,
      };
    }
    if (this.act4Stage === 'monolith_final_choice') {
      return {
        stageTag: 'ACT IV // FATE OF THE WHILLS',
        title: 'Decide the Fate of the Tython Monolith',
        detail: 'Darth Jar Jar kneels defeated at the altar. Choose the destiny of the Force across the Unknown Regions.',
        waypoint: null,
        completed: false,
      };
    }
    if (this.act4Stage === 'monolith_epilogue') {
      return {
        stageTag: 'CAMPAIGN COMPLETE // MASTER OF THE WHILLS',
        title: 'Balance Restored on Planet Tython',
        detail: 'The Monolith sky clears above Tython as the Jedi legacy endures across the galaxy.',
        waypoint: null,
        completed: true,
      };
    }

    if (this.atatState === 'phase1_combat') {
      return {
        stageTag: 'ACT III BOSS // STORMY WESTERN CLIFFS',
        title: 'Imperial AT-AT Walker - Shatter Knee Actuators',
        detail: 'Take cover behind sea boulders, deflect bolts, and slash or Force Push (Q/E -> F) the glowing front knee joints!',
        progressLabel: 'AT-AT KNEE INTEGRITY',
        progressPct: Math.round(this.atatKneeHp),
        waypoint: this.atatPos.clone().add(new THREE.Vector3(0, 8, 0)),
        waypointLabel: 'AT-AT KNEE',
        completed: false,
      };
    }

    if (this.atatState === 'phase2_grab') {
      return {
        stageTag: 'ACT III BOSS // FORCE UNLEASHED GRAB',
        title: 'Rip the Staggered AT-AT Over the Cliff!',
        detail: 'Hold F, RMB, or R2 to channel Force Grab through your Battle-Droid arm and topple the AT-AT into the surf!',
        progressLabel: 'FORCE TOPPLE STRUGGLE',
        progressPct: Math.round(this.atatStrugglePct),
        waypoint: this.atatPos.clone().add(new THREE.Vector3(0, 12, 0)),
        waypointLabel: 'FORCE GRAB',
        completed: false,
      };
    }

    if (this.atatState === 'toppling') {
      return {
        stageTag: 'ACT III BOSS // WALKER FALLING',
        title: 'Imperial AT-AT Crashing into the Surf!',
        detail: 'The massive war machine tips sideways off Tython basalt cliffs!',
        waypoint: null,
        completed: false,
      };
    }

    if (this.firstTempleStage === 'tutorial') {
      return {
        stageTag: 'ACT III // FOR-HONOR COMBAT TUTORIAL',
        title: 'Master Block, Parry & Blaster Deflection',
        detail: `Hold RMB/L2 in matching Top/Left/Right guard: Deflect Blasters (${Math.min(2, this.tutorialDeflects)}/2) & Block/Parry Inquisitors (${Math.min(2, this.tutorialParries)}/2).`,
        progressLabel: 'TUTORIAL MASTERY',
        progressPct: Math.round(((Math.min(2, this.tutorialDeflects) + Math.min(2, this.tutorialParries)) / 4) * 100),
        waypoint: TYTHON_FIRST_TEMPLE_POS.clone().add(new THREE.Vector3(0, 3, 0)),
        waypointLabel: 'INQUISITORS',
        completed: false,
      };
    }

    if (this.firstTempleStage === 'duel') {
      return {
        stageTag: 'ACT III // CHISS INQUISITORS AMBUSH',
        title: 'Defeat Eleventh Sister & Twelfth Brother',
        detail: 'Wield your purified White Lightsaber Staff and Vaapad Form VII to drive back the Imperial Inquisitors!',
        waypoint: TYTHON_FIRST_TEMPLE_POS.clone().add(new THREE.Vector3(0, 3, 0)),
        waypointLabel: 'FIRST TEMPLE',
        completed: false,
      };
    }

    if (this.podraceActive) {
      const nextG = this.podraceGateMeshes[this.podraceGateIdx];
      return {
        stageTag: 'TYTHON PODRACE CIRCUIT',
        title: `Lap ${this.podraceLap + 1}/1 - Gate ${this.podraceGateIdx + 1}/${this.podraceGateMeshes.length} (${this.podraceTime.toFixed(1)}s)`,
        detail: 'Race through Tython canyon and coastline checkpoint arches! Hit emerald pads for boost!',
        progressLabel: 'COURSE PROGRESS',
        progressPct: Math.round((this.podraceGateIdx / this.podraceGateMeshes.length) * 100),
        waypoint: nextG ? nextG.pos.clone().add(new THREE.Vector3(0, 6, 0)) : null,
        waypointLabel: `GATE ${this.podraceGateIdx + 1}`,
        completed: false,
      };
    }

    if (this.freeRoamMode) {
      return {
        stageTag: 'TYTHON FREE ROAM // REBEL BASE TIER 7/7',
        title: 'Explore Planet Tython Freely',
        detail: `All 8 Rebel starfighters, Workbench, Podrace circuit, Whills Temples, 3 Imperial towns (${townsDone}/3 liberated) & patrols active.`,
        waypoint: null,
        completed: false,
      };
    }

    if (!this.progress.firstTempleDone) {
      return {
        stageTag: `ACT III // TYTHON (BASE TIER ${tier}/7)`,
        title: 'Visit the First Temple of Tython',
        detail: 'Walk or fly from Mace Cliffside Sanctuary west to the First Temple to forge your Battle-Droid arm & Samurai-Jedi armor.',
        waypoint: TYTHON_FIRST_TEMPLE_POS.clone().add(new THREE.Vector3(0, 8, 0)),
        waypointLabel: 'FIRST TEMPLE',
        completed: false,
      };
    }

    if (!this.progress.sithTempleDone) {
      return {
        stageTag: `ACT III // TYTHON (BASE TIER ${tier}/7 | TOWNS ${townsDone}/3)`,
        title: 'Investigate the Ancient Sith Temple',
        detail: 'Explore the volcanic eastern ruins to intercept an Imperial holographic transmission. Liberate occupied towns to grow your Rebel Base!',
        waypoint: TYTHON_SITH_TEMPLE_POS.clone().add(new THREE.Vector3(0, 10, 0)),
        waypointLabel: 'SITH TEMPLE',
        completed: false,
      };
    }

    if (!this.progress.whillsTempleDone) {
      const aligned = this.whillsPillars.filter((p) => p.aligned).length;
      return {
        stageTag: `ACT III // TYTHON (BASE TIER ${tier}/7 | TOWNS ${townsDone}/3)`,
        title: `Unlock the Whills Sanctuary (${aligned}/3 Pillars)`,
        detail: 'Travel to the misty northwestern Whills Sanctuary and Force Push all 3 Resonance Pillars into alignment.',
        progressLabel: 'RESONANCE PILLARS',
        progressPct: Math.round((aligned / 3) * 100),
        waypoint: TYTHON_WHILLS_TEMPLE_POS.clone().add(new THREE.Vector3(0, 10, 0)),
        waypointLabel: 'WHILLS TEMPLE',
        completed: false,
      };
    }

    if (!this.progress.atatDefeated) {
      return {
        stageTag: `ACT III FINALE // TYTHON (BASE TIER ${tier}/7)`,
        title: 'Confront the Imperial AT-AT on the Western Cliffs',
        detail: 'An Imperial AT-AT Walker is assaulting the stormy western coastal cliffs! Dismount on the ridge and bring it down with the Force!',
        waypoint: TYTHON_ATAT_CLIFF_POS.clone().add(new THREE.Vector3(0, 14, 0)),
        waypointLabel: 'AT-AT BOSS',
        completed: false,
      };
    }

    if (!this.progress.act4Completed) {
      return {
        stageTag: `ACT III COMPLETE // ASCEND TO ACT IV (BASE TIER ${tier}/7)`,
        title: 'Ascend to the Tython Mountain Monolith',
        detail: `Towns Liberated: ${townsDone}/3 | Fly or climb north to the towering Obsidian Monolith summit to confront the Shadow Master!`,
        waypoint: TYTHON_MONOLITH_POS.clone().add(new THREE.Vector3(0, 28, 0)),
        waypointLabel: 'ACT IV MONOLITH',
        completed: false,
      };
    }

    return {
      stageTag: `CAMPAIGN COMPLETE // TYTHON FREE-ROAM (BASE TIER ${tier}/7)`,
      title: 'Master of the Whills - Tython Free-Roam',
      detail: `Acts I - IV Cleared | Towns: ${townsDone}/3 | Podrace: ${this.progress.podraceDone ? 'Cleared' : 'Ready'} | Fly all unlocked Rebel ships & explore Tython freely!`,
      waypoint: null,
      completed: true,
    };
  }

  // ---------------------------------------------------------------------------
  // Interactive Events & Moral Dialogues
  // ---------------------------------------------------------------------------
  private triggerFirstTempleTransformation(): void {
    this.game.input.exitLock();
    const tree: DialogueTree = {
      id: 'tython_first_temple_arm',
      location: 'TYTHON // FIRST TEMPLE OF THE JEDI',
      startId: 'salvage',
      nodes: {
        salvage: {
          id: 'salvage',
          speaker: 'MACE WINDU',
          title: 'Forged in Exile',
          text: 'Kneeling beside a weathered Clone Wars B1 Battle Droid slumped against the mossy altar, Mace channels the Force through the severed durasteel forearm. Servos click alive, bronze pistons lock into his charred right sleeve, and he binds worn Samurai-Jedi robes and Clone General pauldrons over his shoulders.',
          choices: [
            {
              tone: 'light',
              label: 'Attach the Battle-Droid prosthetic arm & ignite the Purified White Double-Bladed Staff.',
              delta: 8,
              flag: 'tython_arm_light',
              nextId: 'ambush',
            },
            {
              tone: 'dark',
              label: 'Claim the droid metal as an instrument of vengeance and draw your twin white blades.',
              delta: -8,
              flag: 'tython_arm_dark',
              nextId: 'ambush',
            },
          ],
        },
        ambush: {
          id: 'ambush',
          speaker: 'ELEVENTH SISTER (CHISS INQUISITOR)',
          title: 'Inquisitorius Ambush',
          text: 'Twin crimson plasma rings ignite from the mist! A cobalt-skinned Chiss Inquisitor steps beside a cold, red-eyed warrior cloaked in black. "Master Windu... The Grand Admiral predicted you would seek Tython. Let us test that scavenged droid arm!"',
          choices: [
            {
              tone: 'passive',
              label: 'Raise your White Lightsaber Staff (Begin Block, Parry & Blaster-Deflect Tutorial)',
              delta: 0,
              nextId: null,
            },
          ],
        },
      },
      onComplete: () => {
        // Equip Battle-Droid prosthetic right arm + Samurai-Jedi + Clone Armor outfit + White Staff!
        this.progress.droidArmEquipped = true;
        this.progress.samuraiOutfitEquipped = true;
        const mSkin = this.game.player.avatar.maceWinduSkin;
        if (mSkin) {
          mSkin.setProstheticDroidArm(true);
          mSkin.setSamuraiJediOutfit(true);
        }
        this.game.player.avatar.maceWinduMissingArm = false;
        const cfg = loadSaberConfig();
        cfg.crystalColor = 'white';
        cfg.bladeConfig = 'staff';
        saveSaberConfig(cfg);
        this.game.player.applySaberConfig(cfg);
        this.game.player.avatar.setSaberOn(true, this.game.audio, this.game.player.pos);

        if (this.b1SalvageProp) this.b1SalvageProp.group.visible = false;
        this.b1SalvageBeacon.visible = false;

        // Spawn Chiss Inquisitors & Scout Escorts in Tutorial Hold-Back mode
        this.firstTempleStage = 'tutorial';
        this.tutorialDeflects = 0;
        this.tutorialParries = 0;
        if (this.eleventhSister) {
          this.eleventhSister.reset();
          this.eleventhSister.tutorialHoldBack = true;
          this.eleventhSister.setEnabled(true);
        }
        if (this.twelfthBrother) {
          this.twelfthBrother.reset();
          this.twelfthBrother.tutorialHoldBack = true;
          this.twelfthBrother.setEnabled(true);
        }
        for (const sc of this.firstTempleScouts) {
          sc.reset();
          sc.tutorialHoldBack = true;
          sc.setEnabled(true);
        }

        const burstP = this.game.player.pos.clone().add(new THREE.Vector3(0, 1.3, 0));
        this.game.fx.burst(burstP, 0xeef8ff, 65, 11, { life: 0.7 });
        this.game.audio.saberOn(burstP);
        this.game.hud.toast('PROSTHETIC ARM & WHITE STAFF EQUIPPED! Hold RMB/L2 to Deflect Blasters & Parry!', '#eef8ff');
      },
    };
    openDialogue(tree, this.game.audio);
  }

  private openFirstTemplePostDuelDialogue(): void {
    this.firstTempleStage = 'done';
    this.progress.firstTempleDone = true;
    this.game.input.exitLock();

    const tree: DialogueTree = {
      id: 'tython_first_temple_choice',
      location: 'TYTHON // FIRST TEMPLE COURTYARD',
      startId: 'yield',
      nodes: {
        yield: {
          id: 'yield',
          speaker: 'ELEVENTH SISTER',
          title: 'The Inquisitors Retreat',
          text: 'Sparks cascade from Eleventh Sister shattered hilt ring as Twelfth Brother pulls her back toward the treeline. "You are stronger than the Imperial archives claimed, Windu... Tell the Shadow Master the Jedi still breathes!"',
          choices: [
            {
              tone: 'light',
              label: 'Let them flee. Their master needs to know the Light has returned to Tython.',
              delta: 14,
              flag: 'tython_first_light',
              nextId: null,
            },
            {
              tone: 'dark',
              label: 'Warn your Chiss admiral: when we meet next, Vaapad will show no restraint.',
              delta: -14,
              flag: 'tython_first_dark',
              nextId: null,
            },
            {
              tone: 'passive',
              label: 'Extinguish your twin white blades in silence and watch them vanish into the mist.',
              delta: 0,
              flag: 'tython_first_passive',
              nextId: null,
            },
          ],
        },
      },
      onComplete: () => {
        this.announceRebelBaseUpgrade();
        this.onMilestoneSaved?.(6, 'First Temple Complete - ARC-170 Unlocked at Rebel Base!');
      },
    };
    openDialogue(tree, this.game.audio);
  }

  private openSithTempleThrawnDialogue(): void {
    this.sithHoloTriggered = true;
    this.game.input.exitLock();

    const tree: DialogueTree = {
      id: 'tython_sith_temple_thrawn',
      location: 'TYTHON // ANCIENT SITH TEMPLE HOLOTABLE',
      startId: 'holo',
      nodes: {
        holo: {
          id: 'holo',
          speaker: 'GRAND ADMIRAL THRAWN (HOLOGRAM)',
          title: 'The Architect Behind the Throne?',
          text: 'The cyan hologram flickers over the obsidian altar. Thrawn folds his hands calmly behind his back. "Master Windu. You study our garrisons while believing Palpatine rules alone. Every move you made from Coruscant to Tython was accounted for in my grand design. Even the Emperor answers to a higher strategist."',
          choices: [
            {
              tone: 'light',
              label: 'Tactics cannot predict the living Force, Thrawn. Tython will be free.',
              delta: 12,
              flag: 'tython_sith_light',
              nextId: null,
            },
            {
              tone: 'dark',
              label: 'Step out from behind holograms and face me yourself, Admiral.',
              delta: -12,
              flag: 'tython_sith_dark',
              nextId: null,
            },
            {
              tone: 'passive',
              label: 'Listen carefully... his cadence feels rehearsed, as if even Thrawn is shielding a deeper shadow.',
              delta: 0,
              flag: 'tython_sith_passive',
              nextId: null,
            },
          ],
        },
      },
      onComplete: () => {
        this.progress.sithTempleDone = true;
        this.announceRebelBaseUpgrade();
        this.onMilestoneSaved?.(6, 'Sith Temple Investigated - Rebel X-Wing Unlocked at Base!');
      },
    };
    openDialogue(tree, this.game.audio);
  }

  private openWhillsSanctuaryDialogue(): void {
    this.whillsDialogueOpened = true;
    this.game.input.exitLock();

    const tree: DialogueTree = {
      id: 'tython_whills_sanctuary',
      location: 'TYTHON // WHILLS SANCTUARY TEMPLE',
      startId: 'lore',
      nodes: {
        lore: {
          id: 'lore',
          speaker: 'WHILLS LOREKEEPER ECHO',
          title: 'The Monolith & The Storm',
          text: 'Golden light surges across the 3 resonance pillars. "The ancient Mountain Monolith to the north holds the true Phantom behind the Empire - far older than any Chiss admiral. Yet first, heavy Imperial walkers are landing on the stormy Western Cliffs to crush your fledgling Rebel Base!"',
          choices: [
            {
              tone: 'light',
              label: 'I will defend Tython people on the Western Cliffs before ascending the Monolith.',
              delta: 14,
              flag: 'tython_whills_light',
              nextId: null,
            },
            {
              tone: 'dark',
              label: 'Let the Empire send their walkers. I will tear them apart with my bare droid hand.',
              delta: -14,
              flag: 'tython_whills_dark',
              nextId: null,
            },
            {
              tone: 'passive',
              label: 'Commit the Mountain Monolith coordinates to memory and turn toward the western storm.',
              delta: 0,
              flag: 'tython_whills_passive',
              nextId: null,
            },
          ],
        },
      },
      onComplete: () => {
        this.progress.whillsTempleDone = true;
        this.announceRebelBaseUpgrade();
        this.onMilestoneSaved?.(7, 'Whills Sanctuary Unlocked - AT-AT Assault Detected on Western Cliffs!');
      },
    };
    openDialogue(tree, this.game.audio);
  }

  private checkTownLiberation(townIdx: number): void {
    const t = this.towns[townIdx];
    if (!t || t.liberated) return;
    if (t.units.every((u) => !u.alive)) {
      t.liberated = true;
      this.progress.townsLiberated[townIdx] = true;
      t.impBanner.visible = false;
      t.rebBanner.visible = true;
      (t.beaconBeam.material as THREE.MeshBasicMaterial).color.setHex(0x4ae6ff);
      this.game.fx.burst(t.pos.clone().add(new THREE.Vector3(0, 12, 0)), 0x62e8ff, 65, 18, { life: 0.9 });
      this.game.fx.burst(t.pos.clone().add(new THREE.Vector3(0, 12, 0)), 0xffd868, 45, 14, { life: 0.8 });
      this.game.audio.dialogueChime('light');
      this.announceRebelBaseUpgrade();
      this.onMilestoneSaved?.(this.progress.whillsTempleDone ? 7 : 6, `${t.name} Liberated! Rebel Base Expanded!`);
    }
  }

  private startAtAtBossEncounter(): void {
    if (this.atatState !== 'dormant') return;
    this.atatState = 'phase1_combat';
    this.atatKneeHp = 100;
    this.atatStrugglePct = 0;
    this.atatToppleT = 0;
    this.atatFireCD = 1.6;
    const ax = TYTHON_ATAT_CLIFF_POS.x - 10;
    const az = TYTHON_ATAT_CLIFF_POS.z;
    this.atatPos.set(ax, tythonHeight(ax, az), az);
    this.atatGroup.position.copy(this.atatPos);
    this.atatGroup.rotation.set(0, this.atatYaw, 0);
    this.atatPivot.rotation.set(0, 0, 0);
    this.atatGroup.visible = true;
    this.atatKneeBeaconL.visible = true;
    this.atatKneeBeaconR.visible = true;
    this.game.cam.shake(0.45);
    this.game.audio.atatLaser(this.atatPos);
    this.onMilestoneSaved?.(8, 'BOSS ENCOUNTER: Imperial AT-AT Walker on Tython Western Cliffs!');
  }

  // ---------------------------------------------------------------------------
  // Main Per-Frame Simulation Update
  // ---------------------------------------------------------------------------
  update(dt: number): void {
    if (!this.active) return;
    this.elapsed += dt;
    this.waterUniforms.uTime.value = this.elapsed;
    if (this.visShared) this.visShared.uCam.value.copy(this.game.camera.position);
    this.sky?.update(this.elapsed);

    const p = this.game.player;
    const inp = this.game.input;
    const fp = this.game.focusPos();
    const interactPressed = inp.pressed('KeyF') || inp.padPressed(PAD.Y);

    // 1. Mace's Cliffside Home Workbench crystal spin & interact
    this.workbenchHolocrystal.rotation.y += dt * 1.4;
    this.workbenchHolocrystal.position.y = 2.25 + Math.sin(this.elapsed * 2.6) * 0.1;
    if (p.mode === 'foot' && interactPressed && !isDialogueOpen()) {
      if (p.pos.distanceTo(TYTHON_WORKBENCH_POS) < 4.8) {
        this.game.openSaberWorkbench();
      }
    }

    // 2. First Temple Salvage & Chiss Inquisitors Ambush
    if (this.firstTempleStage === 'salvage') {
      this.b1SalvageBeacon.rotation.z += dt * 1.2;
      const b1World = TYTHON_FIRST_TEMPLE_POS.clone().add(new THREE.Vector3(0, 1.4, 6.2));
      if (p.mode === 'foot' && !isDialogueOpen() && p.pos.distanceTo(b1World) < 6.2 && interactPressed) {
        this.triggerFirstTempleTransformation();
      }
    } else if (this.firstTempleStage === 'duel') {
      const sisDead = !this.eleventhSister?.alive;
      const broDead = !this.twelfthBrother?.alive;
      if (sisDead && broDead && !isDialogueOpen()) {
        for (const sc of this.firstTempleScouts) {
          if (sc.alive) sc.damage(999);
        }
        this.openFirstTemplePostDuelDialogue();
      }
    }

    // 3. Sith Temple Hologram & Crimson Force Conduits
    if (this.thrawnHolo) {
      this.thrawnHolo.syncPose(this.elapsed, 'idle', dt);
    }
    if (fp.distanceTo(TYTHON_SITH_TEMPLE_POS) < 180) {
      for (const c of this.sithConduits) {
        c.bolt.setArc(c.a, c.b, c.pts, 0.55, 0.45, 0.9);
      }
      if (!this.sithHoloTriggered && !isDialogueOpen() && p.mode === 'foot') {
        const d = p.pos.distanceTo(TYTHON_SITH_TEMPLE_POS);
        if ((d < 9.5 && interactPressed) || d < 5.5) {
          this.openSithTempleThrawnDialogue();
        }
      }
    }

    // 4. Whills Sanctuary Force Orbs & Resonance Pillar Beams
    for (const o of this.whillsOrbs) {
      o.angle += dt * 0.75;
      o.mesh.position.set(
        Math.cos(o.angle) * o.rad,
        o.height + Math.sin(this.elapsed * 2 + o.angle) * 0.8,
        Math.sin(o.angle) * o.rad,
      );
    }
    const whillsCenter = TYTHON_WHILLS_TEMPLE_POS.clone().add(new THREE.Vector3(0, 4.2, 0));
    for (let i = 0; i < this.whillsPillars.length; i++) {
      const pl = this.whillsPillars[i];
      pl.crystal.rotation.y += dt * (pl.aligned ? 2.8 : 0.7);
      if (pl.aligned) {
        this.whillsBeams[i].bolt.setArc(
          pl.pos.clone().add(new THREE.Vector3(0, 4.9, 0)),
          whillsCenter,
          this.whillsBeams[i].pts,
          0.28,
          0.25,
          1.0,
        );
      }
    }

    // 5. Wildlife (Birds & Stags) + AOTC Phase I Clone Guards
    this.birds?.update(dt, this.elapsed);
    this.stags?.update(dt, this.elapsed, fp, p.mode === 'ship' ? 65 : 22);
    for (let i = 0; i < this.cloneGuards.length; i++) {
      this.cloneGuards[i].skin.syncPose(this.elapsed, 'idle', dt);
    }

    // 6. Ground-Safe 4-Ship TIE Patrols + Water Wind Wake Ripples!
    this.updateTiePatrolsAndWaterWakes(dt);

    // 7. Tython Podrace Circuit
    this.updatePodraceCircuit(dt);

    // 8. Stormy Western Cliffs AT-AT Boss Encounter
    this.updateAtAtBoss(dt);

    // 9. Act IV Mountain Monolith Arena, Thrawn Fakeout & Darth Jar Jar Boss Finale
    this.updateAct4Monolith(dt);

    // 10. Modulate permanent scene-root fxLightA / fxLightB (NEVER add/remove lights!)
    this.updateDynamicLights(dt, fp);
  }

  // ---------------------------------------------------------------------------
  // Act IV: Mountain Monolith Arena, Thrawn Fakeout & Darth Jar Jar Boss Finale
  // ---------------------------------------------------------------------------
  private activateMonolithShards(on: boolean): void {
    for (const sh of this.monolithShards) {
      sh.active = on;
      sh.respawnT = 0;
      sh.prop.held = false;
      sh.prop.thrown = false;
      sh.prop.pos.copy(sh.home);
      sh.prop.vel.set(0, 0, 0);
      sh.prop.angVel.set(0, 0, 0);
      sh.prop.mesh.position.copy(sh.home);
      sh.prop.mesh.visible = on;
    }
  }

  private applyMonolithEndingVisuals(ending: 'light' | 'dark' | 'passive'): void {
    const beamCol = ending === 'dark' ? 0xc82458 : ending === 'passive' ? 0xdff2ff : 0x62f4ff;
    const haloCol = ending === 'dark' ? 0x9c28ff : ending === 'passive' ? 0xeef8ff : 0xffe078;
    this.monolithRuneMat.color.setHex(beamCol);
    (this.monolithEndingBeam.material as THREE.MeshBasicMaterial).color.setHex(beamCol);
    (this.monolithEndingHalo.material as THREE.MeshBasicMaterial).color.setHex(haloCol);
    (this.monolithHalo.material as THREE.MeshBasicMaterial).color.setHex(haloCol);
    this.monolithEndingBeam.visible = true;
    this.monolithEndingHalo.visible = true;
  }

  private beginAct4MonolithSequence(): void {
    if (this.act4Stage !== 'idle' || this.progress.act4Completed) return;
    const p = this.game.player;
    // If arriving by starfighter, cleanly park ship on summit approach ledge & transition to foot!
    if (p.mode === 'ship' && this.game.activeShip) {
      const sh = this.game.activeShip;
      sh.placeLanded(TYTHON_MONOLITH_APPROACH_POS.x + 14, TYTHON_MONOLITH_APPROACH_POS.z + 8, Math.PI, TYTHON_MONOLITH_APPROACH_POS.y + 8);
      sh.occupied = false;
      this.game.activeShip = null;
      p.mode = 'foot';
    } else if (p.mode !== 'foot') {
      this.game.forceFoot();
    }

    // Autosave Checkpoint 10 (ACT IV: Tython Summit - The Shadow Master)
    this.onMilestoneSaved?.(10, 'ACT IV: Tython Summit - The Shadow Master!');

    const maceArenaZ = TYTHON_MONOLITH_POS.z + 14;
    const maceY = TYTHON_MONOLITH_POS.y + 0.7;
    p.place(0, maceArenaZ, Math.PI, maceY + 1.2);
    p.respawnPoint.set(0, TYTHON_MONOLITH_APPROACH_POS.y, TYTHON_MONOLITH_APPROACH_POS.z);
    p.health = 100;
    p.force = 100;
    p.avatar.setVisible(true);
    p.avatar.setSaberOn(true, this.game.audio, p.pos);
    this.game.cam.resetUp();

    // Place Grand Admiral Thrawn in person facing Mace before the Monolith
    if (this.monolithThrawn) {
      this.monolithThrawnPos.set(0, TYTHON_MONOLITH_POS.y + 0.7, TYTHON_MONOLITH_POS.z - 6);
      this.monolithThrawnVel.set(0, 0, 0);
      this.monolithThrawnState = 'idle';
      this.monolithThrawn.group.position.copy(this.monolithThrawnPos);
      this.monolithThrawn.group.rotation.set(0, 0, 0);
      this.monolithThrawn.group.visible = true;
    }

    // Stage hooded Darth Jar Jar atop the Monolith steps ready for the reveal
    this.darthJarJar?.resetForCutscene(
      new THREE.Vector3(0, TYTHON_MONOLITH_POS.y + 4.1, TYTHON_MONOLITH_POS.z - 20),
      0,
    );
    if (this.darthJarJar) this.darthJarJar.group.visible = false;

    this.act4Stage = 'monolith_thrawn_fakeout';
    this.act4PhaseT = 0;
    this.act4ThrawnDialogueOpened = false;
    this.act4ThrawnBlasted = false;
    this.act4RevealMusicTriggered = false;
    this.onCutsceneBannerChange?.(
      true,
      'TYTHON SUMMIT // THE OBSIDIAN MONOLITH',
      'Grand Admiral Thrawn awaits before the ancient Whills nexus...',
      '',
    );
  }

  private openAct4ThrawnFakeoutDialogue(): void {
    this.act4ThrawnDialogueOpened = true;
    this.onCutsceneBannerChange?.(false, '', '', '');
    this.game.input.exitLock();

    const tree: DialogueTree = {
      id: 'act4_monolith_thrawn_fakeout',
      location: 'TYTHON SUMMIT // OBSIDIAN MONOLITH ALTAR',
      startId: 'confront',
      nodes: {
        confront: {
          id: 'confront',
          speaker: 'GRAND ADMIRAL THRAWN',
          title: 'The Architect of the Empire',
          text: 'Thrawn stands calmly beneath crackling crimson spires, his white uniform illuminated by the storm. "At last, Master Windu. Every blockade, every Inquisitor, every step from Coruscant led you to this summit. I am the true architect behind the Imperial throne - and once I claim the Whills nexus within this Monolith, the Light Side will be extinguished forever."',
          choices: [
            {
              tone: 'light',
              label: 'The Force cannot be conquered by strategy, Thrawn. Stand down before this nexus consumes you.',
              delta: 14,
              flag: 'act4_thrawn_light',
              nextId: null,
            },
            {
              tone: 'dark',
              label: 'Then stop talking and face Vaapad yourself, Admiral. Your grand design ends tonight.',
              delta: -14,
              flag: 'act4_thrawn_dark',
              nextId: null,
            },
            {
              tone: 'passive',
              label: 'Sense the tremors behind the Monolith crown... someone far darker is standing directly behind him.',
              delta: 0,
              flag: 'act4_thrawn_passive',
              nextId: null,
            },
          ],
        },
      },
      onComplete: () => {
        this.act4Stage = 'monolith_jarjar_reveal';
        this.act4PhaseT = 0;
        this.act4ThrawnBlasted = false;
        this.act4RevealMusicTriggered = false;
      },
    };
    openDialogue(tree, this.game.audio);
  }

  private openAct4FinalWhillsDialogue(): void {
    this.act4FinalDialogueOpened = true;
    this.onCutsceneBannerChange?.(false, '', '', '');
    this.game.input.exitLock();

    const tree: DialogueTree = {
      id: 'act4_monolith_whills_ending',
      location: 'TYTHON SUMMIT // FATE OF THE WHILLS',
      startId: 'verdict',
      nodes: {
        verdict: {
          id: 'verdict',
          speaker: 'DARTH JAR JAR (DEFEATED)',
          title: 'The Shadow Master Kneels',
          text: 'His double-bladed crimson staff clatters across the fractured obsidian stone. Yellow Sith eyes flicker in disbelief as Darth Jar Jar drops to one knee before the humming Monolith. "Impossible... meesa orchestrated the Senate, the Clone Wars, the Emperor himself... What will yousa do with the Whills nexus, Master Jedi?"',
          choices: [
            {
              tone: 'light',
              label: 'Purify the Monolith core and restore the balance of the Whills across the Unknown Regions.',
              delta: 25,
              flag: 'act4_ending_light',
              nextId: null,
            },
            {
              tone: 'dark',
              label: 'Claim the Shadow Master obsidian nexus with Vaapad and bend the dark void to your will.',
              delta: -25,
              flag: 'act4_ending_dark',
              nextId: null,
            },
            {
              tone: 'passive',
              label: 'Seal the Monolith forever and vanish into Tython ancient sanctuary as a silent guardian.',
              delta: 0,
              flag: 'act4_ending_passive',
              nextId: null,
            },
          ],
        },
      },
      onComplete: (st) => {
        const ending: 'light' | 'dark' | 'passive' = st.flags.act4_ending_dark
          ? 'dark'
          : st.flags.act4_ending_passive
            ? 'passive'
            : 'light';
        this.progress.act4Completed = true;
        this.progress.act4Ending = ending;
        this.applyMonolithEndingVisuals(ending);

        const burstHex = ending === 'dark' ? 0xd82868 : ending === 'passive' ? 0xeef8ff : 0x72f4ff;
        const burstPos = TYTHON_MONOLITH_POS.clone().add(new THREE.Vector3(0, 14, -20));
        this.game.fx.burst(burstPos, burstHex, 110, 26, { life: 1.4, gravity: 0 });
        this.game.hud.flare(ending === 'dark' ? '#ff5888' : ending === 'passive' ? '#eef8ff' : '#80f4ff', 0.95, 0.5, 0.5, 0.65);
        this.game.audio.dialogueChime(ending);
        this.game.cam.shake(0.55);

        // Hide defeated antagonists cleanly as the Monolith transforms
        if (this.monolithThrawn) this.monolithThrawn.group.visible = false;
        this.darthJarJar?.hide();

        this.act4Stage = 'monolith_epilogue';
        this.act4PhaseT = 0;
        this.act4EpilogueCompleteFired = false;

        const epLine =
          ending === 'dark'
            ? 'Crimson-violet thunder crowns the obsidian nexus as Mace claims the Shadow Master power with Vaapad.'
            : ending === 'passive'
              ? 'A serene silver-white aurora seals the Monolith forever. Tython returns to quiet guardianship.'
              : 'A radiant golden-cyan beam pierces the storm, restoring the balance of the Whills across the Unknown Regions.';
        this.onCutsceneBannerChange?.(
          true,
          'CAMPAIGN COMPLETE // MASTER OF THE WHILLS',
          epLine,
          'PRESS SPACE / A TO CONTINUE',
        );
      },
    };
    openDialogue(tree, this.game.audio);
  }

  private updateAct4Monolith(dt: number): void {
    const fp = this.game.focusPos();
    const p = this.game.player;
    const inp = this.game.input;
    const skipPressed = inp.pressed('Space') || inp.pressed('Enter') || inp.padPressed(PAD.A);

    // 1. Animate floating Whills pillars, halo, ending beam & 3 crackling lightning conduits when within sight
    const distMono = fp.distanceTo(TYTHON_MONOLITH_POS);
    if (distMono < 420 || this.isAct4Active()) {
      this.monolithHalo.rotation.z += dt * (this.isAct4Active() ? 1.1 : 0.35);
      for (let i = 0; i < this.monolithFloatPillars.length; i++) {
        const pl = this.monolithFloatPillars[i];
        pl.mesh.position.y = pl.baseY + Math.sin(this.elapsed * pl.speed + pl.phase) * 1.45;
        pl.mesh.rotation.y += dt * 0.22;
      }
      if (this.monolithEndingBeam.visible) {
        this.monolithEndingBeam.rotation.y += dt * 0.5;
        this.monolithEndingHalo.rotation.z -= dt * 0.8;
        this.monolithEndingHalo.position.y = 14 + Math.sin(this.elapsed * 1.8) * 3.5;
      }
      for (let i = 0; i < this.monolithConduits.length; i++) {
        const c = this.monolithConduits[i];
        c.bolt.visible = true;
        c.bolt.setArc(c.a, c.b, c.pts, 1.8, 1.4, 1.0);
      }
    }
    this.monolithLightningFlash = Math.max(0, this.monolithLightningFlash - dt * 2.5);

    // Keep Thrawn animated if visible
    if (this.monolithThrawn?.group.visible) {
      if (this.monolithThrawnVel.lengthSq() > 0.01) {
        this.monolithThrawnVel.y -= 24 * dt;
        this.monolithThrawnPos.addScaledVector(this.monolithThrawnVel, dt);
        const fy = TYTHON_MONOLITH_POS.y + 0.7;
        if (this.monolithThrawnPos.y < fy) {
          this.monolithThrawnPos.y = fy;
          this.monolithThrawnVel.set(0, 0, 0);
        }
        this.monolithThrawn.group.position.copy(this.monolithThrawnPos);
      }
      this.monolithThrawn.syncPose(this.elapsed, this.monolithThrawnState, dt);
    }

    // 2. Auto-trigger Act IV when approaching Tython Mountain Monolith (< 44m) after AT-AT defeated (never in Free Roam)!
    if (!this.freeRoamMode && this.act4Stage === 'idle' && !this.progress.act4Completed && this.progress.atatDefeated) {
      if (fp.distanceTo(TYTHON_MONOLITH_POS) < 44 && !isDialogueOpen()) {
        this.beginAct4MonolithSequence();
        return;
      }
    }

    if (this.act4Stage === 'idle' || this.act4Stage === 'done') return;

    this.act4PhaseT += dt;
    const cam = this.game.camera;

    // Game.visuals() skips footFrame while a campaign cutscene owns the camera; keep Mace's
    // 3rd-person skin visible, posed & breathing on every cutscene frame (mirrors Act I intro).
    if (this.isCutsceneActive() && this.game.player.mode === 'foot') {
      this.game.player.footFrame(dt);
    }

    // 3. Phase 4A: Thrawn Fakeout Cutscene -> 3-Choice Dialogue
    if (this.act4Stage === 'monolith_thrawn_fakeout') {
      const u = smoothstep(0, 2.2, this.act4PhaseT);
      cam.position.set(
        lerp(14, 7.5, u),
        TYTHON_MONOLITH_POS.y + lerp(6.8, 3.8, u),
        TYTHON_MONOLITH_POS.z + lerp(22, 10, u),
      );
      cam.lookAt(0, TYTHON_MONOLITH_POS.y + 2.6, TYTHON_MONOLITH_POS.z - 8);
      if (!this.act4ThrawnDialogueOpened && this.act4PhaseT >= 2.0) {
        this.openAct4ThrawnFakeoutDialogue();
      }
      return;
    }

    // 4. Phase 4B: Darth Jar Jar Reveal Cutscene (Lightning blasts Thrawn -> Hood Throw -> Double Saber Ignite -> Organ Score!)
    if (this.act4Stage === 'monolith_jarjar_reveal') {
      const dur = 6.8;
      // 0.35s: Crimson Sith Lightning erupts from the Monolith crown, blasting Thrawn off his feet!
      if (!this.act4ThrawnBlasted && this.act4PhaseT >= 0.35) {
        this.act4ThrawnBlasted = true;
        this.monolithLightningFlash = 1.0;
        this.monolithThrawnState = 'dead';
        this.monolithThrawnVel.set(9.5, 6.2, 7.5);
        this.game.fx.burst(this.monolithThrawnPos.clone().add(new THREE.Vector3(0, 1.3, 0)), 0xff1e38, 65, 14, { life: 0.72 });
        this.game.audio.forceLightningArc();
        this.game.audio.spaceExplosion(0.85, this.monolithThrawnPos);
        this.game.cam.shake(0.68);
        this.game.hud.flare('#ff3448', 0.85, 0.5, 0.5, 0.42);
        this.onCutsceneBannerChange?.(
          true,
          '??? // SHADOW OF THE MONOLITH',
          'Grand Admiral... yousa played yousa part well!',
          'PRESS SPACE / A TO SKIP',
        );
      }

      if (this.act4PhaseT >= 0.35 && this.act4PhaseT < 1.7) {
        this.monolithRevealBolt.visible = true;
        this.monolithRevealBolt.setArc(
          TYTHON_MONOLITH_POS.clone().add(new THREE.Vector3(0, 62, -22)),
          this.monolithThrawnPos.clone().add(new THREE.Vector3(0, 1.1, 0)),
          this.monolithRevealPts,
          2.2,
          1.5,
          1.2,
        );
      } else {
        this.monolithRevealBolt.visible = false;
      }

      // 1.4s: Dark-cloaked figure descends from the Monolith steps
      if (this.darthJarJar && this.act4PhaseT >= 1.4) {
        this.darthJarJar.group.visible = true;
        const stepU = smoothstep(1.4, 3.6, this.act4PhaseT);
        const jy = lerp(TYTHON_MONOLITH_POS.y + 4.1, TYTHON_MONOLITH_POS.y + 0.7, stepU);
        const jz = lerp(TYTHON_MONOLITH_POS.z - 20, TYTHON_MONOLITH_POS.z - 8, stepU);
        this.darthJarJar.pos.set(0, jy, jz);
        this.darthJarJar.group.position.copy(this.darthJarJar.pos);
        this.darthJarJar.group.rotation.y = 0;
        this.darthJarJar.skin.syncPose(this.elapsed, stepU < 0.98 ? 'walk' : 'idle', dt);

        // 3.5s: Throws back his hood, reveals glowing sulfur-yellow Sith eyes & ignites double-bladed crimson lightsaber!
        if (!this.act4RevealMusicTriggered && this.act4PhaseT >= 3.5) {
          this.act4RevealMusicTriggered = true;
          this.darthJarJar.skin.revealHood(true);
          this.darthJarJar.skin.setSaberIgnited(true);
          this.game.audio.saberOn(this.darthJarJar.pos);
          this.game.fx.burst(this.darthJarJar.pos.clone().add(new THREE.Vector3(0, 1.5, 0)), 0xff2238, 48, 12, { life: 0.6 });
          this.game.cam.shake(0.38);
          this.onCutsceneBannerChange?.(
            true,
            'DARTH JAR JAR // MASTER OF THE EMPEROR',
            'The true Master of the Emperor! Now yousa face the Shadow of the Whills!',
            'PRESS SPACE / A TO FIGHT',
          );
        }
      }

      // Dramatic sweeping reveal camera: wide blast -> heroic close-up on Darth Jar Jar!
      const camU = smoothstep(1.4, 5.2, this.act4PhaseT);
      cam.position.set(
        lerp(-11, 3.8, camU),
        TYTHON_MONOLITH_POS.y + lerp(6.2, 2.5, camU),
        TYTHON_MONOLITH_POS.z + lerp(10, -1.6, camU),
      );
      cam.lookAt(
        0,
        TYTHON_MONOLITH_POS.y + lerp(3.4, 1.95, camU),
        TYTHON_MONOLITH_POS.z + lerp(-12, -8, camU),
      );

      if (this.act4PhaseT >= dur || (this.act4PhaseT > 1.2 && skipPressed)) {
        this.monolithRevealBolt.visible = false;
        this.onCutsceneBannerChange?.(false, '', '', '');
        if (this.darthJarJar) {
          this.darthJarJar.pos.set(0, TYTHON_MONOLITH_POS.y + 0.7, TYTHON_MONOLITH_POS.z - 8);
          this.darthJarJar.beginDuel();
        }
        this.act4Stage = 'monolith_jarjar_duel';
        this.act4PhaseT = 0;
        this.game.hud.toast('ACT IV FINAL DUEL: DARTH JAR JAR - SHADOW OF THE WHILLS!', '#ff4862');
      }
      return;
    }

    // 5. Phase 4C: 3-Phase Boss Duel vs Darth Jar Jar (Obsidian Shards + Sweeping Sith Force Lightning!)
    if (this.act4Stage === 'monolith_jarjar_duel' && this.darthJarJar) {
      // Keep player inside the r=33.5m high-altitude obsidian arena so they don't accidentally walk off the cliff during duel
      if (p.mode === 'foot') {
        const pdx = p.pos.x - TYTHON_MONOLITH_POS.x;
        const pdz = p.pos.z - TYTHON_MONOLITH_POS.z;
        const pDist = Math.hypot(pdx, pdz);
        if (pDist > 33) {
          p.pos.x = TYTHON_MONOLITH_POS.x + (pdx / pDist) * 33;
          p.pos.z = TYTHON_MONOLITH_POS.z + (pdz / pDist) * 33;
        }
      }

      // Sweeping Red Sith Force Lightning arcs during Phase 2 Barrier!
      const barrierOn = this.darthJarJar.alive && this.darthJarJar.barrierActive;
      for (let i = 0; i < this.monolithSithLightning.length; i++) {
        const sl = this.monolithSithLightning[i];
        sl.bolt.visible = barrierOn;
        if (barrierOn) {
          const handPos = this.darthJarJar.skin.getHandWorldPos(_v1);
          const sweepAng = Math.sin(this.elapsed * 1.6 + i * Math.PI) * 1.15;
          const targetP = _v2.set(
            TYTHON_MONOLITH_POS.x + Math.sin(sweepAng) * 20,
            TYTHON_MONOLITH_POS.y + 1.1,
            TYTHON_MONOLITH_POS.z + 10 + Math.cos(sweepAng) * 12,
          );
          sl.bolt.setArc(handPos, targetP, sl.pts, 1.4, 1.0, 1.1);
          // Sweep damage if player stands directly inside the crackling crimson lightning beam (block/roll avoids!)
          if (p.mode === 'foot' && !p.dead && !p.isRolling && !p.blockHeld) {
            if (distPointSeg3(p.pos.clone().add(new THREE.Vector3(0, 1.0, 0)), handPos, targetP).d < 1.35) {
              if (Math.random() < dt * 4) {
                p.takeDamage(5);
              }
            }
          }
        }
      }

      // Update suspended Crimson Obsidian Force Shards (bobbing gently until grabbed or Force-pushed into barrier!)
      for (let i = 0; i < this.monolithShards.length; i++) {
        const sh = this.monolithShards[i];
        if (!sh.active) {
          if (barrierOn && sh.respawnT > 0) {
            sh.respawnT -= dt;
            if (sh.respawnT <= 0) {
              sh.active = true;
              sh.prop.pos.copy(sh.home);
              sh.prop.vel.set(0, 0, 0);
              sh.prop.held = false;
              sh.prop.thrown = false;
              sh.prop.mesh.position.copy(sh.home);
              sh.prop.mesh.visible = true;
            }
          }
          continue;
        }
        sh.prop.mesh.rotation.y += dt * 1.9;
        if (!sh.prop.held && !sh.prop.thrown) {
          sh.prop.pos.set(sh.home.x, sh.home.y + Math.sin(this.elapsed * 2.5 + i * 2.1) * 0.55, sh.home.z);
          sh.prop.vel.set(0, 0, 0);
          sh.prop.mesh.position.copy(sh.prop.pos);
        } else if (sh.prop.thrown) {
          // Check impact with Darth Jar Jar's Phase 2 Crimson Force Barrier!
          const bossC = _v1.copy(this.darthJarJar.pos).add(new THREE.Vector3(0, 1.4, 0));
          if (sh.prop.pos.distanceTo(bossC) < 4.4) {
            this.darthJarJar.hitBarrier(52, sh.prop.pos.clone());
            sh.active = false;
            sh.respawnT = 4.5;
            sh.prop.thrown = false;
            sh.prop.vel.set(0, 0, 0);
            sh.prop.mesh.visible = false;
          } else if (sh.prop.pos.distanceTo(TYTHON_MONOLITH_POS) > 52) {
            // Reset missed shard cleanly back to its hover pedestal
            sh.prop.thrown = false;
            sh.prop.vel.set(0, 0, 0);
            sh.prop.pos.copy(sh.home);
            sh.prop.mesh.position.copy(sh.home);
          }
        }
      }
      return;
    }

    // 6. Phase 4D: Epilogue Cinematic Pan -> Grand Campaign Medal Ceremony & Tython Free-Roam Unlock!
    if (this.act4Stage === 'monolith_epilogue') {
      const dur = 5.4;
      const u = smoothstep(0, dur, this.act4PhaseT);
      const orbitAng = lerp(-0.45, 0.85, u);
      const rad = lerp(9.5, 24, u);
      cam.position.set(
        p.pos.x + Math.sin(orbitAng) * rad,
        p.pos.y + lerp(2.8, 12.5, u),
        p.pos.z + Math.cos(orbitAng) * rad,
      );
      cam.lookAt(TYTHON_MONOLITH_POS.x, TYTHON_MONOLITH_POS.y + lerp(4, 24, u), TYTHON_MONOLITH_POS.z - 14);

      if (!this.act4EpilogueCompleteFired && (this.act4PhaseT >= dur || (this.act4PhaseT > 1.2 && skipPressed))) {
        this.act4EpilogueCompleteFired = true;
        this.act4Stage = 'done';
        this.onCutsceneBannerChange?.(false, '', '', '');
        this.onAct4Complete?.(this.progress.act4Ending ?? 'light');
      }
    }
  }

  private updateTiePatrolsAndWaterWakes(dt: number): void {
    const p = this.game.player;
    const playerInAirShip = p.mode === 'ship' && !!this.game.activeShip && this.game.activeShip.state === 'flying';
    const shipPos = playerInAirShip ? this.game.activeShip!.pos : null;

    // Reset all 6 water wind-wake slots
    const wakes = this.waterUniforms.uWindWake.value;
    let wakeIdx = 0;
    for (let i = 0; i < 6; i++) wakes[i].set(0, 0, 0, 0);

    // Slot 0: Mace's Starfighter low-altitude wind downwash over water!
    if (playerInAirShip && shipPos && shipPos.y > TYTHON_WATER_Y + 0.5 && shipPos.y < TYTHON_WATER_Y + 48) {
      const terrainH = tythonHeight(shipPos.x, shipPos.z);
      if (terrainH < TYTHON_WATER_Y + 2.5) {
        const strength = 1 - smoothstep(4, 48, shipPos.y - TYTHON_WATER_Y);
        wakes[wakeIdx++].set(shipPos.x, TYTHON_WATER_Y, shipPos.z, strength * 1.15);
        if (Math.random() < 0.45 * strength) {
          this.game.fx.burst(
            new THREE.Vector3(shipPos.x + (Math.random() - 0.5) * 6, TYTHON_WATER_Y + 0.5, shipPos.z + (Math.random() - 0.5) * 6),
            0xd8f6ff,
            3,
            8,
            { life: 0.45, gravity: 8 },
          );
        }
      }
    }

    // Update 2 squadrons of 4 TIE Fighters (scenic patrol over bays/canyons; STRICTLY ground-safe when on foot/podracer!)
    this.squadAngles[0] += dt * 0.14;
    this.squadAngles[1] -= dt * 0.12;
    const fp = this.game.focusPos();

    for (let i = 0; i < this.tieUnits.length; i++) {
      const t = this.tieUnits[i];
      if (!t.alive) {
        t.respawnT -= dt;
        if (t.respawnT <= 0) {
          t.alive = true;
          t.hp = t.maxHp;
          t.group.visible = true;
        }
        continue;
      }

      const ang = this.squadAngles[t.squad];
      const orbitR = t.squad === 0 ? 520 : 680;
      const cx = t.squad === 0 ? 60 : -80;
      const cz = t.squad === 0 ? 320 : -120;

      // V-formation offset per slot (0 = lead, 1..3 = wingmen)
      const leadX = cx + Math.cos(ang) * orbitR;
      const leadZ = cz + Math.sin(ang) * orbitR;
      const tangX = -Math.sin(ang) * (t.squad === 0 ? 1 : -1);
      const tangZ = Math.cos(ang) * (t.squad === 0 ? 1 : -1);
      const sideX = -tangZ;
      const sideZ = tangX;

      const sideOff = t.slot === 0 ? 0 : t.slot === 1 ? -16 : t.slot === 2 ? 16 : -30;
      const backOff = t.slot * 14;
      const formX = leadX + sideX * sideOff - tangX * backOff;
      const formZ = leadZ + sideZ * sideOff - tangZ * backOff;
      const groundH = Math.max(TYTHON_WATER_Y, tythonHeight(formX, formZ));
      // Sweep dramatically low (24..38m) over bays so water wakes & spray erupt below!
      const overBay = tythonHeight(formX, formZ) < TYTHON_WATER_Y + 1;
      const formY = overBay ? 24 + (t.slot % 2) * 5 : groundH + 54 + (t.slot % 3) * 14;

      const goal = _v1.set(formX, formY, formZ);
      let dogfighting = false;
      if (playerInAirShip && shipPos && t.pos.distanceTo(shipPos) < 420) {
        dogfighting = true;
        goal.lerp(shipPos, 0.48);
      }

      _v2.copy(goal).sub(t.pos);
      if (_v2.lengthSq() > 1) _v2.normalize();
      t.fwd.lerp(_v2, Math.min(1, dt * 2.8)).normalize();
      t.vel.copy(t.fwd).multiplyScalar(dogfighting ? 86 : 68);
      t.pos.addScaledVector(t.vel, dt);
      t.group.position.copy(t.pos);
      // eye = pos + fwd, target = pos -> local +Z (FotG TIE nose) points along fwd (nose-first flight)
      _m1.lookAt(_v3.copy(t.pos).add(t.fwd), t.pos, _up);
      _q1.setFromRotationMatrix(_m1);
      t.group.quaternion.copy(_q1);

      // Spatial Doppler TIE roar when flying overhead near the player
      t.flybyCD = Math.max(0, t.flybyCD - dt);
      if (t.flybyCD <= 0 && t.pos.distanceTo(fp) < 125) {
        t.flybyCD = 7.5;
        this.game.audio.tieFlyby();
      }

      // Feed low-flying TIEs over open bays into water wind-wake uniform!
      if (wakeIdx < 6 && t.pos.y < TYTHON_WATER_Y + 46 && tythonHeight(t.pos.x, t.pos.z) < TYTHON_WATER_Y + 2) {
        const wStr = 1 - smoothstep(6, 46, t.pos.y - TYTHON_WATER_Y);
        wakes[wakeIdx++].set(t.pos.x, TYTHON_WATER_Y, t.pos.z, wStr * 0.95);
        t.sprayAcc += dt;
        if (t.sprayAcc > 0.14) {
          t.sprayAcc = 0;
          this.game.fx.burst(new THREE.Vector3(t.pos.x, TYTHON_WATER_Y + 0.4, t.pos.z), 0xdaf6ff, 2, 7, { life: 0.4, gravity: 7 });
        }
      }

      // STRICT GROUND-SAFE RULE: TIEs ONLY shoot if player is piloting a flying starfighter!
      if (dogfighting && playerInAirShip && shipPos) {
        t.fireCD -= dt;
        if (t.fireCD <= 0 && t.pos.distanceTo(shipPos) < 360) {
          t.fireCD = 1.9 + (t.slot % 3) * 0.45;
          _v3.copy(shipPos).sub(t.pos).normalize();
          if (_v3.dot(t.fwd) > 0.5) {
            this.game.bolts.fire(t.pos, _v3.multiplyScalar(420), 'enemy', {
              color: 0x42ff62,
              damage: 5,
              length: 16,
              width: 1.5,
              life: 2.2,
            });
            this.game.audio.tieLaser(t.pos);
          }
        }
      }
    }
  }

  private updatePodraceCircuit(dt: number): void {
    const p = this.game.player;
    const hv = this.game.activeHover;
    if (p.mode !== 'hover' || !hv || hv !== this.tythonPodracer) {
      this.podraceActive = false;
      return;
    }

    // Boost pads accelerate horizontal velocity along podracer nose direction
    for (const bp of this.boostPads) {
      if (hv.pos.distanceTo(bp) < 9.5 && hv.speed < 138) {
        const fw = hv.forward;
        hv.vel.x += fw.x * 58 * dt;
        hv.vel.z += fw.z * 58 * dt;
      }
    }

    if (!this.podraceActive) {
      if (hv.pos.distanceTo(this.podraceGateMeshes[0].pos) < 16 && hv.speed > 12) {
        this.podraceActive = true;
        this.podraceGateIdx = 1;
        this.podraceLap = 0;
        this.podraceTime = 0;
        this.game.audio.dialogueChime('open');
        this.game.hud.toast('TYTHON PODRACE STARTED! Follow the glowing canyon gates!', '#ffd868');
      }
      return;
    }

    this.podraceTime += dt;
    const targetGate = this.podraceGateMeshes[this.podraceGateIdx];
    for (let i = 0; i < this.podraceGateMeshes.length; i++) {
      const gm = this.podraceGateMeshes[i];
      const active = i === this.podraceGateIdx;
      gm.mat.color.setHex(active ? 0xffd858 : 0x58e4ff);
      gm.mat.opacity = active ? 0.92 : 0.32;
    }

    if (targetGate && hv.pos.distanceTo(targetGate.pos) < 17) {
      this.game.audio.targetLock();
      this.podraceGateIdx++;
      if (this.podraceGateIdx >= this.podraceGateMeshes.length) {
        this.podraceGateIdx = 0;
        this.podraceLap++;
        if (this.podraceLap >= 1) {
          this.podraceActive = false;
          this.progress.podraceDone = true;
          this.game.audio.dialogueChime('light');
          this.game.hud.toast(`TYTHON PODRACE CLEARED in ${this.podraceTime.toFixed(1)}s!`, '#ffe478');
        }
      }
    }
  }

  private updateAtAtBoss(dt: number): void {
    const p = this.game.player;
    const fp = this.game.focusPos();

    // Auto-trigger AT-AT boss when approaching Western Basalt Cliffs after First Temple (or any time once ready!)
    if (this.atatState === 'dormant' && !this.progress.atatDefeated) {
      if (fp.distanceTo(TYTHON_ATAT_CLIFF_POS) < 125 && (this.progress.firstTempleDone || this.progress.whillsTempleDone)) {
        this.startAtAtBossEncounter();
      }
    }

    // Update stormy coastal rain streaks & occasional lightning flash near AT-AT cliff
    const rainLvl = this.getDesiredRainLevel();
    this.atatStormRain.visible = rainLvl > 0.1;
    if (this.atatStormRain.visible) {
      const posAttr = this.atatStormRain.geometry.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < 320; i++) {
        this.atatRainOffsets[i * 3 + 1] -= 32 * dt;
        this.atatRainOffsets[i * 3] -= 6 * dt;
        if (this.atatRainOffsets[i * 3 + 1] < -19) this.atatRainOffsets[i * 3 + 1] += 38;
        if (this.atatRainOffsets[i * 3] < -38) this.atatRainOffsets[i * 3] += 76;
        const rx = fp.x + this.atatRainOffsets[i * 3];
        const ry = fp.y + this.atatRainOffsets[i * 3 + 1];
        const rz = fp.z + this.atatRainOffsets[i * 3 + 2];
        const b = i * 6;
        arr[b] = rx;
        arr[b + 1] = ry;
        arr[b + 2] = rz;
        arr[b + 3] = rx + 0.25;
        arr[b + 4] = ry + 1.3;
        arr[b + 5] = rz;
      }
      posAttr.needsUpdate = true;

      this.atatLightningFlash = Math.max(0, this.atatLightningFlash - dt * 2.8);
      if (rainLvl > 0.6 && Math.random() < dt * 0.22) {
        this.atatLightningFlash = 1.0;
      }
    } else {
      this.atatLightningFlash = 0;
    }

    // Hide Force Grab beams by default unless actively grabbing in Phase 2
    for (const fb of this.atatForceBolts) fb.bolt.visible = false;
    this.atatForceRing.visible = false;

    if (this.atatState === 'phase1_combat') {
      // Pulse glowing knee target rings
      this.atatKneeBeaconL.rotation.z += dt * 2.4;
      this.atatKneeBeaconR.rotation.z -= dt * 2.4;

      // Slight menacing stride sway while turning toward Mace
      const toP = _v1.copy(fp).sub(this.atatPos);
      const wantYaw = Math.atan2(toP.x, toP.z);
      this.atatYaw = dampAngle(this.atatYaw, wantYaw, 0.65, dt);
      this.atatGroup.rotation.set(0, this.atatYaw, 0);
      this.atatPivot.position.y = Math.abs(Math.sin(this.elapsed * 1.4)) * 0.35;

      // Check Mace's lightsaber melee swings hitting the AT-AT front legs/knees!
      this.meleeHitCD = Math.max(0, this.meleeHitCD - dt);
      if (p.mode === 'foot' && p.swing && this.meleeHitCD <= 0) {
        const kneeWorldL = this.atatKneeBeaconL.getWorldPosition(_v2);
        const kneeWorldR = this.atatKneeBeaconR.getWorldPosition(_v3);
        const hitL = segSegDist(p.bladeA, p.bladeB, kneeWorldL, kneeWorldL.clone().add(new THREE.Vector3(0, 4, 0))) < 3.6;
        const hitR = segSegDist(p.bladeA, p.bladeB, kneeWorldR, kneeWorldR.clone().add(new THREE.Vector3(0, 4, 0))) < 3.6;
        if (hitL || hitR) {
          this.meleeHitCD = 0.45;
          this.damageAtAtKnees(35, hitL ? kneeWorldL : kneeWorldR);
        }
      }

      // Heavy crimson chin-blaster volleys + deflectable secondary laser bolts
      this.atatFireCD -= dt;
      if (this.atatFireCD <= 0 && !p.dead && fp.distanceTo(this.atatPos) < 190) {
        this.atatFireCD = 2.25;
        const headPos = this.atatPos.clone().add(new THREE.Vector3(Math.sin(this.atatYaw) * 10, 14.5, Math.cos(this.atatYaw) * 10));
        const aimDir = _v1.copy(fp).add(new THREE.Vector3(0, 1.0, 0)).sub(headPos).normalize();
        // Dual chin lasers (slightly spread so Mace can dodge behind boulders or deflect!)
        for (const side of [-1, 1]) {
          const muzzle = headPos.clone().add(new THREE.Vector3(Math.cos(this.atatYaw) * side * 1.6, -1.2, -Math.sin(this.atatYaw) * side * 1.6));
          const vel = aimDir.clone();
          vel.x += (Math.random() - 0.5) * 0.06;
          vel.z += (Math.random() - 0.5) * 0.06;
          vel.normalize().multiplyScalar(54);
          this.game.bolts.fire(muzzle, vel, 'enemy', {
            color: 0xff2828,
            damage: 14,
            length: 4.2,
            width: 0.42,
            life: 3.5,
          });
        }
        this.game.audio.atatLaser(headPos);
      }
    } else if (this.atatState === 'phase2_grab') {
      // Phase 2: Force-Unleashed Force Grab Struggle (HOLD F / V / RMB / R2!)
      const inp = this.game.input;
      const dist = p.pos.distanceTo(this.atatPos);
      const grabHeld =
        p.mode === 'foot' &&
        dist < 60 &&
        (inp.down('KeyF') || inp.down('KeyV') || inp.mouseDown(2) || inp.pad.rt > 0.35 || inp.pad.lt > 0.35 || inp.padDown(PAD.Y));

      if (grabHeld) {
        this.atatStrugglePct = Math.min(100, this.atatStrugglePct + dt * 27);
        const u = this.atatStrugglePct / 100;

        // Visual Force-Unleashed cyan-white Force tethers from Mace's droid right hand to the AT-AT!
        const handPos = new THREE.Vector3();
        if (p.avatar.maceWinduSkin) {
          p.avatar.maceWinduSkin.getRightHandWorldPosition(handPos);
        } else {
          handPos.copy(p.pos).add(new THREE.Vector3(0, 1.4, 0));
        }

        const anchors = [
          this.atatPos.clone().add(new THREE.Vector3(0, 15.5, 0)),
          this.atatPos.clone().add(new THREE.Vector3(Math.sin(this.atatYaw) * 9, 14.5, Math.cos(this.atatYaw) * 9)),
          this.atatPos.clone().add(new THREE.Vector3(-Math.sin(this.atatYaw) * 6, 12.5, -Math.cos(this.atatYaw) * 6)),
        ];
        for (let i = 0; i < this.atatForceBolts.length; i++) {
          this.atatForceBolts[i].bolt.visible = true;
          this.atatForceBolts[i].bolt.setArc(handPos, anchors[i], this.atatForceBolts[i].pts, 1.2 + u * 1.4, 0.8 + u * 0.9, 1.15);
        }

        // Expanding Force shockwave ring pulsing out around Mace
        this.atatForceRing.visible = true;
        const rPulse = (this.elapsed * 2.2) % 1;
        this.atatForceRing.position.copy(p.pos).add(new THREE.Vector3(0, 1.1, 0));
        this.atatForceRing.scale.setScalar(0.6 + rPulse * 3.8);
        (this.atatForceRing.material as THREE.MeshBasicMaterial).opacity = (1 - rPulse) * 0.78;

        // AT-AT visibly tilts & shudders toward the western cliff edge!
        this.atatPivot.rotation.z = u * 0.42 + Math.sin(this.elapsed * 24) * 0.025;
        this.game.cam.shake(0.16 + u * 0.28);
        this.game.input.rumble(80, 0.3 + u * 0.5, 0.4 + u * 0.5);
        if (Math.random() < 0.35) {
          this.game.audio.forceGripHum();
          this.game.fx.burst(anchors[0], 0x80f0ff, 5, 10, { life: 0.42, gravity: 0 });
        }

        if (this.atatStrugglePct >= 100) {
          // Topple the AT-AT sideways off the stormy cliffs!
          this.atatState = 'toppling';
          this.atatToppleT = 0;
          this.atatExplTimer = 0;
          this.game.audio.spaceExplosion(1.9, this.atatPos);
          this.game.hud.flare('#b8f4ff', 0.92, 0.5, 0.5, 0.55);
          this.game.cam.shake(0.85);
          this.game.hud.toast('THE AT-AT IS GOING DOWN!', '#90f8ff');
        }
      } else {
        this.atatStrugglePct = Math.max(0, this.atatStrugglePct - dt * 8);
        this.atatPivot.rotation.z = lerp(this.atatPivot.rotation.z, (this.atatStrugglePct / 100) * 0.35, clamp(dt * 4, 0, 1));
      }
    } else if (this.atatState === 'toppling') {
      const dur = 3.2;
      this.atatToppleT += dt;
      const u = clamp(this.atatToppleT / dur, 0, 1);
      const easeIn = u * u;

      // Tip sideways (around longitudinal Z) and slide slightly toward the rocky surf while strictly clamping Y above terrain/water!
      this.atatPivot.rotation.z = lerp(0.42, 1.48, easeIn);
      this.atatPos.x -= dt * 3.8 * (1 - u * 0.4);
      const groundFloor = Math.max(tythonHeight(this.atatPos.x, this.atatPos.z), TYTHON_WATER_Y - 1.5);
      // Hull rests cleanly on top of rocks/surf (hull half-width ~4.4m -> never sinks endlessly!)
      this.atatPos.y = Math.max(groundFloor + 4.4 * easeIn, lerp(this.atatPos.y, groundFloor + 4.4, clamp(dt * 4, 0, 1)));
      this.atatGroup.position.copy(this.atatPos);

      this.atatExplTimer -= dt;
      if (this.atatExplTimer <= 0) {
        this.atatExplTimer = 0.32;
        const ep = this.atatPos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 10, 4 + Math.random() * 6, (Math.random() - 0.5) * 12));
        this.game.fx.burst(ep, 0xff8428, 38, 18, { life: 0.85 });
        this.game.fx.burst(new THREE.Vector3(this.atatPos.x, TYTHON_WATER_Y + 2, this.atatPos.z), 0xdaf6ff, 44, 22, { life: 1.0, gravity: 10 });
        this.game.debris.burst(ep, 5, 1.6, 36);
        this.game.audio.spaceExplosion(1.15, ep);
        this.game.cam.shake(0.48);
      }

      if (this.atatToppleT >= dur) {
        this.atatState = 'defeated';
        this.progress.atatDefeated = true;
        this.game.audio.dialogueChime('light');
        this.announceRebelBaseUpgrade();
        this.onMilestoneSaved?.(9, 'ACT III COMPLETE! AT-AT Defeated & A-Wing Unlocked at Rebel Base!');
        this.onAtAtDefeated?.();
      }
    }
  }

  private updateDynamicLights(_dt: number, fp: THREE.Vector3): void {
    if (this.act4Stage === 'monolith_epilogue') {
      const endKind = this.progress.act4Ending ?? 'light';
      this.fxLightA.color.setHex(endKind === 'dark' ? 0xd82868 : endKind === 'passive' ? 0xeef8ff : 0x72f4ff);
      this.fxLightA.position.copy(TYTHON_MONOLITH_POS).add(new THREE.Vector3(0, 14, -12));
      this.fxLightA.intensity = 5.0;
      this.fxLightB.color.setHex(endKind === 'dark' ? 0x9c32ff : 0xffe488);
      this.fxLightB.position.copy(this.game.player.pos).add(new THREE.Vector3(0, 4, 4));
      this.fxLightB.intensity = 2.8;
      return;
    }
    if (this.isAct4Active() || fp.distanceTo(TYTHON_MONOLITH_POS) < 95) {
      this.fxLightA.color.setHex(0xff203c);
      this.fxLightA.position.copy(
        this.darthJarJar?.group.visible
          ? this.darthJarJar.pos.clone().add(new THREE.Vector3(0, 2.4, 0))
          : TYTHON_MONOLITH_POS.clone().add(new THREE.Vector3(0, 12, -12)),
      );
      this.fxLightA.intensity = 3.6 + this.monolithLightningFlash * 4.5;
      this.fxLightB.color.setHex(0x9c48ff);
      this.fxLightB.position.copy(TYTHON_MONOLITH_POS).add(new THREE.Vector3(0, 18, 0));
      this.fxLightB.intensity = 2.8;
      return;
    }
    if (this.atatState === 'phase2_grab') {
      this.fxLightA.color.setHex(0x88f2ff);
      this.fxLightA.position.copy(this.game.player.pos).add(new THREE.Vector3(0, 2.5, 0));
      this.fxLightA.intensity = 4.2;
      this.fxLightB.color.setHex(0xff8438);
      this.fxLightB.position.copy(this.atatPos).add(new THREE.Vector3(0, 10, 0));
      this.fxLightB.intensity = 3.5 + this.atatLightningFlash * 4;
    } else if (fp.distanceTo(TYTHON_SITH_TEMPLE_POS) < 95) {
      this.fxLightA.color.setHex(0x48e0ff);
      this.fxLightA.position.copy(TYTHON_SITH_TEMPLE_POS).add(new THREE.Vector3(0, 5.5, 0));
      this.fxLightA.intensity = 3.2;
      this.fxLightB.color.setHex(0xff2838);
      this.fxLightB.position.copy(TYTHON_SITH_TEMPLE_POS).add(new THREE.Vector3(0, 12, 0));
      this.fxLightB.intensity = 2.8;
    } else if (fp.distanceTo(TYTHON_WHILLS_TEMPLE_POS) < 95) {
      this.fxLightA.color.setHex(0xffe078);
      this.fxLightA.position.copy(TYTHON_WHILLS_TEMPLE_POS).add(new THREE.Vector3(0, 8, 0));
      this.fxLightA.intensity = 3.2;
      this.fxLightB.intensity = 0;
    } else if (fp.distanceTo(TYTHON_HOME_POS) < 42) {
      this.fxLightA.color.setHex(0x90eeff);
      this.fxLightA.position.copy(TYTHON_WORKBENCH_POS).add(new THREE.Vector3(0, 3.2, 0));
      this.fxLightA.intensity = 2.6;
      this.fxLightB.intensity = 0;
    } else {
      this.fxLightA.intensity = 0;
      this.fxLightB.color.setHex(0xcce8ff);
      this.fxLightB.position.copy(fp).add(new THREE.Vector3(-40, 65, -20));
      this.fxLightB.intensity = this.atatLightningFlash * 5.0;
    }
  }
}
