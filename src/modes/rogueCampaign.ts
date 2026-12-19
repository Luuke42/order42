import * as THREE from 'three';
import type { Game } from '../game';
import type { Bolt } from '../fx/bolts';
import { clamp, damp, distPointSeg3, mulberry32 } from '../core/math';
import { PAD } from '../core/input';
import { buildRogueLiteFighterMesh } from '../entities/shipMeshes';
import { buildFotgFighterMesh, preloadFotgForMap } from '../entities/fotgModels';
import {
  buildOgFighterMesh,
  cloneOgModel,
  isOgShipVariant,
  loadOgModel,
  OG_VARIANT_TO_KEY,
  type OgModelKey,
  preloadOgModels,
} from '../entities/openGalaxyModels';
import { type FotgModelKey } from '../entities/fotgModels';
import {
  createLowOrbitBackdrop,
  createTexturedPlanet,
  type TexturedPlanetHandle,
} from '../fx/celestialBodies';
import {
  getTerrainPhotoUniform,
  preloadTerrainPhotoTextures,
  type TerrainPhotoKey,
} from '../world/terrainTextures';
import { applyPbrSurface } from '../world/pbrMaterials';
import {
  getRogueMissionSpec,
  type RogueMedal,
  type RogueMissionId,
  type RogueMissionSpec,
  saveRogueMedal,
} from '../data/rogueMissions';
import type { Ship, ShipVariant } from '../vehicles/ship';
import type { SpaceRadarContact, SpaceTarget } from '../world/space';

export interface RogueObjective {
  stage: number;
  totalStages: number;
  title: string;
  detail: string;
  waypoint: THREE.Vector3 | null;
  completed: boolean;
  failed: boolean;
  medal: RogueMedal | null;
  extractionActive: boolean;
  objectivesDestroyed: number;
  kills: number;
  deaths: number;
  elapsed: number;
  missionTitle: string;
  planetName: string;
}

interface RogueTargetEntity {
  id: string;
  name: string;
  kind: OgModelKey;
  stage: number;
  group: THREE.Group;
  pos: THREE.Vector3;
  spawnPos: THREE.Vector3;
  vel: THREE.Vector3;
  hp: number;
  maxHp: number;
  scale: number;
  radius: number;
  alive: boolean;
  requiresIon: boolean;
  ionProgress: number;
  armedTurrets: number;
  fireCD: number;
  moveSpeed: number;
  patrolRadius: number;
  phase: number;
  shieldMesh: THREE.Mesh | null;
  target: SpaceTarget;
}

interface RogueFighter {
  name: string;
  variant: ShipVariant;
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  hp: number;
  maxHp: number;
  radius: number;
  alive: boolean;
  fireCD: number;
  phase: number;
  ionDisabledT: number;
  ionFxAcc: number;
  target: SpaceTarget;
}

interface RogueWingman {
  name: string;
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  offset: THREE.Vector3;
  fireCD: number;
}

interface RogueGate {
  index: number;
  pos: THREE.Vector3;
  mesh: THREE.Mesh;
  cleared: boolean;
}

interface RogueBolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  damage: number;
  fromAlly: boolean;
}

const START_Z = 920;
const EXTRACT_POS = new THREE.Vector3(0, 220, -2450);
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _tmpBox = new THREE.Box3();
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();

const GROUND_ANCHOR_KINDS = new Set<OgModelKey>([
  'atat_barge',
  'turret_2',
  'turret_4',
  'turret_8',
  'turret_2big',
  'imp_shield_gen',
]);

const SCENERY_GROUND_KINDS = new Set<OgModelKey>([
  'container_a',
  'container_i',
  'asteroid_large',
  'asteroid_mega',
]);

interface RogueBiomeDef {
  isOrbital: boolean;
  isOcean: boolean;
  isCloudDeck: boolean;
  waterLevel: number;
  skyZenith: number;
  skyMid: number;
  skyHorizon: number;
  cloudTint: number;
  sunColor: number;
  sunDir: [number, number, number];
  sunIntensityPc: number;
  sunIntensityMob: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fogColor: number;
  fogDensity: number;
  bgColor: number;
  twinSuns: boolean;
  primaryTex: TerrainPhotoKey;
  cliffTex: TerrainPhotoKey;
  lowTint: number;
  midTint: number;
  cliffTint: number;
  creviceTint: number;
  padTint: number;
  waterColor: number;
  waterDeep: number;
  cloudOpacity: number;
}

const ROGUE_BIOMES: Record<RogueMissionId, RogueBiomeDef> = {
  rs_mos_eisley: {
    isOrbital: false,
    isOcean: false,
    isCloudDeck: false,
    waterLevel: -9999,
    skyZenith: 0x3b6ca3,
    skyMid: 0xb8a384,
    skyHorizon: 0xf0c994,
    cloudTint: 0xfff0d4,
    sunColor: 0xffe4b8,
    sunDir: [0.46, 0.42, -0.78],
    sunIntensityPc: 2.55,
    sunIntensityMob: 2.15,
    hemiSky: 0xdcc098,
    hemiGround: 0x704824,
    hemiIntensity: 0.92,
    fogColor: 0xe6be8a,
    fogDensity: 0.00032,
    bgColor: 0xe6be8a,
    twinSuns: true,
    primaryTex: 'tatooine_sand',
    cliffTex: 'tatooine_sandstone',
    lowTint: 0xd9a76a,
    midTint: 0xc28a4f,
    cliffTint: 0x9b5d34,
    creviceTint: 0x522e19,
    padTint: 0x8e7c64,
    waterColor: 0x0,
    waterDeep: 0x0,
    cloudOpacity: 0.24,
  },
  rs_beggars_canyon: {
    isOrbital: false,
    isOcean: false,
    isCloudDeck: false,
    waterLevel: -9999,
    skyZenith: 0x2f5a8c,
    skyMid: 0xb98d6c,
    skyHorizon: 0xebb278,
    cloudTint: 0xffe5c2,
    sunColor: 0xffdcae,
    sunDir: [0.54, 0.48, -0.68],
    sunIntensityPc: 2.65,
    sunIntensityMob: 2.2,
    hemiSky: 0xd8ab7e,
    hemiGround: 0x5c3018,
    hemiIntensity: 0.9,
    fogColor: 0xdd9f6a,
    fogDensity: 0.00036,
    bgColor: 0xdd9f6a,
    twinSuns: true,
    primaryTex: 'tatooine_sand',
    cliffTex: 'tatooine_sandstone',
    lowTint: 0xc8844c,
    midTint: 0xb05e34,
    cliffTint: 0x8a3b20,
    creviceTint: 0x421a0e,
    padTint: 0x6e5440,
    waterColor: 0x0,
    waterDeep: 0x0,
    cloudOpacity: 0.26,
  },
  rs_barkhesh: {
    isOrbital: false,
    isOcean: true,
    isCloudDeck: false,
    waterLevel: -196,
    skyZenith: 0x2d629c,
    skyMid: 0x78a8c9,
    skyHorizon: 0xc8dfdc,
    cloudTint: 0xf4fafc,
    sunColor: 0xfff0d4,
    sunDir: [-0.42, 0.56, -0.71],
    sunIntensityPc: 3.05,
    sunIntensityMob: 2.55,
    hemiSky: 0xaed2ea,
    hemiGround: 0x2e452a,
    hemiIntensity: 1.06,
    fogColor: 0xaec9c8,
    fogDensity: 0.00034,
    bgColor: 0xaec9c8,
    twinSuns: false,
    primaryTex: 'tython_forest',
    cliffTex: 'tython_granite',
    lowTint: 0x3b6335,
    midTint: 0x4c783d,
    cliffTint: 0x5c605a,
    creviceTint: 0x293026,
    padTint: 0x5e6266,
    waterColor: 0x286f78,
    waterDeep: 0x123845,
    cloudOpacity: 0.42,
  },
  rs_gerrard: {
    isOrbital: false,
    isOcean: true,
    isCloudDeck: false,
    waterLevel: -210,
    skyZenith: 0x1f5ca6,
    skyMid: 0x5d9fd6,
    skyHorizon: 0xc2e2f2,
    cloudTint: 0xffffff,
    sunColor: 0xfff5e0,
    sunDir: [0.48, 0.52, -0.71],
    sunIntensityPc: 3.15,
    sunIntensityMob: 2.6,
    hemiSky: 0x9ecff0,
    hemiGround: 0x274c5c,
    hemiIntensity: 1.08,
    fogColor: 0x9bcce8,
    fogDensity: 0.00028,
    bgColor: 0x9bcce8,
    twinSuns: false,
    primaryTex: 'tython_meadow',
    cliffTex: 'tython_granite',
    lowTint: 0x4f7d42,
    midTint: 0x628c4e,
    cliffTint: 0x767c7a,
    creviceTint: 0x373c42,
    padTint: 0xbac0c4,
    waterColor: 0x1b739c,
    waterDeep: 0x0b3554,
    cloudOpacity: 0.36,
  },
  rs_mon_calamari: {
    isOrbital: false,
    isOcean: true,
    isCloudDeck: false,
    waterLevel: -225,
    skyZenith: 0x1a3040,
    skyMid: 0x345569,
    skyHorizon: 0x7092a3,
    cloudTint: 0x9ab3bf,
    sunColor: 0xd9eefa,
    sunDir: [-0.36, 0.44, -0.82],
    sunIntensityPc: 2.65,
    sunIntensityMob: 2.35,
    hemiSky: 0x7da4ba,
    hemiGround: 0x102a38,
    hemiIntensity: 1.12,
    fogColor: 0x5c7d90,
    fogDensity: 0.00038,
    bgColor: 0x5c7d90,
    twinSuns: false,
    primaryTex: 'tython_granite',
    cliffTex: 'sullust_basalt',
    lowTint: 0x385866,
    midTint: 0x4f707a,
    cliffTint: 0x2f434f,
    creviceTint: 0x16242d,
    padTint: 0x94aab2,
    waterColor: 0x155270,
    waterDeep: 0x061f30,
    cloudOpacity: 0.68,
  },
  rs_fest: {
    isOrbital: false,
    isOcean: false,
    isCloudDeck: false,
    waterLevel: -9999,
    skyZenith: 0x2f4f73,
    skyMid: 0x6f94b5,
    skyHorizon: 0xcfe2f2,
    cloudTint: 0xf4f9ff,
    sunColor: 0xf0f6ff,
    sunDir: [-0.52, 0.46, -0.72],
    sunIntensityPc: 3.1,
    sunIntensityMob: 2.65,
    hemiSky: 0xb6d6f0,
    hemiGround: 0x495f75,
    hemiIntensity: 1.12,
    fogColor: 0xbcd4ea,
    fogDensity: 0.00032,
    bgColor: 0xbcd4ea,
    twinSuns: false,
    primaryTex: 'hoth_snow',
    cliffTex: 'tython_granite',
    lowTint: 0xdcebf7,
    midTint: 0xc8dcee,
    cliffTint: 0x5c6876,
    creviceTint: 0x2b3644,
    padTint: 0x424a54,
    waterColor: 0x0,
    waterDeep: 0x0,
    cloudOpacity: 0.46,
  },
  rs_chandril: {
    isOrbital: false,
    isOcean: true,
    isCloudDeck: false,
    waterLevel: -212,
    skyZenith: 0x2467b0,
    skyMid: 0x70b2de,
    skyHorizon: 0xd8eff5,
    cloudTint: 0xffffff,
    sunColor: 0xfff4da,
    sunDir: [0.42, 0.58, -0.70],
    sunIntensityPc: 3.15,
    sunIntensityMob: 2.6,
    hemiSky: 0xaadbf5,
    hemiGround: 0x355c3e,
    hemiIntensity: 1.06,
    fogColor: 0xb3dce8,
    fogDensity: 0.00026,
    bgColor: 0xb3dce8,
    twinSuns: false,
    primaryTex: 'tython_meadow',
    cliffTex: 'tython_granite',
    lowTint: 0x4b8744,
    midTint: 0x67a356,
    cliffTint: 0x868c82,
    creviceTint: 0x3d483e,
    padTint: 0xc8d0d0,
    waterColor: 0x1e839e,
    waterDeep: 0x0c425c,
    cloudOpacity: 0.34,
  },
  rs_taloraan: {
    isOrbital: false,
    isOcean: false,
    isCloudDeck: true,
    waterLevel: -320,
    skyZenith: 0x4b3f66,
    skyMid: 0xc97b4c,
    skyHorizon: 0xf7bf78,
    cloudTint: 0xffe0aa,
    sunColor: 0xffd088,
    sunDir: [-0.66, 0.24, -0.71],
    sunIntensityPc: 3.35,
    sunIntensityMob: 2.8,
    hemiSky: 0xf2b07a,
    hemiGround: 0x6e3a20,
    hemiIntensity: 1.08,
    fogColor: 0xe8a464,
    fogDensity: 0.00038,
    bgColor: 0xe8a464,
    twinSuns: false,
    primaryTex: 'tatooine_sand',
    cliffTex: 'tatooine_sandstone',
    lowTint: 0xe8a85e,
    midTint: 0xf2bc74,
    cliffTint: 0xc47d42,
    creviceTint: 0x7d4422,
    padTint: 0x686e75,
    waterColor: 0xd98a42,
    waterDeep: 0x8c471e,
    cloudOpacity: 0.52,
  },
  rs_thyferra: {
    isOrbital: false,
    isOcean: false,
    isCloudDeck: false,
    waterLevel: -9999,
    skyZenith: 0x26595a,
    skyMid: 0x68a38c,
    skyHorizon: 0xcde3b6,
    cloudTint: 0xf0f7e6,
    sunColor: 0xffecc2,
    sunDir: [0.38, 0.54, -0.75],
    sunIntensityPc: 3.05,
    sunIntensityMob: 2.55,
    hemiSky: 0x99d1b2,
    hemiGround: 0x254224,
    hemiIntensity: 1.08,
    fogColor: 0x9cc7a6,
    fogDensity: 0.00036,
    bgColor: 0x9cc7a6,
    twinSuns: false,
    primaryTex: 'tython_forest',
    cliffTex: 'tython_granite',
    lowTint: 0x285a2e,
    midTint: 0x3b7838,
    cliffTint: 0x616358,
    creviceTint: 0x1e2e1d,
    padTint: 0x7a8b8c,
    waterColor: 0x0,
    waterDeep: 0x0,
    cloudOpacity: 0.44,
  },
  rs_jade_moon: {
    isOrbital: true,
    isOcean: false,
    isCloudDeck: false,
    waterLevel: -9999,
    skyZenith: 0x060b10,
    skyMid: 0x0b1a1c,
    skyHorizon: 0x102826,
    cloudTint: 0x0,
    sunColor: 0xdfffe8,
    sunDir: [-0.48, 0.42, -0.76],
    sunIntensityPc: 3.1,
    sunIntensityMob: 2.6,
    hemiSky: 0x4e7c6d,
    hemiGround: 0x10181d,
    hemiIntensity: 0.85,
    fogColor: 0x081214,
    fogDensity: 0.00003,
    bgColor: 0x050a0d,
    twinSuns: false,
    primaryTex: 'tython_granite',
    cliffTex: 'sullust_basalt',
    lowTint: 0x0,
    midTint: 0x0,
    cliffTint: 0x0,
    creviceTint: 0x0,
    padTint: 0x0,
    waterColor: 0x0,
    waterDeep: 0x0,
    cloudOpacity: 0,
  },
  rs_imperial_construction: {
    isOrbital: true,
    isOcean: false,
    isCloudDeck: false,
    waterLevel: -9999,
    skyZenith: 0x05080f,
    skyMid: 0x0d1522,
    skyHorizon: 0x182233,
    cloudTint: 0x0,
    sunColor: 0xe6f0ff,
    sunDir: [-0.52, 0.38, -0.76],
    sunIntensityPc: 3.25,
    sunIntensityMob: 2.7,
    hemiSky: 0x5c7394,
    hemiGround: 0x11151d,
    hemiIntensity: 0.88,
    fogColor: 0x090e18,
    fogDensity: 0.00003,
    bgColor: 0x05080e,
    twinSuns: false,
    primaryTex: 'tython_granite',
    cliffTex: 'sullust_basalt',
    lowTint: 0x0,
    midTint: 0x0,
    cliffTint: 0x0,
    creviceTint: 0x0,
    padTint: 0x0,
    waterColor: 0x0,
    waterDeep: 0x0,
    cloudOpacity: 0,
  },
  rs_kessel: {
    isOrbital: true,
    isOcean: false,
    isCloudDeck: false,
    waterLevel: -9999,
    skyZenith: 0x12060a,
    skyMid: 0x260d0e,
    skyHorizon: 0x421812,
    cloudTint: 0x0,
    sunColor: 0xffc694,
    sunDir: [0.56, 0.34, -0.75],
    sunIntensityPc: 3.2,
    sunIntensityMob: 2.65,
    hemiSky: 0x7d4b3c,
    hemiGround: 0x1c0d0c,
    hemiIntensity: 0.85,
    fogColor: 0x1d0a0a,
    fogDensity: 0.00004,
    bgColor: 0x120608,
    twinSuns: false,
    primaryTex: 'sullust_basalt',
    cliffTex: 'sullust_basalt',
    lowTint: 0x0,
    midTint: 0x0,
    cliffTint: 0x0,
    creviceTint: 0x0,
    padTint: 0x0,
    waterColor: 0x0,
    waterDeep: 0x0,
    cloudOpacity: 0,
  },
};

