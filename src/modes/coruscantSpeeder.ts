import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Game } from '../game';
import { PAD } from '../core/input';
import { clamp, damp, dampAngle, distPointSeg3, lerp, mulberry32 } from '../core/math';
import {
  cloneFotgModel,
  loadCoruscantBuildingTemplates,
  protectCustomShaderMaterial,
  protectCustomShaderObject,
} from '../entities/fotgModels';
import { buildRogueLiteFighterMesh } from '../entities/shipMeshes';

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
    subtitle: 'High Senate Spires / 440 m Freefall Dive / Deep Fog Power Couplings / Outlander Neon',
    stats: 'High-to-Deep Vertical Pursuit | Volumetric Canyon Floor Fog | Blaster Takedown',
    accent: '#ffd24c',
  },
  {
    id: 'freeroam',
    name: 'Coruscant Skylanes: Infinite Free-Roam',
    subtitle: 'Endless Procedural Ecumenopolis / 6 Vertical Levels / New York Race Canyon Floor Fog',
    stats: 'Infinite Streaming Megacity | High Spires to Deep Fog Chasms | Press G for Chase',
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

/**
 * Shared GLSL snippet that dissolves lower skyscraper walls, windows, skybridges,
 * neon signs, and pylons seamlessly into the luminous New York Race canyon floor fog!
 */
const GLSL_FLOOR_FOG_FUNCS = `
vec3 corFloorFogColor(vec3 wp) {
  float wave = 0.5 + 0.5 * sin(wp.x * 0.0045 + cos(wp.z * 0.0042) * 1.6);
  vec3 coolMist = vec3(0.095, 0.165, 0.305);
  vec3 warmSmog = vec3(0.195, 0.105, 0.215);
  return mix(coolMist, warmSmog, wave);
}
float corFloorFogAmount(float worldY) {
  float f = 1.0 - smoothstep(-216.0, -78.0, worldY);
  return clamp(pow(f, 1.28), 0.0, 1.0);
}
`;

/**
 * Custom GLSL 200-Story Coruscant Fluted Megatower Shader with Height Floor-Fog Dissolution:
 * - Dense 1.35 m x 2.05 m window grid (4x architectural micro-detail)
 * - Sculpted fluted durasteel spandrels & pilasters so buildings read as 3D metallic architecture
 * - Natural horizontal office suite clusters (~34% lit) with interior ceiling-to-floor glow gradients
 * - Golden sunset crown illumination on high spires & seamless dissolution into glowing floor fog below y = -80 m
 */
function createCoruscantTowerMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.44,
    metalness: 0.18,
  });
  protectCustomShaderMaterial(mat);
  mat.customProgramCacheKey = () => 'coruscant-infinite-facade-v3';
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
        float flute = 0.82 + 0.18 * sin(uWall * 2.32);
        float ledge = 0.86 + 0.14 * step(0.82, fract(vCorWorldPos.y / 2.05));
        vec3 baseHull = diffuseColor.rgb * vec3(0.24, 0.28, 0.37) * flute * ledge;
        // Golden Coruscant sunset illumination on high spires (> +140 m)
        float sunBand = smoothstep(135.0, 430.0, vCorWorldPos.y);
        baseHull += sunBand * vec3(0.20, 0.115, 0.056) * max(0.0, cN.x * 0.65 + cN.y * 0.45 + 0.38);
        // Cool cyan-violet urban light-scattering in lower canyon levels
        float deepBounce = 1.0 - smoothstep(-170.0, 50.0, vCorWorldPos.y);
        baseHull += deepBounce * vec3(0.055, 0.082, 0.138);
        diffuseColor.rgb = baseHull;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        vec3 wN = normalize(vCorWorldNrm);
        float wallMask = 1.0 - smoothstep(0.45, 0.75, abs(wN.y));
        if (wallMask > 0.01) {
          float uCoord = abs(wN.x) > abs(wN.z) ? vCorWorldPos.z : vCorWorldPos.x;
          float vCoord = vCorWorldPos.y;
          vec2 bSeed = floor(vCorWorldPos.xz / 42.0);
          float styleHash = corHash2(bSeed);

          // Monumental 200-story scale: 1.38 m bay width x 2.08 m story height
          vec2 cell = vec2(uCoord / 1.38, vCoord / 2.08);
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

          // Clustered horizontal office suites (~34% realistic occupancy instead of noisy polka-dots)
          vec2 suiteId = vec2(floor(cellId.x / 4.0), cellId.y);
          float hSuite = corHash2(suiteId + bSeed * 11.3);
          float hRoom = corHash2(cellId + bSeed * 17.9);
          float hFloor = corHash2(vec2(cellId.y * 0.41, bSeed.x * 3.0 + bSeed.y * 9.0));
          float lit = step(0.48, hSuite) * step(0.28, hRoom) * step(0.18, hFloor);

          // Interior room ceiling-to-floor lighting falloff
          float roomGrad = 0.58 + 0.55 * cellUv.y;

          vec3 warmTungsten = vec3(1.42, 0.96, 0.50);
          vec3 senateGold = vec3(1.62, 0.78, 0.30);
          vec3 holoCyan = vec3(0.50, 1.08, 1.52);
          vec3 outlanderMagenta = vec3(1.38, 0.40, 0.96);

          vec3 roomCol = mix(warmTungsten, holoCyan, smoothstep(0.45, 0.84, corHash2(suiteId * 1.9 + 3.7)));
          if (hRoom > 0.87) roomCol = senateGold;
          float neonZone = (1.0 - smoothstep(-135.0, 45.0, vCoord)) * step(0.74, hFloor);
          roomCol = mix(roomCol, outlanderMagenta, neonZone);

          // Sleek architectural trim line on mechanical floors
          float strip = mechFloor * smoothstep(0.42, 0.50, cellUv.y) * (1.0 - smoothstep(0.54, 0.62, cellUv.y));
          vec3 stripCol = mix(vec3(0.32, 0.92, 1.45), vec3(1.52, 0.88, 0.32), styleHash);

          float vDist = length(vViewPosition);
          float fineFade = 1.0 - smoothstep(260.0, 1320.0, vDist);
          vec3 fineGlow = roomCol * (pane * lit * roomGrad * (0.48 + 0.68 * hRoom)) + stripCol * (strip * 0.65);
          vec3 farGlow = mix(warmTungsten, holoCyan, 0.38) * (0.15 + 0.08 * sin(vCoord * 0.18));

          totalEmissiveRadiance += mix(farGlow, fineGlow, fineFade) * wallMask;
        } else {
          // Subtle rooftop landing pad / skylight glow on tower tops
          float rGrid = step(0.92, fract(vCorWorldPos.x / 9.0)) * step(0.92, fract(vCorWorldPos.z / 9.0));
          totalEmissiveRadiance += vec3(0.95, 0.65, 0.32) * rGrid * 0.45;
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
 * Custom 360-degree Coruscant Dusk-to-Night Ecumenopolis Sky Dome:
 * - Multi-octave sheared dusk cloud decks backlit by Coruscant's golden-hour sunset (zero sin*cos grid artifacts)
 * - 3-depth-layer parallax megacity skyline with stepped arcologies, glowing window tiers, Senate Rotunda & 5-Spire Jedi Temple
 * - Multi-altitude distant orbital & skylane traffic streams and seamlessly matched canyon floor-fog nadir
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

        vec3 sunDir = normalize(vec3(0.76, 0.078, -0.645));
        float sunMu = max(0.0, dot(d, sunDir));
        float azimSun = pow(max(0.0, dot(normalize(vec2(d.x, d.z) + vec2(1e-5)), normalize(vec2(sunDir.x, sunDir.z)))), 1.7);

        // Match lower hemisphere smoothly to the luminous New York Race canyon floor fog
        vec3 floorMist  = vec3(0.115, 0.145, 0.265);
        vec3 horizonFog = mix(vec3(0.18, 0.125, 0.24), vec3(0.52, 0.24, 0.18), azimSun);
        vec3 midSky     = mix(vec3(0.045, 0.088, 0.215), vec3(0.18, 0.13, 0.26), azimSun * 0.65);
        vec3 zenith     = vec3(0.010, 0.020, 0.056);

        vec3 col = mix(horizonFog, midSky, smoothstep(-0.01, 0.34, y));
        col = mix(col, zenith, smoothstep(0.28, 0.86, y));
        col = mix(floorMist, col, smoothstep(-0.22, 0.02, y));

        // Episode II / Battlefront II Golden Coruscant Sunset & urban sodium horizon glow
        float horizonBand = exp(-abs(y - 0.032) * 11.5);
        col += vec3(1.02, 0.42, 0.15) * pow(sunMu, 3.4) * 0.62;
        col += vec3(1.28, 0.72, 0.28) * pow(sunMu, 15.0) * 0.88;
        col += vec3(1.85, 1.42, 0.92) * smoothstep(0.9972, 0.9996, sunMu) * 1.75;
        col += mix(vec3(0.28, 0.14, 0.22), vec3(0.72, 0.32, 0.14), azimSun) * horizonBand * 0.48;

        // Multi-octave sheared dusk cloud strata backlit by golden sunset & warm city light-dome
        if (y > 0.004 && y < 0.44) {
          vec2 cUv = (d.xz / (y + 0.13)) * vec2(0.42, 0.76) + vec2(uTime * 0.0045, -uTime * 0.0028);
          float warp = fbmCloud(cUv * 0.75);
          float c1 = fbmCloud(cUv * 1.65 + vec2(warp * 1.15, -warp * 0.85));
          float c2 = fbmCloud(cUv * 3.8 - vec2(warp * 0.7, warp * 0.9));
          float cloudShape = smoothstep(0.42, 0.78, c1 * 0.64 + c2 * 0.36);
          float altMask = smoothstep(0.006, 0.055, y) * (1.0 - smoothstep(0.18, 0.42, y));
          vec3 cloudShadow = vec3(0.085, 0.075, 0.145);
          vec3 cloudLit    = mix(vec3(0.44, 0.21, 0.22), vec3(1.06, 0.58, 0.22), pow(sunMu, 1.5));
          vec3 cloudRim    = vec3(1.25, 0.86, 0.46) * pow(sunMu, 5.0) * smoothstep(0.52, 0.84, c2);
          vec3 cCol = mix(cloudShadow, cloudLit, smoothstep(0.36, 0.76, c1)) + cloudRim;
          col = mix(col, cCol, cloudShape * altMask * 0.72);
        }

        // Crisp multi-magnitude twilight stars near the upper indigo zenith
        if (y > 0.26) {
          vec2 sg = d.xz / max(0.25, y + 0.18) * 260.0;
          vec2 cell = floor(sg);
          vec2 f = fract(sg) - 0.5;
          float sh = h2(cell);
          if (sh > 0.986) {
            float starCore = exp(-dot(f, f) * 34.0);
            float tw = 0.65 + 0.35 * sin(uTime * 2.0 + sh * 90.0);
            vec3 sTint = sh > 0.996 ? vec3(1.0, 0.88, 0.68) : vec3(0.76, 0.88, 1.0);
            col += sTint * starCore * smoothstep(0.26, 0.66, y) * tw * (sh > 0.996 ? 1.35 : 0.75);
          }
        }

        // 3-Layer Parallax Ecumenopolis Horizon Skyline + 5-Spire Jedi Temple Ziggurat + Galactic Senate Rotunda
        float az = atan(d.z, d.x);
        float uAz = (az + 3.14159265) / 6.2831853;

        // Far hazy megaspire layer
        float secFar = floor(uAz * 340.0);
        float hFar = h1(secFar * 13.7 + 4.1);
        float topFar = 0.028 + pow(hFar, 2.4) * 0.105;

        // Landmark silhouettes integrated into far/mid skyline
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
          vec3 farSil = mix(vec3(0.068, 0.064, 0.118), horizonFog * 0.62, 0.52);
          farSil += vec3(0.45, 0.22, 0.10) * azimSun * smoothstep(topFar - 0.025, topFar, y) * 0.55;
          float farWin = step(0.56, fract(y * 540.0)) * step(0.52, h1(secFar + floor(y * 540.0) * 5.3));
          farSil += vec3(0.85, 0.52, 0.22) * farWin * (0.24 + 0.22 * isTemple);
          col = mix(col, farSil, smoothstep(-0.09, -0.005, y) * 0.88);
        }

        // Mid-ground stepped arcology towers
        float secMid = floor(uAz * 210.0 + 0.37);
        float hMid = h1(secMid * 29.3 + 9.7);
        float crownTaper = smoothstep(0.18, 0.82, abs(fract(uAz * 210.0 + 0.37) - 0.5) * 2.0);
        float topMid = (0.016 + pow(hMid, 1.95) * 0.078 - crownTaper * 0.012) * step(0.24, hMid);
        if (y > -0.09 && y < topMid) {
          vec3 midSil = mix(vec3(0.036, 0.042, 0.080), horizonFog * 0.38, 0.32);
          float sunEdge = smoothstep(0.72, 0.96, fract(uAz * 210.0 + 0.37)) * azimSun;
          midSil += vec3(0.82, 0.42, 0.16) * sunEdge * 0.36;
          float midWin = step(0.46, fract(y * 440.0)) * step(0.40, h1(secMid * 3.7 + floor(y * 440.0) * 7.1));
          vec3 wCol = mix(vec3(0.96, 0.62, 0.24), vec3(0.36, 0.74, 1.0), step(0.78, hMid));
          midSil += wCol * midWin * 0.42;
          col = mix(col, midSil, smoothstep(-0.09, 0.002, y));
        }

        // Multi-altitude distant airspeeder skylane traffic ribbons weaving across the megacity
        for (int li = 0; li < 3; li++) {
          float fl = float(li);
          float laneY = 0.022 + fl * 0.024 + 0.008 * sin(az * (2.0 + fl) + fl * 1.7);
          float laneBand = exp(-abs(y - laneY) * 320.0);
          float pulse = smoothstep(0.35, 0.92, sin(az * (58.0 + fl * 22.0) + uTime * (1.6 - fl * 0.9) * (li == 1 ? -1.0 : 1.0)));
          vec3 tCol = li == 1 ? vec3(1.0, 0.36, 0.22) : vec3(1.0, 0.74, 0.34);
          col += tCol * laneBand * (0.16 + 0.42 * pulse);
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
 * Builds the New York Race Multi-Layered Volumetric Canyon Floor Fog System:
 * - 1 Opaque Deep Smog Sea at y = -232 m (matches tower shader height-fog seamlessly, zero sharp floor stripes)
 * - 3 Stacked Animated Translucent FBM Cloud/Mist Layers at y = -196 m, -170 m, and -144 m
 *   that follow (camera.x, camera.z) infinitely while locking noise coordinates to world XZ!
 */
function createVolumetricFloorFogGroup(): { group: THREE.Group; materials: THREE.ShaderMaterial[] } {
  const group = new THREE.Group();
  const materials: THREE.ShaderMaterial[] = [];

  // 1. Deep Opaque Fog Bed at y = -232 m
  const baseGeo = new THREE.PlaneGeometry(5800, 5800).rotateX(-Math.PI / 2);
  const baseMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      varying vec3 vWp;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWp = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vWp;
      ${GLSL_FLOOR_FOG_FUNCS}
      float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), u.x),
                   mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      void main() {
        vec2 p = vWp.xz;
        vec3 col = corFloorFogColor(vWp);
        // Soft, heavily diffused sub-fog light scattering along deep canyon avenues (no hard edges!)
        float ax = abs(mod(p.x + 100.0, 200.0) - 100.0);
        float az = abs(mod(p.y + 100.0, 200.0) - 100.0);
        float canyonGlow = max(1.0 - smoothstep(0.0, 52.0, ax), 1.0 - smoothstep(0.0, 52.0, az));
        float billow = vnoise(p * 0.011 + vec2(uTime * 0.14, -uTime * 0.09)) * 0.6
                     + vnoise(p * 0.024 - vec2(uTime * 0.10, uTime * 0.13)) * 0.4;
        vec3 subLight = mix(vec3(0.08, 0.24, 0.42), vec3(0.38, 0.16, 0.24), vnoise(p * 0.0035));
        col += subLight * canyonGlow * billow * 0.55;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const baseMesh = new THREE.Mesh(baseGeo, baseMat);
  baseMesh.position.y = -232;
  baseMesh.frustumCulled = false;
  group.add(baseMesh);
  materials.push(baseMat);

  // 2. Three Stacked Translucent Rolling Canyon Fog Sheets (-196 m, -170 m, -144 m)
  const layerConfigs = [
    { y: -196, maxAlpha: 0.72, scale: 0.0085, speedX: 0.22, speedZ: -0.14, tint: new THREE.Vector3(0.14, 0.23, 0.40) },
    { y: -170, maxAlpha: 0.46, scale: 0.0115, speedX: -0.18, speedZ: 0.21, tint: new THREE.Vector3(0.17, 0.26, 0.44) },
    { y: -144, maxAlpha: 0.24, scale: 0.0155, speedX: 0.27, speedZ: 0.16, tint: new THREE.Vector3(0.21, 0.30, 0.48) },
  ];

  for (const cfg of layerConfigs) {
    const lGeo = new THREE.PlaneGeometry(4600, 4600).rotateX(-Math.PI / 2);
    const lMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uMaxAlpha: { value: cfg.maxAlpha },
        uScale: { value: cfg.scale },
        uVel: { value: new THREE.Vector2(cfg.speedX, cfg.speedZ) },
        uTint: { value: cfg.tint },
      },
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
        uniform float uMaxAlpha;
        uniform float uScale;
        uniform vec2 uVel;
        uniform vec3 uTint;
        varying vec3 vWp;
        varying float vCamDist;

        float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vnoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), u.x),
                     mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), u.x), u.y);
        }
        void main() {
          vec2 p = vWp.xz;
          vec2 uv = p * uScale + uVel * uTime;
          float f = vnoise(uv) * 0.55 + vnoise(uv * 2.13 - uVel * uTime * 0.6) * 0.30 + vnoise(uv * 4.27) * 0.15;
          float wisps = smoothstep(0.32, 0.84, f);

          // Fog gathers thickest along the deep avenue trenches
          float ax = abs(mod(p.x + 100.0, 200.0) - 100.0);
          float az = abs(mod(p.y + 100.0, 200.0) - 100.0);
          float trench = 0.55 + 0.45 * max(1.0 - smoothstep(10.0, 48.0, ax), 1.0 - smoothstep(10.0, 48.0, az));

          float edgeFade = 1.0 - smoothstep(1350.0, 2250.0, vCamDist);
          // Soft camera proximity fade so flying directly through a sheet never shows a sharp plane cut
          float nearFade = smoothstep(4.0, 28.0, vCamDist);

          vec3 warmScatter = vec3(0.32, 0.16, 0.28) * vnoise(p * 0.004 + 5.2);
          vec3 col = uTint + warmScatter * 0.45 + vec3(0.08, 0.16, 0.24) * wisps;
          float alpha = wisps * trench * uMaxAlpha * edgeFade * nearFade;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    const lMesh = new THREE.Mesh(lGeo, lMat);
    lMesh.position.y = cfg.y;
    lMesh.frustumCulled = false;
    group.add(lMesh);
    materials.push(lMat);
  }

  return { group, materials };
}

