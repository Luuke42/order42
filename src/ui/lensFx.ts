import type { Game } from '../game';

interface RainDrop {
  x: number; // 0..1 normalized screen
  y: number;
  r: number; // normalized radius relative to min(w, h)
  vy: number;
  age: number;
  life: number;
  wobble: number;
}

interface LensFlare {
  color: string;
  x: number;
  y: number;
  intensity: number;
  age: number;
  life: number;
}

/**
 * Lightweight 2D camera-lens post-overlay:
 * - Translucent refracting rain droplets & high-speed radial water streaks on the lens during rain
 * - Subtle anamorphic glow / horizontal flare streaks on lightsaber clashes, Force Lightning, thunder & explosions
 * Runs at half resolution for minimal mobile GPU/CPU cost.
 */
export class LensFX {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private drops: RainDrop[] = [];
  private flares: LensFlare[] = [];
  private rainBlend = 0;
  private w = 0;
  private h = 0;
  private dirty = false;
  private lastDrawKey = '';
  private isMobile: boolean;

  constructor(private game: Game, parent: HTMLElement) {
    this.isMobile = game.input.isTouch || window.innerWidth < 820;
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'lensFx';
    this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:0;';
    parent.insertBefore(this.canvas, parent.firstChild);
    this.ctx = this.canvas.getContext('2d');
    this.resize();
    window.addEventListener('resize', () => this.resize());

    const dropCount = this.isMobile ? 16 : 26;
    for (let i = 0; i < dropCount; i++) {
      this.drops.push(this.spawnDrop(true));
    }
  }

  private resize() {
    const hiQuality = this.game.graphicsMode === 'quality';
    const scale = hiQuality ? 0.72 : this.isMobile ? 0.45 : 0.55;
    const maxW = hiQuality ? 1280 : this.isMobile ? 560 : 900;
    const maxH = hiQuality ? 720 : this.isMobile ? 340 : 520;
    this.w = Math.max(240, Math.min(maxW, Math.round(window.innerWidth * scale)));
    this.h = Math.max(160, Math.min(maxH, Math.round(window.innerHeight * scale)));
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    this.lastDrawKey = '';
  }

  private spawnDrop(randomAge = false): RainDrop {
    const life = 2.4 + Math.random() * 3.8;
    // Keep droplets slightly biased toward the outer lens rim so center combat stays crisp
    let x = Math.random();
    let y = Math.random();
    if (Math.hypot(x - 0.5, y - 0.5) < 0.24 && Math.random() < 0.65) {
      const a = Math.random() * Math.PI * 2;
      const dist = 0.28 + Math.random() * 0.28;
      x = Math.max(0.02, Math.min(0.98, 0.5 + Math.cos(a) * dist));
      y = Math.max(0.02, Math.min(0.98, 0.5 + Math.sin(a) * dist));
    }
    return {
      x,
      y,
      r: 0.009 + Math.random() * 0.017,
      vy: 0.014 + Math.random() * 0.036,
      age: randomAge ? Math.random() * life : 0,
      life,
      wobble: Math.random() * Math.PI * 2,
    };
  }

  /** Trigger a soft cinematic anamorphic lens flare (clashes, Force lightning, thunder, explosions). */
  triggerFlare(color: string, intensity = 0.55, x = 0.5, y = 0.48, life = 0.34) {
    if (this.flares.length >= 6) this.flares.shift();
    this.flares.push({ color, x, y, intensity: Math.min(1, intensity), age: 0, life });
  }

