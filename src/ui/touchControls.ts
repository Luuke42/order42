import type { Game } from '../game';

/**
 * Mode-aware responsive Mobile Touch Controls for OW Research.
 * Supports EVERY activity on mobile phones without needing a hardware controller:
 * - On foot: virtual stick + Jump, Flash Super Speed, Saber Ignite/Attack/Block/Force Grip/Push/Stance/Roll, Board, Vehicle
 * - Skateboard: virtual stick + Dual-foot Push (Back/Front), Ollie, Kickflip, Heelflip, 360 Flip, Grab, Brake, Off
 * - GT3 Car / Speeder / Podracer: virtual steer stick + Gas, Brake, Drift/Handbrake, Boost, Podracer Tilt L/R & Repair, Reset, Exit
 * - Starfighters: virtual throttle/roll stick + right-side flight drag + Lasers, Auto-Rockets, Boost, Zoom, S-Foils, Lift-off/Land
 */

const TOUCH_CSS = `
#touchUI{position:fixed;inset:0;pointer-events:none;z-index:6;user-select:none;-webkit-user-select:none;touch-action:none;display:none}
#tStickZone{position:absolute;left:max(14px,env(safe-area-inset-left));bottom:max(22px,env(safe-area-inset-bottom));width:132px;height:132px;border-radius:50%;background:rgba(10,16,26,.34);border:1.5px solid rgba(95,216,255,.32);box-shadow:inset 0 0 18px rgba(95,216,255,.12);pointer-events:auto;touch-action:none}
#tStickKnob{position:absolute;left:50%;top:50%;width:52px;height:52px;margin:-26px 0 0 -26px;border-radius:50%;background:radial-gradient(circle at 35% 35%, rgba(160,235,255,.78), rgba(45,140,210,.45));border:1.5px solid rgba(255,255,255,.6);box-shadow:0 2px 10px rgba(0,0,0,.4)}
#tBtns{position:absolute;right:max(12px,env(safe-area-inset-right));bottom:max(22px,env(safe-area-inset-bottom));display:grid;grid-template-columns:repeat(3, 58px);gap:7px;pointer-events:none}
.tBtn{pointer-events:auto;touch-action:none;height:48px;border-radius:8px;clip-path:polygon(7px 0,100% 0,100% calc(100% - 7px),calc(100% - 7px) 100%,0 100%,0 7px);background:rgba(10,16,26,.56);border:1px solid rgba(95,216,255,.32);color:#eef8ff;font-size:10.5px;font-weight:700;letter-spacing:.03em;text-transform:uppercase;display:flex;align-items:center;justify-content:center;text-align:center;line-height:1.1;padding:2px 4px;backdrop-filter:blur(4px);box-shadow:0 3px 10px rgba(0,0,0,.3)}
.tBtn.hot{background:rgba(180,38,44,.58);border-color:rgba(255,110,100,.65);color:#fff}
.tBtn.gold{background:rgba(195,140,24,.56);border-color:rgba(255,220,95,.7);color:#fff8dc}
.tBtn.cyan{background:rgba(24,125,180,.56);border-color:rgba(95,240,255,.7);color:#e6fbff}
.tBtn.active{transform:scale(0.93);filter:brightness(1.35)}
#tSubRow{position:absolute;left:max(158px,calc(env(safe-area-inset-left) + 152px));bottom:max(24px,env(safe-area-inset-bottom));display:flex;gap:6px;pointer-events:none}
#tSubRow .tBtn{width:54px;height:40px;font-size:9.5px}
`;

interface BtnDef {
  label: string;
  cls?: string;
  key?: string;
  mouse?: 0 | 1 | 2;
  tap?: boolean;
  onTap?: () => void;
}

export class TouchControls {
  private root: HTMLDivElement;
  private stickZone: HTMLDivElement;
  private stickKnob: HTMLDivElement;
  private btnGrid: HTMLDivElement;
  private subRow: HTMLDivElement;
  private stickTouchId: number | null = null;
  private lastSignature = '';
  private activeHolds = new Map<HTMLElement, () => void>();

