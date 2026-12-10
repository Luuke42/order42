/**
 * Interactive Galactic Sector Highlight Overlay for the Escape Order 42 Main Menu & Map Selection.
 * Draws glowing spiral-arm sector highlights, hyperspace routes, and Battlefront-style reticles
 * directly over the Spiral Arm Galaxy backdrop whenever a mission or map is hovered or selected.
 * Automatically pauses its animation loop whenever the menu overlay is hidden (0% gameplay cost).
 */

export type GalaxyFocusId =
  | 'none'
  | 'assault'
  | 'order66'
  | 'meridian'
  | 'coruscant'
  | 'hoth'
  | 'scarif'
  | 'kamino'
  | 'death_star';

interface SectorNode {
  id: string;
  label: string;
  sub: string;
  x: number; // normalized 0..1 on viewport (kept right of the left menu column)
  y: number;
  r: number; // highlight glow radius fraction of min(W, H)
  color: string;
}

const NODES: Record<string, SectorNode> = {
  coruscant: {
    id: 'coruscant',
    label: 'CORUSCANT',
    sub: 'CORE WORLDS',
    x: 0.53,
    y: 0.48,
    r: 0.14,
    color: '#76dcff',
  },
  death_star: {
    id: 'death_star',
    label: 'DEATH STAR',
    sub: 'YAVIN SECTOR',
    x: 0.68,
    y: 0.24,
    r: 0.13,
    color: '#98d8ff',
  },
  meridian: {
    id: 'meridian',
    label: 'MERIDIAN ISLE',
    sub: 'MID RIM / SANDBOX',
    x: 0.76,
    y: 0.43,
    r: 0.17,
    color: '#58f0c8',
  },
  kamino: {
    id: 'kamino',
    label: 'KAMINO',
    sub: 'WILD SPACE',
    x: 0.85,
    y: 0.58,
    r: 0.13,
    color: '#64c8ff',
  },
  scarif: {
    id: 'scarif',
    label: 'SCARIF',
    sub: 'ABRION SECTOR',
    x: 0.74,
    y: 0.76,
    r: 0.14,
    color: '#54ead8',
  },
  hoth: {
    id: 'hoth',
    label: 'HOTH',
    sub: 'ANOAT SECTOR',
    x: 0.57,
    y: 0.80,
    r: 0.14,
    color: '#a8e8ff',
  },
  icemoon: {
    id: 'icemoon',
    label: 'ICE MOON',
    sub: 'OUTER RIM SANCTUARY',
    x: 0.77,
    y: 0.27,
    r: 0.14,
    color: '#ff8a5c',
  },
};

const ASSAULT_IDS = ['coruscant', 'death_star', 'kamino', 'scarif', 'hoth'] as const;

