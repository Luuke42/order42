import type { Game } from '../game';
import { SHIP_ABILITY_ICONS, UI_ICONS } from './uiIcons';

/**
 * Dual-Virtual-Stick responsive Mobile Touch Controls for Escape Order 42.
 * Sizing, full-radius travel, center deadzone, and exponential response curve (kennlinie)
 * calibrated after lukasroeseler/btsr (OmegaSim) for smooth low-end precision across
 * cars, hovercraft/podracers, starships, and on-foot combat.
 * All buttons and stick badges use pure vector symbols (zero text clutter) with a dedicated
 * left-hand Boost button across modes.
 */

const TOUCH_CSS = `
#touchUI{
  --stick-size:min(42vw,44vh,236px);
  --stick-b:max(14px,env(safe-area-inset-bottom));
  --stick-l:max(14px,env(safe-area-inset-left));
  --stick-r:max(14px,env(safe-area-inset-right));
  position:fixed;inset:0;pointer-events:none;z-index:6;user-select:none;-webkit-user-select:none;touch-action:none;display:none
}
.tStick{
  position:absolute;bottom:var(--stick-b);width:var(--stick-size);height:var(--stick-size);
  border-radius:50%;background:rgba(10,16,26,.20);border:2px solid rgba(145,224,255,.30);
  box-shadow:inset 0 0 20px rgba(95,216,255,.09);pointer-events:auto;touch-action:none
}
.tStick::before{
  content:"";position:absolute;left:50%;top:22%;width:1px;height:56%;
  background:rgba(255,255,255,.11);transform:translateX(-50%);pointer-events:none
}
.tStick::after{
  content:"";position:absolute;top:50%;left:22%;width:56%;height:1px;
  background:rgba(255,255,255,.11);transform:translateY(-50%);pointer-events:none
}
#tStickLeft{left:var(--stick-l)}
#tStickRight{right:var(--stick-r);border-color:rgba(255,216,115,.30);box-shadow:inset 0 0 20px rgba(255,216,95,.08)}
.tStickKnob{
  position:absolute;left:31%;top:31%;width:38%;height:38%;border-radius:50%;
  background:radial-gradient(circle at 35% 35%, rgba(175,238,255,.62), rgba(45,140,210,.34));
  border:1.5px solid rgba(255,255,255,.52);box-shadow:0 2px 10px rgba(0,0,0,.34);pointer-events:none
}
#tStickRightKnob{
  background:radial-gradient(circle at 35% 35%, rgba(255,234,165,.62), rgba(210,140,38,.34))
}
.tStickTag{
  position:absolute;bottom:6.5%;left:0;right:0;display:flex;align-items:center;justify-content:center;
  color:rgba(210,238,255,.46);pointer-events:none
}
.tStickTag svg{width:14px;height:14px}
#tBtns{
  position:absolute;right:var(--stick-r);bottom:calc(var(--stick-b) + var(--stick-size) + 10px);
  display:grid;grid-template-columns:repeat(3, minmax(46px, 1fr));width:var(--stick-size);gap:6px;pointer-events:none
}
#tBtns:empty,#tSubRow:empty{display:none !important}
.tBtn{
  position:relative;overflow:hidden;
  pointer-events:auto;touch-action:none;height:42px;border-radius:7px;
  clip-path:polygon(6px 0,100% 0,100% calc(100% - 6px),calc(100% - 6px) 100%,0 100%,0 6px);
  background:rgba(10,16,26,.72);border:1px solid rgba(95,216,255,.34);color:#eef8ff;
  display:flex;align-items:center;justify-content:center;
  padding:4px;box-shadow:0 2px 8px rgba(0,0,0,.28);transition:opacity .12s,border-color .12s
}
.tBtn svg.uiSym{
  width:21px;height:21px;pointer-events:none;
  filter:drop-shadow(0 1px 2px rgba(0,0,0,.55))
}
.tBtn.hot{background:rgba(182,38,44,.60);border-color:rgba(255,112,102,.72);color:#fff}
.tBtn.gold{background:rgba(195,140,24,.56);border-color:rgba(255,220,95,.74);color:#fff8dc}
.tBtn.cyan{background:rgba(22,126,184,.58);border-color:rgba(95,240,255,.76);color:#e6fbff}
.tBtn.tBoostBtn,.tBtn.shipBoost{
  background:linear-gradient(160deg,rgba(18,142,204,.68),rgba(14,88,150,.66));
  border-color:rgba(112,246,255,.88);color:#f2feff;
  box-shadow:0 0 12px rgba(72,224,255,.22),0 2px 8px rgba(0,0,0,.30)
}
.tBtn.active,.tBtn.abil-live{
  transform:scale(0.93);filter:brightness(1.32);
  border-color:#ffffff !important;box-shadow:0 0 14px rgba(130,244,255,.55)
}
.tBtn.cooling{opacity:.54}
.tBtnMeter{
  position:absolute;left:3px;right:3px;bottom:2px;height:2.5px;
  background:rgba(255,255,255,.14);pointer-events:none;border-radius:2px;overflow:hidden
}
.tBtnMeter > i{
  display:block;height:100%;width:100%;background:currentColor;
  transform-origin:left center;transition:transform .06s linear
}
#tSubRow{
  position:absolute;left:var(--stick-l);bottom:calc(var(--stick-b) + var(--stick-size) + 10px);
  display:flex;flex-wrap:nowrap;width:var(--stick-size);gap:6px;pointer-events:none
}
#tSubRow .tBtn{flex:1 1 0;min-width:0;height:40px}
#tSubRow .tBtn.tBoostBtn{flex:1.18 1 0}
#touchUI.ship-mode #tSubRow{
  display:flex;flex-wrap:nowrap;justify-content:space-between;align-items:center;
  width:var(--stick-size);gap:5px
}
#touchUI.ship-mode #tSubRow .tBtn.shipBoost{flex:1.12 1 0;height:44px}
#touchUI.ship-mode #tSubRow .tBtn.shipBlaster{flex:1.18 1 0;height:44px}
#touchUI.ship-mode #tSubRow .tBtn.shipAbil{flex:1 1 0;height:44px}
@media (max-width: 960px), (max-height: 540px){
  .tStickTag svg{width:12px;height:12px}
  #tBtns{gap:4px;bottom:calc(var(--stick-b) + var(--stick-size) + 8px)}
  .tBtn{height:34px;padding:3px;background:rgba(10,16,26,.50);border-radius:5px;clip-path:polygon(4px 0,100% 0,100% calc(100% - 4px),calc(100% - 4px) 100%,0 100%,0 4px)}
  .tBtn svg.uiSym{width:18px;height:18px}
  #tSubRow{gap:4px;bottom:calc(var(--stick-b) + var(--stick-size) + 8px)}
  #tSubRow .tBtn{height:34px}
  #touchUI.ship-mode #tSubRow{gap:4px}
  #touchUI.ship-mode #tSubRow .tBtn.shipBoost{height:38px}
  #touchUI.ship-mode #tSubRow .tBtn.shipBlaster{height:38px}
  #touchUI.ship-mode #tSubRow .tBtn.shipAbil{height:38px}
}
`;

