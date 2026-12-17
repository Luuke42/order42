import * as THREE from 'three';
import type { Game } from '../game';
import { clamp, distPointSeg3, lerp, mulberry32, smoothstep } from '../core/math';
import { PAD } from '../core/input';
import type { MusicTrack } from '../core/audio';
import { loadSaberConfig, saveSaberConfig } from '../core/saberConfig';
import { cloneFotgModel, buildFotgFighterMesh } from '../entities/fotgModels';
import { buildRogueLiteFighterMesh } from '../entities/shipMeshes';
import { loadMaceWinduSource, MaceWinduSkin } from '../entities/maceWindu';
import { buildStaticHangarCloneGuard, loadCloneTrooperSource } from '../entities/cloneTrooper';
import { createTythonPlanet, type TythonPlanetHandle } from '../fx/celestialBodies';
import { GlowingBolt } from '../fx/lightning';
import { StarClusterMaelstrom } from '../fx/starClusterMaelstrom';
import { openDialogue, isDialogueOpen, type DialogueTree } from '../ui/dialogue';
import type { ForceProp } from '../world/builders';
import type { OBB } from '../world/physics';
import type { Bolt } from '../fx/bolts';
import { Ship, type LockableTarget } from '../vehicles/ship';
import { TythonWorld, isPosOnAshlaMoon, tythonFloorAt, tythonHeight, type TythonProgressState } from './tythonWorld';

export interface CampaignCheckpoint {
  cp: number; // 0..11 (0..1 Act I, 2..4 Act II, 5..9 Act III Tython, 10..11 Act IV Monolith Finale)
  act: number; // 1..4
  stageTag: string;
  label: string;
  elapsed: number;
  purifiedWhite: boolean;
  tython?: TythonProgressState;
}

export interface CampaignCompletionSummary {
  elapsed: number;
  rebelBaseTier: number;
  shipsUnlocked: number;
  townsLiberated: number;
  ending: 'light' | 'dark' | 'passive';
  podraceDone: boolean;
}

export interface CampaignObjective {
  act: number;
  stageTag: string;
  title: string;
  detail: string;
  progressLabel?: string;
  progressPct?: number; // 0..100
  waypoint: THREE.Vector3 | null;
  waypointLabel?: string;
  completed: boolean;
}

interface CheckpointDef {
  readonly cp: number;
  readonly act: number;
  readonly stageTag: string;
  readonly label: string;
}

const STORAGE_KEY = 'escape_order42_campaign_v1';

const CHECKPOINT_DEFS: readonly CheckpointDef[] = [
  { cp: 0, act: 1, stageTag: 'ACT I-A', label: 'Act I-A: Coruscant Depths (Level 1313)' },
  { cp: 1, act: 1, stageTag: 'ACT I-B', label: 'Act I-B: Abyss Foundry & Landing Bay' },
  { cp: 2, act: 2, stageTag: 'ACT II-A', label: 'Act II-A: Orbital Star Destroyer Ambush' },
  { cp: 3, act: 2, stageTag: 'ACT II-B', label: 'Act II-B: Ice Moon Sith Shrine' },
  { cp: 4, act: 2, stageTag: 'ACT II-C', label: 'Act II-C: Hyperspace Ring & Star Cluster' },
  { cp: 5, act: 3, stageTag: 'ACT III-A', label: 'Act III-A: Planet Tython - Cliffside Sanctuary' },
  { cp: 6, act: 3, stageTag: 'ACT III-B', label: 'Act III-B: Tython - Rebel Base & Temples' },
  { cp: 7, act: 3, stageTag: 'ACT III-C', label: 'Act III-C: Tython - Whills Sanctuary & Western Storm' },
  { cp: 8, act: 3, stageTag: 'ACT III-D', label: 'Act III-D: Tython Cliffs - Imperial AT-AT Boss' },
  { cp: 9, act: 3, stageTag: 'ACT III COMPLETE', label: 'Act III Complete - Ascend to the Tython Monolith' },
  { cp: 10, act: 4, stageTag: 'ACT IV', label: 'ACT IV: Tython Summit - The Shadow Master' },
  { cp: 11, act: 4, stageTag: 'COMPLETE', label: 'CAMPAIGN COMPLETE: Master of the Whills' },
];

type CampaignPhase =
  | 'act1_intro_cutscene'
  | 'act1_push_tutorial'
  | 'act1_grab_and_gaps'
  | 'act1_landing_bay'
  | 'act1_shaft_ascent'
  | 'act2_isd_cutscene'
  | 'act2_isd_battle'
  | 'act2_isd_destruction'
  | 'act2_icemoon_approach'
  | 'act2_icemoon_shrine'
  | 'act2_icemoon_takeoff'
  | 'act2_ring_approach'
  | 'act2_ring_lockin'
  | 'act2_red_hyperspace'
  | 'act2_star_cluster'
  | 'act2_finale_cutscene'
  | 'act3_tython'
  | 'complete';

interface IsdSubsystem {
  id: string;
  name: string;
  localOffset: THREE.Vector3;
  worldPos: THREE.Vector3;
  radius: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  mesh: THREE.Group;
  ringMesh: THREE.Mesh;
  smokeAcc: number;
}

interface CampaignTie {
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  fwd: THREE.Vector3;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnT: number;
  fireCD: number;
  orbitAngle: number;
  orbitRadius: number;
  orbitHeight: number;
}

interface TrafficStream {
  mesh: THREE.Mesh;
  speed: number;
  minZ: number;
  maxZ: number;
}

interface NebulaCloud {
  sprite: THREE.Sprite;
  basePos: THREE.Vector3;
  phase: number;
  amp: number;
  rotSpd: number;
}

interface ClusterAsteroid {
  mesh: THREE.Mesh;
  rotSpd: THREE.Vector3;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);
const _colA = new THREE.Color();
const _colB = new THREE.Color();
const _colRed = new THREE.Color(0xff1c24);
const _colPink = new THREE.Color(0xff9cc4);
const _colWhite = new THREE.Color(0xeef8ff);

// Act I Coruscant Depths coordinates
const ACT1_FLOOR_Y = 24;
const ACT1_START = new THREE.Vector3(0, ACT1_FLOOR_Y, 166);
const ACT1_BARRICADE_Z = 122;
const ACT1_BRIDGE_SOUTH_Z = 52;
const ACT1_BRIDGE_NORTH_Z = 28;
const ACT1_CAPTAIN_POS = new THREE.Vector3(0, ACT1_FLOOR_Y, -54);
const ACT1_BAY_DOOR_Z = -66;
const ACT1_SHIP_PAD = new THREE.Vector3(0, ACT1_FLOOR_Y, -108);

// Act II Space & Star Destroyer coordinates
const SPACE_Y = 1450;
const ISD_POS = new THREE.Vector3(0, SPACE_Y + 26, -1520);
const ISD_PLAYER_START = new THREE.Vector3(0, SPACE_Y, -940);

// Act II-B Spherical 3D Ice Moon coordinates
const ICE_MOON_CENTER = new THREE.Vector3(0, SPACE_Y, -3400);
const ICE_MOON_RADIUS = 155;
const ICE_PAD_POS = new THREE.Vector3(0, SPACE_Y + ICE_MOON_RADIUS, -3372);
const ICE_SHRINE_POS = new THREE.Vector3(0, SPACE_Y + ICE_MOON_RADIUS - 1.2, -3420);

// Act II-C Orbital Hyperspace Ring & Star Cluster Nebula coordinates
const RING_POS = new THREE.Vector3(0, SPACE_Y + 415, -3520);
const CLUSTER_START = new THREE.Vector3(0, SPACE_Y, -5860);
const TYTHON_POS = new THREE.Vector3(0, SPACE_Y + 45, -8360);
/** Star-cluster key light direction (toward the sun) for the procedural Tython planet & moons. */
const CLUSTER_SUN_DIR = new THREE.Vector3(0.55, 0.32, 0.77).normalize();

const CLUSTER_WAYPOINTS: readonly THREE.Vector3[] = [
  new THREE.Vector3(0, SPACE_Y + 18, -6160),
  new THREE.Vector3(145, SPACE_Y + 52, -6440),
  new THREE.Vector3(-120, SPACE_Y - 15, -6740),
  new THREE.Vector3(110, SPACE_Y + 44, -7040),
  new THREE.Vector3(-85, SPACE_Y + 12, -7330),
  new THREE.Vector3(0, SPACE_Y + 25, -7620),
];

const ACT1_RAIN_COUNT = 420;
const ACT2_SNOW_COUNT = 280;

