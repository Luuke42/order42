import type { Game } from '../game';

/**
 * Dual-Virtual-Stick responsive Mobile Touch Controls for Escape Order 42.
 * Sizing, full-radius travel, center deadzone, and exponential response curve (kennlinie)
 * calibrated after lukasroeseler/btsr (OmegaSim) for smooth low-end precision across
 * cars, hovercraft/podracers, starships, and on-foot combat.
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
  position:absolute;bottom:7%;left:0;right:0;text-align:center;font-size:9px;font-weight:800;
  letter-spacing:.09em;color:rgba(220,242,255,.56);pointer-events:none;text-transform:uppercase
}
#tBtns{
  position:absolute;right:var(--stick-r);bottom:calc(var(--stick-b) + var(--stick-size) + 10px);
  display:grid;grid-template-columns:repeat(3, minmax(46px, 1fr));width:var(--stick-size);gap:6px;pointer-events:none
}
#tBtns:empty,#tSubRow:empty{display:none !important}
.tBtn{
  pointer-events:auto;touch-action:none;height:38px;border-radius:7px;
  clip-path:polygon(6px 0,100% 0,100% calc(100% - 6px),calc(100% - 6px) 100%,0 100%,0 6px);
  background:rgba(10,16,26,.72);border:1px solid rgba(95,216,255,.32);color:#eef8ff;
  font-size:9.5px;font-weight:700;letter-spacing:.03em;text-transform:uppercase;
  display:flex;align-items:center;justify-content:center;text-align:center;line-height:1.1;
  padding:2px 3px;box-shadow:0 2px 8px rgba(0,0,0,.26)
}
.tBtn.hot{background:rgba(180,38,44,.58);border-color:rgba(255,110,100,.68);color:#fff}
.tBtn.gold{background:rgba(195,140,24,.56);border-color:rgba(255,220,95,.72);color:#fff8dc}
.tBtn.cyan{background:rgba(24,125,180,.56);border-color:rgba(95,240,255,.72);color:#e6fbff}
.tBtn.active{transform:scale(0.93);filter:brightness(1.35)}
#tSubRow{
  position:absolute;left:var(--stick-l);bottom:calc(var(--stick-b) + var(--stick-size) + 10px);
  display:flex;flex-wrap:wrap;width:var(--stick-size);gap:6px;pointer-events:none
}
#tSubRow .tBtn{flex:1 1 42px;min-width:42px;height:34px;font-size:8.5px}
#touchUI.ship-mode #tSubRow{
  display:flex;flex-wrap:nowrap;justify-content:space-between;align-items:center;
  width:var(--stick-size);gap:5px
}
#touchUI.ship-mode #tSubRow .tBtn.shipBlaster{
  flex:1.18 1 0;height:40px;font-size:9.5px;letter-spacing:.05em
}
#touchUI.ship-mode #tSubRow .tBtn.shipAbil{
  flex:1 1 0;height:40px;font-size:8.5px;letter-spacing:.03em
}
@media (max-width: 960px), (max-height: 540px){
  .tStickTag{font-size:7.5px;letter-spacing:.07em}
  #tBtns{gap:4px;bottom:calc(var(--stick-b) + var(--stick-size) + 8px)}
  .tBtn{height:28px;font-size:7.5px;padding:1px 2px;background:rgba(10,16,26,.46);border-radius:5px;clip-path:polygon(4px 0,100% 0,100% calc(100% - 4px),calc(100% - 4px) 100%,0 100%,0 4px)}
  #tSubRow{gap:4px;bottom:calc(var(--stick-b) + var(--stick-size) + 8px)}
  #tSubRow .tBtn{min-width:36px;height:26px;font-size:7px}
  #touchUI.ship-mode #tSubRow{gap:4px}
  #touchUI.ship-mode #tSubRow .tBtn.shipBlaster{height:34px;font-size:8.5px;letter-spacing:.04em}
  #touchUI.ship-mode #tSubRow .tBtn.shipAbil{height:34px;font-size:7.5px;letter-spacing:.02em;min-width:0}
}
`;

interface BtnDef {
  label: string;
  cls?: string;
  key?: string;
  mouse?: 0 | 1 | 2;
  tap?: boolean;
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

  constructor(private game: Game) {
    const st = document.createElement('style');
    st.textContent = TOUCH_CSS;
    document.head.appendChild(st);

    this.root = document.createElement('div');
    this.root.id = 'touchUI';
    this.root.innerHTML = `
      <div id="tStickLeft" class="tStick"><div id="tStickLeftKnob" class="tStickKnob"></div><div id="tLeftTag" class="tStickTag">MOVE</div></div>
      <div id="tStickRight" class="tStick"><div id="tStickRightKnob" class="tStickKnob"></div><div id="tRightTag" class="tStickTag">LOOK</div></div>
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
      const isVehicle = mode === 'car' || mode === 'hover' || mode === 'ship';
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
    this.btnGrid.innerHTML = '';
    this.subRow.innerHTML = '';

    const wire = (container: HTMLElement, def: BtnDef) => {
      const b = document.createElement('button');
      b.className = 'tBtn' + (def.cls ? ' ' + def.cls : '');
      b.textContent = def.label;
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

  shouldShow(): boolean {
    const inp = this.game.input;
    if (!this.game.started || this.game.paused || this.game.hud.showBig || this.game.hud.showHelp) return false;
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
    this.root.classList.toggle('ship-mode', mode === 'ship' || inCoruscant);
    const saber = this.game.player.saberOn;
    const isPod = mode === 'hover' && this.game.activeHover?.kind === 'podracer';
    const inO66 = !!this.game.order66?.active;
    const shipVar = mode === 'ship' ? (this.game.activeShip?.variant ?? 'starfighter') : '';
    const corKind = inCoruscant ? this.game.coruscantCity.modeKind : '';
    const sig = `${mode}:${saber ? 1 : 0}:${isPod ? 1 : 0}:${inO66 ? 1 : 0}:${shipVar}:${corKind}`;
    if (sig === this.lastSignature) return;
    this.lastSignature = sig;

    if (inCoruscant) {
      this.leftTag.textContent = 'THR/TURN';
      this.rightTag.textContent = 'PITCH/AIM';
      const sub: BtnDef[] = [
        { label: 'Blaster', cls: 'hot shipBlaster', mouse: 0 },
        { label: 'Boost', cls: 'cyan shipAbil', key: 'ShiftLeft' },
        this.game.coruscantCity.modeKind === 'freeroam'
          ? { label: 'Ep2 Chase', cls: 'gold shipAbil', key: 'KeyG', tap: true }
          : { label: 'Cam', cls: 'gold shipAbil', key: 'KeyC', tap: true },
      ];
      this.renderButtons([], sub);
      return;
    }

    if (mode === 'foot') {
      this.leftTag.textContent = 'MOVE';
      this.rightTag.textContent = 'LOOK';
      const main: BtnDef[] = saber ? [
        { label: 'Force\nCast', cls: 'cyan', key: 'KeyV' },
        { label: 'Block\nZoom', cls: 'cyan', mouse: 2 },
        { label: 'Saber\nCombo', cls: 'hot', mouse: 0 },
        { label: 'Force\nNext', key: 'KeyE', tap: true },
        { label: 'Roll', key: 'KeyC', tap: true },
        { label: 'Jump', cls: 'gold', key: 'Space', tap: true },
      ] : [
        { label: 'Blade', cls: 'cyan', key: 'KeyT', tap: true },
        { label: 'Force\nCast', cls: 'gold', key: 'KeyV' },
        { label: 'Jump', key: 'Space', tap: true },
        inO66 ? { label: 'Staff', cls: 'cyan', key: 'KeyU', tap: true } : { label: 'Board', key: 'KeyB', tap: true },
        { label: 'Sprint', key: 'ShiftLeft' },
        { label: 'Enter', cls: 'cyan', key: 'KeyF', tap: true },
      ];
      const sub: BtnDef[] = saber ? [
        { label: 'Force\nPrev', key: 'KeyQ', tap: true },
        { label: 'Staff', cls: 'cyan', key: 'KeyU', tap: true },
        { label: 'Holster', key: 'KeyT', tap: true },
        { label: 'Flash', cls: 'gold', key: 'ControlLeft' },
      ] : [
        { label: 'Force\nNext', key: 'KeyE', tap: true },
        { label: 'Staff', cls: 'cyan', key: 'KeyU', tap: true },
        { label: 'Attack', cls: 'hot', mouse: 0 },
      ];
      this.renderButtons(main, sub);
    } else if (mode === 'skate') {
      this.leftTag.textContent = 'L FOOT';
      this.rightTag.textContent = 'R FOOT';
      const main: BtnDef[] = [
        { label: 'Kick\nFlip', cls: 'cyan', key: 'KeyQ' },
        { label: 'Heel\nFlip', cls: 'cyan', key: 'KeyE' },
        { label: '360\nFlip', cls: 'gold', key: 'KeyR', tap: true },
        { label: 'Grab\nIndy', key: 'KeyC' },
        { label: 'Brake', key: 'KeyS' },
        { label: 'Ollie', cls: 'hot', key: 'Space', tap: true },
      ];
      const sub: BtnDef[] = [
        { label: 'Push', cls: 'gold', key: 'KeyW' },
        { label: 'Hard\nFlip', key: 'KeyT', tap: true },
        { label: 'Off', key: 'KeyB', tap: true },
      ];
      this.renderButtons(main, sub);
    } else if (mode === 'car') {
      this.leftTag.textContent = 'STEER';
      this.rightTag.textContent = 'CAM';
      const main: BtnDef[] = [
        { label: 'Shift\nDown', key: 'KeyQ', tap: true },
        { label: 'Shift\nUp', key: 'KeyE', tap: true },
        { label: 'Gas', cls: 'gold', key: 'KeyW' },
        { label: 'Reset', key: 'KeyR', tap: true },
        { label: 'Drift', cls: 'cyan', key: 'Space' },
        { label: 'Brake', cls: 'hot', key: 'KeyS' },
      ];
      const sub: BtnDef[] = [
        { label: 'Exit', key: 'KeyF', tap: true },
      ];
      this.renderButtons(main, sub);
    } else if (mode === 'hover') {
      this.leftTag.textContent = 'STEER';
      this.rightTag.textContent = isPod ? 'TILT' : 'LOOK';
      const main: BtnDef[] = isPod ? [
        { label: 'Tilt L', cls: 'cyan', key: 'KeyQ' },
        { label: 'Tilt R', cls: 'cyan', key: 'KeyE' },
        { label: 'Boost', cls: 'gold', key: 'ShiftLeft' },
        { label: 'Repair', cls: 'cyan', key: 'KeyC' },
        { label: 'Brake', key: 'KeyS' },
        { label: 'Gas', cls: 'hot', key: 'KeyW' },
      ] : [
        { label: 'Drift', cls: 'cyan', key: 'Space' },
        { label: 'Reset', key: 'KeyR', tap: true },
        { label: 'Boost', cls: 'gold', key: 'ShiftLeft' },
        { label: 'Exit', key: 'KeyF', tap: true },
        { label: 'Brake', key: 'KeyS' },
        { label: 'Gas', cls: 'hot', key: 'KeyW' },
      ];
      const sub: BtnDef[] = isPod ? [
        { label: 'Reset', key: 'KeyR', tap: true },
        { label: 'Exit', key: 'KeyF', tap: true },
      ] : [];
      this.renderButtons(main, sub);
    } else if (mode === 'ship') {
      this.leftTag.textContent = 'THR/ROLL';
      this.rightTag.textContent = 'AIM';
      const sh = this.game.activeShip ?? this.game.ship;
      const ab1 = sh.getAbilityStatus(1);
      const ab2 = sh.getAbilityStatus(2);
      // Blaster + both tailored starfighter abilities sit above the left stick so the right thumb never leaves AIM
      const main: BtnDef[] = [];
      const sub: BtnDef[] = [
        { label: 'Blaster', cls: 'hot shipBlaster', mouse: 0 },
        { label: ab1.touchLabel, cls: 'cyan shipAbil', key: 'ShiftLeft', tap: ab1.mode === 'tap' },
        { label: ab2.touchLabel, cls: 'gold shipAbil', key: 'KeyE', tap: true },
      ];
      this.renderButtons(main, sub);
    }
  }
}
