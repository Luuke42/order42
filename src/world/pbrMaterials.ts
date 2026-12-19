import * as THREE from 'three';

/**
 * Shared globally-cached procedural PBR texture & material library.
 * - Zero external network fetches; deterministic seeded synthesis.
 * - Auto-tiered by device class (desktop: 512px albedo+normal+roughness, mobile/ultralow: 256px albedo+normal).
 * - Textures are tagged `userData.sharedPbrSingleton = true` so per-mesh disposal never evicts shared maps.
 */

export type PbrSurfacePreset =
  | 'imperialSteel'
  | 'imperialDarkSteel'
  | 'republicArmor'
  | 'cisMetal'
  | 'templeGold'
  | 'agedBronze'
  | 'jediMarble'
  | 'sandstoneAshlar'
  | 'weatheredPlaster'
  | 'sithObsidian'
  | 'darkBasalt'
  | 'kyberCrystal'
  | 'ferrocrete'
  | 'landingPadDeck'
  | 'cityTowerSteel'
  | 'cityTowerWarm'
  | 'bridgeTruss'
  | 'canvasWeave'
  | 'weatheredTimber'
  | 'leatherWrap'
  | 'jediCloth'
  | 'forceMandalaPaving';

export type PbrQualityTier = 'desktop' | 'mobile' | 'ultralow';

export interface PbrMapSet {
  map: THREE.Texture;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
}

export interface PbrApplyOptions {
  repeatX?: number;
  repeatY?: number;
  normalScale?: number;
}

let _qualityOverride: PbrQualityTier | null = null;
const _baseMapCache = new Map<string, PbrMapSet>();
const _repeatMapCache = new Map<string, PbrMapSet>();
let _softGlowTex: THREE.Texture | null = null;

export function setPbrQualityTier(isMobile: boolean, ultraLow = false): void {
  const next: PbrQualityTier = ultraLow ? 'ultralow' : isMobile ? 'mobile' : 'desktop';
  _qualityOverride = next;
}

export function getPbrQualityTier(): PbrQualityTier {
  if (_qualityOverride) return _qualityOverride;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    if (window.matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 760) {
      return 'mobile';
    }
  }
  return 'desktop';
}

function tierSize(tier: PbrQualityTier, _isMandala = false): number {
  if (tier === 'ultralow' || tier === 'mobile') return 256;
  return 512;
}

function mulberry(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix: number, iy: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  let h = (px * 374761393 + py * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function periodicNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, period, seed);
  const b = hash2(ix + 1, iy, period, seed);
  const c = hash2(ix, iy + 1, period, seed);
  const d = hash2(ix + 1, iy + 1, period, seed);
  return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy;
}

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let per = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += periodicNoise(u, v, per, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    per *= 2;
  }
  return sum / Math.max(1e-6, norm);
}

function clampByte(n: number): number {
  return n <= 0 ? 0 : n >= 255 ? 255 : n | 0;
}

function markSingletonTex(tex: THREE.Texture, srgb: boolean, aniso: number): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = aniso;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.userData.sharedPbrSingleton = true;
  tex.needsUpdate = true;
  return tex;
}

function buildNormalTextureFromHeight(
  heightBuf: Float32Array,
  size: number,
  strength: number,
  aniso: number,
): THREE.DataTexture {
  const rgba = new Uint8Array(size * size * 4);
  const idx = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return wy * size + wx;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = heightBuf[idx(x - 1, y - 1)];
      const t = heightBuf[idx(x, y - 1)];
      const tr = heightBuf[idx(x + 1, y - 1)];
      const l = heightBuf[idx(x - 1, y)];
      const r = heightBuf[idx(x + 1, y)];
      const bl = heightBuf[idx(x - 1, y + 1)];
      const b = heightBuf[idx(x, y + 1)];
      const br = heightBuf[idx(x + 1, y + 1)];
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invL = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      const o = (y * size + x) * 4;
      rgba[o] = clampByte((nx * invL * 0.5 + 0.5) * 255);
      rgba[o + 1] = clampByte((ny * invL * 0.5 + 0.5) * 255);
      rgba[o + 2] = clampByte((nz * invL * 0.5 + 0.5) * 255);
      rgba[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat);
  markSingletonTex(tex, false, aniso);
  return tex;
}

function buildRoughTextureFromBuffer(
  roughBuf: Float32Array,
  size: number,
  aniso: number,
): THREE.DataTexture {
  const rgba = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = clampByte(roughBuf[i] * 255);
    const o = i * 4;
    rgba[o] = v;
    rgba[o + 1] = v;
    rgba[o + 2] = v;
    rgba[o + 3] = 255;
  }
  const tex = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat);
  markSingletonTex(tex, false, aniso);
  return tex;
}

function syncCanvasHeightIntoBuffers(
  heightCtx: CanvasRenderingContext2D,
  roughCtx: CanvasRenderingContext2D,
  heightBuf: Float32Array,
  roughBuf: Float32Array,
  size: number,
): void {
  const hData = heightCtx.getImageData(0, 0, size, size).data;
  const rData = roughCtx.getImageData(0, 0, size, size).data;
  for (let i = 0; i < size * size; i++) {
    heightBuf[i] = hData[i * 4] / 255;
    roughBuf[i] = rData[i * 4 + 1] / 255;
  }
}

interface PresetPaintContext {
  aCtx: CanvasRenderingContext2D;
  hCtx: CanvasRenderingContext2D;
  rCtx: CanvasRenderingContext2D;
  size: number;
  rnd: () => number;
}

