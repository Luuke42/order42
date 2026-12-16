import * as THREE from 'three';
import type { Avatar } from './avatar';
import { addInkOutline, toonGradient, toonMat } from '../core/toon';

// ============================================================================
// CONSTANTS & PRECOMPUTED HAORI CLOAK REST GEOMETRY (7 COLS x 9 ROWS = 63 VERTS)
// ============================================================================

const CAPE_COLS = 7;
const CAPE_ROWS = 9;
const CAPE_VERTS = CAPE_COLS * CAPE_ROWS; // 63 vertices
const SOLVER_ITERS = 3;
const MAX_DT = 0.033;
const TELEPORT_DIST = 2.0;

// Fixed anatomical hip span |thigh.L - thigh.R| on the 1.78 m UAL mannequin (immune to arm pose)
const REST_HIP_SPAN = 0.1733;

// Reference limb lengths for exact normalized axial fitting
const REF_FOREARM_LEN = 0.265;
const REF_SHIN_LEN = 0.425;

// Haori coat-tail drapes from shoulder line (~1.41 m) down to lower calf (~0.31 m) => 1.10 m across 8 row segments
const ROW_STEP_Y = 0.1375;
const SHOULDER_HALF_W = 0.216; // 0.432 m full width across upper_arm.L -> spine[2] -> upper_arm.R
const HEM_HALF_W = 0.344; // 0.688 m dramatic ronin haori coat-tail flare at lower hem

const ROW_HALF_WIDTH = new Float32Array(CAPE_ROWS);
const HORIZ_REST = new Float32Array(CAPE_ROWS);
const HORIZ_BEND_REST = new Float32Array(CAPE_ROWS);
// Per-(row, col) vertical & diagonal rest lengths accounting for graceful A-line haori flare
const VERT_REST = new Float32Array(CAPE_ROWS * CAPE_COLS);
const VERT_BEND_REST = new Float32Array(CAPE_ROWS * CAPE_COLS);
const DIAG_R_REST = new Float32Array(CAPE_ROWS * (CAPE_COLS - 1)); // (r-1, c) <-> (r, c+1)
const DIAG_L_REST = new Float32Array(CAPE_ROWS * (CAPE_COLS - 1)); // (r-1, c+1) <-> (r, c)

for (let r = 0; r < CAPE_ROWS; r++) {
  const t = r / (CAPE_ROWS - 1);
  // Smooth dramatic A-line flare from shoulders down to tattered haori hem
  const hw = THREE.MathUtils.lerp(SHOULDER_HALF_W, HEM_HALF_W, Math.pow(t, 0.90));
  ROW_HALF_WIDTH[r] = hw;
  const colStep = (2 * hw) / (CAPE_COLS - 1);
  HORIZ_REST[r] = colStep;
  HORIZ_BEND_REST[r] = colStep * 2;
}

const restXAt = (r: number, c: number): number => {
  const s = 1 - (2 * c) / (CAPE_COLS - 1); // +1 at Left (c=0) -> -1 at Right (c=6)
  return s * ROW_HALF_WIDTH[r];
};

const restZArch = (r: number, c: number): number => {
  const s = 1 - (2 * c) / (CAPE_COLS - 1);
  // Subtle shoulder curvature at top blending into natural pleated back drape
  const arch = (1 - s * s) * THREE.MathUtils.lerp(0.026, 0.042, r / (CAPE_ROWS - 1));
  return -0.156 - arch;
};

for (let r = 1; r < CAPE_ROWS; r++) {
  for (let c = 0; c < CAPE_COLS; c++) {
    const dx = restXAt(r, c) - restXAt(r - 1, c);
    const dz = restZArch(r, c) - restZArch(r - 1, c);
    VERT_REST[r * CAPE_COLS + c] = Math.hypot(dx, ROW_STEP_Y, dz);
    if (r >= 2) {
      const dx2 = restXAt(r, c) - restXAt(r - 2, c);
      const dz2 = restZArch(r, c) - restZArch(r - 2, c);
      VERT_BEND_REST[r * CAPE_COLS + c] = Math.hypot(dx2, ROW_STEP_Y * 2, dz2);
    }
  }
  for (let c = 0; c < CAPE_COLS - 1; c++) {
    const dx1 = restXAt(r, c + 1) - restXAt(r - 1, c);
    const dz1 = restZArch(r, c + 1) - restZArch(r - 1, c);
    DIAG_R_REST[r * (CAPE_COLS - 1) + c] = Math.hypot(dx1, ROW_STEP_Y, dz1);

    const dx2 = restXAt(r, c) - restXAt(r - 1, c + 1);
    const dz2 = restZArch(r, c) - restZArch(r - 1, c + 1);
    DIAG_L_REST[r * (CAPE_COLS - 1) + c] = Math.hypot(dx2, ROW_STEP_Y, dz2);
  }
}

// ============================================================================
// PROCEDURAL SAMURAI TEXTURES (KASA BAMBOO, TATTERED HAORI, KIMONO) & MATERIALS
// ============================================================================

let sharedKasaTex: THREE.Texture | null = null;
let sharedCloakTex: THREE.Texture | null = null;
let sharedCloakMat: THREE.MeshStandardMaterial | null = null;
let sharedHaoriYokeMat: THREE.MeshStandardMaterial | null = null;
let sharedScarfMat: THREE.MeshStandardMaterial | null = null;
let sharedScarfFoldMat: THREE.MeshStandardMaterial | null = null;

let sharedKimonoTex: THREE.Texture | null = null;
let sharedKimonoMat: THREE.MeshStandardMaterial | null = null;
let sharedInnerJubanMat: THREE.MeshStandardMaterial | null = null;
let sharedInnerShadowMat: THREE.MeshStandardMaterial | null = null;
let sharedLapelTrimMat: THREE.MeshStandardMaterial | null = null;
let sharedHaoriEdgeMat: THREE.MeshStandardMaterial | null = null;
let sharedObiMat: THREE.MeshStandardMaterial | null = null;
let sharedObiFoldMat: THREE.MeshStandardMaterial | null = null;
let sharedTassetClothMat: THREE.MeshStandardMaterial | null = null;
let sharedClaspSteelMat: THREE.MeshStandardMaterial | null = null;

let sharedSodePlateMat: THREE.MeshStandardMaterial | null = null;
let sharedKotePlateMat: THREE.MeshStandardMaterial | null = null;
let sharedSuneatePlateMat: THREE.MeshStandardMaterial | null = null;
let sharedArmorRidgeMat: THREE.MeshStandardMaterial | null = null;
let sharedArmorSubMat: THREE.MeshStandardMaterial | null = null;
let sharedArmorBackMat: THREE.MeshStandardMaterial | null = null;
let sharedLacingMat: THREE.MeshStandardMaterial | null = null;

function hash2D(x: number, y: number): number {
  let n = (x * 374761393 + y * 668265263) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/**
 * Procedural 512x512 Radial Woven Bamboo / Straw Ronin Kasa CanvasTexture:
 * - Polar UV layout centered at (0.5, 0.5) so 80 split-bamboo reed slats radiate cleanly from apex to rim
 * - Warm weathered bamboo base (#9c8862 = rgb(156, 136, 98)) with natural reed-to-reed tonal variation
 * - 5 concentric dark bamboo binding hoops (#5e4d32 = rgb(94, 77, 50)) with crisp diagonal cross-lashing ticks
 * - Subtle rain-weathered darkening near apex cap and outer rim wrap
 */
function getKasaTexture(): THREE.Texture {
  if (sharedKasaTex) return sharedKasaTex;

  if (typeof document === 'undefined') {
    const fallback = new THREE.DataTexture(new Uint8Array([156, 136, 98, 255]), 1, 1, THREE.RGBAFormat);
    fallback.colorSpace = THREE.SRGBColorSpace;
    fallback.needsUpdate = true;
    sharedKasaTex = fallback;
    return fallback;
  }

  const size = 512;
  const half = (size - 1) * 0.5;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const reedCount = 80;
  const ringPositions = [0.16, 0.34, 0.53, 0.72, 0.895];

  for (let y = 0; y < size; y++) {
    const dy = (y - half) / half;
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const rad = Math.min(1.05, Math.hypot(dx, dy));
      const ang = Math.atan2(dy, dx) + Math.PI; // 0 .. 2*PI

      // Radial split-bamboo reed index & intra-reed profile
      const reedFloat = (ang / (Math.PI * 2)) * reedCount;
      const reedIdx = Math.floor(reedFloat) % reedCount;
      const reedFrac = reedFloat - Math.floor(reedFloat); // 0..1 across single bamboo splint

      const reedTone = (hash2D(reedIdx, 19) - 0.5) * 18.0;
      const fiberStreak = (hash2D(reedIdx * 7 + Math.floor(reedFrac * 4), Math.floor(rad * 42)) - 0.5) * 9.0;
      const microNoise = (hash2D(x & 255, y & 255) - 0.5) * 6.0;

      // Rounded splint highlight in center of each reed, dark groove at splint edges
      const reedArch = Math.sin(reedFrac * Math.PI);
      const groove = reedFrac < 0.09 || reedFrac > 0.91 ? -19.0 : (reedArch - 0.55) * 11.0;

      // Base #9c8862 = rgb(156, 136, 98) with subtle weathered apex & outer brim patina
      const patina = (1 - Math.sin(Math.min(1, rad) * Math.PI) * 0.45) * -8.5 + 4.0;
      let r = 156 + reedTone + groove + patina + fiberStreak * 0.65;
      let g = 136 + reedTone * 0.88 + groove * 0.86 + patina * 0.88 + fiberStreak * 0.58;
      let b = 98 + reedTone * 0.66 + groove * 0.70 + patina * 0.72 + fiberStreak * 0.42;

      // Subtle fine concentric straw weft threads under the radial splints
      const fineWeft = Math.sin(rad * Math.PI * 64 + (reedIdx & 1) * Math.PI) * 3.2;
      r += fineWeft;
      g += fineWeft * 0.88;
      b += fineWeft * 0.65;

      // 5 Dark concentric woven binding hoops (#5e4d32 = rgb(94, 77, 50))
      for (let k = 0; k < ringPositions.length; k++) {
        const dRing = Math.abs(rad - ringPositions[k]);
        if (dRing < 0.022) {
          // Cross-lashing tie tick every reed
          const tieWave = Math.abs(reedFrac - 0.5) < 0.16 ? 9.0 : -4.0;
          const edgeKeyline = dRing > 0.016 ? -16.0 : 0.0;
          r = 94 + tieWave + edgeKeyline;
          g = 77 + tieWave * 0.82 + edgeKeyline * 0.85;
          b = 50 + tieWave * 0.58 + edgeKeyline * 0.70;
          break;
        }
      }

      // Outer rim binding wrap (rad >= 0.955) in deep weathered #463824
      if (rad >= 0.955) {
        const rimStripe = ((reedIdx + Math.floor(rad * 80)) & 1) === 0 ? 5 : -5;
        r = 72 + rimStripe;
        g = 57 + rimStripe * 0.8;
        b = 37 + rimStripe * 0.6;
      }

      const idx = (y * size + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(r + microNoise * 0.5)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(g + microNoise * 0.45)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b + microNoise * 0.35)));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  sharedKasaTex = tex;
  return tex;
}

/**
 * Deterministic jagged/tattered lower hem profile for the Samurai Haori Cloak (`u` in `[0, 1]`):
 * Returns the normalized top-down `vFromTop` coordinate (`0.75 .. 0.985`) where the fabric tears off,
 * forming dramatic 2003-Clone-Wars asymmetric ronin battle-shreds and V-notches!
 */
function sampleHaoriTatterCut(u: number): number {
  // Asymmetric jagged V-rips matching the whipping tattered coat-tail in the Samurai Jedi concept art
  const triA = Math.abs(((u * 5.0 + 0.12) % 1) * 2 - 1); // 5 primary pointed streamers
  const triB = Math.abs(((u * 11.0 + 0.37) % 1) * 2 - 1); // secondary sharp notches
  const triC = Math.abs(((u * 23.0 + 0.61) % 1) * 2 - 1); // fine frayed teeth

  // Deep dramatic battle rip notches around u ~ 0.23, 0.56, and 0.81
  const gash1 = Math.exp(-Math.pow((u - 0.23) / 0.052, 2)) * 0.125;
  const gash2 = Math.exp(-Math.pow((u - 0.57) / 0.044, 2)) * 0.105;
  const gash3 = Math.exp(-Math.pow((u - 0.82) / 0.048, 2)) * 0.115;

  // Outer corners sweep into sharp long trailing points
  const cornerDrop = Math.pow(Math.abs(u - 0.5) * 2, 2.2) * 0.045;

  const baseCut =
    0.815 +
    (triA - 0.35) * 0.115 +
    (triB - 0.45) * 0.046 +
    (triC - 0.5) * 0.018 +
    cornerDrop -
    gash1 -
    gash2 -
    gash3;

  return THREE.MathUtils.clamp(baseCut, 0.725, 0.988);
}

/**
 * Procedural 256x256 Weathered Dark Charcoal-Slate Samurai Haori Cloak CanvasTexture:
 * - Deep charcoal-slate raw tsumugi weave (#1e242e = rgb(30, 36, 46))
 * - Vertical combat pleat shading + subtle rain/ash weathering toward lower tail
 * - Subtle weathered smoke/ash trim (#465060 / #576374) & frayed char-ink keyline hugging the jagged hem
 * - Crisp alpha-cutout (`alphaTest: 0.45`) along jagged lower battle-shreds and side edge nicks!
 */
function getCloakTexture(): THREE.Texture {
  if (sharedCloakTex) return sharedCloakTex;

  if (typeof document === 'undefined') {
    const fallback = new THREE.DataTexture(
      new Uint8Array([
        30, 36, 46, 255,
        30, 36, 46, 255,
        70, 80, 96, 255,
        30, 36, 46, 255,
      ]),
      1,
      4,
      THREE.RGBAFormat,
    );
    fallback.colorSpace = THREE.SRGBColorSpace;
    fallback.needsUpdate = true;
    sharedCloakTex = fallback;
    return fallback;
  }

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Canvas y=0 -> UV v=1 (top shoulder), y=255 -> UV v=0 (bottom tattered hem)
  for (let y = 0; y < size; y++) {
    const vFromTop = y / (size - 1); // 0 at top shoulder, 1 at bottom hem
    const warpGrain = (hash2D(y & 255, 29) - 0.5) * 4.5;

    // Side-edge battle nicks on the lower 45% of the left & right cloak margins
    let sideCutLeft = 0.0;
    let sideCutRight = 1.0;
    if (vFromTop > 0.48) {
      const sv = (vFromTop - 0.48) / 0.52;
      const nickL = Math.max(0, Math.sin(sv * Math.PI * 7.5 + 0.6)) * 0.042 * sv;
      const nickR = Math.max(0, Math.sin(sv * Math.PI * 8.5 + 2.1)) * 0.044 * sv;
      sideCutLeft = nickL;
      sideCutRight = 1.0 - nickR;
    }

    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const idx = (y * size + x) * 4;

      const hemCut = sampleHaoriTatterCut(u);

      // Optional small battle-slash tear hole near lower left-center coat-tail (just like concept art!)
      const holeDx = (u - 0.34) / 0.032;
      const holeDy = (vFromTop - (hemCut - 0.075)) / 0.017;
      const holeDist = Math.hypot(holeDx + holeDy * 0.35, holeDy);

      const distToHem = hemCut - vFromTop;
      const distToSide = Math.min(u - sideCutLeft, sideCutRight - u);

      if (distToHem < 0 || distToSide < 0 || (vFromTop > 0.66 && holeDist < 0.88)) {
        // Cut out transparent pixel (RGB kept dark charcoal to prevent bilinear fringe halo)
        data[idx] = 18;
        data[idx + 1] = 22;
        data[idx + 2] = 28;
        data[idx + 3] = 0;
        continue;
      }

      const weftGrain = (hash2D(x & 255, 71) - 0.5) * 4.2;
      const microNoise = (hash2D(x & 255, y & 255) - 0.5) * 5.2;

      // Raw samurai haori slubbed twill weave around base #1e242e = rgb(30, 36, 46)
      const chevron = (((x >> 2) & 1) === 0 ? x + y : x - y) & 3;
      let r = 30;
      let g = 36;
      let b = 46;
      if (chevron === 0) {
        r = 23; g = 28; b = 37;
      } else if (chevron === 2) {
        r = 37; g = 44; b = 56;
      }

      // Dramatic vertical fold ridges + subtle downward smoke/rain ash weathering
      const pleat = Math.sin(u * Math.PI * 7) * 3.4;
      const ashGrad = Math.pow(Math.max(0, (vFromTop - 0.38) / 0.62), 1.65) * 11.5;
      r += pleat + ashGrad * 0.85;
      g += pleat + ashGrad * 0.94;
      b += pleat * 1.12 + ashGrad * 1.10;

      // Subtle weathered smoke/ash trim band (#495464) following the jagged lower contour
      const edgeMin = Math.min(distToHem, distToSide * 1.7, vFromTop > 0.66 ? (holeDist - 0.88) * 0.04 : 1);
      if (edgeMin < 0.011) {
        // Crisp 2003 Clone Wars dark ink keyline right along every tattered cutout edge!
        r = 15; g = 18; b = 24;
      } else if (distToHem >= 0.020 && distToHem <= 0.056) {
        // Weathered smoke/ash haori trim band & frayed vertical warp threads above the tears
        const fray = (hash2D(x & 255, 113) > 0.35 ? 1.0 : 0.45);
        const bandT = 1 - Math.abs(distToHem - 0.038) / 0.018;
        const ashLift = bandT * fray * 27.0;
        r += ashLift * 0.88;
        g += ashLift * 0.96;
        b += ashLift * 1.10;
      } else if (distToSide < 0.032) {
        // Subtle ash-slate side-hem piping
        r += 14; g += 16; b += 20;
      }

      const delta = warpGrain * 0.45 + weftGrain * 0.45 + microNoise * 0.62;
      data[idx] = Math.max(0, Math.min(255, Math.round(r + delta)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(g + delta)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b + delta)));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  sharedCloakTex = tex;
  return tex;
}

