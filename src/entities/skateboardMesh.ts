import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Realistic 8.25" Popsicle Skateboard Dimensions (meters, Y-up, +Z nose)
// ---------------------------------------------------------------------------
const BOARD_LENGTH = 0.81;
const HALF_LEN = BOARD_LENGTH * 0.5; // 0.405 m
const BOARD_WIDTH = 0.21;
const HALF_WIDTH = BOARD_WIDTH * 0.5; // 0.105 m

const DECK_TOP_Y = 0.095;
const DECK_THICKNESS = 0.011;
const CONCAVE_DEPTH = 0.0082;

const Z_STRAIGHT = 0.235;
const Z_KICK_START = 0.235;
const Z_KICK_END = 0.285; // Transition centered at +/-0.26 m
const NOSE_KICK_RAD = THREE.MathUtils.degToRad(18.4);
const TAIL_KICK_RAD = THREE.MathUtils.degToRad(17.6);

const WHEEL_RADIUS = 0.027; // 54 mm street wheels; axle center at y = 0.027 -> ground at y = 0
const WHEEL_WIDTH = 0.033;
const WHEEL_X = 0.085;
const TRUCK_Z = 0.22;

const HANGER_PIVOT_Y = 0.046; // Pivot height between bushing seat (0.053) and axle (0.027)

interface SharedAssets {
  gripMap: THREE.Texture;
  gripBump: THREE.Texture;
  graphicMap: THREE.Texture;
  plyMap: THREE.Texture;
  wheelSideMap: THREE.Texture;
  deckGeo: THREE.BufferGeometry;
  wheelTyreGeo: THREE.BufferGeometry;
}

let sharedAssets: SharedAssets | null = null;

/** Deterministic fast PRNG for consistent procedural grain. */
function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// Deck Surface Math (shared by custom geometry & hardware bolt placement)
// ---------------------------------------------------------------------------

function evalKick(z: number): { kickY: number; slopeZ: number } {
  const az = Math.abs(z);
  if (az <= Z_KICK_START) return { kickY: 0, slopeZ: 0 };

  const sgn = z >= 0 ? 1 : -1;
  const maxSlope = Math.tan(z >= 0 ? NOSE_KICK_RAD : TAIL_KICK_RAD);
  const span = Z_KICK_END - Z_KICK_START;

  if (az < Z_KICK_END) {
    const d = az - Z_KICK_START;
    return {
      kickY: 0.5 * maxSlope * ((d * d) / span),
      slopeZ: sgn * maxSlope * (d / span),
    };
  }

  const bendRise = 0.5 * maxSlope * span;
  return {
    kickY: bendRise + maxSlope * (az - Z_KICK_END),
    slopeZ: sgn * maxSlope,
  };
}

function evalConcave(x: number, z: number): { concaveY: number; slopeX: number } {
  const az = Math.abs(z);
  const taper = 1 - 0.42 * smoothstep(0.24, HALF_LEN, az);
  const nx = THREE.MathUtils.clamp(Math.abs(x) / HALF_WIDTH, 0, 1.2);
  const sgnX = x >= 0 ? 1 : -1;
  const concaveY = CONCAVE_DEPTH * Math.pow(nx, 2.05) * taper;
  const slopeX = nx > 1e-5 ? sgnX * (CONCAVE_DEPTH * 2.05 * Math.pow(nx, 1.05) * taper) / HALF_WIDTH : 0;
  return { concaveY, slopeX };
}

function evalDeckSurfaceTop(x: number, z: number): { y: number; normal: THREE.Vector3 } {
  const { kickY, slopeZ } = evalKick(z);
  const { concaveY, slopeX } = evalConcave(x, z);
  const normal = new THREE.Vector3(-slopeX, 1, -slopeZ).normalize();
  return {
    y: DECK_TOP_Y + kickY + concaveY,
    normal,
  };
}

// ---------------------------------------------------------------------------
// Custom Watertight Popsicle Deck BufferGeometry (3 material groups)
//   Group 0: Top griptape surface
//   Group 1: Bottom graphic surface
//   Group 2: Rounded 7-ply maple side edge
// ---------------------------------------------------------------------------

