import * as THREE from 'three';
import type { Avatar } from './avatar';
import { addInkOutline, toonGradient, toonMat } from '../core/toon';

// ============================================================================
// CONSTANTS & PRECOMPUTED CLOAK REST GEOMETRY (7 COLS x 9 ROWS = 63 VERTICES)
// ============================================================================

const CAPE_COLS = 7;
const CAPE_ROWS = 9;
const CAPE_VERTS = CAPE_COLS * CAPE_ROWS; // 63 vertices
const SOLVER_ITERS = 3;
const MAX_DT = 0.033;
const TELEPORT_DIST = 2.0;

// Fixed anatomical hip span |thigh.L - thigh.R| on the 1.78 m UAL mannequin (immune to arm pose)
const REST_HIP_SPAN = 0.1733;

// Cape drapes from shoulder line (~1.41 m) down to mid-calf (~0.33 m) => 1.08 m across 8 row segments
const ROW_STEP_Y = 0.135;
const SHOULDER_HALF_W = 0.214; // 0.428 m full width across upper_arm.L -> spine[2] -> upper_arm.R
const HEM_HALF_W = 0.318; // 0.636 m heroic A-line flare at mid-calf hem

const ROW_HALF_WIDTH = new Float32Array(CAPE_ROWS);
const HORIZ_REST = new Float32Array(CAPE_ROWS);
const HORIZ_BEND_REST = new Float32Array(CAPE_ROWS);
// Per-(row, col) vertical & diagonal rest lengths accounting for graceful A-line flare
const VERT_REST = new Float32Array(CAPE_ROWS * CAPE_COLS);
const VERT_BEND_REST = new Float32Array(CAPE_ROWS * CAPE_COLS);
const DIAG_R_REST = new Float32Array(CAPE_ROWS * (CAPE_COLS - 1)); // (r-1, c) <-> (r, c+1)
const DIAG_L_REST = new Float32Array(CAPE_ROWS * (CAPE_COLS - 1)); // (r-1, c+1) <-> (r, c)

