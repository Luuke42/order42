import * as THREE from 'three';
import type { Avatar } from './avatar';
import { toonGradient } from '../core/toon';

const RADIAL = 10;
const ROWS = 9;
const VERTS_PER_LEG = RADIAL * ROWS; // 90 vertices per leg (180 total)
const PINNED_ROW = 3; // Rows 0..3 kinematic thigh->knee, Rows 4..8 free Verlet cloth
const SOLVER_ITERS = 3;
const MAX_DT = 0.033;
const TELEPORT_DIST = 2.0;
const REST_HIP_SPAN = 0.1733; // |thighL - thighR| on 1.78 m scaled UAL mannequin

// Kinematic fractions along thighPos -> shinPos for Rows 0..3
const KINEMATIC_THIGH_T = [0.12, 0.41, 0.71, 1.0] as const;
// Rest fractions along shinPos -> footPos for free Rows 4..8
const FREE_SHIN_T = [0.19, 0.38, 0.57, 0.76, 0.94] as const;

// Radii from Row 0 (upper thigh) -> Row 3 (knee) -> Row 8 (baggy skater cuff)
// Note: Row 0 uses slightly slimmer lateral X radius (0.079 m) so it tucks 100% cleanly inside the pelvis yoke.
const ROW_RADII = [0.098, 0.099, 0.097, 0.098, 0.102, 0.105, 0.107, 0.106, 0.104] as const;
const THIGH_FWD_OFFSET = [0.006, 0.012, 0.014, 0.010] as const;
const THIGH_OUT_OFFSET = [0.0, 0.006, 0.005, 0.002] as const;

const BASE_VERTICAL_REST = 0.0785; // ~0.393 m lower leg drape across 5 segments
const SHIN_CAPSULE_RADIUS = 0.074;
const SHIN_CAPSULE_MARGIN = 0.012;

const RING_SIN_1 = Math.sin(Math.PI / RADIAL);
const RING_SIN_3 = Math.sin((3 * Math.PI) / RADIAL);

// Precomputed unit circle table around leg frame
const COS_TABLE = new Float32Array(RADIAL);
const SIN_TABLE = new Float32Array(RADIAL);
for (let j = 0; j < RADIAL; j++) {
  const a = (j / RADIAL) * Math.PI * 2;
  COS_TABLE[j] = Math.cos(a);
  SIN_TABLE[j] = Math.sin(a);
}

// Shared cached materials & procedural texture
let sharedDenimTex: THREE.Texture | null = null;
let sharedDenimMat: THREE.MeshToonMaterial | null = null;
let sharedBeltMat: THREE.MeshToonMaterial | null = null;
let sharedBuckleMat: THREE.MeshToonMaterial | null = null;

function hash2D(x: number, y: number): number {
  let n = (x * 374761393 + y * 668265263) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/**
 * Procedural 256x256 indigo denim CanvasTexture:
 * - Diagonal 3x1 indigo twill weave (#294772 base with #213a60 / #385c8e micro-stripes)
 * - Subtle slub yarn grain and soft thigh/knee whiskering fade
 * - Crisp golden-ochre (#d69b3e) felled-seam topstitching along side seams & cuff hem
 */
function getDenimTexture(): THREE.Texture {
  if (sharedDenimTex) return sharedDenimTex;

  if (typeof document === 'undefined') {
    const fallback = new THREE.DataTexture(new Uint8Array([41, 71, 114, 255]), 1, 1, THREE.RGBAFormat);
    fallback.wrapS = THREE.RepeatWrapping;
    fallback.wrapT = THREE.RepeatWrapping;
    fallback.colorSpace = THREE.SRGBColorSpace;
    fallback.needsUpdate = true;
    sharedDenimTex = fallback;
    return fallback;
  }

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Base #294772 = (41, 71, 114), Dark twill #213a60 = (33, 58, 96), Light twill #385c8e = (56, 92, 142)
  for (let y = 0; y < size; y++) {
    const v = y / size;
    // Slight vertical slub yarn variation (periodic mod 256)
    const warpSlub = (hash2D(y & 255, 17) - 0.5) * 6.5;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const weftSlub = (hash2D(x & 255, 53) - 0.5) * 5.5;
      const microGrain = (hash2D(x & 255, y & 255) - 0.5) * 8.0;

      // Diagonal right-hand 4-px twill rib (tiles cleanly across 256)
      const diag = (x + y * 2) & 3;
      let r = 41;
      let g = 71;
      let b = 114;
      if (diag === 0) {
        r = 33; g = 58; b = 96; // #213a60 deep indigo groove
      } else if (diag === 2) {
        r = 56; g = 92; b = 142; // #385c8e raised twill ridge
      } else if (diag === 1) {
        r = 45; g = 76; b = 121;
      }

      // Subtle thigh & knee fade + horizontal whisker creases centered around front/back panel (u ~ 0.5, v ~ 0.22..0.56)
      const dxCenter = (u - 0.5) / 0.30;
      const dyFade = (v - 0.37) / 0.21;
      const radialFade = Math.max(0, 1 - (dxCenter * dxCenter + dyFade * dyFade));
      let fadeLift = radialFade * radialFade * 17.0;

      // Whisker ripples near upper thigh & knee crease
      if (radialFade > 0.05) {
        const curveY = y + Math.round(dxCenter * dxCenter * 9);
        const whiskerWave = Math.sin((curveY / size) * Math.PI * 26);
        if (whiskerWave > 0.35) {
          fadeLift += (whiskerWave - 0.35) * radialFade * 13.0;
        }
      }

      // Felled dark seam grooves right at inseam (x near 0) and outseam (x near 255)
      let seamShade = 0;
      if (x <= 2 || x >= 253) seamShade = -14;
      else if (x === 249) seamShade = -9;

      // Folded cuff hem shadow near bottom (y >= 248)
      if (y >= 249) seamShade -= 10;

      const delta = warpSlub * 0.45 + weftSlub * 0.55 + microGrain + seamShade;
      const idx = (y * size + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(r + delta + fadeLift * 0.78)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(g + delta + fadeLift * 0.94)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b + delta + fadeLift * 1.12)));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Crisp golden-ochre (#d69b3e) topstitching along side seams & ankle cuff hem
  ctx.strokeStyle = '#d69b3e';
  ctx.lineCap = 'round';

  // Double-needle outseam topstitching (near u = 1.0 -> x = 245.5 & 251.5)
  ctx.lineWidth = 2.0;
  ctx.setLineDash([5, 3]);
  ctx.beginPath();
  ctx.moveTo(245.5, 0);
  ctx.lineTo(245.5, size);
  ctx.moveTo(251.5, 0);
  ctx.lineTo(251.5, size);
  // Single-needle inseam topstitching (near u = 0.0 -> x = 4.5)
  ctx.moveTo(4.5, 0);
  ctx.lineTo(4.5, size);
  ctx.stroke();

  // Horizontal chain-stitch cuff hem line near bottom (v ~ 0.96 -> y = 245.5)
  ctx.lineWidth = 2.1;
  ctx.setLineDash([5, 3]);
  ctx.beginPath();
  ctx.moveTo(0, 245.5);
  ctx.lineTo(size, 245.5);
  ctx.stroke();
  ctx.setLineDash([]);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  sharedDenimTex = tex;
  return tex;
}

function getMaterials() {
  if (!sharedDenimMat) {
    sharedDenimMat = new THREE.MeshToonMaterial({
      map: getDenimTexture(),
      gradientMap: toonGradient(),
      side: THREE.DoubleSide,
    });
  }
  if (!sharedBeltMat) {
    sharedBeltMat = new THREE.MeshToonMaterial({
      color: 0x3a2518,
      gradientMap: toonGradient(),
    });
  }
  if (!sharedBuckleMat) {
    sharedBuckleMat = new THREE.MeshToonMaterial({
      color: 0xd0d6dc,
      gradientMap: toonGradient(),
    });
  }
  return {
    denimMat: sharedDenimMat,
    beltMat: sharedBeltMat,
    buckleMat: sharedBuckleMat,
  };
}

function stadiumPoint(angle: number, rx: number, rz: number, powX = 0.9, powZ = 0.92, out = new THREE.Vector2()): THREE.Vector2 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const sx = Math.sign(c) * Math.pow(Math.abs(c), powX);
  const sz = Math.sign(s) * Math.pow(Math.abs(s), powZ);
  return out.set(rx * sx, rz * sz);
}

