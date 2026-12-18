import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32, smoothstep } from '../core/math';
import { addInkOutline, toonMat } from '../core/toon';
import {
  animateAstromechDome,
  cloneFotgHangarAssetSync,
  cloneFotgModel,
  loadFotgHangarAsset,
  protectCustomShaderMaterial,
  type FotgHangarAssetKey,
} from '../entities/fotgModels';
import { FLATTEN_ZONES, SHARDS, TEMPLE, TRACK_WIDTH, WALKER_SPAWNS } from './layout';
import { Physics } from './physics';
import { PathSample, Surface, Terrain, WATER_LEVEL } from './terrain';
import { getTerrainPhotoTexture } from './terrainTextures';
import { applyPbrSurface } from './pbrMaterials';

export interface Shard { mesh: THREE.Mesh; pos: THREE.Vector3; taken: boolean }

export interface ForceProp {
  mesh: THREE.Object3D;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  radius: number;
  mass: number;
  home: THREE.Vector3;
  held: boolean;
  thrown: boolean;
  name: string;
}

export interface WorldBuild {
  shards: Shard[];
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  sky: Sky;
  trackStart: number;
  water: THREE.Mesh;
  forceProps: ForceProp[];
  workbenchPos: THREE.Vector3;
  holocronSpots: THREE.Vector3[];
  updateFX: (time: number, dt: number) => void;
  setIslandLightsActive: (active: boolean) => void;
}

// ---------------------------------------------------------------- cached 256x256 procedural textures
const TEX_CACHE: Record<string, THREE.CanvasTexture> = {};

function makeCanvas256(key: string, srgb: boolean, draw: (g: CanvasRenderingContext2D, c: HTMLCanvasElement) => void): THREE.CanvasTexture {
  if (TEX_CACHE[key]) return TEX_CACHE[key];
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  draw(g, c);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  TEX_CACHE[key] = t;
  return t;
}

function tileTex(base: THREE.CanvasTexture, rx: number, ry: number): THREE.CanvasTexture {
  const t = base.clone();
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.colorSpace = base.colorSpace;
  t.repeat.set(rx, ry);
  t.needsUpdate = true;
  return t;
}

/** Asphalt aggregate micro-grain + subtle dual tire-lane wear for roads & GT3 Meridian Ring. */
function getAsphaltTexture(): THREE.CanvasTexture {
  return makeCanvas256('asphalt', true, (g) => {
    const rnd = mulberry32(9101);
    g.fillStyle = '#e0e2e7';
    g.fillRect(0, 0, 256, 256);
    // subtle dual wheel-track wear & centre crown oil sheen (u aligns across ribbon width)
    for (const cx of [70, 186]) {
      const grd = g.createLinearGradient(cx - 34, 0, cx + 34, 0);
      grd.addColorStop(0, 'rgba(255,255,255,0)');
      grd.addColorStop(0.5, 'rgba(165,170,180,0.28)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(cx - 34, 0, 68, 256);
    }
    const centerOil = g.createLinearGradient(112, 0, 144, 0);
    centerOil.addColorStop(0, 'rgba(0,0,0,0)');
    centerOil.addColorStop(0.5, 'rgba(110,115,125,0.16)');
    centerOil.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = centerOil;
    g.fillRect(112, 0, 32, 256);
    // crisp mineral aggregate speckle
    for (let i = 0; i < 4200; i++) {
      const x = Math.floor(rnd() * 256);
      const y = Math.floor(rnd() * 256);
      const v = 186 + Math.floor(rnd() * 68);
      const sz = rnd() < 0.2 ? 2 : 1;
      g.fillStyle = `rgb(${v},${v},${Math.min(255, v + 3)})`;
      g.fillRect(x, y, sz, sz);
    }
    // faint tar seal micro-seams
    g.strokeStyle = 'rgba(115,120,130,0.24)';
    g.lineWidth = 1.2;
    for (let k = 0; k < 3; k++) {
      let px = 30 + rnd() * 196;
      g.beginPath();
      g.moveTo(px, 0);
      for (let y = 16; y <= 256; y += 16) {
        px += (rnd() - 0.5) * 6;
        g.lineTo(px, y);
      }
      g.stroke();
    }
  });
}

/** Architectural concrete slab & 4x4 expansion-joint grid for Skatepark & Town Plaza. */
function getConcreteGridTexture(): THREE.CanvasTexture {
  return makeCanvas256('concrete_grid', true, (g) => {
    const rnd = mulberry32(4402);
    const step = 64;
    for (let gy = 0; gy < 4; gy++) {
      for (let gx = 0; gx < 4; gx++) {
        const base = 224 + Math.floor((rnd() - 0.5) * 14);
        g.fillStyle = `rgb(${base},${base - 2},${base - 7})`;
        g.fillRect(gx * step, gy * step, step, step);
      }
    }
    // brushed concrete aggregate grain
    for (let i = 0; i < 2600; i++) {
      const x = Math.floor(rnd() * 256);
      const y = Math.floor(rnd() * 256);
      const v = 198 + Math.floor(rnd() * 52);
      g.fillStyle = `rgba(${v},${v - 2},${v - 6},0.55)`;
      g.fillRect(x, y, rnd() < 0.35 ? 3 : 1, 1);
    }
    // subtle skate urethane scuff arcs
    g.strokeStyle = 'rgba(130,128,122,0.16)';
    g.lineWidth = 1.4;
    for (let i = 0; i < 9; i++) {
      const cx = rnd() * 256, cy = rnd() * 256, r = 14 + rnd() * 26, a0 = rnd() * Math.PI * 2;
      g.beginPath();
      g.arc(cx, cy, r, a0, a0 + 0.55 + rnd() * 0.5);
      g.stroke();
    }
    // crisp expansion joints + sunlit chamfer edge highlight
    for (let k = 0; k < 256; k += step) {
      g.fillStyle = '#8e8b83';
      g.fillRect(k, 0, 2, 256);
      g.fillRect(0, k, 256, 2);
      g.fillStyle = 'rgba(255,253,247,0.72)';
      g.fillRect(k + 2, 0, 1.5, 256);
      g.fillRect(0, k + 2, 256, 1.5);
    }
  });
}

/** Weathered ashlar sandstone masonry block courses for Temple Ruins & Town structures. */
function getSandstoneMasonryTexture(): THREE.CanvasTexture {
  return makeCanvas256('sandstone', true, (g) => {
    const rnd = mulberry32(7719);
    g.fillStyle = '#d9caae';
    g.fillRect(0, 0, 256, 256);
    const rows = 8, ch = 256 / rows;
    for (let r = 0; r < rows; r++) {
      const y0 = r * ch;
      const cols = r % 2 === 0 ? 4 : 3;
      const shift = (r % 2) * 36;
      const bw = 256 / cols;
      for (let c = -1; c <= cols; c++) {
        const x0 = Math.round(c * bw + shift);
        const w = Math.round(bw);
        const shade = Math.floor((rnd() - 0.5) * 24);
        const R = Math.min(255, Math.max(170, 222 + shade));
        const G = Math.min(255, Math.max(155, 206 + Math.round(shade * 0.9)));
        const B = Math.min(255, Math.max(130, 176 + Math.round(shade * 0.78)));
        g.fillStyle = `rgb(${R},${G},${B})`;
        g.fillRect(x0 + 1, y0 + 1, w - 2, ch - 2);
        // cel-inspired top sunlit bevel & bottom shadow lip
        g.fillStyle = 'rgba(255,248,232,0.52)';
        g.fillRect(x0 + 2, y0 + 2, w - 4, 2.5);
        g.fillStyle = 'rgba(102,86,66,0.34)';
        g.fillRect(x0 + 2, y0 + ch - 4, w - 4, 2);
        // vertical mortar seam
        if (x0 >= 0 && x0 < 256) {
          g.fillStyle = '#756651';
          g.fillRect(x0 - 1, y0, 2.5, ch);
        }
      }
      // horizontal course mortar groove
      g.fillStyle = '#6d5e4a';
      g.fillRect(0, y0, 256, 2.4);
    }
    // sedimentary striations & weathered sandstone pitting
    for (let i = 0; i < 1600; i++) {
      const x = Math.floor(rnd() * 256);
      const y = Math.floor(rnd() * 256);
      g.fillStyle = rnd() < 0.5 ? 'rgba(112,96,74,0.24)' : 'rgba(252,245,228,0.24)';
      g.fillRect(x, y, 2 + Math.floor(rnd() * 5), 1);
    }
  });
}

/** Seamless periodic coastal water wave-interference & specular caustic shimmer texture. */
function getWaterRippleTexture(): THREE.CanvasTexture {
  return makeCanvas256('water_ripple', true, (g) => {
    const img = g.createImageData(256, 256);
    const d = img.data;
    const tau = Math.PI * 2;
    for (let py = 0; py < 256; py++) {
      const v = (py / 256) * tau;
      for (let px = 0; px < 256; px++) {
        const u = (px / 256) * tau;
        // integer harmonics guarantee 100% seamless RepeatWrapping
        const w1 = Math.sin(u * 3 + v * 2 + Math.sin(v * 3) * 0.55);
        const w2 = Math.cos(u * 5 - v * 4 + Math.cos(u * 2) * 0.45);
        const w3 = Math.sin(u * 9 + v * 7) * 0.45 + Math.cos(u * 12 - v * 11) * 0.28;
        const crest = Math.max(0, (w1 * 0.44 + w2 * 0.38 + w3 * 0.28 + 1) * 0.5);
        const shimmer = Math.pow(crest, 2.6);
        const o = (py * 256 + px) * 4;
        d[o] = Math.min(255, Math.round(138 + crest * 64 + shimmer * 68));
        d[o + 1] = Math.min(255, Math.round(188 + crest * 44 + shimmer * 32));
        d[o + 2] = Math.min(255, Math.round(206 + crest * 34 + shimmer * 22));
        d[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  });
}

/** Inlaid glowing cyan & aurum-gold Force Mandala floor medallion for the Sunken Dueling Amphitheater. */
function getForceMandalaTexture(): THREE.CanvasTexture {
  return makeCanvas256('force_mandala', true, (g) => {
    const cx = 128, cy = 128;
    // obsidian outer base
    g.fillStyle = '#232630';
    g.fillRect(0, 0, 256, 256);

    // radial carved sandstone & obsidian rings
    const bg = g.createRadialGradient(cx, cy, 8, cx, cy, 126);
    bg.addColorStop(0, '#16394a');
    bg.addColorStop(0.22, '#2d2b2a');
    bg.addColorStop(0.26, '#8b7759');
    bg.addColorStop(0.62, '#6d5d46');
    bg.addColorStop(0.66, '#232733');
    bg.addColorStop(0.88, '#7e6c52');
    bg.addColorStop(0.95, '#1e222c');
    bg.addColorStop(1, '#181b22');
    g.fillStyle = bg;
    g.beginPath();
    g.arc(cx, cy, 126, 0, Math.PI * 2);
    g.fill();

    // concentric gold & glowing cyan circuit rings
    const ringSpec: [number, string, number][] = [
      [121, '#e8ba4c', 3.0],
      [113, '#38e8ff', 2.2],
      [92, '#d4a63e', 2.0],
      [84, '#38e8ff', 2.4],
      [56, '#f0c654', 2.4],
      [48, '#38e8ff', 2.6],
      [24, '#ffd86b', 2.2],
    ];
    for (const [r, col, lw] of ringSpec) {
      g.strokeStyle = col;
      g.lineWidth = lw;
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.stroke();
    }

    // 12 outer column-aligned Force rune glyphs
    for (let i = 0; i < 12; i++) {
      const a = (i + 0.5) * ((Math.PI * 2) / 12);
      g.save();
      g.translate(cx + Math.cos(a) * 102, cy + Math.sin(a) * 102);
      g.rotate(a + Math.PI / 2);
      g.strokeStyle = i % 2 === 0 ? '#38e8ff' : '#ffd25c';
      g.lineWidth = 2.0;
      g.beginPath();
      g.moveTo(-6, 5);
      g.lineTo(0, -6);
      g.lineTo(6, 5);
      g.moveTo(-4, 1);
      g.lineTo(4, 1);
      g.stroke();
      g.restore();
    }

    // 8-pointed Jedi / Ancient Force Star Compass
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const major = i % 2 === 0;
      const tipR = major ? 83 : 72;
      const baseR = 26;
      const spread = major ? 0.16 : 0.12;
      g.fillStyle = major ? '#f3c652' : '#2bcce6';
      g.strokeStyle = '#141820';
      g.lineWidth = 1.4;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * tipR, cy + Math.sin(a) * tipR);
      g.lineTo(cx + Math.cos(a + spread) * baseR, cy + Math.sin(a + spread) * baseR);
      g.lineTo(cx + Math.cos(a) * (baseR * 0.65), cy + Math.sin(a) * (baseR * 0.65));
      g.lineTo(cx + Math.cos(a - spread) * baseR, cy + Math.sin(a - spread) * baseR);
      g.closePath();
      g.fill();
      g.stroke();
    }

    // radial energy conduits linking inner sanctuary star to outer perimeter
    g.strokeStyle = 'rgba(56,232,255,0.85)';
    g.lineWidth = 1.8;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const r0 = i % 2 === 0 ? 84 : 56;
      const r1 = i % 2 === 0 ? 113 : 84;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      g.stroke();
    }

    // luminous central Kyber core lotus
    const core = g.createRadialGradient(cx, cy, 1, cx, cy, 22);
    core.addColorStop(0, '#eaffff');
    core.addColorStop(0.45, '#4ef0ff');
    core.addColorStop(0.85, '#1589a8');
    core.addColorStop(1, '#1b2230');
    g.fillStyle = core;
    g.beginPath();
    g.arc(cx, cy, 21, 0, Math.PI * 2);
    g.fill();
  });
}

/** Merge multiple BufferGeometries into a single non-indexed geometry for low-draw-call InstancedMesh use. */
function mergeGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const expanded = geos.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g.clone();
    if (!ni.getAttribute('normal')) ni.computeVertexNormals();
    return ni;
  });
  let totalVerts = 0;
  for (const g of expanded) totalVerts += g.getAttribute('position').count;
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  let off = 0;
  for (const g of expanded) {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const n = g.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const idx = (off + i) * 3;
      pos[idx] = p.getX(i);
      pos[idx + 1] = p.getY(i);
      pos[idx + 2] = p.getZ(i);
      norm[idx] = n.getX(i);
      norm[idx + 1] = n.getY(i);
      norm[idx + 2] = n.getZ(i);
    }
    off += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.computeBoundingSphere();
  return out;
}

/** Star Wars Outer Rim plaster/sandstone wall with horizontal recessed visor slits & circular portholes. */
function getStarWarsWallTexture(): THREE.CanvasTexture {
  return makeCanvas256('sw_wall_facade', true, (g) => {
    const rnd = mulberry32(5519);
    // warm weathered Tatooine / Naboo stucco base over subtle sandstone grain
    g.drawImage(getSandstoneMasonryTexture().image as HTMLCanvasElement, 0, 0);
    g.fillStyle = 'rgba(232,222,202,0.72)';
    g.fillRect(0, 0, 256, 256);

    // brushed adobe / limestone plaster weathering streaks
    for (let i = 0; i < 1400; i++) {
      const x = Math.floor(rnd() * 256);
      const y = Math.floor(rnd() * 256);
      g.fillStyle = rnd() < 0.5 ? 'rgba(138,118,92,0.16)' : 'rgba(255,250,238,0.18)';
      g.fillRect(x, y, 2 + Math.floor(rnd() * 8), 1 + (rnd() < 0.25 ? 1 : 0));
    }

    // horizontal architectural panel expansion bands & slate trim groove
    g.fillStyle = 'rgba(84,96,112,0.45)';
    g.fillRect(0, 0, 256, 9);
    g.fillRect(0, 124, 256, 5);
    g.fillRect(0, 246, 256, 10);
    g.fillStyle = 'rgba(255,250,240,0.45)';
    g.fillRect(0, 9, 256, 2);
    g.fillRect(0, 129, 256, 2);

    // Helper: chamfered Star Wars horizontal recessed visor slit viewport
    const drawVisorSlit = (vx: number, vy: number, vw: number, vh: number, glowCol: string) => {
      const ch = Math.min(10, vh * 0.34);
      // outer recessed plaster shadow bevel
      g.fillStyle = '#4a5666';
      g.beginPath();
      g.moveTo(vx + ch, vy);
      g.lineTo(vx + vw - ch, vy);
      g.lineTo(vx + vw, vy + ch);
      g.lineTo(vx + vw, vy + vh - ch);
      g.lineTo(vx + vw - ch, vy + vh);
      g.lineTo(vx + ch, vy + vh);
      g.lineTo(vx, vy + vh - ch);
      g.lineTo(vx, vy + ch);
      g.closePath();
      g.fill();

      // overhanging metallic brow lip
      g.fillStyle = '#2c3542';
      g.fillRect(vx - 4, vy - 5, vw + 8, 7);
      g.fillStyle = 'rgba(235,245,255,0.35)';
      g.fillRect(vx - 4, vy - 5, vw + 8, 2);

      // deep armored tinted visor interior
      const inset = 5;
      const grd = g.createLinearGradient(vx, vy + inset, vx, vy + vh - inset);
      grd.addColorStop(0, '#131d28');
      grd.addColorStop(0.55, '#21364a');
      grd.addColorStop(1, '#101924');
      g.fillStyle = grd;
      g.fillRect(vx + inset, vy + inset, vw - inset * 2, vh - inset * 2);

      // subtle warm amber or cyan interior accent strip
      g.fillStyle = glowCol;
      g.fillRect(vx + inset + 6, vy + vh - inset - 5, vw - inset * 2 - 12, 3);

      // angled vertical armored mullions (Star Wars bunker / cantina style)
      g.fillStyle = '#3c4858';
      g.fillRect(vx + vw * 0.34, vy + 3, 5, vh - 6);
      g.fillRect(vx + vw * 0.66, vy + 3, 5, vh - 6);
    };

    // Upper wide Star Wars horizontal visor slit
    drawVisorSlit(24, 42, 208, 44, 'rgba(84,236,255,0.45)');
    // Lower offset visor slit + circular armored porthole vent
    drawVisorSlit(22, 162, 146, 38, 'rgba(255,176,64,0.52)');

    // Circular Star Wars bulkhead porthole & moisture louver on lower right
    const pcx = 208, pcy = 181;
    g.fillStyle = '#4c5969';
    g.beginPath();
    g.arc(pcx, pcy, 22, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#1b2633';
    g.beginPath();
    g.arc(pcx, pcy, 15, 0, Math.PI * 2);
    g.fill();
    // porthole cyan shimmer crescent
    g.strokeStyle = 'rgba(98,234,255,0.58)';
    g.lineWidth = 2.4;
    g.beginPath();
    g.arc(pcx, pcy, 11, -2.3, -0.5);
    g.stroke();
    // diagonal louver bars
    g.strokeStyle = '#384452';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(pcx - 12, pcy);
    g.lineTo(pcx + 12, pcy);
    g.stroke();
  });
}

/** Procedural 256x256 Star Wars Aurebesh-style glowing holo-sign / cantina banner texture. */
function getAurebeshSignTexture(variant: 'cyan' | 'amber' | 'crimson'): THREE.CanvasTexture {
  return makeCanvas256(`sw_aurebesh_${variant}`, true, (g) => {
    const accent = variant === 'cyan' ? '#54f0ff' : variant === 'amber' ? '#ffaa32' : '#ff4850';
    const soft = variant === 'cyan' ? 'rgba(84,240,255,0.22)' : variant === 'amber' ? 'rgba(255,170,50,0.22)' : 'rgba(255,72,80,0.22)';
    const alt = variant === 'cyan' ? '#ffaa32' : '#54f0ff';

    // dark charcoal armored holo-plate
    g.fillStyle = '#151922';
    g.fillRect(0, 0, 256, 256);

    // faint horizontal holographic scanlines
    g.fillStyle = soft;
    for (let y = 0; y < 256; y += 6) g.fillRect(0, y, 256, 1.5);

    // outer chamfered neon frame
    g.strokeStyle = accent;
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(22, 14);
    g.lineTo(234, 14);
    g.lineTo(242, 22);
    g.lineTo(242, 234);
    g.lineTo(234, 242);
    g.lineTo(22, 242);
    g.lineTo(14, 234);
    g.lineTo(14, 22);
    g.closePath();
    g.stroke();

    // secondary corner accent ticks
    g.fillStyle = alt;
    g.fillRect(24, 26, 48, 8);
    g.fillRect(184, 222, 48, 8);

    // left geometric Star Wars cantina / spaceport emblem box
    g.strokeStyle = alt;
    g.lineWidth = 3.5;
    g.strokeRect(24, 58, 56, 140);
    g.fillStyle = alt;
    g.beginPath();
    g.moveTo(52, 74);
    g.lineTo(68, 128);
    g.lineTo(52, 182);
    g.lineTo(36, 128);
    g.closePath();
    g.fill();
    g.fillStyle = '#151922';
    g.beginPath();
    g.arc(52, 128, 10, 0, Math.PI * 2);
    g.fill();

    // angular geometric Aurebesh-inspired glyphs (two crisp rows)
    const drawGlyph = (gx: number, gy: number, idx: number, sz: number) => {
      g.strokeStyle = accent;
      g.fillStyle = accent;
      g.lineWidth = 5;
      g.lineCap = 'square';
      g.lineJoin = 'miter';
      g.beginPath();
      switch (idx % 7) {
        case 0: // Aurek-like wedge
          g.moveTo(gx, gy + sz);
          g.lineTo(gx + sz * 0.85, gy + sz * 0.45);
          g.lineTo(gx, gy);
          g.moveTo(gx + sz * 0.35, gy + sz * 0.5);
          g.lineTo(gx + sz * 0.9, gy + sz * 0.95);
          break;
        case 1: // Besh-like notched bracket
          g.moveTo(gx, gy);
          g.lineTo(gx + sz * 0.85, gy);
          g.lineTo(gx + sz * 0.85, gy + sz);
          g.lineTo(gx, gy + sz);
          g.moveTo(gx + sz * 0.35, gy + sz * 0.5);
          g.lineTo(gx + sz * 0.85, gy + sz * 0.5);
          break;
        case 2: // Cresh-like split angle
          g.moveTo(gx + sz * 0.85, gy);
          g.lineTo(gx + sz * 0.15, gy + sz * 0.35);
          g.lineTo(gx + sz * 0.15, gy + sz);
          g.moveTo(gx + sz * 0.15, gy + sz * 0.65);
          g.lineTo(gx + sz * 0.85, gy + sz);
          break;
        case 3: // Dorn-like slanted chevron
          g.moveTo(gx, gy);
          g.lineTo(gx + sz * 0.9, gy);
          g.lineTo(gx + sz * 0.25, gy + sz);
          g.moveTo(gx + sz * 0.55, gy + sz * 0.55);
          g.lineTo(gx + sz * 0.9, gy + sz);
          break;
        case 4: // Esk-like stepped bar
          g.moveTo(gx + sz * 0.1, gy);
          g.lineTo(gx + sz * 0.1, gy + sz);
          g.moveTo(gx + sz * 0.1, gy + sz * 0.2);
          g.lineTo(gx + sz * 0.85, gy + sz * 0.2);
          g.moveTo(gx + sz * 0.35, gy + sz * 0.78);
          g.lineTo(gx + sz * 0.9, gy + sz * 0.78);
          break;
        case 5: // Forn-like split triangle
          g.moveTo(gx, gy + sz);
          g.lineTo(gx + sz * 0.5, gy);
          g.lineTo(gx + sz * 0.92, gy + sz);
          g.moveTo(gx + sz * 0.22, gy + sz * 0.62);
          g.lineTo(gx + sz * 0.72, gy + sz * 0.62);
          break;
        default: // Grek-like twin parallel diagonal slashes
          g.moveTo(gx + sz * 0.15, gy);
          g.lineTo(gx + sz * 0.85, gy + sz * 0.45);
          g.lineTo(gx + sz * 0.15, gy + sz * 0.95);
          g.moveTo(gx + sz * 0.85, gy);
          g.lineTo(gx + sz * 0.85, gy + sz);
          break;
      }
      g.stroke();
    };

    const seedShift = variant === 'cyan' ? 0 : variant === 'amber' ? 2 : 4;
    for (let i = 0; i < 4; i++) {
      drawGlyph(96 + i * 34, 62, i + seedShift, 26);
      drawGlyph(96 + i * 34, 146, i + seedShift + 3, 26);
    }

    // glowing horizontal divider bar
    g.fillStyle = accent;
    g.fillRect(94, 118, 134, 5);
    g.fillStyle = alt;
    g.fillRect(94, 200, 92, 4);
  });
}

/** Vertical Star Wars Outer Rim / Republic hanging cloth-and-holo street banner. */
function getOutpostBannerTexture(): THREE.CanvasTexture {
  return makeCanvas256('sw_outpost_banner', true, (g) => {
    // deep weathered slate-indigo banner fabric
    g.fillStyle = '#253142';
    g.fillRect(0, 0, 256, 256);
    // crimson & desert-gold vertical border stripes
    g.fillStyle = '#b93f32';
    g.fillRect(16, 0, 18, 256);
    g.fillRect(222, 0, 18, 256);
    g.fillStyle = '#e8b94c';
    g.fillRect(42, 0, 6, 256);
    g.fillRect(208, 0, 6, 256);

    // stylized Republic / Jedi sunburst cog emblem in center
    const cx = 128, cy = 104;
    g.strokeStyle = '#f2d388';
    g.lineWidth = 6;
    g.beginPath();
    g.arc(cx, cy, 48, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#f2d388';
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * 16, cy + Math.sin(a) * 16);
      g.lineTo(cx + Math.cos(a - 0.18) * 44, cy + Math.sin(a - 0.18) * 44);
      g.lineTo(cx + Math.cos(a + 0.18) * 44, cy + Math.sin(a + 0.18) * 44);
      g.closePath();
      g.fill();
    }
    g.fillStyle = '#253142';
    g.beginPath();
    g.arc(cx, cy, 18, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#54f0ff';
    g.beginPath();
    g.arc(cx, cy, 9, 0, Math.PI * 2);
    g.fill();

    // lower geometric Aurebesh chevron trim
    g.fillStyle = '#e8b94c';
    g.beginPath();
    g.moveTo(74, 182);
    g.lineTo(128, 218);
    g.lineTo(182, 182);
    g.lineTo(182, 198);
    g.lineTo(128, 234);
    g.lineTo(74, 198);
    g.closePath();
    g.fill();
  });
}

/** Cel-shaded pale ivory, ochre, and dusty-teal banded texture for the Outer Rim Gas Giant. */
function getGasGiantTexture(): THREE.CanvasTexture {
  return makeCanvas256('sw_gas_giant', true, (g) => {
    const rnd = mulberry32(8831);
    // pale daytime-washed atmospheric bands (Yavin IV / Scarif / Lothal palette)
    const bands: [number, number, string][] = [
      [0, 26, '#e6e0cf'],
      [26, 48, '#d9c39e'],
      [48, 72, '#e8dfd0'],
      [72, 100, '#c8a984'],
      [100, 122, '#9ebdc4'],
      [122, 152, '#efe7d6'],
      [152, 178, '#d6b68d'],
      [178, 202, '#a7c4c9'],
      [202, 228, '#e3d5ba'],
      [228, 256, '#d9cebc'],
    ];
    for (const [y0, y1, col] of bands) {
      g.fillStyle = col;
      g.fillRect(0, y0, 256, y1 - y0);
    }
    // stylized wavy cloud shear ribbons
    for (let i = 0; i < 24; i++) {
      const yBase = 16 + rnd() * 224;
      const amp = 2 + rnd() * 4.5;
      const freq = 1 + Math.floor(rnd() * 3);
      const ph = rnd() * Math.PI * 2;
      g.strokeStyle = rnd() < 0.5 ? 'rgba(255,252,244,0.34)' : 'rgba(138,118,95,0.22)';
      g.lineWidth = 2 + rnd() * 3.5;
      g.beginPath();
      for (let x = 0; x <= 256; x += 8) {
        const yy = yBase + Math.sin((x / 256) * Math.PI * 2 * freq + ph) * amp;
        if (x === 0) g.moveTo(x, yy);
        else g.lineTo(x, yy);
      }
      g.stroke();
    }
    // iconic soft ochre-ivory anticyclonic storm oval
    g.save();
    g.translate(158, 138);
    g.scale(1.65, 0.72);
    const storm = g.createRadialGradient(0, 0, 2, 0, 0, 18);
    storm.addColorStop(0, '#f7efe0');
    storm.addColorStop(0.55, '#d9ab7e');
    storm.addColorStop(1, 'rgba(217,171,126,0)');
    g.fillStyle = storm;
    g.beginPath();
    g.arc(0, 0, 18, 0, Math.PI * 2);
    g.fill();
    g.restore();
  });
}

/** Radial-strip translucent planetary ring band texture (U = inner to outer radius). */
function getPlanetRingTexture(): THREE.CanvasTexture {
  return makeCanvas256('sw_planet_rings', true, (g) => {
    g.clearRect(0, 0, 256, 256);
    const grd = g.createLinearGradient(0, 0, 256, 0);
    grd.addColorStop(0.0, 'rgba(230,222,202,0.0)');
    grd.addColorStop(0.08, 'rgba(224,212,188,0.42)');
    grd.addColorStop(0.22, 'rgba(242,235,218,0.72)');
    grd.addColorStop(0.36, 'rgba(205,186,154,0.55)');
    grd.addColorStop(0.44, 'rgba(235,228,210,0.82)');
    grd.addColorStop(0.53, 'rgba(180,198,204,0.12)'); // Cassini-style ring division
    grd.addColorStop(0.59, 'rgba(180,198,204,0.08)');
    grd.addColorStop(0.65, 'rgba(238,229,208,0.68)');
    grd.addColorStop(0.78, 'rgba(212,196,170,0.48)');
    grd.addColorStop(0.88, 'rgba(196,214,220,0.34)');
    grd.addColorStop(1.0, 'rgba(230,222,202,0.0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);

    // crisp concentric ringlets
    for (let x = 18; x < 244; x += 6) {
      if (x > 132 && x < 154) continue;
      g.fillStyle = x % 12 === 0 ? 'rgba(255,252,244,0.22)' : 'rgba(155,140,118,0.14)';
      g.fillRect(x, 0, 2, 256);
    }
  });
}

/** Soft radial glow sprite texture for the Twin Binary Suns. */
function getSunGlowTexture(key: string, coreHex: string, midHex: string, outerRgba: string): THREE.CanvasTexture {
  return makeCanvas256(key, true, (g) => {
    g.clearRect(0, 0, 256, 256);
    const grd = g.createRadialGradient(128, 128, 4, 128, 128, 126);
    grd.addColorStop(0.0, coreHex);
    grd.addColorStop(0.24, coreHex);
    grd.addColorStop(0.46, midHex);
    grd.addColorStop(0.75, outerRgba);
    grd.addColorStop(1.0, 'rgba(255,220,160,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);
  });
}

/** Compacted ochre canyon sand with dual Podracer turbine scorch grooves & fine desert grit. */
function getPodraceDirtTexture(): THREE.CanvasTexture {
  return makeCanvas256('sw_podrace_dirt', true, (g) => {
    const rnd = mulberry32(9317);
    g.fillStyle = '#c89b67';
    g.fillRect(0, 0, 256, 256);
    // Warm sunlit ochre center & darker canyon-edge gravel shoulders
    const edgeGrd = g.createLinearGradient(0, 0, 256, 0);
    edgeGrd.addColorStop(0.0, 'rgba(92,62,38,0.44)');
    edgeGrd.addColorStop(0.16, 'rgba(182,138,88,0.12)');
    edgeGrd.addColorStop(0.5, 'rgba(236,196,138,0.18)');
    edgeGrd.addColorStop(0.84, 'rgba(182,138,88,0.12)');
    edgeGrd.addColorStop(1.0, 'rgba(92,62,38,0.44)');
    g.fillStyle = edgeGrd;
    g.fillRect(0, 0, 256, 256);
    // Twin Podracer turbine heat-scorch ruts along the racing line
    for (const cx of [82, 174]) {
      const rut = g.createLinearGradient(cx - 26, 0, cx + 26, 0);
      rut.addColorStop(0, 'rgba(72,48,30,0)');
      rut.addColorStop(0.5, 'rgba(66,44,28,0.34)');
      rut.addColorStop(1, 'rgba(72,48,30,0)');
      g.fillStyle = rut;
      g.fillRect(cx - 26, 0, 52, 256);
    }
    // Wind-blown sand ripples & coarse sandstone pebble speckle
    for (let i = 0; i < 4400; i++) {
      const x = Math.floor(rnd() * 256);
      const y = Math.floor(rnd() * 256);
      const shade = Math.floor((rnd() - 0.5) * 58);
      const r = Math.min(255, Math.max(95, 198 + shade));
      const gr = Math.min(255, Math.max(70, 154 + Math.round(shade * 0.85)));
      const b = Math.min(255, Math.max(46, 102 + Math.round(shade * 0.7)));
      g.fillStyle = `rgb(${r},${gr},${b})`;
      g.fillRect(x, y, rnd() < 0.25 ? 2 : 1, rnd() < 0.18 ? 2 : 1);
    }
  });
}

const MAT = {
  concrete: new THREE.MeshStandardMaterial({ color: 0xc2bfb7, roughness: 0.86, side: THREE.DoubleSide }),
  concreteDark: new THREE.MeshStandardMaterial({ color: 0x8d8a83, roughness: 0.88, side: THREE.DoubleSide }),
  concreteTrim: new THREE.MeshStandardMaterial({ color: 0x3b3f47, roughness: 0.68, side: THREE.DoubleSide }),
  metal: new THREE.MeshStandardMaterial({ color: 0xcfd6dd, roughness: 0.35, metalness: 0.8 }),
  copingMetal: new THREE.MeshStandardMaterial({ color: 0x38d4de, roughness: 0.2, metalness: 0.85 }),
  copingGold: new THREE.MeshStandardMaterial({ color: 0xf5c536, roughness: 0.22, metalness: 0.82 }),
  railRed: new THREE.MeshStandardMaterial({ color: 0xe23b2e, roughness: 0.28, metalness: 0.65 }),
  railYellow: new THREE.MeshStandardMaterial({ color: 0xf4c430, roughness: 0.28, metalness: 0.65 }),
  railTeal: new THREE.MeshStandardMaterial({ color: 0x1eb8ba, roughness: 0.28, metalness: 0.65 }),
  brakeRed: new THREE.MeshStandardMaterial({ color: 0xd82222, roughness: 0.55 }),
  asphalt: new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.82 }),
  stone: new THREE.MeshStandardMaterial({ color: 0xc9bc9f, roughness: 0.9 }),
  stoneDark: new THREE.MeshStandardMaterial({ color: 0x877b67, roughness: 0.92 }),
  obsidian: new THREE.MeshStandardMaterial({ color: 0x202530, roughness: 0.34, metalness: 0.42 }),
  templeGold: new THREE.MeshStandardMaterial({ color: 0xebb949, roughness: 0.28, metalness: 0.78, emissive: 0x4f3506, emissiveIntensity: 0.22 }),
  pad: new THREE.MeshStandardMaterial({ color: 0x4b5058, roughness: 0.7 }),
  stripe: new THREE.MeshStandardMaterial({ color: 0xf3c623, roughness: 0.6 }),
  white: new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.6 }),
  hangar: new THREE.MeshStandardMaterial({ color: 0x9aa7b3, roughness: 0.6, metalness: 0.3 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x22262d, roughness: 0.78 }),
  rust: new THREE.MeshStandardMaterial({ color: 0x7a4a30, roughness: 0.9 }),
  swSlate: new THREE.MeshStandardMaterial({ color: 0x4a5a6e, roughness: 0.52, metalness: 0.35 }),
  swSlateDark: new THREE.MeshStandardMaterial({ color: 0x2c3645, roughness: 0.56, metalness: 0.42 }),
  swBronze: new THREE.MeshStandardMaterial({ color: 0xb68448, roughness: 0.36, metalness: 0.72 }),
  swPlaster: new THREE.MeshStandardMaterial({ color: 0xdfd3be, roughness: 0.88 }),
  swPlasterWarm: new THREE.MeshStandardMaterial({ color: 0xd1c2a8, roughness: 0.88 }),
  swDomeSand: new THREE.MeshStandardMaterial({ color: 0xd8cab2, roughness: 0.72, metalness: 0.1 }),
  swDomeTeal: new THREE.MeshStandardMaterial({ color: 0x4e747a, roughness: 0.48, metalness: 0.32 }),
  swDomeCopper: new THREE.MeshStandardMaterial({ color: 0xa6784e, roughness: 0.44, metalness: 0.46 }),
  swGlowCyan: new THREE.MeshStandardMaterial({ color: 0xa4faff, emissive: 0x38e8ff, emissiveIntensity: 2.5, roughness: 0.16 }),
  swGlowAmber: new THREE.MeshStandardMaterial({ color: 0xffe4a0, emissive: 0xffa628, emissiveIntensity: 2.4, roughness: 0.18 }),
  swGlowCrimson: new THREE.MeshStandardMaterial({ color: 0xffa8ac, emissive: 0xff3b48, emissiveIntensity: 2.2, roughness: 0.2 }),
};