for (let r = 0; r < CAPE_ROWS; r++) {
  const t = r / (CAPE_ROWS - 1);
  // Smooth slight flare curve from shoulders down to hem
  const hw = THREE.MathUtils.lerp(SHOULDER_HALF_W, HEM_HALF_W, Math.pow(t, 0.92));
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
  const arch = (1 - s * s) * THREE.MathUtils.lerp(0.026, 0.040, r / (CAPE_ROWS - 1));
  return -0.154 - arch;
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
// PROCEDURAL WOVEN CLOAK TEXTURE & SHARED TOON MATERIALS
// ============================================================================

let sharedCloakTex: THREE.Texture | null = null;
let sharedCloakMat: THREE.MeshToonMaterial | null = null;
let sharedMantleMat: THREE.MeshToonMaterial | null = null;
let sharedBronzeMat: THREE.MeshToonMaterial | null = null;

let sharedTunicTex: THREE.Texture | null = null;
let sharedTunicMat: THREE.MeshToonMaterial | null = null;
let sharedCollarWrapMat: THREE.MeshToonMaterial | null = null;
let sharedCollarUnderMat: THREE.MeshToonMaterial | null = null;
let sharedCuffTrimMat: THREE.MeshToonMaterial | null = null;
let sharedStrapMat: THREE.MeshToonMaterial | null = null;
let sharedStrapSteelMat: THREE.MeshToonMaterial | null = null;

function hash2D(x: number, y: number): number {
  let n = (x * 374761393 + y * 668265263) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/**
 * Procedural 256x256 Jedi-Trooper Cloak CanvasTexture:
 * - Deep charcoal-navy / obsidian woven wool-twill outer fabric (#1f2533 base)
 * - Subtle herringbone weave grain, tailored side seam piping, and vertical fold sheen
 * - Crisp warm bronze/gold (#c89b44) hem border stripe + geometric upper accent rule along bottom edge
 */
function getCloakTexture(): THREE.Texture {
  if (sharedCloakTex) return sharedCloakTex;

  if (typeof document === 'undefined') {
    const fallback = new THREE.DataTexture(
      new Uint8Array([
        31, 37, 51, 255,
        31, 37, 51, 255,
        31, 37, 51, 255,
        200, 155, 68, 255,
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

  // Note: Canvas y=0 corresponds to UV v=1 (top shoulder), y=255 corresponds to UV v=0 (bottom hem)
  // when flipY=true (Three.js default for CanvasTexture). We mapcape UV v=1 at shoulder -> v=0 at bottom hem!
  for (let y = 0; y < size; y++) {
    const vFromTop = y / (size - 1); // 0 at top shoulder, 1 at bottom hem
    const warpGrain = (hash2D(y & 255, 29) - 0.5) * 4.5;

    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const weftGrain = (hash2D(x & 255, 71) - 0.5) * 4.0;
      const microNoise = (hash2D(x & 255, y & 255) - 0.5) * 5.5;

      // Subtle herringbone / woven heavy cloak twill pattern
      const chevron = (((x >> 2) & 1) === 0 ? x + y : x - y) & 3;
      // Base #1f2533 = rgb(31, 37, 51)
      let r = 31;
      let g = 37;
      let b = 51;
      if (chevron === 0) {
        r = 25; g = 30; b = 43;
      } else if (chevron === 2) {
        r = 38; g = 45; b = 62;
      }

      // Soft tailored pleat highlight ridges running vertically down the cloak
      const pleat = Math.sin(u * Math.PI * 6) * 2.8;
      // Gentle downward ambient depth toward hem above the gold trim
      const drapeTint = (1 - vFromTop) * 2.2;

      // Side border piping + warm bronze/gold (#c89b44 = rgb(200, 155, 68)) bottom hem stripe
      const isSideTrim = x >= 6 && x <= 10 || x >= size - 11 && x <= size - 7;
      const isUpperRule = vFromTop >= 0.858 && vFromTop <= 0.874;
      const isMainHemStripe = vFromTop >= 0.892 && vFromTop <= 0.962;

      if (isMainHemStripe || isUpperRule) {
        // Warm woven bronze/gold #c89b44 with subtle metallic thread twill
        const goldTwill = ((x + y) & 3) === 0 ? -12 : ((x + y) & 3) === 2 ? 11 : 0;
        r = 200 + goldTwill;
        g = 155 + goldTwill * 0.82;
        b = 68 + goldTwill * 0.45;
        // Crisp dark keyline border around main bronze band
        if (vFromTop < 0.898 || vFromTop > 0.956) {
          r *= 0.72; g *= 0.72; b *= 0.72;
        }
      } else if (isSideTrim && vFromTop < 0.962) {
        // Subtle muted bronze side-edge piping
        r = 128; g = 101; b = 54;
      } else {
        r += pleat + drapeTint;
        g += pleat + drapeTint;
        b += pleat * 1.15 + drapeTint;
      }

      const delta = warpGrain * 0.45 + weftGrain * 0.45 + microNoise * 0.65;
      const idx = (y * size + x) * 4;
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
    const mat = new THREE.MeshToonMaterial({
      map: getCloakTexture(),
      gradientMap: toonGradient(),
      side: THREE.DoubleSide,
    });
    // Tint inner side (!gl_FrontFacing) to a rich dark slate lining while preserving cel-shading bands
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (!gl_FrontFacing) {
          diffuseColor.rgb = mix(diffuseColor.rgb * 0.74, vec3(0.168, 0.202, 0.262), 0.78);
        }`,
      );
    };
    mat.customProgramCacheKey = () => 'jedi-trooper-cloak-twosided-v1';
    sharedCloakMat = mat;
  }
  if (!sharedMantleMat) {
    sharedMantleMat = toonMat(0x1f2533);
  }
  if (!sharedBronzeMat) {
    sharedBronzeMat = toonMat(0xc89b44);
  }
  return {
    cloakMat: sharedCloakMat,
    mantleMat: sharedMantleMat,
    bronzeMat: sharedBronzeMat,
  };
}

/**
 * Procedural 256x256 Jedi / Tactical Tunic woven cloth CanvasTexture (#2a364a base):
 * - Dark charcoal-navy / slate-teal athletic linen-twill crosshatch weave
 * - Subtle warp & weft slub yarn variation and soft vertical athletic drape sheen
 * - Tailored #1d2636 felled panel seam grooves along side seams (u ~ 0.0 & u ~ 0.5)
 */
function getTunicTexture(): THREE.Texture {
  if (sharedTunicTex) return sharedTunicTex;

  if (typeof document === 'undefined') {
    const fallback = new THREE.DataTexture(new Uint8Array([42, 54, 74, 255]), 1, 1, THREE.RGBAFormat);
    fallback.wrapS = THREE.RepeatWrapping;
    fallback.wrapT = THREE.RepeatWrapping;
    fallback.colorSpace = THREE.SRGBColorSpace;
    fallback.needsUpdate = true;
    sharedTunicTex = fallback;
    return fallback;
  }

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Base #2a364a = rgb(42, 54, 74)
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const warpSlub = (hash2D(y & 255, 41) - 0.5) * 5.0;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const weftSlub = (hash2D(x & 255, 89) - 0.5) * 4.5;
      const microNoise = (hash2D(x & 255, y & 255) - 0.5) * 5.5;

      // Crisp fine woven Jedi linen-twill basket crosshatch
      const twillA = (x + y * 2) & 3;
      const basket = ((x >> 1) ^ (y >> 1)) & 1;
      let r = 42;
      let g = 54;
      let b = 74;
      if (twillA === 0) {
        r = 35; g = 46; b = 64; // #232e40 deep weave shadow thread
      } else if (twillA === 2) {
        r = 50; g = 65; b = 88; // #324158 slate-teal raised thread
      } else if (basket === 1) {
        r = 45; g = 58; b = 79;
      }

      // Subtle vertical athletic compression-panel sheen & gentle upward chest highlight
      const panelWave = Math.sin(u * Math.PI * 8) * 2.2;
      const upperSheen = (1 - v) * 2.5;
      r += panelWave + upperSheen * 0.75;
      g += panelWave + upperSheen * 0.9;
      b += panelWave * 1.15 + upperSheen;

      // Tailored felled side-seam grooves around u = 0/1 (left +X) and u = 0.5 (right -X)
      const seamDistA = Math.min(x, size - x);
      const seamDistB = Math.abs(x - (size >> 1));
      const seamDist = Math.min(seamDistA, seamDistB);
      let seamDelta = 0;
      if (seamDist <= 1) {
        seamDelta = -11; // crisp #1d2636 felled seam channel
      } else if (seamDist === 4 && ((y >> 2) & 1) === 0) {
        seamDelta = 6; // subtle slate-teal topstitch tick
      }

      const delta = warpSlub * 0.45 + weftSlub * 0.45 + microNoise * 0.6 + seamDelta;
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
  sharedTunicTex = tex;
  return tex;
}

function getTunicMaterials() {
  if (!sharedTunicMat) {
    sharedTunicMat = new THREE.MeshToonMaterial({
      map: getTunicTexture(),
      gradientMap: toonGradient(),
    });
  }
  if (!sharedCollarWrapMat) {
    sharedCollarWrapMat = toonMat(0xdfd8c8);
  }
  if (!sharedCollarUnderMat) {
    sharedCollarUnderMat = toonMat(0xc7beab);
  }
  if (!sharedCuffTrimMat) {
    sharedCuffTrimMat = toonMat(0x1d2636);
  }
  if (!sharedStrapMat) {
    sharedStrapMat = toonMat(0x261d17);
  }
  if (!sharedStrapSteelMat) {
    sharedStrapSteelMat = toonMat(0x94a0b0);
  }
  return {
    tunicMat: sharedTunicMat,
    collarWrapMat: sharedCollarWrapMat,
    collarUnderMat: sharedCollarUnderMat,
    cuffTrimMat: sharedCuffTrimMat,
    strapMat: sharedStrapMat,
    strapSteelMat: sharedStrapSteelMat,
  };
}

// ============================================================================
// JEDI TACTICAL TUNIC & 3/4 SLEEVE PRECOMPUTED TOPOLOGY CONSTANTS
// ============================================================================

const TUNIC_SEGS = 28;
const TUNIC_COLS = TUNIC_SEGS + 1;
const TUNIC_ROWS = 11;
const TUNIC_VERTS = TUNIC_ROWS * TUNIC_COLS;

const COLLAR_UNDER_ROWS = 6;
const COLLAR_UNDER_COLS = 9;
const COLLAR_UNDER_VERTS = COLLAR_UNDER_ROWS * COLLAR_UNDER_COLS;

const COLLAR_BAND_STATIONS = 10;
const COLLAR_BAND_COLS = 4; // 3D beveled cross-section (inner bevel -> raised face -> outer bevel)
const COLLAR_BAND_VERTS = COLLAR_BAND_STATIONS * COLLAR_BAND_COLS;

const LAPEL_STATIONS = 12;
const LAPEL_COLS = 4;
const LAPEL_VERTS = LAPEL_STATIONS * LAPEL_COLS;

const WAIST_BAND_ROWS = 4;
const WAIST_BAND_VERTS = WAIST_BAND_ROWS * TUNIC_COLS;

const STRAP_SEGS = 28;
const STRAP_STATIONS = STRAP_SEGS + 1;
const STRAP_COLS = 4;
const STRAP_VERTS = STRAP_STATIONS * STRAP_COLS;

const SLEEVE_SEGS = 18;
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
for (let j = 0; j < SLEEVE_COLS; j++) {
  const a = (j / SLEEVE_SEGS) * Math.PI * 2;
  SLEEVE_COS[j] = Math.cos(a);
  SLEEVE_SIN[j] = Math.sin(a);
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
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.9);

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
// GEOMETRY HELPERS (2003 CLONE WARS CEL-SHADED ARMOR & MANTLE SCULPTING)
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
  // (v00, v11, v01) & (v00, v10, v11) produce outward-pointing CCW normals!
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
 * Extrudes a 2D sagittal profile (in the Y-Z plane) with lateral half-thickness `halfW`
 * and outward CCW faces (used for the iconic Phase I Clone Trooper dorsal crest fin + 501st stripe).
 */
function buildSagittalFinGeometry(
  profile: [number, number][], // [y, z] ordered from front (+Z) -> over crown -> back (-Z)
  halfWTop: number,
  halfWBase: number,
  insetY = -0.014,
): THREE.BufferGeometry {
  const n = profile.length;
  const pos: number[] = [];
  const idx: number[] = [];

  // 4 vertices per station i: 0=TopLeft(+X), 1=TopRight(-X), 2=BaseLeft(+X), 3=BaseRight(-X)
  for (let i = 0; i < n; i++) {
    const [y, z] = profile[i];
    const tEnd = i === 0 || i === n - 1 ? 0.72 : 1.0;
    const wt = halfWTop * tEnd;
    const wb = halfWBase * tEnd;
    pos.push(wt, y, z);
    pos.push(-wt, y, z);
    pos.push(wb, y + insetY, z * 0.94);
    pos.push(-wb, y + insetY, z * 0.94);
  }

  for (let i = 0; i < n - 1; i++) {
    const a = i * 4;
    const b = (i + 1) * 4;
    // Top ridge (+Y/+Z/-Z outward): a0(+X,front), a1(-X,front), b0(+X,back), b1(-X,back)
    idx.push(a + 0, a + 1, b + 1, a + 0, b + 1, b + 0);
    // Left face (+X outward): a0(top,front), b0(top,back), b2(bot,back), a2(bot,front)
    idx.push(a + 0, b + 0, b + 2, a + 0, b + 2, a + 2);
    // Right face (-X outward): a1(top,front), a3(bot,front), b3(bot,back), b1(top,back)
    idx.push(a + 1, a + 3, b + 3, a + 1, b + 3, b + 1);
  }

  // Front endcap (+Z outward at i = 0)
  idx.push(0, 2, 3, 0, 3, 1);
  // Rear endcap (-Z outward at i = n - 1)
  const last = (n - 1) * 4;
  idx.push(last + 0, last + 1, last + 3, last + 0, last + 3, last + 2);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Curved surface-molded T-shaped visor geometry for the 2003 Clone Wars Phase I helmet.
 * Projects cleanly along the front face contour with fierce downward-slanted Tartakovsky eye wings
 * and a sharp vertical central mandible slit.
 */
function buildCloneTVisorGeometry(expand = 0, zLift = 0.0028): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];

  const frontZAt = (x: number, y: number): number => {
    // Match Clone shell front contour at y in [-0.095, +0.040] plus proud lift
    const baseRz = y > 0.01 ? 0.138 : THREE.MathUtils.lerp(0.136, 0.141, (-y) / 0.095);
    const rx = 0.118;
    const nx = Math.min(0.97, Math.abs(x) / rx);
    const curveZ = baseRz * Math.pow(Math.max(0, 1 - Math.pow(nx, 2.05)), 0.48);
    const chinPush = y < 0 ? Math.pow(Math.min(1, -y / 0.095), 1.3) * 0.008 * (1 - nx * 0.7) : 0;
    return curveZ + chinPush + zLift;
  };

  // 1. Horizontal T-visor eye wings: 9 X-stations from left temple (+0.094) to right temple (-0.094)
  const wingCols = 9;
  const maxX = 0.094 + expand;
  for (let i = 0; i < wingCols; i++) {
    const u = i / (wingCols - 1); // 0..1 (+X -> -X)
    const x = THREE.MathUtils.lerp(maxX, -maxX, u);
    const ax = Math.abs(x) / maxX; // 1 at outer temples, 0 at nasal bridge
    // Fierce 2003 Clone Wars V-scowl: higher at temples, sharp dip at center bridge
    const yTop = THREE.MathUtils.lerp(0.0235, 0.0365, Math.pow(ax, 0.85)) + expand;
    const yBot = THREE.MathUtils.lerp(0.0035, 0.0135, Math.pow(ax, 1.05)) - expand;
    // Taper outer tips cleanly
    const tipPinch = ax > 0.82 ? ((ax - 0.82) / 0.18) * 0.006 : 0;
    const yt = yTop - tipPinch * 0.4;
    const yb = yBot + tipPinch;

    pos.push(x, yt, frontZAt(x, yt));
    pos.push(x, yb, frontZAt(x, yb));
  }

  for (let i = 0; i < wingCols - 1; i++) {
    const v00 = i * 2; // top left-ish (+X)
    const v10 = v00 + 1; // bot left-ish (+X)
    const v01 = (i + 1) * 2; // top right-ish (-X)
    const v11 = v01 + 1; // bot right-ish (-X)
    // Outward normal toward +Z: (v00, v01, v11) & (v00, v11, v10)
    idx.push(v00, v01, v11, v00, v11, v10);
  }

  // 2. Vertical T-visor stem descending from nasal bridge (y = +0.008) to lower mandible (y = -0.093)
  const stemBase = pos.length / 3;
  const stemRows = 6;
  for (let r = 0; r < stemRows; r++) {
    const t = r / (stemRows - 1);
    const y = THREE.MathUtils.lerp(0.009 + expand * 0.3, -0.093 - expand, t);
    const hw = THREE.MathUtils.lerp(0.0175, 0.0122, t) + expand;
    pos.push(hw, y, frontZAt(hw, y));
    pos.push(-hw, y, frontZAt(-hw, y));
  }

  for (let r = 0; r < stemRows - 1; r++) {
    const v00 = stemBase + r * 2;
    const v01 = v00 + 1;
    const v10 = stemBase + (r + 1) * 2;
    const v11 = v10 + 1;
    idx.push(v00, v01, v11, v00, v11, v10);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a single sharp angular recessed Stormtrooper eye lens (sideSign: +1 = Left +X, -1 = Right -X)
 * contoured seamlessly onto the front face (+Z) of the Stormtrooper helmet.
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
 * Sculpted shoulder mantle & upturned Jedi-trooper collar cowl wrapping cleanly over
 * clavicles, deltoids (`upper_arm.L/R`), sternum, and upper back (`spine[2]`).
 */
function buildShoulderMantleGeometry(): THREE.BufferGeometry {
  const segs = 32;
  const cols = segs + 1;
  const pos: number[] = [];
  const idx: number[] = [];

  // Angle convention: 0 = Left (+X), PI/2 = Front (+Z), PI = Right (-X), 3PI/2 = Back (-Z)
  // Rings sweep from inner collar lip -> upturned high collar cowl -> trapezius/shoulder top -> draped lower hem
  const ringDefs = [
    { kind: 'collar_in', rScale: 0.95, yBase: 0.044, cowlLift: 0.048 },
    { kind: 'collar_top', rScale: 1.01, yBase: 0.050, cowlLift: 0.050 },
    { kind: 'neck_seam', rScale: 1.10, yBase: 0.045, cowlLift: 0.042 },
    { kind: 'mid_shoulder', rScale: 1.58, yBase: 0.032, cowlLift: 0.026 },
    { kind: 'outer_drape', rScale: 2.14, yBase: -0.032, cowlLift: 0.0 },
    { kind: 'under_lip', rScale: 2.02, yBase: -0.041, cowlLift: 0.0 },
  ] as const;

  for (let r = 0; r < ringDefs.length; r++) {
    const rd = ringDefs[r];
    for (let j = 0; j <= segs; j++) {
      const angle = (j / segs) * Math.PI * 2;
      const c = Math.cos(angle); // +X left, -X right
      const s = Math.sin(angle); // +Z front, -Z back

      // Base neck ring half-axes clearing neck + inner Jedi tunic collar wrap cleanly
      let rx = 0.116 * rd.rScale;
      let rz = (s >= 0 ? 0.088 : 0.104) * rd.rScale;

      if (rd.rScale > 1.2) {
        // Expand cleanly over tunic shoulders/deltoids (+-0.256 m), upper chest (+0.180 m), and upper back (-0.194 m)
        const tOut = (rd.rScale - 1.10) / (2.14 - 1.10);
        rx = THREE.MathUtils.lerp(0.132, 0.256, tOut);
        rz = s >= 0
          ? THREE.MathUtils.lerp(0.110, 0.180, tOut)
          : THREE.MathUtils.lerp(0.132, 0.194, tOut);
      }

      const sx = Math.sign(c) * Math.pow(Math.abs(c), 0.86);
      const sz = Math.sign(s) * Math.pow(Math.abs(s), 0.88);

      // Upturned collar cowl rises around sides and back of neck, dipping into a V-notch in front (+Z)
      const cowlMask = Math.max(0, 1 - Math.max(0, s) * 0.88);
      // Smooth trapezius/deltoid arch clears upper shoulder & sleeve deltoid caps while front/rear hems drape low
      const shoulderArch =
        rd.rScale > 1.3 && rd.rScale < 1.8
          ? Math.pow(Math.abs(c), 1.35) * 0.032
          : rd.rScale >= 1.8
            ? Math.pow(Math.abs(c), 1.45) * 0.096
            : 0;
      const backTailDrop = rd.rScale > 1.7 && s < 0 ? Math.pow(-s, 1.5) * 0.025 : 0;
      const chestVDrop = rd.rScale > 1.7 && s > 0 ? Math.pow(s, 1.8) * 0.014 : 0;

      const x = rx * sx;
      const y = rd.yBase + rd.cowlLift * cowlMask + shoulderArch - backTailDrop - chestVDrop;
      const z = rz * sz - 0.012;

      pos.push(x, y, z);
    }
  }

  // Note: Rings go from inner top collar outward and downward, so (v00, v01, v11) & (v00, v11, v10)
  // give outward/upward exterior normals!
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
// 1. 2003 CLONE WARS PHASE I 501ST CLONE TROOPER HELMET BUILDER
// ============================================================================

/**
 * Builds the 2003 Clone Wars cel-shaded Phase I Clone Trooper helmet (~0.264 m dome + dorsal fin):
 * - Glossy-white toon dome & sculpted curved jaw/cheek guards
 * - Sharp black T-shaped visor (#0d1118) recessed with gunmetal bevel & specular glint
 * - Central dorsal crest fin with cobalt-blue 501st stripe (#2a5ec4) + brow chevron
 * - Chin breath-filter pods, angled cheek vents, vocoder grille, side ear-comms cylinders & ink outlines
 * Origin at head center `(0, 0, 0)`, facing `+Z`, `+Y` up.
 */
export function buildCloneTrooperHelmet(stripeColor: THREE.ColorRepresentation = 0x2a5ec4): THREE.Group {
  const group = new THREE.Group();
  group.name = 'CloneTrooperHelmet';

  const whiteMat = toonMat(0xf4f7fb);
  const stripeMat = toonMat(stripeColor);
  const visorMat = toonMat(0x0d1118);
  const visorGlintMat = toonMat(0x2a364a);
  const darkTrimMat = toonMat(0x1b212c);
  const sealMat = toonMat(0x11151d);
  const metalMat = toonMat(0x8e99a8);

  // 1. Main contoured Phase I armor shell (~0.264 m height from y=-0.130 to y=+0.134)
  // Completely encloses all 237 mannequin DEF-head vertices with zero clipping
  const shellRings: HelmetRingSpec[] = [
    { y: -0.128, rx: 0.068, rzFront: 0.072, rzBack: 0.076, zShift: -0.004 }, // closed inner neck seal
    { y: -0.130, rx: 0.122, rzFront: 0.130, rzBack: 0.146, zShift: -0.002, cheekFlare: 0.010, chinWedge: 0.012 },
    { y: -0.092, rx: 0.124, rzFront: 0.134, rzBack: 0.146, zShift: -0.001, cheekFlare: 0.011, chinWedge: 0.012 },
    { y: -0.044, rx: 0.122, rzFront: 0.134, rzBack: 0.143, zShift: -0.002, cheekFlare: 0.008, chinWedge: 0.007 },
    { y: 0.006, rx: 0.119, rzFront: 0.136, rzBack: 0.139, zShift: -0.002, cheekFlare: 0.003 },
    { y: 0.036, rx: 0.119, rzFront: 0.141, rzBack: 0.138, zShift: -0.001 }, // crisp overhanging Tartakovsky brow shelf
    { y: 0.066, rx: 0.115, rzFront: 0.134, rzBack: 0.135, zShift: -0.003 },
    { y: 0.098, rx: 0.104, rzFront: 0.120, rzBack: 0.123, zShift: -0.004 },
    { y: 0.122, rx: 0.080, rzFront: 0.092, rzBack: 0.095, zShift: -0.005 },
    { y: 0.132, rx: 0.042, rzFront: 0.048, rzBack: 0.050, zShift: -0.005 },
    { y: 0.134, rx: 0.002, rzFront: 0.002, rzBack: 0.002, zShift: -0.005 }, // crown apex
  ];

  const shellMesh = new THREE.Mesh(buildLoftedHelmetGeometry(shellRings, 32), whiteMat);
  addInkOutline(shellMesh, 1.032);
  group.add(shellMesh);

  // Dark under-chin neck gasket disc so underside is dark armor seal
  const neckSeal = new THREE.Mesh(new THREE.CylinderGeometry(0.106, 0.074, 0.014, 20), sealMat);
  neckSeal.position.set(0, -0.125, -0.005);
  group.add(neckSeal);

  // 2. Recessed dark gunmetal T-visor frame + sleek #0d1118 black T-shaped visor + glossy highlight bar
  const visorBevel = new THREE.Mesh(buildCloneTVisorGeometry(0.0035, 0.0020), darkTrimMat);
  const visorCore = new THREE.Mesh(buildCloneTVisorGeometry(0.0, 0.0034), visorMat);
  group.add(visorBevel, visorCore);

  const glintGeo = new THREE.BoxGeometry(0.028, 0.0045, 0.003);
  const glint = new THREE.Mesh(glintGeo, visorGlintMat);
  glint.position.set(0.046, 0.024, 0.134);
  glint.rotation.set(0, 0.34, -0.14);
  group.add(glint);

  // 3. Sharp black horizontal brow band right above the T-visor + 501st blue forehead crest chevron
  const browBand = new THREE.Mesh(
    buildBrowBandGeometry(0.106, 0.036, 0.046, 0.119, 0.141, 0.0026),
    darkTrimMat,
  );
  group.add(browBand);

  // 501st Legion cobalt-blue (#2a5ec4) tactical brow chevron above nasal bridge
  for (const s of [-1, 1] as const) {
    const chev = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.0085, 0.006), stripeMat);
    chev.position.set(s * 0.022, 0.056, 0.136);
    chev.rotation.set(-0.18, s * 0.16, s * -0.18);
    group.add(chev);
  }
  const centerPlaque = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.034, 0.006), stripeMat);
  centerPlaque.position.set(0, 0.074, 0.129);
  centerPlaque.rotation.x = -0.34;
  group.add(centerPlaque);

  // 4. Iconic Phase I Central Dorsal Crest Fin + Cobalt-Blue 501st Stripe (#2a5ec4)
  const finProfile: [number, number][] = [
    [0.098, 0.112],
    [0.128, 0.082],
    [0.151, 0.038],
    [0.161, -0.008],
    [0.155, -0.056],
    [0.136, -0.098],
    [0.102, -0.128],
    [0.054, -0.142],
  ];
  const finMesh = new THREE.Mesh(buildSagittalFinGeometry(finProfile, 0.0075, 0.0115, -0.024), whiteMat);
  addInkOutline(finMesh, 1.045);
  group.add(finMesh);

  // Raised 501st cobalt-blue dorsal crest stripe hugging the top spine of the fin
  const stripeProfile: [number, number][] = finProfile.map(([y, z]) => [y + 0.0024, z + (z > 0 ? 0.0022 : -0.0015)]);
  const finStripe = new THREE.Mesh(buildSagittalFinGeometry(stripeProfile, 0.0052, 0.0062, -0.0085), stripeMat);
  group.add(finStripe);

  // 5. Curved cheek hollow plates & crisp dark cheek gill vents
  const cheekPlateGeo = new THREE.BoxGeometry(0.012, 0.044, 0.052);
  const gillGeo = new THREE.BoxGeometry(0.014, 0.0045, 0.024);
  for (const s of [-1, 1] as const) {
    const cheekHollow = new THREE.Mesh(cheekPlateGeo, darkTrimMat);
    cheekHollow.position.set(s * 0.088, -0.052, 0.086);
    cheekHollow.rotation.set(0.14, s * 0.62, s * -0.16);
    group.add(cheekHollow);

    for (let k = 0; k < 3; k++) {
      const gill = new THREE.Mesh(gillGeo, visorMat);
      gill.position.set(s * (0.091 - k * 0.001), -0.040 - k * 0.011, 0.088 - k * 0.004);
      gill.rotation.set(0.18, s * 0.62, s * -0.16);
      group.add(gill);
    }
  }

  // Lower mandible vocoder grille right below T-visor stem
  const vocoder = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.011, 0.010), visorMat);
  vocoder.position.set(0, -0.103, 0.141);
  vocoder.rotation.x = 0.14;
  group.add(vocoder);

  // 6. Dual Chin Breath-Filter Aerator Pods
  const podOuterGeo = new THREE.CylinderGeometry(0.0155, 0.0175, 0.022, 12);
  podOuterGeo.rotateX(Math.PI * 0.5);
  const podScreenGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.024, 10);
  podScreenGeo.rotateX(Math.PI * 0.5);
  const podCoreGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.0255, 8);
  podCoreGeo.rotateX(Math.PI * 0.5);

  for (const s of [-1, 1] as const) {
    const podGroup = new THREE.Group();
    podGroup.position.set(s * 0.036, -0.109, 0.128);
    podGroup.rotation.set(0.22, s * 0.26, 0);

    const outer = new THREE.Mesh(podOuterGeo, darkTrimMat);
    addInkOutline(outer, 1.06);
    const screen = new THREE.Mesh(podScreenGeo, metalMat);
    const core = new THREE.Mesh(podCoreGeo, visorMat);
    podGroup.add(outer, screen, core);
    group.add(podGroup);
  }

  // 7. Side Ear-Comms Cylinders (with subtle 501st accent cap & right-ear tactical comm antenna nib)
  const earBaseGeo = new THREE.CylinderGeometry(0.030, 0.033, 0.022, 14);
  earBaseGeo.rotateZ(Math.PI * 0.5);
  const earCapGeo = new THREE.CylinderGeometry(0.020, 0.020, 0.025, 12);
  earCapGeo.rotateZ(Math.PI * 0.5);
  const earSlotGeo = new THREE.BoxGeometry(0.027, 0.005, 0.026);

  for (const s of [-1, 1] as const) {
    const earGroup = new THREE.Group();
    earGroup.position.set(s * 0.121, -0.012, -0.010);
    earGroup.rotation.x = -0.15;

    const earBase = new THREE.Mesh(earBaseGeo, whiteMat);
    addInkOutline(earBase, 1.05);
    const earCap = new THREE.Mesh(earCapGeo, darkTrimMat);
    const earSlot = new THREE.Mesh(earSlotGeo, metalMat);
    earGroup.add(earBase, earCap, earSlot);

    // Compact ARC-style comm transponder stalk on right temple (-X)
    if (s === -1) {
      const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.068, 0.011), darkTrimMat);
      stalk.position.set(-0.012, 0.044, 0.0);
      addInkOutline(stalk, 1.08);
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.014, 0.018), stripeMat);
      tip.position.set(-0.012, 0.080, 0.003);
      earGroup.add(stalk, tip);
    }

    group.add(earGroup);
  }

  // Rear ventilation grille slot at base of occiput
  const rearVent = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.014, 0.010), darkTrimMat);
  rearVent.position.set(0, -0.098, -0.143);
  group.add(rearVent);

  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      if (m.material !== visorGlintMat && (m.material as THREE.Material).side !== THREE.BackSide) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
      m.frustumCulled = false;
    }
  });

  return group;
}

// ============================================================================
// 2. STORMTROOPER HELMET & E-11 BLASTER CARBINE BUILDERS (FOR ENEMIES)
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
// 3. CHARACTER GEAR (PLAYER CLONE TROOPER HELMET + MANTLE + VERLET CLOAK)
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
 * Attaches 2003 Clone Wars cel-shaded gear to an `Avatar`:
 * 1. Phase I 501st Clone Trooper Helmet tracked cleanly via world-space `head` + `spine[2]` basis
 *    (100% immune to bone local-axis quirks — never floats or faces backward).
 * 2. Sculpted shoulder mantle & upturned collar cowl with bronze clasps over `spine[2]` / `upper_arm.L/R`.
 * 3. Contoured cel-shaded Jedi / Tactical Tunic Shirt (`shirtGroup`: `#2a364a` woven cloth + `#dfd8c8`
 *    cream-ivory inner V-neck collar wrap + `#1d2636` surplice lapel & waist belt tuck + 3D diagonal
 *    tactical chest strap) & fitted 3/4 upper-arm sleeves (`sleeveL`, `sleeveR` with `#1d2636` cuffs).
 * 4. Flowing real-time 7x9 (63-vertex) Verlet cloth-physics cloak/cape with wind billow, cloth flutter,
 *    3 iterations of structural + shear + bend constraints, >2.0 m teleport auto-reset, and live
 *    multi-capsule torso/hips/back/legs collision.
 */
export class CharacterGear {
  readonly avatar: Avatar;
  readonly worldGroup = new THREE.Group();
  readonly helmetGroup: THREE.Group;
  readonly mantleGroup = new THREE.Group();
  readonly shirtGroup = new THREE.Group();
  readonly sleeveL = new THREE.Group();
  readonly sleeveR = new THREE.Group();
  readonly capeMesh: THREE.Mesh;

  private readonly tunicBody: DynamicMeshHandle;
  private readonly collarUnder: DynamicMeshHandle;
  private readonly collarBandR: DynamicMeshHandle;
  private readonly collarBandL: DynamicMeshHandle;
  private readonly lapelR: DynamicMeshHandle;
  private readonly lapelL: DynamicMeshHandle;
  private readonly waistBand: DynamicMeshHandle;
  private readonly tacticalStrap: DynamicMeshHandle;
  private readonly strapBuckleGroup = new THREE.Group();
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

  // Preallocated scratch vectors for zero-GC live tunic & 3/4 sleeve surface evaluation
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

    const { cloakMat, mantleMat, bronzeMat } = getCloakMaterials();
    const {
      tunicMat,
      collarWrapMat,
      collarUnderMat,
      cuffTrimMat,
      strapMat,
      strapSteelMat,
    } = getTunicMaterials();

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

    // 1. 2003 Clone Wars 501st Clone Trooper Helmet
    this.helmetGroup = buildCloneTrooperHelmet(opts.stripeColor ?? 0x2a5ec4);
    this.worldGroup.add(this.helmetGroup);

    // 2. Sculpted Shoulder Mantle / Collar Cowl + Dual Bronze Cloak Clasps
    this.mantleGroup.name = 'CloakShoulderMantle';
    const mantleMesh = new THREE.Mesh(buildShoulderMantleGeometry(), mantleMat);
    mantleMesh.castShadow = true;
    mantleMesh.receiveShadow = true;
    mantleMesh.frustumCulled = false;
    addInkOutline(mantleMesh, 1.026);
    this.mantleGroup.add(mantleMesh);

    const claspGeo = new THREE.CylinderGeometry(0.021, 0.024, 0.011, 8);
    claspGeo.rotateX(Math.PI * 0.5);
    for (const s of [-1, 1] as const) {
      const clasp = new THREE.Mesh(claspGeo, bronzeMat);
      clasp.position.set(s * 0.106, -0.006, 0.153);
      clasp.rotation.set(0.26, s * 0.28, 0);
      clasp.castShadow = true;
      clasp.frustumCulled = false;
      addInkOutline(clasp, 1.07);
      this.mantleGroup.add(clasp);
    }

    // Subtle draped bronze clasp cord across upper chest connecting the two clasps
    const cord = new THREE.Mesh(new THREE.BoxGeometry(0.188, 0.008, 0.009), bronzeMat);
    cord.position.set(0, -0.012, 0.162);
    cord.rotation.x = 0.22;
    cord.castShadow = true;
    cord.frustumCulled = false;
    this.mantleGroup.add(cord);

    this.worldGroup.add(this.mantleGroup);

    // 3. Fitted Cel-Shaded Jedi / Tactical Tunic Shirt (`shirtGroup`)
    this.shirtGroup.name = 'JediTacticalTunic';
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
      tunicMat,
      1.022,
    );
    this.tunicBody.mesh.name = 'JediTunicBody';
    this.shirtGroup.add(this.tunicBody.mesh);

    // #dfd8c8 Cream-ivory inner V-neck Jedi collar wrap (layered under-shield + left-over-right surplice folds)
    this.collarUnder = createDynamicMesh(
      COLLAR_UNDER_VERTS,
      buildGridIndices(COLLAR_UNDER_ROWS, COLLAR_UNDER_COLS, false),
      null,
      collarUnderMat,
      0,
    );
    this.collarUnder.mesh.name = 'JediCollarWrapUnder';

    this.collarBandR = createDynamicMesh(
      COLLAR_BAND_VERTS,
      buildGridIndices(COLLAR_BAND_STATIONS, COLLAR_BAND_COLS, false),
      null,
      collarWrapMat,
      0,
    );
    this.collarBandR.mesh.name = 'JediCollarWrapRight';

    this.collarBandL = createDynamicMesh(
      COLLAR_BAND_VERTS,
      buildGridIndices(COLLAR_BAND_STATIONS, COLLAR_BAND_COLS, false),
      null,
      collarWrapMat,
      0,
    );
    this.collarBandL.mesh.name = 'JediCollarWrapLeft';
    this.shirtGroup.add(this.collarUnder.mesh, this.collarBandR.mesh, this.collarBandL.mesh);

    // #1d2636 Outer Jedi surplice V-lapel trim + contoured waist belt-tuck trim meeting DenimJeans waistband
    this.lapelR = createDynamicMesh(
      LAPEL_VERTS,
      buildGridIndices(LAPEL_STATIONS, LAPEL_COLS, false),
      null,
      cuffTrimMat,
      0,
    );
    this.lapelR.mesh.name = 'JediSurpliceLapelRight';

    this.lapelL = createDynamicMesh(
      LAPEL_VERTS,
      buildGridIndices(LAPEL_STATIONS, LAPEL_COLS, false),
      null,
      cuffTrimMat,
      0,
    );
    this.lapelL.mesh.name = 'JediSurpliceLapelLeft';

    this.waistBand = createDynamicMesh(
      WAIST_BAND_VERTS,
      buildGridIndices(WAIST_BAND_ROWS, TUNIC_COLS, false),
      null,
      cuffTrimMat,
      1.018,
    );
    this.waistBand.mesh.name = 'JediWaistTuckBand';
    this.shirtGroup.add(this.lapelR.mesh, this.lapelL.mesh, this.waistBand.mesh);

    // 3D Diagonal Tactical Chest Strap + Cel-Shaded Bronze/Gunmetal Chest Buckle
    this.tacticalStrap = createDynamicMesh(
      STRAP_VERTS,
      buildGridIndices(STRAP_COLS, STRAP_STATIONS, false),
      null,
      strapMat,
      1.016,
    );
    this.tacticalStrap.mesh.name = 'JediDiagonalChestStrap';
    this.shirtGroup.add(this.tacticalStrap.mesh);

    this.strapBuckleGroup.name = 'TacticalChestStrapBuckle';
    const bFrameHoriz = new THREE.BoxGeometry(0.044, 0.0065, 0.009);
    const bFrameVert = new THREE.BoxGeometry(0.0065, 0.042, 0.009);
    const bTop = new THREE.Mesh(bFrameHoriz, bronzeMat);
    bTop.position.set(0, 0.0175, 0.003);
    const bBot = new THREE.Mesh(bFrameHoriz, bronzeMat);
    bBot.position.set(0, -0.0175, 0.003);
    const bLeft = new THREE.Mesh(bFrameVert, bronzeMat);
    bLeft.position.set(0.0188, 0, 0.003);
    const bRight = new THREE.Mesh(bFrameVert, bronzeMat);
    bRight.position.set(-0.0188, 0, 0.003);
    const bPinBar = new THREE.Mesh(new THREE.BoxGeometry(0.0055, 0.036, 0.0105), strapSteelMat);
    bPinBar.position.set(0, 0, 0.004);
    const bProng = new THREE.Mesh(new THREE.BoxGeometry(0.019, 0.0048, 0.011), strapSteelMat);
    bProng.position.set(-0.007, 0, 0.005);
    const bKeeper = new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.040, 0.010), cuffTrimMat);
    bKeeper.position.set(0.034, 0, 0.002);
    addInkOutline(bKeeper, 1.07);
    this.strapBuckleGroup.add(bTop, bBot, bLeft, bRight, bPinBar, bProng, bKeeper);
    this.strapBuckleGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        if ((m.material as THREE.Material).side !== THREE.BackSide) m.castShadow = true;
        m.frustumCulled = false;
      }
    });
    this.shirtGroup.add(this.strapBuckleGroup);
    this.worldGroup.add(this.shirtGroup);

    // 4. Fitted 3/4 Upper-Arm -> Upper-Forearm Sleeves (`sleeveL`, `sleeveR`) with #1d2636 Cuff Trim
    this.sleeveL.name = 'JediTunicSleeve_L';
    this.sleeveR.name = 'JediTunicSleeve_R';
    this.sleeveRigL = this.createSleeveRig('L', this.sleeveL, tunicMat, cuffTrimMat);
    this.sleeveRigR = this.createSleeveRig('R', this.sleeveR, tunicMat, cuffTrimMat);
    this.worldGroup.add(this.sleeveL, this.sleeveR);

    // 5. 7x9 = 63-vertex DoubleSide Toon Verlet Cloak / Cape Mesh
    const uvs = new Float32Array(CAPE_VERTS * 2);
    for (let r = 0; r < CAPE_ROWS; r++) {
      // v = 1.0 at top shoulder (Canvas y=0), v = 0.0 at bottom hem (Canvas y=255 -> bronze hem border stripe!)
      const v = 1 - r / (CAPE_ROWS - 1);
      for (let c = 0; c < CAPE_COLS; c++) {
        const u = c / (CAPE_COLS - 1);
        const uvIdx = (r * CAPE_COLS + c) * 2;
        uvs[uvIdx] = u;
        uvs[uvIdx + 1] = v;
      }
    }

    // Winding order: c=0 (+X Left) -> c=6 (-X Right), r=0 (+Y Top) -> r=8 (-Y Bottom)
    // (v00, v10, v11) & (v00, v11, v01) give outward normals pointing toward -Z (outer back of cloak)
    // so gl_FrontFacing === true on the outer #1f2533 surface and false on the dark slate inner lining!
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
    this.capeGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.8);

    this.capeMesh = new THREE.Mesh(this.capeGeo, cloakMat);
    this.capeMesh.name = 'VerletJediCloak';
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

  setVisible(v: boolean): void {
    this.userVisible = v;
    const vis = v && this.avatar.root.visible;
    this.worldGroup.visible = vis;
    this.helmetGroup.visible = vis;
    this.mantleGroup.visible = vis;
    this.shirtGroup.visible = vis;
    this.sleeveL.visible = vis;
    this.sleeveR.visible = vis;
    this.capeMesh.visible = vis;
    if (!vis) this.needsReset = true;
  }

  dispose(): void {
    this.shirtGroup.removeFromParent();
    this.sleeveL.removeFromParent();
    this.sleeveR.removeFromParent();
    this.helmetGroup.removeFromParent();
    this.mantleGroup.removeFromParent();
    this.capeMesh.removeFromParent();
    this.worldGroup.removeFromParent();
    for (const root of [
      this.shirtGroup,
      this.sleeveL,
      this.sleeveR,
      this.helmetGroup,
      this.mantleGroup,
      this.capeMesh,
      this.worldGroup,
    ]) {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.geometry) m.geometry.dispose();
      });
    }
  }

  /** Snaps helmet, shoulder mantle, and all 63 cloak vertices cleanly to the current animated pose. */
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
    this.worldGroup.visible = vis;
    this.helmetGroup.visible = vis;
    this.mantleGroup.visible = vis;
    this.shirtGroup.visible = vis;
    this.sleeveL.visible = vis;
    this.sleeveR.visible = vis;
    this.capeMesh.visible = vis;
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

    // 1. Pin Row 0 across animated shoulders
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
    this.capeGeo.boundingSphere!.radius = 1.65 * scale;
  }

  /**
   * Computes orthonormal world-space upper-chest & head bases from live bone world positions
   * (`head`, `spine[2]`, `spine[1]`, `spine[0]`, `hips`, `upper_arm.L/R`, `thigh.L/R`),
   * ensuring the helmet and shoulder mantle NEVER float, roll inverted, or face backward.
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
    // Blend slightly with hip lateral axis so extreme crossed-arm saber swings never twist the mantle >45 deg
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

    // Position shoulder mantle / collar cowl cleanly over clavicles & upper shoulders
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

    // 2. Head world basis: follows `head.matrixWorld` rotation (supporting `avatar.look` & animations)
    // while cross-validated against the position-derived `head + spine[2]` basis so any local bone-axis
    // quirk can NEVER invert or backward-flip the helmet!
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
      // Fallback pure position-derived head basis (`head - spine[2]` + `chestLeft` / `chestFwd`)
      this._headUp.copy(this._neckUp);
      this._headFwd.copy(this._chestFwd).addScaledVector(this._headUp, -this._chestFwd.dot(this._headUp));
      if (this._headFwd.lengthSq() < 1e-6) this._headFwd.set(0, 0, 1);
      this._headFwd.normalize();
      this._headLeft.crossVectors(this._headUp, this._headFwd).normalize();
    }

    this._basisMat.makeBasis(this._headLeft, this._headUp, this._headFwd);
    this.helmetGroup.quaternion.setFromRotationMatrix(this._basisMat);
    // Center helmet at geometric skull center (+0.128 m above DEF-head pivot, -0.005 m Z)
    this.helmetGroup.position
      .copy(this._headPos)
      .addScaledVector(this._headUp, 0.128 * scale)
      .addScaledVector(this._headFwd, -0.005 * scale);
    this.helmetGroup.scale.setScalar(scale);

    // 3. Live world-space Jedi Tunic (`shirtGroup`) & 3/4 Upper-Arm Sleeves (`sleeveL`, `sleeveR`)
    this.syncTunicAndSleeves(scale);

    return scale;
  }

  private createSleeveRig(
    side: 'L' | 'R',
    group: THREE.Group,
    tunicMat: THREE.Material,
    cuffMat: THREE.Material,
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
    // Rings advance distally along +D where (R1, R2, D) is right-handed (R1 x R2 = +D),
    // so flipWinding=true ((v00, v01, v11) & (v00, v11, v10)) yields outward CCW normals on both L & R!
    const body = createDynamicMesh(
      SLEEVE_VERTS,
      buildGridIndices(SLEEVE_ROWS, SLEEVE_COLS, true),
      uvs,
      tunicMat,
      1.028,
    );
    body.mesh.name = `JediTunicSleeveBody_${side}`;

    const cuff = createDynamicMesh(
      CUFF_VERTS,
      buildGridIndices(CUFF_ROWS, SLEEVE_COLS, true),
      null,
      cuffMat,
      1.030,
    );
    cuff.mesh.name = `JediTunicSleeveCuff_${side}`;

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

    const dx = this._surfWorld.x - this._spine1Pos.x;
    const dy = this._surfWorld.y - this._spine1Pos.y;
    const dz = this._surfWorld.z - this._spine1Pos.z;
    const invScale = 1 / scale;

    const o = vertIdx * 3;
    buf[o] = (dx * this._torsoLeft.x + dy * this._torsoLeft.y + dz * this._torsoLeft.z) * invScale;
    buf[o + 1] = (dx * this._torsoUp.x + dy * this._torsoUp.y + dz * this._torsoUp.z) * invScale;
    buf[o + 2] = (dx * this._torsoFwd.x + dy * this._torsoFwd.y + dz * this._torsoFwd.z) * invScale;
  }

  /**
   * Updates `shirtGroup` (`hips -> spine[0] -> spine[1] -> spine[2] -> shoulderAnchor`) and
   * `sleeveL` / `sleeveR` (`upper_arm -> forearm -> hand`) in world space with zero heap allocations.
   */
  private syncTunicAndSleeves(scale: number): void {
    // 1. Pelvis / DenimJeans waistband basis (100% matched to DenimJeans.computePelvisPose)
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

    // 2. Mid-torso reference basis for shirtGroup (anchored at geometric torso center `_spine1Pos`)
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

    // 3. Populate 11 live spine stations from deep inside DenimJeans belt up to helmet neck seal
    const st = this.torsoStations;

    // r=0: Closed inner waist-tuck bottom cap inside DenimJeans pelvis yoke
    st[0].left.copy(this._pelvisLeft);
    st[0].up.copy(this._pelvisUp);
    st[0].fwd.copy(this._pelvisFwd);
    st[0].center.copy(this._pelvisOrigin).addScaledVector(this._pelvisUp, 0.068 * scale);
    st[0].rx = 0.072; st[0].rzFront = 0.056; st[0].rzBack = 0.056; st[0].shoulderLift = 0;

    // r=1: Deep belt tuck inside DenimJeans leather belt (belt rx=0.161..0.166, rz=0.122..0.124)
    st[1].left.copy(this._pelvisLeft);
    st[1].up.copy(this._pelvisUp);
    st[1].fwd.copy(this._pelvisFwd);
    st[1].center
      .copy(this._pelvisOrigin)
      .addScaledVector(this._pelvisUp, 0.072 * scale)
      .addScaledVector(this._pelvisFwd, 0.003 * scale);
    st[1].rx = 0.139; st[1].rzFront = 0.106; st[1].rzBack = 0.106; st[1].shoulderLift = 0;

    // r=2: DenimJeans top waistband entry (pelvisYoke top lip y=0.110, rx=0.154, rz=0.116)
    st[2].left.copy(this._pelvisLeft);
    st[2].up.copy(this._pelvisUp);
    st[2].fwd.copy(this._pelvisFwd);
    st[2].center
      .copy(this._pelvisOrigin)
      .addScaledVector(this._pelvisUp, 0.109 * scale)
      .addScaledVector(this._pelvisFwd, 0.002 * scale);
    st[2].rx = 0.147; st[2].rzFront = 0.111; st[2].rzBack = 0.110; st[2].shoulderLift = 0;

    // r=3: Bloused Jedi tunic waist fold right above DenimJeans waistband
    this.setBlendedBasis(st[3].left, st[3].up, st[3].fwd, this._pelvisLeft, this._pelvisUp, this._torsoLeft, this._torsoUp, 0.25);
    this._tmp.lerpVectors(this._spine0Pos, this._spine1Pos, 0.28);
    st[3].center
      .copy(this._pelvisOrigin)
      .addScaledVector(this._pelvisUp, 0.130 * scale)
      .multiplyScalar(0.66)
      .addScaledVector(this._tmp, 0.34)
      .addScaledVector(st[3].fwd, 0.010 * scale);
    st[3].rx = 0.156; st[3].rzFront = 0.126; st[3].rzBack = 0.112; st[3].shoulderLift = 0;

    // r=4: Lower abdomen & obliques
    this.setBlendedBasis(st[4].left, st[4].up, st[4].fwd, this._pelvisLeft, this._pelvisUp, this._torsoLeft, this._torsoUp, 0.65);
    st[4].center
      .lerpVectors(this._spine0Pos, this._spine1Pos, 0.62)
      .addScaledVector(st[4].fwd, 0.018 * scale);
    st[4].rx = 0.152; st[4].rzFront = 0.128; st[4].rzBack = 0.114; st[4].shoulderLift = 0;

    // r=5: Mid-torso / solar plexus
    st[5].left.copy(this._torsoLeft);
    st[5].up.copy(this._torsoUp);
    st[5].fwd.copy(this._torsoFwd);
    st[5].center
      .lerpVectors(this._spine1Pos, this._spine2Pos, 0.22)
      .addScaledVector(this._torsoFwd, 0.014 * scale);
    st[5].rx = 0.165; st[5].rzFront = 0.132; st[5].rzBack = 0.128; st[5].shoulderLift = 0;

    // r=6: Athletic pectoral chest & latissimus back
    this.setBlendedBasis(st[6].left, st[6].up, st[6].fwd, this._torsoLeft, this._torsoUp, this._chestLeft, this._chestUp, 0.62);
    st[6].center
      .lerpVectors(this._spine1Pos, this._spine2Pos, 0.88)
      .addScaledVector(st[6].fwd, -0.004 * scale);
    st[6].rx = 0.184; st[6].rzFront = 0.144; st[6].rzBack = 0.162; st[6].shoulderLift = 0;

    // r=7: Upper chest & armpit / deltoid junction (just below mantleGroup hem)
    st[7].left.copy(this._chestLeft);
    st[7].up.copy(this._chestUp);
    st[7].fwd.copy(this._chestFwd);
    st[7].center
      .copy(this._shoulderAnchor)
      .addScaledVector(this._chestUp, -0.048 * scale)
      .addScaledVector(this._chestFwd, -0.006 * scale);
    st[7].rx = 0.206; st[7].rzFront = 0.156; st[7].rzBack = 0.170; st[7].shoulderLift = 0;

    // r=8: Clavicle & trapezius shoulder arch tucked cleanly inside mantleGroup
    st[8].left.copy(this._chestLeft);
    st[8].up.copy(this._chestUp);
    st[8].fwd.copy(this._chestFwd);
    st[8].center
      .copy(this._shoulderAnchor)
      .addScaledVector(this._chestUp, 0.016 * scale)
      .addScaledVector(this._chestFwd, -0.008 * scale);
    st[8].rx = 0.194; st[8].rzFront = 0.132; st[8].rzBack = 0.156; st[8].shoulderLift = 0.052;

    // r=9: Upper neck collar ring tucked into Clone Trooper helmet dark neck gasket
    st[9].left.copy(this._chestLeft);
    st[9].up.copy(this._chestUp);
    st[9].fwd.copy(this._chestFwd);
    st[9].center
      .copy(this._shoulderAnchor)
      .addScaledVector(this._chestUp, 0.052 * scale)
      .addScaledVector(this._chestFwd, -0.010 * scale);
    st[9].rx = 0.105; st[9].rzFront = 0.082; st[9].rzBack = 0.108; st[9].shoulderLift = 0.038;

    // r=10: Closed inner top neck cap
    st[10].left.copy(this._chestLeft);
    st[10].up.copy(this._chestUp);
    st[10].fwd.copy(this._chestFwd);
    st[10].center
      .copy(this._shoulderAnchor)
      .addScaledVector(this._chestUp, 0.076 * scale)
      .addScaledVector(this._chestFwd, -0.008 * scale);
    st[10].rx = 0.044; st[10].rzFront = 0.036; st[10].rzBack = 0.046; st[10].shoulderLift = 0.014;

    // 4. Write main contoured #2a364a Jedi Tunic vertices in shirtGroup local space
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

        const dx = this._surfWorld.x - this._spine1Pos.x;
        const dy = this._surfWorld.y - this._spine1Pos.y;
        const dz = this._surfWorld.z - this._spine1Pos.z;
        const o = (r * TUNIC_COLS + j) * 3;
        tBuf[o] = (dx * this._torsoLeft.x + dy * this._torsoLeft.y + dz * this._torsoLeft.z) * invScale;
        tBuf[o + 1] = (dx * this._torsoUp.x + dy * this._torsoUp.y + dz * this._torsoUp.z) * invScale;
        tBuf[o + 2] = (dx * this._torsoFwd.x + dy * this._torsoFwd.y + dz * this._torsoFwd.z) * invScale;
      }
    }
    this.finalizeDynamicMesh(this.tunicBody);

    // 5. #dfd8c8 Cream-Ivory Inner V-Neck Collar Wrap (under-shield + left-over-right surplice folds)
    const halfPI = Math.PI * 0.5;
    for (let r = 0; r < COLLAR_UNDER_ROWS; r++) {
      const tr = r / (COLLAR_UNDER_ROWS - 1); // 0 at sternum V-point -> 1 at upper neck
      const rowF = THREE.MathUtils.lerp(5.15, 9.0, tr);
      const halfAng = THREE.MathUtils.lerp(0.03, 1.02, Math.pow(tr, 0.86));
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

    // Right inner cream-ivory collar wrap band (tucks beneath left band at sternum V)
    this.writeSurfaceRibbon(
      this.collarBandR.buf,
      COLLAR_BAND_STATIONS,
      5.25,
      9.0,
      halfPI - 0.03,
      halfPI + 0.96,
      0.13,
      0.24,
      0.0018,
      0.0036,
      scale,
    );
    this.finalizeDynamicMesh(this.collarBandR);

    // Left overlapping cream-ivory collar wrap band (classic Jedi left-over-right surplice V)
    this.writeSurfaceRibbon(
      this.collarBandL.buf,
      COLLAR_BAND_STATIONS,
      5.05,
      9.0,
      halfPI + 0.11,
      halfPI - 0.96,
      0.13,
      0.24,
      0.0024,
      0.0046,
      scale,
    );
    this.finalizeDynamicMesh(this.collarBandL);

    // 6. #1d2636 Outer Jedi Surplice V-Lapel Edging & Waist Belt-Tuck Sash Band
    this.writeSurfaceRibbon(
      this.lapelR.buf,
      LAPEL_STATIONS,
      5.22,
      8.85,
      halfPI + 0.07,
      halfPI + 1.05,
      0.085,
      0.13,
      0.0020,
      0.0050,
      scale,
    );
    this.finalizeDynamicMesh(this.lapelR);

    this.writeSurfaceRibbon(
      this.lapelL.buf,
      LAPEL_STATIONS,
      2.65,
      8.85,
      halfPI + 0.32,
      halfPI - 1.05,
      0.075,
      0.13,
      0.0022,
      0.0055,
      scale,
    );
    this.finalizeDynamicMesh(this.lapelL);

    // Contoured #1d2636 waist belt-tuck trim band right where tunic meets DenimJeans waistband
    const waistRows = [2.02, 2.08, 2.66, 2.74];
    const waistLifts = [0.0008, 0.0032, 0.0032, 0.0008];
    for (let r = 0; r < WAIST_BAND_ROWS; r++) {
      for (let j = 0; j < TUNIC_COLS; j++) {
        const ang = (j / TUNIC_SEGS) * Math.PI * 2;
        this.writeTorsoLocalPoint(
          this.waistBand.buf,
          r * TUNIC_COLS + j,
          waistRows[r],
          ang,
          waistLifts[r],
          scale,
        );
      }
    }
    this.finalizeDynamicMesh(this.waistBand);

    // 7. 3D Beveled Diagonal Tactical Chest Strap (left shoulder -> sternum -> right hip -> back)
    const strapRowOffsets = [-0.24, -0.19, 0.19, 0.24];
    const strapLifts = [0.0018, 0.0068, 0.0068, 0.0018];
    for (let i = 0; i < STRAP_STATIONS; i++) {
      const ang = (i / STRAP_SEGS) * Math.PI * 2;
      const rowCenter = 5.28 + 2.32 * Math.cos(ang);
      for (let k = 0; k < STRAP_COLS; k++) {
        // Store layout: row=k (bottom->top across strap width), col=i (around torso 0..2PI)
        this.writeTorsoLocalPoint(
          this.tacticalStrap.buf,
          k * STRAP_STATIONS + i,
          rowCenter + strapRowOffsets[k],
          ang,
          strapLifts[k],
          scale,
        );
      }
    }
    this.finalizeDynamicMesh(this.tacticalStrap);

    // Orient & place 3D bronze/gunmetal tactical strap buckle on front-left pectoral
    const bAng = Math.PI * 0.34;
    const bAngNext = bAng + 0.08;
    const bRow0 = 5.28 + 2.32 * Math.cos(bAng);
    const bRow1 = 5.28 + 2.32 * Math.cos(bAngNext);
    this.sampleLocalVec(bRow0, bAng, 0.0070, scale, this._buckleP0);
    this.sampleLocalVec(bRow1, bAngNext, 0.0070, scale, this._buckleP1);
    this.sampleLocalVec(bRow0 + 0.22, bAng, 0.0070, scale, this._buckleP2);

    this._buckleTan.subVectors(this._buckleP1, this._buckleP0).normalize();
    this._buckleBit.subVectors(this._buckleP2, this._buckleP0);
    this._buckleBit.addScaledVector(this._buckleTan, -this._buckleBit.dot(this._buckleTan)).normalize();
    this._buckleNrm.crossVectors(this._buckleTan, this._buckleBit).normalize();
    this._buckleBit.crossVectors(this._buckleNrm, this._buckleTan).normalize();

    this._basisMat.makeBasis(this._buckleTan, this._buckleBit, this._buckleNrm);
    this.strapBuckleGroup.quaternion.setFromRotationMatrix(this._basisMat);
    this.strapBuckleGroup.position.copy(this._buckleP0);

    // 8. Update Fitted 3/4 Upper-Arm -> Upper-Forearm Sleeves (`sleeveL`, `sleeveR`)
    this.updateSleeveRig(this.sleeveRigL, this._armLPos, this._forearmLPos, this._handLPos, 1, scale);
    this.updateSleeveRig(this.sleeveRigR, this._armRPos, this._forearmRPos, this._handRPos, -1, scale);
  }

  private sampleLocalVec(
    rowFloat: number,
    angle: number,
    lift: number,
    scale: number,
    out: THREE.Vector3,
  ): void {
    // Reuse scratch slot 0 via temporary 3-float read without allocating
    const tmpArr = this._buckleScratch;
    this.writeTorsoLocalPoint(tmpArr, 0, rowFloat, angle, lift, scale);
    out.set(tmpArr[0], tmpArr[1], tmpArr[2]);
  }
  private readonly _buckleScratch = new Float32Array(3);

  /**
   * Writes a 4-column 3D beveled ribbon along `(rowStart, angStart) -> (rowEnd, angEnd)`
   * with outward CCW front normals (`c = 0..3` increasing angle from left `+X` toward right `-X`).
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
   * Parallel-transported twist-free 3/4 sleeve tracking from live `upper_arm -> forearm -> hand`
   * world positions with mitered elbow bend & live shoulder-mantle ceiling clearance clamp.
   */
  private updateSleeveRig(
    rig: SleeveRig,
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
      foreLen = 0.265 * scale;
    } else {
      this._foreDir.divideScalar(foreLen);
    }

    // Closed-form minimal-arc parallel transport from bind arm axis `e0 = sideSign * chestLeft` -> `upperDir`
    // Guarantees (R1, R2, D) is right-handed (R1 x R2 = +D) with zero twist pop on both L & R arms!
    this._armE0.copy(this._chestLeft).multiplyScalar(sideSign);
    // Notice: for sideSign = +1 (e0 = +chestLeft), chestUp x chestFwd = +chestLeft = e0.
    // For sideSign = -1 (e0 = -chestLeft), (-chestUp) x chestFwd = -chestLeft = e0!
    const baseR1 = this._tmp.copy(this._chestUp).multiplyScalar(sideSign);
    const baseR2 = this._chestFwd;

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

    // Mitered elbow bisector frame + anti-pinch radial expansion on sharp saber guard bends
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

    // Anchor sleeve group right at mid-sleeve (70% down upper arm) so addInkOutline scales symmetrically
    this._sleeveOrigin.copy(upperPos).addScaledVector(this._upperDir, upperLen * 0.70);
    this._basisMat.makeBasis(this._elbowR1, this._elbowR2, this._elbowDir);
    rig.group.quaternion.setFromRotationMatrix(this._basisMat);
    rig.group.position.copy(this._sleeveOrigin);
    rig.group.scale.setScalar(scale);

    // 9 tapered 3/4 sleeve rings: inner shoulder socket -> full deltoid cap -> bicep -> mitered elbow -> 36% forearm
    const segKinds = [0, 0, 0, 0, 0, 0, 1, 2, 2] as const; // 0=upperArm, 1=elbow, 2=forearm
    const segT = [-0.28, -0.18, -0.04, 0.25, 0.55, 0.83, 1.0, 0.18, 0.355] as const;
    const baseRadii = [0.042, 0.095, 0.097, 0.088, 0.083, 0.073, 0.070, 0.0765, 0.0795] as const;
    const medialPull = [0.024, 0.004, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0] as const;

    const invScale = 1 / scale;
    const bBuf = rig.body.buf;
    for (let r = 0; r < SLEEVE_ROWS; r++) {
      const kind = segKinds[r];
      const t = segT[r];
      let r1 = this._upperR1;
      let r2 = this._upperR2;
      let rad = baseRadii[r] * scale;

      if (kind === 0) {
        this._sleeveRingC
          .copy(upperPos)
          .addScaledVector(this._upperDir, upperLen * t)
          .addScaledVector(this._chestLeft, -sideSign * medialPull[r] * scale);
      } else if (kind === 1) {
        this._sleeveRingC.copy(forearmPos);
        r1 = this._elbowR1;
        r2 = this._elbowR2;
        rad *= elbowMiter;
      } else {
        this._sleeveRingC.copy(forearmPos).addScaledVector(this._foreDir, foreLen * t);
        r1 = this._foreR1;
        r2 = this._foreR2;
      }

      const clampUnderMantle = r <= 2;
      for (let j = 0; j < SLEEVE_COLS; j++) {
        const ca = SLEEVE_COS[j];
        const sa = SLEEVE_SIN[j];
        this._sleevePt
          .copy(this._sleeveRingC)
          .addScaledVector(r1, rad * ca)
          .addScaledVector(r2, rad * sa);

        if (clampUnderMantle) {
          this.clampPointUnderMantle(this._sleevePt, scale);
        }

        this.writeSleeveLocal(bBuf, r * SLEEVE_COLS + j, this._sleevePt, invScale);
      }
    }
    this.finalizeDynamicMesh(rig.body);

    // 5-ring sculpted #1d2636 3/4 sleeve cuff trim band (u = 0.285 .. 0.385 along forearm -> hand)
    const cuffU = [0.285, 0.294, 0.378, 0.386, 0.365] as const;
    const cuffRadii = [0.0785, 0.083, 0.0825, 0.0785, 0.048] as const;
    const cBuf = rig.cuff.buf;
    for (let r = 0; r < CUFF_ROWS; r++) {
      this._sleeveRingC.copy(forearmPos).addScaledVector(this._foreDir, foreLen * cuffU[r]);
      const rad = cuffRadii[r] * scale;
      for (let j = 0; j < SLEEVE_COLS; j++) {
        this._sleevePt
          .copy(this._sleeveRingC)
          .addScaledVector(this._foreR1, rad * SLEEVE_COS[j])
          .addScaledVector(this._foreR2, rad * SLEEVE_SIN[j]);
        this.writeSleeveLocal(cBuf, r * SLEEVE_COLS + j, this._sleevePt, invScale);
      }
    }
    this.finalizeDynamicMesh(rig.cuff);
  }

  /**
   * Softly clamps proximal shoulder-cap sleeve vertices beneath `mantleGroup`'s sculpted canopy
   * so high overhead lightsaber slashes or Force grips never clip through the shoulder mantle.
   */
  private clampPointUnderMantle(worldPt: THREE.Vector3, scale: number): void {
    const dx = worldPt.x - this._shoulderAnchor.x;
    const dy = worldPt.y - this._shoulderAnchor.y;
    const dz = worldPt.z - this._shoulderAnchor.z;

    const lx = (dx * this._chestLeft.x + dy * this._chestLeft.y + dz * this._chestLeft.z) / scale;
    const ly = (dx * this._chestUp.x + dy * this._chestUp.y + dz * this._chestUp.z) / scale;
    const lz = (dx * this._chestFwd.x + dy * this._chestFwd.y + dz * this._chestFwd.z) / scale;

    const nx = Math.abs(lx) / 0.244;
    const nz = (lz + 0.012) / (lz >= -0.012 ? 0.170 : 0.184);
    const radialNorm = Math.hypot(nx, nz);
    if (radialNorm < 0.90) {
      // Angularly-aware ceiling strictly beneath buildShoulderMantleGeometry()'s solid canopy
      const ang = Math.atan2(lz + 0.012, lx);
      const absCos = Math.abs(Math.cos(ang));
      const sinA = Math.sin(ang);
      const outerEdgeLy =
        -0.032 +
        Math.pow(absCos, 1.45) * 0.096 -
        (sinA < 0 ? Math.pow(-sinA, 1.5) * 0.025 : Math.pow(sinA, 1.8) * 0.014);
      const innerNeckLy = 0.045 + 0.042 * Math.max(0, 1 - Math.max(0, sinA) * 0.88);
      const ceilingLy = THREE.MathUtils.lerp(innerNeckLy, outerEdgeLy, Math.pow(radialNorm, 1.25)) - 0.005;
      if (ly > ceilingLy) {
        const weight = radialNorm > 0.78 ? 1 - (radialNorm - 0.78) / 0.12 : 1.0;
        worldPt.addScaledVector(this._chestUp, (ceilingLy - ly) * weight * scale);
      }
    }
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
   * behind the neck under the rear hem of the shoulder mantle, clamping rear clearance so forward
   * two-handed saber swings never pull the top corners through the shoulder blades.
   */
  private pinTopRow(scale: number): void {
    // Center pin behind base of neck / top of spine[2]
    this._pinC
      .copy(this._shoulderAnchor)
      .addScaledVector(this._chestUp, -0.022 * scale)
      .addScaledVector(this._chestFwd, -0.178 * scale);

    // Left (+X) & Right (-X) outer shoulder pins blended from live upper_arm.L/R & shoulder frame
    this._pinL
      .copy(this._armLPos)
      .addScaledVector(this._chestLeft, 0.028 * scale)
      .addScaledVector(this._chestUp, -0.010 * scale)
      .addScaledVector(this._chestFwd, -0.105 * scale)
      .multiplyScalar(0.55)
      .addScaledVector(this._shoulderAnchor, 0.45)
      .addScaledVector(this._chestLeft, 0.096 * scale)
      .addScaledVector(this._chestFwd, -0.072 * scale);

    this._pinR
      .copy(this._armRPos)
      .addScaledVector(this._chestLeft, -0.028 * scale)
      .addScaledVector(this._chestUp, -0.010 * scale)
      .addScaledVector(this._chestFwd, -0.105 * scale)
      .multiplyScalar(0.55)
      .addScaledVector(this._shoulderAnchor, 0.45)
      .addScaledVector(this._chestLeft, -0.096 * scale)
      .addScaledVector(this._chestFwd, -0.072 * scale);

    // Clamp forward projection so arm reach never drags outer shoulder pins into the upper back
    const minBackClearance = -0.152 * scale;
    for (const endPin of [this._pinL, this._pinR]) {
      const fwdProj = this._tmp.subVectors(endPin, this._shoulderAnchor).dot(this._chestFwd);
      if (fwdProj > minBackClearance) {
        endPin.addScaledVector(this._chestFwd, minBackClearance - fwdProj);
      }
    }

    for (let c = 0; c < CAPE_COLS; c++) {
      const u = c / (CAPE_COLS - 1); // 0 = Left (+X), 0.5 = Center, 1 = Right (-X)
      const s = 1 - 2 * u; // +1 .. 0 .. -1
      if (s >= 0) {
        this._pinTmp.lerpVectors(this._pinC, this._pinL, s);
      } else {
        this._pinTmp.lerpVectors(this._pinC, this._pinR, -s);
      }
      // Smooth curved back arch so row 0 nests flush beneath the contoured shoulder mantle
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

  /** Resets free rows (`1..8`) into a clean, collision-free drape down the character's back. */
  private snapCapeToRest(scale: number): void {
    // Drape axis follows character spine downward & slightly backward outside hips/calves
    this._tmp
      .subVectors(this._midThigh, this._shoulderAnchor)
      .normalize()
      .addScaledVector(this._chestFwd, -0.16)
      .normalize();

    for (let r = 1; r < CAPE_ROWS; r++) {
      const drop = r * ROW_STEP_Y * scale;
      const hw = ROW_HALF_WIDTH[r] * scale;
      const pleatDepth = (0.012 + (r / (CAPE_ROWS - 1)) * 0.022) * scale;

      for (let c = 0; c < CAPE_COLS; c++) {
        const u = c / (CAPE_COLS - 1);
        const s = 1 - 2 * u; // +1 Left -> -1 Right
        // Subtle tailored box-pleat wave along the lower cape
        const pleat = Math.cos(u * Math.PI * 3) * 0.008 * (r / (CAPE_ROWS - 1)) * scale;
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

    // Run collision projection so rest pose is 100% outside crouched / seated Speeder Bike poses too
    this.solveConstraintsAndCollisions(scale);
    for (let i = CAPE_COLS * 3; i < CAPE_VERTS * 3; i++) {
      this.prevPositions[i] = this.positions[i];
    }
    this.capePosAttr.needsUpdate = true;
    this.capeGeo.computeVertexNormals();
  }

  /** World-space Verlet step with gravity, velocity wind-billow, aerodynamic lift, and dynamic flutter. */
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

    // Aerodynamic wind-billow opposing movement + heroic cape lift at sprinting / skating / Flash / Speeder speeds
    const windDrag = Math.min(speed * 1.85, 28.0);
    const backBillow = 1.35 + Math.min(speed * 0.75, 11.5);
    const aeroLift = Math.min(speed * 0.34, 6.2);
    const flutterAmp = 0.35 + Math.min(speed * 0.62, 9.5);
    const flutterFreq = 7.5 + Math.min(speed * 0.75, 16.5);

    const advX = this.advectDelta.x;
    const advY = this.advectDelta.y;
    const advZ = this.advectDelta.z;

    const pos = this.positions;
    const prev = this.prevPositions;

    for (let r = 1; r < CAPE_ROWS; r++) {
      const rowFrac = r / (CAPE_ROWS - 1); // 0.125 .. 1.0 (heavier billow & flutter toward hem)
      const rowWeight = 0.42 + rowFrac * 0.82;
      const dragMag = windDrag * rowWeight;
      const billowMag = backBillow * (0.45 + rowFrac * 0.75);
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

        // Traveling vortex ripple across columns & down rows
        const phaseA = this.time * flutterFreq - r * 0.88 + c * 1.05;
        const phaseB = this.time * (flutterFreq * 1.34) - r * 1.15 - c * 0.82;
        const waveBack = (Math.sin(phaseA) * 0.68 + Math.cos(phaseB) * 0.32) * flutterAmp * rowFrac;
        const waveSide = Math.sin(phaseB + 0.9) * flutterAmp * 0.32 * rowFrac;

        // Subtle outward flare force keeps outer cape edges wide and dramatic in flight
        const sideSign = 1 - (2 * c) / (CAPE_COLS - 1);
        const spreadForce = sideSign * (0.45 + Math.min(speed * 0.12, 1.8)) * rowFrac * scale;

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
   * multi-capsule torso, pelvis/hips, thigh, and calf collision + ground floor guard.
   */
  private solveConstraintsAndCollisions(scale: number): void {
    const pos = this.positions;
    const prev = this.prevPositions;

    // Lowest sole plane so the mid-calf cape hem never sinks into terrain during deep skate crouches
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

      // 5. Live Body Capsule Collisions (Upper Back/Torso, Hips/Pelvis, Thighs, Shins/Calves)
      // Capsule A: Upper & mid torso shifted slightly toward the back so shoulder blades never poke through
      this._capA
        .copy(this._shoulderAnchor)
        .addScaledVector(this._chestFwd, -0.024 * scale);
      this._capB
        .copy(this._spine0Pos)
        .addScaledVector(this._chestFwd, -0.022 * scale);
      this.collideTaperedCapsule(this._capA, this._capB, 0.176 * scale, 0.166 * scale, true, scale);

      // Capsule B: Lower lumbar -> pelvis / DenimJeans waist & seat yoke
      this._capA
        .copy(this._spine0Pos)
        .addScaledVector(this._chestFwd, -0.018 * scale);
      this._capB
        .copy(this._midThigh)
        .addScaledVector(this._chestUp, -0.035 * scale)
        .addScaledVector(this._chestFwd, -0.024 * scale);
      this.collideTaperedCapsule(this._capA, this._capB, 0.170 * scale, 0.188 * scale, true, scale);

      // Capsules C & D: Left & Right thighs (clearing both mannequin legs & DenimJeans)
      this.collideTaperedCapsule(this._thighL, this._shinL, 0.122 * scale, 0.114 * scale, false, scale);
      this.collideTaperedCapsule(this._thighR, this._shinR, 0.122 * scale, 0.114 * scale, false, scale);

      // Capsules E & F: Left & Right shins/calves (clearing baggy skater jeans cuffs)
      this.collideTaperedCapsule(this._shinL, this._footL, 0.116 * scale, 0.112 * scale, false, scale);
      this.collideTaperedCapsule(this._shinR, this._footR, 0.116 * scale, 0.112 * scale, false, scale);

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
   * Pushes free cape vertices (`rows 1..8`) cleanly outside a tapered world-space capsule `a -> b`.
   * When `enforceBackSide` is true (torso & pelvis), any vertex entering from the front side of the
   * spine is redirected smoothly around/behind `-chestFwd` so the cape can NEVER wrap through the chest!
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
        // Back-hemisphere plane guard within torso/pelvis slab: prevents spin attacks or abrupt
        // backpedaling from ever trapping a cloth vertex in front of the ribcage/hips
        const cx = a.x + this._ab.x * THREE.MathUtils.clamp(rawT, 0, 1);
        const cy = a.y + this._ab.y * THREE.MathUtils.clamp(rawT, 0, 1);
        const cz = a.z + this._ab.z * THREE.MathUtils.clamp(rawT, 0, 1);
        const rx = px - cx;
        const ry = py - cy;
        const rz = pz - cz;
        const fwdDot = rx * fwdX + ry * fwdY + rz * fwdZ;
        const latDot = rx * leftX + ry * leftY + rz * leftZ;
        const halfLat = 0.215 * scale;
        if (fwdDot > -0.045 * scale && Math.abs(latDot) < halfLat) {
          const pushBack = fwdDot - -0.045 * scale;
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
          // If colliding with torso/hips and normal leans forward (+chestFwd), bias outward normal backward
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

        // Damp inward impact velocity so cloth glides smoothly over armor & jeans without jitter
        prev[o] += nx * push * 0.48;
        prev[o + 1] += ny * push * 0.48;
        prev[o + 2] += nz * push * 0.48;
      }
    }
  }
}
