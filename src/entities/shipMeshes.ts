import * as THREE from 'three';
import { addInkOutline, toonMat } from '../core/toon';
import { applyPbrSurface } from '../world/pbrMaterials';

export interface FoilPivot {
  group: THREE.Group;
  openAngle: number;
  closedAngle: number;
  axis?: 'x' | 'y' | 'z';
  muzzleObj?: THREE.Object3D;
  contrailObj: THREE.Object3D;
  muzzleLocal?: THREE.Vector3;
  muzzleIdx?: number;
}

export interface BuiltShipMesh {
  model: THREE.Group;
  engines: THREE.Mesh[];
  plumes: THREE.Group[];
  plumeOuterMat: THREE.MeshBasicMaterial;
  plumeCoreMat: THREE.MeshBasicMaterial;
  muzzleFlashes: THREE.Group[];
  muzzleOffsets: THREE.Vector3[];
  contrailOffsets: THREE.Vector3[];
  gearHeight: number;
  baseGlowHex: number;
  boostGlowHex: number;
  plumeOuterHex: number;
  plumeCoreHex: number;
  foilPivots?: FoilPivot[];
  astromechDome?: THREE.Object3D;
}

// ---------------------------------------------------------------------------
// Cached Procedural Panel-Line, Solar-Array & Livery CanvasTextures
// Generated lazily once at module scope to keep mobile GPU & memory cost lean.
// ---------------------------------------------------------------------------

interface ShipTextureCache {
  rebelHull: THREE.CanvasTexture | null;
  imperialHull: THREE.CanvasTexture | null;
  tieSolar: THREE.CanvasTexture | null;
  liveryStripe: THREE.CanvasTexture | null;
}

let TEX_CACHE: ShipTextureCache | null = null;

function createCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  return [canvas, ctx];
}

function finalizeTexture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Rebel ivory/off-white armor plating with crisp Clone Wars ink seams, rivets & subtle engine scorch. */
function makeRebelHullTexture(): THREE.CanvasTexture | null {
  const pair = createCanvas(512);
  if (!pair) return null;
  const [canvas, ctx] = pair;

  // Base bright neutral ivory so material tint preserves warm/cool Rebel hull color cleanly
  ctx.fillStyle = '#f6f2e9';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle tonal armor plate blocks
  const plates: [number, number, number, number, string][] = [
    [0, 0, 170, 128, '#efeae0'],
    [170, 0, 172, 128, '#faf7f0'],
    [342, 0, 170, 128, '#e8e2d5'],
    [0, 128, 128, 128, '#f8f4ec'],
    [128, 128, 256, 128, '#ede7db'],
    [384, 128, 128, 128, '#f4efe4'],
    [0, 256, 210, 128, '#e6e0d2'],
    [210, 256, 152, 128, '#f7f3eb'],
    [362, 256, 150, 128, '#efe9dd'],
    [0, 384, 150, 128, '#f3eee3'],
    [150, 384, 212, 128, '#e8e2d6'],
    [362, 384, 150, 128, '#f9f6ef'],
  ];
  for (const [x, y, w, h, col] of plates) {
    ctx.fillStyle = col;
    ctx.fillRect(x, y, w, h);
  }

  // Subtle longitudinal engine soot & atmospheric scorch streaks
  const streaks: [number, number, number, number, number][] = [
    [42, 10, 18, 220, 0.065],
    [194, 128, 26, 250, 0.075],
    [308, 0, 14, 190, 0.055],
    [430, 210, 24, 240, 0.07],
    [118, 290, 20, 195, 0.05],
  ];
  for (const [x, y, w, h, alpha] of streaks) {
    const grad = ctx.createLinearGradient(x, y, x, y + h);
    grad.addColorStop(0, `rgba(42, 46, 54, ${alpha})`);
    grad.addColorStop(0.65, `rgba(58, 60, 66, ${alpha * 0.45})`);
    grad.addColorStop(1, 'rgba(58, 60, 66, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
  }

  // Maintenance louver vents & recessed inspection hatches
  ctx.fillStyle = 'rgba(42, 48, 58, 0.28)';
  for (const [hx, hy, hw, hh] of [
    [28, 34, 48, 28],
    [232, 162, 62, 30],
    [402, 288, 54, 34],
    [186, 416, 46, 28],
  ]) {
    ctx.strokeStyle = 'rgba(34, 40, 50, 0.58)';
    ctx.lineWidth = 2;
    ctx.strokeRect(hx, hy, hw, hh);
    for (let ly = hy + 6; ly < hy + hh - 4; ly += 6) {
      ctx.fillRect(hx + 6, ly, hw - 12, 2.5);
    }
  }

  // Crisp graphic panel seam lines with subtle bevel highlight
  const hLines = [0, 128, 256, 384];
  const vSegments: [number, number, number][] = [
    [170, 0, 128],
    [342, 0, 128],
    [128, 128, 256],
    [384, 128, 256],
    [210, 256, 384],
    [362, 256, 384],
    [150, 384, 512],
    [362, 384, 512],
  ];

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.48)';
  ctx.lineWidth = 2;
  for (const y of hLines) {
    ctx.beginPath();
    ctx.moveTo(0, y + 3);
    ctx.lineTo(512, y + 3);
    ctx.stroke();
  }
  for (const [x, y0, y1] of vSegments) {
    ctx.beginPath();
    ctx.moveTo(x + 3, y0);
    ctx.lineTo(x + 3, y1);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(34, 40, 48, 0.52)';
  ctx.lineWidth = 2.5;
  for (const y of hLines) {
    ctx.beginPath();
    ctx.moveTo(0, y + 1);
    ctx.lineTo(512, y + 1);
    ctx.stroke();
  }
  for (const [x, y0, y1] of vSegments) {
    ctx.beginPath();
    ctx.moveTo(x + 1, y0);
    ctx.lineTo(x + 1, y1);
    ctx.stroke();
  }

  // Rivet / fastener dots near panel corners
  ctx.fillStyle = 'rgba(40, 46, 56, 0.42)';
  for (const [x, y, w, h] of plates) {
    const pts: [number, number][] = [
      [x + 10, y + 10],
      [x + w - 10, y + 10],
      [x + 10, y + h - 10],
      [x + w - 10, y + h - 10],
      [x + w * 0.5, y + 10],
      [x + w * 0.5, y + h - 10],
    ];
    for (const [rx, ry] of pts) {
      ctx.beginPath();
      ctx.arc(rx, ry, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return finalizeTexture(canvas, 1, 1);
}

/** Imperial TIE cool blue-grey armored hull plating with crisp weld seams & hexagonal access panels. */
function makeImperialHullTexture(): THREE.CanvasTexture | null {
  const pair = createCanvas(512);
  if (!pair) return null;
  const [canvas, ctx] = pair;

  // Bright cool neutral base so tinting with Imperial blue-grey keeps full luminance
  ctx.fillStyle = '#e4ebf2';
  ctx.fillRect(0, 0, 512, 512);

  const tiles: [number, number, number, number, string][] = [
    [0, 0, 256, 128, '#dce5ef'],
    [256, 0, 256, 128, '#ebf0f6'],
    [0, 128, 170, 128, '#e8eef5'],
    [170, 128, 172, 128, '#d4dee8'],
    [342, 128, 170, 128, '#e2eaf2'],
    [0, 256, 256, 128, '#d7e0ea'],
    [256, 256, 256, 128, '#e6edf4'],
    [0, 384, 192, 128, '#e9eff6'],
    [192, 384, 320, 128, '#d8e1eb'],
  ];
  for (const [x, y, w, h, col] of tiles) {
    ctx.fillStyle = col;
    ctx.fillRect(x, y, w, h);
  }

  // Subtle dark weld seams + beveled edge highlight
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
  ctx.lineWidth = 2;
  for (const [x, y, w, h] of tiles) {
    ctx.strokeRect(x + 2, y + 2, w - 4, h - 4);
  }

  ctx.strokeStyle = 'rgba(24, 32, 44, 0.56)';
  ctx.lineWidth = 2.6;
  for (const [x, y, w, h] of tiles) {
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  }

  // Hexagonal Imperial inspection ports & bolt collars
  const drawHex = (cx: number, cy: number, r: number) => {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + Math.PI / 6;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  };
  for (const [cx, cy, r] of [
    [96, 64, 24],
    [384, 64, 20],
    [256, 192, 26],
    [128, 320, 22],
    [360, 448, 24],
  ]) {
    ctx.fillStyle = 'rgba(30, 40, 54, 0.14)';
    drawHex(cx, cy, r);
    ctx.fill();
    ctx.strokeStyle = 'rgba(24, 32, 44, 0.62)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.36, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Micro-vent cooling slots
  ctx.fillStyle = 'rgba(22, 30, 42, 0.45)';
  for (const [vx, vy] of [
    [28, 162],
    [396, 162],
    [298, 290],
    [42, 418],
  ]) {
    for (let i = 0; i < 5; i++) {
      ctx.fillRect(vx + i * 11, vy, 6, 26);
    }
  }

  return finalizeTexture(canvas, 1, 1);
}

/**
 * Imperial TIE Photovoltaic Solar Array Wing Texture:
 * Deep dark-indigo/black cell matrix with crisp metallic structural struts,
 * geometric collector grid, and bright specular bus-bar framing.
 */
function makeTieSolarTexture(): THREE.CanvasTexture | null {
  const pair = createCanvas(512);
  if (!pair) return null;
  const [canvas, ctx] = pair;

  // Deep photovoltaic indigo-black base
  ctx.fillStyle = '#0d1320';
  ctx.fillRect(0, 0, 512, 512);

  // Cell-by-cell subtle indigo/obsidian sheen variation in an 8x8 matrix
  const cols = 8;
  const rows = 8;
  const cw = 512 / cols;
  const ch = 512 / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const shade = ((r * 7 + c * 13) % 5) * 3;
      const g = ctx.createLinearGradient(c * cw, r * ch, (c + 1) * cw, (r + 1) * ch);
      g.addColorStop(0, `rgb(${16 + shade}, ${24 + shade}, ${40 + shade * 2})`);
      g.addColorStop(0.5, `rgb(${11 + shade}, ${16 + shade}, ${28 + shade})`);
      g.addColorStop(1, `rgb(${20 + shade}, ${30 + shade}, ${48 + shade * 2})`);
      ctx.fillStyle = g;
      ctx.fillRect(c * cw + 2, r * ch + 2, cw - 4, ch - 4);

      // Fine internal photovoltaic micro-striations
      ctx.strokeStyle = 'rgba(84, 114, 156, 0.22)';
      ctx.lineWidth = 1;
      for (let s = 1; s < 4; s++) {
        const sx = c * cw + (cw * s) / 4;
        ctx.beginPath();
        ctx.moveTo(sx, r * ch + 3);
        ctx.lineTo(sx, (r + 1) * ch - 3);
        ctx.stroke();
      }
    }
  }

  // Secondary metallic collector grid wires
  ctx.strokeStyle = '#4e6078';
  ctx.lineWidth = 2.4;
  for (let i = 0; i <= cols; i++) {
    ctx.beginPath();
    ctx.moveTo(i * cw, 0);
    ctx.lineTo(i * cw, 512);
    ctx.stroke();
  }
  for (let j = 0; j <= rows; j++) {
    ctx.beginPath();
    ctx.moveTo(0, j * ch);
    ctx.lineTo(512, j * ch);
    ctx.stroke();
  }

  // Heavy primary structural titanium struts (every 2 cells) with bright specular edge
  for (let i = 0; i <= cols; i += 2) {
    const x = i * cw;
    ctx.fillStyle = '#070a10';
    ctx.fillRect(x - 5, 0, 10, 512);
    ctx.fillStyle = '#7c8fa6';
    ctx.fillRect(x - 3, 0, 6, 512);
    ctx.fillStyle = '#b4c6dc';
    ctx.fillRect(x - 1, 0, 2, 512);
  }
  for (let j = 0; j <= rows; j += 2) {
    const y = j * ch;
    ctx.fillStyle = '#070a10';
    ctx.fillRect(0, y - 5, 512, 10);
    ctx.fillStyle = '#7c8fa6';
    ctx.fillRect(0, y - 3, 512, 6);
    ctx.fillStyle = '#b4c6dc';
    ctx.fillRect(0, y - 1, 512, 2);
  }

  // Junction fastener nodes at primary intersections
  for (let i = 0; i <= cols; i += 2) {
    for (let j = 0; j <= rows; j += 2) {
      ctx.fillStyle = '#9db0c6';
      ctx.fillRect(i * cw - 5, j * ch - 5, 10, 10);
      ctx.fillStyle = '#18202c';
      ctx.fillRect(i * cw - 2, j * ch - 2, 4, 4);
    }
  }

  return finalizeTexture(canvas, 1, 1);
}

/** Weathered squadron livery paint texture (white base so crimson/gold tint shows panel seams & edge wear). */
function makeLiveryStripeTexture(): THREE.CanvasTexture | null {
  const pair = createCanvas(256);
  if (!pair) return null;
  const [canvas, ctx] = pair;

  ctx.fillStyle = '#f8f8f8';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle painted surface variation & brushed directional streaks
  ctx.fillStyle = 'rgba(210, 210, 215, 0.25)';
  ctx.fillRect(0, 0, 256, 86);
  ctx.fillRect(0, 172, 256, 84);

  // Crisp graphic trim pinstripes along edges
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.fillRect(10, 0, 4, 256);
  ctx.fillRect(242, 0, 4, 256);

  // Panel seam breaks cutting across the painted livery
  ctx.strokeStyle = 'rgba(28, 30, 36, 0.55)';
  ctx.lineWidth = 2.5;
  for (const y of [64, 128, 192]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }

  // Subtle metallic paint chipping along seams
  ctx.fillStyle = 'rgba(235, 232, 224, 0.55)';
  const chips: [number, number, number, number][] = [
    [24, 62, 18, 4],
    [136, 61, 24, 5],
    [68, 126, 20, 4],
    [192, 126, 16, 4],
    [44, 190, 22, 5],
    [164, 191, 18, 4],
  ];
  for (const [cx, cy, cw, ch] of chips) {
    ctx.fillRect(cx, cy, cw, ch);
  }

  return finalizeTexture(canvas, 1, 1);
}

function getShipTextures(): ShipTextureCache {
  if (!TEX_CACHE) {
    TEX_CACHE = {
      rebelHull: makeRebelHullTexture(),
      imperialHull: makeImperialHullTexture(),
      tieSolar: makeTieSolarTexture(),
      liveryStripe: makeLiveryStripeTexture(),
    };
  }
  return TEX_CACHE;
}

function texturedToonMat(
  color: THREE.ColorRepresentation,
  map: THREE.CanvasTexture | null,
  opts: { emissive?: THREE.ColorRepresentation; emissiveIntensity?: number; side?: THREE.Side; transparent?: boolean; opacity?: number } = {},
): THREE.MeshStandardMaterial {
  const m = toonMat(color, opts);
  if (map) m.map = map;
  return m;
}

/** Rescale UVs on ExtrudeGeometry (which defaults to world-meter UVs) so procedural textures tile at physical scale. */
function rescaleUVs<T extends THREE.BufferGeometry>(geo: T, scaleU: number, scaleV = scaleU): T {
  const uv = geo.attributes.uv;
  if (uv) {
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * scaleU, uv.getY(i) * scaleV);
    }
    uv.needsUpdate = true;
  }
  return geo;
}

function makePlume(
  outerG: THREE.BufferGeometry,
  coreG: THREE.BufferGeometry,
  outerMat: THREE.Material,
  coreMat: THREE.Material,
) {
  const g = new THREE.Group();
  const outer = new THREE.Mesh(outerG, outerMat);
  const mid = new THREE.Mesh(outerG, outerMat);
  mid.scale.set(0.72, 0.72, 0.82);
  const core = new THREE.Mesh(coreG, coreMat);
  g.add(outer, mid, core);
  g.visible = false;
  return g;
}

function makeMuzzleFlash(colorHex: number) {
  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.94,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const g = new THREE.Group();
  g.add(
    new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), mat),
    new THREE.Mesh(new THREE.ConeGeometry(0.10, 0.56, 6).translate(0, 0.28, 0).rotateX(Math.PI / 2), mat),
  );
  g.visible = false;
  return g;
}

/** Reusable Rebel flight pilot figure (orange flight suit, white chest rig, white helmet with squadron crest & visor). */
function buildRebelPilot(
  suitMat: THREE.Material,
  helmetMat: THREE.Material,
  stripeMat: THREE.Material,
  visorMat: THREE.Material,
  chestMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.28, 0.28), suitMat);
  const chestBox = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.14, 0.08), chestMat);
  chestBox.position.set(0, 0.02, 0.16);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.175, 10, 8), helmetMat);
  head.position.set(0, 0.23, 0.02);
  const crest = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.07, 0.26), stripeMat);
  crest.position.set(0, 0.375, 0.01);
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.158, 10, 8).scale(0.95, 0.65, 0.88), visorMat);
  visor.position.set(0, 0.23, 0.085);
  g.add(torso, chestBox, head, crest, visor);
  return g;
}

/**
 * Reusable Imperial TIE beveled 8-strut octagonal front viewport:
 * Recessed dark interior cavity, visible glossy black TIE pilot helmet, glowing green Imperial targeting HUD,
 * translucent cockpit glass disc, beveled octagonal outer ring, inner hub ring & 8 radial struts.
 */
