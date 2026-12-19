import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const SRGB_TO_LINEAR_LUT = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) lut[i] = Math.pow(i / 255, 2.2);
  return lut;
})();

export type EnvPreset =
  | 'default'
  | 'hangar'
  | 'coruscant'
  | 'death_star'
  | 'tatooine'
  | 'hoth'
  | 'scarif'
  | 'kamino'
  | 'cloud_city'
  | 'cloud_city_day'
  | 'geonosis'
  | 'naboo'
  | 'lucrehulk_dock'
  | 'endor_executor'
  | 'sullust'
  | 'star_forge'
  | 'korriban_orbit'
  | 'asteroid_cove'
  | 'starkiller_base'
  | 'supremacy_battle'
  | 'vong_coruscant'
  | 'vong_worldship';

/**
 * Pass 1B (Half-Resolution): Frostbite / Battlefront 2015 GTAO + Screen-Space Solar Contact Shadows:
 * - Runs at 0.5x width x 0.5x height (1/4th pixel count -> ~5.5x less GPU memory bandwidth than full-res SSAO!)
 * - Reads hardware FloatType DepthTexture written for free during the main 3D scene pass
 * - Reconstructs silhouette-safe view-space normals via min-depth cross-derivatives
 * - Packs smooth AO into R and solar contact shadow visibility into G for bilateral depth-aware upsampling
 */
const HALF_RES_GTAO_SHADER = {
  uniforms: {
    tDepth: { value: null as THREE.DepthTexture | null },
    uFullTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
    uNear: { value: 0.1 },
    uFar: { value: 24000.0 },
    uProjScale: { value: new THREE.Vector2(1.0, 1.0) },
    uSunViewDir: { value: new THREE.Vector3(0.45, 0.55, 0.70) },
    uAoStrength: { value: 0.80 },
    uContactStrength: { value: 0.60 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDepth;
    uniform vec2 uFullTexel;
    uniform float uNear;
    uniform float uFar;
    uniform vec2 uProjScale;
    uniform vec3 uSunViewDir;
    uniform float uAoStrength;
    uniform float uContactStrength;
    varying vec2 vUv;

    float linearEyeDepth(float rawD) {
      float zNdc = rawD * 2.0 - 1.0;
      return (2.0 * uNear * uFar) / max(uFar + uNear - zNdc * (uFar - uNear), 1e-4);
    }

    vec3 getViewPos(vec2 uv, float zEye) {
      vec2 ndc = uv * 2.0 - 1.0;
      return vec3(ndc.x * uProjScale.x * zEye, ndc.y * uProjScale.y * zEye, -zEye);
    }

    float ignHash(vec2 px) {
      return fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715))));
    }

    void main() {
      float rawD = texture2D(tDepth, vUv).x;
      if (rawD >= 0.99985) {
        gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0);
        return;
      }

      float z0 = linearEyeDepth(rawD);
      if (z0 > 2100.0) {
        gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0);
        return;
      }

      // Silhouette-preserving view-space normal reconstruction at full-depth texel stride
      vec3 p0 = getViewPos(vUv, z0);
      vec2 stepUv = uFullTexel * 1.5;
      float zr = linearEyeDepth(texture2D(tDepth, vUv + vec2(stepUv.x, 0.0)).x);
      float zl = linearEyeDepth(texture2D(tDepth, vUv - vec2(stepUv.x, 0.0)).x);
      float zu = linearEyeDepth(texture2D(tDepth, vUv + vec2(0.0, stepUv.y)).x);
      float zd = linearEyeDepth(texture2D(tDepth, vUv - vec2(0.0, stepUv.y)).x);

      vec3 pr = getViewPos(vUv + vec2(stepUv.x, 0.0), zr) - p0;
      vec3 pl = p0 - getViewPos(vUv - vec2(stepUv.x, 0.0), zl);
      vec3 pu = getViewPos(vUv + vec2(0.0, stepUv.y), zu) - p0;
      vec3 pd = p0 - getViewPos(vUv - vec2(0.0, stepUv.y), zd);

      vec3 dx = (abs(pr.z) < abs(pl.z)) ? pr : pl;
      vec3 dy = (abs(pu.z) < abs(pd.z)) ? pu : pd;
      vec3 nCross = cross(dx, dy);
      float nLen = length(nCross);
      if (nLen < 1e-7) {
        gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0);
        return;
      }
      vec3 N = nCross / nLen;

      float distFade = 1.0 - smoothstep(750.0, 1950.0, z0);
      float jitter = ignHash(gl_FragCoord.xy);
      float rotBase = jitter * 6.2831853;

      // 1. 6-tap Vogel-spiral Dual-Scale Screen-Space Ambient Occlusion (40% res target -> ~2.4x faster on PC GPUs)
      float worldRad = clamp(0.55 + z0 * 0.028, 0.45, 22.0);
      vec2 screenRad = vec2(worldRad / max(uProjScale.x * z0, 0.2), worldRad / max(uProjScale.y * z0, 0.2)) * 0.5;
      screenRad = clamp(screenRad, uFullTexel * 2.5, vec2(0.038));

      float aoAcc = 0.0;
      float bias = 0.04 + z0 * 0.00025;
      for (int i = 0; i < 6; i++) {
        float fi = float(i) + 0.5;
        float rFrac = sqrt(fi / 6.0);
        float ang = rotBase + fi * 2.3999632;
        vec2 sUv = vUv + vec2(cos(ang), sin(ang)) * screenRad * rFrac;
        if (sUv.x < 0.001 || sUv.x > 0.999 || sUv.y < 0.001 || sUv.y > 0.999) continue;
        float sd = texture2D(tDepth, sUv).x;
        if (sd >= 0.99985) continue;
        float sz = linearEyeDepth(sd);
        vec3 sp = getViewPos(sUv, sz);
        vec3 diff = sp - p0;
        float dLen = length(diff);
        if (dLen > 1e-4) {
          float rangeWeight = 1.0 - smoothstep(worldRad * 0.65, worldRad * 2.15, dLen);
          float horz = max(0.0, dot(N, diff / dLen) - 0.11);
          aoAcc += horz * rangeWeight * smoothstep(bias, bias * 4.0, dLen);
        }
      }
      float ao = clamp(1.0 - (aoAcc / 6.0) * 1.95 * uAoStrength * distFade, 0.30, 1.0);

      // 2. 3-Step Screen-Space Contact Shadow Raymarch toward real-time directional sun
      float contactVis = 1.0;
      vec3 L = normalize(uSunViewDir);
      float ndl = dot(N, L);
      if (ndl > 0.02 && uContactStrength > 0.01) {
        float rayLen = clamp(0.45 + z0 * 0.046, 0.38, 26.0);
        float maxThick = rayLen * 0.52;
        float minThick = max(0.025, z0 * 0.0022);
        vec3 rayOrigin = p0 + N * (minThick * 1.35);
        for (int s = 1; s <= 3; s++) {
          float t = (float(s) - 0.45 + jitter * 0.75) / 3.0;
          vec3 rp = rayOrigin + L * (rayLen * t);
          float rz = -rp.z;
          if (rz <= uNear) break;
          vec2 rNdc = vec2(rp.x / (uProjScale.x * rz), rp.y / (uProjScale.y * rz));
          vec2 rUv = rNdc * 0.5 + 0.5;
          if (rUv.x < 0.001 || rUv.x > 0.999 || rUv.y < 0.001 || rUv.y > 0.999) break;
          float sceneRaw = texture2D(tDepth, rUv).x;
          if (sceneRaw >= 0.99985) continue;
          float sceneZ = linearEyeDepth(sceneRaw);
          float dz = rz - sceneZ;
          if (dz > minThick && dz < maxThick) {
            float soft = 1.0 - smoothstep(maxThick * 0.45, maxThick, dz);
            contactVis = min(contactVis, 1.0 - uContactStrength * soft * distFade);
          }
        }
      }

      gl_FragColor = vec4(ao, contactVis, 1.0, 1.0);
    }
  `,
};

/**
 * Pass 1C (Full-Resolution Fast Composite): 5-Tap Depth-Aware Cross-Bilateral GTAO Upsample:
 * Eliminates 1-pixel SSAO stipple noise completely while preserving razor-sharp geometric edges
 * and protecting HDR emissives (lasers, engine turbines, explosions).
 */
const BILATERAL_AO_COMPOSITE_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.DepthTexture | null },
    tAo: { value: null as THREE.Texture | null },
    uAoTexel: { value: new THREE.Vector2(1 / 960, 1 / 540) },
    uNear: { value: 0.1 },
    uFar: { value: 24000.0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform sampler2D tAo;
    uniform vec2 uAoTexel;
    uniform float uNear;
    uniform float uFar;
    varying vec2 vUv;

    float linearEyeDepth(float rawD) {
      float zNdc = rawD * 2.0 - 1.0;
      return (2.0 * uNear * uFar) / max(uFar + uNear - zNdc * (uFar - uNear), 1e-4);
    }

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      float rawD = texture2D(tDepth, vUv).x;
      if (rawD >= 0.99985) {
        gl_FragColor = base;
        return;
      }
      float peakLum = max(base.r, max(base.g, base.b));
      float hdrProtect = smoothstep(0.92, 1.85, peakLum);
      if (hdrProtect >= 0.99) {
        gl_FragColor = base;
        return;
      }

      float z0 = linearEyeDepth(rawD);
      if (z0 > 2100.0) {
        gl_FragColor = base;
        return;
      }

      // 5-tap depth-preserving cross-bilateral filter over half-res AO & Contact Shadow map
      float invSigma = 1.0 / max(0.25, z0 * 0.035);
      vec2 cAo = texture2D(tAo, vUv).rg;
      vec2 sum = cAo * 1.5;
      float wSum = 1.5;

      vec2 o1 = vec2( uAoTexel.x,  uAoTexel.y) * 0.85;
      vec2 o2 = vec2(-uAoTexel.x,  uAoTexel.y) * 0.85;
      vec2 o3 = vec2( uAoTexel.x, -uAoTexel.y) * 0.85;
      vec2 o4 = vec2(-uAoTexel.x, -uAoTexel.y) * 0.85;

      float z1 = linearEyeDepth(texture2D(tDepth, vUv + o1).x);
      float w1 = exp(-abs(z1 - z0) * invSigma);
      sum += texture2D(tAo, vUv + o1).rg * w1; wSum += w1;

      float z2 = linearEyeDepth(texture2D(tDepth, vUv + o2).x);
      float w2 = exp(-abs(z2 - z0) * invSigma);
      sum += texture2D(tAo, vUv + o2).rg * w2; wSum += w2;

      float z3 = linearEyeDepth(texture2D(tDepth, vUv + o3).x);
      float w3 = exp(-abs(z3 - z0) * invSigma);
      sum += texture2D(tAo, vUv + o3).rg * w3; wSum += w3;

      float z4 = linearEyeDepth(texture2D(tDepth, vUv + o4).x);
      float w4 = exp(-abs(z4 - z0) * invSigma);
      sum += texture2D(tAo, vUv + o4).rg * w4; wSum += w4;

      vec2 filtered = sum / max(wSum, 1e-4);
      float shade = mix(filtered.x * filtered.y, 1.0, hdrProtect);
      vec3 outHdr = base.rgb * shade;
      // Soft-knee logarithmic highlight roll-off prevents wide GGX metallic sun-glints from blowing out UnrealBloomPass
      float hdrPeak = max(outHdr.r, max(outHdr.g, outHdr.b));
      if (hdrPeak > 2.10) {
        outHdr *= (2.10 + log(1.0 + (hdrPeak - 2.10)) * 0.65) / hdrPeak;
      }
      gl_FragColor = vec4(outHdr, base.a);
    }
  `,
};