  update(dt: number) {
    if (!this || !this.ctx) return;
    const g = this.game;
    const ctx = this.ctx;
    const w = this.w, h = this.h;

    // Skip 2D lens droplet/glow compositing completely in Mobile & Performance graphics modes (removes 2D canvas layer from Android compositor)
    if (g.perfTier <= 1) {
      this.flares.length = 0;
      this.rainBlend = 0;
      if (this.dirty) {
        ctx.clearRect(0, 0, w, h);
        this.dirty = false;
        this.lastDrawKey = '';
      }
      if (this.canvas.style.display !== 'none') {
        this.canvas.style.display = 'none';
      }
      return;
    }
    if (this.canvas.style.display === 'none') {
      this.canvas.style.display = 'block';
    }

    const minDim = Math.min(w, h);

    // Determine active rain & ocean wave-skim spray on the camera lens
    const focusY = g.focusPos().y;
    const o66Rain = !!(g.order66?.active && focusY < 320);
    const o66Amt = o66Rain ? Math.min(1, Math.max(0, (320 - focusY) / 140)) : 0;
    const assaultKamino = !!(g.assault?.active && g.assault.mapId === 'kamino');
    const sprayAmt = g.assault?.active ? Math.min(1, (g.assault.waterSprayIntensity ?? 0) * 1.15) : 0;
    const targetRain = Math.max(o66Amt, assaultKamino ? 0.72 : 0, sprayAmt);
    const isWet = targetRain > 0.01;
    if (!isWet && this.rainBlend < 0.01) this.rainBlend = 0;
    else this.rainBlend += (targetRain - this.rainBlend) * Math.min(1, dt * (isWet ? 3.5 : 4.2));

    // Ambient plasma glow from ignited lightsaber / Force lightning / ship boost
    const mode = g.player.mode;
    const saberGlow = mode === 'foot' && g.player.avatar.saber.on ? 0.16 : 0;
    const boltGlow = mode === 'foot' && g.player.lightningActive ? 0.48 : 0;
    const boostGlow = (mode === 'ship' && g.activeShip?.boosting) || (mode === 'hover' && g.activeHover?.boosting) ? 0.32 : 0;

    // Step flares
    for (let i = this.flares.length - 1; i >= 0; i--) {
      this.flares[i].age += dt;
      if (this.flares[i].age >= this.flares[i].life) this.flares.splice(i, 1);
    }

    const active = this.rainBlend > 0.015 || this.flares.length > 0 || saberGlow > 0 || boltGlow > 0 || boostGlow > 0;
    if (!active) {
      if (this.dirty) {
        ctx.clearRect(0, 0, w, h);
        this.dirty = false;
        this.lastDrawKey = '';
      }
      return;
    }

    // Skip 2D canvas redraw when static ignited saber / boost glow state is unchanged frame-to-frame
    const weaponForm = g.player.avatar.saber.weaponForm;
    if (this.rainBlend <= 0.015 && this.flares.length === 0) {
      const saberKey = saberGlow > 0 ? weaponForm : 'off';
      const staticKey = `${saberKey}|${boltGlow > 0 ? 1 : 0}|${boostGlow > 0 ? 1 : 0}`;
      if (staticKey === this.lastDrawKey && this.dirty) return;
      this.lastDrawKey = staticKey;
    } else {
      this.lastDrawKey = '';
    }

    ctx.clearRect(0, 0, w, h);
    this.dirty = true;

    // 1. Subtle cinematic glow & anamorphic bloom
    const glowTotal = saberGlow + boltGlow + boostGlow;
    if (glowTotal > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      if (boltGlow > 0.01) {
        const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, minDim * 0.12, w * 0.5, h * 0.5, Math.max(w, h) * 0.65);
        grad.addColorStop(0, 'rgba(95, 225, 255, 0.16)');
        grad.addColorStop(0.55, 'rgba(55, 140, 255, 0.08)');
        grad.addColorStop(1, 'rgba(30, 80, 220, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        // Subtle horizontal anamorphic cyan streak across center
        const streak = ctx.createLinearGradient(0, h * 0.5, w, h * 0.5);
        streak.addColorStop(0, 'rgba(80, 210, 255, 0)');
        streak.addColorStop(0.5, 'rgba(155, 240, 255, 0.24)');
        streak.addColorStop(1, 'rgba(80, 210, 255, 0)');
        ctx.fillStyle = streak;
        ctx.fillRect(0, h * 0.485, w, h * 0.03);
      }
      if (saberGlow > 0.01) {
        const stanceColor =
          weaponForm === 'staff'
            ? '102, 240, 168'
            : weaponForm === 'crossguard'
              ? '200, 112, 255'
              : weaponForm === 'shoto'
                ? '86, 216, 255'
                : '232, 196, 104';
        const gS = ctx.createRadialGradient(w * 0.56, h * 0.56, minDim * 0.05, w * 0.56, h * 0.56, minDim * 0.52);
        gS.addColorStop(0, `rgba(${stanceColor}, 0.08)`);
        gS.addColorStop(1, `rgba(${stanceColor}, 0)`);
        ctx.fillStyle = gS;
        ctx.fillRect(0, 0, w, h);
      }
      if (boostGlow > 0.01) {
        const gB = ctx.createRadialGradient(w * 0.5, h * 0.5, minDim * 0.30, w * 0.5, h * 0.5, Math.max(w, h) * 0.68);
        gB.addColorStop(0, 'rgba(80, 210, 255, 0)');
        gB.addColorStop(1, 'rgba(70, 200, 255, 0.16)');
        ctx.fillStyle = gB;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.restore();
    }

    // 2. Dynamic triggered anamorphic lens flares (clashes, thunder, explosions)
    if (this.flares.length > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const f of this.flares) {
        const k = 1 - f.age / f.life;
        const a = f.intensity * k * k;
        const fx = f.x * w;
        const fy = f.y * h;
        const rad = minDim * (0.28 + 0.18 * f.intensity);
        const rg = ctx.createRadialGradient(fx, fy, 1, fx, fy, rad);
        rg.addColorStop(0, f.color);
        rg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = a * 0.45;
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.arc(fx, fy, rad, 0, Math.PI * 2);
        ctx.fill();

        // Crisp horizontal anamorphic streak
        const sw = w * (0.55 + 0.35 * f.intensity);
        const sh = Math.max(2, minDim * 0.018 * (0.5 + k));
        const lg = ctx.createLinearGradient(fx - sw * 0.5, fy, fx + sw * 0.5, fy);
        lg.addColorStop(0, 'rgba(0,0,0,0)');
        lg.addColorStop(0.5, f.color);
        lg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = a * 0.62;
        ctx.fillStyle = lg;
        ctx.fillRect(fx - sw * 0.5, fy - sh * 0.5, sw, sh);
      }
      ctx.restore();
    }

    // 3. Camera-lens rain droplets & high-speed radial water streaks
    if (this.rainBlend > 0.015) {
      const speed =
        mode === 'ship' && g.activeShip ? g.activeShip.speed :
        mode === 'hover' && g.activeHover ? Math.abs(g.activeHover.speed) :
        mode === 'foot' ? g.player.vel.length() : 0;
      const radialFactor = Math.max(0, Math.min(1, (speed - 14) / 48));

      ctx.save();
      for (let i = 0; i < this.drops.length; i++) {
        const d = this.drops[i];
        d.age += dt * (1 + radialFactor * 1.4);
        if (d.age >= d.life || d.y > 1.06 || d.x < -0.06 || d.x > 1.06) {
          this.drops[i] = this.spawnDrop(false);
          continue;
        }
        const dxCenter = d.x - 0.5;
        const dyCenter = d.y - 0.5;
        const distC = Math.hypot(dxCenter, dyCenter) || 0.001;
        // Gravity drip when slow + outward radial push across camera glass when speeding
        d.y += d.vy * (1 - radialFactor * 0.6) * dt;
        d.x += Math.sin(d.age * 2.2 + d.wobble) * 0.003 * dt;
        if (radialFactor > 0.02) {
          const push = (0.18 + distC * 0.85) * radialFactor * dt;
          d.x += (dxCenter / distC) * push;
          d.y += (dyCenter / distC) * push;
        }

        const fadeIn = Math.min(1, d.age / 0.18);
        const fadeOut = Math.min(1, (d.life - d.age) / 0.65);
        const alpha = this.rainBlend * fadeIn * fadeOut;
        if (alpha < 0.02) continue;

        const px = d.x * w;
        const py = d.y * h;
        const r = Math.max(2.2, d.r * minDim);

        ctx.save();
        ctx.translate(px, py);
        if (radialFactor > 0.08) {
          const ang = Math.atan2(dyCenter, dxCenter);
          ctx.rotate(ang);
          const stretch = 1 + radialFactor * (2.2 + distC * 3.0);
          ctx.scale(stretch, Math.max(0.55, 1 - radialFactor * 0.35));
        } else {
          // Slight teardrop elongation downward
          ctx.scale(0.92, 1.18);
        }

        // Subtle dark refractive rim + cool translucent lens interior
        const grad = ctx.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r);
        grad.addColorStop(0, `rgba(215, 238, 255, ${(0.22 * alpha).toFixed(3)})`);
        grad.addColorStop(0.68, `rgba(110, 148, 175, ${(0.12 * alpha).toFixed(3)})`);
        grad.addColorStop(0.92, `rgba(28, 42, 58, ${(0.28 * alpha).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(20, 30, 44, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();

        // Crisp specular rim highlight on top-left edge of water droplet
        ctx.fillStyle = `rgba(255, 255, 255, ${(0.52 * alpha).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(-r * 0.32, -r * 0.30, Math.max(1, r * 0.24), 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      }
      ctx.restore();
    }
  }
}