type MeterId = 'shipBoost' | 'shipAb1' | 'shipAb2' | 'shipAb3' | 'corBoost' | 'hoverBoost';

interface BtnDef {
  icon: string;
  aria: string;
  cls?: string;
  key?: string;
  mouse?: 0 | 1 | 2;
  tap?: boolean;
  meter?: MeterId;
  onTap?: () => void;
}

/** OmegaSim-style signed power curve: gentle response near center, full 1.0 authority at outer edge. */
function kennlinie(v: number, expo: number): number {
  if (!(expo > 0) || expo === 1 || v === 0) return v;
  return Math.sign(v) * Math.pow(Math.abs(v), expo);
}

/**
 * Shapes raw normalized virtual stick coordinates [-1..1] using a radial deadzone,
 * optional per-axis deadzone (prevents accidental throttle/roll cross-axis drift in vehicles),
 * and OmegaSim's non-linear power curve so initial thumb movement is calm and precise.
 */
export function shapeTouchStick(
  rawX: number,
  rawY: number,
  radialDz: number,
  expo: number,
  axisDz = 0,
): [number, number] {
  const mag = Math.hypot(rawX, rawY);
  if (mag <= radialDz) return [0, 0];
  const normMag = Math.min(1, (mag - radialDz) / (1 - radialDz));
  const curvedMag = Math.pow(normMag, expo);
  let sx = (rawX / mag) * curvedMag;
  let sy = (rawY / mag) * curvedMag;

  if (axisDz > 0) {
    const ax = Math.abs(rawX);
    const ay = Math.abs(rawY);
    if (ax <= axisDz) {
      sx = 0;
    } else {
      const ux = Math.min(1, (ax - axisDz) / (1 - axisDz));
      sx = kennlinie(Math.sign(rawX) * ux, expo);
    }
    if (ay <= axisDz) {
      sy = 0;
    } else {
      const uy = Math.min(1, (ay - axisDz) / (1 - axisDz));
      sy = kennlinie(Math.sign(rawY) * uy, expo);
    }
    const outMag = Math.hypot(sx, sy);
    if (outMag > 1) {
      sx /= outMag;
      sy /= outMag;
    }
  }
  return [sx, sy];
}