function makeTriCanvas(size: number): {
  aCanvas: HTMLCanvasElement;
  hCanvas: HTMLCanvasElement;
  rCanvas: HTMLCanvasElement;
  aCtx: CanvasRenderingContext2D;
  hCtx: CanvasRenderingContext2D;
  rCtx: CanvasRenderingContext2D;
} {
  const mk = () => {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    return c;
  };
  const aCanvas = mk();
  const hCanvas = mk();
  const rCanvas = mk();
  return {
    aCanvas,
    hCanvas,
    rCanvas,
    aCtx: aCanvas.getContext('2d')!,
    hCtx: hCanvas.getContext('2d')!,
    rCtx: rCanvas.getContext('2d')!,
  };
}

function fillNoiseBase(
  ctx: PresetPaintContext,
  opts: {
    baseRgb: [number, number, number];
    ampRgb: [number, number, number];
    baseH: number;
    ampH: number;
    baseR: number;
    ampR: number;
    period: number;
    octaves: number;
    seed: number;
    streakX?: number;
    streakY?: number;
  },
): void {
  const { size, aCtx, hCtx, rCtx } = ctx;
  const aImg = aCtx.createImageData(size, size);
  const hImg = hCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const sx = opts.streakX ?? 1;
  const sy = opts.streakY ?? 1;
  for (let y = 0; y < size; y++) {
    const v = (y / size) * sy;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * sx;
      const n = periodicFbm(u, v, opts.period, opts.octaves, opts.seed);
      const d = n - 0.5;
      const o = (y * size + x) * 4;
      aImg.data[o] = clampByte(opts.baseRgb[0] + d * opts.ampRgb[0]);
      aImg.data[o + 1] = clampByte(opts.baseRgb[1] + d * opts.ampRgb[1]);
      aImg.data[o + 2] = clampByte(opts.baseRgb[2] + d * opts.ampRgb[2]);
      aImg.data[o + 3] = 255;

      const hv = clampByte((opts.baseH + d * opts.ampH) * 255);
      hImg.data[o] = hv;
      hImg.data[o + 1] = hv;
      hImg.data[o + 2] = hv;
      hImg.data[o + 3] = 255;

      const rv = clampByte((opts.baseR - d * opts.ampR) * 255);
      rImg.data[o] = rv;
      rImg.data[o + 1] = rv;
      rImg.data[o + 2] = rv;
      rImg.data[o + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  hCtx.putImageData(hImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
}

function drawWrappedStroke(
  ctx: CanvasRenderingContext2D,
  size: number,
  x: number,
  y: number,
  w: number,
  h: number,
  lineWidth: number,
  color: string,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  for (const ox of [-size, 0, size]) {
    for (const oy of [-size, 0, size]) {
      ctx.strokeRect(x + ox, y + oy, w, h);
    }
  }
}

function drawWrappedRect(
  ctx: CanvasRenderingContext2D,
  size: number,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
): void {
  ctx.fillStyle = color;
  for (const ox of [-size, 0, size]) {
    for (const oy of [-size, 0, size]) {
      ctx.fillRect(x + ox, y + oy, w, h);
    }
  }
}

function drawPanelGrid(
  p: PresetPaintContext,
  cols: number,
  rows: number,
  seed: number,
  cfg: {
    seamAlpha: number;
    bevelAlpha: number;
    rivets: boolean;
    toneJitter: number;
    seamH?: string;
    bevelH?: string;
    seamR?: string;
  },
): void {
  const { size, aCtx, hCtx, rCtx } = p;
  const rnd = mulberry(seed);
  const cw = size / cols;
  const ch = size / rows;
  const lw = Math.max(1.5, size * 0.006);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const px = c * cw;
      const py = r * ch;
      const tv = (rnd() - 0.5) * cfg.toneJitter;
      if (tv >= 0) {
        drawWrappedRect(aCtx, size, px, py, cw, ch, `rgba(255,255,255,${tv.toFixed(3)})`);
      } else {
        drawWrappedRect(aCtx, size, px, py, cw, ch, `rgba(0,0,0,${(-tv).toFixed(3)})`);
      }
      // Sub-panel split for Star Wars asymmetric Star Destroyer hull look
      if (rnd() > 0.38) {
        const sx = px + cw * (0.35 + rnd() * 0.3);
        drawWrappedRect(aCtx, size, sx, py, lw * 0.85, ch, `rgba(12,16,22,${(cfg.seamAlpha * 0.72).toFixed(3)})`);
        drawWrappedRect(hCtx, size, sx, py, lw * 0.9, ch, cfg.seamH ?? 'rgba(40,40,40,0.85)');
      }
      // Seam groove
      drawWrappedStroke(aCtx, size, px, py, cw, ch, lw, `rgba(10,14,18,${cfg.seamAlpha.toFixed(3)})`);
      drawWrappedStroke(hCtx, size, px, py, cw, ch, lw * 1.15, cfg.seamH ?? 'rgba(36,36,36,0.9)');
      drawWrappedStroke(rCtx, size, px, py, cw, ch, lw * 1.2, cfg.seamR ?? 'rgba(224,224,224,0.85)');
      // Top/left edge highlight bevel
      drawWrappedStroke(
        aCtx,
        size,
        px + lw,
        py + lw,
        cw - lw * 2,
        ch - lw * 2,
        Math.max(1, lw * 0.65),
        `rgba(255,255,255,${cfg.bevelAlpha.toFixed(3)})`,
      );
      drawWrappedStroke(
        hCtx,
        size,
        px + lw,
        py + lw,
        cw - lw * 2,
        ch - lw * 2,
        Math.max(1, lw * 0.7),
        cfg.bevelH ?? 'rgba(220,220,220,0.65)',
      );

      if (cfg.rivets) {
        const pad = Math.max(4, size * 0.022);
        const rad = Math.max(1.2, size * 0.0055);
        for (const [rx, ry] of [
          [px + pad, py + pad],
          [px + cw - pad, py + pad],
          [px + pad, py + ch - pad],
          [px + cw - pad, py + ch - pad],
        ]) {
          aCtx.fillStyle = 'rgba(24,28,34,0.52)';
          aCtx.beginPath();
          aCtx.arc(rx, ry, rad, 0, Math.PI * 2);
          aCtx.fill();
          hCtx.fillStyle = 'rgba(245,245,245,0.9)';
          hCtx.beginPath();
          hCtx.arc(rx, ry, rad, 0, Math.PI * 2);
          hCtx.fill();
        }
      }
    }
  }
}

function drawAshlarMasonry(
  p: PresetPaintContext,
  cols: number,
  rows: number,
  seed: number,
  cfg: {
    mortarRgb: string;
    highlightAlpha: number;
    toneJitter: number;
    mossAlpha?: number;
    mossTint?: string;
    cracks?: number;
  },
): void {
  const { size, aCtx, hCtx, rCtx } = p;
  const rnd = mulberry(seed);
  const cw = size / cols;
  const ch = size / rows;
  const lw = Math.max(1.8, size * 0.0085);

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (cw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const px = c * cw + offset;
      const py = r * ch;
      const tv = (rnd() - 0.5) * cfg.toneJitter;
      aCtx.fillStyle = tv >= 0 ? `rgba(255,252,244,${tv.toFixed(3)})` : `rgba(28,24,20,${(-tv).toFixed(3)})`;
      aCtx.fillRect(px, py, cw, ch);

      // Subtle stone block height variation
      const hv = Math.round(135 + (rnd() - 0.5) * 32);
      hCtx.fillStyle = `rgba(${hv},${hv},${hv},0.35)`;
      hCtx.fillRect(px + lw, py + lw, cw - lw * 2, ch - lw * 2);

      // Chiselled top edge bevel
      aCtx.fillStyle = `rgba(255,255,255,${cfg.highlightAlpha.toFixed(3)})`;
      aCtx.fillRect(px + lw, py + lw * 0.6, cw - lw * 2, Math.max(1.5, lw * 0.65));
      hCtx.fillStyle = 'rgba(225,225,225,0.55)';
      hCtx.fillRect(px + lw, py + lw * 0.6, cw - lw * 2, Math.max(1.5, lw * 0.7));

      // Recessed mortar joint
      aCtx.strokeStyle = cfg.mortarRgb;
      aCtx.lineWidth = lw;
      aCtx.strokeRect(px, py, cw, ch);

      hCtx.strokeStyle = 'rgba(35,35,35,0.92)';
      hCtx.lineWidth = lw * 1.35;
      hCtx.strokeRect(px, py, cw, ch);

      rCtx.strokeStyle = 'rgba(240,240,240,0.9)';
      rCtx.lineWidth = lw * 1.4;
      rCtx.strokeRect(px, py, cw, ch);
    }
  }

  // Mossy joint weathering
  if (cfg.mossAlpha && cfg.mossAlpha > 0) {
    for (let i = 0; i < 42; i++) {
      const mx = rnd() * size;
      const my = Math.floor(rnd() * rows) * ch + (rnd() - 0.5) * lw * 3;
      const rx = size * (0.04 + rnd() * 0.08);
      const ry = size * (0.014 + rnd() * 0.025);
      drawWrappedRect(aCtx, size, mx, my, rx, ry, cfg.mossTint ?? `rgba(82,98,58,${(cfg.mossAlpha * (0.4 + rnd() * 0.6)).toFixed(3)})`);
      drawWrappedRect(rCtx, size, mx, my, rx, ry, 'rgba(235,235,235,0.6)');
    }
  }

  // Hairline stone fissures
  const crackCount = cfg.cracks ?? 0;
  for (let i = 0; i < crackCount; i++) {
    let cx = rnd() * size;
    let cy = rnd() * size;
    aCtx.strokeStyle = 'rgba(26,24,22,0.45)';
    aCtx.lineWidth = Math.max(1, size * 0.0025);
    hCtx.strokeStyle = 'rgba(42,42,42,0.75)';
    hCtx.lineWidth = Math.max(1, size * 0.003);
    aCtx.beginPath();
    hCtx.beginPath();
    aCtx.moveTo(cx, cy);
    hCtx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (rnd() - 0.5) * size * 0.14;
      cy += (rnd() - 0.35) * size * 0.12;
      aCtx.lineTo(cx, cy);
      hCtx.lineTo(cx, cy);
    }
    aCtx.stroke();
    hCtx.stroke();
  }
}

