import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { assetUrl } from '../core/assetUrl';
import {
  getTerrainNormalUniform,
  getTerrainPhotoUniform,
  getTerrainRoughnessUniform,
  getWbwBannerTexture,
} from '../world/terrainTextures';
import { applyPbrSurface } from '../world/pbrMaterials';
import { protectCustomShaderMaterial } from '../entities/fotgModels';
import { CELESTIAL_GLSL_NOISE, createGlowSprite, createMoon, crescentLightDir, type MoonHandle } from '../fx/celestialBodies';
import {
  ASHLA_SPHERE_BODY,
  TYTHON_ASHLA_CENTER,
  TYTHON_ASHLA_RADIUS,
  TYTHON_SPHERE_BODY,
  TYTHON_SPHERE_CENTER,
  TYTHON_SPHERE_RADIUS,
  alignGroupToSphere,
  ashlaSphereElev,
  surfaceBasis,
  type SphericalBody,
  type TythonSphereRiver,
} from './tythonSphere';

/**
 * Tython "Black Flag key-art" visual layer (zero dynamic lights, instancing + shared shaders):
 * - Atmospheric scattering sky dome (Rayleigh/Mie, drifting cumulus strata, sun god-rays, brooding
 *   storm banks over the western AT-AT cliffs & northern Monolith peak) + canonical moons Ashla & Bogan
 * - Photogrammetry tri-planar PBR terrain (wet sand, basalt strata, mossy rock, grass/clover, valley AO)
 * - Gerstner / Beer-Lambert turquoise-to-emerald ocean with glitter path & shoreline foam rings
 * - GPU-wrapped instanced swaying grass tufts, coastal ferns & wildflowers (distance-faded)
 * - Multi-branch broadleaf & tiered conifer trees with sea-breeze canopy sway
 * - Stratified basalt sea stacks along the storm coast
 */

/** Same sun as world builders (setFromSphericalCoords(1, 64deg, 205deg)): direction TOWARD the sun. */
export const TYTHON_SUN_DIR = new THREE.Vector3().setFromSphericalCoords(
  1,
  THREE.MathUtils.degToRad(64),
  THREE.MathUtils.degToRad(205),
);

const TERRAIN_HALF = 3600;

export interface TythonHeightField {
  texture: THREE.DataTexture;
  n: number;
}

/** Shared uniforms for every Tython custom shader (time, camera, height field, sun, sky, sphere). */
export interface TythonSharedUniforms {
  uTime: { value: number };
  uCam: { value: THREE.Vector3 };
  uTyHeight: { value: THREE.Texture };
  uTyN: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunCol: { value: THREE.Color };
  uSkyCol: { value: THREE.Color };
  uStorm: { value: number };
  uSpaceBlend: { value: number };
  uPlanetCenter: { value: THREE.Vector3 };
  uPlanetRadius: { value: number };
  uBaseWorldPos: { value: THREE.Vector3 };
  uCamUp: { value: THREE.Vector3 };
}

const HEIGHT_GLSL = /* glsl */ `
  uniform sampler2D uTyHeight;
  uniform float uTyN;
  // R = terrain height, G = foliage mask (POI clearings), B = surface normal Y (slope)
  vec4 tySample(vec2 xz) {
    vec2 uv = ((xz + ${TERRAIN_HALF.toFixed(1)}) / ${(TERRAIN_HALF * 2).toFixed(1)} * (uTyN - 1.0) + 0.5) / uTyN;
    return texture2D(uTyHeight, uv);
  }
`;

const NOISE2_GLSL = /* glsl */ `
  float tyHash2(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float tyNoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(tyHash2(i), tyHash2(i + vec2(1.0, 0.0)), u.x), mix(tyHash2(i + vec2(0.0, 1.0)), tyHash2(i + vec2(1.0, 1.0)), u.x), u.y);
  }
`;

/**
 * Bake an RGBA half-float field matching the terrain vertex grid exactly (so bilinear sampling
 * tracks the rendered terrain): R height, G foliage mask, B normal.y.
 */
export function buildTythonHeightField(
  segs: number,
  heightAt: (x: number, z: number) => number,
  maskAt: (x: number, z: number) => number,
): TythonHeightField {
  const n = segs + 1;
  const step = (TERRAIN_HALF * 2) / segs;
  const hs = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      hs[j * n + i] = heightAt(-TERRAIN_HALF + i * step, -TERRAIN_HALF + j * step);
    }
  }
  const data = new Uint16Array(n * n * 4);
  const toHalf = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const h = hs[j * n + i];
      const hl = hs[j * n + Math.max(0, i - 1)];
      const hr = hs[j * n + Math.min(n - 1, i + 1)];
      const hd = hs[Math.max(0, j - 1) * n + i];
      const hu = hs[Math.min(n - 1, j + 1) * n + i];
      const nx = -(hr - hl) / (2 * step);
      const nz = -(hu - hd) / (2 * step);
      const ny = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
      const k = (j * n + i) * 4;
      data[k] = toHalf(h);
      data[k + 1] = toHalf(maskAt(-TERRAIN_HALF + i * step, -TERRAIN_HALF + j * step));
      data[k + 2] = toHalf(ny);
      data[k + 3] = toHalf(1);
    }
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return { texture: tex, n };
}

export function createTythonSharedUniforms(field: TythonHeightField): TythonSharedUniforms {
  return {
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uTyHeight: { value: field.texture },
    uTyN: { value: field.n },
    uSunDir: { value: TYTHON_SUN_DIR.clone() },
    uSunCol: { value: new THREE.Color(1.0, 0.9, 0.72) },
    uSkyCol: { value: new THREE.Color(0x6e9bc2) },
    uStorm: { value: 0 },
    uSpaceBlend: { value: 0 },
    uPlanetCenter: { value: TYTHON_SPHERE_CENTER.clone() },
    uPlanetRadius: { value: TYTHON_SPHERE_RADIUS },
    uBaseWorldPos: { value: new THREE.Vector3(0, 26, 170) },
    uCamUp: { value: new THREE.Vector3(0, 1, 0) },
  };
}

/** Per-vertex valley ambient occlusion for the terrain grid (concavity from neighbor heights). */
export function addTerrainValleyAO(geo: THREE.BufferGeometry, segs: number): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const n = segs + 1;
  const ao = new Float32Array(pos.count);
  const H = (i: number, j: number) => pos.getY(Math.min(n - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i)));
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const h = H(i, j);
      let acc = 0;
      for (const r of [2, 5]) {
        const avg = (H(i - r, j) + H(i + r, j) + H(i, j - r) + H(i, j + r) + H(i - r, j - r) + H(i + r, j + r) + H(i - r, j + r) + H(i + r, j - r)) / 8;
        acc += Math.max(0, avg - h) / r;
      }
      ao[j * n + i] = THREE.MathUtils.clamp(1 - acc * 0.16, 0.35, 1);
    }
  }
  geo.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
}

