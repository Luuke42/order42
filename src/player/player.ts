import * as THREE from 'three';
import type { Game } from '../game';
import { Avatar } from '../entities/avatar';
import { PAD } from '../core/input';
import { clamp, damp, dampAngle, segSegDist, wrapAngle } from '../core/math';
import {
  bladePose,
  poseAvatarToSaber,
  STANCES,
  Swing,
  swingForStance,
  type AttackWeight,
} from '../combat/saber';
import { getRecommendedStance, makeGlintSprite } from '../combat/glintFx';
import { loadSaberConfig, type SaberConfig } from '../core/saberConfig';
import { GlowingBolt } from '../fx/lightning';
import { WATER_LEVEL } from '../world/terrain';
import type { ForceProp } from '../world/builders';
import type { GroundEnemy, SaberHitInfo } from '../ai/enemies';
import type { MaceFootGroundInfo } from '../entities/maceWindu';
import {
  parallelTransportBasis,
  quatFromUpForward,
  resolveDominantSphericalBody,
  surfaceBasis,
  walkableNormalAt,
  walkablePos,
  type DominantSphericalResult,
  type SphericalBody,
} from '../missions/tythonSphere';

export interface SphericalObstacle {
  dir: THREE.Vector3;
  bodyId: 'tython' | 'ashla';
  radius: number;
  baseAlt: number;
  height: number;
  climbable?: boolean;
}

export type Mode = 'foot' | 'skate' | 'car' | 'ship' | 'hover';

export interface ForcePowerDef {
  id: 'speed' | 'push' | 'grab' | 'throw' | 'lightning';
  name: string;
  short: string;
  color: string;
}

export const FORCE_POWERS: ForcePowerDef[] = [
  { id: 'speed', name: 'Flash Speed', short: 'FLASH', color: '#ffe44d' },
  { id: 'push', name: 'Force Push', short: 'PUSH', color: '#5fe0ff' },
  { id: 'grab', name: 'Force Grab', short: 'GRAB', color: '#78f4ff' },
  { id: 'throw', name: 'Saber Throw', short: 'THROW', color: '#ff8a5c' },
  { id: 'lightning', name: 'Force Lightning', short: 'BOLT', color: '#9eb8ff' },
];

const _g = { h: 0, normal: new THREE.Vector3(), structure: false };
const _gVault = { h: 0, normal: new THREE.Vector3(), structure: false };
const _gFoot = { h: 0, normal: new THREE.Vector3(), structure: false };
const _h = new THREE.Vector3(), _d = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
const _pCamF = new THREE.Vector3(), _pCamR = new THREE.Vector3();
const _pWish = new THREE.Vector3(), _pTang = new THREE.Vector3();
const _pEast = new THREE.Vector3(), _pNorth = new THREE.Vector3();
const _pQuat = new THREE.Quaternion();
const _pUp = new THREE.Vector3(0, 1, 0);
const _pTmp = new THREE.Vector3();
const _pTmp2 = new THREE.Vector3();
const _pGoal = new THREE.Vector3();
const _pProbePos = new THREE.Vector3();
const _pProbeUp = new THREE.Vector3();
const _pHandTgt = new THREE.Vector3();
const _pPole = new THREE.Vector3();
const _pSpinDir = new THREE.Vector3();
const _pLeftVec = new THREE.Vector3();
const _pAimTmp = new THREE.Vector3();
const _pFootWL = new THREE.Vector3(), _pFootWR = new THREE.Vector3();
const _pSoleL = new THREE.Vector3(), _pSoleR = new THREE.Vector3();
const _pKneeDir = new THREE.Vector3(), _pFootLocal = new THREE.Vector3();
const _pTipVel = new THREE.Vector3(), _pRearVel = new THREE.Vector3();
const _pHitFrom = new THREE.Vector3(), _pHitSweep = new THREE.Vector3(), _pHitImpact = new THREE.Vector3();
const _pRearTip = new THREE.Vector3();
const _pHitInfo: SaberHitInfo = {
  from: _pHitFrom,
  sweepDir: _pHitSweep,
  impactPos: _pHitImpact,
  hitZone: 'torso',
  arc: 'slash',
  heavy: false,
  forceMag: 1,
};
const _worldUp = new THREE.Vector3(0, 1, 0);

/** Zero-allocation closest point on segment B (p2->q2) to segment A (p1->q1). */
function closestPointOnSegB(
  p1: THREE.Vector3,
  q1: THREE.Vector3,
  p2: THREE.Vector3,
  q2: THREE.Vector3,
  out: THREE.Vector3,
): THREE.Vector3 {
  const d1x = q1.x - p1.x, d1y = q1.y - p1.y, d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x, d2y = q2.y - p2.y, d2z = q2.z - p2.z;
  const rx = p1.x - p2.x, ry = p1.y - p2.y, rz = p1.z - p2.z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;
  let t = 0.5;
  if (e > 1e-8) {
    if (a <= 1e-8) {
      t = clamp(f / e, 0, 1);
    } else {
      const c = d1x * rx + d1y * ry + d1z * rz;
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      const s = denom > 1e-8 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = clamp((b * s + f) / e, 0, 1);
    }
  }
  return out.set(p2.x + d2x * t, p2.y + d2y * t, p2.z + d2z * t);
}
const _pDomRes: DominantSphericalResult = {
  body: null as unknown as SphericalBody,
  up: new THREE.Vector3(0, 1, 0),
  dist: 0,
  surfaceR: 0,
  walkableR: 0,
  alt: 0,
  walkableAlt: 0,
  gravityStrength: 0,
};

/** Humanoid player avatar + on-foot movement + Jedi Academy-style energy-blade combat. */
export class Player {
  mode: Mode = 'foot';
  avatar: Avatar;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = Math.PI;
  /** Live spherical surface tangent basis (equals (0,1,0)/(sin,0,cos) in flat modes; parallel-transported on spherical planets). */
  surfUp = new THREE.Vector3(0, 1, 0);
  surfFwd = new THREE.Vector3(0, 0, -1);
  surfRight = new THREE.Vector3(1, 0, 0);
  private sphInit = false;
  grounded = true;
  swimming = false;
  health = 100;
  force = 100;
  lastHurt = -99;
  dead = false;
  deadT = 0;
  respawnPoint = new THREE.Vector3();

  // Ghost of Tsushima 4-Stance Counter Lightsaber Combat
  saberLocked = false; // True in Act I of Escape the Order (Force-only tutorial without lightsaber)
  onForcePush?: (origin: THREE.Vector3, dir: THREE.Vector3) => void;
  stance = 0; // 0=Medium (Single), 1=Fast (Shoto), 2=Double (Staff), 3=Heavy (Crossguard)
  private lastNonStaffStance = 0;
  vaapadResonance = 0; // 0..100 Form VII Moon-Vaapad resonance gauge (>85 = Abyss Edge)
  resolve = 2.0; // 0..4 Golden Resolve Orbs (Heavenly Strike / Force Breath Heal)
  readonly maxResolve = 4.0;
  stanceWheelOpen = false;
  recommendedStance = 0;
  recommendedTarget: GroundEnemy | null = null;
  recommendedReason = '';
  wrongStancePulseT = 0;
  perfectRiposteWindow = 0; // 1.1s window after Perfect Parry for lightning counter-slash
  perfectDodgeCounterWindow = 0; // 1.0s window after Perfect Dodge for blazing sidestep slash
  private riposteTarget: GroundEnemy | null = null;
  private zanshinT = 0;
  private blockRealStart = -99;
  private evadeRealStart = -99;
  private heavenlyStrikeCD = 0;
  private resolveHealCD = 0;
  private glintFlashSpr: THREE.Sprite;
  private glintFlashT = 0;
  private glintFlashDur = 0.28;
  private dodgeRingMesh: THREE.Mesh;
  private dodgeRingT = 0;
  private blueGlintPrewarm: THREE.Sprite;
  private redGlintPrewarm: THREE.Sprite;
  forcePower = 2; // 0: Flash, 1: Push, 2: Grab, 3: Saber Throw, 4: Lightning
  swing: Swing | null = null;
  lockTarget: GroundEnemy | null = null;
  private arkhamTarget: GroundEnemy | null = null;
  private arkhamDashT = 0;
  private queuedHeavy = false;
  private padRtHoldT = 0;
  private padRtWasDown = false;
  private padRtPickedStance = false;
  private padBumperPending: -1 | 0 | 1 = 0;
  private padBumperTimer = 0;
  // Contextual Ledge-Mantle / Low-Obstacle Vault state
  private vaultT = 0;
  private vaultDur = 0.28;
  private vaultCD = 0;
  private vaultStart = new THREE.Vector3();
  private vaultEnd = new THREE.Vector3();
  private vaultUp = new THREE.Vector3(0, 1, 0);
  // Spherical obstacle colliders (e.g. Tython temple pillars, walls, towers)
  sphericalObstacles: SphericalObstacle[] = [];
  private saberConfig: SaberConfig = loadSaberConfig();

  // Boomerang Lightsaber Throw state (works with single blade AND Dual-Blade Staff!)
  saberThrow: {
    pos: THREE.Vector3;
    dir: THREE.Vector3;
    traveled: number;
    returning: boolean;
    spinAngle: number;
    hitOut: Set<object>;
    hitBack: Set<object>;
    whooshCD: number;
  } | null = null;
  private saberThrowCD = 0;
  private chain = 0;
  private prevSwingWeight: AttackWeight | null = null;
  private comboHasLight = false;
  private comboHasHeavy = false;
  private recoverT = 0;
  private queued = false;
  private attackHeld = false;
  private heavyHeld = false;
  blockHeld = false;
  blockZoom = 0;

  // "The Flash" Super Speed (Speed Force) & Glowing Lightning
  flashActive = false;
  flashIntensity = 0; // 0..1 smooth visual/audio/FOV intensity
  private flashCharge = 0;
  private flashBank = 0;
  private flashWaterRun = false;
  private flashZapCD = 0;
  private flashSparkAcc = 0;
  private flashBoltTimer = 0;
  private flashBolts: { bolt: GlowingBolt; pts: Float32Array }[] = [];
  private flashLight: THREE.PointLight;
  private flashAttackCD = 0;
  private flashStrikeT = 0;
  private flashStrikeOrigin = new THREE.Vector3();
  private flashStrikeTargets: THREE.Vector3[] = [];
  private flashStrikeBolts: { bolt: GlowingBolt; pts: Float32Array }[] = [];
  private flashShockRing: THREE.Mesh;

  // Sustained Force Lightning power (4 primary + 3 chain-hop glowing plasma arcs!)
  private forceLightningActive = false;
  private forceLightningBolts: { bolt: GlowingBolt; pts: Float32Array }[] = [];
  private forceLightningChainArcs: { from: THREE.Vector3; to: THREE.Vector3 }[] = [];
  private forceLightningTickCD = 0;
  private forceLightningLight: THREE.PointLight;

  // Force Unleashed Telekinesis (Force Grip & Throw)
  gripTarget: { kind: 'prop'; prop: ForceProp } | { kind: 'enemy'; enemy: GroundEnemy } | null = null;
  private gripHeld = false;
  private gripHoldT = 0;
  private gripDist = 7.5;
  private gripHeightOff = 1.6;
  private gripSideOff = 0;
  private gripVel = new THREE.Vector3();
  private gripPrevPos = new THREE.Vector3();
  private gripThrowDir = new THREE.Vector3();
  private gripRing: THREE.Mesh;
  private gripBeam: GlowingBolt;
  private gripBeamPts = new Float32Array(11 * 3);
  private gripAudioCD = 0;
  private gripWallCD = 0;
  private gripHitCD = new Map<object, number>();
  private blockBlend = 0;
  private blockStartTime = -99;
  private autoBlock = 0;
  private spinCD = 0;
  private pushCD = 0;
  private rollT = 0;
  private rollCD = 0;
  private rollDir = new THREE.Vector3();
  private evadeT = 0;
  private evadeDir = new THREE.Vector3();
  private lastEvadeTapT = -99;
  private jumpQueued = false;
  private airJumps = 1;
  private doubleJumpT = 0;
  private doubleJumpYaw = 0;
  private sprintHeld = false;
  private sprintPoseBlend = 0;
  private jogArmedBlend = 0;
  private parryDeflectT = 0;
  private blockImpactT = 0;
  private lastSaberHitT = -99;
  private lastForceCastT = -99;
  private lastForceKind: ForcePowerDef['id'] | '' = '';
  private propBumpCD = 0;
  private bladeActive = false;
  private lastTwistYaw = 0;
  private lastTwistPitch = 0;
  private smoothHilt = new THREE.Vector3();
  private smoothDir = new THREE.Vector3(0, 1, 0);
  private hasSmoothSaber = false;
  private prevTipW = new THREE.Vector3();
  private prevRearW = new THREE.Vector3();
  private coverHintCD = 0;
  private scorchAudioCD = 0;
  // Smooth full-body pose damping, landing squash absorption, turn banking, head look & Force push depth
  private smoothBodyY = 0;
  private smoothSlopeDrop = 0;
  private smoothBodyRx = 0;
  private smoothBodyRy = 0;
  private smoothBodyRz = 0;
  private footGroundInfo: MaceFootGroundInfo = {
    leftNormal: new THREE.Vector3(0, 1, 0),
    rightNormal: new THREE.Vector3(0, 1, 0),
    leftGroundH: 0,
    rightGroundH: 0,
    worldUp: new THREE.Vector3(0, 1, 0),
    grounded: false,
  };
  private wasGroundedAnim = true;
  private prevAirVertVel = 0;
  private landCompress = 0;
  private stopPlantT = 0;
  private accelLeanFwd = 0;
  private prevFrameYaw = Math.PI;
  private prevFrameFwd = new THREE.Vector3(0, 0, -1);
  private turnBank = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private forcePushAnimT = 0;
  private forcePushAnimDur = 0.44;
  private forcePushCombo = false;
  readonly bladeA = new THREE.Vector3();
  readonly bladeB = new THREE.Vector3();

  get lightningActive(): boolean { return this.forceLightningActive; }
  get isVaapad(): boolean { return !!STANCES[this.stance]?.isVaapad; }
  get inAbyssEdge(): boolean { return this.isVaapad && this.vaapadResonance >= 85; }

  constructor(private game: Game) {
    this.avatar = new Avatar({ main: 0xc8c2b6, joints: 0x242830, blade: 0xa84cff, bladeLight: true, jeans: true, gear: true });
    this.applySaberConfig(this.saberConfig);
    game.scene.add(this.avatar.root);
    game.scene.add(this.avatar.saber.trail);

    // 3D Speed Force glowing golden plasma lightning streams around the player
    const boltColors = [0xffe44d, 0xffaa22, 0xfff6b8, 0xffc830, 0xff8818];
    const segs = 12;
    for (let i = 0; i < boltColors.length; i++) {
      const pts = new Float32Array((segs + 1) * 3);
      const bolt = new GlowingBolt(segs, boltColors[i], 0.042, 0.24, 0xffffff);
      game.scene.add(bolt.group);
      this.flashBolts.push({ bolt, pts });
    }
    this.flashLight = new THREE.PointLight(0xffcb38, 0, 14, 2);
    game.scene.add(this.flashLight);

    // Spectacular Flash Sprint Lightning Strike web (8 crisp glowing plasma arcs + expanding shockwave ring)
    const strikeCols = [0x68f0ff, 0xffe44d, 0x48d8ff, 0xffaa22, 0x9ef6ff, 0xfff088, 0x45d8ff, 0xffc830];
    for (let i = 0; i < strikeCols.length; i++) {
      const pts = new Float32Array(15 * 3);
      const bolt = new GlowingBolt(14, strikeCols[i], 0.055, 0.24, 0xffffff);
      game.scene.add(bolt.group);
      this.flashStrikeBolts.push({ bolt, pts });
    }
    this.flashShockRing = new THREE.Mesh(
      new THREE.RingGeometry(0.72, 1.0, 36).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffe870, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.flashShockRing.visible = false;
    game.scene.add(this.flashShockRing);

    // Sustained Force Lightning power arcs (4 primary + 3 chain-hop electric blue-violet plasma bolts!)
    const flCols = [0x58c8ff, 0x90a8ff, 0x48e0ff, 0x7098ff, 0x7ef2ff, 0xa8c2ff, 0x5ce4ff];
    for (let i = 0; i < flCols.length; i++) {
      const pts = new Float32Array(13 * 3);
      const bolt = new GlowingBolt(12, flCols[i], i < 4 ? 0.068 : 0.052, i < 4 ? 0.34 : 0.24, 0xffffff);
      game.scene.add(bolt.group);
      this.forceLightningBolts.push({ bolt, pts });
    }
    this.forceLightningLight = new THREE.PointLight(0x70c8ff, 0, 15, 2);
    game.scene.add(this.forceLightningLight);

    // Force Unleashed Telekinesis aura ring + glowing cyan energy tether beam
    this.gripRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.95, 0.06, 8, 28).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x58d8ff, transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.gripRing.visible = false;
    game.scene.add(this.gripRing);
    this.gripBeam = new GlowingBolt(10, 0x58d8ff, 0.036, 0.20, 0xd8f8ff);
    game.scene.add(this.gripBeam.group);

    // Prewarmed additive Ghost of Tsushima Perfect Parry / Dodge / Resolve FX (ZERO dynamic lights!)
    this.glintFlashSpr = makeGlintSprite('gold');
    game.scene.add(this.glintFlashSpr);
    this.blueGlintPrewarm = makeGlintSprite('blue');
    this.redGlintPrewarm = makeGlintSprite('red');
    game.scene.add(this.blueGlintPrewarm, this.redGlintPrewarm);
    this.dodgeRingMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.88, 1.0, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0x6ef4ff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.dodgeRingMesh.visible = false;
    game.scene.add(this.dodgeRingMesh);
  }

  /** Return saber, Glint & Force ability FX objects so Game.prepareAndVerifyMission compiles all shaders behind the loader. */
  getPrewarmObjects(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [
      this.avatar.saber.group,
      this.avatar.saber.blade,
      this.avatar.saber.trail,
      this.flashShockRing,
      this.gripRing,
      this.gripBeam.group,
      this.glintFlashSpr,
      this.blueGlintPrewarm,
      this.redGlintPrewarm,
      this.dodgeRingMesh,
    ];
    if (this.flashBolts[0]) out.push(this.flashBolts[0].bolt.group);
    if (this.forceLightningBolts[0]) out.push(this.forceLightningBolts[0].bolt.group);
    return out;
  }

  /** Hide Speed Force, Force Lightning & Force Grip visuals immediately. */
  clearFlashVisuals() {
    this.flashActive = false;
    this.flashIntensity = 0;
    this.flashCharge = 0;
    this.flashBank = 0;
    this.flashWaterRun = false;
    this.forceLightningActive = false;
    this.blockZoom = 0;
    this.arkhamTarget = null;
    this.arkhamDashT = 0;
    this.saberThrow = null;
    for (const b of this.flashBolts) b.bolt.visible = false;
    for (const b of this.forceLightningBolts) b.bolt.visible = false;
    this.flashLight.intensity = 0;
    this.forceLightningLight.intensity = 0;
    this.releaseForceGrip(false);
    this.smoothBodyY = 0;
    this.smoothBodyRx = 0;
    this.smoothBodyRy = 0;
    this.smoothBodyRz = 0;
    this.landCompress = 0;
    this.turnBank = 0;
    this.forcePushAnimT = 0;
    this.avatar.body.position.set(0, 0, 0);
    this.avatar.body.rotation.set(0, 0, 0);
  }

  /** Active radial up vector (`surfUp` on spherical planets, `(0,1,0)` in flat worlds). */
  upVec(out = new THREE.Vector3()): THREE.Vector3 {
    return this.game.isInSphericalMode() && this.sphInit ? out.copy(this.surfUp) : out.set(0, 1, 0);
  }

  private faceTangentDir(dirWorld: THREE.Vector3): void {
    const up = this.upVec(_pUp);
    _pTmp.copy(dirWorld).addScaledVector(up, -dirWorld.dot(up));
    if (_pTmp.lengthSq() <= 1e-6) return;
    _pTmp.normalize();
    if (this.game.isInSphericalMode() && this.sphInit) {
      this.surfFwd.copy(_pTmp);
      this.surfRight.crossVectors(this.surfFwd, this.surfUp).normalize();
      surfaceBasis(this.surfUp, _pEast, _pNorth);
      this.yaw = Math.atan2(this.surfFwd.dot(_pEast), -this.surfFwd.dot(_pNorth));
    } else {
      this.yaw = Math.atan2(_pTmp.x, _pTmp.z);
    }
  }

  private setTangentVel(dirWorld: THREE.Vector3, speed: number): void {
    const up = this.upVec(_pUp);
    const vRad = this.vel.dot(up);
    _pTmp.copy(dirWorld).addScaledVector(up, -dirWorld.dot(up));
    if (_pTmp.lengthSq() > 1e-6) _pTmp.normalize();
    this.vel.copy(_pTmp).multiplyScalar(speed).addScaledVector(up, vRad);
  }

  setSphericalObstacles(list: SphericalObstacle[]): void {
    this.sphericalObstacles = list;
  }

  clearSphericalObstacles(): void {
    this.sphericalObstacles = [];
  }

  /** Backward-compatible alias for any callers referencing `.humanoid`. */
  get humanoid() { return this.avatar; }
  get saberOn() { return this.avatar.saber.on; }
  get forward() {
    if (this.game.isInSphericalMode() && this.sphInit) return this.surfFwd.clone();
    return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }
  get isRolling() { return this.rollT > 0 || this.evadeT > 0; }

  place(x: number, z: number, yaw: number, fromY = 500) {
    const g = this.game.phys.ground(x, z, fromY, _g);
    const minY = this.game.phys.suppressIsland ? g.h : Math.max(g.h, WATER_LEVEL - 1.4);
    this.pos.set(x, minY, z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.surfUp.set(0, 1, 0);
    this.surfFwd.set(Math.sin(yaw), 0, Math.cos(yaw));
    this.surfRight.set(-Math.cos(yaw), 0, Math.sin(yaw));
    this.sphInit = false;
    this.prevFrameYaw = yaw;
    this.prevFrameFwd.copy(this.surfFwd);
    this.wasGroundedAnim = true;
    this.prevAirVertVel = 0;
    this.landCompress = 0;
    this.turnBank = 0;
    this.smoothBodyY = 0;
    this.smoothBodyRx = 0;
    this.smoothBodyRy = 0;
    this.smoothBodyRz = 0;
    this.game.cam.yaw = yaw;
    this.avatar.jeans?.reset();
    this.avatar.gear?.reset();
  }

  /** Place player cleanly on a 3D spherical body (Tython or Moon Ashla) along unit direction `dir`. */
  placeOnSphere(body: SphericalBody, dir: THREE.Vector3, yaw: number, extraAlt = 0): void {
    this.surfUp.copy(dir).normalize();
    walkablePos(body, this.surfUp, extraAlt, this.pos);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    surfaceBasis(this.surfUp, _pEast, _pNorth);
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    this.surfFwd
      .set(
        -_pNorth.x * cy + _pEast.x * sy,
        -_pNorth.y * cy + _pEast.y * sy,
        -_pNorth.z * cy + _pEast.z * sy,
      )
      .normalize();
    this.surfRight.crossVectors(this.surfFwd, this.surfUp).normalize();
    this.sphInit = true;
    this.grounded = extraAlt <= 0.25;
    this.wasGroundedAnim = this.grounded;
    this.prevAirVertVel = 0;
    this.landCompress = 0;
    this.turnBank = 0;
    this.prevFrameYaw = yaw;
    this.prevFrameFwd.copy(this.surfFwd);
    this.smoothBodyY = 0;
    this.smoothBodyRx = 0;
    this.smoothBodyRy = 0;
    this.smoothBodyRz = 0;
    this.game.cam.resetSphericalBasis(this.surfUp);
    this.game.cam.yaw = yaw;
    this.avatar.root.position.copy(this.pos);
    quatFromUpForward(this.surfUp, this.surfFwd, this.avatar.root.quaternion);
    this.avatar.jeans?.reset();
    this.avatar.gear?.reset();
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3) {
    if (this.game.isInSphericalMode()) {
      a.copy(this.pos).addScaledVector(this.surfUp, 0.25);
      b.copy(this.pos).addScaledVector(this.surfUp, 1.65);
    } else {
      a.copy(this.pos).y += 0.25;
      b.copy(this.pos).y += 1.65;
    }
  }

  /** Toggle weaponless Force-only mode (hides lightsaber and locks saber attacks/ignitions). */
  setSaberLocked(locked: boolean) {
    this.saberLocked = locked;
    if (locked) {
      this.avatar.saber.on = false;
      this.avatar.saber.group.visible = false;
      this.swing = null;
      this.saberThrow = null;
      this.blockHeld = false;
      this.blockZoom = 0;
    }
  }

  /** Apply a Fallen-Order Lightsaber Workbench configuration live onto the player's saber & matching stance. */
  applySaberConfig(cfg: SaberConfig) {
    this.saberConfig = { ...cfg };
    const formToStance: Record<SaberConfig['bladeConfig'], number> = {
      single: 0,
      shoto: 1,
      staff: 2,
      crossguard: 3,
    };
    const mappedStance = formToStance[cfg.bladeConfig] ?? 0;
    this.stance = mappedStance;
    if (mappedStance !== 2) this.lastNonStaffStance = mappedStance;
    this.avatar.saber.applySaberConfig(cfg);
  }

  /** Opponent the orbit camera should frame when hard locked-on (mouse always remains free). */
  getCameraTrackTarget(): GroundEnemy | null {
    if (this.lockTarget && this.lockTarget.alive) return this.lockTarget;
    return null;
  }

  /** Earn Golden Resolve Orbs (0..4) with subtle chime on crossing an integer orb threshold. */
  addResolve(amount: number) {
    if (amount <= 0) return;
    const prevOrbs = Math.floor(this.resolve + 1e-4);
    this.resolve = clamp(this.resolve + amount, 0, this.maxResolve);
    const nextOrbs = Math.floor(this.resolve + 1e-4);
    if (nextOrbs > prevOrbs) {
      this.game.audio.resolveGain();
    }
  }

  canResolveHeal(): boolean {
    return this.resolve >= 1.0 && this.health < 99.5 && this.resolveHealCD <= 0;
  }

  /** Spirit / Force Breath Heal (H / D-Pad Down, costs 1 Resolve): +45 HP + emerald-cyan Force pulse. */
  triggerResolveHeal(): boolean {
    if (!this.canResolveHeal() || this.dead) return false;
    this.resolve = Math.max(0, this.resolve - 1.0);
    this.resolveHealCD = 0.75;
    this.health = Math.min(100, this.health + 45);
    this.force = Math.min(100, this.force + 20);
    const up = this.upVec(_pUp);
    const mid = this.pos.clone().addScaledVector(up, 1.1);
    this.game.fx.burst(mid, 0x58ffb8, 38, 7.5, { life: 0.48, gravity: -3 });
    this.game.fx.burst(mid, 0x70f0ff, 22, 5.5, { life: 0.42, gravity: -2 });
    this.triggerDodgeRing(0x58ffb8);
    this.game.hud.flare('#66ffb8', 0.56, 0.5, 0.48, 0.34);
    this.game.audio.resolveHeal();
    this.game.input.rumble(120, 0.35, 0.45);
    this.game.hud.flashCombatBanner('FORCE BREATH +45 HP', '#66f0a8');
    return true;
  }

  /** Heavenly Strike (R / G / LB+RB, costs 1 Resolve): unstoppable golden-violet lightning iaido dash-slash! */
  triggerHeavenlyStrike(): boolean {
    if (this.dead || this.saberLocked || this.resolve < 1.0 || this.heavenlyStrikeCD > 0) return false;
    const sab = this.avatar.saber;
    if (!sab.on) this.avatar.setSaberOn(true, this.game.audio, this.pos);
    this.resolve = Math.max(0, this.resolve - 1.0);
    this.heavenlyStrikeCD = 0.9;
    this.perfectRiposteWindow = 0;
    this.perfectDodgeCounterWindow = 0;

    const mv = this.game.input.move();
    const target = this.findArkhamTarget(mv.x, mv.y);
    const up = this.upVec(_pUp);
    if (target) {
      const toE = _d.copy(target.pos).sub(this.pos);
      if (toE.lengthSq() > 0.04) this.faceTangentDir(toE);
      this.arkhamTarget = target;
      this.arkhamDashT = clamp((toE.length() - 1.1) / 20, 0.10, 0.28);
    }
    this.setTangentVel(this.forward, 17.5);

    this.swing = {
      u: new THREE.Vector3(0.92, -0.36, 0).normalize(),
      t: 0,
      dur: 0.56,
      dmg: 112,
      staggerDmg: 95,
      stanceId: this.stance,
      kind: 'heavenly_strike',
      arc: 'iaido_dash',
      weight: 'heavy',
      unblockable: true,
      hit: new Set(),
      chain: 2,
      name: 'heavenly strike',
      lungeDone: true,
      whooshed: true,
      spinFinisher: true,
      bodyDip: 0.28,
      bodyLeanX: -0.18,
      bodyLeanZ: 0.40,
      lungeStride: 1.0,
    };

    const mid = this.pos.clone().addScaledVector(up, 1.15);
    this.triggerGlintFlash(mid, 0.34);
    this.triggerDodgeRing(0xffe068);
    this.game.fx.burst(mid, 0xffe468, 46, 11, { life: 0.44, gravity: 0 });
    this.game.fx.burst(mid, 0xc870ff, 34, 9.5, { life: 0.40, gravity: 0 });
    this.game.fx.flash(mid, 0xfff4c0, 0.42, 0.14);
    this.game.hud.flare('#ffe478', 0.78, 0.5, 0.48, 0.38);
    this.game.audio.heavenlyStrike(mid);
    this.game.triggerSlowMo(0.24, 0.26);
    this.game.cam.shake(0.55);
    this.game.cam.punchFov(2.2);
    this.game.input.rumble(210, 0.85, 0.95);
    this.game.hud.flashCombatBanner('HEAVENLY STRIKE!', '#ffe478');
    return true;
  }

  /** Called whenever a ground enemy falls: grant +0.35 Resolve & trigger Zanshin blade-flick if group cleared! */
  onEnemyDefeated(_at: THREE.Vector3) {
    this.addResolve(0.35);
    let otherNear = false;
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      if (e.pos.distanceToSquared(this.pos) < 11 * 11) {
        otherNear = true;
        break;
      }
    }
    if (!otherNear && this.saberOn) {
      this.zanshinT = 1.25;
      this.game.triggerSlowMo(0.22, 0.36);
    }
  }