function drawScratches(p: PresetPaintContext, count: number, darkAlpha: number, brightAlpha: number): void {
  const { size, aCtx, hCtx, rCtx, rnd } = p;
  for (let i = 0; i < count; i++) {
    const x1 = rnd() * size;
    const y1 = rnd() * size;
    const ang = rnd() * Math.PI * 2;
    const len = size * (0.04 + rnd() * 0.16);
    const x2 = x1 + Math.cos(ang) * len;
    const y2 = y1 + Math.sin(ang) * len;
    const col = i % 3 === 0 ? `rgba(255,255,255,${brightAlpha})` : `rgba(18,22,26,${darkAlpha})`;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        aCtx.strokeStyle = col;
        aCtx.lineWidth = Math.max(0.9, size * 0.0022);
        aCtx.beginPath();
        aCtx.moveTo(x1 + ox, y1 + oy);
        aCtx.lineTo(x2 + ox, y2 + oy);
        aCtx.stroke();

        hCtx.strokeStyle = 'rgba(70,70,70,0.45)';
        hCtx.lineWidth = Math.max(0.9, size * 0.0022);
        hCtx.beginPath();
        hCtx.moveTo(x1 + ox, y1 + oy);
        hCtx.lineTo(x2 + ox, y2 + oy);
        hCtx.stroke();

        rCtx.strokeStyle = 'rgba(95,95,95,0.45)';
        rCtx.lineWidth = Math.max(1, size * 0.0025);
        rCtx.beginPath();
        rCtx.moveTo(x1 + ox, y1 + oy);
        rCtx.lineTo(x2 + ox, y2 + oy);
        rCtx.stroke();
      }
    }
  }
}

