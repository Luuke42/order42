/**
 * Interactive Galactic Sector Highlight Overlay for the Escape Order 42 Main Menu & Map Selection.
 * Preserves the full natural beauty of the Spiral Arm Galaxy photograph (zero clutter lines when idle)
 * and smoothly illuminates the hovered spiral-arm sector with a curved screen-blended glow, reticle,
 * and orbital planet preview disc.
 * Automatically pauses its animation loop whenever the menu overlay is hidden (0% gameplay cost).
 */

import { assetUrl } from '../core/assetUrl';

export type GalaxyFocusId =
  | 'none'
  | 'assault'
  | 'order66'
  | 'escape_campaign'
  | 'tython'
  | 'monolith'
  | 'meridian'
  | 'nonnah'
  | 'sullust'
  | 'corellia'
  | 'kile2'
  | 'geonosis'
  | 'rc_geonosis'
  | 'tatooine'
  | 'malastare'
  | 'coruscant'
  | 'hoth'
  | 'scarif'
  | 'kamino'
  | 'death_star'
  | 'cloud_city'
  | 'cloud_city_day'
  | 'naboo'
  | 'lucrehulk_dock'
  | 'endor_executor'
  | 'star_forge'
  | 'korriban_orbit'
  | 'asteroid_cove'
  | 'starkiller_base'
  | 'supremacy_battle'
  | 'vong_coruscant'
  | 'vong_worldship';

interface SectorNode {
  id: string;
  label: string;
  sub: string;
  x: number; // normalized 0..1 on viewport over galaxy.jpg
  y: number;
  r: number; // highlight glow radius fraction of min(W, H)
  armAngle: number; // tangent angle along the spiral arm at this location
  color: string;
  planetAsset: string;
}