  private triggerGlintFlash(at: THREE.Vector3, dur = 0.30) {
    this.glintFlashSpr.position.copy(at);
    this.glintFlashSpr.visible = true;
    this.glintFlashT = dur;
    this.glintFlashDur = dur;
  }

  private triggerDodgeRing(hexColor: number) {
    const up = this.upVec(_pUp);
    this.dodgeRingMesh.position.copy(this.pos).addScaledVector(up, 0.14);
    this.dodgeRingMesh.quaternion.setFromUnitVectors(_worldUp, up);
    (this.dodgeRingMesh.material as THREE.MeshBasicMaterial).color.setHex(hexColor);
    this.dodgeRingMesh.scale.setScalar(0.55);
    this.dodgeRingMesh.visible = true;
    this.dodgeRingT = 0.34;
  }

  /** Returns the active lock-on target or nearest live Duelist / attacking enemy within melee range. */
  getActiveDuelTarget(): GroundEnemy | null {
    if (this.lockTarget && this.lockTarget.alive) return this.lockTarget;
    let best: GroundEnemy | null = null;
    let bestD = 16.0;
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      if (e.attackTelegraph) {
        const d = e.pos.distanceTo(this.pos);
        if (d < 12.0) return e;
      }
      if (e.kind !== 'duelist') continue;
      const d = e.pos.distanceTo(this.pos);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }

  /** True if the player blocks an incoming melee/ranged attack from `from`. Double-Blade Staff covers 360 deg! */
  isBlocking(from: THREE.Vector3): boolean {
    if (this.mode !== 'foot' || this.dead || this.isRolling || !this.saberOn || this.avatar.saber.extended < 0.85) return false;
    if (this.swing && this.swing.kind !== 'normal' && this.swing.kind !== 'heavy') return false;
    if (this.swing && this.swing.t / this.swing.dur < 0.72) return false;
    // Double-Blade Staff (Stance 2): 360-deg simultaneous multi-bolt deflection arc!
    if (this.stance === 2 && this.blockHeld) return true;
    const up = this.upVec(_pUp);
    _d.copy(from).sub(this.pos);
    _d.addScaledVector(up, -_d.dot(up));
    if (_d.lengthSq() < 1e-6) return true;
    _d.normalize();
    const c = _d.dot(this.forward);
    return c > (this.blockHeld ? -0.45 : 0.20);
  }

  /** Ghost of Tsushima Perfect Parry window: manual block tapped within 0.15s before impact. */
  isPerfectParry(): boolean {
    return this.blockHeld && (performance.now() * 0.001 - this.blockRealStart) <= 0.15;
  }

  /** Ghost of Tsushima Standard Parry window: manual block tapped within 0.32s before impact. */
  isTimedParry(): boolean {
    return this.blockHeld && (performance.now() * 0.001 - this.blockRealStart) <= 0.32;
  }

  private triggerPerfectDodge(attacker?: GroundEnemy | null) {
    this.evadeT = Math.max(this.evadeT, 0.24);
    this.perfectDodgeCounterWindow = 1.0;
    this.riposteTarget = attacker ?? null;
    this.addResolve(1.0);
    this.force = Math.min(100, this.force + 22);
    const up = this.upVec(_pUp);
    const mid = this.pos.clone().addScaledVector(up, 1.15);
    this.triggerGlintFlash(mid, 0.30);
    this.triggerDodgeRing(0x6ef4ff);
    this.game.fx.burst(mid, 0x68f0ff, 36, 8.2, { life: 0.40, gravity: 0 });
    this.game.fx.burst(mid, 0xffe478, 20, 6.2, { life: 0.34, gravity: 0 });
    this.game.hud.flare('#68f4ff', 0.68, 0.5, 0.48, 0.32);
    this.game.audio.perfectDodgeWhoosh(mid);
    this.game.triggerSlowMo(0.32, 0.20);
    this.game.cam.shake(0.30);
    this.game.input.rumble(145, 0.60, 0.72);
    this.game.hud.flashCombatBanner('PERFECT DODGE!', '#68f0ff');
    // Agile sidestep flank around the attacker
    if (attacker && attacker.alive) {
      const toA = _d.copy(attacker.pos).sub(this.pos);
      toA.addScaledVector(up, -toA.dot(up));
      if (toA.lengthSq() > 0.01) {
        toA.normalize();
        this.faceTangentDir(toA);
        this.evadeDir.crossVectors(toA, up).normalize();
      }
      attacker.onPerfectDodged?.();
    }
  }

  /**
   * Resolve an incoming Ghost of Tsushima Blue Glint (parryable) or Red Glint (unblockable) melee strike.
   */
  resolveIncomingStrike(
    from: THREE.Vector3,
    dmg: number,
    glint: 'blue' | 'red' = 'blue',
    attacker?: GroundEnemy,
  ): 'perfect_parry' | 'parry' | 'perfect_dodge' | 'dodge' | 'block' | 'hit' {
    if (this.dead) return 'hit';
    const nowReal = performance.now() * 0.001;
    const evadeAge = nowReal - this.evadeRealStart;

    // 1. Perfect Dodge (works on BOTH Red Glint unblockables and Blue Glint strikes within 0.22s!)
    if (this.evadeT > 0 && evadeAge <= 0.22) {
      this.triggerPerfectDodge(attacker);
      return 'perfect_dodge';
    }
    if (this.isRolling) {
      return 'dodge';
    }

    // 2. Red Glint: Unblockable -- cannot be blocked or parried!
    if (glint === 'red') {
      this.takeDamage(dmg);
      return 'hit';
    }

    // 3. Heavy Crossguard Stance Heavy Wind-up Auto-Parry vs spinning double-blade / polearm strikes!
    if (
      this.stance === 3 &&
      this.swing?.windAutoParry &&
      this.swing.t <= this.swing.dur * 0.44 &&
      attacker?.isDoubleBlade
    ) {
      const mid = this.pos.clone().setY(this.pos.y + 1.25).addScaledVector(this.forward, 0.8);
      this.addResolve(0.5);
      this.force = Math.min(100, this.force + 18);
      this.game.fx.burst(mid, 0xc870ff, 42, 8.8, { life: 0.42 });
      this.game.fx.flash(mid, 0xffffff, 1.2, 0.16);
      this.game.audio.parryChime(mid);
      this.game.audio.clash(mid);
      this.game.hitStop(0.055);
      this.game.cam.shake(0.36);
      this.game.hud.flashCombatBanner('CROSSGUARD AUTO-PARRY!', '#c870ff');
      return 'parry';
    }

    // 4. Blue Glint Block / Parry / Perfect Parry
    const canBlock = this.isBlocking(from);
    if (!canBlock) {
      this.takeDamage(dmg);
      return 'hit';
    }
    const mid = this.pos.clone().setY(this.pos.y + 1.25).addScaledVector(this.forward, 0.75);
    if (this.isPerfectParry()) {
      this.autoBlock = 1;
      this.addResolve(1.0);
      this.force = Math.min(100, this.force + 25);
      if (this.isVaapad) this.vaapadResonance = Math.min(100, this.vaapadResonance + 30);
      this.perfectRiposteWindow = 1.1;
      this.riposteTarget = attacker ?? null;
      this.parryDeflectT = 0.28;
      this.triggerGlintFlash(mid, 0.34);
      this.game.fx.burst(mid, 0xfff0a0, 74, 10.5, { life: 0.50 });
      this.game.fx.burst(mid, 0x80f8ff, 34, 8.5, { life: 0.42 });
      this.game.fx.flash(mid, 0xffffff, 1.65, 0.22);
      this.game.hud.flare('#ffe888', 0.82, 0.5, 0.48, 0.38);
      this.game.audio.perfectParryChime(mid);
      this.game.audio.clash(mid);
      this.game.triggerSlowMo(0.28, 0.22);
      this.game.cam.shake(0.54);
      this.game.input.rumble(185, 0.82, 0.92);
      this.game.hud.flashCombatBanner('PERFECT PARRY!', '#ffe478');
      return 'perfect_parry';
    }
    if (this.isTimedParry()) {
      this.autoBlock = 1;
      this.parryDeflectT = 0.24;
      this.addResolve(0.4);
      this.force = Math.min(100, this.force + 18);
      if (this.isVaapad) this.vaapadResonance = Math.min(100, this.vaapadResonance + 18);
      this.game.fx.burst(mid, 0x90ffff, 52, 9.0, { life: 0.44 });
      this.game.fx.flash(mid, 0xffffff, 1.25, 0.16);
      this.game.hud.flare('#7ef4ff', 0.62, 0.5, 0.48, 0.30);
      this.game.audio.parryChime(mid);
      this.game.audio.clash(mid);
      this.game.hitStop(0.056);
      this.game.cam.shake(0.38);
      this.game.input.rumble(135, 0.65, 0.72);
      this.game.hud.flashCombatBanner('PARRY!', '#58e0ff');
      return 'parry';
    }
    this.force = Math.max(0, this.force - 8);
    this.onBlocked(false);
    return 'block';
  }