function paintPreset(preset: PbrSurfacePreset, size: number): {
  aCanvas: HTMLCanvasElement;
  heightBuf: Float32Array;
  roughBuf: Float32Array;
  normalStrength: number;
} {
  const { aCanvas, aCtx, hCtx, rCtx } = makeTriCanvas(size);
  const p: PresetPaintContext = { aCtx, hCtx, rCtx, size, rnd: mulberry(preset.length * 997 + 1337) };
  let normalStrength = 2.6;

  switch (preset) {
    case 'imperialSteel':
      fillNoiseBase(p, {
        baseRgb: [194, 198, 204],
        ampRgb: [36, 36, 38],
        baseH: 0.56,
        ampH: 0.16,
        baseR: 0.44,
        ampR: 0.18,
        period: 6,
        octaves: 4,
        seed: 101,
        streakX: 1,
        streakY: 4,
      });
      drawPanelGrid(p, 4, 4, 211, { seamAlpha: 0.44, bevelAlpha: 0.16, rivets: true, toneJitter: 0.12 });
      drawScratches(p, 28, 0.18, 0.16);
      normalStrength = 2.8;
      break;

    case 'imperialDarkSteel':
      fillNoiseBase(p, {
        baseRgb: [162, 168, 176],
        ampRgb: [32, 32, 34],
        baseH: 0.56,
        ampH: 0.18,
        baseR: 0.48,
        ampR: 0.2,
        period: 6,
        octaves: 4,
        seed: 131,
        streakX: 1,
        streakY: 3,
      });
      drawPanelGrid(p, 3, 4, 223, { seamAlpha: 0.52, bevelAlpha: 0.14, rivets: true, toneJitter: 0.14 });
      drawScratches(p, 32, 0.22, 0.14);
      normalStrength = 3.1;
      break;

    case 'republicArmor':
      fillNoiseBase(p, {
        baseRgb: [224, 224, 220],
        ampRgb: [24, 24, 26],
        baseH: 0.58,
        ampH: 0.14,
        baseR: 0.42,
        ampR: 0.18,
        period: 5,
        octaves: 4,
        seed: 157,
      });
      drawPanelGrid(p, 3, 3, 317, { seamAlpha: 0.34, bevelAlpha: 0.2, rivets: false, toneJitter: 0.08 });
      drawScratches(p, 24, 0.2, 0.2);
      normalStrength = 2.4;
      break;

    case 'cisMetal':
      fillNoiseBase(p, {
        baseRgb: [176, 168, 158],
        ampRgb: [34, 30, 28],
        baseH: 0.55,
        ampH: 0.2,
        baseR: 0.5,
        ampR: 0.2,
        period: 6,
        octaves: 4,
        seed: 181,
        streakX: 3,
        streakY: 1,
      });
      drawPanelGrid(p, 4, 3, 409, { seamAlpha: 0.46, bevelAlpha: 0.14, rivets: true, toneJitter: 0.16 });
      drawScratches(p, 26, 0.22, 0.14);
      normalStrength = 2.9;
      break;

    case 'templeGold':
      fillNoiseBase(p, {
        baseRgb: [222, 186, 108],
        ampRgb: [28, 24, 18],
        baseH: 0.58,
        ampH: 0.14,
        baseR: 0.32,
        ampR: 0.14,
        period: 8,
        octaves: 4,
        seed: 241,
        streakX: 1,
        streakY: 6,
      });
      // Intricate Jedi reliquary filigree frieze bands & hammered border insets
      for (const frac of [0.12, 0.5, 0.88]) {
        const py = frac * size;
        const bh = size * 0.045;
        drawWrappedRect(aCtx, size, 0, py - bh * 0.5, size, bh, 'rgba(92,64,22,0.45)');
        drawWrappedRect(hCtx, size, 0, py - bh * 0.5, size, bh, 'rgba(72,72,72,0.85)');
        drawWrappedRect(rCtx, size, 0, py - bh * 0.5, size, bh, 'rgba(185,185,185,0.75)');
        const bandSteps = 12;
        for (let b = 0; b < bandSteps; b++) {
          const bx = (b / bandSteps) * size;
          drawWrappedRect(aCtx, size, bx + size * 0.012, py - bh * 0.28, size / bandSteps - size * 0.024, bh * 0.56, 'rgba(255,232,162,0.52)');
          drawWrappedRect(hCtx, size, bx + size * 0.012, py - bh * 0.28, size / bandSteps - size * 0.024, bh * 0.56, 'rgba(225,225,225,0.8)');
        }
      }
      drawPanelGrid(p, 4, 2, 503, { seamAlpha: 0.28, bevelAlpha: 0.18, rivets: false, toneJitter: 0.08 });
      drawScratches(p, 16, 0.12, 0.16);
      normalStrength = 2.8;
      break;

    case 'agedBronze':
      fillNoiseBase(p, {
        baseRgb: [164, 134, 92],
        ampRgb: [36, 30, 24],
        baseH: 0.54,
        ampH: 0.2,
        baseR: 0.44,
        ampR: 0.2,
        period: 6,
        octaves: 4,
        seed: 277,
        streakX: 1,
        streakY: 4,
      });
      drawPanelGrid(p, 3, 3, 557, { seamAlpha: 0.42, bevelAlpha: 0.14, rivets: true, toneJitter: 0.12 });
      drawScratches(p, 24, 0.18, 0.12);
      normalStrength = 3.0;
      break;

    case 'jediMarble':
      fillNoiseBase(p, {
        baseRgb: [212, 207, 196],
        ampRgb: [34, 34, 32],
        baseH: 0.56,
        ampH: 0.22,
        baseR: 0.72,
        ampR: 0.22,
        period: 5,
        octaves: 5,
        seed: 311,
      });
      // Soft mineral veining
      for (let i = 0; i < 16; i++) {
        let vx = p.rnd() * size;
        let vy = p.rnd() * size;
        aCtx.strokeStyle = i % 2 === 0 ? 'rgba(138,134,124,0.22)' : 'rgba(246,244,238,0.26)';
        aCtx.lineWidth = Math.max(1, size * (0.002 + p.rnd() * 0.004));
        aCtx.beginPath();
        aCtx.moveTo(vx, vy);
        for (let s = 0; s < 6; s++) {
          vx += (p.rnd() - 0.35) * size * 0.15;
          vy += (p.rnd() - 0.5) * size * 0.1;
          aCtx.lineTo(vx, vy);
        }
        aCtx.stroke();
      }
      drawAshlarMasonry(p, 3, 4, 601, {
        mortarRgb: 'rgba(64,62,56,0.52)',
        highlightAlpha: 0.16,
        toneJitter: 0.1,
        mossAlpha: 0.2,
        mossTint: 'rgba(92,108,74,0.22)',
        cracks: 6,
      });
      normalStrength = 3.2;
      break;

    case 'sandstoneAshlar':
      fillNoiseBase(p, {
        baseRgb: [210, 186, 152],
        ampRgb: [40, 36, 30],
        baseH: 0.54,
        ampH: 0.26,
        baseR: 0.86,
        ampR: 0.14,
        period: 6,
        octaves: 5,
        seed: 349,
        streakX: 1,
        streakY: 2.2,
      });
      drawAshlarMasonry(p, 3, 4, 643, {
        mortarRgb: 'rgba(72,56,42,0.58)',
        highlightAlpha: 0.14,
        toneJitter: 0.12,
        cracks: 7,
      });
      normalStrength = 3.6;
      break;

    case 'weatheredPlaster':
      fillNoiseBase(p, {
        baseRgb: [218, 206, 184],
        ampRgb: [32, 30, 26],
        baseH: 0.54,
        ampH: 0.24,
        baseR: 0.88,
        ampR: 0.1,
        period: 7,
        octaves: 5,
        seed: 389,
      });
      drawScratches(p, 14, 0.08, 0.08);
      normalStrength = 2.4;
      break;

    case 'sithObsidian':
      fillNoiseBase(p, {
        baseRgb: [122, 118, 134],
        ampRgb: [38, 34, 42],
        baseH: 0.55,
        ampH: 0.28,
        baseR: 0.34,
        ampR: 0.22,
        period: 6,
        octaves: 5,
        seed: 421,
      });
      drawAshlarMasonry(p, 2, 4, 709, {
        mortarRgb: 'rgba(12,10,18,0.75)',
        highlightAlpha: 0.12,
        toneJitter: 0.18,
        cracks: 10,
      });
      // Subtle Sith geometric chevron inlays
      for (let r = 0; r < 2; r++) {
        const cy = (r + 0.5) * (size * 0.5);
        drawWrappedStroke(aCtx, size, size * 0.08, cy - size * 0.08, size * 0.84, size * 0.16, Math.max(1.5, size * 0.005), 'rgba(204,54,78,0.22)');
        drawWrappedStroke(hCtx, size, size * 0.08, cy - size * 0.08, size * 0.84, size * 0.16, Math.max(1.5, size * 0.006), 'rgba(42,42,42,0.8)');
      }
      normalStrength = 3.8;
      break;

    case 'darkBasalt':
      fillNoiseBase(p, {
        baseRgb: [152, 150, 148],
        ampRgb: [56, 54, 52],
        baseH: 0.52,
        ampH: 0.42,
        baseR: 0.84,
        ampR: 0.16,
        period: 5,
        octaves: 5,
        seed: 463,
        streakX: 1,
        streakY: 2.5,
      });
      drawScratches(p, 22, 0.24, 0.1);
      normalStrength = 4.2;
      break;

    case 'kyberCrystal':
      fillNoiseBase(p, {
        baseRgb: [208, 228, 244],
        ampRgb: [46, 38, 28],
        baseH: 0.52,
        ampH: 0.38,
        baseR: 0.18,
        ampR: 0.14,
        period: 5,
        octaves: 4,
        seed: 509,
        streakX: 2.6,
        streakY: 0.8,
      });
      // Sharp angular crystal cleavage planes & glowing internal veins
      for (let i = 0; i < 24; i++) {
        const x1 = p.rnd() * size;
        const y1 = p.rnd() * size;
        const w = size * (0.08 + p.rnd() * 0.22);
        const h = size * (0.14 + p.rnd() * 0.32);
        const lit = i % 2 === 0;
        drawWrappedRect(aCtx, size, x1, y1, w, h, lit ? 'rgba(255,255,255,0.16)' : 'rgba(28,48,68,0.16)');
        drawWrappedRect(hCtx, size, x1, y1, w, h, lit ? 'rgba(220,220,220,0.42)' : 'rgba(70,70,70,0.42)');
        drawWrappedRect(rCtx, size, x1, y1, w, h, lit ? 'rgba(28,28,28,0.45)' : 'rgba(84,84,84,0.45)');
      }
      drawScratches(p, 28, 0.22, 0.34);
      normalStrength = 4.0;
      break;

    case 'ferrocrete':
      fillNoiseBase(p, {
        baseRgb: [182, 182, 178],
        ampRgb: [36, 36, 34],
        baseH: 0.54,
        ampH: 0.24,
        baseR: 0.86,
        ampR: 0.12,
        period: 8,
        octaves: 5,
        seed: 547,
      });
      drawPanelGrid(p, 4, 4, 787, { seamAlpha: 0.36, bevelAlpha: 0.1, rivets: false, toneJitter: 0.08 });
      normalStrength = 2.8;
      break;

    case 'landingPadDeck':
      fillNoiseBase(p, {
        baseRgb: [164, 170, 178],
        ampRgb: [32, 32, 34],
        baseH: 0.54,
        ampH: 0.22,
        baseR: 0.56,
        ampR: 0.18,
        period: 6,
        octaves: 4,
        seed: 593,
      });
      drawPanelGrid(p, 4, 4, 823, { seamAlpha: 0.5, bevelAlpha: 0.16, rivets: true, toneJitter: 0.1 });
      // Tactile deck traction ribs
      for (let g = 0; g < 16; g++) {
        const y = (g + 0.5) * (size / 16);
        drawWrappedRect(hCtx, size, 0, y, size, Math.max(1, size * 0.004), 'rgba(215,215,215,0.28)');
      }
      drawScratches(p, 26, 0.24, 0.16);
      normalStrength = 3.2;
      break;

    case 'cityTowerSteel':
      fillNoiseBase(p, {
        baseRgb: [168, 176, 188],
        ampRgb: [34, 34, 36],
        baseH: 0.54,
        ampH: 0.18,
        baseR: 0.44,
        ampR: 0.22,
        period: 5,
        octaves: 4,
        seed: 631,
      });
      drawPanelGrid(p, 4, 8, 863, { seamAlpha: 0.48, bevelAlpha: 0.15, rivets: false, toneJitter: 0.14 });
      // Recessed floor louver bands
      for (let r = 0; r < 8; r++) {
        const fy = r * (size / 8) + (size / 8) * 0.35;
        const fh = (size / 8) * 0.3;
        drawWrappedRect(aCtx, size, 0, fy, size, fh, 'rgba(22,30,42,0.36)');
        drawWrappedRect(hCtx, size, 0, fy, size, fh, 'rgba(54,54,54,0.82)');
        drawWrappedRect(rCtx, size, 0, fy, size, fh, 'rgba(52,52,52,0.8)');
      }
      normalStrength = 3.0;
      break;

    case 'cityTowerWarm':
      fillNoiseBase(p, {
        baseRgb: [192, 182, 168],
        ampRgb: [32, 30, 28],
        baseH: 0.54,
        ampH: 0.18,
        baseR: 0.56,
        ampR: 0.2,
        period: 5,
        octaves: 4,
        seed: 673,
      });
      drawPanelGrid(p, 4, 6, 907, { seamAlpha: 0.42, bevelAlpha: 0.14, rivets: false, toneJitter: 0.12 });
      for (let r = 0; r < 6; r++) {
        const fy = r * (size / 6) + (size / 6) * 0.34;
        const fh = (size / 6) * 0.28;
        drawWrappedRect(aCtx, size, 0, fy, size, fh, 'rgba(42,38,34,0.32)');
        drawWrappedRect(hCtx, size, 0, fy, size, fh, 'rgba(60,60,60,0.8)');
        drawWrappedRect(rCtx, size, 0, fy, size, fh, 'rgba(64,64,64,0.75)');
      }
      normalStrength = 2.9;
      break;

    case 'bridgeTruss':
      fillNoiseBase(p, {
        baseRgb: [158, 166, 174],
        ampRgb: [34, 34, 34],
        baseH: 0.54,
        ampH: 0.2,
        baseR: 0.52,
        ampR: 0.2,
        period: 6,
        octaves: 4,
        seed: 719,
      });
      drawPanelGrid(p, 4, 4, 941, { seamAlpha: 0.54, bevelAlpha: 0.18, rivets: true, toneJitter: 0.12 });
      // Diagonal structural truss gussets
      aCtx.strokeStyle = 'rgba(20,24,28,0.45)';
      aCtx.lineWidth = Math.max(2, size * 0.014);
      hCtx.strokeStyle = 'rgba(210,210,210,0.7)';
      hCtx.lineWidth = Math.max(2, size * 0.014);
      for (let i = -size; i < size * 2; i += size * 0.5) {
        aCtx.beginPath();
        aCtx.moveTo(i, 0);
        aCtx.lineTo(i + size * 0.5, size);
        aCtx.moveTo(i + size * 0.5, 0);
        aCtx.lineTo(i, size);
        aCtx.stroke();
        hCtx.beginPath();
        hCtx.moveTo(i, 0);
        hCtx.lineTo(i + size * 0.5, size);
        hCtx.stroke();
      }
      normalStrength = 3.4;
      break;

    case 'canvasWeave':
      fillNoiseBase(p, {
        baseRgb: [198, 192, 176],
        ampRgb: [32, 30, 26],
        baseH: 0.52,
        ampH: 0.22,
        baseR: 0.9,
        ampR: 0.08,
        period: 6,
        octaves: 4,
        seed: 757,
      });
      {
        const step = Math.max(3, Math.round(size / 48));
        for (let y = 0; y < size; y += step) {
          aCtx.fillStyle = (y / step) % 2 === 0 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.09)';
          aCtx.fillRect(0, y, size, Math.max(1, step * 0.45));
          hCtx.fillStyle = (y / step) % 2 === 0 ? 'rgba(180,180,180,0.35)' : 'rgba(90,90,90,0.35)';
          hCtx.fillRect(0, y, size, Math.max(1, step * 0.45));
        }
        for (let x = 0; x < size; x += step) {
          aCtx.fillStyle = (x / step) % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)';
          aCtx.fillRect(x, 0, Math.max(1, step * 0.45), size);
          hCtx.fillStyle = (x / step) % 2 === 0 ? 'rgba(175,175,175,0.32)' : 'rgba(95,95,95,0.32)';
          hCtx.fillRect(x, 0, Math.max(1, step * 0.45), size);
        }
      }
      normalStrength = 2.6;
      break;

    case 'weatheredTimber':
      fillNoiseBase(p, {
        baseRgb: [164, 134, 102],
        ampRgb: [40, 34, 26],
        baseH: 0.54,
        ampH: 0.24,
        baseR: 0.86,
        ampR: 0.12,
        period: 6,
        octaves: 5,
        seed: 797,
        streakX: 4,
        streakY: 0.5,
      });
      {
        const planks = 4;
        const pw = size / planks;
        const lw = Math.max(1.8, size * 0.008);
        for (let i = 0; i < planks; i++) {
          const px = i * pw;
          drawWrappedRect(aCtx, size, px, 0, lw, size, 'rgba(26,18,12,0.52)');
          drawWrappedRect(hCtx, size, px, 0, lw * 1.2, size, 'rgba(34,34,34,0.9)');
          drawWrappedRect(rCtx, size, px, 0, lw * 1.2, size, 'rgba(236,236,236,0.9)');
        }
      }
      normalStrength = 3.2;
      break;

    case 'leatherWrap':
      fillNoiseBase(p, {
        baseRgb: [152, 118, 92],
        ampRgb: [36, 28, 24],
        baseH: 0.54,
        ampH: 0.28,
        baseR: 0.72,
        ampR: 0.18,
        period: 12,
        octaves: 4,
        seed: 839,
      });
      drawPanelGrid(p, 2, 6, 977, { seamAlpha: 0.34, bevelAlpha: 0.12, rivets: false, toneJitter: 0.08 });
      drawScratches(p, 18, 0.18, 0.1);
      normalStrength = 2.8;
      break;

    case 'jediCloth':
      fillNoiseBase(p, {
        baseRgb: [188, 174, 152],
        ampRgb: [30, 28, 26],
        baseH: 0.52,
        ampH: 0.2,
        baseR: 0.9,
        ampR: 0.08,
        period: 8,
        octaves: 4,
        seed: 883,
      });
      {
        const step = Math.max(2, Math.round(size / 64));
        for (let y = 0; y < size; y += step) {
          aCtx.fillStyle = (y / step) % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.07)';
          aCtx.fillRect(0, y, size, 1);
          hCtx.fillStyle = (y / step) % 2 === 0 ? 'rgba(170,170,170,0.28)' : 'rgba(100,100,100,0.28)';
          hCtx.fillRect(0, y, size, 1);
        }
      }
      normalStrength = 2.2;
      break;

    case 'forceMandalaPaving': {
      fillNoiseBase(p, {
        baseRgb: [204, 198, 186],
        ampRgb: [28, 28, 26],
        baseH: 0.54,
        ampH: 0.2,
        baseR: 0.78,
        ampR: 0.18,
        period: 6,
        octaves: 5,
        seed: 929,
      });
      const cx = size * 0.5;
      const cy = size * 0.5;
      const ringFracs = [0.48, 0.39, 0.29, 0.18, 0.095];
      const lw = Math.max(1.5, size * 0.006);

      for (let ri = 0; ri < ringFracs.length; ri++) {
        const rad = size * ringFracs[ri];
        // Recessed stone joint ring
        aCtx.strokeStyle = 'rgba(44,42,38,0.58)';
        aCtx.lineWidth = lw * 1.4;
        aCtx.beginPath();
        aCtx.arc(cx, cy, rad, 0, Math.PI * 2);
        aCtx.stroke();

        hCtx.strokeStyle = 'rgba(38,38,38,0.9)';
        hCtx.lineWidth = lw * 1.5;
        hCtx.beginPath();
        hCtx.arc(cx, cy, rad, 0, Math.PI * 2);
        hCtx.stroke();

        rCtx.strokeStyle = 'rgba(230,230,230,0.9)';
        rCtx.lineWidth = lw * 1.5;
        rCtx.beginPath();
        rCtx.arc(cx, cy, rad, 0, Math.PI * 2);
        rCtx.stroke();

        // Inlaid brushed bronze / electrum sacred trim ring
        if (ri === 1 || ri === 3 || ri === 4) {
          const insetR = rad - lw * 1.6;
          aCtx.strokeStyle = 'rgba(196,158,82,0.78)';
          aCtx.lineWidth = lw * 1.1;
          aCtx.beginPath();
          aCtx.arc(cx, cy, insetR, 0, Math.PI * 2);
          aCtx.stroke();

          hCtx.strokeStyle = 'rgba(218,218,218,0.85)';
          hCtx.lineWidth = lw;
          hCtx.beginPath();
          hCtx.arc(cx, cy, insetR, 0, Math.PI * 2);
          hCtx.stroke();

          rCtx.strokeStyle = 'rgba(72,72,72,0.85)';
          rCtx.lineWidth = lw * 1.2;
          rCtx.beginPath();
          rCtx.arc(cx, cy, insetR, 0, Math.PI * 2);
          rCtx.stroke();
        }
      }

      // Radial ashlar paving joints & sacred star/compass spokes
      const segs = 12;
      for (let i = 0; i < segs; i++) {
        const ang = (i / segs) * Math.PI * 2;
        const innerR = size * (i % 2 === 0 ? 0.095 : 0.18);
        const outerR = size * 0.48;
        aCtx.strokeStyle = 'rgba(48,46,42,0.52)';
        aCtx.lineWidth = lw;
        aCtx.beginPath();
        aCtx.moveTo(cx + Math.cos(ang) * innerR, cy + Math.sin(ang) * innerR);
        aCtx.lineTo(cx + Math.cos(ang) * outerR, cy + Math.sin(ang) * outerR);
        aCtx.stroke();

        hCtx.strokeStyle = 'rgba(44,44,44,0.88)';
        hCtx.lineWidth = lw * 1.15;
        hCtx.beginPath();
        hCtx.moveTo(cx + Math.cos(ang) * innerR, cy + Math.sin(ang) * innerR);
        hCtx.lineTo(cx + Math.cos(ang) * outerR, cy + Math.sin(ang) * outerR);
        hCtx.stroke();
      }

      // Sacred 8-pointed Force star inlay in inner sanctum ring
      for (let k = 0; k < 2; k++) {
        const rot = k * (Math.PI / 4);
        aCtx.strokeStyle = 'rgba(196,158,82,0.72)';
        aCtx.lineWidth = lw * 0.95;
        hCtx.strokeStyle = 'rgba(215,215,215,0.8)';
        hCtx.lineWidth = lw * 0.95;
        aCtx.beginPath();
        hCtx.beginPath();
        for (let c = 0; c <= 4; c++) {
          const a = rot + (c * Math.PI) / 2;
          const x = cx + Math.cos(a) * size * 0.18;
          const y = cy + Math.sin(a) * size * 0.18;
          if (c === 0) {
            aCtx.moveTo(x, y);
            hCtx.moveTo(x, y);
          } else {
            aCtx.lineTo(x, y);
            hCtx.lineTo(x, y);
          }
        }
        aCtx.stroke();
        hCtx.stroke();
      }

      // Soft perimeter lichen / moss mottling near outer flagstones
      for (let m = 0; m < 44; m++) {
        const ang = p.rnd() * Math.PI * 2;
        const dist = size * (0.31 + p.rnd() * 0.17);
        const mx = cx + Math.cos(ang) * dist;
        const my = cy + Math.sin(ang) * dist;
        const mr = size * (0.012 + p.rnd() * 0.025);
        aCtx.fillStyle = `rgba(88,104,70,${(0.12 + p.rnd() * 0.18).toFixed(3)})`;
        aCtx.beginPath();
        aCtx.arc(mx, my, mr, 0, Math.PI * 2);
        aCtx.fill();
      }
      normalStrength = 3.4;
      break;
    }
  }

  const heightBuf = new Float32Array(size * size);
  const roughBuf = new Float32Array(size * size);
  syncCanvasHeightIntoBuffers(hCtx, rCtx, heightBuf, roughBuf, size);

  return { aCanvas, heightBuf, roughBuf, normalStrength };
}

