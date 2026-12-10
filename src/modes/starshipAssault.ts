import * as THREE from 'three';
import type { Game } from '../game';
import type { Audio } from '../core/audio';
import type { Bolt } from '../fx/bolts';
import type { Ship, ShipVariant } from '../vehicles/ship';
import type { SpaceRadarContact, SpaceTarget } from '../world/space';
import { addInkOutline, toonMat } from '../core/toon';
import { clamp, distPointSeg3, fbm, gauss, lerp, mulberry32, smoothstep } from '../core/math';
import {
  buildAWingMesh,
  buildTieBomberMesh,
  buildTieInterceptorMesh,
  buildXWingMesh,
  buildYWingMesh,
  type BuiltShipMesh,
} from '../entities/shipMeshes';
import { buildArc170Mesh } from '../entities/arc170Mesh';

// ============================================================================
// Public Types & Metadata
// ============================================================================

export type AssaultMapId = 'coruscant' | 'hoth' | 'scarif' | 'kamino';
export type AssaultFaction = 'alliance' | 'empire';

export interface AssaultMapMeta {
  id: AssaultMapId;
  name: string;
  subtitle: string;
  environment: string;
  accent: string;
}

export interface AssaultShipOption {
  variant: ShipVariant;
  faction: AssaultFaction;
  name: string;
  role: string;
  stats: string;
}

export interface AssaultStatus {
  active: boolean;
  mapId: AssaultMapId;
  mapName: string;
  playerFaction: AssaultFaction;
  allianceTickets: number;
  empireTickets: number;
  maxTickets: number;
  playerKills: number;
  playerDeaths: number;
  objectivesAlive: number;
  objectivesTotal: number;
  objectiveLabel: string;
  respawnTimer: number;
  winner: AssaultFaction | null;
  elapsed: number;
}

export const STARTING_TICKETS = 35;

export const ASSAULT_MAPS: AssaultMapMeta[] = [
  {
    id: 'coruscant',
    name: 'Battle over Coruscant',
    subtitle: 'Capital Fleet Space Assault',
    environment: 'Orbital Space',
    accent: '#66d8ff',
  },
  {
    id: 'hoth',
    name: 'Hoth Rebel Outpost',
    subtitle: 'AT-AT Assault & Echo Base',
    environment: 'Frozen Tundra',
    accent: '#b8e4ff',
  },
  {
    id: 'scarif',
    name: 'Scarif Tropical Islands',
    subtitle: 'Citadel Tower & Shield Gate',
    environment: 'Tropical Lagoon',
    accent: '#36e6c8',
  },
  {
    id: 'kamino',
    name: 'Kamino: Tipoca City',
    subtitle: 'Stormy Ocean & Rolling Swells',
    environment: 'Storm Ocean',
    accent: '#52b8ff',
  },
];

export const ASSAULT_SHIPS: AssaultShipOption[] = [
  {
    variant: 'starfighter',
    faction: 'alliance',
    name: 'X-Wing',
    role: 'Multi-Role',
    stats: 'Balanced Speed | Quad Lasers | Deflector Shields',
  },
  {
    variant: 'awing',
    faction: 'alliance',
    name: 'A-Wing',
    role: 'Fast Interceptor',
    stats: 'Max Speed | Razor Agility | Rapid Lasers',
  },
  {
    variant: 'ywing',
    faction: 'alliance',
    name: 'Y-Wing',
    role: 'Heavy Bomber',
    stats: 'Heavy Armor | High-Impact Cannons | Fast Rockets',
  },
  {
    variant: 'arc170',
    faction: 'alliance',
    name: 'ARC-170',
    role: 'Heavy Gunship',
    stats: 'Heavy Shields | Heavy Wing Cannons | Strike Fighter',
  },
  {
    variant: 'tie_interceptor',
    faction: 'empire',
    name: 'TIE Interceptor',
    role: 'Fast Interceptor',
    stats: 'Blistering Speed | Quad Rapid Fire | Elite Agility',
  },
  {
    variant: 'tie_bomber',
    faction: 'empire',
    name: 'TIE Bomber',
    role: 'Heavy Assault',
    stats: 'Reinforced Hull | Heavy Lasers | Rapid Ordnance',
  },
];

type ExtendedAudio = Audio & {
  spaceExplosion?: (scale?: number, at?: THREE.Vector3) => void;
  tieFlyby?: () => void;
  waterSkim?: (intensity: number) => void;
  tieLaser?: (at?: THREE.Vector3) => void;
  xwingLaser?: (at?: THREE.Vector3) => void;
  heavyLaser?: (at?: THREE.Vector3) => void;
  protonTorpedo?: (at?: THREE.Vector3) => void;
};

// ============================================================================
// Reusable Scratch Objects (Zero Per-Frame Allocations)
// ============================================================================

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _v6 = new THREE.Vector3();
const _push = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m4 = new THREE.Matrix4();
const _fwdAxis = new THREE.Vector3(0, 0, 1);
const _upAxis = new THREE.Vector3(0, 1, 0);
const _cA = new THREE.Color();
const _cB = new THREE.Color();

const COL_SUN_DEFAULT = new THREE.Color(0xfff1dc);

// Kamino rolling ocean wave color stops
const COL_WAVE_TROUGH = new THREE.Color(0x0d2438);
const COL_WAVE_MID = new THREE.Color(0x184666);
const COL_WAVE_UPPER = new THREE.Color(0x3b8fb2);
const COL_WAVE_FOAM = new THREE.Color(0xe8f6ff);

// ============================================================================
// Deterministic Terrain & Wave Height Functions
// ============================================================================

export function hothHeightAt(x: number, z: number): number {
  const absX = Math.abs(x);
  // Central Echo Valley corridor runs north-south for AT-AT march
  const valleyFlat = smoothstep(135, 340, absX);
  const northWall = smoothstep(-360, -560, z);
  const southRidge = smoothstep(520, 820, z);

  const n1 = fbm(x * 0.0022 + 11.4, z * 0.0022 - 5.2, 4);
  const n2 = fbm(x * 0.0065 - 3.7, z * 0.0065 + 8.1, 3);
  const ridge = 1 - Math.abs(n2 * 2 - 1);

  let h = 11 + n1 * 14 + n2 * 4;
  // Jagged 110-190 m alpine flanking mountains
  h += valleyFlat * (88 + ridge * 96 + n1 * 38);
  // North Echo Base mountain range
  h += northWall * (92 + ridge * 78 + n1 * 32);
  // Gentle distant southern peaks
  h += southRidge * (54 + ridge * 55);

  // Carve clean Echo Base hangar apron in front of (0, -455)
  const hangarCut = gauss(x, z, 0, -445, 76);
  h = lerp(h, 16, hangarCut * 0.92);

  // Elevated plateau saddle for the v-150 Planetary Ion Cannon at (-110, -430)
  const ionPad = gauss(x, z, -110, -430, 58);
  h = lerp(h, 46, ionPad * 0.88);

  // Flatten Shield Generator shelves
  const genA = gauss(x, z, 88, -420, 44);
  const genB = gauss(x, z, 155, -390, 44);
  h = lerp(h, 28, Math.max(genA, genB) * 0.85);

  return h;
}

const SCARIF_ATOLLS: readonly { x: number; z: number; r: number; h: number }[] = [
  { x: 0, z: -180, r: 150, h: 14 },      // Central Imperial Citadel Island
  { x: -325, z: -45, r: 112, h: 27 },    // West Palm Atoll
  { x: 315, z: -70, r: 108, h: 25 },     // East Palm Atoll
  { x: -245, z: 265, r: 96, h: 19 },     // Southwest Beach Cay
  { x: 265, z: 245, r: 102, h: 21 },     // Southeast Reef Atoll
  { x: -125, z: -475, r: 118, h: 31 },   // North Coral Ridge
];

export function scarifHeightAt(x: number, z: number): number {
  let maxH = -6;
  const n = fbm(x * 0.008 + 4.1, z * 0.008 - 2.3, 3);
  for (let i = 0; i < SCARIF_ATOLLS.length; i++) {
    const a = SCARIF_ATOLLS[i];
    const d = Math.hypot(x - a.x, z - a.z);
    const warpR = a.r * (0.86 + n * 0.28);
    if (d < warpR * 1.35) {
      const t = 1 - smoothstep(0, warpR, d);
      let h = -4 + (a.h + 4) * Math.pow(t, 0.72) + (n - 0.5) * 4.5 * t;
      // Flatten central Citadel plaza neatly
      if (i === 0 && d < 88) {
        h = lerp(h, 11.5, smoothstep(88, 42, d));
      }
      if (h > maxH) maxH = h;
    }
  }
  return maxH;
}

// 4 directional Gerstner-like swell wave components (amplitude sums up to +/-7.2 m)
const KAMINO_WAVES = [
  { dx: 0.86, dz: 0.51, k: 0.0155, omega: 1.45, amp: 3.2, phase: 0.2 },
  { dx: -0.42, dz: 0.91, k: 0.022, omega: 1.92, amp: 2.0, phase: 1.7 },
  { dx: 0.35, dz: -0.94, k: 0.036, omega: 2.65, amp: 1.25, phase: 3.1 },
  { dx: -0.92, dz: -0.39, k: 0.054, omega: 3.35, amp: 0.75, phase: 4.6 },
] as const;

export function kaminoWaveHeight(x: number, z: number, t: number): number {
  let h = 0;
  for (let i = 0; i < KAMINO_WAVES.length; i++) {
    const w = KAMINO_WAVES[i];
    const arg = (x * w.dx + z * w.dz) * w.k + t * w.omega + w.phase;
    const s = Math.sin(arg);
    // Sharpen wave crests slightly for dramatic ocean swells
    h += w.amp * (s + 0.16 * (s * s - 0.5));
  }
  return h;
}

/** Fast analytical wave height + exact normal derivatives for 60 FPS Kamino ocean mesh. */
function kaminoWaveHeightAndGrad(
  x: number,
  z: number,
  t: number,
  out: { h: number; dhdx: number; dhdz: number },
): void {
  let h = 0;
  let dhdx = 0;
  let dhdz = 0;
  for (let i = 0; i < KAMINO_WAVES.length; i++) {
    const w = KAMINO_WAVES[i];
    const arg = (x * w.dx + z * w.dz) * w.k + t * w.omega + w.phase;
    const s = Math.sin(arg);
    const c = Math.cos(arg);
    h += w.amp * (s + 0.16 * (s * s - 0.5));
    const deriv = w.amp * w.k * c * (1 + 0.32 * s);
    dhdx += deriv * w.dx;
    dhdz += deriv * w.dz;
  }
  out.h = h;
  out.dhdx = dhdx;
  out.dhdz = dhdz;
}

// ============================================================================
// Procedural Cached Textures
// ============================================================================

let _beaconTex: THREE.CanvasTexture | null = null;
function getBeaconTexture(): THREE.CanvasTexture {
  if (_beaconTex) return _beaconTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.28, 'rgba(255,255,255,0.82)');
  g.addColorStop(0.62, 'rgba(255,255,255,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  _beaconTex = tex;
  return tex;
}

let _coruscantPlanetTex: THREE.CanvasTexture | null = null;
function getCoruscantPlanetTexture(): THREE.CanvasTexture {
  if (_coruscantPlanetTex) return _coruscantPlanetTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const rnd = mulberry32(197705);

  // Dark midnight planetary shell
  const baseGrad = ctx.createLinearGradient(0, 0, 0, 512);
  baseGrad.addColorStop(0, '#070b18');
  baseGrad.addColorStop(0.5, '#0c1324');
  baseGrad.addColorStop(1, '#060a14');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, 512, 512);

  // Illuminated metropolis sector patches
  for (let i = 0; i < 65; i++) {
    const cx = rnd() * 512;
    const cy = rnd() * 512;
    const rad = 22 + rnd() * 68;
    const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    const warm = rnd() < 0.72;
    gr.addColorStop(0, warm ? 'rgba(255, 198, 102, 0.52)' : 'rgba(92, 214, 255, 0.42)');
    gr.addColorStop(0.5, warm ? 'rgba(220, 128, 42, 0.22)' : 'rgba(42, 138, 210, 0.16)');
    gr.addColorStop(1, 'rgba(10, 16, 30, 0)');
    ctx.fillStyle = gr;
    ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }

  // Glowing golden-amber & cyan orthogonal ecumenopolis city grids
  ctx.lineWidth = 1.1;
  for (let y = 12; y < 512; y += 14 + Math.floor(rnd() * 14)) {
    ctx.strokeStyle = rnd() < 0.78 ? 'rgba(255, 188, 88, 0.36)' : 'rgba(102, 224, 255, 0.30)';
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y + (rnd() - 0.5) * 8);
    ctx.stroke();
  }
  for (let x = 12; x < 512; x += 14 + Math.floor(rnd() * 16)) {
    ctx.strokeStyle = rnd() < 0.74 ? 'rgba(255, 174, 72, 0.32)' : 'rgba(94, 212, 255, 0.26)';
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + (rnd() - 0.5) * 8, 512);
    ctx.stroke();
  }

  // Bright orbital traffic ring hubs (Senate District & planetary spires)
  for (let i = 0; i < 16; i++) {
    const hx = rnd() * 512;
    const hy = rnd() * 512;
    const hr = 10 + rnd() * 24;
    ctx.strokeStyle = rnd() < 0.65 ? 'rgba(255, 226, 152, 0.72)' : 'rgba(130, 238, 255, 0.65)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(hx, hy, hr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 242, 200, 0.85)';
    ctx.beginPath();
    ctx.arc(hx, hy, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Dense city-light sparkle matrix
  for (let i = 0; i < 2400; i++) {
    const px = Math.floor(rnd() * 512);
    const py = Math.floor(rnd() * 512);
    const sz = rnd() < 0.16 ? 2 : 1;
    const pick = rnd();
    ctx.fillStyle =
      pick < 0.58
        ? 'rgba(255, 208, 120, 0.85)'
        : pick < 0.82
          ? 'rgba(255, 154, 62, 0.75)'
          : 'rgba(128, 234, 255, 0.80)';
    ctx.fillRect(px, py, sz, sz);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  _coruscantPlanetTex = tex;
  return tex;
}

let _scarifLagoonTex: THREE.CanvasTexture | null = null;
function getScarifLagoonTexture(): THREE.CanvasTexture {
  if (_scarifLagoonTex) return _scarifLagoonTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const rnd = mulberry32(201612);

  // Sparkling tropical turquoise-to-cerulean ocean gradient
  const grad = ctx.createRadialGradient(256, 256, 30, 256, 256, 270);
  grad.addColorStop(0, '#3be8dc');
  grad.addColorStop(0.45, '#1ac8d4');
  grad.addColorStop(0.82, '#0e8ec2');
  grad.addColorStop(1, '#0966a4');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Shallow coral sandbar turquoise glow blobs
  for (let i = 0; i < 42; i++) {
    const cx = rnd() * 512;
    const cy = rnd() * 512;
    const r = 18 + rnd() * 52;
    const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    gr.addColorStop(0, 'rgba(130, 255, 240, 0.34)');
    gr.addColorStop(1, 'rgba(42, 210, 220, 0)');
    ctx.fillStyle = gr;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }

  // Sunlit water caustic ripples
  ctx.strokeStyle = 'rgba(220, 255, 255, 0.24)';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 160; i++) {
    const x = rnd() * 512;
    const y = rnd() * 512;
    const w = 14 + rnd() * 34;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + w * 0.5, y - 4 - rnd() * 5, x + w, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 9);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  _scarifLagoonTex = tex;
  return tex;
}

function makeSkyGradientTexture(topHex: string, midHex: string, horizonHex: string, bottomHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, topHex);
  g.addColorStop(0.42, midHex);
  g.addColorStop(0.54, horizonHex);
  g.addColorStop(1, bottomHex);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 16, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// Internal Combat Entities (AI Fighters, Objectives, Visual Bolts, Colliders)
// ============================================================================

const TRAIL_LEN = 10;

interface AssaultObjective extends SpaceTarget {
  id: string;
  faction: AssaultFaction; // faction that OWNS this objective
  hp: number;
  maxHp: number;
  group: THREE.Group;
  coreMeshes: THREE.Mesh[];
  glowMats: THREE.MeshBasicMaterial[];
  smokeAcc: number;
  onDestroyExtra?: () => void;
}

interface AssaultCollider {
  pos: THREE.Vector3;
  radius: number;
  halfY?: number;
  kind: 'sphere' | 'cylinder' | 'box';
  hx?: number;
  hy?: number;
  hz?: number;
  yaw?: number;
  aliveCheck?: () => boolean;
}

interface AssaultAIFighter extends SpaceTarget {
  faction: AssaultFaction;
  variant: ShipVariant;
  role: 'fighter' | 'bomber';
  group: THREE.Group;
  built: BuiltShipMesh;
  beacon: THREE.Sprite;
  beaconMat: THREE.SpriteMaterial;
  trailLine: THREE.Line;
  trailPositions: Float32Array;
  trailMat: THREE.LineBasicMaterial;
  quat: THREE.Quaternion;
  speed: number;
  baseSpeed: number;
  turnRate: number;
  bank: number;
  hp: number;
  maxHp: number;
  respawnT: number;
  fireCD: number;
  burstLeft: number;
  targetFighterIdx: number;
  targetObjIdx: number;
  retargetT: number;
  flybyCD: number;
  weavePhase: number;
  hitByPlayerT: number;
}

interface AssaultVisualBolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  prev: THREE.Vector3;
  vel: THREE.Vector3;
  faction: AssaultFaction;
  fromCapital: boolean;
  damage: number;
  life: number;
  active: boolean;
  color: number;
}

interface AtAtWalker {
  group: THREE.Group;
  headPivot: THREE.Group;
  legs: { hip: THREE.Group; knee: THREE.Group; phase: number }[];
  pos: THREE.Vector3;
  homeZ: number;
  walkPhase: number;
  fireCD: number;
  alive: boolean;
  fallT: number;
  fallDir: number;
  objRef: AssaultObjective;
}

// ============================================================================
// Starship Assault Game Mode
// ============================================================================

export class StarshipAssaultMode {
  readonly group = new THREE.Group();
  active = false;
  mapId: AssaultMapId = 'coruscant';
  playerFaction: AssaultFaction = 'alliance';
  playerVariant: ShipVariant = 'starfighter';
  waterSprayIntensity = 0;

  onMatchEnd?: (status: AssaultStatus) => void;

  targets: SpaceTarget[] = [];

  private allianceTickets = STARTING_TICKETS;
  private empireTickets = STARTING_TICKETS;
  private playerKills = 0;
  private playerDeaths = 0;
  private respawnTimer = 0;
  private playerDeadHandled = false;
  private winner: AssaultFaction | null = null;
  private elapsed = 0;
  private matchEndFired = false;

  // Map groups (lazily constructed per map)
  private mapGroups: Partial<Record<AssaultMapId, THREE.Group>> = {};
  private mapObjectives: Record<AssaultMapId, AssaultObjective[]> = {
    coruscant: [],
    hoth: [],
    scarif: [],
    kamino: [],
  };
  private mapColliders: Record<AssaultMapId, AssaultCollider[]> = {
    coruscant: [],
    hoth: [],
    scarif: [],
    kamino: [],
  };

  // Coruscant dynamic refs
  private coruscantAsteroids: { mesh: THREE.InstancedMesh; data: { pos: THREE.Vector3; rot: THREE.Euler; rotSpd: THREE.Vector3; scale: number }[] } | null = null;
  private coruscantBroadsideCD = 0;
  private coruscantStarGroup: THREE.Group | null = null;