  onBlocked(perfect = false) {
    this.autoBlock = 1;
    if (perfect) this.parryDeflectT = 0.24;
    else this.blockImpactT = 0.20;
    if (perfect) {
      this.addResolve(0.4);
      this.force = Math.min(100, this.force + 20);
      if (this.isVaapad) {
        this.vaapadResonance = Math.min(100, this.vaapadResonance + 22);
      }
      this.game.hitStop(0.055);
      this.game.cam.shake(0.42);
      this.game.input.rumble(140, 0.68, 0.78);
      this.game.hud.flashCombatBanner('DEFLECT PARRY!', '#58e0ff');
    } else {
      if (this.isVaapad) {
        this.vaapadResonance = Math.min(100, this.vaapadResonance + 10);
      }
      this.game.hitStop(0.028);
      this.game.cam.shake(0.20);
      this.game.input.rumble(75, 0.36, 0.38);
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

  setStance(id: number) {
    if (this.saberLocked) return;
    const next = ((id % STANCES.length) + STANCES.length) % STANCES.length;
    const sab = this.avatar.saber;
    const prevForm = sab.weaponForm;
    if (!sab.on) {
      this.avatar.setSaberOn(true, this.game.audio, this.pos);
    }
    this.stance = next;
    if (next !== 2) this.lastNonStaffStance = next;
    this.chain = 0;
    this.prevSwingWeight = null;
    this.comboHasLight = false;
    this.comboHasHeavy = false;
    this.wrongStancePulseT = 0;
    const st = STANCES[next];
    sab.setWeaponForm(st.weaponForm);
    this.saberConfig.bladeConfig = st.weaponForm;
    this.game.audio.stanceSwitch(next);
    if ((st.weaponForm === 'staff' || st.weaponForm === 'crossguard') && prevForm !== st.weaponForm) {
      this.game.audio.saberOn(this.pos);
    }
    this.game.input.rumble(55, 0.22, 0.18);
    this.game.hud.toast(`${st.name} (${st.form})`, st.color);
  }

  cycleStance(dir = 1) {
    this.setStance(this.stance + dir);
  }

  toggleStaffMode() {
    if (this.saberLocked) return;
    const target = this.stance === 2 ? this.lastNonStaffStance : 2;
    this.setStance(target);
  }

  cycleForcePower(dir = 1) {
    this.forcePower = (this.forcePower + dir + FORCE_POWERS.length) % FORCE_POWERS.length;
    const fp = FORCE_POWERS[this.forcePower];
    this.game.input.rumble(45, 0.15, 0.12);
    this.game.hud.toast(`Force Power: ${fp.name}`, fp.color);
  }

  /** Batman Arkham Knight freeflow target selector (prefers nearest enemy within 9.8 m along input/camera dir). */
  private findArkhamTarget(mx: number, my: number): GroundEnemy | null {
    if (this.lockTarget && this.lockTarget.alive && this.lockTarget.pos.distanceTo(this.pos) <= 10.5) {
      return this.lockTarget;
    }
    const up = this.upVec(_pUp);
    if (this.game.isInSphericalMode() && this.sphInit) {
      this.game.cam.getSphericalBasis(_pCamF, _pCamR);
      if (Math.hypot(mx, my) > 0.2) {
        _pWish.set(0, 0, 0).addScaledVector(_pCamF, my).addScaledVector(_pCamR, mx).normalize();
      } else {
        _pWish.copy(_pCamF);
      }
    } else {
      const camYaw = this.game.cam.yaw;
      const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
      const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
      if (Math.hypot(mx, my) > 0.2) {
        _pWish.set(fx * my + rx * mx, 0, fz * my + rz * mx).normalize();
      } else {
        _pWish.set(fx, 0, fz);
      }
    }
    let best: GroundEnemy | null = null;
    let bestScore = 1e9;
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      _d.copy(e.pos).sub(this.pos);
      const radDiff = Math.abs(_d.dot(up));
      _d.addScaledVector(up, -_d.dot(up));
      const d = _d.length();
      if (d > 9.8 || radDiff > 3.5) continue;
      const dot = d > 0.2 ? _d.dot(_pWish) / d : 1;
      if (dot < -0.35 && d > 3.2) continue;
      const score = d - dot * 3.2;
      if (score < bestScore) { bestScore = score; best = e; }
    }
    return best;
  }

  // ------------------------------------------------------------------ per-frame input
  footPre(_dt: number) {
    const inp = this.game.input;
    const sab = this.avatar.saber;
    if (this.dead) return;
    const dt = Math.max(_dt, 1 / 60);

    if (this.lockTarget && (!this.lockTarget.alive || this.lockTarget.pos.distanceTo(this.pos) > 34)) {
      this.lockTarget = null;
    }

    if (this.saberLocked) {
      sab.on = false;
      sab.group.visible = false;
      this.swing = null;
      this.saberThrow = null;
      this.blockHeld = false;
      this.stanceWheelOpen = false;
    }

    // Live Ghost of Tsushima counter-stance recommendation
    const rec = getRecommendedStance(this.pos, this.game.enemies.ground, this.lockTarget);
    this.recommendedStance = rec.stance;
    this.recommendedTarget = rec.target;
    this.recommendedReason = rec.reason;

    const mv = inp.move();
    const nearVehicle = this.game.hasNearbyInteractable();
    const selectedPower = FORCE_POWERS[this.forcePower].id;

    // Ignite / holster blade: KeyT or D-pad Right
    if (!this.saberLocked && (inp.pressed('KeyT') || inp.padPressed(PAD.RIGHT))) {
      this.avatar.setSaberOn(!sab.on, this.game.audio, this.pos);
      this.game.input.rumble(70, 0.25, 0.2);
      this.game.hud.toast(sab.on ? `Blade ignited (${STANCES[this.stance].name})` : 'Blade holstered', sab.on ? STANCES[this.stance].color : '#ffffff');
      this.game.research.log('blade_toggle', { on: sab.on });
    }

    // Dual-Blade Staff independent weapon toggle: KeyU or D-pad Left (works across ALL 4 stances!)
    if (!this.saberLocked && (inp.pressed('KeyU') || inp.padPressed(PAD.LEFT))) {
      this.toggleStaffMode();
    }

    // Ghost of Tsushima Slow-Mo Stance Wheel:
    // Hold Alt (PC) OR Hold RT/R2 (> 0.18s) with blade lit across ALL Force Powers!
    // Quick RT tap (< 0.18s) fires tap Force powers (Push / Throw); holding RT without pressing A/B/X/Y still channels Grab/Lightning/Speed cleanly.
    const rtDown = inp.pad.rt > 0.45;
    let padRtQuickTap = false;
    if (rtDown) {
      this.padRtHoldT += dt;
    } else if (this.padRtWasDown) {
      if (this.padRtHoldT < 0.18 && !this.padRtPickedStance) {
        padRtQuickTap = true;
      }
      this.padRtHoldT = 0;
      this.padRtPickedStance = false;
    }
    this.padRtWasDown = rtDown;

    const kbStanceWheel = !this.saberLocked && sab.on && (inp.down('AltLeft') || inp.down('AltRight'));
    const padCanWheel = !this.saberLocked && sab.on && rtDown && this.padRtHoldT > 0.18;
    this.stanceWheelOpen = kbStanceWheel || padCanWheel;

    // Direct 4-Stance Hotkeys: 1=Stone, 2=Water, 3=Wind, 4=Moon | Mouse Wheel / D-pad Up cycle | RT + A/B/X/Y
    let wheelPickedPad = false;
    if (!this.saberLocked) {
      if (inp.pressed('Digit1')) this.setStance(0);
      else if (inp.pressed('Digit2')) this.setStance(1);
      else if (inp.pressed('Digit3')) this.setStance(2);
      else if (inp.pressed('Digit4')) this.setStance(3);
      else if (sab.on && inp.wheel !== 0) {
        this.cycleStance(inp.wheel > 0 ? 1 : -1);
      } else if (inp.padPressed(PAD.UP)) {
        this.cycleStance(1);
      }
      if (padCanWheel) {
        // Tsushima Diamond layout: A=Stone (bottom), B=Water (right), X=Wind (left), Y=Moon (top)
        if (inp.padPressed(PAD.A)) { this.setStance(0); wheelPickedPad = true; this.padRtPickedStance = true; }
        else if (inp.padPressed(PAD.B)) { this.setStance(1); wheelPickedPad = true; this.padRtPickedStance = true; }
        else if (inp.padPressed(PAD.X)) { this.setStance(2); wheelPickedPad = true; this.padRtPickedStance = true; }
        else if (inp.padPressed(PAD.Y)) { this.setStance(3); wheelPickedPad = true; this.padRtPickedStance = true; }
      }
    }

    // Lock-on: Tab OR Right-Stick Click (R3)
    if (inp.pressed('Tab')) {
      this.toggleLockOn();
    } else if (inp.padPressed(PAD.R3)) {
      const hadLock = !!(this.lockTarget && this.lockTarget.alive);
      this.toggleLockOn();
      if (!hadLock && !this.lockTarget) {
        this.cycleStance(1);
      }
    }

    // Resolve Techniques + 0.07s Bumper Chord Debounce (LB+RB Heavenly Strike never shifts Force Power!)
    const padLbPressed = inp.padPressed(PAD.LB);
    const padRbPressed = inp.padPressed(PAD.RB);
    const padChordNow =
      sab.on &&
      ((inp.padDown(PAD.LB) && padRbPressed) ||
        (inp.padDown(PAD.RB) && padLbPressed) ||
        (this.padBumperPending === -1 && padRbPressed) ||
        (this.padBumperPending === 1 && padLbPressed));
    if (padChordNow) {
      this.padBumperPending = 0;
      this.padBumperTimer = 0;
    }

    const kbHeavenly = sab.on && (inp.pressed('KeyR') || (inp.pressed('KeyG') && this.resolve >= 1.0 && !this.isRolling));
    if ((padChordNow || kbHeavenly) && this.resolve >= 1.0 && !this.isRolling && !this.gripTarget && !this.saberThrow) {
      this.triggerHeavenlyStrike();
    } else if (inp.pressed('KeyG') && !this.isRolling) {
      // Fallback Force Push when out of Resolve or saber holstered
      this.forcePush();
    }

    // 2. Force Breath Heal: KeyH (when saber lit & injured) OR D-Pad Down on Gamepad (costs 1 Resolve, +45 HP)
    if (sab.on && (inp.pressed('KeyH') || inp.padPressed(PAD.DOWN)) && this.canResolveHeal()) {
      this.triggerResolveHeal();
    }

    // Choose Force Power: Q & E (Keyboard immediate) / LB & RB (Gamepad with 0.07s chord debounce; RB while locked-on triggers Heavy Attack!)
    let padRbLockedHeavy = false;
    if (inp.pressed('KeyQ')) {
      this.cycleForcePower(-1);
    } else if (inp.pressed('KeyE')) {
      this.cycleForcePower(1);
    }
    if (!padChordNow) {
      if (padLbPressed && !inp.padDown(PAD.RB)) {
        if (sab.on) { this.padBumperPending = -1; this.padBumperTimer = 0.07; }
        else this.cycleForcePower(-1);
      } else if (padRbPressed && !inp.padDown(PAD.LB)) {
        if (sab.on) { this.padBumperPending = 1; this.padBumperTimer = 0.07; }
        else this.cycleForcePower(1);
      }
      if (this.padBumperPending !== 0) {
        this.padBumperTimer -= dt;
        if (this.padBumperTimer <= 0) {
          const dir = this.padBumperPending;
          this.padBumperPending = 0;
          if (dir === 1 && sab.on && this.lockTarget && this.lockTarget.alive && !padCanWheel) {
            padRbLockedHeavy = true;
          } else {
            this.cycleForcePower(dir);
          }
        }
      }
    }

    // Activate selected Force Power: F (when not next to interactable) / V / Gamepad RT (quick tap for Push/Throw, hold for Grab/Lightning/Speed)
    const padTapForce = padRtQuickTap || (!sab.on && inp.rtPressed(0.45));
    const padHoldForce = rtDown && !this.padRtPickedStance && !wheelPickedPad;
    const forceKeyPressed = (!nearVehicle && inp.pressed('KeyF')) || inp.pressed('KeyV') || padTapForce;
    const forceKeyHeld = (!nearVehicle && inp.down('KeyF')) || inp.down('KeyV') || padHoldForce;

    // 1. Force Push (instant blast on press when selected)
    if (selectedPower === 'push' && forceKeyPressed && !this.isRolling) {
      this.forcePush();
    }

    // 2. Force Grab (Telekinesis drag-and-drop: hold F / V / R2 when Force Grab is selected, or MMB when blade holstered / already gripping)
    const mmbForGrip = inp.mouseDown(1) && (!sab.on || !!this.gripTarget);
    const wantGrip = !this.isRolling && !this.dead && !this.saberThrow && (
      mmbForGrip || (selectedPower === 'grab' && forceKeyHeld)
    );
    if (wantGrip && !this.gripHeld) {
      this.tryStartForceGrip();
    } else if (!wantGrip && this.gripHeld) {
      this.releaseForceGrip(true);
    }
    this.gripHeld = wantGrip;
    if (this.gripTarget) {
      this.gripHoldT += dt;
      const stickX = inp.pad.connected ? inp.pad.lx : mv.x;
      const stickY = inp.pad.connected ? -inp.pad.ly : mv.y;
      if (Math.hypot(stickX, stickY) > 0.18) {
        this.gripDist = clamp(this.gripDist + stickY * 9.0 * dt, 3.2, 16.5);
        this.gripSideOff = clamp(this.gripSideOff + stickX * 8.5 * dt, -5.5, 5.5);
        const pitchLift = clamp(-this.game.cam.pitch * 0.7 + 0.15, -0.4, 0.75);
        if (this.game.isInSphericalMode() && this.sphInit) {
          this.game.cam.getSphericalBasis(_pCamF, _pCamR);
          this.gripThrowDir
            .set(0, 0, 0)
            .addScaledVector(_pCamF, stickY)
            .addScaledVector(_pCamR, stickX)
            .addScaledVector(this.surfUp, pitchLift)
            .normalize();
        } else {
          const camYaw = this.game.cam.yaw;
          const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
          const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
          this.gripThrowDir.set(fx * stickY + rx * stickX, pitchLift, fz * stickY + rz * stickX).normalize();
        }
      } else {
        this.gripSideOff = damp(this.gripSideOff, 0, 2.5, dt);
        this.gripThrowDir.set(0, 0, 0);
      }
      if ((inp.pad.connected || inp.virtualStick.rightActive) && Math.abs(inp.pad.ry) > 0.08) {
        this.gripHeightOff = clamp(this.gripHeightOff - inp.pad.ry * 7.5 * dt, 0.7, 7.5);
      }
    }

    // 3. Lightsaber Throw (hurl spinning saber forward and boomerang it back)
    if (selectedPower === 'throw' && forceKeyPressed && !this.isRolling && !this.saberThrow && this.saberThrowCD <= 0) {
      if (this.saberLocked) {
        this.game.hud.toast('No lightsaber - use Force Push or Force Grab!', '#80e4ff');
      } else {
        this.startSaberThrow();
      }
    }

    // 4. Force Lightning (hold F / V / R2 when Force Lightning is selected)
    const wasFL = this.forceLightningActive;
    this.forceLightningActive = selectedPower === 'lightning' && forceKeyHeld && !this.isRolling && !this.gripTarget && this.force > 4;
    if (this.forceLightningActive && !wasFL) {
      this.game.audio.lightningZap();
      this.game.input.rumble(110, 0.4, 0.55);
    }

    // Ghost of Tsushima Evade / Perfect Dodge / Roll: single tap C / Circle (double-tap rolls!)
    const evadeBtn = inp.pressed('KeyC') || (!padCanWheel && !wheelPickedPad && inp.padPressed(PAD.B));
    if (evadeBtn && this.grounded && !this.swimming && !this.isRolling) {
      const doubleTap = (this.game.time - this.lastEvadeTapT) < 0.44;
      this.lastEvadeTapT = this.game.time;
      if (doubleTap || !sab.on) {
        if (this.rollCD <= 0) this.startRoll(mv.x, mv.y);
      } else {
        this.startEvade(mv.x, mv.y);
      }
    }

    if (inp.pressed('Space') || (!padCanWheel && !wheelPickedPad && inp.padPressed(PAD.A))) this.jumpQueued = true;

    // Right Mouse / DualShock L2 (LT): Ghost of Tsushima Block, Blue-Glint Parry & Perfect Parry
    const prevBlock = this.blockHeld;
    this.blockHeld = sab.on && !this.saberThrow && !this.gripTarget && !this.forceLightningActive && (inp.mouseDown(2) || inp.pad.lt > 0.45);
    if (this.blockHeld && !prevBlock) {
      this.blockStartTime = this.game.time;
      this.blockRealStart = performance.now() * 0.001;
      if (this.swing && this.swing.t < this.swing.dur * 0.34) {
        this.swing = null;
        this.queued = false;
      }
      if (this.recoverT > 0) this.recoverT = 0;
    }

    // 5. "The Flash" Super Speed: hold Ctrl on keyboard, OR hold F/R2 when Flash Speed is selected, OR hold L2 when blade holstered
    const powerFlash = selectedPower === 'speed' && forceKeyHeld;
    const padFlash = !sab.on && inp.pad.lt > 0.35;
    const kbFlash = inp.down('ControlLeft') || inp.down('ControlRight');
    const wasFlash = this.flashActive;
    this.flashActive = (kbFlash || padFlash || powerFlash) && !this.isRolling && !this.blockHeld && !this.swing && !this.gripTarget && !this.forceLightningActive;
    if (this.flashActive && !wasFlash) {
      this.game.audio.lightningZap();
      this.game.input.rumble(110, 0.35, 0.45);
    }

    // ---- Ghost of Tsushima Light Attack & Heavy Stagger Attack Controls ----
    // Zero-latency PC Light Attack immediately on LMB press!
    // Heavy Stagger Attack: Shift+LMB, Middle Click (MMB) when blade lit & not gripping, Gamepad Y/Triangle, or RB while locked-on.
    const shiftHeld = inp.down('ShiftLeft') || inp.down('ShiftRight');
    const padHeavyPressed = (!padCanWheel && !wheelPickedPad && !nearVehicle && sab.on && inp.padPressed(PAD.Y)) || padRbLockedHeavy;
    const padLightPressed = !padCanWheel && !wheelPickedPad && inp.padPressed(PAD.X);
    const mmbHeavyPressed = !kbStanceWheel && sab.on && !this.gripTarget && inp.mousePressed(1);
    let fireLight = padLightPressed;
    let fireHeavy = padHeavyPressed || mmbHeavyPressed;

    if (!kbStanceWheel && inp.mousePressed(0)) {
      if (shiftHeld) {
        fireHeavy = true;
      } else {
        fireLight = true;
      }
    }

    this.attackHeld = !padCanWheel && inp.padDown(PAD.X);
    this.heavyHeld = !padCanWheel && !nearVehicle && sab.on && inp.padDown(PAD.Y);
    const freshBlockTap = this.blockHeld && (performance.now() * 0.001 - this.blockRealStart) < 0.14;
    const spinCombo = freshBlockTap || (inp.mousePressed(2) && (fireLight || fireHeavy));

    if ((fireLight || fireHeavy) && !this.isRolling) {
      if ((this.flashActive || this.flashIntensity > 0.32) && this.flashAttackCD <= 0) {
        this.triggerFlashLightningAttack();
      } else if (this.gripTarget) {
        if (this.gripTarget.kind === 'enemy' && this.gripTarget.enemy.alive) {
          this.triggerForcePullStrike(this.gripTarget.enemy);
        } else {
          const up = this.upVec(_pUp);
          this.gripThrowDir.copy(this.game.cam.forward(new THREE.Vector3())).addScaledVector(up, 0.18).normalize();
          this.releaseForceGrip(true, 36);
        }
      } else if (this.saberThrow) {
        this.saberThrow.returning = true;
      } else if (this.saberLocked) {
        this.forcePush();
      } else {
        if (!sab.on) {
          this.avatar.setSaberOn(true, this.game.audio, this.pos);
        }
        const recentForce = (this.game.time - this.lastForceCastT) < 0.95;
        if (this.perfectRiposteWindow > 0 && !this.swing) {
          this.perfectRiposteWindow = 0;
          this.startSwing('riposte');
        } else if (this.perfectDodgeCounterWindow > 0 && !this.swing) {
          this.perfectDodgeCounterWindow = 0;
          this.startSwing('dodge_counter');
        } else if (!this.grounded && !this.swimming && !this.swing) {
          this.startSwing('dfa');
        } else if (this.forceLightningActive || (recentForce && this.lastForceKind === 'lightning')) {
          this.forceLightningActive = false;
          this.lastForceCastT = -99;
          this.startSwing('spin', true);
        } else if (recentForce && !this.swing) {
          this.lastForceCastT = -99;
          this.startSwing('dash_strike');
        } else if (spinCombo && this.spinCD <= 0 && this.force >= 25 && !this.swing) {
          this.startSwing('spin');
        } else if (this.swing) {
          this.queued = true;
          this.queuedHeavy = fireHeavy;
        } else if (this.recoverT > 0 && this.chain > 0) {
          this.recoverT = 0;
          this.startSwing(fireHeavy ? 'heavy' : 'normal');
        } else if (this.recoverT > 0) {
          this.queued = true;
          this.queuedHeavy = fireHeavy;
        } else {
          this.startSwing(fireHeavy ? 'heavy' : 'normal');
        }
      }
    }

    // Hold gamepad Square or Triangle to keep 5-hit combo chaining cleanly
    if (sab.on && !this.saberThrow && !this.swing && !this.isRolling && !this.blockHeld && !this.gripTarget && !this.flashActive && !this.forceLightningActive && this.recoverT <= 0 && (this.attackHeld || this.heavyHeld)) {
      this.startSwing(this.heavyHeld && !this.attackHeld ? 'heavy' : 'normal');
    }
  }

  private startEvade(mx: number, my: number) {
    const camYaw = this.game.cam.yaw;
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
    if (this.game.isInSphericalMode()) {
      this.game.cam.getSphericalBasis(_pCamF, _pCamR);
      _pWish.set(0, 0, 0).addScaledVector(_pCamF, my).addScaledVector(_pCamR, mx);
      if (_pWish.lengthSq() > 0.0004) _pWish.normalize();
      else _pWish.copy(this.surfFwd).negate();
      this.evadeDir.copy(_pWish);
    } else {
      let wx = fx * my + rx * mx, wz = fz * my + rz * mx;
      const l = Math.hypot(wx, wz);
      if (l > 0.01) { wx /= l; wz /= l; } else { wx = -Math.sin(this.yaw); wz = -Math.cos(this.yaw); }
      this.evadeDir.set(wx, 0, wz);
    }
    this.evadeT = 0.34;
    this.evadeRealStart = performance.now() * 0.001;
    this.swing = null;
    this.recoverT = 0;

    // Proactive Perfect Dodge check: if an attacking enemy is within 0.22s of impact (Red or Blue Glint), trigger Perfect Dodge!
    for (const e of this.game.enemies.ground) {
      if (!e.alive || !e.attackTelegraph) continue;
      if (e.attackTelegraph.timeToImpact <= 0.22 && e.pos.distanceTo(this.pos) <= 4.8) {
        this.triggerPerfectDodge(e);
        return;
      }
    }

    const up = this.upVec(_pUp);
    this.game.fx.burst(this.pos.clone().addScaledVector(up, 0.9), 0x70e8ff, 10, 4.5, { life: 0.22, gravity: 0 });
    this.game.audio.swing(0.75);
    this.game.input.rumble(45, 0.2, 0.18);
  }

  private startRoll(mx: number, my: number) {
    const camYaw = this.game.cam.yaw;
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
    if (this.game.isInSphericalMode()) {
      this.game.cam.getSphericalBasis(_pCamF, _pCamR);
      _pWish.set(0, 0, 0).addScaledVector(_pCamF, my).addScaledVector(_pCamR, mx);
      if (_pWish.lengthSq() > 0.0004) _pWish.normalize();
      else _pWish.copy(this.surfFwd);
      this.rollDir.copy(_pWish);
      this.surfFwd.copy(_pWish);
      this.surfRight.crossVectors(this.surfFwd, this.surfUp).normalize();
    } else {
      let wx = fx * my + rx * mx, wz = fz * my + rz * mx;
      const l = Math.hypot(wx, wz);
      if (l > 0.01) { wx /= l; wz /= l; } else { wx = Math.sin(this.yaw); wz = Math.cos(this.yaw); }
      this.rollDir.set(wx, 0, wz);
      this.yaw = Math.atan2(wx, wz);
    }
    this.rollT = 0.56;
    this.rollCD = 0.84;
    this.swing = null;
    this.avatar.oneShot('Roll', { timeScale: 1.45 });
    this.game.input.rumble(60, 0.25, 0.2);
  }

  private triggerForcePullStrike(enemy: GroundEnemy) {
    const sab = this.avatar.saber;
    if (!sab.on) { sab.on = true; this.game.audio.ignite(true); }
    this.releaseForceGrip(false);
    const up = this.upVec(_pUp);
    const pullSpot = this.pos.clone().addScaledVector(this.forward, 1.55);
    if (this.game.isInSphericalMode()) {
      const dom = resolveDominantSphericalBody(pullSpot, this.game.activeSphericalBodies, _pDomRes);
      if (dom) pullSpot.copy(dom.up).multiplyScalar(dom.walkableR).add(dom.body.center);
    } else {
      pullSpot.y = this.game.phys.floorAt(pullSpot.x, pullSpot.z, this.pos.y + 1.5);
    }
    enemy.pos.copy(pullSpot);
    enemy.vel.set(0, 0, 0);
    enemy.stagger?.(0.9);
    const toE = _d.copy(enemy.pos).sub(this.pos);
    if (toE.lengthSq() > 0.04) this.faceTangentDir(toE);
    this.startSwing('dash_strike');
    _pHitFrom.copy(this.pos);
    _pHitSweep.copy(this.forward);
    _pHitImpact.copy(enemy.pos).addScaledVector(up, 1.15);
    _pHitInfo.hitZone = 'torso';
    _pHitInfo.arc = 'thrust';
    _pHitInfo.heavy = true;
    _pHitInfo.forceMag = 1.35;
    enemy.damage(68, this.pos, _pHitInfo);
    this.lastSaberHitT = this.game.time;
    const hitMid = enemy.pos.clone().addScaledVector(up, 1.15);
    this.game.fx.burst(hitMid, 0x70f0ff, 34, 8, { life: 0.4 });
    this.game.fx.burst(hitMid, 0xffa850, 22, 6, { life: 0.38 });
    this.game.fx.flash(hitMid, 0xffffff, 1.15, 0.16);
    this.game.hud.flare('#7ef4ff', 0.62, 0.5, 0.48, 0.30);
    this.game.audio.hit();
    this.game.hitStop(0.055);
    this.game.cam.shake(0.38);
    this.game.input.rumble(150, 0.65, 0.8);
    this.game.hud.toast('COMBO: FORCE PULL STRIKE', '#7ef4ff');
  }

  private startSwing(kind: 'normal' | 'heavy' | 'spin' | 'dfa' | 'dash_strike' | 'riposte' | 'dodge_counter', electricCombo = false) {
    const st = STANCES[this.stance];
    const mv = this.game.input.move();
    if ((kind === 'normal' || kind === 'heavy') && !this.grounded && !this.swimming) kind = 'dfa';

    const preferredTarget = (kind === 'riposte' || kind === 'dodge_counter') && this.riposteTarget?.alive
      ? this.riposteTarget
      : this.findArkhamTarget(mv.x, mv.y);
    const target = preferredTarget;
    const up = this.upVec(_pUp);
    if (target) {
      const dist = target.pos.distanceTo(this.pos);
      const toE = _d.copy(target.pos).sub(this.pos);
      if (toE.lengthSq() > 0.09) this.faceTangentDir(toE);
      if (dist > 1.75 && dist <= 6.4) {
        this.arkhamTarget = target;
        this.arkhamDashT = clamp((dist - 1.45) / 14, 0.08, 0.26);
        this.game.fx.burst(this.pos.clone().addScaledVector(up, 0.9), st.hex, 12, 5.5, { life: 0.22, gravity: 0 });
      } else {
        this.arkhamTarget = null;
        this.arkhamDashT = 0;
      }
    } else {
      this.arkhamTarget = null;
      this.arkhamDashT = 0;
    }

    // Moon/Vaapad Form VII Resonance scaling
    const vaapadFrac = this.isVaapad ? clamp(this.vaapadResonance / 100, 0, 1) : 0;
    const speedMul = this.isVaapad ? (1 / (1 + vaapadFrac * 0.20 + (this.inAbyssEdge ? 0.12 : 0))) : 1.0;
    const dmgMul = this.isVaapad ? (1 + vaapadFrac * 0.28 + (this.inAbyssEdge ? 0.14 : 0)) : 1.0;

    if (kind === 'riposte' || kind === 'dodge_counter') {
      const isRiposte = kind === 'riposte';
      this.setTangentVel(this.forward, 12.5);
      this.swing = {
        u: new THREE.Vector3(isRiposte ? 0.84 : -0.88, isRiposte ? -0.54 : 0.42, 0).normalize(),
        t: 0,
        dur: 0.46,
        dmg: Math.round((isRiposte ? 96 : 82) * dmgMul),
        staggerDmg: 85,
        stanceId: this.stance,
        kind,
        arc: isRiposte ? 'slash' : 'reverse',
        weight: 'heavy',
        unblockable: true,
        hit: new Set(),
        chain: 2,
        name: isRiposte ? 'perfect parry riposte' : 'perfect dodge counter',
        lungeDone: true,
        whooshed: false,
        spinFinisher: true,
        bodyDip: 0.24,
        bodyLeanX: isRiposte ? 0.14 : -0.18,
        bodyLeanZ: 0.36,
        lungeStride: 1.0,
      };
      this.game.audio.swing(isRiposte ? 1.42 : 1.28);
      this.game.hud.flashCombatBanner(isRiposte ? 'RIPOSTE SLASH!' : 'DODGE COUNTER!', isRiposte ? '#ffe478' : '#68f0ff');
    } else if (kind === 'spin') {
      if (!electricCombo) { this.force = Math.max(0, this.force - 22); this.spinCD = 2.2; }
      this.swing = {
        u: new THREE.Vector3(),
        t: 0,
        dur: 0.66 * speedMul,
        dmg: Math.round((electricCombo ? 62 : 46) * dmgMul),
        staggerDmg: 38,
        stanceId: this.stance,
        kind,
        aoeRadius: 3.6,
        hit: new Set(),
        chain: 0,
        name: electricCombo ? 'lightning cyclone' : 'spin attack',
        lungeDone: false,
        whooshed: false,
      };
      if (electricCombo) {
        this.game.fx.burst(this.pos.clone().addScaledVector(up, 1.1), 0x70d8ff, 36, 9, { life: 0.36, gravity: 0 });
        this.game.hud.flare('#70e0ff', 0.58, 0.5, 0.48, 0.30);
        this.game.audio.lightningZap();
        this.game.hud.toast('COMBO: LIGHTNING CYCLONE', '#70e0ff');
      }
    } else if (kind === 'dfa') {
      this.doubleJumpT = 0;
      this.swing = {
        u: new THREE.Vector3(0, -1, 0),
        t: 0,
        dur: 0.65,
        dmg: Math.round(76 * dmgMul),
        staggerDmg: 68,
        stanceId: this.stance,
        kind,
        unblockable: true,
        hit: new Set(),
        chain: 0,
        name: 'air plunge slam',
        lungeDone: false,
        whooshed: false,
      };
      const curRad = this.vel.dot(up);
      const plungeRad = Math.min(curRad, -11.5);
      this.vel.addScaledVector(up, plungeRad - curRad).addScaledVector(this.forward, 4.5);
      this.game.fx.burst(this.pos.clone().addScaledVector(up, 1.0), st.hex, 16, 6, { life: 0.26, gravity: 0 });
      this.game.hud.toast('COMBO: AIR PLUNGE ATTACK', st.color);
    } else if (kind === 'dash_strike') {
      this.setTangentVel(this.forward, 13.5);
      this.swing = {
        u: new THREE.Vector3(0.76, -0.65, 0).normalize(),
        t: 0,
        dur: 0.54 * speedMul,
        dmg: Math.round(st.dmg * 1.48 * dmgMul),
        staggerDmg: 52,
        stanceId: this.stance,
        kind,
        hit: new Set(),
        chain: 2,
        name: 'force dash strike',
        lungeDone: true,
        whooshed: false,
        spinFinisher: true,
        lungeStride: 0.9,
      };
      this.game.fx.burst(this.pos.clone().addScaledVector(up, 1.0), 0x70e8ff, 26, 8, { life: 0.32, gravity: 0 });
      this.game.audio.swing(1.28);
      this.game.hud.toast('COMBO: FORCE DASH STRIKE', '#70e8ff');
    } else {
      const isHeavy = kind === 'heavy';
      const weight: AttackWeight = isHeavy ? 'heavy' : 'light';
      const maxChain = Math.max(st.chain, st.heavyChain);
      const stepIdx = this.chain % maxChain;
      if (stepIdx === 0) {
        this.prevSwingWeight = null;
        this.comboHasLight = false;
        this.comboHasHeavy = false;
      }
      const isMixup = stepIdx > 0 && this.prevSwingWeight !== null && this.prevSwingWeight !== weight;
      if (isHeavy) this.comboHasHeavy = true;
      else this.comboHasLight = true;
      const isMixedFinisher = stepIdx === maxChain - 1 && this.comboHasLight && this.comboHasHeavy;

      const res = swingForStance(this.stance, weight, stepIdx);
      const lightStepMul = [1.0, 1.05, 1.12, 1.18, 1.32][stepIdx] ?? 1.0;
      const heavyStepMul = [1.22, 1.28, 1.36, 1.44, 1.68][stepIdx] ?? 1.28;
      const durScale =
        (isHeavy
          ? (this.stance === 1 ? 0.96 : this.stance === 0 ? 1.08 : this.stance === 2 ? 1.22 : 1.30)
          : (res.spinFinisher ? 1.12 : 1.0)) *
        (isMixup ? 0.94 : 1.0);
      const dmgScale =
        (isHeavy ? heavyStepMul : lightStepMul) *
        (isMixup ? 1.12 : 1.0) *
        (isMixedFinisher ? 1.10 : 1.0);
      const staggerBase = isHeavy ? st.heavyStaggerDmg : st.staggerDmg;
      const staggerScaled = Math.round(
        staggerBase * (isMixup ? 1.18 : 1.0) * (res.spinFinisher ? 1.30 : 1.0),
      );
      this.swing = {
        u: res.u,
        t: 0,
        dur: st.dur * durScale * speedMul,
        dmg: Math.round(st.dmg * dmgScale * dmgMul),
        staggerDmg: staggerScaled,
        stanceId: this.stance,
        kind,
        arc: res.arc,
        weight,
        unblockable: false,
        windAutoParry: isHeavy && this.stance === 3,
        aoeRadius: res.aoeRadius,
        hit: new Set(),
        chain: stepIdx,
        name: res.name,
        lungeDone: false,
        whooshed: false,
        stepX: res.stepX,
        stepZ: res.stepZ,
        spinFinisher: res.spinFinisher,
        mixedFinisher: isMixedFinisher,
        bodyDip: res.bodyDip,
        bodyLeanX: res.bodyLeanX,
        bodyLeanZ: res.bodyLeanZ,
        bodySpinDir: res.bodySpinDir,
        kickSide: res.kickSide,
        lungeStride: res.lungeStride,
      };
      this.prevSwingWeight = weight;
      this.chain = (stepIdx + 1) % maxChain;
      if (this.isVaapad) {
        this.vaapadResonance = Math.min(100, this.vaapadResonance + (isHeavy ? 12 : 7) + (isMixup ? 4 : 0));
      }
    }
    this.queued = false;
    this.queuedHeavy = false;
    this.game.research.log('blade_attack', { kind, stance: st.name, dir: this.swing.name });
  }

  private triggerFlashLightningAttack() {
    this.flashAttackCD = 1.4;
    this.flashStrikeT = 0.52;
    const f = this.forward;
    const sph = this.game.isInSphericalMode() && this.sphInit;
    const up = this.upVec(_pUp).clone();
    const strikeCenter = this.pos.clone().addScaledVector(f, 4.2).addScaledVector(up, 1.15);
    this.flashStrikeOrigin.copy(this.pos).addScaledVector(up, 1.2);
    this.flashStrikeTargets = [];

    // Blazing forward lightning dash burst!
    if (sph) {
      const vRad = this.vel.dot(up);
      this.vel.copy(f).multiplyScalar(26).addScaledVector(up, Math.max(vRad, 4.0));
    } else {
      this.vel.x = f.x * 26;
      this.vel.z = f.z * 26;
      this.vel.y = Math.max(this.vel.y, 4.0);
    }
    this.avatar.oneShot('Spell_Simple_Shoot', { timeScale: 1.35 });

    // Chain lightning into nearby enemies (115 dmg = instant 1-hit KO + immediate ragdoll launch on standard Stormtroopers!)
    let hits = 0;
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      const dist = e.pos.distanceTo(strikeCenter);
      if (dist < 14.0) {
        const kb = _d.copy(e.pos).sub(this.pos);
        kb.addScaledVector(up, -kb.dot(up));
        if (kb.lengthSq() < 0.01) kb.copy(f);
        kb.normalize().multiplyScalar(19).addScaledVector(up, 7.2);
        e.damage(115, this.pos);
        e.knockback(kb);
        const eTop = e.pos.clone().addScaledVector(up, 1.1);
        this.flashStrikeTargets.push(eTop);
        this.game.fx.burst(eTop, 0xffe860, 30, 10, { life: 0.45, gravity: 4 });
        hits++;
      }
    }
    // Also damage capital ship hangar Blast Doors / Reactors / Lucrehulk interior droids if inside a hangar!
    const spaceAny = this.game.space as unknown as { hitHangarRadius?: (c: THREE.Vector3, r: number, d: number) => number };
    hits += spaceAny?.hitHangarRadius?.(strikeCenter, 12, 85) ?? 0;
    hits += this.game.assault?.hitNabooInteriorRadius?.(strikeCenter, 12, 85) ?? 0;

    // Also blast nearby Force props outward!
    const props = (this.game.world as { forceProps?: ForceProp[] }).forceProps;
    if (props) {
      for (const pr of props) {
        const d = pr.pos.distanceTo(strikeCenter);
        if (d < 13) {
          pr.vel.copy(pr.pos).sub(this.pos).addScaledVector(up, 0.45).normalize().multiplyScalar(22);
          pr.thrown = true;
        }
      }
    }
    // Fill remaining lightning arcs with dramatic radial thunderbolts hitting the ground ahead
    if (sph) {
      const rht = _pTmp.crossVectors(f, up);
      if (rht.lengthSq() < 1e-6) rht.set(1, 0, 0);
      else rht.normalize();
      while (this.flashStrikeTargets.length < this.flashStrikeBolts.length) {
        const relAng = (Math.random() - 0.5) * 1.9;
        const dist = 4.5 + Math.random() * 8.5;
        const pt = this.pos
          .clone()
          .addScaledVector(f, Math.cos(relAng) * dist)
          .addScaledVector(rht, Math.sin(relAng) * dist);
        const bDom = resolveDominantSphericalBody(pt, this.game.activeSphericalBodies, _pDomRes);
        if (bDom) {
          pt.copy(bDom.body.center).addScaledVector(bDom.up, bDom.walkableR + 0.15);
        }
        this.flashStrikeTargets.push(pt);
      }
      const rDom = resolveDominantSphericalBody(strikeCenter, this.game.activeSphericalBodies, _pDomRes);
      if (rDom) {
        this.flashShockRing.position.copy(rDom.body.center).addScaledVector(rDom.up, rDom.walkableR + 0.14);
        quatFromUpForward(rDom.up, f, _pQuat);
        this.flashShockRing.quaternion.copy(_pQuat);
      } else {
        this.flashShockRing.position.copy(strikeCenter);
      }
    } else {
      while (this.flashStrikeTargets.length < this.flashStrikeBolts.length) {
        const ang = this.yaw + (Math.random() - 0.5) * 1.9;
        const dist = 4.5 + Math.random() * 8.5;
        const gx = this.pos.x + Math.sin(ang) * dist;
        const gz = this.pos.z + Math.cos(ang) * dist;
        const gy = this.game.phys.floorAt(gx, gz) + 0.15;
        this.flashStrikeTargets.push(new THREE.Vector3(gx, gy, gz));
      }
      this.flashShockRing.position.set(strikeCenter.x, this.game.phys.floorAt(strikeCenter.x, strikeCenter.z) + 0.14, strikeCenter.z);
      this.flashShockRing.quaternion.identity();
    }
    this.flashShockRing.scale.setScalar(0.8);
    this.flashShockRing.visible = true;

    this.game.fx.burst(strikeCenter, 0xffe44d, 55, 14, { life: 0.48, gravity: 5 });
    this.game.fx.burst(strikeCenter, 0x5ff0ff, 40, 12, { life: 0.44, gravity: 2 });
    this.game.fx.flash(strikeCenter, 0xfff4a0, 1.35, 0.22);
    this.game.hud.flare('#ffe868', 0.72, 0.5, 0.48, 0.42);
    this.game.audio.lightningStrike();
    this.game.hitStop(0.058);
    this.game.cam.shake(0.72);
    this.game.input.rumble(260, 0.85, 0.95);
    this.game.hud.toast(hits > 0 ? `SPEED FORCE LIGHTNING STRIKE (${hits} HIT)` : 'SPEED FORCE LIGHTNING STRIKE', '#ffe44d');
    this.game.research.log('flash_lightning_attack', { hits });
  }

  private isTouchAimActive(): boolean {
    const inp = this.game.input;
    return !!(this.game.hud?.touchControls?.shouldShow() || (inp.isTouch && !inp.pad.connected));
  }

  private tryStartForceGrip() {
    if (this.force < 12) return;
    const camPos = this.game.camera.position;
    const camFwd = this.game.cam.forward(new THREE.Vector3());
    const touchConeBonus = this.isTouchAimActive() ? 0.14 : 0;
    let bestScore = 1e9;
    let pick: Player['gripTarget'] = null;

    // Check Force-interactive world props
    const props = (this.game.world as { forceProps?: ForceProp[] }).forceProps;
    if (props) {
      for (const pr of props) {
        _d.copy(pr.pos).sub(camPos);
        const dist = _d.length();
        if (dist > 26 || dist < 1.0) continue;
        const ang = camFwd.angleTo(_d.divideScalar(dist));
        if (ang < 0.48 + touchConeBonus) {
          const score = dist + ang * 22;
          if (score < bestScore) { bestScore = score; pick = { kind: 'prop', prop: pr }; }
        }
      }
    }
    // Also allow gripping live humanoid enemies (Stormtroopers / Duelists) like The Force Unleashed!
    const up = this.upVec(_pUp);
    for (const e of this.game.enemies.ground) {
      if (!e.alive || !e.beginForceGrab) continue;
      _d.copy(e.pos).addScaledVector(up, 1.0).sub(camPos);
      const dist = _d.length();
      if (dist > 22 || dist < 1.2) continue;
      const ang = camFwd.angleTo(_d.divideScalar(dist));
      if (ang < 0.42 + touchConeBonus) {
        const score = dist + ang * 20;
        if (score < bestScore) { bestScore = score; pick = { kind: 'enemy', enemy: e }; }
      }
    }

    if (!pick) return;
    this.gripTarget = pick;
    this.gripHoldT = 0;
    this.gripSideOff = 0;
    this.gripVel.set(0, 0, 0);
    this.gripThrowDir.set(0, 0, 0);
    this.gripHitCD.clear();
    this.gripWallCD = 0;
    const tPos = pick.kind === 'prop' ? pick.prop.pos : pick.enemy.pos;
    if (pick.kind === 'prop') { pick.prop.held = true; pick.prop.thrown = false; }
    else { pick.enemy.beginForceGrab?.(); }
    this.gripDist = clamp(tPos.distanceTo(this.pos), 4.0, 13.0);
    const relUp = _d.copy(tPos).sub(this.pos).dot(up);
    this.gripHeightOff = clamp(relUp + 0.72, 1.05, 3.2);
    this.gripPrevPos.copy(tPos);
    this.game.audio.forceGripHum();
    this.game.input.rumble(75, 0.3, 0.25);
    this.game.hud.toast(pick.kind === 'prop' ? `Force Grab: ${pick.prop.name}` : 'Force Grab: Enemy suspended!', '#6fd8ff');
  }