function buildTieOctagonalViewport(
  radius: number,
  frameMat: THREE.Material,
  darkMat: THREE.Material,
  hudMat: THREE.Material,
  glassMat: THREE.Material,
  visorMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();

  // Recessed interior dark cavity behind the viewport glass
  const recess = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.96, 8), darkMat);
  recess.position.z = -0.058;
  recess.rotation.z = Math.PI / 8;

  // Glossy black Imperial TIE pilot helmet silhouette + flight harness visible behind tinted glass
  const pilotHelmet = new THREE.Mesh(
    new THREE.SphereGeometry(radius * 0.26, 10, 8).scale(1, 1, 0.28),
    visorMat,
  );
  pilotHelmet.position.set(0, radius * 0.10, -0.014);
  const pilotShoulders = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.56, radius * 0.24, 0.045), darkMat);
  pilotShoulders.position.set(0, -radius * 0.22, -0.032);

  // Glowing green Imperial targeting HUD display in lower cockpit
  const hudBar = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.56, radius * 0.15, 0.02), hudMat);
  hudBar.position.set(0, -radius * 0.30, 0.018);
  const hudReticle = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.13, 0.012, 6, 8), hudMat);
  hudReticle.position.set(0, -radius * 0.02, 0.026);

  // Translucent dark-tinted viewport glass disc
  const vpGlass = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.96, 8), glassMat);
  vpGlass.position.z = 0.042;
  vpGlass.rotation.z = Math.PI / 8;
  vpGlass.renderOrder = 2;

  // Heavy beveled outer octagonal viewport collar + center hub ring
  const vpOuter = new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.145, 8, 8), frameMat);
  vpOuter.position.z = 0.012;
  vpOuter.rotation.z = Math.PI / 8;

  const vpInner = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.32, radius * 0.052, 6, 8), frameMat);
  vpInner.position.z = 0.064;
  vpInner.rotation.z = Math.PI / 8;

  g.add(recess, pilotHelmet, pilotShoulders, hudBar, hudReticle, vpGlass, vpOuter, vpInner);

  // 8 radial struts (4 full-diameter bars at 45 deg increments)
  const spokeGeo = new THREE.BoxGeometry(radius * 1.92, radius * 0.072, 0.036);
  for (let i = 0; i < 4; i++) {
    const spoke = new THREE.Mesh(spokeGeo, frameMat);
    spoke.position.z = 0.056;
    spoke.rotation.z = (i * Math.PI) / 4;
    g.add(spoke);
  }

  return g;
}

/** Enable shadows cleanly on opaque front-facing meshes while excluding ink outlines & transparent FX. */
function enableShipShadows(model: THREE.Group) {
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(m.material as THREE.Material).transparent && (m.material as THREE.Material).side !== THREE.BackSide) {
      m.castShadow = true;
    }
  });
}

// ===========================================================================
// 1. RZ-1 A-WING INTERCEPTOR
// ===========================================================================

/**
 * 2003 Clone Wars cel-shaded RZ-1 A-Wing Interceptor mesh (+Z forward, +Y up).
 * Sleek beveled arrowhead wedge hull with Rebel panel plating, forward twin sensor-bay notches,
 * crimson squadron stripes, recessed cockpit + glowing cyan-green HUD + Rebel pilot, dorsal spine intake,
 * articulated side laser cannons with cooling jackets, canted twin tail stabilizers with dorsal rudders,
 * and deep dual cylindrical vectoring thruster bells with glowing inner turbine rings.
 */
export function buildAWingMesh(): BuiltShipMesh {
  const tex = getShipTextures();
  const model = new THREE.Group();

  const cream = texturedToonMat(0xf0eadf, tex.rebelHull);
  const crimson = texturedToonMat(0xc92a2a, tex.liveryStripe);
  const slate = texturedToonMat(0x636e7c, tex.rebelHull);
  const dark = toonMat(0x1f252e);
  const gunmetal = toonMat(0x3a4350);
  const rebelOrange = toonMat(0xdf5a24);
  const helmetM = toonMat(0xf5f7fa);
  const visorM = new THREE.MeshStandardMaterial({ color: 0x091018, roughness: 0.08, metalness: 0.9 });
  const hudM = toonMat(0x0c2e32, { emissive: 0x26f2c8, emissiveIntensity: 1.05 });
  const turbineRingMat = new THREE.MeshBasicMaterial({ color: 0x62e8ff });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x16364d,
    roughness: 0.08,
    metalness: 0.28,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
  });

  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: 0x45b8ff,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: 0xd8f5ff,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Sculpted RZ-1 arrowhead fuselage with twin forward sensor-bay notches on the prow
  const hullShape = new THREE.Shape();
  hullShape.moveTo(0, 3.52);          // center nose tip
  hullShape.lineTo(0.20, 3.46);
  hullShape.lineTo(0.24, 3.06);       // port sensor notch inner wall
  hullShape.lineTo(0.46, 3.02);       // port sensor notch outer wall
  hullShape.lineTo(0.56, 3.16);       // port forward cheek tip
  hullShape.lineTo(1.90, -1.70);      // wide rear shoulder
  hullShape.lineTo(1.50, -2.58);
  hullShape.lineTo(0.46, -2.36);      // rear recess between engines
  hullShape.lineTo(-0.46, -2.36);
  hullShape.lineTo(-1.50, -2.58);
  hullShape.lineTo(-1.90, -1.70);
  hullShape.lineTo(-0.56, 3.16);
  hullShape.lineTo(-0.46, 3.02);
  hullShape.lineTo(-0.24, 3.06);
  hullShape.lineTo(-0.20, 3.46);
  hullShape.closePath();

  const hullGeo = rescaleUVs(
    new THREE.ExtrudeGeometry(hullShape, {
      depth: 0.44,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.11,
      bevelSegments: 2,
    }),
    0.26,
  );
  hullGeo.rotateX(Math.PI / 2);
  hullGeo.translate(0, 0.22, 0);
  // Taper thickness smoothly toward the razor nose for the signature sloped wedge profile
  const hp = hullGeo.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    const z = hp.getZ(i);
    const t = Math.max(0, Math.min(1, (z + 2.58) / 6.10));
    const scaleY = 1.0 - 0.62 * Math.pow(t, 1.15);
    const droop = -0.10 * t;
    hp.setY(i, hp.getY(i) * scaleY + droop);
  }
  hullGeo.computeVertexNormals();
  const hull = new THREE.Mesh(hullGeo, cream);
  addInkOutline(hull, 1.022);
  model.add(hull);

  // Dorsal crimson racing stripes + beveled side armor chines + twin sensor bay housings (explicit CCW per side)
  for (const side of [1, -1] as const) {
    const sShape = new THREE.Shape();
    if (side > 0) {
      sShape.moveTo(0.32, 2.88);
      sShape.lineTo(1.66, -1.64);
      sShape.lineTo(1.18, -2.22);
      sShape.lineTo(0.18, 2.18);
    } else {
      sShape.moveTo(-0.18, 2.18);
      sShape.lineTo(-1.18, -2.22);
      sShape.lineTo(-1.66, -1.64);
      sShape.lineTo(-0.32, 2.88);
    }
    sShape.closePath();
    const g = rescaleUVs(new THREE.ExtrudeGeometry(sShape, { depth: 0.032, bevelEnabled: false }), 0.35);
    g.rotateX(Math.PI / 2);
    const sp = g.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const z = sp.getZ(i);
      const t = Math.max(0, Math.min(1, (z + 2.58) / 6.10));
      const topY = 0.36 * (1.0 - 0.62 * Math.pow(t, 1.15)) - 0.10 * t + 0.026;
      sp.setY(i, sp.getY(i) + topY);
    }
    g.computeVertexNormals();
    model.add(new THREE.Mesh(g, crimson));

    // Beveled side armor chine hugging the wedge flank
    const chine = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, 4.45), slate);
    chine.position.set(side * 1.24, -0.01, 0.42);
    chine.rotation.y = side * -0.275;
    chine.rotation.z = side * -0.22;
    addInkOutline(chine, 1.035);
    model.add(chine);

    // Forward twin recessed sensor-bay optics
    const bayBox = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.42), dark);
    bayBox.position.set(side * 0.35, -0.06, 3.08);
    const bayLens = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.055, 0.06), hudM);
    bayLens.position.set(side * 0.35, -0.06, 3.30);
    model.add(bayBox, bayLens);
  }

  // Center prow trim, ventral intake scoop, dorsal spine intake & rear engine cowling deck
  const noseCap = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.065, 0.68), crimson);
  noseCap.position.set(0, 0.05, 2.94);
  noseCap.rotation.x = 0.09;

  const ventralIntake = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.16, 0.92), dark);
  ventralIntake.position.set(0, -0.14, 2.70);

  const spineIntake = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.24, 0.85), slate);
  spineIntake.position.set(0, 0.44, -0.78);
  addInkOutline(spineIntake, 1.035);
  const spineVoid = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.13, 0.08), dark);
  spineVoid.position.set(0, 0.46, -0.34);

  const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.34, 1.92), slate);
  rearDeck.position.set(0, 0.29, -1.48);
  addInkOutline(rearDeck, 1.03);

  const deckVent = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.07, 0.92), dark);
  deckVent.position.set(0, 0.47, -1.58);

  model.add(noseCap, ventralIntake, spineIntake, spineVoid, rearDeck, deckVent);

  // Recessed cockpit tub + glowing cyan-green HUD console + Rebel flight pilot + framed bubble canopy
  const tub = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.28, 1.62), dark);
  tub.position.set(0, 0.31, 0.08);
  const coamingL = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.14, 1.60), gunmetal);
  coamingL.position.set(0.39, 0.36, 0.08);
  const coamingR = coamingL.clone();
  coamingR.position.x = -0.39;

  const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.40, 0.10), gunmetal);
  seatBack.position.set(0, 0.52, -0.34);
  seatBack.rotation.x = -0.18;

  const hudConsole = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.16, 0.26), hudM);
  hudConsole.position.set(0, 0.46, 0.66);
  hudConsole.rotation.x = -0.36;

  const pilot = buildRebelPilot(rebelOrange, helmetM, crimson, visorM, cream);
  pilot.position.set(0, 0.44, -0.05);

  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.56, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.88, 0.88, 2.20),
    glass,
  );
  canopy.position.set(0, 0.29, 0.12);
  canopy.renderOrder = 2;

  const canopyArcFwd = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.030, 6, 14, Math.PI), dark);
  canopyArcFwd.position.set(0, 0.34, 0.46);
  canopyArcFwd.rotation.x = -0.28;
  const canopyArcRear = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.032, 6, 14, Math.PI), gunmetal);
  canopyArcRear.position.set(0, 0.33, -0.32);
  canopyArcRear.rotation.x = 0.22;

  model.add(tub, coamingL, coamingR, seatBack, hudConsole, pilot, canopy, canopyArcFwd, canopyArcRear);

  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const muzzleFlashes: THREE.Group[] = [];
  const muzzleOffsets: THREE.Vector3[] = [];
  const contrailOffsets: THREE.Vector3[] = [];

  const plumeOuterG = new THREE.ConeGeometry(0.36, 2.40, 14, 1, true).translate(0, 1.20, 0).rotateX(-Math.PI / 2);
  const plumeCoreG = new THREE.ConeGeometry(0.20, 1.52, 12).translate(0, 0.76, 0).rotateX(-Math.PI / 2);

  // Shared tail stabilizer & dorsal rudder geometries
  const finShape = new THREE.Shape();
  finShape.moveTo(-0.88, 0);
  finShape.lineTo(0.98, 0);
  finShape.lineTo(1.26, 1.08);
  finShape.lineTo(0.20, 1.08);
  finShape.closePath();
  const finGeo = rescaleUVs(new THREE.ExtrudeGeometry(finShape, { depth: 0.085, bevelEnabled: false }), 0.42);
  finGeo.translate(0, 0, -0.0425);
  finGeo.rotateY(Math.PI / 2);

  const tipShape = new THREE.Shape();
  tipShape.moveTo(-0.02, 0.80);
  tipShape.lineTo(1.18, 0.80);
  tipShape.lineTo(1.26, 1.08);
  tipShape.lineTo(0.20, 1.08);
  tipShape.closePath();
  const tipGeo = rescaleUVs(new THREE.ExtrudeGeometry(tipShape, { depth: 0.10, bevelEnabled: false }), 0.45);
  tipGeo.translate(0, 0, -0.05);
  tipGeo.rotateY(Math.PI / 2);

  const rudderShape = new THREE.Shape();
  rudderShape.moveTo(0.96, 0.08);
  rudderShape.lineTo(1.36, 0.14);
  rudderShape.lineTo(1.52, 0.82);
  rudderShape.lineTo(1.18, 0.82);
  rudderShape.closePath();
  const rudderGeo = new THREE.ExtrudeGeometry(rudderShape, { depth: 0.055, bevelEnabled: false });
  rudderGeo.translate(0, 0, -0.0275);
  rudderGeo.rotateY(Math.PI / 2);

  // Shared geometries for twin engines & side cannons
  const nacelleGeo = new THREE.CylinderGeometry(0.39, 0.45, 2.08, 14).rotateX(Math.PI / 2);
  const bellOuterGeo = new THREE.CylinderGeometry(0.43, 0.37, 0.50, 14).rotateX(Math.PI / 2);
  const bellCavityGeo = new THREE.CylinderGeometry(0.35, 0.31, 0.46, 14, 1, true).rotateX(Math.PI / 2);
  const turbineRingGeo = new THREE.TorusGeometry(0.28, 0.032, 6, 16);
  const vectorFlapGeo = new THREE.BoxGeometry(0.50, 0.065, 0.56);

  for (const side of [-1, 1] as const) {
    // Deep dual cylindrical vectoring thruster nacelles
    const ex = side * 1.05;
    const ey = 0.06;
    const nacelle = new THREE.Mesh(nacelleGeo, slate);
    nacelle.position.set(ex, ey, -2.02);
    addInkOutline(nacelle, 1.035);

    const bellOuter = new THREE.Mesh(bellOuterGeo, gunmetal);
    bellOuter.position.set(ex, ey, -3.14);
    addInkOutline(bellOuter, 1.038);

    const bellCavity = new THREE.Mesh(bellCavityGeo, dark);
    bellCavity.position.set(ex, ey, -3.18);

    const turbineRing = new THREE.Mesh(turbineRingGeo, turbineRingMat);
    turbineRing.position.set(ex, ey, -3.35);

    // Classic RZ-1 upper & lower vectoring thruster vanes
    for (const v of [-1, 1]) {
      const vFlap = new THREE.Mesh(vectorFlapGeo, cream);
      vFlap.position.set(ex, ey + v * 0.41, -3.26);
      vFlap.rotation.x = v * -0.14;
      addInkOutline(vFlap, 1.05);
      model.add(vFlap);
    }

    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.31, 14), new THREE.MeshBasicMaterial({ color: 0x8fdfff }));
    glow.position.set(ex, ey, -3.39);
    glow.rotation.y = Math.PI;

    const plume = makePlume(plumeOuterG, plumeCoreG, plumeOuterMat, plumeCoreMat);
    plume.position.set(ex, ey, -3.38);

    // Canted twin tail stabilizers + crimson livery tip + dorsal rudder tab + ventral strake
    const finGroup = new THREE.Group();
    finGroup.position.set(side * 1.44, 0.24, -1.90);
    finGroup.rotation.z = side * -0.34;
    const fin = new THREE.Mesh(finGeo, cream);
    addInkOutline(fin, 1.04);
    const finStripe = new THREE.Mesh(tipGeo, crimson);
    const dorsalRudder = new THREE.Mesh(rudderGeo, slate);
    addInkOutline(dorsalRudder, 1.05);
    const ventralStrake = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.34, 1.24), slate);
    ventralStrake.position.set(0, -0.34, -0.25);
    finGroup.add(fin, finStripe, dorsalRudder, ventralStrake);

    // Articulated side-mounted Borgel laser cannons with recoil housing & ribbed cooling barrel
    const gunMount = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.44, 10).rotateZ(Math.PI / 2), gunmetal);
    gunMount.position.set(side * 1.98, -0.04, -0.58);
    addInkOutline(gunMount, 1.05);
    const recoilHousing = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.86), slate);
    recoilHousing.position.set(side * 2.16, -0.04, -0.44);
    addInkOutline(recoilHousing, 1.045);
    const coolingJacket = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.098, 0.72, 8).rotateX(Math.PI / 2), dark);
    coolingJacket.position.set(side * 2.16, -0.04, 0.24);
    const gunBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.062, 1.45, 8).rotateX(Math.PI / 2), slate);
    gunBarrel.position.set(side * 2.16, -0.04, 0.72);
    const coolingRing = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.12, 8).rotateX(Math.PI / 2), gunmetal);
    coolingRing.position.set(side * 2.16, -0.04, 0.96);
    const gunTip = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.066, 0.20, 8).rotateX(Math.PI / 2), crimson);
    gunTip.position.set(side * 2.16, -0.04, 1.34);

    const flash = makeMuzzleFlash(0xff6b5a);
    flash.position.set(side * 2.16, -0.04, 1.48);

    model.add(
      nacelle, bellOuter, bellCavity, turbineRing, glow, plume,
      finGroup, gunMount, recoilHousing, coolingJacket, gunBarrel, coolingRing, gunTip, flash,
    );
    engines.push(glow);
    plumes.push(plume);
    muzzleFlashes.push(flash);
    muzzleOffsets.push(new THREE.Vector3(side * 2.16, -0.04, 1.50));
    contrailOffsets.push(new THREE.Vector3(side * 1.80, 1.22, -2.95));
  }

  // Retractable tricycle landing gear with hydraulic struts & footpads (direct child named 'gear', gearHeight: 1.05)
  const gearGroup = new THREE.Group();
  gearGroup.name = 'gear';
  const fStrut = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.68, 0.14), dark);
  fStrut.position.set(0, -0.58, 1.95);
  const fPad = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.09, 0.46), slate);
  fPad.position.set(0, -0.96, 1.98);
  gearGroup.add(fStrut, fPad);
  for (const side of [-1, 1]) {
    const rStrut = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.68, 0.14), dark);
    rStrut.position.set(side * 1.08, -0.64, -1.55);
    const rPad = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.09, 0.52), slate);
    rPad.position.set(side * 1.08, -0.98, -1.55);
    gearGroup.add(rStrut, rPad);
  }
  model.add(gearGroup);

  enableShipShadows(model);

  return {
    model,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets,
    contrailOffsets,
    gearHeight: 1.05,
    baseGlowHex: 0x70d8ff,
    boostGlowHex: 0xffffff,
    plumeOuterHex: 0x45b8ff,
    plumeCoreHex: 0xd8f5ff,
  };
}

// ===========================================================================
// 2. TIE/IN INTERCEPTOR
// ===========================================================================

