import * as THREE from 'three';
import type { Game } from '../game';
import { clamp, distPointSeg3, lerp, mulberry32, smoothstep } from '../core/math';
import { PAD } from '../core/input';
import type { MusicTrack } from '../core/audio';
import { loadSaberConfig, saveSaberConfig } from '../core/saberConfig';
import {
  attachCapitalEngineGlows,
  buildFotgFighterMesh,
  cloneFotgModel,
  loadFotgModel,
} from '../entities/fotgModels';
import { buildRogueLiteFighterMesh } from '../entities/shipMeshes';
import { loadMaceWinduSource, MaceWinduSkin } from '../entities/maceWindu';
import { buildStaticHangarCloneGuard, loadCloneTrooperSource } from '../entities/cloneTrooper';
import { createTythonPlanet, type TythonPlanetHandle } from '../fx/celestialBodies';
import { GlowingBolt } from '../fx/lightning';
import { StarClusterMaelstrom } from '../fx/starClusterMaelstrom';
import { openDialogue, isDialogueOpen, type DialogueTree } from '../ui/dialogue';
import type { ForceProp } from '../world/builders';
import { applyPbrSurface } from '../world/pbrMaterials';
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
  { cp: 1, act: 1, stageTag: 'ACT I-B', label: 'Act I-B: Abyss Conduit Trench & Landing Bay' },
  { cp: 2, act: 2, stageTag: 'ACT II-A', label: 'Act II-A: Orbital Venator & V-Wing Ambush' },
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
  | 'act1_coruscant_flight'
  | 'act2_hyperspace_cruise'
  | 'act2_isd_cutscene'
  | 'act2_isd_battle'
  | 'act2_isd_destruction'
  | 'act2_icemoon_approach'
  | 'act2_icemoon_shrine'
  | 'act2_icemoon_takeoff'
  | 'act2_ring_approach'
  | 'act2_ring_lockin'
  | 'act2_blue_ring_hyperspace'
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
  smokeAcc: number;
}

interface VenatorChunk {
  group: THREE.Group;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  fractureOff: THREE.Vector3;
}

interface CampaignBarricade {
  z: number;
  group: THREE.Group;
  obb: OBB;
  broken: boolean;
  pieces: { mesh: THREE.Mesh; vel: THREE.Vector3; rot: THREE.Vector3; home: THREE.Vector3 }[];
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

// Expanded Act I Coruscant Depths & Skyline coordinates (~620m trench + 2.8km flight corridor)
const ACT1_FLOOR_Y = 24;
const ACT1_START = new THREE.Vector3(0, ACT1_FLOOR_Y, 336);
const ACT1_BARRICADE_Z = 276;
const ACT1_BARRICADE2_Z = 178;
const ACT1_BRIDGE_SOUTH_Z = 166;
const ACT1_BRIDGE_NORTH_Z = 132;
const ACT1_CAPTAIN_POS = new THREE.Vector3(0, ACT1_FLOOR_Y, -124);
const ACT1_BAY_DOOR_Z = -144;
const ACT1_SHIP_PAD = new THREE.Vector3(0, ACT1_FLOOR_Y, -214);

const ACT1_FLIGHT_GATES: readonly THREE.Vector3[] = [
  new THREE.Vector3(0, 290, -560),
  new THREE.Vector3(145, 340, -1040),
  new THREE.Vector3(-165, 395, -1540),
  new THREE.Vector3(130, 445, -2060),
  new THREE.Vector3(-115, 480, -2580),
  new THREE.Vector3(0, 510, -3080),
];

// Act II Space & Republic Venator coordinates (spacious orbital approach)
const SPACE_Y = 1450;
const ISD_POS = new THREE.Vector3(0, SPACE_Y + 26, -4200);
const ISD_PLAYER_START = new THREE.Vector3(0, SPACE_Y, -3420);

// Act II-B Spherical 3D Ice Moon coordinates (185m radius, 90m pad-to-shrine glacial canyon)
const ICE_MOON_CENTER = new THREE.Vector3(0, SPACE_Y, -6200);
const ICE_MOON_RADIUS = 185;
const ICE_PAD_LOCAL_X = 0;
const ICE_PAD_LOCAL_Z = 52;
const ICE_SHRINE_LOCAL_X = 0;
const ICE_SHRINE_LOCAL_Z = -38;

function iceMoonLocalY(lx: number, lz: number): number {
  const rSq = lx * lx + lz * lz;
  const capMax = ICE_MOON_RADIUS - 4;
  if (rSq >= capMax * capMax) return -400;
  let y = Math.sqrt(ICE_MOON_RADIUS * ICE_MOON_RADIUS - rSq);
  const sx = lx - ICE_SHRINE_LOCAL_X;
  const sz = lz - ICE_SHRINE_LOCAL_Z;
  const sd = Math.hypot(sx, sz);
  if (sd < 18) {
    y -= (1 - smoothstep(5, 18, sd)) * 1.45;
  }
  return y;
}

const ICE_PAD_LOCAL_Y = iceMoonLocalY(ICE_PAD_LOCAL_X, ICE_PAD_LOCAL_Z);
const ICE_SHRINE_LOCAL_Y = iceMoonLocalY(ICE_SHRINE_LOCAL_X, ICE_SHRINE_LOCAL_Z);
const ICE_PAD_POS = new THREE.Vector3(
  ICE_MOON_CENTER.x + ICE_PAD_LOCAL_X,
  ICE_MOON_CENTER.y + ICE_PAD_LOCAL_Y,
  ICE_MOON_CENTER.z + ICE_PAD_LOCAL_Z,
);
const ICE_SHRINE_POS = new THREE.Vector3(
  ICE_MOON_CENTER.x + ICE_SHRINE_LOCAL_X,
  ICE_MOON_CENTER.y + ICE_SHRINE_LOCAL_Y,
  ICE_MOON_CENTER.z + ICE_SHRINE_LOCAL_Z,
);

// Act II-C Distant Golden Hyperspace Ring & Expanded Star Cluster Nebula coordinates
const RING_POS = new THREE.Vector3(0, SPACE_Y + 980, -7380);
const CLUSTER_START = new THREE.Vector3(0, SPACE_Y, -8900);
const TYTHON_POS = new THREE.Vector3(0, SPACE_Y + 60, -12900);
/** Star-cluster key light direction (toward the sun) for the procedural Tython planet & moons. */
const CLUSTER_SUN_DIR = new THREE.Vector3(0.55, 0.32, 0.77).normalize();

const CLUSTER_WAYPOINTS: readonly THREE.Vector3[] = [
  new THREE.Vector3(0, SPACE_Y + 20, -9280),
  new THREE.Vector3(175, SPACE_Y + 64, -9680),
  new THREE.Vector3(-155, SPACE_Y - 22, -10100),
  new THREE.Vector3(160, SPACE_Y + 55, -10520),
  new THREE.Vector3(-140, SPACE_Y + 14, -10940),
  new THREE.Vector3(120, SPACE_Y + 46, -11360),
  new THREE.Vector3(-95, SPACE_Y + 16, -11780),
  new THREE.Vector3(0, SPACE_Y + 28, -12180),
];

const ACT1_RAIN_COUNT = 420;
const ACT2_SNOW_COUNT = 280;

function makeSoftGlowTex(innerRgba: string, midRgba: string, outerRgba: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
    g.addColorStop(0, innerRgba);
    g.addColorStop(0.45, midRgba);
    g.addColorStop(1, outerRgba);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCoruscantDeckTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1f2632';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#131820';
    ctx.lineWidth = 3;
    for (let i = 0; i <= 256; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 256);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(256, i);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(130, 165, 205, 0.14)';
    for (let y = 8; y < 256; y += 64) {
      for (let x = 8; x < 256; x += 64) {
        ctx.fillRect(x, y, 48, 3);
        ctx.fillRect(x, y + 44, 48, 2);
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 18);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCoruscantFacadeTex(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const mc = document.createElement('canvas');
  const ec = document.createElement('canvas');
  mc.width = ec.width = 128;
  mc.height = ec.height = 256;
  const mctx = mc.getContext('2d');
  const ectx = ec.getContext('2d');
  if (mctx && ectx) {
    mctx.fillStyle = '#141926';
    mctx.fillRect(0, 0, 128, 256);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, 128, 256);
    const rnd = mulberry32(1313);
    for (let y = 6; y < 250; y += 10) {
      mctx.fillStyle = '#1e2536';
      mctx.fillRect(0, y - 2, 128, 2);
      for (let x = 8; x < 120; x += 12) {
        const lit = rnd();
        if (lit > 0.38) {
          const warm = lit > 0.72;
          const col = warm ? '#ffad58' : '#7ae2ff';
          mctx.fillStyle = col;
          ectx.fillStyle = col;
          mctx.fillRect(x, y, 7, 5);
          ectx.fillRect(x, y, 7, 5);
        }
      }
    }
  }
  const map = new THREE.CanvasTexture(mc);
  const emissive = new THREE.CanvasTexture(ec);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  emissive.wrapS = emissive.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, 3);
  emissive.repeat.set(1, 3);
  map.colorSpace = THREE.SRGBColorSpace;
  emissive.colorSpace = THREE.SRGBColorSpace;
  return { map, emissive };
}

function makeIceMoonTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#a8d4ee';
    ctx.fillRect(0, 0, 256, 256);
    const rnd = mulberry32(7731);
    for (let i = 0; i < 65; i++) {
      ctx.strokeStyle = i % 3 === 0 ? 'rgba(32, 72, 114, 0.45)' : 'rgba(220, 246, 255, 0.38)';
      ctx.lineWidth = 1 + rnd() * 2.5;
      ctx.beginPath();
      let px = rnd() * 256;
      let py = rnd() * 256;
      ctx.moveTo(px, py);
      for (let s = 0; s < 4; s++) {
        px += (rnd() - 0.5) * 70;
        py += (rnd() - 0.5) * 70;
        ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeObsidianStoneTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#151922';
    ctx.fillRect(0, 0, 256, 256);
    const rnd = mulberry32(9904);
    for (let i = 0; i < 90; i++) {
      ctx.strokeStyle = i % 4 === 0 ? 'rgba(104, 188, 232, 0.28)' : 'rgba(38, 46, 62, 0.55)';
      ctx.lineWidth = 1 + rnd() * 2.2;
      ctx.beginPath();
      const x0 = rnd() * 256;
      const y0 = rnd() * 256;
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + (rnd() - 0.5) * 64, y0 + (rnd() - 0.5) * 64);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildVenatorBreakupChunks(source: THREE.Object3D, hullScale: number): VenatorChunk[] {
  const specs: { vel: [number, number, number]; rot: [number, number, number]; frac: [number, number, number] }[] = [
    { vel: [0, 7, 20], rot: [0.14, 0.04, 0.07], frac: [0, 2, 72] },
    { vel: [-24, -8, 4], rot: [-0.08, -0.06, 0.24], frac: [-28, 0, -10] },
    { vel: [24, 6, -5], rot: [0.09, 0.05, -0.25], frac: [28, 0, -10] },
    { vel: [5, 25, -14], rot: [-0.26, 0.16, 0.12], frac: [0, 22, -110] },
    { vel: [-6, -18, -22], rot: [0.18, -0.14, -0.16], frac: [0, -14, -145] },
  ];
  const chunks: VenatorChunk[] = specs.map((sp) => {
    const grp = new THREE.Group();
    grp.visible = false;
    return {
      group: grp,
      vel: new THREE.Vector3(sp.vel[0], sp.vel[1], sp.vel[2]),
      rotVel: new THREE.Vector3(sp.rot[0], sp.rot[1], sp.rot[2]),
      fractureOff: new THREE.Vector3(sp.frac[0], sp.frac[1], sp.frac[2]),
    };
  });

  const vTmp = new THREE.Vector3();
  source.updateMatrixWorld(true);
  const invSourceWorld = new THREE.Matrix4().copy(source.matrixWorld).invert();
  const relMat = new THREE.Matrix4();
  let slicedMeshes = 0;

  source.traverse((obj) => {
    const srcMesh = obj as THREE.Mesh;
    if (!srcMesh.isMesh || !srcMesh.geometry) return;
    const geo = srcMesh.geometry;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos || pos.count < 3) return;
    const idx = geo.getIndex();

    relMat.multiplyMatrices(invSourceWorld, srcMesh.matrixWorld);
    const bucketIndices: number[][] = [[], [], [], [], []];
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      vTmp.set(
        (pos.getX(i0) + pos.getX(i1) + pos.getX(i2)) / 3,
        (pos.getY(i0) + pos.getY(i1) + pos.getY(i2)) / 3,
        (pos.getZ(i0) + pos.getZ(i1) + pos.getZ(i2)) / 3,
      ).applyMatrix4(relMat);
      // Map centroid back to canonical 420m Venator space before partitioning bow/wings/bridge/stern
      const cx = vTmp.x * hullScale;
      const cy = vTmp.y * hullScale;
      const cz = vTmp.z * hullScale;
      const b =
        cz >= 65 ? 0 :
        cz > -85 ? (cx <= 0 ? 1 : 2) :
        cy >= 0 ? 3 : 4;
      bucketIndices[b].push(i0, i1, i2);
    }

    for (let b = 0; b < 5; b++) {
      if (bucketIndices[b].length === 0) continue;
      const subGeo = new THREE.BufferGeometry();
      for (const attrName of Object.keys(geo.attributes)) {
        subGeo.setAttribute(attrName, geo.attributes[attrName]);
      }
      subGeo.setIndex(bucketIndices[b]);
      subGeo.computeBoundingSphere();
      const m = new THREE.Mesh(subGeo, srcMesh.material);
      relMat.multiplyMatrices(invSourceWorld, srcMesh.matrixWorld);
      m.position.setFromMatrixPosition(relMat).multiplyScalar(hullScale);
      m.quaternion.setFromRotationMatrix(relMat);
      const localScale = new THREE.Vector3();
      relMat.decompose(_v1, _q1, localScale);
      m.scale.copy(localScale).multiplyScalar(hullScale);
      chunks[b].group.add(m);
      slicedMeshes++;
    }
  });

  if (slicedMeshes === 0) {
    const steelMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0xb6bec8, roughness: 0.44, metalness: 0.56 }),
      'imperialSteel',
      { repeatX: 4, repeatY: 4 },
    );
    const sizes: [number, number, number, number, number, number][] = [
      [46, 20, 105, 0, 0, 130],
      [52, 18, 150, -40, 0, -10],
      [52, 18, 150, 40, 0, -10],
      [52, 34, 58, 0, 24, -125],
      [86, 30, 105, 0, -14, -150],
    ];
    for (let b = 0; b < 5; b++) {
      const [sx, sy, sz, px, py, pz] = sizes[b];
      const plate = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), steelMat);
      plate.position.set(px, py, pz);
      chunks[b].group.add(plate);
    }
  }
  return chunks;
}

