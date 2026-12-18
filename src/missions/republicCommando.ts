import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Game } from '../game';
import { PAD } from '../core/input';
import { assetUrl } from '../core/assetUrl';
import { clamp, damp, dampAngle, distPointSeg3, wrapAngle } from '../core/math';
import { cloneFotgModel, protectCustomShaderMaterial } from '../entities/fotgModels';
import { applyPbrSurface } from '../world/pbrMaterials';
import {
  AutoRigController,
  type AutoRiggedTemplate,
  type AutoRigState,
  B1DroidRigController,
  type B1PoseState,
  buildAutoRiggedTemplate,
} from '../entities/autoRig';

export type RcAttachmentId = 'blaster' | 'sniper' | 'anti_armor';
export type RcSquadOrder = 'form_up' | 'search_destroy';
export type RcPhase = 'intro' | 'combat' | 'finale' | 'done';

export interface RcSquadMateStatus {
  id: 'sev' | 'fixxer' | 'scorch';
  callsign: string;
  code: string;
  hp: number;
  maxHp: number;
  state: 'OK' | 'ENGAGING' | 'DOWN' | 'REVIVING';
  accent: string;
}

export interface RcHudState {
  active: boolean;
  phase: RcPhase;
  zoneIndex: number;
  zoneName: string;
  objectiveTitle: string;
  objectiveDetail: string;
  objectivePos: THREE.Vector3 | null;
  objectiveDist: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  shieldRecharging: boolean;
  attachment: RcAttachmentId;
  ammo: number;
  magSize: number;
  reserve: number;
  infiniteReserve: boolean;
  reloading: boolean;
  reloadFrac: number;
  aiming: boolean;
  sniperScope: boolean;
  flashlightOn: boolean;
  yaw: number;
  spreadPx: number;
  hitMarkerAlpha: number;
  hitMarkerCrit: boolean;
  damageDirAlpha: number;
  damageDirAngle: number;
  splatterAlpha: number;
  splatterColor: 'ichor' | 'carbon';
  wiperFrac: number;
  visorBootFrac: number;
  squadOrder: RcSquadOrder;
  squad: RcSquadMateStatus[];
  commsSpeaker: string;
  commsText: string;
  commsAccent: string;
  interactPrompt: string;
  interactFrac: number;
  introSkipHint: boolean;
  cliffhangerAlpha: number;
  cliffhangerTitle: string;
  cliffhangerSub: string;
  kills: number;
  elapsed: number;
  downs: number;
  completed: boolean;
  failed: boolean;
  playerDbno: boolean;
}

interface RcModelEntry {
  scene: THREE.Object3D;
  hasSkinned: boolean;
  autoRig?: AutoRiggedTemplate;
}

type RcAssetKey =
  | 'delta_boss'
  | 'delta_sev'
  | 'delta_fixxer'
  | 'delta_scorch'
  | 'b1_droid'
  | 'b1_blaster'
  | 'b2_droid'
  | 'geonosian_zombie'
  | 'rc_laat_crash'
  | 'laat_fly'
  | 'dc17m';

const RC_ASSET_PATHS: Record<RcAssetKey, string> = {
  delta_boss: 'assets/rc/delta_boss.glb',
  delta_sev: 'assets/rc/delta_sev.glb',
  delta_fixxer: 'assets/rc/delta_fixxer.glb',
  delta_scorch: 'assets/rc/delta_scorch.glb',
  b1_droid: 'assets/rc/b1_droid.glb',
  b1_blaster: 'assets/rc/b1_blaster.glb',
  b2_droid: 'assets/rc/b2_droid.glb',
  geonosian_zombie: 'assets/rc/geonosian_zombie.glb',
  rc_laat_crash: 'assets/rc/rc_laat_crash.glb',
  laat_fly: 'assets/fotg/laat.glb',
  dc17m: 'assets/rc/dc17m.glb',
};

const rcAssetCache: Partial<Record<RcAssetKey, RcModelEntry>> = {};
let rcLoadPromise: Promise<void> | null = null;

function normalizeLoadedModel(
  raw: THREE.Object3D,
  targetHeight: number,
  normalizeByAxis: 'y' | 'x' = 'y',
  yawOffset = 0,
): RcModelEntry {
  let hasSkinned = false;
  raw.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      hasSkinned = true;
      obj.frustumCulled = false;
    }
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const sm = m as THREE.MeshStandardMaterial;
      if (sm && sm.isMeshStandardMaterial) {
        sm.envMapIntensity = Math.max(0.7, sm.envMapIntensity || 1.0);
        sm.needsUpdate = true;
      }
    }
  });

  raw.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(raw);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const refSpan = normalizeByAxis === 'x' ? Math.max(0.01, size.x) : Math.max(0.01, size.y);
  const scale = targetHeight / refSpan;

  const wrapper = new THREE.Group();
  raw.scale.multiplyScalar(scale);
  if (yawOffset !== 0) {
    raw.rotation.y += yawOffset;
  }
  raw.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(raw);
  const scaledCenter = scaledBox.getCenter(new THREE.Vector3());
  raw.position.x -= scaledCenter.x;
  raw.position.z -= scaledCenter.z;
  raw.position.y -= scaledBox.min.y;
  if (!Number.isFinite(center.x)) {
    raw.position.set(0, 0, 0);
  }
  wrapper.add(raw);
  wrapper.updateMatrixWorld(true);
  return { scene: wrapper, hasSkinned };
}

function normalizeDc17mModel(raw: THREE.Object3D): RcModelEntry {
  raw.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const sm = m as THREE.MeshStandardMaterial;
      if (sm && sm.isMeshStandardMaterial) {
        sm.metalness = Math.min(0.68, Math.max(0.45, sm.metalness || 0.62));
        sm.roughness = Math.max(0.36, Math.min(0.62, sm.roughness || 0.44));
        sm.envMapIntensity = Math.min(0.62, sm.envMapIntensity || 0.58);
        sm.needsUpdate = true;
      }
    }
  });
  // dc17m.glb is ~0.82m long, centered at (0,0,0), +Y up, barrel pointing +Z, buttstock at -Z.
  // Rotate PI around Y so the muzzle points away from the FPS camera down -Z!
  raw.rotation.y = Math.PI;
  raw.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(raw);
  const size = box.getSize(new THREE.Vector3());
  const lenZ = Math.max(0.05, size.z);
  const scale = 0.78 / lenZ;
  raw.scale.multiplyScalar(scale);
  raw.updateMatrixWorld(true);
  const sBox = new THREE.Box3().setFromObject(raw);
  const sCenter = sBox.getCenter(new THREE.Vector3());
  if (Number.isFinite(sCenter.x)) {
    raw.position.sub(sCenter);
    // Shift left by measured +5.6cm side-magazine asymmetry so barrel & iron sights sit on X = 0
    raw.position.x -= 0.056;
  }
  const wrapper = new THREE.Group();
  wrapper.add(raw);
  wrapper.updateMatrixWorld(true);
  return { scene: wrapper, hasSkinned: false };
}

/**
 * Shared shader uniforms for all 4 crossing helmet flashlights (Player + Sev + Fixer + Scorch).
 * Updated once per frame so every cave wall, floor, stalactite, and honeycomb alcove receives crisp
 * multi-beam spotlight illumination with ZERO extra WebGL lights and ZERO shader recompiles!
 */
const RC_CAVE_BEAM_UNIFORMS = {
  uBeamPos: {
    value: [
      new THREE.Vector3(0, 1.6, 0),
      new THREE.Vector3(-2.5, 1.6, -6),
      new THREE.Vector3(2.5, 1.6, -6),
      new THREE.Vector3(0.4, 1.6, -8),
    ],
  },
  uBeamDir: {
    value: [
      new THREE.Vector3(0, 0, -1),
      new THREE.Vector3(0, 0, -1),
      new THREE.Vector3(0, 0, -1),
      new THREE.Vector3(0, 0, -1),
    ],
  },
  uBeamPow: { value: [0, 0, 0, 0] },
};

/**
 * World-space tri-planar procedural Geonosian sedimentary rock & cave shader:
 * - Stratified terracotta/ochre limestone bands warped by 3D procedural noise
 * - Deep dark rock crevices/cracks with screen-space derivative bump normals
 * - Micro-grain mineral roughness + damp resinous sheen catching all 4 crossing helmet beams
 * - Warm molten subsurface rim bounce near Foundry Bridge & Zone 4 Core Conduits (zero extra lights!)
 */