/**
 * 2003 Clone Wars cel-shaded TIE Interceptor mesh (+Z forward, +Y up).
 * Sculpted spherical cockpit pod with beveled 8-strut octagonal viewport (translucent glass over dark interior,
 * glowing green Imperial HUD & TIE pilot), circular top hatch rim, twin chin green laser emitter pods,
 * sculpted hexagonal pylons with structural collars, 4 razor-sharp dagger solar wings with procedural
 * photovoltaic grid texture + titanium frames + 4 wingtip laser cannons (plus optional 181st crimson stripe),
 * and dual rear twin-ion engine ports.
 */
export function buildTieInterceptorMesh(opts: { eliteStripe?: boolean } = {}): BuiltShipMesh {
  const tex = getShipTextures();
  const model = new THREE.Group();

  const hullGrey = texturedToonMat(0x8898a8, tex.imperialHull);
  const frameLight = texturedToonMat(0xa6b5c4, tex.imperialHull);
  const solarMat = texturedToonMat(0xffffff, tex.tieSolar);
  const dark = toonMat(0x1f252f);
  const charcoal = toonMat(0x363f4c);
  const redAccent = texturedToonMat(0xc0242c, tex.liveryStripe);
  const hudGreen = toonMat(0x0b2a14, { emissive: 0x36ff72, emissiveIntensity: 1.1 });
  const visorM = new THREE.MeshStandardMaterial({ color: 0x070a0f, roughness: 0.06, metalness: 0.92 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x102230,
    roughness: 0.08,
    metalness: 0.35,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });

  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: 0xff5a32,
    transparent: true,
    opacity: 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: 0xffd088,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Sculpted spherical central command pod (front face flattened cleanly behind viewport collar)
  const podGeo = new THREE.SphereGeometry(1.06, 18, 14);
  const podPos = podGeo.attributes.position;
  for (let i = 0; i < podPos.count; i++) {
    if (podPos.getZ(i) > 0.83) podPos.setZ(i, 0.83);
  }
  podGeo.computeVertexNormals();
  const pod = new THREE.Mesh(podGeo, hullGrey);
  addInkOutline(pod, 1.03);
  const podSeam = new THREE.Mesh(new THREE.TorusGeometry(1.04, 0.036, 6, 18), charcoal);
  podSeam.rotation.y = Math.PI / 2;
  model.add(pod, podSeam);

  // Beveled 8-strut octagonal front viewport with translucent glass, green HUD & TIE pilot
  const viewport = buildTieOctagonalViewport(0.62, frameLight, dark, hudGreen, glass, visorM);
  viewport.position.set(0, 0.04, 0.90);
  model.add(viewport);

  // Top circular access hatch rim + recessed hatch details + aft viewport
  const hatchRim = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.055, 6, 12).rotateX(Math.PI / 2), frameLight);
  hatchRim.position.set(0, 1.02, -0.04);
  const hatchCore = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.12, 10), charcoal);
  hatchCore.position.set(0, 1.00, -0.04);
  const hatchCross = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.04, 0.09), dark);
  hatchCross.position.set(0, 1.07, -0.04);

  const rearWindow = new THREE.Mesh(new THREE.CircleGeometry(0.30, 8), dark);
  rearWindow.position.set(0, 0.42, -0.97);
  rearWindow.rotation.set(-0.38, Math.PI, Math.PI / 8);

  // Twin chin green laser emitter pods tucked under the lower command pod
  const chinBlock = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.24, 0.48), charcoal);
  chinBlock.position.set(0, -0.84, 0.62);
  addInkOutline(chinBlock, 1.04);
  model.add(hatchRim, hatchCore, hatchCross, rearWindow, chinBlock);
  for (const s of [-1, 1]) {
    const chinPod = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.088, 0.34, 8).rotateX(Math.PI / 2), dark);
    chinPod.position.set(s * 0.18, -0.86, 0.92);
    const chinLens = new THREE.Mesh(new THREE.CircleGeometry(0.052, 8), hudGreen);
    chinLens.position.set(s * 0.18, -0.86, 1.095);
    model.add(chinPod, chinLens);
  }

  // Rear Twin-Ion-Engine reactor assembly + dual glowing ion ports
  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const plumeOuterG = new THREE.ConeGeometry(0.21, 1.62, 10, 1, true).translate(0, 0.81, 0).rotateX(-Math.PI / 2);
  const plumeCoreG = new THREE.ConeGeometry(0.11, 0.98, 10).translate(0, 0.49, 0).rotateX(-Math.PI / 2);

  const rearPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.60, 0.72, 0.30, 10).rotateX(Math.PI / 2), charcoal);
  rearPlate.position.set(0, 0, -0.98);
  addInkOutline(rearPlate, 1.035);
  model.add(rearPlate);

  const ionRingMat = new THREE.MeshBasicMaterial({ color: 0x62e0ff });
  for (const side of [-1, 1]) {
    const port = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.22, 0.26, 10).rotateX(Math.PI / 2), frameLight);
    port.position.set(side * 0.31, 0, -1.14);
    const ionRing = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.018, 6, 12), ionRingMat);
    ionRing.position.set(side * 0.31, 0, -1.265);
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.15, 10), new THREE.MeshBasicMaterial({ color: 0xff5a38 }));
    glow.position.set(side * 0.31, 0, -1.27);
    glow.rotation.y = Math.PI;
    const plume = makePlume(plumeOuterG, plumeCoreG, plumeOuterMat, plumeCoreMat);
    plume.position.set(side * 0.31, 0, -1.26);
    model.add(port, ionRing, glow, plume);
    engines.push(glow);
    plumes.push(plume);
  }

  // Build explicit CCW upper & lower dagger wing geometries (zero negative scaling -> crisp outlines & normals!)
  const makeDaggerGeo = (pts: [number, number][], depth: number, uvScale: number, bevel = false) => {
    const sh = new THREE.Shape();
    sh.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
    sh.closePath();
    const g = rescaleUVs(
      new THREE.ExtrudeGeometry(
        sh,
        bevel
          ? { depth, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.022, bevelSegments: 1 }
          : { depth, bevelEnabled: false },
      ),
      uvScale,
    );
    g.translate(0, 0, -depth / 2);
    g.rotateY(-Math.PI / 2); // shape +X -> +Z forward, shape +Y -> +Y up
    return g;
  };

  const upFramePts: [number, number][] = [
    [-2.08, 0.0],
    [0.86, 0.0],
    [3.52, 0.96],
    [2.78, 1.50],
    [-1.38, 1.50],
    [-2.18, 0.66],
  ];
  const loFramePts: [number, number][] = [...upFramePts].reverse().map(([x, y]) => [x, -y]);

  const upPanelPts: [number, number][] = [
    [-1.84, 0.14],
    [0.74, 0.14],
    [3.04, 0.96],
    [2.58, 1.33],
    [-1.24, 1.33],
    [-1.92, 0.62],
  ];
  const loPanelPts: [number, number][] = [...upPanelPts].reverse().map(([x, y]) => [x, -y]);

  const upFrameGeo = makeDaggerGeo(upFramePts, 0.11, 0.32, true);
  const loFrameGeo = makeDaggerGeo(loFramePts, 0.11, 0.32, true);
  const upPanelGeo = makeDaggerGeo(upPanelPts, 0.17, 0.42, false);
  const loPanelGeo = makeDaggerGeo(loPanelPts, 0.17, 0.42, false);

  const eliteUpStripePts: [number, number][] = [
    [-1.34, 1.33],
    [2.64, 1.33],
    [2.78, 1.50],
    [-1.38, 1.50],
  ];
  const eliteLoStripePts: [number, number][] = [...eliteUpStripePts].reverse().map(([x, y]) => [x, -y]);
  const eliteUpGeo = opts.eliteStripe ? makeDaggerGeo(eliteUpStripePts, 0.172, 0.45) : null;
  const eliteLoGeo = opts.eliteStripe ? makeDaggerGeo(eliteLoStripePts, 0.172, 0.45) : null;

  const muzzleFlashes: THREE.Group[] = [];
  const muzzleOffsets: THREE.Vector3[] = [];
  const contrailOffsets: THREE.Vector3[] = [];

  for (const side of [-1, 1] as const) {
    // Sculpted hexagonal wing pylon arm with inner/outer structural collars & wing hub
    const pylon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.36, 1.68, 6).rotateZ(-side * (Math.PI / 2)),
      hullGrey,
    );
    pylon.position.set(side * 1.68, 0, -0.08);
    addInkOutline(pylon, 1.035);

    const innerCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.44, 0.24, 6).rotateZ(Math.PI / 2), charcoal);
    innerCollar.position.set(side * 1.04, 0, -0.08);
    const midCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 6).rotateZ(Math.PI / 2), frameLight);
    midCollar.position.set(side * 1.78, 0, -0.08);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.32, 6).rotateZ(Math.PI / 2), frameLight);
    hub.position.set(side * 2.52, 0, -0.08);
    addInkOutline(hub, 1.04);
    model.add(pylon, innerCollar, midCollar, hub);

    // Optional 181st Imperial Guard crimson pylon stripe
    if (opts.eliteStripe) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.36, 6).rotateZ(Math.PI / 2), redAccent);
      band.position.set(side * 1.78, 0, -0.08);
      model.add(band);
    }

    // Upper (+1) & Lower (-1) bent-inward razor-sharp dagger solar wings
    for (const vert of [-1, 1] as const) {
      const wingPivot = new THREE.Group();
      wingPivot.position.set(side * 2.56, 0, -0.08);
      wingPivot.rotation.z = side * vert * 0.42;

      const fMesh = new THREE.Mesh(vert > 0 ? upFrameGeo : loFrameGeo, opts.eliteStripe && vert > 0 ? frameLight : hullGrey);
      const pMesh = new THREE.Mesh(vert > 0 ? upPanelGeo : loPanelGeo, solarMat);
      addInkOutline(fMesh, 1.022);
      wingPivot.add(fMesh, pMesh);

      // Diagonal titanium structural rib fanning forward from hub toward the dagger tip
      const ribFwd = new THREE.Mesh(new THREE.BoxGeometry(0.185, 0.11, 3.05), frameLight);
      ribFwd.position.set(0, vert * 0.56, 1.38);
      ribFwd.rotation.x = vert * -0.34;
      const ribAft = new THREE.Mesh(new THREE.BoxGeometry(0.185, 0.10, 1.65), charcoal);
      ribAft.position.set(0, vert * 0.68, -0.92);
      ribAft.rotation.x = vert * 0.62;
      wingPivot.add(ribFwd, ribAft);

      if (opts.eliteStripe && eliteUpGeo && eliteLoGeo) {
        wingPivot.add(new THREE.Mesh(vert > 0 ? eliteUpGeo : eliteLoGeo, redAccent));
      }

      // Wingtip laser cannon housing + cooling barrel + emitter cap at forward dagger tip
      const tipY = vert * 1.12;
      const tipHousing = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.54), charcoal);
      tipHousing.position.set(0, tipY, 2.90);
      const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.062, 0.90, 8).rotateX(Math.PI / 2), dark);
      cannon.position.set(0, tipY, 3.30);
      const tipCap = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.066, 0.14, 8).rotateX(Math.PI / 2), frameLight);
      tipCap.position.set(0, tipY, 3.74);
      wingPivot.add(tipHousing, cannon, tipCap);

      model.add(wingPivot);
      wingPivot.updateMatrixWorld(true);

      const muzzleLocal = new THREE.Vector3(0, tipY, 3.88).applyMatrix4(wingPivot.matrix);
      const flash = makeMuzzleFlash(0x52ff72);
      flash.position.copy(muzzleLocal);
      model.add(flash);
      muzzleFlashes.push(flash);
      muzzleOffsets.push(muzzleLocal);

      if (vert > 0) {
        const rearTip = new THREE.Vector3(0, 1.50, -1.45).applyMatrix4(wingPivot.matrix);
        contrailOffsets.push(rearTip);
      }
    }
  }

  // Compact ventral landing struts (hidden in flight, direct children named 'gear', gearHeight: 1.9)
  const gearGroup = new THREE.Group();
  gearGroup.name = 'gear';
  for (const sx of [-0.75, 0.75]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.92, 0.18), charcoal);
    leg.position.set(sx, -1.40, 0);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.09, 0.52), dark);
    pad.position.set(sx, -1.86, 0);
    gearGroup.add(leg, pad);
  }
  model.add(gearGroup);

  enableShipShadows(model);

  return {
    model,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets,
    contrailOffsets,
    gearHeight: 1.9,
    baseGlowHex: 0xff5a38,
    boostGlowHex: 0xffd088,
    plumeOuterHex: 0xff5a32,
    plumeCoreHex: 0xffe29a,
  };
}

// ===========================================================================
// 3. T-65B X-WING STARFIGHTER
// ===========================================================================

/**
 * 2003 Clone Wars cel-shaded T-65B X-Wing Starfighter mesh (+Z forward, +Y up, ~11.5 m long).
 * Sculpted octagonal tapered nose cone with dark gunmetal radome tip, recessed proton-torpedo ports,
 * crimson Red-Five striping, beveled cockpit coaming + multi-strut framed canopy + glowing targeting computer
 * + Rebel pilot, detailed R2 astromech droid with copper/cobalt trim, hydraulic S-foil hinge actuators,
 * 4 articulated hinged S-foil wings (preserving exact criss-cross firing order & FoilPivot fields),
 * Incom 4L4 turbine intakes with glowing stator rings + segmented nozzles + pink-cyan plasma cores,
 * and long ribbed KX9 wingtip laser cannons with forked flash suppressors & heat sinks.
 */