  private releaseForceGrip(allowThrow: boolean, forcedSpeed = 0) {
    if (!this.gripTarget) return;
    const tgt = this.gripTarget;
    this.gripTarget = null;
    this.gripRing.visible = false;
    this.gripBeam.visible = false;

    const releaseVel = this.gripVel.clone();
    const hasDirThrow = allowThrow && (forcedSpeed > 0 || this.gripThrowDir.lengthSq() > 0.05 || releaseVel.length() > 3.6);
    if (hasDirThrow) {
      if (forcedSpeed > 0 || this.gripThrowDir.lengthSq() > 0.05) {
        const spd = forcedSpeed > 0 ? forcedSpeed : clamp(24 + releaseVel.length() * 0.45, 24, 38);
        releaseVel.copy(this.gripThrowDir).normalize().multiplyScalar(spd);
      } else {
        releaseVel.multiplyScalar(2.4).clampLength(16, 38);
      }
      this.game.audio.forcePush();
      this.game.input.rumble(140, 0.55, 0.65);
      this.lastForceCastT = this.game.time;
      this.lastForceKind = 'grab';
      this.game.hud.toast('FORCE THROW!', '#80e8ff');
    } else {
      releaseVel.multiplyScalar(0.25);
    }

    if (tgt.kind === 'prop') {
      tgt.prop.held = false;
      tgt.prop.thrown = hasDirThrow;
      tgt.prop.vel.copy(releaseVel);
      tgt.prop.angVel.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
    } else if (tgt.enemy.alive) {
      if (tgt.enemy.releaseForceGrab) {
        tgt.enemy.releaseForceGrab(hasDirThrow ? releaseVel : new THREE.Vector3(releaseVel.x * 0.4, -1.5, releaseVel.z * 0.4), hasDirThrow);
      } else {
        tgt.enemy.knockback(hasDirThrow ? releaseVel : new THREE.Vector3(0, -1, 0));
        if (hasDirThrow) tgt.enemy.damage(36, this.pos);
      }
    }
  }

  updateForceProps(h: number) {
    const props = (this.game.world as { forceProps?: ForceProp[] }).forceProps;
    if (!props) return;
    const phys = this.game.phys;
    this.propBumpCD = Math.max(0, this.propBumpCD - h);
    this.gripWallCD = Math.max(0, this.gripWallCD - h);
    for (const [key, rem] of this.gripHitCD) {
      if (rem - h <= 0) this.gripHitCD.delete(key);
      else this.gripHitCD.set(key, rem - h);
    }

    // Move actively gripped object / enemy smoothly to target air anchor + live collisions!
    const isSph = this.game.isInSphericalMode();
    if (this.mode === 'foot' && this.gripTarget) {
      this.force = Math.max(0, this.force - 6 * h);
      if (this.force <= 1 || (this.gripTarget.kind === 'enemy' && !this.gripTarget.enemy.alive)) {
        this.releaseForceGrip(false);
      } else {
        const heldProp = this.gripTarget.kind === 'prop' ? this.gripTarget.prop : null;
        const heldEnemy = this.gripTarget.kind === 'enemy' ? this.gripTarget.enemy : null;
        const heldR = heldProp ? heldProp.radius : 0.62;
        const tgtPos = heldProp ? heldProp.pos : heldEnemy!.pos;
        const up = this.upVec(_pUp);
        const pitchLift = clamp(-this.game.cam.pitch * this.gripDist * 0.85, -1.2, 6.5);
        if (isSph) {
          this.game.cam.getSphericalBasis(_pCamF, _pCamR);
          _pGoal
            .copy(this.pos)
            .addScaledVector(_pCamF, this.gripDist)
            .addScaledVector(_pCamR, this.gripSideOff)
            .addScaledVector(up, this.gripHeightOff + pitchLift);
          const gDom = resolveDominantSphericalBody(_pGoal, this.game.activeSphericalBodies, _pDomRes);
          if (gDom) {
            const minR = gDom.walkableR + Math.max(1.0, heldR + 0.15);
            if (gDom.dist < minR) _pGoal.copy(gDom.up).multiplyScalar(minR).add(gDom.body.center);
          }
        } else {
          const camYaw = this.game.cam.yaw;
          const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
          const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
          const goalX = this.pos.x + fx * this.gripDist + rx * this.gripSideOff;
          const goalZ = this.pos.z + fz * this.gripDist + rz * this.gripSideOff;
          const floorY = phys.floorAt(goalX, goalZ);
          const goalY = Math.max(floorY + Math.max(1.0, heldR + 0.15), this.pos.y + this.gripHeightOff + pitchLift);
          _pGoal.set(goalX, goalY, goalZ);
        }
        const k = 1 - Math.exp(-11 * h);
        const nx = tgtPos.x + (_pGoal.x - tgtPos.x) * k;
        const ny = tgtPos.y + (_pGoal.y - tgtPos.y) * k;
        const nz = tgtPos.z + (_pGoal.z - tgtPos.z) * k;
        const instVx = (nx - this.gripPrevPos.x) / Math.max(h, 0.001);
        const instVy = (ny - this.gripPrevPos.y) / Math.max(h, 0.001);
        const instVz = (nz - this.gripPrevPos.z) / Math.max(h, 0.001);
        this.gripVel.set(
          damp(this.gripVel.x, instVx, 10, h),
          damp(this.gripVel.y, instVy, 10, h),
          damp(this.gripVel.z, instVz, 10, h),
        );
        tgtPos.set(nx, ny, nz);

        // 1. Keep held object from clipping through terrain or walls; slamming into walls sparks & damages gripped enemies!
        const gripSpd = this.gripVel.length();
        if (isSph) {
          const tDom = resolveDominantSphericalBody(tgtPos, this.game.activeSphericalBodies, _pDomRes);
          if (tDom && tDom.dist < tDom.walkableR + heldR) {
            tgtPos.copy(tDom.up).multiplyScalar(tDom.walkableR + heldR).add(tDom.body.center);
          }
        } else {
          const curFloor = phys.floorAt(tgtPos.x, tgtPos.z, tgtPos.y + 1.5);
          if (tgtPos.y < curFloor + heldR) tgtPos.y = curFloor + heldR;
          if (phys.pushOut(tgtPos, heldR * 0.92, heldR * 1.8, 0.35) && gripSpd > 6.0 && this.gripWallCD <= 0) {
            this.gripWallCD = 0.24;
            this.game.fx.burst(tgtPos.clone().setY(tgtPos.y + (heldEnemy ? 0.9 : 0)), 0xffe098, 18, 6.5, { life: 0.34 });
            (this.game.audio as unknown as { coverBlock?: (p?: THREE.Vector3) => void }).coverBlock?.(tgtPos);
            this.game.cam.shake(0.18);
            this.game.input.rumble(55, 0.3, 0.35);
            if (heldEnemy && heldEnemy.alive) {
              heldEnemy.damage(Math.round(clamp(12 + gripSpd * 1.15, 14, 34)), this.pos);
              if (!heldEnemy.alive) { this.releaseForceGrip(false); }
            }
          }
        }

        // 2. Held object physically collides with & scatters OTHER ForceProps (barrels, crates, barriers)!
        const heldCenter = _pTmp2.copy(tgtPos).addScaledVector(up, heldEnemy ? 0.95 : 0);
        for (let pi = 0; pi < props.length; pi++) {
          const other = props[pi];
          if (other === heldProp || other.held) continue;
          _pTmp.subVectors(other.pos, heldCenter);
          const radSep = _pTmp.dot(up);
          _pTang.copy(_pTmp).addScaledVector(up, -radSep);
          const minHoriz = heldR + other.radius + 0.14;
          const hSq = _pTang.lengthSq();
          if (hSq < minHoriz * minHoriz && Math.abs(radSep) < heldR + other.radius + 0.65) {
            const hd = Math.sqrt(hSq) || 0.001;
            _pTang.divideScalar(hd);
            const overlap = minHoriz - hd;
            other.pos.addScaledVector(_pTang, overlap + 0.05);
            const invMass = 1 / Math.sqrt(Math.max(0.5, other.mass));
            const kick = Math.max(4.2, (gripSpd * 1.15 + 2.8) * invMass);
            const vRadOther = other.vel.dot(up);
            other.vel.multiplyScalar(0.2).addScaledVector(_pTang, kick).addScaledVector(this.gripVel, 0.35);
            const liftUp = clamp(kick * 0.28, 0.9, 5.2);
            const curUp = other.vel.dot(up);
            if (curUp < Math.max(vRadOther, liftUp)) other.vel.addScaledVector(up, Math.max(vRadOther, liftUp) - curUp);
            const rollRate = clamp(kick / Math.max(0.35, other.radius), 3, 14);
            other.angVel.x += _pTang.z * rollRate * 0.75;
            other.angVel.z -= _pTang.x * rollRate * 0.75;
            other.angVel.y += (Math.random() - 0.5) * 4;
            if (kick > 8.5) other.thrown = true;
            other.mesh.position.copy(other.pos);
            if (!this.gripHitCD.has(other)) {
              this.gripHitCD.set(other, 0.22);
              this.game.fx.burst(other.pos.clone(), 0xdcd2be, 10, 4.5, { life: 0.32 });
              (this.game.audio as unknown as { coverBlock?: (p?: THREE.Vector3) => void }).coverBlock?.(other.pos);
              if (gripSpd > 5) this.game.input.rumble(45, 0.22, 0.28);
            }
          }
        }

        // 3. Held object (or gripped enemy!) physically bashes & knocks back live enemies when swung into them!
        for (const e of this.game.enemies.ground) {
          if (!e.alive || e === heldEnemy) continue;
          _pTmp.copy(e.pos).addScaledVector(up, 0.95).sub(heldCenter);
          const radSep = _pTmp.dot(up);
          _pTang.copy(_pTmp).addScaledVector(up, -radSep);
          const hitHoriz = heldR + e.radius + 0.42;
          const ehSq = _pTang.lengthSq();
          if (ehSq < hitHoriz * hitHoriz && Math.abs(radSep) < heldR + 1.15) {
            const hd = Math.sqrt(ehSq) || 0.001;
            _pTang.divideScalar(hd);
            const pen = Math.max(0.14, (heldR + e.radius + 0.18) - hd);
            e.pos.addScaledVector(_pTang, pen);
            if (!this.gripHitCD.has(e)) {
              this.gripHitCD.set(e, 0.38);
              const dmg = Math.round(clamp(16 + gripSpd * 2.1, 18, 68));
              const kbSpd = clamp(7.5 + gripSpd * 0.95, 8.5, 22);
              const kb = _pTang.clone().multiplyScalar(kbSpd).addScaledVector(this.gripVel, 0.35);
              kb.addScaledVector(up, -kb.dot(up) + clamp(3.5 + gripSpd * 0.18, 3.8, 7.2));
              e.damage(dmg, tgtPos);
              e.knockback(kb);
              this.game.fx.burst(e.pos.clone().addScaledVector(up, 1.05), 0xffe090, 24, 7.5, { life: 0.38 });
              if (gripSpd > 8) this.game.audio.clash(); else this.game.audio.hit();
              this.game.cam.shake(gripSpd > 8 ? 0.30 : 0.18);
              this.game.input.rumble(90, 0.45, 0.58);
            }
          }
        }

        this.gripPrevPos.copy(tgtPos);
        if (heldProp) {
          heldProp.vel.set(0, 0, 0);
          heldProp.mesh.position.copy(tgtPos);
          heldProp.mesh.rotation.x += h * 1.4;
          heldProp.mesh.rotation.y += h * 2.1;
        } else if (heldEnemy && heldEnemy.alive) {
          heldEnemy.vel.set(0, 0, 0);
          if (heldEnemy.updateForceGrab) {
            heldEnemy.updateForceGrab(tgtPos, this.gripVel);
          } else {
            heldEnemy.stagger?.(0.3);
          }
        }
      }
    }

    // Determine active player / vehicle mover for barrel & crate bumping physics!
    const moverPos = _pTmp2.copy(this.pos);
    const moverVel = _pGoal.copy(this.vel);
    let mRad = 0.46;
    let mMassMul = 1.0;
    if (this.mode === 'skate') {
      moverPos.copy(this.game.skate.pos);
      moverVel.copy(this.game.skate.vel);
      mRad = 0.62; mMassMul = 1.25;
    } else if (this.mode === 'car' && this.game.activeCar) {
      const c = this.game.activeCar;
      moverPos.copy(c.pos);
      moverVel.copy(c.forward).multiplyScalar(c.speed);
      mRad = 1.65; mMassMul = 2.6;
    } else if (this.mode === 'hover' && this.game.activeHover) {
      const hv = this.game.activeHover;
      moverPos.copy(hv.pos);
      moverVel.copy(hv.forward).multiplyScalar(hv.speed);
      mRad = hv.kind === 'podracer' ? 1.85 : 1.05; mMassMul = 2.1;
    } else if (this.mode === 'ship') {
      mRad = 0; // Handled separately in flight
    }

    // Physics for all free/thrown ForceProps (player/vehicle bumping, domino scatter, gravity, bounce, enemy smash!)
    for (let i = 0; i < props.length; i++) {
      const pr = props[i];
      if (pr.held) continue;

      if (isSph) {
        const dom = resolveDominantSphericalBody(pr.pos, this.game.activeSphericalBodies, _pDomRes);
        const prUp = dom ? _pUp.copy(dom.up) : this.upVec(_pUp);

        // 1. Spherical mover bump
        if (mRad > 0) {
          _pTmp.copy(pr.pos).sub(moverPos).addScaledVector(prUp, -0.7);
          const radSep = _pTmp.dot(prUp);
          _pTang.copy(_pTmp).addScaledVector(prUp, -radSep);
          const minD = mRad + pr.radius;
          const dSq = _pTang.lengthSq();
          if (Math.abs(radSep) < pr.radius + 1.15 && dSq < minD * minD) {
            const dist = Math.sqrt(dSq) || 0.001;
            _pTang.divideScalar(dist);
            const overlap = minD - dist;
            pr.pos.addScaledVector(_pTang, overlap * 0.92 + 0.02);
            if (this.mode === 'foot') this.pos.addScaledVector(_pTang, -overlap * 0.14);
            const mvTangRad = moverVel.dot(prUp);
            const mvHoriz = _a.copy(moverVel).addScaledVector(prUp, -mvTangRad);
            const approachSpd = Math.max(0, mvHoriz.dot(_pTang));
            const moverSpd = mvHoriz.length();
            const invMass = 1 / Math.sqrt(Math.max(0.5, pr.mass));
            const kickSpd = Math.max(2.6, (approachSpd * 1.38 + moverSpd * 0.32) * invMass * mMassMul);
            const curUp = pr.vel.dot(prUp);
            pr.vel.multiplyScalar(0.25).addScaledVector(_pTang, kickSpd);
            const lift = Math.max(curUp, clamp(kickSpd * 0.24, 0.65, 4.8));
            pr.vel.addScaledVector(prUp, lift - pr.vel.dot(prUp));
            const rollRate = clamp(kickSpd / Math.max(0.35, pr.radius), 2.5, 13.0);
            pr.angVel.x += _pTang.z * rollRate * 0.72;
            pr.angVel.z -= _pTang.x * rollRate * 0.72;
            pr.angVel.y += (Math.random() - 0.5) * 1.4;
            if (kickSpd > 9.5) pr.thrown = true;
            pr.mesh.position.copy(pr.pos);
            if (this.propBumpCD <= 0 && moverSpd > 1.2) {
              this.propBumpCD = 0.14;
              (this.game.audio as unknown as { coverBlock?: (p?: THREE.Vector3) => void }).coverBlock?.(pr.pos);
              this.game.fx.burst(pr.pos.clone().addScaledVector(prUp, -pr.radius * 0.4), 0xd4cab8, 6, 3.2, { life: 0.28 });
              if (kickSpd > 6) this.game.input.rumble(45, 0.18, 0.22);
            }
          }
        }

        const needsSim = pr.vel.lengthSq() > 0.02 || (dom != null && dom.dist > dom.walkableR + pr.radius + 0.04);
        if (needsSim && dom) {
          pr.vel.addScaledVector(prUp, -18 * h);
          pr.pos.addScaledVector(pr.vel, h);
          pr.mesh.rotation.x += pr.angVel.x * h;
          pr.mesh.rotation.y += pr.angVel.y * h;
          pr.mesh.rotation.z += pr.angVel.z * h;

          const dom2 = resolveDominantSphericalBody(pr.pos, this.game.activeSphericalBodies, _pDomRes);
          if (dom2) {
            const minR = dom2.walkableR + pr.radius;
            if (dom2.dist <= minR) {
              pr.pos.copy(dom2.up).multiplyScalar(minR).add(dom2.body.center);
              const vRad = pr.vel.dot(dom2.up);
              if (Math.abs(vRad) > 4.5) {
                this.game.fx.burst(pr.pos.clone(), 0xd8d0c0, 14, 5, { life: 0.35 });
                this.game.audio.hit();
              }
              _pTang.copy(pr.vel).addScaledVector(dom2.up, -vRad).multiplyScalar(Math.exp(-3.4 * h));
              const bounceRad = vRad < -2.4 ? -vRad * 0.32 : 0;
              pr.vel.copy(_pTang).addScaledVector(dom2.up, bounceRad);
              pr.angVel.multiplyScalar(Math.exp(-3.2 * h));
              if (pr.vel.lengthSq() < 1.5) pr.thrown = false;
            }
            // Thrown prop smashes enemies on spherical worlds (and Act IV boss shards!)
            if (pr.thrown && pr.vel.lengthSq() > 36) {
              for (const e of this.game.enemies.ground) {
                if (!e.alive) continue;
                if (e.pos.distanceTo(pr.pos) < pr.radius + e.radius + 0.85) {
                  e.damage(85, this.pos);
                  const kb = pr.vel.clone();
                  kb.addScaledVector(dom2.up, -kb.dot(dom2.up) + 6).clampLength(10, 22);
                  e.knockback(kb);
                  this.game.fx.burst(pr.pos, 0xffe090, 32, 9, { life: 0.45 });
                  this.game.audio.clash();
                  this.game.cam.shake(0.38);
                  pr.vel.multiplyScalar(-0.25);
                  pr.thrown = false;
                  break;
                }
              }
            }
            // Spherical ocean reset ONLY when submerged below oceanRadius - 4 (NEVER checks flat y < WATER_LEVEL!)
            if (dom2.body.oceanRadius > 0 && dom2.dist < dom2.body.oceanRadius - 4) {
              pr.pos.copy(pr.home);
              pr.vel.set(0, 0, 0);
              pr.angVel.set(0, 0, 0);
              pr.thrown = false;
            }
          }
          pr.mesh.position.copy(pr.pos);
        }
        continue;
      }

      // ---- Flat world ForceProp physics ----
      const mx = moverPos.x, my = moverPos.y, mz = moverPos.z;
      const mvx = moverVel.x, mvz = moverVel.z;

      // 1. Running / skating / driving into barrels, canisters, crates & barriers physically moves & rolls them!
      if (mRad > 0 && Math.abs(pr.pos.y - (my + 0.7)) < pr.radius + 1.15) {
        const dx = pr.pos.x - mx;
        const dz = pr.pos.z - mz;
        const minD = mRad + pr.radius;
        const dSq = dx * dx + dz * dz;
        if (dSq < minD * minD) {
          const dist = Math.sqrt(dSq) || 0.001;
          const nx = dx / dist;
          const nz = dz / dist;
          const overlap = minD - dist;
          // Push prop out cleanly so player/vehicle never clips through barrels
          pr.pos.x += nx * (overlap * 0.92 + 0.02);
          pr.pos.z += nz * (overlap * 0.92 + 0.02);
          if (this.mode === 'foot') {
            this.pos.x -= nx * overlap * 0.14;
            this.pos.z -= nz * overlap * 0.14;
          }
          const approachSpd = Math.max(0, mvx * nx + mvz * nz);
          const moverSpd = Math.hypot(mvx, mvz);
          const invMass = 1 / Math.sqrt(Math.max(0.5, pr.mass));
          const kickSpd = Math.max(2.6, (approachSpd * 1.38 + moverSpd * 0.32) * invMass * mMassMul);
          pr.vel.x = pr.vel.x * 0.25 + nx * kickSpd;
          pr.vel.z = pr.vel.z * 0.25 + nz * kickSpd;
          pr.vel.y = Math.max(pr.vel.y, clamp(kickSpd * 0.24, 0.65, 4.8));
          // Natural rolling torque perpendicular to push direction so cylindrical barrels tumble & roll!
          const rollRate = clamp(kickSpd / Math.max(0.35, pr.radius), 2.5, 13.0);
          pr.angVel.x += nz * rollRate * 0.72;
          pr.angVel.z -= nx * rollRate * 0.72;
          pr.angVel.y += ((nx * mvz - nz * mvx) * 0.22 + (Math.random() - 0.5) * 1.4);
          if (kickSpd > 9.5) pr.thrown = true;
          pr.mesh.position.copy(pr.pos);

          if (this.propBumpCD <= 0 && moverSpd > 1.2) {
            this.propBumpCD = 0.14;
            (this.game.audio as unknown as { coverBlock?: (p?: THREE.Vector3) => void }).coverBlock?.(pr.pos);
            this.game.fx.burst(pr.pos.clone().setY(pr.pos.y - pr.radius * 0.4), 0xd4cab8, 6, 3.2, { life: 0.28 });
            if (kickSpd > 6) this.game.input.rumble(45, 0.18, 0.22);
          }
        }
      }

      if (pr.vel.lengthSq() > 0.02 || pr.pos.y > phys.floorAt(pr.pos.x, pr.pos.z) + pr.radius + 0.04) {
        pr.vel.y -= 18 * h;
        pr.pos.addScaledVector(pr.vel, h);
        // Bounce bumped barrels cleanly off walls/buildings
        if (phys.pushOut(pr.pos, pr.radius * 0.85, pr.radius * 1.5, 0.35)) {
          pr.vel.x *= -0.42;
          pr.vel.z *= -0.42;
        }
        pr.mesh.rotation.x += pr.angVel.x * h;
        pr.mesh.rotation.y += pr.angVel.y * h;
        pr.mesh.rotation.z += pr.angVel.z * h;
        const gh = phys.floorAt(pr.pos.x, pr.pos.z) + pr.radius;
        if (pr.pos.y <= gh) {
          pr.pos.y = gh;
          if (Math.abs(pr.vel.y) > 4.5) {
            this.game.fx.burst(pr.pos.clone(), 0xd8d0c0, 14, 5, { life: 0.35 });
            this.game.audio.hit();
          }
          pr.vel.y = Math.abs(pr.vel.y) > 2.4 ? -pr.vel.y * 0.32 : 0;
          pr.vel.x *= Math.exp(-3.4 * h);
          pr.vel.z *= Math.exp(-3.4 * h);
          pr.angVel.multiplyScalar(Math.exp(-3.2 * h));
          if (pr.vel.lengthSq() < 1.5) pr.thrown = false;
        }
        // Prop-vs-prop domino collisions (bumping one barrel scatters adjacent barrels & crates!)
        if (pr.vel.lengthSq() > 0.25) {
          for (let j = 0; j < props.length; j++) {
            if (j === i) continue;
            const other = props[j];
            if (other.held) continue;
            const ox = other.pos.x - pr.pos.x;
            const oz = other.pos.z - pr.pos.z;
            const minP = pr.radius + other.radius;
            const oSq = ox * ox + oz * oz;
            if (oSq < minP * minP && Math.abs(other.pos.y - pr.pos.y) < minP) {
              const od = Math.sqrt(oSq) || 0.001;
              const onx = ox / od, onz = oz / od;
              const pen = (minP - od) * 0.52;
              pr.pos.x -= onx * pen; pr.pos.z -= onz * pen;
              other.pos.x += onx * pen; other.pos.z += onz * pen;
              const relN = (pr.vel.x - other.vel.x) * onx + (pr.vel.z - other.vel.z) * onz;
              if (relN > 0) {
                const imp = relN * 0.72;
                pr.vel.x -= onx * imp * 0.55; pr.vel.z -= onz * imp * 0.55;
                other.vel.x += onx * imp * 0.85; other.vel.z += onz * imp * 0.85;
                other.vel.y = Math.max(other.vel.y, Math.min(2.8, imp * 0.22));
                other.angVel.x += onz * imp * 1.4;
                other.angVel.z -= onx * imp * 1.4;
                other.mesh.position.copy(other.pos);
              }
            }
          }
        }
        // Thrown prop smashes enemies for massive damage!
        if (pr.thrown && pr.vel.lengthSq() > 36) {
          for (const e of this.game.enemies.ground) {
            if (!e.alive) continue;
            if (e.pos.distanceTo(pr.pos) < pr.radius + e.radius + 0.85) {
              e.damage(85, this.pos);
              e.knockback(pr.vel.clone().setY(6).clampLength(10, 22));
              this.game.fx.burst(pr.pos, 0xffe090, 32, 9, { life: 0.45 });
              this.game.audio.clash();
              this.game.cam.shake(0.38);
              pr.vel.multiplyScalar(-0.25);
              pr.thrown = false;
              break;
            }
          }
        }
        // Respawn prop back home if thrown deep into the sea
        if (pr.pos.y < WATER_LEVEL - 4) {
          pr.pos.copy(pr.home);
          pr.vel.set(0, 0, 0);
          pr.angVel.set(0, 0, 0);
          pr.thrown = false;
        }
        pr.mesh.position.copy(pr.pos);
      }
    }
  }

