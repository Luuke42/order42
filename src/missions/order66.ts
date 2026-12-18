import * as THREE from 'three';
import type { Game } from '../game';
import { clamp, lerp, mulberry32, smoothstep } from '../core/math';
import { addInkOutline, toonMat } from '../core/toon';
import { buildAWingMesh, buildRogueLiteFighterMesh, buildTieInterceptorMesh } from '../entities/shipMeshes';
import { buildFotgFighterMesh } from '../entities/fotgModels';
import { applyPbrSurface } from '../world/pbrMaterials';
import type { ForceProp } from '../world/builders';
import type { OBB } from '../world/physics';
import { Ship } from '../vehicles/ship';
import { Duelist } from '../ai/enemies';

export interface Order66Status {
  act: number; // 1..5
  objective: string;
  waypoint: THREE.Vector3 | null;
  distance: number;
  completed: boolean;
  elapsed: number;
}

export interface Order66Objective {
  stage: number; // 0..4
  totalStages: number; // 5
  title: string;
  detail: string;
  waypoint: THREE.Vector3 | null;
  completed: boolean;
}

export interface Order66Checkpoint {
  cp: number;
  act: number;
  label: string;
  elapsed: number;
}

interface CheckpointDef {
  readonly cp: number;
  readonly act: number;
  readonly label: string;
}

const CHECKPOINT_STORAGE_KEY = 'escape_order42_o66_cp';

const CHECKPOINT_DEFS: readonly CheckpointDef[] = [
  { cp: 0, act: 1, label: 'Act 1 -- Burning Jedi Temple' },
  { cp: 1, act: 2, label: 'Act 2 -- Neon Lower City (Speeder Bike)' },
  { cp: 2, act: 3, label: 'Act 3 -- Bioluminescent Jungle Canyon' },
  { cp: 3, act: 3, label: 'Act 3 -- Republic Landing Pad (ARC-170)' },
  { cp: 4, act: 4, label: 'Act 4 -- Orbital Space Battle' },
  { cp: 5, act: 5, label: 'Act 5 -- Abandoned Ice Moon Plateau' },
];

interface FireSite {
  pos: THREE.Vector3;
  outer: THREE.Mesh;
  inner: THREE.Mesh;
  phase: number;
  scale: number;
}

interface AuroraRibbon {
  mesh: THREE.Mesh;
  baseX: Float32Array;
  baseY: Float32Array;
  baseZ: Float32Array;
  phase: number;
  amp: number;
}

interface LightningChain {
  readonly ptCount: number;
  readonly pts: Float32Array;
  readonly widths: Float32Array;
  active: boolean;
  isBranch: boolean;
  violetMix: number;
}

interface SkyFighterLoop {
  readonly group: THREE.Group;
  readonly kind: 'awing' | 'tie';
  readonly centerX: number;
  readonly centerZ: number;
  readonly baseY: number;
  readonly radiusX: number;
  readonly radiusZ: number;
  readonly bobAmp: number;
  readonly omega: number;
  readonly figureEight: boolean;
  phase: number;
  fireCD: number;
  burstLeft: number;
  readonly pos: THREE.Vector3;
  readonly fwd: THREE.Vector3;
  partnerIdx: number;
}

interface SkyTracerStreak {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.MeshBasicMaterial;
  readonly pos: THREE.Vector3;
  readonly vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

const LIGHTNING_TRUNKS = 3;
const LIGHTNING_TRUNK_PTS = 15;
const LIGHTNING_BRANCHES_PER_TRUNK = 2;
const LIGHTNING_BRANCH_PTS = 7;
const LIGHTNING_TOTAL_PTS =
  LIGHTNING_TRUNKS * LIGHTNING_TRUNK_PTS +
  LIGHTNING_TRUNKS * LIGHTNING_BRANCHES_PER_TRUNK * LIGHTNING_BRANCH_PTS;

const ACT_OBJECTIVES: readonly [string, string, string][] = [
  [
    'ACT I: Escape the Burning Jedi Temple (head north down the grand stairs)',
    'Escape the Burning Jedi Temple',
    'Head north through the shattered colonnade and descend the grand stairs into the Lower City.',
  ],
  [
    'ACT II: Steal the Speeder Bike (F / Y) and blast north through the Neon City',
    'Steal the Speeder Bike & Escape the Neon City',
    'Mount the stolen Speeder Bike (F / Y) under the cyan overhang and race north to the sector gate.',
  ],
  [
    'ACT III: Race through the Jungle Canyon & steal the ARC-170 Starfighter',
    'Race Through the Jungle Canyon & Board the ARC-170',
    'Carve north through the bioluminescent canyon to the floodlit Republic Landing Pad and lift off.',
  ],
  [
    'ACT IV: Escape the Space Battle - fly north to the Abandoned Ice Moon',
    'Break Through the Orbital Space Battle',
    'Fly north past the clashing Star Destroyer fleet toward the pulsing Ice Moon beacon.',
  ],
  [
    'ACT V: Land on the Ice Moon, enter the Sanctuary Temple, and claim the Holocron',
    'Land on the Ice Moon & Claim the Jedi Holocron',
    'Set the ARC-170 down on the snow plaza (F / Y), enter the Sanctuary Temple, and claim the Holocron.',
  ],
];

const RAIN_COUNT = 650;
const RAIN_BOX_X = 88;
const RAIN_BOX_Y = 46;
const RAIN_BOX_Z = 88;

const SNOW_COUNT = 360;
const SNOW_BOX_X = 96;
const SNOW_BOX_Y = 44;
const SNOW_BOX_Z = 96;

const ICE_MOON_RADIUS = 190;

// Scratch vectors/colors (zero per-frame heap allocations)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _rainPlayerVel = new THREE.Vector3();
const _rainRelVel = new THREE.Vector3();
const _boltTan = new THREE.Vector3();
const _boltToCam = new THREE.Vector3();
const _boltSide = new THREE.Vector3();
const _prevBoltSide = new THREE.Vector3();
const _cA = new THREE.Color();
const _cB = new THREE.Color();
const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const _lookMat = new THREE.Matrix4();
const _bankQuat = new THREE.Quaternion();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _fwdAxis = new THREE.Vector3(0, 0, 1);

const COL_SUNSET_BG = new THREE.Color(0x260910);
const COL_FLASH_BG = new THREE.Color(0x6e1d22);
const COL_SPACE_BG = new THREE.Color(0x02040a);
const COL_RAIN_FOG = new THREE.Color(0x281016);
const COL_FLASH_FOG = new THREE.Color(0x682026);
const COL_HEMI_SKY = new THREE.Color(0xa63c3a);
const COL_HEMI_SKY_SPACE = new THREE.Color(0x88b4ff);
const COL_HEMI_GND = new THREE.Color(0x1b0e16);
const COL_HEMI_GND_SPACE = new THREE.Color(0x1b2844);
const COL_SUN_RED = new THREE.Color(0xff7252);
const COL_SUN_FLASH = new THREE.Color(0xffc2ba);
const COL_SUN_DEFAULT = new THREE.Color(0xfff1dc);

// Act 3 Bioluminescent Alien Jungle atmosphere palette
const COL_JUNGLE_FOG = new THREE.Color(0x1c2d32);
const COL_JUNGLE_FLASH_FOG = new THREE.Color(0x467a8a);
const COL_JUNGLE_HEMI_SKY = new THREE.Color(0x4b7a78);
const COL_JUNGLE_HEMI_GND = new THREE.Color(0x263c38);
const COL_JUNGLE_SUN = new THREE.Color(0xff9c70);
const COL_STORM_FLASH_SKY = new THREE.Color(0x9ee8ff);
const COL_LIGHTNING_CYAN = new THREE.Color(0x3cf4ff);
const COL_LIGHTNING_VIOLET = new THREE.Color(0xa85cff);
const COL_LIGHTNING_CORE_WHITE = new THREE.Color(0xffffff);
const COL_LIGHTNING_CORE_TINT = new THREE.Color(0xdcf8ff);

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
}

/** Smooth deterministic S-curve centerline for Act 3 Jungle Canyon (`z in [-820, -140]`). */
function canyonCenterX(z: number): number {
  if (z >= -140 || z <= -820) return 0;
  const u = clamp((-140 - z) / 680, 0, 1);
  const env = Math.sin(Math.PI * u);
  return env * 52 * Math.sin(u * Math.PI * 3.0);
}

/** Approximate tangent yaw (facing north = Math.PI when dx/dz = 0) along the canyon trail. */
function canyonTangentYaw(z: number): number {
  const x0 = canyonCenterX(z + 2);
  const x1 = canyonCenterX(z - 2);
  return Math.atan2(x1 - x0, -4);
}

export class Order66Mission {
  readonly group = new THREE.Group();
  active = false;
  completed = false;
  elapsed = 0;

  readonly startPos = new THREE.Vector3(0, 22, 375);
  readonly speederPos = new THREE.Vector3(0, 12, 130);
  readonly arc170Pos = new THREE.Vector3(0, 12, -880);
  readonly iceMoonPos = new THREE.Vector3(0, 1180, -1550);
  readonly holocronPos = new THREE.Vector3(0, 1181.6, -1635);
  readonly trooperSpawns: THREE.Vector3[] = [
    // Act 1 -- Burning Jedi Temple Courtyard & Grand Stairs (7 tactical defenders behind temple slabs & column cover)
    new THREE.Vector3(-5.8, 22, 347.8),
    new THREE.Vector3(6.2, 22, 341.8),
    new THREE.Vector3(-9.4, 22, 323.8),
    new THREE.Vector3(8.8, 22, 317.8),
    new THREE.Vector3(-6.4, 22, 299.8),
    new THREE.Vector3(6.8, 22, 295.8),
    new THREE.Vector3(8.2, 12, 225.8),
    // Act 2 -- Cyberpunk Neon City Avenue Street Barricades (5 tactical defenders)
    new THREE.Vector3(-6.8, 12, 201.8),
    new THREE.Vector3(7.4, 12, 189.8),
    new THREE.Vector3(-8.6, 12, 165.8),
    new THREE.Vector3(7.8, 12, 151.8),
    new THREE.Vector3(-9.5, 12, 111.8),
    // Act 3 -- Jungle Republic Landing Pad Perimeter guarding the ARC-170 (5 tactical defenders)
    new THREE.Vector3(-8.5, 12, -838.2),
    new THREE.Vector3(8.5, 12, -840.2),
    new THREE.Vector3(-13.5, 12, -852.2),
    new THREE.Vector3(-9.8, 12, -865.2),
    new THREE.Vector3(9.8, 12, -866.2),
    // Act 5 -- Abandoned Ice Moon Imperial Purge Squad guarding the snowy Sanctuary approach (3 troopers)
    new THREE.Vector3(-6.2, 1180, -1590),
    new THREE.Vector3(6.2, 1180, -1592),
    new THREE.Vector3(0, 1180, -1600),
  ];
  readonly purgeCommanderPos = new THREE.Vector3(0, 1180.24, -1612.5);

  onComplete?: (elapsed: number) => void;

  private act = 1;
  private currentCp = 0;
  private shipDestroyedT = 0;
  private built = false;
  private firstUpdatePending = false;
  private ownedArc170: Ship | null = null;
  private purgeCommander: Duelist | null = null;
  private purgeCommanderDefeated = false;
  private purgeCommanderIntroShown = false;
  private holocronGateToastCD = 0;

  // Mission-dedicated colliders, walkables & telekinesis ForceProps
  readonly obbs: OBB[] = [];
  readonly walkables: THREE.Mesh[] = [];
  private readonly missionForceProps: ForceProp[] = [];
  private readonly missionForcePropYaws: number[] = [];
  private savedMeridianForceProps: ForceProp[] | null = null;
  private savedWaterColorHex: number | null = null;
  private savedSceneBeforeRender: THREE.Scene['onBeforeRender'] | null = null;

  // Waypoint scratch targets
  private readonly stairFootWp = new THREE.Vector3(0, 12.5, 226);
  private readonly cityGateWp = new THREE.Vector3(0, 13.5, -140);

  // Sky, weather & multi-layer glowing storm lightning visuals
  private readonly weatherRnd = mulberry32(660777);
  private skyDome!: THREE.Mesh;
  private skyDomeMat!: THREE.MeshBasicMaterial;
  private rainLines!: THREE.LineSegments;
  private rainMat!: THREE.LineBasicMaterial;
  private rainGeo!: THREE.BufferGeometry;
  private rainOffsets = new Float32Array(RAIN_COUNT * 3);
  private lightningGroup = new THREE.Group();
  private lightningCoreMesh!: THREE.Mesh;
  private lightningHaloMesh!: THREE.Mesh;
  private lightningCoreGeo!: THREE.BufferGeometry;
  private lightningHaloGeo!: THREE.BufferGeometry;
  private lightningCoreMat!: THREE.MeshBasicMaterial;
  private lightningHaloMat!: THREE.MeshBasicMaterial;
  private readonly lightningChains: LightningChain[] = [];
  private readonly lightningCloudSprites: THREE.Sprite[] = [];
  private lightningFlash = 0;
  private lightningBoltT = 0;
  private lightningBoltMaxT = 0.34;
  private lightningCD = 0.65;

  // Snow on Abandoned Ice Moon
  private snowPoints!: THREE.Points;
  private snowMat!: THREE.PointsMaterial;
  private snowGeo!: THREE.BufferGeometry;
  private snowPositions = new Float32Array(SNOW_COUNT * 3);

  // Animated setpiece references
  private readonly fireSites: FireSite[] = [];
  private readonly fireLights: THREE.PointLight[] = [];
  private padLight!: THREE.PointLight;
  private emberAcc = 0;
  private steamAcc = 0;
  private readonly steamVents: THREE.Vector3[] = [];
  private readonly neonPulseMats: { mat: THREE.MeshBasicMaterial; baseHex: number; speed: number; phase: number }[] = [];

  // Waypoint beacons (Speeder overhang ring, ARC-170 pad beacon, Ice Moon orbital beam)
  private speederBeaconGroup = new THREE.Group();
  private speederRingMesh!: THREE.Mesh;
  private padBeaconGroup = new THREE.Group();
  private padBeaconRing!: THREE.Mesh;
  private moonBeaconGroup = new THREE.Group();
  private moonBeamOuterMat!: THREE.MeshBasicMaterial;
  private moonBeamCoreMat!: THREE.MeshBasicMaterial;
  private readonly moonPulseRings: THREE.Mesh[] = [];
  private readonly padBeacons: THREE.MeshBasicMaterial[] = [];
  private readonly runwayGuideMats: THREE.MeshBasicMaterial[] = [];
  private readonly runwayChevronMats: THREE.MeshBasicMaterial[] = [];
  private junglePylonLampMat?: THREE.MeshBasicMaterial;
  private junglePylonHaloMat?: THREE.MeshBasicMaterial;

  // Overhead looping atmospheric dogfight fighters & tracer streaks (Acts 1--3)
  private readonly skyDogfightGroup = new THREE.Group();
  private readonly skyFighters: SkyFighterLoop[] = [];
  private readonly skyTracers: SkyTracerStreak[] = [];
  private skyTracerCursor = 0;

  // Ice Moon Aurora, Holocron & Completion shockwave
  private readonly auroras: AuroraRibbon[] = [];
  private holocronGroup = new THREE.Group();
  private holocronCore!: THREE.Mesh;
  private holocronFrame!: THREE.Group;
  private holocronRingA!: THREE.Mesh;
  private holocronRingB!: THREE.Mesh;
  private holocronHaloMat!: THREE.MeshBasicMaterial;
  private sanctuaryLight!: THREE.PointLight;
  private claimShockRing!: THREE.Mesh;
  private claimShockMat!: THREE.MeshBasicMaterial;
  private claimAnimT = 0;

  constructor(private game: Game) {
    this.group.name = 'order66-mission';
    this.group.visible = false;
    this.game.scene.add(this.group);

    // Borrow permanent scene-root pooled PointLights (Rule 1 compliant, minimizes NUM_POINT_LIGHTS)
    const isMobile = this.game.input.isMobile;
    this.fireLights.push(this.game.borrowPointLight(0));
    if (!isMobile) {
      this.fireLights.push(this.game.borrowPointLight(1));
    }
    this.padLight = this.game.borrowPointLight(isMobile ? 1 : 2);
    this.sanctuaryLight = this.game.borrowPointLight(isMobile ? 1 : 3);
  }

  // ---------------------------------------------------------------------------
  // Static Checkpoint Persistence Helpers (`localStorage` key `'escape_order42_o66_cp'`)
  // ---------------------------------------------------------------------------
  static getSavedCheckpoint(): { cp: number; act: number; label: string; elapsed: number } | null {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(CHECKPOINT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<Order66Checkpoint> | null;
      if (!parsed || typeof parsed.cp !== 'number' || !Number.isFinite(parsed.cp)) return null;
      const cp = clamp(Math.floor(parsed.cp), 0, CHECKPOINT_DEFS.length - 1);
      const def = CHECKPOINT_DEFS[cp];
      const act =
        typeof parsed.act === 'number' && Number.isFinite(parsed.act)
          ? clamp(Math.floor(parsed.act), 1, 5)
          : def.act;
      const label = typeof parsed.label === 'string' && parsed.label.length > 0 ? parsed.label : def.label;
      const elapsed =
        typeof parsed.elapsed === 'number' && Number.isFinite(parsed.elapsed) && parsed.elapsed >= 0
          ? parsed.elapsed
          : 0;
      return { cp, act, label, elapsed };
    } catch {
      return null;
    }
  }