export class TouchControls {
  private root: HTMLDivElement;
  private leftZone: HTMLDivElement;
  private leftKnob: HTMLDivElement;
  private rightZone: HTMLDivElement;
  private rightKnob: HTMLDivElement;
  private leftTag: HTMLDivElement;
  private rightTag: HTMLDivElement;
  private btnGrid: HTMLDivElement;
  private subRow: HTMLDivElement;
  private leftTouchId: number | null = null;
  private rightTouchId: number | null = null;
  private leftPointerId: number | null = null;
  private rightPointerId: number | null = null;
  private lastSignature = '';
  private activeHolds = new Map<HTMLElement, () => void>();
  private meteredBtns = new Map<MeterId, { btn: HTMLButtonElement; bar: HTMLElement }>();

  constructor(private game: Game) {
    const st = document.createElement('style');
    st.textContent = TOUCH_CSS;
    document.head.appendChild(st);

    this.root = document.createElement('div');
    this.root.id = 'touchUI';
    this.root.innerHTML = `
      <div id="tStickLeft" class="tStick"><div id="tStickLeftKnob" class="tStickKnob"></div><div id="tLeftTag" class="tStickTag">${UI_ICONS.stickMove}</div></div>
      <div id="tStickRight" class="tStick"><div id="tStickRightKnob" class="tStickKnob"></div><div id="tRightTag" class="tStickTag">${UI_ICONS.stickAim}</div></div>
      <div id="tSubRow"></div>
      <div id="tBtns"></div>
    `;
    document.body.appendChild(this.root);
    this.leftZone = this.root.querySelector('#tStickLeft')!;
    this.leftKnob = this.root.querySelector('#tStickLeftKnob')!;
    this.rightZone = this.root.querySelector('#tStickRight')!;
    this.rightKnob = this.root.querySelector('#tStickRightKnob')!;
    this.leftTag = this.root.querySelector('#tLeftTag')!;
    this.rightTag = this.root.querySelector('#tRightTag')!;
    this.btnGrid = this.root.querySelector('#tBtns')!;
    this.subRow = this.root.querySelector('#tSubRow')!;

    this.bindLeftStick();
    this.bindRightStick();
  }