/** Upgrade the vertex-colored Tython terrain material to a true 3D spherical tri-planar photogrammetry PBR blend (meadow, granite cliffs, forest floor, Sanctuary courtyard stonework, rocky coastal pebbles, alpine snow, and fwidth-damped orbital AA). */
export function upgradeTythonTerrainMaterial(
  mat: THREE.MeshStandardMaterial,
  shared?: TythonSharedUniforms,
  isMobile = false,
): void {
  const uMeadow = getTerrainPhotoUniform('tython_meadow');
  const uGranite = getTerrainPhotoUniform('tython_granite');
  const uForest = getTerrainPhotoUniform('tython_forest');
  const uSand = isMobile ? uGranite : getTerrainPhotoUniform('tatooine_sand');
  const uStone = isMobile ? uGranite : getTerrainPhotoUniform('tatooine_sandstone');
  const uSnow = isMobile ? uGranite : getTerrainPhotoUniform('hoth_snow');
  const uMeadowN = isMobile ? null : getTerrainNormalUniform('tython_meadow');
  const uGraniteN = isMobile ? null : getTerrainNormalUniform('tython_granite');
  const uMeadowR = isMobile ? null : getTerrainRoughnessUniform('tython_meadow');
  const uGraniteR = isMobile ? null : getTerrainRoughnessUniform('tython_granite');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTexMeadow = uMeadow;
    shader.uniforms.uTexGranite = uGranite;
    shader.uniforms.uTexForest = uForest;
    if (!isMobile) {
      shader.uniforms.uTexSand = uSand;
      shader.uniforms.uTexStone = uStone;
      shader.uniforms.uTexSnow = uSnow;
      shader.uniforms.uTexMeadowN = uMeadowN!;
      shader.uniforms.uTexGraniteN = uGraniteN!;
      shader.uniforms.uTexMeadowR = uMeadowR!;
      shader.uniforms.uTexGraniteR = uGraniteR!;
    }
    shader.uniforms.uCam = shared ? shared.uCam : { value: new THREE.Vector3() };
    shader.uniforms.uTime = shared ? shared.uTime : { value: 0 };
    shader.uniforms.uSunDir = shared ? shared.uSunDir : { value: TYTHON_SUN_DIR.clone() };
    shader.uniforms.uSunCol = shared ? shared.uSunCol : { value: new THREE.Color(1.0, 0.9, 0.72) };
    shader.uniforms.uSkyCol = shared ? shared.uSkyCol : { value: new THREE.Color(0x6e9bc2) };
    shader.uniforms.uSpaceBlend = shared ? shared.uSpaceBlend : { value: 0 };
    shader.uniforms.uPlanetCenter = shared ? shared.uPlanetCenter : { value: TYTHON_SPHERE_CENTER.clone() };
    shader.uniforms.uPlanetRadius = shared ? shared.uPlanetRadius : { value: TYTHON_SPHERE_RADIUS };
    shader.uniforms.uBaseWorldPos = shared ? shared.uBaseWorldPos : { value: new THREE.Vector3(0, 26, 170) };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uCam;
        attribute float aAO;
        varying vec3 vTyWPos;
        varying vec3 vTyWNrm;
        varying float vTyAO;
        varying float vTyDist;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 tyWorldRaw = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTyWPos = tyWorldRaw;
        vTyWNrm = normalize(mat3(modelMatrix) * objectNormal);
        vTyAO = aAO;
        vTyDist = length(tyWorldRaw - uCam);`,
      );
    const extraSamplers = isMobile
      ? ''
      : `uniform sampler2D uTexSand;
        uniform sampler2D uTexStone;
        uniform sampler2D uTexSnow;
        uniform sampler2D uTexMeadowN;
        uniform sampler2D uTexGraniteN;
        uniform sampler2D uTexMeadowR;
        uniform sampler2D uTexGraniteR;`;
    const triFn = isMobile
      ? `vec3 tyTri(sampler2D t, vec3 p, vec3 bw, float s) {
          return texture2D(t, p.zy * s).rgb * bw.x + texture2D(t, p.xz * s).rgb * bw.y + texture2D(t, p.xy * s).rgb * bw.z;
        }`
      : `vec3 tyTri(sampler2D t, vec3 p, vec3 bw, float s) {
          return texture2D(t, p.zy * s).rgb * bw.x + texture2D(t, p.xz * s).rgb * bw.y + texture2D(t, p.xy * s).rgb * bw.z;
        }
        // Dual-scale rotated/offset 3D tri-planar sampler (cuts to single-scale far sample when distant!)
        vec3 tyTriAntiTile(sampler2D t, vec3 p, vec3 bw, float sNear, float sFar, float nearMix) {
          vec3 pRot = vec3(TY_ROT_A * p.xz, p.y + 4.3);
          vec3 cFar = tyTri(t, pRot + vec3(11.3, 4.7, -7.9), bw, sFar);
          if (nearMix <= 0.04) return cFar;
          vec3 cNear = tyTri(t, p, bw, sNear);
          float farL = dot(cFar, vec3(0.299, 0.587, 0.114));
          return mix(cFar, cNear * (0.76 + 0.48 * farL), 0.34 + 0.60 * nearMix);
        }`;
    const normalBlock = isMobile
      ? '#include <normal_fragment_maps>'
      : `#include <normal_fragment_maps>
        if (tyBumpNear > 0.01) {
          vec3 sigS = dFdx(-vViewPosition);
          vec3 sigT = dFdy(-vViewPosition);
          vec3 r1 = cross(sigT, normal);
          vec3 r2 = cross(normal, sigS);
          float det = dot(sigS, r1);
          if (abs(det) > 1e-8) {
            float bumpStr = mix(0.16, 0.54, tyBumpWeight) * tyBumpNear;
            vec3 grad = sign(det) * (dFdx(tyMicroH) * r1 + dFdy(tyMicroH) * r2);
            normal = normalize(abs(det) * normal - bumpStr * grad);
          }
          vec3 tyViewPerturb = (viewMatrix * vec4(tyPhotoNormW, 0.0)).xyz;
          normal = normalize(normal + tyViewPerturb * (0.42 * tyBumpNear));
        }`;
    const sampleCompositeBlock = isMobile
      ? `float nearMix = 1.0 - smoothstep(42.0, 220.0, vTyDist);
          tyBumpNear = 0.0;

          float macroA = tyNoise3D(P * 0.014 + vec3(4.2, -1.5, -2.7));
          float macroB = tyNoise3D(P * 0.052 - vec3(7.1, 2.3, 3.4));
          float detailN = tyNoise3D(P * 0.34 + vec3(1.4, -2.1, 5.8)) * 0.68 + macroB * 0.32;
          vec3 biome = diffuseColor.rgb;
          float eastSithW = smoothstep(0.18, 0.72, rDir.x) * smoothstep(8.0, 52.0, h);
          float westStormW = smoothstep(0.18, 0.72, -rDir.x);
          float southJungleW = smoothstep(0.05, 0.58, -rDir.y);
          vec3 continentTint = vec3(1.0);
          continentTint = mix(continentTint, vec3(0.76, 0.74, 0.82), eastSithW * 0.55);
          continentTint = mix(continentTint, vec3(1.10, 0.94, 0.78), westStormW * 0.42);
          continentTint = mix(continentTint, vec3(0.76, 1.09, 0.82), southJungleW * 0.48);
          biome *= continentTint;

          float groveField = macroA * 0.58 + macroB * 0.42;
          float valleyShade = clamp((1.0 - vTyAO) * 2.2, 0.0, 1.0);
          float forestElev = smoothstep(8.0, 21.0, h) * (1.0 - smoothstep(58.0, 86.0, h));
          float baseDist = length(P - uBaseWorldPos);
          float baseClear = smoothstep(46.0, 86.0, baseDist);
          float wForest = clamp((smoothstep(0.42, 0.72, groveField) * 0.82 + valleyShade * 0.55) * forestElev * baseClear, 0.0, 0.92);

          float wCliff = smoothstep(0.17, 0.39, slope + (detailN - 0.5) * 0.11);
          float outcropN = macroB * 0.62 + tyNoise3D(P * 0.14 - vec3(2.4, 4.1, 8.1)) * 0.38;
          float wOutcrop = smoothstep(0.64, 0.84, outcropN) * smoothstep(14.0, 34.0, h) * (1.0 - wCliff) * baseClear * 0.68;

          float courtCore = 1.0 - smoothstep(26.0, 58.0, baseDist + (macroB - 0.5) * 14.0);
          tyPlazaW = courtCore * 0.76 * (1.0 - detailN * 0.25) * (1.0 - wCliff);
          float wSand = 1.0 - smoothstep(2.0, 5.4, h + detailN * 1.5);
          tySnowW = smoothstep(84.0, 128.0, h + (macroA - 0.5) * 34.0 + (macroB - 0.5) * 16.0 - slope * 28.0) * (1.0 - wCliff * 0.72);

          float shoreFactor = wSand * (1.0 - wCliff);
          float wBaseMeadow = max(0.0, 1.0 - wCliff) * (1.0 - shoreFactor) * (1.0 - tyPlazaW) * (1.0 - tySnowW);

          vec3 meadowT = (wBaseMeadow > 0.01 || (wCliff > 0.01 && h > 6.0)) ? tyTri(uTexMeadow, P, bw, 0.105) : vec3(0.28, 0.32, 0.22);
          vec3 forestT = wForest > 0.01 ? tyTri(uTexForest, P, bw, 0.115) : meadowT;
          vec3 graniteT = (wCliff + wOutcrop + tyPlazaW + shoreFactor) > 0.01 ? tyTri(uTexGranite, P, bw, 0.075) : vec3(0.45);
          vec3 sandT = graniteT * vec3(1.16, 1.05, 0.86);
          vec3 stoneT = graniteT * vec3(0.98, 0.94, 0.88);
          vec3 snowT = vec3(0.86, 0.89, 0.93) * (0.88 + 0.12 * macroB);`
      : `float fw = length(fwidth(P));
          float aaFade = 1.0 - smoothstep(0.22, 1.85, fw);
          float nearMix = (1.0 - smoothstep(30.0, 170.0, vTyDist)) * aaFade;
          tyBumpNear = (1.0 - smoothstep(16.0, 95.0, vTyDist)) * aaFade;

          float macroA = tyNoise3D(P * 0.014 + vec3(4.2, -1.5, -2.7));
          float macroB = tyNoise3D(P * 0.052 - vec3(7.1, 2.3, 3.4));
          float fineN = tyNoise3D(P * 0.34 + vec3(1.4, -2.1, 5.8));
          float detailN = fineN * 0.62 + tyNoise3D(P * 1.4 - vec3(3.2, 1.7, 2.1)) * 0.38;
          vec3 biome = diffuseColor.rgb;
          float eastSithW = smoothstep(0.18, 0.72, rDir.x) * smoothstep(8.0, 52.0, h);
          float westStormW = smoothstep(0.18, 0.72, -rDir.x);
          float southJungleW = smoothstep(0.05, 0.58, -rDir.y);
          vec3 continentTint = vec3(1.0);
          continentTint = mix(continentTint, vec3(0.76, 0.74, 0.82), eastSithW * 0.55);
          continentTint = mix(continentTint, vec3(1.10, 0.94, 0.78), westStormW * 0.42);
          continentTint = mix(continentTint, vec3(0.76, 1.09, 0.82), southJungleW * 0.48);
          biome *= continentTint;

          float groveField = macroA * 0.62 + macroB * 0.38;
          float valleyShade = clamp((1.0 - vTyAO) * 2.2, 0.0, 1.0);
          float forestElev = smoothstep(8.0, 21.0, h) * (1.0 - smoothstep(58.0, 86.0, h));
          float baseDist = length(P - uBaseWorldPos);
          float baseClear = smoothstep(46.0, 86.0, baseDist);
          float wForest = clamp((smoothstep(0.42, 0.72, groveField) * 0.82 + valleyShade * 0.55) * forestElev * baseClear, 0.0, 0.92);

          float wCliff = smoothstep(0.17, 0.39, slope + (detailN - 0.5) * 0.11);
          float outcropN = macroB * 0.62 + tyNoise3D(P * 0.14 - vec3(2.4, 4.1, 8.1)) * 0.38;
          float wOutcrop = smoothstep(0.64, 0.84, outcropN) * smoothstep(14.0, 34.0, h) * (1.0 - wCliff) * baseClear * 0.68;

          float courtCore = 1.0 - smoothstep(26.0, 58.0, baseDist + (macroB - 0.5) * 14.0);
          tyPlazaW = courtCore * 0.76 * (1.0 - smoothstep(0.62, 0.85, fineN) * 0.34) * (1.0 - wCliff);
          float wSand = 1.0 - smoothstep(2.0, 5.4, h + detailN * 1.5);
          tySnowW = smoothstep(84.0, 128.0, h + (macroA - 0.5) * 34.0 + (macroB - 0.5) * 16.0 - slope * 28.0) * (1.0 - wCliff * 0.72);

          float shoreFactor = wSand * (1.0 - wCliff);
          float wBaseMeadow = max(0.0, 1.0 - wCliff) * (1.0 - shoreFactor) * (1.0 - tyPlazaW) * (1.0 - tySnowW);

          // Sample ONLY active biome photogrammetry textures per fragment (6..12 fetches vs 33 unconditional!)
          vec3 meadowT = (wBaseMeadow > 0.035 || (wCliff > 0.035 && h > 6.0))
            ? tyTriAntiTile(uTexMeadow, P, bw, 0.135, 0.026, nearMix)
            : vec3(0.28, 0.32, 0.22);
          vec3 forestT = wForest > 0.035 ? tyTriAntiTile(uTexForest, P, bw, 0.145, 0.028, nearMix) : meadowT;
          vec3 graniteT = (wCliff + wOutcrop + tyPlazaW + shoreFactor) > 0.035
            ? tyTriAntiTile(uTexGranite, P, bw, 0.095, 0.020, nearMix)
            : vec3(0.45);
          vec3 sandT = shoreFactor > 0.035 ? tyTriAntiTile(uTexSand, P, bw, 0.165, 0.032, nearMix) : graniteT;
          vec3 stoneT = tyPlazaW > 0.035 ? tyTriAntiTile(uTexStone, P, bw, 0.125, 0.026, nearMix) : graniteT;
          vec3 snowT = tySnowW > 0.035 ? tyTri(uTexSnow, P, bw, 0.044) : vec3(0.88);`;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uTexMeadow;
        uniform sampler2D uTexGranite;
        uniform sampler2D uTexForest;
        ${extraSamplers}
        uniform vec3 uCam;
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunCol;
        uniform vec3 uSkyCol;
        uniform float uSpaceBlend;
        uniform vec3 uPlanetCenter;
        uniform float uPlanetRadius;
        uniform vec3 uBaseWorldPos;
        varying vec3 vTyWPos;
        varying vec3 vTyWNrm;
        varying float vTyAO;
        varying float vTyDist;
        ${NOISE2_GLSL}
        const mat2 TY_ROT_A = mat2(0.7986, -0.6018, 0.6018, 0.7986);
        float tyNoise3D(vec3 p) {
          return tyNoise2(p.xz + vec2(p.y * 0.73, -p.y * 0.41)) * 0.52
            + tyNoise2(p.xy + vec2(-p.z * 0.59, p.z * 0.81)) * 0.48;
        }
        ${triFn}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float tyWet = 0.0;
        float tySwash = 0.0;
        float tySnowW = 0.0;
        float tyPebble = 0.0;
        float tyRockW = 0.0;
        float tyPlazaW = 0.0;
        float tyMicroH = 0.5;
        float tyBumpWeight = 0.35;
        float tyBumpNear = 0.0;
        float tyPhotoRough = 0.85;
        vec3 tyPhotoNormW = vec3(0.0);
        {
          vec3 P = vTyWPos;
          vec3 Nw = normalize(vTyWNrm);
          vec3 relC = P - uPlanetCenter;
          float rLen = length(relC);
          vec3 rDir = relC / max(1.0, rLen);
          float h = rLen - uPlanetRadius;
          float radialUpDot = clamp(dot(Nw, rDir), 0.0, 1.0);
          float slope = 1.0 - radialUpDot;

          // 3D tri-planar blend weights from world normal (zero polar/equatorial stretch)
          vec3 bw = pow(abs(Nw), vec3(4.0));
          bw /= (bw.x + bw.y + bw.z + 1e-4);

          ${sampleCompositeBlock}

          // 1. Highland Meadow (deep Scottish/Pacific-NW olive-moss, earthy heather & natural soil PBR reflectance)
          vec3 heatherTint = mix(vec3(0.70, 0.72, 0.56), vec3(0.82, 0.74, 0.54), smoothstep(0.32, 0.78, macroA));
          vec3 soilPatch = mix(vec3(0.74, 0.76, 0.64), vec3(0.86, 0.80, 0.66), macroB);
          vec3 meadowCol = meadowT * (biome * 0.88) * heatherTint * soilPatch;

          // 2. Highland Forest Floor (damp umber soil, pine needles, humus, rich moss in wooded valleys & groves)
          vec3 forestCol = forestT * mix(vec3(0.68, 0.64, 0.54), biome * 0.82, 0.42);

          // 3. Granite Cliffs, Stratified Escarpments & Neutral Slate Highland Outcrops
          float strata = 0.5 + 0.5 * sin(h * 1.05 + macroA * 5.8);
          float crevice = smoothstep(0.28, 0.76, detailN);
          vec3 graniteTint = mix(vec3(0.66, 0.66, 0.64), biome * 0.86, 0.24);
          vec3 cliffCol = graniteT * graniteTint * (0.72 + 0.28 * strata) * (0.80 + 0.24 * crevice);
          float rockMoss = smoothstep(0.66, 0.90, radialUpDot) * smoothstep(6.0, 34.0, h) * smoothstep(0.36, 0.74, macroB);
          cliffCol = mix(cliffCol, meadowT * vec3(0.56, 0.62, 0.46), rockMoss * 0.48);

          // 4. Sanctuary Courtyard Stone & Highland Gravel around Rebel Base
          vec3 gravelCol = mix(stoneT * vec3(0.68, 0.64, 0.58), graniteT * vec3(0.70, 0.69, 0.65), smoothstep(0.32, 0.72, detailN));
          gravelCol *= 0.84 + 0.18 * detailN;

          // 5. Rocky Shoreline, Wet Swash Sand & Coastal Pebble Transition near sea level (h ~ 0..3m)
          float swashWave = sin(uTime * 1.45 + macroB * 5.2) * 0.22;
          tySwash = 1.0 - smoothstep(-0.15, 0.82 + swashWave, h);
          tyWet = 1.0 - smoothstep(0.10, 2.35 + swashWave * 0.45, h);
          vec3 sandCol = sandT * vec3(0.78, 0.73, 0.64) * mix(1.0, 0.44, tyWet) * mix(1.0, 0.80, tySwash);
          float pebZone = (1.0 - smoothstep(2.4, 5.8, h + (macroB - 0.5) * 1.6)) * smoothstep(-1.4, 0.35, h);
          tyPebble = shoreFactor > 0.01 ? smoothstep(0.36, 0.76, detailN) * pebZone : 0.0;
          vec3 pebbleCol = graniteT * mix(vec3(0.56, 0.55, 0.52), vec3(0.72, 0.68, 0.61), detailN) * mix(1.0, 0.50, tyWet);
          sandCol = mix(sandCol, pebbleCol, tyPebble * 0.72);

          // Composite all layers naturally
          vec3 col = mix(meadowCol, forestCol, wForest);
          col = mix(col, cliffCol, wOutcrop);
          col = mix(col, gravelCol, tyPlazaW);
          col = mix(col, sandCol, shoreFactor);
          col = mix(col, cliffCol, wCliff);
          col = mix(col, snowT * vec3(0.86, 0.89, 0.92), tySnowW);

          tyWet *= shoreFactor;
          tySwash *= shoreFactor;
          tyPebble *= shoreFactor;
          tyRockW = clamp(wCliff + wOutcrop * 0.8 + tyPebble * 0.6, 0.0, 1.0);

          // Micro-relief scalar height signal for fragment-level dFdx/dFdy normal perturbation
          float lumMeadow = dot(meadowT, vec3(0.299, 0.587, 0.114));
          float lumForest = dot(forestT, vec3(0.299, 0.587, 0.114));
          float lumGranite = dot(graniteT, vec3(0.299, 0.587, 0.114));
          float lumStone = dot(stoneT, vec3(0.299, 0.587, 0.114));
          float lumSand = dot(sandT, vec3(0.299, 0.587, 0.114));
          float hGround = mix(lumMeadow, lumForest, wForest);
          hGround = mix(hGround, lumGranite, wOutcrop);
          hGround = mix(hGround, mix(lumStone, lumGranite, 0.5), tyPlazaW);
          hGround = mix(hGround, mix(lumSand, lumGranite, tyPebble * 0.75), shoreFactor);
          tyMicroH = mix(hGround, lumGranite * (0.7 + 0.3 * strata), wCliff);
          tyMicroH = mix(tyMicroH, 0.5, tySnowW * 0.75);
          tyBumpWeight = clamp(0.38 + tyRockW * 0.45 + tyPlazaW * 0.22 + wForest * 0.18 - tySwash * 0.35, 0.08, 1.0);
          ${
            isMobile
              ? ''
              : `if (tyBumpNear > 0.02) {
            vec3 mNormW = vec3(0.0);
            float rm = 0.90;
            if (tyRockW < 0.96) {
              vec2 mnXZ = texture2D(uTexMeadowN, P.xz * 0.135).xy * 2.0 - 1.0;
              mNormW = vec3(mnXZ.x, 0.0, mnXZ.y) * bw.y;
              rm = texture2D(uTexMeadowR, P.xz * 0.135).g;
            }
            vec3 gNormW = vec3(0.0);
            float rg = 0.78;
            if (tyRockW > 0.04) {
              vec2 gnZY = texture2D(uTexGraniteN, P.zy * 0.095).xy * 2.0 - 1.0;
              vec2 gnXZ = texture2D(uTexGraniteN, P.xz * 0.095).xy * 2.0 - 1.0;
              vec2 gnXY = texture2D(uTexGraniteN, P.xy * 0.095).xy * 2.0 - 1.0;
              gNormW = vec3(0.0, gnZY.y, gnZY.x) * bw.x + vec3(gnXZ.x, 0.0, gnXZ.y) * bw.y + vec3(gnXY.x, gnXY.y, 0.0) * bw.z;
              rg = texture2D(uTexGraniteR, P.xz * 0.095).g * bw.y + texture2D(uTexGraniteR, P.zy * 0.095).g * bw.x + texture2D(uTexGraniteR, P.xy * 0.095).g * bw.z;
            }
            tyPhotoNormW = mix(mNormW, gNormW, tyRockW) * (1.0 - tySnowW * 0.7);
            tyPhotoRough = clamp(mix(rm, rg, tyRockW), 0.32, 0.96);
          }`
          }

          float tyOrbLift = mix(1.0, 1.48, smoothstep(450.0, 1900.0, vTyDist));
          diffuseColor.rgb = col * mix(0.54, 1.0, vTyAO) * tyOrbLift;
        }`,
      )
      .replace('#include <normal_fragment_maps>', normalBlock)
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, mix(0.92, tyPhotoRough, tyBumpNear * 0.75), 1.0 - tyRockW);
        roughnessFactor = mix(roughnessFactor, mix(0.78, tyPhotoRough * 0.92, tyBumpNear * 0.8), tyRockW * 0.75);
        roughnessFactor = mix(roughnessFactor, 0.82, tyPlazaW * 0.65);
        roughnessFactor = mix(roughnessFactor, 0.68, tyPebble * 0.55);
        roughnessFactor = mix(roughnessFactor, 0.24, tyWet);
        roughnessFactor = mix(roughnessFactor, 0.11, tySwash);
        roughnessFactor = mix(roughnessFactor, 0.56, tySnowW);`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{
          // Subtle atmospheric aerial perspective depth across distant Tython mountains & islands
          float tyAerial = smoothstep(260.0, 3200.0, vTyDist) * 0.44 * (1.0 - uSpaceBlend);
          vec3 tyViewD = normalize(vTyWPos - uCam);
          float tySunMie = pow(max(dot(tyViewD, normalize(uSunDir)), 0.0), 5.0) * 0.24;
          vec3 tyHaze = mix(uSkyCol * 0.96, uSunCol * 1.02, tySunMie);
          outgoingLight = mix(outgoingLight, tyHaze, tyAerial);
        }
        #include <opaque_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => (isMobile ? 'tython-terrain-sphere-triplanar-mob-v3' : 'tython-terrain-sphere-triplanar-pbr-v10');
  mat.needsUpdate = true;
  protectCustomShaderMaterial(mat);
}

/**
 * AC-Black-Flag style Tython ocean: Gerstner swell (vertex) + ripple normal detail, Beer-Lambert depth
 * absorption (turquoise shallows -> storm-slate emerald depths), sky Fresnel, sun glitter path,
 * animated shoreline foam rings around every island & cliff, and wind-wake ripples.
 */
export function createTythonWaterMaterial(
  shared: TythonSharedUniforms,
  wakeUniforms: { uWindWake: { value: THREE.Vector4[] } },
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1a6a78,
    roughness: 0.12,
    metalness: 0.05,
    transparent: true,
    opacity: 0.95,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.uniforms.uWindWake = wakeUniforms.uWindWake;
    const gerstner = /* glsl */ `
      uniform float uTime;
      uniform vec3 uCam;
      uniform vec4 uWindWake[6];
      uniform float uStorm;
      ${HEIGHT_GLSL}
      varying vec3 vWaterWorldPos;
      varying float vWakeRipple;
      varying float vWaveCrest;
      vec3 tyGerstner(vec2 p, vec2 dir, float steep, float wl, float spd, inout vec3 tg, inout vec3 bn) {
        float k = 6.2831853 / wl;
        vec2 d = normalize(dir);
        float f = k * (dot(d, p) - spd * uTime);
        float a = steep / k;
        float sf = sin(f);
        float cf = cos(f);
        tg += vec3(-d.x * d.x * steep * sf, d.x * steep * cf, -d.x * d.y * steep * sf);
        bn += vec3(-d.x * d.y * steep * sf, d.y * steep * cf, -d.y * d.y * steep * sf);
        return vec3(d.x * a * cf, a * sf, d.y * a * cf);
      }
    `;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${gerstner}`)
      .replace(
        '#include <beginnormal_vertex>',
        `vec3 tyWp0 = (modelMatrix * vec4(position, 1.0)).xyz;
        float tyDepth0 = max(0.0, -tySample(tyWp0.xz).r);
        float tyAmp = mix(0.3, 1.0, smoothstep(0.5, 9.0, tyDepth0)) * (1.0 + uStorm * 0.9);
        vec3 tyTg = vec3(1.0, 0.0, 0.0);
        vec3 tyBn = vec3(0.0, 0.0, 1.0);
        vec3 tyDisp = vec3(0.0);
        tyDisp += tyGerstner(tyWp0.xz, vec2(1.0, 0.32), 0.1 * tyAmp, 168.0, 9.0, tyTg, tyBn);
        tyDisp += tyGerstner(tyWp0.xz, vec2(0.42, 1.0), 0.08 * tyAmp, 104.0, 7.2, tyTg, tyBn);
        tyDisp += tyGerstner(tyWp0.xz, vec2(-0.7, 0.62), 0.06 * tyAmp, 72.0, 5.6, tyTg, tyBn);
        vec3 objectNormal = normalize(cross(tyBn, tyTg));
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3(tangent.xyz);
        #endif`,
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = vec3(position);
        float wakeDisp = 0.0;
        float wakeGlow = 0.0;
        for (int wi = 0; wi < 6; wi++) {
          float ws = uWindWake[wi].w;
          if (ws > 0.01) {
            float wd = length(tyWp0.xz - uWindWake[wi].xz);
            float env = exp(-wd * 0.028) * ws;
            float ring = sin(wd * 0.46 - uTime * 11.5);
            wakeDisp += ring * env * 1.15;
            wakeGlow += (0.5 + 0.5 * ring) * env;
          }
        }
        transformed += tyDisp;
        transformed.y += wakeDisp;
        vWaterWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWakeRipple = clamp(wakeGlow, 0.0, 1.5);
        vWaveCrest = clamp(tyDisp.y / max(0.25, 1.4 * tyAmp) * 0.5 + 0.5, 0.0, 1.0);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunCol;
        uniform vec3 uSkyCol;
        uniform float uStorm;
        ${HEIGHT_GLSL}
        ${NOISE2_GLSL}
        varying vec3 vWaterWorldPos;
        varying float vWakeRipple;
        varying float vWaveCrest;
        float tyRipple(vec2 p) {
          return tyNoise2(p * 0.45 + vec2(uTime * 0.35, uTime * 0.21)) * 0.48
            + tyNoise2(p * 1.35 - vec2(uTime * 0.62, -uTime * 0.42)) * 0.28
            + tyNoise2(p * 3.85 + vec2(-uTime * 1.15, uTime * 0.85)) * 0.15
            + tyNoise2(p * 9.6 - vec2(uTime * 1.8, uTime * 1.25)) * 0.09;
        }
        float tyCaustics(vec2 p, float t) {
          vec2 a = p * 0.44 + vec2(t * 0.36, -t * 0.28);
          vec2 b = p * 0.62 + vec2(-t * 0.31, t * 0.39);
          float nA = abs(tyNoise2(a) - 0.5);
          float nB = abs(tyNoise2(b + vec2(3.7, 1.9)) - 0.5);
          float web = 1.0 - smoothstep(0.0, 0.16, min(nA, nB));
          float web2 = 1.0 - smoothstep(0.0, 0.22, nA + nB);
          return clamp(web * 0.62 + web2 * 0.82, 0.0, 1.0);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec4 tyS = tySample(vWaterWorldPos.xz);
        float tyDepth = max(0.0, -tyS.r);
        vec3 tyAbsorb = exp(-vec3(0.42, 0.082, 0.068) * tyDepth * 0.55);
        vec3 tyDeep = mix(vec3(0.012, 0.075, 0.078), vec3(0.025, 0.058, 0.086), uStorm);
        vec3 tyMid = vec3(0.05, 0.36, 0.42);
        vec3 tyShallow = vec3(0.16, 0.78, 0.72);
        vec3 tyWaterCol = mix(tyDeep, tyMid, smoothstep(0.15, 0.75, tyAbsorb.g));
        diffuseColor.rgb = mix(tyWaterCol, tyShallow, clamp(tyAbsorb.r * 0.65 + tyAbsorb.g * 0.35, 0.0, 1.0) * (1.0 - smoothstep(1.2, 7.0, tyDepth)));
        // Clearer shallow turquoise bays so swimming fish schools & seabed shimmer cleanly underneath
        diffuseColor.a = mix(0.28, 0.96, smoothstep(0.0, 6.4, tyDepth));`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          float tyR = tyRipple(vWaterWorldPos.xz) * (0.65 + uStorm * 0.8);
          vec3 sigS = dFdx(-vViewPosition);
          vec3 sigT = dFdy(-vViewPosition);
          vec3 r1 = cross(sigT, normal);
          vec3 r2 = cross(normal, sigS);
          float det = dot(sigS, r1);
          vec3 grad = sign(det) * (dFdx(tyR) * r1 + dFdy(tyR) * r2);
          normal = normalize(abs(det) * normal - 0.34 * grad);
        }`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{
          vec3 Vw = normalize(cameraPosition - vWaterWorldPos);
          vec3 Nw = normalize(inverseTransformDirection(normal, viewMatrix));
          vec3 Lw = normalize(uSunDir);
          vec3 Rw = reflect(-Vw, Nw);
          float sunDot = max(dot(Rw, Lw), 0.0);
          float sparkle = step(0.84, tyNoise2(vWaterWorldPos.xz * 2.6 + vec2(uTime * 1.75, -uTime * 1.35)));
          float glitter = pow(sunDot, 900.0) * 4.2 + pow(sunDot, 84.0) * 0.34;
          float fres = 0.02 + 0.98 * pow(1.0 - max(dot(Nw, Vw), 0.0), 5.0);
          // Sunlit seabed caustics in shallow turquoise water (0..-5m)
          float caustMask = (1.0 - smoothstep(0.15, 5.2, tyDepth)) * smoothstep(0.0, 0.35, tyDepth) * (1.0 - uStorm * 0.84) * smoothstep(0.02, 0.24, Lw.y);
          float caust = tyCaustics(vWaterWorldPos.xz, uTime) * caustMask;
          outgoingLight += uSunCol * vec3(0.62, 0.96, 0.92) * caust * 0.56;
          // Preserve crisp underwater visibility when looking down into shallow bays; reflect sky at grazing angles
          float shallowRefl = mix(0.36, 0.62, smoothstep(0.5, 4.5, tyDepth));
          outgoingLight = mix(outgoingLight, uSkyCol * 1.05, fres * shallowRefl);
          outgoingLight += uSunCol * glitter * (0.55 + 1.6 * sparkle) * (1.0 - uStorm * 0.85);
          // Finer lacy shoreline surf foam + wind-crest spray
          float shore = 1.0 - smoothstep(0.0, 3.2, tyDepth);
          float rings = smoothstep(0.58, 0.98, sin(tyDepth * 6.0 - uTime * 2.15 + tyNoise2(vWaterWorldPos.xz * 0.09) * 5.2));
          float foamMacro = tyNoise2(vWaterWorldPos.xz * 0.72 + vec2(uTime * 0.28, uTime * 0.16));
          float foamFine = tyNoise2(vWaterWorldPos.xz * 2.9 - vec2(uTime * 0.45, -uTime * 0.35));
          float foamLace = smoothstep(0.24, 0.74, foamMacro * 0.62 + foamFine * 0.38 + shore * 0.25);
          float foam = shore * (rings * 0.74 + (1.0 - smoothstep(0.0, 0.58, tyDepth)) * 0.95) * foamLace;
          foam += smoothstep(0.80, 0.98, vWaveCrest) * 0.26 * smoothstep(0.35, 0.80, foamMacro);
          foam += smoothstep(0.14, 0.85, vWakeRipple) * 0.78;
          foam = clamp(foam, 0.0, 1.0);
          vec3 foamCol = vec3(0.93, 0.98, 1.0) * (0.52 + 0.48 * max(dot(Nw, Lw), 0.0));
          outgoingLight = mix(outgoingLight, foamCol, foam);
          diffuseColor.a = max(diffuseColor.a, clamp(foam + fres * 0.28, 0.0, 0.98));
        }
        #include <opaque_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => 'tython-ocean-gerstner-v2';
  protectCustomShaderMaterial(mat);
  return mat;
}

// ---------------------------------------------------------------------------------------------
// Sky dome + moons
// ---------------------------------------------------------------------------------------------

export interface TythonSkyHandle {
  group: THREE.Group;
  ashla: MoonHandle;
  bogan: MoonHandle;
  setAtmosphere(
    zenith: THREE.Color,
    horizon: THREE.Color,
    storm: number,
    mono: number,
    flash: number,
    flashCol: THREE.Color,
    sunDir?: THREE.Vector3,
    spaceBlend?: number,
    nightAmt?: number,
    camUp?: THREE.Vector3,
  ): void;
  update(time: number): void;
}

/** Keep an object centered on whichever camera renders it (sky-at-infinity), no per-frame CPU churn. */
function followCamera(obj: THREE.Object3D): void {
  obj.matrixAutoUpdate = false;
  obj.updateMatrix();
  obj.frustumCulled = false;
  const local = obj.matrix.clone();
  obj.onBeforeRender = (_r, _s, cam) => {
    obj.matrixWorld.makeTranslation(cam.position.x, cam.position.y, cam.position.z).multiply(local);
  };
}

export function createTythonSky(isMobile: boolean): TythonSkyHandle {
  const group = new THREE.Group();
  group.name = 'TythonScatteringSky';
  const uniforms = {
    uSunDir: { value: TYTHON_SUN_DIR.clone() },
    uTime: { value: 0 },
    uZenith: { value: new THREE.Color(0x3f78b8) },
    uHorizon: { value: new THREE.Color(0x9cc4e4) },
    uStorm: { value: 0 },
    uMono: { value: 0 },
    uFlash: { value: 0 },
    uFlashCol: { value: new THREE.Color(0xcce8ff) },
    uSpaceBlend: { value: 0 },
    uNight: { value: 0 },
    uCamUp: { value: new THREE.Vector3(0, 1, 0) },
  };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(12500, isMobile ? 32 : 48, isMobile ? 20 : 28),
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        uniform float uTime;
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform float uStorm;
        uniform float uMono;
        uniform float uFlash;
        uniform vec3 uFlashCol;
        uniform float uSpaceBlend;
        uniform float uNight;
        uniform vec3 uCamUp;
        varying vec3 vDir;
        ${CELESTIAL_GLSL_NOISE}
        void main() {
          vec3 d = normalize(vDir);
          vec3 U = normalize(uCamUp);
          float y = dot(d, U);
          vec3 L = normalize(uSunDir);
          float mu = dot(d, L);
          float sunElev = dot(L, U);
          float hor = pow(1.0 - clamp(y, 0.0, 1.0), 4.0);
          vec3 col = mix(uZenith, uHorizon, hor);
          if (y < 0.0) col = mix(uHorizon, uHorizon * 0.72, clamp(-y * 4.0, 0.0, 1.0));
          // Rayleigh phase shaping + warm Mie forward scattering around the orbiting sun
          float sunUp = smoothstep(-0.18, 0.14, sunElev);
          float dusk = exp(-pow((sunElev - 0.04) / 0.16, 2.0));
          col *= 0.84 + 0.16 * (0.75 * (1.0 + mu * mu));
          vec3 sunCol = mix(vec3(1.0, 0.88, 0.68), vec3(1.0, 0.42, 0.18), dusk * 0.82);
          float mie = pow(max(mu, 0.0), 6.0) * 0.34 + pow(max(mu, 0.0), 48.0) * 0.6;
          col += sunCol * mie * (1.0 - uStorm * 0.75) * (0.55 + 0.45 * hor) * sunUp * (1.0 - uSpaceBlend * 0.7);
          float storm = clamp(uStorm + uMono * 0.9, 0.0, 1.0) * (1.0 - uSpaceBlend);
          // Seamless ascent to deep cobalt -> outer space black + crisp procedural starfield
          vec3 spaceBg = vec3(0.004, 0.007, 0.016);
          col = mix(col, spaceBg, smoothstep(0.06, 0.88, uSpaceBlend));
          float starVis = clamp(max(uSpaceBlend * 1.15, uNight * smoothstep(0.04, 0.35, y) * (1.0 - storm)), 0.0, 1.0);
          if (starVis > 0.01) {
            vec3 sCell = floor(d * 240.0);
            vec3 sRnd = cHash33(sCell);
            float starOn = step(0.986, sRnd.x);
            vec3 sCtr = normalize(sCell + 0.2 + sRnd * 0.6);
            float starSharp = smoothstep(0.0026, 0.0005, length(d - sCtr));
            float tw = 0.78 + 0.22 * sin(uTime * 2.2 + sRnd.y * 40.0);
            vec3 sTint = mix(vec3(0.76, 0.88, 1.0), vec3(1.0, 0.90, 0.74), sRnd.z);
            col += sTint * starOn * starSharp * tw * starVis * 1.65;
          }
          // Sun disc (always crisp in space, atmospheric in day sky)
          col += mix(sunCol, vec3(1.0, 0.98, 0.92), uSpaceBlend) * pow(max(mu, 0.0), 1400.0) * 6.0 * (1.0 - uStorm * (1.0 - uSpaceBlend)) * max(sunUp, uSpaceBlend);
          // Warm golden sun shafts
          vec3 upv = abs(L.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
          vec3 t1 = normalize(cross(upv, L));
          vec3 t2 = cross(L, t1);
          float ang = atan(dot(d, t2), dot(d, t1));
          float shafts = 0.5 + 0.5 * sin(ang * 21.0 + cNoise3(vec3(ang * 3.0, uTime * 0.05, 0.0)) * 6.0);
          shafts = shafts * shafts * shafts;
          col += sunCol * shafts * pow(max(mu, 0.0), 3.0) * 0.18 * (1.0 - uStorm) * sunUp * (1.0 - uSpaceBlend);
          col = mix(col, uFlashCol, uFlash * (0.15 + 0.45 * storm));
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }
      `,
    }),
  );
  dome.renderOrder = -20;
  dome.userData.noShadow = true;
  followCamera(dome);
  group.add(dome);

  // Physical 3D spherical Moon Ashla lives directly in world space at TYTHON_ASHLA_CENTER;
  // keep sky-dome Ashla hidden and show dark-side crescent moon Bogan in the outer sky.
  const ashlaDir = TYTHON_ASHLA_CENTER.clone().sub(TYTHON_SPHERE_CENTER).normalize();
  const boganDir = new THREE.Vector3(-0.62, 0.44, 0.65).normalize();
  const skyTint = new THREE.Color(0x6e9bc2);
  const ashla = createMoon({ kind: 'ashla', radius: 340, lightDir: TYTHON_SUN_DIR, skyTint, skyBlend: 0.48, segments: isMobile ? 24 : 32, seed: 2.3, lite: isMobile });
  const bogan = createMoon({
    kind: 'bogan',
    radius: 360,
    lightDir: crescentLightDir(boganDir, TYTHON_SUN_DIR, 0.25),
    skyTint,
    skyBlend: 0.36,
    segments: isMobile ? 36 : 56,
    seed: 5.7,
    lite: isMobile,
  });
  ashla.mesh.position.copy(ashlaDir).multiplyScalar(9800);
  bogan.mesh.position.copy(boganDir).multiplyScalar(9800);
  ashla.mesh.visible = false;
  const ashlaGlow = createGlowSprite(0xa8ecff, 1800, 0.0);
  ashlaGlow.position.copy(ashla.mesh.position);
  ashlaGlow.visible = false;
  const boganGlow = createGlowSprite(0xff6a28, 1280, 0.18);
  boganGlow.position.copy(bogan.mesh.position);
  for (const o of [ashla.mesh, bogan.mesh, ashlaGlow, boganGlow]) {
    o.renderOrder = -19;
    followCamera(o);
    group.add(o);
  }

  return {
    group,
    ashla,
    bogan,
    setAtmosphere(zenith, horizon, storm, mono, flash, flashCol, sunDir, spaceBlend = 0, nightAmt = 0, camUp) {
      uniforms.uZenith.value.copy(zenith);
      uniforms.uHorizon.value.copy(horizon);
      uniforms.uStorm.value = storm;
      uniforms.uMono.value = mono;
      uniforms.uFlash.value = flash;
      uniforms.uFlashCol.value.copy(flashCol);
      uniforms.uSpaceBlend.value = spaceBlend;
      uniforms.uNight.value = nightAmt;
      if (camUp) uniforms.uCamUp.value.copy(camUp).normalize();
      if (sunDir) {
        uniforms.uSunDir.value.copy(sunDir).normalize();
        ashla.uniforms.uLightDir.value.copy(uniforms.uSunDir.value);
        bogan.uniforms.uLightDir.value.copy(uniforms.uSunDir.value);
      }
      bogan.uniforms.uSkyTint.value.copy(horizon);
      bogan.uniforms.uSkyBlend.value = THREE.MathUtils.lerp(0.36 * (1 - nightAmt * 0.85), 0.0, spaceBlend);
      ashla.mesh.visible = false;
      ashlaGlow.visible = false;
    },
    update(time) {
      uniforms.uTime.value = time;
      bogan.uniforms.uTime.value = time;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// GPU-wrapped instanced foliage (grass tufts, ferns, wildflowers)
// ---------------------------------------------------------------------------------------------

interface FoliageOptions {
  geometry: THREE.BufferGeometry;
  count: number;
  tile: number;
  fadeStart: number;
  fadeEnd: number;
  minH: number;
  maxH: number;
  minNy: number;
  sway: number;
  scaleMin: number;
  scaleMax: number;
  rnd: () => number;
  colors?: THREE.Color[];
  map?: THREE.Texture;
  alphaTest?: number;
}

function createCutoutCanvasTexture(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  w = 256,
  h = 256,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  // Faint low-alpha foliage base prevents dark mipmap halos while remaining far below alphaTest >= 0.45
  ctx.fillStyle = 'rgba(74, 84, 52, 0.02)';
  ctx.fillRect(0, 0, w, h);
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

function makeGrassCardTexture(rnd: () => number, isMobile = false): THREE.CanvasTexture {
  const sz = isMobile ? 128 : 256;
  const s = sz / 256;
  return createCutoutCanvasTexture((ctx) => {
    const w = 256;
    const h = 256;
    ctx.save();
    ctx.scale(s, s);
    const blades = 26;
    for (let i = 0; i < blades; i++) {
      const bx = w * (0.14 + (i / (blades - 1)) * 0.72) + (rnd() - 0.5) * 10;
      const tipH = h * (0.36 + rnd() * 0.58);
      const lean = (bx - w * 0.5) * (0.35 + rnd() * 0.55) + (rnd() - 0.5) * 34;
      const bw = 4.2 + rnd() * 4.4;
      const dry = rnd() < 0.28;
      const grad = ctx.createLinearGradient(bx, h, bx + lean, h - tipH);
      if (dry) {
        grad.addColorStop(0.0, 'rgba(54, 48, 30, 1.0)');
        grad.addColorStop(0.45, 'rgba(116, 104, 62, 1.0)');
        grad.addColorStop(1.0, 'rgba(176, 156, 98, 1.0)');
      } else {
        const oliveShift = Math.floor(rnd() * 24);
        grad.addColorStop(0.0, `rgba(${38 + oliveShift}, ${52 + oliveShift}, 28, 1.0)`);
        grad.addColorStop(0.5, `rgba(${78 + oliveShift}, ${98 + oliveShift}, 50, 1.0)`);
        grad.addColorStop(1.0, `rgba(${132 + oliveShift}, ${144 + oliveShift}, 82, 1.0)`);
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(bx - bw * 0.5, h);
      ctx.quadraticCurveTo(bx + lean * 0.42 - bw * 0.3, h - tipH * 0.54, bx + lean, h - tipH);
      ctx.quadraticCurveTo(bx + lean * 0.48 + bw * 0.35, h - tipH * 0.52, bx + bw * 0.5, h);
      ctx.closePath();
      ctx.fill();

      // Occasional delicate highland grass seed-head spikes
      if (rnd() < 0.22) {
        ctx.fillStyle = 'rgba(182, 164, 114, 1.0)';
        for (let st = 0; st < 5; st++) {
          const t = 0.72 + st * 0.055;
          const sx = bx + lean * t + (st % 2 === 0 ? -2.2 : 2.2);
          const sy = h - tipH * t;
          ctx.beginPath();
          ctx.ellipse(sx, sy, 2.2, 4.4, (st % 2 === 0 ? -0.4 : 0.4), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }, sz, sz);
}

function makeFernFrondTexture(rnd: () => number, isMobile = false): THREE.CanvasTexture {
  const sz = isMobile ? 128 : 256;
  const s = sz / 256;
  return createCutoutCanvasTexture((ctx) => {
    const w = 256;
    const h = 256;
    ctx.save();
    ctx.scale(s, s);
    const cx = w * 0.5;
    // Central woody olive rachis
    ctx.strokeStyle = 'rgba(66, 76, 38, 1.0)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(cx, h - 2);
    ctx.lineTo(cx, h * 0.06);
    ctx.stroke();

    const pairs = 19;
    for (let i = 0; i < pairs; i++) {
      const t = i / (pairs - 1);
      const y = h * (0.91 - t * 0.82);
      const env = Math.sin(Math.pow(t, 0.78) * Math.PI);
      const pinnaLen = w * (0.08 + 0.39 * env);
      const pinnaW = 5.5 + 5.0 * env;
      for (const side of [-1, 1]) {
        const tipX = cx + side * pinnaLen;
        const tipY = y - pinnaLen * (0.18 + t * 0.14);
        const shade = Math.floor(t * 28 + rnd() * 14);
        ctx.fillStyle = `rgba(${56 + shade}, ${82 + shade}, ${40 + Math.floor(shade * 0.5)}, 1.0)`;
        ctx.beginPath();
        ctx.moveTo(cx, y + pinnaW * 0.28);
        ctx.quadraticCurveTo(cx + side * pinnaLen * 0.48, y - pinnaW * 0.72, tipX, tipY);
        ctx.quadraticCurveTo(cx + side * pinnaLen * 0.54, y + pinnaW * 0.62, cx, y - pinnaW * 0.25);
        ctx.closePath();
        ctx.fill();

        // Serrated sub-lobes along each pinna
        const lobes = Math.max(2, Math.floor(pinnaLen / 16));
        for (let l = 1; l < lobes; l++) {
          const lt = l / lobes;
          const lx = cx + side * pinnaLen * lt;
          const ly = y + (tipY - y) * lt;
          ctx.fillStyle = `rgba(${74 + shade}, ${102 + shade}, ${48 + Math.floor(shade * 0.5)}, 1.0)`;
          ctx.beginPath();
          ctx.ellipse(lx, ly, pinnaW * 0.34, pinnaW * 0.58, side * 0.45, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }, sz, sz);
}

function makeWildflowerTexture(rnd: () => number, isMobile = false): THREE.CanvasTexture {
  const sz = isMobile ? 128 : 256;
  const s = sz / 256;
  return createCutoutCanvasTexture((ctx) => {
    const w = 256;
    const h = 256;
    ctx.save();
    ctx.scale(s, s);
    const stems = 7;
    for (let i = 0; i < stems; i++) {
      const bx = w * (0.28 + (i / (stems - 1)) * 0.44) + (rnd() - 0.5) * 10;
      const topX = w * (0.16 + (i / (stems - 1)) * 0.68) + (rnd() - 0.5) * 18;
      const topY = h * (0.14 + rnd() * 0.30);
      // Slender sage-olive stem
      ctx.strokeStyle = 'rgba(72, 92, 52, 1.0)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(bx, h);
      ctx.quadraticCurveTo((bx + topX) * 0.5, h * 0.58, topX, topY);
      ctx.stroke();

      // Tiny paired leaves along mid-stem
      for (let lf = 0; lf < 3; lf++) {
        const lt = 0.28 + lf * 0.2;
        const lx = bx + (topX - bx) * lt;
        const ly = h - (h - topY) * lt;
        ctx.fillStyle = 'rgba(84, 106, 58, 1.0)';
        ctx.beginPath();
        ctx.ellipse(lx + (lf % 2 === 0 ? -9 : 9), ly, 10, 4.2, lf % 2 === 0 ? -0.55 : 0.55, 0, Math.PI * 2);
        ctx.fill();
      }

      // Delicate cluster of pale florets (white/cream so instanceColor tints cleanly into heather/yarrow/buttercup)
      const florets = 5 + Math.floor(rnd() * 4);
      for (let f = 0; f < florets; f++) {
        const ang = (f / florets) * Math.PI * 2 + rnd() * 0.5;
        const rad = f === 0 ? 0 : 7 + rnd() * 9;
        const fx = topX + Math.cos(ang) * rad;
        const fy = topY + Math.sin(ang) * rad * 0.85;
        const fr = 4.6 + rnd() * 3.4;
        ctx.fillStyle = 'rgba(244, 240, 228, 1.0)';
        ctx.beginPath();
        ctx.arc(fx, fy, fr, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(206, 186, 128, 1.0)';
        ctx.beginPath();
        ctx.arc(fx, fy, fr * 0.34, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }, sz, sz);
}

function createWrappedFoliage(shared: TythonSharedUniforms, o: FoliageOptions, cacheKey: string): THREE.InstancedMesh {
  const mat = new THREE.MeshLambertMaterial({
    map: o.map,
    alphaTest: o.alphaTest ?? 0,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const local = {
    uTile: { value: o.tile },
    uFade: { value: new THREE.Vector2(o.fadeStart, o.fadeEnd) },
    uHRange: { value: new THREE.Vector2(o.minH, o.maxH) },
    uMinNy: { value: o.minNy },
    uSway: { value: o.sway },
  };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uCam = shared.uCam;
    shader.uniforms.uTyHeight = shared.uTyHeight;
    shader.uniforms.uTyN = shared.uTyN;
    Object.assign(shader.uniforms, local);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec3 uCam;
        uniform float uTile;
        uniform vec2 uFade;
        uniform vec2 uHRange;
        uniform float uMinNy;
        uniform float uSway;
        ${HEIGHT_GLSL}`,
      )
      .replace(
        '#include <project_vertex>',
        `vec3 tyOff = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);
        vec3 tyRel = (instanceMatrix * vec4(transformed, 1.0)).xyz - tyOff;
        vec2 tyW = mod(tyOff.xz - uCam.xz + uTile * 0.5, uTile) - uTile * 0.5 + uCam.xz;
        vec4 tyS = tySample(tyW);
        float tyDist = length(vec3(tyW.x - uCam.x, (tyS.r - uCam.y) * 1.4, tyW.y - uCam.z));
        float tyFade = 1.0 - smoothstep(uFade.x, uFade.y, tyDist);
        tyFade *= tyS.g;
        tyFade *= smoothstep(uHRange.x, uHRange.x + 1.5, tyS.r) * (1.0 - smoothstep(uHRange.y - 6.0, uHRange.y, tyS.r));
        tyFade *= smoothstep(uMinNy, uMinNy + 0.06, tyS.b);
        float tyHt = max(tyRel.y, 0.0);
        float tyGust = sin(uTime * 1.6 + tyW.x * 0.13 + tyW.y * 0.09) * 0.6 + sin(uTime * 3.7 + tyW.x * 0.41 - tyW.y * 0.27) * 0.25 + 0.35;
        vec2 tyWind = normalize(vec2(0.8, 0.45));
        tyRel.xz += tyWind * tyGust * uSway * tyHt * tyHt;
        tyRel.y -= uSway * 0.18 * abs(tyGust) * tyHt * tyHt;
        tyRel *= tyFade;
        vec4 mvPosition = modelViewMatrix * vec4(tyW.x + tyRel.x, tyS.r - 0.08 + tyRel.y, tyW.y + tyRel.z, 1.0);
        gl_Position = projectionMatrix * mvPosition;`,
      );
    // Keep soft up-facing normals on both blade faces (no dark back-face flip)
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      `#include <normal_fragment_begin>
      normal = normalize(vNormal);`,
    );
  };
  mat.customProgramCacheKey = () => cacheKey;
  protectCustomShaderMaterial(mat);

  const mesh = new THREE.InstancedMesh(o.geometry, mat, o.count);
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  for (let i = 0; i < o.count; i++) {
    dummy.position.set(o.rnd() * o.tile, 0, o.rnd() * o.tile);
    dummy.rotation.set((o.rnd() - 0.5) * 0.18, o.rnd() * Math.PI * 2, (o.rnd() - 0.5) * 0.18);
    const s = o.scaleMin + o.rnd() * (o.scaleMax - o.scaleMin);
    dummy.scale.set(s, s * (0.78 + o.rnd() * 0.46), s);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    if (o.colors) {
      col.copy(o.colors[Math.floor(o.rnd() * o.colors.length)]);
      mesh.setColorAt(i, col);
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.noShadow = true;
  return mesh;
}

function finishGeo(positions: number[], colors: number[], uvs?: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  if (uvs) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < normals.length; i += 3) {
    normals[i + 1] = 1; // soft up-facing normals: grass reads evenly lit like key-art foliage
  }
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return g;
}

