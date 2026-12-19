import * as THREE from 'three';
import { assetUrl } from '../core/assetUrl';
import { cloneOgModel, hasOgModel, loadOgModel } from '../entities/openGalaxyModels';

/**
 * Shared procedural celestial bodies (zero dynamic lights, pure ShaderMaterial):
 * - createTythonPlanet(): photoreal multi-layer planet (continents/biomes, Beer-Lambert ocean with
 *   sun glint, animated cloud shell with projected cloud shadows, Rayleigh Fresnel rim + orbital haze)
 * - createMoon(): cratered moon with custom crescent lighting, daytime sky blending and per-kind
 *   looks (ice crescent, rocky, icy, Ashla light-side glow, Bogan obsidian magma fissures)
 */

export const CELESTIAL_GLSL_NOISE = /* glsl */ `
  float cHash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  vec3 cHash33(vec3 p) {
    p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));
    return fract(sin(p) * 43758.5453123);
  }
  float cNoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = cHash31(i);
    float n100 = cHash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = cHash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = cHash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = cHash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = cHash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = cHash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = cHash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
      mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
      u.z);
  }
  float cFbm3(vec3 p) {
    float a = 0.5;
    float s = 0.0;
    for (int i = 0; i < 5; i++) {
      s += a * cNoise3(p);
      p = p * 2.03 + vec3(1.7, -2.3, 0.9);
      a *= 0.5;
    }
    return s;
  }
  float cRidged3(vec3 p) {
    float a = 0.5;
    float s = 0.0;
    for (int i = 0; i < 4; i++) {
      float n = 1.0 - abs(cNoise3(p) * 2.0 - 1.0);
      s += a * n * n;
      p = p * 2.11 + vec3(-0.6, 1.3, 2.1);
      a *= 0.5;
    }
    return s;
  }
  // Footprint-clamped Mikkelsen bump-mapping (zero sub-pixel aliasing / shimmer at orbital distances)
  vec3 cPerturbNormal(vec3 surfPos, vec3 surfNorm, float height, float scale) {
    vec3 sigS = dFdx(surfPos);
    vec3 sigT = dFdy(surfPos);
    vec3 r1 = cross(sigT, surfNorm);
    vec3 r2 = cross(surfNorm, sigS);
    float det = dot(sigS, r1);
    if (abs(det) < 1e-12 || scale <= 1e-5) return surfNorm;
    float dBs = clamp(dFdx(height), -0.18, 0.18);
    float dBt = clamp(dFdy(height), -0.18, 0.18);
    vec3 grad = sign(det) * (dBs * r1 + dBt * r2);
    return normalize(abs(det) * surfNorm - scale * grad);
  }
`;