  private forcePush() {
    // COMBO: Saber Attack -> Force Push unleashes supercharged Saber Repulse (cheaper, wider, deals damage!)
    const isSaberCombo = !!this.swing || (this.game.time - this.lastSaberHitT) < 0.78;
    const cost = isSaberCombo ? 18 : 28;
    if (this.pushCD > 0 || this.force < cost) return;
    this.force -= cost; this.pushCD = isSaberCombo ? 0.95 : 1.4;
    if (isSaberCombo) this.swing = null;
    this.lastForceCastT = this.game.time;
    this.lastForceKind = 'push';
    this.forcePushAnimDur = isSaberCombo ? 0.58 : 0.52;
    this.forcePushAnimT = this.forcePushAnimDur;
    this.forcePushCombo = isSaberCombo;
    const f = this.forward;
    const up = this.upVec(_pUp);
    const chest = this.pos.clone().addScaledVector(up, 1.25);
    this.game.fx.burst(chest.clone().addScaledVector(f, 1.5), isSaberCombo ? 0x64f6ff : 0x9fd8ff, isSaberCombo ? 80 : 55, isSaberCombo ? 16 : 13, { life: 0.48, gravity: 0 });
    this.game.fx.flash(chest.clone().addScaledVector(f, 1.1), 0x8ad8ff, isSaberCombo ? 2.0 : 1.4, 0.24);
    if (isSaberCombo) {
      this.game.hud.flare('#70f2ff', 0.62, 0.5, 0.48, 0.34);
      this.game.hud.toast('COMBO: SABER REPULSE', '#70f2ff');
    }
    this.game.audio.forcePush();
    this.game.cam.shake(isSaberCombo ? 0.42 : 0.28);
    this.game.cam.punchFov(isSaberCombo ? 2.4 : 1.6);
    this.game.input.rumble(isSaberCombo ? 190 : 140, 0.58, 0.78);
    this.avatar.oneShot('Spell_Simple_Shoot', { timeScale: 1.28 });
    let n = 0;
    let blockedByCover = false;
    const maxDist = isSaberCombo ? 15.0 : 12.5;
    const minDot = isSaberCombo ? 0.28 : (this.isTouchAimActive() ? 0.42 : 0.55);
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      _d.copy(e.pos).sub(this.pos);
      const dist = _d.length();
      _d.addScaledVector(up, -_d.dot(up));
      if (_d.lengthSq() > 1e-6) _d.normalize(); else _d.copy(f);
      if (dist < maxDist && _d.dot(f) > minDot) {
        const cov = e.isProtectedByCover?.(this.pos);
        if (cov) {
          blockedByCover = true;
          this.game.fx.burst(cov.pos.clone().addScaledVector(up, 0.3), 0x80e8ff, 14, 6, { life: 0.32, gravity: 0 });
          (this.game.audio as unknown as { coverBlock?: (p?: THREE.Vector3) => void }).coverBlock?.(cov.pos);
          continue;
        }
        if (isSaberCombo) e.damage(36, this.pos);
        e.knockback(_d.clone().multiplyScalar(isSaberCombo ? 22 : 17).addScaledVector(up, isSaberCombo ? 7.0 : 5.5)); n++;
      }
    }
    if (blockedByCover && this.coverHintCD <= 0) {
      this.coverHintCD = 6.0;
      this.game.hud.toast('Enemy shielded by cover - use Force Grab (GRAB) to rip it away', '#7fe8ff');
    }
    for (const b of this.game.bolts.list) {
      if (!b.active || b.team !== 'enemy') continue;
      _d.copy(b.pos).sub(chest); const dist = _d.length(); _d.normalize();
      if (dist < 13 && _d.dot(f) > 0.35) { b.vel.reflect(_d).multiplyScalar(1.2); b.team = 'player'; b.deflected = true; b.damage = 32; }
    }
    const spaceAny = this.game.space as unknown as { hitHangarRadius?: (c: THREE.Vector3, r: number, d: number) => number };
    spaceAny?.hitHangarRadius?.(chest.clone().addScaledVector(f, 3.2), 6.5, 45);
    this.game.assault?.hitNabooInteriorRadius?.(chest.clone().addScaledVector(f, 3.2), 6.5, 45);
    this.onForcePush?.(chest, f);
    this.game.research.log('force_push', { affected: n });
  }

  private startSaberThrow() {
    if (this.force < 18) return;
    this.force -= 18;
    this.saberThrowCD = 0.65;
    this.swing = null;
    const sab = this.avatar.saber;
    if (!sab.on) {
      sab.on = true;
      this.game.audio.ignite(true);
    }
    const camFwd = this.game.cam.forward(new THREE.Vector3());
    const up = this.upVec(_pUp);
    // Soft aim assist toward enemy near camera center (widened on touch screens)
    let dir = camFwd.clone();
    let bestA = this.isTouchAimActive() ? 0.50 : 0.36;
    const startPos = this.pos.clone().addScaledVector(up, 1.32).addScaledVector(this.forward, 0.75);
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      const toE = e.pos.clone().addScaledVector(up, 1.1).sub(startPos);
      const dist = toE.length();
      if (dist > 26 || dist < 1.2) continue;
      const a = camFwd.angleTo(toE.divideScalar(dist));
      if (a < bestA) { bestA = a; dir.copy(toE); }
    }
    dir.normalize();
    this.faceTangentDir(dir);
    this.saberThrow = {
      pos: startPos,
      dir,
      traveled: 0,
      returning: false,
      spinAngle: 0,
      hitOut: new Set(),
      hitBack: new Set(),
      whooshCD: 0,
    };
    this.avatar.oneShot('Spell_Simple_Shoot', { timeScale: 1.32 });
    this.lastForceCastT = this.game.time;
    this.lastForceKind = 'throw';
    this.game.audio.swing(1.05);
    this.game.input.rumble(105, 0.45, 0.5);
    this.game.hud.toast(sab.staffMode ? 'Dual-Blade Staff Throw!' : 'Lightsaber Throw!', '#ff9870');
    this.game.research.log('saber_throw', { staff: sab.staffMode });
  }

  private updateSaberThrow(h: number) {
    this.saberThrowCD = Math.max(0, this.saberThrowCD - h);
    const st = this.saberThrow;
    if (!st) return;

    st.spinAngle += 28 * h;
    st.whooshCD -= h;
    if (st.whooshCD <= 0) {
      st.whooshCD = 0.16;
      this.game.audio.swing(1.22);
    }

    const up = this.upVec(_pUp);
    const handWorld = this.pos.clone().addScaledVector(up, 1.28).addScaledVector(this.forward, 0.55);
    if (!st.returning) {
      const spd = 33;
      const step = spd * h;
      st.pos.addScaledVector(st.dir, step);
      st.traveled += step;
      // Return if max range reached or hits a wall/ground (spherical or flat)
      if (this.game.isInSphericalMode()) {
        const dom = resolveDominantSphericalBody(st.pos, this.game.activeSphericalBodies, _pDomRes);
        const minR = dom ? Math.max(dom.walkableR, dom.surfaceR) + 0.35 : 0;
        if (st.traveled >= 22 || (dom && dom.dist < minR) || this.game.phys.insideOBB(st.pos, 0.35)) {
          st.returning = true;
          if (dom && dom.dist < minR + 0.1) st.pos.copy(dom.up).multiplyScalar(minR + 0.1).add(dom.body.center);
          this.game.fx.burst(st.pos, STANCES[this.stance].hex, 14, 6, { life: 0.25 });
        }
      } else {
        const gh = this.game.phys.floorAt(st.pos.x, st.pos.z, st.pos.y + 2);
        if (st.traveled >= 22 || st.pos.y < gh + 0.35 || this.game.phys.insideOBB(st.pos, 0.35)) {
          st.returning = true;
          if (st.pos.y < gh + 0.45) st.pos.y = gh + 0.45;
          this.game.fx.burst(st.pos, STANCES[this.stance].hex, 14, 6, { life: 0.25 });
        }
      }
    } else {
      const toHand = handWorld.sub(st.pos);
      const dist = toHand.length();
      const spd = 38;
      if (dist <= Math.max(1.2, spd * h * 1.4)) {
        this.saberThrow = null;
        this.game.audio.ignite(true);
        this.game.input.rumble(55, 0.22, 0.25);
        return;
      }
      st.dir.copy(toHand.divideScalar(dist));
      st.pos.addScaledVector(st.dir, spd * h);
    }

    // Slice through enemies on outbound AND boomerang return passes!
    const hitSet = st.returning ? st.hitBack : st.hitOut;
    const hitR = this.avatar.saber.staffMode ? 1.85 : 1.45;
    for (const e of this.game.enemies.ground) {
      if (!e.alive || hitSet.has(e)) continue;
      e.capsule(_a, _b);
      const midE = _a.clone().lerp(_b, 0.5);
      if (midE.distanceTo(st.pos) < hitR + e.radius) {
        hitSet.add(e);
        _pHitFrom.copy(st.pos);
        _pHitSweep.copy(st.dir).normalize();
        _pHitImpact.copy(midE);
        _pHitInfo.hitZone = 'torso';
        _pHitInfo.arc = 'whirlwind';
        _pHitInfo.heavy = false;
        _pHitInfo.forceMag = 1.15;
        e.damage(48, st.pos, _pHitInfo);
        const kb = st.dir.clone();
        kb.addScaledVector(up, -kb.dot(up));
        if (kb.lengthSq() > 1e-6) kb.normalize(); else kb.copy(this.forward);
        kb.multiplyScalar(8.5).addScaledVector(up, 3.2);
        e.knockback(kb);
        this.game.fx.burst(midE, 0xffa860, 26, 7.5, { life: 0.4 });
        this.game.fx.flash(midE, STANCES[this.stance].hex, 0.85, 0.12);
        this.game.audio.hit();
        this.game.cam.shake(0.24);
        this.game.input.rumble(100, 0.45, 0.55);
      }
    }
    // Slice capital ship hangar Blast Doors, Reactor Cores & Lucrehulk interior droids too!
    const spaceKey = this.game.space;
    if (!hitSet.has(spaceKey)) {
      const sp = this.game.space as unknown as { hitHangarRadius?: (c: THREE.Vector3, r: number, d: number) => number };
      const nh =
        (sp?.hitHangarRadius?.(st.pos, hitR, 52) ?? 0) +
        (this.game.assault?.hitNabooInteriorRadius?.(st.pos, hitR + 1.5, 52) ?? 0);
      if (nh > 0) {
        hitSet.add(spaceKey);
        st.returning = true;
        this.game.fx.burst(st.pos, 0xffe088, 32, 8, { life: 0.42 });
        this.game.audio.clash();
        this.game.cam.shake(0.32);
      }
    }
  }

  private updateForceLightning(h: number) {
    if (!this.forceLightningActive) {
      this.forceLightningTickCD = 0;
      this.forceLightningChainArcs.length = 0;
      return;
    }
    this.force = Math.max(0, this.force - 24 * h);
    if (this.force <= 1) {
      this.forceLightningActive = false;
      this.forceLightningChainArcs.length = 0;
      return;
    }
    if (this.forceLightningActive) {
      this.lastForceCastT = this.game.time;
      this.lastForceKind = 'lightning';
    }
    this.forceLightningTickCD -= h;
    if (this.forceLightningTickCD <= 0) {
      this.forceLightningTickCD = 0.16;
      const f = this.forward;
      const up = this.upVec(_pUp);
      const origin = this.pos.clone().addScaledVector(up, 1.32).addScaledVector(f, 0.7);
      let hits = 0;
      let blockedByCover = false;
      const primaryHits: GroundEnemy[] = [];
      const hitSet = new Set<GroundEnemy>();
      this.forceLightningChainArcs.length = 0;

      for (const e of this.game.enemies.ground) {
        if (!e.alive) continue;
        _d.copy(e.pos).sub(this.pos);
        const dist = _d.length();
        _d.addScaledVector(up, -_d.dot(up));
        if (_d.lengthSq() > 1e-6) _d.normalize(); else _d.copy(f);
        if (dist < 15.5 && _d.dot(f) > 0.42) {
          const cov = e.isProtectedByCover?.(this.pos);
          if (cov) {
            blockedByCover = true;
            this.game.fx.burst(cov.pos.clone().addScaledVector(up, 0.35), 0x70d8ff, 6, 4.5, { life: 0.22, gravity: 0 });
            (this.game.audio as unknown as { coverBlock?: (p?: THREE.Vector3) => void }).coverBlock?.(cov.pos);
            continue;
          }
          e.stagger?.(0.32);
          e.damage(18, this.pos);
          this.game.fx.burst(e.pos.clone().addScaledVector(up, 1.1), 0x80d8ff, 8, 5, { life: 0.24, gravity: 2 });
          primaryHits.push(e);
          hitSet.add(e);
          hits++;
        }
      }

      // The Force Unleashed Benchmark #4: Chain lightning arcs up to 3 additional nearby enemies (<= 8.5m hop) with micro-stuns!
      let chainCount = 0;
      const MAX_CHAIN_HOPS = 3;
      const CHAIN_RANGE_SQ = 8.5 * 8.5;
      for (const src of primaryHits) {
        if (chainCount >= MAX_CHAIN_HOPS) break;
        const srcAnchor = src.pos.clone().addScaledVector(up, 1.12);
        let bestNext: GroundEnemy | null = null;
        let bestD2 = CHAIN_RANGE_SQ;
        for (const cand of this.game.enemies.ground) {
          if (!cand.alive || hitSet.has(cand)) continue;
          const d2 = cand.pos.distanceToSquared(src.pos);
          if (d2 < bestD2) {
            bestD2 = d2;
            bestNext = cand;
          }
        }
        if (bestNext) {
          hitSet.add(bestNext);
          chainCount++;
          bestNext.stagger?.(0.24);
          bestNext.damage(11, this.pos);
          const dstAnchor = bestNext.pos.clone().addScaledVector(up, 1.12);
          this.forceLightningChainArcs.push({ from: srcAnchor, to: dstAnchor });
          this.game.fx.burst(dstAnchor, 0x90e8ff, 7, 4.5, { life: 0.22, gravity: 1.5 });
          hits++;
          // Allow second-order hop from chained enemy if slots remain
          if (chainCount < MAX_CHAIN_HOPS) {
            let hop2: GroundEnemy | null = null;
            let hop2D2 = CHAIN_RANGE_SQ;
            for (const cand2 of this.game.enemies.ground) {
              if (!cand2.alive || hitSet.has(cand2)) continue;
              const d2 = cand2.pos.distanceToSquared(bestNext.pos);
              if (d2 < hop2D2) { hop2D2 = d2; hop2 = cand2; }
            }
            if (hop2) {
              hitSet.add(hop2);
              chainCount++;
              hop2.stagger?.(0.22);
              hop2.damage(9, this.pos);
              const dst2 = hop2.pos.clone().addScaledVector(up, 1.12);
              this.forceLightningChainArcs.push({ from: dstAnchor.clone(), to: dst2 });
              this.game.fx.burst(dst2, 0x90e8ff, 6, 4.2, { life: 0.20, gravity: 1.5 });
              hits++;
            }
          }
        }
      }

      if (blockedByCover && this.coverHintCD <= 0) {
        this.coverHintCD = 6.0;
        this.game.hud.toast('Enemy shielded by cover - use Force Grab (GRAB) to rip it away', '#7fe8ff');
      }
      const spaceAny = this.game.space as unknown as { hitHangarRadius?: (c: THREE.Vector3, r: number, d: number) => number };
      spaceAny?.hitHangarRadius?.(origin.clone().addScaledVector(f, 5.5), 6.5, 18);
      this.game.assault?.hitNabooInteriorRadius?.(origin.clone().addScaledVector(f, 5.5), 6.5, 18);
      if (hits > 0 || Math.random() < 0.35) this.game.audio.lightningZap();
      if (hits > 0) this.game.input.rumble(55, 0.25, 0.35);
    }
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
    this.spinCD -= h; this.pushCD -= h; this.recoverT -= h; this.rollCD -= h; this.flashAttackCD -= h;
    this.heavenlyStrikeCD = Math.max(0, this.heavenlyStrikeCD - h);
    this.resolveHealCD = Math.max(0, this.resolveHealCD - h);
    this.perfectRiposteWindow = Math.max(0, this.perfectRiposteWindow - h);
    this.perfectDodgeCounterWindow = Math.max(0, this.perfectDodgeCounterWindow - h);
    this.wrongStancePulseT = Math.max(0, this.wrongStancePulseT - h);
    this.zanshinT = Math.max(0, this.zanshinT - h);
    this.doubleJumpT = Math.max(0, this.doubleJumpT - h);
    this.vaultCD = Math.max(0, this.vaultCD - h);
    this.coverHintCD = Math.max(0, this.coverHintCD - h);
    this.scorchAudioCD = Math.max(0, this.scorchAudioCD - h);
    // Vaapad Form VII Resonance decay & Abyss Edge (>85%) Force channel cost
    if (this.isVaapad && this.saberOn) {
      if (this.inAbyssEdge) {
        this.force = Math.max(0, this.force - 8.5 * h);
        if (this.force <= 1) {
          this.vaapadResonance = 78;
        }
      } else {
        this.force = Math.min(100, this.force + 12 * h);
      }
      if (!this.swing && (game.time - this.lastSaberHitT) > 2.2) {
        this.vaapadResonance = Math.max(0, this.vaapadResonance - 11 * h);
      }
    } else {
      this.vaapadResonance = Math.max(0, this.vaapadResonance - 18 * h);
      this.force = Math.min(100, this.force + 12 * h);
    }
    if (game.time - this.lastHurt > 5.0 && this.health < 100) this.health = Math.min(100, this.health + 10 * h);
    this.updateForceProps(h);
    this.updateForceLightning(h);
    this.updateSaberThrow(h);

    if (game.isInSphericalMode()) {
      this.footFixedSpherical(h);
      return;
    }

    // Assassin's Creed Origins Benchmark #3: Smooth Contextual Ledge-Mantle / Low-Obstacle Vault (flat world)
    if (this.vaultT > 0) {
      this.vaultT = Math.max(0, this.vaultT - h);
      const u = 1 - this.vaultT / Math.max(0.01, this.vaultDur);
      const s = u * u * (3 - 2 * u);
      const arcLift = Math.sin(u * Math.PI) * 0.42;
      this.pos.lerpVectors(this.vaultStart, this.vaultEnd, s).addScaledVector(this.vaultUp, arcLift);
      if (this.vaultT <= 0) {
        this.pos.copy(this.vaultEnd);
        this.vel.y = 0;
        this.grounded = true;
      } else {
        this.grounded = false;
      }
      this.updateBladeHits();
      return;
    }

    if (this.evadeT > 0) {
      this.evadeT -= h;
      const spd = 8.4 * (0.45 + 0.55 * (this.evadeT / 0.34));
      this.vel.x = this.evadeDir.x * spd;
      this.vel.z = this.evadeDir.z * spd;
    } else if (this.rollT > 0) {
      this.rollT -= h;
      const spd = 6.8 * (0.50 + 0.50 * (this.rollT / 0.56));
      this.vel.x = this.rollDir.x * spd;
      this.vel.z = this.rollDir.z * spd;
    } else if (this.arkhamDashT > 0 && this.arkhamTarget && this.arkhamTarget.alive) {
      // Batman Arkham Knight Freeflow magnetic glide straight into striking distance!
      this.arkhamDashT -= h;
      const toE = _d.copy(this.arkhamTarget.pos).sub(this.pos);
      toE.y = 0;
      const dist = toE.length();
      if (dist <= 1.65) {
        this.arkhamDashT = 0;
        this.vel.x *= 0.25;
        this.vel.z *= 0.25;
      } else {
        toE.divideScalar(dist);
        this.yaw = Math.atan2(toE.x, toE.z);
        const glideSpd = clamp(dist * 7.5, 8.5, 13.5);
        this.vel.x = toE.x * glideSpd;
        this.vel.z = toE.z * glideSpd;
      }
    } else {
      this.arkhamDashT = 0;
      const mv = inp.move();
      const camYaw = game.cam.yaw;
      const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
      const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
      let wx = fx * mv.y + rx * mv.x, wz = fz * mv.y + rz * mv.x;
      const ml = Math.hypot(wx, wz);
      if (ml > 1) { wx /= ml; wz /= ml; }
      const sprint = inp.down('ShiftLeft') || inp.down('ShiftRight');
      this.sprintHeld = sprint;
      if (this.flashActive) this.flashCharge = Math.min(1, this.flashCharge + h * 3.1);
      else this.flashCharge = Math.max(0, this.flashCharge - h * 4.5);

      let speed = sprint ? 6.6 : 3.9;
      if (this.saberOn) speed = sprint ? 6.2 : 4.2;
      if (this.flashCharge > 0.01 && !this.swing && !this.blockHeld) {
        // The Flash super speed ramp up to 48 m/s (~173 km/h)
        const flashTop = 18 + 30 * (this.flashCharge * this.flashCharge * (3 - 2 * this.flashCharge));
        speed = Math.max(speed, flashTop);
      }
      if (this.swing) speed *= this.swing.kind === 'spin' ? 0.56 : STANCES[this.stance].moveMul;
      if (this.blockHeld || this.forceLightningActive) speed *= 0.52;
      if (this.swimming && !this.flashWaterRun) speed = 2.6;
      const tx = wx * speed, tz = wz * speed;
      const curSpd = Math.hypot(this.vel.x, this.vel.z);
      const stopping = ml <= 0.05 && curSpd > 1.0;
      const dirDot = curSpd > 0.25 && ml > 0.05 ? (this.vel.x * wx + this.vel.z * wz) / curSpd : 1;
      const reversing = curSpd > 1.5 && dirDot < -0.25;
      const acc = this.flashCharge > 0.15
        ? 115
        : (!this.grounded && !this.swimming)
          ? 9
          : stopping
            ? 26
            : reversing
              ? 18
              : (this.saberOn ? 30 : 24);
      if (stopping) this.stopPlantT = Math.min(1, this.stopPlantT + h * 6.5);
      const fwdSpd = this.vel.x * Math.sin(this.yaw) + this.vel.z * Math.cos(this.yaw);
      const wantFwdSpd = tx * Math.sin(this.yaw) + tz * Math.cos(this.yaw);
      this.accelLeanFwd = damp(this.accelLeanFwd, clamp((wantFwdSpd - fwdSpd) * 0.016, -0.09, 0.08), 8, h);
      const dvx = tx - this.vel.x, dvz = tz - this.vel.z;
      const dl = Math.hypot(dvx, dvz), maxD = acc * h;
      if (dl > maxD) { this.vel.x += (dvx / dl) * maxD; this.vel.z += (dvz / dl) * maxD; }
      else { this.vel.x = tx; this.vel.z = tz; }

      // Directional Jedi Academy step impulse during swing windup -> strike!
      if (this.swing && !this.swing.lungeDone && this.swing.t >= this.swing.dur * 0.15) {
        this.swing.lungeDone = true;
        const aimTarget = this.arkhamTarget?.alive ? this.arkhamTarget : (this.lockTarget?.alive ? this.lockTarget : null);
        if (aimTarget) {
          const toE = _d.copy(aimTarget.pos).sub(this.pos);
          if (toE.lengthSq() > 0.2) this.yaw = Math.atan2(toE.x, toE.z);
        }
        const f = this.forward;
        const leftX = Math.cos(this.yaw), leftZ = -Math.sin(this.yaw);
        const lunge = (this.swing.kind === 'spin' ? 4.5 : STANCES[this.stance].lunge) * (this.swing.spinFinisher ? 1.18 : 1.0);
        const distToTarget = aimTarget ? aimTarget.pos.distanceTo(this.pos) : 99;
        const scale = distToTarget < 1.8 ? 0.25 : 1.0;
        const sX = this.swing.stepX ?? 0;
        const sZ = this.swing.stepZ ?? 1;
        this.vel.x += (f.x * sZ + leftX * sX) * lunge * scale;
        this.vel.z += (f.z * sZ + leftZ * sX) * lunge * scale;
      }

      // Facing: double-jump flip direction > locked duel target > sprinting run dir > camera strafe when blade lit > move dir
      const prevYaw = this.yaw;
      const runningWithSaber = this.saberOn && (this.sprintHeld || this.flashActive) && !this.swing && !this.blockHeld && ml > 0.1;
      if (this.doubleJumpT > 0) {
        this.yaw = dampAngle(this.yaw, this.doubleJumpYaw, 26, h);
      } else if (this.getCameraTrackTarget() && !this.flashActive) {
        // Hard lock-on or RMB soft-lock: square up to the duelist so guard wedges map to their blade
        const toT = _d.copy(this.getCameraTrackTarget()!.pos).sub(this.pos);
        this.yaw = dampAngle(this.yaw, Math.atan2(toT.x, toT.z), 18, h);
      } else if (runningWithSaber) {
        this.yaw = dampAngle(this.yaw, Math.atan2(wx, wz), 14, h);
      } else if (this.saberOn && !this.flashActive) {
        this.yaw = dampAngle(this.yaw, camYaw, 18, h);
      } else if (ml > 0.1) {
        this.yaw = dampAngle(this.yaw, Math.atan2(wx, wz), this.flashActive ? 16 : 12, h);
      }
      // Compute banking lean into turns at super speed
      let dyaw = this.yaw - prevYaw;
      if (dyaw > Math.PI) dyaw -= Math.PI * 2;
      if (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const wantBank = this.flashCharge > 0.1 && ml > 0.1 ? clamp(-(dyaw / Math.max(h, 0.001)) * 0.085, -0.48, 0.48) : 0;
      this.flashBank = damp(this.flashBank, wantBank, 10, h);
    }

    if (this.grounded || this.flashWaterRun) this.airJumps = 1;
    if (this.jumpQueued) {
      if ((this.grounded || this.flashWaterRun) && !this.swimming && !this.isRolling) {
        this.vel.y = this.flashCharge > 0.35 ? 11.4 : (this.saberOn ? 7.2 : 6.4);
        this.grounded = false;
        this.flashWaterRun = false;
      } else if (!this.grounded && !this.flashWaterRun && this.airJumps > 0 && !this.swimming && !this.isRolling) {
        // Jedi Force Double Jump: acrobatic mid-air flip strictly in the jump direction + cyan Force impulse!
        this.airJumps = 0;
        this.vel.y = this.flashCharge > 0.35 ? 11.8 : 9.0;
        const mv = inp.move();
        let dx = Math.sin(this.yaw), dz = Math.cos(this.yaw);
        if (Math.hypot(mv.x, mv.y) > 0.15) {
          const camYaw = game.cam.yaw;
          const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
          const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
          dx = fx * mv.y + rx * mv.x;
          dz = fz * mv.y + rz * mv.x;
          const dl = Math.hypot(dx, dz) || 1;
          dx /= dl; dz /= dl;
          this.vel.x = this.vel.x * 0.40 + dx * 5.6;
          this.vel.z = this.vel.z * 0.40 + dz * 5.6;
        } else if (Math.hypot(this.vel.x, this.vel.z) > 0.8) {
          const vl = Math.hypot(this.vel.x, this.vel.z);
          dx = this.vel.x / vl; dz = this.vel.z / vl;
        }
        this.doubleJumpYaw = Math.atan2(dx, dz);
        this.yaw = this.doubleJumpYaw;
        this.doubleJumpT = 0.56;
        const feet = this.pos.clone().setY(this.pos.y + 0.15);
        this.avatar.oneShot('Roll', { timeScale: 1.48 });
        this.game.fx.burst(feet, 0x70e8ff, 22, 6.2, { life: 0.34, gravity: 0, drag: 3.2 });
        this.game.fx.flash(feet, 0x78e8ff, 0.9, 0.16);
        this.game.audio.swing(0.78);
        this.game.input.rumble(55, 0.22, 0.32);
      }
      this.jumpQueued = false;
    }
    const grav = this.game.campaign?.isOnAshlaMoon(this.pos) ? 6.8 : 18;
    this.vel.y -= grav * h;

    const oldX = this.pos.x, oldZ = this.pos.z, oldY = this.pos.y;
    this.pos.addScaledVector(this.vel, h);
    phys.pushOut(this.pos, 0.35, 1.7, 0.95);
    const spaceHangarPush = game.space as unknown as { hangarPushOut?: (p: THREE.Vector3, r: number, ht: number) => boolean };
    spaceHangarPush?.hangarPushOut?.(this.pos, 0.38, 1.7);
    game.assault?.nabooPushOut?.(this.pos, 0.38);

    const g = phys.ground(this.pos.x, this.pos.z, oldY + 1.05, _g);
    const stepCap = this.flashCharge > 0.25 ? 1.25 : 0.95;
    const mvVault = inp.move();
    const wantVault =
      this.vaultCD <= 0 &&
      !this.swimming &&
      !this.isRolling &&
      !this.swing &&
      (this.sprintHeld || !this.grounded || Math.hypot(mvVault.x, mvVault.y) > 0.45);
    let vaultedFlat = false;
    if (wantVault) {
      const fDirX = Math.sin(this.yaw);
      const fDirZ = Math.cos(this.yaw);
      const probeDist = 0.88;
      const gAhead = phys.ground(oldX + fDirX * probeDist, oldZ + fDirZ * probeDist, oldY + 2.35, _gVault);
      const rise = gAhead.h - oldY;
      const blockedByStep = (this.grounded && g.h > oldY + stepCap) || (!this.grounded && rise >= 0.96 && rise <= 2.15);
      if (
        blockedByStep &&
        rise >= 0.96 &&
        rise <= 2.15 &&
        gAhead.normal.y > 0.65 &&
        !phys.insideOBB(_pTmp.set(oldX + fDirX * probeDist, gAhead.h + 0.9, oldZ + fDirZ * probeDist), 0.30)
      ) {
        this.vaultStart.set(oldX, oldY, oldZ);
        this.vaultEnd.set(oldX + fDirX * (probeDist + 0.22), gAhead.h, oldZ + fDirZ * (probeDist + 0.22));
        this.vaultUp.set(0, 1, 0);
        this.vaultDur = clamp(0.28 + rise * 0.085, 0.28, 0.42);
        this.vaultT = this.vaultDur;
        this.vaultCD = 0.48;
        this.jumpQueued = false;
        this.grounded = false;
        this.avatar.oneShot('Roll', { timeScale: 1.45 });
        this.game.fx.burst(this.vaultStart.clone().setY(oldY + 0.25), 0xd8d2c0, 8, 3.5, { life: 0.25 });
        this.game.audio.swing(0.92);
        this.game.input.rumble(45, 0.16, 0.14);
        vaultedFlat = true;
      }
    }
    if (!vaultedFlat) {
      if (this.grounded && g.h > oldY + stepCap) {
        this.pos.x = oldX; this.pos.z = oldZ;
      } else if (g.structure && g.normal.y < 0.55 && g.h > oldY + 0.05 && this.grounded && this.flashCharge < 0.25) {
        this.pos.x = oldX; this.pos.z = oldZ;
      }
    }
    const g2 = phys.ground(this.pos.x, this.pos.z, Math.max(oldY, this.pos.y) + 1.05, _g);
    const snap = this.grounded ? (this.flashCharge > 0.25 ? 0.72 : 0.48) : 0;
    if (this.pos.y <= g2.h + snap && this.vel.y <= 0.01) {
      if (!this.grounded && this.swing?.kind === 'dfa') this.dfaImpact();
      this.pos.y = g2.h; this.vel.y = 0; this.grounded = true;
    } else {
      this.grounded = false;
    }

    // Flash hydroplane: run right across the ocean surface when moving fast!
    const horizSpd = Math.hypot(this.vel.x, this.vel.z);
    this.swimming = false;
    this.flashWaterRun = false;
    if (g2.h < WATER_LEVEL - 0.1 && this.flashCharge > 0.2 && horizSpd > 13 && this.pos.y <= WATER_LEVEL + 0.35 && this.vel.y <= 0.1) {
      this.pos.y = WATER_LEVEL + 0.04;
      this.vel.y = 0;
      this.grounded = true;
      this.flashWaterRun = true;
    } else if (g2.h < WATER_LEVEL - 1.4 && this.pos.y < WATER_LEVEL - 1.4) {
      this.pos.y = WATER_LEVEL - 1.4; this.vel.y = Math.max(0, this.vel.y); this.swimming = true; this.grounded = false;
    }
    this.clampWorld();

    // Swing progression + Ghost of Tsushima mixable 5-hit stance combo chain window
    this.advanceSwingChain(h);

    this.updateBladeHits();
  }

  /** Advance active saber swing timing and seamlessly chain mixable Light/Heavy 5-hit stance combos. */
  private advanceSwingChain(h: number): void {
    const st = STANCES[this.stance];
    if (this.swing) {
      this.swing.t += h;
      const isHeavy = this.swing.kind === 'heavy' || this.swing.weight === 'heavy';
      if (!this.swing.whooshed && this.swing.t >= this.swing.dur * (isHeavy ? 0.28 : 0.18)) {
        this.swing.whooshed = true;
        const basePitch = st.swingPitch * (isHeavy ? 0.88 : 1.0);
        this.game.audio.swing(basePitch + this.swing.chain * 0.045);
      }
      const maxChain = Math.max(st.chain, st.heavyChain);
      const chainableKind = this.swing.kind === 'normal' || this.swing.kind === 'heavy';
      const holdNext = this.attackHeld || this.heavyHeld;
      const wantsChain = chainableKind && (this.queued || holdNext) && this.swing.chain < maxChain - 1;
      const cancelFrac = isHeavy ? 0.86 : 0.82;
      const chainReady = wantsChain && this.swing.t >= this.swing.dur * cancelFrac;
      const nextKind: 'normal' | 'heavy' = this.queued
        ? (this.queuedHeavy ? 'heavy' : 'normal')
        : (this.heavyHeld && !this.attackHeld ? 'heavy' : 'normal');
      const done = this.swing.kind === 'dfa' ? this.grounded && this.swing.t > 0.25 : this.swing.t >= this.swing.dur;
      if (chainReady) {
        this.swing = null;
        this.startSwing(nextKind);
      } else if (done) {
        const wasFinisher = chainableKind && this.swing.chain >= maxChain - 1;
        this.swing = null;
        if (chainableKind && wantsChain) {
          this.startSwing(nextKind);
        } else {
          this.recoverT = wasFinisher ? st.recover * 1.15 : st.recover * 0.85;
          if (wasFinisher) {
            this.chain = 0;
            this.prevSwingWeight = null;
            this.comboHasLight = false;
            this.comboHasHeavy = false;
          }
          this.queued = false;
          this.queuedHeavy = false;
        }
      }
    } else if (
      this.queued &&
      this.recoverT <= 0 &&
      !this.isRolling &&
      !this.blockHeld &&
      !this.saberThrow &&
      this.saberOn
    ) {
      const nextKind: 'normal' | 'heavy' = this.queuedHeavy ? 'heavy' : 'normal';
      this.startSwing(nextKind);
    } else if (this.recoverT < -0.68) {
      this.chain = 0;
      this.prevSwingWeight = null;
      this.comboHasLight = false;
      this.comboHasHeavy = false;
    }
  }

  /**
   * Opt-in 3D spherical on-foot locomotion & combat (active only on Planet Tython & Moon Ashla).
   * Parallel-transports (surfUp, surfFwd, surfRight), integrates radial gravity & jumps along +surfUp,
   * and clamps feet strictly onto `dominant.walkableRadiusAt(dirUp)` across any hemisphere or moon.
   */
  private footFixedSpherical(h: number): void {
    const game = this.game;
    const inp = game.input;
    const dom = resolveDominantSphericalBody(this.pos, game.activeSphericalBodies, _pDomRes);
    if (!dom) return;

    if (!this.sphInit) {
      this.surfUp.copy(dom.up);
      surfaceBasis(this.surfUp, _pEast, _pNorth);
      this.surfFwd.copy(_pNorth).negate();
      this.surfRight.crossVectors(this.surfFwd, this.surfUp).normalize();
      this.sphInit = true;
    } else {
      parallelTransportBasis(this.surfUp, dom.up, this.surfFwd, this.surfRight);
      this.surfUp.copy(dom.up);
    }

    // Active Contextual Ledge-Mantle / Low-Obstacle Vault arc on spherical body
    if (this.vaultT > 0) {
      this.vaultT = Math.max(0, this.vaultT - h);
      const u = 1 - this.vaultT / Math.max(0.01, this.vaultDur);
      const s = u * u * (3 - 2 * u);
      const arcLift = Math.sin(u * Math.PI) * 0.42;
      this.pos.lerpVectors(this.vaultStart, this.vaultEnd, s).addScaledVector(this.vaultUp, arcLift);
      if (this.vaultT <= 0) {
        this.pos.copy(this.vaultEnd);
        const vRadEnd = this.vel.dot(this.surfUp);
        this.vel.addScaledVector(this.surfUp, -vRadEnd);
        this.grounded = true;
      } else {
        this.grounded = false;
      }
      this.updateBladeHits();
      return;
    }

    // Decompose current velocity into radial speed vRad & tangent velocity _pTang
    let vRad = this.vel.dot(this.surfUp);
    _pTang.copy(this.vel).addScaledVector(this.surfUp, -vRad);

    if (this.evadeT > 0) {
      this.evadeT -= h;
      const spd = 8.4 * (0.45 + 0.55 * (this.evadeT / 0.34));
      this.evadeDir.addScaledVector(this.surfUp, -this.evadeDir.dot(this.surfUp));
      if (this.evadeDir.lengthSq() > 1e-6) this.evadeDir.normalize();
      _pTang.copy(this.evadeDir).multiplyScalar(spd);
    } else if (this.rollT > 0) {
      this.rollT -= h;
      const spd = 6.8 * (0.50 + 0.50 * (this.rollT / 0.56));
      this.rollDir.addScaledVector(this.surfUp, -this.rollDir.dot(this.surfUp));
      if (this.rollDir.lengthSq() > 1e-6) this.rollDir.normalize();
      _pTang.copy(this.rollDir).multiplyScalar(spd);
    } else if (this.arkhamDashT > 0 && this.arkhamTarget && this.arkhamTarget.alive) {
      this.arkhamDashT -= h;
      _d.copy(this.arkhamTarget.pos).sub(this.pos);
      _d.addScaledVector(this.surfUp, -_d.dot(this.surfUp));
      const dist = _d.length();
      if (dist <= 1.65) {
        this.arkhamDashT = 0;
        _pTang.multiplyScalar(0.25);
      } else {
        _d.divideScalar(dist);
        this.surfFwd.copy(_d);
        this.surfRight.crossVectors(this.surfFwd, this.surfUp).normalize();
        const glideSpd = clamp(dist * 7.5, 8.5, 13.5);
        _pTang.copy(_d).multiplyScalar(glideSpd);
      }
    } else {
      this.arkhamDashT = 0;
      const mv = inp.move();
      game.cam.getSphericalBasis(_pCamF, _pCamR);
      _pWish.set(0, 0, 0).addScaledVector(_pCamF, mv.y).addScaledVector(_pCamR, mv.x);
      const ml = _pWish.length();
      if (ml > 1) _pWish.divideScalar(ml);

      const sprint = inp.down('ShiftLeft') || inp.down('ShiftRight');
      this.sprintHeld = sprint;
      if (this.flashActive) this.flashCharge = Math.min(1, this.flashCharge + h * 3.1);
      else this.flashCharge = Math.max(0, this.flashCharge - h * 4.5);

      let speed = sprint ? 6.6 : 3.9;
      if (this.saberOn) speed = sprint ? 6.2 : 4.2;
      if (this.flashCharge > 0.01 && !this.swing && !this.blockHeld) {
        const flashTop = 18 + 30 * (this.flashCharge * this.flashCharge * (3 - 2 * this.flashCharge));
        speed = Math.max(speed, flashTop);
      }
      if (this.swing) speed *= this.swing.kind === 'spin' ? 0.56 : STANCES[this.stance].moveMul;
      if (this.blockHeld || this.forceLightningActive) speed *= 0.52;
      if (this.swimming && !this.flashWaterRun) speed = 2.6;

      const targetVx = _pWish.x * speed;
      const targetVy = _pWish.y * speed;
      const targetVz = _pWish.z * speed;
      const curSpd = _pTang.length();
      const stopping = ml <= 0.05 && curSpd > 1.0;
      const dirDot = curSpd > 0.25 && ml > 0.05 ? _pTang.dot(_pWish) / (curSpd * Math.max(1e-4, ml)) : 1;
      const reversing = curSpd > 1.5 && dirDot < -0.25;
      const acc = this.flashCharge > 0.15
        ? 115
        : (!this.grounded && !this.swimming)
          ? 9
          : stopping
            ? 26
            : reversing
              ? 18
              : (this.saberOn ? 30 : 24);
      if (stopping) this.stopPlantT = Math.min(1, this.stopPlantT + h * 6.5);
      const fwdSpd = _pTang.dot(this.surfFwd);
      const wantFwdSpd = _pWish.dot(this.surfFwd) * speed;
      this.accelLeanFwd = damp(this.accelLeanFwd, clamp((wantFwdSpd - fwdSpd) * 0.016, -0.09, 0.08), 8, h);
      const dvx = targetVx - _pTang.x;
      const dvy = targetVy - _pTang.y;
      const dvz = targetVz - _pTang.z;
      const dl = Math.hypot(dvx, dvy, dvz);
      const maxD = acc * h;
      if (dl > maxD && dl > 1e-6) {
        _pTang.x += (dvx / dl) * maxD;
        _pTang.y += (dvy / dl) * maxD;
        _pTang.z += (dvz / dl) * maxD;
      } else {
        _pTang.set(targetVx, targetVy, targetVz);
      }

      // Directional Jedi Academy step impulse during swing windup -> strike along tangent plane
      if (this.swing && !this.swing.lungeDone && this.swing.t >= this.swing.dur * 0.15) {
        this.swing.lungeDone = true;
        const aimTarget = this.arkhamTarget?.alive ? this.arkhamTarget : (this.lockTarget?.alive ? this.lockTarget : null);
        if (aimTarget) {
          _d.copy(aimTarget.pos).sub(this.pos);
          _d.addScaledVector(this.surfUp, -_d.dot(this.surfUp));
          if (_d.lengthSq() > 0.04) {
            this.surfFwd.copy(_d.normalize());
            this.surfRight.crossVectors(this.surfFwd, this.surfUp).normalize();
          }
        }
        const lunge = (this.swing.kind === 'spin' ? 4.5 : STANCES[this.stance].lunge) * (this.swing.spinFinisher ? 1.18 : 1.0);
        const distToTarget = aimTarget ? aimTarget.pos.distanceTo(this.pos) : 99;
        const scale = distToTarget < 1.8 ? 0.25 : 1.0;
        const sX = this.swing.stepX ?? 0;
        const sZ = this.swing.stepZ ?? 1;
        _pTang.addScaledVector(this.surfFwd, sZ * lunge * scale);
        _pTang.addScaledVector(this.surfRight, -sX * lunge * scale);
      }

      // Smooth tangent facing update
      const runningWithSaber = this.saberOn && (this.sprintHeld || this.flashActive) && !this.swing && !this.blockHeld && ml > 0.1;
      let wantFwd: THREE.Vector3 | null = null;
      let turnRate = 12;
      if (this.getCameraTrackTarget() && !this.flashActive) {
        _d.copy(this.getCameraTrackTarget()!.pos).sub(this.pos);
        _d.addScaledVector(this.surfUp, -_d.dot(this.surfUp));
        if (_d.lengthSq() > 1e-4) { wantFwd = _d.normalize(); turnRate = 18; }
      } else if (runningWithSaber) {
        wantFwd = _d.copy(_pWish).normalize();
        turnRate = 14;
      } else if (this.saberOn && !this.flashActive) {
        wantFwd = _pCamF;
        turnRate = 18;
      } else if (ml > 0.1) {
        wantFwd = _d.copy(_pWish).normalize();
        turnRate = this.flashActive ? 16 : 12;
      }
      if (wantFwd) {
        const k = 1 - Math.exp(-turnRate * h);
        this.surfFwd.lerp(wantFwd, k);
        this.surfFwd.addScaledVector(this.surfUp, -this.surfFwd.dot(this.surfUp));
        if (this.surfFwd.lengthSq() > 1e-6) this.surfFwd.normalize();
        this.surfRight.crossVectors(this.surfFwd, this.surfUp).normalize();
      }
      this.flashBank = damp(this.flashBank, 0, 10, h);
    }

    // Jump & Jedi Force Double Jump strictly along +surfUp
    if (this.grounded || this.flashWaterRun) this.airJumps = 1;
    if (this.jumpQueued) {
      if ((this.grounded || this.flashWaterRun) && !this.swimming && !this.isRolling) {
        vRad = this.flashCharge > 0.35 ? 11.4 : (this.saberOn ? 7.6 : 6.8);
        this.grounded = false;
        this.flashWaterRun = false;
      } else if (!this.grounded && !this.flashWaterRun && this.airJumps > 0 && !this.swimming && !this.isRolling) {
        this.airJumps = 0;
        vRad = this.flashCharge > 0.35 ? 11.8 : 9.4;
        const mv = inp.move();
        if (Math.hypot(mv.x, mv.y) > 0.15) {
          game.cam.getSphericalBasis(_pCamF, _pCamR);
          _pWish.set(0, 0, 0).addScaledVector(_pCamF, mv.y).addScaledVector(_pCamR, mv.x).normalize();
          _pTang.multiplyScalar(0.4).addScaledVector(_pWish, 5.6);
          this.surfFwd.copy(_pWish);
          this.surfRight.crossVectors(this.surfFwd, this.surfUp).normalize();
        }
        this.doubleJumpT = 0.56;
        const feet = this.pos.clone().addScaledVector(this.surfUp, 0.15);
        this.avatar.oneShot('Roll', { timeScale: 1.48 });
        this.game.fx.burst(feet, 0x70e8ff, 22, 6.2, { life: 0.34, gravity: 0, drag: 3.2 });
        this.game.fx.flash(feet, 0x78e8ff, 0.9, 0.16);
        this.game.audio.swing(0.78);
        this.game.input.rumble(55, 0.22, 0.32);
      }
      this.jumpQueued = false;
    }

    // Apply radial body gravity (22 on Tython, 10.5 on Moon Ashla -> heroic low-g leaps!)
    const grav = dom.gravityStrength > 0.1 ? dom.gravityStrength : dom.body.gravity;
    vRad -= grav * h;

    const oldSphDist = this.pos.distanceTo(dom.body.center);
    this.vel.copy(_pTang).addScaledVector(this.surfUp, vRad);
    this.pos.addScaledVector(this.vel, h);

    // Contextual Ledge-Mantle / Low-Obstacle Vault on spherical ledges, temple steps & climbable rims
    const mvSph = inp.move();
    const wantsSphVault =
      this.vaultCD <= 0 &&
      !this.swimming &&
      !this.isRolling &&
      !this.swing &&
      (this.sprintHeld || !this.grounded || this.jumpQueued || Math.hypot(mvSph.x, mvSph.y) > 0.45);
    if (wantsSphVault) {
      const probeDist = 0.95;
      _pProbePos.copy(this.pos).addScaledVector(this.surfFwd, probeDist);
      _pProbeUp.subVectors(_pProbePos, dom.body.center).normalize();
      const aheadWalkR = dom.body.walkableRadiusAt(_pProbeUp);
      const rise = aheadWalkR - oldSphDist;
      if (rise >= 0.98 && rise <= 2.2) {
        this.vaultStart.copy(this.pos);
        walkablePos(dom.body, _pProbeUp, 0, this.vaultEnd);
        this.vaultUp.copy(this.surfUp);
        this.vaultDur = clamp(0.28 + rise * 0.085, 0.28, 0.42);
        this.vaultT = this.vaultDur;
        this.vaultCD = 0.48;
        this.jumpQueued = false;
        this.grounded = false;
        this.avatar.oneShot('Roll', { timeScale: 1.45 });
        this.game.fx.burst(this.pos.clone().addScaledVector(this.surfUp, 0.25), 0xd8d2c0, 8, 3.5, { life: 0.25 });
        this.game.audio.swing(0.92);
        this.game.input.rumble(45, 0.16, 0.14);
        this.updateBladeHits();
        return;
      }
    }

    // Resolve lightweight spherical-tangent cylinder obstacle colliders (Tython temple pillars, walls, towers)
    const obsList = this.sphericalObstacles;
    if (obsList.length > 0) {
      const pRad = 0.42;
      const bodyCenter = dom.body.center;
      const bodyId = dom.body.id;
      for (let oi = 0; oi < obsList.length; oi++) {
        const ob = obsList[oi];
        if (ob.bodyId !== bodyId) continue;
        // Fast angular pre-cull (cos(angle) > 0.999 -> within ~115m on Tython R=2600)
        if (ob.dir.dot(this.surfUp) < 0.9985) continue;
        const obSurfR = dom.body.surfaceRadiusAt(ob.dir) + ob.baseAlt;
        _pTmp.copy(ob.dir).multiplyScalar(obSurfR).add(bodyCenter);
        _pTmp2.subVectors(this.pos, _pTmp);
        const relAlt = _pTmp2.dot(ob.dir);
        if (relAlt < -1.0 || relAlt > ob.height) continue;
        _pTmp2.addScaledVector(ob.dir, -relAlt);
        const minD = ob.radius + pRad;
        const dSq = _pTmp2.lengthSq();
        if (dSq < minD * minD) {
          // Climbable low obstacle rim vault when sprinting/jumping into it
          const topRise = ob.height - Math.max(0, relAlt);
          if (ob.climbable && wantsSphVault && topRise >= 0.55 && topRise <= 2.1 && this.vaultCD <= 0) {
            this.vaultStart.copy(this.pos);
            this.vaultEnd.copy(ob.dir).multiplyScalar(obSurfR + ob.height + 0.02).add(bodyCenter);
            this.vaultUp.copy(ob.dir);
            this.vaultDur = clamp(0.28 + topRise * 0.08, 0.28, 0.42);
            this.vaultT = this.vaultDur;
            this.vaultCD = 0.48;
            this.jumpQueued = false;
            this.grounded = false;
            this.avatar.oneShot('Roll', { timeScale: 1.45 });
            this.game.audio.swing(0.92);
            this.updateBladeHits();
            return;
          }
          const d = Math.sqrt(dSq) || 0.001;
          _pTmp2.divideScalar(d);
          this.pos.addScaledVector(_pTmp2, minD - d + 0.01);
          // Cancel inward tangent velocity component
          const vn = _pTang.dot(_pTmp2);
          if (vn < 0) _pTang.addScaledVector(_pTmp2, -vn);
        }
      }
    }

    // Re-evaluate dominant body radial height & walkable surface deck
    const newUp = _a.subVectors(this.pos, dom.body.center);
    const newDist = newUp.length();
    if (newDist > 1e-4) newUp.divideScalar(newDist);
    else newUp.copy(this.surfUp);

    const walkR = dom.body.walkableRadiusAt(newUp);
    const surfR = dom.body.surfaceRadiusAt(newUp);
    const snap = this.grounded ? (this.flashCharge > 0.25 ? 0.78 : 0.52) : 0;

    if (newDist <= walkR + snap && vRad <= 0.01) {
      if (!this.grounded && this.swing?.kind === 'dfa') this.dfaImpact();
      this.pos.copy(newUp).multiplyScalar(walkR).add(dom.body.center);
      vRad = 0;
      parallelTransportBasis(this.surfUp, newUp, this.surfFwd, this.surfRight);
      this.surfUp.copy(newUp);
      _pTang.addScaledVector(newUp, -_pTang.dot(newUp));
      this.vel.copy(_pTang);
      this.grounded = true;
    } else {
      this.grounded = false;
    }

    // Spherical ocean swimming & Flash water-running on bodies with oceanRadius > 0
    const horizSpd = _pTang.length();
    this.swimming = false;
    this.flashWaterRun = false;
    const oceanR = dom.body.oceanRadius;
    if (oceanR > 0 && surfR < oceanR - 0.1) {
      const curR = this.pos.distanceTo(dom.body.center);
      if (this.flashCharge > 0.2 && horizSpd > 13 && curR <= oceanR + 0.35 && vRad <= 0.1) {
        this.pos.copy(newUp).multiplyScalar(oceanR + 0.04).add(dom.body.center);
        this.vel.copy(_pTang);
        this.grounded = true;
        this.flashWaterRun = true;
      } else if (surfR < oceanR - 1.4 && curR < oceanR - 1.4) {
        this.pos.copy(newUp).multiplyScalar(oceanR - 1.4).add(dom.body.center);
        if (vRad < 0) vRad = 0;
        this.vel.copy(_pTang).addScaledVector(newUp, vRad);
        this.swimming = true;
        this.grounded = false;
      }
    }

    // Keep local yaw synchronized in (east, south) tangent coordinates
    surfaceBasis(this.surfUp, _pEast, _pNorth);
    this.yaw = Math.atan2(this.surfFwd.dot(_pEast), -this.surfFwd.dot(_pNorth));

    // Swing progression + Ghost of Tsushima mixable 5-hit stance combo chain window
    this.advanceSwingChain(h);

    this.updateBladeHits();
  }

  private dfaImpact() {
    const p = this.pos.clone();
    const up = this.upVec(_pUp);
    this.game.fx.burst(p.clone().addScaledVector(up, 0.25), 0xffe0a0, 85, 11, { life: 0.65 });
    this.game.fx.flash(p.clone().addScaledVector(up, 0.5), 0xffb060, 2.2, 0.25);
    this.game.hud.flare('#ffc868', 0.65, 0.5, 0.55, 0.36);
    this.game.scorch.stamp(p.clone().addScaledVector(up, 0.02), up.clone(), this.forward, 0.48, 1.35);
    this.game.cam.shake(0.65);
    this.game.hitStop(0.055);
    this.game.input.rumble(200, 0.8, 1.0);
    this.game.audio.clash();
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      const d = e.pos.distanceTo(p);
      if (d < 4.2) {
        _d.copy(e.pos).sub(p);
        _d.addScaledVector(up, -_d.dot(up));
        if (_d.lengthSq() > 1e-6) _d.normalize(); else _d.copy(this.forward);
        _pHitFrom.copy(this.pos);
        _pHitSweep.copy(_d).multiplyScalar(0.35).addScaledVector(up, -0.94).normalize();
        _pHitImpact.copy(e.pos).addScaledVector(up, 1.35);
        _pHitInfo.hitZone = 'head';
        _pHitInfo.arc = 'dfa';
        _pHitInfo.heavy = true;
        _pHitInfo.forceMag = 1.4;
        e.damage(68, this.pos, _pHitInfo);
        e.knockback(_d.clone().multiplyScalar(8.5).addScaledVector(up, -1.5));
      }
    }
  }

  private updateBladeHits() {
    const sab = this.avatar.saber;
    const pose = bladePose(this.swing, this.stance, Math.max(this.blockHeld ? 1 : 0, this.autoBlock), _h, _d, this.game.time, 0, sab.staffMode, this.zanshinT > 0 ? this.zanshinT / 1.25 : 0);
    this.bladeActive = pose.active;
    this.lastTwistYaw = pose.twistYaw;
    this.lastTwistPitch = pose.twistPitch;

    const isSphNow = this.game.isInSphericalMode() && this.sphInit;
    let rearTip: THREE.Vector3 | null = null;
    if (isSphNow) {
      quatFromUpForward(this.surfUp, this.surfFwd, _pQuat);
      this.bladeA.copy(_h).applyQuaternion(_pQuat).add(this.pos);
      const worldDir = _a.copy(_d).applyQuaternion(_pQuat);
      this.bladeB.copy(this.bladeA).addScaledVector(worldDir, sab.length);
      if (sab.staffMode) {
        rearTip = _pRearTip.copy(this.bladeA).addScaledVector(worldDir, -(sab.length + 0.42));
      }
    } else {
      const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
      this.bladeA.set(this.pos.x + _h.x * c + _h.z * s, this.pos.y + _h.y, this.pos.z - _h.x * s + _h.z * c);
      const dx = _d.x * c + _d.z * s, dz = -_d.x * s + _d.z * c;
      this.bladeB.set(this.bladeA.x + dx * sab.length, this.bladeA.y + _d.y * sab.length, this.bladeA.z + dz * sab.length);
      if (sab.staffMode) {
        rearTip = _pRearTip.set(
          this.bladeA.x - dx * (sab.length + 0.42),
          this.bladeA.y - _d.y * (sab.length + 0.42),
          this.bladeA.z - dz * (sab.length + 0.42),
        );
      }
    }

    if (!sab.on) return;

    // Capture true blade-tip sweep velocity BEFORE tryScorch updates prevTipW / prevRearW!
    _pTipVel.subVectors(this.bladeB, this.prevTipW);
    if (rearTip) _pRearVel.subVectors(rearTip, this.prevRearW);
    else _pRearVel.set(0, 0, 0);

    // Glowing fading lightsaber scorch skidmarks whenever front OR rear blade grazes ground, walls, or cover!
    const tryScorch = (tip: THREE.Vector3, prev: THREE.Vector3) => {
      const moveDir = _a.copy(tip).sub(prev);
      if (moveDir.lengthSq() < 1e-4) moveDir.copy(this.forward);
      else moveDir.normalize();
      const emitScorch = (
        hitP: THREE.Vector3,
        norm: THREE.Vector3,
        width: number,
        lifeSec: number,
        burstPos: THREE.Vector3,
        col: number,
        count: number,
        speed: number,
        fxLife: number,
      ) => {
        if (this.game.scorch.stamp(hitP, norm, moveDir, width, lifeSec)) {
          this.game.fx.burst(burstPos, col, count, speed, { life: fxLife });
          if (this.scorchAudioCD <= 0) {
            this.scorchAudioCD = 0.12;
            (this.game.audio as unknown as { scorchTick?: () => void }).scorchTick?.();
          }
        }
      };

      const isSph = this.game.isInSphericalMode();
      const dom = isSph ? resolveDominantSphericalBody(tip, this.game.activeSphericalBodies, _pDomRes) : null;
      const g = !isSph ? this.game.phys.ground(tip.x, tip.z, tip.y + 0.8, _g) : null;

      if (dom && dom.dist <= dom.walkableR + 0.24) {
        const hitP = _b.copy(dom.body.center).addScaledVector(dom.up, dom.walkableR + 0.01);
        emitScorch(hitP, dom.up, 0.13, 0.44, hitP.clone().addScaledVector(dom.up, 0.05), 0xffa848, 3, 4.2, 0.22);
      } else if (g && tip.y <= g.h + 0.24) {
        const hitP = _b.set(tip.x, g.h + 0.01, tip.z);
        emitScorch(hitP, g.normal, 0.13, 0.44, hitP.clone().setY(g.h + 0.06), 0xffa848, 3, 4.2, 0.22);
      } else if (this.game.phys.insideOBB(tip, 0.14)) {
        const upV = this.upVec(_pUp);
        const wallNorm = _b.copy(this.bladeA).sub(tip);
        wallNorm.addScaledVector(upV, -wallNorm.dot(upV));
        if (wallNorm.lengthSq() > 1e-4) wallNorm.normalize(); else wallNorm.copy(upV);
        const surfP = tip.clone().addScaledVector(wallNorm, 0.16);
        emitScorch(surfP, wallNorm, 0.12, 0.42, surfP, 0xffb452, 4, 4.5, 0.24);
      } else {
        const props = (this.game.world as { forceProps?: ForceProp[] }).forceProps;
        if (props) {
          for (const pr of props) {
            if (pr.held) continue;
            const d2 = tip.distanceToSquared(pr.pos);
            const r = pr.radius + 0.22;
            if (d2 < r * r) {
              const upV = this.upVec(_pUp);
              const n = _b.copy(tip).sub(pr.pos);
              if (n.lengthSq() > 1e-4) n.normalize(); else n.copy(upV);
              const surfP = pr.pos.clone().addScaledVector(n, pr.radius + 0.02);
              emitScorch(surfP, n, 0.11, 0.36, surfP, 0xffb452, 4, 4.5, 0.22);
              break;
            }
          }
        }
      }
      prev.copy(tip);
    };

    tryScorch(this.bladeB, this.prevTipW);
    if (rearTip) tryScorch(rearTip, this.prevRearW);

    if (!this.swing || !this.bladeActive) return;

    const isHeavy = this.swing.kind === 'heavy' || this.swing.weight === 'heavy';
    const isKick = this.swing.arc === 'kick_cleave';
    const aoeR = this.swing.aoeRadius ?? 0;
    const up = this.upVec(_pUp);
    const fwdNow = this.forward;

    for (const e of this.game.enemies.ground) {
      if (!e.alive || this.swing.hit.has(e)) continue;
      if (e.pos.distanceToSquared(this.pos) > 25) continue;
      e.capsule(_a, _b);
      const dFront = segSegDist(this.bladeA, this.bladeB, _a, _b);
      const dRear = rearTip ? segSegDist(this.bladeA, rearTip, _a, _b) : 99;
      const distCenter = e.pos.distanceTo(this.pos);
      const hitByBlade = Math.min(dFront, dRear) < e.radius + 0.16;
      let hitByKick = false;
      if (isKick && distCenter < e.radius + 1.85) {
        _d.copy(e.pos).sub(this.pos);
        _d.addScaledVector(up, -_d.dot(up));
        if (_d.lengthSq() > 1e-6) _d.normalize();
        hitByKick = _d.dot(fwdNow) > 0.25;
      }
      const hitByAoe = aoeR > 0 && distCenter < e.radius + aoeR;

      if (hitByBlade || hitByKick || hitByAoe) {
        this.swing.hit.add(e);
        // Exact impact point along enemy capsule (zero heap allocations)
        if (hitByBlade) {
          if (rearTip && dRear < dFront) {
            closestPointOnSegB(this.bladeA, rearTip, _a, _b, _pHitImpact);
          } else {
            closestPointOnSegB(this.bladeA, this.bladeB, _a, _b, _pHitImpact);
          }
        } else {
          _pHitImpact.lerpVectors(_a, _b, 0.55);
        }
        const mid = _pHitImpact;
        const unblockable = !!this.swing.unblockable || this.inAbyssEdge;
        const blk = e.tryBlock(this.pos, this.swing.staggerDmg, this.stance, isHeavy, unblockable);

        if (isHeavy && !blk.counterMatch) {
          this.wrongStancePulseT = 1.8;
          this.recommendedStance = blk.recommendedStance;
        }

        if (blk.blocked) {
          this.game.fx.burst(mid, blk.counterMatch ? 0xfff2b0 : 0xffc888, blk.counterMatch ? 44 : 28, 8.2, { life: 0.40 });
          this.game.fx.flash(mid, 0xffffff, 0.92, 0.14);
          this.game.hud.flare(blk.counterMatch ? '#fff0a8' : '#ffb870', 0.52, 0.5, 0.48, 0.26);
          if (blk.counterMatch && isHeavy) {
            this.game.audio.staggerCrack(mid);
          } else {
            this.game.audio.clash(mid);
          }
          this.game.hitStop(0.042);
          this.game.cam.shake(0.32);
          this.game.input.rumble(110, 0.6, 0.65);
          const back = _d.copy(this.pos).sub(e.pos);
          back.addScaledVector(up, -back.dot(up));
          if (back.lengthSq() > 1e-6) back.normalize();
          this.vel.addScaledVector(back, 2.6);
          continue;
        }

        // Compute real directional blade sweep velocity & hit zone for authentic directional hit/ragdoll physics
        const arcStr = this.swing.arc ?? this.swing.kind;
        const relH = _pTmp.subVectors(_pHitImpact, e.pos).dot(up);
        let hitZone: 'head' | 'torso' | 'legs' = relH > 1.38 ? 'head' : relH < 0.72 ? 'legs' : 'torso';
        if ((arcStr === 'overhead' || arcStr === 'dfa') && relH > 1.18) hitZone = 'head';
        else if (arcStr === 'lowsweep' && relH < 0.92) hitZone = 'legs';

        const useRearVel = !!(rearTip && dRear < dFront);
        const rawTipV = useRearVel ? _pRearVel : _pTipVel;
        if (arcStr === 'thrust' || this.swing.kind === 'heavenly_strike' || isKick) {
          _pHitSweep.copy(e.pos).sub(this.pos);
          _pHitSweep.addScaledVector(up, -_pHitSweep.dot(up));
          if (_pHitSweep.lengthSq() > 1e-4) _pHitSweep.normalize();
          else _pHitSweep.copy(fwdNow);
          if (isKick) _pHitSweep.addScaledVector(up, 0.22).normalize();
        } else if (this.swing.kind === 'dfa') {
          _pHitSweep.copy(fwdNow).multiplyScalar(0.35).addScaledVector(up, -0.94).normalize();
        } else if (rawTipV.lengthSq() > 0.0004) {
          _pHitSweep.copy(rawTipV).normalize();
        } else if (this.swing.u.lengthSq() > 1e-4) {
          const ux = this.swing.u.x;
          const uy = this.swing.u.y;
          const uz = this.swing.u.z;
          if (isSphNow) {
            _pHitSweep.set(ux, uy, uz).applyQuaternion(_pQuat).normalize();
          } else {
            const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
            _pHitSweep.set(ux * c + uz * s, uy, -ux * s + uz * c).normalize();
          }
        } else {
          _pHitSweep.copy(fwdNow);
        }

        const isSpecial = this.swing.kind === 'heavenly_strike' || this.swing.kind === 'riposte' || this.swing.kind === 'dodge_counter';
        _pHitFrom.copy(this.pos);
        _pHitInfo.hitZone = hitZone;
        _pHitInfo.arc = arcStr;
        _pHitInfo.heavy = isHeavy || isSpecial;
        _pHitInfo.forceMag = isSpecial ? 1.48 : isHeavy ? 1.24 : 0.92;

        // Direct strike or stagger break!
        e.damage(this.swing.dmg, this.pos, _pHitInfo);
        if (isKick) {
          const push = _d.copy(e.pos).sub(this.pos);
          push.addScaledVector(up, -push.dot(up));
          if (push.lengthSq() > 0.01) push.normalize();
          else push.copy(fwdNow);
          e.knockback(push.clone().multiplyScalar(11.5).addScaledVector(up, 3.4));
        }
        this.lastSaberHitT = this.game.time;
        if (this.swing.mixedFinisher) {
          this.addResolve(0.20);
        }
        if (this.isVaapad) {
          this.vaapadResonance = Math.min(100, this.vaapadResonance + (isHeavy ? 18 : 14));
        }
        // Directional cauterized saber sparks spraying along sweepDir from exact impactPos!
        this.game.fx.burst(mid, isSpecial ? 0xffe878 : 0xffa858, isSpecial || isHeavy ? 38 : 24, isSpecial ? 9.5 : isHeavy ? 8.0 : 6.5, {
          life: 0.42,
          gravity: 9.2,
          dir: _pHitSweep,
          spread: 0.46,
        });
        this.game.fx.flash(mid, isSpecial ? 0xffffff : STANCES[this.stance].hex, isSpecial || isHeavy ? 1.05 : 0.65, 0.14);
        this.game.audio.hit(mid);
        this.game.hitStop(isSpecial ? 0.082 : isHeavy ? 0.068 : 0.042);
        this.game.cam.shake(isSpecial ? 0.52 : isHeavy ? 0.40 : 0.20);
        this.game.cam.punchFov(isSpecial ? -2.8 : isHeavy ? -1.8 : -0.9);
        this.game.input.rumble(isSpecial || isHeavy ? 155 : 85, 0.52, isSpecial || isHeavy ? 0.88 : 0.45);
      }
    }

    // Also check lightsaber hits against capital ship hangar Blast Doors, Reactor Cores & Lucrehulk interior droids!
    const spaceHangar = this.game.space as unknown as {
      hitHangarSegment?: (a: THREE.Vector3, b: THREE.Vector3, dmg: number) => { hit: boolean; point: THREE.Vector3; label: string; destroyed: boolean } | null;
    };
    const hangarHitKey = this.game.space;
    if (spaceHangar?.hitHangarSegment && !this.swing.hit.has(hangarHitKey)) {
      const hh = spaceHangar.hitHangarSegment(this.bladeA, this.bladeB, this.swing.dmg)
        ?? (rearTip ? spaceHangar.hitHangarSegment(this.bladeA, rearTip, this.swing.dmg) : null);
      if (hh?.hit) {
        this.swing.hit.add(hangarHitKey);
        this.game.fx.burst(hh.point, hh.destroyed ? 0xffa030 : 0xffe490, hh.destroyed ? 50 : 24, 8, { life: 0.45 });
        this.game.fx.flash(hh.point, 0xffffff, 1.0, 0.14);
        this.game.audio.clash();
        this.game.cam.shake(hh.destroyed ? 0.55 : 0.22);
        this.game.input.rumble(120, 0.55, 0.65);
      }
    }
    const nabooHitKey = this.game.assault;
    if (this.game.assault?.active && nabooHitKey && !this.swing.hit.has(nabooHitKey)) {
      const nh = this.game.assault.hitNabooInteriorSegment(this.bladeA, this.bladeB, this.swing.dmg)
        ?? (rearTip ? this.game.assault.hitNabooInteriorSegment(this.bladeA, rearTip, this.swing.dmg) : null);
      if (nh?.hit) {
        this.swing.hit.add(nabooHitKey);
        this.game.fx.burst(nh.point, nh.destroyed ? 0xffa030 : 0xffe490, nh.destroyed ? 50 : 24, 8, { life: 0.45 });
        this.game.fx.flash(nh.point, 0xffffff, 1.0, 0.14);
        this.game.audio.clash();
        this.game.cam.shake(nh.destroyed ? 0.55 : 0.22);
        this.game.input.rumble(120, 0.55, 0.65);
      }
    }
  }

  private respawn() {
    this.dead = false;
    this.health = 100; this.force = 100;
    this.avatar.clearShot(0);
    this.avatar.play('Idle_Loop', 0);
    const o66 = this.game.order66 as unknown as { active?: boolean; respawnAtCheckpoint?: () => void };
    if (o66?.active && o66.respawnAtCheckpoint) {
      o66.respawnAtCheckpoint();
      return;
    }
    const camp = (this.game as unknown as { campaign?: { active?: boolean; respawnAtCheckpoint?: () => void } }).campaign;
    if (camp?.active && camp.respawnAtCheckpoint) {
      camp.respawnAtCheckpoint();
      return;
    }
    this.place(this.respawnPoint.x, this.respawnPoint.z, this.yaw);
  }

  clampWorld() {
    const campActive = !!(this.game as unknown as { campaign?: { active?: boolean } }).campaign?.active;
    const lim = campActive ? 15000 : this.game.order66?.active ? 2600 : 1350;
    this.pos.x = clamp(this.pos.x, -lim, lim);
    this.pos.z = clamp(this.pos.z, -lim, lim);
  }

  // ------------------------------------------------------------------ render-rate visuals
  footFrame(dt: number) {
    const av = this.avatar, sab = av.saber;
    const isSph = this.game.isInSphericalMode() && this.sphInit;
    av.setVisible(true);
    av.root.position.copy(this.pos);
    if (isSph) {
      quatFromUpForward(this.surfUp, this.surfFwd, av.root.quaternion);
    } else {
      av.root.rotation.set(0, this.yaw, 0);
    }

    if (this.dead) {
      this.clearFlashVisuals();
      av.update(dt);
      av.syncMaceWinduSkin();
      sab.on = false;
      sab.update(dt, true, false);
      return;
    }

    let horiz: number;
    let vertVel: number;
    let localFwd: number;
    let localRight: number;
    if (isSph) {
      vertVel = this.vel.dot(this.surfUp);
      _pTang.copy(this.vel).addScaledVector(this.surfUp, -vertVel);
      horiz = _pTang.length();
      localFwd = horiz > 0.15 ? _pTang.dot(this.surfFwd) / horiz : 0;
      localRight = horiz > 0.15 ? _pTang.dot(this.surfRight) / horiz : 0;
    } else {
      horiz = Math.hypot(this.vel.x, this.vel.z);
      vertVel = this.vel.y;
      const sinY = Math.sin(this.yaw), cosY = Math.cos(this.yaw);
      localFwd = horiz > 0.15 ? (this.vel.x * sinY + this.vel.z * cosY) / horiz : 0;
      localRight = horiz > 0.15 ? (-this.vel.x * cosY + this.vel.z * sinY) / horiz : 0;
    }
    this.autoBlock = Math.max(0, this.autoBlock - dt * 3.5);
    const wantBlock = this.blockHeld ? 1 : this.autoBlock;
    this.blockBlend = dt > 0 ? damp(this.blockBlend, wantBlock, 18, dt) : wantBlock;
    const wantZoom = this.blockHeld ? 1 : 0;
    this.blockZoom = dt > 0 ? damp(this.blockZoom, wantZoom, 12, dt) : wantZoom;
    const armed = sab.on || sab.extended > 0;

    // Smooth Flash intensity driven by charge + movement speed
    const speedRatio = clamp((horiz - 9) / 34, 0, 1);
    const targetFlash = this.flashActive ? Math.max(0.28, this.flashCharge * (0.42 + 0.58 * speedRatio)) : 0;
    this.flashIntensity = dt > 0 ? damp(this.flashIntensity, targetFlash, 10, dt) : targetFlash;

    const isHardRoll = this.rollT > 0;
    const isEvading = this.evadeT > 0 && !isHardRoll;
    if (!isHardRoll) {
      // Cap locomotion speed arg at 21 so Flash runs at a fierce ~3.1x cadence without jittering
      av.locomotion(Math.min(horiz, 21), this.grounded, this.swimming, vertVel, armed && !this.flashActive, this.blockHeld, localFwd, localRight, dt);
    }

    // Track landing squash absorption (landCompress) & gentle turn-rate banking (turnBank)
    if (!this.grounded && !this.swimming) {
      if (vertVel < this.prevAirVertVel) this.prevAirVertVel = vertVel;
    } else if (!this.wasGroundedAnim && this.grounded && !this.swimming) {
      const impactSpd = clamp(-this.prevAirVertVel, 0, 18);
      if (impactSpd > 2.2) {
        this.landCompress = Math.max(this.landCompress, clamp((impactSpd - 1.8) / 10.5, 0.16, 1.0));
        if (!this.swing && !this.isRolling && impactSpd > 4.2 && av.has('Jump_Land')) {
          av.oneShot('Jump_Land', { fade: 0.12, timeScale: impactSpd > 9 ? 0.92 : 1.08 });
        }
        if (impactSpd > 5.0) {
          this.game.fx.burst(this.pos.clone().addScaledVector(this.upVec(_pUp), 0.10), 0xcac0ae, 7, 3.2, { life: 0.28, gravity: 9 });
        }
        if (impactSpd > 6.5) {
          this.game.cam.shake(clamp((impactSpd - 6.0) / 14, 0.08, 0.26));
        }
      }
      this.prevAirVertVel = 0;
    } else if (this.swimming) {
      this.prevAirVertVel = 0;
      this.landCompress = 0;
    }
    this.wasGroundedAnim = this.grounded;
    if (dt > 0) {
      this.landCompress = damp(this.landCompress, 0, 8.2, dt);
      if (this.landCompress < 0.005) this.landCompress = 0;
      this.stopPlantT = damp(this.stopPlantT, 0, 7.5, dt);
      if (this.stopPlantT < 0.005) this.stopPlantT = 0;
      this.accelLeanFwd = damp(this.accelLeanFwd, 0, 7.5, dt);
      if (this.forcePushAnimT > 0) this.forcePushAnimT = Math.max(0, this.forcePushAnimT - dt);
      if (this.parryDeflectT > 0) this.parryDeflectT = Math.max(0, this.parryDeflectT - dt);
      if (this.blockImpactT > 0) this.blockImpactT = Math.max(0, this.blockImpactT - dt);
    }

    let yawRate = 0;
    if (dt > 1e-4) {
      if (isSph) {
        _pTmp.crossVectors(this.prevFrameFwd, this.surfFwd);
        const sinA = clamp(_pTmp.dot(this.surfUp), -1, 1);
        const cosA = clamp(this.prevFrameFwd.dot(this.surfFwd), -1, 1);
        yawRate = Math.atan2(sinA, cosA) / dt;
      } else {
        yawRate = wrapAngle(this.yaw - this.prevFrameYaw) / dt;
      }
    }
    this.prevFrameYaw = this.yaw;
    if (isSph) this.prevFrameFwd.copy(this.surfFwd);
    else this.prevFrameFwd.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));

    const wantTurnBank =
      horiz > 1.8 && this.grounded && !isHardRoll && !this.swing && this.flashIntensity <= 0.05
        ? clamp(-yawRate * 0.044 * clamp(horiz / 5.4, 0, 1), -0.20, 0.20)
        : 0;
    this.turnBank = dt > 0 ? damp(this.turnBank, wantTurnBank, 10, dt) : wantTurnBank;

    // Smooth jog & sprint saber-drag blends (carries saber low one-handed instead of glued to chest!)
    const wantSprintPose = (armed && !this.swing && !this.blockHeld && !this.saberThrow && (this.sprintHeld || this.flashIntensity > 0.15) && horiz > 5.0 && this.grounded) ? 1 : 0;
    this.sprintPoseBlend = dt > 0 ? damp(this.sprintPoseBlend, wantSprintPose, 11, dt) : wantSprintPose;
    const wantJogArmed = (armed && !this.swing && !this.blockHeld && !this.saberThrow && !this.sprintHeld && this.flashIntensity <= 0.15 && horiz > 2.2 && this.grounded)
      ? clamp((horiz - 2.2) / 1.8, 0, 1)
      : 0;
    this.jogArmedBlend = dt > 0 ? damp(this.jogArmedBlend, wantJogArmed, 10, dt) : wantJogArmed;

    // Layer athletic Flash forward lean / cornering bank OR Ghost of Tsushima full-body choreography
    const parryDef = this.parryDeflectT > 0 ? clamp(this.parryDeflectT / 0.26, 0, 1) : 0;
    const blockRec = this.blockImpactT > 0 ? clamp(this.blockImpactT / 0.20, 0, 1) : 0;
    const swingPose = (armed && !isHardRoll && !this.saberThrow && this.doubleJumpT <= 0)
      ? bladePose(
          this.swing,
          this.stance,
          this.blockBlend,
          _h,
          _d,
          this.game.time,
          this.sprintPoseBlend,
          sab.staffMode,
          this.zanshinT > 0 ? this.zanshinT / 1.25 : 0,
          this.jogArmedBlend,
          parryDef,
          blockRec,
        )
      : null;

    // Force Push anticipation/thrust hip-drive accent
    let pushBodyY = 0;
    let pushBodyRx = 0;
    let pushTwistYaw = 0;
    let pushTwistPitch = 0;
    let pushPalmW = 0;
    let pushPalmZ = 0.25;
    if (this.forcePushAnimT > 0 && !this.isRolling) {
      const pu = 1 - this.forcePushAnimT / Math.max(0.01, this.forcePushAnimDur);
      const comboBoost = this.forcePushCombo ? 1.22 : 1.0;
      if (pu < 0.22) {
        const coil = Math.sin((pu / 0.22) * Math.PI * 0.5);
        pushBodyY = -0.05 * coil;
        pushBodyRx = -0.07 * coil;
        pushTwistYaw = 0.30 * coil * comboBoost;
        pushTwistPitch = -0.08 * coil;
        pushPalmW = coil * 0.85;
        pushPalmZ = 0.16;
      } else if (pu < 0.64) {
        const th = Math.sin(((pu - 0.22) / 0.42) * Math.PI * 0.5);
        pushBodyY = -0.11 * th * comboBoost;
        pushBodyRx = 0.18 * th * comboBoost;
        pushTwistYaw = (0.30 * (1 - th) - 0.48 * th) * comboBoost;
        pushTwistPitch = 0.18 * th * comboBoost;
        pushPalmW = 1.0;
        pushPalmZ = 0.16 + 0.64 * th;
      } else {
        const rec = 1 - (pu - 0.64) / 0.36;
        const rSmooth = rec * rec * (3 - 2 * rec);
        pushBodyY = -0.11 * rSmooth;
        pushBodyRx = 0.18 * rSmooth;
        pushTwistYaw = -0.48 * rSmooth;
        pushTwistPitch = 0.18 * rSmooth;
        pushPalmW = rSmooth;
        pushPalmZ = 0.80 * rSmooth + 0.24 * (1 - rSmooth);
      }
    }

    const landY = -0.18 * this.landCompress - 0.10 * this.stopPlantT;
    const landRx = 0.16 * this.landCompress + this.accelLeanFwd - 0.12 * this.stopPlantT;
    let wantBodyY = landY + pushBodyY;
    let wantBodyRx = landRx + pushBodyRx;
    let wantBodyRy = 0;
    let wantBodyRz = this.turnBank;

    if (this.flashIntensity > 0.05 && horiz > 6) {
      wantBodyRx += 0.24 * this.flashIntensity * speedRatio;
      wantBodyRz = this.flashBank;
    } else if (isEvading) {
      const evBell = Math.sin(clamp(this.evadeT / 0.34, 0, 1) * Math.PI);
      const sy = Math.sin(this.yaw);
      const cy = Math.cos(this.yaw);
      const evLocZ = this.evadeDir.x * sy + this.evadeDir.z * cy;
      const evLocX = this.evadeDir.x * cy - this.evadeDir.z * sy;
      wantBodyY -= 0.16 * evBell;
      wantBodyRx += evLocZ * 0.22 * evBell;
      wantBodyRz += -evLocX * 0.30 * evBell;
    } else if (swingPose && this.grounded) {
      const leanXSigned = swingPose.bodyLeanX;
      wantBodyY -= swingPose.bodyDip + this.blockBlend * 0.05;
      // Avoid double-hunching during sprint/armed jog: GLB run clip already leans forward ~0.22 rad
      const spCap = !this.swing && this.sprintPoseBlend > 0.2
        ? Math.min(swingPose.bodyLeanZ, 0.04) - 0.04 * this.sprintPoseBlend
        : !this.swing && this.jogArmedBlend > 0.2
          ? Math.min(swingPose.bodyLeanZ, 0.04) - 0.04 * this.jogArmedBlend
          : swingPose.bodyLeanZ;
      wantBodyRx += spCap;
      wantBodyRy = swingPose.bodySpinYaw;
      wantBodyRz = leanXSigned + this.turnBank * (this.swing ? 0.22 : 0.92);
    } else if (this.grounded && !isHardRoll && horiz > 4.8) {
      wantBodyRx += 0.03 * clamp((horiz - 4.5) / 3.0, 0, 1);
    }

    if (dt > 0) {
      const bodyRate = this.swing || this.forcePushAnimT > 0 || isEvading ? 16 : 9.5;
      this.smoothBodyY = damp(this.smoothBodyY, wantBodyY, bodyRate, dt);
      this.smoothBodyRx = damp(this.smoothBodyRx, wantBodyRx, bodyRate, dt);
      this.smoothBodyRz = damp(this.smoothBodyRz, wantBodyRz, bodyRate, dt);
      if (Math.abs(wantBodyRy) > 0.02) {
        this.smoothBodyRy = wantBodyRy;
      } else {
        this.smoothBodyRy = wrapAngle(dampAngle(this.smoothBodyRy, 0, 16, dt));
      }
    } else {
      this.smoothBodyY = wantBodyY;
      this.smoothBodyRx = wantBodyRx;
      this.smoothBodyRy = wantBodyRy;
      this.smoothBodyRz = wantBodyRz;
    }
    const canGroundFeet = this.grounded && !this.swimming && !isHardRoll && this.doubleJumpT <= 0;
    // NEVER shove grounded boots into the floor via av.body.position.y!
    // Apply combat dip / landing crouch / slope drop through hips crouch + Two-Foot Grounding IK instead.
    av.body.position.set(0, 0, 0);
    if (canGroundFeet) {
      av.body.rotation.set(0, this.smoothBodyRy, 0);
    } else {
      av.body.rotation.set(this.smoothBodyRx, this.smoothBodyRy, this.smoothBodyRz);
    }

    av.update(dt);

    // Update 3D Speed Force glowing bolts, lightning strike web, Force Lightning, Force Grip visuals & FOV warp/block zoom
    this.updateFlashFX(dt, horiz, speedRatio);
    this.updateStrikeAndGripFX(dt);

    const castingLeft = !!this.gripTarget || this.forceLightningActive;
    const frameUp = this.upVec(_pUp);
    const frameFwd = isSph ? this.surfFwd : _pCamF.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const frameLeft = isSph
      ? _pLeftVec.copy(this.surfRight).negate()
      : _pLeftVec.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    // Pre-sample foot lift & surface heights BEFORE hips crouch so pelvis drop lowers shoulders & saber naturally
    let preLiftL = 0;
    let preLiftR = 0;
    let totalPelvisDrop = 0;
    let airJumpLift = 0;
    const domSph = isSph ? resolveDominantSphericalBody(this.pos, this.game.activeSphericalBodies, _pDomRes) : null;
    const centerGroundH = this.pos.dot(frameUp);

    const sampleFootGround = (
      footWorld: THREE.Vector3,
      outSoleWorld: THREE.Vector3,
      outNorm: THREE.Vector3,
    ): number => {
      if (domSph) {
        _pProbeUp.subVectors(footWorld, domSph.body.center);
        const len = _pProbeUp.length();
        if (len > 1e-4) _pProbeUp.divideScalar(len);
        else _pProbeUp.copy(frameUp);
        const wR = domSph.body.walkableRadiusAt(_pProbeUp);
        outSoleWorld.copy(_pProbeUp).multiplyScalar(wR).add(domSph.body.center);
        walkableNormalAt(domSph.body, _pProbeUp, outNorm);
        return outSoleWorld.dot(frameUp);
      }
      const gf = this.game.phys.ground(footWorld.x, footWorld.z, this.pos.y + 1.05, _gFoot);
      outSoleWorld.set(footWorld.x, gf.h, footWorld.z);
      if (gf.normal.y > 0.62) outNorm.copy(gf.normal);
      else outNorm.set(0, 1, 0);
      return gf.h;
    };

    if (canGroundFeet) {
      av.leg.L[2].getWorldPosition(_pFootWL);
      av.leg.R[2].getWorldPosition(_pFootWR);
      preLiftL = Math.max(0, av.root.worldToLocal(_pFootLocal.copy(_pFootWL)).y - 0.09);
      preLiftR = Math.max(0, av.root.worldToLocal(_pFootLocal.copy(_pFootWR)).y - 0.09);

      const hL0 = sampleFootGround(_pFootWL, _pSoleL, this.footGroundInfo.leftNormal);
      const hR0 = sampleFootGround(_pFootWR, _pSoleR, this.footGroundInfo.rightNormal);
      const dL0 = clamp(hL0 - centerGroundH, -0.52, 0.52);
      const dR0 = clamp(hR0 - centerGroundH, -0.52, 0.52);
      const wantSlopeDrop = clamp(Math.min(0, Math.min(dL0, dR0)), -0.42, 0);
      this.smoothSlopeDrop = dt > 0 ? damp(this.smoothSlopeDrop, wantSlopeDrop, 18, dt) : wantSlopeDrop;
      totalPelvisDrop = clamp(this.smoothSlopeDrop + this.smoothBodyY, -0.44, 0.04);

      if (Math.abs(totalPelvisDrop) > 0.001) {
        av.applyHipsVerticalOffset(totalPelvisDrop);
      }
      if (Math.abs(this.smoothBodyRx) + Math.abs(this.smoothBodyRz) > 0.002) {
        av.twist(0, this.smoothBodyRx * 0.68, this.smoothBodyRz * 0.68);
      }
    } else {
      this.smoothSlopeDrop = dt > 0 ? damp(this.smoothSlopeDrop, 0, 14, dt) : 0;
      if (!this.grounded && !this.swimming) {
        av.hips.getWorldPosition(_pFootWL);
        const animHipsY = av.root.worldToLocal(_pFootLocal.copy(_pFootWL)).y;
        const airHipsDy = clamp(animHipsY - 0.94, -0.28, 0.34);
        airJumpLift = clamp(airHipsDy + clamp(vertVel * 0.015, -0.08, 0.14), -0.24, 0.36);
      }
    }

    if (this.saberThrow) {
      // Spin the real lightsaber in the local tangent plane like a glowing buzzsaw in world space!
      const spinRight = isSph ? this.surfRight : _pTmp.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
      _pSpinDir
        .set(0, 0, 0)
        .addScaledVector(frameFwd, Math.cos(this.saberThrow.spinAngle))
        .addScaledVector(spinRight, Math.sin(this.saberThrow.spinAngle))
        .addScaledVector(frameUp, 0.08)
        .normalize();
      sab.poseWorld(this.saberThrow.pos, _pSpinDir);
      this.hasSmoothSaber = false;
      // Extend intact right Force-control / catch arm forward with hip/shoulder follow-through!
      const throwSide: 'L' | 'R' = 'R';
      av.twist(0.22, 0.08, 0);
      _pHandTgt.copy(this.pos).addScaledVector(frameUp, 1.34 + totalPelvisDrop).addScaledVector(frameFwd, 0.72);
      _pPole.copy(this.pos).addScaledVector(frameUp, 1.02 + totalPelvisDrop).addScaledVector(frameFwd, -0.25);
      av.reachWorld(throwSide, _pHandTgt, _pPole, 0.95);
    } else if (swingPose) {
      // Shift target hilt vertically with pelvis crouch/slope drop or airborne jump height so arms track body motion
      _h.y = Math.max(0.42, _h.y + totalPelvisDrop + airJumpLift);
      if (!this.grounded && !this.swimming && !this.swing && !this.blockHeld) {
        _h.z -= 0.04;
        _d.y += clamp(vertVel * 0.025, -0.14, 0.22);
        _d.normalize();
      }
      if (!canGroundFeet) {
        _d.applyQuaternion(av.body.quaternion).normalize();
      }
      // Smoothly damp hilt & blade direction so Staff and directional transitions feel silky, never snappy!
      if (!this.hasSmoothSaber || dt <= 0) {
        this.smoothHilt.copy(_h);
        this.smoothDir.copy(_d);
        this.hasSmoothSaber = true;
      } else {
        const rate = sab.staffMode ? 24 : (this.swing ? 54 : 18);
        const k = 1 - Math.exp(-rate * dt);
        this.smoothHilt.lerp(_h, k);
        this.smoothDir.lerp(_d, k).normalize();
      }
      sab.pose(this.smoothHilt, this.smoothDir);
      const movingOneHand = (this.sprintPoseBlend > 0.35 || this.jogArmedBlend > 0.35) && !this.swing && !this.blockHeld;
      const baseTwoHand = swingPose.twoHandOverride != null
        ? swingPose.twoHandOverride
        : (sab.staffMode || STANCES[this.stance].twoHanded || !!this.swing || this.blockBlend > 0.25);
      const twoHanded = !castingLeft && !movingOneHand && pushPalmW < 0.15 && !av.maceWinduMissingArm && baseTwoHand;
      poseAvatarToSaber(av, twoHanded, swingPose.twistYaw, swingPose.twistPitch + this.landCompress * 0.12, swingPose);
    } else {
      this.hasSmoothSaber = false;
      if (this.landCompress > 0.04 && !this.isRolling) {
        av.twist(0, 0.14 * this.landCompress, 0);
      }
    }

    // Crisp Force Push anticipation -> explosive palm thrust -> follow-through pose (right hand if left arm severed)
    if (pushPalmW > 0.02 && !this.isRolling && !castingLeft) {
      const pushSide: 'L' | 'R' = av.maceWinduMissingArm ? 'R' : 'L';
      const pushSign = pushSide === 'L' ? 1 : -1;
      av.twist(pushSign * pushTwistYaw, pushTwistPitch, 0);
      if (!av.maceWinduMissingArm || !swingPose) {
        _pHandTgt.copy(this.pos).addScaledVector(frameUp, 1.32 + totalPelvisDrop).addScaledVector(frameFwd, pushPalmZ).addScaledVector(frameLeft, 0.18 * pushSign);
        _pPole.copy(this.pos).addScaledVector(frameUp, 1.00 + totalPelvisDrop).addScaledVector(frameFwd, -0.32).addScaledVector(frameLeft, 0.42 * pushSign);
        av.reachWorld(pushSide, _pHandTgt, _pPole, pushPalmW);
      }
    }

    // Iconic raised palm pose with shoulder & hip commitment while channeling Force Grip or Force Lightning!
    if (castingLeft && !this.isRolling) {
      const castSide: 'L' | 'R' = av.maceWinduMissingArm ? 'R' : 'L';
      const castSign = castSide === 'L' ? 1 : -1;
      const boltTremor = this.forceLightningActive ? Math.sin(this.game.time * 24) * 0.035 : 0;
      const castYaw = (this.forceLightningActive ? -0.30 + boltTremor : -0.22) * castSign;
      const castPitch = this.forceLightningActive ? 0.12 : 0.07;
      if (!swingPose) {
        av.twist(castYaw, castPitch, 0);
      } else {
        av.twist(castYaw * 0.55, castPitch * 0.55, 0);
      }
      _pHandTgt
        .copy(this.pos)
        .addScaledVector(frameUp, 1.38 + totalPelvisDrop + boltTremor)
        .addScaledVector(frameFwd, this.forceLightningActive ? 0.74 : 0.68)
        .addScaledVector(frameLeft, (0.20 - boltTremor * 0.5) * castSign);
      _pPole.copy(this.pos).addScaledVector(frameUp, 1.05 + totalPelvisDrop).addScaledVector(frameFwd, -0.30).addScaledVector(frameLeft, 0.36 * castSign);
      av.reachWorld(castSide, _pHandTgt, _pPole, 1);

      if (this.gripTarget) {
        const tgtPos = this.gripTarget.kind === 'prop'
          ? this.gripTarget.prop.pos
          : _a.copy(this.gripTarget.enemy.pos).addScaledVector(frameUp, 1.0);
        this.gripBeam.setArc(_pHandTgt, tgtPos, this.gripBeamPts, 0.16, 0.28, 1.0);
        this.gripBeam.visible = true;
        this.gripRing.position.copy(tgtPos);
        this.gripRing.rotation.z += dt * 4.5;
        this.gripRing.scale.setScalar(0.85 + Math.sin(this.game.time * 12) * 0.12);
        this.gripRing.visible = true;
        if (dt > 0) {
          this.gripAudioCD -= dt;
          if (this.gripAudioCD <= 0) { this.gripAudioCD = 0.28; this.game.audio.forceGripHum(); }
          if (Math.random() < 0.35) this.game.fx.burst(tgtPos, 0x62d8ff, 2, 2.5, { life: 0.28, gravity: -2 });
        }
      }

      if (this.forceLightningActive) {
        const targets: THREE.Vector3[] = [];
        for (const e of this.game.enemies.ground) {
          if (!e.alive) continue;
          _d.copy(e.pos).sub(this.pos);
          const dist = _d.length();
          _d.addScaledVector(frameUp, -_d.dot(frameUp));
          if (_d.lengthSq() > 1e-6) _d.normalize(); else _d.copy(frameFwd);
          if (dist < 15.5 && _d.dot(frameFwd) > 0.38) targets.push(e.pos.clone().addScaledVector(frameUp, 1.15));
        }
        this.forceLightningLight.position.copy(_pHandTgt).addScaledVector(frameFwd, 1.2);
        this.forceLightningLight.intensity = 3.2 + Math.sin(this.game.time * 55) * 1.1;
        const primaryCount = Math.min(4, this.forceLightningBolts.length);
        for (let i = 0; i < primaryCount; i++) {
          const b = this.forceLightningBolts[i];
          const aim = targets[i % Math.max(1, targets.length)] ?? _pAimTmp
            .copy(_pHandTgt)
            .addScaledVector(frameFwd, 8.5 + (i % 2) * 3.5)
            .addScaledVector(frameLeft, (Math.random() - 0.5) * 2.4)
            .addScaledVector(frameUp, (Math.random() - 0.5) * 1.4 - 0.35);
          b.bolt.setArc(_pHandTgt, aim, b.pts, 0.55, 0.25, 1.05);
          b.bolt.setOpacity(0.95);
          b.bolt.visible = true;
        }
        // Render chain-lightning hop arcs between primary & chained enemies using remaining pooled bolts!
        for (let ci = primaryCount; ci < this.forceLightningBolts.length; ci++) {
          const b = this.forceLightningBolts[ci];
          const arc = this.forceLightningChainArcs[ci - primaryCount];
          if (arc) {
            b.bolt.setArc(arc.from, arc.to, b.pts, 0.48, 0.22, 0.92);
            b.bolt.setOpacity(0.92);
            b.bolt.visible = true;
          } else {
            b.bolt.visible = false;
          }
        }
      }
    }
    if (!this.forceLightningActive) {
      for (const b of this.forceLightningBolts) b.bolt.visible = false;
      this.forceLightningLight.intensity = 0;
    }

    // Subtle head/eye tracking toward locked/active duel target or camera gaze delta (cleanly clamped!)
    if (!isHardRoll && this.doubleJumpT <= 0) {
      let wantLookYaw = 0;
      let wantLookPitch = 0;
      const trackEnemy =
        (this.lockTarget && this.lockTarget.alive ? this.lockTarget : null) ??
        (this.arkhamTarget && this.arkhamTarget.alive ? this.arkhamTarget : null);
      let headTargetPos: THREE.Vector3 | null = trackEnemy ? trackEnemy.pos : null;
      if (!headTargetPos && this.gripTarget) {
        headTargetPos = this.gripTarget.kind === 'prop' ? this.gripTarget.prop.pos : this.gripTarget.enemy.pos;
      }
      if (!headTargetPos) {
        let bestD2 = 14 * 14;
        for (let i = 0; i < this.game.enemies.ground.length; i++) {
          const e = this.game.enemies.ground[i];
          if (!e.alive) continue;
          const d2 = e.pos.distanceToSquared(this.pos);
          if (d2 < bestD2) {
            _pTmp.copy(e.pos).sub(this.pos);
            if (_pTmp.dot(frameFwd) > 0.2) {
              bestD2 = d2;
              headTargetPos = e.pos;
            }
          }
        }
      }
      if (headTargetPos) {
        _pTmp.copy(headTargetPos).addScaledVector(frameUp, 1.38).sub(this.pos).addScaledVector(frameUp, -1.58);
        const fwdComp = _pTmp.dot(frameFwd);
        const leftComp = _pTmp.dot(frameLeft);
        const upComp = _pTmp.dot(frameUp);
        const horizD = Math.max(0.5, Math.hypot(fwdComp, leftComp));
        if (fwdComp > -0.2) {
          wantLookYaw = clamp(Math.atan2(leftComp, Math.max(0.15, fwdComp)), -0.58, 0.58);
          wantLookPitch = clamp(-Math.atan2(upComp, horizD), -0.26, 0.30);
        }
      } else if (!isSph) {
        const camRel = wrapAngle(this.game.cam.yaw - this.yaw);
        if (Math.abs(camRel) < 1.35) {
          wantLookYaw = clamp(camRel * 0.42, -0.45, 0.45);
        }
        wantLookPitch = clamp((this.game.cam.pitch - 0.16) * 0.32, -0.20, 0.22);
      }
      this.lookYaw = dt > 0 ? damp(this.lookYaw, wantLookYaw, 10, dt) : wantLookYaw;
      this.lookPitch = dt > 0 ? damp(this.lookPitch, wantLookPitch, 10, dt) : wantLookPitch;
      const headLockYaw = clamp(this.lookYaw + (swingPose?.headCounterYaw ?? 0), -0.68, 0.68);
      // Keep chin UP scanning ahead during sprint lean instead of staring straight at boots
      const sprintChinUp = -0.28 * this.sprintPoseBlend - 0.14 * this.jogArmedBlend;
      av.look(headLockYaw, this.lookPitch + sprintChinUp);
    }

    // Two-Foot Slope & Stair Grounding IK: pin BOTH grounded feet cleanly onto exact hL / hR surface planes!
    this.footGroundInfo.worldUp.copy(frameUp);
    this.footGroundInfo.grounded = canGroundFeet;
    if (canGroundFeet) {
      av.root.updateMatrixWorld(true);
      const kickSide = (swingPose && (swingPose.kickAmt ?? 0) > 0.04) ? swingPose.kickSide : null;
      const inLunge = !!(swingPose && (swingPose.lungeStride ?? 0) > 0.08);

      av.leg.L[2].getWorldPosition(_pFootWL);
      av.leg.R[2].getWorldPosition(_pFootWR);

      const hL = sampleFootGround(_pFootWL, _pSoleL, this.footGroundInfo.leftNormal);
      const hR = sampleFootGround(_pFootWR, _pSoleR, this.footGroundInfo.rightNormal);
      const clampedDL = clamp(hL - centerGroundH, -0.52, 0.52);
      const clampedDR = clamp(hR - centerGroundH, -0.52, 0.52);
      // Store clamped ground height along frameUp & clamp sole world targets so sheer cliffs never over-stretch legs
      this.footGroundInfo.leftGroundH = centerGroundH + clampedDL;
      this.footGroundInfo.rightGroundH = centerGroundH + clampedDR;
      _pSoleL.addScaledVector(frameUp, this.footGroundInfo.leftGroundH - hL);
      _pSoleR.addScaledVector(frameUp, this.footGroundInfo.rightGroundH - hR);

      // Knee pole faces character forward (+frameFwd) rotated by any body spin yaw
      const spinC = Math.cos(this.smoothBodyRy);
      const spinS = Math.sin(this.smoothBodyRy);
      _pKneeDir
        .copy(frameFwd)
        .multiplyScalar(spinC)
        .addScaledVector(frameLeft, spinS)
        .addScaledVector(frameUp, 0.16)
        .normalize();

      // Subtle wide grounded martial kamae stance when armed & planted (avoids narrow pencil feet!)
      const stanceWiden = armed && horiz < 1.2 && !isEvading && !this.swimming;
      const widenScale = stanceWiden ? (this.swing ? 1.0 : 0.72) : 0;
      if (widenScale > 0.01) {
        _pSoleL.addScaledVector(frameLeft, 0.14 * widenScale).addScaledVector(frameFwd, 0.14 * widenScale);
        _pSoleR.addScaledVector(frameLeft, -0.14 * widenScale).addScaledVector(frameFwd, -0.16 * widenScale);
      }

      // Plant Left Foot unless actively kicking with left leg
      if (kickSide !== 'L') {
        const effLiftL = inLunge ? 0 : preLiftL;
        const groundWeightL = 1 - clamp((effLiftL - 0.06) / 0.16, 0, 1);
        if (groundWeightL > 0.02) {
          _pSoleL.addScaledVector(frameUp, effLiftL * 0.65);
          av.plantFoot('L', _pSoleL, _pKneeDir, groundWeightL);
        } else {
          // Even during walk swing, prevent foot from passing underground on uphill slopes/stairs
          const curSoleHL = _pFootWL.dot(frameUp) - 0.085;
          if (curSoleHL < this.footGroundInfo.leftGroundH + 0.02) {
            _pSoleL.addScaledVector(frameUp, 0.02);
            av.plantFoot('L', _pSoleL, _pKneeDir, 0.85);
          }
        }
      }

      // Plant Right Foot unless actively kicking with right leg
      if (kickSide !== 'R') {
        const effLiftR = inLunge ? 0 : preLiftR;
        const groundWeightR = 1 - clamp((effLiftR - 0.06) / 0.16, 0, 1);
        if (groundWeightR > 0.02) {
          _pSoleR.addScaledVector(frameUp, effLiftR * 0.65);
          av.plantFoot('R', _pSoleR, _pKneeDir, groundWeightR);
        } else {
          const curSoleHR = _pFootWR.dot(frameUp) - 0.085;
          if (curSoleHR < this.footGroundInfo.rightGroundH + 0.02) {
            _pSoleR.addScaledVector(frameUp, 0.02);
            av.plantFoot('R', _pSoleR, _pKneeDir, 0.85);
          }
        }
      }
    }

    av.syncMaceWinduSkin(this.footGroundInfo, dt);
    av.root.updateMatrixWorld(true);
    if (armed && !this.saberThrow && !this.saberLocked) {
      if (swingPose) {
        if (av.maceWinduSkin) {
          // Lock Mace Windu's saber hilt precisely onto his animated Mixamo right hand
          av.maceWinduSkin.getRightHandWorldPosition(_a);
          av.root.worldToLocal(_a);
          sab.pose(_a, this.smoothDir);
        }
      } else if (!this.isRolling) {
        // Force Double-Jump somersault (`doubleJumpT > 0`) or non-rolling airborne clip: keep saber welded to live flipping right hand!
        if (av.maceWinduSkin) {
          av.maceWinduSkin.getHandGripWorldPose(false, _a, _b);
        } else {
          av.getHandGripWorldPose('R', _a, _b);
        }
        av.root.worldToLocal(_a);
        av.root.getWorldQuaternion(_pQuat).invert();
        _b.applyQuaternion(_pQuat).normalize();
        sab.pose(_a, _b);
        this.smoothHilt.copy(_a);
        this.smoothDir.copy(_b);
        this.hasSmoothSaber = true;
      }
      sab.group.updateMatrixWorld(true);
    }
    sab.vaapadIntensity = this.isVaapad && armed ? clamp(this.vaapadResonance / 100, 0, 1) : 0;
    sab.unblockableGlow = this.swing?.unblockable ? 1 : 0;
    if (this.saberLocked) {
      sab.on = false;
      sab.group.visible = false;
      sab.update(dt, false, false);
    } else {
      sab.update(dt, (armed || !!this.saberThrow) && !isHardRoll, (!!this.swing && this.bladeActive) || !!this.saberThrow || (this.doubleJumpT > 0 && armed));
    }
  }

  private updateStrikeAndGripFX(dt: number) {
    if (!this.gripTarget) {
      this.gripBeam.visible = false;
      this.gripRing.visible = false;
    }
    // Ghost of Tsushima Perfect Parry / Dodge / Heavenly Strike golden glint burst
    if (this.glintFlashT > 0) {
      this.glintFlashT = Math.max(0, this.glintFlashT - dt);
      const u = 1 - this.glintFlashT / Math.max(0.01, this.glintFlashDur);
      const sc = 0.36 + Math.sin(u * Math.PI) * 0.72;
      this.glintFlashSpr.scale.set(sc, sc, 1);
      const mat = this.glintFlashSpr.material as THREE.SpriteMaterial;
      mat.opacity = Math.max(0, (1 - u) * 0.95);
      mat.rotation = u * 1.4;
      this.glintFlashSpr.visible = this.glintFlashT > 0.01;
    } else if (this.glintFlashSpr.visible) {
      this.glintFlashSpr.visible = false;
    }
    if (this.dodgeRingT > 0) {
      this.dodgeRingT = Math.max(0, this.dodgeRingT - dt);
      const life = this.dodgeRingT / 0.34;
      const sc = 0.55 + (1 - life) * 3.8;
      this.dodgeRingMesh.scale.setScalar(sc);
      (this.dodgeRingMesh.material as THREE.MeshBasicMaterial).opacity = life * 0.42;
      this.dodgeRingMesh.visible = life > 0.02;
    } else if (this.dodgeRingMesh.visible) {
      this.dodgeRingMesh.visible = false;
    }
    if (this.flashStrikeT > 0) {
      this.flashStrikeT = Math.max(0, this.flashStrikeT - dt);
      const life = this.flashStrikeT / 0.52;
      // Expanding golden-cyan electric ground shockwave ring
      const sc = 0.8 + (1 - life) * 15.5;
      this.flashShockRing.scale.setScalar(sc);
      (this.flashShockRing.material as THREE.MeshBasicMaterial).opacity = life * 0.92;
      this.flashShockRing.visible = life > 0.02;
      // Re-jagged the 8 thick glowing plasma chain-lightning bolts
      for (let i = 0; i < this.flashStrikeBolts.length; i++) {
        const b = this.flashStrikeBolts[i];
        const tgt = this.flashStrikeTargets[i];
        b.bolt.visible = life > 0.02 && !!tgt;
        if (!tgt) continue;
        b.bolt.setOpacity(Math.min(1, life * 1.7));
        b.bolt.setArc(this.flashStrikeOrigin, tgt, b.pts, 0.95, 1.25, 0.7 + life * 0.65);
      }
    } else if (this.flashShockRing.visible) {
      this.flashShockRing.visible = false;
      for (const b of this.flashStrikeBolts) b.bolt.visible = false;
    }
  }

  private updateFlashFX(dt: number, horiz: number, speedRatio: number) {
    const inten = this.flashIntensity;
    const active = inten > 0.06;

    // Dynamic FOV: widens to 94 deg during Flash Super-Speed, zooms smoothly to 58 deg on Block, plus hit/dash punch
    const wantFov = 70 + inten * (10 + speedRatio * 15) - this.blockZoom * 12 + this.game.cam.getFovPunch();
    const nextFov = dt > 0 ? damp(this.game.camera.fov, wantFov, 9, dt) : wantFov;
    if (Math.abs(this.game.camera.fov - nextFov) > 0.05) {
      this.game.camera.fov = nextFov;
      this.game.camera.updateProjectionMatrix();
    }

    if (!active) {
      for (const b of this.flashBolts) b.bolt.visible = false;
      this.flashLight.intensity = 0;
      return;
    }

    this.flashLight.position.set(this.pos.x, this.pos.y + 1.15, this.pos.z);
    this.flashLight.intensity = (2.6 + Math.sin(this.game.time * 48) * 0.9) * inten;

    // Re-jagged the 5 glowing Speed Force plasma lightning ribbons ~30 times/sec
    this.flashBoltTimer -= dt;
    if (this.flashBoltTimer <= 0) {
      this.flashBoltTimer = 0.032;
      const trailLen = 1.8 + speedRatio * 6.0;
      const vx = horiz > 1.5 ? -this.vel.x / horiz : -Math.sin(this.yaw);
      const vz = horiz > 1.5 ? -this.vel.z / horiz : -Math.cos(this.yaw);
      const rx = -vz, rz = vx;
      for (let bi = 0; bi < this.flashBolts.length; bi++) {
        const b = this.flashBolts[bi];
        b.bolt.visible = true;
        b.bolt.setOpacity(0.65 + inten * 0.35);
        const pts = b.pts;
        const segs = pts.length / 3 - 1;
        const startY = 0.35 + (bi / this.flashBolts.length) * 1.25 + (Math.random() - 0.5) * 0.25;
        const startSide = (bi % 2 === 0 ? 1 : -1) * (0.28 + Math.random() * 0.24);
        for (let s = 0; s <= segs; s++) {
          const u = s / segs;
          const dist = u * trailLen * (0.7 + (bi % 3) * 0.22);
          const jitter = (0.14 + u * 0.55) * (0.5 + inten * 0.7);
          const side = startSide * (1 - u * 0.4) + (Math.random() - 0.5) * 2 * jitter;
          const yOff = startY + (Math.random() - 0.5) * 2 * jitter * 0.75 + u * 0.25;
          pts[s * 3] = this.pos.x + vx * dist + rx * side;
          pts[s * 3 + 1] = Math.max(this.pos.y + 0.08, this.pos.y + yOff);
          pts[s * 3 + 2] = this.pos.z + vz * dist + rz * side;
        }
        b.bolt.setPath(pts, 0.8 + inten * 0.55);
      }
    }

    // Golden sparks + boot dust / water hydroplane spray + periodic lightning crackle
    if (dt > 0) {
      this.flashSparkAcc += dt;
      if (this.flashSparkAcc >= 0.022) {
        this.flashSparkAcc = 0;
        const backX = horiz > 1 ? -this.vel.x / horiz : -Math.sin(this.yaw);
        const backZ = horiz > 1 ? -this.vel.z / horiz : -Math.cos(this.yaw);
        const origin = _a.set(this.pos.x + backX * 0.5, this.pos.y + 0.85, this.pos.z + backZ * 0.5);
        this.game.fx.burst(origin, Math.random() < 0.5 ? 0xffdc40 : 0xff9820, 2 + Math.floor(speedRatio * 3), 3.5 + speedRatio * 4, { life: 0.28, gravity: 0, drag: 3.5 });
        if (this.flashWaterRun) {
          this.game.fx.burst(_b.set(this.pos.x, WATER_LEVEL + 0.1, this.pos.z), 0xc8f0ff, 5, 7, { life: 0.35, gravity: 11 });
        } else if (this.grounded && speedRatio > 0.35) {
          this.game.fx.burst(_b.set(this.pos.x, this.pos.y + 0.12, this.pos.z), 0xffc860, 2, 4.5, { life: 0.22, gravity: 6 });
        }
      }
      this.flashZapCD -= dt;
      if (this.flashZapCD <= 0) {
        this.flashZapCD = 0.26 + Math.random() * 0.35;
        this.game.audio.lightningZap();
        if (speedRatio > 0.4) this.game.input.rumble(45, 0.18, 0.12);
      }
    }
  }
}