function pushQuadStrip(
  pos: number[],
  colArr: number[],
  pts: THREE.Vector3[],
  widths: number[],
  side: THREE.Vector3,
  c0: THREE.Color,
  c1: THREE.Color,
  uvArr?: number[],
): void {
  for (let s = 0; s < pts.length - 1; s++) {
    const a = pts[s];
    const b = pts[s + 1];
    const wa = widths[s] * 0.5;
    const wb = widths[s + 1] * 0.5;
    const al = a.clone().addScaledVector(side, -wa);
    const ar = a.clone().addScaledVector(side, wa);
    const bl = b.clone().addScaledVector(side, -wb);
    const br = b.clone().addScaledVector(side, wb);
    const ta = s / (pts.length - 1);
    const tb = (s + 1) / (pts.length - 1);
    const ca = c0.clone().lerp(c1, ta);
    const cb = c0.clone().lerp(c1, tb);
    const verts: [THREE.Vector3, THREE.Color, number, number][] = [
      [al, ca, 0, ta],
      [ar, ca, 1, ta],
      [br, cb, 1, tb],
      [al, ca, 0, ta],
      [br, cb, 1, tb],
      [bl, cb, 0, tb],
    ];
    for (const [v, c, u, vv] of verts) {
      pos.push(v.x, v.y, v.z);
      colArr.push(c.r, c.g, c.b);
      if (uvArr) uvArr.push(u, vv);
    }
  }
}

function buildGrassTuftGeometry(rnd: () => number): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const uvs: number[] = [];
  // 3 intersecting slightly bowed botanical grass cards at 0 / 60 / 120 deg
  const cLo = new THREE.Color(0.62, 0.64, 0.58);
  const cHi = new THREE.Color(1.0, 1.0, 0.95);
  for (let c = 0; c < 3; c++) {
    const ang = (c / 3) * Math.PI + rnd() * 0.35;
    const side = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
    const bow = new THREE.Vector3(-side.z, 0, side.x);
    const w = 0.62 + rnd() * 0.24;
    const hgt = 0.44 + rnd() * 0.28;
    const tilt = (rnd() - 0.5) * 0.16;
    const pts = [
      new THREE.Vector3(0, 0, 0),
      bow.clone().multiplyScalar(tilt * 0.45).setY(hgt * 0.52),
      bow.clone().multiplyScalar(tilt).setY(hgt),
    ];
    pushQuadStrip(pos, col, pts, [w * 0.92, w, w * 1.06], side, cLo, cHi, uvs);
  }
  return finishGeo(pos, col, uvs);
}

function buildFernGeometry(rnd: () => number): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const uvs: number[] = [];
  const cLo = new THREE.Color(0.58, 0.62, 0.54);
  const cHi = new THREE.Color(1.0, 1.0, 0.94);
  const fronds = 6;
  for (let f = 0; f < fronds; f++) {
    const ang = (f / fronds) * Math.PI * 2 + rnd() * 0.45;
    const len = 0.82 + rnd() * 0.46;
    const dir = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const pts: THREE.Vector3[] = [];
    const widths: number[] = [];
    const cardW = 0.54 + rnd() * 0.18;
    for (let s = 0; s <= 4; s++) {
      const t = s / 4;
      pts.push(dir.clone().multiplyScalar(len * t).setY(Math.sin(t * Math.PI * 0.82) * len * 0.48));
      widths.push(cardW);
    }
    pushQuadStrip(pos, col, pts, widths, side, cLo, cHi, uvs);
  }
  return finishGeo(pos, col, uvs);
}

function buildFlowerGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const uvs: number[] = [];
  const cLo = new THREE.Color(0.76, 0.78, 0.72);
  const cHi = new THREE.Color(1.0, 1.0, 1.0);
  for (let k = 0; k < 2; k++) {
    const a = k * Math.PI * 0.5 + 0.2;
    const side = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    pushQuadStrip(
      pos,
      col,
      [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.48, 0)],
      [0.44, 0.48],
      side,
      cLo,
      cHi,
      uvs,
    );
  }
  return finishGeo(pos, col, uvs);
}

export interface TythonFoliage {
  grass: THREE.InstancedMesh;
  ferns: THREE.InstancedMesh;
  flowers: THREE.InstancedMesh;
}

export function createTythonFoliage(shared: TythonSharedUniforms, isMobile: boolean, rnd: () => number): TythonFoliage {
  const grassTex = makeGrassCardTexture(rnd, isMobile);
  const fernTex = makeFernFrondTexture(rnd, isMobile);
  const flowerTex = makeWildflowerTexture(rnd, isMobile);
  const grassCols = [
    new THREE.Color(0.92, 0.95, 0.84),
    new THREE.Color(0.84, 0.88, 0.76),
    new THREE.Color(0.98, 0.90, 0.74),
    new THREE.Color(0.78, 0.84, 0.72),
    new THREE.Color(0.90, 0.86, 0.72),
  ];
  const grass = createWrappedFoliage(
    shared,
    {
      geometry: buildGrassTuftGeometry(rnd),
      count: isMobile ? 900 : 8200,
      tile: isMobile ? 90 : 120,
      fadeStart: isMobile ? 26 : 42,
      fadeEnd: isMobile ? 40 : 60,
      minH: 3.4,
      maxH: 94,
      minNy: 0.84,
      sway: 0.48,
      scaleMin: 0.78,
      scaleMax: 1.45,
      rnd,
      colors: grassCols,
      map: grassTex,
      alphaTest: 0.48,
    },
    'tython-grass-v2',
  );
  const fernCols = [
    new THREE.Color(0.88, 0.94, 0.82),
    new THREE.Color(0.76, 0.84, 0.70),
    new THREE.Color(0.94, 0.88, 0.72),
  ];
  const ferns = createWrappedFoliage(
    shared,
    {
      geometry: buildFernGeometry(rnd),
      count: isMobile ? 420 : 1450,
      tile: isMobile ? 120 : 160,
      fadeStart: isMobile ? 34 : 58,
      fadeEnd: isMobile ? 50 : 82,
      minH: 3.0,
      maxH: 72,
      minNy: 0.76,
      sway: 0.22,
      scaleMin: 0.82,
      scaleMax: 1.65,
      rnd,
      colors: fernCols,
      map: fernTex,
      alphaTest: 0.48,
    },
    'tython-fern-v2',
  );
  // Muted highland heather, yarrow cream, pale ochre-gold & dusty mountain flora (never neon)
  const flowerCols = [
    new THREE.Color(0.95, 0.92, 0.84),
    new THREE.Color(0.92, 0.84, 0.56),
    new THREE.Color(0.76, 0.64, 0.82),
    new THREE.Color(0.84, 0.68, 0.62),
    new THREE.Color(0.74, 0.80, 0.88),
  ];
  const flowers = createWrappedFoliage(
    shared,
    {
      geometry: buildFlowerGeometry(),
      count: isMobile ? 620 : 2100,
      tile: isMobile ? 80 : 110,
      fadeStart: isMobile ? 22 : 36,
      fadeEnd: isMobile ? 34 : 52,
      minH: 4.2,
      maxH: 70,
      minNy: 0.88,
      sway: 0.58,
      scaleMin: 0.8,
      scaleMax: 1.35,
      rnd,
      colors: flowerCols,
      map: flowerTex,
      alphaTest: 0.46,
    },
    'tython-flower-v2',
  );
  return { grass, ferns, flowers };
}

// ---------------------------------------------------------------------------------------------
// Organic trees (alpha-cutout botanical broadleaf & conifer canopy cards on gnarled branches)
// ---------------------------------------------------------------------------------------------

function canvasTexture(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, w = 256, h = 256): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function makeBarkTexture(rnd: () => number, isMobile = false): THREE.Texture {
  const sz = isMobile ? 128 : 256;
  const s = sz / 256;
  return canvasTexture((ctx) => {
    const w = 256;
    const h = 256;
    ctx.save();
    ctx.scale(s, s);
    ctx.fillStyle = '#483b2f';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 240; i++) {
      const x = rnd() * w;
      const shade = 38 + Math.floor(rnd() * 48);
      ctx.strokeStyle = `rgba(${shade + 18},${shade + 9},${shade - 4},${0.26 + rnd() * 0.44})`;
      ctx.lineWidth = 1 + rnd() * 3.2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      let cx = x;
      for (let y = 0; y <= h; y += 16) {
        cx += (rnd() - 0.5) * 6;
        ctx.lineTo(cx, y);
      }
      ctx.stroke();
    }
    for (let i = 0; i < 75; i++) {
      ctx.fillStyle = `rgba(78,94,58,${0.10 + rnd() * 0.16})`;
      ctx.fillRect(rnd() * w, rnd() * h, 6 + rnd() * 18, 4 + rnd() * 11);
    }
    ctx.restore();
  }, sz, sz);
}

