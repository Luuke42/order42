import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Game } from '../game';
import type { Bolt } from '../fx/bolts';
import type { FoilPivot } from '../entities/shipMeshes';
import { buildRogueLiteFighterMesh, buildXWingMesh } from '../entities/shipMeshes';
import type { Ship, ShipVariant } from '../vehicles/ship';
import type { SpaceRadarContact, SpaceTarget } from '../world/space';
import { clamp, damp, distPointSeg3, fbm, lerp, mulberry32, smoothstep } from '../core/math';
import { PAD } from '../core/input';
import {
  animateHangarAstromechs,
  attachCapitalEngineGlows,
  buildFotgFighterMesh,
  CANON_SHIP_HIT_RADIUS,
  cloneFotgModel,
  computeParkedShipBounds,
  loadFotgModel,
  populateOpenGalaxyHangarScene,
  preloadFotgForMap,
  type FotgModelKey,
} from '../entities/fotgModels';
import {
  getTerrainNormalUniform,
  getTerrainPhotoUniform,
  getTerrainRoughnessUniform,
} from '../world/terrainTextures';
import { applyPbrSurface } from '../world/pbrMaterials';
import { cloneEnvKit, preloadEnvKitsForMap } from '../world/envPhotogrammetry';

export interface SullustObjective {
  inHangar: boolean;
  launching: boolean;
  stage: number;
  totalStages: number;
  title: string;
  detail: string;
  waypoint: THREE.Vector3 | null;
  completed: boolean;
  failed: boolean;
  failReason: string;
  kills: number;
  deaths?: number;
  medal?: 'BRONZE' | 'SILVER' | 'GOLD';
  objectivesDestroyed: number;
  shuttlesRemaining: number;
  escapePct: number;
  elapsed: number;
}

export interface HangarBayShipSpec {
  variant: ShipVariant;
  code: string;
  name: string;
  role: string;
  recommended?: boolean;
  weapons: string;
  summary: string;
  stats: {
    speed: number;
    agility: number;
    armor: number;
    firepower: number;
  };
  padScale: number;
  padY: number;
  camDist: number;
  camHeight: number;
  bayOffX?: number;
  padRadius?: number;
  lookHeight?: number;
}

export const SULLUST_HANGAR_SHIPS: HangarBayShipSpec[] = [
  {
    variant: 'ywing',
    code: 'BAY 01',
    name: 'BTL-A4 Y-Wing',
    role: 'Heavy Assault Bomber',
    recommended: true,
    weapons: 'Auto SW-4 Ion Turret / Astromech Repair / Dual Torpedoes',
    summary: 'Heavy armor, onboard R2 repairs, and twin proton torpedoes built for smashing Sullust transmitters and magma capacitors.',
    stats: { speed: 58, agility: 56, armor: 92, firepower: 94 },
    padScale: 1.0,
    padY: 1.55,
    camDist: 16.2,
    camHeight: 3.9,
    bayOffX: -82,
    padRadius: 9.2,
  },
  {
    variant: 'starfighter',
    code: 'BAY 02',
    name: 'T-65B X-Wing',
    role: 'Multi-Role Starfighter',
    weapons: 'Quad S-Foil Lasers / S-Foil Boost / Proton Torpedo',
    summary: 'Balanced Rogue Squadron workhorse capable of canyon strike runs and high-altitude shuttle interception.',
    stats: { speed: 76, agility: 76, armor: 74, firepower: 78 },
    padScale: 1.0,
    padY: 1.65,
    camDist: 14.0,
    camHeight: 3.4,
    bayOffX: -58,
    padRadius: 7.8,
  },
  {
    variant: 'awing',
    code: 'BAY 03',
    name: 'RZ-1 A-Wing',
    role: 'High-Speed Interceptor',
    weapons: 'Rapid Wingtip Lasers / Afterburner / Heat Sink',
    summary: 'Blistering sublight speed and zero-heat blaster sinks for weaving through basalt canyons and catching escaping shuttles.',
    stats: { speed: 98, agility: 96, armor: 54, firepower: 76 },
    padScale: 1.0,
    padY: 1.15,
    camDist: 9.4,
    camHeight: 2.4,
    bayOffX: -38,
    padRadius: 5.4,
  },
  {
    variant: 'bwing',
    code: 'BAY 04',
    name: 'A/SF-01 B-Wing',
    role: 'Heavy Strike Fighter',
    weapons: 'Cross-Foil Boost / Composite Superlaser Beam',
    summary: 'Converges four airfoil emitters into a searing Composite Superlaser Beam that melts Imperial capacitor reactors.',
    stats: { speed: 62, agility: 60, armor: 94, firepower: 100 },
    padScale: 1.0,
    padY: 1.85,
    camDist: 17.0,
    camHeight: 3.8,
    bayOffX: -15,
    padRadius: 9.8,
  },
  {
    variant: 'uwing',
    code: 'BAY 05',
    name: 'UT-60D U-Wing',
    role: 'Armored Strike Gunship',
    weapons: 'Strike-Foil Boost / Deflector Shield Surge',
    summary: 'Durable quad-engine gunship with sweeping strike foils and overshield surge for sustained caldera firefights.',
    stats: { speed: 68, agility: 64, armor: 97, firepower: 82 },
    padScale: 1.0,
    padY: 1.85,
    camDist: 22.0,
    camHeight: 5.0,
    bayOffX: 13,
    padRadius: 12.6,
  },
  {
    variant: 'ewing',
    code: 'BAY 06',
    name: 'E-Wing Escort',
    role: 'Elite Escort Fighter',
    weapons: 'Afterburner / Triple Laser Overcharge',
    summary: 'Advanced New Republic prototype pairing interceptor speed with linked triple-cannon armor overcharge.',
    stats: { speed: 88, agility: 86, armor: 80, firepower: 90 },
    padScale: 1.0,
    padY: 1.58,
    camDist: 13.2,
    camHeight: 3.3,
    bayOffX: 39,
    padRadius: 7.4,
  },
  {
    variant: 'yt1300',
    code: 'BAY 07',
    name: 'YT-1300 Falcon',
    role: 'Modified Corellian Freighter',
    weapons: 'Sublight Boost / Special Modifications Overcharge',
    summary: 'Bonus hangar craft featuring massive deflector shields, reinforced hull plating, and supercharged quad turrets.',
    stats: { speed: 82, agility: 62, armor: 100, firepower: 96 },
    padScale: 1.0,
    padY: 3.65,
    camDist: 31.5,
    camHeight: 7.8,
    bayOffX: 76,
    padRadius: 17.8,
  },
];

type SullustEnemyKind =
  | 'canyon_radar'
  | 'shield_transmitter'
  | 'magma_reactor'
  | 'turret'
  | 'probe'
  | 'atst'
  | 'atat'
  | 'tie_fighter'
  | 'tie_interceptor'
  | 'tie_bomber'
  | 'escape_shuttle';

interface SullustEnemy {
  id: string;
  kind: SullustEnemyKind;
  name: string;
  stageReq: number; // becomes active when stage >= stageReq
  isObjective: boolean;
  group: THREE.Group;
  pos: THREE.Vector3;
  spawnPos: THREE.Vector3;
  vel: THREE.Vector3;
  hp: number;
  maxHp: number;
  radius: number;
  alive: boolean;
  active: boolean;
  fireCD: number;
  phase: number;
  spinPart?: THREE.Object3D | null;
  conduitBeam?: THREE.Mesh | null;
  atstHead?: THREE.Object3D | null;
  atstLegL?: THREE.Object3D | null;
  atstLegR?: THREE.Object3D | null;
  shuttleFoils?: FoilPivot[];
  shuttleFoilOpen?: number;
  fallT?: number;
  target: SpaceTarget;
}

interface SullustWingman {
  name: string;
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  offset: THREE.Vector3;
  fireCD: number;
  foilPivots: FoilPivot[];
  sfoilOpen: number;
}

interface SullustBolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  damage: number;
  fromAlly: boolean;
}

const START_Z = 1780;
const CALDERA_Z = -480;
const ESCAPE_Z = -1940;
const ESCAPE_Y = 440;
const LAVA_Y = 14.0;

const HANGAR_ORIGIN = new THREE.Vector3(0, 2600, 3400);
const HANGAR_SHIELD_Z = HANGAR_ORIGIN.z - 42;

const SULLUST_GLSL_NOISE = `
  float slHash2(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }
  float slNoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(slHash2(i), slHash2(i + vec2(1.0, 0.0)), f.x),
      mix(slHash2(i + vec2(0.0, 1.0)), slHash2(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float slFbm2(vec2 p) {
    mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * slNoise2(p);
      p = m * p * 2.04;
      a *= 0.5;
    }
    return v;
  }
`;

export function sullustCenterX(z: number): number {
  const canyonBlend = smoothstep(-120, 420, z);
  return (Math.sin(z * 0.0042) * 165 + Math.cos(z * 0.0086) * 58) * canyonBlend;
}

export function sullustHeightAt(x: number, z: number): number {
  const cx = sullustCenterX(z);
  const dxCanyon = x - cx;
  const calderaDist = Math.hypot(x, z - CALDERA_Z);

  // Inside the giant Volcanic Caldera (centered at (0, -480), radius ~650 m)
  const inCaldera = 1 - smoothstep(210, 480, z);
  if (inCaldera > 0.001) {
    // Central Imperial Geothermal Capacitor Fortress Island (r < 138 m)
    const corePlat = (1 - smoothstep(105, 146, calderaDist)) * 15.5;

    // 6 Basalt Transmitter Islets around r = 345 m
    let isletLift = 0;
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2 + 0.32;
      const ix = Math.cos(ang) * 352;
      const iz = CALDERA_Z + Math.sin(ang) * 352;
      const d = Math.hypot(x - ix, z - iz);
      isletLift = Math.max(isletLift, (1 - smoothstep(38, 76, d)) * 16.5);
    }

    // Northern Imperial Walker Causeway shelf (arcing around z ~ -815, r ~ 450)
    const causewayD = Math.abs(calderaDist - 465) + Math.max(0, z - (CALDERA_Z - 120)) * 0.85;
    const causewayLift = (1 - smoothstep(34, 76, causewayD)) * 15.0;

    // Towering jagged Volcanic Crater Rim (r > 590 m)
    let rimLift = smoothstep(565, 830, calderaDist) * 168;
    // Leave southern canyon breach open around (sullustCenterX(240), +240) & northern escape notch slightly lower
    const southMouthAng = Math.atan2(x - sullustCenterX(260), z - 260);
    if (z > CALDERA_Z && Math.abs(southMouthAng) < 0.55) {
      rimLift *= smoothstep(0.14, 0.52, Math.abs(southMouthAng));
    }
    const northGap = 1 - (1 - smoothstep(130, 290, Math.abs(x))) * smoothstep(-950, -1220, -z < 950 ? -9999 : z);
    void northGap;
    if (z < CALDERA_Z - 480 && Math.abs(x) < 220) {
      // Northern escape pass through the volcanic peaks for Moff Seerdon's Lambda shuttles!
      rimLift *= smoothstep(75, 220, Math.abs(x)) * 0.72 + 0.28;
    }

    const n1 = fbm(x * 0.0052 + 11.3, z * 0.0052 - 4.7, 4);
    const n2 = Math.abs(fbm(x * 0.014 - 3.1, z * 0.014 + 8.4, 4));
    const ridge = Math.pow(1.0 - Math.abs(fbm(x * 0.0078 + 2.3, z * 0.0078 - 6.1, 3)), 2.2) * 108;
    const calderaH =
      7.5 +
      corePlat +
      isletLift +
      causewayLift +
      rimLift * (0.68 + 0.55 * n2) +
      (n1 * 28 + ridge) * smoothstep(515, 760, calderaDist);

    if (inCaldera >= 0.999) return calderaH;
    const canyonH = computeCanyonHeight(x, z, dxCanyon);
    return lerp(canyonH, calderaH, inCaldera);
  }

  return computeCanyonHeight(x, z, dxCanyon);
}

function computeCanyonHeight(x: number, z: number, dx: number): number {
  const adx = Math.abs(dx);
  // Molten lava channel center (adx < 48 -> h = 7.5 below LAVA_Y = 14)
  // Basalt outpost shelves at adx = 65..135 (h ~ 27..36), towering obsidian canyon cliffs at adx > 165 (h ~ 125..215)
  const shelf = smoothstep(42, 74, adx) * 20.5;
  const wall = smoothstep(132, 310, adx) * 146.0;
  const n1 = fbm(x * 0.006 + 5.2, z * 0.006 + 2.1, 4);
  const n2 = Math.abs(fbm(x * 0.019 - 7.4, z * 0.019 + 4.9, 3));
  const crag = (n1 * 24 + n2 * 26) * smoothstep(62, 210, adx);
  return 7.5 + shelf + wall + crag;
}