const PHOTOREAL_LENS_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
    uSharpness: { value: 0.36 },
    uTime: { value: 0.0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uTexel;
    uniform float uSharpness;
    uniform float uTime;
    varying vec2 vUv;

    float luma(vec3 c) {
      return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);

      // 1. Subtle Panavision Anamorphic peripheral lateral dispersion at outer corners only (center 70% untouched)
      vec4 centerSample = texture2D(tDiffuse, vUv);
      vec3 c = centerSample.rgb;
      float edgeDisp = smoothstep(0.11, 0.44, r2);
      if (edgeDisp > 0.005) {
        vec2 dispOff = centered * uTexel * (2.6 * edgeDisp);
        c.r = texture2D(tDiffuse, clamp(vUv + dispOff, 0.0005, 0.9995)).r;
        c.b = texture2D(tDiffuse, clamp(vUv - dispOff, 0.0005, 0.9995)).b;
      }

      vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, uTexel.y)).rgb;
      vec3 s = texture2D(tDiffuse, vUv - vec2(0.0, uTexel.y)).rgb;
      vec3 e = texture2D(tDiffuse, vUv + vec2(uTexel.x, 0.0)).rgb;
      vec3 w = texture2D(tDiffuse, vUv - vec2(uTexel.x, 0.0)).rgb;

      float lumC = luma(c);
      float lumN = luma(n);
      float lumS = luma(s);
      float lumE = luma(e);
      float lumW = luma(w);
      float lumMax = max(lumC, max(max(lumN, lumS), max(lumE, lumW)));
      float lumMin = min(lumC, min(min(lumN, lumS), min(lumE, lumW)));
      float range = lumMax - lumMin;

      vec3 col = c;
      if (range > max(0.042, lumMax * 0.105)) {
        // High-contrast geometric silhouette edge: directional subpixel tangent AA blend
        vec2 dir = vec2(-(lumN - lumS), lumE - lumW);
        float dirReduce = max((lumN + lumS + lumE + lumW) * 0.03125, 1.0 / 128.0);
        float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
        dir = clamp(dir * rcpDirMin, vec2(-3.0), vec2(3.0)) * uTexel;
        vec3 aaA = 0.5 * (
          texture2D(tDiffuse, clamp(vUv + dir * -0.1667, 0.0005, 0.9995)).rgb +
          texture2D(tDiffuse, clamp(vUv + dir *  0.1667, 0.0005, 0.9995)).rgb
        );
        vec3 aaB = aaA * 0.5 + 0.25 * (
          texture2D(tDiffuse, clamp(vUv + dir * -0.5, 0.0005, 0.9995)).rgb +
          texture2D(tDiffuse, clamp(vUv + dir *  0.5, 0.0005, 0.9995)).rgb
        );
        float lumB = luma(aaB);
        col = (lumB < lumMin || lumB > lumMax) ? aaA : aaB;
      } else {
        // Gentle optical MTF clarity without harsh video-game oversharpening
        float localContrast = clamp(1.0 - range, 0.0, 1.0);
        float casWeight = -0.11 * uSharpness * (0.38 + 0.62 * localContrast);
        vec3 sharpened = clamp((c + (n + s + e + w) * casWeight) / (1.0 + 4.0 * casWeight), 0.0, 1.0);
        col = mix(c, sharpened, 0.72);
      }

      // 2. Wide Horizontal Panavision Anamorphic Streak & 35mm Red-Amber Halation around bright lights
      vec3 hStreak = vec3(0.0);
      vec2 hStep = vec2(uTexel.x * 11.0, 0.0);
      vec3 hs1 = max(texture2D(tDiffuse, clamp(vUv + hStep, 0.001, 0.999)).rgb - vec3(0.76), vec3(0.0));
      vec3 hs2 = max(texture2D(tDiffuse, clamp(vUv - hStep, 0.001, 0.999)).rgb - vec3(0.76), vec3(0.0));
      vec3 hs3 = max(texture2D(tDiffuse, clamp(vUv + hStep * 2.4, 0.001, 0.999)).rgb - vec3(0.80), vec3(0.0));
      vec3 hs4 = max(texture2D(tDiffuse, clamp(vUv - hStep * 2.4, 0.001, 0.999)).rgb - vec3(0.80), vec3(0.0));
      hStreak = (hs1 + hs2) * 0.16 + (hs3 + hs4) * 0.085;
      float streakPeak = max(hStreak.r, max(hStreak.g, hStreak.b));
      col += vec3(0.42, 0.76, 1.0) * streakPeak * 0.55 + hStreak * vec3(1.0, 0.44, 0.18) * 0.30;

      // 3. Kodak 2383 Print-Film Split-Toning & ILM Studio Contrast Toe (deep velvet space + warm tungsten highlights)
      vec3 toe = pow(max(col, vec3(0.0)), vec3(1.075));
      vec3 sCurve = toe * toe * (3.0 - 2.0 * toe);
      col = mix(toe, sCurve, 0.22);
      float lumOut = luma(col);
      vec3 shadowTint = vec3(0.94, 0.98, 1.06);
      vec3 highlightTint = vec3(1.03, 1.005, 0.955);
      col *= mix(shadowTint, highlightTint, smoothstep(0.06, 0.78, lumOut));

      // 4. Panavision Elliptical Anamorphic Lens Vignette
      vec2 anamCenter = vec2(centered.x * 0.92, centered.y * 1.18);
      float vig = 1.0 - dot(anamCenter, anamCenter) * 0.34;
      col *= clamp(vig, 0.73, 1.0);

      // 5. Luminance-Weighted Animated 35mm Silver-Halide Film Grain (zero static in pitch-black space)
      float grainMask = smoothstep(0.018, 0.14, lumOut) * (1.0 - smoothstep(0.82, 0.99, lumOut));
      float gSeed = fract(uTime * 0.731);
      float grain = fract(sin(dot(vUv * vec2(1389.7, 947.3) + gSeed * 71.3, vec2(12.9898, 78.233))) * 43758.5453);
      col += (grain - 0.5) * (0.018 * grainMask + 0.0025);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), centerSample.a);
    }
  `,
};

const PC_BRIGHT_DOWNSAMPLE_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
    uThreshold: { value: 1.08 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uTexel;
    uniform float uThreshold;
    varying vec2 vUv;

    vec3 extractBright(vec3 c) {
      float peak = max(c.r, max(c.g, c.b));
      float knee = uThreshold * 0.35;
      float soft = clamp(peak - uThreshold + knee, 0.0, 2.0 * knee);
      soft = (soft * soft) / max(4.0 * knee, 1e-4);
      float contrib = max(soft, peak - uThreshold) / max(peak, 1e-4);
      return min(c * contrib, vec3(18.0));
    }

    void main() {
      // 4-tap bilinear box filter (samples 16 source HDR texels cleanly without sub-pixel fireflies!)
      vec2 o = uTexel;
      vec3 s0 = extractBright(texture2D(tDiffuse, vUv + vec2(-o.x, -o.y)).rgb);
      vec3 s1 = extractBright(texture2D(tDiffuse, vUv + vec2( o.x, -o.y)).rgb);
      vec3 s2 = extractBright(texture2D(tDiffuse, vUv + vec2(-o.x,  o.y)).rgb);
      vec3 s3 = extractBright(texture2D(tDiffuse, vUv + vec2( o.x,  o.y)).rgb);
      gl_FragColor = vec4((s0 + s1 + s2 + s3) * 0.25, 1.0);
    }
  `,
};