function makeBroadleafCanopyTexture(rnd: () => number, isMobile = false): THREE.CanvasTexture {
  const sz = isMobile ? 256 : 512;
  const s = sz / 512;
  return createCutoutCanvasTexture((ctx) => {
    const w = 512;
    const h = 512;
    ctx.save();
    ctx.scale(s, s);
    const cx = w * 0.5;
    const cy = h * 0.54;
    // Woody interior twigs fanning out from branch hub
    const twigs = 9;
    const twigTips: [number, number][] = [];
    for (let t = 0; t < twigs; t++) {
      const ang = -Math.PI * 0.92 + (t / (twigs - 1)) * Math.PI * 1.84 + (rnd() - 0.5) * 0.28;
      const len = w * (0.24 + rnd() * 0.17);
      const tx = cx + Math.cos(ang) * len;
      const ty = cy + Math.sin(ang) * len * 0.92;
      twigTips.push([tx, ty]);
      ctx.strokeStyle = 'rgba(66, 54, 40, 1.0)';
      ctx.lineWidth = 4.5 + rnd() * 2.5;
      ctx.beginPath();
      ctx.moveTo(cx, cy + 28);
      ctx.quadraticCurveTo((cx + tx) * 0.5 + (rnd() - 0.5) * 18, (cy + ty) * 0.5, tx, ty);
      ctx.stroke();
    }

    // Layered botanical leaves (deep shaded olive interior -> sunlit sage/ochre outer leaves)
    const leafCount = 92;
    for (let i = 0; i < leafCount; i++) {
      const hub = i < twigs * 6 ? twigTips[i % twigs] : [cx, cy];
      const rad = i < twigs * 6 ? 12 + rnd() * 64 : 16 + rnd() * 135;
      const ang = rnd() * Math.PI * 2;
      const lx = Math.max(26, Math.min(w - 26, hub[0] + Math.cos(ang) * rad));
      const ly = Math.max(26, Math.min(h - 26, hub[1] + Math.sin(ang) * rad * 0.92));
      const distNorm = Math.min(1, Math.hypot(lx - cx, ly - cy) / (w * 0.44));
      const len = 24 + rnd() * 22;
      const wid = len * (0.42 + rnd() * 0.18);
      const rot = Math.atan2(ly - cy, lx - cx) + (rnd() - 0.5) * 0.9;
      const warmOchre = rnd() < 0.16;
      const lit = 0.55 + distNorm * 0.45 + (rnd() - 0.5) * 0.16;
      const r = Math.min(255, Math.floor((warmOchre ? 128 : 76) * lit));
      const g = Math.min(255, Math.floor((warmOchre ? 114 : 98) * lit));
      const b = Math.min(255, Math.floor((warmOchre ? 64 : 54) * lit));

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);
      ctx.fillStyle = `rgba(${r},${g},${b},1.0)`;
      ctx.beginPath();
      ctx.moveTo(-len * 0.52, 0);
      ctx.quadraticCurveTo(-len * 0.1, -wid, len * 0.55, 0);
      ctx.quadraticCurveTo(-len * 0.1, wid, -len * 0.52, 0);
      ctx.closePath();
      ctx.fill();
      // Subtle central midrib vein
      ctx.strokeStyle = `rgba(${Math.min(255, r + 22)},${Math.min(255, g + 24)},${Math.min(255, b + 12)},0.75)`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-len * 0.44, 0);
      ctx.lineTo(len * 0.42, 0);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }, sz, sz);
}

function makeConiferBoughTexture(rnd: () => number, isMobile = false): THREE.CanvasTexture {
  const sz = isMobile ? 256 : 512;
  const s = sz / 512;
  return createCutoutCanvasTexture((ctx) => {
    const w = 512;
    const h = 512;
    ctx.save();
    ctx.scale(s, s);
    const cx = w * 0.5;
    // Central woody branch running from base (y=h) to tip (y=0.06*h)
    ctx.strokeStyle = 'rgba(68, 52, 38, 1.0)';
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.moveTo(cx, h);
    ctx.lineTo(cx, h * 0.08);
    ctx.stroke();

    // Lateral sub-twigs & feathery highland pine/hemlock needle clusters
    const rows = 15;
    for (let r = 0; r < rows; r++) {
      const t = r / (rows - 1);
      const y = h * (0.94 - t * 0.84);
      const span = w * (0.09 + 0.39 * Math.sin(Math.pow(t, 0.72) * Math.PI));
      for (const side of [-1, 1]) {
        const endX = cx + side * span;
        const endY = y - span * (0.34 + t * 0.20);
        ctx.strokeStyle = 'rgba(62, 48, 34, 1.0)';
        ctx.lineWidth = 4.2 * (1 - t * 0.55);
        ctx.beginPath();
        ctx.moveTo(cx, y);
        ctx.lineTo(endX, endY);
        ctx.stroke();

        const needles = 16 + Math.floor(span * 0.14);
        for (let n = 0; n < needles; n++) {
          const nt = n / needles;
          const nx = cx + (endX - cx) * nt;
          const ny = y + (endY - y) * nt;
          const nLen = 14 + rnd() * 20 * (1 - nt * 0.35);
          const nAng = Math.atan2(endY - y, endX - cx) + (n % 2 === 0 ? -0.68 : 0.68) + (rnd() - 0.5) * 0.25;
          const lit = 0.62 + nt * 0.32 + t * 0.14 + (rnd() - 0.5) * 0.14;
          const cr = Math.min(255, Math.floor(54 * lit));
          const cg = Math.min(255, Math.floor(84 * lit));
          const cb = Math.min(255, Math.floor(54 * lit));
          ctx.strokeStyle = `rgba(${cr},${cg},${cb},1.0)`;
          ctx.lineWidth = 2.6 + rnd() * 1.4;
          ctx.beginPath();
          ctx.moveTo(nx, ny);
          ctx.lineTo(nx + Math.cos(nAng) * nLen, ny + Math.sin(nAng) * nLen);
          ctx.stroke();
        }
      }
    }
    // Dense apex needle tuft
    for (let k = 0; k < 24; k++) {
      const a = -Math.PI * 0.85 + (k / 23) * Math.PI * 0.7;
      const len = 18 + rnd() * 24;
      ctx.strokeStyle = 'rgba(72, 102, 66, 1.0)';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(cx, h * 0.11);
      ctx.lineTo(cx + Math.cos(a) * len, h * 0.11 + Math.sin(a) * len);
      ctx.stroke();
    }
    ctx.restore();
  }, sz, sz);
}

function makeScrubBushTexture(rnd: () => number, isMobile = false): THREE.CanvasTexture {
  const sz = isMobile ? 128 : 256;
  const s = sz / 256;
  return createCutoutCanvasTexture((ctx) => {
    const w = 256;
    const h = 256;
    ctx.save();
    ctx.scale(s, s);
    const cx = w * 0.5;
    // Woody highland scrub stems fanning up from ground base
    for (let st = 0; st < 11; st++) {
      const bx = cx + (rnd() - 0.5) * 36;
      const tx = w * (0.12 + (st / 10) * 0.76) + (rnd() - 0.5) * 16;
      const ty = h * (0.14 + rnd() * 0.34);
      ctx.strokeStyle = 'rgba(72, 58, 44, 1.0)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(bx, h);
      ctx.quadraticCurveTo((bx + tx) * 0.5, h * 0.62, tx, ty);
      ctx.stroke();

      const clusters = 9;
      for (let c = 0; c < clusters; c++) {
        const ct = 0.25 + (c / (clusters - 1)) * 0.75;
        const lx = bx + (tx - bx) * ct + (rnd() - 0.5) * 20;
        const ly = h - (h - ty) * ct + (rnd() - 0.5) * 16;
        const warm = rnd() < 0.25;
        const lit = 0.65 + ct * 0.35 + (rnd() - 0.5) * 0.14;
        const r = Math.min(255, Math.floor((warm ? 126 : 82) * lit));
        const g = Math.min(255, Math.floor((warm ? 112 : 98) * lit));
        const b = Math.min(255, Math.floor((warm ? 66 : 60) * lit));
        ctx.fillStyle = `rgba(${r},${g},${b},1.0)`;
        ctx.beginPath();
        ctx.ellipse(lx, ly, 10 + rnd() * 8, 5 + rnd() * 4, rnd() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }, sz, sz);
}

function prepGeo(g: THREE.BufferGeometry, color: THREE.Color, topColor?: THREE.Color): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  const pos = ng.attributes.position as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3);
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    minY = Math.min(minY, pos.getY(i));
    maxY = Math.max(maxY, pos.getY(i));
  }
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = maxY > minY ? (pos.getY(i) - minY) / (maxY - minY) : 0;
    c.copy(color);
    if (topColor) c.lerp(topColor, t);
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  ng.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  if (!ng.attributes.uv) {
    ng.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  return ng;
}

function jitterBlob(g: THREE.BufferGeometry, rnd: () => number, amt: number): THREE.BufferGeometry {
  g.deleteAttribute('normal');
  const m = mergeVertices(g);
  const pos = m.attributes.position as THREE.BufferAttribute;
  const map = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    let k = map.get(key);
    if (k === undefined) {
      k = 1 + (rnd() - 0.5) * amt;
      map.set(key, k);
    }
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k, pos.getZ(i) * k);
  }
  m.computeVertexNormals();
  return m;
}

function branch(from: THREE.Vector3, dir: THREE.Vector3, len: number, r0: number, r1: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r1, r0, len, 7, 2);
  g.translate(0, len * 0.5, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  g.applyQuaternion(q);
  g.translate(from.x, from.y, from.z);
  return g;
}

function makeBotanicalCard(
  center: THREE.Vector3,
  width: number,
  height: number,
  rotY: number,
  tiltX: number,
  tiltZ: number,
  crownCenter: THREE.Vector3,
  cLo: THREE.Color,
  cHi: THREE.Color,
): THREE.BufferGeometry {
  // Slightly cupped 2x2 plane so canopy cards read full and volumetric from every viewing angle
  const g = new THREE.PlaneGeometry(width, height, 2, 2);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i) / (width * 0.5);
    const py = pos.getY(i) / (height * 0.5);
    pos.setZ(i, -(px * px + py * py) * 0.16 * Math.min(width, height));
  }
  g.rotateX(tiltX);
  g.rotateZ(tiltZ);
  g.rotateY(rotY);
  g.translate(center.x, center.y, center.z);
  const ng = g.toNonIndexed();
  const nPos = ng.attributes.position as THREE.BufferAttribute;
  const nrm = new Float32Array(nPos.count * 3);
  const col = new Float32Array(nPos.count * 3);
  const tmpN = new THREE.Vector3();
  const tmpC = new THREE.Color();
  for (let i = 0; i < nPos.count; i++) {
    tmpN.set(nPos.getX(i) - crownCenter.x, nPos.getY(i) - crownCenter.y + 1.8, nPos.getZ(i) - crownCenter.z).normalize();
    nrm[i * 3] = tmpN.x;
    nrm[i * 3 + 1] = tmpN.y;
    nrm[i * 3 + 2] = tmpN.z;
    const ht = THREE.MathUtils.clamp((nPos.getY(i) - (crownCenter.y - 3.2)) / 6.2, 0, 1);
    tmpC.copy(cLo).lerp(cHi, ht);
    col[i * 3] = tmpC.r;
    col[i * 3 + 1] = tmpC.g;
    col[i * 3 + 2] = tmpC.b;
  }
  ng.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  ng.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return ng;
}

function buildBroadleafTree(rnd: () => number): { bark: THREE.BufferGeometry; leaves: THREE.BufferGeometry } {
  const barkCol = new THREE.Color(0.82, 0.78, 0.72);
  const barkParts: THREE.BufferGeometry[] = [];
  const leafParts: THREE.BufferGeometry[] = [];

  // Flared root buttress extended deeply to y = -1.1 + crooked gnarled trunk in two segments
  const midTrunk = new THREE.Vector3(0.14, 2.3, -0.08);
  const trunkTop = new THREE.Vector3(0.28, 4.9, 0.12);
  barkParts.push(branch(new THREE.Vector3(0, -1.1, 0), midTrunk.clone().add(new THREE.Vector3(0, 1.1, 0)), midTrunk.length() + 1.1, 0.54, 0.32));
  barkParts.push(branch(midTrunk, trunkTop.clone().sub(midTrunk), trunkTop.distanceTo(midTrunk), 0.32, 0.22));

  const crownCenter = new THREE.Vector3(trunkTop.x, trunkTop.y + 1.3, trunkTop.z);
  const leafLo = new THREE.Color(0.56, 0.60, 0.50);
  const leafHi = new THREE.Color(1.0, 1.0, 0.94);

  const addCanopyCluster = (pos: THREE.Vector3, size: number) => {
    // 3 intersecting angled botanical leaf cards per bough hub (airy silhouette, zero spheres!)
    for (let k = 0; k < 3; k++) {
      const ry = (k / 3) * Math.PI + rnd() * 0.45;
      const tx = (rnd() - 0.5) * 0.65 + (k === 2 ? 0.68 : 0.2);
      const tz = (rnd() - 0.5) * 0.55;
      leafParts.push(
        makeBotanicalCard(
          pos.clone().add(new THREE.Vector3((rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.35, (rnd() - 0.5) * 0.4)),
          size * (0.95 + rnd() * 0.25),
          size * (0.85 + rnd() * 0.22),
          ry,
          tx,
          tz,
          crownCenter,
          leafLo,
          leafHi,
        ),
      );
    }
  };

  const nb = 5;
  for (let b = 0; b < nb; b++) {
    const az = (b / nb) * Math.PI * 2 + rnd() * 0.55;
    const startY = 2.8 + rnd() * 1.7;
    const frac = startY / 4.9;
    const start = new THREE.Vector3(trunkTop.x * frac, startY, trunkTop.z * frac);
    const tilt = 0.72 + rnd() * 0.42;
    const dir = new THREE.Vector3(Math.cos(az) * Math.sin(tilt), Math.cos(tilt), Math.sin(az) * Math.sin(tilt));
    const len = 2.5 + rnd() * 1.5;
    barkParts.push(branch(start, dir, len, 0.16, 0.065));
    const tip = start.clone().addScaledVector(dir, len);

    const dir2 = dir.clone().add(new THREE.Vector3((rnd() - 0.5) * 0.85, 0.48, (rnd() - 0.5) * 0.85)).normalize();
    const mid = start.clone().addScaledVector(dir, len * 0.56);
    barkParts.push(branch(mid, dir2, len * 0.58, 0.08, 0.032));
    const tip2 = mid.clone().addScaledVector(dir2, len * 0.58);

    addCanopyCluster(tip, 3.1 + rnd() * 0.9);
    addCanopyCluster(tip2, 2.6 + rnd() * 0.8);
  }

  // Crown apex botanical clusters
  addCanopyCluster(trunkTop.clone().add(new THREE.Vector3(0, 1.5, 0)), 3.8);
  addCanopyCluster(trunkTop.clone().add(new THREE.Vector3(0.5, 2.3, -0.4)), 3.0);

  return {
    bark: mergeGeometries(barkParts.map((g) => prepGeo(g, barkCol)))!,
    leaves: mergeGeometries(leafParts)!,
  };
}

function buildConiferTree(rnd: () => number): { bark: THREE.BufferGeometry; leaves: THREE.BufferGeometry } {
  const barkCol = new THREE.Color(0.74, 0.68, 0.62);
  const barkParts: THREE.BufferGeometry[] = [];
  barkParts.push(branch(new THREE.Vector3(0, -1.1, 0), new THREE.Vector3(0, 1, 0), 13.55, 0.42, 0.07));

  const boughPos: number[] = [];
  const boughCol: number[] = [];
  const boughUv: number[] = [];
  const boughNrm: number[] = [];
  const baseLo = new THREE.Color(0.38, 0.46, 0.39);
  const baseHi = new THREE.Color(0.84, 0.90, 0.80);
  const crownLo = new THREE.Color(0.54, 0.62, 0.52);
  const crownHi = new THREE.Color(1.0, 1.0, 0.93);
  const tierLo = new THREE.Color();
  const tierHi = new THREE.Color();

  // 8 ascending whorls of fuller, height-shaded drooping pine/cedar needle bough cards (zero cones!)
  const tiers = 8;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const yBase = 1.9 + t * 9.8;
    const boughs = i < 5 ? 7 : 5;
    const bLen = (3.95 - t * 2.7) * (0.92 + rnd() * 0.22);
    const bWid = bLen * 0.86;
    tierLo.copy(baseLo).lerp(crownLo, t);
    tierHi.copy(baseHi).lerp(crownHi, t);
    for (let b = 0; b < boughs; b++) {
      const ang = (b / boughs) * Math.PI * 2 + i * 0.58 + (rnd() - 0.5) * 0.32;
      const dir = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
      const side = new THREE.Vector3(-dir.z, 0, dir.x);
      const droop = 0.72 - t * 0.44;
      const p0 = dir.clone().multiplyScalar(0.10).setY(yBase);
      const p1 = dir.clone().multiplyScalar(bLen * 0.52).setY(yBase - droop * 0.35 + t * 0.22);
      const p2 = dir.clone().multiplyScalar(bLen).setY(yBase - droop + t * 0.16);

      const startIdx = boughPos.length / 3;
      pushQuadStrip(boughPos, boughCol, [p0, p1, p2], [bWid * 0.76, bWid, bWid * 0.90], side, tierLo, tierHi, boughUv);
      const endIdx = boughPos.length / 3;
      const nrmVec = dir.clone().multiplyScalar(0.42).setY(0.91).normalize();
      for (let v = startIdx; v < endIdx; v++) {
        boughNrm.push(nrmVec.x, nrmVec.y, nrmVec.z);
      }
    }
  }

  // Crossed apical leader bough cards at the tree crown
  for (let k = 0; k < 2; k++) {
    const a = k * Math.PI * 0.5 + rnd() * 0.5;
    const side = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const startIdx = boughPos.length / 3;
    pushQuadStrip(
      boughPos,
      boughCol,
      [new THREE.Vector3(0, 11.2, 0), new THREE.Vector3(0, 13.7, 0)],
      [1.45, 1.0],
      side,
      crownLo,
      crownHi,
      boughUv,
    );
    const endIdx = boughPos.length / 3;
    for (let v = startIdx; v < endIdx; v++) boughNrm.push(0, 1, 0);
  }

  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(boughPos, 3));
  leaves.setAttribute('color', new THREE.Float32BufferAttribute(boughCol, 3));
  leaves.setAttribute('uv', new THREE.Float32BufferAttribute(boughUv, 2));
  leaves.setAttribute('normal', new THREE.Float32BufferAttribute(boughNrm, 3));

  return { bark: mergeGeometries(barkParts.map((g) => prepGeo(g, barkCol)))!, leaves };
}

function applyCanopySway(mat: THREE.MeshStandardMaterial, shared: TythonSharedUniforms, strength: number, key: string): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uCam = shared.uCam;
    shader.uniforms.uSpaceBlend = shared.uSpaceBlend;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nuniform vec3 uCam;\nuniform float uSpaceBlend;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 tyO = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
          vec3 tyO = vec3(0.0);
        #endif
        vec3 tyTreeWorld = (modelMatrix * vec4(tyO, 1.0)).xyz;
        float tyTreeDist = length(tyTreeWorld - uCam);
        float tyTreeFade = (1.0 - smoothstep(780.0, 1180.0, tyTreeDist)) * (1.0 - smoothstep(0.55, 0.65, uSpaceBlend));
        transformed *= tyTreeFade;
        ${
          strength > 0
            ? `if (tyTreeFade > 0.01) {
          float tyH = max(transformed.y - 1.4, 0.0) / 10.0;
          float tyB = sin(uTime * 1.25 + tyO.x * 0.05 + tyO.z * 0.07) * 0.7 + sin(uTime * 2.9 + tyO.x * 0.11 + transformed.y * 0.6) * 0.3;
          transformed.x += tyB * ${strength.toFixed(3)} * tyH * tyH * 10.0 * tyTreeFade;
          transformed.z += tyB * ${(strength * 0.55).toFixed(3)} * tyH * tyH * 10.0 * tyTreeFade;
        }`
            : ''
        }`,
      );
  };
  mat.customProgramCacheKey = () => key;
  protectCustomShaderMaterial(mat);
}

function makeTreeDepthMaterial(tex: THREE.Texture, shared: TythonSharedUniforms, key: string): THREE.MeshDepthMaterial {
  const dm = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: tex,
    alphaTest: 0.46,
    side: THREE.DoubleSide,
  });
  dm.onBeforeCompile = (shader) => {
    shader.uniforms.uCam = shared.uCam;
    shader.uniforms.uSpaceBlend = shared.uSpaceBlend;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uCam;\nuniform float uSpaceBlend;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 tyO = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
          vec3 tyO = vec3(0.0);
        #endif
        vec3 tyTreeWorld = (modelMatrix * vec4(tyO, 1.0)).xyz;
        float tyTreeDist = length(tyTreeWorld - uCam);
        // Collapse trees beyond the 150m shadow frustum so far trees across the 5.2km globe cost zero depth pixels!
        float tyTreeShadowFade = (1.0 - step(132.0, tyTreeDist)) * (1.0 - smoothstep(0.55, 0.65, uSpaceBlend));
        transformed *= tyTreeShadowFade;`,
      );
  };
  dm.customProgramCacheKey = () => key;
  protectCustomShaderMaterial(dm);
  return dm;
}