function enhanceSullustBasaltMaterial(
  mat: THREE.MeshStandardMaterial,
  timeUniform: { value: number },
): THREE.MeshStandardMaterial {
  mat.customProgramCacheKey = () => 'sullust-bf2017-volcanic-basalt-v5-pbr';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPhotoBasalt = getTerrainPhotoUniform('sullust_basalt');
    shader.uniforms.uPhotoBasaltN = getTerrainNormalUniform('sullust_basalt');
    shader.uniforms.uPhotoBasaltR = getTerrainRoughnessUniform('sullust_basalt');
    shader.uniforms.uPhotoRock = getTerrainPhotoUniform('tatooine_sandstone');
    shader.uniforms.uTime = timeUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSlWorldPos;
        varying vec3 vSlWorldNorm;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 slWp = modelMatrix * vec4(transformed, 1.0);
        vSlWorldPos = slWp.xyz;
        vSlWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPhotoBasalt;
        uniform sampler2D uPhotoBasaltN;
        uniform sampler2D uPhotoBasaltR;
        uniform sampler2D uPhotoRock;
        uniform float uTime;
        varying vec3 vSlWorldPos;
        varying vec3 vSlWorldNorm;
        ${SULLUST_GLSL_NOISE}
        vec3 slTriPlanar(sampler2D tex, vec3 wp, vec3 wn, float sc) {
          vec3 w = pow(abs(wn), vec3(4.0));
          w /= max(0.0001, w.x + w.y + w.z);
          vec3 cx = texture2D(tex, wp.zy * sc).rgb;
          vec3 cy = texture2D(tex, wp.xz * sc).rgb;
          vec3 cz = texture2D(tex, wp.xy * sc).rgb;
          return cx * w.x + cy * w.y + cz * w.z;
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 wp = vSlWorldPos;
          vec3 wn = normalize(vSlWorldNorm);
          float h = wp.y;
          float slope = clamp(1.0 - wn.y, 0.0, 1.0);
          float nMacro = slFbm2(wp.xz * 0.012);
          float nStrata = sin((wp.y + slFbm2(wp.xz * 0.018) * 14.0) * 0.58);

          // True tri-planar BF2-2017 volcanic obsidian-basalt strata + sharp layered rock crevices
          vec3 basPhoto = mix(
            slTriPlanar(uPhotoBasalt, wp, wn, 0.042),
            slTriPlanar(uPhotoBasalt, wp * 0.28 + vec3(7.1, -3.4, 5.2), wn, 0.042),
            0.38
          );
          vec3 rockPhoto = slTriPlanar(uPhotoRock, wp, wn, 0.032);
          float rockLum = dot(rockPhoto, vec3(0.3333));

          vec3 obsidian = basPhoto * (0.58 + 0.26 * smoothstep(-0.5, 0.65, nStrata));
          obsidian *= mix(0.84, 1.18, rockLum);
          // Sulfurous ochre-amber mineral crust & matte volcanic ash dusting flat ledges
          float ashMask = (1.0 - smoothstep(0.06, 0.26, slope)) * smoothstep(26.0, 96.0, h);
          float sulfurMask = smoothstep(0.56, 0.86, slFbm2(wp.xz * 0.035 + vec2(3.1, -4.2)))
                           * smoothstep(16.0, 48.0, h) * (1.0 - smoothstep(48.0, 118.0, h));
          obsidian = mix(obsidian, obsidian * 1.38 + vec3(0.018, 0.016, 0.018), ashMask * (0.34 + 0.34 * nMacro));
          obsidian = mix(obsidian, vec3(0.14, 0.105, 0.045) * (0.65 + rockLum * 0.5), sulfurMask * 0.36);

          diffuseColor.rgb = obsidian;
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          // Glossy glassy volcanic obsidian ridges contrasting against matte soot & sulfur ash
          float basaltVar = slFbm2(vSlWorldPos.xz * 0.12 + vec2(vSlWorldPos.y * 0.06));
          float obsidianShelf = smoothstep(0.62, 0.90, basaltVar);
          float rMap = texture2D(uPhotoBasaltR, vSlWorldPos.xz * 0.042).g;
          roughnessFactor = clamp(mix(0.84 - basaltVar * 0.24 - obsidianShelf * 0.20, rMap, 0.55), 0.34, 0.92);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 wp = vSlWorldPos;
          vec3 wn = normalize(vSlWorldNorm);
          float photoH = dot(slTriPlanar(uPhotoBasalt, wp, wn, 0.044), vec3(0.3333));
          float rockH = (slFbm2(wp.xz * 0.062 + vec2(wp.y * 0.042)) - 0.5) * 0.44
                      + sin((wp.y + slFbm2(wp.xz * 0.016) * 12.0) * 0.88) * 0.16
                      + (1.0 - abs(slNoise2(wp.xz * 0.16 - vec2(wp.y * 0.07)) * 2.0 - 1.0)) * 0.16
                      + (photoH - 0.5) * 0.24;
          vec3 surfPos = -vViewPosition;
          vec3 vSigmaX = dFdx(surfPos);
          vec3 vSigmaY = dFdy(surfPos);
          vec3 R1 = cross(vSigmaY, normal);
          vec3 R2 = cross(normal, vSigmaX);
          float fDet = dot(vSigmaX, R1);
          float dHx = clamp(dFdx(rockH), -0.18, 0.18);
          float dHy = clamp(dFdy(rockH), -0.18, 0.18);
          vec3 vGrad = sign(fDet) * (dHx * R1 + dHy * R2);
          normal = normalize(abs(fDet) * normal - vGrad);
          vec2 bnXY = slTriPlanar(uPhotoBasaltN, wp, wn, 0.042).xy * 2.0 - 1.0;
          normal = normalize(normal + (viewMatrix * vec4(vec3(bnXY.x, 0.0, bnXY.y), 0.0)).xyz * 0.36);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // Pulsing incandescent magma cracks along shoreline & cliff fractures + fiery radiant underglow!
          float hSl = vSlWorldPos.y;
          float slopeSl = clamp(1.0 - vSlWorldNorm.y, 0.0, 1.0);
          float pulse = 0.86 + 0.14 * sin(uTime * 1.9 + vSlWorldPos.x * 0.03 + vSlWorldPos.z * 0.03);
          float shoreBand = 1.0 - smoothstep(0.0, 6.2, abs(hSl - ${(LAVA_Y + 0.8).toFixed(1)}));
          float crackWeb = 1.0 - abs(slFbm2(vSlWorldPos.xz * 0.085 + vec2(hSl * 0.04)) * 2.0 - 1.0);
          float magmaCrack = pow(clamp(crackWeb, 0.0, 1.0), 4.2) * (1.0 - smoothstep(${(LAVA_Y + 4.0).toFixed(1)}, ${(LAVA_Y + 34.0).toFixed(1)}, hSl));
          float cliffLavaGlow = (1.0 - smoothstep(${LAVA_Y.toFixed(1)}, ${(LAVA_Y + 36.0).toFixed(1)}, hSl))
                              * smoothstep(0.10, 0.58, slopeSl);
          totalEmissiveRadiance += (vec3(2.45, 0.62, 0.08) * shoreBand * (0.28 + 0.92 * crackWeb)
                                 + vec3(2.80, 0.78, 0.12) * magmaCrack * 1.35
                                 + vec3(0.36, 0.072, 0.014) * cliffLavaGlow) * pulse;
        }`,
      );
  };
  return mat;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _m4 = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);

/**
 * Rogue Squadron 3D - Mission 14: "Raid on Sullust"
 * Complete 4-stage volcanic strike & shuttle-interception mission preceded by an
 * interactive 3D Rebel Alliance Hangar Bay starfighter selection and launch sequence.
 */
export class SullustMission {
  active = false;
  completed = false;
  failed = false;
  private failReason = '';
  stage = 0; // 0: Canyon Radar Outposts, 1: 6 Shield Transmitters, 2: 4 Magma Reactors, 3: Intercept 3 Escaping Shuttles
  kills = 0;
  deaths = 0;
  objectivesDestroyed = 0;
  elapsed = 0;
  combatTime = 0;
  medal: 'BRONZE' | 'SILVER' | 'GOLD' = 'BRONZE';
  playerVariant: ShipVariant = 'starfighter';
  awaitingShipSelect = false;
  private respawnTimer = 0;

  onComplete?: () => void;
  onHangarStateChange?: (open: boolean) => void;
  onCutsceneBannerChange?: (open: boolean, speaker: string, line: string, hint: string) => void;
  onCancelToMenu?: () => void;

  readonly group = new THREE.Group();
  private hangarGroup = new THREE.Group();
  readonly worldGroup = new THREE.Group();
  private built = false;
  private hangarBuilt = false;

  // Hangar & Cinematic Intro/Outro state
  private phase: 'hangar' | 'hangar_launch' | 'intro' | 'combat' | 'outro' = 'hangar';
  private cutsceneT = 0;
  private introVoicePlayed = false;
  private outroBlastAcc = 0;
  private outroJumped = false;
  private hangarIdx = 1; // default 1 = Incom T-65B X-Wing (Rogue Squadron flagship fighter)
  private hangarCamPos = new THREE.Vector3();
  private hangarCamLook = new THREE.Vector3();
  private hangarOrbitYaw = 0;
  private hangarOrbitPitch = 0;
  private hangarBayPositions: THREE.Vector3[] = [];
  private hangarBayModels: THREE.Group[] = [];
  private hangarPadRings: THREE.MeshBasicMaterial[] = [];
  private hangarShieldMat: THREE.ShaderMaterial | null = null;
  private hangarLaunchT = 0;
  private hangarLaunchStart = new THREE.Vector3();
  private ownedFallbackShips: Partial<Record<ShipVariant, Ship>> = {};

  // Sullust world & combat state
  private enemies: SullustEnemy[] = [];
  private wingmen: SullustWingman[] = [];
  private bolts: SullustBolt[] = [];
  private boltGroup = new THREE.Group();
  private shieldDomeMesh: THREE.Mesh | null = null;
  private shieldDomeUniforms: {
    uTime: { value: number };
    uHitT: { value: number };
  } | null = null;
  private lavaUniforms: {
    uTime: { value: number };
    uCameraPos: { value: THREE.Vector3 };
  } | null = null;
  private skyUniforms: { uTime: { value: number } } | null = null;
  private terrainTimeUniform = { value: 0 };
  private heatHazeUniforms: { uTime: { value: number }; uCameraPos: { value: THREE.Vector3 } } | null = null;
  private ashPlumes: { sprite: THREE.Sprite; baseX: number; baseY: number; baseZ: number; riseH: number; spd: number; ph: number; isSteam: boolean }[] = [];
  private warningBeaconMat: THREE.MeshBasicMaterial | null = null;
  private skyDome: THREE.Mesh | null = null;
  private centralSpireIntact: THREE.Group | null = null;
  private centralSpireWreck: THREE.Group | null = null;
  private patrolShips: { group: THREE.Group; cx: number; cy: number; cz: number; rx: number; rz: number; speed: number; phase: number }[] = [];
  private corePos = new THREE.Vector3(0, 38, CALDERA_Z);
  private shieldHitToastCD = 0;
  private lavaBurnCD = 0;
  private emberAcc = 0;
  private savedSceneBeforeRender: THREE.Scene['onBeforeRender'] | null = null;
  private rnd = mulberry32(19981214);

  private readonly enemyBoltGeo = new THREE.CylinderGeometry(0.17, 0.17, 6.2, 5).rotateX(Math.PI / 2);
  private readonly enemyGreenMat = new THREE.MeshBasicMaterial({ color: 0x46ff68 });
  private readonly enemyOrangeMat = new THREE.MeshBasicMaterial({ color: 0xff5424 });
  private readonly allyRedMat = new THREE.MeshBasicMaterial({ color: 0xff4c3c });

  constructor(private game: Game) {
    this.group.name = 'mission-sullust';
    this.group.visible = false;
    this.group.add(this.hangarGroup, this.worldGroup);
    this.worldGroup.add(this.boltGroup);
    this.game.scene.add(this.group);
  }

  get inHangar(): boolean {
    return this.active && this.phase === 'hangar';
  }

  get isLaunchingFromHangar(): boolean {
    return this.active && (this.phase === 'hangar_launch' || this.phase === 'intro' || this.phase === 'outro');
  }

  getSelectedHangarIndex(): number {
    return this.hangarIdx;
  }

  getSelectedHangarShip(): HangarBayShipSpec {
    return SULLUST_HANGAR_SHIPS[this.hangarIdx] ?? SULLUST_HANGAR_SHIPS[0];
  }

  selectHangarDelta(delta: number): HangarBayShipSpec {
    const n = SULLUST_HANGAR_SHIPS.length;
    this.hangarIdx = ((this.hangarIdx + delta) % n + n) % n;
    this.hangarOrbitYaw = 0;
    this.hangarOrbitPitch = 0;
    this.playerVariant = SULLUST_HANGAR_SHIPS[this.hangarIdx].variant;
    this.syncHangarPadHighlights();
    return this.getSelectedHangarShip();
  }

  selectHangarIndex(idx: number): HangarBayShipSpec {
    const n = SULLUST_HANGAR_SHIPS.length;
    this.hangarIdx = ((idx % n) + n) % n;
    this.hangarOrbitYaw = 0;
    this.hangarOrbitPitch = 0;
    this.playerVariant = SULLUST_HANGAR_SHIPS[this.hangarIdx].variant;
    this.syncHangarPadHighlights();
    return this.getSelectedHangarShip();
  }

  cancelHangarToMenu(): void {
    if (!this.inHangar) return;
    this.onHangarStateChange?.(false);
    this.onCancelToMenu?.();
  }

  confirmHangarLaunch(): void {
    if (!this.inHangar) return;
    const chosen = this.getSelectedHangarShip();
    this.playerVariant = chosen.variant;
    this.phase = 'hangar_launch';
    this.hangarLaunchT = 0;
    this.onHangarStateChange?.(false);

    // Hide the static display model on the chosen pad and mount the live playable starfighter right in its place!
    if (this.hangarBayModels[this.hangarIdx]) {
      this.hangarBayModels[this.hangarIdx].visible = false;
    }
    const padPos = this.hangarBayPositions[this.hangarIdx] ?? HANGAR_ORIGIN;
    this.hangarLaunchStart.set(padPos.x, HANGAR_ORIGIN.y + chosen.padY, padPos.z);

    const ship = this.getShipForVariant(this.playerVariant);
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === ship;
    }
    this.game.activeShip = ship;
    ship.occupied = true;
    ship.placeFlying(
      this.hangarLaunchStart.x,
      this.hangarLaunchStart.y + 0.6,
      this.hangarLaunchStart.z,
      Math.PI,
      48,
    );
    ship.foldWingsForHangar();
    ship.throttle = 0.96;
    this.applyAtmosphere();

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(ship.pos);

    this.game.input.rumble(220, 0.35, 0.55);
    const curVoice = this.game.audio.getActiveVoiceKey();
    if (!this.game.audio.isVoiceSpeaking() || curVoice === 'hangar_pa_welcome') {
      this.game.audio.playVoice('hangar_pa_launch');
    }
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

  requestPlayerShipSwitch(): boolean {
    if (!this.active || this.completed || this.failed) return false;
    // Return right to the 3D Rebel Hangar Bay to choose a fresh craft!
    this.enterHangarPhase();
    return true;
  }

  deployRespawnShip(variant: ShipVariant): void {
    if (!this.active) return;
    this.playerVariant = variant;
    this.awaitingShipSelect = false;
    this.respawnTimer = 0;
    this.phase = 'combat';
    this.hangarGroup.visible = false;
    this.worldGroup.visible = true;

    const ship = this.getShipForVariant(variant);
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === ship;
    }

    const anchorZ =
      this.stage === 0 ? 1520 :
      this.stage === 1 ? 190 :
      this.stage === 2 ? 95 : -240;
    const rx = sullustCenterX(anchorZ);
    const ry = Math.max(LAVA_Y + 78, sullustHeightAt(rx, anchorZ) + 74);

    this.game.activeShip = ship;
    ship.occupied = true;
    ship.placeFlying(rx, ry, anchorZ, Math.PI, 102);

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(ship.pos);

    this.game.cam.resetUp();
    this.game.cinematic?.setEnvPreset('sullust');
    this.game.hyperspace?.trigger(1.02, 0.72);
  }

  ensurePendingEnvAttached(): void {
    if (!this.built || this.worldGroup.userData.envPhotoAttached) return;
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;
    const check = cloneEnvKit('desert_rocks', 'sullust_basalt', mob);
    if (!check) return;
    this.worldGroup.userData.envPhotoAttached = true;

    const grp = new THREE.Group();
    grp.name = 'sullust-env-photogrammetry';
    const rnd = mulberry32(77319);
    let firstUsed = false;
    for (let i = 0; i < 20; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const x = side * (360 + rnd() * 580);
      const z = -1200 + (i / 19) * 2600 + (rnd() - 0.5) * 140;
      const y = sullustHeightAt(x, z);
      if (y < LAVA_Y + 3.0) continue;
      const prop = firstUsed ? cloneEnvKit('desert_rocks', 'sullust_basalt', mob) : check;
      firstUsed = true;
      if (!prop) continue;
      const sc = 0.85 + rnd() * 1.1;
      prop.scale.setScalar(sc);
      prop.position.set(x, y - 1.4 * sc, z);
      prop.rotation.y = rnd() * Math.PI * 2;
      grp.add(prop);

      if (i % 5 === 0) {
        const ruin = cloneEnvKit('geonosis_temple', 'sullust_basalt', mob);
        if (ruin) {
          ruin.scale.setScalar(0.8 + rnd() * 0.4);
          ruin.position.set(x + side * 75, sullustHeightAt(x + side * 75, z) - 2.0, z + 40);
          ruin.rotation.y = rnd() * Math.PI * 2;
          grp.add(ruin);
        }
      }
    }
    this.worldGroup.add(grp);
  }

  enter(skipHangar = false, initialVariant: ShipVariant = 'ywing'): void {
    if (this.game.order66?.active) this.game.order66.exit();
    if (this.game.assault?.active) this.game.assault.exit();
    if (this.game.nonnah?.active) this.game.nonnah.exit();
    if (this.game.corellia?.active) this.game.corellia.exit();
    if (this.game.kile2?.active) this.game.kile2.exit();
    if (this.game.podrace?.active) this.game.podrace.exit();

    void preloadFotgForMap('sullust', this.game.isMobileGraphics);
    void preloadEnvKitsForMap('sullust', this.game.isMobileGraphics).then(() => {
      if (this.active) this.ensurePendingEnvAttached();
    });

    if (!this.hangarBuilt) {
      this.buildRebelHangar();
      this.hangarBuilt = true;
    }
    if (!this.built) {
      this.buildSullustWorld();
      this.built = true;
    }
    this.ensurePendingEnvAttached();

    if (!this.savedSceneBeforeRender) {
      this.savedSceneBeforeRender = this.game.scene.onBeforeRender;
      const prev = this.savedSceneBeforeRender;
      const sceneRef = this.game.scene;
      sceneRef.onBeforeRender = (...args: Parameters<THREE.Scene['onBeforeRender']>) => {
        if (prev) prev.apply(sceneRef, args);
        if (this.active) this.applyAtmosphere();
      };
    }

    const initIdx = SULLUST_HANGAR_SHIPS.findIndex((s) => s.variant === initialVariant);
    if (initIdx >= 0) this.hangarIdx = initIdx;
    this.playerVariant = SULLUST_HANGAR_SHIPS[this.hangarIdx].variant;

    this.active = true;
    this.completed = false;
    this.failed = false;
    this.failReason = '';
    this.stage = 0;
    this.kills = 0;
    this.deaths = 0;
    this.objectivesDestroyed = 0;
    this.elapsed = 0;
    this.combatTime = 0;
    this.medal = 'BRONZE';
    this.cutsceneT = 0;
    this.introVoicePlayed = false;
    this.outroJumped = false;
    this.onCutsceneBannerChange?.(false, '', '', '');
    this.respawnTimer = 0;
    this.awaitingShipSelect = false;
    this.shieldHitToastCD = 0;
    this.lavaBurnCD = 0;
    this.group.visible = true;

    this.game.setIslandVisible(false);
    this.game.space.group.visible = false;
    this.game.phys.suppressIsland = true;
    this.game.phys.floorOverride = (x, z) =>
      this.phase !== 'hangar' && this.phase !== 'hangar_launch'
        ? Math.max(LAVA_Y - 1.5, sullustHeightAt(x, z))
        : HANGAR_ORIGIN.y - 2;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];

    for (const c of this.game.cars) c.group.visible = false;
    for (const h of this.game.hovers) h.group.visible = false;
    for (const f of this.game.enemies.fighters) f.group.visible = false;

    this.clearBolts();
    this.resetMissionEntities();

    if (skipHangar) {
      this.beginCombatOnSullust(this.playerVariant, true);
    } else {
      this.enterHangarPhase();
    }
  }

  private enterHangarPhase(): void {
    this.phase = 'hangar';
    this.hangarLaunchT = 0;
    this.hangarOrbitYaw = 0;
    this.hangarOrbitPitch = 0;
    this.hangarGroup.visible = true;
    this.worldGroup.visible = false;
    for (let i = 0; i < this.hangarBayModels.length; i++) {
      this.hangarBayModels[i].visible = true;
    }
    this.syncHangarPadHighlights();

    // Dismount player while browsing starfighters inside the 3D Rebel Hangar
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = false;
    }
    this.game.activeShip = null;
    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'foot';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(HANGAR_ORIGIN);

    // Snap camera immediately to the selected bay so frame 0 has zero jump
    this.computeDesiredHangarCamera(_v1, _v2);
    this.hangarCamPos.copy(_v1);
    this.hangarCamLook.copy(_v2);
    this.game.camera.fov = 52;
    this.game.camera.near = 0.1;
    this.game.camera.updateProjectionMatrix();
    this.game.camera.position.copy(this.hangarCamPos);
    this.game.camera.lookAt(this.hangarCamLook);
    this.game.cinematic?.setEnvPreset('hangar');
    this.applyAtmosphere();

    this.onHangarStateChange?.(true);
    if (!this.game.audio.isVoiceSpeaking()) {
      this.game.audio.playVoice('hangar_pa_welcome');
    }
  }

  private syncWingmanFoils(wm: SullustWingman, want: number, dt: number): void {
    if (wm.foilPivots.length === 0) return;
    wm.sfoilOpen = dt > 0 ? damp(wm.sfoilOpen, want, 5.2, dt) : want;
    if (Math.abs(wm.sfoilOpen - want) < 0.001) wm.sfoilOpen = want;
    for (let i = 0; i < wm.foilPivots.length; i++) {
      const fp = wm.foilPivots[i];
      const ax = fp.axis ?? 'z';
      fp.group.rotation[ax] = lerp(fp.closedAngle, fp.openAngle, wm.sfoilOpen);
    }
  }

  private beginCombatOnSullust(variant: ShipVariant, playHyperspace: boolean): void {
    this.phase = 'intro';
    this.cutsceneT = 0;
    this.introVoicePlayed = false;
    this.hangarGroup.visible = false;
    this.worldGroup.visible = true;
    this.onHangarStateChange?.(false);

    const ship = this.getShipForVariant(variant);
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === ship;
    }
    const startX = sullustCenterX(START_Z);
    const startY = Math.max(LAVA_Y + 86, sullustHeightAt(startX, START_Z) + 74);

    this.game.activeShip = ship;
    ship.occupied = true;
    ship.placeFlying(startX, startY, START_Z, Math.PI, 104);

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(ship.pos);

    for (const wm of this.wingmen) {
      if (wm.group.parent !== this.worldGroup) this.worldGroup.add(wm.group);
      wm.pos.copy(ship.pos).add(wm.offset);
      wm.group.position.copy(wm.pos);
      wm.group.visible = true;
      this.syncWingmanFoils(wm, playHyperspace ? 0 : 1, 0);
    }

    this.game.cinematic?.setEnvPreset('sullust');
    this.applyAtmosphere();
    this.game.cam.resetUp();
    this.game.camera.position.set(startX, startY + 6, START_Z + 20);
    this.game.camera.lookAt(startX, startY - 3, START_Z - 60);
    if (playHyperspace) {
      this.game.hyperspace?.trigger(1.05, 0.75);
    }
  }

  exit(): void {
    if (!this.active) return;
    this.active = false;
    this.completed = false;
    this.failed = false;
    this.awaitingShipSelect = false;
    this.respawnTimer = 0;
    this.onHangarStateChange?.(false);
    this.onCutsceneBannerChange?.(false, '', '', '');
    this.game.audio.stopAckbarVoice();
    this.group.visible = false;
    for (const wm of this.wingmen) {
      if (wm.group.parent !== this.worldGroup) this.worldGroup.add(wm.group);
    }
    this.clearBolts();
    this.game.hyperspace?.cancel();

    if (this.savedSceneBeforeRender) {
      this.game.scene.onBeforeRender = this.savedSceneBeforeRender;
      this.savedSceneBeforeRender = null;
    }

    this.game.phys.suppressIsland = false;
    this.game.phys.floorOverride = null;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    this.game.setIslandVisible(true);
    this.game.space.group.visible = true;
    for (const f of this.game.enemies.fighters) f.group.visible = f.alive;
  }

  private applyAtmosphere(): void {
    const scene = this.game.scene;
    if (this.phase === 'hangar' || this.phase === 'hangar_launch') {
      // Crisp Rebel Flagship Hangar & Orbital Launch lighting (low fog on launch so Sullust globe & fleet shine clearly!)
      if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0x03050a);
      else scene.background.setHex(0x03050a);
      const launchFog = this.phase === 'hangar_launch' ? 0.00008 : 0.00045;
      this.game.setSceneFog(0x050912, launchFog);
      if (this.game.world?.sun) {
        const sun = this.game.world.sun;
        sun.color.setHex(0xfff6ea);
        sun.intensity = 2.65;
        const padPos = this.hangarBayPositions[this.hangarIdx] ?? HANGAR_ORIGIN;
        sun.target.position.copy(padPos);
        // 3/4 overhead-side studio key angle so beveled metallic hull plates & rivets gleam with specular contrast
        sun.position.set(padPos.x + 26, padPos.y + 27, padPos.z + 16);
        sun.target.updateMatrixWorld();
        sun.updateMatrixWorld();
      }
      if (this.game.world?.hemi) {
        this.game.world.hemi.color.setHex(0xc8e4ff);
        this.game.world.hemi.groundColor.setHex(0x3a465c);
        this.game.world.hemi.intensity = 1.48;
      }
      return;
    }

    // Battlefront II (2017) Sullust Sulfur-Amber & Indigo Dusk Sky, Rim Sun & Incandescent Magma Underglow (zero dynamic lights)
    if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0x160c14);
    else scene.background.setHex(0x160c14);
    const dens = this.game.isMobileGraphics ? 0.00036 : 0.00030;
    this.game.setSceneFog(0x28130d, dens);
    if (this.game.world?.sun) {
      const sun = this.game.world.sun;
      sun.color.setHex(0xffd2a4);
      sun.intensity = this.game.isQualityGraphics ? 2.85 : 2.45;
      const fp = this.game.activeShip?.pos ?? this.game.camera.position;
      sun.target.position.set(Math.round(fp.x), Math.round(fp.y), Math.round(fp.z));
      sun.position.set(sun.target.position.x - 240, sun.target.position.y + 340, sun.target.position.z - 310);
      sun.target.updateMatrixWorld();
      sun.updateMatrixWorld();
    }
    if (this.game.world?.hemi) {
      this.game.world.hemi.color.setHex(0x525e8c);
      this.game.world.hemi.groundColor.setHex(0x541d0c);
      this.game.world.hemi.intensity = this.game.isQualityGraphics ? 0.96 : 1.22;
    }
  }

  // ============================================================================
  // 1. 3D Rebel Alliance Hangar Bay Builder (Rogue Squadron 3D Ship Selection)
  // ============================================================================

  private buildRebelHangar(): void {
    const hg = this.hangarGroup;
    const ox = HANGAR_ORIGIN.x;
    const oy = HANGAR_ORIGIN.y;
    const oz = HANGAR_ORIGIN.z;

    const staticArch = new THREE.Group();
    const stripCyanMat = new THREE.MeshBasicMaterial({ color: 0x62e8ff });
    const stripAmberMat = new THREE.MeshBasicMaterial({ color: 0xffb248 });

    // Subtle flush deck approach LEDs leading out toward the Open-Galaxy Rebel Hangar Magnetic Portal
    for (let gz = -36; gz <= 26; gz += 6.5) {
      for (const gx of [-78, -39, 0, 39, 78]) {
        const dot = new THREE.Mesh(
          new THREE.BoxGeometry(0.85, 0.04, 0.28),
          gz < -22 ? stripAmberMat : stripCyanMat,
        );
        dot.position.set(ox + gx, oy + 0.025, oz + gz);
        staticArch.add(dot);
      }
    }

    // Build 7 Starfighter Hangar Bays parked flush on the Open-Galaxy Rebel Carrier deck
    const beamTex = this.makeSpotlightConeTex();
    const beamMat = new THREE.MeshBasicMaterial({
      map: beamTex,
      color: 0xaadfff,
      transparent: true,
      opacity: 0.11,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const baySpecsForProps: { pos: THREE.Vector3; padRadius: number }[] = [];

    for (let i = 0; i < SULLUST_HANGAR_SHIPS.length; i++) {
      const sp = SULLUST_HANGAR_SHIPS[i];
      const padR = sp.padRadius ?? 7.6;
      const bx = ox + (sp.bayOffX ?? (i - 3) * 22.0);
      const bz = oz + 8.0 + Math.abs(i - 3) * 1.8;
      const bayPos = new THREE.Vector3(bx, oy, bz);
      this.hangarBayPositions.push(bayPos);
      baySpecsForProps.push({ pos: bayPos, padRadius: padR });

      // Flush glowing bay selection ring over the textured Open-Galaxy Rebel Hangar steel deck plates
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x56d8ff,
        transparent: true,
        opacity: 0.35,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(padR - 0.72, padR - 0.28, 40).rotateX(-Math.PI / 2), ringMat);
      ring.position.set(bx, oy + 0.045, bz);
      hg.add(ring);
      this.hangarPadRings.push(ringMat);

      // Overhead soft spotlight cone
      const cone = new THREE.Mesh(new THREE.ConeGeometry(Math.max(8.2, padR * 1.05), 26.5, 18, 1, true), beamMat);
      cone.position.set(bx, oy + 14.0, bz);
      hg.add(cone);

      // Parked 3D Rebel Starfighter at true 1:1 canon scale with folded foils & vertex-accurate deck contact!
      const built = buildFotgFighterMesh(sp.variant) ?? buildRogueLiteFighterMesh(sp.variant);
      const shipWrap = new THREE.Group();
      built.model.scale.setScalar(sp.padScale);
      if (built.foilPivots) {
        for (const fp of built.foilPivots) {
          const ax = fp.axis ?? 'z';
          fp.group.rotation[ax] = fp.closedAngle;
        }
      }
      if (sp.variant === 'bwing') {
        built.model.rotation.z = Math.PI * 0.5;
      }
      built.model.traverse((c) => {
        if (c.name === 'gear') c.visible = true;
      });
      for (const pl of built.plumes) pl.visible = false;
      for (const mf of built.muzzleFlashes) mf.visible = false;
      const bounds = computeParkedShipBounds(built.model);
      if (sp.variant === 'bwing') {
        built.model.position.x = -bounds.center.x;
      }
      sp.padY = 0.03 - bounds.minY;
      sp.lookHeight = 0.03 + Math.max(0.95, bounds.size.y * 0.48);
      shipWrap.add(built.model);
      shipWrap.position.set(bx, oy + sp.padY, bz);
      shipWrap.rotation.y = Math.PI;
      hg.add(shipWrap);
      this.hangarBayModels.push(shipWrap);
    }

    this.mergeGroupByMaterial(staticArch);
    hg.add(staticArch);

    // Mount authentic Open-Galaxy 3D Rebel Hangar Architecture, Yellow Boarding Ladders, Gantries, Containers & Droids!
    populateOpenGalaxyHangarScene(hg, {
      style: 'rebel',
      origin: HANGAR_ORIGIN,
      bays: baySpecsForProps,
    });

    // Hangar illumination uses permanent scene directional/hemisphere lights + HDR hangar IBL (zero dynamic PointLights!)

    // Glowing Cyan Magnetic Containment Field Hangar Mouth aligned to Open-Galaxy Rebel Hangar portal
    this.hangarShieldMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPulse: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uPulse;
        varying vec2 vUv;
        void main() {
          vec2 edge = min(vUv, 1.0 - vUv);
          float border = 1.0 - smoothstep(0.0, 0.08, min(edge.x, edge.y * 0.55));
          float scan = sin(vUv.y * 85.0 - uTime * 3.2) * 0.5 + 0.5;
          float ripple = sin(length(vUv - vec2(0.5)) * 34.0 - uTime * 6.0) * 0.5 + 0.5;
          float alpha = 0.06 + border * 0.42 + scan * 0.035 + uPulse * (0.30 + ripple * 0.24);
          vec3 col = mix(vec3(0.18, 0.76, 1.0), vec3(0.82, 0.97, 1.0), border * 0.65 + uPulse * 0.5);
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.82));
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const shieldAperture = new THREE.Mesh(new THREE.PlaneGeometry(186, 25.2), this.hangarShieldMat);
    shieldAperture.position.set(ox, oy + 12.8, HANGAR_SHIELD_Z - 3.5);
    hg.add(shieldAperture);

    // 360-degree Deep-Space Orbital Starfield Skybox + Colossal 3D Volcanic Planet Sullust outside the Hangar Bay Door!
    const spaceDomeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vDir;
        ${SULLUST_GLSL_NOISE}
        void main() {
          vec3 d = normalize(vDir);
          vec2 uvA = vec2(atan(d.z, d.x) * 95.0, d.y * 190.0);
          vec2 cell = floor(uvA);
          vec2 f = fract(uvA) - 0.5;
          float rnd = slHash2(cell);
          float star = smoothstep(0.986, 0.999, rnd) * smoothstep(0.38, 0.04, length(f));
          float neb = slFbm2(d.xy * 3.4 + vec2(d.z * 1.8, 2.1));
          vec3 base = vec3(0.008, 0.012, 0.024) + vec3(0.045, 0.018, 0.014) * smoothstep(0.42, 0.85, neb);
          vec3 starCol = mix(vec3(0.75, 0.86, 1.0), vec3(1.0, 0.88, 0.74), slHash2(cell + 19.3));
          gl_FragColor = vec4(base + starCol * star * 1.35, 1.0);
        }
      `,
    });
    const spaceDome = new THREE.Mesh(new THREE.SphereGeometry(2200, 40, 28), spaceDomeMat);
    spaceDome.position.set(ox, oy, HANGAR_SHIELD_Z - 460);
    hg.add(spaceDome);

    const sullustPlanetMat = new THREE.ShaderMaterial({
      fog: false,
      vertexShader: `
        varying vec3 vObjNorm;
        varying vec3 vWorldNorm;
        varying vec3 vWorldPos;
        void main() {
          vObjNorm = normalize(position);
          vWorldNorm = normalize(mat3(modelMatrix) * normal);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec3 vObjNorm;
        varying vec3 vWorldNorm;
        varying vec3 vWorldPos;
        ${SULLUST_GLSL_NOISE}
        void main() {
          vec3 N = normalize(vWorldNorm);
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(vec3(-0.58, 0.46, 0.67));
          vec3 p = normalize(vObjNorm);
          vec2 sph = vec2(atan(p.z, p.x) * 2.2, p.y * 3.6);

          float crust = slFbm2(sph * 2.8 + vec2(1.4, -2.1));
          float detail = slFbm2(sph * 8.5 + crust * 1.4);
          float riftA = 1.0 - abs(slFbm2(sph * 5.2 + vec2(3.1, 0.8)) * 2.0 - 1.0);
          float riftB = 1.0 - abs(slNoise2(sph * 14.5 + riftA * 2.1) * 2.0 - 1.0);
          float riftWeb = pow(clamp(riftA, 0.0, 1.0), 3.0) * (0.52 + 0.48 * pow(clamp(riftB, 0.0, 1.0), 2.0));
          float lavaCore = smoothstep(0.56, 0.90, riftWeb);
          float lavaGlow = smoothstep(0.34, 0.72, riftWeb);

          vec3 basaltDark = vec3(0.022, 0.021, 0.026);
          vec3 basaltMid  = vec3(0.095, 0.086, 0.084);
          vec3 ashSulfur  = vec3(0.18, 0.145, 0.115);
          vec3 rock = mix(basaltDark, basaltMid, smoothstep(0.24, 0.76, crust));
          rock = mix(rock, ashSulfur, smoothstep(0.56, 0.88, detail) * 0.45);

          float clouds = slFbm2(vec2(sph.x * 2.4 + detail * 0.55, sph.y * 3.8));
          float cloudMask = smoothstep(0.46, 0.78, clouds);

          float ndl = dot(N, L);
          float lit = smoothstep(-0.14, 0.75, ndl);
          vec3 surf = rock * (0.04 + 0.96 * lit);
          vec3 ashCloudCol = mix(vec3(0.055, 0.036, 0.032), vec3(0.32, 0.28, 0.26), lit);
          surf = mix(surf, ashCloudCol, cloudMask * 0.68);

          // Razor-sharp branching volcanic magma rivers & ember glow lacing Sullust's dark basalt crust!
          surf += vec3(0.58, 0.11, 0.015) * lavaGlow * (0.85 - cloudMask * 0.55);
          surf += vec3(1.45, 0.62, 0.12) * lavaCore * (1.15 - cloudMask * 0.45);

          float rim = pow(1.0 - max(0.0, dot(N, V)), 3.2);
          vec3 atmoCol = mix(vec3(0.72, 0.20, 0.06), vec3(1.0, 0.54, 0.22), clamp(ndl * 0.5 + 0.5, 0.0, 1.0));
          surf += atmoCol * rim * (0.28 + 0.58 * clamp(ndl + 0.35, 0.0, 1.0));

          gl_FragColor = vec4(surf, 1.0);
        }
      `,
    });
    const sullustGlobe = new THREE.Mesh(new THREE.SphereGeometry(510, 64, 48), sullustPlanetMat);
    sullustGlobe.position.set(ox + 28, oy - 165, HANGAR_SHIELD_Z - 780);
    hg.add(sullustGlobe);

    const sullustLimbMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vWorldNorm;
        varying vec3 vWorldPos;
        void main() {
          vWorldNorm = normalize(mat3(modelMatrix) * normal);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec3 vWorldNorm;
        varying vec3 vWorldPos;
        void main() {
          vec3 N = normalize(vWorldNorm);
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(vec3(-0.58, 0.46, 0.67));
          float mu = clamp(dot(-N, V), 0.0, 1.0);
          float rim = pow(smoothstep(0.0, 0.32, mu), 1.8) * exp(-max(0.0, mu - 0.28) * 7.5);
          float sunSide = smoothstep(-0.35, 0.65, dot(-N, L));
          vec3 col = mix(vec3(0.68, 0.16, 0.04), vec3(1.0, 0.52, 0.18), sunSide);
          gl_FragColor = vec4(col, rim * (0.18 + 0.52 * sunSide));
        }
      `,
    });
    const sullustLimb = new THREE.Mesh(new THREE.SphereGeometry(536, 48, 36), sullustLimbMat);
    sullustLimb.position.copy(sullustGlobe.position);
    hg.add(sullustLimb);

    const starCount = 520;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      starPos[i * 3] = ox + (this.rnd() - 0.5) * 1400;
      starPos[i * 3 + 1] = oy - 220 + this.rnd() * 620;
      starPos[i * 3 + 2] = HANGAR_SHIELD_Z - 160 - this.rnd() * 980;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ color: 0xd8ecff, size: 1.8, sizeAttenuation: true, fog: false }),
    );
    hg.add(stars);

    const neb = cloneFotgModel('nebulonb');
    if (neb) {
      neb.scale.setScalar(0.55);
      neb.position.set(ox - 138, oy + 26, HANGAR_SHIELD_Z - 340);
      neb.rotation.y = 0.62;
      hg.add(neb);
    }
    const cr90 = cloneFotgModel('cr90');
    if (cr90) {
      cr90.scale.setScalar(0.52);
      cr90.position.set(ox + 115, oy + 12, HANGAR_SHIELD_Z - 235);
      cr90.rotation.y = -0.48;
      hg.add(cr90);
    }

    // Selected bay emphasis uses glowing pad ring + additive overhead beam cone (constant scene light count!)
  }

  private makeSpotlightConeTex(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, 'rgba(220, 245, 255, 0.95)');
    g.addColorStop(0.55, 'rgba(130, 210, 255, 0.35)');
    g.addColorStop(1, 'rgba(60, 160, 255, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 16, 128);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private syncHangarPadHighlights(): void {
    for (let i = 0; i < this.hangarPadRings.length; i++) {
      const active = i === this.hangarIdx;
      this.hangarPadRings[i].color.setHex(active ? 0xffb84d : 0x3ea8d8);
      this.hangarPadRings[i].opacity = active ? 0.92 : 0.24;
    }
  }

  private computeDesiredHangarCamera(outPos: THREE.Vector3, outLook: THREE.Vector3): void {
    const sp = this.getSelectedHangarShip();
    const bayPos = this.hangarBayPositions[this.hangarIdx] ?? HANGAR_ORIGIN;
    const baseAng = -0.56 + this.hangarOrbitYaw + Math.sin(this.elapsed * 0.45) * 0.06;
    const elev = sp.camHeight + this.hangarOrbitPitch * 2.2;
    // Camera stands toward the hangar doorway (-Z) looking slightly back (+Z) across the selected ship & adjacent Rebel bays!
    outPos.set(
      bayPos.x + Math.sin(baseAng) * sp.camDist,
      HANGAR_ORIGIN.y + clamp(elev, 1.4, 15.0),
      bayPos.z - Math.cos(baseAng) * sp.camDist,
    );
    outLook.set(bayPos.x, HANGAR_ORIGIN.y + (sp.lookHeight ?? sp.padY + 0.35), bayPos.z + 0.25);
  }

  // ============================================================================
  // 2. Sullust Volcanic World & Imperial Geothermal Facility Builder
  // ============================================================================

  private buildSullustWorld(): void {
    const wg = this.worldGroup;
    const isMob = this.game.isMobileGraphics;

    // 1. Battlefront II (2017) Sulfur-Amber & Indigo Dusk Volcanic Sky Dome with Swirling Ash Cloud Decks
    this.skyUniforms = { uTime: { value: 0 } };
    const skyGeo = new THREE.SphereGeometry(6800, 40, 26);
    const skyMat = new THREE.ShaderMaterial({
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
        ${SULLUST_GLSL_NOISE}
        void main() {
          vec3 d = normalize(vDir);
          float y = clamp(d.y, -0.2, 1.0);
          // Battlefront II (2017) Sullust palette: deep indigo dusk zenith, sulfurous amber haze, fiery magma cloud under-scatter
          vec3 indigoZenith = vec3(0.018, 0.022, 0.062);
          vec3 duskMid      = vec3(0.088, 0.048, 0.072);
          vec3 sulfurAmber  = vec3(0.36, 0.135, 0.036);
          vec3 lavaHoriz    = vec3(0.42, 0.11, 0.024);

          vec2 cUv = d.xz / max(0.15, y + 0.22);
          vec2 drift = vec2(uTime * 0.008, -uTime * 0.005);
          float clouds = slFbm2(cUv * 2.0 + drift);
          float detail = slFbm2(cUv * 5.2 + vec2(clouds * 1.45, -1.1) - drift * 1.4);

          vec3 col = mix(lavaHoriz, sulfurAmber, smoothstep(-0.04, 0.12, y));
          col = mix(col, duskMid, smoothstep(0.08, 0.34, y));
          col = mix(col, indigoZenith, smoothstep(0.28, 0.84, y));

          // Swirling dark volcanic ash clouds lit from beneath by caldera lava & rim-lit by low amber sun
          float cloudMask = smoothstep(0.38, 0.82, clouds * 0.62 + detail * 0.38);
          float underLit = cloudMask * (1.0 - smoothstep(0.0, 0.46, abs(y - 0.07)));
          col = mix(col, vec3(0.032, 0.020, 0.028), cloudMask * smoothstep(0.10, 0.55, y) * 0.55);
          col += vec3(0.42, 0.125, 0.022) * underLit;

          // Low sulfurous-amber solar dusk break on the western caldera horizon
          vec3 sunDir = normalize(vec3(-0.56, 0.20, -0.80));
          float mu = max(dot(d, sunDir), 0.0);
          col += vec3(0.95, 0.54, 0.18) * (pow(mu, 6.0) * 0.22 + pow(mu, 36.0) * 0.44);

          // Pale indigo-cyan upper stratosphere twilight rift
          float highBreak = smoothstep(0.60, 0.90, clouds) * smoothstep(0.22, 0.62, y) * (1.0 - smoothstep(0.62, 0.96, y));
          col += vec3(0.065, 0.092, 0.165) * highBreak;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.skyDome.frustumCulled = false;
    wg.add(this.skyDome);

    // 2. Obsidian Basalt Volcanic Canyon & Caldera Terrain Mesh (3200 m x 4400 m)
    const segX = isMob ? 112 : 176;
    const segZ = isMob ? 148 : 228;
    const terrGeo = new THREE.PlaneGeometry(3200, 4400, segX, segZ);
    terrGeo.rotateX(-Math.PI / 2);
    terrGeo.translate(0, 0, -200);
    const posAttr = terrGeo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vz = posAttr.getZ(i);
      const vh = sullustHeightAt(vx, vz);
      posAttr.setY(i, vh);
      const shore = 1 - smoothstep(0, 8, Math.abs(vh - LAVA_Y));
      colors[i * 3] = lerp(0.12, 0.85, shore);
      colors[i * 3 + 1] = lerp(0.11, 0.26, shore);
      colors[i * 3 + 2] = lerp(0.12, 0.06, shore);
    }
    terrGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    terrGeo.computeVertexNormals();

    const terrMat = isMob
      ? new THREE.MeshLambertMaterial({ vertexColors: true })
      : enhanceSullustBasaltMaterial(
          new THREE.MeshStandardMaterial({
            color: 0x1c1a1c,
            roughness: 0.84,
            metalness: 0.14,
          }),
          this.terrainTimeUniform,
        );
    const terrMesh = new THREE.Mesh(terrGeo, terrMat);
    terrMesh.receiveShadow = !isMob;
    wg.add(terrMesh);

    // 3. Animated Incandescent Molten Lava River & Caldera Lake Plane + Thermal Heat-Haze Layer
    this.lavaUniforms = {
      uTime: { value: 0 },
      uCameraPos: { value: new THREE.Vector3() },
    };
    const lavaMat = new THREE.ShaderMaterial({
      uniforms: this.lavaUniforms,
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uCameraPos;
        varying vec3 vWorldPos;
        ${SULLUST_GLSL_NOISE}
        void main() {
          vec2 flowUv = vWorldPos.xz * 0.019 + vec2(0.0, uTime * 0.095);
          float crust = slFbm2(flowUv);
          float fissures = slFbm2(vWorldPos.xz * 0.058 - vec2(uTime * 0.045, uTime * 0.125) + crust * 0.55);
          float veins = 1.0 - abs(slFbm2(vWorldPos.xz * 0.038 + vec2(4.2 + uTime * 0.02, -1.7)) * 2.0 - 1.0);
          float magma = smoothstep(0.46, 0.80, (1.0 - crust) * 0.50 + fissures * 0.44 + pow(veins, 2.2) * 0.40);

          vec3 darkCrust  = vec3(0.045, 0.020, 0.016);
          vec3 emberCrust = vec3(0.30, 0.068, 0.016);
          vec3 orangeLava = vec3(1.72, 0.42, 0.045);
          vec3 whiteHot   = vec3(2.65, 1.48, 0.34);

          vec3 col = mix(darkCrust, emberCrust, smoothstep(0.04, 0.34, magma));
          col = mix(col, orangeLava, smoothstep(0.28, 0.72, magma));
          col = mix(col, whiteHot, smoothstep(0.74, 0.96, magma));

          // Distance atmospheric sulfur-dusk blend
          float d = length(vWorldPos - uCameraPos);
          float fogF = 1.0 - exp(-pow(d * 0.00034, 2.0));
          col = mix(col, vec3(0.18, 0.082, 0.056), clamp(fogF, 0.0, 0.92));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const lavaMesh = new THREE.Mesh(new THREE.PlaneGeometry(3200, 4400).rotateX(-Math.PI / 2), lavaMat);
    lavaMesh.position.set(0, LAVA_Y, -200);

    // Thermal heat-haze distortion glow layer skimming above the molten lava rivers and caldera floor
    this.heatHazeUniforms = {
      uTime: { value: 0 },
      uCameraPos: { value: new THREE.Vector3() },
    };
    const heatHazeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
      uniforms: this.heatHazeUniforms,
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uCameraPos;
        varying vec3 vWorldPos;
        ${SULLUST_GLSL_NOISE}
        void main() {
          vec2 uv = vWorldPos.xz * 0.008;
          float wave = slFbm2(uv + vec2(sin(uTime * 0.45) * 0.25, uTime * 0.16));
          float shimmer = smoothstep(0.38, 0.85, wave) * (0.65 + 0.35 * sin(vWorldPos.z * 0.04 - uTime * 3.8));
          float d = length(vWorldPos - uCameraPos);
          float fade = smoothstep(35.0, 180.0, d) * (1.0 - smoothstep(1300.0, 2600.0, d));
          float viewAng = abs(normalize(uCameraPos - vWorldPos).y);
          float graze = smoothstep(0.03, 0.25, viewAng);
          gl_FragColor = vec4(vec3(1.0, 0.38, 0.08), shimmer * fade * graze * 0.22);
        }
      `,
    });
    const heatHazeMesh = new THREE.Mesh(new THREE.PlaneGeometry(2400, 3600).rotateX(-Math.PI / 2), heatHazeMat);
    heatHazeMesh.position.set(0, LAVA_Y + 7.5, -220);
    heatHazeMesh.renderOrder = 2;
    wg.add(heatHazeMesh);

    // 3B. Imperial Orbital Overwatch: Executor-Class Super Star Destroyer + Patrolling Gozanti & Sentinel Craft
    const mountLazyShip = (parent: THREE.Group, key: FotgModelKey, scale: number, glowCol: number, flareScale: number) => {
      const attach = (mdl: THREE.Group) => {
        mdl.scale.setScalar(scale);
        parent.add(mdl);
        attachCapitalEngineGlows(mdl, key, { color: glowCol, lite: isMob, flareScale });
      };
      const cached = cloneFotgModel(key);
      if (cached) attach(cached);
      else void loadFotgModel(key, isMob).then((m) => { if (m) attach(m); }).catch(() => {});
    };

    const execGrp = new THREE.Group();
    execGrp.position.set(-260, 740, -1620);
    execGrp.rotation.y = 0.22;
    wg.add(execGrp);
    mountLazyShip(execGrp, 'executor', 1.75, 0xff4624, 4.4);

    const patrolSpecs: { key: 'gozanti' | 'sentinel_shuttle'; scale: number; cx: number; cy: number; cz: number; rx: number; rz: number; speed: number; phase: number }[] = [
      { key: 'gozanti', scale: 1.15, cx: 0, cy: 295, cz: -720, rx: 420, rz: 280, speed: 0.11, phase: 0.5 },
      { key: 'sentinel_shuttle', scale: 1.0, cx: 80, cy: 195, cz: -360, rx: 320, rz: 240, speed: -0.15, phase: 2.3 },
    ];
    for (let i = 0; i < patrolSpecs.length; i++) {
      const ps = patrolSpecs[i];
      const pg = new THREE.Group();
      pg.position.set(ps.cx + Math.cos(ps.phase) * ps.rx, ps.cy, ps.cz + Math.sin(ps.phase) * ps.rz);
      wg.add(pg);
      mountLazyShip(pg, ps.key, ps.scale, 0x6ce4ff, 2.8);
      this.patrolShips.push({ group: pg, cx: ps.cx, cy: ps.cy, cz: ps.cz, rx: ps.rx, rz: ps.rz, speed: ps.speed, phase: ps.phase });
    }
    wg.add(lavaMesh);

    // 4. Static Imperial Steel Lava-Chasm Bridges, Metallic Refinery Towers, Warning Beacons & Steam Vents
    const staticImperial = new THREE.Group();
    const impSteelMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x454e5a, roughness: 0.36, metalness: 0.78 }),
      'imperialSteel',
      { repeatX: 4, repeatY: 2 },
    );
    const impDarkMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x1c2129, roughness: 0.42, metalness: 0.72 }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );
    const impGlowMat = new THREE.MeshBasicMaterial({ color: 0xff6a24 });
    const winGlowMat = new THREE.MeshBasicMaterial({ color: 0x9ee6ff });
    this.warningBeaconMat = new THREE.MeshBasicMaterial({ color: 0xff3624 });

    // Two Imperial Steel Pipe-Bridges spanning the Sullust Lava Canyon (Stage 1 setpieces!)
    for (const bz of [1120, 560]) {
      const cx = sullustCenterX(bz);
      const deckBridge = new THREE.Mesh(new THREE.BoxGeometry(190, 3.2, 16), impSteelMat);
      deckBridge.position.set(cx, LAVA_Y + 23, bz);
      const pipe1 = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 195, 10).rotateZ(Math.PI / 2), impDarkMat);
      pipe1.position.set(cx, LAVA_Y + 19.5, bz + 5.5);
      const pipe2 = pipe1.clone();
      pipe2.position.z = bz - 5.5;
      staticImperial.add(deckBridge, pipe1, pipe2);
      for (const px of [-54, 54]) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(8, 32, 14), impDarkMat);
        pier.position.set(cx + px, LAVA_Y + 8, bz);
        const ventStack = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.2, 18, 8), impSteelMat);
        ventStack.position.set(cx + px, LAVA_Y + 33, bz);
        staticImperial.add(pier, ventStack);
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.3, 6, 6), this.warningBeaconMat);
        beacon.position.set(cx + px, LAVA_Y + 43, bz);
        wg.add(beacon);
      }
    }

    // Central Imperial Geothermal Capacitor Fortress Platform + 4 Perimeter Refinery Steam Stacks
    const baseRing = new THREE.Mesh(new THREE.CylinderGeometry(86, 98, 14, 12), impDarkMat);
    baseRing.position.set(0, 21, CALDERA_Z);
    const upperDeck = new THREE.Mesh(new THREE.CylinderGeometry(64, 72, 8, 12), impSteelMat);
    upperDeck.position.set(0, 30, CALDERA_Z);
    const deckRim = new THREE.Mesh(new THREE.TorusGeometry(66, 1.4, 8, 28).rotateX(Math.PI / 2), impGlowMat);
    deckRim.position.set(0, 34, CALDERA_Z);
    const magmaTap = new THREE.Mesh(new THREE.CylinderGeometry(22, 26, 28, 12), impGlowMat);
    magmaTap.position.set(0, 16, CALDERA_Z);
    staticImperial.add(baseRing, upperDeck, deckRim, magmaTap);

    const steamVentCoords: [number, number, number][] = [];
    for (let k = 0; k < 4; k++) {
      const ang = (k / 4) * Math.PI * 2 + Math.PI * 0.25;
      const sx = Math.cos(ang) * 74;
      const sz = CALDERA_Z + Math.sin(ang) * 74;
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 5.4, 34, 8), impSteelMat);
      stack.position.set(sx, 45, sz);
      const collar = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.9, 6, 12).rotateX(Math.PI / 2), impDarkMat);
      collar.position.set(sx, 58, sz);
      staticImperial.add(stack, collar);
      const bMesh = new THREE.Mesh(new THREE.SphereGeometry(1.4, 6, 6), this.warningBeaconMat);
      bMesh.position.set(sx, 63, sz);
      wg.add(bMesh);
      steamVentCoords.push([sx, 64, sz]);
    }

    // 3 Outer Imperial Landing Docks in northern caldera (where the 3 escaping Lambda Shuttles launch in Stage 4!)
    for (const [dx, dz] of [[-235, CALDERA_Z - 265], [240, CALDERA_Z - 285], [10, CALDERA_Z - 390]] as const) {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(24, 28, 18, 10), impSteelMat);
      pad.position.set(dx, LAVA_Y + 7, dz);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(23.5, 0.7, 6, 20).rotateX(Math.PI / 2), impGlowMat);
      rim.position.set(dx, LAVA_Y + 16.2, dz);
      const tower = new THREE.Mesh(new THREE.BoxGeometry(5, 22, 5), impDarkMat);
      tower.position.set(dx + 22, LAVA_Y + 18, dz);
      staticImperial.add(pad, rim, tower);
      const dockBeacon = new THREE.Mesh(new THREE.SphereGeometry(1.2, 6, 6), this.warningBeaconMat);
      dockBeacon.position.set(dx + 22, LAVA_Y + 30, dz);
      wg.add(dockBeacon);
    }

    this.mergeGroupByMaterial(staticImperial);
    wg.add(staticImperial);

    // 4B. Swirling Volcanic Ash Plumes & Refinery Geothermal Steam Vents
    const makePlumeTex = (inner: string, mid: string, outer: string) => {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const ctx = c.getContext('2d')!;
      const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
      g.addColorStop(0, inner);
      g.addColorStop(0.5, mid);
      g.addColorStop(1, outer);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const ashTex = makePlumeTex('rgba(56,34,26,0.52)', 'rgba(34,22,20,0.26)', 'rgba(18,12,12,0)');
    const steamTex = makePlumeTex('rgba(235,200,165,0.44)', 'rgba(175,148,132,0.18)', 'rgba(90,72,66,0)');
    const ashMat = new THREE.SpriteMaterial({ map: ashTex, transparent: true, opacity: 0.80, depthWrite: false });
    const steamMat = new THREE.SpriteMaterial({ map: steamTex, transparent: true, opacity: 0.72, depthWrite: false });
    this.ashPlumes.length = 0;

    // Towering caldera rim volcanic ash plumes
    for (let k = 0; k < (isMob ? 8 : 16); k++) {
      const ang = (k / (isMob ? 8 : 16)) * Math.PI * 2 + 0.18;
      const rad = 520 + (k % 3) * 145;
      const px = Math.cos(ang) * rad;
      const pz = CALDERA_Z + Math.sin(ang) * rad;
      const py = Math.max(LAVA_Y + 35, sullustHeightAt(px, pz) + 18);
      const sp = new THREE.Sprite(ashMat);
      const sz = 140 + (k % 4) * 55;
      sp.scale.set(sz, sz * 1.35, 1);
      sp.position.set(px, py, pz);
      wg.add(sp);
      this.ashPlumes.push({
        sprite: sp,
        baseX: px,
        baseY: py,
        baseZ: pz,
        riseH: 95 + (k % 3) * 45,
        spd: 0.14 + (k % 5) * 0.03,
        ph: k * 1.17,
        isSteam: false,
      });
    }
    // Pressurized geothermal steam vents atop the Imperial refinery exhaust stacks
    for (let i = 0; i < steamVentCoords.length; i++) {
      const [vx, vy, vz] = steamVentCoords[i];
      for (let j = 0; j < 2; j++) {
        const sp = new THREE.Sprite(steamMat);
        sp.scale.set(34 + j * 14, 48 + j * 16, 1);
        sp.position.set(vx, vy + j * 16, vz);
        wg.add(sp);
        this.ashPlumes.push({
          sprite: sp,
          baseX: vx,
          baseY: vy,
          baseZ: vz,
          riseH: 52,
          spd: 0.45 + j * 0.12,
          ph: i * 1.4 + j * 3.1,
          isSteam: true,
        });
      }
    }

    // Intact vs Wrecked Central Imperial Command Spire (metallic flanged refinery ribs + beacons!)
    this.centralSpireIntact = new THREE.Group();
    const towerShaft = new THREE.Mesh(new THREE.CylinderGeometry(11, 18, 66, 10), impSteelMat);
    towerShaft.position.set(0, 64, CALDERA_Z);
    const finRingA = new THREE.Mesh(new THREE.TorusGeometry(17.5, 1.8, 6, 16).rotateX(Math.PI / 2), impDarkMat);
    finRingA.position.set(0, 52, CALDERA_Z);
    const finRingB = new THREE.Mesh(new THREE.TorusGeometry(14.5, 1.5, 6, 16).rotateX(Math.PI / 2), impGlowMat);
    finRingB.position.set(0, 74, CALDERA_Z);
    const crownPod = new THREE.Mesh(new THREE.CylinderGeometry(21, 14, 14, 10), impDarkMat);
    crownPod.position.set(0, 96, CALDERA_Z);
    const crownWin = new THREE.Mesh(new THREE.CylinderGeometry(21.4, 21.4, 2.4, 10), winGlowMat);
    crownWin.position.set(0, 97, CALDERA_Z);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 2.4, 34, 8), impSteelMat);
    mast.position.set(0, 117, CALDERA_Z);
    const spireBeacon = new THREE.Mesh(new THREE.SphereGeometry(2.0, 8, 8), this.warningBeaconMat);
    spireBeacon.position.set(0, 134, CALDERA_Z);
    this.centralSpireIntact.add(towerShaft, finRingA, finRingB, crownPod, crownWin, mast, spireBeacon);
    wg.add(this.centralSpireIntact);

    this.centralSpireWreck = new THREE.Group();
    const stump = new THREE.Mesh(new THREE.CylinderGeometry(15, 19, 24, 9), impDarkMat);
    stump.position.set(0, 42, CALDERA_Z);
    stump.rotation.z = 0.14;
    const coreEmber = new THREE.Mesh(new THREE.SphereGeometry(12, 10, 8), impGlowMat);
    coreEmber.position.set(0, 48, CALDERA_Z);
    this.centralSpireWreck.add(stump, coreEmber);
    this.centralSpireWreck.visible = false;
    wg.add(this.centralSpireWreck);

    // 5. Pulsing Crimson-Orange Caldera Deflector Shield Dome (Active until all 6 Stage 2 Transmitters are destroyed!)
    this.shieldDomeUniforms = {
      uTime: { value: 0 },
      uHitT: { value: 0 },
    };
    const shieldMat = new THREE.ShaderMaterial({
      uniforms: this.shieldDomeUniforms,
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = position;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uHitT;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        void main() {
          float fres = pow(1.0 - abs(dot(normalize(vNormalW), normalize(vViewDir))), 2.1);
          float hexBand = sin(vLocalPos.y * 0.22 - uTime * 3.4) * 0.5 + 0.5;
          float grid = smoothstep(0.84, 0.98, abs(sin(vLocalPos.x * 0.16) * sin(vLocalPos.z * 0.16)));
          float alpha = 0.11 + fres * 0.52 + hexBand * 0.06 + grid * 0.14 + uHitT * 0.38;
          vec3 col = mix(vec3(1.0, 0.24, 0.08), vec3(1.0, 0.78, 0.32), fres * 0.55 + uHitT * 0.6 + grid * 0.35);
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.86));
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.shieldDomeMesh = new THREE.Mesh(
      new THREE.SphereGeometry(132, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.58),
      shieldMat,
    );
    this.shieldDomeMesh.position.set(0, 18, CALDERA_Z);
    wg.add(this.shieldDomeMesh);

    // 6. Build Rogue Squadron Wingmen (Wedge Antilles X-Wing + Gold Leader Y-Wing)
    this.wingmen.length = 0;
    const wingSpecs: { variant: ShipVariant; name: string; off: THREE.Vector3 }[] = [
      { variant: 'starfighter', name: 'Rogue Two (Wedge)', off: new THREE.Vector3(-22, 6, -14) },
      { variant: 'ywing', name: 'Gold Two (Y-Wing)', off: new THREE.Vector3(24, 8, -18) },
    ];
    for (const ws of wingSpecs) {
      const keepFoils = ws.variant === 'starfighter';
      const built =
        buildFotgFighterMesh(ws.variant, true, undefined, undefined, keepFoils) ??
        (keepFoils ? buildXWingMesh() : buildRogueLiteFighterMesh(ws.variant));
      const g = new THREE.Group();
      built.model.scale.setScalar(1.0);
      g.add(built.model);
      wg.add(g);
      this.wingmen.push({
        name: ws.name,
        group: g,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(0, 0, -95),
        offset: ws.off,
        fireCD: 0.4,
        foilPivots: built.foilPivots ?? [],
        sfoilOpen: 0,
      });
    }

    // 7. Populate All 4 Rogue Squadron Mission Stages' Targets & Defenders
    this.buildAllMissionEnemies();
  }

  private buildAllMissionEnemies(): void {
    const wg = this.worldGroup;
    const steelMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x454d59, roughness: 0.44, metalness: 0.65 }),
      'imperialSteel',
      { repeatX: 2, repeatY: 2 },
    );
    const darkMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x20252e, roughness: 0.55, metalness: 0.55 }),
      'imperialDarkSteel',
    );
    const dishMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x8d97a5, roughness: 0.36, metalness: 0.72 }),
      'imperialSteel',
    );
    const coreGlowMat = new THREE.MeshBasicMaterial({ color: 0xff6e20 });
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xff6420,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const addEnemy = (spec: Omit<SullustEnemy, 'pos' | 'vel' | 'alive' | 'active' | 'target'>) => {
      const pos = spec.spawnPos.clone();
      const vel = new THREE.Vector3();
      let rec!: SullustEnemy;
      const target: SpaceTarget = {
        pos: pos.clone(),
        vel,
        radius: spec.radius,
        alive: true,
        name: spec.name,
        damage: (dmg: number, hit?: THREE.Vector3) => {
          this.damageEnemy(rec, dmg, true, hit, false);
        },
      };
      rec = {
        ...spec,
        pos,
        vel,
        alive: true,
        active: spec.stageReq === 0,
        target,
      };
      this.enemies.push(rec);
      wg.add(spec.group);
    };

    // ------------------------------------------------------------------------
    // STAGE 1: 4 Canyon Sensor & Radar Outposts + Bridge AT-STs + Patrol TIEs
    // ------------------------------------------------------------------------
    const radarLocs: [number, number, string][] = [
      [-88, 1340, 'Canyon Sensor Alpha'],
      [92, 1040, 'Canyon Sensor Beta'],
      [-94, 740, 'Canyon Sensor Gamma'],
      [86, 440, 'Canyon Sensor Delta'],
    ];
    for (let i = 0; i < radarLocs.length; i++) {
      const [offX, rz, name] = radarLocs[i];
      const rx = sullustCenterX(rz) + offX;
      const ry = Math.max(LAVA_Y + 8, sullustHeightAt(rx, rz));
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 8.5, 14, 8), darkMat);
      base.position.y = 7;
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.0, 9, 8), steelMat);
      neck.position.y = 16;
      const dishPivot = new THREE.Group();
      dishPivot.position.y = 21.5;
      const dish = new THREE.Mesh(new THREE.SphereGeometry(7.2, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.42), dishMat);
      dish.rotation.x = Math.PI * 0.68;
      const emitter = new THREE.Mesh(new THREE.SphereGeometry(1.6, 8, 8), coreGlowMat);
      emitter.position.set(0, 1.2, 3.4);
      dishPivot.add(dish, emitter);
      g.add(base, neck, dishPivot);
      g.position.set(rx, ry, rz);

      addEnemy({
        id: `radar_${i}`,
        kind: 'canyon_radar',
        name,
        stageReq: 0,
        isObjective: true,
        group: g,
        spawnPos: new THREE.Vector3(rx, ry + 16, rz),
        hp: 95,
        maxHp: 95,
        radius: 13,
        fireCD: 1.4 + i * 0.3,
        phase: i * 1.3,
        spinPart: dishPivot,
      });

      // Flanking AA Turbolaser Turret beside each Canyon Outpost
      const tx = rx + (offX > 0 ? -18 : 18);
      const tz = rz + 20;
      const ty = Math.max(LAVA_Y + 6, sullustHeightAt(tx, tz));
      const tg = this.buildTurretMesh(darkMat, steelMat);
      tg.position.set(tx, ty, tz);
      addEnemy({
        id: `canyon_turret_${i}`,
        kind: 'turret',
        name: 'Imperial SAM Battery',
        stageReq: 0,
        isObjective: false,
        group: tg,
        spawnPos: new THREE.Vector3(tx, ty + 6, tz),
        hp: 52,
        maxHp: 52,
        radius: 8.5,
        fireCD: 1.1 + i * 0.4,
        phase: i,
      });
    }

    // 2 AT-ST Scout Walkers stationed directly on the two Imperial Steel Pipe-Bridges!
    for (let i = 0; i < 2; i++) {
      const bz = i === 0 ? 1120 : 560;
      const bx = sullustCenterX(bz) + (i === 0 ? -18 : 18);
      const by = LAVA_Y + 24.6;
      const rig = this.buildAtStWalker();
      rig.group.position.set(bx, by, bz);
      addEnemy({
        id: `bridge_atst_${i}`,
        kind: 'atst',
        name: 'Bridge AT-ST Walker',
        stageReq: 0,
        isObjective: false,
        group: rig.group,
        spawnPos: new THREE.Vector3(bx, by + 5.5, bz),
        hp: 85,
        maxHp: 85,
        radius: 9.5,
        fireCD: 1.2 + i * 0.5,
        phase: i * 1.7,
        atstHead: rig.head,
        atstLegL: rig.legL,
        atstLegR: rig.legR,
      });
    }

    // 3 Viper Probe Droids & 5 Canyon Patrol TIE Fighters in Stage 1
    for (let i = 0; i < 3; i++) {
      const pz = 1420 - i * 380;
      const px = sullustCenterX(pz) + (i % 2 === 0 ? 32 : -32);
      const py = LAVA_Y + 34 + i * 6;
      const pg = new THREE.Group();
      const prb = cloneFotgModel('probe');
      if (prb) {
        prb.scale.setScalar(2.2);
        pg.add(prb);
      } else {
        pg.add(new THREE.Mesh(new THREE.SphereGeometry(2.6, 10, 8), darkMat));
      }
      pg.position.set(px, py, pz);
      addEnemy({
        id: `probe_${i}`,
        kind: 'probe',
        name: 'Viper Probe Droid',
        stageReq: 0,
        isObjective: false,
        group: pg,
        spawnPos: new THREE.Vector3(px, py, pz),
        hp: 34,
        maxHp: 34,
        radius: 7.5,
        fireCD: 1.6,
        phase: i * 2.1,
      });
    }

    for (let i = 0; i < 5; i++) {
      const tz = 1220 - i * 210;
      const tx = sullustCenterX(tz) + (i % 2 === 0 ? -45 : 45);
      const ty = LAVA_Y + 86 + (i % 3) * 18;
      const tg = this.buildTieEnemyGroup('tie_fighter');
      tg.position.set(tx, ty, tz);
      addEnemy({
        id: `canyon_tie_${i}`,
        kind: 'tie_fighter',
        name: 'Canyon Patrol TIE',
        stageReq: 0,
        isObjective: false,
        group: tg,
        spawnPos: new THREE.Vector3(tx, ty, tz),
        hp: 38,
        maxHp: 38,
        radius: 7.2,
        fireCD: 1.0 + i * 0.25,
        phase: i * 1.25,
      });
    }

    // ------------------------------------------------------------------------
    // STAGE 2: 6 Caldera Geothermal Transmitter Towers + Plasma Beams + AT-ATs
    // ------------------------------------------------------------------------
    const shieldApex = new THREE.Vector3(0, 102, CALDERA_Z);
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2 + 0.32;
      const tx = Math.cos(ang) * 352;
      const tz = CALDERA_Z + Math.sin(ang) * 352;
      const ty = Math.max(LAVA_Y + 8, sullustHeightAt(tx, tz));

      const tg = new THREE.Group();
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(8, 11, 18, 8), darkMat);
      ped.position.y = 9;
      const pylon = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 5.4, 34, 8), steelMat);
      pylon.position.y = 32;
      const coil1 = new THREE.Mesh(new THREE.TorusGeometry(6.2, 1.1, 8, 16).rotateX(Math.PI / 2), coreGlowMat);
      coil1.position.y = 34;
      const coil2 = coil1.clone();
      coil2.position.y = 42;
      const emitterOrb = new THREE.Mesh(new THREE.OctahedronGeometry(4.4, 1), coreGlowMat);
      emitterOrb.position.y = 50;
      tg.add(ped, pylon, coil1, coil2, emitterOrb);
      tg.position.set(tx, ty, tz);

      // Continuous glowing orange plasma conduit beam from Transmitter Emitter -> Central Shield Dome Apex!
      const beamStart = new THREE.Vector3(tx, ty + 50, tz);
      const beamVec = shieldApex.clone().sub(beamStart);
      const beamLen = beamVec.length();
      const beamGeo = new THREE.CylinderGeometry(1.15, 1.55, beamLen, 8, 1, true);
      beamGeo.translate(0, beamLen * 0.5, 0);
      beamGeo.rotateX(Math.PI / 2);
      const beamMesh = new THREE.Mesh(beamGeo, beamMat);
      beamMesh.position.copy(beamStart);
      beamMesh.lookAt(shieldApex);
      wg.add(beamMesh);

      addEnemy({
        id: `transmitter_${k}`,
        kind: 'shield_transmitter',
        name: `Shield Transmitter 0${k + 1}`,
        stageReq: 1,
        isObjective: true,
        group: tg,
        spawnPos: new THREE.Vector3(tx, ty + 34, tz),
        hp: 135,
        maxHp: 135,
        radius: 16,
        fireCD: 1.5 + k * 0.2,
        phase: k * 1.05,
        spinPart: emitterOrb,
        conduitBeam: beamMesh,
      });
    }

    // 2 Heavy AT-AT Walkers on the Northern Basalt Causeway + 6 Caldera TIE Fighters/Bombers
    for (let i = 0; i < 2; i++) {
      const ang = -Math.PI * 0.5 + (i === 0 ? -0.34 : 0.34);
      const wx = Math.cos(ang) * 462;
      const wz = CALDERA_Z + Math.sin(ang) * 462;
      const wy = Math.max(LAVA_Y + 4, sullustHeightAt(wx, wz));
      const wgAtAt = new THREE.Group();
      const atatMdl = cloneFotgModel('atat');
      if (atatMdl) {
        atatMdl.scale.setScalar(1.18);
        // Correct the steep +56 deg skyward rest head pose of atat.glb at its accordion neck bellows
        const totalPitch = 0.98 + 0.12;
        const pivotY = -0.8;
        const pivotZ = 15.6;
        let posed = false;
        atatMdl.traverse((obj) => {
          if (posed || !(obj as THREE.Mesh).isMesh) return;
          const m = obj as THREE.Mesh;
          m.geometry = m.geometry.clone();
          const posAttr = m.geometry.getAttribute('position') as THREE.BufferAttribute;
          if (!posAttr) return;
          posed = true;
          for (let vi = 0; vi < posAttr.count; vi++) {
            const vx = posAttr.getX(vi);
            const vy = posAttr.getY(vi);
            const vz = posAttr.getZ(vi);
            if (vz > 14.9 && vy > -5.5) {
              const w = smoothstep(14.9, 17.0, vz);
              if (w > 1e-4) {
                const ry = vy - pivotY;
                const rz = vz - pivotZ;
                const p = totalPitch * w;
                const cp = Math.cos(p);
                const sp = Math.sin(p);
                posAttr.setXYZ(vi, vx, ry * cp - rz * sp + pivotY, ry * sp + rz * cp + pivotZ);
              }
            }
          }
          posAttr.needsUpdate = true;
          m.geometry.computeVertexNormals();
        });
        atatMdl.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(atatMdl);
        atatMdl.position.y = -box.min.y;
        wgAtAt.add(atatMdl);
      }
      wgAtAt.position.set(wx, wy, wz);
      wgAtAt.lookAt(0, wy, CALDERA_Z);
      addEnemy({
        id: `caldera_atat_${i}`,
        kind: 'atat',
        name: 'Caldera Defense AT-AT',
        stageReq: 1,
        isObjective: false,
        group: wgAtAt,
        spawnPos: new THREE.Vector3(wx, wy + 31, wz),
        hp: 210,
        maxHp: 210,
        radius: 22,
        fireCD: 1.4 + i * 0.6,
        phase: i * 2.0,
      });
    }

    for (let i = 0; i < 6; i++) {
      const kind: SullustEnemyKind = i < 4 ? 'tie_fighter' : 'tie_bomber';
      const ang = (i / 6) * Math.PI * 2;
      const tx = Math.cos(ang) * 280;
      const tz = CALDERA_Z + Math.sin(ang) * 280;
      const ty = LAVA_Y + 115 + (i % 3) * 24;
      const tg = this.buildTieEnemyGroup(kind);
      tg.position.set(tx, ty, tz);
      addEnemy({
        id: `caldera_tie_${i}`,
        kind,
        name: kind === 'tie_bomber' ? 'Sullust TIE Bomber' : 'Caldera TIE Fighter',
        stageReq: 1,
        isObjective: false,
        group: tg,
        spawnPos: new THREE.Vector3(tx, ty, tz),
        hp: kind === 'tie_bomber' ? 62 : 42,
        maxHp: kind === 'tie_bomber' ? 62 : 42,
        radius: kind === 'tie_bomber' ? 8.5 : 7.2,
        fireCD: 1.0 + i * 0.22,
        phase: i * 1.1,
      });
    }

    // ------------------------------------------------------------------------
    // STAGE 3: 4 Superheated Magma Capacitor Reactors + Elite TIE Interceptors
    // ------------------------------------------------------------------------
    for (let k = 0; k < 4; k++) {
      const ang = (k / 4) * Math.PI * 2 + Math.PI * 0.25;
      const rx = Math.cos(ang) * 44;
      const rz = CALDERA_Z + Math.sin(ang) * 44;
      const ry = 34;

      const rg = new THREE.Group();
      const shell = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 10, 22, 10), darkMat);
      shell.position.y = 11;
      const magmaCore = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 6.8, 15, 12), coreGlowMat);
      magmaCore.position.y = 11.5;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 8.5, 4, 10), steelMat);
      cap.position.y = 23;
      rg.add(shell, magmaCore, cap);
      rg.position.set(rx, ry, rz);

      addEnemy({
        id: `magma_reactor_${k}`,
        kind: 'magma_reactor',
        name: `Magma Capacitor 0${k + 1}`,
        stageReq: 2,
        isObjective: true,
        group: rg,
        spawnPos: new THREE.Vector3(rx, ry + 12, rz),
        hp: 165,
        maxHp: 165,
        radius: 15.5,
        fireCD: 2.2,
        phase: k * 1.5,
      });
    }

    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + 0.5;
      const tx = Math.cos(ang) * 210;
      const tz = CALDERA_Z + Math.sin(ang) * 210;
      const ty = LAVA_Y + 135 + i * 14;
      const tg = this.buildTieEnemyGroup('tie_interceptor');
      tg.position.set(tx, ty, tz);
      addEnemy({
        id: `core_int_${i}`,
        kind: 'tie_interceptor',
        name: 'Guard TIE Interceptor',
        stageReq: 2,
        isObjective: false,
        group: tg,
        spawnPos: new THREE.Vector3(tx, ty, tz),
        hp: 48,
        maxHp: 48,
        radius: 7.4,
        fireCD: 0.85 + i * 0.2,
        phase: i * 1.6,
      });
    }

    // ------------------------------------------------------------------------
    // STAGE 4: 3 Escaping Imperial Lambda Shuttles + 181st Escort Interceptors
    // ------------------------------------------------------------------------
    const shuttleDocks: [number, number, string][] = [
      [-235, CALDERA_Z - 265, 'Lambda Shuttle Kronos'],
      [240, CALDERA_Z - 285, 'Lambda Shuttle Seerdon One'],
      [10, CALDERA_Z - 390, 'Lambda Shuttle Vulkan'],
    ];
    for (let i = 0; i < shuttleDocks.length; i++) {
      const [sx, sz, sName] = shuttleDocks[i];
      const sy = LAVA_Y + 22;
      const sg = new THREE.Group();
      const builtLambda = buildFotgFighterMesh('lambda');
      let foils: FoilPivot[] = [];
      if (builtLambda) {
        builtLambda.model.scale.setScalar(1.0);
        foils = builtLambda.foilPivots ?? [];
        sg.add(builtLambda.model);
      } else {
        const fb = buildRogueLiteFighterMesh('lambda');
        fb.model.scale.setScalar(1.0);
        sg.add(fb.model);
      }
      sg.position.set(sx, sy, sz);
      sg.visible = false;

      addEnemy({
        id: `escape_lambda_${i}`,
        kind: 'escape_shuttle',
        name: sName,
        stageReq: 3,
        isObjective: true,
        group: sg,
        spawnPos: new THREE.Vector3(sx, sy, sz),
        hp: 215,
        maxHp: 215,
        radius: 15,
        fireCD: 1.5,
        phase: i * 0.8,
        shuttleFoils: foils,
        shuttleFoilOpen: 0,
      });
    }

    for (let i = 0; i < 4; i++) {
      const sx = (i - 1.5) * 115;
      const sz = CALDERA_Z - 320 - (i % 2) * 70;
      const sy = LAVA_Y + 95 + i * 16;
      const tg = this.buildTieEnemyGroup('tie_interceptor');
      tg.position.set(sx, sy, sz);
      tg.visible = false;
      addEnemy({
        id: `escort_int_${i}`,
        kind: 'tie_interceptor',
        name: '181st Escort Interceptor',
        stageReq: 3,
        isObjective: false,
        group: tg,
        spawnPos: new THREE.Vector3(sx, sy, sz),
        hp: 46,
        maxHp: 46,
        radius: 7.4,
        fireCD: 0.9 + i * 0.2,
        phase: i * 1.4,
      });
    }
  }

  private buildTurretMesh(darkMat: THREE.Material, steelMat: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 4.4, 7.5, 8), darkMat);
    ped.position.y = 3.75;
    const head = new THREE.Mesh(new THREE.BoxGeometry(5.2, 3.6, 5.6), steelMat);
    head.position.y = 8.6;
    const b1 = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 5.5, 6).rotateX(Math.PI / 2), darkMat);
    b1.position.set(-1.3, 8.8, 3.8);
    const b2 = b1.clone();
    b2.position.x = 1.3;
    g.add(ped, head, b1, b2);
    return g;
  }

  private buildAtStWalker(): { group: THREE.Group; head: THREE.Object3D | null; legL: THREE.Object3D | null; legR: THREE.Object3D | null } {
    const g = new THREE.Group();
    const mdl = cloneFotgModel('atst');
    if (mdl) {
      mdl.scale.setScalar(1.05);
      g.add(mdl);
      return {
        group: g,
        head: mdl.getObjectByName('Head') ?? null,
        legL: mdl.getObjectByName('LegL') ?? null,
        legR: mdl.getObjectByName('LegR') ?? null,
      };
    }
    const mat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x606875, roughness: 0.5, metalness: 0.5 }),
      'imperialSteel',
    );
    const cab = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.8, 4.4), mat);
    cab.position.y = 7.4;
    g.add(cab);
    return { group: g, head: cab, legL: null, legR: null };
  }

  private buildTieEnemyGroup(variant: 'tie_fighter' | 'tie_interceptor' | 'tie_bomber'): THREE.Group {
    const built =
      (this.game.isMobileGraphics
        ? buildRogueLiteFighterMesh(variant)
        : buildFotgFighterMesh(variant, true)) ?? buildRogueLiteFighterMesh(variant);
    const g = new THREE.Group();
    built.model.scale.setScalar(1.0);
    g.add(built.model);
    return g;
  }

  private mergeGroupByMaterial(root: THREE.Group): void {
    root.updateMatrixWorld(true);
    const invRoot = root.matrixWorld.clone().invert();
    const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const toRemove: THREE.Mesh[] = [];
    root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const m = obj as THREE.Mesh;
      if (Array.isArray(m.material) || !m.material || !m.geometry) return;
      const rel = new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld);
      const src = m.geometry;
      const g = src.index ? src.toNonIndexed() : src.clone();
      g.applyMatrix4(rel);
      for (const k of Object.keys(g.attributes)) {
        if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
      }
      if (!g.attributes.uv) {
        g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      }
      let arr = buckets.get(m.material);
      if (!arr) {
        arr = [];
        buckets.set(m.material, arr);
      }
      arr.push(g);
      toRemove.push(m);
    });
    for (const m of toRemove) m.parent?.remove(m);
    for (const [mat, geos] of buckets.entries()) {
      const mg = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      if (geos.length > 1) for (const g of geos) g.dispose();
      if (mg) root.add(new THREE.Mesh(mg, mat));
    }
  }

  private resetMissionEntities(): void {
    if (this.shieldDomeMesh) this.shieldDomeMesh.visible = true;
    if (this.centralSpireIntact) this.centralSpireIntact.visible = true;
    if (this.centralSpireWreck) this.centralSpireWreck.visible = false;

    for (const e of this.enemies) {
      e.hp = e.maxHp;
      e.alive = true;
      e.target.alive = true;
      e.fallT = undefined;
      e.pos.copy(e.spawnPos);
      e.target.pos.copy(e.spawnPos);
      e.vel.set(0, 0, 0);
      e.active = e.stageReq === 0;
      const hideUntilStage3 = e.stageReq === 3;
      e.group.visible = !hideUntilStage3;
      if (e.kind === 'canyon_radar') {
        e.group.position.set(e.spawnPos.x, e.spawnPos.y - 16, e.spawnPos.z);
      } else if (e.kind === 'shield_transmitter') {
        e.group.position.set(e.spawnPos.x, e.spawnPos.y - 34, e.spawnPos.z);
      } else if (e.kind === 'magma_reactor') {
        e.group.position.set(e.spawnPos.x, e.spawnPos.y - 12, e.spawnPos.z);
      } else if (e.kind === 'turret') {
        e.group.position.set(e.spawnPos.x, e.spawnPos.y - 6, e.spawnPos.z);
      } else if (e.kind === 'atst') {
        e.group.position.set(e.spawnPos.x, e.spawnPos.y - 5.5, e.spawnPos.z);
        e.group.rotation.set(0, 0, 0);
      } else if (e.kind === 'atat') {
        e.group.position.set(e.spawnPos.x, e.spawnPos.y - 31, e.spawnPos.z);
        e.group.rotation.set(0, 0, 0);
        e.group.lookAt(0, e.spawnPos.y - 31, CALDERA_Z);
      } else {
        e.group.position.copy(e.spawnPos);
        e.group.quaternion.identity();
      }
      if (e.conduitBeam) e.conduitBeam.visible = true;
      if (e.shuttleFoils) {
        e.shuttleFoilOpen = 0;
        for (const fp of e.shuttleFoils) {
          fp.group.rotation[fp.axis ?? 'z'] = fp.closedAngle;
        }
      }
    }
  }

  // ============================================================================
  // 3. Per-Frame Mission Update (Hangar Camera, Hangar Launch, & 4 Combat Stages)
  // ============================================================================

  update(dt: number): void {
    if (!this.active) return;
    this.elapsed += dt;

    if (this.phase === 'hangar') {
      this.updateHangarSelection(dt);
      return;
    }

    if (this.phase === 'hangar_launch') {
      this.updateHangarLaunch(dt);
      return;
    }

    if (this.phase === 'intro') {
      this.updateIntroCutscene(dt);
      return;
    }

    if (this.phase === 'outro') {
      this.updateOutroCutscene(dt);
      return;
    }

    if (!this.completed && !this.failed) {
      this.combatTime += dt;
    }

    // Combat phase on Sullust
    const ship = this.game.activeShip;
    if (this.skyDome) {
      this.skyDome.position.copy(this.game.camera.position);
    }
    if (this.lavaUniforms) {
      this.lavaUniforms.uTime.value = this.elapsed;
      this.lavaUniforms.uCameraPos.value.copy(this.game.camera.position);
    }
    if (this.skyUniforms) this.skyUniforms.uTime.value = this.elapsed;
    this.terrainTimeUniform.value = this.elapsed;
    if (this.heatHazeUniforms) {
      this.heatHazeUniforms.uTime.value = this.elapsed;
      this.heatHazeUniforms.uCameraPos.value.copy(this.game.camera.position);
    }
    if (this.warningBeaconMat) {
      const bp = 0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(this.elapsed * 4.2), 2.0);
      this.warningBeaconMat.color.setRGB(1.0 * bp, 0.20 * bp, 0.12 * bp);
    }
    for (let i = 0; i < this.ashPlumes.length; i++) {
      const pl = this.ashPlumes[i];
      const cyc = (this.elapsed * pl.spd + pl.ph) % 1;
      const sway = Math.sin(this.elapsed * 0.65 + pl.ph * 2.0) * (pl.isSteam ? 7 : 28);
      pl.sprite.position.set(pl.baseX + sway, pl.baseY + cyc * pl.riseH, pl.baseZ + sway * 0.55);
      const grow = pl.isSteam ? (0.75 + cyc * 0.95) : (0.85 + cyc * 0.72);
      const baseSz = pl.isSteam ? 36 : 165;
      pl.sprite.scale.set(baseSz * grow, baseSz * grow * 1.25, 1);
    }
    if (this.shieldDomeUniforms) {
      this.shieldDomeUniforms.uTime.value = this.elapsed;
      this.shieldDomeUniforms.uHitT.value = Math.max(0, this.shieldDomeUniforms.uHitT.value - dt * 2.8);
    }
    if (this.shieldHitToastCD > 0) this.shieldHitToastCD = Math.max(0, this.shieldHitToastCD - dt);
    if (this.lavaBurnCD > 0) this.lavaBurnCD = Math.max(0, this.lavaBurnCD - dt);
    for (let i = 0; i < this.patrolShips.length; i++) {
      const p = this.patrolShips[i];
      p.phase += dt * p.speed;
      const nx = p.cx + Math.cos(p.phase) * p.rx;
      const nz = p.cz + Math.sin(p.phase) * p.rz;
      const dx = -Math.sin(p.phase) * p.rx * p.speed;
      const dz = Math.cos(p.phase) * p.rz * p.speed;
      p.group.position.set(nx, p.cy + Math.sin(p.phase * 1.5) * 6, nz);
      p.group.rotation.y = Math.atan2(dx, dz);
      p.group.rotation.z = clamp(-p.speed * 0.65, -0.18, 0.18);
    }

    // Tight follow-sun shadow rig around player starfighter
    if (ship && this.game.world?.sun) {
      const sun = this.game.world.sun;
      sun.target.position.copy(ship.pos);
      sun.position.set(ship.pos.x - 160, ship.pos.y + 210, ship.pos.z + 140);
      sun.target.updateMatrixWorld();
      sun.updateMatrixWorld();
    }

    // Handle player mid-mission respawn if shot down
    if (!this.completed && !this.failed && ship && ship.state === 'destroyed') {
      if (!this.awaitingShipSelect) {
        this.respawnTimer += dt;
        if (this.respawnTimer >= 1.5) {
          this.respawnTimer = 0;
          this.deaths++;
          this.awaitingShipSelect = true;
          if (this.game.onSullustRespawnReady) {
            this.game.onSullustRespawnReady();
          } else {
            this.deployRespawnShip(this.playerVariant);
          }
        }
      }
    }

    // Molten lava heat hazard + caldera shield dome physical pushback
    if (ship && ship.state === 'flying' && !this.completed && !this.failed) {
      if (ship.pos.y < LAVA_Y + 2.4 && this.lavaBurnCD <= 0) {
        this.lavaBurnCD = 0.28;
        ship.pos.y = LAVA_Y + 3.2;
        ship.damage(18);
        this.game.fx.burst(ship.pos, 0xff6a18, 16, 12, { life: 0.4 });
        this.game.hud.toast('Critical thermal heat - pull up from molten lava!', '#ff7832');
      }
      if (this.stage < 2 && this.shieldDomeMesh?.visible) {
        const dCore = ship.pos.distanceTo(this.shieldDomeMesh.position);
        if (dCore < 135 && ship.pos.y > 14) {
          _v1.copy(ship.pos).sub(this.shieldDomeMesh.position).normalize();
          if (_v1.y < 0.08) _v1.y = 0.08;
          _v1.normalize();
          ship.pos.copy(this.shieldDomeMesh.position).addScaledVector(_v1, 137);
          ship.damage(14);
          if (this.shieldDomeUniforms) this.shieldDomeUniforms.uHitT.value = 1.0;
          if (this.shieldHitToastCD <= 0) {
            this.shieldHitToastCD = 2.4;
            this.game.hud.toast('Caldera Shield active - destroy all 6 Transmitter Towers first!', '#ff8c42');
          }
        }
      }

      // Soft volcanic theater boundary pull-back
      if (Math.abs(ship.pos.x) > 1380 || ship.pos.z > 2020 || ship.pos.z < -2150) {
        _v1.set(-ship.pos.x, 0, CALDERA_Z - ship.pos.z).normalize();
        _m4.lookAt(_v2.set(0, 0, 0), _v1.negate(), _up);
        ship.q.slerp(_q1.setFromRotationMatrix(_m4), 1 - Math.exp(-2.4 * dt));
      }

      // Rising volcanic ash & glowing magma embers around the starfighter
      this.emberAcc += dt * (this.game.isMobileGraphics ? 7 : 18);
      while (this.emberAcc >= 1) {
        this.emberAcc -= 1;
        _v3.set(
          ship.pos.x + (this.rnd() - 0.5) * 140,
          Math.max(LAVA_Y + 1, ship.pos.y - 35 + (this.rnd() - 0.5) * 55),
          ship.pos.z + (this.rnd() - 0.5) * 140,
        );
        this.game.fx.burst(_v3, this.rnd() < 0.6 ? 0xff7420 : 0xffbe46, 1, 5, {
          life: 0.9,
          gravity: -7.5,
          up: 6,
          drag: 0.8,
        });
      }
    }

    if (ship && ship.state === 'flying') {
      this.updateWingmen(dt, ship.pos, ship.forward);
    }
    this.updateEnemies(dt, ship?.pos ?? this.corePos);
    this.updateBolts(dt);
    this.evaluateStageProgression();
  }

  private updateHangarSelection(dt: number): void {
    const inp = this.game.input;
    // Allow subtle mouse drag or gamepad right-stick inspection orbit inside the 3D Hangar!
    if (inp.mouseDown(0) || inp.mouseDown(2)) {
      this.hangarOrbitYaw = clamp(this.hangarOrbitYaw - inp.mouseDX * 0.004, -0.68, 0.68);
      this.hangarOrbitPitch = clamp(this.hangarOrbitPitch + inp.mouseDY * 0.003, -0.35, 0.55);
    } else if (inp.pad.connected && Math.hypot(inp.pad.rx, inp.pad.ry) > 0.08) {
      this.hangarOrbitYaw = clamp(this.hangarOrbitYaw + inp.pad.rx * 1.45 * dt, -0.68, 0.68);
      this.hangarOrbitPitch = clamp(this.hangarOrbitPitch - inp.pad.ry * 0.95 * dt, -0.35, 0.55);
    }

    if (this.hangarShieldMat) {
      this.hangarShieldMat.uniforms.uTime.value = this.elapsed;
      this.hangarShieldMat.uniforms.uPulse.value = damp(this.hangarShieldMat.uniforms.uPulse.value, 0, 4, dt);
    }
    animateHangarAstromechs(this.hangarGroup, dt);

    this.computeDesiredHangarCamera(_v1, _v2);
    this.hangarCamPos.lerp(_v1, 1 - Math.exp(-6.5 * dt));
    this.hangarCamLook.lerp(_v2, 1 - Math.exp(-8.0 * dt));

    const cam = this.game.camera;
    if (Math.abs(cam.fov - 52) > 0.2) {
      cam.fov = 52;
      cam.updateProjectionMatrix();
    }
    cam.position.copy(this.hangarCamPos);
    cam.lookAt(this.hangarCamLook);

    // Bay spotlighting handled via permanent scene sun/hemi + additive overhead bay cones (constant light count)
  }

  private updateHangarLaunch(dt: number): void {
    this.hangarLaunchT += dt;
    const t = this.hangarLaunchT;
    const ship = this.game.activeShip;
    if (!ship) {
      this.beginCombatOnSullust(this.playerVariant, true);
      return;
    }

    // Smoothly lift off hangar pad with folded wings, cross the Magnetic Containment Shield into open orbital space,
    // lock S-foils open in attack position, and bank downward toward the glowing volcanic globe of Sullust!
    const lift = smoothstep(0.0, 0.65, t) * 5.2 - smoothstep(1.25, 2.6, t) * 9.5;
    const accelDist = Math.pow(Math.max(0, t - 0.12), 1.95) * 34;
    ship.pos.set(
      lerp(this.hangarLaunchStart.x, HANGAR_ORIGIN.x + 4, smoothstep(0.2, 1.5, t) * 0.48),
      this.hangarLaunchStart.y + 0.6 + lift,
      this.hangarLaunchStart.z - accelDist,
    );
    const divePitch = smoothstep(1.15, 2.55, t) * 0.14;
    const bwingRoll = this.playerVariant === 'bwing' ? (1 - smoothstep(0.85, 1.75, t)) * (Math.PI * 0.5) : 0;
    ship.q.setFromAxisAngle(_up, Math.PI);
    if (divePitch > 0.0001 || bwingRoll > 0.0001) {
      _q1.setFromEuler(new THREE.Euler(divePitch, 0, bwingRoll, 'XYZ'));
      ship.q.multiply(_q1);
    }
    ship.speed = 46 + smoothstep(0.1, 2.2, t) * 118;
    // Keep wings folded inside the hangar, then lock S-foils / strike foils open once outside in Sullust orbit!
    const outsideHangar = ship.pos.z < HANGAR_SHIELD_Z - 6 && t > 0.98;
    ship.sfoilTarget = outsideHangar ? 1 : 0;
    ship.boosting = false;
    ship.throttle = 1.0;
    ship.sync();
    this.game.player.pos.copy(ship.pos);

    if (this.hangarShieldMat) {
      this.hangarShieldMat.uniforms.uTime.value = this.elapsed;
      const shieldCross = 1 - Math.min(1, Math.abs(ship.pos.z - HANGAR_SHIELD_Z) / 8);
      this.hangarShieldMat.uniforms.uPulse.value = shieldCross;
    }
    animateHangarAstromechs(this.hangarGroup, dt);

    // Cinematic orbital launch chase camera following the starfighter out into deep space toward volcanic Sullust!
    const cam = this.game.camera;
    cam.fov = lerp(52, 72, smoothstep(0.0, 1.75, t));
    cam.updateProjectionMatrix();
    const outBlend = smoothstep(0.85, 1.85, t);
    cam.position.set(
      lerp(ship.pos.x * 0.86, ship.pos.x - 1.6, outBlend),
      ship.pos.y + lerp(3.3, 4.4, outBlend),
      Math.min(HANGAR_ORIGIN.z + 22, ship.pos.z + lerp(13.2, 15.2, outBlend)),
    );
    cam.lookAt(
      ship.pos.x + outBlend * 4.5,
      ship.pos.y + lerp(0.6, -5.2, outBlend),
      ship.pos.z - 42,
    );

    if (t >= 2.62 || ship.pos.z < HANGAR_SHIELD_Z - 175) {
      ship.sfoilTarget = 1;
      ship.boosting = false;
      this.beginCombatOnSullust(this.playerVariant, true);
    }
  }

  private computeSullustMedal(): 'BRONZE' | 'SILVER' | 'GOLD' {
    let score = 0;
    if (this.combatTime <= 220) score += 2;
    else if (this.combatTime <= 300) score += 1;
    if (this.kills >= 26) score += 2;
    else if (this.kills >= 18) score += 1;
    if (this.deaths === 0) score += 2;
    else if (this.deaths <= 1) score += 1;
    return score >= 5 ? 'GOLD' : score >= 3 ? 'SILVER' : 'BRONZE';
  }

  private updateIntroCutscene(dt: number): void {
    const ship = this.game.activeShip;
    const cam = this.game.camera;
    if (this.skyDome) this.skyDome.position.copy(cam.position);
    if (this.lavaUniforms) {
      this.lavaUniforms.uTime.value = this.elapsed;
      this.lavaUniforms.uCameraPos.value.copy(cam.position);
    }
    if (this.skyUniforms) this.skyUniforms.uTime.value = this.elapsed;
    this.terrainTimeUniform.value = this.elapsed;
    if (this.heatHazeUniforms) {
      this.heatHazeUniforms.uTime.value = this.elapsed;
      this.heatHazeUniforms.uCameraPos.value.copy(cam.position);
    }
    if (this.shieldDomeUniforms) {
      this.shieldDomeUniforms.uTime.value = this.elapsed;
    }

    // Wait while inside the enclosed 1s lightspeed tunnel so the ship rides smoothly through hyperspace first
    if (this.game.hyperspace?.isInTunnel()) {
      const hsGroup = this.game.hyperspace.group;
      for (let i = 0; i < this.wingmen.length; i++) {
        const wm = this.wingmen[i];
        if (wm.group.parent !== hsGroup) hsGroup.add(wm.group);
        if (i === 0) wm.group.position.set(-11.5, 2.2, 13.5);
        else wm.group.position.set(12.0, -1.8, 17.5);
        wm.group.rotation.set(0, 0, 0);
        this.syncWingmanFoils(wm, 0, 0);
      }
      if (ship) {
        cam.fov = 74;
        cam.updateProjectionMatrix();
        cam.position.set(ship.pos.x, ship.pos.y + 4.4, ship.pos.z + 15.5);
        cam.lookAt(ship.pos.x, ship.pos.y + 0.5, ship.pos.z - 45);
      }
      return;
    }

    this.cutsceneT += dt;
    const t = this.cutsceneT;
    const inp = this.game.input;

    if (!this.introVoicePlayed && t >= 0.12) {
      this.introVoicePlayed = true;
      this.game.audio.playAckbarVoice('ackbar_sullust_intro');
      this.onCutsceneBannerChange?.(
        true,
        'ADMIRAL ACKBAR // REBEL FLAGSHIP HOME ONE',
        'All wings report in! Fly low through the lava canyon, clear the radar stations, and destroy the six shield transmitters to drop that magma laser shield!',
        'SPACE / ENTER / A: SKIP INTRO',
      );
    }

    if (ship) {
      // Cruise Rogue Leader & wingmen forward along the Sullust canyon entry vector
      const zNow = START_Z - t * 32;
      const xNow = sullustCenterX(zNow);
      const yNow = Math.max(LAVA_Y + 84, sullustHeightAt(xNow, zNow) + 72);
      ship.pos.set(xNow, yNow, zNow);
      ship.q.setFromAxisAngle(_up, Math.PI);
      ship.sfoilTarget = 1;
      ship.speed = 98;
      ship.throttle = 0.72;
      ship.sync();
      this.game.player.pos.copy(ship.pos);
      const holdClosed = !!this.game.hyperspace?.shouldHoldSfoilsClosed();
      for (const wm of this.wingmen) {
        if (wm.group.parent !== this.worldGroup) this.worldGroup.add(wm.group);
        wm.pos.copy(ship.pos).add(wm.offset);
        wm.group.position.copy(wm.pos);
        wm.group.rotation.set(0, Math.PI, 0);
        this.syncWingmanFoils(wm, holdClosed ? 0 : 1, dt);
      }
    }

    if (t < 2.4 && ship) {
      // Shot 1 (0..2.4s): Heroic front-quarter flyby tracking Rogue Leader & wingmen entering Sullust's obsidian canyon
      const u = t / 2.4;
      cam.fov = 58;
      cam.updateProjectionMatrix();
      cam.position.set(
        ship.pos.x + lerp(-15, -8, u),
        ship.pos.y + lerp(3.2, 6.4, u),
        ship.pos.z + lerp(-22, 16, u),
      );
      cam.lookAt(ship.pos.x + 1.5, ship.pos.y + 0.4, ship.pos.z - 8);
    } else {
      // Shot 2 (2.4..5.4s): Dramatic telephoto recon pan across Moff Seerdon's Glowing Magma Shield Dome & 6 Transmitter Pylons!
      const u = clamp((t - 2.4) / 3.0, 0, 1);
      const ang = lerp(0.88, 1.48, u);
      cam.fov = 50;
      cam.updateProjectionMatrix();
      cam.position.set(
        Math.cos(ang) * 320,
        128 - u * 16,
        CALDERA_Z + Math.sin(ang) * 340,
      );
      cam.lookAt(0, 56, CALDERA_Z);
    }

    const skip =
      t > 0.35 &&
      (inp.pressed('Space') ||
        inp.pressed('Enter') ||
        inp.pressed('Escape') ||
        inp.mousePressed(0) ||
        inp.padPressed(PAD.A) ||
        inp.padPressed(PAD.START));

    if (t >= 5.4 || skip) {
      this.phase = 'combat';
      this.onCutsceneBannerChange?.(false, '', '', '');
      if (ship) {
        cam.fov = 72;
        cam.updateProjectionMatrix();
        cam.position.set(ship.pos.x, ship.pos.y + 5.5, ship.pos.z + 18);
        cam.lookAt(ship.pos.x, ship.pos.y - 1.5, ship.pos.z - 55);
      }
      this.game.hud.toast('Raid on Sullust - Destroy the 4 Canyon Radar Outposts', '#ff9e58');
    }
  }

  private beginOutroCutscene(): void {
    if (this.phase === 'outro' || this.completed) return;
    this.phase = 'outro';
    this.cutsceneT = 0;
    this.outroBlastAcc = 0;
    this.outroJumped = false;
    this.medal = this.computeSullustMedal();
    this.clearBolts();

    this.game.audio.playAckbarVoice('ackbar_sullust_outro');
    this.onCutsceneBannerChange?.(
      true,
      'ADMIRAL ACKBAR // REBEL ALLIANCE HIGH COMMAND',
      'Magnificent flying, Rogue Squadron! The Sullust magma complex is destroyed and the Imperial shield grid has collapsed. Form up and jump back to the Rebel flagship!',
      'SPACE / ENTER / A: CONTINUE TO MEDAL CEREMONY',
    );
  }

  private finishSullustVictory(): void {
    this.onCutsceneBannerChange?.(false, '', '', '');
    this.phase = 'combat';
    this.completed = true;
    this.onComplete?.();
  }

  private updateOutroCutscene(dt: number): void {
    this.cutsceneT += dt;
    const t = this.cutsceneT;
    const cam = this.game.camera;
    const ship = this.game.activeShip;
    const inp = this.game.input;

    if (this.skyDome) this.skyDome.position.copy(cam.position);
    if (this.lavaUniforms) {
      this.lavaUniforms.uTime.value = this.elapsed;
      this.lavaUniforms.uCameraPos.value.copy(cam.position);
    }
    if (this.skyUniforms) this.skyUniforms.uTime.value = this.elapsed;
    this.terrainTimeUniform.value = this.elapsed;
    if (this.heatHazeUniforms) {
      this.heatHazeUniforms.uTime.value = this.elapsed;
      this.heatHazeUniforms.uCameraPos.value.copy(cam.position);
    }

    // Secondary chain-reaction magma blasts erupting across Moff Seerdon's collapsed caldera core below!
    this.outroBlastAcc += dt;
    if (this.outroBlastAcc >= 0.62 && t < 4.6) {
      this.outroBlastAcc = 0;
      const bx = (this.rnd() - 0.5) * 140;
      const bz = CALDERA_Z + (this.rnd() - 0.5) * 140;
      const by = 24 + this.rnd() * 44;
      _v3.set(bx, by, bz);
      this.game.fx.explosion(_v3, 2.6);
      this.game.audio.spaceExplosion(1.3, _v3);
    }

    if (ship) {
      const climbU = clamp(t / 5.2, 0, 1);
      const sx = Math.sin(t * 0.35) * 14;
      const sy = lerp(142, 238, climbU);
      const sz = lerp(CALDERA_Z + 110, CALDERA_Z - 260, climbU);
      ship.pos.set(sx, sy, sz);
      _q1.setFromEuler(new THREE.Euler(-0.18, Math.PI, -0.10, 'YXZ'));
      ship.q.copy(_q1);
      ship.sfoilTarget = t > 4.4 ? 0 : 1; // fold S-foils at 4.4s in preparation for hyperspace jump!
      ship.boosting = t > 4.7;
      ship.speed = t > 4.9 ? 360 : 118;
      ship.throttle = 1.0;
      ship.sync();
      this.game.player.pos.copy(ship.pos);

      for (const wm of this.wingmen) {
        wm.pos.set(sx + wm.offset.x * 0.85, sy + wm.offset.y * 0.8, sz + 14);
        wm.group.position.copy(wm.pos);
        wm.group.quaternion.copy(ship.q);
        wm.group.visible = !this.outroJumped;
        this.syncWingmanFoils(wm, t > 4.4 ? 0 : 1, dt);
      }

      if (!this.outroJumped && t >= 4.95) {
        this.outroJumped = true;
        ship.group.visible = false;
        this.game.fx.flash(ship.pos, 0xb8f6ff, 34, 0.55);
        this.game.fx.burst(ship.pos, 0x74ecff, 56, 44, { life: 0.75, gravity: 0 });
        this.game.audio.hyperspaceJump();
        this.game.hud.flare('#b8f4ff', 0.82, 0.5, 0.5, 0.45);
      }

      cam.fov = 56;
      cam.updateProjectionMatrix();
      if (t < 2.6) {
        // Shot 1: Sweeping heroic angle looking past the climbing Rogue Squadron formation down onto the burning caldera!
        const u = t / 2.6;
        cam.position.set(sx + lerp(16, 22, u), sy + lerp(6, 11, u), sz - lerp(22, 10, u));
        cam.lookAt(sx * 0.5, sy - 16, CALDERA_Z);
      } else {
        // Shot 2: Rear-quarter orbital climb framing Rogue Squadron's S-foils folding & jumping to lightspeed!
        const anchorZ = this.outroJumped ? lerp(CALDERA_Z + 110, CALDERA_Z - 260, 4.95 / 5.2) : sz;
        const anchorY = this.outroJumped ? lerp(142, 238, 4.95 / 5.2) : sy;
        cam.position.set(sx - 9, anchorY - 2.5, anchorZ + 22);
        cam.lookAt(sx, anchorY + 4, anchorZ - 80);
      }
    }

    const skip =
      t > 0.45 &&
      (inp.pressed('Space') ||
        inp.pressed('Enter') ||
        inp.pressed('Escape') ||
        inp.mousePressed(0) ||
        inp.padPressed(PAD.A) ||
        inp.padPressed(PAD.START));

    if (t >= 5.75 || skip) {
      if (ship) ship.group.visible = true;
      this.finishSullustVictory();
    }
  }

  private updateWingmen(dt: number, playerPos: THREE.Vector3, playerFwd: THREE.Vector3): void {
    const right = _v1.crossVectors(playerFwd, _up).normalize();
    for (const wm of this.wingmen) {
      if (wm.sfoilOpen < 1) this.syncWingmanFoils(wm, 1, dt);
      const goal = _v2
        .copy(playerPos)
        .addScaledVector(right, wm.offset.x)
        .addScaledVector(_up, wm.offset.y)
        .addScaledVector(playerFwd, wm.offset.z);
      const gFloor = Math.max(LAVA_Y + 18, sullustHeightAt(goal.x, goal.z) + 16);
      if (goal.y < gFloor) goal.y = gFloor;

      wm.pos.lerp(goal, 1 - Math.exp(-3.4 * dt));
      wm.group.position.copy(wm.pos);
      _v3.copy(wm.pos).addScaledVector(playerFwd, 30);
      wm.group.lookAt(_v3);

      wm.fireCD -= dt;
      if (wm.fireCD <= 0) {
        wm.fireCD = 0.75 + this.rnd() * 0.65;
        const tgt = this.bestTarget(wm.pos, playerFwd, 850, 0.35);
        if (tgt) {
          this.spawnMissionBolt(wm.pos, tgt.pos, 420, 7, true);
        }
      }
    }
  }

  private updateEnemies(dt: number, playerPos: THREE.Vector3): void {
    for (const e of this.enemies) {
      // Toppling walker animation
      if (!e.alive) {
        if (e.fallT !== undefined && e.fallT > 0 && e.fallT < 1.2) {
          e.fallT += dt;
          e.group.rotation.z = Math.min(1.38, e.fallT * 1.25);
          e.group.position.y -= dt * 2.2;
        }
        continue;
      }
      if (!e.active) continue;

      if (e.spinPart) {
        e.spinPart.rotation.y += dt * (e.kind === 'canyon_radar' ? 1.35 : 2.2);
      }

      if (e.kind === 'canyon_radar' || e.kind === 'shield_transmitter' || e.kind === 'magma_reactor') {
        continue;
      }

      if (e.kind === 'turret' || e.kind === 'atat' || e.kind === 'atst' || e.kind === 'probe') {
        const d = e.target.pos.distanceTo(playerPos);
        if (e.kind === 'probe') {
          e.pos.y = e.spawnPos.y + Math.sin(this.elapsed * 2.1 + e.phase) * 3.5;
          e.group.position.copy(e.pos);
          e.target.pos.copy(e.pos);
        } else if (e.kind === 'atst' && e.atstHead) {
          const yaw = Math.atan2(playerPos.x - e.pos.x, playerPos.z - e.pos.z) - e.group.rotation.y;
          e.atstHead.rotation.y = clamp(yaw, -1.2, 1.2);
        }
        if (d < 880) {
          e.fireCD -= dt;
          if (e.fireCD <= 0) {
            e.fireCD = e.kind === 'atat' ? 1.25 : e.kind === 'turret' ? 1.45 : 1.75;
            this.spawnMissionBolt(e.target.pos, playerPos, 320, e.kind === 'atat' ? 8 : 5.5, false);
          }
        }
        continue;
      }

      if (e.kind === 'escape_shuttle') {
        // Stage 4: Unfold Lambda trihedral wings & climb northward toward ESCAPE_Z / ESCAPE_Y!
        if (e.shuttleFoils && e.shuttleFoilOpen !== undefined && e.shuttleFoilOpen < 1) {
          e.shuttleFoilOpen = Math.min(1, e.shuttleFoilOpen + dt * 0.75);
          for (const fp of e.shuttleFoils) {
            const ax = fp.axis ?? 'z';
            fp.group.rotation[ax] = lerp(fp.closedAngle, fp.openAngle, smoothstep(0, 1, e.shuttleFoilOpen));
          }
        }
        const goal = _v1.set(e.spawnPos.x * 0.45, ESCAPE_Y, ESCAPE_Z);
        _v2.copy(goal).sub(e.pos).normalize();
        const shuttleSpd = 32; // ~48 seconds flight window from northern caldera docks to orbital jump ceiling!
        e.vel.copy(_v2).multiplyScalar(shuttleSpd);
        e.pos.addScaledVector(e.vel, dt);
        e.target.pos.copy(e.pos);
        e.group.position.copy(e.pos);
        _v3.copy(e.pos).add(_v2);
        e.group.lookAt(_v3);

        // Rear defensive laser fire if player closes in
        if (e.pos.distanceTo(playerPos) < 560) {
          e.fireCD -= dt;
          if (e.fireCD <= 0) {
            e.fireCD = 1.65;
            this.spawnMissionBolt(e.pos, playerPos, 330, 5, false);
          }
        }
        continue;
      }

      // Airborne TIE Fighter / TIE Bomber / TIE Interceptor patrol & dogfight AI
      const anchor =
        this.stage === 0 ? playerPos :
        this.stage === 3 ? _v1.set(0, 210, CALDERA_Z - 760) :
        this.corePos;
      const orbitR = e.kind === 'tie_bomber' ? 230 : 185;
      const ang = this.elapsed * (e.kind === 'tie_interceptor' ? 0.58 : 0.44) + e.phase;
      const desired = _v2.set(
        lerp(anchor.x, playerPos.x, 0.48) + Math.cos(ang) * orbitR,
        Math.max(LAVA_Y + 62, lerp(anchor.y, playerPos.y, 0.55) + Math.sin(ang * 1.7) * 28),
        lerp(anchor.z, playerPos.z, 0.48) + Math.sin(ang) * orbitR,
      );
      const gH = sullustHeightAt(desired.x, desired.z) + 34;
      if (desired.y < gH) desired.y = gH;

      _v3.copy(desired).sub(e.pos);
      const spd = e.kind === 'tie_interceptor' ? 116 : e.kind === 'tie_bomber' ? 86 : 102;
      if (_v3.lengthSq() > 1) _v3.normalize().multiplyScalar(spd);
      e.vel.lerp(_v3, 1 - Math.exp(-2.4 * dt));
      e.pos.addScaledVector(e.vel, dt);
      e.target.pos.copy(e.pos);
      e.group.position.copy(e.pos);
      if (e.vel.lengthSq() > 4) {
        e.group.lookAt(_v1.copy(e.pos).add(e.vel));
      }

      const dPlayer = e.pos.distanceTo(playerPos);
      if (dPlayer < 720) {
        e.fireCD -= dt;
        if (e.fireCD <= 0) {
          e.fireCD = e.kind === 'tie_interceptor' ? 1.05 : 1.35 + this.rnd() * 0.5;
          _v1.copy(e.vel).normalize();
          const toP = _v2.copy(playerPos).sub(e.pos).normalize();
          if (_v1.dot(toP) > 0.32) {
            this.spawnMissionBolt(e.pos, playerPos, 360, 5.0, false);
          }
        }
      }
    }
  }

  private spawnMissionBolt(from: THREE.Vector3, targetPos: THREE.Vector3, speed: number, damage: number, fromAlly: boolean): void {
    const dir = _v3.copy(targetPos).sub(from);
    if (dir.lengthSq() < 1) return;
    dir.normalize();
    if (!fromAlly) {
      dir.x += (this.rnd() - 0.5) * 0.055;
      dir.y += (this.rnd() - 0.5) * 0.055;
      dir.z += (this.rnd() - 0.5) * 0.055;
      dir.normalize();
    }
    const mesh = new THREE.Mesh(
      this.enemyBoltGeo,
      fromAlly ? this.allyRedMat : this.rnd() < 0.18 ? this.enemyOrangeMat : this.enemyGreenMat,
    );
    mesh.position.copy(from).addScaledVector(dir, 5);
    mesh.lookAt(_v1.copy(mesh.position).add(dir));
    this.boltGroup.add(mesh);
    this.bolts.push({
      mesh,
      pos: mesh.position.clone(),
      vel: dir.clone().multiplyScalar(speed),
      life: 2.6,
      damage,
      fromAlly,
    });
  }

  private updateBolts(dt: number): void {
    const ship = this.game.activeShip;
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      b.pos.addScaledVector(b.vel, dt);
      b.mesh.position.copy(b.pos);

      let remove = b.life <= 0 || b.pos.y <= Math.max(LAVA_Y, sullustHeightAt(b.pos.x, b.pos.z));
      if (!remove) {
        if (b.fromAlly) {
          for (const e of this.enemies) {
            if (!e.alive || !e.active || e.isObjective) continue;
            if (b.pos.distanceToSquared(e.target.pos) <= (e.radius + 3.5) * (e.radius + 3.5)) {
              this.damageEnemy(e, b.damage, false, b.pos, false);
              remove = true;
              break;
            }
          }
        } else if (ship && ship.state === 'flying' && b.pos.distanceToSquared(ship.pos) <= 5.2 * 5.2) {
          ship.damage(b.damage);
          this.game.fx.burst(b.pos, 0x70e4ff, 10, 6, { life: 0.25, gravity: 0 });
          remove = true;
        }
      }

      if (remove) {
        this.boltGroup.remove(b.mesh);
        this.bolts.splice(i, 1);
      }
    }
  }

  private clearBolts(): void {
    for (const b of this.bolts) this.boltGroup.remove(b.mesh);
    this.bolts.length = 0;
  }

  private activateStage(nextStage: number): void {
    this.stage = nextStage;
    for (const e of this.enemies) {
      if (e.alive && e.stageReq <= nextStage) {
        e.active = true;
        e.group.visible = true;
      }
    }
  }

  private evaluateStageProgression(): void {
    if (this.completed || this.failed) return;

    if (this.stage === 0) {
      const radarsLeft = this.enemies.filter((e) => e.kind === 'canyon_radar' && e.alive).length;
      if (radarsLeft === 0) {
        this.activateStage(1);
        this.game.hud.toast('Canyon perimeter breached - Destroy the 6 Geothermal Shield Transmitters!', '#ffb258');
      }
    } else if (this.stage === 1) {
      const transLeft = this.enemies.filter((e) => e.kind === 'shield_transmitter' && e.alive).length;
      if (transLeft === 0) {
        if (this.shieldDomeMesh) {
          this.shieldDomeMesh.visible = false;
          this.game.fx.explosion(this.corePos, 3.4);
          this.game.audio.spaceExplosion(2.2, this.corePos);
        }
        this.activateStage(2);
        this.game.audio.playAckbarVoice('ackbar_sullust_shield_down');
        this.game.hud.toast('ADMIRAL ACKBAR: Magma shield down - Destroy the 4 Geothermal Capacitors!', '#ff7842');
      }
    } else if (this.stage === 2) {
      const reactorsLeft = this.enemies.filter((e) => e.kind === 'magma_reactor' && e.alive).length;
      if (reactorsLeft === 0) {
        if (this.centralSpireIntact) this.centralSpireIntact.visible = false;
        if (this.centralSpireWreck) this.centralSpireWreck.visible = true;
        this.game.fx.explosion(this.corePos, 4.5);
        this.game.fx.explosion(new THREE.Vector3(0, 78, CALDERA_Z), 3.8);
        this.game.debris?.burst(this.corePos, 16, 1.8, 65);
        this.game.audio.spaceExplosion(2.6, this.corePos);
        this.activateStage(3);
        this.game.hud.toast('Geothermal Core destroyed - Intercept the 3 escaping Imperial Lambda Shuttles!', '#ffd84f');
      }
    } else if (this.stage === 3) {
      const shuttles = this.enemies.filter((e) => e.kind === 'escape_shuttle' && e.alive);
      for (const sh of shuttles) {
        if (sh.pos.z <= ESCAPE_Z + 15 || sh.pos.y >= ESCAPE_Y - 6) {
          this.failed = true;
          this.failReason = `${sh.name} reached the upper atmosphere and jumped to hyperspace with Moff Seerdon's capacitor cores.`;
          this.onComplete?.();
          return;
        }
      }
      if (shuttles.length === 0) {
        this.beginOutroCutscene();
      }
    }
  }

  // ============================================================================
  // 4. Combat Damage, Lock-On, Lead Reticle, Radar Contacts & HUD Objective API
  // ============================================================================

  checkBoltHit(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (this.phase !== 'combat' || b.team !== 'player') return false;

    // Active Caldera Deflector Shield blocks shots aimed into the central core during Stages 1 & 2!
    if (this.stage < 2 && this.shieldDomeMesh?.visible) {
      const dDome = distPointSeg3(this.shieldDomeMesh.position, from, to).d;
      if (dDome < 132 && to.y > 16) {
        this.game.fx.burst(to, 0xff7830, 14, 9, { life: 0.28, gravity: 0 });
        if (this.shieldDomeUniforms) this.shieldDomeUniforms.uHitT.value = 1.0;
        if (this.shieldHitToastCD <= 0) {
          this.shieldHitToastCD = 2.4;
          this.game.hud.toast('Target shielded - destroy the 6 Geothermal Transmitter Towers!', '#ff9248');
        }
        return true;
      }
    }

    const extra = b.kind === 'missile' ? 12.0 : 4.0;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      if (distPointSeg3(e.target.pos, from, to).d <= e.radius + extra) {
        if (b.kind === 'missile') {
          this.checkMissileHit(e.target.pos, 30, b.damage, to);
          this.game.fx.explosion(e.target.pos, 1.7);
        } else {
          this.damageEnemy(e, b.damage, true, to, false);
        }
        return true;
      }
    }
    return false;
  }

  checkMissileHit(pos: THREE.Vector3, radius: number, damage: number, hitPoint?: THREE.Vector3): boolean {
    let hitAny = false;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      if (pos.distanceTo(e.target.pos) <= e.radius + radius) {
        this.damageEnemy(e, damage, true, hitPoint ?? pos, true);
        hitAny = true;
      }
    }
    return hitAny;
  }

  private damageEnemy(
    e: SullustEnemy,
    dmg: number,
    creditPlayer: boolean,
    hitPoint?: THREE.Vector3,
    overkill = false,
  ): void {
    if (!e.alive) return;
    e.hp -= dmg;
    this.game.fx.burst(hitPoint ?? e.target.pos, e.isObjective ? 0xff9438 : 0x80dcff, 8, 7, { life: 0.22, gravity: 0 });

    const isAirShip =
      e.kind === 'tie_fighter' ||
      e.kind === 'tie_interceptor' ||
      e.kind === 'tie_bomber' ||
      e.kind === 'escape_shuttle';

    if (e.hp <= 0 || (e.kind === 'tie_fighter' && creditPlayer && e.hp <= e.maxHp * 0.25 && this.rnd() < 0.35)) {
      e.hp = 0;
      e.alive = false;
      e.target.alive = false;
      if (creditPlayer) this.kills++;
      if (e.isObjective) this.objectivesDestroyed++;
      if (e.conduitBeam) e.conduitBeam.visible = false;

      if (e.kind === 'atat' || e.kind === 'atst') {
        e.fallT = 0.01;
        this.game.fx.explosion(e.target.pos, e.kind === 'atst' ? 2.0 : 2.9);
        this.game.debris?.burst(e.target.pos, 8, 1.2, 46);
        this.game.audio.spaceExplosion(1.7, e.target.pos);
      } else if (isAirShip && this.game.crashes) {
        e.group.visible = false;
        const crashVariant: ShipVariant =
          e.kind === 'escape_shuttle'
            ? 'lambda'
            : e.kind === 'tie_interceptor'
              ? 'tie_interceptor'
              : e.kind === 'tie_bomber'
                ? 'tie_bomber'
                : 'tie_fighter';
        this.game.crashes.spawn({
          variant: crashVariant,
          pos: e.pos,
          quat: e.group.quaternion,
          vel: e.vel.lengthSq() > 4 ? e.vel : new THREE.Vector3(0, -12, -55),
          hitPoint,
          overkill,
          inSpace: false,
          floorAt: (x, z) => Math.max(LAVA_Y, sullustHeightAt(x, z)),
        });
        if (e.kind === 'escape_shuttle') {
          this.game.hud.toast(`${e.name} destroyed!`, '#ffd84f');
        }
      } else {
        e.group.visible = false;
        this.game.fx.explosion(e.target.pos, e.isObjective ? 2.6 : 1.5);
        this.game.debris?.burst(e.target.pos, e.isObjective ? 10 : 5, e.isObjective ? 1.25 : 0.75, 48);
        this.game.audio.spaceExplosion(e.isObjective ? 1.8 : 1.2, e.target.pos);
        if (e.isObjective) {
          this.game.hud.toast(`${e.name} destroyed!`, '#ffb85c');
        }
      }
    }
  }

  bestTarget(pos: THREE.Vector3, fwd: THREE.Vector3, maxRange = 2100, minDot = 0.22): SpaceTarget | null {
    if (this.phase !== 'combat') return null;
    let best: SpaceTarget | null = null;
    let bestScore = -Infinity;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      const to = _v1.copy(e.target.pos).sub(pos);
      const d = to.length();
      if (d > maxRange || d < 12) continue;
      const dot = to.dot(fwd) / d;
      if (dot < minDot) continue;
      const objBonus = e.isObjective && e.stageReq === this.stage ? 0.34 : 0;
      const score = dot * 2.0 - d / maxRange + objBonus;
      if (score > bestScore) {
        bestScore = score;
        best = e.target;
      }
    }
    return best;
  }

  leadPoint(
    pos: THREE.Vector3,
    fwd: THREE.Vector3,
    boltSpeed: number,
  ): { target: SpaceTarget; point: THREE.Vector3; angle: number } | null {
    if (this.phase !== 'combat') return null;
    const t = this.bestTarget(pos, fwd, 1650, 0.48);
    if (!t) return null;
    const e = this.enemies.find((x) => x.target === t);
    const dist = pos.distanceTo(t.pos);
    const pt = t.pos.clone();
    if (e) pt.addScaledVector(e.vel, dist / Math.max(120, boltSpeed));
    const dir = pt.clone().sub(pos).normalize();
    return { target: t, point: pt, angle: Math.acos(clamp(fwd.dot(dir), -1, 1)) };
  }

  getEnemyTargets(): SpaceTarget[] {
    if (!this.active || this.phase !== 'combat') return [];
    const out: SpaceTarget[] = [];
    for (const e of this.enemies) if (e.alive && e.active) out.push(e.target);
    return out;
  }

  visitEnemyShips(cb: (pos: THREE.Vector3, vel: THREE.Vector3, hitRadius: number, chasingPlayer: boolean) => void): void {
    if (!this.active || this.phase !== 'combat') return;
    for (const e of this.enemies) {
      if (!e.alive || !e.active || e.isObjective || e.kind === 'atat') continue;
      cb(e.target.pos, e.vel, e.radius, e.vel.lengthSq() > 25);
    }
  }

  getRadarContacts(): SpaceRadarContact[] {
    if (this.phase !== 'combat') return [];
    const list: SpaceRadarContact[] = [];
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      list.push({
        pos: e.target.pos,
        team: e.isObjective && e.stageReq === this.stage ? 'capital' : 'enemy',
        name: e.name,
      });
    }
    for (const wm of this.wingmen) {
      list.push({ pos: wm.pos, team: 'ally', name: wm.name });
    }
    return list;
  }

  private nearestStageObjectivePos(refPos: THREE.Vector3): THREE.Vector3 | null {
    let best: THREE.Vector3 | null = null;
    let bestD = Infinity;
    for (const e of this.enemies) {
      if (!e.alive || !e.active || !e.isObjective || e.stageReq !== this.stage) continue;
      const d = refPos.distanceToSquared(e.target.pos);
      if (d < bestD) {
        bestD = d;
        best = e.target.pos;
      }
    }
    return best;
  }

  getObjective(): SullustObjective {
    const effTime = this.combatTime > 0 ? this.combatTime : this.elapsed;
    if (this.phase === 'hangar' || this.phase === 'hangar_launch') {
      return {
        inHangar: this.phase === 'hangar',
        launching: this.phase === 'hangar_launch',
        stage: 0,
        totalStages: 4,
        title: 'Rebel Hangar Bay - Select Starfighter',
        detail: 'Choose your Rebel craft and launch Raid on Sullust',
        waypoint: null,
        completed: false,
        failed: false,
        failReason: '',
        kills: 0,
        deaths: 0,
        medal: this.medal,
        objectivesDestroyed: 0,
        shuttlesRemaining: 3,
        escapePct: 0,
        elapsed: effTime,
      };
    }

    const refPos = this.game.activeShip?.pos ?? this.corePos;

    if (this.completed) {
      return {
        inHangar: false,
        launching: false,
        stage: 4,
        totalStages: 4,
        title: 'Imperial Geothermal Facility Destroyed',
        detail: `All 3 Imperial Shuttles Intercepted | Kills: ${this.kills}`,
        waypoint: null,
        completed: true,
        failed: false,
        failReason: '',
        kills: this.kills,
        deaths: this.deaths,
        medal: this.medal,
        objectivesDestroyed: this.objectivesDestroyed,
        shuttlesRemaining: 0,
        escapePct: 0,
        elapsed: effTime,
      };
    }

    if (this.failed) {
      return {
        inHangar: false,
        launching: false,
        stage: this.stage,
        totalStages: 4,
        title: 'Imperial Supply Shuttle Escaped - Mission Failed',
        detail: this.failReason || 'An Imperial Lambda Shuttle escaped Sullust.',
        waypoint: null,
        completed: false,
        failed: true,
        failReason: this.failReason,
        kills: this.kills,
        objectivesDestroyed: this.objectivesDestroyed,
        shuttlesRemaining: this.enemies.filter((e) => e.kind === 'escape_shuttle' && e.alive).length,
        escapePct: 100,
        elapsed: this.elapsed,
      };
    }

    if (this.stage === 0) {
      const left = this.enemies.filter((e) => e.kind === 'canyon_radar' && e.alive).length;
      return {
        inHangar: false,
        launching: false,
        stage: 0,
        totalStages: 4,
        title: `Destroy Canyon Radar Outposts (${4 - left}/4)`,
        detail: `Fly low through Sullust Lava Canyon | Outposts left: ${left} | Kills: ${this.kills}`,
        waypoint: this.nearestStageObjectivePos(refPos),
        completed: false,
        failed: false,
        failReason: '',
        kills: this.kills,
        objectivesDestroyed: this.objectivesDestroyed,
        shuttlesRemaining: 3,
        escapePct: 0,
        elapsed: this.elapsed,
      };
    }

    if (this.stage === 1) {
      const left = this.enemies.filter((e) => e.kind === 'shield_transmitter' && e.alive).length;
      return {
        inHangar: false,
        launching: false,
        stage: 1,
        totalStages: 4,
        title: `Disable Caldera Deflector Shield (${6 - left}/6 Transmitters)`,
        detail: `Sever plasma beams around Volcanic Caldera | Transmitters left: ${left} | Kills: ${this.kills}`,
        waypoint: this.nearestStageObjectivePos(refPos),
        completed: false,
        failed: false,
        failReason: '',
        kills: this.kills,
        objectivesDestroyed: this.objectivesDestroyed,
        shuttlesRemaining: 3,
        escapePct: 0,
        elapsed: this.elapsed,
      };
    }

    if (this.stage === 2) {
      const left = this.enemies.filter((e) => e.kind === 'magma_reactor' && e.alive).length;
      return {
        inHangar: false,
        launching: false,
        stage: 2,
        totalStages: 4,
        title: `Destroy Geothermal Magma Capacitors (${4 - left}/4)`,
        detail: `Shield down - strike the central Caldera Core | Reactors left: ${left} | Kills: ${this.kills}`,
        waypoint: this.nearestStageObjectivePos(refPos) ?? this.corePos,
        completed: false,
        failed: false,
        failReason: '',
        kills: this.kills,
        objectivesDestroyed: this.objectivesDestroyed,
        shuttlesRemaining: 3,
        escapePct: 0,
        elapsed: this.elapsed,
      };
    }

    // Stage 3 (4th & final phase): Intercept 3 escaping Lambda Shuttles!
    const shuttles = this.enemies.filter((e) => e.kind === 'escape_shuttle' && e.alive);
    let maxEscape = 0;
    for (const sh of shuttles) {
      const pZ = (sh.spawnPos.z - sh.pos.z) / Math.max(1, sh.spawnPos.z - ESCAPE_Z);
      const pY = (sh.pos.y - sh.spawnPos.y) / Math.max(1, ESCAPE_Y - sh.spawnPos.y);
      maxEscape = Math.max(maxEscape, clamp(Math.round(Math.max(pZ, pY) * 100), 0, 100));
    }
    return {
      inHangar: false,
      launching: false,
      stage: 3,
      totalStages: 4,
      title: `Intercept Escaping Lambda Shuttles (${shuttles.length} Left)`,
      detail: `Lead Shuttle Escape Vector ${maxEscape}% | Stop all 3 before hyperspace | Kills: ${this.kills}`,
      waypoint: this.nearestStageObjectivePos(refPos),
      completed: false,
      failed: false,
      failReason: '',
      kills: this.kills,
      objectivesDestroyed: this.objectivesDestroyed,
      shuttlesRemaining: shuttles.length,
      escapePct: maxEscape,
      elapsed: this.elapsed,
    };
  }
}