export function buildXWingMesh(): BuiltShipMesh {
  const tex = getShipTextures();
  const model = new THREE.Group();

  const ivory = texturedToonMat(0xf0eadc, tex.rebelHull);
  const panelGrey = texturedToonMat(0xb8c0ca, tex.rebelHull);
  const slate = texturedToonMat(0x636e7b, tex.rebelHull);
  const dark = toonMat(0x20252e);
  const gunmetal = toonMat(0x3a4350);
  const crimson = texturedToonMat(0xc92a2a, tex.liveryStripe);
  const amber = toonMat(0xd99b26);
  const copper = toonMat(0xc07a3a);
  const rebelOrange = toonMat(0xdf5a24);
  const droidDomeM = toonMat(0xeaf0f6);
  const droidBlueM = toonMat(0x2662c8);
  const helmetM = toonMat(0xf4f6f9);
  const visorM = new THREE.MeshStandardMaterial({ color: 0x0b1119, roughness: 0.08, metalness: 0.9 });
  const hudM = toonMat(0x142c3c, { emissive: 0x38dcff, emissiveIntensity: 1.0 });
  const statorGlowM = new THREE.MeshBasicMaterial({ color: 0x56d8ff });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x16364d,
    roughness: 0.08,
    metalness: 0.28,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
  });

  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: 0xff4fa8,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: 0x98f5ff,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Aft octagonal fuselage core & S-foil actuator housing
  const aftBody = new THREE.Mesh(new THREE.CylinderGeometry(0.60, 0.72, 4.20, 8).rotateX(Math.PI / 2), ivory);
  aftBody.position.set(0, -0.02, -1.55);
  addInkOutline(aftBody, 1.028);

  const aftTail = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.52, 0.56, 8).rotateX(Math.PI / 2), slate);
  aftTail.position.set(0, -0.02, -3.93);
  addInkOutline(aftTail, 1.03);

  const aftCap = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.42, 0.16, 8).rotateX(Math.PI / 2), dark);
  aftCap.position.set(0, -0.02, -4.24);

  const sFoilHousing = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.52, 3.08), ivory);
  sFoilHousing.position.set(0, -0.02, -1.75);
  addInkOutline(sFoilHousing, 1.026);

  // Dorsal hyperdrive tech deck & radiator fins behind astromech
  const dorsalSpine = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.28, 2.48), slate);
  dorsalSpine.position.set(0, 0.50, -2.25);
  addInkOutline(dorsalSpine, 1.03);
  for (let i = 0; i < 4; i++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.11, 0.24), dark);
    rib.position.set(0, 0.66, -1.42 - i * 0.54);
    model.add(rib);
  }

  // Ventral cargo keel + recessed twin proton-torpedo launcher bays
  const bellyKeel = new THREE.Mesh(new THREE.BoxGeometry(0.70, 0.26, 4.55), slate);
  bellyKeel.position.set(0, -0.54, -0.45);
  addInkOutline(bellyKeel, 1.028);
  for (const side of [-1, 1]) {
    const torpCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.135, 0.30, 10).rotateX(Math.PI / 2), gunmetal);
    torpCollar.position.set(side * 0.21, -0.51, 1.84);
    const torpBore = new THREE.Mesh(new THREE.CircleGeometry(0.085, 10), dark);
    torpBore.position.set(side * 0.21, -0.51, 1.995);
    model.add(torpCollar, torpBore);
  }

  // Long slender octagonal tapered forward nose + dark gunmetal radome tip
  const fwdNose = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.60, 5.75, 8).rotateX(Math.PI / 2), ivory);
  fwdNose.position.set(0, -0.04, 3.425);
  addInkOutline(fwdNose, 1.028);

  const noseCone = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.28, 0.74, 8).rotateX(Math.PI / 2), gunmetal);
  noseCone.position.set(0, -0.04, 6.66);
  addInkOutline(noseCone, 1.038);

  const noseTip = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), dark);
  noseTip.position.set(0, -0.04, 7.03);
  const noseProbe = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.032, 0.28, 6).rotateX(Math.PI / 2), panelGrey);
  noseProbe.position.set(0, -0.04, 7.20);

  // Crimson Red-Five nose band, dorsal racing stripe & beveled cheek chines
  const noseBand = new THREE.Mesh(new THREE.CylinderGeometry(0.358, 0.398, 0.68, 8).rotateX(Math.PI / 2), crimson);
  noseBand.position.set(0, -0.04, 4.95);

  const dorsalNoseStripe = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.065, 2.50), crimson);
  dorsalNoseStripe.position.set(0, 0.40, 2.90);
  dorsalNoseStripe.rotation.x = 0.056;

  for (const side of [-1, 1]) {
    const chine = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 5.45), panelGrey);
    chine.position.set(side * 0.42, -0.08, 3.35);
    chine.rotation.y = side * -0.0555;

    const noseStripe = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.135, 4.38), crimson);
    noseStripe.position.set(side * 0.40, 0.08, 3.22);
    noseStripe.rotation.y = side * -0.0555;

    const noseTechPatch = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.115, 0.54), amber);
    noseTechPatch.position.set(side * 0.32, 0.05, 5.58);
    noseTechPatch.rotation.y = side * -0.0555;

    const aftBand = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.27, 1.12), crimson);
    aftBand.position.set(side * 0.62, 0.16, -2.65);

    model.add(chine, noseStripe, noseTechPatch, aftBand);
  }

  model.add(
    aftBody, aftTail, aftCap, sFoilHousing, dorsalSpine, bellyKeel,
    fwdNose, noseCone, noseTip, noseProbe, noseBand, dorsalNoseStripe,
  );

  // Beveled cockpit coaming + interior tub + glowing targeting computer + Rebel pilot + multi-strut framed canopy
  const cockpitTub = new THREE.Mesh(new THREE.BoxGeometry(0.70, 0.32, 1.86), dark);
  cockpitTub.position.set(0, 0.36, 0.45);
  for (const side of [-1, 1]) {
    const coaming = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.16, 1.92), gunmetal);
    coaming.position.set(side * 0.38, 0.44, 0.45);
    const sideRail = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.042, 1.72), dark);
    sideRail.position.set(side * 0.38, 0.56, 0.45);
    model.add(coaming, sideRail);
  }
  const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.44, 0.12), gunmetal);
  seatBack.position.set(0, 0.60, -0.10);
  seatBack.rotation.x = -0.14;
  const hudConsole = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.17, 0.28), hudM);
  hudConsole.position.set(0, 0.54, 1.05);
  hudConsole.rotation.x = -0.35;
  const targetScope = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.12), amber);
  targetScope.position.set(0, 0.635, 0.96);

  const pilot = buildRebelPilot(rebelOrange, helmetM, crimson, visorM, ivory);
  pilot.position.set(0, 0.52, 0.28);

  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.50, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.84, 0.88, 2.28),
    glass,
  );
  canopy.position.set(0, 0.42, 0.45);
  canopy.renderOrder = 2;

  const frameFwd = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.030, 6, 8, Math.PI), dark);
  frameFwd.position.set(0, 0.44, 0.98);
  frameFwd.rotation.x = -0.36;
  const frameMid = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.030, 6, 8, Math.PI), dark);
  frameMid.position.set(0, 0.44, 0.22);
  frameMid.rotation.x = 0.08;
  const frameRear = new THREE.Mesh(new THREE.TorusGeometry(0.43, 0.032, 6, 8, Math.PI), gunmetal);
  frameRear.position.set(0, 0.44, -0.28);
  frameRear.rotation.x = 0.26;
  const frameSpine = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.042, 1.56), dark);
  frameSpine.position.set(0, 0.85, 0.44);
  frameSpine.rotation.x = 0.05;

  model.add(
    cockpitTub, seatBack, hudConsole, targetScope, pilot,
    canopy, frameFwd, frameMid, frameRear, frameSpine,
  );

  // Detailed R2 astromech droid dome with recessed copper/blue photoreceptors & body cylinder
  const droidGroup = new THREE.Group();
  droidGroup.position.set(0, 0.56, -0.82);
  const droidSocket = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.16, 12), gunmetal);
  const droidBody = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.16, 12), droidDomeM);
  droidBody.position.y = 0.08;
  const droidDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.25, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
    droidDomeM,
  );
  droidDome.position.y = 0.14;
  addInkOutline(droidDome, 1.045);
  const droidBand = new THREE.Mesh(new THREE.CylinderGeometry(0.256, 0.256, 0.052, 14), droidBlueM);
  droidBand.position.y = 0.16;
  const droidTopCap = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.15, 0.042, 12), droidBlueM);
  droidTopCap.position.y = 0.37;
  const droidEyeMount = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.075), droidBlueM);
  droidEyeMount.position.set(0, 0.25, 0.215);
  const droidEyeLens = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.04, 8).rotateX(Math.PI / 2), dark);
  droidEyeLens.position.set(0, 0.25, 0.252);
  const droidCopperTrim = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.055, 0.05), copper);
  droidCopperTrim.position.set(-0.095, 0.22, 0.215);
  const droidHoloEye = new THREE.Mesh(
    new THREE.SphereGeometry(0.032, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xff2236 }),
  );
  droidHoloEye.position.set(0.09, 0.21, 0.235);
  droidGroup.add(
    droidSocket, droidBody, droidDome, droidBand, droidTopCap,
    droidEyeMount, droidEyeLens, droidCopperTrim, droidHoloEye,
  );
  model.add(droidGroup);

  // Positive-winding port (+1) & starboard (-1) swept S-foil wing blade geometries
  const makeWingBladeGeo = (side: 1 | -1) => {
    const sh = new THREE.Shape();
    if (side > 0) {
      sh.moveTo(0.0, -1.22);
      sh.lineTo(3.82, -1.16);
      sh.lineTo(3.82, 0.08);
      sh.lineTo(1.18, 0.78);
      sh.lineTo(0.0, 1.05);
    } else {
      sh.moveTo(0.0, 1.05);
      sh.lineTo(-1.18, 0.78);
      sh.lineTo(-3.82, 0.08);
      sh.lineTo(-3.82, -1.16);
      sh.lineTo(0.0, -1.22);
    }
    sh.closePath();
    const g = rescaleUVs(new THREE.ExtrudeGeometry(sh, { depth: 0.09, bevelEnabled: false }), 0.28);
    g.translate(-side * 1.91, 0.14, -0.045);
    g.rotateX(Math.PI / 2);
    return g;
  };

  const makeWingStripeGeo = (side: 1 | -1) => {
    const sh = new THREE.Shape();
    if (side > 0) {
      sh.moveTo(1.88, -1.04);
      sh.lineTo(3.18, -1.02);
      sh.lineTo(3.18, 0.16);
      sh.lineTo(1.88, 0.50);
    } else {
      sh.moveTo(-1.88, 0.50);
      sh.lineTo(-3.18, 0.16);
      sh.lineTo(-3.18, -1.02);
      sh.lineTo(-1.88, -1.04);
    }
    sh.closePath();
    const g = rescaleUVs(new THREE.ExtrudeGeometry(sh, { depth: 0.104, bevelEnabled: false }), 0.35);
    g.translate(0, 0, -0.052);
    g.rotateX(Math.PI / 2);
    return g;
  };

  const portBladeGeo = makeWingBladeGeo(1);
  const stbdBladeGeo = makeWingBladeGeo(-1);
  const portStripeGeo = makeWingStripeGeo(1);
  const stbdStripeGeo = makeWingStripeGeo(-1);

  // Shared geometries across all 4 articulated S-foil wings (lean GPU memory)
  const cowlGeo = new THREE.CylinderGeometry(0.30, 0.315, 0.72, 14).rotateX(Math.PI / 2);
  const cowlLipGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.14, 14).rotateX(Math.PI / 2);
  const intakeVoidGeo = new THREE.CircleGeometry(0.275, 14);
  const statorRingGeo = new THREE.TorusGeometry(0.20, 0.024, 6, 14);
  const intakeSplitterGeo = new THREE.BoxGeometry(0.52, 0.042, 0.07);
  const intakeConeGeo = new THREE.ConeGeometry(0.088, 0.22, 10).rotateX(Math.PI / 2);
  const engBodyGeo = new THREE.CylinderGeometry(0.295, 0.295, 1.85, 14).rotateX(Math.PI / 2);
  const engCollarGeo = new THREE.CylinderGeometry(0.312, 0.312, 0.22, 14).rotateX(Math.PI / 2);
  const nozzleStepGeo = new THREE.CylinderGeometry(0.215, 0.285, 0.36, 12).rotateX(Math.PI / 2);
  const aftPipeGeo = new THREE.CylinderGeometry(0.205, 0.225, 1.15, 12).rotateX(Math.PI / 2);
  const nozzleRingGeo = new THREE.CylinderGeometry(0.228, 0.228, 0.12, 12).rotateX(Math.PI / 2);
  const nozzleBellGeo = new THREE.CylinderGeometry(0.19, 0.235, 0.24, 12).rotateX(Math.PI / 2);
  const hingeActuatorGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.62, 8).rotateZ(Math.PI / 2);
  const tipPodGeo = new THREE.CylinderGeometry(0.108, 0.118, 1.78, 10).rotateX(Math.PI / 2);
  const tipPodBandGeo = new THREE.CylinderGeometry(0.124, 0.124, 0.24, 10).rotateX(Math.PI / 2);
  const barrelSleeveGeo = new THREE.CylinderGeometry(0.070, 0.090, 0.72, 8).rotateX(Math.PI / 2);
  const heatSinkRibGeo = new THREE.CylinderGeometry(0.086, 0.086, 0.075, 8).rotateX(Math.PI / 2);
  const barrelShaftGeo = new THREE.CylinderGeometry(0.042, 0.054, 2.06, 8).rotateX(Math.PI / 2);
  const flashDrumGeo = new THREE.CylinderGeometry(0.080, 0.080, 0.30, 8).rotateX(Math.PI / 2);
  const muzzleNeedleGeo = new THREE.CylinderGeometry(0.028, 0.042, 0.38, 8).rotateX(Math.PI / 2);
  const prongYokeGeo = new THREE.BoxGeometry(0.052, 0.24, 0.065);
  const prongBladeGeo = new THREE.BoxGeometry(0.036, 0.038, 0.40);

  const plumeOuterG = new THREE.ConeGeometry(0.24, 2.28, 12, 1, true).translate(0, 1.14, 0).rotateX(-Math.PI / 2);
  const plumeCoreG = new THREE.ConeGeometry(0.13, 1.44, 10).translate(0, 0.72, 0).rotateX(-Math.PI / 2);

  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const muzzleFlashes: THREE.Group[] = [];
  const muzzleOffsets: THREE.Vector3[] = [];
  const contrailOffsets: THREE.Vector3[] = [];
  const foilPivots: FoilPivot[] = [];

  // Criss-cross quad order (top-right, bottom-left, top-left, bottom-right) preserved verbatim!
  const foils: [1 | -1, 1 | -1][] = [
    [-1, 1],
    [1, -1],
    [1, 1],
    [-1, -1],
  ];

  for (let idx = 0; idx < foils.length; idx++) {
    const [side, vert] = foils[idx];
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.58, vert * 0.11, -1.60);
    const closedAngle = 0;
    const openAngle = side * vert * 0.24;

    // Swept S-foil wing blade + Red-Five crimson markings + trailing-edge flap + hydraulic hinge actuator
    const blade = new THREE.Mesh(side > 0 ? portBladeGeo : stbdBladeGeo, ivory);
    blade.position.set(side * 1.91, 0, -0.14);
    addInkOutline(blade, 1.025);

    const mainStripe = new THREE.Mesh(side > 0 ? portStripeGeo : stbdStripeGeo, crimson);
    const tallyA = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.108, 0.96), crimson);
    tallyA.position.set(side * 3.36, 0, -0.50);
    const tallyB = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.108, 0.90), crimson);
    tallyB.position.set(side * 3.56, 0, -0.53);

    const flapPanel = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.10, 0.28), panelGrey);
    flapPanel.position.set(side * 1.02, 0, -1.04);

    // Hydraulic S-foil hinge actuator piston at the wing root
    const hingePiston = new THREE.Mesh(hingeActuatorGeo, gunmetal);
    hingePiston.position.set(side * 0.14, vert * 0.08, -0.42);
    const hingeRam = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.44, 6).rotateZ(Math.PI / 2), panelGrey);
    hingeRam.position.set(side * 0.26, vert * 0.08, 0.42);

    // Cylindrical Incom 4L4 fusial thrust turbine intake + glowing stator ring + segmented nozzle + pink-cyan core
    const engX = side * 0.58;
    const engY = vert * 0.31;
    const cowl = new THREE.Mesh(cowlGeo, ivory);
    cowl.position.set(engX, engY, 0.90);
    addInkOutline(cowl, 1.036);

    const cowlLip = new THREE.Mesh(cowlLipGeo, crimson);
    cowlLip.position.set(engX, engY, 1.20);

    const intakeVoid = new THREE.Mesh(intakeVoidGeo, new THREE.MeshBasicMaterial({ color: 0x0b0e14 }));
    intakeVoid.position.set(engX, engY, 1.266);
    const statorRing = new THREE.Mesh(statorRingGeo, statorGlowM);
    statorRing.position.set(engX, engY, 1.272);
    const intakeSplitter = new THREE.Mesh(intakeSplitterGeo, panelGrey);
    intakeSplitter.position.set(engX, engY, 1.255);
    const intakeCone = new THREE.Mesh(intakeConeGeo, slate);
    intakeCone.position.set(engX, engY, 1.285);

    const engBody = new THREE.Mesh(engBodyGeo, slate);
    engBody.position.set(engX, engY, -0.375);
    addInkOutline(engBody, 1.035);

    const engCollarFwd = new THREE.Mesh(engCollarGeo, dark);
    engCollarFwd.position.set(engX, engY, 0.14);
    const engCollarAft = new THREE.Mesh(engCollarGeo, dark);
    engCollarAft.position.set(engX, engY, -0.72);

    const nozzleStep = new THREE.Mesh(nozzleStepGeo, dark);
    nozzleStep.position.set(engX, engY, -1.475);

    const aftPipe = new THREE.Mesh(aftPipeGeo, slate);
    aftPipe.position.set(engX, engY, -2.20);
    addInkOutline(aftPipe, 1.04);

    const nozzleRing = new THREE.Mesh(nozzleRingGeo, gunmetal);
    nozzleRing.position.set(engX, engY, -2.22);

    const nozzleBell = new THREE.Mesh(nozzleBellGeo, dark);
    nozzleBell.position.set(engX, engY, -2.78);

    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.185, 14), new THREE.MeshBasicMaterial({ color: 0xff6eb8 }));
    glow.position.set(engX, engY, -2.905);
    glow.rotation.y = Math.PI;
    const cyanCore = new THREE.Mesh(new THREE.CircleGeometry(0.098, 12), new THREE.MeshBasicMaterial({ color: 0x9ef6ff }));
    cyanCore.position.z = 0.004;
    glow.add(cyanCore);

    const plume = makePlume(plumeOuterG, plumeCoreG, plumeOuterMat, plumeCoreMat);
    plume.position.set(engX, engY, -2.89);

    // Long ribbed KX9 wingtip laser cannon with heat-sink ribs & forked flash suppressor
    const tipX = side * 3.84;
    const tipY = vert * 0.09;
    const tipPod = new THREE.Mesh(tipPodGeo, ivory);
    tipPod.position.set(tipX, tipY, -0.45);
    addInkOutline(tipPod, 1.045);

    const tipPodBand = new THREE.Mesh(tipPodBandGeo, crimson);
    tipPodBand.position.set(tipX, tipY, -0.95);

    const barrelSleeve = new THREE.Mesh(barrelSleeveGeo, slate);
    barrelSleeve.position.set(tipX, tipY, 0.75);

    const sinkA = new THREE.Mesh(heatSinkRibGeo, dark);
    sinkA.position.set(tipX, tipY, 1.24);
    const sinkB = new THREE.Mesh(heatSinkRibGeo, dark);
    sinkB.position.set(tipX, tipY, 1.56);
    const sinkC = new THREE.Mesh(heatSinkRibGeo, dark);
    sinkC.position.set(tipX, tipY, 1.88);

    const barrelShaft = new THREE.Mesh(barrelShaftGeo, panelGrey);
    barrelShaft.position.set(tipX, tipY, 2.05);
    addInkOutline(barrelShaft, 1.07);

    const flashDrum = new THREE.Mesh(flashDrumGeo, dark);
    flashDrum.position.set(tipX, tipY, 2.75);

    const muzzleNeedle = new THREE.Mesh(muzzleNeedleGeo, slate);
    muzzleNeedle.position.set(tipX, tipY, 3.22);

    const prongYoke = new THREE.Mesh(prongYokeGeo, dark);
    prongYoke.position.set(tipX, tipY, 3.02);
    const prongTop = new THREE.Mesh(prongBladeGeo, dark);
    prongTop.position.set(tipX, tipY + 0.105, 3.20);
    const prongBot = new THREE.Mesh(prongBladeGeo, dark);
    prongBot.position.set(tipX, tipY - 0.105, 3.20);

    const muzzleLocal = new THREE.Vector3(tipX, tipY, 3.46);
    const flash = makeMuzzleFlash(0xff3b30);
    flash.position.copy(muzzleLocal);

    const muzzleObj = new THREE.Object3D();
    muzzleObj.position.copy(muzzleLocal);

    const contrailLocal = new THREE.Vector3(side * 3.88, tipY, -1.32);
    const contrailObj = new THREE.Object3D();
    contrailObj.position.copy(contrailLocal);

    pivot.add(
      blade, mainStripe, tallyA, tallyB, flapPanel, hingePiston, hingeRam,
      cowl, cowlLip, intakeVoid, statorRing, intakeSplitter, intakeCone,
      engBody, engCollarFwd, engCollarAft, nozzleStep, aftPipe, nozzleRing, nozzleBell, glow, plume,
      tipPod, tipPodBand, barrelSleeve, sinkA, sinkB, sinkC, barrelShaft, flashDrum,
      muzzleNeedle, prongYoke, prongTop, prongBot,
      flash, muzzleObj, contrailObj,
    );

    pivot.rotation.z = openAngle;
    model.add(pivot);
    pivot.updateMatrixWorld(true);

    engines.push(glow);
    plumes.push(plume);
    muzzleFlashes.push(flash);
    muzzleOffsets.push(muzzleLocal.clone().applyMatrix4(pivot.matrix));
    contrailOffsets.push(contrailLocal.clone().applyMatrix4(pivot.matrix));
    foilPivots.push({
      group: pivot,
      openAngle,
      closedAngle,
      muzzleObj,
      contrailObj,
      muzzleLocal: muzzleLocal.clone(),
      muzzleIdx: idx,
    });
  }

  // Retractable tricycle landing gear (direct children of model named 'gear', gearHeight: 1.45)
  const frontGear = new THREE.Group();
  frontGear.name = 'gear';
  const fStrut = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.96, 0.16), dark);
  fStrut.position.set(0, -0.90, 3.10);
  fStrut.rotation.x = 0.12;
  const fPad = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.10, 0.58), slate);
  fPad.position.set(0, -1.40, 3.16);
  frontGear.add(fStrut, fPad);
  model.add(frontGear);

  for (const side of [-1, 1]) {
    const rearGear = new THREE.Group();
    rearGear.name = 'gear';
    const rStrut = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.98, 0.18), dark);
    rStrut.position.set(side * 0.98, -0.90, -1.95);
    rStrut.rotation.z = side * 0.22;
    const rPad = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.11, 0.68), slate);
    rPad.position.set(side * 1.12, -1.395, -1.95);
    rearGear.add(rStrut, rPad);
    model.add(rearGear);
  }

  enableShipShadows(model);

  return {
    model,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets,
    contrailOffsets,
    gearHeight: 1.45,
    baseGlowHex: 0xff6eb8,
    boostGlowHex: 0x9ef6ff,
    plumeOuterHex: 0xff4fa8,
    plumeCoreHex: 0x98f5ff,
    foilPivots,
  };
}