/** Instanced botanical multi-card broadleaf & tiered conifer trees (2 draw calls each, alpha-cutout canopy cards, gentle wind sway + orbital/distance culling). */
export function buildTythonTrees(
  transforms: THREE.Matrix4[],
  heights: number[],
  shared: TythonSharedUniforms,
  isMobile: boolean,
  rnd: () => number,
): THREE.Object3D[] {
  const barkTex = makeBarkTexture(rnd, isMobile);
  barkTex.repeat.set(2, 3);
  const broadleafTex = makeBroadleafCanopyTexture(rnd, isMobile);
  const coniferTex = makeConiferBoughTexture(rnd, isMobile);

  const barkMat = new THREE.MeshStandardMaterial({ map: barkTex, vertexColors: true, roughness: 0.94, metalness: 0.0 });
  applyCanopySway(barkMat, shared, 0, 'tython-bark-cull-v4');
  const leafMat = new THREE.MeshStandardMaterial({
    map: broadleafTex,
    alphaTest: 0.46,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  applyCanopySway(leafMat, shared, 0.048, 'tython-canopy-sway-v4');
  const coniferLeafMat = new THREE.MeshStandardMaterial({
    map: coniferTex,
    alphaTest: 0.46,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  applyCanopySway(coniferLeafMat, shared, 0.032, 'tython-conifer-sway-v4');
  const leafDepthMat = !isMobile ? makeTreeDepthMaterial(broadleafTex, shared, 'tython-canopy-depth-v1') : null;
  const coniferDepthMat = !isMobile ? makeTreeDepthMaterial(coniferTex, shared, 'tython-conifer-depth-v1') : null;

  const broad = buildBroadleafTree(rnd);
  const conif = buildConiferTree(rnd);
  const broadIdx: number[] = [];
  const conifIdx: number[] = [];
  for (let i = 0; i < transforms.length; i++) {
    if (heights[i] > 44 || (heights[i] > 30 && rnd() < 0.42)) conifIdx.push(i);
    else broadIdx.push(i);
  }

  const broadPalette = [
    new THREE.Color(0.92, 0.95, 0.85),
    new THREE.Color(0.84, 0.88, 0.78),
    new THREE.Color(0.98, 0.90, 0.74),
    new THREE.Color(0.82, 0.86, 0.72),
  ];
  const conifPalette = [
    new THREE.Color(0.88, 0.94, 0.88),
    new THREE.Color(0.78, 0.86, 0.80),
    new THREE.Color(0.92, 0.92, 0.82),
  ];

  const out: THREE.Object3D[] = [];
  const cx = TYTHON_SPHERE_CENTER.x;
  const cy = TYTHON_SPHERE_CENTER.y;
  const cz = TYTHON_SPHERE_CENTER.z;
  const make = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    idx: number[],
    shadow: boolean,
    palette?: THREE.Color[],
    depthMat?: THREE.Material | null,
  ) => {
    if (idx.length === 0) return;
    // Partition into 8 spatial octants around Tython center so frustum culling skips far-side trees & shadows
    const buckets: number[][] = [[], [], [], [], [], [], [], []];
    for (let k = 0; k < idx.length; k++) {
      const i = idx[k];
      const e = transforms[i].elements;
      const oct = (e[12] >= cx ? 1 : 0) | (e[13] >= cy ? 2 : 0) | (e[14] >= cz ? 4 : 0);
      buckets[oct].push(i);
    }
    for (let oct = 0; oct < 8; oct++) {
      const b = buckets[oct];
      if (b.length === 0) continue;
      const m = new THREE.InstancedMesh(geo, mat, b.length);
      for (let k = 0; k < b.length; k++) {
        m.setMatrixAt(k, transforms[b[k]]);
        if (palette) m.setColorAt(k, palette[Math.floor(rnd() * palette.length)]);
      }
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.castShadow = shadow && !isMobile;
      if (shadow && !isMobile && depthMat) {
        m.customDepthMaterial = depthMat;
      }
      m.receiveShadow = true;
      m.computeBoundingSphere();
      out.push(m);
    }
  };
  make(broad.bark, barkMat, broadIdx, false);
  make(broad.leaves, leafMat, broadIdx, true, broadPalette, leafDepthMat);
  make(conif.bark, barkMat, conifIdx, false);
  make(conif.leaves, coniferLeafMat, conifIdx, true, conifPalette, coniferDepthMat);
  return out;
}

/** Instanced botanical highland scrub / heather bushes using alpha-cutout foliage cards (zero spheres/icosahedrons). */
export function buildTythonScrubBushes(
  transforms: THREE.Matrix4[],
  shared: TythonSharedUniforms,
  isMobile: boolean,
  rnd: () => number,
): THREE.Object3D[] {
  if (transforms.length === 0) return [];
  const tex = makeScrubBushTexture(rnd, isMobile);
  const pos: number[] = [];
  const col: number[] = [];
  const uvs: number[] = [];
  const cLo = new THREE.Color(0.58, 0.60, 0.52);
  const cHi = new THREE.Color(1.0, 0.98, 0.92);
  const cards = 5;
  for (let c = 0; c < cards; c++) {
    const a = (c / cards) * Math.PI * 2 + rnd() * 0.4;
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const w = 1.25 + rnd() * 0.45;
    const h = 0.95 + rnd() * 0.45;
    const lean = 0.24 + rnd() * 0.24;
    const pts = [
      dir.clone().multiplyScalar(0.08).setY(0),
      dir.clone().multiplyScalar(lean * 0.55).setY(h * 0.52),
      dir.clone().multiplyScalar(lean).setY(h),
    ];
    pushQuadStrip(pos, col, pts, [w * 0.82, w, w * 0.96], side, cLo, cHi, uvs);
  }
  const geo = finishGeo(pos, col, uvs);
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    alphaTest: 0.46,
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uCam = shared.uCam;
    shader.uniforms.uSpaceBlend = shared.uSpaceBlend;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nuniform vec3 uCam;\nuniform float uSpaceBlend;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 sbO = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
          vec3 sbO = vec3(0.0);
        #endif
        vec3 sbWorld = (modelMatrix * vec4(sbO, 1.0)).xyz;
        float sbFade = (1.0 - smoothstep(190.0, 270.0, length(sbWorld - uCam))) * (1.0 - smoothstep(0.55, 0.65, uSpaceBlend));
        transformed *= sbFade;
        if (sbFade > 0.01) {
          float sbH = max(transformed.y, 0.0);
          float sbW = sin(uTime * 1.55 + sbO.x * 0.14 + sbO.z * 0.11) * 0.08 * sbH * sbH * sbFade;
          transformed.x += sbW;
          transformed.z += sbW * 0.55;
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'tython-scrub-bush-v2';
  protectCustomShaderMaterial(mat);

  const palette = [
    new THREE.Color(0.90, 0.92, 0.80),
    new THREE.Color(0.80, 0.84, 0.72),
    new THREE.Color(0.96, 0.88, 0.72),
    new THREE.Color(0.76, 0.80, 0.70),
  ];
  const out: THREE.Object3D[] = [];
  const cx = TYTHON_SPHERE_CENTER.x;
  const cy = TYTHON_SPHERE_CENTER.y;
  const cz = TYTHON_SPHERE_CENTER.z;
  const buckets: number[][] = [[], [], [], [], [], [], [], []];
  for (let i = 0; i < transforms.length; i++) {
    const e = transforms[i].elements;
    const oct = (e[12] >= cx ? 1 : 0) | (e[13] >= cy ? 2 : 0) | (e[14] >= cz ? 4 : 0);
    buckets[oct].push(i);
  }
  for (let oct = 0; oct < 8; oct++) {
    const b = buckets[oct];
    if (b.length === 0) continue;
    const mesh = new THREE.InstancedMesh(geo, mat, b.length);
    for (let k = 0; k < b.length; k++) {
      mesh.setMatrixAt(k, transforms[b[k]]);
      mesh.setColorAt(k, palette[Math.floor(rnd() * palette.length)]);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    out.push(mesh);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Weathered Tython Sanctuary PBR materials & World-Between-Worlds vertical cloth banners
// ---------------------------------------------------------------------------------------------

let _cachedMetalTex: THREE.Texture | null = null;
let _cachedTimberTex: THREE.Texture | null = null;
let _cachedCanvasTex: THREE.Texture | null = null;

function getWeatheredMetalTexture(): THREE.Texture {
  if (_cachedMetalTex) return _cachedMetalTex;
  let s = 4219;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  _cachedMetalTex = canvasTexture((ctx, w, h) => {
    ctx.fillStyle = '#8b9094';
    ctx.fillRect(0, 0, w, h);
    // Brushed horizontal grain & panel seams
    for (let i = 0; i < 420; i++) {
      const y = rnd() * h;
      const v = 112 + Math.floor(rnd() * 48);
      ctx.fillStyle = `rgba(${v},${v + 2},${v + 4},${0.08 + rnd() * 0.12})`;
      ctx.fillRect(0, y, w, 1 + rnd() * 2);
    }
    // Panel seam grid + weathered edge grime
    ctx.strokeStyle = 'rgba(34, 38, 42, 0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, w - 8, h * 0.5 - 6);
    ctx.strokeRect(4, h * 0.5 + 2, w - 8, h * 0.5 - 6);
    // Corner rivets & highland dust patina
    ctx.fillStyle = 'rgba(42, 46, 50, 0.65)';
    for (const rx of [14, w - 14]) {
      for (const ry of [14, h * 0.5 - 12, h * 0.5 + 12, h - 14]) {
        ctx.beginPath();
        ctx.arc(rx, ry, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    for (let i = 0; i < 95; i++) {
      ctx.fillStyle = `rgba(88, 82, 68, ${0.06 + rnd() * 0.12})`;
      ctx.fillRect(rnd() * w, rnd() * h, 8 + rnd() * 26, 6 + rnd() * 22);
    }
  }, 256, 256);
  _cachedMetalTex.repeat.set(2, 2);
  return _cachedMetalTex;
}

function getWeatheredTimberTexture(): THREE.Texture {
  if (_cachedTimberTex) return _cachedTimberTex;
  let s = 9137;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  _cachedTimberTex = canvasTexture((ctx, w, h) => {
    ctx.fillStyle = '#5c4a38';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 280; i++) {
      const x = rnd() * w;
      const sh = 48 + Math.floor(rnd() * 44);
      ctx.strokeStyle = `rgba(${sh + 22},${sh + 11},${sh - 2},${0.22 + rnd() * 0.36})`;
      ctx.lineWidth = 1 + rnd() * 2.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      let cx = x;
      for (let y = 0; y <= h; y += 20) {
        cx += (rnd() - 0.5) * 4;
        ctx.lineTo(cx, y);
      }
      ctx.stroke();
    }
    // Weathered plank joints & subtle moss wear
    ctx.strokeStyle = 'rgba(28, 22, 16, 0.45)';
    ctx.lineWidth = 2;
    for (let p = 1; p < 4; p++) {
      ctx.beginPath();
      ctx.moveTo((w / 4) * p, 0);
      ctx.lineTo((w / 4) * p, h);
      ctx.stroke();
    }
    for (let i = 0; i < 55; i++) {
      ctx.fillStyle = `rgba(76, 92, 56, ${0.08 + rnd() * 0.14})`;
      ctx.fillRect(rnd() * w, rnd() * h, 8 + rnd() * 20, 6 + rnd() * 14);
    }
  }, 256, 256);
  _cachedTimberTex.repeat.set(2, 2);
  return _cachedTimberTex;
}

function getWeatheredCanvasTexture(): THREE.Texture {
  if (_cachedCanvasTex) return _cachedCanvasTex;
  let s = 7723;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  _cachedCanvasTex = canvasTexture((ctx, w, h) => {
    ctx.fillStyle = '#8b8878';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) {
      ctx.fillStyle = y % 8 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.07)';
      ctx.fillRect(0, y, w, 2);
    }
    for (let x = 0; x < w; x += 4) {
      ctx.fillStyle = x % 8 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
      ctx.fillRect(x, 0, 2, h);
    }
    for (let i = 0; i < 120; i++) {
      ctx.fillStyle = `rgba(74, 70, 56, ${0.06 + rnd() * 0.12})`;
      ctx.fillRect(rnd() * w, rnd() * h, 10 + rnd() * 28, 10 + rnd() * 28);
    }
  }, 256, 256);
  _cachedCanvasTex.repeat.set(2, 2);
  return _cachedCanvasTex;
}

/** Tri-planar weathered granite/sandstone masonry material with lichen/moss patina & micro-relief bump (zero untextured flat blocks). */
export function createTythonWeatheredStoneMaterial(
  tintHex = 0xa8a498,
  scale = 0.24,
  mossStrength = 0.55,
): THREE.MeshStandardMaterial {
  const uGranite = getTerrainPhotoUniform('tython_granite');
  const mat = new THREE.MeshStandardMaterial({
    color: tintHex,
    roughness: 0.88,
    metalness: 0.05,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTexGranite = uGranite;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vArchW;\nvarying vec3 vArchN;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vArchW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vArchN = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uTexGranite;
        varying vec3 vArchW;
        varying vec3 vArchN;
        ${NOISE2_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float archMicro = 0.5;
        {
          vec3 Nw = normalize(vArchN);
          vec3 bw = pow(abs(Nw), vec3(4.0));
          bw /= (bw.x + bw.y + bw.z + 1e-4);
          vec3 g1 = texture2D(uTexGranite, vArchW.zy * ${scale.toFixed(3)}).rgb * bw.x
            + texture2D(uTexGranite, vArchW.xz * ${scale.toFixed(3)}).rgb * bw.y
            + texture2D(uTexGranite, vArchW.xy * ${scale.toFixed(3)}).rgb * bw.z;
          float patina = tyNoise2(vArchW.xz * 0.45 + vArchW.y * 0.28);
          float courseRow = floor(vArchW.y * 0.85);
          float hMortar = smoothstep(0.03, 0.08, abs(fract(vArchW.y * 0.85) - 0.5));
          float vCoord = fract((vArchW.x + vArchW.z) * 0.42 + courseRow * 0.5);
          float vMortar = smoothstep(0.025, 0.065, abs(vCoord - 0.5));
          float mortar = min(hMortar, mix(0.68, 1.0, vMortar));
          vec3 stCol = diffuseColor.rgb * g1 * (0.95 + 0.38 * patina) * mix(0.74, 1.0, mortar);
          float moss = smoothstep(0.55, 0.90, Nw.y) * smoothstep(0.38, 0.78, patina) * ${mossStrength.toFixed(2)};
          stCol = mix(stCol, vec3(0.28, 0.34, 0.21) * (0.78 + 0.44 * g1.g), moss);
          diffuseColor.rgb = stCol;
          archMicro = dot(g1, vec3(0.299, 0.587, 0.114)) * mix(0.62, 1.0, mortar);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 sigS = dFdx(-vViewPosition);
          vec3 sigT = dFdy(-vViewPosition);
          vec3 r1 = cross(sigT, normal);
          vec3 r2 = cross(normal, sigS);
          float det = dot(sigS, r1);
          if (abs(det) > 1e-8) {
            vec3 grad = sign(det) * (dFdx(archMicro) * r1 + dFdy(archMicro) * r2);
            normal = normalize(abs(det) * normal - 0.38 * grad);
          }
        }`,
      );
  };
  mat.customProgramCacheKey = () => `tython-arch-stone-v2-${scale.toFixed(2)}-${mossStrength.toFixed(2)}`;
  protectCustomShaderMaterial(mat);
  return mat;
}

/** Tri-planar carved Tythonian Jedi marble / pale limestone ashlar with mineral veining and optional lichen patina. */
export function createTythonAncientMarbleMaterial(
  tintHex = 0xd6d1c6,
  mossStrength = 0.28,
  fog = true,
): THREE.MeshStandardMaterial {
  const uStone = getTerrainPhotoUniform('tatooine_sandstone');
  const uGranite = getTerrainPhotoUniform('tython_granite');
  const mat = new THREE.MeshStandardMaterial({
    color: tintHex,
    roughness: 0.68,
    metalness: 0.08,
    fog,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTexStone = uStone;
    shader.uniforms.uTexGranite = uGranite;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vMarW;\nvarying vec3 vMarN;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vMarW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vMarN = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uTexStone;
        uniform sampler2D uTexGranite;
        varying vec3 vMarW;
        varying vec3 vMarN;
        ${NOISE2_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float marMicro = 0.5;
        {
          vec3 Nw = normalize(vMarN);
          vec3 bw = pow(abs(Nw), vec3(4.0));
          bw /= (bw.x + bw.y + bw.z + 1e-4);
          vec3 s1 = texture2D(uTexStone, vMarW.zy * 0.22).rgb * bw.x
            + texture2D(uTexStone, vMarW.xz * 0.22).rgb * bw.y
            + texture2D(uTexStone, vMarW.xy * 0.22).rgb * bw.z;
          vec3 g1 = texture2D(uTexGranite, vMarW.zy * 0.34).rgb * bw.x
            + texture2D(uTexGranite, vMarW.xz * 0.34).rgb * bw.y
            + texture2D(uTexGranite, vMarW.xy * 0.34).rgb * bw.z;
          vec3 grain = mix(s1 * vec3(0.96, 0.96, 0.98), g1 * vec3(1.02, 1.02, 1.0), 0.36);
          float vein = smoothstep(0.42, 0.62, tyNoise2(vMarW.xz * 0.65 + vec2(vMarW.y * 0.9, -vMarW.y * 0.4)));
          float courseY = vMarW.y * 0.72;
          float row = floor(courseY);
          float hSeam = smoothstep(0.025, 0.068, abs(fract(courseY) - 0.5));
          float vSeam = smoothstep(0.022, 0.058, abs(fract((vMarW.x - vMarW.z) * 0.38 + row * 0.5) - 0.5));
          float joint = min(hSeam, mix(0.75, 1.0, vSeam));
          vec3 col = diffuseColor.rgb * grain * (0.94 + 0.16 * vein) * mix(0.68, 1.0, joint);
          float patina = tyNoise2(vMarW.xz * 0.42 + vMarW.y * 0.22);
          float moss = smoothstep(0.58, 0.92, Nw.y) * smoothstep(0.44, 0.80, patina) * ${mossStrength.toFixed(2)};
          col = mix(col, vec3(0.32, 0.38, 0.25) * (0.82 + 0.32 * g1.g), moss);
          diffuseColor.rgb = col;
          marMicro = dot(grain, vec3(0.299, 0.587, 0.114)) * mix(0.52, 1.0, joint);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 sigS = dFdx(-vViewPosition);
          vec3 sigT = dFdy(-vViewPosition);
          vec3 r1 = cross(sigT, normal);
          vec3 r2 = cross(normal, sigS);
          float det = dot(sigS, r1);
          if (abs(det) > 1e-8) {
            vec3 grad = sign(det) * (dFdx(marMicro) * r1 + dFdy(marMicro) * r2);
            normal = normalize(abs(det) * normal - 0.42 * grad);
          }
        }`,
      );
  };
  mat.customProgramCacheKey = () => `tython-ancient-marble-v1-${mossStrength.toFixed(2)}-${fog ? '1' : '0'}`;
  protectCustomShaderMaterial(mat);
  return mat;
}

/** Tri-planar carved volcanic Sith basalt/obsidian with fractured crystal seams and specular relief. */
export function createTythonCarvedObsidianMaterial(
  tintHex = 0x262230,
  veinHex = 0x621626,
): THREE.MeshStandardMaterial {
  const uBasalt = getTerrainPhotoUniform('sullust_basalt');
  const vc = new THREE.Color(veinHex);
  const mat = new THREE.MeshStandardMaterial({
    color: tintHex,
    roughness: 0.38,
    metalness: 0.5,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTexBasalt = uBasalt;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vObsW;\nvarying vec3 vObsN;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vObsW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vObsN = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uTexBasalt;
        varying vec3 vObsW;
        varying vec3 vObsN;
        ${NOISE2_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float obsMicro = 0.5;
        {
          vec3 Nw = normalize(vObsN);
          vec3 bw = pow(abs(Nw), vec3(4.0));
          bw /= (bw.x + bw.y + bw.z + 1e-4);
          vec3 b1 = texture2D(uTexBasalt, vObsW.zy * 0.24).rgb * bw.x
            + texture2D(uTexBasalt, vObsW.xz * 0.24).rgb * bw.y
            + texture2D(uTexBasalt, vObsW.xy * 0.24).rgb * bw.z;
          float fracN = tyNoise2(vObsW.xz * 0.78 + vObsW.y * 0.55);
          float diagA = smoothstep(0.025, 0.06, abs(fract((vObsW.y + vObsW.x * 0.35) * 0.55) - 0.5));
          float diagB = smoothstep(0.025, 0.06, abs(fract((vObsW.y - vObsW.z * 0.35) * 0.55) - 0.5));
          float seam = min(diagA, diagB);
          vec3 col = diffuseColor.rgb * (0.75 + 0.95 * b1) * mix(0.42, 1.12, seam);
          float vein = smoothstep(0.84, 0.96, fracN) * (1.0 - seam * 0.65);
          col = mix(col, vec3(${vc.r.toFixed(3)}, ${vc.g.toFixed(3)}, ${vc.b.toFixed(3)}), vein * 0.55);
          diffuseColor.rgb = col;
          obsMicro = dot(b1, vec3(0.299, 0.587, 0.114)) * mix(0.45, 1.0, seam);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 sigS = dFdx(-vViewPosition);
          vec3 sigT = dFdy(-vViewPosition);
          vec3 r1 = cross(sigT, normal);
          vec3 r2 = cross(normal, sigS);
          float det = dot(sigS, r1);
          if (abs(det) > 1e-8) {
            vec3 grad = sign(det) * (dFdx(obsMicro) * r1 + dFdy(obsMicro) * r2);
            normal = normalize(abs(det) * normal - 0.48 * grad);
          }
        }`,
      );
  };
  mat.customProgramCacheKey = () => `tython-carved-obsidian-v1-${veinHex.toString(16)}`;
  protectCustomShaderMaterial(mat);
  return mat;
}

/** Faceted PBR Kyber crystal material with crisp cleavage normals & internal refraction-like highlights. */
export function createTythonKyberCrystalMaterial(
  colorHex: number,
  emissiveHex: number,
  emissiveIntensity = 0.72,
  fog = true,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    emissive: emissiveHex,
    emissiveIntensity,
    roughness: 0.18,
    metalness: 0.28,
    flatShading: true,
    fog,
  });
  applyPbrSurface(mat, 'kyberCrystal', { repeatX: 2, repeatY: 2, normalScale: 0.9 });
  protectCustomShaderMaterial(mat);
  return mat;
}

export function createTythonWeatheredMetalMaterial(
  tintHex = 0x5d646b,
  roughness = 0.56,
  metalness = 0.58,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: tintHex,
    map: getWeatheredMetalTexture(),
    roughness,
    metalness,
  });
  applyPbrSurface(mat, 'imperialSteel', { repeatX: 2, repeatY: 2, normalScale: 0.65 });
  protectCustomShaderMaterial(mat);
  return mat;
}

export function createTythonWeatheredTimberMaterial(tintHex = 0x9e8c78): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: tintHex,
    map: getWeatheredTimberTexture(),
    roughness: 0.86,
    metalness: 0.04,
  });
  applyPbrSurface(mat, 'weatheredTimber', { repeatX: 2, repeatY: 2, normalScale: 0.75 });
  protectCustomShaderMaterial(mat);
  return mat;
}

export function createTythonWeatheredCanvasMaterial(tintHex = 0x767864): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: tintHex,
    map: getWeatheredCanvasTexture(),
    roughness: 0.90,
    metalness: 0.02,
  });
  applyPbrSurface(mat, 'canvasWeave', { repeatX: 2, repeatY: 2, normalScale: 0.55 });
  protectCustomShaderMaterial(mat);
  return mat;
}

let _wbwClothMat: THREE.MeshStandardMaterial | null = null;
let _wbwClothMatTimeRef: { value: number } | null = null;
let _wbwMetalMat: THREE.MeshStandardMaterial | null = null;
let _wbwBronzeMat: THREE.MeshStandardMaterial | null = null;
let _wbwStoneMat: THREE.MeshStandardMaterial | null = null;

/** Shared animated cloth material textured with `assets/terrain/wbw_banner.jpg` (ClampToEdgeWrapping, gentle wind wave). */
export function getTythonWbwBannerClothMaterial(shared: TythonSharedUniforms): THREE.MeshStandardMaterial {
  if (_wbwClothMat && _wbwClothMatTimeRef === shared.uTime) return _wbwClothMat;
  const tex = getWbwBannerTexture();
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    color: 0xf4f0e6,
    roughness: 0.78,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float bPin = clamp(1.0 - uv.y, 0.0, 1.0);
        float bPinW = bPin * bPin;
        vec3 bOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float bPh = bOrigin.x * 0.17 + bOrigin.z * 0.13;
        float bWave1 = sin(uTime * 1.85 + uv.y * 4.4 + uv.x * 2.2 + bPh) * 0.14;
        float bWave2 = sin(uTime * 3.10 - uv.y * 6.5 + uv.x * 3.8 + bPh * 1.4) * 0.045;
        float bBillow = (0.065 + 0.045 * sin(uTime * 0.92 + bPh)) * bPin;
        transformed.z += (bWave1 + bWave2 + bBillow) * bPinW;
        transformed.x += sin(uTime * 1.42 + uv.y * 3.1 + bPh) * 0.032 * bPinW;`,
      );
  };
  mat.customProgramCacheKey = () => 'tython-wbw-banner-cloth-v1';
  protectCustomShaderMaterial(mat);
  _wbwClothMat = mat;
  _wbwClothMatTimeRef = shared.uTime;
  return mat;
}

export interface WbwBannerOptions {
  width?: number;
  height?: number;
  poleHeight?: number;
  yaw?: number;
}

/** Build a dignified World-Between-Worlds vertical Jedi banner standard (stone plinth, weathered pole, crossbeam finials & animated cloth). */
export function buildTythonWbwBanner(
  shared: TythonSharedUniforms,
  opts: WbwBannerOptions = {},
): THREE.Group {
  const w = opts.width ?? 2.2;
  const h = opts.height ?? 3.3;
  const poleH = opts.poleHeight ?? 7.4;

  if (!_wbwMetalMat) _wbwMetalMat = createTythonWeatheredMetalMaterial(0x444a52, 0.54, 0.62);
  if (!_wbwBronzeMat) _wbwBronzeMat = createTythonWeatheredMetalMaterial(0x8e7d5e, 0.44, 0.68);
  if (!_wbwStoneMat) _wbwStoneMat = createTythonWeatheredStoneMaterial(0x8c897e, 0.32, 0.58);
  const clothMat = getTythonWbwBannerClothMaterial(shared);

  const g = new THREE.Group();
  // Carved highland stone plinth base
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.62, 0.72, 8), _wbwStoneMat);
  plinth.position.y = 0.36;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.34, 0.32, 8), _wbwBronzeMat);
  collar.position.y = 0.84;

  // Tapered weathered gunmetal vertical pole + top finial spear
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.135, poleH, 8), _wbwMetalMat);
  pole.position.y = poleH * 0.5 + 0.4;
  const finialTop = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), _wbwBronzeMat);
  finialTop.scale.set(0.75, 1.55, 0.75);
  finialTop.position.y = poleH + 0.62;

  // Horizontal crossbeam mounted near top of pole (banner hangs cleanly centered below crossbeam)
  const crossY = poleH - 0.35;
  const crossLen = w + 0.48;
  const cross = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.055, crossLen, 8).rotateZ(Math.PI * 0.5),
    _wbwBronzeMat,
  );
  cross.position.set(0, crossY, 0.16);
  const capL = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), _wbwBronzeMat);
  capL.position.set(-crossLen * 0.5, crossY, 0.16);
  const capR = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), _wbwBronzeMat);
  capR.position.set(crossLen * 0.5, crossY, 0.16);
  // Short bracket offsetting crossbeam slightly forward of the pole so cloth drapes cleanly without Z-fighting
  const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.24), _wbwMetalMat);
  bracket.position.set(0, crossY, 0.08);

  // Subdivided vertical cloth banner (2:3 aspect matching 512x768 wbw_banner.jpg)
  const clothGeo = new THREE.PlaneGeometry(w, h, 8, 16);
  const cloth = new THREE.Mesh(clothGeo, clothMat);
  cloth.position.set(0, crossY - h * 0.5 - 0.05, 0.18);

  g.add(plinth, collar, pole, finialTop, cross, capL, capR, bracket, cloth);
  if (opts.yaw !== undefined) g.rotation.y = opts.yaw;
  return g;
}

