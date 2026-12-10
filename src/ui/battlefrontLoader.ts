import type { Audio } from '../core/audio';

export type BattlefrontDestId =
  | 'coruscant'
  | 'hoth'
  | 'scarif'
  | 'kamino'
  | 'death_star'
  | 'order66'
  | 'meridian';

interface DestSpec {
  id: BattlefrontDestId;
  planet: string;
  region: string;
  location: string;
  coords: string;
  gx: number; // normalized 0..1 galaxy coordinates
  gy: number;
  px: number; // normalized -1..1 target offset on planet disc
  py: number;
  accent: string;
  planetHue: [string, string, string];
}

export const GALAXY_IMAGE = './assets/maps/galaxy.jpg';

/** Per-map orbital planet artwork (add new planets here as images are provided). */
export const PLANET_IMAGES: Partial<Record<BattlefrontDestId, string>> = {
  coruscant: './assets/maps/coruscant.jpg',
  hoth: './assets/maps/hoth.jpg',
  scarif: './assets/maps/scarif.jpg',
  kamino: './assets/maps/kamino.jpg',
  death_star: './assets/maps/death_star.jpg',
  order66: './assets/maps/coruscant.jpg',
};

const DESTS: Record<BattlefrontDestId, DestSpec> = {
  coruscant: {
    id: 'coruscant',
    planet: 'CORUSCANT',
    region: 'CORE WORLDS',
    location: 'HIGH ORBIT / CAPITAL FLEET LINE',
    coords: 'GRID L-09 / 00.00 N 00.00 E',
    gx: 0.49,
    gy: 0.45,
    px: 0.10,
    py: 0.14,
    accent: '#78d8ff',
    planetHue: ['#16263d', '#243c5c', '#e6a856'],
  },
  hoth: {
    id: 'hoth',
    planet: 'HOTH',
    region: 'OUTER RIM / ANOAT SECTOR',
    location: 'ECHO VALLEY / REBEL OUTPOST',
    coords: 'GRID K-18 / 64.12 N 18.44 W',
    gx: 0.28,
    gy: 0.71,
    px: -0.22,
    py: 0.06,
    accent: '#a8e4ff',
    planetHue: ['#223e5c', '#5e8fb8', '#d6ecff'],
  },
  scarif: {
    id: 'scarif',
    planet: 'SCARIF',
    region: 'OUTER RIM / ABRION SECTOR',
    location: 'CITADEL DATA TOWER / SECTOR 04',
    coords: 'GRID S-15 / 11.08 N 84.30 E',
    gx: 0.73,
    gy: 0.67,
    px: 0.04,
    py: 0.18,
    accent: '#5ce8dc',
    planetHue: ['#0e4a62', '#1d8ea2', '#42e0c8'],
  },
  kamino: {
    id: 'kamino',
    planet: 'KAMINO',
    region: 'WILD SPACE / RISHI MAZE',
    location: 'TIPOCA CITY / PLATFORM 09',
    coords: 'GRID S-15 / 04.42 S 112.10 E',
    gx: 0.80,
    gy: 0.56,
    px: 0.08,
    py: -0.18,
    accent: '#6cc8ff',
    planetHue: ['#0c2036', '#1b4768', '#5698c4'],
  },
  death_star: {
    id: 'death_star',
    planet: 'DEATH STAR',
    region: 'OUTER RIM / YAVIN SYSTEM',
    location: 'EQUATORIAL TRENCH / EXHAUST PORT',
    coords: 'GRID P-06 / BATTLE STATION ORBIT',
    gx: 0.61,
    gy: 0.25,
    px: -0.10,
    py: -0.06,
    accent: '#98d2ff',
    planetHue: ['#161c24', '#384654', '#8ea2b8'],
  },
  order66: {
    id: 'order66',
    planet: 'CORUSCANT / ICE MOON',
    region: 'CORE WORLDS / ORDER 66',
    location: 'JEDI TEMPLE / GRAND COURTYARD',
    coords: 'GRID L-09 / PRIORITY DIRECTIVE 66',
    gx: 0.49,
    gy: 0.45,
    px: -0.22,
    py: -0.14,
    accent: '#ff7a68',
    planetHue: ['#26141a', '#522428', '#d46448'],
  },
  meridian: {
    id: 'meridian',
    planet: 'MERIDIAN ISLE',
    region: 'MID RIM / OUTER SECTOR',
    location: 'OUTPOST PLAZA / GRAND TEMPLE',
    coords: 'GRID O-11 / 28.50 N 41.15 E',
    gx: 0.62,
    gy: 0.37,
    px: 0.08,
    py: -0.12,
    accent: '#78d8ff',
    planetHue: ['#15384c', '#2a6b78', '#8cc8a2'],
  },
};