/**
 * Story Campaign Engine: "Escape the Order" - Acts I & II
 * - Playable Mace Windu (mace_windu.glb) with missing left forearm stump wrap
 * - Act I: Expanded Coruscant Depths (Level 1313) Force Tutorial + Moral Dialogue + Eta-2 Skyline Flight -> Blue Hyperspace
 * - Act II-A: Republic Venator Hyperspace Emergence, V-Wing Dogfight & 5-Part Physical Hull Breakup
 * - Act II-B: True Round 3D Spherical Ice Moon + Red-to-White Sith Saber Purification + Solid Crystal Shrine Colliders
 * - Act II-C: Distant Golden Hyperspace Docking Ring -> Crimson Red Hyperspace Tunnel -> Star Cluster -> Tython Rim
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
  private worldGroupMounted = false;
  private assetsReadyPromise: Promise<void> | null = null;
  private assetsReadyModeKey = '';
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
  private bayDoorObb!: OBB;
  private act1Walkables: THREE.Mesh[] = [];
  private iceObbs: OBB[] = [];
  private iceWalkables: THREE.Mesh[] = [];
  private campaignForceProps: ForceProp[] = [];
  private savedMeridianForceProps: ForceProp[] | null = null;
  private savedSceneBeforeRender: THREE.Scene['onBeforeRender'] | null = null;

  // Act I interactive setpieces & Coruscant skyline flight
  private barricades: CampaignBarricade[] = [];
  private bridgeGroup = new THREE.Group();
  private bridgeProgress = 0; // 0 = retracted, 1 = extended
  private bridgeBeam!: GlowingBolt;
  private bridgeBeamPts = new Float32Array(11 * 3);
  private conduitBolts: { bolt: GlowingBolt; pts: Float32Array; a: THREE.Vector3; b: THREE.Vector3 }[] = [];
  private captainGroup = new THREE.Group();
  private captainFallback = new THREE.Group();
  private captainSkinGroup: THREE.Group | null = null;
  private captainSkinPromise: Promise<void> | null = null;
  private captainDialogueDone = false;
  private bayDoorLeft!: THREE.Mesh;
  private bayDoorRight!: THREE.Mesh;
  private bayDoorOpen = 0;
  private trafficStreams: TrafficStream[] = [];
  private act1Rain!: THREE.LineSegments;
  private act1RainOffsets = new Float32Array(ACT1_RAIN_COUNT * 3);
  private padBeaconRing!: THREE.Mesh;
  private act1FlightGates: { group: THREE.Group; ring: THREE.Mesh; mat: THREE.MeshBasicMaterial; pos: THREE.Vector3 }[] = [];
  private act1FlightGateIdx = 0;
  private act1PatrolWings: CampaignTie[] = [];
  private blueJumpSwapped = false;

  // Act II-A Republic Venator & V-Wing Interceptors
  private venatorGlbAttached = false;
  private isdHullMesh!: THREE.Object3D;
  private venatorChunks: VenatorChunk[] = [];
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
  private ringJumpSwapped = false;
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
    new THREE.Vector3(-4.4, ACT1_FLOOR_Y, 260),
    new THREE.Vector3(4.5, ACT1_FLOOR_Y, 254),
    new THREE.Vector3(-4.2, ACT1_FLOOR_Y, 234),
    new THREE.Vector3(4.2, ACT1_FLOOR_Y, 224),
    new THREE.Vector3(-5.0, ACT1_FLOOR_Y, 200),
    new THREE.Vector3(4.8, ACT1_FLOOR_Y, 192),
    new THREE.Vector3(-3.8, ACT1_FLOOR_Y, 122),
    new THREE.Vector3(4.0, ACT1_FLOOR_Y, 112),
    new THREE.Vector3(-3.6, ACT1_FLOOR_Y, 82),
    new THREE.Vector3(3.8, ACT1_FLOOR_Y, 72),
    new THREE.Vector3(-4.2, ACT1_FLOOR_Y, 40),
    new THREE.Vector3(4.0, ACT1_FLOOR_Y, 30),
    new THREE.Vector3(-4.6, ACT1_FLOOR_Y, -24),
    new THREE.Vector3(4.6, ACT1_FLOOR_Y, -46),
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
    const isTythonOnly = this.freeRoamMode || this.phase === 'act3_tython';
    const modeKey = `${isTythonOnly ? 'tython' : 'full'}:${this.game.isUltraLowGraphics ? 'ul' : 'std'}`;
    if (this.assetsReadyPromise && this.assetsReadyModeKey === modeKey) {
      return this.assetsReadyPromise;
    }
    this.assetsReadyModeKey = modeKey;
    const job = (async () => {
      const lowMem = this.game.isMobileGraphics || this.game.input.isMobile;
      if (!this.maceSkin) {
        const src = await loadMaceWinduSource(lowMem);
        if (src) {
          this.maceSkin = new MaceWinduSkin(src, lowMem);
        }
      }
      if (this.active && this.maceSkin) {
        const useDroid = this.phase === 'act3_tython' && (this.tythonWorld.progress.droidArmEquipped || this.freeRoamMode);
        this.game.player.avatar.setMaceWinduSkin(this.maceSkin, !useDroid);
        if (useDroid) this.maceSkin.setProstheticDroidArm(true);
      }
      if (this.maceEta2 && !(this.game.isUltraLowGraphics && this.game.shipCamMode !== 'cockpit')) {
        await this.maceEta2.preloadCockpit();
      }
      const readyJobs: Promise<unknown>[] = [];
      if (!isTythonOnly) {
        // Act I Coruscant Guard & Act II Republic Venator: warm caches behind loading screen on all devices
        readyJobs.push(
          loadCloneTrooperSource('clone_p2', lowMem),
          this.ensureCaptainSkin(),
          this.game.enemies.ensureTrooperSkinsReady(),
          loadFotgModel('venator', lowMem).then((venModel) => {
            if (venModel && this.built && !this.venatorGlbAttached) {
              this.attachVenatorHull(venModel);
            }
          }),
        );
      }
      if (isTythonOnly || !lowMem) {
        if (lowMem && readyJobs.length > 0) {
          await Promise.all(readyJobs);
          await this.tythonWorld.preloadAssets();
          return;
        }
        readyJobs.push(this.tythonWorld.preloadAssets());
      }
      if (readyJobs.length > 0) {
        await Promise.all(readyJobs);
      }
    })();
    this.assetsReadyPromise = job;
    return job;
  }

  /** Swap Captain CT-4119's placeholder for the real posed Phase II Coruscant Guard clone skin (once). */
  private ensureCaptainSkin(): Promise<void> {
    if (!this.captainSkinPromise) {
      this.captainSkinPromise = buildStaticHangarCloneGuard('clone_p2', this.game.input.isMobile)
        .then((skinGroup) => {
          if (!skinGroup) return;
          skinGroup.name = 'CaptainCT4119CloneSkin';
          this.captainSkinGroup = skinGroup;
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
      this.phase === 'act2_hyperspace_cruise' ||
      this.phase === 'act2_isd_cutscene' ||
      this.phase === 'act2_isd_destruction' ||
      this.phase === 'act2_ring_lockin' ||
      this.phase === 'act2_blue_ring_hyperspace' ||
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
      this.phase === 'act1_shaft_ascent' ||
      this.phase === 'act1_coruscant_flight'
    ) {
      return 'campaign_intro';
    }
    if (
      this.phase === 'act2_hyperspace_cruise' ||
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
      if (this.bridgeProgress < 0.94 && p.pos.z < 182 && p.pos.z > 128) {
        return `Hold <b>${fBtn}</b> (Force Grab) to yank the 34m Catwalk Bridge Span across the abyss`;
      }
      if (!this.captainDialogueDone && p.pos.distanceTo(ACT1_CAPTAIN_POS) < 12.5) {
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
        const bar1 = this.barricades[0];
        const bar2 = this.barricades[1];
        if (bar1 && !bar1.broken) {
          return {
            act: 1,
            stageTag: 'ACT I-A // FORCE-ONLY TUTORIAL',
            title: 'Force Push the Blast Barricade',
            detail: `No lightsaber. Select PUSH (Q/E) and press ${fKey} to shatter the barricade blocking Level 1313.`,
            waypoint: new THREE.Vector3(0, ACT1_FLOOR_Y + 2.0, bar1.z),
            waypointLabel: 'BARRICADE 1',
            completed: false,
          };
        }
        if (bar2 && !bar2.broken) {
          return {
            act: 1,
            stageTag: 'ACT I-A // FOUNDRY TRENCH',
            title: 'Break the Inner Security Barricade',
            detail: `Hurl the Clone Troopers (${aliveClones} remaining) and Force Push (${fKey}) through the lower security barrier.`,
            waypoint: new THREE.Vector3(0, ACT1_FLOOR_Y + 2.0, bar2.z),
            waypointLabel: 'BARRICADE 2',
            completed: false,
          };
        }
        return {
          act: 1,
          stageTag: 'ACT I-A // FOUNDRY TRENCH',
          title: 'Advance to the Chasm Catwalk',
          detail: `Clear the Order 66 squad (${aliveClones} remaining) and advance to the edge of the collapsed bridge span.`,
          waypoint: new THREE.Vector3(0, ACT1_FLOOR_Y + 2.0, ACT1_BRIDGE_SOUTH_Z + 4),
          waypointLabel: 'CHASM EDGE',
          completed: false,
        };
      }
      case 'act1_grab_and_gaps':
        if (this.bridgeProgress < 0.94) {
          return {
            act: 1,
            stageTag: 'ACT I-B // FORCE GRAB TUTORIAL',
            title: 'Pull the 34m Catwalk Bridge Span',
            detail: 'Select GRAB (Q/E) and hold F or R2 while facing the retracted bridge span across the abyss.',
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
            title: 'Cross the 3 Conduit Gaps & Confront Gideon',
            detail: 'Use Force Double Jump (Space x2) and Flash Speed across the energized conduit chasms toward the Hidden Hangar bulkhead.',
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
          detail: 'Press F / Y to board the Purple Eta-2, then press Space / A to lift off into the extraction shaft.',
          waypoint: ACT1_SHIP_PAD.clone().add(new THREE.Vector3(0, 3.0, 0)),
          waypointLabel: 'ETA-2',
          completed: false,
        };
      case 'act1_shaft_ascent':
        return {
          act: 1,
          stageTag: 'ACT I-B // CORUSCANT ESCAPE',
          title: 'Climb Out of the Hangar Shaft',
          detail: 'Fly upward through the neon extraction shaft (Space / Shift Boost) into the Coruscant skyline!',
          waypoint: new THREE.Vector3(0, 235, ACT1_SHIP_PAD.z),
          waypointLabel: 'SKYLINE EXIT',
          completed: false,
        };
      case 'act1_coruscant_flight': {
        const curGate = ACT1_FLIGHT_GATES[Math.min(this.act1FlightGateIdx, ACT1_FLIGHT_GATES.length - 1)];
        return {
          act: 1,
          stageTag: 'ACT I-C // CORUSCANT FLIGHT TUTORIAL',
          title: `Navigate Coruscant Skyline (${this.act1FlightGateIdx}/${ACT1_FLIGHT_GATES.length})`,
          detail: 'Master banking, Shift Boost, LMB Laser Cannons & E Missiles while flying through the Sky Gates toward orbit jump!',
          progressLabel: 'SKY GATES CLEARED',
          progressPct: Math.round((this.act1FlightGateIdx / ACT1_FLIGHT_GATES.length) * 100),
          waypoint: curGate.clone(),
          waypointLabel: `SKY GATE ${this.act1FlightGateIdx + 1}`,
          completed: false,
        };
      }
      case 'act2_hyperspace_cruise':
        return {
          act: 2,
          stageTag: 'ACT II-A // HYPERSPACE TRANSIT',
          title: 'Blue Hyperspace Jump',
          detail: 'Traveling along the emergency hyperspace vector out of Coruscant system...',
          waypoint: null,
          completed: false,
        };
      case 'act2_isd_cutscene':
        return {
          act: 2,
          stageTag: act2Stage,
          title: 'Republic Venator Dropping from Hyperspace',
          detail: 'An Order 66 Republic Venator Star Destroyer and V-Wing squadron intercept your lane!',
          waypoint: null,
          completed: false,
        };
      case 'act2_isd_battle': {
        const aliveSubs = this.isdSubsystems.filter((s) => s.alive);
        const destroyed = this.isdSubsystems.length - aliveSubs.length;
        const nextSub = aliveSubs[0] ?? null;
        return {
          act: 2,
          stageTag: 'ACT II-A // VENATOR BLOCKADE',
          title: `Cripple Venator Hull Zones (${destroyed}/${this.isdSubsystems.length})`,
          detail: nextSub
            ? `Locking: ${nextSub.name}. Strike with Laser Cannons (LMB) & Proton Rockets (E / RB) while evading V-Wing interceptors.`
            : 'All hull zones failing!',
          progressLabel: 'VENATOR HULL ZONES',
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
          title: 'Republic Venator Breaking Apart',
          detail: 'Chain-reaction hypermatter detonations tear the Venator hull into drifting wreckage!',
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
          title: 'Dock with the Distant Golden Hyperspace Ring',
          detail: 'Climb toward the distant gilded Golden Hyperspace Ring gleaming high in orbit above the Ice Moon.',
          waypoint: RING_POS.clone(),
          waypointLabel: 'GOLDEN HYPERSPACE RING',
          completed: false,
        };
      case 'act2_ring_lockin':
      case 'act2_blue_ring_hyperspace':
        return {
          act: 2,
          stageTag: 'ACT II-C // BLUE HYPERSPACE',
          title: 'Jumping Toward the Star Cluster',
          detail: 'Golden Hyperspace Ring locked... accelerating along the blue hyperdrive corridor.',
          waypoint: null,
          completed: false,
        };
      case 'act2_red_hyperspace':
        return {
          act: 2,
          stageTag: 'ACT II-C // CRIMSON HYPERSPACE',
          title: 'Breaching Crimson Hyperspace to Tython',
          detail: 'Star Cluster navigated... plunging through the crimson anomaly toward ancient Tython.',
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
  private ensureWorldGroupMounted(): void {
    if (this.worldGroupMounted) return;
    this.worldGroupMounted = true;
    this.worldGroup.add(
      this.act1Group,
      this.spaceBackdropGroup,
      this.isdGroup,
      this.iceMoonGroup,
      this.ringGroup,
      this.clusterGroup,
      this.tythonWorld.group,
    );
  }

  private ensureAct12Built(): void {
    this.ensureWorldGroupMounted();
    if (!this.built) {
      this.buildScene();
      this.built = true;
    }
  }

  enter(useCheckpoint = false, forcedCp?: number): void {
    this.freeRoamMode = false;
    const saved = useCheckpoint ? EscapeOrderCampaign.getSavedCheckpoint() : null;
    const resumeCp =
      typeof forcedCp === 'number'
        ? clamp(Math.floor(forcedCp), 0, CHECKPOINT_DEFS.length - 1)
        : saved
          ? clamp(saved.cp, 0, CHECKPOINT_DEFS.length - 1)
          : 0;
    if (resumeCp >= 5 && this.game.isUltraLowGraphics) {
      this.ensureWorldGroupMounted();
    } else {
      this.ensureAct12Built();
    }
    if (!this.worldGroup.parent) {
      this.game.scene.add(this.worldGroup);
    }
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
    this.ensureWorldGroupMounted();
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

  private applyActiveColliders(): void {
    const phys = this.game.phys;
    phys.suppressIsland = true;
    if (this.phase === 'act3_tython') {
      phys.extraObbs = this.tythonWorld.obbs;
      phys.extraWalkables = [];
    } else if (this.iceMoonGroup.visible) {
      phys.extraObbs = this.iceObbs;
      phys.extraWalkables = this.iceWalkables;
    } else {
      phys.extraObbs = this.act1Obbs;
      phys.extraWalkables = this.act1Walkables;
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
      this.setPhase('act3_tython');
      this.applyActiveColliders();
      this.tythonWorld.enter(this.maceEta2, this.maceSkin, this.pendingTythonProgress, cp);
      if (this.game.world) {
        this.game.world.forceProps = this.tythonWorld.getForceProps();
      }
      this.pendingTythonProgress = null;
      this.saveCheckpoint(cp, false);
      return;
    }

    // Restore Mace Act I-II left-arm stump appearance & active ForceProps
    this.ensureAct12Built();
    if (this.game.world) {
      this.game.world.forceProps = this.campaignForceProps;
    }
    if (this.maceSkin) {
      this.maceSkin.setProstheticDroidArm(false);
      this.maceSkin.setSamuraiJediOutfit(false);
      this.maceSkin.setMissingLeftArm(true);
    }

    if (cp <= 1) {
      // Act I: Depths of Coruscant (Level 1313)
      this.act1Group.visible = true;
      this.resetAct1Setpieces(cp === 1);
      this.applyActiveColliders();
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
        this.game.enemies.setOrder66Mode(true, this.act1TrooperSpawns.filter((v) => v.z < 160), 'clone_p2');
        p.place(0, 174, Math.PI, ACT1_FLOOR_Y + 4);
        p.respawnPoint.set(0, ACT1_FLOOR_Y, 174);
        this.setPhase('act1_grab_and_gaps');
      }
      return;
    }

    // Act II: Space / Republic Venator / Ice Moon / Star Cluster
    this.game.enemies.setOrder66Mode(true, []);
    this.spaceBackdropGroup.visible = true;

    if (cp === 2) {
      // Act II-A: Republic Venator Emergence & V-Wing Ambush
      this.isdGroup.visible = true;
      this.resetStarDestroyer();
      this.applyActiveColliders();
      this.boardEta2Flying(ISD_PLAYER_START, Math.PI, 82);
      this.setPhase('act2_isd_cutscene');
    } else if (cp === 3) {
      // Act II-B: True Spherical 3D Ice Moon & Sith Saber Purification
      this.iceMoonGroup.visible = true;
      this.ringGroup.visible = true;
      this.resetIceShrine(false);
      this.applyActiveColliders();
      p.setSaberLocked(true);
      this.boardEta2Flying(new THREE.Vector3(0, SPACE_Y + 340, -5150), Math.PI, 95);
      this.setPhase('act2_icemoon_approach');
    } else {
      // Act II-C: Distant Golden Hyperspace Ring -> Red Hyperspace -> Star Cluster Nebula
      this.iceMoonGroup.visible = true;
      this.ringGroup.visible = true;
      this.resetIceShrine(true);
      this.applyActiveColliders();
      this.purifiedWhite = true;
      this.purifyDialogDone = true;
      this.purifyProgress = 1;
      p.setSaberLocked(false);
      this.boardEta2Flying(new THREE.Vector3(0, SPACE_Y + 320, -6160), Math.PI, 98);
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

    // Act II-B: True Spherical 3D Ice Moon Polar Cap surface (radial sphere curvature + solid shrine dais & landing pad)
    if (this.iceMoonGroup.visible && fromY > SPACE_Y - 10) {
      const dx = x - ICE_MOON_CENTER.x;
      const dz = z - ICE_MOON_CENTER.z;
      const surf = iceMoonLocalY(dx, dz);
      if (surf > -300) {
        let floorY = ICE_MOON_CENTER.y + surf;
        // Flat octagonal landing pad plinth near ICE_PAD_POS
        if (Math.hypot(x - ICE_PAD_POS.x, z - ICE_PAD_POS.z) < 12.2) {
          floorY = Math.max(floorY, ICE_PAD_POS.y);
        }
        // Walkable outer obsidian shrine dais step around Sith crystal altar
        if (Math.hypot(x - ICE_SHRINE_POS.x, z - ICE_SHRINE_POS.z) < 6.4) {
          floorY = Math.max(floorY, ICE_SHRINE_POS.y + 0.42);
        }
        return floorY;
      }
      return SPACE_Y - 400;
    }

    // Act I: Expanded Coruscant Depths suspended catwalks, 34m bridge, 3 conduit platforms, and secret landing bay
    if (this.act1Group.visible) {
      // Starting upper walkway & Foundry trench (z = 352 down to 166)
      if (z <= 352 && z >= 166 && Math.abs(x) <= 11.0) return ACT1_FLOOR_Y;
      // Retractable Catwalk Bridge Span across abyss (z = 166 down to 132)
      if (z < 166 && z > 132 && Math.abs(x) <= 4.8) {
        const bridgeReachZ = lerp(ACT1_BRIDGE_NORTH_Z, ACT1_BRIDGE_SOUTH_Z + 1, this.bridgeProgress);
        if (z <= bridgeReachZ) return ACT1_FLOOR_Y;
        return -120; // Deep industrial abyss!
      }
      // Mid conduit platform 1 (z = 132 down to 104)
      if (z <= 132 && z >= 104 && Math.abs(x) <= 10.5) return ACT1_FLOOR_Y;
      // Conduit Gap 1 (z = 104 down to 90): open abyss!
      if (z < 104 && z > 90) return -120;
      // Mid conduit platform 2 (z = 90 down to 66)
      if (z <= 90 && z >= 66 && Math.abs(x) <= 9.5) return ACT1_FLOOR_Y;
      // Conduit Gap 2 (z = 66 down to 52): open abyss!
      if (z < 66 && z > 52) return -120;
      // Mid conduit platform 3 (z = 52 down to 22)
      if (z <= 52 && z >= 22 && Math.abs(x) <= 9.5) return ACT1_FLOOR_Y;
      // Conduit Gap 3 (z = 22 down to 8): open abyss!
      if (z < 22 && z > 8) return -120;
      // Captain CT-4119 plaza approach (z = 8 down to -144)
      if (z <= 8 && z >= -144 && Math.abs(x) <= 12.0) return ACT1_FLOOR_Y;
      // Large Secret Landing Bay (z = -144 down to -270)
      if (z < -144 && z >= -270 && Math.abs(x) <= 27.0) return ACT1_FLOOR_Y;
      return -120;
    }

    return -400;
  }

  // ---------------------------------------------------------------------------
  // Scene Construction (called once lazily on first campaign launch)
  // ---------------------------------------------------------------------------
  private buildScene(): void {
    this.ensureWorldGroupMounted();

    this.buildAct1CoruscantDepths();
    this.buildSpaceBackdrop();
    this.buildAct2StarDestroyer();
    this.buildAct2IceMoon();
    this.buildAct2HyperspaceRing();
    this.buildAct2StarCluster();
  }

  private buildAct1CoruscantDepths(): void {
    const g = this.act1Group;
    const deckTex = makeCoruscantDeckTex();
    const facadeTex = makeCoruscantFacadeTex();
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0xb8c6d8,
      map: deckTex,
      roughness: 0.36,
      metalness: 0.72,
    });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x3e4b5e, roughness: 0.34, metalness: 0.78 });
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x8ea0b8,
      map: facadeTex.map,
      emissive: 0xffffff,
      emissiveMap: facadeTex.emissive,
      emissiveIntensity: 0.75,
      roughness: 0.62,
      metalness: 0.38,
    });
    const neonCyan = new THREE.MeshBasicMaterial({ color: 0x4ae6ff });
    const neonAmber = new THREE.MeshBasicMaterial({ color: 0xff8632 });
    const neonViolet = new THREE.MeshBasicMaterial({ color: 0xb054ff });

    const addDeck = (w: number, d: number, cx: number, cz: number, y = ACT1_FLOOR_Y) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 1.4, d), deckMat);
      m.position.set(cx, y - 0.7, cz);
      m.receiveShadow = true;
      g.add(m);
      this.act1Walkables.push(m);
      for (const sx of [-1, 1]) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, d), sx < 0 ? neonCyan : neonAmber);
        strip.position.set(cx + sx * (w * 0.5 - 0.2), y + 0.04, cz);
        g.add(strip);
      }
    };

    // 1. Expanded Level 1313 walkways & conduit platforms (~620m path)
    addDeck(22, 186, 0, 259); // Start -> Foundry arena (z=352..166)
    addDeck(21, 28, 0, 118); // Bridge north landing (z=132..104)
    addDeck(19, 24, 0, 78); // Conduit island 1 (z=90..66)
    addDeck(19, 30, 0, 37); // Conduit island 2 (z=52..22)
    addDeck(24, 152, 0, -68); // Captain CT-4119 plaza approach (z=8..-144)
    addDeck(54, 126, 0, -207); // Large Secret Landing Bay (z=-144..-270)

    // Guardrails on start section & Captain plaza (foundry arena edges stay open for Force-Push abyss throws)
    for (const sx of [-10.6, 10.6]) {
      const railStart = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.15, 68), trimMat);
      railStart.position.set(sx, ACT1_FLOOR_Y + 0.58, 316);
      g.add(railStart);
    }

    // Overhead industrial steel truss arches framing the long Coruscant Depths trench
    const archZs = [312, 248, 198, 118, 38, -28, -88];
    for (const az of archZs) {
      for (const sx of [-11.5, 11.5]) {
        const col = new THREE.Mesh(new THREE.BoxGeometry(1.4, 13, 1.8), trimMat);
        col.position.set(sx, ACT1_FLOOR_Y + 6.5, az);
        g.add(col);
      }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(24.4, 1.3, 1.8), trimMat);
      beam.position.set(0, ACT1_FLOOR_Y + 12.6, az);
      g.add(beam);
      const archGlow = new THREE.Mesh(new THREE.BoxGeometry(18, 0.25, 0.4), neonCyan);
      archGlow.position.set(0, ACT1_FLOOR_Y + 11.8, az);
      g.add(archGlow);
    }

    // Tactical cover bulkheads off-center along foundry & plaza
    const coverZs = [242, 212, 116, -24, -68];
    for (let i = 0; i < coverZs.length; i++) {
      const cx = i % 2 === 0 ? -5.8 : 5.8;
      const cz = coverZs[i];
      const cover = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.65, 1.1), trimMat);
      cover.position.set(cx, ACT1_FLOOR_Y + 0.82, cz);
      const crest = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.14, 1.16), i % 2 === 0 ? neonAmber : neonCyan);
      crest.position.y = 0.55;
      cover.add(crest);
      g.add(cover);
      this.act1Obbs.push({
        cx,
        cz,
        hx: 1.75,
        hz: 0.65,
        cos: 1,
        sin: 0,
        minY: ACT1_FLOOR_Y - 1,
        maxY: ACT1_FLOOR_Y + 1.8,
      });
    }

    // 2. Towering Coruscant Level 1313 megastructures (lit facade windows & vertical neon signs)
    for (const sx of [-34, 34]) {
      for (let i = 0; i < 18; i++) {
        const z = 350 - i * 38;
        const h = 165 + (i % 4) * 38;
        const tower = new THREE.Mesh(new THREE.BoxGeometry(18, h, 28), wallMat);
        tower.position.set(sx, ACT1_FLOOR_Y + h * 0.28 - 42, z);
        g.add(tower);

        const signMat = i % 3 === 0 ? neonAmber : i % 3 === 1 ? neonCyan : neonViolet;
        const sign = new THREE.Mesh(new THREE.BoxGeometry(0.55, 16 + (i % 4) * 5, 3.6), signMat);
        sign.position.set(sx - Math.sign(sx) * 9.3, ACT1_FLOOR_Y + 14 + (i % 3) * 12, z + 3);
        g.add(sign);
      }
    }

    // Distant Coruscant Skyline Towers flanking the 2.8km Act I-C Eta-2 Flight Tutorial corridor
    for (const sx of [-285, 285]) {
      for (let i = 0; i < 16; i++) {
        const z = -420 - i * 185;
        const h = 520 + (i % 4) * 130;
        const w = 95 + (i % 3) * 28;
        const skyTower = new THREE.Mesh(new THREE.BoxGeometry(w, h, 110), wallMat);
        skyTower.position.set(sx + Math.sign(sx) * ((i % 3) * 45), h * 0.36 - 40, z);
        g.add(skyTower);
        const strip = new THREE.Mesh(
          new THREE.BoxGeometry(2.5, h * 0.6, 12),
          i % 3 === 0 ? neonAmber : i % 3 === 1 ? neonCyan : neonViolet,
        );
        strip.position.set(sx + Math.sign(sx) * ((i % 3) * 45) - Math.sign(sx) * (w * 0.52), h * 0.45, z);
        g.add(strip);
      }
    }

    // 6 Sky Navigation Gates + 4 Patrol V-Wing fighters for Act I-C Coruscant Flight Tutorial
    for (let i = 0; i < ACT1_FLIGHT_GATES.length; i++) {
      const gPos = ACT1_FLIGHT_GATES[i];
      const gateGrp = new THREE.Group();
      gateGrp.position.copy(gPos);
      gateGrp.visible = false;
      const gMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x58e4ff : 0xffd268,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
      });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(36, 1.8, 10, 40), gMat);
      const inner = new THREE.Mesh(
        new THREE.TorusGeometry(27, 0.55, 8, 36),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending }),
      );
      gateGrp.add(ring, inner);
      g.add(gateGrp);
      this.act1FlightGates.push({ group: gateGrp, ring, mat: gMat, pos: gPos });
    }

    for (let i = 0; i < 4; i++) {
      const built = buildFotgFighterMesh('vwing', true) ?? buildRogueLiteFighterMesh('vwing');
      const wingG = built.model;
      wingG.visible = false;
      g.add(wingG);
      this.act1PatrolWings.push({
        group: wingG,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        fwd: new THREE.Vector3(0, 0, 1),
        hp: 45,
        maxHp: 45,
        alive: true,
        respawnT: 0,
        fireCD: 2.0 + i * 0.55,
        orbitAngle: (i / 4) * Math.PI * 2,
        orbitRadius: 210 + i * 35,
        orbitHeight: (i % 2 === 0 ? 1 : -1) * 45,
      });
    }

    // Neon Canyon Extraction Shaft rising above Secret Landing Bay (z = -214)
    for (let ring = 0; ring < 10; ring++) {
      const ry = ACT1_FLOOR_Y + 20 + ring * 30;
      const shaftRing = new THREE.Mesh(
        new THREE.TorusGeometry(30, 1.2, 8, 28).rotateX(Math.PI * 0.5),
        ring % 2 === 0 ? neonViolet : neonCyan,
      );
      shaftRing.position.set(0, ry, ACT1_SHIP_PAD.z);
      g.add(shaftRing);
    }
    this.padBeaconRing = new THREE.Mesh(
      new THREE.RingGeometry(8.5, 10.0, 40).rotateX(-Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: 0xb464ff, transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
    );
    this.padBeaconRing.position.set(ACT1_SHIP_PAD.x, ACT1_FLOOR_Y + 0.08, ACT1_SHIP_PAD.z);
    g.add(this.padBeaconRing);

    // 3. Lower abyss speeder traffic arteries stretching down the full canyon
    for (let i = 0; i < 30; i++) {
      const laneX = (i % 2 === 0 ? -1 : 1) * (16 + (i % 4) * 5);
      const laneY = ACT1_FLOOR_Y - 14 - (i % 5) * 9;
      const dir = i % 2 === 0 ? -1 : 1;
      const tMat = dir < 0 ? neonAmber : neonCyan;
      const streak = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.35, 10 + (i % 3) * 4), tMat);
      streak.position.set(laneX, laneY, -260 + (i / 30) * 600);
      g.add(streak);
      this.trafficStreams.push({ mesh: streak, speed: dir * (62 + (i % 5) * 14), minZ: -290, maxZ: 365 });
    }

    // 4. Two Shatterable Blast-Door Debris Barricades (z = 276 & z = 178)
    const slabMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x3b424e, roughness: 0.48, metalness: 0.72 }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );
    const slabConfigs: [number, number, number, number, number, number][] = [
      [-4.4, 1.8, 0, 5.6, 3.6, 1.3],
      [4.4, 1.8, 0, 5.6, 3.6, 1.3],
      [0, 1.6, 0.5, 4.8, 3.2, 1.4],
      [0, 3.6, -0.2, 9.4, 1.5, 1.2],
    ];
    for (const bz of [ACT1_BARRICADE_Z, ACT1_BARRICADE2_Z]) {
      const bGrp = new THREE.Group();
      bGrp.position.set(0, ACT1_FLOOR_Y, bz);
      const pieces: { mesh: THREE.Mesh; vel: THREE.Vector3; rot: THREE.Vector3; home: THREE.Vector3 }[] = [];
      for (const [px, py, pz, sx, sy, sz] of slabConfigs) {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), slabMat);
        mesh.position.set(px, py, pz);
        const glow = new THREE.Mesh(
          new THREE.BoxGeometry(sx * 0.92, 0.14, sz + 0.12),
          bz === ACT1_BARRICADE_Z ? neonCyan : neonAmber,
        );
        mesh.add(glow);
        bGrp.add(mesh);
        pieces.push({
          mesh,
          vel: new THREE.Vector3(),
          rot: new THREE.Vector3(),
          home: new THREE.Vector3(px, py, pz),
        });
      }
      g.add(bGrp);
      const obb: OBB = {
        cx: 0,
        cz: bz,
        hx: 11.0,
        hz: 1.5,
        cos: 1,
        sin: 0,
        minY: ACT1_FLOOR_Y - 1,
        maxY: ACT1_FLOOR_Y + 6,
      };
      this.act1Obbs.push(obb);
      this.barricades.push({ z: bz, group: bGrp, obb, broken: false, pieces });
    }

    this.bayDoorObb = {
      cx: 0,
      cz: ACT1_BAY_DOOR_Z,
      hx: 12.0,
      hz: 1.2,
      cos: 1,
      sin: 0,
      minY: ACT1_FLOOR_Y - 1,
      maxY: ACT1_FLOOR_Y + 8,
    };
    this.act1Obbs.push(this.bayDoorObb);

    // 10 Force-interactive canisters & crates across the expanded Level 1313 trench
    const crateGeo = new THREE.BoxGeometry(1.15, 1.15, 1.15);
    const crateMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x4b5868, roughness: 0.45, metalness: 0.65 }),
      'imperialSteel',
    );
    const propPositions = [
      new THREE.Vector3(-4.5, ACT1_FLOOR_Y + 0.6, 290),
      new THREE.Vector3(4.5, ACT1_FLOOR_Y + 0.6, 286),
      new THREE.Vector3(-6.2, ACT1_FLOOR_Y + 0.6, 248),
      new THREE.Vector3(6.2, ACT1_FLOOR_Y + 0.6, 232),
      new THREE.Vector3(0, ACT1_FLOOR_Y + 0.6, 206),
      new THREE.Vector3(-5.0, ACT1_FLOOR_Y + 0.6, 186),
      new THREE.Vector3(5.0, ACT1_FLOOR_Y + 0.6, 124),
      new THREE.Vector3(-4.2, ACT1_FLOOR_Y + 0.6, 78),
      new THREE.Vector3(4.2, ACT1_FLOOR_Y + 0.6, 36),
      new THREE.Vector3(0, ACT1_FLOOR_Y + 0.6, -54),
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

    // 5. 34m Retractable Catwalk Bridge Span (z = 132..166)
    const bridgeDeck = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.9, 35), deckMat);
    bridgeDeck.position.set(0, -0.45, 0);
    const bridgeBeacon = new THREE.Mesh(new THREE.BoxGeometry(9.0, 0.25, 0.9), neonCyan);
    bridgeBeacon.position.set(0, 0.16, 17.0);
    this.bridgeGroup.add(bridgeDeck, bridgeBeacon);
    this.bridgeGroup.position.set(0, ACT1_FLOOR_Y, ACT1_BRIDGE_NORTH_Z - 17);
    g.add(this.bridgeGroup);

    this.bridgeBeam = new GlowingBolt(10, 0x58e4ff, 0.05, 0.26, 0xffffff);
    g.add(this.bridgeBeam.group);

    // 6. Three Electrified 14m Conduit Gaps (z = 104..90, 66..52, 22..8)
    const gapZs = [97, 59, 15];
    for (const gz of gapZs) {
      for (let k = -1; k <= 1; k++) {
        const bolt = new GlowingBolt(10, k === 0 ? 0xff8c38 : 0x4ee8ff, 0.06, 0.30, 0xffffff);
        bolt.visible = true;
        g.add(bolt.group);
        this.conduitBolts.push({
          bolt,
          pts: new Float32Array(11 * 3),
          a: new THREE.Vector3(-12, ACT1_FLOOR_Y - 2.4, gz + k * 3.4),
          b: new THREE.Vector3(12, ACT1_FLOOR_Y - 2.4, gz + k * 3.4),
        });
      }
    }

    // 7. Conflicted Clone Patrol Captain CT-4119 + Flickering Holoprojector Console
    // Real rigged Phase II Coruscant Guard skin (clone_p2_guard.glb) swaps in via ensureCaptainSkin();
    // this lightweight silhouette only covers the first frames if the GLB is still streaming.
    this.captainGroup.position.copy(ACT1_CAPTAIN_POS);
    this.captainGroup.rotation.y = 0;
    const armorWhite = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0xe6eaf0, roughness: 0.36, metalness: 0.25 }),
      'republicArmor',
    );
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
      applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0xa42228, roughness: 0.5, metalness: 0.2, side: THREE.DoubleSide }),
        'republicArmor',
      ),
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
    const doorMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x2b3340, roughness: 0.45, metalness: 0.78 }),
      'imperialDarkSteel',
      { repeatX: 3, repeatY: 2 },
    );
    this.bayDoorLeft = new THREE.Mesh(new THREE.BoxGeometry(11.8, 7.6, 1.4), doorMat);
    this.bayDoorLeft.position.set(-5.9, ACT1_FLOOR_Y + 3.8, ACT1_BAY_DOOR_Z);
    this.bayDoorRight = new THREE.Mesh(new THREE.BoxGeometry(11.8, 7.6, 1.4), doorMat);
    this.bayDoorRight.position.set(5.9, ACT1_FLOOR_Y + 3.8, ACT1_BAY_DOOR_Z);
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
      applyPbrSurface(
        new THREE.MeshStandardMaterial({
          color: 0x38465e,
          emissive: 0x7a4822,
          emissiveIntensity: 0.55,
          roughness: 0.75,
          metalness: 0.18,
        }),
        'cityTowerSteel',
        { repeatX: 14, repeatY: 7 },
      ),
    );
    coruscantSphere.position.set(180, SPACE_Y - 760, -1450);
    g.add(coruscantSphere);
  }

  private attachVenatorHull(venatorModel: THREE.Group): void {
    if (this.isdHullMesh) {
      this.isdGroup.remove(this.isdHullMesh);
    }
    for (const c of this.venatorChunks) {
      this.isdGroup.remove(c.group);
    }

    const engGlow = attachCapitalEngineGlows(venatorModel, 'venator', {
      color: 0x52d4ff,
      lite: this.game.input.isMobile,
      plumeLen: 3.6,
      flares: true,
    });
    if (engGlow) venatorModel.add(engGlow);

    const hullScale = 1.32;
    venatorModel.scale.setScalar(hullScale);
    venatorModel.rotation.set(0, 0, 0);
    venatorModel.userData.origScale = venatorModel.scale.clone();
    venatorModel.userData.origYaw = 0;

    this.isdHullMesh = venatorModel;
    this.isdGroup.add(venatorModel);

    this.venatorChunks = buildVenatorBreakupChunks(venatorModel, hullScale);
    for (const ch of this.venatorChunks) {
      this.isdGroup.add(ch.group);
    }
    this.venatorGlbAttached = true;
  }

  private buildAct2StarDestroyer(): void {
    const g = this.isdGroup;
    g.position.copy(ISD_POS);

    const cachedVenator = cloneFotgModel('venator');
    if (cachedVenator) {
      this.attachVenatorHull(cachedVenator);
    } else {
      // Crisp fallback Republic Venator double-bridge wedge until ensureAssetsReady attaches GLB
      const hull = new THREE.Group();
      const steel = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0xb0b8c2, roughness: 0.44, metalness: 0.54 }),
        'imperialSteel',
        { repeatX: 6, repeatY: 6 },
      );
      const stripe = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0x7a1e24, roughness: 0.52, metalness: 0.35 }),
        'republicArmor',
        { repeatX: 1, repeatY: 6 },
      );
      const wedge = new THREE.Mesh(new THREE.ConeGeometry(92, 420, 4).rotateY(Math.PI * 0.25).rotateX(Math.PI * 0.5), steel);
      wedge.scale.set(1.0, 0.22, 1.0);
      const dorsalStripe = new THREE.Mesh(new THREE.BoxGeometry(24, 3, 250), stripe);
      dorsalStripe.position.set(0, 12, 40);
      const bridgeL = new THREE.Mesh(new THREE.BoxGeometry(14, 30, 32), steel);
      bridgeL.position.set(-18, 28, -125);
      const bridgeR = new THREE.Mesh(new THREE.BoxGeometry(14, 30, 32), steel);
      bridgeR.position.set(18, 28, -125);
      hull.add(wedge, dorsalStripe, bridgeL, bridgeR);
      hull.userData.origScale = hull.scale.clone();
      hull.userData.origYaw = 0;
      this.isdHullMesh = hull;
      g.add(hull);
      this.venatorChunks = buildVenatorBreakupChunks(hull, 1);
      for (const ch of this.venatorChunks) g.add(ch.group);
    }

    // 6 Structural Republic Venator Target Zones (pure invisible scanner/hit anchors -- ZERO glowing spheres or rings!)
    const subSpecs: { id: string; name: string; off: [number, number, number]; r: number; hp: number }[] = [
      { id: 'port_bridge', name: 'Port Command Bridge', off: [-20, 32, -135], r: 26, hp: 340 },
      { id: 'stbd_bridge', name: 'Starboard Command Bridge', off: [20, 32, -135], r: 26, hp: 340 },
      { id: 'dorsal_hangar', name: 'Dorsal Flight Deck Conduit', off: [0, -14, 98], r: 30, hp: 400 },
      { id: 'mid_hypermatter', name: 'Midship Hypermatter Core', off: [0, 6, -42], r: 28, hp: 420 },
      { id: 'port_engines', name: 'Port Ion Engine Array', off: [-28, -32, -212], r: 32, hp: 380 },
      { id: 'stbd_engines', name: 'Starboard Ion Engine Array', off: [28, -32, -212], r: 32, hp: 380 },
    ];

    for (const sp of subSpecs) {
      const subG = new THREE.Group();
      subG.position.set(sp.off[0], sp.off[1], sp.off[2]);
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
        smokeAcc: 0,
      });
    }

    // Hyperspace emergence flash ring & destruction shockwave ring
    this.isdFlashRing = new THREE.Mesh(
      new THREE.TorusGeometry(62, 3.8, 12, 42),
      new THREE.MeshBasicMaterial({ color: 0x90f0ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.isdFlashRing.visible = false;
    g.add(this.isdFlashRing);

    this.isdShockRing = new THREE.Mesh(
      new THREE.TorusGeometry(36, 5.2, 14, 48).rotateX(Math.PI * 0.42),
      new THREE.MeshBasicMaterial({ color: 0xffa042, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.isdShockRing.visible = false;
    g.add(this.isdShockRing);

    // 10 Alpha-3 Nimbus V-Wing Interceptors defending the Republic Venator
    for (let i = 0; i < 10; i++) {
      const built = buildFotgFighterMesh('vwing', true) ?? buildRogueLiteFighterMesh('vwing');
      const vwingG = built.model;
      this.isdGroup.add(vwingG);
      this.ties.push({
        group: vwingG,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        fwd: new THREE.Vector3(0, 0, 1),
        hp: 62,
        maxHp: 62,
        alive: true,
        respawnT: 0,
        fireCD: 1.4 + i * 0.32,
        orbitAngle: (i / 10) * Math.PI * 2,
        orbitRadius: 185 + (i % 4) * 48,
        orbitHeight: -42 + (i % 5) * 28,
      });
    }
  }

  private buildAct2IceMoon(): void {
    const g = this.iceMoonGroup;
    g.position.copy(ICE_MOON_CENTER);

    // 1. True Round 3D Spherical Ice Moon (radius 185m, procedural ice/frost PBR texture & crater relief)
    const geo = new THREE.IcosahedronGeometry(ICE_MOON_RADIUS, 5);
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(posAttr.count * 3);
    const craterDirs: { dir: THREE.Vector3; rad: number; depth: number }[] = [];
    for (let c = 0; c < 18; c++) {
      const u = this.rnd() * 1.6 - 0.8;
      const th = this.rnd() * Math.PI * 2;
      const sr = Math.sqrt(Math.max(0, 1 - u * u));
      craterDirs.push({
        dir: new THREE.Vector3(Math.cos(th) * sr, u, Math.sin(th) * sr).normalize(),
        rad: 0.16 + this.rnd() * 0.24,
        depth: 3.6 + this.rnd() * 5.6,
      });
    }

    const v = new THREE.Vector3();
    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i);
      const dir = v.clone().normalize();
      const poleSmooth = smoothstep(0.82, 0.94, dir.y);
      let disp =
        (Math.sin(dir.x * 11 + dir.z * 9) * 2.4 + Math.cos(dir.y * 14 - dir.x * 7) * 2.0) * (1 - poleSmooth);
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
      // Sculpt polar obsidian crevasse basin matching floorAt() near ICE_SHRINE_LOCAL_Z (-38)
      const lx = dir.x * ICE_MOON_RADIUS;
      const lz = dir.z * ICE_MOON_RADIUS;
      const shrineDist = Math.hypot(lx - ICE_SHRINE_LOCAL_X, lz - ICE_SHRINE_LOCAL_Z);
      if (dir.y > 0.80 && shrineDist < 18) {
        disp -= (1 - smoothstep(5, 18, shrineDist)) * 1.45;
      }

      const rFinal = ICE_MOON_RADIUS + disp;
      posAttr.setXYZ(i, dir.x * rFinal, dir.y * rFinal, dir.z * rFinal);

      const snowMix = clamp(0.56 + disp * 0.06 + craterRim * 0.14 + poleSmooth * 0.24, 0.15, 1.0);
      colors[i * 3] = lerp(0.30, 0.86, snowMix);
      colors[i * 3 + 1] = lerp(0.56, 0.94, snowMix);
      colors[i * 3 + 2] = lerp(0.84, 1.0, snowMix);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const iceTex = makeIceMoonTex();
    const obsidianTex = makeObsidianStoneTex();
    this.iceMoonMesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: iceTex,
        roughness: 0.38,
        metalness: 0.16,
      }),
    );
    this.iceMoonMesh.receiveShadow = true;
    g.add(this.iceMoonMesh);

    // 2. Orbiting Polar Aurora Ribbons (emerald-cyan & violet-teal bands)
    const auroraCols = [0x42ffd0, 0x62c4ff, 0x9c68ff];
    for (let a = 0; a < 3; a++) {
      const aGeo = new THREE.CylinderGeometry(
        ICE_MOON_RADIUS + 26 + a * 10,
        ICE_MOON_RADIUS + 30 + a * 10,
        28,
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
      ribbon.position.y = a === 2 ? -22 : 26;
      ribbon.rotation.z = (a - 1) * 0.24;
      ribbon.rotation.x = a * 0.18;
      g.add(ribbon);
      this.iceAuroras.push(ribbon);
    }

    // 3. Polar Flat Dark-Ice Landing Plinth & Beacon (local (0, ICE_PAD_LOCAL_Y, +52))
    const localPad = ICE_PAD_POS.clone().sub(ICE_MOON_CENTER);
    const padDeck = new THREE.Mesh(
      new THREE.CylinderGeometry(11.8, 13.6, 1.4, 8),
      new THREE.MeshStandardMaterial({ color: 0x3b5874, map: obsidianTex, roughness: 0.38, metalness: 0.35 }),
    );
    padDeck.position.copy(localPad).add(new THREE.Vector3(0, -0.68, 0));
    padDeck.receiveShadow = true;
    g.add(padDeck);
    this.iceWalkables.push(padDeck);

    this.iceBeaconRing = new THREE.Mesh(
      new THREE.RingGeometry(8.5, 10.2, 36).rotateX(-Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: 0x70f0ff, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    );
    this.iceBeaconRing.position.copy(localPad).add(new THREE.Vector3(0, 0.12, 0));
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

    // 4. Polar Crystalline Crevasse Shrine, Solid Colliders & Bleeding Crimson Sith Lightsaber
    const localShrine = ICE_SHRINE_POS.clone().sub(ICE_MOON_CENTER);
    const shrineG = new THREE.Group();
    shrineG.position.copy(localShrine);

    const obsidianMat = new THREE.MeshStandardMaterial({
      color: 0x202736,
      map: obsidianTex,
      roughness: 0.28,
      metalness: 0.58,
    });
    const crystalMat = new THREE.MeshStandardMaterial({
      color: 0x58a8d8,
      map: iceTex,
      emissive: 0x1a4870,
      emissiveIntensity: 0.45,
      roughness: 0.18,
      metalness: 0.28,
      transparent: true,
      opacity: 0.86,
    });

    // Stepped walkable outer obsidian dais + solid central altar pedestal (world OBB prevents clipping into Sith crystal!)
    const dais = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 6.8, 1.0, 8), obsidianMat);
    dais.position.y = -0.08;
    dais.receiveShadow = true;
    shrineG.add(dais);
    this.iceWalkables.push(dais);

    const altar = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.9, 1.8, 8), obsidianMat);
    altar.position.y = 0.85;
    shrineG.add(altar);
    this.iceObbs.push({
      cx: ICE_SHRINE_POS.x,
      cz: ICE_SHRINE_POS.z,
      hx: 2.55,
      hz: 2.55,
      cos: 1,
      sin: 0,
      minY: ICE_SHRINE_POS.y - 2.0,
      maxY: ICE_SHRINE_POS.y + 3.2,
    });

    // 12 Encircling jagged crystalline & obsidian spires grounded cleanly on curved sphere + solid OBB colliders
    for (let k = 0; k < 12; k++) {
      const ang = (k / 12) * Math.PI * 2;
      const rad = 12.6 + (k % 2) * 3.0;
      const sxLocal = Math.cos(ang) * rad;
      const szLocal = Math.sin(ang) * rad;
      const groundWorldY = ICE_MOON_CENTER.y + iceMoonLocalY(localShrine.x + sxLocal, localShrine.z + szLocal);
      const relY = groundWorldY - ICE_SHRINE_POS.y;
      const spireH = 8.5 + (k % 3) * 4.5;
      const spire = new THREE.Mesh(new THREE.ConeGeometry(1.9, spireH, 6), k % 2 === 0 ? obsidianMat : crystalMat);
      spire.position.set(sxLocal, relY + spireH * 0.40, szLocal);
      spire.rotation.z = -Math.cos(ang) * 0.18;
      spire.rotation.x = Math.sin(ang) * 0.18;
      shrineG.add(spire);
      this.iceObbs.push({
        cx: ICE_SHRINE_POS.x + sxLocal,
        cz: ICE_SHRINE_POS.z + szLocal,
        hx: 1.5,
        hz: 1.5,
        cos: Math.cos(ang),
        sin: Math.sin(ang),
        minY: groundWorldY - 2.5,
        maxY: groundWorldY + spireH,
      });
    }

    // 6 Flanking Glacial & Obsidian Canyon Rock Walls framing the 90m pad-to-shrine path (with solid OBB colliders!)
    for (let i = 0; i < 6; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const lz = 30 - Math.floor(i / 2) * 24;
      const lx = side * (14.5 + (i % 2) * 2.5);
      const surfY = iceMoonLocalY(lx, lz);
      const yaw = side * (0.28 + (i % 3) * 0.14);
      const rockW = 5.4;
      const rockH = 9.5 + (i % 3) * 3.0;
      const rockD = 11.0;
      const ridge = new THREE.Mesh(new THREE.BoxGeometry(rockW, rockH, rockD), i % 3 === 0 ? obsidianMat : crystalMat);
      ridge.position.set(lx, surfY + rockH * 0.36, lz);
      ridge.rotation.y = yaw;
      g.add(ridge);
      this.iceObbs.push({
        cx: ICE_MOON_CENTER.x + lx,
        cz: ICE_MOON_CENTER.z + lz,
        hx: rockW * 0.52,
        hz: rockD * 0.52,
        cos: Math.cos(yaw),
        sin: Math.sin(yaw),
        minY: ICE_MOON_CENTER.y + surfY - 2.0,
        maxY: ICE_MOON_CENTER.y + surfY + rockH,
      });
    }

    // Embedded bleeding crimson Sith lightsaber hovering above the obsidian altar
    this.shrineSaberGroup.position.set(0, 2.15, 0);
    const hilt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.068, 0.56, 12),
      applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x1b1d24, metalness: 0.88, roughness: 0.24 }), 'imperialDarkSteel'),
    );
    const emitter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.06, 0.14, 10),
      applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x8e2428, metalness: 0.82, roughness: 0.28 }), 'agedBronze'),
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

    // Gilded brushed electrum gold & burnished obsidian-bronze metallic PBR materials
    const goldMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0xdfb152,
        roughness: 0.22,
        metalness: 0.90,
        emissive: 0x2a1b04,
        emissiveIntensity: 0.28,
      }),
      'templeGold',
      { repeatX: 6, repeatY: 2 },
    );
    const bronzeMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x725426,
        roughness: 0.30,
        metalness: 0.86,
      }),
      'agedBronze',
      { repeatX: 4, repeatY: 2 },
    );

    // Grand Distant Outer Golden Hyperspace Docking Ring (radius 32m)
    const outerRing = new THREE.Mesh(new THREE.TorusGeometry(32, 2.8, 14, 52), goldMat);
    const innerTrack = new THREE.Mesh(new THREE.TorusGeometry(25.5, 1.15, 10, 48), bronzeMat);
    this.ringSpinner.add(outerRing, innerTrack);

    // 8 radial gold-trimmed hyperdrive engine pods & warm golden emitter rings
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 3.3, 11.4, 12).rotateX(Math.PI * 0.5), bronzeMat);
      pod.position.set(Math.cos(ang) * 32, Math.sin(ang) * 32, -1.6);
      const collar = new THREE.Mesh(new THREE.TorusGeometry(3.0, 0.42, 8, 18), goldMat);
      collar.position.set(Math.cos(ang) * 32, Math.sin(ang) * 32, 2.8);
      this.ringSpinner.add(pod, collar);

      const eMat = new THREE.MeshBasicMaterial({ color: 0xffd262 });
      this.ringEmitterMats.push(eMat);
      const em = new THREE.Mesh(new THREE.CircleGeometry(2.2, 16), eMat);
      em.position.set(Math.cos(ang) * 32, Math.sin(ang) * 32, -7.4);
      em.rotation.y = Math.PI;
      const emFwd = em.clone();
      emFwd.position.z = 4.2;
      emFwd.rotation.y = 0;
      this.ringSpinner.add(em, emFwd);

      if (i % 2 === 0) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(1.4, 19.5, 1.8), goldMat);
        strut.position.set(Math.cos(ang) * 18.5, Math.sin(ang) * 18.5, 0);
        strut.rotation.z = ang - Math.PI * 0.5;
        this.ringSpinner.add(strut);
      }
    }
    g.add(this.ringSpinner);

    // Central Eta-2 docking clamp collar & glowing golden orbital target beacon
    const clampRing = new THREE.Mesh(new THREE.TorusGeometry(7.8, 0.8, 10, 28), bronzeMat);
    this.ringBeaconMat = new THREE.MeshBasicMaterial({
      color: 0xffcf60,
      transparent: true,
      opacity: 0.84,
      blending: THREE.AdditiveBlending,
    });
    const beacon = new THREE.Mesh(new THREE.TorusGeometry(14.5, 0.48, 8, 36), this.ringBeaconMat);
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
    const rockMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x463f54, roughness: 0.72, metalness: 0.28 }),
      'darkBasalt',
      { repeatX: 2, repeatY: 2 },
    );
    const crystalMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0xe8b070,
        emissive: 0x6a3a12,
        emissiveIntensity: 0.75,
        roughness: 0.18,
        metalness: 0.4,
      }),
      'kyberCrystal',
      { repeatX: 2, repeatY: 2 },
    );
    const goldMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0xffd068,
        emissive: 0x986416,
        emissiveIntensity: 0.65,
        roughness: 0.22,
        metalness: 0.55,
      }),
      'kyberCrystal',
      { repeatX: 2, repeatY: 2 },
    );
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
    for (let i = 0; i < 10; i++) {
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

  private resetAct1Setpieces(pastBarricades: boolean): void {
    this.resetAct1ForceProps();
    for (let i = 0; i < this.barricades.length; i++) {
      const b = this.barricades[i];
      b.broken = pastBarricades;
      b.group.visible = !pastBarricades;
      for (const bp of b.pieces) {
        bp.mesh.position.copy(bp.home);
        bp.mesh.rotation.set(0, 0, 0);
        bp.vel.set(0, 0, 0);
        bp.rot.set(0, 0, 0);
      }
      b.obb.maxY = pastBarricades ? ACT1_FLOOR_Y - 10 : ACT1_FLOOR_Y + 6;
    }
    this.bridgeProgress = 0;
    this.bridgeGroup.position.set(0, ACT1_FLOOR_Y, ACT1_BRIDGE_NORTH_Z - 17);
    this.bridgeBeam.visible = false;
    this.captainDialogueDone = false;
    this.bayDoorOpen = 0;
    this.bayDoorLeft.position.x = -5.9;
    this.bayDoorRight.position.x = 5.9;
    this.bayDoorObb.maxY = ACT1_FLOOR_Y + 8;
    this.act1FlightGateIdx = 0;
    for (const fg of this.act1FlightGates) fg.group.visible = false;
    for (const pw of this.act1PatrolWings) {
      pw.alive = true;
      pw.hp = pw.maxHp;
      pw.respawnT = 0;
      pw.group.visible = false;
    }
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
    for (const ch of this.venatorChunks) {
      ch.group.visible = false;
      ch.group.position.set(0, 0, 0);
      ch.group.rotation.set(0, 0, 0);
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
    if (this.phase !== 'act1_push_tutorial') return;
    for (let i = 0; i < this.barricades.length; i++) {
      const bar = this.barricades[i];
      if (bar.broken) continue;
      if (Math.abs(origin.z - bar.z) < 16 && dir.z < -0.25) {
        bar.broken = true;
        bar.obb.maxY = ACT1_FLOOR_Y - 10;
        for (const bp of bar.pieces) {
          bp.vel.set((Math.random() - 0.5) * 14, 5 + Math.random() * 8, -22 - Math.random() * 14);
          bp.rot.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
        }
        const burstP = new THREE.Vector3(0, ACT1_FLOOR_Y + 2, bar.z);
        this.game.fx.burst(burstP, 0x6cecff, 55, 14, { life: 0.6 });
        this.game.fx.burst(burstP, 0xffaa48, 35, 11, { life: 0.55 });
        this.game.audio.spaceExplosion(0.55, burstP);
        this.game.cam.shake(0.52);
        this.game.hud.toast(
          i === 0 ? 'BARRICADE SHATTERED! Hurl the Order 66 Clones into the abyss!' : 'INNER BARRIER BREACHED! Advance to the chasm bridge!',
          '#6cecff',
        );
        break;
      }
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
          text: 'Gideon keys the override code. The blast doors groan open, revealing your purple Eta-2 Jedi Interceptor. "Go, General. Get off Coruscant before the Orbital Venator picket locks down the sector."',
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
          text: 'The apparition fades into drifting snow. In your right hand hums a serene, pure white lightsaber - and in your mind glows an uncharted hyperspace route to an ancient Star Cluster. Return to your Eta-2 and dock with the distant Golden Hyperspace Ring high above.',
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
    if (this.phase === 'act1_coruscant_flight') {
      return this.act1PatrolWings.filter((w) => w.alive).map((w) => ({ pos: w.pos, alive: true }));
    }
    if (this.phase !== 'act2_isd_battle') return [];
    const out: { pos: THREE.Vector3; alive: boolean }[] = [];
    for (const s of this.isdSubsystems) if (s.alive) out.push({ pos: s.worldPos, alive: true });
    for (const t of this.ties) if (t.alive) out.push({ pos: t.pos, alive: true });
    return out;
  }

  bestTarget(pos: THREE.Vector3, fwd: THREE.Vector3, range: number, maxAngle: number): LockableTarget | null {
    if (!this.active) return null;
    if (this.phase === 'act3_tython') return this.tythonWorld.bestTarget(pos, fwd, range, maxAngle);
    if (this.phase !== 'act2_isd_battle' && this.phase !== 'act1_coruscant_flight') return null;
    let best: LockableTarget | null = null;
    let bestA = maxAngle;
    const zeroVel = _v4.set(0, 0, 0);

    if (this.phase === 'act2_isd_battle') {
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
    }
    const fighterList = this.phase === 'act1_coruscant_flight' ? this.act1PatrolWings : this.ties;
    for (const t of fighterList) {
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
    if (this.phase !== 'act2_isd_battle' && this.phase !== 'act1_coruscant_flight') return false;

    if (this.phase === 'act2_isd_battle') {
      const bridgesAlive = this.isdSubsystems.some(
        (s) => (s.id === 'port_bridge' || s.id === 'stbd_bridge') && s.alive,
      );

      // 1. Check 6 Structural Republic Venator Hull Zones
      for (const s of this.isdSubsystems) {
        if (!s.alive) continue;
        const hitR = s.radius + (b.kind === 'missile' ? 9.5 : 4.2);
        if (distPointSeg3(s.worldPos, from, to).d < hitR) {
          const mult = s.id === 'mid_hypermatter' && !bridgesAlive ? 1.55 : 1.0;
          const dmg = b.damage * (b.kind === 'missile' ? 2.4 : 1.15) * mult;
          s.hp -= dmg;
          this.game.fx.burst(to, 0xffa848, 16, 12, { life: 0.4, gravity: 0 });
          if (s.hp <= 0) {
            s.alive = false;
            this.game.fx.burst(s.worldPos, 0xff8028, 78, 28, { life: 0.95, gravity: 0 });
            this.game.fx.flash(s.worldPos, 0xfff0b0, 3.8, 0.38);
            this.game.debris.burst(s.worldPos, 8, 1.8, 45);
            this.game.audio.spaceExplosion(1.35, s.worldPos);
            this.game.cam.shake(0.55);
            this.game.hud.toast(`VENATOR ZONE DESTROYED: ${s.name.toUpperCase()}`, '#ffae58');
            if (this.isdSubsystems.every((sub) => !sub.alive)) {
              this.beginIsdDestructionCutscene();
            }
          }
          return true;
        }
      }
    }

    // 2. Check V-Wing Interceptors (Act I-C skyline patrols & Act II-A Venator squadron)
    const squad = this.phase === 'act1_coruscant_flight' ? this.act1PatrolWings : this.ties;
    for (const t of squad) {
      if (!t.alive) continue;
      const hitR = b.kind === 'missile' ? 11.5 : 7.5;
      if (distPointSeg3(t.pos, from, to).d < hitR) {
        t.hp -= b.damage * (b.kind === 'missile' ? 2.5 : 1.25);
        this.game.fx.burst(to, 0x70e8ff, 12, 8, { life: 0.32, gravity: 0 });
        if (t.hp <= 0) {
          t.alive = false;
          t.group.visible = false;
          t.respawnT = 11.5;
          this.game.fx.burst(t.pos, 0xff7c28, 45, 18, { life: 0.72, gravity: 0 });
          this.game.debris.burst(t.pos, 5, 0.9, 36);
          this.game.audio.spaceExplosion(0.85, t.pos);
          this.game.hud.toast('V-Wing Interceptor Destroyed!', '#b46cff');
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
      this.maceEta2.placeFlying(ISD_POS.x + 185, ISD_POS.y + 84, ISD_POS.z + 245, Math.PI * 0.18, 72);
    }
    this.onCutsceneBannerChange?.(
      true,
      'CORUSCANT APPROACH // REPUBLIC VENATOR CRITICAL',
      'Command bridges & hypermatter core breached - tearing the hull apart!',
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
      if (this.phase === 'act1_coruscant_flight') {
        if (!sc.background || !(sc.background as THREE.Color).isColor) sc.background = new THREE.Color(0x111a2e);
        else (sc.background as THREE.Color).setHex(0x111a2e);
        this.game.setSceneFog(0x18253c, 0.00085);
        if (sun) {
          sun.color.setHex(0xffbe82);
          sun.intensity = 2.05;
        }
        if (hemi) {
          hemi.color.setHex(0x6ea6dc);
          hemi.groundColor.setHex(0x281c28);
          hemi.intensity = 1.1;
        }
      } else {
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
      case 'act1_coruscant_flight':
        this.updateAct1CoruscantFlight(dt);
        break;
      case 'act2_hyperspace_cruise':
        this.updateAct2HyperspaceCruise();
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
      case 'act2_blue_ring_hyperspace':
        this.updateAct2BlueRingHyperspace();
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
    for (const bar of this.barricades) {
      if (bar.broken && bar.group.visible) {
        let anyVisible = false;
        for (const bp of bar.pieces) {
          bp.vel.y -= 22 * dt;
          bp.mesh.position.addScaledVector(bp.vel, dt);
          bp.mesh.rotation.x += bp.rot.x * dt;
          bp.mesh.rotation.y += bp.rot.y * dt;
          bp.mesh.rotation.z += bp.rot.z * dt;
          if (bp.mesh.position.y > -65) anyVisible = true;
        }
        if (!anyVisible) bar.group.visible = false;
      }
    }

    // Crackling electrified conduit arcs in gaps
    for (let i = 0; i < this.conduitBolts.length; i++) {
      const cb = this.conduitBolts[i];
      cb.bolt.setArc(cb.a, cb.b, cb.pts, 0.55, 0.35, 0.9);
    }

    // Sliding landing bay blast doors
    if (this.captainDialogueDone && this.bayDoorOpen < 1) {
      this.bayDoorOpen = Math.min(1, this.bayDoorOpen + dt * 1.1);
      this.bayDoorLeft.position.x = -5.9 - this.bayDoorOpen * 9.5;
      this.bayDoorRight.position.x = 5.9 + this.bayDoorOpen * 9.5;
    }

    // Conflicted Clone Captain CT-4119 guard idle breathing & scan motion
    const updateGuard = this.captainSkinGroup?.userData.updateIdle as ((time: number, actionActive?: boolean) => void) | undefined;
    if (updateGuard) {
      updateGuard(this.game.time, !this.captainDialogueDone);
    }

    // Pulse landing pad beacon & ambient neon lights
    this.padBeaconRing.rotation.z += dt * 0.9;
    this.fxLightA.color.setHex(0x60d8ff);
    this.fxLightA.position.set(fp.x, ACT1_FLOOR_Y + 6, Math.max(-220, Math.min(340, fp.z - 8)));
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
      const safeZ =
        p.pos.z > 148 ? 172 :
        p.pos.z > 98 ? 118 :
        p.pos.z > 59 ? 78 :
        p.pos.z > 15 ? 37 : -45;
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
      'The Republic is ash... my left hand severed, my lightsaber gone. Only the Force remains.',
      'PRESS SPACE / A TO SKIP',
    );
    const u = smoothstep(0, dur, this.phaseT);
    const cam = this.game.camera;
    cam.position.set(
      lerp(18, 3.6, u),
      lerp(ACT1_FLOOR_Y + 26, ACT1_FLOOR_Y + 2.4, u),
      lerp(306, ACT1_START.z + 5.5, u),
    );
    cam.lookAt(ACT1_START.x, ACT1_FLOOR_Y + 1.35, ACT1_START.z - 2.0);
    this.game.player.footFrame(dt);

    if (this.phaseT >= dur || (this.cutsceneSkipArmed && skipPressed)) {
      this.setPhase('act1_push_tutorial');
      this.game.hud.toast('ACT I-A: Use Force Push (F / LMB) to shatter the barricades!', '#70e8ff');
    }
  }

  private updateAct1PushTutorial(_dt: number): void {
    const p = this.game.player;
    const aliveClones = this.game.enemies.ground.filter((e) => e.alive).length;
    const allBroken = this.barricades.every((b) => b.broken);
    if (allBroken && (aliveClones <= 6 || p.pos.z < 176)) {
      this.saveCheckpoint(1, true);
      p.forcePower = 2; // Auto-select Force Grab for Bridge Tutorial!
      this.setPhase('act1_grab_and_gaps');
      this.game.hud.toast('ACT I-B: Hold F / R2 (Force Grab) to yank the 34m Catwalk Bridge!', '#70f0ff');
    }
  }

  private updateAct1GrabAndGaps(dt: number): void {
    const p = this.game.player;
    const inp = this.game.input;

    // Force Grab / Pull 34m retractable Catwalk Bridge Span
    if (this.bridgeProgress < 1 && p.pos.z < 182 && p.pos.z > 128) {
      const pullHeld = inp.down('KeyF') || inp.down('KeyV') || inp.mouseDown(1) || inp.pad.rt > 0.4;
      if (pullHeld) {
        this.bridgeProgress = Math.min(1, this.bridgeProgress + dt * 0.44);
        const zCur = lerp(ACT1_BRIDGE_NORTH_Z - 17, (ACT1_BRIDGE_NORTH_Z + ACT1_BRIDGE_SOUTH_Z) * 0.5, this.bridgeProgress);
        this.bridgeGroup.position.set(0, ACT1_FLOOR_Y, zCur);

        const handPos = p.pos.clone().add(new THREE.Vector3(0, 1.35, -0.5));
        const anchorPos = new THREE.Vector3(0, ACT1_FLOOR_Y + 0.4, zCur + 17);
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
          this.game.hud.toast('Bridge Locked! Leap the 3 Conduit Gaps with Double Jump & Flash Speed!', '#6cecff');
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
      if (d < 7.0 || (d < 12.5 && (inp.pressed('KeyF') || inp.padPressed(PAD.Y)))) {
        this.openCaptainMoralDialogue();
      }
    }
  }

  private updateAct1LandingBay(_dt: number): void {
    const p = this.game.player;
    if (p.mode === 'ship' && this.maceEta2 && this.maceEta2.state === 'flying') {
      this.setPhase('act1_shaft_ascent');
      this.game.hud.toast('Climb up through the neon extraction shaft into Coruscant Skies!', '#c48eff');
    }
  }

  private updateAct1ShaftAscent(): void {
    const s = this.maceEta2;
    if (!s) return;
    if (s.pos.y > ACT1_FLOOR_Y + 135 || s.pos.distanceTo(ACT1_SHIP_PAD) > 175) {
      // Transition seamlessly from extraction shaft straight into Coruscant Skyline Flight Tutorial!
      this.act1FlightGateIdx = 0;
      for (const fg of this.act1FlightGates) fg.group.visible = true;
      for (let i = 0; i < this.act1PatrolWings.length; i++) {
        const pw = this.act1PatrolWings[i];
        pw.alive = true;
        pw.hp = pw.maxHp;
        pw.respawnT = 0;
        pw.orbitAngle = (i / this.act1PatrolWings.length) * Math.PI * 2;
        const base = ACT1_FLIGHT_GATES[1];
        pw.pos.set(base.x + Math.cos(pw.orbitAngle) * pw.orbitRadius, base.y + pw.orbitHeight, base.z + Math.sin(pw.orbitAngle) * pw.orbitRadius);
        pw.group.position.copy(pw.pos);
        pw.group.visible = true;
      }
      s.placeFlying(0, 260, -230, Math.PI, 92);
      this.game.player.pos.copy(s.pos);
      this.setPhase('act1_coruscant_flight');
      this.game.hud.toast('CORUSCANT SKYLINE: Fly the 6 Sky Gates (Shift Boost, LMB Lasers, E Missiles)!', '#72e8ff');
    }
  }

  private updateFighterSquad(
    squad: CampaignTie[],
    center: THREE.Vector3,
    localOffsetRef: THREE.Vector3,
    playerPos: THREE.Vector3,
    boltColor: number,
    dt: number,
  ): void {
    for (let i = 0; i < squad.length; i++) {
      const t = squad[i];
      if (!t.alive) {
        t.respawnT -= dt;
        if (t.respawnT <= 0) {
          t.alive = true;
          t.hp = t.maxHp;
          t.group.visible = true;
          t.pos.set(center.x + (i - squad.length * 0.5) * 32, center.y - 18, center.z + 20);
        }
        continue;
      }
      t.orbitAngle += dt * (0.48 + (i % 3) * 0.12);
      const goalX = center.x + Math.cos(t.orbitAngle) * t.orbitRadius;
      const goalY = center.y + t.orbitHeight + Math.sin(t.orbitAngle * 2) * 28;
      const goalZ = center.z + Math.sin(t.orbitAngle) * t.orbitRadius;
      _v1.set(goalX, goalY, goalZ);
      if (t.pos.distanceTo(playerPos) < 380) {
        _v1.lerp(playerPos, 0.34);
      }
      _v2.copy(_v1).sub(t.pos);
      if (_v2.lengthSq() > 1) _v2.normalize();
      t.fwd.lerp(_v2, Math.min(1, dt * 2.6)).normalize();
      t.vel.copy(t.fwd).multiplyScalar(82);
      t.pos.addScaledVector(t.vel, dt);
      t.group.position.copy(t.pos).sub(localOffsetRef);
      _m1.lookAt(_v3.copy(t.pos).add(t.fwd), t.pos, _up);
      _q1.setFromRotationMatrix(_m1);
      t.group.quaternion.copy(_q1);

      t.fireCD -= dt;
      if (t.fireCD <= 0 && t.pos.distanceTo(playerPos) < 380) {
        t.fireCD = 1.65 + (i % 3) * 0.35;
        _v3.copy(playerPos).sub(t.pos).normalize();
        if (_v3.dot(t.fwd) > 0.45) {
          this.game.bolts.fire(t.pos, _v3.multiplyScalar(430), 'enemy', {
            color: boltColor,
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

  private updateAct1CoruscantFlight(dt: number): void {
    const s = this.maceEta2;
    if (!s) return;
    const activeGate = ACT1_FLIGHT_GATES[Math.min(this.act1FlightGateIdx, ACT1_FLIGHT_GATES.length - 1)];

    for (let i = 0; i < this.act1FlightGates.length; i++) {
      const fg = this.act1FlightGates[i];
      const active = i === this.act1FlightGateIdx;
      fg.group.visible = i >= this.act1FlightGateIdx;
      fg.ring.rotation.z += dt * (active ? 2.4 : 0.7);
      fg.mat.opacity = active ? 0.88 + Math.sin(this.elapsed * 6) * 0.12 : 0.32;
    }

    const patrolOrigin = _v4.set(0, 0, 0);
    this.updateFighterSquad(this.act1PatrolWings, activeGate, patrolOrigin, s.pos, 0x52ff74, dt);

    if (activeGate && s.pos.distanceTo(activeGate) < 68) {
      this.game.fx.burst(activeGate, 0x6cecff, 46, 22, { life: 0.72, gravity: 0 });
      this.game.audio.dialogueChime('light');
      this.act1FlightGateIdx++;
      if (this.act1FlightGateIdx >= ACT1_FLIGHT_GATES.length) {
        for (const fg of this.act1FlightGates) fg.group.visible = false;
        for (const pw of this.act1PatrolWings) {
          pw.alive = false;
          pw.group.visible = false;
        }
        this.blueJumpSwapped = false;
        this.setPhase('act2_hyperspace_cruise');
        this.game.hyperspace.trigger(5.5, 0.85, 'blue');
        this.game.hud.toast('ENTERING BLUE HYPERSPACE...', '#72e8ff');
      } else {
        this.game.hud.toast(
          `Sky Gate ${this.act1FlightGateIdx}/${ACT1_FLIGHT_GATES.length} Cleared!`,
          '#72e8ff',
        );
      }
    }
  }

  private updateAct2HyperspaceCruise(): void {
    const s = this.maceEta2!;
    this.game.camera.position.set(s.pos.x, s.pos.y + 3.6, s.pos.z + 11.5);
    this.game.camera.lookAt(s.pos.x, s.pos.y + 0.5, s.pos.z - 60);

    this.onCutsceneBannerChange?.(
      true,
      'CORUSCANT ESCAPE // BLUE HYPERSPACE',
      'Jumping clear of Coruscant orbital airspace...',
      '',
    );

    if (!this.blueJumpSwapped && this.phaseT >= 2.75) {
      this.blueJumpSwapped = true;
      this.act1Group.visible = false;
      this.spaceBackdropGroup.visible = true;
      this.isdGroup.visible = true;
      this.resetStarDestroyer();
      this.applyActiveColliders();
      this.saveCheckpoint(2, true);
      s.placeFlying(ISD_PLAYER_START.x, ISD_PLAYER_START.y, ISD_PLAYER_START.z, Math.PI, 85);
      this.game.player.pos.copy(s.pos);
    }

    if (!this.game.hyperspace.isActive() && this.phaseT > 5.6) {
      this.setPhase('act2_isd_cutscene');
    }
  }

  // ---------------------------------------------------------------------------
  // Act II-A: Republic Venator Emergence, V-Wing Battle & 5-Part Breakup
  // ---------------------------------------------------------------------------
  private updateAct2IsdCutscene(dt: number, skipPressed: boolean): void {
    const dur = 5.4;
    this.onCutsceneBannerChange?.(
      true,
      'CORUSCANT APPROACH // REPUBLIC VENATOR INTERCEPT',
      'A Republic Venator Star Destroyer and V-Wing squadron intercept your escape vector!',
      'PRESS SPACE / A TO SKIP',
    );
    const cam = this.game.camera;
    const s = this.maceEta2!;

    s.pos.set(0, SPACE_Y, ISD_PLAYER_START.z - this.phaseT * 18);
    s.sync();

    if (this.phaseT < 1.8) {
      this.isdHullMesh.visible = false;
      for (const sub of this.isdSubsystems) sub.mesh.visible = false;
      cam.position.set(s.pos.x + 14, s.pos.y + 4.5, s.pos.z - 16);
      cam.lookAt(s.pos);
    } else {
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
      this.isdGroup.position.set(ISD_POS.x, ISD_POS.y, lerp(ISD_POS.z - 980, ISD_POS.z, easeOut));
      this.isdFlashRing.scale.setScalar(1 + emergeU * 7.2);
      (this.isdFlashRing.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - emergeU * 1.1);

      const camU = smoothstep(1.8, dur, this.phaseT);
      cam.position.set(
        lerp(s.pos.x - 18, s.pos.x + 14, camU),
        lerp(s.pos.y + 9, s.pos.y + 18, camU),
        lerp(s.pos.z + 26, s.pos.z + 36, camU),
      );
      cam.lookAt(this.isdGroup.position.x, this.isdGroup.position.y + 18, this.isdGroup.position.z);
    }

    this.fxLightA.color.setHex(0x88e8ff);
    this.fxLightA.position.copy(this.isdGroup.position).add(new THREE.Vector3(0, 35, 130));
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
      this.game.hud.toast('Target all 6 Venator Hull Zones via scanner & battle the V-Wing squadron!', '#7ce8ff');
    }
  }

  private updateAct2IsdBattle(dt: number): void {
    const s = this.maceEta2;
    if (!s) return;

    // Update Venator structural scanner positions & emit authentic hull fire/smoke when damaged or destroyed
    for (const sub of this.isdSubsystems) {
      sub.worldPos.copy(ISD_POS).add(sub.localOffset);
      if (sub.hp < sub.maxHp * 0.72) {
        sub.smokeAcc += dt;
        const interval = sub.alive ? 0.22 : 0.34;
        if (sub.smokeAcc >= interval) {
          sub.smokeAcc = 0;
          this.game.fx.burst(sub.worldPos, sub.alive ? 0xff762a : 0xff4c24, sub.alive ? 3 : 2, 8, {
            life: 0.48,
            gravity: 0,
          });
        }
      }
    }

    // Venator dorsal/broadside Republic cyan turbolaser volleys
    this.isdFireTimer -= dt;
    if (this.isdFireTimer <= 0 && s.pos.distanceTo(ISD_POS) < 1100) {
      this.isdFireTimer = 0.85;
      const aliveSub = this.isdSubsystems.find((sub) => sub.alive);
      const fireFrom = (aliveSub ? aliveSub.worldPos : ISD_POS).clone();
      fireFrom.x += (Math.random() - 0.5) * 44;
      _v1.copy(s.pos).sub(fireFrom).normalize();
      _v1.x += (Math.random() - 0.5) * 0.08;
      _v1.y += (Math.random() - 0.5) * 0.08;
      _v1.normalize().multiplyScalar(375);
      this.game.bolts.fire(fireFrom, _v1, 'enemy', { color: 0x54d8ff, damage: 6, length: 26, width: 2.4, life: 3.0 });
      this.game.audio.turbolaser(fireFrom);
    }

    this.updateFighterSquad(this.ties, ISD_POS, ISD_POS, s.pos, 0x52ff74, dt);

    this.fxLightA.color.setHex(0xb458ff);
    this.fxLightA.position.copy(s.pos);
    this.fxLightA.intensity = 1.6;
    this.fxLightB.color.setHex(0x62d8ff);
    this.fxLightB.position.copy(ISD_POS).add(new THREE.Vector3(0, 42, 24));
    this.fxLightB.intensity = 3.0;
  }

  private updateAct2IsdDestruction(dt: number, skipPressed: boolean): void {
    const dur = 8.5;
    const cam = this.game.camera;
    const s = this.maceEta2!;

    // Mace's Purple Eta-2 banks triumphantly away from the dying Republic Venator
    s.pos.x += dt * 34;
    s.pos.y += dt * 11;
    s.pos.z -= dt * 40;
    s.sync();

    const u = smoothstep(0, dur, this.phaseT);
    cam.position.set(
      lerp(ISD_POS.x + 250, ISD_POS.x + 390, u),
      lerp(ISD_POS.y + 105, ISD_POS.y + 165, u),
      lerp(ISD_POS.z + 290, ISD_POS.z + 420, u),
    );
    cam.lookAt(ISD_POS.x, ISD_POS.y + 12, ISD_POS.z);

    // Stage 1 (0..2.6s): Sequential bow-to-stern internal chain explosions along 470m spine
    if (this.phaseT < 2.6) {
      this.isdDestructExplTimer -= dt;
      if (this.isdDestructExplTimer <= 0) {
        this.isdDestructExplTimer = 0.22;
        const frac = clamp(this.phaseT / 2.5, 0, 1);
        const ez = lerp(185, -195, frac);
        const ep = new THREE.Vector3(
          ISD_POS.x + (Math.random() - 0.5) * 70,
          ISD_POS.y + (Math.random() - 0.3) * 38,
          ISD_POS.z + ez,
        );
        this.game.fx.burst(ep, frac > 0.65 ? 0x70e8ff : 0xff8428, 52, 28, { life: 0.9, gravity: 0 });
        this.game.fx.flash(ep, 0xfff0b0, 3.6, 0.28);
        this.game.debris.burst(ep, 6, 2.4, 52);
        this.game.audio.spaceExplosion(1.15, ep);
        this.game.cam.shake(0.42);
      }
      this.isdHullMesh.rotation.z += dt * 0.08;
    }

    // Stage 2 (2.6s): Blinding hypermatter core detonation -> swap intact Venator into 5 physical breakaway hull sections!
    if (this.phaseT >= 2.6 && this.isdDestructStage === 0) {
      this.isdDestructStage = 1;
      const coreP = ISD_POS.clone().add(new THREE.Vector3(0, 18, -42));
      this.game.fx.burst(coreP, 0xffaa38, 130, 56, { life: 1.55, gravity: 0 });
      this.game.fx.burst(ISD_POS, 0x70e8ff, 95, 48, { life: 1.35, gravity: 0 });
      this.game.fx.flash(ISD_POS, 0xffffff, 9.0, 0.62);
      this.game.debris.burst(ISD_POS, 16, 4.2, 76);
      this.game.audio.spaceExplosion(2.4, ISD_POS);
      this.game.hud.flare('#ffc878', 0.95, 0.5, 0.5, 0.7);
      this.game.cam.shake(0.9);
      this.isdShockRing.visible = true;
      this.isdShockRing.scale.setScalar(1);
      this.isdHullMesh.visible = false;
      for (const ch of this.venatorChunks) {
        ch.group.visible = true;
        ch.group.position.set(0, 0, 0);
        ch.group.rotation.set(0, 0, 0);
      }
    }

    // Stage 3 (2.6..8.5s): Expanding shockwave + drifting/tumbling Venator hull pieces + fracture seam fire
    if (this.isdDestructStage >= 1) {
      const su = clamp((this.phaseT - 2.6) / 3.8, 0, 1);
      this.isdShockRing.scale.setScalar(1 + su * 16);
      (this.isdShockRing.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - su) * 0.92);

      this.isdDestructExplTimer -= dt;
      const emitSeam = this.isdDestructExplTimer <= 0;
      if (emitSeam) this.isdDestructExplTimer = 0.26;

      for (let i = 0; i < this.venatorChunks.length; i++) {
        const ch = this.venatorChunks[i];
        ch.group.position.addScaledVector(ch.vel, dt);
        ch.group.rotation.x += ch.rotVel.x * dt;
        ch.group.rotation.y += ch.rotVel.y * dt;
        ch.group.rotation.z += ch.rotVel.z * dt;
        if (emitSeam && this.phaseT < dur - 0.8) {
          _v1.copy(ch.fractureOff).applyEuler(ch.group.rotation).add(ch.group.position).add(ISD_POS);
          this.game.fx.burst(_v1, i % 2 === 0 ? 0xff7824 : 0x62d8ff, 8, 14, { life: 0.65, gravity: 0 });
        }
      }
    }

    this.fxLightB.color.setHex(0xff8c30);
    this.fxLightB.position.copy(ISD_POS);
    this.fxLightB.intensity = this.phaseT >= 2.6 ? Math.max(0, 7.0 * (1 - (this.phaseT - 2.6) / 4.8)) : 3.5;

    if (this.phaseT >= dur || (this.cutsceneSkipArmed && skipPressed)) {
      this.isdGroup.visible = false;
      this.isdShockRing.visible = false;
      for (const ch of this.venatorChunks) ch.group.visible = false;
      this.iceMoonGroup.visible = true;
      this.ringGroup.visible = true;
      this.resetIceShrine(false);
      this.applyActiveColliders();
      this.saveCheckpoint(3, true);
      this.boardEta2Flying(new THREE.Vector3(0, SPACE_Y + 340, -5150), Math.PI, 95);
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
      this.shrineSaberGroup.position.y = 2.15 + Math.sin(this.elapsed * 2.6) * 0.14;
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
      this.applyActiveColliders();
      this.game.hud.toast('Traverse the glacial canyon and purify the Sith crystal!', '#ff8496');
    }
  }

  private updateAct2IceMoonShrine(dt: number): void {
    const p = this.game.player;
    const inp = this.game.input;
    if (this.purifyDialogDone || isDialogueOpen()) return;

    // Keep player safely inside expanded 185m polar ice cap radius
    const dx = p.pos.x - ICE_MOON_CENTER.x;
    const dz = p.pos.z - ICE_MOON_CENTER.z;
    const r = Math.hypot(dx, dz);
    if (r > 125) {
      p.pos.x = ICE_MOON_CENTER.x + (dx / r) * 125;
      p.pos.z = ICE_MOON_CENTER.z + (dz / r) * 125;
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
      this.applyActiveColliders();
      this.game.hud.toast('Climb toward the distant Golden Hyperspace Ring high above the Ice Moon!', '#ffd670');
    }
  }

  // ---------------------------------------------------------------------------
  // Act II-C: Distant Golden Hyperspace Ring -> RED Hyperspace -> Star Cluster
  // ---------------------------------------------------------------------------
  private updateAct2RingApproach(): void {
    const s = this.maceEta2;
    if (!s) return;
    const pulse = 0.65 + Math.sin(this.elapsed * 5) * 0.35;
    this.ringBeaconMat.opacity = pulse;
    this.fxLightA.color.setHex(0xffd268);
    this.fxLightA.position.copy(RING_POS);
    this.fxLightA.intensity = 4.2;
    this.fxLightB.intensity = 0;

    if (s.pos.distanceTo(RING_POS) < 42) {
      this.ringJumpSwapped = false;
      this.setPhase('act2_ring_lockin');
      this.game.audio.targetLock();
      this.game.hud.toast('GOLDEN HYPERSPACE RING ENGAGED - CALCULATING STAR CLUSTER JUMP!', '#72e8ff');
    }
  }

  private updateAct2RingLockin(dt: number): void {
    const dur = 1.85;
    const s = this.maceEta2!;
    const u = smoothstep(0, dur, this.phaseT);

    // Smoothly snap Purple Eta-2 into the golden docking ring clamp socket
    s.pos.lerp(RING_POS, Math.min(1, dt * 6));
    s.placeFlying(s.pos.x, s.pos.y, s.pos.z, Math.PI, 45);
    s.sync();

    // Charge ring emitters from warm gold -> blazing cyan-blue hyperdrive
    _colB.setHex(0x62e4ff);
    _colA.setHex(0xffd262).lerp(_colB, u);
    for (const em of this.ringEmitterMats) em.color.copy(_colA);
    this.ringBeaconMat.color.copy(_colA);
    this.ringSpinner.rotation.z += dt * (1.5 + u * 6.5);

    const cam = this.game.camera;
    cam.position.set(RING_POS.x + lerp(32, 16, u), RING_POS.y + lerp(12, 6, u), RING_POS.z + lerp(44, 24, u));
    cam.lookAt(RING_POS);

    this.onCutsceneBannerChange?.(
      true,
      'GOLDEN HYPERSPACE RING // STAR CLUSTER JUMP',
      'Coordinates locked. Engaging blue hyperdrive corridor...',
      '',
    );

    if (this.phaseT >= dur) {
      this.setPhase('act2_blue_ring_hyperspace');
      this.game.hyperspace.trigger(3.2, 0.85, 'blue');
    }
  }

  private updateAct2BlueRingHyperspace(): void {
    const s = this.maceEta2!;
    this.game.camera.position.set(s.pos.x, s.pos.y + 3.6, s.pos.z + 11.5);
    this.game.camera.lookAt(s.pos.x, s.pos.y + 0.5, s.pos.z - 60);

    // Mid-tunnel inside opaque blue plasma: swap Ice Moon + Ring -> Star Cluster Nebula!
    if (!this.ringJumpSwapped && this.phaseT >= 1.55) {
      this.ringJumpSwapped = true;
      this.iceMoonGroup.visible = false;
      this.ringGroup.visible = false;
      this.clusterGroup.visible = true;
      this.clusterWpIdx = 0;
      s.placeFlying(CLUSTER_START.x, CLUSTER_START.y, CLUSTER_START.z, Math.PI, 105);
      this.game.player.pos.copy(s.pos);
    }

    if (!this.game.hyperspace.isActive() && this.phaseT > 3.5) {
      this.setPhase('act2_star_cluster');
      this.game.hud.toast('STAR CLUSTER NEBULA - Follow the Golden-Violet Force Beacons!', '#ffd670');
    }
  }

  private updateAct2RedHyperspace(_dt: number): void {
    const s = this.maceEta2!;
    // Keep camera smoothly trailing Mace's Purple Eta-2 inside the roaring Crimson Red Hyperspace Tunnel!
    this.game.camera.position.set(s.pos.x, s.pos.y + 3.6, s.pos.z + 11.5);
    this.game.camera.lookAt(s.pos.x, s.pos.y + 0.5, s.pos.z - 60);

    this.onCutsceneBannerChange?.(
      true,
      'UNKNOWN REGIONS // CRIMSON HYPERSPACE',
      'Breaching the scarlet hyperspace anomaly toward ancient Tython...',
      '',
    );

    // Mid-tunnel: clear waypoint rings & position Eta-2 overlooking Tython orbital rim!
    if (!this.redJumpSwapped && this.phaseT >= 1.65) {
      this.redJumpSwapped = true;
      for (const wp of this.clusterWaypoints) wp.group.visible = false;
      s.placeFlying(0, SPACE_Y + 28, -12180, Math.PI, 72);
      this.game.player.pos.copy(s.pos);
    }

    if (!this.game.hyperspace.isActive() && this.phaseT > 3.8) {
      this.saveCheckpoint(4, false, true);
      this.setPhase('act2_finale_cutscene');
      this.onCutsceneBannerChange?.(
        true,
        'UNKNOWN REGIONS // TYTHON - WORLD OF THE WHILLS',
        'Emerging from crimson hyperspace above ancient Tython. The path to the Shadow Master begins...',
        'PRESS SPACE / A TO CONTINUE',
      );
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
        // Reached far rim of nebula -> trigger final crimson hyperspace anomaly to Tython!
        this.redJumpSwapped = false;
        this.setPhase('act2_red_hyperspace');
        this.game.hyperspace.trigger(3.4, 0.9, 'red');
        this.game.hud.toast('STAR CLUSTER CLEARED - ENGAGING CRIMSON HYPERSPACE JUMP TO TYTHON!', '#ff6274');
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
    s.pos.set(0, SPACE_Y + 28, lerp(-12180, -12420, u));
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