export class WorldBuilder {
  private waterTex: THREE.CanvasTexture | null = null;
  private skyRef: Sky | null = null;
  private skyBodiesGroup: THREE.Group | null = null;
  private gasGiantMesh: THREE.Mesh | null = null;
  private skyFadeMats: { mat: THREE.Material & { opacity: number }; base: number }[] = [];
  private plazaHoloGroup: THREE.Group | null = null;
  private plazaHoloBaseY = 0;
  private plazaHoloRings: THREE.Mesh[] = [];
  private plazaHoloCore: THREE.Object3D | null = null;
  private plazaHoloMat: THREE.MeshBasicMaterial | null = null;
  private plazaHoloBeamMat: THREE.MeshBasicMaterial | null = null;
  private radarDishes: { obj: THREE.Object3D; speed: number; phase: number }[] = [];
  private blinkCyanMat: THREE.MeshStandardMaterial | null = null;
  private blinkAmberMat: THREE.MeshStandardMaterial | null = null;
  private approachChevrons: { mat: THREE.MeshBasicMaterial; phase: number }[] = [];
  private kyberGroup: THREE.Group | null = null;
  private kyberBaseY = 0;
  private kyberCrystalMat: THREE.MeshStandardMaterial | null = null;
  private kyberSatellites: THREE.Group | null = null;
  private kyberRings: THREE.Group[] = [];
  private kyberLight: THREE.PointLight | null = null;
  private hangarInteriorLight: THREE.PointLight | null = null;
  private islandLightsActive = true;
  private kyberBeamCoreMat: THREE.MeshBasicMaterial | null = null;
  private kyberBeamAuraMat: THREE.MeshBasicMaterial | null = null;
  private altarCorona: THREE.Mesh | null = null;
  private brazierFlames: {
    goldCore: THREE.Mesh;
    cyanOuter: THREE.Mesh;
    innerHalo: THREE.Mesh;
    phase: number;
  }[] = [];
  private brazierGoldMat: THREE.MeshStandardMaterial | null = null;
  private brazierCyanMat: THREE.MeshStandardMaterial | null = null;
  private brazierHaloMat: THREE.MeshBasicMaterial | null = null;
  private parkedAtstRoot: THREE.Object3D | null = null;
  private parkedAtstBaseYaw = 0;
  private skyportOpenGalaxyGroup: THREE.Group | null = null;
  private benchHoloGroup: THREE.Group | null = null;
  private benchHoloBaseY = 0;
  private holocronMeshes: { grp: THREE.Group; baseY: number; phase: number }[] = [];
  private plazaAstromechRoots: THREE.Group[] = [];
  private astromechDomes: THREE.Object3D[] = [];
  private workbenchPos = new THREE.Vector3(-12, 4.2, 336);
  private holocronSpots: THREE.Vector3[] = [];
  private lastExplicitFXWall = -99;

  constructor(
    private scene: THREE.Scene,
    private phys: Physics,
    private terrain: Terrain,
    private isMobile = false,
  ) {}

  private initSharedTextures() {
    const asphaltTex = getAsphaltTexture();
    MAT.asphalt.map = asphaltTex;
    MAT.asphalt.bumpMap = asphaltTex;
    MAT.asphalt.bumpScale = 0.028;
    MAT.asphalt.needsUpdate = true;

    const stoneTex = tileTex(getSandstoneMasonryTexture(), 2, 2);
    MAT.stone.map = stoneTex;
    MAT.stone.bumpMap = stoneTex;
    MAT.stone.bumpScale = 0.042;
    MAT.stone.needsUpdate = true;

    const stoneDarkTex = tileTex(getSandstoneMasonryTexture(), 2, 2);
    MAT.stoneDark.map = stoneDarkTex;
    MAT.stoneDark.bumpMap = stoneDarkTex;
    MAT.stoneDark.bumpScale = 0.036;
    MAT.stoneDark.needsUpdate = true;

    const concTex = tileTex(getConcreteGridTexture(), 1.5, 1.5);
    MAT.concrete.map = concTex;
    MAT.concrete.bumpMap = concTex;
    MAT.concrete.bumpScale = 0.015;
    MAT.concrete.needsUpdate = true;

    applyPbrSurface(MAT.concreteDark, 'ferrocrete', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.concreteTrim, 'imperialDarkSteel', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.metal, 'imperialSteel', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.copingMetal, 'imperialSteel', { repeatX: 3, repeatY: 1 });
    applyPbrSurface(MAT.copingGold, 'templeGold', { repeatX: 3, repeatY: 1 });
    applyPbrSurface(MAT.railRed, 'imperialSteel', { repeatX: 3, repeatY: 1 });
    applyPbrSurface(MAT.railYellow, 'imperialSteel', { repeatX: 3, repeatY: 1 });
    applyPbrSurface(MAT.railTeal, 'imperialSteel', { repeatX: 3, repeatY: 1 });
    applyPbrSurface(MAT.brakeRed, 'ferrocrete', { repeatX: 2, repeatY: 1 });
    applyPbrSurface(MAT.obsidian, 'sithObsidian', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.templeGold, 'templeGold', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.pad, 'landingPadDeck', { repeatX: 3, repeatY: 3 });
    applyPbrSurface(MAT.stripe, 'republicArmor', { repeatX: 3, repeatY: 1 });
    applyPbrSurface(MAT.white, 'republicArmor', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.hangar, 'imperialSteel', { repeatX: 3, repeatY: 3 });
    applyPbrSurface(MAT.dark, 'imperialDarkSteel', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.rust, 'darkBasalt', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.swSlate, 'imperialSteel', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.swSlateDark, 'imperialDarkSteel', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.swBronze, 'agedBronze', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.swPlaster, 'weatheredPlaster', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.swPlasterWarm, 'weatheredPlaster', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.swDomeSand, 'sandstoneAshlar', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.swDomeTeal, 'cisMetal', { repeatX: 2, repeatY: 2 });
    applyPbrSurface(MAT.swDomeCopper, 'agedBronze', { repeatX: 2, repeatY: 2 });
  }