// ===========================================================================
// 4. BTL-A4 Y-WING FIGHTER-BOMBER
// ===========================================================================

/**
 * 2003 Clone Wars cel-shaded BTL-A4 Y-Wing Fighter-Bomber mesh (+Z forward, +Y up, ~12.5 m long).
 * Angular armored wedge forward command module with Gold Squadron mustard-gold/amber cheek & nose markings,
 * framed bubble canopy + Rebel pilot + HUD, dorsal twin-barrel SW-4 ion cannon turret with recoil sleeves,
 * astromech socket, richly detailed exposed mechanical central fuselage spine (bundled hydraulic conduits,
 * copper/gunmetal fuel cells, sensor ribs, structural bulkhead frames), transverse box-girder wing spars,
 * and twin massive outboard cylindrical Koensayr ion nacelles featuring twin intake cowls, 4 glowing cooling fins,
 * rear vectored thrust vanes/struts (classic Y-Wing twin-prong tail cages), and glowing blue-amber exhaust cores.
 */
export function buildYWingMesh(): BuiltShipMesh {
  const tex = getShipTextures();
  const model = new THREE.Group();

  const ivory = texturedToonMat(0xf0e9da, tex.rebelHull);
  const gold = texturedToonMat(0xe6a820, tex.liveryStripe);
  const slate = texturedToonMat(0x6e7886, tex.rebelHull);
  const pipeDark = toonMat(0x3a424d);
  const dark = toonMat(0x1f242c);
  const copper = toonMat(0xc07638);
  const rebelOrange = toonMat(0xdf5a24);
  const droidDomeM = toonMat(0xe8eef4);
  const helmetM = toonMat(0xf4f6f9);
  const visorM = new THREE.MeshStandardMaterial({ color: 0x0a1018, roughness: 0.08, metalness: 0.9 });
  const hudM = toonMat(0x162836, { emissive: 0x45d8ff, emissiveIntensity: 0.95 });
  const coolingFinGlowM = toonMat(0x283848, { emissive: 0xff9838, emissiveIntensity: 0.85 });
  const ionRingGlowM = new THREE.MeshBasicMaterial({ color: 0x6ce2ff });
  const amberCoreMat = new THREE.MeshBasicMaterial({ color: 0xffb848 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x16364d,
    roughness: 0.08,
    metalness: 0.28,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  });

  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: 0x38b6ff,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: 0xdcf7ff,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Angular armored wedge forward command pod (z = +0.35 to +5.42)
  const podShape = new THREE.Shape();
  podShape.moveTo(-0.62, 5.42);
  podShape.lineTo(-0.96, 5.04);
  podShape.lineTo(-1.58, 1.65);
  podShape.lineTo(-1.14, 0.35);
  podShape.lineTo(1.14, 0.35);
  podShape.lineTo(1.58, 1.65);
  podShape.lineTo(0.96, 5.04);
  podShape.lineTo(0.62, 5.42);
  podShape.closePath();

  const podGeo = rescaleUVs(
    new THREE.ExtrudeGeometry(podShape, {
      depth: 0.56,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.12,
      bevelSegments: 2,
    }),
    0.26,
  );
  podGeo.translate(0, -2.88, -0.28);
  podGeo.rotateX(Math.PI / 2);
  const pp = podGeo.attributes.position;
  for (let i = 0; i < pp.count; i++) {
    const zRel = pp.getZ(i);
    const t = Math.max(0, Math.min(1, (zRel + 2.53) / 5.07));
    const scaleY = 1.0 - 0.56 * Math.pow(t, 1.2);
    const droop = -0.08 * t;
    pp.setY(i, pp.getY(i) * scaleY + droop);
  }
  podGeo.computeVertexNormals();
  const cmdPod = new THREE.Mesh(podGeo, ivory);
  cmdPod.position.set(0, 0.10, 2.88);
  addInkOutline(cmdPod, 1.024);
  model.add(cmdPod);

  // Gold Squadron mustard-gold/amber nose stripes & cheek armor plates
  for (const side of [1, -1] as const) {
    const qShape = new THREE.Shape();
    if (side > 0) {
      qShape.moveTo(0.84, 1.85);
      qShape.lineTo(1.34, 1.85);
      qShape.lineTo(0.76, 4.92);
      qShape.lineTo(0.28, 5.18);
    } else {
      qShape.moveTo(-0.28, 5.18);
      qShape.lineTo(-0.76, 4.92);
      qShape.lineTo(-1.34, 1.85);
      qShape.lineTo(-0.84, 1.85);
    }
    qShape.closePath();

    const sg = rescaleUVs(new THREE.ExtrudeGeometry(qShape, { depth: 0.032, bevelEnabled: false }), 0.36);
    sg.rotateX(Math.PI / 2);
    const sp = sg.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const zWorld = sp.getZ(i);
      const t = Math.max(0, Math.min(1, (zWorld - 0.35) / 5.07));
      const topY = 0.10 + 0.42 * (1.0 - 0.56 * Math.pow(t, 1.2)) - 0.08 * t + 0.024;
      sp.setY(i, sp.getY(i) + topY);
    }
    sg.computeVertexNormals();
    model.add(new THREE.Mesh(sg, gold));

    const cheekPatch = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.22, 1.90), gold);
    cheekPatch.position.set(side * 1.28, 0.05, 3.32);
    cheekPatch.rotation.y = side * 0.175;
    model.add(cheekPatch);
  }

  const prowGoldBar = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.075, 0.48), gold);
  prowGoldBar.position.set(0, 0.14, 5.06);
  prowGoldBar.rotation.x = 0.09;

  const prowBumper = new THREE.Mesh(new THREE.BoxGeometry(1.10, 0.16, 0.26), dark);
  prowBumper.position.set(0, 0.01, 5.46);
  model.add(prowGoldBar, prowBumper);

  // Framed bubble canopy + Rebel pilot + glowing HUD
  const cockpitTub = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.28, 1.68), dark);
  cockpitTub.position.set(0, 0.38, 2.88);
  const hudConsole = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.16, 0.24), hudM);
  hudConsole.position.set(0, 0.50, 3.45);
  hudConsole.rotation.x = -0.34;

  const pilot = buildRebelPilot(rebelOrange, helmetM, gold, visorM, ivory);
  pilot.position.set(0, 0.50, 2.76);

  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.54, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.92, 0.78, 1.84),
    glass,
  );
  canopy.position.set(0, 0.42, 2.88);
  canopy.renderOrder = 2;

  const canopyRoof = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.09, 0.62), ivory);
  canopyRoof.position.set(0, 0.80, 2.45);
  addInkOutline(canopyRoof, 1.04);
  const canopyArch = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.032, 6, 10, Math.PI), dark);
  canopyArch.position.set(0, 0.43, 3.30);
  canopyArch.rotation.x = -0.35;
  const canopyMullion = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.045, 0.92), dark);
  canopyMullion.position.set(0, 0.76, 3.06);
  canopyMullion.rotation.x = 0.22;
  model.add(cockpitTub, hudConsole, pilot, canopy, canopyRoof, canopyArch, canopyMullion);

  // Dorsal rotating twin-barrel SW-4 ion cannon turret with recoil sleeves
  const turretBase = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.52, 0.16, 12), slate);
  turretBase.position.set(0, 0.54, 1.46);
  addInkOutline(turretBase, 1.04);
  const turretDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.37, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
    ivory,
  );
  turretDome.position.set(0, 0.58, 1.46);
  addInkOutline(turretDome, 1.04);
  const turretMantlet = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.16, 0.28), dark);
  turretMantlet.position.set(0, 0.82, 1.56);
  model.add(turretBase, turretDome, turretMantlet);
  for (const side of [-1, 1]) {
    const recoilSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.074, 0.42, 8).rotateX(Math.PI / 2), pipeDark);
    recoilSleeve.position.set(side * 0.115, 0.83, 1.82);
    const ionBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.048, 0.94, 8).rotateX(Math.PI / 2), slate);
    ionBarrel.position.set(side * 0.115, 0.83, 2.08);
    const ionTip = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.14, 8).rotateX(Math.PI / 2), dark);
    ionTip.position.set(side * 0.115, 0.83, 2.52);
    const ionGlowRing = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.012, 6, 10), ionRingGlowM);
    ionGlowRing.position.set(side * 0.115, 0.83, 2.60);
    model.add(recoilSleeve, ionBarrel, ionTip, ionGlowRing);
  }

  // Astromech droid socket behind the dorsal turret
  const astroSocket = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.34, 0.16, 12), dark);
  astroSocket.position.set(0, 0.50, 0.68);
  const astroDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
    droidDomeM,
  );
  astroDome.position.set(0, 0.56, 0.68);
  addInkOutline(astroDome, 1.045);
  const astroTrim = new THREE.Mesh(new THREE.CylinderGeometry(0.246, 0.246, 0.05, 12), gold);
  astroTrim.position.set(0, 0.59, 0.68);
  const astroEye = new THREE.Mesh(new THREE.SphereGeometry(0.034, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2234 }));
  astroEye.position.set(0, 0.68, 0.89);
  model.add(astroSocket, astroDome, astroTrim, astroEye);

  // Forward twin chin laser cannons (2 muzzle flashes)
  const muzzleFlashes: THREE.Group[] = [];
  const muzzleOffsets: THREE.Vector3[] = [];
  const chinPod = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.19, 0.74), slate);
  chinPod.position.set(0, -0.22, 4.88);
  addInkOutline(chinPod, 1.04);
  model.add(chinPod);
  for (const side of [-1, 1]) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.064, 1.18, 8).rotateX(Math.PI / 2), dark);
    barrel.position.set(side * 0.38, -0.23, 5.44);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.16, 8).rotateX(Math.PI / 2), slate);
    tip.position.set(side * 0.38, -0.23, 6.02);
    const flash = makeMuzzleFlash(0xff5a36);
    flash.position.set(side * 0.38, -0.23, 6.18);
    model.add(barrel, tip, flash);
    muzzleFlashes.push(flash);
    muzzleOffsets.push(new THREE.Vector3(side * 0.38, -0.23, 6.20));
  }

  // Richly detailed EXPOSED MECHANICAL CENTRAL FUSELAGE SPINE
  // (bundled hydraulic conduits, copper/gunmetal fuel cells, sensor ribs, structural bulkhead frames)
  const neckGirder = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.44, 3.20), pipeDark);
  neckGirder.position.set(0, 0.04, -1.20);
  addInkOutline(neckGirder, 1.03);

  const coreDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.42, 2.90, 12).rotateX(Math.PI / 2), slate);
  coreDrum.position.set(0, -0.02, -1.32);
  addInkOutline(coreDrum, 1.03);

  const coreTailCap = new THREE.Mesh(new THREE.CylinderGeometry(0.40, 0.26, 0.48, 10).rotateX(Math.PI / 2), dark);
  coreTailCap.position.set(0, -0.02, -2.96);

  // Dorsal spine sensor rail & junction box
  const spineRail = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 2.75), slate);
  spineRail.position.set(0, 0.42, -1.22);
  const fuelCellTop = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.92, 10).rotateX(Math.PI / 2), copper);
  fuelCellTop.position.set(0, 0.48, -2.18);
  model.add(neckGirder, coreDrum, coreTailCap, spineRail, fuelCellTop);

  for (const side of [-1, 1]) {
    // Bundled longitudinal hydraulic conduits (upper ivory + mid copper + lower gunmetal)
    const steelPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 3.00, 8).rotateX(Math.PI / 2), ivory);
    steelPipe.position.set(side * 0.30, 0.34, -1.12);
    const copperPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 2.86, 8).rotateX(Math.PI / 2), copper);
    copperPipe.position.set(side * 0.47, 0.24, -1.16);
    const lowerPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 2.74, 8).rotateX(Math.PI / 2), slate);
    lowerPipe.position.set(side * 0.48, -0.14, -1.20);

    // Flank pressurized cylindrical fuel cells
    const flankCell = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1.05, 10).rotateX(Math.PI / 2), copper);
    flankCell.position.set(side * 0.56, 0.06, -0.12);
    model.add(steelPipe, copperPipe, lowerPipe, flankCell);
  }
  const bulkheadGeo = new THREE.BoxGeometry(1.22, 0.56, 0.14);
  for (let i = 0; i < 6; i++) {
    const frameRib = new THREE.Mesh(bulkheadGeo, dark);
    frameRib.position.set(0, 0.05, 0.12 - i * 0.48);
    model.add(frameRib);
  }

  // Transverse box-girder wing spars linking spine to massive Koensayr nacelles
  const crossPylon = new THREE.Mesh(new THREE.BoxGeometry(4.84, 0.34, 1.36), ivory);
  crossPylon.position.set(0, 0.02, -1.35);
  addInkOutline(crossPylon, 1.026);
  const frontSpar = new THREE.Mesh(new THREE.BoxGeometry(4.70, 0.24, 0.26), pipeDark);
  frontSpar.position.set(0, 0.02, -0.58);
  const rearSpar = new THREE.Mesh(new THREE.BoxGeometry(4.70, 0.24, 0.26), pipeDark);
  rearSpar.position.set(0, 0.02, -2.12);
  const pylonPipeA = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 4.58, 8).rotateZ(Math.PI / 2), copper);
  pylonPipeA.position.set(0, 0.23, -1.04);
  const pylonPipeB = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 4.58, 8).rotateZ(Math.PI / 2), slate);
  pylonPipeB.position.set(0, 0.22, -1.66);
  model.add(crossPylon, frontSpar, rearSpar, pylonPipeA, pylonPipeB);

  // Twin massive outboard cylindrical Koensayr ion nacelles (x = +/-2.48)
  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const contrailOffsets: THREE.Vector3[] = [];
  const plumeOuterG = new THREE.ConeGeometry(0.45, 2.90, 14, 1, true).translate(0, 1.45, 0).rotateX(-Math.PI / 2);
  const plumeCoreG = new THREE.ConeGeometry(0.24, 1.84, 12).translate(0, 0.92, 0).rotateX(-Math.PI / 2);

  // Shared nacelle geometries
  const cowlCylGeo = new THREE.CylinderGeometry(0.56, 0.56, 0.56, 16).rotateX(Math.PI / 2);
  const cowlGoldGeo = new THREE.CylinderGeometry(0.578, 0.578, 0.34, 16).rotateX(Math.PI / 2);
  const cowlDomeGeo = new THREE.SphereGeometry(0.56, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2);
  const fwdNacelleGeo = new THREE.CylinderGeometry(0.56, 0.56, 2.08, 16).rotateX(Math.PI / 2);
  const sinkRibGeo = new THREE.CylinderGeometry(0.582, 0.582, 0.075, 16).rotateX(Math.PI / 2);
  const aftCoreGeo = new THREE.CylinderGeometry(0.46, 0.48, 3.22, 14).rotateX(Math.PI / 2);
  const strutGeo = new THREE.BoxGeometry(0.115, 0.115, 3.26);
  const hoopGeo = new THREE.CylinderGeometry(0.56, 0.56, 0.14, 16).rotateX(Math.PI / 2);
  const coolingFinGeo = new THREE.BoxGeometry(0.06, 0.13, 1.42);
  const thrusterBellGeo = new THREE.CylinderGeometry(0.56, 0.48, 0.46, 16).rotateX(Math.PI / 2);
  const vaneGeo = new THREE.BoxGeometry(0.085, 0.66, 1.12);
  const vaneTipGeo = new THREE.BoxGeometry(0.10, 0.44, 0.24);
  const deflectorRingGeo = new THREE.TorusGeometry(0.48, 0.050, 6, 12);

  for (const side of [-1, 1] as const) {
    const sx = side * 2.48;

    // Gold Squadron pylon band & recessed greeble bay
    const pylonGold = new THREE.Mesh(new THREE.BoxGeometry(0.70, 0.38, 1.18), gold);
    pylonGold.position.set(side * 1.48, 0.02, -1.35);
    const pylonVent = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.39, 0.84), dark);
    pylonVent.position.set(side * 0.88, 0.02, -1.35);
    model.add(pylonGold, pylonVent);

    // Front dome cowling + twin intake cowls (upper & lower hooded intake scoops + central intake port)
    const cowlCyl = new THREE.Mesh(cowlCylGeo, ivory);
    cowlCyl.position.set(sx, 0.02, 0.38);
    addInkOutline(cowlCyl, 1.032);

    const cowlGold = new THREE.Mesh(cowlGoldGeo, gold);
    cowlGold.position.set(sx, 0.02, 0.24);

    const cowlDome = new THREE.Mesh(cowlDomeGeo, ivory);
    cowlDome.position.set(sx, 0.02, 0.65);
    addInkOutline(cowlDome, 1.032);

    const cowlPort = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.16, 14).rotateX(Math.PI / 2), dark);
    cowlPort.position.set(sx, 0.02, 1.16);

    // Twin intake cowls (upper & lower scoops mounted on each nacelle nose)
    for (const v of [-1, 1]) {
      const intakeScoop = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.18, 0.72), slate);
      intakeScoop.position.set(sx, 0.02 + v * 0.56, 0.22);
      addInkOutline(intakeScoop, 1.05);
      const intakeMouth = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.11, 0.06), dark);
      intakeMouth.position.set(sx, 0.02 + v * 0.56, 0.59);
      model.add(intakeScoop, intakeMouth);
    }

    // Forward armored nacelle section + ribbed heat-sink vents
    const fwdNacelle = new THREE.Mesh(fwdNacelleGeo, ivory);
    fwdNacelle.position.set(sx, 0.02, -0.92);
    addInkOutline(fwdNacelle, 1.03);

    const ventTrench = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.18, 1.28), dark);
    ventTrench.position.set(sx, 0.52, -0.78);
    for (let r = 0; r < 5; r++) {
      const sinkRib = new THREE.Mesh(sinkRibGeo, dark);
      sinkRib.position.set(sx, 0.02, -0.30 - r * 0.24);
      model.add(sinkRib);
    }

    // Aft skeletonized nacelle core + 4 external longitudinal struts + hoop rings + 4 glowing cooling fins!
    const aftCore = new THREE.Mesh(aftCoreGeo, pipeDark);
    aftCore.position.set(sx, 0.02, -3.55);
    addInkOutline(aftCore, 1.032);

    for (const [ox, oy] of [[0.50, 0], [-0.50, 0], [0, 0.50], [0, -0.50]] as const) {
      const strut = new THREE.Mesh(strutGeo, ivory);
      strut.position.set(sx + ox, 0.02 + oy, -3.55);
      addInkOutline(strut, 1.06);
      model.add(strut);
    }
    // 4 glowing diagonal cooling fins nestled between the aft skeletonized struts
    for (let k = 0; k < 4; k++) {
      const ang = (k * Math.PI) / 2 + Math.PI / 4;
      const fin = new THREE.Mesh(coolingFinGeo, coolingFinGlowM);
      fin.position.set(sx + Math.cos(ang) * 0.49, 0.02 + Math.sin(ang) * 0.49, -3.62);
      fin.rotation.z = ang + Math.PI / 2;
      model.add(fin);
    }
    for (let h = 0; h < 4; h++) {
      const hoop = new THREE.Mesh(hoopGeo, slate);
      hoop.position.set(sx, 0.02, -2.42 - h * 0.80);
      model.add(hoop);
    }

    // Rear thruster bell + glowing blue-amber exhaust core + layered plume
    const thrusterBell = new THREE.Mesh(thrusterBellGeo, dark);
    thrusterBell.position.set(sx, 0.02, -5.37);
    addInkOutline(thrusterBell, 1.035);

    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.43, 16), new THREE.MeshBasicMaterial({ color: 0x72e2ff }));
    glow.position.set(sx, 0.02, -5.61);
    glow.rotation.y = Math.PI;
    const amberRing = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.042, 6, 16), amberCoreMat);
    amberRing.position.z = 0.005;
    glow.add(amberRing);

    const plume = makePlume(plumeOuterG, plumeCoreG, plumeOuterMat, plumeCoreMat);
    plume.position.set(sx, 0.02, -5.60);

    // Classic Y-Wing twin-prong rear vectored thrust vanes/struts & deflector cage ring
    for (const vs of [-1, 1]) {
      const vane = new THREE.Mesh(vaneGeo, ivory);
      vane.position.set(sx + vs * 0.51, 0.02, -5.96);
      addInkOutline(vane, 1.05);
      const vaneTip = new THREE.Mesh(vaneTipGeo, slate);
      vaneTip.position.set(sx + vs * 0.51, 0.02, -6.38);
      model.add(vane, vaneTip);
    }
    for (const vs of [-1, 1]) {
      const tieRod = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.96), pipeDark);
      tieRod.position.set(sx, 0.02 + vs * 0.48, -5.90);
      model.add(tieRod);
    }
    const deflectorRing = new THREE.Mesh(deflectorRingGeo, slate);
    deflectorRing.position.set(sx, 0.02, -6.36);

    model.add(
      cowlCyl, cowlGold, cowlDome, cowlPort,
      fwdNacelle, ventTrench, aftCore,
      thrusterBell, glow, plume, deflectorRing,
    );
    engines.push(glow);
    plumes.push(plume);
    contrailOffsets.push(new THREE.Vector3(sx + side * 0.50, 0.02, -6.45));
  }

  // Retractable tricycle landing gear (direct children of model named 'gear', gearHeight: 1.4)
  const noseGear = new THREE.Group();
  noseGear.name = 'gear';
  const nStrut = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.04, 0.18), dark);
  nStrut.position.set(0, -0.82, 3.55);
  const nPad = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.11, 0.64), slate);
  nPad.position.set(0, -1.345, 3.58);
  noseGear.add(nStrut, nPad);
  model.add(noseGear);

  for (const side of [-1, 1]) {
    const mainGear = new THREE.Group();
    mainGear.name = 'gear';
    const mStrut = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.88, 0.22), dark);
    mStrut.position.set(side * 2.48, -0.90, -2.25);
    const mPad = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.82), slate);
    mPad.position.set(side * 2.48, -1.34, -2.25);
    mainGear.add(mStrut, mPad);
    model.add(mainGear);
  }

  enableShipShadows(model);

  return {
    model,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets,
    contrailOffsets,
    gearHeight: 1.4,
    baseGlowHex: 0x62dcff,
    boostGlowHex: 0xffffff,
    plumeOuterHex: 0x38b6ff,
    plumeCoreHex: 0xdcf7ff,
  };
}