  // Hoth dynamic refs
  private hothWalkers: AtAtWalker[] = [];
  private hothSnowPoints: THREE.Points | null = null;
  private hothSnowPos: Float32Array | null = null;
  private hothIonBeam: THREE.Mesh | null = null;
  private hothIonBeamMat: THREE.MeshBasicMaterial | null = null;
  private hothIonTimer = 2.5;
  private hothIonObj: AssaultObjective | null = null;

  // Scarif dynamic refs
  private scarifRadarDish: THREE.Object3D | null = null;
  private scarifShieldGateRing: THREE.Mesh | null = null;
  private scarifClouds: THREE.Group | null = null;
  private scarifLagoonTex: THREE.CanvasTexture | null = null;

  // Kamino dynamic refs
  private kaminoWaveGeo: THREE.PlaneGeometry | null = null;
  private kaminoWaveMesh: THREE.Mesh | null = null;
  private kaminoWaveBaseXZ: Float32Array | null = null;
  private kaminoWaveSampleOut = { h: 0, dhdx: 0, dhdz: 0 };
  private kaminoRainLines: THREE.LineSegments | null = null;
  private kaminoRainGeo: THREE.BufferGeometry | null = null;
  private kaminoRainOffsets: Float32Array | null = null;
  private kaminoLightningLines: THREE.LineSegments | null = null;
  private kaminoLightningGeo: THREE.BufferGeometry | null = null;
  private kaminoLightningMat: THREE.LineBasicMaterial | null = null;
  private kaminoLightningFlash = 0;
  private kaminoLightningCD = 2.4;
  private kaminoSkyDome: THREE.Mesh | null = null;
  private kaminoStormClouds: THREE.Group | null = null;

  // Shared 24-fighter pool & visual bolt pool
  private fighters: AssaultAIFighter[] = [];
  private fightersBuilt = false;
  private fighterGroup = new THREE.Group();
  private visualBolts: AssaultVisualBolt[] = [];
  private boltGroup = new THREE.Group();
  private boltGeo = new THREE.CylinderGeometry(0.14, 0.14, 1, 6).rotateX(Math.PI / 2);
  private boltMats: Record<number, THREE.MeshBasicMaterial> = {};

  // Water/snow skim particle timers
  private sprayAcc = 0;
  private snowDustAcc = 0;
  private aiKillCooldown = 0;

  // Saved scene state for clean exit() restoration
  private savedBg: THREE.Color | THREE.Texture | null = null;
  private savedFog: THREE.Fog | THREE.FogExp2 | null = null;
  private savedSunColor = new THREE.Color(0xfff1dc);
  private savedSunIntensity = 2.8;
  private savedHemiSky = new THREE.Color(0xd6ecff);
  private savedHemiGnd = new THREE.Color(0x7a6a55);
  private savedHemiIntensity = 2.0;
  private savedSceneBeforeRender: THREE.Scene['onBeforeRender'] | null = null;
  private savedIslandHidden: THREE.Object3D[] = [];
  private ownedFallbackShips: Partial<Record<ShipVariant, Ship>> = {};

  private readonly rnd = mulberry32(501212);

  constructor(private game: Game) {
    this.group.name = 'starship-assault-mode';
    this.group.visible = false;
    this.group.add(this.fighterGroup, this.boltGroup);
    this.game.scene.add(this.group);
  }

  private get extAudio(): ExtendedAudio {
    return this.game.audio as ExtendedAudio;
  }

  // ==========================================================================
  // Public Lifecycle: enter() / exit()
  // ==========================================================================

  enter(mapId: AssaultMapId, faction: AssaultFaction, shipVariant: ShipVariant): void {
    const wasActive = this.active;
    this.mapId = mapId;
    this.playerFaction = faction;
    this.playerVariant = shipVariant;

    if (!this.group.parent) {
      this.game.scene.add(this.group);
    }

    // Snapshot scene atmosphere & hide Meridian Isle surface once on entry
    if (!wasActive) {
      this.savedBg = this.game.scene.background instanceof THREE.Color
        ? this.game.scene.background.clone()
        : (this.game.scene.background as THREE.Texture | null);
      this.savedFog = this.game.scene.fog as THREE.Fog | THREE.FogExp2 | null;
      if (this.game.world?.sun) {
        this.savedSunColor.copy(this.game.world.sun.color);
        this.savedSunIntensity = this.game.world.sun.intensity;
      }
      if (this.game.world?.hemi) {
        this.savedHemiSky.copy(this.game.world.hemi.color);
        this.savedHemiGnd.copy(this.game.world.hemi.groundColor);
        this.savedHemiIntensity = this.game.world.hemi.intensity;
      }

      // Hide Meridian Isle world meshes cleanly (leaving lights, sky, fx, bolts, player, ships, assault group)
      this.savedIslandHidden = [];
      for (const child of this.game.scene.children) {
        if (
          child === this.group ||
          child === this.game.world?.sun ||
          child === this.game.world?.sun?.target ||
          child === this.game.world?.hemi ||
          child === this.game.world?.sky ||
          child === this.game.fx?.points ||
          child === this.game.player?.avatar?.root ||
          child.name === 'order66-mission'
        ) {
          continue;
        }
        // Keep ships & active bolt meshes managed separately
        const isShip = this.game.ships?.some((s) => s.group === child);
        const isBolt = this.game.bolts?.list?.some((b) => b.mesh === child);
        if (isShip || isBolt) continue;
        if (child.visible) {
          child.visible = false;
          this.savedIslandHidden.push(child);
        }
      }

      // Hook scene.onBeforeRender so our map atmosphere is never overwritten by SpaceSector.updateEnvironment
      this.savedSceneBeforeRender = this.game.scene.onBeforeRender;
      const prevHook = this.savedSceneBeforeRender;
      const sceneRef = this.game.scene;
      sceneRef.onBeforeRender = (...args: Parameters<THREE.Scene['onBeforeRender']>) => {
        if (prevHook) prevHook.apply(sceneRef, args);
        if (this.active) this.applyMapAtmosphere();
      };
    }

    // Exit Order 66 if it happened to be active
    if (this.game.order66?.active) {
      this.game.order66.exit();
    }

    this.active = true;
    this.group.visible = true;
    this.waterSprayIntensity = 0;

    // Reset match state
    this.allianceTickets = STARTING_TICKETS;
    this.empireTickets = STARTING_TICKETS;
    this.playerKills = 0;
    this.playerDeaths = 0;
    this.respawnTimer = 0;
    this.playerDeadHandled = false;
    this.winner = null;
    this.elapsed = 0;
    this.matchEndFired = false;
    this.aiKillCooldown = 1.5;

    // Ensure requested map is lazily built & hide all other map groups
    this.ensureMapBuilt(mapId);
    for (const id of ['coruscant', 'hoth', 'scarif', 'kamino'] as AssaultMapId[]) {
      const mg = this.mapGroups[id];
      if (mg) mg.visible = id === mapId;
    }

    // Reset map objectives & dynamic setpieces for a fresh match
    this.resetMapState(mapId);

    // Build / reset 24 AI fighters & bolt pool
    if (!this.fightersBuilt) {
      this.buildFighterPool();
      this.buildVisualBoltPool();
      this.fightersBuilt = true;
    }
    this.resetVisualBolts();
    this.spawnAllFighters();

    // Wire physics overrides
    this.game.phys.suppressIsland = true;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    this.game.phys.floorOverride = (x, z) => this.floorAt(x, z);

    // Suppress island enemies & orbital space sector while in assault
    if (this.game.space) {
      this.game.space.group.visible = false;
    }
    if (this.game.enemies) {
      for (const f of this.game.enemies.fighters) f.group.visible = false;
    }
    for (const c of this.game.cars) c.group.visible = false;
    for (const hv of this.game.hovers) hv.group.visible = false;

    // Configure lighting, fog & sky for the selected map
    this.applyMapAtmosphere();

    // Place player flying their chosen starfighter at the friendly fleet entry point
    this.deployPlayerShip(shipVariant);

    // Refresh target list for radar & lock-on
    this.rebuildTargets();

    const meta = ASSAULT_MAPS.find((m) => m.id === mapId)!;
    const facName = faction === 'alliance' ? 'Rebel Alliance' : 'Galactic Empire';
    this.game.hud?.toast(`STARSHIP ASSAULT: ${meta.name} | ${facName}`, meta.accent);
  }

  exit(): void {
    if (!this.active && !this.group.visible) return;
    this.active = false;
    this.group.visible = false;
    this.waterSprayIntensity = 0;
    this.respawnTimer = 0;
    this.playerDeadHandled = false;
    this.targets = [];

    this.resetVisualBolts();
    this.extAudio.waterSkim?.(0);

    // Restore physics overrides
    this.game.phys.suppressIsland = false;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    this.game.phys.floorOverride = null;

    // Restore hidden Meridian Isle objects
    for (const obj of this.savedIslandHidden) {
      obj.visible = true;
    }
    this.savedIslandHidden = [];

    // Restore scene render hook & atmosphere
    if (this.savedSceneBeforeRender !== null) {
      this.game.scene.onBeforeRender = this.savedSceneBeforeRender;
      this.savedSceneBeforeRender = null;
    }
    if (this.game.world?.sky) {
      this.game.world.sky.visible = true;
    }
    if (this.savedBg !== null) {
      this.game.scene.background = this.savedBg;
    }
    if (this.savedFog !== null) {
      this.game.scene.fog = this.savedFog;
    }
    if (this.game.world?.sun) {
      this.game.world.sun.color.copy(this.savedSunColor);
      this.game.world.sun.intensity = this.savedSunIntensity;
    }
    if (this.game.world?.hemi) {
      this.game.world.hemi.color.copy(this.savedHemiSky);
      this.game.world.hemi.groundColor.copy(this.savedHemiGnd);
      this.game.world.hemi.intensity = this.savedHemiIntensity;
    }

    // Restore Meridian vehicles & ships visibility
    for (const c of this.game.cars) c.group.visible = true;
    for (const hv of this.game.hovers) hv.group.visible = true;
    for (const s of this.game.ships) s.group.visible = true;
    for (const v of Object.keys(this.ownedFallbackShips) as ShipVariant[]) {
      const fs = this.ownedFallbackShips[v];
      if (fs) {
        if (fs.occupied) this.game.forceFoot();
        fs.group.visible = false;
      }
    }
    if (this.game.enemies) {
      for (const f of this.game.enemies.fighters) f.group.visible = f.alive;
    }

    // Refresh normal environment immediately
    if (this.game.space && this.game.player) {
      this.game.space.updateEnvironment(this.game.focusPos().y, 0, 0, 0);
    }
  }

  // ==========================================================================
  // Public Status & Player Respawn Hooks
  // ==========================================================================

  getStatus(): AssaultStatus {
    const meta = ASSAULT_MAPS.find((m) => m.id === this.mapId) ?? ASSAULT_MAPS[0];
    const enemyFaction: AssaultFaction = this.playerFaction === 'alliance' ? 'empire' : 'alliance';
    const objs = this.mapObjectives[this.mapId] ?? [];
    let alive = 0;
    let total = 0;
    let firstAliveName = '';
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (o.faction !== enemyFaction) continue;
      total++;
      if (o.alive) {
        alive++;
        if (!firstAliveName) firstAliveName = o.name;
      }
    }

    let objectiveLabel = 'Eliminate enemy starfighters';
    if (this.winner) {
      objectiveLabel = this.winner === this.playerFaction ? 'Sector Secured - Victory' : 'Fleet Defeated';
    } else if (alive > 0) {
      objectiveLabel = `Destroy ${firstAliveName} (${alive}/${total} left)`;
    } else {
      objectiveLabel = 'All enemy objectives destroyed - finish remaining fighters';
    }