const NODES: Record<string, SectorNode> = {
  coruscant: {
    id: 'coruscant',
    label: 'CORUSCANT',
    sub: 'CORE WORLDS',
    x: 0.52,
    y: 0.48,
    r: 0.14,
    armAngle: -0.35,
    color: '#88deff',
    planetAsset: 'assets/maps/coruscant.jpg',
  },
  tython: {
    id: 'tython',
    label: 'TYTHON',
    sub: 'WORLD OF THE WHILLS / ACTS III - IV',
    x: 0.44,
    y: 0.42,
    r: 0.15,
    armAngle: -0.22,
    color: '#80ecff',
    planetAsset: 'assets/maps/tython.jpg',
  },
  monolith: {
    id: 'monolith',
    label: 'TYTHON MONOLITH',
    sub: 'ACT IV FINALE / SHADOW MASTER',
    x: 0.44,
    y: 0.38,
    r: 0.16,
    armAngle: -0.18,
    color: '#ff4868',
    planetAsset: 'assets/maps/tython_night.jpg',
  },
  death_star: {
    id: 'death_star',
    label: 'DEATH STAR',
    sub: 'YAVIN SECTOR',
    x: 0.62,
    y: 0.23,
    r: 0.13,
    armAngle: 0.28,
    color: '#a6dcff',
    planetAsset: 'assets/maps/death_star.jpg',
  },
  meridian: {
    id: 'meridian',
    label: 'MERIDIAN ISLE',
    sub: 'MID RIM / ARCHIPELAGO',
    x: 0.65,
    y: 0.38,
    r: 0.15,
    armAngle: 0.52,
    color: '#64f0cf',
    planetAsset: 'assets/maps/meridian.jpg',
  },
  nonnah: {
    id: 'nonnah',
    label: 'CHORAX',
    sub: 'SEARCH FOR THE NONNAH',
    x: 0.46,
    y: 0.73,
    r: 0.14,
    armAngle: 0.18,
    color: '#78ece0',
    planetAsset: 'assets/maps/nonnah.jpg',
  },
  kamino: {
    id: 'kamino',
    label: 'KAMINO',
    sub: 'WILD SPACE / RISHI MAZE',
    x: 0.84,
    y: 0.54,
    r: 0.13,
    armAngle: 1.28,
    color: '#6ecaff',
    planetAsset: 'assets/maps/kamino.jpg',
  },
  scarif: {
    id: 'scarif',
    label: 'SCARIF',
    sub: 'ABRION SECTOR',
    x: 0.75,
    y: 0.70,
    r: 0.14,
    armAngle: -0.62,
    color: '#5cead8',
    planetAsset: 'assets/maps/scarif.jpg',
  },
  hoth: {
    id: 'hoth',
    label: 'HOTH',
    sub: 'ANOAT SECTOR',
    x: 0.60,
    y: 0.81,
    r: 0.14,
    armAngle: -0.14,
    color: '#b0eaff',
    planetAsset: 'assets/maps/hoth.jpg',
  },
  icemoon: {
    id: 'icemoon',
    label: 'ICE MOON',
    sub: 'OUTER RIM SANCTUARY',
    x: 0.78,
    y: 0.24,
    r: 0.13,
    armAngle: 0.65,
    color: '#ff9668',
    planetAsset: 'assets/maps/icemoon.jpg',
  },
  tatooine: {
    id: 'tatooine',
    label: 'TATOOINE',
    sub: 'BOONTA EVE PODRACE',
    x: 0.71,
    y: 0.79,
    r: 0.14,
    armAngle: -0.42,
    color: '#ffbf5e',
    planetAsset: 'assets/maps/tatooine.jpg',
  },
  cloud_city: {
    id: 'cloud_city',
    label: 'BESPIN (SUNSET)',
    sub: 'CLOUD CITY / GOLDEN HOUR',
    x: 0.56,
    y: 0.77,
    r: 0.14,
    armAngle: -0.22,
    color: '#ffa84c',
    planetAsset: 'assets/maps/cloud_city.jpg',
  },
  cloud_city_day: {
    id: 'cloud_city_day',
    label: 'BESPIN (DAY)',
    sub: 'CLOUD CITY / SUNLIT DECK',
    x: 0.585,
    y: 0.745,
    r: 0.12,
    armAngle: -0.18,
    color: '#ffe6a2',
    planetAsset: 'assets/maps/cloud_city.jpg',
  },
  sullust: {
    id: 'sullust',
    label: 'SULLUST',
    sub: 'RAID ON SULLUST / ROGUE M14',
    x: 0.51,
    y: 0.68,
    r: 0.14,
    armAngle: -0.08,
    color: '#ff7a38',
    planetAsset: 'assets/maps/sullust.jpg',
  },
  corellia: {
    id: 'corellia',
    label: 'CORELLIA',
    sub: 'DEFECTION AT CORELLIA / ROGUE M04',
    x: 0.55,
    y: 0.54,
    r: 0.14,
    armAngle: -0.26,
    color: '#ffbe66',
    planetAsset: 'assets/maps/corellia.jpg',
  },
  kile2: {
    id: 'kile2',
    label: 'KILE II',
    sub: 'ASSAULT ON KILE II / ROGUE M08',
    x: 0.68,
    y: 0.62,
    r: 0.14,
    armAngle: -0.34,
    color: '#ff9652',
    planetAsset: 'assets/maps/kile2.jpg',
  },
  geonosis: {
    id: 'geonosis',
    label: 'GEONOSIS',
    sub: 'JEDI STARFIGHTER / OUTER RIM',
    x: 0.78,
    y: 0.74,
    r: 0.14,
    armAngle: -0.48,
    color: '#ff884a',
    planetAsset: 'assets/maps/geonosis.jpg',
  },
  rc_geonosis: {
    id: 'rc_geonosis',
    label: 'GEONOSIS HIVE',
    sub: 'REPUBLIC COMMANDO / DELTA SQUAD',
    x: 0.78,
    y: 0.74,
    r: 0.14,
    armAngle: -0.48,
    color: '#5ce8ff',
    planetAsset: 'assets/maps/geonosis.jpg',
  },
  malastare: {
    id: 'malastare',
    label: 'MALASTARE',
    sub: 'MALASTARE 100 / DUG CIRCUIT',
    x: 0.58,
    y: 0.63,
    r: 0.14,
    armAngle: -0.18,
    color: '#46f0b0',
    planetAsset: 'assets/maps/malastare.jpg',
  },
  lucrehulk_dock: {
    id: 'lucrehulk_dock',
    label: 'ORBITAL RING-DOCK',
    sub: 'LOW ORBIT / 3 LUCREHULKS',
    x: 0.67,
    y: 0.45,
    r: 0.14,
    armAngle: 0.34,
    color: '#78d8ff',
    planetAsset: 'assets/cards/map_lucrehulk_dock.jpg',
  },
  naboo: {
    id: 'naboo',
    label: 'NABOO',
    sub: 'TRADE FEDERATION LUCREHULK',
    x: 0.60,
    y: 0.72,
    r: 0.14,
    armAngle: -0.42,
    color: '#4de8a4',
    planetAsset: 'assets/maps/naboo.jpg',
  },
  endor_executor: {
    id: 'endor_executor',
    label: 'ENDOR',
    sub: 'EXECUTOR SSD / DEATH STAR II',
    x: 0.24,
    y: 0.72,
    r: 0.15,
    armAngle: 0.42,
    color: '#66f098',
    planetAsset: 'assets/cards/map_endor_executor.jpg',
  },
  star_forge: {
    id: 'star_forge',
    label: 'LEHON / STAR FORGE',
    sub: 'OLD REPUBLIC / RAKATA SYSTEM',
    x: 0.34,
    y: 0.62,
    r: 0.15,
    armAngle: 0.35,
    color: '#ffb048',
    planetAsset: 'assets/maps/star_forge.jpg',
  },
  korriban_orbit: {
    id: 'korriban_orbit',
    label: 'KORRIBAN ORBIT',
    sub: 'OLD REPUBLIC / HORUSET SYSTEM',
    x: 0.69,
    y: 0.22,
    r: 0.14,
    armAngle: 0.55,
    color: '#ff6454',
    planetAsset: 'assets/maps/korriban_orbit.jpg',
  },
  asteroid_cove: {
    id: 'asteroid_cove',
    label: 'ASTEROID COVE',
    sub: 'GALACTIC CIVIL WAR / HOTH FIELD',
    x: 0.57,
    y: 0.79,
    r: 0.14,
    armAngle: -0.25,
    color: '#8cc4ff',
    planetAsset: 'assets/maps/asteroid_cove.jpg',
  },
  starkiller_base: {
    id: 'starkiller_base',
    label: 'STARKILLER BASE',
    sub: 'SEQUEL / UNKNOWN REGIONS',
    x: 0.28,
    y: 0.36,
    r: 0.15,
    armAngle: -0.52,
    color: '#ff7060',
    planetAsset: 'assets/maps/starkiller_base.jpg',
  },
  supremacy_battle: {
    id: 'supremacy_battle',
    label: 'CRAIT ORBIT / SUPREMACY',
    sub: 'SEQUEL / MEGA-STAR DESTROYER',
    x: 0.54,
    y: 0.85,
    r: 0.15,
    armAngle: -0.10,
    color: '#96c8ff',
    planetAsset: 'assets/maps/supremacy_battle.jpg',
  },
  vong_coruscant: {
    id: 'vong_coruscant',
    label: 'CORUSCANT SIEGE',
    sub: 'YUUZHAN VONG WAR / CORE WORLDS',
    x: 0.52,
    y: 0.48,
    r: 0.15,
    armAngle: -0.35,
    color: '#ff9648',
    planetAsset: 'assets/maps/vong_coruscant.jpg',
  },
  vong_worldship: {
    id: 'vong_worldship',
    label: 'VONG WORLDSHIP',
    sub: 'YUUZHAN VONG WAR / OUTER RIM',
    x: 0.81,
    y: 0.33,
    r: 0.15,
    armAngle: 0.72,
    color: '#d47aff',
    planetAsset: 'assets/maps/vong_worldship.jpg',
  },
};