// ===========================================================================
// 5. TIE/SA BOMBER
// ===========================================================================

/**
 * 2003 Clone Wars cel-shaded TIE/sa Bomber mesh (+Z forward, +Y up).
 * Iconic twin-hull double-cylinder fuselage:
 * - Starboard pilot pod (x = -1.15) with beveled 8-strut octagonal TIE viewport, glowing green HUD,
 *   black TIE pilot helmet, dorsal hatch & twin forward laser barrels
 * - Port ordnance pod (x = +1.15) with dual recessed torpedo/concussion-missile launch tubes,
 *   nose targeting sensor dish, bomb-sight blister & ventral glowing bomb-bay chute
 * - Thick armored cross-bridge linking the pods with dorsal communications array
 * - Curved bent-hexagonal solar wings using procedural solar-cell grid texture & thick beveled armor frames
 * - Twin rear ion thrusters.
 */
export function buildTieBomberMesh(opts: { eliteStripe?: boolean } = {}): BuiltShipMesh {
  const tex = getShipTextures();
  const model = new THREE.Group();

  const hullGrey = texturedToonMat(0x94a2b0, tex.imperialHull);
  const frameLight = texturedToonMat(0xb0bcc8, tex.imperialHull);
  const solarMat = texturedToonMat(0xffffff, tex.tieSolar);
  const charcoal = toonMat(0x3a424e);
  const dark = toonMat(0x1b2029);
  const redAccent = texturedToonMat(0xc0242c, tex.liveryStripe);
  const hudGreen = toonMat(0x0b2a14, { emissive: 0x36ff72, emissiveIntensity: 1.1 });
  const bombBayGlow = toonMat(0x3a1408, { emissive: 0xff6220, emissiveIntensity: 1.15 });
  const visorM = new THREE.MeshStandardMaterial({ color: 0x070a0f, roughness: 0.06, metalness: 0.92 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x102230,
    roughness: 0.08,
    metalness: 0.35,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });

  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: 0xff542e,
    transparent: true,
    opacity: 0.54,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: 0xffd28a,
    transparent: true,
    opacity: 0.90,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // ---- Starboard Hull Pod (x = -1.15): Pilot Cockpit Cylinder ----
  const stbdX = -1.15;
  const stbdBody = new THREE.Mesh(new THREE.CylinderGeometry(0.90, 0.90, 3.12, 16).rotateX(Math.PI / 2), hullGrey);
  stbdBody.position.set(stbdX, 0, -0.05);
  addInkOutline(stbdBody, 1.028);

  const stbdFwd = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.90, 0.50, 16).rotateX(Math.PI / 2), hullGrey);
  stbdFwd.position.set(stbdX, 0, 1.75);
  addInkOutline(stbdFwd, 1.03);

  const stbdRear = new THREE.Mesh(new THREE.CylinderGeometry(0.90, 0.70, 0.48, 16).rotateX(Math.PI / 2), charcoal);
  stbdRear.position.set(stbdX, 0, -1.84);
  addInkOutline(stbdRear, 1.03);

  for (const bz of [0.68, -0.78]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.928, 0.928, 0.24, 16).rotateX(Math.PI / 2), charcoal);
    band.position.set(stbdX, 0, bz);
    model.add(band);
  }

  // Beveled 8-strut octagonal TIE front viewport + glowing green HUD + TIE pilot on starboard pod
  const viewport = buildTieOctagonalViewport(0.58, frameLight, dark, hudGreen, glass, visorM);
  viewport.position.set(stbdX, 0.02, 2.07);
  model.add(stbdBody, stbdFwd, stbdRear, viewport);

  // Starboard dorsal pilot hatch + twin forward chin green laser cannons (2 muzzle flashes)
  const hatch = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.14, 8), charcoal);
  hatch.position.set(stbdX, 0.92, 0.12);
  const hatchCap = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.34, 0.17, 8), frameLight);
  hatchCap.position.set(stbdX, 0.93, 0.12);
  const chinMount = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.24, 0.62), charcoal);
  chinMount.position.set(stbdX, -0.76, 1.56);
  model.add(hatch, hatchCap, chinMount);

  const muzzleFlashes: THREE.Group[] = [];
  const muzzleOffsets: THREE.Vector3[] = [];
  for (const s of [-1, 1]) {
    const cx = stbdX + s * 0.21;
    const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.062, 0.60, 8).rotateX(Math.PI / 2), dark);
    cannon.position.set(cx, -0.78, 2.04);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.066, 0.13, 8).rotateX(Math.PI / 2), frameLight);
    tip.position.set(cx, -0.78, 2.35);
    const flash = makeMuzzleFlash(0x52ff72);
    flash.position.set(cx, -0.78, 2.48);
    model.add(cannon, tip, flash);
    muzzleFlashes.push(flash);
    muzzleOffsets.push(new THREE.Vector3(cx, -0.78, 2.50));
  }

  // ---- Port Hull Pod (x = +1.15): Heavy Ordnance / Proton-Bomb Bay Cylinder ----
  const portX = 1.15;
  const portBody = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 3.24, 16).rotateX(Math.PI / 2), hullGrey);
  portBody.position.set(portX, 0, -0.05);
  addInkOutline(portBody, 1.028);

  const portFwd = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.95, 0.52, 16).rotateX(Math.PI / 2), hullGrey);
  portFwd.position.set(portX, 0, 1.83);
  addInkOutline(portFwd, 1.03);

  const portRear = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.74, 0.46, 16).rotateX(Math.PI / 2), charcoal);
  portRear.position.set(portX, 0, -1.90);
  addInkOutline(portRear, 1.03);

  for (const bz of [0.74, -0.82]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.978, 0.978, 0.28, 16).rotateX(Math.PI / 2), charcoal);
    band.position.set(portX, 0, bz);
    model.add(band);
  }
  const magazineRidge = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.20, 2.58), charcoal);
  magazineRidge.position.set(portX, 0.95, -0.08);
  addInkOutline(magazineRidge, 1.04);

  // Port nose targeting sensor dish + glowing optical spike
  const dishCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.54, 0.14, 14).rotateX(Math.PI / 2), charcoal);
  dishCollar.position.set(portX, 0.22, 2.11);
  const dishFace = new THREE.Mesh(new THREE.CircleGeometry(0.41, 14), dark);
  dishFace.position.set(portX, 0.22, 2.185);
  const dishRing = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.032, 6, 12), frameLight);
  dishRing.position.set(portX, 0.22, 2.19);
  const sensorProbe = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.058, 0.36, 8).rotateX(Math.PI / 2), charcoal);
  sensorProbe.position.set(portX, 0.22, 2.32);
  const sensorEye = new THREE.Mesh(new THREE.SphereGeometry(0.044, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
  sensorEye.position.set(portX, 0.22, 2.51);

  // Dual forward torpedo / concussion-missile launch tubes on the port ordnance nose
  for (const s of [-1, 1]) {
    const tx = portX + s * 0.28;
    const launchTube = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.155, 0.42, 10).rotateX(Math.PI / 2), charcoal);
    launchTube.position.set(tx, -0.34, 2.02);
    addInkOutline(launchTube, 1.05);
    const tubeBore = new THREE.Mesh(new THREE.CircleGeometry(0.105, 10), dark);
    tubeBore.position.set(tx, -0.34, 2.235);
    const tubeGlow = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.018, 6, 10), bombBayGlow);
    tubeGlow.position.set(tx, -0.34, 2.24);
    model.add(launchTube, tubeBore, tubeGlow);
  }

  // Forward underslung bomb-sight blister + ventral glowing proton-bomb chute bay
  const sightBlister = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.26, 0.76), charcoal);
  sightBlister.position.set(portX, -0.78, 1.48);
  addInkOutline(sightBlister, 1.04);
  const sightLens = new THREE.Mesh(new THREE.CircleGeometry(0.10, 10), new THREE.MeshBasicMaterial({ color: 0xff6a28 }));
  sightLens.position.set(portX, -0.78, 1.87);

  const bombChute = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.50, 0.46, 12), charcoal);
  bombChute.position.set(portX, -0.96, -0.15);
  addInkOutline(bombChute, 1.04);
  const bombBayRing = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.045, 6, 12).rotateX(Math.PI / 2), frameLight);
  bombBayRing.position.set(portX, -1.18, -0.15);
  const bombBayCore = new THREE.Mesh(new THREE.CircleGeometry(0.38, 12).rotateX(Math.PI / 2), bombBayGlow);
  bombBayCore.position.set(portX, -1.186, -0.15);
  const bombSeam = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.04, 0.78), charcoal);
  bombSeam.position.set(portX, -1.195, -0.15);

  model.add(
    portBody, portFwd, portRear, magazineRidge,
    dishCollar, dishFace, dishRing, sensorProbe, sensorEye,
    sightBlister, sightLens, bombChute, bombBayRing, bombBayCore, bombSeam,
  );

  // ---- Thick Armored Cross-Bridge Linking the Pods + Dorsal Communications Array ----
  const bridgeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.58, 2.22, 10).rotateZ(Math.PI / 2), charcoal);
  bridgeTube.position.set(0, 0, -0.08);
  addInkOutline(bridgeTube, 1.035);

  const bridgeSaddle = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.82, 1.94), hullGrey);
  bridgeSaddle.position.set(0, 0.04, -0.08);
  addInkOutline(bridgeSaddle, 1.03);

  const bridgeGreeble = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.20, 1.48), charcoal);
  bridgeGreeble.position.set(0, 0.50, -0.08);

  const torpedoChute = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 1.68, 8).rotateX(Math.PI / 2), charcoal);
  torpedoChute.position.set(-0.18, 0.36, 0.38);

  // Dorsal communications & targeting sensor array mounted on the cross-bridge
  const commBase = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 0.54), frameLight);
  commBase.position.set(0.06, 0.66, -0.34);
  const commDish = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.09, 0.12, 10).rotateX(Math.PI / 2), frameLight);
  commDish.position.set(0.06, 0.86, -0.18);
  const commMastL = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.032, 0.54, 6), dark);
  commMastL.position.set(-0.16, 0.94, -0.46);
  commMastL.rotation.x = -0.22;
  const commMastR = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.032, 0.42, 6), dark);
  commMastR.position.set(0.24, 0.88, -0.42);
  commMastR.rotation.x = -0.18;

  model.add(bridgeTube, bridgeSaddle, bridgeGreeble, torpedoChute, commBase, commDish, commMastL, commMastR);

  // ---- Twin Rear Ion Thrusters ----
  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const plumeOuterG = new THREE.ConeGeometry(0.28, 1.98, 12, 1, true).translate(0, 0.99, 0).rotateX(-Math.PI / 2);
  const plumeCoreG = new THREE.ConeGeometry(0.15, 1.24, 10).translate(0, 0.62, 0).rotateX(-Math.PI / 2);

  for (const [podX, rearZ] of [[stbdX, -2.08], [portX, -2.15]] as const) {
    const port = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.40, 0.26, 12).rotateX(Math.PI / 2), charcoal);
    port.position.set(podX, 0, rearZ);
    const portRing = new THREE.Mesh(new THREE.TorusGeometry(0.30, 0.028, 6, 12), frameLight);
    portRing.position.set(podX, 0, rearZ - 0.12);
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.26, 12), new THREE.MeshBasicMaterial({ color: 0xff5430 }));
    glow.position.set(podX, 0, rearZ - 0.135);
    glow.rotation.y = Math.PI;
    const plume = makePlume(plumeOuterG, plumeCoreG, plumeOuterMat, plumeCoreMat);
    plume.position.set(podX, 0, rearZ - 0.125);
    model.add(port, portRing, glow, plume);
    engines.push(glow);
    plumes.push(plume);
  }

  // ---- Curved Bent-Hexagonal TIE Bomber Solar Wings & Wide Hexagonal Pylons ----
  const makeSlabGeo = (pts: [number, number][], cy: number, depth: number, uvScale: number, bevel = false) => {
    const sh = new THREE.Shape();
    sh.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
    sh.closePath();
    const g = rescaleUVs(
      new THREE.ExtrudeGeometry(
        sh,
        bevel
          ? { depth, bevelEnabled: true, bevelThickness: 0.028, bevelSize: 0.024, bevelSegments: 1 }
          : { depth, bevelEnabled: false },
      ),
      uvScale,
    );
    g.translate(0, -cy, -depth / 2);
    g.rotateY(-Math.PI / 2);
    return g;
  };

  // Vertical center wing section + upper/lower bent hexagonal slabs (beveled frames + procedural solar grid panels)
  const midFrameGeo = makeSlabGeo([[-2.18, -0.82], [2.18, -0.82], [2.18, 0.82], [-2.18, 0.82]], 0, 0.14, 0.30, true);
  const midPanelGeo = makeSlabGeo([[-1.94, -0.66], [1.94, -0.66], [1.94, 0.66], [-1.94, 0.66]], 0, 0.21, 0.44, false);

  const upFrameGeo = makeSlabGeo([[-2.18, 0], [2.18, 0], [1.38, 1.62], [-1.38, 1.62]], 0.81, 0.14, 0.30, true);
  const upPanelGeo = makeSlabGeo([[-1.92, 0.14], [1.92, 0.14], [1.22, 1.44], [-1.22, 1.44]], 0.81, 0.21, 0.44, false);

  const loFrameGeo = makeSlabGeo([[-1.38, -1.62], [1.38, -1.62], [2.18, 0], [-2.18, 0]], -0.81, 0.14, 0.30, true);
  const loPanelGeo = makeSlabGeo([[-1.22, -1.44], [1.22, -1.44], [1.92, -0.14], [-1.92, -0.14]], -0.81, 0.21, 0.44, false);

  const contrailOffsets: THREE.Vector3[] = [];

  for (const side of [-1, 1] as const) {
    // Wide hexagonal outer pylon with structural collars & wing hub
    const pylon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.44, 1.15, 6).rotateZ(-side * (Math.PI / 2)),
      hullGrey,
    );
    pylon.position.set(side * 2.40, 0, -0.08);
    addInkOutline(pylon, 1.035);

    const pylonCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.40, 0.40, 0.20, 6).rotateZ(Math.PI / 2), frameLight);
    pylonCollar.position.set(side * 2.38, 0, -0.08);

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.32, 6).rotateZ(Math.PI / 2), charcoal);
    hub.position.set(side * 2.90, 0, -0.08);
    addInkOutline(hub, 1.04);
    model.add(pylon, pylonCollar, hub);

    if (opts.eliteStripe) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.30, 6).rotateZ(Math.PI / 2), redAccent);
      band.position.set(side * 2.38, 0, -0.08);
      model.add(band);
    }

    const wingX = side * 2.96;
    const wingZ = -0.08;

    // Vertical mid-section + structural armor ribs
    const midFrame = new THREE.Mesh(midFrameGeo, hullGrey);
    midFrame.position.set(wingX, 0, wingZ);
    addInkOutline(midFrame, 1.022);
    const midPanel = new THREE.Mesh(midPanelGeo, solarMat);
    midPanel.position.set(wingX, 0, wingZ);
    const midHorizRib = new THREE.Mesh(new THREE.BoxGeometry(0.225, 0.16, 4.30), charcoal);
    midHorizRib.position.set(wingX, 0, wingZ);
    const midVertRib = new THREE.Mesh(new THREE.BoxGeometry(0.225, 1.60, 0.22), charcoal);
    midVertRib.position.set(wingX, 0, wingZ);
    model.add(midFrame, midPanel, midHorizRib, midVertRib);

    // Upper (+1) & Lower (-1) bent-inward hexagonal wing halves
    for (const vert of [1, -1] as const) {
      const knuckle = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 4.38, 8).rotateX(Math.PI / 2), frameLight);
      knuckle.position.set(wingX, vert * 0.81, wingZ);
      model.add(knuckle);

      const wingPivot = new THREE.Group();
      wingPivot.position.set(wingX, vert * 0.80, wingZ);
      wingPivot.rotation.z = side * vert * 0.58;

      const fMesh = new THREE.Mesh(vert > 0 ? upFrameGeo : loFrameGeo, opts.eliteStripe && vert > 0 ? frameLight : hullGrey);
      fMesh.position.y = vert * 0.81;
      addInkOutline(fMesh, 1.022);

      const pMesh = new THREE.Mesh(vert > 0 ? upPanelGeo : loPanelGeo, solarMat);
      pMesh.position.y = vert * 0.81;

      const centerRib = new THREE.Mesh(new THREE.BoxGeometry(0.225, 1.56, 0.20), charcoal);
      centerRib.position.y = vert * 0.81;

      for (const zs of [-1, 1]) {
        const diagRib = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.62, 0.13), charcoal);
        diagRib.position.set(0, vert * 0.81, zs * 1.12);
        diagRib.rotation.x = vert * zs * -0.26;
        wingPivot.add(diagRib);
      }

      wingPivot.add(fMesh, pMesh, centerRib);
      model.add(wingPivot);
      wingPivot.updateMatrixWorld(true);

      if (vert > 0) {
        const rearTip = new THREE.Vector3(0, 1.62, -1.38).applyMatrix4(wingPivot.matrix);
        contrailOffsets.push(rearTip);
      }
    }
  }

  // Ventral landing skids (direct children of model named 'gear', gearHeight: 2.35)
  for (const podX of [stbdX, portX]) {
    const skidGroup = new THREE.Group();
    skidGroup.name = 'gear';
    for (const sz of [0.68, -0.78]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.38, 0.18), charcoal);
      leg.position.set(podX, -1.56, sz);
      skidGroup.add(leg);
    }
    const runner = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 2.25), dark);
    runner.position.set(podX, -2.28, -0.05);
    skidGroup.add(runner);
    model.add(skidGroup);
  }

  enableShipShadows(model);

  return {
    model,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets,
    contrailOffsets,
    gearHeight: 2.35,
    baseGlowHex: 0xff5430,
    boostGlowHex: 0xffd28a,
    plumeOuterHex: 0xff542e,
    plumeCoreHex: 0xffe29a,
  };
}