function getCloakMaterials() {
  if (!sharedCloakMat) {
    const mat = new THREE.MeshStandardMaterial({
      map: getCloakTexture(),
      roughness: 0.86,
      metalness: 0.04,
      side: THREE.DoubleSide,
      alphaTest: 0.45,
    });
    // Tint inner lining (!gl_FrontFacing) to a deep shadowy slate-ash interior while keeping cel bands
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (!gl_FrontFacing) {
          diffuseColor.rgb = mix(diffuseColor.rgb * 0.72, vec3(0.135, 0.160, 0.205), 0.74);
        }`,
      );
    };
    mat.customProgramCacheKey = () => 'samurai-jedi-haori-cloak-twosided-v2';
    sharedCloakMat = mat;
  }
  if (!sharedHaoriYokeMat) {
    sharedHaoriYokeMat = toonMat(0x1e242e);
  }
  if (!sharedScarfMat) {
    sharedScarfMat = toonMat(0x3a2c2b);
  }
  if (!sharedScarfFoldMat) {
    sharedScarfFoldMat = toonMat(0x271d1c);
  }
  return {
    cloakMat: sharedCloakMat,
    haoriYokeMat: sharedHaoriYokeMat,
    scarfMat: sharedScarfMat,
    scarfFoldMat: sharedScarfFoldMat,
  };
}

/**
 * Procedural 256x256 Deep Charcoal-Slate Samurai Kimono / Kosode CanvasTexture (#242a34 base):
 * - Traditional slubbed hemp/silk samurai kimono crosshatch weave
 * - Subtle diagonal drape folds & #161a22 felled side-seam channels
 */
function getKimonoTexture(): THREE.Texture {
  if (sharedKimonoTex) return sharedKimonoTex;

  if (typeof document === 'undefined') {
    const fallback = new THREE.DataTexture(new Uint8Array([36, 42, 52, 255]), 1, 1, THREE.RGBAFormat);
    fallback.wrapS = THREE.RepeatWrapping;
    fallback.wrapT = THREE.RepeatWrapping;
    fallback.colorSpace = THREE.SRGBColorSpace;
    fallback.needsUpdate = true;
    sharedKimonoTex = fallback;
    return fallback;
  }

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Base #242a34 = rgb(36, 42, 52)
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const warpSlub = (hash2D(y & 255, 41) - 0.5) * 4.8;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const weftSlub = (hash2D(x & 255, 89) - 0.5) * 4.4;
      const microNoise = (hash2D(x & 255, y & 255) - 0.5) * 5.0;

      // Crisp samurai tsumugi slub crosshatch weave
      const twillA = (x + y * 2) & 3;
      const basket = ((x >> 1) ^ (y >> 1)) & 1;
      let r = 36;
      let g = 42;
      let b = 52;
      if (twillA === 0) {
        r = 29; g = 34; b = 43; // #1d222b deep weave groove
      } else if (twillA === 2) {
        r = 44; g = 51; b = 63; // #2c333f raised slate thread
      } else if (basket === 1) {
        r = 39; g = 45; b = 56;
      }

      // Subtle kimono cloth fold waves & upper chest highlight
      const panelWave = Math.sin(u * Math.PI * 8) * 2.4;
      const upperSheen = (1 - v) * 2.2;
      r += panelWave + upperSheen * 0.8;
      g += panelWave + upperSheen * 0.9;
      b += panelWave * 1.1 + upperSheen;

      // Tailored side-seam channels around u = 0/1 (left +X) and u = 0.5 (right -X)
      const seamDistA = Math.min(x, size - x);
      const seamDistB = Math.abs(x - (size >> 1));
      const seamDist = Math.min(seamDistA, seamDistB);
      let seamDelta = 0;
      if (seamDist <= 1) {
        seamDelta = -10;
      } else if (seamDist === 4 && ((y >> 2) & 1) === 0) {
        seamDelta = 6; // subtle hand-sewn sashiko stitch tick
      }

      const delta = warpSlub * 0.45 + weftSlub * 0.45 + microNoise * 0.58 + seamDelta;
      const idx = (y * size + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(r + delta)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(g + delta)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b + delta)));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  sharedKimonoTex = tex;
  return tex;
}

function getKimonoMaterials() {
  if (!sharedKimonoMat) {
    sharedKimonoMat = new THREE.MeshStandardMaterial({
      map: getKimonoTexture(),
      roughness: 0.82,
      metalness: 0.05,
    });
  }
  if (!sharedInnerJubanMat) {
    sharedInnerJubanMat = toonMat(0x4a5566); // Slate-grey inner under-kimono collar
  }
  if (!sharedInnerShadowMat) {
    sharedInnerShadowMat = toonMat(0x2d3542);
  }
  if (!sharedLapelTrimMat) {
    sharedLapelTrimMat = toonMat(0x394250); // #394250 cross-collar samurai kimono eri trim
  }
  if (!sharedHaoriEdgeMat) {
    sharedHaoriEdgeMat = toonMat(0x181d25); // Deep dark outer haori lapel edging & frayed sleeve hem
  }
  if (!sharedObiMat) {
    sharedObiMat = toonMat(0x1c2129); // #1c2129 thick tied obi waist sash
  }
  if (!sharedObiFoldMat) {
    sharedObiFoldMat = toonMat(0x28303c); // Subtle upper cloth pleat fold on obi sash
  }
  if (!sharedTassetClothMat) {
    sharedTassetClothMat = toonMat(0x29313d); // Weathered charcoal-slate tattered front tasset skirt
  }
  if (!sharedClaspSteelMat) {
    sharedClaspSteelMat = toonMat(0x788698); // Brushed samurai steel obi clasp
  }
  return {
    kimonoMat: sharedKimonoMat,
    innerJubanMat: sharedInnerJubanMat,
    innerShadowMat: sharedInnerShadowMat,
    lapelTrimMat: sharedLapelTrimMat,
    haoriEdgeMat: sharedHaoriEdgeMat,
    obiMat: sharedObiMat,
    obiFoldMat: sharedObiFoldMat,
    tassetClothMat: sharedTassetClothMat,
    claspSteelMat: sharedClaspSteelMat,
  };
}

function getSamuraiArmorMaterials() {
  if (!sharedSodePlateMat) {
    sharedSodePlateMat = toonMat(0x586270); // #586270 Sode shoulder pauldron & Kusazuri tasset plates
  }
  if (!sharedKotePlateMat) {
    sharedKotePlateMat = toonMat(0x647080); // #647080 Kote forearm bracers
  }
  if (!sharedSuneatePlateMat) {
    sharedSuneatePlateMat = toonMat(0x667282); // #667282 Suneate shin greaves & angular knee guards
  }
  if (!sharedArmorRidgeMat) {
    sharedArmorRidgeMat = toonMat(0x7e8c9e); // Crisp metallic bevel ridge & crest accent
  }
  if (!sharedArmorSubMat) {
    sharedArmorSubMat = toonMat(0x46505e); // Articulated side splints & secondary armor trim
  }
  if (!sharedArmorBackMat) {
    sharedArmorBackMat = toonMat(0x1b2029); // Dark armored under-liner & gauntlet sleeve
  }
  if (!sharedLacingMat) {
    sharedLacingMat = toonMat(0x1a1f28); // #1a1f28 Odoshi armor lacing cords & calf/wrist straps
  }
  return {
    sodePlateMat: sharedSodePlateMat,
    kotePlateMat: sharedKotePlateMat,
    suneatePlateMat: sharedSuneatePlateMat,
    armorRidgeMat: sharedArmorRidgeMat,
    armorSubMat: sharedArmorSubMat,
    armorBackMat: sharedArmorBackMat,
    lacingMat: sharedLacingMat,
  };
}

// ============================================================================
// KIMONO, OBI, TATTERED TASSET & 3/4 SLEEVE PRECOMPUTED TOPOLOGY CONSTANTS
// ============================================================================

const TUNIC_SEGS = 28;
const TUNIC_COLS = TUNIC_SEGS + 1;
const TUNIC_ROWS = 11;
const TUNIC_VERTS = TUNIC_ROWS * TUNIC_COLS;

const COLLAR_UNDER_ROWS = 6;
const COLLAR_UNDER_COLS = 9;
const COLLAR_UNDER_VERTS = COLLAR_UNDER_ROWS * COLLAR_UNDER_COLS;

const COLLAR_BAND_STATIONS = 10;
const COLLAR_BAND_COLS = 4;
const COLLAR_BAND_VERTS = COLLAR_BAND_STATIONS * COLLAR_BAND_COLS;

const LAPEL_STATIONS = 14;
const LAPEL_COLS = 4;
const LAPEL_VERTS = LAPEL_STATIONS * LAPEL_COLS;

const HAORI_LAPEL_STATIONS = 12;
const HAORI_LAPEL_VERTS = HAORI_LAPEL_STATIONS * 4;

const OBI_ROWS = 8;
const OBI_VERTS = OBI_ROWS * TUNIC_COLS;

const OBI_FOLD_STATIONS = 19;
const OBI_FOLD_COLS = 4;
const OBI_FOLD_VERTS = OBI_FOLD_STATIONS * OBI_FOLD_COLS;

const TASSET_ROWS = 7;
const TASSET_COLS = 9;
const TASSET_SIDE_VERTS = TASSET_ROWS * TASSET_COLS;
const TASSET_VERTS = TASSET_SIDE_VERTS * 2; // Water-tight front + back cloth slab (126 verts)

// Precomputed jagged bottom hem length multipliers across the 9 columns of the front tattered tasset
const TASSET_HEM_PROFILE = [0.70, 0.94, 0.77, 1.04, 0.81, 0.99, 0.74, 0.91, 0.66] as const;

const SLEEVE_SEGS = 20;
const SLEEVE_COLS = SLEEVE_SEGS + 1;
const SLEEVE_ROWS = 9;
const SLEEVE_VERTS = SLEEVE_ROWS * SLEEVE_COLS;

const CUFF_ROWS = 5;
const CUFF_VERTS = CUFF_ROWS * SLEEVE_COLS;

const TUNIC_COS = new Float32Array(TUNIC_COLS);
const TUNIC_SIN = new Float32Array(TUNIC_COLS);
const TUNIC_POW_X = new Float32Array(TUNIC_COLS);
const TUNIC_POW_Z = new Float32Array(TUNIC_COLS);
for (let j = 0; j < TUNIC_COLS; j++) {
  const a = (j / TUNIC_SEGS) * Math.PI * 2;
  const c = Math.cos(a);
  const s = Math.sin(a);
  TUNIC_COS[j] = c;
  TUNIC_SIN[j] = s;
  TUNIC_POW_X[j] = Math.sign(c) * Math.pow(Math.abs(c), 0.80);
  TUNIC_POW_Z[j] = Math.sign(s) * Math.pow(Math.abs(s), 0.82);
}

const SLEEVE_COS = new Float32Array(SLEEVE_COLS);
const SLEEVE_SIN = new Float32Array(SLEEVE_COLS);
// Deterministic 5-peak tattered cloth hem extension around the 3/4 kimono sleeve opening
const SLEEVE_TATTER_EXT = new Float32Array(SLEEVE_COLS);
for (let j = 0; j < SLEEVE_COLS; j++) {
  const u = j / SLEEVE_SEGS;
  const a = u * Math.PI * 2;
  SLEEVE_COS[j] = Math.cos(a);
  SLEEVE_SIN[j] = Math.sin(a);
  // Sharp jagged ronin sleeve points (longer drape on lower/outer side of sleeve)
  const saw5 = Math.abs(((u * 5.0 + 0.15) % 1) * 2 - 1);
  const saw9 = Math.abs(((u * 9.0 + 0.40) % 1) * 2 - 1);
  const drapeBias = (1 - Math.sin(a)) * 0.022;
  SLEEVE_TATTER_EXT[j] = (saw5 - 0.35) * 0.088 + (saw9 - 0.5) * 0.028 + drapeBias;
}

function buildGridIndices(rows: number, cols: number, flipWinding = false): number[] {
  const idx: number[] = [];
  const segs = cols - 1;
  for (let r = 0; r < rows - 1; r++) {
    const rA = r * cols;
    const rB = (r + 1) * cols;
    for (let j = 0; j < segs; j++) {
      const v00 = rA + j;
      const v01 = v00 + 1;
      const v10 = rB + j;
      const v11 = v10 + 1;
      if (flipWinding) {
        idx.push(v00, v01, v11, v00, v11, v10);
      } else {
        idx.push(v00, v10, v11, v00, v11, v01);
      }
    }
  }
  return idx;
}

/**
 * Builds water-tight triangle indices for a 2-sided cloth slab (`rows` top->bottom `-Y`,
 * `cols` Left `+X` -> Right `-X`, front layer `+Z` at `0..N-1`, back layer `-Z` at `N..2N-1`),
 * ensuring outward CCW normals on front, back, and all 4 stitched edges for `addInkOutline`!
 */
function buildClosedClothSlabIndices(rows: number, cols: number): number[] {
  const n = rows * cols;
  const idx = buildGridIndices(rows, cols, true); // Front (+Z outward)
  const backIdx = buildGridIndices(rows, cols, false); // Back (-Z outward)
  for (let i = 0; i < backIdx.length; i++) {
    idx.push(backIdx[i] + n);
  }
  // Top edge (r = 0, +Y outward) & Bottom jagged edge (r = rows - 1, -Y outward)
  const botOff = (rows - 1) * cols;
  for (let c = 0; c < cols - 1; c++) {
    const t0 = c;
    const t1 = c + 1;
    idx.push(t0, t0 + n, t1 + n, t0, t1 + n, t1);

    const b0 = botOff + c;
    const b1 = b0 + 1;
    idx.push(b0, b1, b1 + n, b0, b1 + n, b0 + n);
  }
  // Left edge (c = 0, +X outward) & Right edge (c = cols - 1, -X outward)
  for (let r = 0; r < rows - 1; r++) {
    const l0 = r * cols;
    const l1 = (r + 1) * cols;
    idx.push(l0, l1, l1 + n, l0, l1 + n, l0 + n);

    const r0 = r * cols + (cols - 1);
    const r1 = (r + 1) * cols + (cols - 1);
    idx.push(r0, r0 + n, r1 + n, r0, r1 + n, r1);
  }
  return idx;
}

function createDynamicMesh(
  vertCount: number,
  indices: number[],
  uvs: Float32Array | null,
  mat: THREE.Material,
  outlineScale = 0,
): {
  mesh: THREE.Mesh;
  geo: THREE.BufferGeometry;
  posAttr: THREE.BufferAttribute;
  buf: Float32Array;
} {
  const buf = new Float32Array(vertCount * 3);
  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(buf, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  if (uvs) {
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
  geo.setIndex(indices);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.95);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  if (outlineScale > 1.0) {
    const outline = addInkOutline(mesh, outlineScale);
    outline.frustumCulled = false;
  }
  return { mesh, geo, posAttr, buf };
}

// ============================================================================
// GEOMETRY HELPERS (2003 CLONE WARS CEL-SHADED SAMURAI ARMOR & HELMET SCULPTING)
// ============================================================================

interface HelmetRingSpec {
  y: number;
  rx: number;
  rzFront: number;
  rzBack: number;
  zShift: number;
  powX?: number;
  powZ?: number;
  cheekFlare?: number; // extra lateral flare on lower cheek quadrants
  chinWedge?: number; // angular forward mandible projection around front centerline
}

function sampleHelmetRing(
  angle: number,
  spec: HelmetRingSpec,
  out: THREE.Vector3,
): THREE.Vector3 {
  const c = Math.cos(angle); // +1 left (+X), -1 right (-X)
  const s = Math.sin(angle); // +1 front (+Z), -1 back (-Z)
  const px = spec.powX ?? 0.92;
  const pz = spec.powZ ?? 0.92;

  let sx = Math.sign(c) * Math.pow(Math.abs(c), px);
  const sz = Math.sign(s) * Math.pow(Math.abs(s), pz);

  let rx = spec.rx;
  if (spec.cheekFlare) {
    // Vocoder / jaw guard lateral flare concentrated on the mid-to-front side cheeks
    const sideWeight = Math.pow(Math.abs(c), 1.35) * Math.max(0, 0.65 + 0.35 * s);
    rx += spec.cheekFlare * sideWeight;
  }

  const rz = s >= 0 ? spec.rzFront : spec.rzBack;
  let z = rz * sz + spec.zShift;

  if (spec.chinWedge && s > 0) {
    // Crisp Tartakovsky angular forward mandible ridge near front (+Z)
    const frontPeak = Math.pow(s, 2.4);
    z += spec.chinWedge * frontPeak;
    // Slight angular facet taper on sides of chin
    sx *= 1 - 0.05 * frontPeak;
  }

  return out.set(rx * sx, spec.y, z);
}

function buildLoftedHelmetGeometry(rings: HelmetRingSpec[], segs = 32): THREE.BufferGeometry {
  const cols = segs + 1;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const pt = new THREE.Vector3();

  for (let r = 0; r < rings.length; r++) {
    const spec = rings[r];
    const v = r / (rings.length - 1);
    for (let j = 0; j <= segs; j++) {
      const u = j / segs;
      const angle = u * Math.PI * 2;
      sampleHelmetRing(angle, spec, pt);
      pos.push(pt.x, pt.y, pt.z);
      uvs.push(u, v);
    }
  }

  // Note: As angle increases 0 -> PI/2 (+X -> +Z) and rings proceed bottom -> top (+Y),
  // (v00, v10, v11) & (v00, v11, v01) produce outward-pointing CCW normals!
  for (let r = 0; r < rings.length - 1; r++) {
    for (let j = 0; j < segs; j++) {
      const v00 = r * cols + j;
      const v01 = v00 + 1;
      const v10 = (r + 1) * cols + j;
      const v11 = v10 + 1;
      idx.push(v00, v10, v11, v00, v11, v01);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a water-tight, centroid-centered 3D curved beveled samurai armor plate spanning
 * `yBot -> yTop` (`+Y`) and `angStart -> angEnd` (`angEnd > angStart`, in the X-Z plane where
 * `angle = 0` is `+X` and `angle = PI/2` is `+Z`), with outward CCW normals on all 6 faces!
 * Returns `{ geo, center }` so the caller can position the `Mesh` at `center` and apply `addInkOutline`
 * with symmetric 3D expansion and zero front-face bleed!
 */
interface ArcPlateOptions {
  yBot: number;
  yTop: number;
  angStart: number; // radians (must be < angEnd)
  angEnd: number; // radians
  rxBot: number;
  rxTop: number;
  rzBot: number;
  rzTop: number;
  thickness: number;
  rows?: number;
  cols?: number;
  crestPeak?: number; // extra radial ridge peak along mid-angle (V-crested shin/forearm/knee armor)
  cornerDrop?: number; // subtle downward samurai curve at center vs corners
  bottomTaper?: number; // angular narrowing toward bottom (0..0.45)
  zOffsetBot?: number;
  zOffsetTop?: number;
}

function buildSolidArcPlateGeometry(opts: ArcPlateOptions): {
  geo: THREE.BufferGeometry;
  center: THREE.Vector3;
} {
  const rows = opts.rows ?? 5;
  const cols = opts.cols ?? 11;
  const nSide = rows * cols;
  const pos = new Float32Array(nSide * 2 * 3);

  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  const totalVerts = nSide * 2;

  for (let r = 0; r < rows; r++) {
    const tr = r / (rows - 1); // 0 = bottom -> 1 = top
    const taper = (opts.bottomTaper ?? 0) * (1 - tr);
    const a0 = THREE.MathUtils.lerp(opts.angStart, (opts.angStart + opts.angEnd) * 0.5, taper);
    const a1 = THREE.MathUtils.lerp(opts.angEnd, (opts.angStart + opts.angEnd) * 0.5, taper);
    const rx = THREE.MathUtils.lerp(opts.rxBot, opts.rxTop, tr);
    const rz = THREE.MathUtils.lerp(opts.rzBot, opts.rzTop, tr);
    const zOff = THREE.MathUtils.lerp(opts.zOffsetBot ?? 0, opts.zOffsetTop ?? 0, tr);
    const baseY = THREE.MathUtils.lerp(opts.yBot, opts.yTop, tr);

    // Subtle beveled edge chamfer at top/bottom rows
    const rowBevel = (r === 0 || r === rows - 1) && rows >= 4 ? -opts.thickness * 0.22 : 0;

    for (let c = 0; c < cols; c++) {
      const tc = c / (cols - 1); // 0..1 across plate arc
      const ang = THREE.MathUtils.lerp(a0, a1, tc);
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);

      const midProfile = 1 - Math.abs(tc * 2 - 1); // 1 at center spine, 0 at outer lateral edges
      const crest = (opts.crestPeak ?? 0) * Math.pow(midProfile, 1.35);
      const colBevel = (c === 0 || c === cols - 1) && cols >= 5 ? -opts.thickness * 0.24 : 0;
      const yArch = (opts.cornerDrop ?? 0) * (1 - Math.pow(tc * 2 - 1, 2));

      const outRx = rx + crest + rowBevel + colBevel;
      const outRz = rz + crest + rowBevel + colBevel;
      const inRx = Math.max(0.008, rx - opts.thickness + crest * 0.45);
      const inRz = Math.max(0.008, rz - opts.thickness + crest * 0.45);

      const y = baseY - yArch;
      const ox = outRx * ca;
      const oz = outRz * sa + zOff;
      const ix = inRx * ca;
      const iz = inRz * sa + zOff;

      const vOut = (r * cols + c) * 3;
      pos[vOut] = ox;
      pos[vOut + 1] = y;
      pos[vOut + 2] = oz;

      const vIn = (nSide + r * cols + c) * 3;
      pos[vIn] = ix;
      pos[vIn + 1] = y;
      pos[vIn + 2] = iz;

      sumX += ox + ix;
      sumY += y + y;
      sumZ += oz + iz;
    }
  }

  const center = new THREE.Vector3(sumX / totalVerts, sumY / totalVerts, sumZ / totalVerts);
  for (let i = 0; i < totalVerts; i++) {
    const o = i * 3;
    pos[o] -= center.x;
    pos[o + 1] -= center.y;
    pos[o + 2] -= center.z;
  }

  // Outer surface (0..nSide-1): r bottom->top (+Y), c increasing angle -> flipWinding=false gives outward CCW!
  const idx = buildGridIndices(rows, cols, false);
  // Inner surface (nSide..2*nSide-1): flipWinding=true gives inward-facing CCW!
  const innerIdx = buildGridIndices(rows, cols, true);
  for (let i = 0; i < innerIdx.length; i++) {
    idx.push(innerIdx[i] + nSide);
  }

  // Top wall (r = rows - 1, +Y outward) & Bottom wall (r = 0, -Y outward)
  const topRow = (rows - 1) * cols;
  for (let c = 0; c < cols - 1; c++) {
    const vt0 = topRow + c;
    const vt1 = vt0 + 1;
    const wt0 = vt0 + nSide;
    const wt1 = vt1 + nSide;
    idx.push(vt0, wt0, wt1, vt0, wt1, vt1);

    const vb0 = c;
    const vb1 = c + 1;
    const wb0 = vb0 + nSide;
    const wb1 = vb1 + nSide;
    idx.push(vb0, vb1, wb1, vb0, wb1, wb0);
  }

  // Start-angle wall (c = 0) & End-angle wall (c = cols - 1)
  for (let r = 0; r < rows - 1; r++) {
    const vs0 = r * cols;
    const vs1 = (r + 1) * cols;
    const ws0 = vs0 + nSide;
    const ws1 = vs1 + nSide;
    idx.push(vs0, ws0, ws1, vs0, ws1, vs1);

    const ve0 = r * cols + (cols - 1);
    const ve1 = (r + 1) * cols + (cols - 1);
    const we0 = ve0 + nSide;
    const we1 = ve1 + nSide;
    idx.push(ve0, ve1, we1, ve0, we1, we0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return { geo, center };
}

function makeSolidPlateMesh(
  opts: ArcPlateOptions,
  mat: THREE.Material,
  outlineScale = 1.045,
): THREE.Mesh {
  const { geo, center } = buildSolidArcPlateGeometry(opts);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(center);
  if (outlineScale > 1.0) {
    addInkOutline(mesh, outlineScale);
  }
  return mesh;
}

/**
 * Builds the closed 3D Woven Bamboo Conical Ronin Kasa Hat geometry (`radius = 0.342 m`, `height = 0.142 m`)
 * with polar UVs mapped to `getKasaTexture()` and origin chosen between upper & lower apex so
 * `addInkOutline(mesh, 1.025)` produces a bold 2003-Clone-Wars ink silhouette with zero BackSide bleed!
 */
function buildKasaConeGeometry(radius = 0.342, height = 0.142): THREE.BufferGeometry {
  const radialRings = 9;
  const segs = 48;
  const cols = segs + 1;
  const ringVerts = radialRings * cols;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  // Upper bamboo outer slope: y_top(t) from +0.030 at apex (t=0) down to -0.112 at rim (t=1) => 0.142 m height
  for (let r = 0; r < radialRings; r++) {
    const t = r / (radialRings - 1); // 0 at apex -> 1 at outer rim
    const rad = Math.max(0.0025, t * radius);
    // Slight traditional sandogasa convex bamboo arch
    const yTop = 0.030 - height * Math.pow(t, 1.12);
    const uvR = t * 0.492;

    for (let j = 0; j <= segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      pos.push(rad * ca, yTop, rad * sa);
      uvs.push(0.5 + uvR * ca, 0.5 + uvR * sa);
    }
  }

  // Lower bamboo inner underside: y_bot(t) from -0.014 at inner crown down to -0.123 at rim
  for (let r = 0; r < radialRings; r++) {
    const t = r / (radialRings - 1);
    const rad = Math.max(0.0025, t * (radius - 0.003));
    const yBot = -0.014 - (height - 0.033) * Math.pow(t, 1.05);
    const uvR = t * 0.488;

    for (let j = 0; j <= segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      pos.push(rad * ca, yBot, rad * sa);
      uvs.push(0.5 + uvR * ca, 0.5 + uvR * sa);
    }
  }

  // Upper cone triangles: r goes outward (+rad, -y), j increases angle 0..2PI (+X -> +Z).
  // At a=0 (+X): dr = (+1, -0.4, 0), dj = (0, 0, +1). dj x dr = (+0.4, +1, 0) = UPWARD/OUTWARD!
  // (v00, v01, v11) & (v00, v11, v10) has cross (v01-v00)x(v11-v00) = dj x dr = +Y outward!
  for (let r = 0; r < radialRings - 1; r++) {
    for (let j = 0; j < segs; j++) {
      const v00 = r * cols + j;
      const v01 = v00 + 1;
      const v10 = (r + 1) * cols + j;
      const v11 = v10 + 1;
      idx.push(v00, v01, v11, v00, v11, v10);
    }
  }

  // Lower inner cone triangles: opposite winding -> DOWNWARD/INWARD exterior normals!
  for (let r = 0; r < radialRings - 1; r++) {
    for (let j = 0; j < segs; j++) {
      const w00 = ringVerts + r * cols + j;
      const w01 = w00 + 1;
      const w10 = ringVerts + (r + 1) * cols + j;
      const w11 = w10 + 1;
      idx.push(w00, w10, w11, w00, w11, w01);
    }
  }

  // Stitch outer brim lip between upper rim (r = radialRings - 1) and lower rim
  const topRim = (radialRings - 1) * cols;
  const botRim = ringVerts + (radialRings - 1) * cols;
  for (let j = 0; j < segs; j++) {
    const t0 = topRim + j;
    const t1 = t0 + 1;
    const b0 = botRim + j;
    const b1 = b0 + 1;
    // At a=0 (+X): t1-t0 is +Z, b0-t0 is -Y. (+Z) x (-Y) = (0,0,1)x(0,-1,0) = (+1,0,0) = +X OUTWARD!
    idx.push(t0, t1, b1, t0, b1, b0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a fierce angular 2003-Clone-Wars glowing cyan Samurai Jedi eye lens (`sideSign`: +1 Left, -1 Right)
 * contoured seamlessly onto the dark recessed cyber-samurai faceplate beneath the kasa brim.
 */
function buildSamuraiEyeGeometry(sideSign: 1 | -1, expand = 0, zLift = 0.0032): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];

  const frontZAt = (x: number): number => {
    const rx = 0.114;
    const rz = 0.133;
    const nx = Math.min(0.96, Math.abs(x) / rx);
    return rz * Math.pow(Math.max(0, 1 - Math.pow(nx, 2.0)), 0.48) + zLift;
  };

  // 5 stations from sharp inner nasal scowl tip outward to swept-up lateral temple corner
  const stations = [
    { xAbs: Math.max(0.011, 0.017 - expand * 0.8), yTop: 0.0155 + expand * 0.7, yBot: 0.0085 - expand * 0.7 },
    { xAbs: 0.030, yTop: 0.0205 + expand, yBot: 0.0068 - expand },
    { xAbs: 0.048, yTop: 0.0250 + expand, yBot: 0.0092 - expand },
    { xAbs: 0.064, yTop: 0.0282 + expand, yBot: 0.0150 - expand },
    { xAbs: 0.076 + expand * 0.9, yTop: 0.0298 + expand * 0.6, yBot: 0.0235 - expand * 0.6 },
  ];

  // Order stations left (+X) -> right (-X) so triangle winding always faces +Z!
  const ordered = sideSign === 1 ? [...stations].reverse() : stations;
  for (const st of ordered) {
    const x = sideSign * st.xAbs;
    pos.push(x, st.yTop, frontZAt(x));
    pos.push(x, st.yBot, frontZAt(x));
  }

  for (let i = 0; i < ordered.length - 1; i++) {
    const v00 = i * 2;
    const v10 = v00 + 1;
    const v01 = (i + 1) * 2;
    const v11 = v01 + 1;
    idx.push(v00, v01, v11, v00, v11, v10);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a single Stormtrooper eye lens (preserved 100% for enemy `buildStormtrooperHelmet()`).
 */
function buildStormtrooperLensGeometry(sideSign: 1 | -1, expand = 0, zLift = 0.0028): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];

  const frontZAt = (x: number): number => {
    const rx = 0.122;
    const rz = 0.141;
    const nx = Math.min(0.97, Math.abs(x) / rx);
    return rz * Math.pow(Math.max(0, 1 - Math.pow(nx, 2.0)), 0.48) + zLift;
  };

  // 5 horizontal stations from inner nose bridge outward to temple corner
  const stations = [
    { u: 0.0, xAbs: 0.017 - expand * 0.7, yTop: 0.022 + expand, yBot: 0.007 - expand },
    { u: 0.25, xAbs: 0.033, yTop: 0.0285 + expand, yBot: 0.0025 - expand },
    { u: 0.55, xAbs: 0.056, yTop: 0.0335 + expand, yBot: 0.0020 - expand },
    { u: 0.82, xAbs: 0.078, yTop: 0.0330 + expand, yBot: 0.0085 - expand },
    { u: 1.0, xAbs: 0.092 + expand, yTop: 0.0275 + expand * 0.5, yBot: 0.0165 - expand * 0.5 },
  ];

  // Order stations left (+X) -> right (-X) so triangle winding always faces +Z!
  const ordered = sideSign === 1 ? [...stations].reverse() : stations;
  for (const st of ordered) {
    const x = sideSign * st.xAbs;
    pos.push(x, st.yTop, frontZAt(x));
    pos.push(x, st.yBot, frontZAt(x));
  }

  for (let i = 0; i < ordered.length - 1; i++) {
    const v00 = i * 2;
    const v10 = v00 + 1;
    const v01 = (i + 1) * 2;
    const v11 = v01 + 1;
    idx.push(v00, v01, v11, v00, v11, v10);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Curved horizontal brow trim band hugging the front & temple brow shelf (+Z).
 */
function buildBrowBandGeometry(
  halfSpanX: number,
  yBot: number,
  yTop: number,
  rxShell: number,
  rzShell: number,
  zLift = 0.0035,
): THREE.BufferGeometry {
  const cols = 13;
  const pos: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i < cols; i++) {
    const u = i / (cols - 1);
    const x = THREE.MathUtils.lerp(halfSpanX, -halfSpanX, u);
    const nx = Math.min(0.98, Math.abs(x) / rxShell);
    const z = rzShell * Math.pow(Math.max(0, 1 - Math.pow(nx, 2.0)), 0.48) + zLift;
    pos.push(x, yTop, z - 0.0015);
    pos.push(x, yBot, z);
  }

  for (let i = 0; i < cols - 1; i++) {
    const v00 = i * 2;
    const v10 = v00 + 1;
    const v01 = (i + 1) * 2;
    const v11 = v01 + 1;
    idx.push(v00, v01, v11, v00, v11, v10);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Downturned trapezoidal Stormtrooper frown grille molded onto the front muzzle (+Z).
 */
function buildStormtrooperFrownGeometry(): THREE.BufferGeometry {
  const cols = 9;
  const maxX = 0.064;
  const pos: number[] = [];
  const idx: number[] = [];

  const frontZ = (x: number) => {
    const nx = Math.min(0.95, Math.abs(x) / 0.128);
    return 0.142 * Math.pow(Math.max(0, 1 - nx * nx), 0.5) + 0.005;
  };

  for (let i = 0; i < cols; i++) {
    const u = i / (cols - 1);
    const x = THREE.MathUtils.lerp(maxX, -maxX, u);
    const ax = Math.abs(x) / maxX;
    // Iconic Stormtrooper frown arch: peaked at center (-0.024..-0.040), drooping downward at corners (-0.043..-0.060)
    const archDrop = Math.pow(ax, 1.45) * 0.021;
    const taper = ax > 0.8 ? ((ax - 0.8) / 0.2) * 0.005 : 0;
    const yTop = -0.023 - archDrop - taper * 0.5;
    const yBot = -0.041 - archDrop * 1.05 + taper;
    const z = frontZ(x);
    pos.push(x, yTop, z);
    pos.push(x, yBot, z - 0.001);
  }

  for (let i = 0; i < cols - 1; i++) {
    const v00 = i * 2;
    const v10 = v00 + 1;
    const v01 = (i + 1) * 2;
    const v11 = v01 + 1;
    idx.push(v00, v01, v11, v00, v11, v10);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted Wrapped Dark Crimson-Brown Neck Scarf / Cowl (`#3a2c2b`) + Charcoal Haori Shoulder Yoke
 * draping cleanly over the lower throat, clavicles, sternum V-notch, and upper back (`spine[2]`).
 */
function buildScarfCowlGeometry(): THREE.BufferGeometry {
  const segs = 32;
  const cols = segs + 1;
  const pos: number[] = [];
  const idx: number[] = [];

  // Layered ronin neck scarf cowl sweeping from upper throat collar -> coiled mid-fold -> draped front V-triangle
  const ringDefs = [
    { rx: 0.098, rzF: 0.088, rzB: 0.098, yBase: 0.072, frontDrop: 0.012, backLift: 0.018 },
    { rx: 0.118, rzF: 0.106, rzB: 0.114, yBase: 0.076, frontDrop: 0.016, backLift: 0.020 },
    { rx: 0.136, rzF: 0.126, rzB: 0.128, yBase: 0.052, frontDrop: 0.032, backLift: 0.012 },
    { rx: 0.156, rzF: 0.146, rzB: 0.144, yBase: 0.026, frontDrop: 0.058, backLift: 0.004 },
    { rx: 0.172, rzF: 0.160, rzB: 0.158, yBase: -0.004, frontDrop: 0.082, backLift: -0.004 },
    { rx: 0.146, rzF: 0.136, rzB: 0.138, yBase: -0.012, frontDrop: 0.078, backLift: -0.006 },
  ] as const;

  for (let r = 0; r < ringDefs.length; r++) {
    const rd = ringDefs[r];
    for (let j = 0; j <= segs; j++) {
      const angle = (j / segs) * Math.PI * 2;
      const c = Math.cos(angle); // +X left, -X right
      const s = Math.sin(angle); // +Z front, -Z back

      const sx = Math.sign(c) * Math.pow(Math.abs(c), 0.86);
      const sz = Math.sign(s) * Math.pow(Math.abs(s), 0.88);
      const rz = s >= 0 ? rd.rzF : rd.rzB;

      // Draped triangular front ronin scarf point over upper chest (+Z) + diagonal coil wave
      const frontV = s > 0 ? Math.pow(s, 1.55) * rd.frontDrop : 0;
      const backCollar = s < 0 ? Math.pow(-s, 1.3) * rd.backLift : 0;
      const coilWave = Math.sin(angle * 2 + r * 0.9) * 0.0045;
      const shoulderClear = r >= 3 ? Math.pow(Math.abs(c), 1.5) * 0.028 : 0;

      const x = rd.rx * sx;
      const y = rd.yBase - frontV + backCollar + shoulderClear + coilWave;
      const z = rz * sz - 0.008;
      pos.push(x, y, z);
    }
  }

  for (let r = 0; r < ringDefs.length - 1; r++) {
    for (let j = 0; j < segs; j++) {
      const v00 = r * cols + j;
      const v01 = v00 + 1;
      const v10 = (r + 1) * cols + j;
      const v11 = v10 + 1;
      idx.push(v00, v01, v11, v00, v11, v10);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// ============================================================================
// 1. SAMURAI JEDI KASA STRAW HAT + ARMORED CYBER-MASK + GLOWING CYAN EYES
// ============================================================================

/**
 * Builds the 2003 Clone Wars cel-shaded Samurai Jedi headgear:
 * - Wide Conical Woven Bamboo Kasa Hat (`radius ~0.342 m`, `height ~0.142 m`) tilted rakishly forward
 *   over the brow with procedural radial reed weave `CanvasTexture` (`#9c8862` + `#5e4d32` binding rings)
 * - Armored Cyber-Samurai Mask / Under-Helmet (`#262c36` dark slate-gunmetal faceplate + `#4a5462`
 *   sculpted angular lower respirator jaw-guard / mempo)
 * - TWO piercing glowing cyan-blue eyes (`#58f4ff` `MeshBasicMaterial` + hot `#e2fdff` cores)
 * - Wrapped Dark Crimson-Brown Neck Scarf (`#3a2c2b`) snug around the neck/throat transition
 * Origin at head center `(0, 0, 0)`, facing `+Z`, `+Y` up.
 */
export function buildSamuraiJediHelmet(
  eyeColor: THREE.ColorRepresentation = 0x58f4ff,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'SamuraiJediHeadgear';

  const faceplateMat = toonMat(0x262c36); // Dark slate-gunmetal faceplate & under-helmet
  const jawGuardMat = toonMat(0x4a5462); // Sculpted angular lower respirator jaw-guard
  const jawHighlightMat = toonMat(0x647182); // Crisp facial bevel & cheek striation ridges
  const browShadowMat = toonMat(0x161b23); // Deep shadowed orbital cavity & vents
  const darkIronMat = toonMat(0x1c212b);
  const scarfMat = toonMat(0x3a2c2b); // Wrapped dark crimson-brown neck scarf
  const scarfCreaseMat = toonMat(0x261c1b);

  const eyeHaloMat = toonMat(eyeColor, { emissive: eyeColor, emissiveIntensity: 1.35 });
  const eyeGlowMat = new THREE.MeshBasicMaterial({ color: eyeColor });
  const eyeCoreMat = new THREE.MeshBasicMaterial({ color: 0xe4fdff });

  const kasaMat = new THREE.MeshStandardMaterial({
    map: getKasaTexture(),
    roughness: 0.78,
    metalness: 0.04,
  });
  const kasaRimMat = toonMat(0x483924);
  const kasaDarkWoodMat = toonMat(0x35291a);

  // 1. Armored Cyber-Samurai Under-Helmet & Dark Slate-Gunmetal Faceplate (#262c36)
  // Completely encloses all mannequin DEF-head vertices with crisp Tartakovsky facets
  const underShellRings: HelmetRingSpec[] = [
    { y: -0.124, rx: 0.068, rzFront: 0.070, rzBack: 0.074, zShift: -0.005 },
    { y: -0.118, rx: 0.106, rzFront: 0.116, rzBack: 0.128, zShift: -0.004, chinWedge: 0.009 },
    { y: -0.082, rx: 0.112, rzFront: 0.125, rzBack: 0.134, zShift: -0.003, cheekFlare: 0.005, chinWedge: 0.011 },
    { y: -0.036, rx: 0.114, rzFront: 0.129, rzBack: 0.136, zShift: -0.003, cheekFlare: 0.004, chinWedge: 0.006 },
    { y: 0.008, rx: 0.114, rzFront: 0.133, rzBack: 0.135, zShift: -0.002 },
    { y: 0.038, rx: 0.115, rzFront: 0.138, rzBack: 0.135, zShift: -0.001 }, // overhanging cyber-samurai brow hood
    { y: 0.074, rx: 0.111, rzFront: 0.128, rzBack: 0.130, zShift: -0.003 },
    { y: 0.104, rx: 0.098, rzFront: 0.112, rzBack: 0.116, zShift: -0.004 },
    { y: 0.124, rx: 0.068, rzFront: 0.076, rzBack: 0.080, zShift: -0.005 },
    { y: 0.130, rx: 0.004, rzFront: 0.004, rzBack: 0.004, zShift: -0.005 },
  ];
  const underShell = new THREE.Mesh(buildLoftedHelmetGeometry(underShellRings, 32), faceplateMat);
  addInkOutline(underShell, 1.032);
  group.add(underShell);

  // Deep orbital shadow visor band (#161b23) across eye line so cyan eyes pop with maximum contrast
  const eyeShadowSocket = new THREE.Mesh(
    buildBrowBandGeometry(0.096, 0.001, 0.034, 0.114, 0.133, 0.0018),
    browShadowMat,
  );
  group.add(eyeShadowSocket);

  // Fierce V-slanted brow ridge plates right above the glowing eyes
  for (const s of [-1, 1] as const) {
    const browPlate = new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.011, 0.016), darkIronMat);
    browPlate.position.set(s * 0.044, 0.033, 0.129);
    browPlate.rotation.set(0.10, s * 0.34, s * -0.15);
    addInkOutline(browPlate, 1.06);
    group.add(browPlate);
  }

  // 2. TWO Piercing Glowing Cyan-Blue Eyes (#58f4ff MeshBasicMaterial + emissive socket halo + hot core)
  for (const s of [1, -1] as const) {
    const halo = new THREE.Mesh(buildSamuraiEyeGeometry(s, 0.0028, 0.0028), eyeHaloMat);
    const lens = new THREE.Mesh(buildSamuraiEyeGeometry(s, 0.0, 0.0042), eyeGlowMat);
    const core = new THREE.Mesh(buildSamuraiEyeGeometry(s, -0.0022, 0.0054), eyeCoreMat);
    group.add(halo, lens, core);
  }

  // 3. Sculpted Angular Lower Respirator Jaw-Guard / Cyber-Mempo (#4a5462)
  const mempoMain = makeSolidPlateMesh(
    {
      yBot: -0.108,
      yTop: -0.006,
      angStart: Math.PI * 0.16,
      angEnd: Math.PI * 0.84,
      rxBot: 0.104,
      rxTop: 0.119,
      rzBot: 0.132,
      rzTop: 0.138,
      thickness: 0.012,
      rows: 6,
      cols: 13,
      crestPeak: 0.012,
      cornerDrop: -0.010,
      bottomTaper: 0.20,
      zOffsetBot: -0.002,
      zOffsetTop: 0.001,
    },
    jawGuardMat,
    1.038,
  );
  group.add(mempoMain);

  // Sharp angular nasal & chin ridge spine on the respirator mask (#647182)
  const noseBridge = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.056, 0.018), jawHighlightMat);
  noseBridge.position.set(0, -0.026, 0.144);
  noseBridge.rotation.x = -0.14;
  addInkOutline(noseBridge, 1.07);
  group.add(noseBridge);

  const chinGuard = new THREE.Mesh(new THREE.BoxGeometry(0.040, 0.036, 0.022), jawHighlightMat);
  chinGuard.position.set(0, -0.088, 0.137);
  chinGuard.rotation.x = 0.20;
  addInkOutline(chinGuard, 1.06);
  group.add(chinGuard);

  // Vertical cyber-samurai cheek armor striations & dark recessed respirator gill slits
  const striationGeo = new THREE.BoxGeometry(0.0055, 0.052, 0.010);
  const ventSlitGeo = new THREE.BoxGeometry(0.0042, 0.034, 0.011);
  const earLockGeo = new THREE.BoxGeometry(0.018, 0.058, 0.042);

  for (const s of [-1, 1] as const) {
    for (let k = 0; k < 3; k++) {
      const ang = Math.PI * 0.5 - s * (0.30 + k * 0.16);
      const rX = 0.118;
      const rZ = 0.139;
      const bar = new THREE.Mesh(striationGeo, jawHighlightMat);
      bar.position.set(Math.cos(ang) * rX, -0.048 - k * 0.005, Math.sin(ang) * rZ);
      bar.rotation.set(0.10, s * (0.28 + k * 0.16), s * -0.10);
      group.add(bar);

      const slit = new THREE.Mesh(ventSlitGeo, browShadowMat);
      slit.position.set(
        Math.cos(ang - s * 0.07) * (rX + 0.001),
        -0.062 - k * 0.004,
        Math.sin(ang - s * 0.07) * (rZ + 0.001),
      );
      slit.rotation.copy(bar.rotation);
      group.add(slit);
    }

    // Side armored temple/cheek lock pods
    const earLock = new THREE.Mesh(earLockGeo, darkIronMat);
    earLock.position.set(s * 0.115, -0.024, 0.004);
    earLock.rotation.set(-0.12, s * 0.12, 0);
    addInkOutline(earLock, 1.06);
    group.add(earLock);
  }

  // 4. Wrapped Dark Crimson-Brown Neck Scarf (#3a2c2b) snug around upper throat beneath jaw-guard
  const upperScarfRings: HelmetRingSpec[] = [
    { y: -0.156, rx: 0.094, rzFront: 0.092, rzBack: 0.098, zShift: -0.008 },
    { y: -0.146, rx: 0.126, rzFront: 0.122, rzBack: 0.126, zShift: -0.006, chinWedge: 0.008 },
    { y: -0.124, rx: 0.132, rzFront: 0.129, rzBack: 0.130, zShift: -0.004, chinWedge: 0.010 },
    { y: -0.102, rx: 0.124, rzFront: 0.122, rzBack: 0.124, zShift: -0.004 },
    { y: -0.094, rx: 0.092, rzFront: 0.092, rzBack: 0.096, zShift: -0.006 },
  ];
  const upperScarf = new THREE.Mesh(buildLoftedHelmetGeometry(upperScarfRings, 28), scarfMat);
  addInkOutline(upperScarf, 1.034);
  group.add(upperScarf);

  // Diagonal overlapped crimson-brown scarf fold crease band
  const scarfCoilGeo = new THREE.TorusGeometry(0.124, 0.014, 8, 28);
  const scarfCoil = new THREE.Mesh(scarfCoilGeo, scarfCreaseMat);
  scarfCoil.position.set(0, -0.126, -0.003);
  scarfCoil.rotation.set(Math.PI * 0.5 + 0.11, 0.08, 0.10);
  group.add(scarfCoil);

  // 5. Wide Conical Woven Bamboo Ronin Kasa Hat (radius ~0.342 m, height ~0.142 m, tilted rakishly forward!)
  const kasaPivot = new THREE.Group();
  kasaPivot.name = 'RoninBambooKasaHat';
  // Positioned atop armored crown & pitched forward (+0.108 rad) so front brim shades brow while glowing eyes blaze clear!
  kasaPivot.position.set(0, 0.226, 0.012);
  kasaPivot.rotation.x = 0.108;

  const kasaCone = new THREE.Mesh(buildKasaConeGeometry(0.342, 0.142), kasaMat);
  addInkOutline(kasaCone, 1.025);
  kasaPivot.add(kasaCone);

  // Dark wrapped bamboo outer rim binding ring (at radius 0.341 m, y = -0.116 m)
  const rimTorusGeo = new THREE.TorusGeometry(0.341, 0.0068, 8, 48);
  rimTorusGeo.rotateX(Math.PI * 0.5);
  const rimTorus = new THREE.Mesh(rimTorusGeo, kasaRimMat);
  rimTorus.position.y = -0.116;
  addInkOutline(rimTorus, 1.028);
  kasaPivot.add(rimTorus);

  // Reinforced apical bamboo/iron cap finial at cone peak
  const apexCap = new THREE.Mesh(new THREE.ConeGeometry(0.044, 0.026, 16), kasaDarkWoodMat);
  apexCap.position.y = 0.025;
  addInkOutline(apexCap, 1.06);
  const apexRingGeo = new THREE.TorusGeometry(0.042, 0.0045, 6, 18);
  apexRingGeo.rotateX(Math.PI * 0.5);
  const apexRing = new THREE.Mesh(apexRingGeo, kasaRimMat);
  apexRing.position.y = 0.013;
  kasaPivot.add(apexCap, apexRing);

  // Inner bamboo Gotoku head-ring mount underneath kasa so low camera angles look 100% authentic
  const gotokuRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.104, 0.114, 0.042, 20, 1, true),
    kasaDarkWoodMat,
  );
  gotokuRing.position.set(0, -0.094, -0.010);
  kasaPivot.add(gotokuRing);

  // Ago-himo chin-tie cords descending from inner gotoku frame past temples into neck scarf
  const cordGeo = new THREE.CylinderGeometry(0.0042, 0.0038, 0.145, 6);
  for (const s of [-1, 1] as const) {
    const tieCord = new THREE.Mesh(cordGeo, scarfCreaseMat);
    tieCord.position.set(s * 0.106, -0.155, 0.010);
    tieCord.rotation.set(0.08, 0, s * 0.14);
    kasaPivot.add(tieCord);
  }

  group.add(kasaPivot);

  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      const mat = m.material as THREE.Material;
      if (mat !== eyeGlowMat && mat !== eyeCoreMat && mat.side !== THREE.BackSide) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
      m.frustumCulled = false;
    }
  });

  return group;
}