  constructor(private game: Game) {
    const st = document.createElement('style');
    st.textContent = TOUCH_CSS;
    document.head.appendChild(st);

    this.root = document.createElement('div');
    this.root.id = 'touchUI';
    this.root.innerHTML = `
      <div id="tStickZone"><div id="tStickKnob"></div></div>
      <div id="tSubRow"></div>
      <div id="tBtns"></div>
    `;
    document.body.appendChild(this.root);
    this.stickZone = this.root.querySelector('#tStickZone')!;
    this.stickKnob = this.root.querySelector('#tStickKnob')!;
    this.btnGrid = this.root.querySelector('#tBtns')!;
    this.subRow = this.root.querySelector('#tSubRow')!;

    this.bindStick();
  }

  private bindStick() {
    const maxR = 44;
    const updateKnob = (clientX: number, clientY: number) => {
      const r = this.stickZone.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const d = Math.hypot(dx, dy);
      if (d > maxR) { dx = (dx / d) * maxR; dy = (dy / d) * maxR; }
      this.stickKnob.style.transform = `translate(${dx}px, ${dy}px)`;
      const nx = dx / maxR;
      const ny = dy / maxR;
      const inp = this.game.input;
      inp.virtualStick.active = true;
      inp.virtualStick.lx = nx;
      inp.virtualStick.ly = ny;
      // Also drive KeyA/D & KeyW/S for modes that read keyboard directly (car/hover/skate/ship)
      inp.virtualHold('KeyD', nx > 0.22);
      inp.virtualHold('KeyA', nx < -0.22);
      inp.virtualHold('KeyW', ny < -0.28);
      inp.virtualHold('KeyS', ny > 0.32);
    };
    const resetKnob = () => {
      this.stickTouchId = null;
      this.stickKnob.style.transform = 'translate(0px, 0px)';
      const inp = this.game.input;
      inp.virtualStick.active = false;
      inp.virtualStick.lx = 0;
      inp.virtualStick.ly = 0;
      inp.virtualHold('KeyA', false);
      inp.virtualHold('KeyD', false);
      inp.virtualHold('KeyW', false);
      inp.virtualHold('KeyS', false);
    };

    this.stickZone.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.stickTouchId !== null) return;
      const t = e.changedTouches[0];
      if (!t) return;
      this.stickTouchId = t.identifier;
      updateKnob(t.clientX, t.clientY);
    }, { passive: false });

    this.stickZone.addEventListener('touchmove', (e) => {
      e.preventDefault();
      e.stopPropagation();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === this.stickTouchId) { updateKnob(t.clientX, t.clientY); break; }
      }
    }, { passive: false });

    const onEnd = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.stickTouchId) { resetKnob(); break; }
      }
    };
    this.stickZone.addEventListener('touchend', onEnd, { passive: true });
    this.stickZone.addEventListener('touchcancel', onEnd, { passive: true });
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
    // 'auto': show on touch/mobile devices whenever no physical gamepad is actively connected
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
    const saber = this.game.player.saberOn;
    const isPod = mode === 'hover' && this.game.activeHover?.kind === 'podracer';
    const hasFoils = mode === 'ship' && (this.game.ship.variant === 'starfighter' || this.game.ship.variant === 'arc170');
    const inO66 = !!this.game.order66?.active;
    const sig = `${mode}:${saber ? 1 : 0}:${isPod ? 1 : 0}:${hasFoils ? 1 : 0}:${inO66 ? 1 : 0}`;
    if (sig === this.lastSignature) return;
    this.lastSignature = sig;

    if (mode === 'foot') {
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
      const main: BtnDef[] = [
        { label: 'Zoom', cls: 'cyan', mouse: 2 },
        { label: 'Rocket', cls: 'gold', key: 'KeyE', tap: true },
        { label: 'Laser', cls: 'hot', mouse: 0 },
        { label: 'Boost', cls: 'cyan', key: 'ShiftLeft' },
        { label: hasFoils ? 'S-Foil' : 'Roll', key: hasFoils ? 'KeyX' : 'KeyD', tap: hasFoils },
        { label: 'Lift /\nLand', key: 'Space', tap: true },
      ];
      const sub: BtnDef[] = [
        { label: 'Land /\nExit', key: 'KeyF', tap: true },
      ];
      this.renderButtons(main, sub);
    }
  }
}
