import * as THREE from 'three';
import type { BuiltShipMesh, FoilPivot } from './shipMeshes';

function addInkOutline(_obj: THREE.Object3D, _scale = 1.03): void {
  // Outlines disabled on photorealistic Republic PBR hulls
}

function pbrStd(colorHex: number, opts?: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.48,
    metalness: 0.28,
    envMapIntensity: 1.35,
    ...opts,
  });
}

// ---------------------------------------------------------------------------
// Cached Procedural Republic Panel-Line, Nacelle & Heat-Sink CanvasTextures
// ---------------------------------------------------------------------------

let cachedHullTex: THREE.Texture | null = null;
let cachedNacelleTex: THREE.Texture | null = null;
let cachedRadiatorTex: THREE.Texture | null = null;

function hash2D(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/**
 * Cached 512x512 procedural Republic armor plating CanvasTexture:
 * - Warm ivory/off-white Republic plating with subtle panel-to-panel tonal variation
 * - Crisp cel-shaded panel seams, beveled access hatches, and corner fastener rivets
 * - Subtle atmospheric soot & engine weathering streaks along the longitudinal axis
 * - Subtle crimson Open Circle Fleet maintenance stencil accents
 */
function getRepublicHullTexture(): THREE.Texture {
  if (cachedHullTex) return cachedHullTex;

  if (typeof document === 'undefined') {
    const fb = new THREE.DataTexture(new Uint8Array([236, 231, 220, 255]), 1, 1, THREE.RGBAFormat);
    fb.colorSpace = THREE.SRGBColorSpace;
    fb.needsUpdate = true;
    cachedHullTex = fb;
    return fb;
  }

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Base Republic off-white / warm ivory armor coat
  ctx.fillStyle = '#ece7dc';
  ctx.fillRect(0, 0, size, size);

  // Subtle tonal panel blocks
  const cols = [0, 88, 176, 256, 344, 432, 512];
  const rows = [0, 64, 144, 224, 304, 384, 448, 512];
  const tones = ['#eee9df', '#e6e0d4', '#f1ede4', '#dfd8ca', '#eae4d8'];
  for (let r = 0; r < rows.length - 1; r++) {
    for (let c = 0; c < cols.length - 1; c++) {
      const idx = Math.floor(hash2D(c + 3, r + 7) * tones.length);
      ctx.fillStyle = tones[idx];
      ctx.fillRect(cols[c], rows[r], cols[c + 1] - cols[c], rows[r + 1] - rows[r]);
    }
  }

  // Soft longitudinal atmospheric & engine soot weathering streaks
  for (let i = 0; i < 56; i++) {
    const sx = hash2D(i, 11) * size;
    const sy = hash2D(i, 23) * size;
    const sw = 3 + hash2D(i, 37) * 14;
    const sh = 38 + hash2D(i, 53) * 140;
    const alpha = 0.035 + hash2D(i, 71) * 0.065;
    const grad = ctx.createLinearGradient(sx, sy, sx, sy + sh);
    grad.addColorStop(0, `rgba(38, 42, 50, ${alpha.toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(52, 55, 62, ${(alpha * 0.55).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(38, 42, 50, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(sx, sy, sw, sh);
  }

  // Dark slate recessed maintenance hatches
  const hatches: [number, number, number, number][] = [
    [98, 76, 36, 24],
    [270, 160, 44, 28],
    [358, 318, 40, 26],
    [188, 396, 34, 22],
    [24, 240, 32, 24],
  ];
  for (const [hx, hy, hw, hh] of hatches) {
    ctx.fillStyle = '#5c6573';
    ctx.fillRect(hx, hy, hw, hh);
    ctx.strokeStyle = '#252b34';
    ctx.lineWidth = 2;
    ctx.strokeRect(hx + 0.5, hy + 0.5, hw - 1, hh - 1);
    // Louver slits inside hatch
    ctx.fillStyle = '#2c333e';
    for (let ly = hy + 5; ly < hy + hh - 4; ly += 5) {
      ctx.fillRect(hx + 5, ly, hw - 10, 2);
    }
  }

  // Subtle crimson Open Circle Fleet maintenance stencils & caution ticks
  ctx.fillStyle = 'rgba(184, 36, 40, 0.78)';
  ctx.fillRect(18, 152, 48, 7);
  ctx.fillRect(268, 24, 54, 6);
  ctx.fillRect(444, 316, 42, 7);
  ctx.fillStyle = 'rgba(184, 36, 40, 0.45)';
  ctx.fillRect(102, 314, 24, 4);
  ctx.fillRect(354, 80, 28, 4);

  // Crisp cel-shaded panel seams + subtle sunlit highlight edge
  ctx.strokeStyle = 'rgba(34, 40, 48, 0.78)';
  ctx.lineWidth = 2;
  for (const x of cols) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, size);
    ctx.stroke();
  }
  for (const y of rows) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(size, y + 0.5);
    ctx.stroke();
  }

  // Subtle light bevel next to seams & panel corner rivets
  ctx.strokeStyle = 'rgba(255, 253, 248, 0.55)';
  ctx.lineWidth = 1;
  for (let i = 1; i < cols.length - 1; i++) {
    ctx.beginPath();
    ctx.moveTo(cols[i] + 2.5, 0);
    ctx.lineTo(cols[i] + 2.5, size);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(46, 52, 62, 0.52)';
  for (let r = 0; r < rows.length - 1; r++) {
    for (let c = 0; c < cols.length - 1; c++) {
      const x0 = cols[c] + 6;
      const x1 = cols[c + 1] - 6;
      const y0 = rows[r] + 6;
      const y1 = rows[r + 1] - 6;
      ctx.fillRect(x0, y0, 2, 2);
      ctx.fillRect(x1 - 2, y0, 2, 2);
      ctx.fillRect(x0, y1 - 2, 2, 2);
      ctx.fillRect(x1 - 2, y1 - 2, 2, 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cachedHullTex = tex;
  return tex;
}

/**
 * Cached 256x256 turbine engine nacelle slate plating texture:
 * Circumferential panel bands, cooling vent grilles, rivet lines, and aft exhaust scorch gradient.
 */
function getNacelleTexture(): THREE.Texture {
  if (cachedNacelleTex) return cachedNacelleTex;

  if (typeof document === 'undefined') {
    const fb = new THREE.DataTexture(new Uint8Array([95, 105, 119, 255]), 1, 1, THREE.RGBAFormat);
    fb.colorSpace = THREE.SRGBColorSpace;
    fb.needsUpdate = true;
    cachedNacelleTex = fb;
    return fb;
  }

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Base Republic gunmetal-slate
  ctx.fillStyle = '#606a78';
  ctx.fillRect(0, 0, size, size);

  // Subtle longitudinal armor strips around cylinder circumference
  for (let i = 0; i < 8; i++) {
    const x = i * 32;
    ctx.fillStyle = i % 2 === 0 ? '#667180' : '#586270';
    ctx.fillRect(x, 0, 32, size);
  }

  // Heat-scorch darkening toward aft exhaust edge (bottom of V)
  const scorch = ctx.createLinearGradient(0, size * 0.55, 0, size);
  scorch.addColorStop(0, 'rgba(20, 22, 28, 0)');
  scorch.addColorStop(1, 'rgba(18, 20, 26, 0.52)');
  ctx.fillStyle = scorch;
  ctx.fillRect(0, size * 0.55, size, size * 0.45);

  // Radial panel seams & recessed cooling vent bands
  ctx.strokeStyle = 'rgba(24, 28, 36, 0.85)';
  ctx.lineWidth = 2;
  for (const y of [34, 86, 142, 198, 232]) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(size, y + 0.5);
    ctx.stroke();
  }
  for (let i = 0; i < 8; i++) {
    const x = i * 32 + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
    // Cooling slit louvers on alternating strips
    ctx.fillStyle = '#232933';
    for (let s = 0; s < 5; s++) {
      ctx.fillRect(i * 32 + 6, 152 + s * 8, 20, 3);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cachedNacelleTex = tex;
  return tex;
}

/**
 * Cached 256x256 glowing thermal heat-sink radiator grid texture
 * mounted on the recessed inner faces of the 4 articulated split S-foil wings.
 */
function getRadiatorGridTexture(): THREE.Texture {
  if (cachedRadiatorTex) return cachedRadiatorTex;

  if (typeof document === 'undefined') {
    const fb = new THREE.DataTexture(new Uint8Array([255, 136, 48, 255]), 1, 1, THREE.RGBAFormat);
    fb.colorSpace = THREE.SRGBColorSpace;
    fb.needsUpdate = true;
    cachedRadiatorTex = fb;
    return fb;
  }

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Dark housing recess
  ctx.fillStyle = '#1b1f26';
  ctx.fillRect(0, 0, size, size);

  // Glowing copper-amber radiator core behind dark louver bars
  const glow = ctx.createLinearGradient(0, 0, size, size);
  glow.addColorStop(0, '#ff6d1f');
  glow.addColorStop(0.5, '#ffbe4d');
  glow.addColorStop(1, '#ff5a1a');
  ctx.fillStyle = glow;
  ctx.fillRect(10, 10, size - 20, size - 20);

  // Horizontal metallic cooling vanes
  ctx.fillStyle = '#222730';
  for (let y = 14; y < size - 10; y += 14) {
    ctx.fillRect(10, y, size - 20, 5);
  }
  // Vertical structural radiator ribs
  for (const x of [68, 128, 188]) {
    ctx.fillRect(x - 4, 8, 8, size - 16);
  }

  // Crisp outer recessed bezel
  ctx.strokeStyle = '#12161d';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, size - 8, size - 8);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cachedRadiatorTex = tex;
  return tex;
}

/** Normalize ExtrudeGeometry world-space UVs so panel textures tile cleanly. */
function scaleUVs(geo: THREE.BufferGeometry, scaleU: number, scaleV = scaleU): THREE.BufferGeometry {
  const uv = geo.attributes.uv;
  if (uv) {
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * scaleU, uv.getY(i) * scaleV);
    }
    uv.needsUpdate = true;
  }
  return geo;
}

/** Helper to build a seated Clone crew figure (pilot, co-pilot, or rear tail gunner). */
function makeCloneCrew(
  mats: {
    suit: THREE.Material;
    armor: THREE.Material;
    crimson: THREE.Material;
    helmet: THREE.Material;
    visor: THREE.Material;
    dark: THREE.Material;
  },
  facingSign: 1 | -1,
  crestColor?: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();

  // Armored ejection seat back & headrest
  const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.52, 0.10), mats.dark);
  seatBack.position.set(0, 0.24, -facingSign * 0.22);
  seatBack.rotation.x = -facingSign * 0.16;
  const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.11), mats.dark);
  headrest.position.set(0, 0.50, -facingSign * 0.24);

  // Flight-suit torso + chest life-support box + shoulder pauldrons
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.30, 0.26), mats.suit);
  torso.position.set(0, 0.18, 0);
  const chestPlate = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.08), mats.armor);
  chestPlate.position.set(0, 0.21, facingSign * 0.14);
  const lifeBox = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.10, 0.05), mats.dark);
  lifeBox.position.set(0, 0.19, facingSign * 0.18);

  // Phase-II Clone Pilot Helmet + T-visor + squadron fin crest
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.175, 10, 8), mats.helmet);
  head.position.set(0, 0.44, facingSign * 0.02);
  const visor = new THREE.Mesh(
    new THREE.SphereGeometry(0.155, 10, 8).scale(0.95, 0.62, 0.88),
    mats.visor,
  );
  visor.position.set(0, 0.435, facingSign * 0.085);
  const breathMask = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.09), mats.dark);
  breathMask.position.set(0, 0.355, facingSign * 0.155);
  const crest = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.075, 0.25), crestColor ?? mats.crimson);
  crest.position.set(0, 0.585, facingSign * 0.01);

  g.add(seatBack, headrest, torso, chestPlate, lifeBox, head, visor, breathMask, crest);
  return g;
}

/**
 * 2003 Clone Wars cel-shaded ARC-170 Heavy Clone Starfighter (+Z forward, +Y up, +X left):
 * - Cached procedural Republic panel-line, nacelle & thermal radiator CanvasTextures
 * - Sculpted multi-section tapered nose, cheek armor plates, chin intakes & twin angled forward sensor fins
 * - Triple tandem framed bubble canopies (Pilot w/ glowing cyan HUD, Co-Pilot, Rear Tail Gunner) + R2 Astromech
 * - Twin-barrel rear-facing tail laser turret mounted on the tail cone
 * - Massive oversized inboard cylindrical turbine nacelles w/ intake fan blades, stator rings, cooling louvers,
 *   exhaust nozzle petals, cyan-amber engine cores & layered additive plasma exhaust plumes
 * - Broad swept trapezoidal main wings w/ crimson Open Circle Fleet roundels, massive ribbed wingtip laser cannons,
 *   and 4 articulated split S-foil radiator wings revealing glowing heat-sink grids when opened
 * - Detailed retractable tricycle landing gear ('gear', gearHeight: 1.55) with telescoping struts & oleo pistons
 */
export function buildArc170Mesh(): BuiltShipMesh {
  const model = new THREE.Group();

  const hullTex = getRepublicHullTexture();
  const nacelleTex = getNacelleTexture();
  const radiatorTex = getRadiatorGridTexture();

  // Photorealistic Episode III Republic military PBR palette
  const ivoryPlated = pbrStd(0xffffff, { map: hullTex, roughness: 0.56, metalness: 0.22 });
  const ivory = pbrStd(0xc9c4ba, { roughness: 0.56, metalness: 0.22 });
  const panelLight = pbrStd(0xb4afa5, { roughness: 0.58, metalness: 0.24 });
  const crimson = pbrStd(0x732325, { roughness: 0.54, metalness: 0.20 });
  const crimsonDark = pbrStd(0x521719, { roughness: 0.58, metalness: 0.22 });
  const slatePlated = pbrStd(0xffffff, { map: nacelleTex, roughness: 0.36, metalness: 0.78 });
  const slate = pbrStd(0x545d6a, { roughness: 0.38, metalness: 0.74 });
  const gunmetal = pbrStd(0x3a414c, { roughness: 0.32, metalness: 0.84 });
  const dark = pbrStd(0x21262f, { roughness: 0.36, metalness: 0.78 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xd0dae6, roughness: 0.20, metalness: 0.86, envMapIntensity: 1.6 });
  const helmetM = pbrStd(0xe2e0da, { roughness: 0.34, metalness: 0.14 });
  const cloneSuit = pbrStd(0xc6c2b8, { roughness: 0.54, metalness: 0.16 });
  const droidDomeM = new THREE.MeshStandardMaterial({ color: 0xe6edf5, roughness: 0.22, metalness: 0.68 });
  const droidBlueM = pbrStd(0x225cc4, { roughness: 0.38, metalness: 0.35 });
  const visorM = new THREE.MeshStandardMaterial({ color: 0x090f17, roughness: 0.08, metalness: 0.92 });
  const hudCyanM = pbrStd(0x123244, { emissive: 0x38e4ff, emissiveIntensity: 1.15, roughness: 0.24 });
  const hudAmberM = pbrStd(0x3a2410, { emissive: 0xffa638, emissiveIntensity: 1.0, roughness: 0.24 });
  const radiatorMat = new THREE.MeshStandardMaterial({
    map: radiatorTex,
    emissive: new THREE.Color(0xff7c24),
    emissiveMap: radiatorTex,
    emissiveIntensity: 0.95,
    roughness: 0.42,
    metalness: 0.35,
  });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x163850,
    roughness: 0.06,
    metalness: 0.34,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });

  // Layered additive plasma exhaust plume materials
  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: 0x3ec4ff,
    transparent: true,
    opacity: 0.56,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeMidMat = new THREE.MeshBasicMaterial({
    color: 0xffb347,
    transparent: true,
    opacity: 0.44,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: 0xf4fcff,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const flashMat = new THREE.MeshBasicMaterial({
    color: 0xff5a3c,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const flashCoreMat = new THREE.MeshBasicMaterial({
    color: 0xffe4b5,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // =========================================================================
  // 1. SCULPTED HEAVY CENTER FUSELAGE & MULTI-SECTION TAPERED NOSE
  // =========================================================================

  // Core muscular fuselage spine (faceted octagonal cross-section, z = -3.75 .. +2.15)
  const coreGeo = new THREE.CylinderGeometry(0.84, 0.92, 5.9, 8).rotateX(Math.PI / 2);
  coreGeo.scale(1.06, 0.68, 1.0);
  const coreHull = new THREE.Mesh(coreGeo, ivoryPlated);
  coreHull.position.set(0, 0.02, -0.80);
  addInkOutline(coreHull, 1.022);

  // Armored dorsal saddle fairing bridging fuselage to cockpit & rear tail
  const dorsalDeck = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.34, 5.4), ivoryPlated);
  dorsalDeck.position.set(0, 0.38, -0.68);
  addInkOutline(dorsalDeck, 1.022);

  // Ventral armored belly keel + chin sensor pod + proton torpedo bay
  const bellyKeel = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.28, 6.4), slate);
  bellyKeel.position.set(0, -0.48, 0.35);
  addInkOutline(bellyKeel, 1.025);
  const bellyPod = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.20, 2.2), gunmetal);
  bellyPod.position.set(0, -0.62, 1.45);
  for (const s of [-1, 1]) {
    const torpPort = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.28, 8).rotateX(Math.PI / 2), dark);
    torpPort.position.set(s * 0.20, -0.60, 2.55);
    model.add(torpPort);
  }

  // Forward tapered nose Section A (z = +2.10 .. +4.95)
  const noseAGeo = new THREE.CylinderGeometry(0.54, 0.84, 2.85, 8).rotateX(Math.PI / 2);
  noseAGeo.scale(1.06, 0.66, 1.0);
  const noseA = new THREE.Mesh(noseAGeo, ivoryPlated);
  noseA.position.set(0, -0.02, 3.525);
  addInkOutline(noseA, 1.024);

  // Forward tapered nose Section B (z = +4.95 .. +6.95)
  const noseBGeo = new THREE.CylinderGeometry(0.28, 0.54, 2.0, 8).rotateX(Math.PI / 2);
  noseBGeo.scale(1.04, 0.64, 1.0);
  const noseB = new THREE.Mesh(noseBGeo, ivoryPlated);
  noseB.position.set(0, -0.06, 5.95);
  addInkOutline(noseB, 1.028);

  // Dark gunmetal faceted sensor nose tip (z = +6.95 .. +7.75)
  const noseTipGeo = new THREE.CylinderGeometry(0.11, 0.27, 0.82, 8).rotateX(Math.PI / 2);
  noseTipGeo.scale(1.04, 0.66, 1.0);
  const noseTip = new THREE.Mesh(noseTipGeo, gunmetal);
  noseTip.position.set(0, -0.075, 7.36);
  addInkOutline(noseTip, 1.036);
  const noseProbe = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.085, 0.28, 8).rotateX(Math.PI / 2), dark);
  noseProbe.position.set(0, -0.08, 7.82);
  const noseCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.285, 0.305, 0.20, 8).rotateX(Math.PI / 2).scale(1.04, 0.66, 1.0),
    crimson,
  );
  noseCollar.position.set(0, -0.068, 6.86);

  // Dorsal crimson Republic squadron stripe tapering cleanly down the nose spine
  const dorsalStripeA = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.07, 2.75), crimson);
  dorsalStripeA.position.set(0, 0.44, 3.55);
  dorsalStripeA.rotation.x = 0.082;
  const dorsalStripeB = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.06, 1.85), crimson);
  dorsalStripeB.position.set(0, 0.24, 5.82);
  dorsalStripeB.rotation.x = 0.095;
  // White center racing pin-stripe inlaid along crimson nose stripe
  const centerPin = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.082, 3.9), ivory);
  centerPin.position.set(0, 0.38, 4.30);
  centerPin.rotation.x = 0.088;

  // Sculpted side cheek armor plates, ventral chin intakes, and iconic angled twin vertical nose sensor fins
  const makeNoseFinGeo = () => {
    const sh = new THREE.Shape();
    sh.moveTo(-1.35, 0.0);    // rear base
    sh.lineTo(1.25, 0.0);     // front base
    sh.lineTo(0.88, 0.56);    // swept beveled leading-edge tip
    sh.lineTo(-1.12, 0.58);   // upper aft ridge
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, {
      depth: 0.065,
      bevelEnabled: true,
      bevelThickness: 0.014,
      bevelSize: 0.014,
      bevelSegments: 1,
    });
    g.translate(0.05, -0.28, -0.0325);
    g.rotateY(-Math.PI / 2); // shape +X -> world +Z forward, +Y -> world +Y up
    return scaleUVs(g, 0.4);
  };
  const noseFinGeo = makeNoseFinGeo();

  for (const s of [-1, 1]) {
    // Side cheek armor fairing
    const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.34, 3.6), panelLight);
    cheek.position.set(s * 0.72, -0.02, 3.35);
    cheek.rotation.y = s * -0.105;
    addInkOutline(cheek, 1.03);

    const cheekStripe = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.11, 2.8), crimson);
    cheekStripe.position.set(s * 0.74, 0.05, 3.55);
    cheekStripe.rotation.y = s * -0.105;

    // Ventral chin intake scoop
    const chinScoop = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.20, 1.25), gunmetal);
    chinScoop.position.set(s * 0.34, -0.44, 4.15);
    chinScoop.rotation.y = s * -0.08;
    const chinMouth = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.13, 0.08), dark);
    chinMouth.position.set(s * 0.31, -0.44, 4.78);
    const chinSplitter = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.14, 0.20), slate);
    chinSplitter.position.set(s * 0.31, -0.44, 4.74);

    // Iconic angled forward vertical nose sensor fin
    const finGroup = new THREE.Group();
    finGroup.position.set(s * 0.56, 0.38, 4.82);
    finGroup.rotation.z = s * -0.22;
    finGroup.rotation.y = s * -0.085;
    const finBlade = new THREE.Mesh(noseFinGeo, ivory);
    addInkOutline(finBlade, 1.038);
    // Crimson Open Circle Fleet upper trim bar on nose fin
    const finTrim = new THREE.Mesh(new THREE.BoxGeometry(0.108, 0.15, 2.02), crimson);
    finTrim.position.set(0, 0.19, -0.08);
    // Dark gunmetal beveled leading edge sensor strip
    const finLead = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.66, 0.09), dark);
    finLead.position.set(0, 0.0, 1.115);
    finLead.rotation.x = -0.58;
    finGroup.add(finBlade, finTrim, finLead);

    model.add(cheek, cheekStripe, chinScoop, chinMouth, chinSplitter, finGroup);
  }

  // Sculpted tapered rear tail cone housing the tail turret (z = -3.70 .. -4.75)
  const tailConeGeo = new THREE.CylinderGeometry(0.76, 0.42, 1.15, 8).rotateX(Math.PI / 2);
  tailConeGeo.scale(1.04, 0.72, 1.0);
  const tailCone = new THREE.Mesh(tailConeGeo, ivoryPlated);
  tailCone.position.set(0, 0.04, -4.22);
  addInkOutline(tailCone, 1.03);

  const tailBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.66, 0.58, 0.32, 8).rotateX(Math.PI / 2).scale(1.05, 0.74, 1.0),
    crimson,
  );
  tailBand.position.set(0, 0.04, -4.18);

  model.add(
    coreHull, dorsalDeck, bellyKeel, bellyPod,
    noseA, noseB, noseTip, noseProbe, noseCollar,
    dorsalStripeA, dorsalStripeB, centerPin,
    tailCone, tailBand,
  );

  // =========================================================================
  // 2. TRIPLE TANDEM BUBBLE CANOPY, 3-CREW INTERIOR, R2 DROID & TAIL TURRET
  // =========================================================================

  // Recessed armored cockpit tub spanning all 3 tandem stations
  const cockpitTub = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.28, 5.45), dark);
  cockpitTub.position.set(0, 0.44, -0.05);
  model.add(cockpitTub);

  const crewMats = {
    suit: cloneSuit,
    armor: ivory,
    crimson,
    helmet: helmetM,
    visor: visorM,
    dark,
  };

  // Station 1: Front Clone Pilot (facing +Z) + glowing cyan HUD console
  const pilot = makeCloneCrew(crewMats, 1, crimson);
  pilot.position.set(0, 0.34, 1.62);
  const pilotConsole = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.20, 0.34), gunmetal);
  pilotConsole.position.set(0, 0.56, 2.22);
  pilotConsole.rotation.x = -0.32;
  const pilotHud = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.05), hudCyanM);
  pilotHud.position.set(0, 0.64, 2.08);
  pilotHud.rotation.x = -0.45;
  const hudHoloGlass = new THREE.Mesh(
    new THREE.PlaneGeometry(0.28, 0.14),
    new THREE.MeshBasicMaterial({
      color: 0x4ae8ff,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  hudHoloGlass.position.set(0, 0.76, 2.06);
  hudHoloGlass.rotation.x = -0.25;

  // Station 2: Middle Co-Pilot / Navigator (facing +Z) + tactical displays
  const coPilot = makeCloneCrew(crewMats, 1, droidBlueM);
  coPilot.position.set(0, 0.36, 0.42);
  const midBulkhead = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.36, 0.14), gunmetal);
  midBulkhead.position.set(0, 0.56, 1.06);
  const midScreenL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.04), hudCyanM);
  midScreenL.position.set(0.15, 0.66, 0.97);
  const midScreenR = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.04), hudAmberM);
  midScreenR.position.set(-0.15, 0.66, 0.97);

  // Detailed R2 Astromech Droid nestled cleanly in the dorsal socket behind the middle cockpit (z = -0.86)
  const droidGroup = new THREE.Group();
  droidGroup.position.set(0, 0.54, -0.86);
  const droidCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.40, 0.18, 14), slate);
  const droidRecess = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.30, 0.19, 14), dark);
  const droidNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.265, 0.265, 0.12, 14), droidDomeM);
  droidNeck.position.y = 0.10;
  const droidDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.265, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
    droidDomeM,
  );
  droidDome.position.y = 0.15;
  addInkOutline(droidDome, 1.045);
  // Cobalt-blue dome skirt ring, crown cap, and radial trapezoid panels
  const droidSkirt = new THREE.Mesh(new THREE.CylinderGeometry(0.272, 0.272, 0.055, 16), droidBlueM);
  droidSkirt.position.y = 0.165;
  const droidCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.16, 0.042, 14), droidBlueM);
  droidCrown.position.y = 0.395;
  for (let i = 0; i < 6; i++) {
    const ang = (i * Math.PI) / 3 + Math.PI / 6;
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.085, 0.03), droidBlueM);
    panel.position.set(Math.sin(ang) * 0.232, 0.26, Math.cos(ang) * 0.232);
    panel.rotation.y = ang;
    panel.rotation.x = -0.35;
    droidGroup.add(panel);
  }
  // Forward optical eye housing + dark lens + glowing status indicator + holoprojector
  const opticBox = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.095, 0.075), droidBlueM);
  opticBox.position.set(0, 0.265, 0.228);
  const opticLens = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.035, 10).rotateX(Math.PI / 2), visorM);
  opticLens.position.set(0, 0.27, 0.264);
  const statusDot = new THREE.Mesh(
    new THREE.SphereGeometry(0.018, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xff2c38 }),
  );
  statusDot.position.set(-0.075, 0.22, 0.242);
  const holoProj = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.05, 8).rotateX(Math.PI / 2), chrome);
  holoProj.position.set(0.085, 0.225, 0.235);
  droidGroup.add(droidCollar, droidRecess, droidNeck, droidDome, droidSkirt, droidCrown, opticBox, opticLens, statusDot, holoProj);

  // Station 3: Rear Tail Gunner (facing -Z) + rear targeting console
  const rearGunner = makeCloneCrew(crewMats, -1, crimson);
  rearGunner.position.set(0, 0.30, -2.02);
  const rearConsole = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.16, 0.24), gunmetal);
  rearConsole.position.set(0, 0.54, -2.60);
  const rearHud = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.11, 0.04), hudAmberM);
  rearHud.position.set(0, 0.62, -2.48);

  // Translucent framed bubble canopies (forward tandem greenhouse + rear gunner bubble)
  const fwdCanopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.56, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.88, 1.04, 2.80),
    glass,
  );
  fwdCanopy.position.set(0, 0.48, 1.06);
  fwdCanopy.renderOrder = 2;

  const rearCanopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.50, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.86, 1.02, 1.88),
    glass,
  );
  rearCanopy.position.set(0, 0.46, -2.14);
  rearCanopy.renderOrder = 2;

  // Dark structural canopy frame hoops/ribs & spine rails
  const canopyFrameGroup = new THREE.Group();
  const frameRibs: { z: number; rx: number; ry: number; tilt: number; y: number }[] = [
    { z: 2.18, rx: 0.35, ry: 0.41, tilt: -0.44, y: 0.48 },
    { z: 1.08, rx: 0.49, ry: 0.58, tilt: -0.04, y: 0.48 },
    { z: -0.08, rx: 0.35, ry: 0.41, tilt: 0.34, y: 0.48 },
    { z: -1.62, rx: 0.36, ry: 0.43, tilt: -0.26, y: 0.46 },
    { z: -2.62, rx: 0.37, ry: 0.44, tilt: 0.30, y: 0.46 },
  ];
  for (const r of frameRibs) {
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(r.rx, 0.032, 6, 16, Math.PI), dark);
    hoop.position.set(0, r.y, r.z);
    hoop.scale.set(1, r.ry / r.rx, 1);
    hoop.rotation.x = r.tilt;
    canopyFrameGroup.add(hoop);
  }
  // Longitudinal top spine & side sill rails
  const fwdSpineRail = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.055, 2.15), dark);
  fwdSpineRail.position.set(0, 1.05, 1.06);
  const rearSpineRail = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.05, 1.18), dark);
  rearSpineRail.position.set(0, 0.96, -2.12);
  for (const s of [-1, 1]) {
    const sill = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.07, 5.75), gunmetal);
    sill.position.set(s * 0.49, 0.52, -0.18);
    canopyFrameGroup.add(sill);
  }
  canopyFrameGroup.add(fwdSpineRail, rearSpineRail);

  // Twin-Barrel Rear-Facing Tail Laser Turret mounted on the tail cone (z = -4.6 .. -5.65)
  const tailTurret = new THREE.Group();
  tailTurret.position.set(0, 0.12, -4.68);
  const turretMount = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.28, 10).rotateX(Math.PI / 2), slate);
  const turretBall = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 10), gunmetal);
  turretBall.position.z = -0.14;
  addInkOutline(turretBall, 1.045);
  const turretCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.27, 0.12, 10).rotateX(Math.PI / 2), crimson);
  turretCollar.position.z = -0.02;
  const turretSensor = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.14, 8).rotateX(Math.PI / 2), dark);
  turretSensor.position.set(0, 0.11, -0.34);
  tailTurret.add(turretMount, turretBall, turretCollar, turretSensor);
  for (const s of [-1, 1]) {
    const breech = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.068, 0.38, 8).rotateX(Math.PI / 2), slate);
    breech.position.set(s * 0.125, -0.01, -0.36);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.044, 0.88, 8).rotateX(Math.PI / 2), dark);
    barrel.position.set(s * 0.125, -0.01, -0.92);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.038, 0.14, 8).rotateX(Math.PI / 2), gunmetal);
    tip.position.set(s * 0.125, -0.01, -1.36);
    tailTurret.add(breech, barrel, tip);
  }

  model.add(
    pilot, pilotConsole, pilotHud, hudHoloGlass,
    coPilot, midBulkhead, midScreenL, midScreenR,
    droidGroup,
    rearGunner, rearConsole, rearHud,
    fwdCanopy, rearCanopy, canopyFrameGroup,
    tailTurret,
  );

  // =========================================================================
  // 3. MASSIVE INBOARD CYLINDRICAL ENGINE NACELLES, MAIN WINGS,
  //    4 ARTICULATED SPLIT S-FOILS & HEAVY WINGTIP LASER CANNONS
  // =========================================================================

  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const muzzleFlashes: THREE.Group[] = [];
  const muzzleOffsets: THREE.Vector3[] = [];
  const contrailOffsets: THREE.Vector3[] = [];
  const foilPivots: FoilPivot[] = [];

  // Layered additive plasma plume geometries (pointing cleanly toward -Z)
  const plumeOuterG = new THREE.ConeGeometry(0.64, 3.65, 16, 1, true).translate(0, 1.825, 0).rotateX(-Math.PI / 2);
  const plumeMidG = new THREE.ConeGeometry(0.44, 2.55, 14, 1, true).translate(0, 1.275, 0).rotateX(-Math.PI / 2);
  const plumeCoreG = new THREE.ConeGeometry(0.28, 1.85, 12).translate(0, 0.925, 0).rotateX(-Math.PI / 2);
  const shockRingG = new THREE.TorusGeometry(0.36, 0.045, 6, 14);

  // Positive-winding main trapezoidal wing blade builder (centered around centroid for clean ink outlines)
  const makeMainWingGeo = (side: 1 | -1) => {
    const sh = new THREE.Shape();
    if (side > 0) {
      sh.moveTo(0.0, -1.78);    // root trailing edge
      sh.lineTo(5.42, -1.24);   // tip trailing edge
      sh.lineTo(5.42, 0.42);    // tip leading edge
      sh.lineTo(0.0, 1.18);     // root leading edge
    } else {
      sh.moveTo(0.0, 1.18);
      sh.lineTo(-5.42, 0.42);
      sh.lineTo(-5.42, -1.24);
      sh.lineTo(0.0, -1.78);
    }
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.025,
      bevelSize: 0.03,
      bevelSegments: 1,
    });
    g.translate(-side * 2.71, 0.30, -0.07);
    g.rotateX(Math.PI / 2); // shape +Y -> world +Z forward
    return scaleUVs(g, 0.22);
  };

  // Positive-winding main wing crimson livery stripe builder
  const makeMainStripeGeo = (side: 1 | -1) => {
    const sh = new THREE.Shape();
    if (side > 0) {
      sh.moveTo(2.48, -1.48);
      sh.lineTo(4.02, -1.34);
      sh.lineTo(4.02, 0.56);
      sh.lineTo(2.48, 0.78);
    } else {
      sh.moveTo(-2.48, 0.78);
      sh.lineTo(-4.02, 0.56);
      sh.lineTo(-4.02, -1.34);
      sh.lineTo(-2.48, -1.48);
    }
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.205, bevelEnabled: false });
    g.translate(0, 0, -0.1025);
    g.rotateX(Math.PI / 2);
    return g;
  };

  // Positive-winding split S-foil radiator blade builder (extends outboard from pivot root)
  const makeSFoilBladeGeo = (side: 1 | -1) => {
    const sh = new THREE.Shape();
    if (side > 0) {
      sh.moveTo(0.0, -1.06);
      sh.lineTo(4.05, -0.82);
      sh.lineTo(4.05, 0.22);
      sh.lineTo(0.0, 0.76);
    } else {
      sh.moveTo(0.0, 0.76);
      sh.lineTo(-4.05, 0.22);
      sh.lineTo(-4.05, -0.82);
      sh.lineTo(0.0, -1.06);
    }
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, {
      depth: 0.082,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.018,
      bevelSegments: 1,
    });
    g.translate(-side * 2.025, 0.15, -0.041);
    g.rotateX(Math.PI / 2);
    return scaleUVs(g, 0.24);
  };

  const makeSFoilStripeGeo = (side: 1 | -1) => {
    const sh = new THREE.Shape();
    if (side > 0) {
      sh.moveTo(2.05, -0.90);
      sh.lineTo(3.28, -0.82);
      sh.lineTo(3.28, 0.28);
      sh.lineTo(2.05, 0.45);
    } else {
      sh.moveTo(-2.05, 0.45);
      sh.lineTo(-3.28, 0.28);
      sh.lineTo(-3.28, -0.82);
      sh.lineTo(-2.05, -0.90);
    }
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.118, bevelEnabled: false });
    g.translate(0, 0, -0.059);
    g.rotateX(Math.PI / 2);
    return g;
  };

  const mainWingGeos: Record<1 | -1, THREE.BufferGeometry> = { 1: makeMainWingGeo(1), [-1]: makeMainWingGeo(-1) };
  const mainStripeGeos: Record<1 | -1, THREE.BufferGeometry> = { 1: makeMainStripeGeo(1), [-1]: makeMainStripeGeo(-1) };
  const sFoilGeos: Record<1 | -1, THREE.BufferGeometry> = { 1: makeSFoilBladeGeo(1), [-1]: makeSFoilBladeGeo(-1) };
  const sFoilStripeGeos: Record<1 | -1, THREE.BufferGeometry> = { 1: makeSFoilStripeGeo(1), [-1]: makeSFoilStripeGeo(-1) };

  const statorGlowMat = new THREE.MeshBasicMaterial({ color: 0xffa43c });
  const intakeStatorMat = new THREE.MeshBasicMaterial({ color: 0x5ae2ff });

  for (const side of [-1, 1] as const) {
    // --- A. MASSIVE OVERSIZED CYLINDRICAL INBOARD ENGINE NACELLE ---
    const nacX = side * 1.68;
    const nacY = 0.05;
    const nacGroup = new THREE.Group();
    nacGroup.position.set(nacX, nacY, 0);

    // Armored structural bridge pylon anchoring nacelle cleanly to center fuselage
    const bridgePylon = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.54, 3.65), ivoryPlated);
    bridgePylon.position.set(-side * 0.62, -0.02, -1.25);
    addInkOutline(bridgePylon, 1.025);
    const bridgeTrim = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.14, 1.45), crimson);
    bridgeTrim.position.set(-side * 0.62, 0.22, -0.55);

    // Main oversized cylindrical turbine housing (z = -3.28 .. +0.76)
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.74, 0.78, 4.04, 18).rotateX(Math.PI / 2),
      slatePlated,
    );
    barrel.position.set(0, 0, -1.26);
    addInkOutline(barrel, 1.028);

    // Crimson forward squadron band & slate clamp ribs
    const squadBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.765, 0.77, 0.56, 18).rotateX(Math.PI / 2),
      crimson,
    );
    squadBand.position.set(0, 0, 0.16);

    const midClamp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.79, 0.79, 0.24, 18).rotateX(Math.PI / 2),
      gunmetal,
    );
    midClamp.position.set(0, 0, -1.65);

    // Chamfered forward intake cowl (crimson outer lip + slate inner shroud)
    const cowlOuter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.68, 0.76, 0.62, 18).rotateX(Math.PI / 2),
      crimson,
    );
    cowlOuter.position.set(0, 0, 1.07);
    addInkOutline(cowlOuter, 1.032);

    const cowlLip = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.055, 8, 18), slate);
    cowlLip.position.set(0, 0, 1.38);

    // Deep dark intake cavity + glowing cyan inner stator ring + radial turbine blades + spinner cone
    const intakeVoid = new THREE.Mesh(
      new THREE.CircleGeometry(0.62, 16),
      new THREE.MeshBasicMaterial({ color: 0x0b0e14 }),
    );
    intakeVoid.position.set(0, 0, 1.24);

    const intakeStator = new THREE.Mesh(new THREE.TorusGeometry(0.57, 0.028, 6, 18), intakeStatorMat);
    intakeStator.position.set(0, 0, 1.30);

    const spinnerCone = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.42, 12).rotateX(Math.PI / 2), chrome);
    spinnerCone.position.set(0, 0, 1.32);

    for (let b = 0; b < 8; b++) {
      const ang = (b * Math.PI) / 4;
      const fanBlade = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.08, 0.03), slate);
      fanBlade.position.set(Math.cos(ang) * 0.28, Math.sin(ang) * 0.28, 1.27);
      fanBlade.rotation.z = ang;
      fanBlade.rotation.y = 0.35;
      nacGroup.add(fanBlade);
    }

    // Dorsal and ventral cooling louver housings along nacelle
    for (const v of [1, -1]) {
      const louverPod = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 2.35), gunmetal);
      louverPod.position.set(0, v * 0.76, -1.25);
      addInkOutline(louverPod, 1.035);
      nacGroup.add(louverPod);
      for (let i = 0; i < 6; i++) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.05, 0.14), dark);
        slat.position.set(0, v * 0.85, -0.35 - i * 0.34);
        nacGroup.add(slat);
      }
    }

    // Aft tapered exhaust nozzle housing + 8 articulated exhaust petals
    const exhaustBell = new THREE.Mesh(
      new THREE.CylinderGeometry(0.76, 0.66, 0.56, 16).rotateX(Math.PI / 2),
      gunmetal,
    );
    exhaustBell.position.set(0, 0, -3.54);
    addInkOutline(exhaustBell, 1.035);

    const petalCount = 8;
    for (let p = 0; p < petalCount; p++) {
      const ang = (p / petalCount) * Math.PI * 2;
      const petalHolder = new THREE.Group();
      petalHolder.position.set(0, 0, -3.72);
      petalHolder.rotation.z = ang;
      const petal = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.075, 0.44), dark);
      petal.position.set(0, 0.62, -0.14);
      petal.rotation.x = 0.18; // slight inward nozzle taper
      petalHolder.add(petal);
      nacGroup.add(petalHolder);
    }

    // Mechanical inner stator ring + emissive amber thrust halo (ignites with plume)
    const exhaustStatorRing = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.045, 8, 18), gunmetal);
    exhaustStatorRing.position.set(0, 0, -3.86);

    // Primary cyan-amber engine core disc (controlled by ship.ts engines[])
    const glow = new THREE.Mesh(
      new THREE.CircleGeometry(0.54, 16),
      new THREE.MeshBasicMaterial({ color: 0x62e2ff }),
    );
    glow.position.set(0, 0, -3.90);
    glow.rotation.y = Math.PI;

    // Layered additive plasma exhaust plume (amber stator halo + hot core + 3 layered cones + shock rings)
    const plume = new THREE.Group();
    plume.position.set(0, 0, -3.88);
    const activeStatorHalo = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.038, 6, 18), statorGlowMat);
    activeStatorHalo.position.z = -0.01;
    const hotCore = new THREE.Mesh(
      new THREE.CircleGeometry(0.28, 14),
      new THREE.MeshBasicMaterial({ color: 0xffebb0, side: THREE.DoubleSide }),
    );
    hotCore.position.z = -0.03;
    const shockA = new THREE.Mesh(shockRingG, plumeMidMat);
    shockA.position.z = -0.62;
    const shockB = new THREE.Mesh(shockRingG, plumeOuterMat);
    shockB.position.z = -1.38;
    shockB.scale.setScalar(0.72);
    plume.add(
      activeStatorHalo,
      hotCore,
      new THREE.Mesh(plumeOuterG, plumeOuterMat),
      new THREE.Mesh(plumeMidG, plumeMidMat),
      new THREE.Mesh(plumeCoreG, plumeCoreMat),
      shockA,
      shockB,
    );
    plume.visible = false;

    nacGroup.add(
      bridgePylon, bridgeTrim, barrel, squadBand, midClamp,
      cowlOuter, cowlLip, intakeVoid, intakeStator, spinnerCone,
      exhaustBell, exhaustStatorRing, glow, plume,
    );
    model.add(nacGroup);
    engines.push(glow);
    plumes.push(plume);

    // --- B. BROAD SWEPT TRAPEZOIDAL MAIN WING + ROUNDELS + SLATS ---
    const wingRootX = side * 2.34;
    const wingZ = -0.78;
    const wingGroup = new THREE.Group();
    wingGroup.position.set(wingRootX, 0.02, wingZ);

    const mainWing = new THREE.Mesh(mainWingGeos[side], ivoryPlated);
    mainWing.position.set(side * 2.71, 0, -0.30);
    addInkOutline(mainWing, 1.02);

    const wingStripe = new THREE.Mesh(mainStripeGeos[side], crimson);

    // Republic Open Circle Fleet roundel insignia on dorsal wing surface
    const roundelGroup = new THREE.Group();
    roundelGroup.position.set(side * 3.25, 0.112, -0.36);
    roundelGroup.rotation.x = -Math.PI / 2;
    const rOuter = new THREE.Mesh(new THREE.CircleGeometry(0.46, 16), crimsonDark);
    const rRing = new THREE.Mesh(new THREE.RingGeometry(0.24, 0.38, 16), ivory);
    rRing.position.z = 0.004;
    const rHub = new THREE.Mesh(new THREE.CircleGeometry(0.15, 12), crimson);
    rHub.position.z = 0.008;
    roundelGroup.add(rOuter, rRing, rHub);

    // Dark gunmetal leading-edge slat + slate trailing-edge flap trim
    const leadSlat = new THREE.Mesh(new THREE.BoxGeometry(5.32, 0.12, 0.16), gunmetal);
    leadSlat.position.set(side * 2.70, 0.0, 0.80);
    leadSlat.rotation.y = side * 0.14;

    const trailTab = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.13, 0.24), slate);
    trailTab.position.set(side * 1.65, 0.0, -1.52);
    trailTab.rotation.y = side * -0.10;

    // Wingtip armored weapon mount housing
    const tipHousing = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.30, 1.98), ivoryPlated);
    tipHousing.position.set(side * 5.44, 0.0, -0.38);
    addInkOutline(tipHousing, 1.03);
    const tipAccent = new THREE.Mesh(new THREE.BoxGeometry(0.41, 0.14, 0.64), crimson);
    tipAccent.position.set(side * 5.44, 0.04, -0.78);

    wingGroup.add(mainWing, wingStripe, roundelGroup, leadSlat, trailTab, tipHousing, tipAccent);
    model.add(wingGroup);

    // --- C. MASSIVE WINGTIP MEDIUM LASER CANNON (RIBBED JACKET + FORKED MUZZLE) ---
    const canX = side * 7.82;
    const canY = 0.02;
    const cannonGroup = new THREE.Group();
    cannonGroup.position.set(canX, canY, 0);

    // Breech cylinder & power cell
    const breech = new THREE.Mesh(
      new THREE.CylinderGeometry(0.17, 0.20, 2.35, 10).rotateX(Math.PI / 2),
      gunmetal,
    );
    breech.position.set(0, 0, 0.10);
    addInkOutline(breech, 1.04);

    const breechBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.205, 0.205, 0.30, 10).rotateX(Math.PI / 2),
      crimson,
    );
    breechBand.position.set(0, 0, -0.45);

    const powerCell = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.26, 0.96), slate);
    powerCell.position.set(-side * 0.16, -0.06, -0.25);

    // Forward heavy barrel shaft
    const barrelMain = new THREE.Mesh(
      new THREE.CylinderGeometry(0.088, 0.125, 2.85, 10).rotateX(Math.PI / 2),
      dark,
    );
    barrelMain.position.set(0, 0, 2.62);
    addInkOutline(barrelMain, 1.055);

    // Ribbed cooling jacket (6 crisp cooling rings along mid-barrel)
    for (let r = 0; r < 6; r++) {
      const fin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.148, 0.148, 0.085, 10).rotateX(Math.PI / 2),
        slate,
      );
      fin.position.set(0, 0, 1.48 + r * 0.24);
      cannonGroup.add(fin);
    }

    // Upper & lower perforated-style barrel shroud rails
    for (const v of [1, -1]) {
      const shroudRail = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.045, 2.20), gunmetal);
      shroudRail.position.set(0, v * 0.145, 2.55);
      cannonGroup.add(shroudRail);
    }

    // Emitter needle + iconic forked muzzle flash suppressor prongs
    const muzzleNeedle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.042, 0.068, 0.56, 8).rotateX(Math.PI / 2),
      chrome,
    );
    muzzleNeedle.position.set(0, 0, 4.28);

    const muzzleCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.115, 0.115, 0.18, 8).rotateX(Math.PI / 2),
      dark,
    );
    muzzleCollar.position.set(0, 0, 3.98);

    const forkYoke = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.32, 0.08), dark);
    forkYoke.position.set(0, 0, 4.02);
    for (const v of [1, -1]) {
      const prong = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.048, 0.62), dark);
      prong.position.set(0, v * 0.14, 4.30);
      cannonGroup.add(prong);
    }

    cannonGroup.add(breech, breechBand, powerCell, barrelMain, muzzleNeedle, muzzleCollar, forkYoke);
    model.add(cannonGroup);

    // Crimson laser muzzle flash (layered sphere + forward flare cone)
    const flash = new THREE.Group();
    flash.position.set(canX, canY, 4.66);
    flash.add(
      new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), flashMat),
      new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), flashCoreMat),
      new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.92, 6).translate(0, 0.46, 0).rotateX(Math.PI / 2), flashMat),
    );
    flash.visible = false;
    model.add(flash);

    muzzleFlashes.push(flash);
    muzzleOffsets.push(new THREE.Vector3(canX, canY, 4.70));
    contrailOffsets.push(new THREE.Vector3(side * 7.85, canY, -1.80));

    // --- D. 4 ARTICULATED SPLIT S-FOIL RADIATOR WINGS (foilPivots) ---
    for (const vert of [1, -1] as const) {
      const piv = new THREE.Group();
      piv.position.set(side * 2.38, vert * 0.16, -1.06);

      // Heavy metallic hinge knuckles & actuator brackets at the pivot axis
      const hingeFwd = new THREE.Mesh(
        new THREE.CylinderGeometry(0.088, 0.088, 0.36, 8).rotateX(Math.PI / 2),
        gunmetal,
      );
      hingeFwd.position.set(side * 0.06, 0, 0.32);
      const hingeAft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.088, 0.088, 0.36, 8).rotateX(Math.PI / 2),
        gunmetal,
      );
      hingeAft.position.set(side * 0.06, 0, -0.58);
      const hingePin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.045, 1.25, 8).rotateX(Math.PI / 2),
        chrome,
      );
      hingePin.position.set(side * 0.06, 0, -0.13);
      const actuatorBracket = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.11, 0.24), crimson);
      actuatorBracket.position.set(side * 0.24, vert * 0.04, -0.14);

      // Swept trapezoidal S-foil radiator wing blade
      const blade = new THREE.Mesh(sFoilGeos[side], ivoryPlated);
      blade.position.set(side * 2.025, 0, -0.15);
      addInkOutline(blade, 1.028);

      const fStripe = new THREE.Mesh(sFoilStripeGeos[side], crimson);

      // Dark outer tip vane on each S-foil
      const tipVane = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.085, 1.06), gunmetal);
      tipVane.position.set(side * 4.06, 0, -0.30);

      // Recessed glowing heat-sink radiator grid on the INNER face (faces toward main wing!)
      // Upper S-foil (vert = +1) inner face is -Y; Lower S-foil (vert = -1) inner face is +Y
      const radBezel = new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.025, 0.86), dark);
      radBezel.position.set(side * 1.98, -vert * 0.056, -0.22);
      radBezel.rotation.y = side * 0.04;

      const radPanel = new THREE.Mesh(new THREE.PlaneGeometry(2.68, 0.74), radiatorMat);
      radPanel.position.set(0, -vert * 0.014, 0);
      radPanel.rotation.x = vert > 0 ? Math.PI / 2 : -Math.PI / 2;
      radBezel.add(radPanel);

      // Foil-local muzzle placeholder & outer trailing contrail anchor
      const tipObj = new THREE.Object3D();
      tipObj.position.set(side * 5.44, 0, 5.76);
      const cObj = new THREE.Object3D();
      cObj.position.set(side * 4.08, 0, -0.82);

      piv.add(
        hingeFwd, hingeAft, hingePin, actuatorBracket,
        blade, fStripe, tipVane, radBezel,
        tipObj, cObj,
      );

      const closedAngle = 0;
      const openAngle = side * vert * 0.34;
      piv.rotation.z = openAngle;
      model.add(piv);

      foilPivots.push({
        group: piv,
        closedAngle,
        openAngle,
        muzzleObj: tipObj,
        contrailObj: cObj,
      });
    }
  }

  // =========================================================================
  // 4. DETAILED RETRACTABLE TRICYCLE LANDING GEAR ('gear', bottom y = -1.55)
  // =========================================================================

  const gearGroup = new THREE.Group();
  gearGroup.name = 'gear';

  // --- Front Nose Gear (x = 0, z = +3.95, pad bottom cleanly at y = -1.55) ---
  const fUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.11, 0.66, 10), slate);
  fUpper.position.set(0, -0.78, 3.88);
  fUpper.rotation.x = -0.12;
  const fPiston = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.48, 10), chrome);
  fPiston.position.set(0, -1.24, 3.94);
  fPiston.rotation.x = -0.12;
  const fBrace = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.78, 8), dark);
  fBrace.position.set(0, -0.86, 3.55);
  fBrace.rotation.x = -0.72;
  const fYoke = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.12, 0.24), gunmetal);
  fYoke.position.set(0, -1.41, 3.97);
  // Wide armored front skid pad: height 0.11 centered at -1.495 => bottom = -1.550
  const fPad = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.08, 0.74), slate);
  fPad.position.set(0, -1.48, 3.98);
  addInkOutline(fPad, 1.035);
  const fSole = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.03, 0.70), dark);
  fSole.position.set(0, -1.535, 3.98); // bottom at -1.550
  gearGroup.add(fUpper, fPiston, fBrace, fYoke, fPad, fSole);

  // Hinged nose gear bay doors
  for (const s of [-1, 1]) {
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.34, 0.92), ivory);
    door.position.set(s * 0.28, -0.66, 3.80);
    door.rotation.z = s * 0.18;
    gearGroup.add(door);
  }

  // --- Twin Main Aft Gear beneath engine nacelles (x = +/-1.76, z = -1.65, bottom y = -1.55) ---
  for (const s of [-1, 1]) {
    const mUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.125, 0.56, 10), slate);
    mUpper.position.set(s * 1.72, -0.84, -1.65);
    mUpper.rotation.z = s * 0.16;
    const mPiston = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.44, 10), chrome);
    mPiston.position.set(s * 1.80, -1.24, -1.65);
    mPiston.rotation.z = s * 0.16;
    const mBrace = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.78, 8), dark);
    mBrace.position.set(s * 1.46, -0.96, -1.65);
    mBrace.rotation.z = s * 0.62;
    const mAnkle = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.13, 0.32), gunmetal);
    mAnkle.position.set(s * 1.84, -1.40, -1.65);
    // Wide armored main landing skid: upper slab + sole resting cleanly at y = -1.550
    const mPad = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.96), slate);
    mPad.position.set(s * 1.86, -1.475, -1.65);
    addInkOutline(mPad, 1.032);
    const mSole = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.03, 0.92), dark);
    mSole.position.set(s * 1.86, -1.535, -1.65); // bottom at -1.550
    const mDoor = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.36, 0.96), slate);
    mDoor.position.set(s * 2.12, -0.78, -1.65);
    mDoor.rotation.z = s * -0.15;
    gearGroup.add(mUpper, mPiston, mBrace, mAnkle, mPad, mSole, mDoor);
  }

  model.add(gearGroup);

  // Enable shadow casting for all opaque non-outline meshes
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(m.material as THREE.Material).transparent && (m.material as THREE.Material).side !== THREE.BackSide) {
      m.castShadow = true;
    }
  });

  return {
    model,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets,
    contrailOffsets,
    foilPivots,
    gearHeight: 1.55,
    baseGlowHex: 0x62e2ff,
    boostGlowHex: 0xffe49e,
    plumeOuterHex: 0x3ec4ff,
    plumeCoreHex: 0xf4fcff,
  };
}