function buildPopsicleDeckGeometry(): THREE.BufferGeometry {
  const N_CAP = 20;
  const N_MID = 16;
  const NZ = N_CAP * 2 + N_MID; // 56 lengthwise divisions
  const NX = 14; // widthwise divisions
  const RAIL_INSET = 0.0014; // 1.4 mm sanded maple bevel visible around grip/graphic

  // Planform point at longitudinal index i (0..NZ) and lateral parameter t (-1..1)
  const planform = (i: number, t: number, inset: number): { x: number; z: number } => {
    const maxW = HALF_WIDTH - inset;
    const maxL = HALF_LEN - inset;

    let z: number;
    let halfW: number;

    if (i <= N_CAP) {
      // Rounded tail (-Z)
      const u = i / N_CAP; // 0 at tail apex -> 1 at straight rail join
      const theta = (1 - u) * (Math.PI * 0.5);
      const st = Math.sin(theta);
      const ct = Math.cos(theta);
      z = -Z_STRAIGHT - (maxL - Z_STRAIGHT) * st;
      halfW = maxW * ct * (1 + 0.05 * st * st);
    } else if (i < N_CAP + N_MID) {
      // Middle straight/slightly contoured waist
      const u = (i - N_CAP) / N_MID;
      z = -Z_STRAIGHT + u * (2 * Z_STRAIGHT);
      halfW = maxW;
    } else {
      // Rounded nose (+Z, slightly fuller popsicle shoulder than tail)
      const u = (i - N_CAP - N_MID) / N_CAP; // 0 at straight rail join -> 1 at nose apex
      const theta = u * (Math.PI * 0.5);
      const st = Math.sin(theta);
      const ct = Math.cos(theta);
      z = Z_STRAIGHT + (maxL - Z_STRAIGHT) * st;
      halfW = maxW * ct * (1 + 0.13 * st * st);
    }

    return { x: t * halfW, z };
  };

  const deckPoint3D = (i: number, t: number, inset: number, depth: number): THREE.Vector3 => {
    const { x, z } = planform(i, t, inset);
    const { kickY, slopeZ } = evalKick(z);
    const { concaveY } = evalConcave(x, z);
    const yTop = DECK_TOP_Y + kickY + concaveY;

    // Offset perpendicular to longitudinal kick angle for uniform 7-ply thickness
    const invHyp = 1 / Math.hypot(1, slopeZ);
    const nY = invHyp;
    const nZ = -slopeZ * invHyp;

    return new THREE.Vector3(x, yTop - depth * nY, z - depth * nZ);
  };

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // ---- Group 0: Top Griptape Surface ----
  const topStartIdx = indices.length;
  const topBaseVert = positions.length / 3;

  for (let i = 0; i <= NZ; i++) {
    for (let j = 0; j <= NX; j++) {
      const t = -1 + (2 * j) / NX;
      const p = deckPoint3D(i, t, RAIL_INSET, 0);
      positions.push(p.x, p.y, p.z);
      // Planar (x, z) UVs avoid distortion on nose/tail graphics & stripe
      const u = 0.5 + p.x / BOARD_WIDTH;
      const v = 0.5 + p.z / BOARD_LENGTH;
      uvs.push(u, v);
    }
  }

  const rowStride = NX + 1;
  for (let i = 0; i < NZ; i++) {
    for (let j = 0; j < NX; j++) {
      const a = topBaseVert + i * rowStride + j;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;

      if (i === 0) {
        // Tail apex fan (a & b share tail tip position)
        indices.push(a, c, d);
      } else if (i === NZ - 1) {
        // Nose apex fan (c & d share nose tip position)
        indices.push(a, c, b);
      } else {
        indices.push(a, c, b, b, c, d);
      }
    }
  }
  const topIndexCount = indices.length - topStartIdx;

  // ---- Group 1: Bottom Deck Graphic Surface ----
  const botStartIdx = indices.length;
  const botBaseVert = positions.length / 3;

  for (let i = 0; i <= NZ; i++) {
    for (let j = 0; j <= NX; j++) {
      const t = -1 + (2 * j) / NX;
      const p = deckPoint3D(i, t, RAIL_INSET, DECK_THICKNESS);
      positions.push(p.x, p.y, p.z);
      // Mirror U horizontally so underside artwork reads left-to-right when viewed from below
      const u = 0.5 - p.x / BOARD_WIDTH;
      const v = 0.5 + p.z / BOARD_LENGTH;
      uvs.push(u, v);
    }
  }

  for (let i = 0; i < NZ; i++) {
    for (let j = 0; j < NX; j++) {
      const a = botBaseVert + i * rowStride + j;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;

      if (i === 0) {
        indices.push(a, d, c);
      } else if (i === NZ - 1) {
        indices.push(a, b, c);
      } else {
        indices.push(a, b, c, b, d, c);
      }
    }
  }
  const botIndexCount = indices.length - botStartIdx;

  // ---- Group 2: 360-Degree Rounded 7-Ply Maple Side Rail ----
  const sideStartIdx = indices.length;
  const sideBaseVert = positions.length / 3;

  // Closed perimeter loop: right rail (+1) from tail (0) -> nose (NZ), then left rail (-1) from nose -> tail
  const perimSamples: { i: number; t: number }[] = [];
  for (let i = 0; i <= NZ; i++) perimSamples.push({ i, t: 1 });
  for (let i = NZ - 1; i >= 0; i--) perimSamples.push({ i, t: -1 });
  // Duplicate index 0 at the end for clean UV seam wrapping
  perimSamples.push({ i: 0, t: 1 });

  const perimCount = perimSamples.length;
  const arcU: number[] = [0];
  let accumArc = 0;
  let prevRef = deckPoint3D(perimSamples[0].i, perimSamples[0].t, 0, DECK_THICKNESS * 0.5);
  for (let k = 1; k < perimCount; k++) {
    const curRef = deckPoint3D(perimSamples[k].i, perimSamples[k].t, 0, DECK_THICKNESS * 0.5);
    accumArc += curRef.distanceTo(prevRef);
    arcU.push(accumArc / 0.14); // Repeat wood grain every 14 cm around perimeter
    prevRef = curRef;
  }

  // 4 profile rings from top grip edge -> rounded outer rail -> bottom graphic edge
  const railProfile: { inset: number; depth: number; v: number }[] = [
    { inset: RAIL_INSET, depth: 0, v: 1.0 },
    { inset: 0.0002, depth: DECK_THICKNESS * 0.22, v: 0.78 },
    { inset: 0.0, depth: DECK_THICKNESS * 0.78, v: 0.22 },
    { inset: RAIL_INSET, depth: DECK_THICKNESS, v: 0.0 },
  ];

  const rings = railProfile.length;
  for (let r = 0; r < rings; r++) {
    const prof = railProfile[r];
    for (let k = 0; k < perimCount; k++) {
      const s = perimSamples[k];
      const p = deckPoint3D(s.i, s.t, prof.inset, prof.depth);
      positions.push(p.x, p.y, p.z);
      uvs.push(arcU[k], prof.v);
    }
  }

  for (let r = 0; r < rings - 1; r++) {
    for (let k = 0; k < perimCount - 1; k++) {
      const a = sideBaseVert + r * perimCount + k;
      const b = a + 1;
      const c = a + perimCount;
      const d = c + 1;
      // Outward-facing winding: tangent (+k) x downward (+r) = outward normal
      indices.push(a, b, c, b, d, c);
    }
  }
  const sideIndexCount = indices.length - sideStartIdx;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.addGroup(topStartIdx, topIndexCount, 0);
  geo.addGroup(botStartIdx, botIndexCount, 1);
  geo.addGroup(sideStartIdx, sideIndexCount, 2);
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// Custom LatheGeometry for Street Urethane Wheel (54mm diameter, rounded lips)
// ---------------------------------------------------------------------------

function buildWheelTyreGeometry(): THREE.BufferGeometry {
  const rMax = WHEEL_RADIUS; // 0.027
  const rHub = 0.0102;
  const halfW = WHEEL_WIDTH * 0.5; // 0.0165
  const flatHalfW = 0.0105; // contact patch half-width
  const hubHalfW = 0.0115;

  // Closed counter-clockwise profile in (r, y_axial) half-plane for outward normals
  const pts: THREE.Vector2[] = [];

  // 1. Inner bearing bore (top to bottom)
  pts.push(new THREE.Vector2(rHub, hubHalfW));
  pts.push(new THREE.Vector2(rHub, -hubHalfW));

  // 2. Left recessed conical core out to sidewall shelf
  pts.push(new THREE.Vector2(0.0124, -0.0148));
  pts.push(new THREE.Vector2(0.0226, -0.0154));

  // 3. Left rounded urethane shoulder lip up to contact patch
  const lipSteps = 5;
  for (let i = 0; i <= lipSteps; i++) {
    const a = (i / lipSteps) * (Math.PI * 0.5);
    const r = 0.0226 + (rMax - 0.0226) * Math.sin(a);
    const y = -flatHalfW - (halfW - flatHalfW) * Math.cos(a);
    pts.push(new THREE.Vector2(r, y));
  }

  // 4. Flat tread contact patch across ground contact
  pts.push(new THREE.Vector2(rMax, flatHalfW));

  // 5. Right rounded urethane shoulder lip down to sidewall shelf
  for (let i = 1; i <= lipSteps; i++) {
    const a = (i / lipSteps) * (Math.PI * 0.5);
    const r = 0.0226 + (rMax - 0.0226) * Math.cos(a);
    const y = flatHalfW + (halfW - flatHalfW) * Math.sin(a);
    pts.push(new THREE.Vector2(r, y));
  }

  // 6. Right sidewall shelf back into right bearing seat
  pts.push(new THREE.Vector2(0.0226, 0.0154));
  pts.push(new THREE.Vector2(0.0124, 0.0148));
  pts.push(new THREE.Vector2(rHub, hubHalfW));

  const geo = new THREE.LatheGeometry(pts, 28);
  // Rotate lathe Y-axis onto board X-axis (axle direction)
  geo.rotateZ(-Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// Procedural CanvasTextures (with headless DataTexture fallback)
// ---------------------------------------------------------------------------

function makeFallbackTexture(r: number, g: number, b: number, srgb = true): THREE.DataTexture {
  const data = new Uint8Array([r, g, b, 255]);
  const tex = new THREE.DataTexture(data, 1, 1);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createGriptapeTextures(): { map: THREE.Texture; bump: THREE.Texture } {
  if (typeof document === 'undefined') {
    return {
      map: makeFallbackTexture(24, 26, 30, true),
      bump: makeFallbackTexture(128, 128, 128, false),
    };
  }

  const w = 256;
  const h = 1024;

  const colCanvas = document.createElement('canvas');
  colCanvas.width = w;
  colCanvas.height = h;
  const ctx = colCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bctx = bumpCanvas.getContext('2d')!;

  const colImg = ctx.createImageData(w, h);
  const bumpImg = bctx.createImageData(w, h);
  const cd = colImg.data;
  const bd = bumpImg.data;

  const rand = mulberry32(0x51a7e01);

  // Silicon-carbide gritty sandpaper base + subtle stance scuffing
  for (let y = 0; y < h; y++) {
    const ny = y / h;
    // Slight dusty wear around front foot (ny ~ 0.24) and tail foot (ny ~ 0.78)
    const frontWear = Math.exp(-Math.pow((ny - 0.24) / 0.09, 2)) * 6;
    const tailWear = Math.exp(-Math.pow((ny - 0.78) / 0.09, 2)) * 7;

    for (let x = 0; x < w; x++) {
      const nx = (x / w - 0.5) * 2;
      const radialFade = Math.max(0, 1 - nx * nx * 0.6);
      const wear = (frontWear + tailWear) * radialFade;

      const r1 = rand();
      const r2 = rand();
      // Sparkle flecks of silicon carbide grit
      const sparkle = r1 > 0.965 ? 28 + r2 * 30 : r1 > 0.86 ? 10 + r2 * 12 : (r1 - 0.5) * 14;
      const base = 23 + wear + sparkle;

      const idx = (y * w + x) * 4;
      cd[idx] = THREE.MathUtils.clamp(base, 10, 95);
      cd[idx + 1] = THREE.MathUtils.clamp(base + 1, 11, 98);
      cd[idx + 2] = THREE.MathUtils.clamp(base + 3, 13, 104);
      cd[idx + 3] = 255;

      const gritH = THREE.MathUtils.clamp(115 + (r1 - 0.5) * 130 + (r1 > 0.94 ? 65 : 0), 30, 255);
      bd[idx] = gritH;
      bd[idx + 1] = gritH;
      bd[idx + 2] = gritH;
      bd[idx + 3] = 255;
    }
  }

  ctx.putImageData(colImg, 0, 0);
  bctx.putImageData(bumpImg, 0, 0);

  // Sleek angled nose cutout stripe near z ~ +0.28 m (canvas y ~ 155, ahead of front bolts)
  // Lets the rider immediately distinguish nose (+Z) from tail (-Z)
  const yLeft = 172;
  const yRight = 140;
  const cutHalf = 11;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, yLeft - cutHalf);
  ctx.lineTo(w, yRight - cutHalf);
  ctx.lineTo(w, yRight + cutHalf);
  ctx.lineTo(0, yLeft + cutHalf);
  ctx.closePath();
  ctx.clip();

  // Exposed warm maple veneer inside the cutout channel
  const woodGrad = ctx.createLinearGradient(0, yRight - cutHalf, w, yLeft + cutHalf);
  woodGrad.addColorStop(0, '#c9965b');
  woodGrad.addColorStop(0.5, '#dfb076');
  woodGrad.addColorStop(1, '#c59258');
  ctx.fillStyle = woodGrad;
  ctx.fillRect(0, 110, w, 90);

  // Subtle longitudinal wood grain fibers inside cutout
  ctx.strokeStyle = 'rgba(115, 72, 32, 0.24)';
  ctx.lineWidth = 1;
  for (let gx = 4; gx < w; gx += 6) {
    ctx.beginPath();
    ctx.moveTo(gx, 115);
    ctx.lineTo(gx + 2, 195);
    ctx.stroke();
  }

  // Inlaid Meridian teal & metallic gold accent bands within the cutout
  ctx.strokeStyle = '#15d6c8';
  ctx.lineWidth = 5.5;
  ctx.beginPath();
  ctx.moveTo(0, yLeft - 2.5);
  ctx.lineTo(w, yRight - 2.5);
  ctx.stroke();

  ctx.strokeStyle = '#f5c242';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(0, yLeft + 3.5);
  ctx.lineTo(w, yRight + 3.5);
  ctx.stroke();

  ctx.restore();

  // Crisp shadow edges of the cut griptape sheet
  ctx.strokeStyle = 'rgba(5, 6, 8, 0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, yLeft - cutHalf);
  ctx.lineTo(w, yRight - cutHalf);
  ctx.moveTo(0, yLeft + cutHalf);
  ctx.lineTo(w, yRight + cutHalf);
  ctx.stroke();

  // Small minimalist gold nose-indicator diamond pip near right rail above stripe
  const pipX = w * 0.74;
  const pipY = yLeft + (yRight - yLeft) * 0.74 - 24;
  ctx.fillStyle = '#f5c242';
  ctx.beginPath();
  ctx.moveTo(pipX, pipY - 7);
  ctx.lineTo(pipX + 5.5, pipY);
  ctx.lineTo(pipX, pipY + 7);
  ctx.lineTo(pipX - 5.5, pipY);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#15d6c8';
  ctx.beginPath();
  ctx.moveTo(pipX, pipY - 3.5);
  ctx.lineTo(pipX + 2.8, pipY);
  ctx.lineTo(pipX, pipY + 3.5);
  ctx.lineTo(pipX - 2.8, pipY);
  ctx.closePath();
  ctx.fill();

  // Depress the cutout channel in the bump map so lighting catches the cut griptape lip
  bctx.strokeStyle = '#262626';
  bctx.lineWidth = cutHalf * 2;
  bctx.beginPath();
  bctx.moveTo(0, yLeft);
  bctx.lineTo(w, yRight);
  bctx.stroke();

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.anisotropy = 4;

  return { map, bump };
}

function createDeckGraphicTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    return makeFallbackTexture(235, 95, 58, true);
  }

  const w = 512;
  const h = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // 1. Bold High-Contrast Retro Sunset Sky Gradient (Nose y=0 -> Horizon y=1240)
  const skyGrad = ctx.createLinearGradient(0, 0, 0, 1260);
  skyGrad.addColorStop(0.0, '#071224');
  skyGrad.addColorStop(0.16, '#0d2644');
  skyGrad.addColorStop(0.30, '#165268');
  skyGrad.addColorStop(0.44, '#8c2d56');
  skyGrad.addColorStop(0.58, '#e34258');
  skyGrad.addColorStop(0.76, '#ff7738');
  skyGrad.addColorStop(0.92, '#ffc947');
  skyGrad.addColorStop(1.0, '#fff1a8');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, 1260);

  // Stylized crisp stars & compass star in the upper nose sky (y = 80..420)
  const starRand = mulberry32(0x9e3779b9);
  ctx.fillStyle = '#fff8dc';
  for (let i = 0; i < 42; i++) {
    const sx = 50 + starRand() * (w - 100);
    const sy = 70 + starRand() * 380;
    const sr = 1.2 + starRand() * 2.2;
    ctx.globalAlpha = 0.45 + starRand() * 0.55;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Prominent 4-point Meridian North Star emblem on the nose (visible past front truck)
  const drawStar4 = (cx: number, cy: number, rOuter: number, rInner: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const r = i % 2 === 0 ? rOuter : rInner;
      const px = cx + Math.sin(a) * r;
      const py = cy - Math.cos(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  };
  drawStar4(w * 0.5, 215, 38, 9, '#ffd659');
  drawStar4(w * 0.5, 215, 20, 5, '#19e3d4');

  // Subtle retro radial sunbeams expanding from the central horizon
  const sunCX = w * 0.5;
  const sunCY = 915;
  ctx.save();
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = '#fff5bd';
  for (let i = -5; i <= 5; i++) {
    if (i === 0) continue;
    const a1 = i * 0.19 - 0.045;
    const a2 = i * 0.19 + 0.045;
    ctx.beginPath();
    ctx.moveTo(sunCX, sunCY);
    ctx.lineTo(sunCX + Math.sin(a1) * 900, sunCY - Math.cos(a1) * 900);
    ctx.lineTo(sunCX + Math.sin(a2) * 900, sunCY - Math.cos(a2) * 900);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // 2. Giant Sliced Retro Sunset Disc (centered in wheelbase y=700..1120 so trucks never block it)
  const sunR = 196;
  const haloGrad = ctx.createRadialGradient(sunCX, sunCY, sunR * 0.7, sunCX, sunCY, sunR * 1.45);
  haloGrad.addColorStop(0, 'rgba(255, 232, 130, 0.45)');
  haloGrad.addColorStop(1, 'rgba(255, 105, 55, 0)');
  ctx.fillStyle = haloGrad;
  ctx.beginPath();
  ctx.arc(sunCX, sunCY, sunR * 1.45, 0, Math.PI * 2);
  ctx.fill();

  // Sliced sun disc using clipping path with classic horizontal synth/retro cutout bars
  ctx.save();
  ctx.beginPath();
  ctx.arc(sunCX, sunCY, sunR, 0, Math.PI * 2);
  ctx.clip();

  const sunGrad = ctx.createLinearGradient(0, sunCY - sunR, 0, sunCY + sunR);
  sunGrad.addColorStop(0.0, '#fffbe0');
  sunGrad.addColorStop(0.32, '#ffe066');
  sunGrad.addColorStop(0.68, '#ff7b36');
  sunGrad.addColorStop(1.0, '#e02f56');
  ctx.fillStyle = sunGrad;
  ctx.fillRect(sunCX - sunR, sunCY - sunR, sunR * 2, sunR * 2);

  // Horizontal retro slice cutouts across lower half of sun
  const sliceOffsets = [
    { dy: 24, h: 7, col: '#f06346' },
    { dy: 52, h: 10, col: '#ee5c49' },
    { dy: 83, h: 14, col: '#ea534d' },
    { dy: 118, h: 18, col: '#e54952' },
    { dy: 156, h: 23, col: '#df3f56' },
  ];
  for (const sl of sliceOffsets) {
    ctx.fillStyle = sl.col;
    ctx.fillRect(sunCX - sunR - 4, sunCY + sl.dy, sunR * 2 + 8, sl.h);
  }
  ctx.restore();

  // 3. Distant Atmospheric Island Headlands
  ctx.fillStyle = '#251c42';
  ctx.beginPath();
  ctx.moveTo(0, 1245);
  ctx.lineTo(0, 1085);
  ctx.lineTo(75, 1020);
  ctx.lineTo(155, 1095);
  ctx.lineTo(235, 1030);
  ctx.lineTo(355, 1105);
  ctx.lineTo(445, 1015);
  ctx.lineTo(w, 1075);
  ctx.lineTo(w, 1245);
  ctx.closePath();
  ctx.fill();

  // 4. Meridian Isle Twin-Peak Mountain Silhouette (high-contrast obsidian against blazing sun)
  const mtnYBase = 1248;
  ctx.fillStyle = '#080e1c';
  ctx.beginPath();
  ctx.moveTo(0, mtnYBase);
  ctx.lineTo(0, 1155);
  ctx.lineTo(58, 1110);
  ctx.lineTo(118, 1015); // West coastal spire
  ctx.lineTo(164, 1068);
  ctx.lineTo(246, 828); // Main Meridian Isle summit piercing the sun
  ctx.lineTo(304, 988); // Saddle col
  ctx.lineTo(358, 906); // East volcanic peak
  ctx.lineTo(426, 1055);
  ctx.lineTo(472, 1090);
  ctx.lineTo(w, 1150);
  ctx.lineTo(w, mtnYBase);
  ctx.closePath();
  ctx.fill();

  // Crisp sunlit golden & teal ridge facets on the peaks for mid-air flip pop
  ctx.fillStyle = '#ffb938';
  ctx.beginPath();
  ctx.moveTo(246, 828);
  ctx.lineTo(268, 955);
  ctx.lineTo(304, 988);
  ctx.lineTo(254, 985);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#ff783b';
  ctx.beginPath();
  ctx.moveTo(358, 906);
  ctx.lineTo(388, 1018);
  ctx.lineTo(426, 1055);
  ctx.lineTo(368, 1038);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#17dfd0';
  ctx.beginPath();
  ctx.moveTo(246, 828);
  ctx.lineTo(192, 1005);
  ctx.lineTo(222, 995);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(118, 1015);
  ctx.lineTo(84, 1095);
  ctx.lineTo(108, 1090);
  ctx.closePath();
  ctx.fill();

  // 5. Stylized Deep Ocean & Shimmering Sunset Reflection Stripes (y=1248 -> Tail y=2048)
  const seaGrad = ctx.createLinearGradient(0, mtnYBase, 0, h);
  seaGrad.addColorStop(0.0, '#0b2b3c');
  seaGrad.addColorStop(0.18, '#081e30');
  seaGrad.addColorStop(0.55, '#071526');
  seaGrad.addColorStop(1.0, '#050d18');
  ctx.fillStyle = seaGrad;
  ctx.fillRect(0, mtnYBase, w, h - mtnYBase);

  // Electric teal shoreline horizon bar
  ctx.fillStyle = '#19e6d6';
  ctx.fillRect(0, mtnYBase - 4, w, 9);
  ctx.fillStyle = '#ffd55a';
  ctx.fillRect(64, mtnYBase + 5, w - 128, 4);

  // Bold retro water reflection bars tapering toward the tail
  for (let i = 0; i < 12; i++) {
    const t = i / 11;
    const ry = mtnYBase + 22 + Math.pow(t, 1.25) * 340;
    const rw = (1 - t * 0.62) * 330 + (i % 2 === 0 ? 28 : -16);
    const rh = Math.max(4, 13 - i * 0.75);
    ctx.fillStyle = i < 3 ? '#ffe074' : i < 7 ? '#ff7640' : '#16d6c8';
    ctx.beginPath();
    ctx.roundRect(sunCX - rw * 0.5, ry, rw, rh, rh * 0.5);
    ctx.fill();
  }

  // Bold High-Contrast Diagonal Retro Racing Chevrons across lower belly (awesome visibility mid-kickflip)
  const drawChevron = (yApex: number, thickness: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, yApex);
    ctx.lineTo(w + 10, yApex + 145);
    ctx.lineTo(w + 10, yApex + 145 + thickness);
    ctx.lineTo(w * 0.5, yApex + thickness);
    ctx.lineTo(-10, yApex + 145 + thickness);
    ctx.lineTo(-10, yApex + 145);
    ctx.closePath();
    ctx.fill();
  };
  drawChevron(1385, 22, '#15d6c8');
  drawChevron(1420, 18, '#ffb938');
  drawChevron(1450, 14, '#e63e58');

  // 6. Tail Graphic Emblem (y ~ 1785, cleanly visible behind the rear truck at y ~ 1580)
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Badge pill border
  ctx.strokeStyle = '#ffd45c';
  ctx.lineWidth = 4;
  ctx.fillStyle = 'rgba(7, 17, 32, 0.88)';
  ctx.beginPath();
  ctx.roundRect(w * 0.5 - 155, 1735, 310, 96, 18);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = '#17dfd0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(w * 0.5 - 147, 1743, 294, 80, 13);
  ctx.stroke();

  ctx.fillStyle = '#fff6dc';
  ctx.font = '900 38px "Trebuchet MS", "Arial Black", sans-serif';
  ctx.fillText('MERIDIAN', w * 0.5, 1773);

  ctx.fillStyle = '#19e6d6';
  ctx.font = '700 18px "Trebuchet MS", Arial, sans-serif';
  ctx.fillText('ISLE  -  PRO  8.25', w * 0.5, 1805);
  ctx.restore();

  // 7. Crisp Framing Pinstripe Contour around the Popsicle Deck Perimeter
  ctx.strokeStyle = '#fff3d1';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.roundRect(26, 46, w - 52, h - 92, 230);
  ctx.stroke();

  ctx.strokeStyle = '#17dfd0';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(36, 58, w - 72, h - 116, 220);
  ctx.stroke();

  // Subtle wood veneer grain texture overlay for authentic screen-printed maple finish
  ctx.save();
  ctx.globalAlpha = 0.055;
  ctx.strokeStyle = '#d9b382';
  ctx.lineWidth = 1.5;
  const grainRand = mulberry32(0x1234abcd);
  for (let x = 8; x < w; x += 5) {
    ctx.beginPath();
    ctx.moveTo(x + (grainRand() - 0.5) * 4, 0);
    ctx.bezierCurveTo(
      x + (grainRand() - 0.5) * 18,
      h * 0.33,
      x + (grainRand() - 0.5) * 18,
      h * 0.66,
      x + (grainRand() - 0.5) * 4,
      h,
    );
    ctx.stroke();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createMaplePlyTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    return makeFallbackTexture(206, 158, 102, true);
  }

  const w = 256;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // 7 laminated Canadian maple plies (including dyed walnut & Meridian teal center veneer plies)
  const plies = [
    '#cfa066', // Top ply
    '#4a3121', // Roasted walnut accent ply
    '#e0b780', // Natural blonde maple
    '#1b8a84', // Dyed Meridian teal center ply
    '#e0b780', // Natural blonde maple
    '#8c582c', // Warm amber maple ply
    '#d4a66c', // Bottom ply
  ];

  const plyH = h / plies.length;
  for (let i = 0; i < plies.length; i++) {
    const y0 = i * plyH;
    ctx.fillStyle = plies[i];
    ctx.fillRect(0, y0, w, Math.ceil(plyH));

    // Dark phenolic glue seam line
    if (i > 0) {
      ctx.fillStyle = 'rgba(28, 16, 8, 0.55)';
      ctx.fillRect(0, Math.round(y0), w, 1);
    }
  }

  // Fine horizontal wood grain pores so the rail looks like sanded real wood
  const rand = mulberry32(0x77aa3311);
  for (let i = 0; i < 160; i++) {
    const gx = rand() * w;
    const gy = rand() * h;
    const gw = 10 + rand() * 36;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255, 240, 215, 0.14)' : 'rgba(45, 24, 10, 0.18)';
    ctx.fillRect(gx, gy, gw, 1);
    if (gx + gw > w) ctx.fillRect(0, gy, gx + gw - w, 1); // seamless wrapS
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

function createWheelSideTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    return makeFallbackTexture(242, 237, 224, true);
  }

  const size = 256;
  const c = size * 0.5;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Cream-white high-rebound street urethane base
  ctx.fillStyle = '#f3eee0';
  ctx.fillRect(0, 0, size, size);

  // Subtle radial shading for recessed conical hub depth
  const shade = ctx.createRadialGradient(c, c, 28, c, c, 126);
  shade.addColorStop(0.0, 'rgba(160, 148, 128, 0.35)');
  shade.addColorStop(0.45, 'rgba(243, 238, 224, 0.0)');
  shade.addColorStop(0.88, 'rgba(255, 252, 244, 0.18)');
  shade.addColorStop(1.0, 'rgba(195, 186, 168, 0.25)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, size, size);

  // Segmented 3-arc colored racing graphic stripes (visibly whirl when spinWheels() is called!)
  const sectors = 3;
  const span = (Math.PI * 2) / sectors;

  for (let s = 0; s < sectors; s++) {
    const a0 = s * span + 0.16;
    const a1 = (s + 1) * span - 0.16;

    // Outer coral-red / sunset orange band
    ctx.strokeStyle = '#e8483d';
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.arc(c, c, 102, a0, a1);
    ctx.stroke();

    // Mid warm gold pinstripe
    ctx.strokeStyle = '#f2b632';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(c, c, 89, a0 + 0.05, a1 - 0.05);
    ctx.stroke();

    // Inner Meridian teal band
    ctx.strokeStyle = '#14bfb5';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(c, c, 76, a0 + 0.02, a1 - 0.02);
    ctx.stroke();

    // Bold dark charcoal radial tick marks in the gaps for crisp spin readability
    const gapA = s * span;
    ctx.strokeStyle = '#1e222a';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(gapA) * 68, c + Math.sin(gapA) * 68);
    ctx.lineTo(c + Math.cos(gapA) * 110, c + Math.sin(gapA) * 110);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function getSharedAssets(): SharedAssets {
  if (!sharedAssets) {
    const grip = createGriptapeTextures();
    sharedAssets = {
      gripMap: grip.map,
      gripBump: grip.bump,
      graphicMap: createDeckGraphicTexture(),
      plyMap: createMaplePlyTexture(),
      wheelSideMap: createWheelSideTexture(),
      deckGeo: buildPopsicleDeckGeometry(),
      wheelTyreGeo: buildWheelTyreGeometry(),
    };
  }
  return sharedAssets;
}

// ---------------------------------------------------------------------------
// SkateboardMesh Class
// ---------------------------------------------------------------------------

export class SkateboardMesh {
  readonly group = new THREE.Group();
  readonly deckTopY = DECK_TOP_Y;
  readonly noseFootLocal = new THREE.Vector3(0, 0.095, 0.21);
  readonly tailFootLocal = new THREE.Vector3(0, 0.095, -0.23);

  private readonly frontHangerPivot: THREE.Group;
  private readonly rearHangerPivot: THREE.Group;
  private readonly wheelGroups: THREE.Group[] = [];
  private wheelSpinAngle = 0;

  constructor() {
    const assets = getSharedAssets();

    // ---- 1-3. Multi-material Popsicle Deck (griptape top, sunset graphic bottom, 7-ply maple rail) ----
    const gripMat = new THREE.MeshStandardMaterial({
      map: assets.gripMap,
      bumpMap: assets.gripBump,
      bumpScale: 0.0016,
      roughness: 0.93,
      metalness: 0.04,
    });

    const graphicMat = new THREE.MeshStandardMaterial({
      map: assets.graphicMap,
      roughness: 0.28,
      metalness: 0.04,
    });

    const plyMat = new THREE.MeshStandardMaterial({
      map: assets.plyMap,
      roughness: 0.62,
      metalness: 0.02,
    });

    const deckMesh = new THREE.Mesh(assets.deckGeo, [gripMat, graphicMat, plyMat]);
    this.group.add(deckMesh);

    // ---- Shared Truck & Hardware Materials ----
    const silverBoltMat = new THREE.MeshStandardMaterial({
      color: 0xdce2e8,
      metalness: 0.92,
      roughness: 0.2,
    });
    const boltSocketMat = new THREE.MeshStandardMaterial({
      color: 0x232730,
      metalness: 0.8,
      roughness: 0.45,
    });
    const riserMat = new THREE.MeshStandardMaterial({
      color: 0x111317,
      roughness: 0.88,
      metalness: 0.05,
    });
    const baseplateMat = new THREE.MeshStandardMaterial({
      color: 0x1e232b,
      metalness: 0.78,
      roughness: 0.36,
    });
    const aluminumHangerMat = new THREE.MeshStandardMaterial({
      color: 0xc9d1d9,
      metalness: 0.86,
      roughness: 0.27,
    });
    const steelAxleMat = new THREE.MeshStandardMaterial({
      color: 0x838b96,
      metalness: 0.94,
      roughness: 0.2,
    });
    const chromeNutMat = new THREE.MeshStandardMaterial({
      color: 0xe3e8ee,
      metalness: 0.93,
      roughness: 0.18,
    });
    const cyanBushingMat = new THREE.MeshStandardMaterial({
      color: 0x14d4cc,
      roughness: 0.32,
      metalness: 0.05,
    });
    const amberBushingMat = new THREE.MeshStandardMaterial({
      color: 0xf59e1b,
      roughness: 0.32,
      metalness: 0.05,
    });
    const wheelUrethaneMat = new THREE.MeshStandardMaterial({
      color: 0xf3eee0,
      roughness: 0.42,
      metalness: 0.02,
    });
    const wheelGraphicMat = new THREE.MeshStandardMaterial({
      map: assets.wheelSideMap,
      roughness: 0.4,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const bearingShieldMat = new THREE.MeshStandardMaterial({
      color: 0x181b22,
      roughness: 0.65,
      metalness: 0.2,
    });

    // ---- 4. Eight Tiny Silver Hardware Bolt Heads on Top of the Deck ----
    const boltHeadGeo = new THREE.CylinderGeometry(0.0031, 0.0021, 0.0014, 12);
    const boltSocketGeo = new THREE.CylinderGeometry(0.0011, 0.0011, 0.0015, 6);
    const upVec = new THREE.Vector3(0, 1, 0);
    const boltOffsetsX = [-0.0205, 0.0205];
    const boltOffsetsZ = [-0.0265, 0.0265];

    for (const truckZ of [TRUCK_Z, -TRUCK_Z]) {
      for (const dz of boltOffsetsZ) {
        for (const bx of boltOffsetsX) {
          const bz = truckZ + dz;
          const surf = evalDeckSurfaceTop(bx, bz);
          const boltGroup = new THREE.Group();
          boltGroup.position.set(bx, surf.y + 0.00025, bz);
          boltGroup.quaternion.setFromUnitVectors(upVec, surf.normal);

          const head = new THREE.Mesh(boltHeadGeo, silverBoltMat);
          const socket = new THREE.Mesh(boltSocketGeo, boltSocketMat);
          socket.position.y = 0.0001;
          boltGroup.add(head, socket);
          this.group.add(boltGroup);
        }
      }
    }

    // ---- 5 & 6. Front (+0.22) and Rear (-0.22) Metallic Trucks + 4 Detailed Wheels ----
    const truckMats = {
      riserMat,
      baseplateMat,
      aluminumHangerMat,
      steelAxleMat,
      chromeNutMat,
      cyanBushingMat,
      amberBushingMat,
      wheelUrethaneMat,
      wheelGraphicMat,
      bearingShieldMat,
    };

    this.frontHangerPivot = this.buildTruck(TRUCK_Z, 1, assets, truckMats);
    this.rearHangerPivot = this.buildTruck(-TRUCK_Z, -1, assets, truckMats);

    // Enable shadow casting across all component meshes
    this.group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
  }

  private buildTruck(
    zPos: number,
    dir: 1 | -1, // +1 front truck (outer pivot toward +Z nose), -1 rear truck (outer pivot toward -Z tail)
    assets: SharedAssets,
    mats: {
      riserMat: THREE.Material;
      baseplateMat: THREE.Material;
      aluminumHangerMat: THREE.Material;
      steelAxleMat: THREE.Material;
      chromeNutMat: THREE.Material;
      cyanBushingMat: THREE.Material;
      amberBushingMat: THREE.Material;
      wheelUrethaneMat: THREE.Material;
      wheelGraphicMat: THREE.Material;
      bearingShieldMat: THREE.Material;
    },
  ): THREE.Group {
    const truckRoot = new THREE.Group();
    truckRoot.position.set(0, 0, zPos);
    this.group.add(truckRoot);

    // 1. Hard rubber riser pad tucked cleanly against deck underside (y = 0.0804 .. 0.0846)
    const riser = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.0042, 0.07), mats.riserMat);
    riser.position.set(0, 0.0825, 0);
    truckRoot.add(riser);

    // 2. Dark cast baseplate + 4 underside mounting locknuts + angled pivot cup housing
    const baseplate = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.0054, 0.066), mats.baseplateMat);
    baseplate.position.set(0, 0.0777, 0);
    truckRoot.add(baseplate);

    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.007, 0.042), mats.baseplateMat);
    saddle.position.set(0, 0.0725, 0);
    truckRoot.add(saddle);

    const mountNutGeo = new THREE.CylinderGeometry(0.0036, 0.0036, 0.0026, 6);
    for (const nx of [-0.0205, 0.0205]) {
      for (const nz of [-0.0265, 0.0265]) {
        const nut = new THREE.Mesh(mountNutGeo, mats.chromeNutMat);
        nut.position.set(nx, 0.0738, nz);
        truckRoot.add(nut);
      }
    }

    // Angled pivot cup housing on outer side of baseplate
    const pivotHousing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0074, 0.0088, 0.023, 14),
      mats.baseplateMat,
    );
    pivotHousing.position.set(0, 0.0635, dir * 0.0175);
    pivotHousing.rotation.x = dir * 0.32;
    truckRoot.add(pivotHousing);

    const pivotCupInsert = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0062, 0.0066, 0.003, 12),
      mats.riserMat,
    );
    pivotCupInsert.position.set(0, 0.0535, dir * 0.0142);
    pivotCupInsert.rotation.x = dir * 0.32;
    truckRoot.add(pivotCupInsert);

    // 3. Kingpin Bolt + Dual-Durometer Colored Urethane Bushings (Amber boardside, Cyan roadside)
    const kingpinGroup = new THREE.Group();
    kingpinGroup.position.set(0, 0.053, -dir * 0.006);
    kingpinGroup.rotation.x = -dir * 0.24;
    truckRoot.add(kingpinGroup);

    const kingpinShaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.004, 0.004, 0.041, 12),
      mats.steelAxleMat,
    );
    kingpinShaft.position.y = 0.001;
    kingpinGroup.add(kingpinShaft);

    const topWasher = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0112, 0.0104, 0.0018, 16),
      mats.chromeNutMat,
    );
    topWasher.position.y = 0.0164;
    kingpinGroup.add(topWasher);

    // Boardside barrel bushing (amber) & roadside cone bushing (cyan) -- alternated on rear for flair
    const boardsideMat = dir === 1 ? mats.amberBushingMat : mats.cyanBushingMat;
    const roadsideMat = dir === 1 ? mats.cyanBushingMat : mats.amberBushingMat;

    const boardsideBushing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0104, 0.0108, 0.0104, 18),
      boardsideMat,
    );
    boardsideBushing.position.y = 0.01;
    kingpinGroup.add(boardsideBushing);

    const roadsideBushing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0106, 0.0082, 0.0096, 18),
      roadsideMat,
    );
    roadsideBushing.position.y = -0.0094;
    kingpinGroup.add(roadsideBushing);

    const bottomWasher = new THREE.Mesh(
      new THREE.CylinderGeometry(0.009, 0.0082, 0.0016, 16),
      mats.chromeNutMat,
    );
    bottomWasher.position.y = -0.015;
    kingpinGroup.add(bottomWasher);

    const kingpinNut = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0064, 0.0064, 0.0046, 6),
      mats.chromeNutMat,
    );
    kingpinNut.position.y = -0.018;
    kingpinGroup.add(kingpinNut);

    // 4. Carving Sub-Group (hanger + steel axle + axle nuts + 2 spinning wheels)
    // Pivot sits at y = 0.046 so hanger stays locked around bushings & pivot cup while tilting
    const hangerPivot = new THREE.Group();
    hangerPivot.position.set(0, HANGER_PIVOT_Y, 0);
    truckRoot.add(hangerPivot);

    const axleLocalY = WHEEL_RADIUS - HANGER_PIVOT_Y; // 0.027 - 0.046 = -0.019

    // Central cast-aluminum hanger yoke & bushing seat collar
    const bushingCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0096, 0.0096, 0.0088, 16),
      mats.aluminumHangerMat,
    );
    bushingCollar.position.set(0, 0.007, -dir * 0.006);
    bushingCollar.rotation.x = -dir * 0.24;
    hangerPivot.add(bushingCollar);

    // Angled pivot pin reaching from hanger center into the baseplate pivot cup
    const pivotPin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0048, 0.0062, 0.024, 12),
      mats.aluminumHangerMat,
    );
    pivotPin.position.set(0, -0.003, dir * 0.009);
    pivotPin.rotation.x = dir * 0.56;
    hangerPivot.add(pivotPin);

    // Sculpted central T-hanger bridge & angled triangular support struts
    const centerBridge = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0112, 0.0112, 0.044, 14).rotateZ(Math.PI * 0.5),
      mats.aluminumHangerMat,
    );
    centerBridge.position.set(0, axleLocalY, 0);
    hangerPivot.add(centerBridge);

    for (const sx of [-1, 1]) {
      // Tapered left/right cast-aluminum hanger wings out to inner wheel faces (x = +/-0.068)
      const wingLen = 0.048;
      const wingGeo = new THREE.CylinderGeometry(0.0074, 0.0112, wingLen, 14);
      wingGeo.rotateZ(-sx * Math.PI * 0.5);
      const wing = new THREE.Mesh(wingGeo, mats.aluminumHangerMat);
      wing.position.set(sx * (0.02 + wingLen * 0.5), axleLocalY, 0);
      hangerPivot.add(wing);

      // Angled triangular truss web connecting hanger shoulder to central kingpin yoke
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.012, 0.013), mats.aluminumHangerMat);
      strut.position.set(sx * 0.019, axleLocalY + 0.012, -dir * 0.0025);
      strut.rotation.z = -sx * 0.52;
      hangerPivot.add(strut);

      // Inner speed-ring washer against wheel bearing
      const speedRing = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0062, 0.0062, 0.0012, 12).rotateZ(Math.PI * 0.5),
        mats.chromeNutMat,
      );
      speedRing.position.set(sx * 0.0682, axleLocalY, 0);
      hangerPivot.add(speedRing);
    }

    // Continuous polished steel axle rod (x = -0.104 .. +0.104)
    const axle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0039, 0.0039, 0.208, 12).rotateZ(Math.PI * 0.5),
      mats.steelAxleMat,
    );
    axle.position.set(0, axleLocalY, 0);
    hangerPivot.add(axle);

    // Outer 6-sided hex axle locknuts (x = +/-0.1032)
    const axleNutGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.0044, 6).rotateZ(Math.PI * 0.5);
    for (const sx of [-1, 1]) {
      const axleNut = new THREE.Mesh(axleNutGeo, mats.chromeNutMat);
      axleNut.position.set(sx * 0.1032, axleLocalY, 0);
      hangerPivot.add(axleNut);
    }

    // 5. Two Detailed Urethane Wheels mounted on the axle
    for (const sx of [-1, 1] as const) {
      const wheelSpinGroup = this.buildWheel(sx, assets, mats);
      wheelSpinGroup.position.set(sx * WHEEL_X, axleLocalY, 0);
      hangerPivot.add(wheelSpinGroup);
      this.wheelGroups.push(wheelSpinGroup);
    }

    return hangerPivot;
  }

  private buildWheel(
    sideSign: -1 | 1,
    assets: SharedAssets,
    mats: {
      chromeNutMat: THREE.Material;
      wheelUrethaneMat: THREE.Material;
      wheelGraphicMat: THREE.Material;
      bearingShieldMat: THREE.Material;
    },
  ): THREE.Group {
    // Do not flip wheelGroup.rotation.y so positive rotation.x spins all 4 wheels forward (+Z)
    const wheelGroup = new THREE.Group();

    // Cream-white rounded-lip urethane wheel body
    const tyre = new THREE.Mesh(assets.wheelTyreGeo, mats.wheelUrethaneMat);
    wheelGroup.add(tyre);

    // Outward-facing sidewall colored graphic ring (inset inside conical lip)
    const graphicDisc = new THREE.Mesh(new THREE.RingGeometry(0.0116, 0.023, 28), mats.wheelGraphicMat);
    graphicDisc.position.x = sideSign * 0.0155;
    graphicDisc.rotation.y = sideSign * (Math.PI * 0.5);
    wheelGroup.add(graphicDisc);

    // Dark rubber bearing shields + chrome inner bearing race on both outer & inner hub recesses
    const shieldGeo = new THREE.RingGeometry(0.0055, 0.0103, 20);
    for (const face of [-1, 1]) {
      const shield = new THREE.Mesh(shieldGeo, mats.bearingShieldMat);
      shield.position.x = face * 0.0118;
      shield.rotation.y = face * (Math.PI * 0.5);
      wheelGroup.add(shield);
    }

    const innerRace = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0055, 0.0055, 0.0242, 16).rotateZ(Math.PI * 0.5),
      mats.chromeNutMat,
    );
    wheelGroup.add(innerRace);

    return wheelGroup;
  }

  /** Spin all four wheels along travel distance in meters (positive = rolling toward +Z nose). */
  spinWheels(distance: number): void {
    this.wheelSpinAngle += distance / WHEEL_RADIUS;
    for (const w of this.wheelGroups) {
      w.rotation.x = this.wheelSpinAngle;
    }
  }

  /**
   * Tilt and counter-steer front & rear truck hangers for carving (`lean` in roughly [-1, 1]).
   * Inclined kingpin geometry produces coordinated hanger roll plus opposite front/rear axle steer.
   */
  setCarve(lean: number): void {
    const clamped = THREE.MathUtils.clamp(lean, -1.25, 1.25);
    const maxSteerYaw = 0.16; // ~9.2 deg axle counter-steer per truck
    const maxHangerTilt = 0.14; // Counter-tilts axles flat to ground against deck carve roll

    this.frontHangerPivot.rotation.set(0, -clamped * maxSteerYaw, -clamped * maxHangerTilt);
    this.rearHangerPivot.rotation.set(0, clamped * maxSteerYaw, -clamped * maxHangerTilt);
  }
}