const ASSAULT_IDS = ['coruscant', 'death_star', 'kamino', 'scarif', 'hoth', 'cloud_city', 'cloud_city_day', 'geonosis', 'naboo', 'lucrehulk_dock', 'endor_executor', 'star_forge', 'korriban_orbit', 'asteroid_cove', 'starkiller_base', 'supremacy_battle', 'vong_coruscant', 'vong_worldship'] as const;

function hexToRgba(hex: string, alpha: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export class GalaxyHighlighter {
  private ctx: CanvasRenderingContext2D | null;
  private raf = 0;
  private running = false;
  private focus: GalaxyFocusId = 'none';
  private showPlanetBadge = true;
  private focusBlend: Record<string, number> = {};
  private planetImgs: Record<string, HTMLImageElement> = {};
  private time = 0;
  private prevMs = 0;

  constructor(private canvas: HTMLCanvasElement, private overlay: HTMLElement) {
    this.ctx = canvas.getContext('2d');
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

  private getPlanetImg(relPath: string): HTMLImageElement {
    const url = assetUrl(relPath);
    let img = this.planetImgs[url];
    if (!img) {
      img = new Image();
      img.src = url;
      this.planetImgs[url] = img;
    }
    return img;
  }

  setFocus(id: GalaxyFocusId, showPlanetBadge = true): void {
    this.focus = id;
    this.showPlanetBadge = showPlanetBadge;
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
    if (this.focus === 'order66' || this.focus === 'escape_campaign') {
      return id === 'coruscant' || id === 'icemoon' || id === 'tython';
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
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(x - size, y - size + b); ctx.lineTo(x - size, y - size); ctx.lineTo(x - size + b, y - size);
    ctx.moveTo(x + size - b, y - size); ctx.lineTo(x + size, y - size); ctx.lineTo(x + size, y - size + b);
    ctx.moveTo(x - size, y + size - b); ctx.lineTo(x - size, y + size); ctx.lineTo(x - size + b, y + size);
    ctx.moveTo(x + size - b, y + size); ctx.lineTo(x + size, y + size); ctx.lineTo(x + size, y + size - b);
    ctx.stroke();

    const r = size * (1 + ping * 1.8);
    ctx.globalAlpha = alpha * Math.max(0, 1 - ping) * 0.55;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawPlanetDisc(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    cx: number,
    cy: number,
    radius: number,
    accent: string,
    alpha: number,
  ): void {
    if (!img.complete || img.naturalWidth <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;

    // Subtle outer orbital halo
    const halo = ctx.createRadialGradient(cx, cy, radius * 0.85, cx, cy, radius * 1.32);
    halo.addColorStop(0, hexToRgba(accent, 0.45));
    halo.addColorStop(1, hexToRgba(accent, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.32, 0, Math.PI * 2);
    ctx.fill();

    // Circular clipped planet photograph
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.save();
    ctx.clip();
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const scale = Math.max((radius * 2) / iw, (radius * 2) / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(img, cx - dw * 0.5, cy - dh * 0.5, dw, dh);
    ctx.restore();

    ctx.strokeStyle = hexToRgba(accent, 0.85);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  private draw(dt: number): void {
    if (!this || !this.ctx) return;
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const dpr = W / Math.max(1, innerWidth);
    const minD = Math.min(W, H);
    ctx.clearRect(0, 0, W, H);

    if (innerWidth < 680) return;

    const rate = 1 - Math.exp(-8.0 * dt);
    for (const id of Object.keys(NODES)) {
      const target = this.isNodeHighlighted(id) ? 1 : 0;
      this.focusBlend[id] += (target - this.focusBlend[id]) * rate;
    }

    const isOrder66 = this.focus === 'order66';
    const isCampaign = this.focus === 'escape_campaign';
    const isAssault = this.focus === 'assault';

    // Subtle hyperspace links ONLY when hovering Starship Assault (never cluttering the galaxy otherwise)
    let assaultAmt = 0;
    if (isAssault) {
      assaultAmt = this.focusBlend.coruscant;
    }
    if (assaultAmt > 0.04) {
      ctx.save();
      ctx.strokeStyle = `rgba(130, 224, 255, ${0.28 * assaultAmt})`;
      ctx.lineWidth = 1.3 * dpr;
      ctx.setLineDash([7 * dpr, 5 * dpr]);
      ctx.lineDashOffset = -this.time * 24 * dpr;
      const routes: [string, string][] = [
        ['coruscant', 'death_star'],
        ['coruscant', 'cloud_city'],
        ['cloud_city', 'hoth'],
        ['coruscant', 'scarif'],
        ['death_star', 'kamino'],
        ['kamino', 'scarif'],
        ['coruscant', 'lucrehulk_dock'],
        ['lucrehulk_dock', 'kamino'],
        ['naboo', 'tatooine'],
        ['coruscant', 'naboo'],
        ['cloud_city', 'endor_executor'],
        ['hoth', 'endor_executor'],
      ];
      ctx.beginPath();
      for (const [a, b] of routes) {
        const na = NODES[a];
        const nb = NODES[b];
        const mx = (na.x + nb.x) * 0.5 * W;
        const my = (na.y + nb.y) * 0.5 * H - H * 0.03;
        ctx.moveTo(na.x * W, na.y * H);
        ctx.quadraticCurveTo(mx, my, nb.x * W, nb.y * H);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Order 66 curved hyperspace escape corridor (Coruscant Jedi Temple -> Ice Moon)
    const o66Amt = Math.min(this.focusBlend.coruscant, this.focusBlend.icemoon);
    if (o66Amt > 0.02) {
      const c = NODES.coruscant;
      const m = NODES.icemoon;
      const x0 = c.x * W, y0 = c.y * H;
      const x1 = m.x * W, y1 = m.y * H;
      const cpx = (x0 + x1) * 0.5 - W * 0.03;
      const cpy = (y0 + y1) * 0.5 - H * 0.11;

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.strokeStyle = `rgba(255, 96, 60, ${0.24 * o66Amt})`;
      ctx.lineWidth = 12 * dpr;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(cpx, cpy, x1, y1);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = `rgba(255, 178, 108, ${0.88 * o66Amt})`;
      ctx.lineWidth = 2.0 * dpr;
      ctx.setLineDash([9 * dpr, 6 * dpr]);
      ctx.lineDashOffset = -this.time * 44 * dpr;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(cpx, cpy, x1, y1);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Spiral-arm sector glow, pins, reticles & orbital planet preview discs
    const ping = (this.time * 0.68) % 1;
    for (const id of Object.keys(NODES)) {
      const node = NODES[id];
      const b = this.focusBlend[id];
      if (b < 0.015) continue;

      const nx = node.x * W;
      const ny = node.y * H;
      const accent =
        isCampaign && (id === 'coruscant' || id === 'icemoon')
          ? '#b46cff'
          : isOrder66 && (id === 'coruscant' || id === 'icemoon')
            ? '#ff7c58'
            : node.color;

      // Screen-blended elliptical glow oriented along the spiral arm so the galaxy photo itself lights up!
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.translate(nx, ny);
      ctx.rotate(node.armAngle);
      ctx.scale(1.55, 0.86);
      const glowR = minD * node.r * (0.85 + 0.18 * b);
      const grad = ctx.createRadialGradient(0, 0, 1, 0, 0, glowR);
      grad.addColorStop(0, hexToRgba(accent, 0.38 * b));
      grad.addColorStop(0.45, hexToRgba(accent, 0.16 * b));
      grad.addColorStop(1, hexToRgba(accent, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, glowR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Star pin dot
      const dotR = (2.4 + b * 2.2) * dpr;
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = b;
      ctx.beginPath();
      ctx.arc(nx, ny, dotR, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;

      // Reticle, label, and orbital planet artwork badge
      const retSize = (17 + (1 - b) * 9) * dpr;
      this.drawReticle(ctx, nx, ny, retSize, accent, b * 0.92, ping);

      const alignRight = node.x > 0.74;
      const showDisc = this.showPlanetBadge && (!isAssault || b > 0.25);
      const discR = (isAssault ? 18 : 26) * dpr;
      const pImg = showDisc ? this.getPlanetImg(node.planetAsset) : null;
      const hasDisc = !!(pImg && pImg.complete && pImg.naturalWidth > 0);

      let textX = nx + (alignRight ? -(retSize + 10 * dpr) : retSize + 10 * dpr);
      if (hasDisc && pImg) {
        const discCx = nx + (alignRight ? -(retSize + discR + 10 * dpr) : retSize + discR + 10 * dpr);
        this.drawPlanetDisc(ctx, pImg, discCx, ny, discR, accent, b * 0.96);
        textX = discCx + (alignRight ? -(discR + 10 * dpr) : discR + 10 * dpr);
      }

      ctx.save();
      ctx.globalAlpha = b;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.95)';
      ctx.shadowBlur = 7 * dpr;
      ctx.textAlign = alignRight ? 'right' : 'left';
      const title =
        isCampaign && id === 'coruscant'
          ? 'CORUSCANT DEPTHS'
          : isOrder66 && id === 'coruscant'
            ? 'JEDI TEMPLE'
            : node.label;
      const sub =
        isCampaign && id === 'coruscant'
          ? 'STORY CAMPAIGN / ESCAPE THE ORDER'
          : isOrder66 && id === 'coruscant'
            ? 'CORUSCANT / ORDER 66'
            : node.sub;

      ctx.font = `700 ${Math.round(12 * dpr)}px "Segoe UI", Consolas, monospace`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(title, textX, ny - 2 * dpr);

      ctx.font = `600 ${Math.round(9.5 * dpr)}px "Segoe UI", Consolas, monospace`;
      ctx.fillStyle = accent;
      ctx.fillText(sub, textX, ny + 11 * dpr);
      ctx.restore();
    }
  }
}