interface GalaxyStar {
  x: number;
  y: number;
  r: number;
  a: number;
  c: string;
}

function makeGalaxyStars(): GalaxyStar[] {
  const out: GalaxyStar[] = [];
  let s = 20051101;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  // 4-arm logarithmic spiral galaxy + core bulge + background starfield
  for (let i = 0; i < 820; i++) {
    const arm = i % 4;
    const dist = Math.pow(rnd(), 0.72) * 0.42;
    const spin = dist * 7.8 + (arm * Math.PI) / 2;
    const spread = (rnd() - 0.5) * (0.34 + dist * 0.9);
    const angle = spin + spread;
    const x = 0.5 + Math.cos(angle) * dist * 1.12;
    const y = 0.5 + Math.sin(angle) * dist * 0.78;
    const tint = rnd();
    const c = tint < 0.65 ? '#cfeaff' : tint < 0.85 ? '#78ccff' : '#ffe4a8';
    out.push({ x, y, r: 0.7 + rnd() * 1.8, a: 0.25 + (1 - dist * 1.6) * 0.75, c });
  }
  for (let i = 0; i < 240; i++) {
    out.push({
      x: rnd(),
      y: rnd(),
      r: 0.5 + rnd() * 1.1,
      a: 0.12 + rnd() * 0.38,
      c: '#a8d4ff',
    });
  }
  return out;
}

const GALAXY_STARS = makeGalaxyStars();

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/**
 * Authentic 2005 Star Wars Battlefront tactical holographic loading animation:
 * Stage 1 (0.00 - 1.15s): Galaxy Map -> target system lock & zoom
 * Stage 2 (1.15 - 2.30s): Planet Orbital Map -> theater lock & zoom
 * Stage 3 (2.30 - 3.30s): Exact Location tactical schematic -> deploy fade-out
 */
export class BattlefrontLoader {
  private wrap: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private active = false;
  private galaxyImg: HTMLImageElement;
  private planetImgs: Partial<Record<BattlefrontDestId, HTMLImageElement>> = {};

  constructor() {
    this.wrap = document.createElement('div');
    this.wrap.id = 'bfLoader';
    this.wrap.style.cssText =
      'position:fixed;inset:0;z-index:40;display:none;background:#030812;pointer-events:auto;transition:opacity 0.28s ease-out;';
    this.canvas = document.createElement('canvas');
    this.canvas.style.cssText = 'display:block;width:100%;height:100%;';
    this.wrap.appendChild(this.canvas);
    document.body.appendChild(this.wrap);
    this.ctx = this.canvas.getContext('2d')!;

    this.galaxyImg = new Image();
    this.galaxyImg.src = GALAXY_IMAGE;
    for (const [id, url] of Object.entries(PLANET_IMAGES)) {
      if (!url) continue;
      const img = new Image();
      img.src = url;
      this.planetImgs[id as BattlefrontDestId] = img;
    }
  }