/**
 * Contoured anatomical pelvis/waist yoke (~0.165-0.171 m half-width, ~0.115-0.121 m half-depth, 0.22 m height)
 * with closed top waist lip and closed bottom saddle so no hollow interior is ever visible.
 */
function buildPelvisYokeGeometry(): THREE.BufferGeometry {
  const segs = 28;
  // Rings ordered from inner-top waist cap -> outer profile down to bottom hip -> inner-bottom saddle cap
  const rings: { y: number; rx: number; rz: number; v: number }[] = [
    { y: 0.106, rx: 0.085, rz: 0.062, v: 0.04 },
    { y: 0.110, rx: 0.154, rz: 0.116, v: 0.05 },
    { y: 0.066, rx: 0.163, rz: 0.119, v: 0.10 },
    { y: 0.012, rx: 0.171, rz: 0.121, v: 0.16 },
    { y: -0.052, rx: 0.171, rz: 0.118, v: 0.23 },
    { y: -0.110, rx: 0.166, rz: 0.111, v: 0.29 },
    { y: -0.112, rx: 0.025, rz: 0.032, v: 0.31 },
  ];

  const cols = segs + 1;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const p2 = new THREE.Vector2();

  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    for (let j = 0; j <= segs; j++) {
      const t = j / segs;
      const angle = t * Math.PI * 2;
      stadiumPoint(angle, ring.rx, ring.rz, 0.9, 0.92, p2);
      pos.push(p2.x, ring.y, p2.y);

      // Map outer left/right hips (cos = +-1 -> t = 0, 0.5, 1.0) to u = 1.0 so golden side-seam stitching aligns with legs
      const panelU = 1 - Math.abs(1 - ((t * 4) % 2));
      uvs.push(panelU, ring.v);
    }
  }

  for (let r = 0; r < rings.length - 1; r++) {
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
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 3D contoured dark brown leather belt band snugly wrapping the upper waist of the pelvis yoke.
 */
function buildLeatherBeltGeometry(): THREE.BufferGeometry {
  const segs = 28;
  const rings: { y: number; rx: number; rz: number }[] = [
    { y: 0.100, rx: 0.149, rz: 0.112 },
    { y: 0.101, rx: 0.161, rz: 0.122 },
    { y: 0.064, rx: 0.166, rz: 0.124 },
    { y: 0.063, rx: 0.155, rz: 0.115 },
  ];

  const cols = segs + 1;
  const pos: number[] = [];
  const idx: number[] = [];
  const p2 = new THREE.Vector2();

  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    for (let j = 0; j <= segs; j++) {
      const angle = (j / segs) * Math.PI * 2;
      stadiumPoint(angle, ring.rx, ring.rz, 0.9, 0.92, p2);
      pos.push(p2.x, ring.y, p2.y);
    }
  }

  for (let r = 0; r < rings.length - 1; r++) {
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

/**
 * Curved 5-point shield back pocket patch molded flush onto the back seat (-Z) of the pelvis yoke.
 */
function buildBackPocketGeometry(sideSign: -1 | 1): THREE.BufferGeometry {
  // Center angle around back (-PI/2), offset left/right
  const centerAngle = -Math.PI * 0.5 + sideSign * 0.43;
  const halfSpan = 0.21;
  const yTop = 0.030;
  const yMid = -0.034;
  const yTip = -0.062;
  const lift = 0.0035; // sits cleanly proud of pelvis surface without z-fighting

  //Interpolate pelvis rx/rz by y
  const sampleSurface = (ang: number, y: number): [number, number, number] => {
    const t = THREE.MathUtils.clamp((0.066 - y) / (0.066 - -0.052), 0, 1);
    const rx = THREE.MathUtils.lerp(0.163, 0.171, t) + lift;
    const rz = THREE.MathUtils.lerp(0.119, 0.118, t) + lift;
    const pt = stadiumPoint(ang, rx, rz, 0.9, 0.92);
    return [pt.x, y, pt.y];
  };

  const aL = centerAngle - halfSpan;
  const aM = centerAngle;
  const aR = centerAngle + halfSpan;

  // 6 vertices: top-left, top-mid, top-right, mid-left, mid-right, bottom-center tip
  const verts: [number, number, number][] = [
    sampleSurface(aL, yTop),
    sampleSurface(aM, yTop),
    sampleSurface(aR, yTop),
    sampleSurface(aL * 0.96 + aM * 0.04, yMid),
    sampleSurface(aR * 0.96 + aM * 0.04, yMid),
    sampleSurface(aM, yTip),
  ];

  // UVs aligned so side edges hit golden topstitching (u near 0.01 & 0.99) and bottom V hits golden hem stitch (v ~ 0.96)
  const uvs = [
    0.01, 0.14,
    0.50, 0.14,
    0.99, 0.14,
    0.01, 0.95,
    0.99, 0.95,
    0.50, 0.97,
  ];

  const pos: number[] = [];
  for (const v of verts) pos.push(v[0], v[1], v[2]);

  // Ensure outward normal points toward -Z (away from pelvis origin)
  const idx = [
    0, 1, 3,
    1, 5, 3,
    1, 2, 5,
    2, 4, 5,
  ];

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

interface LegCloth {
  side: 'L' | 'R';
  mesh: THREE.Mesh;
  geo: THREE.BufferGeometry;
  posAttr: THREE.BufferAttribute;
  positions: Float32Array; // 90 * 3
  prevPositions: Float32Array; // 90 * 3
}

function createLegCloth(side: 'L' | 'R', mat: THREE.Material): LegCloth {
  const positions = new Float32Array(VERTS_PER_LEG * 3);
  const prevPositions = new Float32Array(VERTS_PER_LEG * 3);
  const uvs = new Float32Array(VERTS_PER_LEG * 2);

  for (let r = 0; r < ROWS; r++) {
    const v = 0.06 + (r / (ROWS - 1)) * 0.92; // 0.06 at upper thigh -> 0.98 at ankle cuff hem
    for (let j = 0; j < RADIAL; j++) {
      // Symmetric 2-panel tailoring UV (0 at inseam, 1 at outseam, 0.5 at front knee/thigh & back calf)
      // Avoids seam wrap distortion across j = 9 -> 0 while preserving exact 90 shared vertices per leg!
      const rawPanel = j <= 5 ? j / 5 : (10 - j) / 5; // 1..0 for j=0..5 (+sideLeft -> -sideLeft)
      // For Left leg, +sideLeft (j=0) is outer outseam (u=1); for Right leg, -sideLeft (j=5) is outer outseam (u=1)
      const u = side === 'L' ? 1 - rawPanel : rawPanel;
      const uvIdx = (r * RADIAL + j) * 2;
      uvs[uvIdx] = u;
      uvs[uvIdx + 1] = v;
    }
  }

  const indices: number[] = [];
  for (let r = 0; r < ROWS - 1; r++) {
    const rowA = r * RADIAL;
    const rowB = (r + 1) * RADIAL;
    for (let j = 0; j < RADIAL; j++) {
      const jNext = (j + 1) % RADIAL;
      const v00 = rowA + j;
      const v01 = rowA + jNext;
      const v10 = rowB + j;
      const v11 = rowB + jNext;
      indices.push(v00, v01, v11, v00, v11, v10);
    }
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.2);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `DenimJeansLeg_${side}`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  return { side, mesh, geo, posAttr, positions, prevPositions };
}

/**
 * Cel-shaded indigo denim jeans with dark brown leather belt, brushed silver buckle,
 * world-space anatomical hip/pelvis fit, and real-time Verlet cloth-physics baggy skater cuffs.
 */
export class DenimJeans {
  readonly avatar: Avatar;
  readonly clothGroup = new THREE.Group();
  readonly worldGroup: THREE.Group;

  private readonly pelvisGroup = new THREE.Group();
  private readonly legs: Record<'L' | 'R', LegCloth>;

  private userVisible = true;
  private needsReset = true;
  private time = 0;
  private prevDt = 1 / 60;

  private readonly prevHipsPos = new THREE.Vector3();
  private readonly smoothedVel = new THREE.Vector3();
  private readonly advectDelta = new THREE.Vector3();

  // Preallocated scratch math objects for zero-GC per-frame updates
  private readonly _hipsPos = new THREE.Vector3();
  private readonly _spinePos = new THREE.Vector3();
  private readonly _thighL = new THREE.Vector3();
  private readonly _thighR = new THREE.Vector3();
  private readonly _shinPos = new THREE.Vector3();
  private readonly _footPos = new THREE.Vector3();
  private readonly _midThigh = new THREE.Vector3();
  private readonly _pelvisAnchor = new THREE.Vector3();
  private readonly _pelvisLeft = new THREE.Vector3();
  private readonly _pelvisUp = new THREE.Vector3();
  private readonly _pelvisFwd = new THREE.Vector3();
  private readonly _basisMat = new THREE.Matrix4();

  private readonly _thighDown = new THREE.Vector3();
  private readonly _thighFront = new THREE.Vector3();
  private readonly _thighLeft = new THREE.Vector3();
  private readonly _shinDown = new THREE.Vector3();
  private readonly _shinFront = new THREE.Vector3();
  private readonly _shinLeft = new THREE.Vector3();
  private readonly _kneeDown = new THREE.Vector3();
  private readonly _kneeFront = new THREE.Vector3();
  private readonly _kneeLeft = new THREE.Vector3();
  private readonly _ringCenter = new THREE.Vector3();
  private readonly _velDir = new THREE.Vector3();
  private readonly _ab = new THREE.Vector3();
  private readonly _capCenter = new THREE.Vector3();
  private readonly _tmp = new THREE.Vector3();

  constructor(avatar: Avatar) {
    this.avatar = avatar;
    this.clothGroup.name = 'DenimJeans';
    this.worldGroup = this.clothGroup;

    const { denimMat, beltMat, buckleMat } = getMaterials();

    // 1. Pelvis yoke + leather belt + belt loops + silver buckle + back pockets
    const yokeMesh = new THREE.Mesh(buildPelvisYokeGeometry(), denimMat);
    yokeMesh.castShadow = true;
    yokeMesh.receiveShadow = true;
    this.pelvisGroup.add(yokeMesh);

    const beltMesh = new THREE.Mesh(buildLeatherBeltGeometry(), beltMat);
    beltMesh.castShadow = true;
    beltMesh.receiveShadow = true;
    this.pelvisGroup.add(beltMesh);

    // 5 denim belt loops spaced around the waist
    const loopGeo = new THREE.BoxGeometry(0.013, 0.044, 0.009);
    const loopAngles = [
      Math.PI * 0.5 - 0.50, // front-left
      Math.PI * 0.5 + 0.50, // front-right
      0, // left hip
      Math.PI, // right hip
      -Math.PI * 0.5, // center back
    ];
    for (const ang of loopAngles) {
      const pt = stadiumPoint(ang, 0.165, 0.125, 0.9, 0.92);
      const loop = new THREE.Mesh(loopGeo, denimMat);
      loop.position.set(pt.x, 0.082, pt.y);
      loop.rotation.y = Math.atan2(pt.x, pt.y);
      loop.castShadow = true;
      this.pelvisGroup.add(loop);
    }

    // Framed brushed silver belt buckle (#d0d6dc) on front (+Z)
    const buckleGroup = new THREE.Group();
    buckleGroup.position.set(0, 0.082, 0.124);
    const barHoriz = new THREE.BoxGeometry(0.048, 0.0075, 0.011);
    const barVert = new THREE.BoxGeometry(0.0075, 0.044, 0.011);
    const topBar = new THREE.Mesh(barHoriz, buckleMat);
    topBar.position.y = 0.0182;
    const botBar = new THREE.Mesh(barHoriz, buckleMat);
    botBar.position.y = -0.0182;
    const leftBar = new THREE.Mesh(barVert, buckleMat);
    leftBar.position.x = 0.0202;
    const rightBar = new THREE.Mesh(barVert, buckleMat);
    rightBar.position.x = -0.0202;
    const prong = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.0055, 0.012), buckleMat);
    prong.position.set(-0.005, 0, 0.001);
    buckleGroup.add(topBar, botBar, leftBar, rightBar, prong);
    this.pelvisGroup.add(buckleGroup);

    // Two subtle back pocket patches
    const pocketL = new THREE.Mesh(buildBackPocketGeometry(1), denimMat);
    const pocketR = new THREE.Mesh(buildBackPocketGeometry(-1), denimMat);
    pocketL.castShadow = true;
    pocketR.castShadow = true;
    this.pelvisGroup.add(pocketL, pocketR);

    this.pelvisGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.frustumCulled = false;
    });
    this.clothGroup.add(this.pelvisGroup);

    // 2. Left & Right continuous tubular Verlet cloth pant legs
    this.legs = {
      L: createLegCloth('L', denimMat),
      R: createLegCloth('R', denimMat),
    };
    this.clothGroup.add(this.legs.L.mesh, this.legs.R.mesh);

    if (this.avatar.root.parent) {
      this.avatar.root.parent.add(this.clothGroup);
    }

    this.reset();
  }

  /** Optional explicit scene attachment; otherwise attaches lazily to `avatar.root.parent` on `update()`. */
  setScene(scene: THREE.Object3D): void {
    if (this.clothGroup.parent !== scene) {
      scene.add(this.clothGroup);
    }
  }

  /** Alias for `setScene` for caller convenience. */
  attachToScene(scene: THREE.Object3D): void {
    this.setScene(scene);
  }

  setVisible(v: boolean): void {
    this.userVisible = v;
    const vis = v && this.avatar.root.visible;
    this.clothGroup.visible = vis;
    if (!vis) this.needsReset = true;
  }

  /** Detaches world-space group and disposes per-instance cloth & pelvis geometries. */
  dispose(): void {
    this.clothGroup.removeFromParent();
    this.clothGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry) m.geometry.dispose();
    });
  }

  /** Snaps waist yoke and all 180 cloth vertices cleanly to the current animated leg pose. */
  reset(): void {
    this.avatar.root.updateMatrixWorld(true);
    const scale = this.computePelvisPose();
    this.prevHipsPos.copy(this._hipsPos);
    this.smoothedVel.set(0, 0, 0);
    this.advectDelta.set(0, 0, 0);
    this.updateLeg(this.legs.L, this._thighL, 0, scale, true);
    this.updateLeg(this.legs.R, this._thighR, 0, scale, true);
    this.needsReset = false;
  }

  update(dt: number): void {
    if (!this.clothGroup.parent && this.avatar.root.parent) {
      this.avatar.root.parent.add(this.clothGroup);
    }

    const vis = this.userVisible && this.avatar.root.visible;
    this.clothGroup.visible = vis;
    if (!vis) {
      this.needsReset = true;
      return;
    }

    this.avatar.hips.updateWorldMatrix(true, true);
    const scale = this.computePelvisPose();

    const clampedDt = Math.min(Math.max(dt, 0), MAX_DT);
    const moveDelta = this._tmp.copy(this._hipsPos).sub(this.prevHipsPos);
    const moveDist = moveDelta.length();

    if (this.needsReset || moveDist > TELEPORT_DIST) {
      this.prevHipsPos.copy(this._hipsPos);
      this.smoothedVel.set(0, 0, 0);
      this.advectDelta.set(0, 0, 0);
      this.updateLeg(this.legs.L, this._thighL, 0, scale, true);
      this.updateLeg(this.legs.R, this._thighR, 0, scale, true);
      this.needsReset = false;
      return;
    }

    if (clampedDt > 1e-5) {
      this.time += clampedDt;
      // Instantaneous hips velocity blended smoothly for aerodynamic billow
      const instVx = moveDelta.x / clampedDt;
      const instVy = moveDelta.y / clampedDt;
      const instVz = moveDelta.z / clampedDt;
      const blend = 1 - Math.exp(-clampedDt * 18);
      this.smoothedVel.x += (instVx - this.smoothedVel.x) * blend;
      this.smoothedVel.y += (instVy - this.smoothedVel.y) * blend;
      this.smoothedVel.z += (instVz - this.smoothedVel.z) * blend;

      // Partial reference-frame advection keeps high-speed motion (Flash super-speed / Speeder Bike)
      // completely free of taffy stretching while preserving natural world-space swing & aerodynamic billow
      const maxWorldLag = 0.042 * scale;
      let carry = 0.52;
      if (moveDist > maxWorldLag) {
        carry = Math.max(carry, 1 - maxWorldLag / moveDist);
      }
      this.advectDelta.copy(moveDelta).multiplyScalar(carry);
    } else {
      this.advectDelta.set(0, 0, 0);
    }

    this.prevHipsPos.copy(this._hipsPos);

    this.updateLeg(this.legs.L, this._thighL, clampedDt, scale, false);
    this.updateLeg(this.legs.R, this._thighR, clampedDt, scale, false);

    if (clampedDt > 1e-5) this.prevDt = clampedDt;
  }

  /**
   * Computes orthonormal world-space pelvis basis directly from live bone world positions
   * (`hips`, `spine[0]`, `thigh.L`, `thigh.R`) — 100% immune to bone local-axis roll quirks.
   */
  private computePelvisPose(): number {
    this.avatar.hips.getWorldPosition(this._hipsPos);
    this.avatar.spine[0].getWorldPosition(this._spinePos);
    this.avatar.leg.L[0].getWorldPosition(this._thighL);
    this.avatar.leg.R[0].getWorldPosition(this._thighR);

    this._midThigh.addVectors(this._thighL, this._thighR).multiplyScalar(0.5);
    this._pelvisLeft.subVectors(this._thighL, this._thighR);
    const hipSpan = this._pelvisLeft.length();
    const scale = hipSpan > 1e-4 ? THREE.MathUtils.clamp(hipSpan / REST_HIP_SPAN, 0.5, 2.0) : 1.0;

    if (hipSpan > 1e-5) {
      this._pelvisLeft.divideScalar(hipSpan);
    } else {
      this._pelvisLeft.set(1, 0, 0);
    }

    // Blend hips & midThigh so pelvis->spine[0] aligns cleanly with true anatomical torso vertical
    this._pelvisAnchor.copy(this._hipsPos).multiplyScalar(0.35).addScaledVector(this._midThigh, 0.65);
    this._pelvisUp.subVectors(this._spinePos, this._pelvisAnchor);
    if (this._pelvisUp.lengthSq() < 1e-8) this._pelvisUp.set(0, 1, 0);
    this._pelvisUp.normalize();

    // Right-handed basis: +X = character Left, +Y = pelvis Up, +Z = character Front (pelvisLeft x pelvisUp)
    this._pelvisFwd.crossVectors(this._pelvisLeft, this._pelvisUp);
    if (this._pelvisFwd.lengthSq() < 1e-8) this._pelvisFwd.set(0, 0, 1);
    this._pelvisFwd.normalize();

    this._pelvisUp.crossVectors(this._pelvisFwd, this._pelvisLeft).normalize();

    this._basisMat.makeBasis(this._pelvisLeft, this._pelvisUp, this._pelvisFwd);
    this.pelvisGroup.quaternion.setFromRotationMatrix(this._basisMat);
    this.pelvisGroup.position
      .copy(this._midThigh)
      .addScaledVector(this._pelvisUp, 0.022 * scale)
      .addScaledVector(this._pelvisFwd, -0.003 * scale);
    this.pelvisGroup.scale.setScalar(scale);

    return scale;
  }

  private updateLeg(
    leg: LegCloth,
    thighPos: THREE.Vector3,
    dt: number,
    scale: number,
    snapToRest: boolean,
  ): void {
    const chain = this.avatar.leg[leg.side];
    chain[1].getWorldPosition(this._shinPos);
    chain[2].getWorldPosition(this._footPos);

    const outwardSign = leg.side === 'L' ? 1 : -1;

    // 1. Orthonormal thigh frame (singularity-free across standing, skating, sitting on bike, flips)
    this._thighDown.subVectors(this._shinPos, thighPos);
    if (this._thighDown.lengthSq() < 1e-8) this._thighDown.copy(this._pelvisUp).negate();
    else this._thighDown.normalize();

    this._thighFront.crossVectors(this._thighDown, this._pelvisLeft);
    if (this._thighFront.lengthSq() < 0.02) {
      this._thighFront.copy(this._pelvisFwd).addScaledVector(this._thighDown, -this._pelvisFwd.dot(this._thighDown));
      if (this._thighFront.lengthSq() < 1e-6) this._thighFront.copy(this._pelvisUp);
    }
    this._thighFront.normalize();
    this._thighLeft.crossVectors(this._thighFront, this._thighDown).normalize();

    // 2. Orthonormal shin frame
    this._shinDown.subVectors(this._footPos, this._shinPos);
    const shinLen = this._shinDown.length();
    if (shinLen < 1e-5) this._shinDown.copy(this._thighDown);
    else this._shinDown.divideScalar(shinLen);

    this._shinFront.crossVectors(this._shinDown, this._thighLeft);
    if (this._shinFront.lengthSq() < 0.02) {
      this._shinFront.copy(this._thighFront).addScaledVector(this._shinDown, -this._thighFront.dot(this._shinDown));
      if (this._shinFront.lengthSq() < 1e-6) this._shinFront.copy(this._pelvisFwd);
    }
    this._shinFront.normalize();
    this._shinLeft.crossVectors(this._shinFront, this._shinDown).normalize();

    // 3. Mitered knee joint frame at Row 3 so 90-deg crouches & Speeder Bike sitting fold cleanly
    this._kneeDown.addVectors(this._thighDown, this._shinDown);
    if (this._kneeDown.lengthSq() < 1e-5) this._kneeDown.copy(this._thighDown);
    else this._kneeDown.normalize();
    this._kneeFront.crossVectors(this._kneeDown, this._thighLeft);
    if (this._kneeFront.lengthSq() < 1e-5) this._kneeFront.copy(this._thighFront);
    else this._kneeFront.normalize();
    this._kneeLeft.crossVectors(this._kneeFront, this._kneeDown).normalize();

    const pos = leg.positions;
    const prev = leg.prevPositions;

    // 4. Kinematic upper-thigh -> knee rings (Rows 0..3)
    for (let r = 0; r <= PINNED_ROW; r++) {
      const t = KINEMATIC_THIGH_T[r];
      const radZ = ROW_RADII[r] * scale;
      // Row 0 uses slimmer lateral X radius (0.079 m) so it nests seamlessly inside the pelvis yoke
      const radX = (r === 0 ? 0.079 : ROW_RADII[r]) * scale;
      const fwdOff = THIGH_FWD_OFFSET[r] * scale;
      const outOff = THIGH_OUT_OFFSET[r] * scale * outwardSign;

      const axisLeft = r === PINNED_ROW ? this._kneeLeft : this._thighLeft;
      const axisFront = r === PINNED_ROW ? this._kneeFront : this._thighFront;

      this._ringCenter
        .lerpVectors(thighPos, this._shinPos, t)
        .addScaledVector(this._thighFront, fwdOff)
        .addScaledVector(this._thighLeft, outOff);

      const rowBase = r * RADIAL;
      for (let j = 0; j < RADIAL; j++) {
        const c = COS_TABLE[j] * radX;
        const s = SIN_TABLE[j] * radZ;
        const px = this._ringCenter.x + axisLeft.x * c + axisFront.x * s;
        const py = this._ringCenter.y + axisLeft.y * c + axisFront.y * s;
        const pz = this._ringCenter.z + axisLeft.z * c + axisFront.z * s;

        const o = (rowBase + j) * 3;
        pos[o] = px;
        pos[o + 1] = py;
        pos[o + 2] = pz;
        prev[o] = px;
        prev[o + 1] = py;
        prev[o + 2] = pz;
      }
    }

    // 5. Snap free Verlet rows (Rows 4..8) cleanly to rest pose on reset / teleport
    if (snapToRest) {
      for (let r = PINNED_ROW + 1; r < ROWS; r++) {
        const t = FREE_SHIN_T[r - (PINNED_ROW + 1)];
        const rad = ROW_RADII[r] * scale;
        const calfBackOffset = Math.sin(Math.PI * t) * 0.022 * scale;

        this._ringCenter
          .lerpVectors(this._shinPos, this._footPos, t)
          .addScaledVector(this._shinFront, -calfBackOffset);

        const rowBase = r * RADIAL;
        for (let j = 0; j < RADIAL; j++) {
          const c = COS_TABLE[j] * rad;
          const s = SIN_TABLE[j] * rad;
          const px = this._ringCenter.x + this._shinLeft.x * c + this._shinFront.x * s;
          const py = this._ringCenter.y + this._shinLeft.y * c + this._shinFront.y * s;
          const pz = this._ringCenter.z + this._shinLeft.z * c + this._shinFront.z * s;

          const o = (rowBase + j) * 3;
          pos[o] = px;
          pos[o + 1] = py;
          pos[o + 2] = pz;
          prev[o] = px;
          prev[o + 1] = py;
          prev[o + 2] = pz;
        }
      }

      leg.posAttr.needsUpdate = true;
      leg.geo.computeVertexNormals();
      leg.geo.boundingSphere!.center.copy(this._shinPos);
      leg.geo.boundingSphere!.radius = 0.9 * scale;
      return;
    }

    // 6. Live Verlet physics integration for Rows 4..8
    if (dt > 1e-5) {
      const dtSq = dt * dt;
      const dtRatio = THREE.MathUtils.clamp(dt / this.prevDt, 0.7, 1.3);
      const damping = 0.962 * dtRatio;

      const speed = this.smoothedVel.length();
      if (speed > 1e-4) {
        this._velDir.copy(this.smoothedVel).divideScalar(speed);
      } else {
        this._velDir.set(0, 0, 0);
      }

      // Aerodynamic drag opposing character movement + dynamic flutter
      const baseDrag = Math.min(speed * 1.45, 19.5);
      const puffAmp = Math.min(speed * 0.24, 3.2);
      const liftAmp = Math.min(speed * 0.15, 2.1);
      const flutterAmp = 0.16 + Math.min(speed * 0.44, 6.4);
      const flutterFreq = 9.5 + Math.min(speed * 0.85, 18.0);
      const sidePhase = leg.side === 'L' ? 0.0 : 1.7;

      const advX = this.advectDelta.x;
      const advY = this.advectDelta.y;
      const advZ = this.advectDelta.z;

      for (let r = PINNED_ROW + 1; r < ROWS; r++) {
        const cuffWeight = 0.46 + (r - PINNED_ROW) * 0.135; // looser billow toward ankle cuff
        const dragMag = baseDrag * cuffWeight;
        const rowBase = r * RADIAL;
        // Soft shin-guide target keeps loose cuffs wrapped around deeply bent knees/shins while preserving full cloth sway & wind billow!
        const shinT = FREE_SHIN_T[r - (PINNED_ROW + 1)];
        const goalRad = ROW_RADII[r] * scale;
        const guideK = (46 - (r - PINNED_ROW) * 6.5);
        this._ringCenter.lerpVectors(this._shinPos, this._footPos, shinT);

        for (let j = 0; j < RADIAL; j++) {
          const o = (rowBase + j) * 3;

          const px = pos[o] + advX;
          const py = pos[o + 1] + advY;
          const pz = pos[o + 2] + advZ;

          const pvx = prev[o] + advX;
          const pvy = prev[o + 1] + advY;
          const pvz = prev[o + 2] + advZ;

          const vx = (px - pvx) * damping;
          const vy = (py - pvy) * damping;
          const vz = (pz - pvz) * damping;

          // Outward radial unit direction in current shin plane
          const c = COS_TABLE[j];
          const s = SIN_TABLE[j];
          const rx = this._shinLeft.x * c + this._shinFront.x * s;
          const ry = this._shinLeft.y * c + this._shinFront.y * s;
          const rz = this._shinLeft.z * c + this._shinFront.z * s;

          const gx = this._ringCenter.x + rx * goalRad;
          const gy = this._ringCenter.y + ry * goalRad;
          const gz = this._ringCenter.z + rz * goalRad;

          const wave = Math.sin(this.time * flutterFreq + j * 1.2566 - r * 0.92 + sidePhase);
          const flutter = wave * flutterAmp * cuffWeight;

          const ax = -this._velDir.x * dragMag + rx * (puffAmp + flutter) + (gx - px) * guideK;
          const ay = -9.8 - this._velDir.y * dragMag * 0.45 + liftAmp + ry * (puffAmp + flutter) + (gy - py) * guideK;
          const az = -this._velDir.z * dragMag + rz * (puffAmp + flutter) + (gz - pz) * guideK;

          prev[o] = px;
          prev[o + 1] = py;
          prev[o + 2] = pz;

          pos[o] = px + vx + ax * dtSq;
          pos[o + 1] = py + vy + ay * dtSq;
          pos[o + 2] = pz + vz + az * dtSq;
        }
      }
    }

    // 7. Constraint solver (3 iterations per frame)
    const restV = Math.min(BASE_VERTICAL_REST * scale, shinLen > 0.05 ? (shinLen * 0.94) / 5 : BASE_VERTICAL_REST * scale);
    this._ab.subVectors(this._footPos, this._shinPos);
    const abLenSq = Math.max(this._ab.lengthSq(), 1e-6);

    for (let iter = 0; iter < SOLVER_ITERS; iter++) {
      const isLastIter = iter === SOLVER_ITERS - 1;

      // (a) Vertical structural springs (row r-1 <-> row r)
      for (let r = PINNED_ROW + 1; r < ROWS; r++) {
        const pinnedAbove = r - 1 === PINNED_ROW;
        const wAbove = pinnedAbove ? 0.0 : 0.36;
        const wCur = pinnedAbove ? 0.98 : 0.62;
        const upperBase = (r - 1) * RADIAL;
        const curBase = r * RADIAL;

        for (let j = 0; j < RADIAL; j++) {
          const oA = (upperBase + j) * 3;
          const oB = (curBase + j) * 3;

          const dx = pos[oB] - pos[oA];
          const dy = pos[oB + 1] - pos[oA + 1];
          const dz = pos[oB + 2] - pos[oA + 2];
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist < 1e-6) continue;

          // Hard max-stretch clamp on final pass prevents any stretch distortion at extreme speed
          let target = restV;
          if (isLastIter && dist > restV * 1.04) target = restV * 1.04;
          const diff = (dist - target) / dist;

          pos[oA] += dx * diff * wAbove;
          pos[oA + 1] += dy * diff * wAbove;
          pos[oA + 2] += dz * diff * wAbove;

          pos[oB] -= dx * diff * wCur;
          pos[oB + 1] -= dy * diff * wCur;
          pos[oB + 2] -= dz * diff * wCur;
        }
      }

      // (b) Circumferential ring springs + soft 3-step cross-chord springs (keeps crisp tubular cuff shape)
      for (let r = PINNED_ROW + 1; r < ROWS; r++) {
        const rad = ROW_RADII[r] * scale;
        const restAdj = 2 * rad * RING_SIN_1;
        const restChord = 2 * rad * RING_SIN_3;
        const curBase = r * RADIAL;

        for (let j = 0; j < RADIAL; j++) {
          const oA = (curBase + j) * 3;
          const oB = (curBase + ((j + 1) % RADIAL)) * 3;

          let dx = pos[oB] - pos[oA];
          let dy = pos[oB + 1] - pos[oA + 1];
          let dz = pos[oB + 2] - pos[oA + 2];
          let dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist > 1e-6) {
            const corr = ((dist - restAdj) / dist) * 0.43;
            pos[oA] += dx * corr;
            pos[oA + 1] += dy * corr;
            pos[oA + 2] += dz * corr;
            pos[oB] -= dx * corr;
            pos[oB + 1] -= dy * corr;
            pos[oB + 2] -= dz * corr;
          }

          // Cross-chord flexural spring prevents flattening while allowing natural denim folds
          const oC = (curBase + ((j + 3) % RADIAL)) * 3;
          dx = pos[oC] - pos[oA];
          dy = pos[oC + 1] - pos[oA + 1];
          dz = pos[oC + 2] - pos[oA + 2];
          dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist > 1e-6) {
            const corr = ((dist - restChord) / dist) * 0.15;
            pos[oA] += dx * corr;
            pos[oA + 1] += dy * corr;
            pos[oA + 2] += dz * corr;
            pos[oC] -= dx * corr;
            pos[oC + 1] -= dy * corr;
            pos[oC + 2] -= dz * corr;
          }
        }
      }

      // (c) Diagonal shear springs (both diagonals between row r-1 and row r for crisp fold stability)
      for (let r = PINNED_ROW + 1; r < ROWS; r++) {
        const pinnedAbove = r - 1 === PINNED_ROW;
        const wAbove = pinnedAbove ? 0.0 : 0.18;
        const wCur = pinnedAbove ? 0.38 : 0.22;
        const avgRingEdge = (ROW_RADII[r - 1] + ROW_RADII[r]) * scale * RING_SIN_1;
        const restDiag = Math.hypot(restV, avgRingEdge);
        const upperBase = (r - 1) * RADIAL;
        const curBase = r * RADIAL;

        for (let j = 0; j < RADIAL; j++) {
          const jNext = (j + 1) % RADIAL;

          // Diagonal 1: (r-1, j) <-> (r, j+1)
          let oA = (upperBase + j) * 3;
          let oB = (curBase + jNext) * 3;
          let dx = pos[oB] - pos[oA];
          let dy = pos[oB + 1] - pos[oA + 1];
          let dz = pos[oB + 2] - pos[oA + 2];
          let dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist > 1e-6) {
            const diff = (dist - restDiag) / dist;
            pos[oA] += dx * diff * wAbove;
            pos[oA + 1] += dy * diff * wAbove;
            pos[oA + 2] += dz * diff * wAbove;
            pos[oB] -= dx * diff * wCur;
            pos[oB + 1] -= dy * diff * wCur;
            pos[oB + 2] -= dz * diff * wCur;
          }

          // Diagonal 2: (r-1, j+1) <-> (r, j)
          oA = (upperBase + jNext) * 3;
          oB = (curBase + j) * 3;
          dx = pos[oB] - pos[oA];
          dy = pos[oB + 1] - pos[oA + 1];
          dz = pos[oB + 2] - pos[oA + 2];
          dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist > 1e-6) {
            const diff = (dist - restDiag) / dist;
            pos[oA] += dx * diff * wAbove;
            pos[oA + 1] += dy * diff * wAbove;
            pos[oA + 2] += dz * diff * wAbove;
            pos[oB] -= dx * diff * wCur;
            pos[oB + 1] -= dy * diff * wCur;
            pos[oB + 2] -= dz * diff * wCur;
          }
        }
      }

      // (d) Live Shin/Calf Capsule Collision (shinPos -> footPos, radius 0.068 m + margin)
      for (let r = PINNED_ROW + 1; r < ROWS; r++) {
        const curBase = r * RADIAL;
        for (let j = 0; j < RADIAL; j++) {
          const o = curBase * 3 + j * 3;
          let px = pos[o];
          let py = pos[o + 1];
          let pz = pos[o + 2];

          const apx = px - this._shinPos.x;
          const apy = py - this._shinPos.y;
          const apz = pz - this._shinPos.z;
          const t = THREE.MathUtils.clamp(
            (apx * this._ab.x + apy * this._ab.y + apz * this._ab.z) / abLenSq,
            0,
            1,
          );

          // Center capsule on true anatomical shin+calf cross-section (calf muscle sits slightly behind tibia line)
          const calfShift = Math.sin(Math.PI * t) * 0.026 * scale;
          this._capCenter.set(
            this._shinPos.x + this._ab.x * t - this._shinFront.x * calfShift,
            this._shinPos.y + this._ab.y * t - this._shinFront.y * calfShift,
            this._shinPos.z + this._ab.z * t - this._shinFront.z * calfShift,
          );

          // Taper capsule gently right at the ankle (t > 0.78) while holding full 0.068 m + margin over shin/calf
          const ankleTaper = t > 0.78 ? 1 - ((t - 0.78) / 0.22) * 0.14 : 1.0;
          const minR = (SHIN_CAPSULE_RADIUS + SHIN_CAPSULE_MARGIN) * ankleTaper * scale;

          let nx = px - this._capCenter.x;
          let ny = py - this._capCenter.y;
          let nz = pz - this._capCenter.z;
          const dSq = nx * nx + ny * ny + nz * nz;

          if (dSq < minR * minR) {
            const d = Math.sqrt(dSq);
            if (d > 1e-6) {
              const inv = 1 / d;
              nx *= inv;
              ny *= inv;
              nz *= inv;
            } else {
              const c = COS_TABLE[j];
              const s = SIN_TABLE[j];
              nx = this._shinLeft.x * c + this._shinFront.x * s;
              ny = this._shinLeft.y * c + this._shinFront.y * s;
              nz = this._shinLeft.z * c + this._shinFront.z * s;
            }

            const push = minR - d;
            px = this._capCenter.x + nx * minR;
            py = this._capCenter.y + ny * minR;
            pz = this._capCenter.z + nz * minR;

            // Damp inward collision velocity so cloth slides smoothly along calf without jitter
            prev[o] += nx * push * 0.45;
            prev[o + 1] += ny * push * 0.45;
            prev[o + 2] += nz * push * 0.45;
          }

          // Keep cuff stacked cleanly above shoe top plane near footPos
          if (r === ROWS - 1 && shinLen > 0.05) {
            const projAlongShin =
              (px - this._shinPos.x) * this._shinDown.x +
              (py - this._shinPos.y) * this._shinDown.y +
              (pz - this._shinPos.z) * this._shinDown.z;
            const maxDrop = shinLen * 0.985;
            if (projAlongShin > maxDrop) {
              const lift = projAlongShin - maxDrop;
              px -= this._shinDown.x * lift;
              py -= this._shinDown.y * lift;
              pz -= this._shinDown.z * lift;
            }
          }

          pos[o] = px;
          pos[o + 1] = py;
          pos[o + 2] = pz;
        }
      }
    }

    // 8. Upload positions & recompute smooth cel-shaded normals
    leg.posAttr.needsUpdate = true;
    leg.geo.computeVertexNormals();
    leg.geo.boundingSphere!.center.copy(this._shinPos);
    leg.geo.boundingSphere!.radius = 0.95 * scale;
  }
}
