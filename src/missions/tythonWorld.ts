import * as THREE from 'three';
import type { Game } from '../game';
import { clamp, dampAngle, distPointSeg3, lerp, mulberry32, segSegDist, smoothstep } from '../core/math';
import { PAD } from '../core/input';
import type { MusicTrack } from '../core/audio';
import { loadSaberConfig, saveSaberConfig } from '../core/saberConfig';
import { assetUrl } from '../core/assetUrl';
import {
  attachCapitalEngineGlows,
  buildFotgFighterMesh,
  cloneFotgModel,
  computeParkedShipBounds,
  loadFotgModel,
  preloadFotgForMap,
  protectCustomShaderMaterial,
  type FotgModelKey,
} from '../entities/fotgModels';
import { cloneOgModel, loadOgModel } from '../entities/openGalaxyModels';
import { cloneEnvKit, preloadEnvKitsForMap, type EnvKitKey, type EnvSkinKey } from '../world/envPhotogrammetry';
import { createAtAtRig, type AtAtRigController } from '../entities/vehicleRig';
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
  TythonFishSchools,
  TythonStagHerd,
  type TythonFishBaySpec,
} from '../entities/campaignChars';
import type { MaceWinduSkin } from '../entities/maceWindu';
import type { EnemyAttackTelegraph, GroundEnemy, SaberHitInfo, TryBlockResult } from '../ai/enemies';
import { makeGlintSprite, syncEnemyGlintSprites } from '../combat/glintFx';
import type { Bolt } from '../fx/bolts';
import { GlowingBolt } from '../fx/lightning';
import { openDialogue, isDialogueOpen, type DialogueTree } from '../ui/dialogue';
import { Ship, type LockableTarget, type ShipVariant } from '../vehicles/ship';
import { Podracer, SpeederBike } from '../vehicles/hover';
import { clonePodracerParts, loadPodracerModel } from '../entities/podracerModels';
import { createPbrMaterial, createSoftGlowSprite } from '../world/pbrMaterials';
import type { ForceProp } from '../world/builders';
import type { OBB } from '../world/physics';
import type { SphericalObstacle } from '../player/player';
import {
  ALL_TYTHON_SPHERE_POIS,
  ASHLA_SPHERE_BODY,
  POI_ATAT_CLIFF,
  POI_CRYSTAL_ARCH,
  POI_FIRST_TEMPLE,
  POI_HIGHLAND_VILLAGE,
  POI_HOME,
  POI_LAAT_CRASH,
  POI_LIGHTHOUSE,
  POI_MONOLITH,
  POI_PODRACE_START,
  POI_REBEL_BASE,
  POI_RELAY_SPIRE,
  POI_SEEING_STONE,
  POI_SITH_TEMPLE,
  POI_SPACEPORTS,
  POI_STONE_CIRCLE,
  POI_SUNKEN_AQUEDUCT,
  POI_TOWNS,
  POI_VENATOR_WRECK,
  POI_WATCHTOWER_CITADEL,
  POI_WATERFALL_SHRINE,
  POI_WHILLS_TEMPLE,
  REBEL_BASE_PAD_OFFSETS,
  TYTHON_ASHLA_CENTER,
  TYTHON_ASHLA_RADIUS,
  TYTHON_ASHLA_SANCTUARY_DIR,
  TYTHON_MONOLITH_APPROACH_DIR,
  TYTHON_PODRACE_SPHERE_DIRS,
  TYTHON_SPHERE_BODY,
  TYTHON_SPHERE_CENTER,
  TYTHON_SPHERE_RADIUS,
  TYTHON_SPHERE_RIVERS,
  TYTHON_SPHERICAL_BODIES,
  alignGroupToSphere,
  greatCircleArcMeters,
  offsetDirOnSphere,
  offsetPosOnSphere,
  planarXZToTythonDir,
  quatFromUpForward,
  resolveDominantSphericalBody,
  surfaceBasis,
  surfacePos,
  tythonSphereElev,
  tythonSphereWalkableElev,
  walkableNormalAt,
  walkablePos,
  type DominantSphericalResult,
  type SphericalBody,
} from './tythonSphere';
import {
  buildCubeSphereGeometry,
  buildTythonHeightField,
  buildTythonScrubBushes,
  buildTythonSphericalRivers,
  buildTythonSphericalSeaStacks,
  buildTythonRedwoodGroves,
  buildTythonTrees,
  buildTythonWbwBanner,
  createAshlaSphereMesh,
  createSphericalTythonFoliage,
  createTythonAncientMarbleMaterial,
  createTythonAtmosphereShell,
  createTythonCarvedObsidianMaterial,
  createTythonKyberCrystalMaterial,
  createTythonSharedUniforms,
  createTythonSky,
  createTythonSphericalCloudDeck,
  createTythonSphericalWaterMaterial,
  createTythonWeatheredCanvasMaterial,
  createTythonWeatheredMetalMaterial,
  createTythonWeatheredStoneMaterial,
  createTythonWeatheredTimberMaterial,
  getTythonWbwBannerClothMaterial,
  upgradeTythonTerrainMaterial,
  type TythonSharedUniforms,
  type TythonSkyHandle,
  type TythonSphericalFoliage,
} from './tythonVisuals';

export const TYTHON_WATER_Y = 0;
export const TYTHON_WORLD_RADIUS = TYTHON_SPHERE_RADIUS;

// Key Tython spherical open-world POI world positions (R = 2600m, 5.2 km diameter sphere + landable Moon Ashla R = 360m)
export const TYTHON_BASE_POS = surfacePos(TYTHON_SPHERE_BODY, POI_REBEL_BASE.dir);
export const TYTHON_HOME_POS = surfacePos(TYTHON_SPHERE_BODY, POI_HOME.dir);
export const TYTHON_WORKBENCH_POS = surfacePos(TYTHON_SPHERE_BODY, POI_HOME.dir, 0.5);
export const TYTHON_FIRST_TEMPLE_POS = surfacePos(TYTHON_SPHERE_BODY, POI_FIRST_TEMPLE.dir);
export const TYTHON_SITH_TEMPLE_POS = surfacePos(TYTHON_SPHERE_BODY, POI_SITH_TEMPLE.dir);
export const TYTHON_WHILLS_TEMPLE_POS = surfacePos(TYTHON_SPHERE_BODY, POI_WHILLS_TEMPLE.dir);
export const TYTHON_MONOLITH_POS = surfacePos(TYTHON_SPHERE_BODY, POI_MONOLITH.dir);
export const TYTHON_MONOLITH_APPROACH_POS = surfacePos(TYTHON_SPHERE_BODY, TYTHON_MONOLITH_APPROACH_DIR);
export const TYTHON_ATAT_CLIFF_POS = surfacePos(TYTHON_SPHERE_BODY, POI_ATAT_CLIFF.dir);
export const TYTHON_PODRACE_START = surfacePos(TYTHON_SPHERE_BODY, POI_PODRACE_START.dir);

// Iconic Mandalorian Seeing Stone Mountain Summit & Tidally Locked Landable Spherical Moon Ashla
export const TYTHON_SEEING_STONE_POS = surfacePos(TYTHON_SPHERE_BODY, POI_SEEING_STONE.dir);
export const TYTHON_ASHLA_MOON_POS = TYTHON_ASHLA_CENTER.clone();
export const TYTHON_ASHLA_MOON_RADIUS = TYTHON_ASHLA_RADIUS;
export const TYTHON_ASHLA_RUINS_POS = surfacePos(ASHLA_SPHERE_BODY, TYTHON_ASHLA_SANCTUARY_DIR);

// 5 Liberatable Imperial-Occupied Towns distributed across all continents (~1.5 km to ~5.1 km from Base)
export const TYTHON_TOWN_SPECS: readonly {
  id: string;
  name: string;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  elev: number;
  hasAtpt?: boolean;
}[] = POI_TOWNS.map((t) => ({
  id: t.id,
  name: t.name,
  pos: surfacePos(TYTHON_SPHERE_BODY, t.dir),
  dir: t.dir.clone(),
  elev: t.elev,
  hasAtpt: t.hasAtpt,
}));

// 3 Liberatable Imperial Spaceports across Eastern Rim, Southern Strait, and Far-Side Meridian
export const TYTHON_SPACEPORT_SPECS: readonly {
  id: string;
  name: string;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  elev: number;
}[] = POI_SPACEPORTS.map((s) => ({
  id: s.id,
  name: s.name,
  pos: surfacePos(TYTHON_SPHERE_BODY, s.dir),
  dir: s.dir.clone(),
  elev: s.elev,
}));

// Precomputed cosine bounds for sphereVertexColor POI tinting (eliminates Math.acos calls in hot loops)
const BASE_TINT_MIN_DOT = Math.cos(76 / TYTHON_SPHERE_RADIUS);
const SEE_TINT_MIN_DOT = Math.cos(280 / TYTHON_SPHERE_RADIUS);
const SITH_TINT_MIN_DOT = Math.cos(210 / TYTHON_SPHERE_RADIUS);
const MONO_TINT_MIN_DOT = Math.cos(260 / TYTHON_SPHERE_RADIUS);
const CLIFF_TINT_MIN_DOT = Math.cos(160 / TYTHON_SPHERE_RADIUS);

// Extra Planetary Exploration POIs
export const TYTHON_VENATOR_WRECK_POS = surfacePos(TYTHON_SPHERE_BODY, POI_VENATOR_WRECK.dir);
export const TYTHON_RELAY_SPIRE_POS = surfacePos(TYTHON_SPHERE_BODY, POI_RELAY_SPIRE.dir);
export const TYTHON_LIGHTHOUSE_POS = surfacePos(TYTHON_SPHERE_BODY, POI_LIGHTHOUSE.dir);
export const TYTHON_STONE_CIRCLE_POS = surfacePos(TYTHON_SPHERE_BODY, POI_STONE_CIRCLE.dir);
export const TYTHON_WATERFALL_SHRINE_POS = surfacePos(TYTHON_SPHERE_BODY, POI_WATERFALL_SHRINE.dir);
export const TYTHON_SUNKEN_AQUEDUCT_POS = surfacePos(TYTHON_SPHERE_BODY, POI_SUNKEN_AQUEDUCT.dir);
export const TYTHON_LAAT_CRASH_POS = surfacePos(TYTHON_SPHERE_BODY, POI_LAAT_CRASH.dir);
export const TYTHON_CRYSTAL_ARCH_POS = surfacePos(TYTHON_SPHERE_BODY, POI_CRYSTAL_ARCH.dir);
export const TYTHON_WATCHTOWER_CITADEL_POS = surfacePos(TYTHON_SPHERE_BODY, POI_WATCHTOWER_CITADEL.dir);
export const TYTHON_HIGHLAND_VILLAGE_POS = surfacePos(TYTHON_SPHERE_BODY, POI_HIGHLAND_VILLAGE.dir);

// Rebel Base starfighter unlock order (canon progression across Clone Wars -> Rebel Alliance)
const REBEL_BASE_FLEET: readonly {
  tier: number;
  variant: ShipVariant;
  label: string;
  padOffset: [number, number];
  yaw: number;
}[] = [
  { tier: 0, variant: 'eta2_mace', label: "Mace Windu's Purple Eta-2", padOffset: [REBEL_BASE_PAD_OFFSETS[0][0], REBEL_BASE_PAD_OFFSETS[0][1]], yaw: Math.PI },
  { tier: 1, variant: 'arc170', label: 'Clone Wars ARC-170', padOffset: [REBEL_BASE_PAD_OFFSETS[1][0], REBEL_BASE_PAD_OFFSETS[1][1]], yaw: Math.PI * 0.92 },
  { tier: 2, variant: 'vwing', label: 'Republic V-Wing', padOffset: [REBEL_BASE_PAD_OFFSETS[2][0], REBEL_BASE_PAD_OFFSETS[2][1]], yaw: Math.PI * 1.08 },
  { tier: 3, variant: 'laat', label: 'Republic LAAT/i Gunship', padOffset: [REBEL_BASE_PAD_OFFSETS[3][0], REBEL_BASE_PAD_OFFSETS[3][1]], yaw: Math.PI * 0.84 },
  { tier: 4, variant: 'delta7', label: 'Delta-7 Aethersprite', padOffset: [REBEL_BASE_PAD_OFFSETS[4][0], REBEL_BASE_PAD_OFFSETS[4][1]], yaw: Math.PI * 1.15 },
  { tier: 5, variant: 'starfighter', label: 'Rebel T-65 X-Wing', padOffset: [REBEL_BASE_PAD_OFFSETS[5][0], REBEL_BASE_PAD_OFFSETS[5][1]], yaw: Math.PI },
  { tier: 6, variant: 'ywing', label: 'Rebel Y-Wing', padOffset: [REBEL_BASE_PAD_OFFSETS[6][0], REBEL_BASE_PAD_OFFSETS[6][1]], yaw: Math.PI },
  { tier: 7, variant: 'awing', label: 'Rebel A-Wing', padOffset: [REBEL_BASE_PAD_OFFSETS[7][0], REBEL_BASE_PAD_OFFSETS[7][1]], yaw: Math.PI * 0.9 },
];

export interface TythonProgressState {
  firstTempleDone: boolean;
  sithTempleDone: boolean;
  whillsTempleDone: boolean;
  townsLiberated: boolean[];
  spaceportsLiberated?: boolean[];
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
    townsLiberated: [false, false, false, false, false],
    spaceportsLiberated: [false, false, false],
    podraceDone: false,
    atatDefeated: false,
    droidArmEquipped: false,
    samuraiOutfitEquipped: false,
    act4Completed: false,
    act4Ending: null,
  };
}

const _hDir = new THREE.Vector3();

/** Deterministic spherical height query mapped cleanly onto Tython's northern hemisphere for legacy (x,z) callers. */
export function tythonHeight(x: number, z: number): number {
  planarXZToTythonDir(x, z, _hDir);
  return TYTHON_SPHERE_CENTER.y + _hDir.y * TYTHON_SPHERE_BODY.surfaceRadiusAt(_hDir);
}

/** True when a world position is within the gravitational / orbital vicinity of spherical Moon Ashla. */
export function isPosOnAshlaMoon(pos: THREE.Vector3): boolean {
  return pos.distanceTo(TYTHON_ASHLA_CENTER) < TYTHON_ASHLA_RADIUS + 200;
}

/**
 * Walkable surface height across Tython delegating directly to the true 3D spherical
 * walkable elevation (`tythonSphereWalkableElev`) covering every stone dais, ziggurat,
 * house floor, and durasteel landing pad across the entire 5.2 km sphere.
 */
export function tythonWalkableHeight(x: number, z: number): number {
  planarXZToTythonDir(x, z, _hDir);
  return TYTHON_SPHERE_CENTER.y + _hDir.y * TYTHON_SPHERE_BODY.walkableRadiusAt(_hDir);
}

/** Unified floor height for Tython spherical planet + tidally locked landable spherical moon Ashla. */
export function tythonFloorAt(x: number, z: number, fromY: number): number {
  if (fromY > TYTHON_ASHLA_CENTER.y - TYTHON_ASHLA_RADIUS - 140) {
    const dx = x - TYTHON_ASHLA_CENTER.x;
    const dz = z - TYTHON_ASHLA_CENTER.z;
    const r2 = dx * dx + dz * dz;
    const R = TYTHON_ASHLA_RADIUS;
    const capMax = R - 4;
    if (r2 < capMax * capMax) {
      const sy = Math.sqrt(Math.max(1, R * R - r2));
      _hDir.set(dx, sy, dz).normalize();
      return TYTHON_ASHLA_CENTER.y + _hDir.y * ASHLA_SPHERE_BODY.walkableRadiusAt(_hDir);
    }
  }
  return tythonWalkableHeight(x, z);
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _vUp = new THREE.Vector3(0, 1, 0);

const MINOR_ECHO_REWARDS: Record<string, { title: string; color: string }> = {
  venator_wreck: {
    title: 'FORCE ECHO [VENATOR]: Clone Wars relic recovered! Workbench Republic Gold Hilt & +2 Resolve unlocked!',
    color: '#ffe478',
  },
  relay_spire: {
    title: 'FORCE ECHO [RELAY]: Imperial cipher decoded! Workbench Azure Signal Crystal & +2 Resolve unlocked!',
    color: '#78e8ff',
  },
  lighthouse: {
    title: 'FORCE ECHO [LIGHTHOUSE]: Ancient coastal beacon lit! Workbench Seafoam Emitter & +2 Resolve unlocked!',
    color: '#68f2c8',
  },
  stone_circle: {
    title: 'FORCE ECHO [STONES]: Je-daii balance resonates! Workbench Emerald Harmony Crystal & +2 Resolve unlocked!',
    color: '#78ffa8',
  },
  waterfall_shrine: {
    title: 'FORCE ECHO [FALLS]: Stillness in rushing water felt! Workbench Aqua Flow Emitter & +2 Resolve unlocked!',
    color: '#6af2ff',
  },
  sunken_aqueduct: {
    title: 'FORCE ECHO [AQUEDUCT]: Old Republic masonry traced! +2 Resolve & full Force restored!',
    color: '#ffd878',
  },
  laat_crash: {
    title: 'FORCE ECHO [LAAT/i]: Clone pilot logs recovered! +2 Resolve & Shield Surge restored!',
    color: '#8ceeff',
  },
  crystal_arch: {
    title: 'FORCE ECHO [KYBER ARCH]: Resonance crystal attuned! Workbench Kyber Focus & +2 Resolve unlocked!',
    color: '#82ffb4',
  },
  watchtower_citadel: {
    title: 'FORCE ECHO [WATCHTOWER]: Ancient Ranger overlook claimed! +2 Resolve & Force restored!',
    color: '#ffe088',
  },
  highland_village: {
    title: 'FORCE ECHO [TYTHOS]: Pilgrim shelter blessed! +2 Resolve & Full Vitality restored!',
    color: '#ffb470',
  },
  ashla_moon: {
    title: 'FORCE ECHO [ASHLA]: Moon Obelisk awakened! Workbench Ashla White Focus & Full Force restored!',
    color: '#b8f4ff',
  },
};
const _vEast = new THREE.Vector3(1, 0, 0);
const _vNorth = new THREE.Vector3(0, 0, -1);
const _vTang = new THREE.Vector3();
const _vSlopeN = new THREE.Vector3(0, 1, 0);
const _vLocalLeft = new THREE.Vector3(1, 0, 0);
const _vLocalFwd = new THREE.Vector3(0, 0, 1);
const _vImpact = new THREE.Vector3();
const _vSweepN = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _m1 = new THREE.Matrix4();
const _q1 = new THREE.Quaternion();
const _domRes: DominantSphericalResult = {
  body: TYTHON_SPHERE_BODY,
  up: new THREE.Vector3(0, 1, 0),
  dist: TYTHON_SPHERE_RADIUS,
  surfaceR: TYTHON_SPHERE_RADIUS,
  walkableR: TYTHON_SPHERE_RADIUS,
  alt: 0,
  walkableAlt: 0,
  gravityStrength: 22,
};

/** Helper: ground any world pos radially onto Tython's spherical walkable surface. */
function snapPosToTythonWalkable(pos: THREE.Vector3, extraAlt = 0): THREE.Vector3 {
  _vUp.subVectors(pos, TYTHON_SPHERE_CENTER).normalize();
  const r = TYTHON_SPHERE_BODY.walkableRadiusAt(_vUp) + extraAlt;
  return pos.copy(_vUp).multiplyScalar(r).add(TYTHON_SPHERE_CENTER);
}

/** Helper: compute tangent-plane yaw in local (east, south) basis matching alignGroupToSphere. */
function sphereTangentYaw(up: THREE.Vector3, vec: THREE.Vector3): number {
  surfaceBasis(up, _vEast, _vNorth);
  const e = vec.dot(_vEast);
  const s = -vec.dot(_vNorth);
  return Math.atan2(e, s);
}

/** Zero-allocation projection of a world sweep vector into a Tython unit's local (+X left, +Y up, +Z fwd) frame. */
function projectSweepToSphereLocal(
  pos: THREE.Vector3,
  yaw: number,
  sweepDir: THREE.Vector3,
  out: THREE.Vector3,
): THREE.Vector3 {
  _vUp.subVectors(pos, TYTHON_SPHERE_CENTER).normalize();
  surfaceBasis(_vUp, _vEast, _vNorth);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  _vLocalFwd.set(
    -_vNorth.x * cy + _vEast.x * sy,
    -_vNorth.y * cy + _vEast.y * sy,
    -_vNorth.z * cy + _vEast.z * sy,
  ).normalize();
  _vLocalLeft.crossVectors(_vUp, _vLocalFwd).normalize();
  return out.set(sweepDir.dot(_vLocalLeft), sweepDir.dot(_vUp), sweepDir.dot(_vLocalFwd));
}
const _skyZen = new THREE.Color();
const _skyHor = new THREE.Color();
const _skyWhite = new THREE.Color(0xeaf4ff);
const _tySkyCol = new THREE.Color();
const _tyFogCol = new THREE.Color();
const _tyBgCol = new THREE.Color();
const _tySunCol = new THREE.Color();
const _tyFlashCol = new THREE.Color();
const _tyTmpCol = new THREE.Color();

type TythonUnitRole = 'eleventh_sister' | 'twelfth_brother' | 'scout' | 'b1' | 'b2';

interface TythonAgent extends GroundEnemy {
  enabled: boolean;
  readonly group: THREE.Group;
  setGcwEra?(gcw: boolean): void;
}

/**
 * GroundEnemy-compatible combatant for Tython (Chiss Inquisitors, Scout Troopers, B1 & B2 Battle Droids).
 * Integrates natively with Ghost of Tsushima 4-Stance Counter Combat, Blue/Red Glint Parry & Dodge,
 * White Posture / Stagger Bars, Force Push, Force Grab, and Lightsaber combos!
 */
class TythonGroundUnit implements TythonAgent {
  readonly kind: 'droid' | 'duelist';
  counterStance: number;
  private readonly cloneWarsCounterStance: number;
  readonly isDoubleBlade: boolean;
  alive = true;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  radius = 0.55;
  yaw = 0;
  attackTelegraph: EnemyAttackTelegraph | null = null;
  crouching = false;

  hp: number;
  maxHp: number;
  guard: number;
  maxGuard: number;
  guardBrokenT = 0;
  get staggered(): boolean { return this.guardBrokenT > 0; }
  get posturePct(): number { return clamp(this.guard / Math.max(1, this.maxGuard), 0, 1); }
  readonly group = new THREE.Group();
  readonly home = new THREE.Vector3();
  enabled = true;
  aggroRange = 46;
  private skin: InquisitorSkin | ThrawnSkin | ScoutTrooperSkin | DroidEnemySkin | CloneP1AotcSkin;
  private cloneWarsSkin: InquisitorSkin | ThrawnSkin | ScoutTrooperSkin | DroidEnemySkin | CloneP1AotcSkin;
  private gcwSkin: ScoutTrooperSkin | null = null;
  private staggerT = 0;
  private hitFlashT = 0;
  private lastGuardHitT = -99;
  private fireCD = 1.4;
  private attackState: 'idle' | 'windup' | 'strike' | 'recover' = 'idle';
  private attackT = 0;
  private attackPoseKind: 'top' | 'left' | 'right' = 'top';
  private attackUnblockable = false;
  private glintSoundPlayed = false;
  private strikeApplied = false;
  private grabbed = false;
  private deathYawV = 0;
  private deathAge = 0;
  private settledNormal = new THREE.Vector3(0, 1, 0);
  private poseFrameToggle = 0;
  private hpBarSpr: THREE.Sprite | null = null;
  private hpBarCtx: CanvasRenderingContext2D | null = null;
  private hpBarTex: THREE.CanvasTexture | null = null;
  private lastBarKey = '';
  private blueGlintSpr: THREE.Sprite;
  private redGlintSpr: THREE.Sprite;
  onDefeated?: () => void;
  onPlayerParriedStrike?: (perfect: boolean, dodged?: boolean) => void;
  tutorialHoldBack = false;

  constructor(
    private game: Game,
    public readonly role: TythonUnitRole,
    spawnPos: THREE.Vector3,
    public readonly tag: string,
    isMobile: boolean,
    eraSwitchable = false,
  ) {
    this.kind = role === 'eleventh_sister' || role === 'twelfth_brother' ? 'duelist' : 'droid';
    this.isDoubleBlade = role === 'eleventh_sister';
    this.cloneWarsCounterStance =
      role === 'eleventh_sister' || role === 'b2'
        ? 3 // Heavy Crossguard counters double-blade Inquisitors & armored B2s
        : role === 'twelfth_brother'
          ? 0 // Medium Single counters single-blade Inquisitors
          : role === 'scout'
            ? 1 // Fast Shoto counters agile scouts & single precision blasters
            : 2; // Double Staff counters B1 Battle Droid swarms
    this.counterStance = this.cloneWarsCounterStance;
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
    this.maxGuard =
      role === 'eleventh_sister'
        ? 115
        : role === 'twelfth_brother'
          ? 100
          : role === 'b2'
            ? 70
            : 50;
    this.guard = this.maxGuard;
    this.pos.copy(spawnPos);
    snapPosToTythonWalkable(this.pos);
    this.home.copy(this.pos);
    this.settledNormal.subVectors(this.pos, TYTHON_SPHERE_CENTER).normalize();
    alignGroupToSphere(this.group, TYTHON_SPHERE_CENTER, this.pos, this.yaw);

    if (role === 'eleventh_sister') {
      this.cloneWarsSkin = new InquisitorSkin(isMobile);
    } else if (role === 'twelfth_brother') {
      this.cloneWarsSkin = new ThrawnSkin(false, isMobile);
    } else if (eraSwitchable && (role === 'scout' || role === 'b1' || role === 'b2')) {
      // Clone Wars garrison visuals (Phase I Clone Troopers + B1/B2 Battle Droids) swap to GCW Scout Troopers later
      this.cloneWarsSkin =
        role === 'scout'
          ? new CloneP1AotcSkin(isMobile, Math.random() * 6)
          : new DroidEnemySkin(role, false, isMobile);
      this.gcwSkin = new ScoutTrooperSkin(isMobile);
      this.gcwSkin.group.visible = false;
      this.group.add(this.gcwSkin.group);
    } else if (role === 'scout') {
      this.cloneWarsSkin = new ScoutTrooperSkin(isMobile);
    } else {
      this.cloneWarsSkin = new DroidEnemySkin(role, false, isMobile);
    }
    this.skin = this.cloneWarsSkin;
    this.group.add(this.cloneWarsSkin.group);

    this.blueGlintSpr = makeGlintSprite('blue');
    this.blueGlintSpr.position.set(0, 1.48, 0.35);
    this.redGlintSpr = makeGlintSprite('red');
    this.redGlintSpr.position.set(0, 1.48, 0.35);
    this.group.add(this.blueGlintSpr, this.redGlintSpr);
  }

  setGcwEra(gcw: boolean): void {
    if (!this.gcwSkin) return;
    this.cloneWarsSkin.group.visible = !gcw;
    this.gcwSkin.group.visible = gcw;
    this.skin = gcw ? this.gcwSkin : this.cloneWarsSkin;
    this.counterStance = gcw ? 1 : this.cloneWarsCounterStance;
  }

  private ensureHpBar(): void {
    if (this.hpBarSpr) return;
    // Overhead White Posture / Stagger Bar directly ABOVE crimson HP bar (lazy VRAM allocation on first display)
    const c = document.createElement('canvas');
    c.width = 68;
    c.height = 16;
    this.hpBarCtx = c.getContext('2d')!;
    this.hpBarTex = new THREE.CanvasTexture(c);
    this.hpBarSpr = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.hpBarTex, depthTest: true, transparent: true, opacity: 0.92 }),
    );
    this.hpBarSpr.scale.set(this.kind === 'duelist' ? 1.2 : 0.78, this.kind === 'duelist' ? 0.20 : 0.14, 1);
    this.hpBarSpr.position.y = this.kind === 'duelist' ? 2.32 : 2.15;
    this.hpBarSpr.visible = false;
    this.group.add(this.hpBarSpr);
  }

  private updateHpBar(): void {
    this.ensureHpBar();
    const pct = Math.round(clamp(this.hp / this.maxHp, 0, 1) * 50);
    const pq = Math.round(clamp(this.guard / this.maxGuard, 0, 1) * 50);
    const brk = this.guardBrokenT > 0 ? 1 : 0;
    const key = `${pct}:${pq}:${brk}`;
    if (key === this.lastBarKey) return;
    this.lastBarKey = key;
    const ctx = this.hpBarCtx!;
    ctx.clearRect(0, 0, 68, 16);
    // Top: White Posture / Stagger Bar
    ctx.fillStyle = 'rgba(0,0,0,0.74)';
    ctx.fillRect(0, 0, 68, 6);
    ctx.fillStyle = brk ? '#ffae38' : '#f4f8ff';
    ctx.fillRect(2, 1, Math.round(64 * (pq / 50)), 4);
    // Bottom: Crimson HP Bar
    ctx.fillStyle = 'rgba(0,0,0,0.74)';
    ctx.fillRect(0, 7, 68, 9);
    ctx.fillStyle = this.kind === 'duelist' ? '#ff3a54' : '#ff6848';
    ctx.fillRect(2, 9, Math.round(64 * (pct / 50)), 5);
    this.hpBarTex!.needsUpdate = true;
  }

  reset(): void {
    this.alive = true;
    this.hp = this.maxHp;
    this.guard = this.maxGuard;
    this.guardBrokenT = 0;
    this.pos.copy(this.home);
    this.vel.set(0, 0, 0);
    this.staggerT = 0;
    this.hitFlashT = 0;
    this.attackState = 'idle';
    this.attackTelegraph = null;
    this.blueGlintSpr.visible = false;
    this.redGlintSpr.visible = false;
    this.grabbed = false;
    this.deathYawV = 0;
    this.deathAge = 0;
    this.settledNormal.subVectors(this.pos, TYTHON_SPHERE_CENTER).normalize();
    this.group.visible = this.enabled;
    alignGroupToSphere(this.group, TYTHON_SPHERE_CENTER, this.pos, this.yaw);
    if (this.hpBarSpr) this.hpBarSpr.visible = false;
    this.lastBarKey = '';
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.group.visible = on;
    if (!on) {
      this.attackTelegraph = null;
      this.blueGlintSpr.visible = false;
      this.redGlintSpr.visible = false;
    }
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3): void {
    _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER).normalize();
    a.copy(this.pos).addScaledVector(_vUp, 0.25);
    b.copy(this.pos).addScaledVector(_vUp, 1.75);
  }

  tryBlock(from: THREE.Vector3, staggerDmg: number, stanceId: number, isHeavy: boolean, unblockable = false): TryBlockResult {
    const counterMatch =
      stanceId === this.counterStance ||
      (this.role === 'scout' && stanceId === 2) ||
      (this.role === 'b1' && stanceId === 1);
    if (!this.alive || this.grabbed) {
      return { blocked: false, staggered: false, counterMatch, recommendedStance: this.counterStance };
    }
    if (this.kind !== 'duelist') {
      const staggered = isHeavy
        ? this.applyStaggerDamage(staggerDmg * (counterMatch ? 2.6 : 0.45), from, counterMatch)
        : false;
      return { blocked: false, staggered, counterMatch, recommendedStance: this.counterStance };
    }
    if (unblockable) {
      if (isHeavy) this.applyStaggerDamage(staggerDmg * 1.4, from, true);
      return { blocked: false, staggered: this.guardBrokenT > 0, counterMatch: true, recommendedStance: this.counterStance };
    }
    if (this.staggerT > 0 || this.guardBrokenT > 0) {
      return { blocked: false, staggered: this.guardBrokenT > 0, counterMatch, recommendedStance: this.counterStance };
    }
    _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER).normalize();
    surfaceBasis(_vUp, _vEast, _vNorth);
    _v1.copy(from).sub(this.pos);
    _v1.addScaledVector(_vUp, -_v1.dot(_vUp));
    if (_v1.lengthSq() > 1e-6) _v1.normalize();
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    _vTang.set(
      -_vNorth.x * cy + _vEast.x * sy,
      -_vNorth.y * cy + _vEast.y * sy,
      -_vNorth.z * cy + _vEast.z * sy,
    ).normalize();
    if (_v1.dot(_vTang) < 0.1) {
      return { blocked: false, staggered: false, counterMatch, recommendedStance: this.counterStance };
    }

    const effStagger = isHeavy
      ? staggerDmg * (counterMatch ? 2.6 : 0.45)
      : staggerDmg * (counterMatch ? 0.55 : 0.22);
    const blockChance = isHeavy ? (counterMatch ? 0.84 : 0.94) : 0.68;
    if (Math.random() < blockChance) {
      const broke = this.applyStaggerDamage(effStagger, from, counterMatch);
      if (broke) {
        return { blocked: false, staggered: true, counterMatch, recommendedStance: this.counterStance };
      }
      this.game.audio.clash(this.pos);
      _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER).normalize();
      this.game.fx.burst(this.pos.clone().addScaledVector(_vUp, 1.3), counterMatch ? 0xfff0b0 : 0xffa8b8, 16, 6, { life: 0.26 });
      return { blocked: true, staggered: false, counterMatch, recommendedStance: this.counterStance };
    }
    return { blocked: false, staggered: false, counterMatch, recommendedStance: this.counterStance };
  }

  applyStaggerDamage(amount: number, _from: THREE.Vector3, matchedCounter: boolean): boolean {
    if (!this.alive) return false;
    this.lastGuardHitT = this.game.time;
    this.guard = Math.max(0, this.guard - amount);
    this.updateHpBar();
    if (this.hpBarSpr) this.hpBarSpr.visible = true;
    if (this.guard <= 0 && this.guardBrokenT <= 0) {
      this.guard = 0;
      this.guardBrokenT = 2.8;
      this.staggerT = Math.max(this.staggerT, 2.8);
      this.attackState = 'idle';
      this.attackTelegraph = null;
      this.blueGlintSpr.visible = false;
      this.redGlintSpr.visible = false;
      _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER).normalize();
      const mid = this.pos.clone().addScaledVector(_vUp, 1.3);
      this.game.fx.burst(mid, matchedCounter ? 0xfff0b0 : 0xd8f0ff, 44, 8.8, { life: 0.48 });
      this.game.fx.flash(mid, 0xffffff, 1.25, 0.20);
      this.game.audio.staggerCrack(mid);
      this.game.hitStop(0.055);
      this.game.cam.shake(0.38);
      this.game.player.addResolve(0.5);
      this.game.hud.flashCombatBanner('STAGGERED!', '#ffe478');
      return true;
    }
    return false;
  }

  onPerfectDodged(): void {
    this.strikeApplied = true;
    this.attackState = 'recover';
    this.attackT = 0;
    this.attackTelegraph = null;
    this.blueGlintSpr.visible = false;
    this.redGlintSpr.visible = false;
    this.staggerT = Math.max(this.staggerT, 0.85);
    this.onPlayerParriedStrike?.(true, true);
  }

  stagger(dur = 0.85): void {
    this.staggerT = Math.max(this.staggerT, dur);
    this.attackState = 'idle';
    this.attackTelegraph = null;
    this.blueGlintSpr.visible = false;
    this.redGlintSpr.visible = false;
  }

  knockback(v: THREE.Vector3): void {
    this.vel.addScaledVector(v, this.kind === 'duelist' ? 0.55 : 0.95);
  }

  beginForceGrab(): void {
    this.grabbed = true;
    this.staggerT = 1.2;
    this.attackTelegraph = null;
    this.blueGlintSpr.visible = false;
    this.redGlintSpr.visible = false;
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

  damage(n: number, from?: THREE.Vector3, hitInfo?: SaberHitInfo): void {
    if (!this.alive || !this.enabled) return;
    const wasStaggered = this.guardBrokenT > 0;
    const mult = wasStaggered ? 2.2 : 1.0;
    const rawDmg = n * mult;
    // During First Temple tutorial, cap Inquisitor HP above 35% until player learns stance & glint combat!
    const effDmg = this.tutorialHoldBack ? Math.min(rawDmg, Math.max(0, this.hp - this.maxHp * 0.35)) : rawDmg;
    this.hp -= effDmg;
    if (wasStaggered && !this.tutorialHoldBack && this.hp > 0 && this.hp / this.maxHp < 0.45) {
      this.hp = 0;
    }
    const arc = hitInfo?.arc ?? '';
    const heavy = !!hitInfo?.heavy;
    const forceMag = clamp(hitInfo?.forceMag ?? (heavy ? 1.35 : 1.0), 0.7, 1.9);
    this.hitFlashT = Math.max(this.hitFlashT, heavy ? 0.34 : 0.24);
    this.updateHpBar();
    if (this.hpBarSpr) this.hpBarSpr.visible = true;

    _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER).normalize();
    // Away-from-attacker tangent vector in _v1
    if (from) {
      _v1.copy(this.pos).sub(from);
      _v1.addScaledVector(_vUp, -_v1.dot(_vUp));
      if (_v1.lengthSq() > 1e-4) _v1.normalize();
      else _v1.set(0, 0, 0);
    } else {
      _v1.set(0, 0, 0);
    }

    // Real blade sweep unit vector in _vSweepN (falls back to away vector for blasters/Force)
    if (hitInfo && hitInfo.sweepDir.lengthSq() > 1e-4) {
      _vSweepN.copy(hitInfo.sweepDir).normalize();
    } else if (_v1.lengthSq() > 1e-4) {
      _vSweepN.copy(_v1);
    } else {
      surfaceBasis(_vUp, _vEast, _vNorth);
      _vSweepN.copy(_vNorth);
    }

    // Project sweep into unit's local (+X left, +Y up, +Z fwd) frame
    projectSweepToSphereLocal(this.pos, this.yaw, _vSweepN, _v2);
    const sx = _v2.x;
    const sy = _v2.y;
    const sz = _v2.z;

    // Tangent sweep direction in _vTang
    _vTang.copy(_vSweepN).addScaledVector(_vUp, -_vSweepN.dot(_vUp));
    if (_vTang.lengthSq() > 1e-4) _vTang.normalize();
    else _vTang.copy(_v1);

    // Exact impact world position for directional sparks
    if (hitInfo) {
      _vImpact.copy(hitInfo.impactPos);
    } else {
      _vImpact.copy(this.pos).addScaledVector(_vUp, 1.15);
    }

    const isOver = arc === 'overhead' || arc === 'dfa' || sy < -0.52;
    const isUpper = arc === 'uppercut' || sy > 0.52;
    const isLow = arc === 'lowsweep';
    const isThrust = arc === 'thrust' || arc === 'riposte' || arc === 'heavenly' || arc === 'kick';

    if (this.hp > 0) {
      this.skin.triggerDirectionalHit(sx, sy, sz, arc);
      const pushBase = (this.kind === 'duelist' ? 2.4 : 4.2) * forceMag;
      if (isOver) {
        // Overhead slam drives enemy down into the deck instead of popping them upward
        if (_v1.lengthSq() > 1e-4) this.vel.addScaledVector(_v1, pushBase * 0.45);
        this.game.fx.burst(this.pos, 0xcabaa0, 10, 3.6, { life: 0.36, gravity: 4, up: 1.2 });
      } else if (isUpper) {
        this.vel.addScaledVector(_vTang, pushBase * 0.55);
        if (_v1.lengthSq() > 1e-4) this.vel.addScaledVector(_v1, pushBase * 0.35);
        this.vel.addScaledVector(_vUp, (this.kind === 'duelist' ? 1.4 : 2.2) * forceMag);
      } else if (isThrust) {
        if (_v1.lengthSq() > 1e-4) this.vel.addScaledVector(_v1, pushBase * 1.15);
        else this.vel.addScaledVector(_vTang, pushBase * 1.05);
      } else {
        this.vel.addScaledVector(_vTang, pushBase * 0.70);
        if (_v1.lengthSq() > 1e-4) this.vel.addScaledVector(_v1, pushBase * 0.45);
      }
      if (hitInfo) {
        this.game.fx.burst(_vImpact, 0xffd288, heavy ? 22 : 14, heavy ? 8.2 : 6.0, {
          life: 0.28,
          dir: _vSweepN,
          spread: 0.42,
        });
      }
      return;
    }

    // Lethal blow -> directional death velocity, spin, and terrain-normal settling
    this.hp = 0;
    this.alive = false;
    this.attackTelegraph = null;
    this.blueGlintSpr.visible = false;
    this.redGlintSpr.visible = false;
    if (this.hpBarSpr) this.hpBarSpr.visible = false;
    this.deathAge = 0;
    this.settledNormal.copy(_vUp);
    this.skin.triggerDirectionalDeath(sx, sy, sz, arc);

    const kMult = (this.kind === 'duelist' ? 0.80 : 1.15) * forceMag;
    this.vel.set(0, 0, 0);
    if (isOver) {
      // Overhead / DFA slam: crumple downward with low skid and dust puff (zero upward pop!)
      if (_v1.lengthSq() > 1e-4) this.vel.addScaledVector(_v1, 2.6 * kMult);
      this.vel.addScaledVector(_vTang, 1.4 * kMult);
      this.deathYawV = sx * 2.4;
      this.game.fx.burst(this.pos, 0xcabaa0, 16, 4.8, { life: 0.44, gravity: 5, up: 1.6 });
    } else if (isUpper) {
      // Rising uppercut: launch radially upward & backward
      this.vel.addScaledVector(_vUp, 6.8 * kMult);
      this.vel.addScaledVector(_vTang, 3.8 * kMult);
      if (_v1.lengthSq() > 1e-4) this.vel.addScaledVector(_v1, 3.0 * kMult);
      this.deathYawV = sx * 4.4;
    } else if (isLow) {
      // Low sweep: yank legs sideways out from under the unit
      this.vel.addScaledVector(_vTang, 6.4 * kMult);
      if (_v1.lengthSq() > 1e-4) this.vel.addScaledVector(_v1, 2.0 * kMult);
      this.vel.addScaledVector(_vUp, 2.4 * kMult);
      this.deathYawV = (sx >= 0 ? 1 : -1) * 6.4;
    } else if (isThrust) {
      // Piercing thrust / Riposte / Heavenly Strike / Kick: drive hard backward
      const dirVec = _v1.lengthSq() > 1e-4 ? _v1 : _vTang;
      this.vel.addScaledVector(dirVec, (heavy ? 9.4 : 6.8) * kMult);
      this.vel.addScaledVector(_vUp, 2.6 * kMult);
      this.deathYawV = sx * 3.6;
    } else {
      // Lateral / diagonal lightsaber slash: skid & spin along cut direction
      this.vel.addScaledVector(_vTang, (heavy ? 7.8 : 5.6) * kMult);
      if (_v1.lengthSq() > 1e-4) this.vel.addScaledVector(_v1, 2.2 * kMult);
      this.vel.addScaledVector(_vUp, 2.1 * kMult);
      this.deathYawV = sx * 5.8;
    }

    this.game.fx.burst(_vImpact, this.kind === 'duelist' ? 0xff4862 : 0xffaa48, 28, 7.8, {
      life: 0.45,
      dir: _vSweepN,
      spread: 0.52,
    });
    this.game.player.onEnemyDefeated(this.pos);
    this.onDefeated?.();
  }

  isAttacking(): boolean {
    return this.attackState === 'windup' || this.attackState === 'strike';
  }

  update(dt: number): void {
    if (!this.enabled) return;
    const distSq = this.pos.distanceToSquared(this.game.focusPos());
    if (distSq > 220 * 220 && (this.alive || this.deathAge >= 5.0)) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    const t = this.game.time;

    if (!this.alive) {
      this.blueGlintSpr.visible = false;
      this.redGlintSpr.visible = false;
      this.deathAge += dt;

      // Spherical death velocity slide, radial gravity, low bounce, spin decay & slope-normal corpse settling
      _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER);
      const dCur = _vUp.length();
      if (dCur > 1e-4) _vUp.divideScalar(dCur);
      else _vUp.set(0, 1, 0);

      const walkR0 = TYTHON_SPHERE_BODY.walkableRadiusAt(_vUp);
      const moving = this.vel.lengthSq() > 0.0025 || Math.abs(this.deathYawV) > 0.02 || dCur > walkR0 + 0.02;
      if (moving && this.deathAge < 5.0) {
        this.vel.addScaledVector(_vUp, -22 * dt);
        this.pos.addScaledVector(this.vel, dt);
        _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER);
        const dNext = _vUp.length();
        if (dNext > 1e-4) _vUp.divideScalar(dNext);
        else _vUp.set(0, 1, 0);
        const walkR = TYTHON_SPHERE_BODY.walkableRadiusAt(_vUp);
        let onGround = false;
        if (dNext <= walkR) {
          this.pos.copy(_vUp).multiplyScalar(walkR).add(TYTHON_SPHERE_CENTER);
          const vn = this.vel.dot(_vUp);
          if (vn < -3.2) {
            this.vel.addScaledVector(_vUp, -vn * 1.16);
            this.vel.multiplyScalar(0.62);
          } else {
            if (vn < 0) this.vel.addScaledVector(_vUp, -vn);
            onGround = true;
          }
        }
        const linDamp = Math.exp(-(onGround ? 6.2 : 0.7) * dt);
        this.vel.multiplyScalar(linDamp);
        this.yaw += this.deathYawV * dt;
        this.deathYawV *= Math.exp(-(onGround ? 6.8 : 1.4) * dt);
      } else {
        this.vel.set(0, 0, 0);
        this.deathYawV = 0;
      }

      // Align settled corpse smoothly to local terrain / stair / ramp walkable surface normal
      walkableNormalAt(TYTHON_SPHERE_BODY, _vUp, _vSlopeN);
      this.settledNormal.lerp(_vSlopeN, clamp(dt * 8, 0, 1)).normalize();
      surfaceBasis(_vUp, _vEast, _vNorth);
      const cy = Math.cos(this.yaw);
      const sy = Math.sin(this.yaw);
      _vLocalFwd.set(
        -_vNorth.x * cy + _vEast.x * sy,
        -_vNorth.y * cy + _vEast.y * sy,
        -_vNorth.z * cy + _vEast.z * sy,
      ).normalize();
      this.group.position.copy(this.pos);
      quatFromUpForward(this.settledNormal, _vLocalFwd, this.group.quaternion);
      if (this.deathAge < 5.2) {
        this.skin.syncPose(t, 'dead', dt);
      }
      return;
    }

    if (this.grabbed) {
      this.blueGlintSpr.visible = false;
      this.redGlintSpr.visible = false;
      this.skin.syncPose(t, 'hit', dt);
      return;
    }

    // Spherical radial gravity integration & walkable radius clamp
    _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER);
    const curDist = _vUp.length();
    if (curDist > 1e-4) _vUp.divideScalar(curDist);
    else _vUp.set(0, 1, 0);
    this.vel.addScaledVector(_vUp, -22 * dt);
    this.pos.addScaledVector(this.vel, dt);
    _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER);
    const nextDist = _vUp.length();
    if (nextDist > 1e-4) _vUp.divideScalar(nextDist);
    else _vUp.set(0, 1, 0);
    const walkR = TYTHON_SPHERE_BODY.walkableRadiusAt(_vUp);
    if (nextDist <= walkR) {
      this.pos.copy(_vUp).multiplyScalar(walkR).add(TYTHON_SPHERE_CENTER);
      const vn = this.vel.dot(_vUp);
      if (vn < 0) this.vel.addScaledVector(_vUp, -vn);
      const damp = Math.exp(-8 * dt);
      this.vel.multiplyScalar(damp);
    }

    if (this.staggerT > 0) this.staggerT = Math.max(0, this.staggerT - dt);
    if (this.hitFlashT > 0) this.hitFlashT = Math.max(0, this.hitFlashT - dt);
    if (this.guardBrokenT > 0) {
      this.guardBrokenT = Math.max(0, this.guardBrokenT - dt);
      if (this.guardBrokenT <= 0) this.guard = Math.round(this.maxGuard * 0.75);
      this.updateHpBar();
    } else if (t - this.lastGuardHitT > 2.8 && this.guard < this.maxGuard) {
      this.guard = Math.min(this.maxGuard, this.guard + 18 * dt);
      this.updateHpBar();
    }

    const p = this.game.player;
    const toPlayer = _v1.copy(p.pos).sub(this.pos);
    // Project toPlayer onto local sphere tangent plane
    _vTang.copy(toPlayer).addScaledVector(_vUp, -toPlayer.dot(_vUp));
    const flatDist = _vTang.length();
    const playerTargetable = !p.dead && (p.mode === 'foot' || p.mode === 'hover');

    let pose: CharPoseState = 'idle';

    if (this.hitFlashT > 0 || this.staggerT > 0 || this.guardBrokenT > 0) {
      pose = 'hit';
      this.attackTelegraph = null;
      syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, t);
    } else if (playerTargetable && flatDist < this.aggroRange) {
      const targetYaw = sphereTangentYaw(_vUp, _vTang);
      this.yaw = dampAngle(this.yaw, targetYaw, 8, dt);
      if (flatDist < 36) {
        this.updateHpBar();
        if (this.hpBarSpr) this.hpBarSpr.visible = true;
      } else if (this.hpBarSpr) {
        this.hpBarSpr.visible = false;
      }

      if (this.kind === 'duelist') {
        // Ghost of Tsushima Blue/Red Glint Inquisitor AI
        if (this.attackState === 'idle') {
          syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, t);
          if (flatDist > 3.1) {
            const spd = this.role === 'eleventh_sister' ? 4.4 : 3.8;
            this.pos.addScaledVector(_vTang, (spd * dt) / Math.max(0.01, flatDist));
            snapPosToTythonWalkable(this.pos);
            pose = 'walk';
          } else {
            this.fireCD -= dt;
            if (this.fireCD <= 0) {
              const poses: ('top' | 'left' | 'right')[] = ['top', 'left', 'right'];
              this.attackPoseKind = poses[Math.floor(Math.random() * 3)];
              this.attackUnblockable = Math.random() < (this.role === 'eleventh_sister' ? 0.34 : 0.26);
              this.glintSoundPlayed = false;
              this.attackState = 'windup';
              this.attackT = 0;
              this.strikeApplied = false;
            }
          }
        } else if (this.attackState === 'windup') {
          const windDur = this.tutorialHoldBack
            ? (this.attackUnblockable ? 1.02 : 0.88)
            : (this.attackUnblockable ? 0.84 : 0.68);
          this.attackT += dt;
          const prog = clamp(this.attackT / windDur, 0, 1);
          const timeToImpact = Math.max(0, windDur - this.attackT);
          const glint: 'blue' | 'red' = this.attackUnblockable ? 'red' : 'blue';
          if (!this.glintSoundPlayed && prog > 0.08) {
            this.glintSoundPlayed = true;
            if (glint === 'red') this.game.audio.unblockableGlint(this.pos);
            else this.game.audio.parryGlint(this.pos);
          }
          this.attackTelegraph = {
            glint,
            progress: prog,
            timeToImpact,
            parryWindow: glint === 'blue' && timeToImpact <= 0.32,
            perfectWindow: glint === 'red' ? timeToImpact <= 0.22 : timeToImpact <= 0.15,
            unblockable: glint === 'red',
          };
          syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, glint, prog, t);
          pose = this.attackPoseKind === 'top' ? 'attack_top' : this.attackPoseKind === 'left' ? 'attack_left' : 'attack_right';
          if (this.attackT >= windDur) {
            this.attackState = 'strike';
            this.attackT = 0;
          }
        } else if (this.attackState === 'strike') {
          this.attackT += dt;
          syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, t);
          pose = this.attackPoseKind === 'top' ? 'attack_top' : this.attackPoseKind === 'left' ? 'attack_left' : 'attack_right';
          if (!this.strikeApplied && this.attackT >= 0.10) {
            this.strikeApplied = true;
            this.attackTelegraph = null;
            if (flatDist < 3.7 && p.mode === 'foot') {
              const dmg = this.tutorialHoldBack ? 8 : this.attackUnblockable ? 22 : 16;
              const glint: 'blue' | 'red' = this.attackUnblockable ? 'red' : 'blue';
              const res = p.resolveIncomingStrike(this.pos, dmg, glint, this);
              if (res === 'perfect_parry') {
                this.applyStaggerDamage(999, p.pos, true);
                this.onPlayerParriedStrike?.(true, false);
              } else if (res === 'parry') {
                if (!this.applyStaggerDamage(52, p.pos, true)) this.stagger(1.35);
                this.onPlayerParriedStrike?.(true, false);
              } else if (res === 'perfect_dodge') {
                this.stagger(0.95);
                this.onPlayerParriedStrike?.(true, true);
              } else if (res === 'block') {
                this.game.audio.clash(this.pos);
                this.onPlayerParriedStrike?.(false, false);
              }
            }
          }
          if (this.attackT >= 0.42) {
            this.attackState = 'recover';
            this.attackT = 0;
          }
        } else {
          this.attackT += dt;
          syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, t);
          pose = 'parry';
          if (this.attackT >= 0.56) {
            this.attackState = 'idle';
            this.fireCD = this.tutorialHoldBack ? 1.45 : 1.05;
          }
        }
      } else {
        // Ranged Scout Trooper / B1 / B2 Battle Droid AI
        if (flatDist > 22) {
          const spd = this.role === 'scout' ? 3.5 : 2.6;
          this.pos.addScaledVector(_vTang, (spd * dt) / Math.max(0.01, flatDist));
          snapPosToTythonWalkable(this.pos);
          pose = 'walk';
        }
        this.fireCD -= dt;
        if (this.fireCD <= 0 && flatDist < 42) {
          this.fireCD = this.role === 'b2' ? 1.55 : 2.1 + Math.random() * 0.7;
          pose = 'shoot';
          const muzzle =
            this.skin instanceof ScoutTrooperSkin ||
            this.skin instanceof DroidEnemySkin ||
            this.skin instanceof CloneP1AotcSkin
              ? this.skin.getMuzzleWorldPos(_v2)
              : _v2.copy(this.pos).addScaledVector(_vUp, 1.35);
          const aim = _v3.copy(p.pos).addScaledVector(_vUp, 1.15).sub(muzzle).normalize();
          aim.x += (Math.random() - 0.5) * 0.05;
          aim.y += (Math.random() - 0.5) * 0.04;
          aim.z += (Math.random() - 0.5) * 0.05;
          aim.normalize().multiplyScalar(this.tutorialHoldBack ? 34 : 46);
          const isCloneShot = this.skin instanceof CloneP1AotcSkin;
          this.game.bolts.fire(muzzle, aim, 'enemy', {
            color: isCloneShot ? 0x46c8ff : 0xff3238,
            damage: this.tutorialHoldBack ? 6 : this.role === 'b2' ? 11 : 8,
            length: 2.2,
            width: 0.22,
            life: 2.4,
          });
          if (isCloneShot) this.game.audio.rcBlaster(muzzle);
          else this.game.audio.blaster(muzzle);
        }
      }
    } else {
      this.attackTelegraph = null;
      syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, t);
      if (this.hpBarSpr) this.hpBarSpr.visible = false;
    }

    alignGroupToSphere(this.group, TYTHON_SPHERE_CENTER, this.pos, this.yaw);
    const fullPoseDistSq = this.game.smallScreen ? 115 * 115 : 95 * 95;
    if (distSq <= fullPoseDistSq || ((this.poseFrameToggle++ & 1) === 0)) {
      let attackPhase: 'windup' | 'strike' | 'recover' | null = null;
      let attackProgress = 0;
      if (this.attackState === 'windup') {
        const wDur = this.tutorialHoldBack ? (this.attackUnblockable ? 1.02 : 0.88) : (this.attackUnblockable ? 0.84 : 0.68);
        attackPhase = 'windup';
        attackProgress = clamp(this.attackT / Math.max(0.01, wDur), 0, 1);
      } else if (this.attackState === 'strike') {
        attackPhase = 'strike';
        attackProgress = clamp(this.attackT / 0.42, 0, 1);
      } else if (this.attackState === 'recover') {
        attackPhase = 'recover';
        attackProgress = clamp(this.attackT / 0.56, 0, 1);
      }
      this.skin.syncPose(t, pose, dt, {
        attackPhase,
        attackProgress,
        moveSpeed01: pose === 'walk' ? 0.85 : 0,
      });
    }
  }
}