function hexToRgba(hex: string, alpha: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export class GalaxyHighlighter {
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private running = false;
  private focus: GalaxyFocusId = 'none';
  private focusBlend: Record<string, number> = {};
  private time = 0;
  private prevMs = 0;

  constructor(private canvas: HTMLCanvasElement, private overlay: HTMLElement) {
    this.ctx = canvas.getContext('2d')!;
    for (const k of Object.keys(NODES)) this.focusBlend[k] = 0;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      this.canvas.width = Math.max(320, Math.round(innerWidth * dpr));
      this.canvas.height = Math.max(200, Math.round(innerHeight * dpr));
    };
    resize();
    window.addEventListener('resize', resize);
    this.start();
  }

  setFocus(id: GalaxyFocusId): void {
    this.focus = id;
    if (!this.running && this.overlay.style.display !== 'none') {
      this.start();
    }
  }

  syncVisible(): void {
    const visible = this.overlay.style.display !== 'none';
    if (visible && !this.running) this.start();
    else if (!visible && this.running) this.stop();
  }

  private start(): void {
    if (this.running) return;
    this.running = true;
    this.prevMs = performance.now();
    const tick = (now: number) => {
      if (!this.running) return;
      if (this.overlay.style.display === 'none') {
        this.running = false;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - this.prevMs) / 1000));
      this.prevMs = now;
      this.time += dt;
      this.draw(dt);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private isNodeHighlighted(id: string): boolean {
    if (this.focus === 'assault') {
      return (ASSAULT_IDS as readonly string[]).includes(id);
    }
    if (this.focus === 'order66') {
      return id === 'coruscant' || id === 'icemoon';
    }
    return this.focus === id;
  }

  private drawReticle(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    color: string,
    alpha: number,
    ping: number,
  ): void {
    const b = size * 0.36;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x - size, y - size + b); ctx.lineTo(x - size, y - size); ctx.lineTo(x - size + b, y - size);
    ctx.moveTo(x + size - b, y - size); ctx.lineTo(x + size, y - size); ctx.lineTo(x + size, y - size + b);
    ctx.moveTo(x - size, y + size - b); ctx.lineTo(x - size, y + size); ctx.lineTo(x - size + b, y + size);
    ctx.moveTo(x + size - b, y + size); ctx.lineTo(x + size, y + size); ctx.lineTo(x + size, y + size - b);
    ctx.stroke();

    // Expanding subtle sonar ring
    const r = size * (1 + ping * 1.9);
    ctx.globalAlpha = alpha * Math.max(0, 1 - ping) * 0.65;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private draw(dt: number): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const dpr = W / Math.max(1, innerWidth);
    const minD = Math.min(W, H);
    ctx.clearRect(0, 0, W, H);

    // Hide galactic overlay cleanly on narrow mobile screens where the menu covers the viewport
    if (innerWidth < 680) return;

    // Smoothly animate highlight intensity for every sector node
    const rate = 1 - Math.exp(-7.5 * dt);
    for (const id of Object.keys(NODES)) {
      const target = this.isNodeHighlighted(id) ? 1 : 0;
      this.focusBlend[id] += (target - this.focusBlend[id]) * rate;
    }

    const coreX = W * 0.50;
    const coreY = H * 0.50;
    const isOrder66 = this.focus === 'order66';
    const isAssault = this.focus === 'assault';
    const anyFocus = this.focus !== 'none';

    // 1. Subtle galactic coordinate ellipses anchored on the spiral core
    ctx.save();
    ctx.strokeStyle = isOrder66 ? 'rgba(255, 110, 84, 0.13)' : 'rgba(116, 210, 255, 0.13)';
    ctx.lineWidth = 1 * dpr;
    for (const frac of [0.16, 0.29, 0.42]) {
      ctx.beginPath();
      ctx.ellipse(coreX, coreY, minD * frac * 1.36, minD * frac * 0.94, -0.14, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 2. Ambient hyperspace links between the 5 Starship Assault theaters
    ctx.strokeStyle = isAssault ? 'rgba(112, 224, 255, 0.44)' : 'rgba(112, 210, 255, 0.11)';
    ctx.lineWidth = (isAssault ? 1.6 : 1.0) * dpr;
    ctx.setLineDash(isAssault ? [8 * dpr, 5 * dpr] : [3 * dpr, 6 * dpr]);
    if (isAssault) ctx.lineDashOffset = -this.time * 28 * dpr;
    const routes: [string, string][] = [
      ['coruscant', 'death_star'],
      ['coruscant', 'hoth'],
      ['coruscant', 'scarif'],
      ['death_star', 'kamino'],
      ['kamino', 'scarif'],
      ['scarif', 'hoth'],
    ];
    ctx.beginPath();
    for (const [a, b] of routes) {
      const na = NODES[a];
      const nb = NODES[b];
      ctx.moveTo(na.x * W, na.y * H);
      ctx.lineTo(nb.x * W, nb.y * H);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // 3. Order 66 glowing crimson-amber hyperspace escape corridor (Coruscant -> Ice Moon!)
    const o66Amt = Math.min(this.focusBlend.coruscant, this.focusBlend.icemoon);
    if (o66Amt > 0.02) {
      const c = NODES.coruscant;
      const m = NODES.icemoon;
      const x0 = c.x * W, y0 = c.y * H;
      const x1 = m.x * W, y1 = m.y * H;
      const cpx = (x0 + x1) * 0.5 - W * 0.03;
      const cpy = (y0 + y1) * 0.5 - H * 0.12;

      ctx.save();
      // Broad soft crimson sector glow along the escape trajectory
      ctx.strokeStyle = `rgba(255, 86, 56, ${0.22 * o66Amt})`;
      ctx.lineWidth = 14 * dpr;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(cpx, cpy, x1, y1);
      ctx.stroke();

      // Animated crisp dashed vector line
      ctx.strokeStyle = `rgba(255, 168, 96, ${0.9 * o66Amt})`;
      ctx.lineWidth = 2.2 * dpr;
      ctx.setLineDash([10 * dpr, 6 * dpr]);
      ctx.lineDashOffset = -this.time * 48 * dpr;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(cpx, cpy, x1, y1);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 4. Sector illumination washes, glowing star pins, reticles & crisp labels
    const ping = (this.time * 0.68) % 1;
    for (const id of Object.keys(NODES)) {
      const node = NODES[id];
      const b = this.focusBlend[id];
      const nx = node.x * W;
      const ny = node.y * H;
      const accent = isOrder66 && (id === 'coruscant' || id === 'icemoon') ? '#ff6a4c' : node.color;

      // Illuminated galaxy region wash when hovered/highlighted!
      if (b > 0.02) {
        const glowR = minD * node.r * (0.88 + 0.18 * b);
        const grad = ctx.createRadialGradient(nx, ny, 2, nx, ny, glowR);
        grad.addColorStop(0, hexToRgba(accent, 0.34 * b));
        grad.addColorStop(0.42, hexToRgba(accent, 0.14 * b));
        grad.addColorStop(1, hexToRgba(accent, 0));
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(nx, ny, glowR, 0, Math.PI * 2);
        ctx.fill();

        // Subtle outer sector perimeter ring illuminating that spiral arm region
        ctx.save();
        ctx.strokeStyle = hexToRgba(accent, 0.32 * b);
        ctx.lineWidth = 1.2 * dpr;
        ctx.setLineDash([5 * dpr, 5 * dpr]);
        ctx.beginPath();
        ctx.arc(nx, ny, glowR * 0.56, this.time * 0.35, this.time * 0.35 + Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      // Skip Ice Moon pin when not focused on Order 66 so the map stays clean
      if (id === 'icemoon' && b < 0.03) continue;

      // Crisp star system pin dot
      const dotR = (2.8 + b * 2.4) * dpr;
      ctx.fillStyle = b > 0.25 ? '#ffffff' : hexToRgba(accent, anyFocus ? 0.35 : 0.65);
      ctx.beginPath();
      ctx.arc(nx, ny, dotR, 0, Math.PI * 2);
      ctx.fill();

      // Highlighted Battlefront reticle + crisp tactical label
      if (b > 0.05) {
        const retSize = (18 + (1 - b) * 10) * dpr;
        this.drawReticle(ctx, nx, ny, retSize, accent, b * 0.92, ping);

        ctx.save();
        ctx.globalAlpha = b;
        ctx.shadowColor = 'rgba(2, 8, 18, 0.95)';
        ctx.shadowBlur = 6 * dpr;
        const alignRight = node.x > 0.78;
        ctx.textAlign = alignRight ? 'right' : 'left';
        const lx = nx + (alignRight ? -(retSize + 10 * dpr) : retSize + 10 * dpr);
        const title = isOrder66 && id === 'coruscant' ? 'JEDI TEMPLE' : node.label;
        const sub = isOrder66 && id === 'coruscant' ? 'CORUSCANT / ORDER 66' : node.sub;

        ctx.font = `700 ${Math.round(12 * dpr)}px "Segoe UI", Consolas, monospace`;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(title, lx, ny - 2 * dpr);

        ctx.font = `600 ${Math.round(9.5 * dpr)}px "Segoe UI", Consolas, monospace`;
        ctx.fillStyle = accent;
        ctx.fillText(sub, lx, ny + 11 * dpr);
        ctx.restore();
      }
    }
  }
}
