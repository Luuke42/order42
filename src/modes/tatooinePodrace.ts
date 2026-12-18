import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Game } from '../game';
import type { InputLike } from '../core/input';
import { clamp, damp, lerp, mulberry32, smoothstep } from '../core/math';
import { getPodracerSpec, HoverCraft, PODRACER_ROSTER, Podracer, PodracerId } from '../vehicles/hover';
import {
  getTerrainNormalUniform,
  getTerrainPhotoUniform,
  getTerrainRoughnessUniform,
} from '../world/terrainTextures';
import { cloneFotgModel, loadFotgModel, preloadFotgForMap } from '../entities/fotgModels';
import { clonePodracerParts, cloneTrackProp, preloadPodracerAssets, preloadTrackAssets } from '../entities/podracerModels';
import { cloneEnvKit, getEnvKitBounds, preloadEnvKitsForMap } from '../world/envPhotogrammetry';
import { applyPbrSurface } from '../world/pbrMaterials';

export type PodraceCircuitId = 'boonta_eve' | 'malastare_100';

export interface PodraceCircuitMeta {
  id: PodraceCircuitId;
  name: string;
  planet: string;
  subtitle: string;
  stats: string;
  lengthKm: string;
  accent: string;
  image: string;
  galaxyFocus: 'tatooine' | 'malastare';
}

const TATOOINE_SUN_DIR = new THREE.Vector3(225, 210, 415).normalize();

export const PODRACE_CIRCUITS: PodraceCircuitMeta[] = [
  {
    id: 'boonta_eve',
    name: 'Boonta Eve Classic',
    planet: 'Tatooine',
    subtitle: "Mos Espa Arena / Beggar's Canyon / Laguna Cave",
    stats: '9.4 km Technical Loop | Binary Suns | Tight Canyon Switchbacks',
    lengthKm: '9.4 km',
    accent: '#ffbf5e',
    image: 'assets/maps/tatooine.jpg',
    galaxyFocus: 'tatooine',
  },
  {
    id: 'malastare_100',
    name: 'Malastare 100',
    planet: 'Malastare',
    subtitle: 'Dug Speedway / Methane Lake / Emerald Basalt Gorge',
    stats: '8.8 km High-Speed Circuit | Glowing Methane Basin | Viaduct Hairpins',
    lengthKm: '8.8 km',
    accent: '#46f0b0',
    image: 'assets/maps/malastare.jpg',
    galaxyFocus: 'malastare',
  },
];

export interface PodraceRivalStanding {
  name: string;
  isPlayer: boolean;
  place: number;
  progressPct: number;
  gapMeters: number;
  finished: boolean;
  finishTime: number;
  accent: string;
  hpPct: number;
  destroyed: boolean;
}

export interface PodraceP2Status {
  podId: PodracerId;
  name: string;
  accent: string;
  place: number;
  progressPct: number;
  speedKmh: number;
  boostPct: number;
  heatPct: number;
  hullPct: number;
  onFire: boolean;
  repairing: boolean;
  destroyed: boolean;
  finished: boolean;
  finishTime: number;
}

export interface PodraceStatus {
  active: boolean;
  splitscreen?: boolean;
  countdown: number; // > 0 during 3-2-1, <= 0 when racing
  goFlashT: number;
  elapsed: number;
  place: number; // 1..4
  lap: number;
  totalLaps: number;
  totalRacers: number;
  progressPct: number; // 0..100
  sectorName: string;
  circuitId: PodraceCircuitId;
  circuitName: string;
  planetName: string;
  lengthKm: string;
  finished: boolean;
  finishTime: number;
  standings: PodraceRivalStanding[];
  inCave?: boolean;
  p2?: PodraceP2Status;
}

interface TrackSample {
  s: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  nx: number; // right-hand horizontal normal (+nx, +nz)
  nz: number;
  halfWidth: number;
  curvature: number; // signed rad/m horizontal curvature (R = 1 / |curvature|)
  canyonWallH: number;
  wallSlopeOut: number;
  inCave: number; // 0 = open sky, 1 = enclosed subterranean cavern
}

interface HazardPillar {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
  label: string;
  isPinch?: boolean;
}

interface TrackJumpRamp {
  name: string;
  startS: number;
  endS: number;
  len: number;
  height: number;
  launchVy: number;
  halfWidth: number;
  latOffset: number;
  shortcutIdx: number; // -1 = main track, >= 0 = shortcut branch
}

interface TrackShortcut {
  name: string;
  startS: number;
  endS: number;
  mainLen: number;
  branchLen: number;
  entrySide: -1 | 1;
  exitSide: -1 | 1;
  samples: TrackSample[];
}

interface AIRacer {
  id: string;
  name: string;
  accent: string;
  group: THREE.Group;
  chassis: THREE.Group;
  nacelleL: THREE.Group;
  nacelleR: THREE.Group;
  fanL: THREE.Object3D;
  fanR: THREE.Object3D;
  plumeL: THREE.Group;
  plumeR: THREE.Group;
  airFlaps: THREE.Object3D[];
  binderLineA: THREE.Line;
  binderLineB: THREE.Line;
  binderPosA: Float32Array;
  binderPosB: Float32Array;
  binderBeam: THREE.Mesh;
  pos: THREE.Vector3;
  yaw: number;
  roll: number;
  pitch: number;
  s: number; // unwrapped distance in meters from s=0 start line
  speed: number;
  laneOffset: number;
  lateralVel: number;
  targetLane: number;
  laneTimer: number;
  basePace: number;
  cornerGripG: number;
  boostBurstT: number;
  boostCD: number;
  fanAngle: number;
  dustAcc: number;
  smokeAcc: number;
  hp: number;
  maxHp: number;
  destroyed: boolean;
  respawnT: number;
  hitCD: number;
  braking: number;
  finished: boolean;
  finishTime: number;
  shortcutIdx: number; // -1 = main track, >= 0 = active shortcut branch
  shortcutS: number;
  jumpY: number;
  jumpVy: number;
  rampCD: number;
}

const TARGET_CIRCUIT_LENGTH = 9400; // ~2:00 technical Boonta Eve Classic circuit
const SAMPLE_COUNT = 1600; // ~5.875 m spacing for silky-smooth tight hairpins & cave geometry
const GRID_CELL = 75;
const CAVE_START_FRAC = 0.515;
const CAVE_END_FRAC = 0.695;

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _q1 = new THREE.Quaternion();
const _e1 = new THREE.Euler();
const _cSky = new THREE.Color();
const _cGnd = new THREE.Color();
const _cFog = new THREE.Color();

let _sandTrackTex: THREE.CanvasTexture | null = null;
let _canyonRockTex: THREE.CanvasTexture | null = null;
let _canyonRockBump: THREE.CanvasTexture | null = null;
let _caveRockTex: THREE.CanvasTexture | null = null;
let _grandstandTex: THREE.CanvasTexture | null = null;
let _stuccoAdobeTex: THREE.CanvasTexture | null = null;
let _stuccoAdobeBump: THREE.CanvasTexture | null = null;
let _podMetalTex: THREE.CanvasTexture | null = null;
let _podMetalBump: THREE.CanvasTexture | null = null;
let _sunGlowTex: THREE.CanvasTexture | null = null;

const TATOOINE_GLSL_NOISE = `
  float tatHash2(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float tatNoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(tatHash2(i), tatHash2(i + vec2(1.0, 0.0)), f.x),
      mix(tatHash2(i + vec2(0.0, 1.0)), tatHash2(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float tatFbm2(vec2 p) {
    mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * tatNoise2(p);
      p = m * p * 2.03;
      a *= 0.5;
    }
    return v;
  }
`;

function injectWorldPosVaryings(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec3 vTatWorldPos;
      varying vec3 vTatWorldNorm;`,
    )
    .replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
      vec4 tatWp = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        tatWp = instanceMatrix * tatWp;
      #endif
      tatWp = modelMatrix * tatWp;
      vTatWorldPos = tatWp.xyz;
      mat3 tatNMat = mat3(modelMatrix);
      #ifdef USE_INSTANCING
        tatNMat = tatNMat * mat3(instanceMatrix);
      #endif
      vTatWorldNorm = normalize(tatNMat * objectNormal);`,
    );
}

/**
 * Photorealistic multi-scale world-space Tatooine desert sand shader:
 * Eliminates texture tiling with macro mineral variation, mid-scale drifts, 3D aeolian wind-ripple
 * normal perturbation, and quartz micro-grain roughness modulation while preserving full PBR shadows.
 */
function enhanceTatooineSandMaterial(mat: THREE.MeshStandardMaterial, isTrack: boolean): THREE.MeshStandardMaterial {
  const key = isTrack ? 'tatooine-sand-track-v4-pbr' : 'tatooine-sand-dune-v4-pbr';
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPhotoSand = getTerrainPhotoUniform('tatooine_sand');
    shader.uniforms.uPhotoSandN = getTerrainNormalUniform('tatooine_sand');
    shader.uniforms.uPhotoSandR = getTerrainRoughnessUniform('tatooine_sand');
    injectWorldPosVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPhotoSand;
        uniform sampler2D uPhotoSandN;
        uniform sampler2D uPhotoSandR;
        varying vec3 vTatWorldPos;
        varying vec3 vTatWorldNorm;
        ${TATOOINE_GLSL_NOISE}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec2 sw = vTatWorldPos.xz;
        float macroTone = tatFbm2(sw * 0.0055);
        float midDrift = tatFbm2(sw * 0.038 + vec2(3.7, -1.9));
        // Dual-scale rotated world-space photogrammetry desert sand & cracked hardpan clay (zero tiling!)
        mat2 tatRot = mat2(0.80, -0.60, 0.60, 0.80);
        vec3 photoNear = texture2D(uPhotoSand, sw * 0.058).rgb;
        vec3 photoMid  = texture2D(uPhotoSand, (tatRot * sw) * 0.0155 + vec2(0.37, 0.61)).rgb;
        vec3 photoSand = mix(photoNear, photoMid, 0.38);

        vec3 colPaleSand = vec3(1.04, 0.96, 0.84);
        vec3 colGolden   = vec3(0.96, 0.86, 0.72);
        vec3 colTerracotta = vec3(0.84, 0.68, 0.52);
        vec3 macroMod = mix(colTerracotta, colGolden, smoothstep(0.22, 0.65, macroTone));
        macroMod = mix(macroMod, colPaleSand, smoothstep(0.55, 0.88, midDrift) * 0.55);
        vec3 sandBase = photoSand * macroMod;
        ${
          isTrack
            ? `
        // Preserve subtle scorched turbine racing groove across track width while using pure photogrammetry sand/clay!
        float grooveShade = clamp(dot(diffuseColor.rgb, vec3(0.3333)) * 1.18, 0.72, 1.06);
        diffuseColor.rgb = sandBase * grooveShade * (0.95 + 0.08 * midDrift);
        `
            : `
        float slopeFade = clamp(1.0 - vTatWorldNorm.y, 0.0, 1.0);
        sandBase = mix(sandBase, sandBase * vec3(0.82, 0.68, 0.54), smoothstep(0.18, 0.58, slopeFade) * 0.55);
        diffuseColor.rgb = sandBase;
        `
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float tatSpark = tatNoise2(vTatWorldPos.xz * 7.5);
        float clayLum = dot(texture2D(uPhotoSand, vTatWorldPos.xz * 0.058).rgb, vec3(0.3333));
        float sandRMap = texture2D(uPhotoSandR, vTatWorldPos.xz * 0.058).g;
        roughnessFactor = clamp(mix(0.86 - clayLum * 0.14, sandRMap, 0.50) - smoothstep(0.84, 0.99, tatSpark) * 0.22, 0.42, 0.98);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec2 rUv = vTatWorldPos.xz;
          float rDrift = tatNoise2(rUv * 0.08);
          float rPh = dot(rUv, vec2(0.82, 0.57)) * 2.15 + rDrift * 3.6;
          float photoBump = dot(texture2D(uPhotoSand, rUv * 0.058).rgb, vec3(0.3333));
          float rH = (sin(rPh) + 0.25 * sin(rPh * 2.0)) * ${isTrack ? '0.014' : '0.036'}
                   + (photoBump - 0.5) * 0.065;
          vec3 surfPos = -vViewPosition;
          vec3 vSigmaX = dFdx(surfPos);
          vec3 vSigmaY = dFdy(surfPos);
          vec3 R1 = cross(vSigmaY, normal);
          vec3 R2 = cross(normal, vSigmaX);
          float fDet = dot(vSigmaX, R1);
          float dHx = clamp(dFdx(rH), -0.22, 0.22);
          float dHy = clamp(dFdy(rH), -0.22, 0.22);
          vec3 vGrad = sign(fDet) * (dHx * R1 + dHy * R2);
          normal = normalize(abs(fDet) * normal - vGrad);
          vec2 snXY = texture2D(uPhotoSandN, rUv * 0.058).xy * 2.0 - 1.0;
          normal = normalize(normal + (viewMatrix * vec4(vec3(snXY.x, 0.0, snXY.y), 0.0)).xyz * 0.28);
        }`,
      );
  };
  return mat;
}

function enhanceMalastareGroundMaterial(mat: THREE.MeshStandardMaterial, isTrack: boolean): THREE.MeshStandardMaterial {
  const key = isTrack ? 'malastare-slate-track-v3-pbr' : 'malastare-moss-ground-v3-pbr';
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPhotoBasalt = getTerrainPhotoUniform('sullust_basalt');
    shader.uniforms.uPhotoBasaltN = getTerrainNormalUniform('sullust_basalt');
    shader.uniforms.uPhotoBasaltR = getTerrainRoughnessUniform('sullust_basalt');
    injectWorldPosVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPhotoBasalt;
        uniform sampler2D uPhotoBasaltN;
        uniform sampler2D uPhotoBasaltR;
        varying vec3 vTatWorldPos;
        varying vec3 vTatWorldNorm;
        ${TATOOINE_GLSL_NOISE}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec2 sw = vTatWorldPos.xz;
          float nMac = tatFbm2(sw * 0.0065);
          float nMid = tatFbm2(sw * 0.048 + vec2(2.3, -4.1));
          mat2 mRot = mat2(0.80, -0.60, 0.60, 0.80);
          vec3 basNear = texture2D(uPhotoBasalt, sw * 0.055).rgb;
          vec3 basMid  = texture2D(uPhotoBasalt, (mRot * sw) * 0.015).rgb;
          float basDetail = clamp(dot(mix(basNear, basMid, 0.36), vec3(0.3333)) * 5.2, 0.42, 1.55);
          ${
            isTrack
              ? `
          vec3 slateDark = vec3(0.042, 0.052, 0.054);
          vec3 slateMid  = vec3(0.082, 0.100, 0.096);
          vec3 mossEdge  = vec3(0.048, 0.122, 0.072);
          vec3 roadTint = mix(slateDark, slateMid, smoothstep(0.24, 0.76, nMid));
          roadTint = mix(roadTint, mossEdge, smoothstep(0.62, 0.92, nMac) * 0.35);
          diffuseColor.rgb = roadTint * basDetail;
          `
              : `
          float slopeM = clamp(1.0 - vTatWorldNorm.y, 0.0, 1.0);
          vec3 basaltCol = vec3(0.026, 0.032, 0.036);
          vec3 jungleMoss = vec3(0.034, 0.112, 0.058);
          vec3 lushJade   = vec3(0.062, 0.172, 0.096);
          vec3 gCol = mix(jungleMoss, lushJade, smoothstep(0.28, 0.78, nMac * 0.65 + nMid * 0.35));
          gCol = mix(gCol, basaltCol, smoothstep(0.10, 0.36, slopeM));
          diffuseColor.rgb = gCol * basDetail;
          `
          }
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(mix(roughnessFactor, texture2D(uPhotoBasaltR, vTatWorldPos.xz * 0.055).g, 0.55), 0.36, 0.94);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec2 mnXY = texture2D(uPhotoBasaltN, vTatWorldPos.xz * 0.055).xy * 2.0 - 1.0;
          normal = normalize(normal + (viewMatrix * vec4(vec3(mnXY.x, 0.0, mnXY.y), 0.0)).xyz * 0.30);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // Subtle bioluminescent turquoise-emerald methane shore mist near y = 8.6 m
          float shoreGlow = 1.0 - smoothstep(0.0, 5.5, abs(vTatWorldPos.y - 9.0));
          totalEmissiveRadiance += vec3(0.04, 0.36, 0.24) * shoreGlow * 0.65;
        }`,
      );
  };
  return mat;
}

