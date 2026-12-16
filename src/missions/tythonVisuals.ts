import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getTerrainPhotoUniform } from '../world/terrainTextures';
import { protectCustomShaderMaterial } from '../entities/fotgModels';
import { CELESTIAL_GLSL_NOISE, createGlowSprite, createMoon, crescentLightDir, type MoonHandle } from '../fx/celestialBodies';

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

/** Shared uniforms for every Tython custom shader (time, camera, height field, sun, sky). */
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

/** Upgrade the vertex-colored Tython terrain material to a multi-scale tri-planar photogrammetry PBR blend with glossy wet shoreline swash, coastal pebbles, and atmospheric aerial perspective. */
export function upgradeTythonTerrainMaterial(mat: THREE.MeshStandardMaterial, shared?: TythonSharedUniforms): void {
  const uSand = getTerrainPhotoUniform('tatooine_sand');
  const uBasalt = getTerrainPhotoUniform('sullust_basalt');
  const uStone = getTerrainPhotoUniform('tatooine_sandstone');
  const uSnow = getTerrainPhotoUniform('hoth_snow');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTexSand = uSand;
    shader.uniforms.uTexBasalt = uBasalt;
    shader.uniforms.uTexStone = uStone;
    shader.uniforms.uTexSnow = uSnow;
    shader.uniforms.uCam = shared ? shared.uCam : { value: new THREE.Vector3() };
    shader.uniforms.uTime = shared ? shared.uTime : { value: 0 };
    shader.uniforms.uSunDir = shared ? shared.uSunDir : { value: TYTHON_SUN_DIR.clone() };
    shader.uniforms.uSunCol = shared ? shared.uSunCol : { value: new THREE.Color(1.0, 0.9, 0.72) };
    shader.uniforms.uSkyCol = shared ? shared.uSkyCol : { value: new THREE.Color(0x6e9bc2) };
    shader.uniforms.uSpaceBlend = shared ? shared.uSpaceBlend : { value: 0 };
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
        vec2 tyHorD = tyWorldRaw.xz - uCam.xz;
        float tyHorD2 = dot(tyHorD, tyHorD);
        float tyCurve = max(0.0, tyHorD2 - 129600.0) * 0.000024;
        transformed.y -= tyCurve;
        vTyWPos = tyWorldRaw;
        vTyWNrm = normalize(mat3(modelMatrix) * objectNormal);
        vTyAO = aAO;
        vTyDist = length(tyWorldRaw - uCam);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uTexSand;
        uniform sampler2D uTexBasalt;
        uniform sampler2D uTexStone;
        uniform sampler2D uTexSnow;
        uniform vec3 uCam;
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunCol;
        uniform vec3 uSkyCol;
        uniform float uSpaceBlend;
        varying vec3 vTyWPos;
        varying vec3 vTyWNrm;
        varying float vTyAO;
        varying float vTyDist;
        ${NOISE2_GLSL}
        vec3 tyTri(sampler2D t, vec3 p, vec3 bw, float s) {
          return texture2D(t, p.zy * s).rgb * bw.x + texture2D(t, p.xz * s).rgb * bw.y + texture2D(t, p.xy * s).rgb * bw.z;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float tyWet = 0.0;
        float tySwash = 0.0;
        float tySnowW = 0.0;
        float tyPebble = 0.0;
        {
          vec3 P = vTyWPos;
          vec3 Nw = normalize(vTyWNrm);
          vec3 bw = pow(abs(Nw), vec3(4.0));
          bw /= (bw.x + bw.y + bw.z + 1e-4);
          float slope = 1.0 - Nw.y;
          float h = P.y;
          // Multi-scale tri-planar detail (crisp micro-grain up close, tile-free macro tone afar)
          float nearMix = 1.0 - smoothstep(45.0, 260.0, vTyDist);
          vec3 sandMacro = tyTri(uTexSand, P, bw, 0.095);
          vec3 sandMicro = tyTri(uTexSand, P, bw, 0.36);
          vec3 sandT = mix(sandMacro, sandMacro * (0.72 + 0.56 * sandMicro), nearMix * 0.72);
          vec3 basaltMacro = tyTri(uTexBasalt, P, bw, 0.042);
          vec3 basaltMicro = tyTri(uTexBasalt, P, bw, 0.185);
          vec3 basaltT = mix(basaltMacro, basaltMacro * (0.68 + 0.64 * basaltMicro), nearMix * 0.76);
          vec3 stoneMacro = tyTri(uTexStone, P, bw, 0.072);
          vec3 stoneMicro = tyTri(uTexStone, P, bw, 0.28);
          vec3 stoneT = mix(stoneMacro, stoneMacro * (0.72 + 0.56 * stoneMicro), nearMix * 0.72);
          vec3 snowT = tyTri(uTexSnow, P, bw, 0.06);

          float gN = tyNoise2(P.xz * 0.85) * 0.45 + tyNoise2(P.xz * 3.4) * 0.33 + tyNoise2(P.xz * 12.5) * 0.22;
          float microG = tyNoise2(P.xz * 24.0 + 5.2);
          float clover = smoothstep(0.60, 0.82, tyNoise2(P.xz * 0.34 + 13.0));
          float meadowTone = tyNoise2(P.xz * 0.07 - 4.1);
          vec3 biome = diffuseColor.rgb;
          float stoneL = dot(stoneT, vec3(0.3333));
          vec3 grass = biome
            * (0.70 + 0.52 * gN + 0.10 * (microG - 0.5) * nearMix)
            * mix(vec3(0.96, 1.02, 0.90), vec3(0.80, 1.12, 0.74), clover)
            * mix(vec3(0.92, 0.96, 0.88), vec3(1.06, 1.02, 0.90), meadowTone)
            * (0.80 + 0.40 * stoneL);

          // Glossy wet shoreline sand & subtle animated wave-wash band (y = 0..2.2m)
          float swashWave = sin(uTime * 1.45 + tyNoise2(P.xz * 0.085) * 5.2) * 0.22;
          tySwash = 1.0 - smoothstep(-0.15, 0.82 + swashWave, h);
          tyWet = 1.0 - smoothstep(0.10, 2.25 + swashWave * 0.45, h);
          vec3 sand = sandT * vec3(0.96, 0.90, 0.79) * mix(1.0, 0.42, tyWet) * mix(1.0, 0.78, tySwash);

          // Organic shoreline pebble & gravel scatter feel near beaches and riverbanks
          float pebField = tyNoise2(P.xz * 4.9 + 1.7) * 0.58 + tyNoise2(P.xz * 14.2 - 3.3) * 0.42;
          float pebDots = smoothstep(0.55, 0.80, pebField);
          float pebZone = (1.0 - smoothstep(2.4, 5.2, h)) * smoothstep(-1.4, 0.35, h);
          tyPebble = pebDots * pebZone;
          vec3 pebbleCol = mix(vec3(0.46, 0.44, 0.41), vec3(0.64, 0.58, 0.49), tyNoise2(P.xz * 2.1 + 9.4)) * mix(1.0, 0.55, tyWet);
          sand = mix(sand, pebbleCol * (0.78 + 0.45 * stoneL), tyPebble * 0.55);

          float strata = 0.5 + 0.5 * sin(h * 1.25 + tyNoise2(P.xz * 0.04) * 6.5);
          float crevice = smoothstep(0.32, 0.74, tyNoise2(P.xz * 0.45 + vec2(h * 0.18, -h * 0.14)));
          vec3 cliff = basaltT * vec3(0.65, 0.63, 0.66) * (0.64 + 0.44 * strata) * (0.78 + 0.34 * crevice);
          vec3 moss = stoneT * vec3(0.45, 0.62, 0.35) * (0.82 + 0.36 * gN);
          float wSand = 1.0 - smoothstep(2.1, 4.9, h + gN * 1.5);
          float wCliff = smoothstep(0.26, 0.46, slope + (gN - 0.5) * 0.08);
          float wMoss = smoothstep(0.13, 0.27, slope) * (1.0 - wCliff) * smoothstep(22.0, 54.0, h);
          tySnowW = smoothstep(108.0, 132.0, h + gN * 8.0) * (1.0 - wCliff * 0.6);

          vec3 col = grass;
          col = mix(col, moss, wMoss);
          col = mix(col, sand, wSand * (1.0 - wCliff));
          col = mix(col, cliff * mix(vec3(1.0), biome * 2.2, 0.18), wCliff);
          col = mix(col, snowT, tySnowW);
          float shoreFactor = wSand * (1.0 - wCliff);
          tyWet *= shoreFactor;
          tySwash *= shoreFactor;
          tyPebble *= shoreFactor;
          diffuseColor.rgb = col * mix(0.46, 1.0, vTyAO);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.72, tyPebble * 0.5);
        roughnessFactor = mix(roughnessFactor, 0.24, tyWet);
        roughnessFactor = mix(roughnessFactor, 0.11, tySwash);
        roughnessFactor = mix(roughnessFactor, 0.58, tySnowW);`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{
          // Subtle atmospheric aerial perspective depth across distant Tython mountains & islands
          float tyAerial = smoothstep(240.0, 2950.0, vTyDist) * 0.48 * (1.0 - uSpaceBlend);
          vec3 tyViewD = normalize(vTyWPos - uCam);
          float tySunMie = pow(max(dot(tyViewD, normalize(uSunDir)), 0.0), 5.0) * 0.26;
          vec3 tyHaze = mix(uSkyCol * 0.96, uSunCol * 1.02, tySunMie);
          outgoingLight = mix(outgoingLight, tyHaze, tyAerial);
        }
        #include <opaque_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => 'tython-terrain-triplanar-v2';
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
        vec2 tyWatD = tyWp0.xz - uCam.xz;
        transformed.y -= max(0.0, dot(tyWatD, tyWatD) - 129600.0) * 0.000024;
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
  };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(7600, isMobile ? 32 : 48, isMobile ? 20 : 28),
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
        varying vec3 vDir;
        ${CELESTIAL_GLSL_NOISE}
        void main() {
          vec3 d = normalize(vDir);
          float y = d.y;
          vec3 L = normalize(uSunDir);
          float mu = dot(d, L);
          float hor = pow(1.0 - clamp(y, 0.0, 1.0), 4.0);
          vec3 col = mix(uZenith, uHorizon, hor);
          if (y < 0.0) col = mix(uHorizon, uHorizon * 0.72, clamp(-y * 4.0, 0.0, 1.0));
          // Rayleigh phase shaping + warm Mie forward scattering around the orbiting sun
          float sunUp = smoothstep(-0.18, 0.14, L.y);
          float dusk = exp(-pow((L.y - 0.04) / 0.16, 2.0));
          col *= 0.84 + 0.16 * (0.75 * (1.0 + mu * mu));
          vec3 sunCol = mix(vec3(1.0, 0.88, 0.68), vec3(1.0, 0.42, 0.18), dusk * 0.82);
          float mie = pow(max(mu, 0.0), 6.0) * 0.34 + pow(max(mu, 0.0), 48.0) * 0.6;
          col += sunCol * mie * (1.0 - uStorm * 0.75) * (0.55 + 0.45 * hor) * sunUp * (1.0 - uSpaceBlend * 0.7);
          // Brooding storm banks: western AT-AT cliffs (-X) & northern Monolith peak (-Z)
          vec2 hz = normalize(d.xz + vec2(1e-5));
          float westM = smoothstep(0.35, 0.92, dot(hz, vec2(-1.0, 0.0)));
          float northM = smoothstep(0.6, 0.97, dot(hz, vec2(0.0, -1.0)));
          float storm = clamp(max(westM * 0.72, northM * 0.85) * 0.75 + uStorm + uMono * 0.9, 0.0, 1.0) * (1.0 - uSpaceBlend);
          float cloudA = 0.0;
          vec3 cloudCol = vec3(0.0);
          if (y > 0.0 && uSpaceBlend < 0.95) {
            vec2 uv = d.xz / (y + 0.09) * 0.9;
            vec2 drift = vec2(uTime * 0.006, uTime * 0.0025);
            vec3 q = vec3(uv + drift, uTime * 0.004);
            float base = cFbm3(q * 1.1);
            float detail = cFbm3(q * 3.7 + base * 1.3);
            float cov = mix(0.57, 0.35, storm);
            float dens = smoothstep(cov, cov + 0.22, base * 0.72 + detail * 0.38);
            vec2 sunUv = normalize(L.xz + vec2(1e-5));
            float towardSun = cFbm3(vec3(uv + drift + sunUv * 0.07, uTime * 0.004) * 1.1);
            float shade = smoothstep(-0.02, 0.22, base - towardSun + 0.06);
            vec3 dayLit = mix(vec3(1.0, 0.97, 0.93), vec3(1.0, 0.56, 0.30), dusk * 0.85);
            vec3 litC = mix(dayLit, vec3(0.24, 0.30, 0.42), uNight);
            vec3 darkC = mix(mix(vec3(0.5, 0.57, 0.68), vec3(0.08, 0.11, 0.17), uNight), vec3(0.13, 0.15, 0.2), storm);
            cloudCol = mix(darkC, litC * (1.0 - storm * 0.62), shade);
            cloudCol += sunCol * pow(max(mu, 0.0), 12.0) * (1.0 - dens) * 1.3 * sunUp;
            cloudA = dens * smoothstep(0.0, 0.12, y) * mix(1.0, 0.72, hor) * (1.0 - uSpaceBlend);
          }
          col = mix(col, cloudCol, cloudA);
          col = mix(col, col * vec3(0.42, 0.46, 0.56), storm * 0.62 * (1.0 - cloudA * 0.3));
          // Seamless ascent to deep cobalt -> outer space black + crisp procedural starfield
          vec3 spaceBg = vec3(0.004, 0.007, 0.016);
          col = mix(col, spaceBg, smoothstep(0.08, 0.92, uSpaceBlend));
          float starVis = clamp(max(uSpaceBlend * 1.15, uNight * smoothstep(0.04, 0.35, y) * (1.0 - cloudA * 0.88) * (1.0 - storm)), 0.0, 1.0);
          if (starVis > 0.01) {
            vec3 sCell = floor(d * 240.0);
            vec3 sRnd = cHash33(sCell);
            float starOn = step(0.986, sRnd.x);
            vec3 sCtr = normalize(sCell + 0.2 + sRnd * 0.6);
            float starSharp = smoothstep(0.0026, 0.0005, length(d - sCtr));
            float tw = 0.78 + 0.22 * sin(uTime * 2.2 + sRnd.y * 40.0);
            vec3 sTint = mix(vec3(0.76, 0.88, 1.0), vec3(1.0, 0.90, 0.74), sRnd.z);
            col += sTint * starOn * starSharp * tw * starVis * 1.6;
          }
          // Sun disc (crisp in space, filtered through clouds in atmosphere)
          col += mix(sunCol, vec3(1.0, 0.98, 0.92), uSpaceBlend) * pow(max(mu, 0.0), 1400.0) * 6.0 * (1.0 - cloudA) * (1.0 - uStorm * (1.0 - uSpaceBlend)) * max(sunUp, uSpaceBlend);
          // Warm golden sun shafts radiating through cloud gaps
          vec3 upv = abs(L.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
          vec3 t1 = normalize(cross(upv, L));
          vec3 t2 = cross(L, t1);
          float ang = atan(dot(d, t2), dot(d, t1));
          float shafts = 0.5 + 0.5 * sin(ang * 21.0 + cNoise3(vec3(ang * 3.0, uTime * 0.05, 0.0)) * 6.0);
          shafts = shafts * shafts * shafts;
          col += sunCol * shafts * pow(max(mu, 0.0), 3.0) * 0.22 * (1.0 - uStorm) * (0.35 + 0.65 * cloudA) * sunUp * (1.0 - uSpaceBlend);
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

  // Tidally locked Ashla direction matches physical orbital Ashla moon at (480, 2650, -620); Bogan opposite in western sky
  const ashlaDir = new THREE.Vector3(480, 2650, -620).normalize();
  const boganDir = new THREE.Vector3(-0.62, 0.44, 0.65).normalize();
  const skyTint = new THREE.Color(0x6e9bc2);
  const ashla = createMoon({ kind: 'ashla', radius: 340, lightDir: TYTHON_SUN_DIR, skyTint, skyBlend: 0.48, segments: isMobile ? 40 : 64, seed: 2.3 });
  const bogan = createMoon({
    kind: 'bogan',
    radius: 230,
    lightDir: crescentLightDir(boganDir, TYTHON_SUN_DIR, 0.25),
    skyTint,
    skyBlend: 0.36,
    segments: isMobile ? 36 : 56,
    seed: 5.7,
  });
  ashla.mesh.position.copy(ashlaDir).multiplyScalar(6200);
  bogan.mesh.position.copy(boganDir).multiplyScalar(6200);
  const ashlaGlow = createGlowSprite(0xa8ecff, 1800, 0.28);
  ashlaGlow.position.copy(ashla.mesh.position);
  const boganGlow = createGlowSprite(0xff6a28, 860, 0.16);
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
    setAtmosphere(zenith, horizon, storm, mono, flash, flashCol, sunDir, spaceBlend = 0, nightAmt = 0) {
      uniforms.uZenith.value.copy(zenith);
      uniforms.uHorizon.value.copy(horizon);
      uniforms.uStorm.value = storm;
      uniforms.uMono.value = mono;
      uniforms.uFlash.value = flash;
      uniforms.uFlashCol.value.copy(flashCol);
      uniforms.uSpaceBlend.value = spaceBlend;
      uniforms.uNight.value = nightAmt;
      if (sunDir) {
        uniforms.uSunDir.value.copy(sunDir).normalize();
        ashla.uniforms.uLightDir.value.copy(uniforms.uSunDir.value);
        bogan.uniforms.uLightDir.value.copy(uniforms.uSunDir.value);
      }
      ashla.uniforms.uSkyTint.value.copy(horizon);
      bogan.uniforms.uSkyTint.value.copy(horizon);
      ashla.uniforms.uSkyBlend.value = THREE.MathUtils.lerp(0.48 * (1 - nightAmt * 0.85), 0.0, spaceBlend);
      bogan.uniforms.uSkyBlend.value = THREE.MathUtils.lerp(0.36 * (1 - nightAmt * 0.85), 0.0, spaceBlend);
      // Fade sky-dome Ashla billboard out as physical landable Ashla moon becomes close & visible in space!
      const skyAshlaVis = 1 - THREE.MathUtils.smoothstep(spaceBlend, 0.12, 0.45);
      ashla.uniforms.uVisibility.value = skyAshlaVis;
      ashlaGlow.material.opacity = 0.28 * skyAshlaVis;
      ashla.mesh.visible = skyAshlaVis > 0.01;
      ashlaGlow.visible = skyAshlaVis > 0.01;
    },
    update(time) {
      uniforms.uTime.value = time;
      ashla.uniforms.uTime.value = time;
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
}

function createWrappedFoliage(shared: TythonSharedUniforms, o: FoliageOptions, cacheKey: string): THREE.InstancedMesh {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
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
        vec4 mvPosition = modelViewMatrix * vec4(tyW.x + tyRel.x, tyS.r - 0.1 + tyRel.y, tyW.y + tyRel.z, 1.0);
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
    dummy.rotation.set((o.rnd() - 0.5) * 0.2, o.rnd() * Math.PI * 2, (o.rnd() - 0.5) * 0.2);
    const s = o.scaleMin + o.rnd() * (o.scaleMax - o.scaleMin);
    dummy.scale.set(s, s * (0.8 + o.rnd() * 0.45), s);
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

function finishGeo(positions: number[], colors: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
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
    for (const [v, c] of [[al, ca], [ar, ca], [br, cb], [al, ca], [br, cb], [bl, cb]] as [THREE.Vector3, THREE.Color][]) {
      pos.push(v.x, v.y, v.z);
      colArr.push(c.r, c.g, c.b);
    }
  }
}

function buildGrassTuftGeometry(rnd: () => number): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const blades = 6;
  for (let b = 0; b < blades; b++) {
    const ang = (b / blades) * Math.PI * 2 + rnd() * 0.6;
    const lean = 0.08 + rnd() * 0.22;
    const hgt = 0.42 + rnd() * 0.38;
    const dir = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const base = dir.clone().multiplyScalar(0.04 + rnd() * 0.06);
    const pts = [0, 0.5, 1].map((t) => base.clone().addScaledVector(dir, lean * t * t).setY(hgt * t));
    const c0 = new THREE.Color(0.07 + rnd() * 0.03, 0.17 + rnd() * 0.05, 0.05);
    const c1 = new THREE.Color(0.38 + rnd() * 0.14, 0.56 + rnd() * 0.1, 0.18 + rnd() * 0.06);
    pushQuadStrip(pos, col, pts, [0.07, 0.05, 0.008], side, c0, c1);
  }
  return finishGeo(pos, col);
}

function buildFernGeometry(rnd: () => number): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const fronds = 7;
  for (let f = 0; f < fronds; f++) {
    const ang = (f / fronds) * Math.PI * 2 + rnd() * 0.4;
    const len = 0.75 + rnd() * 0.45;
    const dir = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const pts: THREE.Vector3[] = [];
    const widths: number[] = [];
    for (let s = 0; s <= 5; s++) {
      const t = s / 5;
      // arched frond: rises then droops
      pts.push(dir.clone().multiplyScalar(len * t).setY(Math.sin(t * Math.PI * 0.8) * len * 0.55));
      widths.push(Math.sin(t * Math.PI) * 0.26 + 0.02);
    }
    pushQuadStrip(pos, col, pts, widths, side, new THREE.Color(0.05, 0.16, 0.06), new THREE.Color(0.2, 0.42, 0.14));
  }
  return finishGeo(pos, col);
}

function buildFlowerGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const stemSide = new THREE.Vector3(1, 0, 0);
  pushQuadStrip(pos, col, [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.32, 0)], [0.015, 0.012], stemSide, new THREE.Color(0.08, 0.2, 0.06), new THREE.Color(0.18, 0.36, 0.1));
  // petal cross (white vertex color, tinted per instance)
  const w = new THREE.Color(1, 1, 1);
  for (let k = 0; k < 2; k++) {
    const a = k * Math.PI * 0.5;
    const side = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    pushQuadStrip(pos, col, [new THREE.Vector3(0, 0.28, 0), new THREE.Vector3(0, 0.4, 0)], [0.13, 0.13], side, w, w);
  }
  return finishGeo(pos, col);
}

export interface TythonFoliage {
  grass: THREE.InstancedMesh;
  ferns: THREE.InstancedMesh;
  flowers: THREE.InstancedMesh;
}

export function createTythonFoliage(shared: TythonSharedUniforms, isMobile: boolean, rnd: () => number): TythonFoliage {
  const grass = createWrappedFoliage(
    shared,
    {
      geometry: buildGrassTuftGeometry(rnd),
      count: isMobile ? 2600 : 9000,
      tile: isMobile ? 90 : 120,
      fadeStart: isMobile ? 26 : 42,
      fadeEnd: isMobile ? 40 : 60,
      minH: 3.2,
      maxH: 96,
      minNy: 0.84,
      sway: 0.55,
      scaleMin: 0.8,
      scaleMax: 1.5,
      rnd,
    },
    'tython-grass-v1',
  );
  const ferns = createWrappedFoliage(
    shared,
    {
      geometry: buildFernGeometry(rnd),
      count: isMobile ? 420 : 1500,
      tile: isMobile ? 120 : 160,
      fadeStart: isMobile ? 34 : 58,
      fadeEnd: isMobile ? 50 : 82,
      minH: 2.8,
      maxH: 72,
      minNy: 0.76,
      sway: 0.22,
      scaleMin: 0.8,
      scaleMax: 1.7,
      rnd,
    },
    'tython-fern-v1',
  );
  const flowerCols = [
    new THREE.Color(1.0, 0.97, 0.9),
    new THREE.Color(1.0, 0.86, 0.25),
    new THREE.Color(0.7, 0.48, 1.0),
    new THREE.Color(1.0, 0.5, 0.42),
    new THREE.Color(0.55, 0.78, 1.0),
  ];
  const flowers = createWrappedFoliage(
    shared,
    {
      geometry: buildFlowerGeometry(),
      count: isMobile ? 700 : 2400,
      tile: isMobile ? 80 : 110,
      fadeStart: isMobile ? 22 : 36,
      fadeEnd: isMobile ? 34 : 52,
      minH: 4.0,
      maxH: 70,
      minNy: 0.88,
      sway: 0.7,
      scaleMin: 0.8,
      scaleMax: 1.35,
      rnd,
      colors: flowerCols,
    },
    'tython-flower-v1',
  );
  return { grass, ferns, flowers };
}

// ---------------------------------------------------------------------------------------------
// Organic trees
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

function makeBarkTexture(rnd: () => number): THREE.Texture {
  return canvasTexture((ctx, w, h) => {
    ctx.fillStyle = '#4a3a2c';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 220; i++) {
      const x = rnd() * w;
      const shade = 40 + Math.floor(rnd() * 50);
      ctx.strokeStyle = `rgba(${shade + 18},${shade + 6},${shade - 8},${0.25 + rnd() * 0.45})`;
      ctx.lineWidth = 1 + rnd() * 3;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      let cx = x;
      for (let y = 0; y <= h; y += 16) {
        cx += (rnd() - 0.5) * 6;
        ctx.lineTo(cx, y);
      }
      ctx.stroke();
    }
    for (let i = 0; i < 60; i++) {
      ctx.fillStyle = `rgba(70,96,52,${0.08 + rnd() * 0.14})`;
      ctx.fillRect(rnd() * w, rnd() * h, 6 + rnd() * 18, 4 + rnd() * 10);
    }
  });
}

function makeLeafTexture(rnd: () => number): THREE.Texture {
  return canvasTexture((ctx, w, h) => {
    ctx.fillStyle = '#3c6a34';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      const g = 70 + Math.floor(rnd() * 90);
      ctx.fillStyle = `rgba(${Math.floor(g * 0.45)},${g},${Math.floor(g * 0.35)},${0.35 + rnd() * 0.5})`;
      const x = rnd() * w;
      const y = rnd() * h;
      const r = 2 + rnd() * 6;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * 0.55, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 160; i++) {
      ctx.fillStyle = `rgba(10,30,12,${0.2 + rnd() * 0.3})`;
      ctx.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 5, 2 + rnd() * 5);
    }
  });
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

function buildBroadleafTree(rnd: () => number): { bark: THREE.BufferGeometry; leaves: THREE.BufferGeometry } {
  const barkCol = new THREE.Color(0.8, 0.76, 0.72);
  const barkParts: THREE.BufferGeometry[] = [];
  const leafParts: THREE.BufferGeometry[] = [];
  const trunkTop = new THREE.Vector3(0.25, 4.6, 0.1);
  barkParts.push(branch(new THREE.Vector3(0, -0.3, 0), trunkTop.clone().add(new THREE.Vector3(0, 0.3, 0)), trunkTop.length() + 0.3, 0.42, 0.26));
  const leafLo = new THREE.Color(0.12, 0.26, 0.1);
  const leafHi = new THREE.Color(0.42, 0.62, 0.26);
  const nb = 4;
  for (let b = 0; b < nb; b++) {
    const az = (b / nb) * Math.PI * 2 + rnd() * 0.7;
    const startY = 2.9 + rnd() * 1.5;
    const start = new THREE.Vector3(trunkTop.x * (startY / 4.6), startY, trunkTop.z * (startY / 4.6));
    const tilt = 0.75 + rnd() * 0.45;
    const dir = new THREE.Vector3(Math.cos(az) * Math.sin(tilt), Math.cos(tilt), Math.sin(az) * Math.sin(tilt));
    const len = 2.6 + rnd() * 1.6;
    barkParts.push(branch(start, dir, len, 0.17, 0.07));
    const tip = start.clone().addScaledVector(dir, len);
    // twig fork
    const dir2 = dir.clone().add(new THREE.Vector3((rnd() - 0.5) * 0.8, 0.5, (rnd() - 0.5) * 0.8)).normalize();
    const mid = start.clone().addScaledVector(dir, len * 0.6);
    barkParts.push(branch(mid, dir2, len * 0.55, 0.08, 0.035));
    for (const c of [tip, mid.clone().addScaledVector(dir2, len * 0.55)]) {
      const r = 1.5 + rnd() * 0.9;
      const blob = jitterBlob(new THREE.IcosahedronGeometry(r, 1), rnd, 0.32);
      blob.scale(1, 0.72, 1);
      blob.translate(c.x, c.y + 0.3, c.z);
      leafParts.push(prepGeo(blob, leafLo, leafHi));
    }
  }
  const crown = jitterBlob(new THREE.IcosahedronGeometry(2.4, 1), rnd, 0.3);
  crown.scale(1.1, 0.78, 1.1);
  crown.translate(trunkTop.x, trunkTop.y + 1.6, trunkTop.z);
  leafParts.push(prepGeo(crown, leafLo, leafHi));
  return {
    bark: mergeGeometries(barkParts.map((g) => prepGeo(g, barkCol)))!,
    leaves: mergeGeometries(leafParts)!,
  };
}

function buildConiferTree(rnd: () => number): { bark: THREE.BufferGeometry; leaves: THREE.BufferGeometry } {
  const barkCol = new THREE.Color(0.7, 0.64, 0.6);
  const trunk = branch(new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(0, 1, 0), 12.2, 0.36, 0.1);
  const tiers: THREE.BufferGeometry[] = [];
  const lo = new THREE.Color(0.06, 0.18, 0.09);
  const hi = new THREE.Color(0.22, 0.4, 0.2);
  const n = 5;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const r = 3.3 - t * 2.3 + rnd() * 0.25;
    const hgt = 3.6 - t * 1.2;
    const cone = new THREE.ConeGeometry(r, hgt, 10, 2, true);
    // droop the skirt edge for a layered, weighted bough silhouette
    const p = cone.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const y = p.getY(k);
      if (y < -hgt * 0.45) {
        const a = Math.atan2(p.getZ(k), p.getX(k));
        p.setY(k, y - 0.25 - Math.sin(a * 5 + i) * 0.18);
      }
    }
    cone.computeVertexNormals();
    cone.rotateY(rnd() * Math.PI);
    cone.translate(0, 3.2 + t * 7.4, 0);
    tiers.push(prepGeo(cone, lo, hi));
  }
  return { bark: prepGeo(trunk, barkCol), leaves: mergeGeometries(tiers)! };
}

function applyCanopySway(mat: THREE.MeshStandardMaterial, shared: TythonSharedUniforms, strength: number, key: string): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 tyO = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
          vec3 tyO = vec3(0.0);
        #endif
        float tyH = max(transformed.y - 2.0, 0.0) / 10.0;
        float tyB = sin(uTime * 1.25 + tyO.x * 0.05 + tyO.z * 0.07) * 0.7 + sin(uTime * 2.9 + tyO.x * 0.11 + transformed.y * 0.6) * 0.3;
        transformed.x += tyB * ${strength.toFixed(3)} * tyH * tyH * 10.0;
        transformed.z += tyB * ${(strength * 0.55).toFixed(3)} * tyH * tyH * 10.0;`,
      );
  };
  mat.customProgramCacheKey = () => key;
  protectCustomShaderMaterial(mat);
}