/**
 * Darth Jar Jar - Shadow Master Final Boss (Act IV Monolith Duel).
 * Implements `TythonAgent` / `GroundEnemy` natively for Ghost of Tsushima 4-stance combat,
 * timed Parry, Guard Break, Vaapad Form VII, Force Powers, and 3 distinct boss phases:
 * - Phase 1 (100% -> 65% HP): Drunken-Master Sith Acrobatic Duel (feint switches + Force Leap slams)
 * - Phase 2 (65% -> 30% HP): Crimson Force Barrier + sweeping Sith Force Lightning + Obsidian Shard shatter mechanic
 * - Phase 3 (30% -> 0% HP): Shatterpoint Climax (unblockable heavy strikes + rapid triple combos)
 */
class DarthJarJarBossUnit implements TythonAgent {
  readonly kind = 'duelist' as const;
  readonly counterStance = 3; // Heavy Crossguard counters double-blade Shadow Master
  readonly isDoubleBlade = true;
  alive = false;
  enabled = false;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  radius = 0.68;
  yaw = 0;
  attackTelegraph: EnemyAttackTelegraph | null = null;
  crouching = false;

  hp = 520;
  readonly maxHp = 520;
  guard = 140;
  readonly maxGuard = 140;
  guardBrokenT = 0;
  get staggered(): boolean { return this.guardBrokenT > 0; }
  get posturePct(): number { return clamp(this.guard / this.maxGuard, 0, 1); }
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
  private lastGuardHitT = -99;
  private actionCD = 1.1;
  private strafeDir = 1;
  private strafeTimer = 1.6;
  private attackState: 'idle' | 'windup' | 'strike' | 'recover' | 'leap_up' | 'leap_slam' = 'idle';
  private attackT = 0;
  private attackPoseKind: 'top' | 'left' | 'right' = 'top';
  private attackUnblockable = false;
  private glintSoundPlayed = false;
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
  private blueGlintSpr: THREE.Sprite;
  private redGlintSpr: THREE.Sprite;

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

    // Overhead Boss White Posture + Health + Barrier Bar
    const c = document.createElement('canvas');
    c.width = 96;
    c.height = 20;
    this.hpBarCtx = c.getContext('2d')!;
    this.hpBarTex = new THREE.CanvasTexture(c);
    this.hpBarSpr = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.hpBarTex, depthTest: true, transparent: true, opacity: 0.94 }),
    );
    this.hpBarSpr.scale.set(1.72, 0.30, 1);
    this.hpBarSpr.position.y = 2.70;
    this.hpBarSpr.visible = false;
    this.group.add(this.hpBarSpr);

    this.blueGlintSpr = makeGlintSprite('blue');
    this.blueGlintSpr.position.set(0, 1.62, 0.42);
    this.redGlintSpr = makeGlintSprite('red');
    this.redGlintSpr.position.set(0, 1.62, 0.42);
    this.group.add(this.blueGlintSpr, this.redGlintSpr);
  }

  private updateHpBar(): void {
    const pct = Math.round(clamp(this.hp / this.maxHp, 0, 1) * 80);
    const pq = Math.round(clamp(this.guard / this.maxGuard, 0, 1) * 80);
    const brk = this.guardBrokenT > 0 ? 1 : 0;
    const bp = this.barrierActive ? Math.round(clamp(this.barrierHp / 100, 0, 1) * 80) : 0;
    const key = `${pct}:${pq}:${brk}:${bp}`;
    if (key === this.lastHpKey) return;
    this.lastHpKey = key;
    const ctx = this.hpBarCtx;
    ctx.clearRect(0, 0, 96, 20);
    // White Posture Bar above HP
    ctx.fillStyle = 'rgba(0,0,0,0.78)';
    ctx.fillRect(0, 0, 96, 6);
    ctx.fillStyle = brk ? '#ffae38' : '#f4f8ff';
    ctx.fillRect(2, 1, Math.round(92 * (pq / 80)), 4);
    // Crimson HP Bar
    ctx.fillStyle = 'rgba(0,0,0,0.78)';
    ctx.fillRect(0, 7, 96, 9);
    ctx.fillStyle = '#e62238';
    ctx.fillRect(2, 9, Math.round(92 * (pct / 80)), 5);
    if (this.barrierActive) {
      ctx.fillStyle = '#ff88a2';
      ctx.fillRect(2, 16, Math.round(92 * (bp / 80)), 3);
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
    this.guard = this.maxGuard;
    this.guardBrokenT = 0;
    this.blueGlintSpr.visible = false;
    this.redGlintSpr.visible = false;
    this.barrierMesh.visible = false;
    this.barrierRing.visible = false;
    this.leapShockRing.visible = false;
    this.hpBarSpr.visible = false;
    this.pos.copy(pos);
    this.yaw = yaw;
    this.vel.set(0, 0, 0);
    alignGroupToSphere(this.group, TYTHON_SPHERE_CENTER, this.pos, this.yaw);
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
    this.guard = this.maxGuard;
    this.guardBrokenT = 0;
    this.blueGlintSpr.visible = false;
    this.redGlintSpr.visible = false;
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
    this.blueGlintSpr.visible = false;
    this.redGlintSpr.visible = false;
    this.barrierActive = false;
    this.barrierMesh.visible = false;
    this.barrierRing.visible = false;
    this.hpBarSpr.visible = false;
    this.group.visible = false;
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3): void {
    _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER).normalize();
    a.copy(this.pos).addScaledVector(_vUp, 0.25);
    b.copy(this.pos).addScaledVector(_vUp, 2.0);
  }

  tryBlock(from: THREE.Vector3, staggerDmg: number, stanceId: number, isHeavy: boolean, unblockable = false): TryBlockResult {
    const counterMatch = stanceId === this.counterStance;
    if (!this.alive || !this.enabled) {
      return { blocked: false, staggered: false, counterMatch, recommendedStance: this.counterStance };
    }
    if (this.barrierActive) {
      this.game.audio.clash(this.pos);
      _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER).normalize();
      this.game.fx.burst(this.pos.clone().addScaledVector(_vUp, 1.35), 0xff2842, 22, 9, { life: 0.34 });
      if (this.barrierToastCD <= 0) {
        this.barrierToastCD = 2.6;
        this.game.hud.toast('CRIMSON BARRIER! Force PUSH / GRAB the Obsidian Shards or deflect Sith Bolts!', '#ff7a8a');
      }
      return { blocked: true, staggered: false, counterMatch, recommendedStance: this.counterStance };
    }
    if (this.staggerT > 0 || this.guardBrokenT > 0 || unblockable) {
      if (unblockable && isHeavy) this.applyStaggerDamage(staggerDmg * 1.4, from, true);
      return { blocked: false, staggered: this.guardBrokenT > 0, counterMatch, recommendedStance: this.counterStance };
    }
    _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER).normalize();
    surfaceBasis(_vUp, _vEast, _vNorth);
    _v1.copy(from).sub(this.pos);
    _v1.addScaledVector(_vUp, -_v1.dot(_vUp));
    if (_v1.lengthSq() > 1e-6) _v1.normalize();
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    _vTang.set(
      -_vNorth.x * cy + _vEast.x * sy,
      -_vNorth.y * cy + _vEast.y * sy,
      -_vNorth.z * cy + _vEast.z * sy,
    ).normalize();
    if (_v1.dot(_vTang) < 0.05) {
      return { blocked: false, staggered: false, counterMatch, recommendedStance: this.counterStance };
    }
    const effStagger = isHeavy
      ? staggerDmg * (counterMatch ? 2.6 : 0.45)
      : staggerDmg * (counterMatch ? 0.55 : 0.22);
    const blockChance = isHeavy ? (counterMatch ? 0.80 : 0.90) : (this.bossPhase === 3 ? 0.58 : 0.68);
    if (Math.random() < blockChance) {
      const broke = this.applyStaggerDamage(effStagger, from, counterMatch);
      if (broke) {
        return { blocked: false, staggered: true, counterMatch, recommendedStance: this.counterStance };
      }
      this.game.audio.clash(this.pos);
      this.game.fx.burst(this.pos.clone().addScaledVector(_vUp, 1.4), counterMatch ? 0xfff0b0 : 0xff6278, 18, 7, { life: 0.28 });
      return { blocked: true, staggered: false, counterMatch, recommendedStance: this.counterStance };
    }
    return { blocked: false, staggered: false, counterMatch, recommendedStance: this.counterStance };
  }

  applyStaggerDamage(amount: number, _from: THREE.Vector3, matchedCounter: boolean): boolean {
    if (!this.alive || this.barrierActive) return false;
    this.lastGuardHitT = this.game.time;
    this.guard = Math.max(0, this.guard - amount);
    this.updateHpBar();
    if (this.guard <= 0 && this.guardBrokenT <= 0) {
      this.guard = 0;
      this.guardBrokenT = 2.8;
      this.staggerT = Math.max(this.staggerT, 2.8);
      this.attackState = 'idle';
      this.attackTelegraph = null;
      this.blueGlintSpr.visible = false;
      this.redGlintSpr.visible = false;
      this.comboRemaining = 0;
      _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER).normalize();
      const mid = this.pos.clone().addScaledVector(_vUp, 1.45);
      this.game.fx.burst(mid, matchedCounter ? 0xfff0b0 : 0xdceeff, 52, 10, { life: 0.52 });
      this.game.fx.flash(mid, 0xffffff, 1.4, 0.22);
      this.game.audio.staggerCrack(mid);
      this.game.hitStop(0.062);
      this.game.cam.shake(0.45);
      this.game.player.addResolve(0.5);
      this.game.hud.flashCombatBanner('STAGGERED!', '#ffe478');
      return true;
    }
    return false;
  }

  onPerfectDodged(): void {
    this.strikeApplied = true;
    this.attackState = 'recover';
    this.attackT = 0;
    this.attackTelegraph = null;
    this.blueGlintSpr.visible = false;
    this.redGlintSpr.visible = false;
    this.comboRemaining = 0;
    this.staggerT = Math.max(this.staggerT, 0.9);
  }

  stagger(dur = 0.95): void {
    this.staggerT = Math.max(this.staggerT, dur);
    this.attackState = 'idle';
    this.attackTelegraph = null;
    this.blueGlintSpr.visible = false;
    this.redGlintSpr.visible = false;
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
      _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER).normalize();
      this.game.fx.burst(this.pos.clone().addScaledVector(_vUp, 1.4), 0xff2842, 75, 16, { life: 0.8 });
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

  damage(n: number, from?: THREE.Vector3, hitInfo?: SaberHitInfo): void {
    if (!this.alive || !this.enabled) return;
    if (this.barrierActive) {
      if (this.barrierToastCD <= 0) {
        this.barrierToastCD = 2.6;
        this.game.hud.toast('Barrier repels strikes! Hurl the 3 Obsidian Shards with Force PUSH / GRAB!', '#ff7a8a');
      }
      return;
    }
    const mult = this.guardBrokenT > 0 ? 2.2 : this.staggerT > 0.2 ? 1.4 : 1.0;
    this.hp = Math.max(0, this.hp - n * mult);
    const arc = hitInfo?.arc ?? '';
    const heavy = !!hitInfo?.heavy;
    const forceMag = clamp(hitInfo?.forceMag ?? (heavy ? 1.3 : 1.0), 0.7, 1.75);
    this.hitFlashT = Math.max(this.hitFlashT, heavy ? 0.28 : 0.22);
    this.hpBarSpr.visible = true;
    this.updateHpBar();
    _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER).normalize();
    if (from) {
      _v1.copy(this.pos).sub(from);
      _v1.addScaledVector(_vUp, -_v1.dot(_vUp));
      if (_v1.lengthSq() > 1e-4) _v1.normalize();
      else _v1.set(0, 0, 0);
    } else {
      _v1.set(0, 0, 0);
    }
    if (hitInfo && hitInfo.sweepDir.lengthSq() > 1e-4) {
      _vSweepN.copy(hitInfo.sweepDir).normalize();
    } else if (_v1.lengthSq() > 1e-4) {
      _vSweepN.copy(_v1);
    } else {
      surfaceBasis(_vUp, _vEast, _vNorth);
      _vSweepN.copy(_vNorth);
    }
    projectSweepToSphereLocal(this.pos, this.yaw, _vSweepN, _v2);
    _vTang.copy(_vSweepN).addScaledVector(_vUp, -_vSweepN.dot(_vUp));
    if (_vTang.lengthSq() > 1e-4) _vTang.normalize();
    else _vTang.copy(_v1);

    if (hitInfo) {
      _vImpact.copy(hitInfo.impactPos);
    } else {
      _vImpact.copy(this.pos).addScaledVector(_vUp, 1.3);
    }

    this.skin.triggerDirectionalHit(_v2.x, _v2.y, _v2.z, arc);
    this.vel.addScaledVector(_vTang, 1.15 * forceMag);
    if (_v1.lengthSq() > 1e-4) {
      this.vel.addScaledVector(_v1, 1.2 * forceMag);
    }
    if (hitInfo && this.hp > 0) {
      this.game.fx.burst(_vImpact, 0xffd288, heavy ? 24 : 15, heavy ? 8.8 : 6.4, {
        life: 0.28,
        dir: _vSweepN,
        spread: 0.44,
      });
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
      this.skin.triggerDirectionalDeath(_v2.x, _v2.y, _v2.z, arc);
      this.skin.setSaberIgnited(false);
      this.skin.setKneeling(true);
      this.game.fx.burst(_vImpact, 0xff4058, 55, 12, { life: 0.72, dir: _vSweepN, spread: 0.58 });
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

    // Clamp inside r=29m spherical tangent Monolith arena ring
    const monoUp = POI_MONOLITH.dir;
    surfaceBasis(monoUp, _vEast, _vNorth);
    if (this.attackState !== 'leap_up') {
      this.vel.addScaledVector(monoUp, -24 * dt);
      this.pos.addScaledVector(this.vel, dt);
      _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER);
      const curD = _vUp.length();
      if (curD > 1e-4) _vUp.divideScalar(curD);
      else _vUp.copy(monoUp);
      const walkR = TYTHON_SPHERE_BODY.walkableRadiusAt(_vUp);
      if (curD <= walkR) {
        this.pos.copy(_vUp).multiplyScalar(walkR).add(TYTHON_SPHERE_CENTER);
        const vn = this.vel.dot(_vUp);
        if (vn < 0) this.vel.addScaledVector(_vUp, -vn);
        this.vel.multiplyScalar(Math.exp(-8 * dt));
      }
      _vTang.subVectors(this.pos, TYTHON_MONOLITH_POS);
      _vTang.addScaledVector(monoUp, -_vTang.dot(monoUp));
      const aDist = _vTang.length();
      if (aDist > 29) {
        _vTang.multiplyScalar(29 / aDist);
        this.pos.copy(TYTHON_MONOLITH_POS).add(_vTang);
        snapPosToTythonWalkable(this.pos);
      }
    }

    if (this.staggerT > 0) this.staggerT = Math.max(0, this.staggerT - dt);
    if (this.hitFlashT > 0) this.hitFlashT = Math.max(0, this.hitFlashT - dt);
    if (this.guardBrokenT > 0) {
      this.guardBrokenT = Math.max(0, this.guardBrokenT - dt);
      if (this.guardBrokenT <= 0) this.guard = Math.round(this.maxGuard * 0.75);
      this.updateHpBar();
    } else if (t - this.lastGuardHitT > 2.8 && this.guard < this.maxGuard) {
      this.guard = Math.min(this.maxGuard, this.guard + 18 * dt);
      this.updateHpBar();
    }

    const p = this.game.player;
    _vUp.subVectors(this.pos, TYTHON_SPHERE_CENTER).normalize();
    const toPlayer = _v1.copy(p.pos).sub(this.pos);
    _vTang.copy(toPlayer).addScaledVector(_vUp, -toPlayer.dot(_vUp));
    const flatDist = _vTang.length();
    const targetYaw = sphereTangentYaw(_vUp, _vTang);
    this.yaw = dampAngle(this.yaw, targetYaw, 9.5, dt);

    let pose: CharPoseState = 'idle';

    // Phase 2: Retreat to Monolith Altar inside pulsing Crimson Force Barrier & cast Sith Force Lightning!
    if (this.barrierActive) {
      const altarPos = offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_MONOLITH.dir, 0, -10, 0, true, _v2);
      this.pos.lerp(altarPos, clamp(dt * 3.5, 0, 1));
      snapPosToTythonWalkable(this.pos);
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
        const aim = _v3.copy(p.pos).addScaledVector(_vUp, 1.15).sub(handPos).normalize();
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
    } else if (this.hitFlashT > 0 || this.staggerT > 0 || this.guardBrokenT > 0) {
      pose = 'hit';
      this.attackTelegraph = null;
      syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, t);
    } else if (!p.dead && p.mode === 'foot') {
      if (this.attackState === 'leap_up') {
        const leapDur = 0.92;
        this.attackT += dt;
        const u = clamp(this.attackT / leapDur, 0, 1);
        const timeToImpact = Math.max(0, leapDur - this.attackT);
        this.pos.lerpVectors(this.leapStart, this.leapTarget, u);
        snapPosToTythonWalkable(this.pos, Math.sin(u * Math.PI) * 6.8);
        this.attackTelegraph = {
          glint: 'red',
          progress: u,
          timeToImpact,
          parryWindow: false,
          perfectWindow: timeToImpact <= 0.24,
          unblockable: true,
        };
        syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, 'red', u, t);
        pose = 'leap';
        if (u >= 1) {
          this.attackState = 'leap_slam';
          this.attackT = 0;
          this.attackTelegraph = null;
          syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, t);
          snapPosToTythonWalkable(this.pos);
          this.leapShockT = 1.0;
          this.leapShockRing.visible = true;
          this.game.fx.burst(this.pos.clone().addScaledVector(_vUp, 0.5), 0xff2440, 48, 12, { life: 0.5 });
          this.game.audio.spaceExplosion(0.65, this.pos);
          this.game.cam.shake(0.45);
          if (flatDist < 4.8) {
            p.resolveIncomingStrike(this.pos, 20, 'red', this);
          }
        }
      } else if (this.attackState === 'leap_slam') {
        this.attackT += dt;
        pose = 'attack_top';
        if (this.attackT >= 0.52) {
          this.attackState = 'idle';
          this.actionCD = 0.85;
        }
      } else if (this.attackState === 'idle') {
        syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, t);
        this.leapCD -= dt;
        this.strafeTimer -= dt;
        if (this.strafeTimer <= 0) {
          this.strafeTimer = 1.2 + Math.random() * 1.1;
          this.strafeDir = -this.strafeDir;
        }

        const dirToP = _v2.copy(_vTang).divideScalar(Math.max(0.1, flatDist));
        const strafeV = _v3.crossVectors(_vUp, dirToP).normalize();

        // Agile Force Leap slam when mid-range in Phase 1 or Phase 3
        if (this.leapCD <= 0 && flatDist > 7.5 && flatDist < 22) {
          this.leapCD = this.bossPhase === 3 ? 6.2 : 8.0;
          this.attackState = 'leap_up';
          this.attackT = 0;
          this.leapStart.copy(this.pos);
          this.leapTarget.copy(p.pos).addScaledVector(dirToP, -2.2);
          snapPosToTythonWalkable(this.leapTarget);
          this.game.audio.unblockableGlint(this.pos);
          pose = 'leap';
        } else if (flatDist > 3.2) {
          const spd = this.bossPhase === 3 ? 5.6 : 4.8;
          this.pos.addScaledVector(dirToP, spd * dt);
          this.pos.addScaledVector(strafeV, this.strafeDir * 0.42 * spd * dt);
          snapPosToTythonWalkable(this.pos);
          pose = 'walk';
        } else {
          this.pos.addScaledVector(strafeV, this.strafeDir * 1.9 * dt);
          snapPosToTythonWalkable(this.pos);
          pose = 'walk';
          this.actionCD -= dt;
          if (this.actionCD <= 0) {
            const poses: ('top' | 'left' | 'right')[] = ['top', 'left', 'right'];
            this.attackPoseKind = poses[Math.floor(Math.random() * 3)];
            this.comboRemaining = this.bossPhase === 3 ? 2 : 1;
            this.attackUnblockable = this.bossPhase === 3 ? Math.random() < 0.48 : Math.random() < 0.25;
            this.glintSoundPlayed = false;
            this.attackState = 'windup';
            this.attackT = 0;
            this.strikeApplied = false;
          }
        }
      } else if (this.attackState === 'windup') {
        const windDur = this.attackUnblockable ? 0.88 : this.bossPhase === 3 ? 0.64 : 0.72;
        this.attackT += dt;
        const prog = clamp(this.attackT / windDur, 0, 1);
        const timeToImpact = Math.max(0, windDur - this.attackT);
        const glint: 'blue' | 'red' = this.attackUnblockable ? 'red' : 'blue';

        if (!this.glintSoundPlayed && prog > 0.08) {
          this.glintSoundPlayed = true;
          if (glint === 'red') this.game.audio.unblockableGlint(this.pos);
          else this.game.audio.parryGlint(this.pos);
        }

        this.attackTelegraph = {
          glint,
          progress: prog,
          timeToImpact,
          parryWindow: glint === 'blue' && timeToImpact <= 0.32,
          perfectWindow: glint === 'red' ? timeToImpact <= 0.22 : timeToImpact <= 0.15,
          unblockable: glint === 'red',
        };
        syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, glint, prog, t);
        pose = this.attackPoseKind === 'top' ? 'attack_top' : this.attackPoseKind === 'left' ? 'attack_left' : 'attack_right';
        if (this.attackT >= windDur) {
          this.attackState = 'strike';
          this.attackT = 0;
        }
      } else if (this.attackState === 'strike') {
        this.attackT += dt;
        syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, t);
        pose = this.attackPoseKind === 'top' ? 'attack_top' : this.attackPoseKind === 'left' ? 'attack_left' : 'attack_right';
        if (!this.strikeApplied && this.attackT >= 0.08) {
          this.strikeApplied = true;
          this.attackTelegraph = null;
          this.game.audio.swing(this.attackUnblockable ? 0.72 : 1.05);
          if (flatDist < 4.1) {
            const dmg = this.attackUnblockable ? 24 : this.bossPhase === 3 ? 17 : 14;
            const glint: 'blue' | 'red' = this.attackUnblockable ? 'red' : 'blue';
            const res = p.resolveIncomingStrike(this.pos, dmg, glint, this);
            if (res === 'perfect_parry') {
              this.applyStaggerDamage(999, p.pos, true);
              this.comboRemaining = 0;
            } else if (res === 'parry') {
              if (!this.applyStaggerDamage(55, p.pos, true)) this.stagger(1.55);
              this.comboRemaining = 0;
            } else if (res === 'perfect_dodge') {
              this.stagger(1.0);
              this.comboRemaining = 0;
            } else if (res === 'block') {
              this.game.audio.clash(this.pos);
            }
          }
        }
        if (this.attackT >= 0.38) {
          if (this.comboRemaining > 0 && flatDist < 4.6) {
            this.comboRemaining--;
            const poses: ('top' | 'left' | 'right')[] = ['top', 'left', 'right'];
            this.attackPoseKind = poses[Math.floor(Math.random() * 3)];
            this.attackUnblockable = this.bossPhase === 3 && this.comboRemaining === 0 && Math.random() < 0.6;
            this.glintSoundPlayed = false;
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
        syncEnemyGlintSprites(this.blueGlintSpr, this.redGlintSpr, null, 0, t);
        pose = 'parry';
        if (this.attackT >= 0.54) {
          this.attackState = 'idle';
          this.actionCD = this.bossPhase === 3 ? 0.68 : 0.95;
        }
      }
    }

    alignGroupToSphere(this.group, TYTHON_SPHERE_CENTER, this.pos, this.yaw);
    let bPhase: 'windup' | 'strike' | 'recover' | null = null;
    let bProg = 0;
    if (this.attackState === 'windup') {
      const wDur = this.attackUnblockable ? 0.88 : this.bossPhase === 3 ? 0.64 : 0.72;
      bPhase = 'windup';
      bProg = clamp(this.attackT / Math.max(0.01, wDur), 0, 1);
    } else if (this.attackState === 'strike' || this.attackState === 'leap_slam') {
      bPhase = 'strike';
      bProg = clamp(this.attackT / (this.attackState === 'leap_slam' ? 0.52 : 0.38), 0, 1);
    } else if (this.attackState === 'recover') {
      bPhase = 'recover';
      bProg = clamp(this.attackT / 0.54, 0, 1);
    }
    this.skin.syncPose(t, pose, dt, {
      attackPhase: bPhase,
      attackProgress: bProg,
      moveSpeed01: pose === 'walk' ? 0.85 : 0,
    });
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
  vwingMesh: THREE.Object3D;
  tieMesh: THREE.Object3D;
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