/** Backward-compatible export alias for player headgear builder. */
export const buildCloneTrooperHelmet = buildSamuraiJediHelmet;

// ============================================================================
// 2. SEGMENTED SAMURAI ARMOR BUILDERS (SODE, KOTE, KUSAZURI, SUNEATE)
// ============================================================================

/**
 * Tiered Sode Shoulder Pauldron (`sideSign`: +1 Left `+X`, -1 Right `-X`):
 * - 3 overlapping curved metallic-slate armor plates (`#586270`) with raised bevel top ridge (`#7e8c9e`)
 * - Bound by vertical pairs of dark `#1a1f28` odoshi samurai lacing cords & cross-knots + `addInkOutline`
 * Origin `(0, 0, 0)` at top deltoid hinge (`upper_arm`), hanging along `-Y`, outward toward `sideSign * +X`.
 */
function buildSodePauldron(sideSign: 1 | -1): THREE.Group {
  const group = new THREE.Group();
  group.name = `SamuraiSodePauldron_${sideSign === 1 ? 'L' : 'R'}`;

  const { sodePlateMat, armorRidgeMat, armorBackMat, lacingMat } = getSamuraiArmorMaterials();

  // Arc center points outward: 0 rad (+X) for Left, PI rad (-X) for Right
  const centerAng = sideSign === 1 ? 0 : Math.PI;
  const halfSpan = 0.78; // ~89 deg wrap across front, outer deltoid, and rear shoulder

  // Top shoulder ridge cap plate right at clavicle/deltoid crown
  const capMesh = makeSolidPlateMesh(
    {
      yBot: -0.018,
      yTop: 0.022,
      angStart: centerAng - halfSpan * 0.84,
      angEnd: centerAng + halfSpan * 0.84,
      rxBot: 0.114,
      rxTop: 0.082,
      rzBot: 0.104,
      rzTop: 0.084,
      thickness: 0.010,
      rows: 4,
      cols: 9,
      crestPeak: 0.005,
      cornerDrop: 0.006,
    },
    armorRidgeMat,
    1.048,
  );
  group.add(capMesh);

  // 3 overlapping tiered curved Sode plates stepping cleanly down the outer upper arm
  const tiers = [
    { yBot: -0.072, yTop: -0.008, rIn: 0.114, rOut: 0.123, span: 0.76 },
    { yBot: -0.126, yTop: -0.058, rIn: 0.119, rOut: 0.128, span: 0.79 },
    { yBot: -0.182, yTop: -0.112, rIn: 0.123, rOut: 0.133, span: 0.82 },
  ] as const;

  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i];
    const plate = makeSolidPlateMesh(
      {
        yBot: t.yBot,
        yTop: t.yTop,
        angStart: centerAng - t.span,
        angEnd: centerAng + t.span,
        rxBot: t.rOut,
        rxTop: t.rIn,
        rzBot: t.rOut * 0.92,
        rzTop: t.rIn * 0.92,
        thickness: 0.010,
        rows: 5,
        cols: 11,
        crestPeak: 0.004,
        cornerDrop: 0.008,
      },
      sodePlateMat,
      1.045,
    );
    group.add(plate);

    // Dark lower border lip on bottom lame for sharp 2003 Clone Wars graphic layering
    if (i === tiers.length - 1) {
      const trimLip = makeSolidPlateMesh(
        {
          yBot: t.yBot - 0.008,
          yTop: t.yBot + 0.006,
          angStart: centerAng - t.span * 0.98,
          angEnd: centerAng + t.span * 0.98,
          rxBot: t.rOut + 0.001,
          rxTop: t.rOut + 0.002,
          rzBot: t.rOut * 0.92 + 0.001,
          rzTop: t.rOut * 0.92 + 0.002,
          thickness: 0.009,
          rows: 3,
          cols: 9,
          cornerDrop: 0.007,
        },
        armorBackMat,
        1.04,
      );
      group.add(trimLip);
    }
  }

  // Dark #1a1f28 vertical samurai Odoshi lacing cord pairs & cross-stitch knots linking all 3 plates
  const cordGeo = new THREE.BoxGeometry(0.0075, 0.172, 0.0085);
  const knotGeo = new THREE.BoxGeometry(0.011, 0.010, 0.018);
  for (const angOff of [-0.46, 0.0, 0.46] as const) {
    const a = centerAng + angOff;
    const ca = Math.cos(a);
    const sa = Math.sin(a);

    for (const pairShift of [-0.055, 0.055] as const) {
      const ap = a + pairShift;
      const cord = new THREE.Mesh(cordGeo, lacingMat);
      cord.position.set(Math.cos(ap) * 0.127, -0.092, Math.sin(ap) * 0.117);
      cord.rotation.set(0, -ap, sideSign * -0.05);
      group.add(cord);
    }

    for (const ky of [-0.062, -0.116] as const) {
      const knot = new THREE.Mesh(knotGeo, lacingMat);
      knot.position.set(ca * 0.130, ky, sa * 0.120);
      knot.rotation.y = -a;
      group.add(knot);
    }
  }

  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      if ((m.material as THREE.Material).side !== THREE.BackSide) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
      m.frustumCulled = false;
    }
  });

  return group;
}

/**
 * Armored Forearm Bracer -- Kote (`sideSign`: +1 Left, -1 Right):
 * - Local `+Z` runs distally from `forearmPos` (`z = 0`) to `handPos` (`z = REF_FOREARM_LEN = 0.265`)
 * - Local `sideSign * +X` faces outward/dorsal forearm; local `+Y` faces thumb/upward
 * - Tapered `#647080` metallic-slate vanguard cuff + `#7e8c9e` dorsal bevel crest + `#1a1f28` straps + Tekko hand guard!
 * Note: Built internally along `+Y` for `makeSolidPlateMesh` then rotated `+90 deg` around `+X` into `+Z` distal!
 */
function buildKoteBracer(sideSign: 1 | -1): THREE.Group {
  const group = new THREE.Group();
  group.name = `SamuraiKoteBracer_${sideSign === 1 ? 'L' : 'R'}`;

  // Sub-container built with local +Y = distal (0..REF_FOREARM_LEN), rotated +PI/2 around X so local +Y -> +Z distal!
  // Check rotation +PI/2 around +X: (x, y, z) -> (x, -z, +y).
  // So in `upright`: +Y maps to +Z (distal), +X stays +X (Left), and -Z (`angle = -PI/2` or `3PI/2`) maps to +Y (thumb-up)!
  const upright = new THREE.Group();
  upright.rotation.x = Math.PI * 0.5;
  group.add(upright);

  const { kotePlateMat, armorRidgeMat, armorSubMat, armorBackMat, lacingMat } = getSamuraiArmorMaterials();

  const z0 = REF_FOREARM_LEN * 0.27; // Tucks cleanly inside tattered 3/4 kimono sleeve opening
  const z1 = REF_FOREARM_LEN * 0.94; // Wrist joint

  // 1. Fitted dark charcoal-obsidian gauntlet under-wrap (#1b2029) so zero bare mannequin forearm shows
  const linerLen = z1 - z0 + 0.012;
  const linerGeo = new THREE.CylinderGeometry(0.043, 0.056, linerLen, 16);
  const liner = new THREE.Mesh(linerGeo, armorBackMat);
  liner.position.y = (z0 + z1) * 0.5;
  addInkOutline(liner, 1.035);
  upright.add(liner);

  // Outer/dorsal forearm direction in `upright` X-Z plane:
  // `sideSign = +1` (Left) -> outer dorsal is `angle = 0` (+X) tilted slightly `-0.18` toward thumb/back
  // `sideSign = -1` (Right) -> outer dorsal is `angle = PI` (-X) tilted `+0.18`
  const dorsalAng = sideSign === 1 ? -0.16 : Math.PI + 0.16;

  // 2. Main tapered #647080 Kote metallic-slate dorsal vanguard plate (yBot = proximal elbow side -> yTop = wrist)
  const mainPlate = makeSolidPlateMesh(
    {
      yBot: REF_FOREARM_LEN * 0.31,
      yTop: REF_FOREARM_LEN * 0.93,
      angStart: dorsalAng - 1.08,
      angEnd: dorsalAng + 1.08,
      rxBot: 0.068,
      rxTop: 0.054,
      rzBot: 0.066,
      rzTop: 0.052,
      thickness: 0.0085,
      rows: 6,
      cols: 11,
      crestPeak: 0.0075,
    },
    kotePlateMat,
    1.045,
  );
  upright.add(mainPlate);

  // Raised central longitudinal metallic bevel spine (#7e8c9e) down the forearm bracer
  const ridgeStrip = makeSolidPlateMesh(
    {
      yBot: REF_FOREARM_LEN * 0.34,
      yTop: REF_FOREARM_LEN * 0.91,
      angStart: dorsalAng - 0.24,
      angEnd: dorsalAng + 0.24,
      rxBot: 0.073,
      rxTop: 0.059,
      rzBot: 0.071,
      rzTop: 0.057,
      thickness: 0.006,
      rows: 4,
      cols: 5,
      crestPeak: 0.004,
    },
    armorRidgeMat,
    1.05,
  );
  upright.add(ridgeStrip);

  // Inner ventral forearm splint plate (#46505e) opposite the main dorsal plate
  const ventralAng = dorsalAng + Math.PI;
  const ventralSplint = makeSolidPlateMesh(
    {
      yBot: REF_FOREARM_LEN * 0.38,
      yTop: REF_FOREARM_LEN * 0.89,
      angStart: ventralAng - 0.68,
      angEnd: ventralAng + 0.68,
      rxBot: 0.063,
      rxTop: 0.050,
      rzBot: 0.061,
      rzTop: 0.049,
      thickness: 0.007,
      rows: 4,
      cols: 7,
    },
    armorSubMat,
    1.045,
  );
  upright.add(ventralSplint);

  // Two dark #1a1f28 binding straps wrapping around the bracer
  for (const tStrap of [0.48, 0.79] as const) {
    const rStrap = THREE.MathUtils.lerp(0.069, 0.055, (tStrap - 0.31) / 0.62);
    const strapGeo = new THREE.CylinderGeometry(rStrap, rStrap + 0.0015, 0.015, 18);
    const strap = new THREE.Mesh(strapGeo, lacingMat);
    strap.position.y = REF_FOREARM_LEN * tStrap;
    upright.add(strap);
  }

  // Flared #647080 armored wrist cuff collar + Tekko back-of-hand guard plate
  const wristCuff = makeSolidPlateMesh(
    {
      yBot: REF_FOREARM_LEN * 0.88,
      yTop: REF_FOREARM_LEN * 0.97,
      angStart: dorsalAng - 1.30,
      angEnd: dorsalAng + 1.30,
      rxBot: 0.056,
      rxTop: 0.059,
      rzBot: 0.054,
      rzTop: 0.057,
      thickness: 0.008,
      rows: 3,
      cols: 11,
      crestPeak: 0.004,
    },
    armorRidgeMat,
    1.05,
  );
  upright.add(wristCuff);

  const tekkoHandPlate = makeSolidPlateMesh(
    {
      yBot: REF_FOREARM_LEN * 0.96,
      yTop: REF_FOREARM_LEN * 1.13,
      angStart: dorsalAng - 0.72,
      angEnd: dorsalAng + 0.72,
      rxBot: 0.055,
      rxTop: 0.047,
      rzBot: 0.053,
      rzTop: 0.045,
      thickness: 0.0075,
      rows: 4,
      cols: 7,
      crestPeak: 0.005,
      bottomTaper: 0.15,
    },
    kotePlateMat,
    1.05,
  );
  upright.add(tekkoHandPlate);

  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      if ((m.material as THREE.Material).side !== THREE.BackSide) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
      m.frustumCulled = false;
    }
  });

  return group;
}