// ============================================================================
// Rogue Squadron 3D (1998) Low-Poly Gouraud Fighter Factory for Mobile Mode
// Ultra-fast shared Lambert materials & <100-triangle silhouettes with zero
// outline shells, zero shadows, and zero PBR/IBL fragment overhead.
// ============================================================================

interface RogueLiteCache {
  rebelIvory: THREE.MeshLambertMaterial;
  rebelRed: THREE.MeshLambertMaterial;
  republicMaroon: THREE.MeshLambertMaterial;
  rebelGold: THREE.MeshLambertMaterial;
  nabooYellow: THREE.MeshLambertMaterial;
  chromeSilver: THREE.MeshLambertMaterial;
  impGrey: THREE.MeshLambertMaterial;
  impDark: THREE.MeshLambertMaterial;
  tieSolar: THREE.MeshLambertMaterial;
  cisBrown: THREE.MeshLambertMaterial;
  bountyGreen: THREE.MeshLambertMaterial;
  canopy: THREE.MeshLambertMaterial;
  plumeConeGeo: THREE.BufferGeometry;
  engineDotGeo: THREE.BufferGeometry;
}

let ROGUE_CACHE: RogueLiteCache | null = null;

function getRogueLiteCache(): RogueLiteCache {
  if (ROGUE_CACHE) return ROGUE_CACHE;
  const tex = getShipTextures();
  ROGUE_CACHE = {
    rebelIvory: new THREE.MeshLambertMaterial({ color: 0xe8e3d8, map: tex.rebelHull }),
    rebelRed: new THREE.MeshLambertMaterial({ color: 0xb8342a, map: tex.liveryStripe }),
    republicMaroon: new THREE.MeshLambertMaterial({ color: 0x862220, map: tex.liveryStripe }),
    rebelGold: new THREE.MeshLambertMaterial({ color: 0xd6a032, map: tex.rebelHull }),
    nabooYellow: new THREE.MeshLambertMaterial({ color: 0xf0c22e, map: tex.rebelHull }),
    chromeSilver: new THREE.MeshLambertMaterial({ color: 0xd6e0ea }),
    impGrey: new THREE.MeshLambertMaterial({ color: 0x9aa6b4, map: tex.imperialHull }),
    impDark: new THREE.MeshLambertMaterial({ color: 0x3a434e }),
    tieSolar: new THREE.MeshLambertMaterial({ color: 0xffffff, map: tex.tieSolar, side: THREE.DoubleSide }),
    cisBrown: new THREE.MeshLambertMaterial({ color: 0x24529e, map: tex.imperialHull }),
    bountyGreen: new THREE.MeshLambertMaterial({ color: 0x4d6654, map: tex.imperialHull }),
    canopy: new THREE.MeshLambertMaterial({ color: 0x162230, emissive: 0x09131d }),
    plumeConeGeo: new THREE.ConeGeometry(0.28, 2.2, 6, 1, true).rotateX(-Math.PI / 2),
    engineDotGeo: new THREE.SphereGeometry(0.22, 6, 5),
  };
  return ROGUE_CACHE;
}

