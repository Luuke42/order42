import * as THREE from 'three';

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
  // Bump-mapping on unparametrized surfaces (Mikkelsen), works in any consistent space
  vec3 cPerturbNormal(vec3 surfPos, vec3 surfNorm, float height, float scale) {
    vec3 sigS = dFdx(surfPos);
    vec3 sigT = dFdy(surfPos);
    vec3 r1 = cross(sigT, surfNorm);
    vec3 r2 = cross(surfNorm, sigS);
    float det = dot(sigS, r1);
    float dBs = dFdx(height);
    float dBt = dFdy(height);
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
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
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
    fragmentShader: /* glsl */ `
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
  };

  const surfaceMat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: SPHERE_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform float uCloudRot;
      varying vec3 vObj;
      varying vec3 vWN;
      varying vec3 vWP;
      ${CELESTIAL_GLSL_NOISE}

      float cloudField(vec3 p) {
        float c = cos(uCloudRot), s = sin(uCloudRot);
        vec3 q = vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
        vec3 w = vec3(cFbm3(q * 2.4 + 3.1), cFbm3(q * 2.4 - 1.7), cFbm3(q * 2.4 + 8.4));
        float f = cFbm3(q * 3.2 + w * 1.6);
        float band = 0.55 + 0.45 * cos(q.y * 9.0 + w.x * 3.0);
        return smoothstep(0.5, 0.74, f * (0.82 + 0.28 * band));
      }

      void main() {
        vec3 p = vObj;
        vec3 N = normalize(vWN);
        vec3 V = normalize(cameraPosition - vWP);
        vec3 L = normalize(uSunDir);

        // Continents: warped fbm, coastal detail, latitude
        vec3 warp = vec3(cFbm3(p * 1.6 + 4.2), cFbm3(p * 1.6 - 2.9), cFbm3(p * 1.6 + 9.1)) - 0.5;
        float cont = cFbm3(p * 1.9 + warp * 0.9) * 0.78 + cFbm3(p * 7.5 + warp) * 0.22;
        float sea = 0.515;
        float elev = cont - sea;
        float lat = abs(p.y);
        float ridge = cRidged3(p * 6.0 + warp * 2.0);
        float moist = cFbm3(p * 3.4 + 11.7);

        vec3 albedo;
        float isOcean = 1.0 - smoothstep(-0.004, 0.006, elev);
        float spec = 0.0;
        if (elev < 0.0) {
          // Beer-Lambert style depth absorption: turquoise shallows -> deep sapphire
          float depth = clamp(-elev / 0.14, 0.0, 1.0);
          vec3 shallow = vec3(0.07, 0.58, 0.62);
          vec3 mid = vec3(0.02, 0.27, 0.46);
          vec3 deep = vec3(0.008, 0.06, 0.2);
          albedo = mix(shallow, mid, smoothstep(0.0, 0.25, depth));
          albedo = mix(albedo, deep, smoothstep(0.25, 1.0, depth));
          spec = 1.0;
        } else {
          float e = elev / 0.2;
          vec3 sand = vec3(0.78, 0.7, 0.52);
          vec3 emerald = vec3(0.07, 0.26, 0.1);
          vec3 grass = vec3(0.27, 0.42, 0.16);
          vec3 plateau = vec3(0.67, 0.47, 0.28);
          vec3 rock = vec3(0.36, 0.33, 0.31);
          vec3 snow = vec3(0.92, 0.95, 0.98);
          albedo = mix(grass, emerald, smoothstep(0.42, 0.62, moist));
          albedo = mix(albedo, plateau, smoothstep(0.42, 0.3, moist) * smoothstep(0.1, 0.4, e));
          albedo = mix(sand, albedo, smoothstep(0.0, 0.08, e));
          albedo = mix(albedo, rock, smoothstep(0.45, 0.75, ridge * e * 1.6));
          albedo = mix(albedo, snow, smoothstep(0.78, 0.95, e + ridge * 0.25) + smoothstep(0.82, 0.92, lat));
        }
        albedo = mix(albedo, vec3(0.9, 0.94, 0.98), smoothstep(0.88, 0.96, lat) * isOcean);

        // Terrain relief normal (land only)
        float hgt = max(elev, 0.0) * 1.2 + ridge * max(elev, 0.0) * 0.6;
        vec3 Nb = cPerturbNormal(vWP, N, hgt, 9.0);

        float ndl = dot(Nb, L);
        float day = smoothstep(-0.08, 0.18, dot(N, L));
        float diff = max(ndl, 0.0);

        // Soft projected cloud shadows (cloud field sampled offset toward the sun)
        float shadow = cloudField(normalize(p + L * 0.012)) * 0.62;

        vec3 col = albedo * diff * (1.0 - shadow) * 1.25;
        col += albedo * vec3(0.05, 0.07, 0.1) * (0.35 + 0.65 * day);

        // Crisp sun specular glint on oceans (Blinn-Phong + Schlick)
        vec3 H = normalize(L + V);
        float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        float glint = pow(max(dot(N, H), 0.0), 220.0) * 2.4 + pow(max(dot(N, H), 0.0), 28.0) * 0.18;
        col += vec3(1.0, 0.95, 0.84) * glint * spec * isOcean * day * (1.0 - shadow);
        col += vec3(0.34, 0.6, 0.95) * fres * isOcean * day * 0.35;

        // Rayleigh in-scatter toward the limb on the lit side
        float limb = pow(1.0 - max(dot(N, V), 0.0), 2.2);
        col = mix(col, vec3(0.32, 0.62, 1.0), limb * 0.55 * day);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const surface = new THREE.Mesh(new THREE.SphereGeometry(radius, seg, Math.round(seg * 0.66)), surfaceMat);

  const cloudMat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: SPHERE_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uCloudRot;
      varying vec3 vObj;
      varying vec3 vWN;
      varying vec3 vWP;
      ${CELESTIAL_GLSL_NOISE}
      void main() {
        vec3 p = vObj;
        float c = cos(uCloudRot), s = sin(uCloudRot);
        vec3 q = vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
        vec3 w = vec3(cFbm3(q * 2.4 + 3.1), cFbm3(q * 2.4 - 1.7), cFbm3(q * 2.4 + 8.4));
        float f = cFbm3(q * 3.2 + w * 1.6);
        float band = 0.55 + 0.45 * cos(q.y * 9.0 + w.x * 3.0);
        float dens = smoothstep(0.5, 0.74, f * (0.82 + 0.28 * band));
        float detail = cFbm3(q * 14.0 + w * 3.0);
        dens *= 0.7 + 0.5 * detail;
        vec3 N = normalize(vWN);
        vec3 V = normalize(cameraPosition - vWP);
        vec3 L = normalize(uSunDir);
        float ndl = dot(N, L);
        float lit = smoothstep(-0.12, 0.35, ndl);
        vec3 col = mix(vec3(0.26, 0.32, 0.42), vec3(1.0, 0.98, 0.95), lit);
        col += vec3(1.0, 0.7, 0.45) * smoothstep(0.25, -0.05, abs(ndl - 0.02)) * 0.25; // warm terminator
        float edge = max(dot(N, V), 0.0);
        float a = clamp(dens * 0.92, 0.0, 0.95) * smoothstep(0.0, 0.18, edge) * (0.15 + 0.85 * smoothstep(-0.3, 0.1, ndl));
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
  });
  const clouds = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.014, seg, Math.round(seg * 0.66)), cloudMat);

  const atmoMat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: SPHERE_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      varying vec3 vWN;
      varying vec3 vWP;
      void main() {
        vec3 N = normalize(vWN);
        vec3 V = normalize(cameraPosition - vWP);
        float rim = pow(1.0 - abs(dot(N, V)), 2.6);
        float sunSide = smoothstep(-0.35, 0.55, dot(N, normalize(uSunDir)));
        vec3 col = mix(vec3(0.18, 0.46, 1.0), vec3(0.6, 0.92, 1.0), rim);
        gl_FragColor = vec4(col * rim * sunSide * 1.35, 1.0);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const atmo = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.045, seg, Math.round(seg * 0.66)), atmoMat);

  const hazeMat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: SPHERE_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      varying vec3 vWN;
      varying vec3 vWP;
      void main() {
        vec3 N = normalize(vWN);
        vec3 V = normalize(cameraPosition - vWP);
        // BackSide: visible far-shell normals face away from the viewer (dot < 0); glow peaks hugging the limb
        float f = pow(max(-dot(N, V), 0.0), 3.0);
        float sunSide = smoothstep(-0.4, 0.6, dot(N, normalize(uSunDir)));
        gl_FragColor = vec4(vec3(0.3, 0.62, 1.0) * f * 0.42 * (0.35 + 0.65 * sunSide), 1.0);
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const haze = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.16, 48, 32), hazeMat);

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
  return { group, ashla, bogan, update };
}