function enhanceMalastareBasaltMaterial(mat: THREE.MeshStandardMaterial, keySuffix = 'cliff'): THREE.MeshStandardMaterial {
  mat.customProgramCacheKey = () => `malastare-basalt-${keySuffix}`;
  mat.onBeforeCompile = (shader) => {
    injectWorldPosVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTatWorldPos;
        varying vec3 vTatWorldNorm;
        ${TATOOINE_GLSL_NOISE}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 wp = vTatWorldPos;
          float crag = tatFbm2(wp.xz * 0.045 + vec2(wp.y * 0.025));
          float strata = sin((wp.y + tatFbm2(wp.xz * 0.018) * 9.0) * 0.55);
          vec3 darkBasalt = vec3(0.018, 0.024, 0.028);
          vec3 slateRock  = vec3(0.046, 0.058, 0.062);
          vec3 emeraldMoss = vec3(0.038, 0.135, 0.068);
          vec3 col = mix(darkBasalt, slateRock, smoothstep(-0.35, 0.55, strata) * 0.65 + crag * 0.35);
          float upMoss = smoothstep(0.48, 0.86, vTatWorldNorm.y);
          col = mix(col, emeraldMoss, upMoss * 0.78);
          diffuseColor.rgb = col;
        }`,
      );
  };
  return mat;
}

/**
 * Photorealistic 3D world-space sedimentary sandstone shader for Beggar's Canyon walls, mesas, hoodoos & arches:
 * Warped horizontal geological strata, iron-oxide desert varnish seams, vertical erosion fractures, crevice AO,
 * and windblown sand dusting on upward-facing rock ledges.
 */
function enhanceTatooineRockMaterial(mat: THREE.MeshStandardMaterial, keySuffix = 'cliff'): THREE.MeshStandardMaterial {
  mat.customProgramCacheKey = () => `tatooine-rock-strata-v3-${keySuffix}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPhotoRock = getTerrainPhotoUniform('tatooine_sandstone');
    shader.uniforms.uPhotoSand = getTerrainPhotoUniform('tatooine_sand');
    injectWorldPosVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPhotoRock;
        uniform sampler2D uPhotoSand;
        varying vec3 vTatWorldPos;
        varying vec3 vTatWorldNorm;
        ${TATOOINE_GLSL_NOISE}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 wp = vTatWorldPos;
        vec3 aw = abs(vTatWorldNorm);
        vec2 rockUv = (aw.x > aw.z) ? wp.zy : wp.xy;
        mat2 rRot = mat2(0.80, -0.60, 0.60, 0.80);
        vec3 rockPhoto = mix(
          texture2D(uPhotoRock, rockUv * 0.038).rgb,
          texture2D(uPhotoRock, (rRot * rockUv) * 0.011 + vec2(0.41, 0.19)).rgb,
          0.36
        );

        float lateral = dot(wp.xz, vec2(0.73, -0.68));
        float warp = tatFbm2(wp.xz * 0.016) * 11.5 + tatFbm2(vec2(lateral * 0.08, wp.y * 0.05)) * 3.8;
        float strataY = wp.y + warp;
        float bedA = sin(strataY * 0.52);
        float bedB = sin(strataY * 1.45 + tatNoise2(wp.xz * 0.09) * 2.4);
        float fineBed = tatNoise2(vec2(strataY * 2.2, lateral * 0.14));

        vec3 rockBuff  = vec3(1.06, 0.96, 0.84);
        vec3 rockOchre = vec3(0.95, 0.82, 0.68);
        vec3 rockTerra = vec3(0.80, 0.62, 0.46);
        vec3 rockVarnish = vec3(0.48, 0.34, 0.24);

        vec3 strataMod = mix(rockOchre, rockBuff, smoothstep(-0.4, 0.55, bedA));
        strataMod = mix(strataMod, rockTerra, smoothstep(0.25, 0.85, bedB) * 0.60);
        float seamMask = smoothstep(0.86, 0.98, abs(sin(strataY * 0.88 + fineBed * 1.4)));
        strataMod = mix(strataMod, rockVarnish, seamMask * 0.55);

        vec3 strataCol = rockPhoto * strataMod;

        // Windblown photogrammetry golden sand resting naturally on upward-facing rock ledges
        float upDust = smoothstep(0.54, 0.88, vTatWorldNorm.y);
        vec3 ledgeSand = texture2D(uPhotoSand, wp.xz * 0.048).rgb;
        strataCol = mix(strataCol, ledgeSand, upDust * 0.78);

        diffuseColor.rgb = strataCol;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 wp = vTatWorldPos;
          float warp = tatNoise2(wp.xz * 0.02) * 6.0;
          float sY = wp.y + warp;
          float rockRelief = sin(sY * 1.45) * 0.14
                           + (tatFbm2(vec2((wp.x + wp.z) * 0.16, sY * 0.22)) - 0.5) * 0.28
                           + (tatNoise2(wp.xz * 0.85 + wp.y * 0.55) - 0.5) * 0.08;
          vec3 surfPos = -vViewPosition;
          vec3 vSigmaX = dFdx(surfPos);
          vec3 vSigmaY = dFdy(surfPos);
          vec3 R1 = cross(vSigmaY, normal);
          vec3 R2 = cross(normal, vSigmaX);
          float fDet = dot(vSigmaX, R1);
          float dHx = clamp(dFdx(rockRelief), -0.32, 0.32);
          float dHy = clamp(dFdy(rockRelief), -0.32, 0.32);
          vec3 vGrad = sign(fDet) * (dHx * R1 + dHy * R2);
          normal = normalize(abs(fDet) * normal - vGrad);
        }`,
      );
  };
  return mat;
}

/**
 * Welds duplicate vertices on a non-indexed BufferGeometry and displaces them with deterministic
 * 3D sedimentary sandstone strata & angular rock crags so boulders, mesas, and hoodoos look photogrammetric.
 */
function createSculptedSandstoneGeo(
  baseGeo: THREE.BufferGeometry,
  seed: number,
  cragAmp: number,
  strataSteps: number,
): THREE.BufferGeometry {
  const nonIndexed = baseGeo.index ? baseGeo.toNonIndexed() : baseGeo;
  const srcPos = nonIndexed.attributes.position as THREE.BufferAttribute;
  const vertMap = new Map<string, number>();
  const uniquePos: number[] = [];
  const indices: number[] = [];

  const hash3 = (x: number, y: number, z: number): number => {
    const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453;
    return h - Math.floor(h);
  };

  for (let i = 0; i < srcPos.count; i++) {
    const px = srcPos.getX(i);
    const py = srcPos.getY(i);
    const pz = srcPos.getZ(i);
    const key = `${Math.round(px * 10000)}_${Math.round(py * 10000)}_${Math.round(pz * 10000)}`;
    let idx = vertMap.get(key);
    if (idx === undefined) {
      idx = uniquePos.length / 3;
      vertMap.set(key, idx);

      const ang = Math.atan2(pz, px);
      const flute = Math.sin(ang * 5 + seed) * 0.08 + Math.cos(ang * 9 - seed * 1.7) * 0.05;
      const terrace = Math.sin(py * strataSteps + Math.sin(px * 2.3 + pz * 1.9) * 0.8) * (cragAmp * 0.45);
      const n = (hash3(Math.round(px * 3), Math.round(py * 3), Math.round(pz * 3)) - 0.5) * cragAmp;
      const radialScale = 1 + flute + terrace + n;

      uniquePos.push(px * radialScale, py * (1 + n * 0.25), pz * radialScale);
    }
    indices.push(idx);
  }
  if (nonIndexed !== baseGeo) nonIndexed.dispose();
  baseGeo.dispose();

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(uniquePos, 3));
  out.setIndex(indices);
  out.computeVertexNormals();
  return out;
}

function getStuccoAdobeTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  if (_stuccoAdobeTex && _stuccoAdobeBump) {
    return { map: _stuccoAdobeTex, bump: _stuccoAdobeBump };
  }
  const sz = 512;
  const c = document.createElement('canvas');
  const cb = document.createElement('canvas');
  c.width = c.height = sz;
  cb.width = cb.height = sz;
  const g = c.getContext('2d')!;
  const gb = cb.getContext('2d')!;
  const rnd = mulberry32(33108);

  g.fillStyle = '#e5d4b7';
  g.fillRect(0, 0, sz, sz);
  gb.fillStyle = '#808080';
  gb.fillRect(0, 0, sz, sz);

  // Hand-troweled Tunisian mud-brick adobe plaster mottling & sun-bleached limewash
  for (let i = 0; i < 3600; i++) {
    const x = rnd() * sz;
    const y = rnd() * sz;
    const w = 4 + rnd() * 24;
    const h = 3 + rnd() * 14;
    const warm = rnd() > 0.46;
    g.fillStyle = warm ? 'rgba(252,243,226,0.16)' : 'rgba(162,130,94,0.14)';
    g.fillRect(x, y, w, h);
    const bv = warm ? 142 : 112;
    gb.fillStyle = `rgba(${bv},${bv},${bv},0.25)`;
    gb.fillRect(x, y, w, h);
  }

  // Subtle coursed mud-brick block seams & rain/sand weathering streaks beneath plaster
  for (let row = 0; row < 16; row++) {
    const py = Math.round((row / 16) * sz);
    g.fillStyle = 'rgba(122,94,66,0.16)';
    g.fillRect(0, py, sz, 1.5);
    gb.fillStyle = 'rgba(58,58,58,0.35)';
    gb.fillRect(0, py, sz, 1.5);
  }
  const dustGrad = g.createLinearGradient(0, 0, 0, sz);
  dustGrad.addColorStop(0.0, 'rgba(255,248,236,0.10)');
  dustGrad.addColorStop(0.70, 'rgba(210,174,128,0.05)');
  dustGrad.addColorStop(1.0, 'rgba(168,124,78,0.34)');
  g.fillStyle = dustGrad;
  g.fillRect(0, 0, sz, sz);

  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;

  const tb = new THREE.CanvasTexture(cb);
  tb.wrapS = tb.wrapT = THREE.RepeatWrapping;
  tb.anisotropy = 8;

  _stuccoAdobeTex = t;
  _stuccoAdobeBump = tb;
  return { map: t, bump: tb };
}

function getSunGlowTex(): THREE.CanvasTexture {
  if (_sunGlowTex) return _sunGlowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const rg = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  rg.addColorStop(0, 'rgba(255,255,248,1)');
  rg.addColorStop(0.22, 'rgba(255,232,178,0.92)');
  rg.addColorStop(0.55, 'rgba(255,168,78,0.34)');
  rg.addColorStop(1, 'rgba(255,130,40,0)');
  g.fillStyle = rg;
  g.fillRect(0, 0, 128, 128);
  _sunGlowTex = new THREE.CanvasTexture(c);
  _sunGlowTex.colorSpace = THREE.SRGBColorSpace;
  return _sunGlowTex;
}

function getSandTrackTexture(): THREE.CanvasTexture {
  if (_sandTrackTex) return _sandTrackTex;
  const sz = 512;
  const c = document.createElement('canvas');
  c.width = c.height = sz;
  const g = c.getContext('2d')!;
  const rnd = mulberry32(19990519);

  g.fillStyle = '#d7b282';
  g.fillRect(0, 0, sz, sz);

  // Wind-rippled compacted desert hardpack, pebbles & racing streaks
  for (let i = 0; i < 3200; i++) {
    const x = rnd() * sz;
    const y = rnd() * sz;
    const w = 3 + rnd() * 22;
    const h = 2 + rnd() * 10;
    const v = 180 + Math.floor(rnd() * 54);
    g.fillStyle = `rgba(${v},${Math.floor(v * 0.82)},${Math.floor(v * 0.57)},0.22)`;
    g.fillRect(x, y, w, h);
  }
  for (let i = 0; i < 700; i++) {
    const x = rnd() * sz;
    const y = rnd() * sz;
    g.fillStyle = rnd() > 0.5 ? 'rgba(92,64,38,0.28)' : 'rgba(246,222,182,0.24)';
    g.fillRect(x, y, 2 + rnd() * 3, 2 + rnd() * 4);
  }

  // Twin scorched turbine racing grooves & drifted sand borders
  const lineGrad = g.createLinearGradient(0, 0, sz, 0);
  lineGrad.addColorStop(0.0, 'rgba(124, 82, 46, 0.52)');
  lineGrad.addColorStop(0.12, 'rgba(218, 180, 128, 0.0)');
  lineGrad.addColorStop(0.35, 'rgba(112, 82, 52, 0.22)');
  lineGrad.addColorStop(0.50, 'rgba(232, 198, 146, 0.08)');
  lineGrad.addColorStop(0.65, 'rgba(112, 82, 52, 0.22)');
  lineGrad.addColorStop(0.88, 'rgba(218, 180, 128, 0.0)');
  lineGrad.addColorStop(1.0, 'rgba(124, 82, 46, 0.52)');
  g.fillStyle = lineGrad;
  g.fillRect(0, 0, sz, sz);

  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  _sandTrackTex = t;
  return t;
}

function getCanyonRockTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  if (_canyonRockTex && _canyonRockBump) {
    return { map: _canyonRockTex, bump: _canyonRockBump };
  }
  const sz = 512;
  const c = document.createElement('canvas');
  const cb = document.createElement('canvas');
  c.width = c.height = sz;
  cb.width = cb.height = sz;
  const g = c.getContext('2d')!;
  const gb = cb.getContext('2d')!;
  const rnd = mulberry32(770199);

  g.fillStyle = '#d4b48a';
  g.fillRect(0, 0, sz, sz);
  gb.fillStyle = '#808080';
  gb.fillRect(0, 0, sz, sz);

  // Realistic sun-bleached Tatooine buff-sandstone sedimentary strata + vertical canyon fissures
  let y = 0;
  while (y < sz) {
    const h = 6 + Math.floor(rnd() * 20);
    const r = 182 + Math.floor(rnd() * 48);
    const gr = Math.floor(r * (0.81 + rnd() * 0.06));
    const b = Math.floor(r * (0.59 + rnd() * 0.06));
    g.fillStyle = `rgb(${r},${gr},${b})`;
    g.fillRect(0, y, sz, h);
    g.fillStyle = 'rgba(84, 58, 36, 0.28)';
    g.fillRect(0, y, sz, 2);

    const bv = 95 + Math.floor(rnd() * 85);
    gb.fillStyle = `rgb(${bv},${bv},${bv})`;
    gb.fillRect(0, y, sz, h);
    gb.fillStyle = '#262626';
    gb.fillRect(0, y, sz, 2);
    y += h;
  }

  // Vertical erosion cracks & wind-pitted pockets (Beggar's Canyon look)
  for (let i = 0; i < 220; i++) {
    const x = rnd() * sz;
    const py = rnd() * sz;
    const w = 1.5 + rnd() * 4.5;
    const h = 18 + rnd() * 78;
    g.fillStyle = 'rgba(54, 36, 22, 0.28)';
    g.fillRect(x, py, w, h);
    gb.fillStyle = 'rgba(28, 28, 28, 0.55)';
    gb.fillRect(x, py, w, h);
  }
  for (let i = 0; i < 1100; i++) {
    const x = rnd() * sz;
    const py = rnd() * sz;
    g.fillStyle = rnd() < 0.5 ? 'rgba(244,218,178,0.15)' : 'rgba(68,44,26,0.18)';
    g.fillRect(x, py, 3 + rnd() * 14, 3 + rnd() * 16);
  }

  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;

  const tb = new THREE.CanvasTexture(cb);
  tb.wrapS = tb.wrapT = THREE.RepeatWrapping;
  tb.anisotropy = 4;

  _canyonRockTex = t;
  _canyonRockBump = tb;
  return { map: t, bump: tb };
}

function getCaveRockTexture(): THREE.CanvasTexture {
  if (_caveRockTex) return _caveRockTex;
  const sz = 512;
  const c = document.createElement('canvas');
  c.width = c.height = sz;
  const g = c.getContext('2d')!;
  const rnd = mulberry32(442901);

  g.fillStyle = '#2d2520';
  g.fillRect(0, 0, sz, sz);

  for (let i = 0; i < 1400; i++) {
    const x = rnd() * sz;
    const y = rnd() * sz;
    const w = 6 + rnd() * 34;
    const h = 4 + rnd() * 24;
    const lum = 28 + Math.floor(rnd() * 44);
    g.fillStyle = `rgba(${lum + 10},${lum + 2},${lum - 4},0.32)`;
    g.fillRect(x, y, w, h);
  }
  // Damp mineral veins & faint subterranean crystalline striations
  for (let i = 0; i < 140; i++) {
    const x = rnd() * sz;
    const y = rnd() * sz;
    g.fillStyle = rnd() < 0.25 ? 'rgba(92,168,186,0.14)' : 'rgba(14,10,8,0.48)';
    g.fillRect(x, y, 2 + rnd() * 5, 16 + rnd() * 64);
  }

  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  _caveRockTex = t;
  return t;
}

function getGrandstandCrowdTexture(): THREE.CanvasTexture {
  if (_grandstandTex) return _grandstandTex;
  const sz = 512;
  const c = document.createElement('canvas');
  c.width = c.height = sz;
  const g = c.getContext('2d')!;
  const rnd = mulberry32(99101);

  // Dark shaded recessed stadium seating bowl
  g.fillStyle = '#362a20';
  g.fillRect(0, 0, sz, sz);

  // Horizontal spectator bench tiers packed with thousands of tiny Mos Espa crowd silhouettes
  const crowdPalette = ['#c89b6e', '#8e6244', '#d8c4a4', '#5c4638', '#b85236', '#4a6882', '#c8a248', '#26201c'];
  for (let y = 4; y < sz; y += 7) {
    g.fillStyle = 'rgba(182, 154, 118, 0.26)';
    g.fillRect(0, y, sz, 1.8);
    for (let x = 2; x < sz; x += 4) {
      if (rnd() < 0.84) {
        g.fillStyle = crowdPalette[Math.floor(rnd() * crowdPalette.length)];
        g.fillRect(x, y - 3.5, 2.6, 3.4);
      }
    }
  }

  // Cream-sandstone coffered structural rib grid (Reference Image 2 stadium architecture!)
  g.fillStyle = '#d9c4a2';
  const cols = 8;
  const rows = 5;
  for (let i = 0; i <= cols; i++) {
    const px = Math.round((i / cols) * sz);
    g.fillRect(px - 4, 0, 8, sz);
  }
  for (let j = 0; j <= rows; j++) {
    const py = Math.round((j / rows) * sz);
    g.fillRect(0, py - 5, sz, 10);
    g.fillStyle = 'rgba(42, 28, 18, 0.45)';
    g.fillRect(0, py + 5, sz, 4);
    g.fillStyle = '#d9c4a2';
  }

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  _grandstandTex = t;
  return t;
}

function getPodMetalTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  if (_podMetalTex && _podMetalBump) {
    return { map: _podMetalTex, bump: _podMetalBump };
  }
  const sz = 256;
  const cA = document.createElement('canvas');
  const cB = document.createElement('canvas');
  cA.width = cA.height = sz;
  cB.width = cB.height = sz;
  const gA = cA.getContext('2d')!;
  const gB = cB.getContext('2d')!;
  const rnd = mulberry32(55123);

  gA.fillStyle = '#d2d6dc';
  gA.fillRect(0, 0, sz, sz);
  gB.fillStyle = '#808080';
  gB.fillRect(0, 0, sz, sz);

  for (let i = 0; i < 1000; i++) {
    const x = rnd() * sz;
    const y = rnd() * sz;
    const h = 4 + rnd() * 24;
    const hi = rnd() > 0.45;
    gA.fillStyle = hi ? 'rgba(255,255,255,0.12)' : 'rgba(32,26,22,0.18)';
    gA.fillRect(x, y, 1.5, h);
    gB.fillStyle = hi ? 'rgba(210,210,210,0.22)' : 'rgba(45,45,45,0.22)';
    gB.fillRect(x, y, 1.5, h);
  }

  gA.strokeStyle = 'rgba(22,24,30,0.55)';
  gB.strokeStyle = 'rgba(22,22,22,0.85)';
  gA.lineWidth = 1.6;
  gB.lineWidth = 2.0;
  for (const py of [56, 128, 196]) {
    gA.beginPath(); gA.moveTo(0, py); gA.lineTo(sz, py); gA.stroke();
    gB.beginPath(); gB.moveTo(0, py); gB.lineTo(sz, py); gB.stroke();
  }
  for (const px of [64, 128, 192]) {
    gA.beginPath(); gA.moveTo(px, 0); gA.lineTo(px, sz); gA.stroke();
    gB.beginPath(); gB.moveTo(px, 0); gB.lineTo(px, sz); gB.stroke();
  }

  const soot = gA.createLinearGradient(0, 0, 0, sz);
  soot.addColorStop(0.0, 'rgba(18,14,12,0.52)');
  soot.addColorStop(0.32, 'rgba(30,24,18,0.12)');
  soot.addColorStop(1.0, 'rgba(24,20,16,0.15)');
  gA.fillStyle = soot;
  gA.fillRect(0, 0, sz, sz);

  const tA = new THREE.CanvasTexture(cA);
  tA.wrapS = tA.wrapT = THREE.RepeatWrapping;
  tA.colorSpace = THREE.SRGBColorSpace;
  tA.anisotropy = 4;

  const tB = new THREE.CanvasTexture(cB);
  tB.wrapS = tB.wrapT = THREE.RepeatWrapping;
  tB.anisotropy = 4;

  _podMetalTex = tA;
  _podMetalBump = tB;
  return { map: tA, bump: tB };
}

interface AmbientSkyhopper {
  group: THREE.Group;
  s: number;
  speed: number;
  baseAlt: number;
  latPhase: number;
  latAmp: number;
}

interface BuiltCircuitData {
  rootGroup: THREE.Group;
  skyGroup: THREE.Group;
  startLampMats: THREE.MeshBasicMaterial[];
  samples: TrackSample[];
  totalLen: number;
  spatialGrid: Map<number, number[]>;
  hazardPillars: HazardPillar[];
  jumpRamps: TrackJumpRamp[];
  shortcuts: TrackShortcut[];
  skyhoppers: AmbientSkyhopper[];
}

export class TatooinePodraceMode {
  readonly group = new THREE.Group();
  active = false;
  onRaceFinish?: (status: PodraceStatus) => void;
  circuitId: PodraceCircuitId = 'boonta_eve';

  private built = false;
  private racersBuilt = false;
  private circuitCache: Partial<Record<PodraceCircuitId, BuiltCircuitData>> = {};
  private circuitRoot = new THREE.Group();
  private racerGroup = new THREE.Group();
  private skyGroup = new THREE.Group();
  private startLampMats: THREE.MeshBasicMaterial[] = [];
  private samples: TrackSample[] = [];
  private totalLen = TARGET_CIRCUIT_LENGTH;
  private spatialGrid = new Map<number, number[]>();
  private hazardPillars: HazardPillar[] = [];
  private jumpRamps: TrackJumpRamp[] = [];
  private shortcuts: TrackShortcut[] = [];
  private skyhoppers: AmbientSkyhopper[] = [];
  private playerShortcutIdx = -1;
  private p2ShortcutIdx = -1;
  private activeFloorShortcutHint: number | null = null;
  private playerRampCD = 0;
  private p2RampCD = 0;

  private playerPod: Podracer | null = null;
  playerPodId: PodracerId = 'anakin';
  splitscreen = false;
  p2PodId: PodracerId = 'sebulba';
  public p2Pod: Podracer | null = null;
  private splitInputs: { p1: InputLike; p2: InputLike } | null = null;
  private allAiRacers: AIRacer[] = [];
  private aiRacers: AIRacer[] = [];

  // Race state
  private countdown = 3.4;
  private lastBeepSec = 4;
  private goFlashT = 0;
  private elapsed = 0;
  private playerUnwrappedS = -18;
  private playerLastSampleIdx = 0;
  private playerMaxCheckpoint = 0;
  private playerFinished = false;
  private playerFinishTime = 0;
  private p2UnwrappedS = -24;
  private p2LastSampleIdx = 0;
  private p2MaxCheckpoint = 0;
  private p2Finished = false;
  private p2FinishTime = 0;
  private p2WallScrapeCD = 0;
  private p1p2HitCD = 0;
  private finishModalShown = false;
  private finishDelayT = 0;
  private wallScrapeCD = 0;
  private podHitCD = 0;
  private caveBlend = 0;

  // Saved environment state for clean exit
  private savedBg: THREE.Color | THREE.Texture | null = null;
  private savedFogState: { color: number; density: number } = { color: 0xbcd3e6, density: 0.00045 };
  private savedSunColor = new THREE.Color();
  private savedSunIntensity = 2.6;
  private savedHemiSky = new THREE.Color();
  private savedHemiGnd = new THREE.Color();
  private savedHemiIntensity = 1.8;
  private savedShadowExtent = 75;
  private savedShadowNear = 1;
  private savedShadowFar = 600;
  private savedShadowBias = -0.0005;
  private savedShadowNormalBias = 0.045;
  private savedSceneBeforeRender: THREE.Scene['onBeforeRender'] | null = null;

  private readonly rnd = mulberry32(3271138);

  constructor(private game: Game) {
    this.group.name = 'tatooine-podrace-mode';
    this.group.visible = false;
    this.group.add(this.racerGroup);
    this.game.scene.add(this.group);
  }

  getCircuitMeta(id: PodraceCircuitId = this.circuitId): PodraceCircuitMeta {
    return PODRACE_CIRCUITS.find((c) => c.id === id) ?? PODRACE_CIRCUITS[0];
  }

  isCountdownLocked(): boolean {
    return this.active && this.countdown > 0;
  }

  getP2Pod(): Podracer | null {
    return this.active && this.splitscreen ? this.p2Pod : null;
  }

  syncSkyToCamera(cam: THREE.Camera): void {
    if (!this.active) return;
    this.skyGroup.position.set(cam.position.x, 0, cam.position.z);
  }

  enter(
    podId: PodracerId = 'anakin',
    circuitId: PodraceCircuitId = 'boonta_eve',
    splitscreen = false,
    p2PodId?: PodracerId,
  ): void {
    this.playerPodId = podId;
    this.circuitId = circuitId;
    this.splitscreen = splitscreen;
    this.p2PodId =
      p2PodId && p2PodId !== podId
        ? p2PodId
        : podId === 'sebulba'
          ? 'anakin'
          : 'sebulba';
    if (!this.racersBuilt) {
      this.buildAIRacers();
      this.racersBuilt = true;
    }

    if (circuitId === 'boonta_eve') {
      void preloadFotgForMap('tatooine_podrace', this.game.isMobileGraphics);
    }
    const mobInit = this.game.isMobileGraphics;
    void Promise.all([
      preloadPodracerAssets(mobInit),
      preloadTrackAssets(mobInit),
      preloadEnvKitsForMap('podrace', mobInit),
    ]).then(() => {
      if (this.active) this.ensurePendingAssetsAttached();
    });

    // Activate or lazily construct the requested Podrace circuit
    for (const k of Object.keys(this.circuitCache) as PodraceCircuitId[]) {
      const entry = this.circuitCache[k];
      if (entry) entry.rootGroup.visible = false;
    }
    let cData = this.circuitCache[circuitId];
    if (!cData) {
      this.circuitRoot = new THREE.Group();
      this.circuitRoot.name = `podrace-circuit-${circuitId}`;
      this.skyGroup = new THREE.Group();
      this.startLampMats = [];
      this.samples = [];
      this.spatialGrid = new Map<number, number[]>();
      this.hazardPillars = [];
      this.jumpRamps = [];
      this.shortcuts = [];
      this.skyhoppers = [];
      this.buildCircuitAndWorld();
      if (circuitId === 'boonta_eve') {
        this.buildAmbientSkyhoppers();
      }
      this.group.add(this.circuitRoot);
      cData = {
        rootGroup: this.circuitRoot,
        skyGroup: this.skyGroup,
        startLampMats: this.startLampMats,
        samples: this.samples,
        totalLen: this.totalLen,
        spatialGrid: this.spatialGrid,
        hazardPillars: this.hazardPillars,
        jumpRamps: this.jumpRamps,
        shortcuts: this.shortcuts,
        skyhoppers: this.skyhoppers,
      };
      this.circuitCache[circuitId] = cData;
    }
    cData.rootGroup.visible = true;
    this.circuitRoot = cData.rootGroup;
    this.skyGroup = cData.skyGroup;
    this.startLampMats = cData.startLampMats;
    this.samples = cData.samples;
    this.totalLen = cData.totalLen;
    this.spatialGrid = cData.spatialGrid;
    this.hazardPillars = cData.hazardPillars;
    this.jumpRamps = cData.jumpRamps;
    this.shortcuts = cData.shortcuts;
    this.skyhoppers = cData.skyhoppers;
    this.built = true;

    if (!this.active) {
      this.savedBg =
        this.game.scene.background instanceof THREE.Color
          ? this.game.scene.background.clone()
          : this.game.scene.background;
      this.savedFogState = this.game.getSceneFogState();
      if (this.game.world?.sun) {
        const sun = this.game.world.sun;
        this.savedSunColor.copy(sun.color);
        this.savedSunIntensity = sun.intensity;
        const sc = sun.shadow.camera;
        this.savedShadowExtent = sc.right;
        this.savedShadowNear = sc.near;
        this.savedShadowFar = sc.far;
        this.savedShadowBias = sun.shadow.bias;
        this.savedShadowNormalBias = sun.shadow.normalBias;
        sc.left = -280;
        sc.right = 280;
        sc.top = 280;
        sc.bottom = -280;
        sc.near = 15;
        sc.far = 1200;
        sun.shadow.bias = this.game.isQualityGraphics ? -0.00026 : -0.00045;
        sun.shadow.normalBias = this.game.isQualityGraphics ? 0.11 : 0.18;
        sc.updateProjectionMatrix();
      }
      if (this.game.world?.hemi) {
        this.savedHemiSky.copy(this.game.world.hemi.color);
        this.savedHemiGnd.copy(this.game.world.hemi.groundColor);
        this.savedHemiIntensity = this.game.world.hemi.intensity;
      }
      this.savedSceneBeforeRender = this.game.scene.onBeforeRender;
      const prevHook = this.savedSceneBeforeRender;
      const sceneRef = this.game.scene;
      sceneRef.onBeforeRender = (...args: Parameters<THREE.Scene['onBeforeRender']>) => {
        if (prevHook) prevHook.apply(sceneRef, args);
        if (this.active && this.game.world?.sun) {
          this.game.positionFollowSun(this.game.focusPos(), TATOOINE_SUN_DIR, 420);
        }
      };
    }

    this.active = true;
    this.group.visible = true;
    this.caveBlend = 0;

    // Wire physics floorOverride to our spatial-grid 3D Tatooine circuit floor
    this.game.phys.suppressIsland = true;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    this.game.phys.floorOverride = (x, z) => this.floorAt(x, z);

    if (this.game.space) this.game.space.group.visible = false;
    if (this.game.enemies) {
      for (const f of this.game.enemies.fighters) f.group.visible = false;
    }

    this.applyAtmosphere(0);
    this.syncGraphicsTier();
    this.resetRaceGrid();
  }

  syncGraphicsTier(): void {
    if (!this.active) return;
    const sun = this.game.world?.sun;
    if (sun) {
      sun.shadow.bias = this.game.isQualityGraphics ? -0.00026 : -0.00045;
      sun.shadow.normalBias = this.game.isQualityGraphics ? 0.11 : 0.18;
    }
  }

  exit(): void {
    if (!this.active && !this.group.visible) return;
    this.active = false;
    this.group.visible = false;
    if (this.playerPod) {
      this.playerPod.inputOverride = undefined;
      this.playerPod.setFirstPersonMode(false);
    }
    if (this.p2Pod) {
      this.p2Pod.occupied = false;
      this.p2Pod.group.visible = false;
      this.p2Pod.inputOverride = undefined;
      this.p2Pod.setStandaloneRider(false, false);
    }
    this.splitInputs = null;

    this.game.phys.suppressIsland = false;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    this.game.phys.floorOverride = null;

    if (this.savedSceneBeforeRender !== null) {
      this.game.scene.onBeforeRender = this.savedSceneBeforeRender;
      this.savedSceneBeforeRender = null;
    }
    if (this.savedBg !== null) this.game.scene.background = this.savedBg;
    this.game.setSceneFog(this.savedFogState.color, this.savedFogState.density);
    if (this.game.world?.sun) {
      const sun = this.game.world.sun;
      sun.color.copy(this.savedSunColor);
      sun.intensity = this.savedSunIntensity;
      const sc = sun.shadow.camera;
      sc.left = -this.savedShadowExtent;
      sc.right = this.savedShadowExtent;
      sc.top = this.savedShadowExtent;
      sc.bottom = -this.savedShadowExtent;
      sc.near = this.savedShadowNear;
      sc.far = this.savedShadowFar;
      sun.shadow.bias = this.savedShadowBias;
      sun.shadow.normalBias = this.savedShadowNormalBias;
      sc.updateProjectionMatrix();
    }
    if (this.game.world?.hemi) {
      this.game.world.hemi.color.copy(this.savedHemiSky);
      this.game.world.hemi.groundColor.copy(this.savedHemiGnd);
      this.game.world.hemi.intensity = this.savedHemiIntensity;
    }
    if (this.game.enemies) {
      for (const f of this.game.enemies.fighters) f.group.visible = f.alive;
    }
  }

  private applyAtmosphere(caveWeight: number): void {
    const scene = this.game.scene;
    const world = this.game.world;
    if (world?.sky) world.sky.visible = false;

    const isMalastare = this.circuitId === 'malastare_100';
    _cFog.setHex(isMalastare ? 0x5ea692 : 0xead2ac).lerp(_cSky.setHex(isMalastare ? 0x071a16 : 0x131015), caveWeight);
    if (!(scene.background instanceof THREE.Color)) scene.background = _cFog.clone();
    else scene.background.copy(_cFog);

    const fogFar = lerp(isMalastare ? 2900 : 3500, 460, caveWeight);
    this.game.setSceneFog(_cFog, 2.4 / Math.max(120, fogFar));

    if (world?.sun) {
      world.sun.color.setHex(isMalastare ? 0xd8ffe8 : 0xfff3d8);
      world.sun.intensity = lerp(isMalastare ? 2.75 : 3.05, 0.34, caveWeight);
    }
    if (world?.hemi) {
      _cSky.setHex(isMalastare ? 0x7ce2c8 : 0xbcd8f6).lerp(_cFog.setHex(isMalastare ? 0x1e5c4a : 0x365268), caveWeight);
      _cGnd.setHex(isMalastare ? 0x264d36 : 0xb87e48).lerp(_cFog.setHex(isMalastare ? 0x12382a : 0x3a2618), caveWeight);
      world.hemi.color.copy(_cSky);
      world.hemi.groundColor.copy(_cGnd);
      world.hemi.intensity = lerp(1.15, 0.85, caveWeight);
    }
    this.skyGroup.visible = caveWeight < 0.96;
  }

  private resetRaceGrid(): void {
    this.countdown = 3.35;
    this.lastBeepSec = 4;
    this.goFlashT = 0;
    this.elapsed = 0;
    this.playerFinished = false;
    this.playerFinishTime = 0;
    this.p2Finished = false;
    this.p2FinishTime = 0;
    this.finishModalShown = false;
    this.finishDelayT = 0;
    this.playerMaxCheckpoint = 0;
    this.p2MaxCheckpoint = 0;
    this.wallScrapeCD = 0;
    this.p2WallScrapeCD = 0;
    this.podHitCD = 0;
    this.p1p2HitCD = 0;
    this.playerShortcutIdx = -1;
    this.p2ShortcutIdx = -1;
    this.playerRampCD = 0;
    this.p2RampCD = 0;

    let pod = this.game.hovers.find((h) => h.kind === 'podracer') as Podracer | undefined;
    if (!pod) {
      pod = new Podracer(this.game, 0, 0, 0);
      this.game.hovers.push(pod);
    }
    pod.setVariant(this.playerPodId);
    this.playerPod = pod;

    for (const c of this.game.cars) c.group.visible = false;
    for (const s of this.game.ships) s.group.visible = false;
    for (const h of this.game.hovers) h.group.visible = h === pod;

    if (this.splitscreen) {
      this.splitInputs = this.game.input.createSplitscreenInputs('podracer');
      pod.inputOverride = this.splitInputs.p1;
      if (!this.p2Pod) {
        this.p2Pod = new Podracer(this.game, 0, 0, 0, 'P2 Podracer');
      }
      this.p2Pod.setVariant(this.p2PodId);
      this.p2Pod.inputOverride = this.splitInputs.p2;
      this.p2Pod.group.visible = true;
    } else {
      this.splitInputs = null;
      pod.inputOverride = undefined;
      if (this.p2Pod) {
        this.p2Pod.occupied = false;
        this.p2Pod.group.visible = false;
      }
    }

    // Pick distinct rival Podracers from the roster (2 AI rivals in 2P Splitscreen, 3 AI rivals in 1P Solo -> always 4 total racers!)
    const rivalOrder: PodracerId[] = ['sebulba', 'anakin', 'gasgano', 'bumpy', 'teemto', 'quadinaros'];
    const aiCount = this.splitscreen ? 2 : 3;
    const activeIds = rivalOrder
      .filter((id) => id !== this.playerPodId && (!this.splitscreen || id !== this.p2PodId))
      .slice(0, aiCount);
    this.aiRacers = [];
    for (const r of this.allAiRacers) {
      const keep = activeIds.includes(r.id as PodracerId);
      r.group.visible = keep;
      if (keep) this.aiRacers.push(r);
    }
    this.aiRacers.sort((a, b) => activeIds.indexOf(a.id as PodracerId) - activeIds.indexOf(b.id as PodracerId));

    // 2x2 Boonta Eve Starting Grid behind the Mos Espa Grand Arena Start Skybridge (s = 0):
    const aiGrid: [number, number][] = this.splitscreen
      ? [
          [-12, -6.5],
          [-12, 6.5],
        ]
      : [
          [-11, -6.5],
          [-14, 6.5],
          [-23, -6.5],
        ];
    for (let i = 0; i < this.aiRacers.length; i++) {
      const r = this.aiRacers[i];
      const [gs, glane] = aiGrid[i] ?? [-16, 0];
      r.s = gs;
      r.laneOffset = glane;
      r.lateralVel = 0;
      r.targetLane = glane;
      r.laneTimer = 1.5 + i * 0.9;
      r.speed = 0;
      r.roll = 0;
      r.pitch = 0;
      r.boostBurstT = 0;
      r.boostCD = 3.2 + i * 1.6;
      r.hp = r.maxHp;
      r.destroyed = false;
      r.respawnT = 0;
      r.hitCD = 0;
      r.braking = 0;
      r.chassis.visible = true;
      r.finished = false;
      r.finishTime = 0;
      r.shortcutIdx = -1;
      r.shortcutS = 0;
      r.jumpY = 0;
      r.jumpVy = 0;
      r.rampCD = 0;
      this.placeAIAtS(r, 0);
    }

    const playerStartS = -24;
    const sample = this.sampleAtS(playerStartS);
    const px = sample.x + sample.nx * 6.5;
    const pz = sample.z + sample.nz * 6.5;
    const pyaw = Math.atan2(sample.tx, sample.tz);

    this.game.forceFoot();
    pod.reset(px, pz, pyaw);
    pod.occupied = true;
    this.game.activeHover = pod;
    this.game.player.avatar.saber.on = false;
    this.game.player.mode = 'hover';
    this.game.player.pos.copy(pod.pos);

    this.playerUnwrappedS = playerStartS;
    this.playerLastSampleIdx = this.closestSampleIndex(px, pz);

    if (this.splitscreen && this.p2Pod) {
      const p2x = sample.x - sample.nx * 6.5;
      const p2z = sample.z - sample.nz * 6.5;
      this.p2Pod.reset(p2x, p2z, pyaw);
      this.p2Pod.occupied = true;
      this.p2Pod.group.visible = true;
      this.p2Pod.setStandaloneRider(true, this.game.p2CamMode !== 'cockpit');
      this.p2UnwrappedS = playerStartS;
      this.p2LastSampleIdx = this.closestSampleIndex(p2x, p2z);
    }

    this.playerPod?.applyGlbSkinIfReady(this.game.isMobileGraphics);
    this.p2Pod?.applyGlbSkinIfReady(this.game.isMobileGraphics);
    this.ensurePendingAssetsAttached();
    for (const m of this.startLampMats) m.color.setHex(0x2a1414);
  }

  /**
   * Attach Blender AAA podracer skins, racetrack architecture GLBs, and biome-skinned
   * photogrammetry kits onto the active circuit once preloaded (idempotent per circuit).
   */
  ensurePendingAssetsAttached(): void {
    const isMob = this.game.isMobileGraphics;
    this.playerPod?.applyGlbSkinIfReady(isMob);
    this.p2Pod?.applyGlbSkinIfReady(isMob);

    for (const r of this.allAiRacers) {
      if (r.chassis.userData.glbApplied) continue;
      const parts = clonePodracerParts(r.id, isMob);
      if (!parts) continue;
      r.chassis.userData.glbApplied = true;
      for (const ch of r.chassis.children) {
        if (!ch.userData?.keepForGlb) ch.visible = false;
      }
      parts.cockpit.position.set(0, -0.1, -2.2);
      r.chassis.add(parts.cockpit);

      const engScale =
        r.id === 'sebulba' ? 1.08 : r.id === 'gasgano' ? 0.94 : 1.0;

      // In buildAIRacers: nacelleL sits at +X (side=1 -> Right), nacelleR sits at -X (side=-1 -> Left)
      const pairs: [THREE.Object3D, THREE.Object3D, THREE.Object3D, THREE.Object3D | null][] = [
        [r.nacelleL, r.fanL, parts.engineR, parts.fanR],
        [r.nacelleR, r.fanR, parts.engineL, parts.fanL],
      ];
      for (const [nac, fanGrp, engObj, fanObj] of pairs) {
        for (const ch of nac.children) {
          if (!ch.userData?.keepForGlb) ch.visible = false;
        }
        nac.add(engObj);
        fanGrp.position.z = 1.38 * engScale;
        for (const fc of fanGrp.children) fc.visible = false;
        if (fanObj) {
          fanGrp.add(fanObj);
        }
      }
      for (const flap of r.airFlaps) {
        flap.visible = false;
      }
    }

    if (this.circuitRoot.userData.aaaTrackPropsAttached || this.samples.length === 0) return;
    const gantry = cloneTrackProp('start_gantry', isMob);
    if (!gantry) return;
    this.circuitRoot.userData.aaaTrackPropsAttached = true;

    const isMalastare = this.circuitId === 'malastare_100';
    const aaaGroup = new THREE.Group();
    aaaGroup.name = 'podrace-aaa-track-props';

    const startSmp = this.samples[0];
    const arenaYaw = Math.atan2(startSmp.tx, startSmp.tz);

    // 1. Start/Finish Gate Gantry (replaces procedural twin cylinder gate fallback cleanly)
    const startGateProcGrp = this.circuitRoot.userData.startGateProcGrp as THREE.Object3D | undefined;
    if (startGateProcGrp) startGateProcGrp.visible = false;
    gantry.position.set(startSmp.x, startSmp.y, startSmp.z);
    gantry.rotation.y = arenaYaw;
    aaaGroup.add(gantry);

    // 2. Mos Espa Stadium Grandstands (3 wings flanking the Grand Arena straightaway)
    const standCheck = cloneTrackProp('mos_espa_grandstand', isMob);
    if (standCheck) {
      const grandstandsProcGrp = this.circuitRoot.userData.grandstandsProcGrp as THREE.Object3D | undefined;
      if (grandstandsProcGrp) grandstandsProcGrp.visible = false;
      const cosA = Math.cos(arenaYaw);
      const sinA = Math.sin(arenaYaw);
      const placeInArena = (obj: THREE.Object3D, ax: number, ay: number, az: number, localYaw: number) => {
        obj.position.set(
          startSmp.x + ax * cosA + az * sinA,
          startSmp.y + ay,
          startSmp.z - ax * sinA + az * cosA,
        );
        obj.rotation.y = arenaYaw + localYaw;
      };
      placeInArena(standCheck, 74, 0, 18, -Math.PI * 0.5);
      standCheck.scale.set(2.2, 1.45, 1.45);
      aaaGroup.add(standCheck);

      for (const zOff of [-142, 168]) {
        const wingS = cloneTrackProp('mos_espa_grandstand', isMob);
        if (!wingS) continue;
        placeInArena(wingS, -72, 0, zOff, Math.PI * 0.5);
        wingS.scale.set(1.85, 1.35, 1.35);
        aaaGroup.add(wingS);
      }

      // Flanking domed Pit Hangar bays alongside the Mos Espa Arena exit & Homestead bends
      for (const [ax, az, ly] of [
        [-44, -220, Math.PI * 0.5],
        [-44, 240, Math.PI * 0.5],
        [44, -200, -Math.PI * 0.5],
      ] as const) {
        const pit = cloneTrackProp('pit_hangar', isMob);
        if (!pit) continue;
        placeInArena(pit, ax, 0, az, ly);
        aaaGroup.add(pit);
      }
    }

    // 3. Sector 4 Beggar's Canyon Natural Sandstone Arches
    const procArchesGrp = this.circuitRoot.userData.procArchesGrp as THREE.Object3D | undefined;
    const archFracs = isMalastare ? [0.715, 0.765] : [0.708, 0.728, 0.746, 0.762];
    let archMounted = false;
    for (const af of archFracs) {
      const arch = cloneTrackProp('canyon_arch', isMob);
      if (!arch) continue;
      archMounted = true;
      const idx = Math.floor(af * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const sc = Math.max(0.85, (smp.halfWidth + 5) / 22.5);
      arch.position.set(smp.x, smp.y - 2.0, smp.z);
      arch.rotation.y = Math.atan2(smp.tx, smp.tz);
      arch.scale.setScalar(sc);
      aaaGroup.add(arch);
    }
    if (archMounted && procArchesGrp) procArchesGrp.visible = false;

    // 4. Viaduct Support Pillars (Malastare Refinery Viaduct & Tatooine Cliffs)
    const viaductFracs = isMalastare ? [0.145, 0.195, 0.255, 0.315] : [0.35, 0.41, 0.47];
    for (let vi = 0; vi < viaductFracs.length; vi++) {
      const idx = Math.floor(viaductFracs[vi] * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const side = vi % 2 === 0 ? 1 : -1;
      const pil = cloneTrackProp('viaduct_pillar', isMob);
      if (!pil) break;
      const px = smp.x + smp.nx * side * (smp.halfWidth + 14);
      const pz = smp.z + smp.nz * side * (smp.halfWidth + 14);
      pil.position.set(px, this.desertHeightAt(px, pz) - 1.5, pz);
      pil.rotation.y = Math.atan2(smp.tx, smp.tz);
      aaaGroup.add(pil);
    }

    // 5. Sector Telemetry Checkpoint Pylons flanking the track
    for (const cf of [0.12, 0.28, 0.45, 0.62, 0.78, 0.92]) {
      const idx = Math.floor(cf * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const yaw = Math.atan2(smp.tx, smp.tz);
      for (const s of [-1, 1]) {
        const py = cloneTrackProp('checkpoint_pylon', isMob);
        if (!py) break;
        const px = smp.x + smp.nx * s * (smp.halfWidth + 3.5);
        const pz = smp.z + smp.nz * s * (smp.halfWidth + 3.5);
        py.position.set(px, smp.y - 0.5, pz);
        py.rotation.y = yaw + (s > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
        aaaGroup.add(py);
      }
    }

    // 6. Biome-Skinned Photogrammetry Env Kits (desert_rocks, tatooine_kitbash, vaporator, geonosis_temple)
    const rockSkin = isMalastare ? 'sullust_basalt' : 'tatooine_sand';
    const rockBounds = getEnvKitBounds('desert_rocks');
    const rockMinY = rockBounds ? rockBounds.minY : 0;
    const propRnd = mulberry32(isMalastare ? 88421 : 55119);
    const openFracs = [
      0.06, 0.09, 0.13, 0.17, 0.21, 0.26, 0.30, 0.69, 0.73, 0.77, 0.81, 0.84, 0.87, 0.90, 0.93, 0.96,
    ];
    for (let i = 0; i < openFracs.length; i++) {
      const idx = Math.floor(openFracs[i] * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const side = i % 2 === 0 ? 1 : -1;
      const lat = side * (smp.halfWidth + 24 + propRnd() * 34);
      const rx = smp.x + smp.nx * lat;
      const rz = smp.z + smp.nz * lat;
      const groundY = this.desertHeightAt(rx, rz);

      const rk = cloneEnvKit('desert_rocks', rockSkin, isMob);
      if (rk) {
        const sc = 0.65 + propRnd() * 0.75;
        rk.scale.setScalar(sc);
        rk.position.set(rx, groundY - rockMinY * sc - 0.6, rz);
        rk.rotation.y = propRnd() * Math.PI * 2;
        aaaGroup.add(rk);
      }

      if (!isMalastare && i % 3 === 0) {
        const kb = cloneEnvKit('tatooine_kitbash', 'tatooine_sand', isMob);
        if (kb) {
          const bOff = side * (smp.halfWidth + 46 + propRnd() * 24);
          const kx = smp.x + smp.nx * bOff;
          const kz = smp.z + smp.nz * bOff;
          kb.scale.setScalar(0.55 + propRnd() * 0.25);
          kb.position.set(kx, this.desertHeightAt(kx, kz) - 0.8, kz);
          kb.rotation.y = propRnd() * Math.PI * 2;
          aaaGroup.add(kb);
        }
      } else if (isMalastare && i % 4 === 1) {
        const gt = cloneEnvKit('geonosis_temple', 'sullust_basalt', isMob);
        if (gt) {
          const gx = smp.x + smp.nx * side * (smp.halfWidth + 64);
          const gz = smp.z + smp.nz * side * (smp.halfWidth + 64);
          gt.scale.setScalar(0.72 + propRnd() * 0.35);
          gt.position.set(gx, this.desertHeightAt(gx, gz) - 1.2, gz);
          gt.rotation.y = propRnd() * Math.PI * 2;
          aaaGroup.add(gt);
        }
      }

      if (!isMalastare && i % 2 === 1) {
        const vap = cloneEnvKit('vaporator', 'tatooine_sand', isMob);
        if (vap) {
          const vx = rx + smp.tx * 8;
          const vz = rz + smp.tz * 8;
          vap.scale.setScalar(1.45);
          vap.position.set(vx, this.desertHeightAt(vx, vz) - 0.15, vz);
          vap.rotation.y = propRnd() * Math.PI * 2;
          aaaGroup.add(vap);
        }
      }
    }

    this.circuitRoot.add(aaaGroup);
  }

  respawnPlayerOnTrack(craft: HoverCraft): void {
    const idx = this.closestSampleIndex(craft.pos.x, craft.pos.z);
    const smp = this.samples[idx];
    const yaw = Math.atan2(smp.tx, smp.tz);
    craft.reset(smp.x, smp.z, yaw);
    this.game.hud?.toast(`Reconstructed on ${this.getCircuitMeta().name}`, '#ffd86b');
  }

  // ==========================================================================
  // Circuit Construction (~9,400 m Technical Loop: Elevation, Hairpins & Cave)
  // ==========================================================================

  private buildCircuitAndWorld(): void {
    const isMalastare = this.circuitId === 'malastare_100';
    const targetLen = isMalastare ? 8800 : TARGET_CIRCUIT_LENGTH;
    // Malastare 100: Sebulba's homeworld high-speed serpentine viaduct, sunken Methane Lake causeway (y = 10.2 m over y = 8.6 m lake),
    // bioluminescent Jade Cavern, and Pixelito Basalt Hairpins!
    const malastareWaypoints: [number, number, number][] = [
      // Sector 1: Dug Sovereign Speedway (y = 20 m)
      [0, 20, -310],
      [0, 20, 0],
      [0, 20, 380],
      [-95, 32, 620],
      [-310, 52, 735],

      // Sector 2: Methane Refinery Viaduct Climb (soars to y = 94 m!)
      [-620, 76, 865],
      [-940, 94, 980],
      [-1260, 82, 910],
      [-1465, 48, 690],
      [-1520, 22, 420],

      // Sector 3: Sunken Glowing Methane Lake Causeway & Acid Falls (y = 10.2..13 m skimming over y = 8.6 m Methane Sea!)
      [-1360, 11.0, 165],
      [-1180, 10.4, -75],
      [-1385, 10.4, -310],
      [-1590, 11.2, -555],
      [-1495, 12.5, -830],
      [-1245, 11.0, -1040],
      [-1395, 16.0, -1290],

      // Sector 4: Emerald Bioluminescent Jade Cavern (dives to y = -8 m, climbs to +56 m!)
      [-1145, 10.0, -1465],
      [-835, -5.0, -1585],
      [-515, -8.0, -1725],
      [-195, -2.0, -1595],
      [115, 14.0, -1735],
      [425, 36.0, -1615],
      [695, 56.0, -1485],

      // Sector 5: Pixelito Basalt Gorge Tight Braking Switchbacks
      [985, 62.0, -1310],
      [1245, 38.0, -1085],
      [1485, 24.0, -820],
      [1290, 19.0, -595],
      [1520, 18.0, -345],
      [1310, 17.0, -95],

      // Sector 6: Sebulba Flats Blazing Jungle Straightaway & Final Dug Hairpin
      [1460, 21.0, 240],
      [1290, 25.0, 560],
      [965, 24.0, 495],
      [680, 21.0, 140],
      [485, 20.0, -320],
      [255, 20.0, -640],
      [55, 20.0, -530],
    ];

    // 41 non-intersecting 3D waypoints spanning 88 meters of vertical relief (-10 m cave to +78 m Arch Mesa)
    // and tight braking switchbacks / chicanes across all 5 iconic Episode I sectors!
    const boontaWaypoints: [number, number, number][] = [
      // Sector 1: Mos Espa Grand Arena (y = 18 m)
      [0, 18, -320],         // 0: Arena main straight entry
      [0, 18, 0],            // 1: Start / Finish Skybridge (+Z)
      [0, 18, 390],          // 2: Arena north apron
      [70, 22, 620],         // 3: Arena exit kink
      [245, 29, 700],        // 4: Tight 90-deg Arena Exit Braking Corner

      // Sector 2: Mushroom Mesa & Moisture-Farm Outskirts (y = 24..62 m)
      [530, 48, 860],        // 5: Climbing Mesa ridge
      [860, 62, 1080],       // 6: High Mushroom Mesa Crest
      [1170, 28, 1130],      // 7: Steep plunge into Homestead Basin
      [1385, 24, 1015],      // 8: Braking entry to Homestead Chicane
      [1435, 27, 830],       // 9: Tight Homestead Hairpin / Chicane apex
      [1625, 39, 755],       // 10: Climb toward Beggar's Canyon rim
      [1825, 56, 555],       // 11: Beggar's Canyon High Overlook

      // Sector 3: Beggar's Canyon Gorge (y = 9..28 m, tight technical braking switchbacks!)
      [1865, 28, 295],       // 12: Plunge chute into Beggar's Canyon
      [1660, 12, 135],       // 13: Tight Canyon Switchback 1 (brake!)
      [1630, 10, -75],       // 14: Inner slot gorge run
      [1845, 11, -215],      // 15: Tight Canyon Switchback 2 (brake!)
      [1865, 10, -430],      // 16: Cliff-Dwelling sheer gorge straight
      [1625, 9, -570],       // 17: Tight Canyon Switchback 3 (brake!)
      [1585, 11, -805],      // 18: Beggar's Needle pinch slot
      [1750, 14, -995],      // 19: Gorge south bend
      [1585, 15, -1210],     // 20: Hard-braking Cave Mouth Corner

      // Sector 4: Laguna Subterranean Crystal Cave (dives to y = -10 m, climbs to +75 m!)
      [1330, 11, -1335],     // 21: Cave Entrance Portal
      [1040, -4, -1425],     // 22: Subterranean cavern descent
      [760, -10, -1615],     // 23: Deep Crystal Cavern Hairpin 1 (brake!)
      [465, -7, -1505],      // 24: Stalagmite Chamber S-bend
      [180, 6, -1690],       // 25: Lower Cavern Hairpin 2 (brake!)
      [-115, 26, -1580],     // 26: Ascending Cavern Shaft bend
      [-395, 54, -1680],     // 27: Steep Upper Tunnel Climb
      [-645, 75, -1555],     // 28: Cave Exit Portal onto High Arch Mesa

      // Sector 5: Arch Canyon Cliff Jump & Wide-Open Dune Flats (y = 78 m -> 15 m!)
      [-905, 78, -1410],     // 29: Arch Canyon Sky-Bridge Crest
      [-1145, 70, -1235],    // 30: Cliff Drop Jump Launch!
      [-1365, 26, -1015],    // 31: Jump Landing Apron onto Open Fields
      [-1585, 18, -680],     // 32: Open Fields South-West sweep
      [-1675, 15, -200],     // 33: Open Fields Blazing Straightaway
      [-1565, 22, 265],      // 34: Open Fields North-West Dune swell
      [-1245, 28, 385],      // 35: Mesa Escarpment Bend
      [-935, 20, 135],       // 36: Descending sweep toward Mos Espa Basin
      [-745, 24, -295],      // 37: Outer Hutt Flats
      [-525, 21, -610],      // 38: Braking approach to Final Stadium Chicane
      [-260, 18, -745],      // 39: Tight Final Stadium Hairpin Apex (brake!)
      [-60, 18, -565],       // 40: Hairpin exit onto Mos Espa Grand Arena Straight
    ];

    const rawWaypoints = isMalastare ? malastareWaypoints : boontaWaypoints;
    const unscaledPts = rawWaypoints.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    const probeCurve = new THREE.CatmullRomCurve3(unscaledPts, true, 'centripetal', 0.42);
    const rawLen = probeCurve.getLength();
    const xzScale = targetLen / rawLen;

    const scaledPts = rawWaypoints.map(([x, y, z]) => new THREE.Vector3(x * xzScale, y, z * xzScale));
    const curve = new THREE.CatmullRomCurve3(scaledPts, true, 'centripetal', 0.42);
    curve.arcLengthDivisions = 3600;
    this.totalLen = curve.getLength();

    // Locate exact u0 closest to Start/Finish Skybridge at (0, 18, 0)
    let bestU0 = 0;
    let bestD0 = Infinity;
    for (let k = 0; k < 2400; k++) {
      const u = k / 2400;
      curve.getPointAt(u, _v1);
      const d = _v1.x * _v1.x + _v1.z * _v1.z;
      if (d < bestD0) {
        bestD0 = d;
        bestU0 = u;
      }
    }

    this.samples = [];
    this.spatialGrid.clear();
    this.hazardPillars = [];
    const stepLen = this.totalLen / SAMPLE_COUNT;

    for (let i = 0; i < SAMPLE_COUNT; i++) {
      const frac = i / SAMPLE_COUNT;
      const u = (bestU0 + frac) % 1;
      curve.getPointAt(u, _v1);
      curve.getTangentAt(u, _v2);
      const hLen = Math.hypot(_v2.x, _v2.z) || 1;
      const tx = _v2.x / hLen;
      const tz = _v2.z / hLen;
      const nx = -tz;
      const nz = tx;

      // Smooth cave enclosure factor (1 inside Laguna Subterranean Crystal Cave, 0 outside)
      const caveIn = smoothstep(CAVE_START_FRAC, CAVE_START_FRAC + 0.014, frac);
      const caveOut = 1 - smoothstep(CAVE_END_FRAC - 0.014, CAVE_END_FRAC, frac);
      const inCave = clamp(caveIn * caveOut, 0, 1);

      // Sector-accurate width & cliff wall profile (towering sheer gorge in Beggar's Canyon vs open horizon on Open Fields!)
      let halfW = 20;
      let wallH = 10;
      let slopeOut = 12;

      if (frac < 0.085 || frac > 0.962) {
        // Sector 1: Mos Espa Grand Arena (low pit parapet so Grandstands & Hutt Palace tower cleanly!)
        halfW = 22.5;
        wallH = 2.2;
        slopeOut = 4.5;
      } else if (frac < 0.295) {
        // Sector 2: Mushroom Mesa & Homestead Valley (gentle sand shoulders framed by freestanding monoliths)
        halfW = 17.5 + Math.sin(frac * 28) * 1.6;
        wallH = 1.25 + Math.max(0, Math.sin(frac * 22)) * 2.8;
        slopeOut = 8.5;
      } else if (frac < 0.515) {
        // Sector 3: Beggar's Canyon Gorge (narrow technical floor + sheer 88 m vertical cliff-dwelling walls!)
        const gorgeEnv = smoothstep(0.295, 0.325, frac) * (1 - smoothstep(0.495, 0.52, frac));
        halfW = lerp(17.2, 12.6, gorgeEnv);
        wallH = lerp(12, 88, gorgeEnv);
        slopeOut = lerp(8, 4.2, gorgeEnv);
      } else if (frac < 0.70) {
        // Sector 4: Laguna Crystal Cave (enclosed subterranean rock tunnel)
        halfW = 15.8;
        wallH = 20;
        slopeOut = 5.5;
      } else if (frac < 0.77) {
        // Sector 5A: Arch Canyon High Mesa & Cliff Drop Jump
        halfW = 18.2;
        wallH = 10.5;
        slopeOut = 8.5;
      } else if (frac < 0.915) {
        // Sector 5B: Wide-Open Tatooine Dune Flats (gentle sand dune shoulder opening to horizon)
        halfW = 25.5;
        wallH = 0.95;
        slopeOut = 10;
      } else {
        // Final hard-braking Stadium Entry Hairpin Chicane
        halfW = 16.5;
        wallH = 4.6;
        slopeOut = 7.5;
      }

      this.samples.push({
        s: i * stepLen,
        x: _v1.x,
        y: _v1.y,
        z: _v1.z,
        tx,
        ty: _v2.y,
        tz,
        nx,
        nz,
        halfWidth: halfW,
        curvature: 0,
        canyonWallH: wallH,
        wallSlopeOut: slopeOut,
        inCave,
      });
    }

    // Smooth sector profile transitions (halfWidth, canyonWallH, wallSlopeOut) so zero abrupt steps occur
    for (let pass = 0; pass < 2; pass++) {
      const nextHW = new Float32Array(SAMPLE_COUNT);
      const nextWH = new Float32Array(SAMPLE_COUNT);
      const nextSL = new Float32Array(SAMPLE_COUNT);
      for (let i = 0; i < SAMPLE_COUNT; i++) {
        let sumHW = 0;
        let sumWH = 0;
        let sumSL = 0;
        for (let k = -4; k <= 4; k++) {
          const s = this.samples[(i + k + SAMPLE_COUNT) % SAMPLE_COUNT];
          sumHW += s.halfWidth;
          sumWH += s.canyonWallH;
          sumSL += s.wallSlopeOut;
        }
        nextHW[i] = sumHW / 9;
        nextWH[i] = sumWH / 9;
        nextSL[i] = sumSL / 9;
      }
      for (let i = 0; i < SAMPLE_COUNT; i++) {
        this.samples[i].halfWidth = nextHW[i];
        this.samples[i].canyonWallH = nextWH[i];
        this.samples[i].wallSlopeOut = nextSL[i];
      }
    }

    // Compute exact horizontal curvature (rad/m) & populate 2D spatial hash grid
    for (let i = 0; i < SAMPLE_COUNT; i++) {
      const prev = this.samples[(i - 2 + SAMPLE_COUNT) % SAMPLE_COUNT];
      const cur = this.samples[i];
      const next = this.samples[(i + 2) % SAMPLE_COUNT];
      const dAng = Math.atan2(prev.tx * next.tz - prev.tz * next.tx, prev.tx * next.tx + prev.tz * next.tz);
      cur.curvature = dAng / (4 * stepLen);

      const gx = Math.floor(cur.x / GRID_CELL);
      const gz = Math.floor(cur.z / GRID_CELL);
      const key = ((gx + 4096) << 13) | ((gz + 4096) & 8191);
      let bucket = this.spatialGrid.get(key);
      if (!bucket) {
        bucket = [];
        this.spatialGrid.set(key, bucket);
      }
      bucket.push(i);
    }

    this.buildSkyAndBinarySuns();
    this.buildSplitShortcutsData();
    this.buildDesertTerrainTrackAndCaveMesh();
    this.buildShortcutMeshesAndJumpRamps();
    this.buildGrandArenaSetpiece();
    this.buildSectorLandmarksCaveDetailsAndHazards();
  }

  private buildSplitShortcutsData(): void {
    this.shortcuts = [];
    this.jumpRamps = [];
    const isMalastare = this.circuitId === 'malastare_100';

    // 2 high-risk narrow technical shortcut branches cutting across inner bends (noticeably shorter than wide main route!)
    const scSpecs: { name: string; startFrac: number; endFrac: number; halfW: number; wallH: number }[] = isMalastare
      ? [
          { name: 'Refinery Viaduct Cut', startFrac: 0.140, endFrac: 0.228, halfW: 8.6, wallH: 22 },
          { name: 'Basalt Ravine Shortcut', startFrac: 0.785, endFrac: 0.858, halfW: 8.8, wallH: 26 },
        ]
      : [
          { name: 'Homestead Gorge Shortcut', startFrac: 0.145, endFrac: 0.232, halfW: 8.5, wallH: 24 },
          { name: 'Dune Ravine Shortcut', startFrac: 0.782, endFrac: 0.856, halfW: 8.8, wallH: 22 },
        ];

    for (const sp of scSpecs) {
      const startS = sp.startFrac * this.totalLen;
      const endS = sp.endFrac * this.totalLen;
      const p0 = this.sampleAtS(startS);
      const p1 = this.sampleAtS(endS);

      const chord = new THREE.Vector3(p1.x - p0.x, 0, p1.z - p0.z);
      const chordLen = Math.max(80, chord.length());
      const chordDir = chord.clone().divideScalar(chordLen);
      const entryLatDot = chordDir.x * p0.nx + chordDir.z * p0.nz;
      const exitLatDot = (-chordDir.x) * p1.nx + (-chordDir.z) * p1.nz;
      const entrySide: -1 | 1 = entryLatDot >= 0 ? 1 : -1;
      const exitSide: -1 | 1 = exitLatDot >= 0 ? 1 : -1;

      const startPt = new THREE.Vector3(
        p0.x + p0.nx * entrySide * (p0.halfWidth * 0.45),
        p0.y,
        p0.z + p0.nz * entrySide * (p0.halfWidth * 0.45),
      );
      const endPt = new THREE.Vector3(
        p1.x + p1.nx * exitSide * (p1.halfWidth * 0.45),
        p1.y,
        p1.z + p1.nz * exitSide * (p1.halfWidth * 0.45),
      );
      const midA = startPt.clone().lerp(endPt, 0.30).add(new THREE.Vector3(p0.tx * chordLen * 0.08, 0, p0.tz * chordLen * 0.08));
      midA.y = lerp(p0.y, p1.y, 0.30) + 1.5;
      const midB = startPt.clone().lerp(endPt, 0.70).add(new THREE.Vector3(-p1.tx * chordLen * 0.08, 0, -p1.tz * chordLen * 0.08));
      midB.y = lerp(p0.y, p1.y, 0.70) + 1.5;

      const scCurve = new THREE.CatmullRomCurve3([startPt, midA, midB, endPt], false, 'centripetal', 0.45);
      scCurve.arcLengthDivisions = 400;
      const branchLen = scCurve.getLength();
      const segCount = 72;
      const scSamples: TrackSample[] = [];
      for (let i = 0; i <= segCount; i++) {
        const u = i / segCount;
        const pt = scCurve.getPointAt(u);
        const tg = scCurve.getTangentAt(u);
        const hl = Math.hypot(tg.x, tg.z) || 1;
        const tx = tg.x / hl;
        const tz = tg.z / hl;
        const nx = -tz;
        const nz = tx;
        // Narrow down smoothly in the middle for high-risk technical canyon squeeze, wider at junctions!
        const endBlend = Math.min(smoothstep(0, 0.16, u), 1 - smoothstep(0.84, 1.0, u));
        const hw = lerp(13.5, sp.halfW, endBlend);
        const wh = lerp(1.5, sp.wallH, endBlend);
        scSamples.push({
          s: u * branchLen,
          x: pt.x,
          y: pt.y,
          z: pt.z,
          tx,
          ty: tg.y,
          tz,
          nx,
          nz,
          halfWidth: hw,
          curvature: 0,
          canyonWallH: wh,
          wallSlopeOut: 6.0,
          inCave: 0,
        });
      }
      this.shortcuts.push({
        name: sp.name,
        startS,
        endS,
        mainLen: endS - startS,
        branchLen,
        entrySide,
        exitSide,
        samples: scSamples,
      });
    }

    // 3 Signature Canyon Launch Ramps per circuit + 1 technical jump ramp inside Shortcut 2!
    const rampSpecs: { name: string; frac: number; len: number; height: number; launchVy: number; hw: number }[] = isMalastare
      ? [
          { name: 'Viaduct Booster Launch', frac: 0.105, len: 46, height: 6.4, launchVy: 22.5, hw: 13.5 },
          { name: 'Methane Causeway Jump', frac: 0.405, len: 50, height: 7.4, launchVy: 24.5, hw: 12.5 },
          { name: 'Sebulba Flats Ramp', frac: 0.885, len: 48, height: 6.8, launchVy: 23.0, hw: 14.5 },
        ]
      : [
          { name: 'Mushroom Mesa Launch', frac: 0.105, len: 46, height: 6.5, launchVy: 22.5, hw: 13.5 },
          { name: 'Arch Canyon Cliff Jump', frac: 0.728, len: 54, height: 8.2, launchVy: 25.5, hw: 14.0 },
          { name: 'Open Flats Dune Launch', frac: 0.885, len: 48, height: 6.8, launchVy: 23.0, hw: 15.0 },
        ];
    for (const rp of rampSpecs) {
      const startS = rp.frac * this.totalLen;
      this.jumpRamps.push({
        name: rp.name,
        startS,
        endS: startS + rp.len,
        len: rp.len,
        height: rp.height,
        launchVy: rp.launchVy,
        halfWidth: rp.hw,
        latOffset: 0,
        shortcutIdx: -1,
      });
    }
    if (this.shortcuts.length >= 2) {
      const sc2 = this.shortcuts[1];
      const rStart = sc2.branchLen * 0.42;
      this.jumpRamps.push({
        name: `${sc2.name} Ravine Jump`,
        startS: rStart,
        endS: rStart + 38,
        len: 38,
        height: 5.6,
        launchVy: 21.0,
        halfWidth: 7.4,
        latOffset: 0,
        shortcutIdx: 1,
      });
    }
  }

  private buildSkyAndBinarySuns(): void {
    this.skyGroup.name = this.circuitId === 'malastare_100' ? 'malastare-sky' : 'tatooine-sky';
    const isMalastare = this.circuitId === 'malastare_100';

    // Physical Rayleigh + Mie Atmospheric Scattering Sky Shader
    const sun1Dir = new THREE.Vector3(1850, 1780, 3550).normalize();
    const sun2Dir = new THREE.Vector3(2380, 1430, 3460).normalize();
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(5800, 48, 32),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uSun1: { value: sun1Dir },
          uSun2: { value: sun2Dir },
          uMalastare: { value: isMalastare ? 1.0 : 0.0 },
        },
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uSun1;
          uniform vec3 uSun2;
          uniform float uMalastare;
          varying vec3 vDir;
          ${TATOOINE_GLSL_NOISE}
          void main() {
            vec3 d = normalize(vDir);
            float y = d.y;

            vec3 zenithCol = uMalastare > 0.5 ? vec3(0.025, 0.145, 0.165) : vec3(0.145, 0.365, 0.715);
            vec3 midSkyCol = uMalastare > 0.5 ? vec3(0.095, 0.365, 0.325) : vec3(0.465, 0.685, 0.875);
            vec3 horizCol  = uMalastare > 0.5 ? vec3(0.320, 0.640, 0.520) : vec3(0.918, 0.824, 0.675);
            vec3 groundCol = uMalastare > 0.5 ? vec3(0.045, 0.165, 0.115) : vec3(0.790, 0.610, 0.405);

            vec3 sky;
            if (y < 0.0) {
              sky = mix(horizCol, groundCol, clamp(-y * 3.5, 0.0, 1.0));
            } else {
              float hCurve = pow(1.0 - clamp(y, 0.0, 1.0), 3.4);
              sky = mix(zenithCol, midSkyCol, smoothstep(0.10, 0.62, 1.0 - y));
              sky = mix(sky, horizCol, hCurve);
            }

            if (y > 0.04) {
              vec2 cUv = d.xz / (y + 0.16);
              float cirrus = tatFbm2(cUv * 0.75 + vec2(1.4, -0.8));
              float cirrusFine = tatFbm2(cUv * 2.1 + vec2(-2.2, 3.1));
              float cMask = smoothstep(0.50, 0.86, cirrus * 0.72 + cirrusFine * 0.34) * smoothstep(0.04, 0.24, y);
              vec3 cloudTint = uMalastare > 0.5 ? vec3(0.62, 0.92, 0.80) : vec3(0.99, 0.96, 0.90);
              sky = mix(sky, cloudTint, cMask * (uMalastare > 0.5 ? 0.38 : 0.26));
            }

            float mu1 = max(dot(d, uSun1), 0.0);
            float mu2 = max(dot(d, uSun2), 0.0);
            if (uMalastare > 0.5) {
              sky += vec3(0.62, 1.0, 0.84) * (pow(mu1, 7.0) * 0.28 + pow(mu1, 48.0) * 0.55);
            } else {
              sky += vec3(1.0, 0.91, 0.72) * (pow(mu1, 7.0) * 0.28 + pow(mu1, 48.0) * 0.55);
              sky += vec3(1.0, 0.76, 0.46) * (pow(mu2, 8.0) * 0.22 + pow(mu2, 54.0) * 0.42);
            }

            float dustBand = exp(-abs(y) * 15.5);
            vec3 mistCol = uMalastare > 0.5 ? vec3(0.28, 0.68, 0.52) : vec3(0.93, 0.81, 0.64);
            sky = mix(sky, mistCol, dustBand * 0.38);

            gl_FragColor = vec4(sky, 1.0);
          }
        `,
      }),
    );
    dome.renderOrder = -12;
    this.skyGroup.add(dome);

    const glowTex = getSunGlowTex();
    const makeSun = (x: number, y: number, z: number, coreR: number, haloR: number, coreHex: number, haloHex: number) => {
      const disc = new THREE.Mesh(
        new THREE.SphereGeometry(coreR, 20, 14),
        new THREE.MeshBasicMaterial({ color: coreHex, fog: false, depthWrite: false }),
      );
      disc.position.set(x, y, z);
      disc.renderOrder = -11;

      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: haloHex,
          transparent: true,
          opacity: 0.88,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        }),
      );
      halo.position.set(x, y, z);
      halo.scale.set(haloR, haloR, 1);
      halo.renderOrder = -11;
      this.skyGroup.add(disc, halo);
    };

    if (isMalastare) {
      makeSun(1850, 1780, 3550, 128, 980, 0xe8fff4, 0x62f2ba);
      // Giant emerald-banded Malastare orbital moon + planetary ring arc
      const moon = new THREE.Mesh(
        new THREE.SphereGeometry(310, 28, 20),
        new THREE.MeshBasicMaterial({ color: 0x266858, fog: false, depthWrite: false }),
      );
      moon.position.set(-2250, 1620, 2950);
      moon.renderOrder = -11;
      const moonRing = new THREE.Mesh(
        new THREE.RingGeometry(410, 590, 48),
        new THREE.MeshBasicMaterial({
          color: 0x76e6c2,
          transparent: true,
          opacity: 0.42,
          side: THREE.DoubleSide,
          fog: false,
          depthWrite: false,
        }),
      );
      moonRing.position.copy(moon.position);
      moonRing.rotation.set(1.12, 0.35, -0.28);
      moonRing.renderOrder = -11;
      this.skyGroup.add(moon, moonRing);
    } else {
      makeSun(1850, 1780, 3550, 134, 1080, 0xfffef2, 0xffe4a8);
      makeSun(2380, 1430, 3460, 96, 760, 0xffd89e, 0xff9a46);
    }

    this.circuitRoot.add(this.skyGroup);
  }

  private desertHeightAt(x: number, z: number): number {
    const isMalastare = this.circuitId === 'malastare_100';
    // Natural rolling elevation away from the track (sunken Methane Basin on west side of Malastare!)
    const duneY = isMalastare
      ? (x < -820 ? 5.2 : 18.5) +
        Math.sin(x * 0.0032) * Math.cos(z * 0.0028) * 10.5 +
        Math.sin((x - z) * 0.0072) * 3.8
      : 17.5 +
        Math.sin(x * 0.0028) * Math.cos(z * 0.0026) * 8.5 +
        Math.sin((x - z) * 0.0068) * 3.2;

    if (!this.samples.length) return duneY;

    const n = this.samples.length;
    const gx = Math.floor(x / GRID_CELL);
    const gz = Math.floor(z / GRID_CELL);

    let bestDSq = Infinity;
    let bestIdx = -1;
    let bestT = 0;

    for (let dx = -4; dx <= 4; dx++) {
      for (let dz = -4; dz <= 4; dz++) {
        const key = (((gx + dx) + 4096) << 13) | (((gz + dz) + 4096) & 8191);
        const bucket = this.spatialGrid.get(key);
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const i0 = bucket[k];
          const a = this.samples[i0];
          const b = this.samples[(i0 + 1) % n];
          const vx = b.x - a.x;
          const vz = b.z - a.z;
          const segLenSq = vx * vx + vz * vz || 1e-6;
          const t = clamp(((x - a.x) * vx + (z - a.z) * vz) / segLenSq, 0, 1);
          const px = a.x + vx * t;
          const pz = a.z + vz * t;
          const dSq = (x - px) * (x - px) + (z - pz) * (z - pz);
          if (dSq < bestDSq) {
            bestDSq = dSq;
            bestIdx = i0;
            bestT = t;
          }
        }
      }
    }

    // Also carve recessed desert trench under Split Track Shortcut branches so terrain never pokes through shortcut roadbeds
    for (let si = 0; si < this.shortcuts.length; si++) {
      const sc = this.shortcuts[si];
      for (let k = 0; k < sc.samples.length; k += 2) {
        const ss = sc.samples[k];
        const dSq = (x - ss.x) * (x - ss.x) + (z - ss.z) * (z - ss.z);
        const clearR = ss.halfWidth + 16;
        if (dSq < clearR * clearR) {
          return ss.y - 12.0;
        }
      }
    }

    // Far out in the open desert (> 165 m from any track leg)
    if (bestIdx < 0) return duneY;

    const a = this.samples[bestIdx];
    const b = this.samples[(bestIdx + 1) % n];
    const bestD = Math.sqrt(bestDSq);
    const baseY = lerp(a.y, b.y, bestT);
    const hw = lerp(a.halfWidth, b.halfWidth, bestT);
    const whRaw = lerp(a.canyonWallH, b.canyonWallH, bestT);
    const slopeOut = lerp(a.wallSlopeOut, b.wallSlopeOut, bestT);
    const inCave = lerp(a.inCave, b.inCave, bestT);
    const curv = lerp(a.curvature, b.curvature, bestT);
    const wh = lerp(whRaw, 1.6, smoothstep(0.25, 0.65, inCave));

    const safeTurnR = Math.abs(curv) > 1e-4 ? Math.max(26, 0.9 / Math.abs(curv)) : 200;
    const outerLat = Math.min(safeTurnR, hw + 26.5);
    const trenchLat = Math.min(outerLat - 5.2, hw + 20.0);

    // Wide 20 m recessed trench under road (> 16.97 m grid diagonal) so ALL 3 vertices of any triangle over the road stay 12 m below!
    if (bestD <= trenchLat) {
      return baseY - 12.0;
    }

    // Target surrounding terrain height beyond the trackside curb / canyon wall
    let farY: number;
    const arenaBlend =
      (1 - smoothstep(95, 165, Math.abs(x))) *
      smoothstep(-370, -290, z) *
      (1 - smoothstep(320, 405, z));

    if (inCave > 0.08) {
      const mountainY = Math.max(duneY, baseY + 34);
      farY = lerp(duneY, mountainY, inCave * smoothstep(outerLat + 4, outerLat + 72, bestD));
    } else {
      const nearShoulderY = baseY + Math.min(wh * 0.2, 3.2);
      farY = lerp(nearShoulderY, duneY, smoothstep(outerLat + 12, outerLat + 150, bestD));
    }
    if (arenaBlend > 0.001) {
      farY = lerp(farY, 18.0, arenaBlend);
    }

    // Emerge smoothly through wallMesh's outer slope (which plunges to baseY - 15.5 at outerLat)
    const emergeEnd = outerLat - 0.8;
    if (bestD < emergeEnd) {
      const t = (bestD - trenchLat) / Math.max(1, emergeEnd - trenchLat);
      return lerp(baseY - 12.0, baseY + 0.2, t * t);
    }
    const t2 = smoothstep(emergeEnd, outerLat + 28, bestD);
    return lerp(baseY + 0.2, farY, t2);
  }

  private buildDesertTerrainTrackAndCaveMesh(): void {
    const sandTex = getSandTrackTexture();
    const { map: rockTex, bump: rockBump } = getCanyonRockTextures();
    const caveTex = getCaveRockTexture();

    // 0. True 2D Single-Valued 12 m Desert Heightfield covering 100% of actual track bounds + 180 m margin!
    let minTX = Infinity;
    let maxTX = -Infinity;
    let minTZ = Infinity;
    let maxTZ = -Infinity;
    for (let i = 0; i < this.samples.length; i++) {
      const s = this.samples[i];
      if (s.x < minTX) minTX = s.x;
      if (s.x > maxTX) maxTX = s.x;
      if (s.z < minTZ) minTZ = s.z;
      if (s.z > maxTZ) maxTZ = s.z;
    }
    const cell = 12.0;
    const x0 = Math.floor(minTX - 180);
    const z0 = Math.floor(minTZ - 180);
    const countX = Math.ceil((Math.ceil(maxTX + 180) - x0) / cell);
    const countZ = Math.ceil((Math.ceil(maxTZ + 180) - z0) / cell);

    const xs: number[] = [];
    const zs: number[] = [];
    const skirtOffsets = [-3900, -2200, -1180, -600, -300, -150, -75, -36, -16];
    for (const off of skirtOffsets) xs.push(x0 + off);
    for (let ix = 0; ix <= countX; ix++) xs.push(x0 + ix * cell);
    for (let k = skirtOffsets.length - 1; k >= 0; k--) xs.push(x0 + countX * cell - skirtOffsets[k]);

    for (const off of skirtOffsets) zs.push(z0 + off);
    for (let iz = 0; iz <= countZ; iz++) zs.push(z0 + iz * cell);
    for (let k = skirtOffsets.length - 1; k >= 0; k--) zs.push(z0 + countZ * cell - skirtOffsets[k]);

    const nxGrid = xs.length;
    const nzGrid = zs.length;
    const dPos = new Float32Array(nxGrid * nzGrid * 3);
    const dUv = new Float32Array(nxGrid * nzGrid * 2);
    const dIdx: number[] = [];

    for (let iz = 0; iz < nzGrid; iz++) {
      const z = zs[iz];
      for (let ix = 0; ix < nxGrid; ix++) {
        const x = xs[ix];
        const vi = iz * nxGrid + ix;
        dPos[vi * 3] = x;
        dPos[vi * 3 + 1] = this.desertHeightAt(x, z);
        dPos[vi * 3 + 2] = z;
        dUv[vi * 2] = x / 44;
        dUv[vi * 2 + 1] = z / 44;
      }
    }
    for (let iz = 0; iz < nzGrid - 1; iz++) {
      for (let ix = 0; ix < nxGrid - 1; ix++) {
        const a = iz * nxGrid + ix;
        const b = a + 1;
        const c = a + nxGrid;
        const d = c + 1;
        dIdx.push(a, c, b, b, c, d);
      }
    }

    const desertGeo = new THREE.BufferGeometry();
    desertGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
    desertGeo.setAttribute('uv', new THREE.BufferAttribute(dUv, 2));
    desertGeo.setIndex(dIdx);
    desertGeo.computeVertexNormals();

    const isMalastare = this.circuitId === 'malastare_100';
    const desertTex = sandTex.clone();
    desertTex.needsUpdate = true;
    const desertMat = isMalastare
      ? enhanceMalastareGroundMaterial(
          new THREE.MeshStandardMaterial({
            map: desertTex,
            color: 0x3b5c47,
            roughness: 0.88,
            metalness: 0.04,
          }),
          false,
        )
      : enhanceTatooineSandMaterial(
          new THREE.MeshStandardMaterial({
            map: desertTex,
            color: 0xe5c596,
            roughness: 0.90,
            metalness: 0.02,
          }),
          false,
        );
    const desertFloor = new THREE.Mesh(desertGeo, desertMat);
    desertFloor.receiveShadow = true;
    this.circuitRoot.add(desertFloor);

    // Glowing Emerald-Turquoise Liquid Methane Sea across Malastare's sunken Methane Basin!
    if (isMalastare) {
      const methaneSea = new THREE.Mesh(
        new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2),
        new THREE.MeshStandardMaterial({
          color: 0x0c8f6e,
          emissive: 0x10b884,
          emissiveIntensity: 0.72,
          roughness: 0.14,
          metalness: 0.35,
          transparent: true,
          opacity: 0.90,
        }),
      );
      methaneSea.position.set(-950, 8.6, -320);
      this.circuitRoot.add(methaneSea);
    }

    // 1. Continuous 9.4 km Subdivided Flat-Bed Sand Raceway + Non-Folding Trackside Canyon / Berm Ribbon
    const n = this.samples.length;
    const roadCols = 7;
    const roadPos = new Float32Array((n + 1) * roadCols * 3);
    const roadUv = new Float32Array((n + 1) * roadCols * 2);
    const roadIdx: number[] = [];

    // 6-column flanking cliff + curb skirt strictly constrained inside local turn radius (never folds!)
    const wallPos = new Float32Array((n + 1) * 6 * 3);
    const wallCol = new Float32Array((n + 1) * 6 * 3);
    const wallUv = new Float32Array((n + 1) * 6 * 2);
    const wallIdx: number[] = [];

    const stepLen = this.totalLen / n;
    const wallRnd = mulberry32(81234);
    const cSand = new THREE.Color(isMalastare ? 0x3a5244 : 0xf2d6aa);
    const cCliff = new THREE.Color(isMalastare ? 0x263832 : 0xc9a57a);
    const cTmp = new THREE.Color();

    for (let i = 0; i <= n; i++) {
      const smp = this.samples[i % n];
      const vCoord = (i * stepLen) / 22;
      const hw = smp.halfWidth;

      const offsets: [number, number, number][] = [
        [-hw - 2.4, 0.55, 0.0],
        [-hw, 0.0, 0.08],
        [-hw * 0.5, 0.0, 0.29],
        [0, 0.0, 0.5],
        [hw * 0.5, 0.0, 0.71],
        [hw, 0.0, 0.92],
        [hw + 2.4, 0.55, 1.0],
      ];
      for (let c = 0; c < roadCols; c++) {
        const [lat, dy, uCoord] = offsets[c];
        const vi = i * roadCols + c;
        roadPos[vi * 3] = smp.x + smp.nx * lat;
        roadPos[vi * 3 + 1] = smp.y + dy;
        roadPos[vi * 3 + 2] = smp.z + smp.nz * lat;
        roadUv[vi * 2] = uCoord;
        roadUv[vi * 2 + 1] = vCoord;
      }

      // Narrow non-folding canyon walls & low desert berms dipping cleanly under desertFloor at outerLat
      const wh = lerp(smp.canyonWallH, 1.4, smoothstep(0.25, 0.65, smp.inCave));
      const safeTurnR = Math.abs(smp.curvature) > 1e-4 ? Math.max(26, 0.9 / Math.abs(smp.curvature)) : 200;
      const innerLat = hw + 2.2;
      const outerLat = Math.min(safeTurnR, hw + 26.5);
      const crestBase = Math.min(outerLat - 7.5, hw + 2.4 + Math.min(6.2, smp.wallSlopeOut * 0.5));
      const jagAmp = Math.min(1.8, wh * 0.045) * (1 - smp.inCave);
      const jagL = (i < n ? (wallRnd() - 0.5) : 0) * jagAmp;
      const jagR = (i < n ? (wallRnd() - 0.5) : 0) * jagAmp;

      const wallCross: [number, number, number][] = [
        [-outerLat, -15.5, 0.0],
        [-crestBase + jagL, wh, 0.62],
        [-innerLat, 0.48, 1.0],
        [innerLat, 0.48, 1.0],
        [crestBase + jagR, wh, 0.62],
        [outerLat, -15.5, 0.0],
      ];
      const cliffBlend = smoothstep(7, 34, wh);
      for (let c = 0; c < 6; c++) {
        const [lat, dy, uCoord] = wallCross[c];
        const wi = i * 6 + c;
        wallPos[wi * 3] = smp.x + smp.nx * lat;
        wallPos[wi * 3 + 1] = smp.y + dy;
        wallPos[wi * 3 + 2] = smp.z + smp.nz * lat;
        wallUv[wi * 2] = uCoord * (0.28 + cliffBlend * 1.95);
        wallUv[wi * 2 + 1] = vCoord * 0.42;

        const isEdgeSand = c === 0 || c === 2 || c === 3 || c === 5;
        cTmp.copy(cSand).lerp(cCliff, isEdgeSand ? cliffBlend * 0.35 : cliffBlend);
        wallCol[wi * 3] = cTmp.r;
        wallCol[wi * 3 + 1] = cTmp.g;
        wallCol[wi * 3 + 2] = cTmp.b;
      }

      if (i < n) {
        const r0 = i * roadCols;
        const r1 = (i + 1) * roadCols;
        for (let c = 0; c < roadCols - 1; c++) {
          roadIdx.push(r0 + c, r0 + c + 1, r1 + c);
          roadIdx.push(r0 + c + 1, r1 + c + 1, r1 + c);
        }

        const w0 = i * 6;
        const w1 = (i + 1) * 6;
        // Carve clean open canyon mouths on the inner side of the main track wherever a Split Shortcut departs or rejoins!
        const sHere = smp.s;
        let openLeft = false;
        let openRight = false;
        for (let si = 0; si < this.shortcuts.length; si++) {
          const sc = this.shortcuts[si];
          if (Math.abs(sHere - sc.startS) < 38) {
            if (sc.entrySide < 0) openLeft = true;
            else openRight = true;
          }
          if (Math.abs(sHere - sc.endS) < 38) {
            if (sc.exitSide < 0) openLeft = true;
            else openRight = true;
          }
        }
        if (!openLeft) {
          for (const c of [0, 1]) {
            wallIdx.push(w0 + c, w0 + c + 1, w1 + c);
            wallIdx.push(w0 + c + 1, w1 + c + 1, w1 + c);
          }
        }
        if (!openRight) {
          for (const c of [3, 4]) {
            wallIdx.push(w0 + c, w0 + c + 1, w1 + c);
            wallIdx.push(w0 + c + 1, w1 + c + 1, w1 + c);
          }
        }
      }
    }

    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.BufferAttribute(roadPos, 3));
    roadGeo.setAttribute('uv', new THREE.BufferAttribute(roadUv, 2));
    roadGeo.setIndex(roadIdx);
    roadGeo.computeVertexNormals();

    const roadTex = sandTex.clone();
    roadTex.needsUpdate = true;
    const roadMat = isMalastare
      ? enhanceMalastareGroundMaterial(
          new THREE.MeshStandardMaterial({
            map: roadTex,
            color: 0x455852,
            roughness: 0.78,
            metalness: 0.12,
          }),
          true,
        )
      : enhanceTatooineSandMaterial(
          new THREE.MeshStandardMaterial({
            map: roadTex,
            color: 0xead0a5,
            roughness: 0.86,
            metalness: 0.03,
          }),
          true,
        );
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    this.circuitRoot.add(roadMesh);

    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute('position', new THREE.BufferAttribute(wallPos, 3));
    wallGeo.setAttribute('color', new THREE.BufferAttribute(wallCol, 3));
    wallGeo.setAttribute('uv', new THREE.BufferAttribute(wallUv, 2));
    wallGeo.setIndex(wallIdx);
    wallGeo.computeVertexNormals();

    const wallTex = rockTex.clone();
    wallTex.needsUpdate = true;
    const wallMat = isMalastare
      ? enhanceMalastareBasaltMaterial(
          new THREE.MeshStandardMaterial({
            map: wallTex,
            bumpMap: rockBump,
            bumpScale: 0.28,
            vertexColors: true,
            roughness: 0.84,
            metalness: 0.08,
            side: THREE.DoubleSide,
          }),
          'wall',
        )
      : enhanceTatooineRockMaterial(
          new THREE.MeshStandardMaterial({
            map: wallTex,
            bumpMap: rockBump,
            bumpScale: 0.24,
            vertexColors: true,
            roughness: 0.88,
            metalness: 0.03,
            side: THREE.DoubleSide,
          }),
          'wall',
        );
    const wallMesh = new THREE.Mesh(wallGeo, wallMat);
    wallMesh.castShadow = !this.game.input.isMobile;
    wallMesh.receiveShadow = true;
    this.circuitRoot.add(wallMesh);

    // 2. Enclosed 3D Subterranean Laguna Cave Vaulted Tunnel Mesh (Sector 4: CAVE_START_FRAC .. CAVE_END_FRAC)
    const caveStartIdx = Math.max(0, Math.floor(CAVE_START_FRAC * n) - 2);
    const caveEndIdx = Math.min(n - 1, Math.ceil(CAVE_END_FRAC * n) + 2);
    const caveRings = caveEndIdx - caveStartIdx + 1;
    const archPts = 9; // 9-point jagged vaulted arch from left floor (-hw-3.5) over roof (+21 m) to right floor (+hw+3.5)
    const cavePos = new Float32Array(caveRings * archPts * 3);
    const caveUv = new Float32Array(caveRings * archPts * 2);
    const caveIdx: number[] = [];
    const caveRnd = mulberry32(44109);

    for (let r = 0; r < caveRings; r++) {
      const sIdx = (caveStartIdx + r) % n;
      const smp = this.samples[sIdx];
      const hw = smp.halfWidth + 3.6;
      const roofH = 19.5 + Math.sin(r * 0.24) * 3.2;
      const vC = (r * stepLen) / 18;

      for (let a = 0; a < archPts; a++) {
        const ang = (a / (archPts - 1)) * Math.PI; // 0 (right base) -> PI (left base)
        const isBase = a === 0 || a === archPts - 1;
        const jag = isBase ? 0 : (caveRnd() - 0.5) * 2.6;
        const lat = Math.cos(ang) * (hw + jag * 0.7);
        const dy = isBase ? -1.5 : Math.sin(ang) * roofH + jag;

        const vi = r * archPts + a;
        cavePos[vi * 3] = smp.x + smp.nx * lat;
        cavePos[vi * 3 + 1] = smp.y + dy;
        cavePos[vi * 3 + 2] = smp.z + smp.nz * lat;
        caveUv[vi * 2] = (a / (archPts - 1)) * 3.0;
        caveUv[vi * 2 + 1] = vC;
      }

      if (r < caveRings - 1) {
        const b0 = r * archPts;
        const b1 = (r + 1) * archPts;
        for (let a = 0; a < archPts - 1; a++) {
          caveIdx.push(b0 + a, b0 + a + 1, b1 + a);
          caveIdx.push(b0 + a + 1, b1 + a + 1, b1 + a);
        }
      }
    }

    // Outer mountain massif shell covering the subterranean cave from the outside
    const caveGeo = new THREE.BufferGeometry();
    caveGeo.setAttribute('position', new THREE.BufferAttribute(cavePos, 3));
    caveGeo.setAttribute('uv', new THREE.BufferAttribute(caveUv, 2));
    caveGeo.setIndex(caveIdx);
    caveGeo.computeVertexNormals();

    const caveMesh = new THREE.Mesh(
      caveGeo,
      new THREE.MeshStandardMaterial({
        map: caveTex,
        bumpMap: rockBump,
        bumpScale: 0.55,
        color: isMalastare ? 0x2c4a3e : 0x86705c,
        emissive: isMalastare ? 0x0b3628 : 0x261f1a,
        emissiveIntensity: 0.85,
        roughness: 0.9,
        metalness: 0.06,
        side: THREE.DoubleSide,
      }),
    );
    caveMesh.castShadow = !this.game.input.isMobile;
    caveMesh.receiveShadow = true;
    this.circuitRoot.add(caveMesh);

    // Sculpted Mountain Portals framing both Cave Entrance and Cave Exit
    const portalMat = isMalastare
      ? enhanceMalastareBasaltMaterial(
          new THREE.MeshStandardMaterial({
            map: rockTex,
            bumpMap: rockBump,
            bumpScale: 0.28,
            color: 0x364d42,
            roughness: 0.84,
            metalness: 0.08,
          }),
          'portal',
        )
      : enhanceTatooineRockMaterial(
          new THREE.MeshStandardMaterial({
            map: rockTex,
            bumpMap: rockBump,
            bumpScale: 0.26,
            color: 0xc89e72,
            roughness: 0.88,
            metalness: 0.04,
          }),
          'portal',
        );
    const browGeo = createSculptedSandstoneGeo(new THREE.IcosahedronGeometry(16, 2), 17, 0.26, 0.45);
    for (const pIdx of [caveStartIdx + 2, caveEndIdx - 2]) {
      const ps = this.samples[pIdx];
      const pYaw = Math.atan2(ps.tx, ps.tz);
      const portal = new THREE.Group();
      portal.position.set(ps.x, ps.y, ps.z);
      portal.rotation.y = pYaw;

      const archRing = new THREE.Mesh(
        new THREE.TorusGeometry(ps.halfWidth + 4.5, 6.2, 12, 26, Math.PI),
        portalMat,
      );
      archRing.position.y = 0;
      const browRock = new THREE.Mesh(browGeo, portalMat);
      browRock.scale.set(2.4, 1.1, 1.3);
      browRock.position.set(0, ps.halfWidth + 14, 0);
      portal.add(archRing, browRock);
      this.circuitRoot.add(portal);

      // Register both Cave Entrance/Exit Portal arch legs in hazardPillars so racers cannot clip through rock bases
      const cosP = Math.cos(pYaw);
      const sinP = Math.sin(pYaw);
      const legOffset = ps.halfWidth + 4.5;
      for (const side of [-1, 1]) {
        const lx = side * legOffset;
        this.hazardPillars.push({
          x: ps.x + lx * cosP,
          y: ps.y,
          z: ps.z - lx * sinP,
          radius: 6.2,
          height: ps.halfWidth + 12,
          label: 'cave portal arch',
          isPinch: true,
        });
      }
    }
  }

  private buildShortcutMeshesAndJumpRamps(): void {
    const isMalastare = this.circuitId === 'malastare_100';
    const sandTex = getSandTrackTexture();
    const { map: rockTex, bump: rockBump } = getCanyonRockTextures();

    const scRoadMat = isMalastare
      ? enhanceMalastareGroundMaterial(
          new THREE.MeshStandardMaterial({ map: sandTex, color: 0x3f5850, roughness: 0.78, metalness: 0.14 }),
          true,
        )
      : enhanceTatooineSandMaterial(
          new THREE.MeshStandardMaterial({ map: sandTex, color: 0xe6c896, roughness: 0.86, metalness: 0.04 }),
          true,
        );
    const scWallMat = isMalastare
      ? enhanceMalastareBasaltMaterial(
          new THREE.MeshStandardMaterial({ color: 0x2a3c36, roughness: 0.88, metalness: 0.08 }),
          'shortcut',
        )
      : enhanceTatooineRockMaterial(
          new THREE.MeshStandardMaterial({
            map: rockTex,
            bumpMap: rockBump,
            bumpScale: 0.45,
            color: 0xdab88c,
            roughness: 0.90,
          }),
          'shortcut',
        );

    const chevronCyan = new THREE.MeshBasicMaterial({ color: 0x56f4ff, side: THREE.DoubleSide });
    const chevronAmber = new THREE.MeshBasicMaterial({ color: 0xffb844, side: THREE.DoubleSide });
    const rampSteelMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: isMalastare ? 0x3b4e4c : 0x8e6b48,
        roughness: 0.56,
        metalness: 0.45,
      }),
      'bridgeTruss',
      { repeatX: 3, repeatY: 3 },
    );
    const pillarRockGeo = createSculptedSandstoneGeo(new THREE.CylinderGeometry(1.0, 1.35, 1.0, 10, 4), 419, 0.22, 6);

    // 1. Build Sculpted Narrow Technical Shortcut Roadbeds, Flanking Canyon Walls, Entry Beacons & Risk Pillars
    for (let si = 0; si < this.shortcuts.length; si++) {
      const sc = this.shortcuts[si];
      const smps = sc.samples;
      const m = smps.length - 1;
      const rPos = new Float32Array((m + 1) * 5 * 3);
      const rUv = new Float32Array((m + 1) * 5 * 2);
      const rIdx: number[] = [];

      const wPos = new Float32Array((m + 1) * 6 * 3);
      const wUv = new Float32Array((m + 1) * 6 * 2);
      const wIdx: number[] = [];

      for (let i = 0; i <= m; i++) {
        const s = smps[i];
        const hw = s.halfWidth;
        const vCoord = s.s / 22;
        const rCols: [number, number, number][] = [
          [-hw - 1.8, 0.42, 0.0],
          [-hw, 0.05, 0.12],
          [0, 0.05, 0.5],
          [hw, 0.05, 0.88],
          [hw + 1.8, 0.42, 1.0],
        ];
        for (let c = 0; c < 5; c++) {
          const [lat, dy, u] = rCols[c];
          const vi = i * 5 + c;
          rPos[vi * 3] = s.x + s.nx * lat;
          rPos[vi * 3 + 1] = s.y + dy;
          rPos[vi * 3 + 2] = s.z + s.nz * lat;
          rUv[vi * 2] = u;
          rUv[vi * 2 + 1] = vCoord;
        }

        const wh = s.canyonWallH;
        const wCols: [number, number, number][] = [
          [-hw - 18, -12, 0.0],
          [-hw - 4.2, wh, 0.65],
          [-hw - 1.6, 0.35, 1.0],
          [hw + 1.6, 0.35, 1.0],
          [hw + 4.2, wh, 0.65],
          [hw + 18, -12, 0.0],
        ];
        for (let c = 0; c < 6; c++) {
          const [lat, dy, u] = wCols[c];
          const wi = i * 6 + c;
          wPos[wi * 3] = s.x + s.nx * lat;
          wPos[wi * 3 + 1] = s.y + dy;
          wPos[wi * 3 + 2] = s.z + s.nz * lat;
          wUv[wi * 2] = u * 1.6;
          wUv[wi * 2 + 1] = vCoord * 0.45;
        }

        if (i < m) {
          const r0 = i * 5;
          const r1 = (i + 1) * 5;
          for (let c = 0; c < 4; c++) {
            rIdx.push(r0 + c, r0 + c + 1, r1 + c, r0 + c + 1, r1 + c + 1, r1 + c);
          }
          // Skip walls on first & last 4 segments so shortcut mouth blends cleanly into main road!
          if (i >= 4 && i <= m - 5) {
            const w0 = i * 6;
            const w1 = (i + 1) * 6;
            for (const c of [0, 1, 3, 4]) {
              wIdx.push(w0 + c, w0 + c + 1, w1 + c, w0 + c + 1, w1 + c + 1, w1 + c);
            }
          }
        }
      }

      const scRoadGeo = new THREE.BufferGeometry();
      scRoadGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
      scRoadGeo.setAttribute('uv', new THREE.BufferAttribute(rUv, 2));
      scRoadGeo.setIndex(rIdx);
      scRoadGeo.computeVertexNormals();
      const scRoadMesh = new THREE.Mesh(scRoadGeo, scRoadMat);
      scRoadMesh.receiveShadow = true;
      this.circuitRoot.add(scRoadMesh);

      const scWallGeo = new THREE.BufferGeometry();
      scWallGeo.setAttribute('position', new THREE.BufferAttribute(wPos, 3));
      scWallGeo.setAttribute('uv', new THREE.BufferAttribute(wUv, 2));
      scWallGeo.setIndex(wIdx);
      scWallGeo.computeVertexNormals();
      const scWallMesh = new THREE.Mesh(scWallGeo, scWallMat);
      scWallMesh.castShadow = true;
      scWallMesh.receiveShadow = true;
      this.circuitRoot.add(scWallMesh);

      // Glowing Holographic Shortcut Entry Gate Pylons & Overhead Arch (clearly signposts the split branch!)
      const ent = smps[4];
      const gateGrp = new THREE.Group();
      const gateYaw = Math.atan2(ent.tx, ent.tz);
      const cosG = Math.cos(gateYaw);
      const sinG = Math.sin(gateYaw);
      gateGrp.position.set(ent.x, ent.y, ent.z);
      gateGrp.rotation.y = gateYaw;
      for (const side of [-1, 1]) {
        const pylonX = side * (ent.halfWidth + 1.2);
        const pylon = new THREE.Mesh(new THREE.BoxGeometry(1.8, 16, 2.2), rampSteelMat);
        pylon.position.set(pylonX, 8, 0);
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.6, 13, 0.8), chevronCyan);
        strip.position.set(side * (ent.halfWidth + 0.3), 8, 1.0);
        gateGrp.add(pylon, strip);
        // Register shortcut entry gate pylon collider in hazardPillars
        this.hazardPillars.push({
          x: ent.x + pylonX * cosG,
          y: ent.y,
          z: ent.z - pylonX * sinG,
          radius: 1.45,
          height: 16.5,
          label: `${sc.name} gate pylon`,
          isPinch: true,
        });
      }
      const header = new THREE.Mesh(new THREE.BoxGeometry(ent.halfWidth * 2 + 4.4, 2.2, 2.6), rampSteelMat);
      header.position.set(0, 16.2, 0);
      const holoStrip = new THREE.Mesh(new THREE.BoxGeometry(ent.halfWidth * 1.8, 0.75, 0.6), chevronAmber);
      holoStrip.position.set(0, 14.8, 1.2);
      gateGrp.add(header, holoStrip);
      this.circuitRoot.add(gateGrp);

      // High-Risk Technical Canyon Rock Pillar inside the shortcut (rewards precise line / Q-E tilt!)
      const midIdx = Math.floor(m * (si === 0 ? 0.50 : 0.68));
      const midS = smps[midIdx];
      const pilLat = si === 0 ? 2.4 : -2.6;
      const px = midS.x + midS.nx * pilLat;
      const pz = midS.z + midS.nz * pilLat;
      const pilH = 22;
      const pilMesh = new THREE.Mesh(pillarRockGeo, scWallMat);
      pilMesh.scale.set(2.1, pilH, 2.1);
      pilMesh.position.set(px, midS.y + pilH * 0.45, pz);
      pilMesh.castShadow = true;
      pilMesh.receiveShadow = true;
      this.circuitRoot.add(pilMesh);
      this.hazardPillars.push({
        x: px,
        y: midS.y,
        z: pz,
        radius: 2.35,
        height: pilH,
        label: `${sc.name} rock pillar`,
        isPinch: true,
      });
    }

    // 2. Build Sculpted 3D Canyon Launch Ramps with Glowing Directional Chevron Bars
    for (let ri = 0; ri < this.jumpRamps.length; ri++) {
      const rp = this.jumpRamps[ri];
      const segs = 12;
      const rPos = new Float32Array((segs + 1) * 2 * 3);
      const rIdx: number[] = [];
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const sVal = rp.startS + u * rp.len;
        const smp = rp.shortcutIdx >= 0 ? this.sampleShortcutAtS(rp.shortcutIdx, sVal) : this.sampleAtS(sVal);
        const hLift = Math.pow(u, 1.35) * rp.height;
        const hw = rp.halfWidth;
        const vi = i * 2;
        rPos[vi * 3] = smp.x + smp.nx * (rp.latOffset - hw);
        rPos[vi * 3 + 1] = smp.y + hLift + 0.14;
        rPos[vi * 3 + 2] = smp.z + smp.nz * (rp.latOffset - hw);
        rPos[(vi + 1) * 3] = smp.x + smp.nx * (rp.latOffset + hw);
        rPos[(vi + 1) * 3 + 1] = smp.y + hLift + 0.14;
        rPos[(vi + 1) * 3 + 2] = smp.z + smp.nz * (rp.latOffset + hw);
        if (i < segs) {
          const a = i * 2;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          rIdx.push(a, b, c, b, d, c);
        }
      }
      const rampGeo = new THREE.BufferGeometry();
      rampGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
      rampGeo.setIndex(rIdx);
      rampGeo.computeVertexNormals();
      const rampMesh = new THREE.Mesh(rampGeo, rampSteelMat);
      rampMesh.receiveShadow = true;
      rampMesh.castShadow = true;
      this.circuitRoot.add(rampMesh);

      // Side glowing chevron guide rails + launch lip beacon bar
      for (let k = 1; k <= 4; k++) {
        const u = k / 4.2;
        const sVal = rp.startS + u * rp.len;
        const smp = rp.shortcutIdx >= 0 ? this.sampleShortcutAtS(rp.shortcutIdx, sVal) : this.sampleAtS(sVal);
        const hLift = Math.pow(u, 1.35) * rp.height;
        const bar = new THREE.Mesh(
          new THREE.BoxGeometry(rp.halfWidth * 1.85, 0.25, 1.25),
          k === 4 ? chevronAmber : chevronCyan,
        );
        bar.position.set(smp.x + smp.nx * rp.latOffset, smp.y + hLift + 0.34, smp.z + smp.nz * rp.latOffset);
        bar.rotation.y = Math.atan2(smp.tx, smp.tz);
        this.circuitRoot.add(bar);
      }
    }
  }

  private sampleShortcutAtS(scIdx: number, s: number): TrackSample {
    const sc = this.shortcuts[scIdx];
    const smps = sc.samples;
    const m = smps.length - 1;
    const u = clamp(s / Math.max(1, sc.branchLen), 0, 1);
    const f = u * m;
    const i0 = Math.min(m - 1, Math.floor(f));
    const i1 = i0 + 1;
    const t = f - i0;
    const a = smps[i0];
    const b = smps[i1];
    return {
      s: u * sc.branchLen,
      x: lerp(a.x, b.x, t),
      y: lerp(a.y, b.y, t),
      z: lerp(a.z, b.z, t),
      tx: lerp(a.tx, b.tx, t),
      ty: lerp(a.ty, b.ty, t),
      tz: lerp(a.tz, b.tz, t),
      nx: lerp(a.nx, b.nx, t),
      nz: lerp(a.nz, b.nz, t),
      halfWidth: lerp(a.halfWidth, b.halfWidth, t),
      curvature: lerp(a.curvature, b.curvature, t),
      canyonWallH: lerp(a.canyonWallH, b.canyonWallH, t),
      wallSlopeOut: lerp(a.wallSlopeOut, b.wallSlopeOut, t),
      inCave: 0,
    };
  }

  private findClosestShortcutHit(
    x: number,
    z: number,
    activeScIdx: number,
    allowJunctionTips = false,
  ): { scIdx: number; sampleIdx: number; s: number; lat: number; distSq: number; smp: TrackSample } | null {
    let best: { scIdx: number; sampleIdx: number; s: number; lat: number; distSq: number; smp: TrackSample } | null = null;
    for (let si = 0; si < this.shortcuts.length; si++) {
      const sc = this.shortcuts[si];
      const smps = sc.samples;
      for (let i = 0; i < smps.length; i++) {
        const s = smps[i];
        const dx = x - s.x;
        const dz = z - s.z;
        const dSq = dx * dx + dz * dz;
        const acceptR = activeScIdx === si ? s.halfWidth + 14 : s.halfWidth + 4.5;
        if (dSq < acceptR * acceptR && (!best || dSq < best.distSq)) {
          // Support racers cleanly across shortcut junction tips (i <= 2 || i >= m - 3) when committed, floor-querying, or inside the shortcut mouth
          const atJunctionTip = i <= 2 || i >= smps.length - 3;
          const lat = dx * s.nx + dz * s.nz;
          if (atJunctionTip && activeScIdx !== si && !allowJunctionTips && Math.abs(lat) > s.halfWidth + 1.8) {
            continue;
          }
          const stepL = sc.branchLen / (smps.length - 1);
          const along = clamp(dx * s.tx + dz * s.tz, -stepL, stepL);
          best = { scIdx: si, sampleIdx: i, s: clamp(s.s + along, 0, sc.branchLen), lat, distSq: dSq, smp: s };
        }
      }
    }
    return best;
  }

  private evalRampHeight(sVal: number, lat: number, shortcutIdx: number): { lift: number; ramp: TrackJumpRamp | null; u: number } {
    for (let i = 0; i < this.jumpRamps.length; i++) {
      const rp = this.jumpRamps[i];
      if (rp.shortcutIdx !== shortcutIdx) continue;
      if (sVal >= rp.startS && sVal <= rp.endS + 0.6 && Math.abs(lat - rp.latOffset) <= rp.halfWidth + 0.4) {
        const u = clamp((sVal - rp.startS) / rp.len, 0, 1);
        // Matches buildShortcutMeshesAndJumpRamps deck elevation 1:1 (Math.pow(u, 1.35) * rp.height + 0.14)
        return { lift: Math.pow(u, 1.35) * rp.height + 0.14, ramp: rp, u };
      }
    }
    return { lift: 0, ramp: null, u: 0 };
  }

  private buildGrandArenaSetpiece(): void {
    // Authentic Episode I Mos Espa Grand Arena (Reference Image 2!)
    const startSmp = this.samples[0];
    const arenaYaw = Math.atan2(startSmp.tx, startSmp.tz);

    const arena = new THREE.Group();
    arena.position.set(startSmp.x, startSmp.y, startSmp.z);
    arena.rotation.y = arenaYaw;

    const { map: rockTex, bump: rockBump } = getCanyonRockTextures();
    const { map: stuccoMap, bump: stuccoBump } = getStuccoAdobeTextures();
    const stuccoTile = stuccoMap.clone();
    stuccoTile.repeat.set(3, 3);
    stuccoTile.needsUpdate = true;
    const stuccoBumpTile = stuccoBump.clone();
    stuccoBumpTile.repeat.set(3, 3);
    stuccoBumpTile.needsUpdate = true;

    const isMalastare = this.circuitId === 'malastare_100';
    const stuccoCream = new THREE.MeshStandardMaterial({
      map: stuccoTile,
      color: isMalastare ? 0x4b5856 : 0xf0e2c8,
      bumpMap: stuccoBumpTile,
      bumpScale: 0.09,
      roughness: isMalastare ? 0.62 : 0.80,
      metalness: isMalastare ? 0.34 : 0.03,
    });
    const stuccoWarm = new THREE.MeshStandardMaterial({
      map: stuccoTile,
      color: isMalastare ? 0x2f443d : 0xd9bf9a,
      bumpMap: stuccoBumpTile,
      bumpScale: 0.11,
      roughness: isMalastare ? 0.66 : 0.83,
      metalness: isMalastare ? 0.36 : 0.04,
    });
    const stuccoDark = new THREE.MeshStandardMaterial({
      map: stuccoTile,
      color: isMalastare ? 0x1c2826 : 0x866b4f,
      bumpMap: stuccoBumpTile,
      bumpScale: 0.10,
      roughness: 0.86,
      metalness: isMalastare ? 0.42 : 0.06,
    });
    const awningGold = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: isMalastare ? 0x1fb882 : 0xd8a248,
        roughness: 0.72,
        metalness: 0.08,
        side: THREE.DoubleSide,
      }),
      'canvasWeave',
      { repeatX: 3, repeatY: 3 },
    );
    const cliffMat = isMalastare
      ? enhanceMalastareBasaltMaterial(
          new THREE.MeshStandardMaterial({
            map: rockTex,
            bumpMap: rockBump,
            bumpScale: 0.28,
            color: 0x344a3f,
            roughness: 0.84,
            metalness: 0.08,
          }),
          'arena-crag',
        )
      : enhanceTatooineRockMaterial(
          new THREE.MeshStandardMaterial({
            map: rockTex,
            bumpMap: rockBump,
            bumpScale: 0.28,
            color: 0xd2a87a,
            roughness: 0.88,
            metalness: 0.03,
          }),
          'arena-crag',
        );
    const crowdMat = new THREE.MeshStandardMaterial({
      map: getGrandstandCrowdTexture(),
      roughness: 0.85,
      metalness: 0.04,
    });

    // 1. Twin Cylindrical Cream-Sandstone Start/Finish Gate Towers + Skybridge + Central Domed Pod (Reference Image 2!)
    const startGateProcGrp = new THREE.Group();
    const cosA = Math.cos(arenaYaw);
    const sinA = Math.sin(arenaYaw);
    for (const s of [-1, 1]) {
      const tx = s * 29.5;
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(8.6, 10.2, 26, 20), stuccoCream);
      tower.position.set(tx, 13, 0);
      const towerDome = new THREE.Mesh(
        new THREE.SphereGeometry(8.5, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.48),
        stuccoWarm,
      );
      towerDome.position.set(tx, 26, 0);
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(9.2, 9.2, 1.8, 20), stuccoDark);
      collar.position.set(tx, 24.5, 0);

      for (let b = 0; b < 4; b++) {
        const ba = (b / 4) * Math.PI * 2 + 0.4;
        const buttress = new THREE.Mesh(new THREE.BoxGeometry(2.6, 16, 4.2), stuccoWarm);
        buttress.position.set(tx + Math.cos(ba) * 8.6, 8, Math.sin(ba) * 8.6);
        buttress.rotation.y = -ba;
        startGateProcGrp.add(buttress);
      }
      startGateProcGrp.add(tower, towerDome, collar);

      // Register Start/Finish Gate Tower solid cylindrical base in hazardPillars
      this.hazardPillars.push({
        x: startSmp.x + tx * cosA,
        y: startSmp.y,
        z: startSmp.z - tx * sinA,
        radius: 10.2,
        height: 34,
        label: 'start gate tower',
        isPinch: true,
      });
    }

    const skyBridge = new THREE.Mesh(new THREE.BoxGeometry(48, 3.8, 4.6), stuccoCream);
    skyBridge.position.set(0, 19.5, 0);
    const centerPod = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 4.2, 4.4, 16), stuccoWarm);
    centerPod.position.set(0, 20.2, 0);
    const centerCanopy = new THREE.Mesh(new THREE.ConeGeometry(6.2, 2.8, 16), awningGold);
    centerCanopy.position.set(0, 23.8, 0);
    startGateProcGrp.add(skyBridge, centerPod, centerCanopy);
    arena.add(startGateProcGrp);
    this.circuitRoot.userData.startGateProcGrp = startGateProcGrp;

    // Checkered Start/Finish sand strip + 5 3D Start Signal Lamps
    const lineStrip = new THREE.Mesh(
      new THREE.BoxGeometry(45, 0.14, 3.4),
      new THREE.MeshBasicMaterial({ color: 0xf2eadc }),
    );
    lineStrip.position.set(0, 0.08, 0);
    arena.add(lineStrip);

    this.startLampMats = [];
    const excludedArenaObjs = new Set<THREE.Object3D>([startGateProcGrp]);
    for (let i = 0; i < 5; i++) {
      const lm = new THREE.MeshBasicMaterial({ color: 0x2a1414 });
      this.startLampMats.push(lm);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(1.15, 12, 10), lm);
      lamp.position.set((i - 2) * 5.2, 19.5, -2.8);
      excludedArenaObjs.add(lamp);
      arena.add(lamp);
    }

    // 2. Monumental Hutt Palace Central Rotunda + Stepped Domes + Twin Minarets (West side x = -96, Reference Image 2!)
    const palace = new THREE.Group();
    palace.position.set(-96, 0, 12);
    const rotundaBase = new THREE.Mesh(new THREE.CylinderGeometry(35, 39, 36, 28), stuccoCream);
    rotundaBase.position.y = 18;
    const rotundaUpper = new THREE.Mesh(new THREE.CylinderGeometry(28, 33, 10, 28), stuccoWarm);
    rotundaUpper.position.y = 41;
    const mainDome = new THREE.Mesh(
      new THREE.SphereGeometry(27.5, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.5),
      stuccoCream,
    );
    mainDome.position.y = 46;
    const crownCupola = new THREE.Mesh(
      new THREE.SphereGeometry(9.5, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
      stuccoWarm,
    );
    crownCupola.position.y = 71;

    // Jabba's recessed Royal Viewing Balcony facing the track (+X)
    const royalBox = new THREE.Mesh(new THREE.BoxGeometry(16, 18, 22), stuccoDark);
    royalBox.position.set(30, 22, 0);
    const royalFrame = new THREE.Mesh(new THREE.BoxGeometry(14, 4, 26), stuccoCream);
    royalFrame.position.set(32, 32, 0);
    palace.add(rotundaBase, rotundaUpper, mainDome, crownCupola, royalBox, royalFrame);

    // Flanking slender minaret towers & rear secondary palace domes
    for (const mz of [-42, 42]) {
      const minaret = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.4, 54, 14), stuccoCream);
      minaret.position.set(22, 27, mz);
      const minCap = new THREE.Mesh(new THREE.SphereGeometry(3.6, 12, 10), stuccoWarm);
      minCap.position.set(22, 54.5, mz);
      palace.add(minaret, minCap);
    }
    for (const [dx, dz, dr] of [[-36, -34, 19], [-40, 28, 22]] as const) {
      const subDrum = new THREE.Mesh(new THREE.CylinderGeometry(dr, dr + 2, 24, 18), stuccoWarm);
      subDrum.position.set(dx, 12, dz);
      const subDome = new THREE.Mesh(
        new THREE.SphereGeometry(dr, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
        stuccoCream,
      );
      subDome.position.set(dx, 24, dz);
      palace.add(subDrum, subDome);
    }
    arena.add(palace);

    // 3. Massive 42-Degree Raked Coffered Stadium Grandstands + Floating Golden Sun Awnings (Reference Image 2!)
    const grandstandsProcGrp = new THREE.Group();
    const buildGrandstandWing = (cx: number, cz: number, lengthZ: number, faceSign: 1 | -1) => {
      const wing = new THREE.Group();
      wing.position.set(cx, 0, cz);

      // Triangular/trapezoidal solid stadium back structure
      const backBlock = new THREE.Mesh(new THREE.BoxGeometry(36, 36, lengthZ), stuccoWarm);
      backBlock.position.set(-faceSign * 14, 18, 0);

      // Sloped 42-deg coffered spectator deck facing the arena floor
      const deck = new THREE.Mesh(new THREE.PlaneGeometry(lengthZ, 52), crowdMat);
      deck.rotation.y = faceSign * (Math.PI / 2);
      deck.rotation.order = 'YXZ';
      deck.rotation.x = -0.76; // ~43.5 deg stadium rake facing track
      deck.position.set(faceSign * 5, 19.2, 0);

      // Side triangular cheek walls framing the raked seating bowl
      for (const sz of [-1, 1]) {
        const cheek = new THREE.Mesh(new THREE.BoxGeometry(46, 36, 3.6), stuccoCream);
        cheek.position.set(-faceSign * 6, 18, sz * (lengthZ * 0.5));
        wing.add(cheek);
      }

      // Floating golden-tan VIP sun-sail awnings hovering over mid-tier boxes
      for (const az of [-lengthZ * 0.24, lengthZ * 0.24]) {
        const sail = new THREE.Mesh(new THREE.ConeGeometry(11, 2.6, 4).rotateY(Math.PI / 4), awningGold);
        sail.scale.set(0.85, 1, 1.55);
        sail.rotation.z = faceSign * -0.15;
        sail.position.set(faceSign * 9, 25, az);
        wing.add(sail);
      }

      wing.add(backBlock, deck);
      grandstandsProcGrp.add(wing);
    };

    // Left side: North & South grandstand wings flanking the Hutt Palace Rotunda
    buildGrandstandWing(-78, -148, 175, 1);
    buildGrandstandWing(-78, 172, 175, 1);
    // Right side: Colossal continuous East Grandstand across the sandy arena plaza
    buildGrandstandWing(82, 16, 360, -1);
    excludedArenaObjs.add(grandstandsProcGrp);
    arena.add(grandstandsProcGrp);
    this.circuitRoot.userData.grandstandsProcGrp = grandstandsProcGrp;

    // 4. Slender Mushroom Observation / Race Control Towers & Framing Red-Sandstone Cliff Buttresses
    for (const [tx, tz, th] of [
      [-42, -56, 26],
      [-42, 76, 29],
      [44, -84, 27],
      [44, 112, 31],
    ] as const) {
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 2.2, th, 12), stuccoWarm);
      stalk.position.set(tx, th * 0.5, tz);
      const podDisc = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 4.2, 2.8, 16), stuccoCream);
      podDisc.position.set(tx, th + 1.2, tz);
      const podRoof = new THREE.Mesh(new THREE.ConeGeometry(7.6, 2.6, 16), stuccoWarm);
      podRoof.position.set(tx, th + 3.8, tz);
      arena.add(stalk, podDisc, podRoof);

      // Register Grand Arena Observation Tower stalk collider in hazardPillars
      this.hazardPillars.push({
        x: startSmp.x + tx * cosA + tz * sinA,
        y: startSmp.y,
        z: startSmp.z - tx * sinA + tz * cosA,
        radius: 2.5,
        height: th + 5,
        label: 'observation tower',
        isPinch: false,
      });
    }

    const arenaCragGeo = createSculptedSandstoneGeo(new THREE.IcosahedronGeometry(1, 2), 41, 0.28, 3.8);
    for (const [rx, rz, sx, sy, sz] of [
      [-86, -275, 42, 54, 48],
      [88, -245, 48, 62, 56],
      [92, 255, 46, 58, 52],
      [-90, 295, 44, 52, 46],
    ] as const) {
      const crag = new THREE.Mesh(arenaCragGeo, cliffMat);
      crag.scale.set(sx, sy, sz);
      crag.position.set(rx, sy * 0.42, rz);
      arena.add(crag);
    }

    const castMob = !this.game.input.isMobile;
    arena.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        if (!(m.material as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
          m.castShadow = castMob;
          m.receiveShadow = true;
        }
      }
    });

    this.mergeStaticGroup(arena, excludedArenaObjs);
    this.circuitRoot.add(arena);
  }

  private mergeStaticGroup(root: THREE.Group, exclude?: Set<THREE.Object3D>): void {
    root.updateMatrixWorld(true);
    const invRoot = root.matrixWorld.clone().invert();
    const buckets = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; cast: boolean; recv: boolean }>();
    const toRemove: THREE.Mesh[] = [];
    const isExcluded = (o: THREE.Object3D): boolean => {
      if (!exclude || exclude.size === 0) return false;
      let cur: THREE.Object3D | null = o;
      while (cur && cur !== root) {
        if (exclude.has(cur)) return true;
        cur = cur.parent;
      }
      return false;
    };
    root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh || (obj as THREE.InstancedMesh).isInstancedMesh) return;
      if (isExcluded(obj)) return;
      const m = obj as THREE.Mesh;
      if (Array.isArray(m.material) || !m.material || !m.geometry) return;
      const rel = new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld);
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(rel);
      for (const k of Object.keys(g.attributes)) {
        if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
      }
      if (!g.attributes.uv) {
        g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      }
      let b = buckets.get(m.material);
      if (!b) {
        b = { geos: [], cast: false, recv: false };
        buckets.set(m.material, b);
      }
      b.geos.push(g);
      if (m.castShadow) b.cast = true;
      if (m.receiveShadow) b.recv = true;
      toRemove.push(m);
    });
    if (buckets.size === 0) return;
    for (const m of toRemove) m.parent?.remove(m);
    for (const [mat, b] of buckets.entries()) {
      const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      if (b.geos.length > 1) for (const g of b.geos) g.dispose();
      if (!merged) continue;
      const mm = new THREE.Mesh(merged, mat);
      mm.castShadow = b.cast;
      mm.receiveShadow = b.recv;
      root.add(mm);
    }
  }

  private buildSectorLandmarksCaveDetailsAndHazards(): void {
    const staticLandmarks = new THREE.Group();
    const { map: rockTex, bump: rockBump } = getCanyonRockTextures();
    const { map: stuccoMap, bump: stuccoBump } = getStuccoAdobeTextures();
    const caveTex = getCaveRockTexture();
    const castMob = !this.game.input.isMobile;

    const isMalastare = this.circuitId === 'malastare_100';
    const mesaMat = isMalastare
      ? enhanceMalastareBasaltMaterial(
          new THREE.MeshStandardMaterial({
            map: rockTex,
            bumpMap: rockBump,
            bumpScale: 0.28,
            color: 0x354e41,
            roughness: 0.84,
            metalness: 0.08,
          }),
          'mesa',
        )
      : enhanceTatooineRockMaterial(
          new THREE.MeshStandardMaterial({
            map: rockTex,
            bumpMap: rockBump,
            bumpScale: 0.26,
            color: 0xdcbe96,
            roughness: 0.88,
            metalness: 0.03,
          }),
          'mesa',
        );
    const darkRockMat = isMalastare
      ? enhanceMalastareBasaltMaterial(
          new THREE.MeshStandardMaterial({
            map: rockTex,
            bumpMap: rockBump,
            bumpScale: 0.30,
            color: 0x22332c,
            roughness: 0.86,
            metalness: 0.10,
          }),
          'dark-mesa',
        )
      : enhanceTatooineRockMaterial(
          new THREE.MeshStandardMaterial({
            map: rockTex,
            bumpMap: rockBump,
            bumpScale: 0.30,
            color: 0xbe966c,
            roughness: 0.90,
            metalness: 0.04,
          }),
          'dark-mesa',
        );
    const caveRockMat = new THREE.MeshStandardMaterial({
      map: caveTex,
      bumpMap: rockBump,
      bumpScale: 0.48,
      color: isMalastare ? 0x264438 : 0x766250,
      emissive: isMalastare ? 0x0a3426 : 0x221b16,
      emissiveIntensity: 0.8,
      roughness: 0.9,
      metalness: 0.06,
    });
    const stuccoHutMat = new THREE.MeshStandardMaterial({
      map: stuccoMap,
      color: isMalastare ? 0x425652 : 0xeadcc2,
      bumpMap: stuccoBump,
      bumpScale: 0.08,
      roughness: isMalastare ? 0.58 : 0.82,
      metalness: isMalastare ? 0.45 : 0.03,
    });
    const metalDarkMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x3b4048,
        roughness: 0.48,
        metalness: 0.72,
      }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );
    const boneMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0xece3cf,
        roughness: 0.74,
        metalness: 0.04,
      }),
      'sandstoneAshlar',
      { repeatX: 2, repeatY: 2 },
    );
    const rustMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x6c3e24,
        roughness: 0.8,
        metalness: 0.34,
      }),
      'agedBronze',
      { repeatX: 2, repeatY: 2 },
    );

    // 1. Tall Eroded Vertical Sandstone Monolith Columns (sculpted multi-tier sedimentary hoodoos!)
    const hoodooCount = 74;
    const hoodooBaseGeo = createSculptedSandstoneGeo(new THREE.CylinderGeometry(4.3, 6.5, 1, 16, 6), 101, 0.22, 14.0);
    const hoodooTopGeo = createSculptedSandstoneGeo(new THREE.CylinderGeometry(4.0, 5.1, 1, 16, 5), 202, 0.24, 12.0);
    const hoodooBaseInst = new THREE.InstancedMesh(hoodooBaseGeo, mesaMat, hoodooCount);
    const hoodooTopInst = new THREE.InstancedMesh(hoodooTopGeo, darkRockMat, hoodooCount);
    hoodooBaseInst.castShadow = castMob;
    hoodooBaseInst.receiveShadow = true;
    hoodooTopInst.castShadow = castMob;
    hoodooTopInst.receiveShadow = true;

    for (let i = 0; i < hoodooCount; i++) {
      const inSec2 = i < 46;
      const frac = inSec2
        ? 0.11 + (i / 46) * 0.195
        : 0.765 + ((i - 46) / (hoodooCount - 46)) * 0.165;
      const idx = Math.floor(frac * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const side = i % 2 === 0 ? 1 : -1;
      const dist = smp.halfWidth + (inSec2 ? 32 + this.rnd() * 88 : 44 + this.rnd() * 150);
      const mx = smp.x + smp.nx * side * dist;
      const mz = smp.z + smp.nz * side * dist;
      const gy = this.desertHeightAt(mx, mz);
      const h = 30 + this.rnd() * 42;
      const rScale = 0.75 + this.rnd() * 0.95;

      _m4.compose(
        _v1.set(mx, gy + h * 0.34 - 2.5, mz),
        _q1.setFromEuler(_e1.set(0, this.rnd() * 3.1, 0)),
        _v2.set(rScale, h * 0.68, rScale * 0.88),
      );
      hoodooBaseInst.setMatrixAt(i, _m4);
      _m4.compose(
        _v1.set(mx, gy + h * 0.82 - 2.5, mz),
        _q1.setFromEuler(_e1.set(0, this.rnd() * 3.1, 0)),
        _v2.set(rScale * 1.08, h * 0.38, rScale * 0.94),
      );
      hoodooTopInst.setMatrixAt(i, _m4);
    }
    hoodooBaseInst.instanceMatrix.needsUpdate = true;
    hoodooTopInst.instanceMatrix.needsUpdate = true;
    this.circuitRoot.add(hoodooBaseInst, hoodooTopInst);

    // Distant Natural Rugged Mesa Crag Escarpments + Outer Horizon Mesa Ring (photogrammetric sculpted sandstone)
    const escarpGeo = createSculptedSandstoneGeo(new THREE.IcosahedronGeometry(1, 2), 303, 0.28, 5.2);
    const escarpCount = 56;
    const escarpInst = new THREE.InstancedMesh(escarpGeo, mesaMat, escarpCount);
    escarpInst.castShadow = castMob;
    escarpInst.receiveShadow = true;
    for (let i = 0; i < escarpCount; i++) {
      if (i < 32) {
        const frac = 0.76 + (i / 32) * 0.18;
        const idx = Math.floor(frac * SAMPLE_COUNT) % SAMPLE_COUNT;
        const smp = this.samples[idx];
        const side = i % 2 === 0 ? 1 : -1;
        const dist = smp.halfWidth + 115 + (i % 3) * 34;
        const ex = smp.x + smp.nx * side * dist;
        const ez = smp.z + smp.nz * dist * side;
        const gy = this.desertHeightAt(ex, ez);
        const yaw = Math.atan2(smp.tx, smp.tz) + (this.rnd() - 0.5) * 0.4;
        _m4.compose(
          _v1.set(ex, gy + 7, ez),
          _q1.setFromEuler(_e1.set(0, yaw, 0)),
          _v2.set(30 + this.rnd() * 24, 18 + this.rnd() * 16, 44 + this.rnd() * 30),
        );
      } else {
        // Distant panoramic Tatooine mesa tablelands ringing the outer Dune Sea horizon
        const ang = ((i - 32) / (escarpCount - 32)) * Math.PI * 2 + (this.rnd() - 0.5) * 0.18;
        const rad = 2450 + this.rnd() * 680;
        const ex = Math.cos(ang) * rad;
        const ez = Math.sin(ang) * rad;
        const gy = this.desertHeightAt(ex, ez);
        const h = 48 + this.rnd() * 58;
        _m4.compose(
          _v1.set(ex, gy + h * 0.35, ez),
          _q1.setFromEuler(_e1.set(0, ang + Math.PI * 0.5, 0)),
          _v2.set(110 + this.rnd() * 85, h, 140 + this.rnd() * 110),
        );
      }
      escarpInst.setMatrixAt(i, _m4);
    }
    escarpInst.instanceMatrix.needsUpdate = true;
    this.circuitRoot.add(escarpInst);

    // 2. Domed Tatooine Moisture-Farm Homesteads & GX-8 Vaporators alongside Sector 2 & Sector 5 (Tatooine only!)
    const homesteadFracs = isMalastare ? [] : [0.155, 0.228, 0.275, 0.815, 0.885];
    const doorDarkMat = new THREE.MeshBasicMaterial({ color: 0x161210 });
    for (let h = 0; h < homesteadFracs.length; h++) {
      const idx = Math.floor(homesteadFracs[h] * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const side = h % 2 === 0 ? -1 : 1;
      const lat = side * (smp.halfWidth + 32);
      const yaw = Math.atan2(smp.tx, smp.tz) + (side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5);
      const fx = smp.x + smp.nx * lat;
      const fz = smp.z + smp.nz * lat;

      const farm = new THREE.Group();
      farm.position.set(fx, this.desertHeightAt(fx, fz) - 0.35, fz);
      farm.rotation.y = yaw;

      // Main cylindrical & domed Tatooine adobe dwelling + smaller secondary dome + vaporator spire
      const mainCyl = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 8.0, 9.5, 16), stuccoHutMat);
      mainCyl.position.y = 4.75;
      const mainCap = new THREE.Mesh(
        new THREE.SphereGeometry(7.1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
        stuccoHutMat,
      );
      mainCap.position.y = 9.5;
      const doorway = new THREE.Mesh(new THREE.BoxGeometry(2.6, 4.2, 2.4), doorDarkMat);
      doorway.position.set(0, 2.1, 7.1);

      const subDome = new THREE.Mesh(
        new THREE.SphereGeometry(4.8, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
        stuccoHutMat,
      );
      subDome.position.set(9.8, 0, -2.5);

      const vapMast = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.42, 13.5, 8), metalDarkMat);
      vapMast.position.set(-10.5, 6.75, 3.2);
      const vapPods = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 3.2, 10), metalDarkMat);
      vapPods.position.set(-10.5, 5.4, 3.2);

      farm.add(mainCyl, mainCap, doorway, subDome, vapMast, vapPods);
      farm.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && !(o as THREE.Mesh).material) return;
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = castMob;
          o.receiveShadow = true;
        }
      });
      staticLandmarks.add(farm);
    }

    // 3. Beggar's Canyon Cliff-Dwelling Window Alcoves & Carved Rock Ledges (Tatooine Canyon Walls only!)
    if (!isMalastare) {
      const alcoveCount = 150;
      const alcoveFrameInst = new THREE.InstancedMesh(new THREE.BoxGeometry(3.8, 3.2, 3.4), stuccoHutMat, alcoveCount);
      const alcoveHoleInst = new THREE.InstancedMesh(new THREE.BoxGeometry(2.2, 2.0, 3.7), doorDarkMat, alcoveCount);
      for (let i = 0; i < alcoveCount; i++) {
        const frac = 0.32 + (i / alcoveCount) * 0.19;
        const idx = Math.floor(frac * SAMPLE_COUNT) % SAMPLE_COUNT;
        const smp = this.samples[idx];
        const side = i % 2 === 0 ? 1 : -1;
        const elev = 14 + (i % 5) * 12.5 + this.rnd() * 6;
        const wallLat = side * (smp.halfWidth + 4.2 + (elev / Math.max(20, smp.canyonWallH)) * smp.wallSlopeOut);
        const ax = smp.x + smp.nx * wallLat;
        const az = smp.z + smp.nz * wallLat;
        const yaw = Math.atan2(smp.nx * -side, smp.nz * -side);

        _m4.compose(_v1.set(ax, smp.y + elev, az), _q1.setFromEuler(_e1.set(0, yaw, 0)), _v2.set(1, 1, 1));
        alcoveFrameInst.setMatrixAt(i, _m4);
        alcoveHoleInst.setMatrixAt(i, _m4);
      }
      alcoveFrameInst.instanceMatrix.needsUpdate = true;
      alcoveHoleInst.instanceMatrix.needsUpdate = true;
      this.circuitRoot.add(alcoveFrameInst, alcoveHoleInst);
    }

    // 4. Towering Canyon Pinch-Gates (Beggar's Canyon on Tatooine / Pixelito Basalt Gorge on Malastare!)
    const pinchFracs = isMalastare ? [0.715, 0.758, 0.802] : [0.375, 0.435, 0.488];
    for (const pf of pinchFracs) {
      const idx = Math.floor(pf * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const yaw = Math.atan2(smp.tx, smp.tz);
      const gate = new THREE.Group();
      gate.position.set(smp.x, smp.y, smp.z);
      gate.rotation.y = yaw;

      const pillarOffset = 5.6;
      const pillarR = 2.25;
      for (const s of [-1, 1]) {
        const pil = new THREE.Mesh(new THREE.CylinderGeometry(pillarR * 0.88, pillarR * 1.15, 56, 11), darkRockMat);
        pil.position.set(s * pillarOffset, 28, 0);
        gate.add(pil);

        this.hazardPillars.push({
          x: smp.x + smp.nx * (s * pillarOffset),
          y: smp.y,
          z: smp.z + smp.nz * (s * pillarOffset),
          radius: pillarR,
          height: 56,
          label: 'Canyon monolith',
          isPinch: true,
        });
      }
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(28, 8, 10), mesaMat);
      lintel.position.set(0, 53, 0);
      gate.add(lintel);
      staticLandmarks.add(gate);
    }

    // 5. Laguna Subterranean Cave Stalactites, Stalagmite Obstacles, Glowing Crystal Clusters & Skylight Shafts!
    const stalactiteCount = 108;
    const stalactiteInst = new THREE.InstancedMesh(
      new THREE.ConeGeometry(1.45, 7.5, 8).rotateX(Math.PI),
      caveRockMat,
      stalactiteCount,
    );
    for (let i = 0; i < stalactiteCount; i++) {
      const frac = CAVE_START_FRAC + 0.012 + (i / stalactiteCount) * (CAVE_END_FRAC - CAVE_START_FRAC - 0.024);
      const idx = Math.floor(frac * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const lat = (this.rnd() * 2 - 1) * (smp.halfWidth * 0.85);
      const sc = 0.65 + this.rnd() * 0.95;
      _m4.compose(
        _v1.set(smp.x + smp.nx * lat, smp.y + 17.5 - sc * 2.2, smp.z + smp.nz * lat),
        _q1.identity(),
        _v2.set(sc, sc * (0.8 + this.rnd() * 0.7), sc),
      );
      stalactiteInst.setMatrixAt(i, _m4);
    }
    stalactiteInst.instanceMatrix.needsUpdate = true;
    this.circuitRoot.add(stalactiteInst);

    // Bioluminescent Cave Crystal Clusters (alternating glowing cyan & amber mineral formations)
    const crystalCyanMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x4ef4ff,
        emissive: 0x1ac8ff,
        emissiveIntensity: 2.1,
        roughness: 0.18,
        metalness: 0.1,
      }),
      'kyberCrystal',
      { repeatX: 2, repeatY: 2 },
    );
    const crystalAmberMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0xffa83c,
        emissive: 0xff6e14,
        emissiveIntensity: 2.0,
        roughness: 0.2,
        metalness: 0.1,
      }),
      'kyberCrystal',
      { repeatX: 2, repeatY: 2 },
    );
    const crystalGeo = new THREE.ConeGeometry(0.9, 4.2, 6);
    for (let i = 0; i < 36; i++) {
      const frac = CAVE_START_FRAC + 0.012 + (i / 36) * (CAVE_END_FRAC - CAVE_START_FRAC - 0.024);
      const idx = Math.floor(frac * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const side = i % 2 === 0 ? 1 : -1;
      const lat = side * (smp.halfWidth + 0.8);
      const cluster = new THREE.Group();
      cluster.position.set(smp.x + smp.nx * lat, smp.y + 0.4, smp.z + smp.nz * lat);
      const mat = i % 3 === 0 ? crystalAmberMat : crystalCyanMat;
      for (let c = 0; c < 3; c++) {
        const shard = new THREE.Mesh(crystalGeo, mat);
        shard.scale.setScalar(0.65 + c * 0.24);
        shard.position.set((c - 1) * 0.7, 1.4, (c % 2) * 0.5);
        shard.rotation.set((c - 1) * 0.28, c * 1.1, -side * (0.25 + c * 0.16));
        cluster.add(shard);
      }
      staticLandmarks.add(cluster);
    }

    // 7 Mid-Cave Stalagmite Obstacle Columns (illuminated by crystal rings at base so racers must weave around them!)
    const caveHazardSpecs: [number, number][] = [
      [0.548, -4.5],
      [0.572, 4.8],
      [0.596, -3.6],
      [0.618, 4.2],
      [0.642, -4.6],
      [0.665, 3.8],
      [0.682, -3.2],
    ];
    for (const [cf, latOff] of caveHazardSpecs) {
      const idx = Math.floor(cf * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const hx = smp.x + smp.nx * latOff;
      const hz = smp.z + smp.nz * latOff;

      const stalag = new THREE.Mesh(new THREE.ConeGeometry(2.35, 19.5, 9), caveRockMat);
      stalag.position.set(hx, smp.y + 9.2, hz);
      const glowCollar = new THREE.Mesh(new THREE.DodecahedronGeometry(1.75, 0), crystalAmberMat);
      glowCollar.scale.set(1.3, 0.55, 1.3);
      glowCollar.position.set(hx, smp.y + 0.6, hz);
      staticLandmarks.add(stalag, glowCollar);

      this.hazardPillars.push({
        x: hx,
        y: smp.y,
        z: hz,
        radius: 2.1,
        height: 19,
        label: 'Cave stalagmite',
      });
    }

    // High Cave Ceiling Oculus Skylight Sunbeams piercing upper cavern vaults (elevated well above road/camera)
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffe4a8,
      transparent: true,
      opacity: 0.08,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    for (let b = 0; b < 5; b++) {
      const frac = CAVE_START_FRAC + 0.03 + (b / 5) * (CAVE_END_FRAC - CAVE_START_FRAC - 0.05);
      const idx = Math.floor(frac * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const lat = (b % 2 === 0 ? 1 : -1) * 6.5;
      const shaft = new THREE.Mesh(new THREE.ConeGeometry(4.6, 13, 12, 1, true), beamMat);
      shaft.position.set(smp.x + smp.nx * lat, smp.y + 14.5, smp.z + smp.nz * lat);
      shaft.rotation.z = 0.16;
      staticLandmarks.add(shaft);
    }

    // 6. Trackside Desert Boulder Hazards on High-Speed Sections (sculpted sandstone boulders)
    const boulderGeo = createSculptedSandstoneGeo(new THREE.IcosahedronGeometry(2.5, 2), 505, 0.24, 2.2);
    const boulderSpecs: [number, number][] = [
      [0.178, 7.5],
      [0.252, -6.2],
      [0.798, -8.5],
      [0.835, 7.8],
      [0.872, -7.2],
      [0.904, 6.8],
    ];
    for (const [bf, latOff] of boulderSpecs) {
      const idx = Math.floor(bf * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const bx = smp.x + smp.nx * latOff;
      const bz = smp.z + smp.nz * latOff;
      const boulder = new THREE.Mesh(boulderGeo, darkRockMat);
      boulder.scale.set(1.15, 0.88, 1.1);
      boulder.position.set(bx, smp.y + 1.5, bz);
      boulder.castShadow = castMob;
      boulder.receiveShadow = true;
      staticLandmarks.add(boulder);

      this.hazardPillars.push({
        x: bx,
        y: smp.y,
        z: bz,
        radius: 2.35,
        height: 4.5,
        label: 'Desert boulder',
      });
    }

    // 7. Arch Canyon Natural Sandstone Sky-Arches, Cliff-Jump Holographic Chevrons & Braking-Zone Turn Markers!
    const procArchesGrp = new THREE.Group();
    const archFracs = [0.708, 0.728, 0.746, 0.762];
    const cyanJumpMat = new THREE.MeshBasicMaterial({ color: 0x4ef2ff });
    for (let i = 0; i < archFracs.length; i++) {
      const idx = Math.floor(archFracs[i] * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const yaw = Math.atan2(smp.tx, smp.tz);
      const arch = new THREE.Mesh(
        new THREE.TorusGeometry(smp.halfWidth + 7, 4.4, 9, 22, Math.PI),
        mesaMat,
      );
      arch.position.set(smp.x, smp.y - 2, smp.z);
      arch.rotation.y = yaw;
      procArchesGrp.add(arch);

      if (i >= 2) {
        for (const s of [-1, 1]) {
          const beacon = new THREE.Mesh(new THREE.BoxGeometry(1.3, 3.2, 4.4), cyanJumpMat);
          beacon.position.set(
            smp.x + smp.nx * s * (smp.halfWidth - 1.4),
            smp.y + 1.6,
            smp.z + smp.nz * s * (smp.halfWidth - 1.4),
          );
          beacon.rotation.y = yaw;
          staticLandmarks.add(beacon);
        }
      }
    }
    this.circuitRoot.userData.procArchesGrp = procArchesGrp;
    this.circuitRoot.add(procArchesGrp);

    // Automatic Glowing Amber Turn-Brake Chevron Pylons on the outside of tight braking corners (|curvature| > 0.0115)!
    const brakeBoardMat = new THREE.MeshBasicMaterial({ color: 0xff9a24 });
    let lastSignIdx = -20;
    for (let i = 0; i < SAMPLE_COUNT; i += 4) {
      const smp = this.samples[i];
      if (Math.abs(smp.curvature) > 0.0115 && i - lastSignIdx >= 10) {
        lastSignIdx = i;
        // Outside of the turn: curvature > 0 turns left (-nx), so outside is +nx; curvature < 0 outside is -nx
        const outSide = smp.curvature > 0 ? 1 : -1;
        const px = smp.x + smp.nx * outSide * (smp.halfWidth + 1.2);
        const pz = smp.z + smp.nz * outSide * (smp.halfWidth + 1.2);
        const yaw = Math.atan2(smp.tx, smp.tz);

        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 3.6, 6), metalDarkMat);
        post.position.set(px, smp.y + 1.8, pz);
        const chev = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.55, 2.6), brakeBoardMat);
        chev.position.set(px, smp.y + 3.1, pz);
        chev.rotation.y = yaw;
        staticLandmarks.add(post, chev);
      }
    }

    // 8. Sector 5 Open Fields Landmarks (Tatooine only: Krayt Dragon Skeleton & Jawa Sandcrawler)
    if (!isMalastare) {
      const kraytIdx = Math.floor(0.848 * SAMPLE_COUNT);
      const ks = this.samples[kraytIdx];
      const kYaw = Math.atan2(ks.tx, ks.tz);
      const kraytGrp = new THREE.Group();
      kraytGrp.position.set(ks.x, ks.y, ks.z);
      kraytGrp.rotation.y = kYaw;
      for (let r = 0; r < 9; r++) {
        const rz = (r - 4) * 9.5;
        for (const s of [-1, 1]) {
          const rib = new THREE.Mesh(
            new THREE.TorusGeometry(ks.halfWidth + 2, 1.15, 6, 14, Math.PI * 0.44),
            boneMat,
          );
          rib.position.set(s * 2, 0, rz);
          rib.rotation.z = s > 0 ? 0.08 : Math.PI - 0.08;
          if (s < 0) rib.scale.y = -1;
          kraytGrp.add(rib);
        }
      }
      staticLandmarks.add(kraytGrp);

      const crawlerIdx = Math.floor(0.892 * SAMPLE_COUNT);
      const cs = this.samples[crawlerIdx];
      const cx = cs.x + cs.nx * (cs.halfWidth + 34);
      const cz = cs.z + cs.nz * (cs.halfWidth + 34);
      const crawler = new THREE.Group();
      crawler.position.set(cx, this.desertHeightAt(cx, cz) - 0.4, cz);
      crawler.rotation.y = Math.atan2(cs.tx, cs.tz) + 0.35;
      const crawlerHull = new THREE.Mesh(new THREE.BoxGeometry(18, 20, 44), rustMat);
      crawlerHull.position.y = 12;
      const crawlerNose = new THREE.Mesh(new THREE.BoxGeometry(17, 18, 12), rustMat);
      crawlerNose.position.set(0, 14, 25);
      crawlerNose.rotation.x = 0.24;
      crawler.add(crawlerHull, crawlerNose);
      staticLandmarks.add(crawler);
    }

    if (isMalastare) {
      // Malastare Fuel Refinery Methane Tanks & Overhead Fuel Conduit Arches along the Viaduct & Causeway!
      const tankGlowMat = new THREE.MeshBasicMaterial({ color: 0x28f5a8 });
      for (const tf of [0.145, 0.215, 0.305, 0.365, 0.865]) {
        const idx = Math.floor(tf * SAMPLE_COUNT) % SAMPLE_COUNT;
        const ts = this.samples[idx];
        const yaw = Math.atan2(ts.tx, ts.tz);
        const rig = new THREE.Group();
        rig.position.set(ts.x, ts.y, ts.z);
        rig.rotation.y = yaw;
        for (const s of [-1, 1]) {
          const tank = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 8.2, 24, 14), stuccoHutMat);
          tank.position.set(s * (ts.halfWidth + 13), 11, 0);
          const band = new THREE.Mesh(new THREE.CylinderGeometry(8.35, 8.35, 1.8, 14), tankGlowMat);
          band.position.set(s * (ts.halfWidth + 13), 17, 0);
          rig.add(tank, band);
        }
        const pipe = new THREE.Mesh(
          new THREE.CylinderGeometry(1.6, 1.6, (ts.halfWidth + 13) * 2, 10).rotateZ(Math.PI / 2),
          metalDarkMat,
        );
        pipe.position.y = 21.5;
        rig.add(pipe);
        staticLandmarks.add(rig);
      }
    }

    this.mergeStaticGroup(staticLandmarks);
    this.circuitRoot.add(staticLandmarks);
  }

  // ==========================================================================
  // 3 Realistic PBR Mechanical Rival AI Podracers (Sebulba, Gasgano, Bumpy Roose)
  // ==========================================================================

  private buildAIRacers(): void {
    this.allAiRacers = [];
    this.aiRacers = [];
    const { map: hullMap, bump: hullBump } = getPodMetalTextures();

    const specs = PODRACER_ROSTER.map((p) => ({
      id: p.id,
      name: p.shortPilot,
      accent: p.accent,
      primaryHex: p.primaryHex,
      secondaryHex: p.secondaryHex,
      binderHex: p.binderHex,
      plumeHex: p.plumeHex,
      nacelleSpan: p.nacelleSpan,
      nacelleLen: 4.95 * p.nacelleScale[2],
      nacelleRad: 0.70 * p.nacelleScale[0],
      splitX: p.splitX,
      quadEngines: p.quadEngines,
      ramHorns: p.ramHorns,
      triPodCockpit: p.sidePods,
      basePace: p.aiBasePace,
      cornerGripG: p.aiCornerGripG,
    }));

    const darkMechM = new THREE.MeshStandardMaterial({
      color: 0x22262d,
      bumpMap: hullBump,
      bumpScale: 0.022,
      roughness: 0.48,
      metalness: 0.84,
    });
    const steelM = new THREE.MeshStandardMaterial({
      color: 0xa8b2be,
      map: hullMap,
      bumpMap: hullBump,
      bumpScale: 0.015,
      roughness: 0.34,
      metalness: 0.85,
    });
    const copperM = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x9c6a42,
        roughness: 0.4,
        metalness: 0.82,
      }),
      'agedBronze',
      { repeatX: 2, repeatY: 2 },
    );
    const binderHousingM = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0xa270dc,
        roughness: 0.34,
        metalness: 0.72,
        emissive: 0x6c28bc,
        emissiveIntensity: 0.55,
      }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );

    for (const sp of specs) {
      const group = new THREE.Group();
      const chassis = new THREE.Group();
      group.add(chassis);

      const priM = new THREE.MeshStandardMaterial({
        color: sp.primaryHex,
        map: hullMap,
        bumpMap: hullBump,
        bumpScale: 0.018,
        roughness: 0.44,
        metalness: 0.55,
      });
      const secM = new THREE.MeshStandardMaterial({
        color: sp.secondaryHex,
        map: hullMap,
        bumpMap: hullBump,
        bumpScale: 0.016,
        roughness: 0.46,
        metalness: 0.62,
      });
      const emitterM = new THREE.MeshStandardMaterial({
        color: 0xff92fc,
        emissive: sp.binderHex,
        emissiveIntensity: 2.2,
        roughness: 0.2,
        metalness: 0.2,
      });
      const plumeOuterM = new THREE.MeshBasicMaterial({
        color: sp.plumeHex,
        transparent: true,
        opacity: 0.74,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const plumeCoreM = new THREE.MeshBasicMaterial({
        color: 0xfff8e8,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      // Realistic PBR mechanical cockpit pod skimming low directly above the ground
      const podCenter = new THREE.Mesh(
        new THREE.CylinderGeometry(0.46, 0.52, 2.25, 18).rotateX(Math.PI / 2),
        priM,
      );
      podCenter.scale.set(1.08, 0.72, 1.0);
      podCenter.position.set(0, -0.1, -2.45);

      const podNose = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.44, 0.95, 16).rotateX(Math.PI / 2),
        secM,
      );
      podNose.scale.set(1.05, 0.7, 1.0);
      podNose.position.set(0, -0.1, -0.92);

      const pilotTorso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.38, 0.36), darkMechM);
      pilotTorso.position.set(0, 0.24, -2.45);
      const pilotHelmet = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 10), steelM);
      pilotHelmet.position.set(0, 0.52, -2.4);
      const rollBar = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.032, 8, 14, Math.PI), steelM);
      rollBar.position.set(0, 0.3, -2.75);
      chassis.add(podCenter, podNose, pilotTorso, pilotHelmet, rollBar);

      if (sp.triPodCockpit) {
        for (const s of [-1, 1]) {
          const sidePod = new THREE.Mesh(
            new THREE.CylinderGeometry(0.28, 0.25, 1.65, 16).rotateX(Math.PI / 2),
            priM,
          );
          sidePod.position.set(s * 0.74, -0.12, -2.5);
          const sideRim = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.03, 8, 14), steelM);
          sideRim.position.set(s * 0.74, -0.12, -1.68);
          const sideIntake = new THREE.Mesh(new THREE.CircleGeometry(0.24, 12), darkMechM);
          sideIntake.position.set(s * 0.74, -0.12, -1.67);
          const strut = new THREE.Mesh(
            new THREE.CylinderGeometry(0.038, 0.038, 0.48, 8).rotateZ(Math.PI / 2),
            darkMechM,
          );
          strut.position.set(s * 0.52, -0.1, -2.4);
          chassis.add(sidePod, sideRim, sideIntake, strut);
        }
      }

      const airFlaps: THREE.Object3D[] = [];

      const buildNacelle = (side: 1 | -1) => {
        const nac = new THREE.Group();
        nac.position.set(side * sp.nacelleSpan, 0.06, 3.8);

        // Exposed dark mechanical inner turbine core + compressor rings + copper fuel pipes
        const core = new THREE.Mesh(
          new THREE.CylinderGeometry(sp.nacelleRad * 0.84, sp.nacelleRad * 0.76, sp.nacelleLen * 0.96, 22)
            .rotateX(Math.PI / 2),
          darkMechM,
        );
        nac.add(core);

        for (let r = -1; r <= 1; r++) {
          const ring = new THREE.Mesh(
            new THREE.CylinderGeometry(sp.nacelleRad * 0.89, sp.nacelleRad * 0.89, 0.14, 20).rotateX(Math.PI / 2),
            steelM,
          );
          ring.position.z = r * 1.1;
          nac.add(ring);
        }

        // Partial weathered painted cowling leaving inner engine piping & cylinder heads exposed!
        const cowlShell = new THREE.Mesh(
          new THREE.CylinderGeometry(
            sp.nacelleRad * 0.98,
            sp.nacelleRad * 0.88,
            sp.nacelleLen * 0.68,
            20,
            1,
            true,
            side > 0 ? -0.35 : Math.PI - 0.85,
            Math.PI * 1.2,
          ).rotateX(Math.PI / 2),
          priM,
        );
        cowlShell.position.z = 0.28;

        const intakeRim = new THREE.Mesh(
          new THREE.TorusGeometry(sp.nacelleRad * 0.96, 0.065, 10, 22),
          steelM,
        );
        intakeRim.position.z = sp.nacelleLen * 0.48;

        const pipe = new THREE.Mesh(
          new THREE.CylinderGeometry(0.04, 0.04, sp.nacelleLen * 0.75, 8).rotateX(Math.PI / 2),
          copperM,
        );
        pipe.position.set(-side * sp.nacelleRad * 0.82, 0.28, -0.15);
        nac.add(cowlShell, intakeRim, pipe);

        if (sp.splitX) {
          // Sebulba's realistic Split-X quad intake cowling scoops
          for (const vAng of [0.68, -0.68, 2.46, -2.46]) {
            const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.14, 2.25), priM);
            scoop.position.set(
              Math.cos(vAng) * (sp.nacelleRad * 0.86),
              Math.sin(vAng) * (sp.nacelleRad * 0.86),
              sp.nacelleLen * 0.22,
            );
            scoop.rotation.z = vAng + Math.PI * 0.5;
            scoop.rotation.y = Math.cos(vAng) * 0.14;
            nac.add(scoop);
          }
        }
        if (sp.ramHorns) {
          const horn = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.24, 2.3), priM);
          horn.position.set(side * 0.36, 0.08, 0.85);
          horn.rotation.y = -side * 0.3;
          nac.add(horn);
        }
        if (sp.quadEngines) {
          const uCore = new THREE.Mesh(
            new THREE.CylinderGeometry(sp.nacelleRad * 0.78, sp.nacelleRad * 0.7, sp.nacelleLen * 0.82, 18)
              .rotateX(Math.PI / 2),
            priM,
          );
          uCore.position.set(-side * 0.14, 1.08, -0.1);
          nac.add(uCore);
        }

        // 3 articulated radial airbrake flaps
        for (const fa of [side * 0.52, side * 1.57, side * 2.5]) {
          const flapPiv = new THREE.Group();
          flapPiv.position.set(Math.sin(fa) * sp.nacelleRad * 0.94, Math.cos(fa) * sp.nacelleRad * 0.94, 0.75);
          flapPiv.rotation.z = -fa;
          const flapMesh = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.52, 1.25), secM);
          flapMesh.position.set(0, 0.24, -0.35);
          flapPiv.add(flapMesh);
          nac.add(flapPiv);
          airFlaps.push(flapPiv);
        }

        // 12-blade titanium turbofan rotor
        const fan = new THREE.Group();
        fan.position.z = sp.nacelleLen * 0.44;
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.5, 14).rotateX(Math.PI / 2), steelM);
        cone.position.z = 0.14;
        fan.add(cone);
        for (let b = 0; b < 12; b++) {
          const ba = (b / 12) * Math.PI * 2;
          const blade = new THREE.Mesh(new THREE.BoxGeometry(0.09, sp.nacelleRad * 0.84, 0.025), steelM);
          blade.position.set(Math.cos(ba) * sp.nacelleRad * 0.44, Math.sin(ba) * sp.nacelleRad * 0.44, 0);
          blade.rotation.z = ba + Math.PI * 0.5;
          blade.rotation.y = 0.4;
          fan.add(blade);
        }
        nac.add(fan);

        // Inboard circular violet electromagnetic binder coupling coil (Reference Images 3 & 4!)
        const coilDrum = new THREE.Mesh(
          new THREE.CylinderGeometry(0.28, 0.32, 0.24, 16).rotateZ(Math.PI / 2),
          binderHousingM,
        );
        coilDrum.position.set(-side * (sp.nacelleRad * 0.94), 0, sp.nacelleLen * 0.34);
        const coilEmitter = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.16, 0.08, 14).rotateZ(Math.PI / 2),
          emitterM,
        );
        coilEmitter.position.set(-side * (sp.nacelleRad * 1.08), 0, sp.nacelleLen * 0.34);
        nac.add(coilDrum, coilEmitter);

        // Multi-petal scorched afterburner nozzle + realistic white-amber jet exhaust cone
        const nozzle = new THREE.Mesh(
          new THREE.CylinderGeometry(sp.nacelleRad * 0.78, sp.nacelleRad * 0.68, 0.62, 16).rotateX(Math.PI / 2),
          darkMechM,
        );
        nozzle.position.z = -sp.nacelleLen * 0.5;
        nac.add(nozzle);

        const plume = new THREE.Group();
        plume.position.z = -sp.nacelleLen * 0.54;
        const pOuter = new THREE.Mesh(
          new THREE.ConeGeometry(sp.nacelleRad * 0.76, 3.8, 12, 1, true).rotateX(-Math.PI / 2),
          plumeOuterM,
        );
        pOuter.position.z = -1.9;
        const pCore = new THREE.Mesh(
          new THREE.ConeGeometry(sp.nacelleRad * 0.38, 2.2, 10, 1, true).rotateX(-Math.PI / 2),
          plumeCoreM,
        );
        pCore.position.z = -1.1;
        plume.userData.keepForGlb = true;
        plume.add(pOuter, pCore);
        nac.add(plume);

        // Braided brushed-steel control cable back to cockpit outrigger
        const cable = new THREE.Mesh(
          new THREE.CylinderGeometry(0.028, 0.028, 4.5, 8).rotateX(Math.PI / 2),
          steelM,
        );
        cable.userData.keepForGlb = true;
        cable.position.set(side * sp.nacelleSpan * 0.54, -0.02, 0.42);
        cable.rotation.y = side * -0.22;
        chassis.add(cable);

        nac.userData.keepForGlb = true;
        fan.userData.keepForGlb = true;
        chassis.add(nac);
        return { nac, fan, plume };
      };

      const leftN = buildNacelle(1);
      const rightN = buildNacelle(-1);

      // Multi-layered glowing violet-magenta plasma binder beam + twin crackling arcs!
      const binderSpan = Math.max(0.6, (sp.nacelleSpan - sp.nacelleRad * 1.05) * 2);
      const binderBeam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.085, 0.085, binderSpan, 8).rotateZ(Math.PI / 2),
        new THREE.MeshBasicMaterial({
          color: sp.binderHex,
          transparent: true,
          opacity: 0.46,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      binderBeam.position.set(0, 0.06, 3.8 + sp.nacelleLen * 0.34);

      const makeBinderArc = (color: number, opacity: number) => {
        const arr = new Float32Array(11 * 3);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        const line = new THREE.Line(
          geo,
          new THREE.LineBasicMaterial({
            color,
            transparent: true,
            opacity,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        line.frustumCulled = false;
        return { line, arr };
      };
      const arcA = makeBinderArc(0xe858ff, 0.96);
      const arcB = makeBinderArc(0x4ef6ff, 0.92);
      binderBeam.userData.keepForGlb = true;
      arcA.line.userData.keepForGlb = true;
      arcB.line.userData.keepForGlb = true;
      chassis.add(binderBeam, arcA.line, arcB.line);

      this.racerGroup.add(group);
      this.allAiRacers.push({
        id: sp.id,
        name: sp.name,
        accent: sp.accent,
        group,
        chassis,
        nacelleL: leftN.nac,
        nacelleR: rightN.nac,
        fanL: leftN.fan,
        fanR: rightN.fan,
        plumeL: leftN.plume,
        plumeR: rightN.plume,
        airFlaps,
        binderLineA: arcA.line,
        binderLineB: arcB.line,
        binderPosA: arcA.arr,
        binderPosB: arcB.arr,
        binderBeam,
        pos: new THREE.Vector3(),
        yaw: 0,
        roll: 0,
        pitch: 0,
        s: -14,
        speed: 0,
        laneOffset: 0,
        lateralVel: 0,
        targetLane: 0,
        laneTimer: 2,
        basePace: sp.basePace,
        cornerGripG: sp.cornerGripG,
        boostBurstT: 0,
        boostCD: 4,
        fanAngle: 0,
        dustAcc: 0,
        smokeAcc: 0,
        hp: 100,
        maxHp: 100,
        destroyed: false,
        respawnT: 0,
        hitCD: 0,
        braking: 0,
        finished: false,
        finishTime: 0,
        shortcutIdx: -1,
        shortcutS: 0,
        jumpY: 0,
        jumpVy: 0,
        rampCD: 0,
      });
    }
  }

  // ==========================================================================
  // Fast Spatial-Grid Track Lookup & 3D Superelevated Floor Override
  // ==========================================================================

  private closestSampleIndex(x: number, z: number): number {
    const gx = Math.floor(x / GRID_CELL);
    const gz = Math.floor(z / GRID_CELL);
    let bestIdx = -1;
    let bestDSq = Infinity;

    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const key = (((gx + dx) + 4096) << 13) | (((gz + dz) + 4096) & 8191);
        const bucket = this.spatialGrid.get(key);
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const idx = bucket[k];
          const smp = this.samples[idx];
          const dSq = (x - smp.x) * (x - smp.x) + (z - smp.z) * (z - smp.z);
          if (dSq < bestDSq) {
            bestDSq = dSq;
            bestIdx = idx;
          }
        }
      }
    }

    if (bestIdx >= 0) return bestIdx;

    for (let i = 0; i < this.samples.length; i += 4) {
      const smp = this.samples[i];
      const dSq = (x - smp.x) * (x - smp.x) + (z - smp.z) * (z - smp.z);
      if (dSq < bestDSq) {
        bestDSq = dSq;
        bestIdx = i;
      }
    }
    return Math.max(0, bestIdx);
  }

  private sampleAtS(s: number): TrackSample {
    const n = this.samples.length;
    const wrapped = ((s % this.totalLen) + this.totalLen) % this.totalLen;
    const fIdx = (wrapped / this.totalLen) * n;
    const i0 = Math.floor(fIdx) % n;
    const i1 = (i0 + 1) % n;
    const t = fIdx - Math.floor(fIdx);
    const a = this.samples[i0];
    const b = this.samples[i1];
    return {
      s: wrapped,
      x: lerp(a.x, b.x, t),
      y: lerp(a.y, b.y, t),
      z: lerp(a.z, b.z, t),
      tx: lerp(a.tx, b.tx, t),
      ty: lerp(a.ty, b.ty, t),
      tz: lerp(a.tz, b.tz, t),
      nx: lerp(a.nx, b.nx, t),
      nz: lerp(a.nz, b.nz, t),
      halfWidth: lerp(a.halfWidth, b.halfWidth, t),
      curvature: lerp(a.curvature, b.curvature, t),
      canyonWallH: lerp(a.canyonWallH, b.canyonWallH, t),
      wallSlopeOut: lerp(a.wallSlopeOut, b.wallSlopeOut, t),
      inCave: lerp(a.inCave, b.inCave, t),
    };
  }

  private buildAmbientSkyhoppers(): void {
    // Ambient Luke's T-16 Skyhopper (t16_skyhopper.glb) low-altitude canyon flybys swooping through Beggar's Canyon
    const count = this.game.isMobileGraphics ? 1 : 2;
    for (let i = 0; i < count; i++) {
      const grp = new THREE.Group();
      const mount = (mdl: THREE.Group) => {
        mdl.scale.setScalar(1.35);
        grp.add(mdl);
      };
      const cached = cloneFotgModel('t16_skyhopper');
      if (cached) {
        mount(cached);
      } else {
        void loadFotgModel('t16_skyhopper', this.game.isMobileGraphics)
          .then((m) => { if (m) mount(m); })
          .catch(() => {});
      }
      this.circuitRoot.add(grp);
      this.skyhoppers.push({
        group: grp,
        s: this.totalLen * (0.14 + i * 0.44),
        speed: 142 + i * 22,
        baseAlt: 24 + i * 10,
        latPhase: i * 2.4,
        latAmp: 0.58,
      });
    }
  }

  private updateAmbientSkyhoppers(dt: number): void {
    if (!this.skyhoppers.length || !this.samples.length) return;
    for (let i = 0; i < this.skyhoppers.length; i++) {
      const sh = this.skyhoppers[i];
      sh.s = (sh.s + sh.speed * dt) % this.totalLen;
      sh.latPhase += dt * 1.15;
      const smp = this.sampleAtS(sh.s);
      const ahead = this.sampleAtS((sh.s + 26) % this.totalLen);
      const lat = Math.sin(sh.latPhase) * smp.halfWidth * sh.latAmp;
      const latAhead = Math.sin(sh.latPhase + 0.22) * ahead.halfWidth * sh.latAmp;
      // Climb cleanly above Laguna Cave roof whenever passing over the subterranean section
      const caveClimb = smp.inCave * 44;
      const y = smp.y + sh.baseAlt + Math.sin(sh.latPhase * 1.6) * 4.5 + caveClimb;
      const yAhead = ahead.y + sh.baseAlt + Math.sin(sh.latPhase * 1.6 + 0.3) * 4.5 + ahead.inCave * 44;
      const x = smp.x + smp.nx * lat;
      const z = smp.z + smp.nz * lat;
      const ax = ahead.x + ahead.nx * latAhead;
      const az = ahead.z + ahead.nz * latAhead;
      sh.group.position.set(x, y, z);
      sh.group.rotation.order = 'YXZ';
      sh.group.rotation.y = Math.atan2(ax - x, az - z);
      sh.group.rotation.x = clamp(-Math.atan2(yAhead - y, Math.max(8, Math.hypot(ax - x, az - z))), -0.35, 0.35);
      sh.group.rotation.z = clamp(-Math.cos(sh.latPhase) * 0.42 - smp.curvature * 14, -0.68, 0.68);
    }
  }

  floorAt(x: number, z: number, shortcutHint?: number): number {
    if (!this.samples.length) return 18;
    // Check if Podracer is currently inside a Split Track Shortcut corridor (supports both P1 and P2 across junction tips!)
    const hint = shortcutHint !== undefined ? shortcutHint : (this.activeFloorShortcutHint ?? this.playerShortcutIdx);
    const scHit = this.findClosestShortcutHit(x, z, hint, true);
    if (scHit && scHit.distSq < (scHit.smp.halfWidth + 5.5) * (scHit.smp.halfWidth + 5.5)) {
      const mainIdx = this.closestSampleIndex(x, z);
      const mainCur = this.samples[mainIdx];
      const mainDistSq = (x - mainCur.x) * (x - mainCur.x) + (z - mainCur.z) * (z - mainCur.z);
      // Prefer shortcut surface when committed to it or closer to shortcut centerline than main road
      if (hint === scHit.scIdx || scHit.distSq <= mainDistSq) {
        const smp = this.sampleShortcutAtS(scHit.scIdx, scHit.s);
        const rampEval = this.evalRampHeight(scHit.s, scHit.lat, scHit.scIdx);
        const lat = Math.abs(scHit.lat);
        if (lat <= smp.halfWidth) return smp.y + rampEval.lift;
        const over = lat - smp.halfWidth;
        if (over <= 2.2) return smp.y + rampEval.lift + (over / 2.2) * 0.45;
        return smp.y + 0.45 + Math.min(24, (over - 2.2) * 1.6);
      }
    }

    const idx = this.closestSampleIndex(x, z);
    const cur = this.samples[idx];
    const next = this.samples[(idx + 1) % this.samples.length];
    const prev = this.samples[(idx - 1 + this.samples.length) % this.samples.length];

    const dx = x - cur.x;
    const dz = z - cur.z;
    const along = dx * cur.tx + dz * cur.tz;
    const stepLen = this.totalLen / this.samples.length;
    let baseH = cur.y;
    if (along >= 0) {
      baseH = lerp(cur.y, next.y, clamp(along / stepLen, 0, 1));
    } else {
      baseH = lerp(cur.y, prev.y, clamp(-along / stepLen, 0, 1));
    }

    const sHere = (cur.s + along + this.totalLen) % this.totalLen;
    const signedLat = dx * cur.nx + dz * cur.nz;
    const rampEval = this.evalRampHeight(sHere, signedLat, -1);
    const lat = Math.abs(signedLat);
    if (lat <= cur.halfWidth) return baseH + rampEval.lift;
    const over = lat - cur.halfWidth;
    if (over <= 2.4) {
      return baseH + rampEval.lift + (over / 2.4) * 0.55;
    }
    return baseH + 0.55 + Math.min(26, (over - 2.4) * 1.6);
  }

  // ==========================================================================
  // Per-Frame Simulation: Cave Lighting, Countdown, AI & Combat Collisions
  // ==========================================================================

  update(dt: number): void {
    if (!this.active || !this.built) return;
    const clampedDt = Math.min(dt, 0.05);
    this.wallScrapeCD = Math.max(0, this.wallScrapeCD - clampedDt);
    this.p2WallScrapeCD = Math.max(0, this.p2WallScrapeCD - clampedDt);
    this.podHitCD = Math.max(0, this.podHitCD - clampedDt);
    this.p1p2HitCD = Math.max(0, this.p1p2HitCD - clampedDt);
    this.playerRampCD = Math.max(0, this.playerRampCD - clampedDt);
    this.p2RampCD = Math.max(0, this.p2RampCD - clampedDt);

    this.skyGroup.position.set(this.game.camera.position.x, 0, this.game.camera.position.z);

    // Step Player 2's dedicated Podracer physics & visuals when Splitscreen is active
    const p2 = this.splitscreen ? this.p2Pod : null;
    if (p2 && p2.group.visible) {
      p2.pre();
      const subSteps = 2;
      const sh = clampedDt / subSteps;
      this.activeFloorShortcutHint = this.p2ShortcutIdx;
      for (let i = 0; i < subSteps; i++) p2.fixed(sh);
      this.activeFloorShortcutHint = null;
      p2.setStandaloneRider(!p2.destroyed, this.game.p2CamMode !== 'cockpit');
      p2.syncVisual(clampedDt);
    }

    // Swoop ambient Luke's T-16 Skyhoppers through Beggar's Canyon
    if (this.skyhoppers.length > 0) {
      this.updateAmbientSkyhoppers(clampedDt);
    }

    // Smoothly transition lighting & fog when plunging through the Laguna Subterranean Cave
    const pod = this.playerPod;
    if (pod) {
      const pSmp = this.samples[this.playerLastSampleIdx] ?? this.samples[0];
      const nextCave = damp(this.caveBlend, pSmp.inCave, 5.5, clampedDt);
      if (Math.abs(nextCave - this.caveBlend) > 0.002) {
        this.caveBlend = nextCave;
        this.applyAtmosphere(this.caveBlend);
      }
    }

    // 1. 3 - 2 - 1 - GO! Boonta Eve Starting Grid Countdown
    if (this.countdown > 0) {
      this.countdown -= clampedDt;
      const secLeft = Math.ceil(Math.max(0, this.countdown));
      if (secLeft < this.lastBeepSec && secLeft >= 1 && secLeft <= 3) {
        this.lastBeepSec = secLeft;
        this.playRaceHorn(false);
        const lit = 4 - secLeft;
        for (let i = 0; i < this.startLampMats.length; i++) {
          this.startLampMats[i].color.setHex(i < lit + 1 ? 0xff3628 : 0x2a1414);
        }
      }
      if (this.countdown <= 0) {
        this.countdown = 0;
        this.goFlashT = 1.35;
        this.playRaceHorn(true);
        for (const m of this.startLampMats) m.color.setHex(0x38ff7a);
        this.game.hud?.toast(`${this.getCircuitMeta().name.toUpperCase()} - GO!`, '#5ef59a');
        this.game.input.rumble(220, 0.45, 0.7);
      } else {
        for (const r of this.aiRacers) this.placeAIAtS(r, clampedDt);
        return;
      }
    }

    if (this.goFlashT > 0) this.goFlashT = Math.max(0, this.goFlashT - clampedDt);
    const allHumansFinished = this.splitscreen ? (this.playerFinished && this.p2Finished) : this.playerFinished;
    if (!allHumansFinished) {
      this.elapsed += clampedDt;
    }

    // 2. Player 1 & Player 2 Progress, Canyon/Cave Wall Impacts & Stalagmite/Boulder/Pinch Collisions
    if (pod && !pod.destroyed) {
      this.updatePlayerTrackContainment(pod, clampedDt, false);
    }
    if (p2 && !p2.destroyed) {
      this.updatePlayerTrackContainment(p2, clampedDt, true);
    }

    // 3. Rival AI Podracers + Mutual Combat Damage Collisions
    for (let i = 0; i < this.aiRacers.length; i++) {
      this.updateAIRacer(this.aiRacers[i], clampedDt);
    }
    this.resolvePodCollisions();

    // 4. Finish Modal after crossing the Grand Arena Skybridge
    const anyHumanFinished = this.playerFinished || (this.splitscreen && this.p2Finished);
    if (anyHumanFinished && !this.finishModalShown) {
      this.finishDelayT += clampedDt;
      const waitLimit = allHumansFinished ? 1.25 : 10.0;
      if (this.finishDelayT >= waitLimit) {
        this.finishModalShown = true;
        this.onRaceFinish?.(this.getStatus());
      }
    }
  }

  private playRaceHorn(isGo: boolean): void {
    const ext = this.game.audio as unknown as {
      uiBeep?: (freq?: number, dur?: number) => void;
      afterburnerStart?: () => void;
    };
    if (isGo) {
      ext.afterburnerStart?.();
    } else if (ext.uiBeep) {
      ext.uiBeep(520, 0.11);
    }
  }

  private updatePlayerTrackContainment(pod: Podracer, dt: number, isP2 = false): void {
    const idx = this.closestSampleIndex(pod.pos.x, pod.pos.z);
    const mainSmp = this.samples[idx];
    const n = this.samples.length;

    const prevScIdx = isP2 ? this.p2ShortcutIdx : this.playerShortcutIdx;
    const scHit = this.findClosestShortcutHit(pod.pos.x, pod.pos.z, prevScIdx);
    const mainDx = pod.pos.x - mainSmp.x;
    const mainDz = pod.pos.z - mainSmp.z;
    const mainDistSq = mainDx * mainDx + mainDz * mainDz;

    // Enter or remain on a Split Track Shortcut branch when inside its narrow technical corridor
    let activeScIdx = -1;
    if (scHit && (scHit.distSq < mainDistSq || (prevScIdx === scHit.scIdx && scHit.sampleIdx > 1 && scHit.sampleIdx < this.shortcuts[scHit.scIdx].samples.length - 2))) {
      activeScIdx = scHit.scIdx;
    }
    if (activeScIdx >= 0 && prevScIdx !== activeScIdx && !isP2) {
      const sc = this.shortcuts[activeScIdx];
      const savedM = Math.max(40, Math.round(sc.mainLen - sc.branchLen));
      this.game.hud?.toast(`SHORTCUT: ${sc.name.toUpperCase()} (-${savedM}m!)`, '#58f4ff');
    }
    if (isP2) this.p2ShortcutIdx = activeScIdx;
    else this.playerShortcutIdx = activeScIdx;

    const lastIdx = isP2 ? this.p2LastSampleIdx : this.playerLastSampleIdx;
    let unwrappedS = isP2 ? this.p2UnwrappedS : this.playerUnwrappedS;
    let maxCp = isP2 ? this.p2MaxCheckpoint : this.playerMaxCheckpoint;

    let activeSmp: TrackSample = mainSmp;
    let activeSVal = mainSmp.s;
    let activeLat = mainDx * mainSmp.nx + mainDz * mainSmp.nz;

    if (activeScIdx >= 0 && scHit) {
      const sc = this.shortcuts[activeScIdx];
      activeSmp = this.sampleShortcutAtS(activeScIdx, scHit.s);
      activeSVal = scHit.s;
      activeLat = scHit.lat;

      // Map shortcut progress smoothly onto main-track unwrapped S so standings & checkpoints stay monotonic!
      const scFrac = clamp(scHit.s / Math.max(1, sc.branchLen), 0, 1);
      const mappedS = lerp(sc.startS, sc.endS, scFrac);
      const lapTurn = Math.round((unwrappedS - mappedS) / this.totalLen);
      unwrappedS = Math.max(unwrappedS, lapTurn * this.totalLen + mappedS);
      const cp = Math.floor(clamp(unwrappedS / this.totalLen, 0, 0.999) * 20);
      if (cp > maxCp && cp <= maxCp + 5) maxCp = cp;
      if (isP2) {
        this.p2LastSampleIdx = idx;
        this.p2UnwrappedS = unwrappedS;
        this.p2MaxCheckpoint = maxCp;
      } else {
        this.playerLastSampleIdx = idx;
        this.playerUnwrappedS = unwrappedS;
        this.playerMaxCheckpoint = maxCp;
      }
    } else {
      let dIdx = idx - lastIdx;
      if (dIdx > n / 2) dIdx -= n;
      else if (dIdx < -n / 2) dIdx += n;

      if (Math.abs(dIdx) < n / 4) {
        const stepLen = this.totalLen / n;
        const subAlong = clamp(mainDx * mainSmp.tx + mainDz * mainSmp.tz, -stepLen, stepLen);
        activeSVal = (mainSmp.s + subAlong + this.totalLen) % this.totalLen;
        unwrappedS += dIdx * stepLen;
        const lapTurn = Math.round((unwrappedS - mainSmp.s) / this.totalLen);
        unwrappedS = lapTurn * this.totalLen + mainSmp.s + subAlong;

        const cp = Math.floor(clamp(unwrappedS / this.totalLen, 0, 0.999) * 20);
        if (cp > maxCp && cp <= maxCp + 5) {
          maxCp = cp;
        }
        if (isP2) {
          this.p2LastSampleIdx = idx;
          this.p2UnwrappedS = unwrappedS;
          this.p2MaxCheckpoint = maxCp;
        } else {
          this.playerLastSampleIdx = idx;
          this.playerUnwrappedS = unwrappedS;
          this.playerMaxCheckpoint = maxCp;
        }
      }
    }

    // Canyon Launch Ramp airborne jump trigger!
    const rampEval = this.evalRampHeight(activeSVal, activeLat, activeScIdx);
    const rampReady = isP2 ? this.p2RampCD <= 0 : this.playerRampCD <= 0;
    if (rampEval.ramp && rampEval.u >= 0.76 && pod.speed > 30 && rampReady) {
      if (isP2) this.p2RampCD = 1.6;
      else this.playerRampCD = 1.6;
      const spdMult = clamp(pod.speed / 72, 0.65, 1.32);
      const launchVy = rampEval.ramp.launchVy * spdMult;
      pod.launchJump?.(launchVy, 0.45);
      this.game.fx.burst(pod.pos.clone().setY(pod.pos.y - 0.5), 0xe8c488, 22, 12, { life: 0.55, gravity: 4, up: 4 });
      if (!isP2) {
        this.game.cam.shake(0.18);
        this.game.hud?.toast(`AIRBORNE - ${rampEval.ramp.name.toUpperCase()}!`, '#78f2ff');
      }
      (pod.inputOverride ?? this.game.input).rumble(140, 0.35, 0.65);
    }

    const alreadyFin = isP2 ? this.p2Finished : this.playerFinished;
    if (!alreadyFin && maxCp >= 16 && unwrappedS >= this.totalLen) {
      if (isP2) {
        this.p2Finished = true;
        this.p2FinishTime = this.elapsed;
        const st = this.getStatus();
        const p2Place = st.p2?.place ?? 2;
        const ord = p2Place === 1 ? '1ST' : p2Place === 2 ? '2ND' : p2Place === 3 ? '3RD' : '4TH';
        this.game.hud?.toast(`P2 FINISH! ${ord} PLACE (${this.formatTime(this.p2FinishTime)})`, p2Place === 1 ? '#5ef59a' : '#ffd84f');
      } else {
        this.playerFinished = true;
        this.playerFinishTime = this.elapsed;
        const st = this.getStatus();
        const ord = st.place === 1 ? '1ST' : st.place === 2 ? '2ND' : st.place === 3 ? '3RD' : '4TH';
        const tag = this.splitscreen ? 'P1 FINISH!' : 'FINISH!';
        this.game.hud?.toast(`${tag} ${ord} PLACE (${this.formatTime(this.playerFinishTime)})`, st.place === 1 ? '#5ef59a' : '#ffd84f');
        this.game.hud?.flare('#ffd868', 0.65, 0.5, 0.45, 0.6);
      }
      (pod.inputOverride ?? this.game.input).rumble(380, 0.55, 0.85);
    }

    // Track/canyon/cave/shortcut wall containment (opens seamlessly at Split Shortcut entry/exit mouths!)
    const smp = activeSmp;
    const lat = activeLat;
    const podRoll = (pod.tilt ?? 0) * 1.35;
    const tiltNarrow = 1.75 * Math.abs(Math.cos(podRoll)) + 0.85;
    const maxLat = Math.max(4.5, smp.halfWidth + 0.6 - tiltNarrow);
    const scrapeReady = isP2 ? this.p2WallScrapeCD <= 0 : this.wallScrapeCD <= 0;

    let openSide = 0;
    if (activeScIdx < 0) {
      for (let si = 0; si < this.shortcuts.length; si++) {
        const sc = this.shortcuts[si];
        if (Math.abs(mainSmp.s - sc.startS) < 24) openSide = sc.entrySide;
        else if (Math.abs(mainSmp.s - sc.endS) < 24) openSide = sc.exitSide;
      }
    }

    const wallSign = lat >= 0 ? 1 : -1;
    if (Math.abs(lat) > maxLat && (openSide === 0 || wallSign !== openSide)) {
      const sign = wallSign;
      const pen = Math.abs(lat) - maxLat;
      pod.pos.x -= smp.nx * sign * pen;
      pod.pos.z -= smp.nz * sign * pen;

      const vNorm = pod.vel.x * smp.nx * sign + pod.vel.z * smp.nz * sign;
      if (vNorm > 0) {
        pod.vel.x -= smp.nx * sign * vNorm * 1.22;
        pod.vel.z -= smp.nz * sign * vNorm * 1.22;
        const speedLoss = clamp(1 - vNorm * 0.0085, 0.72, 0.96);
        pod.vel.multiplyScalar(speedLoss);
        if (vNorm > 10 && scrapeReady) {
          if (isP2) this.p2WallScrapeCD = 0.18;
          else this.wallScrapeCD = 0.18;
          const wallDmg = clamp(vNorm * 0.34, 4, 24);
          this.game.fx.burst(pod.pos.clone().setY(pod.pos.y + 0.5), 0xffb24c, 14, 9, { life: 0.3 });
          if (!isP2) this.game.cam.shake(clamp(vNorm * 0.008, 0.08, 0.34));
          (pod.inputOverride ?? this.game.input).rumble(105, 0.4, 0.62);
          pod.applyCollisionDamage(wallDmg, smp.inCave > 0.5 ? 'Slammed cavern wall' : 'Crashed into canyon wall');
          if (pod.destroyed) return;
        }
      }
    }

    // Pinch-gates, Cave Stalagmites & Desert Boulder Hazards
    const podSpan = 1.75 * Math.abs(Math.cos(podRoll)) + 0.88;
    for (let i = 0; i < this.hazardPillars.length; i++) {
      const pil = this.hazardPillars[i];
      const px = pod.pos.x - pil.x;
      const pz = pod.pos.z - pil.z;
      const minR = pil.radius + podSpan;
      const dSq = px * px + pz * pz;
      if (dSq < minR * minR && pod.pos.y < pil.y + pil.height) {
        const d = Math.sqrt(Math.max(1e-4, dSq));
        const nx = px / d;
        const nz = pz / d;
        const pen = minR - d;
        pod.pos.x += nx * pen;
        pod.pos.z += nz * pen;
        const vn = pod.vel.x * nx + pod.vel.z * nz;
        if (vn < 0) {
          pod.vel.x -= nx * vn * 1.28;
          pod.vel.z -= nz * vn * 1.28;
          pod.vel.multiplyScalar(0.76);
          const pilReady = isP2 ? this.p2WallScrapeCD <= 0 : this.wallScrapeCD <= 0;
          if (pilReady) {
            if (isP2) this.p2WallScrapeCD = 0.24;
            else this.wallScrapeCD = 0.24;
            const hitDmg = clamp(10 + Math.abs(vn) * 0.36, 12, 30);
            this.game.fx.burst(pod.pos.clone().setY(pod.pos.y + 0.6), 0xff9234, 22, 11, { life: 0.36 });
            if (!isP2) this.game.cam.shake(0.34);
            (pod.inputOverride ?? this.game.input).rumble(160, 0.58, 0.85);
            pod.applyCollisionDamage(hitDmg, `Struck ${pil.label.toLowerCase()}`);
            if (pod.destroyed) return;
          }
        }
      }
    }

    // Desert sand rooster-tail behind turbines
    if (dt > 0 && smp.inCave < 0.7 && pod.speed > 26 && Math.random() < Math.min(1, dt * 30)) {
      _v1.set(
        pod.pos.x - Math.sin(pod.yaw) * 3.5 + (Math.random() - 0.5) * 2.6,
        pod.pos.y - 0.8,
        pod.pos.z - Math.cos(pod.yaw) * 3.5 + (Math.random() - 0.5) * 2.6,
      );
      this.game.fx.burst(_v1, 0xd8b07a, 2, 4.8, { life: 0.45, gravity: 1.5, up: 1.8, drag: 2.2 });
    }
  }

  private wreckAIRacer(ai: AIRacer, reason: string): void {
    if (ai.destroyed) return;
    ai.destroyed = true;
    ai.hp = 0;
    ai.speed = 0;
    ai.lateralVel = 0;
    ai.boostBurstT = 0;
    ai.respawnT = 3.8;
    ai.chassis.visible = false;

    this.game.fx.explosion(ai.pos, 2.1);
    this.game.fx.flash(ai.pos, 0xff9632, 11, 0.32);
    this.game.debris?.burst(ai.pos, 6, 0.68, 36);
    this.game.audio.explosion(ai.pos);
    this.game.cam.shake(0.45);
    this.game.input.rumble(280, 0.65, 0.9);
    this.game.hud?.toast(`${ai.name} WRECKED! (${reason})`, '#ff9c3c');
  }

  private updateAIRacer(r: AIRacer, dt: number): void {
    r.hitCD = Math.max(0, r.hitCD - dt);
    r.rampCD = Math.max(0, r.rampCD - dt);

    if (r.destroyed) {
      r.respawnT -= dt;
      if (r.respawnT > 0) {
        if (Math.random() < Math.min(1, dt * 12)) {
          _v3.set(r.pos.x + (Math.random() - 0.5) * 2.2, r.pos.y + 0.4, r.pos.z + (Math.random() - 0.5) * 2.2);
          this.game.fx.burst(_v3, 0x2c3038, 2, 3.0, { life: 0.85, gravity: -1.6, up: 1.8, drag: 1.5 });
        }
        return;
      }
      r.destroyed = false;
      r.hp = r.maxHp;
      r.speed = 38;
      r.laneOffset = 0;
      r.lateralVel = 0;
      r.shortcutIdx = -1;
      r.shortcutS = 0;
      r.jumpY = 0;
      r.jumpVy = 0;
      r.chassis.visible = true;
      this.game.fx.burst(r.pos.clone().setY(r.pos.y + 0.7), 0x56f0ff, 22, 6, { life: 0.36 });
    }

    const prevMainS = r.s;
    const onShortcut = r.shortcutIdx >= 0 && r.shortcutIdx < this.shortcuts.length;
    const smp = onShortcut ? this.sampleShortcutAtS(r.shortcutIdx, r.shortcutS) : this.sampleAtS(r.s);
    const ahead1 = onShortcut
      ? this.sampleShortcutAtS(r.shortcutIdx, r.shortcutS + 32)
      : this.sampleAtS(r.s + 38);
    const ahead2 = onShortcut
      ? this.sampleShortcutAtS(r.shortcutIdx, r.shortcutS + 68)
      : this.sampleAtS(r.s + 82);
    const peakCurv = Math.max(Math.abs(smp.curvature), Math.abs(ahead1.curvature), Math.abs(ahead2.curvature));

    // Physics-based corner braking: tight R=36..52m switchbacks force AI racers to brake & flare airbrakes too!
    const cornerMaxSpd = Math.sqrt(r.cornerGripG / Math.max(0.0018, peakCurv));
    let targetSpd = Math.min(r.basePace, cornerMaxSpd);
    if (onShortcut) targetSpd *= 0.96; // High-risk narrow slot canyon slightly tightens pace, while still saving real distance!

    r.boostCD -= dt;
    if (r.boostCD <= 0 && peakCurv < 0.0065) {
      r.boostBurstT = 1.9 + this.rnd() * 1.1;
      r.boostCD = 5.6 + this.rnd() * 3.2;
    }
    if (r.boostBurstT > 0) {
      if (peakCurv > 0.011) {
        // Cancel boost when braking hard for a hairpin
        r.boostBurstT = 0;
      } else {
        r.boostBurstT = Math.max(0, r.boostBurstT - dt);
        targetSpd += 19.5;
      }
    }

    // Competitive rubber-banding: rivals race hard so you must brake cleanly & boost straights to beat Sebulba
    if (!r.finished && !this.playerFinished) {
      const gap = r.s - this.playerUnwrappedS;
      if (gap > 125) {
        targetSpd -= clamp((gap - 125) * 0.048, 0, 7.5);
      } else if (gap < -75) {
        targetSpd += clamp((-75 - gap) * 0.075, 0, 12.5);
      }
    }

    const isBraking = targetSpd < r.speed - 4;
    r.braking = damp(r.braking, isBraking ? 1 : 0, 10, dt);
    r.speed = damp(r.speed, targetSpd, isBraking ? 5.2 : 3.2, dt);

    if (onShortcut) {
      const sc = this.shortcuts[r.shortcutIdx];
      r.shortcutS += r.speed * dt;
      const scFrac = clamp(r.shortcutS / Math.max(1, sc.branchLen), 0, 1);
      r.s = lerp(sc.startS, sc.endS, scFrac);
      if (r.shortcutS >= sc.branchLen) {
        r.s = sc.endS + (r.shortcutS - sc.branchLen);
        r.shortcutIdx = -1;
        r.shortcutS = 0;
      }
    } else {
      r.s += r.speed * dt;
      // AI racers evaluate entering a Split Track Shortcut when crossing its entry mouth!
      for (let si = 0; si < this.shortcuts.length; si++) {
        const sc = this.shortcuts[si];
        if (prevMainS < sc.startS && r.s >= sc.startS) {
          const takeChance = r.id === 'sebulba' || r.id === 'anakin' ? 0.50 : 0.28;
          if (this.rnd() < takeChance) {
            r.shortcutIdx = si;
            r.shortcutS = Math.max(0, r.s - sc.startS);
            r.laneOffset = 0;
            r.targetLane = 0;
          }
        }
      }
    }

    // AI Jump Ramp airborne arc physics
    const aiRamp = this.evalRampHeight(r.shortcutIdx >= 0 ? r.shortcutS : r.s % this.totalLen, r.laneOffset, r.shortcutIdx);
    if (aiRamp.ramp && aiRamp.u >= 0.78 && r.rampCD <= 0 && r.speed > 34) {
      r.rampCD = 1.8;
      r.jumpVy = aiRamp.ramp.launchVy * 0.85;
    }
    if (r.jumpY > 0 || r.jumpVy > 0) {
      r.jumpVy -= 26 * dt;
      r.jumpY += r.jumpVy * dt;
      if (r.jumpY <= 0) {
        r.jumpY = 0;
        r.jumpVy = 0;
      }
    }

    if (!r.finished && r.s >= this.totalLen) {
      r.finished = true;
      r.finishTime = this.elapsed;
    }

    // Dynamic racing line: thread Beggar's Canyon pinch gates, shortcut pillars & Cave stalagmites!
    const frac = (((r.s % this.totalLen) + this.totalLen) % this.totalLen) / this.totalLen;
    const inPinchZone =
      r.shortcutIdx >= 0 ||
      Math.abs(frac - 0.375) < 0.014 ||
      Math.abs(frac - 0.435) < 0.014 ||
      Math.abs(frac - 0.488) < 0.014;

    r.laneTimer -= dt;
    if (r.shortcutIdx >= 0) {
      r.targetLane = r.shortcutIdx === 0 ? -3.0 : 3.0;
    } else if (inPinchZone) {
      r.targetLane = 0;
    } else if (smp.inCave > 0.5) {
      // Avoid mid-cave stalagmites by favoring clear opposite side
      for (let h = 0; h < this.hazardPillars.length; h++) {
        const pil = this.hazardPillars[h];
        if (pil.isPinch) continue;
        const dSq = (ahead1.x - pil.x) * (ahead1.x - pil.x) + (ahead1.z - pil.z) * (ahead1.z - pil.z);
        if (dSq < 26 * 26) {
          const pilLat = (pil.x - ahead1.x) * ahead1.nx + (pil.z - ahead1.z) * ahead1.nz;
          r.targetLane = pilLat >= 0 ? -6.8 : 6.8;
          r.laneTimer = 0.9;
          break;
        }
      }
    } else if (r.laneTimer <= 0) {
      r.laneTimer = 2.2 + this.rnd() * 2.5;
      const safeSpan = Math.max(3, smp.halfWidth - 6.0);
      r.targetLane = (this.rnd() * 2 - 1) * safeSpan * 0.62;
    }

    // Apply physical knockback lateral velocity (slamming an AI rival into a canyon/cave wall deals bonus crush damage!)
    const maxSafeLane = Math.max(3.5, smp.halfWidth - 3.6);
    if (Math.abs(r.lateralVel) > 0.05) {
      r.laneOffset += r.lateralVel * dt;
      r.lateralVel *= Math.exp(-5.5 * dt);
      if (Math.abs(r.laneOffset) > maxSafeLane) {
        const wallImpact = Math.abs(r.lateralVel);
        r.laneOffset = Math.sign(r.laneOffset) * maxSafeLane;
        r.lateralVel = -r.lateralVel * 0.35;
        if (wallImpact > 7) {
          r.hp -= clamp(12 + wallImpact * 0.85, 14, 28);
          r.speed *= 0.82;
          this.game.fx.burst(r.pos.clone().setY(r.pos.y + 0.6), 0xffa83c, 22, 11, { life: 0.34 });
          if (r.hp <= 0) {
            this.wreckAIRacer(r, 'Slammed into rock wall');
            return;
          }
        }
      }
    } else {
      r.laneOffset = damp(r.laneOffset, clamp(r.targetLane, -maxSafeLane, maxSafeLane), 2.8, dt);
    }

    const bankRoll = clamp(-smp.curvature * 32, -0.56, 0.56);
    const wantRoll = inPinchZone ? (r.id === 'gasgano' ? -1.18 : 1.18) : bankRoll;
    r.roll = damp(r.roll, wantRoll, 7.8, dt);
    r.pitch = damp(r.pitch, clamp(-smp.ty * 0.82, -0.38, 0.38), 7.5, dt);

    this.placeAIAtS(r, dt);
  }

  private placeAIAtS(r: AIRacer, dt: number): void {
    const onSc = r.shortcutIdx >= 0 && r.shortcutIdx < this.shortcuts.length;
    const smp = onSc ? this.sampleShortcutAtS(r.shortcutIdx, r.shortcutS) : this.sampleAtS(r.s);
    const rampLift = this.evalRampHeight(onSc ? r.shortcutS : r.s % this.totalLen, r.laneOffset, r.shortcutIdx).lift;
    const wx = smp.x + smp.nx * r.laneOffset;
    const wz = smp.z + smp.nz * r.laneOffset;
    const wy = smp.y + rampLift + r.jumpY + 0.62 + Math.sin(this.game.time * 4.2 + r.s * 0.05) * 0.018;
    r.pos.set(wx, wy, wz);
    r.yaw = Math.atan2(smp.tx, smp.tz);

    r.group.position.copy(r.pos);
    r.group.rotation.set(0, r.yaw, 0);
    if (r.destroyed) return;

    const rollLift = Math.max(0, Math.abs(Math.sin(r.roll)) * 1.55 - 0.03);
    r.chassis.position.set(0, rollLift, 0);
    const jumpPitch = r.jumpY > 0.05 ? clamp(-r.jumpVy * 0.022, -0.34, 0.28) : 0;
    r.chassis.rotation.set(r.pitch + jumpPitch, 0, r.roll);

    r.fanAngle += (12 + r.speed * 0.36) * dt;
    r.fanL.rotation.z = r.fanAngle;
    r.fanR.rotation.z = -r.fanAngle;

    const flapAng = r.braking * 0.48;
    for (let f = 0; f < r.airFlaps.length; f++) {
      r.airFlaps[f].rotation.x = flapAng;
    }

    const boostScale = r.boostBurstT > 0 ? 1.55 : 0.88 + (r.speed / 95) * 0.38;
    const flick = 0.9 + Math.sin(this.game.time * 48 + r.fanAngle) * 0.12;
    r.plumeL.scale.set(1, 1, boostScale * flick);
    r.plumeR.scale.set(1, 1, boostScale * flick);

    // Crackling violet-magenta energy binder arcs between inboard emitter coils
    const lx = r.nacelleL.position.x - 0.72;
    const rx = r.nacelleR.position.x + 0.72;
    const by = r.nacelleL.position.y;
    const bz = r.binderBeam.position.z;
    r.binderBeam.scale.x = 0.8 + Math.sin(this.game.time * 54 + r.fanAngle) * 0.25;
    r.binderBeam.scale.y = r.binderBeam.scale.x;

    for (let k = 0; k <= 10; k++) {
      const u = k / 10;
      const env = Math.sin(u * Math.PI);
      const jA = (Math.random() - 0.5) * 0.22 * env;
      const jB = (Math.random() - 0.5) * 0.26 * env;
      const x = lerp(rx, lx, u);
      r.binderPosA[k * 3] = x;
      r.binderPosA[k * 3 + 1] = by + jA;
      r.binderPosA[k * 3 + 2] = bz + jA * 0.55;
      r.binderPosB[k * 3] = x;
      r.binderPosB[k * 3 + 1] = by + jB;
      r.binderPosB[k * 3 + 2] = bz - jB * 0.55;
    }
    (r.binderLineA.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (r.binderLineB.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    const nearCam = r.pos.distanceToSquared(this.game.camera.position) < 280 * 280;
    if (dt > 0 && nearCam) {
      // Wounded AI rival (< 58% HP) visibly trails thick black turbine smoke & sparks!
      if (r.hp < 58) {
        r.smokeAcc += dt * (r.hp < 30 ? 22 : 12);
        while (r.smokeAcc >= 1) {
          r.smokeAcc -= 1;
          r.nacelleL.getWorldPosition(_v3);
          this.game.fx.burst(_v3, 0x262930, 2, 3.6, { life: 0.78, gravity: -1.8, up: 1.9, drag: 1.5 });
          if (r.hp < 35 || Math.random() < 0.4) {
            this.game.fx.burst(_v3, 0xff7e20, 2, 7.5, { life: 0.28, gravity: 4.5, up: 1.6, drag: 2.2 });
          }
        }
      }

      if (smp.inCave < 0.7 && r.speed > 25) {
        r.dustAcc += dt;
        if (r.dustAcc >= 0.055) {
          r.dustAcc = 0;
          _v3.set(r.pos.x - smp.tx * 3.8, smp.y + 0.35, r.pos.z - smp.tz * 3.8);
          this.game.fx.burst(_v3, 0xd8b07a, 2, 4.4, { life: 0.42, gravity: 1.2, up: 1.6, drag: 2.2 });
        }
      }
    }
  }

  private resolvePodCollisions(): void {
    const humanPods: Podracer[] = [];
    if (this.playerPod && !this.playerPod.destroyed) humanPods.push(this.playerPod);
    if (this.splitscreen && this.p2Pod && !this.p2Pod.destroyed) humanPods.push(this.p2Pod);

    // 1. Head-to-head P1 vs P2 turbine clashing in 2P Splitscreen!
    if (this.splitscreen && this.playerPod && !this.playerPod.destroyed && this.p2Pod && !this.p2Pod.destroyed) {
      const a = this.playerPod;
      const b = this.p2Pod;
      const dx = a.pos.x - b.pos.x;
      const dz = a.pos.z - b.pos.z;
      const minR = 4.45;
      const dSq = dx * dx + dz * dz;
      if (dSq < minR * minR && Math.abs(a.pos.y - b.pos.y) < 3.6) {
        const d = Math.sqrt(Math.max(1e-4, dSq));
        const nx = dx / d;
        const nz = dz / d;
        const pen = minR - d;
        a.pos.x += nx * pen * 0.5;
        a.pos.z += nz * pen * 0.5;
        b.pos.x -= nx * pen * 0.5;
        b.pos.z -= nz * pen * 0.5;
        const relVx = a.vel.x - b.vel.x;
        const relVz = a.vel.z - b.vel.z;
        const closing = Math.max(0, -(relVx * nx + relVz * nz));
        const imp = Math.max(7, closing * 0.65 + 5);
        a.vel.x += nx * imp * (a.spec?.knockbackMult ?? 1);
        a.vel.z += nz * imp * (a.spec?.knockbackMult ?? 1);
        b.vel.x -= nx * imp * (b.spec?.knockbackMult ?? 1);
        b.vel.z -= nz * imp * (b.spec?.knockbackMult ?? 1);
        if (this.p1p2HitCD <= 0) {
          this.p1p2HitCD = 0.28;
          const baseDmg = clamp(9 + closing * 0.45, 9, 28);
          _v1.copy(a.pos).add(b.pos).multiplyScalar(0.5);
          _v1.y += 0.45;
          this.game.fx.burst(_v1, 0xffaa38, 26, 12, { life: 0.34 });
          this.game.fx.burst(_v1, 0xd858ff, 14, 9, { life: 0.26, gravity: 0 });
          a.applyCollisionDamage(baseDmg * (b.spec?.ramDamageMult ?? 1), 'Clashed with Player 2');
          b.applyCollisionDamage(baseDmg * (a.spec?.ramDamageMult ?? 1), 'Clashed with Player 1');
          (a.inputOverride ?? this.game.input).rumble(150, 0.5, 0.78);
          b.inputOverride?.rumble(150, 0.5, 0.78);
        }
      }
    }

    // 2. Human Podracers (P1 & P2) vs AI Rivals
    for (let hpIdx = 0; hpIdx < humanPods.length; hpIdx++) {
      const pod = humanPods[hpIdx];
      if (pod.destroyed) continue;
      for (let i = 0; i < this.aiRacers.length; i++) {
        const ai = this.aiRacers[i];
        if (ai.destroyed) continue;

        const dx = pod.pos.x - ai.pos.x;
        const dz = pod.pos.z - ai.pos.z;
        const minR = 4.45;
        const dSq = dx * dx + dz * dz;
        if (dSq < minR * minR && Math.abs(pod.pos.y - ai.pos.y) < 3.6) {
          const d = Math.sqrt(Math.max(1e-4, dSq));
          const nx = dx / d;
          const nz = dz / d;
          const pen = minR - d;

          // Physical separation & elastic bounce
          pod.pos.x += nx * pen * 0.62;
          pod.pos.z += nz * pen * 0.62;

          const aiVx = Math.sin(ai.yaw) * ai.speed;
          const aiVz = Math.cos(ai.yaw) * ai.speed;
          const relVx = pod.vel.x - aiVx;
          const relVz = pod.vel.z - aiVz;
          const closingSpd = Math.max(0, -(relVx * nx + relVz * nz));
          const rubSpd = Math.hypot(relVx, relVz);

          // Deflect player velocity away from the contact normal (damped by Podracer stability!)
          const kbMult = pod.spec?.knockbackMult ?? 1.0;
          const ramMult = pod.spec?.ramDamageMult ?? 1.0;
          const dmgTakenMult = pod.spec?.damageTakenMult ?? 1.0;
          const vnPlayer = pod.vel.x * nx + pod.vel.z * nz;
          if (vnPlayer < 4) {
            const impulse = Math.max(8, -vnPlayer * 1.15 + 6) * kbMult;
            pod.vel.x += nx * impulse;
            pod.vel.z += nz * impulse;
          }

          // Knock AI rival sideways across the track!
          const smp = this.sampleAtS(ai.s);
          const latDot = (-nx) * smp.nx + (-nz) * smp.nz;
          const latSign = latDot >= 0 ? 1 : -1;
          ai.lateralVel += latSign * clamp((14 + closingSpd * 0.55 + (pod.boosting ? 7 : 0)) * ramMult, 12, 38);
          ai.speed = Math.max(32, ai.speed - clamp(4 + closingSpd * 0.18, 4, 14));

          // Asymmetric mutual damage scaled by Podracer stability (heavy stable pods ram harder & take less damage!)
          if (this.podHitCD <= 0 && ai.hitCD <= 0) {
            this.podHitCD = 0.28;
            ai.hitCD = 0.28;

            const baseImpact = clamp(
              11 + closingSpd * 0.62 + rubSpd * 0.22 + (pod.boosting ? 7 : 0),
              12,
              36,
            );
            const enemyDmg = Math.round(baseImpact * 1.52 * ramMult);
            const rawPlayerDmg = baseImpact * 0.88;
            const shownPlayerDmg = Math.max(1, Math.round(rawPlayerDmg * dmgTakenMult));

            ai.hp = Math.max(0, ai.hp - enemyDmg);

            _v1.copy(pod.pos).add(ai.pos).multiplyScalar(0.5);
            _v1.y += 0.45;
            this.game.fx.burst(_v1, 0xffaa38, 26, 12, { life: 0.34 });
            this.game.fx.burst(_v1, 0xd858ff, 14, 9, { life: 0.26, gravity: 0 });
            this.game.fx.flash(_v1, 0xffc868, 2.2, 0.14);
            this.game.cam.shake(clamp((0.18 + closingSpd * 0.008) * kbMult, 0.14, 0.44));
            this.game.input.rumble(165, 0.55, 0.82);

            if (ai.hp <= 0) {
              this.wreckAIRacer(ai, 'Taken out in collision');
            } else {
              this.game.hud?.toast(
                `SLAMMED ${ai.name}! (-${enemyDmg}% rival / -${shownPlayerDmg}% you)`,
                '#ffb84d',
              );
            }

            pod.applyCollisionDamage(rawPlayerDmg, `Collided with ${ai.name}`);
            if (pod.destroyed) break;
          }
        }
      }
    }

    // Rival-vs-rival spacing & occasional wheel-banging sparks
    for (let i = 0; i < this.aiRacers.length; i++) {
      const a = this.aiRacers[i];
      if (a.destroyed) continue;
      for (let j = i + 1; j < this.aiRacers.length; j++) {
        const b = this.aiRacers[j];
        if (b.destroyed) continue;
        if (Math.abs(a.s - b.s) < 7.5 && Math.abs(a.laneOffset - b.laneOffset) < 4.3) {
          const dir = a.laneOffset >= b.laneOffset ? 1 : -1;
          a.laneOffset += dir * 0.24;
          b.laneOffset -= dir * 0.24;
        }
      }
    }
  }

  // ==========================================================================
  // Public Race Telemetry & Standings Snapshot for HUD & Finish Modal
  // ==========================================================================

  private getSectorName(frac: number): string {
    if (this.circuitId === 'malastare_100') {
      if (frac < 0.095 || frac > 0.955) return 'DUG SOVEREIGN SPEEDWAY';
      if (frac < 0.275) return 'METHANE REFINERY VIADUCT';
      if (frac < 0.515) return 'TOXIC METHANE LAKE';
      if (frac < 0.700) return 'BIOLUMINESCENT JADE CAVERN';
      if (frac < 0.835) return 'PIXELITO BASALT GORGE';
      return 'SEBULBA JUNGLE FLATS';
    }
    if (frac < 0.095 || frac > 0.955) return 'MOS ESPA GRAND ARENA';
    if (frac < 0.305) return 'MUSHROOM MESA & HOMESTEADS';
    if (frac < 0.515) return 'BEGGARS CANYON GORGE';
    if (frac < 0.700) return 'LAGUNA CRYSTAL CAVE';
    if (frac < 0.775) return 'ARCH CANYON CLIFF JUMP';
    return 'TATOOINE OPEN FLATS';
  }

  formatTime(sec: number): string {
    const s = Math.max(0, sec);
    const m = Math.floor(s / 60);
    const rem = s - m * 60;
    const whole = Math.floor(rem);
    const tenths = Math.floor((rem - whole) * 10);
    return `${String(m).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
  }

  getStatus(): PodraceStatus {
    const pod = this.playerPod;
    const pSpec = getPodracerSpec(this.playerPodId);
    const p2Spec = getPodracerSpec(this.p2PodId);
    const entries: {
      name: string;
      isPlayer: boolean;
      isP2?: boolean;
      s: number;
      finished: boolean;
      finishTime: number;
      accent: string;
      hpPct: number;
      destroyed: boolean;
    }[] = [
      {
        name: this.splitscreen ? `${pSpec.shortPilot} (P1)` : `${pSpec.shortPilot} (YOU)`,
        isPlayer: true,
        s: this.playerUnwrappedS,
        finished: this.playerFinished,
        finishTime: this.playerFinishTime,
        accent: pSpec.accent,
        hpPct: pod ? Math.round(clamp(pod.integrity, 0, 100)) : 100,
        destroyed: !!pod?.destroyed,
      },
    ];

    if (this.splitscreen && this.p2Pod) {
      entries.push({
        name: `${p2Spec.shortPilot} (P2)`,
        isPlayer: false,
        isP2: true,
        s: this.p2UnwrappedS,
        finished: this.p2Finished,
        finishTime: this.p2FinishTime,
        accent: p2Spec.accent,
        hpPct: Math.round(clamp(this.p2Pod.integrity, 0, 100)),
        destroyed: this.p2Pod.destroyed,
      });
    }

    for (const r of this.aiRacers) {
      entries.push({
        name: r.name,
        isPlayer: false,
        s: r.s,
        finished: r.finished,
        finishTime: r.finishTime,
        accent: r.accent,
        hpPct: Math.round(clamp((r.hp / r.maxHp) * 100, 0, 100)),
        destroyed: r.destroyed,
      });
    }

    entries.sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return b.s - a.s;
    });

    let playerPlace = 1;
    let p2Place = 2;
    const standings: PodraceRivalStanding[] = entries.map((e, idx) => {
      const place = idx + 1;
      if (e.isPlayer) playerPlace = place;
      if (e.isP2) p2Place = place;
      return {
        name: e.name,
        isPlayer: e.isPlayer,
        place,
        progressPct: clamp((e.s / this.totalLen) * 100, 0, 100),
        gapMeters: Math.round(e.s - this.playerUnwrappedS),
        finished: e.finished,
        finishTime: e.finishTime,
        accent: e.accent,
        hpPct: e.hpPct,
        destroyed: e.destroyed,
      };
    });

    const pct = this.playerFinished ? 100 : clamp((this.playerUnwrappedS / this.totalLen) * 100, 0, 100);
    const frac = clamp(this.playerUnwrappedS / this.totalLen, 0, 1);

    const cMeta = this.getCircuitMeta();
    const p2Pod = this.p2Pod;
    const p2Status: PodraceP2Status | undefined =
      this.splitscreen && p2Pod
        ? {
            podId: this.p2PodId,
            name: `${p2Spec.shortPilot} (P2)`,
            accent: p2Spec.accent,
            place: p2Place,
            progressPct: this.p2Finished ? 100 : clamp((this.p2UnwrappedS / this.totalLen) * 100, 0, 100),
            speedKmh: Math.round(p2Pod.speed * 3.6),
            boostPct: Math.round(clamp(p2Pod.boost, 0, 100)),
            heatPct: Math.round(clamp(p2Pod.heat * 100, 0, 100)),
            hullPct: Math.round(clamp(p2Pod.integrity, 0, 100)),
            onFire: p2Pod.onFire,
            repairing: p2Pod.repairing,
            destroyed: p2Pod.destroyed,
            finished: this.p2Finished,
            finishTime: this.p2FinishTime,
          }
        : undefined;

    return {
      active: this.active,
      splitscreen: this.splitscreen,
      countdown: this.countdown,
      goFlashT: this.goFlashT,
      elapsed: this.playerFinished ? this.playerFinishTime : this.elapsed,
      place: playerPlace,
      lap: 1,
      totalLaps: 1,
      totalRacers: entries.length,
      progressPct: pct,
      sectorName: this.getSectorName(frac),
      circuitId: cMeta.id,
      circuitName: cMeta.name,
      planetName: cMeta.planet,
      lengthKm: cMeta.lengthKm,
      finished: this.playerFinished,
      finishTime: this.playerFinishTime,
      standings,
      inCave: this.caveBlend > 0.45,
      p2: p2Status,
    };
  }
}