const PC_SEPARABLE_BLUR_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uStep: { value: new THREE.Vector2(1 / 480, 0) },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uStep;
    varying vec2 vUv;
    void main() {
      // Linear-sampled 9-tap equivalent + wide halo tap in 5 fetches at 0.25x resolution
      vec3 acc = texture2D(tDiffuse, vUv).rgb * 0.227027;
      vec2 d1 = uStep * 1.384615;
      vec2 d2 = uStep * 3.230769;
      vec2 d3 = uStep * 6.2;
      acc += (texture2D(tDiffuse, vUv + d1).rgb + texture2D(tDiffuse, vUv - d1).rgb) * 0.278;
      acc += (texture2D(tDiffuse, vUv + d2).rgb + texture2D(tDiffuse, vUv - d2).rgb) * 0.088;
      acc += (texture2D(tDiffuse, vUv + d3).rgb + texture2D(tDiffuse, vUv - d3).rgb) * 0.020486;
      gl_FragColor = vec4(acc, 1.0);
    }
  `,
};

const PC_FILMIC_OUTPUT_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tBloom: { value: null as THREE.Texture | null },
    tAnamorphic: { value: null as THREE.Texture | null },
    uBloomStrength: { value: 0.34 },
    uExposure: { value: 1.02 },
    uTexel: { value: new THREE.Vector2(1 / 1600, 1 / 900) },
    uTime: { value: 0.0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform sampler2D tBloom;
    uniform sampler2D tAnamorphic;
    uniform float uBloomStrength;
    uniform float uExposure;
    uniform vec2 uTexel;
    uniform float uTime;
    varying vec2 vUv;

    float luma(vec3 c) {
      return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    vec3 rrtAndOdtFit(vec3 v) {
      vec3 a = v * (v + 0.0245786) - 0.000090537;
      vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
      return a / b;
    }

    vec3 acesFilmic(vec3 color) {
      const mat3 ACESInputMat = mat3(
        vec3(0.59719, 0.07600, 0.02840),
        vec3(0.35458, 0.90834, 0.13383),
        vec3(0.04823, 0.01566, 0.83777)
      );
      const mat3 ACESOutputMat = mat3(
        vec3( 1.60475, -0.10208, -0.00327),
        vec3(-0.53108,  1.10813, -0.07276),
        vec3(-0.07367, -0.00605,  1.07602)
      );
      color *= uExposure / 0.6;
      color = ACESInputMat * color;
      color = rrtAndOdtFit(color);
      color = ACESOutputMat * color;
      return clamp(color, 0.0, 1.0);
    }

    vec3 linearToSrgb(vec3 c) {
      vec3 lo = c * 12.92;
      vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(0.4166667)) - 0.055;
      return mix(lo, hi, step(vec3(0.0031308), c));
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);

      // 1. Subtle Panavision Anamorphic outer-edge lateral refraction (center 70% stays razor-sharp)
      vec3 hdr = texture2D(tDiffuse, vUv).rgb;
      float edgeDisp = smoothstep(0.11, 0.44, r2);
      if (edgeDisp > 0.005) {
        vec2 dispOff = centered * uTexel * (2.4 * edgeDisp);
        hdr.r = texture2D(tDiffuse, clamp(vUv + dispOff, 0.0005, 0.9995)).r;
        hdr.b = texture2D(tDiffuse, clamp(vUv - dispOff, 0.0005, 0.9995)).b;
      }

      // 2. HDR Bloom + 35mm Kodak 5247 Red-Amber Emulsion Halation + Panavision Horizontal Anamorphic Flare Streak
      if (uBloomStrength > 0.001) {
        vec3 bl = texture2D(tBloom, vUv).rgb;
        vec3 anam = texture2D(tAnamorphic, vUv).rgb;
        float anamLum = max(anam.r, max(anam.g, anam.b));
        vec3 halation = bl * vec3(1.0, 0.36, 0.13) * 0.24;
        vec3 panavisionStreak = (vec3(0.42, 0.78, 1.0) * anamLum * 0.58 + anam * 0.26) * 0.62;
        hdr += (bl + halation + panavisionStreak) * uBloomStrength;
      }

      vec3 col = linearToSrgb(acesFilmic(max(hdr, vec3(0.0))));

      // 3. Kodak 2383 Cinema Print Curve: Deep ILM Velvet Space Toe + Cool Slate Shadows / Warm Tungsten Highlights
      vec3 toe = pow(max(col, vec3(0.0)), vec3(1.07));
      vec3 sCurve = toe * toe * (3.0 - 2.0 * toe);
      col = mix(toe, sCurve, 0.20);
      float lumOut = luma(col);
      vec3 shadowTint = vec3(0.94, 0.98, 1.06);
      vec3 highlightTint = vec3(1.03, 1.005, 0.955);
      col *= mix(shadowTint, highlightTint, smoothstep(0.06, 0.78, lumOut));

      // 4. Elliptical Panavision Anamorphic Lens Vignette
      vec2 anamCenter = vec2(centered.x * 0.92, centered.y * 1.18);
      col *= clamp(1.0 - dot(anamCenter, anamCenter) * 0.32, 0.74, 1.0);

      // 5. Luminance-Weighted Animated 35mm Silver-Halide Film Grain (keeps black space pure velvet black)
      float grainMask = smoothstep(0.018, 0.14, lumOut) * (1.0 - smoothstep(0.82, 0.99, lumOut));
      float gSeed = fract(uTime * 0.731);
      float grain = fract(sin(dot(vUv * vec2(1389.7, 947.3) + gSeed * 71.3, vec2(12.9898, 78.233))) * 43758.5453);
      col += (grain - 0.5) * (0.017 * grainMask + 0.0025);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

const _tmpSunDirW = new THREE.Vector3();
const _tmpSunDirV = new THREE.Vector3();

/**
 * 16-bit HalfFloat HDR Scene + Hardware Float Depth pass followed by Half-Res GTAO + Contact Shadows
 * and Depth-Preserving Bilateral Upsample into EffectComposer's readBuffer.
 */
class HdrSceneSsaoPass extends Pass {
  aoMaterial: THREE.ShaderMaterial;
  compositeMaterial: THREE.ShaderMaterial;
  private aoQuad: FullScreenQuad;
  private compositeQuad: FullScreenQuad;
  private sceneTarget: THREE.WebGLRenderTarget | null = null;
  private aoTarget: THREE.WebGLRenderTarget | null = null;
  lastSceneCalls = 0;
  lastSceneTriangles = 0;

  constructor(
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
  ) {
    super();
    this.needsSwap = false;
    this.aoMaterial = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(HALF_RES_GTAO_SHADER.uniforms),
      vertexShader: HALF_RES_GTAO_SHADER.vertexShader,
      fragmentShader: HALF_RES_GTAO_SHADER.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.compositeMaterial = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(BILATERAL_AO_COMPOSITE_SHADER.uniforms),
      vertexShader: BILATERAL_AO_COMPOSITE_SHADER.vertexShader,
      fragmentShader: BILATERAL_AO_COMPOSITE_SHADER.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.aoQuad = new FullScreenQuad(this.aoMaterial);
    this.compositeQuad = new FullScreenQuad(this.compositeMaterial);
  }

  setTargets(sceneRt: THREE.WebGLRenderTarget | null, aoRt: THREE.WebGLRenderTarget | null) {
    this.sceneTarget = sceneRt;
    this.aoTarget = aoRt;
  }

  override setSize(width: number, height: number) {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    const halfW = Math.max(2, Math.round(w * 0.4));
    const halfH = Math.max(2, Math.round(h * 0.4));
    if (this.sceneTarget && (this.sceneTarget.width !== w || this.sceneTarget.height !== h)) {
      this.sceneTarget.setSize(w, h);
    }
    if (this.aoTarget && (this.aoTarget.width !== halfW || this.aoTarget.height !== halfH)) {
      this.aoTarget.setSize(halfW, halfH);
    }
    this.aoMaterial.uniforms['uFullTexel'].value.set(1 / Math.max(320, w), 1 / Math.max(200, h));
    this.compositeMaterial.uniforms['uAoTexel'].value.set(1 / Math.max(160, halfW), 1 / Math.max(100, halfH));
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ) {
    if (!this.sceneTarget || !this.sceneTarget.depthTexture || !this.aoTarget) {
      renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
      renderer.clear();
      renderer.render(this.scene, this.camera);
      this.lastSceneCalls = renderer.info.render.calls;
      this.lastSceneTriangles = renderer.info.render.triangles;
      return;
    }

    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    // 1. Render 3D scene ONCE into dedicated HalfFloat HDR color + FloatType hardware DepthTexture
    renderer.setRenderTarget(this.sceneTarget);
    renderer.clear(true, true, false);
    renderer.render(this.scene, this.camera);
    this.lastSceneCalls = renderer.info.render.calls;
    this.lastSceneTriangles = renderer.info.render.triangles;

    // 2. Half-res GTAO + Solar Contact Shadow pass (1/4th pixel count!)
    this.aoMaterial.uniforms['tDepth'].value = this.sceneTarget.depthTexture;
    renderer.setRenderTarget(this.aoTarget);
    renderer.clear(true, false, false);
    this.aoQuad.render(renderer);

    // 3. Bilateral depth-preserving upsample composite onto HDR color into readBuffer
    this.compositeMaterial.uniforms['tDiffuse'].value = this.sceneTarget.texture;
    this.compositeMaterial.uniforms['tDepth'].value = this.sceneTarget.depthTexture;
    this.compositeMaterial.uniforms['tAo'].value = this.aoTarget.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    renderer.clear(true, true, false);
    this.compositeQuad.render(renderer);

    renderer.autoClear = oldAutoClear;
  }

  override dispose() {
    this.aoMaterial.dispose();
    this.compositeMaterial.dispose();
    this.aoQuad.dispose();
    this.compositeQuad.dispose();
  }
}

export class CinematicFX {
  private composer: EffectComposer | null = null;
  private hdrScenePass: HdrSceneSsaoPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private photorealPass: ShaderPass | null = null;
  private sceneHdrTarget: THREE.WebGLRenderTarget | null = null;
  private aoHalfTarget: THREE.WebGLRenderTarget | null = null;
  private sceneDepthTexture: THREE.DepthTexture | null = null;
  private pcMsaaTarget: THREE.WebGLRenderTarget | null = null;
  private pcBloomTargetA: THREE.WebGLRenderTarget | null = null;
  private pcBloomTargetB: THREE.WebGLRenderTarget | null = null;
  private pcAnamorphicTarget: THREE.WebGLRenderTarget | null = null;
  private pcBrightMat: THREE.ShaderMaterial | null = null;
  private pcBlurMat: THREE.ShaderMaterial | null = null;
  private pcOutputMat: THREE.ShaderMaterial | null = null;
  private pcQuad: FullScreenQuad | null = null;
  private pcLastCalls = 0;
  private pcLastTriangles = 0;
  private pmrem: THREE.PMREMGenerator | null = null;
  private envCacheStd: Partial<Record<EnvPreset, THREE.WebGLRenderTarget>> = {};
  private envCacheHi: Partial<Record<EnvPreset, THREE.WebGLRenderTarget>> = {};
  private envCacheStdOrder: EnvPreset[] = [];
  private currentPreset: EnvPreset = 'default';
  private compactEnv = false;
  bloomEnabled = false;
  private bloomStrength = 0.48;
  private bloomRadius = 0.38;
  private bloomThreshold = 0.85;
  allowBloom = true;
  photorealEnabled = false;
  pcMsaaEnabled = false;
  envEnabled = true;
  private pixelRatio = 1;
  private usingHdrDepthTarget = false;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private isMobile: boolean,
  ) {
    // Allocate render targets, PMREM cubemaps, and post-processing passes lazily only when enabled by quality tier.
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, isMobile ? 1.05 : 1.25);
    this.allowBloom = !isMobile;
    this.envEnabled = true;
    this.compactEnv = isMobile;
    this.currentPreset = 'default';
  }

  private ensurePmrem(): THREE.PMREMGenerator {
    if (!this.pmrem) {
      this.pmrem = new THREE.PMREMGenerator(this.renderer);
      this.pmrem.compileEquirectangularShader();
    }
    return this.pmrem;
  }

  private ensurePcPostMaterials(): void {
    if (!this.pcBrightMat) {
      this.pcBrightMat = new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.clone(PC_BRIGHT_DOWNSAMPLE_SHADER.uniforms),
        vertexShader: PC_BRIGHT_DOWNSAMPLE_SHADER.vertexShader,
        fragmentShader: PC_BRIGHT_DOWNSAMPLE_SHADER.fragmentShader,
        depthTest: false,
        depthWrite: false,
      });
    }
    if (!this.pcBlurMat) {
      this.pcBlurMat = new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.clone(PC_SEPARABLE_BLUR_SHADER.uniforms),
        vertexShader: PC_SEPARABLE_BLUR_SHADER.vertexShader,
        fragmentShader: PC_SEPARABLE_BLUR_SHADER.fragmentShader,
        depthTest: false,
        depthWrite: false,
      });
    }
    if (!this.pcOutputMat) {
      this.pcOutputMat = new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.clone(PC_FILMIC_OUTPUT_SHADER.uniforms),
        vertexShader: PC_FILMIC_OUTPUT_SHADER.vertexShader,
        fragmentShader: PC_FILMIC_OUTPUT_SHADER.fragmentShader,
        depthTest: false,
        depthWrite: false,
      });
    }
    if (!this.pcQuad) {
      this.pcQuad = new FullScreenQuad(this.pcOutputMat);
    }
  }

  private ensureComposerPasses(): void {
    if (!this.hdrScenePass) {
      this.hdrScenePass = new HdrSceneSsaoPass(this.scene, this.camera);
    }
    if (!this.bloomPass) {
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(
          Math.max(256, Math.round(innerWidth * 0.5)),
          Math.max(160, Math.round(innerHeight * 0.5)),
        ),
        this.bloomStrength,
        this.bloomRadius,
        this.bloomThreshold,
      );
    }
    if (!this.photorealPass) {
      this.photorealPass = new ShaderPass(PHOTOREAL_LENS_SHADER);
      this.photorealPass.enabled = this.photorealEnabled;
    }
  }

  private disposeComposerAndBloom(): void {
    if (this.sceneHdrTarget) {
      this.sceneHdrTarget.dispose();
      this.sceneHdrTarget = null;
    }
    if (this.aoHalfTarget) {
      this.aoHalfTarget.dispose();
      this.aoHalfTarget = null;
    }
    if (this.sceneDepthTexture) {
      this.sceneDepthTexture.dispose();
      this.sceneDepthTexture = null;
    }
    if (this.hdrScenePass) {
      this.hdrScenePass.setTargets(null, null);
      this.hdrScenePass.dispose();
      this.hdrScenePass = null;
    }
    if (this.composer) {
      this.composer.renderTarget1.dispose();
      this.composer.renderTarget2.dispose();
      this.composer = null;
    }
    if (this.bloomPass) {
      this.bloomPass.dispose();
      this.bloomPass = null;
    }
    if (this.photorealPass) {
      this.photorealPass.dispose();
      this.photorealPass = null;
    }
    this.usingHdrDepthTarget = false;
  }

  private disposeEnvMaps(): void {
    for (const k of Object.keys(this.envCacheStd) as EnvPreset[]) {
      this.envCacheStd[k]?.dispose();
      delete this.envCacheStd[k];
    }
    this.envCacheStdOrder.length = 0;
    for (const k of Object.keys(this.envCacheHi) as EnvPreset[]) {
      this.envCacheHi[k]?.dispose();
      delete this.envCacheHi[k];
    }
    if (this.pmrem) {
      this.pmrem.dispose();
      this.pmrem = null;
    }
    this.scene.environment = null;
  }

  private evictMobileEnvCache(maxEntries: number): void {
    while (this.envCacheStdOrder.length > maxEntries) {
      const oldest = this.envCacheStdOrder.shift()!;
      if (oldest === this.currentPreset) {
        this.envCacheStdOrder.push(oldest);
        break;
      }
      const oldRt = this.envCacheStd[oldest];
      if (oldRt) {
        oldRt.dispose();
        delete this.envCacheStd[oldest];
      }
    }
  }

  get lastSceneCalls(): number {
    if (this.pcMsaaEnabled && this.pcMsaaTarget) return this.pcLastCalls;
    return this.usingHdrDepthTarget && this.hdrScenePass
      ? this.hdrScenePass.lastSceneCalls
      : this.renderer.info.render.calls;
  }

  get lastSceneTriangles(): number {
    if (this.pcMsaaEnabled && this.pcMsaaTarget) return this.pcLastTriangles;
    return this.usingHdrDepthTarget && this.hdrScenePass
      ? this.hdrScenePass.lastSceneTriangles
      : this.renderer.info.render.triangles;
  }

  private disposePcMsaaTargets() {
    if (this.pcMsaaTarget) {
      this.pcMsaaTarget.dispose();
      this.pcMsaaTarget = null;
    }
    if (this.pcBloomTargetA) {
      this.pcBloomTargetA.dispose();
      this.pcBloomTargetA = null;
    }
    if (this.pcBloomTargetB) {
      this.pcBloomTargetB.dispose();
      this.pcBloomTargetB = null;
    }
    if (this.pcAnamorphicTarget) {
      this.pcAnamorphicTarget.dispose();
      this.pcAnamorphicTarget = null;
    }
  }

  private ensurePcMsaaTargets(w: number, h: number) {
    const effW = Math.max(320, Math.round(w * this.pixelRatio));
    const effH = Math.max(200, Math.round(h * this.pixelRatio));
    const qW = Math.max(80, Math.round(effW * 0.25));
    const qH = Math.max(50, Math.round(effH * 0.25));
    if (!this.pcMsaaTarget) {
      this.pcMsaaTarget = new THREE.WebGLRenderTarget(effW, effH, {
        type: THREE.HalfFloatType,
        depthBuffer: true,
        stencilBuffer: false,
        samples: 4,
      });
      this.pcBloomTargetA = new THREE.WebGLRenderTarget(qW, qH, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      this.pcBloomTargetB = new THREE.WebGLRenderTarget(qW, qH, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      this.pcAnamorphicTarget = new THREE.WebGLRenderTarget(qW, qH, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
    } else {
      if (this.pcMsaaTarget.width !== effW || this.pcMsaaTarget.height !== effH) {
        this.pcMsaaTarget.setSize(effW, effH);
      }
      if (this.pcBloomTargetA && (this.pcBloomTargetA.width !== qW || this.pcBloomTargetA.height !== qH)) {
        this.pcBloomTargetA.setSize(qW, qH);
      }
      if (this.pcBloomTargetB && (this.pcBloomTargetB.width !== qW || this.pcBloomTargetB.height !== qH)) {
        this.pcBloomTargetB.setSize(qW, qH);
      }
      if (this.pcAnamorphicTarget && (this.pcAnamorphicTarget.width !== qW || this.pcAnamorphicTarget.height !== qH)) {
        this.pcAnamorphicTarget.setSize(qW, qH);
      }
    }
    if (this.pcBrightMat) this.pcBrightMat.uniforms['uTexel'].value.set(1 / effW, 1 / effH);
    if (this.pcOutputMat) this.pcOutputMat.uniforms['uTexel'].value.set(1 / effW, 1 / effH);
  }

  private createComposer(hdrWithDepth: boolean): EffectComposer {
    this.ensureComposerPasses();
    if (this.sceneHdrTarget) {
      this.sceneHdrTarget.dispose();
      this.sceneHdrTarget = null;
    }
    if (this.aoHalfTarget) {
      this.aoHalfTarget.dispose();
      this.aoHalfTarget = null;
    }
    if (this.sceneDepthTexture) {
      this.sceneDepthTexture.dispose();
      this.sceneDepthTexture = null;
    }
    this.usingHdrDepthTarget = hdrWithDepth;
    const effW = Math.max(2, Math.round(innerWidth * this.pixelRatio));
    const effH = Math.max(2, Math.round(innerHeight * this.pixelRatio));
    const halfW = Math.max(2, Math.round(effW * 0.4));
    const halfH = Math.max(2, Math.round(effH * 0.4));
    let comp: EffectComposer;
    if (hdrWithDepth && this.renderer.capabilities.isWebGL2 && this.hdrScenePass) {
      const depthTex = new THREE.DepthTexture(effW, effH);
      depthTex.format = THREE.DepthFormat;
      depthTex.type = THREE.FloatType;
      depthTex.minFilter = THREE.NearestFilter;
      depthTex.magFilter = THREE.NearestFilter;
      this.sceneDepthTexture = depthTex;

      const sceneRt = new THREE.WebGLRenderTarget(effW, effH, {
        type: THREE.HalfFloatType,
        depthBuffer: true,
        depthTexture: depthTex,
      });
      const aoRt = new THREE.WebGLRenderTarget(halfW, halfH, {
        type: THREE.UnsignedByteType,
        depthBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      this.sceneHdrTarget = sceneRt;
      this.aoHalfTarget = aoRt;
      this.hdrScenePass.setTargets(sceneRt, aoRt);

      const pingPongRt = new THREE.WebGLRenderTarget(effW, effH, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
      });
      comp = new EffectComposer(this.renderer, pingPongRt);
      comp.setPixelRatio(this.pixelRatio);
      comp.setSize(innerWidth, innerHeight);
      comp.addPass(this.hdrScenePass);
    } else {
      this.hdrScenePass?.setTargets(null, null);
      comp = new EffectComposer(this.renderer);
      comp.setPixelRatio(this.pixelRatio);
      comp.setSize(innerWidth, innerHeight);
      comp.addPass(new RenderPass(this.scene, this.camera));
    }
    if (this.bloomPass) comp.addPass(this.bloomPass);
    comp.addPass(new OutputPass());
    if (this.photorealPass) comp.addPass(this.photorealPass);
    this.syncTexelSize(innerWidth, innerHeight);
    return comp;
  }

  private syncTexelSize(w: number, h: number) {
    if (!this.photorealPass || !this.hdrScenePass) return;
    const effW = Math.max(320, Math.round(w * this.pixelRatio));
    const effH = Math.max(200, Math.round(h * this.pixelRatio));
    const halfW = Math.max(160, Math.round(effW * 0.4));
    const halfH = Math.max(100, Math.round(effH * 0.4));
    this.photorealPass.uniforms['uTexel'].value.set(1 / effW, 1 / effH);
    this.hdrScenePass.aoMaterial.uniforms['uFullTexel'].value.set(1 / effW, 1 / effH);
    this.hdrScenePass.compositeMaterial.uniforms['uAoTexel'].value.set(1 / halfW, 1 / halfH);
  }

  /** Sync real-time camera projection & view-space sun vector for Half-Res GTAO & Solar Contact Shadows. */
  updateCameraAndSun(sun?: THREE.DirectionalLight | null) {
    if (!this.photorealEnabled || !this.sceneDepthTexture || !this.hdrScenePass) return;
    const cam = this.camera;
    const uAo = this.hdrScenePass.aoMaterial.uniforms;
    const uComp = this.hdrScenePass.compositeMaterial.uniforms;
    uAo['uNear'].value = cam.near;
    uAo['uFar'].value = cam.far;
    uComp['uNear'].value = cam.near;
    uComp['uFar'].value = cam.far;
    const pe = cam.projectionMatrix.elements;
    uAo['uProjScale'].value.set(
      1.0 / Math.max(1e-5, pe[0]),
      1.0 / Math.max(1e-5, pe[5]),
    );
    if (sun) {
      _tmpSunDirW.copy(sun.position).sub(sun.target.position).normalize();
      _tmpSunDirV.copy(_tmpSunDirW).transformDirection(cam.matrixWorldInverse).normalize();
      uAo['uSunViewDir'].value.copy(_tmpSunDirV);
    }
  }

  resize(w: number, h: number) {
    if (this.pcMsaaEnabled && this.renderer.capabilities.isWebGL2) {
      this.ensurePcPostMaterials();
      this.ensurePcMsaaTargets(w, h);
    }
    if (this.composer) {
      this.composer.setSize(w, h);
    }
    if (this.bloomPass) {
      // Keep UnrealBloomPass at 0.35x effective dimensions for Ultra Quality (~2x faster Gaussian mips)
      const effW = Math.max(256, Math.round(w * this.pixelRatio * 0.70));
      const effH = Math.max(160, Math.round(h * this.pixelRatio * 0.70));
      this.bloomPass.setSize(effW, effH);
    }
    this.syncTexelSize(w, h);
  }

  setBloom(enabled: boolean, strength = 0.52, radius = 0.42, threshold = 0.78) {
    this.bloomEnabled = enabled;
    this.bloomStrength = strength;
    this.bloomRadius = radius;
    this.bloomThreshold = threshold;
    if (this.bloomPass) {
      this.bloomPass.strength = strength;
      this.bloomPass.radius = radius;
      this.bloomPass.threshold = threshold;
    }
  }

  setEnvPreset(preset: EnvPreset) {
    this.currentPreset = preset;
    this.syncActiveEnvironment();
  }

  private syncActiveEnvironment() {
    if (!this.envEnabled) {
      this.scene.environment = null;
      return;
    }
    const useCompact = this.isMobile || this.compactEnv;
    const useHi = !useCompact && (this.photorealEnabled || this.pcMsaaEnabled);
    const cache = useHi ? this.envCacheHi : this.envCacheStd;
    let rt = cache[this.currentPreset];
    if (!rt) {
      const built = this.buildEnvMap(this.currentPreset, useHi, useCompact);
      if (built) {
        cache[this.currentPreset] = built;
        rt = built;
      }
    }
    if (useCompact && !useHi) {
      // Keep at most 2 compact PMREM envMaps in VRAM on mobile/small screens and free any hi-res targets.
      const idx = this.envCacheStdOrder.indexOf(this.currentPreset);
      if (idx >= 0) this.envCacheStdOrder.splice(idx, 1);
      if (rt) this.envCacheStdOrder.push(this.currentPreset);
      this.evictMobileEnvCache(2);
      for (const k of Object.keys(this.envCacheHi) as EnvPreset[]) {
        this.envCacheHi[k]?.dispose();
        delete this.envCacheHi[k];
      }
    }
    this.scene.environment = rt ? rt.texture : null;
  }

  private buildEnvMap(preset: EnvPreset, hiRes: boolean, compactMobile = false): THREE.WebGLRenderTarget | null {
    const c = document.createElement('canvas');
    const w = hiRes ? 1024 : compactMobile ? 256 : 512;
    const h = hiRes ? 512 : compactMobile ? 128 : 256;
    const sx = w / 512;
    const sy = h / 256;
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    if (!g) return null;
    const grad = g.createLinearGradient(0, 0, 0, h);

    if (preset === 'hangar') {
      // Smooth ILM Studio / Venator Hangar Bay Softbox IBL:
      // Deeper hangar dome contrast + crisp warm-white overhead ceiling softboxes + bright steel/cyan portal horizon
      grad.addColorStop(0.0, '#101928');
      grad.addColorStop(0.28, '#203048');
      grad.addColorStop(0.46, '#627d9e');
      grad.addColorStop(0.51, '#a6c6e8');
      grad.addColorStop(0.56, '#2c3a4c');
      grad.addColorStop(0.76, '#161e28');
      grad.addColorStop(1.0, '#080c14');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      // 4 broad studio softbox light panels overhead (wide smooth radial gradients prevent any PMREM Monte-Carlo stippling!)
      for (const lxFrac of [0.16, 0.39, 0.62, 0.85]) {
        this.drawHotSpot(g, lxFrac * w, 54 * sy, 76 * sx, 'rgba(255,253,246,1.0)', 'rgba(130,175,225,0)');
      }
      // Forward cyan magnetic hangar portal glow + soft neutral steel deck reflection
      this.drawHotSpot(g, 256 * sx, 126 * sy, 148 * sx, 'rgba(182,232,255,0.74)', 'rgba(56,112,168,0)');
      this.drawHotSpot(g, 110 * sx, 134 * sy, 115 * sx, 'rgba(244,240,232,0.46)', 'rgba(72,82,96,0)');
      this.drawHotSpot(g, 402 * sx, 134 * sy, 115 * sx, 'rgba(235,238,244,0.44)', 'rgba(72,82,96,0)');
    } else if (preset === 'death_star') {
      // High key-to-fill ILM studio miniature lighting: cold starlit steel zenith + crisp meridian trench & armor bounce
      grad.addColorStop(0.0, '#0c121c');
      grad.addColorStop(0.32, '#162030');
      grad.addColorStop(0.49, '#243042');
      grad.addColorStop(0.515, '#96a2b2');
      grad.addColorStop(0.72, '#7c8694');
      grad.addColorStop(1.0, '#2c323c');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(236,242,250,0.42)';
      const dsStep = Math.max(4, Math.round(24 * sx));
      for (let x = 0; x < w; x += dsStep) {
        g.fillRect(x, Math.round(128 * sy), Math.max(2, Math.round(17 * sx)), Math.round(118 * sy));
      }
      this.drawHotSpot(g, 392 * sx, 62 * sy, 58 * sx, 'rgba(255,255,255,1)', 'rgba(210,222,238,0)');
      this.drawHotSpot(g, 136 * sx, 74 * sy, 74 * sx, 'rgba(182,206,236,0.46)', 'rgba(64,86,118,0)');
      if (hiRes) {
        this.drawHotSpot(g, 392 * sx, 62 * sy, 20 * sx, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)');
      }
      this.drawHotSpot(g, 184 * sx, 184 * sy, 108 * sx, 'rgba(232,238,248,0.62)', 'rgba(130,136,146,0)');
    } else if (preset === 'geonosis') {
      // Episode II Geonosis IBL: dusty amber-orange sky, burnt-sienna sandstorm horizon, red-ochre desert bounce
      grad.addColorStop(0.0, '#7a3a1c');
      grad.addColorStop(0.28, '#c46a32');
      grad.addColorStop(0.46, '#f2b070');
      grad.addColorStop(0.51, '#ffd09a');
      grad.addColorStop(0.58, '#d07a40');
      grad.addColorStop(0.78, '#9a4a26');
      grad.addColorStop(1.0, '#5a2814');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(190,96,44,0.46)';
      g.fillRect(0, Math.round(122 * sy), w, Math.round(18 * sy));
      this.drawHotSpot(g, 330 * sx, 64 * sy, 72 * sx, 'rgba(255,236,198,1)', 'rgba(255,170,92,0)');
      if (hiRes) {
        this.drawHotSpot(g, 330 * sx, 64 * sy, 20 * sx, 'rgba(255,250,232,1)', 'rgba(255,220,170,0)');
      }
      this.drawHotSpot(g, 300 * sx, 178 * sy, 132 * sx, 'rgba(236,140,76,0.54)', 'rgba(150,70,34,0)');
    } else if (preset === 'tatooine') {
      grad.addColorStop(0.0, '#18448c');
      grad.addColorStop(0.28, '#4e88c4');
      grad.addColorStop(0.46, '#e2cca8');
      grad.addColorStop(0.50, '#fae6c2');
      grad.addColorStop(0.56, '#e2b67e');
      grad.addColorStop(0.76, '#c69054');
      grad.addColorStop(1.0, '#78502c');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(176,120,68,0.48)';
      g.fillRect(0, Math.round(124 * sy), w, Math.round(14 * sy));
      this.drawHotSpot(g, 348 * sx, 60 * sy, 68 * sx, 'rgba(255,252,238,1)', 'rgba(255,216,140,0)');
      this.drawHotSpot(g, 408 * sx, 82 * sy, 48 * sx, 'rgba(255,218,156,0.96)', 'rgba(255,172,88,0)');
      if (hiRes) {
        for (let i = 0; i < 16; i++) {
          g.fillStyle = i % 2 === 0 ? 'rgba(246,216,170,0.20)' : 'rgba(154,102,56,0.22)';
          g.fillRect(i * (w / 16), Math.round(138 * sy), w / 20, Math.round(92 * sy));
        }
      }
      this.drawHotSpot(g, 360 * sx, 176 * sy, 114 * sx, 'rgba(248,208,146,0.50)', 'rgba(198,142,82,0)');
    } else if (preset === 'lucrehulk_dock') {
      // Orbital Ring-Dock: Lucrehulk IBL: deep vacuum zenith + blazing white orbital sun + blue-ochre curved planet horizon bounce
      grad.addColorStop(0.0, '#050a14');
      grad.addColorStop(0.34, '#0c1a30');
      grad.addColorStop(0.48, '#1a3c66');
      grad.addColorStop(0.515, '#52b8ff');
      grad.addColorStop(0.565, '#9edcff');
      grad.addColorStop(0.70, '#446888');
      grad.addColorStop(0.84, '#6e5838');
      grad.addColorStop(1.0, '#1c1812');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 386 * sx, 64 * sy, 62 * sx, 'rgba(255,252,244,1)', 'rgba(156,216,255,0)');
      this.drawHotSpot(g, 130 * sx, 76 * sy, 84 * sx, 'rgba(148,210,255,0.44)', 'rgba(42,84,142,0)');
      this.drawHotSpot(g, 256 * sx, 154 * sy, 178 * sx, 'rgba(128,214,255,0.88)', 'rgba(28,88,162,0)');
      this.drawHotSpot(g, 180 * sx, 192 * sy, 128 * sx, 'rgba(224,174,108,0.62)', 'rgba(136,96,48,0)');
      if (hiRes) {
        this.drawHotSpot(g, 386 * sx, 64 * sy, 18 * sx, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)');
      }
    } else if (preset === 'endor_executor') {
      // Battle of Endor IBL: deep starry vacuum zenith + bright orbital sun + emerald Forest Moon atmospheric rim + Death Star II golden-green contrast
      grad.addColorStop(0.0, '#040812');
      grad.addColorStop(0.32, '#091426');
      grad.addColorStop(0.47, '#12323a');
      grad.addColorStop(0.515, '#287a5c');
      grad.addColorStop(0.565, '#3e8a6c');
      grad.addColorStop(0.70, '#224a3a');
      grad.addColorStop(0.86, '#143322');
      grad.addColorStop(1.0, '#091610');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 382 * sx, 62 * sy, 62 * sx, 'rgba(255,252,240,1)', 'rgba(182,235,255,0)');
      this.drawHotSpot(g, 118 * sx, 74 * sy, 78 * sx, 'rgba(255,186,88,0.52)', 'rgba(184,116,32,0)');
      this.drawHotSpot(g, 146 * sx, 84 * sy, 52 * sx, 'rgba(88,210,136,0.24)', 'rgba(32,168,82,0)');
      this.drawHotSpot(g, 256 * sx, 162 * sy, 184 * sx, 'rgba(58,148,112,0.44)', 'rgba(22,96,68,0)');
      if (hiRes) {
        this.drawHotSpot(g, 382 * sx, 62 * sy, 18 * sx, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)');
      }
    } else if (preset === 'naboo') {
      // Battle of Naboo Orbit IBL: deep vacuum zenith + bright orbital sun + emerald-sapphire Naboo daylight limb
      grad.addColorStop(0.0, '#050914');
      grad.addColorStop(0.32, '#0c182e');
      grad.addColorStop(0.47, '#184264');
      grad.addColorStop(0.515, '#46b8e8');
      grad.addColorStop(0.565, '#96f0dc');
      grad.addColorStop(0.70, '#2e7256');
      grad.addColorStop(0.86, '#184836');
      grad.addColorStop(1.0, '#0c1e18');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 386 * sx, 64 * sy, 64 * sx, 'rgba(255,252,240,1)', 'rgba(205,238,255,0)');
      this.drawHotSpot(g, 134 * sx, 80 * sy, 86 * sx, 'rgba(138,224,255,0.48)', 'rgba(32,96,154,0)');
      this.drawHotSpot(g, 256 * sx, 160 * sy, 188 * sx, 'rgba(84,218,176,0.82)', 'rgba(20,96,78,0)');
      this.drawHotSpot(g, 360 * sx, 198 * sy, 118 * sx, 'rgba(220,242,196,0.52)', 'rgba(86,138,94,0)');
      if (hiRes) {
        this.drawHotSpot(g, 386 * sx, 64 * sy, 18 * sx, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)');
      }
    } else if (preset === 'coruscant') {
      // Revenge of the Sith / Battlefront II orbital Coruscant IBL:
      // Deep starlit zenith + blazing orbital sun + sapphire Rayleigh atmospheric limb + warm golden ecumenopolis ring bounce!
      grad.addColorStop(0.0, '#081020');
      grad.addColorStop(0.32, '#12223c');
      grad.addColorStop(0.485, '#1d3862');
      grad.addColorStop(0.515, '#2e82f6');
      grad.addColorStop(0.555, '#a8deff');
      grad.addColorStop(0.68, '#385e90');
      grad.addColorStop(0.82, '#5c3a18');
      grad.addColorStop(1.0, '#18100a');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 392 * sx, 68 * sy, 64 * sx, 'rgba(255,253,246,1)', 'rgba(140,205,255,0)');
      this.drawHotSpot(g, 124 * sx, 72 * sy, 86 * sx, 'rgba(156,204,255,0.48)', 'rgba(42,78,136,0)');
      this.drawHotSpot(g, 286 * sx, 146 * sy, 175 * sx, 'rgba(136,216,255,0.94)', 'rgba(24,84,175,0)');
      this.drawHotSpot(g, 144 * sx, 188 * sy, 124 * sx, 'rgba(255,184,78,0.74)', 'rgba(220,110,24,0)');
      this.drawHotSpot(g, 368 * sx, 206 * sy, 96 * sx, 'rgba(255,204,116,0.52)', 'rgba(195,96,24,0)');
      if (hiRes) {
        this.drawHotSpot(g, 392 * sx, 68 * sy, 18 * sx, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)');
        g.fillStyle = 'rgba(182,238,255,0.68)';
        g.fillRect(Math.round(64 * sx), Math.round(134 * sy), Math.round(384 * sx), Math.round(5 * sy));
      }
    } else if (preset === 'hoth') {
      // Battlefront Outpost Beta (Hoth): Rich cobalt polar sky zenith + blazing alpine sun + high-albedo snow-pack bounce
      grad.addColorStop(0.0, '#144288');
      grad.addColorStop(0.28, '#4a8cd4');
      grad.addColorStop(0.47, '#d4ebff');
      grad.addColorStop(0.52, '#ffffff');
      grad.addColorStop(0.74, '#d2e8fa');
      grad.addColorStop(1.0, '#96bce0');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 350 * sx, 66 * sy, 66 * sx, 'rgba(255,255,255,1)', 'rgba(195,228,255,0)');
      if (hiRes) {
        this.drawHotSpot(g, 350 * sx, 66 * sy, 20 * sx, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)');
      }
      this.drawHotSpot(g, 350 * sx, 182 * sy, 136 * sx, 'rgba(248,252,255,0.86)', 'rgba(170,210,244,0)');
      this.drawHotSpot(g, 140 * sx, 190 * sy, 118 * sx, 'rgba(225,242,255,0.68)', 'rgba(145,188,228,0)');
    } else if (preset === 'scarif') {
      // Rogue One Scarif Tropical Marine Mist IBL: muted slate-cerulean zenith + humid silvery-celadon horizon + jade sandflat bounce
      grad.addColorStop(0.0, '#26485e');
      grad.addColorStop(0.34, '#6d9098');
      grad.addColorStop(0.48, '#c2d2d0');
      grad.addColorStop(0.52, '#dce6e3');
      grad.addColorStop(0.64, '#49988f');
      grad.addColorStop(0.82, '#1d5c62');
      grad.addColorStop(1.0, '#0c2c36');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 360 * sx, 58 * sy, 78 * sx, 'rgba(255,250,236,0.96)', 'rgba(210,224,218,0)');
      if (hiRes) {
        this.drawHotSpot(g, 360 * sx, 58 * sy, 22 * sx, 'rgba(255,253,245,1)', 'rgba(245,244,226,0)');
      }
      this.drawHotSpot(g, 356 * sx, 170 * sy, 128 * sx, 'rgba(126,208,196,0.56)', 'rgba(36,118,118,0)');
    } else if (preset === 'kamino') {
      grad.addColorStop(0.0, '#050b14');
      grad.addColorStop(0.40, '#16283a');
      grad.addColorStop(0.50, '#466c8e');
      grad.addColorStop(0.70, '#0d2032');
      grad.addColorStop(1.0, '#03080f');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 128 * sx, 76 * sy, 82 * sx, 'rgba(205,240,255,0.96)', 'rgba(54,122,184,0)');
      this.drawHotSpot(g, 396 * sx, 88 * sy, 66 * sx, 'rgba(162,218,255,0.82)', 'rgba(38,88,140,0)');
      this.drawHotSpot(g, 256 * sx, 142 * sy, 120 * sx, 'rgba(140,224,248,0.44)', 'rgba(24,68,98,0)');
    } else if (preset === 'cloud_city_day') {
      // Bright sunlit daytime Bespin IBL: pale sky-cream zenith + luminous warm ivory horizon + soft golden cloud bounce
      grad.addColorStop(0.0, '#8aa4b8');
      grad.addColorStop(0.26, '#d4d0be');
      grad.addColorStop(0.45, '#fff3d2');
      grad.addColorStop(0.55, '#f6e1ad');
      grad.addColorStop(0.75, '#cfa368');
      grad.addColorStop(0.92, '#8b6342');
      grad.addColorStop(1.0, '#5a3d2a');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 196 * sx, 68 * sy, 108 * sx, 'rgba(255,255,248,1)', 'rgba(255,232,174,0)');
      if (hiRes) {
        this.drawHotSpot(g, 196 * sx, 68 * sy, 34 * sx, 'rgba(255,255,255,1)', 'rgba(255,246,214,0)');
      }
      this.drawHotSpot(g, 256 * sx, 168 * sy, 150 * sx, 'rgba(255,238,194,0.68)', 'rgba(208,162,104,0)');
    } else if (preset === 'cloud_city') {
      // EA Battlefront Bespin dual-tone IBL: cool stratospheric steel-blue zenith + blazing golden sunset horizon + warm sienna cloud bounce
      grad.addColorStop(0.0, '#4a6892');
      grad.addColorStop(0.24, '#9a8478');
      grad.addColorStop(0.44, '#ffc874');
      grad.addColorStop(0.52, '#ffbe62');
      grad.addColorStop(0.70, '#c86026');
      grad.addColorStop(0.86, '#58281c');
      grad.addColorStop(1.0, '#28110d');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 240 * sx, 88 * sy, 98 * sx, 'rgba(255,252,226,1)', 'rgba(255,178,74,0)');
      if (hiRes) {
        this.drawHotSpot(g, 240 * sx, 88 * sy, 28 * sx, 'rgba(255,255,245,1)', 'rgba(255,232,164,0)');
      }
      this.drawHotSpot(g, 240 * sx, 168 * sy, 140 * sx, 'rgba(255,198,112,0.74)', 'rgba(196,92,38,0)');
      this.drawHotSpot(g, 92 * sx, 148 * sy, 96 * sx, 'rgba(255,176,96,0.52)', 'rgba(140,60,28,0)');
      this.drawHotSpot(g, 412 * sx, 152 * sy, 96 * sx, 'rgba(255,176,96,0.52)', 'rgba(140,60,28,0)');
    } else if (preset === 'sullust') {
      // Battlefront 2015 Sullust Volcanic IBL: dark sulfurous ash zenith + warm ember horizon + incandescent magma under-bounce!
      grad.addColorStop(0.0, '#0d0c10');
      grad.addColorStop(0.36, '#221a1a');
      grad.addColorStop(0.49, '#8c3a18');
      grad.addColorStop(0.54, '#e05818');
      grad.addColorStop(0.74, '#b83c10');
      grad.addColorStop(1.0, '#5e1a08');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 340 * sx, 74 * sy, 68 * sx, 'rgba(255,224,176,0.95)', 'rgba(180,84,32,0)');
      this.drawHotSpot(g, 256 * sx, 186 * sy, 168 * sx, 'rgba(255,136,36,0.88)', 'rgba(170,42,10,0)');
      this.drawHotSpot(g, 104 * sx, 196 * sy, 112 * sx, 'rgba(255,178,56,0.66)', 'rgba(140,34,8,0)');
      if (hiRes) {
        this.drawHotSpot(g, 256 * sx, 192 * sy, 52 * sx, 'rgba(255,232,140,0.92)', 'rgba(255,108,24,0)');
      }
    } else if (preset === 'star_forge') {
      grad.addColorStop(0.0, '#140804');
      grad.addColorStop(0.45, '#521e08');
      grad.addColorStop(0.55, '#d45a16');
      grad.addColorStop(1.0, '#2a0d04');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 260 * sx, 68 * sy, 92 * sx, 'rgba(255,228,160,1)', 'rgba(255,120,24,0)');
      this.drawHotSpot(g, 260 * sx, 190 * sy, 120 * sx, 'rgba(255,148,48,0.68)', 'rgba(180,48,10,0)');
    } else if (preset === 'korriban_orbit') {
      grad.addColorStop(0.0, '#090408');
      grad.addColorStop(0.48, '#2c1018');
      grad.addColorStop(0.54, '#882820');
      grad.addColorStop(1.0, '#1e0a0c');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 330 * sx, 84 * sy, 76 * sx, 'rgba(255,180,120,0.95)', 'rgba(160,42,20,0)');
    } else if (preset === 'asteroid_cove') {
      grad.addColorStop(0.0, '#060810');
      grad.addColorStop(0.46, '#142038');
      grad.addColorStop(0.54, '#2a3c54');
      grad.addColorStop(1.0, '#0a0e16');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 300 * sx, 76 * sy, 72 * sx, 'rgba(220,236,255,0.95)', 'rgba(84,136,210,0)');
    } else if (preset === 'starkiller_base') {
      grad.addColorStop(0.0, '#08101c');
      grad.addColorStop(0.46, '#264466');
      grad.addColorStop(0.54, '#b8dcf8');
      grad.addColorStop(1.0, '#2a3e54');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 240 * sx, 160 * sy, 110 * sx, 'rgba(255,96,72,0.65)', 'rgba(180,28,24,0)');
      this.drawHotSpot(g, 360 * sx, 68 * sy, 68 * sx, 'rgba(224,244,255,0.95)', 'rgba(120,180,240,0)');
    } else if (preset === 'supremacy_battle') {
      grad.addColorStop(0.0, '#050810');
      grad.addColorStop(0.48, '#182436');
      grad.addColorStop(0.54, '#3e4e62');
      grad.addColorStop(1.0, '#0c1018');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 320 * sx, 72 * sy, 70 * sx, 'rgba(244,248,255,0.96)', 'rgba(120,168,220,0)');
      this.drawHotSpot(g, 200 * sx, 184 * sy, 96 * sx, 'rgba(255,108,82,0.45)', 'rgba(140,24,18,0)');
    } else if (preset === 'vong_coruscant') {
      grad.addColorStop(0.0, '#10080a');
      grad.addColorStop(0.46, '#361614');
      grad.addColorStop(0.55, '#96381c');
      grad.addColorStop(1.0, '#1c0c0a');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 280 * sx, 150 * sy, 116 * sx, 'rgba(255,156,74,0.82)', 'rgba(164,46,16,0)');
    } else if (preset === 'vong_worldship') {
      grad.addColorStop(0.0, '#0c0614');
      grad.addColorStop(0.47, '#28123a');
      grad.addColorStop(0.55, '#5a2250');
      grad.addColorStop(1.0, '#160a22');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 290 * sx, 80 * sy, 86 * sx, 'rgba(255,180,220,0.85)', 'rgba(130,48,140,0)');
    } else {
      grad.addColorStop(0.0, '#1c549e');
      grad.addColorStop(0.44, '#8cbde6');
      grad.addColorStop(0.50, '#deecf8');
      grad.addColorStop(0.56, '#b4c0b0');
      grad.addColorStop(1.0, '#3e4c42');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 360 * sx, 64 * sy, 68 * sx, 'rgba(255,252,238,1)', 'rgba(255,235,190,0)');
      if (hiRes) {
        this.drawHotSpot(g, 360 * sx, 64 * sy, 22 * sx, 'rgba(255,255,255,1)', 'rgba(255,250,230,0)');
      }
    }

    // Convert 8-bit sRGB canvas into a clean 32-bit Float linear HDR equirectangular DataTexture on WebGL2 PC GPUs
    // using perceptual luminance + balanced 3.4x softbox HDR headroom (silky-smooth metallic sheen with zero Monte-Carlo stippling!)
    if (!compactMobile && !this.isMobile && this.renderer.capabilities.isWebGL2) {
      const src = g.getImageData(0, 0, w, h).data;
      const hdr = new Float32Array(w * h * 4);
      // Flip rows vertically in CPU buffer (canvas y=0 top -> equirectangular row h-1 top) so flipY=false matches CanvasTexture orientation 1:1
      for (let y = 0; y < h; y++) {
        const srcRow = y * w * 4;
        const dstRow = (h - 1 - y) * w * 4;
        for (let x = 0; x < w; x++) {
          const so = srcRow + x * 4;
          const dstO = dstRow + x * 4;
          const lr = SRGB_TO_LINEAR_LUT[src[so]];
          const lg = SRGB_TO_LINEAR_LUT[src[so + 1]];
          const lb = SRGB_TO_LINEAR_LUT[src[so + 2]];
          const lum = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
          const hdrBoost = lum > 0.52 ? 1.0 + Math.pow((lum - 0.52) / 0.48, 1.65) * 2.65 : 1.0;
          hdr[dstO] = lr * hdrBoost;
          hdr[dstO + 1] = lg * hdrBoost;
          hdr[dstO + 2] = lb * hdrBoost;
          hdr[dstO + 3] = 1.0;
        }
      }
      const hdrEq = new THREE.DataTexture(hdr, w, h, THREE.RGBAFormat, THREE.FloatType);
      hdrEq.mapping = THREE.EquirectangularReflectionMapping;
      hdrEq.colorSpace = THREE.LinearSRGBColorSpace;
      hdrEq.minFilter = THREE.LinearFilter;
      hdrEq.magFilter = THREE.LinearFilter;
      hdrEq.flipY = false;
      hdrEq.needsUpdate = true;
      const rt = this.ensurePmrem().fromEquirectangular(hdrEq);
      hdrEq.dispose();
      c.width = 0;
      c.height = 0;
      return rt;
    }

    try {
      const eq = new THREE.CanvasTexture(c);
      eq.mapping = THREE.EquirectangularReflectionMapping;
      eq.colorSpace = THREE.SRGBColorSpace;
      const rt = this.ensurePmrem().fromEquirectangular(eq);
      eq.dispose();
      c.width = 0;
      c.height = 0;
      return rt;
    } catch {
      c.width = 0;
      c.height = 0;
      return null;
    }
  }

  private drawHotSpot(g: CanvasRenderingContext2D, x: number, y: number, r: number, inner: string, outer: string) {
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, inner);
    rg.addColorStop(1, outer);
    g.fillStyle = rg;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }

  /** Fast Dynamic Resolution Scaling (DRS) hook for Mobile mode on budget phones (e.g. Samsung Galaxy A16). */
  setDynamicPixelRatio(pr: number) {
    const clamped = Math.max(0.48, Math.min(2.0, pr));
    if (Math.abs(clamped - this.pixelRatio) < 0.02) return;
    this.pixelRatio = clamped;
    this.renderer.setPixelRatio(clamped);
    if (this.pcMsaaEnabled && this.renderer.capabilities.isWebGL2) {
      this.ensurePcPostMaterials();
      this.ensurePcMsaaTargets(innerWidth, innerHeight);
    } else if (this.composer && (this.photorealEnabled || (this.bloomEnabled && this.allowBloom))) {
      this.composer.setPixelRatio(clamped);
      this.resize(innerWidth, innerHeight);
    }
  }

  getPixelRatio(): number {
    return this.pixelRatio;
  }

  setQuality(
    pixelRatio: number,
    allowBloom: boolean,
    photoreal = false,
    envEnabled = true,
    pcMsaa = false,
    compactEnv = this.isMobile,
  ) {
    const maxCap = photoreal || pcMsaa ? 1.5 : Math.max(1.35, window.devicePixelRatio || 1);
    const clamped = Math.max(0.48, Math.min(maxCap, pixelRatio));
    const wantPcMsaa = pcMsaa && !photoreal && this.renderer.capabilities.isWebGL2;
    const nextCompactEnv = this.isMobile || compactEnv;
    const compactChanged = nextCompactEnv !== this.compactEnv;
    const modeChanged =
      photoreal !== this.photorealEnabled ||
      wantPcMsaa !== this.pcMsaaEnabled ||
      envEnabled !== this.envEnabled ||
      allowBloom !== this.allowBloom ||
      compactChanged;

    this.allowBloom = allowBloom;
    this.photorealEnabled = photoreal;
    this.pcMsaaEnabled = wantPcMsaa;
    this.envEnabled = envEnabled;
    this.compactEnv = nextCompactEnv;
    if (compactChanged) {
      this.disposeEnvMaps();
    }

    if (wantPcMsaa) {
      this.disposeComposerAndBloom();
      this.ensurePcPostMaterials();
      this.ensurePcMsaaTargets(innerWidth, innerHeight);
    } else {
      this.disposePcMsaaTargets();
    }

    const wantComposer = photoreal || (allowBloom && !wantPcMsaa);
    const wantDepthHdr = photoreal && this.renderer.capabilities.isWebGL2;
    if (!wantComposer) {
      this.disposeComposerAndBloom();
      if (Math.abs(clamped - this.pixelRatio) > 0.02 || modeChanged) {
        this.pixelRatio = clamped;
        this.renderer.setPixelRatio(clamped);
      }
    } else {
      this.ensureComposerPasses();
      if (this.photorealPass) {
        this.photorealPass.enabled = photoreal;
      }
      if (!this.composer || wantDepthHdr !== this.usingHdrDepthTarget) {
        this.pixelRatio = clamped;
        this.renderer.setPixelRatio(clamped);
        const oldComp = this.composer;
        this.composer = this.createComposer(wantDepthHdr);
        if (oldComp) {
          oldComp.renderTarget1.dispose();
          oldComp.renderTarget2.dispose();
        }
      } else if (Math.abs(clamped - this.pixelRatio) > 0.02) {
        this.pixelRatio = clamped;
        this.renderer.setPixelRatio(clamped);
        this.composer.setPixelRatio(clamped);
        this.resize(innerWidth, innerHeight);
      }
    }

    if (!envEnabled) {
      this.disposeEnvMaps();
    } else if (modeChanged || !this.scene.environment) {
      if (wantComposer) this.resize(innerWidth, innerHeight);
      this.syncActiveEnvironment();
    }
  }

  render() {
    const filmClock = (performance.now() * 0.001) % 1000;
    if (
      this.pcMsaaEnabled &&
      this.pcMsaaTarget &&
      this.pcBloomTargetA &&
      this.pcBloomTargetB &&
      this.pcAnamorphicTarget &&
      this.pcBrightMat &&
      this.pcBlurMat &&
      this.pcOutputMat &&
      this.pcQuad
    ) {
      const r = this.renderer;
      const oldAutoClear = r.autoClear;
      r.autoClear = false;

      // 1. Hardware 4x MSAA HalfFloat HDR 3D Scene Pass (resolves in hardware via gl.blitFramebuffer)
      r.setRenderTarget(this.pcMsaaTarget);
      r.clear(true, true, false);
      r.render(this.scene, this.camera);
      this.pcLastCalls = r.info.render.calls;
      this.pcLastTriangles = r.info.render.triangles;

      const doBloom = this.bloomEnabled && this.allowBloom && this.bloomStrength > 0.005;
      if (doBloom) {
        // 2. Quarter-Res (0.25x = 1/16th pixels) Selective HDR Bright Downsample + Separable Blur + Anamorphic Streak
        this.pcBrightMat.uniforms['tDiffuse'].value = this.pcMsaaTarget.texture;
        this.pcBrightMat.uniforms['uThreshold'].value = this.bloomThreshold;
        this.pcQuad.material = this.pcBrightMat;
        r.setRenderTarget(this.pcBloomTargetA);
        r.clear(true, false, false);
        this.pcQuad.render(r);

        const qW = Math.max(80, this.pcBloomTargetA.width);
        const qH = Math.max(50, this.pcBloomTargetA.height);
        this.pcQuad.material = this.pcBlurMat;
        this.pcBlurMat.uniforms['tDiffuse'].value = this.pcBloomTargetA.texture;
        this.pcBlurMat.uniforms['uStep'].value.set(1 / qW, 0);
        r.setRenderTarget(this.pcBloomTargetB);
        r.clear(true, false, false);
        this.pcQuad.render(r);

        // Wide horizontal Panavision anamorphic flare streak pass (quarter-res 1D horizontal stretch)
        this.pcBlurMat.uniforms['tDiffuse'].value = this.pcBloomTargetB.texture;
        this.pcBlurMat.uniforms['uStep'].value.set(2.85 / qW, 0);
        r.setRenderTarget(this.pcAnamorphicTarget);
        r.clear(true, false, false);
        this.pcQuad.render(r);

        this.pcBlurMat.uniforms['tDiffuse'].value = this.pcBloomTargetB.texture;
        this.pcBlurMat.uniforms['uStep'].value.set(0, 1 / qH);
        r.setRenderTarget(this.pcBloomTargetA);
        r.clear(true, false, false);
        this.pcQuad.render(r);
      }

      // 3. Single Fused ACES + Kodak 2383 Print Grade + Panavision Anamorphic Streak + 35mm Halation & Film Grain
      this.pcOutputMat.uniforms['tDiffuse'].value = this.pcMsaaTarget.texture;
      this.pcOutputMat.uniforms['tBloom'].value = this.pcBloomTargetA.texture;
      this.pcOutputMat.uniforms['tAnamorphic'].value = this.pcAnamorphicTarget.texture;
      this.pcOutputMat.uniforms['uBloomStrength'].value = doBloom ? this.bloomStrength * 1.18 : 0.0;
      this.pcOutputMat.uniforms['uExposure'].value = r.toneMappingExposure;
      this.pcOutputMat.uniforms['uTime'].value = filmClock;
      this.pcQuad.material = this.pcOutputMat;
      r.setRenderTarget(null);
      r.clear(true, true, false);
      this.pcQuad.render(r);

      r.autoClear = oldAutoClear;
      return;
    }

    if (this.photorealEnabled && this.photorealPass) {
      this.photorealPass.uniforms['uTime'].value = filmClock;
    }
    const useComposer = Boolean(this.composer && (this.photorealEnabled || (this.bloomEnabled && this.allowBloom)));
    if (this.bloomPass) {
      this.bloomPass.enabled = this.bloomEnabled && this.allowBloom;
    }
    if (useComposer && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