  private drawCoverImage(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    W: number,
    H: number,
  ): void {
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    if (iw <= 0 || ih <= 0) return;
    const scale = Math.max(W / iw, H / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(img, (W - dw) * 0.5, (H - dh) * 0.5, dw, dh);
  }

  /**
   * Play the 3-stage Galaxy -> Planet -> Location zoom while running `onReadyMidway`
   * behind the overlay so the level is fully initialized when the zoom finishes.
   */
  play(
    destId: BattlefrontDestId,
    audio: Audio,
    onReadyMidway: () => void,
    onDone: () => void,
  ): void {
    if (this.active) {
      cancelAnimationFrame(this.raf);
    }
    this.active = true;
    const spec = DESTS[destId];
    this.wrap.style.display = 'block';
    this.wrap.style.opacity = '1';

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.max(320, Math.round(innerWidth * dpr));
    this.canvas.height = Math.max(200, Math.round(innerHeight * dpr));

    // Draw initial Galaxy frame immediately so the player sees the tactical map right away
    this.drawFrame(spec, 0, 3.25);

    let cancelAudio = () => {};
    let elapsed = 0;
    let prevMs = performance.now();
    const TOTAL_S = 3.25;
    let finished = false;
    let initialized = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(this.raf);
      window.removeEventListener('keydown', onSkip);
      this.wrap.removeEventListener('pointerdown', onSkip);
      if (!initialized) {
        initialized = true;
        onReadyMidway();
      }
      this.wrap.style.opacity = '0';
      setTimeout(() => {
        this.wrap.style.display = 'none';
        this.active = false;
      }, 280);
      onDone();
    };

    const onSkip = (e: Event) => {
      if (e instanceof KeyboardEvent && e.code !== 'Space' && e.code !== 'Enter' && e.code !== 'Escape') return;
      if (elapsed < 0.45) return;
      cancelAudio();
      finish();
    };
    window.addEventListener('keydown', onSkip);
    this.wrap.addEventListener('pointerdown', onSkip);

    // Build level behind frame 0 first, then start audio + smooth clamped-dt zoom in 100% lockstep!
    requestAnimationFrame(() => {
      if (finished) return;
      if (!initialized) {
        initialized = true;
        onReadyMidway();
      }
      cancelAudio = audio.battlefrontLoadSeq();
      prevMs = performance.now();
      const tick = () => {
        if (finished) return;
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0, (now - prevMs) / 1000));
        prevMs = now;
        elapsed += dt;
        this.drawFrame(spec, elapsed, TOTAL_S);
        if (elapsed >= TOTAL_S) {
          finish();
          return;
        }
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    });
  }

  private drawFrame(spec: DestSpec, t: number, total: number): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const cx = W * 0.5;
    const cy = H * 0.5;
    const minD = Math.min(W, H);

    // Deep holographic navy-black background
    ctx.fillStyle = '#030812';
    ctx.fillRect(0, 0, W, H);

    // Subtle tactical blue coordinate grid backdrop
    this.drawGridBackdrop(ctx, W, H, t);

    // Stage timing:
    // Stage 1: 0.00 .. 1.18 (Galaxy -> zoom into star system)
    // Stage 2: 1.05 .. 2.30 (Planet globe -> zoom into theater)
    // Stage 3: 2.18 .. 3.25 (Exact tactical schematic -> deploy)
    if (t < 1.24) {
      const alpha = t > 1.04 ? Math.max(0, 1 - (t - 1.04) / 0.2) : 1;
      this.drawGalaxyStage(ctx, W, H, minD, spec, t, alpha);
    }
    if (t >= 1.02 && t < 2.38) {
      const fadeIn = Math.min(1, (t - 1.02) / 0.18);
      const fadeOut = t > 2.18 ? Math.max(0, 1 - (t - 2.18) / 0.2) : 1;
      this.drawPlanetStage(ctx, W, H, minD, spec, t - 1.12, fadeIn * fadeOut);
    }
    if (t >= 2.16) {
      const fadeIn = Math.min(1, (t - 2.16) / 0.20);
      this.drawLocationStage(ctx, W, H, minD, spec, t - 2.25, fadeIn);
    }

    // Subtle CRT/holoprojector horizontal scanlines
    ctx.fillStyle = 'rgba(110, 210, 255, 0.025)';
    for (let y = 0; y < H; y += 4) {
      ctx.fillRect(0, y, W, 1);
    }

    // Crisp minimal 2005 Battlefront tactical chrome (top-left & bottom telemetry)
    this.drawChrome(ctx, W, H, cx, cy, minD, spec, t, total);
  }

  private drawGridBackdrop(ctx: CanvasRenderingContext2D, W: number, H: number, t: number): void {
    const step = Math.round(Math.min(W, H) / 11);
    ctx.strokeStyle = 'rgba(56, 152, 224, 0.09)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = (W % step) * 0.5; x < W; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
    }
    for (let y = (H % step) * 0.5; y < H; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
    }
    ctx.stroke();

    // Subtle radial vignette glow in center
    const rg = ctx.createRadialGradient(W * 0.5, H * 0.5, 10, W * 0.5, H * 0.5, Math.max(W, H) * 0.58);
    rg.addColorStop(0, `rgba(26, 92, 160, ${0.18 + Math.sin(t * 4) * 0.02})`);
    rg.addColorStop(1, 'rgba(2, 6, 14, 0.72)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);
  }

  private drawReticle(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    color: string,
    pulse: number,
  ): void {
    const s = size;
    const b = s * 0.34;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    // Crisp corner brackets
    ctx.beginPath();
    ctx.moveTo(x - s, y - s + b); ctx.lineTo(x - s, y - s); ctx.lineTo(x - s + b, y - s);
    ctx.moveTo(x + s - b, y - s); ctx.lineTo(x + s, y - s); ctx.lineTo(x + s, y - s + b);
    ctx.moveTo(x - s, y + s - b); ctx.lineTo(x - s, y + s); ctx.lineTo(x - s + b, y + s);
    ctx.moveTo(x + s - b, y + s); ctx.lineTo(x + s, y + s); ctx.lineTo(x + s, y + s - b);
    ctx.stroke();

    // Center crosshairs
    ctx.strokeStyle = 'rgba(220, 246, 255, 0.78)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x - s * 1.35, y); ctx.lineTo(x - s * 0.4, y);
    ctx.moveTo(x + s * 0.4, y); ctx.lineTo(x + s * 1.35, y);
    ctx.moveTo(x, y - s * 1.35); ctx.lineTo(x, y - s * 0.4);
    ctx.moveTo(x, y + s * 0.4); ctx.lineTo(x, y + s * 1.35);
    ctx.stroke();

    // Expanding sonar ping ring
    if (pulse > 0) {
      const r = s * (1 + pulse * 2.2);
      ctx.strokeStyle = color;
      ctx.globalAlpha *= Math.max(0, 1 - pulse);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawGalaxyStage(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    minD: number,
    spec: DestSpec,
    t: number,
    alpha: number,
  ): void {
    const zoomPhase = Math.max(0, Math.min(1, (t - 0.78) / 0.42));
    const zoom = 1 + easeInOutCubic(zoomPhase) * 8.5;
    const tx = spec.gx * W;
    const ty = spec.gy * H;

    ctx.save();
    ctx.globalAlpha = alpha;
    // Zoom camera smoothly into the target star system!
    ctx.translate(W * 0.5, H * 0.5);
    ctx.scale(zoom, zoom);
    ctx.translate(-((W * 0.5) * (1 - zoomPhase) + tx * zoomPhase), -((H * 0.5) * (1 - zoomPhase) + ty * zoomPhase));

    const hasGalaxyImg = this.galaxyImg.complete && this.galaxyImg.naturalWidth > 0;
    if (hasGalaxyImg) {
      this.drawCoverImage(ctx, this.galaxyImg, W, H);
      // Subtle cool holographic tint so the cyan Battlefront reticle pops cleanly
      ctx.fillStyle = 'rgba(4, 14, 30, 0.24)';
      ctx.fillRect(0, 0, W, H);
    } else {
      // Procedural fallback if image is still decoding
      const coreG = ctx.createRadialGradient(W * 0.5, H * 0.5, 2, W * 0.5, H * 0.5, minD * 0.24);
      coreG.addColorStop(0, 'rgba(220, 245, 255, 0.85)');
      coreG.addColorStop(0.28, 'rgba(92, 188, 255, 0.34)');
      coreG.addColorStop(1, 'rgba(10, 30, 60, 0)');
      ctx.fillStyle = coreG;
      ctx.beginPath();
      ctx.arc(W * 0.5, H * 0.5, minD * 0.24, 0, Math.PI * 2);
      ctx.fill();

      for (let i = 0; i < GALAXY_STARS.length; i++) {
        const st = GALAXY_STARS[i];
        ctx.globalAlpha = alpha * st.a;
        ctx.fillStyle = st.c;
        ctx.beginPath();
        ctx.arc(st.x * W, st.y * H, st.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = alpha;
    }

    // Galactic coordinate sector rings
    ctx.strokeStyle = 'rgba(116, 206, 255, 0.22)';
    ctx.lineWidth = 1 / Math.sqrt(zoom);
    for (const frac of [0.14, 0.26, 0.38, 0.48]) {
      ctx.beginPath();
      ctx.ellipse(W * 0.5, H * 0.5, minD * frac * 1.25, minD * frac * 0.88, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Target system beacon & locking reticle (pulses on "beep beep beeep beep"!)
    ctx.globalAlpha = alpha;
    const lockT = Math.min(1, t / 0.55);
    const retSize = (46 - easeOutCubic(lockT) * 24) / Math.sqrt(zoom);
    const ping = (t * 2.2) % 1;

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(tx, ty, 4.5 / Math.sqrt(zoom), 0, Math.PI * 2);
    ctx.fill();

    this.drawReticle(ctx, tx, ty, retSize, spec.accent, ping);

    if (zoomPhase < 0.45) {
      ctx.font = `700 ${Math.round(minD * 0.019)}px "Segoe UI", Consolas, monospace`;
      ctx.fillStyle = '#e8f6ff';
      ctx.fillText(spec.planet, tx + retSize + 10, ty - 4);
      ctx.font = `600 ${Math.round(minD * 0.013)}px "Segoe UI", Consolas, monospace`;
      ctx.fillStyle = spec.accent;
      ctx.fillText(spec.region, tx + retSize + 10, ty + 14);
    }
    ctx.restore();
  }

  private drawPlanetStage(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    minD: number,
    spec: DestSpec,
    lt: number,
    alpha: number,
  ): void {
    const pImg = this.planetImgs[spec.id];
    const hasPlanetImg = !!(pImg && pImg.complete && pImg.naturalWidth > 0);
    const enterZoom = hasPlanetImg
      ? 0.92 + easeOutCubic(Math.min(1, Math.max(0, lt / 0.45))) * 0.12
      : 0.42 + easeOutCubic(Math.min(1, Math.max(0, lt / 0.34))) * 0.58;
    const exitPhase = Math.max(0, Math.min(1, (lt - 0.84) / 0.38));
    const zoom = enterZoom * (1 + easeInOutCubic(exitPhase) * (hasPlanetImg ? 3.8 : 7.0));

    const R = minD * 0.29;
    const tx = hasPlanetImg ? W * (0.5 + spec.px * 0.85) : W * 0.5 + spec.px * R;
    const ty = hasPlanetImg ? H * (0.5 + spec.py * 0.85) : H * 0.5 + spec.py * R;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(W * 0.5, H * 0.5);
    ctx.scale(zoom, zoom);
    ctx.translate(-((W * 0.5) * (1 - exitPhase) + tx * exitPhase), -((H * 0.5) * (1 - exitPhase) + ty * exitPhase));

    const cx = W * 0.5;
    const cy = H * 0.5;

    if (hasPlanetImg && pImg) {
      this.drawCoverImage(ctx, pImg, W, H);
      // Subtle contrast vignette so top-left HUD & targeting reticle stay razor-sharp
      const vig = ctx.createRadialGradient(tx, ty, minD * 0.14, W * 0.5, H * 0.5, Math.max(W, H) * 0.68);
      vig.addColorStop(0, 'rgba(6, 16, 30, 0.04)');
      vig.addColorStop(1, 'rgba(3, 8, 18, 0.48)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, W, H);

      // Subtle tactical range rings centered on the drop zone
      ctx.strokeStyle = 'rgba(168, 228, 255, 0.26)';
      ctx.lineWidth = 1.2 / Math.sqrt(zoom);
      for (const rr of [minD * 0.11, minD * 0.20]) {
        ctx.beginPath();
        ctx.arc(tx, ty, rr, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else {
      // Outer atmospheric halo
      const halo = ctx.createRadialGradient(cx, cy, R * 0.88, cx, cy, R * 1.24);
      halo.addColorStop(0, spec.accent + '66');
      halo.addColorStop(0.55, spec.accent + '22');
      halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.24, 0, Math.PI * 2);
      ctx.fill();

      // Clipped holographic planet sphere
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();

      const pg = ctx.createRadialGradient(cx - R * 0.32, cy - R * 0.30, R * 0.1, cx, cy, R * 1.1);
      pg.addColorStop(0, spec.planetHue[2]);
      pg.addColorStop(0.55, spec.planetHue[1]);
      pg.addColorStop(1, spec.planetHue[0]);
      ctx.fillStyle = pg;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

      // Planet-specific tactical surface bands / grids
      ctx.strokeStyle = 'rgba(180, 236, 255, 0.24)';
      ctx.lineWidth = 1.2;
      for (let i = -3; i <= 3; i++) {
        const y = cy + (i / 4) * R;
        const halfW = Math.sqrt(Math.max(0, R * R - (y - cy) * (y - cy)));
        ctx.beginPath();
        ctx.moveTo(cx - halfW, y);
        ctx.lineTo(cx + halfW, y);
        ctx.stroke();
      }
      const rot = lt * 0.25;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI + rot;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.abs(Math.cos(a)) * R, R, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (spec.id === 'coruscant' || spec.id === 'order66') {
        // Glowing ecumenopolis city-sector web on the globe
        ctx.strokeStyle = spec.id === 'order66' ? 'rgba(255, 136, 92, 0.42)' : 'rgba(255, 206, 118, 0.46)';
        ctx.lineWidth = 1.4;
        for (let k = 0; k < 5; k++) {
          ctx.beginPath();
          ctx.arc(cx + (k - 2) * R * 0.28, cy + ((k % 2) - 0.5) * R * 0.3, R * (0.14 + (k % 3) * 0.08), 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (spec.id === 'death_star') {
        // Iconic Death Star concave superlaser dish + equatorial trench band
        ctx.strokeStyle = 'rgba(200, 232, 255, 0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - R, cy);
        ctx.lineTo(cx + R, cy);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx - R * 0.28, cy - R * 0.28, R * 0.26, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx - R * 0.28, cy - R * 0.28, R * 0.08, 0, Math.PI * 2);
        ctx.stroke();
      } else if (spec.id === 'scarif') {
        // Equatorial coral island clusters
        ctx.fillStyle = 'rgba(130, 255, 224, 0.38)';
        for (const [ox, oy, or] of [[-0.25, 0.1, 0.14], [0.18, 0.08, 0.16], [0.42, -0.14, 0.10], [-0.04, -0.22, 0.11]]) {
          ctx.beginPath();
          ctx.ellipse(cx + ox * R, cy + oy * R, or * R, or * R * 0.6, 0.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // Crisp orbital rim & equator track
      ctx.strokeStyle = spec.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.stroke();

      // Orbital ring / Shield Gate arc
      ctx.strokeStyle = 'rgba(160, 232, 255, 0.42)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, R * 1.42, R * 0.36, -0.22, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Target theater reticle (syncs with "boop boop boop")
    const lockT = Math.min(1, Math.max(0, lt / 0.48));
    const retSize = (42 - easeOutCubic(lockT) * 18) / Math.sqrt(zoom);
    const ping = (Math.max(0, lt) * 2.5) % 1;
    this.drawReticle(ctx, tx, ty, retSize, '#ffffff', ping);

    if (exitPhase < 0.35) {
      ctx.font = `700 ${Math.round(minD * 0.017)}px "Segoe UI", Consolas, monospace`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(spec.location, tx + retSize + 12, ty + 4);
    }
    ctx.restore();
  }

  private drawLocationStage(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    minD: number,
    spec: DestSpec,
    lt: number,
    alpha: number,
  ): void {
    const enterZoom = 0.55 + easeOutCubic(Math.min(1, Math.max(0, lt / 0.42))) * 0.45;
    const cx = W * 0.5;
    const cy = H * 0.5;
    const S = minD * 0.36;

    ctx.save();
    ctx.globalAlpha = alpha;

    // Soft zoomed surface backdrop when planet artwork is available
    const pImg = this.planetImgs[spec.id];
    if (pImg && pImg.complete && pImg.naturalWidth > 0) {
      ctx.save();
      const bgZoom = 2.4 + Math.max(0, lt) * 0.45;
      const focusX = W * (0.5 + spec.px * 0.85);
      const focusY = H * (0.5 + spec.py * 0.85);
      ctx.translate(cx, cy);
      ctx.scale(bgZoom, bgZoom);
      ctx.translate(-focusX, -focusY);
      ctx.globalAlpha = alpha * 0.34;
      this.drawCoverImage(ctx, pImg, W, H);
      ctx.restore();
    }

    ctx.translate(cx, cy);
    ctx.scale(enterZoom, enterZoom);

    // Tactical rangefinder circles
    ctx.strokeStyle = 'rgba(95, 206, 255, 0.22)';
    ctx.lineWidth = 1.2;
    for (const r of [S * 0.38, S * 0.72, S * 1.05]) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Location-specific holographic tactical schematic!
    ctx.strokeStyle = spec.accent;
    ctx.fillStyle = spec.accent + '22';
    ctx.lineWidth = 2;

    if (spec.id === 'coruscant') {
      // 2 Star Destroyer wedges (North) vs 2 Mon Calamari ovals (South)
      for (const sx of [-S * 0.42, S * 0.42]) {
        ctx.beginPath();
        ctx.moveTo(sx, -S * 0.14);
        ctx.lineTo(sx - S * 0.18, -S * 0.62);
        ctx.lineTo(sx + S * 0.18, -S * 0.62);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(sx, S * 0.44, S * 0.12, S * 0.28, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else if (spec.id === 'hoth') {
      // Echo Base trench arc + Ion Cannon + 3 AT-AT advance vectors
      ctx.beginPath();
      ctx.arc(0, -S * 0.48, S * 0.22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      for (const ax of [-S * 0.42, 0, S * 0.42]) {
        ctx.strokeRect(ax - 12, S * 0.18, 24, 34);
        ctx.beginPath();
        ctx.moveTo(ax, S * 0.14);
        ctx.lineTo(ax, -S * 0.22);
        ctx.stroke();
      }
    } else if (spec.id === 'scarif') {
      // Citadel Tower ring + 6 coral atoll contours
      for (const [ax, ay, ar] of [[0, -0.1, 0.24], [-0.45, 0.32, 0.16], [0.48, 0.26, 0.18], [-0.52, -0.35, 0.15], [0.46, -0.38, 0.14]]) {
        ctx.beginPath();
        ctx.arc(ax * S, ay * S, ar * S, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, -0.1 * S, S * 0.08, 0, Math.PI * 2);
      ctx.stroke();
    } else if (spec.id === 'kamino') {
      // 6 Tipoca City circular stilt platforms & linking sky-bridges
      const pads: [number, number][] = [[0, 0], [-0.55, -0.18], [0.55, -0.18], [-0.42, 0.42], [0.42, 0.42], [0, -0.62]];
      ctx.beginPath();
      for (let i = 1; i < pads.length; i++) {
        ctx.moveTo(0, 0);
        ctx.lineTo(pads[i][0] * S, pads[i][1] * S);
      }
      ctx.stroke();
      for (const [px, py] of pads) {
        ctx.beginPath();
        ctx.arc(px * S, py * S, S * 0.14, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else if (spec.id === 'death_star') {
      // Deep Equatorial Exhaust Trench channel + surface turbolaser towers + Thermal Exhaust Port!
      ctx.strokeRect(-S * 0.16, -S * 0.85, S * 0.32, S * 1.70);
      ctx.fillRect(-S * 0.16, -S * 0.85, S * 0.32, S * 1.70);
      ctx.beginPath();
      ctx.arc(0, -S * 0.58, S * 0.10, 0, Math.PI * 2);
      ctx.stroke();
      for (const [tx, ty] of [[-0.46, -0.32], [0.46, -0.32], [-0.46, 0.28], [0.46, 0.28]]) {
        ctx.strokeRect(tx * S - 10, ty * S - 10, 20, 20);
      }
    } else {
      // Temple / Meridian Isle contour & insertion path
      ctx.beginPath();
      ctx.rect(-S * 0.26, -S * 0.48, S * 0.52, S * 0.34);
      ctx.moveTo(0, -S * 0.14);
      ctx.lineTo(0, S * 0.52);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, S * 0.52, S * 0.12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Final tight deployment lock reticle ("bee boo deet!")
    const lockT = Math.min(1, Math.max(0, lt / 0.48));
    const retSize = 54 - easeOutCubic(lockT) * 28;
    this.drawReticle(ctx, 0, 0, retSize, '#ffffff', (Math.max(0, lt) * 2.8) % 1);
    ctx.restore();
  }

  private drawChrome(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    _cx: number,
    _cy: number,
    minD: number,
    spec: DestSpec,
    t: number,
    total: number,
  ): void {
    const pad = Math.round(minD * 0.05);
    const stageIdx = t < 1.15 ? 1 : t < 2.28 ? 2 : 3;
    const stageText =
      stageIdx === 1
        ? '01 / GALACTIC SECTOR LOCK'
        : stageIdx === 2
          ? '02 / PLANETARY ORBIT INSERTION'
          : '03 / DROP ZONE CONFIRMED - DEPLOYING';

    ctx.save();
    // Top-left crisp header
    ctx.fillStyle = spec.accent;
    ctx.font = `700 ${Math.round(minD * 0.017)}px "Segoe UI", Consolas, monospace`;
    ctx.fillText(stageText, pad, pad + 14);

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(minD * 0.036)}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillText(spec.planet, pad, pad + Math.round(minD * 0.056));

    ctx.fillStyle = 'rgba(196, 228, 255, 0.78)';
    ctx.font = `600 ${Math.round(minD * 0.016)}px "Segoe UI", Consolas, monospace`;
    ctx.fillText(`${spec.location}   |   ${spec.coords}`, pad, pad + Math.round(minD * 0.082));

    // Bottom minimalist thin progress track
    const barW = Math.min(W - pad * 2, 420);
    const barY = H - pad - 8;
    const frac = Math.min(1, t / total);
    ctx.fillStyle = 'rgba(140, 210, 255, 0.18)';
    ctx.fillRect(pad, barY, barW, 3);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(pad, barY, barW * frac, 3);

    ctx.fillStyle = 'rgba(180, 220, 255, 0.52)';
    ctx.font = `600 ${Math.round(minD * 0.014)}px "Segoe UI", Consolas, monospace`;
    ctx.textAlign = 'right';
    ctx.fillText('PRESS SPACE / CLICK TO SKIP', W - pad, barY + 2);
    ctx.restore();
  }
}
