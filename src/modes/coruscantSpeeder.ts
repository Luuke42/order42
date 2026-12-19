import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Game } from '../game';
import { PAD } from '../core/input';
import { clamp, damp, distPointSeg3, lerp, mulberry32 } from '../core/math';
import {
  attachStarshipMetalShader,
  cloneFotgModel,
  loadCoruscantBuildingTemplates,
  loadFotgModel,
  protectCustomShaderMaterial,
  protectCustomShaderObject,
} from '../entities/fotgModels';
import { buildRogueLiteFighterMesh } from '../entities/shipMeshes';
import { applyPbrSurface } from '../world/pbrMaterials';

export type CoruscantModeKind = 'chase' | 'freeroam';
export type AirspeederId = 'xj6' | 'koro2' | 'csf_patrol' | 'laat_guard';

export interface CoruscantModeMeta {
  id: CoruscantModeKind;
  name: string;
  subtitle: string;
  stats: string;
  accent: string;
}

export interface AirspeederSpec {
  id: AirspeederId;
  name: string;
  pilotName: string;
  role: string;
  weapons: string;
  accent: string;
  laserHex: number;
  cruiseSpeed: number;
  boostSpeed: number;
  minSpeed: number;
  turnRate: number;
  pitchRate: number;
  maxShield: number;
  boostCap: number;
  fireCD: number;
  boltDmg: number;
  uiStats: {
    speed: number;
    handling: number;
    stability: number;
    boost: number;
  };
}

export const CORUSCANT_MODES: CoruscantModeMeta[] = [
  {
    id: 'chase',
    name: 'Episode II: Zam Wesell Chase',
    subtitle: 'Midnight Senate Spires / 440 m Freefall Dive / Glowing Undercity Arteries / Outlander Neon',
    stats: 'Ep. II Night Pursuit | Cruisers, Holo Pillars & Fly-Through Tunnels | Blaster Takedown',
    accent: '#ffd24c',
  },
  {
    id: 'freeroam',
    name: 'Coruscant Skylanes: Infinite Free-Roam',
    subtitle: 'Midnight Ecumenopolis / 9-Tier Traffic / The Works Gas Flares / 5-Color Lower Districts',
    stats: 'Infinite Night Megacity | Capital Cruisers & Building Tunnels | Press G for Chase',
    accent: '#5ce8ff',
  },
];

export const AIRSPEEDER_ROSTER: AirspeederSpec[] = [
  {
    id: 'xj6',
    name: 'XJ-6 Hot-Rod Airspeeder',
    pilotName: 'Anakin & Obi-Wan',
    role: 'Open-Cockpit Sports Speeder',
    weapons: 'Overdrive Turbines / Twin Pursuit Blasters',
    accent: '#ffd23c',
    laserHex: 0x58ecff,
    cruiseSpeed: 114,
    boostSpeed: 178,
    minSpeed: 22,
    turnRate: 2.08,
    pitchRate: 1.76,
    maxShield: 115,
    boostCap: 100,
    fireCD: 0.105,
    boltDmg: 9.5,
    uiStats: { speed: 96, handling: 88, stability: 78, boost: 96 },
  },
  {
    id: 'koro2',
    name: 'Koro-2 Exodrive Speeder',
    pilotName: 'Zam Wesell',
    role: 'Crescent-Mandible Assassin Craft',
    weapons: 'Razor Turn Authority / Emerald Assassin Blasters',
    accent: '#62e88a',
    laserHex: 0x46ff78,
    cruiseSpeed: 110,
    boostSpeed: 172,
    minSpeed: 20,
    turnRate: 2.34,
    pitchRate: 1.90,
    maxShield: 100,
    boostCap: 95,
    fireCD: 0.092,
    boltDmg: 8.8,
    uiStats: { speed: 92, handling: 98, stability: 74, boost: 90 },
  },
  {
    id: 'csf_patrol',
    name: 'CSF Underworld Patrol',
    pilotName: 'Coruscant Security',
    role: 'Armored Police Pursuit Speeder',
    weapons: 'Reinforced Bumper Shield / Heavy Stun-Cannons',
    accent: '#ff5e58',
    laserHex: 0xff4c48,
    cruiseSpeed: 106,
    boostSpeed: 165,
    minSpeed: 22,
    turnRate: 1.94,
    pitchRate: 1.68,
    maxShield: 150,
    boostCap: 92,
    fireCD: 0.112,
    boltDmg: 11.5,
    uiStats: { speed: 86, handling: 84, stability: 96, boost: 88 },
  },
  {
    id: 'laat_guard',
    name: 'LAAT/i Coruscant Guard',
    pilotName: 'Coruscant Shock Troopers',
    role: 'Republic Patrol Gunship',
    weapons: 'Twin Chin Cannons / Patrol Searchlights',
    accent: '#ff4848',
    laserHex: 0x48ff72,
    cruiseSpeed: 108,
    boostSpeed: 170,
    minSpeed: 18,
    turnRate: 1.88,
    pitchRate: 1.65,
    maxShield: 195,
    boostCap: 100,
    fireCD: 0.098,
    boltDmg: 14.5,
    uiStats: { speed: 88, handling: 82, stability: 99, boost: 92 },
  },
];

export interface CoruscantStatus {
  active: boolean;
  modeKind: CoruscantModeKind;
  speederName: string;
  districtName: string;
  speedKmh: number;
  altitudeM: number;
  shieldPct: number;
  boostPct: number;
  boosting: boolean;
  nearMisses: number;
  gatesPassed: number;
  dronesDestroyed: number;
  elapsed: number;
  chaseStage: number;
  chaseTotalStages: number;
  chaseStageTitle: string;
  chaseDetail: string;
  zamDistM: number;
  zamHullPct: number;
  zamScreenPos: { x: number; y: number; vis: boolean } | null;
  loseTimer: number;
  completed: boolean;
  failed: boolean;
}

type BiomeKind = 'senate' | 'commercial' | 'outlander' | 'industrial';

interface SkybridgeCollider {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

interface ProceduralCouplingSpec {
  axis: 'x' | 'z'; // 'x' = beam spans along X across a Z-avenue; 'z' = beam spans along Z across an X-avenue
  cx: number;
  cz: number;
  y: number;
  span: number;
  seed: number;
}

interface HoloPillarSpec {
  pos: THREE.Vector3;
  radius: number;
  height: number;
  colorHex: number;
  seed: number;
}

interface BuildingTunnelSpec {
  key: string;
  axis: 'x' | 'z';
  cx: number;
  cy: number;
  cz: number;
  halfW: number;
  halfH: number;
  halfL: number;
}

interface ProceduralBlockData {
  gx: number;
  gz: number;
  biome: BiomeKind;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  pedestalTop: number;
  towers: { minX: number; maxX: number; minZ: number; maxZ: number; topY: number }[];
  bridges: SkybridgeCollider[];
  heroTowers: { variant: number; m: THREE.Matrix4; c: THREE.Color; useOct: boolean }[];
  boxes: { m: THREE.Matrix4; c: THREE.Color }[];
  octs: { m: THREE.Matrix4; c: THREE.Color }[];
  spires: THREE.Matrix4[];
  bridgeMats: THREE.Matrix4[];
  neons: { m: THREE.Matrix4; c: THREE.Color }[];
  pipes: { m: THREE.Matrix4; c: THREE.Color }[];
  tanks: { m: THREE.Matrix4; c: THREE.Color }[];
  flarePositions: THREE.Vector3[];
  holoPillars: HoloPillarSpec[];
  tunnel: BuildingTunnelSpec | null;
  coupling: ProceduralCouplingSpec | null;
  gatePos: THREE.Vector3 | null;
  gateYaw: number;
  dronePos: THREE.Vector3 | null;
  searchlightPos: THREE.Vector3 | null;
}

interface TrafficCar {
  axis: 'x' | 'z';
  dir: 1 | -1;
  avenueMod: number; // 0..11 within 2400 m toroidal window
  laneOffset: number;
  y: number;
  s: number;
  speed: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  nearMissCD: number;
}

interface LargeCruiser {
  axis: 'x' | 'z';
  dir: 1 | -1;
  avenueMod: number;
  laneOffset: number;
  y: number;
  s: number;
  speed: number;
  len: number;
  wid: number;
  hgt: number;
  nearMissCD: number;
}

interface PooledGasFlare {
  group: THREE.Group;
  pos: THREE.Vector3;
}

interface PooledHoloPillar {
  group: THREE.Group;
  outerMat: THREE.ShaderMaterial;
  innerMat: THREE.ShaderMaterial;
  ringMat: THREE.MeshBasicMaterial;
}

interface PooledBuildingTunnel {
  group: THREE.Group;
  activeSpec: BuildingTunnelSpec | null;
}

interface PooledBoostGate {
  key: string;
  pos: THREE.Vector3;
  mesh: THREE.Group;
}

interface PooledPowerCoupling {
  group: THREE.Group;
  coreBeam: THREE.Mesh;
  coronaBeam: THREE.Mesh;
  arcLineA: THREE.Line;
  arcLineB: THREE.Line;
  activeSpec: ProceduralCouplingSpec | null;
}

interface SpeederBolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  damage: number;
  fromPlayer: boolean;
}

interface PooledDrone {
  key: string;
  group: THREE.Group;
  pos: THREE.Vector3;
  basePos: THREE.Vector3;
  hp: number;
  phase: number;
  active: boolean;
}

const GRID_PITCH = 200;
const TRAFFIC_SPAN = 2400; // 12 avenues * 200 m toroidal traffic window around player
const TRAFFIC_HALF = TRAFFIC_SPAN * 0.5;
const FOG_BASE_Y = -238; // Deep base submerged inside opaque canyon floor fog
const FOG_FLOOR_MIN_Y = -204; // Soft repulsor buoyancy floor inside thick floor fog
const CEILING_Y = 585; // High above the 540 m Senate spire crowns (~800 m total vertical flight!)

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _e1 = new THREE.Euler();
const _m4 = new THREE.Matrix4();
const _sc = new THREE.Vector3();
const _zAxis = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);

function cellHash32(gx: number, gz: number, salt = 0): number {
  let h = (Math.imul(gx, 374761393) ^ Math.imul(gz, 668265263) ^ Math.imul(salt, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const n00 = (cellHash32(ix, iz, 11) & 0xffff) / 0xffff;
  const n10 = (cellHash32(ix + 1, iz, 11) & 0xffff) / 0xffff;
  const n01 = (cellHash32(ix, iz + 1, 11) & 0xffff) / 0xffff;
  const n11 = (cellHash32(ix + 1, iz + 1, 11) & 0xffff) / 0xffff;
  return lerp(lerp(n00, n10, ux), lerp(n01, n11, ux), uz);
}

interface DistrictPalette {
  id: number;
  hex: number;
  r: number;
  g: number;
  b: number;
  colorName: string;
  label: string;
}

const DISTRICT_PALETTES: DistrictPalette[] = [
  { id: 0, hex: 0xff8a24, r: 1.0, g: 0.541, b: 0.141, colorName: 'Orange', label: 'Lower Galactic Arteries' },
  { id: 1, hex: 0xee2838, r: 0.933, g: 0.157, b: 0.220, colorName: 'Crimson', label: 'Foundry Sector' },
  { id: 2, hex: 0xff38b4, r: 1.0, g: 0.220, b: 0.706, colorName: 'Pink', label: 'Outlander Quarter' },
  { id: 3, hex: 0x289cff, r: 0.157, g: 0.612, b: 1.0, colorName: 'Blue', label: 'Midnight Concourse' },
  { id: 4, hex: 0x28e878, r: 0.157, g: 0.910, b: 0.471, colorName: 'Green', label: 'Bio-Works Trench' },
];

function getDistrictPaletteAt(gx: number, gz: number): DistrictPalette {
  const cx = gx * GRID_PITCH + 100;
  const cz = gz * GRID_PITCH + 100;
  const px = cx / 560 + 0.25 * Math.sin(cz * 0.0022);
  const pz = cz / 560 + 0.25 * Math.cos(cx * 0.0022);
  const ix = Math.floor(px);
  const iz = Math.floor(pz);
  const idx = (((ix + iz * 2) % 5) + 5) % 5;
  return DISTRICT_PALETTES[idx];
}

/**
 * Shared GLSL 5-Color Lower-Level District Variation + Subtle Undercity Ground Haze.
 * Keeps deep chasms crystal-clear so the glowing golden-orange street grid and multi-tier
 * traffic rivers shine up cleanly from y = -238 m!
 */
const GLSL_FLOOR_FOG_FUNCS = `
vec3 corDistrictPalette(float idx) {
  if (idx < 0.5) return vec3(1.000, 0.541, 0.141); // Orange / Amber (#ff8a24)
  if (idx < 1.5) return vec3(0.933, 0.157, 0.220); // Reddish / Crimson (#ee2838)
  if (idx < 2.5) return vec3(1.000, 0.220, 0.706); // Pink / Magenta (#ff38b4)
  if (idx < 3.5) return vec3(0.157, 0.612, 1.000); // Blue / Cyan (#289cff)
  return vec3(0.157, 0.910, 0.471);                // Green / Emerald (#28e878)
}
float corDistrictIdx(vec2 c) {
  return floor(mod(mod(c.x + c.y * 2.0, 5.0) + 5.0, 5.0));
}
vec3 corDistrictColor(vec2 xz) {
  vec2 p = xz / 560.0 + 0.25 * vec2(sin(xz.y * 0.0022), cos(xz.x * 0.0022));
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = smoothstep(0.22, 0.78, f);
  vec3 c00 = corDistrictPalette(corDistrictIdx(i));
  vec3 c10 = corDistrictPalette(corDistrictIdx(i + vec2(1.0, 0.0)));
  vec3 c01 = corDistrictPalette(corDistrictIdx(i + vec2(0.0, 1.0)));
  vec3 c11 = corDistrictPalette(corDistrictIdx(i + vec2(1.0, 1.0)));
  return mix(mix(c00, c10, u.x), mix(c01, c11, u.x), u.y);
}
vec3 corFloorFogColor(vec3 wp) {
  vec3 dCol = corDistrictColor(wp.xz);
  vec3 warmAmber = vec3(0.115, 0.056, 0.024);
  return mix(warmAmber, dCol * 0.20 + vec3(0.020, 0.014, 0.026), 0.46);
}
float corFloorFogAmount(float worldY) {
  float f = 1.0 - smoothstep(-238.0, -205.0, worldY);
  return clamp(f * 0.22, 0.0, 0.22);
}
`;

/**
 * Custom GLSL Episode II Midnight Coruscant Megatower Shader:
 * - Dark brooding midnight durasteel/gunmetal monolith facades with fluted ribs & spandrels
 * - Crisp high-contrast illuminated window clusters, mechanical truss bands & thin glowing trim strips
 * - 5-color lower-canyon district bounce illumination (y < +45 m) & industrial rust-steel warmth
 * - Clear deep canyon visibility all the way down to the glowing undercity street network
 */
function createCoruscantTowerMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.46,
    metalness: 0.26,
  });
  protectCustomShaderMaterial(mat);
  mat.customProgramCacheKey = () => 'coruscant-megacity-aaa-v5';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vCorWorldPos;
        varying vec3 vCorWorldNrm;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 corWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          corWp = instanceMatrix * corWp;
        #endif
        corWp = modelMatrix * corWp;
        vCorWorldPos = corWp.xyz;
        vec3 corWn = objectNormal;
        #ifdef USE_INSTANCING
          corWn = mat3(instanceMatrix) * corWn;
        #endif
        vCorWorldNrm = normalize(mat3(modelMatrix) * corWn);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vCorWorldPos;
        varying vec3 vCorWorldNrm;
        float corHash2(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }
        ${GLSL_FLOOR_FOG_FUNCS}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 cN = normalize(vCorWorldNrm);
        float uWall = abs(cN.x) > abs(cN.z) ? vCorWorldPos.z : vCorWorldPos.x;
        // Architectural fluted durasteel ribbing & spandrel ledges
        float flute = 0.78 + 0.22 * sin(uWall * 2.32);
        float ledge = 0.84 + 0.16 * step(0.82, fract(vCorWorldPos.y / 2.05));
        vec3 baseHull = diffuseColor.rgb * vec3(0.075, 0.095, 0.140) * flute * ledge;
        // Subtle warm rust/gunmetal steel shift on industrial blocks
        float rustHint = smoothstep(1.06, 1.24, diffuseColor.r / max(0.001, diffuseColor.b));
        baseHull = mix(baseHull, baseHull * vec3(1.26, 0.94, 0.78) + vec3(0.018, 0.008, 0.004), rustHint);
        // Subtle cold midnight moonlit edge + warm sunset-amber rim on tallest spires
        float nightCrownRim = max(0.0, dot(cN, normalize(vec3(-0.78, 0.16, -0.60))));
        float nightCrown = smoothstep(160.0, 480.0, vCorWorldPos.y);
        baseHull += nightCrown * (vec3(0.014, 0.022, 0.044) * max(0.0, cN.y * 0.5 + 0.5) + vec3(0.055, 0.026, 0.012) * nightCrownRim);
        // 5-Color lower-level district bounce illumination below y = +45 m
        float deepBounce = 1.0 - smoothstep(-215.0, 45.0, vCorWorldPos.y);
        vec3 distCol = corDistrictColor(vCorWorldPos.xz);
        baseHull += deepBounce * distCol * 0.17;
        diffuseColor.rgb = baseHull;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        vec3 wN = normalize(vCorWorldNrm);
        float wallMask = 1.0 - smoothstep(0.45, 0.75, abs(wN.y));
        vec3 distColEm = corDistrictColor(vCorWorldPos.xz);
        float lowerZone = 1.0 - smoothstep(-210.0, 45.0, vCorWorldPos.y);
        if (wallMask > 0.01) {
          float uCoord = abs(wN.x) > abs(wN.z) ? vCorWorldPos.z : vCorWorldPos.x;
          float vCoord = vCorWorldPos.y;
          vec2 bSeed = floor(vCorWorldPos.xz / 42.0);
          float styleHash = corHash2(bSeed);

          // View-dependent interior room parallax for recessed glass depth
          vec3 corViewDirW = normalize(cameraPosition - vCorWorldPos);
          float uPar = uCoord + (abs(wN.x) > abs(wN.z) ? corViewDirW.z : corViewDirW.x) * 0.34;
          float vPar = vCoord + corViewDirW.y * 0.34;

          // Monumental 200-story scale: 1.38 m bay width x 2.08 m story height
          vec2 cell = vec2(uPar / 1.38, vPar / 2.08);
          vec2 cellId = floor(cell);
          vec2 cellUv = fract(cell);

          // Major structural pier every 10 bays & dark mechanical truss floor every 14 stories
          float pier = step(0.8, mod(cellId.x, 10.0)) * (1.0 - step(9.2, mod(cellId.x, 10.0)));
          float mechFloor = step(13.0, mod(cellId.y, 14.0));

          // Alternate between crisp individual casements and sleek horizontal office ribbons per building
          float xMargin = styleHash > 0.52 ? 0.06 : 0.17;
          float paneX = smoothstep(xMargin, xMargin + 0.06, cellUv.x) * (1.0 - smoothstep(1.0 - xMargin - 0.06, 1.0 - xMargin, cellUv.x));
          float paneY = smoothstep(0.20, 0.28, cellUv.y) * (1.0 - smoothstep(0.76, 0.84, cellUv.y));
          float pane = paneX * paneY * pier * (1.0 - mechFloor);

          // Clustered horizontal office suites (~30% crisp midnight occupancy)
          vec2 suiteId = vec2(floor(cellId.x / 4.0), cellId.y);
          float hSuite = corHash2(suiteId + bSeed * 11.3);
          float hRoom = corHash2(cellId + bSeed * 17.9);
          float hFloor = corHash2(vec2(cellId.y * 0.41, bSeed.x * 3.0 + bSeed.y * 9.0));
          float lit = step(0.50, hSuite) * step(0.28, hRoom) * step(0.20, hFloor);

          // Interior room ceiling-to-floor lighting falloff
          float roomGrad = 0.62 + 0.58 * cellUv.y;

          vec3 warmTungsten = vec3(1.58, 1.06, 0.52);
          vec3 crispWhite = vec3(1.42, 1.48, 1.62);
          vec3 senateGold = vec3(1.80, 0.88, 0.30);
          vec3 holoCyan = vec3(0.45, 1.18, 1.68);

          float tonePick = corHash2(suiteId * 1.9 + 3.7);
          vec3 roomCol = mix(warmTungsten, holoCyan, smoothstep(0.54, 0.86, tonePick));
          if (tonePick > 0.32 && tonePick < 0.44) roomCol = crispWhite;
          if (hRoom > 0.86) roomCol = senateGold;

          // Lower-canyon district-colored illuminated floors & neon suites
          float distSuite = lowerZone * step(0.62, hFloor);
          roomCol = mix(roomCol, distColEm * 1.65, distSuite);

          // Crisp thin architectural trim strip on mechanical floors (tinted by district in lower levels)
          float strip = mechFloor * smoothstep(0.42, 0.50, cellUv.y) * (1.0 - smoothstep(0.54, 0.62, cellUv.y));
          vec3 upperStrip = mix(vec3(0.38, 1.02, 1.62), vec3(1.65, 0.96, 0.34), styleHash);
          vec3 stripCol = mix(upperStrip, distColEm * 1.68, lowerZone * 0.88);

          float vDist = length(vViewPosition);
          float fineFade = 1.0 - smoothstep(280.0, 1420.0, vDist);
          vec3 fineGlow = roomCol * (pane * lit * roomGrad * (0.56 + 0.74 * hRoom)) + stripCol * (strip * (0.78 + 0.45 * lowerZone));
          vec3 farGlow = mix(warmTungsten, distColEm * 1.25, lowerZone * 0.65) * (0.14 + 0.08 * sin(vCoord * 0.18));

          // Soft colored lower-district atmospheric up-bounce + vertical edge neon strips on hero towers
          vec3 wallBounce = distColEm * lowerZone * (0.095 + 0.055 * (1.0 - smoothstep(-230.0, -110.0, vCoord)));
          float cornerBeacon = step(0.955, abs(sin(uCoord * 0.072))) * smoothstep(25.0, 140.0, vCoord);
          vec3 cornerGlow = mix(vec3(0.32, 0.88, 1.35), vec3(1.45, 0.72, 0.24), styleHash) * cornerBeacon * 0.42;

          totalEmissiveRadiance += (mix(farGlow, fineGlow, fineFade) + wallBounce + cornerGlow) * wallMask;
        } else {
          // Glowing Coruscant rooftop landing pad rings, H-deck markings & aviation beacons on dark roofs
          vec2 padUv = fract(vCorWorldPos.xz / 18.0) - 0.5;
          float padR = length(padUv);
          float padRing = (1.0 - smoothstep(0.015, 0.042, abs(padR - 0.34)));
          float padCross = step(abs(padUv.x), 0.14) * step(abs(abs(padUv.y) - 0.08), 0.025)
                         + step(abs(padUv.x), 0.025) * step(abs(padUv.y), 0.16);
          float padGlow = clamp(padRing + clamp(padCross, 0.0, 1.0) * 0.75, 0.0, 1.0);
          vec3 padTint = mix(vec3(0.32, 0.85, 1.25), vec3(1.35, 0.88, 0.30), step(0.5, fract(vCorWorldPos.x * 0.02)));
          totalEmissiveRadiance += mix(padTint, distColEm * 1.35, lowerZone * 0.65) * padGlow * 0.68;
        }`,
      )
      .replace(
        '#include <fog_fragment>',
        `float corFlFog = corFloorFogAmount(vCorWorldPos.y);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, corFloorFogColor(vCorWorldPos), corFlFog);
        #include <fog_fragment>`,
      );
  };
  return mat;
}

function applyHeightFloorFog(mat: THREE.Material, cacheKey: string) {
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFfWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 ffWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          ffWp = instanceMatrix * ffWp;
        #endif
        ffWp = modelMatrix * ffWp;
        vFfWorldPos = ffWp.xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFfWorldPos;
        ${GLSL_FLOOR_FOG_FUNCS}`,
      )
      .replace(
        '#include <fog_fragment>',
        `float ffAmt = corFloorFogAmount(vFfWorldPos.y);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, corFloorFogColor(vFfWorldPos), ffAmt);
        #include <fog_fragment>`,
      );
  };
}

/**
 * Custom 360-degree Episode II Coruscant at Night Sky Dome:
 * - Deep pitch-midnight zenith & faint dark nocturnal cloud bands underlit by the ecumenopolis
 * - Subtle warm distant megacity rim glow (zero bright sunset sun-disc!)
 * - High-contrast dark megatower silhouettes (plus 5-Spire Jedi Temple & Senate Rotunda) with pinpoint window clusters
 * - Dark amber-tinted canyon nadir seamlessly matching the glowing undercity street grid
 */
function createCoruscantSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(9500, 56, 36);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uTime: { value: 0 } },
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

      float h1(float n) { return fract(sin(n) * 43758.5453123); }
      float h2(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x),
          mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float fbmCloud(vec2 p) {
        mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
        float v = 0.0;
        float a = 0.52;
        for (int i = 0; i < 4; i++) {
          v += a * vnoise(p);
          p = m * p * 2.06 + vec2(1.7, -2.3);
          a *= 0.48;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;

        // Cinematic Coruscant sunset-amber horizon transitioning into twilight indigo & starlit midnight zenith
        vec3 floorNadir = vec3(0.068, 0.030, 0.016);
        vec3 horizonFog = vec3(0.240, 0.115, 0.078);
        vec3 midSky     = vec3(0.036, 0.052, 0.118);
        vec3 zenith     = vec3(0.006, 0.011, 0.032);

        vec3 col = mix(horizonFog, midSky, smoothstep(-0.01, 0.32, y));
        col = mix(col, zenith, smoothstep(0.26, 0.84, y));
        col = mix(floorNadir, col, smoothstep(-0.24, 0.03, y));

        // Low western Coruscant dusk sun scatter + warm distant megacity rim glow
        vec3 sunDir = normalize(vec3(-0.78, 0.065, -0.62));
        float mu = max(dot(d, sunDir), 0.0);
        col += vec3(0.95, 0.44, 0.18) * pow(mu, 4.5) * 0.24;
        col += vec3(1.00, 0.78, 0.46) * pow(mu, 48.0) * 0.42;

        float az = atan(d.z, d.x);
        float horizonBand = exp(-abs(y - 0.025) * 12.0);
        float cityPulse = 0.65 + 0.35 * sin(az * 3.0 + 1.1) * cos(az * 2.0 - 0.7);
        col += mix(vec3(0.10, 0.08, 0.18), vec3(0.26, 0.12, 0.05), cityPulse) * horizonBand * 0.78;

        // Luminous backlit sunset-amber & violet Coruscant cloud banks
        if (y > 0.004 && y < 0.52) {
          vec2 cUv = (d.xz / (y + 0.14)) * vec2(0.42, 0.76) + vec2(uTime * 0.0042, -uTime * 0.0025);
          float warp = fbmCloud(cUv * 0.72);
          float c1 = fbmCloud(cUv * 1.65 + vec2(warp * 1.10, -warp * 0.85));
          float c2 = fbmCloud(cUv * 3.7 - vec2(warp * 0.65, warp * 0.85));
          float cloudShape = smoothstep(0.40, 0.78, c1 * 0.64 + c2 * 0.36);
          float altMask = smoothstep(0.008, 0.065, y) * (1.0 - smoothstep(0.24, 0.50, y));
          vec3 cloudShadow = vec3(0.022, 0.026, 0.056);
          vec3 cloudUnderlit = vec3(0.16, 0.085, 0.065) + vec3(0.32, 0.16, 0.06) * pow(mu, 2.5) * smoothstep(0.46, 0.86, c2);
          vec3 cCol = mix(cloudShadow, cloudUnderlit, smoothstep(0.34, 0.76, c1));
          col = mix(col, cCol, cloudShape * altMask * 0.72);
        }

        // Crisp multi-magnitude nocturnal stars across upper midnight sky
        if (y > 0.16) {
          vec2 sg = d.xz / max(0.22, y + 0.16) * 265.0;
          vec2 cell = floor(sg);
          vec2 f = fract(sg) - 0.5;
          float sh = h2(cell);
          if (sh > 0.982) {
            float starCore = exp(-dot(f, f) * 38.0);
            float tw = 0.62 + 0.38 * sin(uTime * 2.1 + sh * 95.0);
            vec3 sTint = sh > 0.995 ? vec3(1.0, 0.90, 0.72) : vec3(0.76, 0.88, 1.0);
            col += sTint * starCore * smoothstep(0.16, 0.52, y) * tw * (sh > 0.995 ? 1.45 : 0.82);
          }
        }

        // High-contrast dark megatower horizon skyline + 5-Spire Jedi Temple + Galactic Senate Rotunda
        float uAz = (az + 3.14159265) / 6.2831853;

        float secFar = floor(uAz * 340.0);
        float hFar = h1(secFar * 13.7 + 4.1);
        float topFar = 0.028 + pow(hFar, 2.35) * 0.108;

        // Landmark silhouettes integrated into far skyline
        float dTemple = abs(az - 0.75);
        float isTemple = 0.0;
        if (dTemple < 0.115) {
          float zigg = (1.0 - smoothstep(0.038, 0.11, dTemple)) * 0.048;
          float cSpire = (1.0 - smoothstep(0.0035, 0.0095, dTemple)) * 0.132;
          float oSpire1 = (1.0 - smoothstep(0.0032, 0.0085, abs(dTemple - 0.032))) * 0.102;
          float oSpire2 = (1.0 - smoothstep(0.0028, 0.0075, abs(dTemple - 0.056))) * 0.086;
          float tH = zigg + max(cSpire, max(oSpire1, oSpire2));
          if (tH > topFar) {
            topFar = tH;
            isTemple = 1.0;
          }
        }
        float dSenate = abs(az + 0.95);
        if (dSenate < 0.135) {
          float dome = sqrt(max(0.0, 1.0 - pow(dSenate / 0.125, 2.0))) * 0.058;
          float collar = (1.0 - smoothstep(0.09, 0.135, dSenate)) * 0.022;
          topFar = max(topFar, max(dome, collar));
        }

        if (y > -0.09 && y < topFar) {
          vec3 farSil = vec3(0.012, 0.015, 0.030);
          float wRow = floor(y * 560.0);
          float farWin = step(0.58, fract(y * 560.0)) * step(0.50, h1(secFar + wRow * 5.3));
          float tone = h1(secFar * 2.1 + wRow * 1.7);
          vec3 fwCol = tone > 0.76 ? vec3(0.42, 0.92, 1.25) : tone > 0.42 ? vec3(1.15, 0.80, 0.34) : vec3(0.96, 0.96, 1.0);
          farSil += fwCol * farWin * (0.34 + 0.28 * isTemple);
          col = mix(col, farSil, smoothstep(-0.09, -0.005, y) * 0.94);
        }

        // Mid-ground dark stepped arcology monoliths with crisp pinpoint window clusters
        float secMid = floor(uAz * 210.0 + 0.37);
        float hMid = h1(secMid * 29.3 + 9.7);
        float crownTaper = smoothstep(0.18, 0.82, abs(fract(uAz * 210.0 + 0.37) - 0.5) * 2.0);
        float topMid = (0.016 + pow(hMid, 1.95) * 0.080 - crownTaper * 0.012) * step(0.24, hMid);
        if (y > -0.09 && y < topMid) {
          vec3 midSil = vec3(0.007, 0.010, 0.021);
          float mRow = floor(y * 460.0);
          float midWin = step(0.50, fract(y * 460.0)) * step(0.42, h1(secMid * 3.7 + mRow * 7.1));
          float mTone = h1(secMid * 4.3 + mRow * 2.9);
          vec3 wCol = mTone > 0.74 ? vec3(0.36, 0.88, 1.32) : mTone > 0.36 ? vec3(1.22, 0.78, 0.28) : vec3(1.0, 0.98, 0.92);
          midSil += wCol * midWin * 0.56;
          col = mix(col, midSil, smoothstep(-0.09, 0.002, y));
        }

        // Multi-altitude distant nocturnal airspeeder skylane traffic ribbons
        for (int li = 0; li < 4; li++) {
          float fl = float(li);
          float laneY = 0.014 + fl * 0.021 + 0.007 * sin(az * (2.0 + fl) + fl * 1.7);
          float laneBand = exp(-abs(y - laneY) * 340.0);
          float pulse = smoothstep(0.32, 0.94, sin(az * (64.0 + fl * 22.0) + uTime * (1.8 - fl * 0.7) * (mod(fl, 2.0) > 0.5 ? -1.0 : 1.0)));
          vec3 tCol = mod(fl, 2.0) > 0.5 ? vec3(1.15, 0.26, 0.16) : vec3(1.18, 0.84, 0.36);
          col += tCol * laneBand * (0.18 + 0.52 * pulse);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Episode II Luminous Undercity Arterial Street Network at y = FOG_BASE_Y (-238 m):
 * Single crisp ground-plane shader locked horizontally to camera XZ rendering:
 * - Dark chamfered city-block islands (#0a0808)
 * - Multi-width golden-orange & molten-amber arterial avenues, branching cross-streets,
 *   curved interchange ramps, and circular plaza roundabouts (#ff9c34, #ffd870, #ff6c1c)
 * - Animated pinpoint vehicle light beads streaming along bottom arteries
 * - Subtle 5-color district tint blending (corDistrictColor) on junctions & sub-decks
 */
function createGlowingUndercityFloorGroup(): { group: THREE.Group; materials: THREE.ShaderMaterial[] } {
  const group = new THREE.Group();
  const baseGeo = new THREE.PlaneGeometry(6600, 6600).rotateX(-Math.PI / 2);
  const baseMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      varying vec3 vWp;
      varying float vCamDist;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWp = wp.xyz;
        vec4 vp = viewMatrix * wp;
        vCamDist = length(vp.xyz);
        gl_Position = projectionMatrix * vp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vWp;
      varying float vCamDist;
      ${GLSL_FLOOR_FOG_FUNCS}

      float h2(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      void main() {
        vec2 p = vWp.xz;
        vec3 dCol = corDistrictColor(p);

        // Local coordinates relative to 200 m avenue intersections (0,0) and block centers (100,100)
        vec2 cellPos = mod(p + 100.0, 200.0) - 100.0;
        vec2 cellId = floor((p + 100.0) / 200.0);
        float ax = abs(cellPos.x);
        float az = abs(cellPos.y);

        // Dark chamfered city-block island base (#0a0808)
        vec3 col = vec3(0.039, 0.031, 0.031);

        // Subtle micro-vent & rooftop skylight pins on dark lower city blocks
        vec2 subCell = fract(p / 14.0);
        float microPin = step(0.86, h2(floor(p / 14.0))) * step(0.35, subCell.x) * step(subCell.x, 0.65) * step(0.35, subCell.y) * step(subCell.y, 0.65);
        col += mix(vec3(0.42, 0.22, 0.08), dCol * 0.45, 0.45) * microPin * 0.45;

        // Branching secondary cross-streets every 50 m inside lower block decks
        float sx = abs(mod(p.x + 25.0, 50.0) - 25.0);
        float sz = abs(mod(p.y + 25.0, 50.0) - 25.0);
        float subRoad = max(1.0 - smoothstep(1.2, 4.4, sx), 1.0 - smoothstep(1.2, 4.4, sz));
        float subCore = max(1.0 - smoothstep(0.0, 1.35, sx), 1.0 - smoothstep(0.0, 1.35, sz));
        col += vec3(0.95, 0.42, 0.11) * subRoad * 0.34;
        col += mix(vec3(1.0, 0.68, 0.26), dCol * 0.95, 0.32) * subCore * 0.42;

        // Primary 58 m canyon arterial avenues (molten amber outer aura -> golden-orange lanes -> hot center veins)
        float mainDist = min(ax, az);
        float aveAura = 1.0 - smoothstep(8.0, 34.0, mainDist);
        float aveDeck = 1.0 - smoothstep(2.0, 22.0, mainDist);
        float laneA = 1.0 - smoothstep(0.0, 2.2, abs(mainDist - 7.5));
        float laneB = 1.0 - smoothstep(0.0, 2.0, abs(mainDist - 15.5));
        float centerVein = 1.0 - smoothstep(0.0, 2.6, mainDist);

        // Chamfered diagonal interchange slip-ramps at corners of each intersection
        float cornerDiag = abs((ax + az) - 34.0);
        float rampMask = (1.0 - smoothstep(0.0, 3.2, cornerDiag)) * step(6.0, ax) * step(6.0, az) * step(ax, 30.0) * step(az, 30.0);

        // Circular plaza roundabouts centered on every 200 m intersection (k*200, m*200)
        float rInt = length(cellPos);
        float plazaOuter = 1.0 - smoothstep(0.0, 3.8, abs(rInt - 24.0));
        float plazaInner = 1.0 - smoothstep(0.0, 2.4, abs(rInt - 12.5));
        float plazaCore = 1.0 - smoothstep(0.0, 7.5, rInt);
        float plazaGlow = max(plazaOuter, plazaInner * 0.92);

        vec3 orangeGlow = vec3(1.00, 0.424, 0.110); // #ff6c1c
        vec3 amberGlow  = vec3(1.00, 0.612, 0.204); // #ff9c34
        vec3 goldHot    = vec3(1.00, 0.847, 0.439); // #ffd870

        col += orangeGlow * aveAura * 0.48;
        col += amberGlow * aveDeck * 0.46;
        col += goldHot * (centerVein * 0.62 + (laneA + laneB) * 0.56);
        col += amberGlow * rampMask * 0.85;
        col += mix(goldHot, dCol * 1.35, 0.28) * plazaGlow * 0.95;
        col += mix(amberGlow, dCol * 1.15, 0.45) * plazaCore * 0.55;

        // Animated pinpoint vehicle light beads streaming rapidly along bottom X & Z avenues
        // Z-avenues (along cellPos.y, lanes at cellPos.x = +-7.5 and +-15.5)
        float dirZ = cellPos.x >= 0.0 ? 1.0 : -1.0;
        float speedZ = abs(cellPos.x) > 11.5 ? 72.0 : 108.0;
        float beadTrackZ = p.y - dirZ * uTime * speedZ + cellId.x * 37.0;
        float bIdZ = floor(beadTrackZ / 16.0);
        float bUvZ = fract(beadTrackZ / 16.0);
        float beadZ = smoothstep(0.10, 0.26, bUvZ) * (1.0 - smoothstep(0.26, 0.52, bUvZ)) * step(0.32, h2(vec2(bIdZ, cellId.x + dirZ * 3.0)));
        float onLaneZ = max(1.0 - smoothstep(0.0, 2.1, abs(ax - 7.5)), 1.0 - smoothstep(0.0, 2.1, abs(ax - 15.5)));

        // X-avenues (along cellPos.x, lanes at cellPos.y = +-7.5 and +-15.5)
        float dirX = cellPos.y >= 0.0 ? 1.0 : -1.0;
        float speedX = abs(cellPos.y) > 11.5 ? 68.0 : 102.0;
        float beadTrackX = p.x - dirX * uTime * speedX + cellId.y * 53.0;
        float bIdX = floor(beadTrackX / 16.0);
        float bUvX = fract(beadTrackX / 16.0);
        float beadX = smoothstep(0.10, 0.26, bUvX) * (1.0 - smoothstep(0.26, 0.52, bUvX)) * step(0.32, h2(vec2(bIdX, cellId.y + dirX * 5.0)));
        float onLaneX = max(1.0 - smoothstep(0.0, 2.1, abs(az - 7.5)), 1.0 - smoothstep(0.0, 2.1, abs(az - 15.5)));

        // Rotating vehicle beads circling the plaza roundabouts
        float ang = atan(cellPos.y, cellPos.x);
        float ringBead = smoothstep(0.55, 0.96, sin(ang * 14.0 + uTime * 3.4 + cellId.x + cellId.y)) * plazaOuter;

        vec3 headBeadCol = vec3(1.65, 1.48, 1.05);
        vec3 tailBeadCol = vec3(1.70, 0.34, 0.14);
        col += mix(headBeadCol, tailBeadCol, step(0.0, cellPos.x)) * beadZ * onLaneZ * 1.15;
        col += mix(headBeadCol, tailBeadCol, step(0.0, cellPos.y)) * beadX * onLaneX * 1.15;
        col += headBeadCol * ringBead * 0.95;

        // Subtle 5-color district ambient glow on undercity plazas & sub-street cross-sections
        col += dCol * (aveAura * 0.14 + plazaGlow * 0.24 + subRoad * 0.08);

        // Smooth distance attenuation into dark midnight horizon
        float distFade = 1.0 - smoothstep(1650.0, 3150.0, vCamDist);
        col = mix(vec3(0.014, 0.018, 0.036), col, distFade);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const baseMesh = new THREE.Mesh(baseGeo, baseMat);
  baseMesh.position.y = FOG_BASE_Y;
  baseMesh.frustumCulled = false;
  group.add(baseMesh);
  return { group, materials: [baseMat] };
}

/**
 * Procedural Aurebesh-style neon ad texture for Cylindrical Hologram Pillars:
 * blocky galactic glyphs, chevron bands, speeder silhouettes, and crisp scanlines.
 */
function createHoloPillarTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 512;
  const g = cv.getContext('2d')!;
  g.clearRect(0, 0, 512, 512);

  // Horizontal framing borders
  g.fillStyle = 'rgba(255,255,255,0.82)';
  g.fillRect(0, 14, 512, 5);
  g.fillRect(0, 492, 512, 5);
  g.fillStyle = 'rgba(255,255,255,0.45)';
  g.fillRect(0, 128, 512, 3);
  g.fillRect(0, 368, 512, 3);

  // Rotating chevron speed bands near top & bottom
  g.fillStyle = 'rgba(255,255,255,0.78)';
  for (let i = 0; i < 16; i++) {
    const x = i * 32;
    g.beginPath();
    g.moveTo(x + 2, 42);
    g.lineTo(x + 18, 42);
    g.lineTo(x + 28, 62);
    g.lineTo(x + 18, 82);
    g.lineTo(x + 2, 82);
    g.lineTo(x + 12, 62);
    g.closePath();
    g.fill();

    g.beginPath();
    g.moveTo(x + 26, 412);
    g.lineTo(x + 10, 412);
    g.lineTo(x, 432);
    g.lineTo(x + 10, 452);
    g.lineTo(x + 26, 452);
    g.lineTo(x + 16, 432);
    g.closePath();
    g.fill();
  }

  // Stylized blocky Aurebesh-inspired neon glyph blocks (two rows)
  const drawGlyph = (gx: number, gy: number, w: number, h: number, kind: number) => {
    g.fillStyle = 'rgba(255,255,255,0.92)';
    const k = kind % 6;
    if (k === 0) {
      g.fillRect(gx, gy, w, 7);
      g.fillRect(gx, gy, 7, h);
      g.fillRect(gx + w - 8, gy + 12, 8, h - 12);
      g.fillRect(gx, gy + h * 0.5, w * 0.72, 6);
    } else if (k === 1) {
      g.beginPath();
      g.moveTo(gx, gy + h);
      g.lineTo(gx + w * 0.5, gy);
      g.lineTo(gx + w, gy + h);
      g.lineTo(gx + w - 9, gy + h);
      g.lineTo(gx + w * 0.5, gy + 14);
      g.lineTo(gx + 9, gy + h);
      g.closePath();
      g.fill();
      g.fillRect(gx + 4, gy + h - 8, w - 8, 6);
    } else if (k === 2) {
      g.fillRect(gx, gy, w, 7);
      g.fillRect(gx, gy + h - 7, w, 7);
      g.fillRect(gx + w * 0.35, gy, 8, h);
      g.fillRect(gx + w - 7, gy, 7, h * 0.42);
    } else if (k === 3) {
      g.fillRect(gx, gy, 8, h);
      g.fillRect(gx + w - 8, gy, 8, h);
      g.fillRect(gx, gy + 10, w, 6);
      g.fillRect(gx + 8, gy + h - 16, w - 16, 6);
    } else if (k === 4) {
      g.fillRect(gx, gy, w, 8);
      g.fillRect(gx + w - 9, gy, 9, h);
      g.fillRect(gx, gy + h * 0.48, w * 0.65, 7);
      g.fillRect(gx, gy + h - 7, w * 0.55, 7);
    } else {
      g.fillRect(gx + 4, gy, w - 8, 7);
      g.fillRect(gx, gy + 14, w, 7);
      g.fillRect(gx + w - 8, gy + 14, 8, h - 14);
      g.fillRect(gx, gy + h - 7, w - 10, 7);
    }
  };
  for (let i = 0; i < 11; i++) {
    drawGlyph(14 + i * 45, 146, 32, 54, i * 5 + 1);
    drawGlyph(14 + i * 45, 296, 32, 48, i * 7 + 3);
  }

  // Stylized glowing airspeeder / cruiser silhouette marquee band in middle
  g.fillStyle = 'rgba(255,255,255,0.90)';
  for (let i = 0; i < 3; i++) {
    const sx = 34 + i * 170;
    g.beginPath();
    g.moveTo(sx, 250);
    g.lineTo(sx + 56, 232);
    g.lineTo(sx + 122, 238);
    g.lineTo(sx + 136, 252);
    g.lineTo(sx + 108, 266);
    g.lineTo(sx + 26, 266);
    g.closePath();
    g.fill();
    // Speed streak lines trailing craft
    g.fillStyle = 'rgba(255,255,255,0.52)';
    g.fillRect(sx - 26, 244, 24, 4);
    g.fillRect(sx - 18, 256, 18, 3);
    g.fillStyle = 'rgba(255,255,255,0.90)';
  }

  // Crisp holographic horizontal scanlines
  g.fillStyle = 'rgba(0,0,0,0.28)';
  for (let y = 0; y < 512; y += 6) {
    g.fillRect(0, y, 512, 2);
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Animated additive Gas Flare Stack ShaderMaterial for Episode II "The Works" industrial chimneys:
 * fierce flickering yellow-white core, orange turbulent flame tongue, and rising glowing embers.
 */
function createGasFlareMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      varying vec2 vUv;
      varying float vSeed;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vSeed = fract(sin(dot(floor(wp.xz * 0.2), vec2(12.9898, 78.233))) * 43758.5453) * 62.83;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      varying float vSeed;

      float h2(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x),
          mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        float t = uTime * 3.8 + vSeed;
        float sway = sin(t * 1.4 + vUv.y * 5.2) * 0.14 * vUv.y;
        float x = (vUv.x - 0.5) * 2.0 + sway;
        float y = vUv.y;

        float turb = vnoise(vec2(x * 3.2, y * 4.5 - t * 1.65)) * 0.62
                   + vnoise(vec2(x * 6.5, y * 9.0 - t * 2.8)) * 0.38;

        // Tapered flame silhouette with flickering tongue height
        float flicker = 0.82 + 0.18 * sin(t * 4.7) * cos(t * 2.9);
        float maxW = (1.0 - pow(y, 0.82)) * (0.68 + 0.38 * turb) * flicker;
        float flameMask = (1.0 - smoothstep(maxW * 0.25, maxW, abs(x))) * smoothstep(0.0, 0.08, y) * (1.0 - smoothstep(0.58, 0.98, y));

        // Hot yellow-white core near chimney lip transitioning to deep orange tip
        float core = (1.0 - smoothstep(0.0, maxW * 0.48, abs(x))) * (1.0 - smoothstep(0.08, 0.56, y));
        vec3 outerOrange = vec3(1.55, 0.46, 0.06);
        vec3 midAmber    = vec3(1.85, 0.88, 0.18);
        vec3 hotCore     = vec3(2.20, 2.05, 1.35);
        vec3 col = mix(outerOrange, midAmber, clamp(turb * 1.2, 0.0, 1.0));
        col = mix(col, hotCore, core);

        // Rising orange ember sparks drifting above the flame tongue
        vec2 eg = vec2((vUv.x - 0.5) * 9.0, vUv.y * 14.0 - t * 2.6);
        vec2 eCell = floor(eg);
        vec2 eUv = fract(eg) - 0.5;
        float eh = h2(eCell + vec2(vSeed, 3.1));
        float ember = step(0.86, eh) * exp(-dot(eUv, eUv) * 26.0) * smoothstep(0.20, 0.55, y) * (1.0 - smoothstep(0.72, 1.0, y)) * (1.0 - smoothstep(0.25, 0.85, abs(x)));

        float alpha = clamp(flameMask * 0.92 + ember * 0.95, 0.0, 1.0);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col * flameMask + vec3(1.9, 0.82, 0.22) * ember, alpha);
      }
    `,
  });
}

/**
 * Builds detailed, gleaming 3D Star Wars Episode II Airspeeders:
 * - 'xj6': Anakin's vibrant hot-rod yellow twin-prong XJ-6 with sculpted cowls, chrome turbines, holo-dash & afterburners
 * - 'koro2': Zam Wesell's emerald-and-copper crescent-mandible Koro-2 Exodrive assassin speeder
 * - 'csf_patrol': Coruscant Security crimson-and-slate armored police speeder with flashing red/blue strobe lightbar
 */
function enhanceSpeederGlbPbr(root: THREE.Object3D, isMobile: boolean): void {
  if (isMobile) return;
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (let i = 0; i < mats.length; i++) {
      const sm = mats[i] as THREE.MeshStandardMaterial;
      if (!sm || !sm.isMeshStandardMaterial) continue;
      const nm = `${sm.name || ''} ${m.name || ''}`;
      if (sm.transparent || /glass|canopy|wind/i.test(nm)) {
        sm.roughness = 0.06;
        sm.envMapIntensity = 1.85;
      } else if (!(sm.emissive && sm.emissive.r + sm.emissive.g + sm.emissive.b > 0.2)) {
        sm.envMapIntensity = 1.65;
        attachStarshipMetalShader(sm, 4.5, 'anodized');
      }
      sm.needsUpdate = true;
    }
  });
}

export function buildAirspeederMesh(kind: AirspeederId, isMobile = false): {
  root: THREE.Group;
  thrusters: THREE.Mesh[];
  strobeL?: THREE.Mesh;
  strobeR?: THREE.Mesh;
} {
  const root = new THREE.Group();
  const thrusters: THREE.Mesh[] = [];
  const makeBodyMat = (params: THREE.MeshStandardMaterialParameters, surface: Parameters<typeof applyPbrSurface>[1], clearcoat = 1.0, clearcoatRough = 0.12) => {
    const base = isMobile
      ? new THREE.MeshStandardMaterial(params)
      : new THREE.MeshPhysicalMaterial({
          ...params,
          clearcoat,
          clearcoatRoughness: clearcoatRough,
          envMapIntensity: 1.55,
        });
    return applyPbrSurface(base, surface, { repeatX: 2, repeatY: 2 });
  };

  const darkMetal = applyPbrSurface(
    new THREE.MeshStandardMaterial({ color: 0x2a3240, metalness: isMobile ? 0.48 : 0.78, roughness: isMobile ? 0.36 : 0.28, envMapIntensity: isMobile ? 1.0 : 1.4 }),
    'imperialDarkSteel',
    { repeatX: 2, repeatY: 2 },
  );
  const chromeMat = applyPbrSurface(
    new THREE.MeshStandardMaterial({
      color: 0xe4eef8,
      metalness: isMobile ? 0.62 : 0.92,
      roughness: isMobile ? 0.18 : 0.12,
      emissive: new THREE.Color(0x182434),
      emissiveIntensity: 0.20,
      envMapIntensity: isMobile ? 1.0 : 1.85,
    }),
    'imperialSteel',
    { repeatX: 2, repeatY: 2 },
  );
  const glassMat = isMobile
    ? new THREE.MeshStandardMaterial({
        color: 0x98e2ff,
        metalness: 0.18,
        roughness: 0.10,
        transparent: true,
        opacity: 0.56,
      })
    : new THREE.MeshPhysicalMaterial({
        color: 0x98e2ff,
        metalness: 0.12,
        roughness: 0.05,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        envMapIntensity: 1.9,
        transparent: true,
        opacity: 0.52,
      });

  const addAfterburner = (x: number, y: number, z: number, r: number, coreHex: number, plumeHex: number) => {
    // Chrome nozzle housing
    const shroud = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.18, r * 1.02, 0.42, 12).rotateX(Math.PI / 2), darkMetal);
    shroud.position.set(x, y, z + 0.14);
    root.add(shroud);

    // Hot inner plasma core
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(r * 0.88, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    core.position.set(x, y, z - 0.04);
    root.add(core);

    // Blazing additive thruster plume cone extending aft (-Z)
    const plumeGeo = new THREE.ConeGeometry(r * 1.05, 1.45, 12, 1, false);
    plumeGeo.rotateX(-Math.PI / 2);
    plumeGeo.translate(0, 0, -0.68);
    const plume = new THREE.Mesh(
      plumeGeo,
      new THREE.MeshBasicMaterial({
        color: plumeHex,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    plume.position.set(x, y, z);
    // Attach outer halo disc inside plume
    const halo = new THREE.Mesh(
      new THREE.CircleGeometry(r * 1.35, 12),
      new THREE.MeshBasicMaterial({
        color: coreHex,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    plume.add(halo);
    root.add(plume);
    thrusters.push(plume);
  };

  if (kind === 'xj6') {
    const xj6Glb = cloneFotgModel('xj6');
    if (xj6Glb) {
      xj6Glb.scale.setScalar(1.22);
      xj6Glb.position.set(0, -0.58, 0);
      enhanceSpeederGlbPbr(xj6Glb, isMobile);
      root.add(xj6Glb);

      // Seated Anakin & Obi-Wan pilots inside the open cockpit tub behind the translucent windscreen
      const robeMat = new THREE.MeshStandardMaterial({ color: 0x3e2a1e, roughness: 0.75 });
      const tunicMat = new THREE.MeshStandardMaterial({ color: 0xcab08c, roughness: 0.68 });
      const headMat = new THREE.MeshStandardMaterial({ color: 0xe2b290, roughness: 0.52 });
      for (const [px, mat] of [[-0.41, robeMat], [0.41, tunicMat]] as const) {
        const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.28, 4, 8), mat);
        torso.position.set(px, 0.24, -0.36);
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.145, 10, 8), headMat);
        head.position.set(px, 0.56, -0.36);
        root.add(torso, head);
      }
      const holoDash = new THREE.Mesh(
        new THREE.BoxGeometry(0.96, 0.10, 0.16),
        new THREE.MeshBasicMaterial({ color: 0x52f2ff }),
      );
      holoDash.position.set(0, 0.36, 0.26);
      root.add(holoDash);

      for (const s of [-1, 1]) {
        addAfterburner(s * 0.96, 0.06, -3.36, 0.27, 0x88f8ff, 0x38d8ff);
      }
      return { root, thrusters };
    }

    const yellowMat = makeBodyMat(
      {
        color: 0xffc21e,
        metalness: 0.32,
        roughness: isMobile ? 0.24 : 0.16,
        emissive: new THREE.Color(0x3a2400),
        emissiveIntensity: 0.22,
      },
      'republicArmor',
    );
    const maroonMat = makeBodyMat(
      { color: 0x761e24, metalness: 0.26, roughness: isMobile ? 0.55 : 0.36 },
      'republicArmor',
      0.55,
      0.24,
    );

    // Sculpted sports-car rear deck & curved side fenders
    const rearCenter = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.58, 3.0), yellowMat);
    rearCenter.position.set(0, 0.06, -1.18);
    root.add(rearCenter);

    for (const s of [-1, 1]) {
      const fender = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.40, 3.15, 12).rotateX(Math.PI / 2), yellowMat);
      fender.scale.set(1.05, 0.92, 1);
      fender.position.set(s * 0.88, 0.08, -1.15);
      root.add(fender);

      // Maroon racing side stripe along fender
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.14, 2.85), maroonMat);
      stripe.position.set(s * 1.18, 0.12, -1.10);
      root.add(stripe);
    }

    // Open cockpit tub, illuminated holographic dashboard, and Anakin & Obi-Wan pilots
    const tub = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.38, 1.72), maroonMat);
    tub.position.set(0, 0.24, -0.96);
    root.add(tub);

    const holoDash = new THREE.Mesh(
      new THREE.BoxGeometry(1.24, 0.16, 0.22),
      new THREE.MeshBasicMaterial({ color: 0x4ef0ff }),
    );
    holoDash.position.set(0, 0.48, -0.24);
    root.add(holoDash);

    const robeMat = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x3e2a1e, roughness: 0.75 }), 'jediCloth', { repeatX: 2, repeatY: 2 });
    const tunicMat = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0xcab08c, roughness: 0.68 }), 'jediCloth', { repeatX: 2, repeatY: 2 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0xe2b290, roughness: 0.52 });
    for (const [px, mat] of [[-0.44, robeMat], [0.44, tunicMat]] as const) {
      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.34, 4, 8), mat);
      torso.position.set(px, 0.54, -1.04);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.155, 10, 8), headMat);
      head.position.set(px, 0.89, -1.04);
      root.add(torso, head);
    }

    // Wraparound sport bubble windscreens
    const shield = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.40, 0.10), glassMat);
    shield.position.set(0, 0.58, -0.10);
    shield.rotation.x = -0.55;
    root.add(shield);

    // Twin iconic hot-rod tapered forward prongs & exposed chrome turbine nacelles!
    for (const s of [-1, 1]) {
      const prong = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.38, 4.25, 12).rotateX(Math.PI / 2), yellowMat);
      prong.scale.set(1.12, 0.78, 1);
      prong.position.set(s * 0.74, 0.03, 1.92);
      root.add(prong);

      const noseTip = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.95, 12).rotateX(Math.PI / 2), chromeMat);
      noseTip.position.set(s * 0.74, 0.02, 4.48);
      root.add(noseTip);

      const engineCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 2.45, 14).rotateX(Math.PI / 2), chromeMat);
      engineCyl.position.set(s * 0.70, 0.25, 1.42);
      root.add(engineCyl);

      const intakeGlow = new THREE.Mesh(
        new THREE.CircleGeometry(0.27, 14),
        new THREE.MeshBasicMaterial({ color: 0x6cf6ff }),
      );
      intakeGlow.position.set(s * 0.70, 0.25, 2.66);
      root.add(intakeGlow);

      const hl = new THREE.Mesh(
        new THREE.SphereGeometry(0.12, 8, 6),
        new THREE.MeshBasicMaterial({ color: 0xfff8dc }),
      );
      hl.position.set(s * 0.74, 0.04, 4.92);
      root.add(hl);
    }

    // Center repulsor cross-brace
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.20, 0.68), darkMetal);
    bridge.position.set(0, -0.02, 1.32);
    root.add(bridge);

    // Rear canted sport tailfins, crimson taillight strip & blazing cyan-blue twin afterburners
    const tailStrip = new THREE.Mesh(
      new THREE.BoxGeometry(1.36, 0.10, 0.10),
      new THREE.MeshBasicMaterial({ color: 0xff3828 }),
    );
    tailStrip.position.set(0, 0.26, -2.68);
    root.add(tailStrip);

    for (const s of [-1, 1]) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.54, 1.22), yellowMat);
      fin.position.set(s * 0.94, 0.40, -2.28);
      fin.rotation.z = -s * 0.22;
      root.add(fin);
      addAfterburner(s * 0.62, 0.06, -2.72, 0.26, 0x88f8ff, 0x38d8ff);
    }
  } else if (kind === 'koro2') {
    const koroGlb = cloneFotgModel('koro2');
    if (koroGlb) {
      koroGlb.scale.setScalar(0.92);
      koroGlb.position.set(0, -0.56, 0);
      enhanceSpeederGlbPbr(koroGlb, isMobile);
      root.add(koroGlb);
      for (const s of [-1, 1]) {
        addAfterburner(s * 0.60, -0.06, -4.16, 0.24, 0x98ffb4, 0x3eff78);
      }
      return { root, thrusters };
    }
    const greenMat = makeBodyMat(
      {
        color: 0x5ea66a,
        metalness: 0.34,
        roughness: isMobile ? 0.26 : 0.18,
        emissive: new THREE.Color(0x102a16),
        emissiveIntensity: 0.22,
      },
      'republicArmor',
    );
    const bronzeMat = makeBodyMat(
      {
        color: 0xd0924c,
        metalness: isMobile ? 0.42 : 0.72,
        roughness: isMobile ? 0.28 : 0.22,
        emissive: new THREE.Color(0x281606),
        emissiveIntensity: 0.18,
      },
      'agedBronze',
      0.85,
      0.16,
    );

    const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.90, 3.9, 14).rotateX(Math.PI / 2), greenMat);
    hull.scale.set(1.28, 0.66, 1);
    hull.position.set(0, 0.08, -0.45);
    root.add(hull);

    const canopy = new THREE.Mesh(
      new THREE.SphereGeometry(0.72, 14, 10),
      new THREE.MeshStandardMaterial({ color: 0xd8ffb8, metalness: 0.22, roughness: 0.12, transparent: true, opacity: 0.62 }),
    );
    canopy.scale.set(0.88, 0.54, 1.78);
    canopy.position.set(0, 0.42, -0.35);
    root.add(canopy);

    for (const s of [-1, 1]) {
      const wingRoot = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.22, 2.25), bronzeMat);
      wingRoot.position.set(s * 1.14, 0.02, 0.55);
      wingRoot.rotation.y = -s * 0.32;
      root.add(wingRoot);

      const pincer = new THREE.Mesh(new THREE.ConeGeometry(0.30, 3.5, 10).rotateX(Math.PI / 2), greenMat);
      pincer.scale.set(1.22, 0.62, 1);
      pincer.position.set(s * 1.06, 0.0, 2.88);
      pincer.rotation.y = s * 0.24;
      root.add(pincer);

      addAfterburner(s * 0.52, 0.06, -2.42, 0.23, 0x98ffb4, 0x3eff78);
    }
    addAfterburner(0, 0.12, -2.52, 0.27, 0xb8ffd0, 0x52ff8a);
  } else if (kind === 'laat_guard') {
    const laatGlb = cloneFotgModel('laat') ?? buildRogueLiteFighterMesh('laat').model;
    const gunshipScale = 0.58;
    laatGlb.scale.setScalar(gunshipScale);
    root.add(laatGlb);

    // Flashing Coruscant Guard crimson & cyan patrol beacons atop dorsal wings
    const strobeL = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xff2838 }),
    );
    strobeL.position.set(-0.92, 1.88, -0.85);
    const strobeR = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0x38a4ff }),
    );
    strobeR.position.set(0.92, 1.88, -0.85);
    root.add(strobeL, strobeR);

    // Twin forward downward-sweeping volumetric Coruscant Guard searchlight cones
    const slConeGeo = new THREE.ConeGeometry(2.6, 22, 12, 1, true);
    slConeGeo.translate(0, -11, 0);
    const slMat = new THREE.MeshBasicMaterial({
      color: 0xdff4ff,
      transparent: true,
      opacity: 0.13,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    for (const s of [-1, 1]) {
      const cone = new THREE.Mesh(slConeGeo, slMat);
      cone.position.set(s * 0.85, -1.05, 3.85);
      cone.rotation.x = 0.52;
      cone.rotation.z = s * 0.10;
      root.add(cone);
      addAfterburner(s * 0.88, 1.63, -4.49, 0.28, 0x9cf8ff, 0x38d8ff);
    }
    return { root, thrusters, strobeL, strobeR };
  } else {
    const csfGlb = cloneFotgModel('xj6');
    if (csfGlb) {
      csfGlb.scale.setScalar(1.24);
      csfGlb.position.set(0, -0.58, 0);
      csfGlb.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const m = obj as THREE.Mesh;
        const mat = m.material as THREE.MeshStandardMaterial;
        if (mat && mat.isMeshStandardMaterial && (mat.name || '').toLowerCase().includes('anakinspeeder') && !mat.transparent) {
          const nm = (mat.name || '').toLowerCase();
          if (!nm.includes('lights')) {
            const csfHull = mat.clone();
            csfHull.color.setHex(0x4c586e);
            csfHull.emissive.setHex(0x28060a);
            csfHull.emissiveIntensity = 0.25;
            m.material = csfHull;
          }
        }
      });
      enhanceSpeederGlbPbr(csfGlb, isMobile);
      root.add(csfGlb);

      const crimsonTrim = makeBodyMat(
        {
          color: 0xc8242e,
          metalness: 0.38,
          roughness: isMobile ? 0.28 : 0.18,
        },
        'republicArmor',
      );
      const lightBarBase = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.10, 0.34), crimsonTrim);
      lightBarBase.position.set(0, 0.82, -0.78);
      const strobeL = new THREE.Mesh(
        new THREE.BoxGeometry(0.60, 0.14, 0.24),
        new THREE.MeshBasicMaterial({ color: 0xff2838 }),
      );
      strobeL.position.set(-0.38, 0.92, -0.78);
      const strobeR = new THREE.Mesh(
        new THREE.BoxGeometry(0.60, 0.14, 0.24),
        new THREE.MeshBasicMaterial({ color: 0x2898ff }),
      );
      strobeR.position.set(0.38, 0.92, -0.78);
      root.add(lightBarBase, strobeL, strobeR);

      for (const s of [-1, 1]) {
        const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 1.15, 8).rotateX(Math.PI / 2), chromeMat);
        cannon.position.set(s * 0.84, -0.08, 3.35);
        root.add(cannon);
        addAfterburner(s * 0.98, 0.06, -3.41, 0.27, 0xffa488, 0xff5438);
      }
      return { root, thrusters, strobeL, strobeR };
    }

    const crimsonMat = makeBodyMat(
      {
        color: 0xd42a34,
        metalness: 0.38,
        roughness: isMobile ? 0.26 : 0.16,
        emissive: new THREE.Color(0x2c0608),
        emissiveIntensity: 0.20,
      },
      'republicArmor',
    );
    const slateMat = makeBodyMat(
      { color: 0x3c4a5e, metalness: isMobile ? 0.42 : 0.68, roughness: isMobile ? 0.30 : 0.22 },
      'imperialSteel',
      0.85,
      0.16,
    );

    const body = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.74, 4.75), slateMat);
    body.position.set(0, 0.08, 0.1);
    root.add(body);

    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.44, 2.45), crimsonMat);
    hood.position.set(0, 0.34, 1.55);
    root.add(hood);

    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.54, 1.98), glassMat);
    cab.position.set(0, 0.64, -0.45);
    root.add(cab);

    const strobeL = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.18, 0.28),
      new THREE.MeshBasicMaterial({ color: 0xff2838 }),
    );
    strobeL.position.set(-0.42, 0.98, -0.45);
    const strobeR = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.18, 0.28),
      new THREE.MeshBasicMaterial({ color: 0x2898ff }),
    );
    strobeR.position.set(0.42, 0.98, -0.45);
    root.add(strobeL, strobeR);

    for (const s of [-1, 1]) {
      const sponson = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 3.7, 10).rotateX(Math.PI / 2), crimsonMat);
      sponson.position.set(s * 1.26, 0.02, 0.35);
      root.add(sponson);

      const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.3, 8).rotateX(Math.PI / 2), chromeMat);
      cannon.position.set(s * 0.78, -0.18, 2.95);
      root.add(cannon);

      addAfterburner(s * 0.72, 0.06, -2.30, 0.27, 0xffa488, 0xff5438);
    }
    return { root, thrusters, strobeL, strobeR };
  }

  return { root, thrusters };
}

export class CoruscantSpeederMode {
  active = false;
  modeKind: CoruscantModeKind = 'chase';
  speederId: AirspeederId = 'xj6';
  spec: AirspeederSpec = AIRSPEEDER_ROSTER[0];

  readonly group = new THREE.Group();
  private built = false;
  skyDome!: THREE.Mesh;
  private floorFogGroup!: THREE.Group;
  private floorFogMats: THREE.ShaderMaterial[] = [];

  // Pre-allocated Infinite Streaming GPU Pools for infinite midnight megacity
  private boxInst!: THREE.InstancedMesh;
  private octInst!: THREE.InstancedMesh;
  private spireInst!: THREE.InstancedMesh;
  private bridgeInst!: THREE.InstancedMesh;
  private neonInst!: THREE.InstancedMesh;
  private pipeInst!: THREE.InstancedMesh;
  private tankInst!: THREE.InstancedMesh;
  private heroBuildingPools: THREE.InstancedMesh[][] = [];
  private heroBuildingsReadyPromise: Promise<void> | null = null;

  private patrolGunships: {
    group: THREE.Group;
    thrusters: THREE.Mesh[];
    strobeL: THREE.Mesh;
    strobeR: THREE.Mesh;
    axis: 'x' | 'z';
    dir: 1 | -1;
    avenueMod: number;
    laneOffset: number;
    y: number;
    s: number;
    speed: number;
    phase: number;
  }[] = [];

  private blockCache = new Map<string, ProceduralBlockData>();
  private activeBlocks: ProceduralBlockData[] = [];
  private streamedCellX = 999999;
  private streamedCellZ = 999999;

  private searchlights: { mesh: THREE.Mesh; phase: number }[] = [];
  private gatePool: PooledBoostGate[] = [];
  private gateCooldowns = new Map<string, number>();
  private couplingPool: PooledPowerCoupling[] = [];
  private chaseCouplingSpecs: ProceduralCouplingSpec[] = [];
  private dronePool: PooledDrone[] = [];
  private destroyedDrones = new Map<string, number>();

  // The Works Gas Flare Stacks, Cylindrical Hologram Ad Pillars & Illuminated Fly-Through Building Tunnels
  private gasFlarePool: PooledGasFlare[] = [];
  private gasFlareMat!: THREE.ShaderMaterial;
  private holoPillarPool: PooledHoloPillar[] = [];
  private holoPillarTex!: THREE.CanvasTexture;
  private tunnelPool: PooledBuildingTunnel[] = [];
  private activeTunnelState: { key: string; entrySign: number } | null = null;
  private tunnelCooldowns = new Map<string, number>();

  private traffic: TrafficCar[] = [];
  private trafficBodyInst!: THREE.InstancedMesh;
  private trafficGlowInst!: THREE.InstancedMesh;

  // Large Capital Cruisers / Sky-Liners Pool
  private cruisers: LargeCruiser[] = [];
  private cruiserHullInst!: THREE.InstancedMesh;
  private cruiserWindowInst!: THREE.InstancedMesh;
  private cruiserEngineInst!: THREE.InstancedMesh;

  private bolts: SpeederBolt[] = [];
  private boltMeshPool: THREE.Mesh[] = [];
  private boltGeo = new THREE.CylinderGeometry(0.14, 0.14, 5.4, 6).rotateX(Math.PI / 2);
  private playerBoltMat = new THREE.MeshBasicMaterial({ color: 0x48e8ff });
  private zamBoltMat = new THREE.MeshBasicMaterial({ color: 0xff4234 });

  // Player 3D Airspeeder state (borrowed shared PointLights from Game pool)
  playerGroup = new THREE.Group();
  private playerLight: THREE.PointLight;
  private zamBeacon: THREE.PointLight;
  private playerThrusters: THREE.Mesh[] = [];
  private playerStrobeL?: THREE.Mesh;
  private playerStrobeR?: THREE.Mesh;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  roll = 0;
  speed = 95;
  throttle = 0.72;
  shield = 115;
  boost = 100;
  boosting = false;
  private lastHitT = -99;
  private fireCD = 0;
  private strafeVel = 0;
  private camMode: 'chase' | 'close' | 'cockpit' = 'chase';
  private q = new THREE.Quaternion();
  private camQuat = new THREE.Quaternion();
  private stick = new THREE.Vector2();
  private rollSmoothed = 0;
  private zooming = false;
  private camDistBoost = 0;
  private readonly corUpAxis = new THREE.Vector3(0, 1, 0);
  private readonly corLeftAxis = new THREE.Vector3(1, 0, 0);
  private readonly corFwdAxis = new THREE.Vector3(0, 0, 1);
  private readonly corQStep = new THREE.Quaternion();

  // Episode II Zam Wesell Koro-2 High-to-Deep Pursuit state (works anywhere in the infinite city!)
  private zamGroup = new THREE.Group();
  private zamThrusters: THREE.Mesh[] = [];
  private zamRoute!: THREE.CatmullRomCurve3;
  zamRouteLen = 8600;
  zamS = 0;
  zamPos = new THREE.Vector3();
  private zamQuat = new THREE.Quaternion();
  zamHull = 340;
  readonly zamMaxHull = 340;
  private zamFireCD = 1.6;
  private zamSmokeAcc = 0;
  private loseTimer = 0;
  completed = false;
  failed = false;

  // Score & Telemetry
  elapsed = 0;
  nearMisses = 0;
  gatesPassed = 0;
  dronesDestroyed = 0;

  private savedBg: THREE.Color | THREE.Texture | null = null;
  private savedFogState: { color: number; density: number } = { color: 0xbcd3e6, density: 0.00045 };
  private readonly cityFogCol = new THREE.Color(0x050814);

  constructor(private game: Game) {
    this.group.visible = false;
    this.game.scene.add(this.group);
    // Borrow permanent scene-root pooled PointLights (Rule 1 compliant, minimizes NUM_POINT_LIGHTS)
    this.playerLight = game.borrowPointLight(0);
    this.zamBeacon = game.borrowPointLight(1);
  }

  enter(modeKind: CoruscantModeKind = 'chase', speederId: AirspeederId = 'xj6') {
    if (!this.built) {
      this.initInfiniteMegacityPools();
      this.built = true;
    }

    this.modeKind = modeKind;
    this.speederId = speederId;
    this.spec = AIRSPEEDER_ROSTER.find((s) => s.id === speederId) ?? AIRSPEEDER_ROSTER[0];
    this.active = true;
    this.group.visible = true;

    this.savedBg = this.game.scene.background;
    this.savedFogState = this.game.getSceneFogState();
    if (this.game.scene.background instanceof THREE.Color) {
      this.game.scene.background.setHex(0x03050c);
    } else {
      this.game.scene.background = new THREE.Color(0x03050c);
    }
    this.game.setSceneFog(0x050814, 0.00028);

    if (this.game.world) {
      this.game.world.sun.color.setHex(0x8ea8d4);
      this.game.world.sun.intensity = 0.62;
      this.game.world.sun.position.set(920, 460, -760);
      this.game.world.hemi.color.setHex(0x283e66);
      this.game.world.hemi.groundColor.setHex(0x281408);
      this.game.world.hemi.intensity = 0.45;
    }

    // Rebuild selected player 3D speeder mesh (hero key light borrowed from scene pool)
    this.rebuildPlayerSpeederMesh();
    this.playerBoltMat.color.setHex(this.spec.laserHex);
    this.playerLight.color.setHex(0xffe8cc);
    this.playerLight.distance = 24;
    this.playerLight.decay = 1;
    this.playerLight.intensity = 2.2;
    this.zamBeacon.color.setHex(0x52ff8a);
    this.zamBeacon.distance = 26;
    this.zamBeacon.decay = 1;

    // If any hero speeder GLBs (xj6, koro2, laat) were not cached yet, load them now and hot-swap
    if (!cloneFotgModel('xj6') || !cloneFotgModel('koro2') || !cloneFotgModel('laat')) {
      const isMob = this.game.input.isMobile;
      void Promise.all([
        loadFotgModel('xj6', isMob),
        loadFotgModel('koro2', isMob),
        loadFotgModel('laat', isMob),
      ]).then(() => {
        if (!this.built) return;
        this.rebuildZamSpeederMesh();
        this.rebuildPatrolGunshipMeshes();
        if (this.active) {
          this.rebuildPlayerSpeederMesh();
        }
      });
    }

    this.clearBolts();
    this.elapsed = 0;
    this.nearMisses = 0;
    this.gatesPassed = 0;
    this.dronesDestroyed = 0;
    this.completed = false;
    this.failed = false;
    this.loseTimer = 0;
    this.shield = this.spec.maxShield;
    this.boost = this.spec.boostCap;
    this.boosting = false;
    this.strafeVel = 0;
    this.roll = 0;
    this.gateCooldowns.clear();
    this.tunnelCooldowns.clear();
    this.activeTunnelState = null;
    this.destroyedDrones.clear();

    if (modeKind === 'chase') {
      this.setupZamChaseAt(0, 0);
    } else {
      this.chaseCouplingSpecs = [];
      this.zamGroup.visible = false;
      this.zamBeacon.intensity = 0;
      // Spawn high in midnight Senate Spire Skyways looking down into glowing undercity arteries
      this.pos.set(0, 275, 620);
      this.yaw = Math.PI;
      this.pitch = -0.04;
      this.roll = 0;
      this.q.setFromEuler(_e1.set(-this.pitch, this.yaw, 0, 'YXZ'));
      this.camQuat.copy(this.q);
      this.stick.set(0, 0);
      this.rollSmoothed = 0;
      this.zooming = false;
      this.speed = this.spec.cruiseSpeed * 0.90;
      this.throttle = 0.76;
    }

    this.streamedCellX = 999999;
    this.streamedCellZ = 999999;
    this.updateStreamingWindow(true);
    this.resetTrafficAroundPlayer();
    this.syncPlayerTransform();
    this.snapCameraImmediate();
  }

  /** Trigger or restart the Episode II Zam Wesell Chase anywhere in the infinite city! */
  startChaseNow() {
    this.modeKind = 'chase';
    this.completed = false;
    this.failed = false;
    this.loseTimer = 0;
    this.elapsed = 0;
    this.activeTunnelState = null;
    const anchorX = Math.round(this.pos.x / GRID_PITCH) * GRID_PITCH;
    const anchorZ = Math.round(this.pos.z / GRID_PITCH) * GRID_PITCH;
    this.setupZamChaseAt(anchorX, anchorZ - 800);
    this.updateStreamingWindow(true);
    this.syncPlayerTransform();
    this.snapCameraImmediate();
  }

  switchToFreeroam() {
    this.modeKind = 'freeroam';
    this.completed = false;
    this.failed = false;
    this.zamGroup.visible = false;
    this.zamBeacon.intensity = 0;
    this.chaseCouplingSpecs = [];
    this.updateStreamingWindow(true);
  }

  private setupZamChaseAt(anchorX: number, anchorZ: number) {
    // 4-Stage High-to-Deep Avenue Pursuit Route aligned strictly to 200 m Avenue Centers (x = anchorX + k*200, z = anchorZ + m*200)
    const routePts = [
      // Stage 1: High Senate Spire Skyways (y = +292..+322 m)
      new THREE.Vector3(anchorX, 294, anchorZ + 1020),
      new THREE.Vector3(anchorX, 312, anchorZ + 580),
      new THREE.Vector3(anchorX, 304, anchorZ + 235),
      // Stage 2: Iconic 440 m Skyscraper Freefall Dive through 9 traffic tiers down toward glowing undercity streets!
      new THREE.Vector3(anchorX, 130, anchorZ + 200),
      new THREE.Vector3(anchorX, -118, anchorZ + 195),
      new THREE.Vector3(anchorX - 195, -132, anchorZ + 200),
      new THREE.Vector3(anchorX - 395, -134, anchorZ + 180),
      // Stage 3: Deep Undercity & Volumetric 3D Plasma Power Coupling Chasm (y = -138..-122 m)
      new THREE.Vector3(anchorX - 400, -138, anchorZ - 40),
      new THREE.Vector3(anchorX - 400, -132, anchorZ - 320),
      new THREE.Vector3(anchorX - 400, -136, anchorZ - 585),
      new THREE.Vector3(anchorX - 200, -115, anchorZ - 600),
      new THREE.Vector3(anchorX + 185, -82, anchorZ - 600),
      // Stage 4: Lower Outlander Neon Nightclub Level & Climb Back to High Senate Spires
      new THREE.Vector3(anchorX + 396, -54, anchorZ - 560),
      new THREE.Vector3(anchorX + 400, -32, anchorZ - 180),
      new THREE.Vector3(anchorX + 400, 42, anchorZ + 200),
      new THREE.Vector3(anchorX + 400, 168, anchorZ + 600),
      new THREE.Vector3(anchorX + 210, 262, anchorZ + 840),
      new THREE.Vector3(anchorX + 14, 294, anchorZ + 1060),
    ];
    this.zamRoute = new THREE.CatmullRomCurve3(routePts, true, 'catmullrom', 0.22);
    this.zamRouteLen = this.zamRoute.getLength();

    // Guarantee 6 blazing 3D Plasma Power Couplings spanning the Industrial Chasm along Avenue x = anchorX - 400!
    this.chaseCouplingSpecs = [-540, -420, -300, -180, -60, 60].map((dz, idx) => ({
      axis: 'x',
      cx: anchorX - 400,
      cz: anchorZ + dz,
      y: idx % 2 === 0 ? -144 : -116,
      span: 48,
      seed: idx * 19.7 + 3.1,
    }));

    this.zamS = 108;
    this.zamHull = this.zamMaxHull;
    this.zamFireCD = 2.0;
    this.zamGroup.visible = true;
    this.zamBeacon.intensity = 2.0;
    this.updateZamAlongSpline(0, 0);

    const startPt = this.zamRoute.getPointAt(0.002);
    const tang = this.zamRoute.getTangentAt(0.002);
    this.pos.copy(startPt);
    this.yaw = Math.atan2(tang.x, tang.z);
    this.pitch = Math.asin(clamp(tang.y, -0.8, 0.8));
    this.roll = 0;
    this.q.setFromEuler(_e1.set(-this.pitch, this.yaw, 0, 'YXZ'));
    this.camQuat.copy(this.q);
    this.stick.set(0, 0);
    this.rollSmoothed = 0;
    this.zooming = false;
    this.speed = this.spec.cruiseSpeed * 0.96;
    this.throttle = 0.82;
  }

  exit() {
    if (!this.active) return;
    this.active = false;
    this.group.visible = false;
    this.playerLight.intensity = 0;
    this.zamBeacon.intensity = 0;
    this.activeTunnelState = null;
    this.clearBolts();
    this.game.audio.shipEngine(false, 0, false);
    if (this.savedBg !== null) this.game.scene.background = this.savedBg;
    this.game.setSceneFog(this.savedFogState.color, this.savedFogState.density);
  }

  // ============================================================================
  // Infinite Procedural Midnight Megacity Pool Setup
  // ============================================================================
  private initInfiniteMegacityPools() {
    this.skyDome = createCoruscantSkyDome();
    const builtFloor = createGlowingUndercityFloorGroup();
    this.floorFogGroup = builtFloor.group;
    this.floorFogMats = builtFloor.materials;
    this.group.add(this.skyDome, this.floorFogGroup);

    const towerMat = createCoruscantTowerMaterial();
    const boxUnit = new THREE.BoxGeometry(1, 1, 1);
    const cylOct = new THREE.CylinderGeometry(0.48, 0.54, 1, 8);
    const spireGeo = new THREE.CylinderGeometry(0.25, 1.4, 1, 6);
    const pipeGeo = new THREE.CylinderGeometry(1, 1, 1, 8).rotateZ(Math.PI * 0.5);
    const tankGeo = new THREE.CylinderGeometry(1, 1, 1, 12);

    const MAX_BOX = 2600;
    const MAX_OCT = 1100;
    const MAX_SPIRE = 750;
    const MAX_BRIDGE = 600;
    const MAX_NEON = 1400;
    const MAX_PIPE = 340;
    const MAX_TANK = 220;

    this.boxInst = new THREE.InstancedMesh(boxUnit, towerMat, MAX_BOX);
    this.octInst = new THREE.InstancedMesh(cylOct, towerMat, MAX_OCT);
    const spireMat = new THREE.MeshBasicMaterial({ color: 0xffd6a4 });
    this.spireInst = new THREE.InstancedMesh(spireGeo, spireMat, MAX_SPIRE);

    // Architectural Skybridge geometry with glowing transit light-rails!
    const brDeck = new THREE.BoxGeometry(58, 5.2, 13);
    const brRailA = new THREE.BoxGeometry(58, 1.4, 0.8);
    brRailA.translate(0, 2.8, 6.2);
    const brRailB = new THREE.BoxGeometry(58, 1.4, 0.8);
    brRailB.translate(0, 2.8, -6.2);
    const bridgeGeo = mergeGeometries([brDeck, brRailA, brRailB], false)!;
    brDeck.dispose();
    brRailA.dispose();
    brRailB.dispose();

    const bridgeMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x263144,
        metalness: 0.34,
        roughness: 0.38,
        emissive: new THREE.Color(0x1a3c64),
        emissiveIntensity: 0.82,
      }),
      'bridgeTruss',
      { repeatX: 4, repeatY: 4 },
    );
    protectCustomShaderMaterial(bridgeMat);
    applyHeightFloorFog(bridgeMat, 'coruscant-bridge-floorfog-v2');
    this.bridgeInst = new THREE.InstancedMesh(bridgeGeo, bridgeMat, MAX_BRIDGE);

    const neonMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.94,
    });
    applyHeightFloorFog(neonMat, 'coruscant-neon-floorfog-v2');
    this.neonInst = new THREE.InstancedMesh(boxUnit, neonMat, MAX_NEON);

    const worksMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        metalness: 0.62,
        roughness: 0.44,
        emissive: new THREE.Color(0x180c06),
        emissiveIntensity: 0.45,
      }),
      'imperialDarkSteel',
      { repeatX: 3, repeatY: 3 },
    );
    protectCustomShaderMaterial(worksMat);
    applyHeightFloorFog(worksMat, 'coruscant-works-floorfog-v1');
    this.pipeInst = new THREE.InstancedMesh(pipeGeo, worksMat, MAX_PIPE);
    this.tankInst = new THREE.InstancedMesh(tankGeo, worksMat, MAX_TANK);

    for (const inst of [this.boxInst, this.octInst, this.spireInst, this.bridgeInst, this.neonInst, this.pipeInst, this.tankInst]) {
      inst.frustumCulled = false;
      inst.count = 0;
      if (inst !== this.spireInst && inst !== this.bridgeInst) {
        inst.setColorAt(0, new THREE.Color(0xffffff));
      }
      this.group.add(inst);
    }

    // 16 Sweeping Volumetric Searchlights
    const coneGeo = new THREE.ConeGeometry(22, 420, 12, 1, true);
    coneGeo.translate(0, 210, 0);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0x8cd8ff,
      transparent: true,
      opacity: 0.085,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    for (let i = 0; i < 16; i++) {
      const sm = new THREE.Mesh(coneGeo, beamMat);
      sm.visible = false;
      this.group.add(sm);
      this.searchlights.push({ mesh: sm, phase: i * 1.37 });
    }

    // 18 Pooled Volumetric 3D Electrical Plasma Power Couplings
    this.initPowerCouplingPool(18);

    // 22 Pooled Sleek Holographic Skylane Boost Portals
    this.initBoostGatePool(22);

    // 14 Pooled Free-Roam Underworld & Spire Bounty Drones
    this.initDronePool(14);

    // 22 Pooled "The Works" Flickering Gas Flare Stacks (16-24 on desktop)
    this.initGasFlarePool(this.game.input.isMobile ? 14 : 22);

    // 28 Pooled Tall Cylindrical Hologram Ad Pillars (24-32 on desktop)
    this.initHoloPillarPool(this.game.input.isMobile ? 16 : 28);

    // 10 Pooled Illuminated Fly-Through Megastructure Building Tunnels (8-10 on desktop)
    this.initBuildingTunnelPool(this.game.input.isMobile ? 6 : 10);

    // 9-Tier Dense Infinite Toroidal Skylane Airspeeder Traffic + Large Capital Cruisers / Sky-Liners
    this.initSkylaneTraffic();
    this.initLargeCruisers();
    this.initPatrolGunships();
    this.heroBuildingsReadyPromise = this.initHeroBuildingPools();

    // Zam Wesell's green Koro-2 Exodrive Assassin Speeder (zamBeacon PointLight lives permanently on scene)
    this.rebuildZamSpeederMesh();
    this.group.add(this.zamGroup);

    this.group.add(this.playerGroup);
  }

  private rebuildPlayerSpeederMesh(): void {
    this.playerGroup.clear();
    const builtSpeeder = buildAirspeederMesh(this.speederId, this.game.input.isMobile);
    protectCustomShaderObject(builtSpeeder.root);
    this.playerGroup.add(builtSpeeder.root);
    this.playerThrusters = builtSpeeder.thrusters;
    this.playerStrobeL = builtSpeeder.strobeL;
    this.playerStrobeR = builtSpeeder.strobeR;
  }

  private rebuildZamSpeederMesh(): void {
    this.zamGroup.clear();
    const builtZam = buildAirspeederMesh('koro2', this.game.input.isMobile);
    protectCustomShaderObject(builtZam.root);
    builtZam.root.scale.setScalar(1.26);
    this.zamGroup.add(builtZam.root);
    this.zamThrusters = builtZam.thrusters;
  }

  private rebuildPatrolGunshipMeshes(): void {
    for (let i = 0; i < this.patrolGunships.length; i++) {
      const pg = this.patrolGunships[i];
      if (pg.group.children.length > 0) {
        const oldRoot = pg.group.children[0];
        pg.group.remove(oldRoot);
      }
      const built = buildAirspeederMesh('laat_guard', this.game.input.isMobile);
      built.root.scale.setScalar(1.46);
      protectCustomShaderObject(built.root);
      pg.group.add(built.root);
      // Keep the searchlight beam at the end and swap the newly built root in front
      if (pg.group.children.length >= 2) {
        const last = pg.group.children.pop()!;
        pg.group.children.unshift(last);
      }
      pg.thrusters = built.thrusters;
      pg.strobeL = built.strobeL!;
      pg.strobeR = built.strobeR!;
    }
  }

  private initPowerCouplingPool(poolSize: number) {
    const pylonMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x2e3444,
        metalness: 0.62,
        roughness: 0.36,
        emissive: new THREE.Color(0x182c48),
        emissiveIntensity: 0.72,
      }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );
    applyHeightFloorFog(pylonMat, 'coruscant-pylon-floorfog-v1');

    const electrodeMat = new THREE.MeshBasicMaterial({ color: 0x9ef8ff });
    const coreBeamMat = new THREE.MeshBasicMaterial({
      color: 0xf4ffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coronaBeamMat = new THREE.MeshBasicMaterial({
      color: 0x38d4ff,
      transparent: true,
      opacity: 0.44,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const arcMatA = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const arcMatB = new THREE.LineBasicMaterial({
      color: 0x52e2ff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const pylonGeo = new THREE.CylinderGeometry(3.4, 4.8, 175, 10);
    const globeGeo = new THREE.SphereGeometry(3.8, 12, 10);
    const unitBeamGeo = new THREE.CylinderGeometry(0.62, 0.62, 1, 10).rotateZ(Math.PI / 2);
    const unitCoronaGeo = new THREE.CylinderGeometry(2.35, 2.35, 1, 10).rotateZ(Math.PI / 2);

    const segs = 14;
    for (let i = 0; i < poolSize; i++) {
      const grp = new THREE.Group();
      grp.visible = false;

      const pL = new THREE.Mesh(pylonGeo, pylonMat);
      pL.position.set(-25, -24, 0);
      const pR = new THREE.Mesh(pylonGeo, pylonMat);
      pR.position.set(25, -24, 0);
      const gL = new THREE.Mesh(globeGeo, electrodeMat);
      gL.position.set(-24, 0, 0);
      const gR = new THREE.Mesh(globeGeo, electrodeMat);
      gR.position.set(24, 0, 0);

      const coreBeam = new THREE.Mesh(unitBeamGeo, coreBeamMat);
      coreBeam.scale.set(48, 1, 1);
      const coronaBeam = new THREE.Mesh(unitCoronaGeo, coronaBeamMat);
      coronaBeam.scale.set(48, 1, 1);

      const geoA = new THREE.BufferGeometry();
      geoA.setAttribute('position', new THREE.BufferAttribute(new Float32Array((segs + 1) * 3), 3));
      const geoB = new THREE.BufferGeometry();
      geoB.setAttribute('position', new THREE.BufferAttribute(new Float32Array((segs + 1) * 3), 3));
      const arcLineA = new THREE.Line(geoA, arcMatA);
      const arcLineB = new THREE.Line(geoB, arcMatB);
      arcLineA.frustumCulled = false;
      arcLineB.frustumCulled = false;

      grp.add(pL, pR, gL, gR, coreBeam, coronaBeam, arcLineA, arcLineB);
      this.group.add(grp);
      this.couplingPool.push({
        group: grp,
        coreBeam,
        coronaBeam,
        arcLineA,
        arcLineB,
        activeSpec: null,
      });
    }
  }

  private initBoostGatePool(poolSize: number) {
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x4ef2ff,
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const innerRingMat = new THREE.MeshBasicMaterial({
      color: 0xffd24c,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringOuterGeo = new THREE.TorusGeometry(14.0, 0.24, 8, 36);
    const ringInnerGeo = new THREE.TorusGeometry(12.2, 0.14, 6, 36);

    for (let i = 0; i < poolSize; i++) {
      const gMesh = new THREE.Group();
      gMesh.add(new THREE.Mesh(ringOuterGeo, ringMat), new THREE.Mesh(ringInnerGeo, innerRingMat));
      gMesh.visible = false;
      this.group.add(gMesh);
      this.gatePool.push({ key: '', pos: new THREE.Vector3(), mesh: gMesh });
    }
  }

  private initDronePool(poolSize: number) {
    const droneMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x423446, metalness: 0.55, roughness: 0.28 }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff3848 });
    const sphereGeo = new THREE.SphereGeometry(2.4, 12, 10);
    const eyeGeo = new THREE.SphereGeometry(0.95, 8, 8);
    const haloGeo = new THREE.TorusGeometry(3.3, 0.22, 6, 20);

    for (let i = 0; i < poolSize; i++) {
      const dg = new THREE.Group();
      const sphere = new THREE.Mesh(sphereGeo, droneMat);
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.z = 2.0;
      const halo = new THREE.Mesh(haloGeo, eyeMat);
      dg.add(sphere, eye, halo);
      dg.visible = false;
      this.group.add(dg);
      this.dronePool.push({
        key: '',
        group: dg,
        pos: new THREE.Vector3(),
        basePos: new THREE.Vector3(),
        hp: 45,
        phase: i * 1.7,
        active: false,
      });
    }
  }

  private initGasFlarePool(poolSize: number) {
    this.gasFlareMat = createGasFlareMaterial();
    const planeGeo = new THREE.PlaneGeometry(14, 34);
    planeGeo.translate(0, 17, 0);
    const haloGeo = new THREE.CircleGeometry(6.2, 14).rotateX(-Math.PI * 0.5);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xff8c28,
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const collarGeo = new THREE.CylinderGeometry(2.6, 3.2, 3.2, 10);
    const collarMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x302624,
        metalness: 0.72,
        roughness: 0.45,
        emissive: new THREE.Color(0x6e2404),
        emissiveIntensity: 0.85,
      }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );

    for (let i = 0; i < poolSize; i++) {
      const grp = new THREE.Group();
      const collar = new THREE.Mesh(collarGeo, collarMat);
      collar.position.y = -1.2;
      const flameA = new THREE.Mesh(planeGeo, this.gasFlareMat);
      const flameB = new THREE.Mesh(planeGeo, this.gasFlareMat);
      flameB.rotation.y = Math.PI * 0.5;
      const flameC = new THREE.Mesh(planeGeo, this.gasFlareMat);
      flameC.rotation.y = Math.PI * 0.25;
      flameC.scale.set(0.75, 0.86, 0.75);
      const halo = new THREE.Mesh(haloGeo, haloMat);
      halo.position.y = 0.6;
      grp.add(collar, flameA, flameB, flameC, halo);
      grp.visible = false;
      this.group.add(grp);
      this.gasFlarePool.push({ group: grp, pos: new THREE.Vector3() });
    }
  }

  private initHoloPillarPool(poolSize: number) {
    this.holoPillarTex = createHoloPillarTexture();
    const outerCylGeo = new THREE.CylinderGeometry(1.0, 1.0, 1.0, 20, 1, true);
    const innerCylGeo = new THREE.CylinderGeometry(0.84, 0.84, 0.94, 16, 1, true);
    const baseRingGeo = new THREE.CylinderGeometry(1.16, 1.24, 0.055, 20);
    const emitterTorusGeo = new THREE.TorusGeometry(1.04, 0.032, 6, 24).rotateX(Math.PI * 0.5);
    const projMetalMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x1a2232,
        metalness: 0.68,
        roughness: 0.34,
      }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );

    const holoVert = `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `;
    const holoFrag = `
      uniform sampler2D uMap;
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uSeed;
      uniform float uLayer;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        float dir = uLayer > 0.5 ? -1.0 : 1.0;
        vec2 uv = vec2(fract(vUv.x * 2.0 + uTime * 0.14 * dir + uSeed), fract(vUv.y + uTime * 0.05 * dir));
        vec4 tex = texture2D(uMap, uv);
        vec3 n = normalize(vNormalV);
        vec3 v = normalize(vViewPos);
        float fresnel = pow(1.0 - abs(dot(n, v)), 1.55);
        float scan = 0.84 + 0.16 * sin(vUv.y * 110.0 - uTime * 7.5 + uSeed * 6.0);
        float flicker = 0.92 + 0.08 * sin(uTime * 11.0 + uSeed * 19.0);
        float edgeFade = smoothstep(0.0, 0.08, vUv.y) * (1.0 - smoothstep(0.92, 1.0, vUv.y));
        float glyph = tex.a;
        float glassGlow = 0.14 + 0.52 * fresnel;
        float alpha = (glyph * 0.78 + glassGlow * (uLayer > 0.5 ? 0.45 : 0.68)) * scan * flicker * edgeFade;
        vec3 col = uColor * (0.85 + 0.95 * glyph + 0.55 * fresnel);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
      }
    `;

    for (let i = 0; i < poolSize; i++) {
      const grp = new THREE.Group();
      const outerMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uMap: { value: this.holoPillarTex },
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(0x32f0ff) },
          uSeed: { value: i * 1.31 },
          uLayer: { value: 0 },
        },
        vertexShader: holoVert,
        fragmentShader: holoFrag,
      });
      const innerMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uMap: { value: this.holoPillarTex },
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(0x32f0ff) },
          uSeed: { value: i * 1.31 + 2.7 },
          uLayer: { value: 1 },
        },
        vertexShader: holoVert,
        fragmentShader: holoFrag,
      });
      const ringMat = new THREE.MeshBasicMaterial({ color: 0x32f0ff });

      const outerCyl = new THREE.Mesh(outerCylGeo, outerMat);
      const innerCyl = new THREE.Mesh(innerCylGeo, innerMat);
      const botRing = new THREE.Mesh(baseRingGeo, projMetalMat);
      botRing.position.y = -0.51;
      const topRing = new THREE.Mesh(baseRingGeo, projMetalMat);
      topRing.position.y = 0.51;
      const botGlow = new THREE.Mesh(emitterTorusGeo, ringMat);
      botGlow.position.y = -0.475;
      const topGlow = new THREE.Mesh(emitterTorusGeo, ringMat);
      topGlow.position.y = 0.475;

      grp.add(outerCyl, innerCyl, botRing, topRing, botGlow, topGlow);
      grp.visible = false;
      this.group.add(grp);
      this.holoPillarPool.push({ group: grp, outerMat, innerMat, ringMat });
    }
  }

  private initBuildingTunnelPool(poolSize: number) {
    // Tunnel dimensions: length = 148 m (Z), width = 34 m (X), height = 24 m (Y)
    const L = 148;
    const W = 34;
    const H = 24;
    const halfL = L * 0.5;
    const halfW = W * 0.5;
    const halfH = H * 0.5;

    const hullMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x182030,
        metalness: 0.58,
        roughness: 0.34,
        emissive: new THREE.Color(0x0c1828),
        emissiveIntensity: 0.55,
        side: THREE.DoubleSide,
      }),
      'imperialDarkSteel',
      { repeatX: 6, repeatY: 4 },
    );
    const ribMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x263246,
        metalness: 0.65,
        roughness: 0.30,
        emissive: new THREE.Color(0x102238),
        emissiveIntensity: 0.48,
      }),
      'imperialSteel',
      { repeatX: 3, repeatY: 2 },
    );
    const ceilLightMat = new THREE.MeshBasicMaterial({ color: 0xd0f8ff });
    const floorLaneMat = new THREE.MeshBasicMaterial({ color: 0x2cb8ff });
    const wallAmberMat = new THREE.MeshBasicMaterial({ color: 0xff9c34 });
    const portalCyanMat = new THREE.MeshBasicMaterial({ color: 0x4ef2ff });

    // Merge static dark titanium interior hull shell (floor, side walls, upper bevel vaults, ceiling)
    const hullParts: THREE.BufferGeometry[] = [];
    const deck = new THREE.BoxGeometry(W + 1.6, 1.2, L);
    deck.translate(0, -halfH - 0.4, 0);
    hullParts.push(deck);
    const roof = new THREE.BoxGeometry(W - 6.0, 1.2, L);
    roof.translate(0, halfH + 0.4, 0);
    hullParts.push(roof);
    for (const s of [-1, 1]) {
      const lowerWall = new THREE.BoxGeometry(1.2, H * 0.62, L);
      lowerWall.translate(s * (halfW + 0.4), -halfH + H * 0.31, 0);
      hullParts.push(lowerWall);
      const bevelWall = new THREE.BoxGeometry(1.2, 10.6, L);
      bevelWall.rotateZ(s * 0.44);
      bevelWall.translate(s * (halfW - 1.6), halfH - 4.4, 0);
      hullParts.push(bevelWall);
    }
    const hullGeo = mergeGeometries(hullParts, false)!;
    for (const g of hullParts) g.dispose();

    // Merge arched structural rib bulkheads every 18 m along the 148 m tunnel
    const ribParts: THREE.BufferGeometry[] = [];
    for (let z = -63; z <= 63; z += 18) {
      const topRib = new THREE.BoxGeometry(W - 4.8, 1.5, 1.9);
      topRib.translate(0, halfH - 0.45, z);
      ribParts.push(topRib);
      for (const s of [-1, 1]) {
        const sideRib = new THREE.BoxGeometry(1.5, H - 5.0, 1.9);
        sideRib.translate(s * (halfW - 0.55), -2.0, z);
        ribParts.push(sideRib);
        const cornerRib = new THREE.BoxGeometry(1.5, 9.2, 1.9);
        cornerRib.rotateZ(s * 0.44);
        cornerRib.translate(s * (halfW - 2.1), halfH - 4.1, z);
        ribParts.push(cornerRib);
      }
    }
    const ribGeo = mergeGeometries(ribParts, false)!;
    for (const g of ribParts) g.dispose();

    // Bright cyan-white angled ceiling strip lights
    const ceilParts: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) {
      const strip = new THREE.BoxGeometry(0.95, 0.55, L - 2);
      strip.rotateZ(s * 0.44);
      strip.translate(s * (halfW - 3.0), halfH - 2.3, 0);
      ceilParts.push(strip);
      const upperStrip = new THREE.BoxGeometry(1.2, 0.38, L - 2);
      upperStrip.translate(s * 7.5, halfH - 0.25, 0);
      ceilParts.push(upperStrip);
    }
    const ceilGeo = mergeGeometries(ceilParts, false)!;
    for (const g of ceilParts) g.dispose();

    // Glowing blue floor lane markers + dashed center lane guide
    const floorParts: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) {
      const laneEdge = new THREE.BoxGeometry(0.75, 0.25, L - 1);
      laneEdge.translate(s * 11.2, -halfH + 0.28, 0);
      floorParts.push(laneEdge);
    }
    for (let z = -66; z <= 66; z += 14) {
      const dash = new THREE.BoxGeometry(0.9, 0.24, 6.2);
      dash.translate(0, -halfH + 0.28, z);
      floorParts.push(dash);
    }
    const floorGeo = mergeGeometries(floorParts, false)!;
    for (const g of floorParts) g.dispose();

    // Warm amber mid-wall trim strips + portal threshold accent bars
    const amberParts: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) {
      const wallStrip = new THREE.BoxGeometry(0.45, 0.72, L - 2);
      wallStrip.translate(s * (halfW - 0.22), -1.8, 0);
      amberParts.push(wallStrip);
      const lowStrip = new THREE.BoxGeometry(0.35, 0.42, L - 2);
      lowStrip.translate(s * (halfW - 0.22), -halfH + 3.0, 0);
      amberParts.push(lowStrip);
    }
    for (const endS of [-1, 1]) {
      const sill = new THREE.BoxGeometry(W + 1.2, 0.9, 1.4);
      sill.translate(0, -halfH + 0.3, endS * halfL);
      amberParts.push(sill);
    }
    const amberGeo = mergeGeometries(amberParts, false)!;
    for (const g of amberParts) g.dispose();

    // Bright cyan entry & exit portal arch frames visible down the avenue
    const portalParts: THREE.BufferGeometry[] = [];
    for (const endS of [-1, 1]) {
      const zEnd = endS * halfL;
      const topArch = new THREE.BoxGeometry(W - 3.6, 1.4, 1.8);
      topArch.translate(0, halfH + 0.2, zEnd);
      portalParts.push(topArch);
      for (const s of [-1, 1]) {
        const post = new THREE.BoxGeometry(1.4, H - 3.2, 1.8);
        post.translate(s * (halfW + 0.3), -1.4, zEnd);
        portalParts.push(post);
        const corner = new THREE.BoxGeometry(1.4, 9.6, 1.8);
        corner.rotateZ(s * 0.44);
        corner.translate(s * (halfW - 1.5), halfH - 3.8, zEnd);
        portalParts.push(corner);
      }
    }
    const portalGeo = mergeGeometries(portalParts, false)!;
    for (const g of portalParts) g.dispose();

    for (let i = 0; i < poolSize; i++) {
      const grp = new THREE.Group();
      grp.add(
        new THREE.Mesh(hullGeo, hullMat),
        new THREE.Mesh(ribGeo, ribMat),
        new THREE.Mesh(ceilGeo, ceilLightMat),
        new THREE.Mesh(floorGeo, floorLaneMat),
        new THREE.Mesh(amberGeo, wallAmberMat),
        new THREE.Mesh(portalGeo, portalCyanMat),
      );
      grp.visible = false;
      this.group.add(grp);
      this.tunnelPool.push({ group: grp, activeSpec: null });
    }
  }

  private initSkylaneTraffic() {
    const rng = mulberry32(884211);
    const COUNT = this.game.input.isMobile ? 420 : 880;

    // Streamlined multi-part traffic airspeeder hull (fuselage + cabin)
    const mainFus = new THREE.CylinderGeometry(0.55, 0.78, 5.2, 8).rotateX(Math.PI / 2);
    mainFus.scale(1.35, 0.58, 1);
    const cab = new THREE.BoxGeometry(1.35, 0.42, 2.0);
    cab.translate(0, 0.36, -0.35);
    const hullGeo = mergeGeometries([mainFus, cab], false)!;
    mainFus.dispose();
    cab.dispose();

    const hullMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x6c8098,
        metalness: 0.36,
        roughness: 0.34,
      }),
      'imperialSteel',
      { repeatX: 2, repeatY: 2 },
    );
    protectCustomShaderMaterial(hullMat);
    applyHeightFloorFog(hullMat, 'coruscant-traffic-hull-floorfog-v2');

    // Bright twin golden-white headlights (+Z) & glowing crimson-amber skylane light-ribbon tail trails (-Z)
    const hlL = new THREE.BoxGeometry(0.46, 0.24, 0.34);
    hlL.translate(-0.62, 0.04, 2.66);
    const hlR = new THREE.BoxGeometry(0.46, 0.24, 0.34);
    hlR.translate(0.62, 0.04, 2.66);
    const tlBar = new THREE.BoxGeometry(1.88, 0.26, 0.36);
    tlBar.translate(0, 0.08, -2.66);
    const tlL = new THREE.BoxGeometry(0.52, 0.34, 0.32);
    tlL.translate(-0.84, 0.08, -2.68);
    const tlR = new THREE.BoxGeometry(0.52, 0.34, 0.32);
    tlR.translate(0.84, 0.08, -2.68);
    const tlRibbonL = new THREE.BoxGeometry(0.18, 0.14, 10.5);
    tlRibbonL.translate(-0.84, 0.08, -7.8);
    const tlRibbonR = new THREE.BoxGeometry(0.18, 0.14, 10.5);
    tlRibbonR.translate(0.84, 0.08, -7.8);
    const hlRibbon = new THREE.BoxGeometry(0.22, 0.12, 6.2);
    hlRibbon.translate(0, 0.04, 5.8);

    const setVCol = (g: THREE.BufferGeometry, r: number, gr: number, b: number) => {
      const n = g.attributes.position.count;
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        arr[i * 3] = r;
        arr[i * 3 + 1] = gr;
        arr[i * 3 + 2] = b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    };
    setVCol(hlL, 2.15, 1.94, 1.42);
    setVCol(hlR, 2.15, 1.94, 1.42);
    setVCol(tlBar, 2.25, 0.22, 0.14);
    setVCol(tlL, 2.55, 0.30, 0.16);
    setVCol(tlR, 2.55, 0.30, 0.16);
    setVCol(tlRibbonL, 1.45, 0.16, 0.08);
    setVCol(tlRibbonR, 1.45, 0.16, 0.08);
    setVCol(hlRibbon, 1.15, 0.96, 0.62);

    const glowGeo = mergeGeometries([hlL, hlR, tlBar, tlL, tlR, tlRibbonL, tlRibbonR, hlRibbon], false)!;
    hlL.dispose();
    hlR.dispose();
    tlBar.dispose();
    tlL.dispose();
    tlR.dispose();
    tlRibbonL.dispose();
    tlRibbonR.dispose();
    hlRibbon.dispose();

    const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    applyHeightFloorFog(glowMat, 'coruscant-traffic-glow-floorfog-v2');

    this.trafficBodyInst = new THREE.InstancedMesh(hullGeo, hullMat, COUNT);
    this.trafficGlowInst = new THREE.InstancedMesh(glowGeo, glowMat, COUNT);
    this.trafficBodyInst.frustumCulled = false;
    this.trafficGlowInst.frustumCulled = false;

    // 9 distinct vertical traffic tiers spanning from deep undercity (-192 m) up to high expressways (+305 m)!
    const tiers = [-192, -148, -96, -38, 22, 86, 152, 225, 305];
    const laneSubs = [6.5, 13.0, 19.5];
    const carColors = [
      new THREE.Color(0xdca428), // Coruscant yellow air-taxi
      new THREE.Color(0x4c627e), // Executive slate sedan
      new THREE.Color(0xa62c34), // Crimson sport speeder
      new THREE.Color(0x3e6e68), // Corellian teal transport
      new THREE.Color(0xa8b8cc), // Silver diplomat shuttle
    ];

    for (let i = 0; i < COUNT; i++) {
      const axis: 'x' | 'z' = i % 2 === 0 ? 'z' : 'x';
      const dir: 1 | -1 = rng() > 0.5 ? 1 : -1;
      const avenueMod = i % 12; // 12 avenues across 2400 m toroidal window
      const laneSub = laneSubs[Math.floor(rng() * laneSubs.length)];
      const laneOffset = dir > 0 ? laneSub : -laneSub;
      const tierY = tiers[i % tiers.length] + (rng() - 0.5) * 9;
      const isBus = rng() > 0.84;
      this.traffic.push({
        axis,
        dir,
        avenueMod,
        laneOffset,
        y: tierY,
        s: (rng() * 2 - 1) * TRAFFIC_HALF,
        speed: (isBus ? 40 : 58) + rng() * 40,
        scaleX: isBus ? 1.48 : 0.94 + rng() * 0.25,
        scaleY: isBus ? 1.56 : 0.94 + rng() * 0.25,
        scaleZ: isBus ? 2.18 : 0.96 + rng() * 0.34,
        nearMissCD: 0,
      });
      this.trafficBodyInst.setColorAt(i, carColors[Math.floor(rng() * carColors.length)]);
    }
    if (this.trafficBodyInst.instanceColor) this.trafficBodyInst.instanceColor.needsUpdate = true;
    this.group.add(this.trafficBodyInst, this.trafficGlowInst);
  }

  private initLargeCruisers() {
    const rng = mulberry32(441923);
    const COUNT = this.game.input.isMobile ? 14 : 22; // 16-24 Large Cruisers / Sky-Liners on desktop

    // Unit-normalized (1x1x1) sleek elongated dark Capital Cruiser / Sky-Liner geometry scaled per instance
    const hullParts: THREE.BufferGeometry[] = [];
    const mainBody = new THREE.BoxGeometry(0.86, 0.58, 0.88);
    hullParts.push(mainBody);
    const bowWedge = new THREE.ConeGeometry(0.48, 0.24, 4);
    bowWedge.rotateY(Math.PI * 0.25);
    bowWedge.rotateX(Math.PI * 0.5);
    bowWedge.scale(1.22, 0.72, 1.0);
    bowWedge.translate(0, -0.02, 0.52);
    hullParts.push(bowWedge);
    const dorsalDeck = new THREE.BoxGeometry(0.56, 0.24, 0.62);
    dorsalDeck.translate(0, 0.36, -0.06);
    hullParts.push(dorsalDeck);
    const bridgeFin = new THREE.BoxGeometry(0.20, 0.30, 0.22);
    bridgeFin.translate(0, 0.54, -0.22);
    hullParts.push(bridgeFin);
    const ventralKeel = new THREE.BoxGeometry(0.44, 0.22, 0.74);
    ventralKeel.translate(0, -0.34, -0.02);
    hullParts.push(ventralKeel);
    for (const s of [-1, 1]) {
      const sponson = new THREE.BoxGeometry(0.18, 0.34, 0.68);
      sponson.translate(s * 0.48, -0.04, -0.06);
      hullParts.push(sponson);
    }
    const cruiserHullGeo = mergeGeometries(hullParts, false)!;
    for (const g of hullParts) g.dispose();

    const cruiserHullMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x1c2536,
        metalness: 0.58,
        roughness: 0.36,
        emissive: new THREE.Color(0x0a101c),
        emissiveIntensity: 0.45,
      }),
      'imperialSteel',
      { repeatX: 4, repeatY: 4 },
    );
    protectCustomShaderMaterial(cruiserHullMat);
    applyHeightFloorFog(cruiserHullMat, 'coruscant-cruiser-hull-v1');

    // Glowing golden-orange panoramic side promenade window strips + bridge viewport + ventral nav beacons
    const winParts: THREE.BufferGeometry[] = [];
    const setVCol = (g: THREE.BufferGeometry, r: number, gr: number, b: number) => {
      const n = g.attributes.position.count;
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        arr[i * 3] = r;
        arr[i * 3 + 1] = gr;
        arr[i * 3 + 2] = b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    };
    for (const s of [-1, 1]) {
      const upperStrip = new THREE.BoxGeometry(0.05, 0.11, 0.72);
      upperStrip.translate(s * 0.455, 0.11, 0.02);
      setVCol(upperStrip, 1.95, 1.24, 0.44);
      winParts.push(upperStrip);

      const lowerStrip = new THREE.BoxGeometry(0.05, 0.09, 0.64);
      lowerStrip.translate(s * 0.575, -0.04, -0.05);
      setVCol(lowerStrip, 1.75, 0.92, 0.30);
      winParts.push(lowerStrip);
    }
    const bridgeSlit = new THREE.BoxGeometry(0.23, 0.08, 0.05);
    bridgeSlit.translate(0, 0.56, -0.10);
    setVCol(bridgeSlit, 1.85, 1.48, 0.72);
    winParts.push(bridgeSlit);

    for (const bz of [-0.34, 0.02, 0.34]) {
      const beacon = new THREE.BoxGeometry(0.09, 0.08, 0.09);
      beacon.translate(0, -0.46, bz);
      setVCol(beacon, 1.9, 0.36, 0.18);
      winParts.push(beacon);
    }
    const cruiserWinGeo = mergeGeometries(winParts, false)!;
    for (const g of winParts) g.dispose();
    const cruiserWinMat = new THREE.MeshBasicMaterial({ vertexColors: true });

    // Broad turquoise/amber engine thruster cluster at aft (-Z)
    const engParts: THREE.BufferGeometry[] = [];
    for (const ex of [-0.26, 0, 0.26]) {
      const nozzle = new THREE.BoxGeometry(0.20, 0.24, 0.08);
      nozzle.translate(ex, 0.0, -0.46);
      setVCol(nozzle, ex === 0 ? 0.52 : 1.75, ex === 0 ? 1.85 : 1.12, ex === 0 ? 2.15 : 0.42);
      engParts.push(nozzle);
    }
    const cruiserEngGeo = mergeGeometries(engParts, false)!;
    for (const g of engParts) g.dispose();
    const cruiserEngMat = new THREE.MeshBasicMaterial({ vertexColors: true });

    this.cruiserHullInst = new THREE.InstancedMesh(cruiserHullGeo, cruiserHullMat, COUNT);
    this.cruiserWindowInst = new THREE.InstancedMesh(cruiserWinGeo, cruiserWinMat, COUNT);
    this.cruiserEngineInst = new THREE.InstancedMesh(cruiserEngGeo, cruiserEngMat, COUNT);
    this.cruiserHullInst.frustumCulled = false;
    this.cruiserWindowInst.frustumCulled = false;
    this.cruiserEngineInst.frustumCulled = false;

    for (let i = 0; i < COUNT; i++) {
      const axis: 'x' | 'z' = i % 2 === 0 ? 'z' : 'x';
      const dir: 1 | -1 = rng() > 0.5 ? 1 : -1;
      const avenueMod = (i * 2 + (axis === 'x' ? 1 : 0)) % 12;
      const laneOffset = dir > 0 ? 7.5 : -7.5;
      this.cruisers.push({
        axis,
        dir,
        avenueMod,
        laneOffset,
        y: 52 + rng() * 168, // 52..220 m altitude along main avenues
        s: (rng() * 2 - 1) * TRAFFIC_HALF,
        speed: 24 + rng() * 14, // 24..38 m/s steady stately glide
        len: 65 + rng() * 70, // 65..135 m long
        wid: 14 + rng() * 8, // 14..22 m wide
        hgt: 10 + rng() * 6, // 10..16 m tall
        nearMissCD: 0,
      });
    }
    this.group.add(this.cruiserHullInst, this.cruiserWindowInst, this.cruiserEngineInst);
  }

  private updateLargeCruisers(h: number) {
    const R = 3.2;
    for (let i = 0; i < this.cruisers.length; i++) {
      const cr = this.cruisers[i];
      cr.s += cr.dir * cr.speed * h;
      if (cr.nearMissCD > 0) cr.nearMissCD -= h;

      const playerAlong = cr.axis === 'x' ? this.pos.x : this.pos.z;
      const playerPerp = cr.axis === 'x' ? this.pos.z : this.pos.x;
      if (cr.s - playerAlong > TRAFFIC_HALF) cr.s -= TRAFFIC_SPAN;
      else if (cr.s - playerAlong < -TRAFFIC_HALF) cr.s += TRAFFIC_SPAN;

      const modBase = cr.avenueMod * GRID_PITCH;
      const worldAvenue = Math.round((playerPerp - modBase) / TRAFFIC_SPAN) * TRAFFIC_SPAN + modBase;
      const laneCoord = worldAvenue + cr.laneOffset;
      const wx = cr.axis === 'x' ? cr.s : laneCoord;
      const wz = cr.axis === 'z' ? cr.s : laneCoord;
      const yaw = cr.axis === 'z' ? (cr.dir > 0 ? 0 : Math.PI) : cr.dir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;

      _q1.setFromAxisAngle(UP, yaw);
      _m4.compose(_v1.set(wx, cr.y, wz), _q1, _sc.set(cr.wid, cr.hgt, cr.len));
      this.cruiserHullInst.setMatrixAt(i, _m4);
      this.cruiserWindowInst.setMatrixAt(i, _m4);
      this.cruiserEngineInst.setMatrixAt(i, _m4);

      // Axis-aligned exact OBB bounce & scrape + CRUISER FLYBY near-miss bonus
      const halfX = (cr.axis === 'x' ? cr.len : cr.wid) * 0.5;
      const halfZ = (cr.axis === 'z' ? cr.len : cr.wid) * 0.5;
      const halfY = cr.hgt * 0.5;
      const dx = this.pos.x - wx;
      const dy = this.pos.y - cr.y;
      const dz = this.pos.z - wz;

      if (Math.abs(dx) < halfX + R && Math.abs(dy) < halfY + R && Math.abs(dz) < halfZ + R) {
        const penX = halfX + R - Math.abs(dx);
        const penY = halfY + R - Math.abs(dy);
        const penZ = halfZ + R - Math.abs(dz);
        if (penY <= penX && penY <= penZ) {
          this.pos.y = cr.y + (dy >= 0 ? halfY + R : -(halfY + R));
        } else if (penX <= penZ) {
          this.pos.x = wx + (dx >= 0 ? halfX + R : -(halfX + R));
        } else {
          this.pos.z = wz + (dz >= 0 ? halfZ + R : -(halfZ + R));
        }
        this.speed = Math.max(35, this.speed * 0.74);
        if (this.elapsed - this.lastHitT > 0.35) {
          this.applyPlayerScrape(16, 0xffb448);
        }
      } else if (
        cr.nearMissCD <= 0 &&
        this.speed > 55 &&
        Math.abs(dx) < halfX + 15 &&
        Math.abs(dy) < halfY + 13 &&
        Math.abs(dz) < halfZ + 15
      ) {
        cr.nearMissCD = 5.0;
        this.nearMisses++;
        this.boost = Math.min(this.spec.boostCap, this.boost + 24);
        this.game.hud.notice('CRUISER FLYBY! +BOOST', '#ffd268', 2.0);
        this.game.hud.flare('#ffb448', 0.24, 0.5, 0.5, 0.24);
        this.game.input.rumble(75, 0.22, 0.28);
      }
    }
    this.cruiserHullInst.instanceMatrix.needsUpdate = true;
    this.cruiserWindowInst.instanceMatrix.needsUpdate = true;
    this.cruiserEngineInst.instanceMatrix.needsUpdate = true;
  }

  /** Await all 3D Coruscant skyscraper pools & hero speeder GLBs behind the loading screen so spawning never stutters. */
  public async ensureAssetsReady(): Promise<void> {
    const isMob = this.game.input.isMobile;
    if (!this.heroBuildingsReadyPromise) {
      this.heroBuildingsReadyPromise = this.initHeroBuildingPools();
    }
    await Promise.all([
      loadFotgModel('xj6', isMob),
      loadFotgModel('koro2', isMob),
      loadFotgModel('laat', isMob),
      this.heroBuildingsReadyPromise,
    ]);
    if (this.built) {
      this.rebuildZamSpeederMesh();
      this.rebuildPatrolGunshipMeshes();
    }
    if (this.active) {
      this.rebuildPlayerSpeederMesh();
      this.updateStreamingWindow(true);
    }
  }

  private async initHeroBuildingPools() {
    const templates = await loadCoruscantBuildingTemplates(this.game.input.isMobile);
    if (!templates || templates.length === 0 || this.heroBuildingPools.length > 0) return;

    const MAX_HERO = this.game.input.isMobile ? 12 : 24;
    const hookedMats = new Set<THREE.Material>();
    let matSeq = 0;

    const pools: THREE.InstancedMesh[][] = [];
    for (const tpl of templates) {
      const partInsts: THREE.InstancedMesh[] = [];
      for (const part of tpl.parts) {
        if (!hookedMats.has(part.material)) {
          hookedMats.add(part.material);
          protectCustomShaderMaterial(part.material);
          applyHeightFloorFog(part.material, `coruscant-hero-bld-floorfog-v1-${++matSeq}`);
          part.material.needsUpdate = true;
        }
        const inst = new THREE.InstancedMesh(part.geometry, part.material, MAX_HERO);
        inst.frustumCulled = false;
        inst.castShadow = part.castShadow;
        inst.receiveShadow = part.receiveShadow;
        inst.count = 0;
        this.group.add(inst);
        partInsts.push(inst);
      }
      pools.push(partInsts);
    }
    this.heroBuildingPools = pools;
    if (this.active) {
      this.updateStreamingWindow(true);
    }
  }

  private initPatrolGunships() {
    const count = this.game.input.isMobile ? 2 : 4;
    const slConeGeo = new THREE.ConeGeometry(16, 165, 12, 1, true);
    slConeGeo.translate(0, -82.5, 0);
    const slMat = new THREE.MeshBasicMaterial({
      color: 0xdaf2ff,
      transparent: true,
      opacity: 0.085,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const tiers = [245, 132, 34, -68];

    for (let i = 0; i < count; i++) {
      const grp = new THREE.Group();
      const built = buildAirspeederMesh('laat_guard', this.game.input.isMobile);
      // Full heroic 14.5 m Coruscant Guard patrol gunships cruising the avenues (0.58 * 1.46 = 0.85x canon 17 m)
      built.root.scale.setScalar(1.46);
      protectCustomShaderObject(built.root);
      grp.add(built.root);

      const bigBeam = new THREE.Mesh(slConeGeo, slMat);
      bigBeam.position.set(0, -1.6, 4.2);
      bigBeam.rotation.x = 0.28;
      grp.add(bigBeam);

      this.group.add(grp);
      this.patrolGunships.push({
        group: grp,
        thrusters: built.thrusters,
        strobeL: built.strobeL!,
        strobeR: built.strobeR!,
        axis: i % 2 === 0 ? 'z' : 'x',
        dir: i < 2 ? -1 : 1,
        avenueMod: i * 2,
        laneOffset: (i % 2 === 0 ? 1 : -1) * 14.5,
        y: tiers[i % tiers.length],
        s: (i - 1.5) * 320,
        speed: 62 + i * 7,
        phase: i * 1.7,
      });
    }
  }

  private updatePatrolGunships(h: number) {
    const span = 1600;
    const half = span * 0.5;
    const flash = Math.sin(this.elapsed * 18) > 0;
    for (const pg of this.patrolGunships) {
      pg.s += pg.dir * pg.speed * h;
      const playerAlong = pg.axis === 'x' ? this.pos.x : this.pos.z;
      const playerPerp = pg.axis === 'x' ? this.pos.z : this.pos.x;
      if (pg.s - playerAlong > half) pg.s -= span;
      else if (pg.s - playerAlong < -half) pg.s += span;

      const modBase = pg.avenueMod * GRID_PITCH;
      const worldAvenue = Math.round((playerPerp - modBase) / 800) * 800 + modBase;
      const laneCoord = worldAvenue + pg.laneOffset;
      const gx = pg.axis === 'x' ? pg.s : laneCoord;
      const gz = pg.axis === 'z' ? pg.s : laneCoord;
      const gy = pg.y + Math.sin(this.elapsed * 0.8 + pg.phase) * 3.5;
      const yaw = pg.axis === 'z' ? (pg.dir > 0 ? 0 : Math.PI) : pg.dir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;

      pg.group.position.set(gx, gy, gz);
      pg.group.rotation.set(0, yaw, Math.sin(this.elapsed * 0.65 + pg.phase) * 0.06);
      if (pg.strobeL && pg.strobeR) {
        (pg.strobeL.material as THREE.MeshBasicMaterial).color.setHex(flash ? 0xff2838 : 0x38080c);
        (pg.strobeR.material as THREE.MeshBasicMaterial).color.setHex(!flash ? 0x38a4ff : 0x081c38);
      }
      for (const th of pg.thrusters) {
        th.scale.set(1.05, 1.05, 1.35 + Math.sin(this.elapsed * 34 + pg.phase) * 0.12);
      }
    }
  }

  private resetTrafficAroundPlayer() {
    for (let i = 0; i < this.traffic.length; i++) {
      const tc = this.traffic[i];
      const along = tc.axis === 'x' ? this.pos.x : this.pos.z;
      tc.s = along + (((i * 137.5) % TRAFFIC_SPAN) - TRAFFIC_HALF);
    }
    for (let i = 0; i < this.cruisers.length; i++) {
      const cr = this.cruisers[i];
      const along = cr.axis === 'x' ? this.pos.x : this.pos.z;
      cr.s = along + (((i * 317.3) % TRAFFIC_SPAN) - TRAFFIC_HALF);
    }
  }

  // ============================================================================
  // Deterministic Infinite Procedural Block Generator & Chunk Streamer
  // ============================================================================
  private getOrGenerateBlock(gx: number, gz: number): ProceduralBlockData {
    const key = `${gx},${gz}`;
    const cached = this.blockCache.get(key);
    if (cached) return cached;

    // Prevent unbounded growth over multi-hour infinite flights
    if (this.blockCache.size > 1100) {
      const firstKey = this.blockCache.keys().next().value;
      if (firstKey !== undefined) this.blockCache.delete(firstKey);
    }

    const rng = mulberry32(cellHash32(gx, gz, 4202));
    const cx = gx * GRID_PITCH + 100;
    const cz = gz * GRID_PITCH + 100;

    // Smooth procedural biome field across infinite (gx, gz)
    const nA = valueNoise2D(gx * 0.16 + 3.1, gz * 0.16 - 1.7);
    const nB = valueNoise2D(gx * 0.15 - 8.4, gz * 0.15 + 5.2);
    let biome: BiomeKind;
    if (Math.abs(gx) <= 2 && gz >= 0 && gz <= 5) {
      biome = 'senate'; // Iconic high spires along the opening Senate avenue
    } else if (gx >= -3 && gx <= -1 && gz >= -4 && gz <= 1) {
      biome = 'industrial'; // Industrial power-coupling sector near opening loop
    } else if (nA > 0.62) {
      biome = 'senate';
    } else if (nA < 0.34) {
      biome = 'industrial';
    } else if (nB > 0.54) {
      biome = 'outlander';
    } else {
      biome = 'commercial';
    }

    const dPal = getDistrictPaletteAt(gx, gz);
    const palette =
      biome === 'industrial'
        ? [
            new THREE.Color(0xa87658),
            new THREE.Color(0x926854),
            new THREE.Color(0x7c6a64),
            new THREE.Color(0xb47c54),
            new THREE.Color(0x6e6a74),
          ]
        : [
            new THREE.Color(0x96b4da),
            new THREE.Color(0xcab090),
            new THREE.Color(0x849ec6),
            new THREE.Color(0xb498ae),
            new THREE.Color(0x7c96b8),
          ];
    const neonPalettes: Record<BiomeKind, number[]> = {
      senate: [0x58e4ff, 0xffbe42, dPal.hex],
      commercial: [0x48dcff, 0xffae38, 0xff486c, dPal.hex],
      outlander: [0xff2e98, 0x38f2ff, 0xffaa28, 0xc44dff, dPal.hex],
      industrial: [0xff8a24, 0x38dcff, 0xff5a28, dPal.hex],
    };
    const holoColors = [0x32f0ff, 0x42ff84, 0xffe048, 0xff42c8];

    const boxes: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const octs: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const heroTowers: { variant: number; m: THREE.Matrix4; c: THREE.Color; useOct: boolean }[] = [];
    const spires: THREE.Matrix4[] = [];
    const bridgeMats: THREE.Matrix4[] = [];
    const neons: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const pipes: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const tanks: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const flarePositions: THREE.Vector3[] = [];
    const holoPillars: HoloPillarSpec[] = [];
    const towers: { minX: number; maxX: number; minZ: number; maxZ: number; topY: number }[] = [];
    const bridges: SkybridgeCollider[] = [];

    const nearOpeningDrop = Math.abs(cx - 100) < 120 && Math.abs(cz - 200) < 180;
    const awayFromOpeningDrop = !(Math.abs(cx) < 220 && Math.abs(cz - 200) < 240);

    // Deterministic Illuminated Fly-Through Megastructure Tunnel on wide commercial / senate / industrial blocks
    let tunnel: BuildingTunnelSpec | null = null;
    if (biome !== 'outlander' && awayFromOpeningDrop && rng() > 0.74) {
      const tunnelLevels = [-95, -20, 65];
      const ty = tunnelLevels[Math.floor(rng() * tunnelLevels.length)];
      const tAxis: 'x' | 'z' = rng() > 0.5 ? 'x' : 'z';
      tunnel = {
        key: `t:${gx},${gz}`,
        axis: tAxis,
        cx,
        cy: ty,
        cz,
        halfW: 17, // 34 m wide
        halfH: 12, // 24 m tall
        halfL: 74, // 148 m long, cleanly piercing the 142 m block from avenue to avenue
      };
    }

    // Deep foundation pedestal plunging all the way down to FOG_BASE_Y (-238 m)
    const rawPedTop =
      biome === 'industrial'
        ? -168 + rng() * 48
        : biome === 'outlander'
          ? -125 + rng() * 65
          : biome === 'commercial'
            ? -82 + rng() * 72
            : -48 + rng() * 68;
    const pedTop = tunnel ? Math.max(rawPedTop, tunnel.cy + tunnel.halfH + 18) : rawPedTop;
    const pedW = 142;
    const pedCol = palette[Math.floor(rng() * palette.length)];

    if (tunnel) {
      // Visually carve a genuine 34 m x 24 m hollow bore through the 142 m megastructure pedestal!
      const tunBot = tunnel.cy - tunnel.halfH;
      const tunTop = tunnel.cy + tunnel.halfH;
      const lowH = tunBot - FOG_BASE_Y;
      if (lowH > 2) {
        boxes.push({
          m: new THREE.Matrix4().compose(
            _v1.set(cx, FOG_BASE_Y + lowH * 0.5, cz),
            _q1.identity(),
            _sc.set(pedW, lowH, pedW),
          ),
          c: pedCol,
        });
      }
      const highH = pedTop - tunTop;
      if (highH > 2) {
        boxes.push({
          m: new THREE.Matrix4().compose(
            _v1.set(cx, tunTop + highH * 0.5, cz),
            _q1.identity(),
            _sc.set(pedW, highH, pedW),
          ),
          c: pedCol,
        });
      }
      const flankSpan = pedW * 0.5 - tunnel.halfW; // 71 - 17 = 54 m per flank
      const flankCenter = tunnel.halfW + flankSpan * 0.5;
      const boreH = tunnel.halfH * 2;
      for (const s of [-1, 1]) {
        if (tunnel.axis === 'x') {
          boxes.push({
            m: new THREE.Matrix4().compose(
              _v1.set(cx, tunnel.cy, cz + s * flankCenter),
              _q1.identity(),
              _sc.set(pedW, boreH, flankSpan),
            ),
            c: pedCol,
          });
        } else {
          boxes.push({
            m: new THREE.Matrix4().compose(
              _v1.set(cx + s * flankCenter, tunnel.cy, cz),
              _q1.identity(),
              _sc.set(flankSpan, boreH, pedW),
            ),
            c: pedCol,
          });
        }
      }
    } else {
      const pedH = pedTop - FOG_BASE_Y;
      const mPed = new THREE.Matrix4().compose(
        _v1.set(cx, FOG_BASE_Y + pedH * 0.5, cz),
        _q1.identity(),
        _sc.set(pedW, pedH, pedW),
      );
      boxes.push({ m: mPed, c: pedCol });
    }

    // 1 to 3 Skyscrapers rising from the deep pedestal up into the high Coruscant skyways
    const numTowers = biome === 'senate' ? 2 + (rng() > 0.42 ? 1 : 0) : 1 + (rng() > 0.32 ? 1 : 0);
    let highestSpirePos: THREE.Vector3 | null = null;
    let highestY = pedTop;

    for (let t = 0; t < numTowers; t++) {
      const tw = numTowers === 1 ? 78 + rng() * 38 : 45 + rng() * 27;
      const td = numTowers === 1 ? 78 + rng() * 38 : 45 + rng() * 27;
      const offX = numTowers === 1 ? (rng() - 0.5) * 18 : t === 0 ? -31 : t === 1 ? 31 : 0;
      const offZ = numTowers === 1 ? (rng() - 0.5) * 18 : t === 2 ? 30 : (rng() - 0.5) * 26;
      const tx = cx + offX;
      const tz = cz + offZ;

      const rawMaxTop =
        biome === 'senate'
          ? 350 + rng() * 195 // up to +545 m!
          : biome === 'industrial'
            ? 145 + rng() * 165
            : biome === 'outlander'
              ? 195 + rng() * 185
              : 245 + rng() * 205;
      const maxTop = Math.max(rawMaxTop, pedTop + 72);

      const th = maxTop - pedTop;
      const useOct = biome === 'industrial' ? rng() > 0.42 : rng() > 0.56;
      const tint = palette[Math.floor(rng() * palette.length)];
      const heroVariant = rng() < 0.72 ? Math.floor(rng() * 5) : -1;

      if (heroVariant >= 0) {
        const flip180 = rng() > 0.5 ? Math.PI : 0;
        _q1.setFromAxisAngle(UP, flip180);
        const mHero = new THREE.Matrix4().compose(
          _v1.set(tx, pedTop + th * 0.5, tz),
          _q1,
          _sc.set(tw, th, td),
        );
        heroTowers.push({ variant: heroVariant, m: mHero, c: tint, useOct });
      } else {
        const mMain = new THREE.Matrix4().compose(
          _v1.set(tx, pedTop + th * 0.5, tz),
          _q1.identity(),
          _sc.set(tw, th, td),
        );
        if (useOct) octs.push({ m: mMain, c: tint });
        else boxes.push({ m: mMain, c: tint });
      }

      // Mid-altitude architectural shoulder terrace so towers have rich stepped Art-Deco profiles from high to deep
      if (heroVariant < 0 && th > 280 && numTowers <= 2) {
        const shTop = pedTop + th * (0.42 + rng() * 0.16);
        const shH = shTop - pedTop;
        const shW = Math.min(136, tw * 1.24);
        const shD = Math.min(136, td * 1.18);
        const mShoulder = new THREE.Matrix4().compose(
          _v1.set(clamp(tx, cx - 70 + shW * 0.5, cx + 70 - shW * 0.5), pedTop + shH * 0.5, clamp(tz, cz - 70 + shD * 0.5, cz + 70 - shD * 0.5)),
          _q1.identity(),
          _sc.set(shW, shH, shD),
        );
        boxes.push({ m: mShoulder, c: tint });
      }

      // Upper Art-Deco crown setback + spire antenna
      let finalTop = maxTop;
      if (heroVariant < 0 && maxTop > 275) {
        const subH = 38 + rng() * 54;
        const subW = tw * 0.60;
        const subD = td * 0.60;
        const mSub = new THREE.Matrix4().compose(
          _v1.set(tx, maxTop + subH * 0.5, tz),
          _q1.identity(),
          _sc.set(subW, subH, subD),
        );
        if (useOct) octs.push({ m: mSub, c: tint });
        else boxes.push({ m: mSub, c: tint });
        finalTop += subH;

        const spireH = 32 + rng() * 24;
        spires.push(
          new THREE.Matrix4().compose(
            _v1.set(tx, finalTop + spireH * 0.5, tz),
            _q1.identity(),
            _sc.set(1, spireH, 1),
          ),
        );
      }

      if (finalTop > highestY) {
        highestY = finalTop;
        highestSpirePos = new THREE.Vector3(tx, Math.min(finalTop, 260), tz);
      }

      towers.push({
        minX: tx - tw * 0.5,
        maxX: tx + tw * 0.5,
        minZ: tz - td * 0.5,
        maxZ: tz + td * 0.5,
        topY: finalTop,
      });

      // Vertical Neon Avenue Holo-Billboards (lower levels saturated with 5-color district hues!)
      const neonChance = biome === 'outlander' ? 0.90 : biome === 'commercial' ? 0.62 : 0.40;
      if (rng() < neonChance) {
        const pal = neonPalettes[biome];
        const signH = 28 + rng() * 44;
        const minSignY = biome === 'outlander' ? -135 : -85;
        const maxSignY = Math.max(minSignY + 30, Math.min(185, maxTop - 55));
        const signY = minSignY + rng() * (maxSignY - minSignY);
        const nCol = new THREE.Color(signY < 45 && rng() < 0.68 ? dPal.hex : pal[Math.floor(rng() * pal.length)]);
        const faceX = rng() > 0.5;
        const signW = 10 + rng() * 9;
        const sx = faceX ? (offX >= 0 ? cx + 71.6 : cx - 71.6) : tx;
        const sz = faceX ? tz : offZ >= 0 ? cz + 71.6 : cz - 71.6;
        // Keep signs clear of any carved tunnel opening on this block
        const blocksTunnelFace =
          tunnel !== null &&
          Math.abs(signY - tunnel.cy) < tunnel.halfH + signH * 0.55 &&
          ((faceX && tunnel.axis === 'x' && Math.abs(sz - tunnel.cz) < tunnel.halfW + signW) ||
            (!faceX && tunnel.axis === 'z' && Math.abs(sx - tunnel.cx) < tunnel.halfW + signW));
        if (!blocksTunnelFace) {
          neons.push({
            m: new THREE.Matrix4().compose(
              _v1.set(sx, signY, sz),
              _q1.identity(),
              _sc.set(faceX ? 0.9 : signW, signH, faceX ? signW : 0.9),
            ),
            c: nCol,
          });
        }
      }
    }

    // Lower-Level District Neon Trim Strips along pedestal ledges for vivid 5-color lower canyon identity
    if (rng() < 0.72) {
      const stripY = clamp(pedTop - 16 - rng() * 42, -195, 36);
      const stripClearOfTunnel = !tunnel || Math.abs(stripY - tunnel.cy) > tunnel.halfH + 6;
      if (stripClearOfTunnel) {
        const sCol = new THREE.Color(dPal.hex);
        const onXFace = rng() > 0.5;
        const sideSign = rng() > 0.5 ? 1 : -1;
        neons.push({
          m: new THREE.Matrix4().compose(
            _v1.set(onXFace ? cx + sideSign * 71.5 : cx, stripY, onXFace ? cz : cz + sideSign * 71.5),
            _q1.identity(),
            _sc.set(onXFace ? 0.85 : 96, 2.2, onXFace ? 96 : 0.85),
          ),
          c: sCol,
        });
      }
    }

    // "The Works" Industrial Zones: Heavy Refinery Pipelines, Storage Tanks & Flickering Gas Flare Chimneys
    if (biome === 'industrial') {
      const rustCols = [
        new THREE.Color(0x6e4a38),
        new THREE.Color(0x525864),
        new THREE.Color(0x82543a),
        new THREE.Color(0x464a52),
      ];
      // 3 to 5 horizontal industrial conduits crisscrossing lower refinery decks (y = -185..-85 m)
      const pipeCount = 3 + Math.floor(rng() * 3);
      for (let p = 0; p < pipeCount; p++) {
        const py = -185 + rng() * 100;
        if (tunnel && Math.abs(py - tunnel.cy) < tunnel.halfH + 8) continue;
        const alongX = p % 2 === 0;
        const pRad = 1.6 + rng() * 1.6;
        const pLen = 62 + rng() * 78;
        const edgeSide = (p % 3 === 0 ? -1 : 1) * (54 + rng() * 19);
        const px = alongX ? cx + (rng() - 0.5) * 14 : cx + edgeSide;
        const pz = alongX ? cz + edgeSide : cz + (rng() - 0.5) * 14;
        if (alongX) _q1.identity();
        else _q1.setFromAxisAngle(UP, Math.PI * 0.5);
        pipes.push({
          m: new THREE.Matrix4().compose(_v1.set(px, py, pz), _q1, _sc.set(pLen, pRad, pRad)),
          c: rustCols[Math.floor(rng() * rustCols.length)],
        });
      }

      // 2 to 3 heavy refinery tanks & tall smokestack chimneys crowned with flickering gas flares
      const stackCount = 2 + (rng() > 0.45 ? 1 : 0);
      for (let st = 0; st < stackCount; st++) {
        const isChimney = st < 2;
        const sx = cx + (st === 0 ? -52 : st === 1 ? 52 : (rng() - 0.5) * 60);
        const sz = cz + (st === 0 ? 50 : st === 1 ? -50 : 54);
        const rad = isChimney ? 3.2 + rng() * 1.6 : 7.0 + rng() * 3.5;
        const hgt = isChimney ? 54 + rng() * 58 : 26 + rng() * 24;
        const baseY = pedTop;
        tanks.push({
          m: new THREE.Matrix4().compose(
            _v1.set(sx, baseY + hgt * 0.5, sz),
            _q1.identity(),
            _sc.set(rad, hgt, rad),
          ),
          c: rustCols[Math.floor(rng() * rustCols.length)],
        });
        if (isChimney && rng() < 0.78) {
          flarePositions.push(new THREE.Vector3(sx, baseY + hgt + 0.8, sz));
        }
      }
    }

    // Tall Cylindrical Hologram Ad Pillars mounted along commercial, outlander & senate ledges
    const holoChance = biome === 'outlander' ? 0.84 : biome === 'commercial' ? 0.68 : biome === 'senate' ? 0.46 : 0;
    if (holoChance > 0 && rng() < holoChance) {
      const hCount = biome === 'outlander' && rng() > 0.52 ? 2 : 1;
      for (let hp = 0; hp < hCount; hp++) {
        const radius = 6.0 + rng() * 2.0; // 6..8 m radius
        const height = 36.0 + rng() * 16.0; // 36..52 m tall
        const hy = clamp(-110 + rng() * 350, -110, Math.min(240, highestY - 30));
        const cornerX = (hp === 0 ? 1 : -1) * (rng() > 0.5 ? 1 : -1);
        const cornerZ = rng() > 0.5 ? 1 : -1;
        const hx = cx + cornerX * (58 + rng() * 15);
        const hz = cz + cornerZ * (58 + rng() * 15);
        // Keep hologram pillars outside tunnel portals
        if (tunnel && Math.abs(hy - tunnel.cy) < tunnel.halfH + height * 0.55) continue;
        const colorHex = holoColors[Math.floor(rng() * holoColors.length)];
        holoPillars.push({
          pos: new THREE.Vector3(hx, hy, hz),
          radius,
          height,
          colorHex,
          seed: (cellHash32(gx, gz, 307 + hp * 17) & 0xff) * 0.04,
        });
      }
    }

    // Multi-Level Cross-Avenue Skybridges spanning from Deep Underworld (-138 m) up to High Skyways (+298 m)!
    const bridgeLevels = [-138, -62, 22, 112, 202, 298];
    if (!nearOpeningDrop && rng() > 0.44) {
      const bCount = biome === 'outlander' || biome === 'commercial' ? (rng() > 0.55 ? 2 : 1) : 1;
      for (let b = 0; b < bCount; b++) {
        const by = bridgeLevels[(Math.floor(rng() * bridgeLevels.length) + b * 2) % bridgeLevels.length];
        if (by > highestY - 25) continue;
        if (tunnel && Math.abs(by - tunnel.cy) < 30) continue;
        const spanZ = b === 1;
        if (!spanZ) {
          const avX = (gx + 1) * GRID_PITCH;
          bridgeMats.push(
            new THREE.Matrix4().compose(_v1.set(avX, by, cz), _q1.identity(), _sc.set(1, 1, 1)),
          );
          bridges.push({
            minX: avX - 29,
            maxX: avX + 29,
            minY: by - 3.6,
            maxY: by + 3.6,
            minZ: cz - 7.0,
            maxZ: cz + 7.0,
          });
        } else {
          const avZ = (gz + 1) * GRID_PITCH;
          _q1.setFromAxisAngle(UP, Math.PI * 0.5);
          bridgeMats.push(
            new THREE.Matrix4().compose(_v1.set(cx, by, avZ), _q1, _sc.set(1, 1, 1)),
          );
          bridges.push({
            minX: cx - 7.0,
            maxX: cx + 7.0,
            minY: by - 3.6,
            maxY: by + 3.6,
            minZ: avZ - 29,
            maxZ: avZ + 29,
          });
        }
      }
    }

    // Deep-Level Volumetric 3D Plasma Power Couplings in Industrial Sectors
    let coupling: ProceduralCouplingSpec | null = null;
    if (biome === 'industrial' && rng() > 0.42) {
      const spanAlongX = rng() > 0.45;
      coupling = {
        axis: spanAlongX ? 'x' : 'z',
        cx: spanAlongX ? gx * GRID_PITCH : cx,
        cz: spanAlongX ? cz : gz * GRID_PITCH,
        y: -146 + Math.floor(rng() * 3) * 28,
        span: 48,
        seed: (cellHash32(gx, gz, 99) & 0xff) * 0.37,
      };
    }

    // Procedural Skylane Boost Portals across High, Mid, and Deep levels
    let gatePos: THREE.Vector3 | null = null;
    let gateYaw = 0;
    if (rng() > 0.82) {
      const gateTiers = [-132, -40, 52, 165, 285];
      const gy = gateTiers[Math.floor(rng() * gateTiers.length)];
      const onXAvenue = rng() > 0.5;
      gatePos = new THREE.Vector3(onXAvenue ? gx * GRID_PITCH : cx, gy, onXAvenue ? cz : gz * GRID_PITCH);
      gateYaw = onXAvenue ? 0 : Math.PI * 0.5;
    }

    // Procedural Free-Roam Bounty Drones (both high spire scouts and deep underworld probes)
    let dronePos: THREE.Vector3 | null = null;
    if (rng() > 0.85) {
      const droneTiers = [-118, -25, 85, 245, 340];
      dronePos = new THREE.Vector3(
        gx * GRID_PITCH,
        droneTiers[Math.floor(rng() * droneTiers.length)],
        gz * GRID_PITCH,
      );
    }

    const searchlightPos = rng() > 0.87 ? highestSpirePos : null;

    const data: ProceduralBlockData = {
      gx,
      gz,
      biome,
      minX: cx - 71,
      maxX: cx + 71,
      minZ: cz - 71,
      maxZ: cz + 71,
      pedestalTop: pedTop,
      towers,
      bridges,
      heroTowers,
      boxes,
      octs,
      spires,
      bridgeMats,
      neons,
      pipes,
      tanks,
      flarePositions,
      holoPillars,
      tunnel,
      coupling,
      gatePos,
      gateYaw,
      dronePos,
      searchlightPos,
    };
    this.blockCache.set(key, data);
    return data;
  }

  private updateStreamingWindow(force = false) {
    const cellX = Math.floor(this.pos.x / GRID_PITCH);
    const cellZ = Math.floor(this.pos.z / GRID_PITCH);
    if (!force && cellX === this.streamedCellX && cellZ === this.streamedCellZ) return;

    this.streamedCellX = cellX;
    this.streamedCellZ = cellZ;

    const R = this.game.input.isMobile ? 5 : 7; // 15x15 = 225 blocks (3.0 km x 3.0 km window around player!)
    this.activeBlocks.length = 0;

    let nBox = 0;
    let nOct = 0;
    let nSpire = 0;
    let nBridge = 0;
    let nNeon = 0;
    let nPipe = 0;
    let nTank = 0;

    const maxBox = this.boxInst.instanceMatrix.count;
    const maxOct = this.octInst.instanceMatrix.count;
    const maxSpire = this.spireInst.instanceMatrix.count;
    const maxBridge = this.bridgeInst.instanceMatrix.count;
    const maxNeon = this.neonInst.instanceMatrix.count;
    const maxPipe = this.pipeInst.instanceMatrix.count;
    const maxTank = this.tankInst.instanceMatrix.count;
    const hasHeroPools = this.heroBuildingPools.length > 0;
    const nHero = new Array<number>(this.heroBuildingPools.length).fill(0);
    const maxHero = hasHeroPools ? (this.heroBuildingPools[0][0]?.instanceMatrix.count ?? 0) : 0;

    const candidateCouplings: ProceduralCouplingSpec[] = [];
    const candidateGates: { key: string; pos: THREE.Vector3; yaw: number; distSq: number }[] = [];
    const candidateDrones: { key: string; pos: THREE.Vector3; distSq: number }[] = [];
    const candidateLights: { pos: THREE.Vector3; distSq: number }[] = [];
    const candidateFlares: { pos: THREE.Vector3; distSq: number }[] = [];
    const candidateHolos: { spec: HoloPillarSpec; distSq: number }[] = [];
    const candidateTunnels: { spec: BuildingTunnelSpec; distSq: number }[] = [];

    // Also include dedicated Stage 3 chase power couplings when in Episode II Chase
    if (this.modeKind === 'chase') {
      for (const cs of this.chaseCouplingSpecs) candidateCouplings.push(cs);
    }

    const heroMaxDistSq = this.game.input.isMobile ? 4 : 9;
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const dSq = dx * dx + dz * dz;
        const blk = this.getOrGenerateBlock(cellX + dx, cellZ + dz);
        this.activeBlocks.push(blk);

        for (let i = 0; i < blk.boxes.length && nBox < maxBox; i++) {
          this.boxInst.setMatrixAt(nBox, blk.boxes[i].m);
          this.boxInst.setColorAt(nBox, blk.boxes[i].c);
          nBox++;
        }
        for (let i = 0; i < blk.octs.length && nOct < maxOct; i++) {
          this.octInst.setMatrixAt(nOct, blk.octs[i].m);
          this.octInst.setColorAt(nOct, blk.octs[i].c);
          nOct++;
        }
        for (let i = 0; i < blk.heroTowers.length; i++) {
          const ht = blk.heroTowers[i];
          const vIdx = hasHeroPools && dSq <= heroMaxDistSq ? ht.variant % this.heroBuildingPools.length : -1;
          if (vIdx >= 0 && nHero[vIdx] < maxHero) {
            const idx = nHero[vIdx]++;
            const pool = this.heroBuildingPools[vIdx];
            for (let p = 0; p < pool.length; p++) {
              pool[p].setMatrixAt(idx, ht.m);
            }
          } else if (ht.useOct && nOct < maxOct) {
            this.octInst.setMatrixAt(nOct, ht.m);
            this.octInst.setColorAt(nOct, ht.c);
            nOct++;
          } else if (nBox < maxBox) {
            this.boxInst.setMatrixAt(nBox, ht.m);
            this.boxInst.setColorAt(nBox, ht.c);
            nBox++;
          }
        }
        for (let i = 0; i < blk.spires.length && nSpire < maxSpire; i++) {
          this.spireInst.setMatrixAt(nSpire++, blk.spires[i]);
        }
        for (let i = 0; i < blk.bridgeMats.length && nBridge < maxBridge; i++) {
          this.bridgeInst.setMatrixAt(nBridge++, blk.bridgeMats[i]);
        }
        for (let i = 0; i < blk.neons.length && nNeon < maxNeon; i++) {
          this.neonInst.setMatrixAt(nNeon, blk.neons[i].m);
          this.neonInst.setColorAt(nNeon, blk.neons[i].c);
          nNeon++;
        }
        for (let i = 0; i < blk.pipes.length && nPipe < maxPipe; i++) {
          this.pipeInst.setMatrixAt(nPipe, blk.pipes[i].m);
          this.pipeInst.setColorAt(nPipe, blk.pipes[i].c);
          nPipe++;
        }
        for (let i = 0; i < blk.tanks.length && nTank < maxTank; i++) {
          this.tankInst.setMatrixAt(nTank, blk.tanks[i].m);
          this.tankInst.setColorAt(nTank, blk.tanks[i].c);
          nTank++;
        }
        for (let i = 0; i < blk.flarePositions.length; i++) {
          candidateFlares.push({ pos: blk.flarePositions[i], distSq: dSq });
        }
        for (let i = 0; i < blk.holoPillars.length; i++) {
          if (dSq <= 36) candidateHolos.push({ spec: blk.holoPillars[i], distSq: dSq });
        }
        if (blk.tunnel && dSq <= 25) {
          candidateTunnels.push({ spec: blk.tunnel, distSq: dSq });
        }

        if (blk.coupling && dSq <= 25) candidateCouplings.push(blk.coupling);
        if (blk.gatePos && dSq <= 25) {
          candidateGates.push({
            key: `g:${blk.gx},${blk.gz}`,
            pos: blk.gatePos,
            yaw: blk.gateYaw,
            distSq: dSq,
          });
        }
        if (this.modeKind === 'freeroam' && blk.dronePos && dSq <= 25) {
          candidateDrones.push({
            key: `d:${blk.gx},${blk.gz}`,
            pos: blk.dronePos,
            distSq: dSq,
          });
        }
        if (blk.searchlightPos) {
          candidateLights.push({ pos: blk.searchlightPos, distSq: dSq });
        }
      }
    }

    this.boxInst.count = nBox;
    this.boxInst.instanceMatrix.needsUpdate = true;
    if (this.boxInst.instanceColor) this.boxInst.instanceColor.needsUpdate = true;

    this.octInst.count = nOct;
    this.octInst.instanceMatrix.needsUpdate = true;
    if (this.octInst.instanceColor) this.octInst.instanceColor.needsUpdate = true;

    this.spireInst.count = nSpire;
    this.spireInst.instanceMatrix.needsUpdate = true;

    this.bridgeInst.count = nBridge;
    this.bridgeInst.instanceMatrix.needsUpdate = true;

    this.neonInst.count = nNeon;
    this.neonInst.instanceMatrix.needsUpdate = true;
    if (this.neonInst.instanceColor) this.neonInst.instanceColor.needsUpdate = true;

    this.pipeInst.count = nPipe;
    this.pipeInst.instanceMatrix.needsUpdate = true;
    if (this.pipeInst.instanceColor) this.pipeInst.instanceColor.needsUpdate = true;

    this.tankInst.count = nTank;
    this.tankInst.instanceMatrix.needsUpdate = true;
    if (this.tankInst.instanceColor) this.tankInst.instanceColor.needsUpdate = true;

    for (let v = 0; v < this.heroBuildingPools.length; v++) {
      const cnt = nHero[v];
      for (const inst of this.heroBuildingPools[v]) {
        inst.count = cnt;
        inst.instanceMatrix.needsUpdate = true;
      }
    }

    // Bind nearest "The Works" Flickering Gas Flare Stacks
    candidateFlares.sort((a, b) => a.distSq - b.distSq);
    for (let i = 0; i < this.gasFlarePool.length; i++) {
      const slot = this.gasFlarePool[i];
      const f = candidateFlares[i];
      if (f) {
        slot.pos.copy(f.pos);
        slot.group.position.copy(f.pos);
        slot.group.visible = true;
      } else {
        slot.group.visible = false;
      }
    }

    // Bind nearest Tall Cylindrical Hologram Ad Pillars
    candidateHolos.sort((a, b) => a.distSq - b.distSq);
    for (let i = 0; i < this.holoPillarPool.length; i++) {
      const slot = this.holoPillarPool[i];
      const h = candidateHolos[i];
      if (h) {
        slot.group.position.copy(h.spec.pos);
        slot.group.scale.set(h.spec.radius, h.spec.height, h.spec.radius);
        slot.outerMat.uniforms.uColor.value.setHex(h.spec.colorHex);
        slot.outerMat.uniforms.uSeed.value = h.spec.seed;
        slot.innerMat.uniforms.uColor.value.setHex(h.spec.colorHex);
        slot.innerMat.uniforms.uSeed.value = h.spec.seed + 2.7;
        slot.ringMat.color.setHex(h.spec.colorHex);
        slot.group.visible = true;
      } else {
        slot.group.visible = false;
      }
    }

    // Bind nearest Illuminated Fly-Through Megastructure Tunnels
    candidateTunnels.sort((a, b) => a.distSq - b.distSq);
    for (let i = 0; i < this.tunnelPool.length; i++) {
      const slot = this.tunnelPool[i];
      const t = candidateTunnels[i];
      if (t) {
        slot.activeSpec = t.spec;
        slot.group.position.set(t.spec.cx, t.spec.cy, t.spec.cz);
        slot.group.rotation.y = t.spec.axis === 'z' ? 0 : Math.PI * 0.5;
        slot.group.visible = true;
      } else {
        slot.activeSpec = null;
        slot.group.visible = false;
      }
    }

    // Bind nearest Power Couplings to pool
    for (let i = 0; i < this.couplingPool.length; i++) {
      const slot = this.couplingPool[i];
      const spec = candidateCouplings[i] ?? null;
      slot.activeSpec = spec;
      if (spec) {
        slot.group.visible = true;
        slot.group.position.set(spec.cx, spec.y, spec.cz);
        slot.group.rotation.y = spec.axis === 'x' ? 0 : Math.PI * 0.5;
      } else {
        slot.group.visible = false;
      }
    }

    // Bind nearest Skylane Boost Portals to pool
    candidateGates.sort((a, b) => a.distSq - b.distSq);
    for (let i = 0; i < this.gatePool.length; i++) {
      const slot = this.gatePool[i];
      const g = candidateGates[i];
      if (g) {
        slot.key = g.key;
        slot.pos.copy(g.pos);
        slot.mesh.position.copy(g.pos);
        slot.mesh.rotation.set(0, g.yaw, 0);
        slot.mesh.visible = true;
      } else {
        slot.key = '';
        slot.mesh.visible = false;
      }
    }

    // Bind nearest Free-Roam Bounty Drones to pool
    candidateDrones.sort((a, b) => a.distSq - b.distSq);
    for (let i = 0; i < this.dronePool.length; i++) {
      const slot = this.dronePool[i];
      const d = candidateDrones[i];
      if (d && this.modeKind === 'freeroam') {
        const respawnAt = this.destroyedDrones.get(d.key) ?? -1;
        const alive = this.elapsed >= respawnAt;
        if (slot.key !== d.key) {
          slot.hp = 45;
        }
        slot.key = d.key;
        slot.basePos.copy(d.pos);
        slot.pos.copy(d.pos);
        slot.group.position.copy(d.pos);
        slot.active = alive;
        slot.group.visible = alive;
      } else {
        slot.key = '';
        slot.active = false;
        slot.group.visible = false;
      }
    }

    // Bind nearest Volumetric Searchlights
    candidateLights.sort((a, b) => a.distSq - b.distSq);
    for (let i = 0; i < this.searchlights.length; i++) {
      const sl = this.searchlights[i];
      const c = candidateLights[i];
      if (c) {
        sl.mesh.position.copy(c.pos);
        sl.mesh.visible = true;
      } else {
        sl.mesh.visible = false;
      }
    }
  }

  // ============================================================================
  // Frame Update: Infinite Streaming, Undercity Streets, 9-Tier Traffic & Flight
  // ============================================================================
  update(dt: number) {
    if (!this.active) return;
    const h = Math.min(dt, 0.05);
    this.elapsed += h;

    const uTimeSky = (this.skyDome.material as THREE.ShaderMaterial).uniforms.uTime;
    if (uTimeSky) uTimeSky.value = this.elapsed;
    for (const fm of this.floorFogMats) {
      fm.uniforms.uTime.value = this.elapsed;
    }
    if (this.gasFlareMat) {
      this.gasFlareMat.uniforms.uTime.value = this.elapsed;
    }
    for (const hp of this.holoPillarPool) {
      if (!hp.group.visible) continue;
      hp.outerMat.uniforms.uTime.value = this.elapsed;
      hp.innerMat.uniforms.uTime.value = this.elapsed;
    }

    for (const sl of this.searchlights) {
      if (!sl.mesh.visible) continue;
      sl.mesh.rotation.x = Math.sin(this.elapsed * 0.42 + sl.phase) * 0.34;
      sl.mesh.rotation.z = Math.cos(this.elapsed * 0.35 + sl.phase) * 0.34;
    }

    if (!this.completed && !this.failed) {
      this.updatePlayerSpeeder(h);
      this.updateStreamingWindow(false);
      if (this.modeKind === 'chase') {
        this.updateZamChase(h);
      } else {
        this.updateFreeRoamDrones(h);
        if (this.game.input.pressed('KeyG') || this.game.input.padPressed(PAD.Y)) {
          this.startChaseNow();
        }
      }
      this.updateBolts(h);
    }

    this.updatePowerCouplings();
    this.updateTraffic(h);
    this.updateLargeCruisers(h);
    this.updatePatrolGunships(h);
    this.updateCamera(h);

    // Keep infinite Sky Dome and Glowing Undercity Street Floor locked horizontally to camera!
    this.skyDome.position.copy(this.game.camera.position);
    this.floorFogGroup.position.set(this.game.camera.position.x, 0, this.game.camera.position.z);

    // Keep distance fog crisp and clear (0.00026..0.00042) with subtle dark-amber/district tint in deep chasms
    const deepImmersion = clamp((-40 - this.game.camera.position.y) / 180, 0, 1);
    const camPal = getDistrictPaletteAt(
      Math.floor(this.game.camera.position.x / GRID_PITCH),
      Math.floor(this.game.camera.position.z / GRID_PITCH),
    );
    this.cityFogCol.setRGB(
      lerp(0.020, 0.032 + camPal.r * 0.042, deepImmersion),
      lerp(0.031, 0.025 + camPal.g * 0.034, deepImmersion),
      lerp(0.078, 0.042 + camPal.b * 0.038, deepImmersion),
    );
    this.game.setSceneFog(this.cityFogCol, lerp(0.00026, 0.00042, deepImmersion));
  }

  private updatePlayerSpeeder(h: number) {
    const inp = this.game.input;

    if (inp.pressed('KeyC') || inp.padPressed(PAD.R3) || inp.padPressed(PAD.RIGHT)) {
      this.camMode = this.camMode === 'chase' ? 'close' : this.camMode === 'close' ? 'cockpit' : 'chase';
      inp.rumble(60, 0.16, 0.14);
    }

    // Starfighter-matched Quaternion Flight Controls (matching Ship in src/vehicles/ship.ts):
    // 1. Virtual flight stick driven by Mouse + Right Stick + Arrow Keys (with smooth spring recentering)
    const invY = this.game.invertFlightY ? 1 : -1;
    const kbArrowX = (inp.down('ArrowRight') ? 1 : 0) - (inp.down('ArrowLeft') ? 1 : 0);
    const kbArrowY = ((inp.down('ArrowDown') ? 1 : 0) - (inp.down('ArrowUp') ? 1 : 0)) * invY;
    const rfPitch = (inp.down('KeyR') ? 1 : 0) - (inp.down('KeyF') ? 1 : 0);
    const padRx = inp.pad.connected || inp.virtualStick.rightActive ? inp.pad.rx : 0;
    const padRy = inp.pad.connected || inp.virtualStick.rightActive ? inp.pad.ry * invY : 0;

    if (inp.locked && (inp.mouseDX !== 0 || inp.mouseDY !== 0)) {
      this.stick.x = clamp(this.stick.x + inp.mouseDX * 0.0028, -1, 1);
      this.stick.y = clamp(this.stick.y + inp.mouseDY * invY * 0.0028, -1, 1);
    } else {
      this.stick.multiplyScalar(Math.exp(-5.4 * h));
      if (this.stick.lengthSq() < 1e-5) this.stick.set(0, 0);
    }
    const steerIn = clamp(this.stick.x + kbArrowX * 0.85 + padRx * 0.95, -1, 1);
    const pitchIn = clamp(this.stick.y + kbArrowY * 0.85 + rfPitch * 0.85 + padRy * 0.95, -1, 1);

    // 2. Axial-deadzone + cross-axis-gated Left Stick / WASD: W/S = Throttle/Brake, A/D = Manual Roll
    const padLx = inp.pad.connected || inp.virtualStick.active ? inp.pad.lx : 0;
    const padLy = inp.pad.connected || inp.virtualStick.active ? inp.pad.ly : 0;
    const padGateRoll = Math.abs(padLx) > 0.20 && Math.abs(padLx) > Math.abs(padLy) * 0.62 ? padLx : 0;
    const padGateThr = Math.abs(padLy) > 0.20 && Math.abs(padLy) > Math.abs(padLx) * 0.62 ? -padLy : 0;

    const kbRoll = (inp.down('KeyD') ? 1 : 0) - (inp.down('KeyA') ? 1 : 0);
    const rawRoll = clamp(kbRoll + padGateRoll, -1, 1);
    this.rollSmoothed = damp(this.rollSmoothed, rawRoll, 11.5, h);

    const accel = inp.down('KeyW') || inp.pad.rt > 0.2 || inp.padDown(PAD.RT) ? 1 : 0;
    const brake = inp.down('KeyS') || inp.pad.lt > 0.2 || inp.padDown(PAD.LT) ? 1 : 0;
    const thrDelta = clamp(accel - brake + padGateThr, -1, 1);
    this.throttle = clamp(this.throttle + thrDelta * (thrDelta < 0 ? 1.55 : 1.05) * h, 0, 1);

    // Zoom optics on Right-Click (matching starfighter zoom)
    this.zooming = inp.mouseDown(2);

    const wantBoost =
      inp.down('ShiftLeft') ||
      inp.down('ShiftRight') ||
      inp.down('Space') ||
      inp.padDown(PAD.LB) ||
      inp.padDown(PAD.A);
    const wasBoost = this.boosting;
    this.boosting = wantBoost && this.boost > 2;
    if (this.boosting && !wasBoost) {
      inp.rumble(175, 0.35, 0.62);
      (this.game.audio as unknown as { afterburnerStart?: () => void }).afterburnerStart?.();
    }
    if (this.boosting) {
      this.boost = Math.max(0, this.boost - 22 * h);
    } else {
      this.boost = Math.min(this.spec.boostCap, this.boost + 11.5 * h);
    }

    // Quaternion Attitude Integration (Full 6-DOF starfighter pitch/yaw/barrel-roll!)
    const brakeTurnBonus = brake > 0.15 && !this.boosting ? 1.32 : 1.0;
    const dYaw = -steerIn * this.spec.turnRate * brakeTurnBonus * h;
    const dPitch = -pitchIn * this.spec.pitchRate * h;
    const hasManualRoll = Math.abs(rawRoll) > 0.05;
    // Extract current roll angle to drive smooth coordinated turn bank & neutral horizon trim
    _e1.setFromQuaternion(this.q, 'YXZ');
    const curRoll = _e1.z;
    const coordBankRate = hasManualRoll
      ? this.rollSmoothed * 3.15
      : Math.abs(steerIn) > 0.04
        ? clamp(-steerIn * 0.52 - curRoll, -1.2, 1.2) * 2.2
        : -curRoll * 1.15;

    if (Math.abs(dYaw) > 1e-6) {
      this.q.multiply(this.corQStep.setFromAxisAngle(this.corUpAxis, dYaw));
    }
    if (Math.abs(dPitch) > 1e-6) {
      this.q.multiply(this.corQStep.setFromAxisAngle(this.corLeftAxis, dPitch));
    }
    if (Math.abs(coordBankRate * h) > 1e-6) {
      this.q.multiply(this.corQStep.setFromAxisAngle(this.corFwdAxis, coordBankRate * h));
    }
    this.q.normalize();

    const fwd = _v1.set(0, 0, 1).applyQuaternion(this.q).normalize();
    const right = _v2.set(-1, 0, 0).applyQuaternion(this.q).normalize();

    // Soft auto-aim assist when firing with touch virtual sticks
    const wantFire = inp.mouseDown(0) || inp.padDown(PAD.RB) || inp.padDown(PAD.X);
    const touchAim = !!(this.game.hud?.touchControls?.shouldShow() || (inp.isTouch && !inp.pad.connected));
    if (touchAim && !this.boosting && (wantFire || inp.virtualStick.rightActive)) {
      const leadTgt = this.findSpeederAimTarget(fwd, 0.935);
      if (leadTgt) {
        _v3.copy(leadTgt).sub(this.pos).normalize();
        const pull = Math.min(1, (wantFire ? 2.4 : 1.0) * h);
        this.corQStep.setFromUnitVectors(fwd, _v3);
        const _qTarget = this.q.clone().premultiply(this.corQStep);
        this.q.slerp(_qTarget, pull * 0.35).normalize();
        fwd.set(0, 0, 1).applyQuaternion(this.q).normalize();
        right.set(-1, 0, 0).applyQuaternion(this.q).normalize();
      }
    }

    // Sync Euler telemetry for HUD compass, chase tracking & collision recovery
    this.yaw = Math.atan2(fwd.x, fwd.z);
    this.pitch = Math.asin(clamp(fwd.y, -1, 1));
    _e1.setFromQuaternion(this.q, 'YXZ');
    this.roll = _e1.z;

    // Gravity dive acceleration bonus on steep skyscraper freefalls!
    const diveBonus = fwd.y < -0.22 ? Math.min(38, -fwd.y * 42) : 0;
    const targetSpd =
      (this.boosting
        ? this.spec.boostSpeed
        : lerp(this.spec.minSpeed, this.spec.cruiseSpeed, brake > 0.2 ? this.throttle * 0.45 : this.throttle)) +
      diveBonus;
    this.speed = damp(this.speed, targetSpd, this.boosting ? 3.4 : brake > 0.1 ? 4.4 : 2.4, h);

    const strafeIn = (inp.down('KeyE') ? 1 : 0) - (inp.down('KeyQ') ? 1 : 0);
    this.strafeVel = damp(this.strafeVel, strafeIn * 28, 10, h);

    this.vel.copy(fwd).multiplyScalar(this.speed).addScaledVector(right, this.strafeVel);
    this.pos.addScaledVector(this.vel, h);

    // Soft upper atmospheric ceiling & deep floor-fog repulsor buoyancy cushion
    if (this.pos.y > CEILING_Y) {
      this.pos.y = CEILING_Y;
      if (fwd.y > -0.04) {
        _v3.copy(fwd).setY(-0.06).normalize();
        this.q.premultiply(this.corQStep.setFromUnitVectors(fwd, _v3)).normalize();
      }
    } else if (this.pos.y < FOG_FLOOR_MIN_Y) {
      this.pos.y = FOG_FLOOR_MIN_Y;
      if (fwd.y < 0.08) {
        _v3.copy(fwd).setY(0.10).normalize();
        this.q.premultiply(this.corQStep.setFromUnitVectors(fwd, _v3)).normalize();
      }
    }

    // O(1) Local 3x3 Block & Skybridge Collisions + Gates & Power Couplings
    this.resolveLocalBuildingCollisions();
    this.checkGatesAndPowerArcs(h);

    if (this.elapsed - this.lastHitT > 3.0) {
      this.shield = Math.min(this.spec.maxShield, this.shield + 16 * h);
    }

    this.fireCD = Math.max(0, this.fireCD - h);
    if (wantFire && this.fireCD <= 0) {
      this.firePlayerBlasters(fwd, right);
    }

    this.game.audio?.shipEngine(
      true,
      this.speed,
      this.boosting,
      'awing',
    );
    if (this.playerStrobeL && this.playerStrobeR) {
      const flash = Math.sin(this.elapsed * 22) > 0;
      (this.playerStrobeL.material as THREE.MeshBasicMaterial).color.setHex(flash ? 0xff2838 : 0x38080c);
      (this.playerStrobeR.material as THREE.MeshBasicMaterial).color.setHex(!flash ? 0x38a4ff : 0x081c38);
    }
    const thLen = this.boosting ? 2.15 : 1.0 + this.throttle * 0.45;
    const thWid = this.boosting ? 1.25 : 0.95;
    for (const th of this.playerThrusters) {
      th.scale.set(thWid, thWid, thLen + Math.sin(this.elapsed * 42) * 0.08);
    }

    this.syncPlayerTransform();
  }

  private findSpeederAimTarget(fwd: THREE.Vector3, minDot: number): THREE.Vector3 | null {
    const boltSpd = this.speed + 420;
    if (this.modeKind === 'chase' && this.zamGroup.visible) {
      _v3.copy(this.zamPos).sub(this.pos);
      const dist = _v3.length();
      if (dist < 460 && dist > 4) {
        const tLead = dist / boltSpd;
        const leadPos = this.zamPos.clone();
        if (this.zamRoute && this.zamRouteLen > 1) {
          const u = (((this.zamS % this.zamRouteLen) + this.zamRouteLen) % this.zamRouteLen) / this.zamRouteLen;
          leadPos.addScaledVector(this.zamRoute.getTangentAt(u), 92 * tLead * 0.72);
        }
        _v3.copy(leadPos).sub(this.pos).normalize();
        if (fwd.dot(_v3) > minDot) return leadPos;
      }
      return null;
    }
    let bestDot = minDot;
    let bestPos: THREE.Vector3 | null = null;
    for (const dr of this.dronePool) {
      if (!dr.active) continue;
      _v3.copy(dr.pos).sub(this.pos);
      const dist = _v3.length();
      if (dist < 390 && dist > 4) {
        _v3.divideScalar(dist);
        const d = fwd.dot(_v3);
        if (d > bestDot) {
          bestDot = d;
          bestPos = dr.pos;
        }
      }
    }
    return bestPos ? bestPos.clone() : null;
  }

  private firePlayerBlasters(fwd: THREE.Vector3, right: THREE.Vector3) {
    this.fireCD = this.spec.fireCD;
    const inp = this.game.input;
    const touchAim = !!(this.game.hud?.touchControls?.shouldShow() || (inp.isTouch && !inp.pad.connected));
    const aimDir = fwd.clone();
    const minDot = touchAim ? 0.912 : this.modeKind === 'chase' ? 0.955 : 0.94;
    const tgt = this.findSpeederAimTarget(fwd, minDot);
    if (tgt) {
      _v3.copy(tgt).sub(this.pos).normalize();
      aimDir.lerp(_v3, touchAim ? 0.92 : 0.78).normalize();
    }

    for (const s of [-1, 1]) {
      const muz = this.pos.clone().addScaledVector(fwd, 3.6).addScaledVector(right, s * 0.75);
      const mesh = this.spawnSpeederBoltMesh(this.playerBoltMat);
      mesh.position.copy(muz);
      const bVel = aimDir.clone().multiplyScalar(this.speed + 420);
      mesh.quaternion.setFromUnitVectors(_zAxis, aimDir);
      this.bolts.push({
        mesh,
        pos: muz,
        vel: bVel,
        life: 1.25,
        damage: this.spec.boltDmg * 0.5,
        fromPlayer: true,
      });
    }
    this.game.input.rumble(38, 0.12, 0.06);
    (this.game.audio as unknown as { awingLaser?: () => void }).awingLaser?.();
  }

  private resolveLocalBuildingCollisions() {
    const R = 3.1;
    let scraped = false;

    const deflectVertical = (minFwdY: number, maxFwdY: number) => {
      this.pitch = clamp(this.pitch, minFwdY, maxFwdY);
      const fwd = _v1.set(0, 0, 1).applyQuaternion(this.q);
      const dy = fwd.y < minFwdY ? minFwdY - fwd.y : fwd.y > maxFwdY ? maxFwdY - fwd.y : 0;
      if (Math.abs(dy) < 1e-4) return;
      _v2.set(fwd.x, fwd.y + dy, fwd.z).normalize();
      const dq = new THREE.Quaternion().setFromUnitVectors(fwd, _v2);
      this.q.premultiply(dq).normalize();
    };

    const pushOutBox = (minX: number, maxX: number, maxY: number, minZ: number, maxZ: number, minY = FOG_BASE_Y) => {
      if (this.pos.y > maxY + R || this.pos.y < minY - R) return;
      if (this.pos.x < minX - R || this.pos.x > maxX + R || this.pos.z < minZ - R || this.pos.z > maxZ + R) return;

      const dxMin = Math.abs(this.pos.x - (minX - R));
      const dxMax = Math.abs(maxX + R - this.pos.x);
      const dzMin = Math.abs(this.pos.z - (minZ - R));
      const dzMax = Math.abs(maxZ + R - this.pos.z);
      const dyTop = Math.abs(maxY + R - this.pos.y);

      const m = Math.min(dxMin, dxMax, dzMin, dzMax, dyTop);
      if (m === dyTop) {
        this.pos.y = maxY + R;
        deflectVertical(0.06, 1.0);
      } else if (m === dxMin) {
        this.pos.x = minX - R;
      } else if (m === dxMax) {
        this.pos.x = maxX + R;
      } else if (m === dzMin) {
        this.pos.z = minZ - R;
      } else {
        this.pos.z = maxZ + R;
      }
      scraped = true;
    };

    const gx0 = Math.floor(this.pos.x / GRID_PITCH);
    const gz0 = Math.floor(this.pos.z / GRID_PITCH);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const b = this.getOrGenerateBlock(gx0 + dx, gz0 + dz);
        if (this.pos.x >= b.minX - 6 && this.pos.x <= b.maxX + 6 && this.pos.z >= b.minZ - 6 && this.pos.z <= b.maxZ + 6) {
          let inTunnelCorridor = false;
          const tun = b.tunnel;
          if (tun) {
            const along = tun.axis === 'x' ? this.pos.x - tun.cx : this.pos.z - tun.cz;
            const perp = tun.axis === 'x' ? this.pos.z - tun.cz : this.pos.x - tun.cx;
            const dy = this.pos.y - tun.cy;
            // Exempt pedestal & tower push-out when flying inside the carved tunnel corridor
            if (
              Math.abs(along) <= tun.halfL + R + 3.0 &&
              Math.abs(perp) < tun.halfW &&
              Math.abs(dy) < tun.halfH
            ) {
              inTunnelCorridor = true;
              const maxPerp = tun.halfW - R;
              const maxDy = tun.halfH - R;
              if (Math.abs(perp) > maxPerp) {
                const clampedPerp = Math.sign(perp) * maxPerp;
                if (tun.axis === 'x') this.pos.z = tun.cz + clampedPerp;
                else this.pos.x = tun.cx + clampedPerp;
                scraped = true;
              }
              if (dy > maxDy) {
                this.pos.y = tun.cy + maxDy;
                deflectVertical(-1.0, -0.05);
                scraped = true;
              } else if (dy < -maxDy) {
                this.pos.y = tun.cy - maxDy;
                deflectVertical(0.05, 1.0);
                scraped = true;
              }
            }
          }
          if (!inTunnelCorridor) {
            pushOutBox(b.minX, b.maxX, b.pedestalTop, b.minZ, b.maxZ);
            for (let t = 0; t < b.towers.length; t++) {
              const tw = b.towers[t];
              pushOutBox(tw.minX, tw.maxX, tw.topY, tw.minZ, tw.maxZ, b.pedestalTop);
            }
          }
        }
        for (let i = 0; i < b.bridges.length; i++) {
          const br = b.bridges[i];
          pushOutBox(br.minX, br.maxX, br.maxY, br.minZ, br.maxZ, br.minY);
        }
      }
    }

    if (scraped) {
      this.speed = Math.max(32, this.speed * 0.78);
      if (this.elapsed - this.lastHitT > 0.25) {
        this.applyPlayerScrape(11, 0xffaa38);
      }
    }
  }

  private applyPlayerScrape(dmg: number, sparkColor: number) {
    this.lastHitT = this.elapsed;
    this.shield = Math.max(8, this.shield - dmg);
    this.game.fx.burst(this.pos, sparkColor, 14, 10, { life: 0.26, gravity: 0 });
    this.game.cam.shake(0.36);
    this.game.input.rumble(140, 0.38, 0.52);
    this.game.hud.hurt();
  }

  private checkGatesAndPowerArcs(h: number) {
    for (const gp of this.gatePool) {
      if (!gp.mesh.visible || !gp.key) continue;
      gp.mesh.rotation.z += h * 1.4;
      const cdUntil = this.gateCooldowns.get(gp.key) ?? 0;
      if (this.elapsed < cdUntil) continue;
      if (gp.pos.distanceToSquared(this.pos) < 14.5 * 14.5) {
        this.gateCooldowns.set(gp.key, this.elapsed + 5.0);
        this.gatesPassed++;
        this.boost = Math.min(this.spec.boostCap, this.boost + 42);
        this.speed = Math.min(this.spec.boostSpeed + 14, this.speed + 24);
        this.game.hud.flare('#58f4ff', 0.24, 0.5, 0.5, 0.24);
        this.game.input.rumble(105, 0.24, 0.36);
        (this.game.audio as unknown as { shieldSurge?: () => void }).shieldSurge?.();
      }
    }

    // Illuminated Building Tunnel Fly-Through Detection & +28% Boost Reward
    let insideAnyTunnel = false;
    for (const tp of this.tunnelPool) {
      const sp = tp.activeSpec;
      if (!sp || !tp.group.visible) continue;
      const along = sp.axis === 'x' ? this.pos.x - sp.cx : this.pos.z - sp.cz;
      const perp = sp.axis === 'x' ? this.pos.z - sp.cz : this.pos.x - sp.cx;
      const dy = this.pos.y - sp.cy;
      if (Math.abs(along) < sp.halfL && Math.abs(perp) < sp.halfW && Math.abs(dy) < sp.halfH) {
        insideAnyTunnel = true;
        if (Math.abs(along) > 22) {
          const curSign = Math.sign(along);
          if (!this.activeTunnelState || this.activeTunnelState.key !== sp.key) {
            this.activeTunnelState = { key: sp.key, entrySign: curSign };
          } else if (curSign === -this.activeTunnelState.entrySign) {
            const cdUntil = this.tunnelCooldowns.get(sp.key) ?? 0;
            if (this.elapsed >= cdUntil) {
              this.tunnelCooldowns.set(sp.key, this.elapsed + 8.0);
              this.boost = Math.min(this.spec.boostCap, this.boost + this.spec.boostCap * 0.28);
              this.speed = Math.min(this.spec.boostSpeed + 16, this.speed + 20);
              this.game.hud.notice('BUILDING TUNNEL CLEARED! +BOOST', '#58f4ff', 2.4);
              this.game.hud.flare('#58f4ff', 0.30, 0.5, 0.5, 0.28);
              this.game.input.rumble(120, 0.26, 0.40);
              (this.game.audio as unknown as { shieldSurge?: () => void }).shieldSurge?.();
            }
            this.activeTunnelState = null;
          }
        }
        break;
      }
    }
    if (!insideAnyTunnel) {
      this.activeTunnelState = null;
    }

    // Electrical Plasma Power Coupling Hazard Check
    for (const cp of this.couplingPool) {
      const sp = cp.activeSpec;
      if (!sp || !cp.group.visible) continue;
      if (Math.abs(this.pos.y - sp.y) > 7.5) continue;
      const half = sp.span * 0.5;
      const hit =
        sp.axis === 'x'
          ? Math.abs(this.pos.z - sp.cz) < 6.5 && Math.abs(this.pos.x - sp.cx) < half
          : Math.abs(this.pos.x - sp.cx) < 6.5 && Math.abs(this.pos.z - sp.cz) < half;
      if (hit && this.elapsed - this.lastHitT > 0.55) {
        this.applyPlayerScrape(16, 0x72f4ff);
        this.game.hud.flare('#72f4ff', 0.45, 0.5, 0.5, 0.35);
        (this.game.audio as unknown as { forceLightningArc?: () => void }).forceLightningArc?.();
      }
    }
  }

  private updatePowerCouplings() {
    const segs = 14;
    for (const cp of this.couplingPool) {
      const sp = cp.activeSpec;
      if (!sp || !cp.group.visible) continue;

      const pulse = 0.85 + 0.30 * Math.sin(this.elapsed * 32 + sp.seed);
      cp.coreBeam.scale.set(sp.span, pulse, pulse);
      cp.coronaBeam.scale.set(sp.span, pulse * 1.15, pulse * 1.15);

      const arrA = (cp.arcLineA.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      const arrB = (cp.arcLineB.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      const ph = this.elapsed * 38 + sp.seed;
      const half = sp.span * 0.5;
      for (let s = 0; s <= segs; s++) {
        const f = s / segs;
        const env = Math.sin(f * Math.PI);
        const x = lerp(-half, half, f);
        const idx = s * 3;
        arrA[idx] = x;
        arrA[idx + 1] = Math.sin(ph + s * 2.9) * 3.4 * env;
        arrA[idx + 2] = Math.cos(ph * 1.17 + s * 3.3) * 2.8 * env;
        arrB[idx] = x;
        arrB[idx + 1] = Math.cos(ph * 1.31 + s * 2.5) * 4.2 * env;
        arrB[idx + 2] = Math.sin(ph * 0.93 + s * 3.7) * 3.6 * env;
      }
      cp.arcLineA.geometry.getAttribute('position').needsUpdate = true;
      cp.arcLineB.geometry.getAttribute('position').needsUpdate = true;
    }
  }

  private updateTraffic(h: number) {
    for (let i = 0; i < this.traffic.length; i++) {
      const tc = this.traffic[i];
      tc.s += tc.dir * tc.speed * h;
      if (tc.nearMissCD > 0) tc.nearMissCD -= h;

      // Infinite 2400 m toroidal wrapping around the player along exact 200 m avenue centers!
      const playerAlong = tc.axis === 'x' ? this.pos.x : this.pos.z;
      const playerPerp = tc.axis === 'x' ? this.pos.z : this.pos.x;

      if (tc.s - playerAlong > TRAFFIC_HALF) tc.s -= TRAFFIC_SPAN;
      else if (tc.s - playerAlong < -TRAFFIC_HALF) tc.s += TRAFFIC_SPAN;

      const modBase = tc.avenueMod * GRID_PITCH;
      const worldAvenue = Math.round((playerPerp - modBase) / TRAFFIC_SPAN) * TRAFFIC_SPAN + modBase;
      const laneCoord = worldAvenue + tc.laneOffset;

      const tx = tc.axis === 'x' ? tc.s : laneCoord;
      const tz = tc.axis === 'z' ? tc.s : laneCoord;
      const yaw = tc.axis === 'z' ? (tc.dir > 0 ? 0 : Math.PI) : tc.dir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;

      _q1.setFromAxisAngle(UP, yaw);
      _m4.compose(_v1.set(tx, tc.y, tz), _q1, _sc.set(tc.scaleX, tc.scaleY, tc.scaleZ));
      this.trafficBodyInst.setMatrixAt(i, _m4);
      this.trafficGlowInst.setMatrixAt(i, _m4);

      const dx = this.pos.x - tx;
      const dy = this.pos.y - tc.y;
      const dz = this.pos.z - tz;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < 4.6 * 4.6) {
        this.pos.y += dy >= 0 ? 2.8 : -2.8;
        this.speed = Math.max(35, this.speed * 0.72);
        if (this.elapsed - this.lastHitT > 0.3) {
          this.applyPlayerScrape(14, 0xff8838);
        }
      } else if (dSq < 12.0 * 12.0 && tc.nearMissCD <= 0 && this.speed > 70) {
        tc.nearMissCD = 3.0;
        this.nearMisses++;
        this.boost = Math.min(this.spec.boostCap, this.boost + 16);
        this.game.input.rumble(45, 0.14, 0.18);
      }
    }
    this.trafficBodyInst.instanceMatrix.needsUpdate = true;
    this.trafficGlowInst.instanceMatrix.needsUpdate = true;
  }

  // ============================================================================
  // Episode II Zam Wesell Koro-2 High-to-Deep Chase Logic
  // ============================================================================
  updateZamAlongSpline(zamSpd: number, dt = 0) {
    this.zamS = (this.zamS + zamSpd * dt) % this.zamRouteLen;
    const u = clamp(this.zamS / this.zamRouteLen, 0, 0.9999);
    const pt = this.zamRoute.getPointAt(u);
    const tg = this.zamRoute.getTangentAt(u);
    const weaveX = Math.sin(this.elapsed * 2.6) * 5.0;
    const weaveY = Math.cos(this.elapsed * 3.1) * 2.5;
    _v2.set(-tg.z, 0, tg.x);
    if (_v2.lengthSq() > 1e-4) _v2.normalize();
    else _v2.set(1, 0, 0);
    this.zamPos.copy(pt).addScaledVector(_v2, weaveX);
    this.zamPos.y += weaveY;

    const lookMat = new THREE.Matrix4().lookAt(this.zamPos.clone().add(tg), this.zamPos, UP);
    this.zamQuat.setFromRotationMatrix(lookMat);
    this.zamGroup.position.copy(this.zamPos);
    this.zamGroup.quaternion.copy(this.zamQuat);
    // Keep scene-attached zamBeacon synced to Zam's world transform (constant scene light count)
    _v3.set(0, 1.5, -1.5).applyQuaternion(this.zamQuat).add(this.zamPos);
    this.zamBeacon.position.copy(_v3);
    for (const th of this.zamThrusters) {
      th.scale.set(1.15, 1.15, 1.85 + Math.sin(this.elapsed * 32) * 0.25);
    }
  }

  private updateZamChase(h: number) {
    const dist = this.pos.distanceTo(this.zamPos);
    const baseZamSpd = this.spec.cruiseSpeed * 1.02;
    const rubber = dist > 360 ? 0.72 : dist > 220 ? 0.86 : dist < 52 ? 1.12 : 0.98;
    const dmgSlow = 0.84 + 0.16 * (this.zamHull / this.zamMaxHull);
    this.updateZamAlongSpline(baseZamSpd * rubber * dmgSlow, h);

    const hullFrac = this.zamHull / this.zamMaxHull;
    if (hullFrac < 0.72) {
      this.zamSmokeAcc += h;
      if (this.zamSmokeAcc > 0.05) {
        this.zamSmokeAcc = 0;
        this.game.fx.burst(this.zamPos, hullFrac < 0.35 ? 0xff6a24 : 0x586878, 3, 6, { life: 0.38, gravity: 0 });
      }
    }

    if (dist < 28) {
      this.damageZam(26 * h, this.zamPos);
    }

    this.zamFireCD -= h;
    if (this.zamFireCD <= 0 && dist < 250) {
      this.zamFireCD = 1.65 + Math.random() * 0.9;
      const dir = _v3.copy(this.pos).sub(this.zamPos).normalize();
      dir.x += (Math.random() - 0.5) * 0.10;
      dir.y += (Math.random() - 0.5) * 0.08;
      dir.normalize();
      const mesh = this.spawnSpeederBoltMesh(this.zamBoltMat);
      mesh.position.copy(this.zamPos);
      mesh.quaternion.setFromUnitVectors(_zAxis, dir);
      this.bolts.push({
        mesh,
        pos: this.zamPos.clone(),
        vel: dir.multiplyScalar(320),
        life: 1.3,
        damage: 10,
        fromPlayer: false,
      });
    }

    if (dist > 680) {
      this.loseTimer += h;
      if (this.loseTimer >= 10.0) {
        this.failed = true;
        this.zamBeacon.intensity = 0;
        this.game.audio.shipEngine(false, 0, false);
        this.game.onCoruscantFinish?.({
          sub: 'Coruscant Skylanes / Episode II Chase',
          title: 'Zam Escaped Into The Night',
          desc: 'Zam Wesell vanished into the midnight Coruscant skylanes. Dive straight down the 440 m skyscraper freefall shaft toward the glowing undercity streets to stay on her tail.',
          won: false,
        });
      }
    } else {
      this.loseTimer = Math.max(0, this.loseTimer - h * 2.0);
    }
  }

  private damageZam(dmg: number, hitPos: THREE.Vector3) {
    if (this.completed || this.failed) return;
    this.zamHull = Math.max(0, this.zamHull - dmg);
    this.game.fx.burst(hitPos, 0x62ff8a, 10, 11, { life: 0.25, gravity: 0 });
    if (this.zamHull <= 0) {
      this.completed = true;
      this.zamBeacon.intensity = 0;
      this.game.fx.explosion(this.zamPos, 2.2);
      this.game.audio.spaceExplosion(1.8, this.zamPos);
      this.game.audio.shipEngine(false, 0, false);
      this.game.input.rumble(360, 0.78, 0.92);
      this.game.onCoruscantFinish?.({
        sub: 'Episode II / Pursuit Through Coruscant',
        title: 'Zam Wesell Apprehended',
        desc: `You disabled Zam Wesell's Koro-2 Exodrive airspeeder in ${this.formatTime(this.elapsed)} with ${this.nearMisses} traffic near-misses and ${this.gatesPassed} skylane boost gates.`,
        won: true,
      });
    }
  }

  private updateFreeRoamDrones(h: number) {
    for (const dr of this.dronePool) {
      if (!dr.key) continue;
      if (!dr.active) {
        const respawnAt = this.destroyedDrones.get(dr.key) ?? -1;
        if (this.elapsed >= respawnAt) {
          dr.active = true;
          dr.hp = 45;
          dr.group.visible = true;
        }
        continue;
      }
      dr.pos.set(
        dr.basePos.x + Math.sin(this.elapsed * 0.9 + dr.phase) * 26,
        dr.basePos.y + Math.cos(this.elapsed * 1.4 + dr.phase) * 10,
        dr.basePos.z + Math.cos(this.elapsed * 0.8 + dr.phase) * 26,
      );
      dr.group.position.copy(dr.pos);
      dr.group.rotation.y += h * 1.8;
    }
  }

  private spawnSpeederBoltMesh(mat: THREE.MeshBasicMaterial): THREE.Mesh {
    const mesh = this.boltMeshPool.pop() ?? new THREE.Mesh(this.boltGeo, mat);
    mesh.material = mat;
    mesh.visible = true;
    if (mesh.parent !== this.group) this.group.add(mesh);
    return mesh;
  }

  private updateBolts(h: number) {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= h;
      if (b.life <= 0) {
        b.mesh.visible = false;
        this.boltMeshPool.push(b.mesh);
        this.bolts.splice(i, 1);
        continue;
      }
      const prev = _v1.copy(b.pos);
      b.pos.addScaledVector(b.vel, h);
      b.mesh.position.copy(b.pos);

      let hit = false;
      if (b.fromPlayer) {
        if (this.modeKind === 'chase' && this.zamGroup.visible) {
          if (distPointSeg3(this.zamPos, prev, b.pos).d < 7.8) {
            this.damageZam(b.damage, b.pos);
            hit = true;
          }
        } else {
          for (const dr of this.dronePool) {
            if (!dr.active) continue;
            if (distPointSeg3(dr.pos, prev, b.pos).d < 5.5) {
              dr.hp -= b.damage;
              this.game.fx.burst(b.pos, 0xffaa38, 12, 10, { life: 0.25, gravity: 0 });
              if (dr.hp <= 0) {
                dr.active = false;
                dr.group.visible = false;
                this.destroyedDrones.set(dr.key, this.elapsed + 14);
                this.dronesDestroyed++;
                this.boost = Math.min(this.spec.boostCap, this.boost + 25);
                this.game.fx.explosion(dr.pos, 1.3);
                this.game.audio.spaceExplosion(1.1, dr.pos);
              }
              hit = true;
              break;
            }
          }
        }
      } else if (distPointSeg3(this.pos, prev, b.pos).d < 4.2) {
        this.applyPlayerScrape(b.damage, 0xff5242);
        hit = true;
      }

      if (hit) {
        b.mesh.visible = false;
        this.boltMeshPool.push(b.mesh);
        this.bolts.splice(i, 1);
      }
    }
  }

  private clearBolts() {
    for (const b of this.bolts) {
      b.mesh.visible = false;
      this.boltMeshPool.push(b.mesh);
    }
    this.bolts.length = 0;
  }

  syncPlayerTransform() {
    this.playerGroup.quaternion.copy(this.q);
    this.playerGroup.position.copy(this.pos);
    // Keep scene-attached playerLight synced to player world transform (constant scene light count)
    _v1.set(0, 3.1, -3.4).applyQuaternion(this.playerGroup.quaternion).add(this.pos);
    this.playerLight.position.copy(_v1);
  }

  snapCameraImmediate() {
    this.camQuat.copy(this.q);
    this.camDistBoost = 0;
    this.updateCamera(1.0);
  }

  /**
   * Starfighter-matched Quaternion Chase & Cockpit Camera:
   * Slerps cleanly across vertical dives & full 360 barrel rolls with zero Euler gimbal jumps.
   */
  private updateCamera(dt: number) {
    const cam = this.game.camera;
    const fwd = _v1.set(0, 0, 1).applyQuaternion(this.q).normalize();

    if (this.camMode === 'cockpit') {
      this.playerGroup.visible = this.speederId === 'xj6' || this.speederId === 'laat_guard';
      const wantFov = this.zooming ? 46 : clamp(75 + (this.boosting ? 9 : 0), 74, 88);
      cam.fov = damp(cam.fov, wantFov, 8, dt);
      cam.updateProjectionMatrix();
      const localEye =
        this.speederId === 'laat_guard'
          ? new THREE.Vector3(0, 0.56, 2.46)
          : this.speederId === 'xj6'
            ? new THREE.Vector3(0, 0.68, -0.32)
            : new THREE.Vector3(0, 0.96, -0.52);
      const seat = _v2
        .copy(this.pos)
        .add(localEye.applyQuaternion(this.q));
      const camUp = _v3.set(0, 1, 0).applyQuaternion(this.q).normalize();
      cam.position.copy(seat);
      cam.up.copy(camUp);
      cam.lookAt(seat.clone().addScaledVector(fwd, 60));
      return;
    }

    this.playerGroup.visible = true;
    const isClose = this.camMode === 'close';
    const isGunship = this.speederId === 'laat_guard';
    if (dt >= 0.9) {
      this.camQuat.copy(this.q);
    } else {
      const slerpA = 1 - Math.exp(-(isClose ? 11.5 : 8.8) * dt);
      this.camQuat.slerp(this.q, slerpA).normalize();
    }
    this.camDistBoost = damp(this.camDistBoost, this.boosting ? 0.65 : 0, 5.5, dt);

    const dist = (isGunship ? (isClose ? 9.8 : 13.4) : isClose ? 5.6 : 7.8) + this.camDistBoost;
    const height = isGunship ? (isClose ? 2.65 : 3.65) : isClose ? 1.55 : 2.15;
    const speedRatio = clamp(this.speed / Math.max(1, this.spec.boostSpeed), 0, 1.15);
    const wantFov = this.zooming
      ? 48
      : clamp((isClose ? 70 : 72) + speedRatio * 7 + (this.boosting ? 6.5 : 0), 48, 88);
    cam.fov = damp(cam.fov, wantFov, 7.5, dt);
    cam.updateProjectionMatrix();

    const camFwd = _v2.set(0, 0, 1).applyQuaternion(this.camQuat).normalize();
    const camUp = _v3.set(0, 1, 0).applyQuaternion(this.camQuat).normalize();

    cam.position.copy(this.pos).addScaledVector(camFwd, -dist).addScaledVector(camUp, height);
    cam.up.copy(camUp);
    cam.lookAt(
      _v1.copy(this.pos).addScaledVector(camFwd, 30).addScaledVector(camUp, isClose ? 0.82 : 1.08),
    );
  }

  // ============================================================================
  // HUD Telemetry: Procedural Biome + High-to-Deep Vertical Level Readout
  // ============================================================================
  private currentDistrictName(): string {
    const gx = Math.floor(this.pos.x / GRID_PITCH);
    const gz = Math.floor(this.pos.z / GRID_PITCH);
    const biome = this.blockCache.get(`${gx},${gz}`)?.biome ?? 'commercial';
    const dPal = getDistrictPaletteAt(gx, gz);
    const sector =
      biome === 'industrial'
        ? `Industrial The Works - ${dPal.colorName}`
        : biome === 'senate' && this.pos.y >= 45
          ? 'Senate Spire Sector'
          : `${dPal.label} - ${dPal.colorName}`;

    const level =
      this.pos.y > 280
        ? 'High Skyways'
        : this.pos.y > 125
          ? 'Upper Skylanes'
          : this.pos.y > 45
            ? 'Mid-City Avenues'
            : this.pos.y > -105
              ? 'Lower Neon Level'
              : 'Undercity Street Chasm';

    return `${sector} / ${level}`;
  }

  private currentChaseStage(): { stage: number; title: string; detail: string } {
    const u = (this.zamS % this.zamRouteLen) / this.zamRouteLen;
    if (u < 0.18) {
      return {
        stage: 1,
        title: 'Midnight Senate Spire Skyways',
        detail: "Stay on Zam Wesell's green Koro-2 tail across the high-altitude midnight Senate skylanes.",
      };
    }
    if (u < 0.34) {
      return {
        stage: 2,
        title: 'Vertical Skyscraper Freefall Dive',
        detail: 'Pitch nose-down into the vertical drop-shaft past 9 traffic tiers toward the glowing undercity streets!',
      };
    }
    if (u < 0.62) {
      return {
        stage: 3,
        title: 'The Works Power Couplings Chasm',
        detail: 'Skim the glowing golden arteries while weaving past crackling plasma power couplings and gas flares!',
      };
    }
    return {
      stage: 4,
      title: 'Outlander Neon Takedown',
      detail: "Thread the lower neon skybridges and close in or blast Zam's speeder to bring her down!",
    };
  }

  formatTime(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = sec - m * 60;
    return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
  }

  getStatus(): CoruscantStatus {
    const stg = this.currentChaseStage();
    let zamScreen: { x: number; y: number; vis: boolean } | null = null;
    if (this.modeKind === 'chase' && this.zamGroup.visible) {
      const p = _v1.copy(this.zamPos).project(this.game.camera);
      zamScreen = {
        x: (p.x * 0.5 + 0.5) * window.innerWidth,
        y: (-p.y * 0.5 + 0.5) * window.innerHeight,
        vis: p.z < 1 && p.z > -1,
      };
    }
    return {
      active: this.active,
      modeKind: this.modeKind,
      speederName: this.spec.name,
      districtName: this.currentDistrictName(),
      speedKmh: Math.round(this.speed * 3.6),
      altitudeM: Math.max(0, Math.round(this.pos.y - FOG_FLOOR_MIN_Y)),
      shieldPct: Math.round((this.shield / Math.max(1, this.spec.maxShield)) * 100),
      boostPct: Math.round((this.boost / Math.max(1, this.spec.boostCap)) * 100),
      boosting: this.boosting,
      nearMisses: this.nearMisses,
      gatesPassed: this.gatesPassed,
      dronesDestroyed: this.dronesDestroyed,
      elapsed: this.elapsed,
      chaseStage: stg.stage,
      chaseTotalStages: 4,
      chaseStageTitle: stg.title,
      chaseDetail: stg.detail,
      zamDistM: Math.round(this.pos.distanceTo(this.zamPos)),
      zamHullPct: Math.round((this.zamHull / this.zamMaxHull) * 100),
      zamScreenPos: zamScreen,
      loseTimer: this.loseTimer,
      completed: this.completed,
      failed: this.failed,
    };
  }
}