function makeSoftGlowTex(innerRgba: string, midRgba: string, outerRgba: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  g.addColorStop(0, innerRgba);
  g.addColorStop(0.45, midRgba);
  g.addColorStop(1, outerRgba);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Story Campaign Engine: "Escape the Order" - Acts I & II
 * - Playable Mace Windu (mace_windu.glb) with missing right forearm stump wrap
 * - Act I: Coruscant Depths (Level 1313) Force-Only Tutorial + Moral Dialogue + Purple Eta-2 Launch
 * - Act II-A: In-Engine Imperial Star Destroyer Hyperspace Emergence & 5-Subsystem Destruction Cutscene
 * - Act II-B: True Round 3D Spherical Ice Moon + Red-to-White Sith Saber Purification + Shadow Master Tease
 * - Act II-C: Orbital Hyperspace Docking Ring -> Crimson Red Hyperspace Tunnel -> Kevin-Kiner Star Cluster -> Tython Rim
 */
export class EscapeOrderCampaign {
  readonly worldGroup = new THREE.Group();
  active = false;
  freeRoamMode = false;
  completed = false;
  elapsed = 0;
  onComplete?: () => void;
  onCutsceneBannerChange?: (open: boolean, speaker: string, line: string, hint: string) => void;

  private built = false;
  private phase: CampaignPhase = 'act1_intro_cutscene';
  private phaseT = 0;
  private currentCp = 0;
  private purifiedWhite = false;
  private cutsceneSkipArmed = false;

  // Constant-count persistent campaign lights mounted ONCE on game.scene (intensity=0 when inactive)
  private fxLightA: THREE.PointLight;
  private fxLightB: THREE.PointLight;

  // Playable Mace Windu skin & Purple Eta-2 ship
  private maceSkin: MaceWinduSkin | null = null;
  private maceEta2: Ship | null = null;

  // Sub-groups for clean theater visibility swapping
  private act1Group = new THREE.Group();
  private spaceBackdropGroup = new THREE.Group();
  private isdGroup = new THREE.Group();
  private iceMoonGroup = new THREE.Group();
  private ringGroup = new THREE.Group();
  private clusterGroup = new THREE.Group();
  private tythonWorld: TythonWorld;
  private pendingTythonProgress: TythonProgressState | null = null;

  // Physics & ForceProps
  private act1Obbs: OBB[] = [];
  private barricadeObb!: OBB;
  private bayDoorObb!: OBB;
  private act1Walkables: THREE.Mesh[] = [];
  private campaignForceProps: ForceProp[] = [];
  private savedMeridianForceProps: ForceProp[] | null = null;
  private savedSceneBeforeRender: THREE.Scene['onBeforeRender'] | null = null;

  // Act I interactive setpieces
  private barricadeGroup = new THREE.Group();
  private barricadeBroken = false;
  private barricadePieces: { mesh: THREE.Mesh; vel: THREE.Vector3; rot: THREE.Vector3; home: THREE.Vector3 }[] = [];
  private bridgeGroup = new THREE.Group();
  private bridgeProgress = 0; // 0 = retracted, 1 = extended
  private bridgeBeam!: GlowingBolt;
  private bridgeBeamPts = new Float32Array(11 * 3);
  private conduitBolts: { bolt: GlowingBolt; pts: Float32Array; a: THREE.Vector3; b: THREE.Vector3 }[] = [];
  private captainGroup = new THREE.Group();
  private captainFallback = new THREE.Group();
  private captainSkinPromise: Promise<void> | null = null;
  private captainDialogueDone = false;
  private bayDoorLeft!: THREE.Mesh;
  private bayDoorRight!: THREE.Mesh;
  private bayDoorOpen = 0;
  private trafficStreams: TrafficStream[] = [];
  private act1Rain!: THREE.LineSegments;
  private act1RainOffsets = new Float32Array(ACT1_RAIN_COUNT * 3);
  private padBeaconRing!: THREE.Mesh;

  // Act II-A Star Destroyer & TIE Interceptors
  private isdHullMesh!: THREE.Object3D;
  private isdSubsystems: IsdSubsystem[] = [];
  private isdFlashRing!: THREE.Mesh;
  private isdShockRing!: THREE.Mesh;
  private isdFireTimer = 0;
  private isdDestructStage = 0;
  private isdDestructExplTimer = 0;
  private ties: CampaignTie[] = [];
  private shipRespawnT = 0;

  // Act II-B Spherical Ice Moon & Sith Saber Purification Shrine
  private iceMoonMesh!: THREE.Mesh;
  private iceAuroras: THREE.Mesh[] = [];
  private iceBeaconRing!: THREE.Mesh;
  private iceSnow!: THREE.Points;
  private iceSnowOffsets = new Float32Array(ACT2_SNOW_COUNT * 3);
  private shrineSaberGroup = new THREE.Group();
  private shrineBladeInner!: THREE.Mesh;
  private shrineBladeOuter!: THREE.Mesh;
  private shrineRingA!: THREE.Mesh;
  private shrineRingB!: THREE.Mesh;
  private purifyProgress = 0;
  private purifyDialogDone = false;
  private purifySmokeAcc = 0;
  private shadowSilhouette = new THREE.Group();
  private shadowGlowMat!: THREE.MeshBasicMaterial;

  // Act II-C Orbital Hyperspace Ring & Star Cluster Nebula
  private ringSpinner = new THREE.Group();
  private ringEmitterMats: THREE.MeshBasicMaterial[] = [];
  private ringBeaconMat!: THREE.MeshBasicMaterial;
  private redJumpSwapped = false;
  private nebulaClouds: NebulaCloud[] = [];
  private clusterAsteroids: ClusterAsteroid[] = [];
  private clusterWaypoints: { group: THREE.Group; ring: THREE.Mesh; mat: THREE.MeshBasicMaterial; pos: THREE.Vector3 }[] = [];
  private clusterWpIdx = 0;
  private clusterWisps: { bolt: GlowingBolt; pts: Float32Array; a: THREE.Vector3; b: THREE.Vector3; timer: number }[] = [];
  private tythonGroup = new THREE.Group();
  private tythonRing!: THREE.Mesh;
  // v0.22.8 Rebels-style swirling maelstrom funnel wrapped around the Star Cluster corridor
  private maelstrom: StarClusterMaelstrom | null = null;
  private tythonPlanet: TythonPlanetHandle | null = null;

  private rnd = mulberry32(420808);
  private act1TrooperSpawns: THREE.Vector3[] = [
    new THREE.Vector3(-4.2, ACT1_FLOOR_Y, 108),
    new THREE.Vector3(4.5, ACT1_FLOOR_Y, 102),
    new THREE.Vector3(-3.8, ACT1_FLOOR_Y, 86),
    new THREE.Vector3(4.0, ACT1_FLOOR_Y, 80),
  ];

  constructor(private game: Game) {
    this.worldGroup.name = 'escape-order-campaign';
    this.worldGroup.visible = false;
    this.game.scene.add(this.worldGroup);

    // Borrow persistent pooled mission lights from Game (Rule 1 compliant -> drastically lower NUM_POINT_LIGHTS globally)
    this.fxLightA = this.game.borrowPointLight(0);
    this.fxLightB = this.game.borrowPointLight(1);

    // Act III & IV Explorable Planet Tython + Monolith Finale (reuses fxLightA & fxLightB -> zero added scene lights!)
    this.tythonWorld = new TythonWorld(this.game, this.fxLightA, this.fxLightB);
    this.tythonWorld.onMilestoneSaved = (cp, toastMsg) => {
      if (!this.freeRoamMode) this.saveCheckpoint(cp, false);
      this.game.hud?.toast(toastMsg, '#90f4ff');
    };
    this.tythonWorld.onAtAtDefeated = () => {
      if (!this.freeRoamMode) this.saveCheckpoint(9, true);
      else this.game.hud?.toast('Imperial AT-AT Toppled on the Western Cliffs!', '#90f4ff');
    };
    this.tythonWorld.onCutsceneBannerChange = (open, speaker, line, hint) => {
      this.onCutsceneBannerChange?.(open, speaker, line, hint);
    };
    this.tythonWorld.onAct4Complete = (_ending) => {
      this.completed = true;
      this.saveCheckpoint(11, false);
      this.onComplete?.();
    };
  }

  getCompletionSummary(): CampaignCompletionSummary {
    const tier = this.tythonWorld.getRebelBaseTier();
    const towns = this.tythonWorld.progress.townsLiberated.filter(Boolean).length;
    return {
      elapsed: this.elapsed,
      rebelBaseTier: tier,
      shipsUnlocked: Math.min(8, tier + 1),
      townsLiberated: towns,
      ending: this.tythonWorld.progress.act4Ending ?? 'light',
      podraceDone: this.tythonWorld.progress.podraceDone,
    };
  }

  // ---------------------------------------------------------------------------
  // Static Checkpoint Persistence (`escape_order42_campaign_v1`)
  // ---------------------------------------------------------------------------
  static getSavedCheckpoint(): CampaignCheckpoint | null {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const p = JSON.parse(raw) as Partial<CampaignCheckpoint> | null;
      if (!p || typeof p.cp !== 'number' || !Number.isFinite(p.cp)) return null;
      const cp = clamp(Math.floor(p.cp), 0, CHECKPOINT_DEFS.length - 1);
      const def = CHECKPOINT_DEFS[cp];
      return {
        cp,
        act: typeof p.act === 'number' && Number.isFinite(p.act) ? clamp(Math.floor(p.act), 1, 4) : def.act,
        stageTag: typeof p.stageTag === 'string' && p.stageTag.length > 0 ? p.stageTag : def.stageTag,
        label: typeof p.label === 'string' && p.label.length > 0 ? p.label : def.label,
        elapsed: typeof p.elapsed === 'number' && Number.isFinite(p.elapsed) && p.elapsed >= 0 ? p.elapsed : 0,
        purifiedWhite: !!p.purifiedWhite,
        tython: p.tython,
      };
    } catch {
      return null;
    }
  }

  static clearCheckpoint(): void {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage quota errors
    }
  }

  private saveCheckpoint(cp: number, showToast: boolean, act3Ready = false): void {
    const targetCp = act3Ready ? 5 : clamp(cp, 0, CHECKPOINT_DEFS.length - 1);
    const def = CHECKPOINT_DEFS[targetCp];
    this.currentCp = targetCp;
    const payload: CampaignCheckpoint = {
      cp: def.cp,
      act: def.act,
      stageTag: def.stageTag,
      label: def.label,
      elapsed: Number(this.elapsed.toFixed(2)),
      purifiedWhite: this.purifiedWhite || targetCp >= 4,
      tython: targetCp >= 5 ? this.tythonWorld.progress : undefined,
    };
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      }
    } catch {
      // ignore storage quota errors
    }
    if (showToast) {
      this.game.hud?.toast(`CHECKPOINT SAVED: ${payload.label}`, '#c48eff');
    }
  }

  // ---------------------------------------------------------------------------
  // Async Asset Preload (called behind loading screen)
  // ---------------------------------------------------------------------------
  async ensureAssetsReady(): Promise<void> {
    if (!this.maceSkin) {
      const src = await loadMaceWinduSource(this.game.input.isMobile);
      if (src) {
        this.maceSkin = new MaceWinduSkin(src, this.game.input.isMobile);
      }
    }
    if (this.active && this.maceSkin) {
      const useDroid = this.phase === 'act3_tython' && (this.tythonWorld.progress.droidArmEquipped || this.freeRoamMode);
      this.game.player.avatar.setMaceWinduSkin(this.maceSkin, !useDroid);
      if (useDroid) this.maceSkin.setProstheticDroidArm(true);
      if (this.phase === 'act3_tython' && (this.tythonWorld.progress.samuraiOutfitEquipped || this.freeRoamMode)) {
        this.maceSkin.setSamuraiJediOutfit(true);
      }
    }
    if (this.maceEta2) {
      await this.maceEta2.preloadCockpit();
    }
    const isTythonOnly = this.freeRoamMode || this.phase === 'act3_tython';
    const readyJobs: Promise<unknown>[] = [];
    if (!isTythonOnly) {
      // Act I Coruscant Guard: warm the Phase II clone GLB cache only outside standalone Tython play (saves ~65 MB mobile VRAM!)
      readyJobs.push(
        loadCloneTrooperSource('clone_p2', this.game.input.isMobile),
        this.ensureCaptainSkin(),
        this.game.enemies.ensureTrooperSkinsReady(),
      );
    }
    if (isTythonOnly || !this.game.input.isMobile) {
      readyJobs.push(this.tythonWorld.preloadAssets());
    }
    if (readyJobs.length > 0) {
      await Promise.all(readyJobs);
    }
  }

  /** Swap Captain CT-4119's placeholder for the real posed Phase II Coruscant Guard clone skin (once). */
  private ensureCaptainSkin(): Promise<void> {
    if (!this.captainSkinPromise) {
      this.captainSkinPromise = buildStaticHangarCloneGuard('clone_p2', this.game.input.isMobile)
        .then((skinGroup) => {
          if (!skinGroup) return;
          skinGroup.name = 'CaptainCT4119CloneSkin';
          this.captainGroup.add(skinGroup);
          this.captainFallback.visible = false;
        })
        .catch(() => {
          // keep the silhouette fallback if the GLB is unavailable
        });
    }
    return this.captainSkinPromise;
  }

  /** True during Act III Planet Tython open-world free flight (allows landing any ship anywhere on Tython or Ashla moon). */
  isTythonFreeFlight(): boolean {
    return this.active && this.phase === 'act3_tython';
  }

  /** True when the given world position is on the tidally locked abandoned moon Ashla above Tython. */
  isOnAshlaMoon(pos: THREE.Vector3): boolean {
    return this.active && this.phase === 'act3_tython' && isPosOnAshlaMoon(pos);
  }

  /** Starfighter radar contacts for Tython (airborne TIEs + POIs + Ashla moon). */
  getTythonRadarContacts(): { pos: THREE.Vector3; team: 'enemy' | 'ally' | 'capital'; name: string }[] {
    if (!this.active || this.phase !== 'act3_tython') return [];
    return this.tythonWorld.getRadarContacts();
  }

  /** Live compass & nearest POI readout during Tython surface/orbital exploration. */
  getTythonCompassStatus(): { zoneLabel: string; nearestPoi: string; nearestDist: number; altitude: number; inOrbit: boolean; onMoon: boolean } | null {
    if (!this.active || this.phase !== 'act3_tython') return null;
    return this.tythonWorld.getCompassStatus();
  }

  /** Notify Tython First Temple tutorial when Mace deflects an enemy blaster bolt. */
  onPlayerDeflectedBolt(perfect: boolean): void {
    if (this.active && this.phase === 'act3_tython') {
      this.tythonWorld.onPlayerDeflectedBolt(perfect);
    }
  }

  // ---------------------------------------------------------------------------
  // Public Queries for Game / HUD / Ship
  // ---------------------------------------------------------------------------
  isCutsceneActive(): boolean {
    if (!this.active) return false;
    if (this.phase === 'act3_tython' && this.tythonWorld.isCutsceneActive()) return true;
    return (
      this.phase === 'act1_intro_cutscene' ||
      this.phase === 'act2_isd_cutscene' ||
      this.phase === 'act2_isd_destruction' ||
      this.phase === 'act2_ring_lockin' ||
      this.phase === 'act2_red_hyperspace' ||
      this.phase === 'act2_finale_cutscene'
    );
  }

  getDesiredMusic(): MusicTrack {
    if (this.phase === 'act3_tython') return this.tythonWorld.getDesiredMusic();
    if (this.completed || this.phase === 'complete' || this.phase === 'act2_finale_cutscene') return 'victory';
    if (
      this.phase === 'act1_intro_cutscene' ||
      this.phase === 'act1_push_tutorial' ||
      this.phase === 'act1_grab_and_gaps' ||
      this.phase === 'act1_landing_bay' ||
      this.phase === 'act1_shaft_ascent'
    ) {
      return 'campaign_intro';
    }
    if (
      this.phase === 'act2_isd_cutscene' ||
      this.phase === 'act2_isd_battle' ||
      this.phase === 'act2_isd_destruction'
    ) {
      return 'star_destroyer';
    }
    if (
      this.phase === 'act2_icemoon_approach' ||
      this.phase === 'act2_icemoon_shrine' ||
      this.phase === 'act2_icemoon_takeoff' ||
      this.phase === 'act2_ring_approach' ||
      this.phase === 'act2_ring_lockin'
    ) {
      return 'dark_scene';
    }
    return 'star_cluster';
  }

  getDesiredRainLevel(): number {
    if (!this.active) return 0;
    if (this.phase === 'act3_tython') return this.tythonWorld.getDesiredRainLevel();
    if (
      this.phase === 'act1_intro_cutscene' ||
      this.phase === 'act1_push_tutorial' ||
      this.phase === 'act1_grab_and_gaps' ||
      this.phase === 'act1_landing_bay'
    ) {
      return 0.72;
    }
    return 0;
  }

  isNearTythonPodraceStart(): boolean {
    return this.active && this.phase === 'act3_tython' && this.tythonWorld.isNearPodraceStart();
  }

  startTythonPodraceChallenge(): boolean {
    if (!this.active || this.phase !== 'act3_tython') return false;
    return this.tythonWorld.startPodraceChallenge();
  }

  getCustomInteractPrompt(): string {
    if (!this.active || this.isCutsceneActive()) return '';
    if (this.phase === 'act3_tython') return this.tythonWorld.getCustomInteractPrompt();
    const gp = this.game.input.usingGamepad;
    const btn = gp ? 'Y' : 'F';
    const fBtn = gp ? 'R2' : 'F';
    const p = this.game.player;

    if (this.phase === 'act1_grab_and_gaps') {
      if (this.bridgeProgress < 0.94 && p.pos.z < 64 && p.pos.z > 24) {
        return `Hold <b>${fBtn}</b> (Force Grab) to yank the Catwalk Bridge Span across the abyss`;
      }
      if (!this.captainDialogueDone && p.pos.distanceTo(ACT1_CAPTAIN_POS) < 11.5) {
        return `Press <b>${btn}</b> to confront Clone Captain CT-4119`;
      }
    }

    if (this.phase === 'act2_icemoon_approach' && p.mode === 'ship' && this.maceEta2) {
      if (this.maceEta2.pos.distanceTo(ICE_PAD_POS) < 72) {
        return `Press <b>${btn}</b> to land at the Polar Ice Shrine`;
      }
    }

    if (this.phase === 'act2_icemoon_shrine' && p.mode === 'foot') {
      if (!this.purifiedWhite && p.pos.distanceTo(ICE_SHRINE_POS) < 8.5) {
        const pct = Math.round(this.purifyProgress * 100);
        return pct > 0
          ? `Channeling Force Purification... <b>${pct}%</b> (Hold <b>${fBtn}</b>)`
          : `Hold <b>${fBtn}</b> - Draw Dark Energy from Sith Crystal`;
      }
    }

    if (this.phase === 'act2_icemoon_takeoff' && p.mode === 'foot' && this.maceEta2) {
      if (p.pos.distanceTo(this.maceEta2.pos) < 12) {
        return `Press <b>${btn}</b> to board Mace Windu's Purple Eta-2`;
      }
    }

    return '';
  }

  getObjective(): CampaignObjective {
    const gp = this.game.input.usingGamepad;
    const fKey = gp ? 'R2' : 'F / LMB';
    const act1Stage = 'ACT I // DEPTHS OF CORUSCANT';
    const act2Stage = 'ACT II // SHADOW OF THE EMPIRE';

    switch (this.phase) {
      case 'act1_intro_cutscene':
        return {
          act: 1,
          stageTag: act1Stage,
          title: 'Coruscant Level 1313',
          detail: 'After the fall of the Jedi Order, Mace Windu awakens deep in the rain-slicked industrial abyss.',
          waypoint: null,
          completed: false,
        };
      case 'act1_push_tutorial': {
        const aliveClones = this.game.enemies.ground.filter((e) => e.alive).length;
        if (!this.barricadeBroken) {
          return {
            act: 1,
            stageTag: 'ACT I-A // FORCE-ONLY TUTORIAL',
            title: 'Force Push the Debris Barricade',
            detail: `No lightsaber. Select PUSH (Q/E) and press ${fKey} to shatter the blast-door barricade ahead.`,
            waypoint: new THREE.Vector3(0, ACT1_FLOOR_Y + 2.0, ACT1_BARRICADE_Z),
            waypointLabel: 'BARRICADE',
            completed: false,
          };
        }
        return {
          act: 1,
          stageTag: 'ACT I-A // FORCE-ONLY TUTORIAL',
          title: 'Hurl the Order 66 Squad into the Abyss',
          detail: `Use Force Push (${fKey}) or Force Grab (hold F) to clear the Clone Troopers (${aliveClones} remaining) and push north.`,
          waypoint: new THREE.Vector3(0, ACT1_FLOOR_Y + 2.0, 56),
          waypointLabel: 'CATWALK',
          completed: false,
        };
      }
      case 'act1_grab_and_gaps':
        if (this.bridgeProgress < 0.94) {
          return {
            act: 1,
            stageTag: 'ACT I-B // FORCE GRAB TUTORIAL',
            title: 'Yank the Catwalk Bridge Span',
            detail: 'Select GRAB (Q/E) and hold F or R2 while facing the retracted bridge across the abyss.',
            progressLabel: 'BRIDGE EXTENSION',
            progressPct: Math.round(this.bridgeProgress * 100),
            waypoint: new THREE.Vector3(0, ACT1_FLOOR_Y + 2.4, ACT1_BRIDGE_NORTH_Z),
            waypointLabel: 'BRIDGE',
            completed: false,
          };
        }
        if (!this.captainDialogueDone) {
          return {
            act: 1,
            stageTag: 'ACT I-B // CONDUIT GAPS',
            title: 'Leap the Conduit Gaps & Reach the Bay Doors',
            detail: 'Use Force Double Jump (Space x2) or Flash Speed (Ctrl) across the electrified gaps to confront Clone Captain CT-4119.',
            waypoint: ACT1_CAPTAIN_POS.clone().add(new THREE.Vector3(0, 2.0, 0)),
            waypointLabel: 'CAPTAIN CT-4119',
            completed: false,
          };
        }
        return {
          act: 1,
          stageTag: 'ACT I-B // SECRET LANDING BAY',
          title: "Board Mace Windu's Purple Eta-2",
          detail: 'Enter the secret landing bay ahead and press F / Y beside the Purple Eta-2 Jedi Interceptor.',
          waypoint: ACT1_SHIP_PAD.clone().add(new THREE.Vector3(0, 3.0, 0)),
          waypointLabel: 'ETA-2',
          completed: false,
        };
      case 'act1_landing_bay':
        return {
          act: 1,
          stageTag: 'ACT I-B // SECRET LANDING BAY',
          title: "Board Mace Windu's Purple Eta-2",
          detail: 'Press F / Y to board the Purple Eta-2, then press Space / A to lift off into the neon shaft.',
          waypoint: ACT1_SHIP_PAD.clone().add(new THREE.Vector3(0, 3.0, 0)),
          waypointLabel: 'ETA-2',
          completed: false,
        };
      case 'act1_shaft_ascent':
        return {
          act: 1,
          stageTag: 'ACT I-B // CORUSCANT ESCAPE',
          title: 'Punch Through the Neon Canyon Shaft',
          detail: 'Climb upward through the extraction shaft (Space / Shift Boost) to break Coruscant atmosphere!',
          waypoint: new THREE.Vector3(0, 220, -108),
          waypointLabel: 'ORBIT EXIT',
          completed: false,
        };
      case 'act2_isd_cutscene':
        return {
          act: 2,
          stageTag: act2Stage,
          title: 'Imperial Star Destroyer Emerging',
          detail: 'An Imperial I-class Star Destroyer drops out of hyperspace directly across your escape vector!',
          waypoint: null,
          completed: false,
        };
      case 'act2_isd_battle': {
        const aliveSubs = this.isdSubsystems.filter((s) => s.alive);
        const destroyed = this.isdSubsystems.length - aliveSubs.length;
        const nextSub = aliveSubs[0] ?? null;
        return {
          act: 2,
          stageTag: 'ACT II-A // STAR DESTROYER ASSAULT',
          title: `Destroy Star Destroyer Subsystems (${destroyed}/${this.isdSubsystems.length})`,
          detail: nextSub
            ? `Next Target: ${nextSub.name}. Fire Purple Laser Cannons (LMB) & Proton Rockets (E / RB) while dodging TIE Interceptors.`
            : 'All subsystems critical!',
          progressLabel: 'ISD SUBSYSTEMS DESTROYED',
          progressPct: Math.round((destroyed / Math.max(1, this.isdSubsystems.length)) * 100),
          waypoint: nextSub ? nextSub.worldPos.clone() : null,
          waypointLabel: nextSub ? nextSub.name.toUpperCase() : '',
          completed: false,
        };
      }
      case 'act2_isd_destruction':
        return {
          act: 2,
          stageTag: 'ACT II-A // CAPITAL SHIP DESTROYED',
          title: 'Imperial Star Destroyer Breaking Apart',
          detail: 'Chain-reaction reactor detonations tear through the warship hull!',
          waypoint: null,
          completed: false,
        };
      case 'act2_icemoon_approach':
        return {
          act: 2,
          stageTag: 'ACT II-B // SPHERICAL ICE MOON',
          title: 'Fly to the Spherical Ice Moon & Land',
          detail: 'Approach the glowing Polar Crevasse Shrine beacon on the north cap of the Ice Moon and press F / Y to land.',
          waypoint: ICE_PAD_POS.clone().add(new THREE.Vector3(0, 12, 0)),
          waypointLabel: 'ICE SHRINE',
          completed: false,
        };
      case 'act2_icemoon_shrine':
        return {
          act: 2,
          stageTag: 'ACT II-B // KYBER PURIFICATION',
          title: 'Purify the Bleeding Sith Lightsaber',
          detail: 'Enter the obsidian ice crevasse and hold F / R2 beside the crimson Sith saber to draw out its dark energy.',
          progressLabel: 'KYBER PURIFICATION',
          progressPct: Math.round(this.purifyProgress * 100),
          waypoint: ICE_SHRINE_POS.clone().add(new THREE.Vector3(0, 2.2, 0)),
          waypointLabel: 'SITH CRYSTAL',
          completed: false,
        };
      case 'act2_icemoon_takeoff':
        return {
          act: 2,
          stageTag: 'ACT II-B // PURIFIED WHITE BLADE',
          title: 'Return to Your Purple Eta-2 & Lift Off',
          detail: 'Your crystal shines pure white. Board the Eta-2 (F / Y) and launch toward the Orbital Hyperspace Ring.',
          waypoint: ICE_PAD_POS.clone().add(new THREE.Vector3(0, 3.0, 0)),
          waypointLabel: 'ETA-2',
          completed: false,
        };
      case 'act2_ring_approach':
        return {
          act: 2,
          stageTag: 'ACT II-C // UNKNOWN REGIONS',
          title: 'Dock with the Orbital Hyperspace Ring',
          detail: 'Fly straight into the glowing docking socket of the Orbital Hyperspace Ring suspended above the Ice Moon.',
          waypoint: RING_POS.clone(),
          waypointLabel: 'HYPERSPACE RING',
          completed: false,
        };
      case 'act2_ring_lockin':
      case 'act2_red_hyperspace':
        return {
          act: 2,
          stageTag: 'ACT II-C // CRIMSON HYPERSPACE',
          title: 'Entering Uncharted Unknown Regions',
          detail: 'Shadow Master coordinates locked... breaching the crimson hyperspace corridor.',
          waypoint: null,
          completed: false,
        };
      case 'act2_star_cluster': {
        const curWp = CLUSTER_WAYPOINTS[Math.min(this.clusterWpIdx, CLUSTER_WAYPOINTS.length - 1)];
        return {
          act: 2,
          stageTag: 'ACT II-C // STAR CLUSTER NEBULA',
          title: `Navigate the Star Cluster (${this.clusterWpIdx}/${CLUSTER_WAYPOINTS.length})`,
          detail: 'Follow the golden-violet Force beacons through the nebula clouds and crystalline asteroids toward Tython.',
          progressLabel: 'NEBULA GAUNTLET',
          progressPct: Math.round((this.clusterWpIdx / CLUSTER_WAYPOINTS.length) * 100),
          waypoint: curWp.clone(),
          waypointLabel: `BEACON ${this.clusterWpIdx + 1}`,
          completed: false,
        };
      }
      case 'act3_tython': {
        const tobj = this.tythonWorld.getObjective();
        return {
          act: this.tythonWorld.isAct4Active() || this.currentCp >= 10 ? 4 : 3,
          stageTag: tobj.stageTag,
          title: tobj.title,
          detail: tobj.detail,
          progressLabel: tobj.progressLabel,
          progressPct: tobj.progressPct,
          waypoint: tobj.waypoint,
          waypointLabel: tobj.waypointLabel,
          completed: tobj.completed,
        };
      }
      case 'act2_finale_cutscene':
      case 'complete':
        return {
          act: 2,
          stageTag: 'ACT II COMPLETE',
          title: 'Tython - World of the Whills',
          detail: 'Beyond the crimson nebula shines ancient Tython. Descending to Act III...',
          waypoint: null,
          completed: this.phase === 'complete',
        };
    }
  }

  // ---------------------------------------------------------------------------
  // Lifecycle: enter / respawnAtCheckpoint / exit
  // ---------------------------------------------------------------------------
  enter(useCheckpoint = false, forcedCp?: number): void {
    this.freeRoamMode = false;
    if (!this.built) {
      this.buildScene();
      this.built = true;
    }
    if (!this.worldGroup.parent) {
      this.game.scene.add(this.worldGroup);
    }

    const saved = useCheckpoint ? EscapeOrderCampaign.getSavedCheckpoint() : null;
    const resumeCp =
      typeof forcedCp === 'number'
        ? clamp(Math.floor(forcedCp), 0, CHECKPOINT_DEFS.length - 1)
        : saved
          ? clamp(saved.cp, 0, CHECKPOINT_DEFS.length - 1)
          : 0;
    this.pendingTythonProgress =
      typeof forcedCp === 'number'
        ? null
        : saved?.tython ?? null;

    const wasActive = this.active;
    this.active = true;
    this.completed = false;
    this.elapsed = saved && useCheckpoint && typeof forcedCp !== 'number' ? saved.elapsed : 0;
    this.purifiedWhite = saved && useCheckpoint ? saved.purifiedWhite : resumeCp >= 4;
    this.currentCp = resumeCp;
    this.shipRespawnT = 0;

    this.worldGroup.visible = true;
    this.worldGroup.updateMatrixWorld(true);

    // Ensure Mace's dedicated Purple Eta-2 exists in game.ships (hidden outside campaign)
    if (!this.maceEta2) {
      this.maceEta2 = new Ship(this.game, ACT1_SHIP_PAD.x, ACT1_SHIP_PAD.z, Math.PI, 'eta2_mace');
      this.game.ships.push(this.maceEta2);
    }
    for (const s of this.game.ships) {
      s.group.visible = s === this.maceEta2;
    }

    // Wire Physics alternate-map hooks cleanly
    const phys = this.game.phys;
    phys.suppressIsland = true;
    phys.extraObbs = this.act1Obbs;
    phys.extraWalkables = this.act1Walkables;
    phys.floorOverride = (x, z, fromY) => this.floorAt(x, z, fromY);

    if (!wasActive && this.game.world?.forceProps) {
      this.savedMeridianForceProps = this.game.world.forceProps;
    }
    if (this.game.world?.forceProps) {
      this.resetAct1ForceProps();
      this.game.world.forceProps = this.campaignForceProps;
    }

    // Chain scene.onBeforeRender so our atmospheric fog/bg/sun overrides always hold cleanly
    if (!wasActive) {
      this.savedSceneBeforeRender = this.game.scene.onBeforeRender;
      const prevHook = this.savedSceneBeforeRender;
      const sceneRef = this.game.scene;
      sceneRef.onBeforeRender = (...args: Parameters<THREE.Scene['onBeforeRender']>) => {
        if (prevHook) prevHook.apply(sceneRef, args);
        if (this.active) this.applyAtmosphereOverrides();
      };
    }

    // Attach Mace Windu skin (or load async if not ready yet)
    if (this.maceSkin) {
      this.game.player.avatar.setMaceWinduSkin(this.maceSkin, true);
    } else {
      void this.ensureAssetsReady();
    }

    // Hook player Force Push for Act I barricade shattering
    this.game.player.onForcePush = (origin, dir) => this.handlePlayerForcePush(origin, dir);

    if (!useCheckpoint && typeof forcedCp !== 'number') {
      this.saveCheckpoint(0, false);
    } else if (typeof forcedCp === 'number') {
      this.saveCheckpoint(resumeCp, false);
    }
    this.stageAtCheckpoint(resumeCp, !useCheckpoint && resumeCp === 0);
    this.applyAtmosphereOverrides();
  }

  /** Boot directly into unlocked Planet Tython Free Roam (full Samurai-Jedi gear, Droid arm, purified saber, all Rebel ships, zero story locks). */
  startTythonFreeRoam(): void {
    if (!this.built) {
      this.buildScene();
      this.built = true;
    }
    if (!this.worldGroup.parent) {
      this.game.scene.add(this.worldGroup);
    }

    const wasActive = this.active;
    this.active = true;
    this.freeRoamMode = true;
    this.completed = false;
    this.elapsed = 0;
    this.purifiedWhite = true;
    this.currentCp = 5;
    this.shipRespawnT = 0;

    this.worldGroup.visible = true;
    this.worldGroup.updateMatrixWorld(true);

    if (!this.maceEta2) {
      this.maceEta2 = new Ship(this.game, ACT1_SHIP_PAD.x, ACT1_SHIP_PAD.z, Math.PI, 'eta2_mace');
      this.game.ships.push(this.maceEta2);
    }
    for (const s of this.game.ships) {
      s.group.visible = false;
    }

    const phys = this.game.phys;
    phys.suppressIsland = true;
    phys.extraObbs = this.tythonWorld.obbs;
    phys.extraWalkables = [];
    phys.floorOverride = (x, z, fromY) => this.floorAt(x, z, fromY);

    if (!wasActive && this.game.world?.forceProps) {
      this.savedMeridianForceProps = this.game.world.forceProps;
    }

    if (!wasActive) {
      this.savedSceneBeforeRender = this.game.scene.onBeforeRender;
      const prevHook = this.savedSceneBeforeRender;
      const sceneRef = this.game.scene;
      sceneRef.onBeforeRender = (...args: Parameters<THREE.Scene['onBeforeRender']>) => {
        if (prevHook) prevHook.apply(sceneRef, args);
        if (this.active) this.applyAtmosphereOverrides();
      };
    }

    const p = this.game.player;
    this.game.forceFoot();
    p.dead = false;
    p.health = 100;
    p.force = 100;
    this.clearActiveBolts();
    this.game.debris.clear();
    this.game.hyperspace.cancel();

    if (this.maceSkin) {
      p.avatar.setMaceWinduSkin(this.maceSkin, false);
      this.maceSkin.setProstheticDroidArm(true);
      this.maceSkin.setSamuraiJediOutfit(true);
    } else {
      void this.ensureAssetsReady();
    }

    p.onForcePush = (origin, dir) => this.handlePlayerForcePush(origin, dir);

    this.act1Group.visible = false;
    this.spaceBackdropGroup.visible = false;
    this.isdGroup.visible = false;
    this.iceMoonGroup.visible = false;
    this.ringGroup.visible = false;
    this.clusterGroup.visible = false;
    this.tythonWorld.exit();

    this.setPhase('act3_tython');
    this.tythonWorld.enter(this.maceEta2, this.maceSkin, null, 5, true);
    if (this.game.world) {
      this.game.world.forceProps = this.tythonWorld.getForceProps();
    }
    this.applyAtmosphereOverrides();
    this.game.hud?.toast('Tython Free Roam: All Rebel Base Starfighters, Workbench & Temples Unlocked!', '#88f2ff');
  }

  respawnAtCheckpoint(): void {
    if (!this.active) {
      this.enter(true);
      return;
    }
    const saved = EscapeOrderCampaign.getSavedCheckpoint();
    const cp = saved ? Math.min(saved.cp, CHECKPOINT_DEFS.length - 1) : this.currentCp;
    this.stageAtCheckpoint(cp, false);
    this.game.hud?.toast(`Checkpoint Restored: ${CHECKPOINT_DEFS[cp].label}`, '#c48eff');
  }

  exit(): void {
    if (!this.active && !this.worldGroup.visible) return;
    this.tythonWorld.exit();
    if (this.maceSkin) {
      this.maceSkin.setProstheticDroidArm(false);
      this.maceSkin.setSamuraiJediOutfit(false);
    }
    this.active = false;
    this.freeRoamMode = false;
    this.worldGroup.visible = false;
    this.onCutsceneBannerChange?.(false, '', '', '');

    this.fxLightA.intensity = 0;
    this.fxLightB.intensity = 0;
    this.game.audio.stormRain(0);

    // Restore player defaults (detach Mace Windu skin & unlock lightsaber)
    this.game.player.onForcePush = undefined;
    this.game.player.setSaberLocked(false);
    this.game.player.avatar.setMaceWinduSkin(null);

    // Restore Physics & ForceProps
    const phys = this.game.phys;
    phys.suppressIsland = false;
    phys.extraObbs = [];
    phys.extraWalkables = [];
    phys.floorOverride = null;

    if (this.savedMeridianForceProps && this.game.world) {
      this.game.world.forceProps = this.savedMeridianForceProps;
      this.savedMeridianForceProps = null;
    }

    if (this.savedSceneBeforeRender !== null) {
      this.game.scene.onBeforeRender = this.savedSceneBeforeRender;
      this.savedSceneBeforeRender = null;
    }

    if (this.maceEta2) {
      if (this.maceEta2.occupied) this.game.forceFoot();
      this.maceEta2.group.visible = false;
    }

    this.game.enemies?.setOrder66Mode(false);
    if (this.game.space && this.game.player) {
      this.game.space.updateEnvironment(this.game.focusPos().y, 0, 0, 0);
    }
  }

  // ---------------------------------------------------------------------------
  // Checkpoint Staging
  // ---------------------------------------------------------------------------
  private setPhase(next: CampaignPhase): void {
    this.phase = next;
    this.phaseT = 0;
    this.cutsceneSkipArmed = false;
    this.onCutsceneBannerChange?.(false, '', '', '');
  }

  private clearActiveBolts(): void {
    for (const b of this.game.bolts.list) {
      b.active = false;
      b.mesh.visible = false;
    }
  }

  private stageAtCheckpoint(cp: number, playOpeningCutscene: boolean): void {
    const p = this.game.player;
    this.game.forceFoot();
    p.dead = false;
    p.health = 100;
    p.force = 100;
    this.clearActiveBolts();
    this.game.debris.clear();
    this.game.hyperspace.cancel();
    this.shipRespawnT = 0;

    if (this.maceSkin) {
      p.avatar.setMaceWinduSkin(this.maceSkin, true);
    }

    // Reset all theater visibilities first
    this.act1Group.visible = false;
    this.spaceBackdropGroup.visible = false;
    this.isdGroup.visible = false;
    this.iceMoonGroup.visible = false;
    this.ringGroup.visible = false;
    this.clusterGroup.visible = false;
    this.tythonWorld.exit();

    if (cp >= 5) {
      // Act III & IV: Explorable Whills Planet Tython + Monolith Finale!
      this.game.phys.extraObbs = this.tythonWorld.obbs;
      this.game.phys.extraWalkables = [];
      this.setPhase('act3_tython');
      this.tythonWorld.enter(this.maceEta2, this.maceSkin, this.pendingTythonProgress, cp);
      if (this.game.world) {
        this.game.world.forceProps = this.tythonWorld.getForceProps();
      }
      this.pendingTythonProgress = null;
      this.saveCheckpoint(cp, false);
      return;
    }

    // Restore Act I/II OBBs, ForceProps & Mace Act I-II stump appearance
    this.game.phys.extraObbs = this.act1Obbs;
    this.game.phys.extraWalkables = this.act1Walkables;
    if (this.game.world) {
      this.game.world.forceProps = this.campaignForceProps;
    }
    if (this.maceSkin) {
      this.maceSkin.setProstheticDroidArm(false);
      this.maceSkin.setSamuraiJediOutfit(false);
      this.maceSkin.setMissingRightArm(true);
    }

    if (cp <= 1) {
      // Act I: Depths of Coruscant (Level 1313)
      this.act1Group.visible = true;
      this.resetAct1Setpieces(cp === 1);
      p.setSaberLocked(true);
      p.forcePower = cp === 0 ? 1 : 2; // PUSH for Act I-A, GRAB for Act I-B
      if (this.maceEta2) {
        this.maceEta2.group.visible = true;
        this.maceEta2.hull = this.maceEta2.spec.maxHull;
        this.maceEta2.shields = this.maceEta2.spec.maxShields;
        this.maceEta2.placeLanded(ACT1_SHIP_PAD.x, ACT1_SHIP_PAD.z, Math.PI, ACT1_FLOOR_Y + 8);
      }
      if (cp === 0) {
        this.game.enemies.setOrder66Mode(true, this.act1TrooperSpawns, 'clone_p2');
        p.place(ACT1_START.x, ACT1_START.z, Math.PI, ACT1_FLOOR_Y + 4);
        p.respawnPoint.copy(ACT1_START);
        this.setPhase(playOpeningCutscene ? 'act1_intro_cutscene' : 'act1_push_tutorial');
      } else {
        this.game.enemies.setOrder66Mode(true, []);
        p.place(0, 62, Math.PI, ACT1_FLOOR_Y + 4);
        p.respawnPoint.set(0, ACT1_FLOOR_Y, 62);
        this.setPhase('act1_grab_and_gaps');
      }
      return;
    }

    // Act II: Space / Star Destroyer / Ice Moon / Star Cluster
    this.game.enemies.setOrder66Mode(true, []);
    this.spaceBackdropGroup.visible = true;

    if (cp === 2) {
      // Act II-A: Imperial Star Destroyer Emergence & Battle
      this.isdGroup.visible = true;
      this.resetStarDestroyer();
      this.boardEta2Flying(ISD_PLAYER_START, Math.PI, 82);
      this.setPhase('act2_isd_cutscene');
    } else if (cp === 3) {
      // Act II-B: True Spherical 3D Ice Moon & Sith Saber Purification
      this.iceMoonGroup.visible = true;
      this.ringGroup.visible = true;
      this.resetIceShrine(false);
      p.setSaberLocked(true);
      this.boardEta2Flying(new THREE.Vector3(0, SPACE_Y + 260, -2880), Math.PI, 92);
      this.setPhase('act2_icemoon_approach');
    } else {
      // Act II-C: Orbital Hyperspace Ring -> Red Hyperspace -> Star Cluster Nebula
      this.iceMoonGroup.visible = true;
      this.ringGroup.visible = true;
      this.resetIceShrine(true);
      this.purifiedWhite = true;
      this.purifyDialogDone = true;
      this.purifyProgress = 1;
      p.setSaberLocked(false);
      this.boardEta2Flying(new THREE.Vector3(0, SPACE_Y + 260, -3260), Math.PI, 95);
      this.setPhase('act2_ring_approach');
    }
  }

  private boardEta2Flying(pos: THREE.Vector3, yaw: number, speed: number): void {
    const s = this.maceEta2!;
    const p = this.game.player;
    s.group.visible = true;
    s.hull = s.spec.maxHull;
    s.shields = s.spec.maxShields;
    s.occupied = true;
    this.game.activeShip = s;
    p.avatar.saber.on = false;
    p.mode = 'ship';
    s.placeFlying(pos.x, pos.y, pos.z, yaw, speed);
    p.pos.copy(s.pos);
    this.game.cam.resetUp();
    this.game.camera.position.set(pos.x, pos.y + 5.5, pos.z + 18);
    this.game.camera.lookAt(pos.x, pos.y, pos.z - 80);
  }

  // ---------------------------------------------------------------------------
  // Physics Floor Surface (Act I Catwalks + Act II-B True Spherical Ice Moon)
  // ---------------------------------------------------------------------------
  private floorAt(x: number, z: number, fromY: number): number | null {
    // Act III: Explorable Whills Planet Tython terrain + tidally locked landable abandoned moon Ashla
    if (this.phase === 'act3_tython' && this.tythonWorld.active) {
      return tythonFloorAt(x, z, fromY);
    }

    // Act II-B: True Spherical 3D Ice Moon Polar Cap surface (radial sphere curvature!)
    if (this.iceMoonGroup.visible && fromY > SPACE_Y - 10) {
      const dx = x - ICE_MOON_CENTER.x;
      const dz = z - ICE_MOON_CENTER.z;
      const rSq = dx * dx + dz * dz;
      const capMax = ICE_MOON_RADIUS - 4;
      if (rSq < capMax * capMax) {
        const sphereY = ICE_MOON_CENTER.y + Math.sqrt(ICE_MOON_RADIUS * ICE_MOON_RADIUS - rSq);
        // Sculpt gentle polar crystalline shrine crevasse near ICE_SHRINE_POS
        const sx = x - ICE_SHRINE_POS.x;
        const sz = z - ICE_SHRINE_POS.z;
        const sd = Math.hypot(sx, sz);
        const basinDip = sd < 16 ? (1 - smoothstep(4, 16, sd)) * 1.45 : 0;
        return sphereY - basinDip;
      }
      return SPACE_Y - 400;
    }

    // Act I: Coruscant Depths suspended catwalks, bridge, conduit platforms, and secret landing bay
    if (this.act1Group.visible) {
      // Starting upper walkway & Foundry combat deck (z = 178 down to 52)
      if (z <= 178 && z >= 52 && Math.abs(x) <= 10.5) return ACT1_FLOOR_Y;
      // Retractable Catwalk Bridge Span across abyss (z = 52 down to 28)
      if (z < 52 && z > 28 && Math.abs(x) <= 4.8) {
        const bridgeReachZ = lerp(ACT1_BRIDGE_NORTH_Z, ACT1_BRIDGE_SOUTH_Z + 1, this.bridgeProgress);
        if (z <= bridgeReachZ) return ACT1_FLOOR_Y;
        return -120; // Deep industrial abyss!
      }
      // Mid conduit platform 1 (z = 28 down to 6)
      if (z <= 28 && z >= 6 && Math.abs(x) <= 9.5) return ACT1_FLOOR_Y;
      // Conduit Gap 1 (z = 6 down to -4): open abyss!
      if (z < 6 && z > -4) return -120;
      // Mid conduit platform 2 (z = -4 down to -14)
      if (z <= -4 && z >= -14 && Math.abs(x) <= 8.5) return ACT1_FLOOR_Y;
      // Conduit Gap 2 (z = -14 down to -24): open abyss!
      if (z < -14 && z > -24) return -120;
      // Captain CT-4119 platform & Secret Landing Bay (z = -24 down to -142)
      if (z <= -24 && z >= -142 && Math.abs(x) <= 22) return ACT1_FLOOR_Y;
      return -120;
    }

    return -400;
  }

  // ---------------------------------------------------------------------------
  // Scene Construction (called once lazily on first campaign launch)
  // ---------------------------------------------------------------------------
  private buildScene(): void {
    this.worldGroup.add(
      this.act1Group,
      this.spaceBackdropGroup,
      this.isdGroup,
      this.iceMoonGroup,
      this.ringGroup,
      this.clusterGroup,
      this.tythonWorld.group,
    );

    this.buildAct1CoruscantDepths();
    this.buildSpaceBackdrop();
    this.buildAct2StarDestroyer();
    this.buildAct2IceMoon();
    this.buildAct2HyperspaceRing();
    this.buildAct2StarCluster();
  }

  private buildAct1CoruscantDepths(): void {
    const g = this.act1Group;
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x262d38, roughness: 0.42, metalness: 0.68 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x3a4454, roughness: 0.35, metalness: 0.78 });
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x141822, roughness: 0.78, metalness: 0.34 });
    const neonCyan = new THREE.MeshBasicMaterial({ color: 0x4ae6ff });
    const neonAmber = new THREE.MeshBasicMaterial({ color: 0xff8632 });
    const neonViolet = new THREE.MeshBasicMaterial({ color: 0xb054ff });

    const addDeck = (w: number, d: number, cx: number, cz: number, y = ACT1_FLOOR_Y) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 1.4, d), deckMat);
      m.position.set(cx, y - 0.7, cz);
      m.receiveShadow = true;
      g.add(m);
      this.act1Walkables.push(m);
      // Glowing catwalk edge guide strips
      for (const sx of [-1, 1]) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, d), sx < 0 ? neonCyan : neonAmber);
        strip.position.set(cx + sx * (w * 0.5 - 0.2), y + 0.04, cz);
        g.add(strip);
      }
    };

    // 1. Walkways & platforms
    addDeck(21, 126, 0, 115); // Start -> Foundry deck (z=178..52)
    addDeck(19, 22, 0, 17); // Bridge north landing -> Conduit Gap 1 (z=28..6)
    addDeck(17, 10, 0, -9); // Conduit island (z=-4..-14)
    addDeck(20, 44, 0, -46); // Captain CT-4119 plaza -> Bay door (z=-24..-68)
    addDeck(44, 74, 0, -105); // Secret Landing Bay (z=-68..-142)

    // Guardrails only on start section (leaving foundry arena edges open so Clones can be Force-pushed into the abyss!)
    for (const sx of [-10.2, 10.2]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.1, 44), trimMat);
      rail.position.set(sx, ACT1_FLOOR_Y + 0.55, 152);
      g.add(rail);
    }

    // 2. Towering Coruscant Level 1313 megastructure canyon walls & vertical neon signs
    for (const sx of [-32, 32]) {
      for (let i = 0; i < 10; i++) {
        const z = 170 - i * 34;
        const h = 150 + (i % 3) * 35;
        const tower = new THREE.Mesh(new THREE.BoxGeometry(16, h, 26), wallMat);
        tower.position.set(sx, ACT1_FLOOR_Y + h * 0.28 - 40, z);
        g.add(tower);

        // Glowing megastructure window strips & vertical neon signage
        const signMat = i % 3 === 0 ? neonAmber : i % 3 === 1 ? neonCyan : neonViolet;
        const sign = new THREE.Mesh(new THREE.BoxGeometry(0.5, 14 + (i % 4) * 5, 3.2), signMat);
        sign.position.set(sx - Math.sign(sx) * 8.3, ACT1_FLOOR_Y + 12 + (i % 3) * 11, z + 3);
        g.add(sign);
      }
    }

    // Neon Canyon Extraction Shaft rising above the Secret Landing Bay (z = -108)
    for (let ring = 0; ring < 9; ring++) {
      const ry = ACT1_FLOOR_Y + 18 + ring * 30;
      const shaftRing = new THREE.Mesh(
        new THREE.TorusGeometry(28, 1.1, 8, 28).rotateX(Math.PI * 0.5),
        ring % 2 === 0 ? neonViolet : neonCyan,
      );
      shaftRing.position.set(0, ry, ACT1_SHIP_PAD.z);
      g.add(shaftRing);
    }
    // Landing pad ring beacon
    this.padBeaconRing = new THREE.Mesh(
      new THREE.RingGeometry(8.2, 9.6, 40).rotateX(-Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: 0xb464ff, transparent: true, opacity: 0.72, side: THREE.DoubleSide }),
    );
    this.padBeaconRing.position.set(ACT1_SHIP_PAD.x, ACT1_FLOOR_Y + 0.08, ACT1_SHIP_PAD.z);
    g.add(this.padBeaconRing);

    // 3. Lower abyss speeder traffic arteries (glowing orange & cyan light-streaks racing far below!)
    for (let i = 0; i < 24; i++) {
      const laneX = (i % 2 === 0 ? -1 : 1) * (15 + (i % 4) * 5);
      const laneY = ACT1_FLOOR_Y - 14 - (i % 5) * 9;
      const dir = i % 2 === 0 ? -1 : 1;
      const tMat = dir < 0 ? neonAmber : neonCyan;
      const streak = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.35, 9 + (i % 3) * 4), tMat);
      streak.position.set(laneX, laneY, -140 + (i / 24) * 320);
      g.add(streak);
      this.trafficStreams.push({ mesh: streak, speed: dir * (58 + (i % 5) * 14), minZ: -160, maxZ: 200 });
    }

    // 4. Blast-Door Debris Barricade at z = 122 (Force Push tutorial target!)
    this.barricadeGroup.position.set(0, ACT1_FLOOR_Y, ACT1_BARRICADE_Z);
    const slabMat = new THREE.MeshStandardMaterial({ color: 0x3b424e, roughness: 0.48, metalness: 0.72 });
    const slabConfigs: [number, number, number, number, number, number][] = [
      [-4.2, 1.8, 0, 5.4, 3.6, 1.3],
      [4.2, 1.8, 0, 5.4, 3.6, 1.3],
      [0, 1.6, 0.5, 4.6, 3.2, 1.4],
      [0, 3.6, -0.2, 8.8, 1.5, 1.2],
    ];
    for (const [px, py, pz, sx, sy, sz] of slabConfigs) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), slabMat);
      mesh.position.set(px, py, pz);
      const glow = new THREE.Mesh(new THREE.BoxGeometry(sx * 0.92, 0.14, sz + 0.12), neonCyan);
      mesh.add(glow);
      this.barricadeGroup.add(mesh);
      this.barricadePieces.push({
        mesh,
        vel: new THREE.Vector3(),
        rot: new THREE.Vector3(),
        home: new THREE.Vector3(px, py, pz),
      });
    }
    g.add(this.barricadeGroup);

    // Blocking OBBs for barricade & landing bay doors
    this.barricadeObb = {
      cx: 0,
      cz: ACT1_BARRICADE_Z,
      hx: 10.5,
      hz: 1.5,
      cos: 1,
      sin: 0,
      minY: ACT1_FLOOR_Y - 1,
      maxY: ACT1_FLOOR_Y + 6,
    };
    this.bayDoorObb = {
      cx: 0,
      cz: ACT1_BAY_DOOR_Z,
      hx: 10.5,
      hz: 1.2,
      cos: 1,
      sin: 0,
      minY: ACT1_FLOOR_Y - 1,
      maxY: ACT1_FLOOR_Y + 8,
    };
    this.act1Obbs.push(this.barricadeObb, this.bayDoorObb);

    // Force-interactive canisters & crates on Act I deck (for Force Push / Grab combos)
    const crateGeo = new THREE.BoxGeometry(1.1, 1.1, 1.1);
    const crateMat = new THREE.MeshStandardMaterial({ color: 0x4b5868, roughness: 0.45, metalness: 0.65 });
    const propPositions = [
      new THREE.Vector3(-4.5, ACT1_FLOOR_Y + 0.6, 130),
      new THREE.Vector3(4.5, ACT1_FLOOR_Y + 0.6, 128),
      new THREE.Vector3(-5.8, ACT1_FLOOR_Y + 0.6, 98),
      new THREE.Vector3(5.8, ACT1_FLOOR_Y + 0.6, 92),
      new THREE.Vector3(0, ACT1_FLOOR_Y + 0.6, 72),
    ];
    for (let i = 0; i < propPositions.length; i++) {
      const m = new THREE.Mesh(crateGeo, crateMat);
      m.position.copy(propPositions[i]);
      g.add(m);
      this.campaignForceProps.push({
        mesh: m,
        pos: propPositions[i].clone(),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        home: propPositions[i].clone(),
        radius: 0.72,
        mass: 1.1,
        held: false,
        thrown: false,
        name: 'Durasteel Supply Crate',
      });
    }

    // 5. Retractable Catwalk Bridge Span (z = 28..52, Force Grab / Pull puzzle!)
    const bridgeDeck = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.9, 25), trimMat);
    bridgeDeck.position.set(0, -0.45, 0);
    const bridgeBeacon = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.25, 0.8), neonCyan);
    bridgeBeacon.position.set(0, 0.16, 12.1);
    this.bridgeGroup.add(bridgeDeck, bridgeBeacon);
    this.bridgeGroup.position.set(0, ACT1_FLOOR_Y, ACT1_BRIDGE_NORTH_Z - 12);
    g.add(this.bridgeGroup);

    this.bridgeBeam = new GlowingBolt(10, 0x58e4ff, 0.05, 0.26, 0xffffff);
    g.add(this.bridgeBeam.group);

    // 6. Electrified Conduit Gaps (z = 6..-4 and z = -14..-24)
    const gapZs = [1, -19];
    for (const gz of gapZs) {
      for (let k = -1; k <= 1; k++) {
        const bolt = new GlowingBolt(10, k === 0 ? 0xff8c38 : 0x4ee8ff, 0.06, 0.30, 0xffffff);
        bolt.visible = true;
        g.add(bolt.group);
        this.conduitBolts.push({
          bolt,
          pts: new Float32Array(11 * 3),
          a: new THREE.Vector3(-12, ACT1_FLOOR_Y - 2.4, gz + k * 2.8),
          b: new THREE.Vector3(12, ACT1_FLOOR_Y - 2.4, gz + k * 2.8),
        });
      }
    }

    // 7. Conflicted Clone Patrol Captain CT-4119 + Flickering Holoprojector Console
    // Real rigged Phase II Coruscant Guard skin (clone_p2_guard.glb) swaps in via ensureCaptainSkin();
    // this lightweight silhouette only covers the first frames if the GLB is still streaming.
    this.captainGroup.position.copy(ACT1_CAPTAIN_POS);
    this.captainGroup.rotation.y = 0;
    const armorWhite = new THREE.MeshStandardMaterial({ color: 0xe6eaf0, roughness: 0.36, metalness: 0.25 });
    const visorMat = new THREE.MeshStandardMaterial({ color: 0x0e1218, roughness: 0.18, metalness: 0.85 });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.68, 0.32), armorWhite);
    torso.position.y = 1.26;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), armorWhite);
    head.position.y = 1.76;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 0.14), visorMat);
    visor.position.set(0, 1.76, 0.11);
    const legs = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.9, 0.24), armorWhite);
    legs.position.y = 0.45;
    this.captainFallback.add(torso, head, visor, legs);
    // Crimson captain's command pauldron (left shoulder) kept on top of the real armor skin
    const pauldron = new THREE.Mesh(
      new THREE.CylinderGeometry(0.13, 0.15, 0.2, 10, 1, true, -Math.PI * 0.2, Math.PI * 1.4),
      new THREE.MeshStandardMaterial({ color: 0xa42228, roughness: 0.5, metalness: 0.2, side: THREE.DoubleSide }),
    );
    pauldron.rotation.z = Math.PI * 0.5;
    pauldron.position.set(0.24, 1.47, 0);
    const holoRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.1, 0.05, 8, 24).rotateX(Math.PI * 0.5),
      neonCyan,
    );
    holoRing.position.y = 0.08;
    this.captainGroup.add(this.captainFallback, pauldron, holoRing);
    g.add(this.captainGroup);
    void this.ensureCaptainSkin();

    // Sliding Landing Bay Blast Doors at z = -66
    const doorMat = new THREE.MeshStandardMaterial({ color: 0x2b3340, roughness: 0.45, metalness: 0.78 });
    this.bayDoorLeft = new THREE.Mesh(new THREE.BoxGeometry(10.2, 7.6, 1.4), doorMat);
    this.bayDoorLeft.position.set(-5.1, ACT1_FLOOR_Y + 3.8, ACT1_BAY_DOOR_Z);
    this.bayDoorRight = new THREE.Mesh(new THREE.BoxGeometry(10.2, 7.6, 1.4), doorMat);
    this.bayDoorRight.position.set(5.1, ACT1_FLOOR_Y + 3.8, ACT1_BAY_DOOR_Z);
    g.add(this.bayDoorLeft, this.bayDoorRight);

    // 8. Falling Industrial Rain Lines around player
    const rainPos = new Float32Array(ACT1_RAIN_COUNT * 6);
    for (let i = 0; i < ACT1_RAIN_COUNT; i++) {
      this.act1RainOffsets[i * 3] = (this.rnd() - 0.5) * 64;
      this.act1RainOffsets[i * 3 + 1] = (this.rnd() - 0.5) * 34;
      this.act1RainOffsets[i * 3 + 2] = (this.rnd() - 0.5) * 64;
    }
    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
    const rMat = new THREE.LineBasicMaterial({ color: 0x8cc8f2, transparent: true, opacity: 0.45 });
    this.act1Rain = new THREE.LineSegments(rGeo, rMat);
    this.act1Rain.frustumCulled = false;
    g.add(this.act1Rain);
  }

  private buildSpaceBackdrop(): void {
    const g = this.spaceBackdropGroup;
    const starCount = 1600;
    const pos = new Float32Array(starCount * 3);
    const col = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const u = this.rnd() * 2 - 1;
      const th = this.rnd() * Math.PI * 2;
      const r = 4200 + this.rnd() * 2600;
      const sr = Math.sqrt(Math.max(0, 1 - u * u));
      pos[i * 3] = Math.cos(th) * sr * r;
      pos[i * 3 + 1] = u * r;
      pos[i * 3 + 2] = Math.sin(th) * sr * r;
      const warm = this.rnd();
      col[i * 3] = warm > 0.7 ? 1.0 : 0.78;
      col[i * 3 + 1] = warm > 0.7 ? 0.92 : 0.88;
      col[i * 3 + 2] = warm > 0.7 ? 0.78 : 1.0;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const stars = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ size: 12, vertexColors: true, transparent: true, opacity: 0.92, fog: false }),
    );
    stars.frustumCulled = false;
    g.add(stars);

    // Distant glowing Coruscant city-planet sphere below Act II-A battle
    const coruscantSphere = new THREE.Mesh(
      new THREE.SphereGeometry(520, 32, 24),
      new THREE.MeshStandardMaterial({
        color: 0x2a3548,
        emissive: 0x7a4822,
        emissiveIntensity: 0.55,
        roughness: 0.75,
        metalness: 0.18,
      }),
    );
    coruscantSphere.position.set(180, SPACE_Y - 760, -1450);
    g.add(coruscantSphere);
  }

  private buildAct2StarDestroyer(): void {
    const g = this.isdGroup;
    g.position.copy(ISD_POS);

    // Use authentic FotG ISD model if loaded, else crisp procedural Imperial I-class wedge
    const fotgIsd = cloneFotgModel('isd');
    if (fotgIsd) {
      const box = new THREE.Box3().setFromObject(fotgIsd);
      const sz = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(sz.x, sz.y, sz.z, 1);
      fotgIsd.scale.setScalar(290 / maxDim);
      // Orient bow facing south (+Z) toward player's Eta-2
      fotgIsd.rotation.y = Math.PI;
      this.isdHullMesh = fotgIsd;
    } else {
      const hull = new THREE.Group();
      const steel = new THREE.MeshStandardMaterial({ color: 0xa4aeb8, roughness: 0.46, metalness: 0.52 });
      const dark = new THREE.MeshStandardMaterial({ color: 0x525c68, roughness: 0.54, metalness: 0.62 });
      const wedge = new THREE.Mesh(new THREE.ConeGeometry(88, 280, 4).rotateY(Math.PI * 0.25).rotateX(Math.PI * 0.5), steel);
      wedge.scale.set(1.0, 0.24, 1.0);
      const neck = new THREE.Mesh(new THREE.BoxGeometry(16, 36, 22), dark);
      neck.position.set(0, 26, -78);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(46, 12, 16), steel);
      bridge.position.set(0, 44, -78);
      hull.add(wedge, neck, bridge);
      this.isdHullMesh = hull;
    }
    g.add(this.isdHullMesh);

    // 5 Targetable Star Destroyer Subsystems
    const subSpecs: { id: string; name: string; off: [number, number, number]; r: number; hp: number; col: number }[] = [
      { id: 'port_shield', name: 'Port Shield Dome', off: [-19, 54, -76], r: 19, hp: 140, col: 0x48e0ff },
      { id: 'stbd_shield', name: 'Starboard Shield Dome', off: [19, 54, -76], r: 19, hp: 140, col: 0x48e0ff },
      { id: 'dorsal_turbo', name: 'Dorsal Turbolaser Battery', off: [0, 18, 22], r: 21, hp: 155, col: 0xffaa38 },
      { id: 'ventral_reactor', name: 'Ventral Reactor Bulb', off: [0, -24, -18], r: 24, hp: 175, col: 0xff5838 },
      { id: 'command_bridge', name: 'Command Bridge', off: [0, 45, -68], r: 22, hp: 195, col: 0xff3c58 },
    ];

    for (const sp of subSpecs) {
      const subG = new THREE.Group();
      subG.position.set(sp.off[0], sp.off[1], sp.off[2]);
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(sp.id === 'ventral_reactor' ? 11.5 : 7.2, 16, 12),
        new THREE.MeshBasicMaterial({ color: sp.col, transparent: true, opacity: 0.72 }),
      );
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(sp.r * 0.65, 0.75, 8, 28),
        new THREE.MeshBasicMaterial({ color: sp.col, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending }),
      );
      subG.add(core, ring);
      g.add(subG);
      this.isdSubsystems.push({
        id: sp.id,
        name: sp.name,
        localOffset: new THREE.Vector3(sp.off[0], sp.off[1], sp.off[2]),
        worldPos: ISD_POS.clone().add(new THREE.Vector3(sp.off[0], sp.off[1], sp.off[2])),
        radius: sp.r,
        hp: sp.hp,
        maxHp: sp.hp,
        alive: true,
        mesh: subG,
        ringMesh: ring,
        smokeAcc: 0,
      });
    }

    // Hyperspace emergence flash ring & destruction shockwave ring
    this.isdFlashRing = new THREE.Mesh(
      new THREE.TorusGeometry(48, 3.2, 12, 40),
      new THREE.MeshBasicMaterial({ color: 0x90f0ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.isdFlashRing.visible = false;
    g.add(this.isdFlashRing);

    this.isdShockRing = new THREE.Mesh(
      new THREE.TorusGeometry(30, 4.5, 14, 48).rotateX(Math.PI * 0.42),
      new THREE.MeshBasicMaterial({ color: 0xffa042, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.isdShockRing.visible = false;
    g.add(this.isdShockRing);

    // 6 Imperial TIE Interceptors defending the ISD
    for (let i = 0; i < 6; i++) {
      const built = buildFotgFighterMesh('tie_interceptor', true) ?? buildRogueLiteFighterMesh('tie_interceptor');
      const tieG = built.model;
      this.isdGroup.add(tieG);
      this.ties.push({
        group: tieG,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        fwd: new THREE.Vector3(0, 0, 1),
        hp: 46,
        maxHp: 46,
        alive: true,
        respawnT: 0,
        fireCD: 1.5 + i * 0.4,
        orbitAngle: (i / 6) * Math.PI * 2,
        orbitRadius: 155 + (i % 3) * 45,
        orbitHeight: -35 + (i % 4) * 32,
      });
    }
  }

  private buildAct2IceMoon(): void {
    const g = this.iceMoonGroup;
    g.position.copy(ICE_MOON_CENTER);

    // 1. True Round 3D Spherical Ice Moon (radius 155m, procedurally displaced icy craters, completely 360-deg flyable!)
    const geo = new THREE.IcosahedronGeometry(ICE_MOON_RADIUS, 5);
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(posAttr.count * 3);
    const craterDirs: { dir: THREE.Vector3; rad: number; depth: number }[] = [];
    for (let c = 0; c < 18; c++) {
      const u = this.rnd() * 1.6 - 0.8; // Keep north polar shrine landing cap smooth!
      const th = this.rnd() * Math.PI * 2;
      const sr = Math.sqrt(Math.max(0, 1 - u * u));
      craterDirs.push({
        dir: new THREE.Vector3(Math.cos(th) * sr, u, Math.sin(th) * sr).normalize(),
        rad: 0.16 + this.rnd() * 0.24,
        depth: 3.2 + this.rnd() * 5.2,
      });
    }

    const v = new THREE.Vector3();
    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i);
      const dir = v.clone().normalize();
      // Keep north polar landing cap & shrine smooth (dir.y > 0.92)
      const poleSmooth = smoothstep(0.86, 0.96, dir.y);
      let disp =
        (Math.sin(dir.x * 11 + dir.z * 9) * 2.2 + Math.cos(dir.y * 14 - dir.x * 7) * 1.8) * (1 - poleSmooth);
      let craterRim = 0;
      for (let c = 0; c < craterDirs.length; c++) {
        const cr = craterDirs[c];
        const ang = Math.acos(clamp(dir.dot(cr.dir), -1, 1));
        if (ang < cr.rad) {
          const t = ang / cr.rad;
          disp -= (1 - t * t) * cr.depth * (1 - poleSmooth);
        } else if (ang < cr.rad * 1.32) {
          const t = (ang - cr.rad) / (cr.rad * 0.32);
          const rim = Math.sin(t * Math.PI) * cr.depth * 0.26 * (1 - poleSmooth);
          disp += rim;
          craterRim = Math.max(craterRim, rim);
        }
      }
      // Sculpt subtle obsidian crevasse around polar shrine (local z = -20)
      const shrineDist = Math.hypot(dir.x * ICE_MOON_RADIUS, dir.z * ICE_MOON_RADIUS + 20);
      if (dir.y > 0.85 && shrineDist < 15) {
        disp -= (1 - smoothstep(4, 15, shrineDist)) * 1.45;
      }

      const rFinal = ICE_MOON_RADIUS + disp;
      posAttr.setXYZ(i, dir.x * rFinal, dir.y * rFinal, dir.z * rFinal);

      // Rich glacial blue fissures -> crisp snow white -> frosty cyan rims
      const snowMix = clamp(0.58 + disp * 0.06 + craterRim * 0.14 + poleSmooth * 0.22, 0.15, 1.0);
      colors[i * 3] = lerp(0.32, 0.86, snowMix);
      colors[i * 3 + 1] = lerp(0.58, 0.94, snowMix);
      colors[i * 3 + 2] = lerp(0.84, 1.0, snowMix);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    this.iceMoonMesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.44,
        metalness: 0.14,
      }),
    );
    this.iceMoonMesh.receiveShadow = true;
    g.add(this.iceMoonMesh);

    // 2. Orbiting Polar Aurora Ribbons (emerald-cyan & violet-teal bands curving over both poles)
    const auroraCols = [0x42ffd0, 0x62c4ff, 0x9c68ff];
    for (let a = 0; a < 3; a++) {
      const aGeo = new THREE.CylinderGeometry(
        ICE_MOON_RADIUS + 22 + a * 9,
        ICE_MOON_RADIUS + 26 + a * 9,
        24,
        48,
        1,
        true,
      );
      const aMat = new THREE.MeshBasicMaterial({
        color: auroraCols[a],
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const ribbon = new THREE.Mesh(aGeo, aMat);
      ribbon.position.y = a === 2 ? -18 : 22;
      ribbon.rotation.z = (a - 1) * 0.24;
      ribbon.rotation.x = a * 0.18;
      g.add(ribbon);
      this.iceAuroras.push(ribbon);
    }

    // 3. Polar Landing Pad Beacon (at local (0, +155, +28))
    const localPad = ICE_PAD_POS.clone().sub(ICE_MOON_CENTER);
    this.iceBeaconRing = new THREE.Mesh(
      new THREE.RingGeometry(8.5, 10.2, 36).rotateX(-Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: 0x70f0ff, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    );
    this.iceBeaconRing.position.copy(localPad).add(new THREE.Vector3(0, 0.25, 0));
    g.add(this.iceBeaconRing);

    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.4, 3.6, 120, 16, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x62dcff,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    beam.position.copy(localPad).add(new THREE.Vector3(0, 60, 0));
    g.add(beam);

    // 4. Polar Crystalline Crevasse Shrine & Embedded Bleeding Crimson Sith Lightsaber
    const localShrine = ICE_SHRINE_POS.clone().sub(ICE_MOON_CENTER);
    const shrineG = new THREE.Group();
    shrineG.position.copy(localShrine);

    const obsidianMat = new THREE.MeshStandardMaterial({ color: 0x10131a, roughness: 0.22, metalness: 0.65 });
    const crystalMat = new THREE.MeshStandardMaterial({
      color: 0x58a8d8,
      emissive: 0x1a4870,
      emissiveIntensity: 0.5,
      roughness: 0.18,
      metalness: 0.25,
      transparent: true,
      opacity: 0.82,
    });

    // Obsidian altar pedestal & encircling jagged crystalline spires
    const altar = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 4.2, 1.8, 8), obsidianMat);
    altar.position.y = 0.6;
    shrineG.add(altar);

    for (let k = 0; k < 10; k++) {
      const ang = (k / 10) * Math.PI * 2;
      const rad = 11.5 + (k % 2) * 2.5;
      const spireH = 8 + (k % 3) * 4.5;
      const spire = new THREE.Mesh(new THREE.ConeGeometry(1.8, spireH, 5), k % 2 === 0 ? obsidianMat : crystalMat);
      spire.position.set(Math.cos(ang) * rad, spireH * 0.42, Math.sin(ang) * rad);
      spire.rotation.z = -Math.cos(ang) * 0.22;
      spire.rotation.x = Math.sin(ang) * 0.22;
      shrineG.add(spire);
    }

    // Embedded bleeding crimson Sith lightsaber hovering above the obsidian altar
    this.shrineSaberGroup.position.set(0, 1.85, 0);
    const hilt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.068, 0.56, 12),
      new THREE.MeshStandardMaterial({ color: 0x1b1d24, metalness: 0.88, roughness: 0.24 }),
    );
    const emitter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.06, 0.14, 10),
      new THREE.MeshStandardMaterial({ color: 0x8e2428, metalness: 0.82, roughness: 0.28 }),
    );
    emitter.position.y = 0.30;
    this.shrineBladeInner = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.032, 1.55, 6, 12),
      new THREE.MeshBasicMaterial({ color: 0xffd0d4 }),
    );
    this.shrineBladeInner.position.y = 1.15;
    this.shrineBladeOuter = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.095, 1.62, 6, 12),
      new THREE.MeshBasicMaterial({
        color: 0xff1c24,
        transparent: true,
        opacity: 0.68,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.shrineBladeOuter.position.y = 1.15;

    this.shrineRingA = new THREE.Mesh(
      new THREE.TorusGeometry(2.1, 0.06, 8, 32).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: 0xff2230, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending }),
    );
    this.shrineRingA.position.y = 0.4;
    this.shrineRingB = new THREE.Mesh(
      new THREE.TorusGeometry(3.4, 0.05, 8, 32).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: 0xff2230, transparent: true, opacity: 0.48, blending: THREE.AdditiveBlending }),
    );
    this.shrineRingB.position.y = 0.9;
    this.shrineSaberGroup.add(hilt, emitter, this.shrineBladeInner, this.shrineBladeOuter, this.shrineRingA, this.shrineRingB);
    shrineG.add(this.shrineSaberGroup);

    // Abstract eerie Shadow Master silhouette tease (appears faintly behind the purified crystal!)
    this.shadowGlowMat = new THREE.MeshBasicMaterial({
      color: 0x9c48ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      wireframe: true,
    });
    const cloak = new THREE.Mesh(new THREE.ConeGeometry(1.45, 3.6, 10, 4, true), this.shadowGlowMat);
    cloak.position.set(0, 2.8, -5.2);
    const hood = new THREE.Mesh(new THREE.IcosahedronGeometry(0.62, 1), this.shadowGlowMat);
    hood.position.set(0, 4.7, -5.2);
    const crownRing = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.04, 6, 28), this.shadowGlowMat);
    crownRing.position.set(0, 4.7, -5.4);
    this.shadowSilhouette.add(cloak, hood, crownRing);
    this.shadowSilhouette.visible = false;
    shrineG.add(this.shadowSilhouette);
    g.add(shrineG);

    // 5. Polar Ice Snow Particles
    const snowPos = new Float32Array(ACT2_SNOW_COUNT * 3);
    for (let i = 0; i < ACT2_SNOW_COUNT; i++) {
      this.iceSnowOffsets[i * 3] = (this.rnd() - 0.5) * 70;
      this.iceSnowOffsets[i * 3 + 1] = (this.rnd() - 0.5) * 32;
      this.iceSnowOffsets[i * 3 + 2] = (this.rnd() - 0.5) * 70;
    }
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
    this.iceSnow = new THREE.Points(
      sGeo,
      new THREE.PointsMaterial({ color: 0xdff6ff, size: 0.45, transparent: true, opacity: 0.8 }),
    );
    this.iceSnow.frustumCulled = false;
    this.worldGroup.add(this.iceSnow);
    this.iceSnow.visible = false;
  }

  private buildAct2HyperspaceRing(): void {
    const g = this.ringGroup;
    g.position.copy(RING_POS);

    const frameMat = new THREE.MeshStandardMaterial({ color: 0xbec6d2, roughness: 0.34, metalness: 0.72 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x2c3442, roughness: 0.46, metalness: 0.78 });

    // Massive Outer Hyperspace Docking Ring (radius 24m)
    const outerRing = new THREE.Mesh(new THREE.TorusGeometry(24, 2.3, 14, 48), frameMat);
    const innerTrack = new THREE.Mesh(new THREE.TorusGeometry(19.5, 0.9, 10, 48), darkMat);
    this.ringSpinner.add(outerRing, innerTrack);

    // 8 radial hyperdrive engine pods & glowing emitter rings
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.6, 8.8, 12).rotateX(Math.PI * 0.5), darkMat);
      pod.position.set(Math.cos(ang) * 24, Math.sin(ang) * 24, -1.2);
      this.ringSpinner.add(pod);

      const eMat = new THREE.MeshBasicMaterial({ color: 0x52e0ff });
      this.ringEmitterMats.push(eMat);
      const em = new THREE.Mesh(new THREE.CircleGeometry(1.75, 16), eMat);
      em.position.set(Math.cos(ang) * 24, Math.sin(ang) * 24, -5.7);
      em.rotation.y = Math.PI;
      const emFwd = em.clone();
      emFwd.position.z = 3.4;
      emFwd.rotation.y = 0;
      this.ringSpinner.add(em, emFwd);

      // Structural stabilizer pylons pointing toward central Eta-2 clamp
      if (i % 2 === 0) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(1.1, 14.5, 1.4), frameMat);
        strut.position.set(Math.cos(ang) * 14, Math.sin(ang) * 14, 0);
        strut.rotation.z = ang - Math.PI * 0.5;
        this.ringSpinner.add(strut);
      }
    }
    g.add(this.ringSpinner);

    // Central Eta-2 docking clamp collar & glowing target beacon
    const clampRing = new THREE.Mesh(new THREE.TorusGeometry(6.2, 0.65, 10, 28), darkMat);
    this.ringBeaconMat = new THREE.MeshBasicMaterial({
      color: 0xc25cff,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
    });
    const beacon = new THREE.Mesh(new THREE.TorusGeometry(10.5, 0.35, 8, 36), this.ringBeaconMat);
    g.add(clampRing, beacon);
  }

  private buildAct2StarCluster(): void {
    const g = this.clusterGroup;

    // 0. Rebels-style swirling cosmic maelstrom funnel wrapped around the whole corridor
    this.maelstrom = new StarClusterMaelstrom({
      zStart: CLUSTER_START.z + 360,
      zEnd: TYTHON_POS.z - 640,
      axisX: 0,
      axisY: SPACE_Y + 20,
      rMouth: 640,
      rMid: 560,
      rThroat: 300,
      isMobile: this.game.input.isMobile,
      starCount: 26,
    });
    g.add(this.maelstrom.group);

    // 1. Swirling volumetric dust sprite clouds (umber, bronze-sepia, smoky brown-violet, creamy gold)
    const palettes: [string, string, string][] = [
      ['rgba(232,200,150,0.42)', 'rgba(170,118,64,0.22)', 'rgba(0,0,0,0)'], // Creamy gold
      ['rgba(110,75,48,0.55)', 'rgba(60,40,26,0.3)', 'rgba(0,0,0,0)'], // Bronze-sepia
      ['rgba(96,64,82,0.5)', 'rgba(52,34,44,0.26)', 'rgba(0,0,0,0)'], // Smoky brown-violet
      ['rgba(240,160,56,0.36)', 'rgba(150,84,30,0.2)', 'rgba(0,0,0,0)'], // Amber
    ];
    const cloudTexs = palettes.map(([a, b, c]) => makeSoftGlowTex(a, b, c));

    const cloudCount = this.game.input.isMobile ? 42 : 76;
    for (let i = 0; i < cloudCount; i++) {
      const u = i / cloudCount;
      const wpIdx = Math.min(CLUSTER_WAYPOINTS.length - 1, Math.floor(u * CLUSTER_WAYPOINTS.length));
      const baseWp = CLUSTER_WAYPOINTS[wpIdx];
      const ang = this.rnd() * Math.PI * 2;
      const rad = 115 + this.rnd() * 340;
      const pos = new THREE.Vector3(
        baseWp.x + Math.cos(ang) * rad,
        baseWp.y + (this.rnd() - 0.5) * 320,
        baseWp.z + (this.rnd() - 0.5) * 360,
      );
      const mat = new THREE.SpriteMaterial({
        map: cloudTexs[i % cloudTexs.length],
        transparent: true,
        opacity: 0.52 + this.rnd() * 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const spr = new THREE.Sprite(mat);
      const sz = 210 + this.rnd() * 320;
      spr.scale.set(sz, sz * (0.75 + this.rnd() * 0.45), 1);
      spr.position.copy(pos);
      g.add(spr);
      this.nebulaClouds.push({
        sprite: spr,
        basePos: pos,
        phase: this.rnd() * Math.PI * 2,
        amp: 12 + this.rnd() * 22,
        rotSpd: (this.rnd() - 0.5) * 0.14,
      });
    }

    // 2. Drifting Crystalline Asteroids flanking the serpentine corridor
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x383244, roughness: 0.72, metalness: 0.28 });
    const crystalMat = new THREE.MeshStandardMaterial({
      color: 0xe8b070,
      emissive: 0x6a3a12,
      emissiveIntensity: 0.75,
      roughness: 0.18,
      metalness: 0.4,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xffd068,
      emissive: 0x986416,
      emissiveIntensity: 0.65,
      roughness: 0.22,
      metalness: 0.55,
    });
    const astGeo = new THREE.DodecahedronGeometry(1, 0);

    const astCount = this.game.input.isMobile ? 40 : 68;
    for (let i = 0; i < astCount; i++) {
      const wp = CLUSTER_WAYPOINTS[i % CLUSTER_WAYPOINTS.length];
      const ang = this.rnd() * Math.PI * 2;
      // Leave clean navigable 68m radius corridor around waypoints
      const rad = 74 + this.rnd() * 195;
      const m = new THREE.Mesh(astGeo, i % 4 === 0 ? crystalMat : i % 7 === 0 ? goldMat : rockMat);
      const sc = 8 + this.rnd() * 24;
      m.scale.set(sc * (0.7 + this.rnd() * 0.6), sc * (0.6 + this.rnd() * 0.7), sc * (0.7 + this.rnd() * 0.6));
      m.position.set(
        wp.x + Math.cos(ang) * rad,
        wp.y + Math.sin(ang) * rad * 0.75,
        wp.z + (this.rnd() - 0.5) * 260,
      );
      m.rotation.set(this.rnd() * 6, this.rnd() * 6, this.rnd() * 6);
      g.add(m);
      this.clusterAsteroids.push({
        mesh: m,
        rotSpd: new THREE.Vector3((this.rnd() - 0.5) * 0.45, (this.rnd() - 0.5) * 0.45, (this.rnd() - 0.5) * 0.45),
      });
    }

    // 3. Glowing Plasma Lightning Wisps crackling across the nebula
    const wispCols = [0xffcf62, 0xe8c896, 0xf0a038, 0xfff0d0];
    for (let i = 0; i < 8; i++) {
      const wp = CLUSTER_WAYPOINTS[i % CLUSTER_WAYPOINTS.length];
      const bolt = new GlowingBolt(12, wispCols[i % wispCols.length], 0.65, 3.2, 0xffffff);
      bolt.visible = true;
      g.add(bolt.group);
      const side = i % 2 === 0 ? 1 : -1;
      const a = new THREE.Vector3(wp.x + side * 125, wp.y + 70, wp.z + 60);
      const b = new THREE.Vector3(wp.x + side * 185, wp.y - 65, wp.z - 90);
      this.clusterWisps.push({ bolt, pts: new Float32Array(13 * 3), a, b, timer: i * 0.35 });
    }

    // 4. 6 Golden-Violet Force-Beacon Waypoint Rings
    for (let i = 0; i < CLUSTER_WAYPOINTS.length; i++) {
      const wpPos = CLUSTER_WAYPOINTS[i];
      const wg = new THREE.Group();
      wg.position.copy(wpPos);
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xffd668 : 0xf0a038,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
      });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(28, 1.35, 10, 42), mat);
      const inner = new THREE.Mesh(
        new THREE.TorusGeometry(21, 0.45, 8, 36),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending }),
      );
      wg.add(ring, inner);
      g.add(wg);
      this.clusterWaypoints.push({ group: wg, ring, mat, pos: wpPos });
    }

    // 5. Unknown Regions Whills World of Tython gleaming on the far rim!
    // Photoreal multi-layer GLSL planet: biomes + Beer-Lambert oceans with sun glint, animated cloud
    // shell with projected shadows, Rayleigh Fresnel rim, orbital haze + orbiting Ashla & Bogan.
    this.tythonGroup.position.copy(TYTHON_POS);
    this.tythonPlanet = createTythonPlanet(220, CLUSTER_SUN_DIR, this.game.input.isMobile);
    // Faint high-orbit dust / cloud haze band (replaces the old opaque golden ring)
    this.tythonRing = new THREE.Mesh(
      new THREE.RingGeometry(262, 300, 96).rotateX(Math.PI * 0.42),
      new THREE.MeshBasicMaterial({
        color: 0x9fd8ff,
        transparent: true,
        opacity: 0.08,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.tythonGroup.add(this.tythonPlanet.group, this.tythonRing);
    g.add(this.tythonGroup);
  }

  // ---------------------------------------------------------------------------
  // Setpiece Reset Helpers
  // ---------------------------------------------------------------------------
  private resetAct1ForceProps(): void {
    for (const pr of this.campaignForceProps) {
      pr.pos.copy(pr.home);
      pr.vel.set(0, 0, 0);
      pr.angVel.set(0, 0, 0);
      pr.held = false;
      pr.thrown = false;
      pr.mesh.position.copy(pr.home);
      pr.mesh.rotation.set(0, 0, 0);
    }
  }

  private resetAct1Setpieces(pastBarricade: boolean): void {
    this.resetAct1ForceProps();
    this.barricadeBroken = pastBarricade;
    this.barricadeGroup.visible = !pastBarricade;
    for (const bp of this.barricadePieces) {
      bp.mesh.position.copy(bp.home);
      bp.mesh.rotation.set(0, 0, 0);
      bp.vel.set(0, 0, 0);
      bp.rot.set(0, 0, 0);
    }
    this.barricadeObb.maxY = pastBarricade ? ACT1_FLOOR_Y - 10 : ACT1_FLOOR_Y + 6;
    this.bridgeProgress = 0;
    this.bridgeGroup.position.set(0, ACT1_FLOOR_Y, ACT1_BRIDGE_NORTH_Z - 12);
    this.bridgeBeam.visible = false;
    this.captainDialogueDone = false;
    this.bayDoorOpen = 0;
    this.bayDoorLeft.position.x = -5.1;
    this.bayDoorRight.position.x = 5.1;
    this.bayDoorObb.maxY = ACT1_FLOOR_Y + 8;
  }

  private resetStarDestroyer(): void {
    this.isdGroup.position.copy(ISD_POS);
    this.isdHullMesh.position.set(0, 0, 0);
    this.isdHullMesh.rotation.set(0, this.isdHullMesh.userData.origYaw ?? this.isdHullMesh.rotation.y, 0);
    this.isdHullMesh.visible = true;
    this.isdHullMesh.scale.copy(this.isdHullMesh.userData.origScale ?? this.isdHullMesh.scale);
    if (!this.isdHullMesh.userData.origScale) {
      this.isdHullMesh.userData.origScale = this.isdHullMesh.scale.clone();
      this.isdHullMesh.userData.origYaw = this.isdHullMesh.rotation.y;
    }
    this.isdFlashRing.visible = false;
    this.isdShockRing.visible = false;
    this.isdDestructStage = 0;
    this.isdDestructExplTimer = 0;
    this.isdFireTimer = 1.2;

    for (const s of this.isdSubsystems) {
      s.hp = s.maxHp;
      s.alive = true;
      s.mesh.visible = true;
      s.worldPos.copy(ISD_POS).add(s.localOffset);
      s.smokeAcc = 0;
    }

    for (let i = 0; i < this.ties.length; i++) {
      const t = this.ties[i];
      t.alive = true;
      t.hp = t.maxHp;
      t.respawnT = 0;
      t.orbitAngle = (i / this.ties.length) * Math.PI * 2;
      t.pos.set(
        ISD_POS.x + Math.cos(t.orbitAngle) * t.orbitRadius,
        ISD_POS.y + t.orbitHeight,
        ISD_POS.z + Math.sin(t.orbitAngle) * t.orbitRadius,
      );
      t.group.position.copy(t.pos).sub(ISD_POS);
      t.group.visible = true;
    }
  }

  private resetIceShrine(alreadyPurified: boolean): void {
    this.purifyProgress = alreadyPurified ? 1 : 0;
    this.purifyDialogDone = alreadyPurified;
    this.purifiedWhite = alreadyPurified;
    this.shrineSaberGroup.visible = !alreadyPurified;
    this.shadowSilhouette.visible = false;
    this.shadowGlowMat.opacity = 0;
    this.syncShrineSaberColors(this.purifyProgress);
  }

  private syncShrineSaberColors(u: number): void {
    if (u < 0.5) {
      _colA.copy(_colRed).lerp(_colPink, u * 2);
    } else {
      _colA.copy(_colPink).lerp(_colWhite, (u - 0.5) * 2);
    }
    (this.shrineBladeOuter.material as THREE.MeshBasicMaterial).color.copy(_colA);
    (this.shrineRingA.material as THREE.MeshBasicMaterial).color.copy(_colA);
    (this.shrineRingB.material as THREE.MeshBasicMaterial).color.copy(_colA);
    _colB.copy(_colA).lerp(_colWhite, 0.65);
    (this.shrineBladeInner.material as THREE.MeshBasicMaterial).color.copy(_colB);
  }

  // ---------------------------------------------------------------------------
  // Act I Interactive Triggers (Force Push Barricade, Force Grab Bridge, Dialogue)
  // ---------------------------------------------------------------------------
  private handlePlayerForcePush(origin: THREE.Vector3, dir: THREE.Vector3): void {
    if (!this.active) return;
    if (this.phase === 'act3_tython') {
      this.tythonWorld.handlePlayerForcePush(origin, dir);
      return;
    }
    if (this.phase !== 'act1_push_tutorial' || this.barricadeBroken) return;
    const dist = Math.abs(origin.z - ACT1_BARRICADE_Z);
    if (dist < 16 && dir.z < -0.25) {
      this.barricadeBroken = true;
      this.barricadeObb.maxY = ACT1_FLOOR_Y - 10;
      for (const bp of this.barricadePieces) {
        bp.vel.set((Math.random() - 0.5) * 14, 5 + Math.random() * 8, -22 - Math.random() * 14);
        bp.rot.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
      }
      const burstP = new THREE.Vector3(0, ACT1_FLOOR_Y + 2, ACT1_BARRICADE_Z);
      this.game.fx.burst(burstP, 0x6cecff, 55, 14, { life: 0.6 });
      this.game.fx.burst(burstP, 0xffaa48, 35, 11, { life: 0.55 });
      this.game.audio.spaceExplosion(0.55, burstP);
      this.game.cam.shake(0.52);
      this.game.hud.toast('BARRICADE SHATTERED! Hurl the Order 66 Clones into the abyss!', '#6cecff');
    }
  }

  private openCaptainMoralDialogue(): void {
    this.captainDialogueDone = true;
    this.game.input.exitLock();
    const tree: DialogueTree = {
      id: 'campaign_act1_clone_captain',
      location: 'CORUSCANT LEVEL 1313 // LANDING BAY BULKHEAD',
      startId: 'confront',
      mandatory: true,
      nodes: {
        confront: {
          id: 'confront',
          speaker: 'CLONE CAPTAIN CT-4119 ("GIDEON")',
          title: 'The Inhibitor Chip Fractures',
          text: 'The Clone Captain lowers his DC-15A rifle, trembling beneath his crimson visor. "Master Windu... the chip in my head screams to kill you, yet you saved my platoon on Ryloth. My squad is down the shaft. Tell me why I should open this hangar door."',
          choices: [
            {
              tone: 'light',
              label: 'You are more than a directive, Gideon. Fight the chip - let me survive to end this tyranny.',
              delta: 15,
              flag: 'act1_spared_gideon',
              nextId: 'resp_light',
            },
            {
              tone: 'dark',
              label: 'Step aside or join your brothers in the abyss. The Jedi Order will be avenged.',
              delta: -15,
              flag: 'act1_crushed_gideon',
              nextId: 'resp_dark',
            },
            {
              tone: 'passive',
              label: 'Reach quietly into his mind with the Force and cloud his memory as you unlock the bulkhead.',
              delta: 0,
              flag: 'act1_mindtrick_gideon',
              nextId: 'resp_passive',
            },
          ],
        },
        resp_light: {
          id: 'resp_light',
          speaker: 'CLONE CAPTAIN CT-4119 ("GIDEON")',
          title: 'A Brother Remembered',
          text: 'Gideon keys the override code. The blast doors groan open, revealing your purple Eta-2 Jedi Interceptor. "Go, General. Get off Coruscant before the Star Destroyers lock orbit."',
          choices: [{ tone: 'light', label: 'May the Force be with you, Captain. (Enter Hangar)', delta: 2, nextId: null }],
        },
        resp_dark: {
          id: 'resp_dark',
          speaker: 'MACE WINDU',
          title: 'Vaapad Fury',
          text: 'A telekinetic shockwave slams into the bulkhead console, blowing the blast-door locks apart in a shower of sparks as Gideon staggers clear. The landing bay lies open.',
          choices: [{ tone: 'dark', label: 'Move to the Eta-2 Interceptor. (Enter Hangar)', delta: -2, nextId: null }],
        },
        resp_passive: {
          id: 'resp_passive',
          speaker: 'CLONE CAPTAIN CT-4119 ("GIDEON")',
          title: 'Unseen Departure',
          text: '"Sector clear... opening auxiliary hangar bay." Gideon steps aside, eyes unfocused, as the bulkhead slides smoothly open.',
          choices: [{ tone: 'passive', label: 'Pass quietly into the landing bay. (Enter Hangar)', delta: 0, nextId: null }],
        },
      },
      onComplete: () => {
        this.bayDoorObb.maxY = ACT1_FLOOR_Y - 10;
        this.setPhase('act1_landing_bay');
        this.game.hud.toast('Landing Bay Open! Board your Purple Eta-2 (F / Y)!', '#c48eff');
      },
      onDismiss: () => {
        this.captainDialogueDone = false;
      },
    };
    openDialogue(tree, this.game.audio);
  }

  private openShadowMasterDialogue(): void {
    this.purifyDialogDone = true;
    this.purifiedWhite = true;
    this.shrineSaberGroup.visible = false;
    this.shadowSilhouette.visible = true;
    this.game.input.exitLock();

    // Unlock Purified White kyber crystal and update persistent SaberConfig cleanly!
    const cfg = loadSaberConfig();
    cfg.crystalColor = 'white';
    saveSaberConfig(cfg);
    this.game.player.applySaberConfig(cfg);
    this.game.player.setSaberLocked(false);
    this.game.player.avatar.setSaberOn(true, this.game.audio, this.game.player.pos);

    const tree: DialogueTree = {
      id: 'campaign_act2_shadow_master',
      location: 'ICE MOON CREVASSE // PURIFIED KYBER VISION',
      startId: 'vision',
      mandatory: true,
      nodes: {
        vision: {
          id: 'vision',
          speaker: 'ECHO OF THE SHADOW MASTER',
          title: 'Beyond the Emperor',
          text: 'As the bled crimson smoke dissipates into radiant pure white light, a vast hooded silhouette shimmers inside the crystal prism. "Well done, Mace Windu... You believe Sidious won the galaxy. He is merely a pawn on a far older board. Follow the coordinates burned into this crystal - past the crimson hyperspace lane, into the Unknown Regions."',
          choices: [
            {
              tone: 'light',
              label: 'The Light healed this crystal. Whatever darkness waits in the Unknown Regions, I will confront it.',
              delta: 14,
              flag: 'act2_vision_light',
              nextId: 'coords',
            },
            {
              tone: 'dark',
              label: 'Pawn or master - every Sith puppet will fall before Vaapad.',
              delta: -14,
              flag: 'act2_vision_dark',
              nextId: 'coords',
            },
            {
              tone: 'passive',
              label: 'Study the star-chart imprint silently without answering the phantom voice.',
              delta: 0,
              flag: 'act2_vision_passive',
              nextId: 'coords',
            },
          ],
        },
        coords: {
          id: 'coords',
          speaker: 'MACE WINDU',
          title: 'Uncharted Coordinates Locked',
          text: 'The apparition fades into drifting snow. In your left hand hums a serene, pure white lightsaber - and in your mind glows an uncharted hyperspace route to an ancient Star Cluster. Return to your Eta-2 and dock with the Orbital Hyperspace Ring above.',
          choices: [
            { tone: 'light', label: 'Return to the Purple Eta-2 (Purified White Crystal Unlocked)', delta: 2, nextId: null },
          ],
        },
      },
      onComplete: () => {
        this.shadowSilhouette.visible = false;
        this.saveCheckpoint(4, true);
        this.setPhase('act2_icemoon_takeoff');
        this.game.hud.toast('PURIFIED WHITE SABER UNLOCKED! Board Eta-2 & fly to the Orbital Ring!', '#eef8ff');
      },
      onDismiss: () => {
        this.purifyDialogDone = false;
        this.shadowSilhouette.visible = false;
      },
    };
    openDialogue(tree, this.game.audio);
  }

  // ---------------------------------------------------------------------------
  // Starfighter Targeting & Combat Hooks (wired into Game & Ship)
  // ---------------------------------------------------------------------------
  getEnemyTargets(): { pos: THREE.Vector3; alive: boolean }[] {
    if (!this.active) return [];
    if (this.phase === 'act3_tython') return this.tythonWorld.getEnemyTargets();
    if (this.phase !== 'act2_isd_battle') return [];
    const out: { pos: THREE.Vector3; alive: boolean }[] = [];
    for (const s of this.isdSubsystems) if (s.alive) out.push({ pos: s.worldPos, alive: true });
    for (const t of this.ties) if (t.alive) out.push({ pos: t.pos, alive: true });
    return out;
  }

  bestTarget(pos: THREE.Vector3, fwd: THREE.Vector3, range: number, maxAngle: number): LockableTarget | null {
    if (!this.active) return null;
    if (this.phase === 'act3_tython') return this.tythonWorld.bestTarget(pos, fwd, range, maxAngle);
    if (this.phase !== 'act2_isd_battle') return null;
    let best: LockableTarget | null = null;
    let bestA = maxAngle;
    const zeroVel = _v4.set(0, 0, 0);

    for (const s of this.isdSubsystems) {
      if (!s.alive) continue;
      _v1.copy(s.worldPos).sub(pos);
      const d = _v1.length();
      if (d > range || d < 2) continue;
      const a = fwd.angleTo(_v1.divideScalar(d));
      if (a < bestA) {
        bestA = a;
        best = { pos: s.worldPos, vel: zeroVel, alive: true, isCapitalPart: true };
      }
    }
    for (const t of this.ties) {
      if (!t.alive) continue;
      _v1.copy(t.pos).sub(pos);
      const d = _v1.length();
      if (d > range || d < 2) continue;
      const a = fwd.angleTo(_v1.divideScalar(d));
      if (a < bestA) {
        bestA = a;
        best = { pos: t.pos, vel: t.vel, alive: true };
      }
    }
    return best;
  }

  leadPoint(pos: THREE.Vector3, fwd: THREE.Vector3, boltSpeed: number): { point: THREE.Vector3; angle: number } | null {
    const tgt = this.bestTarget(pos, fwd, 1800, 0.42);
    if (!tgt) return null;
    const d = tgt.pos.distanceTo(pos);
    const pt = tgt.pos.clone();
    if (tgt.vel) pt.addScaledVector(tgt.vel, d / Math.max(100, boltSpeed));
    const angle = fwd.angleTo(pt.clone().sub(pos).normalize());
    return { point: pt, angle };
  }

  checkBoltHit(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (!this.active) return false;
    if (this.phase === 'act3_tython') return this.tythonWorld.checkBoltHit(b, from, to);
    if (this.phase !== 'act2_isd_battle') return false;

    const shieldsAlive = this.isdSubsystems.some(
      (s) => (s.id === 'port_shield' || s.id === 'stbd_shield') && s.alive,
    );

    // 1. Check 5 Star Destroyer Subsystems
    for (const s of this.isdSubsystems) {
      if (!s.alive) continue;
      const hitR = s.radius + (b.kind === 'missile' ? 8.5 : 3.5);
      if (distPointSeg3(s.worldPos, from, to).d < hitR) {
        const mult = s.id === 'command_bridge' && !shieldsAlive ? 1.75 : 1.0;
        const dmg = b.damage * (b.kind === 'missile' ? 2.4 : 1.15) * mult;
        s.hp -= dmg;
        this.game.fx.burst(to, 0xffa848, 16, 12, { life: 0.4, gravity: 0 });
        if (s.hp <= 0) {
          s.alive = false;
          s.mesh.visible = false;
          this.game.fx.burst(s.worldPos, 0xff8028, 72, 26, { life: 0.9, gravity: 0 });
          this.game.fx.flash(s.worldPos, 0xfff0b0, 3.6, 0.35);
          this.game.debris.burst(s.worldPos, 8, 1.8, 45);
          this.game.audio.spaceExplosion(1.35, s.worldPos);
          this.game.cam.shake(0.55);
          this.game.hud.toast(`SUBSYSTEM DESTROYED: ${s.name.toUpperCase()}`, '#ffae58');
          if (this.isdSubsystems.every((sub) => !sub.alive)) {
            this.beginIsdDestructionCutscene();
          }
        }
        return true;
      }
    }

    // 2. Check Imperial TIE Interceptors
    for (const t of this.ties) {
      if (!t.alive) continue;
      const hitR = b.kind === 'missile' ? 11 : 7.2;
      if (distPointSeg3(t.pos, from, to).d < hitR) {
        t.hp -= b.damage * (b.kind === 'missile' ? 2.5 : 1.25);
        this.game.fx.burst(to, 0x70ff90, 12, 8, { life: 0.32, gravity: 0 });
        if (t.hp <= 0) {
          t.alive = false;
          t.group.visible = false;
          t.respawnT = 9.5;
          this.game.fx.burst(t.pos, 0xff7c28, 45, 18, { life: 0.72, gravity: 0 });
          this.game.debris.burst(t.pos, 5, 0.9, 36);
          this.game.audio.spaceExplosion(0.85, t.pos);
          this.game.hud.toast('TIE Interceptor Destroyed!', '#b46cff');
        }
        return true;
      }
    }
    return false;
  }

  private beginIsdDestructionCutscene(): void {
    this.setPhase('act2_isd_destruction');
    this.isdDestructStage = 0;
    this.isdDestructExplTimer = 0;
    for (const t of this.ties) {
      t.alive = false;
      t.group.visible = false;
    }
    this.clearActiveBolts();
    if (this.maceEta2) {
      this.maceEta2.placeFlying(ISD_POS.x + 150, ISD_POS.y + 72, ISD_POS.z + 195, Math.PI * 0.18, 72);
    }
    this.onCutsceneBannerChange?.(
      true,
      'CORUSCANT HIGH ORBIT // IMPERIAL STAR DESTROYER',
      'Primary bridge & reactor breached - chain-reaction explosions tearing bow to stern!',
      'PRESS SPACE / A TO SKIP',
    );
  }

  public syncCameraUniforms(cam: THREE.Camera): void {
    this.syncSkyboxesToCamera(cam);
  }

  public syncSkyboxesToCamera(cam: THREE.Camera): void {
    if (!this.active) return;
    this.spaceBackdropGroup.position.copy(cam.position);
    if (this.phase === 'act3_tython' && this.tythonWorld.active) {
      this.tythonWorld.syncCameraUniforms(cam);
    }
  }

  public syncSunAfterVisuals(): void {
    if (!this.active) return;
    if (this.phase === 'act3_tython' && this.tythonWorld.active) {
      this.tythonWorld.syncSunAfterVisuals();
    }
  }

  // ---------------------------------------------------------------------------
  // Atmosphere Overrides (called in scene.onBeforeRender while campaign is active)
  // ---------------------------------------------------------------------------
  private applyAtmosphereOverrides(): void {
    if (this.phase === 'act3_tython' && this.tythonWorld.active) {
      this.tythonWorld.applyAtmosphereOverrides();
      return;
    }
    const sc = this.game.scene;
    const sun = this.game.world?.sun;
    const hemi = this.game.world?.hemi;

    if (this.act1Group.visible) {
      if (!sc.background || !(sc.background as THREE.Color).isColor) sc.background = new THREE.Color(0x090b14);
      else (sc.background as THREE.Color).setHex(0x090b14);
      this.game.setSceneFog(0x0b0f1b, 0.0085);
      if (sun) {
        sun.color.setHex(0xffb478);
        sun.intensity = 1.45;
      }
      if (hemi) {
        hemi.color.setHex(0x5282b8);
        hemi.groundColor.setHex(0x1e1420);
        hemi.intensity = 1.05;
      }
    } else if (this.clusterGroup.visible) {
      if (!sc.background || !(sc.background as THREE.Color).isColor) sc.background = new THREE.Color(0x0d0907);
      else (sc.background as THREE.Color).setHex(0x0d0907);
      this.game.setSceneFog(0x18110c, 0.00022);
      if (sun) {
        sun.color.setHex(0xffe0a4);
        sun.intensity = 2.4;
      }
      if (hemi) {
        hemi.color.setHex(0xe8c896);
        hemi.groundColor.setHex(0x2a1c12);
        hemi.intensity = 0.95;
      }
    } else {
      // Deep Orbital Space & Spherical Ice Moon
      if (!sc.background || !(sc.background as THREE.Color).isColor) sc.background = new THREE.Color(0x03050c);
      else (sc.background as THREE.Color).setHex(0x03050c);
      this.game.setSceneFog(0x03050c, 0.000005);
      if (sun) {
        sun.color.setHex(0xe8f4ff);
        sun.intensity = 2.55;
      }
      if (hemi) {
        hemi.color.setHex(0x8ec8ff);
        hemi.groundColor.setHex(0x1a263a);
        hemi.intensity = 0.85;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Main Per-Frame Simulation Update
  // ---------------------------------------------------------------------------
  update(dt: number): void {
    if (!this.active) return;
    this.elapsed += dt;
    this.phaseT += dt;

    // Keep space backdrop centered on camera so stars never parallax-clip
    this.spaceBackdropGroup.position.copy(this.game.camera.position);

    // Handle skippable cutscenes cleanly
    const inp = this.game.input;
    const skipPressed = inp.pressed('Space') || inp.pressed('Enter') || inp.padPressed(PAD.A);
    if (this.phaseT > 0.65) this.cutsceneSkipArmed = true;

    // Update Act I environment animations when visible
    if (this.act1Group.visible) {
      this.updateAct1Environment(dt);
    }
    if (this.iceMoonGroup.visible) {
      this.updateIceMoonEnvironment(dt);
    }
    if (this.ringGroup.visible) {
      this.ringSpinner.rotation.z += dt * 0.45;
    }
    if (this.clusterGroup.visible) {
      this.updateStarClusterEnvironment(dt);
    }

    // Handle ship destruction -> smooth respawn at current checkpoint
    const curShip = this.game.activeShip ?? this.maceEta2;
    if (this.game.player.mode === 'ship' && curShip && curShip.state === 'destroyed') {
      this.shipRespawnT += dt;
      if (this.shipRespawnT >= 2.4) {
        this.respawnAtCheckpoint();
      }
      return;
    }

    switch (this.phase) {
      case 'act1_intro_cutscene':
        this.updateAct1IntroCutscene(dt, skipPressed);
        break;
      case 'act1_push_tutorial':
        this.updateAct1PushTutorial(dt);
        break;
      case 'act1_grab_and_gaps':
        this.updateAct1GrabAndGaps(dt);
        break;
      case 'act1_landing_bay':
        this.updateAct1LandingBay(dt);
        break;
      case 'act1_shaft_ascent':
        this.updateAct1ShaftAscent();
        break;
      case 'act2_isd_cutscene':
        this.updateAct2IsdCutscene(dt, skipPressed);
        break;
      case 'act2_isd_battle':
        this.updateAct2IsdBattle(dt);
        break;
      case 'act2_isd_destruction':
        this.updateAct2IsdDestruction(dt, skipPressed);
        break;
      case 'act2_icemoon_approach':
        this.updateAct2IceMoonApproach();
        break;
      case 'act2_icemoon_shrine':
        this.updateAct2IceMoonShrine(dt);
        break;
      case 'act2_icemoon_takeoff':
        this.updateAct2IceMoonTakeoff();
        break;
      case 'act2_ring_approach':
        this.updateAct2RingApproach();
        break;
      case 'act2_ring_lockin':
        this.updateAct2RingLockin(dt);
        break;
      case 'act2_red_hyperspace':
        this.updateAct2RedHyperspace(dt);
        break;
      case 'act2_star_cluster':
        this.updateAct2StarCluster();
        break;
      case 'act2_finale_cutscene':
        this.updateAct2FinaleCutscene(dt, skipPressed);
        break;
      case 'act3_tython':
        this.tythonWorld.update(dt);
        break;
      case 'complete':
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Act I Phase Handlers
  // ---------------------------------------------------------------------------
  private updateAct1Environment(dt: number): void {
    // Lower traffic arteries
    for (const tr of this.trafficStreams) {
      tr.mesh.position.z += tr.speed * dt;
      if (tr.speed < 0 && tr.mesh.position.z < tr.minZ) tr.mesh.position.z = tr.maxZ;
      else if (tr.speed > 0 && tr.mesh.position.z > tr.maxZ) tr.mesh.position.z = tr.minZ;
    }

    // Falling rain around camera
    const fp = this.game.focusPos();
    const posAttr = this.act1Rain.geometry.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    for (let i = 0; i < ACT1_RAIN_COUNT; i++) {
      this.act1RainOffsets[i * 3 + 1] -= 28 * dt;
      if (this.act1RainOffsets[i * 3 + 1] < -17) this.act1RainOffsets[i * 3 + 1] += 34;
      const rx = fp.x + this.act1RainOffsets[i * 3];
      const ry = fp.y + this.act1RainOffsets[i * 3 + 1];
      const rz = fp.z + this.act1RainOffsets[i * 3 + 2];
      const b = i * 6;
      arr[b] = rx;
      arr[b + 1] = ry;
      arr[b + 2] = rz;
      arr[b + 3] = rx;
      arr[b + 4] = ry + 1.15;
      arr[b + 5] = rz;
    }
    posAttr.needsUpdate = true;

    // Barricade flying pieces physics after shatter
    if (this.barricadeBroken && this.barricadeGroup.visible) {
      let anyVisible = false;
      for (const bp of this.barricadePieces) {
        bp.vel.y -= 22 * dt;
        bp.mesh.position.addScaledVector(bp.vel, dt);
        bp.mesh.rotation.x += bp.rot.x * dt;
        bp.mesh.rotation.y += bp.rot.y * dt;
        bp.mesh.rotation.z += bp.rot.z * dt;
        if (bp.mesh.position.y > -65) anyVisible = true;
      }
      if (!anyVisible) this.barricadeGroup.visible = false;
    }

    // Crackling electrified conduit arcs in gaps
    for (let i = 0; i < this.conduitBolts.length; i++) {
      const cb = this.conduitBolts[i];
      cb.bolt.setArc(cb.a, cb.b, cb.pts, 0.55, 0.35, 0.9);
    }

    // Sliding landing bay blast doors
    if (this.captainDialogueDone && this.bayDoorOpen < 1) {
      this.bayDoorOpen = Math.min(1, this.bayDoorOpen + dt * 1.1);
      this.bayDoorLeft.position.x = -5.1 - this.bayDoorOpen * 8.2;
      this.bayDoorRight.position.x = 5.1 + this.bayDoorOpen * 8.2;
    }

    // Pulse landing pad beacon & ambient neon lights
    this.padBeaconRing.rotation.z += dt * 0.9;
    this.fxLightA.color.setHex(0x60d8ff);
    this.fxLightA.position.set(fp.x, ACT1_FLOOR_Y + 6, Math.max(-110, Math.min(165, fp.z - 8)));
    this.fxLightA.intensity = 2.4;
    this.fxLightB.color.setHex(0xb85cff);
    this.fxLightB.position.set(ACT1_SHIP_PAD.x, ACT1_FLOOR_Y + 6, ACT1_SHIP_PAD.z);
    this.fxLightB.intensity = 3.2;

    // Eliminate Order 66 Clones hurled off the catwalk into the abyss!
    for (const e of this.game.enemies.ground) {
      if (e.alive && e.pos.y < ACT1_FLOOR_Y - 7) {
        e.damage(999, this.game.player.pos);
        this.game.hud.toast('Trooper hurled into the Coruscant Abyss!', '#6ee8ff');
      }
    }

    // Safety net if Mace falls off catwalk -> zap & quick-recover onto nearest safe walkway
    const p = this.game.player;
    if (p.mode === 'foot' && !p.dead && p.pos.y < ACT1_FLOOR_Y - 12) {
      const safeZ = p.pos.z > 38 ? 58 : p.pos.z > -4 ? 10 : p.pos.z > -20 ? -9 : -30;
      p.place(0, safeZ, Math.PI, ACT1_FLOOR_Y + 4);
      p.takeDamage(14);
      this.game.hud.toast('Pulled back onto the catwalk via the Force!', '#80e4ff');
    }
  }

  private updateAct1IntroCutscene(dt: number, skipPressed: boolean): void {
    const dur = 6.2;
    this.onCutsceneBannerChange?.(
      true,
      'MACE WINDU // CORUSCANT LEVEL 1313',
      'The Republic is ash... my right hand severed, my lightsaber gone. Only the Force remains.',
      'PRESS SPACE / A TO SKIP',
    );
    const u = smoothstep(0, dur, this.phaseT);
    const cam = this.game.camera;
    cam.position.set(
      lerp(18, 3.6, u),
      lerp(ACT1_FLOOR_Y + 26, ACT1_FLOOR_Y + 2.4, u),
      lerp(144, ACT1_START.z + 4.8, u),
    );
    cam.lookAt(ACT1_START.x, ACT1_FLOOR_Y + 1.35, ACT1_START.z - 2.0);
    this.game.player.footFrame(dt);

    if (this.phaseT >= dur || (this.cutsceneSkipArmed && skipPressed)) {
      this.setPhase('act1_push_tutorial');
      this.game.hud.toast('ACT I-A: Use Force Push (F / LMB) to shatter the barricade!', '#70e8ff');
    }
  }

  private updateAct1PushTutorial(_dt: number): void {
    const p = this.game.player;
    const aliveClones = this.game.enemies.ground.filter((e) => e.alive).length;
    if (this.barricadeBroken && (aliveClones <= 1 || p.pos.z < 64)) {
      this.saveCheckpoint(1, true);
      p.forcePower = 2; // Auto-select Force Grab for Bridge Tutorial!
      this.setPhase('act1_grab_and_gaps');
      this.game.hud.toast('ACT I-B: Hold F / R2 (Force Grab) to pull the Catwalk Bridge!', '#70f0ff');
    }
  }

  private updateAct1GrabAndGaps(dt: number): void {
    const p = this.game.player;
    const inp = this.game.input;

    // Force Grab / Pull retractable Catwalk Bridge Span
    if (this.bridgeProgress < 1 && p.pos.z < 68 && p.pos.z > 24) {
      const pullHeld = inp.down('KeyF') || inp.down('KeyV') || inp.mouseDown(1) || inp.pad.rt > 0.4;
      if (pullHeld) {
        this.bridgeProgress = Math.min(1, this.bridgeProgress + dt * 0.58);
        const zCur = lerp(ACT1_BRIDGE_NORTH_Z - 12, (ACT1_BRIDGE_NORTH_Z + ACT1_BRIDGE_SOUTH_Z) * 0.5, this.bridgeProgress);
        this.bridgeGroup.position.set(0, ACT1_FLOOR_Y, zCur);

        const handPos = p.pos.clone().add(new THREE.Vector3(0, 1.35, -0.5));
        const anchorPos = new THREE.Vector3(0, ACT1_FLOOR_Y + 0.4, zCur + 12);
        this.bridgeBeam.visible = true;
        this.bridgeBeam.setArc(handPos, anchorPos, this.bridgeBeamPts, 0.25, 0.32, 1.1);
        if (Math.random() < 0.25) {
          this.game.fx.burst(anchorPos, 0x62e8ff, 4, 5, { life: 0.3 });
          this.game.audio.forceGripHum();
        }
        if (this.bridgeProgress >= 1) {
          this.bridgeBeam.visible = false;
          this.game.audio.clash();
          this.game.cam.shake(0.28);
          this.game.hud.toast('Bridge Locked! Use Force Jump / Flash across the conduit gaps!', '#6cecff');
        }
      } else {
        this.bridgeBeam.visible = false;
      }
    } else {
      this.bridgeBeam.visible = false;
    }

    // Trigger Moral Dialogue with Clone Captain CT-4119
    if (!this.captainDialogueDone && !isDialogueOpen()) {
      const d = p.pos.distanceTo(ACT1_CAPTAIN_POS);
      if (d < 6.5 || (d < 11.5 && (inp.pressed('KeyF') || inp.padPressed(PAD.Y)))) {
        this.openCaptainMoralDialogue();
      }
    }
  }

  private updateAct1LandingBay(_dt: number): void {
    const p = this.game.player;
    if (p.mode === 'ship' && this.maceEta2 && this.maceEta2.state === 'flying') {
      this.setPhase('act1_shaft_ascent');
      this.game.hud.toast('Climb up through the neon extraction shaft into Coruscant Orbit!', '#c48eff');
    }
  }

  private updateAct1ShaftAscent(): void {
    const s = this.maceEta2;
    if (!s) return;
    if (s.pos.y > ACT1_FLOOR_Y + 130 || s.pos.distanceTo(ACT1_SHIP_PAD) > 165) {
      // Transition cleanly into Act II-A: Orbital Star Destroyer Ambush!
      this.act1Group.visible = false;
      this.spaceBackdropGroup.visible = true;
      this.isdGroup.visible = true;
      this.resetStarDestroyer();
      this.saveCheckpoint(2, true);
      this.boardEta2Flying(ISD_PLAYER_START, Math.PI, 85);
      this.setPhase('act2_isd_cutscene');
    }
  }

  // ---------------------------------------------------------------------------
  // Act II-A: Imperial Star Destroyer Hyperspace Emergence, Battle & Destruction
  // ---------------------------------------------------------------------------
  private updateAct2IsdCutscene(dt: number, skipPressed: boolean): void {
    const dur = 5.4;
    this.onCutsceneBannerChange?.(
      true,
      'CORUSCANT HIGH ORBIT // IMPERIAL INTERDICTOR GROUP',
      'An Imperial Star Destroyer tears out of hyperspace straight across your escape vector!',
      'PRESS SPACE / A TO SKIP',
    );
    const cam = this.game.camera;
    const s = this.maceEta2!;

    // Keep Mace's Eta-2 cruising steadily forward
    s.pos.set(0, SPACE_Y, ISD_PLAYER_START.z - this.phaseT * 18);
    s.sync();

    if (this.phaseT < 1.8) {
      // Heroic front-three-quarter framing of Mace's Purple Eta-2 before the ISD snaps in!
      this.isdHullMesh.visible = false;
      for (const sub of this.isdSubsystems) sub.mesh.visible = false;
      cam.position.set(s.pos.x + 14, s.pos.y + 4.5, s.pos.z - 16);
      cam.lookAt(s.pos);
    } else {
      // Colossal Imperial Star Destroyer snaps out of hyperspace in blinding cyan flash!
      const emergeU = clamp((this.phaseT - 1.8) / 0.72, 0, 1);
      const easeOut = 1 - Math.pow(1 - emergeU, 3);
      if (!this.isdHullMesh.visible) {
        this.isdHullMesh.visible = true;
        for (const sub of this.isdSubsystems) sub.mesh.visible = true;
        this.isdFlashRing.visible = true;
        this.game.audio.hyperspaceExit();
        this.game.audio.playHyperspaceExitSting();
        this.game.hud.flare('#94f0ff', 0.92, 0.5, 0.5, 0.45);
        this.game.cam.shake(0.55);
      }
      this.isdGroup.position.set(ISD_POS.x, ISD_POS.y, lerp(ISD_POS.z - 900, ISD_POS.z, easeOut));
      this.isdFlashRing.scale.setScalar(1 + emergeU * 6.5);
      (this.isdFlashRing.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - emergeU * 1.1);

      const camU = smoothstep(1.8, dur, this.phaseT);
      cam.position.set(
        lerp(s.pos.x - 16, s.pos.x + 12, camU),
        lerp(s.pos.y + 8, s.pos.y + 16, camU),
        lerp(s.pos.z + 24, s.pos.z + 32, camU),
      );
      cam.lookAt(this.isdGroup.position.x, this.isdGroup.position.y + 15, this.isdGroup.position.z);
    }

    this.fxLightA.color.setHex(0x88e8ff);
    this.fxLightA.position.copy(this.isdGroup.position).add(new THREE.Vector3(0, 35, 110));
    this.fxLightA.intensity = this.phaseT >= 1.8 ? 4.5 : 0;

    if (this.phaseT >= dur || (this.cutsceneSkipArmed && skipPressed)) {
      this.isdGroup.position.copy(ISD_POS);
      this.isdHullMesh.visible = true;
      this.isdFlashRing.visible = false;
      for (const sub of this.isdSubsystems) {
        sub.mesh.visible = true;
        sub.worldPos.copy(ISD_POS).add(sub.localOffset);
      }
      this.setPhase('act2_isd_battle');
      this.game.hud.toast('Destroy all 5 Imperial Star Destroyer Subsystems!', '#ff9852');
    }
  }

  private updateAct2IsdBattle(dt: number): void {
    const s = this.maceEta2;
    if (!s) return;

    // Spin subsystem targeting rings & emit damage smoke
    for (const sub of this.isdSubsystems) {
      if (!sub.alive) continue;
      sub.worldPos.copy(ISD_POS).add(sub.localOffset);
      sub.ringMesh.rotation.z += dt * 1.8;
      sub.ringMesh.lookAt(this.game.camera.position);
      if (sub.hp < sub.maxHp * 0.6) {
        sub.smokeAcc += dt;
        if (sub.smokeAcc >= 0.22) {
          sub.smokeAcc = 0;
          this.game.fx.burst(sub.worldPos, 0xff762a, 2, 7, { life: 0.42, gravity: 0 });
        }
      }
    }

    // ISD dorsal/ventral green turbolaser volleys
    this.isdFireTimer -= dt;
    if (this.isdFireTimer <= 0 && s.pos.distanceTo(ISD_POS) < 950) {
      this.isdFireTimer = 0.95;
      const aliveSub = this.isdSubsystems.find((sub) => sub.alive);
      const fireFrom = (aliveSub ? aliveSub.worldPos : ISD_POS).clone();
      fireFrom.x += (Math.random() - 0.5) * 40;
      _v1.copy(s.pos).sub(fireFrom).normalize();
      _v1.x += (Math.random() - 0.5) * 0.08;
      _v1.y += (Math.random() - 0.5) * 0.08;
      _v1.normalize().multiplyScalar(360);
      this.game.bolts.fire(fireFrom, _v1, 'enemy', { color: 0x42ff62, damage: 6, length: 24, width: 2.4, life: 3.0 });
      this.game.audio.turbolaser(fireFrom);
    }

    // Update patrolling/attacking Imperial TIE Interceptors
    for (let i = 0; i < this.ties.length; i++) {
      const t = this.ties[i];
      if (!t.alive) {
        t.respawnT -= dt;
        if (t.respawnT <= 0) {
          t.alive = true;
          t.hp = t.maxHp;
          t.group.visible = true;
          t.pos.set(ISD_POS.x + (i - 3) * 35, ISD_POS.y - 24, ISD_POS.z + 20);
        }
        continue;
      }
      t.orbitAngle += dt * (0.48 + (i % 3) * 0.12);
      const goalX = ISD_POS.x + Math.cos(t.orbitAngle) * t.orbitRadius;
      const goalY = ISD_POS.y + t.orbitHeight + Math.sin(t.orbitAngle * 2) * 26;
      const goalZ = ISD_POS.z + Math.sin(t.orbitAngle) * t.orbitRadius;
      // Gently weave toward player when close
      _v1.set(goalX, goalY, goalZ);
      if (t.pos.distanceTo(s.pos) < 340) {
        _v1.lerp(s.pos, 0.35);
      }
      _v2.copy(_v1).sub(t.pos);
      if (_v2.lengthSq() > 1) _v2.normalize();
      t.fwd.lerp(_v2, Math.min(1, dt * 2.6)).normalize();
      t.vel.copy(t.fwd).multiplyScalar(78);
      t.pos.addScaledVector(t.vel, dt);
      t.group.position.copy(t.pos).sub(ISD_POS);
      // Matrix4.lookAt(eye, target) aims local +Z from target toward eye; FotG TIE Interceptors are
      // modeled nose-forward along +Z, so eye = pos + fwd and target = pos flies them nose-first.
      _m1.lookAt(_v3.copy(t.pos).add(t.fwd), t.pos, _up);
      _q1.setFromRotationMatrix(_m1);
      t.group.quaternion.copy(_q1);

      t.fireCD -= dt;
      if (t.fireCD <= 0 && t.pos.distanceTo(s.pos) < 360) {
        t.fireCD = 1.65 + (i % 3) * 0.35;
        _v3.copy(s.pos).sub(t.pos).normalize();
        if (_v3.dot(t.fwd) > 0.45) {
          this.game.bolts.fire(t.pos, _v3.multiplyScalar(420), 'enemy', { color: 0x42ff62, damage: 5, length: 16, width: 1.5, life: 2.2 });
          this.game.audio.tieLaser(t.pos);
        }
      }
    }

    this.fxLightA.color.setHex(0xb458ff);
    this.fxLightA.position.copy(s.pos);
    this.fxLightA.intensity = 1.6;
    this.fxLightB.color.setHex(0xff5238);
    this.fxLightB.position.copy(ISD_POS).add(new THREE.Vector3(0, 40, 20));
    this.fxLightB.intensity = 3.0;
  }

  private updateAct2IsdDestruction(dt: number, skipPressed: boolean): void {
    const dur = 6.2;
    const cam = this.game.camera;
    const s = this.maceEta2!;

    // Mace's Purple Eta-2 banks triumphantly away from the dying Star Destroyer
    s.pos.x += dt * 32;
    s.pos.y += dt * 10;
    s.pos.z -= dt * 38;
    s.sync();

    // Dramatic wide chase angle framing both Mace's Eta-2 and the detonating Star Destroyer
    const u = smoothstep(0, dur, this.phaseT);
    cam.position.set(
      lerp(ISD_POS.x + 210, ISD_POS.x + 310, u),
      lerp(ISD_POS.y + 92, ISD_POS.y + 135, u),
      lerp(ISD_POS.z + 250, ISD_POS.z + 340, u),
    );
    cam.lookAt(ISD_POS.x, ISD_POS.y + 12, ISD_POS.z);

    // Stage 1 (0..2.4s): Sequential bow-to-stern internal explosions
    if (this.phaseT < 2.5) {
      this.isdDestructExplTimer -= dt;
      if (this.isdDestructExplTimer <= 0) {
        this.isdDestructExplTimer = 0.24;
        const frac = clamp(this.phaseT / 2.4, 0, 1);
        const ez = lerp(120, -110, frac);
        const ep = new THREE.Vector3(
          ISD_POS.x + (Math.random() - 0.5) * 60,
          ISD_POS.y + (Math.random() - 0.3) * 35,
          ISD_POS.z + ez,
        );
        this.game.fx.burst(ep, 0xff8428, 48, 26, { life: 0.85, gravity: 0 });
        this.game.fx.flash(ep, 0xfff0b0, 3.2, 0.25);
        this.game.debris.burst(ep, 6, 2.2, 48);
        this.game.audio.spaceExplosion(1.1, ep);
        this.game.cam.shake(0.38);
      }
      this.isdHullMesh.rotation.z += dt * 0.08;
    }

    // Stage 2 (2.5s): Colossal Command Bridge detonation & hull breakup!
    if (this.phaseT >= 2.5 && this.isdDestructStage === 0) {
      this.isdDestructStage = 1;
      const bridgeP = ISD_POS.clone().add(new THREE.Vector3(0, 42, -68));
      this.game.fx.burst(bridgeP, 0xffaa38, 120, 48, { life: 1.4, gravity: 0 });
      this.game.fx.burst(ISD_POS, 0x70e8ff, 80, 42, { life: 1.2, gravity: 0 });
      this.game.fx.flash(ISD_POS, 0xffffff, 8.0, 0.55);
      this.game.debris.burst(ISD_POS, 12, 3.6, 68);
      this.game.audio.spaceExplosion(2.2, ISD_POS);
      this.game.hud.flare('#ffc878', 0.95, 0.5, 0.5, 0.65);
      this.game.cam.shake(0.85);
      this.isdShockRing.visible = true;
      this.isdShockRing.scale.setScalar(1);
    }

    // Stage 3 (2.5..6.2s): Expanding massive shockwave ring & shattering hull fade
    if (this.isdDestructStage >= 1) {
      const su = clamp((this.phaseT - 2.5) / 3.2, 0, 1);
      this.isdShockRing.scale.setScalar(1 + su * 14);
      (this.isdShockRing.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - su) * 0.9);
      this.isdHullMesh.rotation.z += dt * 0.24;
      this.isdHullMesh.rotation.x += dt * 0.12;
      this.isdHullMesh.position.y -= dt * 16;
      if (su > 0.65) this.isdHullMesh.visible = false;
    }

    this.fxLightB.color.setHex(0xff8c30);
    this.fxLightB.position.copy(ISD_POS);
    this.fxLightB.intensity = this.phaseT >= 2.5 ? Math.max(0, 6.5 * (1 - (this.phaseT - 2.5) / 3.5)) : 3.5;

    if (this.phaseT >= dur || (this.cutsceneSkipArmed && skipPressed)) {
      this.isdGroup.visible = false;
      this.isdShockRing.visible = false;
      this.iceMoonGroup.visible = true;
      this.ringGroup.visible = true;
      this.resetIceShrine(false);
      this.saveCheckpoint(3, true);
      this.boardEta2Flying(new THREE.Vector3(0, SPACE_Y + 250, -2840), Math.PI, 95);
      this.setPhase('act2_icemoon_approach');
      this.game.hud.toast('ACT II-B: Fly to the Spherical Ice Moon and land at the Polar Shrine!', '#8ee8ff');
    }
  }

  // ---------------------------------------------------------------------------
  // Act II-B: True Spherical 3D Ice Moon & Sith Saber Purification
  // ---------------------------------------------------------------------------
  private updateIceMoonEnvironment(dt: number): void {
    for (let i = 0; i < this.iceAuroras.length; i++) {
      this.iceAuroras[i].rotation.y += dt * (0.14 + i * 0.05) * (i % 2 === 0 ? 1 : -1);
    }
    this.iceBeaconRing.rotation.z += dt * 1.1;

    if (this.shrineSaberGroup.visible) {
      this.shrineSaberGroup.position.y = 1.85 + Math.sin(this.elapsed * 2.6) * 0.14;
      this.shrineRingA.rotation.z += dt * 2.2;
      this.shrineRingB.rotation.z -= dt * 1.6;
    }

    if (this.shadowSilhouette.visible) {
      this.shadowSilhouette.rotation.y += dt * 0.6;
      this.shadowGlowMat.opacity = 0.35 + Math.sin(this.elapsed * 4.5) * 0.14;
    }

    const onMoonFoot = this.game.player.mode === 'foot' && this.phase === 'act2_icemoon_shrine';
    this.iceSnow.visible = onMoonFoot || this.phase === 'act2_icemoon_takeoff';
    if (this.iceSnow.visible) {
      const fp = this.game.focusPos();
      const posAttr = this.iceSnow.geometry.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < ACT2_SNOW_COUNT; i++) {
        this.iceSnowOffsets[i * 3 + 1] -= 3.8 * dt;
        this.iceSnowOffsets[i * 3] += Math.sin(this.elapsed + i) * 1.2 * dt;
        if (this.iceSnowOffsets[i * 3 + 1] < -16) this.iceSnowOffsets[i * 3 + 1] += 32;
        arr[i * 3] = fp.x + this.iceSnowOffsets[i * 3];
        arr[i * 3 + 1] = fp.y + this.iceSnowOffsets[i * 3 + 1];
        arr[i * 3 + 2] = fp.z + this.iceSnowOffsets[i * 3 + 2];
      }
      posAttr.needsUpdate = true;
    }

    // Shrine crystal light modulation (Crimson Red -> Pale Pink -> Pure White)
    this.fxLightA.color.setHex(0x64dcff);
    this.fxLightA.position.copy(ICE_PAD_POS).add(new THREE.Vector3(0, 12, 0));
    this.fxLightA.intensity = 2.6;
    this.fxLightB.color.copy(_colA);
    this.fxLightB.position.copy(ICE_SHRINE_POS).add(new THREE.Vector3(0, 3.2, 0));
    this.fxLightB.intensity = this.shrineSaberGroup.visible ? 3.8 : 2.2;
  }

  private updateAct2IceMoonApproach(): void {
    const s = this.maceEta2;
    if (!s || this.game.player.mode !== 'ship') return;
    const dist = s.pos.distanceTo(ICE_PAD_POS);
    const landPressed = this.game.input.pressed('KeyF') || this.game.input.padPressed(PAD.Y);

    // Smooth polar shrine landing transition when pressing F/Y within 72m or grazing pad
    if ((dist < 72 && landPressed) || dist < 18) {
      s.placeLanded(ICE_PAD_POS.x, ICE_PAD_POS.z, Math.PI, ICE_PAD_POS.y + 10);
      const p = this.game.player;
      // v0.22.8: route through forceFoot() so the avatar root/body transforms left over from the
      // cockpit pose are reset and Mace's 3rd-person skin is upright & visible on the first foot frame.
      this.game.forceFoot();
      s.occupied = false;
      this.game.activeShip = null;
      p.mode = 'foot';
      p.avatar.setVisible(true);
      p.setSaberLocked(!this.purifiedWhite);
      if (this.maceSkin) p.avatar.setMaceWinduSkin(this.maceSkin, true);
      p.place(ICE_PAD_POS.x, ICE_PAD_POS.z - 8, Math.PI, ICE_PAD_POS.y + 12);
      p.respawnPoint.set(ICE_PAD_POS.x, ICE_PAD_POS.y, ICE_PAD_POS.z - 8);
      this.game.cam.resetUp();
      this.setPhase('act2_icemoon_shrine');
      this.game.hud.toast('Enter the Polar Obsidian Crevasse and purify the Sith crystal!', '#ff8496');
    }
  }

  private updateAct2IceMoonShrine(dt: number): void {
    const p = this.game.player;
    const inp = this.game.input;
    if (this.purifyDialogDone || isDialogueOpen()) return;

    // Keep player safely inside polar ice cap radius
    const dx = p.pos.x - ICE_MOON_CENTER.x;
    const dz = p.pos.z - ICE_MOON_CENTER.z;
    const r = Math.hypot(dx, dz);
    if (r > 58) {
      p.pos.x = ICE_MOON_CENTER.x + (dx / r) * 58;
      p.pos.z = ICE_MOON_CENTER.z + (dz / r) * 58;
    }

    const dist = p.pos.distanceTo(ICE_SHRINE_POS);
    const channelHeld = dist < 8.5 && (inp.down('KeyF') || inp.down('KeyV') || inp.pad.rt > 0.4 || inp.padDown(PAD.Y));

    if (channelHeld) {
      this.purifyProgress = Math.min(1, this.purifyProgress + dt / 3.1);
      this.syncShrineSaberColors(this.purifyProgress);

      // Swirls of dark crimson smoke pouring out of the bleeding Sith crystal into the cold air!
      this.purifySmokeAcc += dt;
      if (this.purifySmokeAcc >= 0.06) {
        this.purifySmokeAcc = 0;
        const bladeP = ICE_SHRINE_POS.clone().add(new THREE.Vector3(0, 2.5, 0));
        this.game.fx.burst(bladeP, this.purifyProgress < 0.65 ? 0x6a0a14 : 0xffb8d4, 5, 5.5, { life: 0.72, gravity: -3.2 });
        this.game.fx.burst(bladeP, this.purifyProgress > 0.55 ? 0xeef8ff : 0xff2836, 3, 4.2, { life: 0.5, gravity: -2.0 });
        this.game.audio.forceGripHum();
      }
      this.game.cam.shake(0.08 + this.purifyProgress * 0.14);

      if (this.purifyProgress >= 1) {
        // Pure White harmonic purification burst!
        const burstP = ICE_SHRINE_POS.clone().add(new THREE.Vector3(0, 2.4, 0));
        this.game.fx.burst(burstP, 0xeef8ff, 95, 16, { life: 0.95, gravity: 0 });
        this.game.fx.flash(burstP, 0xffffff, 5.5, 0.45);
        this.game.hud.flare('#eef8ff', 0.95, 0.5, 0.5, 0.55);
        this.game.audio.dialogueChime('light');
        this.game.cam.shake(0.42);
        this.openShadowMasterDialogue();
      }
    }
  }

  private updateAct2IceMoonTakeoff(): void {
    const p = this.game.player;
    const s = this.maceEta2;
    if (!s) return;
    if (p.mode === 'ship' && s.state === 'flying') {
      this.iceSnow.visible = false;
      this.setPhase('act2_ring_approach');
      this.game.hud.toast('Fly into the Orbital Hyperspace Docking Ring above the Ice Moon!', '#c48eff');
    }
  }

  // ---------------------------------------------------------------------------
  // Act II-C: Orbital Hyperspace Ring -> RED Hyperspace -> Star Cluster Nebula
  // ---------------------------------------------------------------------------
  private updateAct2RingApproach(): void {
    const s = this.maceEta2;
    if (!s) return;
    const pulse = 0.65 + Math.sin(this.elapsed * 5) * 0.35;
    this.ringBeaconMat.opacity = pulse;
    this.fxLightA.color.setHex(0xc460ff);
    this.fxLightA.position.copy(RING_POS);
    this.fxLightA.intensity = 3.8;
    this.fxLightB.intensity = 0;

    if (s.pos.distanceTo(RING_POS) < 28) {
      this.redJumpSwapped = false;
      this.setPhase('act2_ring_lockin');
      this.game.audio.targetLock();
      this.game.hud.toast('DOCKING RING ENGAGED - LOCKING UNKNOWN REGIONS COORDINATES!', '#ff6274');
    }
  }

  private updateAct2RingLockin(dt: number): void {
    const dur = 1.85;
    const s = this.maceEta2!;
    const u = smoothstep(0, dur, this.phaseT);

    // Smoothly snap Purple Eta-2 into the docking ring clamp socket
    s.pos.lerp(RING_POS, Math.min(1, dt * 6));
    s.placeFlying(s.pos.x, s.pos.y, s.pos.z, Math.PI, 45);
    s.sync();

    // Charge ring emitters from cyan -> blazing crimson-scarlet
    _colA.setHex(0x52e0ff).lerp(_colRed, u);
    for (const em of this.ringEmitterMats) em.color.copy(_colA);
    this.ringBeaconMat.color.copy(_colA);
    this.ringSpinner.rotation.z += dt * (1.5 + u * 6.5);

    const cam = this.game.camera;
    cam.position.set(RING_POS.x + lerp(32, 16, u), RING_POS.y + lerp(12, 6, u), RING_POS.z + lerp(44, 24, u));
    cam.lookAt(RING_POS);

    this.onCutsceneBannerChange?.(
      true,
      'ORBITAL HYPERSPACE RING // UNKNOWN REGIONS JUMP',
      'Uncharted coordinates locked. Engaging crimson hyperdrive lane...',
      '',
    );

    if (this.phaseT >= dur) {
      this.setPhase('act2_red_hyperspace');
      this.game.hyperspace.trigger(2.6, 0.9, 'red');
    }
  }

  private updateAct2RedHyperspace(_dt: number): void {
    const s = this.maceEta2!;
    // Keep camera smoothly trailing Mace's Purple Eta-2 inside the roaring Crimson Red Hyperspace Tunnel!
    this.game.camera.position.set(s.pos.x, s.pos.y + 3.6, s.pos.z + 11.5);
    this.game.camera.lookAt(s.pos.x, s.pos.y + 0.5, s.pos.z - 60);

    // Mid-tunnel while completely enclosed in opaque crimson plasma: swap Ice Moon -> Star Cluster Nebula!
    if (!this.redJumpSwapped && this.phaseT >= 1.35) {
      this.redJumpSwapped = true;
      this.iceMoonGroup.visible = false;
      this.ringGroup.visible = false;
      this.clusterGroup.visible = true;
      this.clusterWpIdx = 0;
      s.placeFlying(CLUSTER_START.x, CLUSTER_START.y, CLUSTER_START.z, Math.PI, 105);
      this.game.player.pos.copy(s.pos);
    }

    if (!this.game.hyperspace.isActive() && this.phaseT > 3.2) {
      this.setPhase('act2_star_cluster');
      this.game.hud.toast('STAR CLUSTER NEBULA - Follow the Golden-Violet Force Beacons!', '#ffd670');
    }
  }

  private updateStarClusterEnvironment(dt: number): void {
    for (let i = 0; i < this.nebulaClouds.length; i++) {
      const c = this.nebulaClouds[i];
      c.sprite.position.y = c.basePos.y + Math.sin(this.elapsed * 0.45 + c.phase) * c.amp;
      c.sprite.material.rotation += c.rotSpd * dt;
    }
    for (let i = 0; i < this.clusterAsteroids.length; i++) {
      const a = this.clusterAsteroids[i];
      a.mesh.rotation.x += a.rotSpd.x * dt;
      a.mesh.rotation.y += a.rotSpd.y * dt;
      a.mesh.rotation.z += a.rotSpd.z * dt;
    }
    for (let i = 0; i < this.clusterWisps.length; i++) {
      const w = this.clusterWisps[i];
      w.timer -= dt;
      const flashOn = Math.sin(this.elapsed * 2.4 + i * 1.7) > 0.35;
      w.bolt.visible = flashOn;
      if (flashOn && w.timer <= 0) {
        w.timer = 0.14;
        w.bolt.setArc(w.a, w.b, w.pts, 14, 18, 1.0);
      }
    }
    for (let i = 0; i < this.clusterWaypoints.length; i++) {
      const wp = this.clusterWaypoints[i];
      const active = i === this.clusterWpIdx;
      wp.group.visible = i >= this.clusterWpIdx;
      wp.ring.rotation.z += dt * (active ? 2.2 : 0.7);
      wp.mat.opacity = active ? 0.85 + Math.sin(this.elapsed * 6) * 0.15 : 0.3;
    }
    this.tythonRing.rotation.z += dt * 0.08;
    this.tythonPlanet?.update(this.elapsed);
    this.maelstrom?.update(this.elapsed);

    const fp = this.game.focusPos();
    this.fxLightA.color.setHex(0xffd072);
    this.fxLightA.position.set(fp.x + 20, fp.y + 18, fp.z - 40);
    this.fxLightA.intensity = 2.8;
    this.fxLightB.color.setHex(0xc8803c);
    this.fxLightB.position.set(fp.x - 25, fp.y - 12, fp.z - 60);
    this.fxLightB.intensity = 2.4;
  }

  private updateAct2StarCluster(): void {
    const s = this.maceEta2;
    if (!s) return;
    const curWp = CLUSTER_WAYPOINTS[this.clusterWpIdx];
    if (!curWp) return;

    if (s.pos.distanceTo(curWp) < 54) {
      this.game.fx.burst(curWp, 0xffdc78, 45, 22, { life: 0.75, gravity: 0 });
      this.game.audio.dialogueChime('light');
      this.clusterWpIdx++;
      if (this.clusterWpIdx >= CLUSTER_WAYPOINTS.length) {
        // Reached far rim of nebula overlooking Tython!
        this.saveCheckpoint(4, false, true);
        this.setPhase('act2_finale_cutscene');
        this.onCutsceneBannerChange?.(
          true,
          'UNKNOWN REGIONS // TYTHON - WORLD OF THE WHILLS',
          'Beyond the crimson nebula rises ancient Tython. The path to the Shadow Master begins...',
          'PRESS SPACE / A TO CONTINUE',
        );
      } else {
        this.game.hud.toast(
          `Force Beacon ${this.clusterWpIdx}/${CLUSTER_WAYPOINTS.length} Cleared!`,
          '#ffd878',
        );
      }
    }
  }

  private updateAct2FinaleCutscene(dt: number, skipPressed: boolean): void {
    const dur = 5.2;
    const s = this.maceEta2!;
    const cam = this.game.camera;
    const u = smoothstep(0, dur, this.phaseT);

    // Glide Mace's Purple Eta-2 serenely toward radiant Tython
    s.pos.set(0, SPACE_Y + 25, lerp(-7640, -7820, u));
    s.placeFlying(s.pos.x, s.pos.y, s.pos.z, Math.PI, 65);
    s.sync();

    cam.position.set(lerp(-18, 22, u), s.pos.y + lerp(5, 11, u), s.pos.z + lerp(22, 30, u));
    cam.lookAt(TYTHON_POS.x, TYTHON_POS.y, TYTHON_POS.z);

    if (this.phaseT >= dur || (this.cutsceneSkipArmed && skipPressed)) {
      // Transition seamlessly from Act II Tython Rim straight into Act III: Explorable Planet Tython!
      this.stageAtCheckpoint(5, false);
      this.game.hud.toast('ACT III: WELCOME TO TYTHON - WORLD OF THE WHILLS!', '#90f4ff');
    }
  }
}