/**
 * Builds detailed, gleaming 3D Star Wars Episode II Airspeeders:
 * - 'xj6': Anakin's vibrant hot-rod yellow twin-prong XJ-6 with sculpted cowls, chrome turbines, holo-dash & afterburners
 * - 'koro2': Zam Wesell's emerald-and-copper crescent-mandible Koro-2 Exodrive assassin speeder
 * - 'csf_patrol': Coruscant Security crimson-and-slate armored police speeder with flashing red/blue strobe lightbar
 */
export function buildAirspeederMesh(kind: AirspeederId): {
  root: THREE.Group;
  thrusters: THREE.Mesh[];
  strobeL?: THREE.Mesh;
  strobeR?: THREE.Mesh;
} {
  const root = new THREE.Group();
  const thrusters: THREE.Mesh[] = [];

  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x2a3240, metalness: 0.48, roughness: 0.36 });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe4eef8,
    metalness: 0.62,
    roughness: 0.18,
    emissive: new THREE.Color(0x182434),
    emissiveIntensity: 0.35,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x98e2ff,
    metalness: 0.18,
    roughness: 0.10,
    transparent: true,
    opacity: 0.56,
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
        addAfterburner(s * 0.66, -0.02, -3.40, 0.27, 0x88f8ff, 0x38d8ff);
      }
      return { root, thrusters };
    }

    const yellowMat = new THREE.MeshStandardMaterial({
      color: 0xffc21e,
      metalness: 0.28,
      roughness: 0.24,
      emissive: new THREE.Color(0x3a2400),
      emissiveIntensity: 0.28,
    });
    const maroonMat = new THREE.MeshStandardMaterial({ color: 0x761e24, metalness: 0.22, roughness: 0.55 });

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

    const robeMat = new THREE.MeshStandardMaterial({ color: 0x3e2a1e, roughness: 0.75 });
    const tunicMat = new THREE.MeshStandardMaterial({ color: 0xcab08c, roughness: 0.68 });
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
      root.add(koroGlb);
      for (const s of [-1, 1]) {
        addAfterburner(s * 0.64, 0.08, -4.05, 0.24, 0x98ffb4, 0x3eff78);
      }
      return { root, thrusters };
    }
    const greenMat = new THREE.MeshStandardMaterial({
      color: 0x5ea66a,
      metalness: 0.34,
      roughness: 0.26,
      emissive: new THREE.Color(0x102a16),
      emissiveIntensity: 0.30,
    });
    const bronzeMat = new THREE.MeshStandardMaterial({
      color: 0xd0924c,
      metalness: 0.42,
      roughness: 0.28,
      emissive: new THREE.Color(0x281606),
      emissiveIntensity: 0.22,
    });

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
      root.add(csfGlb);

      const crimsonTrim = new THREE.MeshStandardMaterial({
        color: 0xc8242e,
        metalness: 0.38,
        roughness: 0.28,
      });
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
        addAfterburner(s * 0.68, -0.02, -3.45, 0.27, 0xffa488, 0xff5438);
      }
      return { root, thrusters, strobeL, strobeR };
    }

    const crimsonMat = new THREE.MeshStandardMaterial({
      color: 0xd42a34,
      metalness: 0.34,
      roughness: 0.26,
      emissive: new THREE.Color(0x2c0608),
      emissiveIntensity: 0.28,
    });
    const slateMat = new THREE.MeshStandardMaterial({ color: 0x3c4a5e, metalness: 0.42, roughness: 0.30 });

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

  // Pre-allocated Infinite Streaming GPU Pools (~7 draw calls for infinite megacity!)
  private boxInst!: THREE.InstancedMesh;
  private octInst!: THREE.InstancedMesh;
  private spireInst!: THREE.InstancedMesh;
  private bridgeInst!: THREE.InstancedMesh;
  private neonInst!: THREE.InstancedMesh;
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

  private traffic: TrafficCar[] = [];
  private trafficBodyInst!: THREE.InstancedMesh;
  private trafficGlowInst!: THREE.InstancedMesh;

  private bolts: SpeederBolt[] = [];
  private boltGeo = new THREE.CylinderGeometry(0.14, 0.14, 5.4, 6).rotateX(Math.PI / 2);

  // Player 3D Airspeeder state
  playerGroup = new THREE.Group();
  private playerLight = new THREE.PointLight(0xffe8cc, 2.2, 24);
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
  private camYaw = 0;
  private camPitch = 0;
  private camDistBoost = 0;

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
  private savedFog: THREE.Fog | THREE.FogExp2 | null = null;
  private cityFog = new THREE.FogExp2(0x16142c, 0.00048);

  constructor(private game: Game) {
    this.group.visible = false;
    this.game.scene.add(this.group);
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
    this.savedFog = this.game.scene.fog;
    this.game.scene.background = new THREE.Color(0x0b0f22);
    this.cityFog.color.setHex(0x16142c);
    this.cityFog.density = 0.00048;
    this.game.scene.fog = this.cityFog;

    if (this.game.world) {
      this.game.world.sun.color.setHex(0xffb878);
      this.game.world.sun.intensity = 2.55;
      this.game.world.sun.position.set(920, 460, -760);
      this.game.world.hemi.color.setHex(0x78b2ff);
      this.game.world.hemi.groundColor.setHex(0x2a3862);
      this.game.world.hemi.intensity = 1.55;
    }

    // Rebuild selected player 3D speeder mesh + dedicated hero key light
    this.playerGroup.clear();
    const builtSpeeder = buildAirspeederMesh(this.speederId);
    protectCustomShaderObject(builtSpeeder.root);
    this.playerGroup.add(builtSpeeder.root);
    this.playerLight.position.set(0, 3.1, -3.4);
    this.playerGroup.add(this.playerLight);
    this.playerThrusters = builtSpeeder.thrusters;
    this.playerStrobeL = builtSpeeder.strobeL;
    this.playerStrobeR = builtSpeeder.strobeR;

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
    this.destroyedDrones.clear();

    if (modeKind === 'chase') {
      this.setupZamChaseAt(0, 0);
    } else {
      this.chaseCouplingSpecs = [];
      this.zamGroup.visible = false;
      // Spawn high in Senate Spire Skyways looking out across the sunset & deep fog canyons
      this.pos.set(0, 275, 620);
      this.yaw = Math.PI;
      this.pitch = -0.04;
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
      // Stage 2: Iconic 440 m Skyscraper Freefall Dive through 6 vertical levels down to the glowing floor fog!
      new THREE.Vector3(anchorX, 130, anchorZ + 200),
      new THREE.Vector3(anchorX, -118, anchorZ + 195),
      new THREE.Vector3(anchorX - 195, -132, anchorZ + 200),
      new THREE.Vector3(anchorX - 395, -134, anchorZ + 180),
      // Stage 3: Deep Canyon Floor-Fog & Volumetric 3D Plasma Power Coupling Chasm (y = -138..-122 m)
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

    // Guarantee 6 blazing 3D Plasma Power Couplings spanning the Deep Fog Chasm along Avenue x = anchorX - 400!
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
    this.updateZamAlongSpline(0, 0);

    const startPt = this.zamRoute.getPointAt(0.002);
    const tang = this.zamRoute.getTangentAt(0.002);
    this.pos.copy(startPt);
    this.yaw = Math.atan2(tang.x, tang.z);
    this.pitch = Math.asin(clamp(tang.y, -0.8, 0.8));
    this.speed = this.spec.cruiseSpeed * 0.96;
    this.throttle = 0.82;
  }

  exit() {
    if (!this.active) return;
    this.active = false;
    this.group.visible = false;
    this.clearBolts();
    this.game.audio.shipEngine(false, 0, false);
    if (this.savedBg !== null) this.game.scene.background = this.savedBg;
    this.game.scene.fog = this.savedFog;
  }

  // ============================================================================
  // Infinite Procedural Megacity Pool Setup (~8 GPU Draw Calls Total)
  // ============================================================================
  private initInfiniteMegacityPools() {
    this.skyDome = createCoruscantSkyDome();
    const builtFog = createVolumetricFloorFogGroup();
    this.floorFogGroup = builtFog.group;
    this.floorFogMats = builtFog.materials;
    this.group.add(this.skyDome, this.floorFogGroup);

    const towerMat = createCoruscantTowerMaterial();
    const boxUnit = new THREE.BoxGeometry(1, 1, 1);
    const cylOct = new THREE.CylinderGeometry(0.48, 0.54, 1, 8);
    const spireGeo = new THREE.CylinderGeometry(0.25, 1.4, 1, 6);

    const MAX_BOX = 2200;
    const MAX_OCT = 1100;
    const MAX_SPIRE = 750;
    const MAX_BRIDGE = 600;
    const MAX_NEON = 1200;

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

    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x3e506a,
      metalness: 0.24,
      roughness: 0.36,
      emissive: new THREE.Color(0x244e78),
      emissiveIntensity: 0.88,
    });
    protectCustomShaderMaterial(bridgeMat);
    applyHeightFloorFog(bridgeMat, 'coruscant-bridge-floorfog-v1');
    this.bridgeInst = new THREE.InstancedMesh(bridgeGeo, bridgeMat, MAX_BRIDGE);

    const neonMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
    });
    applyHeightFloorFog(neonMat, 'coruscant-neon-floorfog-v1');
    this.neonInst = new THREE.InstancedMesh(boxUnit, neonMat, MAX_NEON);

    for (const inst of [this.boxInst, this.octInst, this.spireInst, this.bridgeInst, this.neonInst]) {
      inst.frustumCulled = false;
      inst.count = 0;
      // Allocate instanceColor buffer upfront where needed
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
      opacity: 0.095,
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

    // 18 Pooled Volumetric 3D Electrical Plasma Power Couplings (thick glowing plasma cores + dual crackling arcs!)
    this.initPowerCouplingPool(18);

    // 22 Pooled Sleek Holographic Skylane Boost Portals
    this.initBoostGatePool(22);

    // 14 Pooled Free-Roam Underworld & Spire Bounty Drones
    this.initDronePool(14);

    // 6-Level Infinite Toroidal 3D Skylane Airspeeder Traffic
    this.initSkylaneTraffic();
    this.initPatrolGunships();
    this.heroBuildingsReadyPromise = this.initHeroBuildingPools();

    // Zam Wesell's green Koro-2 Exodrive Assassin Speeder
    const builtZam = buildAirspeederMesh('koro2');
    protectCustomShaderObject(builtZam.root);
    builtZam.root.scale.setScalar(1.26);
    this.zamGroup.add(builtZam.root);
    const zamBeacon = new THREE.PointLight(0x52ff8a, 2.0, 26);
    zamBeacon.position.set(0, 1.5, -1.5);
    this.zamGroup.add(zamBeacon);
    this.zamThrusters = builtZam.thrusters;
    this.group.add(this.zamGroup);

    this.group.add(this.playerGroup);
  }

  private initPowerCouplingPool(poolSize: number) {
    const pylonMat = new THREE.MeshStandardMaterial({
      color: 0x2e3444,
      metalness: 0.62,
      roughness: 0.36,
      emissive: new THREE.Color(0x182c48),
      emissiveIntensity: 0.72,
    });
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
    const droneMat = new THREE.MeshStandardMaterial({ color: 0x423446, metalness: 0.55, roughness: 0.28 });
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

  private initSkylaneTraffic() {
    const rng = mulberry32(884211);
    const COUNT = this.game.input.isMobile ? 210 : 380;

    // Streamlined multi-part traffic airspeeder hull (fuselage + cabin + twin side pontoons)
    const mainFus = new THREE.CylinderGeometry(0.55, 0.78, 5.2, 8).rotateX(Math.PI / 2);
    mainFus.scale(1.35, 0.58, 1);
    const cab = new THREE.BoxGeometry(1.35, 0.42, 2.0);
    cab.translate(0, 0.36, -0.35);
    const hullGeo = mergeGeometries([mainFus, cab], false)!;
    mainFus.dispose();
    cab.dispose();

    const hullMat = new THREE.MeshStandardMaterial({
      color: 0xb2c6de,
      metalness: 0.22,
      roughness: 0.30,
    });
    protectCustomShaderMaterial(hullMat);
    applyHeightFloorFog(hullMat, 'coruscant-traffic-hull-floorfog-v1');

    // Twin pinpoint warm-white headlights (+Z) & sleek crimson-amber Coruscant taillight pods (-Z)
    const hlL = new THREE.BoxGeometry(0.42, 0.20, 0.28);
    hlL.translate(-0.62, 0.04, 2.62);
    const hlR = new THREE.BoxGeometry(0.42, 0.20, 0.28);
    hlR.translate(0.62, 0.04, 2.62);
    const tlL = new THREE.BoxGeometry(0.65, 0.22, 0.28);
    tlL.translate(-0.56, 0.08, -2.62);
    const tlR = new THREE.BoxGeometry(0.65, 0.22, 0.28);
    tlR.translate(0.56, 0.08, -2.62);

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
    setVCol(hlL, 1.55, 1.46, 1.18);
    setVCol(hlR, 1.55, 1.46, 1.18);
    setVCol(tlL, 1.85, 0.24, 0.14);
    setVCol(tlR, 1.85, 0.24, 0.14);

    const glowGeo = mergeGeometries([hlL, hlR, tlL, tlR], false)!;
    hlL.dispose();
    hlR.dispose();
    tlL.dispose();
    tlR.dispose();

    const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    applyHeightFloorFog(glowMat, 'coruscant-traffic-glow-floorfog-v1');

    this.trafficBodyInst = new THREE.InstancedMesh(hullGeo, hullMat, COUNT);
    this.trafficGlowInst = new THREE.InstancedMesh(glowGeo, glowMat, COUNT);
    this.trafficBodyInst.frustumCulled = false;
    this.trafficGlowInst.frustumCulled = false;

    // 6 distinct vertical traffic tiers spanning from Deep Floor-Fog Conduits (-124 m) up to High Spire Express (+330 m)!
    const tiers = [-124, -42, 48, 138, 232, 330];
    const carColors = [
      new THREE.Color(0xebb028), // Coruscant yellow air-taxi
      new THREE.Color(0x5e7898), // Executive slate sedan
      new THREE.Color(0xb8323a), // Crimson sport speeder
      new THREE.Color(0x4e8478), // Corellian teal transport
      new THREE.Color(0xcad8ea), // Silver diplomat shuttle
    ];

    for (let i = 0; i < COUNT; i++) {
      const axis: 'x' | 'z' = i % 2 === 0 ? 'z' : 'x';
      const dir: 1 | -1 = rng() > 0.5 ? 1 : -1;
      const avenueMod = i % 12; // 12 avenues across 2400 m toroidal window
      const laneSub = rng() > 0.5 ? 10.5 : 18.0;
      const laneOffset = dir > 0 ? laneSub : -laneSub;
      const tierY = tiers[i % tiers.length] + (rng() - 0.5) * 10;
      const isBus = rng() > 0.82;
      this.traffic.push({
        axis,
        dir,
        avenueMod,
        laneOffset,
        y: tierY,
        s: (rng() * 2 - 1) * TRAFFIC_HALF,
        speed: (isBus ? 40 : 56) + rng() * 38,
        scaleX: isBus ? 1.45 : 0.92 + rng() * 0.25,
        scaleY: isBus ? 1.55 : 0.92 + rng() * 0.25,
        scaleZ: isBus ? 2.15 : 0.94 + rng() * 0.34,
        nearMissCD: 0,
      });
      this.trafficBodyInst.setColorAt(i, carColors[Math.floor(rng() * carColors.length)]);
    }
    if (this.trafficBodyInst.instanceColor) this.trafficBodyInst.instanceColor.needsUpdate = true;
    this.group.add(this.trafficBodyInst, this.trafficGlowInst);
  }

  /** Await all 3D Coruscant skyscraper pools behind the loading screen so spawning never stutters. */
  public async ensureAssetsReady(): Promise<void> {
    if (!this.heroBuildingsReadyPromise) {
      this.heroBuildingsReadyPromise = this.initHeroBuildingPools();
    }
    await this.heroBuildingsReadyPromise;
    if (this.active) {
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
      const built = buildAirspeederMesh('laat_guard');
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

    const palette = [
      new THREE.Color(0xa6c2e6),
      new THREE.Color(0xd8bc96),
      new THREE.Color(0x92acd2),
      new THREE.Color(0xc2a6b6),
      new THREE.Color(0x88a2c4),
    ];
    const neonPalettes: Record<BiomeKind, number[]> = {
      senate: [0x58e4ff, 0xffbe42],
      commercial: [0x48dcff, 0xffae38, 0xff486c],
      outlander: [0xff2e98, 0x38f2ff, 0xffaa28, 0xc44dff],
      industrial: [0x38dcff, 0xff7a28],
    };

    const boxes: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const octs: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const heroTowers: { variant: number; m: THREE.Matrix4; c: THREE.Color; useOct: boolean }[] = [];
    const spires: THREE.Matrix4[] = [];
    const bridgeMats: THREE.Matrix4[] = [];
    const neons: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const towers: { minX: number; maxX: number; minZ: number; maxZ: number; topY: number }[] = [];
    const bridges: SkybridgeCollider[] = [];

    // Deep foundation pedestal plunging all the way down into FOG_BASE_Y (-238 m)
    // Low pedestal tops in industrial/outlander create wide multi-tier deep canyons above the floor fog!
    const pedTop =
      biome === 'industrial'
        ? -168 + rng() * 48
        : biome === 'outlander'
          ? -125 + rng() * 65
          : biome === 'commercial'
            ? -82 + rng() * 72
            : -48 + rng() * 68;
    const pedH = pedTop - FOG_BASE_Y;
    const pedW = 142;

    const mPed = new THREE.Matrix4().compose(
      _v1.set(cx, FOG_BASE_Y + pedH * 0.5, cz),
      _q1.identity(),
      _sc.set(pedW, pedH, pedW),
    );
    boxes.push({ m: mPed, c: palette[Math.floor(rng() * palette.length)] });

    // 1 to 3 Skyscrapers rising from the deep pedestal up into the high Coruscant skyways
    const numTowers = biome === 'senate' ? 2 + (rng() > 0.42 ? 1 : 0) : 1 + (rng() > 0.32 ? 1 : 0);
    let highestSpirePos: THREE.Vector3 | null = null;
    let highestY = -999;

    for (let t = 0; t < numTowers; t++) {
      const tw = numTowers === 1 ? 78 + rng() * 38 : 45 + rng() * 27;
      const td = numTowers === 1 ? 78 + rng() * 38 : 45 + rng() * 27;
      const offX = numTowers === 1 ? (rng() - 0.5) * 18 : t === 0 ? -31 : t === 1 ? 31 : 0;
      const offZ = numTowers === 1 ? (rng() - 0.5) * 18 : t === 2 ? 30 : (rng() - 0.5) * 26;
      const tx = cx + offX;
      const tz = cz + offZ;

      const maxTop =
        biome === 'senate'
          ? 350 + rng() * 195 // up to +545 m!
          : biome === 'industrial'
            ? 145 + rng() * 165
            : biome === 'outlander'
              ? 195 + rng() * 185
              : 245 + rng() * 205;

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

      // Vertical Neon Avenue Holo-Billboards (spanning both Lower Neon levels and Mid-City levels!)
      const neonChance = biome === 'outlander' ? 0.88 : biome === 'commercial' ? 0.55 : 0.34;
      if (rng() < neonChance) {
        const pal = neonPalettes[biome];
        const nCol = new THREE.Color(pal[Math.floor(rng() * pal.length)]);
        const signH = 28 + rng() * 44;
        const minSignY = biome === 'outlander' ? -115 : -45;
        const maxSignY = Math.max(minSignY + 30, Math.min(185, maxTop - 55));
        const signY = minSignY + rng() * (maxSignY - minSignY);
        const faceX = rng() > 0.5;
        const signW = 10 + rng() * 9;
        const sx = faceX ? (offX >= 0 ? cx + 71.6 : cx - 71.6) : tx;
        const sz = faceX ? tz : offZ >= 0 ? cz + 71.6 : cz - 71.6;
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

    // Multi-Level Cross-Avenue Skybridges spanning from Deep Underworld (-138 m) up to High Skyways (+302 m)!
    // Leave the opening vertical Freefall Shaft around avenue (x=0, z=200) unobstructed
    const nearOpeningDrop = Math.abs(cx - 100) < 120 && Math.abs(cz - 200) < 180;
    const bridgeLevels = [-138, -62, 22, 112, 202, 298];
    if (!nearOpeningDrop && rng() > 0.44) {
      const bCount = biome === 'outlander' || biome === 'commercial' ? (rng() > 0.55 ? 2 : 1) : 1;
      for (let b = 0; b < bCount; b++) {
        const by = bridgeLevels[(Math.floor(rng() * bridgeLevels.length) + b * 2) % bridgeLevels.length];
        if (by > highestY - 25) continue;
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

    // Deep-Level Volumetric 3D Plasma Power Couplings in Industrial Sectors (spanning right above the floor fog!)
    let coupling: ProceduralCouplingSpec | null = null;
    if (biome === 'industrial' && rng() > 0.42) {
      const spanAlongX = rng() > 0.45;
      coupling = {
        axis: spanAlongX ? 'x' : 'z',
        cx: spanAlongX ? gx * GRID_PITCH : cx,
        cz: spanAlongX ? cz : gz * GRID_PITCH,
        y: -146 + Math.floor(rng() * 3) * 28, // -146, -118, or -90 m just above the canyon floor fog!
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

    const maxBox = this.boxInst.instanceMatrix.count;
    const maxOct = this.octInst.instanceMatrix.count;
    const maxSpire = this.spireInst.instanceMatrix.count;
    const maxBridge = this.bridgeInst.instanceMatrix.count;
    const maxNeon = this.neonInst.instanceMatrix.count;
    const hasHeroPools = this.heroBuildingPools.length > 0;
    const nHero = new Array<number>(this.heroBuildingPools.length).fill(0);
    const maxHero = hasHeroPools ? (this.heroBuildingPools[0][0]?.instanceMatrix.count ?? 0) : 0;

    const candidateCouplings: ProceduralCouplingSpec[] = [];
    const candidateGates: { key: string; pos: THREE.Vector3; yaw: number; distSq: number }[] = [];
    const candidateDrones: { key: string; pos: THREE.Vector3; distSq: number }[] = [];
    const candidateLights: { pos: THREE.Vector3; distSq: number }[] = [];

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

    for (let v = 0; v < this.heroBuildingPools.length; v++) {
      const cnt = nHero[v];
      for (const inst of this.heroBuildingPools[v]) {
        inst.count = cnt;
        inst.instanceMatrix.needsUpdate = true;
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
  // Frame Update: Infinite Streaming, Floor Fog, 6-Tier Traffic & Speeder Flight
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
    this.updatePatrolGunships(h);
    this.updateCamera(h);

    // Keep infinite Sky Dome and Volumetric Floor-Fog Sheets locked horizontally to camera!
    this.skyDome.position.copy(this.game.camera.position);
    this.floorFogGroup.position.set(this.game.camera.position.x, 0, this.game.camera.position.z);

    // Dynamic New York Race Floor-Fog Immersion as you dive deep below y = -80 m!
    const deepImmersion = clamp((-80 - this.game.camera.position.y) / 120, 0, 1);
    this.cityFog.density = lerp(0.00046, 0.0042, deepImmersion * deepImmersion);
    this.cityFog.color.setRGB(
      lerp(0.086, 0.115, deepImmersion),
      lerp(0.078, 0.175, deepImmersion),
      lerp(0.172, 0.315, deepImmersion),
    );
  }

  private updatePlayerSpeeder(h: number) {
    const inp = this.game.input;

    if (inp.pressed('KeyC') || inp.padPressed(PAD.R3) || inp.padPressed(PAD.RIGHT)) {
      this.camMode = this.camMode === 'chase' ? 'close' : this.camMode === 'close' ? 'cockpit' : 'chase';
      inp.rumble(60, 0.16, 0.14);
    }

    // 1. Steering (A/D, LeftStick X, RightStick X, Mouse X, or direct touch drag)
    const kbYaw = (inp.down('KeyA') ? 1 : 0) - (inp.down('KeyD') ? 1 : 0);
    const padLx = inp.pad.connected || inp.virtualStick.active ? -inp.pad.lx : 0;
    const padRx = inp.pad.connected || inp.virtualStick.rightActive ? -inp.pad.rx : 0;
    const mouseYaw = !inp.virtualStick.rightActive ? clamp(-inp.mouseDX * 0.016, -1.25, 1.25) : 0;
    const yawIn = clamp(kbYaw * 0.92 + padLx * 0.82 + padRx * 0.96 + mouseYaw, -1.25, 1.25);

    // 2. Full 3D Vertical Pitch (inverted flight yoke by default matching starfighters: pull down = climb, push up = dive)
    const invY = this.game.invertFlightY ? 1 : -1;
    const arrowPitch = ((inp.down('ArrowDown') ? 1 : 0) - (inp.down('ArrowUp') ? 1 : 0)) * invY;
    const rfPitch = (inp.down('KeyR') ? 1 : 0) - (inp.down('KeyF') ? 1 : 0);
    const kbPitch = clamp(arrowPitch + rfPitch, -1, 1);
    const padRy = inp.pad.connected || inp.virtualStick.rightActive ? inp.pad.ry * invY : 0;
    const mousePitch = !inp.virtualStick.rightActive ? clamp(inp.mouseDY * 0.014 * invY, -1.2, 1.2) : 0;
    const pitchIn = clamp(kbPitch * 0.9 + padRy * 0.95 + mousePitch, -1.2, 1.2);

    // 3. Throttle, Air-Brake, & Overdrive Boost
    const accel = inp.down('KeyW') || inp.pad.rt > 0.2 || inp.padDown(PAD.RT) ? 1 : 0;
    const brake = inp.down('KeyS') || inp.pad.lt > 0.2 || inp.padDown(PAD.LT) ? 1 : 0;
    const stickThr = inp.pad.connected || inp.virtualStick.active ? -inp.pad.ly : 0;
    const thrDelta = clamp(accel - brake + stickThr, -1, 1);
    this.throttle = clamp(this.throttle + thrDelta * (thrDelta < 0 ? 1.6 : 1.05) * h, 0, 1);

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

    // Gravity dive acceleration bonus on steep skyscraper freefalls!
    const diveBonus = this.pitch < -0.22 ? Math.min(38, -Math.sin(this.pitch) * 42) : 0;
    const targetSpd =
      (this.boosting
        ? this.spec.boostSpeed
        : lerp(this.spec.minSpeed, this.spec.cruiseSpeed, brake > 0.2 ? this.throttle * 0.45 : this.throttle)) +
      diveBonus;
    this.speed = damp(this.speed, targetSpd, this.boosting ? 3.4 : brake > 0.1 ? 4.4 : 2.4, h);

    const brakeTurnBonus = brake > 0.15 && !this.boosting ? 1.34 : 1.0;
    this.yaw += yawIn * this.spec.turnRate * brakeTurnBonus * h;
    this.pitch = clamp(this.pitch + pitchIn * this.spec.pitchRate * h, -1.38, 1.24);
    if (Math.abs(pitchIn) < 0.04 && Math.abs(this.pitch) < 0.34) {
      this.pitch = damp(this.pitch, 0, 1.3, h);
    }
    this.roll = damp(this.roll, clamp(-yawIn * 0.80, -0.88, 0.88), 8.8, h);

    const wantFire = inp.mouseDown(0) || inp.padDown(PAD.RB) || inp.padDown(PAD.X);
    const touchAim = !!(this.game.hud?.touchControls?.shouldShow() || (inp.isTouch && !inp.pad.connected));
    if (touchAim && !this.boosting && (wantFire || inp.virtualStick.rightActive)) {
      const cosPre = Math.cos(this.pitch);
      const preFwd = _v1.set(Math.sin(this.yaw) * cosPre, Math.sin(this.pitch), Math.cos(this.yaw) * cosPre);
      const leadTgt = this.findSpeederAimTarget(preFwd, 0.935);
      if (leadTgt) {
        _v3.copy(leadTgt).sub(this.pos);
        const horiz = Math.hypot(_v3.x, _v3.z);
        if (horiz > 3) {
          const tgtYaw = Math.atan2(_v3.x, _v3.z);
          let dYaw = tgtYaw - this.yaw;
          while (dYaw > Math.PI) dYaw -= Math.PI * 2;
          while (dYaw < -Math.PI) dYaw += Math.PI * 2;
          const tgtPitch = clamp(Math.atan2(_v3.y, horiz), -1.1, 1.1);
          const pull = (wantFire ? 1.9 : 0.85) * h;
          this.yaw += clamp(dYaw, -0.35, 0.35) * Math.min(1, pull);
          this.pitch = clamp(this.pitch + clamp(tgtPitch - this.pitch, -0.30, 0.30) * Math.min(1, pull), -1.38, 1.24);
        }
      }
    }

    const strafeIn = (inp.down('KeyE') ? 1 : 0) - (inp.down('KeyQ') ? 1 : 0);
    this.strafeVel = damp(this.strafeVel, strafeIn * 28, 10, h);

    // Advance 3D position with ZERO horizontal X/Z borders (truly infinite city!)
    const cosP = Math.cos(this.pitch);
    const fwd = _v1.set(Math.sin(this.yaw) * cosP, Math.sin(this.pitch), Math.cos(this.yaw) * cosP);
    const right = _v2.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    this.vel.copy(fwd).multiplyScalar(this.speed).addScaledVector(right, this.strafeVel);
    this.pos.addScaledVector(this.vel, h);

    // Soft upper atmospheric ceiling & deep floor-fog repulsor buoyancy cushion
    if (this.pos.y > CEILING_Y) {
      this.pos.y = CEILING_Y;
      this.pitch = Math.min(this.pitch, -0.04);
    } else if (this.pos.y < FOG_FLOOR_MIN_Y) {
      this.pos.y = FOG_FLOOR_MIN_Y;
      this.pitch = Math.max(this.pitch, 0.08);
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

    (this.game.audio.shipEngine as (on: boolean, spd: number, boost: boolean, variant?: string) => void)(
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
      const mesh = new THREE.Mesh(this.boltGeo, new THREE.MeshBasicMaterial({ color: this.spec.laserHex }));
      mesh.position.copy(muz);
      const bVel = aimDir.clone().multiplyScalar(this.speed + 420);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), aimDir);
      this.group.add(mesh);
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
        this.pitch = Math.max(this.pitch, 0.04);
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
          pushOutBox(b.minX, b.maxX, b.pedestalTop, b.minZ, b.maxZ);
          for (let t = 0; t < b.towers.length; t++) {
            const tw = b.towers[t];
            pushOutBox(tw.minX, tw.maxX, tw.topY, tw.minZ, tw.maxZ, b.pedestalTop);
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
      const mesh = new THREE.Mesh(this.boltGeo, new THREE.MeshBasicMaterial({ color: 0xff4234 }));
      mesh.position.copy(this.zamPos);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      this.group.add(mesh);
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
        this.game.audio.shipEngine(false, 0, false);
        this.game.onCoruscantFinish?.({
          sub: 'Coruscant Skylanes / Episode II Chase',
          title: 'Zam Escaped Into The Fog',
          desc: 'Zam Wesell vanished into the deep Coruscant skylanes. Dive straight down the 440 m skyscraper freefall shaft into the floor fog to stay on her tail.',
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

  private updateBolts(h: number) {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= h;
      if (b.life <= 0) {
        this.group.remove(b.mesh);
        (b.mesh.material as THREE.Material).dispose();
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
        this.group.remove(b.mesh);
        (b.mesh.material as THREE.Material).dispose();
        this.bolts.splice(i, 1);
      }
    }
  }

  private clearBolts() {
    for (const b of this.bolts) {
      this.group.remove(b.mesh);
      (b.mesh.material as THREE.Material).dispose();
    }
    this.bolts.length = 0;
  }

  syncPlayerTransform() {
    _e1.set(-this.pitch, this.yaw, this.roll, 'YXZ');
    this.playerGroup.quaternion.setFromEuler(_e1);
    this.playerGroup.position.copy(this.pos);
  }

  snapCameraImmediate() {
    this.camYaw = this.yaw;
    this.camPitch = this.pitch;
    this.camDistBoost = 0;
    this.updateCamera(1.0);
  }

  /**
   * Speed-Invariant Vehicle-Anchored Chase Camera:
   * Damps angular follow (camYaw / camPitch) rather than world-space translation,
   * eliminating boost lag and keeping the sculpted 3D airspeeder heroically framed in the lower-third.
   */
  private updateCamera(dt: number) {
    const cam = this.game.camera;
    const cosP = Math.cos(this.pitch);
    const fwd = _v1.set(Math.sin(this.yaw) * cosP, Math.sin(this.pitch), Math.cos(this.yaw) * cosP);

    if (this.camMode === 'cockpit') {
      this.playerGroup.visible = this.speederId === 'xj6' || this.speederId === 'laat_guard';
      const wantFov = clamp(75 + (this.boosting ? 9 : 0), 74, 88);
      cam.fov = damp(cam.fov, wantFov, 7, dt);
      cam.updateProjectionMatrix();
      const localEye =
        this.speederId === 'laat_guard'
          ? new THREE.Vector3(0, 0.56, 2.46)
          : this.speederId === 'xj6'
            ? new THREE.Vector3(0, 0.68, -0.32)
            : new THREE.Vector3(0, 0.96, -0.52);
      const seat = _v2
        .copy(this.pos)
        .add(localEye.applyQuaternion(this.playerGroup.quaternion));
      cam.position.copy(seat);
      cam.lookAt(_v3.copy(seat).addScaledVector(fwd, 60));
      return;
    }

    this.playerGroup.visible = true;
    const isClose = this.camMode === 'close';
    const isGunship = this.speederId === 'laat_guard';
    if (dt >= 0.9) {
      this.camYaw = this.yaw;
      this.camPitch = this.pitch;
    } else {
      this.camYaw = dampAngle(this.camYaw, this.yaw, isClose ? 11.5 : 8.8, dt);
      this.camPitch = damp(this.camPitch, this.pitch, isClose ? 10.5 : 8.2, dt);
    }
    this.camDistBoost = damp(this.camDistBoost, this.boosting ? 0.65 : 0, 5.5, dt);

    const dist = (isGunship ? (isClose ? 9.8 : 13.4) : isClose ? 5.6 : 7.8) + this.camDistBoost;
    const height = isGunship ? (isClose ? 2.65 : 3.65) : isClose ? 1.55 : 2.15;
    const speedRatio = clamp(this.speed / Math.max(1, this.spec.boostSpeed), 0, 1.15);
    const wantFov = clamp((isClose ? 70 : 72) + speedRatio * 7 + (this.boosting ? 6.5 : 0), 70, 88);
    cam.fov = damp(cam.fov, wantFov, 6.5, dt);
    cam.updateProjectionMatrix();

    const cosCP = Math.cos(this.camPitch);
    const camFwd = _v2.set(Math.sin(this.camYaw) * cosCP, Math.sin(this.camPitch), Math.cos(this.camYaw) * cosCP);

    cam.position.copy(this.pos).addScaledVector(camFwd, -dist);
    cam.position.y += height;

    const lookTarget = _v3.copy(this.pos).addScaledVector(camFwd, 30);
    lookTarget.y += isClose ? 0.82 : 1.08;
    cam.lookAt(lookTarget);
  }

  // ============================================================================
  // HUD Telemetry: Procedural Biome + High-to-Deep Vertical Level Readout
  // ============================================================================
  private currentDistrictName(): string {
    const gx = Math.floor(this.pos.x / GRID_PITCH);
    const gz = Math.floor(this.pos.z / GRID_PITCH);
    const biome = this.blockCache.get(`${gx},${gz}`)?.biome ?? 'commercial';
    const sector =
      biome === 'senate'
        ? 'Senate Spire Sector'
        : biome === 'industrial'
          ? 'Industrial Reactor Sector'
          : biome === 'outlander'
            ? 'Outlander Neon Sector'
            : 'Galactic Plaza Sector';

    const level =
      this.pos.y > 280
        ? 'High Skyways'
        : this.pos.y > 125
          ? 'Upper Skylanes'
          : this.pos.y > -10
            ? 'Mid-City Avenues'
            : this.pos.y > -105
              ? 'Lower Neon Level'
              : 'Deep Floor-Fog Chasm';

    return `${sector} / ${level}`;
  }

  private currentChaseStage(): { stage: number; title: string; detail: string } {
    const u = (this.zamS % this.zamRouteLen) / this.zamRouteLen;
    if (u < 0.18) {
      return {
        stage: 1,
        title: 'High Senate Spire Skyways',
        detail: "Stay on Zam Wesell's green Koro-2 tail across the sunlit high-altitude Senate skylanes.",
      };
    }
    if (u < 0.34) {
      return {
        stage: 2,
        title: 'Vertical Skyscraper Freefall Dive',
        detail: 'Pitch nose-down into the vertical drop-shaft past multi-tier traffic toward the canyon floor fog!',
      };
    }
    if (u < 0.62) {
      return {
        stage: 3,
        title: 'Deep Floor-Fog Power Couplings',
        detail: 'Skim the glowing floor fog while weaving past crackling plasma power couplings and fire blasters!',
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