/**
 * Segmented Kusazuri Hip / Thigh Tasset Skirt (`sideSign`: +1 Left `+X`, -1 Right `-X`):
 * - 3-plate layered curved samurai hip armor hanging from below the obi waist sash over the outer-front thigh
 * - Metallic-slate `#586270` / `#647080` beveled plates with `#1a1f28` vertical lacing cords + `addInkOutline`
 * Origin `(0, 0, 0)` at top hip-sash hinge, hanging along `-Y`, centered over outer-front thigh quadrant!
 */
function buildKusazuriTasset(sideSign: 1 | -1): THREE.Group {
  const group = new THREE.Group();
  group.name = `SamuraiKusazuriTasset_${sideSign === 1 ? 'L' : 'R'}`;

  const { sodePlateMat, kotePlateMat, armorBackMat, lacingMat } = getSamuraiArmorMaterials();

  // Outer-front thigh quadrant: Left (+X, +Z) -> ~0.24*PI; Right (-X, +Z) -> ~0.76*PI
  const centerAng = sideSign === 1 ? Math.PI * 0.22 : Math.PI * 0.78;

  const plates = [
    { yBot: -0.078, yTop: -0.006, rx0: 0.118, rx1: 0.110, rz0: 0.120, rz1: 0.112, span: 0.68, mat: sodePlateMat },
    { yBot: -0.148, yTop: -0.068, rx0: 0.125, rx1: 0.117, rz0: 0.126, rz1: 0.119, span: 0.72, mat: kotePlateMat },
    { yBot: -0.218, yTop: -0.138, rx0: 0.132, rx1: 0.124, rz0: 0.133, rz1: 0.125, span: 0.76, mat: sodePlateMat },
  ] as const;

  for (let i = 0; i < plates.length; i++) {
    const p = plates[i];
    const plate = makeSolidPlateMesh(
      {
        yBot: p.yBot,
        yTop: p.yTop,
        angStart: centerAng - p.span,
        angEnd: centerAng + p.span,
        rxBot: p.rx0,
        rxTop: p.rx1,
        rzBot: p.rz0,
        rzTop: p.rz1,
        thickness: 0.0095,
        rows: 5,
        cols: 11,
        crestPeak: 0.004,
        cornerDrop: 0.007,
      },
      p.mat,
      1.045,
    );
    group.add(plate);

    if (i === plates.length - 1) {
      const hemTrim = makeSolidPlateMesh(
        {
          yBot: p.yBot - 0.008,
          yTop: p.yBot + 0.005,
          angStart: centerAng - p.span * 0.98,
          angEnd: centerAng + p.span * 0.98,
          rxBot: p.rx0 + 0.001,
          rxTop: p.rx0 + 0.002,
          rzBot: p.rz0 + 0.001,
          rzTop: p.rz0 + 0.002,
          thickness: 0.0085,
          rows: 3,
          cols: 9,
          cornerDrop: 0.006,
        },
        armorBackMat,
        1.04,
      );
      group.add(hemTrim);
    }
  }

  // Dark #1a1f28 vertical Odoshi lacing straps & inter-plate cross-ties
  const cordGeo = new THREE.BoxGeometry(0.0075, 0.205, 0.0085);
  const tieGeo = new THREE.BoxGeometry(0.014, 0.010, 0.014);
  for (const angOff of [-0.42, 0.0, 0.42] as const) {
    const a = centerAng + angOff;
    for (const pair of [-0.048, 0.048] as const) {
      const ap = a + pair;
      const cord = new THREE.Mesh(cordGeo, lacingMat);
      cord.position.set(Math.cos(ap) * 0.125, -0.108, Math.sin(ap) * 0.126);
      cord.rotation.y = -ap;
      group.add(cord);
    }
    for (const ky of [-0.072, -0.142] as const) {
      const tie = new THREE.Mesh(tieGeo, lacingMat);
      tie.position.set(Math.cos(a) * 0.129, ky, Math.sin(a) * 0.130);
      tie.rotation.y = -a;
      group.add(tie);
    }
  }

  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      if ((m.material as THREE.Material).side !== THREE.BackSide) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
      m.frustumCulled = false;
    }
  });

  return group;
}

interface SuneateRig {
  root: THREE.Group;
  kneeGroup: THREE.Group;
  shinGroup: THREE.Group;
}

/**
 * Angular Armored Knee Guard + Suneate Shin Greaves (`sideSign`: +1 Left, -1 Right):
 * - Sized cleanly OUTSIDE `DenimJeans` (`ROW_RADII ~ 0.102..0.107 m`, front shin `~0.088 m`)
 *   with front inner clearance `>= 0.116 m` and lateral clearance `>= 0.115 m` for ZERO z-fighting!
 * - `kneeGroup`: tracked to mitered knee joint (`_shinPos`) with faceted `#667282` hexagonal poleyn
 * - `shinGroup`: tracked from `shinPos` (`y = 0`) down to `footPos` (`y = -REF_SHIN_LEN = -0.425`)
 *   with V-ridged `#667282` front shin armor, `#7e8c9e` shin crest, `#46505e` side splints, and `#1a1f28` calf straps!
 */
function buildSuneateRig(sideSign: 1 | -1): SuneateRig {
  const root = new THREE.Group();
  root.name = `SamuraiSuneateRig_${sideSign === 1 ? 'L' : 'R'}`;

  const kneeGroup = new THREE.Group();
  kneeGroup.name = `SamuraiKneeGuard_${sideSign === 1 ? 'L' : 'R'}`;

  const shinGroup = new THREE.Group();
  shinGroup.name = `SamuraiShinGreave_${sideSign === 1 ? 'L' : 'R'}`;

  root.add(kneeGroup, shinGroup);

  const { suneatePlateMat, armorRidgeMat, armorSubMat, armorBackMat, lacingMat } = getSamuraiArmorMaterials();

  // 1. Angular Faceted Hexagonal Samurai Knee Guard (centered over patella at +Z, y = -0.052 .. +0.062)
  const kneeBacking = makeSolidPlateMesh(
    {
      yBot: -0.054,
      yTop: 0.056,
      angStart: Math.PI * 0.24,
      angEnd: Math.PI * 0.76,
      rxBot: 0.114,
      rxTop: 0.116,
      rzBot: 0.121,
      rzTop: 0.123,
      thickness: 0.009,
      rows: 5,
      cols: 9,
      crestPeak: 0.012,
      bottomTaper: 0.22,
    },
    armorBackMat,
    1.045,
  );
  kneeGroup.add(kneeBacking);

  const kneeMain = makeSolidPlateMesh(
    {
      yBot: -0.048,
      yTop: 0.064,
      angStart: Math.PI * 0.27,
      angEnd: Math.PI * 0.73,
      rxBot: 0.116,
      rxTop: 0.118,
      rzBot: 0.126,
      rzTop: 0.129,
      thickness: 0.010,
      rows: 6,
      cols: 9,
      crestPeak: 0.017,
      cornerDrop: -0.012, // proud samurai tate-age upward knee peak!
      bottomTaper: 0.25,
    },
    suneatePlateMat,
    1.048,
  );
  kneeGroup.add(kneeMain);

  // Sharp vertical faceted knee crest diamond (#7e8c9e)
  const kneeDiamond = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.082, 0.016), armorRidgeMat);
  kneeDiamond.position.set(0, 0.008, 0.141);
  kneeDiamond.rotation.x = -0.06;
  addInkOutline(kneeDiamond, 1.07);
  kneeGroup.add(kneeDiamond);

  // 2. Beveled Metallic Suneate Shin Greave (y = -0.046 down to -0.374 along shinPos -> footPos)
  const yShinTop = -REF_SHIN_LEN * 0.115; // just below knee cap
  const yShinBot = -REF_SHIN_LEN * 0.875; // just above ankle flex

  // Main front V-crested Suneate shin plate (#667282), comfortably clearing DenimJeans front/lateral radii!
  const shinFrontPlate = makeSolidPlateMesh(
    {
      yBot: yShinBot,
      yTop: yShinTop,
      angStart: Math.PI * 0.16,
      angEnd: Math.PI * 0.84,
      rxBot: 0.114,
      rxTop: 0.122,
      rzBot: 0.116,
      rzTop: 0.125,
      thickness: 0.010,
      rows: 7,
      cols: 13,
      crestPeak: 0.015,
      zOffsetBot: 0.003,
      zOffsetTop: 0.006,
    },
    suneatePlateMat,
    1.042,
  );
  shinGroup.add(shinFrontPlate);

  // Crisp central shin ridge spine (#7e8c9e) running from below knee down to instep
  const shinCrest = makeSolidPlateMesh(
    {
      yBot: yShinBot + 0.008,
      yTop: yShinTop - 0.006,
      angStart: Math.PI * 0.43,
      angEnd: Math.PI * 0.57,
      rxBot: 0.119,
      rxTop: 0.127,
      rzBot: 0.123,
      rzTop: 0.132,
      thickness: 0.007,
      rows: 5,
      cols: 5,
      crestPeak: 0.009,
      zOffsetBot: 0.003,
      zOffsetTop: 0.006,
    },
    armorRidgeMat,
    1.05,
  );
  shinGroup.add(shinCrest);

  // Articulated outer & inner lateral shin splints (#46505e) flanking the main Suneate plate
  const outerSplint = makeSolidPlateMesh(
    {
      yBot: yShinBot + 0.012,
      yTop: yShinTop - 0.012,
      angStart: -0.14,
      angEnd: Math.PI * 0.19,
      rxBot: 0.116,
      rxTop: 0.123,
      rzBot: 0.115,
      rzTop: 0.122,
      thickness: 0.0085,
      rows: 5,
      cols: 7,
      zOffsetBot: -0.006,
      zOffsetTop: -0.004,
    },
    armorSubMat,
    1.045,
  );
  const innerSplint = makeSolidPlateMesh(
    {
      yBot: yShinBot + 0.012,
      yTop: yShinTop - 0.012,
      angStart: Math.PI * 0.81,
      angEnd: Math.PI + 0.14,
      rxBot: 0.116,
      rxTop: 0.123,
      rzBot: 0.115,
      rzTop: 0.122,
      thickness: 0.0085,
      rows: 5,
      cols: 7,
      zOffsetBot: -0.006,
      zOffsetTop: -0.004,
    },
    armorSubMat,
    1.045,
  );
  shinGroup.add(outerSplint, innerSplint);

  // Two dark #1a1f28 rear calf binding straps arcing cleanly behind DenimJeans posterior calf belly (-0.138 m)
  for (const tStrap of [0.28, 0.72] as const) {
    const yS = -REF_SHIN_LEN * tStrap;
    const rearStrap = makeSolidPlateMesh(
      {
        yBot: yS - 0.011,
        yTop: yS + 0.011,
        angStart: Math.PI * 0.94,
        angEnd: Math.PI * 2.06,
        rxBot: 0.121,
        rxTop: 0.122,
        rzBot: 0.124,
        rzTop: 0.126,
        thickness: 0.007,
        rows: 3,
        cols: 11,
        zOffsetBot: -0.025,
        zOffsetTop: -0.025,
      },
      lacingMat,
      1.04,
    );
    shinGroup.add(rearStrap);
  }

  // Compact Kogake armored ankle/instep guard collar at base of greave (t = 0.87..0.96)
  const ankleCollar = makeSolidPlateMesh(
    {
      yBot: -REF_SHIN_LEN * 0.955,
      yTop: -REF_SHIN_LEN * 0.865,
      angStart: Math.PI * 0.18,
      angEnd: Math.PI * 0.82,
      rxBot: 0.113,
      rxTop: 0.116,
      rzBot: 0.122,
      rzTop: 0.118,
      thickness: 0.0085,
      rows: 4,
      cols: 9,
      crestPeak: 0.009,
      zOffsetBot: 0.008,
      zOffsetTop: 0.003,
    },
    armorRidgeMat,
    1.048,
  );
  shinGroup.add(ankleCollar);

  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      if ((m.material as THREE.Material).side !== THREE.BackSide) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
      m.frustumCulled = false;
    }
  });

  return { root, kneeGroup, shinGroup };
}

// ============================================================================
// 3. STORMTROOPER HELMET & E-11 BLASTER CARBINE BUILDERS (FOR ENEMIES - INTACT)
// ============================================================================

/**
 * Iconic 2003 Clone Wars cel-shaded Imperial Stormtrooper-like white helmet:
 * - Slightly wider flared cheek vocoder tubes
 * - Crisp black horizontal brow trim
 * - Two sharp separate dark recessed eye lenses
 * - Downturned trapezoidal dark frown grille + sunken cheek tear-trap vents
 * - Dual Hovi-Mix chin mic tips, angled side ear caps, and `addInkOutline`
 * Origin at head center `(0, 0, 0)`, facing `+Z`, `+Y` up.
 */
export function buildStormtrooperHelmet(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'StormtrooperHelmet';

  const whiteMat = toonMat(0xf5f7fa);
  const blackMat = toonMat(0x0d1118);
  const frownMat = toonMat(0x1a202b);
  const vocoderStripeMat = toonMat(0x2b4668);
  const greyTrimMat = toonMat(0x525c6b);
  const silverMat = toonMat(0xa8b3c2);

  // 1. Pear-flared Stormtrooper dome + wide lower cheek vocoder tubes (~0.28 m total height)
  const rings: HelmetRingSpec[] = [
    { y: -0.132, rx: 0.070, rzFront: 0.075, rzBack: 0.078, zShift: -0.004 }, // closed inner neck seal
    { y: -0.134, rx: 0.126, rzFront: 0.136, rzBack: 0.146, zShift: -0.002, cheekFlare: 0.017, chinWedge: 0.010 },
    { y: -0.092, rx: 0.128, rzFront: 0.139, rzBack: 0.148, zShift: -0.001, cheekFlare: 0.020, chinWedge: 0.009 },
    { y: -0.044, rx: 0.125, rzFront: 0.138, rzBack: 0.145, zShift: -0.002, cheekFlare: 0.015 },
    { y: 0.004, rx: 0.122, rzFront: 0.140, rzBack: 0.141, zShift: -0.002, cheekFlare: 0.004 },
    { y: 0.042, rx: 0.123, rzFront: 0.144, rzBack: 0.140, zShift: 0.0 }, // flat overhanging Stormtrooper brow ridge
    { y: 0.076, rx: 0.118, rzFront: 0.136, rzBack: 0.138, zShift: -0.003 },
    { y: 0.108, rx: 0.104, rzFront: 0.121, rzBack: 0.124, zShift: -0.004 },
    { y: 0.132, rx: 0.076, rzFront: 0.088, rzBack: 0.092, zShift: -0.005 },
    { y: 0.144, rx: 0.036, rzFront: 0.042, rzBack: 0.044, zShift: -0.005 },
    { y: 0.147, rx: 0.002, rzFront: 0.002, rzBack: 0.002, zShift: -0.005 },
  ];

  const shellMesh = new THREE.Mesh(buildLoftedHelmetGeometry(rings, 32), whiteMat);
  addInkOutline(shellMesh, 1.033);
  group.add(shellMesh);

  const neckSeal = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.076, 0.014, 20), blackMat);
  neckSeal.position.set(0, -0.129, -0.004);
  group.add(neckSeal);

  // 2. Bold Black Horizontal Brow Trim wrapping across the brow shelf
  const browTrim = new THREE.Mesh(
    buildBrowBandGeometry(0.116, 0.040, 0.053, 0.123, 0.144, 0.0032),
    blackMat,
  );
  group.add(browTrim);

  // 3. Two Sharp Separate Dark Recessed Eye Lenses (with recessed grey-black socket bevel)
  for (const s of [1, -1] as const) {
    const bezel = new THREE.Mesh(buildStormtrooperLensGeometry(s, 0.0032, 0.0018), frownMat);
    const lens = new THREE.Mesh(buildStormtrooperLensGeometry(s, 0.0, 0.0034), blackMat);
    group.add(bezel, lens);
  }

  // 4. Downturned Trapezoidal Dark Frown Grille + Vent Teeth Bars
  const frownBase = new THREE.Mesh(buildStormtrooperFrownGeometry(), frownMat);
  group.add(frownBase);

  const toothGeo = new THREE.BoxGeometry(0.0045, 0.015, 0.006);
  for (let i = -3; i <= 3; i++) {
    const x = i * 0.0155;
    const ax = Math.abs(x) / 0.064;
    const y = -0.033 - Math.pow(ax, 1.45) * 0.020;
    const z = 0.142 * Math.sqrt(Math.max(0, 1 - Math.pow(x / 0.128, 2))) + 0.0055;
    const tooth = new THREE.Mesh(toothGeo, blackMat);
    tooth.position.set(x, y, z);
    tooth.rotation.z = -Math.sign(x) * ax * 0.28;
    group.add(tooth);
  }

  // Sunken cheek tear-trap vents + blue-slate tube stripes along the flared vocoder cheek tubes
  const tearGeo = new THREE.BoxGeometry(0.020, 0.013, 0.012);
  const tubeStripeGeo = new THREE.BoxGeometry(0.012, 0.017, 0.005);
  for (const s of [-1, 1] as const) {
    const tearTrap = new THREE.Mesh(tearGeo, greyTrimMat);
    tearTrap.position.set(s * 0.066, -0.016, 0.118);
    tearTrap.rotation.set(0.18, s * 0.48, s * -0.18);
    group.add(tearTrap);

    // Classic angled vocoder tube vent stripes along the flared lower cheek
    for (let k = 0; k < 5; k++) {
      const stripe = new THREE.Mesh(tubeStripeGeo, vocoderStripeMat);
      stripe.position.set(
        s * (0.124 + k * 0.0032),
        -0.058 - k * 0.0085,
        0.072 - k * 0.017,
      );
      stripe.rotation.set(0.15, s * 1.18, 0.25);
      group.add(stripe);
    }
  }

  // Central chin bib seam accent between the dual mic tips
  const chinSeam = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.026, 0.010), frownMat);
  chinSeam.position.set(0, -0.106, 0.141);
  group.add(chinSeam);

  // 5. Dual Chin Mic Tips (Hovi-Mix PA2 Aerators)
  const micBodyGeo = new THREE.CylinderGeometry(0.0135, 0.0165, 0.024, 12);
  micBodyGeo.rotateX(Math.PI * 0.5);
  const micMeshGeo = new THREE.CylinderGeometry(0.0115, 0.0115, 0.026, 10);
  micMeshGeo.rotateX(Math.PI * 0.5);
  const micPinGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.028, 8);
  micPinGeo.rotateX(Math.PI * 0.5);

  for (const s of [-1, 1] as const) {
    const micGroup = new THREE.Group();
    micGroup.position.set(s * 0.044, -0.108, 0.128);
    micGroup.rotation.set(0.24, s * 0.30, 0);

    const micBody = new THREE.Mesh(micBodyGeo, blackMat);
    addInkOutline(micBody, 1.07);
    const micScreen = new THREE.Mesh(micMeshGeo, silverMat);
    const micPin = new THREE.Mesh(micPinGeo, frownMat);
    micGroup.add(micBody, micScreen, micPin);
    group.add(micGroup);
  }

  // 6. Canted Temple-to-Jaw Side Ear Caps
  const earPodGeo = new THREE.CapsuleGeometry(0.018, 0.044, 6, 10);
  const earDiscGeo = new THREE.CylinderGeometry(0.021, 0.023, 0.018, 12);
  earDiscGeo.rotateZ(Math.PI * 0.5);
  const rankBarGeo = new THREE.BoxGeometry(0.022, 0.0045, 0.022);

  for (const s of [-1, 1] as const) {
    const ear = new THREE.Group();
    ear.position.set(s * 0.128, -0.012, -0.012);
    ear.rotation.set(-0.28, 0, s * -0.12);

    const pod = new THREE.Mesh(earPodGeo, whiteMat);
    pod.scale.set(0.55, 1.0, 1.05);
    addInkOutline(pod, 1.06);

    const disc = new THREE.Mesh(earDiscGeo, greyTrimMat);
    disc.position.y = -0.014;
    ear.add(pod, disc);

    for (let b = 0; b < 3; b++) {
      const bar = new THREE.Mesh(rankBarGeo, blackMat);
      bar.position.set(s * 0.002, 0.018 - b * 0.009, 0);
      ear.add(bar);
    }
    group.add(ear);
  }

  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      if ((m.material as THREE.Material).side !== THREE.BackSide) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
      m.frustumCulled = false;
    }
  });

  return group;
}

/**
 * Compact cel-shaded E-11-style dark charcoal blaster carbine:
 * - Raked rear pistol grip at `(0, 0, 0)` origin facing `+Z`
 * - Cylindrical gunmetal receiver & silver bolt ejection port
 * - Perforated barrel shroud with 6 radial T-track cooling fins + folded under-barrel skeleton stock
 * - Elevated top optical scope rail + compact targeting scope with crimson lens
 * - Horizontal left-side power-cell magazine housing
 * - Stepped flash hider with glowing plasma muzzle tip
 */