export function getPbrMapSet(preset: PbrSurfacePreset, repeatX = 1, repeatY = 1): PbrMapSet {
  const tier = getPbrQualityTier();
  // Share the 256px albedo + normal singleton cache between mobile and ultralow so mode switches never duplicate VRAM.
  const cacheTier: PbrQualityTier = tier === 'desktop' ? 'desktop' : 'mobile';
  const baseKey = `${preset}:${cacheTier}`;
  let base = _baseMapCache.get(baseKey);
  if (!base) {
    const isMandala = preset === 'forceMandalaPaving';
    const size = tierSize(cacheTier, isMandala);
    const aniso = cacheTier === 'desktop' ? 8 : 4;
    const { aCanvas, heightBuf, roughBuf, normalStrength } = paintPreset(preset, size);

    const map = new THREE.CanvasTexture(aCanvas);
    markSingletonTex(map, true, aniso);

    const normalMap = buildNormalTextureFromHeight(heightBuf, size, normalStrength, aniso);
    const roughnessMap =
      cacheTier === 'desktop' ? buildRoughTextureFromBuffer(roughBuf, size, aniso) : null;

    base = { map, normalMap, roughnessMap };
    _baseMapCache.set(baseKey, base);
  }

  const rx = Math.round(repeatX * 10) / 10;
  const ry = Math.round(repeatY * 10) / 10;
  if (rx === 1 && ry === 1) return base;

  const repKey = `${baseKey}:${rx}x${ry}`;
  let rep = _repeatMapCache.get(repKey);
  if (!rep) {
    const cloneWithRepeat = (src: THREE.Texture | null): THREE.Texture | null => {
      if (!src) return null;
      const t = src.clone();
      t.source = src.source;
      t.repeat.set(rx, ry);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.userData.sharedPbrSingleton = true;
      t.needsUpdate = true;
      return t;
    };
    rep = {
      map: cloneWithRepeat(base.map)!,
      normalMap: cloneWithRepeat(base.normalMap),
      roughnessMap: cloneWithRepeat(base.roughnessMap),
    };
    _repeatMapCache.set(repKey, rep);
  }
  return rep;
}