  static clearCheckpoint(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(CHECKPOINT_STORAGE_KEY);
      }
    } catch {
      // Guarded against privacy / sandboxed storage modes
    }
  }

  private saveCheckpoint(cp: number, showToast: boolean): void {
    const clampedCp = clamp(cp, 0, CHECKPOINT_DEFS.length - 1);
    const def = CHECKPOINT_DEFS[clampedCp];
    this.currentCp = clampedCp;
    const payload: Order66Checkpoint = {
      cp: def.cp,
      act: def.act,
      elapsed: Number(this.elapsed.toFixed(2)),
      label: def.label,
    };
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(payload));
      }
    } catch {
      // Guarded against privacy / quota errors
    }
    if (showToast) {
      this.game.hud?.toast(`CHECKPOINT SAVED: ${def.label}`, '#ffd84f');
      this.game.research?.log('order66_checkpoint', {
        cp: payload.cp,
        act: payload.act,
        elapsed: payload.elapsed,
        label: payload.label,
      });
    }
  }

  private advanceCheckpoint(nextCp: number): void {
    if (nextCp <= this.currentCp || nextCp >= CHECKPOINT_DEFS.length) return;
    this.saveCheckpoint(nextCp, true);
  }

  // ---------------------------------------------------------------------------
  // Lifecycle: enter() / respawnAtCheckpoint() / exit()
  // ---------------------------------------------------------------------------
  enter(useCheckpoint = false): void {
    if (!this.built) {
      this.buildScene();
      this.built = true;
    }
    if (!this.group.parent) {
      this.game.scene.add(this.group);
    }

    const saved = useCheckpoint ? Order66Mission.getSavedCheckpoint() : null;
    const resumeCp = saved && saved.cp > 0 ? saved.cp : 0;

    const wasActive = this.active;
    this.active = true;
    this.completed = false;
    this.claimAnimT = 0;
    this.shipDestroyedT = 0;
    this.lightningFlash = 0;
    this.lightningCD = 0.85;
    this.firstUpdatePending = true;

    if (resumeCp > 0 && saved) {
      this.currentCp = resumeCp;
      this.act = CHECKPOINT_DEFS[resumeCp].act;
      this.elapsed = saved.elapsed;
    } else {
      this.currentCp = 0;
      this.act = 1;
      this.elapsed = 0;
    }

    this.group.visible = true;
    this.group.updateMatrixWorld(true);
    const onMoonAct = this.act >= 5;
    const firePositions: [number, number][] = this.fireLights.length === 1
      ? [[0, 345]]
      : [[-10, 362], [10, 312]];
    for (let i = 0; i < this.fireLights.length; i++) {
      const fl = this.fireLights[i];
      const [fx, fz] = firePositions[i];
      fl.color.setHex(0xff6a28);
      fl.distance = 68;
      fl.decay = 1.6;
      fl.position.set(fx, 26.5, fz);
      fl.intensity = onMoonAct ? 0 : 3.4;
    }
    if (!onMoonAct || this.sanctuaryLight !== this.padLight) {
      this.padLight.color.setHex(0xffdfa0);
      this.padLight.distance = 58;
      this.padLight.decay = 1.5;
      this.padLight.position.set(this.arc170Pos.x, 25, this.arc170Pos.z);
      this.padLight.intensity = onMoonAct ? 0 : 3.2;
    }
    if (onMoonAct || this.sanctuaryLight !== this.padLight) {
      this.sanctuaryLight.color.setHex(0xffc864);
      this.sanctuaryLight.distance = 36;
      this.sanctuaryLight.decay = 1.5;
      this.sanctuaryLight.position.set(this.iceMoonPos.x, this.iceMoonPos.y + 6.5, this.iceMoonPos.z - 75.5);
      this.sanctuaryLight.intensity = onMoonAct ? 3.5 : 0;
    }

    // Wire Physics alternate-map hooks cleanly
    const phys = this.game.phys;
    phys.suppressIsland = true;
    phys.extraObbs = this.obbs;
    phys.extraWalkables = this.walkables;
    phys.floorOverride = (x, z, fromY) => this.floorAt(x, z, fromY);

    // Swap ForceProps so Force Grip & Throw works on shattered Temple blocks & Cyber canisters
    if (!wasActive && this.game.world?.forceProps) {
      this.savedMeridianForceProps = this.game.world.forceProps;
    }
    if (this.game.world?.forceProps) {
      this.resetMissionForceProps();
      this.game.world.forceProps = this.missionForceProps;
    }

    // Darken ocean water sheet while storming
    if (this.game.world?.water) {
      const wMat = this.game.world.water.material as THREE.MeshStandardMaterial;
      if (wMat?.color) {
        if (this.savedWaterColorHex === null) this.savedWaterColorHex = wMat.color.getHex();
        wMat.color.setHex(0x10080d);
      }
    }

    // Chain scene.onBeforeRender so our blood-red sunset / jungle fog & hemi blend always applies after space.updateEnvironment
    if (!wasActive) {
      this.savedSceneBeforeRender = this.game.scene.onBeforeRender;
      const prevHook = this.savedSceneBeforeRender;
      const sceneRef = this.game.scene;
      sceneRef.onBeforeRender = (...args: Parameters<THREE.Scene['onBeforeRender']>) => {
        if (prevHook) prevHook.apply(sceneRef, args);
        if (this.active) this.applyAtmosphereOverrides();
      };
    }

    // Spawn Order 66 ambush troopers + Act 5 Ice Moon Purge Commander / Inquisitor Duelist cleanly via EnemyManager
    if (this.purgeCommander) {
      this.purgeCommander.dispose();
      this.purgeCommander = null;
    }
    this.purgeCommanderDefeated = false;
    this.purgeCommanderIntroShown = false;
    this.holocronGateToastCD = 0;
    this.purgeCommander = new Duelist(this.game, this.purgeCommanderPos, {
      maxHp: 240,
      maxGuard: 130,
      noRespawn: true,
      mainColor: 0x171820,
      jointColor: 0xc01824,
      bladeColor: 0xff2030,
      scale: 1.06,
    });
    this.game.enemies?.setOrder66Mode(true, this.trooperSpawns, undefined, [this.purgeCommander]);

    // Reset Holocron, beacons & active overhead tracer streaks
    this.holocronGroup.visible = true;
    this.holocronGroup.scale.setScalar(1);
    this.claimShockRing.visible = false;
    this.speederBeaconGroup.visible = true;
    this.padBeaconGroup.visible = true;
    this.moonBeaconGroup.visible = true;
    for (let i = 0; i < this.skyTracers.length; i++) {
      this.skyTracers[i].life = 0;
      this.skyTracers[i].mesh.visible = false;
    }

    if (resumeCp === 0) {
      this.saveCheckpoint(0, false);
    }

    this.stageAtCheckpoint(this.currentCp);
    if (resumeCp > 0) {
      this.game.hud?.toast(`Resumed Checkpoint: ${CHECKPOINT_DEFS[resumeCp].label}`, '#ffd84f');
    }
    this.applyAtmosphereOverrides();
  }

  /** Seamlessly respawn the player at their latest saved Order 66 checkpoint with full HP & properly staged vehicle. */
  respawnAtCheckpoint(): void {
    if (!this.active) {
      this.enter(true);
      return;
    }
    const saved = Order66Mission.getSavedCheckpoint();
    const cp = clamp(saved ? saved.cp : this.currentCp, 0, CHECKPOINT_DEFS.length - 1);
    this.currentCp = cp;
    this.act = CHECKPOINT_DEFS[cp].act;
    this.shipDestroyedT = 0;

    if (this.game.world?.forceProps === this.missionForceProps) {
      this.resetMissionForceProps();
    }
    if (cp >= 5 && this.purgeCommander && !this.purgeCommanderDefeated) {
      this.purgeCommander.reset(this.purgeCommanderPos, 0);
      this.holocronGateToastCD = 0;
    }

    this.stageAtCheckpoint(cp);
    this.applyAtmosphereOverrides();
    this.game.hud?.toast(`Respawned: ${CHECKPOINT_DEFS[cp].label}`, '#ffd84f');
    this.game.research?.log('order66_respawn', { cp, act: this.act, elapsed: Number(this.elapsed.toFixed(2)) });
  }

  exit(): void {
    if (!this.active && !this.group.visible) return;
    this.active = false;
    this.group.visible = false;
    this.firstUpdatePending = false;
    this.padLight.intensity = 0;
    this.sanctuaryLight.intensity = 0;
    for (let i = 0; i < this.fireLights.length; i++) {
      this.fireLights[i].intensity = 0;
    }
    this.game.audio.stormRain(0);

    if (this.rainLines) this.rainLines.visible = false;
    if (this.snowPoints) this.snowPoints.visible = false;
    if (this.lightningGroup) this.lightningGroup.visible = false;
    if (this.skyDome) this.skyDome.visible = false;
    this.skyDogfightGroup.visible = false;

    // Restore Meridian Isle physics
    const phys = this.game.phys;
    phys.suppressIsland = false;
    phys.extraObbs = [];
    phys.extraWalkables = [];
    phys.floorOverride = null;

    // Restore Meridian Isle ForceProps
    if (this.savedMeridianForceProps && this.game.world) {
      this.game.world.forceProps = this.savedMeridianForceProps;
      this.savedMeridianForceProps = null;
    }

    // Restore ocean water tint & lighting
    if (this.savedWaterColorHex !== null && this.game.world?.water) {
      const wMat = this.game.world.water.material as THREE.MeshStandardMaterial;
      wMat?.color?.setHex(this.savedWaterColorHex);
      this.savedWaterColorHex = null;
    }
    if (this.game.world?.sun) {
      this.game.world.sun.color.copy(COL_SUN_DEFAULT);
      this.game.world.sun.intensity = 2.8;
    }
    if (this.savedSceneBeforeRender !== null) {
      this.game.scene.onBeforeRender = this.savedSceneBeforeRender;
      this.savedSceneBeforeRender = null;
    }

    // Dispose Act 5 Purge Commander boss & restore Meridian Isle patrols & fighters
    if (this.purgeCommander) {
      this.purgeCommander.dispose();
      this.purgeCommander = null;
    }
    this.purgeCommanderDefeated = false;
    this.purgeCommanderIntroShown = false;
    this.holocronGateToastCD = 0;
    this.game.enemies?.setOrder66Mode(false);

    // Hide mission-created ARC-170 if we spawned our own fallback instance
    if (this.ownedArc170) {
      if (this.ownedArc170.occupied) this.game.forceFoot();
      this.ownedArc170.group.visible = false;
    }

    // Refresh Meridian Isle sky/fog/hemi immediately
    if (this.game.space && this.game.player) {
      this.game.space.updateEnvironment(this.game.focusPos().y, 0, 0, 0);
    }
  }

  private ensureVehiclesExist() {
    const speeder = this.game.hovers?.find((h) => h.kind === 'speeder');
    let arc = this.game.ships?.find((s) => s.variant === 'arc170');
    if (!arc && this.game.ships) {
      arc = new Ship(this.game, this.arc170Pos.x, this.arc170Pos.z, Math.PI, 'arc170');
      this.game.ships.push(arc);
      this.ownedArc170 = arc;
    }
    return { speeder, arc };
  }

  private stageAtCheckpoint(cp: number): void {
    const p = this.game.player;
    if (p) {
      this.game.forceFoot();
      p.dead = false;
      p.deadT = 0;
      p.health = 100;
      p.force = 100;
      p.lastHurt = -99;
      p.swing = null;
      p.lockTarget = null;
      p.clearFlashVisuals();
      p.avatar.clearShot(0);
      p.avatar.play('Idle_Loop', 0);
      p.avatar.root.quaternion.identity();
      p.avatar.body.position.set(0, 0, 0);
      p.avatar.body.rotation.set(0, 0, 0);
    }

    const { speeder, arc } = this.ensureVehiclesExist();
    if (speeder) {
      speeder.occupied = false;
      speeder.reset(this.speederPos.x, this.speederPos.z, Math.PI);
      speeder.group.visible = true;
    }
    if (arc) {
      arc.occupied = false;
      arc.placeLanded(this.arc170Pos.x, this.arc170Pos.z, Math.PI, 60);
      arc.group.visible = true;
    }

    let camSnapY = 25;
    let camSnapX = 0;
    let camSnapZ = 380;
    let snapYaw = Math.PI;

    switch (cp) {
      case 0:
      default: {
        // Checkpoint 0: Act 1 -- Burning Jedi Temple (foot at startPos)
        if (p) {
          p.place(this.startPos.x, this.startPos.z, Math.PI, 60);
          p.pos.y = 22.1;
          p.vel.set(0, 0, 0);
          p.respawnPoint.set(this.startPos.x, 22.1, this.startPos.z);
          p.avatar.setVisible(true);
          p.avatar.saber.on = true;
        }
        camSnapX = this.startPos.x;
        camSnapY = 24.8;
        camSnapZ = this.startPos.z + 4.2;
        break;
      }

      case 1: {
        // Checkpoint 1: Act 2 -- Neon Lower City (foot right beside Speeder at (0, 12, 138), Speeder staged at (0, 12, 130))
        if (p) {
          p.place(0, 138, Math.PI, 60);
          p.pos.y = 12.1;
          p.vel.set(0, 0, 0);
          p.respawnPoint.set(0, 12.1, 138);
          p.avatar.setVisible(true);
          p.avatar.saber.on = true;
        }
        camSnapX = 0;
        camSnapY = 14.8;
        camSnapZ = 142.2;
        break;
      }

      case 2: {
        // Checkpoint 2: Act 3 -- Bioluminescent Jungle Canyon (on/beside Speeder at (0, 12, -148) facing north)
        if (speeder) {
          speeder.reset(0, -148, Math.PI);
          speeder.group.visible = true;
        }
        if (p && speeder) {
          p.place(0, -148, Math.PI, 60);
          p.respawnPoint.set(0, 12.1, -148);
          this.game.activeHover = speeder;
          speeder.occupied = true;
          speeder.lap.idx = -1;
          speeder.lap.active = false;
          p.avatar.setVisible(true);
          p.avatar.saber.on = false;
          p.mode = 'hover';
          p.pos.copy(speeder.pos);
        } else if (p) {
          p.place(0, -148, Math.PI, 60);
          p.pos.y = 12.1;
          p.vel.set(0, 0, 0);
          p.respawnPoint.set(0, 12.1, -148);
          p.avatar.setVisible(true);
          p.avatar.saber.on = true;
        }
        camSnapX = 0;
        camSnapY = 14.5;
        camSnapZ = -142.5;
        break;
      }

      case 3: {
        // Checkpoint 3: Act 3 -- Republic Landing Pad (foot beside ARC-170 at (0, 12, -858), ARC-170 staged at (0, 12, -880))
        if (p) {
          p.place(0, -858, Math.PI, 60);
          p.pos.y = 12.1;
          p.vel.set(0, 0, 0);
          p.respawnPoint.set(0, 12.1, -858);
          p.avatar.setVisible(true);
          p.avatar.saber.on = true;
        }
        camSnapX = 0;
        camSnapY = 14.8;
        camSnapZ = -853.8;
        break;
      }

      case 4: {
        // Checkpoint 4: Act 4 - Orbital Space Battle (flying ARC-170 at (60, 1075, 360) heading north toward Ice Moon)
        const yawToMoon = Math.atan2(this.iceMoonPos.x - 60, this.iceMoonPos.z - 360);
        snapYaw = yawToMoon;
        if (arc && p) {
          arc.placeFlying(60, 1075, 360, yawToMoon, 82);
          this.game.activeShip = arc;
          arc.occupied = true;
          p.avatar.saber.on = false;
          p.avatar.setVisible(false);
          p.mode = 'ship';
          p.pos.copy(arc.pos);
          p.vel.set(0, 0, 0);
          p.respawnPoint.set(60, 1075, 360);
          this.game.hyperspace?.trigger(1.08, 0.72);
        } else if (p) {
          p.place(60, 360, yawToMoon, 60);
          p.pos.y = 1075;
          p.respawnPoint.set(60, 1075, 360);
        }
        camSnapX = 60 - Math.sin(yawToMoon) * 16.5;
        camSnapY = 1079.2;
        camSnapZ = 360 - Math.cos(yawToMoon) * 16.5;
        break;
      }

      case 5: {
        // Checkpoint 5: Act 5 -- Abandoned Ice Moon Plateau (foot at (0, 1180, -1525) with ARC-170 landed at (-14, 1180, -1530))
        if (arc) {
          arc.placeLanded(-14, -1530, Math.PI, 1250);
          arc.group.visible = true;
        }
        if (p) {
          p.place(0, -1525, Math.PI, 1250);
          p.pos.y = 1180.1;
          p.vel.set(0, 0, 0);
          p.respawnPoint.set(0, 1180.1, -1525);
          p.avatar.setVisible(true);
          p.avatar.saber.on = true;
        }
        camSnapX = 0;
        camSnapY = 1182.8;
        camSnapZ = -1520.8;
        break;
      }
    }

    if (this.game.cam) {
      this.game.cam.resetUp();
      this.game.cam.yaw = snapYaw;
      this.game.cam.pitch = 0.22;
    }
    if (this.game.camera) {
      this.game.camera.fov = 70;
      this.game.camera.updateProjectionMatrix();
      this.game.camera.position.set(camSnapX, camSnapY, camSnapZ);
    }
    if (this.game.space && p) {
      const fp = this.game.focusPos();
      const shipSpd = p.mode === 'ship' && arc ? arc.speed : 0;
      this.game.space.updateEnvironment(fp.y, 0, shipSpd, 0);
    }
  }

  // ---------------------------------------------------------------------------
  // Authoritative Ground Height Override
  // ---------------------------------------------------------------------------
  floorAt(x: number, z: number, curY?: number): number | null {
    if (!this.active) return null;

    // 1. Abandoned Ice Moon Plateau in deep space: (0, 1180, -1550), radius = 190 m
    const dMoon = Math.hypot(x - this.iceMoonPos.x, z - this.iceMoonPos.z);
    if (dMoon <= ICE_MOON_RADIUS) {
      let highProbe = false;
      if (curY !== undefined && curY !== 600) {
        highProbe = curY > 900;
      } else if (curY === 600) {
        // Physics.floorAt(x, z) defaults fromY = 600 (used by ship.altitude & crash floor check).
        // Treat as Ice Moon floor only when the active focus is actually up at moon elevation!
        const fp = this.game.player ? this.game.focusPos() : null;
        if (fp && fp.y > 1177 && Math.hypot(x - fp.x, z - fp.z) < 40) {
          highProbe = true;
        }
      } else {
        const fp = this.game.player ? this.game.focusPos() : null;
        highProbe = !!fp && fp.y > 900;
      }

      if (highProbe) {
        // Slight raised frosted stone dais inside the Sanctuary Temple (-1645..-1614)
        if (Math.abs(x) <= 13.5 && z <= -1613 && z >= -1646) {
          const ramp = smoothstep(-1613, -1617.5, z);
          return 1180 + ramp * 0.45;
        }
        return 1180;
      }
    }

    // 2. Act 1 -- Burning Jedi Temple Plateau: x in [-98, 98], z in [280, 440], ground y = 22
    if (z >= 280 && z <= 440 && Math.abs(x) <= 98) {
      return 22;
    }

    // 3. Open Grand Staircase descending north: z = 280 -> 230, y = 22 -> 12
    if (z >= 230 && z < 280) {
      if (Math.abs(x) <= 26) {
        return 12 + ((z - 230) / 50) * 10;
      }
      if (Math.abs(x) <= 240) {
        return 12;
      }
    }

    // 4. Act 2 -- Cyberpunk Rainy Neon City: x in [-220, 220], z in [-140, 230], ground y = 12
    if (z >= -140 && z < 230 && Math.abs(x) <= 220) {
      if (Math.abs(x) >= 21.5 && Math.abs(x) <= 33) {
        return 12.16; // raised avenue sidewalks
      }
      return 12;
    }

    // 5a. Republic Landing Pad clearing & wide northern ARC-170 departure corridor:
    //     completely open and flat y = 12 across x in [-110, +110], z in [-1320, -820] (ZERO raised hills!)
    if (Math.abs(x) <= 110 && z >= -1320 && z <= -820) {
      return 12;
    }

    // 5b. Act 3 -- Alien Jungle Canyon & Outer Landing Pad Flanks: z in [-970, -140], ground y = 12
    if (z >= -970 && z < -140 && Math.abs(x) <= 260) {
      const cx = canyonCenterX(z);
      const off = Math.abs(x - cx);
      if (off <= 34) return 12;
      // Gentle mossy bank rise up toward canyon rock walls (strictly south/outside of pad departure corridor)
      return 12 + smoothstep(34, 56, off) * 2.4;
    }

    // 6. Broad Order 66 surface basin [-1100, 1100] x [-1380, 450] so hidden island peaks never poke through
    if (Math.abs(x) <= 1100 && z >= -1380 && z <= 450) {
      return 12;
    }

    return 0;
  }

  // ---------------------------------------------------------------------------
  // Status & HUD Objective Queries
  // ---------------------------------------------------------------------------
  private isPurgeCommanderAlive(): boolean {
    return !!(this.purgeCommander && this.purgeCommander.alive && !this.purgeCommanderDefeated);
  }

  private currentWaypoint(): THREE.Vector3 | null {
    if (this.completed) return null;
    const p = this.game.player;
    const fp = p ? this.game.focusPos() : this.startPos;

    switch (this.act) {
      case 1:
        return this.stairFootWp;
      case 2:
        if (p?.mode === 'hover' || fp.z < 118) return this.cityGateWp;
        return this.speederPos;
      case 3:
        if (p?.mode === 'ship') return this.iceMoonPos;
        return this.arc170Pos;
      case 4:
        return this.iceMoonPos;
      case 5:
      default:
        if (p?.mode === 'ship' && this.game.ship?.state === 'flying') {
          return this.iceMoonPos;
        }
        if (this.isPurgeCommanderAlive() && this.purgeCommander) {
          return this.purgeCommander.pos;
        }
        return this.holocronPos;
    }
  }

  getStatus(): Order66Status {
    const wp = this.currentWaypoint();
    const fp = this.game.player ? this.game.focusPos() : this.startPos;
    const distance = wp ? fp.distanceTo(wp) : 0;
    const idx = clamp(this.act - 1, 0, ACT_OBJECTIVES.length - 1);
    let objective: string;
    if (this.completed) {
      objective = `MISSION COMPLETE -- Jedi Holocron Claimed! (${formatElapsed(this.elapsed)})`;
    } else if (this.act === 5 && this.isPurgeCommanderAlive()) {
      objective = 'ACT V: Defeat the Imperial Purge Commander at the Sanctuary steps to claim the Holocron';
    } else if (this.act === 5) {
      objective = 'ACT V: Purge Commander defeated -- enter the Sanctuary Temple and claim the Holocron';
    } else {
      objective = ACT_OBJECTIVES[idx][0];
    }

    return {
      act: this.act,
      objective,
      waypoint: wp ? wp.clone() : null,
      distance,
      completed: this.completed,
      elapsed: this.elapsed,
    };
  }

  /** Used directly by HUD.update() mission objective panel & 3D screen-projected waypoint diamond. */
  getObjective(): Order66Objective {
    const idx = clamp(this.act - 1, 0, ACT_OBJECTIVES.length - 1);
    const wp = this.currentWaypoint();
    let title = this.completed ? 'Jedi Holocron Recovered!' : ACT_OBJECTIVES[idx][1];
    let detail = this.completed
      ? `Escaped Order 66 and claimed the Holocron in ${formatElapsed(this.elapsed)}.`
      : ACT_OBJECTIVES[idx][2];
    if (!this.completed && this.act === 5) {
      if (this.isPurgeCommanderAlive()) {
        title = 'Defeat the Imperial Purge Commander';
        detail = 'Duel the Purge Commander at the Sanctuary steps (Parry Blue Glint / Dodge Red Glint) to unlock the Holocron.';
      } else {
        title = 'Claim the Jedi Holocron';
        detail = 'The Purge Commander has fallen! Enter the Sanctuary Temple and claim the Jedi Holocron.';
      }
    }
    return {
      stage: idx,
      totalStages: 5,
      title,
      detail,
      waypoint: wp,
      completed: this.completed,
    };
  }

  // ---------------------------------------------------------------------------
  // Per-Frame Mission Update
  // ---------------------------------------------------------------------------
  update(dt: number): void {
    if (!this.active) return;

    if (this.firstUpdatePending) {
      this.firstUpdatePending = false;
      this.ensureVehiclesExist();
    }

    if (!this.completed) {
      this.elapsed += dt;
    }

    // Enforce Critical Design Constraint: No skateboard, GT3 car, or podracer during Order 66
    const p = this.game.player;
    if (p) {
      if (
        p.mode === 'skate' ||
        p.mode === 'car' ||
        (p.mode === 'hover' && this.game.activeHover?.kind === 'podracer')
      ) {
        this.game.forceFoot();
        this.game.hud?.toast('Order 66 Escape: Only Jedi On-Foot, Speeder Bike & ARC-170', '#ff8066');
      }

      // Seamless checkpoint respawn safety net on player defeat or ARC-170 destruction
      if (p.dead && p.deadT <= 0.12) {
        this.respawnAtCheckpoint();
        return;
      }
      if (p.mode === 'ship' && this.game.ship?.state === 'destroyed') {
        this.shipDestroyedT += dt;
        if (this.shipDestroyedT >= 2.1) {
          this.respawnAtCheckpoint();
          return;
        }
      } else {
        this.shipDestroyedT = 0;
      }
    }

    this.updateActProgression();
    this.updateIceMoonFlightAssist(dt);
    this.updateWeatherAndSky(dt);
    this.updateTempleFiresAndCityFX(dt);
    this.updateSkyDogfights(dt);
    this.updateBeaconsAndAurora(dt);
    this.updateHolocron(dt);
    this.applyAtmosphereOverrides();
  }

  private advanceAct(nextAct: number): void {
    if (nextAct <= this.act || nextAct > 5) return;
    this.act = nextAct;
    const msg = ACT_OBJECTIVES[nextAct - 1][0];
    const colors = ['#ff8866', '#5ff0ff', '#ffd84f', '#7fd8ff', '#a8f8ff'];
    this.game.hud?.toast(msg, colors[nextAct - 1] ?? '#7fd8ff');
    this.game.research?.log('order66_act', { act: nextAct, elapsed: Number(this.elapsed.toFixed(2)) });
  }

  private updateActProgression(): void {
    const p = this.game.player;
    if (!p) return;
    const fp = this.game.focusPos();

    // Keep player respawn anchored to the active Order 66 checkpoint
    if (p.mode === 'foot' && !p.dead) {
      if (this.currentCp >= 5 || (fp.y > 950 && Math.hypot(fp.x - this.iceMoonPos.x, fp.z - this.iceMoonPos.z) <= ICE_MOON_RADIUS)) {
        p.respawnPoint.set(0, 1180.1, -1525);
      } else if (this.currentCp >= 3 || (this.act >= 3 && fp.z < -780)) {
        p.respawnPoint.set(0, 12.1, -858);
      } else if (this.currentCp >= 2 || (this.act >= 3 && fp.z < -130)) {
        p.respawnPoint.set(0, 12.1, -148);
      } else if (this.currentCp >= 1 || this.act >= 2 || fp.z < 245) {
        p.respawnPoint.set(0, 12.1, 138);
      } else {
        p.respawnPoint.set(0, 22.1, 375);
      }
    }

    if (this.act === 1) {
      if (fp.z <= 236 || p.mode === 'hover' || p.mode === 'ship') {
        this.advanceAct(2);
      }
    }
    if (this.currentCp < 1 && (this.act >= 2 || fp.z <= 236 || p.mode === 'hover')) {
      this.advanceCheckpoint(1);
    }

    if (this.act === 2) {
      if (fp.z <= -135 || p.mode === 'ship') {
        this.advanceAct(3);
      }
    }
    if (this.currentCp < 2 && (this.act >= 3 || fp.z <= -135)) {
      this.advanceCheckpoint(2);
    }

    // Checkpoint 3: Reaching the Floodlit Republic Landing Pad clearing or boarding ARC-170
    if (this.currentCp < 3 && ((fp.z <= -795 && fp.y <= 580) || (p.mode === 'ship' && fp.y <= 580))) {
      if (this.act < 3) this.advanceAct(3);
      this.advanceCheckpoint(3);
    }

    if (this.act <= 3) {
      if (fp.y > 580) {
        this.advanceAct(4);
      }
    }
    if (this.currentCp < 4 && (this.act >= 4 || fp.y > 580)) {
      this.advanceCheckpoint(4);
    }

    if (this.act <= 4) {
      const dMoon3D = fp.distanceTo(this.iceMoonPos);
      const dMoonXZ = Math.hypot(fp.x - this.iceMoonPos.x, fp.z - this.iceMoonPos.z);
      if (fp.y > 950 && (dMoon3D < 255 || dMoonXZ <= ICE_MOON_RADIUS + 15)) {
        this.advanceAct(5);
      }
    }
    if (this.currentCp < 5 && this.act >= 5) {
      this.advanceCheckpoint(5);
    }
  }

  /**
   * Gentle approach cushion around the Ice Moon rim so an ARC-170 flying north from ORBIT_Y (1080 m)
   * towards the y = 1180 snow plateau climbs smoothly over the rim instead of clipping the cliff edge.
   */
  private updateIceMoonFlightAssist(dt: number): void {
    const p = this.game.player;
    if (!p || p.mode !== 'ship' || dt <= 0) return;
    const s = this.game.ship;
    if (!s || s.state !== 'flying') return;

    const dXZ = Math.hypot(s.pos.x - this.iceMoonPos.x, s.pos.z - this.iceMoonPos.z);
    if (dXZ < 255 && dXZ > 140 && s.pos.y > 960 && s.pos.y < 1192) {
      const rimFactor = smoothstep(255, 175, dXZ);
      const minSafeY = lerp(1080, 1192, rimFactor);
      if (s.pos.y < minSafeY) {
        s.pos.y = lerp(s.pos.y, minSafeY, 1 - Math.exp(-5.5 * dt));
        s.sync();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Weather, Stormy Sunset Sky, Rain Streaks, Crimson Lightning & Snow
  // ---------------------------------------------------------------------------
  private updateWeatherAndSky(dt: number): void {
    const camPos = this.game.camera.position;
    const sf = clamp(this.game.space?.spaceFactor ?? smoothstep(300, 720, camPos.y), 0, 1);

    // 1. Stormy Blood-Red Sunset Sky Dome (illuminates vividly with storm lightning flashes!)
    const domeAlpha = 1 - smoothstep(0.06, 0.80, sf);
    this.skyDome.visible = domeAlpha > 0.004;
    if (this.skyDome.visible) {
      this.skyDome.position.copy(camPos);
      this.skyDomeMat.opacity = domeAlpha;
      const fl = this.lightningFlash;
      this.skyDomeMat.color.setRGB(
        Math.min(1.85, 1 + fl * 0.72),
        Math.min(1.85, 1 + fl * 0.78),
        Math.min(2.05, 1 + fl * 0.95),
      );
    }

    // 2. Multi-Layered Glowing Storm Lightning synchronized 1:1 with real thunder strikes across Acts 1-3 (below 560 m)
    const rnd = this.weatherRnd;
    if (camPos.y < 560 && dt > 0) {
      this.lightningCD -= dt;
      if (this.lightningCD <= 0) {
        this.lightningCD = 2.35 + rnd() * 3.15;
        this.lightningFlash = 0.88 + rnd() * 0.32;
        this.lightningBoltMaxT = 0.36 + rnd() * 0.14;
        this.lightningBoltT = this.lightningBoltMaxT;
        this.spawnSkyLightningBolts(camPos);
      }
    }
    if (this.lightningFlash > 0) {
      this.lightningFlash = Math.max(0, this.lightningFlash - dt * 2.35);
    }
    if (this.lightningBoltT > 0) {
      this.lightningBoltT = Math.max(0, this.lightningBoltT - dt);
      const vis = this.lightningBoltT > 0 && camPos.y < 580;
      this.lightningGroup.visible = vis;
      if (vis) {
        this.updateLightningRibbons(camPos);
        // Realistic double-stroke plasma flicker envelope (initial strike -> dip -> restrike -> afterglow)
        const u = 1 - clamp(this.lightningBoltT / Math.max(0.05, this.lightningBoltMaxT), 0, 1);
        const restrike =
          u < 0.34
            ? 1.0
            : u < 0.48
              ? lerp(1.0, 0.38, (u - 0.34) / 0.14)
              : u < 0.62
                ? lerp(0.38, 0.96, (u - 0.48) / 0.14)
                : Math.pow(1 - (u - 0.62) / 0.38, 1.35);
        const env = clamp(restrike, 0, 1);
        this.lightningCoreMat.opacity = env * 0.98;
        this.lightningHaloMat.opacity = env * 0.84;
        for (let i = 0; i < this.lightningCloudSprites.length; i++) {
          const sp = this.lightningCloudSprites[i];
          if (sp.visible) {
            (sp.material as THREE.SpriteMaterial).opacity = env * 0.62;
          }
        }
      }
    } else {
      this.lightningGroup.visible = false;
    }

    // 3. Velocity-Aligned 3D Rain Streaks (whip backward at 60-100+ m/s on Speeder Bike & ARC-170!)
    this.updateRain(dt);

    // 4. Gently Drifting 3D Snow Particles when close to the Abandoned Ice Moon
    const distToMoon = camPos.distanceTo(this.iceMoonPos);
    const snowAlpha = 1 - smoothstep(230, 350, distToMoon);
    this.snowPoints.visible = snowAlpha > 0.01 && camPos.y > 920;
    if (this.snowPoints.visible) {
      this.snowMat.opacity = 0.78 * snowAlpha;
      const attr = this.snowGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const t = this.game.time;
      const halfX = SNOW_BOX_X * 0.5;
      const halfY = SNOW_BOX_Y * 0.5;
      const halfZ = SNOW_BOX_Z * 0.5;

      for (let i = 0; i < SNOW_COUNT; i++) {
        const i3 = i * 3;
        let sx = arr[i3] + Math.sin(t * 0.9 + i * 0.7) * 1.4 * dt;
        let sy = arr[i3 + 1] - (2.2 + (i % 5) * 0.35) * dt;
        let sz = arr[i3 + 2] + Math.cos(t * 0.8 + i * 1.1) * 1.2 * dt;

        if (sx - camPos.x < -halfX) sx += SNOW_BOX_X;
        else if (sx - camPos.x > halfX) sx -= SNOW_BOX_X;
        if (sy - camPos.y < -halfY) sy += SNOW_BOX_Y;
        else if (sy - camPos.y > halfY) sy -= SNOW_BOX_Y;
        if (sz - camPos.z < -halfZ) sz += SNOW_BOX_Z;
        else if (sz - camPos.z > halfZ) sz -= SNOW_BOX_Z;

        arr[i3] = sx;
        arr[i3 + 1] = sy;
        arr[i3 + 2] = sz;
      }
      attr.needsUpdate = true;
    }
  }

  /** Spawns 2--3 jagged branching multi-layer plasma lightning bolts arcing down from the storm clouds. */
  private spawnSkyLightningBolts(camPos: THREE.Vector3): void {
    const rnd = this.weatherRnd;
    this.game.hud.flare('#c4f0ff', 0.44, 0.5 + (rnd() - 0.5) * 0.36, 0.22, 0.28);
    this.game.camera.getWorldDirection(_v1);
    const lookAngle = _v1.x * _v1.x + _v1.z * _v1.z > 1e-4 ? Math.atan2(_v1.x, _v1.z) : Math.PI;

    const boltCount = 2 + (rnd() < 0.58 ? 1 : 0); // 2 or 3 simultaneous jagged bolts
    let minBoltDist = 999;
    for (let c = 0; c < this.lightningChains.length; c++) {
      this.lightningChains[c].active = false;
    }
    for (let s = 0; s < this.lightningCloudSprites.length; s++) {
      this.lightningCloudSprites[s].visible = false;
    }

    for (let t = 0; t < boltCount; t++) {
      const trunk = this.lightningChains[t];
      trunk.active = true;
      trunk.violetMix = t === 0 ? 0.22 + rnd() * 0.25 : t === 1 ? 0.65 + rnd() * 0.3 : 0.4 + rnd() * 0.35;

      // Distribute bolts across the camera's forward skyline so they always frame the Temple, City & Jungle
      const sectorOffset =
        t === 0
          ? (rnd() - 0.5) * 0.58
          : t === 1
            ? (rnd() < 0.5 ? -1 : 1) * (0.34 + rnd() * 0.55)
            : (rnd() - 0.5) * 1.35;
      const angle = lookAngle + sectorOffset;
      const dist = 145 + rnd() * 195;
      if (dist < minBoltDist) minBoltDist = dist;
      const startX = camPos.x + Math.sin(angle) * dist;
      const startZ = camPos.z + Math.cos(angle) * dist;
      const topY = camPos.y + 150 + rnd() * 65;
      const botY = Math.max(11.5, camPos.y - 14 + (rnd() - 0.35) * 24);

      const driftX = (rnd() - 0.5) * 44;
      const driftZ = (rnd() - 0.5) * 34;
      let jx = 0;
      let jz = 0;
      const n = trunk.ptCount;
      const baseTrunkW = 0.52 + rnd() * 0.22;

      for (let i = 0; i < n; i++) {
        const f = i / (n - 1);
        if (i > 0 && i < n - 1) {
          jx = jx * 0.82 + (rnd() - 0.5) * 19;
          jz = jz * 0.82 + (rnd() - 0.5) * 15;
        } else if (i === n - 1) {
          jx *= 0.4;
          jz *= 0.4;
        }
        trunk.pts[i * 3] = startX + driftX * f + jx;
        trunk.pts[i * 3 + 1] = lerp(topY, botY, f);
        trunk.pts[i * 3 + 2] = startZ + driftZ * f + jz;
        trunk.widths[i] = baseTrunkW * lerp(1.12, 0.52, f);
      }

      // Position storm-cloud origin glow flare at top of bolt
      const cloudSprite = this.lightningCloudSprites[t];
      if (cloudSprite) {
        cloudSprite.visible = true;
        cloudSprite.position.set(trunk.pts[0], trunk.pts[1] - 4, trunk.pts[2]);
        const flareScale = 34 + rnd() * 18;
        cloudSprite.scale.set(flareScale, flareScale * 0.62, 1);
        _cA.copy(COL_LIGHTNING_CYAN).lerp(COL_LIGHTNING_VIOLET, trunk.violetMix);
        (cloudSprite.material as THREE.SpriteMaterial).color.copy(_cA);
      }

      // Spawn 1--2 jagged branching forks off each active main trunk
      const branchBaseIdx = LIGHTNING_TRUNKS + t * LIGHTNING_BRANCHES_PER_TRUNK;
      const numBranches = rnd() < 0.82 ? 2 : 1;
      for (let b = 0; b < numBranches; b++) {
        const branch = this.lightningChains[branchBaseIdx + b];
        branch.active = true;
        branch.violetMix = clamp(trunk.violetMix + (b === 0 ? 0.18 : -0.15), 0, 1);

        const forkNode = b === 0 ? 3 + Math.floor(rnd() * 4) : 7 + Math.floor(rnd() * 4);
        const ox = trunk.pts[forkNode * 3];
        const oy = trunk.pts[forkNode * 3 + 1];
        const oz = trunk.pts[forkNode * 3 + 2];

        const sideSign = (b + t) % 2 === 0 ? 1 : -1;
        const bAng = angle + Math.PI * 0.5 * sideSign + (rnd() - 0.5) * 0.55;
        const bSpan = 24 + rnd() * 28;
        const bDrop = 46 + rnd() * 44;
        const bn = branch.ptCount;
        let bjx = 0;
        let bjz = 0;
        const startW = trunk.widths[forkNode] * 0.72;

        for (let k = 0; k < bn; k++) {
          const bf = k / (bn - 1);
          if (k > 0) {
            bjx = bjx * 0.76 + (rnd() - 0.5) * 10.5;
            bjz = bjz * 0.76 + (rnd() - 0.5) * 9.5;
          }
          branch.pts[k * 3] = ox + Math.sin(bAng) * bSpan * bf + bjx;
          branch.pts[k * 3 + 1] = Math.max(12, oy - bDrop * bf);
          branch.pts[k * 3 + 2] = oz + Math.cos(bAng) * bSpan * bf + bjz;
          branch.widths[k] = startW * lerp(1.0, 0.12, bf);
        }
      }
    }

    this.updateLightningRibbons(camPos);

    // Synchronize thunder strike sound directly with the sky-splitting lightning flash
    const thunderVol = clamp(1.05 - minBoltDist / 620, 0.54, 0.96);
    this.game.audio.thunderStrike(thunderVol, minBoltDist);
  }

  /** Rebuilds camera-facing multi-layer plasma ribbon vertices (white-hot core + wide cyan/violet aura halo). */
  private updateLightningRibbons(camPos: THREE.Vector3): void {
    const corePos = (this.lightningCoreGeo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const coreCol = (this.lightningCoreGeo.getAttribute('color') as THREE.BufferAttribute).array as Float32Array;
    const haloPos = (this.lightningHaloGeo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const haloCol = (this.lightningHaloGeo.getAttribute('color') as THREE.BufferAttribute).array as Float32Array;

    let ptCursor = 0;
    for (let c = 0; c < this.lightningChains.length; c++) {
      const chain = this.lightningChains[c];
      const n = chain.ptCount;

      if (!chain.active) {
        for (let i = 0; i < n; i++) {
          const vBase = (ptCursor + i) * 6;
          corePos[vBase] = 0;
          corePos[vBase + 1] = -9999;
          corePos[vBase + 2] = 0;
          corePos[vBase + 3] = 0;
          corePos[vBase + 4] = -9999;
          corePos[vBase + 5] = 0;

          haloPos[vBase] = 0;
          haloPos[vBase + 1] = -9999;
          haloPos[vBase + 2] = 0;
          haloPos[vBase + 3] = 0;
          haloPos[vBase + 4] = -9999;
          haloPos[vBase + 5] = 0;
        }
        ptCursor += n;
        continue;
      }

      for (let i = 0; i < n; i++) {
        const px = chain.pts[i * 3];
        const py = chain.pts[i * 3 + 1];
        const pz = chain.pts[i * 3 + 2];

        const iPrev = Math.max(0, i - 1) * 3;
        const iNext = Math.min(n - 1, i + 1) * 3;
        _boltTan.set(
          chain.pts[iNext] - chain.pts[iPrev],
          chain.pts[iNext + 1] - chain.pts[iPrev + 1],
          chain.pts[iNext + 2] - chain.pts[iPrev + 2],
        );
        _boltToCam.set(camPos.x - px, camPos.y - py, camPos.z - pz);
        _boltSide.crossVectors(_boltTan, _boltToCam);
        if (_boltSide.lengthSq() < 1e-6) {
          _boltSide.set(1, 0, 0);
        } else {
          _boltSide.normalize();
        }
        if (i > 0 && _boltSide.dot(_prevBoltSide) < 0) {
          _boltSide.negate();
        }
        _prevBoltSide.copy(_boltSide);

        const f = i / (n - 1);
        const coreHalfW = chain.widths[i];
        const haloHalfW = coreHalfW * (chain.isBranch ? 5.2 : 5.8);

        const vBase = (ptCursor + i) * 6;
        // Bright white-hot inner plasma core quad vertices
        corePos[vBase] = px - _boltSide.x * coreHalfW;
        corePos[vBase + 1] = py - _boltSide.y * coreHalfW;
        corePos[vBase + 2] = pz - _boltSide.z * coreHalfW;
        corePos[vBase + 3] = px + _boltSide.x * coreHalfW;
        corePos[vBase + 4] = py + _boltSide.y * coreHalfW;
        corePos[vBase + 5] = pz + _boltSide.z * coreHalfW;

        // Wide glowing electric cyan/violet outer aura halo quad vertices
        haloPos[vBase] = px - _boltSide.x * haloHalfW;
        haloPos[vBase + 1] = py - _boltSide.y * haloHalfW;
        haloPos[vBase + 2] = pz - _boltSide.z * haloHalfW;
        haloPos[vBase + 3] = px + _boltSide.x * haloHalfW;
        haloPos[vBase + 4] = py + _boltSide.y * haloHalfW;
        haloPos[vBase + 5] = pz + _boltSide.z * haloHalfW;

        const inten = chain.isBranch ? lerp(0.92, 0.35, f) : lerp(1.0, 0.72, f);
        _cA.copy(COL_LIGHTNING_CORE_WHITE).lerp(COL_LIGHTNING_CORE_TINT, f * 0.45);
        coreCol[vBase] = _cA.r * inten;
        coreCol[vBase + 1] = _cA.g * inten;
        coreCol[vBase + 2] = _cA.b * inten;
        coreCol[vBase + 3] = _cA.r * inten;
        coreCol[vBase + 4] = _cA.g * inten;
        coreCol[vBase + 5] = _cA.b * inten;

        const vBlend = clamp(chain.violetMix + (0.35 - f * 0.55) * 0.45, 0, 1);
        _cB.copy(COL_LIGHTNING_CYAN).lerp(COL_LIGHTNING_VIOLET, vBlend);
        haloCol[vBase] = _cB.r * inten;
        haloCol[vBase + 1] = _cB.g * inten;
        haloCol[vBase + 2] = _cB.b * inten;
        haloCol[vBase + 3] = _cB.r * inten;
        haloCol[vBase + 4] = _cB.g * inten;
        haloCol[vBase + 5] = _cB.b * inten;
      }

      ptCursor += n;
    }

    (this.lightningCoreGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.lightningCoreGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    (this.lightningHaloGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.lightningHaloGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }

  /** Velocity-aligned 3D rain streaks wrapped around the camera volume. */
  private updateRain(dt: number): void {
    const camPos = this.game.camera.position;
    const rainAlpha = 1 - smoothstep(410, 580, camPos.y);
    this.rainLines.visible = rainAlpha > 0.01;
    if (!this.rainLines.visible) return;

    const p = this.game.player;
    if (p?.mode === 'hover' && this.game.activeHover) {
      const hv = this.game.activeHover;
      _rainPlayerVel.copy(hv.forward).multiplyScalar(hv.speed);
    } else if (p?.mode === 'ship' && this.game.activeShip) {
      const sh = this.game.activeShip;
      _rainPlayerVel.copy(sh.forward).multiplyScalar(sh.speed);
    } else if (p) {
      _rainPlayerVel.copy(p.vel);
    } else {
      _rainPlayerVel.set(0, 0, 0);
    }

    // Apparent rain velocity relative to moving vehicle: (0, -24, 0) + subtle storm wind (1.8, 0, 1.2) - vPlayer
    _rainRelVel.set(
      1.8 - _rainPlayerVel.x,
      -24 - _rainPlayerVel.y,
      1.2 - _rainPlayerVel.z,
    );

    const streakTime = 0.042;
    let tailDx = -_rainRelVel.x * streakTime;
    let tailDy = -_rainRelVel.y * streakTime;
    let tailDz = -_rainRelVel.z * streakTime;
    const rawLen = Math.hypot(tailDx, tailDy, tailDz);
    if (rawLen > 1e-5) {
      const clampedLen = clamp(rawLen, 0.9, 5.5);
      const scale = clampedLen / rawLen;
      tailDx *= scale;
      tailDy *= scale;
      tailDz *= scale;
    } else {
      tailDx = 0;
      tailDy = 0.9;
      tailDz = 0;
    }

    const spdBoost = clamp((rawLen - 1.1) / 4.4, 0, 1) * 0.14;
    this.rainMat.opacity = clamp((0.36 + spdBoost + this.lightningFlash * 0.52) * rainAlpha, 0, 0.95);

    const stepX = _rainRelVel.x * dt;
    const stepY = _rainRelVel.y * dt;
    const stepZ = _rainRelVel.z * dt;

    const halfX = RAIN_BOX_X * 0.5;
    const halfY = RAIN_BOX_Y * 0.5;
    const halfZ = RAIN_BOX_Z * 0.5;

    const attr = this.rainGeo.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const activeRain = this.game.isMobileGraphics ? Math.min(RAIN_COUNT, 180) : RAIN_COUNT;
    this.rainGeo.setDrawRange(0, activeRain * 2);

    for (let i = 0; i < activeRain; i++) {
      const i3 = i * 3;
      let ox = this.rainOffsets[i3] + stepX;
      let oy = this.rainOffsets[i3 + 1] + stepY;
      let oz = this.rainOffsets[i3 + 2] + stepZ;

      if (ox < -halfX) ox += RAIN_BOX_X * Math.ceil((-halfX - ox) / RAIN_BOX_X);
      else if (ox > halfX) ox -= RAIN_BOX_X * Math.ceil((ox - halfX) / RAIN_BOX_X);
      if (oy < -halfY) oy += RAIN_BOX_Y * Math.ceil((-halfY - oy) / RAIN_BOX_Y);
      else if (oy > halfY) oy -= RAIN_BOX_Y * Math.ceil((oy - halfY) / RAIN_BOX_Y);
      if (oz < -halfZ) oz += RAIN_BOX_Z * Math.ceil((-halfZ - oz) / RAIN_BOX_Z);
      else if (oz > halfZ) oz -= RAIN_BOX_Z * Math.ceil((oz - halfZ) / RAIN_BOX_Z);

      this.rainOffsets[i3] = ox;
      this.rainOffsets[i3 + 1] = oy;
      this.rainOffsets[i3 + 2] = oz;

      const wx = camPos.x + ox;
      const wy = camPos.y + oy;
      const wz = camPos.z + oz;

      const vIdx = i * 6;
      arr[vIdx] = wx;
      arr[vIdx + 1] = wy;
      arr[vIdx + 2] = wz;
      arr[vIdx + 3] = wx + tailDx;
      arr[vIdx + 4] = wy + tailDy;
      arr[vIdx + 5] = wz + tailDz;
    }
    attr.needsUpdate = true;
  }

  /** Blends stormy sunset, Act 3 bioluminescent jungle, and SpaceSector fog & lighting seamlessly. */
  private applyAtmosphereOverrides(): void {
    if (!this.active) return;
    const camPos = this.game.camera.position;
    const camY = camPos.y;
    const sf = clamp(this.game.space?.spaceFactor ?? smoothstep(300, 720, camY), 0, 1);

    // Hide Meridian Isle's blue daytime Sky shader while inside our storm/jungle atmosphere
    if (this.game.world?.sky && sf < 0.78) {
      this.game.world.sky.visible = false;
    }

    if (sf >= 0.995) return;

    const flash = clamp(this.lightningFlash, 0, 1) * (1 - sf);

    // Smooth Act 3 Bioluminescent Alien Jungle shift when z < -120 && y < 280
    const jZ = smoothstep(-105, -155, camPos.z);
    const jY = 1 - smoothstep(215, 285, camY);
    const jMix = jZ * jY;

    // Background color blend: blood-red sunset / bioluminescent jungle mist -> space black
    _cA
      .copy(COL_SUNSET_BG)
      .lerp(COL_JUNGLE_FOG, jMix * 0.85)
      .lerp(jMix > 0.5 ? COL_JUNGLE_FLASH_FOG : COL_FLASH_BG, flash * 0.72)
      .lerp(COL_SPACE_BG, sf);
    if (this.game.scene.background instanceof THREE.Color) {
      this.game.scene.background.copy(_cA);
    } else {
      this.game.scene.background = _cA.clone();
    }

    // Rain fog: pushes out in Act 3 Jungle (color: #1c2d32) for clear 60 m/s S-curve sightlines
    _cB.copy(COL_FLASH_FOG).lerp(COL_JUNGLE_FLASH_FOG, jMix);
    _cA.copy(COL_RAIN_FOG).lerp(COL_JUNGLE_FOG, jMix).lerp(_cB, flash * 0.6).lerp(COL_SPACE_BG, sf);
    const fogFar = lerp(lerp(520, 640, jMix), 15000, sf);
    const fogDens = lerp(2.4 / Math.max(120, fogFar), 0.000005, smoothstep(0.65, 1.0, sf));
    this.game.setSceneFog(_cA, fogDens);

    // Hemisphere lighting: lifts from brooding storm (~0.98) up to 1.85 in Act 3 Jungle (#4b7a78 sky / #263c38 ground)
    const hemi = this.game.world?.hemi;
    if (hemi) {
      hemi.color
        .copy(COL_HEMI_SKY)
        .lerp(COL_JUNGLE_HEMI_SKY, jMix)
        .lerp(COL_STORM_FLASH_SKY, flash * 0.48)
        .lerp(COL_HEMI_SKY_SPACE, sf);
      hemi.groundColor.copy(COL_HEMI_GND).lerp(COL_JUNGLE_HEMI_GND, jMix).lerp(COL_HEMI_GND_SPACE, sf);
      const surfHemi = lerp(0.95, 1.85, jMix);
      hemi.intensity = lerp(surfHemi + flash * 1.15, 0.85, sf);
    }

    // Directional sun: moody crimson-amber break-through (#ff9c70) at intensity 1.9 in the jungle
    const sun = this.game.world?.sun;
    if (sun) {
      sun.color.copy(COL_SUN_RED).lerp(COL_JUNGLE_SUN, jMix).lerp(COL_SUN_FLASH, flash).lerp(COL_SUN_DEFAULT, sf);
      const surfSun = lerp(1.75, 1.9, jMix);
      sun.intensity = lerp(surfSun + flash * 2.25, 2.8, sf);
    }
  }

  // ---------------------------------------------------------------------------
  // Dynamic Setpiece Animations (Temple Fires, Neon Pulse, Steam, Beacons, Aurora)
  // ---------------------------------------------------------------------------
  private updateTempleFiresAndCityFX(dt: number): void {
    const t = this.game.time;
    const camPos = this.game.camera.position;

    // 1. 12 flickering 3D fire plumes in the Burning Jedi Temple
    if (camPos.z > 120 && camPos.y < 320) {
      for (let i = 0; i < this.fireSites.length; i++) {
        const f = this.fireSites[i];
        const w1 = Math.sin(t * 13.5 + f.phase);
        const w2 = Math.cos(t * 21.0 + f.phase * 1.7);
        const sy = f.scale * (0.88 + 0.24 * w1 + 0.12 * w2);
        const sxz = f.scale * (0.92 + 0.12 * w2);
        f.outer.scale.set(sxz, sy, sxz);
        f.outer.rotation.y = t * 1.8 + f.phase;
        f.outer.rotation.z = w1 * 0.08;

        f.inner.scale.set(sxz * 0.85, sy * (0.95 + 0.15 * w2), sxz * 0.85);
        f.inner.rotation.y = -t * 2.4 + f.phase;
      }
      for (let i = 0; i < this.fireLights.length; i++) {
        this.fireLights[i].intensity = 3.2 + Math.sin(t * 17 + i * 2.1) * 1.1;
      }

      // Rising orange embers & dark smoke columns via fx.burst
      if (dt > 0 && camPos.z > 190) {
        this.emberAcc = Math.min(0.12, this.emberAcc + dt);
        while (this.emberAcc >= 0.045) {
          this.emberAcc -= 0.045;
          const site = this.fireSites[Math.floor(Math.random() * this.fireSites.length)];
          if (site && site.pos.distanceToSquared(camPos) < 155 * 155) {
            _v1.copy(site.pos).add(_v2.set((Math.random() - 0.5) * 1.6, 0.8 + Math.random() * 1.5, (Math.random() - 0.5) * 1.6));
            // Rising bright orange-gold embers
            this.game.fx.burst(_v1, Math.random() < 0.65 ? 0xff7820 : 0xffc845, 2, 2.6, {
              life: 1.15,
              gravity: -4.2,
              drag: 1.2,
              up: 3.4,
            });
            // Rising dark smoke puff
            if (Math.random() < 0.55) {
              _v1.y += 1.6;
              this.game.fx.burst(_v1, 0x3b2220, 1, 1.8, {
                life: 1.6,
                gravity: -2.6,
                drag: 0.9,
                up: 2.8,
              });
            }
          }
        }
      }
    }

    // 2. Cyberpunk Neon City pulsing signboards & rising street steam grates
    if (camPos.z > -200 && camPos.z < 290 && camPos.y < 260) {
      for (let i = 0; i < this.neonPulseMats.length; i++) {
        const nm = this.neonPulseMats[i];
        const pulse = 0.82 + 0.18 * Math.sin(t * nm.speed + nm.phase);
        nm.mat.color.setHex(nm.baseHex).multiplyScalar(pulse);
      }

      if (dt > 0 && this.steamVents.length > 0) {
        this.steamAcc = Math.min(0.18, this.steamAcc + dt);
        while (this.steamAcc >= 0.075) {
          this.steamAcc -= 0.075;
          const vent = this.steamVents[Math.floor(Math.random() * this.steamVents.length)];
          if (vent.distanceToSquared(camPos) < 110 * 110) {
            _v1.copy(vent).add(_v2.set((Math.random() - 0.5) * 0.9, 0.15, (Math.random() - 0.5) * 0.9));
            this.game.fx.burst(_v1, 0x7a96ad, 1, 1.4, {
              life: 1.25,
              gravity: -2.1,
              drag: 1.6,
              up: 2.0,
            });
          }
        }
      }
    }
  }

  private updateBeaconsAndAurora(dt: number): void {
    const t = this.game.time;
    const p = this.game.player;

    // Speeder Bike cyan holo-beacon at (0, 12, 130)
    const showSpeederBeacon = this.act <= 2 && p?.mode !== 'hover' && p?.mode !== 'ship';
    this.speederBeaconGroup.visible = showSpeederBeacon;
    if (showSpeederBeacon) {
      this.speederRingMesh.rotation.z = t * 1.8;
      this.speederRingMesh.position.y = 0.35 + Math.sin(t * 3.2) * 0.16;
      const s = 1 + Math.sin(t * 4.0) * 0.08;
      this.speederRingMesh.scale.set(s, s, 1);
    }

    // Republic Landing Pad amber perimeter beacons & ARC-170 pad ring at (0, 12, -880)
    const showPadBeacon = this.act <= 3 && p?.mode !== 'ship';
    this.padBeaconGroup.visible = showPadBeacon;
    if (showPadBeacon) {
      this.padBeaconRing.rotation.z = -t * 1.5;
      const s = 1 + Math.sin(t * 3.6) * 0.09;
      this.padBeaconRing.scale.set(s, s, 1);
    }
    for (let i = 0; i < this.padBeacons.length; i++) {
      const wave = 0.65 + 0.35 * Math.sin(t * 5.2 + i * 0.78);
      this.padBeacons[i].color.setRGB(1.0 * wave, 0.64 * wave, 0.14 * wave);
    }
    // Forward-chasing ARC-170 runway departure guide lights (z = -890 -> -1040 north over open chasm)
    for (let i = 0; i < this.runwayGuideMats.length; i++) {
      const chase = 0.5 + 0.5 * Math.sin(i * 0.62 - t * 8.2);
      const boost = 0.52 + 0.48 * Math.pow(chase, 2.2);
      this.runwayGuideMats[i].color.setRGB(0.24 * boost + 0.12, 0.92 * boost, 1.0 * boost);
    }
    for (let i = 0; i < this.runwayChevronMats.length; i++) {
      const chase = 0.5 + 0.5 * Math.sin(i * 0.62 - t * 8.2);
      this.runwayChevronMats[i].opacity = 0.24 + 0.64 * Math.pow(chase, 2.4);
    }
    if (this.junglePylonLampMat && this.junglePylonHaloMat) {
      const pWave = 0.86 + 0.14 * Math.sin(t * 3.8);
      this.junglePylonLampMat.color.setRGB(1.0 * pWave, 0.78 * pWave, 0.36 * pWave);
      this.junglePylonHaloMat.opacity = 0.28 + 0.1 * Math.sin(t * 3.8);
    }

    // Pulsing 3D Ice Moon Orbital Beacon Beam (visible across entire space battle!)
    const landedOnMoon =
      this.act === 5 &&
      (p?.mode === 'foot' || (p?.mode === 'ship' && this.game.ship?.state === 'landed'));
    this.moonBeaconGroup.visible = !this.completed && !landedOnMoon;
    if (this.moonBeaconGroup.visible) {
      const pulse = 0.72 + 0.28 * Math.sin(t * 3.1);
      this.moonBeamOuterMat.opacity = 0.22 * pulse;
      this.moonBeamCoreMat.opacity = 0.56 * pulse;
      for (let i = 0; i < this.moonPulseRings.length; i++) {
        const ring = this.moonPulseRings[i];
        const cycle = ((t * 0.42 + i / this.moonPulseRings.length) % 1);
        ring.position.y = cycle * 340;
        const sc = 0.6 + cycle * 2.6;
        ring.scale.set(sc, sc, 1);
        (ring.material as THREE.MeshBasicMaterial).opacity = (1 - cycle) * 0.55;
      }
    }

    // Emerald-Cyan Aurora Ribbons waving gently above the Abandoned Ice Moon
    if (this.game.camera.position.y > 450 && dt >= 0) {
      for (let i = 0; i < this.auroras.length; i++) {
        const a = this.auroras[i];
        const posAttr = a.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const count = posAttr.count;
        for (let k = 0; k < count; k++) {
          const bx = a.baseX[k];
          const by = a.baseY[k];
          const bz = a.baseZ[k];
          const topFactor = clamp((by + 22) / 44, 0.15, 1.0);
          const sway =
            Math.sin(bx * 0.022 + t * 0.85 + a.phase) * a.amp * topFactor +
            Math.cos(bx * 0.048 - t * 1.25 + a.phase) * (a.amp * 0.42) * topFactor;
          arr[k * 3 + 2] = bz + sway;
        }
        posAttr.needsUpdate = true;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Overhead Atmospheric Dogfights (6 Looping Fighters + Red/Green Tracer Streaks)
  // ---------------------------------------------------------------------------
  private evalSkyFighterPos(f: SkyFighterLoop, ph: number, out: THREE.Vector3): THREE.Vector3 {
    if (f.figureEight) {
      out.set(
        f.centerX + Math.sin(ph) * f.radiusX,
        f.baseY + Math.cos(ph * 2 + 0.5) * f.bobAmp,
        f.centerZ + Math.sin(ph * 2) * (f.radiusZ * 0.5),
      );
    } else {
      out.set(
        f.centerX + Math.cos(ph) * f.radiusX,
        f.baseY + Math.sin(ph * 2 + 0.35) * f.bobAmp,
        f.centerZ + Math.sin(ph) * f.radiusZ,
      );
    }
    return out;
  }

  private spawnSkyTracer(origin: THREE.Vector3, dir: THREE.Vector3, isImperialGreen: boolean): void {
    if (this.skyTracers.length === 0) return;
    const tr = this.skyTracers[this.skyTracerCursor];
    this.skyTracerCursor = (this.skyTracerCursor + 1) % this.skyTracers.length;

    const speed = isImperialGreen ? 235 : 245;
    tr.pos.copy(origin);
    tr.vel.copy(dir).normalize().multiplyScalar(speed);
    tr.maxLife = 0.56;
    tr.life = tr.maxLife;
    tr.mat.color.setHex(isImperialGreen ? 0x3eff5c : 0xff3b30);
    tr.mat.opacity = 0.94;

    _lookMat.lookAt(_pos.set(0, 0, 0), _v1.copy(dir).negate(), _upAxis);
    tr.mesh.quaternion.setFromRotationMatrix(_lookMat);
    tr.mesh.position.copy(tr.pos);
    tr.mesh.visible = true;
  }

  private updateSkyDogfights(dt: number): void {
    const camY = this.game.camera.position.y;
    const visibleInAtmo = camY < 640;
    this.skyDogfightGroup.visible = visibleInAtmo;
    if (!visibleInAtmo) return;

    const stepDt = Math.min(Math.max(dt, 0), 0.08);
    const rnd = this.weatherRnd;
    const activeSkyCount = this.game.isMobileGraphics ? Math.min(this.skyFighters.length, 2) : this.skyFighters.length;
    for (let i = 0; i < this.skyFighters.length; i++) {
      this.skyFighters[i].group.visible = i < activeSkyCount;
    }

    // 1. Advance active looping atmospheric fighters (1 pair in Mobile mode, 3 pairs in Standard/Quality)
    for (let i = 0; i < activeSkyCount; i++) {
      const f = this.skyFighters[i];
      f.phase += f.omega * stepDt;

      const dPh = (f.omega >= 0 ? 1 : -1) * 0.045;
      this.evalSkyFighterPos(f, f.phase, f.pos);
      this.evalSkyFighterPos(f, f.phase + dPh, _v1);
      this.evalSkyFighterPos(f, f.phase + dPh * 2, _v2);

      f.fwd.copy(_v1).sub(f.pos);
      if (f.fwd.lengthSq() < 1e-6) f.fwd.set(0, 0, -1);
      else f.fwd.normalize();

      _boltTan.copy(_v2).sub(_v1);
      if (_boltTan.lengthSq() < 1e-6) _boltTan.copy(f.fwd);
      else _boltTan.normalize();

      const turnCrossY = f.fwd.x * _boltTan.z - f.fwd.z * _boltTan.x;
      const bank = clamp(-turnCrossY * 18, -0.95, 0.95);

      _lookMat.lookAt(_pos.set(0, 0, 0), _v1.copy(f.fwd).negate(), _upAxis);
      f.group.quaternion.setFromRotationMatrix(_lookMat);
      _bankQuat.setFromAxisAngle(_fwdAxis, bank);
      f.group.quaternion.multiply(_bankQuat);
      f.group.position.copy(f.pos);
    }

    // 2. Fire occasional red/green dogfight laser tracer bursts overhead
    if (stepDt > 0) {
      for (let i = 0; i < activeSkyCount; i++) {
        const f = this.skyFighters[i];
        f.fireCD -= stepDt;
        if (f.fireCD <= 0) {
          if (f.kind === 'tie') {
            const target = this.skyFighters[f.partnerIdx];
            _v2.copy(target.pos).addScaledVector(target.fwd, 10);
            _v2.x += (rnd() - 0.5) * 5.2;
            _v2.y += (rnd() - 0.5) * 3.4;
            _v2.z += (rnd() - 0.5) * 5.2;
            _boltSide.crossVectors(f.fwd, _upAxis).normalize();
            const wingSide = f.burstLeft % 2 === 0 ? -1.9 : 1.9;
            _v1.copy(f.pos).addScaledVector(f.fwd, 3.6).addScaledVector(_boltSide, wingSide);
            _boltTan.copy(_v2).sub(_v1).normalize();
            this.spawnSkyTracer(_v1, _boltTan, true);

            f.burstLeft--;
            if (f.burstLeft > 0) {
              f.fireCD = 0.13;
            } else {
              f.burstLeft = 2 + Math.floor(rnd() * 2);
              f.fireCD = 1.05 + rnd() * 1.15;
            }
          } else {
            _boltSide.crossVectors(f.fwd, _upAxis).normalize();
            const wingSide = f.burstLeft % 2 === 0 ? -2.2 : 2.2;
            _v1.copy(f.pos).addScaledVector(f.fwd, 3.2).addScaledVector(_boltSide, wingSide);
            _boltTan
              .copy(f.fwd)
              .add(_v2.set((rnd() - 0.5) * 0.05, (rnd() - 0.5) * 0.03, (rnd() - 0.5) * 0.05))
              .normalize();
            this.spawnSkyTracer(_v1, _boltTan, false);

            f.burstLeft--;
            if (f.burstLeft > 0) {
              f.fireCD = 0.14;
            } else {
              f.burstLeft = 2;
              f.fireCD = 1.45 + rnd() * 1.35;
            }
          }
        }
      }
    }

    // 3. Step active tracer streaks
    for (let i = 0; i < this.skyTracers.length; i++) {
      const tr = this.skyTracers[i];
      if (tr.life <= 0) continue;
      tr.life -= stepDt;
      if (tr.life <= 0) {
        tr.mesh.visible = false;
        continue;
      }
      tr.pos.addScaledVector(tr.vel, stepDt);
      tr.mesh.position.copy(tr.pos);
      const fade = clamp(tr.life / (tr.maxLife * 0.28), 0, 1);
      tr.mat.opacity = 0.94 * fade;
    }
  }

  // ---------------------------------------------------------------------------
  // Act 5 -- Jedi Holocron Animation & Collection
  // ---------------------------------------------------------------------------
  private updateHolocron(dt: number): void {
    const t = this.game.time;
    this.holocronGateToastCD = Math.max(0, this.holocronGateToastCD - dt);

    // Track Act 5 Ice Moon Purge Commander encounter & defeat state
    if (!this.completed && this.purgeCommander) {
      if (!this.purgeCommanderDefeated && !this.purgeCommander.alive) {
        this.purgeCommanderDefeated = true;
        this.game.hud?.flare('#ffd84f', 0.72, 0.5, 0.45, 0.55);
        this.game.hud?.toast('PURGE COMMANDER DEFEATED -- CLAIM THE JEDI HOLOCRON!', '#ffd84f');
        this.game.input.rumble(260, 0.65, 0.85);
      } else if (!this.purgeCommanderDefeated && !this.purgeCommanderIntroShown) {
        const p = this.game.player;
        if (p && p.mode === 'foot' && !p.dead && p.pos.distanceTo(this.purgeCommander.pos) < 38) {
          this.purgeCommanderIntroShown = true;
          this.game.hud?.toast('PURGE COMMANDER BLOCKS THE SANCTUARY -- DEFEAT HIM TO CLAIM THE HOLOCRON!', '#ff5658');
        }
      }
    }

    if (!this.completed) {
      // Levitate & rotate blue-gold Jedi Holocron inside the Sanctuary Temple
      const bobY = this.holocronPos.y + 0.32 + Math.sin(t * 2.4) * 0.16;
      this.holocronGroup.position.set(this.holocronPos.x, bobY, this.holocronPos.z);
      this.holocronCore.rotation.y = t * 1.45;
      this.holocronCore.rotation.x = Math.sin(t * 1.1) * 0.25;
      this.holocronFrame.rotation.y = -t * 0.85;
      this.holocronFrame.rotation.z = Math.cos(t * 0.9) * 0.14;
      this.holocronRingA.rotation.x = t * 1.7;
      this.holocronRingA.rotation.y = t * 0.9;
      this.holocronRingB.rotation.z = -t * 1.5;
      this.holocronRingB.rotation.y = -t * 1.1;
      this.holocronHaloMat.opacity = 0.34 + 0.16 * Math.sin(t * 3.8);
      if (!this.completed && this.act >= 5 && this.sanctuaryLight) {
        this.sanctuaryLight.color.setHex(0xffc864);
        this.sanctuaryLight.distance = 36;
        this.sanctuaryLight.decay = 1.5;
        this.sanctuaryLight.position.set(this.iceMoonPos.x, this.iceMoonPos.y + 6.5, this.iceMoonPos.z - 75.5);
        this.sanctuaryLight.intensity = 3.4 + Math.sin(t * 3.2) * 0.7;
      }

      // Check on-foot collection within 3.2 m inside the Sanctuary Temple (gated until Purge Commander falls!)
      const p = this.game.player;
      if (p && p.mode === 'foot' && !p.dead) {
        // Measure from Jedi's torso/feet to holocronPos
        const dx = p.pos.x - this.holocronPos.x;
        const dy = (p.pos.y + 1.0) - this.holocronPos.y;
        const dz = p.pos.z - this.holocronPos.z;
        const dist = Math.hypot(dx, dy, dz);
        if (this.isPurgeCommanderAlive()) {
          if (dist <= 4.6 && this.holocronGateToastCD <= 0) {
            this.holocronGateToastCD = 3.0;
            this.game.hud?.toast('DEFEAT THE PURGE COMMANDER TO CLAIM THE HOLOCRON!', '#ff6258');
          }
        } else if (dist <= 3.2) {
          this.claimHolocron();
        }
      }
    } else if (this.claimAnimT > 0) {
      this.claimAnimT = Math.max(0, this.claimAnimT - dt);
      const prog = 1 - this.claimAnimT / 1.35;
      this.holocronGroup.position.y += dt * 2.4;
      this.holocronGroup.rotation.y += dt * 7.5;
      this.holocronGroup.scale.setScalar(Math.max(0.001, 1 - prog));
      if (prog >= 1) this.holocronGroup.visible = false;

      this.claimShockRing.visible = true;
      const ringScale = 0.8 + prog * 18;
      this.claimShockRing.scale.set(ringScale, ringScale, 1);
      this.claimShockMat.opacity = (1 - prog) * 0.88;
      if (this.claimAnimT <= 0) {
        this.claimShockRing.visible = false;
      }
    }
  }

  private claimHolocron(): void {
    if (this.isPurgeCommanderAlive()) {
      if (this.holocronGateToastCD <= 0) {
        this.holocronGateToastCD = 3.0;
        this.game.hud?.toast('DEFEAT THE PURGE COMMANDER TO CLAIM THE HOLOCRON!', '#ff6258');
      }
      return;
    }
    this.completed = true;
    this.act = 5;
    this.claimAnimT = 1.35;
    this.moonBeaconGroup.visible = false;
    Order66Mission.clearCheckpoint();

    const burstOrigin = this.holocronGroup.position.clone();
    // Blazing golden-cyan Force burst!
    this.game.fx.flash(burstOrigin, 0xffe478, 8.5, 0.7);
    this.game.fx.burst(burstOrigin, 0x48f4ff, 95, 15, {
      life: 1.35,
      gravity: -1.4,
      drag: 1.35,
      up: 2.2,
    });
    this.game.fx.burst(burstOrigin, 0xffd84f, 85, 12.5, {
      life: 1.5,
      gravity: -0.9,
      drag: 1.2,
      up: 1.8,
    });
    this.game.fx.burst(burstOrigin, 0xffffff, 36, 9, {
      life: 0.85,
      gravity: 0,
      drag: 2.0,
    });

    this.claimShockRing.position.copy(burstOrigin);
    this.claimShockRing.scale.setScalar(0.8);
    this.claimShockRing.visible = true;

    this.game.audio.ignite(true);
    this.game.audio.forcePush();
    this.game.input.rumble(420, 0.78, 0.96);

    const timeStr = formatElapsed(this.elapsed);
    this.game.hud?.toast(`HOLOCRON CLAIMED - Escape Complete in ${timeStr}`, '#ffd84f');
    this.game.research?.log('order66_complete', { elapsed: Number(this.elapsed.toFixed(2)) });

    // Stamp elapsed time into #missionComplete overlay card if present in DOM
    if (typeof document !== 'undefined') {
      const mc = document.getElementById('missionComplete');
      if (mc) {
        let timeEl = document.getElementById('mcElapsedStat');
        if (!timeEl) {
          const card = mc.querySelector('.card');
          const pTag = card?.querySelector('p');
          if (card && pTag) {
            timeEl = document.createElement('div');
            timeEl.id = 'mcElapsedStat';
            timeEl.style.cssText =
              'margin:0 0 16px;padding:7px 14px;display:inline-block;background:rgba(56,232,255,0.12);border:1px solid rgba(95,240,255,0.42);border-left:3px solid #ffd84f;color:#eef8ff;font-size:13px;font-weight:800;letter-spacing:.07em;text-transform:uppercase;font-variant-numeric:tabular-nums';
            card.insertBefore(timeEl, pTag.nextSibling);
          }
        }
        if (timeEl) {
          timeEl.textContent = `Escape Time: ${timeStr}`;
        }
      }
    }

    if (this.onComplete) {
      this.onComplete(this.elapsed);
    } else {
      const gAny = this.game as unknown as { onMissionComplete?: (elapsed?: number) => void };
      gAny.onMissionComplete?.(this.elapsed);
    }
  }

  // ===========================================================================
  // Scene Construction (Lazy on first enter() -- Mobile-fast Instanced Geometry)
  // ===========================================================================
  private addOBB(cx: number, cz: number, hx: number, hz: number, yaw: number, minY: number, maxY: number): void {
    // Hard safety guarantee: ZERO surface OBBs ever enter the wide northern ARC-170 departure corridor
    // (|x| < 95 && z < -860 && z > -1360)
    const reach = Math.hypot(hx, hz);
    if (minY < 600 && Math.abs(cx) - reach < 95 && cz - reach < -860 && cz + reach > -1360) {
      return;
    }
    this.obbs.push({
      cx,
      cz,
      hx,
      hz,
      cos: Math.cos(yaw),
      sin: Math.sin(yaw),
      minY,
      maxY,
    });
  }

  private addBox(
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    x: number,
    yBottom: number,
    z: number,
    yaw = 0,
    opts: { walk?: boolean; collide?: boolean; outline?: boolean; shadow?: boolean } = {},
  ): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, yBottom + h * 0.5, z);
    m.rotation.y = yaw;
    m.castShadow = opts.shadow !== false && !this.game.input.isMobile;
    m.receiveShadow = true;
    if (opts.outline) addInkOutline(m, 1.03);
    parent.add(m);
    if (opts.walk) this.walkables.push(m);
    if (opts.collide) this.addOBB(x, z, w * 0.5, d * 0.5, yaw, yBottom, yBottom + h);
    return m;
  }

  private addForceProp(
    mesh: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    radius: number,
    mass: number,
    name: string,
    yaw = 0,
  ): void {
    const cast = !this.game.input.isMobile;
    mesh.position.set(x, y, z);
    mesh.rotation.set(0, yaw, 0);
    mesh.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = cast;
        child.receiveShadow = true;
      }
    });
    this.group.add(mesh);
    this.missionForcePropYaws.push(yaw);
    this.missionForceProps.push({
      mesh,
      pos: new THREE.Vector3(x, y, z),
      vel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      radius,
      mass,
      home: new THREE.Vector3(x, y, z),
      held: false,
      thrown: false,
      name,
    });
  }

  private resetMissionForceProps(): void {
    for (let i = 0; i < this.missionForceProps.length; i++) {
      const pr = this.missionForceProps[i];
      pr.pos.copy(pr.home);
      pr.vel.set(0, 0, 0);
      pr.angVel.set(0, 0, 0);
      pr.held = false;
      pr.thrown = false;
      pr.mesh.position.copy(pr.home);
      pr.mesh.rotation.set(0, this.missionForcePropYaws[i] ?? 0, 0);
    }
  }

  private buildScene(): void {
    const rnd = mulberry32(660501);

    // Broad dark storm-shrouded planetary basin floor so there's never void around the mission corridors
    const basinFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(3400, 3400).rotateX(-Math.PI / 2),
      toonMat(0x0d1017),
    );
    basinFloor.position.set(0, 11.82, -320);
    basinFloor.receiveShadow = true;
    this.group.add(basinFloor);

    this.buildSkyAndWeather(rnd);
    this.buildSkyDogfights(rnd);
    this.buildAct1BurningTemple(rnd);
    this.buildAct2CyberpunkCity(rnd);
    this.buildAct3JungleCanyonAndPad(rnd);
    this.buildAct4And5IceMoon(rnd);

    this.group.updateMatrixWorld(true);
  }

  // ---------------------------------------------------------------------------
  // 6 Looping Atmospheric Sky Fighters (3 TIE Interceptors chasing 3 A-Wings at y = 65..130)
  // ---------------------------------------------------------------------------
  private buildSkyDogfights(rnd: () => number): void {
    this.skyDogfightGroup.name = 'order66-sky-dogfights';
    this.group.add(this.skyDogfightGroup);
    this.skyFighters.length = 0;
    this.skyTracers.length = 0;

    const slConeGeo = new THREE.ConeGeometry(12, 85, 12, 1, true);
    slConeGeo.translate(0, -42.5, 0);
    const slMat = new THREE.MeshBasicMaterial({
      color: 0xdff2ff,
      transparent: true,
      opacity: 0.11,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const makeAtmosphericFighter = (kind: 'awing' | 'tie', elite = false): THREE.Group => {
      const variant = kind === 'awing' ? 'eta2_obiwan' : elite ? 'laat' : 'vwing';
      const built =
        buildFotgFighterMesh(variant, true) ??
        (variant === 'laat'
          ? buildRogueLiteFighterMesh('laat')
          : kind === 'awing'
            ? buildAWingMesh()
            : buildTieInterceptorMesh({ eliteStripe: elite }));
      built.model.children.forEach((c) => {
        if (c.name === 'gear') c.visible = false;
      });
      for (const pl of built.plumes) {
        pl.visible = true;
        pl.scale.set(1.05, 1.05, 1.15);
      }
      const holder = new THREE.Group();
      holder.scale.setScalar(variant === 'laat' ? 1.10 : 1.22);
      holder.add(built.model);
      if (variant === 'laat') {
        const beam = new THREE.Mesh(slConeGeo, slMat);
        beam.position.set(0, -2.1, 6.2);
        beam.rotation.x = 0.34;
        holder.add(beam);
      }
      this.skyDogfightGroup.add(holder);
      return holder;
    };

    // 3 Dogfight Pairs across Act 1 Burning Temple, Act 2 Cyberpunk Skyline Canyon & Act 3 Jungle Pad (y in [68, 116])
    const dogfightSpecs: {
      cx: number;
      cz: number;
      baseY: number;
      rx: number;
      rz: number;
      bob: number;
      omega: number;
      fig8: boolean;
      phase0: number;
      chaseLag: number;
      elite: boolean;
    }[] = [
      // Pair 1: Screaming dogfight orbit above the Burning Jedi Temple & Grand Staircase (y = 70..96)
      {
        cx: 0,
        cz: 332,
        baseY: 83,
        rx: 96,
        rz: 78,
        bob: 13,
        omega: 0.64,
        fig8: false,
        phase0: 0.35,
        chaseLag: 0.27,
        elite: true,
      },
      // Pair 2: Figure-8 canyon chase weaving right down the Cyberpunk Neon City skyline avenue (y = 74..110)
      {
        cx: 0,
        cz: 46,
        baseY: 92,
        rx: 28,
        rz: 196,
        bob: 18,
        omega: 0.56,
        fig8: true,
        phase0: 1.9,
        chaseLag: 0.24,
        elite: false,
      },
      // Pair 3: High-speed stormy sky dogfight above the Jungle Canyon exit & Republic Landing Pad (y = 78..116)
      {
        cx: 0,
        cz: -760,
        baseY: 97,
        rx: 108,
        rz: 142,
        bob: 19,
        omega: -0.58,
        fig8: false,
        phase0: 3.8,
        chaseLag: -0.26,
        elite: true,
      },
    ];

    for (let i = 0; i < dogfightSpecs.length; i++) {
      const sp = dogfightSpecs[i];
      const awingIdx = this.skyFighters.length;
      const tieIdx = awingIdx + 1;

      const awingGroup = makeAtmosphericFighter('awing');
      const tieGroup = makeAtmosphericFighter('tie', sp.elite);

      this.skyFighters.push({
        group: awingGroup,
        kind: 'awing',
        centerX: sp.cx,
        centerZ: sp.cz,
        baseY: sp.baseY,
        radiusX: sp.rx,
        radiusZ: sp.rz,
        bobAmp: sp.bob,
        omega: sp.omega,
        figureEight: sp.fig8,
        phase: sp.phase0,
        fireCD: 0.4 + rnd() * 0.9,
        burstLeft: 2,
        pos: new THREE.Vector3(),
        fwd: new THREE.Vector3(0, 0, -1),
        partnerIdx: tieIdx,
      });

      this.skyFighters.push({
        group: tieGroup,
        kind: 'tie',
        centerX: sp.cx,
        centerZ: sp.cz,
        baseY: sp.baseY,
        radiusX: sp.rx,
        radiusZ: sp.rz,
        bobAmp: sp.bob,
        omega: sp.omega,
        figureEight: sp.fig8,
        phase: sp.phase0 - sp.chaseLag,
        fireCD: 0.2 + rnd() * 0.6,
        burstLeft: 3,
        pos: new THREE.Vector3(),
        fwd: new THREE.Vector3(0, 0, -1),
        partnerIdx: awingIdx,
      });
    }

    // Pre-allocated pool of 18 glowing additive laser tracer streaks (non-colliding, zero GC)
    const coreTracerGeo = new THREE.BoxGeometry(0.32, 0.32, 7.6);
    const haloTracerGeo = new THREE.BoxGeometry(0.88, 0.88, 8.4);
    const haloWhiteMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });

    for (let i = 0; i < 18; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x3eff5c : 0xff3b30,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const boltMesh = new THREE.Mesh(haloTracerGeo, mat);
      const innerCore = new THREE.Mesh(coreTracerGeo, haloWhiteMat);
      boltMesh.add(innerCore);
      boltMesh.visible = false;
      boltMesh.frustumCulled = false;
      this.skyDogfightGroup.add(boltMesh);

      this.skyTracers.push({
        mesh: boltMesh,
        mat,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.56,
      });
    }

    // Stage initial positions & banked orientations before the first rendered frame
    for (let i = 0; i < this.skyFighters.length; i++) {
      const f = this.skyFighters[i];
      const dPh = (f.omega >= 0 ? 1 : -1) * 0.045;
      this.evalSkyFighterPos(f, f.phase, f.pos);
      this.evalSkyFighterPos(f, f.phase + dPh, _v1);
      f.fwd.copy(_v1).sub(f.pos).normalize();
      _lookMat.lookAt(_pos.set(0, 0, 0), _v1.copy(f.fwd).negate(), _upAxis);
      f.group.quaternion.setFromRotationMatrix(_lookMat);
      f.group.position.copy(f.pos);
    }
  }

  // ---------------------------------------------------------------------------
  // Sky Dome, 650 3D Rain Lines, Sky Lightning & 360 Snow Particles
  // ---------------------------------------------------------------------------
  private buildSkyAndWeather(rnd: () => number): void {
    // 1. Blood-red stormy sunset sky gradient texture (#260910 horizon -> #5c1816 crimson glow -> #0a0c16 zenith)
    const skyCanvas = document.createElement('canvas');
    skyCanvas.width = 16;
    skyCanvas.height = 256;
    const ctx = skyCanvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, '#0a0c16'); // dark stormy zenith
    grad.addColorStop(0.28, '#171120'); // brooding upper storm clouds
    grad.addColorStop(0.46, '#5c1816'); // intense crimson sunset glow band
    grad.addColorStop(0.54, '#260910'); // blood-red horizon
    grad.addColorStop(0.70, '#16060b'); // dark misty lower horizon
    grad.addColorStop(1.0, '#090408'); // nadir
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 16, 256);
    const skyTex = new THREE.CanvasTexture(skyCanvas);
    skyTex.colorSpace = THREE.SRGBColorSpace;

    this.skyDomeMat = new THREE.MeshBasicMaterial({
      map: skyTex,
      side: THREE.BackSide,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      fog: false,
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(4200, 28, 20), this.skyDomeMat);
    this.skyDome.renderOrder = -12;
    this.skyDome.frustumCulled = false;
    this.group.add(this.skyDome);

    // 2. Driving 3D Rain Streaks (650 falling lines wrapped in a moving box around camera)
    const rainVerts = new Float32Array(RAIN_COUNT * 2 * 3);
    for (let i = 0; i < RAIN_COUNT; i++) {
      this.rainOffsets[i * 3] = (rnd() - 0.5) * RAIN_BOX_X;
      this.rainOffsets[i * 3 + 1] = (rnd() - 0.5) * RAIN_BOX_Y;
      this.rainOffsets[i * 3 + 2] = (rnd() - 0.5) * RAIN_BOX_Z;
    }
    this.rainGeo = new THREE.BufferGeometry();
    this.rainGeo.setAttribute('position', new THREE.BufferAttribute(rainVerts, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: 0xdcaab6,
      transparent: true,
      opacity: 0.44,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.rainLines = new THREE.LineSegments(this.rainGeo, this.rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.renderOrder = 8;
    this.group.add(this.rainLines);

    // 3. Multi-Layered Glowing Additive Storm Lightning Bolts (White-Hot Core + Wide Cyan/Violet Aura Halo)
    this.lightningChains.length = 0;
    for (let t = 0; t < LIGHTNING_TRUNKS; t++) {
      this.lightningChains.push({
        ptCount: LIGHTNING_TRUNK_PTS,
        pts: new Float32Array(LIGHTNING_TRUNK_PTS * 3),
        widths: new Float32Array(LIGHTNING_TRUNK_PTS),
        active: false,
        isBranch: false,
        violetMix: 0.35,
      });
    }
    for (let b = 0; b < LIGHTNING_TRUNKS * LIGHTNING_BRANCHES_PER_TRUNK; b++) {
      this.lightningChains.push({
        ptCount: LIGHTNING_BRANCH_PTS,
        pts: new Float32Array(LIGHTNING_BRANCH_PTS * 3),
        widths: new Float32Array(LIGHTNING_BRANCH_PTS),
        active: false,
        isBranch: true,
        violetMix: 0.55,
      });
    }

    const totalVerts = LIGHTNING_TOTAL_PTS * 2;
    const totalSegs =
      LIGHTNING_TRUNKS * (LIGHTNING_TRUNK_PTS - 1) +
      LIGHTNING_TRUNKS * LIGHTNING_BRANCHES_PER_TRUNK * (LIGHTNING_BRANCH_PTS - 1);
    const sharedIndices = new Uint16Array(totalSegs * 6);
    const sharedUvs = new Float32Array(totalVerts * 2);

    let vCursor = 0;
    let idxCursor = 0;
    for (let c = 0; c < this.lightningChains.length; c++) {
      const n = this.lightningChains[c].ptCount;
      for (let i = 0; i < n; i++) {
        const vL = (vCursor + i) * 2;
        const vFrac = i / (n - 1);
        sharedUvs[vL * 2] = 0;
        sharedUvs[vL * 2 + 1] = vFrac;
        sharedUvs[(vL + 1) * 2] = 1;
        sharedUvs[(vL + 1) * 2 + 1] = vFrac;

        if (i < n - 1) {
          const a = vL;
          const b = vL + 1;
          const cNext = vL + 2;
          const dNext = vL + 3;
          sharedIndices[idxCursor++] = a;
          sharedIndices[idxCursor++] = b;
          sharedIndices[idxCursor++] = cNext;
          sharedIndices[idxCursor++] = cNext;
          sharedIndices[idxCursor++] = b;
          sharedIndices[idxCursor++] = dNext;
        }
      }
      vCursor += n;
    }

    const makeRibbonGlowTex = (tightCore: boolean): THREE.CanvasTexture => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 8;
      const g = c.getContext('2d')!;
      const grd = g.createLinearGradient(0, 0, 64, 0);
      if (tightCore) {
        grd.addColorStop(0.0, 'rgba(255,255,255,0)');
        grd.addColorStop(0.24, 'rgba(235,250,255,0.22)');
        grd.addColorStop(0.42, 'rgba(255,255,255,0.92)');
        grd.addColorStop(0.5, 'rgba(255,255,255,1.0)');
        grd.addColorStop(0.58, 'rgba(255,255,255,0.92)');
        grd.addColorStop(0.76, 'rgba(235,250,255,0.22)');
        grd.addColorStop(1.0, 'rgba(255,255,255,0)');
      } else {
        grd.addColorStop(0.0, 'rgba(255,255,255,0)');
        grd.addColorStop(0.16, 'rgba(255,255,255,0.24)');
        grd.addColorStop(0.36, 'rgba(255,255,255,0.74)');
        grd.addColorStop(0.5, 'rgba(255,255,255,1.0)');
        grd.addColorStop(0.64, 'rgba(255,255,255,0.74)');
        grd.addColorStop(0.84, 'rgba(255,255,255,0.24)');
        grd.addColorStop(1.0, 'rgba(255,255,255,0)');
      }
      g.fillStyle = grd;
      g.fillRect(0, 0, 64, 8);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };

    const idxAttr = new THREE.BufferAttribute(sharedIndices, 1);
    const uvAttr = new THREE.BufferAttribute(sharedUvs, 2);

    this.lightningHaloGeo = new THREE.BufferGeometry();
    this.lightningHaloGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(totalVerts * 3), 3));
    this.lightningHaloGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(totalVerts * 3), 3));
    this.lightningHaloGeo.setAttribute('uv', uvAttr);
    this.lightningHaloGeo.setIndex(idxAttr);

    this.lightningCoreGeo = new THREE.BufferGeometry();
    this.lightningCoreGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(totalVerts * 3), 3));
    this.lightningCoreGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(totalVerts * 3), 3));
    this.lightningCoreGeo.setAttribute('uv', uvAttr);
    this.lightningCoreGeo.setIndex(idxAttr);

    this.lightningHaloMat = new THREE.MeshBasicMaterial({
      map: makeRibbonGlowTex(false),
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.lightningCoreMat = new THREE.MeshBasicMaterial({
      map: makeRibbonGlowTex(true),
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });

    this.lightningHaloMesh = new THREE.Mesh(this.lightningHaloGeo, this.lightningHaloMat);
    this.lightningHaloMesh.frustumCulled = false;
    this.lightningHaloMesh.renderOrder = 9;

    this.lightningCoreMesh = new THREE.Mesh(this.lightningCoreGeo, this.lightningCoreMat);
    this.lightningCoreMesh.frustumCulled = false;
    this.lightningCoreMesh.renderOrder = 10;

    this.lightningGroup.add(this.lightningHaloMesh, this.lightningCoreMesh);

    // Storm-cloud plasma discharge glow flares at the upper cloud origin of each main bolt
    const flareCanvas = document.createElement('canvas');
    flareCanvas.width = flareCanvas.height = 64;
    const fctx = flareCanvas.getContext('2d')!;
    const fgrad = fctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    fgrad.addColorStop(0.0, 'rgba(255,255,255,1)');
    fgrad.addColorStop(0.32, 'rgba(180,235,255,0.65)');
    fgrad.addColorStop(0.7, 'rgba(135,110,255,0.22)');
    fgrad.addColorStop(1.0, 'rgba(110,80,255,0)');
    fctx.fillStyle = fgrad;
    fctx.fillRect(0, 0, 64, 64);
    const flareTex = new THREE.CanvasTexture(flareCanvas);
    flareTex.colorSpace = THREE.SRGBColorSpace;

    this.lightningCloudSprites.length = 0;
    for (let t = 0; t < LIGHTNING_TRUNKS; t++) {
      const spMat = new THREE.SpriteMaterial({
        map: flareTex,
        color: 0x6ce8ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const sp = new THREE.Sprite(spMat);
      sp.frustumCulled = false;
      sp.visible = false;
      sp.renderOrder = 8;
      this.lightningGroup.add(sp);
      this.lightningCloudSprites.push(sp);
    }

    this.lightningGroup.visible = false;
    this.group.add(this.lightningGroup);

    // 4. Gently Drifting 3D Snow Particles around the Abandoned Ice Moon
    for (let i = 0; i < SNOW_COUNT; i++) {
      this.snowPositions[i * 3] = this.iceMoonPos.x + (rnd() - 0.5) * SNOW_BOX_X;
      this.snowPositions[i * 3 + 1] = this.iceMoonPos.y + 8 + (rnd() - 0.5) * SNOW_BOX_Y;
      this.snowPositions[i * 3 + 2] = this.iceMoonPos.z + (rnd() - 0.5) * SNOW_BOX_Z;
    }
    this.snowGeo = new THREE.BufferGeometry();
    this.snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPositions, 3));

    const snowCanvas = document.createElement('canvas');
    snowCanvas.width = snowCanvas.height = 32;
    const sctx = snowCanvas.getContext('2d')!;
    const sgrad = sctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    sgrad.addColorStop(0, 'rgba(255,255,255,1)');
    sgrad.addColorStop(0.45, 'rgba(205,240,255,0.7)');
    sgrad.addColorStop(1, 'rgba(205,240,255,0)');
    sctx.fillStyle = sgrad;
    sctx.fillRect(0, 0, 32, 32);
    const snowTex = new THREE.CanvasTexture(snowCanvas);

    this.snowMat = new THREE.PointsMaterial({
      size: 0.45,
      map: snowTex,
      color: 0xe8f8ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
      fog: false,
    });
    this.snowPoints = new THREE.Points(this.snowGeo, this.snowMat);
    this.snowPoints.frustumCulled = false;
    this.snowPoints.visible = false;
    this.group.add(this.snowPoints);
  }

  // ---------------------------------------------------------------------------
  // ACT 1 -- The Burning Jedi Temple (x in [-90, 90], z in [280, 420], y = 22)
  // ---------------------------------------------------------------------------
  private buildAct1BurningTemple(rnd: () => number): void {
    const temple = new THREE.Group();
    this.group.add(temple);

    const darkMarbleM = toonMat(0x26232b);
    const scorchedMarbleM = toonMat(0x18151c);
    const warmStoneM = toonMat(0x4a3f46);
    const bronzeTrimM = toonMat(0xb88940, { emissive: 0x3b2208, emissiveIntensity: 0.35 });
    const emberBedM = toonMat(0xff5218, { emissive: 0xff3b0a, emissiveIntensity: 0.9 });
    const statueStoneM = toonMat(0x5a5560);

    // Monumental Temple Citadel Plinth & Scorched Dark Marble Floor (y = 12..22)
    this.addBox(temple, 192, 10, 156, darkMarbleM, 0, 12, 358, 0, { walk: true, collide: false });

    // Central ceremonial Jedi processional runner & bronze inlays
    this.addBox(temple, 18, 0.08, 134, scorchedMarbleM, 0, 22.0, 350, 0, { shadow: false });
    this.addBox(temple, 0.55, 0.1, 134, bronzeTrimM, -9.2, 22.0, 350, 0, { shadow: false });
    this.addBox(temple, 0.55, 0.1, 134, bronzeTrimM, 9.2, 22.0, 350, 0, { shadow: false });

    // Jedi Order Floor Medallion at spawn courtyard (0, 22.05, 362)
    const medallion = new THREE.Mesh(
      new THREE.RingGeometry(4.2, 5.6, 24).rotateX(-Math.PI / 2),
      bronzeTrimM,
    );
    medallion.position.set(0, 22.06, 362);
    temple.add(medallion);

    // Perimeter shattered Temple walls (keeping player inside courtyard while leaving north Grand Stairs open!)
    this.addBox(temple, 188, 22, 5, warmStoneM, 0, 22, 424, 0, { collide: true, outline: true });
    this.addBox(temple, 5, 19, 146, warmStoneM, -92, 22, 353, 0, { collide: true, outline: true });
    this.addBox(temple, 5, 19, 146, warmStoneM, 92, 22, 353, 0, { collide: true, outline: true });
    // North parapet walls flanking the 52 m wide Grand Staircase opening
    this.addBox(temple, 64, 4.2, 3.5, warmStoneM, -59, 22, 281.5, 0, { collide: true, outline: true });
    this.addBox(temple, 64, 4.2, 3.5, warmStoneM, 59, 22, 281.5, 0, { collide: true, outline: true });

    // 10 Broken Towering Columns along the colonnade (5 West, 5 East) + fallen column drums
    const colZ = [298, 322, 346, 370, 394];
    const colHeightsL = [19.5, 12.0, 23.0, 9.5, 17.5];
    const colHeightsR = [21.0, 14.5, 10.5, 22.5, 15.0];
    const shaftGeo = new THREE.CylinderGeometry(2.05, 2.35, 1, 12);
    const baseGeo = new THREE.BoxGeometry(5.8, 1.4, 5.8);
    const fractureGeo = new THREE.ConeGeometry(2.15, 2.6, 8);

    const buildBrokenColumn = (x: number, z: number, h: number, idx: number) => {
      const base = new THREE.Mesh(baseGeo, darkMarbleM);
      base.position.set(x, 22 + 0.7, z);
      addInkOutline(base, 1.03);
      temple.add(base);

      const shaft = new THREE.Mesh(shaftGeo, warmStoneM);
      shaft.scale.set(1, h, 1);
      shaft.position.set(x, 23.4 + h * 0.5, z);
      shaft.castShadow = !this.game.input.isMobile;
      shaft.receiveShadow = true;
      addInkOutline(shaft, 1.03);
      temple.add(shaft);

      // Jagged broken crown
      const crown = new THREE.Mesh(fractureGeo, scorchedMarbleM);
      crown.position.set(x, 23.4 + h + 0.8, z);
      crown.rotation.set((idx % 2 === 0 ? 1 : -1) * 0.28, idx * 1.1, 0.22);
      temple.add(crown);

      this.addOBB(x, z, 2.7, 2.7, 0, 22, 24 + h);

      // Fallen shattered column drum beside heavily broken pillars
      if (h < 15) {
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 1.85, 5.2, 10), warmStoneM);
        const inward = x < 0 ? 1 : -1;
        const dx = x + inward * (6.2 + (idx % 2) * 2.2);
        const dz = z - 2.5;
        const dyaw = inward * 0.45 + 0.3;
        drum.rotation.z = Math.PI * 0.5;
        drum.rotation.y = dyaw;
        drum.position.set(dx, 22 + 1.65, dz);
        addInkOutline(drum, 1.03);
        temple.add(drum);
        this.addOBB(dx, dz, 2.7, 1.9, dyaw, 22, 25.4);
      }
    };

    for (let i = 0; i < 5; i++) {
      buildBrokenColumn(-22, colZ[i], colHeightsL[i], i);
      buildBrokenColumn(22, colZ[i], colHeightsR[i], i + 5);
    }

    // Cracked Vaulted Archways (North Threshold Portal at z = 284 + Inner Sanctum Ruined Arch at z = 408)
    const buildShatteredArch = (z: number, span: number, pierH: number, intactTop: boolean) => {
      for (const s of [-1, 1]) {
        this.addBox(temple, 5.5, pierH, 5.5, warmStoneM, s * (span * 0.5), 22, z, 0, {
          collide: true,
          outline: true,
        });
        // Angled broken vault springervoussoir
        const springer = new THREE.Mesh(new THREE.BoxGeometry(10.5, 3.2, 4.6), darkMarbleM);
        springer.position.set(s * (span * 0.5 - 4.2), 22 + pierH + 1.8, z);
        springer.rotation.z = -s * 0.38;
        addInkOutline(springer, 1.03);
        temple.add(springer);
      }
      if (intactTop) {
        // Cracked upper lintel with dramatic split gap in the middle
        const lintelL = new THREE.Mesh(new THREE.BoxGeometry(span * 0.42, 3.0, 4.4), bronzeTrimM);
        lintelL.position.set(-span * 0.24, 22 + pierH + 4.4, z);
        lintelL.rotation.z = 0.06;
        const lintelR = new THREE.Mesh(new THREE.BoxGeometry(span * 0.40, 3.0, 4.4), bronzeTrimM);
        lintelR.position.set(span * 0.25, 22 + pierH + 4.1, z);
        lintelR.rotation.z = -0.09;
        temple.add(lintelL, lintelR);
      }
    };
    buildShatteredArch(284, 52, 21, true);
    buildShatteredArch(346, 48, 22, false);
    buildShatteredArch(408, 42, 24, true);

    // 2 Toppled Monumental Jedi Guardian Statues lying in the courtyard
    const buildToppledStatue = (x: number, z: number, yaw: number) => {
      const st = new THREE.Group();
      st.position.set(x, 22, z);
      st.rotation.y = yaw;

      // Cracked plinth still standing nearby
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(5.2, 3.4, 5.2), darkMarbleM);
      plinth.position.set(-4.6, 1.7, 0);
      addInkOutline(plinth, 1.03);
      st.add(plinth);

      // Fallen hooded Jedi Guardian torso + head lying on its side
      const body = new THREE.Group();
      body.position.set(2.4, 1.65, 0);
      body.rotation.z = -Math.PI * 0.46;
      body.rotation.x = 0.18;

      const robes = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 2.05, 6.8, 9), statueStoneM);
      addInkOutline(robes, 1.03);
      const shoulders = new THREE.Mesh(new THREE.BoxGeometry(4.1, 1.8, 2.2), statueStoneM);
      shoulders.position.y = 2.6;
      addInkOutline(shoulders, 1.03);
      const hood = new THREE.Mesh(new THREE.ConeGeometry(1.35, 2.5, 7), statueStoneM);
      hood.position.y = 4.6;
      addInkOutline(hood, 1.03);
      const stoneHilt = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 3.2, 8), bronzeTrimM);
      stoneHilt.position.set(1.6, 1.4, 1.2);
      stoneHilt.rotation.z = 0.7;

      body.add(robes, shoulders, hood, stoneHilt);
      st.add(body);
      temple.add(st);

      this.addOBB(x, z, 5.8, 2.8, yaw, 22, 25.6);
    };
    buildToppledStatue(-12.5, 336, 0.38);
    buildToppledStatue(14.0, 384, -0.52);

    // 12 Roaring Flickering Fire Plumes across the Burning Jedi Temple!
    const fireCoords: [number, number, number, number][] = [
      [-14, 22, 366, 1.35],
      [15, 22, 360, 1.45],
      [-26, 22, 348, 1.8],
      [25, 22, 332, 1.7],
      [-11, 22, 314, 1.3],
      [13, 22, 304, 1.5],
      [-36, 22, 382, 2.1],
      [38, 22, 376, 2.0],
      [0, 22, 401, 2.2],
      [-24, 22, 288, 1.6],
      [24, 22, 288, 1.6],
      [-44, 22, 318, 1.9],
    ];
    const outerFlameMat = new THREE.MeshBasicMaterial({
      color: 0xff4814,
      transparent: true,
      opacity: 0.76,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const innerFlameMat = new THREE.MeshBasicMaterial({
      color: 0xffd464,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outerConeGeo = new THREE.ConeGeometry(1.45, 4.6, 9).translate(0, 2.3, 0);
    const innerConeGeo = new THREE.ConeGeometry(0.82, 3.1, 8).translate(0, 1.55, 0);
    const emberGeo = new THREE.CylinderGeometry(1.5, 1.9, 0.35, 9);

    for (let i = 0; i < fireCoords.length; i++) {
      const [fx, fy, fz, sc] = fireCoords[i];
      const bed = new THREE.Mesh(emberGeo, emberBedM);
      bed.position.set(fx, fy + 0.16, fz);
      bed.scale.set(sc, 1, sc);
      temple.add(bed);

      const outer = new THREE.Mesh(outerConeGeo, outerFlameMat);
      outer.position.set(fx, fy + 0.2, fz);
      const inner = new THREE.Mesh(innerConeGeo, innerFlameMat);
      inner.position.set(fx, fy + 0.22, fz);
      temple.add(outer, inner);

      this.fireSites.push({
        pos: new THREE.Vector3(fx, fy + 0.4, fz),
        outer,
        inner,
        phase: rnd() * Math.PI * 2,
        scale: sc,
      });
    }

    // Fire lights are mounted permanently at scene root in constructor (zero NUM_POINT_LIGHTS changes)

    // Open Grand Staircase descending north (z = 280 -> 230, y = 22 -> 12, width = 52 m)
    const stepCount = 25;
    const stepGeo = new THREE.BoxGeometry(52, 0.55, 2.25);
    const stepsInst = new THREE.InstancedMesh(stepGeo, darkMarbleM, stepCount);
    stepsInst.receiveShadow = true;
    for (let i = 0; i < stepCount; i++) {
      const f = (i + 0.5) / stepCount;
      const sz = lerp(280, 230, f);
      const sy = lerp(22, 12, f) - 0.22;
      _pos.set(0, sy, sz);
      _quat.identity();
      _scale.set(1, 1, 1);
      _mat4.compose(_pos, _quat, _scale);
      stepsInst.setMatrixAt(i, _mat4);
    }
    stepsInst.instanceMatrix.needsUpdate = true;
    temple.add(stepsInst);

    // Smooth sloped walkable ramp collider matching exact stair slope (z=280->230, y=22->12)
    // Negative X rotation raises +Z (south, z=280) to y=22 and lowers -Z (north, z=230) to y=12
    const slopeLen = Math.hypot(50, 10);
    const slopeAngle = Math.atan2(10, 50);
    const stairRamp = new THREE.Mesh(
      new THREE.BoxGeometry(52, 0.4, slopeLen),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    stairRamp.position.set(0, 17 - 0.2 * Math.cos(slopeAngle), 255);
    stairRamp.rotation.x = -slopeAngle;
    temple.add(stairRamp);
    this.walkables.push(stairRamp);

    // Twin Grand Staircase Balustrades + Flaming Braziers
    for (const s of [-1, 1]) {
      const bal = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.2, slopeLen + 2), warmStoneM);
      bal.position.set(s * 27.3, 17 + 1.1, 255);
      bal.rotation.x = -slopeAngle;
      addInkOutline(bal, 1.03);
      temple.add(bal);

      // Step-segmented OBB along balustrade so player stays on the grand stairs
      for (let k = 0; k < 5; k++) {
        const bz = lerp(275, 235, k / 4);
        const by = lerp(22, 12, k / 4);
        this.addOBB(s * 27.3, bz, 1.4, 5.5, 0, by - 2, by + 3.4);
      }

      // 2 bronze braziers along each balustrade
      for (const frac of [0.15, 0.85]) {
        const bz = lerp(278, 232, frac);
        const by = lerp(22, 12, frac) + 2.6;
        const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 0.85, 1.6, 8), bronzeTrimM);
        pedestal.position.set(s * 27.3, by, bz);
        const flame = new THREE.Mesh(innerConeGeo, outerFlameMat);
        flame.position.set(s * 27.3, by + 0.7, bz);
        flame.scale.setScalar(0.75);
        temple.add(pedestal, flame);
      }
    }

    // 8 Tactical Force-Grippable Fallen Temple Slabs & Barricade Plinths (~2.2 m wide x ~1.35 m tall, radius 0.84)
    const buildTempleCoverProp = (variant: number): { group: THREE.Group; name: string; radius: number } => {
      const radius = 0.84;
      const y0 = -radius; // local bottom flush with ground when prop center is at floorY + radius
      const g = new THREE.Group();

      if (variant % 2 === 0) {
        // Variant A: Shattered Jedi Temple Barricade Plinth (~2.24 m wide x 1.36 m tall x 0.74 m deep)
        const base = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.34, 0.78), darkMarbleM);
        base.position.y = y0 + 0.17;
        addInkOutline(base, 1.035);

        const wall = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.84, 0.64), warmStoneM);
        wall.position.y = y0 + 0.76;
        addInkOutline(wall, 1.035);

        const capL = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.20, 0.70), scorchedMarbleM);
        capL.position.set(-0.44, y0 + 1.26, 0);
        capL.rotation.z = 0.04;
        addInkOutline(capL, 1.04);

        const capR = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.16, 0.68), warmStoneM);
        capR.position.set(0.62, y0 + 1.23, 0);
        capR.rotation.z = -0.06;
        addInkOutline(capR, 1.04);

        const trim = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.12, 0.68), bronzeTrimM);
        trim.position.y = y0 + 0.92;

        g.add(base, wall, capL, capR, trim);
        return { group: g, name: 'Temple Barricade Slab', radius };
      } else {
        // Variant B: Fallen Fluted Temple Column Drum on Rubble Chocks (~2.24 m wide x 1.34 m tall)
        const chockL = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.36, 0.84), scorchedMarbleM);
        chockL.position.set(-0.66, y0 + 0.18, 0);
        chockL.rotation.y = 0.14;
        const chockR = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.36, 0.84), darkMarbleM);
        chockR.position.set(0.66, y0 + 0.18, 0);
        chockR.rotation.y = -0.12;

        const drum = new THREE.Mesh(
          new THREE.CylinderGeometry(0.56, 0.58, 2.24, 10).rotateZ(Math.PI * 0.5),
          warmStoneM,
        );
        drum.position.y = y0 + 0.77;
        addInkOutline(drum, 1.035);

        const bandL = new THREE.Mesh(
          new THREE.CylinderGeometry(0.60, 0.60, 0.16, 10).rotateZ(Math.PI * 0.5),
          bronzeTrimM,
        );
        bandL.position.set(-0.78, y0 + 0.77, 0);
        const bandR = bandL.clone();
        bandR.position.x = 0.78;

        g.add(chockL, chockR, drum, bandL, bandR);
        return { group: g, name: 'Fallen Temple Column', radius };
      }
    };

    const templeCoverSpecs: [number, number, number][] = [
      [-5.8, 350.0, 0.10],
      [6.2, 344.0, -0.12],
      [-9.4, 326.0, 0.16],
      [8.8, 320.0, -0.14],
      [-6.4, 302.0, 0.08],
      [6.8, 298.0, -0.10],
      [-8.2, 283.2, 0.06],
      [8.2, 228.0, -0.08],
    ];
    for (let i = 0; i < templeCoverSpecs.length; i++) {
      const [px, pz, pyaw] = templeCoverSpecs[i];
      const built = buildTempleCoverProp(i);
      const floorY = this.floorAt(px, pz, 30) ?? (pz >= 280 ? 22 : 12);
      this.addForceProp(built.group, px, floorY + built.radius, pz, built.radius, 1.45, built.name, pyaw);
    }
  }

  // ---------------------------------------------------------------------------
  // ACT 2 -- Gritty Cyberpunk Rainy Neon City (x in [-160, 160], z in [-140, 230], y = 12)
  // ---------------------------------------------------------------------------
  private buildAct2CyberpunkCity(rnd: () => number): void {
    const city = new THREE.Group();
    this.group.add(city);

    const obsidianRoadM = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x0e121b,
        roughness: 0.14,
        metalness: 0.58,
      }),
      'sithObsidian',
      { repeatX: 4, repeatY: 16 },
    );
    const sidewalkM = toonMat(0x1b2130);
    const towerDarkM = toonMat(0x141824);
    const towerMidM = toonMat(0x1e2536);
    const bridgeM = toonMat(0x232a3c);

    const neonCyan = 0x24f0ff;
    const neonMagenta = 0xff2ec4;
    const neonCrimson = 0xff2842;
    const neonAmber = 0xffb428;
    const neonPalette = [neonCyan, neonMagenta, neonCrimson, neonAmber];

    // Wet Dark Obsidian Street Avenue (z in [-145, 235], y = 12)
    const road = new THREE.Mesh(new THREE.BoxGeometry(44, 0.5, 384), obsidianRoadM);
    road.position.set(0, 11.75, 45);
    road.receiveShadow = true;
    city.add(road);
    this.walkables.push(road);

    // Flanking raised dark-slate sidewalks + outer city plaza deck
    for (const s of [-1, 1]) {
      this.addBox(city, 12, 0.42, 380, sidewalkM, s * 27.5, 11.74, 45, 0, { walk: true, shadow: false });
      this.addBox(city, 130, 0.3, 380, towerDarkM, s * 98, 11.7, 45, 0, { walk: true, shadow: false });
    }

    // Glowing street curb guide strips & center rain-slicked lane dashes (InstancedMesh)
    const stripGeo = new THREE.BoxGeometry(0.32, 0.08, 5.2);
    const cyanBasicM = new THREE.MeshBasicMaterial({ color: neonCyan });
    const magBasicM = new THREE.MeshBasicMaterial({ color: neonMagenta });
    const amberBasicM = new THREE.MeshBasicMaterial({ color: neonAmber });

    const stripRows = 34;
    const curbStrips = new THREE.InstancedMesh(stripGeo, cyanBasicM, stripRows * 2);
    const centerStrips = new THREE.InstancedMesh(stripGeo, amberBasicM, stripRows);
    for (let i = 0; i < stripRows; i++) {
      const sz = lerp(224, -134, i / (stripRows - 1));
      for (let side = 0; side < 2; side++) {
        _pos.set(side === 0 ? -21.4 : 21.4, 12.06, sz);
        _quat.identity();
        _scale.set(1, 1, 1);
        _mat4.compose(_pos, _quat, _scale);
        curbStrips.setMatrixAt(i * 2 + side, _mat4);
      }
      _pos.set(0, 12.03, sz);
      _mat4.compose(_pos, _quat, _scale.set(0.75, 1, 0.65));
      centerStrips.setMatrixAt(i, _mat4);
    }
    curbStrips.instanceMatrix.needsUpdate = true;
    centerStrips.instanceMatrix.needsUpdate = true;
    city.add(curbStrips, centerStrips);

    // Rain-slicked translucent neon reflection shimmer bands on the obsidian street
    const shimmerMat = new THREE.MeshBasicMaterial({
      color: 0x38d8ff,
      transparent: true,
      opacity: 0.12,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const shimmerGeo = new THREE.PlaneGeometry(11, 4.5).rotateX(-Math.PI / 2);
    const shimmerInst = new THREE.InstancedMesh(shimmerGeo, shimmerMat, 24);
    for (let i = 0; i < 24; i++) {
      const sz = lerp(215, -125, i / 23);
      _pos.set((i % 2 === 0 ? -1 : 1) * (6 + rnd() * 8), 12.02, sz);
      _mat4.compose(_pos, _quat.identity(), _scale.set(0.8 + rnd() * 0.7, 1, 0.8 + rnd() * 0.9));
      shimmerInst.setMatrixAt(i, _mat4);
    }
    shimmerInst.instanceMatrix.needsUpdate = true;
    city.add(shimmerInst);

    // Towering Brutalist Cyberpunk Megastructures (40--85 m tall!) flanking the avenue
    interface TowerSpec {
      x: number;
      z: number;
      w: number;
      h: number;
      d: number;
      frontRow: boolean;
    }
    const towers: TowerSpec[] = [];
    for (const s of [-1, 1]) {
      // Front avenue megastructures (10 per side -> 20 front-row towers)
      for (let i = 0; i < 10; i++) {
        const tz = lerp(212, -118, i / 9);
        const w = 22 + rnd() * 12;
        const d = 24 + rnd() * 10;
        const h = 42 + rnd() * 43; // 42..85 m!
        const tx = s * (34 + w * 0.5 + (i % 2) * 3.5);
        towers.push({ x: tx, z: tz, w, h, d, frontRow: true });
      }
      // Second-tier skyline megastructures behind them (7 per side -> 14 deep towers)
      for (let i = 0; i < 7; i++) {
        const tz = lerp(205, -115, i / 6) + (rnd() - 0.5) * 14;
        const w = 30 + rnd() * 18;
        const d = 28 + rnd() * 16;
        const h = 58 + rnd() * 32;
        const tx = s * (78 + w * 0.5 + rnd() * 16);
        towers.push({ x: tx, z: tz, w, h, d, frontRow: false });
      }
    }

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const towerInstA = new THREE.InstancedMesh(unitBox, towerDarkM, towers.length);
    const towerInstB = new THREE.InstancedMesh(unitBox, towerMidM, towers.length);
    const spireInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.45, 1, 6), towerMidM, towers.length);
    const beaconInst = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.45, 6, 6),
      new THREE.MeshBasicMaterial({ color: neonCrimson }),
      towers.length,
    );

    for (let i = 0; i < towers.length; i++) {
      const t = towers[i];
      _pos.set(t.x, 12 + t.h * 0.5, t.z);
      _quat.identity();
      _scale.set(t.w, t.h, t.d);
      _mat4.compose(_pos, _quat, _scale);
      towerInstA.setMatrixAt(i, _mat4);

      // Brutalist upper setback crown tier
      const topH = t.h * 0.28;
      _pos.set(t.x, 12 + t.h + topH * 0.42, t.z);
      _scale.set(t.w * 0.68, topH, t.d * 0.68);
      _mat4.compose(_pos, _quat, _scale);
      towerInstB.setMatrixAt(i, _mat4);

      // Rooftop antenna spire + crimson aircraft beacon
      const spireH = 8 + (i % 4) * 3.5;
      const sx = t.x + (i % 2 === 0 ? -1 : 1) * t.w * 0.18;
      const topY = 12 + t.h + topH * 0.85;
      _pos.set(sx, topY + spireH * 0.5, t.z);
      _scale.set(1, spireH, 1);
      _mat4.compose(_pos, _quat, _scale);
      spireInst.setMatrixAt(i, _mat4);

      _pos.set(sx, topY + spireH + 0.3, t.z);
      _scale.set(1, 1, 1);
      _mat4.compose(_pos, _quat, _scale);
      beaconInst.setMatrixAt(i, _mat4);

      if (t.frontRow) {
        this.addOBB(t.x, t.z, t.w * 0.5, t.d * 0.5, 0, 12, 12 + t.h);
      }
    }
    towerInstA.instanceMatrix.needsUpdate = true;
    towerInstB.instanceMatrix.needsUpdate = true;
    spireInst.instanceMatrix.needsUpdate = true;
    beaconInst.instanceMatrix.needsUpdate = true;
    city.add(towerInstA, towerInstB, spireInst, beaconInst);

    // Outer boundary barrier OBBs behind the avenue so vehicles cannot escape off the city edges
    this.addOBB(-36, 45, 2.5, 195, 0, 12, 60);
    this.addOBB(36, 45, 2.5, 195, 0, 12, 60);

    // Glowing Cyan, Magenta, Crimson & Amber Neon Signboards + Window Light Strips on Front Towers
    const signBackM = toonMat(0x0c0e16);
    let signIdx = 0;
    for (const t of towers) {
      if (!t.frontRow) continue;
      const inward = t.x < 0 ? 1 : -1;
      const faceX = t.x + inward * (t.w * 0.5 + 0.35);

      // 2 stacked neon signboards per front megastructure
      for (let layer = 0; layer < 2; layer++) {
        const colHex = neonPalette[(signIdx + layer) % neonPalette.length];
        const signMat = new THREE.MeshBasicMaterial({ color: colHex });
        this.neonPulseMats.push({
          mat: signMat,
          baseHex: colHex,
          speed: 2.2 + (signIdx % 5) * 0.65,
          phase: signIdx * 0.9 + layer,
        });

        const vertical = (signIdx + layer) % 2 === 0;
        const sh = vertical ? 11 + rnd() * 8 : 3.4 + rnd() * 1.8;
        const sd = vertical ? 2.8 + rnd() * 1.4 : 9 + rnd() * 6;
        const sy = 19 + layer * 18 + rnd() * 7;
        const sz = t.z + (layer === 0 ? -1 : 1) * (t.d * 0.2);

        const backing = new THREE.Mesh(new THREE.BoxGeometry(0.45, sh + 0.7, sd + 0.7), signBackM);
        backing.position.set(faceX, sy, sz);
        const neonFace = new THREE.Mesh(new THREE.BoxGeometry(0.58, sh, sd), signMat);
        neonFace.position.set(faceX + inward * 0.08, sy, sz);
        city.add(backing, neonFace);
      }
      signIdx++;
    }

    // 4 Elevated Brutalist Skybridges spanning high across the Neon Avenue
    const bridgeZs = [178, 84, -12, -102];
    const bridgeYs = [31, 38, 33, 42];
    for (let i = 0; i < bridgeZs.length; i++) {
      const bz = bridgeZs[i];
      const by = bridgeYs[i];
      const spanMesh = new THREE.Mesh(new THREE.BoxGeometry(74, 4.6, 7.5), bridgeM);
      spanMesh.position.set(0, by, bz);
      addInkOutline(spanMesh, 1.025);
      city.add(spanMesh);

      const trimCol = i % 2 === 0 ? cyanBasicM : magBasicM;
      const underStrip = new THREE.Mesh(new THREE.BoxGeometry(68, 0.35, 1.1), trimCol);
      underStrip.position.set(0, by - 2.35, bz + 3.4);
      const upperStrip = new THREE.Mesh(new THREE.BoxGeometry(68, 0.35, 1.1), amberBasicM);
      upperStrip.position.set(0, by + 2.35, bz - 3.4);
      city.add(underStrip, upperStrip);
    }

    // Sidewalk Holographic Pillar Panels & Street Steam Grates
    const holoCyanM = new THREE.MeshBasicMaterial({
      color: neonCyan,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const holoMagM = new THREE.MeshBasicMaterial({
      color: neonMagenta,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const pillarGeo = new THREE.BoxGeometry(1.1, 6.2, 1.1);
    const holoPanelGeo = new THREE.PlaneGeometry(2.3, 4.6);
    const grateGeo = new THREE.BoxGeometry(2.2, 0.12, 1.6);

    for (let i = 0; i < 6; i++) {
      const pz = lerp(195, -95, i / 5);
      for (const s of [-1, 1]) {
        const px = s * 23.2;
        const pillar = new THREE.Mesh(pillarGeo, towerMidM);
        pillar.position.set(px, 12 + 3.1, pz);
        const panel = new THREE.Mesh(holoPanelGeo, (i + (s > 0 ? 1 : 0)) % 2 === 0 ? holoCyanM : holoMagM);
        panel.position.set(px - s * 1.4, 12 + 3.8, pz);
        panel.rotation.y = Math.PI * 0.5;
        city.add(pillar, panel);
        this.addOBB(px, pz, 0.65, 0.65, 0, 12, 18.4);
      }

      // Steam vent grates along road shoulders
      const gx = (i % 2 === 0 ? -1 : 1) * 16.5;
      const gz = pz - 12;
      const grate = new THREE.Mesh(grateGeo, towerMidM);
      grate.position.set(gx, 12.03, gz);
      city.add(grate);
      this.steamVents.push(new THREE.Vector3(gx, 12.1, gz));
    }

    // Cantilevered Glowing Cyan Neon Overhang & Stolen Speeder Bike Beacon at (0, 12, 130)!
    const shelter = new THREE.Group();
    shelter.position.set(0, 12, 130);
    city.add(shelter);

    // Support pylon set off to West curb (-13.5 m) so center lane (x = 0) is completely clear to blast north!
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(2.4, 6.4, 3.2), towerMidM);
    pylon.position.set(-13.5, 3.2, 0);
    addInkOutline(pylon, 1.03);
    shelter.add(pylon);
    this.addOBB(-13.5, 130, 1.3, 1.7, 0, 12, 18.6);

    const canopy = new THREE.Mesh(new THREE.BoxGeometry(18.5, 0.75, 10.5), bridgeM);
    canopy.position.set(-5.2, 6.1, 0);
    addInkOutline(canopy, 1.025);
    const canopyNeon = new THREE.Mesh(new THREE.BoxGeometry(18.9, 0.32, 10.9), cyanBasicM);
    canopyNeon.position.set(-5.2, 5.65, 0);
    shelter.add(canopy, canopyNeon);

    // Glowing Speeder Pad Ring & Vertical Holo-Beacon over (0, 12, 130)
    this.speederBeaconGroup.position.set(this.speederPos.x, this.speederPos.y, this.speederPos.z);
    this.speederRingMesh = new THREE.Mesh(
      new THREE.RingGeometry(2.4, 3.1, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: neonCyan,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.speederRingMesh.position.y = 0.2;
    const speederBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 1.8, 18, 16, 1, true),
      new THREE.MeshBasicMaterial({
        color: neonCyan,
        transparent: true,
        opacity: 0.18,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    speederBeam.position.y = 9;
    this.speederBeaconGroup.add(this.speederRingMesh, speederBeam);
    city.add(this.speederBeaconGroup);

    // 8 Tactical Cyberpunk Glowing Hazard Street Barricades & Blast Shields (~2.2 m wide x ~1.35 m tall, radius 0.82)
    const barricadeArmorM = toonMat(0x263146, { emissive: 0x081a28, emissiveIntensity: 0.45 });
    const barricadeDarkM = toonMat(0x151b28);
    const crimsonBasicM = new THREE.MeshBasicMaterial({ color: neonCrimson });
    const shieldCyanM = new THREE.MeshBasicMaterial({
      color: neonCyan,
      transparent: true,
      opacity: 0.56,
      side: THREE.DoubleSide,
    });
    const shieldMagM = new THREE.MeshBasicMaterial({
      color: neonMagenta,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
    });

    const buildCyberCoverProp = (variant: number): { group: THREE.Group; name: string; radius: number } => {
      const radius = 0.82;
      const y0 = -radius;
      const g = new THREE.Group();

      if (variant % 2 === 0) {
        // Variant A: Glowing Hazard Street Barricade (~2.24 m wide x 1.35 m tall x 0.72 m deep)
        const foot = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.30, 0.76), barricadeDarkM);
        foot.position.y = y0 + 0.15;
        addInkOutline(foot, 1.035);

        const body = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.92, 0.58), barricadeArmorM);
        body.position.y = y0 + 0.76;
        addInkOutline(body, 1.035);

        const rail = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.15, 0.64), barricadeDarkM);
        rail.position.y = y0 + 1.28;
        addInkOutline(rail, 1.04);

        const stripeA = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.13, 0.62), amberBasicM);
        stripeA.position.y = y0 + 0.96;
        const stripeB = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.09, 0.62), crimsonBasicM);
        stripeB.position.y = y0 + 0.56;

        for (const s of [-1, 1]) {
          const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.22), crimsonBasicM);
          lamp.position.set(s * 0.96, y0 + 1.38, 0);
          g.add(lamp);
        }

        g.add(foot, body, rail, stripeA, stripeB);
        return { group: g, name: 'Neon Hazard Barricade', radius };
      } else {
        // Variant B: Armored Cyber Blast Shield (~2.20 m wide x 1.36 m tall x 0.70 m deep)
        const base = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.88, 0.66), barricadeArmorM);
        base.position.y = y0 + 0.44;
        addInkOutline(base, 1.035);

        for (const s of [-1, 1]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.36, 0.72), barricadeDarkM);
          post.position.set(s * 1.02, y0 + 0.68, 0);
          addInkOutline(post, 1.04);
          g.add(post);
        }

        const visor = new THREE.Mesh(
          new THREE.BoxGeometry(1.82, 0.44, 0.10),
          variant % 4 === 1 ? shieldCyanM : shieldMagM,
        );
        visor.position.y = y0 + 1.12;

        const neonTrim = new THREE.Mesh(
          new THREE.BoxGeometry(1.90, 0.08, 0.70),
          variant % 4 === 1 ? cyanBasicM : magBasicM,
        );
        neonTrim.position.y = y0 + 0.88;

        g.add(base, visor, neonTrim);
        return { group: g, name: 'Cyber Blast Shield', radius };
      }
    };

    const cityCoverSpecs: [number, number, number][] = [
      [-6.8, 204.0, 0.08],
      [7.4, 192.0, -0.10],
      [-8.6, 168.0, 0.12],
      [7.8, 154.0, -0.08],
      [-9.5, 114.0, 0.10],
      [9.2, 62.0, -0.12],
      [-8.8, -18.0, 0.10],
      [8.6, -96.0, -0.08],
    ];
    for (let i = 0; i < cityCoverSpecs.length; i++) {
      const [cx, cz, cyaw] = cityCoverSpecs[i];
      const built = buildCyberCoverProp(i);
      const floorY = this.floorAt(cx, cz, 20) ?? 12;
      this.addForceProp(built.group, cx, floorY + built.radius, cz, built.radius, 1.3, built.name, cyaw);
    }

    // Neon City North Sector Blast Gate at z = -140 (44 m wide clear gateway into the Jungle Canyon!)
    for (const s of [-1, 1]) {
      this.addBox(city, 14, 34, 9, towerMidM, s * 29, 12, -140, 0, { collide: true, outline: true });
      const gateChevron = new THREE.Mesh(new THREE.BoxGeometry(1.2, 24, 9.4), amberBasicM);
      gateChevron.position.set(s * 21.8, 25, -140);
      city.add(gateChevron);
    }
    const gateHeader = new THREE.Mesh(new THREE.BoxGeometry(72, 6.5, 8.5), bridgeM);
    gateHeader.position.set(0, 43, -140);
    addInkOutline(gateHeader, 1.025);
    const gateStrip = new THREE.Mesh(new THREE.BoxGeometry(56, 0.8, 8.9), new THREE.MeshBasicMaterial({ color: neonCrimson }));
    gateStrip.position.set(0, 39.6, -140);
    city.add(gateHeader, gateStrip);
  }

  // ---------------------------------------------------------------------------
  // ACT 3 -- Atmospheric Bioluminescent Alien Jungle Canyon & Republic Landing Pad (z in [-940, -140], y = 12)
  // ---------------------------------------------------------------------------
  private buildAct3JungleCanyonAndPad(rnd: () => number): void {
    const jungle = new THREE.Group();
    this.group.add(jungle);

    const jungleFloorM = toonMat(0x233a34, { emissive: 0x0a1c19, emissiveIntensity: 0.32 });
    const trailMudM = toonMat(0x2d443c, { emissive: 0x0d201c, emissiveIntensity: 0.26 });
    const cliffRockM = toonMat(0x2f453f, { emissive: 0x0b1e1b, emissiveIntensity: 0.28 });
    const barkM = toonMat(0x2b2422);
    const canopyDarkM = toonMat(0x1b5446, { emissive: 0x12846c, emissiveIntensity: 0.68 });
    const frondM = toonMat(0x24725e, { emissive: 0x18a888, emissiveIntensity: 0.82 });
    const canopyUnderGlowM = new THREE.MeshBasicMaterial({
      color: 0x2cffd4,
      transparent: true,
      opacity: 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const vineTendrilGlowM = new THREE.MeshBasicMaterial({
      color: 0x42ffe0,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const bioCyanM = new THREE.MeshBasicMaterial({ color: 0x3cf8ff });
    const bioVioletM = new THREE.MeshBasicMaterial({ color: 0xc864ff });
    const bioSeafoamM = new THREE.MeshBasicMaterial({ color: 0x3effc2 });
    const stemM = toonMat(0x365466, { emissive: 0x164458, emissiveIntensity: 0.55 });

    // Jungle Canyon & Republic Launch Precipice Walkable Floor Deck (x in [-220, 220], z in [-912, -140], flat y = 12)
    // Opens straight out at z = -912 over the wide storm-lit chasm for 100% obstacle-free ARC-170 liftoff!
    const canyonFloor = new THREE.Mesh(new THREE.BoxGeometry(440, 0.5, 772), jungleFloorM);
    canyonFloor.position.set(0, 11.75, -526);
    canyonFloor.receiveShadow = true;
    jungle.add(canyonFloor);
    this.walkables.push(canyonFloor);

    // Winding Speeder Trail Stones following canyonCenterX(z) from z = -142 to -850
    const trailSteps = 56;
    const trailSlabGeo = new THREE.BoxGeometry(20, 0.08, 14.5);
    const trailInst = new THREE.InstancedMesh(trailSlabGeo, trailMudM, trailSteps);
    for (let i = 0; i < trailSteps; i++) {
      const tz = lerp(-144, -848, i / (trailSteps - 1));
      const tx = canyonCenterX(tz);
      const tyaw = canyonTangentYaw(tz);
      _pos.set(tx, 12.02, tz);
      _quat.setFromAxisAngle(_v1.set(0, 1, 0), tyaw);
      _scale.set(1, 1, 1);
      _mat4.compose(_pos, _quat, _scale);
      trailInst.setMatrixAt(i, _mat4);
    }
    trailInst.instanceMatrix.needsUpdate = true;
    jungle.add(trailInst);

    // Warm Glowing Trail Marker Pylons lining both S-curve canyon banks!
    const pylonRows = 30;
    const pylonTotal = pylonRows * 2;
    const pylonPostGeo = new THREE.CylinderGeometry(0.18, 0.30, 2.5, 6);
    const pylonPostM = toonMat(0x3d4c58, { emissive: 0x1c150c, emissiveIntensity: 0.3 });
    this.junglePylonLampMat = new THREE.MeshBasicMaterial({ color: 0xffca62 });
    this.junglePylonHaloMat = new THREE.MeshBasicMaterial({
      color: 0xff9e2c,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pylonPoolM = new THREE.MeshBasicMaterial({
      color: 0xffa838,
      transparent: true,
      opacity: 0.19,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pylonLampGeo = new THREE.BoxGeometry(0.32, 0.92, 0.32);
    const pylonHaloGeo = new THREE.SphereGeometry(0.95, 8, 6);
    const pylonPoolGeo = new THREE.CircleGeometry(2.3, 12).rotateX(-Math.PI / 2);

    const pylonPostInst = new THREE.InstancedMesh(pylonPostGeo, pylonPostM, pylonTotal);
    const pylonLampInst = new THREE.InstancedMesh(pylonLampGeo, this.junglePylonLampMat, pylonTotal);
    const pylonHaloInst = new THREE.InstancedMesh(pylonHaloGeo, this.junglePylonHaloMat, pylonTotal);
    const pylonPoolInst = new THREE.InstancedMesh(pylonPoolGeo, pylonPoolM, pylonTotal);

    for (let i = 0; i < pylonRows; i++) {
      const pz = lerp(-150, -836, i / (pylonRows - 1));
      const cx = canyonCenterX(pz);
      const tyaw = canyonTangentYaw(pz);
      // Perpendicular normal across trail so paired pylons sit cleanly along the curved banks
      const nx = -Math.cos(tyaw);
      const nz = Math.sin(tyaw);
      for (let sIdx = 0; sIdx < 2; sIdx++) {
        const side = sIdx === 0 ? -1 : 1;
        const bankDist = 13.6;
        const px = cx + nx * side * bankDist;
        const pzz = pz + nz * side * bankDist;
        const idx = i * 2 + sIdx;

        _pos.set(px, 12 + 1.25, pzz);
        _quat.setFromAxisAngle(_v1.set(0, 1, 0), tyaw);
        _scale.set(1, 1, 1);
        _mat4.compose(_pos, _quat, _scale);
        pylonPostInst.setMatrixAt(idx, _mat4);

        _pos.set(px, 12 + 2.55, pzz);
        _mat4.compose(_pos, _quat, _scale);
        pylonLampInst.setMatrixAt(idx, _mat4);
        pylonHaloInst.setMatrixAt(idx, _mat4);

        _pos.set(px, 12.05, pzz);
        _quat.identity();
        _mat4.compose(_pos, _quat, _scale);
        pylonPoolInst.setMatrixAt(idx, _mat4);
      }
    }
    pylonPostInst.instanceMatrix.needsUpdate = true;
    pylonLampInst.instanceMatrix.needsUpdate = true;
    pylonHaloInst.instanceMatrix.needsUpdate = true;
    pylonPoolInst.instanceMatrix.needsUpdate = true;
    jungle.add(pylonPostInst, pylonLampInst, pylonHaloInst, pylonPoolInst);

    // Jagged Rock Canyon Walls on Left & Right + Northern Clearing Rim (InstancedMesh + OBBs)
    interface CliffPillar {
      x: number;
      z: number;
      rx: number;
      rz: number;
      h: number;
      yaw: number;
    }
    const cliffs: CliffPillar[] = [];
    const wallRows = 38;
    for (let i = 0; i < wallRows; i++) {
      const wz = lerp(-150, -812, i / (wallRows - 1));
      const cx = canyonCenterX(wz);
      for (const s of [-1, 1]) {
        const wallDist = 42 + (i % 3) * 3.5 + rnd() * 5;
        const rx = 11 + rnd() * 6;
        const rz = 12 + rnd() * 6;
        const h = 38 + rnd() * 38; // 38..76 m tall jagged canyon cliffs
        cliffs.push({
          x: cx + s * wallDist,
          z: wz,
          rx,
          rz,
          h,
          yaw: rnd() * Math.PI,
        });
      }
    }
    // Outer East & West canyon chasm cliff flanks around the Republic Landing Pad clearing:
    // Kept strictly outside |x| >= 114 so the entire wide north departure corridor (|x| < 95 && z < -860 && z > -1360)
    // has ZERO cliff walls, ZERO hills, and ZERO OBBs in front of the ARC-170!
    const flankRows = 9;
    for (let i = 0; i < flankRows; i++) {
      const rz = lerp(-816, -922, i / (flankRows - 1));
      for (const s of [-1, 1]) {
        const rxSize = 12 + rnd() * 4.5;
        const rzSize = 12 + rnd() * 4.5;
        const rx = s * (114 + rnd() * 14);
        cliffs.push({
          x: rx,
          z: rz,
          rx: rxSize,
          rz: rzSize,
          h: 34 + rnd() * 30,
          yaw: rnd() * Math.PI,
        });
      }
    }

    const cliffGeo = new THREE.CylinderGeometry(0.68, 1.05, 1, 7);
    const cliffInst = new THREE.InstancedMesh(cliffGeo, cliffRockM, cliffs.length);
    for (let i = 0; i < cliffs.length; i++) {
      const c = cliffs[i];
      _pos.set(c.x, 12 + c.h * 0.5, c.z);
      _quat.setFromAxisAngle(_v1.set(0, 1, 0), c.yaw);
      _scale.set(c.rx, c.h, c.rz);
      _mat4.compose(_pos, _quat, _scale);
      cliffInst.setMatrixAt(i, _mat4);
      this.addOBB(c.x, c.z, c.rx * 0.78, c.rz * 0.78, 0, 12, 12 + c.h);
    }
    cliffInst.instanceMatrix.needsUpdate = true;
    jungle.add(cliffInst);

    // Towering Moss-Bark Trees, Glowing Cyan/Emerald Canopy Undersides & Hanging Bioluminescent Fronds
    const treeCount = 112;
    const trunkGeo = new THREE.CylinderGeometry(0.55, 1.25, 1, 7);
    const crownGeo = new THREE.ConeGeometry(1, 1, 7);
    const underCrownGeo = new THREE.ConeGeometry(1.06, 0.55, 8, 1, true);
    const frondGeo = new THREE.BoxGeometry(1.8, 0.22, 11.5).translate(0, 0, 5.5);
    const vineGeo = new THREE.PlaneGeometry(0.55, 5.2).translate(0, -2.6, 7.2);

    const trunkInst = new THREE.InstancedMesh(trunkGeo, barkM, treeCount);
    const crownInst = new THREE.InstancedMesh(crownGeo, canopyDarkM, treeCount);
    const underCrownInst = new THREE.InstancedMesh(underCrownGeo, canopyUnderGlowM, treeCount);
    const frondInst = new THREE.InstancedMesh(frondGeo, frondM, treeCount * 2);
    const vineInst = new THREE.InstancedMesh(vineGeo, vineTendrilGlowM, treeCount * 2);

    for (let i = 0; i < treeCount; i++) {
      const tz = lerp(-152, -835, (i + rnd() * 0.8) / treeCount);
      const cx = canyonCenterX(tz);
      const side = i % 2 === 0 ? -1 : 1;
      // Keep central +/-18 m speeder racing corridor completely obstacle-free!
      const lat = 19 + rnd() * 19;
      const tx = cx + side * lat;
      const th = 22 + rnd() * 24;
      const lean = -side * (0.06 + rnd() * 0.12);

      _pos.set(tx, 12 + th * 0.5, tz);
      _euler.set((rnd() - 0.5) * 0.08, rnd() * Math.PI * 2, lean);
      _quat.setFromEuler(_euler);
      _scale.set(0.85 + rnd() * 0.65, th, 0.85 + rnd() * 0.65);
      _mat4.compose(_pos, _quat, _scale);
      trunkInst.setMatrixAt(i, _mat4);

      if (lat < 31) {
        this.addOBB(tx, tz, 1.05, 1.05, 0, 12, 12 + th * 0.7);
      }

      // Layered alien canopy crown + glowing cyan/emerald underside aura shell
      const crownR = 6.5 + rnd() * 4.5;
      const crownH = 8.5 + rnd() * 5.5;
      const crownX = tx - side * th * 0.08;
      const crownY = 12 + th + crownH * 0.22;
      const crownYaw = rnd() * Math.PI * 2;
      _pos.set(crownX, crownY, tz);
      _quat.setFromAxisAngle(_v1.set(0, 1, 0), crownYaw);
      _scale.set(crownR, crownH, crownR);
      _mat4.compose(_pos, _quat, _scale);
      crownInst.setMatrixAt(i, _mat4);

      _pos.set(crownX, crownY - crownH * 0.24, tz);
      _scale.set(crownR * 0.96, crownH * 0.6, crownR * 0.96);
      _mat4.compose(_pos, _quat, _scale);
      underCrownInst.setMatrixAt(i, _mat4);

      // 2 giant overhanging alien fronds + glowing bioluminescent hanging tendrils arching over the trail
      const inwardYaw = side < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      for (let f = 0; f < 2; f++) {
        const fy = 12 + th * (0.56 + f * 0.24);
        const fYaw = inwardYaw + (rnd() - 0.5) * 0.7;
        _pos.set(tx, fy, tz);
        _euler.set(0.28 + f * 0.12, fYaw, 0);
        _quat.setFromEuler(_euler);
        const fScale = 0.85 + rnd() * 0.65;
        _scale.set(fScale, 1, fScale);
        _mat4.compose(_pos, _quat, _scale);
        frondInst.setMatrixAt(i * 2 + f, _mat4);

        _euler.set(0, fYaw, 0);
        _quat.setFromEuler(_euler);
        _scale.set(1, 0.75 + rnd() * 0.6, fScale);
        _mat4.compose(_pos, _quat, _scale);
        vineInst.setMatrixAt(i * 2 + f, _mat4);
      }
    }
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    underCrownInst.instanceMatrix.needsUpdate = true;
    frondInst.instanceMatrix.needsUpdate = true;
    vineInst.instanceMatrix.needsUpdate = true;
    jungle.add(trunkInst, crownInst, underCrownInst, frondInst, vineInst);

    // Bright Glowing Bioluminescent Mushroom Clusters & Spore Light Pools (Cyan, Violet & Emerald Seafoam)
    const clustersPerColor = 32;
    const mushPerCluster = 3;
    const mushPerColor = clustersPerColor * mushPerCluster;
    const capGeo = new THREE.ConeGeometry(1.22, 0.98, 8);
    const stemGeo = new THREE.CylinderGeometry(0.18, 0.32, 1, 6);
    const sporePoolGeo = new THREE.CircleGeometry(3.4, 12).rotateX(-Math.PI / 2);
    const capMats = [bioCyanM, bioVioletM, bioSeafoamM];
    const poolColors = [0x2cf4ff, 0xb858ff, 0x36ffb8];
    const stemInst = new THREE.InstancedMesh(stemGeo, stemM, mushPerColor * 3);

    let mGlobal = 0;
    for (let cIdx = 0; cIdx < 3; cIdx++) {
      const capInst = new THREE.InstancedMesh(capGeo, capMats[cIdx], mushPerColor);
      const poolInst = new THREE.InstancedMesh(
        sporePoolGeo,
        new THREE.MeshBasicMaterial({
          color: poolColors[cIdx],
          transparent: true,
          opacity: 0.24,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
        clustersPerColor,
      );
      let capIdx = 0;
      for (let cl = 0; cl < clustersPerColor; cl++) {
        const baseZ = lerp(-150, -842, (cl + rnd() * 0.85) / clustersPerColor);
        const cx = canyonCenterX(baseZ);
        const side = (cl + cIdx) % 2 === 0 ? -1 : 1;
        const baseX = cx + side * (14.5 + rnd() * 21);
        const groundY = this.floorAt(baseX, baseZ, 30) ?? 12;

        _pos.set(baseX, groundY + 0.05, baseZ);
        _quat.identity();
        _scale.set(0.85 + rnd() * 0.65, 1, 0.85 + rnd() * 0.65);
        _mat4.compose(_pos, _quat, _scale);
        poolInst.setMatrixAt(cl, _mat4);

        for (let m = 0; m < mushPerCluster; m++) {
          const ang = (m / mushPerCluster) * Math.PI * 2 + rnd() * 1.2;
          const rad = m === 0 ? 0.25 : 0.9 + rnd() * 1.45;
          const mx = baseX + Math.cos(ang) * rad;
          const mz = baseZ + Math.sin(ang) * rad;
          const my = this.floorAt(mx, mz, 30) ?? groundY;
          const mh = (m === 0 ? 2.4 : 1.1) + rnd() * 2.5;
          const capScale = 0.72 + mh * 0.44;

          _pos.set(mx, my + mh * 0.5, mz);
          _euler.set((rnd() - 0.5) * 0.22, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.22);
          _quat.setFromEuler(_euler);
          _scale.set(1, mh, 1);
          _mat4.compose(_pos, _quat, _scale);
          stemInst.setMatrixAt(mGlobal++, _mat4);

          _pos.set(mx, my + mh + 0.22 * capScale, mz);
          _scale.set(capScale, capScale * 0.85, capScale);
          _mat4.compose(_pos, _quat, _scale);
          capInst.setMatrixAt(capIdx++, _mat4);
        }
      }
      capInst.instanceMatrix.needsUpdate = true;
      poolInst.instanceMatrix.needsUpdate = true;
      jungle.add(poolInst, capInst);
    }
    stemInst.instanceMatrix.needsUpdate = true;
    jungle.add(stemInst);

    // Floodlit Republic Landing Pad at (0, 12, -880) for the stolen ARC-170 Starfighter!
    const pad = new THREE.Group();
    pad.position.set(this.arc170Pos.x, 12, this.arc170Pos.z);
    jungle.add(pad);

    const durasteelM = toonMat(0x363d48);
    const padTrimM = toonMat(0x232830);
    const repRedM = toonMat(0xa82428);
    const repGoldM = toonMat(0xe0a832);

    const padDisk = new THREE.Mesh(new THREE.CylinderGeometry(27, 29.5, 0.36, 24), durasteelM);
    padDisk.position.y = -0.14;
    padDisk.receiveShadow = true;
    addInkOutline(padDisk, 1.015);
    pad.add(padDisk);

    const outerRing = new THREE.Mesh(new THREE.RingGeometry(22.5, 25.2, 32).rotateX(-Math.PI / 2), repRedM);
    outerRing.position.y = 0.05;
    const innerRing = new THREE.Mesh(new THREE.RingGeometry(10.5, 12.2, 32).rotateX(-Math.PI / 2), repGoldM);
    innerRing.position.y = 0.055;
    pad.add(outerRing, innerRing);

    // 8 Flush Low-Profile Amber Perimeter Deck Lights around the Republic Landing Pad (zero raised posts!)
    const beaconRimGeo = new THREE.CylinderGeometry(0.54, 0.68, 0.16, 8);
    const beaconBulbGeo = new THREE.SphereGeometry(0.36, 10, 8);
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const bx = Math.cos(ang) * 25.8;
      const bz = Math.sin(ang) * 25.8;
      const rim = new THREE.Mesh(beaconRimGeo, padTrimM);
      rim.position.set(bx, 0.08, bz);
      const bMat = new THREE.MeshBasicMaterial({ color: 0xffaa24 });
      this.padBeacons.push(bMat);
      const bulb = new THREE.Mesh(beaconBulbGeo, bMat);
      bulb.position.set(bx, 0.22, bz);
      pad.add(rim, bulb);
    }

    // Flush Republic Chasm Overlook Lip at z = -912 (pad-local z = -32, top flush at y = 12, ZERO OBB!)
    const overlookBeam = new THREE.Mesh(new THREE.BoxGeometry(76, 0.38, 1.8), durasteelM);
    overlookBeam.position.set(0, -0.19, -32);
    addInkOutline(overlookBeam, 1.015);
    const overlookHazard = new THREE.Mesh(new THREE.BoxGeometry(74, 0.08, 0.45), repGoldM);
    overlookHazard.position.set(0, 0.03, -31.35);
    pad.add(overlookBeam, overlookHazard);

    // Glowing Runway Departure Guide Lights stretching straight north from ARC-170 nose (z = -890 -> -1040)
    // leading out over the open chasm toward the stormy sky & orbital fleet (100% intangible, ZERO pillars/OBBs!)
    const runwayStations = 12;
    const guideBarGeo = new THREE.BoxGeometry(2.6, 0.16, 0.95);
    const guideHaloGeo = new THREE.PlaneGeometry(4.4, 2.4).rotateX(-Math.PI / 2);
    const chevronWingGeo = new THREE.BoxGeometry(3.4, 0.08, 0.48);

    for (let i = 0; i < runwayStations; i++) {
      const worldZ = lerp(-890, -1040, i / (runwayStations - 1));
      const localZ = worldZ - this.arc170Pos.z; // -10 .. -160

      const lampMat = new THREE.MeshBasicMaterial({ color: 0x48f2ff, fog: false });
      this.runwayGuideMats.push(lampMat);

      const chevMat = new THREE.MeshBasicMaterial({
        color: i % 3 === 0 ? 0xffd24c : 0x3ef4ff,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      this.runwayChevronMats.push(chevMat);

      // Twin lateral departure guide light bars at x = +/-15.5 m
      for (const s of [-1, 1]) {
        const bar = new THREE.Mesh(guideBarGeo, lampMat);
        bar.position.set(s * 15.5, 0.12, localZ);
        const halo = new THREE.Mesh(guideHaloGeo, chevMat);
        halo.position.set(s * 15.5, 0.08, localZ);
        pad.add(bar, halo);
      }

      // Centerline forward-pointing holographic departure chevron (pointing north toward -Z)
      const chevGroup = new THREE.Group();
      chevGroup.position.set(0, 0.10, localZ);
      const wingL = new THREE.Mesh(chevronWingGeo, chevMat);
      wingL.position.set(-1.35, 0, 0);
      wingL.rotation.y = 0.48;
      const wingR = new THREE.Mesh(chevronWingGeo, chevMat);
      wingR.position.set(1.35, 0, 0);
      wingR.rotation.y = -0.48;
      chevGroup.add(wingL, wingR);
      pad.add(chevGroup);
    }

    // 4 Tall Republic Floodlight Towers positioned strictly on the SOUTHERN approach flanks (world z = -855 & -844 > -860)
    // so ZERO pillars/pylons and ZERO OBBs ever enter the northern departure corridor (|x| < 95 && z < -860)!
    const coneLightMat = new THREE.MeshBasicMaterial({
      color: 0xffe4a8,
      transparent: true,
      opacity: 0.13,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const floodTowerOffsets: [number, number][] = [
      [-28, 25], // world (-28, -855)
      [28, 25],  // world (+28, -855)
      [-39, 36], // world (-39, -844)
      [39, 36],  // world (+39, -844)
    ];
    pad.updateMatrixWorld(true);
    for (const [tx, tz] of floodTowerOffsets) {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.68, 16, 8), padTrimM);
      mast.position.set(tx, 8, tz);
      addInkOutline(mast, 1.03);
      const head = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, 1.1, 1.2),
        new THREE.MeshBasicMaterial({ color: 0xfff0c4 }),
      );
      head.position.set(tx, 16.2, tz);

      // Volumetric floodlight beam cone aimed north onto the ARC-170 pad center
      const beamCone = new THREE.Mesh(
        new THREE.ConeGeometry(11, 36, 14, 1, true).translate(0, -18, 0).rotateX(Math.PI / 2),
        coneLightMat,
      );
      beamCone.position.set(tx, 16.0, tz);

      pad.add(mast, head, beamCone);
      head.lookAt(this.arc170Pos.x, 14.5, this.arc170Pos.z);
      beamCone.lookAt(this.arc170Pos.x, 12.2, this.arc170Pos.z);
      this.addOBB(this.arc170Pos.x + tx, this.arc170Pos.z + tz, 0.85, 0.85, 0, 12, 28.5);
    }

    // Pad floodlight PointLight is mounted permanently at scene root in constructor
    this.padLight.position.set(this.arc170Pos.x, 25, this.arc170Pos.z);

    // 8 Interactive Tactical Republic Cargo Crates & Blast Barriers guarding the ARC-170 (missionForceProps, ZERO OBBs!)
    const crateArmorM = toonMat(0x4b5462);
    const amberLampM = new THREE.MeshBasicMaterial({ color: 0xffb830 });

    const buildRepublicCoverProp = (variant: number): { group: THREE.Group; name: string; radius: number } => {
      const radius = 0.85;
      const y0 = -radius;
      const g = new THREE.Group();

      if (variant % 2 === 0) {
        // Variant A: Heavy Republic Armored Blast Barrier (~2.24 m wide x 1.36 m tall x 0.76 m deep)
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(2.28, 0.32, 0.80), padTrimM);
        plinth.position.y = y0 + 0.16;
        addInkOutline(plinth, 1.035);

        const shieldWall = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.88, 0.64), durasteelM);
        shieldWall.position.y = y0 + 0.76;
        addInkOutline(shieldWall, 1.035);

        const crest = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.18, 0.70), repRedM);
        crest.position.y = y0 + 1.27;
        addInkOutline(crest, 1.04);

        const goldBand = new THREE.Mesh(new THREE.BoxGeometry(2.20, 0.11, 0.68), repGoldM);
        goldBand.position.y = y0 + 0.90;

        for (const s of [-1, 1]) {
          const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.20), amberLampM);
          beacon.position.set(s * 0.92, y0 + 1.38, 0);
          g.add(beacon);
        }

        g.add(plinth, shieldWall, crest, goldBand);
        return { group: g, name: 'Republic Blast Barrier', radius };
      } else {
        // Variant B: Twin Locked Republic Military Cargo Barricade (~2.18 m wide x 1.34 m tall x 0.84 m deep)
        const caseBody = new THREE.Mesh(new THREE.BoxGeometry(2.16, 1.24, 0.82), crateArmorM);
        caseBody.position.y = y0 + 0.67;
        addInkOutline(caseBody, 1.035);

        const lid = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.14, 0.86), padTrimM);
        lid.position.y = y0 + 1.27;
        addInkOutline(lid, 1.04);

        const skid = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.12, 0.86), padTrimM);
        skid.position.y = y0 + 0.06;

        const redSeal = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.18, 0.84), repRedM);
        redSeal.position.y = y0 + 0.86;

        for (const rx of [-0.68, 0, 0.68]) {
          const rib = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.28, 0.87), durasteelM);
          rib.position.set(rx, y0 + 0.67, 0);
          g.add(rib);
        }

        const manifestLed = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.10, 0.88), amberLampM);
        manifestLed.position.set(0, y0 + 1.08, 0);

        g.add(caseBody, lid, skid, redSeal, manifestLed);
        return { group: g, name: 'Republic Cargo Barricade', radius };
      }
    };

    const padCoverSpecs: [number, number, number][] = [
      [-8.5, -836.0, 0.10],
      [8.5, -838.0, -0.10],
      [-13.5, -850.0, 0.18],
      [13.5, -850.0, -0.18],
      [-9.8, -863.0, 0.08],
      [9.8, -864.0, -0.08],
      [-18.5, -875.0, 0.32],
      [18.5, -875.0, -0.32],
    ];
    for (let i = 0; i < padCoverSpecs.length; i++) {
      const [px, pz, pyaw] = padCoverSpecs[i];
      const built = buildRepublicCoverProp(i);
      this.addForceProp(built.group, px, 12 + built.radius, pz, built.radius, 1.45, built.name, pyaw);
    }

    // Pulsing Pad Waypoint Ring over ARC-170
    this.padBeaconGroup.position.set(0, 0.15, 0);
    this.padBeaconRing = new THREE.Mesh(
      new THREE.RingGeometry(8.5, 9.6, 36).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0xffc845,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const padVerticalGlow = new THREE.Mesh(
      new THREE.CylinderGeometry(2.2, 6.5, 42, 18, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xffb838,
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    padVerticalGlow.position.y = 21;
    this.padBeaconGroup.add(this.padBeaconRing, padVerticalGlow);
    pad.add(this.padBeaconGroup);
  }

  // ---------------------------------------------------------------------------
  // ACT 4 & ACT 5 -- Abandoned Ice Moon, Beacon, Aurora, Sanctuary & Jedi Holocron
  // ---------------------------------------------------------------------------
  private buildAct4And5IceMoon(rnd: () => number): void {
    const moon = new THREE.Group();
    moon.position.copy(this.iceMoonPos); // (0, 1180, -1550)
    this.group.add(moon);

    const snowM = toonMat(0xe2f2ff);
    const iceBlueM = toonMat(0x86c4f0);
    const deepGlacierM = toonMat(0x4b7fae);
    const crystalSpireM = toonMat(0xa6e6ff, {
      emissive: 0x164c72,
      emissiveIntensity: 0.45,
    });
    const sanctuaryStoneM = toonMat(0x527496);
    const frostTrimM = toonMat(0xbce8ff);
    const goldFiligreeM = toonMat(0xffcf56, {
      emissive: 0x9a6410,
      emissiveIntensity: 0.65,
    });

    // 1. Flat Snow Landing Plaza at y = 1180 (local y = 0), radius = 190 m -- registered walkable!
    const plateauDisk = new THREE.Mesh(
      new THREE.CylinderGeometry(ICE_MOON_RADIUS, ICE_MOON_RADIUS - 6, 4.0, 40),
      snowM,
    );
    plateauDisk.position.y = -2.0;
    plateauDisk.receiveShadow = true;
    addInkOutline(plateauDisk, 1.012);
    moon.add(plateauDisk);
    this.walkables.push(plateauDisk);

    // Sculpted Crystalline Rocky Ice Moon Underside tapering down into deep space (local y = -4..-135)
    const underGeo = new THREE.ConeGeometry(ICE_MOON_RADIUS - 5, 132, 24, 3);
    underGeo.rotateX(Math.PI); // point craggy apex downward
    underGeo.translate(0, -70, 0);
    const uPos = underGeo.attributes.position;
    for (let i = 0; i < uPos.count; i++) {
      const vx = uPos.getX(i);
      const vy = uPos.getY(i);
      const vz = uPos.getZ(i);
      if (vy < -6) {
        const crag = 0.88 + 0.22 * Math.sin(vx * 0.045 + vy * 0.06) * Math.cos(vz * 0.048);
        uPos.setXYZ(i, vx * crag, vy, vz * crag);
      }
    }
    underGeo.computeVertexNormals();
    const moonUnder = new THREE.Mesh(underGeo, deepGlacierM);
    addInkOutline(moonUnder, 1.018);
    moon.add(moonUnder);

    // Frosted Ancient Jedi Starfighter Landing Plaza Ring etched at (0, 1180.06, -1550)
    const landingRingOuter = new THREE.Mesh(
      new THREE.RingGeometry(24, 27, 36).rotateX(-Math.PI / 2),
      iceBlueM,
    );
    landingRingOuter.position.y = 0.06;
    const landingRingInner = new THREE.Mesh(
      new THREE.RingGeometry(11, 12.6, 32).rotateX(-Math.PI / 2),
      frostTrimM,
    );
    landingRingInner.position.y = 0.07;
    // Frosted pathway leading north from landing plaza (z = 0) to Sanctuary Temple (z = -68)
    const frostPath = new THREE.Mesh(new THREE.BoxGeometry(11, 0.08, 48), iceBlueM);
    frostPath.position.set(0, 0.04, -42);
    moon.add(landingRingOuter, landingRingInner, frostPath);

    // 2. Jagged Crystalline Glacier Spires crowning the Ice Moon rim (leaving southern flight approach wide open!)
    const spireCount = 30;
    const glacierGeo = new THREE.ConeGeometry(1, 1, 6).translate(0, 0.5, 0);
    const glacierInst = new THREE.InstancedMesh(glacierGeo, crystalSpireM, spireCount);
    let placedSpires = 0;
    for (let i = 0; i < spireCount + 12 && placedSpires < spireCount; i++) {
      const ang = (i / (spireCount + 6)) * Math.PI * 2;
      const rad = 148 + rnd() * 34;
      const sx = Math.cos(ang) * rad;
      const sz = Math.sin(ang) * rad;
      // Keep southern starfighter approach corridor (sz > 70, |sx| < 88) completely clear!
      if (sz > 65 && Math.abs(sx) < 88) continue;

      const sh = 20 + rnd() * 38;
      const sr = 6.5 + rnd() * 6.5;
      _pos.set(sx, -0.5, sz);
      _euler.set((rnd() - 0.5) * 0.22, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.22);
      _quat.setFromEuler(_euler);
      _scale.set(sr, sh, sr * (0.75 + rnd() * 0.45));
      _mat4.compose(_pos, _quat, _scale);
      glacierInst.setMatrixAt(placedSpires++, _mat4);

      this.addOBB(
        this.iceMoonPos.x + sx,
        this.iceMoonPos.z + sz,
        sr * 0.65,
        sr * 0.65,
        0,
        this.iceMoonPos.y,
        this.iceMoonPos.y + sh,
      );
    }
    glacierInst.count = placedSpires;
    glacierInst.instanceMatrix.needsUpdate = true;
    moon.add(glacierInst);

    // 3. Bright Pulsing 3D Beacon Beam so the Ice Moon is unmistakable across the entire Space Battle!
    this.moonBeaconGroup.position.set(0, 0.2, 0);
    this.moonBeamOuterMat = new THREE.MeshBasicMaterial({
      color: 0x38e8ff,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.moonBeamCoreMat = new THREE.MeshBasicMaterial({
      color: 0xdffbff,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const outerBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(4.5, 16, 440, 20, 1, true).translate(0, 220, 0),
      this.moonBeamOuterMat,
    );
    outerBeam.frustumCulled = false;
    const coreBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.6, 4.2, 440, 14, 1, true).translate(0, 220, 0),
      this.moonBeamCoreMat,
    );
    coreBeam.frustumCulled = false;
    this.moonBeaconGroup.add(outerBeam, coreBeam);

    const pulseRingGeo = new THREE.RingGeometry(11, 14.5, 32).rotateX(-Math.PI / 2);
    for (let i = 0; i < 3; i++) {
      const rMat = new THREE.MeshBasicMaterial({
        color: 0x70f4ff,
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      const rMesh = new THREE.Mesh(pulseRingGeo, rMat);
      rMesh.frustumCulled = false;
      this.moonBeaconGroup.add(rMesh);
      this.moonPulseRings.push(rMesh);
    }
    moon.add(this.moonBeaconGroup);

    // 4. Glowing Emerald-Cyan Aurora Ribbons Overhead
    const auroraConfigs: [number, number, number, number, number][] = [
      [0, 128, -35, 340, 0.0],
      [-45, 152, -95, 300, 2.1],
      [50, 142, 30, 280, 4.2],
    ];
    const cEmerald = new THREE.Color(0x28ffa2);
    const cCyan = new THREE.Color(0x36e6ff);
    const cViolet = new THREE.Color(0x8858ff);

    for (const [ax, ay, az, width, phase] of auroraConfigs) {
      const segX = 36;
      const segY = 4;
      const geo = new THREE.PlaneGeometry(width, 44, segX, segY);
      const pos = geo.attributes.position;
      const cols = new Float32Array(pos.count * 3);
      const baseX = new Float32Array(pos.count);
      const baseY = new Float32Array(pos.count);
      const baseZ = new Float32Array(pos.count);

      for (let i = 0; i < pos.count; i++) {
        const px = pos.getX(i);
        const py = pos.getY(i);
        const u = (px / width) + 0.5; // 0..1 along ribbon length
        const v = (py / 44) + 0.5;    // 0..1 bottom..top
        const curveZ = Math.sin(u * Math.PI * 2.2 + phase) * 26;
        pos.setZ(i, curveZ);
        baseX[i] = px;
        baseY[i] = py;
        baseZ[i] = curveZ;

        // Edge fade + vertical emerald -> cyan -> violet aurora gradient
        const edgeFade = Math.sin(clamp(u, 0, 1) * Math.PI) * Math.sin(clamp(v, 0, 1) * Math.PI);
        _cA.copy(cEmerald).lerp(cCyan, clamp(v * 1.3, 0, 1)).lerp(cViolet, smoothstep(0.55, 1.0, v));
        cols[i * 3] = _cA.r * edgeFade;
        cols[i * 3 + 1] = _cA.g * edgeFade;
        cols[i * 3 + 2] = _cA.b * edgeFade;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));

      const mat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.52,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      const ribbon = new THREE.Mesh(geo, mat);
      ribbon.position.set(ax, ay, az);
      ribbon.rotation.y = 0.18 * (phase - 2);
      ribbon.frustumCulled = false;
      moon.add(ribbon);

      this.auroras.push({ mesh: ribbon, baseX, baseY, baseZ, phase, amp: 11 });
    }

    // 5. Ancient Snow-Dusted Jedi Sanctuary Temple at world (0, 1180, -1620..-1645) -> moon-local (0, 0, -70..-95)
    const sanct = new THREE.Group();
    sanct.position.set(0, 0, -78); // world z = -1628
    moon.add(sanct);

    // Stepped frosted blue-stone dais (world z in [-1645, -1613], y = 1180.45)
    const dais = new THREE.Mesh(new THREE.BoxGeometry(26, 0.45, 30), sanctuaryStoneM);
    dais.position.set(0, 0.225, -1);
    dais.receiveShadow = true;
    addInkOutline(dais, 1.02);
    sanct.add(dais);
    this.walkables.push(dais);

    // Front approach steps (world z = -1613..-1616)
    const frontStep = new THREE.Mesh(new THREE.BoxGeometry(14, 0.24, 3.2), frostTrimM);
    frontStep.position.set(0, 0.12, 14.8);
    sanct.add(frontStep);
    this.walkables.push(frontStep);

    // Twin Icy Obelisks flanking the Sanctuary entrance at world (+/-11, 1180, -1611)
    for (const s of [-1, 1]) {
      const obelisk = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.45, 14.5, 4), crystalSpireM);
      obelisk.position.set(s * 11, 7.25, 17);
      obelisk.rotation.y = Math.PI * 0.25;
      addInkOutline(obelisk, 1.03);
      const runeStrip = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 9.5, 0.32),
        new THREE.MeshBasicMaterial({ color: 0x62f4ff }),
      );
      runeStrip.position.set(s * 11, 6.8, 18.1);
      sanct.add(obelisk, runeStrip);
      this.addOBB(this.iceMoonPos.x + s * 11, -1611, 1.35, 1.35, 0, 1180, 1195);
    }

    // Frosted Blue-Stone Archway Portal at world z = -1618 (local z = +10) -- 10 m wide clear doorway!
    for (const s of [-1, 1]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(3.2, 10.5, 3.2), sanctuaryStoneM);
      pier.position.set(s * 6.8, 5.7, 10);
      addInkOutline(pier, 1.03);
      sanct.add(pier);
      this.addOBB(this.iceMoonPos.x + s * 6.8, -1618, 1.65, 1.65, 0, 1180, 1191);

      // Sanctuary side walls (world z = -1620..-1644)
      const sideWall = new THREE.Mesh(new THREE.BoxGeometry(2.2, 9.8, 24), sanctuaryStoneM);
      sideWall.position.set(s * 11.2, 5.35, -3);
      addInkOutline(sideWall, 1.025);
      sanct.add(sideWall);
      this.addOBB(this.iceMoonPos.x + s * 11.2, -1631, 1.15, 12.2, 0, 1180, 1190.5);
    }
    // Back sanctuary apse wall at world z = -1643.5 (local z = -15.5)
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(24.6, 10.2, 2.4), sanctuaryStoneM);
    backWall.position.set(0, 5.55, -15.2);
    addInkOutline(backWall, 1.025);
    sanct.add(backWall);
    this.addOBB(this.iceMoonPos.x, -1643.2, 12.4, 1.25, 0, 1180, 1191);

    // Snow-dusted gabled Sanctuary roof + Jedi crest pediment over archway
    const archHeader = new THREE.Mesh(new THREE.BoxGeometry(17.5, 2.4, 3.6), frostTrimM);
    archHeader.position.set(0, 11.6, 10);
    addInkOutline(archHeader, 1.03);
    const roofMain = new THREE.Mesh(new THREE.BoxGeometry(25.2, 1.6, 28), sanctuaryStoneM);
    roofMain.position.set(0, 11.0, -2.5);
    const snowCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.8, 13.5, 4.4, 4).rotateY(Math.PI * 0.25),
      snowM,
    );
    snowCap.scale.set(1, 1, 1.45);
    snowCap.position.set(0, 13.8, -2.5);
    addInkOutline(snowCap, 1.025);
    sanct.add(archHeader, roofMain, snowCap);

    // Warm Golden Lantern Glow spilling through the Sanctuary doorway!
    const lanternMat = new THREE.MeshBasicMaterial({ color: 0xffd470 });
    for (const s of [-1, 1]) {
      const lanternFrame = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.34, 1.15, 6), goldFiligreeM);
      lanternFrame.position.set(s * 4.6, 6.4, 11.2);
      const lanternCore = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), lanternMat);
      lanternCore.position.set(s * 4.6, 6.4, 11.2);
      sanct.add(lanternFrame, lanternCore);
    }
    this.sanctuaryLight.position.set(this.iceMoonPos.x, this.iceMoonPos.y + 6.5, this.iceMoonPos.z - 75.5);

    // Warm golden additive floor light spill across the frosted threshold
    const goldenSpill = new THREE.Mesh(
      new THREE.PlaneGeometry(9.5, 18).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0xffc85a,
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    goldenSpill.position.set(0, 0.49, 7.5);
    sanct.add(goldenSpill);

    // Carved Jedi Holocron Altar Pedestal at world (0, 1180.45, -1635) -> sanct-local (0, 0.45, -7)
    const altar = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 1.08, 1.05, 8), sanctuaryStoneM);
    altar.position.set(0, 0.96, -7);
    addInkOutline(altar, 1.04);
    const altarCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.78, 0.2, 8), goldFiligreeM);
    altarCrown.position.set(0, 1.52, -7);
    sanct.add(altar, altarCrown);
    // Compact OBB (radius ~0.72 m) so Jedi can walk effortlessly inside 3.2 m of holocronPos!
    this.addOBB(this.holocronPos.x, this.holocronPos.z, 0.72, 0.72, 0, 1180, 1181.65);

    // 6. Levitating Rotating Glowing Blue-Gold Jedi Holocron at (0, 1181.6..1182.2, -1635)!
    this.holocronGroup.position.set(this.holocronPos.x, this.holocronPos.y + 0.35, this.holocronPos.z);
    this.group.add(this.holocronGroup);

    const crystalMat = new THREE.MeshBasicMaterial({
      color: 0x3ef0ff,
      transparent: true,
      opacity: 0.88,
    });
    this.holocronCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.44, 0), crystalMat);
    const innerSpark = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.22, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    this.holocronCore.add(innerSpark);
    this.holocronGroup.add(this.holocronCore);

    // Cubic Golden Filigree Frame (12 edges + 8 corner finials)
    this.holocronFrame = new THREE.Group();
    const hs = 0.42;
    const barGeo = new THREE.BoxGeometry(0.065, 0.065, hs * 2 + 0.065);
    const edgeOffsets: [number, number, number, number, number][] = [
      // 4 Z-aligned edges
      [-hs, -hs, 0, 0, 0],
      [hs, -hs, 0, 0, 0],
      [-hs, hs, 0, 0, 0],
      [hs, hs, 0, 0, 0],
      // 4 X-aligned edges
      [0, -hs, -hs, 0, Math.PI * 0.5],
      [0, -hs, hs, 0, Math.PI * 0.5],
      [0, hs, -hs, 0, Math.PI * 0.5],
      [0, hs, hs, 0, Math.PI * 0.5],
      // 4 Y-aligned edges
      [-hs, 0, -hs, Math.PI * 0.5, 0],
      [hs, 0, -hs, Math.PI * 0.5, 0],
      [-hs, 0, hs, Math.PI * 0.5, 0],
      [hs, 0, hs, Math.PI * 0.5, 0],
    ];
    for (const [ex, ey, ez, rx, ry] of edgeOffsets) {
      const bar = new THREE.Mesh(barGeo, goldFiligreeM);
      bar.position.set(ex, ey, ez);
      bar.rotation.set(rx, ry, 0);
      this.holocronFrame.add(bar);
    }
    const cornerGeo = new THREE.OctahedronGeometry(0.085, 0);
    for (const sx of [-hs, hs]) {
      for (const sy of [-hs, hs]) {
        for (const sz of [-hs, hs]) {
          const fin = new THREE.Mesh(cornerGeo, goldFiligreeM);
          fin.position.set(sx, sy, sz);
          this.holocronFrame.add(fin);
        }
      }
    }
    this.holocronGroup.add(this.holocronFrame);

    // Orbiting golden Force filigree rings + pulsing cyan Force halo
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffdc6a });
    this.holocronRingA = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.022, 8, 32), ringMat);
    this.holocronRingB = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.018, 8, 32), ringMat);
    this.holocronHaloMat = new THREE.MeshBasicMaterial({
      color: 0x3cf2ff,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const haloSphere = new THREE.Mesh(new THREE.SphereGeometry(1.12, 16, 12), this.holocronHaloMat);
    this.holocronGroup.add(this.holocronRingA, this.holocronRingB, haloSphere);

    // Expanding golden-cyan 3D Force shockwave ring triggered upon claiming the Holocron
    this.claimShockMat = new THREE.MeshBasicMaterial({
      color: 0x70f6ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.claimShockRing = new THREE.Mesh(
      new THREE.RingGeometry(0.72, 1.0, 40).rotateX(-Math.PI / 2),
      this.claimShockMat,
    );
    this.claimShockRing.visible = false;
    this.group.add(this.claimShockRing);
  }
}