export function buildBlasterRifle(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'BlasterRifle_E11';

  const charcoalMat = toonMat(0x252b35);
  const obsidianMat = toonMat(0x141820);
  const steelMat = toonMat(0x647082);
  const muzzleGlowMat = toonMat(0xff3828, { emissive: 0xff2214, emissiveIntensity: 0.95 });
  const plasmaCoreMat = new THREE.MeshBasicMaterial({ color: 0xffb299 });
  const scopeLensMat = toonMat(0xd92638, { emissive: 0x991120, emissiveIntensity: 0.7 });

  // 1. Rear Pistol Grip (origin (0,0,0) sits right in the palm grip center) + Trigger Guard
  const gripGeo = new THREE.BoxGeometry(0.028, 0.104, 0.040);
  const grip = new THREE.Mesh(gripGeo, obsidianMat);
  grip.position.set(0, -0.032, -0.006);
  grip.rotation.x = -0.26;
  addInkOutline(grip, 1.055);
  group.add(grip);

  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.028, 0.044), charcoalMat);
  guard.position.set(0, 0.004, 0.032);
  const trigger = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.018, 0.008), steelMat);
  trigger.position.set(0, 0.008, 0.026);
  trigger.rotation.x = 0.3;
  group.add(guard, trigger);

  // 2. Main Cylindrical Receiver Tube (along Z from -0.078 to +0.165 at y = +0.038)
  const receiverGeo = new THREE.CylinderGeometry(0.0235, 0.0235, 0.245, 14);
  receiverGeo.rotateX(Math.PI * 0.5);
  const receiver = new THREE.Mesh(receiverGeo, charcoalMat);
  receiver.position.set(0, 0.038, 0.044);
  addInkOutline(receiver, 1.045);
  group.add(receiver);

  // Rear receiver endcap & recoil spring cap
  const endCapGeo = new THREE.CylinderGeometry(0.0255, 0.022, 0.022, 12);
  endCapGeo.rotateX(Math.PI * 0.5);
  const endCap = new THREE.Mesh(endCapGeo, obsidianMat);
  endCap.position.set(0, 0.038, -0.086);
  addInkOutline(endCap, 1.05);
  group.add(endCap);

  // Brushed steel bolt carrier visible in right-side (-X) ejection port
  const boltPort = new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.016, 0.064), steelMat);
  boltPort.position.set(-0.020, 0.042, 0.045);
  group.add(boltPort);

  // Lower receiver trigger housing block
  const lowerBlock = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.026, 0.130), charcoalMat);
  lowerBlock.position.set(0, 0.018, 0.022);
  group.add(lowerBlock);

  // 3. Forward Barrel & 6-Fin Cooling-Fin Shroud (z = +0.160 .. +0.376)
  const barrelGeo = new THREE.CylinderGeometry(0.0155, 0.0165, 0.222, 12);
  barrelGeo.rotateX(Math.PI * 0.5);
  const barrel = new THREE.Mesh(barrelGeo, obsidianMat);
  barrel.position.set(0, 0.038, 0.272);
  addInkOutline(barrel, 1.05);
  group.add(barrel);

  // Shroud collar rings (mid & front)
  const collarGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.020, 14);
  collarGeo.rotateX(Math.PI * 0.5);
  const midCollar = new THREE.Mesh(collarGeo, charcoalMat);
  midCollar.position.set(0, 0.038, 0.172);
  const frontCollar = new THREE.Mesh(collarGeo, charcoalMat);
  frontCollar.position.set(0, 0.038, 0.362);
  addInkOutline(midCollar, 1.05);
  addInkOutline(frontCollar, 1.05);
  group.add(midCollar, frontCollar);

  // 6 radial longitudinal T-track cooling fins around the barrel shroud
  const finGeo = new THREE.BoxGeometry(0.0065, 0.014, 0.178);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const r = 0.0235;
    const fin = new THREE.Mesh(finGeo, charcoalMat);
    fin.position.set(Math.cos(a) * r, 0.038 + Math.sin(a) * r, 0.268);
    fin.rotation.z = a - Math.PI * 0.5;
    addInkOutline(fin, 1.08);
    group.add(fin);
  }

  // Folded under-barrel skeleton stock strut + foregrip lug
  const foldedStock = new THREE.Mesh(new THREE.BoxGeometry(0.020, 0.014, 0.215), obsidianMat);
  foldedStock.position.set(0, 0.006, 0.225);
  addInkOutline(foldedStock, 1.05);
  const stockHinge = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.022, 0.030), steelMat);
  stockHinge.position.set(0, 0.012, 0.335);
  group.add(foldedStock, stockHinge);

  // 4. Top Optical Scope Mount Rail & Targeting Scope
  const railBar = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.012, 0.156), steelMat);
  railBar.position.set(0, 0.066, 0.038);
  const riserRear = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.018, 0.020), charcoalMat);
  riserRear.position.set(0, 0.060, -0.018);
  const riserFront = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.018, 0.020), charcoalMat);
  riserFront.position.set(0, 0.060, 0.092);
  group.add(railBar, riserRear, riserFront);

  const scopeBodyGeo = new THREE.CylinderGeometry(0.013, 0.013, 0.155, 12);
  scopeBodyGeo.rotateX(Math.PI * 0.5);
  const scopeBody = new THREE.Mesh(scopeBodyGeo, obsidianMat);
  scopeBody.position.set(0, 0.084, 0.038);
  addInkOutline(scopeBody, 1.055);

  const scopeBellFrontGeo = new THREE.CylinderGeometry(0.0175, 0.0135, 0.032, 12);
  scopeBellFrontGeo.rotateX(Math.PI * 0.5);
  const scopeBellFront = new THREE.Mesh(scopeBellFrontGeo, obsidianMat);
  scopeBellFront.position.set(0, 0.084, 0.122);
  addInkOutline(scopeBellFront, 1.06);

  const scopeBellRearGeo = new THREE.CylinderGeometry(0.0135, 0.0165, 0.026, 12);
  scopeBellRearGeo.rotateX(Math.PI * 0.5);
  const scopeBellRear = new THREE.Mesh(scopeBellRearGeo, obsidianMat);
  scopeBellRear.position.set(0, 0.084, -0.044);

  const lensRear = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.011, 0.004, 10).rotateX(Math.PI * 0.5),
    scopeLensMat,
  );
  lensRear.position.set(0, 0.084, -0.056);
  const lensFront = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0135, 0.0135, 0.004, 10).rotateX(Math.PI * 0.5),
    scopeLensMat,
  );
  lensFront.position.set(0, 0.084, 0.137);
  group.add(scopeBody, scopeBellFront, scopeBellRear, lensRear, lensFront);

  // 5. Side Power-Cell Magazine Housing (protruding horizontally on left side +X)
  const magWell = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.030, 0.048), charcoalMat);
  magWell.position.set(0.028, 0.038, 0.095);
  const magBox = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.022, 0.038), obsidianMat);
  magBox.position.set(0.068, 0.038, 0.095);
  magBox.rotation.z = -0.06;
  addInkOutline(magBox, 1.06);
  const magCap = new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.025, 0.041), steelMat);
  magCap.position.set(0.104, 0.036, 0.095);
  group.add(magWell, magBox, magCap);

  // 6. Heavy Muzzle Flash Suppressor & Glowing Plasma Emitter Tip
  const muzzleHousingGeo = new THREE.CylinderGeometry(0.022, 0.019, 0.034, 12);
  muzzleHousingGeo.rotateX(Math.PI * 0.5);
  const muzzleHousing = new THREE.Mesh(muzzleHousingGeo, charcoalMat);
  muzzleHousing.position.set(0, 0.038, 0.394);
  addInkOutline(muzzleHousing, 1.06);

  const muzzleGlowGeo = new THREE.CylinderGeometry(0.0135, 0.0155, 0.012, 12);
  muzzleGlowGeo.rotateX(Math.PI * 0.5);
  const muzzleGlow = new THREE.Mesh(muzzleGlowGeo, muzzleGlowMat);
  muzzleGlow.position.set(0, 0.038, 0.409);

  const muzzleCore = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 8, 6), plasmaCoreMat);
  muzzleCore.position.set(0, 0.038, 0.413);
  group.add(muzzleHousing, muzzleGlow, muzzleCore);

  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      if (m.material !== plasmaCoreMat && (m.material as THREE.Material).side !== THREE.BackSide) {
        m.castShadow = true;
      }
      m.frustumCulled = false;
    }
  });

  return group;
}

// ============================================================================
// 4. CHARACTER GEAR (SAMURAI JEDI KASA + KIMONO/OBI + SEGMENTED ARMOR + HAORI)
// ============================================================================

export interface CharacterGearOptions {
  stripeColor?: THREE.ColorRepresentation;
}

interface TorsoStation {
  center: THREE.Vector3;
  left: THREE.Vector3;
  up: THREE.Vector3;
  fwd: THREE.Vector3;
  rx: number;
  rzFront: number;
  rzBack: number;
  shoulderLift: number;
}

interface DynamicMeshHandle {
  mesh: THREE.Mesh;
  geo: THREE.BufferGeometry;
  posAttr: THREE.BufferAttribute;
  buf: Float32Array;
}

interface SleeveRig {
  side: 'L' | 'R';
  group: THREE.Group;
  body: DynamicMeshHandle;
  cuff: DynamicMeshHandle;
}

/**
 * Attaches 2003 Clone Wars cel-shaded **Samurai Jedi** gear to an `Avatar`:
 * 1. Conical Ronin Bamboo Kasa Hat + Armored Cyber-Samurai Mask (`#262c36` / `#4a5462`) with
 *    piercing glowing cyan eyes (`#58f4ff`) + wrapped dark crimson-brown neck scarf (`#3a2c2b`).
 * 2. Layered Charcoal Samurai Kimono (`#242a34` with `#394250` cross-lapel trim), thick tied
 *    Obi Waist Sash (`#1c2129` + metallic clasp), swaying tattered front cloth tasset, and tattered 3/4 sleeves.
 * 3. Segmented Samurai Armor Plates: 3-tier Sode shoulder pauldrons (`#586270`), Kote forearm bracers
 *    (`#647080`), 3-plate Kusazuri hip/thigh tassets, and angular Knee Guards + Suneate shin greaves (`#667282`).
 * 4. Tattered Flowing 63-vertex Verlet Cloth Samurai Haori Coat-Tail (`#1e242e`, `alphaTest: 0.45`).
 */
export class CharacterGear {
  readonly avatar: Avatar;
  readonly worldGroup = new THREE.Group();
  readonly helmetGroup: THREE.Group;
  readonly mantleGroup = new THREE.Group();
  readonly shirtGroup = new THREE.Group();
  readonly sleeveL = new THREE.Group();
  readonly sleeveR = new THREE.Group();
  readonly sodeL: THREE.Group;
  readonly sodeR: THREE.Group;
  readonly koteL: THREE.Group;
  readonly koteR: THREE.Group;
  readonly kusazuriL: THREE.Group;
  readonly kusazuriR: THREE.Group;
  readonly suneateL: THREE.Group;
  readonly suneateR: THREE.Group;
  readonly capeMesh: THREE.Mesh;

  private readonly suneateRigL: SuneateRig;
  private readonly suneateRigR: SuneateRig;

  private readonly tunicBody: DynamicMeshHandle;
  private readonly collarUnder: DynamicMeshHandle;
  private readonly collarBandR: DynamicMeshHandle;
  private readonly collarBandL: DynamicMeshHandle;
  private readonly lapelR: DynamicMeshHandle;
  private readonly lapelL: DynamicMeshHandle;
  private readonly haoriLapelR: DynamicMeshHandle;
  private readonly haoriLapelL: DynamicMeshHandle;
  private readonly obiBand: DynamicMeshHandle;
  private readonly obiFold: DynamicMeshHandle;
  private readonly obiKnotGroup = new THREE.Group();
  private readonly frontTasset: DynamicMeshHandle;
  private readonly sleeveRigL: SleeveRig;
  private readonly sleeveRigR: SleeveRig;
  private readonly torsoStations: TorsoStation[];

  private readonly capeGeo: THREE.BufferGeometry;
  private readonly capePosAttr: THREE.BufferAttribute;
  private readonly positions = new Float32Array(CAPE_VERTS * 3);
  private readonly prevPositions = new Float32Array(CAPE_VERTS * 3);

  private userVisible = true;
  private needsReset = true;
  private time = 0;
  private prevDt = 1 / 60;

  private readonly prevAnchorPos = new THREE.Vector3();
  private readonly smoothedVel = new THREE.Vector3();
  private readonly advectDelta = new THREE.Vector3();

  // Preallocated scratch vectors & matrices for zero-GC per-frame updates
  private readonly _hipsPos = new THREE.Vector3();
  private readonly _spine0Pos = new THREE.Vector3();
  private readonly _spine1Pos = new THREE.Vector3();
  private readonly _spine2Pos = new THREE.Vector3();
  private readonly _headPos = new THREE.Vector3();
  private readonly _armLPos = new THREE.Vector3();
  private readonly _armRPos = new THREE.Vector3();
  private readonly _forearmLPos = new THREE.Vector3();
  private readonly _forearmRPos = new THREE.Vector3();
  private readonly _handLPos = new THREE.Vector3();
  private readonly _handRPos = new THREE.Vector3();
  private readonly _thighL = new THREE.Vector3();
  private readonly _thighR = new THREE.Vector3();
  private readonly _shinL = new THREE.Vector3();
  private readonly _shinR = new THREE.Vector3();
  private readonly _footL = new THREE.Vector3();
  private readonly _footR = new THREE.Vector3();
  private readonly _midThigh = new THREE.Vector3();
  private readonly _midArm = new THREE.Vector3();
  private readonly _shoulderAnchor = new THREE.Vector3();

  private readonly _pelvisAnchor = new THREE.Vector3();
  private readonly _pelvisOrigin = new THREE.Vector3();
  private readonly _pelvisLeft = new THREE.Vector3();
  private readonly _pelvisUp = new THREE.Vector3();
  private readonly _pelvisFwd = new THREE.Vector3();

  private readonly _torsoLeft = new THREE.Vector3();
  private readonly _torsoUp = new THREE.Vector3();
  private readonly _torsoFwd = new THREE.Vector3();

  private readonly _chestLeft = new THREE.Vector3();
  private readonly _chestUp = new THREE.Vector3();
  private readonly _chestFwd = new THREE.Vector3();
  private readonly _neckUp = new THREE.Vector3();

  private readonly _headLeft = new THREE.Vector3();
  private readonly _headUp = new THREE.Vector3();
  private readonly _headFwd = new THREE.Vector3();
  private readonly _colX = new THREE.Vector3();
  private readonly _colY = new THREE.Vector3();
  private readonly _colZ = new THREE.Vector3();
  private readonly _basisMat = new THREE.Matrix4();

  // Preallocated scratch vectors for zero-GC live kimono, obi, tasset & armor tracking
  private readonly _surfWorld = new THREE.Vector3();
  private readonly _surfCenter = new THREE.Vector3();
  private readonly _surfLeft = new THREE.Vector3();
  private readonly _surfUp = new THREE.Vector3();
  private readonly _surfFwd = new THREE.Vector3();
  private readonly _buckleP0 = new THREE.Vector3();
  private readonly _buckleP1 = new THREE.Vector3();
  private readonly _buckleP2 = new THREE.Vector3();
  private readonly _buckleTan = new THREE.Vector3();
  private readonly _buckleBit = new THREE.Vector3();
  private readonly _buckleNrm = new THREE.Vector3();
  private readonly _buckleScratch = new Float32Array(3);

  private readonly _tassetAnchor = new THREE.Vector3();
  private readonly _tassetDown = new THREE.Vector3();
  private readonly _tassetPt = new THREE.Vector3();

  private readonly _upperDir = new THREE.Vector3();
  private readonly _foreDir = new THREE.Vector3();
  private readonly _elbowDir = new THREE.Vector3();
  private readonly _armE0 = new THREE.Vector3();
  private readonly _armSum = new THREE.Vector3();
  private readonly _upperR1 = new THREE.Vector3();
  private readonly _upperR2 = new THREE.Vector3();
  private readonly _foreR1 = new THREE.Vector3();
  private readonly _foreR2 = new THREE.Vector3();
  private readonly _elbowR1 = new THREE.Vector3();
  private readonly _elbowR2 = new THREE.Vector3();
  private readonly _sleeveOrigin = new THREE.Vector3();
  private readonly _sleeveRingC = new THREE.Vector3();
  private readonly _sleevePt = new THREE.Vector3();

  private readonly _sodeUp = new THREE.Vector3();
  private readonly _sodeLeft = new THREE.Vector3();
  private readonly _sodeFwd = new THREE.Vector3();

  private readonly _thighUp = new THREE.Vector3();
  private readonly _thighFwd = new THREE.Vector3();
  private readonly _thighLeft = new THREE.Vector3();
  private readonly _shinUp = new THREE.Vector3();
  private readonly _shinFwd = new THREE.Vector3();
  private readonly _shinLeft = new THREE.Vector3();
  private readonly _kneeUp = new THREE.Vector3();
  private readonly _kneeFwd = new THREE.Vector3();
  private readonly _kneeLeft = new THREE.Vector3();
  private readonly _kusaUp = new THREE.Vector3();
  private readonly _kusaLeft = new THREE.Vector3();
  private readonly _kusaFwd = new THREE.Vector3();

  private readonly _pinL = new THREE.Vector3();
  private readonly _pinC = new THREE.Vector3();
  private readonly _pinR = new THREE.Vector3();
  private readonly _pinTmp = new THREE.Vector3();
  private readonly _velDir = new THREE.Vector3();
  private readonly _capA = new THREE.Vector3();
  private readonly _capB = new THREE.Vector3();
  private readonly _ab = new THREE.Vector3();
  private readonly _tmp = new THREE.Vector3();