interface TythonSpaceport {
  id: string;
  name: string;
  pos: THREE.Vector3;
  liberated: boolean;
  units: TythonGroundUnit[];
  impBanner: THREE.Mesh;
  rebBanner: THREE.Mesh;
  beaconBeam: THREE.Mesh;
  parkedVwingGroup: THREE.Group;
  parkedTieGroup: THREE.Group;
  gozanti: THREE.Object3D | null;
  gozantiAngle: number;
}

export interface TythonPoiMarker {
  id: string;
  name: string;
  shortLabel: string;
  pos: THREE.Vector3;
  radius: number;
  kind: 'temple' | 'base' | 'town' | 'spaceport' | 'landmark' | 'moon';
}

const DAY_CYCLE_SEC = 660; // ~11 real minutes per full orbital sun revolution
const _sunColorDay = new THREE.Color(0xfff1d6);
const _sunColorDusk = new THREE.Color(0xff7e3a);
const _sunColorNight = new THREE.Color(0x6b8ec6);
const _skyDay = new THREE.Color(0x5d94c8);
const _skyDusk = new THREE.Color(0xb8523e);
const _skyNight = new THREE.Color(0x0c162c);
const _fogDay = new THREE.Color(0x6e9bc2);
const _fogDusk = new THREE.Color(0xc96d4a);
const _fogNight = new THREE.Color(0x111d36);
const _spaceBlack = new THREE.Color(0x02040a);

/**
 * Explorable Whills Planet "Tython" (Act III of Escape the Order):
 * - 2400m x 2400m continent with forests, canyons, mountains, coastal cliffs, and realistic animated wind-wake water
 * - Mace's Cliffside Home + Fallen-Order Saber Workbench + 8-tier Growing Rebel Base with timeline starfighter unlocks
 * - 3 Sacred Temples (First Temple B1 Arm + Samurai-Jedi + Chiss Inquisitor Parry Tutorial, Sith Temple Thrawn Hologram, Whills Sanctuary Pillar Puzzle)
 * - 3 Liberatable Imperial-Occupied Towns, 2.2 km Podrace Circuit, Wildlife (birds & stags), Ground-Safe 4-Ship TIE Patrols
 * - Stormy Western Cliffs AT-AT Boss (Phase 1 Knee Actuator Counter-Strike -> Phase 2 Force-Unleashed Force Grab Sideways Topple)
 */
/** Build a multi-part sculpted Je'daii stone gateway with plinths, fluted columns, capitals, tapered voussoir arch & bronze crest. */
function buildSculptedStoneArch(
  stoneMat: THREE.Material,
  accentMat: THREE.Material,
  trimMat: THREE.Material,
  spanRadius: number,
  tubeRadius: number,
  keystoneGlowMat?: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const legH = Math.max(1.2, spanRadius * 0.22);
  // Left & right stepped foundation pedestals + fluted vertical piers
  for (const side of [-1, 1]) {
    const px = side * spanRadius;
    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(tubeRadius * 1.45, tubeRadius * 1.7, legH * 0.45, 8),
      accentMat,
    );
    plinth.position.set(px, legH * 0.225, 0);
    const pier = new THREE.Mesh(
      new THREE.CylinderGeometry(tubeRadius * 1.04, tubeRadius * 1.18, legH, 10),
      stoneMat,
    );
    pier.position.set(px, legH * 0.6, 0);
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(tubeRadius * 1.32, tubeRadius * 1.14, legH * 0.26, 8),
      trimMat,
    );
    collar.position.set(px, legH * 1.12, 0);
    g.add(plinth, pier, collar);
  }
  // Articulated tapered voussoir arch segments with bronze binding ribs
  const segCount = 9;
  const springY = legH * 1.15;
  const segGeo = new THREE.BoxGeometry(tubeRadius * 2.05, (Math.PI * spanRadius) / segCount + tubeRadius * 0.28, tubeRadius * 2.2);
  const ribGeo = new THREE.BoxGeometry(tubeRadius * 2.24, tubeRadius * 0.22, tubeRadius * 2.38);
  for (let i = 0; i < segCount; i++) {
    const t = (i + 0.5) / segCount;
    const ang = t * Math.PI;
    const isKeystone = i === Math.floor(segCount / 2);
    const vx = Math.cos(ang) * spanRadius;
    const vy = springY + Math.sin(ang) * spanRadius;
    const blk = new THREE.Mesh(segGeo, isKeystone ? accentMat : stoneMat);
    blk.position.set(vx, vy, 0);
    blk.rotation.z = ang;
    if (isKeystone) blk.scale.set(1.22, 1.18, 1.18);
    g.add(blk);
    if (i > 0 && (i === 2 || i === 4 || i === 5 || i === 7)) {
      const bandAng = (i / segCount) * Math.PI;
      const rib = new THREE.Mesh(ribGeo, trimMat);
      rib.position.set(Math.cos(bandAng) * spanRadius, springY + Math.sin(bandAng) * spanRadius, 0);
      rib.rotation.z = bandAng;
      g.add(rib);
    }
  }
  if (keystoneGlowMat) {
    const crest = new THREE.Mesh(new THREE.OctahedronGeometry(tubeRadius * 0.58, 0), keystoneGlowMat);
    crest.scale.set(0.75, 1.45, 0.75);
    crest.position.set(0, springY + spanRadius + tubeRadius * 1.25, 0);
    g.add(crest);
  }
  return g;
}

/** Build a multi-shard faceted Kyber crystal cluster parented onto the main rotatable crystal mesh. */
function buildKyberClusterMesh(
  mainRadius: number,
  heightScale: number,
  mat: THREE.MeshStandardMaterial,
): THREE.Mesh {
  const mainGeo = new THREE.CylinderGeometry(mainRadius * 0.14, mainRadius * 0.78, mainRadius * heightScale * 1.55, 6);
  mainGeo.translate(0, mainRadius * heightScale * 0.25, 0);
  const capGeo = new THREE.ConeGeometry(mainRadius * 0.78, mainRadius * heightScale * 0.55, 6);
  capGeo.rotateX(Math.PI);
  capGeo.translate(0, -mainRadius * heightScale * 0.78, 0);
  const mainMesh = new THREE.Mesh(mainGeo, mat);
  const lowerTip = new THREE.Mesh(capGeo, mat);
  mainMesh.add(lowerTip);

  for (let s = 0; s < 4; s++) {
    const ang = (s / 4) * Math.PI * 2 + 0.35;
    const sc = 0.42 + (s % 2) * 0.14;
    const sub = new THREE.Mesh(
      new THREE.CylinderGeometry(mainRadius * 0.08, mainRadius * 0.45, mainRadius * heightScale * 1.05, 5),
      mat,
    );
    sub.position.set(Math.cos(ang) * mainRadius * 0.56, -mainRadius * heightScale * 0.18, Math.sin(ang) * mainRadius * 0.56);
    sub.rotation.z = -Math.cos(ang) * 0.38;
    sub.rotation.x = Math.sin(ang) * 0.38;
    sub.scale.setScalar(sc);
    mainMesh.add(sub);
  }
  return mainMesh;
}