const ROGUE_GLSL_NOISE = `
  float rgHash2(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 37.89);
    return fract(p.x * p.y);
  }
  float rgNoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(rgHash2(i), rgHash2(i + vec2(1.0, 0.0)), f.x),
      mix(rgHash2(i + vec2(0.0, 1.0)), rgHash2(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float rgFbm2(vec2 p) {
    mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * rgNoise2(p);
      p = m * p * 2.02;
      a *= 0.5;
    }
    return v;
  }
`;

function hexToVec3Literal(hex: number): string {
  const c = new THREE.Color(hex);
  return `vec3(${c.r.toFixed(3)}, ${c.g.toFixed(3)}, ${c.b.toFixed(3)})`;
}

function fastHash2(x: number, z: number): number {
  const n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = fastHash2(ix, iz);
  const b = fastHash2(ix + 1, iz);
  const c = fastHash2(ix, iz + 1);
  const d = fastHash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a + (a - b - c + d) * ux) * uz;
}

function fbm2(x: number, z: number): number {
  return (
    valueNoise2(x, z) * 0.5 +
    valueNoise2(x * 2.07 + 13.1, z * 2.03 - 7.7) * 0.28 +
    valueNoise2(x * 4.11 - 5.3, z * 4.17 + 9.2) * 0.14 +
    valueNoise2(x * 8.23 + 2.9, z * 8.19 + 4.4) * 0.08
  );
}

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(0.0001, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function sampleCanyonCenterX(z: number, gates: readonly [number, number, number][]): number {
  if (gates.length === 0) return 0;
  if (z >= gates[0][2]) return gates[0][0];
  const last = gates[gates.length - 1];
  if (z <= last[2]) return last[0];
  for (let i = 0; i < gates.length - 1; i++) {
    const a = gates[i];
    const b = gates[i + 1];
    if (z <= a[2] && z >= b[2]) {
      const t = (a[2] - z) / Math.max(1, a[2] - b[2]);
      const st = t * t * (3 - 2 * t);
      return a[0] + (b[0] - a[0]) * st;
    }
  }
  return 0;
}

interface PendingOgMount {
  holder: THREE.Group;
  key: OgModelKey;
  scaleDim: number;
  fallback: THREE.Object3D;
  anchorToSurface: boolean;
}

interface PendingEnemyModel {
  holder: THREE.Group;
  variant: ShipVariant;
}

export class RogueCampaignMode {
  active = false;
  completed = false;
  failed = false;
  awaitingShipSelect = false;
  missionId: RogueMissionId = 'rs_mos_eisley';
  playerVariant: ShipVariant = 'starfighter';
  group = new THREE.Group();
  medal: RogueMedal | null = null;
  kills = 0;
  deaths = 0;
  elapsed = 0;
  objectivesDestroyed = 0;

  private spec: RogueMissionSpec = getRogueMissionSpec('rs_mos_eisley');
  private targets: RogueTargetEntity[] = [];
  private fighters: RogueFighter[] = [];
  private wingmen: RogueWingman[] = [];
  private gates: RogueGate[] = [];
  private bolts: RogueBolt[] = [];
  private planetHandle: TexturedPlanetHandle | null = null;
  private skyDome: THREE.Mesh | null = null;
  private starPoints: THREE.Points | null = null;
  private skyUniforms: { uTime: { value: number } } | null = null;
  private waterUniforms: { uTime: { value: number } } | null = null;
  private cloudDeckMeshes: THREE.Mesh[] = [];
  private pendingOgMounts: PendingOgMount[] = [];
  private pendingEnemyModels: PendingEnemyModel[] = [];
  private disposables: { dispose: () => void }[] = [];
  private repairBayPos = new THREE.Vector3(280, 50, 760);
  private forwardRepairBayPos: THREE.Vector3 | null = null;
  private repairRingMesh: THREE.Mesh | null = null;
  private forwardRepairRingMesh: THREE.Mesh | null = null;
  private extractRingMesh: THREE.Mesh | null = null;
  private extractPos = EXTRACT_POS.clone();
  private repairHudCD = 0;
  private repairFxCD = 0;
  private ionHintCD = 0;
  private shieldHintCD = 0;
  private stage = 0;
  private spawnedWaves = new Set<number>();
  private phase: 'intro' | 'combat' | 'extract' = 'intro';
  private introT = 0;
  private extractT = 0;
  private respawnTimer = 0;
  private aliveBuildToken = 0;
  private ownedFallbackShips: Partial<Record<ShipVariant, Ship>> = {};

  private readonly enemyBoltGeo = new THREE.BoxGeometry(0.32, 0.32, 3.8);
  private readonly allyBoltGeo = new THREE.BoxGeometry(0.28, 0.28, 3.4);
  private readonly enemyBoltMat = new THREE.MeshBasicMaterial({ color: 0x4dff6e });
  private readonly allyBoltMat = new THREE.MeshBasicMaterial({ color: 0xff463a });

  constructor(private game: Game) {
    this.group.name = 'rogue-campaign-mode';
    this.group.visible = false;
    this.game.scene.add(this.group);
  }

  async ensureAssetsReady(missionId?: RogueMissionId): Promise<void> {
    const id = missionId ?? this.missionId;
    const spec = getRogueMissionSpec(id);
    const ogKeys = new Set<OgModelKey>([spec.repairShipKind, 'spacebeacon', 'pelta_phoenix']);
    if (isOgShipVariant(this.playerVariant)) ogKeys.add(OG_VARIANT_TO_KEY[this.playerVariant]);
    for (const t of spec.targets) ogKeys.add(t.kind);
    for (const s of spec.scenery) ogKeys.add(s.kind);
    const fotgKeys = new Set<FotgModelKey>(['starfighter']);
    if (!isOgShipVariant(this.playerVariant)) fotgKeys.add(this.playerVariant as FotgModelKey);
    for (const w of spec.waves) {
      if (isOgShipVariant(w.variant)) ogKeys.add(OG_VARIANT_TO_KEY[w.variant]);
      else fotgKeys.add(w.variant as FotgModelKey);
    }
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;
    const ultraLow = this.game.isUltraLowGraphics;
    await Promise.all([
      preloadOgModels([...ogKeys], mob),
      preloadFotgForMap('rogue', mob, [...fotgKeys]),
      preloadTerrainPhotoTextures(undefined, mob, ultraLow),
    ]);
    this.ensurePendingModelsAttached();
  }

  private ensurePendingModelsAttached(): void {
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;
    for (let i = this.pendingOgMounts.length - 1; i >= 0; i--) {
      const m = this.pendingOgMounts[i];
      if (!m.holder.parent) {
        this.pendingOgMounts.splice(i, 1);
        continue;
      }
      const cloned = cloneOgModel(m.key, m.scaleDim);
      if (!cloned) continue;
      if (m.anchorToSurface) {
        cloned.updateMatrixWorld(true);
        _tmpBox.setFromObject(cloned);
        if (Number.isFinite(_tmpBox.min.y)) cloned.position.y -= _tmpBox.min.y;
      }
      m.holder.remove(m.fallback);
      m.holder.add(cloned);
      this.pendingOgMounts.splice(i, 1);
    }
    for (let i = this.pendingEnemyModels.length - 1; i >= 0; i--) {
      const em = this.pendingEnemyModels[i];
      if (!em.holder.parent) {
        this.pendingEnemyModels.splice(i, 1);
        continue;
      }
      if (!isOgShipVariant(em.variant)) {
        this.pendingEnemyModels.splice(i, 1);
        continue;
      }
      const key = OG_VARIANT_TO_KEY[em.variant];
      if (!cloneOgModel(key)) continue;
      const up = buildOgFighterMesh(em.variant, mob);
      if (!up) continue;
      for (const fl of up.muzzleFlashes) fl.visible = false;
      while (em.holder.children.length > 0) em.holder.remove(em.holder.children[0]);
      for (const ch of [...up.model.children]) em.holder.add(ch);
      this.pendingEnemyModels.splice(i, 1);
    }
  }

  private terrainHeightAt(x: number, z: number): number {
    const base = this.spec.groundFloorY;
    if (base <= -800) return base;
    const id = this.spec.id;
    if (id === 'rs_mos_eisley') {
      const distCenter = Math.hypot(x, z + 1000);
      const cityFlat = 1 - smoothstepJS(260, 760, distCenter);
      const dunes = (fbm2(x * 0.0014, z * 0.0014) - 0.35) * 42 + Math.sin(x * 0.0055 + z * 0.0032) * 9;
      const ridgeRing = smoothstepJS(1050, 2200, Math.abs(x)) * (45 + fbm2(x * 0.0022 + 4, z * 0.0022) * 145);
      const backMesa = smoothstepJS(-1900, -2900, z) * (40 + fbm2(x * 0.0019, z * 0.0019 - 3) * 170);
      return base + dunes * (1 - cityFlat * 0.92) + ridgeRing + backMesa;
    }
    if (id === 'rs_beggars_canyon') {
      const gates = this.spec.gatePositions ?? [];
      const cx = sampleCanyonCenterX(z, gates);
      const d = Math.abs(x - cx);
      const wall = smoothstepJS(145, 360, d);
      const mesa = wall * (155 + fbm2(x * 0.0026 + 2.1, z * 0.0021) * 95);
      const floorRip = (1 - wall) * (fbm2(x * 0.0035, z * 0.0022) - 0.5) * 16;
      return base + floorRip + mesa;
    }
    if (id === 'rs_mon_calamari') {
      const n = fbm2(x * 0.0012 + 3.4, z * 0.0012 - 1.9);
      const island = smoothstepJS(0.72, 0.90, n) * 42;
      return base - 16 + island;
    }
    if (id === 'rs_gerrard') {
      const shoreWarp = (fbm2(x * 0.0012 + 1.7, z * 0.0012 - 2.4) - 0.5) * 420;
      const distSide = Math.abs(x + shoreWarp * 0.65);
      const coast = smoothstepJS(420, 1240, distSide);
      const island = coast * (48 + fbm2(x * 0.0018, z * 0.0018 + 5.2) * 155);
      const seaFloor = base - 14;
      return seaFloor + island;
    }
    if (id === 'rs_barkhesh') {
      const river = Math.sin(z * 0.0014) * 180 + (fbm2(x * 0.0011, z * 0.0016 + 3.1) - 0.5) * 210;
      const d = Math.abs(x - river);
      const gorge = smoothstepJS(160, 880, d);
      const hills = gorge * (72 + fbm2(x * 0.0017 - 1.3, z * 0.0017) * 170);
      return base - 8 + hills;
    }
    if (id === 'rs_fest') {
      const valley = smoothstepJS(320, 1480, Math.abs(x));
      const peaks = valley * (110 + Math.pow(fbm2(x * 0.0016 + 7, z * 0.0016 - 4), 1.35) * 230);
      const snowRoll = (fbm2(x * 0.0024, z * 0.0024) - 0.4) * 34;
      return base + snowRoll + peaks;
    }
    if (id === 'rs_chandril') {
      const harbor = smoothstepJS(-240, 560, x);
      const hills = harbor * (40 + fbm2(x * 0.0014 + 2.5, z * 0.0014 + 1.1) * 130);
      const islandW = smoothstepJS(-900, -1650, x) * (50 + fbm2(x * 0.0016, z * 0.0016) * 120);
      return base - 12 + hills + islandW;
    }
    if (id === 'rs_thyferra') {
      const ridge = smoothstepJS(420, 1560, Math.abs(x));
      const n = fbm2(x * 0.0015 - 3.2, z * 0.0015 + 6.1);
      const terrace = Math.floor(n * 4) / 4 * 0.45 + n * 0.55;
      return base + (n - 0.4) * 28 + ridge * (75 + terrace * 165);
    }
    // rs_taloraan cloud floor baseline
    return base + (fbm2(x * 0.0012, z * 0.0012) - 0.5) * 44;
  }

  isCutsceneActive(): boolean {
    return this.active && (this.phase === 'intro' || this.extractT > 0);
  }

  private getShipForVariant(variant: ShipVariant): Ship {
    let target = this.game.ships.find((s) => s.variant === variant);
    if (!target) {
      target = this.ownedFallbackShips[variant];
      if (!target) {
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

  enter(missionId: RogueMissionId, shipVariant?: ShipVariant): void {
    if (this.game.order66?.active) this.game.order66.exit();
    if (this.game.campaign?.active) this.game.campaign.exit();
    if (this.game.assault?.active) this.game.exitStarshipAssault(false);
    if (this.game.nonnah?.active) this.game.nonnah.exit();
    if (this.game.sullust?.active) this.game.sullust.exit();
    if (this.game.corellia?.active) this.game.corellia.exit();
    if (this.game.kile2?.active) this.game.kile2.exit();
    if (this.game.jediStarfighter?.active) this.game.jediStarfighter.exit();
    if (this.game.republicCommando?.active) this.game.republicCommando.exit();
    if (this.game.podrace?.active) this.game.podrace.exit();
    if (this.game.coruscantCity?.active) this.game.coruscantCity.exit();

    this.missionId = missionId;
    this.spec = getRogueMissionSpec(missionId);
    this.playerVariant = shipVariant ?? this.spec.defaultShip;
    this.aliveBuildToken++;

    void this.ensureAssetsReady(missionId);

    this.clearWorld();
    this.active = true;
    this.completed = false;
    this.failed = false;
    this.awaitingShipSelect = false;
    this.medal = null;
    this.kills = 0;
    this.deaths = 0;
    this.elapsed = 0;
    this.objectivesDestroyed = 0;
    this.stage = 0;
    this.spawnedWaves.clear();
    this.phase = 'intro';
    this.introT = 0;
    this.extractT = 0;
    this.respawnTimer = 0;
    this.ionHintCD = 0;
    this.shieldHintCD = 0;
    this.repairHudCD = 0;
    this.group.visible = true;

    this.buildWorld();

    this.game.setIslandVisible(false);
    this.game.phys.suppressIsland = true;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    const floorY = this.spec.groundFloorY;
    this.game.phys.floorOverride = floorY > -800 ? (x, z) => this.terrainHeightAt(x, z) : null;
    if (this.game.space) this.game.space.group.visible = false;
    if (this.game.enemies) {
      for (const f of this.game.enemies.fighters) f.group.visible = false;
    }
    for (const c of this.game.cars) c.group.visible = false;
    for (const hv of this.game.hovers) hv.group.visible = false;

    const playerShip = this.getShipForVariant(this.playerVariant);
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === playerShip;
    }
    this.game.activeShip = playerShip;
    playerShip.occupied = true;
    playerShip.placeFlying(0, 62, START_Z, Math.PI, 98);
    playerShip.sfoilTarget = 1;
    playerShip.sfoilOpen = 1;
    playerShip.applyFoils();

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(playerShip.pos);

    this.game.cam.resetUp();
    this.game.camera.position.set(-18, 68, START_Z - 26);
    this.game.camera.lookAt(0, 62, START_Z);

    this.game.hud.toast(`${this.spec.planetName}: ${this.spec.title}`, this.spec.accent);
  }

  exit(): void {
    if (!this.active) return;
    this.active = false;
    this.awaitingShipSelect = false;
    this.aliveBuildToken++;
    this.clearWorld();
    this.group.visible = false;
    this.game.phys.suppressIsland = false;
    this.game.phys.floorOverride = null;
    const world = this.game.world;
    if (world?.sun) {
      world.sun.color.setHex(0xffffff);
      world.sun.intensity = 2.6;
    }
    if (world?.hemi) {
      world.hemi.color.setHex(0xc8dcf0);
      world.hemi.groundColor.setHex(0x4a5a44);
      world.hemi.intensity = 0.85;
    }
    this.game.setSceneFog(0xbcd3e6, 0.00045);
    for (const s of this.game.ships) {
      s.occupied = false;
    }
    this.game.activeShip = null;
    this.game.player.mode = 'foot';
  }

  requestPlayerShipSwitch(): boolean {
    if (!this.active || this.completed || this.failed || this.awaitingShipSelect) return false;
    if (this.game.activeShip) {
      this.game.activeShip.occupied = false;
      this.game.activeShip.group.visible = false;
    }
    this.respawnTimer = 0;
    this.awaitingShipSelect = true;
    if (this.game.onRogueRespawnReady) {
      this.game.onRogueRespawnReady();
    } else {
      this.deployRespawnShip(this.playerVariant);
    }
    return true;
  }

  deployRespawnShip(variant: ShipVariant): void {
    if (!this.active) return;
    this.playerVariant = variant;
    this.awaitingShipSelect = false;
    this.respawnTimer = 0;

    const ship = this.getShipForVariant(variant);
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === ship;
    }

    this.game.activeShip = ship;
    ship.occupied = true;
    const spawnAnchor = this.stage >= 1 && this.forwardRepairBayPos ? this.forwardRepairBayPos : this.repairBayPos;
    const spawnOffsetZ = this.stage >= 1 && this.forwardRepairBayPos ? 60 : -40;
    ship.placeFlying(spawnAnchor.x, spawnAnchor.y + 18, spawnAnchor.z + spawnOffsetZ, Math.PI, 100);
    ship.sfoilTarget = 1;
    ship.sfoilOpen = 1;
    ship.applyFoils();

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(ship.pos);

    this.game.cam.resetUp();
    this.game.hyperspace?.trigger(0.9, 0.65);
  }

  private clearWorld(): void {
    this.targets = [];
    this.fighters = [];
    this.wingmen = [];
    this.gates = [];
    this.bolts = [];
    this.spawnedWaves.clear();
    this.planetHandle = null;
    this.skyDome = null;
    this.starPoints = null;
    this.skyUniforms = null;
    this.waterUniforms = null;
    this.cloudDeckMeshes = [];
    this.pendingOgMounts = [];
    this.pendingEnemyModels = [];
    for (const d of this.disposables) {
      try { d.dispose(); } catch {}
    }
    this.disposables = [];
    this.repairRingMesh = null;
    this.forwardRepairBayPos = null;
    this.forwardRepairRingMesh = null;
    this.extractRingMesh = null;
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
  }

  private mountNormalizedOgModel(
    holder: THREE.Group,
    key: OgModelKey,
    scaleDim: number,
    fallbackColor: number,
    anchorToSurface = false,
  ): void {
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;
    const tok = this.aliveBuildToken;
    const existing = cloneOgModel(key, scaleDim);
    if (existing) {
      if (anchorToSurface) {
        existing.updateMatrixWorld(true);
        _tmpBox.setFromObject(existing);
        if (Number.isFinite(_tmpBox.min.y)) existing.position.y -= _tmpBox.min.y;
      }
      holder.add(existing);
      return;
    }
    const fallbackGeo = new THREE.BoxGeometry(scaleDim * 0.36, scaleDim * 0.22, scaleDim * 0.44);
    const fallbackMat = new THREE.MeshStandardMaterial({
      color: fallbackColor,
      roughness: 0.55,
      metalness: 0.38,
    });
    this.disposables.push(fallbackGeo, fallbackMat);
    const fallback = new THREE.Mesh(fallbackGeo, fallbackMat);
    if (anchorToSurface) fallback.position.y = scaleDim * 0.11;
    holder.add(fallback);
    this.pendingOgMounts.push({ holder, key, scaleDim, fallback, anchorToSurface });
    void loadOgModel(key, mob).then((loaded) => {
      if (!loaded || !this.active || tok !== this.aliveBuildToken || !holder.parent) return;
      this.ensurePendingModelsAttached();
    });
  }

  private applyBiomeAtmosphere(): void {
    const biome = ROGUE_BIOMES[this.spec.id];
    const scene = this.game.scene;
    const world = this.game.world;
    const cam = this.game.camera;
    if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(biome.bgColor);
    else scene.background.setHex(biome.bgColor);
    this.game.setSceneFog(biome.fogColor, biome.fogDensity);
    if (world?.sun) {
      world.sun.color.setHex(biome.sunColor);
      world.sun.intensity = this.game.isQualityGraphics ? biome.sunIntensityPc : biome.sunIntensityMob;
      const sx = biome.sunDir[0];
      const sy = biome.sunDir[1];
      const sz = biome.sunDir[2];
      const cx = cam ? cam.position.x : 0;
      const cy = cam ? cam.position.y : 60;
      const cz = cam ? cam.position.z : 0;
      world.sun.target.position.set(cx, cy, cz);
      world.sun.position.set(cx + sx * 680, cy + sy * 680, cz + sz * 680);
      world.sun.target.updateMatrixWorld();
      world.sun.updateMatrixWorld();
    }
    if (world?.hemi) {
      world.hemi.color.setHex(biome.hemiSky);
      world.hemi.groundColor.setHex(biome.hemiGround);
      world.hemi.intensity = biome.hemiIntensity;
    }
  }

  public isOrbital(): boolean {
    return ROGUE_BIOMES[this.spec.id].isOrbital;
  }

  public syncSkyToCamera(cam: THREE.Camera): void {
    if (this.skyDome) this.skyDome.position.copy(cam.position);
    if (this.starPoints) this.starPoints.position.copy(cam.position);
  }

  private buildAtmosphericSky(biome: RogueBiomeDef): THREE.Mesh {
    this.skyUniforms = { uTime: { value: 0 } };
    const sx = biome.sunDir[0];
    const sy = biome.sunDir[1];
    const sz = biome.sunDir[2];
    // Stay strictly inside mobile ground camera.far (8200m) so the far plane never clips a hole in the sky
    const geo = new THREE.SphereGeometry(5800, 40, 26);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.skyUniforms,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        varying vec3 vDir;
        ${ROGUE_GLSL_NOISE}
        void main() {
          vec3 d = normalize(vDir);
          float y = d.y;
          vec3 zenith = ${hexToVec3Literal(biome.skyZenith)};
          vec3 midCol = ${hexToVec3Literal(biome.skyMid)};
          vec3 horiz  = ${hexToVec3Literal(biome.skyHorizon)};
          vec3 cTint  = ${hexToVec3Literal(biome.cloudTint)};
          vec3 sCol   = ${hexToVec3Literal(biome.sunColor)};
          vec3 col = mix(horiz, midCol, smoothstep(-0.04, 0.24, y));
          col = mix(col, zenith, smoothstep(0.18, 0.78, y));
          vec3 sunDir = normalize(vec3(${sx.toFixed(3)}, ${sy.toFixed(3)}, ${sz.toFixed(3)}));
          float mu = max(dot(d, sunDir), 0.0);
          if (y > -0.02) {
            vec2 uv = d.xz / (max(y, 0.0) + 0.22);
            vec2 drift = vec2(uTime * 0.0035, uTime * 0.0014);
            float n = rgFbm2(uv * 1.55 + vec2(2.3, -1.7) + drift);
            float wisp = smoothstep(0.42, 0.84, n);
            col = mix(col, mix(cTint, sCol, pow(mu, 3.0) * 0.45), wisp * smoothstep(-0.02, 0.28, y) * ${biome.cloudOpacity.toFixed(2)});
          }
          col += sCol * (pow(mu, 14.0) * 0.16 + pow(mu, 180.0) * 0.45);
          col += vec3(1.0, 0.98, 0.92) * smoothstep(0.9965, 0.9990, mu) * 1.15;
          ${biome.twinSuns ? `
          vec3 sun2 = normalize(sunDir + vec3(-0.22, -0.10, 0.05));
          float mu2 = max(dot(d, sun2), 0.0);
          col += vec3(1.0, 0.68, 0.44) * (pow(mu2, 18.0) * 0.14 + pow(mu2, 220.0) * 0.36);
          col += vec3(1.0, 0.86, 0.68) * smoothstep(0.9974, 0.9993, mu2) * 1.05;
          ` : ''}
          if (y < 0.0) {
            col = mix(horiz, horiz * 0.68, clamp(-y * 4.0, 0.0, 1.0));
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.disposables.push(geo, mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -1000;
    return mesh;
  }

  private buildTerrainMesh(biome: RogueBiomeDef, mob: boolean, ultraLow: boolean): THREE.Mesh {
    const segX = ultraLow ? 52 : mob ? 76 : 112;
    const segZ = ultraLow ? 56 : mob ? 82 : 124;
    const geo = new THREE.PlaneGeometry(7800, 8600, segX, segZ);
    geo.rotateX(-Math.PI * 0.5);
    geo.translate(0, 0, -1100);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, this.terrainHeightAt(x, z));
    }
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.03,
    });
    mat.customProgramCacheKey = () => `rogue-terrain-pbr-${this.spec.id}-v1`;
    const baseY = this.spec.groundFloorY;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uLowTex = getTerrainPhotoUniform(biome.primaryTex);
      shader.uniforms.uCliffTex = getTerrainPhotoUniform(biome.cliffTex);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vRgWPos;
          varying vec3 vRgWNorm;`,
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vec4 rwp = modelMatrix * vec4(transformed, 1.0);
          vRgWPos = rwp.xyz;
          vRgWNorm = normalize(mat3(modelMatrix) * objectNormal);`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uLowTex;
          uniform sampler2D uCliffTex;
          varying vec3 vRgWPos;
          varying vec3 vRgWNorm;
          ${ROGUE_GLSL_NOISE}
          vec3 rgTri(sampler2D t, vec3 wp, vec3 wn, float sc) {
            vec3 w = pow(abs(wn), vec3(4.0));
            w /= max(0.0001, w.x + w.y + w.z);
            return texture2D(t, wp.zy * sc).rgb * w.x
                 + texture2D(t, wp.xz * sc).rgb * w.y
                 + texture2D(t, wp.xy * sc).rgb * w.z;
          }`,
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          {
            vec3 wp = vRgWPos;
            vec3 wn = normalize(vRgWNorm);
            float slope = clamp(1.0 - wn.y, 0.0, 1.0);
            float relH = wp.y - (${baseY.toFixed(1)});
            mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
            vec3 pRaw = mix(
              texture2D(uLowTex, wp.xz * 0.036).rgb,
              texture2D(uLowTex, (rot * wp.xz) * 0.0088 + vec2(0.27, 0.41)).rgb,
              0.44
            );
            vec3 cRaw = mix(
              rgTri(uCliffTex, wp, wn, 0.024),
              rgTri(uCliffTex, wp * 0.25 + vec3(6.1, -3.4, 4.7), wn, 0.024),
              0.40
            );
            float pLum = dot(pRaw, vec3(0.3333));
            float cLum = dot(cRaw, vec3(0.3333));
            float nMacro = rgFbm2(wp.xz * 0.0046);
            float nMicro = rgFbm2(wp.xz * 0.048 + vec2(1.7, -2.9));
            float nFine = rgFbm2(wp.xz * 0.14 - vec2(3.1, 4.3));
            float grain = (0.64 + pLum * 0.72) * (0.86 + nMicro * 0.24) * (0.94 + nFine * 0.12);
            vec3 lowC = mix(${hexToVec3Literal(biome.lowTint)}, ${hexToVec3Literal(biome.midTint)}, clamp(nMacro * 1.15, 0.0, 1.0)) * grain;
            float band = sin((relH + nMacro * 38.0) * 0.16);
            vec3 cliffC = mix(${hexToVec3Literal(biome.creviceTint)}, ${hexToVec3Literal(biome.cliffTint)}, smoothstep(-0.75, 0.75, band)) * (0.72 + cLum * 0.58);
            vec3 outC = mix(lowC, cliffC, smoothstep(0.14, 0.42, slope));
            float hPeak = smoothstep(52.0, 155.0, relH) * (1.0 - slope * 0.55);
            outC = mix(outC, ${hexToVec3Literal(biome.midTint)} * (0.74 + cLum * 0.52), hPeak * 0.40);
            ${this.spec.id === 'rs_mos_eisley' ? `
            float pd = length(wp.xz - vec2(0.0, -1000.0));
            float plaza = (1.0 - smoothstep(230.0, 410.0, pd)) * (1.0 - smoothstep(0.12, 0.28, slope));
            outC = mix(outC, ${hexToVec3Literal(biome.padTint)} * (0.65 + pLum * 0.58), plaza * 0.80);
            ` : ''}
            diffuseColor.rgb = outC * (0.84 + nMacro * 0.26);
          }`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          {
            vec3 wp = vRgWPos;
            float dH = (rgFbm2(wp.xz * 0.045) - 0.5) * 0.22 + (rgFbm2(wp.xz * 0.12 + vec2(4.2, -3.1)) - 0.5) * 0.10;
            vec3 surfPos = -vViewPosition;
            vec3 vx = dFdx(surfPos);
            vec3 vy = dFdy(surfPos);
            vec3 r1 = cross(vy, normal);
            vec3 r2 = cross(normal, vx);
            float det = dot(vx, r1);
            if (abs(det) > 1e-6) {
              vec3 grad = sign(det) * (dFdx(dH) * r1 + dFdy(dH) * r2);
              normal = normalize(abs(det) * normal - grad * 0.42);
            }
          }`,
        );
    };
    this.disposables.push(geo, mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    return mesh;
  }

  private buildOceanSurface(biome: RogueBiomeDef, mob: boolean): THREE.Mesh {
    const seg = mob ? 48 : 84;
    const geo = new THREE.PlaneGeometry(11000, 11000, seg, seg);
    geo.rotateX(-Math.PI * 0.5);
    geo.translate(0, biome.waterLevel, -1200);
    this.waterUniforms = { uTime: { value: 0 } };
    const sx = biome.sunDir[0];
    const sy = biome.sunDir[1];
    const sz = biome.sunDir[2];
    const mat = new THREE.ShaderMaterial({
      uniforms: this.waterUniforms,
      transparent: false,
      vertexShader: `
        uniform float uTime;
        varying vec3 vWPos;
        void main() {
          vec3 p = position;
          float wave = sin(p.x * 0.018 + uTime * 1.1) * 1.6 + cos(p.z * 0.024 - uTime * 0.9) * 1.2;
          p.y += wave;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        varying vec3 vWPos;
        ${ROGUE_GLSL_NOISE}
        void main() {
          vec2 p = vWPos.xz;
          float n1 = rgFbm2(p * 0.012 + vec2(uTime * 0.04, -uTime * 0.03));
          float n2 = rgFbm2(p * 0.042 + vec2(-uTime * 0.06, uTime * 0.05));
          float ripple = n1 * 0.6 + n2 * 0.4;
          vec3 nrm = normalize(vec3((n2 - 0.5) * 0.55, 1.0, (n1 - 0.5) * 0.55));
          vec3 vDir = normalize(cameraPosition - vWPos);
          vec3 sDir = normalize(vec3(${sx.toFixed(3)}, ${sy.toFixed(3)}, ${sz.toFixed(3)}));
          float fres = pow(1.0 - max(dot(vDir, nrm), 0.0), 3.4);
          vec3 deepC = ${hexToVec3Literal(biome.waterDeep)};
          vec3 shallowC = ${hexToVec3Literal(biome.waterColor)};
          vec3 skyC = ${hexToVec3Literal(biome.skyHorizon)};
          vec3 col = mix(deepC, shallowC, smoothstep(0.28, 0.78, ripple));
          col = mix(col, skyC, clamp(fres * 0.65, 0.0, 0.65));
          float foam = smoothstep(0.84, 0.98, ripple);
          col = mix(col, vec3(0.84, 0.93, 0.96), foam * 0.22);
          vec3 hVec = normalize(sDir + vDir);
          float spec = pow(max(dot(nrm, hVec), 0.0), 64.0);
          col += ${hexToVec3Literal(biome.sunColor)} * spec * 0.92;
          float dist = length(vWPos - cameraPosition);
          float fogA = 1.0 - exp(-pow(dist * ${biome.fogDensity.toFixed(5)}, 2.0));
          col = mix(col, ${hexToVec3Literal(biome.fogColor)}, clamp(fogA, 0.0, 1.0));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.disposables.push(geo, mat);
    return new THREE.Mesh(geo, mat);
  }

  private buildBiomeLandmarks(biome: RogueBiomeDef, mob: boolean, ultraLow: boolean): void {
    const id = this.spec.id;
    const rnd = mulberry32(7331 + this.spec.chapterNumber * 131);

    if (biome.isOrbital) {
      if (id === 'rs_imperial_construction') {
        const trussMat = applyPbrSurface(
          new THREE.MeshStandardMaterial({ color: 0x626b75, roughness: 0.56, metalness: 0.68 }),
          'imperialSteel',
        );
        const beaconMat = new THREE.MeshBasicMaterial({ color: 0x70c8ff });
        const beamGeo = new THREE.BoxGeometry(22, 16, 480);
        this.disposables.push(trussMat, beaconMat, beamGeo);
        for (const side of [-1, 1]) {
          for (const dy of [-80, 150]) {
            const beam = new THREE.Mesh(beamGeo, trussMat);
            beam.position.set(side * 520, dy, -1200);
            this.group.add(beam);
          }
          const ribGeo = new THREE.BoxGeometry(16, 240, 18);
          this.disposables.push(ribGeo);
          for (let rz = -1420; rz <= -980; rz += 110) {
            const rib = new THREE.Mesh(ribGeo, trussMat);
            rib.position.set(side * 520, 35, rz);
            this.group.add(rib);
            const lamp = new THREE.Mesh(new THREE.BoxGeometry(6, 6, 6), beaconMat);
            lamp.position.set(side * 510, 158, rz);
            this.group.add(lamp);
          }
        }
      } else if (id === 'rs_jade_moon') {
        const ringGeo = new THREE.TorusGeometry(620, 18, 12, 64).rotateX(Math.PI * 0.5);
        const ringMat = applyPbrSurface(
          new THREE.MeshStandardMaterial({ color: 0x5c8078, roughness: 0.52, metalness: 0.62 }),
          'bridgeTruss',
        );
        this.disposables.push(ringGeo, ringMat);
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.set(0, -180, -1350);
        this.group.add(ring);
      } else if (id === 'rs_kessel') {
        const cGlow = document.createElement('canvas');
        cGlow.width = cGlow.height = 128;
        const gctx = cGlow.getContext('2d');
        if (gctx) {
          const rg = gctx.createRadialGradient(64, 64, 6, 64, 64, 64);
          rg.addColorStop(0.0, 'rgba(255,210,120,0.95)');
          rg.addColorStop(0.28, 'rgba(255,95,28,0.58)');
          rg.addColorStop(0.62, 'rgba(180,38,16,0.22)');
          rg.addColorStop(1.0, 'rgba(80,10,6,0.0)');
          gctx.fillStyle = rg;
          gctx.fillRect(0, 0, 128, 128);
        }
        const glowTex = new THREE.CanvasTexture(cGlow);
        glowTex.colorSpace = THREE.SRGBColorSpace;
        const mawSpriteMat = new THREE.SpriteMaterial({
          map: glowTex,
          transparent: true,
          opacity: 0.92,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const mawSprite = new THREE.Sprite(mawSpriteMat);
        mawSprite.scale.set(1600, 1600, 1);
        mawSprite.position.set(-1600, 260, -3400);
        const diskGeo = new THREE.RingGeometry(180, 620, 48);
        const diskMat = new THREE.MeshBasicMaterial({
          color: 0xff7830,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const disk = new THREE.Mesh(diskGeo, diskMat);
        disk.position.copy(mawSprite.position);
        disk.rotation.set(Math.PI * 0.42, 0.25, 0.18);
        const coreGeo = new THREE.SphereGeometry(145, 22, 16);
        const coreMat = new THREE.MeshBasicMaterial({ color: 0x040103 });
        this.disposables.push(glowTex, mawSpriteMat, diskGeo, diskMat, coreGeo, coreMat);
        const mawCore = new THREE.Mesh(coreGeo, coreMat);
        mawCore.position.copy(mawSprite.position);
        this.group.add(mawSprite, disk, mawCore);
      }
      return;
    }

    if (id === 'rs_mos_eisley') {
      // Iconic Tatooine Mos Eisley adobe domed spaceport, docking bays & moisture vaporators
      const plasterMat = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0xb89060, roughness: 0.90, metalness: 0.03 }),
        'weatheredPlaster',
      );
      const sandWallMat = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0x9b7044, roughness: 0.94, metalness: 0.02 }),
        'sandstoneAshlar',
      );
      const bayDeckMat = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0x5c5042, roughness: 0.88, metalness: 0.16 }),
        'ferrocrete',
      );
      const doorMat = new THREE.MeshStandardMaterial({ color: 0x261a11, roughness: 0.95, metalness: 0.05 });
      const metalMat = new THREE.MeshStandardMaterial({ color: 0x6b675f, roughness: 0.52, metalness: 0.68 });
      const domeGeo = new THREE.SphereGeometry(1, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);
      const blockGeo = new THREE.BoxGeometry(1, 1, 1);
      const bayRingGeo = new THREE.CylinderGeometry(58, 66, 16, 20, 1, true);
      const bayFloorGeo = new THREE.CircleGeometry(58, 20).rotateX(-Math.PI * 0.5);
      const vapGeo = new THREE.CylinderGeometry(1.1, 2.2, 26, 8);
      const spireGeo = new THREE.CylinderGeometry(7, 14, 88, 10);
      this.disposables.push(plasterMat, sandWallMat, bayDeckMat, doorMat, metalMat, domeGeo, blockGeo, bayRingGeo, bayFloorGeo, vapGeo, spireGeo);

      const bCount = ultraLow ? 28 : mob ? 48 : 82;
      const domeIM = new THREE.InstancedMesh(domeGeo, plasterMat, bCount);
      const blockIM = new THREE.InstancedMesh(blockGeo, sandWallMat, bCount);
      let dIdx = 0;
      let kIdx = 0;
      for (let i = 0; i < bCount * 2 && (dIdx < bCount || kIdx < bCount); i++) {
        const ang = rnd() * Math.PI * 2;
        const rad = 110 + rnd() * 560;
        const bx = Math.cos(ang) * rad;
        const bz = -980 + Math.sin(ang) * rad;
        // Keep a wide clear lane for Mos Eisley docking bay pits & active targets
        if (Math.hypot(bx + 60, bz + 680) < 95) continue;
        if (Math.hypot(bx - 40, bz + 1420) < 90) continue;
        const by = this.terrainHeightAt(bx, bz);
        if (dIdx < bCount && rnd() > 0.28) {
          const r = 14 + rnd() * 24;
          const h = r * (0.75 + rnd() * 0.45);
          _quat.setFromEuler(_euler.set(0, rnd() * Math.PI * 2, 0));
          _scale.set(r, h, r);
          _mat4.compose(_v1.set(bx, by - 1, bz), _quat, _scale);
          domeIM.setMatrixAt(dIdx++, _mat4);
        }
        if (kIdx < bCount) {
          const w = 18 + rnd() * 34;
          const h = 10 + rnd() * 22;
          const d = 18 + rnd() * 34;
          _quat.setFromEuler(_euler.set(0, rnd() * Math.PI, 0));
          _scale.set(w, h, d);
          _mat4.compose(_v1.set(bx + (rnd() - 0.5) * 18, by + h * 0.42, bz + (rnd() - 0.5) * 18), _quat, _scale);
          blockIM.setMatrixAt(kIdx++, _mat4);
        }
      }
      domeIM.count = dIdx;
      blockIM.count = kIdx;
      domeIM.instanceMatrix.needsUpdate = true;
      blockIM.instanceMatrix.needsUpdate = true;
      this.group.add(domeIM, blockIM);

      // 3 iconic circular Mos Eisley docking bays
      for (const [dx, dz] of [[-130, -820], [160, -960], [-60, -1180]]) {
        const dy = this.terrainHeightAt(dx, dz);
        const wall = new THREE.Mesh(bayRingGeo, sandWallMat);
        wall.material.side = THREE.DoubleSide;
        wall.position.set(dx, dy + 8, dz);
        const floor = new THREE.Mesh(bayFloorGeo, bayDeckMat);
        floor.position.set(dx, dy + 1.2, dz);
        this.group.add(wall, floor);
      }

      // Scattered Tatooine moisture vaporators across dunes
      const vapCount = ultraLow ? 16 : 30;
      const vapIM = new THREE.InstancedMesh(vapGeo, metalMat, vapCount);
      for (let i = 0; i < vapCount; i++) {
        const vx = (rnd() - 0.5) * 1800;
        const vz = 350 - rnd() * 2500;
        const vy = this.terrainHeightAt(vx, vz);
        _quat.identity();
        _scale.set(1, 0.8 + rnd() * 0.6, 1);
        _mat4.compose(_v1.set(vx, vy + 12, vz), _quat, _scale);
        vapIM.setMatrixAt(i, _mat4);
      }
      vapIM.instanceMatrix.needsUpdate = true;
      this.group.add(vapIM);

      // Central spaceport control spire & dark shadowed doorway trims
      const spireY = this.terrainHeightAt(85, -1040);
      const spire = new THREE.Mesh(spireGeo, sandWallMat);
      spire.position.set(85, spireY + 42, -1040);
      const cap = new THREE.Mesh(domeGeo, plasterMat);
      cap.position.set(85, spireY + 84, -1040);
      cap.scale.set(11, 11, 11);
      this.group.add(spire, cap);
      return;
    }

    if (id === 'rs_beggars_canyon') {
      const rockMat = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0xa4502b, roughness: 0.92, metalness: 0.02 }),
        'sandstoneAshlar',
      );
      const archGeo = new THREE.TorusGeometry(155, 22, 10, 26, Math.PI);
      const butteGeo = new THREE.CylinderGeometry(36, 78, 220, 9, 5);
      const bp = butteGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < bp.count; i++) {
        const vx = bp.getX(i);
        const vy = bp.getY(i);
        const vz = bp.getZ(i);
        const n = 0.78 + fastHash2(Math.round(vx * 0.2) + Math.round(vy * 0.08), Math.round(vz * 0.2)) * 0.44;
        bp.setX(i, vx * n);
        bp.setZ(i, vz * n);
      }
      butteGeo.computeVertexNormals();
      this.disposables.push(rockMat, archGeo, butteGeo);
      const gates = this.spec.gatePositions ?? [];
      for (let i = 1; i < gates.length; i += 2) {
        const g = gates[i];
        const arch = new THREE.Mesh(archGeo, rockMat);
        arch.position.set(g[0], this.spec.groundFloorY + 60, g[2]);
        arch.rotation.y = (rnd() - 0.5) * 0.35;
        this.group.add(arch);
      }
      for (let i = 0; i < (ultraLow ? 10 : 20); i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const sz = 400 - i * 190;
        const cx = sampleCanyonCenterX(sz, gates);
        const sx = cx + side * (250 + rnd() * 260);
        const sy = this.terrainHeightAt(sx, sz);
        const bt = new THREE.Mesh(butteGeo, rockMat);
        bt.position.set(sx, sy + 60, sz);
        bt.scale.set(0.8 + rnd() * 1.1, 0.75 + rnd() * 0.65, 0.8 + rnd() * 1.1);
        bt.rotation.y = rnd() * Math.PI * 2;
        this.group.add(bt);
      }
      return;
    }

    if (id === 'rs_mon_calamari') {
      // Iconic organic white-coral floating Mon Cala reef cities
      const coralMat = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0xcbd8dc, roughness: 0.62, metalness: 0.14 }),
        'jediMarble',
      );
      const trimMat = new THREE.MeshStandardMaterial({ color: 0x3b8ea8, roughness: 0.42, metalness: 0.45 });
      const glowMat = new THREE.MeshBasicMaterial({ color: 0x7ef0ff });
      const hullGeo = new THREE.CylinderGeometry(115, 72, 34, 18);
      const domeGeo = new THREE.SphereGeometry(52, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.5);
      const spireGeo = new THREE.CylinderGeometry(3.5, 11, 130, 10);
      this.disposables.push(coralMat, trimMat, glowMat, hullGeo, domeGeo, spireGeo);
      const cityCoords: [number, number, number][] = [
        [-580, -680, 1.0],
        [620, -1120, 1.25],
        [-520, -1620, 0.9],
        [520, -1980, 1.1],
      ];
      for (const [cx, cz, sc] of cityCoords) {
        const grp = new THREE.Group();
        grp.position.set(cx, biome.waterLevel + 12, cz);
        grp.scale.setScalar(sc);
        const hull = new THREE.Mesh(hullGeo, coralMat);
        const dome = new THREE.Mesh(domeGeo, coralMat);
        dome.position.y = 14;
        const ring = new THREE.Mesh(new THREE.TorusGeometry(96, 3.2, 8, 28).rotateX(Math.PI * 0.5), glowMat);
        ring.position.y = 16;
        const spire = new THREE.Mesh(spireGeo, trimMat);
        spire.position.y = 68;
        grp.add(hull, dome, ring, spire);
        this.group.add(grp);
      }
      return;
    }

    if (id === 'rs_taloraan') {
      // Volumetric golden cloud-sea decks + soft feathered cloud sprites + Tibanna refinery spires
      const deckGeo = new THREE.PlaneGeometry(11500, 11500, 24, 24).rotateX(-Math.PI * 0.5);
      const deckMat = new THREE.MeshStandardMaterial({
        color: 0xdc964e,
        roughness: 0.98,
        metalness: 0.0,
      });
      const cc = document.createElement('canvas');
      cc.width = cc.height = 128;
      const cctx = cc.getContext('2d');
      if (cctx) {
        const cg = cctx.createRadialGradient(64, 64, 8, 64, 64, 64);
        cg.addColorStop(0.0, 'rgba(255,222,162,0.88)');
        cg.addColorStop(0.45, 'rgba(244,182,110,0.48)');
        cg.addColorStop(1.0, 'rgba(218,136,68,0.0)');
        cctx.fillStyle = cg;
        cctx.fillRect(0, 0, 128, 128);
      }
      const cloudTex = new THREE.CanvasTexture(cc);
      cloudTex.colorSpace = THREE.SRGBColorSpace;
      const cloudSprMat = new THREE.SpriteMaterial({
        map: cloudTex,
        transparent: true,
        opacity: 0.74,
        depthWrite: false,
      });
      const towerMat = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0x62666c, roughness: 0.48, metalness: 0.72 }),
        'cityTowerSteel',
      );
      const tankMat = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0xb08b5e, roughness: 0.42, metalness: 0.62 }),
        'agedBronze',
      );
      this.disposables.push(deckGeo, deckMat, cloudTex, cloudSprMat, towerMat, tankMat);
      const lowCloud = new THREE.Mesh(deckGeo, deckMat);
      lowCloud.position.set(0, biome.waterLevel, -1200);
      this.group.add(lowCloud);
      this.cloudDeckMeshes.push(lowCloud);

      const puffCount = ultraLow ? 22 : mob ? 36 : 52;
      for (let i = 0; i < puffCount; i++) {
        const spr = new THREE.Sprite(cloudSprMat);
        spr.position.set(
          (rnd() - 0.5) * 3800,
          biome.waterLevel + 12 + rnd() * 72,
          500 - rnd() * 3800,
        );
        const w = 520 + rnd() * 680;
        spr.scale.set(w, w * 0.34, 1);
        this.group.add(spr);
      }

      const stemGeo = new THREE.CylinderGeometry(16, 28, 520, 12);
      const collarGeo = new THREE.CylinderGeometry(64, 48, 22, 14);
      const podGeo = new THREE.SphereGeometry(48, 16, 12);
      const capGeo = new THREE.CylinderGeometry(2.5, 6, 85, 8);
      this.disposables.push(stemGeo, collarGeo, podGeo, capGeo);
      for (const [tx, tz] of [[-540, -560], [580, -820], [-610, -1380], [520, -1620], [0, -2420]]) {
        const stem = new THREE.Mesh(stemGeo, towerMat);
        stem.position.set(tx, biome.waterLevel + 190, tz);
        const collar = new THREE.Mesh(collarGeo, towerMat);
        collar.position.set(tx, biome.waterLevel + 355, tz);
        const pod = new THREE.Mesh(podGeo, tankMat);
        pod.position.set(tx, biome.waterLevel + 410, tz);
        const cap = new THREE.Mesh(capGeo, towerMat);
        cap.position.set(tx, biome.waterLevel + 485, tz);
        this.group.add(stem, collar, pod, cap);
      }
      return;
    }

    if (id === 'rs_barkhesh' || id === 'rs_thyferra') {
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4d3724, roughness: 0.94, metalness: 0.0 });
      const canopyMat = new THREE.MeshStandardMaterial({
        color: id === 'rs_barkhesh' ? 0x2d582b : 0x235227,
        roughness: 0.9,
        metalness: 0.02,
      });
      const canopyTopMat = new THREE.MeshStandardMaterial({
        color: id === 'rs_barkhesh' ? 0x3b6e34 : 0x326b32,
        roughness: 0.88,
        metalness: 0.02,
      });
      const trunkGeo = new THREE.CylinderGeometry(2.4, 3.8, 22, 6);
      const lowTierGeo = new THREE.ConeGeometry(19, 32, 7);
      const hiTierGeo = new THREE.ConeGeometry(13, 28, 7);
      this.disposables.push(trunkMat, canopyMat, canopyTopMat, trunkGeo, lowTierGeo, hiTierGeo);
      const count = ultraLow ? 42 : mob ? 76 : 120;
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
      const lowTier = new THREE.InstancedMesh(lowTierGeo, canopyMat, count);
      const hiTier = new THREE.InstancedMesh(hiTierGeo, canopyTopMat, count);
      let placed = 0;
      for (let i = 0; i < count * 2 && placed < count; i++) {
        const tx = (rnd() - 0.5) * 2400;
        const tz = 480 - rnd() * 2900;
        const ty = this.terrainHeightAt(tx, tz);
        if (biome.isOcean && ty < biome.waterLevel + 6) continue;
        _quat.setFromEuler(_euler.set(0, rnd() * Math.PI * 2, 0));
        const sc = 0.72 + rnd() * 0.95;
        _scale.set(sc, sc, sc);
        _mat4.compose(_v1.set(tx, ty + 10 * sc, tz), _quat, _scale);
        trunks.setMatrixAt(placed, _mat4);
        _mat4.compose(_v1.set(tx, ty + 28 * sc, tz), _quat, _scale);
        lowTier.setMatrixAt(placed, _mat4);
        _mat4.compose(_v1.set(tx, ty + 44 * sc, tz), _quat, _scale);
        hiTier.setMatrixAt(placed, _mat4);
        placed++;
      }
      trunks.count = lowTier.count = hiTier.count = placed;
      trunks.instanceMatrix.needsUpdate = true;
      lowTier.instanceMatrix.needsUpdate = true;
      hiTier.instanceMatrix.needsUpdate = true;
      this.group.add(trunks, lowTier, hiTier);

      if (id === 'rs_thyferra') {
        const bactaMat = new THREE.MeshStandardMaterial({
          color: 0x6ce8e0,
          emissive: 0x208890,
          emissiveIntensity: 0.55,
          roughness: 0.25,
          metalness: 0.2,
        });
        const siloGeo = new THREE.CylinderGeometry(24, 24, 96, 12);
        this.disposables.push(bactaMat, siloGeo);
        for (const [bx, bz] of [[-420, -640], [420, -760], [-480, -1420], [460, -1580]]) {
          const by = this.terrainHeightAt(bx, bz);
          const silo = new THREE.Mesh(siloGeo, bactaMat);
          silo.position.set(bx, by + 48, bz);
          this.group.add(silo);
        }
      }
      return;
    }

    if (id === 'rs_chandril' || id === 'rs_gerrard') {
      // Sleek coastal harbor towers & seawall piers
      const towerMat = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0xd0dad8, roughness: 0.45, metalness: 0.22 }),
        'jediMarble',
      );
      const roofMat = new THREE.MeshStandardMaterial({
        color: id === 'rs_chandril' ? 0x2f8a88 : 0x3b6e9c,
        roughness: 0.4,
        metalness: 0.45,
      });
      const bGeo = new THREE.BoxGeometry(1, 1, 1);
      this.disposables.push(towerMat, roofMat, bGeo);
      const spots = id === 'rs_chandril'
        ? [[480, -520], [560, -820], [520, -1240], [640, -1580], [-740, -1080]]
        : [[-640, -540], [640, -660], [-680, -1240], [680, -1480]];
      for (const [cx, cz] of spots) {
        const cy = Math.max(biome.waterLevel + 4, this.terrainHeightAt(cx, cz));
        for (let j = 0; j < 3; j++) {
          const w = 32 + rnd() * 34;
          const h = 48 + rnd() * 92;
          const b = new THREE.Mesh(bGeo, towerMat);
          b.position.set(cx + (j - 1) * 58, cy + h * 0.48, cz + (rnd() - 0.5) * 80);
          b.scale.set(w, h, w);
          const cap = new THREE.Mesh(bGeo, roofMat);
          cap.position.set(b.position.x, cy + h + 4, b.position.z);
          cap.scale.set(w * 0.85, 8, w * 0.85);
          this.group.add(b, cap);
        }
      }
      return;
    }

    if (id === 'rs_fest') {
      // Dark Imperial mountain fortress walls & bunker monoliths on icy peaks
      const bunkerMat = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0x3b444f, roughness: 0.56, metalness: 0.65 }),
        'imperialDarkSteel',
      );
      const wGeo = new THREE.BoxGeometry(180, 62, 46);
      this.disposables.push(bunkerMat, wGeo);
      for (const [fx, fz] of [[-460, -620], [460, -680], [-520, -1520], [520, -1580]]) {
        const fy = this.terrainHeightAt(fx, fz);
        const wall = new THREE.Mesh(wGeo, bunkerMat);
        wall.position.set(fx, fy + 20, fz);
        wall.rotation.y = Math.PI * 0.5;
        this.group.add(wall);
      }
    }
  }

  private buildWorld(): void {
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;
    const ultraLow = this.game.isUltraLowGraphics;
    const biome = ROGUE_BIOMES[this.spec.id];
    const sunDir = new THREE.Vector3(biome.sunDir[0], biome.sunDir[1], biome.sunDir[2]).normalize();

    if (this.spec.modeKind === 'canyon_run' && this.spec.gatePositions?.length) {
      const lastGate = this.spec.gatePositions[this.spec.gatePositions.length - 1];
      this.extractPos.set(lastGate[0], lastGate[1] + 22, lastGate[2] - 280);
    } else {
      this.extractPos.copy(EXTRACT_POS);
    }

    this.applyBiomeAtmosphere();

    if (biome.isOrbital) {
      this.skyDome = createLowOrbitBackdrop(this.spec.skyboxId, 6200);
      this.skyDome.renderOrder = -1000;
      this.group.add(this.skyDome);

      this.planetHandle = createTexturedPlanet({
        id: this.spec.planetId,
        radius: 2600,
        lightDir: sunDir,
        clouds: this.spec.planetId === 'oceanic01' || this.spec.planetId === 'terran01' ? 2 : 1,
        rings: this.spec.planetId === 'gaseous01' || this.spec.planetId === 'mandalore',
        isMobile: mob,
      });
      // Keep orbital planet far in the lower backdrop so it never clips combat targets
      this.planetHandle.group.position.set(2800, -3400, -5400);
      this.group.add(this.planetHandle.group);

      const starCount = ultraLow ? 220 : mob ? 380 : 620;
      const rnd = mulberry32(4200 + this.spec.chapterNumber * 97);
      const posArr = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i++) {
        const th = rnd() * Math.PI * 2;
        const ph = Math.acos(rnd() * 1.4 - 0.4);
        const r = 6400 + rnd() * 2400;
        posArr[i * 3] = r * Math.sin(ph) * Math.cos(th);
        posArr[i * 3 + 1] = r * Math.cos(ph);
        posArr[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      const starMat = new THREE.PointsMaterial({ color: 0xe6f2ff, size: 18, sizeAttenuation: true, depthWrite: false });
      this.disposables.push(starGeo, starMat);
      this.starPoints = new THREE.Points(starGeo, starMat);
      this.starPoints.frustumCulled = false;
      this.group.add(this.starPoints);
    } else {
      this.skyDome = this.buildAtmosphericSky(biome);
      this.group.add(this.skyDome);
      if (!biome.isCloudDeck) {
        this.group.add(this.buildTerrainMesh(biome, mob, ultraLow));
      }
      if (biome.isOcean) {
        this.group.add(this.buildOceanSurface(biome, mob));
      }
    }

    this.buildBiomeLandmarks(biome, mob, ultraLow);

    // Scenery props (anchored cleanly on real terrain when ground-based)
    const padMat = !biome.isOrbital
      ? applyPbrSurface(
          new THREE.MeshStandardMaterial({ color: biome.isOcean ? 0x5c6870 : 0x6e685e, roughness: 0.72, metalness: 0.35 }),
          'ferrocrete',
        )
      : null;
    if (padMat) this.disposables.push(padMat);

    for (const sc of this.spec.scenery) {
      // Skip orbital asteroid placeholder models on planetary ground maps (use terrain-matched boulders instead)
      if (!biome.isOrbital && !biome.isCloudDeck && (sc.kind === 'asteroid_large' || sc.kind === 'asteroid_mega')) {
        const bColor = biome.cliffTint;
        const bGeo = new THREE.DodecahedronGeometry(sc.scale * 0.42, 1);
        const bp = bGeo.attributes.position as THREE.BufferAttribute;
        for (let bi = 0; bi < bp.count; bi++) {
          const s = 0.78 + fastHash2(bi * 1.7 + sc.pos[0], sc.pos[2] + bi * 2.3) * 0.36;
          bp.setXYZ(bi, bp.getX(bi) * s, bp.getY(bi) * s * 0.68, bp.getZ(bi) * s);
        }
        bGeo.computeVertexNormals();
        const bMat = new THREE.MeshStandardMaterial({ color: bColor, roughness: 0.92, metalness: 0.03 });
        this.disposables.push(bGeo, bMat);
        const bMesh = new THREE.Mesh(bGeo, bMat);
        const by = biome.isOcean
          ? Math.max(biome.waterLevel - 4, this.terrainHeightAt(sc.pos[0], sc.pos[2]))
          : this.terrainHeightAt(sc.pos[0], sc.pos[2]);
        bMesh.position.set(sc.pos[0], by + sc.scale * 0.14, sc.pos[2]);
        bMesh.rotation.y = sc.rotY ?? 0;
        this.group.add(bMesh);
        continue;
      }
      const holder = new THREE.Group();
      const shouldAnchor = !biome.isOrbital && !biome.isCloudDeck && SCENERY_GROUND_KINDS.has(sc.kind);
      const sy = shouldAnchor
        ? (biome.isOcean ? Math.max(biome.waterLevel + 2, this.terrainHeightAt(sc.pos[0], sc.pos[2])) : this.terrainHeightAt(sc.pos[0], sc.pos[2]))
        : sc.pos[1];
      holder.position.set(sc.pos[0], sy, sc.pos[2]);
      holder.rotation.y = sc.rotY ?? 0;
      this.mountNormalizedOgModel(holder, sc.kind, sc.scale, 0x5c6472, shouldAnchor);
      this.group.add(holder);
    }

    // H7 Allied Repair Bay (Pelta Phoenix / Beacon + holographic ring)
    const repY = biome.isOrbital
      ? this.spec.repairBayPos[1]
      : Math.max(this.spec.repairBayPos[1], this.terrainHeightAt(this.spec.repairBayPos[0], this.spec.repairBayPos[2]) + 45);
    this.repairBayPos.set(this.spec.repairBayPos[0], repY, this.spec.repairBayPos[2]);
    const repairShip = new THREE.Group();
    repairShip.position.copy(this.repairBayPos);
    repairShip.rotation.y = Math.PI;
    this.mountNormalizedOgModel(repairShip, this.spec.repairShipKind, 180, 0x6c88a8);
    this.group.add(repairShip);

    this.repairRingMesh = new THREE.Mesh(
      new THREE.TorusGeometry(62, 1.5, 10, 40).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: 0x4effc8, transparent: true, opacity: 0.42 }),
    );
    this.repairRingMesh.position.copy(this.repairBayPos);
    this.group.add(this.repairRingMesh);

    if (this.spec.forwardRepairPos) {
      const fy = biome.isOrbital
        ? this.spec.forwardRepairPos[1]
        : Math.max(this.spec.forwardRepairPos[1], this.terrainHeightAt(this.spec.forwardRepairPos[0], this.spec.forwardRepairPos[2]) + 52);
      this.forwardRepairBayPos = new THREE.Vector3(
        this.spec.forwardRepairPos[0],
        fy,
        this.spec.forwardRepairPos[2],
      );
      const fwdHolder = new THREE.Group();
      fwdHolder.position.copy(this.forwardRepairBayPos);
      this.mountNormalizedOgModel(fwdHolder, 'spacebeacon', 48, 0x68c4ff);
      this.group.add(fwdHolder);

      this.forwardRepairRingMesh = new THREE.Mesh(
        new THREE.TorusGeometry(62, 1.5, 10, 40).rotateX(Math.PI * 0.5),
        new THREE.MeshBasicMaterial({ color: 0x4effc8, transparent: true, opacity: 0.42 }),
      );
      this.forwardRepairRingMesh.position.copy(this.forwardRepairBayPos);
      this.group.add(this.forwardRepairRingMesh);
    }

    // Golden Hyperspace Rendezvous Extraction Ring (Stage 3)
    this.extractRingMesh = new THREE.Mesh(
      new THREE.TorusGeometry(92, 2.8, 12, 48).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: 0xffda66, transparent: true, opacity: 0.78 }),
    );
    this.extractRingMesh.position.copy(this.extractPos);
    this.extractRingMesh.visible = false;
    this.group.add(this.extractRingMesh);

    // Primary mission targets across sequential stages
    for (let i = 0; i < this.spec.targets.length; i++) {
      const ts = this.spec.targets[i];
      const tgtStage = ts.stage ?? 0;
      const grp = new THREE.Group();
      const canAnchor = !biome.isOrbital && !biome.isCloudDeck && !ts.moveSpeed && GROUND_ANCHOR_KINDS.has(ts.kind);
      let ty = ts.pos[1];
      if (canAnchor) {
        const surfY = this.terrainHeightAt(ts.pos[0], ts.pos[2]);
        if (biome.isOcean && surfY < biome.waterLevel + 2) {
          ty = biome.waterLevel + 12;
          if (padMat) {
            const pGeo = new THREE.CylinderGeometry(ts.radius * 0.96, ts.radius * 1.15, 24, 16);
            this.disposables.push(pGeo);
            const plat = new THREE.Mesh(pGeo, padMat);
            plat.position.set(ts.pos[0], biome.waterLevel + 0, ts.pos[2]);
            this.group.add(plat);
          }
        } else {
          ty = surfY + 1.2;
          if (padMat && ts.kind !== 'atat_barge') {
            const pGeo = new THREE.CylinderGeometry(ts.radius * 0.85, ts.radius * 1.08, 10, 14);
            this.disposables.push(pGeo);
            const plat = new THREE.Mesh(pGeo, padMat);
            plat.position.set(ts.pos[0], surfY - 2, ts.pos[2]);
            this.group.add(plat);
          }
        }
      } else if (!biome.isOrbital && !biome.isCloudDeck) {
        const minAir = Math.max(this.terrainHeightAt(ts.pos[0], ts.pos[2]), biome.isOcean ? biome.waterLevel : -9999) + 34;
        if (ty < minAir) ty = minAir;
      }
      grp.position.set(ts.pos[0], ty, ts.pos[2]);
      this.mountNormalizedOgModel(grp, ts.kind, ts.scale, ts.requiresIon ? 0x86a2c4 : 0x5a6270, canAnchor);
      this.group.add(grp);

      if (ts.requiresIon) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(ts.radius * 0.95, ts.radius * 1.1, 28),
          new THREE.MeshBasicMaterial({ color: 0x64d8ff, side: THREE.DoubleSide, transparent: true, opacity: 0.5 }),
        );
        ring.rotation.x = Math.PI * 0.5;
        grp.add(ring);
      }

      let shieldMesh: THREE.Mesh | null = null;
      if (this.spec.modeKind !== 'canyon_run' && tgtStage > 0) {
        shieldMesh = new THREE.Mesh(
          new THREE.SphereGeometry(ts.radius * 1.12, 16, 12),
          new THREE.MeshBasicMaterial({
            color: 0x4cc8ff,
            wireframe: true,
            transparent: true,
            opacity: 0.24,
            depthWrite: false,
          }),
        );
        grp.add(shieldMesh);
      }

      const spawnPos = new THREE.Vector3(ts.pos[0], ty, ts.pos[2]);
      const vel = new THREE.Vector3();
      const target: SpaceTarget = {
        pos: grp.position,
        vel,
        alive: true,
        radius: ts.radius,
        name: ts.name,
        isCapitalPart: ts.scale >= 180,
        damage: (n: number) => {
          const item = this.targets.find((x) => x.id === ts.id);
          if (item) this.damageTarget(item, n, item.pos, true, false);
        },
      };
      this.targets.push({
        id: ts.id,
        name: ts.name,
        kind: ts.kind,
        stage: tgtStage,
        group: grp,
        pos: grp.position,
        spawnPos,
        vel,
        hp: ts.hp,
        maxHp: ts.hp,
        scale: ts.scale,
        radius: ts.radius,
        alive: true,
        requiresIon: !!ts.requiresIon,
        ionProgress: 0,
        armedTurrets: ts.armedTurrets ?? 0,
        fireCD: 0.8 + i * 0.35,
        moveSpeed: ts.moveSpeed ?? 0,
        patrolRadius: ts.patrolRadius ?? 0,
        phase: i * 1.4,
        shieldMesh,
        target,
      });
    }

    // Canyon Run Checkpoint Rings (Beggar Canyon Trial)
    if (this.spec.gatePositions) {
      for (let i = 0; i < this.spec.gatePositions.length; i++) {
        const gp = this.spec.gatePositions[i];
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(32, 1.8, 12, 36),
          new THREE.MeshBasicMaterial({ color: i === 0 ? 0xffda66 : 0x5ce0ff, transparent: true, opacity: i === 0 ? 0.88 : 0.45 }),
        );
        ring.position.set(gp[0], gp[1], gp[2]);
        this.group.add(ring);
        this.gates.push({ index: i, pos: ring.position, mesh: ring, cleared: false });
      }
    }

    // 3 Rogue Squadron Wingmen
    const wmNames = ['Wedge Antilles', 'Wes Janson', 'Hobbie Klivian'];
    const wmOffsets = [
      new THREE.Vector3(-28, 6, 22),
      new THREE.Vector3(28, 6, 22),
      new THREE.Vector3(0, 14, 38),
    ];
    for (let i = 0; i < 3; i++) {
      const built = buildFotgFighterMesh('starfighter', mob) ?? buildRogueLiteFighterMesh('starfighter');
      for (const f of built.muzzleFlashes) f.visible = false;
      built.model.position.set(wmOffsets[i].x, 62 + wmOffsets[i].y, START_Z + wmOffsets[i].z);
      this.group.add(built.model);
      this.wingmen.push({
        name: wmNames[i],
        group: built.model,
        pos: built.model.position,
        vel: new THREE.Vector3(0, 0, -96),
        offset: wmOffsets[i],
        fireCD: 0.4 + i * 0.25,
      });
    }

    // Stage 0 Fighter Wave
    this.triggerWave(0);
  }

  private buildEnemyShipMesh(variant: ShipVariant): THREE.Group {
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;
    if (isOgShipVariant(variant)) {
      const built = buildOgFighterMesh(variant, mob) ?? buildRogueLiteFighterMesh('tie_fighter');
      for (const f of built.muzzleFlashes) f.visible = false;
      const key = OG_VARIANT_TO_KEY[variant];
      if (!cloneOgModel(key)) {
        this.pendingEnemyModels.push({ holder: built.model, variant });
        const tok = this.aliveBuildToken;
        void loadOgModel(key, mob).then((loaded) => {
          if (!loaded || !this.active || tok !== this.aliveBuildToken || !built.model.parent) return;
          this.ensurePendingModelsAttached();
        });
      }
      return built.model;
    }
    const built = buildFotgFighterMesh(variant, mob) ?? buildRogueLiteFighterMesh(variant);
    for (const f of built.muzzleFlashes) f.visible = false;
    return built.model;
  }

  private triggerWave(stageTrigger: number): void {
    if (this.spawnedWaves.has(stageTrigger)) return;
    this.spawnedWaves.add(stageTrigger);
    this.spawnWave(stageTrigger);
  }

  private spawnWave(stageTrigger: number): void {
    const rnd = mulberry32(811 + this.spec.chapterNumber * 31 + stageTrigger * 17);
    for (const w of this.spec.waves) {
      if (w.stageTrigger !== stageTrigger) continue;
      for (let i = 0; i < w.count; i++) {
        const model = this.buildEnemyShipMesh(w.variant);
        const px = (rnd() - 0.5) * 860;
        const py = 55 + rnd() * 145;
        const pz = -380 - stageTrigger * 580 - rnd() * 680;
        model.position.set(px, py, pz);
        this.group.add(model);

        const maxHp =
          w.variant === 'missile_boat'
            ? 125
            : w.variant === 'assault_gunboat'
              ? 115
              : w.variant === 'tie_bomber'
                ? 95
                : w.variant === 'tie_hunter' || w.variant === 'tie_interceptor_royal'
                  ? 84
                  : 68;
        const f: RogueFighter = {
          name: `${w.variant.replace(/_/g, ' ').toUpperCase()}`,
          variant: w.variant,
          group: model,
          pos: model.position,
          vel: new THREE.Vector3(0, 0, 74),
          hp: maxHp,
          maxHp,
          radius: 7.5,
          alive: true,
          fireCD: 0.9 + rnd() * 1.4,
          phase: rnd() * Math.PI * 2,
          ionDisabledT: 0,
          ionFxAcc: 0,
          target: {
            pos: model.position,
            vel: new THREE.Vector3(),
            alive: true,
            radius: 7.5,
            name: `${w.variant.replace(/_/g, ' ').toUpperCase()}`,
            damage: (n: number) => {
              this.damageFighter(f, n, f.pos, true, false);
            },
          },
        };
        f.target.vel = f.vel;
        this.fighters.push(f);
      }
    }
  }

  private spawnBolt(origin: THREE.Vector3, vel: THREE.Vector3, damage: number, fromAlly: boolean): void {
    if (this.bolts.length > 96) return;
    const mesh = new THREE.Mesh(
      fromAlly ? this.allyBoltGeo : this.enemyBoltGeo,
      fromAlly ? this.allyBoltMat : this.enemyBoltMat,
    );
    mesh.position.copy(origin);
    _v1.copy(vel).normalize();
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), _v1);
    this.group.add(mesh);
    this.bolts.push({
      mesh,
      pos: mesh.position,
      vel: vel.clone(),
      life: 2.3,
      damage,
      fromAlly,
    });
  }

  update(dt: number): void {
    if (!this.active) return;
    const clampedDt = Math.min(0.05, dt);
    if (!this.completed && !this.failed) {
      this.elapsed += clampedDt;
    }
    if (this.ionHintCD > 0) this.ionHintCD = Math.max(0, this.ionHintCD - clampedDt);
    if (this.shieldHintCD > 0) this.shieldHintCD = Math.max(0, this.shieldHintCD - clampedDt);
    if (this.repairHudCD > 0) this.repairHudCD = Math.max(0, this.repairHudCD - clampedDt);
    if (this.repairFxCD > 0) this.repairFxCD = Math.max(0, this.repairFxCD - clampedDt);

    if (this.planetHandle) this.planetHandle.update(this.elapsed);
    if (this.skyUniforms) this.skyUniforms.uTime.value = this.elapsed;
    if (this.waterUniforms) this.waterUniforms.uTime.value = this.elapsed;
    if (this.skyDome) this.skyDome.position.copy(this.game.camera.position);
    if (this.starPoints) this.starPoints.position.copy(this.game.camera.position);
    this.applyBiomeAtmosphere();

    const pulse = 0.34 + 0.16 * Math.sin(this.elapsed * 3.8);
    if (this.repairRingMesh) {
      this.repairRingMesh.rotation.z = this.elapsed * 0.65;
      (this.repairRingMesh.material as THREE.MeshBasicMaterial).opacity = pulse;
    }
    if (this.forwardRepairRingMesh) {
      this.forwardRepairRingMesh.rotation.z = -this.elapsed * 0.65;
      (this.forwardRepairRingMesh.material as THREE.MeshBasicMaterial).opacity = pulse;
    }
    if (this.extractRingMesh && this.extractRingMesh.visible) {
      this.extractRingMesh.rotation.z = this.elapsed * 1.1;
      (this.extractRingMesh.material as THREE.MeshBasicMaterial).opacity = 0.66 + 0.24 * Math.sin(this.elapsed * 4.5);
    }

    const ship = this.game.activeShip;
    if (!ship) return;

    if (this.phase === 'intro') {
      this.introT += clampedDt;
      ship.placeFlying(0, 62, START_Z - this.introT * 92, Math.PI, 98);
      this.game.player.pos.copy(ship.pos);
      const tNorm = clamp(this.introT / 2.2, 0, 1);
      _v1.set(-14 + tNorm * 14, 66 + (1 - tNorm) * 4, ship.pos.z + 24);
      this.game.camera.position.lerp(_v1, 1 - Math.exp(-6 * clampedDt));
      this.game.camera.lookAt(ship.pos);
      if (this.introT >= 2.2 || this.game.input.pressed('Space') || this.game.input.padPressed(PAD.A)) {
        this.phase = 'combat';
      }
      this.updateWingmen(clampedDt, ship);
      return;
    }

    if (this.awaitingShipSelect) {
      if (this.game.input.pressed('Enter')) this.deployRespawnShip(this.playerVariant);
      return;
    }

    if (this.respawnTimer > 0) {
      this.respawnTimer -= clampedDt;
      if (this.respawnTimer <= 0) {
        this.awaitingShipSelect = true;
        if (this.game.onRogueRespawnReady) {
          this.game.onRogueRespawnReady();
        } else {
          this.deployRespawnShip(this.playerVariant);
        }
      }
      return;
    }

    // Ground & ceiling safety (uses real sculpted terrain height!)
    if (ship.pos.y > 950) ship.pos.y = 950;
    if (this.spec.groundFloorY > -800 && ship.state === 'flying') {
      const floorH = Math.max(this.terrainHeightAt(ship.pos.x, ship.pos.z), ROGUE_BIOMES[this.spec.id].waterLevel);
      if (ship.pos.y < floorH + 8) ship.pos.y = floorH + 8;
    }

    if (ship.state === 'destroyed' && !this.completed && !this.failed) {
      this.deaths++;
      this.respawnTimer = 1.25;
      return;
    }

    // H7 Repair Bay docking (home or forward repair bay)
    const inRepairRange =
      ship.pos.distanceToSquared(this.repairBayPos) <= 72 * 72 ||
      (this.forwardRepairBayPos !== null && ship.pos.distanceToSquared(this.forwardRepairBayPos) <= 72 * 72);
    if (ship.state === 'flying' && inRepairRange) {
      ship.repairAndResupply(ship.spec.maxHull * 0.30, ship.spec.maxShields * 0.45, 5.5, clampedDt);
      if (this.repairFxCD <= 0) {
        this.repairFxCD = 0.24;
        this.game.fx.burst(ship.pos, 0x4effc8, 10, 12, { life: 0.35, gravity: 0 });
      }
      if (this.repairHudCD <= 0) {
        this.repairHudCD = 2.6;
        this.game.audio.repairDockChirp();
        this.game.hud.toast('REPAIR BAY: Hull, Shields & Ordnance Recharging', '#4effc8');
      }
    }

    // Update targets (patrol & defensive turrets)
    let liveObjectives = 0;
    let stageTargetsLeft = 0;
    for (const tgt of this.targets) {
      if (!tgt.alive) continue;
      liveObjectives++;
      if (tgt.stage <= this.stage) stageTargetsLeft++;
      if (tgt.moveSpeed > 0 && tgt.patrolRadius > 0) {
        tgt.phase += (tgt.moveSpeed / Math.max(40, tgt.patrolRadius)) * clampedDt;
        const nx = tgt.spawnPos.x + Math.cos(tgt.phase) * tgt.patrolRadius;
        const nz = tgt.spawnPos.z + Math.sin(tgt.phase) * tgt.patrolRadius * 0.65;
        tgt.vel.set((nx - tgt.pos.x) / Math.max(0.01, clampedDt), 0, (nz - tgt.pos.z) / Math.max(0.01, clampedDt));
        tgt.pos.set(nx, tgt.spawnPos.y, nz);
        if (tgt.vel.lengthSq() > 1) {
          tgt.group.rotation.y = Math.atan2(tgt.vel.x, tgt.vel.z);
        }
      }
      if (tgt.armedTurrets > 0 && ship.state === 'flying' && (this.spec.modeKind === 'canyon_run' || tgt.stage <= this.stage)) {
        tgt.fireCD -= clampedDt;
        const distSq = tgt.pos.distanceToSquared(ship.pos);
        if (tgt.fireCD <= 0 && distSq < 1150 * 1150) {
          tgt.fireCD = Math.max(0.55, 2.2 - tgt.armedTurrets * 0.32);
          _v1.copy(ship.pos).sub(tgt.pos).normalize();
          _v2.copy(tgt.pos).addScaledVector(_up, 14);
          this.spawnBolt(_v2, _v1.multiplyScalar(320), 8, false);
        }
      }
    }

    // Update Beggar Canyon Gates
    let gatesRemaining = 0;
    for (let i = 0; i < this.gates.length; i++) {
      const g = this.gates[i];
      if (g.cleared) continue;
      gatesRemaining++;
      const isNext = i === 0 || this.gates[i - 1].cleared;
      (g.mesh.material as THREE.MeshBasicMaterial).color.setHex(isNext ? 0xffda66 : 0x5ce0ff);
      (g.mesh.material as THREE.MeshBasicMaterial).opacity = isNext ? 0.92 : 0.38;
      g.mesh.rotation.z = this.elapsed * (isNext ? 1.5 : 0.4);
      if (isNext && ship.pos.distanceTo(g.pos) <= 44) {
        g.cleared = true;
        g.mesh.visible = false;
        this.kills++;
        this.objectivesDestroyed++;
        this.game.audio.playUiSound('select');
        this.game.hud.toast(`Arch Gate ${g.index + 1}/${this.gates.length} Cleared!`, '#ffda66');
      }
    }

    // Update enemy fighters (with H4 Ion Disable state!)
    let liveFighters = 0;
    for (const f of this.fighters) {
      if (!f.alive) continue;
      liveFighters++;
      if (f.ionDisabledT > 0) {
        f.ionDisabledT = Math.max(0, f.ionDisabledT - clampedDt);
        f.ionFxAcc += clampedDt;
        f.pos.addScaledVector(f.vel, clampedDt);
        f.vel.y -= 12 * clampedDt;
        f.group.rotation.z += 3.8 * clampedDt;
        f.group.rotation.x += 1.9 * clampedDt;
        if (f.ionFxAcc >= 0.16) {
          f.ionFxAcc = 0;
          this.game.fx.burst(f.pos, 0x64dcff, 5, 8, { life: 0.25, gravity: 0 });
        }
        continue;
      }

      f.phase += clampedDt * 0.72;
      const minFighterY = this.spec.groundFloorY > -800
        ? Math.max(this.terrainHeightAt(f.pos.x, f.pos.z), ROGUE_BIOMES[this.spec.id].waterLevel) + 38
        : -350;
      _v1.set(
        ship.pos.x + Math.cos(f.phase * 1.3) * 190,
        clamp(ship.pos.y + Math.sin(f.phase * 1.7) * 75, minFighterY, 580),
        ship.pos.z + Math.sin(f.phase) * 210,
      );
      _v2.copy(_v1).sub(f.pos);
      if (_v2.lengthSq() > 4) _v2.normalize().multiplyScalar(82);
      f.vel.lerp(_v2, 1 - Math.exp(-2.2 * clampedDt));
      f.pos.addScaledVector(f.vel, clampedDt);
      if (f.vel.lengthSq() > 2) {
        _v3.copy(f.vel).normalize();
        _q1.setFromUnitVectors(new THREE.Vector3(0, 0, 1), _v3);
        f.group.quaternion.slerp(_q1, 1 - Math.exp(-6 * clampedDt));
      }

      f.fireCD -= clampedDt;
      if (f.fireCD <= 0 && ship.state === 'flying' && f.pos.distanceToSquared(ship.pos) < 880 * 880) {
        f.fireCD = 1.35;
        _v1.copy(ship.pos).sub(f.pos).normalize();
        if (_v1.dot(_v3.copy(f.vel).normalize()) > 0.4) {
          this.spawnBolt(f.pos, _v1.multiplyScalar(360), 6, false);
        }
      }
    }

    this.updateWingmen(clampedDt, ship);
    this.updateBolts(clampedDt, ship);

    // 4-stage progression (stage 0 -> 1 -> 2 -> 3 extraction)
    if (this.spec.modeKind === 'canyon_run') {
      const doneGates = this.gates.length - gatesRemaining;
      if (doneGates >= 5 && this.stage < 1) {
        this.stage = 1;
        this.triggerWave(1);
        this.game.hud.toast('TIE Interceptor Ambush Ahead!', '#ff8c64');
      }
      if (doneGates >= 10 && this.stage < 2) {
        this.stage = 2;
        this.triggerWave(2);
        this.game.hud.toast('Final Canyon Interceptor Flight Inbound!', '#ff7060');
      }
      if (gatesRemaining === 0 && liveObjectives === 0 && this.stage < 3) {
        this.stage = 3;
        this.phase = 'extract';
        if (this.extractRingMesh) this.extractRingMesh.visible = true;
        this.game.hud.toast('Canyon Clear! Fly through Golden Hyperspace Ring!', '#ffda66');
      }
    } else {
      while (this.stage < 2 && stageTargetsLeft === 0) {
        this.stage++;
        for (const t of this.targets) {
          if (t.shieldMesh && t.stage <= this.stage) {
            t.shieldMesh.visible = false;
          }
        }
        this.triggerWave(this.stage);
        this.game.hud.toast(
          this.stage === 1
            ? 'Outer Perimeter Down! Inner Defenses Vulnerable - Reinforcements Inbound!'
            : 'Inner Line Breached! Command Targets Vulnerable - Final Wave!',
          this.stage === 1 ? '#ff965e' : '#ff6868',
        );
        stageTargetsLeft = 0;
        for (const t of this.targets) {
          if (t.alive && t.stage <= this.stage) stageTargetsLeft++;
        }
      }

      if (this.stage === 2 && liveObjectives === 0 && liveFighters === 0) {
        this.stage = 3;
        this.phase = 'extract';
        if (this.extractRingMesh) this.extractRingMesh.visible = true;
        this.game.hud.toast('All Targets Neutralized! Reach Golden Hyperspace Ring!', '#68f4a6');
      }
    }

    if (this.stage === 3 && !this.completed) {
      if (ship.pos.distanceTo(this.extractPos) < 175) {
        this.extractT += clampedDt;
        if (this.extractT >= 0.6) {
          this.completeMission();
        }
      } else {
        this.extractT = Math.max(0, this.extractT - clampedDt * 0.5);
      }
    }
  }

  private updateWingmen(dt: number, playerShip: Ship): void {
    const liveEnemy =
      this.fighters.find((f) => f.alive) ??
      this.targets.find((t) => t.alive && (this.spec.modeKind === 'canyon_run' || t.stage <= this.stage)) ??
      null;
    for (const wm of this.wingmen) {
      _v1.set(
        playerShip.pos.x + wm.offset.x,
        playerShip.pos.y + wm.offset.y,
        playerShip.pos.z + wm.offset.z,
      );
      wm.pos.x = damp(wm.pos.x, _v1.x, 3.2, dt);
      wm.pos.y = damp(wm.pos.y, _v1.y, 3.2, dt);
      wm.pos.z = damp(wm.pos.z, _v1.z, 3.2, dt);
      wm.group.rotation.y = Math.PI;
      wm.fireCD -= dt;
      if (liveEnemy && wm.fireCD <= 0 && wm.pos.distanceToSquared(liveEnemy.pos) < 1100 * 1100) {
        wm.fireCD = 1.45;
        _v2.copy(liveEnemy.pos).sub(wm.pos).normalize().multiplyScalar(420);
        this.spawnBolt(wm.pos, _v2, 16, true);
      }
    }
  }

  private updateBolts(dt: number, ship: Ship): void {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      _v1.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      let hit = b.life <= 0;

      if (!hit && b.fromAlly) {
        for (const f of this.fighters) {
          if (!f.alive) continue;
          if (distPointSeg3(f.pos, _v1, b.pos).d < f.radius + 2.5) {
            this.damageFighter(f, b.damage, b.pos, false, false);
            hit = true;
            break;
          }
        }
        if (!hit) {
          for (const t of this.targets) {
            if (!t.alive || t.requiresIon) continue;
            if (distPointSeg3(t.pos, _v1, b.pos).d < t.radius + 2.5) {
              this.damageTarget(t, b.damage * 0.65, b.pos, false, false);
              hit = true;
              break;
            }
          }
        }
      } else if (!hit && !b.fromAlly && ship.state === 'flying') {
        if (distPointSeg3(ship.pos, _v1, b.pos).d < 5.5) {
          ship.damage(b.damage * 0.72);
          this.game.fx.burst(b.pos, 0x80d8ff, 8, 6, { life: 0.25, gravity: 0 });
          hit = true;
        }
      }

      if (hit) {
        this.group.remove(b.mesh);
        this.bolts.splice(i, 1);
      }
    }
  }

  private completeMission(): void {
    if (this.completed) return;
    this.completed = true;
    const th = this.spec.medalThresholds;
    const medal: RogueMedal =
      this.deaths === 0 && this.elapsed <= th.goldSec && this.kills >= th.goldKills
        ? 'GOLD'
        : this.deaths <= 1 && this.elapsed <= th.silverSec && this.kills >= th.silverKills
          ? 'SILVER'
          : 'BRONZE';
    this.medal = medal;
    saveRogueMedal(this.missionId, medal);
    this.game.hyperspace?.trigger(1.2, 0.85);
    this.game.hud.flare('#b8f4ff', 0.85, 0.5, 0.5, 0.45);
    this.game.hud.toast(`${this.spec.shortTitle} Complete - ${medal} MEDAL!`, '#ffda66');
    this.game.onMissionComplete?.();
  }

  private damageTarget(
    t: RogueTargetEntity,
    dmg: number,
    hitPos: THREE.Vector3,
    byPlayer: boolean,
    isIon: boolean,
    ionSec = 4.5,
  ): void {
    if (!t.alive) return;
    if (this.spec.modeKind !== 'canyon_run' && t.stage > this.stage) {
      this.game.fx.burst(hitPos, 0x4cc8ff, 10, 10, { life: 0.26, gravity: 0 });
      if (byPlayer) {
        this.game.hud.notifyHitConfirm(false, '#64dcff');
        if (this.shieldHintCD <= 0) {
          this.shieldHintCD = 3.0;
          this.game.hud.toast('SECTOR SHIELDED: Clear current stage targets first!', '#64dcff');
        }
      }
      return;
    }

    if (t.requiresIon) {
      if (isIon) {
        t.ionProgress += dmg * 1.45 + 24;
        this.game.fx.burst(hitPos, 0x64dcff, 14, 12, { life: 0.35, gravity: 0 });
        if (byPlayer) this.game.hud.notifyHitConfirm(t.ionProgress >= t.hp, '#64dcff');
        if (t.ionProgress >= t.hp) {
          t.alive = false;
          t.target.alive = false;
          t.moveSpeed = 0;
          if (byPlayer) this.kills++;
          this.objectivesDestroyed++;
          this.game.fx.burst(t.pos, 0x70e8ff, 34, 18, { life: 0.65, gravity: 0 });
          this.game.hud.toast(`${t.name} Disabled with Ion Cannon!`, '#64dcff');
        }
      } else {
        if (byPlayer) {
          this.game.hud.notifyHitConfirm(false, '#ffaa44');
          if (this.ionHintCD <= 0) {
            this.ionHintCD = 3.2;
            this.game.hud.toast('ION REQUIRED: Fire Ion Cannon (R / L1+R1) to disable Shuttle!', '#64dcff');
          }
        }
        t.hp = Math.max(25, t.hp - dmg * 0.15);
        this.game.fx.burst(hitPos, 0xffaa44, 6, 8, { life: 0.24, gravity: 0 });
      }
      return;
    }

    const mult = isIon ? Math.max(1.2, ionSec * 0.35) : 1.0;
    t.hp -= dmg * mult;
    this.game.fx.burst(hitPos, isIon ? 0x64dcff : 0xffaa44, 9, 10, { life: 0.3, gravity: 0 });
    const killed = t.hp <= 0;
    if (byPlayer) this.game.hud.notifyHitConfirm(killed, isIon ? '#64dcff' : undefined);
    if (killed) {
      t.alive = false;
      t.target.alive = false;
      t.group.visible = false;
      if (byPlayer) this.kills++;
      this.objectivesDestroyed++;
      const sc = t.scale >= 250 ? 4.2 : t.scale >= 120 ? 2.8 : 1.8;
      this.game.fx.explosion(t.pos, sc);
      this.game.audio.spaceExplosion(sc, t.pos);
    }
  }

  private damageFighter(
    f: RogueFighter,
    dmg: number,
    hitPos: THREE.Vector3,
    byPlayer: boolean,
    isIon: boolean,
    ionSec = 4.5,
  ): void {
    if (!f.alive) return;
    if (isIon) {
      f.ionDisabledT = Math.max(f.ionDisabledT, ionSec);
    }
    const mult = f.ionDisabledT > 0 ? 1.8 : 1.0;
    f.hp -= dmg * mult;
    this.game.fx.burst(hitPos, isIon ? 0x64dcff : 0xff9a44, 7, 8, { life: 0.26, gravity: 0 });
    const killed = f.hp <= 0;
    if (byPlayer) this.game.hud.notifyHitConfirm(killed, isIon ? '#64dcff' : undefined);
    if (killed) {
      f.alive = false;
      f.target.alive = false;
      f.group.visible = false;
      if (byPlayer) this.kills++;
      this.game.fx.spawnFlipbook(f.pos, 16, 'tie', 0.56);
      this.game.fx.explosion(f.pos, 1.35);
      this.game.audio.spaceExplosion(1.35, f.pos);
    }
  }

  checkBoltHit(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (!this.active || b.team !== 'player') return false;
    const extra = b.kind === 'missile' ? 11.5 : 3.8;
    for (const f of this.fighters) {
      if (!f.alive) continue;
      if (distPointSeg3(f.pos, from, to).d <= f.radius + extra) {
        if (b.kind === 'missile') this.game.fx.explosion(f.pos, 1.5);
        this.damageFighter(f, b.damage, to, true, !!b.isIon, b.ionDisableSec ?? 4.5);
        return true;
      }
    }
    for (const t of this.targets) {
      if (!t.alive) continue;
      if (distPointSeg3(t.pos, from, to).d <= t.radius + extra) {
        if (b.kind === 'missile') this.game.fx.explosion(to, 1.7);
        this.damageTarget(t, b.damage, to, true, !!b.isIon, b.ionDisableSec ?? 4.5);
        return true;
      }
    }
    return false;
  }

  bestTarget(origin: THREE.Vector3, fwd: THREE.Vector3, maxRange = 2200, minDot = 0.22): SpaceTarget | null {
    let best: SpaceTarget | null = null;
    let bestScore = -1e9;
    const maxSq = maxRange * maxRange;
    const check = (t: SpaceTarget, prio: number) => {
      if (!t.alive) return;
      const dSq = t.pos.distanceToSquared(origin);
      if (dSq > maxSq || dSq < 4) return;
      const d = Math.sqrt(dSq);
      _v1.copy(t.pos).sub(origin).divideScalar(d);
      const dot = _v1.dot(fwd);
      if (dot < minDot) return;
      const score = dot * 2 + prio - d / maxRange;
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    };
    for (const t of this.targets) {
      const unlocked = this.spec.modeKind === 'canyon_run' || t.stage <= this.stage;
      check(t.target, unlocked ? 0.36 : -0.25);
    }
    for (const f of this.fighters) check(f.target, 0.16);
    return best;
  }

  leadPoint(
    origin: THREE.Vector3,
    fwd: THREE.Vector3,
    boltSpeed: number,
  ): { target: SpaceTarget; point: THREE.Vector3; angle: number } | null {
    const t = this.bestTarget(origin, fwd, 2000, 0.48);
    if (!t) return null;
    const dist = origin.distanceTo(t.pos);
    const pt = t.pos.clone();
    if (t.vel) pt.addScaledVector(t.vel, clamp(dist / Math.max(100, boltSpeed), 0, 1.5));
    const dirToLead = pt.clone().sub(origin).normalize();
    const angle = Math.acos(clamp(fwd.dot(dirToLead), -1, 1));
    return { target: t, point: pt, angle };
  }

  getEnemyTargets(): SpaceTarget[] {
    if (!this.active) return [];
    const out: SpaceTarget[] = [];
    for (const t of this.targets) if (t.alive) out.push(t.target);
    for (const f of this.fighters) if (f.alive) out.push(f.target);
    return out;
  }

  visitEnemyShips(cb: (pos: THREE.Vector3, vel: THREE.Vector3, hitRadius: number, chasingPlayer: boolean) => void): void {
    if (!this.active) return;
    for (const f of this.fighters) {
      if (f.alive) cb(f.pos, f.vel, f.radius, true);
    }
    for (const t of this.targets) {
      if (t.alive) cb(t.pos, t.vel, t.radius, false);
    }
  }

  getRadarContacts(): SpaceRadarContact[] {
    const out: SpaceRadarContact[] = [];
    out.push({ pos: this.repairBayPos, team: 'ally', name: 'REPAIR BAY' });
    if (this.forwardRepairBayPos) {
      out.push({ pos: this.forwardRepairBayPos, team: 'ally', name: 'FORWARD REPAIR' });
    }
    if (this.stage === 3) {
      out.push({ pos: this.extractPos, team: 'ally', name: 'HYPERSPACE EXTRACT' });
    }
    for (const wm of this.wingmen) out.push({ pos: wm.pos, team: 'ally', name: wm.name });
    for (const t of this.targets) {
      if (t.alive) out.push({ pos: t.pos, team: 'capital', name: t.name });
    }
    for (const f of this.fighters) {
      if (f.alive) out.push({ pos: f.pos, team: 'enemy', name: f.name });
    }
    return out;
  }

  getObjective(): RogueObjective {
    const liveTargets = this.targets.filter((t) => t.alive);
    const liveFighters = this.fighters.filter((f) => f.alive);
    const nextGate = this.gates.find((g) => !g.cleared) ?? null;

    if (this.completed) {
      return {
        stage: 3,
        totalStages: 4,
        title: `${this.spec.shortTitle} Victory (${this.medal ?? 'BRONZE'} Medal)`,
        detail: `Mission Complete in ${Math.round(this.elapsed)}s | Kills: ${this.kills}`,
        waypoint: null,
        completed: true,
        failed: false,
        medal: this.medal,
        extractionActive: false,
        objectivesDestroyed: this.objectivesDestroyed,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
        missionTitle: this.spec.title,
        planetName: this.spec.planetName,
      };
    }

    if (this.stage === 3) {
      return {
        stage: 3,
        totalStages: 4,
        title: 'Fly to Golden Hyperspace Extraction Ring',
        detail: `${this.spec.planetName} clear! Enter Extraction Ring | Kills: ${this.kills}`,
        waypoint: this.extractPos,
        completed: false,
        failed: false,
        medal: null,
        extractionActive: true,
        objectivesDestroyed: this.objectivesDestroyed,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
        missionTitle: this.spec.title,
        planetName: this.spec.planetName,
      };
    }

    if (this.spec.modeKind === 'canyon_run') {
      const doneGates = this.gates.length - this.gates.filter((g) => !g.cleared).length;
      if (nextGate) {
        return {
          stage: this.stage,
          totalStages: 4,
          title: `Beggar Canyon Gates (${doneGates}/${this.gates.length}) + ${liveTargets.length} Turrets`,
          detail: `Gold Target: < ${this.spec.medalThresholds.goldSec}s | Elapsed: ${Math.round(this.elapsed)}s`,
          waypoint: nextGate.pos,
          completed: false,
          failed: false,
          medal: null,
          extractionActive: false,
          objectivesDestroyed: this.objectivesDestroyed,
          kills: this.kills,
          deaths: this.deaths,
          elapsed: this.elapsed,
          missionTitle: this.spec.title,
          planetName: this.spec.planetName,
        };
      }
      return {
        stage: this.stage,
        totalStages: 4,
        title: `Clear Remaining Canyon Turrets (${liveTargets.length} Left)`,
        detail: `All ${this.gates.length} Gates Cleared! Destroy last turrets | Kills: ${this.kills}`,
        waypoint: liveTargets[0]?.pos ?? null,
        completed: false,
        failed: false,
        medal: null,
        extractionActive: false,
        objectivesDestroyed: this.objectivesDestroyed,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
        missionTitle: this.spec.title,
        planetName: this.spec.planetName,
      };
    }

    const activeTarget = liveTargets.find((t) => t.stage <= this.stage) ?? null;
    const doneCount = this.spec.targets.length - liveTargets.length;
    const primaryTip =
      this.spec.modeKind === 'ion_capture' && activeTarget?.requiresIon
        ? 'Use Ion Cannon (R / L1+R1) to disable Shuttle!'
        : `Phase ${this.stage + 1}/3 | Fighters: ${liveFighters.length} | Green Ring = Repair`;

    return {
      stage: this.stage,
      totalStages: 4,
      title: `${activeTarget ? activeTarget.name : 'Clear Imperial Squadron'} (${doneCount}/${this.spec.targets.length})`,
      detail: `${primaryTip} | Kills: ${this.kills}`,
      waypoint: activeTarget?.pos ?? liveFighters[0]?.pos ?? null,
      completed: false,
      failed: false,
      medal: null,
      extractionActive: false,
      objectivesDestroyed: this.objectivesDestroyed,
      kills: this.kills,
      deaths: this.deaths,
      elapsed: this.elapsed,
      missionTitle: this.spec.title,
      planetName: this.spec.planetName,
    };
  }
}