  constructor(avatar: Avatar, opts: CharacterGearOptions = {}) {
    this.avatar = avatar;
    this.worldGroup.name = 'CharacterGear';

    const { cloakMat, haoriYokeMat, scarfMat, scarfFoldMat } = getCloakMaterials();
    const {
      kimonoMat,
      innerJubanMat,
      innerShadowMat,
      lapelTrimMat,
      haoriEdgeMat,
      obiMat,
      obiFoldMat,
      tassetClothMat,
      claspSteelMat,
    } = getKimonoMaterials();

    // Preallocate 11 live torso spline stations (zero per-frame heap allocations)
    this.torsoStations = Array.from({ length: TUNIC_ROWS }, () => ({
      center: new THREE.Vector3(),
      left: new THREE.Vector3(1, 0, 0),
      up: new THREE.Vector3(0, 1, 0),
      fwd: new THREE.Vector3(0, 0, 1),
      rx: 0.15,
      rzFront: 0.12,
      rzBack: 0.12,
      shoulderLift: 0,
    }));

    // 1. Samurai Jedi Conical Bamboo Kasa Hat + Cyber-Samurai Mask + Glowing Cyan Eyes
    this.helmetGroup = buildSamuraiJediHelmet(opts.stripeColor ?? 0x58f4ff);
    this.worldGroup.add(this.helmetGroup);

    // 2. Draped Dark Crimson-Brown Neck Scarf Cowl (#3a2c2b) + Haori Upper Back Yoke (#1e242e)
    this.mantleGroup.name = 'SamuraiNeckScarfCowl';
    const scarfCowlMesh = new THREE.Mesh(buildScarfCowlGeometry(), scarfMat);
    scarfCowlMesh.castShadow = true;
    scarfCowlMesh.receiveShadow = true;
    scarfCowlMesh.frustumCulled = false;
    addInkOutline(scarfCowlMesh, 1.030);
    this.mantleGroup.add(scarfCowlMesh);

    // Diagonal overlapped scarf fold ridge across front collar notch
    const lowerScarfFold = makeSolidPlateMesh(
      {
        yBot: -0.032,
        yTop: 0.044,
        angStart: Math.PI * 0.18,
        angEnd: Math.PI * 0.85,
        rxBot: 0.160,
        rxTop: 0.132,
        rzBot: 0.156,
        rzTop: 0.126,
        thickness: 0.011,
        rows: 4,
        cols: 9,
        cornerDrop: -0.022,
        zOffsetBot: -0.006,
        zOffsetTop: -0.008,
      },
      scarfFoldMat,
      1.036,
    );
    this.mantleGroup.add(lowerScarfFold);

    // Contoured #1e242e Haori upper shoulder-back yoke bridging collar into the Verlet haori cloak
    const haoriBackYoke = makeSolidPlateMesh(
      {
        yBot: -0.056,
        yTop: 0.028,
        angStart: Math.PI * 0.92,
        angEnd: Math.PI * 2.08,
        rxBot: 0.214,
        rxTop: 0.152,
        rzBot: 0.188,
        rzTop: 0.146,
        thickness: 0.012,
        rows: 5,
        cols: 13,
        cornerDrop: 0.014,
        zOffsetBot: -0.012,
        zOffsetTop: -0.010,
      },
      haoriYokeMat,
      1.032,
    );
    this.mantleGroup.add(haoriBackYoke);
    this.worldGroup.add(this.mantleGroup);

    // 3. Layered Charcoal Samurai Kimono + Obi Waist Sash + Tattered Front Tasset (`shirtGroup`)
    this.shirtGroup.name = 'SamuraiKimonoAndObi';
    const tunicUvs = new Float32Array(TUNIC_VERTS * 2);
    for (let r = 0; r < TUNIC_ROWS; r++) {
      const v = (r / (TUNIC_ROWS - 1)) * 1.6;
      for (let j = 0; j < TUNIC_COLS; j++) {
        const o = (r * TUNIC_COLS + j) * 2;
        tunicUvs[o] = (j / TUNIC_SEGS) * 2.0;
        tunicUvs[o + 1] = v;
      }
    }
    this.tunicBody = createDynamicMesh(
      TUNIC_VERTS,
      buildGridIndices(TUNIC_ROWS, TUNIC_COLS, false),
      tunicUvs,
      kimonoMat,
      1.022,
    );
    this.tunicBody.mesh.name = 'SamuraiKimonoBody';
    this.shirtGroup.add(this.tunicBody.mesh);

    // Slate inner juban under-kimono collar wrap (layered left-over-right traditional samurai V)
    this.collarUnder = createDynamicMesh(
      COLLAR_UNDER_VERTS,
      buildGridIndices(COLLAR_UNDER_ROWS, COLLAR_UNDER_COLS, false),
      null,
      innerShadowMat,
      0,
    );
    this.collarUnder.mesh.name = 'SamuraiJubanUnder';

    this.collarBandR = createDynamicMesh(
      COLLAR_BAND_VERTS,
      buildGridIndices(COLLAR_BAND_STATIONS, COLLAR_BAND_COLS, false),
      null,
      innerJubanMat,
      0,
    );
    this.collarBandR.mesh.name = 'SamuraiJubanCollarRight';

    this.collarBandL = createDynamicMesh(
      COLLAR_BAND_VERTS,
      buildGridIndices(COLLAR_BAND_STATIONS, COLLAR_BAND_COLS, false),
      null,
      innerJubanMat,
      0,
    );
    this.collarBandL.mesh.name = 'SamuraiJubanCollarLeft';
    this.shirtGroup.add(this.collarUnder.mesh, this.collarBandR.mesh, this.collarBandL.mesh);

    // #394250 Cross-Collar Samurai Kimono Lapels (`eri`) + Open Outer Haori Coat Front Edges
    this.lapelR = createDynamicMesh(
      LAPEL_VERTS,
      buildGridIndices(LAPEL_STATIONS, LAPEL_COLS, false),
      null,
      lapelTrimMat,
      1.014,
    );
    this.lapelR.mesh.name = 'SamuraiKimonoLapelRight';

    this.lapelL = createDynamicMesh(
      LAPEL_VERTS,
      buildGridIndices(LAPEL_STATIONS, LAPEL_COLS, false),
      null,
      lapelTrimMat,
      1.015,
    );
    this.lapelL.mesh.name = 'SamuraiKimonoLapelLeft';

    this.haoriLapelR = createDynamicMesh(
      HAORI_LAPEL_VERTS,
      buildGridIndices(HAORI_LAPEL_STATIONS, 4, false),
      null,
      haoriEdgeMat,
      1.016,
    );
    this.haoriLapelR.mesh.name = 'SamuraiHaoriEdgeRight';

    this.haoriLapelL = createDynamicMesh(
      HAORI_LAPEL_VERTS,
      buildGridIndices(HAORI_LAPEL_STATIONS, 4, false),
      null,
      haoriEdgeMat,
      1.016,
    );
    this.haoriLapelL.mesh.name = 'SamuraiHaoriEdgeLeft';
    this.shirtGroup.add(
      this.lapelR.mesh,
      this.lapelL.mesh,
      this.haoriLapelR.mesh,
      this.haoriLapelL.mesh,
    );

    // Thick Tied Obi Waist Sash (#1c2129 multi-pleated wrap + diagonal upper fold + knot & steel clasp)
    this.obiBand = createDynamicMesh(
      OBI_VERTS,
      buildGridIndices(OBI_ROWS, TUNIC_COLS, false),
      null,
      obiMat,
      1.022,
    );
    this.obiBand.mesh.name = 'SamuraiObiWaistSash';

    this.obiFold = createDynamicMesh(
      OBI_FOLD_VERTS,
      buildGridIndices(OBI_FOLD_STATIONS, OBI_FOLD_COLS, false),
      null,
      obiFoldMat,
      0,
    );
    this.obiFold.mesh.name = 'SamuraiObiPleatFold';
    this.shirtGroup.add(this.obiBand.mesh, this.obiFold.mesh);

    // Sculpted 3D Obi Knot + Brushed Steel Metallic Samurai Waist Clasp (`obiKnotGroup`)
    this.obiKnotGroup.name = 'SamuraiObiKnotAndClasp';
    const knotCore = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.052, 0.028), obiMat);
    addInkOutline(knotCore, 1.06);
    const knotWrapL = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.058, 0.032), obiFoldMat);
    knotWrapL.position.set(0.016, -0.003, 0.003);
    knotWrapL.rotation.z = -0.22;
    addInkOutline(knotWrapL, 1.06);
    const knotTail = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.072, 0.020), obiMat);
    knotTail.position.set(-0.024, -0.044, -0.002);
    knotTail.rotation.z = 0.24;
    addInkOutline(knotTail, 1.06);

    // Angular metallic obi-dome clasp right at front of obi sash
    const claspFrame = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.026, 0.012), claspSteelMat);
    claspFrame.position.set(-0.028, 0.004, 0.016);
    addInkOutline(claspFrame, 1.07);
    const claspCore = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.012, 0.015), haoriEdgeMat);
    claspCore.position.set(-0.028, 0.004, 0.017);

    this.obiKnotGroup.add(knotCore, knotWrapL, knotTail, claspFrame, claspCore);
    this.obiKnotGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        if ((m.material as THREE.Material).side !== THREE.BackSide) m.castShadow = true;
        m.frustumCulled = false;
      }
    });
    this.shirtGroup.add(this.obiKnotGroup);

    // Hanging Tapered Front Tattered Cloth Skirt / Tasset (`frontTasset`) swaying gently below waist
    this.frontTasset = createDynamicMesh(
      TASSET_VERTS,
      buildClosedClothSlabIndices(TASSET_ROWS, TASSET_COLS),
      null,
      tassetClothMat,
      1.026,
    );
    this.frontTasset.mesh.name = 'SamuraiTatteredFrontTasset';
    this.shirtGroup.add(this.frontTasset.mesh);

    this.worldGroup.add(this.shirtGroup);

    // 4. Dark Tattered 3/4 Kimono Sleeves (`sleeveL`, `sleeveR`)
    this.sleeveL.name = 'SamuraiKimonoSleeve_L';
    this.sleeveR.name = 'SamuraiKimonoSleeve_R';
    this.sleeveRigL = this.createSleeveRig('L', this.sleeveL, kimonoMat, haoriEdgeMat);
    this.sleeveRigR = this.createSleeveRig('R', this.sleeveR, kimonoMat, haoriEdgeMat);
    this.worldGroup.add(this.sleeveL, this.sleeveR);

    // 5. Segmented Samurai Armor Plates (Sode Pauldrons, Kote Bracers, Kusazuri Tassets, Suneate Greaves)
    this.sodeL = buildSodePauldron(1);
    this.sodeR = buildSodePauldron(-1);
    this.koteL = buildKoteBracer(1);
    this.koteR = buildKoteBracer(-1);
    this.kusazuriL = buildKusazuriTasset(1);
    this.kusazuriR = buildKusazuriTasset(-1);
    this.suneateRigL = buildSuneateRig(1);
    this.suneateRigR = buildSuneateRig(-1);
    this.suneateL = this.suneateRigL.root;
    this.suneateR = this.suneateRigR.root;
    this.worldGroup.add(
      this.sodeL,
      this.sodeR,
      this.koteL,
      this.koteR,
      this.kusazuriL,
      this.kusazuriR,
      this.suneateL,
      this.suneateR,
    );

    // 6. 7x9 = 63-vertex DoubleSide Toon Verlet Tattered Samurai Haori Cloak
    const uvs = new Float32Array(CAPE_VERTS * 2);
    for (let r = 0; r < CAPE_ROWS; r++) {
      // v = 1.0 at top shoulder (Canvas y=0), v = 0.0 at bottom hem (Canvas y=255 -> jagged alpha-cutout!)
      const v = 1 - r / (CAPE_ROWS - 1);
      for (let c = 0; c < CAPE_COLS; c++) {
        const u = c / (CAPE_COLS - 1);
        const uvIdx = (r * CAPE_COLS + c) * 2;
        uvs[uvIdx] = u;
        uvs[uvIdx + 1] = v;
      }
    }

    // Winding order: c=0 (+X Left) -> c=6 (-X Right), r=0 (+Y Top) -> r=8 (-Y Bottom)
    // (v00, v10, v11) & (v00, v11, v01) give outward normals pointing toward -Z (outer back of haori)
    const indices: number[] = [];
    for (let r = 0; r < CAPE_ROWS - 1; r++) {
      const rowA = r * CAPE_COLS;
      const rowB = (r + 1) * CAPE_COLS;
      for (let c = 0; c < CAPE_COLS - 1; c++) {
        const v00 = rowA + c;
        const v01 = v00 + 1;
        const v10 = rowB + c;
        const v11 = v10 + 1;
        indices.push(v00, v10, v11, v00, v11, v01);
      }
    }

    this.capeGeo = new THREE.BufferGeometry();
    this.capePosAttr = new THREE.BufferAttribute(this.positions, 3);
    this.capePosAttr.setUsage(THREE.DynamicDrawUsage);
    this.capeGeo.setAttribute('position', this.capePosAttr);
    this.capeGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.capeGeo.setIndex(indices);
    this.capeGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.85);

    this.capeMesh = new THREE.Mesh(this.capeGeo, cloakMat);
    this.capeMesh.name = 'VerletSamuraiHaoriCloak';
    this.capeMesh.castShadow = true;
    this.capeMesh.receiveShadow = true;
    this.capeMesh.frustumCulled = false;
    this.worldGroup.add(this.capeMesh);

    if (this.avatar.root.parent) {
      this.avatar.root.parent.add(this.worldGroup);
    }

    this.reset();
  }

  /** Optional explicit scene attachment; otherwise attaches lazily to `avatar.root.parent` on `update(dt)`. */
  setScene(scene: THREE.Object3D): void {
    if (this.worldGroup.parent !== scene) {
      scene.add(this.worldGroup);
    }
  }

  /** Alias for `setScene`. */
  attachToScene(scene: THREE.Object3D): void {
    this.setScene(scene);
  }

  private applyVisibility(vis: boolean): void {
    this.worldGroup.visible = vis;
    this.helmetGroup.visible = vis;
    this.mantleGroup.visible = vis;
    this.shirtGroup.visible = vis;
    this.sleeveL.visible = vis;
    this.sleeveR.visible = vis;
    this.sodeL.visible = vis;
    this.sodeR.visible = vis;
    this.koteL.visible = vis;
    this.koteR.visible = vis;
    this.kusazuriL.visible = vis;
    this.kusazuriR.visible = vis;
    this.suneateL.visible = vis;
    this.suneateR.visible = vis;
    this.capeMesh.visible = vis;
  }

  setVisible(v: boolean): void {
    this.userVisible = v;
    const vis = v && this.avatar.root.visible;
    this.applyVisibility(vis);
    if (!vis) this.needsReset = true;
  }

  dispose(): void {
    const roots: THREE.Object3D[] = [
      this.shirtGroup,
      this.sleeveL,
      this.sleeveR,
      this.sodeL,
      this.sodeR,
      this.koteL,
      this.koteR,
      this.kusazuriL,
      this.kusazuriR,
      this.suneateL,
      this.suneateR,
      this.helmetGroup,
      this.mantleGroup,
      this.capeMesh,
      this.worldGroup,
    ];
    for (let i = 0; i < roots.length; i++) {
      roots[i].removeFromParent();
    }
    for (let i = 0; i < roots.length; i++) {
      roots[i].traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.geometry) m.geometry.dispose();
      });
    }
  }

  /** Snaps headgear, kimono, samurai armor plates, and all 63 haori cloak vertices cleanly to pose. */
  reset(): void {
    this.avatar.root.updateMatrixWorld(true);
    const scale = this.syncBodyFrames();
    this.prevAnchorPos.copy(this._shoulderAnchor);
    this.smoothedVel.set(0, 0, 0);
    this.advectDelta.set(0, 0, 0);
    this.pinTopRow(scale);
    this.snapCapeToRest(scale);
    this.needsReset = false;
  }

  update(dt: number): void {
    if (!this.worldGroup.parent && this.avatar.root.parent) {
      this.avatar.root.parent.add(this.worldGroup);
    }

    const vis = this.userVisible && this.avatar.root.visible;
    this.applyVisibility(vis);
    if (!vis) {
      this.needsReset = true;
      return;
    }

    this.avatar.root.updateWorldMatrix(true, true);
    const scale = this.syncBodyFrames();

    const clampedDt = Math.min(Math.max(dt, 0), MAX_DT);
    const moveDelta = this._tmp.copy(this._shoulderAnchor).sub(this.prevAnchorPos);
    const moveDist = moveDelta.length();

    if (this.needsReset || moveDist > TELEPORT_DIST) {
      this.prevAnchorPos.copy(this._shoulderAnchor);
      this.smoothedVel.set(0, 0, 0);
      this.advectDelta.set(0, 0, 0);
      this.pinTopRow(scale);
      this.snapCapeToRest(scale);
      this.needsReset = false;
      return;
    }

    if (clampedDt > 1e-5) {
      this.time += clampedDt;
      const instVx = moveDelta.x / clampedDt;
      const instVy = moveDelta.y / clampedDt;
      const instVz = moveDelta.z / clampedDt;
      const blend = 1 - Math.exp(-clampedDt * 14);
      this.smoothedVel.x += (instVx - this.smoothedVel.x) * blend;
      this.smoothedVel.y += (instVy - this.smoothedVel.y) * blend;
      this.smoothedVel.z += (instVz - this.smoothedVel.z) * blend;

      // Partial high-speed advection prevents taffy stretching during 48 m/s Flash super-speed
      // or 68+ m/s Speeder Bike boosting while preserving full aerodynamic wind-billow & swing
      const maxWorldLag = 0.085 * scale;
      let carry = 0.42;
      if (moveDist > maxWorldLag) {
        carry = Math.max(carry, 1 - maxWorldLag / moveDist);
      }
      this.advectDelta.copy(moveDelta).multiplyScalar(carry);
    } else {
      this.advectDelta.set(0, 0, 0);
    }

    this.prevAnchorPos.copy(this._shoulderAnchor);

    // 1. Pin Row 0 across animated haori shoulder yoke
    this.pinTopRow(scale);

    // 2. Step Verlet integration & 3-pass constraint + body capsule collision solver on Rows 1..8
    if (clampedDt > 1e-5) {
      this.integrateCape(clampedDt, scale);
    }
    this.solveConstraintsAndCollisions(scale);

    if (clampedDt > 1e-5) this.prevDt = clampedDt;

    this.capePosAttr.needsUpdate = true;
    this.capeGeo.computeVertexNormals();
    this.capeGeo.boundingSphere!.center.copy(this._spine1Pos);
    this.capeGeo.boundingSphere!.radius = 1.72 * scale;
  }

  /**
   * Computes orthonormal world-space body frames from live bone world positions and updates
   * headgear, neck scarf cowl, kimono/obi/tasset, tattered 3/4 sleeves, and all segmented samurai armor.
   */
  private syncBodyFrames(): number {
    this.avatar.hips.getWorldPosition(this._hipsPos);
    this.avatar.spine[0].getWorldPosition(this._spine0Pos);
    this.avatar.spine[1].getWorldPosition(this._spine1Pos);
    this.avatar.spine[2].getWorldPosition(this._spine2Pos);
    this.avatar.head.getWorldPosition(this._headPos);
    this.avatar.arm.L[0].getWorldPosition(this._armLPos);
    this.avatar.arm.R[0].getWorldPosition(this._armRPos);
    this.avatar.arm.L[1].getWorldPosition(this._forearmLPos);
    this.avatar.arm.R[1].getWorldPosition(this._forearmRPos);
    this.avatar.arm.L[2].getWorldPosition(this._handLPos);
    this.avatar.arm.R[2].getWorldPosition(this._handRPos);
    this.avatar.leg.L[0].getWorldPosition(this._thighL);
    this.avatar.leg.R[0].getWorldPosition(this._thighR);
    this.avatar.leg.L[1].getWorldPosition(this._shinL);
    this.avatar.leg.R[1].getWorldPosition(this._shinR);
    this.avatar.leg.L[2].getWorldPosition(this._footL);
    this.avatar.leg.R[2].getWorldPosition(this._footR);

    this._midThigh.addVectors(this._thighL, this._thighR).multiplyScalar(0.5);
    const hipSpan = this._thighL.distanceTo(this._thighR);
    const scale = hipSpan > 1e-4 ? THREE.MathUtils.clamp(hipSpan / REST_HIP_SPAN, 0.5, 2.0) : 1.0;

    // 1. Upper-chest / shoulder orthonormal basis: +X = Left, +Y = Chest Up, +Z = Chest Forward
    this._neckUp.subVectors(this._headPos, this._spine2Pos);
    if (this._neckUp.lengthSq() < 1e-8) this._neckUp.set(0, 1, 0);
    else this._neckUp.normalize();

    this._chestUp.subVectors(this._spine2Pos, this._spine1Pos);
    if (this._chestUp.lengthSq() < 1e-8) this._chestUp.copy(this._neckUp);
    else this._chestUp.normalize().multiplyScalar(0.6).addScaledVector(this._neckUp, 0.4).normalize();

    this._chestLeft.subVectors(this._armLPos, this._armRPos);
    this._tmp.subVectors(this._thighL, this._thighR);
    if (this._tmp.lengthSq() > 1e-6) {
      this._tmp.normalize();
      if (this._chestLeft.lengthSq() > 1e-6) {
        this._chestLeft.normalize().multiplyScalar(0.76).addScaledVector(this._tmp, 0.24);
      } else {
        this._chestLeft.copy(this._tmp);
      }
    }
    this._chestLeft.addScaledVector(this._chestUp, -this._chestLeft.dot(this._chestUp));
    if (this._chestLeft.lengthSq() < 1e-8) this._chestLeft.set(1, 0, 0);
    else this._chestLeft.normalize();

    // Right-handed forward: Left x Up = +Z Forward
    this._chestFwd.crossVectors(this._chestLeft, this._chestUp);
    if (this._chestFwd.lengthSq() < 1e-8) this._chestFwd.set(0, 0, 1);
    else this._chestFwd.normalize();
    this._chestUp.crossVectors(this._chestFwd, this._chestLeft).normalize();

    // Position wrapped crimson-brown scarf cowl & haori back yoke over clavicles & base of neck
    this._midArm.addVectors(this._armLPos, this._armRPos).multiplyScalar(0.5);
    this._shoulderAnchor
      .copy(this._spine2Pos)
      .addScaledVector(this._chestUp, 0.142 * scale)
      .addScaledVector(this._chestFwd, 0.008 * scale)
      .multiplyScalar(0.58)
      .addScaledVector(this._midArm, 0.42);

    this._basisMat.makeBasis(this._chestLeft, this._chestUp, this._chestFwd);
    this.mantleGroup.quaternion.setFromRotationMatrix(this._basisMat);
    this.mantleGroup.position.copy(this._shoulderAnchor);
    this.mantleGroup.scale.setScalar(scale);

    // 2. Head world basis (supports look yaw/pitch while cross-validated against neck+chest frame)
    const me = this.avatar.head.matrixWorld.elements;
    this._colX.set(me[0], me[1], me[2]);
    this._colY.set(me[4], me[5], me[6]);
    this._colZ.set(me[8], me[9], me[10]);

    const lx = this._colX.length();
    const ly = this._colY.length();
    const lz = this._colZ.length();
    const validBoneAxes =
      lx > 1e-5 &&
      ly > 1e-5 &&
      lz > 1e-5 &&
      this._colY.divideScalar(ly).dot(this._neckUp) > 0.22 &&
      this._colZ.divideScalar(lz).dot(this._chestFwd) > -0.35 &&
      this._colX.divideScalar(lx).dot(this._chestLeft) > 0.1;

    if (validBoneAxes) {
      this._headUp.copy(this._colY);
      this._headFwd.copy(this._colZ).addScaledVector(this._headUp, -this._colZ.dot(this._headUp));
      if (this._headFwd.lengthSq() < 1e-6) this._headFwd.copy(this._chestFwd);
      this._headFwd.normalize();
      this._headLeft.crossVectors(this._headUp, this._headFwd).normalize();
      this._headFwd.crossVectors(this._headLeft, this._headUp).normalize();
    } else {
      this._headUp.copy(this._neckUp);
      this._headFwd.copy(this._chestFwd).addScaledVector(this._headUp, -this._chestFwd.dot(this._headUp));
      if (this._headFwd.lengthSq() < 1e-6) this._headFwd.set(0, 0, 1);
      this._headFwd.normalize();
      this._headLeft.crossVectors(this._headUp, this._headFwd).normalize();
    }

    this._basisMat.makeBasis(this._headLeft, this._headUp, this._headFwd);
    this.helmetGroup.quaternion.setFromRotationMatrix(this._basisMat);
    this.helmetGroup.position
      .copy(this._headPos)
      .addScaledVector(this._headUp, 0.128 * scale)
      .addScaledVector(this._headFwd, -0.005 * scale);
    this.helmetGroup.scale.setScalar(scale);

    // 3. Live Samurai Kimono, Obi Waist Sash, Tattered Tasset, Sleeves & Segmented Armor Plates
    this.syncKimonoSleevesAndArmor(scale);

    return scale;
  }

  private createSleeveRig(
    side: 'L' | 'R',
    group: THREE.Group,
    kimonoMat: THREE.Material,
    frayTrimMat: THREE.Material,
  ): SleeveRig {
    const uvs = new Float32Array(SLEEVE_VERTS * 2);
    for (let r = 0; r < SLEEVE_ROWS; r++) {
      const v = (r / (SLEEVE_ROWS - 1)) * 1.15;
      for (let j = 0; j < SLEEVE_COLS; j++) {
        const o = (r * SLEEVE_COLS + j) * 2;
        uvs[o] = j / SLEEVE_SEGS;
        uvs[o + 1] = v;
      }
    }
    const body = createDynamicMesh(
      SLEEVE_VERTS,
      buildGridIndices(SLEEVE_ROWS, SLEEVE_COLS, true),
      uvs,
      kimonoMat,
      1.028,
    );
    body.mesh.name = `SamuraiKimonoSleeveBody_${side}`;

    const cuff = createDynamicMesh(
      CUFF_VERTS,
      buildGridIndices(CUFF_ROWS, SLEEVE_COLS, true),
      null,
      frayTrimMat,
      1.030,
    );
    cuff.mesh.name = `SamuraiKimonoTatteredCuff_${side}`;

    group.add(body.mesh, cuff.mesh);
    return { side, group, body, cuff };
  }

  private setBlendedBasis(
    outLeft: THREE.Vector3,
    outUp: THREE.Vector3,
    outFwd: THREE.Vector3,
    leftA: THREE.Vector3,
    upA: THREE.Vector3,
    leftB: THREE.Vector3,
    upB: THREE.Vector3,
    t: number,
  ): void {
    outUp.copy(upA).multiplyScalar(1 - t).addScaledVector(upB, t);
    if (outUp.lengthSq() < 1e-8) outUp.set(0, 1, 0);
    else outUp.normalize();

    outLeft.copy(leftA).multiplyScalar(1 - t).addScaledVector(leftB, t);
    outLeft.addScaledVector(outUp, -outLeft.dot(outUp));
    if (outLeft.lengthSq() < 1e-8) outLeft.set(1, 0, 0);
    else outLeft.normalize();

    outFwd.crossVectors(outLeft, outUp);
    if (outFwd.lengthSq() < 1e-8) outFwd.set(0, 0, 1);
    else outFwd.normalize();
    outUp.crossVectors(outFwd, outLeft).normalize();
  }

  /**
   * Evaluates a point `(rowFloat, angle, radialLift)` on the live 11-station spine-tracked torso
   * surface and writes its `shirtGroup`-local coordinates directly into `buf[vertIdx * 3]`.
   */
  private writeTorsoLocalPoint(
    buf: Float32Array,
    vertIdx: number,
    rowFloat: number,
    angle: number,
    radialLift: number,
    scale: number,
  ): void {
    const clamped = THREE.MathUtils.clamp(rowFloat, 0, TUNIC_ROWS - 1);
    const r0 = Math.min(TUNIC_ROWS - 2, Math.floor(clamped));
    const r1 = r0 + 1;
    const f = clamped - r0;

    const st0 = this.torsoStations[r0];
    const st1 = this.torsoStations[r1];

    this._surfCenter.lerpVectors(st0.center, st1.center, f);
    this.setBlendedBasis(
      this._surfLeft,
      this._surfUp,
      this._surfFwd,
      st0.left,
      st0.up,
      st1.left,
      st1.up,
      f,
    );

    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const sx = Math.sign(c) * Math.pow(Math.abs(c), 0.80);
    const sz = Math.sign(s) * Math.pow(Math.abs(s), 0.82);

    const rx = (THREE.MathUtils.lerp(st0.rx, st1.rx, f) + radialLift) * scale;
    const baseRz =
      s >= 0
        ? THREE.MathUtils.lerp(st0.rzFront, st1.rzFront, f)
        : THREE.MathUtils.lerp(st0.rzBack, st1.rzBack, f);
    const rz = (baseRz + radialLift) * scale;
    const shLift = THREE.MathUtils.lerp(st0.shoulderLift, st1.shoulderLift, f) * scale;
    const archMask = Math.max(0, 1 - Math.max(0, s) * 0.85);

    this._surfWorld
      .copy(this._surfCenter)
      .addScaledVector(this._surfLeft, rx * sx)
      .addScaledVector(this._surfUp, shLift * archMask)
      .addScaledVector(this._surfFwd, rz * sz);

    this.writeWorldToShirtLocal(buf, vertIdx, this._surfWorld, 1 / scale);
  }

  private writeWorldToShirtLocal(
    buf: Float32Array,
    vertIdx: number,
    worldPt: THREE.Vector3,
    invScale: number,
  ): void {
    const dx = worldPt.x - this._spine1Pos.x;
    const dy = worldPt.y - this._spine1Pos.y;
    const dz = worldPt.z - this._spine1Pos.z;
    const o = vertIdx * 3;
    buf[o] = (dx * this._torsoLeft.x + dy * this._torsoLeft.y + dz * this._torsoLeft.z) * invScale;
    buf[o + 1] = (dx * this._torsoUp.x + dy * this._torsoUp.y + dz * this._torsoUp.z) * invScale;
    buf[o + 2] = (dx * this._torsoFwd.x + dy * this._torsoFwd.y + dz * this._torsoFwd.z) * invScale;
  }

  /**
   * Updates `shirtGroup` (Kimono + Cross-Lapels + Thick Obi Sash + Swaying Tattered Front Tasset),
   * `sleeveL`/`sleeveR` (Tattered 3/4 Kimono Sleeves), and all Segmented Samurai Armor Groups
   * (`sodeL/R`, `koteL/R`, `kusazuriL/R`, `suneateL/R`) in world space with ZERO heap allocations.
   */
  private syncKimonoSleevesAndArmor(scale: number): void {
    // 1. Pelvis / DenimJeans waistband basis (matched 1:1 with DenimJeans.computePelvisPose)
    this._pelvisLeft.subVectors(this._thighL, this._thighR);
    if (this._pelvisLeft.lengthSq() > 1e-8) this._pelvisLeft.normalize();
    else this._pelvisLeft.copy(this._chestLeft);

    this._pelvisAnchor.copy(this._hipsPos).multiplyScalar(0.35).addScaledVector(this._midThigh, 0.65);
    this._pelvisUp.subVectors(this._spine0Pos, this._pelvisAnchor);
    if (this._pelvisUp.lengthSq() < 1e-8) this._pelvisUp.set(0, 1, 0);
    else this._pelvisUp.normalize();

    this._pelvisFwd.crossVectors(this._pelvisLeft, this._pelvisUp);
    if (this._pelvisFwd.lengthSq() < 1e-8) this._pelvisFwd.copy(this._chestFwd);
    else this._pelvisFwd.normalize();
    this._pelvisUp.crossVectors(this._pelvisFwd, this._pelvisLeft).normalize();

    this._pelvisOrigin
      .copy(this._midThigh)
      .addScaledVector(this._pelvisUp, 0.022 * scale)
      .addScaledVector(this._pelvisFwd, -0.003 * scale);

    // 2. Mid-torso reference basis for shirtGroup (anchored at `_spine1Pos`)
    this._torsoUp.subVectors(this._spine2Pos, this._spine0Pos);
    if (this._torsoUp.lengthSq() < 1e-8) this._torsoUp.copy(this._chestUp);
    else this._torsoUp.normalize();

    this._torsoLeft
      .copy(this._pelvisLeft)
      .multiplyScalar(0.45)
      .addScaledVector(this._chestLeft, 0.55);
    this._torsoLeft.addScaledVector(this._torsoUp, -this._torsoLeft.dot(this._torsoUp));
    if (this._torsoLeft.lengthSq() < 1e-8) this._torsoLeft.copy(this._chestLeft);
    else this._torsoLeft.normalize();

    this._torsoFwd.crossVectors(this._torsoLeft, this._torsoUp);
    if (this._torsoFwd.lengthSq() < 1e-8) this._torsoFwd.copy(this._chestFwd);
    else this._torsoFwd.normalize();
    this._torsoUp.crossVectors(this._torsoFwd, this._torsoLeft).normalize();

    this._basisMat.makeBasis(this._torsoLeft, this._torsoUp, this._torsoFwd);
    this.shirtGroup.quaternion.setFromRotationMatrix(this._basisMat);
    this.shirtGroup.position.copy(this._spine1Pos);
    this.shirtGroup.scale.setScalar(scale);

    // 3. Populate 11 live spine stations from inside DenimJeans pelvis yoke up to neck scarf cowl
    const st = this.torsoStations;

    st[0].left.copy(this._pelvisLeft);
    st[0].up.copy(this._pelvisUp);
    st[0].fwd.copy(this._pelvisFwd);
    st[0].center.copy(this._pelvisOrigin).addScaledVector(this._pelvisUp, 0.064 * scale);
    st[0].rx = 0.072; st[0].rzFront = 0.056; st[0].rzBack = 0.056; st[0].shoulderLift = 0;

    st[1].left.copy(this._pelvisLeft);
    st[1].up.copy(this._pelvisUp);
    st[1].fwd.copy(this._pelvisFwd);
    st[1].center
      .copy(this._pelvisOrigin)
      .addScaledVector(this._pelvisUp, 0.068 * scale)
      .addScaledVector(this._pelvisFwd, 0.002 * scale);
    st[1].rx = 0.146; st[1].rzFront = 0.112; st[1].rzBack = 0.112; st[1].shoulderLift = 0;

    st[2].left.copy(this._pelvisLeft);
    st[2].up.copy(this._pelvisUp);
    st[2].fwd.copy(this._pelvisFwd);
    st[2].center
      .copy(this._pelvisOrigin)
      .addScaledVector(this._pelvisUp, 0.108 * scale)
      .addScaledVector(this._pelvisFwd, 0.003 * scale);
    st[2].rx = 0.158; st[2].rzFront = 0.121; st[2].rzBack = 0.118; st[2].shoulderLift = 0;

    this.setBlendedBasis(st[3].left, st[3].up, st[3].fwd, this._pelvisLeft, this._pelvisUp, this._torsoLeft, this._torsoUp, 0.28);
    this._tmp.lerpVectors(this._spine0Pos, this._spine1Pos, 0.30);
    st[3].center
      .copy(this._pelvisOrigin)
      .addScaledVector(this._pelvisUp, 0.132 * scale)
      .multiplyScalar(0.64)
      .addScaledVector(this._tmp, 0.36)
      .addScaledVector(st[3].fwd, 0.010 * scale);
    st[3].rx = 0.160; st[3].rzFront = 0.128; st[3].rzBack = 0.116; st[3].shoulderLift = 0;

    this.setBlendedBasis(st[4].left, st[4].up, st[4].fwd, this._pelvisLeft, this._pelvisUp, this._torsoLeft, this._torsoUp, 0.65);
    st[4].center
      .lerpVectors(this._spine0Pos, this._spine1Pos, 0.62)
      .addScaledVector(st[4].fwd, 0.018 * scale);
    st[4].rx = 0.158; st[4].rzFront = 0.131; st[4].rzBack = 0.118; st[4].shoulderLift = 0;

    st[5].left.copy(this._torsoLeft);
    st[5].up.copy(this._torsoUp);
    st[5].fwd.copy(this._torsoFwd);
    st[5].center
      .lerpVectors(this._spine1Pos, this._spine2Pos, 0.22)
      .addScaledVector(this._torsoFwd, 0.015 * scale);
    st[5].rx = 0.170; st[5].rzFront = 0.136; st[5].rzBack = 0.132; st[5].shoulderLift = 0;

    this.setBlendedBasis(st[6].left, st[6].up, st[6].fwd, this._torsoLeft, this._torsoUp, this._chestLeft, this._chestUp, 0.62);
    st[6].center
      .lerpVectors(this._spine1Pos, this._spine2Pos, 0.88)
      .addScaledVector(st[6].fwd, -0.003 * scale);
    st[6].rx = 0.188; st[6].rzFront = 0.148; st[6].rzBack = 0.164; st[6].shoulderLift = 0;

    st[7].left.copy(this._chestLeft);
    st[7].up.copy(this._chestUp);
    st[7].fwd.copy(this._chestFwd);
    st[7].center
      .copy(this._shoulderAnchor)
      .addScaledVector(this._chestUp, -0.048 * scale)
      .addScaledVector(this._chestFwd, -0.006 * scale);
    st[7].rx = 0.208; st[7].rzFront = 0.158; st[7].rzBack = 0.172; st[7].shoulderLift = 0;

    st[8].left.copy(this._chestLeft);
    st[8].up.copy(this._chestUp);
    st[8].fwd.copy(this._chestFwd);
    st[8].center
      .copy(this._shoulderAnchor)
      .addScaledVector(this._chestUp, 0.016 * scale)
      .addScaledVector(this._chestFwd, -0.008 * scale);
    st[8].rx = 0.194; st[8].rzFront = 0.134; st[8].rzBack = 0.156; st[8].shoulderLift = 0.050;

    st[9].left.copy(this._chestLeft);
    st[9].up.copy(this._chestUp);
    st[9].fwd.copy(this._chestFwd);
    st[9].center
      .copy(this._shoulderAnchor)
      .addScaledVector(this._chestUp, 0.052 * scale)
      .addScaledVector(this._chestFwd, -0.010 * scale);
    st[9].rx = 0.105; st[9].rzFront = 0.084; st[9].rzBack = 0.108; st[9].shoulderLift = 0.036;

    st[10].left.copy(this._chestLeft);
    st[10].up.copy(this._chestUp);
    st[10].fwd.copy(this._chestFwd);
    st[10].center
      .copy(this._shoulderAnchor)
      .addScaledVector(this._chestUp, 0.076 * scale)
      .addScaledVector(this._chestFwd, -0.008 * scale);
    st[10].rx = 0.044; st[10].rzFront = 0.036; st[10].rzBack = 0.046; st[10].shoulderLift = 0.014;

    // 4. Write main contoured #242a34 Charcoal Samurai Kimono vertices
    const invScale = 1 / scale;
    const tBuf = this.tunicBody.buf;
    for (let r = 0; r < TUNIC_ROWS; r++) {
      const s = st[r];
      const rxS = s.rx * scale;
      const rzFS = s.rzFront * scale;
      const rzBS = s.rzBack * scale;
      const shLiftS = s.shoulderLift * scale;

      for (let j = 0; j < TUNIC_COLS; j++) {
        const sinA = TUNIC_SIN[j];
        const sx = TUNIC_POW_X[j];
        const sz = TUNIC_POW_Z[j];
        const rz = sinA >= 0 ? rzFS : rzBS;
        const archMask = shLiftS > 0 ? Math.max(0, 1 - Math.max(0, sinA) * 0.85) : 0;

        this._surfWorld
          .copy(s.center)
          .addScaledVector(s.left, rxS * sx)
          .addScaledVector(s.up, shLiftS * archMask)
          .addScaledVector(s.fwd, rz * sz);

        this.writeWorldToShirtLocal(tBuf, r * TUNIC_COLS + j, this._surfWorld, invScale);
      }
    }
    this.finalizeDynamicMesh(this.tunicBody);

    // 5. Slate Inner Juban Under-Collar + #394250 Cross-Collar Samurai Kimono Lapels (`eri`)
    const halfPI = Math.PI * 0.5;
    for (let r = 0; r < COLLAR_UNDER_ROWS; r++) {
      const tr = r / (COLLAR_UNDER_ROWS - 1);
      const rowF = THREE.MathUtils.lerp(4.95, 8.95, tr);
      const halfAng = THREE.MathUtils.lerp(0.04, 1.04, Math.pow(tr, 0.86));
      for (let c = 0; c < COLLAR_UNDER_COLS; c++) {
        const u = c / (COLLAR_UNDER_COLS - 1);
        const ang = halfPI + THREE.MathUtils.lerp(-halfAng, halfAng, u);
        this.writeTorsoLocalPoint(
          this.collarUnder.buf,
          r * COLLAR_UNDER_COLS + c,
          rowF,
          ang,
          0.0022,
          scale,
        );
      }
    }
    this.finalizeDynamicMesh(this.collarUnder);

    // Right inner juban collar fold (tucks under left kimono cross-collar)
    this.writeSurfaceRibbon(
      this.collarBandR.buf,
      COLLAR_BAND_STATIONS,
      4.90,
      8.90,
      halfPI - 0.14,
      halfPI + 0.96,
      0.13,
      0.22,
      0.0020,
      0.0040,
      scale,
    );
    this.finalizeDynamicMesh(this.collarBandR);

    // Left inner juban collar fold (crosses left-over-right above #394250 kimono eri)
    this.writeSurfaceRibbon(
      this.collarBandL.buf,
      COLLAR_BAND_STATIONS,
      4.65,
      8.90,
      halfPI + 0.22,
      halfPI - 0.96,
      0.13,
      0.22,
      0.0028,
      0.0052,
      scale,
    );
    this.finalizeDynamicMesh(this.collarBandL);

    // Right #394250 kimono cross-lapel (sweeps from right neck across chest under left lapel)
    this.writeSurfaceRibbon(
      this.lapelR.buf,
      LAPEL_STATIONS,
      4.72,
      8.82,
      halfPI - 0.08,
      halfPI + 1.06,
      0.11,
      0.16,
      0.0025,
      0.0062,
      scale,
    );
    this.finalizeDynamicMesh(this.lapelR);

    // Left #394250 primary kimono cross-lapel (sweeps cleanly from left neck all the way to right obi waist!)
    this.writeSurfaceRibbon(
      this.lapelL.buf,
      LAPEL_STATIONS,
      3.35,
      8.82,
      halfPI + 0.56,
      halfPI - 1.06,
      0.115,
      0.165,
      0.0032,
      0.0074,
      scale,
    );
    this.finalizeDynamicMesh(this.lapelL);

    // Outer open-front Haori coat vertical lapel edges flanking the cross-collar chest
    this.writeSurfaceRibbon(
      this.haoriLapelR.buf,
      HAORI_LAPEL_STATIONS,
      3.45,
      8.75,
      halfPI + 0.72,
      halfPI + 1.18,
      0.095,
      0.125,
      0.0030,
      0.0082,
      scale,
    );
    this.finalizeDynamicMesh(this.haoriLapelR);

    this.writeSurfaceRibbon(
      this.haoriLapelL.buf,
      HAORI_LAPEL_STATIONS,
      3.45,
      8.75,
      halfPI - 0.72,
      halfPI - 1.18,
      0.095,
      0.125,
      0.0030,
      0.0082,
      scale,
    );
    this.finalizeDynamicMesh(this.haoriLapelL);

    // 6. Thick Tied Obi Waist Sash (#1c2129 multi-pleated wrap fully covering DenimJeans belt/waistband!)
    // Rows 1.38 .. 3.56 wrap cleanly around DenimJeans belt (rx ~ 0.166, rz ~ 0.124) with +0.015 m proud relief!
    const obiRows = [1.38, 1.48, 2.02, 2.16, 2.74, 2.88, 3.44, 3.56] as const;
    const obiLifts = [0.002, 0.0145, 0.0165, 0.0125, 0.0165, 0.0130, 0.0150, 0.002] as const;
    for (let r = 0; r < OBI_ROWS; r++) {
      for (let j = 0; j < TUNIC_COLS; j++) {
        const ang = (j / TUNIC_SEGS) * Math.PI * 2;
        this.writeTorsoLocalPoint(
          this.obiBand.buf,
          r * TUNIC_COLS + j,
          obiRows[r],
          ang,
          obiLifts[r],
          scale,
        );
      }
    }
    this.finalizeDynamicMesh(this.obiBand);

    // Diagonal upper cloth fold wrap across front/sides of the obi sash (#28303c)
    this.writeSurfaceRibbon(
      this.obiFold.buf,
      OBI_FOLD_STATIONS,
      2.35,
      3.22,
      -Math.PI * 0.12,
      Math.PI * 1.12,
      0.24,
      0.22,
      0.0145,
      0.0195,
      scale,
    );
    this.finalizeDynamicMesh(this.obiFold);

    // Orient & place 3D Obi Knot + Metallic Clasp on front-right waist (ang ~ 0.56*PI)
    const kAng = Math.PI * 0.56;
    this.sampleLocalVec(2.48, kAng, 0.0195, scale, this._buckleP0);
    this.sampleLocalVec(2.48, kAng - 0.10, 0.0195, scale, this._buckleP1); // +X tangent (toward left)
    this.sampleLocalVec(2.85, kAng, 0.0195, scale, this._buckleP2); // +Y bitangent (upward)

    this._buckleTan.subVectors(this._buckleP1, this._buckleP0).normalize();
    this._buckleBit.subVectors(this._buckleP2, this._buckleP0);
    this._buckleBit.addScaledVector(this._buckleTan, -this._buckleBit.dot(this._buckleTan)).normalize();
    this._buckleNrm.crossVectors(this._buckleTan, this._buckleBit).normalize();
    this._buckleBit.crossVectors(this._buckleNrm, this._buckleTan).normalize();

    this._basisMat.makeBasis(this._buckleTan, this._buckleBit, this._buckleNrm);
    this.obiKnotGroup.quaternion.setFromRotationMatrix(this._basisMat);
    this.obiKnotGroup.position.copy(this._buckleP0);

    // 7. Hanging Tapered Front Tattered Cloth Skirt / Tasset (`frontTasset`) swaying gently below obi
    this.updateFrontTasset(scale, invScale);

    // 8. Update Tattered 3/4 Kimono Sleeves (`sleeveL`, `sleeveR`) + Sode Pauldrons + Kote Bracers
    this.updateArmGear(
      this.sleeveRigL,
      this.sodeL,
      this.koteL,
      this._armLPos,
      this._forearmLPos,
      this._handLPos,
      1,
      scale,
    );
    this.updateArmGear(
      this.sleeveRigR,
      this.sodeR,
      this.koteR,
      this._armRPos,
      this._forearmRPos,
      this._handRPos,
      -1,
      scale,
    );

    // 9. Update Kusazuri Hip/Thigh Tassets + Angular Knee Guards & Suneate Shin Greaves
    this.updateLegArmor(this.kusazuriL, this.suneateRigL, this._thighL, this._shinL, this._footL, 1, scale);
    this.updateLegArmor(this.kusazuriR, this.suneateRigR, this._thighR, this._shinR, this._footR, -1, scale);
  }

  /**
   * Updates the 2-sided dynamic tattered front cloth tasset (`mae-dare`) hanging beneath the obi sash,
   * automatically clearing high forward thigh raises/lunges and swaying gently with wind & velocity.
   */
  private updateFrontTasset(scale: number, invScale: number): void {
    // Anchor at lower front border of the obi sash
    this._tassetAnchor
      .copy(this._pelvisOrigin)
      .addScaledVector(this._pelvisUp, 0.062 * scale)
      .addScaledVector(this._pelvisFwd, 0.136 * scale);

    // Measure forward pitch of left & right thighs so lunges, kicks & crouches push the tasset smoothly ahead!
    this._thighUp.subVectors(this._shinL, this._thighL);
    const lenL = Math.max(1e-4, this._thighUp.length());
    const fwdPitchL = this._thighUp.dot(this._pelvisFwd) / lenL;

    this._thighUp.subVectors(this._shinR, this._thighR);
    const lenR = Math.max(1e-4, this._thighUp.length());
    const fwdPitchR = this._thighUp.dot(this._pelvisFwd) / lenR;

    const maxLegFwd = Math.max(0, fwdPitchL, fwdPitchR);

    // Gentle aerodynamic drag + wind sway (zero heap allocations)
    const speedFwd = this.smoothedVel.dot(this._pelvisFwd);
    const speedSide = this.smoothedVel.dot(this._pelvisLeft);
    const windPitch = THREE.MathUtils.clamp(-speedFwd * 0.025, -0.10, 0.22);
    const windSwayX = THREE.MathUtils.clamp(-speedSide * 0.018, -0.055, 0.055);
    const idleWave = Math.sin(this.time * 3.1) * 0.012 + Math.cos(this.time * 2.2) * 0.006;

    const fwdSlope = Math.max(0.12 + windPitch, maxLegFwd * 0.92 + 0.10) + idleWave;

    this._tassetDown
      .copy(this._pelvisUp)
      .negate()
      .addScaledVector(this._pelvisFwd, fwdSlope)
      .normalize();

    const buf = this.frontTasset.buf;
    const thickness = 0.0075 * scale;
    const maxLen = 0.345 * scale;

    for (let r = 0; r < TASSET_ROWS; r++) {
      const tr = r / (TASSET_ROWS - 1); // 0 at top waist -> 1 at tattered bottom points
      // Taper slightly from waist down to mid-thigh then flare subtly at tattered tips
      const halfW = THREE.MathUtils.lerp(0.112, 0.088, Math.pow(tr, 0.72)) * scale;
      const swayLat = (windSwayX + Math.sin(this.time * 4.4 - tr * 1.6) * 0.011) * tr * tr * scale;

      for (let c = 0; c < TASSET_COLS; c++) {
        const u = c / (TASSET_COLS - 1); // 0 = Left (+X) -> 1 = Right (-X)
        const s = 1 - 2 * u; // +1 .. -1
        const colLen = maxLen * THREE.MathUtils.lerp(1.0, TASSET_HEM_PROFILE[c], Math.pow(tr, 1.35));
        const drop = tr * colLen;

        // Subtle central cloth pleat fold & lateral leg-lift push
        const legBias = s >= 0 ? Math.max(0, fwdPitchL) * s : Math.max(0, fwdPitchR) * -s;
        const pleatZ = (Math.cos(u * Math.PI * 4) * 0.0055 + legBias * 0.042 * tr + (1 - s * s) * 0.010) * scale;

        this._tassetPt
          .copy(this._tassetAnchor)
          .addScaledVector(this._tassetDown, drop)
          .addScaledVector(this._pelvisLeft, s * halfW + swayLat)
          .addScaledVector(this._pelvisFwd, pleatZ);

        const idxFront = r * TASSET_COLS + c;
        this.writeWorldToShirtLocal(buf, idxFront, this._tassetPt, invScale);

        this._tassetPt.addScaledVector(this._pelvisFwd, -thickness);
        this.writeWorldToShirtLocal(buf, TASSET_SIDE_VERTS + idxFront, this._tassetPt, invScale);
      }
    }
    this.finalizeDynamicMesh(this.frontTasset);
  }

  private sampleLocalVec(
    rowFloat: number,
    angle: number,
    lift: number,
    scale: number,
    out: THREE.Vector3,
  ): void {
    const tmpArr = this._buckleScratch;
    this.writeTorsoLocalPoint(tmpArr, 0, rowFloat, angle, lift, scale);
    out.set(tmpArr[0], tmpArr[1], tmpArr[2]);
  }

  /**
   * Writes a 4-column 3D beveled ribbon along `(rowStart, angStart) -> (rowEnd, angEnd)`
   * with outward CCW front normals (`c = 0..3` increasing angle).
   */
  private writeSurfaceRibbon(
    buf: Float32Array,
    stations: number,
    rowStart: number,
    rowEnd: number,
    angStart: number,
    angEnd: number,
    halfAngStart: number,
    halfAngEnd: number,
    edgeLift: number,
    faceLift: number,
    scale: number,
  ): void {
    const colOffsets = [-1.0, -0.74, 0.74, 1.0];
    const colLifts = [edgeLift, faceLift, faceLift, edgeLift];
    for (let r = 0; r < stations; r++) {
      const t = r / (stations - 1);
      const rowF = THREE.MathUtils.lerp(rowStart, rowEnd, t);
      const angC = THREE.MathUtils.lerp(angStart, angEnd, t);
      const halfW = THREE.MathUtils.lerp(halfAngStart, halfAngEnd, t);
      for (let c = 0; c < 4; c++) {
        this.writeTorsoLocalPoint(
          buf,
          r * 4 + c,
          rowF,
          angC + colOffsets[c] * halfW,
          colLifts[c],
          scale,
        );
      }
    }
  }

  /**
   * Parallel-transported twist-free tracking for:
   * - Dark tattered 3/4 Kimono Sleeves (`sleeveRig`)
   * - Tiered 3-plate Sode Shoulder Pauldrons (`sodeGroup`) on `upper_arm`
   * - Tapered Metallic Kote Forearm Bracers (`koteGroup`) on `forearm -> hand`
   */
  private updateArmGear(
    rig: SleeveRig,
    sodeGroup: THREE.Group,
    koteGroup: THREE.Group,
    upperPos: THREE.Vector3,
    forearmPos: THREE.Vector3,
    handPos: THREE.Vector3,
    sideSign: 1 | -1,
    scale: number,
  ): void {
    this._upperDir.subVectors(forearmPos, upperPos);
    let upperLen = this._upperDir.length();
    if (upperLen < 1e-5) {
      this._upperDir.copy(this._chestUp).negate();
      upperLen = 0.267 * scale;
    } else {
      this._upperDir.divideScalar(upperLen);
    }

    this._foreDir.subVectors(handPos, forearmPos);
    let foreLen = this._foreDir.length();
    if (foreLen < 1e-5) {
      this._foreDir.copy(this._upperDir);
      foreLen = REF_FOREARM_LEN * scale;
    } else {
      this._foreDir.divideScalar(foreLen);
    }

    // Closed-form minimal-arc parallel transport from bind arm axis `e0 = sideSign * chestLeft` -> `upperDir`
    this._armE0.copy(this._chestLeft).multiplyScalar(sideSign);
    const baseR1 = this._tmp.copy(this._chestUp).multiplyScalar(sideSign);

    const dotE0 = this._armE0.dot(this._upperDir);
    if (dotE0 > -0.94) {
      this._armSum.addVectors(this._armE0, this._upperDir);
      const invDen = 1 / (1 + dotE0);
      this._upperR1
        .copy(baseR1)
        .addScaledVector(this._armSum, -this._upperDir.dot(baseR1) * invDen)
        .normalize();
      this._upperR2.crossVectors(this._upperDir, this._upperR1).normalize();
    } else {
      this._upperR2.copy(this._chestFwd).addScaledVector(this._upperDir, -this._chestFwd.dot(this._upperDir));
      if (this._upperR2.lengthSq() < 1e-6) this._upperR2.copy(this._chestUp);
      this._upperR2.normalize();
      this._upperR1.crossVectors(this._upperR2, this._upperDir).normalize();
    }

    // Parallel-transport radial frame across elbow bend `upperDir -> foreDir`
    const dotElbow = THREE.MathUtils.clamp(this._upperDir.dot(this._foreDir), -0.85, 1.0);
    this._armSum.addVectors(this._upperDir, this._foreDir);
    const invElbowDen = 1 / Math.max(0.15, 1 + dotElbow);
    this._foreR1
      .copy(this._upperR1)
      .addScaledVector(this._armSum, -this._foreDir.dot(this._upperR1) * invElbowDen)
      .normalize();
    this._foreR2.crossVectors(this._foreDir, this._foreR1).normalize();

    // 1. Orient & place Tiered Sode Shoulder Pauldron (`sodeGroup`) on `upper_arm`
    // Hinges naturally outward with upper-arm abduction while clamping vertical pitch clear of Kasa hat brim!
    this._sodeUp
      .copy(this._chestUp)
      .multiplyScalar(0.36)
      .addScaledVector(this._upperDir, -0.64)
      .addScaledVector(this._chestLeft, -sideSign * 0.24);
    if (this._sodeUp.dot(this._chestUp) < 0.20) {
      // Clamp maximum upward flip during high overhead saber slashes so Sode flares cleanly below Kasa hat
      const boost = 0.20 - this._sodeUp.dot(this._chestUp);
      this._sodeUp.addScaledVector(this._chestUp, boost);
    }
    if (this._sodeUp.lengthSq() < 1e-6) this._sodeUp.copy(this._chestUp);
    else this._sodeUp.normalize();

    this._sodeFwd.copy(this._chestFwd).addScaledVector(this._sodeUp, -this._chestFwd.dot(this._sodeUp));
    if (this._sodeFwd.lengthSq() < 1e-6) this._sodeFwd.copy(this._upperR2);
    this._sodeFwd.normalize();
    // Right-handed: sodeLeft = sodeUp x sodeFwd (`det = +1`)
    this._sodeLeft.crossVectors(this._sodeUp, this._sodeFwd).normalize();
    this._sodeFwd.crossVectors(this._sodeLeft, this._sodeUp).normalize();

    this._basisMat.makeBasis(this._sodeLeft, this._sodeUp, this._sodeFwd);
    sodeGroup.quaternion.setFromRotationMatrix(this._basisMat);
    sodeGroup.position
      .copy(upperPos)
      .addScaledVector(this._chestUp, 0.024 * scale)
      .addScaledVector(this._chestLeft, sideSign * 0.008 * scale);
    sodeGroup.scale.setScalar(scale);

    // 2. Orient & place Tapered Kote Forearm Bracer (`koteGroup`) along `forearm -> hand`
    // Notice (_foreR1, _foreR2, _foreDir) has _foreR1 x _foreR2 = +_foreDir (`det = +1` on both L & R)!
    this._basisMat.makeBasis(this._foreR1, this._foreR2, this._foreDir);
    koteGroup.quaternion.setFromRotationMatrix(this._basisMat);
    koteGroup.position.copy(forearmPos);
    koteGroup.scale.set(scale, scale, foreLen / REF_FOREARM_LEN);

    // 3. Mitered elbow bisector frame + billowing tattered 3/4 Kimono Sleeve (`rig`)
    this._elbowDir.addVectors(this._upperDir, this._foreDir);
    if (this._elbowDir.lengthSq() < 1e-6) this._elbowDir.copy(this._upperDir);
    else this._elbowDir.normalize();
    this._elbowR1
      .copy(this._upperR1)
      .add(this._foreR1)
      .addScaledVector(this._elbowDir, -(this._upperR1.dot(this._elbowDir) + this._foreR1.dot(this._elbowDir)));
    if (this._elbowR1.lengthSq() < 1e-6) this._elbowR1.copy(this._upperR1);
    else this._elbowR1.normalize();
    this._elbowR2.crossVectors(this._elbowDir, this._elbowR1).normalize();

    const cosHalfElbow = Math.sqrt(Math.max(0.25, (1 + dotElbow) * 0.5));
    const elbowMiter = Math.min(1 / cosHalfElbow, 1.26);

    this._sleeveOrigin.copy(upperPos).addScaledVector(this._upperDir, upperLen * 0.70);
    this._basisMat.makeBasis(this._elbowR1, this._elbowR2, this._elbowDir);
    rig.group.quaternion.setFromRotationMatrix(this._basisMat);
    rig.group.position.copy(this._sleeveOrigin);
    rig.group.scale.setScalar(scale);

    // 9 kimono sleeve rings: shoulder socket -> bicep (tucked cleanly under Sode!) -> flared tattered 3/4 cuff!
    const segKinds = [0, 0, 0, 0, 0, 0, 1, 2, 2] as const;
    const segT = [-0.26, -0.15, -0.02, 0.26, 0.56, 0.84, 1.0, 0.16, 0.34] as const;
    const baseRadii = [0.042, 0.088, 0.091, 0.088, 0.089, 0.088, 0.086, 0.091, 0.096] as const;
    const medialPull = [0.024, 0.004, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0] as const;

    const invScale = 1 / scale;
    const bBuf = rig.body.buf;
    for (let r = 0; r < SLEEVE_ROWS; r++) {
      const kind = segKinds[r];
      const baseT = segT[r];
      let r1 = this._upperR1;
      let r2 = this._upperR2;
      let rad = baseRadii[r] * scale;

      if (kind === 0) {
        this._sleeveRingC
          .copy(upperPos)
          .addScaledVector(this._upperDir, upperLen * baseT)
          .addScaledVector(this._chestLeft, -sideSign * medialPull[r] * scale);
      } else if (kind === 1) {
        this._sleeveRingC.copy(forearmPos);
        r1 = this._elbowR1;
        r2 = this._elbowR2;
        rad *= elbowMiter;
      } else {
        r1 = this._foreR1;
        r2 = this._foreR2;
      }

      const clampUnderShoulder = r <= 2;
      const tatterW = r === SLEEVE_ROWS - 1 ? 1.0 : r === SLEEVE_ROWS - 2 ? 0.35 : 0.0;

      for (let j = 0; j < SLEEVE_COLS; j++) {
        const ca = SLEEVE_COS[j];
        const sa = SLEEVE_SIN[j];
        if (kind === 2) {
          const tJagged = baseT + SLEEVE_TATTER_EXT[j] * tatterW;
          this._sleeveRingC.copy(forearmPos).addScaledVector(this._foreDir, foreLen * tJagged);
        }
        // Subtle hanging kimono sleeve fold sag downward on forearm rings
        const sagR = kind >= 1 ? rad * (1 + Math.max(0, -sa) * 0.08) : rad;
        this._sleevePt
          .copy(this._sleeveRingC)
          .addScaledVector(r1, sagR * ca)
          .addScaledVector(r2, sagR * sa);

        if (clampUnderShoulder) {
          this.clampPointUnderScarfAndSode(this._sleevePt, sodeGroup.position, sideSign, scale);
        }

        this.writeSleeveLocal(bBuf, r * SLEEVE_COLS + j, this._sleevePt, invScale);
      }
    }
    this.finalizeDynamicMesh(rig.body);

    // 5-ring jagged dark #181d25 frayed inner sleeve cuff lining closing cleanly onto the Kote bracer!
    const cuffU = [0.315, 0.338, 0.352, 0.340, 0.295] as const;
    const cuffRadii = [0.094, 0.098, 0.096, 0.088, 0.066] as const;
    const cuffTatterW = [0.65, 0.95, 1.05, 0.85, 0.25] as const;
    const cBuf = rig.cuff.buf;
    for (let r = 0; r < CUFF_ROWS; r++) {
      const rad = cuffRadii[r] * scale;
      const tw = cuffTatterW[r];
      for (let j = 0; j < SLEEVE_COLS; j++) {
        const ca = SLEEVE_COS[j];
        const sa = SLEEVE_SIN[j];
        const tJagged = cuffU[r] + SLEEVE_TATTER_EXT[j] * tw;
        this._sleeveRingC.copy(forearmPos).addScaledVector(this._foreDir, foreLen * tJagged);
        const sagR = rad * (1 + Math.max(0, -sa) * 0.08);
        this._sleevePt
          .copy(this._sleeveRingC)
          .addScaledVector(this._foreR1, sagR * ca)
          .addScaledVector(this._foreR2, sagR * sa);
        this.writeSleeveLocal(cBuf, r * SLEEVE_COLS + j, this._sleevePt, invScale);
      }
    }
    this.finalizeDynamicMesh(rig.cuff);
  }

  /**
   * Keeps proximal shoulder-cap sleeve vertices tucked cleanly inside the Sode pauldron plates
   * so extreme overhead katana/lightsaber slashes never poke cloth through the shoulder armor.
   */
  private clampPointUnderScarfAndSode(
    worldPt: THREE.Vector3,
    sodeOrigin: THREE.Vector3,
    sideSign: 1 | -1,
    scale: number,
  ): void {
    const dx = worldPt.x - sodeOrigin.x;
    const dy = worldPt.y - sodeOrigin.y;
    const dz = worldPt.z - sodeOrigin.z;

    const lx = (dx * this._sodeLeft.x + dy * this._sodeLeft.y + dz * this._sodeLeft.z) / scale;
    const ly = (dx * this._sodeUp.x + dy * this._sodeUp.y + dz * this._sodeUp.z) / scale;
    const lz = (dx * this._sodeFwd.x + dy * this._sodeFwd.y + dz * this._sodeFwd.z) / scale;

    if (ly > -0.175 && ly < 0.04 && lx * sideSign > 0.02) {
      const radial = Math.hypot(lx, lz);
      const maxR = 0.098;
      if (radial > maxR) {
        const pull = (radial - maxR) / radial;
        worldPt.addScaledVector(this._sodeLeft, -lx * pull * scale);
        worldPt.addScaledVector(this._sodeFwd, -lz * pull * scale);
      }
    }
  }

  /**
   * Tracks Segmented Kusazuri Hip/Thigh Tassets (`hips / thigh`) and Angular Knee Guards +
   * Suneate Shin Greaves (`shin -> foot`) cleanly outside `DenimJeans` with zero z-fighting!
   */
  private updateLegArmor(
    kusazuriGroup: THREE.Group,
    suneateRig: SuneateRig,
    thighPos: THREE.Vector3,
    shinPos: THREE.Vector3,
    footPos: THREE.Vector3,
    sideSign: 1 | -1,
    scale: number,
  ): void {
    // 1. Right-handed thigh basis (thighLeft, thighUp, thighFwd) matched 1:1 to DenimJeans
    this._thighUp.subVectors(thighPos, shinPos);
    if (this._thighUp.lengthSq() < 1e-6) this._thighUp.copy(this._pelvisUp);
    else this._thighUp.normalize();

    this._thighFwd.crossVectors(this._pelvisLeft, this._thighUp);
    if (this._thighFwd.lengthSq() < 0.02) {
      this._thighFwd.copy(this._pelvisFwd).addScaledVector(this._thighUp, -this._pelvisFwd.dot(this._thighUp));
      if (this._thighFwd.lengthSq() < 1e-6) this._thighFwd.copy(this._pelvisUp);
    }
    this._thighFwd.normalize();
    this._thighLeft.crossVectors(this._thighUp, this._thighFwd).normalize();

    // 2. Kusazuri Hip/Thigh Tasset: anchored beneath obi waist sash, flaring slightly outward & forward over thigh
    this._kusaUp
      .copy(this._thighUp)
      .addScaledVector(this._thighLeft, -sideSign * 0.22)
      .addScaledVector(this._thighFwd, -0.16)
      .normalize();
    this._kusaFwd.copy(this._thighFwd).addScaledVector(this._kusaUp, -this._thighFwd.dot(this._kusaUp)).normalize();
    this._kusaLeft.crossVectors(this._kusaUp, this._kusaFwd).normalize();
    this._kusaFwd.crossVectors(this._kusaLeft, this._kusaUp).normalize();

    this._basisMat.makeBasis(this._kusaLeft, this._kusaUp, this._kusaFwd);
    kusazuriGroup.quaternion.setFromRotationMatrix(this._basisMat);
    kusazuriGroup.position
      .copy(thighPos)
      .multiplyScalar(0.65)
      .addScaledVector(this._pelvisOrigin, 0.35)
      .addScaledVector(this._pelvisUp, 0.036 * scale)
      .addScaledVector(this._thighLeft, sideSign * 0.024 * scale)
      .addScaledVector(this._thighFwd, 0.020 * scale);
    kusazuriGroup.scale.setScalar(scale);

    // 3. Right-handed shin basis (shinLeft, shinUp, shinFwd) matched 1:1 to DenimJeans
    this._shinUp.subVectors(shinPos, footPos);
    let shinLen = this._shinUp.length();
    if (shinLen < 1e-5) {
      this._shinUp.copy(this._thighUp);
      shinLen = REF_SHIN_LEN * scale;
    } else {
      this._shinUp.divideScalar(shinLen);
    }

    this._shinFwd.crossVectors(this._thighLeft, this._shinUp);
    if (this._shinFwd.lengthSq() < 0.02) {
      this._shinFwd.copy(this._thighFwd).addScaledVector(this._shinUp, -this._thighFwd.dot(this._shinUp));
      if (this._shinFwd.lengthSq() < 1e-6) this._shinFwd.copy(this._pelvisFwd);
    }
    this._shinFwd.normalize();
    this._shinLeft.crossVectors(this._shinUp, this._shinFwd).normalize();

    this._basisMat.makeBasis(this._shinLeft, this._shinUp, this._shinFwd);
    suneateRig.shinGroup.quaternion.setFromRotationMatrix(this._basisMat);
    suneateRig.shinGroup.position.copy(shinPos);
    suneateRig.shinGroup.scale.set(scale, shinLen / REF_SHIN_LEN, scale);

    // 4. Mitered Knee Guard frame at `shinPos` matching DenimJeans knee miter expansion so crouches never clip!
    this._kneeUp.addVectors(this._thighUp, this._shinUp);
    if (this._kneeUp.lengthSq() < 1e-5) this._kneeUp.copy(this._shinUp);
    else this._kneeUp.normalize();
    this._kneeFwd.crossVectors(this._thighLeft, this._kneeUp);
    if (this._kneeFwd.lengthSq() < 1e-5) this._kneeFwd.copy(this._shinFwd);
    else this._kneeFwd.normalize();
    this._kneeLeft.crossVectors(this._kneeUp, this._kneeFwd).normalize();

    const cosKnee = THREE.MathUtils.clamp(this._thighUp.dot(this._shinUp), -0.6, 1.0);
    const cosHalfKnee = Math.sqrt(Math.max(0.2, (1 + cosKnee) * 0.5));
    const kneeMiterZ = Math.min(1 / cosHalfKnee, 1.30);
    const kneeFwdPush = ((1 - cosHalfKnee) * 0.024 + (kneeMiterZ - 1) * 0.098 + 0.008) * scale;

    this._basisMat.makeBasis(this._kneeLeft, this._kneeUp, this._kneeFwd);
    suneateRig.kneeGroup.quaternion.setFromRotationMatrix(this._basisMat);
    suneateRig.kneeGroup.position
      .copy(shinPos)
      .addScaledVector(this._kneeFwd, kneeFwdPush);
    suneateRig.kneeGroup.scale.setScalar(scale);
  }

  private writeSleeveLocal(
    buf: Float32Array,
    vertIdx: number,
    worldPt: THREE.Vector3,
    invScale: number,
  ): void {
    const dx = worldPt.x - this._sleeveOrigin.x;
    const dy = worldPt.y - this._sleeveOrigin.y;
    const dz = worldPt.z - this._sleeveOrigin.z;
    const o = vertIdx * 3;
    buf[o] = (dx * this._elbowR1.x + dy * this._elbowR1.y + dz * this._elbowR1.z) * invScale;
    buf[o + 1] = (dx * this._elbowR2.x + dy * this._elbowR2.y + dz * this._elbowR2.z) * invScale;
    buf[o + 2] = (dx * this._elbowDir.x + dy * this._elbowDir.y + dz * this._elbowDir.z) * invScale;
  }

  private finalizeDynamicMesh(handle: DynamicMeshHandle): void {
    handle.posAttr.needsUpdate = true;
    handle.geo.computeVertexNormals();
  }

  /**
   * Pins Row 0 (`c = 0..6`) cleanly across `upper_arm.L -> spine[2] -> upper_arm.R` tucked neatly
   * beneath the rear hem of the haori shoulder yoke.
   */
  private pinTopRow(scale: number): void {
    this._pinC
      .copy(this._shoulderAnchor)
      .addScaledVector(this._chestUp, -0.024 * scale)
      .addScaledVector(this._chestFwd, -0.180 * scale);

    this._pinL
      .copy(this._armLPos)
      .addScaledVector(this._chestLeft, 0.028 * scale)
      .addScaledVector(this._chestUp, -0.012 * scale)
      .addScaledVector(this._chestFwd, -0.108 * scale)
      .multiplyScalar(0.55)
      .addScaledVector(this._shoulderAnchor, 0.45)
      .addScaledVector(this._chestLeft, 0.096 * scale)
      .addScaledVector(this._chestFwd, -0.074 * scale);

    this._pinR
      .copy(this._armRPos)
      .addScaledVector(this._chestLeft, -0.028 * scale)
      .addScaledVector(this._chestUp, -0.012 * scale)
      .addScaledVector(this._chestFwd, -0.108 * scale)
      .multiplyScalar(0.55)
      .addScaledVector(this._shoulderAnchor, 0.45)
      .addScaledVector(this._chestLeft, -0.096 * scale)
      .addScaledVector(this._chestFwd, -0.074 * scale);

    const minBackClearance = -0.156 * scale;
    for (const endPin of [this._pinL, this._pinR]) {
      const fwdProj = this._tmp.subVectors(endPin, this._shoulderAnchor).dot(this._chestFwd);
      if (fwdProj > minBackClearance) {
        endPin.addScaledVector(this._chestFwd, minBackClearance - fwdProj);
      }
    }

    for (let c = 0; c < CAPE_COLS; c++) {
      const u = c / (CAPE_COLS - 1);
      const s = 1 - 2 * u;
      if (s >= 0) {
        this._pinTmp.lerpVectors(this._pinC, this._pinL, s);
      } else {
        this._pinTmp.lerpVectors(this._pinC, this._pinR, -s);
      }
      const archBack = (1 - s * s) * 0.016 * scale;
      this._pinTmp.addScaledVector(this._chestFwd, -archBack);

      const o = c * 3;
      this.positions[o] = this._pinTmp.x;
      this.positions[o + 1] = this._pinTmp.y;
      this.positions[o + 2] = this._pinTmp.z;
      this.prevPositions[o] = this._pinTmp.x;
      this.prevPositions[o + 1] = this._pinTmp.y;
      this.prevPositions[o + 2] = this._pinTmp.z;
    }
  }

  /** Resets free rows (`1..8`) into a clean, collision-free drape down the Samurai Jedi's back. */
  private snapCapeToRest(scale: number): void {
    this._tmp
      .subVectors(this._midThigh, this._shoulderAnchor)
      .normalize()
      .addScaledVector(this._chestFwd, -0.17)
      .normalize();

    for (let r = 1; r < CAPE_ROWS; r++) {
      const drop = r * ROW_STEP_Y * scale;
      const hw = ROW_HALF_WIDTH[r] * scale;
      const pleatDepth = (0.012 + (r / (CAPE_ROWS - 1)) * 0.024) * scale;

      for (let c = 0; c < CAPE_COLS; c++) {
        const u = c / (CAPE_COLS - 1);
        const s = 1 - 2 * u;
        const pleat = Math.cos(u * Math.PI * 3) * 0.009 * (r / (CAPE_ROWS - 1)) * scale;
        const backCurve = (1 - s * s) * pleatDepth + pleat;

        const px =
          this._pinC.x +
          this._tmp.x * drop +
          this._chestLeft.x * (s * hw) -
          this._chestFwd.x * backCurve;
        const py =
          this._pinC.y +
          this._tmp.y * drop +
          this._chestLeft.y * (s * hw) -
          this._chestFwd.y * backCurve;
        const pz =
          this._pinC.z +
          this._tmp.z * drop +
          this._chestLeft.z * (s * hw) -
          this._chestFwd.z * backCurve;

        const o = (r * CAPE_COLS + c) * 3;
        this.positions[o] = px;
        this.positions[o + 1] = py;
        this.positions[o + 2] = pz;
        this.prevPositions[o] = px;
        this.prevPositions[o + 1] = py;
        this.prevPositions[o + 2] = pz;
      }
    }

    this.solveConstraintsAndCollisions(scale);
    for (let i = CAPE_COLS * 3; i < CAPE_VERTS * 3; i++) {
      this.prevPositions[i] = this.positions[i];
    }
    this.capePosAttr.needsUpdate = true;
    this.capeGeo.computeVertexNormals();
  }

  /** World-space Verlet step with gravity, velocity wind-billow, aerodynamic lift, and combat flutter. */
  private integrateCape(dt: number, scale: number): void {
    const dtSq = dt * dt;
    const dtRatio = THREE.MathUtils.clamp(dt / this.prevDt, 0.7, 1.3);
    const damping = 0.968 * dtRatio;

    const speed = this.smoothedVel.length();
    if (speed > 1e-4) {
      this._velDir.copy(this.smoothedVel).divideScalar(speed);
    } else {
      this._velDir.set(0, 0, 0);
    }

    const windDrag = Math.min(speed * 1.90, 28.5);
    const backBillow = 1.45 + Math.min(speed * 0.78, 11.8);
    const aeroLift = Math.min(speed * 0.36, 6.4);
    const flutterAmp = 0.42 + Math.min(speed * 0.65, 9.8);
    const flutterFreq = 7.8 + Math.min(speed * 0.78, 16.8);

    const advX = this.advectDelta.x;
    const advY = this.advectDelta.y;
    const advZ = this.advectDelta.z;

    const pos = this.positions;
    const prev = this.prevPositions;

    for (let r = 1; r < CAPE_ROWS; r++) {
      const rowFrac = r / (CAPE_ROWS - 1);
      const rowWeight = 0.42 + rowFrac * 0.84;
      const dragMag = windDrag * rowWeight;
      const billowMag = backBillow * (0.45 + rowFrac * 0.78);
      const liftMag = aeroLift * Math.pow(rowFrac, 0.85);

      for (let c = 0; c < CAPE_COLS; c++) {
        const o = (r * CAPE_COLS + c) * 3;

        const px = pos[o] + advX;
        const py = pos[o + 1] + advY;
        const pz = pos[o + 2] + advZ;

        const pvx = prev[o] + advX;
        const pvy = prev[o + 1] + advY;
        const pvz = prev[o + 2] + advZ;

        const vx = (px - pvx) * damping;
        const vy = (py - pvy) * damping;
        const vz = (pz - pvz) * damping;

        const phaseA = this.time * flutterFreq - r * 0.88 + c * 1.05;
        const phaseB = this.time * (flutterFreq * 1.34) - r * 1.15 - c * 0.82;
        const waveBack = (Math.sin(phaseA) * 0.68 + Math.cos(phaseB) * 0.32) * flutterAmp * rowFrac;
        const waveSide = Math.sin(phaseB + 0.9) * flutterAmp * 0.34 * rowFrac;

        const sideSign = 1 - (2 * c) / (CAPE_COLS - 1);
        const spreadForce = sideSign * (0.50 + Math.min(speed * 0.13, 1.9)) * rowFrac * scale;

        const backPush = billowMag + waveBack;
        const sidePush = waveSide + spreadForce;

        const ax =
          -this._velDir.x * dragMag -
          this._chestFwd.x * backPush +
          this._chestLeft.x * sidePush;
        const ay =
          -9.81 -
          this._velDir.y * dragMag * 0.42 +
          liftMag -
          this._chestFwd.y * backPush +
          this._chestLeft.y * sidePush;
        const az =
          -this._velDir.z * dragMag -
          this._chestFwd.z * backPush +
          this._chestLeft.z * sidePush;

        prev[o] = px;
        prev[o + 1] = py;
        prev[o + 2] = pz;

        pos[o] = px + vx + ax * dtSq;
        pos[o + 1] = py + vy + ay * dtSq;
        pos[o + 2] = pz + vz + az * dtSq;
      }
    }
  }

  /**
   * 3 iterations of Structural + Shear + Bend distance constraints paired with live
   * multi-capsule torso, obi/hips, Kusazuri/thigh, and Suneate/calf collision + ground floor guard.
   */
  private solveConstraintsAndCollisions(scale: number): void {
    const pos = this.positions;
    const prev = this.prevPositions;

    const floorY = Math.min(this._footL.y, this._footR.y) - 0.068 * scale;

    for (let iter = 0; iter < SOLVER_ITERS; iter++) {
      const isLast = iter === SOLVER_ITERS - 1;

      // 1. Structural Vertical Constraints: (r-1, c) <-> (r, c)
      for (let r = 1; r < CAPE_ROWS; r++) {
        const pinnedAbove = r === 1;
        const wA = pinnedAbove ? 0.0 : 0.38;
        const wB = pinnedAbove ? 1.0 : 0.62;
        for (let c = 0; c < CAPE_COLS; c++) {
          const rest = VERT_REST[r * CAPE_COLS + c] * scale;
          this.satisfyPair(
            (r - 1) * CAPE_COLS + c,
            r * CAPE_COLS + c,
            rest,
            wA,
            wB,
            isLast ? 1.04 : 0,
          );
        }
      }

      // 2. Structural Horizontal Constraints: (r, c) <-> (r, c+1)
      for (let r = 1; r < CAPE_ROWS; r++) {
        const rest = HORIZ_REST[r] * scale;
        for (let c = 0; c < CAPE_COLS - 1; c++) {
          this.satisfyPair(r * CAPE_COLS + c, r * CAPE_COLS + c + 1, rest, 0.46, 0.46, 0);
        }
      }

      // 3. Diagonal Shear Constraints: (r-1, c) <-> (r, c+1) and (r-1, c+1) <-> (r, c)
      for (let r = 1; r < CAPE_ROWS; r++) {
        const pinnedAbove = r === 1;
        const wA = pinnedAbove ? 0.0 : 0.20;
        const wB = pinnedAbove ? 0.40 : 0.24;
        for (let c = 0; c < CAPE_COLS - 1; c++) {
          const restR = DIAG_R_REST[r * (CAPE_COLS - 1) + c] * scale;
          this.satisfyPair((r - 1) * CAPE_COLS + c, r * CAPE_COLS + c + 1, restR, wA, wB, 0);

          const restL = DIAG_L_REST[r * (CAPE_COLS - 1) + c] * scale;
          this.satisfyPair((r - 1) * CAPE_COLS + c + 1, r * CAPE_COLS + c, restL, wA, wB, 0);
        }
      }

      // 4. Bend Constraints (2-step vertical & 2-step horizontal flexural stiffness)
      for (let r = 2; r < CAPE_ROWS; r++) {
        const pinnedAbove = r === 2;
        const wA = pinnedAbove ? 0.0 : 0.12;
        const wB = pinnedAbove ? 0.24 : 0.14;
        for (let c = 0; c < CAPE_COLS; c++) {
          const rest = VERT_BEND_REST[r * CAPE_COLS + c] * scale;
          this.satisfyPair((r - 2) * CAPE_COLS + c, r * CAPE_COLS + c, rest, wA, wB, 0);
        }
      }
      for (let r = 1; r < CAPE_ROWS; r++) {
        const rest = HORIZ_BEND_REST[r] * scale;
        for (let c = 0; c < CAPE_COLS - 2; c++) {
          this.satisfyPair(r * CAPE_COLS + c, r * CAPE_COLS + c + 2, rest, 0.13, 0.13, 0);
        }
      }

      // 5. Live Body & Armor Capsule Collisions (Upper Torso, Obi/Hips, Kusazuri/Thighs, Suneate/Calves)
      this._capA
        .copy(this._shoulderAnchor)
        .addScaledVector(this._chestFwd, -0.026 * scale);
      this._capB
        .copy(this._spine0Pos)
        .addScaledVector(this._chestFwd, -0.024 * scale);
      this.collideTaperedCapsule(this._capA, this._capB, 0.180 * scale, 0.172 * scale, true, scale);

      this._capA
        .copy(this._spine0Pos)
        .addScaledVector(this._chestFwd, -0.020 * scale);
      this._capB
        .copy(this._midThigh)
        .addScaledVector(this._chestUp, -0.035 * scale)
        .addScaledVector(this._chestFwd, -0.026 * scale);
      this.collideTaperedCapsule(this._capA, this._capB, 0.182 * scale, 0.196 * scale, true, scale);

      this.collideTaperedCapsule(this._thighL, this._shinL, 0.132 * scale, 0.122 * scale, false, scale);
      this.collideTaperedCapsule(this._thighR, this._shinR, 0.132 * scale, 0.122 * scale, false, scale);

      this.collideTaperedCapsule(this._shinL, this._footL, 0.134 * scale, 0.122 * scale, false, scale);
      this.collideTaperedCapsule(this._shinR, this._footR, 0.134 * scale, 0.122 * scale, false, scale);

      // Floor / ground clearance clamp
      for (let i = CAPE_COLS; i < CAPE_VERTS; i++) {
        const o = i * 3;
        if (pos[o + 1] < floorY) {
          const lift = floorY - pos[o + 1];
          pos[o + 1] = floorY;
          prev[o + 1] += lift * 0.5;
        }
      }
    }
  }

  private satisfyPair(
    idxA: number,
    idxB: number,
    rest: number,
    wA: number,
    wB: number,
    hardMaxRatio: number,
  ): void {
    const pos = this.positions;
    const oA = idxA * 3;
    const oB = idxB * 3;

    const dx = pos[oB] - pos[oA];
    const dy = pos[oB + 1] - pos[oA + 1];
    const dz = pos[oB + 2] - pos[oA + 2];
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist < 1e-6) return;

    if (hardMaxRatio > 0 && dist > rest * hardMaxRatio) {
      const target = rest * hardMaxRatio;
      const diff = (dist - target) / dist;
      const sumW = wA + wB || 1;
      const fA = wA / sumW;
      const fB = wB / sumW;
      pos[oA] += dx * diff * fA;
      pos[oA + 1] += dy * diff * fA;
      pos[oA + 2] += dz * diff * fA;
      pos[oB] -= dx * diff * fB;
      pos[oB + 1] -= dy * diff * fB;
      pos[oB + 2] -= dz * diff * fB;
      return;
    }

    const diff = (dist - rest) / dist;
    pos[oA] += dx * diff * wA;
    pos[oA + 1] += dy * diff * wA;
    pos[oA + 2] += dz * diff * wA;

    pos[oB] -= dx * diff * wB;
    pos[oB + 1] -= dy * diff * wB;
    pos[oB + 2] -= dz * diff * wB;
  }

  /**
   * Pushes free haori cloak vertices (`rows 1..8`) cleanly outside a tapered world-space capsule `a -> b`.
   */
  private collideTaperedCapsule(
    a: THREE.Vector3,
    b: THREE.Vector3,
    radA: number,
    radB: number,
    enforceBackSide: boolean,
    scale: number,
  ): void {
    this._ab.subVectors(b, a);
    const abLenSq = Math.max(this._ab.lengthSq(), 1e-6);
    const pos = this.positions;
    const prev = this.prevPositions;

    const fwdX = this._chestFwd.x;
    const fwdY = this._chestFwd.y;
    const fwdZ = this._chestFwd.z;
    const leftX = this._chestLeft.x;
    const leftY = this._chestLeft.y;
    const leftZ = this._chestLeft.z;

    for (let i = CAPE_COLS; i < CAPE_VERTS; i++) {
      const o = i * 3;
      const px = pos[o];
      const py = pos[o + 1];
      const pz = pos[o + 2];

      const apx = px - a.x;
      const apy = py - a.y;
      const apz = pz - a.z;
      const rawT = (apx * this._ab.x + apy * this._ab.y + apz * this._ab.z) / abLenSq;

      if (enforceBackSide && rawT >= -0.05 && rawT <= 1.05) {
        const cx = a.x + this._ab.x * THREE.MathUtils.clamp(rawT, 0, 1);
        const cy = a.y + this._ab.y * THREE.MathUtils.clamp(rawT, 0, 1);
        const cz = a.z + this._ab.z * THREE.MathUtils.clamp(rawT, 0, 1);
        const rx = px - cx;
        const ry = py - cy;
        const rz = pz - cz;
        const fwdDot = rx * fwdX + ry * fwdY + rz * fwdZ;
        const latDot = rx * leftX + ry * leftY + rz * leftZ;
        const halfLat = 0.222 * scale;
        if (fwdDot > -0.048 * scale && Math.abs(latDot) < halfLat) {
          const pushBack = fwdDot - -0.048 * scale;
          pos[o] -= fwdX * pushBack;
          pos[o + 1] -= fwdY * pushBack;
          pos[o + 2] -= fwdZ * pushBack;
          prev[o] -= fwdX * pushBack * 0.5;
          prev[o + 1] -= fwdY * pushBack * 0.5;
          prev[o + 2] -= fwdZ * pushBack * 0.5;
        }
      }

      const t = THREE.MathUtils.clamp(rawT, 0, 1);
      const cx = a.x + this._ab.x * t;
      const cy = a.y + this._ab.y * t;
      const cz = a.z + this._ab.z * t;
      const minR = radA + (radB - radA) * t;

      let nx = pos[o] - cx;
      let ny = pos[o + 1] - cy;
      let nz = pos[o + 2] - cz;
      const dSq = nx * nx + ny * ny + nz * nz;

      if (dSq < minR * minR) {
        const d = Math.sqrt(dSq);
        if (d > 1e-6) {
          const inv = 1 / d;
          nx *= inv;
          ny *= inv;
          nz *= inv;
          if (enforceBackSide) {
            const nFwd = nx * fwdX + ny * fwdY + nz * fwdZ;
            if (nFwd > 0) {
              nx -= fwdX * (nFwd + 0.35);
              ny -= fwdY * (nFwd + 0.35);
              nz -= fwdZ * (nFwd + 0.35);
              const nLen = Math.hypot(nx, ny, nz) || 1;
              nx /= nLen;
              ny /= nLen;
              nz /= nLen;
            }
          }
        } else {
          nx = -fwdX;
          ny = -fwdY;
          nz = -fwdZ;
        }

        const push = minR - d;
        pos[o] = cx + nx * minR;
        pos[o + 1] = cy + ny * minR;
        pos[o + 2] = cz + nz * minR;

        prev[o] += nx * push * 0.48;
        prev[o + 1] += ny * push * 0.48;
        prev[o + 2] += nz * push * 0.48;
      }
    }
  }
}