// ---------------------------------------------------------------------------------------------
// Basalt sea stacks & storm-coast cliffs
// ---------------------------------------------------------------------------------------------

function makeBasaltRockMaterial(): THREE.MeshStandardMaterial {
  const uGranite = getTerrainPhotoUniform('tython_granite');
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.91, metalness: 0.03 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTexGranite = uGranite;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vRkW;\nvarying vec3 vRkN;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vRkW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
          vRkN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
        #else
          vRkW = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vRkN = normalize(mat3(modelMatrix) * objectNormal);
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uTexGranite;
        varying vec3 vRkW;
        varying vec3 vRkN;
        ${NOISE2_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 Nw = normalize(vRkN);
          vec3 bw = pow(abs(Nw), vec3(4.0));
          bw /= (bw.x + bw.y + bw.z + 1e-4);
          vec3 t = texture2D(uTexGranite, vRkW.zy * 0.065).rgb * bw.x + texture2D(uTexGranite, vRkW.xz * 0.065).rgb * bw.y + texture2D(uTexGranite, vRkW.xy * 0.065).rgb * bw.z;
          float strata = 0.5 + 0.5 * sin(vRkW.y * 1.6 + tyNoise2(vRkW.xz * 0.08) * 4.0);
          float wetBand = 1.0 - smoothstep(0.0, 3.5, vRkW.y);
          float guano = smoothstep(0.8, 0.95, Nw.y) * smoothstep(8.0, 20.0, vRkW.y) * 0.45;
          vec3 c = t * vec3(0.68, 0.68, 0.70) * (0.68 + 0.46 * strata);
          c *= mix(1.0, 0.45, wetBand);
          c = mix(c, vec3(0.76, 0.76, 0.70), guano);
          diffuseColor.rgb = c;
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'tython-basalt-stack-v2';
  protectCustomShaderMaterial(mat);
  return mat;
}

function buildColumnCluster(rnd: () => number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2;
    const r = i === 0 ? 0 : 1.6 + rnd() * 3.2;
    const cr = 1.1 + rnd() * 0.7;
    const h = 10 + rnd() * 22 - r * 2.2;
    const g = new THREE.CylinderGeometry(cr * 0.96, cr * 1.05, Math.max(4, h), 6, 3);
    g.rotateY(rnd());
    g.translate(Math.cos(a) * r, Math.max(4, h) * 0.5 - 4, Math.sin(a) * r);
    parts.push(g.toNonIndexed());
  }
  const merged = mergeGeometries(parts.map((p) => { p.deleteAttribute('uv'); return p; }))!;
  merged.computeVertexNormals();
  return merged;
}

function buildStratifiedStack(rnd: () => number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  let y = -5;
  let w = 7 + rnd() * 3;
  for (let i = 0; i < 5; i++) {
    const h = 4 + rnd() * 3.5;
    const g = jitterBlob(new THREE.DodecahedronGeometry(1, 1), rnd, 0.35);
    g.scale(w, h, w * (0.7 + rnd() * 0.4));
    g.rotateY(rnd() * Math.PI);
    g.translate((rnd() - 0.5) * 1.6, y + h * 0.7, (rnd() - 0.5) * 1.6);
    parts.push(g);
    y += h * 1.15;
    w *= 0.72 + rnd() * 0.18;
  }
  const merged = mergeGeometries(parts.map((p) => { p.deleteAttribute('uv'); return p; }))!;
  merged.computeVertexNormals();
  return merged;
}