/** Replace cone/sphere forests with instanced multi-branch broadleaf + tiered conifer trees (2 draw calls each). */
export function buildTythonTrees(
  transforms: THREE.Matrix4[],
  heights: number[],
  shared: TythonSharedUniforms,
  isMobile: boolean,
  rnd: () => number,
): THREE.Object3D[] {
  const barkTex = makeBarkTexture(rnd);
  barkTex.repeat.set(2, 3);
  const leafTex = makeLeafTexture(rnd);
  leafTex.repeat.set(3, 3);
  const barkMat = new THREE.MeshStandardMaterial({ map: barkTex, vertexColors: true, roughness: 0.94, metalness: 0.0 });
  protectCustomShaderMaterial(barkMat);
  const leafMat = new THREE.MeshStandardMaterial({ map: leafTex, vertexColors: true, roughness: 0.82, metalness: 0.0 });
  applyCanopySway(leafMat, shared, 0.05, 'tython-canopy-sway-v1');
  const coniferLeafMat = new THREE.MeshStandardMaterial({ map: leafTex, vertexColors: true, roughness: 0.86, metalness: 0.0, side: THREE.DoubleSide });
  applyCanopySway(coniferLeafMat, shared, 0.03, 'tython-conifer-sway-v1');

  const broad = buildBroadleafTree(rnd);
  const conif = buildConiferTree(rnd);
  const broadIdx: number[] = [];
  const conifIdx: number[] = [];
  for (let i = 0; i < transforms.length; i++) {
    if (heights[i] > 44 || (heights[i] > 30 && rnd() < 0.4)) conifIdx.push(i);
    else broadIdx.push(i);
  }
  const out: THREE.Object3D[] = [];
  const make = (geo: THREE.BufferGeometry, mat: THREE.Material, idx: number[], shadow: boolean) => {
    if (idx.length === 0) return;
    const m = new THREE.InstancedMesh(geo, mat, idx.length);
    for (let k = 0; k < idx.length; k++) m.setMatrixAt(k, transforms[idx[k]]);
    m.instanceMatrix.needsUpdate = true;
    m.castShadow = shadow && !isMobile;
    m.receiveShadow = true;
    m.computeBoundingSphere();
    out.push(m);
  };
  make(broad.bark, barkMat, broadIdx, false);
  make(broad.leaves, leafMat, broadIdx, true);
  make(conif.bark, barkMat, conifIdx, false);
  make(conif.leaves, coniferLeafMat, conifIdx, true);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Basalt sea stacks & storm-coast cliffs
// ---------------------------------------------------------------------------------------------

function makeBasaltRockMaterial(): THREE.MeshStandardMaterial {
  const uBasalt = getTerrainPhotoUniform('sullust_basalt');
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.93, metalness: 0.02 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTexBasalt = uBasalt;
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
        uniform sampler2D uTexBasalt;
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
          vec3 t = texture2D(uTexBasalt, vRkW.zy * 0.06).rgb * bw.x + texture2D(uTexBasalt, vRkW.xz * 0.06).rgb * bw.y + texture2D(uTexBasalt, vRkW.xy * 0.06).rgb * bw.z;
          float strata = 0.5 + 0.5 * sin(vRkW.y * 1.6 + tyNoise2(vRkW.xz * 0.08) * 4.0);
          float wetBand = 1.0 - smoothstep(0.0, 3.5, vRkW.y);
          float guano = smoothstep(0.8, 0.95, Nw.y) * smoothstep(8.0, 20.0, vRkW.y) * 0.5;
          vec3 c = t * vec3(0.6, 0.6, 0.64) * (0.66 + 0.5 * strata);
          c *= mix(1.0, 0.45, wetBand);
          c = mix(c, vec3(0.78, 0.78, 0.72), guano);
          diffuseColor.rgb = c;
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'tython-basalt-stack-v1';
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
        vec2 hd = wp.xz - uCam.xz;
        wp.y -= max(0.0, dot(hd, hd) - 129600.0) * 0.000024;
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
  const uStone = getTerrainPhotoUniform('tatooine_sandstone');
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
        vStW = stW4.xyz;
        vec2 stHd = stW4.xz - uCam.xz;
        transformed.y -= max(0.0, dot(stHd, stHd) - 129600.0) * 0.000024;`,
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
          transformed.z += rGust * 0.08 * rH * rH;
          vec2 rHd = rO.xz - uCam.xz;
          transformed.y -= max(0.0, dot(rHd, rHd) - 129600.0) * 0.000024;`,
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