function createGeonosisRockMaterial(
  baseHex: number,
  darkHex: number,
  strataScale = 1.0,
  wetness = 0.45,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: baseHex,
    roughness: 0.88,
    metalness: 0.08,
  });
  const baseCol = new THREE.Color(baseHex);
  const darkCol = new THREE.Color(darkHex);
  const key = `eo42-geo-cave-rock-v3-${baseHex.toString(16)}-${strataScale.toFixed(2)}-${wetness.toFixed(2)}`;
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGeoBaseCol = { value: baseCol };
    shader.uniforms.uGeoDarkCol = { value: darkCol };
    shader.uniforms.uGeoStrataScale = { value: strataScale };
    shader.uniforms.uGeoWetness = { value: wetness };
    shader.uniforms.uBeamPos = RC_CAVE_BEAM_UNIFORMS.uBeamPos;
    shader.uniforms.uBeamDir = RC_CAVE_BEAM_UNIFORMS.uBeamDir;
    shader.uniforms.uBeamPow = RC_CAVE_BEAM_UNIFORMS.uBeamPow;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGeoWorldPos;
        varying vec3 vGeoWorldNorm;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 geoWp = modelMatrix * vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          geoWp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        #endif
        vGeoWorldPos = geoWp.xyz;
        mat3 geoNormMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          geoNormMat = geoNormMat * mat3(instanceMatrix);
        #endif
        vGeoWorldNorm = normalize(geoNormMat * objectNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uGeoBaseCol;
        uniform vec3 uGeoDarkCol;
        uniform float uGeoStrataScale;
        uniform float uGeoWetness;
        uniform vec3 uBeamPos[4];
        uniform vec3 uBeamDir[4];
        uniform float uBeamPow[4];
        varying vec3 vGeoWorldPos;
        varying vec3 vGeoWorldNorm;

        float geoHash3(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        float geoNoise3(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(mix(geoHash3(i), geoHash3(i + vec3(1.0, 0.0, 0.0)), f.x),
                mix(geoHash3(i + vec3(0.0, 1.0, 0.0)), geoHash3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
            mix(mix(geoHash3(i + vec3(0.0, 0.0, 1.0)), geoHash3(i + vec3(1.0, 0.0, 1.0)), f.x),
                mix(geoHash3(i + vec3(0.0, 1.0, 1.0)), geoHash3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
            f.z
          );
        }

        float geoFbm(vec3 p) {
          float s = 0.0;
          s += 0.54 * geoNoise3(p);
          s += 0.30 * geoNoise3(p * 2.13 + vec3(7.1, 3.4, 5.2));
          s += 0.16 * geoNoise3(p * 4.47 + vec3(2.3, 9.7, 1.8));
          return s;
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 geoP = vGeoWorldPos * (0.28 * uGeoStrataScale);
        float geoWarp = geoFbm(geoP * 0.85);
        float geoFine = geoNoise3(vGeoWorldPos * 2.15 + vec3(geoWarp * 2.2));
        // Sedimentary terracotta/ochre limestone strata
        float strataCoord = vGeoWorldPos.y * (1.35 * uGeoStrataScale) + geoWarp * 3.1 + sin(vGeoWorldPos.z * 0.14) * 0.9;
        float strataBand = 0.5 + 0.5 * sin(strataCoord * 3.14159);
        float strataSharp = smoothstep(0.18, 0.84, strataBand);
        // Deep dark rock crevices/cracks via ridged tri-planar noise
        float ridgeA = abs(geoNoise3(geoP * 2.4 + vec3(geoWarp * 1.4)) - 0.5) * 2.0;
        float ridgeB = abs(geoNoise3(geoP * 5.1 + vec3(4.2, 1.7, 8.9)) - 0.5) * 2.0;
        float crevice = smoothstep(0.05, 0.28, min(ridgeA, ridgeB * 1.18));
        // Terracotta / ochre / burnt sienna palette variation
        vec3 ochreTint = vec3(0.46, 0.23, 0.12);
        vec3 siennaTint = vec3(0.28, 0.12, 0.08);
        vec3 rockCol = mix(uGeoDarkCol, uGeoBaseCol, 0.35 + 0.65 * strataSharp);
        rockCol = mix(rockCol, ochreTint, smoothstep(0.55, 0.92, geoWarp) * 0.42);
        rockCol = mix(rockCol, siennaTint, smoothstep(0.20, 0.58, geoFine) * 0.28);
        // Darken deep cracks and add subtle mineral speckle
        rockCol *= mix(0.28, 1.0, crevice) * (0.86 + 0.28 * geoFine);
        // Subtle damp resinous mineral veins along lower cavern walls & crevices
        float dampMask = clamp((1.0 - crevice) * 0.65 + smoothstep(0.62, 0.86, geoWarp) * smoothstep(7.5, 0.4, vGeoWorldPos.y) * 0.55, 0.0, 1.0) * uGeoWetness;
        diffuseColor.rgb = rockCol * mix(1.0, 0.72, dampMask);
        float geoBumpH = strataSharp * 0.42 + crevice * 0.38 + geoFine * 0.20;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float rockRough = mix(0.94, 0.70, strataSharp * 0.5 + geoFine * 0.5);
        rockRough = mix(rockRough, 0.26, dampMask * 0.82);
        roughnessFactor = clamp(rockRough, 0.22, 0.97);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        vec3 geoDpDx = dFdx(vViewPosition);
        vec3 geoDpDy = dFdy(vViewPosition);
        float geoDhDx = clamp(dFdx(geoBumpH), -0.14, 0.14);
        float geoDhDy = clamp(dFdy(geoBumpH), -0.14, 0.14);
        vec3 geoR1 = cross(geoDpDy, normal);
        vec3 geoR2 = cross(normal, geoDpDx);
        float geoDet = dot(geoDpDx, geoR1);
        vec3 geoGrad = sign(geoDet) * (geoDhDx * geoR1 + geoDhDy * geoR2);
        normal = normalize(abs(geoDet) * normal - geoGrad * 0.34);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Crossing optical reflector helmet flashlight pools (Player + Fixer + Sev + Scorch) with zero extra WebGL lights
        vec3 geoWn = normalize(vGeoWorldNorm);
        vec3 viewDirW = normalize(cameraPosition - vGeoWorldPos);
        vec3 beamAccum = vec3(0.0);
        for (int bi = 0; bi < 4; bi++) {
          float bp = uBeamPow[bi];
          if (bp > 0.01) {
            vec3 toFrag = vGeoWorldPos - uBeamPos[bi];
            float dist = length(toFrag);
            vec3 rayDir = toFrag / max(dist, 0.001);
            float cosAng = dot(rayDir, normalize(uBeamDir[bi]));
            float coneMaxCos = bi == 0 ? 0.775 : 0.815;
            if (cosAng > coneMaxCos) {
              float r = sqrt(max(0.0, (1.0 - cosAng) / max(0.001, 1.0 - coneMaxCos)));
              float hotspot = exp(-r * r * 10.5) * 1.48;
              float corona = smoothstep(0.68, 0.16, r) * 0.54;
              float spill = smoothstep(1.0, 0.87, r) * 0.36;
              float bezelRing = exp(-pow((r - 0.89) / 0.048, 2.0)) * 0.30 * smoothstep(1.0, 0.94, r);
              float innerRing = exp(-pow((r - 0.44) / 0.075, 2.0)) * 0.12;
              float atten = 1.0 / (1.0 + 0.0085 * dist * dist);
              float wrapN = clamp(dot(geoWn, -rayDir) * 0.84 + 0.16, 0.0, 1.0);
              float microRelief = 0.70 + 0.60 * geoBumpH;
              vec3 coreCol = bi == 0 ? vec3(1.04, 1.00, 0.93) : vec3(0.95, 0.98, 1.03);
              vec3 ringCol = bi == 0 ? vec3(0.90, 0.96, 1.08) : vec3(0.86, 0.94, 1.06);
              vec3 patternCol = coreCol * (hotspot + corona + innerRing) + vec3(0.97, 0.98, 1.00) * spill + ringCol * bezelRing;
              vec3 halfV = normalize(-rayDir + viewDirW);
              float specWet = pow(max(dot(geoWn, halfV), 0.0), 22.0) * dampMask * (hotspot * 0.55 + spill * 0.35);
              beamAccum += patternCol * atten * wrapN * bp * (diffuseColor.rgb * 2.25 * microRelief + vec3(0.05, 0.06, 0.07) * dampMask)
                + coreCol * specWet * atten * bp * 0.48;
            }
          }
        }
        totalEmissiveRadiance += beamAccum;
        // Warm molten subsurface rim glow near Foundry Bridge magma abyss & Zone 4 Core Conduits
        float foundryZone = smoothstep(-116.0, -138.0, vGeoWorldPos.z);
        float conduitBoost = smoothstep(-184.0, -206.0, vGeoWorldPos.z);
        float lowWarmth = smoothstep(14.0, -2.0, vGeoWorldPos.y);
        float rimNdv = clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
        float rimGlow = pow(1.0 - rimNdv, 2.4);
        float heatAmt = (foundryZone * 0.24 + conduitBoost * 0.22) * (0.35 + 0.65 * lowWarmth);
        totalEmissiveRadiance += vec3(1.0, 0.32, 0.08) * heatAmt * (0.28 + 0.85 * rimGlow) * (0.65 + 0.35 * crevice);`,
      );
  };
  protectCustomShaderMaterial(mat);
  mat.needsUpdate = true;
  return mat;
}

/**
 * Smooth additive volumetric helmet flashlight beam shader:
 * - Soft Fresnel edge falloff + bright concentrated inner core (zero hard cone edges or flat quads)
 * - Longitudinal distance decay from hot helmet lamp emitter
 * - Drifting 3D world-space dust-mote shimmer suspended in the beam cone
 */
function createVolumetricBeamMesh(
  length: number,
  nearR: number,
  farR: number,
  dirSign: 1 | -1,
  colorHex: number,
  opacity: number,
  nearFadeDist = 0,
): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(
    dirSign < 0 ? farR : nearR,
    dirSign < 0 ? nearR : farR,
    length,
    28,
    12,
    true,
  );
  geo.rotateX(Math.PI * 0.5);
  geo.translate(0, 0, dirSign * length * 0.5);

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
      uTime: { value: 0 },
      uDirSign: { value: dirSign },
      uNearFade: { value: nearFadeDist },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vWorldPos;
      varying float vCamDist;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vec4 mvPos = viewMatrix * wp;
        vCamDist = length(mvPos.xyz);
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      uniform float uDirSign;
      uniform float uNearFade;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vWorldPos;
      varying float vCamDist;

      float beamHash(vec3 p) {
        p = fract(p * vec3(0.1031, 0.1030, 0.0973));
        p += dot(p, p.yxz + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float beamNoise(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(beamHash(i), beamHash(i + vec3(1.0, 0.0, 0.0)), f.x),
              mix(beamHash(i + vec3(0.0, 1.0, 0.0)), beamHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
          mix(mix(beamHash(i + vec3(0.0, 0.0, 1.0)), beamHash(i + vec3(1.0, 0.0, 1.0)), f.x),
              mix(beamHash(i + vec3(0.0, 1.0, 1.0)), beamHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
          f.z
        );
      }

      void main() {
        // Axial 0 at helmet emitter -> 1 at far cone end
        float axial = uDirSign < 0.0 ? vUv.y : (1.0 - vUv.y);
        float originHot = smoothstep(0.0, 0.055, axial) * (1.0 + 0.32 * exp(-axial * 6.5));
        float distDecay = pow(max(0.0, 1.0 - axial), 1.65);

        // Smooth Fresnel edge falloff + bright concentrated white inner beam core
        float ndv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float softHalo = pow(ndv, 2.25) * 0.65;
        float hotCore = pow(ndv, 5.2) * 0.72;
        float radial = softHalo + hotCore;

        // Subtle internal drifting volumetric haze
        vec3 driftP = vWorldPos * 0.55 + vec3(uTime * 0.14, -uTime * 0.18, uTime * 0.11);
        float haze = 0.78 + 0.24 * beamNoise(driftP);
        vec3 moteP = vWorldPos * 2.85 + vec3(uTime * 0.22, -uTime * 0.34, -uTime * 0.16);
        float mote = smoothstep(0.76, 0.94, beamNoise(moteP));

        // Optional near-camera fade so player beam never obscures center sights
        float camFade = uNearFade > 0.01 ? smoothstep(0.35, uNearFade, vCamDist) : 1.0;

        float alpha = originHot * distDecay * radial * haze * camFade * uOpacity;
        vec3 col = mix(uColor, vec3(1.0, 0.98, 0.94), clamp(hotCore * 0.55 + exp(-axial * 5.0) * 0.35, 0.0, 1.0));
        col += vec3(0.95, 0.96, 0.98) * mote * 0.08 * distDecay;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.45));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 6;
  return mesh;
}

function createSoftRadialSpriteTex(innerRgba: string, midRgba: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0.0, innerRgba);
  g.addColorStop(0.42, midRgba);
  g.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Optical collimator tactical flashlight cookie texture (SpotLight.map):
 * Renders a bright concentrated LED center hotspot, smooth mid corona, uniform flood spill,
 * faint inner lens diffraction ring, and crisp outer reflector bezel ring with soft cool edge.
 */
function createFlashlightCookieTex(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size * 0.5;
  const cy = size * 0.5;
  const maxR = size * 0.49;

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';

  // Wide reflector flood spill + crisp optical outer bezel ring
  const gSpill = ctx.createRadialGradient(cx, cy, 0, cx, cy, maxR);
  gSpill.addColorStop(0.0, 'rgba(92, 98, 110, 0.90)');
  gSpill.addColorStop(0.56, 'rgba(84, 92, 106, 0.84)');
  gSpill.addColorStop(0.76, 'rgba(66, 78, 92, 0.70)');
  gSpill.addColorStop(0.87, 'rgba(154, 174, 206, 0.96)');
  gSpill.addColorStop(0.925, 'rgba(72, 94, 126, 0.52)');
  gSpill.addColorStop(0.975, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = gSpill;
  ctx.fillRect(0, 0, size, size);

  // Subtle secondary concentric collimator lens ring
  const gInner = ctx.createRadialGradient(cx, cy, 0, cx, cy, maxR * 0.62);
  gInner.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
  gInner.addColorStop(0.62, 'rgba(0, 0, 0, 0)');
  gInner.addColorStop(0.74, 'rgba(210, 214, 224, 0.18)');
  gInner.addColorStop(0.88, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = gInner;
  ctx.fillRect(0, 0, size, size);

  // Smooth transition corona around central LED core
  const gCorona = ctx.createRadialGradient(cx, cy, 0, cx, cy, maxR * 0.64);
  gCorona.addColorStop(0.0, 'rgba(255, 246, 224, 0.75)');
  gCorona.addColorStop(0.42, 'rgba(240, 236, 226, 0.40)');
  gCorona.addColorStop(0.78, 'rgba(190, 200, 215, 0.10)');
  gCorona.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = gCorona;
  ctx.fillRect(0, 0, size, size);

  // Punchy central hotspot core
  const gHot = ctx.createRadialGradient(cx, cy, 0, cx, cy, maxR * 0.31);
  gHot.addColorStop(0.0, 'rgba(255, 255, 248, 1.0)');
  gHot.addColorStop(0.36, 'rgba(255, 250, 232, 0.92)');
  gHot.addColorStop(0.68, 'rgba(255, 240, 206, 0.35)');
  gHot.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = gHot;
  ctx.fillRect(0, 0, size, size);

  ctx.globalCompositeOperation = 'source-over';
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
function cloneEntry(entry: RcModelEntry | undefined): THREE.Object3D | null {
  if (!entry) return null;
  const cloned = entry.hasSkinned ? SkeletonUtils.clone(entry.scene) : entry.scene.clone(true);
  cloned.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) {
      o.frustumCulled = false;
    }
  });
  return cloned;
}

interface CoverBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  topY: number;
  isTacticalCover?: boolean;
}

interface EnemyUnit {
  id: number;
  kind: 'b1' | 'b2' | 'geonosian';
  zone: number;
  mesh: THREE.Group;
  b1Rig: B1DroidRigController | null;
  autoRig: AutoRigController | null;
  blasterProp: THREE.Object3D | null;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  radius: number;
  height: number;
  alive: boolean;
  fireCd: number;
  aiTimer: number;
  strafeDir: number;
  hitFlashT: number;
  lungeCd: number;
  attackAnimT: number;
  deathT: number;
  screechCd: number;
  walkPhase: number;
  fireAnimT: number;
  lastShotRocket: boolean;
  isIntroThreshold?: boolean;
}

interface SquadMate {
  id: 'sev' | 'fixxer' | 'scorch';
  callsign: string;
  code: string;
  accent: string;
  accentHex: number;
  mesh: THREE.Group;
  rig: AutoRigController | null;
  rifleProp: THREE.Object3D | null;
  beaconMesh: THREE.Mesh;
  beamPivot: THREE.Group;
  beamMesh: THREE.Mesh;
  beamLampSprite: THREE.Sprite;
  beamYaw: number;
  beamPitch: number;
  beamSeed: number;
  beamWorldOrigin: THREE.Vector3;
  beamWorldDir: THREE.Vector3;
  pos: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  down: boolean;
  revivingBoss: boolean;
  fireCd: number;
  fireAnimT: number;
  walkPhase: number;
  formationOffset: THREE.Vector3;
  engagingT: number;
  crouchBlend: number;
  leanBlend: number;
  coverIdx: number;
  coverPos: THREE.Vector3;
  coverState: 'bounding' | 'in_cover' | 'peeking';
  coverHoldT: number;
  peekTimer: number;
  peekSide: -1 | 1;
  preferredSide: -1 | 1;
  moveSpeed: number;
}

interface IntroWingman {
  group: THREE.Group;
  fireRibbon: THREE.Mesh;
  shockRing: THREE.Mesh;
  side: -1 | 1;
  state: 'flying' | 'spiraling' | 'crashed';
  hitTime: number;
  crashTime: number;
  baseOffset: THREE.Vector3;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  spinVel: THREE.Vector3;
  crashPos: THREE.Vector3;
  smokeAcc: number;
}

interface IntroFlakBurst {
  group: THREE.Group;
  core: THREE.Mesh;
  ring: THREE.Mesh;
  active: boolean;
  age: number;
  maxAge: number;
}

interface IntroLaserBolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  active: boolean;
}

interface CoreConduit {
  id: number;
  pos: THREE.Vector3;
  group: THREE.Group;
  coreMesh: THREE.Mesh;
  hp: number;
  maxHp: number;
  alive: boolean;
}

interface AmmoCrate {
  pos: THREE.Vector3;
  mesh: THREE.Group;
  cooldown: number;
}

interface RcProjectile {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  fromPlayer: boolean;
  isGrenade: boolean;
  isRocket: boolean;
  damage: number;
  splashRadius: number;
  life: number;
  active: boolean;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _camEuler = new THREE.Euler();

const ZONE_NAMES = [
  'ZONE 01 // CRASH RIM',
  'ZONE 02 // BREEDING CATACOMBS',
  'ZONE 03 // SEPARATIST FOUNDRY BRIDGE',
  'ZONE 04 // DEEP HIVE CONDUIT CHAMBER',
];

const ATTACHMENT_SPECS: Record<
  RcAttachmentId,
  { label: string; mag: number; maxReserve: number; fireRate: number; damage: number; speed: number; reloadSec: number; spread: number; infinite: boolean }
> = {
  blaster: {
    label: 'DC-17m RAPID BLASTER',
    mag: 60,
    maxReserve: 999,
    fireRate: 0.095,
    damage: 24,
    speed: 92,
    reloadSec: 1.35,
    spread: 0.015,
    infinite: true,
  },
  sniper: {
    label: 'DC-17m SNIPER ATTACHMENT',
    mag: 5,
    maxReserve: 25,
    fireRate: 0.68,
    damage: 145,
    speed: 185,
    reloadSec: 1.75,
    spread: 0.002,
    infinite: false,
  },
  anti_armor: {
    label: 'DC-17m ANTI-ARMOR LAUNCHER',
    mag: 1,
    maxReserve: 8,
    fireRate: 1.1,
    damage: 210,
    speed: 36,
    reloadSec: 1.65,
    spread: 0.006,
    infinite: false,
  },
};

export class RepublicCommandoMission {
  active = false;
  completed = false;
  failed = false;
  phase: RcPhase = 'intro';
  onComplete?: () => void;

  worldGroup = new THREE.Group();
  private viewmodelGroup = new THREE.Group();
  private vmGunRoot = new THREE.Group();
  private vmProceduralBase = new THREE.Group();
  private vmGlbBase = new THREE.Group();
  private vmGlbMounted = false;
  private vmBarrelBlaster = new THREE.Group();
  private vmBarrelBlasterProc = new THREE.Group();
  private vmBarrelSniper = new THREE.Group();
  private vmBarrelAntiArmor = new THREE.Group();
  private vmAmmoStrip!: THREE.Mesh;
  private vmAmmoScreen!: THREE.Mesh;
  private vmAmmoCanvas: HTMLCanvasElement | null = null;
  private vmAmmoCtx: CanvasRenderingContext2D | null = null;
  private vmAmmoTex: THREE.CanvasTexture | null = null;
  private vmAmmoLastKey = '';
  private vmMuzzleFlash!: THREE.Group;
  private vmBladeGroup = new THREE.Group();
  private vmFlashlightCone!: THREE.Mesh;
  private caveDustPoints: THREE.Points | null = null;
  private caveDustPos: Float32Array | null = null;
  private caveDustBase: Float32Array | null = null;
  private mistPlanes: THREE.Mesh[] = [];
  private heatVentGlows: THREE.Mesh[] = [];
  private resinCocoons: THREE.Mesh[] = [];

  // Persistent lights (mounted ONCE in scene, NEVER toggled .visible, only modulate .intensity!)
  private flashlightCookieTex: THREE.CanvasTexture;
  private flashlight = new THREE.SpotLight(0xfffaf0, 0, 58, Math.PI * 0.23, 0.16, 1.32);
  private flashlightTarget = new THREE.Object3D();
  private flashAimDir = new THREE.Vector3(0, 0, -1);
  private flashAimInit = false;
  private squadBeamLight = new THREE.SpotLight(0xf0f6ff, 0, 46, Math.PI * 0.21, 0.22, 1.30);
  private squadBeamTarget = new THREE.Object3D();
  private muzzleLight!: THREE.PointLight;
  private envLight1!: THREE.PointLight;
  private envLight2!: THREE.PointLight;

  // Saved scene state to restore cleanly on exit
  private prevFogState: { color: number; density: number } = { color: 0xbcd3e6, density: 0.00045 };
  private prevBg: THREE.Color | THREE.Texture | THREE.CubeTexture | null = null;
  private prevSunIntensity = 2.4;
  private prevHemiIntensity = 0.7;
  private readonly _atmoTmpCol = new THREE.Color();
  private readonly _atmoTmpCol2 = new THREE.Color();

  // Player FPS state
  pos = new THREE.Vector3(0, 0, -4);
  vel = new THREE.Vector3();
  yaw = Math.PI; // Facing -Z (down the cavern!)
  pitch = 0;
  private grounded = true;
  private hp = 100;
  private maxHp = 100;
  private shield = 100;
  private maxShield = 100;
  private shieldDelayT = 0;
  private shieldRecharging = false;
  private playerDbno = false;
  private selfReviveLeft = 1;
  private lastCheckpointZone = 0;

  // Weapons & viewmodel state
  private attachment: RcAttachmentId = 'blaster';
  private ammoState: Record<RcAttachmentId, { mag: number; reserve: number }> = {
    blaster: { mag: 60, reserve: 999 },
    sniper: { mag: 5, reserve: 20 },
    anti_armor: { mag: 1, reserve: 6 },
  };
  private fireCd = 0;
  private reloadT = 0;
  private reloadDur = 1.35;
  private aiming = false;
  private adsBlend = 0;
  private crouched = false;
  private coverBox: CoverBox | null = null;
  private coverNormal = new THREE.Vector3(0, 0, 1);
  private coverTangent = new THREE.Vector3(1, 0, 0);
  private coverEdgePeek = 0;
  private curEyeH = 1.66;
  private blindfireBlend = 0;
  private coverVaultT = 0;
  private coverVaultDur = 0.36;
  private coverVaultStart = new THREE.Vector3();
  private coverVaultEnd = new THREE.Vector3();
  private recoilKick = 0;
  private recoilPitch = 0;
  private muzzleFlashT = 0;
  private meleeT = 0;
  private meleeCd = 0;
  private meleeHitDone = false;
  private flashlightOn = true;
  private bobPhase = 0;
  private stepDist = 0;
  private shakeT = 0;
  private shakeMag = 0;
  // DC-17m first-person viewmodel choreography state (sprint tuck, camera-turn inertia, swap & reload)
  private vmSprinting = false;
  private vmSprintBlend = 0;
  private vmSwapT = 0;
  private readonly vmSwapDur = 0.34;
  private vmPrevYaw = Math.PI;
  private vmPrevPitch = 0;
  private vmSwayYaw = 0;
  private vmSwayPitch = 0;
  private vmSwayVelYaw = 0;
  private vmSwayVelPitch = 0;

  // Visor FX & feedback
  private hitMarkerT = 0;
  private hitMarkerCrit = false;
  private damageDirT = 0;
  private damageDirAngle = 0;
  private splatterAlpha = 0;
  private splatterColor: 'ichor' | 'carbon' = 'ichor';
  private wiperT = 0;
  private wiperDelayT = 0;
  private visorBootFrac = 1;
  private spreadBonus = 0;

  // Comms subtitle state
  private commsSpeaker = '';
  private commsText = '';
  private commsAccent = '#6be6ff';
  private commsT = 0;

  // Level & entities
  private zoneIndex = 0;
  private introT = 0;
  private introTouchdownPlayed = false;
  private introLiftoffPlayed = false;
  private introBankAwayPlayed = false;
  private introSquadDisembarked = false;
  private introBeamFireAcc = 0;
  private introFlakCd = 0;
  private introBoltCd = 0;
  private introLookYaw = 0;
  private introLookPitch = 0;
  private introFlakFlashT = 0;
  private introFlakFlashPos = new THREE.Vector3();
  private introBeamActive = false;
  private introBeamImpactPos = new THREE.Vector3(0, 1.2, -16);
  private introGroup = new THREE.Group();
  private introPlayerLaat: THREE.Group | null = null;
  private introOpenBayShip: THREE.Group | null = null;
  private introBayRig: THREE.Group | null = null;
  private introTurretAnchorR = new THREE.Object3D();
  private introTurretAnchorL = new THREE.Object3D();
  private introTurretBeam: THREE.Group | null = null;
  private introTurretBurstT = 0;
  private introSquadBracers: { holder: THREE.Group; rig: AutoRigController | null; rifle: THREE.Object3D | null }[] = [];
  private introWingmen: IntroWingman[] = [];
  private introFlakBursts: IntroFlakBurst[] = [];
  private introBolts: IntroLaserBolt[] = [];
  private introBeamL: THREE.Group | null = null;
  private introBeamR: THREE.Group | null = null;
  private introSandPoints: THREE.Points | null = null;
  private introSandPos: Float32Array | null = null;
  private introSandBase: Float32Array | null = null;
  private introDustSheets: THREE.Mesh[] = [];
  private finaleT = 0;
  private finaleRoared = false;
  private cliffhangerAlpha = 0;
  private elapsed = 0;
  private kills = 0;
  private downs = 0;

  private coverBoxes: CoverBox[] = [];
  private squad: SquadMate[] = [];
  private squadOrder: RcSquadOrder = 'search_destroy';
  private enemies: EnemyUnit[] = [];
  private nextEnemyId = 1;
  private projectiles: RcProjectile[] = [];
  private conduits: CoreConduit[] = [];
  private ammoCrates: AmmoCrate[] = [];
  private eggSacs: THREE.Mesh[] = [];
  private worldBuiltWithModels = false;

  // Special interactive world pieces
  private laatMesh: THREE.Object3D | null = null;
  private laatCrashPos = new THREE.Vector3(2.4, 0.1, 7.5);
  private blastDoorGroup = new THREE.Group();
  private blastDoorLeft!: THREE.Mesh;
  private blastDoorRight!: THREE.Mesh;
  private blastDoorBeacon!: THREE.Mesh;
  private blastDoorOpen = false;
  private blastDoorHp = 320;
  private breachChargePlanted = false;
  private breachChargeT = 0;
  private breachHoldFrac = 0;
  private reviveHoldFrac = 0;
  private interactPrompt = '';
  private interactFrac = 0;

  // Zone wave spawn triggers
  private zone2Wave2Spawned = false;
  private zone3Spawned = false;
  private zone4Spawned = false;
  private zone4Wave2Spawned = false;

  // Queen cliffhanger props
  private queenGroup = new THREE.Group();
  private queenEyes: THREE.Mesh[] = [];
  private swarmEyes: THREE.Mesh[] = [];

  // Shared projectile geometries/materials
  private boltGeo = new THREE.CylinderGeometry(0.045, 0.045, 1.35, 6).rotateX(Math.PI / 2);
  private grenadeGeo = new THREE.SphereGeometry(0.14, 8, 6);
  private matCyanBolt = new THREE.MeshBasicMaterial({ color: 0x62f2ff });
  private matRedBolt = new THREE.MeshBasicMaterial({ color: 0xff4030 });
  private matOrangeOrb = new THREE.MeshBasicMaterial({ color: 0xffa438 });
  private matGreenOrb = new THREE.MeshBasicMaterial({ color: 0x66ff66 });

  constructor(private game: Game) {
    this.worldGroup.visible = false;
    this.viewmodelGroup.visible = false;
    this.game.scene.add(this.worldGroup);
    this.game.scene.add(this.viewmodelGroup);

    // Mount fixed spotlights permanently on scene + borrow pooled PointLights (zero shader recompiles!)
    this.envLight1 = this.game.borrowPointLight(0);
    this.muzzleLight = this.game.borrowPointLight(1);
    this.envLight2 = this.game.borrowPointLight(2);
    this.flashlightCookieTex = createFlashlightCookieTex();
    this.flashlight.castShadow = false;
    this.flashlight.map = this.flashlightCookieTex;
    this.flashlightTarget.userData.isLightTarget = true;
    this.flashlight.target = this.flashlightTarget;
    this.squadBeamLight.castShadow = false;
    this.squadBeamLight.map = this.flashlightCookieTex;
    this.squadBeamTarget.userData.isLightTarget = true;
    this.squadBeamLight.target = this.squadBeamTarget;
    this.game.scene.add(
      this.flashlight,
      this.flashlightTarget,
      this.squadBeamLight,
      this.squadBeamTarget,
    );

    this.buildViewmodel();
  }

  /** Preload all 11 Republic Commando GLB models (including laat.glb & dc17m.glb) via assetUrl(...) and normalize bounds once. */
  async ensureAssetsReady(): Promise<void> {
    if (rcLoadPromise) return rcLoadPromise;
    const loader = new GLTFLoader();
    const specs: { key: RcAssetKey; height: number; axis?: 'y' | 'x'; yaw?: number }[] = [
      { key: 'delta_boss', height: 1.85 },
      { key: 'delta_sev', height: 1.85 },
      { key: 'delta_fixxer', height: 1.85 },
      { key: 'delta_scorch', height: 1.85 },
      { key: 'b1_droid', height: 1.88 },
      { key: 'b1_blaster', height: 0.95, axis: 'x', yaw: -Math.PI * 0.5 },
      { key: 'b2_droid', height: 2.03 },
      { key: 'geonosian_zombie', height: 1.85 },
      { key: 'rc_laat_crash', height: 5.5 },
      { key: 'laat_fly', height: 5.8 },
      { key: 'dc17m', height: 0.78 },
    ];
    rcLoadPromise = Promise.all(
      specs.map(async (sp) => {
        if (rcAssetCache[sp.key]) return;
        try {
          const gltf = await loader.loadAsync(assetUrl(RC_ASSET_PATHS[sp.key]));
          if (sp.key === 'dc17m') {
            rcAssetCache.dc17m = normalizeDc17mModel(gltf.scene);
            this.mountDc17mViewmodel();
          } else {
            const entry = normalizeLoadedModel(gltf.scene, sp.height, sp.axis ?? 'y', sp.yaw ?? 0);
            if (sp.key === 'b2_droid') {
              // Boost metallic Juggernaut armor sheen on the 15.8k-tri b2_droid.glb!
              entry.scene.traverse((obj) => {
                const mesh = obj as THREE.Mesh;
                if (!mesh.isMesh) return;
                const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                for (const m of mats) {
                  const sm = m as THREE.MeshStandardMaterial;
                  if (sm && sm.isMeshStandardMaterial) {
                    sm.metalness = Math.max(0.76, sm.metalness || 0.76);
                    sm.roughness = Math.min(0.36, Math.max(0.18, sm.roughness || 0.30));
                    sm.envMapIntensity = Math.max(1.45, sm.envMapIntensity || 1.45);
                    sm.needsUpdate = true;
                  }
                }
              });
            }
            // Build cached articulated SkinnedMesh template ONCE at load time for static humanoid GLBs!
            if (
              sp.key === 'delta_boss' ||
              sp.key === 'delta_sev' ||
              sp.key === 'delta_fixxer' ||
              sp.key === 'delta_scorch' ||
              sp.key === 'b2_droid' ||
              sp.key === 'geonosian_zombie'
            ) {
              entry.autoRig = buildAutoRiggedTemplate(entry.scene, {
                cacheKey: `rc_${sp.key}`,
                hasWings: sp.key === 'geonosian_zombie',
              });
            }
            rcAssetCache[sp.key] = entry;
          }
        } catch (err) {
          console.warn(`RC asset fallback (${sp.key}):`, err);
        }
      }),
    ).then(() => {
      this.mountDc17mViewmodel();
    });
    await rcLoadPromise;
  }

  /** Await all 9 RC GLBs, rebuild world if entered prior to preload, and upload textures to VRAM. */
  async prepareAssetsAndRebuild(renderer: THREE.WebGLRenderer): Promise<void> {
    await this.ensureAssetsReady();
    if (this.active && !this.worldBuiltWithModels) {
      this.rebuildWorld();
    }
    this.warmCachedTextures(renderer);
  }

  /** Warm up GPU textures on cached templates before live frames start. */
  warmCachedTextures(renderer: THREE.WebGLRenderer): void {
    renderer.initTexture(this.flashlightCookieTex);
    const touchObj = (root: THREE.Object3D | null | undefined) => {
      if (!root) return;
      root.traverse((o) => {
        if (!(o as THREE.Mesh).isMesh) return;
        const m = o as THREE.Mesh;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          const sm = mat as THREE.MeshStandardMaterial;
          if (!sm) continue;
          for (const t of [sm.map, sm.normalMap, sm.roughnessMap, sm.metalnessMap, sm.emissiveMap, sm.aoMap, sm.bumpMap]) {
            if (t) renderer.initTexture(t);
          }
        }
      });
    };
    for (const k of Object.keys(rcAssetCache) as RcAssetKey[]) {
      touchObj(rcAssetCache[k]?.scene);
    }
    touchObj(this.worldGroup);
    touchObj(this.viewmodelGroup);
  }

  enter(): void {
    this.active = true;
    this.game.enemies?.syncGraphicsTier();
    if (this.game.space) this.game.space.group.visible = false;
    this.envLight1.distance = 48;
    this.envLight1.decay = 1.35;
    this.muzzleLight.distance = 14;
    this.muzzleLight.decay = 1.5;
    if (this.envLight2 !== this.envLight1 && this.envLight2 !== this.muzzleLight) {
      this.envLight2.distance = 42;
      this.envLight2.decay = 1.4;
    }
    this.completed = false;
    this.failed = false;
    this.phase = 'intro';
    this.introT = 0;
    this.introTouchdownPlayed = false;
    this.introLiftoffPlayed = false;
    this.introBankAwayPlayed = false;
    this.introSquadDisembarked = false;
    this.introBeamFireAcc = 0;
    this.introFlakCd = 0.25;
    this.introBoltCd = 0.12;
    this.introLookYaw = 0;
    this.introLookPitch = 0;
    this.introFlakFlashT = 0;
    this.introBeamActive = false;
    this.finaleT = 0;
    this.finaleRoared = false;
    this.cliffhangerAlpha = 0;
    this.elapsed = 0;
    this.kills = 0;
    this.downs = 0;
    this.zoneIndex = 0;
    this.lastCheckpointZone = 0;
    this.selfReviveLeft = 1;
    this.playerDbno = false;
    this.hp = this.maxHp;
    this.shield = this.maxShield;
    this.shieldDelayT = 0;
    this.shieldRecharging = false;

    this.attachment = 'blaster';
    this.ammoState = {
      blaster: { mag: 60, reserve: 999 },
      sniper: { mag: 5, reserve: 20 },
      anti_armor: { mag: 1, reserve: 6 },
    };
    this.syncViewmodelAttachment();
    this.fireCd = 0;
    this.reloadT = 0;
    this.aiming = false;
    this.adsBlend = 0;
    this.crouched = false;
    this.coverBox = null;
    this.coverEdgePeek = 0;
    this.curEyeH = 1.66;
    this.blindfireBlend = 0;
    this.coverVaultT = 0;
    this.recoilKick = 0;
    this.recoilPitch = 0;
    this.muzzleFlashT = 0;
    this.meleeT = 0;
    this.meleeCd = 0;
    this.flashlightOn = true;
    this.vmSprinting = false;
    this.vmSprintBlend = 0;
    this.vmSwapT = 0;
    this.vmPrevYaw = Math.PI;
    this.vmPrevPitch = 0;
    this.vmSwayYaw = 0;
    this.vmSwayPitch = 0;
    this.vmSwayVelYaw = 0;
    this.vmSwayVelPitch = 0;
    this.hitMarkerT = 0;
    this.damageDirT = 0;
    this.splatterAlpha = 0;
    this.wiperT = 0;
    this.wiperDelayT = 0;
    this.visorBootFrac = 0;
    this.squadOrder = 'search_destroy';
    this.breachHoldFrac = 0;
    this.reviveHoldFrac = 0;
    this.interactPrompt = '';
    this.interactFrac = 0;
    this.blastDoorOpen = false;
    this.blastDoorHp = 320;
    this.breachChargePlanted = false;
    this.breachChargeT = 0;
    this.zone2Wave2Spawned = false;
    this.zone3Spawned = false;
    this.zone4Spawned = false;
    this.zone4Wave2Spawned = false;

    this.pos.set(0, 0, -2.5);
    this.vel.set(0, 0, 0);
    this.yaw = Math.PI;
    this.pitch = 0;
    this.flashAimInit = false;
    this.grounded = true;

    // Save and configure initial Geonosis Sandstorm Drop-In atmosphere (transitions to pitch-black cave at mouth)
    this.prevFogState = this.game.getSceneFogState();
    this.prevBg = this.game.scene.background;
    this.prevSunIntensity = this.game.world.sun.intensity;
    this.prevHemiIntensity = this.game.world.hemi.intensity;

    if (this.game.scene.background instanceof THREE.Color) {
      this.game.scene.background.setHex(0x5a2a12);
    } else {
      this.game.scene.background = new THREE.Color(0x5a2a12);
    }
    this.game.setSceneFog(0x783919, 0.021);
    this.game.world.sun.intensity = 0.72;
    this.game.world.hemi.intensity = 0.56;
    this.game.world.hemi.color.setHex(0xd48b58);
    this.game.world.hemi.groundColor.setHex(0x4a2010);

    // Silence background music during LAAT/i drop-in & eerie initial catacomb horror entry
    this.game.audio.setMusicOverride('silent');
    // Enable atmospheric subterranean cave echo reverb cleanly (ramps up inside cave)
    this.game.audio.setEnvironmentReverb(0.18);

    // Ensure real dc17m.glb viewmodel mounts as soon as cached/loaded
    this.mountDc17mViewmodel();

    // Rebuild cavern, canyon intro, Delta Squad, enemies, blast door, conduits & Queen cliffhanger
    this.rebuildWorld();
    this.worldGroup.visible = true;
    this.viewmodelGroup.visible = false; // Shown once Delta disembarks at catacomb mouth

    this.game.camera.fov = 74;
    this.game.camera.near = 0.025;
    this.game.camera.updateProjectionMatrix();

    this.setComms(
      'ADVISOR CC-01/425',
      'Delta Lead, Geonosian AA grid is lighting up the sandstorm canyon! Hold on -- hot drop at Stalgasin Mouth!',
      '#82e4ff',
      4.2,
    );
  }

  exit(): void {
    if (!this.active) return;
    this.active = false;
    this.worldGroup.visible = false;
    this.viewmodelGroup.visible = false;
    this.clearEntities();
    if (this.game.space) this.game.space.group.visible = true;
    this.game.enemies?.syncGraphicsTier();

    // Restore music, stop sandstorm/LAAT loops, and disable cave reverb cleanly on exit
    this.game.audio.setMusicOverride(null);
    this.game.audio.sandstormWind(0);
    this.game.audio.shipEngine(false, 0, false);
    this.game.audio.setEnvironmentReverb(0);

    // Turn off persistent lights via intensity = 0 (never toggle .visible)
    this.flashlight.intensity = 0;
    this.squadBeamLight.intensity = 0;
    this.muzzleLight.intensity = 0;
    this.envLight1.intensity = 0;
    this.envLight2.intensity = 0;
    for (let i = 0; i < 4; i++) RC_CAVE_BEAM_UNIFORMS.uBeamPow.value[i] = 0;

    // Restore scene atmosphere & camera defaults
    this.game.setSceneFog(this.prevFogState.color, this.prevFogState.density);
    this.game.scene.background = this.prevBg;
    this.game.world.sun.intensity = this.prevSunIntensity;
    this.game.world.hemi.intensity = this.prevHemiIntensity;
    this.game.world.hemi.color.setHex(0x88b4dc);
    this.game.world.hemi.groundColor.setHex(0x4c4034);
    this.game.camera.fov = 70;
    this.game.camera.near = 0.1;
    this.game.camera.updateProjectionMatrix();
  }

  private clearEntities(): void {
    while (this.worldGroup.children.length > 0) {
      this.worldGroup.remove(this.worldGroup.children[0]);
    }
    this.coverBoxes = [];
    this.squad = [];
    this.enemies = [];
    this.projectiles = [];
    this.conduits = [];
    this.ammoCrates = [];
    this.eggSacs = [];
    this.resinCocoons = [];
    this.mistPlanes = [];
    this.heatVentGlows = [];
    this.caveDustPoints = null;
    this.caveDustPos = null;
    this.caveDustBase = null;
    this.queenEyes = [];
    this.swarmEyes = [];
    this.laatMesh = null;
    this.introGroup = new THREE.Group();
    this.introPlayerLaat = null;
    this.introOpenBayShip = null;
    this.introBayRig = null;
    this.introTurretBeam = null;
    this.introTurretBurstT = 0;
    this.introSquadBracers = [];
    this.introWingmen = [];
    this.introFlakBursts = [];
    this.introBolts = [];
    this.introBeamL = null;
    this.introBeamR = null;
    this.introSandPoints = null;
    this.introSandPos = null;
    this.introSandBase = null;
    this.introDustSheets = [];
  }

  private setComms(speaker: string, text: string, accent = '#6be6ff', dur = 4.2): void {
    this.commsSpeaker = speaker;
    this.commsText = text;
    this.commsAccent = accent;
    this.commsT = dur;
  }

  private addShake(mag: number, dur: number): void {
    this.shakeMag = Math.max(this.shakeMag, mag);
    this.shakeT = Math.max(this.shakeT, dur);
  }

  // ------------------------------------------------------------------ 3D DC-17m Viewmodel (real dc17m.glb + modular attachments + volumetric flashlight cone)
  private buildViewmodel(): void {
    const gunMetal = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x262c34, roughness: 0.44, metalness: 0.68, envMapIntensity: 0.58 }),
      'imperialDarkSteel',
    );
    const darkSteel = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x151920, roughness: 0.54, metalness: 0.58, envMapIntensity: 0.52 }),
      'imperialDarkSteel',
    );
    const trimMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x707e90, roughness: 0.38, metalness: 0.68, envMapIntensity: 0.62 }),
      'imperialSteel',
    );
    const gripMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x121418, roughness: 0.85, metalness: 0.15, envMapIntensity: 0.45 }),
      'leatherWrap',
    );
    const cyanGlow = new THREE.MeshBasicMaterial({ color: 0x56eeff });
    const amberGlow = new THREE.MeshBasicMaterial({ color: 0xffa638 });

    // Procedural fallback receiver (hidden automatically once real dc17m.glb loads!)
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.11, 0.44), gunMetal);
    body.position.set(0, 0, -0.06);
    const upperRail = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.032, 0.40), trimMat);
    upperRail.position.set(0, 0.068, -0.05);
    const lowerGrip = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.11, 0.072), gripMat);
    lowerGrip.position.set(0, -0.09, 0.06);
    lowerGrip.rotation.x = 0.24;
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.095, 0.18), darkSteel);
    stock.position.set(0, -0.015, 0.22);
    const sideMag = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.064, 0.14), darkSteel);
    sideMag.position.set(-0.058, 0.005, -0.02);
    const sightL = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.028, 0.014), trimMat);
    sightL.position.set(-0.022, 0.095, 0.10);
    const sightR = sightL.clone();
    sightR.position.x = 0.022;
    const sightDot = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.006, 0.006), cyanGlow);
    sightDot.position.set(0, 0.098, -0.22);
    this.vmProceduralBase.add(body, upperRail, lowerGrip, stock, sideMag, sightL, sightR, sightDot);

    // Real dc17m.glb container (hidden until loaded)
    this.vmGlbBase.visible = false;

    // Glowing cyan receiver ammo telemetry strip + digital numeric readout mounted on top rear receiver
    this.vmAmmoStrip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.009, 0.11), cyanGlow);
    this.vmAmmoStrip.position.set(0, 0.088, 0.04);

    const ammoCanvas = document.createElement('canvas');
    ammoCanvas.width = 96;
    ammoCanvas.height = 48;
    this.vmAmmoCanvas = ammoCanvas;
    this.vmAmmoCtx = ammoCanvas.getContext('2d');
    this.vmAmmoTex = new THREE.CanvasTexture(ammoCanvas);
    this.vmAmmoTex.colorSpace = THREE.SRGBColorSpace;
    const screenMat = new THREE.MeshBasicMaterial({
      map: this.vmAmmoTex,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.vmAmmoScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.052, 0.026), screenMat);
    this.vmAmmoScreen.position.set(0, 0.108, 0.125);
    this.vmAmmoScreen.rotation.x = -0.22;

    this.vmGunRoot.add(this.vmProceduralBase, this.vmGlbBase, this.vmAmmoStrip, this.vmAmmoScreen);

    // Attachment 1: Rapid Blaster Shroud (procedural shroud hides once real dc17m.glb loads; glowing barrel ring stays!)
    const bShroud = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.072, 0.18), darkSteel);
    bShroud.position.set(0, 0.008, -0.35);
    const bMuzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.11, 8).rotateX(Math.PI / 2), trimMat);
    bMuzzle.position.set(0, 0.014, -0.46);
    this.vmBarrelBlasterProc.add(bShroud, bMuzzle);
    const bCore = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.05, 8).rotateX(Math.PI / 2), cyanGlow);
    bCore.position.set(0, 0.016, -0.41);
    const bGlowRing = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.0028, 6, 14), cyanGlow);
    bGlowRing.position.set(0, 0.016, -0.39);
    this.vmBarrelBlaster.add(this.vmBarrelBlasterProc, bCore, bGlowRing);

    // Attachment 2: Precision Sniper Barrel Extension & Holographic Scope
    const sRail = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.046, 0.34), darkSteel);
    sRail.position.set(0, 0.016, -0.50);
    const sTube = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.016, 0.44, 10).rotateX(Math.PI / 2), trimMat);
    sTube.position.set(0, 0.024, -0.57);
    const sScope = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.023, 0.22, 12).rotateX(Math.PI / 2), darkSteel);
    sScope.position.set(0, 0.118, -0.10);
    const sMount = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.032, 0.09), trimMat);
    sMount.position.set(0, 0.094, -0.10);
    const sLens = new THREE.Mesh(new THREE.CircleGeometry(0.017, 12), cyanGlow);
    sLens.position.set(0, 0.118, 0.012);
    const sFin = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.014, 0.32), cyanGlow);
    sFin.position.set(0, 0.046, -0.54);
    this.vmBarrelSniper.add(sRail, sTube, sScope, sMount, sLens, sFin);

    // Attachment 3: Heavy Anti-Armor Concussion Launcher Tube
    const aaDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.28, 12).rotateX(Math.PI / 2), darkSteel);
    aaDrum.position.set(0, 0.006, -0.41);
    const aaCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.038, 12).rotateX(Math.PI / 2), trimMat);
    aaCollar.position.set(0, 0.006, -0.53);
    const aaRing = new THREE.Mesh(new THREE.CylinderGeometry(0.050, 0.050, 0.016, 12).rotateX(Math.PI / 2), amberGlow);
    aaRing.position.set(0, 0.006, -0.39);
    const aaMuzzleGlow = new THREE.Mesh(new THREE.CircleGeometry(0.036, 12), amberGlow);
    aaMuzzleGlow.position.set(0, 0.006, -0.551);
    aaMuzzleGlow.rotation.y = Math.PI;
    this.vmBarrelAntiArmor.add(aaDrum, aaCollar, aaRing, aaMuzzleGlow);

    this.vmGunRoot.add(this.vmBarrelBlaster, this.vmBarrelSniper, this.vmBarrelAntiArmor);

    // Layered additive plasma muzzle flash star
    const mfMat = new THREE.MeshBasicMaterial({
      color: 0x8ef6ff,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mfCoreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.vmMuzzleFlash = new THREE.Group();
    const mfStar = new THREE.Mesh(new THREE.OctahedronGeometry(0.068, 0), mfMat);
    const mfFinA = new THREE.Mesh(new THREE.PlaneGeometry(0.20, 0.045), mfMat);
    const mfFinB = new THREE.Mesh(new THREE.PlaneGeometry(0.045, 0.20), mfMat);
    const mfCore = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 6), mfCoreMat);
    this.vmMuzzleFlash.add(mfStar, mfFinA, mfFinB, mfCore);
    this.vmMuzzleFlash.position.set(0, 0.018, -0.45);
    this.vmMuzzleFlash.visible = false;
    this.vmGunRoot.add(this.vmMuzzleFlash);

    // Upgraded Volumetric Helmet Flashlight Dust Beam (origin shifted forward z = -0.58 so ADS sights stay crystal clear!)
    this.vmFlashlightCone = createVolumetricBeamMesh(15.5, 0.045, 1.95, -1, 0xede8df, 0.095, 1.35);
    this.vmFlashlightCone.position.set(0.12, 0.04, -0.58);

    // Left Katarn armor gauntlet + glowing cyan Wrist Vibroblade for brutal melee lunge
    const armorWhite = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0xc2ccd6, roughness: 0.36, metalness: 0.58 }),
      'republicArmor',
    );
    const armorOrange = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0xd96a22, roughness: 0.42, metalness: 0.35 }),
      'republicArmor',
    );
    const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.085, 0.28), armorWhite);
    forearm.position.set(0, 0, 0.06);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.099, 0.022, 0.14), armorOrange);
    stripe.position.set(0, 0.022, 0.03);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.028, 0.34), trimMat);
    blade.position.set(0.038, 0.012, -0.22);
    const bladeEdge = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.036, 0.35), cyanGlow);
    bladeEdge.position.set(0.044, 0.012, -0.22);
    this.vmBladeGroup.add(forearm, stripe, blade, bladeEdge);
    this.vmBladeGroup.visible = false;

    this.viewmodelGroup.add(this.vmGunRoot, this.vmBladeGroup, this.vmFlashlightCone);
    this.syncViewmodelAttachment();
    this.mountDc17mViewmodel();
  }

  /** Replace the procedural box receiver with the real dc17m.glb once loaded, aligning muzzle & receiver telemetry cleanly. */
  private mountDc17mViewmodel(): void {
    if (this.vmGlbMounted) return;
    const entry = rcAssetCache.dc17m;
    if (!entry) return;
    const gun = cloneEntry(entry);
    if (!gun) return;
    gun.scale.setScalar(0.72);
    gun.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(gun);
    const muzzleZ = Number.isFinite(b.min.z) ? b.min.z : -0.281;
    const topY = Number.isFinite(b.max.y) ? b.max.y : 0.1195;

    this.vmGlbBase.clear();
    this.vmGlbBase.add(gun);
    // Cap all vmGunRoot standard materials to prevent ADS bloom/glare whiteout
    this.vmGunRoot.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        const sm = mat as THREE.MeshStandardMaterial;
        if (sm && sm.isMeshStandardMaterial) {
          sm.envMapIntensity = Math.min(0.65, sm.envMapIntensity || 0.60);
          sm.roughness = Math.max(0.36, sm.roughness || 0.42);
          sm.metalness = Math.min(0.70, sm.metalness || 0.60);
          sm.needsUpdate = true;
        }
      }
    });

    // Align glowing cyan digital ammo display cleanly below iron sights & dead-center on barrel
    this.vmAmmoStrip.scale.setScalar(0.70);
    this.vmAmmoStrip.position.set(0, topY - 0.020, 0.01);
    this.vmAmmoScreen.scale.setScalar(0.68);
    this.vmAmmoScreen.position.set(0, topY - 0.012, 0.075);

    // Align sniper extension, anti-armor launcher tube & muzzle flash onto 0.72-scale dc17m.glb barrel
    this.vmBarrelSniper.scale.setScalar(0.72);
    this.vmBarrelSniper.position.set(0, 0.042, muzzleZ + 0.23);
    this.vmBarrelAntiArmor.scale.setScalar(0.72);
    this.vmBarrelAntiArmor.position.set(0, 0.036, muzzleZ + 0.23);
    this.vmMuzzleFlash.position.set(0, 0.071, muzzleZ - 0.04);
    this.vmBarrelBlasterProc.visible = false;
    this.vmProceduralBase.visible = false;
    this.vmGlbBase.visible = true;
    this.vmGlbMounted = true;
    this.syncViewmodelAttachment();
  }

  private updateAmmoCounterDisplay(): void {
    if (!this.vmAmmoCtx || !this.vmAmmoTex || !this.vmAmmoCanvas) return;
    const st = this.ammoState[this.attachment];
    const spec = ATTACHMENT_SPECS[this.attachment];
    const key = `${this.attachment}:${st.mag}:${this.reloadT > 0 ? 1 : 0}`;
    if (key === this.vmAmmoLastKey) return;
    this.vmAmmoLastKey = key;

    const ctx = this.vmAmmoCtx;
    const w = this.vmAmmoCanvas.width;
    const h = this.vmAmmoCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const frac = st.mag / Math.max(1, spec.mag);
    const accent = frac < 0.25 ? '#ff4a38' : this.attachment === 'anti_armor' ? '#ffb63c' : '#58f2ff';
    ctx.fillStyle = 'rgba(4, 18, 28, 0.88)';
    ctx.fillRect(2, 2, w - 4, h - 4);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(3, 3, w - 6, h - 6);

    ctx.fillStyle = accent;
    ctx.font = 'bold 24px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const txt = this.reloadT > 0 ? 'RLD' : String(st.mag).padStart(2, '0');
    ctx.fillText(txt, w * 0.5, h * 0.44);

    // Bottom charge bar
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(10, h - 11, w - 20, 5);
    ctx.fillStyle = accent;
    ctx.fillRect(10, h - 11, Math.max(2, (w - 20) * frac), 5);
    this.vmAmmoTex.needsUpdate = true;
  }

  private syncViewmodelAttachment(): void {
    this.vmBarrelBlaster.visible = this.attachment === 'blaster';
    this.vmBarrelSniper.visible = this.attachment === 'sniper';
    this.vmBarrelAntiArmor.visible = this.attachment === 'anti_armor';
    // Keep muzzle flash aligned to the active barrel tip!
    const tipZ =
      this.attachment === 'sniper'
        ? (this.vmGlbMounted ? -0.82 : -0.84)
        : this.attachment === 'anti_armor'
          ? (this.vmGlbMounted ? -0.58 : -0.56)
          : (this.vmGlbMounted ? -0.44 : -0.54);
    this.vmMuzzleFlash.position.set(0, this.attachment === 'sniper' ? 0.024 : 0.014, tipZ);
    const mfColor = this.attachment === 'anti_armor' ? 0xffa83c : 0x8ef6ff;
    this.vmMuzzleFlash.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.material instanceof THREE.MeshBasicMaterial && m.material.color.getHex() !== 0xffffff) {
        m.material.color.setHex(mfColor);
      }
    });
  }

  // ------------------------------------------------------------------ Atmospheric Geonosis Stalgasin Hive Cavern Builder
  private rebuildWorld(): void {
    this.clearEntities();
    this.worldBuiltWithModels = Object.keys(rcAssetCache).length >= 11;

    // World-space tri-planar Geonosian limestone & sedimentary cave rock materials
    const rockMat = createGeonosisRockMaterial(0x5a3220, 0x26140e, 1.0, 0.52);
    const darkRockMat = createGeonosisRockMaterial(0x3a2016, 0x180c08, 1.25, 0.38);
    const floorMat = createGeonosisRockMaterial(0x47281a, 0x1e100b, 0.85, 0.62);
    const steelMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x2c343e, roughness: 0.44, metalness: 0.78 }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );
    const hazardMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x7c3a1a, roughness: 0.58, metalness: 0.45 }),
      'imperialDarkSteel',
    );
    const magmaMat = new THREE.MeshBasicMaterial({ color: 0xff4214 });
    const honeyMat = createGeonosisRockMaterial(0x6e3a20, 0x2e150b, 1.6, 0.68);
    const cavityMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x0b0504, roughness: 0.96, metalness: 0.04 }),
      'darkBasalt',
    );
    const resinMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x9c4c14,
        emissive: 0x6a2808,
        emissiveIntensity: 0.36,
        roughness: 0.28,
        metalness: 0.08,
        transparent: true,
        opacity: 0.78,
      }),
      'sandstoneAshlar',
    );
    const eggMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x8c4a16,
        emissive: 0x682c0a,
        emissiveIntensity: 0.34,
        roughness: 0.30,
        metalness: 0.06,
        transparent: true,
        opacity: 0.82,
      }),
      'sandstoneAshlar',
    );
    const flareMat = new THREE.MeshBasicMaterial({ color: 0xc97428 });

    const addBox = (
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      mat: THREE.Material,
      collidable = false,
      isTacticalCover = false,
    ): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      this.worldGroup.add(m);
      if (collidable) {
        this.coverBoxes.push({
          minX: x - w * 0.5,
          maxX: x + w * 0.5,
          minZ: z - d * 0.5,
          maxZ: z + d * 0.5,
          topY: y + h * 0.5,
          isTacticalCover,
        });
      }
      return m;
    };

    // ---- Enclosed Cavern Floor & Ceiling Segments + Stalgasin Catacomb Mouth Portal ----
    // Zone 1: Crash Rim / Stalgasin Mouth (z = +16 to -52, width 24)
    addBox(0, -0.5, -18, 28, 1, 70, floorMat);
    addBox(0, 14.5, -18, 30, 1.5, 72, darkRockMat);
    addBox(-12.5, 7, -18, 3, 16, 72, rockMat);
    addBox(12.5, 7, -18, 3, 16, 72, rockMat);
    // Open jagged Stalgasin Catacomb Mouth portal framing the Geonosis sandstorm canyon at z = +16
    addBox(-11.2, 7.5, 16.2, 6.2, 17, 4.2, darkRockMat);
    addBox(11.2, 7.5, 16.2, 6.2, 17, 4.2, darkRockMat);
    addBox(0, 13.8, 16.2, 26, 7.2, 4.8, darkRockMat);

    // Zone 2: Breeding Catacombs (z = -52 to -124, width 18)
    addBox(0, -0.5, -88, 22, 1, 74, floorMat);
    addBox(0, 9.8, -88, 24, 1.5, 76, darkRockMat);
    addBox(-9.5, 5, -88, 3, 12, 74, rockMat);
    addBox(9.5, 5, -88, 3, 12, 74, rockMat);
    // Arch bulkhead between Zone 1 and Zone 2
    addBox(-8.5, 6, -52, 7, 14, 3, darkRockMat, true);
    addBox(8.5, 6, -52, 7, 14, 3, darkRockMat, true);
    addBox(0, 11.2, -52, 12, 6, 3.2, darkRockMat);

    // Zone 3: Separatist Foundry Bridge (z = -124 to -190)
    // Industrial steel catwalk bridge over glowing crimson magma abyss!
    addBox(0, -0.45, -157, 10.6, 0.9, 68, steelMat);
    addBox(-5.1, 0.65, -157, 0.4, 1.1, 66, hazardMat);
    addBox(5.1, 0.65, -157, 0.4, 1.1, 66, hazardMat);
    // Outer cavern canyon walls + glowing magma below
    addBox(-17.5, -2, -157, 4, 38, 70, darkRockMat);
    addBox(17.5, -2, -157, 4, 38, 70, darkRockMat);
    addBox(0, 16.5, -157, 38, 2, 70, darkRockMat);
    const magmaPlane = new THREE.Mesh(new THREE.PlaneGeometry(34, 72), magmaMat);
    magmaPlane.rotation.x = -Math.PI / 2;
    magmaPlane.position.set(0, -17.5, -157);
    this.worldGroup.add(magmaPlane);

    // Bridge support struts & overhead industrial gantries
    for (let bz = -132; bz >= -182; bz -= 12) {
      addBox(-4.8, -9, bz, 0.9, 18, 0.9, steelMat);
      addBox(4.8, -9, bz, 0.9, 18, 0.9, steelMat);
      addBox(0, 7.8, bz, 12, 0.8, 0.9, steelMat);
      addBox(-5.4, 4.0, bz, 0.7, 7.8, 0.9, steelMat);
      addBox(5.4, 4.0, bz, 0.7, 7.8, 0.9, steelMat);
    }

    // Bulkhead wall around the Breachable Separatist Blast Door at z = -188
    addBox(-9.8, 7.5, -188, 13.5, 18, 2.4, steelMat);
    addBox(9.8, 7.5, -188, 13.5, 18, 2.4, steelMat);
    addBox(0, 11.2, -188, 7.2, 10.5, 2.4, steelMat);

    // Zone 4: Deep Hive Conduit Chamber (z = -190 to -248, wide vaulted cavern width 40)
    addBox(0, -0.5, -219, 44, 1, 60, floorMat);
    addBox(0, 22.5, -219, 46, 2, 66, darkRockMat);
    addBox(-21.5, 10, -224, 3, 28, 74, rockMat);
    addBox(21.5, 10, -224, 3, 28, 74, rockMat);
    // Far dark abyssal pit behind z = -248 where the Hive Queen rises
    addBox(0, 10, -274, 46, 36, 3, darkRockMat);
    const abyssMagma = new THREE.Mesh(new THREE.PlaneGeometry(42, 26), magmaMat);
    abyssMagma.rotation.x = -Math.PI / 2;
    abyssMagma.position.set(0, -14, -260);
    this.worldGroup.add(abyssMagma);

    // ---- Sculpted Organic Cavern Setpieces (Low Draw-Call InstancedMesh, ZERO Dynamic Lights!) ----
    const dummy = new THREE.Object3D();

    // 1. Vaulted jagged rock ribs & organic cave arches breaking up tunnel silhouettes
    const ribGeo = new THREE.TorusGeometry(9.6, 1.45, 7, 16, Math.PI);
    const ribZs: number[] = [];
    for (let rz = -6; rz >= -122; rz -= 11) ribZs.push(rz);
    for (let rz = -196; rz >= -240; rz -= 14) ribZs.push(rz);
    const ribInst = new THREE.InstancedMesh(ribGeo, darkRockMat, ribZs.length);
    ribZs.forEach((rz, idx) => {
      const inCatacomb = rz < -50 && rz > -126;
      const inConduit = rz < -190;
      dummy.position.set(Math.sin(idx * 1.9) * 0.45, inConduit ? 6.5 : inCatacomb ? 2.1 : 4.6, rz);
      dummy.rotation.set((idx % 3 - 1) * 0.05, 0, Math.sin(idx * 2.3) * 0.04);
      dummy.scale.set(
        inConduit ? 2.15 : inCatacomb ? 0.96 : 1.24,
        inConduit ? 1.55 : inCatacomb ? 0.86 : 1.08,
        0.95 + (idx % 3) * 0.22,
      );
      dummy.updateMatrix();
      ribInst.setMatrixAt(idx, dummy.matrix);
    });
    ribInst.instanceMatrix.needsUpdate = true;
    this.worldGroup.add(ribInst);

    // 2. Jagged rock wall crags & cave buttresses along tunnel edges (organic silhouette breakup)
    const cragGeo = new THREE.DodecahedronGeometry(2.1, 0);
    const cragCount = 52;
    const cragInst = new THREE.InstancedMesh(cragGeo, rockMat, cragCount);
    for (let i = 0; i < cragCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const cz = 8 - i * 4.85;
      const wallX = cz > -52 ? 10.7 : cz > -124 ? 8.1 : cz > -190 ? 15.2 : 19.6;
      const cy = 1.6 + ((i * 31) % 10) * 0.85;
      dummy.position.set(side * (wallX - 0.55), cy, cz);
      dummy.rotation.set(i * 0.7, i * 1.1, i * 0.4);
      dummy.scale.set(0.9 + (i % 3) * 0.35, 1.4 + (i % 4) * 0.45, 1.2 + (i % 3) * 0.4);
      dummy.updateMatrix();
      cragInst.setMatrixAt(i, dummy.matrix);
    }
    cragInst.instanceMatrix.needsUpdate = true;
    this.worldGroup.add(cragInst);

    // 3. Instanced Ceiling Stalactites (64) & Floor Stalagmites (42)
    const stalGeo = new THREE.ConeGeometry(0.68, 3.6, 6);
    const stalCount = 64;
    const stalInst = new THREE.InstancedMesh(stalGeo, rockMat, stalCount);
    for (let i = 0; i < stalCount; i++) {
      const sz = 4 - i * 3.9;
      const maxX = sz > -52 ? 9.8 : sz > -124 ? 7.2 : sz > -190 ? 13.5 : 18.0;
      const sx = ((i * 73) % 2 === 0 ? 1 : -1) * (1.8 + ((i * 37) % 100) / 100 * (maxX - 2.2));
      const sy = sz > -52 ? 12.8 : sz > -124 ? 8.3 : sz > -190 ? 14.8 : 20.6;
      const sScale = 0.65 + ((i * 19) % 10) * 0.11;
      dummy.position.set(sx, sy, sz);
      dummy.rotation.set(Math.PI + ((i % 5) - 2) * 0.04, i * 0.8, ((i % 3) - 1) * 0.04);
      dummy.scale.set(sScale * 0.85, sScale * 1.25, sScale * 0.85);
      dummy.updateMatrix();
      stalInst.setMatrixAt(i, dummy.matrix);
    }
    stalInst.instanceMatrix.needsUpdate = true;
    this.worldGroup.add(stalInst);

    const stagCount = 42;
    const stagInst = new THREE.InstancedMesh(stalGeo, darkRockMat, stagCount);
    for (let i = 0; i < stagCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const sz = 2 - i * 5.8;
      // Keep narrow Foundry Bridge walkable deck unobstructed
      const baseX = sz > -52 ? 9.6 : sz > -124 ? 7.2 : sz > -190 ? 14.4 : 18.2;
      const sy = sz < -124 && sz > -190 ? -14.0 : 1.1;
      const sScale = 0.72 + ((i * 29) % 8) * 0.12;
      dummy.position.set(side * (baseX - (i % 3) * 0.35), sy, sz);
      dummy.rotation.set(((i % 3) - 1) * 0.06, i * 1.2, side * 0.08);
      dummy.scale.set(sScale, sScale * 1.15, sScale);
      dummy.updateMatrix();
      stagInst.setMatrixAt(i, dummy.matrix);
    }
    stagInst.instanceMatrix.needsUpdate = true;
    this.worldGroup.add(stagInst);

    // 4. Iconic Geonosian Hive Hexagonal Honeycomb Alcoves embedded along cavern walls!
    const hexRingGeo = new THREE.CylinderGeometry(1.18, 1.26, 1.15, 6, 1, true);
    hexRingGeo.rotateZ(Math.PI * 0.5);
    const hexBackGeo = new THREE.CircleGeometry(1.12, 6);
    hexBackGeo.rotateY(Math.PI * 0.5);
    const hexSlots: { x: number; y: number; z: number; side: number; hasCocoon: boolean }[] = [];
    const wallZones: [number, number, number][] = [
      [-10, -48, 10.65],
      [-56, -120, 7.85],
      [-196, -242, 19.65],
    ];
    for (const [zStart, zEnd, wallX] of wallZones) {
      let rowIdx = 0;
      for (let hz = zStart; hz >= zEnd; hz -= 6.8) {
        for (const side of [-1, 1]) {
          // Cluster of 3 interlocking honeycomb cells per wall bay
          const offsets: [number, number][] = [
            [0, 2.2],
            [2.05, 3.35],
            [-2.05, 3.35],
          ];
          for (let c = 0; c < offsets.length; c++) {
            const [dz, hy] = offsets[c];
            hexSlots.push({
              x: side * wallX,
              y: hy + (rowIdx % 2) * 0.35,
              z: hz + dz,
              side,
              hasCocoon: (rowIdx + c + (side > 0 ? 1 : 0)) % 3 === 0,
            });
          }
        }
        rowIdx++;
      }
    }
    const hexRingInst = new THREE.InstancedMesh(hexRingGeo, honeyMat, hexSlots.length);
    const hexBackInst = new THREE.InstancedMesh(hexBackGeo, cavityMat, hexSlots.length);
    const cocoonGeo = new THREE.SphereGeometry(0.56, 10, 8);
    hexSlots.forEach((sl, idx) => {
      dummy.position.set(sl.x - sl.side * 0.25, sl.y, sl.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      hexRingInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(sl.x - sl.side * 0.02, sl.y, sl.z);
      dummy.rotation.set(0, sl.side < 0 ? 0 : Math.PI, 0);
      dummy.updateMatrix();
      hexBackInst.setMatrixAt(idx, dummy.matrix);

      if (sl.hasCocoon) {
        const coc = new THREE.Mesh(cocoonGeo, resinMat);
        coc.scale.set(0.75, 1.28, 0.85);
        coc.position.set(sl.x - sl.side * 0.52, sl.y - 0.08, sl.z);
        this.worldGroup.add(coc);
        this.resinCocoons.push(coc);
      }
    });
    hexRingInst.instanceMatrix.needsUpdate = true;
    hexBackInst.instanceMatrix.needsUpdate = true;
    this.worldGroup.add(hexRingInst, hexBackInst);

    // 5. Glowing Geonosian Foundry Heat-Vents in Zone 4 Core Conduit Chamber!
    const ventPositions: [number, number][] = [
      [-15.5, -206],
      [15.5, -206],
      [-15.5, -222],
      [15.5, -222],
      [-11.0, -238],
      [11.0, -238],
    ];
    const ventGlowMat = new THREE.MeshBasicMaterial({
      color: 0xff6e1c,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (const [vx, vz] of ventPositions) {
      const vg = new THREE.Group();
      vg.position.set(vx, 0.03, vz);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.16, 2.2), steelMat);
      vg.add(frame);
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 1.7), ventGlowMat.clone());
      glow.rotation.x = -Math.PI * 0.5;
      glow.position.y = 0.09;
      vg.add(glow);
      this.heatVentGlows.push(glow);
      // Heavy industrial grate slats across the molten glow
      for (let s = -1.0; s <= 1.05; s += 0.5) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 1.85), hazardMat);
        slat.position.set(s, 0.12, 0);
        vg.add(slat);
      }
      this.worldGroup.add(vg);
    }

    // 6. Subterranean Mist Depth Layers (Foundry Abyss & Deep Hive Conduit Chamber)
    const mistTex = createSoftRadialSpriteTex('rgba(255, 138, 74, 0.34)', 'rgba(92, 42, 26, 0.16)');
    const mistSpecs: [number, number, number, number, number][] = [
      [0, -4.5, -144, 28, 22],
      [0, -5.2, -168, 30, 24],
      [-8, 1.6, -210, 22, 18],
      [8, 1.8, -226, 24, 20],
      [0, 2.4, -244, 34, 24],
    ];
    for (const [mx, my, mz, mw, md] of mistSpecs) {
      const mMat = new THREE.MeshBasicMaterial({
        map: mistTex,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const mp = new THREE.Mesh(new THREE.PlaneGeometry(mw, md), mMat);
      mp.rotation.x = -Math.PI * 0.5;
      mp.position.set(mx, my, mz);
      this.worldGroup.add(mp);
      this.mistPlanes.push(mp);
    }

    // 7. Stationary Subterranean Limestone Dust Motes in World-Space Periodic Cells
    const dustCount = 160;
    const dustPos = new Float32Array(dustCount * 3);
    const dustBase = new Float32Array(dustCount * 3);
    const cellX = 24;
    const cellZ = 28;
    for (let i = 0; i < dustCount; i++) {
      const bx = Math.random() * cellX;
      const by = 0.4 + Math.random() * 6.2;
      const bz = Math.random() * cellZ;
      dustBase[i * 3] = bx;
      dustBase[i * 3 + 1] = by;
      dustBase[i * 3 + 2] = bz;
      dustPos[i * 3] = bx - cellX * 0.5;
      dustPos[i * 3 + 1] = by;
      dustPos[i * 3 + 2] = bz - cellZ * 0.5 - 8;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const dustTex = createSoftRadialSpriteTex('rgba(235, 214, 188, 0.72)', 'rgba(182, 152, 122, 0.16)');
    const dustMat = new THREE.PointsMaterial({
      map: dustTex,
      color: 0xdac8b2,
      size: 0.068,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.caveDustPoints = new THREE.Points(dustGeo, dustMat);
    this.caveDustPoints.frustumCulled = false;
    this.caveDustPos = dustPos;
    this.caveDustBase = dustBase;
    this.worldGroup.add(this.caveDustPoints);

    // Glowing floor magma fissures restricted to deep Foundry & Conduit zones (Zones 1-2 stay pitch-black horror dark!)
    for (let fz = -132; fz >= -236; fz -= 32) {
      const fiss = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.08, 0.42), magmaMat);
      fiss.position.set(((fz * 13) % 7) - 3, 0.02, fz);
      fiss.rotation.y = ((fz % 5) - 2) * 0.25;
      this.worldGroup.add(fiss);
    }

    // Tactical cover boulders & crates across all 4 zones (collidable!)
    const coverList: [number, number, number, number, number, boolean][] = [
      // Zone 1 Crash Rim rocks
      [-4.2, -14, 2.8, 1.35, 1.8, false],
      [4.5, -22, 3.0, 1.5, 2.0, false],
      [-2.5, -34, 3.2, 1.3, 1.6, false],
      [5.0, -41, 2.6, 1.4, 1.8, false],
      // Zone 2 Catacomb rock pillars & chitin mounds
      [-3.8, -64, 2.2, 2.4, 2.2, false],
      [3.8, -76, 2.2, 2.4, 2.2, false],
      [-3.4, -92, 2.4, 1.4, 1.8, false],
      [3.2, -106, 2.6, 1.5, 2.0, false],
      // Zone 3 Foundry Bridge industrial cover crates
      [-2.8, -138, 1.9, 1.15, 1.4, true],
      [2.6, -150, 1.9, 1.15, 1.4, true],
      [-2.5, -162, 2.1, 1.25, 1.5, true],
      [2.8, -174, 1.9, 1.15, 1.4, true],
      // Zone 4 Conduit Chamber cover barriers
      [-7.2, -203, 3.2, 1.35, 1.6, true],
      [7.2, -203, 3.2, 1.35, 1.6, true],
      [0, -214, 3.4, 1.35, 1.6, true],
      [-7.8, -225, 3.0, 1.4, 1.6, true],
      [7.8, -225, 3.0, 1.4, 1.6, true],
    ];
    for (const [cx, cz, cw, ch, cd, isSteel] of coverList) {
      addBox(cx, ch * 0.5, cz, cw, ch, cd, isSteel ? steelMat : rockMat, true, true);
    }

    // Subtle navigation flares in Foundry & Conduit Chamber (keep Zones 1-2 oppressive horror-dark)
    for (const [fx, fz] of [
      [-5.5, -52],
      [-5.5, -122],
      [-4.2, -142],
      [4.2, -168],
      [-4.2, -184],
      [-10.5, -198],
      [10.5, -198],
    ]) {
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.10, 0.45, 6), flareMat);
      stick.position.set(fx, 0.22, fz);
      this.worldGroup.add(stick);
    }

    // Glowing emerald Geonosian egg sacs in Zone 2 Catacombs
    const eggGeo = new THREE.SphereGeometry(0.62, 10, 8);
    for (let i = 0; i < 16; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const ez = -56 - i * 4.1;
      const egg = new THREE.Mesh(eggGeo, eggMat);
      egg.scale.set(0.85, 1.35, 0.85);
      egg.position.set(side * (6.8 + (i % 3) * 0.4), 0.72 + (i % 3) * 0.65, ez);
      this.worldGroup.add(egg);
      this.eggSacs.push(egg);
    }

    // ---- Downed Wingman LAAT/i Wreckage outside the Catacomb Mouth (`rc_laat_crash.glb`) ----
    this.laatCrashPos.set(13.5, -0.6, 29.0);
    const laatClone = cloneEntry(rcAssetCache.rc_laat_crash);
    if (laatClone) {
      this.laatMesh = laatClone;
    } else {
      const fb = new THREE.Group();
      const hull = new THREE.Mesh(new THREE.BoxGeometry(4.5, 3.2, 12), steelMat);
      hull.position.y = 1.6;
      fb.add(hull);
      this.laatMesh = fb;
    }
    this.laatMesh.position.copy(this.laatCrashPos);
    this.laatMesh.rotation.set(0.18, -0.52, -0.28);
    this.laatMesh.visible = this.phase !== 'intro';
    this.worldGroup.add(this.laatMesh);

    // ---- Geonosis Sandstorm Canyon & First-Person LAAT/i Drop-In Intro Setpiece ----
    this.buildIntroCanyonAndShips(rockMat, darkRockMat, steelMat);

    // ---- Breachable Separatist Blast Door (Zone 3 -> Zone 4 at z = -188) ----
    this.blastDoorGroup = new THREE.Group();
    this.blastDoorGroup.position.set(0, 0, -188);
    const doorMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x39434f, roughness: 0.45, metalness: 0.8 }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );
    this.blastDoorLeft = new THREE.Mesh(new THREE.BoxGeometry(3.55, 6.0, 0.85), doorMat);
    this.blastDoorLeft.position.set(-1.78, 3.0, 0);
    this.blastDoorRight = new THREE.Mesh(new THREE.BoxGeometry(3.55, 6.0, 0.85), doorMat);
    this.blastDoorRight.position.set(1.78, 3.0, 0);
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xff6230 });
    const doorStripe = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.22, 0.92), stripeMat);
    doorStripe.position.set(0, 3.1, 0);
    this.blastDoorBeacon = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.45, 0),
      new THREE.MeshBasicMaterial({ color: 0x56f0ff, wireframe: true }),
    );
    this.blastDoorBeacon.position.set(0, 1.75, 0.9);
    this.blastDoorGroup.add(this.blastDoorLeft, this.blastDoorRight, doorStripe, this.blastDoorBeacon);
    this.worldGroup.add(this.blastDoorGroup);

    // ---- 3 Separatist Core Conduits in Zone 4 ----
    const conduitPositions = [
      new THREE.Vector3(-11.5, 0, -214),
      new THREE.Vector3(11.5, 0, -214),
      new THREE.Vector3(0, 0, -234),
    ];
    conduitPositions.forEach((cPos, idx) => {
      const grp = new THREE.Group();
      grp.position.copy(cPos);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.4, 1.0, 8), steelMat);
      base.position.y = 0.5;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.0, 0.9, 8), steelMat);
      cap.position.y = 6.2;
      const coreMat = new THREE.MeshStandardMaterial({
        color: 0xff5a22,
        emissive: 0xff4410,
        emissiveIntensity: 2.0,
        roughness: 0.25,
      });
      const core = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 5.2, 12), coreMat);
      core.position.y = 3.35;
      grp.add(base, cap, core);
      for (let p = 0; p < 4; p++) {
        const ang = (p / 4) * Math.PI * 2 + Math.PI * 0.25;
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.32, 5.6, 0.32), hazardMat);
        strut.position.set(Math.cos(ang) * 1.75, 3.35, Math.sin(ang) * 1.75);
        grp.add(strut);
      }
      this.worldGroup.add(grp);
      this.coverBoxes.push({
        minX: cPos.x - 2.1,
        maxX: cPos.x + 2.1,
        minZ: cPos.z - 2.1,
        maxZ: cPos.z + 2.1,
        topY: 6.5,
      });
      this.conduits.push({
        id: idx,
        pos: cPos.clone(),
        group: grp,
        coreMesh: core,
        hp: 260,
        maxHp: 260,
        alive: true,
      });
    });

    // ---- Republic Ammo & Bacta Supply Crates ----
    for (const cp of [
      new THREE.Vector3(-6.2, 0, -6.5),
      new THREE.Vector3(-5.8, 0, -118),
      new THREE.Vector3(0, 0, -196),
    ]) {
      const cg = new THREE.Group();
      cg.position.copy(cp);
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.85, 0.9), steelMat);
      box.position.y = 0.42;
      const glow = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.12, 0.55), this.matCyanBolt);
      glow.position.y = 0.88;
      cg.add(box, glow);
      this.worldGroup.add(cg);
      this.ammoCrates.push({ pos: cp.clone(), mesh: cg, cooldown: 0 });
    }

    // ---- Abyssal Geonosian Hive Queen Silhouette + Swarm Eyes (Cliffhanger Finale) ----
    this.buildHiveQueenSetpiece();

    // ---- Spawn Delta Squad (Sev, Fixer, Scorch) ----
    this.spawnDeltaSquad();

    // ---- Spawn Threshold Droids cleared by LAAT/i Composite Beams during Intro ----
    if (this.phase === 'intro') {
      this.spawnEnemy('b1', 0, new THREE.Vector3(-3.4, 0, -14.5), true);
      this.spawnEnemy('b1', 0, new THREE.Vector3(3.6, 0, -17.5), true);
      this.spawnEnemy('b2', 0, new THREE.Vector3(0.4, 0, -21.0), true);
    }

    // ---- Spawn Zone 1 B1 Scout Squad & Zone 2 Initial Geonosian + Lurking B2 Ambushers ----
    this.spawnEnemy('b1', 0, new THREE.Vector3(-5.5, 0, -28));
    this.spawnEnemy('b1', 0, new THREE.Vector3(4.5, 0, -32));
    this.spawnEnemy('b1', 0, new THREE.Vector3(0.5, 0, -37));
    this.spawnEnemy('b1', 0, new THREE.Vector3(-4.0, 0, -44));
    this.spawnEnemy('b1', 0, new THREE.Vector3(4.8, 0, -46));

    // Zone 2 first Geonosian Zombie wave + dark lurking B2 ambush inside pitch-black catacombs
    this.spawnEnemy('geonosian', 1, new THREE.Vector3(-5.5, 0, -66));
    this.spawnEnemy('geonosian', 1, new THREE.Vector3(5.2, 0, -72));
    this.spawnEnemy('geonosian', 1, new THREE.Vector3(-4.2, 0, -84));
    this.spawnEnemy('geonosian', 1, new THREE.Vector3(4.8, 0, -90));
    this.spawnEnemy('b2', 1, new THREE.Vector3(0.0, 0, -108));
  }

  private cloneFlyingLaat(steelMat: THREE.Material): THREE.Group {
    const root = new THREE.Group();
    const cached = cloneEntry(rcAssetCache.laat_fly);
    if (cached) {
      // laat.glb faces +Z; rotate PI around Y so local -Z faces forward toward the cave mouth!
      cached.rotation.y = Math.PI;
      root.add(cached);
      return root;
    }
    const fotg = cloneFotgModel('laat');
    if (fotg) {
      fotg.rotation.y = Math.PI;
      root.add(fotg);
      return root;
    }
    // Lightweight geometric LAAT/i silhouette fallback if GLB is still streaming
    const hull = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.4, 14.0), steelMat);
    hull.position.y = 2.0;
    const wingL = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.35, 3.6), steelMat);
    wingL.position.set(-5.2, 3.1, -0.5);
    wingL.rotation.z = -0.22;
    const wingR = wingL.clone();
    wingR.position.x = 5.2;
    wingR.rotation.z = 0.22;
    root.add(hull, wingL, wingR);
    return root;
  }

  /**
   * Build the Geonosis Sandstorm Canyon (z = +16..+205), Player's LAAT/i + First-Person Open Troop Bay,
   * 2 Wingman LAAT/i gunships, AA flak starburst/ring pool, canyon laser bolts, and composite beam turrets.
   * ZERO dynamic lights added!
   */
  private buildIntroCanyonAndShips(
    rockMat: THREE.Material,
    darkRockMat: THREE.Material,
    steelMat: THREE.Material,
  ): void {
    const canyonMat = createGeonosisRockMaterial(0x964c26, 0x4c2110, 0.72, 0.12);

    // Persistent Geonosis desert canyon outside the Stalgasin Catacomb Mouth (extended for 13s low canyon run!)
    const canyonFloor = new THREE.Mesh(new THREE.BoxGeometry(148, 2.0, 290), canyonMat);
    canyonFloor.position.set(8, -1.6, 158);
    this.worldGroup.add(canyonFloor);

    const mesaL = new THREE.Mesh(new THREE.BoxGeometry(20, 56, 292), canyonMat);
    mesaL.position.set(-44, 24, 158);
    const mesaR = mesaL.clone();
    mesaR.position.x = 68;
    this.worldGroup.add(mesaL, mesaR);

    // Canyon mesa crags & towering desert stone arches for dramatic low-altitude flight parallax
    const spireGeo = new THREE.DodecahedronGeometry(4.8, 0);
    const spireInst = new THREE.InstancedMesh(spireGeo, canyonMat, 36);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 36; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const sz = 24 + Math.floor(i / 2) * 14.5;
      const wallOff = side < 0 ? -27 - (i % 3) * 3.5 : 46 + (i % 3) * 4.2;
      dummy.position.set(wallOff, 4.5 + (i % 4) * 3.4, sz);
      dummy.rotation.set(i * 0.5, i * 0.9, i * 0.3);
      dummy.scale.set(1.15 + (i % 3) * 0.38, 1.9 + (i % 4) * 0.6, 1.3 + (i % 2) * 0.45);
      dummy.updateMatrix();
      spireInst.setMatrixAt(i, dummy.matrix);
    }
    spireInst.instanceMatrix.needsUpdate = true;
    this.worldGroup.add(spireInst);

    for (const archZ of [54, 114, 178, 236]) {
      const arch = new THREE.Mesh(new THREE.TorusGeometry(36, 4.0, 7, 16, Math.PI), rockMat);
      arch.position.set(10, 8.5, archZ);
      this.worldGroup.add(arch);
    }

    // Dedicated intro aircraft & FX container (cleanly hidden on finishIntro / skip)
    this.introGroup = new THREE.Group();
    this.introGroup.visible = this.phase === 'intro';
    this.worldGroup.add(this.introGroup);

    // Canyon-floor battle silhouettes below the open bay (AT-TE walkers vs CIS Spider Droids, zero extra lights!)
    const hullGrey = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x5c5854, roughness: 0.78, metalness: 0.25 }),
      'imperialSteel',
      { repeatX: 2, repeatY: 2 },
    );
    const cisDark = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x3a2c24, roughness: 0.68, metalness: 0.42 }),
      'cisMetal',
    );
    const repMaroon = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x7c2220, roughness: 0.62, metalness: 0.22 }),
      'republicArmor',
    );
    for (const [ax, az, ry] of [
      [18, 212, 0.35],
      [26, 146, 0.22],
      [16, 86, 0.45],
    ]) {
      const atte = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.8, 9.2), hullGrey);
      body.position.y = 3.2;
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.7, 5.2), repMaroon);
      stripe.position.y = 3.6;
      const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 4.2, 6).rotateX(Math.PI * 0.5), steelMat);
      cannon.position.set(0, 5.0, -1.8);
      atte.add(body, stripe, cannon);
      for (let lx = -1; lx <= 1; lx += 2) {
        for (const lz of [-3.0, 0, 3.0]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.75, 2.8, 0.9), hullGrey);
          leg.position.set(lx * 2.5, 1.4, lz);
          atte.add(leg);
        }
      }
      atte.position.set(ax, -0.5, az);
      atte.rotation.y = ry;
      this.introGroup.add(atte);
    }
    for (const [sx, sz] of [
      [42, 198],
      [48, 168],
      [38, 128],
      [44, 98],
      [34, 62],
    ]) {
      const spider = new THREE.Group();
      const dome = new THREE.Mesh(new THREE.SphereGeometry(1.75, 8, 6), cisDark);
      dome.position.y = 4.6;
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.16, 2.4, 6).rotateX(Math.PI * 0.5), steelMat);
      dish.position.set(0, 4.9, -1.6);
      spider.add(dome, dish);
      for (let k = 0; k < 4; k++) {
        const ang = (k / 4) * Math.PI * 2 + 0.4;
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 5.4, 5), cisDark);
        leg.position.set(Math.cos(ang) * 2.0, 2.3, Math.sin(ang) * 2.0);
        leg.rotation.set(Math.sin(ang) * 0.42, 0, -Math.cos(ang) * 0.42);
        spider.add(leg);
      }
      spider.position.set(sx, -0.5, sz);
      this.introGroup.add(spider);
    }

    // Swirling Geonosis sandstorm dust sheets in the canyon
    const sandTex = createSoftRadialSpriteTex('rgba(218, 126, 62, 0.42)', 'rgba(138, 66, 30, 0.16)');
    for (let i = 0; i < 14; i++) {
      const sm = new THREE.MeshBasicMaterial({
        map: sandTex,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const sheet = new THREE.Mesh(new THREE.PlaneGeometry(66, 26), sm);
      sheet.position.set(((i % 3) - 1) * 14 + 10, 7.5 + (i % 2) * 3.4, 24 + i * 18.5);
      this.introGroup.add(sheet);
      this.introDustSheets.push(sheet);
    }

    // Swirling sandstorm grit particle cloud sweeping past the open LAAT/i bay
    const sCount = 240;
    const sPos = new Float32Array(sCount * 3);
    const sBase = new Float32Array(sCount * 3);
    for (let i = 0; i < sCount; i++) {
      const ox = (Math.random() - 0.5) * 44 + 8;
      const oy = (Math.random() - 0.35) * 16;
      const oz = (Math.random() - 0.5) * 52;
      sBase[i * 3] = ox;
      sBase[i * 3 + 1] = oy;
      sBase[i * 3 + 2] = oz;
      sPos[i * 3] = ox;
      sPos[i * 3 + 1] = oy;
      sPos[i * 3 + 2] = oz;
    }
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
    const sMat = new THREE.PointsMaterial({
      map: sandTex,
      color: 0xe69854,
      size: 0.58,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this.introSandPoints = new THREE.Points(sGeo, sMat);
    this.introSandPoints.frustumCulled = false;
    this.introSandPos = sPos;
    this.introSandBase = sBase;
    this.introGroup.add(this.introSandPoints);

    // ---- 1. Exterior `laat.glb` (HIDDEN during Phase A so closed hull NEVER blocks camera; shown in Phase B & C!) ----
    this.introPlayerLaat = this.cloneFlyingLaat(steelMat);
    this.introPlayerLaat.position.set(0, 12.5, 255);
    this.introPlayerLaat.visible = false;
    this.introGroup.add(this.introPlayerLaat);

    // ---- 2. True Open-Door LAAT/i Troop Bay + Exterior Wing/Engine/Bubble-Turret Rig (Phase A 0..13s) ----
    this.introOpenBayShip = new THREE.Group();
    this.introOpenBayShip.position.set(0, 14.5, 255);
    this.introGroup.add(this.introOpenBayShip);

    this.introBayRig = new THREE.Group();
    const baySteel = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x252b34, roughness: 0.52, metalness: 0.74 }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );
    const bayWhite = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0xd4d0c6, roughness: 0.48, metalness: 0.24 }),
      'republicArmor',
      { repeatX: 2, repeatY: 2 },
    );
    const bayCrimson = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x86221e, roughness: 0.50, metalness: 0.28 }),
      'republicArmor',
    );
    const railMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x728090, roughness: 0.34, metalness: 0.84 }),
      'imperialSteel',
    );
    const bayRedStrip = new THREE.MeshBasicMaterial({ color: 0xff4624 });
    const bubbleGlass = new THREE.MeshStandardMaterial({
      color: 0x3a6478,
      roughness: 0.18,
      metalness: 0.55,
      transparent: true,
      opacity: 0.55,
    });

    // Armored troop bay floor deck, overhead canopy ceiling, forward cockpit partition & rear engine bulkhead
    const bayFloor = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.18, 6.2), baySteel);
    bayFloor.position.set(0, -0.09, -0.3);
    const bayRoof = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.22, 6.0), baySteel);
    bayRoof.position.set(0, 2.52, -0.3);
    const roofCap = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.28, 6.2), bayWhite);
    roofCap.position.set(0, 2.74, -0.3);
    const fwdBulkhead = new THREE.Mesh(new THREE.BoxGeometry(3.1, 2.5, 0.32), baySteel);
    fwdBulkhead.position.set(0, 1.25, -3.18);
    const aftBulkhead = new THREE.Mesh(new THREE.BoxGeometry(3.1, 2.5, 0.32), baySteel);
    aftBulkhead.position.set(0, 1.25, 2.55);
    const roofGlowA = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.04, 0.09), bayRedStrip);
    roofGlowA.position.set(0, 2.38, -2.2);
    const roofGlowB = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.04, 0.09), bayRedStrip);
    roofGlowB.position.set(0, 2.38, 1.6);
    this.introBayRig.add(bayFloor, bayRoof, roofCap, fwdBulkhead, aftBulkhead, roofGlowA, roofGlowB);

    // Wide-open port (-X) & starboard (+X) side doorways (slid-back door panels parked cleanly aft at z=+1.9..+2.9!)
    for (const side of [-1, 1] as const) {
      // Slid-back armored side door panel parked aft of the wide opening
      const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.25, 1.15), bayWhite);
      doorPanel.position.set(side * 1.56, 1.18, 2.15);
      const doorTrim = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.42, 1.12), bayCrimson);
      doorTrim.position.set(side * 1.57, 1.48, 2.15);
      // Forward angled nose cheek pillar well ahead of camera sightline
      const fwdCheek = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.35, 0.72), bayWhite);
      fwdCheek.position.set(side * 1.54, 1.18, -2.95);
      const fwdAccent = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.38, 0.70), bayCrimson);
      fwdAccent.position.set(side * 1.55, 1.55, -2.95);
      // Overhead door slide track rail
      const track = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 5.4), railMat);
      track.position.set(side * 1.54, 2.38, -0.3);
      // Swept exterior LAAT/i gunship wing clearly visible overhead through the open doorway!
      const wing = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.24, 3.2), bayWhite);
      wing.position.set(side * 4.4, 2.15, -0.4);
      wing.rotation.z = -side * 0.24;
      const wingStripe = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.26, 0.75), bayCrimson);
      wingStripe.position.set(side * 4.4, 2.16, -0.4);
      wingStripe.rotation.z = -side * 0.24;
      // Wingtip spherical composite-beam bubble turret!
      const bubble = new THREE.Mesh(new THREE.SphereGeometry(0.62, 12, 10), bubbleGlass);
      bubble.position.set(side * 6.9, 1.22, -0.8);
      const turretRing = new THREE.Mesh(new THREE.TorusGeometry(0.60, 0.08, 6, 14), baySteel);
      turretRing.position.copy(bubble.position);
      turretRing.rotation.y = Math.PI * 0.5;
      // Dorsal twin rocket launcher pod above roof
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 3.4, 10).rotateX(Math.PI * 0.5), baySteel);
      pod.position.set(side * 1.15, 3.18, -0.4);
      this.introBayRig.add(doorPanel, doorTrim, fwdCheek, fwdAccent, track, wing, wingStripe, bubble, turretRing, pod);
    }

    this.introTurretAnchorR.position.set(7.2, 1.15, -1.1);
    this.introTurretAnchorL.position.set(-7.2, 1.15, -1.1);
    this.introBayRig.add(this.introTurretAnchorR, this.introTurretAnchorL);

    // Overhead horizontal grab rails + forward/aft doorway stanchion poles (leaving central doorway WIDE OPEN!)
    const railGeo = new THREE.CylinderGeometry(0.032, 0.032, 2.46, 8);
    for (const [rx, rz] of [
      [-1.36, -2.55],
      [1.36, -2.55],
      [-1.36, 1.52],
      [1.36, 1.52],
    ]) {
      const rail = new THREE.Mesh(railGeo, railMat);
      rail.position.set(rx, 1.24, rz);
      this.introBayRig.add(rail);
    }
    const topBarGeo = new THREE.CylinderGeometry(0.026, 0.026, 4.6, 8).rotateX(Math.PI * 0.5);
    for (const bx of [-0.68, 0.68]) {
      const topBar = new THREE.Mesh(topBarGeo, railMat);
      topBar.position.set(bx, 2.18, -0.45);
      this.introBayRig.add(topBar);
    }

    // Animated bracing Delta Squad inside the open troop bay (Sev, Fixer, Scorch gripping overhead rails!)
    const braceSpecs: { asset: RcAssetKey; x: number; z: number; ry: number }[] = [
      { asset: 'delta_sev', x: -0.78, z: -1.65, ry: 0.85 },
      { asset: 'delta_fixxer', x: 0.86, z: -1.95, ry: 0.42 },
      { asset: 'delta_scorch', x: 0.72, z: 1.28, ry: 2.05 },
    ];
    const braceVisorMat = new THREE.MeshBasicMaterial({ color: 0x58eeff });
    for (let bi = 0; bi < braceSpecs.length; bi++) {
      const bs = braceSpecs[bi];
      const holder = new THREE.Group();
      const entry = rcAssetCache[bs.asset];
      let rig: AutoRigController | null = null;
      let rifle: THREE.Object3D | null = null;
      if (entry?.autoRig) {
        rig = new AutoRigController(entry.autoRig, bi * 1.6);
        holder.add(rig.root);
      } else {
        const mdl = cloneEntry(entry);
        if (mdl) {
          holder.add(mdl);
        } else {
          const body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.55, 0.38), railMat);
          body.position.y = 0.9;
          holder.add(body);
          const vis = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.045, 0.05), braceVisorMat);
          vis.position.set(0, 1.66, 0.17);
          holder.add(vis);
        }
      }
      const dcClone = cloneEntry(rcAssetCache.dc17m);
      if (dcClone) {
        dcClone.scale.setScalar(1.02);
        holder.add(dcClone);
        rifle = dcClone;
      }
      holder.position.set(bs.x, 0.04, bs.z);
      holder.rotation.y = bs.ry;
      this.introBayRig.add(holder);
      this.introSquadBracers.push({ holder, rig, rifle });
    }
    this.introOpenBayShip.add(this.introBayRig);

    // Twin Green Composite Beam Turrets for Phase C covering fire + Phase A bubble-turret return fire
    const makeCompositeBeam = (): THREE.Group => {
      const bg = new THREE.Group();
      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xeaffea,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const haloMat = new THREE.MeshBasicMaterial({
        color: 0x2cff58,
        transparent: true,
        opacity: 0.58,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const core = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 1.0, 8).rotateX(Math.PI * 0.5), coreMat);
      core.position.z = 0.5;
      const halo = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.48, 1.0, 10).rotateX(Math.PI * 0.5), haloMat);
      halo.position.z = 0.5;
      bg.add(halo, core);
      bg.visible = false;
      return bg;
    };
    this.introBeamL = makeCompositeBeam();
    this.introBeamR = makeCompositeBeam();
    this.introTurretBeam = makeCompositeBeam();
    this.introGroup.add(this.introBeamL, this.introBeamR, this.introTurretBeam);

    // ---- 2 Formation Wingman LAAT/i Gunships framed right outside the open starboard side doorway! ----
    const fireTex = createSoftRadialSpriteTex('rgba(255, 210, 88, 0.92)', 'rgba(255, 76, 18, 0.45)');
    const wingSpecs: { side: -1 | 1; offset: THREE.Vector3; hitTime: number; crashTime: number; crashPos: THREE.Vector3 }[] = [
      {
        side: 1,
        offset: new THREE.Vector3(21.5, 2.2, -16.0),
        hitTime: 4.2,
        crashTime: 7.2,
        crashPos: new THREE.Vector3(28.0, -0.4, 118.0),
      },
      {
        side: 1,
        offset: new THREE.Vector3(34.0, 5.4, -30.0),
        hitTime: 8.4,
        crashTime: 11.4,
        crashPos: new THREE.Vector3(16.5, -0.4, 31.0),
      },
    ];
    for (const ws of wingSpecs) {
      const wg = this.cloneFlyingLaat(steelMat);
      const fireRibbon = new THREE.Mesh(
        new THREE.ConeGeometry(1.5, 9.2, 8, 1, true).rotateX(Math.PI * 0.5),
        new THREE.MeshBasicMaterial({
          color: 0xff6e18,
          transparent: true,
          opacity: 0.84,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      fireRibbon.position.set(ws.side * 1.4, 2.2, 5.4);
      fireRibbon.visible = false;
      wg.add(fireRibbon);

      const shockRing = new THREE.Mesh(
        new THREE.RingGeometry(0.8, 3.0, 24),
        new THREE.MeshBasicMaterial({
          map: fireTex,
          color: 0xffa43c,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      shockRing.rotation.x = -Math.PI * 0.5;
      shockRing.visible = false;
      this.introGroup.add(shockRing);

      wg.position.set(ws.offset.x, 14.5 + ws.offset.y, 255 + ws.offset.z);
      this.introGroup.add(wg);
      this.introWingmen.push({
        group: wg,
        fireRibbon,
        shockRing,
        side: ws.side,
        state: 'flying',
        hitTime: ws.hitTime,
        crashTime: ws.crashTime,
        baseOffset: ws.offset.clone(),
        pos: wg.position.clone(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        spinVel: new THREE.Vector3(),
        crashPos: ws.crashPos.clone(),
        smokeAcc: 0,
      });
    }

    // ---- AA Flak Starburst & Expanding Dust Ring Pool (Zero Extra Lights!) ----
    const flakCoreGeo = new THREE.IcosahedronGeometry(1.55, 0);
    const flakRingGeo = new THREE.RingGeometry(1.2, 2.6, 16);
    for (let i = 0; i < 10; i++) {
      const fg = new THREE.Group();
      const core = new THREE.Mesh(
        flakCoreGeo,
        new THREE.MeshBasicMaterial({
          color: 0xffb848,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      const ring = new THREE.Mesh(
        flakRingGeo,
        new THREE.MeshBasicMaterial({
          color: 0x3a241a,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      fg.add(core, ring);
      fg.visible = false;
      this.introGroup.add(fg);
      this.introFlakBursts.push({ group: fg, core, ring, active: false, age: 0, maxAge: 0.85 });
    }

    // ---- Canyon Skirmish & AA Laser Bolt Pool (Republic Blue/Green vs CIS Red) ----
    const canyonBoltGeo = new THREE.CylinderGeometry(0.11, 0.11, 5.8, 6).rotateX(Math.PI * 0.5);
    for (let i = 0; i < 24; i++) {
      const boltCol = i % 3 === 0 ? 0x48ff6a : i % 3 === 1 ? 0xff3c28 : 0x52dcff;
      const bm = new THREE.Mesh(
        canyonBoltGeo,
        new THREE.MeshBasicMaterial({ color: boltCol }),
      );
      bm.visible = false;
      this.introGroup.add(bm);
      this.introBolts.push({
        mesh: bm,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        active: false,
      });
    }
  }

  private buildHiveQueenSetpiece(): void {
    this.queenGroup = new THREE.Group();
    this.queenGroup.position.set(0, -12, -258);
    this.queenGroup.visible = false;

    const chitinMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x1a0b08,
        roughness: 0.48,
        metalness: 0.35,
      }),
      'darkBasalt',
    );
    const wingMat = new THREE.MeshStandardMaterial({
      color: 0x4a1e14,
      emissive: 0x521006,
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
    });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffd23a });
    const swarmEyeMat = new THREE.MeshBasicMaterial({ color: 0xff4628 });

    // Towering segmented insectoid thorax, abdomen & crown crest
    const abdomen = new THREE.Mesh(new THREE.SphereGeometry(4.2, 12, 10), chitinMat);
    abdomen.scale.set(1.0, 1.35, 1.4);
    abdomen.position.set(0, 4.5, -3.5);
    const thorax = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.0, 7.2, 10), chitinMat);
    thorax.position.set(0, 9.2, -0.5);
    thorax.rotation.x = 0.22;
    const head = new THREE.Mesh(new THREE.ConeGeometry(2.1, 4.2, 7), chitinMat);
    head.position.set(0, 13.8, 1.2);
    head.rotation.x = Math.PI * 0.72;
    // Crown horns
    for (const s of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.45, 3.4, 6), chitinMat);
      horn.position.set(s * 1.45, 15.6, 0.2);
      horn.rotation.z = -s * 0.42;
      this.queenGroup.add(horn);

      // Towering mantis scythe forelimbs
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.85, 6.2, 0.85), chitinMat);
      arm.position.set(s * 3.6, 10.6, 1.8);
      arm.rotation.set(-0.5, 0, -s * 0.35);
      this.queenGroup.add(arm);

      const claw = new THREE.Mesh(new THREE.ConeGeometry(0.55, 5.2, 6), chitinMat);
      claw.position.set(s * 4.8, 11.4, 4.5);
      claw.rotation.set(Math.PI * 0.62, 0, s * 0.22);
      this.queenGroup.add(claw);

      // Massive translucent ribbed wings
      const wing = new THREE.Mesh(new THREE.PlaneGeometry(11.5, 5.2), wingMat);
      wing.position.set(s * 7.2, 12.2, -2.5);
      wing.rotation.set(0.15, -s * 0.32, s * 0.28);
      this.queenGroup.add(wing);

      // Glowing Queen eyes
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 6), eyeMat);
      eye.position.set(s * 0.78, 13.9, 2.35);
      this.queenGroup.add(eye);
      this.queenEyes.push(eye);
    }

    this.queenGroup.add(abdomen, thorax, head);
    this.worldGroup.add(this.queenGroup);

    // 24 pairs of awakening glowing swarm eyes high in the dark cavern shadows
    const sEyeGeo = new THREE.SphereGeometry(0.16, 6, 4);
    for (let i = 0; i < 24; i++) {
      const sx = ((i % 8) - 3.5) * 4.8 + Math.sin(i * 3.1) * 1.2;
      const sy = 6.5 + Math.floor(i / 8) * 4.4 + (i % 3) * 0.9;
      const sz = -246 - (i % 5) * 3.2;
      for (const side of [-0.28, 0.28]) {
        const se = new THREE.Mesh(sEyeGeo, swarmEyeMat);
        se.position.set(sx + side, sy, sz);
        se.visible = false;
        this.worldGroup.add(se);
        this.swarmEyes.push(se);
      }
    }
  }

  private spawnDeltaSquad(): void {
    const specs: {
      id: 'sev' | 'fixxer' | 'scorch';
      asset: RcAssetKey;
      callsign: string;
      code: string;
      accent: string;
      accentHex: number;
      startPos: THREE.Vector3;
      offset: THREE.Vector3;
    }[] = [
      {
        id: 'sev',
        asset: 'delta_sev',
        callsign: 'SEV',
        code: '07',
        accent: '#ff5248',
        accentHex: 0xff4638,
        startPos: new THREE.Vector3(-4.2, 0, -12.3),
        offset: new THREE.Vector3(-3.8, 0, -2.5),
      },
      {
        id: 'fixxer',
        asset: 'delta_fixxer',
        callsign: 'FIXER',
        code: '40',
        accent: '#58e884',
        accentHex: 0x4ae078,
        startPos: new THREE.Vector3(4.5, 0, -9.5),
        offset: new THREE.Vector3(3.8, 0, -2.2),
      },
      {
        id: 'scorch',
        asset: 'delta_scorch',
        callsign: 'SCORCH',
        code: '62',
        accent: '#ffbe48',
        accentHex: 0xffb838,
        startPos: new THREE.Vector3(-5.8, 0, -6.5),
        offset: new THREE.Vector3(-3.2, 0, 2.2),
      },
    ];

    const visorGlowMat = new THREE.MeshBasicMaterial({ color: 0x52eeff });
    const gunMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x1e242c, roughness: 0.45, metalness: 0.78 }),
      'imperialDarkSteel',
    );
    const lampLensMat = new THREE.MeshBasicMaterial({ color: 0xfff5e4 });
    const lampHaloTex = createSoftRadialSpriteTex('rgba(255, 248, 234, 0.85)', 'rgba(255, 232, 198, 0.18)');

    specs.forEach((sp, spIdx) => {
      const grp = new THREE.Group();
      const entry = rcAssetCache[sp.asset];
      let rig: AutoRigController | null = null;
      let hasVisualModel = false;
      if (entry?.autoRig) {
        rig = new AutoRigController(entry.autoRig, spIdx * 1.9);
        grp.add(rig.root);
        hasVisualModel = true;
      } else {
        const mdl = cloneEntry(entry);
        if (mdl) {
          grp.add(mdl);
          hasVisualModel = true;
        } else {
          const torso = new THREE.Mesh(
            new THREE.BoxGeometry(0.62, 1.55, 0.38),
            applyPbrSurface(
              new THREE.MeshStandardMaterial({ color: 0xbac4ce, roughness: 0.45, metalness: 0.45 }),
              'republicArmor',
            ),
          );
          torso.position.y = 0.92;
          grp.add(torso);
        }
      }

      // Real DC-17m rifle prop tracked to animated hands (only attach procedural visor bar if GLB missing)
      let rifleProp: THREE.Object3D;
      const dcClone = cloneEntry(rcAssetCache.dc17m);
      if (dcClone) {
        dcClone.scale.setScalar(1.05);
        dcClone.position.set(0.24, 1.18, 0.34);
        rifleProp = dcClone;
      } else {
        const rifle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.11, 0.62), gunMat);
        rifle.position.set(0.24, 1.18, 0.34);
        rifleProp = rifle;
      }
      grp.add(rifleProp);

      if (!hasVisualModel) {
        const visorFallback = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.045, 0.05), visorGlowMat);
        visorFallback.position.set(0, 1.66, 0.17);
        grp.add(visorFallback);
      }

      // Helmet-mounted tactical headlamp mounted onto animated head bone
      const beamPivot = new THREE.Group();
      const lampLens = new THREE.Mesh(new THREE.SphereGeometry(0.015, 8, 6), lampLensMat);
      const lampSprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: lampHaloTex,
          color: 0xfff4e2,
          transparent: true,
          opacity: 0.32,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      lampSprite.scale.set(0.085, 0.085, 1);
      lampSprite.position.set(0, 0, 0.02);
      const beamMesh = createVolumetricBeamMesh(11.5, 0.022, 1.25, 1, 0xeee6d8, 0.08, 0);
      beamMesh.position.set(0, 0, 0.02);
      beamPivot.add(lampLens, lampSprite, beamMesh);

      if (rig?.head) {
        beamPivot.position.set(0.105, 0.045, 0.09);
        rig.head.add(beamPivot);
      } else {
        beamPivot.position.set(0.105, 1.69, 0.09);
        grp.add(beamPivot);
      }

      // DBNO pulsing revive beacon (hidden unless downed)
      const beacon = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.28, 0),
        new THREE.MeshBasicMaterial({ color: 0xffb838 }),
      );
      beacon.position.set(0, 1.65, 0);
      beacon.visible = false;
      grp.add(beacon);

      grp.position.copy(sp.startPos);
      grp.rotation.y = Math.PI;
      grp.visible = this.phase !== 'intro';
      this.worldGroup.add(grp);

      this.squad.push({
        id: sp.id,
        callsign: sp.callsign,
        code: sp.code,
        accent: sp.accent,
        accentHex: sp.accentHex,
        mesh: grp,
        rig,
        rifleProp,
        beaconMesh: beacon,
        beamPivot,
        beamMesh,
        beamLampSprite: lampSprite,
        beamYaw: 0,
        beamPitch: 0,
        beamSeed: spIdx * 2.15 + 0.7,
        beamWorldOrigin: sp.startPos.clone().setY(1.66),
        beamWorldDir: new THREE.Vector3(0, 0, -1),
        pos: sp.startPos.clone(),
        yaw: Math.PI,
        hp: 100,
        maxHp: 100,
        down: false,
        revivingBoss: false,
        fireCd: 0.4 + Math.random() * 0.5,
        fireAnimT: 0,
        walkPhase: Math.random() * Math.PI * 2,
        formationOffset: sp.offset.clone(),
        engagingT: 0,
        crouchBlend: 0,
        leanBlend: 0,
        coverIdx: -1,
        coverPos: sp.startPos.clone(),
        coverState: 'bounding',
        coverHoldT: 0,
        peekTimer: 1.4 + spIdx * 0.65,
        peekSide: spIdx === 1 ? -1 : 1,
        preferredSide: spIdx === 1 ? 1 : -1,
        moveSpeed: 0,
      });
    });
  }

  private spawnEnemy(
    kind: 'b1' | 'b2' | 'geonosian',
    zone: number,
    pos: THREE.Vector3,
    isIntroThreshold = false,
  ): void {
    const grp = new THREE.Group();
    const assetKey: RcAssetKey = kind === 'b1' ? 'b1_droid' : kind === 'b2' ? 'b2_droid' : 'geonosian_zombie';
    const entry = rcAssetCache[assetKey];
    let b1Rig: B1DroidRigController | null = null;
    let autoRig: AutoRigController | null = null;
    let blasterProp: THREE.Object3D | null = null;

    if (kind === 'b1' && entry) {
      b1Rig = new B1DroidRigController(entry.scene, Math.random() * 6.28);
      grp.add(b1Rig.group);
    } else if (entry?.autoRig) {
      autoRig = new AutoRigController(entry.autoRig, Math.random() * 6.28);
      grp.add(autoRig.root);
    } else {
      const mdl = cloneEntry(entry);
      if (mdl) {
        grp.add(mdl);
      } else {
        const col = kind === 'b1' ? 0xc2ab84 : kind === 'b2' ? 0x3b4858 : 0x56643a;
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(kind === 'b2' ? 0.85 : 0.52, kind === 'b2' ? 1.9 : 1.75, 0.45),
          applyPbrSurface(
            new THREE.MeshStandardMaterial({ color: col, roughness: 0.55, metalness: 0.45 }),
            kind === 'geonosian' ? 'sandstoneAshlar' : 'cisMetal',
          ),
        );
        body.position.y = kind === 'b2' ? 0.95 : 0.88;
        grp.add(body);
      }
    }

    // Attach normalized E-5 B1 blaster (`b1_blaster.glb`) tracked to animated B1 hands
    if (kind === 'b1') {
      const blaster = cloneEntry(rcAssetCache.b1_blaster);
      if (blaster) {
        blaster.position.set(0.24, 1.05, 0.34);
        grp.add(blaster);
        blasterProp = blaster;
      }
    } else if (kind === 'b2') {
      // Glowing red chest photoreceptor sensor + soft additive glow halo mounted on animated chest bone
      const sensor = new THREE.Mesh(
        new THREE.SphereGeometry(0.068, 8, 6),
        new THREE.MeshBasicMaterial({ color: 0xff3628 }),
      );
      const halo = new THREE.Mesh(
        new THREE.SphereGeometry(0.125, 8, 6),
        new THREE.MeshBasicMaterial({
          color: 0xff2818,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      if (autoRig?.chest) {
        sensor.position.set(-0.15, 0.02, 0.34);
        halo.position.copy(sensor.position);
        autoRig.chest.add(sensor, halo);
      } else {
        sensor.position.set(-0.15, 1.46, 0.34);
        halo.position.copy(sensor.position);
        grp.add(sensor, halo);
      }
    } else {
      // Eerie glowing green eyes mounted on animated Geonosian head bone so they gleam in the dark hive!
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0x7cff52 });
      const eL = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 4), eyeMat);
      const eR = eL.clone();
      if (autoRig?.head) {
        eL.position.set(-0.09, -0.02, 0.22);
        eR.position.set(0.09, -0.02, 0.22);
        autoRig.head.add(eL, eR);
      } else {
        eL.position.set(-0.09, 1.56, 0.22);
        eR.position.set(0.09, 1.56, 0.22);
        grp.add(eL, eR);
      }
    }

    grp.position.copy(pos);
    this.worldGroup.add(grp);

    const maxHp = kind === 'b1' ? 68 : kind === 'b2' ? 235 : 95;
    this.enemies.push({
      id: this.nextEnemyId++,
      kind,
      zone,
      mesh: grp,
      b1Rig,
      autoRig,
      blasterProp,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      yaw: 0,
      hp: maxHp,
      maxHp,
      radius: kind === 'b2' ? 0.65 : 0.48,
      height: kind === 'b2' ? 2.02 : 1.85,
      alive: true,
      fireCd: 0.8 + Math.random() * 1.1,
      aiTimer: Math.random() * 2,
      strafeDir: Math.random() < 0.5 ? -1 : 1,
      hitFlashT: 0,
      lungeCd: 0.4 + Math.random() * 0.8,
      attackAnimT: 0,
      deathT: 0,
      screechCd: 1.5 + Math.random() * 3.0,
      walkPhase: Math.random() * Math.PI * 2,
      fireAnimT: 0,
      lastShotRocket: false,
      isIntroThreshold,
    });
  }

  private fireProjectile(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    speed: number,
    fromPlayer: boolean,
    damage: number,
    opts: { isGrenade?: boolean; isRocket?: boolean; splash?: number; color?: 'cyan' | 'red' | 'orange' | 'green' } = {},
  ): void {
    const isGrenade = !!opts.isGrenade;
    const isRocket = !!opts.isRocket;
    const mat =
      opts.color === 'red'
        ? this.matRedBolt
        : opts.color === 'orange'
          ? this.matOrangeOrb
          : opts.color === 'green'
            ? this.matGreenOrb
            : this.matCyanBolt;
    const mesh = new THREE.Mesh(isGrenade || isRocket ? this.grenadeGeo : this.boltGeo, mat);
    mesh.position.copy(origin);
    if (!isGrenade && !isRocket) {
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    }
    this.worldGroup.add(mesh);
    this.projectiles.push({
      mesh,
      pos: origin.clone(),
      vel: dir.clone().multiplyScalar(speed),
      fromPlayer,
      isGrenade,
      isRocket,
      damage,
      splashRadius: opts.splash ?? 0,
      life: isGrenade ? 2.4 : 1.8,
      active: true,
    });
  }

  // ------------------------------------------------------------------ Corridor Containment & Collision
  private clampToCavern(p: THREE.Vector3, radius: number): void {
    // Prevent passing closed blast door at z = -188
    if (!this.blastDoorOpen && p.z < -186.6 + radius && p.z > -191.5) {
      p.z = -186.6 + radius;
    }
    p.z = THREE.MathUtils.clamp(p.z, -244 + radius, 12.2 - radius);

    // Zone-specific lateral half-width
    let halfW = 10.2;
    if (p.z < -190) halfW = 19.2;
    else if (p.z < -124) halfW = 4.65; // Narrow Foundry Bridge!
    else if (p.z < -52) halfW = 7.6;
    p.x = THREE.MathUtils.clamp(p.x, -halfW + radius, halfW - radius);

    // Push out of cover boxes
    for (let i = 0; i < this.coverBoxes.length; i++) {
      const b = this.coverBoxes[i];
      if (p.y > b.topY - 0.15) continue;
      if (p.x + radius > b.minX && p.x - radius < b.maxX && p.z + radius > b.minZ && p.z - radius < b.maxZ) {
        const dxL = Math.abs((p.x + radius) - b.minX);
        const dxR = Math.abs(b.maxX - (p.x - radius));
        const dzF = Math.abs((p.z + radius) - b.minZ);
        const dzB = Math.abs(b.maxZ - (p.z - radius));
        const m = Math.min(dxL, dxR, dzF, dzB);
        if (m === dxL) p.x = b.minX - radius;
        else if (m === dxR) p.x = b.maxX + radius;
        else if (m === dzF) p.z = b.minZ - radius;
        else p.z = b.maxZ + radius;
      }
    }
  }

  private hitWorldWall(p: THREE.Vector3): boolean {
    if (p.y <= 0.05 || p.y >= 22.0) return true;
    if (p.z > 15.2 || p.z < -246.5) return true;
    if (!this.blastDoorOpen && p.z <= -187.4 && p.z >= -188.6 && Math.abs(p.x) < 4.2 && p.y < 6.4) return true;
    let halfW = 11.2;
    if (p.z < -190) halfW = 20.2;
    else if (p.z < -124) halfW = 15.6;
    else if (p.z < -52) halfW = 8.4;
    if (Math.abs(p.x) > halfW) return true;
    for (let i = 0; i < this.coverBoxes.length; i++) {
      const b = this.coverBoxes[i];
      if (p.x > b.minX && p.x < b.maxX && p.z > b.minZ && p.z < b.maxZ && p.y < b.topY) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ Update Loop
  update(dt: number): void {
    if (!this.active) return;

    if (this.commsT > 0) this.commsT = Math.max(0, this.commsT - dt);
    if (this.hitMarkerT > 0) this.hitMarkerT = Math.max(0, this.hitMarkerT - dt);
    if (this.damageDirT > 0) this.damageDirT = Math.max(0, this.damageDirT - dt);
    if (this.muzzleFlashT > 0) this.muzzleFlashT = Math.max(0, this.muzzleFlashT - dt);
    if (this.shakeT > 0) {
      this.shakeT = Math.max(0, this.shakeT - dt);
      this.shakeMag *= Math.exp(-3.4 * dt);
    } else {
      this.shakeMag = 0;
    }

    // Visor splatter + electric blue wiper sweep lifecycle
    if (this.wiperDelayT > 0) {
      this.wiperDelayT -= dt;
      if (this.wiperDelayT <= 0 && this.splatterAlpha > 0.05) {
        this.wiperT = 0.001;
        this.game.audio.rcShieldSfx('visor_wipe');
      }
    }
    if (this.wiperT > 0) {
      this.wiperT += dt * 1.45;
      this.splatterAlpha = Math.max(0, 1 - this.wiperT * 1.15);
      if (this.wiperT >= 1) {
        this.wiperT = 0;
        this.splatterAlpha = 0;
      }
    }

    // Burning downed wingman LAAT/i crash site continuous fire & smoke FX outside cave mouth
    if (this.laatMesh && this.laatMesh.visible && Math.random() < dt * 10) {
      _v1.copy(this.laatCrashPos).add(new THREE.Vector3((Math.random() - 0.5) * 4, 1.4 + Math.random() * 1.2, (Math.random() - 0.5) * 3));
      this.game.fx.burst(_v1, Math.random() < 0.65 ? 0xff7628 : 0xffd058, 2, 3.2, { life: 0.45, gravity: -2.2 });
      if (Math.random() < 0.35) {
        this.game.fx.smoke(_v1, null, 1, { color: 0x1a1614, life: 1.5, startSize: 1.1, endSize: 3.4, opacity: 0.48 });
      }
    }

    // Subtle pulsing Geonosian egg sacs, amber resin cocoons, heat-vents & drifting mist
    const tNow = this.game.time;
    for (let i = 0; i < this.eggSacs.length; i++) {
      const s = 1 + Math.sin(tNow * 2.4 + i * 0.7) * 0.07;
      this.eggSacs[i].scale.set(0.85 * s, 1.35 * (2 - s), 0.85 * s);
    }
    for (let i = 0; i < this.resinCocoons.length; i++) {
      const p = 1 + Math.sin(tNow * 2.1 + i * 0.9) * 0.065;
      this.resinCocoons[i].scale.set(0.75 * p, 1.28 * (2 - p), 0.85 * p);
    }
    for (let i = 0; i < this.heatVentGlows.length; i++) {
      const m = this.heatVentGlows[i].material as THREE.MeshBasicMaterial;
      m.opacity = 0.62 + 0.32 * Math.sin(tNow * 5.2 + i * 1.3);
      if (this.zoneIndex === 3 && Math.random() < dt * 2.4) {
        const vp = this.heatVentGlows[i].parent?.position;
        if (vp) {
          _v1.set(vp.x + (Math.random() - 0.5) * 2.0, 0.25, vp.z + (Math.random() - 0.5) * 1.4);
          this.game.fx.burst(_v1, 0xff8828, 1, 2.6, { life: 0.75, gravity: -3.2 });
        }
      }
    }
    for (let i = 0; i < this.mistPlanes.length; i++) {
      this.mistPlanes[i].rotation.z = Math.sin(tNow * 0.18 + i) * 0.28;
    }
    if (this.caveDustPoints && this.caveDustPos && this.caveDustBase) {
      const count = this.caveDustBase.length / 3;
      const cellX = 24;
      const cellZ = 28;
      const cx = this.pos.x;
      const cz = this.pos.z - 4;
      for (let i = 0; i < count; i++) {
        const bx = this.caveDustBase[i * 3];
        const by = this.caveDustBase[i * 3 + 1];
        const bz = this.caveDustBase[i * 3 + 2];
        const wx = Math.floor((cx - bx + cellX * 0.5) / cellX) * cellX + bx;
        const wz = Math.floor((cz - bz + cellZ * 0.5) / cellZ) * cellZ + bz;
        this.caveDustPos[i * 3] = wx + Math.sin(tNow * 0.42 + i * 1.3) * 0.16;
        this.caveDustPos[i * 3 + 1] = by + Math.cos(tNow * 0.36 + i * 0.9) * 0.14;
        this.caveDustPos[i * 3 + 2] = wz + Math.sin(tNow * 0.38 + i * 1.7) * 0.16;
      }
      (this.caveDustPoints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      const dMat = this.caveDustPoints.material as THREE.PointsMaterial;
      dMat.opacity = this.flashlightOn ? 0.26 : 0.10;
    }
    for (const c of this.conduits) {
      if (c.alive) {
        const mat = c.coreMesh.material as THREE.MeshStandardMaterial;
        mat.emissiveIntensity = 1.6 + Math.sin(tNow * 6 + c.id) * 0.55;
      }
    }
    if (this.blastDoorBeacon.visible) {
      this.blastDoorBeacon.rotation.y += dt * 2.2;
    }

    if (this.phase === 'intro') {
      this.updateIntro(dt);
      this.updateAmbientLights(dt);
      return;
    }

    if (this.phase === 'finale') {
      this.updateFinale(dt);
      this.updateAmbientLights(dt);
      return;
    }

    if (this.completed || this.failed) {
      this.updateAmbientLights(dt);
      return;
    }

    this.elapsed += dt;
    this.updatePlayer(dt);
    this.updateZoneProgression(dt);
    this.updateSquad(dt);
    this.updateEnemies(dt);
    this.updateProjectiles(dt);
    this.updateAmbientLights(dt);
    this.updateViewmodel(dt);
  }

  // ------------------------------------------------------------------ Cinematic First-Person LAAT/i Sandstorm Drop-In Intro
  private spawnIntroFlak(pos: THREE.Vector3, playAudio = true): void {
    const slot = this.introFlakBursts.find((f) => !f.active) ?? this.introFlakBursts[0];
    if (!slot) return;
    slot.active = true;
    slot.age = 0;
    slot.maxAge = 0.72 + Math.random() * 0.32;
    slot.group.position.copy(pos);
    slot.group.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    slot.group.visible = true;
    slot.core.scale.setScalar(0.5);
    slot.ring.scale.setScalar(0.4);
    this.introFlakFlashPos.copy(pos);
    this.introFlakFlashT = 0.24;
    if (playAudio) {
      this.game.audio.rcFlakBurst(pos);
    }
    this.game.fx.burst(pos, 0xffaa3c, 10, 9.5, { life: 0.42, gravity: 2.5 });
    this.game.fx.smoke(pos, null, 2, { color: 0x241610, life: 1.25, startSize: 2.2, endSize: 6.2, opacity: 0.56 });
  }

  private spawnIntroBolt(origin: THREE.Vector3, target: THREE.Vector3): void {
    const slot = this.introBolts.find((b) => !b.active);
    if (!slot) return;
    const dir = _v1.copy(target).sub(origin).normalize();
    slot.active = true;
    slot.life = 1.2;
    slot.pos.copy(origin);
    slot.vel.copy(dir).multiplyScalar(118);
    slot.mesh.position.copy(origin);
    slot.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    slot.mesh.visible = true;
  }

  private alignCompositeBeam(beam: THREE.Group, start: THREE.Vector3, end: THREE.Vector3): void {
    const dist = start.distanceTo(end);
    if (dist < 0.2) {
      beam.visible = false;
      return;
    }
    beam.visible = true;
    beam.position.copy(start);
    beam.lookAt(end);
    beam.scale.set(1, 1, dist);
  }

  private updateIntro(dt: number): void {
    this.introT += dt;
    const t = this.introT;
    const inp = this.game.input;
    // Skip ONLY via Space / Enter / Gamepad A after t > 1.5s (never accidental LMB click!)
    const wantSkip =
      t > 1.5 &&
      (inp.pressed('Space') || inp.pressed('Enter') || inp.padPressed(PAD.A));
    if (wantSkip || t >= 19.6) {
      this.finishIntro();
      return;
    }

    if (this.introFlakFlashT > 0) this.introFlakFlashT = Math.max(0, this.introFlakFlashT - dt);

    // Gentle player head-look looking OUT through the wide-open LAAT/i side doorway
    this.introLookYaw = THREE.MathUtils.clamp(this.introLookYaw - inp.mouseDX * 0.0012, -0.42, 0.42);
    this.introLookPitch = THREE.MathUtils.clamp(this.introLookPitch - inp.mouseDY * 0.0010, -0.26, 0.26);
    this.introLookYaw = THREE.MathUtils.lerp(this.introLookYaw, 0, 1 - Math.exp(-1.5 * dt));
    this.introLookPitch = THREE.MathUtils.lerp(this.introLookPitch, 0, 1 - Math.exp(-1.5 * dt));

    // Audio: keep music silent; drive howling sandstorm wind & LAAT/i twin-repulsor engines
    const windInt = t < 13.0 ? 0.94 : THREE.MathUtils.lerp(0.94, 0.20, THREE.MathUtils.clamp((t - 13.0) / 4.2, 0, 1));
    this.game.audio.sandstormWind(windInt, t > 14.0);
    const engOn = t < 18.8;
    const engSpd = t < 13.0 ? 150 : t < 16.0 ? 70 : 142;
    this.game.audio.shipEngine(engOn, engSpd, t > 18.2, 'laat');

    // Animate swirling Geonosis sandstorm dust sheets & grit particles
    const cam = this.game.camera;
    const tNow = this.game.time;
    const activeShip = t < 13.0 ? this.introOpenBayShip : this.introPlayerLaat;
    for (let i = 0; i < this.introDustSheets.length; i++) {
      const sh = this.introDustSheets[i];
      sh.position.x = ((i % 3) - 1) * 14 + 10 + Math.sin(tNow * 0.9 + i * 1.4) * 5.2;
      sh.rotation.z = Math.sin(tNow * 0.55 + i) * 0.14;
    }
    if (this.introSandPoints && this.introSandPos && this.introSandBase) {
      const n = this.introSandBase.length / 3;
      const anchorZ = activeShip ? activeShip.position.z : 24;
      for (let i = 0; i < n; i++) {
        const bx = this.introSandBase[i * 3];
        const by = this.introSandBase[i * 3 + 1];
        const bz = this.introSandBase[i * 3 + 2];
        const windDrift = ((tNow * 24 + i * 3.1) % 42) - 21;
        this.introSandPos[i * 3] = bx + windDrift * 0.65;
        this.introSandPos[i * 3 + 1] = Math.max(0.2, by + Math.sin(tNow * 1.7 + i) * 1.1);
        this.introSandPos[i * 3 + 2] = anchorZ + ((bz + tNow * 18) % 52) - 26;
      }
      (this.introSandPoints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }

    // Update active AA flak starbursts & expanding dust rings
    for (const fl of this.introFlakBursts) {
      if (!fl.active) continue;
      fl.age += dt;
      if (fl.age >= fl.maxAge) {
        fl.active = false;
        fl.group.visible = false;
        continue;
      }
      const u = fl.age / fl.maxAge;
      fl.core.scale.setScalar(Math.max(0.01, (1 - u) * 2.5));
      (fl.core.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - u * 1.35) * 0.96);
      fl.ring.scale.setScalar(0.6 + u * 6.0);
      (fl.ring.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - u) * 0.68);
      fl.ring.lookAt(cam.position);
    }

    // Update streaking green/blue/red canyon skirmish & AA laser bolts
    for (const b of this.introBolts) {
      if (!b.active) continue;
      b.life -= dt;
      if (b.life <= 0) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }
      b.pos.addScaledVector(b.vel, dt);
      b.mesh.position.copy(b.pos);
    }

    // ---- Phase A (0.0 -> 13.0s): Low Canyon Battle Run in True Open-Door LAAT/i Troop Bay ----
    if (t < 13.0 && this.introOpenBayShip) {
      this.introOpenBayShip.visible = true;
      if (this.introPlayerLaat) this.introPlayerLaat.visible = false;

      const u = t / 13.0;
      const easeIn = 1 - Math.pow(1 - u, 1.45);
      const flareU = THREE.MathUtils.clamp((t - 11.2) / 1.8, 0, 1);

      const shipX = Math.sin(t * 0.58) * 3.8 * (1 - flareU);
      const shipY = THREE.MathUtils.lerp(14.8, 2.4, easeIn) + Math.sin(t * 1.9) * 0.52 * (1 - flareU);
      const shipZ = THREE.MathUtils.lerp(255, 18.0, easeIn);
      this.introOpenBayShip.position.set(shipX, shipY, shipZ);

      const roll = Math.cos(t * 0.58) * 0.13 * (1 - flareU) + Math.sin(t * 12.5) * 0.014;
      const pitch = -0.04 * (1 - flareU) + flareU * 0.21;
      this.introOpenBayShip.rotation.set(pitch, 0, roll);
      this.introOpenBayShip.updateMatrixWorld(true);

      // Animate Delta Squad (Sev, Fixer, Scorch) gripping overhead grab rails & leaning with gunship bank!
      for (let i = 0; i < this.introSquadBracers.length; i++) {
        const br = this.introSquadBracers[i];
        if (br.rig) {
          br.rig.update(tNow, 'brace_laat', dt, {
            headYaw: Math.sin(t * 0.9 + i * 1.7) * 0.24,
            headPitch: 0.08 + Math.sin(t * 1.3 + i) * 0.06,
            rifleStyle: 'commando',
          });
          if (br.rifle) {
            br.rig.alignOneHandedProp(br.rifle, -1, 'brace_chest');
          }
        }
        br.holder.rotation.z = Math.sin(t * 5.8 + i * 1.7) * 0.035 - roll * 0.45;
      }

      // Camera positioned inside open troop bay LOOKING OUT through the wide-open starboard doorway (~52 deg!)
      // smoothly panning toward the looming Stalgasin Catacomb Mouth during the 11.4..13.0s hot flare!
      const vibX = (Math.random() - 0.5) * 0.045 + (this.shakeT > 0 ? (Math.random() - 0.5) * this.shakeMag * 0.32 : 0);
      const vibY = (Math.random() - 0.5) * 0.045 + (this.shakeT > 0 ? (Math.random() - 0.5) * this.shakeMag * 0.32 : 0);
      const localEye = _v1.set(-0.52 + vibX, 1.66 + vibY, 0.22);
      this.introOpenBayShip.localToWorld(localEye);
      cam.position.copy(localEye);

      const baseYaw = THREE.MathUtils.lerp(0.92, 0.04, flareU * flareU) + this.introLookYaw; // ~53 deg out starboard doorway -> 0 deg on flare
      const basePitch = THREE.MathUtils.lerp(-0.11, -0.04, flareU) + this.introLookPitch;
      const lookDist = 52;
      const lookLocal = _v2.set(
        Math.sin(baseYaw) * lookDist,
        1.55 + Math.sin(basePitch) * lookDist,
        -Math.cos(baseYaw) * lookDist,
      );
      this.introOpenBayShip.localToWorld(lookLocal);
      cam.lookAt(lookLocal);
      this.visorBootFrac = 0;

      // Own starboard bubble-turret fires bursts of piercing green composite beams down onto canyon CIS positions!
      this.introTurretBurstT = (t % 2.9);
      const firingTurret = t > 1.2 && t < 11.6 && this.introTurretBurstT < 1.35;
      if (this.introTurretBeam) {
        if (firingTurret) {
          const turStart = _v1.set(0, 0, 0);
          this.introTurretAnchorR.getWorldPosition(turStart);
          const sweep = Math.sin(t * 2.2) * 14;
          const turEnd = _v2.set(shipX + 34 + sweep * 0.5, 0.8, Math.max(24, shipZ - 26 + sweep));
          this.alignCompositeBeam(this.introTurretBeam, turStart, turEnd);
          this.introBeamImpactPos.copy(turEnd);
          this.introBeamActive = true;
          this.introBeamFireAcc += dt;
          if (this.introBeamFireAcc >= 0.09) {
            this.introBeamFireAcc = 0;
            this.game.fx.burst(turEnd, 0x48ff70, 5, 6.2, { life: 0.28, gravity: 3.5 });
          }
        } else {
          this.introTurretBeam.visible = false;
          this.introBeamActive = false;
        }
      }

      // Spawn AA flak bursts & intense canyon-floor skirmish tracers visible right outside the open doorway!
      this.introFlakCd -= dt;
      if (this.introFlakCd <= 0 && t < 12.1) {
        this.introFlakCd = 0.52 + Math.random() * 0.36;
        const fPos = new THREE.Vector3(
          shipX + 10 + Math.random() * 32,
          shipY + (Math.random() - 0.35) * 10,
          Math.max(22, shipZ - (12 + Math.random() * 44)),
        );
        this.spawnIntroFlak(fPos, true);
        if (fPos.distanceTo(cam.position) < 30) {
          this.addShake(0.28, 0.26);
        }
      }

      this.introBoltCd -= dt;
      if (this.introBoltCd <= 0 && t < 12.3) {
        this.introBoltCd = 0.09 + Math.random() * 0.08;
        const rollShot = Math.random();
        if (rollShot < 0.45) {
          // Ground CIS AA firing up past the open troop bay & wingmen
          const orig = new THREE.Vector3(
            18 + Math.random() * 36,
            0.6 + Math.random() * 3.5,
            Math.max(20, shipZ - (12 + Math.random() * 46)),
          );
          const dst = new THREE.Vector3(
            shipX + 4 + Math.random() * 28,
            shipY + (Math.random() - 0.2) * 12,
            shipZ + 8,
          );
          this.spawnIntroBolt(orig, dst);
        } else if (rollShot < 0.80) {
          // Canyon-floor battle exchange between Republic AT-TEs/Clones and CIS Spiders below!
          const fromRep = Math.random() < 0.5;
          const zMid = Math.max(24, shipZ - (14 + Math.random() * 42));
          const orig = new THREE.Vector3(fromRep ? 16 + Math.random() * 10 : 38 + Math.random() * 12, 2.2 + Math.random() * 2, zMid + (Math.random() - 0.5) * 16);
          const dst = new THREE.Vector3(fromRep ? 40 + Math.random() * 10 : 16 + Math.random() * 10, 1.8 + Math.random() * 2.5, zMid + (Math.random() - 0.5) * 16);
          this.spawnIntroBolt(orig, dst);
        } else {
          // Formation wingmen returning green laser fire down into the canyon
          const orig = new THREE.Vector3(shipX + 18 + Math.random() * 14, shipY + 1.5, shipZ - 14);
          const dst = new THREE.Vector3(34 + Math.random() * 14, 1.0, Math.max(18, shipZ - 58));
          this.spawnIntroBolt(orig, dst);
        }
      }
    }

    // ---- Animate 2 Formation Wingman LAAT/i Gunships (t=4.2->7.2s & t=8.4->11.4s AA hits -> fiery crashes!) ----
    if (activeShip) {
      const pPos = activeShip.position;
      for (let wi = 0; wi < this.introWingmen.length; wi++) {
        const w = this.introWingmen[wi];
        if (w.state === 'flying') {
          w.pos.set(
            pPos.x + w.baseOffset.x + Math.sin(t * 1.15 + wi * 2.1) * 2.2,
            pPos.y + w.baseOffset.y + Math.cos(t * 1.45 + wi) * 1.05,
            pPos.z + w.baseOffset.z,
          );
          w.rot.set(-0.04, 0, Math.sin(t * 1.15 + wi) * 0.13);
          w.group.position.copy(w.pos);
          w.group.rotation.copy(w.rot);

          if (t >= w.hitTime) {
            w.state = 'spiraling';
            w.fireRibbon.visible = true;
            const dur = Math.max(0.8, w.crashTime - w.hitTime);
            // Aim fiery desert crash cleanly ahead-right in canyon view
            w.crashPos.set(w.pos.x + (wi === 0 ? 12 : -6), -0.4, Math.max(28, w.pos.z - 52));
            w.vel.copy(w.crashPos).sub(w.pos).divideScalar(dur);
            w.spinVel.set(0.36, 0.58, 2.15);
            this.spawnIntroFlak(w.pos.clone().add(new THREE.Vector3(-1.8, 1.4, 0)), true);
            this.game.audio.wingShear(w.pos);
            this.addShake(0.48, 0.38);
            if (wi === 0) {
              this.setComms(
                'RC-1207 SEV',
                'Gunship Two just took a direct AA hit off starboard! Port wing sheared -- watch them go down!',
                '#ff5248',
                4.0,
              );
            } else {
              this.setComms(
                'RC-1262 SCORCH',
                'Gunship Three is burning! Pilot, flare hard on Stalgasin Mouth before that flak shreds us too!',
                '#ffbe48',
                4.2,
              );
            }
          }
        } else if (w.state === 'spiraling') {
          w.pos.addScaledVector(w.vel, dt);
          w.pos.x += Math.sin(t * 6.8 + wi) * 2.4 * dt;
          w.rot.x += w.spinVel.x * dt;
          w.rot.y += w.spinVel.y * dt;
          w.rot.z += w.spinVel.z * dt;
          w.group.position.copy(w.pos);
          w.group.rotation.copy(w.rot);
          w.fireRibbon.scale.set(
            0.9 + Math.sin(t * 28) * 0.18,
            0.9 + Math.cos(t * 24) * 0.18,
            1.0 + Math.sin(t * 19) * 0.25,
          );

          w.smokeAcc += dt;
          if (w.smokeAcc >= 0.045) {
            w.smokeAcc = 0;
            this.game.fx.smoke(w.pos, null, 1, { color: 0x181310, life: 1.8, startSize: 2.0, endSize: 6.4, opacity: 0.66 });
            this.game.fx.burst(w.pos, 0xff6e18, 3, 6.4, { life: 0.48, gravity: 1.5 });
          }

          if (t >= w.crashTime || w.pos.y <= 0.2) {
            w.state = 'crashed';
            w.group.visible = false;
            w.shockRing.position.set(w.crashPos.x, 0.4, w.crashPos.z);
            w.shockRing.scale.setScalar(1.0);
            w.shockRing.visible = true;
            this.game.fx.explosion(w.crashPos.clone().setY(2.2), 3.4);
            this.game.audio.rcCrashImpact(w.crashPos);
            this.addShake(0.75, 0.65);
            if (wi === 1 && this.laatMesh) {
              this.laatMesh.visible = true;
            }
          }
        } else if (w.shockRing.visible) {
          const sinceCrash = t - w.crashTime;
          const su = THREE.MathUtils.clamp(sinceCrash / 1.55, 0, 1);
          w.shockRing.scale.setScalar(1.0 + su * 16.0);
          (w.shockRing.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - su) * 0.84);
          if (su >= 1) w.shockRing.visible = false;
        }
      }
    }

    // ---- Phase B (13.0 -> 16.0s): Hot Flare, Swap to Exterior laat.glb & Jump Out onto LZ ----
    if (t >= 13.0 && t < 16.0) {
      const u = (t - 13.0) / 3.0;
      const smoothU = u * u * (3 - 2 * u);

      if (!this.introTouchdownPlayed) {
        this.introTouchdownPlayed = true;
        if (this.introOpenBayShip) this.introOpenBayShip.visible = false;
        if (this.introTurretBeam) this.introTurretBeam.visible = false;
        this.introBeamActive = false;
        if (this.introPlayerLaat) this.introPlayerLaat.visible = true;
        this.game.audio.rcShieldSfx('recharge');
        this.addShake(0.38, 0.36);
        this.game.fx.smoke(new THREE.Vector3(0, 0.8, 15.5), null, 8, {
          color: 0x8a4822,
          life: 1.6,
          startSize: 2.6,
          endSize: 8.2,
          opacity: 0.48,
        });
        this.setComms(
          'RC-1140 FIXER',
          'Hot touchdown at Stalgasin Mouth! Jump out -- helmet lamps online, push into the dark!',
          '#58e884',
          3.8,
        );
      }

      if (this.introPlayerLaat) {
        this.introPlayerLaat.position.set(0, 1.85 + Math.sin(t * 4.5) * 0.14, 16.8);
        this.introPlayerLaat.rotation.set(0.08, 0, Math.sin(t * 3.8) * 0.03);
      }

      // Delta Squad sprints off the LZ into Zone 1 threshold with animated legs & crossing volumetric beams!
      if (!this.introSquadDisembarked) {
        this.introSquadDisembarked = true;
        for (const s of this.squad) {
          s.mesh.visible = true;
        }
      }
      for (let i = 0; i < this.squad.length; i++) {
        const s = this.squad[i];
        const targetX = i === 0 ? -3.2 : i === 1 ? 3.2 : 0.5;
        const targetZ = i === 0 ? -8.5 : i === 1 ? -9.5 : -11.0;
        s.pos.x = THREE.MathUtils.lerp(i === 0 ? -1.4 : i === 1 ? 1.4 : 0.2, targetX, smoothU);
        s.pos.z = THREE.MathUtils.lerp(11.5, targetZ, smoothU);
        s.yaw = Math.PI;
        s.mesh.position.set(s.pos.x, 0, s.pos.z);
        s.mesh.rotation.set(0, s.yaw, 0);
        if (s.rig) {
          s.rig.update(tNow, u < 0.92 ? 'sprint' : 'aim_rifle', dt, {
            headYaw: s.beamYaw,
            headPitch: s.beamPitch,
            rifleStyle: 'commando',
          });
          if (s.rifleProp) s.rig.alignTwoHandedProp(s.rifleProp, -1, 0.10);
        }
      }

      // Player jumps down off the LAAT/i deck onto LZ and rushes into the dark catacomb mouth
      this.visorBootFrac = THREE.MathUtils.clamp((t - 13.1) / 1.4, 0.05, 1);
      const jumpArc = u < 0.25 ? Math.sin((u / 0.25) * Math.PI) * 0.35 : 0;
      cam.position.set(
        THREE.MathUtils.lerp(0.2, this.pos.x, smoothU),
        THREE.MathUtils.lerp(2.05, 1.66, smoothU) + jumpArc + Math.abs(Math.sin(u * 14)) * 0.04,
        THREE.MathUtils.lerp(12.2, this.pos.z, smoothU),
      );
      cam.lookAt(0, 1.45, -24);
    }

    // ---- Phase C (16.0 -> 19.6s): Exterior laat.glb Twin Green Composite Beam Covering Fire & Liftoff ----
    if (t >= 16.0) {
      const pT = t - 16.0;
      if (!this.introLiftoffPlayed) {
        this.introLiftoffPlayed = true;
        if (this.introOpenBayShip) this.introOpenBayShip.visible = false;
        if (this.introPlayerLaat) this.introPlayerLaat.visible = true;
        this.game.audio.rcLaatCompositeBeam(new THREE.Vector3(0, 4, 8));
        this.setComms(
          'RC-1262 SCORCH',
          'Gunship lifting off -- twin green composite beams sweeping the cave mouth! Watch those Clankers melt!',
          '#ffbe48',
          3.8,
        );
      }

      // Keep Delta Squad in animated ready aim watching the beams clear the threshold
      for (const s of this.squad) {
        if (s.rig) {
          s.rig.update(tNow, 'aim_rifle', dt, {
            headYaw: s.beamYaw,
            headPitch: s.beamPitch,
            rifleStyle: 'commando',
          });
          if (s.rifleProp) s.rig.alignTwoHandedProp(s.rifleProp, -1, 0.10);
        }
      }

      // Player stands at Zone 1 mouth watching exterior LAAT/i beams rake past into the dark cave!
      this.visorBootFrac = 1;
      const sh = this.shakeT > 0 ? (Math.random() - 0.5) * this.shakeMag * 0.22 : 0;
      cam.position.set(this.pos.x + sh, 1.66 + sh, this.pos.z);
      cam.lookAt(Math.sin(pT * 1.1) * 1.2, 1.55, -22);

      // Animate exterior laat.glb hover-climb (16.0 -> 18.2s) then hard bank away into sandstorm (18.2 -> 19.6s)
      if (this.introPlayerLaat) {
        if (t < 18.2) {
          const cu = (t - 16.0) / 2.2;
          this.introPlayerLaat.position.set(
            Math.sin(cu * Math.PI) * 1.8,
            THREE.MathUtils.lerp(1.9, 8.8, cu),
            THREE.MathUtils.lerp(16.8, 23.0, cu),
          );
          this.introPlayerLaat.rotation.set(-0.14, 0, Math.sin(cu * 3) * 0.08);
          this.introPlayerLaat.updateMatrixWorld(true);

          // Twin Green Composite Beams raking across threshold B1/B2 droids!
          const rakeX = THREE.MathUtils.lerp(-4.8, 5.2, cu) + Math.sin(cu * 14) * 0.6;
          const rakeZ = THREE.MathUtils.lerp(-14.0, -22.5, cu);
          this.introBeamImpactPos.set(rakeX, 1.15, rakeZ);
          this.introBeamActive = true;

          const turL = _v1.set(-3.2, 1.6, -4.5);
          const turR = _v2.set(3.2, 1.6, -4.5);
          this.introPlayerLaat.localToWorld(turL);
          this.introPlayerLaat.localToWorld(turR);
          if (this.introBeamL) this.alignCompositeBeam(this.introBeamL, turL, this.introBeamImpactPos);
          if (this.introBeamR) this.alignCompositeBeam(this.introBeamR, turR, this.introBeamImpactPos);

          this.introBeamFireAcc += dt;
          if (this.introBeamFireAcc >= 0.05) {
            this.introBeamFireAcc = 0;
            this.game.fx.burst(this.introBeamImpactPos, 0x48ff70, 5, 6.5, { life: 0.25, gravity: 4 });
          }

          // Wipe out the 3 threshold droids sequentially as the green composite beams rake across them!
          const threshEnemies = this.enemies.filter((e) => e.isIntroThreshold && e.alive);
          for (let ei = 0; ei < threshEnemies.length; ei++) {
            const te = threshEnemies[ei];
            const killAt = 16.45 + ei * 0.58;
            if (t >= killAt || te.pos.distanceTo(this.introBeamImpactPos) < 3.6) {
              te.alive = false;
              te.hp = 0;
              te.mesh.visible = false;
              this.game.fx.burst(te.pos.clone().setY(1.1), 0x48ff70, 26, 8.5, { life: 0.45 });
              this.game.fx.explosion(te.pos.clone().setY(1.2), te.kind === 'b2' ? 1.45 : 0.85);
              this.game.audio.spaceExplosion(te.kind === 'b2' ? 1.2 : 0.7, te.pos);
              this.addShake(te.kind === 'b2' ? 0.42 : 0.22, 0.25);
            }
          }
        } else {
          if (!this.introBankAwayPlayed) {
            this.introBankAwayPlayed = true;
            this.introBeamActive = false;
            if (this.introBeamL) this.introBeamL.visible = false;
            if (this.introBeamR) this.introBeamR.visible = false;
            this.game.audio.rcLaatFlyby(this.introPlayerLaat.position);
          }
          const bu = (t - 18.2) / 1.4;
          const easeB = bu * bu;
          this.introPlayerLaat.position.set(
            THREE.MathUtils.lerp(0.8, -68, easeB),
            THREE.MathUtils.lerp(8.8, 38, easeB),
            THREE.MathUtils.lerp(23.0, 88, easeB),
          );
          this.introPlayerLaat.rotation.set(0.28, -bu * 1.15, 0.68);
        }
      }
    }

    // Keep Delta Squad crossing volumetric beams animating during disembark & covering fire
    if (this.introSquadDisembarked) {
      this.updateSquadBeams(dt, null);
    }
  }

  private finishIntro(): void {
    this.phase = 'combat';
    this.visorBootFrac = 1;
    this.introBeamActive = false;
    this.introFlakFlashT = 0;

    // Cleanly hide all intro aircraft, flak, laser bolts, and composite beams (zero dangling meshes!)
    this.introGroup.visible = false;
    if (this.introOpenBayShip) this.introOpenBayShip.visible = false;
    if (this.introBeamL) this.introBeamL.visible = false;
    if (this.introBeamR) this.introBeamR.visible = false;
    if (this.introTurretBeam) this.introTurretBeam.visible = false;
    for (const fl of this.introFlakBursts) {
      fl.active = false;
      fl.group.visible = false;
    }
    for (const b of this.introBolts) {
      b.active = false;
      b.mesh.visible = false;
    }
    for (const w of this.introWingmen) {
      w.shockRing.visible = false;
    }

    // Stop LAAT engine loop cleanly & settle into eerie muffled cave-mouth sandstorm whisper
    this.game.audio.shipEngine(false, 0, false);
    this.game.audio.sandstormWind(0.16, true);
    this.game.audio.setEnvironmentReverb(0.48);

    // Ensure downed wingman wreckage outside mouth is visible
    if (this.laatMesh) {
      this.laatMesh.visible = true;
      this.laatMesh.position.copy(this.laatCrashPos);
      this.laatMesh.rotation.set(0.18, -0.52, -0.28);
    }

    // Cleanly remove any surviving intro threshold droids without inflating player kill count
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      if (this.enemies[i].isIntroThreshold) {
        this.worldGroup.remove(this.enemies[i].mesh);
        this.enemies.splice(i, 1);
      }
    }

    // Place player & Delta Squad cleanly at Zone 1 catacomb mouth with crossing helmet beams ON
    this.pos.set(0, 0, -2.5);
    this.vel.set(0, 0, 0);
    this.yaw = Math.PI;
    this.pitch = 0;
    this.flashlightOn = true;

    this.squad[0]?.pos.set(-4.2, 0, -12.3);
    this.squad[1]?.pos.set(4.5, 0, -9.5);
    this.squad[2]?.pos.set(-5.8, 0, -6.5);
    for (const s of this.squad) {
      s.mesh.visible = true;
      s.mesh.position.copy(s.pos);
      s.yaw = Math.PI;
      s.mesh.rotation.set(0, s.yaw, 0);
      s.coverIdx = -1;
      s.coverPos.copy(s.pos);
      s.coverState = 'bounding';
      s.coverHoldT = 0;
      s.moveSpeed = 0;
    }
    this.viewmodelGroup.visible = true;
    this.setComms(
      'RC-1207 SEV',
      'Threshold clear. Switching to helmet lamps -- scouts deeper in the dark. Press [F] to toggle light.',
      '#ff5248',
      4.6,
    );
    this.syncCameraPose(0.016);
    this.updateCaveAtmosphere(1.0);
    this.updateSquadBeams(0.016, null);
  }

  // ------------------------------------------------------------------ Player FPS Movement & Weapons
  private updatePlayer(dt: number): void {
    const inp = this.game.input;

    // Look input (mouse + tuned gamepad/touch right stick with deadzone & ADS/Sniper precision scaling)
    const mouseAdsScale = this.aiming ? (this.attachment === 'sniper' ? 0.28 : 0.55) : 1.0;
    const mouseSens = 0.0020 * mouseAdsScale;
    this.yaw -= inp.mouseDX * mouseSens;
    this.pitch -= inp.mouseDY * mouseSens;

    const rawPadX = inp.virtualStick.rightActive ? inp.virtualStick.rx : inp.pad.rx;
    const rawPadY = inp.virtualStick.rightActive ? inp.virtualStick.ry : inp.pad.ry;
    const padMag = Math.hypot(rawPadX, rawPadY);
    const padDz = 0.11;
    if (padMag > padDz) {
      const norm = THREE.MathUtils.clamp((padMag - padDz) / (1 - padDz), 0, 1);
      const curveExp = THREE.MathUtils.lerp(1.85, 2.15, this.adsBlend);
      const curved = Math.pow(norm, curveExp);
      const dirX = rawPadX / padMag;
      const dirY = rawPadY / padMag;
      const targetAdsPad = this.attachment === 'sniper' ? 0.15 : 0.30;
      const padSensScale = THREE.MathUtils.lerp(1.0, targetAdsPad, this.adsBlend);
      this.yaw -= dirX * curved * 1.78 * padSensScale * dt;
      this.pitch -= dirY * curved * 1.18 * padSensScale * dt;
    }
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.28, 1.28);

    // Decay camera recoil pitch smoothly
    this.recoilPitch = THREE.MathUtils.lerp(this.recoilPitch, 0, 1 - Math.exp(-12 * dt));
    this.recoilKick = THREE.MathUtils.lerp(this.recoilKick, 0, 1 - Math.exp(-15 * dt));
    this.spreadBonus = Math.max(0, this.spreadBonus - dt * 2.2);

    // Shield auto-recharge out of combat
    if (!this.playerDbno) {
      if (this.shieldDelayT > 0) {
        this.shieldDelayT -= dt;
        this.shieldRecharging = false;
      } else if (this.shield < this.maxShield) {
        if (!this.shieldRecharging) {
          this.shieldRecharging = true;
          this.game.audio.rcShieldSfx('recharge');
        }
        this.shield = Math.min(this.maxShield, this.shield + 28 * dt);
      } else {
        this.shieldRecharging = false;
      }
    }

    if (this.playerDbno) {
      this.aiming = false;
      this.syncCameraPose(dt);
      return;
    }

    // Flashlight toggle (L or T anytime; F also toggles when not near a context interact target)
    if (inp.pressed('KeyL') || inp.pressed('KeyT')) {
      this.flashlightOn = !this.flashlightOn;
      this.game.audio.rcReload();
    }

    // Squad commands: [4] / D-Pad Up -> Form Up, [5] / D-Pad Down -> Search & Destroy
    if (inp.pressed('Digit4') || inp.padPressed(PAD.UP)) {
      this.squadOrder = 'form_up';
      for (const s of this.squad) {
        if (!s.down) {
          s.coverHoldT = 0;
          s.rig?.triggerHandSignal('form_up', 1.15);
        }
      }
      this.setComms('RC-1140 FIXER', 'Copy, Boss. Delta Squad forming tight on your six.', '#58e884', 3.0);
      this.game.audio.rcShieldSfx('recharge');
    } else if (inp.pressed('Digit5') || inp.padPressed(PAD.DOWN)) {
      this.squadOrder = 'search_destroy';
      for (const s of this.squad) {
        if (!s.down) {
          s.coverHoldT = 0;
          s.rig?.triggerHandSignal('search_destroy', 1.05);
        }
      }
      this.setComms('RC-1207 SEV', 'Search and destroy! Bounding from cover to cover!', '#ff5248', 3.0);
      this.game.audio.rcShieldSfx('recharge');
    }

    // Switch DC-17m attachments: 1/2/3, KeyQ, Mouse Wheel, or D-Pad Left/Right
    const order: RcAttachmentId[] = ['blaster', 'sniper', 'anti_armor'];
    let wantAtt: RcAttachmentId | null = null;
    if (inp.pressed('Digit1')) wantAtt = 'blaster';
    else if (inp.pressed('Digit2')) wantAtt = 'sniper';
    else if (inp.pressed('Digit3')) wantAtt = 'anti_armor';
    else if (inp.pressed('KeyQ') || inp.wheel !== 0 || inp.padPressed(PAD.LEFT) || inp.padPressed(PAD.RIGHT)) {
      const dir = inp.pressed('KeyQ') || inp.wheel > 0 || inp.padPressed(PAD.RIGHT) ? 1 : -1;
      wantAtt = order[(order.indexOf(this.attachment) + dir + order.length) % order.length];
    }
    if (wantAtt && wantAtt !== this.attachment) {
      this.attachment = wantAtt;
      this.reloadT = 0;
      this.vmSwapT = this.vmSwapDur;
      this.syncViewmodelAttachment();
      this.game.audio.rcReload();
    }

    // Movement (WASD / Left Stick / Touch Left Stick) + The Division Tactical Cover-Snap, Crouch, Peek-ADS, Blindfire & Vault
    const mv = inp.move();
    const crouchBtn = inp.pressed('KeyC') || inp.pressed('ControlLeft') || inp.padPressed(PAD.B);
    if (crouchBtn && this.grounded && this.coverVaultT <= 0) {
      if (this.coverBox) {
        this.coverBox = null;
        this.crouched = false;
      } else {
        const snap = this.findBestCoverSnap();
        if (snap) {
          this.coverBox = snap.box;
          this.coverNormal.copy(snap.normal);
          this.coverTangent.copy(snap.tangent);
          this.crouched = true;
          this.game.audio.rcFootstep(false);
          this.game.input.rumble(45, 0.22, 0.16);
        } else {
          this.crouched = !this.crouched;
        }
      }
    }

    _fwd.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    _right.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));

    const wishX = _fwd.x * mv.y + _right.x * mv.x;
    const wishZ = _fwd.z * mv.y + _right.z * mv.x;
    const wishLen = Math.hypot(wishX, wishZ);
    const nx = wishLen > 1 ? wishX / wishLen : wishX;
    const nz = wishLen > 1 ? wishZ / wishLen : wishZ;

    // ADS Zoom (RMB / L2)
    this.aiming = (inp.mouseDown(2) || inp.pad.lt > 0.35) && this.reloadT <= 0 && this.meleeT <= 0 && this.coverVaultT <= 0;
    this.adsBlend = THREE.MathUtils.lerp(this.adsBlend, this.aiming ? 1 : 0, 1 - Math.exp(-14 * dt));

    const sprinting =
      !this.aiming &&
      !this.crouched &&
      !this.coverBox &&
      (inp.down('ShiftLeft') || inp.down('ShiftRight') || inp.padDown(PAD.L3)) &&
      mv.y > 0.25;
    this.vmSprinting = sprinting;

    if (this.coverVaultT > 0) {
      this.coverVaultT = Math.max(0, this.coverVaultT - dt);
      const u = 1 - this.coverVaultT / Math.max(0.01, this.coverVaultDur);
      const s = u * u * (3 - 2 * u);
      this.pos.lerpVectors(this.coverVaultStart, this.coverVaultEnd, s);
      this.pos.y = Math.sin(u * Math.PI) * 1.15;
      this.vel.set(0, 0, 0);
      this.grounded = this.coverVaultT <= 0;
      if (this.grounded) {
        this.pos.y = 0;
        this.clampToCavern(this.pos, 0.55);
      }
    } else if (this.coverBox) {
      const b = this.coverBox;
      // Space / A while snapped to low cover triggers smooth Cover Vault arc over the cover box!
      if (inp.pressed('Space') || inp.padPressed(PAD.A)) {
        const thickX = b.maxX - b.minX;
        const thickZ = b.maxZ - b.minZ;
        const depth = Math.abs(this.coverNormal.x) > 0.5 ? thickX : thickZ;
        this.coverVaultStart.copy(this.pos);
        this.coverVaultEnd
          .copy(this.pos)
          .addScaledVector(this.coverNormal, -(depth + 1.25));
        this.coverVaultEnd.y = 0;
        this.clampToCavern(this.coverVaultEnd, 0.55);
        this.coverVaultDur = 0.36;
        this.coverVaultT = this.coverVaultDur;
        this.coverBox = null;
        this.crouched = false;
        this.grounded = false;
        this.game.audio.rcFootstep(false);
        this.game.input.rumble(70, 0.32, 0.24);
      } else {
        // Pull away from cover cleanly when moving strongly opposite cover face or pressing sprint
        const awayDot = nx * this.coverNormal.x + nz * this.coverNormal.z;
        const wantBreak = (awayDot > 0.68 && wishLen > 0.55) || (inp.down('ShiftLeft') && wishLen > 0.4);
        if (wantBreak) {
          this.coverBox = null;
          this.crouched = false;
        } else {
          // Slide laterally along the cover segment while staying anchored snugly against the face
          const tangSpeed = (nx * this.coverTangent.x + nz * this.coverTangent.z) * (this.aiming ? 2.0 : 3.2);
          this.vel.x = THREE.MathUtils.lerp(this.vel.x, this.coverTangent.x * tangSpeed, 1 - Math.exp(-16 * dt));
          this.vel.z = THREE.MathUtils.lerp(this.vel.z, this.coverTangent.z * tangSpeed, 1 - Math.exp(-16 * dt));
          this.pos.x += this.vel.x * dt;
          this.pos.z += this.vel.z * dt;
          this.pos.y = 0;
          this.grounded = true;

          // Keep anchored to cover face & clamped within cover width
          const anchorOff = 0.62;
          if (Math.abs(this.coverNormal.z) > 0.5) {
            const faceZ = this.coverNormal.z > 0 ? b.maxZ + anchorOff : b.minZ - anchorOff;
            this.pos.z = THREE.MathUtils.lerp(this.pos.z, faceZ, 1 - Math.exp(-14 * dt));
            this.pos.x = THREE.MathUtils.clamp(this.pos.x, b.minX - 0.15, b.maxX + 0.15);
            const distLeft = this.pos.x - (b.minX - 0.15);
            const distRight = (b.maxX + 0.15) - this.pos.x;
            const wantPeek = this.aiming
              ? (distLeft < 0.55 ? -1 : distRight < 0.55 ? 1 : 0)
              : 0;
            this.coverEdgePeek = THREE.MathUtils.lerp(this.coverEdgePeek, wantPeek, 1 - Math.exp(-12 * dt));
          } else {
            const faceX = this.coverNormal.x > 0 ? b.maxX + anchorOff : b.minX - anchorOff;
            this.pos.x = THREE.MathUtils.lerp(this.pos.x, faceX, 1 - Math.exp(-14 * dt));
            this.pos.z = THREE.MathUtils.clamp(this.pos.z, b.minZ - 0.15, b.maxZ + 0.15);
            const distLow = this.pos.z - (b.minZ - 0.15);
            const distHigh = (b.maxZ + 0.15) - this.pos.z;
            const wantPeek = this.aiming
              ? (distLow < 0.55 ? -1 : distHigh < 0.55 ? 1 : 0)
              : 0;
            this.coverEdgePeek = THREE.MathUtils.lerp(this.coverEdgePeek, wantPeek, 1 - Math.exp(-12 * dt));
          }
          this.clampToCavern(this.pos, 0.55);
        }
      }
    } else {
      this.coverEdgePeek = THREE.MathUtils.lerp(this.coverEdgePeek, 0, 1 - Math.exp(-12 * dt));
      const moveSpeed = this.aiming ? 3.2 : this.crouched ? 2.9 : sprinting ? 6.9 : 4.9;
      const accel = this.grounded ? 12 : 5;
      this.vel.x = THREE.MathUtils.lerp(this.vel.x, nx * moveSpeed, 1 - Math.exp(-accel * dt));
      this.vel.z = THREE.MathUtils.lerp(this.vel.z, nz * moveSpeed, 1 - Math.exp(-accel * dt));

      if (this.grounded && (inp.pressed('Space') || inp.padPressed(PAD.A))) {
        if (this.crouched) {
          this.crouched = false;
        } else {
          this.vel.y = 6.2;
          this.grounded = false;
        }
      }
      this.vel.y -= 17.5 * dt;

      this.pos.x += this.vel.x * dt;
      this.pos.y += this.vel.y * dt;
      this.pos.z += this.vel.z * dt;
      if (this.pos.y <= 0) {
        this.pos.y = 0;
        this.vel.y = 0;
        this.grounded = true;
      }
      this.clampToCavern(this.pos, 0.55);
    }

    const wantEyeH = this.playerDbno
      ? 0.48
      : this.coverBox
        ? (this.aiming ? Math.max(1.62, this.coverBox.topY + 0.30) : 1.04)
        : this.crouched
          ? 1.12
          : 1.66;
    this.curEyeH = THREE.MathUtils.lerp(this.curEyeH, wantEyeH, 1 - Math.exp(-13 * dt));

    const hSpeed = Math.hypot(this.vel.x, this.vel.z);
    if (this.grounded && hSpeed > 0.6) {
      this.bobPhase += dt * (sprinting ? 12.5 : 8.5);
      this.stepDist += hSpeed * dt;
      if (this.stepDist > 2.3) {
        this.stepDist = 0;
        this.game.audio.rcFootstep(this.zoneIndex === 2);
      }
    }

    // Reload (R / Square)
    const st = this.ammoState[this.attachment];
    const spec = ATTACHMENT_SPECS[this.attachment];
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        this.reloadT = 0;
        if (spec.infinite) {
          st.mag = spec.mag;
        } else {
          const need = spec.mag - st.mag;
          const take = Math.min(need, st.reserve);
          st.mag += take;
          st.reserve -= take;
        }
      }
    } else if ((inp.pressed('KeyR') || inp.padPressed(PAD.X)) && st.mag < spec.mag && (spec.infinite || st.reserve > 0)) {
      this.startReload();
    }

    // Wrist Vibroblade brutal melee lunge (V / E / R3)
    if (this.meleeCd > 0) this.meleeCd -= dt;
    if (this.meleeT > 0) {
      this.meleeT -= dt;
      if (!this.meleeHitDone && this.meleeT < 0.28) {
        this.meleeHitDone = true;
        this.performVibrobladeStrike();
      }
    } else if (this.meleeCd <= 0 && (inp.pressed('KeyV') || inp.pressed('KeyE') || inp.padPressed(PAD.R3))) {
      this.meleeT = 0.44;
      this.meleeCd = 0.68;
      this.meleeHitDone = false;
      this.game.audio.rcVibroblade(false);
      // Forward melee lunge burst!
      this.vel.x += Math.sin(this.yaw) * 5.4;
      this.vel.z += Math.cos(this.yaw) * 5.4;
    }

    // Firing DC-17m (LMB / R2) -- includes rapid Blindfire over rim when tucked in low cover!
    if (this.fireCd > 0) this.fireCd -= dt;
    const wantFire =
      this.attachment === 'blaster'
        ? inp.mouseDown(0) || inp.pad.rt > 0.35
        : inp.mousePressed(0) || inp.rtPressed(0.4);
    const isBlindfiring = !!this.coverBox && !this.aiming && (inp.mouseDown(0) || inp.pad.rt > 0.35) && this.reloadT <= 0 && this.meleeT <= 0;
    this.blindfireBlend = THREE.MathUtils.lerp(this.blindfireBlend, isBlindfiring ? 1 : 0, 1 - Math.exp(-14 * dt));
    if (wantFire && this.fireCd <= 0 && this.reloadT <= 0 && this.meleeT <= 0 && this.coverVaultT <= 0) {
      if (st.mag > 0) {
        this.fireCurrentWeapon();
      } else if (spec.infinite || st.reserve > 0) {
        this.startReload();
      } else {
        // Out of special attachment ammo -> auto switch back to rapid blaster!
        this.attachment = 'blaster';
        this.vmSwapT = this.vmSwapDur;
        this.syncViewmodelAttachment();
        this.game.audio.rcReload();
      }
    }

    // Context Interact (Hold F / Triangle): Bacta-Revive squadmate, Breach Blast Door, or Ammo Resupply
    this.updateInteractions(dt);
    if (!this.interactPrompt && this.coverBox) {
      this.interactPrompt = inp.usingGamepad
        ? 'IN COVER -- L2 PEEK / R2 BLINDFIRE / A VAULT'
        : 'IN COVER -- RMB PEEK / LMB BLINDFIRE / SPACE VAULT';
    }
    this.syncCameraPose(dt);
  }

  private findBestCoverSnap(): { box: CoverBox; normal: THREE.Vector3; tangent: THREE.Vector3 } | null {
    let bestBox: CoverBox | null = null;
    let bestDist = 1.9;
    const bestNormal = new THREE.Vector3(0, 0, 1);
    const bestTangent = new THREE.Vector3(1, 0, 0);

    for (let i = 0; i < this.coverBoxes.length; i++) {
      const b = this.coverBoxes[i];
      if (b.topY > 1.68 || b.topY < 0.65) continue;
      const cx = THREE.MathUtils.clamp(this.pos.x, b.minX, b.maxX);
      const cz = THREE.MathUtils.clamp(this.pos.z, b.minZ, b.maxZ);
      const dx = this.pos.x - cx;
      const dz = this.pos.z - cz;
      const d = Math.hypot(dx, dz);
      if (d < bestDist) {
        bestDist = d;
        bestBox = b;
        if (Math.abs(dx) >= Math.abs(dz)) {
          bestNormal.set(dx >= 0 ? 1 : -1, 0, 0);
          bestTangent.set(0, 0, 1);
        } else {
          bestNormal.set(0, 0, dz >= 0 ? 1 : -1);
          bestTangent.set(1, 0, 0);
        }
      }
    }
    return bestBox ? { box: bestBox, normal: bestNormal, tangent: bestTangent } : null;
  }

  private startReload(): void {
    const spec = ATTACHMENT_SPECS[this.attachment];
    this.reloadDur = spec.reloadSec;
    this.reloadT = spec.reloadSec;
    this.game.audio.rcReload();
  }

  private fireCurrentWeapon(): void {
    const spec = ATTACHMENT_SPECS[this.attachment];
    const st = this.ammoState[this.attachment];
    st.mag = Math.max(0, st.mag - 1);
    this.fireCd = spec.fireRate;
    this.muzzleFlashT = 0.055;
    this.recoilKick = this.attachment === 'blaster' ? 0.045 : this.attachment === 'sniper' ? 0.12 : 0.16;
    this.recoilPitch += this.attachment === 'blaster' ? 0.014 : this.attachment === 'sniper' ? 0.048 : 0.068;
    this.spreadBonus = Math.min(1.0, this.spreadBonus + (this.attachment === 'blaster' ? 0.16 : 0.45));

    const cam = this.game.camera;
    const aimDir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).normalize();
    const isBlindfire = !!this.coverBox && !this.aiming;
    const spread = spec.spread * (this.aiming ? 0.25 : (1 + this.spreadBonus * 0.8) * (isBlindfire ? 1.48 : 1.0));
    aimDir.x += (Math.random() - 0.5) * spread;
    aimDir.y += (Math.random() - 0.5) * spread;
    aimDir.z += (Math.random() - 0.5) * spread;
    aimDir.normalize();

    const muzzlePos = cam.position.clone().addScaledVector(aimDir, 0.72);
    if (isBlindfire && this.coverBox) {
      // Blindfire lifts weapon cleanly over the waist-high cover rim for suppressing fire!
      muzzlePos.y = Math.max(cam.position.y + 0.34, this.coverBox.topY + 0.16);
    } else {
      muzzlePos.y -= 0.08;
    }

    if (this.attachment === 'blaster') {
      this.game.audio.rcBlaster();
      this.fireProjectile(muzzlePos, aimDir, spec.speed, true, spec.damage, { color: 'cyan' });
      this.game.input.rumble(35, 0.22, 0.12);
    } else if (this.attachment === 'sniper') {
      this.game.audio.rcSniper();
      this.fireProjectile(muzzlePos, aimDir, spec.speed, true, spec.damage, { color: 'cyan' });
      this.addShake(0.12, 0.14);
      this.game.input.rumble(90, 0.45, 0.35);
    } else {
      this.game.audio.rcAntiArmor();
      this.fireProjectile(muzzlePos, aimDir, spec.speed, true, spec.damage, {
        isGrenade: true,
        splash: 6.2,
        color: 'orange',
      });
      this.addShake(0.22, 0.2);
      this.game.input.rumble(140, 0.65, 0.55);
    }

    if (st.mag === 0 && (spec.infinite || st.reserve > 0)) {
      this.startReload();
    }
  }

  private performVibrobladeStrike(): void {
    const cam = this.game.camera;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).normalize();
    let hitAny = false;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      _v1.copy(e.pos).setY(e.pos.y + 1.1).sub(cam.position);
      const d = _v1.length();
      if (d < 3.4 && _v1.normalize().dot(fwd) > 0.35) {
        hitAny = true;
        this.damageEnemy(e, 140, e.pos.clone().setY(1.2), true, true);
      }
    }
    if (hitAny) {
      this.game.audio.rcVibroblade(true);
      this.addShake(0.24, 0.18);
      this.game.input.rumble(130, 0.7, 0.6);
    }
  }

  private updateInteractions(dt: number): void {
    const inp = this.game.input;
    const holdInteract = inp.down('KeyF') || inp.padDown(PAD.Y);
    const gp = inp.usingGamepad;
    const keyName = gp ? 'TRIANGLE / Y' : 'F';

    this.interactPrompt = '';
    this.interactFrac = 0;

    // 1. Check downed Delta Squad brother to Bacta-Revive
    let downedMate: SquadMate | null = null;
    let bestD = 3.8;
    for (const s of this.squad) {
      if (!s.down) continue;
      const d = s.pos.distanceTo(this.pos);
      if (d < bestD) {
        bestD = d;
        downedMate = s;
      }
    }
    if (downedMate) {
      this.interactPrompt = `HOLD [${keyName}] BACTA-REVIVE ${downedMate.callsign} ${downedMate.code}`;
      if (holdInteract) {
        this.reviveHoldFrac = Math.min(1, this.reviveHoldFrac + dt / 1.55);
        this.interactFrac = this.reviveHoldFrac;
        if (this.reviveHoldFrac >= 1) {
          this.reviveHoldFrac = 0;
          downedMate.down = false;
          downedMate.hp = 85;
          downedMate.beaconMesh.visible = false;
          downedMate.mesh.position.y = 0;
          downedMate.mesh.rotation.x = 0;
          for (const s of this.squad) {
            if (!s.down && s !== downedMate) s.rig?.triggerHandSignal('secure', 0.95);
          }
          this.game.audio.rcShieldSfx('recharge');
          this.game.fx.burst(downedMate.pos.clone().setY(1.1), 0x48f0ff, 22, 4.5, { life: 0.45, gravity: 0 });
          this.setComms(`RC-${downedMate.code} ${downedMate.callsign}`, 'Thanks, Boss. Bacta kicking in - back in the fight!', downedMate.accent, 3.4);
        }
      } else {
        this.reviveHoldFrac = Math.max(0, this.reviveHoldFrac - dt * 2.5);
      }
      return;
    } else {
      this.reviveHoldFrac = 0;
    }

    // 2. Breachable Separatist Blast Door at z = -188
    if (!this.blastDoorOpen && !this.breachChargePlanted && Math.abs(this.pos.z - -186.2) < 4.5 && Math.abs(this.pos.x) < 4.2) {
      this.interactPrompt = `HOLD [${keyName}] PLANT BREACH CHARGE (OR FIRE ANTI-ARMOR [3])`;
      if (holdInteract) {
        this.breachHoldFrac = Math.min(1, this.breachHoldFrac + dt / 1.15);
        this.interactFrac = this.breachHoldFrac;
        if (this.breachHoldFrac >= 1) {
          this.breachHoldFrac = 0;
          this.breachChargePlanted = true;
          this.breachChargeT = 2.2;
          for (const s of this.squad) {
            if (!s.down) s.rig?.triggerHandSignal('secure', 1.1);
          }
          this.game.audio.rcReload();
          this.setComms('RC-1262 SCORCH', 'Breach charge armed! Clear the blast zone, Boss - 2 seconds!', '#ffbe48', 3.0);
        }
      } else {
        this.breachHoldFrac = Math.max(0, this.breachHoldFrac - dt * 2.5);
      }
      return;
    } else {
      this.breachHoldFrac = 0;
    }

    // 3. Ammo & Bacta Crate resupply
    for (const crate of this.ammoCrates) {
      if (crate.cooldown > 0) crate.cooldown = Math.max(0, crate.cooldown - dt);
      if (crate.cooldown <= 0 && crate.pos.distanceTo(this.pos) < 3.0) {
        this.interactPrompt = `PRESS [${keyName}] RESUPPLY AMMO & BACTA`;
        if (inp.pressed('KeyF') || inp.padPressed(PAD.Y)) {
          crate.cooldown = 18;
          this.ammoState.sniper.reserve = ATTACHMENT_SPECS.sniper.maxReserve;
          this.ammoState.anti_armor.reserve = ATTACHMENT_SPECS.anti_armor.maxReserve;
          this.hp = Math.min(this.maxHp, this.hp + 45);
          this.shield = this.maxShield;
          this.game.audio.rcReload();
          this.game.audio.rcShieldSfx('recharge');
          this.setComms('DELTA-38 BOSS', 'Resupplied sniper cells, anti-armor rounds, and bacta.', '#6be6ff', 2.8);
        }
        return;
      }
    }

    // No context interactable nearby -> [F] cleanly toggles Katarn helmet flashlight!
    if (inp.pressed('KeyF')) {
      this.flashlightOn = !this.flashlightOn;
      this.game.audio.rcReload();
    }
  }

  private detonateBlastDoor(): void {
    if (this.blastDoorOpen) return;
    this.blastDoorOpen = true;
    this.breachChargePlanted = false;
    this.blastDoorBeacon.visible = false;
    this.blastDoorLeft.position.x = -5.6;
    this.blastDoorRight.position.x = 5.6;
    const blastPos = new THREE.Vector3(0, 2.5, -188);
    this.game.fx.explosion(blastPos, 2.1);
    this.game.audio.rcCrashImpact();
    this.addShake(0.65, 0.65);
    this.triggerVisorSplatter('carbon');
    this.setComms('RC-1262 SCORCH', 'BOOM! Now THAT is how you knock on a Separatist door!', '#ffbe48', 4.2);

    // Spawn Zone 4 Deep Hive Conduit Chamber defenders!
    if (!this.zone4Spawned) {
      this.zone4Spawned = true;
      this.spawnEnemy('b1', 3, new THREE.Vector3(-9, 0, -206));
      this.spawnEnemy('b1', 3, new THREE.Vector3(9, 0, -206));
      this.spawnEnemy('b2', 3, new THREE.Vector3(-5.5, 0, -218));
      this.spawnEnemy('b2', 3, new THREE.Vector3(5.5, 0, -218));
      this.spawnEnemy('geonosian', 3, new THREE.Vector3(-14, 0, -226));
      this.spawnEnemy('geonosian', 3, new THREE.Vector3(14, 0, -226));
    }
  }

  private updateZoneProgression(dt: number): void {
    // Breach charge countdown
    if (this.breachChargePlanted && !this.blastDoorOpen) {
      this.breachChargeT -= dt;
      if (this.breachChargeT <= 0) {
        this.detonateBlastDoor();
      }
    }

    // Track active zone based on player Z depth
    let newZone = 0;
    if (this.pos.z < -189) newZone = 3;
    else if (this.pos.z < -124) newZone = 2;
    else if (this.pos.z < -52) newZone = 1;

    if (newZone > this.lastCheckpointZone) {
      this.lastCheckpointZone = newZone;
      this.selfReviveLeft = 1; // Fresh clutch squad revive per zone checkpoint!
      // Refill 2 anti-armor & 5 sniper rounds on checkpoint advance
      this.ammoState.sniper.reserve = Math.min(ATTACHMENT_SPECS.sniper.maxReserve, this.ammoState.sniper.reserve + 5);
      this.ammoState.anti_armor.reserve = Math.min(ATTACHMENT_SPECS.anti_armor.maxReserve, this.ammoState.anti_armor.reserve + 2);

      if (newZone === 1) {
        this.setComms('RC-1140 FIXER', 'Entering Geonosian breeding catacombs. Pitch black ahead -- keep crossing beams on the ceiling!', '#58e884', 4.6);
      } else if (newZone === 2) {
        // Heavy Separatist Foundry Bridge battle escalates -> lift initial horror silence so combat music swells in!
        this.game.audio.setMusicOverride(null);
        this.setComms('RC-1207 SEV', 'Foundry bridge ahead! B2 Super Battle Droids on the catwalk - switch to Anti-Armor or Sniper!', '#ff5248', 4.8);
      } else if (newZone === 3) {
        this.game.audio.setMusicOverride(null);
        this.setComms('ADVISOR CC-01/425', 'Delta Squad, destroy all three Separatist Core Conduits to collapse hive power!', '#82e4ff', 5.0);
      }
    }
    this.zoneIndex = newZone;

    // Fade faint cave-mouth sandstorm echo to dead silence deep inside the hive catacombs
    const mouthWind = THREE.MathUtils.clamp((this.pos.z + 36) / 48, 0, 1) * 0.16;
    this.game.audio.sandstormWind(mouthWind, true);

    // Zone 2 second Geonosian ambush wave
    if (!this.zone2Wave2Spawned && this.pos.z < -82) {
      this.zone2Wave2Spawned = true;
      this.spawnEnemy('geonosian', 1, new THREE.Vector3(-6.0, 0, -102));
      this.spawnEnemy('geonosian', 1, new THREE.Vector3(6.0, 0, -106));
      this.spawnEnemy('geonosian', 1, new THREE.Vector3(-4.5, 0, -116));
      this.spawnEnemy('geonosian', 1, new THREE.Vector3(4.5, 0, -119));
      this.game.audio.rcGeonosianScreech(new THREE.Vector3(0, 2, -104));
      this.setComms('RC-1262 SCORCH', 'Bugs dropping from the ceiling! Use your wrist blade [V] if they get close!', '#ffbe48', 4.2);
    }

    // Zone 3 Foundry Bridge B1 + B2 Super Battle Droids spawn
    if (!this.zone3Spawned && this.pos.z < -118) {
      this.zone3Spawned = true;
      this.spawnEnemy('b1', 2, new THREE.Vector3(-2.6, 0, -142));
      this.spawnEnemy('b1', 2, new THREE.Vector3(2.8, 0, -148));
      this.spawnEnemy('b2', 2, new THREE.Vector3(0, 0, -156));
      this.spawnEnemy('b1', 2, new THREE.Vector3(-3.0, 0, -166));
      this.spawnEnemy('b2', 2, new THREE.Vector3(-2.2, 0, -176));
      this.spawnEnemy('b2', 2, new THREE.Vector3(2.4, 0, -178));
      this.spawnEnemy('b1', 2, new THREE.Vector3(0.4, 0, -182));
    }

    // Zone 4 reinforcement wave when first conduit drops
    const aliveConduits = this.conduits.filter((c) => c.alive).length;
    if (!this.zone4Wave2Spawned && aliveConduits <= 2 && this.zoneIndex === 3) {
      this.zone4Wave2Spawned = true;
      this.spawnEnemy('b2', 3, new THREE.Vector3(0, 0, -230));
      this.spawnEnemy('geonosian', 3, new THREE.Vector3(-13, 0, -218));
      this.spawnEnemy('geonosian', 3, new THREE.Vector3(13, 0, -218));
      this.spawnEnemy('b1', 3, new THREE.Vector3(-6, 0, -236));
      this.spawnEnemy('b1', 3, new THREE.Vector3(6, 0, -236));
      this.game.audio.rcGeonosianScreech(new THREE.Vector3(0, 3, -225));
      this.setComms('RC-1140 FIXER', 'Conduit down! Hostile reinforcements surging from the deep vents!', '#58e884', 4.2);
    }

    // All 3 Conduits destroyed -> Trigger Teaser Cliffhanger Finale!
    if (aliveConduits === 0 && this.phase === 'combat') {
      this.startCliffhangerFinale();
    }
  }

  private startCliffhangerFinale(): void {
    this.phase = 'finale';
    this.finaleT = 0;
    this.finaleRoared = false;
    this.cliffhangerAlpha = 0;
    this.viewmodelGroup.visible = false;
    this.queenGroup.visible = true;
    this.game.audio.setMusicOverride(null);
    this.game.audio.sandstormWind(0);
    this.addShake(0.75, 2.8);
    this.game.audio.rcCrashImpact();
    // Clear remaining minor enemies cleanly so the final reveal has pure dread
    for (const e of this.enemies) {
      if (e.alive) {
        e.alive = false;
        e.mesh.visible = false;
      }
    }
    this.setComms('RC-1140 FIXER', 'All three conduits neutralized! Wait... seismic spike off the charts below us!', '#58e884', 3.2);
  }

  private updateFinale(dt: number): void {
    this.finaleT += dt;
    const cam = this.game.camera;

    // Move camera steadily toward an atmospheric overlook facing the dark northern abyss
    const lookTarget = new THREE.Vector3(0, 6.2 + Math.min(4.2, this.finaleT * 0.9), -256);
    const camGoal = new THREE.Vector3(0, 2.3, -226);
    cam.position.lerp(camGoal, 1 - Math.exp(-2.2 * dt));
    const tremor = this.finaleT < 5.6 ? 0.12 + Math.sin(this.finaleT * 18) * 0.05 : 0;
    cam.position.x += (Math.random() - 0.5) * tremor;
    cam.position.y += (Math.random() - 0.5) * tremor;
    cam.lookAt(lookTarget);

    // Position Delta Squad flanking Boss looking up in awe at the chasm!
    this.squad[0]?.mesh.position.set(-3.4, 0, -231);
    this.squad[1]?.mesh.position.set(3.4, 0, -231);
    this.squad[2]?.mesh.position.set(-1.6, 0, -233);
    for (const s of this.squad) {
      s.mesh.rotation.y = Math.PI;
      if (s.rig) {
        s.rig.update(this.game.time, 'aim_rifle', dt, { headYaw: 0, headPitch: -0.34, rifleStyle: 'commando' });
        if (s.rifleProp) s.rig.alignTwoHandedProp(s.rifleProp, -1, 0.10);
      }
    }
    this.updateSquadBeams(dt, null);

    // Towering Hive Queen rises ominously out of the crimson abyss!
    const riseU = THREE.MathUtils.clamp((this.finaleT - 0.8) / 3.4, 0, 1);
    const easeRise = 1 - Math.pow(1 - riseU, 3);
    this.queenGroup.position.set(0, THREE.MathUtils.lerp(-14.5, -1.8, easeRise), -257 + Math.max(0, this.finaleT - 4.8) * 3.8);
    this.queenGroup.rotation.x = Math.sin(this.finaleT * 2.2) * 0.04;

    // Awakening swarm eyes blink open progressively across the ceiling shadows
    const litCount = Math.floor(THREE.MathUtils.clamp((this.finaleT - 1.2) / 2.8, 0, 1) * this.swarmEyes.length);
    for (let i = 0; i < this.swarmEyes.length; i++) {
      this.swarmEyes[i].visible = i < litCount;
    }

    if (this.finaleT > 2.3 && this.finaleT < 4.5 && this.commsSpeaker !== 'RC-1207 SEV') {
      this.setComms('RC-1207 SEV', 'Boss... what IS that thing rising from the pit?!', '#ff5248', 2.4);
    }
    if (this.finaleT > 4.2 && !this.finaleRoared) {
      this.finaleRoared = true;
      this.game.audio.rcQueenRoar();
      this.addShake(0.9, 1.5);
      this.setComms('RC-1262 SCORCH', 'Hive Queen! And the whole ceiling just woke up - Delta, lock and load!', '#ffbe48', 2.5);
    }

    // Atmospheric Republic Commando teaser blackout
    if (this.finaleT > 5.4) {
      this.cliffhangerAlpha = THREE.MathUtils.clamp((this.finaleT - 5.4) / 0.85, 0, 1);
    }

    if (this.finaleT >= 7.8 && !this.completed) {
      this.completed = true;
      this.phase = 'done';
      this.onComplete?.();
    }
  }

  // ------------------------------------------------------------------ Delta Squad AI
  private pickSquadCoverSlot(mateIdx: number, target: EnemyUnit | null): { boxIdx: number; pos: THREE.Vector3; peekSide: -1 | 1 } {
    const s = this.squad[mateIdx];
    const pFwdX = Math.sin(this.yaw);
    const pFwdZ = Math.cos(this.yaw);

    let bestIdx = -1;
    let bestScore = -1e9;
    let bestX = 0;
    let bestZ = 0;
    let bestPeek: -1 | 1 = s.preferredSide === -1 ? 1 : -1;

    for (let ci = 0; ci < this.coverBoxes.length; ci++) {
      const b = this.coverBoxes[ci];
      if (!b.isTacticalCover) continue;
      const midZ = (b.minZ + b.maxZ) * 0.5;
      if (!this.blastDoorOpen && (midZ < -188) !== (this.pos.z < -188)) continue;
      if (this.coverBox === b) continue;

      let taken = false;
      for (let oi = 0; oi < this.squad.length; oi++) {
        if (oi !== mateIdx && !this.squad[oi].down && this.squad[oi].coverIdx === ci) {
          taken = true;
          break;
        }
      }
      if (taken) continue;

      const slotX = (b.minX + b.maxX) * 0.5;
      const slotZ = b.maxZ + 0.72;
      const dxP = slotX - this.pos.x;
      const dzP = slotZ - this.pos.z;
      const distP = Math.hypot(dxP, dzP);
      if (distP < 2.8) continue;

      const fwdDot = distP > 0.01 ? (dxP * pFwdX + dzP * pFwdZ) / distP : 0;
      if (distP < 9.2 && fwdDot > 0.84) continue;

      // Keep squad within combat cohesion range of Boss
      if (dzP > 13.0 || dzP < -19.0) continue;

      const idealDz = this.squadOrder === 'form_up' ? 2.8 : -8.0;
      let score = 20 - Math.abs(dzP - idealDz) * 1.15;
      if (target && target.pos.z < b.minZ) score += 4.5;
      if (slotX * s.preferredSide > 0.4) score += 6.0;
      if (distP < 5.5) score -= (5.5 - distP) * 2.2;
      score -= s.pos.distanceTo(_v2.set(slotX, 0, slotZ)) * 0.25;
      if (ci === s.coverIdx) score += 1.5;

      if (score > bestScore) {
        bestScore = score;
        bestIdx = ci;
        bestX = slotX;
        bestZ = slotZ;
        bestPeek = slotX < 0 ? 1 : -1;
      }
    }

    if (bestIdx >= 0) {
      const outPos = new THREE.Vector3(bestX, 0, bestZ);
      this.clampToCavern(outPos, 0.55);
      return { boxIdx: bestIdx, pos: outPos, peekSide: bestPeek };
    }

    // Flank fallback well clear of Boss's firing corridor when all local cover boxes are behind or occupied
    const zOff = this.squadOrder === 'form_up' ? 2.4 + mateIdx * 1.5 : -3.8 - mateIdx * 2.2;
    const zGoal = THREE.MathUtils.clamp(this.pos.z + zOff, -242, 10);
    let halfW = 9.4;
    if (zGoal < -190) halfW = 16.5;
    else if (zGoal < -124) halfW = 4.05;
    else if (zGoal < -52) halfW = 6.9;

    const sideSign = s.preferredSide;
    const outPos = new THREE.Vector3(sideSign * (halfW - 1.25), 0, zGoal);
    const dxP = outPos.x - this.pos.x;
    const dzP = outPos.z - this.pos.z;
    const dP = Math.hypot(dxP, dzP);
    if (dP < 3.0) {
      outPos.x += sideSign * (3.2 - dP);
    }
    this.clampToCavern(outPos, 0.55);
    return { boxIdx: -1, pos: outPos, peekSide: sideSign < 0 ? 1 : -1 };
  }

  private updateSquad(dt: number): void {
    // Handle clutch Bacta-Revive when Boss is DBNO
    const tNow = this.game.time;
    if (this.playerDbno) {
      const savior = this.squad.find((s) => !s.down);
      if (!savior || this.selfReviveLeft <= 0) {
        if (!this.failed) {
          this.failed = true;
          this.phase = 'done';
          this.onComplete?.();
        }
        return;
      }
      savior.revivingBoss = true;
      _v1.copy(this.pos).sub(savior.pos);
      _v1.y = 0;
      const d = _v1.length();
      if (d > 1.7) {
        _v1.normalize();
        savior.pos.addScaledVector(_v1, 7.6 * dt);
        this.clampToCavern(savior.pos, 0.55);
        savior.yaw = dampAngle(savior.yaw, Math.atan2(_v1.x, _v1.z), 10.5, dt);
        savior.walkPhase += dt * 11;
        savior.mesh.position.set(savior.pos.x, savior.rig ? 0 : Math.abs(Math.sin(savior.walkPhase)) * 0.08, savior.pos.z);
        savior.mesh.rotation.y = savior.yaw;
        if (savior.rig) {
          savior.rig.update(tNow, 'sprint', dt, { headYaw: 0, headPitch: 0.1, rifleStyle: 'commando' });
          if (savior.rifleProp) savior.rig.alignTwoHandedProp(savior.rifleProp, -1, 0.13);
        }
      } else {
        savior.yaw = dampAngle(savior.yaw, Math.atan2(_v1.x, _v1.z), 9.0, dt);
        savior.mesh.rotation.y = savior.yaw;
        savior.mesh.position.set(savior.pos.x, savior.rig ? 0 : -0.35, savior.pos.z);
        if (savior.rig) {
          savior.rig.update(tNow, 'revive_kneel', dt, { headYaw: 0, headPitch: 0.35, rifleStyle: 'commando' });
          if (savior.rifleProp) savior.rig.alignOneHandedProp(savior.rifleProp, -1, 'sling_low');
        }
        this.reviveHoldFrac += dt / 1.85;
        if (this.reviveHoldFrac >= 1) {
          this.reviveHoldFrac = 0;
          this.selfReviveLeft = Math.max(0, this.selfReviveLeft - 1);
          this.playerDbno = false;
          this.hp = 75;
          this.shield = this.maxShield;
          savior.revivingBoss = false;
          savior.mesh.position.y = 0;
          this.game.audio.rcShieldSfx('recharge');
          this.game.fx.burst(this.pos.clone().setY(1.1), 0x48f0ff, 26, 4.5, { life: 0.5, gravity: 0 });
          this.setComms(`RC-${savior.code} ${savior.callsign}`, 'Get up, Boss! Bacta boost online - stay sharp!', savior.accent, 3.6);
        }
      }
      this.updateSquadBeams(dt, null);
      return;
    }

    const pFwdX = Math.sin(this.yaw);
    const pFwdZ = Math.cos(this.yaw);
    let boundingCount = 0;
    for (const stMate of this.squad) {
      if (!stMate.down && stMate.coverState === 'bounding') boundingCount++;
    }

    const squadTargets: (EnemyUnit | null)[] = [];
    for (let i = 0; i < this.squad.length; i++) {
      const s = this.squad[i];
      if (s.fireAnimT > 0) s.fireAnimT = Math.max(0, s.fireAnimT - dt);
      if (s.down) {
        squadTargets.push(null);
        s.beaconMesh.visible = true;
        s.beaconMesh.rotation.y += dt * 3.2;
        s.beaconMesh.position.y = 1.45 + Math.sin(tNow * 6) * 0.14;
        if (s.rig) {
          s.mesh.position.set(s.pos.x, 0, s.pos.z);
          s.mesh.rotation.set(0, s.yaw, 0);
          s.rig.update(tNow, 'dead', dt, { rifleStyle: 'commando' });
          if (s.rifleProp) s.rifleProp.visible = false;
        } else {
          s.mesh.position.set(s.pos.x, -0.42, s.pos.z);
          s.mesh.rotation.x = 0.25;
        }
        continue;
      }
      if (s.rifleProp) s.rifleProp.visible = true;
      if (s.engagingT > 0) s.engagingT -= dt;

      // Find nearest live hostile within engagement range
      let target: EnemyUnit | null = null;
      let bestDist = this.squadOrder === 'search_destroy' ? 38 : 26;
      for (const e of this.enemies) {
        if (!e.alive) continue;
        if (!this.blastDoorOpen && (e.pos.z < -188) !== (s.pos.z < -188)) continue;
        const d = e.pos.distanceTo(s.pos);
        if (d < bestDist) {
          bestDist = d;
          target = e;
        }
      }
      squadTargets.push(target);

      s.coverHoldT -= dt;
      s.peekTimer -= dt;

      const dxPl = s.pos.x - this.pos.x;
      const dzPl = s.pos.z - this.pos.z;
      const distPl = Math.hypot(dxPl, dzPl);
      const inPlayerSight = distPl > 0.05 && distPl < 7.8 && (dxPl * pFwdX + dzPl * pFwdZ) / distPl > 0.86;
      const playerTookMyCover = s.coverIdx >= 0 && this.coverBox === this.coverBoxes[s.coverIdx];
      const tooFarBehind = s.pos.z - this.pos.z > 12.5;
      const tooFarAhead = this.pos.z - s.pos.z > 16.5;
      const urgentMove = distPl < 2.35 || inPlayerSight || playerTookMyCover || tooFarBehind || tooFarAhead;

      if (urgentMove || (s.coverState !== 'bounding' && s.coverHoldT <= 0 && (boundingCount < 2 || distPl > 14))) {
        const nextSlot = this.pickSquadCoverSlot(i, target);
        const slotChanged =
          nextSlot.boxIdx !== s.coverIdx || s.coverPos.distanceTo(nextSlot.pos) > 1.8;
        if (slotChanged) {
          s.coverIdx = nextSlot.boxIdx;
          s.coverPos.copy(nextSlot.pos);
          s.peekSide = nextSlot.peekSide;
          s.coverState = 'bounding';
          s.coverHoldT = 2.6 + Math.random() * 1.4;
          boundingCount++;
        } else if (s.coverHoldT <= 0) {
          s.coverHoldT = 2.4 + Math.random() * 1.2;
        }
      }

      // Compute exact stand / peek target at assigned cover obstacle
      const goal = _v3.copy(s.coverPos);
      if (s.coverState !== 'bounding' && s.coverIdx >= 0 && s.coverIdx < this.coverBoxes.length) {
        const b = this.coverBoxes[s.coverIdx];
        if (s.peekTimer <= 0) {
          if (target) {
            if (s.coverState === 'peeking') {
              s.coverState = 'in_cover';
              s.peekTimer = 0.85 + Math.random() * 0.75;
            } else {
              s.coverState = 'peeking';
              s.peekTimer = 1.85 + Math.random() * 1.15;
            }
          } else {
            s.coverState = 'in_cover';
            s.peekTimer = 1.0;
          }
        }
        if (s.coverState === 'peeking') {
          const halfBoxW = (b.maxX - b.minX) * 0.5;
          goal.x = (b.minX + b.maxX) * 0.5 + s.peekSide * (halfBoxW + 0.45);
          goal.z = b.maxZ + 0.35;
          this.clampToCavern(goal, 0.55);
        } else {
          goal.copy(s.coverPos);
        }
      }

      const prevX = s.pos.x;
      const prevZ = s.pos.z;
      _v1.copy(goal).sub(s.pos);
      _v1.y = 0;
      const moveD = _v1.length();
      const isBounding = s.coverState === 'bounding';
      if (moveD > (isBounding ? 0.45 : 0.14)) {
        _v1.divideScalar(moveD);
        // Obstacle-corner avoidance steering while bounding between covers
        if (isBounding) {
          const probeX = s.pos.x + _v1.x * 1.05;
          const probeZ = s.pos.z + _v1.z * 1.05;
          for (let ci = 0; ci < this.coverBoxes.length; ci++) {
            if (ci === s.coverIdx) continue;
            const cb = this.coverBoxes[ci];
            if (probeX > cb.minX - 0.5 && probeX < cb.maxX + 0.5 && probeZ > cb.minZ - 0.5 && probeZ < cb.maxZ + 0.5) {
              const cx = (cb.minX + cb.maxX) * 0.5;
              const steerSign = s.pos.x >= cx ? 1 : -1;
              _v1.x += steerSign * 0.85;
              _v1.normalize();
              break;
            }
          }
        }
        const spd = isBounding ? (moveD > 6.5 ? 5.2 : 4.3) : 2.2;
        s.pos.addScaledVector(_v1, Math.min(moveD, spd * dt));
      } else if (isBounding) {
        s.coverState = 'in_cover';
        s.coverHoldT = 2.8 + Math.random() * 1.8;
        s.peekTimer = 0.65 + Math.random() * 0.7;
      }

      // Personal spacing so squadmates never stack on Boss or inside Boss's sights
      const dxAfter = s.pos.x - this.pos.x;
      const dzAfter = s.pos.z - this.pos.z;
      const dAfter = Math.hypot(dxAfter, dzAfter);
      if (dAfter < 2.15 && dAfter > 0.001) {
        const push = (2.15 - dAfter) * Math.min(1, dt * 8);
        s.pos.x += (dxAfter / dAfter) * push;
        s.pos.z += (dzAfter / dAfter) * push;
      }
      this.clampToCavern(s.pos, 0.55);

      const movedDist = Math.hypot(s.pos.x - prevX, s.pos.z - prevZ);
      const actualSpd = dt > 1e-4 ? movedDist / dt : 0;
      s.moveSpeed = damp(s.moveSpeed, actualSpd, 10, dt);

      s.walkPhase += dt * Math.max(4, s.moveSpeed * 1.8);
      s.mesh.position.set(s.pos.x, 0, s.pos.z);

      // Face travel heading while bounding, or lock onto active hostile once in position
      if (isBounding && movedDist > 0.01) {
        s.yaw = dampAngle(s.yaw, Math.atan2(_v1.x, _v1.z), 11.0, dt);
      } else if (target) {
        s.engagingT = 0.8;
        const ang = Math.atan2(target.pos.x - s.pos.x, target.pos.z - s.pos.z);
        s.yaw = dampAngle(s.yaw, ang, 10.5, dt);
        if (s.coverState === 'peeking' || s.coverIdx < 0) {
          s.fireCd -= dt;
          if (s.fireCd <= 0 && bestDist < 36) {
            s.fireCd = 0.36 + Math.random() * 0.42;
            s.fireAnimT = 0.22;
            s.rig?.triggerShootRecoil(0.9);
            const orig = s.pos.clone().setY(1.32);
            const dir = target.pos.clone().setY(1.15).sub(orig).normalize();
            dir.x += (Math.random() - 0.5) * 0.055;
            dir.y += (Math.random() - 0.5) * 0.035;
            dir.z += (Math.random() - 0.5) * 0.055;
            dir.normalize();
            this.fireProjectile(orig, dir, 72, true, 16, { color: 'cyan' });
            this.game.audio.rcBlaster(orig);
          }
        }
      } else {
        s.yaw = dampAngle(s.yaw, Math.PI, 5.5, dt);
      }
      s.mesh.rotation.set(0, s.yaw, 0);

      // Authentic cover crouch & corner-peek lean
      const wantTacticalCrouch = isBounding
        ? 0
        : s.coverState === 'in_cover'
          ? (target ? 0.78 : 0.28)
          : s.coverState === 'peeking'
            ? 0.26
            : 0;
      const wantTacticalLean = !isBounding && s.coverState === 'peeking' ? s.peekSide * 0.42 : 0;
      s.crouchBlend = damp(s.crouchBlend, wantTacticalCrouch, 7.5, dt);
      s.leanBlend = damp(s.leanBlend, wantTacticalLean, 7.5, dt);

      // Drive articulated Delta Squad skeleton + synced DC-17m rifle hands!
      if (s.rig) {
        let rigState: AutoRigState = 'idle';
        if (s.moveSpeed > 4.4) rigState = 'sprint';
        else if (s.moveSpeed > 0.45) rigState = 'walk';
        else if (s.fireAnimT > 0) rigState = 'shoot';
        else if (target && (s.coverState === 'peeking' || s.coverIdx < 0)) rigState = 'aim_rifle';
        const speedNorm =
          rigState === 'sprint'
            ? clamp(s.moveSpeed / 6.5, 0.6, 1)
            : rigState === 'walk'
              ? clamp(s.moveSpeed / 4.2, 0.25, 0.95)
              : 0;
        s.rig.update(tNow, rigState, dt, {
          headYaw: s.beamYaw,
          headPitch: s.beamPitch,
          rifleStyle: 'commando',
          moveSpeed01: speedNorm,
          crouch01: s.crouchBlend,
          lean: s.leanBlend,
        });
        if (s.rifleProp) {
          if (s.rig.isSignaling()) {
            s.rig.alignOneHandedProp(s.rifleProp, -1, 'one_hand_ready');
          } else {
            s.rig.alignTwoHandedProp(s.rifleProp, -1, 0.13);
          }
        }
      }

      // Slow passive health recovery when taking cover out of danger
      if ((!target || s.coverState === 'in_cover') && s.hp < s.maxHp) {
        s.hp = Math.min(s.maxHp, s.hp + 4.5 * dt);
      }
    }

    this.updateSquadBeams(dt, squadTargets);
  }

  /**
   * Animate crossing volumetric helmet flashlights for Fixer, Sev, and Scorch.
   * When engaging threats, beams lock smoothly onto enemies; when advancing through the pitch-black
   * catacombs, each commando pans naturally across cave walls, ceiling ribs, and egg clutches.
   */
  private updateSquadBeams(dt: number, targets: (EnemyUnit | null)[] | null): void {
    const t = this.game.time;
    const smooth = 1 - Math.exp(-5.2 * dt);
    const inDarkCave = this.zoneIndex <= 1;

    for (let i = 0; i < this.squad.length; i++) {
      const s = this.squad[i];
      const beamMat = s.beamMesh.material as THREE.ShaderMaterial;
      beamMat.uniforms.uTime.value = t;

      const visible = s.mesh.visible && this.phase !== 'done';
      s.beamPivot.visible = visible;
      if (!visible) {
        RC_CAVE_BEAM_UNIFORMS.uBeamPow.value[i + 1] = 0;
        continue;
      }

      const tgt = targets ? targets[i] ?? null : null;
      let goalYawOff = 0;
      let goalPitch = 0;
      let beamPow = inDarkCave ? 1.15 : 0.72;

      if (s.down) {
        goalYawOff = Math.sin(t * 1.4 + s.beamSeed) * 0.15;
        goalPitch = 0.58;
        const flicker = Math.sin(t * 27 + s.beamSeed) > -0.35 ? 1 : 0.2;
        beamPow = 0.34 * flicker;
      } else if (tgt && tgt.alive) {
        // Lock volumetric helmet beam directly onto target Geonosian / B2 / B1!
        const dx = tgt.pos.x - s.pos.x;
        const dz = tgt.pos.z - s.pos.z;
        const horiz = Math.max(0.5, Math.hypot(dx, dz));
        const dy = (tgt.pos.y + tgt.height * 0.65) - (s.pos.y + 1.66);
        const worldAng = Math.atan2(dx, dz);
        let relYaw = worldAng - s.yaw;
        while (relYaw > Math.PI) relYaw -= Math.PI * 2;
        while (relYaw < -Math.PI) relYaw += Math.PI * 2;
        goalYawOff = THREE.MathUtils.clamp(relYaw, -0.65, 0.65);
        goalPitch = THREE.MathUtils.clamp(-Math.atan2(dy, horiz), -0.52, 0.42);
        beamPow = inDarkCave ? 1.35 : 0.88;
      } else {
        // Dramatic crossing patrol sweeps across dark cave walls, ceiling ribs, and egg clutches!
        if (i === 0) {
          // Sev (left flank): sweeps across right wall, mid-corridor & upper shadows
          goalYawOff = -0.22 + Math.sin(t * 0.76 + s.beamSeed) * 0.46;
          goalPitch = -0.10 + Math.sin(t * 0.52 + 0.8) * 0.24;
        } else if (i === 1) {
          // Fixer (right flank): sweeps high across ceiling ribs, stalactites & left alcoves
          goalYawOff = 0.24 + Math.sin(t * 0.68 + s.beamSeed) * 0.48;
          goalPitch = -0.24 + Math.cos(t * 0.48 + 1.9) * 0.22;
        } else {
          // Scorch (point): sweeps across floor egg clutches, dark corners & forward crevices
          goalYawOff = Math.cos(t * 0.84 + s.beamSeed) * 0.54;
          goalPitch = 0.04 + Math.sin(t * 0.62 + 3.1) * 0.20;
        }
      }

      s.beamYaw = THREE.MathUtils.lerp(s.beamYaw, goalYawOff, smooth);
      s.beamPitch = THREE.MathUtils.lerp(s.beamPitch, goalPitch, smooth);
      // When mounted onto animated head bone, head already rotates by beamYaw/beamPitch; zero local double-rotation!
      if (s.rig?.head && s.beamPivot.parent === s.rig.head) {
        s.beamPivot.rotation.set(0, 0, 0);
      } else {
        s.beamPivot.rotation.set(s.beamPitch, s.beamYaw, 0, 'YXZ');
      }

      beamMat.uniforms.uOpacity.value = (inDarkCave ? 0.085 : 0.035) * Math.min(1.0, beamPow);
      (s.beamLampSprite.material as THREE.SpriteMaterial).opacity = s.down ? 0.10 : 0.34;

      s.mesh.updateMatrixWorld(true);
      s.beamPivot.getWorldPosition(s.beamWorldOrigin);
      s.beamWorldDir.set(0, 0, 1).applyQuaternion(s.beamPivot.getWorldQuaternion(_q1)).normalize();

      RC_CAVE_BEAM_UNIFORMS.uBeamPos.value[i + 1].copy(s.beamWorldOrigin);
      RC_CAVE_BEAM_UNIFORMS.uBeamDir.value[i + 1].copy(s.beamWorldDir);
      RC_CAVE_BEAM_UNIFORMS.uBeamPow.value[i + 1] = beamPow;
    }
  }

  // ------------------------------------------------------------------ Enemy AI (B1, B2, Geonosian Zombie)
  private updateEnemies(dt: number): void {
    const tNow = this.game.time;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (!e.alive) {
        e.deathT += dt;
        if (e.b1Rig) {
          e.b1Rig.update(tNow, 'dead', dt);
          if (e.blasterProp) e.blasterProp.visible = false;
        } else if (e.autoRig) {
          e.autoRig.update(tNow, 'dead', dt, { rifleStyle: e.kind === 'b2' ? 'heavy_wrist' : 'feral' });
        } else {
          e.mesh.rotation.x = THREE.MathUtils.lerp(e.mesh.rotation.x, -Math.PI * 0.48, 1 - Math.exp(-8 * dt));
          e.mesh.position.y = Math.max(-0.2, e.mesh.position.y - dt * 0.9);
        }
        if (e.deathT > 7.5) {
          this.worldGroup.remove(e.mesh);
          this.enemies.splice(i, 1);
        }
        continue;
      }

      if (e.hitFlashT > 0) e.hitFlashT = Math.max(0, e.hitFlashT - dt);
      if (e.attackAnimT > 0) e.attackAnimT = Math.max(0, e.attackAnimT - dt);

      // Only wake up enemies when player is in range (same side of blast door)
      if (!this.blastDoorOpen && (e.pos.z < -188) !== (this.pos.z < -188)) continue;
      const distPlayer = e.pos.distanceTo(this.pos);
      if (distPlayer > 54) continue;

      // Choose target (Boss or nearest standing Delta squadmate)
      let targetPos = this.pos;
      let targetMate: SquadMate | null = null;
      let targetDist = distPlayer;
      if (this.playerDbno) targetDist = 999;
      for (const s of this.squad) {
        if (s.down) continue;
        const d = e.pos.distanceTo(s.pos);
        if (d < targetDist * 0.85) {
          targetDist = d;
          targetPos = s.pos;
          targetMate = s;
        }
      }

      _v1.copy(targetPos).sub(e.pos);
      _v1.y = 0;
      const dist = _v1.length();
      if (dist > 0.01) _v1.divideScalar(dist);
      const turnRate = e.kind === 'geonosian' ? 11.5 : e.kind === 'b2' ? 5.2 : 8.2;
      e.yaw = dampAngle(e.yaw, Math.atan2(_v1.x, _v1.z), turnRate, dt);

      e.aiTimer -= dt;
      if (e.aiTimer <= 0) {
        e.aiTimer = 1.4 + Math.random() * 1.6;
        e.strafeDir = -e.strafeDir;
      }

      if (e.kind === 'geonosian') {
        // Ferocious winged melee crawler/lunger!
        e.screechCd -= dt;
        if (e.screechCd <= 0 && dist < 24) {
          e.screechCd = 3.5 + Math.random() * 4;
          this.game.audio.rcGeonosianScreech(e.pos);
        }
        const spd = dist < 10 ? 5.8 : 4.4;
        const moving = dist > 1.75;
        if (moving) {
          const sx = -_v1.z * e.strafeDir * 0.25;
          const sz = _v1.x * e.strafeDir * 0.25;
          e.pos.x += (_v1.x + sx) * spd * dt;
          e.pos.z += (_v1.z + sz) * spd * dt;
          this.clampToCavern(e.pos, e.radius);
          e.walkPhase += dt * 9.5;
        }
        e.lungeCd -= dt;
        if (dist < 2.25 && e.lungeCd <= 0) {
          e.lungeCd = 1.35;
          e.attackAnimT = 0.68;
          this.game.audio.rcGeonosianScreech(e.pos);
          if (targetMate) {
            this.damageSquadMate(targetMate, 18);
          } else {
            this.damagePlayer(18, e.pos, 'ichor');
          }
        }
        if (e.autoRig) {
          e.mesh.position.set(e.pos.x, 0, e.pos.z);
          e.mesh.rotation.set(0, e.yaw, 0);
          const gState: AutoRigState = e.attackAnimT > 0 ? 'attack' : e.hitFlashT > 0 ? 'hit' : moving ? (dist < 10 ? 'sprint' : 'walk') : 'idle';
          e.autoRig.update(tNow, gState, dt, { rifleStyle: 'feral' });
        } else {
          e.mesh.position.set(e.pos.x, Math.abs(Math.sin(e.walkPhase)) * 0.14, e.pos.z);
          e.mesh.rotation.set(0.18, e.yaw, Math.sin(e.walkPhase) * 0.08);
        }
      } else {
        // B1 Battle Droid / B2 Super Battle Droid ranged tactics
        const idealDist = e.kind === 'b2' ? 11 : 16;
        const spd = e.kind === 'b2' ? 2.3 : 3.2;
        let moveX = 0;
        let moveZ = 0;
        if (dist > idealDist + 4) {
          moveX = _v1.x;
          moveZ = _v1.z;
        } else if (dist < idealDist - 5) {
          moveX = -_v1.x * 0.6;
          moveZ = -_v1.z * 0.6;
        }
        moveX += -_v1.z * e.strafeDir * 0.55;
        moveZ += _v1.x * e.strafeDir * 0.55;
        const moveMag = Math.hypot(moveX, moveZ);
        e.pos.x += moveX * spd * dt;
        e.pos.z += moveZ * spd * dt;
        this.clampToCavern(e.pos, e.radius);
        e.walkPhase += dt * (e.kind === 'b2' ? 4.4 : 6.2);
        if (e.fireAnimT > 0) e.fireAnimT = Math.max(0, e.fireAnimT - dt);

        if (e.b1Rig) {
          e.mesh.position.set(e.pos.x, 0, e.pos.z);
          e.mesh.rotation.set(0, e.yaw, 0);
          const b1St: B1PoseState = e.hitFlashT > 0 ? 'hit' : e.fireAnimT > 0 ? 'shoot' : moveMag > 0.15 ? 'walk' : 'aim_rifle';
          e.b1Rig.update(tNow, b1St, dt);
          if (e.blasterProp) e.b1Rig.alignBlasterProp(e.blasterProp);
        } else if (e.autoRig) {
          e.mesh.position.set(e.pos.x, 0, e.pos.z);
          e.mesh.rotation.set(0, e.yaw, 0);
          const b2St: AutoRigState = e.hitFlashT > 0 ? 'hit' : e.fireAnimT > 0 ? 'shoot' : moveMag > 0.15 ? 'walk' : 'aim_rifle';
          e.autoRig.update(tNow, b2St, dt, { rifleStyle: 'heavy_wrist' });
        } else if (e.kind === 'b2') {
          const stomp = Math.abs(Math.sin(e.walkPhase)) * 0.075;
          const swayZ = Math.sin(e.walkPhase) * 0.055;
          const recoilKick = e.fireAnimT > 0 ? Math.sin((e.fireAnimT / 0.28) * Math.PI) * (e.lastShotRocket ? -0.18 : -0.09) : 0;
          e.mesh.position.set(e.pos.x, stomp, e.pos.z);
          e.mesh.rotation.set(recoilKick, e.yaw + (e.fireAnimT > 0 ? -0.08 : 0), swayZ);
        } else {
          e.mesh.position.set(e.pos.x, Math.abs(Math.sin(e.walkPhase)) * 0.05, e.pos.z);
          e.mesh.rotation.set(0, e.yaw, 0);
        }

        e.fireCd -= dt;
        if (e.fireCd <= 0 && dist < 38) {
          const orig = e.pos.clone().setY(e.kind === 'b2' ? 1.42 : 1.24);
          const aimAt = targetPos.clone().setY(1.22);
          const dir = aimAt.sub(orig).normalize();
          const err = e.kind === 'b2' ? 0.045 : 0.075;
          dir.x += (Math.random() - 0.5) * err;
          dir.y += (Math.random() - 0.5) * err * 0.6;
          dir.z += (Math.random() - 0.5) * err;
          dir.normalize();

          if (e.kind === 'b2') {
            const shootRocket = Math.random() < 0.24 && dist > 10;
            e.fireCd = shootRocket ? 2.4 : 1.05 + Math.random() * 0.5;
            e.fireAnimT = 0.28;
            e.lastShotRocket = shootRocket;
            e.autoRig?.triggerShootRecoil(shootRocket ? 1.35 : 0.85);
            this.game.audio.rcB2Cannon(orig, shootRocket);
            this.game.fx.burst(orig, shootRocket ? 0xff9838 : 0xff3c28, 6, 3.2, { life: 0.16 });
            this.fireProjectile(orig, dir, shootRocket ? 26 : 54, false, shootRocket ? 28 : 13, {
              isRocket: shootRocket,
              splash: shootRocket ? 4.2 : 0,
              color: shootRocket ? 'orange' : 'red',
            });
          } else {
            e.fireCd = 1.25 + Math.random() * 0.9;
            e.fireAnimT = 0.22;
            e.b1Rig?.triggerShootRecoil(0.9);
            this.game.audio.rcBlaster(orig);
            this.fireProjectile(orig, dir, 48, false, 8, { color: 'red' });
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------ Projectiles & Damage
  private updateProjectiles(dt: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= dt;
      if (pr.life <= 0) {
        this.removeProjectile(i);
        continue;
      }
      _v2.copy(pr.pos);
      if (pr.isGrenade) {
        pr.vel.y -= 11.5 * dt;
      }
      pr.pos.addScaledVector(pr.vel, dt);
      pr.mesh.position.copy(pr.pos);

      let hit = false;
      if (pr.fromPlayer) {
        // Test against Blast Door if closed
        if (
          !this.blastDoorOpen &&
          pr.pos.z <= -187.1 &&
          pr.pos.z >= -189.2 &&
          Math.abs(pr.pos.x) < 4.2 &&
          pr.pos.y < 6.2
        ) {
          hit = true;
          if (pr.isGrenade) {
            this.blastDoorHp -= pr.damage;
            this.game.fx.explosion(pr.pos, 1.3);
            this.game.audio.rcCrashImpact();
            if (this.blastDoorHp <= 0) {
              this.detonateBlastDoor();
            }
          }
        }

        // Test against Zone 4 Core Conduits
        if (!hit) {
          for (const c of this.conduits) {
            if (!c.alive) continue;
            _v3.copy(c.pos).setY(3.2);
            if (distPointSeg3(_v3, _v2, pr.pos).d < 2.25 && pr.pos.y < 6.6) {
              hit = true;
              this.damageConduit(c, pr.damage, pr.pos);
              break;
            }
          }
        }

        // Test against enemies
        if (!hit) {
          for (const e of this.enemies) {
            if (!e.alive) continue;
            _v3.copy(e.pos).setY(e.height * 0.56);
            if (distPointSeg3(_v3, _v2, pr.pos).d < e.radius + (pr.isGrenade ? 0.55 : 0.34)) {
              hit = true;
              const isHead = pr.pos.y > e.height * 0.72;
              this.damageEnemy(e, isHead ? pr.damage * 1.65 : pr.damage, pr.pos, isHead, false);
              break;
            }
          }
        }
      } else {
        // Enemy bolt/rocket vs Player & Squad (tucked behind low cover reduces incoming hit probability & profile!)
        if (!this.playerDbno) {
          const torsoY = this.pos.y + Math.max(0.55, this.curEyeH - 0.42);
          _v3.copy(this.pos).setY(torsoY);
          const hitRad = this.coverBox && !this.aiming ? 0.48 : this.crouched ? 0.58 : 0.72;
          if (distPointSeg3(_v3, _v2, pr.pos).d < hitRad) {
            const tuckedBehindCover = !!this.coverBox && !this.aiming;
            if (tuckedBehindCover && Math.random() < 0.65) {
              // Deflected off cover rim with sparks while Boss stays tucked down!
              hit = true;
              this.game.fx.burst(pr.pos, 0xffaa58, 6, 4.5, { life: 0.22 });
            } else {
              hit = true;
              this.damagePlayer(pr.damage, _v2, 'carbon');
            }
          }
        }
        if (!hit) {
          for (const s of this.squad) {
            if (s.down) continue;
            _v3.copy(s.pos).setY(1.1);
            if (distPointSeg3(_v3, _v2, pr.pos).d < 0.68) {
              hit = true;
              this.damageSquadMate(s, pr.damage * 0.72);
              break;
            }
          }
        }
      }

      if (!hit && this.hitWorldWall(pr.pos)) {
        hit = true;
      }

      if (hit) {
        if (pr.splashRadius > 0) {
          this.triggerSplashExplosion(pr.pos, pr.splashRadius, pr.damage, pr.fromPlayer);
        } else {
          this.game.fx.burst(pr.pos, pr.fromPlayer ? 0x62f2ff : 0xff5a38, 8, 5, { life: 0.25 });
        }
        this.removeProjectile(i);
      }
    }
  }

  private removeProjectile(idx: number): void {
    const pr = this.projectiles[idx];
    this.worldGroup.remove(pr.mesh);
    this.projectiles.splice(idx, 1);
  }

  private triggerSplashExplosion(center: THREE.Vector3, radius: number, damage: number, fromPlayer: boolean): void {
    this.game.fx.explosion(center, radius * 0.26);
    this.game.audio.rcCrashImpact();
    const dPlayer = center.distanceTo(this.pos);
    if (dPlayer < 16) {
      this.addShake(Math.max(0.18, (1 - dPlayer / 16) * 0.52), 0.35);
    }
    if (fromPlayer) {
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const d = e.pos.distanceTo(center);
        if (d < radius) {
          this.damageEnemy(e, damage * (1 - d / (radius * 1.2)), e.pos.clone().setY(1.1), true, false);
        }
      }
      for (const c of this.conduits) {
        if (!c.alive) continue;
        if (c.pos.distanceTo(center) < radius + 1.8) {
          this.damageConduit(c, damage * 0.9, center);
        }
      }
      if (!this.blastDoorOpen && Math.abs(center.z - -188) < radius && Math.abs(center.x) < 5) {
        this.blastDoorHp -= damage;
        if (this.blastDoorHp <= 0) this.detonateBlastDoor();
      }
    } else if (!this.playerDbno && dPlayer < radius) {
      this.damagePlayer(damage * (1 - dPlayer / (radius * 1.2)), center, 'carbon');
    }
  }

  private damageEnemy(e: EnemyUnit, amount: number, hitPos: THREE.Vector3, crit: boolean, melee: boolean): void {
    e.hp -= amount;
    e.hitFlashT = 0.20;
    e.b1Rig?.triggerHit();
    e.autoRig?.triggerHit();
    this.hitMarkerT = 0.16;
    this.hitMarkerCrit = crit;

    const sparkCol = e.kind === 'geonosian' ? 0x62ff58 : 0xffb848;
    this.game.fx.burst(hitPos, sparkCol, melee ? 22 : 12, melee ? 6.5 : 4.5, { life: 0.32 });

    if (e.hp <= 0 && e.alive) {
      e.alive = false;
      this.kills++;
      this.game.fx.burst(e.pos.clone().setY(1.1), sparkCol, 26, 7, { life: 0.48 });
      if (e.kind === 'b2') {
        this.game.fx.explosion(e.pos.clone().setY(1.2), 0.85);
      }
      if (melee || e.pos.distanceTo(this.pos) < 3.6) {
        this.triggerVisorSplatter(e.kind === 'geonosian' ? 'ichor' : 'carbon');
      }
      if (this.kills === 5) {
        this.setComms('RC-1207 SEV', 'Crash rim clear. Push through the glowing arch into the catacombs.', '#ff5248', 3.8);
      }
    }
  }

  private damageConduit(c: CoreConduit, amount: number, hitPos: THREE.Vector3): void {
    c.hp -= amount;
    this.hitMarkerT = 0.16;
    this.hitMarkerCrit = true;
    this.game.fx.burst(hitPos, 0xff9238, 16, 6, { life: 0.32 });
    if (c.hp <= 0 && c.alive) {
      c.alive = false;
      const mat = c.coreMesh.material as THREE.MeshStandardMaterial;
      mat.color.setHex(0x1a1a1a);
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0;
      this.game.fx.explosion(c.pos.clone().setY(3.0), 1.9);
      this.game.audio.rcCrashImpact();
      this.addShake(0.55, 0.55);
    }
  }

  private damagePlayer(amount: number, fromPos: THREE.Vector3, splatter: 'ichor' | 'carbon'): void {
    if (this.playerDbno || this.phase !== 'combat') return;
    this.shieldDelayT = 3.8;
    this.shieldRecharging = false;

    // Directional hit indicator relative to player yaw (clockwise from screen top)
    const dx = fromPos.x - this.pos.x;
    const dz = fromPos.z - this.pos.z;
    const worldAng = Math.atan2(dx, dz);
    this.damageDirAngle = this.yaw - worldAng;
    this.damageDirT = 0.65;

    let rem = amount;
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, rem);
      this.shield -= absorbed;
      rem -= absorbed;
      this.game.audio.rcShieldSfx(this.shield <= 20 ? 'low' : 'hit');
    }
    if (rem > 0) {
      this.hp = Math.max(0, this.hp - rem);
      this.game.hud.hurt();
      this.addShake(0.24, 0.2);
      if (splatter === 'ichor' || Math.random() < 0.35) {
        this.triggerVisorSplatter(splatter);
      }
    }
    this.game.input.rumble(110, 0.5, 0.45);

    if (this.hp <= 0) {
      this.downs++;
      this.playerDbno = true;
      this.coverBox = null;
      this.crouched = false;
      this.reviveHoldFrac = 0;
      const savior = this.squad.find((s) => !s.down);
      if (savior && this.selfReviveLeft > 0) {
        this.setComms(`RC-${savior.code} ${savior.callsign}`, 'Boss is down! Hold on, coming in with bacta!', savior.accent, 3.8);
      } else {
        this.failed = true;
        this.phase = 'done';
        this.onComplete?.();
      }
    }
  }

  private damageSquadMate(s: SquadMate, amount: number): void {
    if (s.down) return;
    s.hp = Math.max(0, s.hp - amount);
    if (s.hp <= 0) {
      s.down = true;
      s.beaconMesh.visible = true;
      this.setComms(`RC-${s.code} ${s.callsign}`, 'Agh - taking heavy fire! Need bacta revive, Boss!', s.accent, 4.4);
    }
  }

  private triggerVisorSplatter(color: 'ichor' | 'carbon'): void {
    this.splatterColor = color;
    this.splatterAlpha = 1.0;
    this.wiperT = 0;
    this.wiperDelayT = 0.85;
  }

  // ------------------------------------------------------------------ Camera, Lights & Viewmodel Sync
  private syncCameraPose(dt = 0.016): void {
    const cam = this.game.camera;
    const eyeH = this.playerDbno ? 0.48 : this.curEyeH;
    const bobY = !this.playerDbno && this.grounded ? Math.sin(this.bobPhase * 2) * 0.032 * (1 - this.adsBlend * 0.7) : 0;
    const shEnv = this.shakeT > 0 ? Math.min(1, this.shakeT * 3) * this.shakeMag : 0;
    const shX = shEnv > 0.001 ? Math.sin(this.elapsed * 32) * shEnv * 0.09 : 0;
    const shY = shEnv > 0.001 ? Math.cos(this.elapsed * 27) * shEnv * 0.09 : 0;
    const peekX = this.coverTangent.x * this.coverEdgePeek * 0.34;
    const peekZ = this.coverTangent.z * this.coverEdgePeek * 0.34;

    cam.position.set(this.pos.x + peekX + shX, this.pos.y + eyeH + bobY + shY, this.pos.z + peekZ);

    _camEuler.set(
      THREE.MathUtils.clamp(this.pitch + this.recoilPitch, -1.35, 1.35),
      this.yaw + Math.PI, // Three.js camera looks down -Z when rotation.y = 0; yaw = PI faces -Z!
      this.playerDbno ? 0.34 : shEnv * Math.sin(this.elapsed * 24) * 0.024,
      'YXZ',
    );
    cam.quaternion.setFromEuler(_camEuler);

    const targetFov = this.aiming ? (this.attachment === 'sniper' ? 24 : 46) : 72;
    if (Math.abs(cam.fov - targetFov) > 0.05) {
      const kFov = dt > 0 ? 1 - Math.exp(-14 * dt) : 1;
      cam.fov = THREE.MathUtils.lerp(cam.fov, targetFov, kFov);
      cam.updateProjectionMatrix();
    }
  }

  private updateViewmodel(dt: number): void {
    const cam = this.game.camera;
    this.viewmodelGroup.visible = this.phase === 'combat' && !this.playerDbno && !(this.aiming && this.attachment === 'sniper');
    if (!this.viewmodelGroup.visible) {
      this.vmPrevYaw = this.yaw;
      this.vmPrevPitch = this.pitch;
      return;
    }

    this.viewmodelGroup.position.copy(cam.position);
    this.viewmodelGroup.quaternion.copy(cam.quaternion);

    const tNow = this.game.time;
    const adsInv = 1 - this.adsBlend;
    if (this.vmSwapT > 0) this.vmSwapT = Math.max(0, this.vmSwapT - dt);

    // 1. Weighted camera-turn rotational weapon inertia/lag with smooth spring recovery
    const dYaw = dt > 1e-4 ? clamp(wrapAngle(this.yaw - this.vmPrevYaw) / dt, -6.5, 6.5) : 0;
    const dPitch = dt > 1e-4 ? clamp((this.pitch - this.vmPrevPitch) / dt, -5.5, 5.5) : 0;
    this.vmPrevYaw = this.yaw;
    this.vmPrevPitch = this.pitch;

    const inertiaScale = 1 - this.adsBlend * 0.74;
    const targetSwayYaw = clamp(-dYaw * 0.022 * inertiaScale, -0.095, 0.095);
    const targetSwayPitch = clamp(-dPitch * 0.018 * inertiaScale, -0.075, 0.075);
    const springK = 140;
    const springD = 18;
    const stepDt = Math.min(dt, 0.033);
    this.vmSwayVelYaw += ((targetSwayYaw - this.vmSwayYaw) * springK - this.vmSwayVelYaw * springD) * stepDt;
    this.vmSwayVelPitch += ((targetSwayPitch - this.vmSwayPitch) * springK - this.vmSwayVelPitch * springD) * stepDt;
    this.vmSwayYaw = clamp(this.vmSwayYaw + this.vmSwayVelYaw * stepDt, -0.11, 0.11);
    this.vmSwayPitch = clamp(this.vmSwayPitch + this.vmSwayVelPitch * stepDt, -0.09, 0.09);

    // 2. Smooth sprint low-ready canted tuck blend
    const wantSprintTuck = this.vmSprinting && this.reloadT <= 0 && this.meleeT <= 0 && this.vmSwapT <= 0 ? 1 : 0;
    this.vmSprintBlend = damp(this.vmSprintBlend, wantSprintTuck, 10.5, dt);
    const spB = this.vmSprintBlend;

    // 3. Subtle idle breathing figure-8 sway (reduced 85% in ADS) + walk/sprint bob
    const hSpeed = Math.hypot(this.vel.x, this.vel.z);
    const moveBlend = clamp(hSpeed / 4.2, 0, 1);
    const breathScale = (1 - this.adsBlend * 0.85) * (1 - spB * 0.45);
    const idleX = Math.sin(tNow * 1.45) * 0.0052 * breathScale;
    const idleY = Math.sin(tNow * 2.90) * 0.0034 * breathScale;
    const idleRoll = Math.cos(tNow * 1.45) * 0.014 * breathScale;

    const bobScale = (1 - this.adsBlend * 0.82) * moveBlend;
    const bobX = Math.cos(this.bobPhase) * (0.012 + 0.010 * spB) * bobScale;
    const bobY = (0.5 - 0.5 * Math.cos(this.bobPhase * 2)) * (0.013 + 0.010 * spB) * bobScale;
    const bobRoll = Math.sin(this.bobPhase) * (0.022 + 0.035 * spB) * bobScale;

    // 4. Multi-phase DC-17m reload choreography (cant tilt -> mag drop pulse -> firm mag slap -> bolt settle)
    let rldX = 0;
    let rldY = 0;
    let rldZ = 0;
    let rldRx = 0;
    let rldRy = 0;
    let rldRz = 0;
    if (this.reloadT > 0) {
      const p = clamp(1 - this.reloadT / Math.max(0.1, this.reloadDur), 0, 1);
      const s01 = (a: number, b: number, x: number) => {
        const u = clamp((x - a) / Math.max(0.001, b - a), 0, 1);
        return u * u * (3 - 2 * u);
      };
      if (p < 0.22) {
        // Phase 1: Cant rifle inward exposing magazine well
        const k = s01(0, 0.22, p);
        rldX = -0.03 * k;
        rldY = -0.065 * k;
        rldZ = 0.02 * k;
        rldRx = -0.26 * k;
        rldRy = 0.14 * k;
        rldRz = 0.56 * k;
      } else if (p < 0.54) {
        // Phase 2: Mag eject & drop pulse
        const k = s01(0.22, 0.54, p);
        const dropPulse = Math.sin(k * Math.PI);
        rldX = -0.03 - 0.02 * dropPulse;
        rldY = -0.065 - 0.075 * dropPulse;
        rldZ = 0.02 + 0.025 * dropPulse;
        rldRx = -0.26 - 0.22 * dropPulse;
        rldRy = 0.14;
        rldRz = 0.56 + 0.14 * dropPulse;
      } else if (p < 0.80) {
        // Phase 3: Firm magazine slap upward lock impulse
        const k = s01(0.54, 0.80, p);
        const slap = Math.sin(clamp((p - 0.58) / 0.16, 0, 1) * Math.PI);
        rldX = THREE.MathUtils.lerp(-0.03, -0.015, k);
        rldY = THREE.MathUtils.lerp(-0.065, -0.025, k) + slap * 0.042;
        rldZ = THREE.MathUtils.lerp(0.02, 0.01, k) - slap * 0.018;
        rldRx = THREE.MathUtils.lerp(-0.26, -0.10, k) + slap * 0.16;
        rldRy = THREE.MathUtils.lerp(0.14, 0.05, k);
        rldRz = THREE.MathUtils.lerp(0.56, 0.24, k) - slap * 0.08;
      } else {
        // Phase 4: Bolt/charge settle & crisp return to ready
        const k = s01(0.80, 1.0, p);
        const boltKick = Math.sin(clamp((p - 0.82) / 0.12, 0, 1) * Math.PI);
        rldX = -0.015 * (1 - k);
        rldY = -0.025 * (1 - k) - boltKick * 0.008;
        rldZ = 0.01 * (1 - k) + boltKick * 0.026;
        rldRx = -0.10 * (1 - k) + boltKick * 0.07;
        rldRy = 0.05 * (1 - k);
        rldRz = 0.24 * (1 - k);
      }
    }

    // 5. Snappy attachment-swap animation (quick dip + mechanical lock-in click rise)
    let swapY = 0;
    let swapZ = 0;
    let swapRx = 0;
    let swapRz = 0;
    if (this.vmSwapT > 0) {
      const su = clamp(1 - this.vmSwapT / this.vmSwapDur, 0, 1);
      if (su < 0.45) {
        const d = Math.sin((su / 0.45) * Math.PI * 0.5);
        swapY = -0.14 * d;
        swapZ = 0.04 * d;
        swapRx = -0.44 * d;
        swapRz = -0.28 * d;
      } else {
        const r = (su - 0.45) / 0.55;
        const ease = 1 - Math.pow(1 - r, 3);
        const clickBump = Math.sin(clamp((r - 0.52) / 0.34, 0, 1) * Math.PI) * 0.018;
        swapY = -0.14 * (1 - ease) + clickBump;
        swapZ = 0.04 * (1 - ease) - clickBump * 0.7;
        swapRx = -0.44 * (1 - ease) + clickBump * 3.8;
        swapRz = -0.28 * (1 - ease);
      }
    }

    // 6. Pull DC-17m rifle cleanly right/down out of screen during wrist vibroblade slash
    let meleeGunX = 0;
    let meleeGunY = 0;
    let meleeGunRz = 0;
    if (this.meleeT > 0) {
      const mu = clamp(1 - this.meleeT / 0.44, 0, 1);
      const env = Math.sin(mu * Math.PI);
      meleeGunX = 0.16 * env;
      meleeGunY = -0.15 * env;
      meleeGunRz = -0.38 * env;
    }

    // Combine base hip/ADS + breathing + bob + sprint tuck + inertia + reload + swap + melee pull-aside
    const hipX = 0.20;
    const hipY = -0.175;
    const hipZ = -0.42;
    const adsX = 0.0;
    const adsY = -0.132;
    const adsZ = -0.39;
    const vmRecoilZ = Math.min(this.recoilKick * (1 - this.adsBlend * 0.45), 0.055);

    this.vmGunRoot.position.set(
      THREE.MathUtils.lerp(hipX, adsX, this.adsBlend) + idleX + bobX + this.vmSwayYaw * 0.28 - spB * 0.065 + rldX + meleeGunX - this.blindfireBlend * 0.04,
      THREE.MathUtils.lerp(hipY, adsY, this.adsBlend) + idleY - bobY + this.vmSwayPitch * 0.22 - spB * 0.055 + rldY + swapY + meleeGunY + this.blindfireBlend * 0.16,
      THREE.MathUtils.lerp(hipZ, adsZ, this.adsBlend) + vmRecoilZ + spB * 0.025 + rldZ + swapZ - this.blindfireBlend * 0.06,
    );
    this.vmGunRoot.rotation.set(
      Math.min(this.recoilKick, 0.09) * 2.0 + this.vmSwayPitch * 0.9 - spB * 0.22 + rldRx + swapRx + this.blindfireBlend * 0.08,
      this.vmSwayYaw * 1.1 + spB * 0.44 + rldRy,
      idleRoll + bobRoll - this.vmSwayYaw * 0.9 * adsInv + spB * 0.34 + rldRz + swapRz + meleeGunRz - this.blindfireBlend * 0.38,
    );

    // Update glowing cyan receiver ammo strip + crisp digital numeric counter display
    const st = this.ammoState[this.attachment];
    const spec = ATTACHMENT_SPECS[this.attachment];
    const frac = Math.max(0.05, st.mag / Math.max(1, spec.mag));
    this.vmAmmoStrip.scale.z = frac;
    const stripMat = this.vmAmmoStrip.material as THREE.MeshBasicMaterial;
    stripMat.color.setHex(frac < 0.25 ? 0xff4636 : this.attachment === 'anti_armor' ? 0xffb038 : 0x56eeff);
    this.updateAmmoCounterDisplay();

    // Volumetric helmet flashlight dust beam cone synced cleanly to flashlight toggle (attenuated 80% during ADS!)
    this.vmFlashlightCone.visible = this.flashlightOn && this.phase === 'combat' && !this.playerDbno;
    if (this.vmFlashlightCone.visible) {
      const cMat = this.vmFlashlightCone.material as THREE.ShaderMaterial;
      cMat.uniforms.uTime.value = tNow;
      const baseOp = (this.zoneIndex <= 1 ? 0.095 : 0.055) + Math.sin(tNow * 4.5) * 0.005;
      cMat.uniforms.uOpacity.value = baseOp * (1 - this.adsBlend * 0.80);
    }

    // Muzzle flash star
    this.vmMuzzleFlash.visible = this.muzzleFlashT > 0;
    if (this.muzzleFlashT > 0) {
      this.vmMuzzleFlash.rotation.z += dt * 45;
      const sc = 0.8 + Math.random() * 0.55;
      this.vmMuzzleFlash.scale.setScalar(sc);
    }

    // Punchy Wrist Vibroblade choreography: coiled windup -> blazing diagonal whip-cut -> clean recovery
    if (this.meleeT > 0) {
      this.vmBladeGroup.visible = true;
      const u = clamp(1 - this.meleeT / 0.44, 0, 1);
      if (u < 0.24) {
        // Coiled windup back-left
        const k = u / 0.24;
        const e = k * k * (3 - 2 * k);
        this.vmBladeGroup.position.set(
          THREE.MathUtils.lerp(-0.32, -0.44, e),
          THREE.MathUtils.lerp(-0.28, -0.06, e),
          THREE.MathUtils.lerp(-0.22, -0.18, e),
        );
        this.vmBladeGroup.rotation.set(
          THREE.MathUtils.lerp(0.05, 0.24, e),
          THREE.MathUtils.lerp(0.55, 0.98, e),
          THREE.MathUtils.lerp(-0.22, -0.18, e),
        );
      } else if (u < 0.60) {
        // Blazing diagonal whip-cut right across center screen
        const k = (u - 0.24) / 0.36;
        const whip = 1 - Math.pow(1 - k, 3);
        const thrust = Math.sin(k * Math.PI);
        this.vmBladeGroup.position.set(
          THREE.MathUtils.lerp(-0.44, 0.30, whip),
          THREE.MathUtils.lerp(-0.06, -0.24, whip) + thrust * 0.04,
          -0.22 - thrust * 0.36,
        );
        this.vmBladeGroup.rotation.set(
          0.24 + thrust * 0.14,
          THREE.MathUtils.lerp(0.98, -1.08, whip),
          THREE.MathUtils.lerp(-0.18, -0.78, whip),
        );
      } else {
        // Clean retract recovery
        const k = (u - 0.60) / 0.40;
        const e = k * k * (3 - 2 * k);
        this.vmBladeGroup.position.set(
          THREE.MathUtils.lerp(0.30, 0.18, e),
          THREE.MathUtils.lerp(-0.24, -0.46, e),
          THREE.MathUtils.lerp(-0.22, -0.12, e),
        );
        this.vmBladeGroup.rotation.set(
          THREE.MathUtils.lerp(0.24, 0.05, e),
          THREE.MathUtils.lerp(-1.08, -0.65, e),
          THREE.MathUtils.lerp(-0.78, -0.42, e),
        );
      }
    } else {
      this.vmBladeGroup.visible = false;
    }
  }

  /**
   * Steep depth-based horror catacomb darkness attenuation:
   * - Outside / Intro Sandstorm Canyon: thick orange-ochre Geonosis dust storm
   * - Zone 1 interior & Zone 2 Breeding Catacombs: genuinely pitch-black horror dark (sun ~0.01, hemi ~0.02)
   * - Zone 3 Foundry Bridge & Zone 4 Conduit Chamber: dark moody crimson industrial cavern
   */
  private updateCaveAtmosphere(dt: number): void {
    const camZ = this.game.camera.position.z;
    const isSandstormApproach = this.phase === 'intro' && this.introT < 13.0;
    const blendRate = 1 - Math.exp(-3.5 * dt);

    let targetBgHex = 0x020102;
    let targetFogHex = 0x030203;
    let targetFogDens = 0.036;
    let targetSun = 0.014;
    let targetHemi = 0.030;
    let targetHemiSky = 0x263244;
    let targetHemiGround = 0x120806;

    if (isSandstormApproach) {
      targetBgHex = 0x5a2a12;
      targetFogHex = 0x783919;
      targetFogDens = 0.021;
      targetSun = 0.72;
      targetHemi = 0.56;
      targetHemiSky = 0xd48b58;
      targetHemiGround = 0x4a2010;
    } else if (this.phase === 'intro') {
      // Rapid dramatic transition from sandstorm mouth into pitch-black Stalgasin catacombs (zero allocations!)
      const u = THREE.MathUtils.clamp((this.introT - 13.0) / 2.6, 0, 1);
      this._atmoTmpCol.setHex(0x5a2a12).lerp(this._atmoTmpCol2.setHex(0x020102), u);
      targetBgHex = this._atmoTmpCol.getHex();
      this._atmoTmpCol.setHex(0x783919).lerp(this._atmoTmpCol2.setHex(0x030203), u);
      targetFogHex = this._atmoTmpCol.getHex();
      targetFogDens = THREE.MathUtils.lerp(0.021, 0.036, u);
      targetSun = THREE.MathUtils.lerp(0.72, 0.015, u);
      targetHemi = THREE.MathUtils.lerp(0.56, 0.032, u);
    } else if (this.zoneIndex === 0) {
      // Steep depth darkening as Boss moves past the cave mouth (z = +8 -> z = -20)
      const depth = THREE.MathUtils.clamp((10 - camZ) / 26, 0, 1);
      targetBgHex = 0x020102;
      targetFogHex = 0x030203;
      targetFogDens = THREE.MathUtils.lerp(0.026, 0.038, depth);
      targetSun = THREE.MathUtils.lerp(0.08, 0.012, depth);
      targetHemi = THREE.MathUtils.lerp(0.09, 0.026, depth);
    } else if (this.zoneIndex === 1) {
      // Zone 2 Breeding Catacombs: maximum pitch-black horror darkness!
      targetBgHex = 0x010102;
      targetFogHex = 0x020203;
      targetFogDens = 0.044;
      targetSun = 0.008;
      targetHemi = 0.018;
      targetHemiSky = 0x1a2634;
      targetHemiGround = 0x0b0504;
    } else if (this.zoneIndex === 2) {
      // Zone 3 Foundry Bridge over glowing crimson magma abyss
      targetBgHex = 0x090302;
      targetFogHex = 0x120604;
      targetFogDens = 0.023;
      targetSun = 0.04;
      targetHemi = 0.095;
      targetHemiSky = 0x423034;
      targetHemiGround = 0x3a1408;
    } else {
      // Zone 4 Deep Hive Conduit Chamber & Queen Finale
      targetBgHex = 0x070202;
      targetFogHex = 0x100504;
      targetFogDens = 0.022;
      targetSun = 0.035;
      targetHemi = 0.085;
      targetHemiSky = 0x3b2c36;
      targetHemiGround = 0x341208;
    }

    if (this.game.scene.background instanceof THREE.Color) {
      this._atmoTmpCol.setHex(targetBgHex);
      this.game.scene.background.lerp(this._atmoTmpCol, blendRate);
    } else {
      this.game.scene.background = new THREE.Color(targetBgHex);
    }
    if (this.game.scene.fog instanceof THREE.FogExp2) {
      this._atmoTmpCol.setHex(targetFogHex);
      this.game.scene.fog.color.lerp(this._atmoTmpCol, blendRate);
      this.game.scene.fog.density = Math.max(0.000001, THREE.MathUtils.lerp(this.game.scene.fog.density, targetFogDens, blendRate));
    } else {
      this.game.setSceneFog(targetFogHex, targetFogDens);
    }
    this.game.world.sun.intensity = THREE.MathUtils.lerp(this.game.world.sun.intensity, targetSun, blendRate);
    this.game.world.hemi.intensity = THREE.MathUtils.lerp(this.game.world.hemi.intensity, targetHemi, blendRate);
    this._atmoTmpCol.setHex(targetHemiSky);
    this.game.world.hemi.color.lerp(this._atmoTmpCol, blendRate);
    this._atmoTmpCol.setHex(targetHemiGround);
    this.game.world.hemi.groundColor.lerp(this._atmoTmpCol, blendRate);
  }

  private updateAmbientLights(dt: number): void {
    const cam = this.game.camera;
    const t = this.game.time;

    // Smoothly attenuate ambient/sun/fog for pitch-black horror catacombs
    this.updateCaveAtmosphere(dt);

    // 1. Player Helmet Tactical Flashlight (permanent SpotLight, NEVER toggle .visible, modulate .intensity only!)
    // Offset +0.72m forward of cam.position so SpotLight originates ahead of DC-17m barrel and NEVER glares ADS sights!
    const flashActive =
      (this.phase === 'combat' && this.flashlightOn && !this.playerDbno) ||
      (this.phase === 'intro' && this.introT >= 13.0);
    this.flashlight.intensity = flashActive ? (this.zoneIndex <= 1 ? 46 : 32) : 0;
    _fwd.set(0, 0, -1).applyQuaternion(cam.quaternion);
    if (!this.flashAimInit) {
      this.flashAimDir.copy(_fwd);
      this.flashAimInit = true;
    } else {
      const lagRate = 1 - Math.exp(-15.5 * dt);
      this.flashAimDir.lerp(_fwd, lagRate);
    }
    this.flashAimDir.x += Math.sin(t * 2.1) * 0.0045;
    this.flashAimDir.y += Math.cos(t * 1.65) * 0.0035 + this.recoilPitch * 0.25;
    this.flashAimDir.normalize();
    this.flashlight.position.copy(cam.position).addScaledVector(this.flashAimDir, 0.72);
    this.flashlightTarget.position.copy(cam.position).addScaledVector(this.flashAimDir, 18.72);
    this.flashlightTarget.updateMatrixWorld();

    // Sync Player Helmet Beam into shared 4-beam cave rock shader uniforms (slot 0)
    RC_CAVE_BEAM_UNIFORMS.uBeamPos.value[0].copy(cam.position);
    RC_CAVE_BEAM_UNIFORMS.uBeamDir.value[0].copy(this.flashAimDir);
    RC_CAVE_BEAM_UNIFORMS.uBeamPow.value[0] = flashActive ? (this.zoneIndex <= 1 ? 1.55 : 1.0) : 0;

    // 2. Permanent Squad Crossing Beam SpotLight (illuminates dynamic 3D GLB enemies & walls from squad helmet lamp!)
    let bestMate: SquadMate | null = null;
    if (this.phase === 'combat' || (this.phase === 'intro' && this.introSquadDisembarked)) {
      let bestScore = -999;
      for (const s of this.squad) {
        if (!s.mesh.visible || s.down) continue;
        const dPlayer = s.pos.distanceTo(cam.position);
        const score = (s.engagingT > 0 ? 40 : 0) - dPlayer;
        if (score > bestScore) {
          bestScore = score;
          bestMate = s;
        }
      }
    }
    if (bestMate) {
      this.squadBeamLight.intensity = this.zoneIndex <= 1 ? 52 : 30;
      this.squadBeamLight.position.copy(bestMate.beamWorldOrigin);
      this.squadBeamTarget.position.copy(bestMate.beamWorldOrigin).addScaledVector(bestMate.beamWorldDir, 16);
      this.squadBeamTarget.updateMatrixWorld();
    } else {
      this.squadBeamLight.intensity = 0;
    }

    // 3. Dynamic Muzzle Flash Light (intensity modulated only!)
    this.muzzleLight.intensity = this.muzzleFlashT > 0 ? 22 : 0;
    this.muzzleLight.position.copy(cam.position).addScaledVector(_fwd, 1.1);
    this.muzzleLight.color.setHex(this.attachment === 'anti_armor' ? 0xff9838 : 0x56eeff);

    // 4. Zone-Contextual Atmospheric Point Lights (always mounted, strictly modulate .intensity/.position/.color)
    const canEnv2 = this.envLight2 !== this.envLight1 && this.envLight2 !== this.muzzleLight;
    if (this.phase === 'intro') {
      // Modulate envLight1 on AA flak bursts & envLight2 on LAAT/i green composite beam sweep (ZERO new lights!)
      if (this.introFlakFlashT > 0) {
        this.envLight1.color.setHex(0xff9838);
        this.envLight1.position.copy(this.introFlakFlashPos);
        this.envLight1.intensity = (this.introFlakFlashT / 0.24) * 95;
      } else {
        this.envLight1.intensity = 0;
      }
      if (canEnv2) {
        if (this.introBeamActive) {
          this.envLight2.color.setHex(0x42ff6c);
          this.envLight2.position.copy(this.introBeamImpactPos);
          this.envLight2.position.y += 1.5;
          this.envLight2.intensity = 78 + Math.sin(t * 42) * 14;
        } else {
          this.envLight2.intensity = 0;
        }
      }
    } else if (this.phase === 'finale') {
      const pulse = 0.55 + 0.45 * Math.sin(t * 7.5);
      this.envLight1.color.setHex(0xff2814);
      this.envLight1.position.set(0, 12, -248);
      this.envLight1.intensity = 65 * pulse;
      if (canEnv2) {
        this.envLight2.color.setHex(0xff5228);
        this.envLight2.position.set(0, 4, -252);
        this.envLight2.intensity = 52;
      }
    } else if (this.zoneIndex === 0) {
      // Keep Zone 1 interior oppressive horror-dark; only faint distant fire flicker outside the cave mouth
      this.envLight1.color.setHex(0xff6b24);
      this.envLight1.position.set(this.laatCrashPos.x - 1.5, 3.2, this.laatCrashPos.z - 2.0);
      this.envLight1.intensity = 14 + Math.sin(t * 17) * 3;
      if (canEnv2) this.envLight2.intensity = 0;
    } else if (this.zoneIndex === 1) {
      // Zone 2 Breeding Catacombs: pitch-black horror darkness (only tiny eerie bioluminescent hint)
      this.envLight1.color.setHex(0x489a32);
      this.envLight1.position.set(0, 2.2, Math.min(-56, Math.max(-118, this.pos.z - 12)));
      this.envLight1.intensity = 3.2 + Math.sin(t * 3.1) * 0.8;
      if (canEnv2) this.envLight2.intensity = 0;
    } else if (this.zoneIndex === 2) {
      // Crimson magma abyss under the Foundry Bridge
      this.envLight1.color.setHex(0xff3814);
      this.envLight1.position.set(0, -4.5, Math.min(-132, Math.max(-182, this.pos.z)));
      this.envLight1.intensity = 46 + Math.sin(t * 5) * 8;
      if (canEnv2) {
        this.envLight2.color.setHex(0x48e8ff);
        this.envLight2.position.set(0, 2.8, -185);
        this.envLight2.intensity = this.blastDoorOpen ? 10 : 22;
      }
    } else {
      // Deep Hive Conduit Chamber glowing orange cores
      const firstAlive = this.conduits.find((c) => c.alive);
      this.envLight1.color.setHex(0xff5a18);
      this.envLight1.position.set(firstAlive ? firstAlive.pos.x : 0, 5.5, firstAlive ? firstAlive.pos.z : -220);
      this.envLight1.intensity = 48 + Math.sin(t * 6.5) * 9;
      if (canEnv2) {
        this.envLight2.color.setHex(0xff3418);
        this.envLight2.position.set(0, 9.0, -214);
        this.envLight2.intensity = 32;
      }
    }
  }

  // ------------------------------------------------------------------ HUD Telemetry Snapshot
  getHudState(): RcHudState {
    const spec = ATTACHMENT_SPECS[this.attachment];
    const st = this.ammoState[this.attachment];

    let objectiveTitle = 'SECURE THE CRASH RIM';
    let objectiveDetail = 'Eliminate B1 scouts and advance through the cavern arch.';
    let objectivePos: THREE.Vector3 | null = new THREE.Vector3(0, 2.2, -52);

    if (this.phase === 'intro') {
      objectiveTitle = 'LAAT/I SANDSTORM INSERTION';
      objectiveDetail = 'Low-altitude drop to Stalgasin Catacomb Mouth. [SPACE/ENTER] Skip';
      objectivePos = null;
    } else if (this.phase === 'finale') {
      objectiveTitle = 'SEISMIC ANOMALY DETECTED';
      objectiveDetail = 'Unknown bio-signature rising from the abyss...';
      objectivePos = new THREE.Vector3(0, 8, -256);
    } else if (this.zoneIndex === 0) {
      const z0Left = this.enemies.filter((e) => e.alive && e.zone === 0).length;
      objectiveTitle = z0Left > 0 ? `CLEAR B1 SCOUTS (${z0Left} LEFT)` : 'ENTER BREEDING CATACOMBS';
      objectiveDetail = z0Left > 0 ? 'Neutralize Separatist scouts near the downed gunship.' : 'Advance through the glowing cavern arch ahead.';
      objectivePos = new THREE.Vector3(0, 2.4, -52);
    } else if (this.zoneIndex === 1) {
      const z1Left = this.enemies.filter((e) => e.alive && e.zone === 1).length;
      objectiveTitle = z1Left > 0 ? `SURVIVE HIVE AMBUSH (${z1Left} LEFT)` : 'REACH FOUNDRY BRIDGE';
      objectiveDetail = 'Watch the dark alcoves. Press [V] for wrist vibroblade melee.';
      objectivePos = new THREE.Vector3(0, 2.4, -124);
    } else if (this.zoneIndex === 2) {
      if (!this.blastDoorOpen) {
        objectiveTitle = this.breachChargePlanted ? 'BREACH CHARGE ARMED - STAND BACK!' : 'BREACH SEPARATIST BLAST DOOR';
        objectiveDetail = 'Clear B2 Super Battle Droids, then hold [F] at the door or fire Anti-Armor [3].';
        objectivePos = new THREE.Vector3(0, 2.2, -187.5);
      } else {
        objectiveTitle = 'ENTER DEEP HIVE CONDUIT CHAMBER';
        objectiveDetail = 'Advance past the breached blast door.';
        objectivePos = new THREE.Vector3(0, 2.5, -206);
      }
    } else {
      const aliveConduits = this.conduits.filter((c) => c.alive);
      objectiveTitle = `DESTROY CORE CONDUITS (${3 - aliveConduits.length} / 3)`;
      objectiveDetail = 'Use Anti-Armor [3], Sniper [2], or sustained blaster fire on glowing cores.';
      objectivePos = aliveConduits[0] ? aliveConduits[0].pos.clone().setY(3.4) : null;
    }

    const objectiveDist = objectivePos ? Math.round(objectivePos.distanceTo(this.pos)) : 0;

    return {
      active: this.active,
      phase: this.phase,
      zoneIndex: this.zoneIndex,
      zoneName: ZONE_NAMES[this.zoneIndex] ?? ZONE_NAMES[0],
      objectiveTitle,
      objectiveDetail,
      objectivePos,
      objectiveDist,
      hp: Math.round(this.hp),
      maxHp: this.maxHp,
      shield: Math.round(this.shield),
      maxShield: this.maxShield,
      shieldRecharging: this.shieldRecharging,
      attachment: this.attachment,
      ammo: st.mag,
      magSize: spec.mag,
      reserve: st.reserve,
      infiniteReserve: spec.infinite,
      reloading: this.reloadT > 0,
      reloadFrac: this.reloadT > 0 ? 1 - this.reloadT / Math.max(0.1, this.reloadDur) : 0,
      aiming: this.aiming,
      sniperScope: this.aiming && this.attachment === 'sniper' && this.phase === 'combat',
      flashlightOn: this.flashlightOn,
      yaw: this.yaw,
      spreadPx: 8 + this.spreadBonus * 14 + (this.aiming ? -5 : 0),
      hitMarkerAlpha: Math.min(1, this.hitMarkerT * 8),
      hitMarkerCrit: this.hitMarkerCrit,
      damageDirAlpha: Math.min(1, this.damageDirT * 2),
      damageDirAngle: this.damageDirAngle,
      splatterAlpha: this.splatterAlpha,
      splatterColor: this.splatterColor,
      wiperFrac: this.wiperT,
      visorBootFrac: this.visorBootFrac,
      squadOrder: this.squadOrder,
      squad: this.squad.map((s) => ({
        id: s.id,
        callsign: s.callsign,
        code: s.code,
        hp: Math.round(s.hp),
        maxHp: s.maxHp,
        state: s.down ? 'DOWN' : s.revivingBoss ? 'REVIVING' : s.engagingT > 0 ? 'ENGAGING' : 'OK',
        accent: s.accent,
      })),
      commsSpeaker: this.commsT > 0 ? this.commsSpeaker : '',
      commsText: this.commsT > 0 ? this.commsText : '',
      commsAccent: this.commsAccent,
      interactPrompt: this.interactPrompt,
      interactFrac: this.interactFrac,
      introSkipHint: this.phase === 'intro' && this.introT > 1.5,
      cliffhangerAlpha: this.cliffhangerAlpha,
      cliffhangerTitle: 'REPUBLIC COMMANDO - GEONOSIS HIVE',
      cliffhangerSub: 'THE HIVE QUEEN AWAKENS - TO BE CONTINUED',
      kills: this.kills,
      elapsed: this.elapsed,
      downs: this.downs,
      completed: this.completed,
      failed: this.failed,
      playerDbno: this.playerDbno,
    };
  }
}