const SPHERE_VERT = /* glsl */ `
  varying vec3 vObj;
  varying vec3 vWN;
  varying vec3 vWP;
  void main() {
    vObj = normalize(position);
    vWN = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWP = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

let _glowTexCache: THREE.Texture | null = null;
function softGlowTexture(): THREE.Texture {
  if (_glowTexCache) return _glowTexCache;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }
  _glowTexCache = new THREE.CanvasTexture(c);
  return _glowTexCache;
}

/** Additive soft halo sprite (sized in world units). */
export function createGlowSprite(color: number, size: number, opacity: number): THREE.Sprite {
  const spr = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: softGlowTexture(),
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  spr.scale.set(size, size, 1);
  return spr;
}

// ---------------------------------------------------------------------------------------------
// Moons
// ---------------------------------------------------------------------------------------------

export type MoonKind = 'ice_crescent' | 'rock' | 'icy' | 'ashla' | 'bogan';

const MOON_KIND_ID: Record<MoonKind, number> = { ice_crescent: 0, rock: 1, icy: 2, ashla: 3, bogan: 4 };

export interface MoonOptions {
  kind: MoonKind;
  radius: number;
  /** World-space direction TOWARD the light (sun). Can be artistically overridden for crescents. */
  lightDir: THREE.Vector3;
  /** Daytime sky color the dark limb dissolves into (atmospheric blending). */
  skyTint?: THREE.Color;
  /** 0 = space (opaque), 1 = full daytime atmospheric wash. */
  skyBlend?: number;
  segments?: number;
  seed?: number;
  /** Skip expensive 27-tap crater loop & derivative bump mapping on mobile GPUs. */
  lite?: boolean;
}

export interface MoonHandle {
  mesh: THREE.Mesh;
  uniforms: {
    uLightDir: { value: THREE.Vector3 };
    uTime: { value: number };
    uSkyTint: { value: THREE.Color };
    uSkyBlend: { value: number };
    uSeed: { value: number };
    uKind: { value: number };
    uVisibility: { value: number };
  };
}

export function createMoon(opts: MoonOptions): MoonHandle {
  const seg = opts.segments ?? 48;
  const uniforms = {
    uLightDir: { value: opts.lightDir.clone().normalize() },
    uTime: { value: 0 },
    uSkyTint: { value: (opts.skyTint ?? new THREE.Color(0x8fb8e0)).clone() },
    uSkyBlend: { value: opts.skyBlend ?? 0 },
    uSeed: { value: opts.seed ?? 1.0 },
    uKind: { value: MOON_KIND_ID[opts.kind] },
    uVisibility: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: SPHERE_VERT,
    fragmentShader: opts.lite
      ? /* glsl */ `
      uniform vec3 uLightDir;
      uniform float uTime;
      uniform vec3 uSkyTint;
      uniform float uSkyBlend;
      uniform float uSeed;
      uniform float uKind;
      uniform float uVisibility;
      varying vec3 vObj;
      varying vec3 vWN;
      varying vec3 vWP;
      ${CELESTIAL_GLSL_NOISE}

      void main() {
        vec3 N = normalize(vWN);
        vec3 V = normalize(cameraPosition - vWP);
        vec3 L = normalize(uLightDir);
        vec3 p = vObj + uSeed * 3.1;
        int kind = int(uKind + 0.5);

        float maria = cNoise3(p * 1.7) * 0.65 + cNoise3(p * 3.8) * 0.35;
        float craters = cNoise3(p * 6.5) * 0.6 + cNoise3(p * 14.0) * 0.4;
        float rays = smoothstep(0.66, 0.94, craters) * 0.35;
        float ndl = dot(N, L);
        float term = smoothstep(-0.06, 0.22, ndl);
        float diff = max(ndl, 0.0) * term;
        float ls = diff / max(0.25, diff + max(dot(N, V), 0.0)) * 1.5;
        float lit = clamp(mix(diff, ls, 0.6) * (0.86 + craters * 0.28), 0.0, 1.38);

        vec3 base;
        vec3 emissive = vec3(0.0);
        float emissiveA = 0.0;
        if (kind == 0) {
          base = mix(vec3(0.86, 0.92, 1.0), vec3(0.52, 0.62, 0.76), smoothstep(0.42, 0.62, maria));
          base += rays * vec3(0.18, 0.2, 0.22);
        } else if (kind == 1) {
          base = mix(vec3(0.58, 0.54, 0.5), vec3(0.34, 0.31, 0.3), smoothstep(0.4, 0.66, maria));
          base += rays * vec3(0.12);
        } else if (kind == 2) {
          base = mix(vec3(0.74, 0.84, 0.94), vec3(0.42, 0.5, 0.62), smoothstep(0.45, 0.65, maria));
          base += rays * vec3(0.14, 0.16, 0.2);
        } else if (kind == 3) {
          base = mix(vec3(0.9, 0.95, 1.0), vec3(0.62, 0.78, 0.86), smoothstep(0.44, 0.64, maria));
          base += rays * vec3(0.16, 0.2, 0.22);
          float rim = pow(1.0 - max(dot(N, V), 0.0), 2.4);
          emissive = vec3(0.42, 0.78, 0.95) * (0.16 + rim * 0.75) + vec3(0.25, 0.32, 0.36) * (1.0 - term) * 0.35;
          emissiveA = 0.55 + rim * 0.45;
        } else {
          base = mix(vec3(0.11, 0.09, 0.1), vec3(0.2, 0.15, 0.14), smoothstep(0.4, 0.7, maria));
          float fis = 1.0 - abs(cNoise3(p * 5.5 + vec3(0.0, uTime * 0.02, 0.0)) * 2.0 - 1.0);
          float magma = pow(fis, 12.0) * 1.1;
          emissive = vec3(1.0, 0.42, 0.08) * magma * 1.6;
          float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * smoothstep(-0.25, 0.45, ndl);
          emissive += vec3(1.0, 0.56, 0.22) * rim * 0.9;
          emissiveA = clamp(magma * 1.5 + rim, 0.0, 1.0);
        }

        vec3 col = base * lit * 1.18 + base * 0.025 + emissive;
        float alpha = 1.0;
        if (uSkyBlend > 0.001) {
          col = mix(col, col * 0.7 + uSkyTint * 0.45, uSkyBlend * 0.55);
          float presence = clamp(lit * 1.35 + emissiveA, 0.0, 1.0);
          alpha = mix(1.0, presence * 0.94 + 0.04, uSkyBlend);
        }
        gl_FragColor = vec4(col, alpha * uVisibility);
        #include <colorspace_fragment>
      }
    `
      : /* glsl */ `
      uniform vec3 uLightDir;
      uniform float uTime;
      uniform vec3 uSkyTint;
      uniform float uSkyBlend;
      uniform float uSeed;
      uniform float uKind;
      uniform float uVisibility;
      varying vec3 vObj;
      varying vec3 vWN;
      varying vec3 vWP;
      ${CELESTIAL_GLSL_NOISE}

      // Layered impact craters: bowl + raised rim + bright ray ejecta
      float craterLayer(vec3 p, float scale, out float rays) {
        vec3 q = p * scale;
        vec3 i = floor(q);
        vec3 f = fract(q);
        float h = 0.0;
        rays = 0.0;
        for (int x = -1; x <= 1; x++)
        for (int y = -1; y <= 1; y++)
        for (int z = -1; z <= 1; z++) {
          vec3 o = vec3(float(x), float(y), float(z));
          vec3 rnd = cHash33(i + o + uSeed * 7.13);
          if (rnd.z < 0.45) continue;
          vec3 c = o + rnd * 0.8 + 0.1;
          float r = 0.22 + rnd.x * 0.3;
          float d = length(f - c) / r;
          float bowl = 1.0 - smoothstep(0.0, 0.92, d);
          float rim = smoothstep(0.72, 0.98, d) * (1.0 - smoothstep(0.98, 1.35, d));
          h += -bowl * bowl * 0.9 + rim * 0.55;
          rays += (1.0 - smoothstep(1.0, 2.6, d)) * step(0.82, rnd.y) * 0.35;
        }
        return h;
      }

      void main() {
        vec3 N = normalize(vWN);
        vec3 V = normalize(cameraPosition - vWP);
        vec3 L = normalize(uLightDir);
        vec3 p = vObj + uSeed * 3.1;
        int kind = int(uKind + 0.5);

        float r1, r2;
        float maria = cFbm3(p * 1.7);
        float h = cFbm3(p * 6.0) * 0.35 + craterLayer(p, 3.2, r1) * 0.6 + craterLayer(p, 8.5, r2) * 0.28;
        float rays = r1 + r2 * 0.5;
        vec3 Nb = cPerturbNormal(vWP, N, h, kind == 4 ? 0.55 : 0.85);

        float ndl = dot(Nb, L);
        float term = smoothstep(-0.06, 0.22, dot(N, L));
        float diff = max(ndl, 0.0) * term;
        // Lommel-Seeliger style flattened lunar falloff (moons look evenly lit to the limb)
        float ls = diff / max(0.25, diff + max(dot(N, V), 0.0)) * 1.6;
        float lit = clamp(mix(diff, ls, 0.6), 0.0, 1.4);

        vec3 base;
        vec3 emissive = vec3(0.0);
        float emissiveA = 0.0;
        if (kind == 0) {
          // Large Hoth crescent ice moon: pale glacial blue-white with grey-blue frozen maria
          base = mix(vec3(0.86, 0.92, 1.0), vec3(0.52, 0.62, 0.76), smoothstep(0.42, 0.62, maria));
          base += rays * vec3(0.18, 0.2, 0.22);
          vec3 Hh = normalize(L + V);
          base += vec3(0.6, 0.75, 0.9) * pow(max(dot(Nb, Hh), 0.0), 48.0) * 0.35;
        } else if (kind == 1) {
          base = mix(vec3(0.58, 0.54, 0.5), vec3(0.34, 0.31, 0.3), smoothstep(0.4, 0.66, maria));
          base += rays * vec3(0.12);
        } else if (kind == 2) {
          base = mix(vec3(0.74, 0.84, 0.94), vec3(0.42, 0.5, 0.62), smoothstep(0.45, 0.65, maria));
          base += rays * vec3(0.14, 0.16, 0.2);
        } else if (kind == 3) {
          // Ashla: luminous pale-silver / soft cyan Light Side moon with celestial inner glow
          base = mix(vec3(0.9, 0.95, 1.0), vec3(0.62, 0.78, 0.86), smoothstep(0.44, 0.64, maria));
          base += rays * vec3(0.16, 0.2, 0.22);
          float rim = pow(1.0 - max(dot(N, V), 0.0), 2.4);
          emissive = vec3(0.42, 0.78, 0.95) * (0.16 + rim * 0.75) + vec3(0.25, 0.32, 0.36) * (1.0 - term) * 0.35;
          emissiveA = 0.55 + rim * 0.45;
        } else {
          // Bogan: brooding obsidian volcanic Dark Side moon with glowing amber magma fissures
          base = mix(vec3(0.11, 0.09, 0.1), vec3(0.2, 0.15, 0.14), smoothstep(0.4, 0.7, maria));
          float fis = 1.0 - abs(cNoise3(p * 5.5 + vec3(0.0, uTime * 0.02, 0.0)) * 2.0 - 1.0);
          float fis2 = 1.0 - abs(cNoise3(p * 13.0 - 2.7) * 2.0 - 1.0);
          float magma = pow(fis, 14.0) * 0.9 + pow(fis2, 22.0) * 0.6;
          float pulse = 0.82 + 0.18 * sin(uTime * 1.3 + maria * 9.0);
          emissive = vec3(1.0, 0.42, 0.08) * magma * pulse * 1.8;
          // Dramatic crescent rim lighting on the sun limb
          float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * smoothstep(-0.25, 0.45, dot(N, L));
          emissive += vec3(1.0, 0.56, 0.22) * rim * 0.9;
          emissiveA = clamp(magma * 1.6 + rim, 0.0, 1.0);
        }

        vec3 col = base * lit * 1.18 + base * 0.025 + emissive;

        // Daytime atmospheric blending: lit face washes pale toward sky; dark limb dissolves into sky
        float alpha = 1.0;
        if (uSkyBlend > 0.001) {
          col = mix(col, col * 0.7 + uSkyTint * 0.45, uSkyBlend * 0.55);
          float presence = clamp(lit * 1.35 + emissiveA, 0.0, 1.0);
          alpha = mix(1.0, presence * 0.94 + 0.04, uSkyBlend);
        }
        gl_FragColor = vec4(col, alpha * uVisibility);
        #include <colorspace_fragment>
      }
    `,
    transparent: (opts.skyBlend ?? 0) > 0.001,
    depthWrite: (opts.skyBlend ?? 0) <= 0.001,
    fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(opts.radius, seg, Math.round(seg * 0.7)), mat);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.noShadow = true;
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

/**
 * Direction toward a light that renders a moon (seen along `viewDir` from the camera) as a crescent
 * of roughly `litFraction` (0..1), lit from the `towardAzimuth` side. Artistic crescent control.
 */
export function crescentLightDir(viewDir: THREE.Vector3, towardSide: THREE.Vector3, litFraction: number): THREE.Vector3 {
  const v = viewDir.clone().normalize(); // camera -> moon
  const side = towardSide.clone().addScaledVector(v, -towardSide.dot(v)).normalize();
  // phase angle between light and viewer (as seen from moon): cos(phase) = 2f - 1
  const cosPhase = THREE.MathUtils.clamp(2 * litFraction - 1, -0.98, 0.98);
  const phase = Math.acos(cosPhase);
  // L = cos(phase) * (-v) + sin(phase) * side  (toward viewer when full, behind moon when new)
  return v.clone().multiplyScalar(-Math.cos(phase)).addScaledVector(side, Math.sin(phase)).normalize();
}

// ---------------------------------------------------------------------------------------------
// Tython planet
// ---------------------------------------------------------------------------------------------

export interface TythonPlanetHandle {
  group: THREE.Group;
  ashla: MoonHandle;
  bogan: MoonHandle;
  setSunDir(sunDir: THREE.Vector3): void;
  setOpacity(opacity: number): void;
  update(time: number): void;
}

export function createTythonPlanet(radius: number, sunDir: THREE.Vector3, isMobile = false): TythonPlanetHandle {
  const group = new THREE.Group();
  group.name = 'TythonPhotorealPlanet';
  const L = sunDir.clone().normalize();
  const seg = isMobile ? 64 : 112;
  const shared = {
    uSunDir: { value: L },
    uTime: { value: 0 },
    uCloudRot: { value: 0 },
    uOpacity: { value: 1.0 },
  };

  const surfaceMat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: SPHERE_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform float uCloudRot;
      uniform float uOpacity;
      varying vec3 vObj;
      varying vec3 vWN;
      varying vec3 vWP;
      ${CELESTIAL_GLSL_NOISE}

      // Delicate scattered wispy white cloud patches (~32% coverage)
      float cloudField(vec3 p) {
        float c = cos(uCloudRot), s = sin(uCloudRot);
        vec3 q = vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
        vec3 w = vec3(cFbm3(q * 2.5 + 3.1), cFbm3(q * 2.5 - 1.7), cFbm3(q * 2.5 + 8.4));
        float f = cFbm3(q * 3.4 + w * 1.45);
        float wisp = cFbm3(q * 8.2 - w * 1.9);
        float band = 0.62 + 0.38 * cos(q.y * 7.5 + w.x * 2.4);
        float combined = f * 0.72 + wisp * 0.28;
        return smoothstep(0.565, 0.76, combined * (0.85 + 0.24 * band));
      }

      void main() {
        vec3 p = vObj;
        vec3 N = normalize(vWN);
        vec3 V = normalize(cameraPosition - vWP);
        vec3 L = normalize(uSunDir);

        // Screen-space footprint anti-aliasing so Tython stays velvety smooth from orbit (zero shimmer)
        float pxFoot = length(fwidth(p));
        float hiFreqFade = 1.0 - smoothstep(0.0020, 0.0110, pxFoot);
        float midFreqFade = 1.0 - smoothstep(0.0045, 0.0180, pxFoot);

        // Grounded Mandalorian Tython continents (~65-70% landmass) + winding coastal fjords & inland seas
        vec3 warp = vec3(cFbm3(p * 1.7 + 4.2), cFbm3(p * 1.7 - 2.9), cFbm3(p * 1.7 + 9.1)) - 0.5;
        float contLo = cFbm3(p * 1.95 + warp * 0.95);
        float contHi = mix(0.5, cFbm3(p * 7.2 + warp * 1.1), hiFreqFade);
        float cont = contLo * 0.76 + contHi * 0.24;
        // Winding inland seas, rivers & fjords carved through continents (footprint-widened anti-aliased edge)
        float riverField = abs(cFbm3(p * 3.8 + warp * 1.65) - 0.50);
        float fjordAA = max(0.034, pxFoot * 3.2);
        float fjordCut = (1.0 - smoothstep(0.008, 0.008 + fjordAA, riverField)) * 0.085 * (0.35 + 0.65 * midFreqFade);
        float sea = 0.445;
        float elev = cont - sea - fjordCut;
        float lat = abs(p.y);
        float ridge = mix(0.45, cRidged3(p * 6.4 + warp * 2.1), hiFreqFade);
        float canyonN = cFbm3(p * 4.2 - warp * 1.4);
        float moist = cFbm3(p * 3.2 + 11.7);

        // Smooth C1 shoreline transition eliminates sharp coast derivative kink
        float coastAA = max(0.006, pxFoot * 1.6);
        float isOcean = 1.0 - smoothstep(-coastAA, coastAA, elev);
        float depth = clamp(-elev / 0.14, 0.0, 1.0);
        vec3 fjordShallow = vec3(0.026, 0.098, 0.112); // #265359 linear
        vec3 inlandTeal = vec3(0.015, 0.056, 0.068);   // #1c3e44 linear
        vec3 abyssTeal = vec3(0.008, 0.028, 0.040);
        vec3 oceanCol = mix(fjordShallow, inlandTeal, smoothstep(0.0, 0.35, depth));
        oceanCol = mix(oceanCol, abyssTeal, smoothstep(0.35, 1.0, depth));

        float e = clamp(elev / 0.24, 0.0, 1.0);
        vec3 oliveSage = vec3(0.082, 0.126, 0.052);    // #4a5c3a linear
        vec3 deepForest = vec3(0.042, 0.075, 0.032);   // #35482e linear
        vec3 ochreRock = vec3(0.205, 0.146, 0.094);    // #7a6854 linear
        vec3 canyonBasin = vec3(0.278, 0.188, 0.114);  // #8e765c linear
        vec3 coastalSilt = vec3(0.145, 0.125, 0.085);
        vec3 highSlate = vec3(0.165, 0.148, 0.130);
        vec3 frostCap = vec3(0.64, 0.70, 0.74);

        vec3 landCol = mix(oliveSage, deepForest, smoothstep(0.40, 0.64, moist));
        float aridMask = smoothstep(0.48, 0.28, moist) * smoothstep(0.05, 0.36, e) + smoothstep(0.56, 0.76, canyonN) * 0.55;
        landCol = mix(landCol, canyonBasin, clamp(aridMask * 0.72, 0.0, 0.85));
        landCol = mix(landCol, ochreRock, smoothstep(0.38, 0.72, ridge * (0.55 + e * 1.1)));
        landCol = mix(coastalSilt, landCol, smoothstep(0.0, 0.065, e));
        landCol = mix(landCol, highSlate, smoothstep(0.68, 0.90, ridge * e * 1.45));
        landCol = mix(landCol, frostCap, smoothstep(0.86, 0.97, lat) * 0.72);

        vec3 albedo = mix(landCol, oceanCol, isOcean);
        float spec = 0.85 * isOcean;
        albedo = mix(albedo, vec3(0.52, 0.62, 0.68), smoothstep(0.90, 0.98, lat) * isOcean * 0.6);

        // Smooth C1 land elevation + fwidth-filtered normal perturbation (zero coastline kink or orbital shimmer!)
        float softLandElev = smoothstep(-0.008, 0.030, elev) * max(elev, 0.0);
        float hgt = softLandElev * (1.25 + ridge * 0.65);
        float bumpScale = 3.6 * hiFreqFade * smoothstep(0.08, 0.32, max(dot(N, V), 0.0));
        vec3 Nb = cPerturbNormal(vWP, N, hgt, bumpScale);

        float ndlRaw = dot(N, L);
        float ndl = dot(Nb, L);
        // Dramatic soft twilight-to-night shadow terminator
        float terminator = smoothstep(-0.14, 0.24, ndlRaw);
        float diff = max(ndl, 0.0) * smoothstep(-0.18, 0.16, ndlRaw);

        // Soft dark cloud shadows projected onto continents below
        float shadow = cloudField(normalize(p + L * 0.013)) * 0.66;

        vec3 sunWarm = vec3(1.04, 0.99, 0.92);
        vec3 col = albedo * sunWarm * diff * (1.0 - shadow) * 1.38;
        // Soft twilight band along the terminator + very deep night shadow
        float twilight = exp(-pow((ndlRaw + 0.02) / 0.14, 2.0));
        col += albedo * vec3(0.24, 0.18, 0.14) * twilight * 0.35;
        col += albedo * vec3(0.012, 0.018, 0.028) * (0.28 + 0.72 * terminator);

        // Subtle anti-aliased teal-sun specular sheen on inland seas & fjords
        vec3 H = normalize(L + V);
        float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        float glintPow = mix(140.0, 42.0, clamp(pxFoot * 75.0, 0.0, 1.0));
        float glint = pow(max(dot(N, H), 0.0), glintPow) * mix(1.05, 0.45, clamp(pxFoot * 75.0, 0.0, 1.0)) + pow(max(dot(N, H), 0.0), 24.0) * 0.10;
        col += vec3(0.92, 0.96, 0.94) * glint * spec * terminator * (1.0 - shadow);
        col += vec3(0.30, 0.62, 0.88) * fres * isOcean * terminator * 0.28;

        // Crisp pale ice-blue Rayleigh atmospheric in-scatter (#8ad0ff) on the sunlit limb
        float limb = pow(1.0 - max(dot(N, V), 0.0), 2.5);
        float sunLimb = smoothstep(-0.18, 0.38, ndlRaw);
        col = mix(col, vec3(0.32, 0.68, 1.0), limb * 0.62 * sunLimb);
        gl_FragColor = vec4(col, uOpacity);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: true,
  });
  const surface = new THREE.Mesh(new THREE.SphereGeometry(radius, seg, Math.round(seg * 0.66)), surfaceMat);

  const cloudMat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: SPHERE_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uCloudRot;
      uniform float uOpacity;
      varying vec3 vObj;
      varying vec3 vWN;
      varying vec3 vWP;
      ${CELESTIAL_GLSL_NOISE}
      void main() {
        vec3 p = vObj;
        float c = cos(uCloudRot), s = sin(uCloudRot);
        vec3 q = vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
        float cFoot = length(fwidth(q));
        float wispFade = 1.0 - smoothstep(0.0022, 0.0105, cFoot);
        float fineFade = 1.0 - smoothstep(0.0012, 0.0062, cFoot);
        vec3 w = vec3(cFbm3(q * 2.5 + 3.1), cFbm3(q * 2.5 - 1.7), cFbm3(q * 2.5 + 8.4));
        float f = cFbm3(q * 3.4 + w * 1.45);
        float wisp = mix(0.50, cFbm3(q * 8.2 - w * 1.9), wispFade);
        float band = 0.62 + 0.38 * cos(q.y * 7.5 + w.x * 2.4);
        float aaSoft = clamp(cFoot * 4.5, 0.0, 0.06);
        float dens = smoothstep(0.565 - aaSoft, 0.76 + aaSoft, (f * 0.72 + wisp * 0.28) * (0.85 + 0.24 * band));
        float fine = mix(0.52, cFbm3(q * 15.0 + w * 2.6), fineFade);
        dens *= 0.58 + 0.58 * fine;
        vec3 N = normalize(vWN);
        vec3 V = normalize(cameraPosition - vWP);
        vec3 L = normalize(uSunDir);
        float ndl = dot(N, L);
        float lit = smoothstep(-0.14, 0.30, ndl);
        vec3 col = mix(vec3(0.06, 0.09, 0.14), vec3(0.96, 0.97, 0.98), lit);
        col += vec3(0.92, 0.64, 0.44) * exp(-pow((ndl + 0.01) / 0.13, 2.0)) * 0.22;
        float edge = max(dot(N, V), 0.0);
        float a = clamp(dens * 0.88, 0.0, 0.90) * smoothstep(0.0, 0.16, edge) * (0.04 + 0.96 * smoothstep(-0.22, 0.12, ndl)) * uOpacity;
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
  });
  // Widened concentric atmosphere shell separation (1.018 clouds / 1.052 Rayleigh rim) eliminates depth-buffer shimmer from orbit
  const clouds = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.018, seg, Math.round(seg * 0.66)), cloudMat);

  const atmoMat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: SPHERE_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uOpacity;
      varying vec3 vWN;
      varying vec3 vWP;
      void main() {
        vec3 N = normalize(vWN);
        vec3 V = normalize(cameraPosition - vWP);
        float rim = pow(1.0 - abs(dot(N, V)), 3.0);
        float sunSide = smoothstep(-0.20, 0.45, dot(N, normalize(uSunDir)));
        // Crisp pale ice-blue Rayleigh atmospheric rim (#8ad0ff)
        vec3 col = mix(vec3(0.28, 0.68, 1.0), vec3(0.68, 0.92, 1.0), rim);
        gl_FragColor = vec4(col * rim * sunSide * 1.48 * uOpacity, 1.0);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const atmo = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.052, seg, Math.round(seg * 0.66)), atmoMat);

  const hazeMat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: SPHERE_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uOpacity;
      varying vec3 vWN;
      varying vec3 vWP;
      void main() {
        vec3 N = normalize(vWN);
        vec3 V = normalize(cameraPosition - vWP);
        // BackSide: visible far-shell normals face away from the viewer (dot < 0); glow peaks hugging the limb
        float f = pow(max(-dot(N, V), 0.0), 3.4);
        float sunSide = smoothstep(-0.24, 0.52, dot(N, normalize(uSunDir)));
        gl_FragColor = vec4(vec3(0.42, 0.78, 1.0) * f * 0.46 * sunSide * uOpacity, 1.0);
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const haze = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.13, 48, 32), hazeMat);

  for (const m of [surface, clouds, atmo, haze]) {
    m.userData.noShadow = true;
    group.add(m);
  }

  // Twin Force moons Ashla (light) & Bogan (dark) orbiting visibly beside the planet
  const ashla = createMoon({ kind: 'ashla', radius: radius * 0.15, lightDir: L, seed: 2.3 });
  const bogan = createMoon({ kind: 'bogan', radius: radius * 0.125, lightDir: L, seed: 5.7 });
  const ashlaGlow = createGlowSprite(0x9ce8ff, radius * 0.62, 0.42);
  const boganGlow = createGlowSprite(0xff7a2a, radius * 0.4, 0.22);
  ashla.mesh.add(ashlaGlow);
  bogan.mesh.add(boganGlow);
  group.add(ashla.mesh, bogan.mesh);

  const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.32, 0, 0.18));
  const tmp = new THREE.Vector3();
  const setSunDir = (dir: THREE.Vector3): void => {
    shared.uSunDir.value.copy(dir).normalize();
    ashla.uniforms.uLightDir.value.copy(shared.uSunDir.value);
    bogan.uniforms.uLightDir.value.copy(shared.uSunDir.value);
  };
  const setOpacity = (opacity: number): void => {
    const a = THREE.MathUtils.clamp(opacity, 0, 1);
    shared.uOpacity.value = a;
    surfaceMat.depthWrite = a > 0.85;
    ashla.uniforms.uVisibility.value = a;
    bogan.uniforms.uVisibility.value = a;
    ashlaGlow.material.opacity = 0.42 * a;
    boganGlow.material.opacity = 0.22 * a;
  };
  const update = (time: number): void => {
    shared.uTime.value = time;
    shared.uCloudRot.value = time * 0.012;
    surface.rotation.y = time * 0.006;
    ashla.uniforms.uTime.value = time;
    bogan.uniforms.uTime.value = time;
    const aA = time * 0.045 + 0.9;
    tmp.set(Math.cos(aA) * radius * 1.75, 0, Math.sin(aA) * radius * 1.75).applyQuaternion(tilt);
    ashla.mesh.position.copy(tmp);
    const aB = -time * 0.032 + 3.6;
    tmp.set(Math.cos(aB) * radius * 2.15, radius * 0.18, Math.sin(aB) * radius * 2.15).applyQuaternion(tilt);
    bogan.mesh.position.copy(tmp);
    ashla.mesh.rotation.y = time * 0.02;
    bogan.mesh.rotation.y = -time * 0.015;
  };
  update(0);
  return { group, ashla, bogan, setSunDir, setOpacity, update };
}

// ============================================================================
// Open-Galaxy E1-E3 Photorealistic Planetary Bodies, Clouds, Rings & Skyboxes
// ============================================================================

export type OgPlanetId =
  | 'coruscant'
  | 'csilla'
  | 'desert01'
  | 'felucia'
  | 'gaseous01'
  | 'gaseous02'
  | 'korriban'
  | 'mandalore'
  | 'moon01'
  | 'narshadda'
  | 'oceanic01'
  | 'snow01'
  | 'terran01'
  | 'volcanic01';

export type OgSkyboxId =
  | 'coruscant'
  | 'desert'
  | 'gasgiant01'
  | 'oceaanic'
  | 'snow'
  | 'terran'
  | 'volcanic'
  | 'sky_clouds01';

const _ogTexLoader = new THREE.TextureLoader();
const _ogTexCache = new Map<string, THREE.Texture>();

function loadOgPlanetTexture(relPath: string, srgb = true): THREE.Texture {
  const cached = _ogTexCache.get(relPath);
  if (cached) return cached;
  const t = _ogTexLoader.load(assetUrl(relPath), (loaded) => {
    loaded.needsUpdate = true;
  });
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.userData.sharedPbrSingleton = true;
  _ogTexCache.set(relPath, t);
  return t;
}

const PLANET_NIGHT_MAPS: Partial<Record<OgPlanetId, { file: string; color: number; intensity: number }>> = {
  coruscant: { file: 'assets/og/planets/coruscant_lights.jpg', color: 0xffd28a, intensity: 1.55 },
  csilla: { file: 'assets/og/planets/csilla_lights.jpg', color: 0x9ce2ff, intensity: 1.35 },
  narshadda: { file: 'assets/og/planets/narshadda_lights.jpg', color: 0xffc864, intensity: 1.50 },
  volcanic01: { file: 'assets/og/planets/volcanic01_lava.jpg', color: 0xff5a1e, intensity: 1.80 },
};

export interface TexturedPlanetHandle {
  group: THREE.Group;
  surface: THREE.Mesh;
  clouds: THREE.Mesh | null;
  update: (time: number) => void;
}

/**
 * E1+E2 Open-Galaxy textured planet builder (with night-city / lava emissive map,
 * rotating cloud shell, additive atmospheric Fresnel rim, and optional planetary ring).
 */
export function createTexturedPlanet(opts: {
  id: OgPlanetId;
  radius: number;
  lightDir?: THREE.Vector3;
  clouds?: 1 | 2 | 3;
  rings?: boolean;
  ringColor?: number;
  atmoColor?: number;
  isMobile?: boolean;
}): TexturedPlanetHandle {
  const { id, radius, rings = false, ringColor = 0xc6b496, atmoColor = 0x56aaff, isMobile = false } = opts;
  const lightDir = (opts.lightDir ?? new THREE.Vector3(-0.55, 0.35, -0.75)).clone().normalize();
  const group = new THREE.Group();
  const segW = isMobile ? 36 : 56;
  const segH = isMobile ? 24 : 36;

  const diffMap = loadOgPlanetTexture(`assets/og/planets/${id}_diff.jpg`, true);
  const nightMeta = PLANET_NIGHT_MAPS[id];
  const emissiveMap = nightMeta ? loadOgPlanetTexture(nightMeta.file, true) : undefined;

  const surfaceMat = new THREE.MeshStandardMaterial({
    map: diffMap,
    emissive: nightMeta ? new THREE.Color(nightMeta.color) : new THREE.Color(0x000000),
    emissiveMap,
    emissiveIntensity: nightMeta ? nightMeta.intensity : 0,
    roughness: 0.78,
    metalness: 0.06,
    fog: false,
  });
  const surface = new THREE.Mesh(new THREE.SphereGeometry(radius, segW, segH), surfaceMat);
  surface.userData.noShadow = true;
  group.add(surface);

  let clouds: THREE.Mesh | null = null;
  if (opts.clouds) {
    const cloudMap = loadOgPlanetTexture(`assets/og/planets/clouds0${opts.clouds}.png`, true);
    const cloudMat = new THREE.MeshStandardMaterial({
      map: cloudMap,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      roughness: 0.9,
      metalness: 0,
      fog: false,
    });
    clouds = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.016, segW, segH), cloudMat);
    clouds.userData.noShadow = true;
    group.add(clouds);
  }

  // Rayleigh Fresnel atmospheric rim shell
  const atmoC = new THREE.Color(atmoColor);
  const atmoMat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: lightDir },
      uColor: { value: atmoC },
    },
    vertexShader: SPHERE_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uColor;
      varying vec3 vWN;
      varying vec3 vWP;
      void main() {
        vec3 N = normalize(vWN);
        vec3 V = normalize(cameraPosition - vWP);
        float rim = pow(1.0 - max(0.0, dot(N, V)), 2.8);
        float sunSide = smoothstep(-0.22, 0.48, dot(N, normalize(uSunDir)));
        gl_FragColor = vec4(uColor * rim * (0.35 + 0.95 * sunSide), 1.0);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const atmo = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.048, segW, segH), atmoMat);
  atmo.userData.noShadow = true;
  group.add(atmo);

  if (rings) {
    const mountRing = (obj: THREE.Object3D) => {
      obj.rotation.set(0.32, 0.15, 0.18);
      obj.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.userData.noShadow = true;
      });
      group.add(obj);
    };
    if (hasOgModel('planet_rings')) {
      const cloned = cloneOgModel('planet_rings', radius * 4.2);
      if (cloned) mountRing(cloned);
    } else {
      const ringGeo = new THREE.RingGeometry(radius * 1.32, radius * 2.18, 56, 1).rotateX(-Math.PI * 0.5);
      const ringMat = new THREE.MeshStandardMaterial({
        color: ringColor,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        roughness: 0.85,
        depthWrite: false,
        fog: false,
      });
      mountRing(new THREE.Mesh(ringGeo, ringMat));
      void loadOgModel('planet_rings', isMobile).then((loaded) => {
        if (!loaded) return;
        const c = cloneOgModel('planet_rings', radius * 4.2);
        if (c && group.parent) mountRing(c);
      });
    }
  }

  const update = (time: number): void => {
    surface.rotation.y = time * 0.006;
    if (clouds) clouds.rotation.y = time * 0.011;
  };
  return { group, surface, clouds, update };
}

/** E3 Open-Galaxy low-orbit / cloud skydome sphere (zero fog clipping, zero shadow casting). */
export function createLowOrbitBackdrop(kind: OgSkyboxId, radius = 14000): THREE.Mesh {
  const path = kind === 'sky_clouds01' ? 'assets/og/skyboxes/sky_clouds01.jpg' : `assets/og/skyboxes/loworbit_${kind}.jpg`;
  const map = loadOgPlanetTexture(path, true);
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  const mat = new THREE.MeshBasicMaterial({
    map,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 36, 24), mat);
  mesh.userData.noShadow = true;
  mesh.renderOrder = -20;
  return mesh;
}