export function applyPbrSurface<T extends THREE.MeshStandardMaterial>(
  mat: T,
  preset: PbrSurfacePreset,
  opts: PbrApplyOptions = {},
): T {
  const maps = getPbrMapSet(preset, opts.repeatX ?? 1, opts.repeatY ?? 1);
  if (!mat.map) mat.map = maps.map;
  if (!mat.normalMap && maps.normalMap) {
    mat.normalMap = maps.normalMap;
    const ns = opts.normalScale ?? 0.72;
    mat.normalScale.set(ns, ns);
  }
  if (!mat.roughnessMap && maps.roughnessMap) {
    mat.roughnessMap = maps.roughnessMap;
  }
  mat.needsUpdate = true;
  return mat;
}

export function createPbrMaterial(
  preset: PbrSurfacePreset,
  params: Omit<THREE.MeshStandardMaterialParameters, 'normalScale'> & PbrApplyOptions = {},
): THREE.MeshStandardMaterial {
  const { repeatX, repeatY, normalScale, ...stdParams } = params;
  const mat = new THREE.MeshStandardMaterial(stdParams);
  return applyPbrSurface(mat, preset, { repeatX, repeatY, normalScale });
}

export function getSoftGlowTexture(): THREE.Texture {
  if (_softGlowTex) return _softGlowTex;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size * 0.5;
  const grad = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.18, 'rgba(220,248,255,0.88)');
  grad.addColorStop(0.45, 'rgba(130,224,255,0.34)');
  grad.addColorStop(1.0, 'rgba(0,0,0,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.sharedPbrSingleton = true;
  tex.needsUpdate = true;
  _softGlowTex = tex;
  return tex;
}

export function createSoftGlowSprite(colorHex: number, scale = 1.6, opacity = 0.92): THREE.Sprite {
  const spr = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: getSoftGlowTexture(),
      color: colorHex,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  spr.scale.set(scale, scale, 1);
  return spr;
}