export function buildRogueLiteFighterMesh(variant: string, _elite = false): BuiltShipMesh {
  const rc = getRogueLiteCache();
  const model = new THREE.Group();

  const isTie =
    variant === 'tie_fighter' ||
    variant === 'tie_interceptor' ||
    variant === 'tie_bomber' ||
    variant === 'tie_phantom' ||
    variant === 'tie_defender' ||
    variant === 'tie_avenger';
  const isVulture = variant === 'vulture' || variant === 'vulture_tpm' || variant === 'tridroid' || variant === 'hyena' || variant === 'nantex';
  const isBlueIon =
    variant === 'ywing' ||
    variant === 'vwing' ||
    variant === 'firespray' ||
    variant === 'n1' ||
    variant === 'delta7' ||
    variant === 'delta7b' ||
    variant === 'eta2_anakin' ||
    variant === 'eta2_obiwan' ||
    variant === 'eta2_ahsoka' ||
    variant === 'eta2_mace' ||
    variant === 'eta2_mustafar' ||
    variant === 'eta2_utapau' ||
    variant === 'eta2_yoda' ||
    variant === 'uwing' ||
    variant === 'yt1300' ||
    variant === 'ravenclaw' ||
    variant === 'lambda' ||
    variant === 'cis_shuttle' ||
    variant === 'ewing' ||
    variant === 'v19' ||
    variant === 'laat' ||
    variant === 'cloud_car';

  const baseGlowHex = isTie ? 0x62ff96 : isVulture ? 0xff7038 : isBlueIon ? 0x5ae0ff : 0xff6e9a;
  const boostGlowHex = isTie ? 0xd8ffe6 : 0xffffff;
  const plumeOuterHex = isTie ? 0x3cff80 : isVulture ? 0xff4c24 : isBlueIon ? 0x3ec8ff : 0xff5a8a;
  const plumeCoreHex = 0xfff6ff;

  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: plumeOuterHex,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: plumeCoreHex,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const glowMat = new THREE.MeshBasicMaterial({ color: baseGlowHex });

  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const muzzleFlashes: THREE.Group[] = [];
  let muzzleOffsets: THREE.Vector3[] = [new THREE.Vector3(-1.6, 0, 2.8), new THREE.Vector3(1.6, 0, 2.8)];
  let contrailOffsets: THREE.Vector3[] = [new THREE.Vector3(-3.2, 0, -2.0), new THREE.Vector3(3.2, 0, -2.0)];

  const addEngine = (x: number, y: number, z: number, scale = 1.0) => {
    const dot = new THREE.Mesh(rc.engineDotGeo, glowMat);
    dot.position.set(x, y, z);
    dot.scale.setScalar(scale);
    model.add(dot);
    engines.push(dot);

    const pg = new THREE.Group();
    pg.position.set(x, y, z - 0.1);
    const cone = new THREE.Mesh(rc.plumeConeGeo, plumeOuterMat);
    cone.scale.set(scale, scale, scale);
    cone.position.z = -1.1 * scale;
    pg.add(cone);
    model.add(pg);
    plumes.push(pg);
  };

  if (variant === 'tie_fighter') {
    const pod = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 1), rc.impGrey);
    const strut = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.34, 0.38), rc.impGrey);
    const viewport = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.2, 6).rotateX(Math.PI / 2), rc.canopy);
    viewport.position.z = 0.88;
    model.add(pod, strut, viewport);
    for (const s of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.CylinderGeometry(2.55, 2.55, 0.10, 6).rotateZ(Math.PI / 2), rc.tieSolar);
      wing.position.x = s * 1.95;
      model.add(wing);
    }
    addEngine(0, 0, -0.95, 0.78);
    muzzleOffsets = [new THREE.Vector3(-0.35, -0.45, 1.2), new THREE.Vector3(0.35, -0.45, 1.2)];
  } else if (variant === 'tie_interceptor' || variant === 'tie_phantom' || variant === 'tie_defender' || variant === 'tie_avenger') {
    const pod = new THREE.Mesh(new THREE.OctahedronGeometry(0.9, 1), rc.impGrey);
    const strut = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.32, 0.36), rc.impGrey);
    model.add(pod, strut);
    for (const s of [-1, 1]) {
      for (const v of [-1, 1]) {
        const panel = new THREE.Mesh(new THREE.ConeGeometry(1.45, 3.8, 4).rotateX(Math.PI / 2), rc.tieSolar);
        panel.scale.set(0.12, 0.95, 1.0);
        panel.position.set(s * 1.65, v * 0.82, 0.35);
        panel.rotation.z = s * v * 0.52;
        model.add(panel);
      }
    }
    addEngine(0, 0, -0.92, 0.78);
    muzzleOffsets = [new THREE.Vector3(-1.8, 0.4, 2.2), new THREE.Vector3(1.8, -0.4, 2.2)];
  } else if (variant === 'tie_bomber') {
    for (const px of [-0.95, 0.95]) {
      const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.76, 3.6, 6).rotateX(Math.PI / 2), rc.impGrey);
      hull.position.x = px;
      model.add(hull);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.35, 0.85), rc.impGrey);
    model.add(bridge);
    for (const s of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.4, 3.4), rc.tieSolar);
      wing.position.x = s * 2.3;
      wing.rotation.z = -s * 0.28;
      model.add(wing);
    }
    addEngine(-0.95, 0, -1.85, 0.82);
    addEngine(0.95, 0, -1.85, 0.82);
  } else if (variant === 'vulture' || variant === 'vulture_tpm' || variant === 'hyena') {
    const tpm = variant === 'vulture_tpm';
    const bodyMat = tpm ? rc.cisBrown : rc.chromeSilver;
    const stripeMat = rc.cisBrown;
    const headMat = tpm ? rc.cisBrown : rc.impDark;
    const core = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.65, 3.4), bodyMat);
    const dorsalStripe = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.22, 1.8), stripeMat);
    dorsalStripe.position.set(0, 0.24, -0.1);
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.4, 5).rotateX(Math.PI / 2), headMat);
    head.position.set(0, 0.18, 1.4);
    model.add(core, dorsalStripe, head);
    for (const s of [-1, 1]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.22, 0.7), rc.impDark);
      pylon.position.set(s * 0.95, 0, -0.2);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.85, 4.2), bodyMat);
      blade.position.set(s * 1.55, 0, 0.35);
      const blueBand = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.87, 1.65), stripeMat);
      blueBand.position.set(s * 1.55, 0, 0.35);
      model.add(pylon, blade, blueBand);
    }
    addEngine(-0.35, 0, -1.75, 0.72);
    addEngine(0.35, 0, -1.75, 0.72);
  } else if (variant === 'tridroid') {
    const sphere = new THREE.Mesh(new THREE.OctahedronGeometry(0.92, 1), rc.impDark);
    model.add(sphere);
    for (let k = 0; k < 3; k++) {
      const ang = (k / 3) * Math.PI * 2 + Math.PI / 2;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.45, 4.4), rc.impGrey);
      arm.position.set(Math.cos(ang) * 1.15, Math.sin(ang) * 1.15, 0.25);
      arm.rotation.z = ang - Math.PI / 2;
      model.add(arm);
    }
    addEngine(0, 0, -1.85, 0.92);
    muzzleOffsets = [new THREE.Vector3(0, 0, 2.6)];
  } else if (variant === 'awing' || variant === 'vwing' || variant === 'nantex') {
    const wedge = new THREE.Mesh(new THREE.ConeGeometry(1.65, 4.8, 4).rotateX(Math.PI / 2), variant === 'awing' ? rc.rebelIvory : rc.impGrey);
    wedge.scale.set(1.15, 0.42, 1.0);
    const noseStripe = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.28, 2.6), rc.rebelRed);
    noseStripe.position.set(0, 0.16, 0.4);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.42, 1.35), rc.canopy);
    glass.position.set(0, 0.34, -0.25);
    model.add(wedge, noseStripe, glass);
    for (const s of [-1, 1]) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.25, 1.5), rc.rebelRed);
      fin.position.set(s * 1.35, 0.2, -1.45);
      fin.rotation.z = -s * 0.25;
      model.add(fin);
      addEngine(s * 0.78, 0, -2.35, 0.85);
    }
  } else if (variant === 'ywing') {
    const head = new THREE.Mesh(new THREE.ConeGeometry(1.1, 2.6, 5).rotateX(Math.PI / 2), rc.rebelGold);
    head.scale.set(1.15, 0.48, 1.0);
    head.position.z = 2.1;
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.55, 3.2), rc.rebelIvory);
    const crossbar = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.34, 0.72), rc.impGrey);
    crossbar.position.z = -0.6;
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.38, 1.2), rc.canopy);
    glass.position.set(0, 0.32, 1.9);
    model.add(head, spine, crossbar, glass);
    for (const s of [-1, 1]) {
      const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.42, 5.2, 6).rotateX(Math.PI / 2), rc.rebelIvory);
      nacelle.position.set(s * 2.15, 0, -1.8);
      model.add(nacelle);
      addEngine(s * 2.15, 0, -4.4, 0.92);
    }
  } else if (variant === 'n1') {
    const fuse = new THREE.Mesh(new THREE.ConeGeometry(0.75, 5.6, 6).rotateX(Math.PI / 2), rc.nabooYellow);
    fuse.scale.set(1.0, 0.65, 1.0);
    const chromeNose = new THREE.Mesh(new THREE.ConeGeometry(0.66, 2.0, 6).rotateX(Math.PI / 2), rc.chromeSilver);
    chromeNose.scale.set(1.0, 0.62, 1.0);
    chromeNose.position.z = 2.2;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.14, 1.15), rc.nabooYellow);
    wing.position.z = 1.05;
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.38, 1.2), rc.canopy);
    glass.position.set(0, 0.34, -0.1);
    model.add(fuse, chromeNose, wing, glass);
    for (const s of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.22, 3.2, 6).rotateX(Math.PI / 2), rc.chromeSilver);
      pod.position.set(s * 2.55, -0.1, 0.85);
      model.add(pod);
      addEngine(s * 2.55, -0.1, -0.75, 0.78);
    }
  } else if (variant === 'delta7' || variant === 'delta7b' || variant === 'eta2_anakin' || variant === 'eta2_obiwan' || variant === 'eta2_ahsoka' || variant === 'eta2_mace' || variant === 'eta2_mustafar' || variant === 'eta2_utapau' || variant === 'eta2_yoda') {
    const primaryMat =
      variant === 'eta2_anakin' || variant === 'delta7b'
        ? rc.nabooYellow
        : variant === 'eta2_mace'
          ? applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x6a32cc, roughness: 0.36, metalness: 0.42 }), 'republicArmor', { repeatX: 2, repeatY: 2 })
          : variant === 'eta2_mustafar'
            ? applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x1e6a3c, roughness: 0.36, metalness: 0.42 }), 'republicArmor', { repeatX: 2, repeatY: 2 })
            : variant === 'eta2_yoda'
              ? applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x3e6b46, roughness: 0.38, metalness: 0.36 }), 'republicArmor', { repeatX: 2, repeatY: 2 })
              : variant === 'eta2_utapau'
                ? applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x1e56ae, roughness: 0.36, metalness: 0.42 }), 'republicArmor', { repeatX: 2, repeatY: 2 })
                : rc.rebelRed;
    const wedge = new THREE.Mesh(new THREE.ConeGeometry(1.55, 5.8, 4).rotateX(Math.PI / 2), primaryMat);
    wedge.scale.set(1.35, 0.28, 1.0);
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.34, 4.4), rc.rebelIvory);
    spine.position.set(0, 0.16, -0.2);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.42, 1.35), rc.canopy);
    glass.position.set(0, 0.38, -1.05);
    model.add(wedge, spine, glass);
    if (variant !== 'delta7' && variant !== 'delta7b' && variant !== 'eta2_yoda') {
      for (const s of [-1, 1]) {
        for (const v of [-1, 1]) {
          const rad = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.05, 1.45), primaryMat);
          rad.position.set(s * 2.1, v * 0.55, -0.8);
          rad.rotation.z = -s * v * 0.28;
          model.add(rad);
        }
      }
    }
    addEngine(-0.48, -0.05, -2.8, 0.8);
    addEngine(0.48, -0.05, -2.8, 0.8);
  } else if (variant === 'bwing' || variant === 'lambda') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 4.4), variant === 'lambda' ? rc.rebelIvory : rc.impGrey);
    const dorsalFin = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.8, 1.9), variant === 'lambda' ? rc.rebelIvory : rc.impGrey);
    dorsalFin.position.set(0, 2.1, -0.4);
    model.add(body, dorsalFin);
    for (const s of [-1, 1]) {
      const foil = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.14, 1.5), rc.rebelIvory);
      foil.position.set(s * 1.6, -0.35, -0.2);
      foil.rotation.z = variant === 'lambda' ? -s * 0.55 : 0;
      model.add(foil);
    }
    if (variant === 'lambda') {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.22, 0.16), glowMat);
      bar.position.set(0, 0, -2.25);
      bar.userData.isHorizontalBar = true;
      model.add(bar);
      engines.push(bar);

      const pg = new THREE.Group();
      pg.position.set(0, 0, -2.35);
      pg.userData.isHorizontalBar = true;
      const wake = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.18, 1.65), plumeOuterMat);
      wake.position.z = -0.82;
      const coreWake = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.10, 1.10), plumeCoreMat);
      coreWake.position.z = -0.55;
      pg.add(wake, coreWake);
      model.add(pg);
      plumes.push(pg);
    } else {
      addEngine(-0.38, 0, -2.25, 0.85);
      addEngine(0.38, 0, -2.25, 0.85);
    }
  } else if (variant === 'yt1300' || variant === 'ravenclaw' || variant === 'firespray') {
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(2.8, 3.0, 0.95, 8),
      variant === 'firespray' ? rc.bountyGreen : rc.rebelIvory,
    );
    if (variant === 'firespray') disc.rotation.x = 0.42;
    const mandibleL = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.55, 2.6), variant === 'firespray' ? rc.rebelRed : rc.rebelIvory);
    mandibleL.position.set(-0.9, 0, 2.5);
    const mandibleR = mandibleL.clone();
    mandibleR.position.x = 0.9;
    model.add(disc, mandibleL, mandibleR);
    addEngine(-0.9, 0, -2.6, 1.05);
    addEngine(0.9, 0, -2.6, 1.05);
  } else if (variant === 'cloud_car') {
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.36, 1.45), rc.impGrey);
    bridge.position.set(0, -0.35, 0.25);
    const engineHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.42, 1.8, 6).rotateX(Math.PI / 2), rc.impDark);
    engineHousing.position.set(0, -0.62, 0.25);
    model.add(bridge, engineHousing);
    for (const s of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.ConeGeometry(0.92, 5.4, 6).rotateX(Math.PI / 2), rc.rebelRed);
      pod.scale.set(1.0, 0.72, 1.0);
      pod.position.set(s * 2.35, -0.25, 1.45);
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.46, 1.25), rc.canopy);
      canopy.position.set(s * 2.15, 0.22, 0.35);
      model.add(pod, canopy);
    }
    addEngine(0, -0.62, -0.65, 0.92);
    muzzleOffsets = [new THREE.Vector3(-2.35, -0.35, 4.1), new THREE.Vector3(2.35, -0.35, 4.1)];
    contrailOffsets = [new THREE.Vector3(-3.3, -0.35, 0.3), new THREE.Vector3(3.3, -0.35, 0.3)];
  } else if (variant === 'snowspeeder') {
    const wedge = new THREE.Mesh(new THREE.ConeGeometry(2.8, 6.2, 4).rotateX(Math.PI / 2), rc.rebelIvory);
    wedge.scale.set(1.18, 0.28, 1.0);
    wedge.position.set(0, -0.05, 0.35);
    const aftBlock = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.65, 2.2), rc.impGrey);
    aftBlock.position.set(0, 0.05, -2.15);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.12, 1.15), rc.rebelRed);
    stripe.position.set(0, 0.22, -0.65);
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.56, 2.15), rc.canopy);
    canopy.position.set(0, 0.42, -0.35);
    model.add(wedge, aftBlock, stripe, canopy);
    for (const s of [-1, 1]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.10, 4.4, 6).rotateX(Math.PI / 2), rc.impDark);
      barrel.position.set(s * 1.55, 0.02, 1.85);
      model.add(barrel);
    }
    muzzleOffsets = [new THREE.Vector3(-1.55, 0.02, 4.05), new THREE.Vector3(1.55, 0.02, 4.05)];
    contrailOffsets = [new THREE.Vector3(-3.3, -0.1, -1.8), new THREE.Vector3(3.3, -0.1, -1.8)];
  } else if (variant === 'v19') {
    const hull = new THREE.Mesh(new THREE.ConeGeometry(1.15, 5.2, 6).rotateX(Math.PI / 2), rc.rebelIvory);
    hull.scale.set(1.35, 0.62, 1.0);
    const noseStripe = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 1.85), rc.republicMaroon);
    noseStripe.position.set(0, 0.36, 1.45);
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.48, 1.35), rc.canopy);
    canopy.position.set(0, 0.44, 0.45);
    const centerFin = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.8, 1.45), rc.rebelIvory);
    centerFin.position.set(0, -2.0, -0.6);
    const centerFinTip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.92, 1.48), rc.republicMaroon);
    centerFinTip.position.set(0, -3.45, -0.6);
    const centerFinLead = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.9, 0.36), rc.republicMaroon);
    centerFinLead.position.set(0, -1.9, 0.02);
    model.add(hull, noseStripe, canopy, centerFin, centerFinTip, centerFinLead);
    for (const s of [-1, 1]) {
      const wingGrp = new THREE.Group();
      wingGrp.position.set(s * 2.8, -1.25, 0.4);
      wingGrp.rotation.z = -s * 0.58;
      const wing = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.12, 1.35), rc.rebelIvory);
      const wingBand = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.14, 1.37), rc.republicMaroon);
      wingBand.position.x = -s * 0.85;
      const wingTipStripe = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 1.25), rc.republicMaroon);
      wingTipStripe.position.x = s * 1.35;
      const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.9, 5).rotateX(Math.PI / 2), rc.impDark);
      cannon.position.set(s * 2.05, 0, 0.85);
      wingGrp.add(wing, wingBand, wingTipStripe, cannon);
      const shoulderBand = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.46, 1.45), rc.republicMaroon);
      shoulderBand.position.set(s * 1.45, 0.16, -0.85);
      model.add(wingGrp, shoulderBand);
      addEngine(s * 1.45, 0.18, -2.35, 0.85);
    }
    muzzleOffsets = [new THREE.Vector3(-4.5, -2.2, 1.6), new THREE.Vector3(4.5, -2.2, 1.6)];
    contrailOffsets = [new THREE.Vector3(-4.6, -2.3, -0.4), new THREE.Vector3(4.6, -2.3, -0.4)];
  } else if (variant === 'arc170') {
    // Episode III: Revenge of the Sith ARC-170 Heavy Fighter (off-white hull + Republic maroon nose, spine, cowlings & main wing blocks)
    const fuse = new THREE.Mesh(new THREE.ConeGeometry(0.76, 4.6, 6).rotateX(Math.PI / 2), rc.rebelIvory);
    fuse.scale.set(0.95, 0.68, 1.0);
    fuse.position.z = -0.15;
    const noseCone = new THREE.Mesh(new THREE.ConeGeometry(0.46, 2.0, 6).rotateX(Math.PI / 2), rc.republicMaroon);
    noseCone.scale.set(0.92, 0.66, 1.0);
    noseCone.position.z = 2.75;
    const aftBox = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.84, 2.8), rc.rebelIvory);
    aftBox.position.z = -1.55;
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.16, 4.2), rc.republicMaroon);
    spine.position.set(0, 0.43, 0.1);
    const fwdGlass = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.44, 1.45), rc.canopy);
    fwdGlass.position.set(0, 0.48, -0.25);
    const aftGlass = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.38, 1.05), rc.canopy);
    aftGlass.position.set(0, 0.46, -1.95);
    model.add(fuse, noseCone, aftBox, spine, fwdGlass, aftGlass);

    const mainSpan = 4.65;
    const foilSpan = 3.25;
    for (const s of [-1, 1]) {
      // Sweeping horizontal main wing with Episode III Republic maroon armor block & heavy wingtip cannon
      const mainWing = new THREE.Mesh(new THREE.BoxGeometry(mainSpan, 0.12, 1.52), rc.rebelIvory);
      mainWing.position.set(s * (0.65 + mainSpan * 0.5), -0.04, -1.1);
      const mainMaroon = new THREE.Mesh(new THREE.BoxGeometry(mainSpan * 0.62, 0.14, 0.92), rc.republicMaroon);
      mainMaroon.position.set(s * (0.85 + mainSpan * 0.38), -0.04, -0.92);
      const tipLaser = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 2.9, 5).rotateX(Math.PI / 2), rc.impDark);
      tipLaser.position.set(s * (0.65 + mainSpan), -0.04, -0.05);
      // Twin cylindrical engine nacelle with Republic maroon cowling ring
      const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 2.7, 7).rotateX(Math.PI / 2), rc.rebelIvory);
      nacelle.position.set(s * 0.96, 0.05, -1.45);
      const nacelleBand = new THREE.Mesh(new THREE.CylinderGeometry(0.375, 0.375, 0.62, 7).rotateX(Math.PI / 2), rc.republicMaroon);
      nacelleBand.position.set(s * 0.96, 0.05, -0.65);
      model.add(mainWing, mainMaroon, tipLaser, nacelle, nacelleBand);

      // Upper & lower split auxiliary S-foil radiator blades
      for (const ang of [-0.28, 0.28]) {
        const fGrp = new THREE.Group();
        fGrp.position.set(s * 0.85, 0, -1.28);
        fGrp.rotation.z = s * ang;
        const foil = new THREE.Mesh(new THREE.BoxGeometry(foilSpan, 0.08, 0.92), rc.rebelIvory);
        foil.position.x = s * (foilSpan * 0.5);
        const foilStripe = new THREE.Mesh(new THREE.BoxGeometry(foilSpan * 0.72, 0.095, 0.24), rc.republicMaroon);
        foilStripe.position.set(s * (foilSpan * 0.48), 0, 0.30);
        fGrp.add(foil, foilStripe);
        model.add(fGrp);
      }
      addEngine(s * 0.96, 0.05, -2.82, 0.86);
    }
    muzzleOffsets = [new THREE.Vector3(-(0.65 + mainSpan), -0.04, 1.4), new THREE.Vector3(0.65 + mainSpan, -0.04, 1.4)];
    contrailOffsets = [new THREE.Vector3(-(0.65 + mainSpan), 0.1, -1.8), new THREE.Vector3(0.65 + mainSpan, 0.1, -1.8)];
  } else if (variant === 'laat') {
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.55, 1.55, 5.6), rc.rebelIvory);
    cabin.position.set(0, -0.25, -0.4);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.92, 2.8, 5).rotateX(Math.PI / 2), rc.republicMaroon);
    nose.scale.set(0.95, 0.78, 1.0);
    nose.position.set(0, -0.25, 3.6);
    const canopyLower = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.56, 1.4), rc.canopy);
    canopyLower.position.set(0, 0.36, 2.25);
    const canopyUpper = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.52, 1.3), rc.canopy);
    canopyUpper.position.set(0, 0.78, 1.15);
    model.add(cabin, nose, canopyLower, canopyUpper);
    for (const s of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 3.6, 6).rotateX(Math.PI / 2), rc.republicMaroon);
      pod.position.set(s * 0.68, 0.96, -1.55);
      const wing = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.14, 1.85), rc.rebelIvory);
      wing.position.set(s * 2.45, 0.10, -0.35);
      wing.rotation.z = -s * 0.36;
      const wingStripe = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.16, 1.87), rc.republicMaroon);
      wingStripe.position.set(s * 1.65, 0.22, -0.35);
      wingStripe.rotation.z = -s * 0.36;
      model.add(pod, wing, wingStripe);
      addEngine(s * 0.68, 0.96, -3.38, 0.88);
    }
    muzzleOffsets = [new THREE.Vector3(-0.42, -0.82, 4.4), new THREE.Vector3(0.42, -0.82, 4.4)];
    contrailOffsets = [new THREE.Vector3(-4.2, -0.6, -0.8), new THREE.Vector3(4.2, -0.6, -0.8)];
  } else {
    // Classic Rogue Squadron X-Wing / Z-95 / E-Wing / U-Wing
    const isFlatWing = variant === 'z95' || variant === 'ewing' || variant === 'uwing';
    const fuse = new THREE.Mesh(new THREE.ConeGeometry(0.76, 6.4, 6).rotateX(Math.PI / 2), rc.rebelIvory);
    fuse.scale.set(0.95, 0.68, 1.0);
    fuse.position.z = 0.4;
    const aftBox = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.82, 2.6), rc.rebelIvory);
    aftBox.position.z = -1.4;
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.14, 3.8), rc.rebelRed);
    stripe.position.set(0, 0.42, 0.4);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.44, 1.55), rc.canopy);
    glass.position.set(0, 0.46, -0.35);
    model.add(fuse, aftBox, stripe, glass);

    const wingAngles = isFlatWing ? [0] : [-0.24, 0.24];
    const span = 3.6;
    for (const s of [-1, 1]) {
      for (const ang of wingAngles) {
        const wGroup = new THREE.Group();
        wGroup.position.set(s * 0.55, 0, -1.25);
        wGroup.rotation.z = s * ang;
        const wing = new THREE.Mesh(new THREE.BoxGeometry(span, 0.11, 1.38), rc.rebelIvory);
        wing.position.x = s * (span * 0.5);
        const laser = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.4, 5).rotateX(Math.PI / 2), rc.impGrey);
        laser.position.set(s * span, 0, 0.85);
        wGroup.add(wing, laser);
        model.add(wGroup);
      }
      addEngine(s * 0.88, 0.34, -2.72, 0.78);
      if (!isFlatWing) addEngine(s * 0.88, -0.34, -2.72, 0.78);
    }
    muzzleOffsets = [new THREE.Vector3(-span, 0.4, 0.8), new THREE.Vector3(span, -0.4, 0.8)];
    contrailOffsets = [new THREE.Vector3(-span, 0.3, -1.8), new THREE.Vector3(span, 0.3, -1.8)];
  }

  const ROGUE_LITE_CANON_SCALE: Record<string, number> = {
    tie_fighter: 1.35,
    tie_interceptor: 1.65,
    tie_phantom: 1.68,
    tie_defender: 1.62,
    tie_avenger: 1.68,
    tie_bomber: 1.85,
    vulture: 1.55,
    vulture_tpm: 1.55,
    hyena: 2.55,
    tridroid: 1.20,
    awing: 1.44,
    vwing: 1.64,
    nantex: 2.04,
    ywing: 2.08,
    n1: 1.83,
    delta7: 1.38,
    delta7b: 1.38,
    eta2_anakin: 0.95,
    eta2_obiwan: 0.95,
    eta2_ahsoka: 0.95,
    eta2_mace: 0.95,
    eta2_mustafar: 0.95,
    eta2_utapau: 0.95,
    eta2_yoda: 0.85,
    bwing: 2.60,
    lambda: 3.10,
    cis_shuttle: 3.10,
    yt1300: 4.80,
    ravenclaw: 3.20,
    firespray: 3.10,
    cloud_car: 1.11,
    snowspeeder: 0.73,
    v19: 1.28,
    laat: 2.35,
    arc170: 2.28,
    uwing: 2.75,
    starfighter: 1.65,
    xwing_t70: 1.65,
    z95: 1.58,
    ewing: 1.50,
  };
  const canonS = ROGUE_LITE_CANON_SCALE[variant] ?? 1.65;
  const root = new THREE.Group();
  model.scale.setScalar(canonS);
  root.add(model);

  return {
    model: root,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets: muzzleOffsets.map((v) => v.multiplyScalar(canonS)),
    contrailOffsets: contrailOffsets.map((v) => v.multiplyScalar(canonS)),
    gearHeight: 1.5 * canonS,
    baseGlowHex,
    boostGlowHex,
    plumeOuterHex,
    plumeCoreHex,
  };
}