  private box(w: number, h: number, d: number, mat: THREE.Material, x: number, yBottom: number, z: number, yaw = 0, opts: { walk?: boolean; collide?: boolean; shadow?: boolean } = {}) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, yBottom + h / 2, z);
    m.rotation.y = yaw;
    // Skip shadow-map rasterization on flat ground stripes, thin curbs, and tiny decorative trim (< 0.75 m tall)
    m.castShadow = opts.shadow !== false && h >= 0.75 && w * d >= 0.8;
    m.receiveShadow = true;
    this.scene.add(m);
    m.updateMatrixWorld(true);
    if (opts.walk !== false) this.phys.walkables.push(m);
    if (opts.collide !== false) this.phys.addOBB(x, z, w / 2, d / 2, yaw, yBottom, yBottom + h);
    return m;
  }

  private runFX(time: number, dt: number) {
    // 1. Subtle coastal water ripple shimmer
    if (this.waterTex) {
      this.waterTex.offset.set(
        (time * 0.021) % 1,
        (time * 0.014 + Math.sin(time * 0.35) * 0.025) % 1,
      );
    }
    // 1b. Star Wars Twin Binary Suns + Giant Ringed Gas Giant daytime fade & slow rotation
    if (this.skyBodiesGroup && this.skyRef) {
      const rayleigh = (this.skyRef.material.uniforms['rayleigh']?.value as number | undefined) ?? 1.25;
      const skyAlpha = this.skyRef.visible ? smoothstep(0.26, 1.05, rayleigh) : 0;
      this.skyBodiesGroup.visible = skyAlpha > 0.01;
      if (this.skyBodiesGroup.visible) {
        for (const item of this.skyFadeMats) {
          item.mat.opacity = item.base * skyAlpha;
        }
        if (this.gasGiantMesh) {
          this.gasGiantMesh.rotation.y = 0.65 + time * 0.008;
        }
      }
    }
    // 1c. Town Plaza Jedi / Republic Holo-Monument animation
    if (this.plazaHoloGroup) {
      const bob = Math.sin(time * 1.55) * 0.16;
      const shimmer = 0.5 + 0.5 * Math.sin(time * 5.2);
      this.plazaHoloGroup.position.y = this.plazaHoloBaseY + bob;
      if (this.plazaHoloCore) {
        this.plazaHoloCore.rotation.y = time * 0.65;
      }
      if (this.plazaHoloRings.length >= 3) {
        this.plazaHoloRings[0].rotation.set(0.35, time * 0.9, 0.22);
        this.plazaHoloRings[1].rotation.set(-0.42, -time * 0.62, 0.55);
        this.plazaHoloRings[2].rotation.set(0.18, time * 0.4, -0.32);
      }
      if (this.plazaHoloMat) {
        this.plazaHoloMat.opacity = 0.72 + shimmer * 0.16;
      }
      if (this.plazaHoloBeamMat) {
        this.plazaHoloBeamMat.opacity = 0.12 + shimmer * 0.06;
      }
    }
    // 1c-2. Mace Sanctuary Workbench holo-saber & Ancient Jedi Holocron animation
    if (this.benchHoloGroup) {
      this.benchHoloGroup.position.y = this.benchHoloBaseY + Math.sin(time * 2.2) * 0.05;
      this.benchHoloGroup.rotation.y = time * 0.9;
    }
    for (let i = 0; i < this.holocronMeshes.length; i++) {
      const hm = this.holocronMeshes[i];
      hm.grp.position.y = hm.baseY + Math.sin(time * 2.0 + hm.phase) * 0.11;
      hm.grp.rotation.y = time * 0.85 + hm.phase;
    }
    // 1d. Scanning Star Wars rooftop radar dishes, vaporator LEDs & spaceport approach chevrons
    for (const d of this.radarDishes) {
      d.obj.rotation.y = d.phase + Math.sin(time * d.speed + d.phase) * 0.85;
    }
    if (this.blinkCyanMat) {
      const p = 0.5 + 0.5 * Math.sin(time * 3.8);
      this.blinkCyanMat.emissiveIntensity = 1.2 + p * 2.1;
    }
    if (this.blinkAmberMat) {
      const p = 0.5 + 0.5 * Math.sin(time * 2.7 + 1.4);
      this.blinkAmberMat.emissiveIntensity = 1.1 + p * 2.2;
    }
    if (this.approachChevrons.length) {
      for (const ch of this.approachChevrons) {
        const wave = 0.5 + 0.5 * Math.sin(time * 4.2 - ch.phase);
        ch.mat.opacity = 0.18 + wave * 0.52;
      }
    }
    if (this.parkedAtstRoot) {
      // Subtle stationary sentinel head-pan while legs stay locked on the berth
      this.parkedAtstRoot.rotation.y = this.parkedAtstBaseYaw + Math.sin(time * 0.52) * 0.24;
    }
    for (let i = 0; i < this.astromechDomes.length; i++) {
      animateAstromechDome(this.astromechDomes[i], dt, false);
    }
    // 2. Giant levitating Kyber monolith crystal, satellite shards, point light & sky beam
    if (this.kyberGroup) {
      const bob = Math.sin(time * 1.35) * 0.72;
      const pulse = 0.5 + 0.5 * Math.sin(time * 2.3);
      this.kyberGroup.position.y = this.kyberBaseY + bob;
      this.kyberGroup.rotation.y = time * 0.38;
      this.kyberGroup.rotation.z = Math.sin(time * 0.8) * 0.045;
      if (this.kyberSatellites) {
        this.kyberSatellites.rotation.y = -time * 1.15;
        this.kyberSatellites.position.y = Math.sin(time * 2.1) * 0.24;
      }
      if (this.kyberCrystalMat) {
        this.kyberCrystalMat.emissiveIntensity = 1.9 + pulse * 1.05;
      }
      if (this.kyberLight) {
        this.kyberLight.position.y = this.kyberBaseY + bob;
        this.kyberLight.intensity = this.islandLightsActive ? 5.2 + pulse * 3.4 : 0;
      }
      if (this.kyberBeamCoreMat) {
        this.kyberBeamCoreMat.opacity = 0.44 + pulse * 0.22;
      }
      if (this.kyberBeamAuraMat) {
        this.kyberBeamAuraMat.opacity = 0.13 + pulse * 0.08;
      }
      if (this.altarCorona) {
        this.altarCorona.rotation.z = time * 0.55;
        const sc = 0.96 + pulse * 0.1;
        this.altarCorona.scale.set(sc, sc, 1);
      }
    }
    // 3. 3 counter-rotating floating golden-stone Force rings
    if (this.kyberRings.length >= 3) {
      const hoverY = this.kyberBaseY + Math.sin(time * 1.35) * 0.42;
      const [r0, r1, r2] = this.kyberRings;
      r0.position.y = hoverY;
      r0.rotation.set(0.42 + Math.sin(time * 0.7) * 0.18, time * 0.82, 0.22);
      r1.position.y = hoverY;
      r1.rotation.set(-0.36, -time * 0.58, 0.52 + Math.cos(time * 0.55) * 0.16);
      r2.position.y = hoverY;
      r2.rotation.set(0.18 + Math.cos(time * 0.45) * 0.14, time * 0.34, -0.34);
    }
    // 4. 6 flickering roaring blue-gold energy braziers
    if (this.brazierFlames.length) {
      const globalFlick = 0.5 + 0.32 * Math.sin(time * 6.4) + 0.18 * Math.sin(time * 15.3);
      if (this.brazierGoldMat) this.brazierGoldMat.emissiveIntensity = 2.6 + globalFlick * 1.3;
      if (this.brazierCyanMat) this.brazierCyanMat.emissiveIntensity = 2.3 + globalFlick * 1.5;
      if (this.brazierHaloMat) this.brazierHaloMat.opacity = 0.18 + globalFlick * 0.12;
      for (const b of this.brazierFlames) {
        const f1 = Math.sin(time * 7.8 + b.phase);
        const f2 = Math.cos(time * 13.4 + b.phase * 1.7);
        const sy = 1 + f1 * 0.16 + f2 * 0.08;
        const sxz = 1 - f1 * 0.06;
        b.goldCore.scale.set(sxz, sy, sxz);
        b.goldCore.rotation.y = time * 1.9 + b.phase;
        b.cyanOuter.scale.set(1 + f2 * 0.09, 1 + f1 * 0.2, 1 - f2 * 0.07);
        b.cyanOuter.rotation.y = -time * 1.4 + b.phase;
        const hs = 0.94 + (f1 * 0.5 + 0.5) * 0.16;
        b.innerHalo.scale.setScalar(hs);
      }
    }
  }

  private buildStarWarsSky(sunDir: THREE.Vector3) {
    const grp = new THREE.Group();
    this.skyBodiesGroup = grp;
    this.skyFadeMats = [];

    const trackFade = <T extends THREE.Material & { opacity: number }>(mat: T, base: number): T => {
      this.skyFadeMats.push({ mat, base });
      return mat;
    };

    // ---- 1. Tatooine-style Twin Binary Suns (upper-left sky from spawn & main menu) ----
    const sun1Pos = sunDir.clone().normalize().multiplyScalar(2600);
    const sun1CoreMat = trackFade(
      new THREE.MeshBasicMaterial({ color: 0xfff8e2, transparent: true, opacity: 0.98, fog: false, depthWrite: false }),
      0.98,
    );
    const sun1Core = new THREE.Mesh(new THREE.SphereGeometry(76, 20, 14), sun1CoreMat);
    sun1Core.position.copy(sun1Pos);

    const sun1GlowMat = trackFade(
      new THREE.SpriteMaterial({
        map: getSunGlowTexture('sw_sun1_glow', '#ffffff', '#ffdf92', 'rgba(255,205,112,0.34)'),
        color: 0xffffff,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        fog: false,
        depthWrite: false,
      }),
      0.92,
    );
    const sun1Glow = new THREE.Sprite(sun1GlowMat);
    sun1Glow.position.copy(sun1Pos);
    sun1Glow.scale.set(540, 540, 1);

    const sun1HaloMat = trackFade(
      new THREE.SpriteMaterial({
        map: getSunGlowTexture('sw_sun1_halo', '#fff4cc', '#ffd27a', 'rgba(255,190,100,0.16)'),
        color: 0xffffff,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        fog: false,
        depthWrite: false,
      }),
      0.42,
    );
    const sun1Halo = new THREE.Sprite(sun1HaloMat);
    sun1Halo.position.copy(sun1Pos);
    sun1Halo.scale.set(1040, 1040, 1);

    // Companion pale-orange sun nestled beside primary sun
    const sun2Dir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(70.5), THREE.MathUtils.degToRad(198.5));
    const sun2Pos = sun2Dir.multiplyScalar(2600);
    const sun2CoreMat = trackFade(
      new THREE.MeshBasicMaterial({ color: 0xffc87a, transparent: true, opacity: 0.96, fog: false, depthWrite: false }),
      0.96,
    );
    const sun2Core = new THREE.Mesh(new THREE.SphereGeometry(52, 18, 12), sun2CoreMat);
    sun2Core.position.copy(sun2Pos);

    const sun2GlowMat = trackFade(
      new THREE.SpriteMaterial({
        map: getSunGlowTexture('sw_sun2_glow', '#ffe6b3', '#ff9d4a', 'rgba(255,136,52,0.28)'),
        color: 0xffffff,
        transparent: true,
        opacity: 0.86,
        blending: THREE.AdditiveBlending,
        fog: false,
        depthWrite: false,
      }),
      0.86,
    );
    const sun2Glow = new THREE.Sprite(sun2GlowMat);
    sun2Glow.position.copy(sun2Pos);
    sun2Glow.scale.set(380, 380, 1);

    grp.add(sun1Core, sun1Glow, sun1Halo, sun2Core, sun2Glow);

    // ---- 2. Colossal Pale Ringed Outer Rim Gas Giant Moon (upper-right daytime sky!) ----
    const planetPos = new THREE.Vector3().setFromSphericalCoords(2500, THREE.MathUtils.degToRad(68), THREE.MathUtils.degToRad(154));
    const planetGrp = new THREE.Group();
    planetGrp.position.copy(planetPos);

    const planetMat = trackFade(
      new THREE.MeshStandardMaterial({
        color: 0xf7f2e8,
        map: getGasGiantTexture(),
        roughness: 0.72,
        metalness: 0.02,
        emissive: new THREE.Color(0x8bb6d8),
        emissiveIntensity: 0.36,
        transparent: true,
        opacity: 0.86,
        fog: false,
      }),
      0.86,
    );
    const planet = new THREE.Mesh(new THREE.SphereGeometry(320, 36, 24), planetMat);
    planet.rotation.z = -0.24;
    this.gasGiantMesh = planet;

    // Soft atmospheric limb veil so planet blends naturally through daytime sky
    const limbMat = trackFade(
      new THREE.MeshBasicMaterial({
        color: 0xbfe0f5,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        fog: false,
        depthWrite: false,
      }),
      0.16,
    );
    const limb = new THREE.Mesh(new THREE.SphereGeometry(330, 28, 18), limbMat);

    // Tilted translucent planetary rings with radial UVs
    const innerR = 415, outerR = 735;
    const ringGeo = new THREE.RingGeometry(innerR, outerR, 72, 1);
    const rPos = ringGeo.getAttribute('position') as THREE.BufferAttribute;
    const rUv = ringGeo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < rPos.count; i++) {
      const vx = rPos.getX(i), vy = rPos.getY(i);
      const rad = Math.hypot(vx, vy);
      rUv.setXY(i, (rad - innerR) / (outerR - innerR), (Math.atan2(vy, vx) + Math.PI) / (Math.PI * 2));
    }
    rUv.needsUpdate = true;

    const ringMat = trackFade(
      new THREE.MeshBasicMaterial({
        map: getPlanetRingTexture(),
        color: 0xf6efe0,
        transparent: true,
        opacity: 0.56,
        side: THREE.DoubleSide,
        fog: false,
        depthWrite: false,
      }),
      0.56,
    );
    const rings = new THREE.Mesh(ringGeo, ringMat);
    rings.rotation.set(Math.PI * 0.4, 0.24, -0.34);

    planetGrp.add(planet, limb, rings);
    grp.add(planetGrp);
    this.scene.add(grp);
  }

  build(): WorldBuild {
    this.initSharedTextures();
    const scene = this.scene, terrain = this.terrain;
    // ---- environment (warm golden-hour binary-sun lighting + crisp sky hemisphere balance) ----
    const sky = new Sky();
    sky.scale.setScalar(20000);
    const su = sky.material.uniforms;
    su['turbidity'].value = 3.2; su['rayleigh'].value = 1.25; su['mieCoefficient'].value = 0.0046; su['mieDirectionalG'].value = 0.82;
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(64), THREE.MathUtils.degToRad(205));
    su['sunPosition'].value.copy(sunDir);
    scene.add(sky);
    this.skyRef = sky;
    this.buildStarWarsSky(sunDir);
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.setHex(0xbcd3e6);
      scene.fog.density = 0.00045;
    }
    const hemi = new THREE.HemisphereLight(0xd6ecff, 0x7a6a55, 2.05);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff0d4, 3.0);
    sun.position.copy(sunDir).multiplyScalar(200);
    sun.castShadow = true;
    const shadowRes = this.isMobile ? 1024 : 2048;
    sun.shadow.mapSize.set(shadowRes, shadowRes);
    const sc = sun.shadow.camera;
    sc.left = -75; sc.right = 75; sc.top = 75; sc.bottom = -75; sc.near = 1; sc.far = 600;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.045;
    scene.add(sun, sun.target);

    scene.add(terrain.buildMesh());
    const waterTex = tileTex(getWaterRippleTexture(), 360, 360);
    this.waterTex = waterTex;
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x1b7c96,
      map: waterTex,
      bumpMap: waterTex,
      bumpScale: 0.14,
      roughness: 0.12,
      metalness: 0.24,
      transparent: true,
      opacity: 0.90,
    });
    waterMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vOceanWPos;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvOceanWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vOceanWPos;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float shoreR = length(vOceanWPos.xz);
          float lagoon = 1.0 - smoothstep(560.0, 1180.0, shoreR);
          vec3 shallowCol = vec3(0.14, 0.64, 0.68);
          vec3 deepCol = vec3(0.03, 0.16, 0.29);
          diffuseColor.rgb = mix(deepCol, shallowCol, lagoon) * (0.72 + diffuseColor.rgb * 0.52);`,
        );
    };
    waterMat.customProgramCacheKey = () => 'meridian-scarif-lagoon-water-v1';
    protectCustomShaderMaterial(waterMat);
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(40000, 40000).rotateX(-Math.PI / 2),
      waterMat,
    );
    water.position.y = WATER_LEVEL;
    // Automatic fallback driver if external caller has not yet ticked updateFX this frame
    water.onBeforeRender = () => {
      const now = performance.now() * 0.001;
      if (now - this.lastExplicitFXWall > 0.2) {
        this.runFX(now, 1 / 60);
      }
    };
    scene.add(water);

    const trackStart = this.buildCircuit();
    const preArchChildren = new Set<THREE.Object3D>(scene.children);
    this.buildTown();
    this.buildSanctuaryBenchAndHolocron();
    this.buildGarrisonBase();
    this.buildSkyport();
    this.buildTemple();
    this.buildOutpost();
    this.batchStaticArchitecture(preArchChildren);
    this.buildStationaryWalkers();
    const forceProps = this.buildForceProps();
    this.buildVegetation();
    this.buildClouds();
    const shards = this.buildShards();

    const updateFX = (time: number, dt: number) => {
      this.lastExplicitFXWall = performance.now() * 0.001;
      this.runFX(time, dt);
    };
    this.runFX(0, 0);

    const setIslandLightsActive = (active: boolean) => {
      this.islandLightsActive = active;
      if (this.hangarInteriorLight) {
        this.hangarInteriorLight.intensity = active ? 2.25 : 0;
      }
      if (this.kyberLight && !active) {
        this.kyberLight.intensity = 0;
      }
    };

    return {
      shards,
      sun,
      hemi,
      sky,
      trackStart,
      water,
      forceProps,
      workbenchPos: this.workbenchPos.clone(),
      holocronSpots: this.holocronSpots.map((v) => v.clone()),
      updateFX,
      setIslandLightsActive,
    };
  }

  /**
   * Collapses ~2,200 static building, skatepark, skyport, temple, and outpost meshes by (Material, isWalkable)
   * into ~35 batched BufferGeometries, slashing ~2,000 WebGL draw calls AND speeding up 120 Hz walkable raycasts!
   */
  private batchStaticArchitecture(preArchChildren: Set<THREE.Object3D>): void {
    const scene = this.scene;
    scene.updateMatrixWorld(true);

    const dynamicRoots = new Set<THREE.Object3D>();
    if (this.plazaHoloGroup) dynamicRoots.add(this.plazaHoloGroup);
    if (this.skyportOpenGalaxyGroup) dynamicRoots.add(this.skyportOpenGalaxyGroup);
    for (const ar of this.plazaAstromechRoots) dynamicRoots.add(ar);
    if (this.benchHoloGroup) dynamicRoots.add(this.benchHoloGroup);
    for (const hm of this.holocronMeshes) dynamicRoots.add(hm.grp);
    if (this.plazaHoloCore) dynamicRoots.add(this.plazaHoloCore);
    for (const r of this.plazaHoloRings) dynamicRoots.add(r);
    for (const d of this.radarDishes) dynamicRoots.add(d.obj);
    if (this.kyberGroup) dynamicRoots.add(this.kyberGroup);
    if (this.kyberSatellites) dynamicRoots.add(this.kyberSatellites);
    for (const r of this.kyberRings) dynamicRoots.add(r);
    if (this.altarCorona) dynamicRoots.add(this.altarCorona);
    for (const b of this.brazierFlames) {
      dynamicRoots.add(b.goldCore);
      dynamicRoots.add(b.cyanOuter);
      dynamicRoots.add(b.innerHalo);
    }

    const isDynamic = (obj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur && cur !== scene) {
        if (dynamicRoots.has(cur)) return true;
        cur = cur.parent;
      }
      return false;
    };

    const walkableSet = new Set<THREE.Mesh>(this.phys.walkables);
    type Bucket = {
      mat: THREE.Material;
      walkable: boolean;
      castShadow: boolean;
      receiveShadow: boolean;
      geos: THREE.BufferGeometry[];
    };
    const buckets = new Map<string, Bucket>();
    const matIds = new Map<THREE.Material, number>();
    let nextMatId = 1;
    const meshesToRemove: THREE.Mesh[] = [];

    const newRoots = scene.children.filter((c) => !preArchChildren.has(c));
    for (const root of newRoots) {
      root.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh || (obj as THREE.InstancedMesh).isInstancedMesh || (obj as THREE.SkinnedMesh).isSkinnedMesh) {
          return;
        }
        if (isDynamic(obj)) return;
        const m = obj as THREE.Mesh;
        if (!m.visible || Array.isArray(m.material) || !m.material || !m.geometry) return;
        // Skip meshes with custom onBeforeRender hooks
        if (typeof m.onBeforeRender === 'function' && m.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender) {
          return;
        }
        const srcGeo = m.geometry;
        if (!srcGeo.attributes.position || srcGeo.attributes.position.count === 0) return;

        let mid = matIds.get(m.material);
        if (!mid) {
          mid = nextMatId++;
          matIds.set(m.material, mid);
        }
        const isWalk = walkableSet.has(m);
        const hasColor = !!srcGeo.attributes.color;
        const key = `${mid}_${isWalk ? 1 : 0}_${m.castShadow ? 1 : 0}_${hasColor ? 1 : 0}`;

        const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
        g.applyMatrix4(m.matrixWorld);
        for (const attrName of Object.keys(g.attributes)) {
          if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv' && (attrName !== 'color' || !hasColor)) {
            g.deleteAttribute(attrName);
          }
        }
        if (!g.attributes.normal) g.computeVertexNormals();
        if (!g.attributes.uv) {
          g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
        }

        let b = buckets.get(key);
        if (!b) {
          b = {
            mat: m.material,
            walkable: isWalk,
            castShadow: m.castShadow,
            receiveShadow: m.receiveShadow,
            geos: [],
          };
          buckets.set(key, b);
        } else if (m.receiveShadow) {
          b.receiveShadow = true;
        }
        b.geos.push(g);
        meshesToRemove.push(m);
      });
    }

    if (meshesToRemove.length === 0) return;

    const removedSet = new Set<THREE.Mesh>(meshesToRemove);
    for (const m of meshesToRemove) {
      m.parent?.remove(m);
    }
    // Prune empty group shells left behind
    const hasRemainingContent = (o: THREE.Object3D): boolean => {
      if ((o as THREE.Mesh).isMesh || (o as THREE.Light).isLight || (o as THREE.Sprite).isSprite || (o as THREE.Points).isPoints || (o as THREE.Line).isLine) {
        return true;
      }
      for (const c of o.children) {
        if (hasRemainingContent(c)) return true;
      }
      return false;
    };
    for (const root of newRoots) {
      if (root.parent === scene && !hasRemainingContent(root) && !dynamicRoots.has(root)) {
        scene.remove(root);
      }
    }

    const batchedGroup = new THREE.Group();
    batchedGroup.name = 'meridian-batched-architecture';
    const newWalkables: THREE.Mesh[] = this.phys.walkables.filter((w) => !removedSet.has(w));

    for (const b of buckets.values()) {
      const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      if (b.geos.length > 1) {
        for (const g of b.geos) g.dispose();
      }
      if (!merged) continue;
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      const mm = new THREE.Mesh(merged, b.mat);
      mm.castShadow = b.castShadow;
      mm.receiveShadow = b.receiveShadow;
      batchedGroup.add(mm);
      if (b.walkable) {
        newWalkables.push(mm);
      }
    }

    scene.add(batchedGroup);
    batchedGroup.updateMatrixWorld(true);
    this.phys.walkables = newWalkables;
  }

  // ---------------------------------------------------------------- Meridian Podrace Canyon & Starting Arena
  private buildCircuit(): number {
    const T = this.terrain;
    const dirtTex = tileTex(getPodraceDirtTexture(), 1, 1);
    const sandPhoto = getTerrainPhotoTexture('tatooine_sand');
    const podTrackMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: dirtTex,
      bumpMap: sandPhoto,
      bumpScale: 0.035,
      vertexColors: true,
      roughness: 0.93,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const warmSand = new THREE.Color(0xd2a46d);
    const canyonShoulder = new THREE.Color(0xa67648);
    const track = new THREE.Mesh(
      Terrain.ribbon(T.track, true, TRACK_WIDTH, 0.045, (i) => {
        const c = Math.min(1, Math.abs(T.track[i].curv) * 28);
        return warmSand.clone().lerp(canyonShoulder, c * 0.25);
      }),
      podTrackMat,
    );
    track.receiveShadow = true;
    this.scene.add(track);

    //Locate Starting Arena anchor around (300, 60)
    let start = 0, best = 1e9;
    T.track.forEach((s, i) => {
      const d = Math.hypot(s.x - 300, s.z - 60);
      if (d < best) {
        best = d;
        start = i;
      }
    });
    const s0 = T.track[start];
    const y = s0.y;
    const yaw = Math.atan2(s0.hx, s0.hz);
    const rx = -s0.hz, rz = s0.hx;

    // Glowing cyan/amber repulsor start-grid emitter trench embedded across the sandy track
    const gridBar = new THREE.Mesh(new THREE.BoxGeometry(TRACK_WIDTH - 1.4, 0.08, 0.95), MAT.swSlateDark);
    gridBar.position.set(s0.x, y + 0.06, s0.z);
    gridBar.rotation.y = yaw;
    const gridGlow = new THREE.Mesh(new THREE.BoxGeometry(TRACK_WIDTH - 2.2, 0.05, 0.34), MAT.swGlowCyan);
    gridGlow.position.set(s0.x, y + 0.095, s0.z);
    gridGlow.rotation.y = yaw;
    this.scene.add(gridBar, gridGlow);

    // Episode I Boonta Eve / Ord Ibanna Monumental Sandstone & Rusted-Durasteel Starting Arch
    const pierOff = TRACK_WIDTH / 2 + 3.6;
    const tuskMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x6c5442, roughness: 0.72, metalness: 0.38 }),
      'sandstoneAshlar',
      { repeatX: 2, repeatY: 3 },
    );
    for (const sd of [-1, 1]) {
      const px = s0.x + rx * sd * pierOff;
      const pz = s0.z + rz * sd * pierOff;
      // Battered sandstone pylon base + upper rusted durasteel tower
      this.box(4.6, 5.4, 4.8, MAT.stone, px, y, pz, yaw);
      this.box(3.4, 6.2, 3.6, MAT.stoneDark, px - rx * sd * 0.35, y + 5.4, pz - rz * sd * 0.35, yaw);
      this.box(3.9, 0.45, 4.1, MAT.swSlateDark, px, y + 5.25, pz, yaw, { collide: false, walk: false });
      // Inward-curving rusted durasteel tusk ribs rising to central Race Control Pod
      const rib = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.85, 8.6, 8), tuskMat);
      rib.position.set(px - rx * sd * 3.2, y + 12.2, pz - rz * sd * 3.2);
      rib.rotation.y = yaw;
      rib.rotation.z = sd * 0.56;
      rib.castShadow = true;
      this.scene.add(rib);
      // Hanging vertical Podrace guild banners flanking each pier
      const bnr = new THREE.Mesh(
        new THREE.PlaneGeometry(1.75, 5.4),
        new THREE.MeshStandardMaterial({ map: getOutpostBannerTexture(), roughness: 0.8, side: THREE.DoubleSide }),
      );
      bnr.position.set(px - rx * sd * 2.55, y + 7.2, pz - rz * sd * 2.55);
      bnr.rotation.y = yaw;
      this.scene.add(bnr);
    }

    // Overhead Podrace Truss Span & Suspended Central Announcer / Race Control Pod
    this.box(TRACK_WIDTH + 7.5, 1.35, 2.2, MAT.swSlateDark, s0.x, y + 12.6, s0.z, yaw, { collide: false, walk: false });
    this.box(7.4, 2.6, 4.2, MAT.swSlate, s0.x, y + 13.4, s0.z, yaw, { collide: false, walk: false });
    this.box(6.6, 0.72, 4.42, MAT.swGlowCyan, s0.x, y + 14.3, s0.z, yaw, { collide: false, walk: false, shadow: false });
    // Glowing Aurebesh Podrace Arena holoboards on both faces of the Starting Arch
    const archSignMat = new THREE.MeshStandardMaterial({
      map: getAurebeshSignTexture('amber'),
      emissive: 0xffaa32,
      emissiveMap: getAurebeshSignTexture('amber'),
      emissiveIntensity: 1.25,
      roughness: 0.28,
    });
    for (const face of [-1, 1]) {
      const sg = new THREE.Mesh(new THREE.BoxGeometry(8.6, 2.1, 0.18), archSignMat);
      sg.position.set(s0.x + s0.hx * face * 1.24, y + 12.1, s0.z + s0.hz * face * 1.24);
      sg.rotation.y = yaw + (face < 0 ? Math.PI : 0);
      this.scene.add(sg);
    }
    // Podrace countdown signal holo-lamps under the arch
    const amberLampMat = new THREE.MeshStandardMaterial({ color: 0xffcf70, emissive: 0xff8c1a, emissiveIntensity: 2.5, roughness: 0.2 });
    const greenLampMat = new THREE.MeshStandardMaterial({ color: 0x62ff8e, emissive: 0x18e858, emissiveIntensity: 2.7, roughness: 0.2 });
    const lampSphere = new THREE.SphereGeometry(0.26, 10, 8);
    for (let p = -2; p <= 2; p++) {
      const lx = s0.x + rx * (p * 2.4);
      const lz = s0.z + rz * (p * 2.4);
      const lMesh = new THREE.Mesh(lampSphere, Math.abs(p) === 2 ? amberLampMat : greenLampMat);
      lMesh.position.set(lx, y + 12.35, lz);
      this.scene.add(lMesh);
    }

    // Terraced Tatooine / Mos Espa Sandstone Grandstand Bleachers + Weathered Desert Sun-Canopies (West of Arena)
    const canopyClothMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0xb85a38, roughness: 0.88, side: THREE.DoubleSide }),
      'canvasWeave',
      { repeatX: 2, repeatY: 3 },
    );
    const canopySandMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0xd4be98, roughness: 0.9, side: THREE.DoubleSide }),
      'canvasWeave',
      { repeatX: 2, repeatY: 3 },
    );
    for (let k = 0; k < 4; k++) {
      this.box(5.5, 1.8 + k * 1.85, 98, k % 2 === 0 ? MAT.stone : MAT.stoneDark, 273 - k * 5.6, y, 8, 0);
    }
    // Sun-canopy shade sails & bronze support masts crowning the top grandstand terrace
    for (let c = 0; c < 5; c++) {
      const cz = -32 + c * 20;
      for (const sd of [-7.5, 7.5]) {
        this.box(0.32, 4.6, 0.32, MAT.swSlateDark, 255, y + 7.4, cz + sd, 0, { collide: false, walk: false });
      }
      const sail = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.14, 16.4), c % 2 === 0 ? canopyClothMat : canopySandMat);
      sail.position.set(257.2, y + 11.7, cz);
      sail.rotation.z = -0.14;
      sail.castShadow = true;
      this.scene.add(sail);
    }

    // Open-Bay Star Wars Podracer Pit Hangar, Ribbed Copper Domes & Fueling Vaporators (East of Arena)
    const pitDomeGeo = this.makeRibbedDomeGeo();
    this.box(16, 6.8, 86, MAT.swPlasterWarm, 338, y, 8, 0);
    this.box(16.8, 0.55, 86.8, MAT.swSlate, 338, y + 6.8, 8, 0, { collide: false });
    // 4 recessed open Podracer service bays facing the starting grid
    for (let b = 0; b < 4; b++) {
      const bz = -24 + b * 21.5;
      this.box(0.55, 4.8, 13.5, MAT.dark, 329.8, y + 0.1, bz, 0, { collide: false, walk: false });
      this.box(2.4, 0.28, 14.4, MAT.swSlateDark, 328.9, y + 5.05, bz, 0, { collide: false, walk: false });
      this.box(0.18, 0.22, 12.6, b % 2 === 0 ? MAT.swGlowAmber : MAT.swGlowCyan, 329.6, y + 4.82, bz, 0, { collide: false, walk: false, shadow: false });
      if (b % 2 === 0) {
        const dm = new THREE.Mesh(pitDomeGeo, b === 0 ? MAT.swDomeCopper : MAT.swDomeSand);
        dm.position.set(339, y + 7.35, bz + 5);
        dm.scale.set(5.4, 3.6, 5.4);
        dm.castShadow = true;
        this.scene.add(dm);
      }
    }
    this.buildMoistureVaporators([[326, -39], [326, 55]], y);

    // 6 Canyon Repulsor Checkpoint Gate Pylons & 2 Natural Sandstone Overhang Arches spanning the Canyon!
    const tn = T.track.length;
    const pylonShaftG = new THREE.CylinderGeometry(0.32, 0.72, 7.6, 7);
    const pylonCapG = new THREE.OctahedronGeometry(0.52, 0);
    const canyonArchG = this.makeSandstoneArchGeo();
    const canyonArchMat = new THREE.MeshStandardMaterial({
      color: 0xc29368,
      map: tileTex(getSandstoneMasonryTexture(), 3, 2),
      roughness: 0.92,
    });

    for (let gIdx = 1; gIdx <= 6; gIdx++) {
      const ti = Math.floor((gIdx / 7) * tn);
      const sm = T.track[(start + ti) % tn];
      if (Math.hypot(sm.x - s0.x, sm.z - s0.z) < 55) continue;
      const gyaw = Math.atan2(sm.hx, sm.hz);
      const grx = -sm.hz, grz = sm.hx;
      const span = TRACK_WIDTH / 2 + 2.8;
      for (const sd of [-1, 1]) {
        const gx = sm.x + grx * sd * span;
        const gz = sm.z + grz * sd * span;
        const gy = T.heightAt(gx, gz);
        const shaft = new THREE.Mesh(pylonShaftG, MAT.swSlateDark);
        shaft.position.set(gx, gy + 3.6, gz);
        shaft.rotation.z = sd * 0.08;
        shaft.rotation.y = gyaw;
        shaft.castShadow = true;
        const orb = new THREE.Mesh(pylonCapG, gIdx % 2 === 0 ? MAT.swGlowCyan : MAT.swGlowAmber);
        orb.position.set(gx - grx * sd * 0.3, gy + 7.65, gz - grz * sd * 0.3);
        this.scene.add(shaft, orb);
        this.phys.addOBB(gx, gz, 0.75, 0.75, gyaw, gy, gy + 7.6);
      }
      // Place natural Beggar's Canyon sandstone rock bridge arches over 2 deep eastern canyon sectors
      if (gIdx === 2 || gIdx === 4) {
        const arch = new THREE.Mesh(canyonArchG, canyonArchMat);
        arch.position.set(sm.x, sm.y - 1.2, sm.z);
        arch.rotation.y = gyaw + Math.PI / 2;
        arch.scale.set(1.85, 1.65, 1.55);
        arch.castShadow = true;
        arch.receiveShadow = true;
        this.scene.add(arch);
      }
    }

    return start;
  }

  // ---------------------------------------------------------------- town (Star Wars Outer Rim Outpost)
  private makeRibbedDomeGeo(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    // Smooth cel-friendly Naboo / Tatooine hemisphere shell
    const hemi = new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.52);
    parts.push(hemi);
    // 8 raised architectural meridian ribs wrapping the dome
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const rib = new THREE.TorusGeometry(1.015, 0.032, 5, 14, Math.PI * 0.5);
      rib.rotateY(a);
      parts.push(rib);
    }
    // Base collar flange
    const rim = new THREE.CylinderGeometry(1.04, 1.07, 0.12, 16);
    rim.translate(0, 0.04, 0);
    parts.push(rim);
    return mergeGeos(parts);
  }

  /**
   * Builds Mace's Sanctuary 3D Jedi Lightsaber Workbench Table (x = -12, z = 336)
   * and two interactive Ancient Jedi Holocron meditation pedestals (Meridian Plaza + Jedi Temple).
   */
  private buildSanctuaryBenchAndHolocron() {
    const base = this.terrain.zoneHeight['town'];
    const bx = -12;
    const bz = 336;
    this.workbenchPos.set(bx, base, bz);

    // Open-air sandstone Jedi Sanctuary pavilion canopy & back wall behind the workbench
    this.box(6.2, 0.24, 4.4, MAT.stone, bx, base, bz, 0);
    this.box(5.8, 3.2, 0.45, MAT.stoneDark, bx, base + 0.24, bz - 1.95, 0);
    this.box(0.45, 3.2, 0.45, MAT.stoneDark, bx - 2.65, base + 0.24, bz + 1.85, 0);
    this.box(0.45, 3.2, 0.45, MAT.stoneDark, bx + 2.65, base + 0.24, bz + 1.85, 0);
    this.box(6.4, 0.36, 4.6, MAT.swSlate, bx, base + 3.44, bz, 0, { collide: false });

    // Metallic Jedi Lightsaber Workbench Table (Fallen Order inspired craft bench)
    const tableMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x262b36, metalness: 0.72, roughness: 0.36 }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 1 },
    );
    const brassMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0xd4a448, metalness: 0.88, roughness: 0.26 }),
      'templeGold',
      { repeatX: 2, repeatY: 1 },
    );
    const holoVioletMat = new THREE.MeshBasicMaterial({
      color: 0xb660ff,
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const holoCyanMat = new THREE.MeshBasicMaterial({
      color: 0x5ce6ff,
      transparent: true,
      opacity: 0.74,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.box(2.5, 0.92, 1.05, tableMat, bx, base + 0.24, bz - 0.35, 0);
    this.box(2.62, 0.08, 1.18, brassMat, bx, base + 1.16, bz - 0.35, 0, { collide: false, walk: false });

    // Glowing kyber crystal tray & holoprojector pad on top of workbench
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.06, 16), MAT.swSlateDark);
    pad.position.set(bx, base + 1.27, bz - 0.35);
    const padGlow = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.02, 16), holoCyanMat);
    padGlow.position.set(bx, base + 1.31, bz - 0.35);
    this.scene.add(pad, padGlow);

    // Floating rotating miniature lightsaber hologram hovering over the workbench
    this.benchHoloBaseY = base + 1.66;
    const benchHolo = new THREE.Group();
    benchHolo.position.set(bx, this.benchHoloBaseY, bz - 0.35);
    const hHilt = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.42, 10), holoCyanMat);
    hHilt.rotation.z = Math.PI * 0.42;
    const hBlade = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.82, 8), holoVioletMat);
    hBlade.rotation.z = Math.PI * 0.42;
    hBlade.position.set(-0.56, 0.14, 0);
    const hRing = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.012, 6, 28).rotateX(Math.PI / 2), holoCyanMat);
    hRing.position.y = -0.18;
    benchHolo.add(hHilt, hBlade, hRing);
    this.benchHoloGroup = benchHolo;
    this.scene.add(benchHolo);

    // Interactive Ancient Jedi Holocron Pedestals (Meridian Sanctuary + Ancient Jedi Temple)
    this.holocronSpots = [];
    this.holocronMeshes = [];
    const templeY = this.terrain.heightAt(TEMPLE.x, TEMPLE.z + 24);
    const spots: [number, number, number][] = [
      [12, base, 336],
      [TEMPLE.x, templeY, TEMPLE.z + 24],
    ];
    for (let i = 0; i < spots.length; i++) {
      const [hx, hy, hz] = spots[i];
      this.holocronSpots.push(new THREE.Vector3(hx, hy, hz));
      // Ornate stepped stone meditation plinth
      this.box(2.4, 0.22, 2.4, MAT.stone, hx, hy, hz, 0);
      this.box(1.15, 0.96, 1.15, MAT.stoneDark, hx, hy + 0.22, hz, Math.PI / 4);
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.045, 8, 24).rotateX(Math.PI / 2), brassMat);
      collar.position.set(hx, hy + 1.22, hz);
      this.scene.add(collar);

      // Floating rotating Jedi Holocron octahedron + golden lattice rings
      const hGrp = new THREE.Group();
      const baseY = hy + 1.82;
      hGrp.position.set(hx, baseY, hz);
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.36, 0), holoVioletMat);
      const inner = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), holoCyanMat);
      const ringA = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.018, 6, 28), brassMat);
      const ringB = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.015, 6, 24), holoCyanMat);
      ringB.rotation.x = Math.PI * 0.45;
      hGrp.add(crystal, inner, ringA, ringB);
      this.scene.add(hGrp);
      this.holocronMeshes.push({ grp: hGrp, baseY, phase: i * 1.9 });
    }
  }

  private buildTown() {
    const rnd = mulberry32(1234);
    const dRnd = mulberry32(6161);
    const base = this.terrain.zoneHeight['town'];
    const swWallTex = getStarWarsWallTexture();
    const town = FLATTEN_ZONES.find((z) => z.id === 'town')!;
    const placed: { x: number; z: number; r: number }[] = [];
    const swPalette = [0xdfd3be, 0xd1c2a8, 0xd8d5cc, 0xd4be9b, 0xcbc4b6, 0xceb392];

    this.radarDishes = [];
    this.blinkCyanMat = new THREE.MeshStandardMaterial({
      color: 0xa6f9ff,
      emissive: 0x38e8ff,
      emissiveIntensity: 2.2,
      roughness: 0.15,
    });
    this.blinkAmberMat = new THREE.MeshStandardMaterial({
      color: 0xffe09a,
      emissive: 0xff9f24,
      emissiveIntensity: 2.2,
      roughness: 0.15,
    });

    // Shared geometries & materials for Star Wars Outer Rim architecture
    const domeGeo = this.makeRibbedDomeGeo();
    const cupolaGeo = new THREE.CylinderGeometry(0.18, 0.42, 0.55, 8);
    const finialGeo = new THREE.CylinderGeometry(0.03, 0.07, 1.5, 6);
    const pipeGeo = new THREE.CylinderGeometry(0.16, 0.16, 1, 8);
    const unitBox = new THREE.BoxGeometry(1, 1, 1);

    const signCyanMat = new THREE.MeshStandardMaterial({
      map: getAurebeshSignTexture('cyan'),
      emissive: 0x54f0ff,
      emissiveMap: getAurebeshSignTexture('cyan'),
      emissiveIntensity: 1.15,
      roughness: 0.3,
    });
    const signAmberMat = new THREE.MeshStandardMaterial({
      map: getAurebeshSignTexture('amber'),
      emissive: 0xffaa32,
      emissiveMap: getAurebeshSignTexture('amber'),
      emissiveIntensity: 1.15,
      roughness: 0.3,
    });
    const signCrimsonMat = new THREE.MeshStandardMaterial({
      map: getAurebeshSignTexture('crimson'),
      emissive: 0xff4850,
      emissiveMap: getAurebeshSignTexture('crimson'),
      emissiveIntensity: 1.05,
      roughness: 0.3,
    });
    const signMats = [signCyanMat, signAmberMat, signCrimsonMat];
    const bannerMat = new THREE.MeshStandardMaterial({
      map: getOutpostBannerTexture(),
      roughness: 0.78,
      side: THREE.DoubleSide,
    });
    const domeMats = [MAT.swDomeSand, MAT.swDomeTeal, MAT.swDomeCopper];

    // Batched instance buckets for low draw calls on mobile
    type Xform = { x: number; y: number; z: number; sx: number; sy: number; sz: number; rx?: number; ry?: number; rz?: number };
    const slateInst: Xform[] = [];
    const slateDarkInst: Xform[] = [];
    const plasterInst: Xform[] = [];
    const bronzeInst: Xform[] = [];
    const pipeInst: Xform[] = [];
    const glowCyanInst: Xform[] = [];
    const glowAmberInst: Xform[] = [];

    const dishBowlGeo = new THREE.SphereGeometry(1.15, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.46);
    const dishFeedGeo = new THREE.CylinderGeometry(0.04, 0.09, 0.95, 6);
    const dishPostGeo = new THREE.CylinderGeometry(0.16, 0.24, 1.35, 8);
    const signGeo = new THREE.BoxGeometry(3.4, 1.55, 0.16);
    const bannerGeo = new THREE.PlaneGeometry(1.35, 3.6);

    let tries = 0;
    while (placed.length < 28 && tries++ < 900) {
      // Grounded 1-to-2 story Star Wars frontier cantinas, guild halls & adobe-domed dwellings (no modern skyscrapers!)
      const w = 10.5 + rnd() * 14.5, d = 10.5 + rnd() * 12.5, h = 4.8 + rnd() * 6.6;
      const x = -155 + rnd() * 212; // keep x > 62 open for the Garrison & Walker Staging Bay
      const z = town.cz + (rnd() * 2 - 1) * (town.hz! - 14);
      const r = Math.hypot(w, d) / 2;
      if (Math.hypot(x - 0, z - 320) < 38 + r) continue; // central Holo-Monument plaza & bazaar ring
      if (Math.abs(z - 318) < 9.5 && x > 24) continue;   // open promenade leading east to Garrison & Walkers
      if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + r + 5.5)) continue;
      placed.push({ x, z, r });

      const wallColor = swPalette[Math.floor(rnd() * swPalette.length)];
      const wallTex = swWallTex.clone();
      wallTex.needsUpdate = true;
      wallTex.repeat.set(Math.max(1, Math.round(w / 6.2)), Math.max(1, Math.round(h / 5.2)));
      const mat = new THREE.MeshStandardMaterial({ color: wallColor, map: wallTex, roughness: 0.86 });

      // Core walkable & collidable building hull (exact original OBB footprint preserved!)
      this.box(w, h, d, mat, x, base, z, 0);

      // Tapered / stepped Star Wars plaster foundation skirt & battered corner buttresses
      plasterInst.push({ x, y: base + 0.55, z, sx: w + 0.72, sy: 1.1, sz: d + 0.72 });
      slateInst.push({ x, y: base + 1.18, z, sx: w + 0.42, sy: 0.24, sz: d + 0.42 });
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          // angled corner buttress pilaster tapering outward at base
          plasterInst.push({
            x: x + sx * (w * 0.5 + 0.08),
            y: base + h * 0.36,
            z: z + sz * (d * 0.5 + 0.08),
            sx: 1.05,
            sy: h * 0.72,
            sz: 1.05,
            ry: Math.PI / 4,
          });
        }
      }

      // Stepped Star Wars parapet collar + overhanging slate-blue roof trim
      this.box(w * 0.94, 0.55, d * 0.94, MAT.swSlate, x, base + h, z, 0, { collide: false });
      plasterInst.push({ x, y: base + h + 0.62, z, sx: w * 0.88, sy: 0.34, sz: d * 0.88 });
      // Mid-height architectural belt band on taller outpost buildings
      if (h > 11) {
        slateInst.push({ x, y: base + h * 0.52, z, sx: w + 0.36, sy: 0.34, sz: d + 0.36 });
      }

      // Iconic Ribbed Naboo / Tatooine Hemisphere Dome + metallic cupola finial
      const domeR = Math.min(w, d) * (0.33 + dRnd() * 0.11);
      const domeH = domeR * (0.64 + dRnd() * 0.22);
      const domeMat = domeMats[Math.floor(dRnd() * domeMats.length)];
      const domeOffX = (w > d + 2.5 ? (dRnd() < 0.5 ? -1 : 1) * w * 0.14 : 0);
      const domeOffZ = (d > w + 2.5 ? (dRnd() < 0.5 ? -1 : 1) * d * 0.14 : 0);
      const domeY = base + h + 0.76;
      const dome = new THREE.Mesh(domeGeo, domeMat);
      dome.position.set(x + domeOffX, domeY, z + domeOffZ);
      dome.scale.set(domeR, domeH, domeR);
      dome.castShadow = true;
      dome.receiveShadow = true;
      const cupola = new THREE.Mesh(cupolaGeo, MAT.swBronze);
      cupola.position.set(x + domeOffX, domeY + domeH + 0.16, z + domeOffZ);
      cupola.scale.setScalar(Math.max(0.7, domeR * 0.24));
      const finial = new THREE.Mesh(finialGeo, MAT.metal);
      finial.position.set(x + domeOffX, domeY + domeH + 0.78, z + domeOffZ);
      this.scene.add(dome, cupola, finial);

      // Secondary side turret dome on wide cantina / guild halls
      if (Math.max(w, d) > 15.5) {
        const subR = domeR * 0.55;
        const subH = subR * 0.78;
        const sxOff = w >= d ? -Math.sign(domeOffX || 1) * w * 0.28 : 0;
        const szOff = d > w ? -Math.sign(domeOffZ || 1) * d * 0.28 : 0;
        const subDome = new THREE.Mesh(domeGeo, domeMats[(Math.floor(dRnd() * 3))]);
        subDome.position.set(x + sxOff, domeY, z + szOff);
        subDome.scale.set(subR, subH, subR);
        subDome.castShadow = true;
        this.scene.add(subDome);
      }

      // Determine primary street/plaza-facing side for entry portal, visor awning & holo-sign
      const toPlazaX = 0 - x, toPlazaZ = 320 - z;
      const faceZ = Math.abs(toPlazaZ) >= Math.abs(toPlazaX);
      const dirSign = faceZ ? (toPlazaZ >= 0 ? 1 : -1) : (toPlazaX >= 0 ? 1 : -1);
      const faceYaw = faceZ ? (dirSign > 0 ? 0 : Math.PI) : (dirSign > 0 ? Math.PI / 2 : -Math.PI / 2);
      const fx = x + (faceZ ? 0 : dirSign * (w * 0.5 + 0.08));
      const fz = z + (faceZ ? dirSign * (d * 0.5 + 0.08) : 0);
      const nx = faceZ ? 0 : dirSign;
      const nz = faceZ ? dirSign : 0;

      // Recessed glowing Star Wars entry portal + sloped angled visor awning
      const doorW = Math.min(3.8, (faceZ ? w : d) * 0.34);
      slateDarkInst.push({ x: fx + nx * 0.14, y: base + 1.9, z: fz + nz * 0.14, sx: doorW + 0.85, sy: 3.8, sz: 0.45, ry: faceYaw });
      (dRnd() < 0.55 ? glowAmberInst : glowCyanInst).push({
        x: fx + nx * 0.28,
        y: base + 1.75,
        z: fz + nz * 0.28,
        sx: doorW,
        sy: 3.1,
        sz: 0.16,
        ry: faceYaw,
      });
      // Sloped overhanging visor awning over the doorway
      slateInst.push({
        x: fx + nx * 0.95,
        y: base + 3.85,
        z: fz + nz * 0.95,
        sx: doorW + 1.8,
        sy: 0.22,
        sz: 1.9,
        rx: 0.28,
        ry: faceYaw,
      });
      // Protruding horizontal armored brow hood over upper visor slit
      if (h > 8.5) {
        const slitW = (faceZ ? w : d) * 0.62;
        slateDarkInst.push({
          x: fx + nx * 0.28,
          y: base + Math.min(h - 1.6, 6.8),
          z: fz + nz * 0.28,
          sx: slitW,
          sy: 0.32,
          sz: 0.68,
          ry: faceYaw,
        });
      }

      // Exterior cylindrical conduit pipes & armored power junction box
      const pipeSide = dRnd() < 0.5 ? -1 : 1;
      const px = x + (faceZ ? pipeSide * (w * 0.36) : -nx * (w * 0.5 + 0.22));
      const pz = z + (faceZ ? -nz * (d * 0.5 + 0.22) : pipeSide * (d * 0.36));
      pipeInst.push({ x: px, y: base + h * 0.48, z: pz, sx: 1, sy: h * 0.92, sz: 1 });
      pipeInst.push({ x: px + (faceZ ? 0.42 * pipeSide : 0), y: base + h * 0.42, z: pz + (faceZ ? 0 : 0.42 * pipeSide), sx: 0.72, sy: h * 0.8, sz: 0.72 });
      slateDarkInst.push({ x: px, y: base + 2.1, z: pz, sx: 1.15, sy: 1.45, sz: 0.72, ry: faceYaw });
      (dRnd() < 0.5 ? glowCyanInst : glowAmberInst).push({ x: px + nx * 0.1, y: base + 2.42, z: pz + nz * 0.1, sx: 0.55, sy: 0.14, sz: 0.78, ry: faceYaw });

      // Glowing Aurebesh Holo-Sign mounted on facade
      if (dRnd() < 0.78) {
        const signH = Math.min(base + h - 1.2, base + 5.2 + dRnd() * 2.2);
        const signMat = signMats[Math.floor(dRnd() * signMats.length)];
        const sign = new THREE.Mesh(signGeo, signMat);
        sign.position.set(fx + nx * 0.48, signH, fz + nz * 0.48);
        sign.rotation.y = faceYaw;
        this.scene.add(sign);
        bronzeInst.push({ x: fx + nx * 0.24, y: signH, z: fz + nz * 0.24, sx: 3.55, sy: 1.68, sz: 0.14, ry: faceYaw });
      }

      // Vertical Republic / Outer Rim Banner on plaza-side buildings
      if (Math.hypot(x, z - 320) < 95 && dRnd() < 0.7) {
        const sideShift = (faceZ ? w : d) * 0.34 * (dRnd() < 0.5 ? -1 : 1);
        const bx = fx + nx * 0.55 + (faceZ ? sideShift : 0);
        const bz = fz + nz * 0.55 + (faceZ ? 0 : sideShift);
        const by = base + Math.min(h - 2.2, 5.4);
        const banner = new THREE.Mesh(bannerGeo, bannerMat);
        banner.position.set(bx, by, bz);
        banner.rotation.y = faceYaw;
        this.scene.add(banner);
        bronzeInst.push({ x: bx, y: by + 1.85, z: bz, sx: 1.55, sy: 0.12, sz: 0.18, ry: faceYaw });
      }

      // Rooftop angled / spinning Star Wars radar comm dish
      if (dRnd() < 0.62) {
        const rx = x + (dRnd() < 0.5 ? -1 : 1) * (w * 0.32);
        const rz = z + (dRnd() < 0.5 ? -1 : 1) * (d * 0.32);
        const ry = base + h + 0.55;
        const dishGrp = new THREE.Group();
        dishGrp.position.set(rx, ry, rz);
        const post = new THREE.Mesh(dishPostGeo, MAT.swSlateDark);
        post.position.y = 0.68;
        const head = new THREE.Group();
        head.position.y = 1.45;
        const bowl = new THREE.Mesh(dishBowlGeo, MAT.metal);
        bowl.rotation.x = Math.PI * 0.68;
        const feed = new THREE.Mesh(dishFeedGeo, MAT.swBronze);
        feed.position.set(0, 0.35, 0.42);
        feed.rotation.x = Math.PI * 0.22;
        const tip = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 6), dRnd() < 0.5 ? this.blinkCyanMat : this.blinkAmberMat);
        tip.position.set(0, 0.7, 0.68);
        head.add(bowl, feed, tip);
        dishGrp.add(post, head);
        this.scene.add(dishGrp);
        this.radarDishes.push({ obj: head, speed: 0.32 + dRnd() * 0.45, phase: dRnd() * Math.PI * 2 });
      }
    }

    // Flush batched building details into ultra-fast InstancedMeshes
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eul = new THREE.Euler(), pv = new THREE.Vector3(), sv = new THREE.Vector3();
    const flushTownBatch = (geo: THREE.BufferGeometry, items: Xform[], mat: THREE.Material, shadow: boolean) => {
      if (!items.length) return;
      const im = new THREE.InstancedMesh(geo, mat, items.length);
      im.castShadow = shadow;
      im.receiveShadow = shadow;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        eul.set(it.rx ?? 0, it.ry ?? 0, it.rz ?? 0);
        q.setFromEuler(eul);
        m4.compose(pv.set(it.x, it.y, it.z), q, sv.set(it.sx, it.sy, it.sz));
        im.setMatrixAt(i, m4);
      }
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      this.scene.add(im);
    };
    flushTownBatch(unitBox, slateInst, MAT.swSlate, true);
    flushTownBatch(unitBox, slateDarkInst, MAT.swSlateDark, true);
    flushTownBatch(unitBox, plasterInst, MAT.swPlaster, true);
    flushTownBatch(unitBox, bronzeInst, MAT.swBronze, false);
    flushTownBatch(pipeGeo, pipeInst, MAT.metal, true);
    flushTownBatch(unitBox, glowCyanInst, MAT.swGlowCyan, false);
    flushTownBatch(unitBox, glowAmberInst, MAT.swGlowAmber, false);

    // ---- Architectural Town Plaza Court with Star Wars Naboo / Republic Inlaid Rings ----
    const plazaTex = tileTex(getConcreteGridTexture(), 16, 16);
    const plazaCourt = new THREE.Mesh(
      new THREE.CylinderGeometry(30, 30.3, 0.04, 40),
      new THREE.MeshStandardMaterial({
        color: 0xddd4c2,
        map: plazaTex,
        bumpMap: plazaTex,
        bumpScale: 0.018,
        roughness: 0.78,
      }),
    );
    plazaCourt.position.set(0, base, 320);
    plazaCourt.receiveShadow = true;
    const plazaRim = new THREE.Mesh(new THREE.RingGeometry(29.2, 30.6, 40).rotateX(-Math.PI / 2), MAT.swSlate);
    plazaRim.position.set(0, base + 0.025, 320);
    plazaRim.receiveShadow = true;
    const plazaBronzeRing = new THREE.Mesh(new THREE.RingGeometry(18.2, 18.85, 40).rotateX(-Math.PI / 2), MAT.swBronze);
    plazaBronzeRing.position.set(0, base + 0.026, 320);
    const plazaCyanRing = new THREE.Mesh(new THREE.RingGeometry(8.9, 9.35, 32).rotateX(-Math.PI / 2), MAT.swGlowCyan);
    plazaCyanRing.position.set(0, base + 0.028, 320);
    this.scene.add(plazaCourt, plazaRim, plazaBronzeRing, plazaCyanRing);

    // 4 diagonal carved Star Wars plaza benches with slate-blue & bronze accents
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const bx = Math.cos(a) * 16.5, bz = 320 + Math.sin(a) * 16.5;
      const byaw = -a + Math.PI / 2;
      this.box(3.8, 0.44, 0.76, MAT.stone, bx, base, bz, byaw);
      this.box(3.92, 0.09, 0.84, MAT.swSlate, bx, base + 0.37, bz, byaw, { collide: false, walk: false });
      this.box(3.6, 0.05, 0.88, MAT.swGlowCyan, bx, base + 0.16, bz, byaw, { collide: false, walk: false, shadow: false });
    }

    // ---- Iconic Jedi / Republic Plaza Holo-Monument (exact fountain OBB & walkable preserved!) ----
    // Tiered octagonal sandstone-and-slate stepped basin
    const basinLower = new THREE.Mesh(new THREE.CylinderGeometry(6.3, 6.8, 0.44, 8), MAT.stone);
    basinLower.position.set(0, base + 0.22, 320);
    basinLower.receiveShadow = true;
    basinLower.castShadow = true;
    const basinUpper = new THREE.Mesh(new THREE.CylinderGeometry(5.85, 6.15, 0.38, 8), MAT.swSlate);
    basinUpper.position.set(0, base + 0.62, 320);
    basinUpper.receiveShadow = true;
    basinUpper.castShadow = true;
    this.scene.add(basinLower, basinUpper);
    this.phys.walkables.push(basinLower, basinUpper);
    basinLower.updateMatrixWorld();
    basinUpper.updateMatrixWorld();
    this.phys.addOBB(0, 320, 6, 6, 0, base, base + 0.8);

    // 8 octagonal corner bronze emitter bollards ringing the stepped basin
    const bollardG = new THREE.CylinderGeometry(0.22, 0.3, 0.92, 6);
    const bollardCapG = new THREE.CylinderGeometry(0.18, 0.22, 0.12, 6);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const bx = Math.cos(a) * 6.02, bz = 320 + Math.sin(a) * 6.02;
      const bol = new THREE.Mesh(bollardG, MAT.swSlateDark);
      bol.position.set(bx, base + 0.72, bz);
      bol.castShadow = true;
      const cap = new THREE.Mesh(bollardCapG, MAT.swGlowCyan);
      cap.position.set(bx, base + 1.2, bz);
      this.scene.add(bol, cap);
    }

    // Glowing cyan water pool + luminous concentric water energy rings
    const holoPoolMat = new THREE.MeshStandardMaterial({
      color: 0x24b9dc,
      emissive: 0x0d8eb8,
      emissiveIntensity: 0.75,
      roughness: 0.12,
      metalness: 0.2,
    });
    const pool = new THREE.Mesh(new THREE.CylinderGeometry(5.3, 5.3, 0.1, 8), holoPoolMat);
    pool.position.set(0, base + 0.76, 320);
    this.scene.add(pool);
    const poolRingMat = new THREE.MeshBasicMaterial({ color: 0x7df9ff, transparent: true, opacity: 0.5, depthWrite: false });
    for (const [r0, r1] of [[2.2, 2.42], [3.8, 3.98]] as const) {
      const rip = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 8).rotateX(-Math.PI / 2), poolRingMat);
      rip.position.set(0, base + 0.83, 320);
      this.scene.add(rip);
    }

    // Chamfered obelisk holo-projector pedestal (keeps exact 1.2x3.5x1.2 collider)
    const pedestal = this.box(1.2, 3.5, 1.2, MAT.obsidian, 0, base + 0.8, 320);
    pedestal.castShadow = true;
    const obeliskBody = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 1.16, 3.35, 8), MAT.stone);
    obeliskBody.position.set(0, base + 2.48, 320);
    obeliskBody.castShadow = true;
    obeliskBody.receiveShadow = true;
    this.scene.add(obeliskBody);
    for (const [ry, rad] of [[1.05, 1.24], [2.45, 1.06], [3.95, 0.94]] as const) {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad * 1.04, 0.22, 8), MAT.swBronze);
      ring.position.set(0, base + ry, 320);
      this.scene.add(ring);
    }
    // 4 diagonal sculpted bronze & slate emitter buttress fins
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.32, 2.6, 0.95), MAT.swSlateDark);
      fin.position.set(Math.cos(a) * 1.05, base + 2.0, 320 + Math.sin(a) * 1.05);
      fin.rotation.y = -a + Math.PI / 2;
      fin.castShadow = true;
      this.scene.add(fin);
    }
    // Projector emitter lens dish at top of pedestal
    const emitterDish = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 0.72, 0.34, 8), MAT.swSlateDark);
    emitterDish.position.set(0, base + 4.35, 320);
    const emitterLens = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.86, 0.1, 16), MAT.swGlowCyan);
    emitterLens.position.set(0, base + 4.53, 320);
    this.scene.add(emitterDish, emitterLens);

    // Floating Translucent Cyan Holographic Jedi Order / Galactic Star-Map Projection
    this.plazaHoloBeamMat = new THREE.MeshBasicMaterial({
      color: 0x38e8ff,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const holoBeam = new THREE.Mesh(new THREE.CylinderGeometry(2.55, 0.68, 3.6, 16, 1, true), this.plazaHoloBeamMat);
    holoBeam.position.set(0, base + 6.3, 320);
    this.scene.add(holoBeam);

    this.plazaHoloBaseY = base + 6.55;
    this.plazaHoloGroup = new THREE.Group();
    this.plazaHoloGroup.position.set(0, this.plazaHoloBaseY, 320);

    this.plazaHoloMat = new THREE.MeshBasicMaterial({
      color: 0x54f4ff,
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const holoGoldMat = new THREE.MeshBasicMaterial({
      color: 0xffd66b,
      transparent: true,
      opacity: 0.76,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // 3 concentric rotating Galactic Star-Map holographic rings + orbiting star nodes
    this.plazaHoloRings = [];
    const holoRingSpecs: [number, number, number][] = [
      [1.55, 0.045, 4],
      [2.15, 0.04, 6],
      [2.75, 0.035, 8],
    ];
    const starNodeG = new THREE.SphereGeometry(0.095, 8, 6);
    for (const [rr, tube, nodes] of holoRingSpecs) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(rr, tube, 8, 36).rotateX(Math.PI / 2), this.plazaHoloMat);
      for (let n = 0; n < nodes; n++) {
        const na = (n / nodes) * Math.PI * 2;
        const star = new THREE.Mesh(starNodeG, n % 2 === 0 ? holoGoldMat : this.plazaHoloMat);
        star.position.set(Math.cos(na) * rr, 0, Math.sin(na) * rr);
        ring.add(star);
      }
      this.plazaHoloGroup.add(ring);
      this.plazaHoloRings.push(ring);
    }

    // Central spinning Holocron Crystal + Stylized Winged Jedi Order Emblem
    const coreGrp = new THREE.Group();
    const holocron = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), this.plazaHoloMat);
    const holocronHeart = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), holoGoldMat);
    // Vertical lightsaber crest blade
    const crest = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.14, 2.35, 6), this.plazaHoloMat);
    crest.position.y = 0.25;
    coreGrp.add(holocron, holocronHeart, crest);
    // 3 pairs of swept stylized Jedi wings flanking the central crest
    const wingSpecs: [number, number, number, number][] = [
      [0.62, 0.28, 1.05, 0.42],
      [0.88, -0.05, 1.32, 0.56],
      [0.72, -0.4, 0.92, 0.7],
    ];
    for (const side of [-1, 1]) {
      for (const [wx, wy, wLen, tilt] of wingSpecs) {
        const feather = new THREE.Mesh(new THREE.BoxGeometry(wLen, 0.13, 0.06), this.plazaHoloMat);
        feather.position.set(side * wx, wy, 0);
        feather.rotation.z = side * tilt;
        coreGrp.add(feather);
      }
    }
    this.plazaHoloCore = coreGrp;
    this.plazaHoloGroup.add(coreGrp);
    this.scene.add(this.plazaHoloGroup);

    // ---- Iconic Star Wars Outpost Bazaar Stalls, Entrance Archway, Droids & Moisture Vaporators ----
    const stallCanopyA = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0xb64e32, roughness: 0.88, side: THREE.DoubleSide }),
      'canvasWeave',
      { repeatX: 2, repeatY: 2 },
    );
    const stallCanopyB = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x3b6874, roughness: 0.86, side: THREE.DoubleSide }),
      'canvasWeave',
      { repeatX: 2, repeatY: 2 },
    );
    const stallSpots: [number, number, number][] = [
      [-31, 304, 0.46],
      [-31, 336, -0.46],
      [29, 297, 2.52],
      [31, 341, -2.52],
    ];
    for (let si = 0; si < stallSpots.length; si++) {
      const [sx, sz, syaw] = stallSpots[si];
      const cos = Math.cos(syaw), sin = Math.sin(syaw);
      // Sandstone counter bar + metallic service top
      this.box(5.4, 1.05, 1.15, MAT.stone, sx, base, sz, syaw);
      this.box(5.55, 0.1, 1.28, MAT.swSlateDark, sx, base + 1.05, sz, syaw, { collide: false, walk: false });
      // 4 slim bronze canopy poles + slanted desert cloth awning
      for (const px of [-2.4, 2.4]) {
        for (const pz of [-1.45, 1.45]) {
          const wx = sx + px * cos + pz * sin;
          const wz = sz - px * sin + pz * cos;
          this.box(0.14, 3.15, 0.14, MAT.swBronze, wx, base, wz, syaw, { collide: false, walk: false });
        }
      }
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(5.9, 0.12, 3.6), si % 2 === 0 ? stallCanopyA : stallCanopyB);
      canopy.position.set(sx, base + 3.22, sz);
      canopy.rotation.set(0.11, syaw, 0);
      canopy.castShadow = true;
      this.scene.add(canopy);
    }

    // Armored Star Wars Outpost East Archway framing the promenade from Meridian Outpost into the Walker Garrison
    const archX = 56, archZ = 318;
    for (const sd of [-6.8, 6.8]) {
      this.box(2.8, 7.6, 3.2, MAT.stone, archX, base, archZ + sd, 0);
      this.box(3.1, 0.45, 3.5, MAT.swSlateDark, archX, base + 7.45, archZ + sd, 0, { collide: false, walk: false });
    }
    this.box(2.4, 1.45, 16.8, MAT.swSlate, archX, base + 7.6, archZ, 0, { collide: false });
    this.box(2.55, 0.22, 12.6, MAT.swGlowCyan, archX, base + 7.48, archZ, 0, { collide: false, walk: false, shadow: false });

    // Sculpted 3D R2-D2 & R5-D4 Astromech Droids stationed around the Outpost Cantina Plaza
    const plazaAstros: { x: number; z: number; yaw: number; key: 'droid_r2' | 'droid_r5' }[] = [
      { x: -20.5, z: 314, yaw: 0.8, key: 'droid_r2' },
      { x: 21.5, z: 326, yaw: -2.1, key: 'droid_r5' },
    ];
    for (const sp of plazaAstros) {
      const anchor = new THREE.Group();
      anchor.position.set(sp.x, base, sp.z);
      anchor.rotation.y = sp.yaw;
      this.scene.add(anchor);
      this.plazaAstromechRoots.push(anchor);
      this.phys.addOBB(sp.x, sp.z, 0.48, 0.48, sp.yaw, base, base + 1.32);

      const mountPlazaAstro = (inst: THREE.Group | null) => {
        if (!inst) return;
        const dome = inst.getObjectByName('AstromechDome');
        if (dome) {
          dome.userData.astroYaw = 0;
          dome.userData.astroTarget = (Math.random() - 0.5) * 1.4;
          dome.userData.astroTimer = 1.4 + Math.random() * 2.2;
          this.astromechDomes.push(dome);
        }
        anchor.add(inst);
      };
      const cachedAstro = cloneFotgHangarAssetSync(sp.key);
      if (cachedAstro) {
        mountPlazaAstro(cachedAstro);
      } else {
        void loadFotgHangarAsset(sp.key).then(mountPlazaAstro);
      }
    }
    const gonkSpots: [number, number, number][] = [[-27.5, 306.5, 0.3], [33.5, 338.5, -1.2]];
    for (const [gx, gz, gyaw] of gonkSpots) {
      this.box(0.72, 0.88, 0.58, MAT.swSlateDark, gx, base + 0.28, gz, gyaw);
      this.box(0.78, 0.14, 0.64, MAT.rust, gx, base + 0.68, gz, gyaw, { collide: false, walk: false });
      for (const lx of [-0.18, 0.18]) {
        this.box(0.16, 0.28, 0.24, MAT.metal, gx + lx * Math.cos(gyaw), base, gz - lx * Math.sin(gyaw), gyaw, { collide: false, walk: false });
      }
    }

    const vaporatorSpots: [number, number][] = [
      [-23, 304], [23, 304], [-25, 336], [25, 336],
      [-74, 356], [-22, 364], [32, 362], [-118, 344], [48, 282],
    ];
    this.buildMoistureVaporators(vaporatorSpots, base);

    // ---- Star Wars Outpost Lamp Pylons (Plaza Ring + Garrison Promenade, ZERO asphalt street grid) ----
    const lampSpots: { x: number; z: number; yaw: number; cyan: boolean }[] = [
      { x: 38, z: 310, yaw: 0, cyan: true },
      { x: 38, z: 326, yaw: Math.PI, cyan: false },
      { x: 68, z: 310, yaw: 0, cyan: false },
      { x: 68, z: 326, yaw: Math.PI, cyan: true },
    ];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const lx = Math.cos(a) * 23.2;
      const lz = 320 + Math.sin(a) * 23.2;
      lampSpots.push({ x: lx, z: lz, yaw: Math.atan2(-lx, 320 - lz), cyan: i % 2 === 0 });
    }
    this.buildStarWarsLampPylons(lampSpots, base);
  }

  private buildMoistureVaporators(spots: [number, number][], base: number) {
    const baseG = new THREE.CylinderGeometry(0.46, 0.64, 0.9, 6);
    const poleG = new THREE.CylinderGeometry(0.11, 0.24, 5.4, 8);
    const drumG = new THREE.CylinderGeometry(0.36, 0.36, 1.05, 8);
    const vaneG = new THREE.BoxGeometry(0.08, 2.35, 0.56);
    const podG = new THREE.BoxGeometry(0.32, 0.42, 0.28);
    const tipG = new THREE.SphereGeometry(0.11, 6, 6);

    for (let i = 0; i < spots.length; i++) {
      const [vx, vz] = spots[i];
      const grp = new THREE.Group();
      grp.position.set(vx, base, vz);
      grp.rotation.y = i * 0.85;

      const plinth = new THREE.Mesh(baseG, MAT.swSlateDark);
      plinth.position.y = 0.45;
      plinth.castShadow = true;
      const pole = new THREE.Mesh(poleG, MAT.metal);
      pole.position.y = 3.4;
      pole.castShadow = true;
      const drum = new THREE.Mesh(drumG, MAT.swPlasterWarm);
      drum.position.y = 2.65;
      drum.castShadow = true;
      grp.add(plinth, pole, drum);

      // Tri-vane moisture condenser fins
      for (let v = 0; v < 3; v++) {
        const va = (v / 3) * Math.PI * 2;
        const vane = new THREE.Mesh(vaneG, MAT.swSlate);
        vane.position.set(Math.cos(va) * 0.34, 4.75, Math.sin(va) * 0.34);
        vane.rotation.y = -va + Math.PI / 2;
        vane.castShadow = true;
        grp.add(vane);
      }
      // Twin sensor pods + blinking LED
      for (const sd of [-1, 1]) {
        const pod = new THREE.Mesh(podG, MAT.swSlateDark);
        pod.position.set(sd * 0.36, 1.55, 0);
        grp.add(pod);
      }
      const led = new THREE.Mesh(tipG, i % 2 === 0 ? (this.blinkCyanMat ?? MAT.swGlowCyan) : (this.blinkAmberMat ?? MAT.swGlowAmber));
      led.position.y = 6.22;
      grp.add(led);

      this.scene.add(grp);
      this.phys.addOBB(vx, vz, 0.55, 0.55, 0, base, base + 6.2);
    }
  }

  private buildStarWarsLampPylons(spots: { x: number; z: number; yaw: number; cyan: boolean }[], base: number) {
    const plinthG = new THREE.CylinderGeometry(0.28, 0.4, 0.72, 6);
    const shaftG = new THREE.CylinderGeometry(0.11, 0.18, 5.2, 6);
    const armG = new THREE.BoxGeometry(0.16, 0.16, 1.35);
    const headCapG = new THREE.ConeGeometry(0.38, 0.24, 6);
    const headLensG = new THREE.CylinderGeometry(0.24, 0.17, 0.44, 6);
    const haloG = new THREE.SphereGeometry(0.95, 8, 6);

    const cyanHaloMat = new THREE.MeshBasicMaterial({ color: 0x54f0ff, transparent: true, opacity: 0.15, depthWrite: false });
    const amberHaloMat = new THREE.MeshBasicMaterial({ color: 0xffba54, transparent: true, opacity: 0.16, depthWrite: false });

    for (const s of spots) {
      const grp = new THREE.Group();
      grp.position.set(s.x, base, s.z);
      grp.rotation.y = s.yaw;

      const plinth = new THREE.Mesh(plinthG, MAT.swSlateDark);
      plinth.position.y = 0.36;
      const shaft = new THREE.Mesh(shaftG, MAT.swSlate);
      shaft.position.set(0, 3.2, -0.18);
      shaft.rotation.x = 0.08;
      shaft.castShadow = true;

      const arm = new THREE.Mesh(armG, MAT.swSlateDark);
      arm.position.set(0, 5.95, 0.52);
      arm.rotation.x = -0.22;

      const cap = new THREE.Mesh(headCapG, MAT.swSlateDark);
      cap.position.set(0, 6.26, 1.05);
      const lens = new THREE.Mesh(headLensG, s.cyan ? MAT.swGlowCyan : MAT.swGlowAmber);
      lens.position.set(0, 5.95, 1.05);
      const halo = new THREE.Mesh(haloG, s.cyan ? cyanHaloMat : amberHaloMat);
      halo.position.set(0, 5.95, 1.05);

      grp.add(plinth, shaft, arm, cap, lens, halo);
      this.scene.add(grp);
      this.phys.addOBB(s.x, s.z, 0.26, 0.26, 0, base, base + 6.0);
    }
  }

  // ---------------------------------------------------------------- Star Wars Garrison Staging Bay & Stationary Walkers
  private wedge(len: number, h: number, width: number) {
    // ramp rising along +X from (0,0) to (len,h)
    const v = [
      0, 0, -width / 2, len, h, -width / 2, len, h, width / 2,
      0, 0, -width / 2, len, h, width / 2, 0, 0, width / 2,
      len, 0, -width / 2, len, h, -width / 2, len, h, width / 2,
      len, 0, -width / 2, len, h, width / 2, len, 0, width / 2,
      0, 0, -width / 2, len, 0, -width / 2, len, h, -width / 2,
      0, 0, width / 2, len, h, width / 2, len, 0, width / 2,
    ];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.computeVertexNormals();
    return g;
  }

  private buildGarrisonBase() {
    const y = this.terrain.zoneHeight['town'];
    const cx = 132, cz = 314;

    // Weathered ferrocrete Garrison Walker Staging Apron (Scarif / Endor Imperial Bunker aesthetic)
    const apronTex = tileTex(getConcreteGridTexture(), 26, 22);
    const apronMat = new THREE.MeshStandardMaterial({
      color: 0x868c92,
      map: apronTex,
      bumpMap: apronTex,
      bumpScale: 0.02,
      roughness: 0.86,
      metalness: 0.14,
    });
    const apron = new THREE.Mesh(new THREE.BoxGeometry(122, 0.06, 98), apronMat);
    apron.position.set(cx, y + 0.01, cz);
    apron.receiveShadow = true;
    this.scene.add(apron);

    // Armored perimeter blast walls with open western promenade & southern patrol gate
    for (const [wx, wz, ww, wd] of [
      [cx, cz - 48.5, 118, 1.8],
      [cx + 59.5, cz, 1.8, 94],
      [cx + 28, cz + 48.5, 62, 1.8],
    ] as const) {
      this.box(ww, 2.35, wd, MAT.swSlateDark, wx, y, wz, 0);
      this.box(ww + 0.25, 0.28, wd + 0.25, MAT.swSlate, wx, y + 2.35, wz, 0, { collide: false, walk: false });
    }

    // Yellow & Cyan Imperial/Rebel Walker Staging Berth Rings under the parked AT-AT and AT-ST
    const atatRing = new THREE.Mesh(new THREE.RingGeometry(15.2, 16.3, 40).rotateX(-Math.PI / 2), MAT.stripe);
    atatRing.position.set(WALKER_SPAWNS.atat.x, y + 0.055, WALKER_SPAWNS.atat.z);
    const atatInner = new THREE.Mesh(new THREE.RingGeometry(10.8, 11.2, 36).rotateX(-Math.PI / 2), MAT.swGlowAmber);
    atatInner.position.set(WALKER_SPAWNS.atat.x, y + 0.058, WALKER_SPAWNS.atat.z);
    const atstRing = new THREE.Mesh(new THREE.RingGeometry(6.4, 7.1, 32).rotateX(-Math.PI / 2), MAT.stripe);
    atstRing.position.set(WALKER_SPAWNS.atst.x, y + 0.055, WALKER_SPAWNS.atst.z);
    const atstInner = new THREE.Mesh(new THREE.RingGeometry(4.2, 4.5, 28).rotateX(-Math.PI / 2), MAT.swGlowCyan);
    atstInner.position.set(WALKER_SPAWNS.atst.x, y + 0.058, WALKER_SPAWNS.atst.z);
    this.scene.add(atatRing, atatInner, atstRing, atstInner);

    // 19 m Tall AT-AT Maintenance & Boarding Service Gantry beside the parked AT-AT
    const gx = WALKER_SPAWNS.atat.x + 15.5, gz = WALKER_SPAWNS.atat.z - 5.5;
    for (const sx of [-3.6, 3.6]) {
      for (const sz of [-5.2, 5.2]) {
        this.box(0.85, 19.2, 0.85, MAT.swSlateDark, gx + sx, y, gz + sz, 0);
      }
    }
    // Upper catwalk deck + cantilevered boarding arm extending toward the AT-AT crew hatch
    this.box(8.6, 0.45, 12.2, MAT.swSlate, gx, y + 14.6, gz, 0);
    this.box(7.2, 0.38, 3.2, MAT.metal, gx - 6.2, y + 14.65, gz + 1.2, 0);
    this.box(8.8, 0.42, 12.4, MAT.swSlateDark, gx, y + 19.0, gz, 0, { collide: false });
    this.box(0.18, 0.22, 11.4, MAT.swGlowAmber, gx - 4.35, y + 14.8, gz, 0, { collide: false, walk: false, shadow: false });

    // Sloped-Armor Scarif / Endor Garrison Command Bunker (East side of Staging Apron, walkable roof deck!)
    const bx = 164, bz = 308;
    this.box(26, 7.2, 22, MAT.swSlateDark, bx, y, bz, 0);
    // Battered sloped armor glacis plates on 4 sides
    this.box(28.4, 2.6, 24.4, MAT.swSlate, bx, y, bz, 0);
    this.box(24.2, 0.55, 20.2, MAT.hangar, bx, y + 7.2, bz, 0, { collide: false });
    // Recessed armored command blast door + glowing cyan/crimson tactical slit visor
    this.box(0.6, 4.2, 5.6, MAT.obsidian, bx - 13.1, y, bz, 0, { collide: false, walk: false });
    this.box(0.75, 0.24, 14.5, MAT.swGlowCyan, bx - 13.05, y + 5.65, bz, 0, { collide: false, walk: false, shadow: false });
    // Walkable sloped access ramp leading up to the Garrison Bunker roof deck & Kyber shard!
    const rampM = new THREE.Mesh(this.wedge(12.5, 7.2, 4.6), MAT.swSlate);
    rampM.position.set(bx - 6.2, y, bz + 14.2);
    rampM.castShadow = rampM.receiveShadow = true;
    this.scene.add(rampM);
    rampM.updateMatrixWorld(true);
    this.phys.walkables.push(rampM);
    // Bunker rooftop holo-comms radar mast
    const commDish = new THREE.Group();
    commDish.position.set(bx + 5.5, y + 7.8, bz - 4.5);
    const dishPost = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.48, 3.2, 8), MAT.swSlateDark);
    dishPost.position.y = 1.6;
    const dishHead = new THREE.Group();
    dishHead.position.y = 3.3;
    const bowl = new THREE.Mesh(new THREE.SphereGeometry(2.1, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.45), MAT.metal);
    bowl.rotation.x = Math.PI * 0.66;
    dishHead.add(bowl);
    commDish.add(dishPost, dishHead);
    this.scene.add(commDish);
    this.radarDishes.push({ obj: dishHead, speed: 0.38, phase: 1.4 });

    // 2 XX-9 Coastal Defense Turbolaser Towers guarding the Garrison Sea Approach
    for (const [tx, tz, tyaw] of [[176, 350, -0.55], [96, 356, 0.35]] as const) {
      this.box(5.6, 7.8, 5.6, MAT.swSlateDark, tx, y, tz, 0);
      this.box(6.4, 1.4, 6.4, MAT.swSlate, tx, y, tz, 0);
      this.box(4.4, 2.6, 4.8, MAT.hangar, tx, y + 7.8, tz, tyaw);
      const cos = Math.cos(tyaw), sin = Math.sin(tyaw);
      for (const s of [-0.95, 0.95]) {
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 5.2, 8).rotateX(Math.PI / 2), MAT.metal);
        barrel.position.set(tx + s * cos + 3.4 * sin, y + 9.2, tz - s * sin + 3.4 * cos);
        barrel.rotation.y = tyaw;
        barrel.castShadow = true;
        this.scene.add(barrel);
      }
    }

    // Armored Rhydonium Fuel Pods & Cargo Stacks along North Garrison Wall
    for (let i = 0; i < 3; i++) {
      const fx = 104 + i * 11.5, fz = 274;
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.1, 6.4, 18), MAT.white);
      cyl.position.set(fx, y + 3.2, fz);
      cyl.castShadow = true;
      const cap = new THREE.Mesh(new THREE.SphereGeometry(3.1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), MAT.swSlate);
      cap.position.set(fx, y + 6.4, fz);
      cap.scale.y = 0.45;
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(3.22, 3.22, 0.44, 18), MAT.stripe);
      stripe.position.set(fx, y + 4.5, fz);
      this.scene.add(cyl, cap, stripe);
      this.phys.addOBB(fx, fz, 3.0, 3.0, 0, y, y + 7.2);
    }
  }

  /**
   * Spawns a stationary full-scale Imperial AT-AT and AT-ST parked on overwatch at the Garrison Staging Bay.
   * Called right after `batchStaticArchitecture` so FotG multi-material PBR meshes stay intact.
   */
  private buildStationaryWalkers() {
    const y = this.terrain.zoneHeight['town'];

    // 1. Stationary 22.5 m Canon Full-Scale AT-AT Heavy Armored Transport
    const atatMdl = cloneFotgModel('atat');
    if (atatMdl) {
      // Correct the steep +56 deg skyward rest head pose of atat.glb at its accordion neck bellows
      const totalPitch = 1.10;
      const pivotY = -0.8;
      const pivotZ = 15.6;
      let posed = false;
      atatMdl.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const m = obj as THREE.Mesh;
        m.castShadow = true;
        m.receiveShadow = true;
        if (posed) return;
        m.geometry = m.geometry.clone();
        const posAttr = m.geometry.getAttribute('position') as THREE.BufferAttribute;
        if (!posAttr) return;
        posed = true;
        for (let vi = 0; vi < posAttr.count; vi++) {
          const vx = posAttr.getX(vi);
          const vy = posAttr.getY(vi);
          const vz = posAttr.getZ(vi);
          if (vz > 14.9 && vy > -5.5) {
            const w = smoothstep(14.9, 17.0, vz);
            if (w > 1e-4) {
              const ry = vy - pivotY;
              const rz = vz - pivotZ;
              const p = totalPitch * w;
              const cp = Math.cos(p);
              const sp = Math.sin(p);
              posAttr.setXYZ(vi, vx, ry * cp - rz * sp + pivotY, ry * sp + rz * cp + pivotZ);
            }
          }
        }
        posAttr.needsUpdate = true;
        m.geometry.computeVertexNormals();
      });

      atatMdl.scale.setScalar(1);
      atatMdl.updateMatrixWorld(true);
      const rawBox = new THREE.Box3().setFromObject(atatMdl);
      const rawH = Math.max(1, rawBox.max.y - rawBox.min.y);
      const canonScale = 22.5 / rawH; // 22.5 m canon AT-AT height
      atatMdl.scale.setScalar(canonScale);
      atatMdl.updateMatrixWorld(true);
      const scaledBox = new THREE.Box3().setFromObject(atatMdl);

      const atatGrp = new THREE.Group();
      atatGrp.name = 'meridian-stationary-atat';
      atatMdl.position.y = -scaledBox.min.y + 0.04;
      atatGrp.add(atatMdl);
      atatGrp.position.set(WALKER_SPAWNS.atat.x, y, WALKER_SPAWNS.atat.z);
      atatGrp.rotation.y = WALKER_SPAWNS.atat.yaw;
      this.scene.add(atatGrp);

      // Register realistic 4-footpad leg OBBs (so Jedi/speeders can walk right underneath its belly!) + elevated hull OBB
      const ay = WALKER_SPAWNS.atat.yaw;
      const cos = Math.cos(ay), sin = Math.sin(ay);
      for (const lx of [-3.3, 3.3]) {
        for (const lz of [-5.8, 5.8]) {
          const wx = WALKER_SPAWNS.atat.x + lx * cos + lz * sin;
          const wz = WALKER_SPAWNS.atat.z - lx * sin + lz * cos;
          this.phys.addOBB(wx, wz, 1.9, 1.9, ay, y, y + 13.5);
        }
      }
      this.phys.addOBB(WALKER_SPAWNS.atat.x, WALKER_SPAWNS.atat.z, 4.6, 11.2, ay, y + 12.2, y + 22.8);
    }

    // 2. Stationary 8.8 m Canon Full-Scale AT-ST Scout Walker (legs planted, subtle sentinel head scan)
    const atstMdl = cloneFotgModel('atst');
    if (atstMdl) {
      atstMdl.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      atstMdl.scale.setScalar(1.05); // ~8.8-9.0 m canon AT-ST height
      atstMdl.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(atstMdl);
      const atstGrp = new THREE.Group();
      atstGrp.name = 'meridian-stationary-atst';
      atstMdl.position.y = -box.min.y + 0.03;
      atstGrp.add(atstMdl);
      atstGrp.position.set(WALKER_SPAWNS.atst.x, y, WALKER_SPAWNS.atst.z);
      atstGrp.rotation.y = WALKER_SPAWNS.atst.yaw;
      this.scene.add(atstGrp);

      const headNode = atstMdl.getObjectByName('Head');
      if (headNode) {
        this.parkedAtstRoot = headNode;
        this.parkedAtstBaseYaw = headNode.rotation.y;
      } else {
        this.parkedAtstRoot = null;
      }

      // Solid leg & cockpit OBB collider
      this.phys.addOBB(WALKER_SPAWNS.atst.x, WALKER_SPAWNS.atst.z, 2.3, 2.5, WALKER_SPAWNS.atst.yaw, y, y + 9.0);
    }
  }

  // ---------------------------------------------------------------- skyport (Star Wars Spaceport Docking Bay)
  private buildSkyport() {
    const y = this.terrain.zoneHeight['skyport'];
    const cx = -480, cz = 300;
    this.approachChevrons = [];

    const padGeo = new THREE.CylinderGeometry(18, 18.6, 0.3, 48);
    const pad = new THREE.Mesh(padGeo, MAT.pad);
    pad.position.set(cx, y + 0.15, cz);
    pad.receiveShadow = true;
    this.scene.add(pad); pad.updateMatrixWorld(); this.phys.walkables.push(pad);

    const allPads: [number, number][] = [[cx, cz], [-410, 360], [-560, 360]];
    for (let i = 1; i < allPads.length; i++) {
      const [px, pz] = allPads[i];
      const p2 = pad.clone();
      p2.position.set(px, y + 0.15, pz);
      this.scene.add(p2); p2.updateMatrixWorld(); this.phys.walkables.push(p2);
    }

    // Crisp glowing cyan & amber docking pad perimeter markings on all 3 pads
    const outerAmberRingG = new THREE.RingGeometry(16.8, 17.45, 48).rotateX(-Math.PI / 2);
    const midStripeRingG = new THREE.RingGeometry(12.0, 12.95, 48).rotateX(-Math.PI / 2);
    const innerCyanRingG = new THREE.RingGeometry(7.6, 7.95, 36).rotateX(-Math.PI / 2);
    const tickG = new THREE.BoxGeometry(0.42, 0.04, 2.3);
    for (const [px, pz] of allPads) {
      const rOuter = new THREE.Mesh(outerAmberRingG, MAT.swGlowAmber);
      rOuter.position.set(px, y + 0.315, pz);
      const rMid = new THREE.Mesh(midStripeRingG, MAT.stripe);
      rMid.position.set(px, y + 0.318, pz);
      const rInner = new THREE.Mesh(innerCyanRingG, MAT.swGlowCyan);
      rInner.position.set(px, y + 0.32, pz);
      this.scene.add(rOuter, rMid, rInner);
      for (let t = 0; t < 8; t++) {
        const a = (t / 8) * Math.PI * 2;
        const tick = new THREE.Mesh(tickG, t % 2 === 0 ? MAT.swGlowCyan : MAT.swGlowAmber);
        tick.position.set(px + Math.cos(a) * 14.8, y + 0.325, pz + Math.sin(a) * 14.8);
        tick.rotation.y = -a + Math.PI / 2;
        this.scene.add(tick);
      }
    }

    // Pulsing emissive cyan guide lights around the main landing pad ring
    const guideHousingG = new THREE.CylinderGeometry(0.32, 0.44, 0.08, 10);
    const guideLensG = new THREE.CylinderGeometry(0.22, 0.26, 0.05, 10);
    const guideHaloG = new THREE.SphereGeometry(0.75, 10, 8);
    const cyanMatA = new THREE.MeshStandardMaterial({ color: 0x7df9ff, emissive: 0x00d8ff, emissiveIntensity: 2.6, roughness: 0.15 });
    const cyanMatB = new THREE.MeshStandardMaterial({ color: 0x7df9ff, emissive: 0x00d8ff, emissiveIntensity: 1.8, roughness: 0.15 });
    const cyanHaloA = new THREE.MeshBasicMaterial({ color: 0x3ef0ff, transparent: true, opacity: 0.22, depthWrite: false });
    const cyanHaloB = new THREE.MeshBasicMaterial({ color: 0x3ef0ff, transparent: true, opacity: 0.14, depthWrite: false });
    let driverHooked = false;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const gx = cx + Math.cos(a) * 16.4, gz = cz + Math.sin(a) * 16.4;
      const even = i % 2 === 0;
      const hs = new THREE.Mesh(guideHousingG, MAT.dark);
      hs.position.set(gx, y + 0.34, gz);
      const ln = new THREE.Mesh(guideLensG, even ? cyanMatA : cyanMatB);
      ln.position.set(gx, y + 0.385, gz);
      const hl = new THREE.Mesh(guideHaloG, even ? cyanHaloA : cyanHaloB);
      hl.position.set(gx, y + 0.42, gz);
      if (!driverHooked) {
        driverHooked = true;
        ln.onBeforeRender = () => {
          const t = performance.now() * 0.0036;
          const pA = 0.5 + 0.5 * Math.sin(t);
          const pB = 0.5 + 0.5 * Math.sin(t + Math.PI);
          cyanMatA.emissiveIntensity = 1.5 + pA * 2.0;
          cyanHaloA.opacity = 0.11 + pA * 0.17;
          cyanMatB.emissiveIntensity = 1.5 + pB * 2.0;
          cyanHaloB.opacity = 0.11 + pB * 0.17;
        };
      }
      this.scene.add(hs, ln, hl);
    }

    // Floating holographic cyan approach guide chevrons along the SE docking corridor
    const chevArmG = new THREE.BoxGeometry(3.4, 0.16, 0.48);
    for (let c = 0; c < 4; c++) {
      const dist = 24 + c * 9.5;
      const chMat = new THREE.MeshBasicMaterial({
        color: 0x54f4ff,
        transparent: true,
        opacity: 0.52,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const chGrp = new THREE.Group();
      chGrp.position.set(cx + dist * 0.55, y + 0.65 + c * 0.55, cz + dist * 0.83);
      chGrp.rotation.y = Math.atan2(-0.55, -0.83);
      for (const sd of [-1, 1]) {
        const arm = new THREE.Mesh(chevArmG, chMat);
        arm.position.set(sd * 1.15, 0, 0);
        arm.rotation.y = sd * 0.58;
        chGrp.add(arm);
      }
      this.scene.add(chGrp);
      this.approachChevrons.push({ mat: chMat, phase: c * 1.1 });
    }

    // Angled metallic Star Wars blast deflectors behind each docking bay
    const deflectSpecs: [number, number, number][] = [
      [-494, 283, Math.PI * 0.25],   // NW rim of main pad (clear of ARC-170 & Y-Wing/Bomber)
      [-394, 376, -Math.PI * 0.75],  // SE rim of east A-Wing pad
      [-576, 376, Math.PI * 0.75],   // SW rim of west TIE Interceptor pad
    ];
    const plateG = new THREE.BoxGeometry(11.5, 4.6, 0.55);
    const ribG = new THREE.BoxGeometry(0.45, 4.9, 0.85);
    const strutG = new THREE.BoxGeometry(0.38, 3.8, 0.38);
    const lampG = new THREE.SphereGeometry(0.24, 8, 6);
    for (const [dx, dz, dyaw] of deflectSpecs) {
      const grp = new THREE.Group();
      grp.position.set(dx, y, dz);
      grp.rotation.y = dyaw;
      const baseBeam = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.6, 2.2), MAT.swSlateDark);
      baseBeam.position.set(0, 0.3, -0.4);
      baseBeam.castShadow = baseBeam.receiveShadow = true;
      const shield = new THREE.Mesh(plateG, MAT.swSlate);
      shield.position.set(0, 2.2, 0.35);
      shield.rotation.x = -0.58;
      shield.castShadow = shield.receiveShadow = true;
      grp.add(baseBeam, shield);
      for (let r = -2; r <= 2; r++) {
        const rib = new THREE.Mesh(ribG, MAT.dark);
        rib.position.set(r * 2.4, 2.25, 0.32);
        rib.rotation.x = -0.58;
        grp.add(rib);
        if (Math.abs(r) <= 1) {
          const strut = new THREE.Mesh(strutG, MAT.metal);
          strut.position.set(r * 3.4, 1.55, -0.95);
          strut.rotation.x = 0.42;
          grp.add(strut);
        }
      }
      // amber warning beacons at top corners of blast deflector
      for (const sx of [-5.2, 5.2]) {
        const lamp = new THREE.Mesh(lampG, this.blinkAmberMat ?? MAT.swGlowAmber);
        lamp.position.set(sx, 4.25, -0.75);
        grp.add(lamp);
      }
      this.scene.add(grp);
      this.phys.addOBB(dx, dz, 5.8, 1.4, dyaw, y, y + 4.3);
    }

    // Glowing landing beacon spires framing the docking apron
    const spireSpots: [number, number][] = [
      [-456, 290], [-456, 326], [-505, 344], [-428, 332], [-538, 332],
    ];
    const spireBaseG = new THREE.CylinderGeometry(0.45, 0.72, 1.1, 6);
    const spireShaftG = new THREE.CylinderGeometry(0.14, 0.36, 7.2, 6);
    const spireOrbG = new THREE.SphereGeometry(0.32, 8, 6);
    const spireHaloG = new THREE.SphereGeometry(0.95, 8, 6);
    const spireHaloMat = new THREE.MeshBasicMaterial({ color: 0x3ef0ff, transparent: true, opacity: 0.2, depthWrite: false });
    for (let i = 0; i < spireSpots.length; i++) {
      const [sx, sz] = spireSpots[i];
      const baseM = new THREE.Mesh(spireBaseG, MAT.swSlateDark);
      baseM.position.set(sx, y + 0.55, sz);
      const shaftM = new THREE.Mesh(spireShaftG, MAT.swSlate);
      shaftM.position.set(sx, y + 4.6, sz);
      shaftM.castShadow = true;
      const orbM = new THREE.Mesh(spireOrbG, i % 2 === 0 ? (this.blinkCyanMat ?? MAT.swGlowCyan) : (this.blinkAmberMat ?? MAT.swGlowAmber));
      orbM.position.set(sx, y + 8.45, sz);
      const haloM = new THREE.Mesh(spireHaloG, spireHaloMat);
      haloM.position.copy(orbM.position);
      this.scene.add(baseM, shaftM, orbM, haloM);
      this.phys.addOBB(sx, sz, 0.6, 0.6, 0, y, y + 8.4);
    }

    // ---- Authentic Open-Galaxy 3D Rebel Outpost Hangar Bay & Deck Equipment at (-555, y, 220) ----
    const hYaw = 0.3;
    const hCos = Math.cos(hYaw), hSin = Math.sin(hYaw);
    // Perimeter wall & roof OBB colliders so players & speeders can enter the hollow Open-Galaxy Rebel Hangar!
    const addHangarLocalOBB = (lx: number, lz: number, hx: number, hz: number, y0: number, y1: number) => {
      const wx = -555 + lx * hCos + lz * hSin;
      const wz = 220 - lx * hSin + lz * hCos;
      this.phys.addOBB(wx, wz, hx, hz, hYaw, y0, y1);
    };
    addHangarLocalOBB(-24.8, 0, 1.8, 20.5, y, y + 14.5); // left wall
    addHangarLocalOBB(24.8, 0, 1.8, 20.5, y, y + 14.5);  // right wall
    addHangarLocalOBB(0, -19.8, 25.5, 1.8, y, y + 14.5); // rear bulkhead

    const ogGroup = new THREE.Group();
    ogGroup.name = 'SkyportOpenGalaxyAssets';
    this.skyportOpenGalaxyGroup = ogGroup;
    this.scene.add(ogGroup);

    // Mount permanently at scene root (never inside toggleable ogGroup) so NUM_POINT_LIGHTS stays constant
    const hangarInteriorLight = new THREE.PointLight(0xd8eeff, 2.25, 72, 0);
    hangarInteriorLight.position.set(-555, y + 9.5, 223);
    this.hangarInteriorLight = hangarInteriorLight;
    this.scene.add(hangarInteriorLight);

    // Rebel Hangar GLB has open portal along -Z; rotate by Math.PI + hYaw so open portal faces +Z (+hYaw) onto the flight deck!
    const mountOutpostHall = (hall: THREE.Group) => {
      hall.position.set(-555, y + 0.04, 220);
      hall.rotation.y = Math.PI + hYaw;
      hall.scale.set(0.22, 0.56, 0.28);
      ogGroup.add(hall);
    };
    const syncOutpostHall = cloneFotgHangarAssetSync('rebel_hangar');
    if (syncOutpostHall) {
      mountOutpostHall(syncOutpostHall);
    } else {
      void loadFotgHangarAsset('rebel_hangar').then((hall) => {
        if (hall) mountOutpostHall(hall);
      });
    }

    // Dress the 3 Adelphi Flight Deck pads & hangar mouth with Open-Galaxy ladders, gantries, containers, lights & droids!
    const skyportPropKeys: FotgHangarAssetKey[] = [
      'yellow_ladder',
      'gantry_platform',
      'container_green',
      'container_red',
      'hangar_light',
      'droid_r2',
      'droid_r5',
      'droid_gonk',
      'droid_wed',
    ];
    const mountSkyportProps = ([lad, gantry, cGreen, cRed, hLight, r2, r5, gonk, wed]: (THREE.Group | null)[]) => {
      const place = (tpl: THREE.Group | null, px: number, pz: number, rotY: number) => {
        if (!tpl) return;
        const inst = tpl.clone(true);
        inst.position.set(px, y + 0.02, pz);
        inst.rotation.y = rotY;
        const dome = inst.getObjectByName('AstromechDome');
        if (dome) {
          dome.userData.astroYaw = 0;
          dome.userData.astroTarget = (Math.random() - 0.5) * 1.4;
          dome.userData.astroTimer = 1.2 + Math.random() * 2.5;
          this.astromechDomes.push(dome);
        }
        ogGroup.add(inst);
      };
      // Main ARC-170 / X-Wing pad (-480, 300)
      place(lad, -472.5, 294.0, -0.5);
      place(r2, -491.0, 309.5, 0.85);
      place(gonk, -494.2, 292.0, 1.4);
      place(cRed, -495.5, 289.2, 0.35);
      place(cGreen, -498.2, 291.4, -0.2);
      place(hLight, -464.5, 311.5, -0.7);
      // East A-Wing pad (-410, 360)
      place(lad, -404.2, 355.5, -0.6);
      place(r5, -417.5, 366.5, -1.2);
      place(wed, -420.5, 368.0, 1.1);
      place(cGreen, -397.8, 371.5, 0.4);
      // West pad (-560, 360) & Rebel Outpost Hangar apron (-547, 240)
      place(lad, -553.5, 354.5, 0.55);
      place(lad, -547.5, 232.5, 0.35);
      place(r2, -542.5, 241.0, -0.4);
      place(r5, -556.0, 243.5, 0.9);
      place(gonk, -560.5, 239.5, 0.7);
      place(wed, -550.5, 246.0, -0.9);
      place(gantry, -555.0 - 6.0 * hSin, 220.0 - 6.0 * hCos, Math.PI + hYaw);
      place(cRed, -538.5, 238.5, hYaw);
      place(cGreen, -564.0, 237.5, hYaw + 0.45);
      place(hLight, -536.0, 246.5, hYaw - 0.5);
    };
    const syncSkyportProps = skyportPropKeys.map((k) => cloneFotgHangarAssetSync(k));
    if (syncSkyportProps.every((g) => g !== null)) {
      mountSkyportProps(syncSkyportProps);
    } else {
      void Promise.all(skyportPropKeys.map((k) => loadFotgHangarAsset(k))).then(mountSkyportProps);
    }

    const baySign = new THREE.Mesh(
      new THREE.BoxGeometry(9.2, 2.6, 0.25),
      new THREE.MeshStandardMaterial({
        map: getAurebeshSignTexture('cyan'),
        emissive: 0x54f0ff,
        emissiveMap: getAurebeshSignTexture('cyan'),
        emissiveIntensity: 1.25,
        roughness: 0.28,
      }),
    );
    baySign.position.set(-555 + 21.6 * hSin, y + 14.3, 220 + 21.6 * hCos);
    baySign.rotation.y = hYaw;
    this.scene.add(baySign);

    // ---- Sculpted Imperial / Republic Spaceport Control Tower (Yavin IV / Scarif / Coruscant style!) ----
    const tx = -405, tz = 215;
    // Exact base tower shaft collider preserved
    this.box(5, 26, 5, MAT.swSlate, tx, y, tz, 0);
    // Brutalist sloped base bunker & tapered vertical tower fins
    const bunker = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 6.2, 5.2, 8), MAT.swSlateDark);
    bunker.position.set(tx, y + 2.6, tz);
    bunker.castShadow = bunker.receiveShadow = true;
    const shaftCore = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.9, 21.5, 8), MAT.hangar);
    shaftCore.position.set(tx, y + 15.5, tz);
    shaftCore.castShadow = shaftCore.receiveShadow = true;
    this.scene.add(bunker, shaftCore);
    for (let f = 0; f < 4; f++) {
      const fa = (f / 4) * Math.PI * 2 + Math.PI / 4;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.95, 22.5, 2.4), MAT.swSlateDark);
      fin.position.set(tx + Math.cos(fa) * 3.15, y + 14.2, tz + Math.sin(fa) * 3.15);
      fin.rotation.y = -fa + Math.PI / 2;
      fin.castShadow = true;
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.22, 18.5, 0.22), MAT.swGlowCyan);
      strip.position.set(tx + Math.cos(fa) * 4.35, y + 14.8, tz + Math.sin(fa) * 4.35);
      this.scene.add(fin, strip);
    }
    // Sloped overhanging angular Star Wars bridge head
    const bridgeLower = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 3.6, 3.6, 8), MAT.swSlateDark);
    bridgeLower.position.set(tx, y + 26.8, tz);
    bridgeLower.castShadow = true;
    const bridgeVisor = new THREE.Mesh(
      new THREE.CylinderGeometry(7.55, 7.1, 2.1, 8),
      new THREE.MeshStandardMaterial({
        color: 0x3b8ea8,
        emissive: 0x1ca8cc,
        emissiveIntensity: 0.95,
        roughness: 0.15,
        metalness: 0.65,
      }),
    );
    bridgeVisor.position.set(tx, y + 29.55, tz);
    // Overhanging cantilevered sloped bridge roof cap
    const bridgeRoof = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 8.6, 2.1, 8), MAT.swSlate);
    bridgeRoof.position.set(tx, y + 31.55, tz);
    bridgeRoof.castShadow = true;
    // Flanking lateral sensor wings protruding from the control bridge
    const sensorWing = new THREE.Mesh(new THREE.BoxGeometry(19.5, 1.4, 3.2), MAT.swSlateDark);
    sensorWing.position.set(tx, y + 28.4, tz);
    sensorWing.rotation.y = Math.PI / 4;
    sensorWing.castShadow = true;
    this.scene.add(bridgeLower, bridgeVisor, bridgeRoof, sensorWing);

    // Rooftop scanning comm dish + glowing landing beacon spire
    const towerDish = new THREE.Group();
    towerDish.position.set(tx + 3.2, y + 32.8, tz + 1.8);
    const tBowl = new THREE.Mesh(new THREE.SphereGeometry(1.75, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.45), MAT.metal);
    tBowl.rotation.x = Math.PI * 0.65;
    towerDish.add(tBowl);
    this.scene.add(towerDish);
    this.radarDishes.push({ obj: towerDish, speed: 0.35, phase: 0.8 });

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.34, 6.2, 8), MAT.metal);
    mast.position.set(tx, y + 35.5, tz);
    const beaconMat = new THREE.MeshStandardMaterial({ color: 0xc8ffff, emissive: 0x00e5ff, emissiveIntensity: 3.4, roughness: 0.1 });
    const beaconInnerMat = new THREE.MeshBasicMaterial({ color: 0x5ff4ff, transparent: true, opacity: 0.32, depthWrite: false });
    const beaconOuterMat = new THREE.MeshBasicMaterial({ color: 0x1fd8ff, transparent: true, opacity: 0.14, depthWrite: false });
    const beaconCore = new THREE.Mesh(new THREE.SphereGeometry(0.66, 14, 10), beaconMat);
    beaconCore.position.set(tx, y + 38.8, tz);
    const beaconInner = new THREE.Mesh(new THREE.SphereGeometry(1.55, 12, 8), beaconInnerMat);
    beaconInner.position.copy(beaconCore.position);
    const beaconOuter = new THREE.Mesh(new THREE.SphereGeometry(3.4, 12, 8), beaconOuterMat);
    beaconOuter.position.copy(beaconCore.position);
    beaconCore.onBeforeRender = () => {
      const s = 0.5 + 0.5 * Math.sin(performance.now() * 0.0045);
      beaconMat.emissiveIntensity = 2.2 + s * 2.4;
      beaconInnerMat.opacity = 0.2 + s * 0.2;
      beaconOuterMat.opacity = 0.08 + s * 0.11;
    };
    this.scene.add(mast, beaconCore, beaconInner, beaconOuter);

    // ---- Upgraded Rhydonium Fuel Silos + Overhead Fuel Hose Conduits ----
    const tankDomeG = new THREE.SphereGeometry(4, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);
    const tankBandG = new THREE.CylinderGeometry(4.16, 4.16, 0.52, 20);
    for (let i = 0; i < 4; i++) {
      const fx = -380 + i * 10;
      const t = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 8.6, 20), MAT.white);
      t.position.set(fx, y + 4.3, 380);
      t.castShadow = true;
      const dome = new THREE.Mesh(tankDomeG, MAT.swSlate);
      dome.position.set(fx, y + 8.6, 380);
      dome.scale.y = 0.45;
      const bandA = new THREE.Mesh(tankBandG, MAT.stripe);
      bandA.position.set(fx, y + 6.4, 380);
      const bandB = new THREE.Mesh(tankBandG, MAT.swSlateDark);
      bandB.position.set(fx, y + 2.4, 380);
      this.scene.add(t, dome, bandA, bandB);
      this.phys.addOBB(fx, 380, 3.6, 3.6, 0, y, y + 9);
    }
    // Overhead manifold fuel conduit bridging all 4 tanks & running west toward the east docking pad
    const fuelPipeMain = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 42, 10).rotateZ(Math.PI / 2), MAT.swSlate);
    fuelPipeMain.position.set(-372, y + 9.4, 380);
    const fuelPipeDrop = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 9.4, 10), MAT.swSlateDark);
    fuelPipeDrop.position.set(-393, y + 4.7, 380);
    const fuelGauge = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.4, 1.1), MAT.swGlowAmber);
    fuelGauge.position.set(-393, y + 2.6, 380);
    this.scene.add(fuelPipeMain, fuelPipeDrop, fuelGauge);

    // Armored Star Wars spaceport cargo crates (exact original RNG placement & OBBs!)
    const rnd = mulberry32(77);
    for (let i = 0; i < 14; i++) {
      const s = 1.5 + rnd() * 1.5;
      const bx = -520 + rnd() * 40, bz = 330 + rnd() * 30, byaw = rnd() * 3;
      this.box(s, s, s, i % 2 === 0 ? MAT.swSlateDark : MAT.swPlasterWarm, bx, y, bz, byaw);
      this.box(s * 1.05, s * 0.16, s * 1.05, i % 3 === 0 ? MAT.swGlowAmber : MAT.swGlowCyan, bx, y + s * 0.65, bz, byaw, { collide: false, walk: false, shadow: false });
    }
  }

  // ---------------------------------------------------------------- temple
  private makeFlutedColumnGeo(rTop: number, rBot: number, flutes = 12): THREE.BufferGeometry {
    const radialSegs = flutes * 2;
    const g = new THREE.CylinderGeometry(rTop, rBot, 1, radialSegs, 1, false);
    g.translate(0, 0.5, 0);
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i), pz = pos.getZ(i);
      const r = Math.hypot(px, pz);
      if (r > 1e-4) {
        const ang = Math.atan2(pz, px);
        const groove = 1 - 0.068 * Math.max(0, Math.cos(ang * flutes));
        pos.setX(i, px * groove);
        pos.setZ(i, pz * groove);
      }
    }
    g.computeVertexNormals();
    return g;
  }

  private makeKyberMonolithGeo(): THREE.BufferGeometry {
    const sides = 8;
    const rings: { y: number; r: number; twist: number }[] = [
      { y: -4.8, r: 0.0, twist: 0 },
      { y: -2.5, r: 1.38, twist: 0.08 },
      { y: 0.2, r: 1.78, twist: 0.16 },
      { y: 2.6, r: 1.46, twist: 0.24 },
      { y: 4.9, r: 0.0, twist: 0.3 },
    ];
    const verts: number[] = [];
    const ringPts: [number, number, number][][] = rings.map(({ y, r, twist }, ri) => {
      const pts: [number, number, number][] = [];
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2 + twist;
        const asym = r > 0 ? (s % 2 === 0 ? 1.06 : 0.92) * (ri === 2 && s % 4 === 0 ? 1.08 : 1) : 0;
        pts.push([Math.cos(a) * r * asym, y, Math.sin(a) * r * asym]);
      }
      return pts;
    });
    for (let ri = 0; ri < rings.length - 1; ri++) {
      const cur = ringPts[ri], nxt = ringPts[ri + 1];
      for (let s = 0; s < sides; s++) {
        const s1 = (s + 1) % sides;
        const a = cur[s], b = cur[s1], c = nxt[s], d = nxt[s1];
        if (rings[ri].r === 0) {
          verts.push(...a, ...d, ...c);
        } else if (rings[ri + 1].r === 0) {
          verts.push(...a, ...b, ...c);
        } else {
          verts.push(...a, ...b, ...d, ...a, ...d, ...c);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.computeVertexNormals();
    return g;
  }

  private buildTemple() {
    const { x, z } = TEMPLE;
    const y = this.terrain.zoneHeight['temple'];
    const arenaZ = z + 40; // Sunken Circular Dueling Amphitheater center (frames Duelists & south approach)

    const sandstoneTexBig = tileTex(getSandstoneMasonryTexture(), 6, 2);
    const templeSandMat = new THREE.MeshStandardMaterial({
      color: 0xd8c5a0,
      map: sandstoneTexBig,
      bumpMap: sandstoneTexBig,
      bumpScale: 0.05,
      roughness: 0.87,
    });
    const templeSandDarkMat = new THREE.MeshStandardMaterial({
      color: 0x9b8a6d,
      map: sandstoneTexBig,
      bumpMap: sandstoneTexBig,
      bumpScale: 0.04,
      roughness: 0.91,
    });
    const runeCyanMat = new THREE.MeshStandardMaterial({
      color: 0xa6f9ff,
      emissive: 0x38e8ff,
      emissiveIntensity: 2.9,
      roughness: 0.15,
    });
    const runeGoldMat = new THREE.MeshStandardMaterial({
      color: 0xffea9f,
      emissive: 0xffb830,
      emissiveIntensity: 2.4,
      roughness: 0.2,
    });

    // Instanced detail collectors to keep draw calls ultra-low on mobile & desktop
    type BlockSpec = { x: number; y: number; z: number; sx: number; sy: number; sz: number; rx?: number; ry?: number; rz?: number };
    const sandInst: BlockSpec[] = [];
    const obsInst: BlockSpec[] = [];
    const cyanInst: BlockSpec[] = [];
    const goldInst: BlockSpec[] = [];

    // ---- 0. Weathered sandstone sanctuary courtyard apron ----
    const courtTex = tileTex(getSandstoneMasonryTexture(), 14, 18);
    const courtMat = new THREE.MeshStandardMaterial({
      color: 0xbcae92,
      map: courtTex,
      bumpMap: courtTex,
      bumpScale: 0.03,
      roughness: 0.9,
    });
    const citadelApron = new THREE.Mesh(new THREE.CylinderGeometry(28, 28.5, 0.04, 36), courtMat);
    citadelApron.position.set(x, y, z);
    citadelApron.receiveShadow = true;
    const processionalWay = new THREE.Mesh(new THREE.BoxGeometry(22, 0.04, 34), courtMat);
    processionalWay.position.set(x, y, z + 22);
    processionalWay.receiveShadow = true;
    this.scene.add(citadelApron, processionalWay);

    // ---- 1. Monumental Stepped Sandstone & Obsidian Ziggurat Citadel (~32.2 m tall!) ----
    const zigguratTiers: { size: number; h: number; chamfer: number; insetOBB?: number }[] = [
      { size: 36.0, h: 3.5, chamfer: 10.4 },
      { size: 27.0, h: 3.5, chamfer: 7.8 },
      { size: 19.0, h: 3.5, chamfer: 5.4 },
      { size: 12.6, h: 3.0, chamfer: 3.6, insetOBB: 0.35 },
    ];
    let yb = y;
    for (let ti = 0; ti < zigguratTiers.length; ti++) {
      const { size, h, chamfer, insetOBB } = zigguratTiers[ti];
      if (insetOBB) {
        this.box(size, h, size, templeSandMat, x, yb, z, 0, { collide: false });
        this.phys.addOBB(x, z, size / 2 - insetOBB, size / 2 - insetOBB, 0, yb, yb + h);
      } else {
        this.box(size, h, size, templeSandMat, x, yb, z, 0);
      }
      // volcanic obsidian base plinth & overhanging cornice frieze
      obsInst.push({ x, y: yb + 0.22, z, sx: size + 0.7, sy: 0.44, sz: size + 0.7 });
      obsInst.push({ x, y: yb + h - 0.18, z, sx: size + 0.55, sy: 0.36, sz: size + 0.55 });
      // glowing cyan-gold Force conduit strips inset into obsidian frieze
      for (const face of [-1, 1]) {
        const span = size * 0.52;
        if (ti < 3) {
          cyanInst.push({ x: x + face * (size / 2 + 0.3), y: yb + h - 0.18, z, sx: 0.08, sy: 0.13, sz: span });
          goldInst.push({ x, y: yb + h - 0.18, z: z - (size / 2 + 0.3), sx: span, sy: 0.13, sz: 0.08 });
        }
      }
      // 45-degree chamfered corner bastions
      const cOff = size / 2 - chamfer * 0.28;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          this.box(chamfer, h + 0.22, chamfer, ti % 2 === 0 ? templeSandDarkMat : templeSandMat, x + sx * cOff, yb, z + sz * cOff, Math.PI / 4);
          obsInst.push({
            x: x + sx * cOff,
            y: yb + h + 0.28,
            z: z + sz * cOff,
            sx: chamfer + 0.25,
            sy: 0.22,
            sz: chamfer + 0.25,
            ry: Math.PI / 4,
          });
        }
      }
      yb += h;
    }
    const sanctuaryY = yb; // y + 13.5

    // Ancient Carved Sanctuary Alcoves on West, East, and North faces of Tier 1
    const alcoves: [number, number, number][] = [
      [x - 18.15, z, -Math.PI / 2],
      [x + 18.15, z, Math.PI / 2],
      [x, z - 18.15, Math.PI],
    ];
    for (const [ax, az, ayaw] of alcoves) {
      const cos = Math.cos(ayaw), sin = Math.sin(ayaw);
      // recessed dark obsidian alcove chamber plate
      obsInst.push({ x: ax, y: y + 1.65, z: az, sx: 4.6, sy: 2.9, sz: 0.45, ry: ayaw });
      // twin framing stone pilasters + stepped corbel archivolt lintel
      for (const side of [-2.55, 2.55]) {
        sandInst.push({
          x: ax + cos * side,
          y: y + 1.7,
          z: az - sin * side,
          sx: 0.75,
          sy: 3.3,
          sz: 0.85,
          ry: ayaw,
        });
      }
      sandInst.push({ x: ax, y: y + 3.25, z: az, sx: 6.1, sy: 0.55, sz: 1.05, ry: ayaw });
      // glowing cyan & gold Force Holocron Stele inside the alcove
      cyanInst.push({
        x: ax + sin * 0.26,
        y: y + 1.55,
        z: az + cos * 0.26,
        sx: 0.95,
        sy: 1.85,
        sz: 0.14,
        ry: ayaw,
      });
      goldInst.push({
        x: ax + sin * 0.3,
        y: y + 2.68,
        z: az + cos * 0.3,
        sx: 1.45,
        sy: 0.16,
        sz: 0.18,
        ry: ayaw,
      });
    }

    // Walkable Central Sanctuary Altar Dais at (x, z) (step risers <= 0.45 m for snag-free foot ascent)
    this.box(6.6, 0.44, 6.6, MAT.obsidian, x, sanctuaryY, z, 0, { collide: false });
    this.box(6.6, 0.44, 6.6, templeSandDarkMat, x, sanctuaryY, z, Math.PI / 4, { collide: false });
    this.box(3.9, 0.41, 3.9, MAT.obsidian, x, sanctuaryY + 0.44, z, 0, { collide: false });
    const altarTopY = sanctuaryY + 0.85; // y + 14.35
    const emitterRim = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.95, 0.14, 16), MAT.templeGold);
    emitterRim.position.set(x, altarTopY + 0.04, z);
    emitterRim.receiveShadow = true;
    const emitterCore = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.16, 16), runeCyanMat);
    emitterCore.position.set(x, altarTopY + 0.06, z);
    this.altarCorona = new THREE.Mesh(
      new THREE.RingGeometry(1.35, 2.75, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0x38e8ff,
        transparent: true,
        opacity: 0.48,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.altarCorona.position.set(x, altarTopY + 0.13, z);
    this.scene.add(emitterRim, emitterCore, this.altarCorona);

    // 4 Soaring Citadel Crown Spires (~32.2 m tall!) framing the Sanctuary Altar & Levitating Kyber Monolith
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const spX = x + sx * 5.2, spZ = z + sz * 5.2;
        // spire base pedestal (walk: false on upper shaft so summit shard raycast hits altarTopY cleanly)
        this.box(2.7, 5.2, 2.7, templeSandMat, spX, sanctuaryY, spZ, 0, { walk: false });
        this.box(2.1, 5.8, 2.1, MAT.obsidian, spX, sanctuaryY + 5.2, spZ, 0, { walk: false, collide: false });
        this.box(1.55, 5.2, 1.55, templeSandDarkMat, spX, sanctuaryY + 11.0, spZ, 0, { walk: false, collide: false });
        // inward-canted obsidian-gold crown talon reaching y + 32.2 m!
        const talon = new THREE.Mesh(new THREE.ConeGeometry(0.95, 3.3, 4), MAT.obsidian);
        talon.position.set(spX - sx * 0.25, sanctuaryY + 17.6, spZ - sz * 0.25);
        talon.rotation.set(sz * 0.12, Math.PI / 4, -sx * 0.12);
        talon.castShadow = true;
        this.scene.add(talon);
        // stepped gold collar bands & vertical glowing cyan-gold Force rune strips up all 4 faces
        for (const bh of [5.2, 11.0, 16.0]) {
          goldInst.push({ x: spX, y: sanctuaryY + bh, z: spZ, sx: 2.35 - bh * 0.04, sy: 0.24, sz: 2.35 - bh * 0.04 });
        }
        for (let rStep = 0; rStep < 5; rStep++) {
          const ry = sanctuaryY + 1.4 + rStep * 3.0;
          const halfW = rStep < 2 ? 1.38 : rStep < 4 ? 1.08 : 0.8;
          const target = rStep % 2 === 0 ? cyanInst : goldInst;
          target.push({ x: spX, y: ry, z: spZ + sz * halfW, sx: 0.2, sy: 1.7, sz: 0.08 });
          target.push({ x: spX + sx * halfW, y: ry, z: spZ, sx: 0.08, sy: 1.7, sz: 0.2 });
          target.push({ x: spX - sx * halfW, y: ry, z: spZ, sx: 0.08, sy: 1.7, sz: 0.2 });
        }
      }
    }

    // ---- 2. Ceremonial Grand Staircase & 6 Roaring Blue-Gold Energy Braziers ----
    const stairBotZ = z + 27.4;
    const stairTopZ = z + 5.8;
    const stairLen = stairBotZ - stairTopZ; // 21.6 m
    const stairH = sanctuaryY - y;          // 13.5 m (normal.y = 0.848 >> 0.55 for effortless walking!)
    const stairW = 7.0;
    const stepCount = 24;
    // solid stone under-carriage core
    const stairCore = new THREE.Mesh(this.wedge(stairLen, stairH, stairW - 0.3), templeSandDarkMat);
    stairCore.position.set(x, y, stairBotZ);
    stairCore.rotation.y = Math.PI / 2;
    stairCore.castShadow = stairCore.receiveShadow = true;
    this.scene.add(stairCore);
    // 24 crisp instanced sandstone & obsidian ceremonial treads
    const stepRun = stairLen / stepCount;
    const stepRise = stairH / stepCount;
    for (let s = 0; s < stepCount; s++) {
      const szPos = stairBotZ - (s + 0.5) * stepRun;
      const syTop = y + (s + 1) * stepRise;
      sandInst.push({ x, y: syTop - stepRise * 0.5, z: szPos, sx: stairW, sy: stepRise, sz: stepRun + 0.08 });
      obsInst.push({ x, y: syTop - 0.04, z: szPos + stepRun * 0.46, sx: stairW + 0.08, sy: 0.08, sz: 0.16 });
    }
    // invisible flush walkable slope across all step noses so players & duelists never snag
    const stairWalkMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
      side: THREE.DoubleSide,
    });
    const stairWalk = new THREE.Mesh(this.wedge(stairLen, stairH, stairW), stairWalkMat);
    stairWalk.position.set(x, y, stairBotZ);
    stairWalk.rotation.y = Math.PI / 2;
    this.scene.add(stairWalk);
    stairWalk.updateMatrixWorld(true);
    this.phys.walkables.push(stairWalk);
    // stepped stone & obsidian cheek balustrades flanking the grand staircase
    const balSlope = Math.atan2(stairH, stairLen);
    const balHyp = Math.hypot(stairLen, stairH);
    for (const side of [-1, 1]) {
      const bx = x + side * (stairW / 2 + 0.42);
      const bal = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.92, balHyp), templeSandDarkMat);
      bal.position.set(bx, y + stairH / 2 + 0.32, (stairBotZ + stairTopZ) / 2);
      bal.rotation.x = balSlope;
      bal.castShadow = bal.receiveShadow = true;
      const balCap = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.16, balHyp + 0.2), MAT.obsidian);
      balCap.position.set(bx, y + stairH / 2 + 0.78, (stairBotZ + stairTopZ) / 2);
      balCap.rotation.x = balSlope;
      balCap.castShadow = true;
      this.scene.add(bal, balCap);
    }

    // 6 Roaring Blue-Gold Energy Braziers along the Ceremonial Grand Staircase
    const bowlG = new THREE.CylinderGeometry(0.76, 0.44, 0.48, 8);
    const goldFlameG = new THREE.OctahedronGeometry(0.46, 0).scale(0.82, 1.55, 0.82);
    const cyanFlameG = new THREE.OctahedronGeometry(0.68, 0).scale(0.95, 1.85, 0.95);
    const innerHaloG = new THREE.SphereGeometry(1.15, 10, 8);
    const outerHaloG = new THREE.SphereGeometry(2.7, 10, 8);
    this.brazierGoldMat = new THREE.MeshStandardMaterial({
      color: 0xfff0aa,
      emissive: 0xffae24,
      emissiveIntensity: 3.1,
      roughness: 0.15,
    });
    this.brazierCyanMat = new THREE.MeshStandardMaterial({
      color: 0x7cf5ff,
      emissive: 0x24d8ff,
      emissiveIntensity: 2.8,
      roughness: 0.15,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    this.brazierHaloMat = new THREE.MeshBasicMaterial({
      color: 0x38e8ff,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const goldHaloMat = new THREE.MeshBasicMaterial({
      color: 0xffb833,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const brazierSpots: [number, number, number, boolean][] = [
      [x - 4.55, y, z + 27.1, true],
      [x + 4.55, y, z + 27.1, true],
      [x - 4.55, y + 6.75, z + 16.6, false],
      [x + 4.55, y + 6.75, z + 16.6, false],
      [x - 4.55, sanctuaryY, z + 6.2, false],
      [x + 4.55, sanctuaryY, z + 6.2, false],
    ];
    this.brazierFlames = [];
    brazierSpots.forEach(([bx, by, bz, groundCollide], idx) => {
      this.box(1.18, 1.35, 1.18, MAT.obsidian, bx, by, bz, 0, { collide: groundCollide, walk: false });
      goldInst.push({ x: bx, y: by + 1.38, z: bz, sx: 1.36, sy: 0.18, sz: 1.36 });
      const bowl = new THREE.Mesh(bowlG, MAT.dark);
      bowl.position.set(bx, by + 1.72, bz);
      bowl.castShadow = true;
      const goldCore = new THREE.Mesh(goldFlameG, this.brazierGoldMat!);
      goldCore.position.set(bx, by + 2.38, bz);
      const cyanOuter = new THREE.Mesh(cyanFlameG, this.brazierCyanMat!);
      cyanOuter.position.set(bx, by + 2.52, bz);
      const ih = new THREE.Mesh(innerHaloG, goldHaloMat);
      ih.position.set(bx, by + 2.4, bz);
      const oh = new THREE.Mesh(outerHaloG, this.brazierHaloMat!);
      oh.position.set(bx, by + 2.5, bz);
      this.scene.add(bowl, goldCore, cyanOuter, ih, oh);
      this.brazierFlames.push({ goldCore, cyanOuter, innerHalo: ih, phase: idx * 1.37 });
    });

    // ---- 3. Grand Dual Obelisk-Monolith Entrance Pylons (26 m tall!) & Arched Sky-Bridges ----
    const obeliskZ = z + 22.0;
    for (const side of [-1, 1]) {
      const ox = x + side * 18.5;
      // massive stepped obsidian & sandstone plinth
      this.box(5.0, 2.4, 5.0, MAT.obsidian, ox, y, obeliskZ, 0);
      this.box(4.2, 11.1, 4.2, templeSandMat, ox, y + 2.4, obeliskZ, 0);
      // walkable sky-bridge balcony collar at y + 13.5
      this.box(4.8, 0.65, 4.8, MAT.obsidian, ox, sanctuaryY - 0.65, obeliskZ, 0, { collide: false });
      // upper tapered obelisk monolith shaft (walk: false above balcony)
      const upperShaft = new THREE.Mesh(
        new THREE.CylinderGeometry(1.42, 2.35, 9.7, 4).rotateY(Math.PI / 4),
        templeSandMat,
      );
      upperShaft.position.set(ox, sanctuaryY + 4.85, obeliskZ);
      upperShaft.castShadow = upperShaft.receiveShadow = true;
      // golden-obsidian pyramidion apex reaching exactly 26.0 m above temple plateau!
      const pyramidion = new THREE.Mesh(
        new THREE.ConeGeometry(1.48, 2.8, 4).rotateY(Math.PI / 4),
        MAT.obsidian,
      );
      pyramidion.position.set(ox, y + 24.6, obeliskZ);
      pyramidion.castShadow = true;
      const apexTip = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), runeCyanMat);
      apexTip.position.set(ox, y + 26.2, obeliskZ);
      this.scene.add(upperShaft, pyramidion, apexTip);

      // carved obsidian channels & glowing cyan-gold Force rune strips up all 4 faces of each 26 m pylon
      for (let f = 0; f < 4; f++) {
        const fa = (f * Math.PI) / 2;
        const fx = Math.sin(fa), fz = Math.cos(fa);
        obsInst.push({
          x: ox + fx * 2.12,
          y: y + 7.9,
          z: obeliskZ + fz * 2.12,
          sx: f % 2 === 0 ? 0.62 : 0.1,
          sy: 9.8,
          sz: f % 2 === 0 ? 0.1 : 0.62,
        });
        for (let k = 0; k < 7; k++) {
          const ry = y + 3.6 + k * 2.75;
          const outR = ry < sanctuaryY ? 2.16 : 2.16 - ((ry - sanctuaryY) / 9.7) * 0.66;
          const arr = (k + f) % 2 === 0 ? cyanInst : goldInst;
          arr.push({
            x: ox + fx * outR,
            y: ry,
            z: obeliskZ + fz * outR,
            sx: f % 2 === 0 ? 0.34 : 0.1,
            sy: 1.55,
            sz: f % 2 === 0 ? 0.1 : 0.34,
          });
        }
      }

      // Walkable Arched Sky-Bridge spanning from Ziggurat Tier 4 Sanctuary (y + 13.5) to each 26 m Obelisk Pylon!
      const ax0 = x + side * 5.9, az0 = z + 5.9;
      const ax1 = ox - side * 1.9, az1 = obeliskZ - 1.9;
      const dx = ax1 - ax0, dz = az1 - az0;
      const spanLen = Math.hypot(dx, dz);
      const bridgeYaw = Math.atan2(dx, dz);
      const midX = (ax0 + ax1) / 2, midZ = (az0 + az1) / 2;
      const bridgeDeck = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.46, spanLen + 0.5), templeSandDarkMat);
      bridgeDeck.position.set(midX, sanctuaryY - 0.23, midZ);
      bridgeDeck.rotation.y = bridgeYaw;
      bridgeDeck.castShadow = bridgeDeck.receiveShadow = true;
      this.scene.add(bridgeDeck);
      bridgeDeck.updateMatrixWorld(true);
      this.phys.walkables.push(bridgeDeck);
      // carved stone bridge parapets
      for (const pSide of [-1.18, 1.18]) {
        const px = midX + Math.cos(bridgeYaw) * pSide;
        const pz = midZ - Math.sin(bridgeYaw) * pSide;
        sandInst.push({ x: px, y: sanctuaryY + 0.28, z: pz, sx: 0.24, sy: 0.56, sz: spanLen, ry: bridgeYaw });
      }
      // sweeping voussoir stone arch ribs curving beneath the sky-bridge
      const archSegs = 11;
      for (let k = 0; k < archSegs; k++) {
        const t = (k + 0.5) / archSegs;
        const u = (t - 0.5) * 2; // -1..1
        const archDrop = (1 - u * u) * 0 - u * u * 3.8; // parabolic arch rising to keystone at center
        const vx = ax0 + dx * t, vz = az0 + dz * t;
        const vy = sanctuaryY - 0.72 + archDrop;
        const pitch = Math.atan2(2 * 3.8 * u, spanLen / 2);
        const isKeystone = k === Math.floor(archSegs / 2);
        (isKeystone ? obsInst : sandInst).push({
          x: vx,
          y: vy,
          z: vz,
          sx: isKeystone ? 2.85 : 2.35,
          sy: isKeystone ? 0.92 : 0.68,
          sz: spanLen / archSegs + 0.22,
          ry: bridgeYaw,
          rx: pitch,
        });
        if (isKeystone) {
          cyanInst.push({ x: vx, y: vy - 0.1, z: vz, sx: 2.94, sy: 0.24, sz: 0.45, ry: bridgeYaw });
        }
      }
    }

    // Secondary Lateral Arched Sky-Bridges & Flanking Ruined Buttress Towers (19 m tall) on East & West
    for (const side of [-1, 1]) {
      const tx = x + side * 26.5, tz = z - 8.5;
      this.box(4.2, 11.0, 4.2, templeSandDarkMat, tx, y, tz, 0);
      this.box(3.1, 8.0, 3.1, MAT.obsidian, tx, y + 11.0, tz, 0, { walk: false });
      cyanInst.push({ x: tx, y: y + 14.8, z: tz + 1.58, sx: 0.28, sy: 4.8, sz: 0.1 });
      // lateral arched bridge connecting tower into Ziggurat Tier 3 (y + 10.5)
      const bx0 = x + side * 9.4, bx1 = tx - side * 2.0;
      const bLen = Math.abs(bx1 - bx0);
      const bMidX = (bx0 + bx1) / 2;
      this.box(bLen + 0.4, 0.44, 2.4, templeSandDarkMat, bMidX, y + 10.06, tz, 0, { collide: false });
      for (let k = 0; k < 9; k++) {
        const t = (k + 0.5) / 9;
        const u = (t - 0.5) * 2;
        const vy = y + 9.65 - u * u * 3.2;
        const vx = bx0 + (bx1 - bx0) * t;
        (k === 4 ? obsInst : sandInst).push({
          x: vx,
          y: vy,
          z: tz,
          sx: bLen / 9 + 0.2,
          sy: 0.65,
          sz: 2.2,
          rz: -side * Math.atan2(2 * 3.2 * u, bLen / 2),
        });
      }
    }

    // ---- 4. Giant Levitating Kyber Monolith Crystal (18 m above Sanctuary Altar!) + 3 Force Rings + Beam ----
    this.kyberBaseY = altarTopY + 18.0; // 18 m above the central sanctuary altar (~32.35 m above plateau!)
    this.kyberGroup = new THREE.Group();
    this.kyberGroup.position.set(x, this.kyberBaseY, z);

    const kyberGeo = this.makeKyberMonolithGeo();
    this.kyberCrystalMat = new THREE.MeshStandardMaterial({
      color: 0x7af4ff,
      emissive: 0x38e8ff,
      emissiveIntensity: 2.2,
      roughness: 0.1,
      metalness: 0.18,
      transparent: true,
      opacity: 0.88,
      flatShading: true,
    });
    const kyberOuter = new THREE.Mesh(kyberGeo, this.kyberCrystalMat);
    const kyberHeart = new THREE.Mesh(
      kyberGeo,
      new THREE.MeshBasicMaterial({ color: 0xeaffff }),
    );
    kyberHeart.scale.set(0.5, 0.74, 0.5);
    this.kyberGroup.add(kyberHeart, kyberOuter);

    // 4 orbiting satellite Kyber crystal shards
    this.kyberSatellites = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const sat = new THREE.Mesh(kyberGeo, this.kyberCrystalMat);
      sat.scale.set(0.2, 0.26, 0.2);
      sat.position.set(Math.cos(a) * 2.65, (i % 2 === 0 ? 0.5 : -0.5), Math.sin(a) * 2.65);
      sat.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.24;
      this.kyberSatellites.add(sat);
    }
    this.kyberGroup.add(this.kyberSatellites);
    this.scene.add(this.kyberGroup);

    // 3 Counter-Rotating Floating Golden-Stone Force Rings
    this.kyberRings = [];
    const ringSpecs: { r: number; tube: number; mat: THREE.Material; gems: number; gemMat: THREE.Material }[] = [
      { r: 4.35, tube: 0.22, mat: MAT.templeGold, gems: 8, gemMat: runeCyanMat },
      { r: 6.05, tube: 0.27, mat: templeSandMat, gems: 10, gemMat: runeGoldMat },
      { r: 7.85, tube: 0.3, mat: MAT.templeGold, gems: 12, gemMat: runeCyanMat },
    ];
    const gemG = new THREE.OctahedronGeometry(0.36, 0);
    const claspG = new THREE.BoxGeometry(0.68, 0.74, 0.68);
    for (const spec of ringSpecs) {
      const rg = new THREE.Group();
      rg.position.set(x, this.kyberBaseY, z);
      const torus = new THREE.Mesh(new THREE.TorusGeometry(spec.r, spec.tube, 8, 32).rotateX(Math.PI / 2), spec.mat);
      rg.add(torus);
      for (let i = 0; i < spec.gems; i++) {
        const a = (i / spec.gems) * Math.PI * 2;
        const gx = Math.cos(a) * spec.r, gz = Math.sin(a) * spec.r;
        if (i % 2 === 0) {
          const clasp = new THREE.Mesh(claspG, MAT.obsidian);
          clasp.position.set(gx, 0, gz);
          clasp.rotation.y = -a;
          rg.add(clasp);
        }
        const gem = new THREE.Mesh(gemG, spec.gemMat);
        gem.position.set(gx, 0, gz);
        rg.add(gem);
      }
      this.scene.add(rg);
      this.kyberRings.push(rg);
    }

    // Pulsing cyan Kyber point light (shadowless for silky-smooth mobile performance)
    this.kyberLight = new THREE.PointLight(0x38e8ff, 6.5, 95, 1.6);
    this.kyberLight.position.set(x, this.kyberBaseY, z);
    this.scene.add(this.kyberLight);

    // Vertical Sky-Piercing Energy Beam visible from across all of Meridian Isle!
    const beamH = 340;
    this.kyberBeamCoreMat = new THREE.MeshBasicMaterial({
      color: 0xc2fcff,
      transparent: true,
      opacity: 0.56,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.kyberBeamAuraMat = new THREE.MeshBasicMaterial({
      color: 0x38e8ff,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beamCore = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.68, beamH, 14, 1, true), this.kyberBeamCoreMat);
    beamCore.position.set(x, altarTopY + beamH / 2, z);
    const beamAura = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 3.35, beamH, 16, 1, true), this.kyberBeamAuraMat);
    beamAura.position.copy(beamCore.position);
    this.scene.add(beamCore, beamAura);

    // ---- 5. Sunken Circular Dueling Amphitheater + Inlaid Force Mandala + 12 Fluted Stone Columns ----
    const mandalaTex = getForceMandalaTexture();
    const mandalaFloor = new THREE.Mesh(
      new THREE.CircleGeometry(16.6, 48).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({
        color: 0xe6dcc8,
        map: mandalaTex,
        emissive: 0x38e8ff,
        emissiveMap: mandalaTex,
        emissiveIntensity: 0.45,
        roughness: 0.68,
      }),
    );
    mandalaFloor.position.set(x, y + 0.032, arenaZ);
    mandalaFloor.receiveShadow = true;
    const mandalaCurb = new THREE.Mesh(
      new THREE.RingGeometry(16.35, 17.25, 48).rotateX(-Math.PI / 2),
      MAT.obsidian,
    );
    mandalaCurb.position.set(x, y + 0.04, arenaZ);
    mandalaCurb.receiveShadow = true;
    this.scene.add(mandalaFloor, mandalaCurb);

    // 3-tier stepped circular amphitheater bowl surrounding the sunken mandala floor
    // Open portals at North (staircase), South (player approach), East & West; risers = 0.36 m (< 0.50 m step cap)
    const arcTotal = 36;
    for (let s = 0; s < arcTotal; s++) {
      const a = (s / arcTotal) * Math.PI * 2;
      // wide ceremonial openings at North (-Z: -pi/2), South (+Z: +pi/2), and narrow E/W breaks
      const sinA = Math.sin(a), cosA = Math.cos(a);
      if (sinA < -0.82) continue; // North grand stair portal
      if (sinA > 0.86) continue;  // South entrance threshold
      if (Math.abs(sinA) < 0.16) continue; // East & West side passages
      const yaw = -a + Math.PI / 2;
      for (let tier = 0; tier < 3; tier++) {
        const r = 17.6 + tier * 1.25;
        const h = (tier + 1) * 0.36;
        const segW = (2 * Math.PI * r) / arcTotal + 0.14;
        const bx = x + cosA * r, bz = arenaZ + sinA * r;
        this.box(segW, h, 1.3, tier === 1 ? templeSandDarkMat : templeSandMat, bx, y, bz, yaw, { collide: false });
        if (tier === 2) {
          obsInst.push({ x: bx, y: y + h + 0.05, z: bz, sx: segW + 0.06, sy: 0.1, sz: 1.38, ry: yaw });
        }
      }
    }

    // 12 Grand Fluted Stone Columns ringing the Dueling Amphitheater (several fractured + fallen ruin drums!)
    const colGeo = this.makeFlutedColumnGeo(0.86, 1.04, 12);
    const brokenIndices = new Set([1, 4, 7, 10]);
    const brokenHeights: Record<number, number> = { 1: 4.6, 4: 3.3, 7: 5.4, 10: 3.9 };
    const colR = 20.8;
    const colPositions: { a: number; px: number; pz: number; broken: boolean }[] = [];

    for (let i = 0; i < 12; i++) {
      const a = (i + 0.5) * ((Math.PI * 2) / 12);
      const px = x + Math.cos(a) * colR;
      const pz = arenaZ + Math.sin(a) * colR;
      const broken = brokenIndices.has(i);
      const h = broken ? brokenHeights[i] : 9.6;
      colPositions.push({ a, px, pz, broken });

      // moulded square stone pedestal base + OBB
      this.box(2.35, 0.75, 2.35, templeSandDarkMat, px, y + 1.0, pz, -a);
      obsInst.push({ x: px, y: y + 1.82, z: pz, sx: 2.1, sy: 0.18, sz: 2.1, ry: -a });

      // fluted column shaft
      const shaft = new THREE.Mesh(colGeo, templeSandMat);
      shaft.position.set(px, y + 1.9, pz);
      shaft.scale.set(1, h, 1);
      shaft.castShadow = shaft.receiveShadow = true;
      this.scene.add(shaft);
      this.phys.addOBB(px, pz, 1.05, 1.05, 0, y, y + 1.9 + h);

      if (broken) {
        // jagged angled fracture cap + fallen fluted ruin drum resting nearby outside the rim
        const breakCap = new THREE.Mesh(new THREE.CylinderGeometry(0.88, 0.96, 0.55, 10), templeSandDarkMat);
        breakCap.position.set(px, y + 1.9 + h, pz);
        breakCap.rotation.set(0.32, a, -0.24);
        breakCap.castShadow = true;
        const fallenDrum = new THREE.Mesh(colGeo, templeSandDarkMat);
        const drumDist = colR + 3.6;
        fallenDrum.position.set(x + Math.cos(a + 0.08) * drumDist, y + 0.78, arenaZ + Math.sin(a + 0.08) * drumDist);
        fallenDrum.scale.set(0.95, 2.4, 0.95);
        fallenDrum.rotation.set(Math.PI / 2, 0.4, a + 0.6);
        fallenDrum.castShadow = fallenDrum.receiveShadow = true;
        this.scene.add(breakCap, fallenDrum);
      } else {
        // Dorian/Massassi echinus & abacus capital + glowing rune medallion
        sandInst.push({ x: px, y: y + 1.9 + h + 0.24, z: pz, sx: 2.25, sy: 0.48, sz: 2.25, ry: -a });
        obsInst.push({ x: px, y: y + 1.9 + h + 0.58, z: pz, sx: 2.5, sy: 0.22, sz: 2.5, ry: -a });
        goldInst.push({
          x: px - Math.cos(a) * 1.15,
          y: y + 1.9 + h + 0.24,
          z: pz - Math.sin(a) * 1.15,
          sx: 0.35,
          sy: 0.26,
          sz: 0.35,
          ry: -a,
        });
      }
    }

    // Overhead carved stone architrave lintels spanning adjacent intact columns
    for (let i = 0; i < 12; i++) {
      const c0 = colPositions[i], c1 = colPositions[(i + 1) % 12];
      if (c0.broken || c1.broken) continue;
      // skip North & South wide entrance portals
      const midA = Math.atan2((c0.pz + c1.pz) / 2 - arenaZ, (c0.px + c1.px) / 2 - x);
      if (Math.abs(Math.sin(midA)) > 0.92) continue;
      const span = Math.hypot(c1.px - c0.px, c1.pz - c0.pz);
      const lx = (c0.px + c1.px) / 2, lz = (c0.pz + c1.pz) / 2;
      const lyaw = Math.atan2(c1.px - c0.px, c1.pz - c0.pz);
      sandInst.push({ x: lx, y: y + 12.6, z: lz, sx: 1.65, sy: 0.92, sz: span + 0.6, ry: lyaw });
      obsInst.push({ x: lx, y: y + 13.18, z: lz, sx: 1.85, sy: 0.26, sz: span + 0.8, ry: lyaw });
      cyanInst.push({ x: lx, y: y + 12.6, z: lz, sx: 1.72, sy: 0.14, sz: span * 0.55, ry: lyaw });
    }

    // Ancient outer perimeter ruin walls & weathered monolith fragments
    const rnd = mulberry32(99);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.22;
      if (Math.sin(a) > 0.72) continue; // keep south arrival vista clear
      const r = 56 + rnd() * 18;
      this.box(4 + rnd() * 6, 1.4 + rnd() * 2.8, 1.3, templeSandDarkMat, x + Math.cos(a) * r, y - 0.3, z + Math.sin(a) * r, a + Math.PI / 2);
    }

    // ---- Flush batched temple details into 4 ultra-fast InstancedMeshes ----
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eul = new THREE.Euler(), pv = new THREE.Vector3(), sv = new THREE.Vector3();
    const flushBatch = (items: BlockSpec[], mat: THREE.Material, castShadow: boolean) => {
      if (!items.length) return;
      const im = new THREE.InstancedMesh(unitBox, mat, items.length);
      im.castShadow = castShadow;
      im.receiveShadow = castShadow;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        eul.set(it.rx ?? 0, it.ry ?? 0, it.rz ?? 0);
        q.setFromEuler(eul);
        m4.compose(pv.set(it.x, it.y, it.z), q, sv.set(it.sx, it.sy, it.sz));
        im.setMatrixAt(i, m4);
      }
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      this.scene.add(im);
    };
    flushBatch(sandInst, templeSandMat, true);
    flushBatch(obsInst, MAT.obsidian, true);
    flushBatch(cyanInst, runeCyanMat, false);
    flushBatch(goldInst, runeGoldMat, false);
  }

  private buildOutpost() {
    const y = this.terrain.zoneHeight['outpost'];
    const cx = 300, cz = -1150;
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(14.5, 15.1, 0.32, 40), MAT.pad);
    pad.position.set(cx, y + 0.16, cz);
    pad.receiveShadow = true;
    const padRing = new THREE.Mesh(new THREE.RingGeometry(13.2, 13.85, 40).rotateX(-Math.PI / 2), MAT.swGlowCyan);
    padRing.position.set(cx, y + 0.33, cz);
    this.scene.add(pad, padRing);
    pad.updateMatrixWorld();
    this.phys.walkables.push(pad);

    // Rebel / Corsair Sensor Bunker & Deep-Space Subspace Relay Spire
    this.box(14.5, 6.4, 10.5, MAT.swSlateDark, cx - 24, y, cz + 10, 0.4);
    this.box(15.2, 0.45, 11.2, MAT.swSlate, cx - 24, y + 6.4, cz + 10, 0.4, { collide: false });
    const dome = new THREE.Mesh(this.makeRibbedDomeGeo(), MAT.swDomeTeal);
    dome.position.set(cx - 24, y + 6.85, cz + 10);
    dome.scale.set(4.2, 2.8, 4.2);
    this.scene.add(dome);

    this.box(7.2, 13.5, 7.2, MAT.swSlateDark, cx + 22, y, cz - 14, 0.2);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.42, 9.5, 8), MAT.metal);
    mast.position.set(cx + 22, y + 18.2, cz - 14);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8), MAT.swGlowAmber);
    beacon.position.set(cx + 22, y + 23.1, cz - 14);
    this.scene.add(mast, beacon);

    const rnd = mulberry32(5);
    for (let i = 0; i < 8; i++) {
      this.box(1.9, 1.9, 1.9, i % 2 === 0 ? MAT.swSlate : MAT.swPlasterWarm, cx - 10 + rnd() * 20, y, cz + 18 + rnd() * 8, rnd() * 3);
    }
  }

  // ---------------------------------------------------------------- Force-interactive physics props (24 total)
  private buildForceProps(): ForceProp[] {
    const props: ForceProp[] = [];

    // Shared cel-shaded materials (2003 Clone Wars graphic style)
    const matRunestone = toonMat(0xd6c29c);
    const matObsidianTrim = toonMat(0x222733);
    const matGoldTrim = toonMat(0xefb948);
    const matRuneCyan = toonMat(0x8cf8ff, { emissive: 0x38e8ff, emissiveIntensity: 1.9 });
    const matRuneGold = toonMat(0xffe799, { emissive: 0xffae26, emissiveIntensity: 1.7 });

    const matImpHull = toonMat(0x3a4452);
    const matImpTan = toonMat(0xc8b594);
    const matImpRib = toonMat(0x637082);
    const matCanisterBody = toonMat(0xcfd7e0);
    const matCanisterTan = toonMat(0xd4be96);
    const matPlasmaAmber = toonMat(0xffcb58, { emissive: 0xff8418, emissiveIntensity: 1.9 });

    const matBarrierConc = toonMat(0xcac7be);
    const matHazardYellow = toonMat(0xf5c42e);
    const matSkateTeal = toonMat(0x26b5b8);
    const matSkateCoral = toonMat(0xe25644);

    // Shared geometries centered at (0,0,0) with half-height === radius for flush rest & center-of-mass tumble
    const runestoneBoxG = new THREE.BoxGeometry(1.24, 1.24, 1.24);
    const runestoneBandG = new THREE.BoxGeometry(1.28, 0.22, 1.28);
    const runestoneGlyphV = new THREE.BoxGeometry(0.46, 0.64, 1.27);
    const runestoneGlyphH = new THREE.BoxGeometry(1.27, 0.64, 0.46);

    const drumGeo = this.makeFlutedColumnGeo(0.64, 0.66, 10);
    drumGeo.scale(1, 1.3, 1);
    drumGeo.translate(0, -0.65, 0);
    const drumCollarG = new THREE.CylinderGeometry(0.675, 0.675, 0.18, 16);

    // Chamfered / beveled hexagonal-profile Star Wars Imperial & Rebel cargo crate hull
    const crateShape = new THREE.Shape();
    crateShape.moveTo(-0.52, -0.6);
    crateShape.lineTo(0.52, -0.6);
    crateShape.lineTo(0.68, -0.44);
    crateShape.lineTo(0.68, 0.44);
    crateShape.lineTo(0.52, 0.6);
    crateShape.lineTo(-0.52, 0.6);
    crateShape.lineTo(-0.68, 0.44);
    crateShape.lineTo(-0.68, -0.44);
    crateShape.closePath();
    const impCrateHullG = new THREE.ExtrudeGeometry(crateShape, { depth: 1.12, bevelEnabled: false });
    impCrateHullG.center();
    impCrateHullG.computeVertexNormals();
    const impCrateRibHG = new THREE.BoxGeometry(1.4, 0.18, 1.18);
    const impCrateRibVG = new THREE.BoxGeometry(0.2, 1.24, 1.18);
    const impCrateLedG = new THREE.BoxGeometry(0.76, 0.12, 1.17);
    const impCrateLockG = new THREE.BoxGeometry(0.18, 0.44, 1.2);

    // Rhydonium / Imperial fuel cylinder drum with domed end-caps & sight gauge
    const canisterBodyG = new THREE.CylinderGeometry(0.44, 0.44, 0.96, 12);
    const canisterDomeG = new THREE.SphereGeometry(0.44, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.5);
    const canisterCapG = new THREE.CylinderGeometry(0.49, 0.49, 0.14, 12);
    const canisterCoreG = new THREE.CylinderGeometry(0.465, 0.465, 0.28, 12);
    const canisterGaugeG = new THREE.BoxGeometry(0.12, 0.62, 0.92);

    const barrierShape = new THREE.Shape();
    barrierShape.moveTo(-0.38, -0.62);
    barrierShape.lineTo(0.38, -0.62);
    barrierShape.lineTo(0.38, -0.34);
    barrierShape.lineTo(0.2, 0.14);
    barrierShape.lineTo(0.18, 0.62);
    barrierShape.lineTo(-0.18, 0.62);
    barrierShape.lineTo(-0.2, 0.14);
    barrierShape.lineTo(-0.38, -0.34);
    barrierShape.closePath();
    const barrierHullG = new THREE.ExtrudeGeometry(barrierShape, { depth: 1.64, bevelEnabled: false });
    barrierHullG.rotateY(Math.PI / 2);
    barrierHullG.center();
    barrierHullG.computeVertexNormals();
    const barrierStripeG = new THREE.BoxGeometry(1.48, 0.18, 0.4);

    const skateCrateG = new THREE.BoxGeometry(1.16, 1.16, 1.16);
    const skateFrameG = new THREE.BoxGeometry(1.2, 0.18, 1.2);
    const skateBadgeG = new THREE.BoxGeometry(0.58, 0.58, 1.19);

    const registerProp = (grp: THREE.Group, px: number, pz: number, yaw: number, radius: number, mass: number, name: string, rollZ = 0) => {
      const gh = this.phys.floorAt(px, pz) + 0.025;
      const pos = new THREE.Vector3(px, gh + radius, pz);
      grp.position.copy(pos);
      grp.rotation.set(0, yaw, rollZ);
      this.scene.add(grp);
      props.push({
        mesh: grp,
        pos,
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        radius,
        mass,
        home: pos.clone(),
        held: false,
        thrown: false,
        name,
      });
    };

    // ---- A. 12 Ancient Temple Props around the Sunken Dueling Amphitheater & Grand Stair Forecourt ----
    const { x: tx, z: tz } = TEMPLE;
    const runestoneSpots: [number, number, number][] = [
      [tx - 12.2, tz + 33.8, 0.25],
      [tx + 12.2, tz + 33.8, -0.32],
      [tx - 13.4, tz + 45.4, 0.52],
      [tx + 13.4, tz + 45.4, -0.44],
      [tx - 6.8, tz + 51.4, 0.18],
      [tx + 6.8, tz + 51.4, -0.22],
    ];
    runestoneSpots.forEach(([px, pz, yaw], idx) => {
      const grp = new THREE.Group();
      const hull = new THREE.Mesh(runestoneBoxG, matRunestone);
      hull.castShadow = hull.receiveShadow = true;
      addInkOutline(hull, 1.03);
      const bandTop = new THREE.Mesh(runestoneBandG, matObsidianTrim);
      bandTop.position.y = 0.44;
      bandTop.castShadow = true;
      const bandBot = new THREE.Mesh(runestoneBandG, matObsidianTrim);
      bandBot.position.y = -0.44;
      bandBot.castShadow = true;
      const glyphMat = idx % 2 === 0 ? matRuneCyan : matRuneGold;
      const g1 = new THREE.Mesh(runestoneGlyphV, glyphMat);
      const g2 = new THREE.Mesh(runestoneGlyphH, glyphMat);
      grp.add(hull, bandTop, bandBot, g1, g2);
      registerProp(grp, px, pz, yaw, 0.62, 1.85, 'Temple Runestone');
    });

    const drumSpots: [number, number, number, boolean][] = [
      [tx - 14.6, tz + 39.8, 0.42, true],
      [tx + 14.6, tz + 39.8, -0.36, true],
      [tx - 10.6, tz + 23.4, 0.16, false],
      [tx + 10.6, tz + 23.4, -0.22, false],
      [tx - 22.8, tz + 14.5, 0.74, true],
      [tx + 22.8, tz + 14.5, -0.58, false],
    ];
    drumSpots.forEach(([px, pz, yaw, onSide]) => {
      const grp = new THREE.Group();
      const hull = new THREE.Mesh(drumGeo, matRunestone);
      hull.castShadow = hull.receiveShadow = true;
      addInkOutline(hull, 1.03);
      const collar = new THREE.Mesh(drumCollarG, matObsidianTrim);
      collar.castShadow = true;
      const goldBand = new THREE.Mesh(drumCollarG, matGoldTrim);
      goldBand.scale.set(1.01, 0.42, 1.01);
      grp.add(hull, collar, goldBand);
      registerProp(grp, px, pz, yaw, 0.65, 2.25, 'Broken Pillar Drum', onSide ? Math.PI / 2 : 0);
    });

    // ---- B. 6 Armored Star Wars Supply Crates & Rhydonium Fuel Cylinders in Meridian Town Plaza ----
    const townCrates: [number, number, number][] = [
      [-11.4, 324.2, 0.32],
      [11.8, 316.4, -0.45],
      [-9.6, 309.4, 0.72],
    ];
    townCrates.forEach(([px, pz, yaw], idx) => {
      const grp = new THREE.Group();
      const hull = new THREE.Mesh(impCrateHullG, idx === 1 ? matImpTan : matImpHull);
      hull.castShadow = hull.receiveShadow = true;
      addInkOutline(hull, 1.03);
      const ribH = new THREE.Mesh(impCrateRibHG, idx === 1 ? matObsidianTrim : matImpRib);
      ribH.castShadow = true;
      const ribL = new THREE.Mesh(impCrateRibVG, idx === 1 ? matObsidianTrim : matImpRib);
      ribL.position.x = -0.38;
      ribL.castShadow = true;
      const ribR = new THREE.Mesh(impCrateRibVG, idx === 1 ? matObsidianTrim : matImpRib);
      ribR.position.x = 0.38;
      ribR.castShadow = true;
      const lock = new THREE.Mesh(impCrateLockG, matObsidianTrim);
      const led = new THREE.Mesh(impCrateLedG, idx % 2 === 0 ? matRuneCyan : matPlasmaAmber);
      led.position.y = 0.28;
      grp.add(hull, ribH, ribL, ribR, lock, led);
      registerProp(grp, px, pz, yaw, 0.6, 1.6, 'Imperial Supply Crate');
    });

    const townCanisters: [number, number, number][] = [
      [-13.1, 322.4, 0.1],
      [13.4, 318.2, -0.25],
      [9.6, 328.4, 0.5],
    ];
    townCanisters.forEach(([px, pz, yaw], idx) => {
      const grp = new THREE.Group();
      const hull = new THREE.Mesh(canisterBodyG, idx === 2 ? matCanisterTan : matCanisterBody);
      hull.castShadow = hull.receiveShadow = true;
      addInkOutline(hull, 1.032);
      const domeTop = new THREE.Mesh(canisterDomeG, matObsidianTrim);
      domeTop.position.y = 0.48;
      domeTop.scale.y = 0.36;
      const domeBot = new THREE.Mesh(canisterDomeG, matObsidianTrim);
      domeBot.position.y = -0.48;
      domeBot.scale.y = -0.36;
      const capTop = new THREE.Mesh(canisterCapG, matObsidianTrim);
      capTop.position.y = 0.42;
      capTop.castShadow = true;
      const capBot = new THREE.Mesh(canisterCapG, matObsidianTrim);
      capBot.position.y = -0.42;
      capBot.castShadow = true;
      const glowMat = idx === 1 ? matRuneCyan : matPlasmaAmber;
      const core = new THREE.Mesh(canisterCoreG, glowMat);
      const gauge = new THREE.Mesh(canisterGaugeG, glowMat);
      grp.add(hull, domeTop, domeBot, capTop, capBot, core, gauge);
      registerProp(grp, px, pz, yaw, 0.58, 1.15, 'Rhydonium Fuel Cylinder');
    });

    // ---- C. 6 Armored Imperial Blast Barricades & Ordnance Crates at the Garrison Staging Bay ----
    const garrisonBarriers: [number, number, number][] = [
      [78.0, 310.0, Math.PI * 0.48],
      [78.0, 324.0, -Math.PI * 0.48],
      [104.0, 344.0, 0.12],
    ];
    garrisonBarriers.forEach(([px, pz, yaw]) => {
      const grp = new THREE.Group();
      const hull = new THREE.Mesh(barrierHullG, matImpHull);
      hull.castShadow = hull.receiveShadow = true;
      addInkOutline(hull, 1.03);
      const stripe = new THREE.Mesh(barrierStripeG, matHazardYellow);
      stripe.position.y = 0.34;
      const baseTrim = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.14, 0.78), matObsidianTrim);
      baseTrim.position.y = -0.55;
      grp.add(hull, stripe, baseTrim);
      registerProp(grp, px, pz, yaw, 0.62, 2.35, 'Imperial Blast Barricade');
    });

    const garrisonCrates: [number, number, number][] = [
      [142.0, 326.0, 0.35],
      [145.5, 323.2, -0.22],
      [98.0, 314.0, 0.28],
    ];
    garrisonCrates.forEach(([px, pz, yaw], idx) => {
      const grp = new THREE.Group();
      const hull = new THREE.Mesh(impCrateHullG, idx % 2 === 0 ? matImpHull : matImpTan);
      hull.castShadow = hull.receiveShadow = true;
      addInkOutline(hull, 1.03);
      const ribH = new THREE.Mesh(impCrateRibHG, matImpRib);
      const lock = new THREE.Mesh(impCrateLockG, matObsidianTrim);
      const led = new THREE.Mesh(impCrateLedG, idx % 2 === 0 ? matPlasmaAmber : matRuneCyan);
      led.position.y = 0.28;
      grp.add(hull, ribH, lock, led);
      registerProp(grp, px, pz, yaw, 0.6, 1.55, 'Garrison Ordnance Crate');
    });

    // ---- D. 16 Extra Chest-High Tactical Cover Barriers & Temple Rubble Debris (Enemies hide & crouch behind these!) ----
    const templeCoverBarriers: [number, number, number][] = [
      [tx - 16.5, tz + 26.0, 0.22],
      [tx + 16.5, tz + 26.0, -0.22],
      [tx - 8.5, tz + 30.5, 0.08],
      [tx + 8.5, tz + 30.5, -0.08],
      [tx - 19.5, tz + 38.0, 0.55],
      [tx + 19.5, tz + 38.0, -0.55],
      [tx - 4.5, tz + 42.5, 0.0],
      [tx + 4.5, tz + 42.5, 0.0],
      [tx - 21.0, tz + 6.0, 0.85],
      [tx + 21.0, tz + 6.0, -0.85],
      [tx - 11.0, tz - 18.0, 0.30],
      [tx + 11.0, tz - 18.0, -0.30],
    ];
    templeCoverBarriers.forEach(([px, pz, yaw], idx) => {
      const grp = new THREE.Group();
      const hull = new THREE.Mesh(barrierHullG, idx % 2 === 0 ? matRunestone : matImpHull);
      hull.castShadow = hull.receiveShadow = true;
      addInkOutline(hull, 1.03);
      const trim = new THREE.Mesh(barrierStripeG, idx % 2 === 0 ? matGoldTrim : matRuneCyan);
      trim.position.y = 0.32;
      const baseTrim = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.14, 0.78), matObsidianTrim);
      baseTrim.position.y = -0.55;
      grp.add(hull, trim, baseTrim);
      registerProp(grp, px, pz, yaw, 0.68, 2.15, idx % 2 === 0 ? 'Temple Stone Barricade' : 'Imperial Cover Barrier');
    });

    const townCoverBarriers: [number, number, number][] = [
      [-16.0, 314.0, 0.42],
      [16.0, 314.0, -0.42],
      [-5.5, 331.5, 0.05],
      [5.5, 331.5, -0.05],
    ];
    townCoverBarriers.forEach(([px, pz, yaw]) => {
      const grp = new THREE.Group();
      const hull = new THREE.Mesh(barrierHullG, matBarrierConc);
      hull.castShadow = hull.receiveShadow = true;
      addInkOutline(hull, 1.03);
      const stripe = new THREE.Mesh(barrierStripeG, matHazardYellow);
      stripe.position.y = 0.34;
      grp.add(hull, stripe);
      registerProp(grp, px, pz, yaw, 0.66, 2.10, 'Tactical Cover Barrier');
    });

    return props;
  }

  // ---------------------------------------------------------------- alien Star Wars flora & sandstone formations
  private makeAlienUmbrellaTrunkGeo(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    // Flared root base + gently bent gnarled lower trunk
    const root = new THREE.CylinderGeometry(0.32, 0.58, 2.0, 6);
    root.translate(0, 1.0, 0);
    parts.push(root);
    const mid = new THREE.CylinderGeometry(0.24, 0.34, 2.4, 6);
    mid.rotateZ(0.11);
    mid.translate(-0.14, 2.95, 0.04);
    parts.push(mid);
    // 3 splayed upper canopy boughs (Lothal / Kashyyyk / Naboo silhouette)
    const boughs: [number, number, number, number][] = [
      [0.45, 0.0, 0.42, 0.15],
      [-0.52, 2.2, 0.48, -0.18],
      [0.38, -2.1, 0.44, 0.22],
    ];
    for (const [tiltZ, yaw, tx, tz] of boughs) {
      const b = new THREE.CylinderGeometry(0.11, 0.2, 1.85, 5);
      b.rotateZ(tiltZ);
      b.rotateY(yaw);
      b.translate(tx, 4.4, tz);
      parts.push(b);
    }
    return mergeGeos(parts);
  }

  private makeAlienUmbrellaCanopyGeo(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    // Multi-tiered stylized 2003 Clone Wars umbrella foliage pads
    const tier1 = new THREE.CylinderGeometry(2.65, 1.95, 0.92, 7);
    tier1.translate(0, 4.85, 0);
    parts.push(tier1);
    const lobe1 = new THREE.CylinderGeometry(1.65, 1.25, 0.76, 7);
    lobe1.translate(1.38, 4.45, 0.65);
    parts.push(lobe1);
    const tier2 = new THREE.CylinderGeometry(2.2, 2.55, 1.04, 7);
    tier2.translate(-0.22, 5.75, -0.14);
    parts.push(tier2);
    const lobe2 = new THREE.CylinderGeometry(1.5, 1.18, 0.72, 7);
    lobe2.translate(-1.35, 5.25, -0.62);
    parts.push(lobe2);
    const crown = new THREE.CylinderGeometry(1.15, 1.78, 0.84, 7);
    crown.translate(0.12, 6.58, 0.1);
    parts.push(crown);
    return mergeGeos(parts);
  }

  private makeAlienCypressTrunkGeo(): THREE.BufferGeometry {
    const g = new THREE.CylinderGeometry(0.18, 0.36, 2.6, 6);
    g.translate(0, 1.3, 0);
    return g;
  }

  private makeAlienCypressCanopyGeo(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    // 3 stacked sculptural spindle / cypress spire clusters (Naboo Theed / Dantooine)
    const low = new THREE.ConeGeometry(1.55, 3.2, 7);
    low.translate(0, 3.7, 0);
    parts.push(low);
    const lowCap = new THREE.CylinderGeometry(1.55, 0.72, 1.0, 7);
    lowCap.translate(0, 1.65, 0);
    parts.push(lowCap);
    const mid = new THREE.ConeGeometry(1.22, 3.3, 7);
    mid.translate(0.08, 5.65, -0.05);
    parts.push(mid);
    const top = new THREE.ConeGeometry(0.78, 2.8, 7);
    top.translate(-0.05, 7.65, 0.04);
    parts.push(top);
    return mergeGeos(parts);
  }

  private makeAlienPalmTrunkGeo(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    // Slender curved Scarif Areca palm trunk (5 ringed segments sweeping gracefully)
    let cx = 0, cy = 0;
    for (let s = 0; s < 5; s++) {
      const h = 1.35;
      const tilt = 0.08 + s * 0.055;
      const rBot = 0.28 - s * 0.032;
      const rTop = 0.245 - s * 0.032;
      const seg = new THREE.CylinderGeometry(Math.max(0.09, rTop), Math.max(0.11, rBot), h, 7);
      const nx = cx - Math.sin(tilt) * h * 0.5;
      const ny = cy + Math.cos(tilt) * h * 0.5;
      seg.rotateZ(tilt);
      seg.translate(nx, ny, 0);
      parts.push(seg);
      cx -= Math.sin(tilt) * h;
      cy += Math.cos(tilt) * h;
    }
    return mergeGeos(parts);
  }

  private makeAlienPalmCrownGeo(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const topX = -1.32, topY = 6.52;
    const hub = new THREE.SphereGeometry(0.32, 7, 6);
    hub.translate(topX, topY, 0);
    parts.push(hub);
    // 10 arching 3-segment Scarif tropical palm fronds
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + (i % 2) * 0.14;
      const droopBase = i % 2 === 0 ? -0.12 : 0.08;
      let fx = 0, fy = 0;
      for (let seg = 0; seg < 3; seg++) {
        const len = 1.22 - seg * 0.14;
        const wid = 0.58 - seg * 0.13;
        const pitch = droopBase - seg * 0.34;
        const blade = new THREE.BoxGeometry(len, 0.05, wid);
        const mx = fx + Math.cos(pitch) * len * 0.5;
        const my = fy + Math.sin(pitch) * len * 0.5;
        blade.rotateZ(pitch);
        blade.translate(mx, my, 0);
        blade.rotateY(a);
        blade.translate(topX, topY, 0);
        parts.push(blade);
        fx += Math.cos(pitch) * len;
        fy += Math.sin(pitch) * len;
      }
    }
    return mergeGeos(parts);
  }

  private makeMonolithFinGeo(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    // Wind-carved Outer Rim sandstone mesa fin / razorback spire
    const main = new THREE.CylinderGeometry(0.45, 2.1, 10.5, 5);
    main.scale(1.65, 1, 0.48);
    main.rotateZ(0.16);
    main.translate(0, 4.9, 0);
    parts.push(main);
    const spur = new THREE.CylinderGeometry(0.28, 1.35, 6.2, 5);
    spur.scale(1.4, 1, 0.5);
    spur.rotateZ(-0.12);
    spur.translate(1.85, 2.8, 0.4);
    parts.push(spur);
    return mergeGeos(parts);
  }

  private makeSandstoneArchGeo(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const segs = 9;
    const spanX = 8.4, archH = 10.2;
    for (let i = 0; i < segs; i++) {
      const t = i / (segs - 1);
      const ang = t * Math.PI; // 0 .. pi
      const px = Math.cos(ang) * spanX;
      const py = Math.sin(ang) * archH;
      const thick = 2.6 - Math.sin(ang) * 0.95; // heavier stone piers, sculpted thinner crown
      const seg = new THREE.BoxGeometry(3.4, thick, 3.2 - Math.sin(ang) * 0.65);
      // Orient tangent along the arch curve
      const dx = -Math.sin(ang) * spanX;
      const dy = Math.cos(ang) * archH;
      seg.rotateZ(Math.atan2(dy, dx));
      seg.translate(px, py - 0.6, 0);
      parts.push(seg);
    }
    return mergeGeos(parts);
  }

  private buildVegetation() {
    const T = this.terrain;
    const rnd = mulberry32(4242);

    const umbTrunkG = this.makeAlienUmbrellaTrunkGeo();
    const umbLeafG = this.makeAlienUmbrellaCanopyGeo();
    const cypTrunkG = this.makeAlienCypressTrunkGeo();
    const cypLeafG = this.makeAlienCypressCanopyGeo();
    const palmTrunkG = this.makeAlienPalmTrunkGeo();
    const palmCrownG = this.makeAlienPalmCrownGeo();
    const monolithG = this.makeMonolithFinGeo();
    const archG = this.makeSandstoneArchGeo();

    const vegScale = this.isMobile ? 0.55 : 1;
    const umbMax = Math.round(1650 * vegScale);
    const cypMax = Math.round(950 * vegScale);
    const palmMax = Math.round(380 * vegScale);
    const rockMax = Math.round(460 * vegScale);
    const finMax = Math.round(95 * vegScale);
    const archMax = this.isMobile ? 8 : 12;
    const maxTries = Math.round(32000 * vegScale);

    const sandstonePhoto = getTerrainPhotoTexture('tatooine_sandstone');
    const barkMat = new THREE.MeshStandardMaterial({ color: 0x6a5340, roughness: 0.92 });
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84 });
    const palmMat = new THREE.MeshStandardMaterial({ color: 0x4f8444, roughness: 0.76 });
    const sandstoneRockMat = new THREE.MeshStandardMaterial({
      color: 0xb48e67,
      map: sandstonePhoto,
      bumpMap: sandstonePhoto,
      bumpScale: 0.05,
      roughness: 0.92,
    });
    const sandstoneFinMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sandstonePhoto,
      bumpMap: sandstonePhoto,
      bumpScale: 0.06,
      roughness: 0.91,
    });

    const umbTrunks = new THREE.InstancedMesh(umbTrunkG, barkMat, umbMax);
    const umbLeaves = new THREE.InstancedMesh(umbLeafG, canopyMat, umbMax);
    const cypTrunks = new THREE.InstancedMesh(cypTrunkG, barkMat, cypMax);
    const cypLeaves = new THREE.InstancedMesh(cypLeafG, canopyMat, cypMax);
    const palmTrunks = new THREE.InstancedMesh(palmTrunkG, barkMat, palmMax);
    const palmCrowns = new THREE.InstancedMesh(palmCrownG, palmMat, palmMax);
    const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), sandstoneRockMat, rockMax);
    const monoliths = new THREE.InstancedMesh(monolithG, sandstoneFinMat, finMax);
    const arches = new THREE.InstancedMesh(archG, sandstoneFinMat, archMax);

    // Rich 2003 Clone Wars alien foliage palette (Lothal olive, Naboo sage, Kashyyyk emerald, teal-pine)
    const canopyPalette = [
      new THREE.Color(0x557538),
      new THREE.Color(0x69844e),
      new THREE.Color(0x366d49),
      new THREE.Color(0x2d6b64),
      new THREE.Color(0x4a7846),
    ];
    const rockPalette = [
      new THREE.Color(0xb2926c),
      new THREE.Color(0x9d7f5e),
      new THREE.Color(0xc2a27c),
    ];

    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const eul = new THREE.Euler();
    const upAxis = new THREE.Vector3(0, 1, 0);
    const n = new THREE.Vector3();
    let ui = 0, ci = 0, pi = 0, ri = 0, fi = 0, ai = 0;
    const archPlaced: [number, number][] = [];

    const blocked = (x: number, z: number, pad = 15) => {
      for (const zn of FLATTEN_ZONES) {
        if (zn.kind === 'rect') { if (Math.abs(x - zn.cx) < zn.hx! + pad && Math.abs(z - zn.cz) < zn.hz! + pad) return true; }
        else if (Math.hypot(x - zn.cx, z - zn.cz) < zn.r! + pad) return true;
      }
      return false;
    };

    for (let k = 0; k < maxTries && (ui < umbMax || ci < cypMax || ri < rockMax || fi < finMax || ai < archMax); k++) {
      const x = (rnd() * 2 - 1) * 1000, z = (rnd() * 2 - 1) * 1000;
      const h = T.heightAt(x, z);
      if (h < 1.5 || blocked(x, z)) continue;
      const surf = T.surfaceAt(x, z);
      if (surf === Surface.Road || surf === Surface.Track || surf === Surface.Paved) continue;
      if (T.surfaceAt(x + 9, z) === Surface.Track || T.surfaceAt(x - 9, z) === Surface.Track || T.surfaceAt(x, z + 9) === Surface.Track || T.surfaceAt(x, z - 9) === Surface.Track) continue;
      T.normalAt(x, z, n);

      if (h >= 1.1 && h < 8.5 && n.y > 0.88 && pi < palmMax && rnd() < 0.72) {
        const sc = 0.85 + rnd() * 0.62;
        q.setFromAxisAngle(upAxis, rnd() * 6.28);
        m4.compose(p.set(x, h - 0.18, z), q, s.set(sc, sc * (0.95 + rnd() * 0.35), sc));
        palmTrunks.setMatrixAt(pi, m4);
        palmCrowns.setMatrixAt(pi, m4);
        pi++;
      } else if (n.y > 0.86 && h > 3.2 && h < 115 && (ui < umbMax || ci < cypMax) && rnd() < 0.78 * smoothstep(0, 1, rnd() + 0.3)) {
        const sc = 0.72 + rnd() * 0.85;
        q.setFromAxisAngle(upAxis, rnd() * 6.28);
        const col = canopyPalette[Math.floor(rnd() * canopyPalette.length)];
        const wantCypress = rnd() < 0.36;
        if ((!wantCypress && ui < umbMax) || ci >= cypMax) {
          m4.compose(p.set(x, h - 0.25, z), q, s.set(sc, sc * (0.9 + rnd() * 0.25), sc));
          umbTrunks.setMatrixAt(ui, m4);
          umbLeaves.setMatrixAt(ui, m4);
          umbLeaves.setColorAt(ui, col);
          ui++;
        } else if (ci < cypMax) {
          m4.compose(p.set(x, h - 0.25, z), q, s.set(sc * 0.9, sc * (1.0 + rnd() * 0.38), sc * 0.9));
          cypTrunks.setMatrixAt(ci, m4);
          cypLeaves.setMatrixAt(ci, m4);
          cypLeaves.setColorAt(ci, col);
          ci++;
        }
      } else if (n.y < 0.92 && h > 14 && ai < archMax && !blocked(x, z, 36) && archPlaced.every(([ax, az]) => Math.hypot(ax - x, az - z) > 135)) {
        const sc = 0.85 + rnd() * 0.75;
        q.setFromAxisAngle(upAxis, rnd() * 6.28);
        m4.compose(p.set(x, h - 0.8, z), q, s.set(sc, sc, sc));
        arches.setMatrixAt(ai, m4);
        arches.setColorAt(ai, rockPalette[ai % rockPalette.length]);
        archPlaced.push([x, z]);
        ai++;
      } else if (n.y < 0.91 && h > 10 && fi < finMax && rnd() < 0.24) {
        const sc = 0.65 + rnd() * 1.15;
        q.setFromEuler(eul.set((rnd() - 0.5) * 0.16, rnd() * 6.28, (rnd() - 0.5) * 0.18));
        m4.compose(p.set(x, h - 0.5, z), q, s.set(sc, sc * (0.85 + rnd() * 0.55), sc));
        monoliths.setMatrixAt(fi, m4);
        monoliths.setColorAt(fi, rockPalette[fi % rockPalette.length]);
        fi++;
      } else if (n.y < 0.9 && ri < rockMax) {
        const sc = 0.65 + rnd() * 2.35;
        q.setFromEuler(eul.set(rnd() * 3, rnd() * 3, rnd() * 3));
        m4.compose(p.set(x, h, z), q, s.set(sc, sc * 0.68, sc));
        rocks.setMatrixAt(ri++, m4);
      }
    }

    umbTrunks.count = ui; umbLeaves.count = ui;
    cypTrunks.count = ci; cypLeaves.count = ci;
    palmTrunks.count = pi; palmCrowns.count = pi;
    rocks.count = ri; monoliths.count = fi; arches.count = ai;

    for (const im of [umbTrunks, umbLeaves, cypTrunks, cypLeaves, palmTrunks, palmCrowns, rocks, monoliths, arches]) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.castShadow = im !== rocks && im !== palmTrunks && im !== palmCrowns;
      im.receiveShadow = true;
      this.scene.add(im);
    }
  }

  private buildClouds() {
    const rnd = mulberry32(7331);
    const clusterCount = 28;
    const maxPuffs = clusterCount * 8;
    const puffGeo = new THREE.SphereGeometry(1, 14, 10);
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xe6eef8,
      emissiveIntensity: 0.26,
      roughness: 0.96,
      metalness: 0,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
    });
    const clouds = new THREE.InstancedMesh(puffGeo, cloudMat, maxPuffs);
    const centers: { x: number; z: number }[] = [];
    let tries = 0;
    while (centers.length < clusterCount && tries++ < 600) {
      const x = (rnd() * 2 - 1) * 1600;
      const z = (rnd() * 2 - 1) * 1600;
      const minSep = tries < 250 ? 320 : 180;
      if (centers.some((c) => Math.hypot(c.x - x, c.z - z) < minSep)) continue;
      centers.push({ x, z });
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const eul = new THREE.Euler();
    const colWhite = new THREE.Color(0xffffff);
    const colCream = new THREE.Color(0xf4ead8);
    const colTint = new THREE.Color();
    let idx = 0;
    for (const c of centers) {
      const cy = 260 + rnd() * 160; // y = 260..420
      const yaw = rnd() * Math.PI * 2;
      const cos = Math.cos(yaw), sin = Math.sin(yaw);
      const baseR = 22 + rnd() * 15;
      const lobes = 6 + Math.floor(rnd() * 3); // 6..8 stylized puffs per cluster
      for (let i = 0; i < lobes && idx < maxPuffs; i++) {
        let lx = 0, ly = 0, lz = 0, rx = baseR, ry = baseR * 0.56, rz = baseR * 0.88, creamMix = 0.15;
        if (i === 0) {
          ly = baseR * 0.22;
          rx = baseR * 1.15; ry = baseR * 0.66; rz = baseR * 0.95;
          creamMix = 0.05;
        } else if (i <= 2) {
          const side = i === 1 ? -1 : 1;
          lx = side * baseR * (0.85 + rnd() * 0.35);
          lz = (rnd() - 0.5) * baseR * 0.5;
          ly = -baseR * 0.04 + rnd() * baseR * 0.14;
          const sc = 0.72 + rnd() * 0.22;
          rx = baseR * sc * 1.15; ry = baseR * sc * 0.55; rz = baseR * sc * 0.95;
          creamMix = 0.35;
        } else {
          const a = ((i - 3) / Math.max(1, lobes - 3)) * Math.PI * 2 + rnd() * 0.7;
          const dist = baseR * (0.7 + rnd() * 0.85);
          lx = Math.cos(a) * dist * 1.25;
          lz = Math.sin(a) * dist * 0.85;
          ly = (rnd() - 0.55) * baseR * 0.26;
          const sc = 0.5 + rnd() * 0.35;
          rx = baseR * sc * 1.1; ry = baseR * sc * 0.52; rz = baseR * sc;
          creamMix = ly < 0 ? 0.75 : 0.25;
        }
        const wx = c.x + lx * cos + lz * sin;
        const wz = c.z - lx * sin + lz * cos;
        q.setFromEuler(eul.set((rnd() - 0.5) * 0.25, yaw + rnd() * 1.2, (rnd() - 0.5) * 0.25));
        m4.compose(p.set(wx, cy + ly, wz), q, s.set(rx, ry, rz));
        clouds.setMatrixAt(idx, m4);
        colTint.copy(colWhite).lerp(colCream, creamMix);
        clouds.setColorAt(idx, colTint);
        idx++;
      }
    }
    clouds.count = idx;
    clouds.instanceMatrix.needsUpdate = true;
    if (clouds.instanceColor) clouds.instanceColor.needsUpdate = true;
    clouds.computeBoundingSphere();
    this.scene.add(clouds);
  }

  // ---------------------------------------------------------------- collectibles
  private buildShards(): Shard[] {
    const geo = new THREE.OctahedronGeometry(0.6, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x5ff0ff, emissive: 0x22c8ff, emissiveIntensity: 2.2, roughness: 0.2 });
    return SHARDS.map(([x, z, off]) => {
      const g = this.phys.ground(x, z, 400);
      const pos = new THREE.Vector3(x, Math.max(g.h, WATER_LEVEL) + off, z);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      this.scene.add(mesh);
      const halo = new THREE.Mesh(new THREE.SphereGeometry(1.4, 12, 8), new THREE.MeshBasicMaterial({ color: 0x5ff0ff, transparent: true, opacity: 0.18, depthWrite: false }));
      mesh.add(halo);
      return { mesh, pos, taken: false };
    });
  }
}