    return {
      active: this.active,
      mapId: this.mapId,
      mapName: meta.name,
      playerFaction: this.playerFaction,
      allianceTickets: this.allianceTickets,
      empireTickets: this.empireTickets,
      maxTickets: STARTING_TICKETS,
      playerKills: this.playerKills,
      playerDeaths: this.playerDeaths,
      objectivesAlive: alive,
      objectivesTotal: total,
      objectiveLabel,
      respawnTimer: Math.max(0, this.respawnTimer),
      winner: this.winner,
      elapsed: this.elapsed,
    };
  }

  onPlayerDestroyed(): void {
    if (!this.active || this.playerDeadHandled || this.winner) return;
    this.playerDeadHandled = true;
    this.playerDeaths++;
    this.deductTicket(this.playerFaction, 1);

    const remaining = this.getTickets(this.playerFaction);
    if (remaining <= 0) {
      this.respawnTimer = 0;
      this.checkVictory();
      return;
    }

    this.respawnTimer = 2.6;
    const shipPos = this.game.ship?.pos;
    if (shipPos) {
      this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(1.4, shipPos) : this.game.audio.explosion(shipPos);
    }
    this.game.hud?.toast(`Starfighter lost (-1 ticket) - respawning in 2.6s`, '#ff7060');
  }

  floorAt(x: number, z: number): number {
    switch (this.mapId) {
      case 'coruscant':
        return -9999;
      case 'hoth':
        return hothHeightAt(x, z);
      case 'scarif': {
        const land = scarifHeightAt(x, z);
        // Over lagoon allow thrilling low wave skimming without instant crash above y = -2.2
        return land > 0.25 ? land : -2.2;
      }
      case 'kamino':
        // Crash floor sits below rolling wave crests so players can skim & slice wave crests cleanly
        return kaminoWaveHeight(x, z, this.elapsed) - 3.6;
    }
  }

  // ==========================================================================
  // Main Frame Update
  // ==========================================================================

  update(dt: number): void {
    if (!this.active) return;
    const clampedDt = Math.min(dt, 0.05);
    if (!this.winner) {
      this.elapsed += clampedDt;
    }

    // Safety net: detect player ship destruction even if Ship.destroy didn't call onPlayerDestroyed directly
    const activeShip = this.game.activeShip;
    if (activeShip && activeShip.state === 'destroyed' && !this.playerDeadHandled && !this.winner) {
      this.onPlayerDestroyed();
    }

    // Handle player respawn timer
    if (this.respawnTimer > 0 && !this.winner) {
      this.respawnTimer -= clampedDt;
      if (this.respawnTimer <= 0) {
        this.respawnTimer = 0;
        this.respawnPlayer();
      }
    }

    // Update map-specific world animations & environmental FX
    switch (this.mapId) {
      case 'coruscant':
        this.updateCoruscant(clampedDt);
        break;
      case 'hoth':
        this.updateHoth(clampedDt);
        break;
      case 'scarif':
        this.updateScarif(clampedDt);
        break;
      case 'kamino':
        this.updateKamino(clampedDt);
        break;
    }

    // Update player soft boundary & altitude guidance + water-skim / snow-dust FX
    this.updatePlayerFlightFX(clampedDt);

    // Update AI dogfight squadron & pooled laser bolts
    this.updateFighters(clampedDt);
    this.updateVisualBolts(clampedDt);

    // Update objective damage smoke / flicker
    this.updateObjectivesFX(clampedDt);

    // Refresh target list & check match victory
    this.rebuildTargets();
    this.checkVictory();
  }

  // ==========================================================================
  // Combat Targeting, Radar, Bolt Hit-Testing & Collisions
  // ==========================================================================

  bestTarget(pos: THREE.Vector3, fwd: THREE.Vector3, range: number, maxAng: number): SpaceTarget | null {
    if (!this.active) return null;
    let best: SpaceTarget | null = null;
    let bestScore = maxAng;

    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (!t.alive) continue;
      _v1.copy(t.pos).sub(pos);
      const d = _v1.length();
      if (d > range || d < 1e-3) continue;
      const ang = fwd.angleTo(_v1.divideScalar(d));
      // Slight preference toward close fighters and objectives near crosshair
      const score = ang * (t.isCapitalPart ? 1.06 : 1.0);
      if (ang < maxAng && score < bestScore) {
        bestScore = score;
        best = t;
      }
    }
    return best;
  }

  leadPoint(
    pos: THREE.Vector3,
    fwd: THREE.Vector3,
    spd: number,
  ): { point: THREE.Vector3; angle: number; target: SpaceTarget } | null {
    if (!this.active) return null;
    const t = this.bestTarget(pos, fwd, 1500, 0.52);
    if (!t) return null;
    const d = t.pos.distanceTo(pos);
    const travel = spd > 1 ? d / spd : 0;
    const point = t.pos.clone().addScaledVector(t.vel, travel);
    const angle = fwd.angleTo(_v1.copy(point).sub(pos).normalize());
    return { point, angle, target: t };
  }

  hitTestBolt(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (!this.active) return false;

    const isMissile = b.kind === 'missile';

    // 1. Player bolts hit enemy fighters & enemy map objectives
    if (b.team === 'player') {
      const enemyFaction: AssaultFaction = this.playerFaction === 'alliance' ? 'empire' : 'alliance';

      // Check enemy AI fighters first
      for (let i = 0; i < this.fighters.length; i++) {
        const f = this.fighters[i];
        if (!f.alive || f.faction !== enemyFaction) continue;
        const hitR = isMissile ? 10.5 : f.radius;
        if (distPointSeg3(f.pos, from, to).d <= hitR) {
          f.hitByPlayerT = 4.0;
          this.game.fx.burst(to, 0xffaa48, isMissile ? 30 : 12, 12, { life: 0.32, gravity: 0 });
          f.damage(b.damage);
          return true;
        }
      }

      // Check enemy map objectives (generous hit radii for satisfying strafing runs!)
      const objs = this.mapObjectives[this.mapId] ?? [];
      for (let i = 0; i < objs.length; i++) {
        const obj = objs[i];
        if (!obj.alive || obj.faction !== enemyFaction) continue;
        const hitR = obj.radius + (isMissile ? 7.0 : 2.8);
        if (distPointSeg3(obj.pos, from, to).d <= hitR) {
          this.game.fx.burst(to, 0x70f0ff, isMissile ? 34 : 15, 14, { life: 0.36, gravity: 0 });
          this.game.fx.flash(to, 0xffb850, isMissile ? 7.5 : 3.4, 0.16);
          obj.damage(isMissile ? b.damage * 1.45 : b.damage);
          return true;
        }
      }
    } else {
      // Enemy bolts can damage allied fighters
      for (let i = 0; i < this.fighters.length; i++) {
        const f = this.fighters[i];
        if (!f.alive || f.faction !== this.playerFaction) continue;
        if (distPointSeg3(f.pos, from, to).d <= f.radius) {
          this.game.fx.burst(to, 0xff9040, 8, 9, { life: 0.24, gravity: 0 });
          this.damageFighterFromAI(f, b.damage * 0.45);
          return true;
        }
      }
    }

    // 2. Map structure / hull splash hits
    if (this.shipCollision(to, 0.9)) {
      this.game.fx.burst(to, 0x86e0ff, 10, 9, { life: 0.25, gravity: 0 });
      return true;
    }

    // 3. Water / snow surface splashes (Kamino waves, Scarif lagoon, Hoth snow)
    if (this.mapId === 'kamino') {
      const wh = kaminoWaveHeight(to.x, to.z, this.elapsed);
      if (to.y <= wh + 0.4) {
        _v1.set(to.x, wh + 0.5, to.z);
        this.game.fx.burst(_v1, 0xd8f4ff, 14, 14, { life: 0.52, gravity: 14, up: 9, drag: 1.4 });
        return true;
      }
    } else if (this.mapId === 'scarif') {
      const lh = scarifHeightAt(to.x, to.z);
      if (lh <= 0.2 && to.y <= 0.4) {
        _v1.set(to.x, 0.4, to.z);
        this.game.fx.burst(_v1, 0x9ef8f0, 14, 13, { life: 0.48, gravity: 13, up: 8, drag: 1.5 });
        return true;
      }
    } else if (this.mapId === 'hoth') {
      const sh = hothHeightAt(to.x, to.z);
      if (to.y <= sh + 0.4) {
        _v1.set(to.x, sh + 0.5, to.z);
        this.game.fx.burst(_v1, 0xeef8ff, 12, 11, { life: 0.46, gravity: 12, up: 6, drag: 1.8 });
        return true;
      }
    }

    return false;
  }

  getRadarContacts(): SpaceRadarContact[] {
    if (!this.active) return [];
    const out: SpaceRadarContact[] = [];
    const enemyFaction: AssaultFaction = this.playerFaction === 'alliance' ? 'empire' : 'alliance';

    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (!f.alive) continue;
      out.push({
        pos: f.pos,
        team: f.faction === this.playerFaction ? 'ally' : 'enemy',
        name: f.name,
      });
    }

    const objs = this.mapObjectives[this.mapId] ?? [];
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (!o.alive || o.faction !== enemyFaction) continue;
      out.push({
        pos: o.pos,
        team: 'capital',
        name: o.name,
      });
    }

    return out;
  }

  /**
   * Checks collision against capital ship hulls, AT-ATs, Citadel tower, and Tipoca City domes.
   * Returns a push-out vector when colliding, or null when clear.
   */
  shipCollision(pos: THREE.Vector3, r: number): THREE.Vector3 | null {
    if (!this.active) return null;
    const cols = this.mapColliders[this.mapId];
    if (!cols) return null;

    _push.set(0, 0, 0);
    let hit = false;

    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      if (c.aliveCheck && !c.aliveCheck()) continue;

      if (c.kind === 'sphere') {
        const dx = pos.x - c.pos.x;
        const dy = pos.y - c.pos.y;
        const dz = pos.z - c.pos.z;
        const minD = c.radius + r;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < minD * minD) {
          const d = Math.sqrt(Math.max(1e-6, dSq));
          const pen = minD - d;
          _push.x += (dx / d) * pen;
          _push.y += (dy / d) * pen;
          _push.z += (dz / d) * pen;
          hit = true;
        }
      } else if (c.kind === 'cylinder') {
        const hy = c.halfY ?? 20;
        if (pos.y < c.pos.y - hy - r || pos.y > c.pos.y + hy + r) continue;
        const dx = pos.x - c.pos.x;
        const dz = pos.z - c.pos.z;
        const minR = c.radius + r;
        const dSq = dx * dx + dz * dz;
        if (dSq < minR * minR) {
          const d = Math.sqrt(Math.max(1e-6, dSq));
          const pen = minR - d;
          if (pos.y > c.pos.y + hy - 4) {
            _push.y += (c.pos.y + hy + r) - pos.y;
          } else {
            _push.x += (dx / d) * pen;
            _push.z += (dz / d) * pen;
          }
          hit = true;
        }
      } else {
        // Yaw-rotated 3D box (for capital ship hulls & AT-AT bodies)
        const hx = (c.hx ?? 20) + r;
        const hy = (c.hy ?? 14) + r;
        const hz = (c.hz ?? 40) + r;
        const yaw = c.yaw ?? 0;
        const cos = Math.cos(yaw);
        const sin = Math.sin(yaw);
        const dx = pos.x - c.pos.x;
        const dy = pos.y - c.pos.y;
        const dz = pos.z - c.pos.z;
        const lx = dx * cos - dz * sin;
        const lz = dx * sin + dz * cos;
        if (Math.abs(lx) < hx && Math.abs(dy) < hy && Math.abs(lz) < hz) {
          const px = hx - Math.abs(lx);
          const py = hy - Math.abs(dy);
          const pz = hz - Math.abs(lz);
          let nlx = 0, nly = 0, nlz = 0;
          if (py <= px && py <= pz) {
            nly = (dy >= 0 ? 1 : -1) * py;
          } else if (px <= pz) {
            nlx = (lx >= 0 ? 1 : -1) * px;
          } else {
            nlz = (lz >= 0 ? 1 : -1) * pz;
          }
          _push.x += nlx * cos + nlz * sin;
          _push.y += nly;
          _push.z += -nlx * sin + nlz * cos;
          hit = true;
        }
      }
    }

    return hit ? _push.clone() : null;
  }

  // ==========================================================================
  // Player Deployment & Respawning
  // ==========================================================================

  private getFactionSpawn(faction: AssaultFaction): { x: number; y: number; z: number; yaw: number } {
    const isAlliance = faction === 'alliance';
    switch (this.mapId) {
      case 'coruscant':
        return isAlliance
          ? { x: 0, y: 120, z: 540, yaw: Math.PI }
          : { x: 0, y: 125, z: -540, yaw: 0 };
      case 'hoth':
        return isAlliance
          ? { x: 0, y: 135, z: -315, yaw: 0 }
          : { x: 0, y: 145, z: 470, yaw: Math.PI };
      case 'scarif':
        return isAlliance
          ? { x: 0, y: 115, z: 480, yaw: Math.PI }
          : { x: 0, y: 135, z: -430, yaw: 0 };
      case 'kamino':
        return isAlliance
          ? { x: 0, y: 110, z: 440, yaw: Math.PI }
          : { x: 0, y: 115, z: -440, yaw: 0 };
    }
  }

  private getShipForVariant(variant: ShipVariant): Ship {
    let target = this.game.ships.find((s) => s.variant === variant);
    if (!target) {
      target = this.ownedFallbackShips[variant];
      if (!target) {
        // Fallback if variant wasn't pre-created in Game
        const ShipCtor = this.game.ships[0].constructor as new (
          g: Game,
          x: number,
          z: number,
          yaw: number,
          v: ShipVariant,
        ) => Ship;
        target = new ShipCtor(this.game, 0, 0, 0, variant);
        this.game.ships.push(target);
        this.ownedFallbackShips[variant] = target;
      }
    }
    return target;
  }

  private deployPlayerShip(variant: ShipVariant): void {
    const sp = this.getFactionSpawn(this.playerFaction);
    const ship = this.getShipForVariant(variant);

    // Hide all other player ships so only the chosen craft flies
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === ship;
    }

    this.game.activeShip = ship;
    ship.occupied = true;
    ship.placeFlying(sp.x, sp.y, sp.z, sp.yaw, 95);

    const p = this.game.player;
    if (p) {
      p.dead = false;
      p.health = 100;
      p.mode = 'ship';
      p.avatar.saber.on = false;
      p.avatar.setVisible(false);
      p.pos.copy(ship.pos);
    }

    // Snap camera smoothly behind ship so there's zero disorienting whip on spawn
    if (this.game.camera) {
      this.game.cam?.resetUp();
      const backX = sp.x - Math.sin(sp.yaw) * 16;
      const backZ = sp.z - Math.cos(sp.yaw) * 16;
      this.game.camera.position.set(backX, sp.y + 4.2, backZ);
      this.game.camera.lookAt(sp.x + Math.sin(sp.yaw) * 40, sp.y, sp.z + Math.cos(sp.yaw) * 40);
    }
  }

  private respawnPlayer(): void {
    this.playerDeadHandled = false;
    this.deployPlayerShip(this.playerVariant);
    this.game.hud?.toast('Reinforcement starfighter deployed', '#72e6ff');
  }

  // ==========================================================================
  // Ticket & Victory Management
  // ==========================================================================

  private getTickets(faction: AssaultFaction): number {
    return faction === 'alliance' ? this.allianceTickets : this.empireTickets;
  }

  private deductTicket(faction: AssaultFaction, amount: number): void {
    if (this.winner) return;
    if (faction === 'alliance') {
      this.allianceTickets = Math.max(0, this.allianceTickets - amount);
    } else {
      this.empireTickets = Math.max(0, this.empireTickets - amount);
    }
  }

  private checkVictory(): void {
    if (this.winner) return;
    if (this.allianceTickets <= 0) {
      this.winner = 'empire';
    } else if (this.empireTickets <= 0) {
      this.winner = 'alliance';
    }
    if (this.winner && !this.matchEndFired) {
      this.matchEndFired = true;
      const won = this.winner === this.playerFaction;
      const victorName = this.winner === 'alliance' ? 'REBEL ALLIANCE' : 'GALACTIC EMPIRE';
      this.game.hud?.toast(
        won ? `VICTORY: ${victorName} CONTROLS THE SECTOR!` : `DEFEAT: ${victorName} OVERRAN THE SECTOR`,
        won ? '#5ef59a' : '#ff5656',
      );
      this.game.input?.rumble(450, won ? 0.45 : 0.75, won ? 0.65 : 0.9);
      if (won) {
        this.game.hud?.flare('#66f0ff', 0.65, 0.5, 0.45, 0.7);
      }
      this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(1.6) : this.game.audio.explosion();
      this.onMatchEnd?.(this.getStatus());
    }
  }

  private rebuildTargets(): void {
    this.targets.length = 0;
    const enemyFaction: AssaultFaction = this.playerFaction === 'alliance' ? 'empire' : 'alliance';

    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (f.alive && f.faction === enemyFaction) {
        this.targets.push(f);
      }
    }
    const objs = this.mapObjectives[this.mapId] ?? [];
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (o.alive && o.faction === enemyFaction) {
        this.targets.push(o);
      }
    }
  }

  // ==========================================================================
  // Atmosphere Configuration per Map (called via scene.onBeforeRender too!)
  // ==========================================================================

  private applyMapAtmosphere(): void {
    const scene = this.game.scene;
    const world = this.game.world;

    if (world?.sky) world.sky.visible = false;
    if (this.game.space) {
      this.game.space.group.visible = false;
    }

    switch (this.mapId) {
      case 'coruscant': {
        if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0x030714);
        else scene.background.setHex(0x030714);
        if (!(scene.fog instanceof THREE.Fog)) scene.fog = new THREE.Fog(0x050b1c, 1800, 5600);
        else {
          scene.fog.color.setHex(0x050b1c);
          scene.fog.near = 1800;
          scene.fog.far = 5600;
        }
        if (world?.sun) {
          world.sun.color.setHex(0xfff0d4);
          world.sun.intensity = 2.6;
        }
        if (world?.hemi) {
          world.hemi.color.setHex(0x88b8ff);
          world.hemi.groundColor.setHex(0x3a2a1e);
          world.hemi.intensity = 1.25;
        }
        break;
      }
      case 'hoth': {
        if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0xc8dff0);
        else scene.background.setHex(0xc8dff0);
        if (!(scene.fog instanceof THREE.FogExp2)) scene.fog = new THREE.FogExp2(0xcde2f2, 0.00058);
        else {
          scene.fog.color.setHex(0xcde2f2);
          scene.fog.density = 0.00058;
        }
        if (world?.sun) {
          world.sun.color.setHex(0xf4f9ff);
          world.sun.intensity = 2.85;
        }
        if (world?.hemi) {
          world.hemi.color.setHex(0xdcf0ff);
          world.hemi.groundColor.setHex(0x88a8c6);
          world.hemi.intensity = 1.9;
        }
        break;
      }
      case 'scarif': {
        if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0x5ab8f0);
        else scene.background.setHex(0x5ab8f0);
        if (!(scene.fog instanceof THREE.Fog)) scene.fog = new THREE.Fog(0x88dcf8, 520, 2750);
        else {
          scene.fog.color.setHex(0x88dcf8);
          scene.fog.near = 520;
          scene.fog.far = 2750;
        }
        if (world?.sun) {
          world.sun.color.setHex(0xfff1cc);
          world.sun.intensity = 3.05;
        }
        if (world?.hemi) {
          world.hemi.color.setHex(0xb8eeff);
          world.hemi.groundColor.setHex(0x36a49a);
          world.hemi.intensity = 1.85;
        }
        break;
      }
      case 'kamino': {
        const flash = clamp(this.kaminoLightningFlash, 0, 1);
        _cA.setHex(0x1a2636).lerp(_cB.setHex(0x7cbce6), flash * 0.65);
        if (!(scene.background instanceof THREE.Color)) scene.background = _cA.clone();
        else scene.background.copy(_cA);

        _cA.setHex(0x1e2c3d).lerp(_cB.setHex(0x86c8f2), flash * 0.58);
        if (!(scene.fog instanceof THREE.Fog)) scene.fog = new THREE.Fog(_cA.getHex(), 140, 1550);
        else {
          scene.fog.color.copy(_cA);
          scene.fog.near = 140;
          scene.fog.far = 1550;
        }
        if (world?.sun) {
          world.sun.color.setHex(0x9ac6e8).lerp(_cB.setHex(0xe8f8ff), flash);
          world.sun.intensity = 1.85 + flash * 2.8;
        }
        if (world?.hemi) {
          world.hemi.color.setHex(0x6c90b2).lerp(_cB.setHex(0xd4f0ff), flash * 0.8);
          world.hemi.groundColor.setHex(0x112436);
          world.hemi.intensity = 1.35 + flash * 1.4;
        }
        break;
      }
    }
  }

  // ==========================================================================
  // Objective Creation Helper
  // ==========================================================================

  private createObjective(
    mapId: AssaultMapId,
    id: string,
    name: string,
    faction: AssaultFaction,
    pos: THREE.Vector3,
    radius: number,
    maxHp: number,
    group: THREE.Group,
    coreMeshes: THREE.Mesh[],
    glowMats: THREE.MeshBasicMaterial[],
    onDestroyExtra?: () => void,
  ): AssaultObjective {
    const obj: AssaultObjective = {
      id,
      name,
      faction,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      alive: true,
      radius,
      isCapitalPart: true,
      hp: maxHp,
      maxHp,
      group,
      coreMeshes,
      glowMats,
      smokeAcc: 0,
      onDestroyExtra,
      damage: (n: number) => {
        if (!obj.alive || this.winner) return;
        obj.hp -= n;
        if (obj.hp <= 0) {
          this.destroyObjective(obj);
        }
      },
    };
    this.mapObjectives[mapId].push(obj);
    return obj;
  }

  private destroyObjective(obj: AssaultObjective): void {
    obj.alive = false;
    obj.hp = 0;
    for (const m of obj.coreMeshes) {
      m.visible = false;
    }
    for (const gm of obj.glowMats) {
      gm.color.setHex(0x281a14);
    }
    obj.onDestroyExtra?.();

    // Giant chain explosion & dramatic feedback
    const p = obj.pos;
    this.game.fx.explosion(p, 3.2);
    this.game.fx.flash(p, 0xffd068, 28, 0.55);
    this.game.fx.burst(p, 0xff8028, 85, 38, { life: 1.4, gravity: 0, drag: 1.2 });
    this.game.fx.burst(p, 0x78e8ff, 40, 28, { life: 0.9, gravity: 0, drag: 1.6 });
    this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(2.4, p) : this.game.audio.explosion(p);
    this.game.input?.rumble(360, 0.72, 0.92);
    this.game.hud?.flare('#ffae42', 0.65, 0.5, 0.45, 0.45);

    this.deductTicket(obj.faction, 5);
    const factionLabel = obj.faction === 'empire' ? 'Empire' : 'Alliance';
    this.game.hud?.toast(`OBJECTIVE DESTROYED: ${obj.name} (-5 ${factionLabel})!`, '#ffd84f');
    this.checkVictory();
  }

  private resetMapState(mapId: AssaultMapId): void {
    const objs = this.mapObjectives[mapId] ?? [];
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      o.alive = true;
      o.hp = o.maxHp;
      o.smokeAcc = 0;
      for (const m of o.coreMeshes) m.visible = true;
      for (const gm of o.glowMats) {
        gm.color.setHex(o.faction === 'empire' ? 0x52ff78 : 0x56ecff);
      }
    }

    if (mapId === 'hoth') {
      for (let i = 0; i < this.hothWalkers.length; i++) {
        const w = this.hothWalkers[i];
        w.alive = true;
        w.fallT = 0;
        w.pos.z = w.homeZ;
        w.pos.y = hothHeightAt(w.pos.x, w.pos.z);
        w.group.position.copy(w.pos);
        w.group.rotation.set(0, Math.PI, 0);
        w.objRef.pos.set(w.pos.x, w.pos.y + 30, w.pos.z);
      }
      this.hothIonTimer = 2.5;
    }

    if (mapId === 'kamino') {
      this.kaminoLightningFlash = 0;
      this.kaminoLightningCD = 1.8;
    }
  }

  private ensureMapBuilt(mapId: AssaultMapId): void {
    if (this.mapGroups[mapId]) return;
    switch (mapId) {
      case 'coruscant':
        this.buildCoruscantMap();
        break;
      case 'hoth':
        this.buildHothMap();
        break;
      case 'scarif':
        this.buildScarifMap();
        break;
      case 'kamino':
        this.buildKaminoMap();
        break;
    }
  }

  // ==========================================================================
  // MAP 1: CORUSCANT (Space Fleet Battle)
  // ==========================================================================

  private buildCoruscantMap(): void {
    const g = new THREE.Group();
    g.name = 'assault-map-coruscant';
    this.mapGroups.coruscant = g;
    this.group.add(g);

    const rnd = mulberry32(199905);

    // 1. Deep Cosmic Starfield (2200 crisp multi-sized stars + blue-gold nebula glow cards)
    const starGroup = new THREE.Group();
    this.coruscantStarGroup = starGroup;
    const starCount = 2200;
    const starPos = new Float32Array(starCount * 3);
    const starCol = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const u = rnd() * 2 - 1;
      const th = rnd() * Math.PI * 2;
      const r = 2400 + rnd() * 1400;
      const s = Math.sqrt(1 - u * u);
      starPos[i * 3] = r * s * Math.cos(th);
      starPos[i * 3 + 1] = r * u;
      starPos[i * 3 + 2] = r * s * Math.sin(th);

      const tint = rnd();
      if (tint < 0.62) {
        starCol[i * 3] = 0.94; starCol[i * 3 + 1] = 0.96; starCol[i * 3 + 2] = 1.0;
      } else if (tint < 0.82) {
        starCol[i * 3] = 0.56; starCol[i * 3 + 1] = 0.82; starCol[i * 3 + 2] = 1.0;
      } else {
        starCol[i * 3] = 1.0; starCol[i * 3 + 1] = 0.84; starCol[i * 3 + 2] = 0.55;
      }
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
    const starPts = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({
        size: 16,
        map: getBeaconTexture(),
        vertexColors: true,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );
    starGroup.add(starPts);

    // Blue-gold nebula glow cards
    const nebulaSpecs: [number, number, number, number, number][] = [
      [-1400, 620, -1600, 1500, 0x2662b8],
      [1500, 480, -1400, 1450, 0xd88834],
      [-1200, 320, 1550, 1400, 0x1e78a8],
      [1350, 740, 1300, 1350, 0x4252a8],
      [0, 1100, -1800, 1700, 0xc87a2e],
    ];
    for (const [nx, ny, nz, sz, hex] of nebulaSpecs) {
      const mat = new THREE.SpriteMaterial({
        map: getBeaconTexture(),
        color: hex,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.position.set(nx, ny, nz);
      sp.scale.set(sz, sz * 0.65, 1);
      starGroup.add(sp);
    }
    g.add(starGroup);

    // 2. Giant Curved Coruscant Ecumenopolis Planet below (centered at (0, -1480, 0))
    const planetMat = new THREE.MeshStandardMaterial({
      map: getCoruscantPlanetTexture(),
      emissiveMap: getCoruscantPlanetTexture(),
      emissive: new THREE.Color(0xffcc80),
      emissiveIntensity: 0.85,
      roughness: 0.85,
      metalness: 0.1,
      fog: false,
    });
    const planet = new THREE.Mesh(new THREE.SphereGeometry(1600, 48, 32), planetMat);
    planet.position.set(0, -1480, 0);
    g.add(planet);

    // Additive cyan-blue atmospheric halo rim around Coruscant
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x3ec6ff,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const halo = new THREE.Mesh(new THREE.SphereGeometry(1658, 40, 24), haloMat);
    halo.position.set(0, -1480, 0);
    g.add(halo);

    // 3. 2 Imperial Star Destroyers on North Side (z = -380)
    this.buildCoruscantStarDestroyer(g, 'ISD Devastator', -190, 95, -380, 0.22);
    this.buildCoruscantStarDestroyer(g, 'ISD Avenger', 210, 120, -380, -0.20);

    // 4. 2 Organic Sculpted Mon Calamari MC80 Star Cruisers on South Side (z = +380)
    this.buildCoruscantMonCalCruiser(g, 'MC80 Home One', -180, 98, 380, Math.PI - 0.18);
    this.buildCoruscantMonCalCruiser(g, 'MC80 Liberty', 190, 118, 380, Math.PI + 0.18);

    // 5. 20 Tumbling Cel-Shaded Asteroids (InstancedMesh)
    const astCount = 20;
    const astGeo = new THREE.DodecahedronGeometry(1, 0);
    const astMat = toonMat(0x636c7a);
    const astMesh = new THREE.InstancedMesh(astGeo, astMat, astCount);
    const astData: { pos: THREE.Vector3; rot: THREE.Euler; rotSpd: THREE.Vector3; scale: number }[] = [];
    for (let i = 0; i < astCount; i++) {
      const ang = (i / astCount) * Math.PI * 2 + rnd() * 0.35;
      const dist = 260 + rnd() * 520;
      const pos = new THREE.Vector3(
        Math.cos(ang) * dist,
        -40 + rnd() * 290,
        Math.sin(ang) * dist * 0.72,
      );
      const scale = 8 + rnd() * 14;
      const rot = new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6);
      const rotSpd = new THREE.Vector3((rnd() - 0.5) * 0.45, (rnd() - 0.5) * 0.45, (rnd() - 0.5) * 0.45);
      astData.push({ pos, rot, rotSpd, scale });
      this.mapColliders.coruscant.push({ pos, radius: scale * 0.92, kind: 'sphere' });
    }
    this.coruscantAsteroids = { mesh: astMesh, data: astData };
    g.add(astMesh);
  }

  private buildCoruscantStarDestroyer(
    parent: THREE.Group,
    name: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
  ): void {
    const sd = new THREE.Group();
    sd.position.set(x, y, z);
    sd.rotation.y = yaw;

    const hullLight = toonMat(0xd2d9e2);
    const hullMid = toonMat(0x9ea9b8);
    const hullDark = toonMat(0x465160);
    const darkMetal = toonMat(0x1f252e);
    const trenchGlow = new THREE.MeshBasicMaterial({ color: 0xffe4a0 });
    const bridgeWin = new THREE.MeshBasicMaterial({ color: 0x8ef4ff });
    const engineMat = new THREE.MeshBasicMaterial({ color: 0x54e4ff });

    // Sculpted beveled wedge hull (~260 m long, nose toward +Z)
    const wedge = new THREE.Shape();
    wedge.moveTo(0, 134);
    wedge.lineTo(78, -98);
    wedge.lineTo(60, -128);
    wedge.lineTo(-60, -128);
    wedge.lineTo(-78, -98);
    wedge.closePath();

    const hullGeo = new THREE.ExtrudeGeometry(wedge, {
      depth: 22,
      bevelEnabled: true,
      bevelThickness: 2.8,
      bevelSize: 2.0,
      bevelSegments: 1,
    });
    hullGeo.rotateX(Math.PI / 2);
    hullGeo.translate(0, 11, 0);
    const hp = hullGeo.attributes.position;
    for (let i = 0; i < hp.count; i++) {
      const vx = hp.getX(i);
      const vy = hp.getY(i);
      const vz = hp.getZ(i);
      const u = clamp((vz + 128) / 262, 0, 1);
      const maxX = Math.max(2, lerp(78, 2, u));
      const lat = clamp(Math.abs(vx) / maxX, 0, 1);
      hp.setY(i, vy * lerp(1.05, 0.16, Math.pow(u, 0.9)) * (1 - 0.55 * lat));
    }
    hullGeo.computeVertexNormals();
    const hull = new THREE.Mesh(hullGeo, hullLight);
    addInkOutline(hull, 1.015);
    sd.add(hull);

    // Lateral recessed trench strip with glowing hangar/corridor lights
    for (const side of [-1, 1]) {
      const trench = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 185), trenchGlow);
      trench.position.set(side * 34, 0, -12);
      trench.rotation.y = side * -0.305;
      sd.add(trench);
    }

    // Stepped dorsal command terraces
    const t1 = new THREE.Mesh(new THREE.BoxGeometry(58, 11, 88), hullMid);
    t1.position.set(0, 14, -56);
    addInkOutline(t1, 1.02);
    const t2 = new THREE.Mesh(new THREE.BoxGeometry(36, 10, 52), hullLight);
    t2.position.set(0, 23, -68);
    addInkOutline(t2, 1.022);
    const neck = new THREE.Mesh(new THREE.BoxGeometry(16, 22, 18), hullDark);
    neck.position.set(0, 36, -80);
    addInkOutline(neck, 1.028);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(44, 11, 15), hullLight);
    bridge.position.set(0, 48, -80);
    addInkOutline(bridge, 1.024);
    const win = new THREE.Mesh(new THREE.BoxGeometry(32, 2.6, 1.2), bridgeWin);
    win.position.set(0, 48.5, -72.2);
    sd.add(t1, t2, neck, bridge, win);

    // Twin Shield Generator Domes atop hammerhead bridge
    const domeGeo = new THREE.SphereGeometry(6.8, 14, 10);
    const domeCoreMeshes: THREE.Mesh[] = [];
    const domeGlowMats: THREE.MeshBasicMaterial[] = [];
    for (const s of [-1, 1]) {
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.5, 6, 8), darkMetal);
      stalk.position.set(s * 14, 55.5, -80);
      const domeGlow = new THREE.MeshBasicMaterial({ color: 0x52ff78 });
      const dome = new THREE.Mesh(domeGeo, hullMid);
      dome.position.set(s * 14, 61, -80);
      addInkOutline(dome, 1.04);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(7.2, 0.7, 6, 16), domeGlow);
      ring.rotation.x = Math.PI / 2;
      dome.add(ring);
      sd.add(stalk, dome);
      domeCoreMeshes.push(dome);
      domeGlowMats.push(domeGlow);
    }

    // Rear glowing cyan main ion thruster banks
    for (const ex of [-26, 0, 26]) {
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 10.5, 8, 12).rotateX(Math.PI / 2), darkMetal);
      bell.position.set(ex, 0, -129);
      const glow = new THREE.Mesh(new THREE.CircleGeometry(7.6, 12).rotateY(Math.PI), engineMat);
      glow.position.set(ex, 0, -133.2);
      sd.add(bell, glow);
    }

    parent.add(sd);
    sd.updateMatrixWorld(true);

    // Register hull collision box
    this.mapColliders.coruscant.push({
      pos: new THREE.Vector3(x, y + 6, z),
      radius: 90,
      kind: 'box',
      hx: 58,
      hy: 22,
      hz: 122,
      yaw,
    });

    // Register 2 destructible objectives per Star Destroyer: Shield Domes & Command Bridge
    const domeWorldPos = new THREE.Vector3(0, 61, -80).applyMatrix4(sd.matrixWorld);
    this.createObjective(
      'coruscant',
      `${name}-shields`,
      `${name} Shield Domes`,
      'empire',
      domeWorldPos,
      20,
      240,
      sd,
      domeCoreMeshes,
      domeGlowMats,
    );

    const bridgeWorldPos = new THREE.Vector3(0, 48, -80).applyMatrix4(sd.matrixWorld);
    const bridgeCoreGlow = new THREE.MeshBasicMaterial({ color: 0x52ff78 });
    const bridgeBeacon = new THREE.Mesh(new THREE.BoxGeometry(36, 3.2, 2.2), bridgeCoreGlow);
    bridgeBeacon.position.set(0, 48.5, -72.0);
    sd.add(bridgeBeacon);
    this.createObjective(
      'coruscant',
      `${name}-bridge`,
      `${name} Command Bridge`,
      'empire',
      bridgeWorldPos,
      19,
      280,
      sd,
      [bridgeBeacon],
      [bridgeCoreGlow],
    );
  }

  private buildCoruscantMonCalCruiser(
    parent: THREE.Group,
    name: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
  ): void {
    const mc = new THREE.Group();
    mc.position.set(x, y, z);
    mc.rotation.y = yaw;

    // Iconic organic Mon Calamari MC80 palette (pearl cream, pale seafoam-teal, warm gold)
    const pearl = toonMat(0xe5ded0);
    const teal = toonMat(0x9fbdb6);
    const warmTan = toonMat(0xc9b590);
    const darkMetal = toonMat(0x28303b);
    const winGold = new THREE.MeshBasicMaterial({ color: 0xffe49c });
    const ionCyan = new THREE.MeshBasicMaterial({ color: 0x62f0ff });

    // Organic curved LatheGeometry main elongated hull (~235 m long, prow facing +Z)
    const pts: THREE.Vector2[] = [
      new THREE.Vector2(0.01, -118),
      new THREE.Vector2(18, -108),
      new THREE.Vector2(30, -76),
      new THREE.Vector2(34, -20),
      new THREE.Vector2(31, 35),
      new THREE.Vector2(22, 82),
      new THREE.Vector2(10, 108),
      new THREE.Vector2(0.01, 118),
    ];
    const mainGeo = new THREE.LatheGeometry(pts, 20);
    mainGeo.rotateX(Math.PI / 2);
    mainGeo.scale(1.18, 0.56, 1.0);
    const mainHull = new THREE.Mesh(mainGeo, pearl);
    addInkOutline(mainHull, 1.016);
    mc.add(mainHull);

    // Sculpted overlapping organic hull blisters & armor pods (Home One organic curves!)
    const blisterSpecs: [number, number, number, number, number, number, THREE.Material][] = [
      [0, 12, 18, 19, 10, 48, teal],
      [0, -10, -15, 22, 9, 58, warmTan],
      [25, 4, -22, 18, 9, 52, pearl],
      [-25, 4, -22, 18, 9, 52, pearl],
      [38, 1, -18, 16, 7, 36, teal],   // Starboard sensor wing-pod
      [-38, 1, -18, 16, 7, 36, teal],  // Port sensor wing-pod
      [22, 7, 46, 12, 6, 30, warmTan],
      [-22, 7, 46, 12, 6, 30, warmTan],
    ];
    const sphereBase = new THREE.SphereGeometry(1, 14, 10);
    for (const [bx, by, bz, sx, sy, sz, mat] of blisterSpecs) {
      const m = new THREE.Mesh(sphereBase, mat);
      m.position.set(bx, by, bz);
      m.scale.set(sx, sy, sz);
      addInkOutline(m, 1.022);
      mc.add(m);
    }

    // Glowing panoramic gold window strips curved along the flanks
    for (const side of [-1, 1]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.2, 88), winGold);
      strip.position.set(side * 37, 2, -6);
      mc.add(strip);
    }

    // Dorsal organic Command Bridge Blister
    const bridgeDome = new THREE.Mesh(sphereBase, pearl);
    bridgeDome.position.set(0, 23, -18);
    bridgeDome.scale.set(14, 9.5, 24);
    addInkOutline(bridgeDome, 1.028);
    const bridgeGlow = new THREE.MeshBasicMaterial({ color: 0x56ecff });
    const bridgeHalo = new THREE.Mesh(new THREE.TorusGeometry(15, 1.1, 6, 20), bridgeGlow);
    bridgeHalo.rotation.x = Math.PI / 2;
    bridgeHalo.position.set(0, 24, -18);
    mc.add(bridgeDome, bridgeHalo);

    // Forward Dorsal Shield Generator Pod Blister
    const shieldPod = new THREE.Mesh(sphereBase, teal);
    shieldPod.position.set(0, 19, 44);
    shieldPod.scale.set(12, 8, 18);
    addInkOutline(shieldPod, 1.032);
    const shieldGlow = new THREE.MeshBasicMaterial({ color: 0x56ecff });
    const shieldRing = new THREE.Mesh(new THREE.TorusGeometry(12.5, 1.0, 6, 18), shieldGlow);
    shieldRing.rotation.x = Math.PI / 2;
    shieldRing.position.set(0, 20, 44);
    mc.add(shieldPod, shieldRing);

    // Rear glowing cyan multi-thruster ion engine bank
    const engOffsets: [number, number, number][] = [
      [0, 3, 7.2],
      [-16, 1, 6.0],
      [16, 1, 6.0],
      [-28, -2, 4.4],
      [28, -2, 4.4],
      [0, -7, 4.8],
    ];
    for (const [ex, ey, er] of engOffsets) {
      const cowling = new THREE.Mesh(new THREE.CylinderGeometry(er * 1.12, er * 1.25, 12, 12).rotateX(Math.PI / 2), darkMetal);
      cowling.position.set(ex, ey, -110);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(er, 12).rotateY(Math.PI), ionCyan);
      disc.position.set(ex, ey, -116.2);
      mc.add(cowling, disc);
    }

    parent.add(mc);
    mc.updateMatrixWorld(true);

    // Register hull collision box
    this.mapColliders.coruscant.push({
      pos: new THREE.Vector3(x, y + 4, z),
      radius: 82,
      kind: 'box',
      hx: 46,
      hy: 20,
      hz: 112,
      yaw,
    });

    // Register 2 Alliance objectives (when player is Empire): Shield Pod & Command Blister
    const shieldWorld = new THREE.Vector3(0, 20, 44).applyMatrix4(mc.matrixWorld);
    this.createObjective(
      'coruscant',
      `${name}-shield`,
      `${name} Shield Pod`,
      'alliance',
      shieldWorld,
      19,
      240,
      mc,
      [shieldRing],
      [shieldGlow],
    );

    const bridgeWorld = new THREE.Vector3(0, 24, -18).applyMatrix4(mc.matrixWorld);
    this.createObjective(
      'coruscant',
      `${name}-command`,
      `${name} Command Blister`,
      'alliance',
      bridgeWorld,
      21,
      280,
      mc,
      [bridgeHalo],
      [bridgeGlow],
    );
  }

  private updateCoruscant(dt: number): void {
    // Keep starfield subtly centered on camera
    if (this.coruscantStarGroup) {
      this.coruscantStarGroup.position.copy(this.game.camera.position);
    }

    // Tumble 20 instanced asteroids
    if (this.coruscantAsteroids) {
      const { mesh, data } = this.coruscantAsteroids;
      for (let i = 0; i < data.length; i++) {
        const a = data[i];
        a.rot.x += a.rotSpd.x * dt;
        a.rot.y += a.rotSpd.y * dt;
        a.rot.z += a.rotSpd.z * dt;
        _q1.setFromEuler(a.rot);
        _v1.setScalar(a.scale);
        _m4.compose(a.pos, _q1, _v1);
        mesh.setMatrixAt(i, _m4);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }

    // Continuous cinematic capital-to-capital turbolaser broadsides across the center
    this.coruscantBroadsideCD -= dt;
    if (this.coruscantBroadsideCD <= 0) {
      this.coruscantBroadsideCD = 0.16 + this.rnd() * 0.18;
      const impFiring = this.rnd() < 0.5;
      const fromX = (this.rnd() < 0.5 ? -190 : 200) + (this.rnd() - 0.5) * 90;
      const fromY = 85 + this.rnd() * 45;
      const fromZ = impFiring ? -310 + (this.rnd() - 0.5) * 80 : 310 + (this.rnd() - 0.5) * 80;
      const toX = (this.rnd() < 0.5 ? -185 : 195) + (this.rnd() - 0.5) * 95;
      const toY = 85 + this.rnd() * 45;
      const toZ = impFiring ? 330 + (this.rnd() - 0.5) * 70 : -330 + (this.rnd() - 0.5) * 70;

      _v1.set(fromX, fromY, fromZ);
      _v2.set(toX, toY, toZ).sub(_v1);
      const dist = _v2.length();
      const spd = 480;
      _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
      const col = impFiring ? 0x42ff64 : this.rnd() < 0.65 ? 0xff463c : 0x48dcff;
      this.spawnVisualBolt(_v1, _v2, impFiring ? 'empire' : 'alliance', true, 0, col, dist / spd, 22, 3.2);
    }
  }

  // ==========================================================================
  // MAP 2: HOTH REBEL OUTPOST (Snow Tundra, Echo Base & 3 Marching AT-ATs)
  // ==========================================================================

  private buildHothMap(): void {
    const g = new THREE.Group();
    g.name = 'assault-map-hoth';
    this.mapGroups.hoth = g;
    this.group.add(g);

    // 1. Sculpted Vertex-Colored Polar Snow Terrain (2400x2400, 72x72)
    const geo = new THREE.PlaneGeometry(2400, 2400, 72, 72);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cSnow = new THREE.Color(0xeef5fb);
    const cIce = new THREE.Color(0x9ec2de);
    const cRock = new THREE.Color(0x6e7c8a);

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const h = hothHeightAt(vx, vz);
      pos.setY(i, h);

      // Finite-difference slope for granite cliff exposure
      const hx = hothHeightAt(vx + 8, vz);
      const hz = hothHeightAt(vx, vz + 8);
      const slope = Math.hypot(hx - h, hz - h) / 8;

      if (slope > 0.62) {
        _cA.copy(cRock).lerp(cIce, 0.25);
      } else if (slope > 0.28 || h > 95) {
        _cA.copy(cSnow).lerp(cIce, clamp((slope - 0.22) * 1.4, 0, 0.85));
      } else {
        _cA.copy(cSnow);
      }
      colors[i * 3] = _cA.r;
      colors[i * 3 + 1] = _cA.g;
      colors[i * 3 + 2] = _cA.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const terrainMat = new THREE.MeshToonMaterial({
      vertexColors: true,
      gradientMap: toonMat(0xffffff).gradientMap,
    });
    const terrainMesh = new THREE.Mesh(geo, terrainMat);
    terrainMesh.receiveShadow = true;
    g.add(terrainMesh);

    // 2. Echo Base built into North Mountain Ridge (z = -460)
    const wallMat = toonMat(0xcfd8e2);
    const darkMetal = toonMat(0x2c3440);
    const bunkerMat = toonMat(0x7c8a98);
    const glowCyan = new THREE.MeshBasicMaterial({ color: 0x5eeeff });

    const hangarGroup = new THREE.Group();
    const hangarY = hothHeightAt(0, -455);
    hangarGroup.position.set(0, hangarY, -468);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(74, 34, 24), wallMat);
    frame.position.set(0, 17, 0);
    addInkOutline(frame, 1.02);
    const doorVoid = new THREE.Mesh(new THREE.BoxGeometry(46, 22, 6), darkMetal);
    doorVoid.position.set(0, 11, 10.5);
    const doorLight = new THREE.Mesh(new THREE.BoxGeometry(48, 2.2, 1.4), glowCyan);
    doorLight.position.set(0, 23.5, 12.2);
    hangarGroup.add(frame, doorVoid, doorLight);
    g.add(hangarGroup);
    this.mapColliders.hoth.push({
      pos: new THREE.Vector3(0, hangarY + 17, -468),
      radius: 40,
      kind: 'box',
      hx: 38,
      hy: 19,
      hz: 15,
    });

    // Snow trench turret emplacements in front of Echo Base
    for (const tx of [-95, -45, 45, 95]) {
      const ty = hothHeightAt(tx, -345);
      const tBase = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 7.5, 5, 10), bunkerMat);
      tBase.position.set(tx, ty + 2.5, -345);
      const dish = new THREE.Mesh(new THREE.SphereGeometry(4.2, 10, 8), wallMat);
      dish.position.set(tx, ty + 6.5, -345);
      g.add(tBase, dish);
    }

    // 3. Giant Spherical v-150 Planetary Ion Cannon Dome on high ridge (-110, y, -430)
    const ionY = hothHeightAt(-110, -430);
    const ionGroup = new THREE.Group();
    ionGroup.position.set(-110, ionY, -430);
    const ionPlinth = new THREE.Mesh(new THREE.CylinderGeometry(24, 28, 12, 16), bunkerMat);
    ionPlinth.position.y = 6;
    const ionSphere = new THREE.Mesh(new THREE.SphereGeometry(22, 20, 16), toonMat(0xf4f8fc));
    ionSphere.position.y = 24;
    addInkOutline(ionSphere, 1.02);
    const ionBarrel = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 6.2, 24, 12), darkMetal);
    ionBarrel.position.set(0, 44, 4);
    ionBarrel.rotation.x = 0.28;
    const ionGlowMat = new THREE.MeshBasicMaterial({ color: 0x56ecff });
    const ionRing = new THREE.Mesh(new THREE.TorusGeometry(22.6, 1.2, 8, 24), ionGlowMat);
    ionRing.rotation.x = Math.PI / 2;
    ionRing.position.y = 24;
    ionGroup.add(ionPlinth, ionSphere, ionBarrel, ionRing);

    // Colossal vertical ion beam shot into upper sky
    this.hothIonBeamMat = new THREE.MeshBasicMaterial({
      color: 0x52dcff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.hothIonBeam = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 8.5, 780, 12, 1, true), this.hothIonBeamMat);
    this.hothIonBeam.position.set(0, 425, 108);
    this.hothIonBeam.rotation.x = 0.28;
    this.hothIonBeam.visible = false;
    ionGroup.add(this.hothIonBeam);
    g.add(ionGroup);

    this.mapColliders.hoth.push({
      pos: new THREE.Vector3(-110, ionY + 24, -430),
      radius: 24,
      kind: 'sphere',
    });

    this.hothIonObj = this.createObjective(
      'hoth',
      'hoth-ion-cannon',
      'v-150 Planetary Ion Cannon',
      'alliance',
      new THREE.Vector3(-110, ionY + 26, -430),
      26,
      280,
      ionGroup,
      [ionBarrel, ionRing],
      [ionGlowMat],
    );

    // 4. 2 Classic Four-Disc Echo Base Shield Power Generators (Empire Objectives)
    const genSpecs: [string, string, number, number][] = [
      ['hoth-gen-alpha', 'Shield Generator Alpha', 88, -420],
      ['hoth-gen-beta', 'Shield Generator Beta', 155, -390],
    ];
    for (const [id, label, gx, gz] of genSpecs) {
      const gy = hothHeightAt(gx, gz);
      const genGroup = new THREE.Group();
      genGroup.position.set(gx, gy, gz);
      const base = new THREE.Mesh(new THREE.BoxGeometry(34, 6, 16), bunkerMat);
      base.position.y = 3;
      const gMat = new THREE.MeshBasicMaterial({ color: 0x56ecff });
      const discs: THREE.Mesh[] = [];
      for (let d = 0; d < 4; d++) {
        const disc = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 9.5, 2.8, 14).rotateZ(Math.PI / 2), wallMat);
        disc.position.set(-12 + d * 8, 12, 0);
        addInkOutline(disc, 1.03);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(9.8, 0.7, 6, 16).rotateY(Math.PI / 2), gMat);
        disc.add(rim);
        genGroup.add(disc);
        discs.push(disc);
      }
      genGroup.add(base);
      g.add(genGroup);
      this.mapColliders.hoth.push({
        pos: new THREE.Vector3(gx, gy + 11, gz),
        radius: 20,
        kind: 'box',
        hx: 18,
        hy: 12,
        hz: 11,
      });
      this.createObjective(
        'hoth',
        id,
        label,
        'alliance',
        new THREE.Vector3(gx, gy + 12, gz),
        20,
        220,
        genGroup,
        discs,
        [gMat],
      );
    }

    // 5. 3 Towering Cel-Shaded AT-AT Imperial Walkers (~48 m tall!) marching North
    const walkerCoords: [string, number, number][] = [
      ['AT-AT Blizzard 1', -140, 275],
      ['AT-AT Blizzard 2', 0, 225],
      ['AT-AT Blizzard 3', 150, 295],
    ];
    for (let i = 0; i < walkerCoords.length; i++) {
      const [wName, wx, wz] = walkerCoords[i];
      this.buildAtAtWalker(g, wName, wx, wz, i);
    }

    // 6. Camera-Wrapped Swirling 3D Snow Flurry Particles
    const snowCount = 500;
    const sPos = new Float32Array(snowCount * 3);
    const rnd = mulberry32(198005);
    for (let i = 0; i < snowCount; i++) {
      sPos[i * 3] = (rnd() - 0.5) * 140;
      sPos[i * 3 + 1] = (rnd() - 0.5) * 70;
      sPos[i * 3 + 2] = (rnd() - 0.5) * 140;
    }
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
    const sPts = new THREE.Points(
      sGeo,
      new THREE.PointsMaterial({
        color: 0xffffff,
        size: 1.4,
        map: getBeaconTexture(),
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      }),
    );
    sPts.frustumCulled = false;
    this.hothSnowPos = sPos;
    this.hothSnowPoints = sPts;
    g.add(sPts);
  }

  private buildAtAtWalker(parent: THREE.Group, name: string, x: number, z: number, idx: number): void {
    const walker = new THREE.Group();
    const y = hothHeightAt(x, z);
    walker.position.set(x, y, z);
    walker.rotation.y = Math.PI; // Facing North (-Z) toward Echo Base

    const armorLight = toonMat(0xc5cdd6);
    const armorMid = toonMat(0x9aa4b0);
    const jointDark = toonMat(0x3a434e);
    const redGlow = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
    const objGlow = new THREE.MeshBasicMaterial({ color: 0x52ff78 });

    // Sculpted armored body (~30 m long, elevated 32 m off the snow)
    const body = new THREE.Mesh(new THREE.BoxGeometry(11.5, 13.5, 29), armorLight);
    body.position.set(0, 32, 0);
    addInkOutline(body, 1.022);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(9.2, 3.2, 24), armorMid);
    roof.position.set(0, 40, -1);
    const sideRibL = new THREE.Mesh(new THREE.BoxGeometry(1.4, 9.5, 22), armorMid);
    sideRibL.position.set(6.2, 32, 0);
    const sideRibR = sideRibL.clone();
    sideRibR.position.x = -6.2;
    const belly = new THREE.Mesh(new THREE.BoxGeometry(8.5, 3.5, 20), jointDark);
    belly.position.set(0, 24.5, 0);
    const neckTargetRing = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.55, 6, 14), objGlow);
    neckTargetRing.position.set(0, 33, 15.8);
    walker.add(body, roof, sideRibL, sideRibR, belly, neckTargetRing);

    // Articulated flexible neck + iconic angular cockpit head (+Z in walker local = North in world)
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 33.5, 15);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.1, 7.5, 10).rotateX(Math.PI / 2), jointDark);
    neck.position.set(0, -0.5, 3.5);
    const head = new THREE.Mesh(new THREE.BoxGeometry(8.2, 7.8, 11.5), armorLight);
    head.position.set(0, -0.6, 11.5);
    addInkOutline(head, 1.03);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.3, 0.8), redGlow);
    visor.position.set(0, 0.8, 17.4);
    for (const s of [-1, 1]) {
      const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, 6.2, 8).rotateX(Math.PI / 2), jointDark);
      gun.position.set(s * 2.5, -3.2, 18.6);
      const cheekGun = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 3.8, 8).rotateX(Math.PI / 2), armorMid);
      cheekGun.position.set(s * 4.4, -0.4, 14.5);
      headPivot.add(gun, cheekGun);
    }
    headPivot.add(neck, head, visor);
    walker.add(headPivot);

    // 4 Articulated 2-segment Striding Legs (reaching 26 m down to the snow)
    const legSpecs: [number, number, number][] = [
      [-5.6, 10.5, 0.0],
      [5.6, 10.5, Math.PI],
      [-5.6, -10.5, Math.PI * 0.5],
      [5.6, -10.5, Math.PI * 1.5],
    ];
    const legs: AtAtWalker['legs'] = [];
    for (const [lx, lz, phase] of legSpecs) {
      const hip = new THREE.Group();
      hip.position.set(lx, 26, lz);
      const hipDisc = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.8, 2.0, 10).rotateZ(Math.PI / 2), jointDark);
      const upperLeg = new THREE.Mesh(new THREE.BoxGeometry(2.4, 13.5, 3.2), armorMid);
      upperLeg.position.y = -6.7;
      addInkOutline(upperLeg, 1.035);

      const knee = new THREE.Group();
      knee.position.set(0, -13.2, 0);
      const kneeDisc = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 2.4, 10).rotateZ(Math.PI / 2), jointDark);
      const lowerLeg = new THREE.Mesh(new THREE.BoxGeometry(2.1, 13.0, 2.8), armorLight);
      lowerLeg.position.y = -6.5;
      addInkOutline(lowerLeg, 1.035);
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.4, 2.4, 10), armorMid);
      foot.position.y = -12.6;
      addInkOutline(foot, 1.03);

      knee.add(kneeDisc, lowerLeg, foot);
      hip.add(hipDisc, upperLeg, knee);
      walker.add(hip);
      legs.push({ hip, knee, phase });
    }

    parent.add(walker);

    const walkerPos = new THREE.Vector3(x, y, z);
    const walkerData: AtAtWalker = {
      group: walker,
      headPivot,
      legs,
      pos: walkerPos,
      homeZ: z,
      walkPhase: idx * 1.9,
      fireCD: 1.4 + idx * 0.9,
      alive: true,
      fallT: 0,
      fallDir: idx % 2 === 0 ? 1 : -1,
      objRef: null as unknown as AssaultObjective,
    };

    const obj = this.createObjective(
      'hoth',
      `hoth-atat-${idx}`,
      name,
      'empire',
      new THREE.Vector3(x, y + 32, z),
      23,
      260,
      walker,
      [neckTargetRing],
      [objGlow],
      () => {
        walkerData.alive = false;
        walkerData.fallT = 0.001;
      },
    );
    walkerData.objRef = obj;
    this.hothWalkers.push(walkerData);

    // Dynamic collider tracking walker's live position
    this.mapColliders.hoth.push({
      pos: obj.pos,
      radius: 22,
      kind: 'box',
      hx: 10,
      hy: 22,
      hz: 20,
      yaw: Math.PI,
      aliveCheck: () => walkerData.alive,
    });
  }

  private updateHoth(dt: number): void {
    // 1. Animate 3 AT-AT Walkers striding North & firing red chin lasers at Echo Base
    for (let i = 0; i < this.hothWalkers.length; i++) {
      const w = this.hothWalkers[i];
      if (w.alive) {
        w.pos.z -= 3.2 * dt;
        if (w.pos.z < -215) w.pos.z = w.homeZ;
        w.pos.y = hothHeightAt(w.pos.x, w.pos.z);
        w.walkPhase += dt * 1.35;

        w.group.position.copy(w.pos);
        w.group.position.y += Math.abs(Math.sin(w.walkPhase * 2)) * 0.45;
        w.headPivot.rotation.y = Math.sin(w.walkPhase * 0.55) * 0.16;

        for (let l = 0; l < w.legs.length; l++) {
          const leg = w.legs[l];
          const s = Math.sin(w.walkPhase + leg.phase);
          leg.hip.rotation.x = s * 0.28;
          leg.knee.rotation.x = Math.max(0, -s) * 0.36;
        }

        // Keep objective target & collider synced with marching AT-AT body
        w.objRef.pos.set(w.pos.x, w.pos.y + 32, w.pos.z);

        // Fire bright red dual chin lasers toward Echo Base
        w.fireCD -= dt;
        if (w.fireCD <= 0) {
          w.fireCD = 2.1 + this.rnd() * 1.4;
          _v1.set(w.pos.x, w.pos.y + 31, w.pos.z - 33);
          _v2.set((this.rnd() - 0.5) * 140, hothHeightAt(0, -455) + 18 + this.rnd() * 25, -450).sub(_v1);
          const dist = _v2.length();
          const spd = 340;
          _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
          this.spawnVisualBolt(_v1, _v2, 'empire', true, 0, 0xff3b30, dist / spd, 18, 2.6);
          this.game.fx.flash(_v1, 0xff4638, 4.5, 0.12);
        }
      } else if (w.fallT > 0 && w.fallT < 1) {
        // Dramatic toppling collapse animation
        w.fallT = Math.min(1, w.fallT + dt * 0.45);
        const ease = w.fallT * w.fallT;
        w.group.rotation.z = w.fallDir * ease * 1.18;
        w.group.rotation.x = ease * 0.22;
        w.group.position.y = w.pos.y - ease * 19;
      }
    }

    // 2. Echo Base v-150 Planetary Ion Cannon periodic sky-piercing blue ion blast
    if (this.hothIonBeam && this.hothIonBeamMat) {
      this.hothIonTimer -= dt;
      if (this.hothIonObj?.alive && this.hothIonTimer <= 0) {
        this.hothIonTimer = 5.2 + this.rnd() * 2.5;
        this.hothIonBeam.visible = true;
        this.hothIonBeamMat.opacity = 0.95;
        _v1.set(-110, hothHeightAt(-110, -430) + 52, -424);
        this.game.fx.flash(_v1, 0x6ef2ff, 18, 0.45);
        this.game.fx.burst(_v1, 0x72f0ff, 26, 20, { life: 0.55, gravity: 0, drag: 1.5 });
      }
      if (this.hothIonBeam.visible) {
        this.hothIonBeamMat.opacity = Math.max(0, this.hothIonBeamMat.opacity - dt * 0.95);
        if (this.hothIonBeamMat.opacity <= 0.01) this.hothIonBeam.visible = false;
      }
    }

    // 3. Swirling camera-wrapped 3D Snow Flurries
    if (this.hothSnowPoints && this.hothSnowPos) {
      const cam = this.game.camera.position;
      this.hothSnowPoints.position.copy(cam);
      const arr = this.hothSnowPos;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] += (10 + Math.sin(this.elapsed * 1.4 + i) * 5) * dt;
        arr[i + 1] -= 16 * dt;
        arr[i + 2] += 7 * dt;
        if (arr[i] > 70) arr[i] -= 140;
        if (arr[i] < -70) arr[i] += 140;
        if (arr[i + 1] < -35) arr[i + 1] += 70;
        if (arr[i + 2] > 70) arr[i + 2] -= 140;
      }
      (this.hothSnowPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  // ==========================================================================
  // MAP 3: SCARIF TROPICAL ISLANDS (Lagoon, Citadel Tower & Shield Gate)
  // ==========================================================================

  private buildScarifMap(): void {
    const g = new THREE.Group();
    g.name = 'assault-map-scarif';
    this.mapGroups.scarif = g;
    this.group.add(g);

    const rnd = mulberry32(201616);

    // 1. Radiant Tropical Sky Dome + Fluffy Cel-Shaded Cumulus Clouds
    const skyTex = makeSkyGradientTexture('#1a7de0', '#58b8f5', '#a6ebff', '#32b8c8');
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(2600, 24, 16),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false, fog: false }),
    );
    g.add(skyDome);

    const cloudGroup = new THREE.Group();
    const cloudMat = new THREE.MeshBasicMaterial({ color: 0xf7fbff, transparent: true, opacity: 0.92, fog: false });
    const puffGeo = new THREE.SphereGeometry(1, 10, 8);
    for (let i = 0; i < 18; i++) {
      const cg = new THREE.Group();
      const ang = (i / 18) * Math.PI * 2 + rnd() * 0.25;
      const dist = 420 + rnd() * 980;
      cg.position.set(Math.cos(ang) * dist, 290 + rnd() * 140, Math.sin(ang) * dist);
      for (let k = 0; k < 4; k++) {
        const p = new THREE.Mesh(puffGeo, cloudMat);
        p.position.set((k - 1.5) * 26, (k % 2) * 8, (rnd() - 0.5) * 18);
        p.scale.set(28 + rnd() * 20, 14 + rnd() * 10, 22 + rnd() * 14);
        cg.add(p);
      }
      cloudGroup.add(cg);
    }
    this.scarifClouds = cloudGroup;
    g.add(cloudGroup);

    // 2. Sparkling Turquoise Tropical Lagoon (y = 0)
    const lagoonTex = getScarifLagoonTexture();
    this.scarifLagoonTex = lagoonTex;
    const lagoonMat = new THREE.MeshStandardMaterial({
      map: lagoonTex,
      roughness: 0.2,
      metalness: 0.12,
    });
    const lagoon = new THREE.Mesh(new THREE.PlaneGeometry(3200, 3200, 1, 1).rotateX(-Math.PI / 2), lagoonMat);
    lagoon.position.y = 0;
    g.add(lagoon);

    // 3. 6 Coral Atoll Islands (Golden Beaches & Lush Jungle Interiors)
    const atollGeo = new THREE.PlaneGeometry(2000, 2000, 76, 76);
    atollGeo.rotateX(-Math.PI / 2);
    const ap = atollGeo.attributes.position;
    const aCol = new Float32Array(ap.count * 3);
    const cReef = new THREE.Color(0x52e0d4);
    const cSand = new THREE.Color(0xf4e0a4);
    const cJungle = new THREE.Color(0x2a8840);
    const cDeepJungle = new THREE.Color(0x1b642e);

    for (let i = 0; i < ap.count; i++) {
      const vx = ap.getX(i);
      const vz = ap.getZ(i);
      const h = scarifHeightAt(vx, vz);
      ap.setY(i, h);

      if (h < 0.2) {
        _cA.copy(cReef);
      } else if (h < 4.5) {
        _cA.copy(cSand);
      } else if (h < 14) {
        _cA.copy(cJungle);
      } else {
        _cA.copy(cDeepJungle);
      }
      aCol[i * 3] = _cA.r;
      aCol[i * 3 + 1] = _cA.g;
      aCol[i * 3 + 2] = _cA.b;
    }
    atollGeo.setAttribute('color', new THREE.BufferAttribute(aCol, 3));
    atollGeo.computeVertexNormals();
    const atollMesh = new THREE.Mesh(
      atollGeo,
      new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonMat(0xffffff).gradientMap }),
    );
    g.add(atollMesh);

    // 4. Instanced Swaying Palm Trees across all 6 Coral Atolls
    const palmSpots: { x: number; y: number; z: number; scale: number; yaw: number; tilt: number }[] = [];
    for (let i = 0; i < SCARIF_ATOLLS.length; i++) {
      const a = SCARIF_ATOLLS[i];
      const count = i === 0 ? 22 : 28;
      for (let k = 0; k < count; k++) {
        const ang = rnd() * Math.PI * 2;
        const minR = i === 0 ? 78 : 14;
        const rad = minR + rnd() * (a.r * 0.72 - minR * 0.5);
        const px = a.x + Math.cos(ang) * rad;
        const pz = a.z + Math.sin(ang) * rad;
        const py = scarifHeightAt(px, pz);
        if (py > 1.8) {
          palmSpots.push({ x: px, y: py, z: pz, scale: 0.85 + rnd() * 0.65, yaw: rnd() * Math.PI * 2, tilt: 0.08 + rnd() * 0.16 });
        }
      }
    }
    const trunkGeo = new THREE.CylinderGeometry(0.42, 0.72, 11, 6).translate(0, 5.5, 0);
    const crownGeo = new THREE.ConeGeometry(4.8, 3.6, 7).translate(0, 11.4, 0);
    const trunkInst = new THREE.InstancedMesh(trunkGeo, toonMat(0x7c5838), palmSpots.length);
    const crownInst = new THREE.InstancedMesh(crownGeo, toonMat(0x289844), palmSpots.length);
    for (let i = 0; i < palmSpots.length; i++) {
      const p = palmSpots[i];
      _q1.setFromEuler(new THREE.Euler(p.tilt, p.yaw, 0));
      _v1.setScalar(p.scale);
      _m4.compose(_v2.set(p.x, p.y, p.z), _q1, _v1);
      trunkInst.setMatrixAt(i, _m4);
      crownInst.setMatrixAt(i, _m4);
    }
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    g.add(trunkInst, crownInst);

    // 5. Towering Central Imperial Citadel Data Tower ((0, 0, -180), ~210 m tall!)
    const citY = Math.max(10, scarifHeightAt(0, -180));
    const citGroup = new THREE.Group();
    citGroup.position.set(0, citY, -180);

    const citWhite = toonMat(0xdce2e8);
    const citMid = toonMat(0x9ea9b6);
    const citDark = toonMat(0x323b48);
    const tacRed = new THREE.MeshBasicMaterial({ color: 0xff3c34 });

    const baseTier = new THREE.Mesh(new THREE.CylinderGeometry(42, 56, 36, 8), citMid);
    baseTier.position.y = 18;
    addInkOutline(baseTier, 1.018);

    const midTier = new THREE.Mesh(new THREE.CylinderGeometry(24, 38, 48, 8), citWhite);
    midTier.position.y = 58;
    addInkOutline(midTier, 1.02);

    const spireShaft = new THREE.Mesh(new THREE.CylinderGeometry(12, 20, 115, 8), citWhite);
    spireShaft.position.y = 136;
    addInkOutline(spireShaft, 1.02);

    // Cantilevered upper data-vault crown + glowing crimson tactical windows
    const crownDeck = new THREE.Mesh(new THREE.CylinderGeometry(24, 15, 16, 8), citMid);
    crownDeck.position.y = 192;
    addInkOutline(crownDeck, 1.024);
    const crownWin = new THREE.Mesh(new THREE.CylinderGeometry(24.4, 24.4, 3.2, 8), tacRed);
    crownWin.position.y = 193;

    // Huge rotating Communications Radar Dish near the summit (Alliance Objective #1)
    const radarPivot = new THREE.Group();
    radarPivot.position.set(0, 206, 0);
    const dishStem = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.5, 14, 8), citDark);
    dishStem.position.y = 7;
    const dishBowl = new THREE.Mesh(new THREE.SphereGeometry(22, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.42), citWhite);
    dishBowl.position.set(0, 16, 8);
    dishBowl.rotation.x = Math.PI * 0.36;
    addInkOutline(dishBowl, 1.026);
    const radarGlow = new THREE.MeshBasicMaterial({ color: 0x52ff78 });
    const dishCore = new THREE.Mesh(new THREE.SphereGeometry(5.5, 10, 8), radarGlow);
    dishCore.position.set(0, 22, 16);
    radarPivot.add(dishStem, dishBowl, dishCore);
    this.scarifRadarDish = radarPivot;

    citGroup.add(baseTier, midTier, spireShaft, crownDeck, crownWin, radarPivot);
    g.add(citGroup);

    // Colliders for Citadel Tower base & spire
    this.mapColliders.scarif.push(
      { pos: new THREE.Vector3(0, citY + 42, -180), radius: 44, halfY: 42, kind: 'cylinder' },
      { pos: new THREE.Vector3(0, citY + 145, -180), radius: 22, halfY: 65, kind: 'cylinder' },
    );

    this.createObjective(
      'scarif',
      'scarif-citadel-dish',
      'Citadel Comm Radar Dish',
      'empire',
      new THREE.Vector3(0, citY + 216, -180),
      26,
      280,
      citGroup,
      [dishBowl, dishCore],
      [radarGlow],
    );

    // 2 Flank Imperial AA Bunker Towers on Citadel Atoll (Alliance Objectives #2 & #3)
    for (const [id, label, bx] of [
      ['scarif-aa-west', 'West AA Bunker Tower', -88],
      ['scarif-aa-east', 'East AA Bunker Tower', 88],
    ] as const) {
      const by = Math.max(4, scarifHeightAt(bx, -142));
      const bGroup = new THREE.Group();
      bGroup.position.set(bx, by, -142);
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(9, 13, 28, 8), citMid);
      tower.position.y = 14;
      addInkOutline(tower, 1.028);
      const turret = new THREE.Mesh(new THREE.BoxGeometry(11, 7, 14), citDark);
      turret.position.y = 30;
      const aaGlow = new THREE.MeshBasicMaterial({ color: 0x52ff78 });
      const aaRing = new THREE.Mesh(new THREE.TorusGeometry(10.5, 0.9, 6, 14), aaGlow);
      aaRing.rotation.x = Math.PI / 2;
      aaRing.position.y = 28;
      bGroup.add(tower, turret, aaRing);
      g.add(bGroup);

      this.mapColliders.scarif.push({
        pos: new THREE.Vector3(bx, by + 16, -142),
        radius: 13,
        halfY: 16,
        kind: 'cylinder',
      });
      this.createObjective(
        'scarif',
        id,
        label,
        'empire',
        new THREE.Vector3(bx, by + 28, -142),
        18,
        210,
        bGroup,
        [turret, aaRing],
        [aaGlow],
      );
    }

    // 6. 3 Rebel Assault Corvettes hovering off Southern Atolls (Empire Objectives)
    const corvetteSpecs: [string, string, number, number, number][] = [
      ['scarif-corvette-1', 'Rebel Corvette Coral Spear', -190, 56, 335],
      ['scarif-corvette-2', 'Rebel Corvette Tantive Wing', 0, 64, 375],
      ['scarif-corvette-3', 'Rebel Corvette Rogue Lead', 195, 54, 325],
    ];
    const rebCream = toonMat(0xebe4d6);
    const rebRed = toonMat(0xc42c2c);
    for (const [id, label, cx, cy, cz] of corvetteSpecs) {
      const cg = new THREE.Group();
      cg.position.set(cx, cy, cz);
      cg.rotation.y = Math.PI; // Facing North toward Citadel
      const spine = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 6.2, 46, 10).rotateX(Math.PI / 2), rebCream);
      addInkOutline(spine, 1.024);
      const hammerhead = new THREE.Mesh(new THREE.BoxGeometry(18, 9, 12), rebCream);
      hammerhead.position.set(0, 0, 26);
      addInkOutline(hammerhead, 1.026);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(18.5, 2.2, 6), rebRed);
      stripe.position.set(0, 0.5, 26);
      const engBlock = new THREE.Mesh(new THREE.BoxGeometry(17, 10, 12), citDark);
      engBlock.position.set(0, 0, -24);
      const cGlow = new THREE.MeshBasicMaterial({ color: 0x56ecff });
      const cHalo = new THREE.Mesh(new THREE.TorusGeometry(11, 0.9, 6, 16), cGlow);
      cHalo.rotation.x = Math.PI / 2;
      cHalo.position.set(0, 7, 0);
      cg.add(spine, hammerhead, stripe, engBlock, cHalo);
      g.add(cg);

      this.mapColliders.scarif.push({
        pos: new THREE.Vector3(cx, cy, cz),
        radius: 26,
        kind: 'box',
        hx: 12,
        hy: 8,
        hz: 32,
        yaw: Math.PI,
      });
      this.createObjective(
        'scarif',
        id,
        label,
        'alliance',
        new THREE.Vector3(cx, cy + 4, cz),
        22,
        240,
        cg,
        [cHalo, hammerhead],
        [cGlow],
      );
    }

    // 7. Colossal Glowing Orbital Shield Gate high in the sky (y = 620, radius = 190 m)
    const gateGroup = new THREE.Group();
    gateGroup.position.set(0, 620, -180);
    const gateMetallic = new THREE.Mesh(new THREE.TorusGeometry(190, 14, 10, 48).rotateX(Math.PI / 2), citMid);
    addInkOutline(gateMetallic, 1.015);
    gateGroup.add(gateMetallic);
    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2 + Math.PI / 4;
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(28, 22, 62), citDark);
      pylon.position.set(Math.cos(ang) * 202, 0, Math.sin(ang) * 202);
      pylon.rotation.y = -ang + Math.PI / 2;
      gateGroup.add(pylon);
    }
    const gateEnergyMat = new THREE.MeshBasicMaterial({
      color: 0x46f0ff,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
    });
    const gateAperture = new THREE.Mesh(new THREE.RingGeometry(45, 184, 48).rotateX(-Math.PI / 2), gateEnergyMat);
    this.scarifShieldGateRing = gateAperture;
    gateGroup.add(gateAperture);
    g.add(gateGroup);
  }

  private updateScarif(dt: number): void {
    if (this.scarifRadarDish) {
      this.scarifRadarDish.rotation.y += dt * 0.42;
    }
    if (this.scarifShieldGateRing) {
      this.scarifShieldGateRing.rotation.z += dt * 0.14;
      const mat = this.scarifShieldGateRing.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.20 + Math.sin(this.elapsed * 2.4) * 0.06;
    }
    if (this.scarifClouds) {
      this.scarifClouds.rotation.y += dt * 0.008;
    }
    if (this.scarifLagoonTex) {
      this.scarifLagoonTex.offset.x = (this.elapsed * 0.012) % 1;
      this.scarifLagoonTex.offset.y = (this.elapsed * 0.007) % 1;
    }
  }

  // ==========================================================================
  // MAP 4: KAMINO TIPOCA CITY (Stormy Ocean, Animated 3D Waves & Water FX)
  // ==========================================================================

  private buildKaminoMap(): void {
    const g = new THREE.Group();
    g.name = 'assault-map-kamino';
    this.mapGroups.kamino = g;
    this.group.add(g);

    const rnd = mulberry32(200205);

    // 1. Brooding Storm Sky Dome + Churning Overhead Storm Cloud Canopy
    const stormSkyTex = makeSkyGradientTexture('#0d1622', '#19293b', '#2b4056', '#0e1b2a');
    this.kaminoSkyDome = new THREE.Mesh(
      new THREE.SphereGeometry(2400, 20, 14),
      new THREE.MeshBasicMaterial({ map: stormSkyTex, side: THREE.BackSide, depthWrite: false, fog: false }),
    );
    g.add(this.kaminoSkyDome);

    const cloudGroup = new THREE.Group();
    const stormCloudMat = new THREE.MeshBasicMaterial({ color: 0x1e2c3c, transparent: true, opacity: 0.78 });
    const puffGeo = new THREE.SphereGeometry(1, 8, 6);
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2 + rnd() * 0.3;
      const dist = 160 + rnd() * 900;
      const m = new THREE.Mesh(puffGeo, stormCloudMat);
      m.position.set(Math.cos(ang) * dist, 275 + rnd() * 75, Math.sin(ang) * dist);
      m.scale.set(95 + rnd() * 85, 22 + rnd() * 14, 85 + rnd() * 75);
      cloudGroup.add(m);
    }
    this.kaminoStormClouds = cloudGroup;
    g.add(cloudGroup);

    // 2. Dynamic Animated 3D Rolling Ocean Wave Mesh (2400x2400, 64x64, analytical normals!)
    const waveGeo = new THREE.PlaneGeometry(2400, 2400, 64, 64);
    waveGeo.rotateX(-Math.PI / 2);
    const wp = waveGeo.attributes.position;
    const count = wp.count;
    const baseXZ = new Float32Array(count * 2);
    const waveColors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      baseXZ[i * 2] = wp.getX(i);
      baseXZ[i * 2 + 1] = wp.getZ(i);
      waveColors[i * 3] = COL_WAVE_MID.r;
      waveColors[i * 3 + 1] = COL_WAVE_MID.g;
      waveColors[i * 3 + 2] = COL_WAVE_MID.b;
    }
    waveGeo.setAttribute('color', new THREE.BufferAttribute(waveColors, 3));

    const waveMat = new THREE.MeshPhongMaterial({
      vertexColors: true,
      shininess: 105,
      specular: new THREE.Color(0x9ce8ff),
      flatShading: false,
    });
    const waveMesh = new THREE.Mesh(waveGeo, waveMat);
    this.kaminoWaveGeo = waveGeo;
    this.kaminoWaveMesh = waveMesh;
    this.kaminoWaveBaseXZ = baseXZ;
    g.add(waveMesh);

    // 3. 6 Sleek White/Silver Tipoca City Stilt Platforms + Sky-Bridges + Relay Spires
    const platforms: { x: number; z: number; deckY: number; r: number; owner: AssaultFaction; objName?: string; id?: string }[] = [
      { x: 0, z: -175, deckY: 50, r: 46, owner: 'empire', id: 'kamino-imp-central', objName: 'Tipoca Central Shield Spire' },
      { x: -205, z: -235, deckY: 42, r: 36, owner: 'empire', id: 'kamino-imp-west', objName: 'Tipoca West Comm Relay' },
      { x: 205, z: -220, deckY: 44, r: 36, owner: 'empire', id: 'kamino-imp-east', objName: 'Tipoca East Comm Relay' },
      { x: -225, z: 65, deckY: 38, r: 34, owner: 'alliance', id: 'kamino-all-west', objName: 'South-West Pad Relay Spire' },
      { x: 220, z: 75, deckY: 40, r: 34, owner: 'alliance', id: 'kamino-all-east', objName: 'South-East Pad Relay Spire' },
      { x: 0, z: 255, deckY: 46, r: 42, owner: 'alliance', id: 'kamino-all-south', objName: 'South Cloning Dome Relay' },
    ];

    const kamWhite = toonMat(0xe6ecf2);
    const kamSilver = toonMat(0xa5b4c4);
    const kamDark = toonMat(0x283442);
    const padCyan = new THREE.MeshBasicMaterial({ color: 0x58f2ff });

    for (let i = 0; i < platforms.length; i++) {
      const pf = platforms[i];
      const pg = new THREE.Group();
      pg.position.set(pf.x, 0, pf.z);

      // Heavy storm-battered cylindrical ocean stilts plunging deep below the wave troughs
      const mainStilt = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 11.5, pf.deckY + 28, 12), kamDark);
      mainStilt.position.y = (pf.deckY - 28) * 0.5;
      pg.add(mainStilt);
      for (let s = 0; s < 3; s++) {
        const ang = (s * Math.PI * 2) / 3 + 0.4;
        const strut = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 4.2, pf.deckY + 24, 8), kamSilver);
        strut.position.set(Math.cos(ang) * (pf.r * 0.52), (pf.deckY - 24) * 0.5, Math.sin(ang) * (pf.r * 0.52));
        pg.add(strut);
      }

      // Flared circular saucer deck + bright cyan landing-pad edge ring
      const deck = new THREE.Mesh(new THREE.CylinderGeometry(pf.r, pf.r * 0.62, 7.5, 20), kamSilver);
      deck.position.y = pf.deckY;
      addInkOutline(deck, 1.02);
      const padRing = new THREE.Mesh(new THREE.TorusGeometry(pf.r + 0.6, 0.9, 6, 32).rotateX(Math.PI / 2), padCyan);
      padRing.position.y = pf.deckY + 3.2;

      // Sleek white curved Kaminoan geodesic dome
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(pf.r * 0.58, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55),
        kamWhite,
      );
      dome.position.y = pf.deckY + 3.5;
      addInkOutline(dome, 1.025);

      // Tall Clone Facility Shield / Comm Relay Spire atop the dome
      const spireH = pf.r * 0.95;
      const spireMast = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 4.6, spireH, 10), kamSilver);
      spireMast.position.y = pf.deckY + pf.r * 0.52 + spireH * 0.5;
      addInkOutline(spireMast, 1.04);

      const relayGlow = new THREE.MeshBasicMaterial({ color: pf.owner === 'empire' ? 0x52ff78 : 0x56ecff });
      const relayOrb = new THREE.Mesh(new THREE.OctahedronGeometry(5.5, 0), relayGlow);
      relayOrb.position.y = pf.deckY + pf.r * 0.52 + spireH + 4;
      const relayRing = new THREE.Mesh(new THREE.TorusGeometry(8.2, 0.8, 6, 16).rotateX(Math.PI / 2), relayGlow);
      relayRing.position.y = relayOrb.position.y;

      pg.add(deck, padRing, dome, spireMast, relayOrb, relayRing);
      g.add(pg);

      this.mapColliders.kamino.push({
        pos: new THREE.Vector3(pf.x, pf.deckY + 8, pf.z),
        radius: pf.r * 0.96,
        halfY: 22,
        kind: 'cylinder',
      });

      if (pf.id && pf.objName) {
        this.createObjective(
          'kamino',
          pf.id,
          pf.objName,
          pf.owner,
          new THREE.Vector3(pf.x, relayOrb.position.y, pf.z),
          20,
          230,
          pg,
          [relayOrb, relayRing, spireMast],
          [relayGlow],
        );
      }
    }

    // Elevated glowing cyan sky-bridges linking Tipoca City platforms
    const bridgePairs: [number, number][] = [
      [0, 1],
      [0, 2],
      [1, 3],
      [2, 4],
      [3, 5],
      [4, 5],
    ];
    for (const [ia, ib] of bridgePairs) {
      const a = platforms[ia];
      const b = platforms[ib];
      const pA = new THREE.Vector3(a.x, a.deckY + 2, a.z);
      const pB = new THREE.Vector3(b.x, b.deckY + 2, b.z);
      const len = pA.distanceTo(pB);
      const mid = pA.clone().add(pB).multiplyScalar(0.5);
      const br = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.4, len), kamSilver);
      br.position.copy(mid);
      br.lookAt(pB);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.65, len), padCyan);
      rail.position.y = 1.4;
      br.add(rail);
      g.add(br);
    }

    // 4. Multi-Branch 3D Sky Lightning Bolt Lines
    const lSegs = 28; // 18 trunk + 10 branch segments
    const lPos = new Float32Array(lSegs * 2 * 3);
    const lGeo = new THREE.BufferGeometry();
    lGeo.setAttribute('position', new THREE.BufferAttribute(lPos, 3));
    const lMat = new THREE.LineBasicMaterial({
      color: 0xc8f4ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const lLines = new THREE.LineSegments(lGeo, lMat);
    lLines.frustumCulled = false;
    lLines.visible = false;
    this.kaminoLightningGeo = lGeo;
    this.kaminoLightningMat = lMat;
    this.kaminoLightningLines = lLines;
    g.add(lLines);

    // 5. Velocity-Aligned Driving 3D Rain Streaks (520 streaks wrapped around camera)
    const rainCount = 520;
    const rOffsets = new Float32Array(rainCount * 3);
    for (let i = 0; i < rainCount; i++) {
      rOffsets[i * 3] = (rnd() - 0.5) * 96;
      rOffsets[i * 3 + 1] = (rnd() - 0.5) * 52;
      rOffsets[i * 3 + 2] = (rnd() - 0.5) * 96;
    }
    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rainCount * 6), 3));
    const rLines = new THREE.LineSegments(
      rGeo,
      new THREE.LineBasicMaterial({
        color: 0x9cd8f4,
        transparent: true,
        opacity: 0.48,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    rLines.frustumCulled = false;
    this.kaminoRainOffsets = rOffsets;
    this.kaminoRainGeo = rGeo;
    this.kaminoRainLines = rLines;
    g.add(rLines);

    // Run initial wave pass so ocean starts sculpted
    this.updateKaminoWaves(0);
  }

  private updateKaminoWaves(t: number): void {
    const geo = this.kaminoWaveGeo;
    const baseXZ = this.kaminoWaveBaseXZ;
    if (!geo || !baseXZ) return;

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const norm = geo.attributes.normal as THREE.BufferAttribute;
    const col = geo.attributes.color as THREE.BufferAttribute;
    const out = this.kaminoWaveSampleOut;
    const count = pos.count;

    for (let i = 0; i < count; i++) {
      const x = baseXZ[i * 2];
      const z = baseXZ[i * 2 + 1];
      kaminoWaveHeightAndGrad(x, z, t, out);

      pos.setY(i, out.h);

      // Exact analytical normal (-dh/dx, 1, -dh/dz).normalize() for butter-smooth 60 FPS specular wave highlights
      const nx = -out.dhdx;
      const nz = -out.dhdz;
      const invL = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
      norm.setXYZ(i, nx * invL, invL, nz * invL);

      // Dynamic vertex colors: deep trough -> mid swell -> upper aqua -> whitecap foam crests
      const hNorm = clamp((out.h + 6.0) / 12.2, 0, 1);
      const steep = clamp(Math.hypot(out.dhdx, out.dhdz) * 1.8, 0, 1);
      const foam = smoothstep(0.68, 0.94, hNorm + steep * 0.22);

      if (hNorm < 0.48) {
        _cA.copy(COL_WAVE_TROUGH).lerp(COL_WAVE_MID, hNorm / 0.48);
      } else {
        _cA.copy(COL_WAVE_MID).lerp(COL_WAVE_UPPER, (hNorm - 0.48) / 0.52);
      }
      if (foam > 0.01) {
        _cA.lerp(COL_WAVE_FOAM, foam);
      }
      col.setXYZ(i, _cA.r, _cA.g, _cA.b);
    }

    pos.needsUpdate = true;
    norm.needsUpdate = true;
    col.needsUpdate = true;
  }

  private triggerKaminoLightning(): void {
    if (!this.kaminoLightningGeo || !this.kaminoLightningLines || !this.kaminoLightningMat) return;
    const posAttr = this.kaminoLightningGeo.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;

    const ang = this.rnd() * Math.PI * 2;
    const dist = 240 + this.rnd() * 480;
    const baseX = Math.cos(ang) * dist;
    const baseZ = Math.sin(ang) * dist;
    let cx = baseX;
    let cy = 320;
    let cz = baseZ;

    // 18 jagged trunk segments descending from storm canopy to churning waves
    let idx = 0;
    let branchX = baseX, branchY = 210, branchZ = baseZ;
    for (let s = 0; s < 18; s++) {
      const nx = cx + (this.rnd() - 0.5) * 34;
      const ny = cy - 18.5;
      const nz = cz + (this.rnd() - 0.5) * 34;
      arr[idx++] = cx; arr[idx++] = cy; arr[idx++] = cz;
      arr[idx++] = nx; arr[idx++] = ny; arr[idx++] = nz;
      if (s === 6) { branchX = nx; branchY = ny; branchZ = nz; }
      cx = nx; cy = ny; cz = nz;
    }

    // 10 jagged fork branch segments
    cx = branchX; cy = branchY; cz = branchZ;
    const bDirX = (this.rnd() < 0.5 ? -1 : 1) * (14 + this.rnd() * 14);
    const bDirZ = (this.rnd() - 0.5) * 22;
    for (let s = 0; s < 10; s++) {
      const nx = cx + bDirX + (this.rnd() - 0.5) * 18;
      const ny = cy - 16;
      const nz = cz + bDirZ + (this.rnd() - 0.5) * 18;
      arr[idx++] = cx; arr[idx++] = cy; arr[idx++] = cz;
      arr[idx++] = nx; arr[idx++] = ny; arr[idx++] = nz;
      cx = nx; cy = ny; cz = nz;
    }

    posAttr.needsUpdate = true;
    this.kaminoLightningLines.visible = true;
    this.kaminoLightningMat.opacity = 1.0;
    this.kaminoLightningFlash = 1.0;
    this.game.audio.lightningStrike();
  }

  private updateKamino(dt: number): void {
    // 1. Update animated 3D ocean waves + exact analytical normals + whitecap foam colors
    this.updateKaminoWaves(this.elapsed);

    if (this.kaminoSkyDome) {
      this.kaminoSkyDome.position.copy(this.game.camera.position);
    }
    if (this.kaminoStormClouds) {
      this.kaminoStormClouds.rotation.y += dt * 0.015;
    }

    // 2. Periodic multi-branch sky lightning & sky/ocean illumination flash
    this.kaminoLightningCD -= dt;
    if (this.kaminoLightningCD <= 0) {
      this.kaminoLightningCD = 3.2 + this.rnd() * 4.4;
      this.triggerKaminoLightning();
    }
    if (this.kaminoLightningFlash > 0) {
      this.kaminoLightningFlash = Math.max(0, this.kaminoLightningFlash - dt * 3.1);
      if (this.kaminoLightningMat) {
        this.kaminoLightningMat.opacity = this.kaminoLightningFlash;
        if (this.kaminoLightningFlash <= 0.02 && this.kaminoLightningLines) {
          this.kaminoLightningLines.visible = false;
        }
      }
    }

    // 3. Velocity-aligned driving 3D rain streaks whipped backward by starfighter velocity
    if (this.kaminoRainLines && this.kaminoRainGeo && this.kaminoRainOffsets) {
      const cam = this.game.camera.position;
      const ship = this.game.activeShip;
      if (ship && ship.state === 'flying') {
        _v1.copy(ship.forward).multiplyScalar(ship.speed);
      } else {
        _v1.set(0, 0, 0);
      }
      // Relative rain velocity vector (rain falling down + wind - ship velocity)
      _v2.set(14 - _v1.x, -68 - _v1.y, 10 - _v1.z);
      const streakScale = 0.048;

      const off = this.kaminoRainOffsets;
      const posAttr = this.kaminoRainGeo.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const count = off.length / 3;

      for (let i = 0; i < count; i++) {
        let rx = off[i * 3] + _v2.x * dt;
        let ry = off[i * 3 + 1] + _v2.y * dt;
        let rz = off[i * 3 + 2] + _v2.z * dt;

        // Wrap within 96 x 52 x 96 box centered on camera
        if (rx > 48) rx -= 96; else if (rx < -48) rx += 96;
        if (ry > 26) ry -= 52; else if (ry < -26) ry += 52;
        if (rz > 48) rz -= 96; else if (rz < -48) rz += 96;

        off[i * 3] = rx;
        off[i * 3 + 1] = ry;
        off[i * 3 + 2] = rz;

        const wx = cam.x + rx;
        const wy = cam.y + ry;
        const wz = cam.z + rz;
        const b = i * 6;
        arr[b] = wx;
        arr[b + 1] = wy;
        arr[b + 2] = wz;
        arr[b + 3] = wx - _v2.x * streakScale;
        arr[b + 4] = wy - _v2.y * streakScale;
        arr[b + 5] = wz - _v2.z * streakScale;
      }
      posAttr.needsUpdate = true;
    }
  }

  // ==========================================================================
  // Player Flight Boundary, Wave-Skim Water FX, Snow Kick & Hull Collision
  // ==========================================================================

  private updatePlayerFlightFX(dt: number): void {
    const ship = this.game.activeShip;
    if (!ship || ship.state !== 'flying') {
      this.waterSprayIntensity = Math.max(0, this.waterSprayIntensity - dt * 4);
      this.extAudio.waterSkim?.(this.waterSprayIntensity);
      return;
    }

    const px = ship.pos.x;
    const py = ship.pos.y;
    const pz = ship.pos.z;

    // 1. Map hull/structure collision push-out for player ship
    const push = this.shipCollision(ship.pos, 3.4);
    if (push) {
      ship.pos.add(push.multiplyScalar(1.35));
      ship.speed = Math.max(32, ship.speed * 0.55);
      ship.damage(16);
      this.game.fx.burst(ship.pos, 0x80dcff, 18, 12, { life: 0.34, gravity: 0 });
      this.game.input?.rumble(180, 0.55, 0.72);
    }

    // 2. Soft arena boundary pull-back (radius 1050 m) & Coruscant altitude guidance
    const radial = Math.hypot(px, pz);
    if (radial > 1020) {
      _v1.set(-px, 0, -pz).normalize();
      _m4.lookAt(_v2.set(0, 0, 0), _v1.negate(), _upAxis);
      ship.q.slerp(_q1.setFromRotationMatrix(_m4), 1 - Math.exp(-2.2 * dt));
      if (this.rnd() < 0.015) {
        this.game.hud?.toast('Returning to combat zone', '#ffb060');
      }
    }
    if (this.mapId === 'coruscant') {
      if (py < -180) {
        ship.pos.y = lerp(py, -175, Math.min(1, dt * 3));
      } else if (py > 540) {
        ship.pos.y = lerp(py, 535, Math.min(1, dt * 3));
      }
    } else if (py > 680) {
      ship.pos.y = lerp(py, 675, Math.min(1, dt * 2.5));
    }

    // 3. Kamino & Scarif Wave-Skim Water Effects
    let targetSpray = 0;
    if (this.mapId === 'kamino' || (this.mapId === 'scarif' && scarifHeightAt(px, pz) <= 0.25)) {
      const waveY = this.mapId === 'kamino' ? kaminoWaveHeight(px, pz, this.elapsed) : 0;
      const alt = py - waveY;
      const skimRange = this.mapId === 'kamino' ? 24 : 18;

      if (alt < skimRange) {
        targetSpray = clamp(1 - alt / skimRange, 0, 1) * clamp(ship.speed / 45, 0.25, 1);

        // Gentle upward buoyancy cushion + massive wave-slice splash when skimming wave crests (< 3.5 m)
        const fwd = ship.forward;
        if (alt < 3.5) {
          if (fwd.y > -0.45) {
            ship.pos.y += (3.5 - alt) * Math.min(1, dt * 9);
          }
          // Dramatic wave-slice splash curtain!
          _v3.set(px, waveY + 0.8, pz);
          const sliceCol = this.mapId === 'scarif' ? 0x8efcf2 : 0xdff6ff;
          this.game.fx.burst(_v3, sliceCol, 16, 18 + ship.speed * 0.14, { life: 0.65, gravity: 15, up: 12, drag: 1.2 });
          this.game.fx.burst(_v3, 0xffffff, 10, 14, { life: 0.48, gravity: 13, up: 10, drag: 1.5 });
        }

        // Billowing white/aqua foam spray plumes & rooster-tail droplets right on the moving wave surface behind wingtips
        this.sprayAcc += dt * (18 + targetSpray * 34);
        const right = _v4.set(-1, 0, 0).applyQuaternion(ship.q);
        const foamCol = this.mapId === 'scarif' ? 0x86f8ec : 0xcceeff;

        while (this.sprayAcc >= 1) {
          this.sprayAcc -= 1;
          for (const side of [-1, 1]) {
            _v3.set(px, waveY + 0.5, pz)
              .addScaledVector(right, side * 4.4)
              .addScaledVector(fwd, -4.5);
            this.game.fx.burst(_v3, foamCol, 4, 8 + targetSpray * 13, {
              life: 0.48 + targetSpray * 0.22,
              gravity: 13,
              up: 6 + targetSpray * 10,
              drag: 1.5,
            });
            this.game.fx.burst(_v3, 0xffffff, 2, 6 + targetSpray * 9, {
              life: 0.36,
              gravity: 11,
              up: 5 + targetSpray * 8,
              drag: 1.8,
            });
          }
        }

        if (targetSpray > 0.22) {
          this.game.input?.rumble(45, targetSpray * 0.18, targetSpray * 0.28);
        }
      }
    }

    this.waterSprayIntensity = lerp(this.waterSprayIntensity, targetSpray, Math.min(1, dt * 8));
    this.extAudio.waterSkim?.(this.waterSprayIntensity);

    // 4. Hoth low-altitude icy snow dust kicks
    if (this.mapId === 'hoth') {
      const groundY = hothHeightAt(px, pz);
      const alt = py - groundY;
      if (alt < 18 && alt > 0) {
        const kick = clamp(1 - alt / 18, 0, 1);
        this.snowDustAcc += dt * (10 + kick * 24);
        while (this.snowDustAcc >= 1) {
          this.snowDustAcc -= 1;
          _v3.set(px + (this.rnd() - 0.5) * 6, groundY + 0.6, pz + (this.rnd() - 0.5) * 6);
          this.game.fx.burst(_v3, 0xf2f8ff, 4, 9 + kick * 10, { life: 0.52, gravity: 7, up: 5, drag: 1.9 });
        }
      }
    }
  }

  // ==========================================================================
  // 24-Fighter High-Action AI Dogfight Engine
  // ==========================================================================

  private buildFighterPool(): void {
    const allianceSpecs: { variant: ShipVariant; name: string; role: 'fighter' | 'bomber'; hp: number; spd: number; turn: number }[] = [
      { variant: 'starfighter', name: 'Red X-Wing', role: 'fighter', hp: 46, spd: 86, turn: 2.35 },
      { variant: 'starfighter', name: 'Blue X-Wing', role: 'fighter', hp: 46, spd: 88, turn: 2.35 },
      { variant: 'starfighter', name: 'Rogue X-Wing', role: 'fighter', hp: 48, spd: 85, turn: 2.3 },
      { variant: 'starfighter', name: 'Vanguard X-Wing', role: 'fighter', hp: 46, spd: 87, turn: 2.4 },
      { variant: 'starfighter', name: 'Phoenix X-Wing', role: 'fighter', hp: 46, spd: 86, turn: 2.35 },
      { variant: 'awing', name: 'Green A-Wing', role: 'fighter', hp: 36, spd: 106, turn: 3.05 },
      { variant: 'awing', name: 'Phoenix A-Wing', role: 'fighter', hp: 36, spd: 108, turn: 3.1 },
      { variant: 'awing', name: 'Razor A-Wing', role: 'fighter', hp: 36, spd: 104, turn: 2.95 },
      { variant: 'ywing', name: 'Gold Y-Wing', role: 'bomber', hp: 64, spd: 74, turn: 1.85 },
      { variant: 'ywing', name: 'Gray Y-Wing', role: 'bomber', hp: 64, spd: 75, turn: 1.85 },
      { variant: 'arc170', name: 'Shadow ARC-170', role: 'bomber', hp: 62, spd: 82, turn: 2.0 },
      { variant: 'arc170', name: 'Squad Seven ARC-170', role: 'bomber', hp: 62, spd: 82, turn: 2.0 },
    ];

    const empireSpecs: { variant: ShipVariant; name: string; role: 'fighter' | 'bomber'; hp: number; spd: number; turn: number }[] = [
      { variant: 'tie_interceptor', name: 'TIE Interceptor', role: 'fighter', hp: 38, spd: 102, turn: 2.9 },
      { variant: 'tie_interceptor', name: '181st TIE Interceptor', role: 'fighter', hp: 40, spd: 105, turn: 3.0 },
      { variant: 'tie_interceptor', name: 'TIE Interceptor', role: 'fighter', hp: 38, spd: 100, turn: 2.85 },
      { variant: 'tie_interceptor', name: 'Obsidian TIE', role: 'fighter', hp: 38, spd: 103, turn: 2.9 },
      { variant: 'tie_interceptor', name: 'TIE Interceptor', role: 'fighter', hp: 38, spd: 101, turn: 2.85 },
      { variant: 'tie_interceptor', name: 'Alpha TIE', role: 'fighter', hp: 40, spd: 104, turn: 2.95 },
      { variant: 'tie_interceptor', name: 'TIE Interceptor', role: 'fighter', hp: 38, spd: 99, turn: 2.8 },
      { variant: 'tie_interceptor', name: 'Saber TIE', role: 'fighter', hp: 40, spd: 104, turn: 2.95 },
      { variant: 'tie_bomber', name: 'Scimitar TIE Bomber', role: 'bomber', hp: 64, spd: 76, turn: 1.9 },
      { variant: 'tie_bomber', name: 'Gamma TIE Bomber', role: 'bomber', hp: 64, spd: 75, turn: 1.85 },
      { variant: 'tie_bomber', name: 'TIE Bomber', role: 'bomber', hp: 62, spd: 77, turn: 1.9 },
      { variant: 'tie_bomber', name: 'Death Star Bomber', role: 'bomber', hp: 64, spd: 76, turn: 1.9 },
    ];

    const buildMesh = (variant: ShipVariant, idx: number): BuiltShipMesh => {
      switch (variant) {
        case 'awing': return buildAWingMesh();
        case 'ywing': return buildYWingMesh();
        case 'arc170': return buildArc170Mesh();
        case 'tie_bomber': return buildTieBomberMesh();
        case 'tie_interceptor': return buildTieInterceptorMesh({ eliteStripe: idx % 3 === 1 });
        default: return buildXWingMesh();
      }
    };

    const addSquadron = (faction: AssaultFaction, specs: typeof allianceSpecs) => {
      for (let i = 0; i < specs.length; i++) {
        const sp = specs[i];
        const built = buildMesh(sp.variant, i);
        // Hide landing gear & lock S-foils open in attack position
        built.model.children.forEach((c) => { if (c.name === 'gear') c.visible = false; });
        if (built.foilPivots) {
          for (const fp of built.foilPivots) fp.group.rotation.z = fp.openAngle;
        }
        for (const p of built.plumes) {
          p.visible = true;
          p.scale.set(1.05, 1.05, 1.35);
        }

        const fg = new THREE.Group();
        fg.scale.setScalar(1.38);
        fg.add(built.model);

        // Glowing additive engine-beacon sprite for crisp readability across space/snow/tropical/storm skies
        const beaconMat = new THREE.SpriteMaterial({
          map: getBeaconTexture(),
          color: 0xff3838,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const beacon = new THREE.Sprite(beaconMat);
        beacon.position.set(0, 0.3, -3.2);
        beacon.scale.set(5.4, 5.4, 1);
        fg.add(beacon);

        this.fighterGroup.add(fg);

        // 3D ion contrail ribbon (preallocated buffer)
        const trailPositions = new Float32Array(TRAIL_LEN * 3);
        const trailGeo = new THREE.BufferGeometry();
        trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
        const trailMat = new THREE.LineBasicMaterial({
          color: faction === 'alliance' ? 0xff9258 : 0x62f4ff,
          transparent: true,
          opacity: 0.56,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const trailLine = new THREE.Line(trailGeo, trailMat);
        trailLine.frustumCulled = false;
        this.fighterGroup.add(trailLine);

        const fighter: AssaultAIFighter = {
          faction,
          variant: sp.variant,
          role: sp.role,
          name: sp.name,
          group: fg,
          built,
          beacon,
          beaconMat,
          trailLine,
          trailPositions,
          trailMat,
          pos: new THREE.Vector3(),
          vel: new THREE.Vector3(),
          quat: new THREE.Quaternion(),
          speed: sp.spd,
          baseSpeed: sp.spd,
          turnRate: sp.turn,
          bank: 0,
          hp: sp.hp,
          maxHp: sp.hp,
          alive: true,
          radius: 7.4,
          respawnT: 0,
          fireCD: 0.4 + this.rnd() * 1.4,
          burstLeft: 0,
          targetFighterIdx: -1,
          targetObjIdx: -1,
          retargetT: this.rnd() * 2,
          flybyCD: 0,
          weavePhase: this.rnd() * Math.PI * 2,
          hitByPlayerT: 0,
          damage: (n: number) => {
            if (!fighter.alive || this.winner) return;
            fighter.hp -= n;
            if (fighter.hp <= 0) {
              this.killFighter(fighter, true);
            }
          },
        };
        this.fighters.push(fighter);
      }
    };

    addSquadron('alliance', allianceSpecs);
    addSquadron('empire', empireSpecs);
  }

  private spawnFighterAtStaging(f: AssaultAIFighter, slotIdx: number): void {
    const sp = this.getFactionSpawn(f.faction);
    const spreadX = ((slotIdx % 6) - 2.5) * 48 + (this.rnd() - 0.5) * 28;
    const spreadY = (Math.floor(slotIdx / 6) - 0.5) * 32 + (this.rnd() - 0.5) * 18;
    const spreadZ = (this.rnd() - 0.5) * 65;

    f.pos.set(sp.x + spreadX, Math.max(this.safeMinY(sp.x + spreadX, sp.z + spreadZ), sp.y + spreadY), sp.z + spreadZ);
    f.quat.setFromAxisAngle(_upAxis, sp.yaw + (this.rnd() - 0.5) * 0.35);
    f.speed = f.baseSpeed;
    f.vel.set(0, 0, 1).applyQuaternion(f.quat).multiplyScalar(f.speed);
    f.hp = f.maxHp;
    f.alive = true;
    f.respawnT = 0;
    f.bank = 0;
    f.hitByPlayerT = 0;
    f.targetFighterIdx = -1;
    f.targetObjIdx = -1;
    f.retargetT = 0.2 + this.rnd() * 1.2;
    f.group.visible = true;
    f.trailLine.visible = true;

    // Color beacon crimson for enemies, cyan for allies relative to player faction
    const isAlly = f.faction === this.playerFaction;
    f.beaconMat.color.setHex(isAlly ? 0x48e0ff : 0xff3838);
    f.trailMat.color.setHex(isAlly ? 0x62dcff : 0xff6b52);

    // Reset contrail buffer to spawn point
    for (let k = 0; k < TRAIL_LEN; k++) {
      f.trailPositions[k * 3] = f.pos.x;
      f.trailPositions[k * 3 + 1] = f.pos.y;
      f.trailPositions[k * 3 + 2] = f.pos.z;
    }
    (f.trailLine.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    f.group.position.copy(f.pos);
    f.group.quaternion.copy(f.quat);
  }

  private spawnAllFighters(): void {
    let aIdx = 0;
    let eIdx = 0;
    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (f.faction === 'alliance') this.spawnFighterAtStaging(f, aIdx++);
      else this.spawnFighterAtStaging(f, eIdx++);
    }
  }

  private safeMinY(x: number, z: number): number {
    if (this.mapId === 'coruscant') return -120;
    if (this.mapId === 'kamino') return 26;
    if (this.mapId === 'scarif') return Math.max(24, scarifHeightAt(x, z) + 28);
    return hothHeightAt(x, z) + 34;
  }

  private countAliveFighters(faction: AssaultFaction): number {
    let n = 0;
    for (let i = 0; i < this.fighters.length; i++) {
      if (this.fighters[i].alive && this.fighters[i].faction === faction) n++;
    }
    return n;
  }

  private killFighter(f: AssaultAIFighter, byPlayer: boolean): void {
    if (!f.alive) return;
    f.alive = false;
    f.hp = 0;
    f.respawnT = 5.0;
    f.group.visible = false;
    f.trailLine.visible = false;

    this.game.fx.explosion(f.pos, 1.4);
    this.game.fx.flash(f.pos, 0xffaa44, 10, 0.28);
    this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(1.0, f.pos) : this.game.audio.explosion(f.pos);

    const creditPlayer = byPlayer || f.hitByPlayerT > 0;
    const isEnemy = f.faction !== this.playerFaction;

    if (creditPlayer && isEnemy) {
      this.playerKills++;
      this.deductTicket(f.faction, 1);
      const facName = f.faction === 'empire' ? 'Empire' : 'Alliance';
      this.game.hud?.toast(`${f.name} destroyed (-1 ${facName})`, '#ffd84f');
      this.game.input?.rumble(140, 0.35, 0.52);
    } else if (!creditPlayer) {
      // Gentle AI-vs-AI attrition: never steals the final 3 tickets so the player decides the battle!
      if (this.getTickets(f.faction) > 3 && this.aiKillCooldown <= 0) {
        this.deductTicket(f.faction, 1);
        this.aiKillCooldown = 3.2;
      }
    }

    this.checkVictory();
  }

  private damageFighterFromAI(f: AssaultAIFighter, dmg: number): void {
    if (!f.alive || this.winner) return;
    // Pace AI-vs-AI lethality so dogfights feel lively without emptying tickets automatically
    if (this.getTickets(f.faction) <= 3 && f.hp - dmg <= 12) return;
    f.hp -= dmg;
    if (f.hp <= 0) {
      this.killFighter(f, false);
    }
  }

  private updateFighters(dt: number): void {
    this.aiKillCooldown = Math.max(0, this.aiKillCooldown - dt);
    const playerShip = this.game.activeShip;
    const playerAlive = !!(playerShip && playerShip.state === 'flying');
    const objs = this.mapObjectives[this.mapId] ?? [];

    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];

      // Handle dead fighter respawn only while team still has tickets & active count < remaining tickets
      if (!f.alive) {
        if (!this.winner && this.getTickets(f.faction) > 0) {
          f.respawnT -= dt;
          if (f.respawnT <= 0) {
            const aliveTeam = this.countAliveFighters(f.faction);
            if (aliveTeam < this.getTickets(f.faction)) {
              this.spawnFighterAtStaging(f, i);
            } else {
              f.respawnT = 1.5;
            }
          }
        }
        continue;
      }

      f.hitByPlayerT = Math.max(0, f.hitByPlayerT - dt);
      f.flybyCD = Math.max(0, f.flybyCD - dt);
      f.weavePhase += dt * 1.9;
      f.retargetT -= dt;

      // Pick dogfight target or objective target
      if (f.retargetT <= 0) {
        f.retargetT = 2.4 + this.rnd() * 2.2;
        const oppFaction: AssaultFaction = f.faction === 'alliance' ? 'empire' : 'alliance';

        // Bombers prioritize alive opposing map objectives
        f.targetObjIdx = -1;
        f.targetFighterIdx = -1;
        if (f.role === 'bomber' || this.rnd() < 0.25) {
          let bestObj = -1;
          let bestD = Infinity;
          for (let k = 0; k < objs.length; k++) {
            const o = objs[k];
            if (!o.alive || o.faction !== oppFaction) continue;
            const d = f.pos.distanceToSquared(o.pos);
            if (d < bestD) { bestD = d; bestObj = k; }
          }
          f.targetObjIdx = bestObj;
        }
        if (f.targetObjIdx < 0) {
          let bestF = -1;
          let bestD = Infinity;
          for (let k = 0; k < this.fighters.length; k++) {
            const other = this.fighters[k];
            if (!other.alive || other.faction !== oppFaction) continue;
            const d = f.pos.distanceToSquared(other.pos);
            if (d < bestD && this.rnd() < 0.72) { bestD = d; bestF = k; }
          }
          f.targetFighterIdx = bestF;
        }
      }

      // Compute desired target point
      let chasePlayer = false;
      if (
        playerAlive &&
        f.faction !== this.playerFaction &&
        f.role === 'fighter' &&
        (i % 4 === 0) &&
        f.pos.distanceToSquared(playerShip!.pos) < 620 * 620
      ) {
        chasePlayer = true;
        _v1.copy(playerShip!.pos);
      } else if (f.targetObjIdx >= 0 && objs[f.targetObjIdx]?.alive) {
        const o = objs[f.targetObjIdx];
        // Strafe run with weave offset above objective
        _v1.copy(o.pos);
        if (f.pos.distanceToSquared(o.pos) < 130 * 130) {
          _v1.x += Math.cos(f.weavePhase) * 260;
          _v1.y += 95;
          _v1.z += Math.sin(f.weavePhase) * 260;
        }
      } else if (f.targetFighterIdx >= 0 && this.fighters[f.targetFighterIdx]?.alive) {
        const tf = this.fighters[f.targetFighterIdx];
        _v1.copy(tf.pos).addScaledVector(tf.vel, 0.35);
      } else {
        // Orbit around center battlefield
        _v1.set(
          Math.cos(f.weavePhase * 0.45 + i) * 320,
          120 + Math.sin(f.weavePhase * 0.6) * 55,
          Math.sin(f.weavePhase * 0.45 + i) * 320,
        );
      }

      // Desired steering direction + boids separation + terrain/boundary avoidance
      _v2.copy(_v1).sub(f.pos);
      const distToTarget = _v2.length();
      if (distToTarget > 1e-3) _v2.divideScalar(distToTarget);
      else _v2.set(0, 0, 1);

      // Gentle lateral weave so dogfights curve cinematically
      _v2.x += Math.cos(f.weavePhase) * 0.16;
      _v2.y += Math.sin(f.weavePhase * 0.8) * 0.1;

      // Boids separation from nearby fighters
      for (let k = 0; k < this.fighters.length; k++) {
        if (k === i || !this.fighters[k].alive) continue;
        _v3.copy(f.pos).sub(this.fighters[k].pos);
        const dSq = _v3.lengthSq();
        if (dSq > 1e-3 && dSq < 34 * 34) {
          const inv = 1 / Math.sqrt(dSq);
          _v2.addScaledVector(_v3, inv * (1 - dSq / (34 * 34)) * 1.45);
        }
      }

      // Arena boundary pull-back (radius 950 m)
      const radSq = f.pos.x * f.pos.x + f.pos.z * f.pos.z;
      if (radSq > 860 * 860) {
        const pull = clamp((Math.sqrt(radSq) - 860) / 140, 0, 1.8);
        _v3.set(-f.pos.x, 120 - f.pos.y, -f.pos.z).normalize();
        _v2.addScaledVector(_v3, pull * 2.2);
      }

      // Terrain / Ocean / Capital hull floor avoidance
      const minY = this.safeMinY(f.pos.x, f.pos.z);
      if (f.pos.y < minY + 38) {
        const lift = clamp((minY + 38 - f.pos.y) / 38, 0, 2.0);
        _v2.y += lift * 1.8;
      }
      const maxY = this.mapId === 'coruscant' ? 420 : 380;
      if (f.pos.y > maxY) {
        _v2.y -= clamp((f.pos.y - maxY) / 80, 0, 1.4);
      }

      // Capital hull collider avoidance
      const colPush = this.shipCollision(f.pos, 18);
      if (colPush) {
        _v2.addScaledVector(colPush.normalize(), 2.4);
      }

      _v2.normalize();

      // Current forward & smooth quaternion turn with banking
      _v3.set(0, 0, 1).applyQuaternion(f.quat);
      _v4.set(-1, 0, 0).applyQuaternion(f.quat); // right
      const turnDot = _v4.dot(_v2);
      const wantBank = clamp(turnDot * 1.35, -1.05, 1.05);
      f.bank = lerp(f.bank, wantBank, Math.min(1, dt * 4.5));

      _m4.lookAt(_v5.set(0, 0, 0), _v6.copy(_v2).negate(), _upAxis);
      _q1.setFromRotationMatrix(_m4);
      _q2.setFromAxisAngle(_fwdAxis, f.bank);
      _q1.multiply(_q2);
      f.quat.slerp(_q1, 1 - Math.exp(-f.turnRate * dt));

      // Advance position
      _v3.set(0, 0, 1).applyQuaternion(f.quat);
      f.vel.copy(_v3).multiplyScalar(f.speed);
      f.pos.addScaledVector(f.vel, dt);
      if (f.pos.y < minY) f.pos.y = minY;

      f.group.position.copy(f.pos);
      f.group.quaternion.copy(f.quat);

      // Update 3D ion contrail ribbon (shift vertices backward, zero allocations)
      const tp = f.trailPositions;
      for (let k = TRAIL_LEN - 1; k > 0; k--) {
        tp[k * 3] = tp[(k - 1) * 3];
        tp[k * 3 + 1] = tp[(k - 1) * 3 + 1];
        tp[k * 3 + 2] = tp[(k - 1) * 3 + 2];
      }
      tp[0] = f.pos.x - _v3.x * 4.2;
      tp[1] = f.pos.y - _v3.y * 4.2;
      tp[2] = f.pos.z - _v3.z * 4.2;
      (f.trailLine.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

      // Trigger Imperial TIE flyby howl when whipping within 38 m of the player at speed!
      if (
        playerAlive &&
        (f.variant === 'tie_interceptor' || f.variant === 'tie_bomber') &&
        f.flybyCD <= 0 &&
        f.speed > 50 &&
        f.pos.distanceToSquared(playerShip!.pos) < 38 * 38
      ) {
        f.flybyCD = 6.0;
        this.extAudio.tieFlyby?.();
      }

      // Fire pooled laser bolts when lined up on target
      f.fireCD -= dt;
      if (f.fireCD <= 0 && distToTarget < 460 && distToTarget > 35) {
        const aimDot = _v3.dot(_v5.copy(_v1).sub(f.pos).divideScalar(distToTarget));
        if (aimDot > 0.93) {
          f.fireCD = chasePlayer ? 0.42 + this.rnd() * 0.35 : 0.28 + this.rnd() * 0.38;
          const bCol = f.faction === 'alliance' ? 0xff4438 : 0x42ff64;
          const bSpd = 460;
          _v5.copy(_v1).sub(f.pos).normalize();
          // Slight inaccuracy so player can dodge cleanly
          _v5.x += (this.rnd() - 0.5) * 0.045;
          _v5.y += (this.rnd() - 0.5) * 0.045;
          _v5.z += (this.rnd() - 0.5) * 0.045;
          _v5.normalize().multiplyScalar(bSpd);

          _v6.copy(f.pos).addScaledVector(_v3, 5.5);
          this.spawnVisualBolt(_v6, _v5, f.faction, false, f.role === 'bomber' ? 14 : 9, bCol, 1.35, 9.5, 1.45);

          if (playerAlive && f.pos.distanceToSquared(playerShip!.pos) < 160 * 160) {
            if (f.faction === 'empire') this.extAudio.tieLaser?.(f.pos);
            else this.extAudio.xwingLaser?.(f.pos);
          }
        }
      }
    }
  }

  // ==========================================================================
  // Pooled Visual AI / Capital Laser Bolts
  // ==========================================================================

  private buildVisualBoltPool(): void {
    const cap = 140;
    for (let i = 0; i < cap; i++) {
      const mat = this.getBoltMat(0xff4438);
      const mesh = new THREE.Mesh(this.boltGeo, mat);
      mesh.visible = false;
      this.boltGroup.add(mesh);
      this.visualBolts.push({
        mesh,
        pos: new THREE.Vector3(),
        prev: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        faction: 'alliance',
        fromCapital: false,
        damage: 9,
        life: 0,
        active: false,
        color: 0xff4438,
      });
    }
  }

  private getBoltMat(color: number): THREE.MeshBasicMaterial {
    return (this.boltMats[color] ??= new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }));
  }

  private spawnVisualBolt(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    faction: AssaultFaction,
    fromCapital: boolean,
    damage: number,
    color: number,
    life: number,
    length: number,
    width: number,
  ): void {
    let slot: AssaultVisualBolt | null = null;
    for (let i = 0; i < this.visualBolts.length; i++) {
      if (!this.visualBolts[i].active) {
        slot = this.visualBolts[i];
        break;
      }
    }
    if (!slot) return;

    slot.active = true;
    slot.pos.copy(pos);
    slot.prev.copy(pos);
    slot.vel.copy(vel);
    slot.faction = faction;
    slot.fromCapital = fromCapital;
    slot.damage = damage;
    slot.life = life;
    slot.color = color;

    slot.mesh.material = this.getBoltMat(color);
    slot.mesh.scale.set(width, width, length);
    slot.mesh.position.copy(pos);
    const spd = vel.length();
    if (spd > 1e-3) {
      slot.mesh.quaternion.setFromUnitVectors(_fwdAxis, _v6.copy(vel).divideScalar(spd));
    }
    slot.mesh.visible = true;
  }

  private resetVisualBolts(): void {
    for (let i = 0; i < this.visualBolts.length; i++) {
      this.visualBolts[i].active = false;
      this.visualBolts[i].mesh.visible = false;
    }
  }

  private updateVisualBolts(dt: number): void {
    const playerShip = this.game.activeShip;
    const playerTargetable = !!(playerShip && playerShip.state === 'flying' && !this.winner);

    for (let i = 0; i < this.visualBolts.length; i++) {
      const b = this.visualBolts[i];
      if (!b.active) continue;

      b.prev.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      b.life -= dt;

      if (b.life <= 0) {
        if (b.fromCapital) {
          this.game.fx.flash(b.pos, b.color, 6.2, 0.18);
          this.game.fx.burst(b.pos, b.color, 8, 14, { life: 0.32, gravity: 0, drag: 1.8 });
        }
        b.active = false;
        b.mesh.visible = false;
        continue;
      }

      if (!b.fromCapital) {
        // Check hit on player ship
        if (playerTargetable && b.faction !== this.playerFaction) {
          if (distPointSeg3(playerShip!.pos, b.prev, b.pos).d <= 4.4) {
            playerShip!.damage(7);
            this.game.fx.burst(b.pos, b.color, 10, 10, { life: 0.25, gravity: 0 });
            b.active = false;
            b.mesh.visible = false;
            continue;
          }
        }

        // Check hit on opposing AI fighters
        let hit = false;
        for (let k = 0; k < this.fighters.length; k++) {
          const f = this.fighters[k];
          if (!f.alive || f.faction === b.faction) continue;
          if (distPointSeg3(f.pos, b.prev, b.pos).d <= 6.2) {
            this.damageFighterFromAI(f, b.damage * 0.42);
            this.game.fx.burst(b.pos, b.color, 6, 8, { life: 0.22, gravity: 0 });
            hit = true;
            break;
          }
        }
        if (hit) {
          b.active = false;
          b.mesh.visible = false;
          continue;
        }

        // Splash on Kamino waves / Scarif lagoon / Hoth snow
        if (this.mapId === 'kamino') {
          const wh = kaminoWaveHeight(b.pos.x, b.pos.z, this.elapsed);
          if (b.pos.y <= wh) {
            this.game.fx.burst(b.pos, 0xcdf0ff, 8, 10, { life: 0.36, gravity: 12, up: 7 });
            b.active = false;
            b.mesh.visible = false;
            continue;
          }
        } else if (this.mapId === 'scarif' && b.pos.y <= Math.max(0, scarifHeightAt(b.pos.x, b.pos.z))) {
          this.game.fx.burst(b.pos, 0x9ef8f0, 8, 9, { life: 0.34, gravity: 11, up: 6 });
          b.active = false;
          b.mesh.visible = false;
          continue;
        } else if (this.mapId === 'hoth' && b.pos.y <= hothHeightAt(b.pos.x, b.pos.z)) {
          this.game.fx.burst(b.pos, 0xeef8ff, 7, 8, { life: 0.34, gravity: 10, up: 5 });
          b.active = false;
          b.mesh.visible = false;
          continue;
        }
      }

      b.mesh.position.copy(b.pos);
    }
  }

  private updateObjectivesFX(dt: number): void {
    const objs = this.mapObjectives[this.mapId] ?? [];
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (!o.alive) {
        // Rising embers & dark smoke from destroyed objectives
        o.smokeAcc += dt;
        if (o.smokeAcc >= 0.22) {
          o.smokeAcc = 0;
          this.game.fx.burst(o.pos, 0xff7a28, 3, 7, { life: 0.7, gravity: -3, drag: 1.2 });
          this.game.fx.burst(o.pos, 0x363a42, 4, 5, { life: 1.2, gravity: -5, drag: 0.9 });
        }
      }
    }
  }
}