/** Dramatic stratified sea stacks & basalt column clusters standing offshore, weighted to the western storm coast. */
export function buildTythonSeaStacks(heightAt: (x: number, z: number) => number, isMobile: boolean, rnd: () => number): THREE.Object3D[] {
  const mat = makeBasaltRockMaterial();
  const colGeo = buildColumnCluster(rnd);
  const stackGeo = buildStratifiedStack(rnd);
  const colM: THREE.Matrix4[] = [];
  const stackM: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  const total = isMobile ? 26 : 54;
  for (let attempt = 0; attempt < total * 6 && colM.length + stackM.length < total; attempt++) {
    const a = rnd() * Math.PI * 2;
    const westBias = Math.cos(a) < -0.25 || Math.sin(a) < -0.6 ? 1 : 0.35;
    if (rnd() > westBias) continue;
    // march outward to the coastline then a little offshore
    let r = 300;
    while (r < 1500 && heightAt(Math.cos(a) * r, Math.sin(a) * r) > -1.5) r += 12;
    r += 12 + rnd() * 70;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = heightAt(x, z);
    if (h > -1.5 || h < -17) continue;
    dummy.position.set(x, h + 1, z);
    dummy.rotation.set((rnd() - 0.5) * 0.12, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.12);
    const s = 0.8 + rnd() * 0.9;
    dummy.scale.set(s, s * (0.9 + rnd() * 0.6), s);
    dummy.updateMatrix();
    (rnd() < 0.5 ? colM : stackM).push(dummy.matrix.clone());
  }
  const out: THREE.Object3D[] = [];
  for (const [geo, list] of [[colGeo, colM], [stackGeo, stackM]] as [THREE.BufferGeometry, THREE.Matrix4[]][]) {
    if (list.length === 0) continue;
    const m = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((mm, i) => m.setMatrixAt(i, mm));
    m.instanceMatrix.needsUpdate = true;
    m.castShadow = !isMobile;
    m.receiveShadow = true;
    m.computeBoundingSphere();
    out.push(m);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Winding highland rivers with animated current foam (pure ShaderMaterial, zero lights)
// ---------------------------------------------------------------------------------------------

export interface TythonRiverSpec {
  points: readonly [number, number][];
  width: number;
}

export function buildTythonRivers(
  rivers: readonly TythonRiverSpec[],
  heightAt: (x: number, z: number) => number,
  shared: TythonSharedUniforms,
): THREE.Mesh | null {
  const parts: THREE.BufferGeometry[] = [];
  for (const rv of rivers) {
    if (rv.points.length < 2) continue;
    const curve = new THREE.CatmullRomCurve3(
      rv.points.map(([x, z]) => new THREE.Vector3(x, 0, z)),
    );
    const steps = rv.points.length * 14;
    const pts = curve.getPoints(steps);
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    let accLen = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      if (i > 0) accLen += p.distanceTo(prev);
      const tx = next.x - prev.x;
      const tz = next.z - prev.z;
      const tLen = Math.hypot(tx, tz) || 1;
      const nx = -tz / tLen;
      const nz = tx / tLen;
      const w = rv.width * (0.7 + 0.55 * (i / (pts.length - 1)));
      const lx = p.x - nx * w;
      const lz = p.z - nz * w;
      const rx = p.x + nx * w;
      const rz = p.z + nz * w;
      const cy = Math.max(0.18, heightAt(p.x, p.z) + 0.85);
      const ly = Math.max(0.18, Math.min(cy + 0.35, heightAt(lx, lz) + 0.55));
      const ry = Math.max(0.18, Math.min(cy + 0.35, heightAt(rx, rz) + 0.55));
      const base = i * 2;
      pos.push(lx, ly, lz, rx, ry, rz);
      uvs.push(0, accLen * 0.04, 1, accLen * 0.04);
      if (i < pts.length - 1) {
        idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    parts.push(g);
  }
  if (parts.length === 0) return null;
  const merged = mergeGeometries(parts)!;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uCam: shared.uCam,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uSkyCol: shared.uSkyCol,
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform vec3 uCam;
      varying vec2 vUv;
      varying vec3 vWPos;
      void main() {
        vUv = uv;
        vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
        vWPos = wp;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunCol;
      uniform vec3 uSkyCol;
      varying vec2 vUv;
      varying vec3 vWPos;
      ${NOISE2_GLSL}
      void main() {
        vec2 flow = vec2(vUv.x * 4.5, vUv.y * 2.2 - uTime * 1.45);
        float n1 = tyNoise2(flow * 2.4);
        float n2 = tyNoise2(flow * 6.2 + vec2(3.1, -uTime * 1.1));
        float bank = min(vUv.x, 1.0 - vUv.x);
        float edgeAlpha = smoothstep(0.0, 0.16, bank);
        float bankFoam = (1.0 - smoothstep(0.05, 0.24, bank)) * smoothstep(0.32, 0.72, n1);
        float rapidFoam = smoothstep(0.66, 0.90, n1 * 0.55 + n2 * 0.45) * 0.72;
        float foam = clamp(bankFoam + rapidFoam, 0.0, 1.0);
        vec3 deepC = vec3(0.06, 0.34, 0.42);
        vec3 shallowC = vec3(0.16, 0.66, 0.68);
        vec3 col = mix(deepC, shallowC, 0.42 + 0.45 * n1);
        // Subtle sunlit riverbed caustics so highland river trout gleam beneath the current
        float rCaust = 1.0 - smoothstep(0.0, 0.20, abs(n1 - 0.5) + abs(n2 - 0.5));
        vec3 V = normalize(cameraPosition - vWPos);
        vec3 N = normalize(vec3((n1 - 0.5) * 0.25, 1.0, (n2 - 0.5) * 0.25));
        vec3 L = normalize(uSunDir);
        col += uSunCol * vec3(0.55, 0.92, 0.88) * rCaust * 0.36 * smoothstep(0.02, 0.25, L.y);
        float fres = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
        float spec = pow(max(dot(reflect(-L, N), V), 0.0), 96.0);
        col = mix(col, uSkyCol * 0.95, fres * 0.44);
        col += uSunCol * spec * 1.35;
        col = mix(col, vec3(0.92, 0.98, 1.0) * (0.55 + 0.45 * max(L.y, 0.1)), foam);
        gl_FragColor = vec4(col, edgeAlpha * (0.64 + foam * 0.34));
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(merged, mat);
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  mesh.userData.noShadow = true;
  return mesh;
}

// ---------------------------------------------------------------------------------------------
// Instanced shoreline boulders, smooth river stones & swaying riverbank reeds/cattails
// ---------------------------------------------------------------------------------------------

function makeShoreStoneMaterial(shared: TythonSharedUniforms): THREE.MeshStandardMaterial {
  const uStone = getTerrainPhotoUniform('tython_granite');
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.04 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTexStone = uStone;
    shader.uniforms.uCam = shared.uCam;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uCam;\nvarying vec3 vStW;\nvarying vec3 vStN;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec4 stW4 = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
          vStN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
        #else
          vec4 stW4 = modelMatrix * vec4(transformed, 1.0);
          vStN = normalize(mat3(modelMatrix) * objectNormal);
        #endif
        vStW = stW4.xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uTexStone;
        varying vec3 vStW;
        varying vec3 vStN;
        ${NOISE2_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float stWet = 0.0;
        {
          vec3 Nw = normalize(vStN);
          vec3 bw = pow(abs(Nw), vec3(4.0));
          bw /= (bw.x + bw.y + bw.z + 1e-4);
          vec3 t = texture2D(uTexStone, vStW.zy * 0.24).rgb * bw.x
            + texture2D(uTexStone, vStW.xz * 0.24).rgb * bw.y
            + texture2D(uTexStone, vStW.xy * 0.24).rgb * bw.z;
          float n = tyNoise2(vStW.xz * 0.9);
          stWet = 1.0 - smoothstep(0.05, 1.45, vStW.y);
          float moss = smoothstep(0.62, 0.92, Nw.y) * smoothstep(1.2, 3.2, vStW.y) * smoothstep(0.35, 0.78, n);
          vec3 baseC = t * mix(vec3(0.56, 0.54, 0.52), vec3(0.72, 0.68, 0.62), n);
          baseC *= mix(1.0, 0.46, stWet);
          baseC = mix(baseC, vec3(0.28, 0.42, 0.22), moss * 0.65);
          diffuseColor.rgb = baseC;
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.20, stWet);`,
      );
  };
  mat.customProgramCacheKey = () => 'tython-shore-stone-v1';
  protectCustomShaderMaterial(mat);
  return mat;
}

function buildReedClumpGeometry(rnd: () => number): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];

  // 8 slender tapering marsh reed blades
  const blades = 8;
  for (let b = 0; b < blades; b++) {
    const ang = (b / blades) * Math.PI * 2 + rnd() * 0.55;
    const hgt = 1.05 + rnd() * 0.85;
    const lean = 0.14 + rnd() * 0.28;
    const dir = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const base = dir.clone().multiplyScalar(0.04 + rnd() * 0.12);
    const pts = [0, 0.35, 0.7, 1.0].map((t) => base.clone().addScaledVector(dir, lean * t * t).setY(hgt * t));
    const c0 = new THREE.Color(0.09 + rnd() * 0.03, 0.20 + rnd() * 0.04, 0.06);
    const c1 = new THREE.Color(0.34 + rnd() * 0.10, 0.48 + rnd() * 0.08, 0.15 + rnd() * 0.04);
    pushQuadStrip(pos, col, pts, [0.055, 0.042, 0.026, 0.005], side, c0, c1);
  }

  // 3 tall cattail stalks with velvety brown seed spikes (crossed quads for crisp silhouette)
  const stalks = 3;
  for (let k = 0; k < stalks; k++) {
    const ang = (k / stalks) * Math.PI * 2 + rnd() * 0.9;
    const ox = Math.cos(ang) * (0.07 + rnd() * 0.09);
    const oz = Math.sin(ang) * (0.07 + rnd() * 0.09);
    const hgt = 1.35 + rnd() * 0.55;
    const sideA = new THREE.Vector3(1, 0, 0);
    const sideB = new THREE.Vector3(0, 0, 1);
    const stem0 = new THREE.Color(0.11, 0.24, 0.07);
    const stem1 = new THREE.Color(0.24, 0.38, 0.12);
    const headC0 = new THREE.Color(0.26, 0.14, 0.08);
    const headC1 = new THREE.Color(0.36, 0.20, 0.11);
    const p0 = new THREE.Vector3(ox, 0, oz);
    const p1 = new THREE.Vector3(ox * 1.1, hgt * 0.72, oz * 1.1);
    const p2 = new THREE.Vector3(ox * 1.12, hgt * 0.94, oz * 1.12);
    const p3 = new THREE.Vector3(ox * 1.14, hgt * 1.04, oz * 1.14);
    for (const sVec of [sideA, sideB]) {
      pushQuadStrip(pos, col, [p0, p1], [0.022, 0.016], sVec, stem0, stem1);
      pushQuadStrip(pos, col, [p1, p2], [0.068, 0.064], sVec, headC0, headC1);
      pushQuadStrip(pos, col, [p2, p3], [0.014, 0.004], sVec, stem1, stem1);
    }
  }

  return finishGeo(pos, col);
}

/** Instanced shoreline boulders, smooth river stones & swaying riverbank reeds/cattails (2 draw calls, zero extra lights). */
export function buildTythonShoreDetails(
  rivers: readonly TythonRiverSpec[],
  heightAt: (x: number, z: number) => number,
  shared: TythonSharedUniforms,
  isMobile: boolean,
  rnd: () => number,
): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const dummy = new THREE.Object3D();

  // 1. Water-worn river stones & coastal shoreline boulders
  const stoneGeo = jitterBlob(new THREE.IcosahedronGeometry(1, 1), rnd, 0.26);
  stoneGeo.scale(1.05, 0.62, 0.95);
  stoneGeo.deleteAttribute('uv');
  stoneGeo.computeVertexNormals();
  const stoneMat = makeShoreStoneMaterial(shared);

  const stoneMatrices: THREE.Matrix4[] = [];
  const reedMatrices: THREE.Matrix4[] = [];
  const maxStones = isMobile ? 210 : 480;
  const maxReeds = isMobile ? 150 : 380;

  // A. Riverbank cobbles, boulders & marsh reeds along the 3 winding highland rivers
  for (let ri = 0; ri < rivers.length; ri++) {
    const rv = rivers[ri];
    if (rv.points.length < 2) continue;
    const curve = new THREE.CatmullRomCurve3(rv.points.map(([x, z]) => new THREE.Vector3(x, 0, z)));
    const steps = isMobile ? 22 : 46;
    const pts = curve.getPoints(steps);
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i];
      const prev = pts[i - 1];
      const next = pts[i + 1];
      const tx = next.x - prev.x;
      const tz = next.z - prev.z;
      const len = Math.hypot(tx, tz) || 1;
      const nx = -tz / len;
      const nz = tx / len;
      const w = rv.width * (0.7 + 0.55 * (i / (pts.length - 1)));

      for (const side of [-1, 1]) {
        if (stoneMatrices.length < maxStones && rnd() < 0.72) {
          const dist = w * (0.72 + rnd() * 0.55);
          const sx = p.x + nx * side * dist + (rnd() - 0.5) * 3.0;
          const sz = p.z + nz * side * dist + (rnd() - 0.5) * 3.0;
          const sy = heightAt(sx, sz);
          const sc = 0.45 + rnd() * 1.45;
          dummy.position.set(sx, sy + sc * 0.15, sz);
          dummy.rotation.set((rnd() - 0.5) * 0.35, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.35);
          dummy.scale.set(sc * (0.85 + rnd() * 0.5), sc * (0.65 + rnd() * 0.45), sc * (0.85 + rnd() * 0.5));
          dummy.updateMatrix();
          stoneMatrices.push(dummy.matrix.clone());
        }
        if (reedMatrices.length < maxReeds && rnd() < 0.62) {
          const dist = w * (0.88 + rnd() * 0.45);
          const rx = p.x + nx * side * dist + (rnd() - 0.5) * 2.6;
          const rz = p.z + nz * side * dist + (rnd() - 0.5) * 2.6;
          const ry = heightAt(rx, rz);
          if (ry > 0.1) {
            const sc = 0.85 + rnd() * 0.65;
            dummy.position.set(rx, ry - 0.08, rz);
            dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
            dummy.scale.set(sc, sc * (0.85 + rnd() * 0.38), sc);
            dummy.updateMatrix();
            reedMatrices.push(dummy.matrix.clone());
          }
        }
      }
    }
  }

  // B. Coastal bay shoreline boulders & sheltered cove reeds (Mace's bay, Coastal Port, Lighthouse, Southern Harbor & central coast)
  const bayCenters: [number, number, number][] = [
    [0, 560, 210],      // Mace's Sanctuary southern bay
    [350, 410, 180],    // Coastal Port Village shore
    [-520, 1520, 180],  // Lighthouse cove
    [1080, 1740, 210],  // Southern Archipelago Harbor
    [0, -40, 960],      // Central continent shoreline ring
  ];

  for (let attempt = 0; attempt < (maxStones + maxReeds) * 5 && (stoneMatrices.length < maxStones || reedMatrices.length < maxReeds); attempt++) {
    const bc = bayCenters[attempt % bayCenters.length];
    const ang = rnd() * Math.PI * 2;
    const rad = bc[2] * (0.35 + rnd() * 0.72);
    const x = bc[0] + Math.cos(ang) * rad;
    const z = bc[1] + Math.sin(ang) * rad;
    const h = heightAt(x, z);

    if (stoneMatrices.length < maxStones && h > -0.95 && h < 2.55) {
      const sc = 0.55 + rnd() * 2.15;
      dummy.position.set(x, h + sc * 0.12, z);
      dummy.rotation.set((rnd() - 0.5) * 0.28, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.28);
      dummy.scale.set(sc * (0.8 + rnd() * 0.55), sc * (0.55 + rnd() * 0.45), sc * (0.8 + rnd() * 0.55));
      dummy.updateMatrix();
      stoneMatrices.push(dummy.matrix.clone());
    } else if (reedMatrices.length < maxReeds && h > 0.12 && h < 1.95 && attempt % bayCenters.length < 4) {
      const sc = 0.85 + rnd() * 0.65;
      dummy.position.set(x, h - 0.08, z);
      dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
      dummy.scale.set(sc, sc * (0.85 + rnd() * 0.35), sc);
      dummy.updateMatrix();
      reedMatrices.push(dummy.matrix.clone());
    }
  }

  if (stoneMatrices.length > 0) {
    const stoneMesh = new THREE.InstancedMesh(stoneGeo, stoneMat, stoneMatrices.length);
    for (let i = 0; i < stoneMatrices.length; i++) stoneMesh.setMatrixAt(i, stoneMatrices[i]);
    stoneMesh.instanceMatrix.needsUpdate = true;
    stoneMesh.castShadow = !isMobile;
    stoneMesh.receiveShadow = true;
    stoneMesh.computeBoundingSphere();
    out.push(stoneMesh);
  }

  if (reedMatrices.length > 0) {
    const reedGeo = buildReedClumpGeometry(rnd);
    const reedMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    reedMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = shared.uTime;
      shader.uniforms.uCam = shared.uCam;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;\nuniform vec3 uCam;`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec3 rO = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          #else
            vec3 rO = vec3(0.0);
          #endif
          float rH = max(transformed.y, 0.0);
          float rGust = sin(uTime * 1.7 + rO.x * 0.11 + rO.z * 0.08) * 0.65 + sin(uTime * 3.5 + rO.x * 0.29) * 0.25 + 0.25;
          transformed.x += rGust * 0.14 * rH * rH;
          transformed.z += rGust * 0.08 * rH * rH;`,
        );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        normal = normalize(vNormal);`,
      );
    };
    reedMat.customProgramCacheKey = () => 'tython-shore-reeds-v1';
    protectCustomShaderMaterial(reedMat);

    const reedMesh = new THREE.InstancedMesh(reedGeo, reedMat, reedMatrices.length);
    for (let i = 0; i < reedMatrices.length; i++) reedMesh.setMatrixAt(i, reedMatrices[i]);
    reedMesh.instanceMatrix.needsUpdate = true;
    reedMesh.castShadow = false;
    reedMesh.receiveShadow = false;
    reedMesh.userData.noShadow = true;
    reedMesh.computeBoundingSphere();
    out.push(reedMesh);
  }

  return out;
}


// ---------------------------------------------------------------------------------------------
// Wave P6: Unified 3D Spherical Planet Tython (R=2600m) & Landable Spherical Moon Ashla (R=360m)
// ---------------------------------------------------------------------------------------------

/**
 * Spherified-cube 6-face BufferGeometry builder (uniform quad area, zero polar pinch, zero face seams!).
 * Computes seamless finite-difference sphere normals & optional valley AO (`aAO`) + seabed elevation (`aGroundElev`).
 */
export function buildCubeSphereGeometry(
  radius: number,
  segsPerFace: number,
  displaceFn: (dir: THREE.Vector3) => number,
  opts?: {
    colorFn?: (dir: THREE.Vector3, elev: number, out: THREE.Color) => void;
    computeValleyAO?: boolean;
    groundElevFn?: (dir: THREE.Vector3) => number;
  },
): THREE.BufferGeometry {
  const n = segsPerFace + 1;
  const vertsPerFace = n * n;
  const totalVerts = 6 * vertsPerFace;
  const quadsPerFace = segsPerFace * segsPerFace;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = opts?.colorFn ? new Float32Array(totalVerts * 3) : null;
  const ao = opts?.computeValleyAO ? new Float32Array(totalVerts) : null;
  const groundElev = opts?.groundElevFn ? new Float32Array(totalVerts) : null;
  const indices = new Uint32Array(6 * quadsPerFace * 6);

  // 6 cube faces defined by (normal, uAxis, vAxis) with outward CCW winding
  const faces: readonly [number, number, number, number, number, number, number, number, number][] = [
    [1, 0, 0, 0, 0, -1, 0, 1, 0],   // +X
    [-1, 0, 0, 0, 0, 1, 0, 1, 0],   // -X
    [0, 1, 0, 1, 0, 0, 0, 0, -1],   // +Y
    [0, -1, 0, 1, 0, 0, 0, 0, 1],   // -Y
    [0, 0, 1, 1, 0, 0, 0, 1, 0],    // +Z
    [0, 0, -1, -1, 0, 0, 0, 1, 0],  // -Z
  ];

  const dir = new THREE.Vector3();
  const east = new THREE.Vector3();
  const north = new THREE.Vector3();
  const dTmp = new THREE.Vector3();
  const col = new THREE.Color();
  const epsAng = Math.max(0.00055, (Math.PI * 0.5) / (segsPerFace * 2.2));
  const epsArc = epsAng * radius;

  let idxPtr = 0;
  for (let f = 0; f < 6; f++) {
    const [fnx, fny, fnz, ux, uy, uz, vx, vy, vz] = faces[f];
    const baseVert = f * vertsPerFace;

    for (let j = 0; j < n; j++) {
      const vFrac = j / segsPerFace;
      const cv = vFrac * 2 - 1;
      for (let i = 0; i < n; i++) {
        const uFrac = i / segsPerFace;
        const cu = uFrac * 2 - 1;
        // Cube point
        const cx = fnx + ux * cu + vx * cv;
        const cy = fny + uy * cu + vy * cv;
        const cz = fnz + uz * cu + vz * cv;
        // Spherified cube projection for uniform triangle size across all 6 faces
        const x2 = cx * cx;
        const y2 = cy * cy;
        const z2 = cz * cz;
        const sx = cx * Math.sqrt(Math.max(0, 1 - y2 * 0.5 - z2 * 0.5 + (y2 * z2) / 3));
        const sy = cy * Math.sqrt(Math.max(0, 1 - z2 * 0.5 - x2 * 0.5 + (z2 * x2) / 3));
        const sz = cz * Math.sqrt(Math.max(0, 1 - x2 * 0.5 - y2 * 0.5 + (x2 * y2) / 3));
        dir.set(sx, sy, sz).normalize();

        const elev = displaceFn(dir);
        const r = radius + elev;
        const vi = baseVert + j * n + i;
        positions[vi * 3] = dir.x * r;
        positions[vi * 3 + 1] = dir.y * r;
        positions[vi * 3 + 2] = dir.z * r;
        uvs[vi * 2] = uFrac;
        uvs[vi * 2 + 1] = vFrac;

        // Analytic tangent finite-difference normal on sphere (100% seamless across all 6 cube face boundaries!)
        surfaceBasis(dir, east, north);
        const hE = displaceFn(dTmp.copy(dir).addScaledVector(east, epsAng).normalize());
        const hW = displaceFn(dTmp.copy(dir).addScaledVector(east, -epsAng).normalize());
        const hN = displaceFn(dTmp.copy(dir).addScaledVector(north, epsAng).normalize());
        const hS = displaceFn(dTmp.copy(dir).addScaledVector(north, -epsAng).normalize());
        const dhE = (hE - hW) / (2 * epsArc);
        const dhN = (hN - hS) / (2 * epsArc);
        let nx = dir.x - east.x * dhE - north.x * dhN;
        let ny = dir.y - east.y * dhE - north.y * dhN;
        let nz = dir.z - east.z * dhE - north.z * dhN;
        const invL = 1 / Math.max(1e-6, Math.hypot(nx, ny, nz));
        normals[vi * 3] = nx * invL;
        normals[vi * 3 + 1] = ny * invL;
        normals[vi * 3 + 2] = nz * invL;

        if (colors && opts?.colorFn) {
          opts.colorFn(dir, elev, col);
          colors[vi * 3] = col.r;
          colors[vi * 3 + 1] = col.g;
          colors[vi * 3 + 2] = col.b;
        }
        if (ao) {
          const avgNbr = (hE + hW + hN + hS) * 0.25;
          const concave = Math.max(0, avgNbr - elev);
          ao[vi] = THREE.MathUtils.clamp(1 - concave * 0.045, 0.42, 1.0);
        }
        if (groundElev && opts?.groundElevFn) {
          groundElev[vi] = opts.groundElevFn(dir);
        }
      }
    }

    for (let j = 0; j < segsPerFace; j++) {
      for (let i = 0; i < segsPerFace; i++) {
        const a = baseVert + j * n + i;
        const b = a + 1;
        const c = a + n;
        const d = c + 1;
        // Outward CCW winding: uAxis x vAxis points along face normal -> (a, b, d) and (a, d, c)
        indices[idxPtr++] = a;
        indices[idxPtr++] = b;
        indices[idxPtr++] = d;
        indices[idxPtr++] = a;
        indices[idxPtr++] = d;
        indices[idxPtr++] = c;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (ao) geo.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  if (groundElev) geo.setAttribute('aGroundElev', new THREE.BufferAttribute(groundElev, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * True 3D Spherical Ocean Material for Planet Tython (R = 2600m):
 * - Radial Gerstner swells displaced strictly along radial unit normal `rDir` (zero pole or face seams!)
 * - Beer-Lambert depth absorption from `aGroundElev` across all 6 faces and hemispheres
 * - Sky Fresnel, sun glitter path, shallow caustics, crisp animated shoreline foam rings & 3D wind wakes
 */
export function createTythonSphericalWaterMaterial(
  shared: TythonSharedUniforms,
  wakeUniforms: { uWindWake: { value: THREE.Vector4[] } },
  isMobile = false,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1a6a78,
    roughness: 0.12,
    metalness: 0.05,
    transparent: true,
    opacity: 0.95,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.uniforms.uWindWake = wakeUniforms.uWindWake;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec3 uCam;
        uniform vec4 uWindWake[6];
        uniform float uStorm;
        uniform vec3 uPlanetCenter;
        attribute float aGroundElev;
        varying vec3 vWaterWorldPos;
        varying vec3 vWaterRadialDir;
        varying float vGroundElev;
        varying float vWakeRipple;
        varying float vWaveCrest;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `vec3 tyWp0 = (modelMatrix * vec4(position, 1.0)).xyz;
        vec3 tyRDir = normalize(tyWp0 - uPlanetCenter);
        float tyDepth0 = max(0.0, -aGroundElev);
        float tyCamDist = length(tyWp0 - uCam);
        float tyOrbWaveFade = 1.0 - smoothstep(260.0, 1350.0, tyCamDist);
        float tyAmp = mix(0.22, 1.0, smoothstep(0.5, 9.0, tyDepth0)) * (1.0 + uStorm * 0.85) * tyOrbWaveFade;
        // 3D seamless world-space Gerstner-like swell phases along spherical shell (sub-Nyquist frequencies)
        float p1 = dot(tyWp0, vec3(0.016, 0.011, 0.008)) - uTime * 1.45;
        float p2 = dot(tyWp0, vec3(-0.011, 0.017, 0.019)) - uTime * 1.18;
        float p3 = dot(tyWp0, vec3(0.022, -0.013, -0.024)) - uTime * 1.75;
        float wDisp = (sin(p1) * 0.56 + sin(p2) * 0.42 + sin(p3) * 0.24) * tyAmp;
        // Analytical normal tilt along tangent wave gradients
        vec3 wGrad = (vec3(0.016, 0.011, 0.008) * cos(p1) * 0.56
          + vec3(-0.011, 0.017, 0.019) * cos(p2) * 0.42
          + vec3(0.022, -0.013, -0.024) * cos(p3) * 0.24) * tyAmp;
        vec3 wTang = wGrad - tyRDir * dot(wGrad, tyRDir);
        vec3 objectNormal = normalize(tyRDir - wTang * 1.15);
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3(tangent.xyz);
        #endif`,
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = vec3(position);
        float wakeDisp = 0.0;
        float wakeGlow = 0.0;
        for (int wi = 0; wi < 6; wi++) {
          float ws = uWindWake[wi].w;
          if (ws > 0.01) {
            float wd = length(tyWp0 - uWindWake[wi].xyz);
            float env = exp(-wd * 0.028) * ws;
            float ring = sin(wd * 0.46 - uTime * 11.5);
            wakeDisp += ring * env * 1.15;
            wakeGlow += (0.5 + 0.5 * ring) * env;
          }
        }
        transformed += tyRDir * (wDisp + wakeDisp);
        vWaterWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWaterRadialDir = tyRDir;
        vGroundElev = aGroundElev;
        vWakeRipple = clamp(wakeGlow, 0.0, 1.5);
        vWaveCrest = clamp(wDisp / max(0.25, 1.2 * tyAmp) * 0.5 + 0.5, 0.0, 1.0);`,
      );
    const waterNormalBlock = isMobile
      ? '#include <normal_fragment_maps>'
      : `#include <normal_fragment_maps>
        {
          float camD = length(cameraPosition - vWaterWorldPos);
          float fw = length(fwidth(vWaterWorldPos));
          float ripFade = (1.0 - smoothstep(160.0, 1400.0, camD)) * (1.0 - smoothstep(0.25, 2.2, fw));
          if (ripFade > 0.01) {
            float tyR = tyRipple3(vWaterWorldPos) * (0.65 + uStorm * 0.8);
            vec3 sigS = dFdx(-vViewPosition);
            vec3 sigT = dFdy(-vViewPosition);
            vec3 r1 = cross(sigT, normal);
            vec3 r2 = cross(normal, sigS);
            float det = dot(sigS, r1);
            if (abs(det) > 1e-8) {
              vec3 grad = sign(det) * (dFdx(tyR) * r1 + dFdy(tyR) * r2);
              normal = normalize(abs(det) * normal - 0.32 * ripFade * grad);
            }
          }
        }`;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunCol;
        uniform vec3 uSkyCol;
        uniform float uStorm;
        uniform float uSpaceBlend;
        ${NOISE2_GLSL}
        varying vec3 vWaterWorldPos;
        varying vec3 vWaterRadialDir;
        varying float vGroundElev;
        varying float vWakeRipple;
        varying float vWaveCrest;
        float tyNoise3W(vec3 p) {
          return tyNoise2(p.xz + vec2(p.y * 0.71, -p.y * 0.43)) * 0.52
            + tyNoise2(p.xy + vec2(-p.z * 0.61, p.z * 0.79)) * 0.48;
        }
        float tyRipple3(vec3 p) {
          return tyNoise3W(p * 0.36 + vec3(uTime * 0.32, uTime * 0.14, uTime * 0.21)) * 0.52
            + tyNoise3W(p * 1.15 - vec3(uTime * 0.56, -uTime * 0.28, -uTime * 0.38)) * 0.32
            + tyNoise3W(p * 3.1 + vec3(-uTime * 0.95, uTime * 0.55, uTime * 0.72)) * 0.16;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (vGroundElev > 0.45) discard;
        float tyDepth = max(0.0, -vGroundElev);
        vec3 tyAbsorb = exp(-vec3(0.42, 0.082, 0.068) * tyDepth * 0.55);
        vec3 tyDeep = mix(vec3(0.018, 0.095, 0.175), vec3(0.022, 0.056, 0.088), uStorm);
        vec3 tyMid = vec3(0.05, 0.34, 0.44);
        vec3 tyShallow = vec3(0.16, 0.76, 0.72);
        vec3 tyWaterCol = mix(tyDeep, tyMid, smoothstep(0.14, 0.74, tyAbsorb.g));
        diffuseColor.rgb = mix(tyWaterCol, tyShallow, clamp(tyAbsorb.r * 0.65 + tyAbsorb.g * 0.35, 0.0, 1.0) * (1.0 - smoothstep(1.2, 7.5, tyDepth)));
        diffuseColor.a = mix(0.28, 0.96, smoothstep(0.0, 6.2, tyDepth));`,
      )
      .replace('#include <normal_fragment_maps>', waterNormalBlock)
      .replace(
        '#include <opaque_fragment>',
        `{
          vec3 Vw = normalize(cameraPosition - vWaterWorldPos);
          vec3 Nw = normalize(inverseTransformDirection(normal, viewMatrix));
          vec3 Lw = normalize(uSunDir);
          vec3 Rw = reflect(-Vw, Nw);
          float sunDot = max(dot(Rw, Lw), 0.0);
          float daySide = smoothstep(-0.12, 0.25, dot(normalize(vWaterRadialDir), Lw));
          float glitter = (pow(sunDot, 420.0) * 3.2 + pow(sunDot, 64.0) * 0.28) * daySide;
          float fres = 0.02 + 0.98 * pow(1.0 - max(dot(Nw, Vw), 0.0), 5.0);
          float shallowRefl = mix(0.34, 0.62, smoothstep(0.5, 4.5, tyDepth));
          vec3 reflSky = mix(uSkyCol * 1.05, vec3(0.18, 0.36, 0.58), uSpaceBlend);
          outgoingLight = mix(outgoingLight, reflSky, fres * shallowRefl * (0.25 + 0.75 * daySide));
          outgoingLight += uSunCol * glitter * (1.0 - uStorm * 0.82);
          // Crisp animated shoreline surf foam rings around every continent & island on the globe
          float shore = 1.0 - smoothstep(0.0, 3.8, tyDepth);
          float foamN = tyNoise3W(vWaterWorldPos * 0.45 + vec3(uTime * 0.22));
          float rings = smoothstep(0.54, 0.96, sin(tyDepth * 5.2 - uTime * 2.1 + foamN * 5.0));
          float foam = shore * (rings * 0.72 + (1.0 - smoothstep(0.0, 0.75, tyDepth)) * 0.92) * smoothstep(0.22, 0.78, foamN + shore * 0.28);
          foam += smoothstep(0.82, 0.98, vWaveCrest) * 0.22 * smoothstep(0.35, 0.80, foamN);
          float shoreOrbFade = 1.0 - smoothstep(420.0, 1800.0, length(cameraPosition - vWaterWorldPos)) * 0.72;
          foam *= shoreOrbFade;
          foam += smoothstep(0.14, 0.85, vWakeRipple) * 0.78;
          foam = clamp(foam, 0.0, 1.0);
          vec3 foamCol = vec3(0.92, 0.98, 1.0) * (0.35 + 0.65 * daySide);
          outgoingLight = mix(outgoingLight, foamCol, foam);
          diffuseColor.a = max(diffuseColor.a, clamp(foam + fres * 0.26, 0.0, 0.98));
        }
        #include <opaque_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => (isMobile ? 'tython-spherical-ocean-mob-v2' : 'tython-spherical-ocean-v2');
  protectCustomShaderMaterial(mat);
  return mat;
}

let _cachedTythonCloudNoiseTex: THREE.DataTexture | null = null;
function getTythonCloudNoiseTexture(): THREE.DataTexture {
  if (_cachedTythonCloudNoiseTex) return _cachedTythonCloudNoiseTex;
  const sz = 256;
  const data = new Uint8Array(sz * sz * 4);
  const TWO_PI = Math.PI * 2;
  const pHarm = (u: number, v: number, fx: number, fz: number, ph: number) =>
    Math.sin((u * fx + v * fz) * TWO_PI + ph);
  const tileFbm = (u: number, v: number, baseFreq: number, seed: number) => {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    for (let o = 0; o < 4; o++) {
      const f = baseFreq * (1 << o);
      const a =
        pHarm(u, v, f, f * 0.5, seed + o * 1.37) * 0.35 +
        pHarm(u, v, -f * 0.5, f, seed * 1.7 + o * 2.13) * 0.35 +
        pHarm(u, v, f * 1.5, -f, seed * 2.3 + o * 3.07) * 0.30;
      sum += (a * 0.5 + 0.5) * amp;
      norm += amp;
      amp *= 0.52;
    }
    return sum / norm;
  };
  for (let y = 0; y < sz; y++) {
    const v = y / sz;
    for (let x = 0; x < sz; x++) {
      const u = x / sz;
      const w = tileFbm(u, v, 2, 0.7);
      const n1 = tileFbm(u + w * 0.08, v - w * 0.08, 3, 1.9);
      const n2 = tileFbm(u - w * 0.05, v + w * 0.06, 6, 3.4);
      const o = (y * sz + x) * 4;
      data[o] = Math.max(0, Math.min(255, Math.round(n1 * 255)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round(n2 * 255)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round(w * 255)));
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, sz, sz, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  _cachedTythonCloudNoiseTex = tex;
  return tex;
}

/**
 * Global Spherical Cloud Deck (`R = 2860m`) around Planet Tython.
 * Uses a pre-baked seamless 256x256 FBM DataTexture + single-sided dynamic winding (zero 240-hash sky bottleneck!).
 */
export function createTythonSphericalCloudDeck(shared: TythonSharedUniforms, isMobile: boolean): THREE.Mesh {
  const cloudRadius = TYTHON_SPHERE_RADIUS + 260; // 2860m
  const geo = new THREE.SphereGeometry(cloudRadius, isMobile ? 40 : 64, isMobile ? 28 : 44);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uSkyCol: shared.uSkyCol,
      uStorm: shared.uStorm,
      uCam: shared.uCam,
      uPlanetCenter: shared.uPlanetCenter,
      uCloudRadius: { value: cloudRadius },
      uCloudNoise: { value: getTythonCloudNoiseTexture() },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      varying vec3 vWPos;
      void main() {
        vDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunCol;
      uniform vec3 uSkyCol;
      uniform float uStorm;
      uniform vec3 uCam;
      uniform vec3 uPlanetCenter;
      uniform float uCloudRadius;
      uniform sampler2D uCloudNoise;
      varying vec3 vDir;
      varying vec3 vWPos;
      void main() {
        float camR = length(uCam - uPlanetCenter);
        if ((camR > uCloudRadius) != gl_FrontFacing) discard;
        vec3 d = normalize(vDir);
        float drift = uTime * 0.0045;
        float ca = cos(drift), sa = sin(drift);
        vec3 rd = vec3(d.x * ca - d.z * sa, d.y, d.x * sa + d.z * ca);
        // Fast tri-planar blend of seamless pre-baked 4-octave FBM noise (2..6 fetches vs 120-240 3D hashes!)
        vec3 bw = abs(rd);
        bw = bw * bw;
        bw /= max(1e-4, bw.x + bw.y + bw.z);
        vec2 uvA = vec2(atan(rd.z, rd.x) * 0.31831 + 0.5, rd.y * 0.65 + 0.5);
        vec3 nA = texture2D(uCloudNoise, uvA + vec2(drift * 0.4, 0.0)).rgb;
        vec3 nB = texture2D(uCloudNoise, (rd.xz * 0.5 + 0.5) * 1.45 + vec2(-drift * 0.65, drift * 0.35)).rgb;
        float macroWarp = nA.b * (1.0 - bw.y) + nB.b * bw.y;
        vec3 nDetail = texture2D(uCloudNoise, uvA * 2.1 + vec2(macroWarp * 0.14 - drift * 0.35, macroWarp * 0.10)).rgb;
        float n1 = mix(nA.r, nB.r, bw.y);
        float n2 = nDetail.g;
        float cov = mix(0.50, 0.34, uStorm);
        float dens = smoothstep(cov, cov + 0.24, n1 * 0.66 + n2 * 0.34);
        if (dens < 0.01) discard;

        // Smooth fade when flying right inside the cloud stratum so there is no hard clipping edge
        float camDistToLayer = abs(camR - uCloudRadius);
        float layerFade = smoothstep(12.0, 88.0, camDistToLayer);
        float viewDistFade = smoothstep(95.0, 420.0, length(vWPos - uCam));

        vec3 L = normalize(uSunDir);
        float ndl = dot(d, L);
        float dayLit = smoothstep(-0.18, 0.35, ndl);
        float duskBand = exp(-pow((ndl - 0.02) / 0.18, 2.0));
        vec3 litC = mix(vec3(0.96, 0.97, 1.0), vec3(1.0, 0.62, 0.36), duskBand * 0.78);
        vec3 shadowC = mix(vec3(0.28, 0.38, 0.52), vec3(0.04, 0.06, 0.12), smoothstep(0.15, -0.35, ndl));
        vec3 col = mix(shadowC, litC * (1.0 - uStorm * 0.42), dayLit);
        float alpha = dens * 0.68 * mix(0.32, 1.0, layerFade) * mix(0.25, 1.0, viewDistFade);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.82));
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(TYTHON_SPHERE_CENTER);
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  mesh.userData.noShadow = true;
  return mesh;
}

/**
 * Rayleigh / Mie Atmospheric Scattering Shell (`R = 3220m`) centered on Planet Tython.
 * Renders an unmistakable luminous azure-gold planetary limb & sunrise terminator from orbit & Moon Ashla!
 */
export function createTythonAtmosphereShell(shared: TythonSharedUniforms, isMobile: boolean): THREE.Mesh {
  const atmoRadius = TYTHON_SPHERE_BODY.atmosphereTop; // 3220m
  const geo = new THREE.SphereGeometry(atmoRadius, isMobile ? 40 : 64, isMobile ? 28 : 44);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uSkyCol: shared.uSkyCol,
      uCam: shared.uCam,
      uPlanetCenter: shared.uPlanetCenter,
      uPlanetRadius: shared.uPlanetRadius,
      uAtmoRadius: { value: atmoRadius },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vWPos;
      varying vec3 vNorm;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWPos = wp.xyz;
        vNorm = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunCol;
      uniform vec3 uSkyCol;
      uniform vec3 uCam;
      uniform vec3 uPlanetCenter;
      uniform float uPlanetRadius;
      uniform float uAtmoRadius;
      varying vec3 vWPos;
      varying vec3 vNorm;
      void main() {
        vec3 ro = uCam - uPlanetCenter;
        vec3 rd = normalize(vWPos - uCam);
        float camR = length(ro);
        // Ray-sphere intersection with outer atmosphere shell
        float b = dot(ro, rd);
        float cAtmo = dot(ro, ro) - uAtmoRadius * uAtmoRadius;
        float disc = b * b - cAtmo;
        if (disc <= 0.0) discard;
        float sqrtD = sqrt(disc);
        float tNear = max(0.0, -b - sqrtD);
        float tFar = -b + sqrtD;
        if (tFar <= 0.0) discard;

        // Closest radial distance along ray to planet center (drives optical thickness / Fresnel limb glow)
        float tMid = clamp(-b, tNear, tFar);
        vec3 closestP = ro + rd * tMid;
        float minR = length(closestP);
        float hFrac = clamp((minR - uPlanetRadius) / max(1.0, uAtmoRadius - uPlanetRadius), 0.0, 1.0);
        float optical = exp(-hFrac * 4.2) * clamp((tFar - tNear) / (uAtmoRadius * 0.95), 0.0, 1.4);

        vec3 sampleDir = normalize(closestP);
        vec3 L = normalize(uSunDir);
        float ndl = dot(sampleDir, L);
        float daySide = smoothstep(-0.26, 0.36, ndl);
        float terminator = exp(-pow((ndl + 0.02) / 0.22, 2.0));
        float mu = max(dot(rd, L), 0.0);
        float mie = pow(mu, 8.0) * 0.45;

        // Stronger dramatic limb halo when viewed from high altitude / orbit / Moon Ashla
        float orbitalBoost = smoothstep(uPlanetRadius + 160.0, uAtmoRadius + 400.0, camR);
        vec3 rayleighCol = mix(vec3(0.24, 0.56, 0.98), vec3(0.45, 0.78, 1.0), 1.0 - hFrac);
        vec3 sunsetCol = vec3(1.0, 0.48, 0.22);
        vec3 col = mix(rayleighCol, sunsetCol, terminator * 0.62) * daySide + uSunCol * mie * daySide;
        float alpha = clamp(optical * (0.14 + 0.78 * orbitalBoost) * (0.18 + 0.82 * daySide), 0.0, 0.95);
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(TYTHON_SPHERE_CENTER);
  mesh.renderOrder = 3;
  mesh.frustumCulled = false;
  mesh.userData.noShadow = true;
  return mesh;
}

/**
 * Physical 3D Spherical Moon Ashla (`R = 360m` 6-face cube-sphere) displaced by `ashlaSphereElev(dir)`.
 * Features dusty silver-slate cratered regolith shading + crisp micro-grain normal relief (`fog: false`).
 */
export function createAshlaSphereMesh(shared: TythonSharedUniforms, isMobile: boolean): THREE.Mesh {
  const cHigh = new THREE.Color(0xc4cdd8);
  const cRego = new THREE.Color(0x808b9a);
  const cCrater = new THREE.Color(0x4f5866);
  const geo = buildCubeSphereGeometry(
    TYTHON_ASHLA_RADIUS,
    isMobile ? 24 : 36,
    ashlaSphereElev,
    {
      computeValleyAO: true,
      colorFn: (dir, elev, out) => {
        const craterShade = THREE.MathUtils.clamp(-elev / 8.5, 0, 1);
        const ridgeLift = THREE.MathUtils.clamp(elev / 4.5, 0, 1);
        out.copy(cRego).lerp(cHigh, 0.35 + ridgeLift * 0.45 + (dir.y * 0.15 + 0.15));
        out.lerp(cCrater, craterShade * 0.78);
      },
    },
  );
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.93,
    metalness: 0.04,
    fog: false,
  });
  const uGranite = getTerrainPhotoUniform('tython_granite');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTexGranite = uGranite;
    shader.uniforms.uCam = shared.uCam;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uCam;
        attribute float aAO;
        varying vec3 vAshWPos;
        varying vec3 vAshWNrm;
        varying float vAshAO;
        varying float vAshDist;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 ashW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vAshWPos = ashW;
        vAshWNrm = normalize(mat3(modelMatrix) * objectNormal);
        vAshAO = aAO;
        vAshDist = length(ashW - uCam);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uTexGranite;
        varying vec3 vAshWPos;
        varying vec3 vAshWNrm;
        varying float vAshAO;
        varying float vAshDist;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 bw = pow(abs(normalize(vAshWNrm)), vec3(4.0));
          bw /= (bw.x + bw.y + bw.z + 1e-4);
          vec3 regNear = texture2D(uTexGranite, vAshWPos.zy * 0.085).rgb * bw.x
            + texture2D(uTexGranite, vAshWPos.xz * 0.085).rgb * bw.y
            + texture2D(uTexGranite, vAshWPos.xy * 0.085).rgb * bw.z;
          vec3 regFar = texture2D(uTexGranite, vAshWPos.zy * 0.018).rgb * bw.x
            + texture2D(uTexGranite, vAshWPos.xz * 0.018).rgb * bw.y
            + texture2D(uTexGranite, vAshWPos.xy * 0.018).rgb * bw.z;
          float nearM = 1.0 - smoothstep(60.0, 420.0, vAshDist);
          float lNear = dot(regNear, vec3(0.299, 0.587, 0.114));
          float lFar = dot(regFar, vec3(0.299, 0.587, 0.114));
          float dust = mix(lFar, lNear * (0.76 + 0.48 * lFar), nearM);
          diffuseColor.rgb *= (0.72 + 0.52 * dust) * mix(0.62, 1.0, vAshAO);
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'tython-ashla-moon-sphere-v1';
  protectCustomShaderMaterial(mat);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Radially aligned Spherical Patch Foliage (grass tufts, coastal ferns, highland wildflowers).
 * Snaps onto the active Tython sphere patch only when player moves >= 30m arc distance,
 * keeping every blade grounded and upright on North Pole, Equator, and South Pole with zero floating!
 */
export interface TythonSphericalFoliage {
  group: THREE.Group;
  beginPatch(
    body: SphericalBody,
    centerDir: THREE.Vector3,
    clearings: readonly { dir: THREE.Vector3; radiusM: number }[],
    alt: number,
    immediate?: boolean,
  ): void;
  stepPatch(budget?: number): void;
  updatePatch(
    body: SphericalBody,
    centerDir: THREE.Vector3,
    clearings: readonly { dir: THREE.Vector3; radiusM: number }[],
    alt: number,
  ): void;
}

export function createSphericalTythonFoliage(
  shared: TythonSharedUniforms,
  isMobile: boolean,
  rnd: () => number,
): TythonSphericalFoliage {
  const group = new THREE.Group();
  group.name = 'TythonSphericalFoliage';

  const makeLayer = (
    geo: THREE.BufferGeometry,
    map: THREE.Texture,
    count: number,
    sway: number,
    colors: THREE.Color[],
    key: string,
  ): THREE.InstancedMesh => {
    const mat = new THREE.MeshLambertMaterial({
      map,
      alphaTest: 0.46,
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = shared.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec3 fO = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          #else
            vec3 fO = vec3(0.0);
          #endif
          float fH = max(transformed.y, 0.0);
          float fGust = sin(uTime * 1.7 + fO.x * 0.13 + fO.z * 0.09 + fO.y * 0.07) * 0.65 + 0.25;
          transformed.x += fGust * ${sway.toFixed(3)} * fH * fH;
          transformed.z += fGust * ${(sway * 0.55).toFixed(3)} * fH * fH;`,
        );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        normal = normalize(vNormal);`,
      );
    };
    mat.customProgramCacheKey = () => key;
    protectCustomShaderMaterial(mat);
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      c.copy(colors[Math.floor(rnd() * colors.length)]);
      mesh.setColorAt(i, c);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.noShadow = true;
    group.add(mesh);
    return mesh;
  };

  const grassCols = [
    new THREE.Color(0.92, 0.95, 0.84),
    new THREE.Color(0.84, 0.88, 0.76),
    new THREE.Color(0.98, 0.90, 0.74),
    new THREE.Color(0.78, 0.84, 0.72),
  ];
  const fernCols = [
    new THREE.Color(0.88, 0.94, 0.82),
    new THREE.Color(0.76, 0.84, 0.70),
    new THREE.Color(0.94, 0.88, 0.72),
  ];
  const flowerCols = [
    new THREE.Color(0.95, 0.92, 0.84),
    new THREE.Color(0.92, 0.84, 0.56),
    new THREE.Color(0.76, 0.64, 0.82),
    new THREE.Color(0.84, 0.68, 0.62),
  ];

  const grassMax = isMobile ? 320 : 1500;
  const fernMax = isMobile ? 95 : 380;
  const flowerMax = isMobile ? 95 : 380;

  const grassMesh = makeLayer(buildGrassTuftGeometry(rnd), makeGrassCardTexture(rnd, isMobile), grassMax, 0.34, grassCols, 'tython-sph-grass-v1');
  const fernMesh = makeLayer(buildFernGeometry(rnd), makeFernFrondTexture(rnd, isMobile), fernMax, 0.18, fernCols, 'tython-sph-fern-v1');
  const flowerMesh = makeLayer(buildFlowerGeometry(), makeWildflowerTexture(rnd, isMobile), flowerMax, 0.40, flowerCols, 'tython-sph-flower-v1');

  // Pre-generate deterministic tangent disc offsets once so zero allocations happen during patch updates!
  const mkOffsets = (count: number, maxR: number, minS: number, maxS: number) => {
    const arr = new Float32Array(count * 4); // east, south, yaw, scale
    for (let i = 0; i < count; i++) {
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * maxR;
      arr[i * 4] = Math.cos(a) * r;
      arr[i * 4 + 1] = Math.sin(a) * r;
      arr[i * 4 + 2] = rnd() * Math.PI * 2;
      arr[i * 4 + 3] = minS + rnd() * (maxS - minS);
    }
    return arr;
  };
  const grassOff = mkOffsets(grassMax, isMobile ? 48 : 72, 0.82, 1.48);
  const fernOff = mkOffsets(fernMax, isMobile ? 56 : 80, 0.84, 1.58);
  const flowerOff = mkOffsets(flowerMax, isMobile ? 44 : 62, 0.82, 1.36);

  const layers = [
    {
      mesh: grassMesh,
      offs: grassOff,
      maxCount: grassMax,
      minElev: 3.4,
      maxElev: 86,
      staging: new Float32Array(grassMax * 16),
    },
    {
      mesh: fernMesh,
      offs: fernOff,
      maxCount: fernMax,
      minElev: 3.0,
      maxElev: 70,
      staging: new Float32Array(fernMax * 16),
    },
    {
      mesh: flowerMesh,
      offs: flowerOff,
      maxCount: flowerMax,
      minElev: 4.2,
      maxElev: 68,
      staging: new Float32Array(flowerMax * 16),
    },
  ];

  const _jobEast = new THREE.Vector3();
  const _jobNorth = new THREE.Vector3();
  const _jobCenterDir = new THREE.Vector3();
  const _d = new THREE.Vector3();
  const _p = new THREE.Vector3();
  const _dummy = new THREE.Object3D();

  interface ActiveClearing {
    dir: THREE.Vector3;
    minDot: number;
  }
  const activeClearings: ActiveClearing[] = [];
  let activeClearingsLen = 0;
  let jobActive = false;
  let jobBody: SphericalBody | null = null;
  let jobLayer = 0;
  let jobSrcIdx = 0;
  let jobOutIdx = 0;

  const stepPatch = (budget = 380) => {
    if (!jobActive || !jobBody) return;
    let remaining = budget;
    const invR = 1 / jobBody.radius;
    while (jobActive && remaining > 0) {
      const lay = layers[jobLayer];
      const batchEnd = Math.min(lay.maxCount, jobSrcIdx + remaining);
      remaining -= batchEnd - jobSrcIdx;
      for (; jobSrcIdx < batchEnd; jobSrcIdx++) {
        const i = jobSrcIdx;
        const ex = lay.offs[i * 4];
        const sz = lay.offs[i * 4 + 1];
        _d.copy(_jobCenterDir)
          .addScaledVector(_jobEast, ex * invR)
          .addScaledVector(_jobNorth, -sz * invR)
          .normalize();
        const surfR = jobBody.surfaceRadiusAt(_d);
        const elev = surfR - jobBody.radius;
        if (elev < lay.minElev || elev > lay.maxElev) continue;

        let blocked = false;
        for (let c = 0; c < activeClearingsLen; c++) {
          const cl = activeClearings[c];
          if (_d.dot(cl.dir) > cl.minDot) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;

        _p.copy(_d).multiplyScalar(surfR - 0.08).add(jobBody.center);
        alignGroupToSphere(_dummy, jobBody.center, _p, lay.offs[i * 4 + 2]);
        const sc = lay.offs[i * 4 + 3];
        _dummy.scale.set(sc, sc, sc);
        _dummy.updateMatrix();
        _dummy.matrix.toArray(lay.staging, jobOutIdx * 16);
        jobOutIdx++;
      }
      if (jobSrcIdx >= lay.maxCount) {
        const dst = lay.mesh.instanceMatrix.array as Float32Array;
        dst.set(lay.staging.subarray(0, jobOutIdx * 16));
        lay.mesh.count = jobOutIdx;
        lay.mesh.instanceMatrix.needsUpdate = true;
        jobLayer++;
        jobSrcIdx = 0;
        jobOutIdx = 0;
        if (jobLayer >= layers.length) {
          jobActive = false;
        }
      }
    }
  };

  const beginPatch = (
    body: SphericalBody,
    centerDir: THREE.Vector3,
    clearings: readonly { dir: THREE.Vector3; radiusM: number }[],
    alt: number,
    immediate = false,
  ) => {
    if (body.id !== 'tython' || alt > 95) {
      group.visible = false;
      jobActive = false;
      return;
    }
    group.visible = true;
    jobBody = body;
    _jobCenterDir.copy(centerDir);
    surfaceBasis(_jobCenterDir, _jobEast, _jobNorth);

    activeClearingsLen = 0;
    const invR = 1 / body.radius;
    for (let c = 0; c < clearings.length; c++) {
      const cl = clearings[c];
      const maxArcM = 115 + cl.radiusM;
      const filterMinDot = Math.cos(Math.min(Math.PI, maxArcM * invR));
      if (_jobCenterDir.dot(cl.dir) < filterMinDot) continue;
      const angRatio = cl.radiusM * invR;
      const minDot = 1 - 0.5 * angRatio * angRatio;
      if (activeClearingsLen < activeClearings.length) {
        activeClearings[activeClearingsLen].dir = cl.dir;
        activeClearings[activeClearingsLen].minDot = minDot;
      } else {
        activeClearings.push({ dir: cl.dir, minDot });
      }
      activeClearingsLen++;
    }

    jobActive = true;
    jobLayer = 0;
    jobSrcIdx = 0;
    jobOutIdx = 0;
    if (immediate) {
      stepPatch(grassMax + fernMax + flowerMax + 16);
    }
  };

  return {
    group,
    beginPatch,
    stepPatch,
    updatePatch(body, centerDir, clearings, alt) {
      beginPatch(body, centerDir, clearings, alt, true);
    },
  };
}

/**
 * Radially oriented stratified basalt sea stacks distributed around coastal bays across the Tython sphere.
 */
export function buildTythonSphericalSeaStacks(
  coastDirs: readonly THREE.Vector3[],
  isMobile: boolean,
  rnd: () => number,
): THREE.Object3D[] {
  const mat = makeBasaltRockMaterial();
  const stackGeo = buildStratifiedStack(rnd);
  const colGeo = buildColumnCluster(rnd);
  const sMats: THREE.Matrix4[] = [];
  const cMats: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  const east = new THREE.Vector3();
  const north = new THREE.Vector3();
  const d = new THREE.Vector3();
  const p = new THREE.Vector3();

  const perCoast = isMobile ? 4 : 7;
  for (let ci = 0; ci < coastDirs.length; ci++) {
    const anchor = coastDirs[ci];
    surfaceBasis(anchor, east, north);
    let placed = 0;
    for (let attempt = 0; attempt < perCoast * 10 && placed < perCoast; attempt++) {
      const ang = rnd() * Math.PI * 2;
      const dist = 120 + rnd() * 340;
      d.copy(anchor)
        .addScaledVector(east, (Math.cos(ang) * dist) / TYTHON_SPHERE_RADIUS)
        .addScaledVector(north, (Math.sin(ang) * dist) / TYTHON_SPHERE_RADIUS)
        .normalize();
      const surfR = TYTHON_SPHERE_BODY.surfaceRadiusAt(d);
      const elev = surfR - TYTHON_SPHERE_RADIUS;
      if (elev < -16 || elev > 1.8) continue;
      placed++;
      p.copy(d).multiplyScalar(TYTHON_SPHERE_RADIUS - 2.0).add(TYTHON_SPHERE_CENTER);
      alignGroupToSphere(dummy, TYTHON_SPHERE_CENTER, p, rnd() * Math.PI * 2);
      const big = attempt % 2 === 0;
      const sx = big ? 0.8 + rnd() * 1.1 : 0.7 + rnd() * 0.9;
      const sy = big ? 0.7 + rnd() * 1.2 : 0.7 + rnd() * 1.0;
      dummy.scale.set(sx, sy, sx * (0.8 + rnd() * 0.4));
      dummy.updateMatrix();
      if (big) sMats.push(dummy.matrix.clone());
      else cMats.push(dummy.matrix.clone());
    }
  }

  const out: THREE.Object3D[] = [];
  for (const [geo, list] of [[stackGeo, sMats], [colGeo, cMats]] as const) {
    if (!list.length) continue;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    for (let i = 0; i < list.length; i++) im.setMatrixAt(i, list[i]);
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = !isMobile;
    im.receiveShadow = true;
    im.frustumCulled = false;
    out.push(im);
  }
  return out;
}

/**
 * Animated spherical mountain rivers & cascading rapids/waterfalls hugging Tython's carved channels.
 */
export function buildTythonSphericalRivers(
  rivers: readonly TythonSphereRiver[],
  body: SphericalBody,
  shared: TythonSharedUniforms,
  isMobile: boolean,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = 'TythonSphericalRivers';

  const positions: number[] = [];
  const uvs: number[] = [];
  const foams: number[] = [];
  const indices: number[] = [];
  let vertBase = 0;

  const substeps = isMobile ? 7 : 12;
  const tang = new THREE.Vector3();
  const side = new THREE.Vector3();
  const ptC = new THREE.Vector3();

  for (const rv of rivers) {
    if (rv.points.length < 2) continue;
    const samples: { dir: THREE.Vector3; r: number }[] = [];
    for (let s = 0; s < rv.points.length - 1; s++) {
      const a = rv.points[s];
      const b = rv.points[s + 1];
      const n = s === rv.points.length - 2 ? substeps : substeps - 1;
      for (let k = 0; k <= n; k++) {
        const t = k / substeps;
        const d = new THREE.Vector3().lerpVectors(a, b, t).normalize();
        const surfR = body.surfaceRadiusAt(d);
        const rWater = Math.max(body.radius + 0.35, surfR + 2.35);
        samples.push({ dir: d, r: rWater });
      }
    }

    let accumLen = 0;
    const halfW = rv.widthM * 0.62;
    for (let i = 0; i < samples.length; i++) {
      const prev = samples[Math.max(0, i - 1)];
      const cur = samples[i];
      const next = samples[Math.min(samples.length - 1, i + 1)];
      if (i > 0) {
        accumLen += cur.dir.angleTo(prev.dir) * cur.r;
      }
      tang.subVectors(next.dir, prev.dir);
      if (tang.lengthSq() < 1e-6) tang.set(0, 0, 1);
      else tang.normalize();
      side.crossVectors(cur.dir, tang);
      if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
      else side.normalize();

      const dropSlope = Math.abs(next.r - prev.r) / Math.max(1, next.dir.angleTo(prev.dir) * cur.r);
      const waterfallFoam = Math.min(1, Math.max(0, (dropSlope - 0.14) * 4.5));

      ptC.copy(cur.dir).multiplyScalar(cur.r).add(body.center);
      const v = accumLen * 0.04;
      for (const sgn of [-1, 1]) {
        positions.push(ptC.x + side.x * halfW * sgn, ptC.y + side.y * halfW * sgn, ptC.z + side.z * halfW * sgn);
        uvs.push(sgn < 0 ? 0 : 1, v);
        foams.push(waterfallFoam);
      }
      if (i > 0) {
        const i0 = vertBase + (i - 1) * 2;
        indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
      }
    }
    vertBase += samples.length * 2;
  }

  if (positions.length > 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('aFoam', new THREE.Float32BufferAttribute(foams, 1));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: shared.uTime,
        uSpaceBlend: shared.uSpaceBlend,
        uSunDir: shared.uSunDir,
      },
      vertexShader: `
        attribute float aFoam;
        varying vec2 vUv;
        varying float vFoam;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        void main() {
          vUv = uv;
          vFoam = aFoam;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vWorldNorm = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uSpaceBlend;
        uniform vec3 uSunDir;
        varying vec2 vUv;
        varying float vFoam;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        void main() {
          float spaceVis = 1.0 - smoothstep(0.45, 0.72, uSpaceBlend);
          if (spaceVis <= 0.01) discard;
          float bankMask = smoothstep(0.0, 0.16, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
          float bankEdgeFoam = (1.0 - smoothstep(0.10, 0.24, abs(vUv.x - 0.5) * 2.0)) * 0.18;
          float speed = mix(0.85, 2.6, vFoam);
          float flowA = sin(vUv.y * 14.0 - uTime * 3.4 * speed + sin(vUv.x * 8.0) * 1.4);
          float flowB = cos(vUv.y * 23.0 - uTime * 5.2 * speed - vUv.x * 11.0);
          float ripple = 0.5 + 0.28 * flowA + 0.22 * flowB;
          vec3 N = normalize(vWorldNorm);
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 H = normalize(V + normalize(uSunDir));
          float spec = pow(max(dot(N, H), 0.0), 48.0) * 0.75;
          vec3 deepCol = vec3(0.06, 0.34, 0.46);
          vec3 shallowCol = vec3(0.16, 0.58, 0.64);
          vec3 baseCol = mix(deepCol, shallowCol, ripple * 0.65);
          float streakFoam = smoothstep(0.58, 0.92, ripple) * vFoam + (1.0 - bankMask) * 0.45 + bankEdgeFoam * step(0.4, ripple);
          vec3 finalCol = mix(baseCol, vec3(0.90, 0.96, 1.0), clamp(streakFoam * 0.85, 0.0, 0.92)) + vec3(spec);
          float alpha = bankMask * mix(0.82, 0.95, clamp(vFoam + spec, 0.0, 1.0)) * spaceVis;
          gl_FragColor = vec4(finalCol, alpha);
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    grp.add(mesh);
  }
  return grp;
}

// Keep ASHLA_SPHERE_BODY referenced cleanly if needed by callers
export { ASHLA_SPHERE_BODY };

const _redwoodLoader = new THREE.TextureLoader();

/**
 * H6 Open-Galaxy Aerial Photorealistic Redwood Canopy Batches:
 * 4 GPU-instanced crossed-billboard foliage layers using redwood01..04.png for lush high-altitude
 * forest horizons on Tython with only 4 draw calls total.
 */
export function buildTythonRedwoodGroves(transforms: THREE.Matrix4[], isMobile: boolean): THREE.Object3D[] {
  const cap = isMobile ? 72 : 220;
  const count = Math.min(transforms.length, cap);
  if (count <= 0) return [];

  const out: THREE.Object3D[] = [];
  // Two crossed vertical cards merged into one lightweight billboard geometry anchored at trunk base (y = 0)
  const pA = new THREE.PlaneGeometry(15, 28);
  pA.translate(0, 13.5, 0);
  const pB = new THREE.PlaneGeometry(15, 28);
  pB.rotateY(Math.PI * 0.5);
  pB.translate(0, 13.5, 0);
  const merged = mergeGeometries([pA, pB], false);
  pA.dispose();
  pB.dispose();
  if (!merged) return out;

  const perLayer = Math.ceil(count / 4);
  for (let l = 0; l < 4; l++) {
    const start = l * perLayer;
    const end = Math.min(count, start + perLayer);
    const n = end - start;
    if (n <= 0) continue;
    const tex = _redwoodLoader.load(assetUrl(`assets/og/terrain/redwood0${l + 1}.png`), (loaded) => {
      loaded.needsUpdate = true;
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.9,
      metalness: 0.0,
    });
    const inst = new THREE.InstancedMesh(merged, mat, n);
    inst.castShadow = false;
    inst.receiveShadow = true;
    inst.userData.noShadow = true;
    for (let i = 0; i < n; i++) {
      inst.setMatrixAt(i, transforms[start + i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    out.push(inst);
  }
  return out;
}