const _tythonDaisMaterials = new Map<string, THREE.MeshStandardMaterial>();
function getForceMandalaTopMaterial(colorHex: number, roughness = 0.72, metalness = 0.16, fog = true): THREE.MeshStandardMaterial {
  const key = `${colorHex.toString(16)}:${roughness}:${metalness}:${fog ? 1 : 0}`;
  let m = _tythonDaisMaterials.get(key);
  if (!m) {
    m = createPbrMaterial('forceMandalaPaving', {
      color: colorHex,
      roughness,
      metalness,
      normalScale: 0.75,
      fog,
    });
    _tythonDaisMaterials.set(key, m);
  }
  return m;
}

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
  private fish: TythonFishSchools | null = null;

  // Rebel Base growing tiers & unlocked playable starfighters
  private baseTierGroups: THREE.Group[] = [];
  private baseShips: { tier: number; variant: ShipVariant; ship: Ship; padPos: THREE.Vector3; padDir: THREE.Vector3; yaw: number }[] = [];
  private workbenchHolocrystal!: THREE.Mesh;

  // First Temple: Slumped B1 Droid + Chiss Inquisitors Ambush + Ghost of Tsushima Stance/Glint Tutorial
  private b1SalvageProp: DroidEnemySkin | null = null;
  private b1SalvageBeacon!: THREE.Mesh;
  private firstTempleStage: 'salvage' | 'tutorial' | 'duel' | 'done' = 'salvage';
  private tutorialDeflects = 0;
  private tutorialParries = 0;
  private eleventhSister: TythonGroundUnit | null = null;
  private twelfthBrother: TythonGroundUnit | null = null;
  private firstTempleScouts: TythonGroundUnit[] = [];

  // Ancient Sith Temple: Thrawn Hologram Fakeout + Sith Inquisitor Ambush
  private thrawnHolo: ThrawnSkin | null = null;
  private sithConduits: { bolt: GlowingBolt; pts: Float32Array; a: THREE.Vector3; b: THREE.Vector3 }[] = [];
  private sithGuards: TythonGroundUnit[] = [];
  private sithHoloTriggered = false;
  private sithAmbushNotified = false;
  private sithGuardsClearedNotified = false;

  // Whills Sanctuary Temple: Force Push 3 Resonance Pillars
  private whillsPillars: WhillsPillar[] = [];
  private whillsOrbs: { mesh: THREE.Object3D; angle: number; rad: number; height: number }[] = [];
  private whillsBeams: { bolt: GlowingBolt; pts: Float32Array }[] = [];
  private whillsDialogueOpened = false;
  private whillsTrialNotified = false;

  // Spherical-tangent cylinder obstacle colliders (temple pillars, home walls, workbench, spaceport towers)
  private sphericalObstacles: SphericalObstacle[] = [];

  // 5 Liberatable Towns & 3 Liberatable Imperial Spaceports
  private towns: TythonTown[] = [];
  private spaceports: TythonSpaceport[] = [];

  // Camera-centered high-detail curved inner terrain patch (720m x 720m, time-sliced snaps at >= 92m arc threshold)
  private innerTerrainMesh: THREE.Mesh | null = null;
  private innerTerrainSegs = 56;
  private innerTerrainSize = 720;
  private innerPatchBodyId: 'tython' | 'ashla' | null = null;
  private innerPatchDir = new THREE.Vector3(0, 1, 0);
  private innerPatchSnapped = false;
  private innerElevGrid: Float32Array | null = null;
  private innerStagePos: Float32Array | null = null;
  private innerStageNrm: Float32Array | null = null;
  private innerStageCol: Float32Array | null = null;
  private innerStageAo: Float32Array | null = null;
  private innerBuildActive = false;
  private innerBuildRow = 0;
  private innerBuildPhase: 0 | 1 = 0;
  private innerBuildDir = new THREE.Vector3(0, 1, 0);
  private innerBuildEast = new THREE.Vector3(1, 0, 0);
  private innerBuildNorth = new THREE.Vector3(0, 0, -1);
  private innerBuildAlt = 0;
  private podraceVisSynced: boolean | null = null;
  private sphericalFoliage: TythonSphericalFoliage | null = null;
  private foliageClearings: { dir: THREE.Vector3; radiusM: number }[] = [];

  // Dynamic Orbiting Sun + Unified Spherical Planet Tython + Spherical Cloud Deck + Rayleigh Atmosphere + Spherical Moon Ashla
  private sunPhase = Math.PI * 0.36; // Start in warm mid-morning daylight
  private sunDir = new THREE.Vector3(0.45, 0.72, -0.52).normalize();
  private ashlaMoonGroup: THREE.Group | null = null;
  private ashlaObeliskCrystal: THREE.Mesh | null = null;
  private cloudDeckSphere: THREE.Mesh | null = null;
  private atmosphereShell: THREE.Mesh | null = null;
  private monolithGroup: THREE.Group | null = null;
  private whillsGroup: THREE.Group | null = null;
  private firstTempleGroup: THREE.Group | null = null;
  private sithTempleGroup: THREE.Group | null = null;
  private seeingStoneGroup: THREE.Group | null = null;

  // Iconic Seeing Stone Summit visuals & Force resonance feedback
  private seeingStoneBeam: THREE.Mesh | null = null;
  private seeingStoneRings: THREE.Mesh[] = [];
  private seeingStoneOnDais = false;
  private seeingStoneChimeCD = 0;

  // Extra POI animated landmarks (Lighthouse beam, Relay dish) & Tython Orbital Capital Fleets
  private lighthouseBeamPivot: THREE.Group | null = null;
  private relayDishPivot: THREE.Group | null = null;
  private orbitalCwGroup: THREE.Group | null = null;
  private orbitalGcwGroup: THREE.Group | null = null;
  private orbitalCapitals: {
    group: THREE.Group;
    era: 'cw' | 'gcw';
    faction: 'alliance' | 'empire';
    name: string;
    orbitR: number;
    latRad: number;
    lonRad: number;
    speed: number;
    yawOffset: number;
  }[] = [];
  private orbitalSalvoCD = 0.9;

  // Immediate-access Base Podracer & Speeder Bike parked right near Mace's Home & Rebel Base
  private basePodracer: Podracer | null = null;
  private baseSpeederBike: SpeederBike | null = null;

  // POI discovery toasts & radar/compass markers
  private discoveredPois = new Set<string>();
  private poiMarkers: TythonPoiMarker[] = [];

  // All ground combat units registered into game.enemies.ground
  private allUnits: TythonAgent[] = [];

  // AOTC Phase I Clone Honor Guards (Tython Rebel Base tier >= 2 & Monolith summit approach)
  private cloneGuards: { skin: CloneP1AotcSkin; baseYaw: number; anchorPos: THREE.Vector3 }[] = [];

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

  // Tython Podrace Circuit (3-Lap Race vs 3 AI Rival Podracers)
  private tythonPodracer: Podracer | null = null;
  private podraceGateMeshes: { pos: THREE.Vector3; ring: THREE.Mesh; mat: THREE.MeshBasicMaterial }[] = [];
  private podracePadMeshes: THREE.Mesh[] = [];
  private podraceRivals: { name: string; mesh: THREE.Group; t: number; lap: number; speed: number; latOff: number }[] = [];
  private podraceActive = false;
  private podraceGateIdx = 0;
  private podraceLap = 0;
  private readonly podraceTotalLaps = 3;
  private podraceTime = 0;
  private boostPads: THREE.Vector3[] = [];

  // Stormy Coastal Cliff AT-AT Boss
  private atatGroup = new THREE.Group();
  private atatPivot = new THREE.Group();
  private atatRig: AtAtRigController | null = null;
  private atatWalkPhase = 0;
  private atatState: 'dormant' | 'phase1_combat' | 'phase2_grab' | 'toppling' | 'defeated' = 'dormant';
  private atatPos = new THREE.Vector3();
  private atatYaw = Math.PI * 0.48;
  private atatKneeHp = 100;
  private atatFireCD = 2.0;
  private atatStrugglePct = 0; // 0..100
  private atatToppleT = 0;
  private atatExplTimer = 0;
  private atatKneeBeaconL!: THREE.Object3D;
  private atatKneeBeaconR!: THREE.Object3D;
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
    const mob = this.game.isMobileGraphics || this.game.input.isMobile;
    const ultraLow = this.game.isUltraLowGraphics;
    const base = assetUrl('assets/fotg/');
    if (ultraLow) {
      await preloadFotgForMap('tython', true, ['eta2_mace']).catch(() => {});
      await preloadAct3CharSources(true).catch(() => {});
      return;
    }
    if (mob) {
      await preloadFotgForMap('tython', true, ['eta2_mace']).catch(() => {});
      await preloadAct3CharSources(true).catch(() => {});
      await preloadAct4CharSources(true).catch(() => {});
      await loadFotgModel('sentinel_shuttle', true, base).catch(() => {});
      await loadFotgModel('gozanti', true, base).catch(() => {});
      await loadFotgModel('atpt', true, base).catch(() => {});
      await loadPodracerModel('sebulba', true).catch(() => {});
      await loadPodracerModel('teemto', true).catch(() => {});
      await loadPodracerModel('bumpy', true).catch(() => {});
      await preloadEnvKitsForMap('tython', true, false).catch(() => {});
      return;
    }
    const tasks: Promise<unknown>[] = [
      preloadAct3CharSources(false),
      preloadAct4CharSources(false),
      loadFotgModel('sentinel_shuttle', false, base).catch(() => {}),
      loadFotgModel('gozanti', false, base).catch(() => {}),
      loadFotgModel('atpt', false, base).catch(() => {}),
      loadPodracerModel('sebulba', false).catch(() => {}),
      loadPodracerModel('teemto', false).catch(() => {}),
      loadPodracerModel('bumpy', false).catch(() => {}),
      preloadFotgForMap('tython', false).catch(() => {}),
      preloadEnvKitsForMap('tython', false, false).catch(() => {}),
    ];
    await Promise.all(tasks);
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

  /** Clone Wars (V-Wings, Clone/Droid garrisons) shifts to Galactic Civil War (TIEs, Scouts, Gozantis) after Sith Temple. */
  private isGcwEra(): boolean {
    return (
      this.freeRoamMode ||
      this.progress.sithTempleDone ||
      this.progress.whillsTempleDone ||
      this.progress.atatDefeated
    );
  }

  private syncEraVisuals(): void {
    const gcw = this.isGcwEra();
    for (const pat of this.tieUnits) {
      pat.vwingMesh.visible = !gcw;
      pat.tieMesh.visible = gcw;
    }
    for (const sp of this.spaceports) {
      sp.parkedVwingGroup.visible = !gcw;
      sp.parkedTieGroup.visible = gcw;
      if (sp.gozanti) sp.gozanti.visible = gcw && !sp.liberated;
    }
    for (const u of this.allUnits) {
      u.setGcwEra?.(gcw);
    }
    if (this.orbitalCwGroup) this.orbitalCwGroup.visible = !gcw;
    if (this.orbitalGcwGroup) this.orbitalGcwGroup.visible = gcw;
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
    // Strictly opt-in spherical gravity & locomotion for Planet Tython + Moon Ashla!
    this.game.activeSphericalBodies = [...TYTHON_SPHERICAL_BODIES];

    // Apply saved or checkpoint-derived Tython progress (safely pad legacy arrays to 5 towns & 3 spaceports)
    const savedTowns = savedProgress?.townsLiberated ? [...savedProgress.townsLiberated] : [];
    while (savedTowns.length < TYTHON_TOWN_SPECS.length) savedTowns.push(false);
    const savedPorts = savedProgress?.spaceportsLiberated ? [...savedProgress.spaceportsLiberated] : [];
    while (savedPorts.length < TYTHON_SPACEPORT_SPECS.length) savedPorts.push(false);
    this.progress = savedProgress
      ? { ...defaultTythonProgress(), ...savedProgress, townsLiberated: savedTowns, spaceportsLiberated: savedPorts }
      : defaultTythonProgress();
    this.discoveredPois.clear();
    this.discoveredPois.add('rebel_base');
    this.innerPatchSnapped = false;
    this.innerPatchBodyId = null;
    this.innerBuildActive = false;
    this.innerBuildRow = 0;
    this.innerBuildPhase = 0;
    this.podraceVisSynced = null;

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
        maceSkin.setMissingLeftArm(true);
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

    // Register all Tython ground units into game.enemies.ground for native Stance / Glint / Force combat!
    this.game.enemies.setCustomGroundEnemies(this.allUnits);
    this.game.player.setSphericalObstacles(this.sphericalObstacles);

    // Show Tython Rebel Base ships (only unlocked tiers visible; on arrival only Purple Eta-2) & Podracer
    this.podraceActive = false;
    this.syncPodraceCircuitVisibility();
    for (const s of this.game.ships) s.group.visible = false;
    for (const hv of this.game.hovers) {
      hv.group.visible = hv === this.tythonPodracer || hv === this.basePodracer || hv === this.baseSpeederBike;
    }
    if (this.tythonPodracer) {
      const nextGatePos = surfacePos(TYTHON_SPHERE_BODY, TYTHON_PODRACE_SPHERE_DIRS[1]);
      const startPos = surfacePos(TYTHON_SPHERE_BODY, TYTHON_PODRACE_SPHERE_DIRS[0]);
      const startYaw = sphereTangentYaw(TYTHON_PODRACE_SPHERE_DIRS[0], _v1.subVectors(nextGatePos, startPos));
      this.tythonPodracer.resetOnSphere(TYTHON_SPHERE_BODY, TYTHON_PODRACE_SPHERE_DIRS[0], startYaw);
      this.tythonPodracer.group.visible = true;
    }
    if (this.basePodracer) {
      const bpDir = offsetDirOnSphere(TYTHON_SPHERE_BODY, POI_REBEL_BASE.dir, -42, 24, new THREE.Vector3());
      this.basePodracer.resetOnSphere(TYTHON_SPHERE_BODY, bpDir, Math.PI * 0.85);
    }
    if (this.baseSpeederBike) {
      const sbDir = offsetDirOnSphere(TYTHON_SPHERE_BODY, POI_REBEL_BASE.dir, 38, 18, new THREE.Vector3());
      this.baseSpeederBike.resetOnSphere(TYTHON_SPHERE_BODY, sbDir, Math.PI * 1.12);
    }
    this.syncRebelBaseTiers();

    // Position player according to startCp on the 3D spherical planet
    const p = this.game.player;
    this.game.forceFoot();
    if (startCp === 10) {
      // Act IV: Spawn right at the Far-Side Monolith Summit Sanctuary Approach overlooking the obsidian ritual arena!
      p.placeOnSphere(TYTHON_SPHERE_BODY, TYTHON_MONOLITH_APPROACH_DIR, Math.PI, 0.2);
      p.respawnPoint.copy(p.pos);
      p.avatar.setSaberOn(true, this.game.audio, p.pos);
    } else if (startCp === 8 && !this.progress.atatDefeated) {
      // Direct drop to Stormy Western Cliffs AT-AT Boss!
      const dropDir = offsetDirOnSphere(TYTHON_SPHERE_BODY, POI_ATAT_CLIFF.dir, 42, 18, new THREE.Vector3());
      p.placeOnSphere(TYTHON_SPHERE_BODY, dropDir, -Math.PI * 0.55, 0.2);
      p.respawnPoint.copy(p.pos);
      this.startAtAtBossEncounter();
    } else {
      // Spawn on the unobstructed Sanctuary Southern Courtyard Terrace overlooking the WBW banners,
      // weathered Sanctuary pavilion & fleet pads, granite highlands, and orbital sky vista.
      const spawnDir = offsetDirOnSphere(TYTHON_SPHERE_BODY, POI_REBEL_BASE.dir, 0, 34, new THREE.Vector3());
      p.placeOnSphere(TYTHON_SPHERE_BODY, spawnDir, Math.PI * 0.96, 0.2);
      p.respawnPoint.copy(p.pos);
      this.game.cam.pitch = 0.14;
    }
    this.updateInnerTerrain(p.pos);
  }

  exit(): void {
    this.active = false;
    this.freeRoamMode = false;
    this.group.visible = false;
    // Clear opt-in spherical bodies so all non-Tython modes remain 100% flat-Y unchanged!
    this.game.activeSphericalBodies = [];
    this.game.player.clearSphericalObstacles();
    this.podraceActive = false;
    this.syncPodraceCircuitVisibility();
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
    if (this.basePodracer) {
      if (this.basePodracer.occupied) this.game.forceFoot();
      this.basePodracer.group.visible = false;
    }
    if (this.baseSpeederBike) {
      if (this.baseSpeederBike.occupied) this.game.forceFoot();
      this.baseSpeederBike.group.visible = false;
    }
  }

  applyAtmosphereOverrides(): void {
    const sc = this.game.scene;
    const sun = this.game.world?.sun;
    const hemi = this.game.world?.hemi;
    const fp = this.game.focusPos();
    const camPos = this.game.camera.position;
    const dom = resolveDominantSphericalBody(camPos, TYTHON_SPHERICAL_BODIES, _domRes);
    const camUp = dom ? dom.up : _up;
    const onAshla = dom?.body.id === 'ashla';
    const radialAlt = dom ? Math.max(0, dom.alt) : Math.max(0, camPos.y);
    // Moon Ashla is vacuum-crisp starry space; Tython transitions seamlessly from azure sky to black orbital space
    const spaceBlend = onAshla ? 1.0 : smoothstep(260, 880, radialAlt);

    // Dynamic orbiting sun day-night cycle (~11 min per full revolution, updating existing single sun light only!)
    const ang = this.sunPhase;
    const sunY = Math.sin(ang) * 0.86;
    const sunHor = Math.sqrt(Math.max(0.02, 1 - sunY * sunY));
    this.sunDir.set(Math.cos(ang) * sunHor * 0.85, sunY, Math.sin(ang * 0.5 + 0.6) * sunHor * 0.52).normalize();
    // True local sun elevation relative to player's position on the 3D sphere!
    const localSunElev = this.sunDir.dot(camUp);
    const dayAmt = smoothstep(-0.14, 0.24, localSunElev);
    const duskAmt = Math.exp(-Math.pow((localSunElev - 0.03) / 0.16, 2));
    const nightAmt = 1 - dayAmt;

    // Orbiting sun light position is updated once per frame after visuals via syncSunAfterVisuals() (snapped & inside frustum!)

    const monoDist = fp.distanceTo(TYTHON_MONOLITH_POS);
    const monoBlend =
      this.act4Stage === 'monolith_epilogue'
        ? 1
        : this.isAct4Active()
          ? 1
          : !this.progress.act4Completed && monoDist < 180
            ? (1 - smoothstep(55, 180, monoDist)) * (1 - spaceBlend)
            : 0;

    if (this.act4Stage === 'monolith_epilogue') {
      const endKind = this.progress.act4Ending ?? 'light';
      const skyHex = endKind === 'dark' ? 0x260c28 : endKind === 'passive' ? 0x4e667c : 0x3b7ab8;
      const fogHex = endKind === 'dark' ? 0x321034 : endKind === 'passive' ? 0x6c8296 : 0x5696cc;
      const sunHex = endKind === 'dark' ? 0xff7088 : endKind === 'passive' ? 0xe8f4ff : 0xffeeb8;
      if (!sc.background || !(sc.background as THREE.Color).isColor) sc.background = new THREE.Color(skyHex);
      else (sc.background as THREE.Color).setHex(skyHex);
      this.game.setSceneFog(fogHex, 0.00055);
      if (sun) {
        sun.color.setHex(sunHex);
        sun.intensity = 1.92;
      }
      if (hemi) {
        hemi.color.setHex(endKind === 'dark' ? 0xb85288 : 0x9cd8ff);
        hemi.groundColor.setHex(0x282634);
        hemi.intensity = 0.72;
      }
      _tySkyCol.setHex(skyHex);
      _tyFogCol.setHex(fogHex);
      _tySunCol.setHex(sunHex);
      this.syncSkyVisuals(_tySkyCol, _tyFogCol, endKind === 'dark' ? 0.6 : 0.1, endKind === 'dark' ? 1 : 0, 0, _tySunCol, sun ? sun.color : undefined, 0, 0);
      return;
    }

    const stormAmt = this.getDesiredRainLevel() * (1 - spaceBlend);

    // Day-Night Sky & Fog Palette (zero per-frame allocations!)
    _tySkyCol.copy(_skyNight).lerp(_skyDay, dayAmt).lerp(_skyDusk, duskAmt * 0.72);
    _tyFogCol.copy(_fogNight).lerp(_fogDay, dayAmt).lerp(_fogDusk, duskAmt * 0.78);
    _tyTmpCol.setHex(0x1b2434);
    _tySkyCol.lerp(_tyTmpCol, stormAmt);
    _tyTmpCol.setHex(0x1f2836);
    _tyFogCol.lerp(_tyTmpCol, stormAmt);
    if (monoBlend > 0.01) {
      _tyTmpCol.setHex(0x18091e);
      _tySkyCol.lerp(_tyTmpCol, monoBlend * 0.92);
      _tyTmpCol.setHex(0x280d28);
      _tyFogCol.lerp(_tyTmpCol, monoBlend * 0.92);
    }
    const flash = Math.max(this.atatLightningFlash, this.monolithLightningFlash) * (1 - spaceBlend);
    _tyFlashCol.setHex(monoBlend > 0.4 ? 0xff98aa : 0xcce8ff);
    if (flash > 0.02) {
      _tySkyCol.lerp(_tyFlashCol, flash * 0.55);
    }
    // Seamless ascent to deep cobalt -> crisp star-filled outer space black
    _tyBgCol.copy(_tySkyCol).lerp(_spaceBlack, spaceBlend);
    if (!sc.background || !(sc.background as THREE.Color).isColor) sc.background = _tyBgCol.clone();
    else (sc.background as THREE.Color).copy(_tyBgCol);

    const surfaceFog = lerp(lerp(0.00024, 0.00175, stormAmt), 0.0014, monoBlend);
    const fogDens = lerp(surfaceFog, 0.000008, spaceBlend);
    _tyTmpCol.copy(_tyFogCol).lerp(_spaceBlack, spaceBlend);
    this.game.setSceneFog(_tyTmpCol, fogDens);

    _tySunCol.copy(_sunColorNight).lerp(_sunColorDay, dayAmt).lerp(_sunColorDusk, duskAmt * 0.85);
    if (spaceBlend > 0.25) _tySunCol.lerp(_sunColorDay, spaceBlend);
    if (sun) {
      if (monoBlend > 0.5) sun.color.setHex(0xd488a8);
      else if (stormAmt > 0.45) sun.color.setHex(0x9ab4d4);
      else sun.color.copy(_tySunCol);
      const baseInt = lerp(0.45, 2.22, Math.max(dayAmt, spaceBlend * 0.95));
      sun.intensity = lerp(lerp(baseInt, 1.08, stormAmt), 1.18, monoBlend) + flash * 1.5;
    }
    if (hemi) {
      if (monoBlend > 0.5) hemi.color.setHex(0x924c88);
      else if (stormAmt > 0.45) hemi.color.setHex(0x5c7292);
      else {
        _tyTmpCol.setHex(0x8cc8ff);
        hemi.color.setHex(0x3a527a).lerp(_tyTmpCol, dayAmt);
      }
      hemi.groundColor.setHex(monoBlend > 0.5 ? 0x241020 : spaceBlend > 0.5 ? 0x161c28 : 0x2c3a26);
      hemi.intensity = lerp(lerp(lerp(0.42, 0.72, dayAmt), 0.54, stormAmt), 0.64, monoBlend) * (1 - spaceBlend * 0.45);
    }
    this.syncSkyVisuals(
      _tySkyCol,
      _tyFogCol,
      stormAmt,
      monoBlend,
      flash,
      _tyFlashCol,
      sun ? sun.color : _tySunCol,
      spaceBlend,
      nightAmt,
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
    spaceBlend = 0,
    nightAmt = 0,
  ): void {
    const zenith = _skyZen.copy(skyCol).multiplyScalar(0.72);
    const horizon = _skyHor.copy(fogCol).lerp(_skyWhite, 0.24 * (1 - storm) * (1 - nightAmt * 0.8));
    const dom = resolveDominantSphericalBody(this.game.camera.position, TYTHON_SPHERICAL_BODIES, _domRes);
    const camUp = dom ? dom.up : _up;
    this.sky?.setAtmosphere(zenith, horizon, storm, mono, flash, flashCol, this.sunDir, spaceBlend, nightAmt, camUp);
    const sh = this.visShared;
    if (sh) {
      sh.uSkyCol.value.copy(horizon);
      sh.uStorm.value = storm;
      sh.uSunDir.value.copy(this.sunDir);
      sh.uSpaceBlend.value = spaceBlend;
      sh.uCamUp.value.copy(camUp);
      if (sunCol) sh.uSunCol.value.copy(sunCol);
    }
  }

  // ---------------------------------------------------------------------------
  // World Construction (called once lazily)
  // ---------------------------------------------------------------------------
  private buildWorld(maceEta2: Ship | null): void {
    const isMob = this.game.isMobileGraphics || this.game.input.isMobile;
    const ultraLow = this.game.isUltraLowGraphics;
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
    this.buildSeeingStoneSummit();
    this.buildImperialTowns(isMob);
    this.buildImperialSpaceports(isMob);
    this.buildExtraPois(isMob);
    this.buildOrbitalMoonAndGlobe(isMob);
    this.buildOrbitalCapitalFleet(isMob);
    this.buildTiePatrols();
    this.buildPodraceCircuit();
    this.buildAtAtBossArena();
    this.buildWildlife();
    this.buildSphericalObstacles();
    this.initPoiRegistry();
  }

  private addSphereObstacle(
    anchorDir: THREE.Vector3,
    eastM: number,
    southM: number,
    radius: number,
    height: number,
    climbable = false,
    baseAlt = 0,
  ): void {
    const dir = offsetDirOnSphere(TYTHON_SPHERE_BODY, anchorDir, eastM, southM, new THREE.Vector3());
    this.sphericalObstacles.push({
      dir,
      bodyId: 'tython',
      radius,
      baseAlt,
      height,
      climbable,
    });
  }

  private buildSphericalObstacles(): void {
    this.sphericalObstacles = [];
    // Mace's Cliffside Home walls & Lightsaber Workbench plinth
    this.addSphereObstacle(POI_HOME.dir, -6.5, -2.0, 2.4, 5.0, false);
    this.addSphereObstacle(POI_HOME.dir, 6.5, -2.0, 2.4, 5.0, false);
    this.addSphereObstacle(POI_HOME.dir, 0, -7.2, 3.6, 5.0, false);
    this.addSphereObstacle(POI_HOME.dir, 5.5, 4.5, 1.35, 1.35, true);

    // Rebel Base Sanctuary pavilion columns
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      this.addSphereObstacle(POI_REBEL_BASE.dir, Math.cos(a) * 14, Math.sin(a) * 14, 1.15, 7.5, false);
    }

    // Kaleth First Jedi Temple colonnade pillars
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      this.addSphereObstacle(POI_FIRST_TEMPLE.dir, Math.cos(a) * 15.5, Math.sin(a) * 15.5, 1.25, 9.0, false);
    }

    // Ancient Sith Temple 4 obsidian corner obelisks & holotable pedestal
    for (let i = 0; i < 4; i++) {
      const sx = i < 2 ? -15 : 15;
      const sz = i % 2 === 0 ? -15 : 15;
      this.addSphereObstacle(POI_SITH_TEMPLE.dir, sx, sz, 2.7, 19.0, false);
    }
    this.addSphereObstacle(POI_SITH_TEMPLE.dir, 0, 0, 2.8, 1.5, true, 1.8);

    // Whills Sanctuary 3 resonance pillar bases & central Lorekeeper shrine
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
      this.addSphereObstacle(POI_WHILLS_TEMPLE.dir, Math.cos(a) * 13.5, Math.sin(a) * 13.5, 1.45, 5.5, false, 1.2);
    }
    this.addSphereObstacle(POI_WHILLS_TEMPLE.dir, 0, 0, 2.6, 2.0, true, 1.2);

    // Imperial Spaceport control towers & hangar pylons across all 3 spaceports
    for (const sp of POI_SPACEPORTS) {
      this.addSphereObstacle(sp.dir, -22, -16, 4.2, 24.0, false);
      this.addSphereObstacle(sp.dir, 22, -16, 4.2, 18.0, false);
      this.addSphereObstacle(sp.dir, 0, -28, 5.0, 20.0, false);
    }
  }

  private sphereVertexColor(dir: THREE.Vector3, elev: number, out: THREE.Color): void {
    const cSand = _tyTmpCol.setHex(0xc4b89e);
    const patchA = Math.sin(dir.x * 11.4 + dir.z * 9.8 + dir.y * 7.2) * 0.5 + 0.5;
    const patchB = Math.cos(dir.y * 16.5 - dir.x * 14.2 + dir.z * 11.1) * 0.5 + 0.5;

    if (elev < 2.8) {
      out.copy(cSand);
    } else if (elev < 18) {
      out.setHex(0xc4b89e).lerp(_tyFlashCol.setHex(0xa8a894), smoothstep(2.8, 12, elev));
      out.lerp(_tyFlashCol.setHex(0x969e8a), patchA * 0.25);
    } else if (elev < 68) {
      const elevMix = smoothstep(20, 54, elev);
      out.setHex(0xa8a894).lerp(_tyFlashCol.setHex(0x969e8a), elevMix * 0.65);
      out.lerp(_tyFlashCol.setHex(0xb09f88), smoothstep(0.35, 0.85, patchA) * 0.38);
      out.lerp(_tyFlashCol.setHex(0x8c8472), smoothstep(0.45, 0.90, patchB) * 0.24);
    } else if (elev < 96) {
      out.setHex(0x8c8472).lerp(_tyFlashCol.setHex(0xb09f88), smoothstep(66, 94, elev));
    } else {
      out.setHex(0xb09f88).lerp(_tyFlashCol.setHex(0xdce4ee), smoothstep(96, 134, elev));
    }

    const dx = dir.x;
    const dy = dir.y;
    const dz = dir.z;
    const baseDot = dx * POI_REBEL_BASE.dir.x + dy * POI_REBEL_BASE.dir.y + dz * POI_REBEL_BASE.dir.z;
    if (baseDot > BASE_TINT_MIN_DOT) {
      const baseArc = Math.sqrt(Math.max(0, 2 - 2 * baseDot)) * TYTHON_SPHERE_RADIUS;
      out.lerp(_tyFlashCol.setHex(0xb2a896), (1 - smoothstep(24, 76, baseArc)) * 0.55);
    }
    const seeDot = dx * POI_SEEING_STONE.dir.x + dy * POI_SEEING_STONE.dir.y + dz * POI_SEEING_STONE.dir.z;
    if (seeDot > SEE_TINT_MIN_DOT) {
      const seeArc = Math.sqrt(Math.max(0, 2 - 2 * seeDot)) * TYTHON_SPHERE_RADIUS;
      out.lerp(_tyFlashCol.setHex(0xbeb29c), (1 - smoothstep(40, 280, seeArc)) * 0.72);
    }
    const sithDot = dx * POI_SITH_TEMPLE.dir.x + dy * POI_SITH_TEMPLE.dir.y + dz * POI_SITH_TEMPLE.dir.z;
    if (sithDot > SITH_TINT_MIN_DOT) {
      const sithArc = Math.sqrt(Math.max(0, 2 - 2 * sithDot)) * TYTHON_SPHERE_RADIUS;
      out.lerp(_tyFlashCol.setHex(0x504952), (1 - smoothstep(55, 210, sithArc)) * 0.82);
    }
    const monoDot = dx * POI_MONOLITH.dir.x + dy * POI_MONOLITH.dir.y + dz * POI_MONOLITH.dir.z;
    if (monoDot > MONO_TINT_MIN_DOT) {
      const monoArc = Math.sqrt(Math.max(0, 2 - 2 * monoDot)) * TYTHON_SPHERE_RADIUS;
      out.lerp(_tyFlashCol.setHex(0x463d4e), (1 - smoothstep(60, 260, monoArc)) * 0.78);
    }
    const cliffDot = dx * POI_ATAT_CLIFF.dir.x + dy * POI_ATAT_CLIFF.dir.y + dz * POI_ATAT_CLIFF.dir.z;
    if (cliffDot > CLIFF_TINT_MIN_DOT) {
      const cliffArc = Math.sqrt(Math.max(0, 2 - 2 * cliffDot)) * TYTHON_SPHERE_RADIUS;
      out.lerp(_tyFlashCol.setHex(0x82888e), (1 - smoothstep(45, 160, cliffArc)) * 0.68);
    }
  }

  syncSunAfterVisuals(): void {
    if (!this.active) return;
    const fp = this.game.focusPos();
    this.game.positionFollowSun(fp, this.sunDir, 240);
  }

  syncCameraUniforms(cam: THREE.Camera): void {
    if (!this.active) return;
    if (this.visShared) this.visShared.uCam.value.copy(cam.position);
    if (this.cloudDeckSphere) {
      const mat = this.cloudDeckSphere.material as THREE.ShaderMaterial;
      const camR = cam.position.distanceTo(TYTHON_SPHERE_CENTER);
      const wantSide = camR < TYTHON_SPHERE_RADIUS + 260 ? THREE.BackSide : THREE.FrontSide;
      if (mat.side !== wantSide) mat.side = wantSide;
    }
  }

  private buildTerrainAndForests(isMobile: boolean): void {
    // Minimal heightfield for legacy shared uniform compatibility (all actual planet shaders use true 3D radial math)
    const field = buildTythonHeightField(32, tythonHeight, () => 1);
    const shared = createTythonSharedUniforms(field);
    shared.uTime = this.waterUniforms.uTime;
    shared.uPlanetCenter.value.copy(TYTHON_SPHERE_CENTER);
    shared.uPlanetRadius.value = TYTHON_SPHERE_RADIUS;
    shared.uBaseWorldPos.value.copy(TYTHON_BASE_POS);
    this.visShared = shared;

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    // True 3D spherical tri-planar photogrammetry PBR + fwidth orbital AA
    upgradeTythonTerrainMaterial(terrainMat, shared, isMobile);

    // 1. Unified 6-Face Cube-Sphere Planet Tython (R = 2600m, 96x96 desktop / 52x52 mobile / 44x44 lite-PBR)
    const ultraLow = this.game.isUltraLowGraphics;
    const faceSegs = ultraLow ? 44 : isMobile ? 52 : 96;
    const sphereGeo = buildCubeSphereGeometry(TYTHON_SPHERE_RADIUS, faceSegs, tythonSphereElev, {
      computeValleyAO: true,
      colorFn: (dir, elev, out) => this.sphereVertexColor(dir, elev, out),
    });
    const planetMesh = new THREE.Mesh(sphereGeo, terrainMat);
    planetMesh.position.copy(TYTHON_SPHERE_CENTER);
    planetMesh.renderOrder = 0;
    planetMesh.receiveShadow = true;
    planetMesh.frustumCulled = false;
    this.group.add(planetMesh);

    // 2. Camera-Centered Curved High-Detail Surface Patch (desktop only; mobile uses sphere directly to avoid shader + mesh overhead)
    if (!isMobile) {
      this.innerTerrainSegs = 56;
      this.innerTerrainSize = 720;
      const innerGeo = new THREE.PlaneGeometry(this.innerTerrainSize, this.innerTerrainSize, this.innerTerrainSegs, this.innerTerrainSegs);
      const innerCount = innerGeo.attributes.position.count;
      innerGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(innerCount * 3), 3));
      const innerAo = new Float32Array(innerCount);
      innerAo.fill(0.92);
      innerGeo.setAttribute('aAO', new THREE.BufferAttribute(innerAo, 1));
      const innerMat = terrainMat.clone();
      innerMat.side = THREE.FrontSide;
      innerMat.polygonOffset = true;
      innerMat.polygonOffsetFactor = -1;
      innerMat.polygonOffsetUnits = -2;
      upgradeTythonTerrainMaterial(innerMat, shared, false);
      this.innerTerrainMesh = new THREE.Mesh(innerGeo, innerMat);
      this.innerTerrainMesh.renderOrder = -1;
      this.innerTerrainMesh.receiveShadow = true;
      this.innerTerrainMesh.frustumCulled = false;
      this.group.add(this.innerTerrainMesh);
      this.ensureInnerStageBuffers(innerCount);
    } else {
      this.innerTerrainMesh = null;
    }

    // Register spherical clearing circles for foliage & forests
    this.foliageClearings = ALL_TYTHON_SPHERE_POIS.map((p) => ({
      dir: p.dir,
      radiusM: Math.max(36, p.innerArcM + 16),
    }));
    this.foliageClearings.push({ dir: TYTHON_MONOLITH_APPROACH_DIR, radiusM: 34 });

    // 3. Spherical Cloud Deck (R = 2860m) + Rayleigh/Mie Atmospheric Scattering Shell (R = 3220m)
    // Lightweight single-sphere shaders & GPU-instanced foliage stay active even in Lite PBR so Tython remains lush on phones.
    const mobVisuals = isMobile || ultraLow;
    this.cloudDeckSphere = createTythonSphericalCloudDeck(shared, mobVisuals);
    this.atmosphereShell = createTythonAtmosphereShell(shared, mobVisuals);
    this.group.add(this.cloudDeckSphere, this.atmosphereShell);

    // 4. Radially aligned spherical patch grass tufts, coastal ferns & wildflowers (updates on >= 30m snap)
    this.sphericalFoliage = createSphericalTythonFoliage(shared, mobVisuals, this.rnd);
    this.group.add(this.sphericalFoliage.group);

    // 5. Radially aligned basalt sea stacks along coastal bays across continents
    const seaStackCoasts = [
      POI_REBEL_BASE.dir,
      POI_ATAT_CLIFF.dir,
      POI_LIGHTHOUSE.dir,
      POI_TOWNS[0].dir,
      POI_TOWNS[3].dir,
    ];
    for (const o of buildTythonSphericalSeaStacks(seaStackCoasts, mobVisuals, this.rnd)) {
      this.group.add(o);
    }

    // 6. Organic multi-branch broadleaf & tiered conifer forests radially aligned across all 5 continents
    const maxTrees = ultraLow ? 540 : isMobile ? 900 : 3200;
    const treeHeights: number[] = [];
    const treeTransforms: THREE.Matrix4[] = [];
    const worldScrubTransforms: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    const tDir = new THREE.Vector3();
    const tPos = new THREE.Vector3();

    // Bias ~60% of trees around major northern & temperate POIs so landing zones feel lush, ~40% globally across sphere
    const biomeSeeds = [
      POI_REBEL_BASE.dir,
      POI_FIRST_TEMPLE.dir,
      POI_WHILLS_TEMPLE.dir,
      POI_PODRACE_START.dir,
      POI_WATERFALL_SHRINE.dir,
      POI_SUNKEN_AQUEDUCT.dir,
      POI_LAAT_CRASH.dir,
      POI_CRYSTAL_ARCH.dir,
      POI_WATCHTOWER_CITADEL.dir,
      POI_HIGHLAND_VILLAGE.dir,
      POI_TOWNS[0].dir,
      POI_TOWNS[1].dir,
      POI_TOWNS[2].dir,
      POI_TOWNS[3].dir,
      POI_TOWNS[4].dir,
      POI_STONE_CIRCLE.dir,
    ];
    const sE = new THREE.Vector3();
    const sN = new THREE.Vector3();

    for (let attempt = 0; attempt < maxTrees * 6 && treeTransforms.length < maxTrees; attempt++) {
      if (attempt % 5 < 3) {
        // Biased cluster around continent biomes
        const seed = biomeSeeds[attempt % biomeSeeds.length];
        surfaceBasis(seed, sE, sN);
        const ang = this.rnd() * Math.PI * 2;
        const radM = 75 + this.rnd() * 760;
        tDir
          .copy(seed)
          .addScaledVector(sE, (Math.cos(ang) * radM) / TYTHON_SPHERE_RADIUS)
          .addScaledVector(sN, (Math.sin(ang) * radM) / TYTHON_SPHERE_RADIUS)
          .normalize();
      } else {
        // Uniform random point on entire 3D sphere
        const u = this.rnd() * 2 - 1;
        const theta = this.rnd() * Math.PI * 2;
        const rHor = Math.sqrt(Math.max(0, 1 - u * u));
        tDir.set(rHor * Math.cos(theta), u, rHor * Math.sin(theta));
      }

      const elev = tythonSphereElev(tDir);
      if (elev < 6.8 || elev > 92) continue;

      let blocked = false;
      for (let k = 0; k < this.foliageClearings.length; k++) {
        const cl = this.foliageClearings[k];
        if (greatCircleArcMeters(TYTHON_SPHERE_BODY, tDir, cl.dir) < cl.radiusM + 14) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      // Keep spherical Podrace corridor clear
      for (let g = 0; g < TYTHON_PODRACE_SPHERE_DIRS.length; g++) {
        if (greatCircleArcMeters(TYTHON_SPHERE_BODY, tDir, TYTHON_PODRACE_SPHERE_DIRS[g]) < 36) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      tPos.copy(tDir).multiplyScalar(TYTHON_SPHERE_RADIUS + elev - 0.85).add(TYTHON_SPHERE_CENTER);
      alignGroupToSphere(dummy, TYTHON_SPHERE_CENTER, tPos, this.rnd() * Math.PI * 2);
      const sc = 0.78 + this.rnd() * 0.92;
      dummy.scale.set(sc, sc * (0.85 + this.rnd() * 0.4), sc);
      dummy.updateMatrix();
      treeTransforms.push(dummy.matrix.clone());
      treeHeights.push(elev);
    }

    if (treeTransforms.length > 0) {
      for (const o of buildTythonTrees(treeTransforms, treeHeights, shared, isMobile, this.rnd)) {
        this.group.add(o);
      }
      if (!ultraLow) {
        const redwoodXforms = treeTransforms.filter((_, idx) => idx % 3 === 0);
        for (const o of buildTythonRedwoodGroves(redwoodXforms, isMobile)) {
          this.group.add(o);
        }
      }
    }

    // 7. Planetary Botanical Scrub Bushes & Coastal Underwood across all continents
    const maxScrub = ultraLow ? 280 : isMobile ? 520 : 1400;
    for (let attempt = 0; attempt < maxScrub * 5 && worldScrubTransforms.length < maxScrub; attempt++) {
      if (attempt % 3 !== 0) {
        const seed = biomeSeeds[attempt % biomeSeeds.length];
        surfaceBasis(seed, sE, sN);
        const ang = this.rnd() * Math.PI * 2;
        const radM = 46 + this.rnd() * 720;
        tDir
          .copy(seed)
          .addScaledVector(sE, (Math.cos(ang) * radM) / TYTHON_SPHERE_RADIUS)
          .addScaledVector(sN, (Math.sin(ang) * radM) / TYTHON_SPHERE_RADIUS)
          .normalize();
      } else {
        const u = this.rnd() * 2 - 1;
        const theta = this.rnd() * Math.PI * 2;
        const rHor = Math.sqrt(Math.max(0, 1 - u * u));
        tDir.set(rHor * Math.cos(theta), u, rHor * Math.sin(theta));
      }
      const elev = tythonSphereElev(tDir);
      if (elev < 4.5 || elev > 105) continue;
      let blocked = false;
      for (let k = 0; k < this.foliageClearings.length; k++) {
        const cl = this.foliageClearings[k];
        if (greatCircleArcMeters(TYTHON_SPHERE_BODY, tDir, cl.dir) < cl.radiusM + 4) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      tPos.copy(tDir).multiplyScalar(TYTHON_SPHERE_RADIUS + elev - 0.15).add(TYTHON_SPHERE_CENTER);
      alignGroupToSphere(dummy, TYTHON_SPHERE_CENTER, tPos, this.rnd() * Math.PI * 2);
      const sc = 0.8 + this.rnd() * 0.95;
      dummy.scale.set(sc * 1.12, sc * 0.92, sc * 1.12);
      dummy.updateMatrix();
      worldScrubTransforms.push(dummy.matrix.clone());
    }
    if (worldScrubTransforms.length > 0) {
      for (const o of buildTythonScrubBushes(worldScrubTransforms, shared, isMobile, this.rnd)) {
        this.group.add(o);
      }
    }

    // 8. Photogrammetry Rock Outcrops & Weathered Ruins along mountains, rivers & exploration POIs
    const photoCount = ultraLow ? 0 : isMobile ? 8 : 22;
    const photoAnchors = [
      POI_WATERFALL_SHRINE.dir,
      POI_SUNKEN_AQUEDUCT.dir,
      POI_CRYSTAL_ARCH.dir,
      POI_WATCHTOWER_CITADEL.dir,
      POI_SEEING_STONE.dir,
      POI_ATAT_CLIFF.dir,
      POI_FIRST_TEMPLE.dir,
      POI_LAAT_CRASH.dir,
    ];
    for (let i = 0; i < photoCount; i++) {
      const useKitbash = i % 3 === 2;
      const kitKey: EnvKitKey = useKitbash ? 'tatooine_kitbash' : 'alpine_glarus';
      const skinKey: EnvSkinKey = useKitbash ? 'tatooine_sand' : 'tython_granite';
      const prop = cloneEnvKit(kitKey, skinKey, isMobile);
      if (!prop) continue;
      prop.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = false;
          o.receiveShadow = true;
        }
      });
      const anchor = photoAnchors[i % photoAnchors.length];
      surfaceBasis(anchor, sE, sN);
      const a = this.rnd() * Math.PI * 2;
      const distM = 48 + this.rnd() * 140;
      tDir
        .copy(anchor)
        .addScaledVector(sE, (Math.cos(a) * distM) / TYTHON_SPHERE_RADIUS)
        .addScaledVector(sN, (Math.sin(a) * distM) / TYTHON_SPHERE_RADIUS)
        .normalize();
      const elev = tythonSphereElev(tDir);
      if (elev < 6) continue;
      tPos.copy(tDir).multiplyScalar(TYTHON_SPHERE_RADIUS + elev - 0.6).add(TYTHON_SPHERE_CENTER);
      const pGrp = new THREE.Group();
      alignGroupToSphere(pGrp, TYTHON_SPHERE_CENTER, tPos, this.rnd() * Math.PI * 2);
      const sc = useKitbash ? (0.45 + this.rnd() * 0.35) : (0.65 + this.rnd() * 0.65);
      prop.scale.setScalar(sc);
      pGrp.add(prop);
      this.group.add(pGrp);
    }
  }

  private buildAnimatedWater(isMobile: boolean): void {
    // True 3D Spherical Ocean Cube-Sphere (R = 2600.0m) with radial Gerstner swells, Beer-Lambert depth & shore foam!
    const segs = this.game.isUltraLowGraphics ? 28 : isMobile ? 36 : 56;
    const oceanGeo = buildCubeSphereGeometry(TYTHON_SPHERE_RADIUS, segs, () => 0, {
      groundElevFn: tythonSphereElev,
    });
    const shared = this.visShared;
    if (shared) {
      const ocean = new THREE.Mesh(oceanGeo, createTythonSphericalWaterMaterial(shared, this.waterUniforms, isMobile));
      ocean.position.copy(TYTHON_SPHERE_CENTER);
      ocean.receiveShadow = true;
      ocean.frustumCulled = false;
      this.group.add(ocean);
      this.group.add(buildTythonSphericalRivers(TYTHON_SPHERE_RIVERS, TYTHON_SPHERE_BODY, shared, isMobile));
    }
  }

  private buildMaceHomeAndRebelBase(maceEta2: Ship | null): void {
    const baseG = new THREE.Group();
    alignGroupToSphere(baseG, TYTHON_SPHERE_CENTER, TYTHON_BASE_POS, 0);
    baseG.updateMatrixWorld(true);
    this.group.add(baseG);

    const stoneMat = createTythonWeatheredStoneMaterial(0x9a968b, 0.24, 0.56);
    const darkStoneMat = createTythonWeatheredStoneMaterial(0x6d706a, 0.28, 0.44);
    const timberMat = createTythonWeatheredTimberMaterial(0x887460);
    const metalMat = createTythonWeatheredMetalMaterial(0x5e666e, 0.50, 0.62);
    const padMat = createTythonWeatheredMetalMaterial(0x3f464e, 0.58, 0.52);
    const oliveDrabMat = createTythonWeatheredMetalMaterial(0x525a46, 0.68, 0.28);
    const slateTrimMat = createTythonWeatheredMetalMaterial(0x3c4248, 0.56, 0.48);
    const canvasMat = createTythonWeatheredCanvasMaterial(0x7c7966);
    const cyanGlow = new THREE.MeshBasicMaterial({ color: 0x5ce8ff });
    const goldGlow = new THREE.MeshBasicMaterial({ color: 0xd9b86c });

    // 1. Mace's Cliffside Jedi Home at POI_HOME (lat +89.4, lon -35 -> ~160m scenic walk/speeder hop from Rebel Base!)
    const homeG = new THREE.Group();
    alignGroupToSphere(homeG, TYTHON_SPHERE_CENTER, TYTHON_HOME_POS, 0.35);
    this.group.add(homeG);

    // Circular weathered stone foundation + open sanctuary pavilion roof + timber pillars so player walks straight in!
    const homeFloor = new THREE.Mesh(new THREE.CylinderGeometry(8.2, 8.9, 0.55, 18), stoneMat);
    homeFloor.position.y = 0.25;
    homeFloor.receiveShadow = true;
    const homeStep = new THREE.Mesh(new THREE.CylinderGeometry(8.9, 9.4, 0.24, 18), darkStoneMat);
    homeStep.position.y = 0.1;
    homeG.add(homeFloor, homeStep);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.28;
      // Leave front doorway clear on +X/+Z side
      const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 4.4, 8), timberMat);
      pil.position.set(Math.cos(a) * 6.8, 2.4, Math.sin(a) * 6.8);
      pil.castShadow = true;
      pil.receiveShadow = true;
      const pilBase = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.52, 0.45, 8), darkStoneMat);
      pilBase.position.set(Math.cos(a) * 6.8, 0.65, Math.sin(a) * 6.8);
      pilBase.receiveShadow = true;
      homeG.add(pil, pilBase);
    }
    // Curved rear weathered stone wall arc
    const rearWallMat = createTythonWeatheredStoneMaterial(0x928e82, 0.26, 0.52);
    rearWallMat.side = THREE.DoubleSide;
    const rearWall = new THREE.Mesh(
      new THREE.CylinderGeometry(7.2, 7.2, 4.2, 14, 1, true, Math.PI * 0.75, Math.PI * 1.15),
      rearWallMat,
    );
    rearWall.position.y = 2.3;
    rearWall.castShadow = true;
    rearWall.receiveShadow = true;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(9.4, 3.2, 12), timberMat);
    roof.position.y = 5.9;
    roof.castShadow = true;
    roof.receiveShadow = true;
    const roofCap = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 1.1, 0.65, 12), darkStoneMat);
    roofCap.position.y = 7.45;
    homeG.add(rearWall, roof, roofCap);

    // Physical Fallen-Order 3D Lightsaber Workbench inside Mace's Home!
    const benchBase = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.05, 1.15), metalMat);
    benchBase.position.set(0, 1.0, 0);
    benchBase.castShadow = true;
    benchBase.receiveShadow = true;
    const benchTop = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.14, 1.28), padMat);
    benchTop.position.set(0, 1.56, 0);
    const holoRing = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.58, 24).rotateX(-Math.PI * 0.5), cyanGlow);
    holoRing.position.set(0, 1.66, 0);
    this.workbenchHolocrystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.24, 0),
      createTythonKyberCrystalMaterial(0xbef6ff, 0x4ad8ff, 1.35),
    );
    this.workbenchHolocrystal.position.set(0, 2.25, 0);
    homeG.add(benchBase, benchTop, holoRing, this.workbenchHolocrystal);

    // 1b. Always-visible Dignified World-Between-Worlds Sanctuary Courtyard & Avenue Banners
    if (this.visShared) {
      const sanctuaryBanners: readonly { x: number; z: number; yaw: number; w: number; h: number; poleH: number }[] = [
        // Southern Courtyard Gate pair framing the unobstructed spawn overlook
        { x: -7.5, z: 15.0, yaw: 0.16, w: 2.2, h: 3.3, poleH: 7.4 },
        { x: 7.5, z: 15.0, yaw: -0.16, w: 2.2, h: 3.3, poleH: 7.4 },
        // Northern Sanctuary Avenue pair flanking the path toward the fleet & Beacon Arch
        { x: -10.5, z: -16.0, yaw: 0.12, w: 2.2, h: 3.3, poleH: 7.6 },
        { x: 10.5, z: -16.0, yaw: -0.12, w: 2.2, h: 3.3, poleH: 7.6 },
      ];
      for (const b of sanctuaryBanners) {
        const banner = buildTythonWbwBanner(this.visShared, {
          width: b.w,
          height: b.h,
          poleHeight: b.poleH,
          yaw: b.yaw,
        });
        banner.position.set(b.x, 0, b.z);
        baseG.add(banner);
      }
      // Mace's Home threshold standard
      const homeStd = buildTythonWbwBanner(this.visShared, {
        width: 1.9,
        height: 2.85,
        poleHeight: 6.8,
        yaw: 0.5,
      });
      homeStd.position.set(9.5, 0, 5.5);
      homeG.add(homeStd);
    }

    // D1 Open-Galaxy Support Droids at Mace Sanctuary & Rebel Base Medbay
    const isMobTython = this.game.input.isMobile;
    if (!this.game.isUltraLowGraphics) {
      const mountBaseDroid = (
        ogKey: 'droid_fx7' | 'droid_21b' | 'droid_r4' | 'droid_ito' | 'droid_mk4' | 'droid_probe_og',
        maxH: number,
        lx: number,
        ly: number,
        lz: number,
        yaw: number,
      ) => {
        void loadOgModel(ogKey, isMobTython).then((loaded) => {
          if (!loaded || !baseG.parent) return;
          const mdl = cloneOgModel(ogKey, maxH);
          if (!mdl) return;
          mdl.position.set(lx, ly, lz);
          mdl.rotation.y = yaw;
          baseG.add(mdl);
        });
      };
      mountBaseDroid('droid_fx7', 1.85, -13.4, 0.0, 18.2, 0.4);
      mountBaseDroid('droid_21b', 1.95, -15.6, 0.0, 19.8, -0.5);
      mountBaseDroid('droid_r4', 1.15, 7.8, 0.0, -8.5, 2.2);
      mountBaseDroid('droid_ito', 0.85, -11.2, 1.8, 12.6, 0.0);
      mountBaseDroid('droid_mk4', 1.1, 14.5, 0.4, 15.2, -0.8);
      mountBaseDroid('droid_probe_og', 2.1, -28.0, 2.2, -22.0, 1.1);
    }

    // 2. Growing Rebel Base Tiers (0..7) with landing pads, bunkers, radar dish, turrets & playable starfighters!
    const baseGInvMat = new THREE.Matrix4().copy(baseG.matrixWorld).invert();
    const baseGInvQuat = baseG.quaternion.clone().invert();
    for (let tier = 0; tier <= 7; tier++) {
      const tg = new THREE.Group();
      const spec = REBEL_BASE_FLEET[tier];
      const px = spec.padOffset[0];
      const pz = spec.padOffset[1];
      const padDir = offsetDirOnSphere(TYTHON_SPHERE_BODY, POI_REBEL_BASE.dir, px, pz, new THREE.Vector3());
      const padWorldPos = surfacePos(TYTHON_SPHERE_BODY, padDir);

      // Align each landing pad flush with Tython's curved surface at padDir (top exact at +0.45m matching registerWalkableDisc)
      const padHolder = new THREE.Group();
      alignGroupToSphere(padHolder, TYTHON_SPHERE_CENTER, padWorldPos, 0);
      padHolder.position.applyMatrix4(baseGInvMat);
      padHolder.quaternion.premultiply(baseGInvQuat);
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 9.6, 1.35, 18), padMat);
      pad.position.set(0, -0.225, 0);
      pad.receiveShadow = true;
      const padGlow = new THREE.Mesh(
        new THREE.RingGeometry(7.2, 7.8, 28).rotateX(-Math.PI * 0.5),
        tier === 0 ? cyanGlow : goldGlow,
      );
      padGlow.position.set(0, 0.47, 0);
      padHolder.add(pad, padGlow);
      tg.add(padHolder);

      // Progressive Rebel Outpost structures unlocked at each tier!
      if (tier === 1) {
        // Tier 1: Rebel Comm Relay Dish
        const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.1, 8.5, 8), metalMat);
        tower.position.set(16, 4.2, 16);
        const towerBase = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.0, 1.1, 8), darkStoneMat);
        towerBase.position.set(16, 0.55, 16);
        const dish = new THREE.Mesh(new THREE.ConeGeometry(3.2, 1.4, 14, 1, true), slateTrimMat);
        dish.position.set(16, 8.8, 16);
        dish.rotation.x = Math.PI * 0.65;
        tg.add(tower, towerBase, dish);
      } else if (tier === 2) {
        // Tier 2: Weathered Highland Stone & Durasteel Supply Bunker + Olive-Drab Crates + Clone Honor Guards!
        const bunker = new THREE.Mesh(new THREE.BoxGeometry(10, 4.2, 7), stoneMat);
        bunker.position.set(-18, 2.1, 14);
        const roofCap = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.52, 7.5), slateTrimMat);
        roofCap.position.set(-18, 4.35, 14);
        const fascia = new THREE.Mesh(new THREE.BoxGeometry(10.24, 0.46, 7.24), oliveDrabMat);
        fascia.position.set(-18, 3.55, 14);
        const visor = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.55, 7.16), padMat);
        visor.position.set(-18, 2.55, 14);
        // Weathered olive-drab supply crates & dusty canvas cargo cases beside bunker
        const crateA = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.1, 1.3), oliveDrabMat);
        crateA.position.set(-12.2, 0.55, 12.2);
        crateA.rotation.y = 0.18;
        const crateB = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.9, 1.2), canvasMat);
        crateB.position.set(-12.4, 1.52, 12.1);
        crateB.rotation.y = -0.14;
        const crateC = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.0, 1.4), slateTrimMat);
        crateC.position.set(-23.8, 0.5, 15.6);
        crateC.rotation.y = 0.32;
        tg.add(bunker, roofCap, fascia, visor, crateA, crateB, crateC);

        const isMob = this.game.input.isMobile;
        const allGuardOffsets: [number, number, number][] = [
          [-11, 16, 0.3],
          [-25, 11, -0.5],
          [11, 14, -0.35],
          [-8, -14, Math.PI * 0.85],
        ];
        const guardOffsets = isMob ? allGuardOffsets.slice(0, 2) : allGuardOffsets;
        for (let gi = 0; gi < guardOffsets.length; gi++) {
          const [gx, gz, gyaw] = guardOffsets[gi];
          const clone = new CloneP1AotcSkin(isMob, gi * 1.4);
          clone.group.position.set(gx, 0, gz);
          clone.group.rotation.y = gyaw;
          tg.add(clone.group);
          this.cloneGuards.push({ skin: clone, baseYaw: gyaw, anchorPos: TYTHON_BASE_POS });
        }
      } else if (tier === 3) {
        // Tier 3: Weathered Durasteel Command Shelter & Dusty Canvas Medbay Canopy
        const cmd = new THREE.Mesh(new THREE.BoxGeometry(12, 4.8, 8.5), darkStoneMat);
        cmd.position.set(34, 2.4, 8);
        const cmdRoof = new THREE.Mesh(new THREE.BoxGeometry(12.6, 0.55, 9.1), slateTrimMat);
        cmdRoof.position.set(34, 4.95, 8);
        const cmdTrim = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.38, 8.7), oliveDrabMat);
        cmdTrim.position.set(34, 4.1, 8);
        const awning = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.16, 3.2), canvasMat);
        awning.position.set(34, 3.45, 13.6);
        awning.rotation.x = 0.16;
        const beacon = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.24, 0.28), cyanGlow);
        beacon.position.set(34, 4.9, 12.55);
        tg.add(cmd, cmdRoof, cmdTrim, awning, beacon);
      } else if (tier === 4) {
        // Tier 4: Perimeter Defense Turrets
        for (const tx of [-38, 44]) {
          const baseT = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.3, 2.4, 10), darkStoneMat);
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
        // Tier 6: Grand World-Between-Worlds Sanctuary Banner Standards
        if (this.visShared) {
          for (const bx of [-14, 14]) {
            const std = buildTythonWbwBanner(this.visShared, {
              width: 2.35,
              height: 3.5,
              poleHeight: 8.4,
              yaw: bx < 0 ? 0.24 : -0.24,
            });
            std.position.set(bx, 0, 22);
            tg.add(std);
          }
        }
      } else if (tier === 7) {
        // Tier 7: Sculpted Outpost Stone & Durasteel Beacon Arch
        const archBronze = createPbrMaterial('agedBronze', { color: 0xb08a50, roughness: 0.36, metalness: 0.78 });
        const beaconArch = buildSculptedStoneArch(stoneMat, metalMat, archBronze, 13.8, 0.72, goldGlow);
        beaconArch.position.set(0, 0, -54);
        tg.add(beaconArch);
      }

      baseG.add(tg);
      this.baseTierGroups.push(tg);

      // Instantiate or reuse Mace's Eta-2 for tier 0, and dedicated playable Ships for tiers 1..7!
      let ship: Ship;
      if (tier === 0 && maceEta2) {
        ship = maceEta2;
      } else {
        ship = new Ship(this.game, padWorldPos.x, padWorldPos.z, spec.yaw, spec.variant);
        ship.group.visible = false;
        this.game.ships.push(ship);
      }
      this.baseShips.push({
        tier,
        variant: spec.variant,
        ship,
        padPos: padWorldPos.clone(),
        padDir,
        yaw: spec.yaw,
      });
    }
  }

  private buildFirstTemple(isMobile: boolean): void {
    const g = new THREE.Group();
    alignGroupToSphere(g, TYTHON_SPHERE_CENTER, TYTHON_FIRST_TEMPLE_POS, 0);
    g.updateMatrixWorld(true);
    this.firstTempleGroup = g;
    this.group.add(g);

    const mossyStone = createTythonWeatheredStoneMaterial(0x888f7e, 0.22, 0.72);
    const darkStone = createTythonWeatheredStoneMaterial(0x5e645e, 0.28, 0.54);
    const bronzeTrim = createPbrMaterial('agedBronze', { color: 0x927850, roughness: 0.44, metalness: 0.72 });
    const firstFloorMat = getForceMandalaTopMaterial(0xc0baaa, 0.76, 0.14);
    const glowCyan = new THREE.MeshBasicMaterial({ color: 0x72f2ff });

    // Ancient Jedi terraced stone courtyard + inlaid Force mandala floor + sculpted pillars
    const dais = new THREE.Mesh(new THREE.CylinderGeometry(24, 27, 1.4, 20), [mossyStone, firstFloorMat, darkStone]);
    dais.position.y = 0.7;
    dais.receiveShadow = true;
    const outerCurb = new THREE.Mesh(new THREE.CylinderGeometry(27.2, 28.4, 0.42, 20), darkStone);
    outerCurb.position.y = 0.21;
    g.add(dais, outerCurb);

    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const r = 21;
      const h = i % 3 === 0 ? 5.5 : 10.5 + (i % 2) * 3;
      const colG = new THREE.Group();
      colG.position.set(Math.cos(a) * r, 0.8, Math.sin(a) * r);
      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.62, 0.9, 8), darkStone);
      plinth.position.y = 0.45;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.22, h, 8), mossyStone);
      col.position.y = h * 0.5;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.26, 0.98, 0.65, 8), bronzeTrim);
      cap.position.y = h + 0.15;
      if (i % 4 === 1) colG.rotation.z = 0.12;
      colG.add(plinth, col, cap);
      g.add(colG);
    }

    // Central Force Holocron Brazier
    const altar = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.4, 1.8, 8), darkStone);
    altar.position.y = 1.6;
    const altarBand = new THREE.Mesh(new THREE.CylinderGeometry(3.45, 3.65, 0.36, 8), bronzeTrim);
    altarBand.position.y = 2.15;
    const brazierRing = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.12, 8, 28).rotateX(Math.PI * 0.5), glowCyan);
    brazierRing.position.y = 2.6;
    g.add(altar, altarBand, brazierRing);

    // Natural seated Defective B1 Battle Droid propped against a small mossy stone rest block on daisTop (y = 1.4)
    const restBlock = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.72, 0.58), mossyStone);
    restBlock.position.set(0.04, 1.76, 5.56);
    restBlock.rotation.y = 0.24;
    restBlock.receiveShadow = true;
    const restCap = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.14, 0.48), darkStone);
    restCap.position.set(0.04, 2.15, 5.56);
    restCap.rotation.y = 0.24;
    g.add(restBlock, restCap);

    this.b1SalvageProp = new DroidEnemySkin('b1', true, isMobile);
    this.b1SalvageProp.group.position.set(0, 1.4, 6.2);
    g.add(this.b1SalvageProp.group);

    this.b1SalvageBeacon = new THREE.Mesh(
      new THREE.RingGeometry(0.85, 1.02, 28).rotateX(-Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color: 0x9cdce6,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.b1SalvageBeacon.position.set(0, 1.46, 6.2);
    g.add(this.b1SalvageBeacon);

    // Chiss Inquisitors Ambush Squad (hidden until B1 droid arm assembly triggers!)
    const sister = new TythonGroundUnit(
      this.game,
      'eleventh_sister',
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_FIRST_TEMPLE.dir, -8, -10, 0, true),
      'Eleventh Sister',
      isMobile,
    );
    sister.setEnabled(false);
    sister.onPlayerParriedStrike = (perfect, dodged) => this.recordTutorialParry(perfect, !!dodged);
    this.group.add(sister.group);
    this.eleventhSister = sister;
    this.allUnits.push(sister);

    const brother = new TythonGroundUnit(
      this.game,
      'twelfth_brother',
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_FIRST_TEMPLE.dir, 8, -10, 0, true),
      'Twelfth Brother',
      isMobile,
    );
    brother.setEnabled(false);
    brother.onPlayerParriedStrike = (perfect, dodged) => this.recordTutorialParry(perfect, !!dodged);
    this.group.add(brother.group);
    this.twelfthBrother = brother;
    this.allUnits.push(brother);

    for (const [ox, oz] of [[-14, -6], [14, -6]]) {
      const sc = new TythonGroundUnit(
        this.game,
        'scout',
        offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_FIRST_TEMPLE.dir, ox, oz, 0, true),
        'Inquisitorius Escort',
        isMobile,
        true,
      );
      sc.setEnabled(false);
      this.group.add(sc.group);
      this.firstTempleScouts.push(sc);
      this.allUnits.push(sc);
    }
  }

  private buildSithTemple(isMobile: boolean): void {
    const g = new THREE.Group();
    alignGroupToSphere(g, TYTHON_SPHERE_CENTER, TYTHON_SITH_TEMPLE_POS, 0);
    g.updateMatrixWorld(true);
    this.sithTempleGroup = g;
    this.group.add(g);

    const obsMat = createTythonCarvedObsidianMaterial(0x282332, 0x7a1628);
    const darkObsMat = createTythonCarvedObsidianMaterial(0x1b1722, 0x5c1020);
    const sithBronze = createPbrMaterial('agedBronze', { color: 0x704e3c, roughness: 0.44, metalness: 0.76 });
    const sithFloorMat = getForceMandalaTopMaterial(0x46343e, 0.48, 0.34);
    const trimRed = new THREE.MeshBasicMaterial({ color: 0xff2838 });

    // Stepped 2-tier obsidian Sith ziggurat sanctuary + carved ritual floor + chamfered buttresses
    const subBase = new THREE.Mesh(new THREE.BoxGeometry(39.5, 0.9, 39.5), darkObsMat);
    subBase.position.y = 0.45;
    const base = new THREE.Mesh(new THREE.BoxGeometry(36, 2.2, 36), obsMat);
    base.position.y = 1.1;
    const ritualDisc = new THREE.Mesh(new THREE.CylinderGeometry(14.8, 15.2, 0.08, 16), [sithBronze, sithFloorMat, sithBronze]);
    ritualDisc.position.y = 2.22;
    const stairsLower = new THREE.Mesh(new THREE.BoxGeometry(12, 0.95, 5.2), darkObsMat);
    stairsLower.position.set(0, 0.48, 19.6);
    const stairsUpper = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.55, 2.8), obsMat);
    stairsUpper.position.set(0, 0.78, 18.2);
    g.add(subBase, base, ritualDisc, stairsLower, stairsUpper);

    for (let i = 0; i < 4; i++) {
      const sx = i < 2 ? -15 : 15;
      const sz = i % 2 === 0 ? -15 : 15;
      const obPlinth = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 4.1, 2.2, 4), darkObsMat);
      obPlinth.rotation.y = Math.PI * 0.25;
      obPlinth.position.set(sx, 2.2, sz);
      const obCollar = new THREE.Mesh(new THREE.CylinderGeometry(3.15, 3.35, 0.55, 4), sithBronze);
      obCollar.rotation.y = Math.PI * 0.25;
      obCollar.position.set(sx, 3.45, sz);
      const obelisk = new THREE.Mesh(new THREE.ConeGeometry(2.8, 19, 4), obsMat);
      obelisk.position.set(sx, 11.2, sz);
      const vein = new THREE.Mesh(new THREE.BoxGeometry(0.32, 15.4, 0.32), trimRed);
      vein.position.set(sx, 9.2, sz);
      g.add(obPlinth, obCollar, obelisk, vein);

      const bolt = new GlowingBolt(10, 0xff2a3c, 0.08, 0.36, 0xffd0d4);
      bolt.visible = true;
      this.group.add(bolt.group);
      this.sithConduits.push({
        bolt,
        pts: new Float32Array(11 * 3),
        a: g.localToWorld(new THREE.Vector3(sx, 19.2, sz)),
        b: g.localToWorld(new THREE.Vector3(0, 6.2, 0)),
      });
    }

    // Holotable projector with sculpted tiered pedestal + bronze collar
    const holoPlinth = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 4.0, 0.65, 8), darkObsMat);
    holoPlinth.position.y = 2.35;
    const holoPedestal = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.1, 1.3, 12), obsMat);
    holoPedestal.position.y = 2.68;
    const holoRing = new THREE.Mesh(new THREE.CylinderGeometry(2.74, 2.74, 0.22, 12), sithBronze);
    holoRing.position.y = 3.22;
    g.add(holoPlinth, holoPedestal, holoRing);

    this.thrawnHolo = new ThrawnSkin(true, isMobile);
    this.thrawnHolo.group.position.set(0, 3.3, 0);
    this.thrawnHolo.group.scale.setScalar(1.38);
    g.add(this.thrawnHolo.group);

    // Guarding Sith Inquisitor Acolyte, B2 Super Battle Droids & Scout Troopers (ambush before Thrawn's holotable!)
    const guardDefs: [TythonUnitRole, number, number, string][] = [
      ['eleventh_sister', 0, 8, 'Sith Temple Inquisitor'],
      ['b2', -10, 11, 'Sith Temple B2 Guard'],
      ['b2', 10, 11, 'Sith Temple B2 Guard'],
      ['b2', 0, -11, 'Sith Temple B2 Guard'],
      ['scout', -14, 0, 'Sith Temple Scout'],
      ['scout', 14, 0, 'Sith Temple Scout'],
    ];
    for (const [role, ox, oz, label] of guardDefs) {
      const u = new TythonGroundUnit(
        this.game,
        role,
        offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_SITH_TEMPLE.dir, ox, oz, 0, true),
        label,
        isMobile,
        true,
      );
      this.group.add(u.group);
      this.sithGuards.push(u);
      this.allUnits.push(u);
    }
  }

  private buildWhillsTemple(): void {
    const g = new THREE.Group();
    alignGroupToSphere(g, TYTHON_SPHERE_CENTER, TYTHON_WHILLS_TEMPLE_POS, 0);
    g.updateMatrixWorld(true);
    this.whillsGroup = g;
    this.group.add(g);

    const marbleLight = createTythonAncientMarbleMaterial(0xdbd5c8, 0.24);
    const marbleDark = createTythonAncientMarbleMaterial(0x9a958b, 0.42);
    const whillsFloorMat = getForceMandalaTopMaterial(0xe4decf, 0.68, 0.18);
    const electrumMat = createPbrMaterial('templeGold', {
      color: 0xdcb45c,
      roughness: 0.32,
      metalness: 0.78,
      repeatX: 2,
      repeatY: 1,
    });
    const bronzeMat = createPbrMaterial('agedBronze', {
      color: 0x8f7348,
      roughness: 0.42,
      metalness: 0.74,
    });
    const darkBasinMat = createTythonCarvedObsidianMaterial(0x2a2f3a, 0x3a647a);

    // 1. Two-tier carved Je'daii stone dais + inlaid radial Force Mandala top paving + perimeter parapets
    const outerPlinth = new THREE.Mesh(new THREE.CylinderGeometry(29.2, 31.0, 0.56, 24), marbleDark);
    outerPlinth.position.y = 0.22;
    outerPlinth.receiveShadow = true;
    const floor = new THREE.Mesh(new THREE.CylinderGeometry(26, 28.4, 1.2, 24), [marbleLight, whillsFloorMat, marbleDark]);
    floor.position.y = 0.6;
    floor.receiveShadow = true;
    const rimCollar = new THREE.Mesh(new THREE.CylinderGeometry(26.1, 26.6, 0.24, 24, 1, true), bronzeMat);
    rimCollar.position.y = 1.12;
    g.add(outerPlinth, floor, rimCollar);

    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2 + Math.PI / 12;
      if (k % 4 === 0) continue; // Keep processional stair approaches open
      const curb = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.68, 0.92), k % 2 === 0 ? marbleLight : marbleDark);
      curb.position.set(Math.cos(a) * 25.2, 1.48, Math.sin(a) * 25.2);
      curb.rotation.y = -a + Math.PI * 0.5;
      const inlay = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.14, 1.0), bronzeMat);
      inlay.position.y = 0.34;
      curb.add(inlay);
      g.add(curb);
    }

    // 2. Three Grand Sculpted Je'daii Sanctum Gateways (fluted columns + tapered voussoir stone arches + bronze bands)
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const arch = buildSculptedStoneArch(marbleLight, marbleDark, electrumMat, 9.5, 0.92);
      arch.position.set(Math.cos(a) * 19, 1.05, Math.sin(a) * 19);
      arch.rotation.y = -a + Math.PI * 0.5;
      g.add(arch);
    }

    // 3. Three Force-Push Resonance Pylons with carved stone plinths, bronze containment prongs & multi-shard Kyber clusters
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
      const px = Math.cos(a) * 13.5;
      const pz = Math.sin(a) * 13.5;
      const pg = new THREE.Group();
      pg.position.set(px, 1.2, pz);

      const baseFoot = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.85, 0.72, 8), marbleDark);
      baseFoot.position.y = 0.36;
      const base = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.38, 3.25, 8), marbleLight);
      base.position.y = 1.98;
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(1.32, 1.12, 0.42, 8), electrumMat);
      collar.position.y = 3.68;
      for (let pr = 0; pr < 4; pr++) {
        const pa = (pr / 4) * Math.PI * 2 + Math.PI * 0.25;
        const prong = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.95, 0.22), bronzeMat);
        prong.position.set(Math.cos(pa) * 1.12, 4.18, Math.sin(pa) * 1.12);
        prong.rotation.z = Math.cos(pa) * 0.22;
        prong.rotation.x = -Math.sin(pa) * 0.22;
        pg.add(prong);
      }

      const cMat = createTythonKyberCrystalMaterial(0x6496c4, 0x265884, 0.65);
      const crystal = buildKyberClusterMesh(0.76, 1.85, cMat);
      crystal.position.y = 4.95;
      pg.add(baseFoot, base, collar, crystal);
      g.add(pg);

      const worldPos = g.localToWorld(new THREE.Vector3(px, 1.2, pz));
      this.whillsPillars.push({ group: pg, crystal, crystalMat: cMat, pos: worldPos, aligned: false });

      const bolt = new GlowingBolt(10, 0xffe078, 0.10, 0.42, 0xffffff);
      bolt.visible = false;
      this.group.add(bolt.group);
      this.whillsBeams.push({ bolt, pts: new Float32Array(11 * 3) });
    }

    // 4. Central Whills Lorekeeper Reliquary Shrine (grounded tiered stone & electrum bronze monument)
    const shrineStepA = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 4.5, 0.48, 12), marbleDark);
    shrineStepA.position.y = 1.28;
    const shrineStepB = new THREE.Mesh(new THREE.CylinderGeometry(2.85, 3.35, 0.56, 12), marbleLight);
    shrineStepB.position.y = 1.72;
    const shrineCore = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 2.45, 1.45, 12), bronzeMat);
    shrineCore.position.y = 2.52;
    const shrineFrieze = new THREE.Mesh(new THREE.CylinderGeometry(2.26, 2.34, 0.52, 12), electrumMat);
    shrineFrieze.position.y = 2.86;
    const shrineCap = new THREE.Mesh(new THREE.CylinderGeometry(2.38, 2.15, 0.28, 12), marbleLight);
    shrineCap.position.y = 3.24;
    const basinMirror = new THREE.Mesh(
      new THREE.CylinderGeometry(1.75, 1.75, 0.12, 18),
      [darkBasinMat, getForceMandalaTopMaterial(0xb4f0ff, 0.22, 0.55), darkBasinMat],
    );
    basinMirror.position.y = 3.35;
    g.add(shrineStepA, shrineStepB, shrineCore, shrineFrieze, shrineCap, basinMirror);

    for (let fin = 0; fin < 4; fin++) {
      const fa = (fin / 4) * Math.PI * 2 + Math.PI * 0.25;
      const buttress = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.85, 0.85), marbleDark);
      buttress.position.set(Math.cos(fa) * 2.55, 2.25, Math.sin(fa) * 2.55);
      buttress.rotation.y = -fa + Math.PI * 0.5;
      const finTrim = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.45, 0.92), electrumMat);
      finTrim.position.y = 0.72;
      buttress.add(finTrim);
      g.add(buttress);
    }

    // 5. Six Ethereal Force Light Wisps (soft volumetric glow sprites + tiny translucent Kyber cores)
    const wispCoreMat = createTythonKyberCrystalMaterial(0xd8fbff, 0x70e8ff, 1.65);
    const wispCoreGeo = new THREE.OctahedronGeometry(0.18, 0);
    for (let i = 0; i < 6; i++) {
      const orbGroup = new THREE.Group();
      const core = new THREE.Mesh(wispCoreGeo, wispCoreMat);
      core.scale.set(0.8, 1.4, 0.8);
      const glow = createSoftGlowSprite(0xa8f2ff, 1.9, 0.88);
      orbGroup.add(core, glow);
      g.add(orbGroup);
      this.whillsOrbs.push({ mesh: orbGroup, angle: (i / 6) * Math.PI * 2, rad: 6 + (i % 2) * 3.5, height: 5.5 + (i % 3) * 2.2 });
    }
  }

  private buildMountainMonolith(isMobile: boolean): void {
    // Dramatic high-altitude Act IV Boss Arena crowning Tython's far-side southern monolith summit (r=34m carved obsidian altar ring!)
    // Uses ZERO added scene lights - modulates permanent scene-root fxLightA / fxLightB only!
    const g = new THREE.Group();
    alignGroupToSphere(g, TYTHON_SPHERE_CENTER, TYTHON_MONOLITH_POS, 0);
    g.updateMatrixWorld(true);
    this.monolithGroup = g;
    const obs = createTythonCarvedObsidianMaterial(0x1a1924, 0x701630);
    const darkStone = createTythonCarvedObsidianMaterial(0x282534, 0x461c42);
    const bronzeTrim = createPbrMaterial('agedBronze', { color: 0x624438, roughness: 0.46, metalness: 0.72 });
    const ritualFloorMat = getForceMandalaTopMaterial(0x3a3242, 0.52, 0.36);
    this.monolithRuneMat = new THREE.MeshBasicMaterial({ color: 0xd8284e });
    const violetGlow = new THREE.MeshBasicMaterial({
      color: 0x9c48ff,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // 1. Carved r=34m obsidian altar ring floor + inlaid mandala paving + etched ritual sigil bands
    const arenaFloor = new THREE.Mesh(new THREE.CylinderGeometry(34, 37.5, 1.4, 36), [darkStone, ritualFloorMat, darkStone]);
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

    // Southern entrance causeway with stone edge parapets linking Monolith Approach to the altar ring
    const causeway = new THREE.Mesh(new THREE.BoxGeometry(11, 1.4, 24), darkStone);
    causeway.position.set(0, 0, 44);
    causeway.receiveShadow = true;
    g.add(causeway);
    for (const sx of [-5.2, 5.2]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.85, 24), obs);
      curb.position.set(sx, 0.9, 44);
      g.add(curb);
    }

    // Stepped obsidian throne stairs on north edge leading up to the towering Monolith slab
    for (let st = 0; st < 4; st++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(18 - st * 2, 0.9, 4.2), obs);
      step.position.set(0, 0.7 + st * 0.85, -14 - st * 2.4);
      g.add(step);
    }

    // 2. Towering 96m Carved Obsidian Monolith Slab, Buttresses, Cornice Collars & Crown
    const monolithZ = -24;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(22, 96, 12), obs);
    slab.position.set(0, 44, monolithZ);
    const slabPlinth = new THREE.Mesh(new THREE.BoxGeometry(26, 8, 16), darkStone);
    slabPlinth.position.set(0, 4, monolithZ);
    const slabCrownCollar = new THREE.Mesh(new THREE.BoxGeometry(24.5, 3.2, 14.5), bronzeTrim);
    slabCrownCollar.position.set(0, 91.5, monolithZ);
    const crown = new THREE.Mesh(new THREE.ConeGeometry(14, 24, 4), obs);
    crown.rotation.y = Math.PI * 0.25;
    crown.position.set(0, 104, monolithZ);
    for (const bx of [-12.5, 12.5]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(3.4, 58, 9.5), darkStone);
      wing.position.set(bx, 29, monolithZ);
      g.add(wing);
    }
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
    g.add(slab, slabPlinth, slabCrownCollar, crown, rune, this.monolithHalo);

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
        a: g.localToWorld(new THREE.Vector3(sx, 24.5, sz)),
        b: g.localToWorld(new THREE.Vector3(0, 88, monolithZ)),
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
    const shardMat = createTythonKyberCrystalMaterial(0x281420, 0xcc1830, 1.05);
    const shardOffsets: [number, number, number][] = [
      [-13.5, 2.8, 4.5],
      [13.5, 2.8, 4.5],
      [0, 2.8, 12.5],
    ];
    for (let i = 0; i < shardOffsets.length; i++) {
      const [ox, oy, oz] = shardOffsets[i];
      const shardMesh = buildKyberClusterMesh(0.88, 1.65, shardMat);
      shardMesh.add(createSoftGlowSprite(0xff3858, 2.6, 0.55));
      const home = g.localToWorld(new THREE.Vector3(ox, oy, oz));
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
      [-10.5, 48, Math.PI * 0.92],
      [10.5, 48, Math.PI * 1.08],
    ];
    for (let gi = 0; gi < approachGuards.length; gi++) {
      const [ax, az, ayaw] = approachGuards[gi];
      const cg = new CloneP1AotcSkin(isMobile, 2.5 + gi * 1.9);
      cg.group.position.set(ax, 0.7, az);
      cg.group.rotation.y = ayaw;
      g.add(cg.group);
      this.cloneGuards.push({ skin: cg, baseYaw: ayaw, anchorPos: TYTHON_MONOLITH_POS });
    }

    // 8. Grand Admiral Thrawn in person (white Grand Admiral uniform) awaiting before the Monolith!
    this.monolithThrawn = new ThrawnSkin(false, isMobile, true);
    this.monolithThrawnPos.copy(g.localToWorld(new THREE.Vector3(0, 0.7, -8)));
    alignGroupToSphere(this.monolithThrawn.group, TYTHON_SPHERE_CENTER, this.monolithThrawnPos, 0);
    this.monolithThrawn.group.visible = false;
    this.group.add(this.monolithThrawn.group);

    // 9. Shadow Master Boss Unit (Mixamo rigged, hooded until reveal, registered into allUnits for 4-Stance combat!)
    const boss = new DarthJarJarBossUnit(
      this.game,
      g.localToWorld(new THREE.Vector3(0, 0.7, -14)),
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

  private buildSeeingStoneSummit(): void {
    const g = new THREE.Group();
    alignGroupToSphere(g, TYTHON_SPHERE_CENTER, TYTHON_SEEING_STONE_POS, 0);
    g.updateMatrixWorld(true);
    this.seeingStoneGroup = g;

    const sandstoneMat = createTythonWeatheredStoneMaterial(0xb6aa94, 0.22, 0.32);
    const darkGraniteMat = createTythonWeatheredStoneMaterial(0x80786a, 0.26, 0.42);
    const runeMat = new THREE.MeshBasicMaterial({
      color: 0x8ceeff,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // Flat circular ancient stone dais with concentric Force rings & inlaid mandala paving
    const seeingTopMat = getForceMandalaTopMaterial(0xd8ceb8, 0.72, 0.14);
    const dais = new THREE.Mesh(new THREE.CylinderGeometry(12.2, 13.8, 1.2, 32), sandstoneMat);
    dais.position.y = 0.25;
    dais.receiveShadow = true;
    const innerRing = new THREE.Mesh(new THREE.CylinderGeometry(7.6, 8.1, 0.35, 28), [darkGraniteMat, seeingTopMat, darkGraniteMat]);
    innerRing.position.y = 0.95;
    const centerAltar = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, 0.55, 16), [sandstoneMat, seeingTopMat, darkGraniteMat]);
    centerAltar.position.y = 1.22;
    const runeRing = new THREE.Mesh(new THREE.RingGeometry(4.2, 4.75, 36).rotateX(-Math.PI * 0.5), runeMat);
    runeRing.position.y = 1.16;
    const runeRingOuter = new THREE.Mesh(new THREE.RingGeometry(8.8, 9.2, 42).rotateX(-Math.PI * 0.5), runeMat);
    runeRingOuter.position.y = 0.88;
    g.add(dais, innerRing, centerAltar, runeRing, runeRingOuter);

    // 10 tilted inward-leaning weathered megalith slabs ringing the Seeing Stone dais
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.12;
      const r = 11.4 + (i % 2) * 0.6;
      const h = 5.4 + (i % 3) * 1.45;
      const w = 1.65 + (i % 2) * 0.45;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.85), i % 2 === 0 ? sandstoneMat : darkGraniteMat);
      slab.position.set(Math.cos(a) * r, h * 0.45, Math.sin(a) * r);
      slab.lookAt(0, h * 0.45, 0);
      // Tilt inward cleanly like the Mandalorian Tython Seeing Stone crown
      slab.rotateX(0.24 + (i % 3) * 0.05);
      slab.castShadow = true;
      slab.receiveShadow = true;
      g.add(slab);
    }

    // Two weathered World-Between-Worlds banners flanking the Seeing Stone approach path
    if (this.visShared) {
      for (const bz of [-5.2, 5.2]) {
        const bx = -16.5;
        const bnr = buildTythonWbwBanner(this.visShared, {
          width: 2.0,
          height: 3.0,
          poleHeight: 6.8,
          yaw: -Math.PI * 0.5,
        });
        bnr.position.set(bx, 0, bz);
        g.add(bnr);
      }
    }

    // Rugged pale sandstone/granite boulders & alpha-cutout botanical scrub bushes across the summit flanks
    const scrubMatrices: THREE.Matrix4[] = [];
    const scrubDummy = new THREE.Object3D();
    for (let i = 0; i < 34; i++) {
      const a = this.rnd() * Math.PI * 2;
      const r = 15 + this.rnd() * 30;
      const bx = Math.cos(a) * r;
      const bz = Math.sin(a) * r;
      const bDir = offsetDirOnSphere(TYTHON_SPHERE_BODY, POI_SEEING_STONE.dir, bx, bz, new THREE.Vector3());
      const by = tythonSphereElev(bDir) - POI_SEEING_STONE.elev;
      const rad = 1.1 + this.rnd() * 2.4;
      const boulder = new THREE.Mesh(new THREE.DodecahedronGeometry(rad, 0), i % 3 === 0 ? darkGraniteMat : sandstoneMat);
      boulder.scale.set(1.25, 0.68, 1.0);
      boulder.position.set(bx, by + rad * 0.32, bz);
      boulder.rotation.set(this.rnd(), this.rnd() * Math.PI, this.rnd());
      g.add(boulder);

      if (i % 2 === 0) {
        const sbx = bx + (this.rnd() - 0.5) * 3.5;
        const sbz = bz + (this.rnd() - 0.5) * 3.5;
        const sbDir = offsetDirOnSphere(TYTHON_SPHERE_BODY, POI_SEEING_STONE.dir, sbx, sbz, new THREE.Vector3());
        const sby = tythonSphereElev(sbDir) - POI_SEEING_STONE.elev;
        const sc = 0.85 + this.rnd() * 0.75;
        scrubDummy.position.set(sbx, sby - 0.08, sbz);
        scrubDummy.rotation.set(0, this.rnd() * Math.PI * 2, 0);
        scrubDummy.scale.set(sc * 1.15, sc * 0.92, sc * 1.15);
        scrubDummy.updateMatrix();
        scrubMatrices.push(scrubDummy.matrix.clone());
      }
    }
    if (this.visShared && scrubMatrices.length > 0) {
      for (const o of buildTythonScrubBushes(scrubMatrices, this.visShared, this.game.input.isMobile, this.rnd)) {
        g.add(o);
      }
    }

    // Shimmering translucent pale-cyan/ice-blue Force energy beam pillar rising straight into the clouds
    const beamOuter = new THREE.Mesh(
      new THREE.CylinderGeometry(3.4, 2.2, 480, 20, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x7ee8ff,
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    beamOuter.position.y = 241;
    const beamCore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.85, 0.55, 480, 14, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xdcf8ff,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    beamCore.position.y = 241;
    beamOuter.add(beamCore);
    this.seeingStoneBeam = beamOuter;
    g.add(beamOuter);

    this.seeingStoneRings = [];
    for (let r = 0; r < 3; r++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(2.6 + r * 0.35, 0.08, 8, 28).rotateX(Math.PI * 0.5),
        new THREE.MeshBasicMaterial({
          color: 0x9cf4ff,
          transparent: true,
          opacity: 0.58,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      ring.position.y = 2 + r * 28;
      g.add(ring);
      this.seeingStoneRings.push(ring);
    }

    this.group.add(g);
  }

  private buildImperialTowns(isMobile: boolean): void {
    const wallMat = createTythonWeatheredStoneMaterial(0x88847a, 0.24, 0.42);
    const roofMat = createTythonWeatheredMetalMaterial(0x464e58, 0.58, 0.46);
    const trimMat = createPbrMaterial('imperialDarkSteel', { color: 0x2b323c, roughness: 0.46, metalness: 0.68 });
    const impRedMat = createTythonWeatheredCanvasMaterial(0x7c282e);
    const rebBannerMat = this.visShared
      ? getTythonWbwBannerClothMaterial(this.visShared)
      : createTythonWeatheredCanvasMaterial(0x526272);

    for (let idx = 0; idx < TYTHON_TOWN_SPECS.length; idx++) {
      const spec = TYTHON_TOWN_SPECS[idx];
      const tg = new THREE.Group();
      alignGroupToSphere(tg, TYTHON_SPHERE_CENTER, spec.pos, 0);
      tg.updateMatrixWorld(true);
      this.group.add(tg);

      // Town buildings tailored per outpost with plinth, fascia trim, corner pilasters & awning canopy
      for (let b = 0; b < 5; b++) {
        const a = (b / 5) * Math.PI * 2 + 0.4;
        const r = 22 + (b % 2) * 8;
        const w = 9 + (b % 3) * 3;
        const h = 4.5 + (b % 2) * 2.8;
        const d = 8 + (b % 2) * 3;
        const house = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
        house.position.set(Math.cos(a) * r, h * 0.5, Math.sin(a) * r);
        house.rotation.y = -a;
        const baseSkirt = new THREE.Mesh(new THREE.BoxGeometry(w + 0.45, 0.75, d + 0.45), trimMat);
        baseSkirt.position.y = -h * 0.5 + 0.38;
        const fascia = new THREE.Mesh(new THREE.BoxGeometry(w + 0.35, 0.5, d + 0.35), trimMat);
        fascia.position.y = h * 0.5 - 0.35;
        const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 0.7, d + 0.6), roofMat);
        roof.position.y = h * 0.5 + 0.35;
        const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.7, d + 0.16), trimMat);
        doorFrame.position.y = -h * 0.5 + 1.35;
        house.add(baseSkirt, fascia, roof, doorFrame);
        tg.add(house);
      }

      // Parked/guarding Imperial AT-PT walker in fortified highland & harbor towns
      if (spec.hasAtpt) {
        const atpt = cloneFotgModel('atpt');
        if (atpt) {
          const box = new THREE.Box3().setFromObject(atpt);
          const sz = box.getSize(new THREE.Vector3());
          const sc = 4.2 / Math.max(0.1, sz.y);
          atpt.scale.setScalar(sc);
          atpt.position.set(14, -box.min.y * sc, -12);
          atpt.rotation.y = 0.65 + idx * 0.9;
          tg.add(atpt);
        }
      }

      // Central flag pole & liberation beacon
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 14, 8), roofMat);
      pole.position.y = 7;
      const impBanner = new THREE.Mesh(new THREE.BoxGeometry(3.0, 4.4, 0.12), impRedMat);
      impBanner.position.set(1.6, 11.2, 0);
      const rebBanner = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 4.35, 6, 12), rebBannerMat);
      rebBanner.position.set(1.6, 11.2, 0);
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

      // Garrison squad: mix of Scout Troopers, B1 and B2 Battle Droids (trimmed on mobile)
      const fullRoles: TythonUnitRole[] =
        idx % 3 === 0
          ? ['scout', 'scout', 'b1', 'b1', 'b2']
          : idx % 3 === 1
            ? ['scout', 'b1', 'b2', 'b2', 'scout']
            : ['scout', 'scout', 'b2', 'b2', 'b1'];
      const roles = this.game.isUltraLowGraphics
        ? fullRoles.slice(0, 2)
        : isMobile
          ? fullRoles.slice(0, 3)
          : fullRoles;
      const units: TythonGroundUnit[] = [];
      for (let u = 0; u < roles.length; u++) {
        const ua = (u / roles.length) * Math.PI * 2;
        const ur = 10 + (u % 2) * 6;
        const upos = offsetPosOnSphere(TYTHON_SPHERE_BODY, spec.dir, Math.cos(ua) * ur, Math.sin(ua) * ur, 0, true);
        const unit = new TythonGroundUnit(this.game, roles[u], upos, `${spec.name} Garrison`, isMobile, true);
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

  private buildImperialSpaceports(isMobile: boolean): void {
    const padMat = createTythonWeatheredMetalMaterial(0x3f464f, 0.62, 0.46);
    const towerMat = createTythonWeatheredMetalMaterial(0x525a66, 0.56, 0.52);
    const cargoMat = createTythonWeatheredCanvasMaterial(0x5d624f);
    const glowCyan = new THREE.MeshBasicMaterial({ color: 0x62e8ff });
    const impRedMat = createTythonWeatheredCanvasMaterial(0x7c282e);
    const rebBannerMat = this.visShared
      ? getTythonWbwBannerClothMaterial(this.visShared)
      : createTythonWeatheredCanvasMaterial(0x526272);

    for (let idx = 0; idx < TYTHON_SPACEPORT_SPECS.length; idx++) {
      const spec = TYTHON_SPACEPORT_SPECS[idx];
      const sg = new THREE.Group();
      alignGroupToSphere(sg, TYTHON_SPHERE_CENTER, spec.pos, 0);
      sg.updateMatrixWorld(true);
      this.group.add(sg);

      const sgInvMat = new THREE.Matrix4().copy(sg.matrixWorld).invert();
      const sgInvQuat = sg.quaternion.clone().invert();
      const padHolders: THREE.Group[] = [];

      // Twin elevated durasteel landing pads aligned strictly to Tython's curved surface (top at +1.10m)
      for (const [px, pz, rad] of [[-24, 0, 18], [26, 8, 15]] as [number, number, number][]) {
        const padDir = offsetDirOnSphere(TYTHON_SPHERE_BODY, spec.dir, px, pz, new THREE.Vector3());
        const padWorldPos = surfacePos(TYTHON_SPHERE_BODY, padDir);
        const padHolder = new THREE.Group();
        alignGroupToSphere(padHolder, TYTHON_SPHERE_CENTER, padWorldPos, 0);
        padHolder.position.applyMatrix4(sgInvMat);
        padHolder.quaternion.premultiply(sgInvQuat);

        const pad = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad + 2.2, 2.0, 24), padMat);
        pad.position.set(0, 0.1, 0);
        pad.receiveShadow = true;
        const rim = new THREE.Mesh(
          new THREE.RingGeometry(rad - 1.4, rad - 0.5, 28).rotateX(-Math.PI * 0.5),
          glowCyan,
        );
        rim.position.set(0, 1.13, 0);
        padHolder.add(pad, rim);
        sg.add(padHolder);
        padHolders.push(padHolder);
      }

      // Imperial flight control tower with base bunker, structural ribs & antenna spire
      const towerBase = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 8.6, 3.2, 8), padMat);
      towerBase.position.set(0, 1.6, -30);
      const tower = new THREE.Mesh(new THREE.BoxGeometry(10, 26, 10), towerMat);
      tower.position.set(0, 13, -30);
      for (const [rx, rz] of [[-4.9, -4.9], [4.9, -4.9], [-4.9, 4.9], [4.9, 4.9]]) {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(1.1, 25, 1.1), padMat);
        rib.position.set(rx, 13, -30 + rz);
        sg.add(rib);
      }
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(15, 5, 13), towerMat);
      bridge.position.set(0, 27, -29);
      const bridgeCap = new THREE.Mesh(new THREE.BoxGeometry(15.8, 0.7, 13.8), padMat);
      bridgeCap.position.set(0, 29.8, -29);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.42, 9.5, 6), padMat);
      mast.position.set(0, 34.5, -29);
      const windowStrip = new THREE.Mesh(new THREE.BoxGeometry(15.2, 1.6, 13.2), glowCyan);
      windowStrip.position.set(0, 27.2, -29);
      sg.add(towerBase, tower, bridge, bridgeCap, mast, windowStrip);

      // Cargo crate stacks
      for (let c = 0; c < 6; c++) {
        const crate = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.0, 6.2), cargoMat);
        crate.position.set(-14 + (c % 3) * 6.5, 1.5 + Math.floor(c / 3) * 3.1, 24 + (c % 2) * 4);
        crate.rotation.y = (c % 2) * 0.25;
        sg.add(crate);
      }

      // Parked Sentinel-class Imperial Landing Craft on main pad
      const sentinel = cloneFotgModel('sentinel_shuttle');
      if (sentinel) {
        const box = new THREE.Box3().setFromObject(sentinel);
        const sz = box.getSize(new THREE.Vector3());
        const sc = 18 / Math.max(1, sz.z);
        sentinel.scale.setScalar(sc);
        sentinel.position.set(0, 1.12 - box.min.y * sc, 0);
        sentinel.rotation.y = Math.PI * 0.35;
        padHolders[0].add(sentinel);
      }

      // Parked AT-PT Walker + 2 TIE Fighter / V-Wing pad guards cleanly grounded on secondary pad
      const atpt = cloneFotgModel('atpt');
      if (atpt) {
        const box = new THREE.Box3().setFromObject(atpt);
        const sz = box.getSize(new THREE.Vector3());
        const sc = 4.4 / Math.max(0.1, sz.y);
        atpt.scale.setScalar(sc);
        atpt.position.set(6, -box.min.y * sc, -14);
        atpt.rotation.y = 0.2;
        sg.add(atpt);
      }
      const parkedVwingGroup = new THREE.Group();
      const parkedTieGroup = new THREE.Group();
      for (const [lx, lz] of [[-4, -4], [4, 4]] as [number, number][]) {
        const builtVw = buildFotgFighterMesh('vwing', true) ?? buildRogueLiteFighterMesh('vwing');
        for (const p of builtVw.plumes) p.visible = false;
        for (const f of builtVw.muzzleFlashes) f.visible = false;
        for (const fp of builtVw.foilPivots ?? []) {
          const ax = fp.axis ?? 'z';
          fp.group.rotation[ax] = fp.closedAngle;
        }
        const vwBounds = computeParkedShipBounds(builtVw.model);
        builtVw.model.position.set(lx, 1.14 - vwBounds.minY, lz);
        builtVw.model.rotation.y = -Math.PI * 0.25;
        parkedVwingGroup.add(builtVw.model);

        const builtTie = buildFotgFighterMesh('tie_fighter', true) ?? buildRogueLiteFighterMesh('tie_fighter');
        for (const p of builtTie.plumes) p.visible = false;
        for (const f of builtTie.muzzleFlashes) f.visible = false;
        const tieBounds = computeParkedShipBounds(builtTie.model);
        builtTie.model.position.set(lx, 1.14 - tieBounds.minY, lz);
        builtTie.model.rotation.y = -Math.PI * 0.25;
        parkedTieGroup.add(builtTie.model);
      }
      parkedTieGroup.visible = false;
      padHolders[1].add(parkedVwingGroup, parkedTieGroup);

      // Orbiting Imperial Gozanti-class cruiser patrolling overhead in the spaceport's local spherical sky (GCW era)
      let gozanti: THREE.Object3D | null = null;
      const gz = cloneFotgModel('gozanti');
      if (gz) {
        const box = new THREE.Box3().setFromObject(gz);
        const sz = box.getSize(new THREE.Vector3());
        const sc = 36 / Math.max(1, sz.z);
        gz.scale.setScalar(sc);
        gz.position.set(120, 118, 0);
        gz.visible = false;
        sg.add(gz);
        gozanti = gz;
      }

      // Spaceport liberation flagpole & beacon
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 16, 8), towerMat);
      pole.position.set(0, 8, 12);
      const impBanner = new THREE.Mesh(new THREE.BoxGeometry(3.4, 5.0, 0.14), impRedMat);
      impBanner.position.set(1.9, 13.0, 12);
      const rebBanner = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 4.95, 6, 12), rebBannerMat);
      rebBanner.position.set(1.9, 13.0, 12);
      rebBanner.visible = false;
      const beaconBeam = new THREE.Mesh(
        new THREE.CylinderGeometry(1.0, 2.8, 135, 12, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xff4238,
          transparent: true,
          opacity: 0.18,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      beaconBeam.position.set(0, 68, 12);
      sg.add(pole, impBanner, rebBanner, beaconBeam);

      // Spaceport Garrison (Clone Wars -> GCW transitionable, defeat to liberate spaceport!)
      const fullRoles: TythonUnitRole[] = ['scout', 'scout', 'b2', 'b2', 'scout', 'b1'];
      const roles = this.game.isUltraLowGraphics
        ? fullRoles.slice(0, 2)
        : isMobile
          ? fullRoles.slice(0, 3)
          : fullRoles;
      const units: TythonGroundUnit[] = [];
      for (let u = 0; u < roles.length; u++) {
        const ua = (u / roles.length) * Math.PI * 2;
        const ur = 14 + (u % 2) * 9;
        const upos = offsetPosOnSphere(TYTHON_SPHERE_BODY, spec.dir, Math.cos(ua) * ur, Math.sin(ua) * ur, 0, true);
        const unit = new TythonGroundUnit(this.game, roles[u], upos, `${spec.name} Garrison`, isMobile, true);
        unit.onDefeated = () => this.checkSpaceportLiberation(idx);
        this.group.add(unit.group);
        units.push(unit);
        this.allUnits.push(unit);
      }

      this.spaceports.push({
        id: spec.id,
        name: spec.name,
        pos: spec.pos.clone(),
        liberated: false,
        units,
        impBanner,
        rebBanner,
        beaconBeam,
        parkedVwingGroup,
        parkedTieGroup,
        gozanti,
        gozantiAngle: idx * Math.PI,
      });
    }
  }

  private buildExtraPois(_isMobile: boolean): void {
    const stoneMat = createTythonWeatheredStoneMaterial(0x969084, 0.22, 0.48);
    const stoneDarkMat = createTythonWeatheredStoneMaterial(0x6d685e, 0.26, 0.56);
    const darkMetal = createTythonWeatheredMetalMaterial(0x3e444e, 0.52, 0.62);
    const bronzeMat = createPbrMaterial('agedBronze', { color: 0x94764c, roughness: 0.44, metalness: 0.72 });
    const mandalaFloor = getForceMandalaTopMaterial(0xd0c9b8, 0.72, 0.16);

    // 1. Crashed Republic Venator Wreckage half-buried in a western canyon (real FotG capital GLB only!)
    const wreckG = new THREE.Group();
    alignGroupToSphere(wreckG, TYTHON_SPHERE_CENTER, TYTHON_VENATOR_WRECK_POS, 0);
    const mountVenatorWreck = (ven: THREE.Object3D) => {
      const box = new THREE.Box3().setFromObject(ven);
      const sz = box.getSize(new THREE.Vector3());
      const sc = 135 / Math.max(1, sz.z, sz.x);
      ven.scale.setScalar(sc);
      ven.position.set(0, 6, 0);
      ven.rotation.set(0.18, 0.65, -0.26);
      wreckG.add(ven);
    };
    const ven = cloneFotgModel('venator_republic') ?? cloneFotgModel('venator') ?? cloneFotgModel('arquitens');
    if (ven) {
      mountVenatorWreck(ven);
    } else if (!this.game.isUltraLowGraphics) {
      void loadFotgModel('venator_republic', _isMobile, assetUrl('assets/fotg/')).then((loaded) => {
        if (loaded) mountVenatorWreck(loaded.clone(true));
      });
    }
    this.group.add(wreckG);

    // 2. Imperial Communications Relay Spire on highland ridge
    const relayG = new THREE.Group();
    alignGroupToSphere(relayG, TYTHON_SPHERE_CENTER, TYTHON_RELAY_SPIRE_POS, 0);
    const relayFoot = new THREE.Mesh(new THREE.CylinderGeometry(12.2, 13.8, 2.2, 8), stoneDarkMat);
    relayFoot.position.y = 1.1;
    const relayBase = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 11.2, 6, 8), darkMetal);
    relayBase.position.y = 3.2;
    const relayMast = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 3.6, 78, 8), darkMetal);
    relayMast.position.y = 42;
    for (let ringY of [20, 42, 62]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(3.8 - ringY * 0.03, 4.1 - ringY * 0.03, 1.4, 8), bronzeMat);
      col.position.y = ringY;
      relayG.add(col);
    }
    const dishPivot = new THREE.Group();
    dishPivot.position.y = 74;
    const dish = new THREE.Mesh(new THREE.ConeGeometry(9.5, 4.2, 16, 1, true), darkMetal);
    dish.rotation.x = Math.PI * 0.35;
    const dishRim = new THREE.Mesh(new THREE.TorusGeometry(9.5, 0.38, 6, 16), bronzeMat);
    dishRim.rotation.x = Math.PI * 0.85;
    const dishBeacon = new THREE.Mesh(new THREE.SphereGeometry(1.4, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff3440 }));
    dishBeacon.position.y = 9.5;
    dishPivot.add(dish, dishRim, dishBeacon);
    this.relayDishPivot = dishPivot;
    relayG.add(relayFoot, relayBase, relayMast, dishPivot);
    this.group.add(relayG);

    // 3. Coastal Lighthouse on a rocky promontory (banded stonework + bronze gallery deck + lantern)
    const lhG = new THREE.Group();
    alignGroupToSphere(lhG, TYTHON_SPHERE_CENTER, TYTHON_LIGHTHOUSE_POS, 0);
    const lhPlinth = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 7.6, 3.2, 12), stoneDarkMat);
    lhPlinth.position.y = 1.6;
    const lhTower = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 5.2, 34, 12), stoneMat);
    lhTower.position.y = 17;
    const lhGallery = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 3.8, 1.2, 12), bronzeMat);
    lhGallery.position.y = 33.4;
    const lhLantern = new THREE.Mesh(
      new THREE.CylinderGeometry(3.4, 3.4, 4.2, 12),
      new THREE.MeshBasicMaterial({ color: 0xffe49c }),
    );
    lhLantern.position.y = 35.6;
    const lhCap = new THREE.Mesh(new THREE.ConeGeometry(4.4, 4.6, 12), darkMetal);
    lhCap.position.y = 39.8;
    const beamPivot = new THREE.Group();
    beamPivot.position.y = 35.5;
    const lightCone = new THREE.Mesh(
      new THREE.ConeGeometry(16, 130, 14, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xffebb0,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    lightCone.rotation.z = Math.PI * 0.5;
    lightCone.position.x = 65;
    beamPivot.add(lightCone);
    this.lighthouseBeamPivot = beamPivot;
    lhG.add(lhPlinth, lhTower, lhGallery, lhLantern, lhCap, beamPivot);
    this.group.add(lhG);

    // 4. Ancient Standing Stone Circle in eastern meadow plateau
    const scG = new THREE.Group();
    alignGroupToSphere(scG, TYTHON_SPHERE_CENTER, TYTHON_STONE_CIRCLE_POS, 0);
    const altar = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5.0, 1.2, 16), [stoneDarkMat, mandalaFloor, stoneDarkMat]);
    altar.position.y = 0.6;
    const altarGlow = new THREE.Mesh(
      new THREE.RingGeometry(2.2, 2.7, 24).rotateX(-Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: 0x70f0ff, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    altarGlow.position.y = 1.24;
    scG.add(altar, altarGlow);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r = 18.5;
      const h = 6.5 + (i % 3) * 2.2;
      const menhir = new THREE.Mesh(new THREE.BoxGeometry(2.1, h, 1.3), i % 2 === 0 ? stoneMat : stoneDarkMat);
      menhir.position.set(Math.cos(a) * r, h * 0.45, Math.sin(a) * r);
      menhir.rotation.set((i % 2 === 0 ? 1 : -1) * 0.08, -a, 0);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.55, 1.55), stoneDarkMat);
      cap.position.y = h * 0.5;
      menhir.add(cap);
      scG.add(menhir);
    }
    this.group.add(scG);

    // 5. Park a drivable Podracer & Speeder Bike right near Mace's Home & Rebel Base for instant planetary cruising!
    this.basePodracer = new Podracer(this.game, TYTHON_BASE_POS.x - 42, TYTHON_BASE_POS.z + 24, Math.PI * 0.85, 'Tython Base Podracer');
    this.basePodracer.group.visible = false;
    this.game.hovers.push(this.basePodracer);

    this.baseSpeederBike = new SpeederBike(this.game, TYTHON_BASE_POS.x + 38, TYTHON_BASE_POS.z + 18, Math.PI * 1.12, '74-Z Speeder Bike');
    this.baseSpeederBike.group.visible = false;
    this.game.hovers.push(this.baseSpeederBike);

    // 6. Kaleth Falls Meditation Shrine beside the northern spherical river (carved reflecting basin + stone torii + Kyber beacons)
    const timberMat = createTythonWeatheredTimberMaterial(0x7c634b);
    const kyberCyanMat = createTythonKyberCrystalMaterial(0x60d8ff, 0x269cc8, 1.0);
    const kyberAmberMat = createTythonKyberCrystalMaterial(0xffd068, 0xc88218, 1.0);

    const fallsG = new THREE.Group();
    alignGroupToSphere(fallsG, TYTHON_SPHERE_CENTER, TYTHON_WATERFALL_SHRINE_POS, 0.25);
    const fallsDais = new THREE.Mesh(new THREE.CylinderGeometry(14, 16.5, 1.4, 20), [stoneDarkMat, mandalaFloor, stoneDarkMat]);
    fallsDais.position.y = 0.5;
    const basinWall = new THREE.Mesh(new THREE.CylinderGeometry(5.1, 5.5, 0.65, 20, 1, true), stoneMat);
    basinWall.position.y = 1.42;
    const basinPool = new THREE.Mesh(
      new THREE.CircleGeometry(4.95, 20).rotateX(-Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: 0x3ec8e8, transparent: true, opacity: 0.55 }),
    );
    basinPool.position.y = 1.52;
    const basinRim = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 5.2, 0.14, 20, 1, true), bronzeMat);
    basinRim.position.y = 1.72;
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(16.2, 1.35, 2.2), stoneDarkMat);
    lintel.position.set(0, 9.8, -5.5);
    const lintelTrim = new THREE.Mesh(new THREE.BoxGeometry(16.8, 0.35, 2.4), bronzeMat);
    lintelTrim.position.set(0, 10.6, -5.5);
    fallsG.add(fallsDais, basinWall, basinPool, basinRim, lintel, lintelTrim);
    for (const sx of [-6.5, 6.5]) {
      const pilPlinth = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.2, 2.5), stoneDarkMat);
      pilPlinth.position.set(sx, 1.35, -5.5);
      const pil = new THREE.Mesh(new THREE.BoxGeometry(1.8, 9.2, 1.8), stoneMat);
      pil.position.set(sx, 5.4, -5.5);
      const cap = buildKyberClusterMesh(0.68, 1.65, kyberCyanMat);
      cap.position.set(sx, 11.4, -5.5);
      fallsG.add(pilPlinth, pil, cap);
    }
    this.group.add(fallsG);

    // 7. Ancient Je'daii Aqueduct crossing the highland river gorge (carved parapets + braced stone piers)
    const aqG = new THREE.Group();
    alignGroupToSphere(aqG, TYTHON_SPHERE_CENTER, TYTHON_SUNKEN_AQUEDUCT_POS, 0);
    const aqDeck = new THREE.Mesh(new THREE.BoxGeometry(10.4, 1.2, 34), stoneMat);
    aqDeck.position.y = 1.7;
    aqG.add(aqDeck);
    for (const rx of [-4.8, 4.8]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.95, 34), stoneDarkMat);
      rail.position.set(rx, 2.65, 0);
      aqG.add(rail);
    }
    for (const az of [-12, -4, 4, 12]) {
      const pierL = new THREE.Mesh(new THREE.BoxGeometry(2.2, 6.5, 2.8), stoneDarkMat);
      pierL.position.set(-4.0, -1.6, az);
      const pierR = new THREE.Mesh(new THREE.BoxGeometry(2.2, 6.5, 2.8), stoneDarkMat);
      pierR.position.set(4.0, -1.6, az);
      const capBeam = new THREE.Mesh(new THREE.BoxGeometry(11.2, 0.65, 3.1), bronzeMat);
      capBeam.position.set(0, 1.0, az);
      aqG.add(pierL, pierR, capBeam);
    }
    this.group.add(aqG);

    // 8. Downed Republic LAAT/i Gunship in wooded ravine
    const laatG = new THREE.Group();
    alignGroupToSphere(laatG, TYTHON_SPHERE_CENTER, TYTHON_LAAT_CRASH_POS, 0);
    const mountLaat = (m: THREE.Object3D) => {
      const b = new THREE.Box3().setFromObject(m);
      const sz = b.getSize(new THREE.Vector3());
      m.scale.setScalar(18 / Math.max(1, sz.z, sz.x));
      m.position.set(0, 2.2, 0);
      m.rotation.set(0.14, 0.85, -0.22);
      laatG.add(m);
    };
    const laatMdl = cloneFotgModel('laat');
    if (laatMdl) mountLaat(laatMdl);
    else if (!this.game.isUltraLowGraphics) {
      void loadFotgModel('laat', _isMobile, assetUrl('assets/fotg/')).then((loaded) => {
        if (loaded) mountLaat(loaded.clone(true));
      });
    }
    for (const [cx, cz] of [[-5, 6], [6, 5], [-4, -7]]) {
      const crate = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.2, 1.2), darkMetal);
      crate.position.set(cx, 0.6, cz);
      laatG.add(crate);
    }
    this.group.add(laatG);

    // 9. Kyber Crystal Arch Canyon on eastern ridge (sculpted masonry voussoir arches + multi-shard crystal clusters)
    const crysG = new THREE.Group();
    alignGroupToSphere(crysG, TYTHON_SPHERE_CENTER, TYTHON_CRYSTAL_ARCH_POS, 0.4);
    const crysDais = new THREE.Mesh(new THREE.CylinderGeometry(11.5, 13.8, 1.1, 18), [stoneDarkMat, mandalaFloor, stoneDarkMat]);
    crysDais.position.y = 0.45;
    crysG.add(crysDais);
    for (const az of [-6, 6]) {
      const arch = buildSculptedStoneArch(stoneMat, stoneDarkMat, bronzeMat, 9.5, 1.25);
      arch.position.set(0, 0.5, az);
      crysG.add(arch);
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const spire = buildKyberClusterMesh(0.75 + (i % 2) * 0.25, 2.1, kyberCyanMat);
      spire.position.set(Math.cos(a) * 6.5, 2.0, Math.sin(a) * 6.5);
      spire.rotation.y = a;
      crysG.add(spire);
    }
    this.group.add(crysG);

    // 10. Highland Je'daii Watchtower Citadel (stepped buttresses + crenellated parapet + Kyber beacon)
    const wtG = new THREE.Group();
    alignGroupToSphere(wtG, TYTHON_SPHERE_CENTER, TYTHON_WATCHTOWER_CITADEL_POS, 0);
    const wtBase = new THREE.Mesh(new THREE.CylinderGeometry(15.5, 18.0, 1.4, 16), [stoneDarkMat, mandalaFloor, stoneDarkMat]);
    wtBase.position.y = 0.6;
    const wtKeep = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5.8, 22, 8), stoneMat);
    wtKeep.position.set(0, 11.5, -5.5);
    const wtParapet = new THREE.Mesh(new THREE.CylinderGeometry(5.1, 4.5, 1.4, 8), stoneDarkMat);
    wtParapet.position.set(0, 22.1, -5.5);
    const wtCollar = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 4.8, 0.45, 8), bronzeMat);
    wtCollar.position.set(0, 18.0, -5.5);
    const wtBeacon = buildKyberClusterMesh(0.95, 1.7, kyberAmberMat);
    wtBeacon.position.set(0, 24.4, -5.5);
    wtG.add(wtBase, wtKeep, wtParapet, wtCollar, wtBeacon);
    this.group.add(wtG);

    // 11. Tythos Highland Pilgrim Village & Timber Pier (framed highland cottages + stone plinths + lantern posts)
    const vilG = new THREE.Group();
    alignGroupToSphere(vilG, TYTHON_SPHERE_CENTER, TYTHON_HIGHLAND_VILLAGE_POS, 0);
    const vilPlaza = new THREE.Mesh(new THREE.CylinderGeometry(18.0, 20.5, 0.9, 18), stoneMat);
    vilPlaza.position.y = 0.35;
    vilG.add(vilPlaza);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      const hx = Math.cos(a) * 11.5;
      const hz = Math.sin(a) * 11.5;
      const baseFoot = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.65, 4.7), stoneDarkMat);
      baseFoot.position.set(hx, 0.85, hz);
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(4.4, 3.2, 4.4), timberMat);
      cabin.position.set(hx, 2.4, hz);
      const beam = new THREE.Mesh(new THREE.BoxGeometry(4.65, 0.35, 4.65), bronzeMat);
      beam.position.set(hx, 3.9, hz);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(3.8, 2.1, 4), stoneDarkMat);
      roof.position.set(hx, 5.05, hz);
      roof.rotation.y = Math.PI * 0.25;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 2.1, 6), timberMat);
      post.position.set(hx * 0.72, 1.35, hz * 0.72);
      const lamp = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), kyberAmberMat);
      lamp.position.set(hx * 0.72, 2.52, hz * 0.72);
      vilG.add(baseFoot, cabin, beam, roof, post, lamp);
    }
    const pier = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.6, 12.0), timberMat);
    pier.position.set(0, 0.55, 19.0);
    for (const pz of [14.5, 19.5, 24.2]) {
      for (const px of [-1.7, 1.7]) {
        const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 2.8, 6), stoneDarkMat);
        piling.position.set(px, -0.2, pz);
        vilG.add(piling);
      }
    }
    vilG.add(pier);
    this.group.add(vilG);
  }

  private buildOrbitalCapitalFleet(isMobile: boolean): void {
    const cwGrp = new THREE.Group();
    cwGrp.name = 'tython-orbital-cw-fleet';
    const gcwGrp = new THREE.Group();
    gcwGrp.name = 'tython-orbital-gcw-fleet';
    this.orbitalCwGroup = cwGrp;
    this.orbitalGcwGroup = gcwGrp;

    const specs: {
      era: 'cw' | 'gcw';
      key: FotgModelKey;
      faction: 'alliance' | 'empire';
      name: string;
      targetMeters: number;
      latDeg: number;
      lonDeg: number;
      alt: number;
      speed: number;
      yawOffset: number;
      engineCol: number;
    }[] = [
      { era: 'cw', key: 'venator_republic', faction: 'alliance', name: 'Republic Venator Cruiser', targetMeters: 420, latDeg: 78, lonDeg: -22, alt: 980, speed: 0.012, yawOffset: Math.PI * 0.5, engineCol: 0x6ce8ff },
      { era: 'cw', key: 'venator_republic', faction: 'alliance', name: 'Republic Venator Flagship', targetMeters: 420, latDeg: 64, lonDeg: 58, alt: 1120, speed: 0.010, yawOffset: -Math.PI * 0.5, engineCol: 0x6ce8ff },
      { era: 'cw', key: 'arquitens', faction: 'alliance', name: 'Republic Arquitens Light Cruiser', targetMeters: 205, latDeg: 74, lonDeg: -82, alt: 920, speed: 0.016, yawOffset: Math.PI * 0.5, engineCol: 0x6ce8ff },
      { era: 'cw', key: 'arquitens', faction: 'alliance', name: 'Republic Arquitens Escort', targetMeters: 205, latDeg: 48, lonDeg: 132, alt: 1050, speed: -0.014, yawOffset: -Math.PI * 0.5, engineCol: 0x6ce8ff },
      { era: 'cw', key: 'cr90', faction: 'alliance', name: 'Republic CR90 Corvette', targetMeters: 150, latDeg: 82, lonDeg: 18, alt: 880, speed: 0.018, yawOffset: Math.PI * 0.5, engineCol: 0x52deff },

      { era: 'gcw', key: 'isd', faction: 'empire', name: 'Imperial Star Destroyer Dominator', targetMeters: 440, latDeg: 76, lonDeg: -15, alt: 1040, speed: 0.011, yawOffset: Math.PI * 0.5, engineCol: 0x66e4ff },
      { era: 'gcw', key: 'isd', faction: 'empire', name: 'Imperial Star Destroyer Chimaera', targetMeters: 440, latDeg: 58, lonDeg: 105, alt: 1220, speed: 0.009, yawOffset: -Math.PI * 0.5, engineCol: 0x66e4ff },
      { era: 'gcw', key: 'arquitens', faction: 'empire', name: 'Imperial Arquitens Cruiser', targetMeters: 210, latDeg: 71, lonDeg: 32, alt: 940, speed: 0.015, yawOffset: Math.PI * 0.5, engineCol: 0x66e4ff },
      { era: 'gcw', key: 'gozanti', faction: 'empire', name: 'Imperial Gozanti Cruiser', targetMeters: 74, latDeg: 81, lonDeg: -65, alt: 890, speed: 0.019, yawOffset: Math.PI * 0.5, engineCol: 0xffa64a },
      { era: 'gcw', key: 'homeone', faction: 'alliance', name: 'MC80 Home One Flagship', targetMeters: 390, latDeg: 62, lonDeg: -135, alt: 1280, speed: -0.010, yawOffset: -Math.PI * 0.5, engineCol: 0x52dcff },
      { era: 'gcw', key: 'nebulonb', faction: 'alliance', name: 'Rebel Nebulon-B Frigate', targetMeters: 210, latDeg: 69, lonDeg: -148, alt: 1180, speed: -0.012, yawOffset: -Math.PI * 0.5, engineCol: 0x52dcff },
      { era: 'gcw', key: 'cr90', faction: 'alliance', name: 'Rebel CR90 Blockade Runner', targetMeters: 150, latDeg: 54, lonDeg: -115, alt: 1080, speed: -0.015, yawOffset: -Math.PI * 0.5, engineCol: 0x52dcff },
    ];

    const attachShipModel = (holder: THREE.Group, s: (typeof specs)[number], mdl: THREE.Object3D) => {
      const box = new THREE.Box3().setFromObject(mdl);
      const sz = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(1, sz.x, sz.y, sz.z);
      mdl.scale.setScalar(s.targetMeters / maxDim);
      holder.add(mdl);
      attachCapitalEngineGlows(mdl, s.key, { color: s.engineCol, lite: isMobile, flareScale: 3.0 });
    };

    const activeSpecs = this.game.isUltraLowGraphics
      ? specs
          .filter((_, idx) => idx === 0 || idx === 5)
          .map((s) => (s.key === 'venator_republic' ? { ...s, key: 'venator' as FotgModelKey } : s))
      : specs;

    for (const s of activeSpecs) {
      const shipG = new THREE.Group();
      const orbitR = TYTHON_SPHERE_RADIUS + s.alt;
      const latRad = (s.latDeg * Math.PI) / 180;
      const lonRad = (s.lonDeg * Math.PI) / 180;
      const cLat = Math.cos(latRad);
      _v1.set(cLat * Math.sin(lonRad), Math.sin(latRad), cLat * Math.cos(lonRad)).normalize();
      shipG.position.copy(_v1).multiplyScalar(orbitR).add(TYTHON_SPHERE_CENTER);
      alignGroupToSphere(shipG, TYTHON_SPHERE_CENTER, shipG.position, s.yawOffset);

      const cached = cloneFotgModel(s.key);
      if (cached) {
        attachShipModel(shipG, s, cached);
      } else if (!this.game.isUltraLowGraphics) {
        void loadFotgModel(s.key, isMobile, assetUrl('assets/fotg/')).then((loaded) => {
          if (loaded) attachShipModel(shipG, s, loaded.clone(true));
        });
      }
      (s.era === 'cw' ? cwGrp : gcwGrp).add(shipG);
      this.orbitalCapitals.push({
        group: shipG,
        era: s.era,
        faction: s.faction,
        name: s.name,
        orbitR,
        latRad,
        lonRad,
        speed: s.speed,
        yawOffset: s.yawOffset,
      });
    }

    const gcw = this.isGcwEra();
    cwGrp.visible = !gcw;
    gcwGrp.visible = gcw;
    this.group.add(cwGrp, gcwGrp);
  }

  private buildOrbitalMoonAndGlobe(isMobile: boolean): void {
    // Physical, flyable & 360-deg landable Spherical Moon Ashla (R = 360m, 6-face cube-sphere) at TYTHON_ASHLA_CENTER
    const moonG = new THREE.Group();
    moonG.position.copy(TYTHON_ASHLA_CENTER);

    const shared = this.visShared;
    if (shared) {
      const moonMesh = createAshlaSphereMesh(shared, isMobile);
      moonG.add(moonMesh);
    }

    // Ruined Ancient Whills Obelisk Sanctuary aligned cleanly on Ashla's crest facing Tython (`TYTHON_ASHLA_SANCTUARY_DIR`)
    const ruinG = new THREE.Group();
    const localCrest = TYTHON_ASHLA_SANCTUARY_DIR.clone().multiplyScalar(ASHLA_SPHERE_BODY.surfaceRadiusAt(TYTHON_ASHLA_SANCTUARY_DIR));
    alignGroupToSphere(ruinG, new THREE.Vector3(0, 0, 0), localCrest, 0);
    const ruinStone = createTythonAncientMarbleMaterial(0xc0c8d4, 0.08, false);
    const ruinDarkStone = createTythonAncientMarbleMaterial(0x7c8694, 0.05, false);
    const ashlaMandala = getForceMandalaTopMaterial(0xc4ddf0, 0.66, 0.2, false);
    const ashlaBronze = createPbrMaterial('agedBronze', { color: 0x9c8866, roughness: 0.4, metalness: 0.74, fog: false });
    const ruinPad = new THREE.Mesh(new THREE.CylinderGeometry(20.5, 23.0, 0.9, 28), [ruinDarkStone, ashlaMandala, ruinDarkStone]);
    ruinPad.position.y = 0.25;
    const obPlinth = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5.1, 1.4, 8), ruinDarkStone);
    obPlinth.position.set(0, 0.85, -10);
    const obelisk = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 3.2, 26, 4), ruinStone);
    obelisk.position.set(0, 13.5, -10);
    const obCollar = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 1.55, 0.8, 4), ashlaBronze);
    obCollar.position.set(0, 26.2, -10);
    const crystalMat = createTythonKyberCrystalMaterial(0xa4efff, 0x4cc8ff, 1.25, false);
    const crystal = buildKyberClusterMesh(1.45, 1.75, crystalMat);
    crystal.add(createSoftGlowSprite(0x9cf2ff, 7.2, 0.72));
    crystal.position.set(0, 29.8, -10);
    this.ashlaObeliskCrystal = crystal;
    const ruinHalo = new THREE.Mesh(
      new THREE.RingGeometry(15.5, 16.4, 36).rotateX(-Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color: 0x78e8ff,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );
    ruinHalo.position.y = 0.72;
    ruinG.add(ruinPad, obPlinth, obelisk, obCollar, crystal, ruinHalo);

    // Fractured lunar colonnade pillars with carved plinths & capitals around the landing dais
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      const h = 4.5 + (i % 3) * 3.4;
      const pilG = new THREE.Group();
      pilG.position.set(Math.cos(a) * 18.2, 0, Math.sin(a) * 18.2);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(1.08, 1.25, 0.65, 8), ruinDarkStone);
      base.position.y = 0.32;
      const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.92, h, 8), ruinStone);
      pil.position.y = h * 0.5;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 0.82, 0.45, 8), ashlaBronze);
      cap.position.y = h + 0.1;
      if (i % 3 === 2) pilG.rotation.z = 0.14;
      pilG.add(base, pil, cap);
      ruinG.add(pilG);
    }
    moonG.add(ruinG);
    this.ashlaMoonGroup = moonG;
    this.group.add(moonG);
  }

  private initPoiRegistry(): void {
    this.poiMarkers = [
      { id: 'mace_home', name: "Mace's Cliffside Sanctuary", shortLabel: 'SANCTUARY HOME', pos: TYTHON_HOME_POS.clone(), radius: 48, kind: 'base' },
      { id: 'rebel_base', name: 'Mace Sanctuary & Rebel Base', shortLabel: 'REBEL BASE', pos: TYTHON_BASE_POS.clone(), radius: 95, kind: 'base' },
      { id: 'first_temple', name: 'Kaleth First Jedi Temple', shortLabel: 'JEDI TEMPLE', pos: TYTHON_FIRST_TEMPLE_POS.clone(), radius: 75, kind: 'temple' },
      { id: 'sith_temple', name: 'Ancient Sith Temple', shortLabel: 'SITH TEMPLE', pos: TYTHON_SITH_TEMPLE_POS.clone(), radius: 75, kind: 'temple' },
      { id: 'whills_temple', name: 'Whills Sanctuary Temple', shortLabel: 'WHILLS TEMPLE', pos: TYTHON_WHILLS_TEMPLE_POS.clone(), radius: 75, kind: 'temple' },
      { id: 'monolith', name: 'Far-Side Monolith Summit', shortLabel: 'MONOLITH', pos: TYTHON_MONOLITH_POS.clone(), radius: 95, kind: 'temple' },
      { id: 'seeing_stone', name: 'Tython Seeing Stone Summit', shortLabel: 'SEEING STONE', pos: TYTHON_SEEING_STONE_POS.clone(), radius: 85, kind: 'temple' },
      { id: 'podrace_start', name: 'Podrace Canyon Start', shortLabel: 'PODRACE CANYON', pos: TYTHON_PODRACE_START.clone(), radius: 75, kind: 'landmark' },
      { id: 'venator_wreck', name: 'Crashed Republic Venator', shortLabel: 'VENATOR WRECK', pos: TYTHON_VENATOR_WRECK_POS.clone(), radius: 120, kind: 'landmark' },
      { id: 'relay_spire', name: 'Imperial Relay Spire', shortLabel: 'RELAY SPIRE', pos: TYTHON_RELAY_SPIRE_POS.clone(), radius: 85, kind: 'landmark' },
      { id: 'lighthouse', name: 'Tython Coastal Lighthouse', shortLabel: 'LIGHTHOUSE', pos: TYTHON_LIGHTHOUSE_POS.clone(), radius: 70, kind: 'landmark' },
      { id: 'stone_circle', name: 'Ancient Standing Stone Circle', shortLabel: 'STONE CIRCLE', pos: TYTHON_STONE_CIRCLE_POS.clone(), radius: 70, kind: 'landmark' },
      { id: 'waterfall_shrine', name: 'Kaleth Falls Meditation Shrine', shortLabel: 'FALLS SHRINE', pos: TYTHON_WATERFALL_SHRINE_POS.clone(), radius: 66, kind: 'temple' },
      { id: 'sunken_aqueduct', name: "Ancient Je'daii Aqueduct", shortLabel: 'AQUEDUCT', pos: TYTHON_SUNKEN_AQUEDUCT_POS.clone(), radius: 68, kind: 'landmark' },
      { id: 'laat_crash', name: 'Downed Republic LAAT/i Gunship', shortLabel: 'LAAT WRECK', pos: TYTHON_LAAT_CRASH_POS.clone(), radius: 66, kind: 'landmark' },
      { id: 'crystal_arch', name: 'Kyber Crystal Arch Canyon', shortLabel: 'CRYSTAL ARCH', pos: TYTHON_CRYSTAL_ARCH_POS.clone(), radius: 70, kind: 'landmark' },
      { id: 'watchtower_citadel', name: "Highland Je'daii Watchtower", shortLabel: 'WATCHTOWER', pos: TYTHON_WATCHTOWER_CITADEL_POS.clone(), radius: 70, kind: 'temple' },
      { id: 'highland_village', name: 'Tythos Highland Village', shortLabel: 'HIGHLAND VILLAGE', pos: TYTHON_HIGHLAND_VILLAGE_POS.clone(), radius: 82, kind: 'landmark' },
      { id: 'ashla_moon', name: 'Abandoned Moon Ashla', shortLabel: 'ASHLA MOON', pos: TYTHON_ASHLA_RUINS_POS.clone(), radius: 220, kind: 'moon' },
      ...TYTHON_TOWN_SPECS.map((t): TythonPoiMarker => ({
        id: t.id,
        name: t.name,
        shortLabel: t.name.toUpperCase(),
        pos: t.pos.clone(),
        radius: 85,
        kind: 'town',
      })),
      ...TYTHON_SPACEPORT_SPECS.map((s): TythonPoiMarker => ({
        id: s.id,
        name: s.name,
        shortLabel:
          s.id === 'east_spaceport'
            ? 'EAST SPACEPORT'
            : s.id === 'south_spaceport'
              ? 'SOUTH SPACEPORT'
              : 'FAR SPACEPORT',
        pos: s.pos.clone(),
        radius: 110,
        kind: 'spaceport',
      })),
    ];
  }

  private buildTiePatrols(): void {
    // 2 Squadrons of 4 air-patrol fighters: V-Wings during Clone Wars arrival -> TIE Fighters in Galactic Civil War!
    for (let sq = 0; sq < 2; sq++) {
      for (let slot = 0; slot < 4; slot++) {
        const g = new THREE.Group();
        const builtVw = buildFotgFighterMesh('vwing', true) ?? buildRogueLiteFighterMesh('vwing');
        const builtTie = buildFotgFighterMesh('tie_fighter', true) ?? buildRogueLiteFighterMesh('tie_fighter');
        const vwingMesh = builtVw.model;
        const tieMesh = builtTie.model;
        tieMesh.visible = false;
        g.add(vwingMesh, tieMesh);
        this.group.add(g);
        this.tieUnits.push({
          group: g,
          vwingMesh,
          tieMesh,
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
    // Park a dedicated playable Anakin Podracer at Tython's Podrace Canyon Start (lat +50, lon +10)
    this.tythonPodracer = new Podracer(
      this.game,
      TYTHON_PODRACE_START.x,
      TYTHON_PODRACE_START.z,
      0,
    );
    this.tythonPodracer.group.visible = false;
    this.game.hovers.push(this.tythonPodracer);

    // 14 Glowing Spherical Podrace Checkpoint Arches + Emerald Boost Pads (3.8 km closed canyon circuit)
    // STRICTLY HIDDEN (visible = false) until player explicitly starts the Podrace Challenge via [F] / [Y]!
    for (let i = 0; i < TYTHON_PODRACE_SPHERE_DIRS.length; i++) {
      const gDir = TYTHON_PODRACE_SPHERE_DIRS[i];
      const nDir = TYTHON_PODRACE_SPHERE_DIRS[(i + 1) % TYTHON_PODRACE_SPHERE_DIRS.length];
      const surfR = Math.max(TYTHON_SPHERE_RADIUS + 2.0, TYTHON_SPHERE_BODY.surfaceRadiusAt(gDir));
      const gPos = gDir.clone().multiplyScalar(surfR).add(TYTHON_SPHERE_CENTER);
      const nPos = surfacePos(TYTHON_SPHERE_BODY, nDir);
      const yaw = sphereTangentYaw(gDir, _v1.subVectors(nPos, gPos));

      const mat = new THREE.MeshBasicMaterial({
        color: i === 0 ? 0xffd250 : 0x58e4ff,
        transparent: true,
        opacity: i === 0 ? 0.85 : 0.45,
        blending: THREE.AdditiveBlending,
      });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(11, 0.55, 8, 28, Math.PI), mat);
      alignGroupToSphere(ring, TYTHON_SPHERE_CENTER, gDir.clone().multiplyScalar(surfR + 0.5).add(TYTHON_SPHERE_CENTER), yaw);
      ring.visible = false;
      this.group.add(ring);

      this.podraceGateMeshes.push({ pos: gPos, ring, mat });

      if (i % 3 === 1) {
        const pad = new THREE.Mesh(
          new THREE.BoxGeometry(8.5, 0.25, 14),
          new THREE.MeshBasicMaterial({ color: 0x42ff94, transparent: true, opacity: 0.72 }),
        );
        alignGroupToSphere(pad, TYTHON_SPHERE_CENTER, gDir.clone().multiplyScalar(surfR + 0.3).add(TYTHON_SPHERE_CENTER), yaw);
        pad.visible = false;
        this.group.add(pad);
        this.podracePadMeshes.push(pad);
        this.boostPads.push(gPos.clone());
      }
    }

    // 3 AI Rival Podracers (using curated AAA Blender GLBs sebulba/teemto/bumpy with textured fallback until loaded)
    const rivalSpecs: { name: string; glId: string; primary: number; accent: number; speed: number; latOff: number }[] = [
      { name: 'Sebulba Dug', glId: 'sebulba', primary: 0xe66824, accent: 0xffd058, speed: 84, latOff: -4.2 },
      { name: 'Teemto Pagalies', glId: 'teemto', primary: 0x2ea874, accent: 0x62f6ff, speed: 79, latOff: 4.2 },
      { name: 'Ark Bumpy Roose', glId: 'bumpy', primary: 0xc83244, accent: 0xff9468, speed: 74, latOff: 0.0 },
    ];
    const isMob = this.game.isMobileGraphics || this.game.input.isMobile;
    const ultraLow = this.game.isUltraLowGraphics;
    const attachRivalGlb = (
      rg: THREE.Group,
      fallback: THREE.Group,
      parts: NonNullable<ReturnType<typeof clonePodracerParts>>,
      glId: string,
    ) => {
      const engScale = glId === 'sebulba' ? 1.08 : 1.0;
      parts.cockpit.position.set(0, -0.1, -2.2);
      parts.engineL.position.set(-1.75, 0.06, 3.8);
      parts.engineR.position.set(1.75, 0.06, 3.8);
      if (parts.fanL) {
        parts.fanL.position.set(0, 0, 1.38 * engScale);
        parts.engineL.add(parts.fanL);
      }
      if (parts.fanR) {
        parts.fanR.position.set(0, 0, 1.38 * engScale);
        parts.engineR.add(parts.fanR);
      }
      rg.add(parts.cockpit, parts.engineL, parts.engineR);
      fallback.visible = false;
    };
    this.podraceRivals = [];
    for (let ri = 0; ri < rivalSpecs.length; ri++) {
      const rs = rivalSpecs[ri];
      const rg = new THREE.Group();
      const fb = new THREE.Group();
      const hullMat = createPbrMaterial('republicArmor', { color: rs.primary, roughness: 0.36, metalness: 0.58 });
      const engMat = createPbrMaterial('imperialDarkSteel', { color: 0x383e48, roughness: 0.42, metalness: 0.72 });
      const glowMat = new THREE.MeshBasicMaterial({ color: rs.accent });
      const pod = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.9, 2.8), hullMat);
      pod.position.set(0, 0.5, -2.2);
      const engL = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.54, 4.6, 10).rotateX(Math.PI * 0.5), engMat);
      engL.position.set(-1.75, 0.65, 3.8);
      const engR = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.54, 4.6, 10).rotateX(Math.PI * 0.5), engMat);
      engR.position.set(1.75, 0.65, 3.8);
      fb.add(pod, engL, engR);

      // Persistent glowing energy binder & thruster jets shared with GLB mode
      const binder = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.14, 0.14), glowMat);
      binder.position.set(0, 0.25, 4.4);
      const jetL = new THREE.Mesh(new THREE.ConeGeometry(0.42, 2.2, 8).rotateX(-Math.PI * 0.5), glowMat);
      jetL.position.set(-1.75, 0.2, 1.3);
      const jetR = new THREE.Mesh(new THREE.ConeGeometry(0.42, 2.2, 8).rotateX(-Math.PI * 0.5), glowMat);
      jetR.position.set(1.75, 0.2, 1.3);
      rg.add(fb, binder, jetL, jetR);

      const cachedParts = clonePodracerParts(rs.glId, isMob);
      if (cachedParts) {
        attachRivalGlb(rg, fb, cachedParts, rs.glId);
      } else if (!ultraLow) {
        void loadPodracerModel(rs.glId, isMob).then(() => {
          const loaded = clonePodracerParts(rs.glId, isMob);
          if (loaded) attachRivalGlb(rg, fb, loaded, rs.glId);
        });
      }

      rg.visible = false;
      this.group.add(rg);
      this.podraceRivals.push({
        name: rs.name,
        mesh: rg,
        t: 0.014 + ri * 0.012,
        lap: 1,
        speed: rs.speed,
        latOff: rs.latOff,
      });
    }
  }

  private syncPodraceCircuitVisibility(): void {
    if (this.podraceVisSynced === this.podraceActive) return;
    this.podraceVisSynced = this.podraceActive;
    for (const gm of this.podraceGateMeshes) {
      gm.ring.visible = this.podraceActive;
    }
    for (const pad of this.podracePadMeshes) {
      pad.visible = this.podraceActive;
    }
    for (const rv of this.podraceRivals) {
      rv.mesh.visible = this.podraceActive;
    }
  }

  public isNearPodraceStart(): boolean {
    if (!this.active || this.podraceActive) return false;
    const p = this.game.player;
    const hv = this.game.activeHover;
    if (p.mode !== 'hover' || !hv || (hv !== this.tythonPodracer && hv !== this.basePodracer)) {
      return false;
    }
    return hv.pos.distanceTo(TYTHON_PODRACE_START) < 28;
  }

  public startPodraceChallenge(): boolean {
    if (!this.isNearPodraceStart() || this.podraceGateMeshes.length === 0) return false;
    this.podraceActive = true;
    this.podraceGateIdx = 1;
    this.podraceLap = 1;
    this.podraceTime = 0;
    for (let ri = 0; ri < this.podraceRivals.length; ri++) {
      const rv = this.podraceRivals[ri];
      rv.t = 0.015 + ri * 0.012;
      rv.lap = 1;
    }
    this.syncPodraceCircuitVisibility();
    this.game.audio.dialogueChime('open');
    this.game.hud.toast(`TYTHON PODRACE (${this.podraceTotalLaps} LAPS) -- Beat 3 Rivals through 14 canyon gates!`, '#ffd868');
    return true;
  }

  private buildAtAtBossArena(): void {
    // Sea boulders along Western Basalt Cliffs for tactical cover against AT-AT chin-blasters!
    const rockMat = createTythonWeatheredStoneMaterial(0x525760, 0.18, 0.25);
    const boulderOffsets: [number, number, number][] = [
      [18, 12, 3.6],
      [28, -10, 4.2],
      [10, -24, 3.8],
      [34, 24, 4.0],
      [-8, 28, 4.4],
      [44, 4, 3.4],
    ];
    for (const [ox, oz, rad] of boulderOffsets) {
      const bPos = offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_ATAT_CLIFF.dir, ox, oz, rad * 0.45, false);
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(rad, 1), rockMat);
      rock.scale.set(1.2, 0.85, 1.0);
      const ledge = new THREE.Mesh(new THREE.DodecahedronGeometry(rad * 0.64, 1), rockMat);
      ledge.position.set(rad * 0.48, -rad * 0.22, rad * 0.26);
      ledge.rotation.set(0.4, 0.8, 0.2);
      rock.add(ledge);
      alignGroupToSphere(rock, TYTHON_SPHERE_CENTER, bPos, ox * 0.13);
      rock.castShadow = !this.game.input.isMobile;
      rock.receiveShadow = true;
      this.group.add(rock);
    }

    // Massive Imperial AT-AT Walker (14-bone GPU articulated rig normalized to ~22.5m tall, feet cleanly at Y=0)
    this.atatGroup.add(this.atatPivot);
    const gpuAtAt = createAtAtRig();
    if (gpuAtAt) {
      const scale = 22.5 / 44.08;
      gpuAtAt.root.scale.setScalar(scale);
      this.atatRig = gpuAtAt;
      this.atatPivot.add(gpuAtAt.root);
    } else {
      // Crisp textured procedural AT-AT fallback
      const hullMat = createPbrMaterial('imperialSteel', { color: 0x8e96a0, roughness: 0.52, metalness: 0.5 });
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

    // Invisible anchors marking front knee actuators for Phase 1 targeting (clean visual without glowing rings)
    this.atatKneeBeaconL = new THREE.Object3D();
    this.atatKneeBeaconL.position.set(-3.2, 5.4, 5.2);
    this.atatKneeBeaconR = new THREE.Object3D();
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
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_REBEL_BASE.dir, 0, 95, 18),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_HOME.dir, -25, 35, 16),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_FIRST_TEMPLE.dir, 0, 0, 22),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_LIGHTHOUSE.dir, 40, -40, 20),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_WHILLS_TEMPLE.dir, 30, -35, 22),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_VENATOR_WRECK.dir, -40, 20, 24),
    ];
    this.birds = new TythonBirdFlock(this.game.input.isMobile ? 16 : 28, birdAnchors, () => this.rnd());
    this.group.add(this.birds.group);

    // Coastal bay fish schools placed radially at Tython sea level (oceanRadius - 1.2) across multiple continents!
    const makeSeaBayCenter = (anchorDir: THREE.Vector3, eastM: number, southM: number): THREE.Vector3 => {
      const d = offsetDirOnSphere(TYTHON_SPHERE_BODY, anchorDir, eastM, southM, new THREE.Vector3());
      return d.multiplyScalar(TYTHON_SPHERE_BODY.oceanRadius - 1.2).add(TYTHON_SPHERE_CENTER);
    };
    const fishBays: TythonFishBaySpec[] = [
      { center: makeSeaBayCenter(POI_REBEL_BASE.dir, 140, 150), radiusX: 46, radiusZ: 34, count: 14 },
      { center: makeSeaBayCenter(POI_LIGHTHOUSE.dir, -85, 95), radiusX: 48, radiusZ: 34, count: 14 },
      { center: makeSeaBayCenter(POI_WHILLS_TEMPLE.dir, 130, 145), radiusX: 44, radiusZ: 32, count: 12 },
      { center: makeSeaBayCenter(POI_ATAT_CLIFF.dir, -125, -90), radiusX: 44, radiusZ: 32, count: 12 },
    ];
    this.fish = new TythonFishSchools(
      fishBays,
      [],
      tythonHeight,
      this.game.input.isMobile,
      () => this.rnd(),
      TYTHON_SPHERE_BODY,
    );
    this.group.add(this.fish.group);

    // Radially grounded Tythonian Stag herds across North, West & South continents!
    const stagSpawns: THREE.Vector3[] = [
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_REBEL_BASE.dir, -95, -55, 0),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_REBEL_BASE.dir, -120, -80, 0),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_HOME.dir, -50, -45, 0),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_HOME.dir, -72, -30, 0),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_REBEL_BASE.dir, 92, -64, 0),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_REBEL_BASE.dir, 118, -42, 0),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_WHILLS_TEMPLE.dir, -65, 58, 0),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_WHILLS_TEMPLE.dir, -88, 36, 0),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_STONE_CIRCLE.dir, 54, -48, 0),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_STONE_CIRCLE.dir, 78, -28, 0),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_VENATOR_WRECK.dir, 82, 62, 0),
      offsetPosOnSphere(TYTHON_SPHERE_BODY, POI_ATAT_CLIFF.dir, 72, -68, 0),
    ];
    this.stags = new TythonStagHerd(stagSpawns, tythonHeight, () => this.rnd(), TYTHON_SPHERE_BODY);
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

    // 5 Towns
    for (let i = 0; i < this.towns.length; i++) {
      const t = this.towns[i];
      t.liberated = !!this.progress.townsLiberated[i];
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

    // 2 Imperial Spaceports
    const spProg = this.progress.spaceportsLiberated ?? [];
    for (let i = 0; i < this.spaceports.length; i++) {
      const sp = this.spaceports[i];
      sp.liberated = !!spProg[i];
      sp.impBanner.visible = !sp.liberated;
      sp.rebBanner.visible = sp.liberated;
      (sp.beaconBeam.material as THREE.MeshBasicMaterial).color.setHex(sp.liberated ? 0x4ae6ff : 0xff4238);
      for (const u of sp.units) {
        if (sp.liberated) {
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
      const groundFloor = Math.max(tythonHeight(ax, az), TYTHON_WATER_Y - 1.5);
      if (this.atatRig) {
        this.atatPos.set(ax, groundFloor, az);
        this.atatGroup.position.copy(this.atatPos);
        this.atatGroup.rotation.set(0, this.atatYaw, 0);
        this.atatPivot.rotation.set(0, 0, 0);
        this.atatPivot.position.set(0, 0, 0);
        this.atatRig.update({ walkPhase: 0, strideAmp: 0, headYaw: 0, headPitch: 0.25, collapse: 1, collapseStyle: 'side', collapseDir: 1 });
      } else {
        this.atatPos.set(ax, groundFloor + 4.4, az);
        this.atatGroup.position.copy(this.atatPos);
        this.atatGroup.rotation.set(0, this.atatYaw, 0);
        this.atatPivot.rotation.set(0, 0, 1.48);
      }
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
      if (this.monolithThrawn && this.monolithGroup) {
        this.monolithThrawnPos.copy(this.monolithGroup.localToWorld(new THREE.Vector3(0, 0.7, -8)));
        this.monolithThrawnVel.set(0, 0, 0);
        this.monolithThrawnState = 'idle';
        alignGroupToSphere(this.monolithThrawn.group, TYTHON_SPHERE_CENTER, this.monolithThrawnPos, 0);
        this.monolithThrawn.group.visible = true;
      }
    }

    // Apply Clone Wars vs Galactic Civil War enemies & sky patrols
    this.syncEraVisuals();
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
        bs.ship.placeLandedOnSphere(TYTHON_SPHERE_BODY, bs.padDir, bs.yaw);
      }
    }
    // Keep only Mace's Purple Eta-2 at Base on initial Tython story arrival; reveal base hovercraft as Rebel Base expands
    if (this.baseSpeederBike) {
      this.baseSpeederBike.group.visible = this.freeRoamMode || tier >= 1;
    }
    if (this.basePodracer) {
      this.basePodracer.group.visible = this.freeRoamMode || tier >= 2;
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

  private recordTutorialParry(perfect: boolean, dodged = false): void {
    if (this.firstTempleStage !== 'tutorial') return;
    this.tutorialParries++;
    this.game.hud.toast(
      `${dodged ? 'Red Glint Dodge' : perfect ? 'Blue Glint Parry' : 'Saber Block'} (${Math.min(2, this.tutorialParries)}/2)!`,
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
      this.game.hud.toast('STANCE & GLINT COMBAT MASTERED! Defeat the Chiss Inquisitors!', '#ffe078');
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
          this.game.fx.burst(pl.pos.clone().addScaledVector(POI_WHILLS_TEMPLE.dir, 4.8), 0xffe478, 38, 12, { life: 0.65 });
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
          _vUp.subVectors(this.darthJarJar.pos, TYTHON_SPHERE_CENTER).normalize();
          const toBoss = _v2.copy(this.darthJarJar.pos).addScaledVector(_vUp, 1.5).sub(sh.prop.pos).normalize();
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
          this.game.hud.toast(
            this.isGcwEra() ? 'Imperial TIE Patrol Destroyed!' : 'Republic V-Wing Patrol Destroyed!',
            '#80f0ff',
          );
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

    if (this.isNearPodraceStart()) {
      return `[<b>${btn}</b>] Start Tython Podrace Challenge`;
    }

    if (p.mode === 'foot') {
      // Mace's Cliffside Home Lightsaber Workbench
      if (p.pos.distanceTo(TYTHON_WORKBENCH_POS) < 4.8) {
        return `[<b>${btn}</b>] Fallen-Order Lightsaber Workbench`;
      }
      // First Temple Slumped B1 Battle Droid
      if (this.firstTempleStage === 'salvage') {
        const b1World = TYTHON_FIRST_TEMPLE_POS.clone().add(new THREE.Vector3(0, 1.4, 6.2));
        if (p.pos.distanceTo(b1World) < 6.2) {
          return `Press <b>${btn}</b> - Salvage B1 Battle Droid Arm`;
        }
      }
      // Ancient Sith Temple Thrawn Hologram
      if (!this.progress.sithTempleDone && p.pos.distanceTo(TYTHON_SITH_TEMPLE_POS) < 9.5) {
        return `Press <b>${btn}</b> - Inspect Grand Admiral Thrawn Hologram Transmission`;
      }
      // Whills Sanctuary fallback interaction when all 3 pillars are aligned
      if (!this.progress.whillsTempleDone && this.whillsPillars.every((x) => x.aligned) && p.pos.distanceTo(TYTHON_WHILLS_TEMPLE_POS) < 18) {
        return `Press <b>${btn}</b> - Commune with the Whills Lorekeeper Echo`;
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
          : 'Switch to Heavy Stance [4] (Crossguard) to shatter his double-blade Posture, Blue-Glint Parry his strikes, and Red-Glint Dodge his Force Leap slams!';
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

    const fmtArc = (targetPos: THREE.Vector3): string => {
      const fp = this.game.focusPos();
      const dA = _v1.subVectors(fp, TYTHON_SPHERE_CENTER).normalize();
      const dB = _v2.subVectors(targetPos, TYTHON_SPHERE_CENTER).normalize();
      const m = greatCircleArcMeters(TYTHON_SPHERE_BODY, dA, dB);
      return m >= 1000 ? `${(m / 1000).toFixed(1)} KM` : `${Math.round(m)} M`;
    };

    if (this.firstTempleStage === 'tutorial') {
      return {
        stageTag: 'ACT III // STANCE & GLINT TUTORIAL',
        title: 'Master 4-Stance Counters, Blue/Red Glint & Blaster Deflect',
        detail: `Water/Moon [2/4] Deflect Scouts (${Math.min(2, this.tutorialDeflects)}/2) | Stone [1] vs Twelfth Brother & Wind [3] vs Eleventh Sister: Tap RMB/L2 on Blue Glint or C/Circle on Red Glint (${Math.min(2, this.tutorialParries)}/2).`,
        progressLabel: 'STANCE MASTERY',
        progressPct: Math.round(((Math.min(2, this.tutorialDeflects) + Math.min(2, this.tutorialParries)) / 4) * 100),
        waypoint: TYTHON_FIRST_TEMPLE_POS.clone().addScaledVector(POI_FIRST_TEMPLE.dir, 3),
        waypointLabel: 'INQUISITORS',
        completed: false,
      };
    }

    if (this.firstTempleStage === 'duel') {
      return {
        stageTag: 'ACT III // CHISS INQUISITORS AMBUSH',
        title: 'Defeat Eleventh Sister & Twelfth Brother',
        detail: 'Switch between Stone [1] (1-Blade), Wind [3] (2-Blade), and Water/Moon [2/4] (Blasters) to shatter their White Posture bars!',
        waypoint: TYTHON_FIRST_TEMPLE_POS.clone().addScaledVector(POI_FIRST_TEMPLE.dir, 3),
        waypointLabel: 'FIRST TEMPLE',
        completed: false,
      };
    }

    if (this.podraceActive) {
      const nextG = this.podraceGateMeshes[this.podraceGateIdx];
      const gDir = nextG ? _v1.subVectors(nextG.pos, TYTHON_SPHERE_CENTER).normalize() : POI_PODRACE_START.dir;
      return {
        stageTag: 'TYTHON PODRACE CIRCUIT',
        title: `Lap ${this.podraceLap + 1}/1 - Gate ${this.podraceGateIdx + 1}/${this.podraceGateMeshes.length} (${this.podraceTime.toFixed(1)}s)`,
        detail: 'Race through Tython canyon and coastline checkpoint arches! Hit emerald pads for boost!',
        progressLabel: 'COURSE PROGRESS',
        progressPct: Math.round((this.podraceGateIdx / this.podraceGateMeshes.length) * 100),
        waypoint: nextG ? nextG.pos.clone().addScaledVector(gDir, 6) : null,
        waypointLabel: `GATE ${this.podraceGateIdx + 1}`,
        completed: false,
      };
    }

    if (this.freeRoamMode) {
      const portsDone = this.spaceports.filter((s) => s.liberated).length;
      return {
        stageTag: 'TYTHON FREE ROAM // REBEL BASE TIER 7/7',
        title: 'Explore Planet Tython & Orbital Moon Ashla',
        detail: `Towns: ${townsDone}/${this.towns.length} | Spaceports: ${portsDone}/${this.spaceports.length} | Seeing Stone, Temples, Podracer & seamless 360-deg flight to Ashla active.`,
        waypoint: null,
        completed: false,
      };
    }

    if (!this.progress.firstTempleDone) {
      return {
        stageTag: `ACT III // TYTHON (BASE TIER ${tier}/7)`,
        title: 'Visit the First Temple of Tython',
        detail: 'Walk, ride or fly from Mace Cliffside Sanctuary to the First Temple to salvage your Battle-Droid arm.',
        waypoint: TYTHON_FIRST_TEMPLE_POS.clone().addScaledVector(POI_FIRST_TEMPLE.dir, 10),
        waypointLabel: `FIRST TEMPLE ${fmtArc(TYTHON_FIRST_TEMPLE_POS)}`,
        completed: false,
      };
    }

    if (!this.progress.sithTempleDone) {
      return {
        stageTag: `ACT III // TYTHON (BASE TIER ${tier}/7 | TOWNS ${townsDone}/${this.towns.length})`,
        title: 'Investigate the Ancient Sith Temple',
        detail: 'Fly across the eastern highlands to intercept an Imperial holographic transmission. Liberate occupied towns to grow your Rebel Base!',
        waypoint: TYTHON_SITH_TEMPLE_POS.clone().addScaledVector(POI_SITH_TEMPLE.dir, 12),
        waypointLabel: `SITH TEMPLE ${fmtArc(TYTHON_SITH_TEMPLE_POS)}`,
        completed: false,
      };
    }

    if (!this.progress.whillsTempleDone) {
      const aligned = this.whillsPillars.filter((p) => p.aligned).length;
      return {
        stageTag: `ACT III // TYTHON (BASE TIER ${tier}/7 | TOWNS ${townsDone}/${this.towns.length})`,
        title: `Unlock the Whills Sanctuary (${aligned}/3 Pillars)`,
        detail: 'Travel to the misty highland Whills Sanctuary and Force Push all 3 Resonance Pillars into alignment.',
        progressLabel: 'RESONANCE PILLARS',
        progressPct: Math.round((aligned / 3) * 100),
        waypoint: TYTHON_WHILLS_TEMPLE_POS.clone().addScaledVector(POI_WHILLS_TEMPLE.dir, 12),
        waypointLabel: `WHILLS TEMPLE ${fmtArc(TYTHON_WHILLS_TEMPLE_POS)}`,
        completed: false,
      };
    }

    if (!this.progress.atatDefeated) {
      return {
        stageTag: `ACT III FINALE // TYTHON (BASE TIER ${tier}/7)`,
        title: 'Confront the Imperial AT-AT on the Western Cliffs',
        detail: 'An Imperial AT-AT Walker is assaulting the stormy western coastal cliffs! Dismount on the ridge and bring it down with the Force!',
        waypoint: TYTHON_ATAT_CLIFF_POS.clone().addScaledVector(POI_ATAT_CLIFF.dir, 16),
        waypointLabel: `AT-AT BOSS ${fmtArc(TYTHON_ATAT_CLIFF_POS)}`,
        completed: false,
      };
    }

    if (!this.progress.act4Completed) {
      return {
        stageTag: `ACT III COMPLETE // ASCEND TO ACT IV (BASE TIER ${tier}/7)`,
        title: 'Ascend to the Tython Far-Side Monolith',
        detail: `Towns Liberated: ${townsDone}/${this.towns.length} | Fly across the globe to the Far-Side Obsidian Monolith summit to confront the Shadow Master!`,
        waypoint: TYTHON_MONOLITH_POS.clone().addScaledVector(POI_MONOLITH.dir, 28),
        waypointLabel: `ACT IV MONOLITH ${fmtArc(TYTHON_MONOLITH_POS)}`,
        completed: false,
      };
    }

    return {
      stageTag: `CAMPAIGN COMPLETE // TYTHON FREE-ROAM (BASE TIER ${tier}/7)`,
      title: 'Master of the Whills - Tython Free-Roam',
      detail: `Acts I - IV Cleared | Towns: ${townsDone}/${this.towns.length} | Podrace: ${this.progress.podraceDone ? 'Cleared' : 'Ready'} | Fly all unlocked Rebel ships & explore Tython freely!`,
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
      mandatory: true,
      nodes: {
        salvage: {
          id: 'salvage',
          speaker: 'MACE WINDU',
          title: 'Forged in Exile',
          text: 'Kneeling beside a weathered Clone Wars B1 Battle Droid slumped against the mossy altar, Mace channels the Force through the severed durasteel forearm. Servos click alive and bronze pistons lock into his charred left sleeve.',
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
              label: 'Raise your White Lightsaber Staff (Begin 4-Stance & Glint Combat Tutorial)',
              delta: 0,
              nextId: null,
            },
          ],
        },
      },
      onComplete: () => {
        // Equip Battle-Droid prosthetic left arm & ignite White Lightsaber Staff
        this.progress.droidArmEquipped = true;
        this.progress.samuraiOutfitEquipped = false;
        const mSkin = this.game.player.avatar.maceWinduSkin;
        if (mSkin) {
          mSkin.setProstheticDroidArm(true);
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
    this.game.input.exitLock();

    const tree: DialogueTree = {
      id: 'tython_first_temple_choice',
      location: 'TYTHON // FIRST TEMPLE COURTYARD',
      startId: 'yield',
      mandatory: true,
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
        this.firstTempleStage = 'done';
        this.progress.firstTempleDone = true;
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
      mandatory: true,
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
        this.syncEraVisuals();
        this.announceRebelBaseUpgrade();
        this.onMilestoneSaved?.(6, 'Sith Temple Investigated - Rebel X-Wing Unlocked at Base!');
        this.game.hud.toast('GALACTIC CIVIL WAR ERA: Imperial TIE Fighters & Scout Troopers now patrol Tython!', '#ff9a62');
      },
      onDismiss: () => {
        this.sithHoloTriggered = false;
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
      mandatory: true,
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
      onDismiss: () => {
        this.whillsDialogueOpened = false;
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
    const atDir = offsetDirOnSphere(TYTHON_SPHERE_BODY, POI_ATAT_CLIFF.dir, -10, 0, new THREE.Vector3());
    surfacePos(TYTHON_SPHERE_BODY, atDir, 0, this.atatPos);
    alignGroupToSphere(this.atatGroup, TYTHON_SPHERE_CENTER, this.atatPos, this.atatYaw);
    this.atatPivot.rotation.set(0, 0, 0);
    this.atatPivot.position.set(0, 0, 0);
    this.atatWalkPhase = 0;
    this.atatRig?.reset();
    this.atatGroup.visible = true;
    this.atatKneeBeaconL.visible = true;
    this.atatKneeBeaconR.visible = true;
    this.game.cam.shake(0.45);
    this.game.audio.atatLaser(this.atatPos);
    this.onMilestoneSaved?.(8, 'BOSS ENCOUNTER: Imperial AT-AT Walker on Tython Western Cliffs!');
  }

  private checkSpaceportLiberation(portIdx: number): void {
    const sp = this.spaceports[portIdx];
    if (!sp || sp.liberated) return;
    if (sp.units.every((u) => !u.alive)) {
      sp.liberated = true;
      if (!this.progress.spaceportsLiberated) this.progress.spaceportsLiberated = [false, false, false];
      while (this.progress.spaceportsLiberated.length < TYTHON_SPACEPORT_SPECS.length) {
        this.progress.spaceportsLiberated.push(false);
      }
      this.progress.spaceportsLiberated[portIdx] = true;
      sp.impBanner.visible = false;
      sp.rebBanner.visible = true;
      (sp.beaconBeam.material as THREE.MeshBasicMaterial).color.setHex(0x4ae6ff);
      _vUp.subVectors(sp.pos, TYTHON_SPHERE_CENTER).normalize();
      this.game.fx.burst(sp.pos.clone().addScaledVector(_vUp, 14), 0x62e8ff, 72, 20, { life: 0.95 });
      this.game.fx.burst(sp.pos.clone().addScaledVector(_vUp, 14), 0xffd868, 48, 16, { life: 0.85 });
      this.game.audio.dialogueChime('light');
      this.game.hud.toast(`${sp.name} LIBERATED FOR THE REBELLION!`, '#70f2ff');
    }
  }

  /** Starfighter radar contacts: airborne TIE patrols + Tython POIs & Abandoned Moon Ashla. */
  getRadarContacts(): { pos: THREE.Vector3; team: 'enemy' | 'ally' | 'capital'; name: string }[] {
    if (!this.active) return [];
    const out: { pos: THREE.Vector3; team: 'enemy' | 'ally' | 'capital'; name: string }[] = [];
    const patrolName = this.isGcwEra() ? 'TIE Patrol' : 'V-Wing Patrol';
    for (const t of this.tieUnits) {
      if (t.alive) out.push({ pos: t.pos, team: 'enemy', name: patrolName });
    }
    for (const pm of this.poiMarkers) {
      const team: 'enemy' | 'ally' | 'capital' =
        pm.kind === 'base'
          ? 'ally'
          : pm.kind === 'town' || pm.kind === 'spaceport'
            ? (this.towns.find((t) => t.id === pm.id)?.liberated || this.spaceports.find((s) => s.id === pm.id)?.liberated)
              ? 'ally'
              : 'enemy'
            : 'capital';
      out.push({ pos: pm.pos, team, name: pm.shortLabel });
    }
    const wantEra = this.isGcwEra() ? 'gcw' : 'cw';
    for (let i = 0; i < this.orbitalCapitals.length; i++) {
      const oc = this.orbitalCapitals[i];
      if (oc.era !== wantEra) continue;
      out.push({
        pos: oc.group.position,
        team: oc.faction === 'alliance' ? 'ally' : 'capital',
        name: oc.name,
      });
    }
    return out;
  }

  /** Live compass & nearest POI readout using true great-circle surface arc distance on Tython & 3D distance to Ashla. */
  getCompassStatus(): { zoneLabel: string; nearestPoi: string; nearestDist: number; altitude: number; inOrbit: boolean; onMoon: boolean } {
    const fp = this.game.focusPos();
    const dom = resolveDominantSphericalBody(fp, TYTHON_SPHERICAL_BODIES, _domRes);
    const onMoon = dom?.body.id === 'ashla';
    const radialAlt = dom ? Math.max(0, dom.alt) : Math.max(0, fp.y);
    const inOrbit = !onMoon && radialAlt > 460;
    const fpDirTy = _v1.subVectors(fp, TYTHON_SPHERE_CENTER).normalize();
    let bestName = 'REBEL BASE';
    let bestDist = Infinity;
    for (const pm of this.poiMarkers) {
      let d: number;
      if (!onMoon && !inOrbit && pm.kind !== 'moon') {
        _v2.subVectors(pm.pos, TYTHON_SPHERE_CENTER).normalize();
        d = greatCircleArcMeters(TYTHON_SPHERE_BODY, fpDirTy, _v2);
      } else {
        d = fp.distanceTo(pm.pos);
      }
      if (d < bestDist) {
        bestDist = d;
        bestName = pm.shortLabel;
      }
    }
    const zoneLabel = onMoon
      ? 'Abandoned Moon Ashla'
      : inOrbit
        ? 'Tython High Orbit'
        : 'Planet Tython';
    return {
      zoneLabel,
      nearestPoi: bestName,
      nearestDist: Math.round(bestDist),
      altitude: Math.round(radialAlt),
      inOrbit,
      onMoon,
    };
  }

  private ensureInnerStageBuffers(vertCount: number): void {
    if (!this.innerElevGrid || this.innerElevGrid.length !== vertCount) {
      this.innerElevGrid = new Float32Array(vertCount);
      this.innerStagePos = new Float32Array(vertCount * 3);
      this.innerStageNrm = new Float32Array(vertCount * 3);
      this.innerStageCol = new Float32Array(vertCount * 3);
      this.innerStageAo = new Float32Array(vertCount);
    }
  }

  private runInnerTerrainRows(startRow: number, endRow: number): void {
    const segs = this.innerTerrainSegs;
    const n = segs + 1;
    this.ensureInnerStageBuffers(n * n);
    const body = TYTHON_SPHERE_BODY;
    const half = this.innerTerrainSize * 0.5;
    const step = this.innerTerrainSize / segs;
    const invR = 1 / body.radius;
    const elevGrid = this.innerElevGrid!;
    const posArr = this.innerStagePos!;
    const colArr = this.innerStageCol!;
    const dir = this.innerBuildDir;
    const east = this.innerBuildEast;
    const north = this.innerBuildNorth;
    const vDir = _v1;
    const tmpC = _tyTmpCol;

    for (let j = startRow; j < endRow; j++) {
      const sOff = -half + j * step;
      for (let i = 0; i < n; i++) {
        const eOff = -half + i * step;
        const idx = j * n + i;
        vDir
          .copy(dir)
          .addScaledVector(east, eOff * invR)
          .addScaledVector(north, -sOff * invR)
          .normalize();
        const elev = tythonSphereElev(vDir);
        elevGrid[idx] = elev;
        const edge = Math.min(1, Math.hypot((i / segs - 0.5) * 2, (j / segs - 0.5) * 2));
        const skirt = smoothstep(0.76, 1.0, edge) * 1.65;
        const r = body.radius + elev + 0.06 - skirt;
        const o = idx * 3;
        posArr[o] = body.center.x + vDir.x * r;
        posArr[o + 1] = body.center.y + vDir.y * r;
        posArr[o + 2] = body.center.z + vDir.z * r;

        this.sphereVertexColor(vDir, elev, tmpC);
        colArr[o] = tmpC.r;
        colArr[o + 1] = tmpC.g;
        colArr[o + 2] = tmpC.b;
      }
    }
  }

  private finishInnerTerrainNormalsAndCommit(): void {
    const mesh = this.innerTerrainMesh;
    if (!mesh) return;
    const body = TYTHON_SPHERE_BODY;
    const segs = this.innerTerrainSegs;
    const n = segs + 1;
    this.ensureInnerStageBuffers(n * n);
    const half = this.innerTerrainSize * 0.5;
    const step = this.innerTerrainSize / segs;
    const invR = 1 / body.radius;
    const inv2Step = 0.5 / step;
    const elevGrid = this.innerElevGrid!;
    const nrmArr = this.innerStageNrm!;
    const aoArr = this.innerStageAo!;
    const dir = this.innerBuildDir;
    const east = this.innerBuildEast;
    const north = this.innerBuildNorth;
    const vDir = _v1;

    // Inline finite-difference radial normals & matched valley AO directly from elevGrid (zero computeVertexNormals() spike!)
    for (let j = 0; j < n; j++) {
      const jPrev = j > 0 ? j - 1 : j;
      const jNext = j < segs ? j + 1 : j;
      const dsScale = j > 0 && j < segs ? inv2Step : 1 / step;
      const jAo0 = Math.max(0, j - 2);
      const jAo1 = Math.min(segs, j + 2);
      const sOff = -half + j * step;
      for (let i = 0; i < n; i++) {
        const iPrev = i > 0 ? i - 1 : i;
        const iNext = i < segs ? i + 1 : i;
        const deScale = i > 0 && i < segs ? inv2Step : 1 / step;
        const iAo0 = Math.max(0, i - 2);
        const iAo1 = Math.min(segs, i + 2);
        const eOff = -half + i * step;

        vDir
          .copy(dir)
          .addScaledVector(east, eOff * invR)
          .addScaledVector(north, -sOff * invR)
          .normalize();
        const dhE = (elevGrid[j * n + iNext] - elevGrid[j * n + iPrev]) * deScale;
        const dhS = (elevGrid[jNext * n + i] - elevGrid[jPrev * n + i]) * dsScale;
        // South = -north, so radial normal = vDir - east * dhE + north * dhS
        const nx = vDir.x - east.x * dhE + north.x * dhS;
        const ny = vDir.y - east.y * dhE + north.y * dhS;
        const nz = vDir.z - east.z * dhE + north.z * dhS;
        const invL = 1 / Math.max(1e-6, Math.hypot(nx, ny, nz));
        const idx = j * n + i;
        const o = idx * 3;
        nrmArr[o] = nx * invL;
        nrmArr[o + 1] = ny * invL;
        nrmArr[o + 2] = nz * invL;

        const avgNbr = (elevGrid[j * n + iAo0] + elevGrid[j * n + iAo1] + elevGrid[jAo0 * n + i] + elevGrid[jAo1 * n + i]) * 0.25;
        const concave = Math.max(0, avgNbr - elevGrid[idx]);
        aoArr[idx] = clamp(1 - concave * 0.045, 0.42, 1.0);
      }
    }

    const geo = mesh.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const nrm = geo.attributes.normal as THREE.BufferAttribute;
    const cols = geo.attributes.color as THREE.BufferAttribute;
    const aoAttr = geo.attributes.aAO as THREE.BufferAttribute;
    (pos.array as Float32Array).set(this.innerStagePos!);
    (nrm.array as Float32Array).set(nrmArr);
    (cols.array as Float32Array).set(this.innerStageCol!);
    (aoAttr.array as Float32Array).set(aoArr);
    pos.needsUpdate = true;
    nrm.needsUpdate = true;
    cols.needsUpdate = true;
    aoAttr.needsUpdate = true;
  }

  private updateInnerTerrain(fp: THREE.Vector3): void {
    const mesh = this.innerTerrainMesh;
    if (!mesh) return;
    const dom = resolveDominantSphericalBody(fp, TYTHON_SPHERICAL_BODIES, _domRes);
    if (!dom || dom.alt > 95) {
      mesh.visible = false;
      this.innerBuildActive = false;
      this.sphericalFoliage?.beginPatch(TYTHON_SPHERE_BODY, this.innerPatchDir, this.foliageClearings, 999);
      return;
    }

    const body = dom.body;
    // Only use high-detail curved surface patch on Tython (Ashla R=360m cube-sphere is already dense!)
    if (body.id !== 'tython') {
      mesh.visible = false;
      this.innerBuildActive = false;
      this.sphericalFoliage?.beginPatch(body, dom.up, this.foliageClearings, dom.alt);
      return;
    }

    mesh.visible = true;
    this.sphericalFoliage?.stepPatch(380);

    const n = this.innerTerrainSegs + 1;
    if (this.innerBuildActive) {
      if (this.innerBuildPhase === 0) {
        const endRow = Math.min(n, this.innerBuildRow + 15);
        this.runInnerTerrainRows(this.innerBuildRow, endRow);
        this.innerBuildRow = endRow;
        if (this.innerBuildRow >= n) this.innerBuildPhase = 1;
        return;
      }
      this.finishInnerTerrainNormalsAndCommit();
      this.innerBuildActive = false;
      this.sphericalFoliage?.beginPatch(body, this.innerBuildDir, this.foliageClearings, this.innerBuildAlt, false);
      return;
    }

    const snapArcM = 92; // >= 30m coarse arc snap step (Rule 2!)
    const movedArc = this.innerPatchSnapped && this.innerPatchBodyId === body.id
      ? greatCircleArcMeters(body, dom.up, this.innerPatchDir)
      : 1e9;
    if (movedArc < snapArcM) return;

    const firstSnap = !this.innerPatchSnapped;
    this.innerPatchBodyId = body.id;
    this.innerPatchDir.copy(dom.up);
    this.innerPatchSnapped = true;
    this.innerBuildDir.copy(dom.up);
    surfaceBasis(this.innerBuildDir, this.innerBuildEast, this.innerBuildNorth);
    this.innerBuildAlt = dom.alt;

    if (firstSnap || movedArc > 260) {
      this.runInnerTerrainRows(0, n);
      this.finishInnerTerrainNormalsAndCommit();
      this.innerBuildActive = false;
      this.sphericalFoliage?.beginPatch(body, this.innerBuildDir, this.foliageClearings, dom.alt, true);
    } else {
      this.innerBuildActive = true;
      this.innerBuildPhase = 0;
      this.innerBuildRow = Math.min(n, 15);
      this.runInnerTerrainRows(0, this.innerBuildRow);
      if (this.innerBuildRow >= n) this.innerBuildPhase = 1;
    }
  }

  private updateOrbitalAscentAndCycle(dt: number): void {
    // Advance orbiting sun day-night cycle (~11 real minutes per revolution)
    this.sunPhase = (this.sunPhase + (dt / DAY_CYCLE_SEC) * Math.PI * 2) % (Math.PI * 2);

    // Gently pulse Ashla's ruined Whills Obelisk crystal
    if (this.ashlaObeliskCrystal) {
      this.ashlaObeliskCrystal.rotation.y += dt * 0.9;
      this.ashlaObeliskCrystal.position.y = 29.5 + Math.sin(this.elapsed * 2.1) * 0.45;
    }
  }

  private updateSeeingStoneAndPois(dt: number, fp: THREE.Vector3): void {
    const p = this.game.player;
    // 1. Seeing Stone Force energy beam pulse & rising rings
    if (this.seeingStoneBeam) {
      const mat = this.seeingStoneBeam.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.20 + Math.sin(this.elapsed * 2.6) * 0.06;
    }
    for (let i = 0; i < this.seeingStoneRings.length; i++) {
      const ring = this.seeingStoneRings[i];
      ring.position.y = 1.6 + ((this.elapsed * 9.5 + i * 28) % 84);
      const frac = ring.position.y / 84;
      ring.scale.setScalar(1 + frac * 0.55);
      (ring.material as THREE.MeshBasicMaterial).opacity = (1 - frac) * 0.52;
    }

    // Standing on the Seeing Stone dais triggers Force resonance heal, Vaapad charge & Whills chime!
    this.seeingStoneChimeCD = Math.max(0, this.seeingStoneChimeCD - dt);
    const onDais = p.mode === 'foot' && !p.dead && p.pos.distanceTo(TYTHON_SEEING_STONE_POS) < 12.5;
    if (onDais) {
      p.health = Math.min(100, p.health + dt * 12);
      p.force = Math.min(100, p.force + dt * 28);
      p.vaapadResonance = Math.min(100, p.vaapadResonance + dt * 18);
      if (!this.seeingStoneOnDais && this.seeingStoneChimeCD <= 0) {
        this.seeingStoneChimeCD = 14;
        this.game.audio.dialogueChime('light');
        this.game.hud.toast('TYTHON SEEING STONE - Force Resonance & Vaapad Restored', '#8ceeff');
      }
      if (Math.random() < dt * 4 && this.seeingStoneGroup) {
        const sparkPos = this.seeingStoneGroup.localToWorld(
          _v4.set((Math.random() - 0.5) * 7, 1.5, (Math.random() - 0.5) * 7),
        );
        this.game.fx.burst(sparkPos, 0x8ceeff, 2, 4, { life: 0.9, gravity: 0 });
      }
    }
    this.seeingStoneOnDais = onDais;

    // 2. Orbiting Gozanti cruisers in each Imperial Spaceport's local spherical sky + Relay Dish & Lighthouse rotation
    for (const sp of this.spaceports) {
      if (sp.gozanti) {
        sp.gozantiAngle += dt * 0.14;
        const r = 130;
        sp.gozanti.position.set(
          Math.cos(sp.gozantiAngle) * r,
          118 + Math.sin(sp.gozantiAngle * 2) * 4,
          Math.sin(sp.gozantiAngle) * r,
        );
        sp.gozanti.rotation.y = -sp.gozantiAngle;
      }
    }
    if (this.lighthouseBeamPivot) this.lighthouseBeamPivot.rotation.y += dt * 0.55;
    if (this.relayDishPivot) this.relayDishPivot.rotation.y += dt * 0.35;

    // 2b. Tython Orbital Capital Fleets gently orbit Tython & exchange distant turbolaser broadsides
    const activeEra = this.isGcwEra() ? 'gcw' : 'cw';
    for (let i = 0; i < this.orbitalCapitals.length; i++) {
      const oc = this.orbitalCapitals[i];
      if (oc.era !== activeEra) continue;
      oc.lonRad += oc.speed * dt;
      const cLat = Math.cos(oc.latRad);
      _v1.set(cLat * Math.sin(oc.lonRad), Math.sin(oc.latRad), cLat * Math.cos(oc.lonRad)).normalize();
      oc.group.position.copy(_v1).multiplyScalar(oc.orbitR).add(TYTHON_SPHERE_CENTER);
      alignGroupToSphere(oc.group, TYTHON_SPHERE_CENTER, oc.group.position, oc.yawOffset);
    }
    this.orbitalSalvoCD -= dt;
    if (this.orbitalSalvoCD <= 0 && activeEra === 'gcw' && this.orbitalCapitals.length > 0) {
      this.orbitalSalvoCD = 0.85 + Math.random() * 0.9;
      const imps = this.orbitalCapitals.filter((c) => c.era === 'gcw' && c.faction === 'empire');
      const rebs = this.orbitalCapitals.filter((c) => c.era === 'gcw' && c.faction === 'alliance');
      if (imps.length > 0 && rebs.length > 0) {
        const shooter = imps[Math.floor(Math.random() * imps.length)];
        const tgt = rebs[Math.floor(Math.random() * rebs.length)];
        _v1.copy(shooter.group.position);
        _v2.copy(tgt.group.position).sub(_v1).normalize().multiplyScalar(540);
        this.game.bolts.fire(_v1, _v2, 'enemy', { color: 0x52ff68, damage: 0, life: 2.2, length: 18, width: 0.7 });
      }
    }

    // 3. POI Discovery Toasts + Permanent Saber Workbench Unlocks & Whills Force-Echo Payoffs (ZERO spoilers!)
    for (const pm of this.poiMarkers) {
      if (this.discoveredPois.has(pm.id)) continue;
      if (fp.distanceTo(pm.pos) <= pm.radius) {
        this.discoveredPois.add(pm.id);
        this.game.audio.dialogueChime(pm.kind === 'moon' || pm.kind === 'temple' ? 'light' : 'open');
        const reward = MINOR_ECHO_REWARDS[pm.id];
        if (reward) {
          p.addResolve(2.0);
          p.force = 100;
          try {
            const raw = localStorage.getItem('eo42_tython_poi_unlocks_v1');
            const list: string[] = raw ? JSON.parse(raw) : [];
            if (!list.includes(pm.id)) {
              list.push(pm.id);
              localStorage.setItem('eo42_tython_poi_unlocks_v1', JSON.stringify(list));
            }
          } catch {}
          this.game.fx.burst(_v4.copy(p.pos).addScaledVector(p.upVec(_v1), 1.2), 0x80f4ff, 34, 8, { life: 0.55, gravity: 0 });
          this.game.hud.toast(reward.title, reward.color);
        } else {
          const col = pm.kind === 'moon' ? '#9cf4ff' : pm.kind === 'town' || pm.kind === 'spaceport' ? '#ff9466' : '#ffe484';
          this.game.hud.toast(`DISCOVERED: ${pm.name}`, col);
        }
      }
    }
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

    // 0. Camera-centered high-detail terrain, orbiting sun cycle, orbital ascent & Seeing Stone / POIs
    this.updateInnerTerrain(fp);
    this.updateOrbitalAscentAndCycle(dt);
    this.updateSeeingStoneAndPois(dt, fp);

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
      this.b1SalvageBeacon.rotation.y += dt * 0.8;
      const b1World = this.firstTempleGroup
        ? this.firstTempleGroup.localToWorld(_v4.set(0, 1.4, 6.2))
        : _v4.copy(TYTHON_FIRST_TEMPLE_POS);
      if (p.mode === 'foot' && !isDialogueOpen() && p.pos.distanceTo(b1World) < 6.4 && interactPressed) {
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

    // 3. Sith Temple Ambush Encounter + Thrawn Hologram & Crimson Force Conduits
    if (fp.distanceToSquared(TYTHON_SITH_TEMPLE_POS) < 160 * 160) {
      this.thrawnHolo?.syncPose(this.elapsed, 'idle', dt);
    }
    if (fp.distanceTo(TYTHON_SITH_TEMPLE_POS) < 180) {
      for (const c of this.sithConduits) {
        c.bolt.setArc(c.a, c.b, c.pts, 0.55, 0.45, 0.9);
      }
      if (!this.sithHoloTriggered && !isDialogueOpen() && p.mode === 'foot') {
        const d = p.pos.distanceTo(TYTHON_SITH_TEMPLE_POS);
        let sithAlive = 0;
        for (let i = 0; i < this.sithGuards.length; i++) {
          if (this.sithGuards[i].alive) sithAlive++;
        }
        if (sithAlive > 0) {
          if (d < 42 && !this.sithAmbushNotified) {
            this.sithAmbushNotified = true;
            this.game.audio.dialogueChime('dark');
            this.game.hud.toast(`SITH TEMPLE AMBUSH! Defeat the Inquisitor & ${sithAlive - 1} Guards to unlock the Holotable!`, '#ff6878');
          } else if (d < 8.0 && interactPressed) {
            this.game.hud.toast(`Holotable locked -- defeat remaining ${sithAlive} Sith guards first!`, '#ff8870');
          }
        } else {
          if (this.sithAmbushNotified && !this.sithGuardsClearedNotified) {
            this.sithGuardsClearedNotified = true;
            this.game.audio.dialogueChime('light');
            this.game.hud.toast('Sith Ambush Cleared! Approach the Obsidian Holotable to decrypt the transmission.', '#7ef0ff');
          }
          if ((d < 9.5 && interactPressed) || d < 5.5) {
            this.openSithTempleThrawnDialogue();
          }
        }
      }
    }

    // 4. Whills Sanctuary Force Orbs & Resonance Pillar Trial (Force Push OR close interact / saber resonance!)
    const whillsDistSq = fp.distanceToSquared(TYTHON_WHILLS_TEMPLE_POS);
    if (whillsDistSq < 220 * 220) {
      for (const o of this.whillsOrbs) {
        o.angle += dt * 0.75;
        o.mesh.position.set(
          Math.cos(o.angle) * o.rad,
          o.height + Math.sin(this.elapsed * 2 + o.angle) * 0.8,
          Math.sin(o.angle) * o.rad,
        );
      }
    }
    const whillsCenter = this.whillsGroup
      ? this.whillsGroup.localToWorld(_v4.set(0, 4.2, 0))
      : _v4.copy(TYTHON_WHILLS_TEMPLE_POS);
    const whillsUp = POI_WHILLS_TEMPLE.dir;
    const distWhills = p.pos.distanceTo(TYTHON_WHILLS_TEMPLE_POS);
    if (!this.progress.whillsTempleDone && !this.whillsTrialNotified && distWhills < 36) {
      this.whillsTrialNotified = true;
      this.game.audio.dialogueChime('light');
      this.game.hud.toast('WHILLS FORCE PILLAR TRIAL: Force Push (PUSH + F/V) or press [F] near all 3 Crystal Pillars!', '#ffe478');
    }
    let alignedCount = 0;
    for (let i = 0; i < this.whillsPillars.length; i++) {
      const pl = this.whillsPillars[i];
      if (whillsDistSq < 220 * 220) {
        pl.crystal.rotation.y += dt * (pl.aligned ? 2.8 : 0.7);
      }
      if (!pl.aligned && p.mode === 'foot' && !isDialogueOpen() && p.pos.distanceTo(pl.pos) < 5.6 && (interactPressed || (!!p.swing && p.swing.t < 0.14))) {
        pl.aligned = true;
        pl.crystalMat.color.setHex(0xffe47a);
        pl.crystalMat.emissive.setHex(0xffb838);
        this.whillsBeams[i].bolt.visible = true;
        this.game.fx.burst(_v3.copy(pl.pos).addScaledVector(whillsUp, 4.8), 0xffe478, 38, 12, { life: 0.65 });
        this.game.audio.dialogueChime('light');
        let count = 0;
        for (let k = 0; k < this.whillsPillars.length; k++) {
          if (this.whillsPillars[k].aligned) count++;
        }
        this.game.hud.toast(`Whills Resonance Pillar Aligned (${count}/3)!`, '#ffe478');
        if (count >= 3 && !this.whillsDialogueOpened) {
          this.openWhillsSanctuaryDialogue();
        }
      }
      if (pl.aligned) {
        alignedCount++;
        if (whillsDistSq < 220 * 220) {
          this.whillsBeams[i].bolt.setArc(
            _v3.copy(pl.pos).addScaledVector(whillsUp, 4.9),
            whillsCenter,
            this.whillsBeams[i].pts,
            0.28,
            0.25,
            1.0,
          );
        }
      }
    }
    if (
      !this.progress.whillsTempleDone &&
      !this.whillsDialogueOpened &&
      !isDialogueOpen() &&
      p.mode === 'foot' &&
      alignedCount === this.whillsPillars.length &&
      distWhills < 18 &&
      (interactPressed || distWhills < 9.0)
    ) {
      this.openWhillsSanctuaryDialogue();
    }

    // 5. Wildlife (Soaring Birds, Swimming/Breaching Fish & Sculpted Stags) + AOTC Phase I Clone Guards
    this.birds?.update(dt, this.elapsed, fp);
    this.fish?.update(dt, this.elapsed, fp);
    this.stags?.update(dt, this.elapsed, fp, p.mode === 'ship' ? 65 : 22);
    for (let i = 0; i < this.cloneGuards.length; i++) {
      const cg = this.cloneGuards[i];
      if (fp.distanceToSquared(cg.anchorPos) < 180 * 180) {
        cg.skin.syncPose(this.elapsed, 'idle', dt);
      }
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
      const parkDir = offsetDirOnSphere(TYTHON_SPHERE_BODY, TYTHON_MONOLITH_APPROACH_DIR, 14, 8, new THREE.Vector3());
      sh.placeLandedOnSphere(TYTHON_SPHERE_BODY, parkDir, Math.PI);
      sh.occupied = false;
      this.game.activeShip = null;
      p.mode = 'foot';
    } else if (p.mode !== 'foot') {
      this.game.forceFoot();
    }

    // Autosave Checkpoint 10 (ACT IV: Tython Summit - The Shadow Master)
    this.onMilestoneSaved?.(10, 'ACT IV: Tython Summit - The Shadow Master!');

    const maceArenaDir = offsetDirOnSphere(TYTHON_SPHERE_BODY, POI_MONOLITH.dir, 0, 14, new THREE.Vector3());
    p.placeOnSphere(TYTHON_SPHERE_BODY, maceArenaDir, Math.PI, 0.1);
    p.respawnPoint.copy(TYTHON_MONOLITH_APPROACH_POS);
    p.health = 100;
    p.force = 100;
    p.avatar.setVisible(true);
    p.avatar.setSaberOn(true, this.game.audio, p.pos);
    this.game.cam.resetUp();

    // Place Grand Admiral Thrawn in person facing Mace before the Monolith
    if (this.monolithThrawn && this.monolithGroup) {
      this.monolithThrawnPos.copy(this.monolithGroup.localToWorld(new THREE.Vector3(0, 0.7, -6)));
      this.monolithThrawnVel.set(0, 0, 0);
      this.monolithThrawnState = 'idle';
      alignGroupToSphere(this.monolithThrawn.group, TYTHON_SPHERE_CENTER, this.monolithThrawnPos, 0);
      this.monolithThrawn.group.visible = true;
    }

    // Stage hooded Darth Jar Jar atop the Monolith steps ready for the reveal
    if (this.monolithGroup) {
      this.darthJarJar?.resetForCutscene(
        this.monolithGroup.localToWorld(new THREE.Vector3(0, 4.1, -20)),
        0,
      );
    }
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
      mandatory: true,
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
      mandatory: true,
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
      onComplete: (_st, lastChoice) => {
        const ending: 'light' | 'dark' | 'passive' = lastChoice?.tone ?? 'light';
        this.progress.act4Completed = true;
        this.progress.act4Ending = ending;
        this.applyMonolithEndingVisuals(ending);

        const burstHex = ending === 'dark' ? 0xd82868 : ending === 'passive' ? 0xeef8ff : 0x72f4ff;
        const burstPos = this.monolithGroup
          ? this.monolithGroup.localToWorld(new THREE.Vector3(0, 14, -20))
          : TYTHON_MONOLITH_POS.clone();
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

    // Keep Thrawn animated if visible (spherical gravity along Monolith radial up)
    const monoUp = POI_MONOLITH.dir;
    const monoG = this.monolithGroup;
    if (this.monolithThrawn?.group.visible) {
      if (this.monolithThrawnVel.lengthSq() > 0.01) {
        this.monolithThrawnVel.addScaledVector(monoUp, -24 * dt);
        this.monolithThrawnPos.addScaledVector(this.monolithThrawnVel, dt);
        const curR = this.monolithThrawnPos.distanceTo(TYTHON_SPHERE_CENTER);
        const walkR = TYTHON_SPHERE_BODY.walkableRadiusAt(_vUp.subVectors(this.monolithThrawnPos, TYTHON_SPHERE_CENTER).normalize());
        if (curR < walkR) {
          this.monolithThrawnPos.copy(_vUp).multiplyScalar(walkR).add(TYTHON_SPHERE_CENTER);
          this.monolithThrawnVel.set(0, 0, 0);
        }
        alignGroupToSphere(this.monolithThrawn.group, TYTHON_SPHERE_CENTER, this.monolithThrawnPos, 0);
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
    if (this.act4Stage === 'monolith_thrawn_fakeout' && monoG) {
      const u = smoothstep(0, 2.2, this.act4PhaseT);
      cam.up.copy(monoUp);
      cam.position.copy(monoG.localToWorld(_v1.set(lerp(14, 7.5, u), lerp(6.8, 3.8, u), lerp(22, 10, u))));
      cam.lookAt(monoG.localToWorld(_v2.set(0, 2.6, -8)));
      if (!this.act4ThrawnDialogueOpened && this.act4PhaseT >= 2.0) {
        this.openAct4ThrawnFakeoutDialogue();
      }
      return;
    }

    // 4. Phase 4B: Darth Jar Jar Reveal Cutscene (Lightning blasts Thrawn -> Hood Throw -> Double Saber Ignite -> Organ Score!)
    if (this.act4Stage === 'monolith_jarjar_reveal' && monoG) {
      const dur = 6.8;
      // 0.35s: Crimson Sith Lightning erupts from the Monolith crown, blasting Thrawn off his feet!
      if (!this.act4ThrawnBlasted && this.act4PhaseT >= 0.35) {
        this.act4ThrawnBlasted = true;
        this.monolithLightningFlash = 1.0;
        this.monolithThrawnState = 'dead';
        surfaceBasis(monoUp, _vEast, _vNorth);
        this.monolithThrawnVel
          .set(0, 0, 0)
          .addScaledVector(_vEast, 9.5)
          .addScaledVector(monoUp, 6.2)
          .addScaledVector(_vNorth, -7.5);
        this.game.fx.burst(this.monolithThrawnPos.clone().addScaledVector(monoUp, 1.3), 0xff1e38, 65, 14, { life: 0.72 });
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
          monoG.localToWorld(_v1.set(0, 62, -22)),
          this.monolithThrawnPos.clone().addScaledVector(monoUp, 1.1),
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
        this.darthJarJar.pos.copy(monoG.localToWorld(_v1.set(0, lerp(4.1, 0.7, stepU), lerp(-20, -8, stepU))));
        alignGroupToSphere(this.darthJarJar.group, TYTHON_SPHERE_CENTER, this.darthJarJar.pos, 0);
        this.darthJarJar.skin.syncPose(this.elapsed, stepU < 0.98 ? 'walk' : 'idle', dt);

        // 3.5s: Throws back his hood, reveals glowing sulfur-yellow Sith eyes & ignites double-bladed crimson lightsaber!
        if (!this.act4RevealMusicTriggered && this.act4PhaseT >= 3.5) {
          this.act4RevealMusicTriggered = true;
          this.darthJarJar.skin.revealHood(true);
          this.darthJarJar.skin.setSaberIgnited(true);
          this.game.audio.saberOn(this.darthJarJar.pos);
          this.game.fx.burst(this.darthJarJar.pos.clone().addScaledVector(monoUp, 1.5), 0xff2238, 48, 12, { life: 0.6 });
          this.game.cam.shake(0.38);
          this.onCutsceneBannerChange?.(
            true,
            'DARTH JAR JAR // MASTER OF THE EMPEROR',
            'The true Master of the Emperor! Now yousa face the Shadow of the Whills!',
            'PRESS SPACE / A TO FIGHT',
          );
        }
      }

      // Dramatic sweeping reveal camera aligned to Monolith radial up!
      const camU = smoothstep(1.4, 5.2, this.act4PhaseT);
      cam.up.copy(monoUp);
      cam.position.copy(monoG.localToWorld(_v1.set(lerp(-11, 3.8, camU), lerp(6.2, 2.5, camU), lerp(10, -1.6, camU))));
      cam.lookAt(monoG.localToWorld(_v2.set(0, lerp(3.4, 1.95, camU), lerp(-12, -8, camU))));

      if (this.act4PhaseT >= dur || (this.act4PhaseT > 1.2 && skipPressed)) {
        this.monolithRevealBolt.visible = false;
        this.onCutsceneBannerChange?.(false, '', '', '');
        if (this.darthJarJar) {
          this.darthJarJar.pos.copy(monoG.localToWorld(_v1.set(0, 0.7, -8)));
          this.darthJarJar.beginDuel();
        }
        this.act4Stage = 'monolith_jarjar_duel';
        this.act4PhaseT = 0;
        this.game.hud.toast('ACT IV FINAL DUEL: DARTH JAR JAR - SHADOW OF THE WHILLS!', '#ff4862');
      }
      return;
    }

    // 5. Phase 4C: 3-Phase Boss Duel vs Darth Jar Jar (Obsidian Shards + Sweeping Sith Force Lightning!)
    if (this.act4Stage === 'monolith_jarjar_duel' && this.darthJarJar && monoG) {
      // Keep player inside the r=33m spherical obsidian arena tangent ring during duel
      if (p.mode === 'foot') {
        _vTang.subVectors(p.pos, TYTHON_MONOLITH_POS);
        _vTang.addScaledVector(monoUp, -_vTang.dot(monoUp));
        const pDist = _vTang.length();
        if (pDist > 33) {
          _vTang.multiplyScalar(33 / pDist);
          p.pos.copy(TYTHON_MONOLITH_POS).add(_vTang);
          snapPosToTythonWalkable(p.pos);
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
          const targetP = monoG.localToWorld(_v2.set(Math.sin(sweepAng) * 20, 1.1, 10 + Math.cos(sweepAng) * 12));
          sl.bolt.setArc(handPos, targetP, sl.pts, 1.4, 1.0, 1.1);
          // Sweep damage if player stands directly inside the crackling crimson lightning beam (block/roll avoids!)
          if (p.mode === 'foot' && !p.dead && !p.isRolling && !p.blockHeld) {
            if (distPointSeg3(p.pos.clone().addScaledVector(monoUp, 1.0), handPos, targetP).d < 1.35) {
              if (Math.random() < dt * 4) {
                p.takeDamage(5);
              }
            }
          }
        }
      }

      // Update suspended Crimson Obsidian Force Shards (bobbing gently along monoUp until grabbed or Force-pushed!)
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
          sh.prop.pos.copy(sh.home).addScaledVector(monoUp, Math.sin(this.elapsed * 2.5 + i * 2.1) * 0.55);
          sh.prop.vel.set(0, 0, 0);
          sh.prop.mesh.position.copy(sh.prop.pos);
        } else if (sh.prop.thrown) {
          // Check impact with Darth Jar Jar's Phase 2 Crimson Force Barrier!
          const bossC = _v1.copy(this.darthJarJar.pos).addScaledVector(monoUp, 1.4);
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

    // 6. Phase 4D: Epilogue Cinematic Pan aligned cleanly to Monolith radial up!
    if (this.act4Stage === 'monolith_epilogue' && monoG) {
      const dur = 5.4;
      const u = smoothstep(0, dur, this.act4PhaseT);
      const orbitAng = lerp(-0.45, 0.85, u);
      const rad = lerp(9.5, 24, u);
      cam.up.copy(monoUp);
      cam.position.copy(
        monoG.localToWorld(_v1.set(Math.sin(orbitAng) * rad, lerp(3.4, 13.5, u), 14 + Math.cos(orbitAng) * rad)),
      );
      cam.lookAt(monoG.localToWorld(_v2.set(0, lerp(4, 24, u), -14)));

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

    // Slot 0: Mace's Starfighter low-altitude wind downwash over spherical Tython oceans!
    if (playerInAirShip && shipPos) {
      _vUp.subVectors(shipPos, TYTHON_SPHERE_CENTER);
      const shipR = _vUp.length();
      if (shipR > 1) _vUp.divideScalar(shipR);
      const oceanAlt = shipR - TYTHON_SPHERE_RADIUS;
      if (oceanAlt > 0.5 && oceanAlt < 48 && tythonSphereElev(_vUp) < 2.5) {
        const strength = 1 - smoothstep(4, 48, oceanAlt);
        const surfW = _v1.copy(_vUp).multiplyScalar(TYTHON_SPHERE_RADIUS).add(TYTHON_SPHERE_CENTER);
        wakes[wakeIdx++].set(surfW.x, surfW.y, surfW.z, strength * 1.15);
        if (Math.random() < 0.45 * strength) {
          this.game.fx.burst(
            _v4.copy(surfW).addScaledVector(_vUp, 0.5),
            0xd8f6ff,
            3,
            8,
            { life: 0.45, gravity: 0 },
          );
        }
      }
    }

    // Update 2 squadrons of 4 air-patrol fighters (V-Wings -> TIE Fighters) orbiting Tython's continents!
    const gcw = this.isGcwEra();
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
      const anchorDir = t.squad === 0 ? POI_REBEL_BASE.dir : POI_FIRST_TEMPLE.dir;
      const orbitR = t.squad === 0 ? 520 : 680;
      const sideOff = t.slot === 0 ? 0 : t.slot === 1 ? -16 : t.slot === 2 ? 16 : -30;
      const backOff = t.slot * 14;
      const dirSign = t.squad === 0 ? 1 : -1;
      const tangE = -Math.sin(ang) * dirSign;
      const tangS = Math.cos(ang) * dirSign;
      const sideE = -tangS;
      const sideS = tangE;
      const formE = Math.cos(ang) * orbitR + sideE * sideOff - tangE * backOff;
      const formS = Math.sin(ang) * orbitR + sideS * sideOff - tangS * backOff;

      const formDir = offsetDirOnSphere(TYTHON_SPHERE_BODY, anchorDir, formE, formS, _vUp);
      const groundElev = tythonSphereElev(formDir);
      const overBay = groundElev < 1.0;
      const formAlt = overBay ? 24 + (t.slot % 2) * 5 : Math.max(0, groundElev) + 56 + (t.slot % 3) * 14;
      const goal = _v1.copy(formDir).multiplyScalar(TYTHON_SPHERE_RADIUS + formAlt).add(TYTHON_SPHERE_CENTER);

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
      const tieUp = _vUp.subVectors(t.pos, TYTHON_SPHERE_CENTER).normalize();
      _m1.lookAt(_v3.copy(t.pos).add(t.fwd), t.pos, tieUp);
      _q1.setFromRotationMatrix(_m1);
      t.group.quaternion.copy(_q1);

      // Spatial Doppler flyby roar when flying overhead near the player
      t.flybyCD = Math.max(0, t.flybyCD - dt);
      if (t.flybyCD <= 0 && t.pos.distanceTo(fp) < 125) {
        t.flybyCD = 7.5;
        if (gcw) this.game.audio.tieFlyby();
        else this.game.audio.rcLaatFlyby(t.pos);
      }

      // Feed low-flying patrols over open bays into radial water wind-wake uniform!
      const tieR = t.pos.distanceTo(TYTHON_SPHERE_CENTER);
      const tieOceanAlt = tieR - TYTHON_SPHERE_RADIUS;
      if (wakeIdx < 6 && tieOceanAlt < 46 && tythonSphereElev(tieUp) < 2) {
        const wStr = 1 - smoothstep(6, 46, tieOceanAlt);
        const surfW = _v2.copy(tieUp).multiplyScalar(TYTHON_SPHERE_RADIUS).add(TYTHON_SPHERE_CENTER);
        wakes[wakeIdx++].set(surfW.x, surfW.y, surfW.z, wStr * 0.95);
        t.sprayAcc += dt;
        if (t.sprayAcc > 0.14) {
          t.sprayAcc = 0;
          this.game.fx.burst(_v4.copy(surfW).addScaledVector(tieUp, 0.4), 0xdaf6ff, 2, 7, { life: 0.4, gravity: 0 });
        }
      }

      // STRICT GROUND-SAFE RULE: Air patrols ONLY shoot if player is piloting a flying starfighter!
      if (dogfighting && playerInAirShip && shipPos) {
        t.fireCD -= dt;
        if (t.fireCD <= 0 && t.pos.distanceTo(shipPos) < 360) {
          t.fireCD = 1.9 + (t.slot % 3) * 0.45;
          _v3.copy(shipPos).sub(t.pos).normalize();
          if (_v3.dot(t.fwd) > 0.5) {
            this.game.bolts.fire(t.pos, _v3.multiplyScalar(420), 'enemy', {
              color: gcw ? 0x42ff62 : 0x52ff74,
              damage: 5,
              length: 16,
              width: 1.5,
              life: 2.2,
            });
            if (gcw) this.game.audio.tieLaser(t.pos);
            else this.game.audio.awingLaser(t.pos);
          }
        }
      }
    }
  }

  private updatePodraceCircuit(dt: number): void {
    const p = this.game.player;
    const hv = this.game.activeHover;
    const inTythonPod = p.mode === 'hover' && !!hv && (hv === this.tythonPodracer || hv === this.basePodracer);
    if (!inTythonPod) {
      if (this.podraceActive) {
        this.podraceActive = false;
      }
      this.syncPodraceCircuitVisibility();
      return;
    }

    if (!this.podraceActive) {
      this.syncPodraceCircuitVisibility();
      return;
    }

    this.syncPodraceCircuitVisibility();

    // Boost pads accelerate tangent velocity along podracer nose direction ONLY during active race challenge
    for (const bp of this.boostPads) {
      if (hv.pos.distanceTo(bp) < 11.5 && hv.speed < 138) {
        const fw = hv.forward;
        hv.vel.addScaledVector(fw, 58 * dt);
      }
    }

    this.podraceTime += dt;
    const gateCount = this.podraceGateMeshes.length;
    const circuitApproxLen = 3800;

    // Advance 3 AI Rival Podracers smoothly along the closed spherical 14-gate circuit!
    for (let ri = 0; ri < this.podraceRivals.length; ri++) {
      const rv = this.podraceRivals[ri];
      const wave = 1.0 + Math.sin(this.elapsed * 0.8 + ri * 2.1) * 0.08;
      rv.t += ((rv.speed * wave) / circuitApproxLen) * dt;
      if (rv.t >= 1.0) {
        rv.t -= 1.0;
        rv.lap++;
      }
      const fIdx = rv.t * gateCount;
      const i0 = Math.floor(fIdx) % gateCount;
      const i1 = (i0 + 1) % gateCount;
      const frac = fIdx - Math.floor(fIdx);
      const p0 = this.podraceGateMeshes[i0].pos;
      const p1 = this.podraceGateMeshes[i1].pos;
      _v1.lerpVectors(p0, p1, frac);
      _v2.subVectors(p1, p0);
      _vUp.subVectors(_v1, TYTHON_SPHERE_CENTER).normalize();
      _v2.addScaledVector(_vUp, -_v2.dot(_vUp));
      if (_v2.lengthSq() > 1e-6) _v2.normalize();
      _vTang.crossVectors(_v2, _vUp).normalize();
      _v1.addScaledVector(_vTang, rv.latOff);
      _vUp.subVectors(_v1, TYTHON_SPHERE_CENTER).normalize();
      const surfR = Math.max(TYTHON_SPHERE_BODY.oceanRadius + 2.2, TYTHON_SPHERE_BODY.surfaceRadiusAt(_vUp) + 2.4);
      rv.mesh.position.copy(_vUp).multiplyScalar(surfR).add(TYTHON_SPHERE_CENTER);
      quatFromUpForward(_vUp, _v2, rv.mesh.quaternion);
    }

    const playerProgress = (this.podraceLap - 1) * gateCount + this.podraceGateIdx;
    let place = 1;
    for (const rv of this.podraceRivals) {
      const rProg = (rv.lap - 1) * gateCount + rv.t * gateCount;
      if (rProg > playerProgress) place++;
    }
    const placeLabel = place === 1 ? '1st' : place === 2 ? '2nd' : place === 3 ? '3rd' : '4th';

    const targetGate = this.podraceGateMeshes[this.podraceGateIdx];
    for (let i = 0; i < gateCount; i++) {
      const gm = this.podraceGateMeshes[i];
      const active = i === this.podraceGateIdx;
      gm.mat.color.setHex(active ? 0xffd858 : 0x58e4ff);
      gm.mat.opacity = active ? 0.92 : 0.32;
    }

    if (targetGate && hv.pos.distanceTo(targetGate.pos) < 17) {
      this.game.audio.targetLock();
      this.podraceGateIdx++;
      if (this.podraceGateIdx >= gateCount) {
        this.podraceGateIdx = 0;
        if (this.podraceLap >= this.podraceTotalLaps) {
          this.podraceActive = false;
          this.progress.podraceDone = true;
          this.syncPodraceCircuitVisibility();
          this.game.audio.dialogueChime('light');
          this.game.hud.toast(
            `TYTHON PODRACE FINISHED ${placeLabel} (${this.podraceTotalLaps} Laps) in ${this.podraceTime.toFixed(1)}s!`,
            place === 1 ? '#ffe478' : '#7ef0ff',
          );
        } else {
          this.podraceLap++;
          this.game.audio.dialogueChime('open');
          this.game.hud.toast(
            `PODRACE LAP ${this.podraceLap} / ${this.podraceTotalLaps} -- POSITION: ${placeLabel} / 4!`,
            '#ffd868',
          );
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

      // Articulated 4-leg stride & live head tracking while turning toward Mace on spherical cliffs
      const atUp = _vUp.subVectors(this.atatPos, TYTHON_SPHERE_CENTER).normalize();
      const toP = _v1.copy(fp).sub(this.atatPos);
      _vTang.copy(toP).addScaledVector(atUp, -toP.dot(atUp));
      const wantYaw = sphereTangentYaw(atUp, _vTang);
      const prevYaw = this.atatYaw;
      this.atatYaw = dampAngle(this.atatYaw, wantYaw, 0.65, dt);
      alignGroupToSphere(this.atatGroup, TYTHON_SPHERE_CENTER, this.atatPos, this.atatYaw);
      if (this.atatRig) {
        this.atatWalkPhase += dt * (0.85 + Math.min(1.0, Math.abs(this.atatYaw - prevYaw) * 10));
        const hDist = Math.max(8, _vTang.length());
        let relHeadYaw = wantYaw - this.atatYaw;
        while (relHeadYaw > Math.PI) relHeadYaw -= Math.PI * 2;
        while (relHeadYaw < -Math.PI) relHeadYaw += Math.PI * 2;
        const relH = toP.dot(atUp) + 1.2 - 14.5;
        const headPitch = clamp(-Math.atan2(relH, hDist), -0.15, 0.42);
        this.atatPivot.position.y = 0;
        this.atatPivot.rotation.set(0, 0, 0);
        this.atatRig.update({
          walkPhase: this.atatWalkPhase,
          strideAmp: 0.75,
          headYaw: clamp(relHeadYaw, -0.58, 0.58),
          headPitch,
          collapse: 0,
        });
      } else {
        this.atatPivot.position.y = Math.abs(Math.sin(this.elapsed * 1.4)) * 0.35;
      }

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
        this.atatGroup.updateMatrixWorld(true);
        const headPos = this.atatGroup.localToWorld(new THREE.Vector3(0, 14.5, 10));
        const atUpFire = _vUp.subVectors(this.atatPos, TYTHON_SPHERE_CENTER).normalize();
        const aimDir = _v1.copy(fp).addScaledVector(atUpFire, 1.0).sub(headPos).normalize();
        // Dual chin lasers (slightly spread so Mace can dodge behind boulders or deflect!)
        for (const side of [-1, 1]) {
          const muzzle = this.atatGroup.localToWorld(new THREE.Vector3(side * 1.6, 13.3, 10));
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

        // AT-AT knees visibly buckle & shudder under Force Grab toward the western cliff edge!
        if (this.atatRig) {
          this.atatPivot.rotation.set(0, 0, Math.sin(this.elapsed * 24) * 0.02);
          this.atatRig.update({
            walkPhase: this.atatWalkPhase,
            strideAmp: 0,
            headYaw: 0,
            headPitch: 0.28,
            collapse: u * 0.32,
            collapseStyle: 'side',
            collapseDir: 1,
          });
        } else {
          this.atatPivot.rotation.z = u * 0.42 + Math.sin(this.elapsed * 24) * 0.025;
        }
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
        if (this.atatRig) {
          this.atatPivot.rotation.set(0, 0, 0);
          this.atatRig.update({
            walkPhase: this.atatWalkPhase,
            strideAmp: 0,
            headYaw: 0,
            headPitch: 0.24,
            collapse: (this.atatStrugglePct / 100) * 0.32,
            collapseStyle: 'side',
            collapseDir: 1,
          });
        } else {
          this.atatPivot.rotation.z = lerp(this.atatPivot.rotation.z, (this.atatStrugglePct / 100) * 0.35, clamp(dt * 4, 0, 1));
        }
      }
    } else if (this.atatState === 'toppling') {
      const dur = 3.2;
      this.atatToppleT += dt;
      const u = clamp(this.atatToppleT / dur, 0, 1);
      const easeIn = u * u;

      // Knee-crumple & side collapse sliding slightly along spherical cliff while strictly resting ON TOP of Tython!
      const atUpT = _vUp.subVectors(this.atatPos, TYTHON_SPHERE_CENTER).normalize();
      surfaceBasis(atUpT, _vEast, _vNorth);
      this.atatPos.addScaledVector(_vEast, -dt * 3.8 * (1 - u * 0.4));
      atUpT.subVectors(this.atatPos, TYTHON_SPHERE_CENTER).normalize();
      const surfR = Math.max(TYTHON_SPHERE_RADIUS - 1.5, TYTHON_SPHERE_BODY.surfaceRadiusAt(atUpT));
      if (this.atatRig) {
        this.atatPivot.rotation.set(0, 0, 0);
        this.atatPivot.position.set(0, 0, 0);
        this.atatPos.copy(atUpT).multiplyScalar(surfR).add(TYTHON_SPHERE_CENTER);
        this.atatRig.update({
          walkPhase: this.atatWalkPhase,
          strideAmp: 0,
          headYaw: 0,
          headPitch: 0.25,
          collapse: lerp(0.32, 1.0, easeIn),
          collapseStyle: 'side',
          collapseDir: 1,
        });
      } else {
        this.atatPivot.rotation.z = lerp(0.42, 1.48, easeIn);
        this.atatPos.copy(atUpT).multiplyScalar(surfR + 4.4 * easeIn).add(TYTHON_SPHERE_CENTER);
      }
      alignGroupToSphere(this.atatGroup, TYTHON_SPHERE_CENTER, this.atatPos, this.atatYaw);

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
      this.fxLightA.position.copy(TYTHON_MONOLITH_POS).add(_v4.set(0, 14, -12));
      this.fxLightA.intensity = 5.0;
      this.fxLightB.color.setHex(endKind === 'dark' ? 0x9c32ff : 0xffe488);
      this.fxLightB.position.copy(this.game.player.pos).add(_v4.set(0, 4, 4));
      this.fxLightB.intensity = 2.8;
      return;
    }
    if (this.isAct4Active() || fp.distanceTo(TYTHON_MONOLITH_POS) < 95) {
      this.fxLightA.color.setHex(0xff203c);
      if (this.darthJarJar?.group.visible) {
        this.fxLightA.position.copy(this.darthJarJar.pos).add(_v4.set(0, 2.4, 0));
      } else {
        this.fxLightA.position.copy(TYTHON_MONOLITH_POS).add(_v4.set(0, 12, -12));
      }
      this.fxLightA.intensity = 3.6 + this.monolithLightningFlash * 4.5;
      this.fxLightB.color.setHex(0x9c48ff);
      this.fxLightB.position.copy(TYTHON_MONOLITH_POS).add(_v4.set(0, 18, 0));
      this.fxLightB.intensity = 2.8;
      return;
    }
    if (this.atatState === 'phase2_grab') {
      this.fxLightA.color.setHex(0x88f2ff);
      this.fxLightA.position.copy(this.game.player.pos).add(_v4.set(0, 2.5, 0));
      this.fxLightA.intensity = 4.2;
      this.fxLightB.color.setHex(0xff8438);
      this.fxLightB.position.copy(this.atatPos).add(_v4.set(0, 10, 0));
      this.fxLightB.intensity = 3.5 + this.atatLightningFlash * 4;
    } else if (fp.distanceTo(TYTHON_SITH_TEMPLE_POS) < 95) {
      this.fxLightA.color.setHex(0x48e0ff);
      this.fxLightA.position.copy(TYTHON_SITH_TEMPLE_POS).add(_v4.set(0, 5.5, 0));
      this.fxLightA.intensity = 3.2;
      this.fxLightB.color.setHex(0xff2838);
      this.fxLightB.position.copy(TYTHON_SITH_TEMPLE_POS).add(_v4.set(0, 12, 0));
      this.fxLightB.intensity = 2.8;
    } else if (fp.distanceTo(TYTHON_WHILLS_TEMPLE_POS) < 95) {
      this.fxLightA.color.setHex(0xffe078);
      this.fxLightA.position.copy(TYTHON_WHILLS_TEMPLE_POS).add(_v4.set(0, 8, 0));
      this.fxLightA.intensity = 3.2;
      this.fxLightB.intensity = 0;
    } else if (fp.distanceTo(TYTHON_HOME_POS) < 42) {
      this.fxLightA.color.setHex(0x90eeff);
      this.fxLightA.position.copy(TYTHON_WORKBENCH_POS).add(_v4.set(0, 3.2, 0));
      this.fxLightA.intensity = 2.6;
      this.fxLightB.intensity = 0;
    } else {
      this.fxLightA.intensity = 0;
      this.fxLightB.color.setHex(0xcce8ff);
      this.fxLightB.position.copy(fp).add(_v4.set(-40, 65, -20));
      this.fxLightB.intensity = this.atatLightningFlash * 5.0;
    }
  }
}