  private bindLeftStick() {
    const updateKnob = (clientX: number, clientY: number) => {
      const r = this.leftZone.getBoundingClientRect();
      // Full stick radius R = width / 2 (OmegaSim vfTouchBauen) for generous physical thumb travel
      const radius = Math.max(32, r.width * 0.5);
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      let rawX = (clientX - cx) / radius;
      let rawY = (clientY - cy) / radius;
      const len = Math.hypot(rawX, rawY);
      if (len > 1) {
        rawX /= len;
        rawY /= len;
      }
      // Keep the 38% knob visually seated inside the outer ring (max offset = 62% of radius = 31% of width)
      const visR = radius * 0.62;
      this.leftKnob.style.transform = `translate(${(rawX * visR).toFixed(1)}px, ${(rawY * visR).toFixed(1)}px)`;

      const mode = this.game.player.mode;
      const inCoruscant = !!this.game.coruscantCity?.active;
      const isVehicle = mode === 'car' || mode === 'hover' || mode === 'ship' || inCoruscant;
      const [sx, sy] = shapeTouchStick(rawX, rawY, 0.10, isVehicle ? 1.85 : 1.72, isVehicle ? 0.08 : 0);

      const inp = this.game.input;
      inp.virtualStick.active = true;
      inp.virtualStick.lx = sx;
      inp.virtualStick.ly = sy;
    };

    const resetKnob = () => {
      this.leftTouchId = null;
      this.leftPointerId = null;
      this.leftKnob.style.transform = 'translate(0px, 0px)';
      const inp = this.game.input;
      inp.virtualStick.active = false;
      inp.virtualStick.lx = 0;
      inp.virtualStick.ly = 0;
    };

    this.leftZone.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.leftTouchId !== null) return;
      const t = e.changedTouches[0];
      if (!t) return;
      this.leftTouchId = t.identifier;
      updateKnob(t.clientX, t.clientY);
    }, { passive: false });

    this.leftZone.addEventListener('touchmove', (e) => {
      e.preventDefault();
      e.stopPropagation();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === this.leftTouchId) { updateKnob(t.clientX, t.clientY); break; }
      }
    }, { passive: false });

    const onEnd = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.leftTouchId) { resetKnob(); break; }
      }
    };
    this.leftZone.addEventListener('touchend', onEnd, { passive: true });
    this.leftZone.addEventListener('touchcancel', onEnd, { passive: true });

    // Non-touch pointer support (hybrid laptops / desktop touch-mode testing)
    this.leftZone.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || this.leftPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.leftPointerId = e.pointerId;
      try { this.leftZone.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      updateKnob(e.clientX, e.clientY);
    });
    this.leftZone.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || this.leftPointerId !== e.pointerId) return;
      if ((e.buttons & 1) === 0) { resetKnob(); return; }
      updateKnob(e.clientX, e.clientY);
    });
    const onPtrEnd = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' && this.leftPointerId === e.pointerId) resetKnob();
    };
    this.leftZone.addEventListener('pointerup', onPtrEnd);
    this.leftZone.addEventListener('pointercancel', onPtrEnd);
  }

  private bindRightStick() {
    const updateKnob = (clientX: number, clientY: number) => {
      const r = this.rightZone.getBoundingClientRect();
      const radius = Math.max(32, r.width * 0.5);
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      let rawX = (clientX - cx) / radius;
      let rawY = (clientY - cy) / radius;
      const len = Math.hypot(rawX, rawY);
      if (len > 1) {
        rawX /= len;
        rawY /= len;
      }
      const visR = radius * 0.62;
      this.rightKnob.style.transform = `translate(${(rawX * visR).toFixed(1)}px, ${(rawY * visR).toFixed(1)}px)`;

      // Quadratic fine-aim response (OmegaSim vfStickSetzen s*s) so small thumb motions aim smoothly
      const mode = this.game.player.mode;
      const axisDz = mode === 'hover' ? 0.07 : 0;
      const [sx, sy] = shapeTouchStick(rawX, rawY, 0.11, 2.0, axisDz);

      const inp = this.game.input;
      inp.virtualStick.rightActive = true;
      inp.virtualStick.rx = sx;
      inp.virtualStick.ry = sy;
    };

    const resetKnob = () => {
      this.rightTouchId = null;
      this.rightPointerId = null;
      this.rightKnob.style.transform = 'translate(0px, 0px)';
      const inp = this.game.input;
      inp.virtualStick.rightActive = false;
      inp.virtualStick.rx = 0;
      inp.virtualStick.ry = 0;
    };

    this.rightZone.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.rightTouchId !== null) return;
      const t = e.changedTouches[0];
      if (!t) return;
      this.rightTouchId = t.identifier;
      updateKnob(t.clientX, t.clientY);
    }, { passive: false });

    this.rightZone.addEventListener('touchmove', (e) => {
      e.preventDefault();
      e.stopPropagation();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === this.rightTouchId) { updateKnob(t.clientX, t.clientY); break; }
      }
    }, { passive: false });

    const onEnd = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.rightTouchId) { resetKnob(); break; }
      }
    };
    this.rightZone.addEventListener('touchend', onEnd, { passive: true });
    this.rightZone.addEventListener('touchcancel', onEnd, { passive: true });

    this.rightZone.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || this.rightPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.rightPointerId = e.pointerId;
      try { this.rightZone.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      updateKnob(e.clientX, e.clientY);
    });
    this.rightZone.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || this.rightPointerId !== e.pointerId) return;
      if ((e.buttons & 1) === 0) { resetKnob(); return; }
      updateKnob(e.clientX, e.clientY);
    });
    const onPtrEnd = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' && this.rightPointerId === e.pointerId) resetKnob();
    };
    this.rightZone.addEventListener('pointerup', onPtrEnd);
    this.rightZone.addEventListener('pointercancel', onPtrEnd);
  }

  private releaseAllHolds() {
    for (const fn of this.activeHolds.values()) fn();
    this.activeHolds.clear();
  }

  private renderButtons(main: BtnDef[], sub: BtnDef[]) {
    this.releaseAllHolds();
    this.meteredBtns.clear();
    this.btnGrid.innerHTML = '';
    this.subRow.innerHTML = '';

    const wire = (container: HTMLElement, def: BtnDef) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tBtn' + (def.cls ? ' ' + def.cls : '');
      b.setAttribute('aria-label', def.aria);
      b.title = def.aria;
      b.innerHTML = def.meter
        ? `${def.icon}<span class="tBtnMeter"><i></i></span>`
        : def.icon;
      if (def.meter) {
        const bar = b.querySelector('.tBtnMeter > i') as HTMLElement | null;
        if (bar) this.meteredBtns.set(def.meter, { btn: b, bar });
      }
      const inp = this.game.input;

      const down = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        b.classList.add('active');
        if (def.onTap) { def.onTap(); return; }
        if (def.tap && def.key) { inp.virtualPress(def.key); return; }
        if (def.key) {
          inp.virtualHold(def.key, true);
          this.activeHolds.set(b, () => { inp.virtualHold(def.key!, false); b.classList.remove('active'); });
        } else if (def.mouse !== undefined) {
          inp.virtualMouse(def.mouse, true);
          this.activeHolds.set(b, () => { inp.virtualMouse(def.mouse!, false); b.classList.remove('active'); });
        }
      };
      const up = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        b.classList.remove('active');
        const rel = this.activeHolds.get(b);
        if (rel) { rel(); this.activeHolds.delete(b); }
      };

      b.addEventListener('touchstart', down, { passive: false });
      b.addEventListener('touchend', up, { passive: false });
      b.addEventListener('touchcancel', up, { passive: false });
      b.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch') down(e); });
      b.addEventListener('pointerup', (e) => { if (e.pointerType !== 'touch') up(e); });
      b.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') up(e); });
      container.appendChild(b);
    };

    for (const d of main) wire(this.btnGrid, d);
    for (const d of sub) wire(this.subRow, d);
  }

  private updateLiveMeters(mode: string, inCoruscant: boolean) {
    if (this.meteredBtns.size === 0) return;

    const apply = (id: MeterId, frac: number, live: boolean, cooling: boolean) => {
      const m = this.meteredBtns.get(id);
      if (!m) return;
      const f = Math.max(0, Math.min(1, frac));
      m.bar.style.transform = `scaleX(${f.toFixed(3)})`;
      m.btn.classList.toggle('abil-live', live);
      m.btn.classList.toggle('cooling', cooling);
    };

    if (inCoruscant && this.game.coruscantCity) {
      const cc = this.game.coruscantCity;
      apply('corBoost', cc.boost / Math.max(1, cc.spec.boostCap), cc.boosting, cc.boost <= 2);
      return;
    }

    if (mode === 'hover' && this.game.activeHover) {
      const hv = this.game.activeHover;
      apply('hoverBoost', hv.boost / 100, hv.boosting, hv.heat >= 0.98 || hv.boost <= 2);
      return;
    }

    if (mode === 'ship') {
      const sh = this.game.activeShip ?? this.game.ship;
      apply('shipBoost', sh.boost / 100, sh.boosting, sh.boost <= 1);
      const ab1 = sh.getAbilityStatus(1);
      if (ab1.id !== 'afterburner') {
        apply('shipAb1', ab1.fillFrac, ab1.active, !ab1.ready && !ab1.active);
      }
      const ab2 = sh.getAbilityStatus(2);
      apply('shipAb2', ab2.fillFrac, ab2.active, !ab2.ready && !ab2.active);
      const ab3 = sh.getAbilityStatus(3);
      apply('shipAb3', ab3.fillFrac, ab3.active, !ab3.ready && !ab3.active);
    }
  }

  shouldShow(): boolean {
    const inp = this.game.input;
    if (!this.game.started || this.game.paused || this.game.hud.showBig || this.game.hud.showHelp) return false;
    if (this.game.assault?.active && this.game.assault.hideHudForMatchEnd) return false;
    if (this.game.republicCommando?.active) {
      const ph = this.game.republicCommando.getHudState().phase;
      if (ph === 'intro' || ph === 'finale') return false;
    }
    if (this.game.campaign?.active && this.game.campaign.isCutsceneActive()) return false;
    if (this.game.nonnah?.active && this.game.nonnah.isCutsceneActive()) return false;
    if (this.game.corellia?.active && this.game.corellia.isCutsceneActive()) return false;
    if (this.game.kile2?.active && this.game.kile2.isCutsceneActive()) return false;
    if (this.game.rogue?.active && this.game.rogue.isCutsceneActive()) return false;
    if (this.game.sullust?.active && (this.game.sullust.inHangar || this.game.sullust.isLaunchingFromHangar)) return false;
    if (this.game.jediStarfighter?.active && (this.game.jediStarfighter.inHangar || this.game.jediStarfighter.isLaunchingFromHangar)) return false;
    if (inp.touchControlsMode === 'off') return false;
    if (inp.touchControlsMode === 'on') return true;
    return inp.isTouch && !inp.pad.connected;
  }

  update() {
    const vis = this.shouldShow();
    this.root.style.display = vis ? 'block' : 'none';
    if (!vis) {
      if (this.activeHolds.size > 0) this.releaseAllHolds();
      return;
    }

    const mode = this.game.player.mode;
    const inCoruscant = !!this.game.coruscantCity?.active;
    const inRc = !!this.game.republicCommando?.active;
    this.root.classList.toggle('ship-mode', mode === 'ship' || inCoruscant);
    const saber = this.game.player.saberOn;
    const isPod = mode === 'hover' && this.game.activeHover?.kind === 'podracer';
    const inPodCircuit = !!this.game.podrace?.active;
    const inO66 = !!this.game.order66?.active;
    const shipVar = mode === 'ship' ? (this.game.activeShip?.variant ?? 'starfighter') : '';
    const corKind = inCoruscant ? this.game.coruscantCity.modeKind : '';
    const sig = `${mode}:${saber ? 1 : 0}:${isPod ? 1 : 0}:${inPodCircuit ? 1 : 0}:${inO66 ? 1 : 0}:${inRc ? 1 : 0}:${shipVar}:${corKind}`;
    if (sig !== this.lastSignature) {
      this.lastSignature = sig;
      this.rebuildLayout(mode, inCoruscant, saber, isPod, inPodCircuit, inO66, inRc);
    }

    this.updateLiveMeters(mode, inCoruscant);
  }

  private rebuildLayout(
    mode: string,
    inCoruscant: boolean,
    saber: boolean,
    isPod: boolean,
    inPodCircuit: boolean,
    inO66: boolean,
    inRc = false,
  ) {
    if (inRc) {
      this.leftTag.innerHTML = UI_ICONS.stickMove;
      this.rightTag.innerHTML = UI_ICONS.stickAim;
      const main: BtnDef[] = [
        { icon: UI_ICONS.block, aria: 'ADS Zoom', cls: 'cyan', mouse: 2 },
        { icon: UI_ICONS.blaster, aria: 'Fire DC-17m', cls: 'hot', mouse: 0 },
        { icon: UI_ICONS.reset, aria: 'Reload', key: 'KeyR', tap: true },
      ];
      const sub: BtnDef[] = [
        { icon: UI_ICONS.repair, aria: 'Order / Breach / Revive', cls: 'gold', key: 'KeyF' },
        { icon: UI_ICONS.attack, aria: 'Vibroblade Melee', cls: 'cyan', key: 'KeyV', tap: true },
      ];
      this.renderButtons(main, sub);
      return;
    }

    if (inCoruscant) {
      this.leftTag.innerHTML = UI_ICONS.stickFlight;
      this.rightTag.innerHTML = UI_ICONS.stickAim;
      const sub: BtnDef[] = [
        { icon: UI_ICONS.boost, aria: 'Boost', cls: 'cyan shipBoost', key: 'ShiftLeft', meter: 'corBoost' },
        { icon: UI_ICONS.blaster, aria: 'Fire Blasters', cls: 'hot shipBlaster', mouse: 0 },
        this.game.coruscantCity.modeKind === 'freeroam'
          ? { icon: UI_ICONS.chase, aria: 'Episode II Pursuit', cls: 'gold shipAbil', key: 'KeyG', tap: true }
          : { icon: UI_ICONS.camera, aria: 'Cycle Camera', cls: 'gold shipAbil', key: 'KeyC', tap: true },
      ];
      this.renderButtons([], sub);
      return;
    }

    if (mode === 'foot') {
      this.leftTag.innerHTML = UI_ICONS.stickMove;
      this.rightTag.innerHTML = UI_ICONS.stickAim;
      const main: BtnDef[] = saber
        ? [
            { icon: UI_ICONS.forceCast, aria: 'Cast Force Power', cls: 'cyan', key: 'KeyV' },
            { icon: UI_ICONS.block, aria: 'Saber Block', cls: 'cyan', mouse: 2 },
            { icon: UI_ICONS.attack, aria: 'Saber Attack', cls: 'hot', mouse: 0 },
            { icon: UI_ICONS.forceNext, aria: 'Next Force Power', key: 'KeyE', tap: true },
            { icon: UI_ICONS.roll, aria: 'Evade / Roll', key: 'KeyC', tap: true },
            { icon: UI_ICONS.jump, aria: 'Force Jump', cls: 'gold', key: 'Space', tap: true },
          ]
        : [
            { icon: UI_ICONS.saber, aria: 'Ignite Lightsaber', cls: 'cyan', key: 'KeyT', tap: true },
            { icon: UI_ICONS.forceCast, aria: 'Cast Force Power', cls: 'gold', key: 'KeyV' },
            { icon: UI_ICONS.jump, aria: 'Jump', key: 'Space', tap: true },
            { icon: UI_ICONS.staff, aria: 'Toggle Dual-Blade Staff', cls: 'cyan', key: 'KeyU', tap: true },
            { icon: UI_ICONS.roll, aria: 'Dodge Roll', key: 'KeyC', tap: true },
            { icon: UI_ICONS.exit, aria: 'Enter Vehicle', cls: 'cyan', key: 'KeyF', tap: true },
          ];
      const sub: BtnDef[] = saber
        ? [
            { icon: UI_ICONS.boost, aria: 'Speed Boost', cls: 'cyan tBoostBtn', key: 'ControlLeft' },
            { icon: UI_ICONS.forcePrev, aria: 'Previous Force Power', key: 'KeyQ', tap: true },
            { icon: UI_ICONS.staff, aria: 'Toggle Dual-Blade Staff', cls: 'cyan', key: 'KeyU', tap: true },
            { icon: UI_ICONS.holster, aria: 'Holster Lightsaber', key: 'KeyT', tap: true },
          ]
        : [
            { icon: UI_ICONS.boost, aria: 'Sprint Boost', cls: 'cyan tBoostBtn', key: 'ShiftLeft' },
            { icon: UI_ICONS.forceNext, aria: 'Next Force Power', key: 'KeyE', tap: true },
            { icon: UI_ICONS.staff, aria: 'Toggle Dual-Blade Staff', cls: 'cyan', key: 'KeyU', tap: true },
            { icon: UI_ICONS.attack, aria: 'Saber Attack', cls: 'hot', mouse: 0 },
          ];
      this.renderButtons(main, sub);
    } else if (mode === 'skate') {
      this.leftTag.innerHTML = UI_ICONS.stickMove;
      this.rightTag.innerHTML = UI_ICONS.stickMove;
      const main: BtnDef[] = [
        { icon: UI_ICONS.kickflip, aria: 'Kickflip', cls: 'cyan', key: 'KeyQ' },
        { icon: UI_ICONS.heelflip, aria: 'Heelflip', cls: 'cyan', key: 'KeyE' },
        { icon: UI_ICONS.treFlip, aria: '360 Flip', cls: 'gold', key: 'KeyR', tap: true },
        { icon: UI_ICONS.grab, aria: 'Indy Grab', key: 'KeyC' },
        { icon: UI_ICONS.brake, aria: 'Brake', key: 'KeyS' },
        { icon: UI_ICONS.ollie, aria: 'Ollie', cls: 'hot', key: 'Space', tap: true },
      ];
      const sub: BtnDef[] = [
        { icon: UI_ICONS.boost, aria: 'Push Boost', cls: 'cyan tBoostBtn', key: 'KeyW' },
        { icon: UI_ICONS.hardflip, aria: 'Hardflip', key: 'KeyT', tap: true },
        { icon: UI_ICONS.exit, aria: 'Dismount Board', key: 'KeyB', tap: true },
      ];
      this.renderButtons(main, sub);
    } else if (mode === 'car') {
      this.leftTag.innerHTML = UI_ICONS.stickSteer;
      this.rightTag.innerHTML = UI_ICONS.stickAim;
      const main: BtnDef[] = [
        { icon: UI_ICONS.shiftDown, aria: 'Shift Down', key: 'KeyQ', tap: true },
        { icon: UI_ICONS.shiftUp, aria: 'Shift Up', key: 'KeyE', tap: true },
        { icon: UI_ICONS.gas, aria: 'Throttle', cls: 'gold', key: 'KeyW' },
        { icon: UI_ICONS.tc, aria: 'Traction Control', key: 'KeyC', tap: true },
        { icon: UI_ICONS.drift, aria: 'Handbrake Drift', cls: 'cyan', key: 'Space' },
        { icon: UI_ICONS.brake, aria: 'Brake / Reverse', cls: 'hot', key: 'KeyS' },
      ];
      const sub: BtnDef[] = [
        { icon: UI_ICONS.boost, aria: 'Nitro Boost', cls: 'cyan tBoostBtn', key: 'ShiftLeft' },
        { icon: UI_ICONS.reset, aria: 'Reset to Track', key: 'KeyR', tap: true },
        { icon: UI_ICONS.exit, aria: 'Exit Car', key: 'KeyF', tap: true },
      ];
      this.renderButtons(main, sub);
    } else if (mode === 'hover') {
      this.leftTag.innerHTML = UI_ICONS.stickSteer;
      this.rightTag.innerHTML = isPod ? UI_ICONS.stickTilt : UI_ICONS.stickAim;
      const main: BtnDef[] = isPod
        ? [
            { icon: UI_ICONS.tiltL, aria: 'Bank Left', cls: 'cyan', key: 'KeyQ' },
            { icon: UI_ICONS.tiltR, aria: 'Bank Right', cls: 'cyan', key: 'KeyE' },
            { icon: UI_ICONS.repair, aria: 'Pit Repair', cls: 'gold', key: 'KeyC' },
            { icon: UI_ICONS.drift, aria: 'Airbrake Carve', cls: 'cyan', key: 'Space' },
            { icon: UI_ICONS.brake, aria: 'Airbrake', key: 'KeyS' },
            { icon: UI_ICONS.gas, aria: 'Throttle', cls: 'hot', key: 'KeyW' },
          ]
        : [
            { icon: UI_ICONS.drift, aria: 'Repulsor Carve', cls: 'cyan', key: 'Space' },
            { icon: UI_ICONS.brake, aria: 'Brake', key: 'KeyS' },
            { icon: UI_ICONS.gas, aria: 'Throttle', cls: 'hot', key: 'KeyW' },
          ];
      const sub: BtnDef[] = inPodCircuit
        ? [
            { icon: UI_ICONS.boost, aria: 'Engine Boost', cls: 'cyan tBoostBtn', key: 'ShiftLeft', meter: 'hoverBoost' },
            { icon: UI_ICONS.reset, aria: 'Reset Podracer', key: 'KeyR', tap: true },
          ]
        : [
            { icon: UI_ICONS.boost, aria: 'Engine Boost', cls: 'cyan tBoostBtn', key: 'ShiftLeft', meter: 'hoverBoost' },
            { icon: UI_ICONS.reset, aria: 'Reset Craft', key: 'KeyR', tap: true },
            { icon: UI_ICONS.exit, aria: 'Exit Craft', key: 'KeyF', tap: true },
          ];
      this.renderButtons(main, sub);
    } else if (mode === 'ship') {
      this.leftTag.innerHTML = UI_ICONS.stickFlight;
      this.rightTag.innerHTML = UI_ICONS.stickAim;
      const sh = this.game.activeShip ?? this.game.ship;
      const ab1 = sh.getAbilityStatus(1);
      const ab2 = sh.getAbilityStatus(2);
      const ab3 = sh.getAbilityStatus(3);
      const ab2Icon = SHIP_ABILITY_ICONS[ab2.id] ?? UI_ICONS.blaster;
      const ab3Icon = SHIP_ABILITY_ICONS[ab3.id] ?? UI_ICONS.repair;
      const main: BtnDef[] = sh.barrelCount >= 2
        ? [{ icon: UI_ICONS.blaster, aria: `Fire-Link (${sh.fireLinkMode}x)`, cls: 'cyan shipAbil', key: 'KeyU', tap: true }]
        : [];
      // Dedicated Boost button is always leftmost above the left stick, followed by Blaster and tactical abilities
      const sub: BtnDef[] =
        ab1.id === 'afterburner'
          ? [
              { icon: UI_ICONS.boost, aria: ab1.title, cls: 'cyan shipBoost', key: 'ShiftLeft', meter: 'shipBoost' },
              { icon: UI_ICONS.blaster, aria: 'Fire Lasers', cls: 'hot shipBlaster', mouse: 0 },
              { icon: ab2Icon, aria: ab2.title, cls: 'gold shipAbil', key: 'KeyE', tap: true, meter: 'shipAb2' },
              { icon: ab3Icon, aria: ab3.title, cls: 'cyan shipAbil', key: 'KeyR', tap: true, meter: 'shipAb3' },
            ]
          : [
              { icon: UI_ICONS.boost, aria: 'Sublight Boost', cls: 'cyan shipBoost', key: 'KeyZ', meter: 'shipBoost' },
              { icon: UI_ICONS.blaster, aria: 'Fire Lasers', cls: 'hot shipBlaster', mouse: 0 },
              {
                icon: SHIP_ABILITY_ICONS[ab1.id] ?? UI_ICONS.repair,
                aria: ab1.title,
                cls: 'cyan shipAbil',
                key: 'ShiftLeft',
                tap: ab1.mode === 'tap',
                meter: 'shipAb1',
              },
              { icon: ab2Icon, aria: ab2.title, cls: 'gold shipAbil', key: 'KeyE', tap: true, meter: 'shipAb2' },
              { icon: ab3Icon, aria: ab3.title, cls: 'cyan shipAbil', key: 'KeyR', tap: true, meter: 'shipAb3' },
            ];
      this.renderButtons(main, sub);
    }
  }
}
