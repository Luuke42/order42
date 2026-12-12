/** Standard Gamepad button indices (W3C Standard Gamepad layout: Xbox / PlayStation / Switch Pro). */
export const PAD = {
  A: 0,      // Cross / A
  B: 1,      // Circle / B
  X: 2,      // Square / X
  Y: 3,      // Triangle / Y
  LB: 4,     // L1 / LB
  RB: 5,     // R1 / RB
  LT: 6,     // L2 / LT
  RT: 7,     // R2 / RT
  BACK: 8,   // Share / View / Select
  START: 9,  // Options / Menu / Start
  L3: 10,    // Left stick click
  R3: 11,    // Right stick click
  UP: 12,
  DOWN: 13,
  LEFT: 14,
  RIGHT: 15,
} as const;

export interface StandardizedPadState {
  id: string;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  lt: number;
  rt: number;
  buttons: boolean[];
}

export function getBestGamepad(): Gamepad | null {
  if (!navigator.getGamepads) return null;
  const pads = navigator.getGamepads();
  if (!pads) return null;
  const list = Array.from(pads).filter((p): p is Gamepad => !!p && p.connected);
  return list.find((p) => p.mapping === 'standard') ?? list[0] ?? null;
}

/**
 * Normalizes both W3C 'standard' gamepads (Xbox / XInput / standard-mapped DualShock/DualSense)
 * and raw DirectInput controllers (including Sony DualShock 4 / DualSense over Bluetooth/USB
 * with POV-hat D-pad on axes[9]) into the canonical W3C PAD layout.
 */
export function readGamepadState(gp: Gamepad): StandardizedPadState {
  const btn = (i: number): boolean => !!(gp.buttons[i]?.pressed || (gp.buttons[i]?.value ?? 0) > 0.5);

  if (gp.mapping === 'standard') {
    const buttons: boolean[] = [];
    const len = Math.max(16, gp.buttons.length);
    for (let i = 0; i < len; i++) buttons[i] = btn(i);
    return {
      id: gp.id,
      lx: gp.axes[0] ?? 0,
      ly: gp.axes[1] ?? 0,
      rx: gp.axes[2] ?? 0,
      ry: gp.axes[3] ?? 0,
      lt: gp.buttons[6]?.value ?? (buttons[6] ? 1 : 0),
      rt: gp.buttons[7]?.value ?? (buttons[7] ? 1 : 0),
      buttons,
    };
  }

  // Non-standard / DirectInput fallback (e.g. raw DualShock / DualSense or generic DirectInput pad)
  const isSonyRaw = /(054c|wireless controller|dualshock|dualsense|ps4|ps5)/i.test(gp.id);
  const buttons = new Array<boolean>(16).fill(false);

  if (isSonyRaw) {
    buttons[PAD.A] = btn(1);     // Cross
    buttons[PAD.B] = btn(2);     // Circle
    buttons[PAD.X] = btn(0);     // Square
    buttons[PAD.Y] = btn(3);     // Triangle
    buttons[PAD.LB] = btn(4);
    buttons[PAD.RB] = btn(5);
    buttons[PAD.LT] = btn(6);
    buttons[PAD.RT] = btn(7);
    buttons[PAD.BACK] = btn(8);
    buttons[PAD.START] = btn(9);
    buttons[PAD.L3] = btn(10);
    buttons[PAD.R3] = btn(11);
  } else {
    for (let i = 0; i < Math.min(16, gp.buttons.length); i++) buttons[i] = btn(i);
  }

  // Standard D-pad buttons if present, plus DirectInput 8-way POV Hat on axes[9]
  let up = btn(12);
  let down = btn(13);
  let left = btn(14);
  let right = btn(15);
  const hatVal = gp.axes[9];
  if (hatVal !== undefined && Math.abs(hatVal) > 0.05 && hatVal >= -1.05 && hatVal <= 1.05) {
    const hat = Math.round((hatVal + 1) * 3.5);
    up = up || hat === 7 || hat === 0 || hat === 1;
    right = right || hat === 1 || hat === 2 || hat === 3;
    down = down || hat === 3 || hat === 4 || hat === 5;
    left = left || hat === 5 || hat === 6 || hat === 7;
  }
  buttons[PAD.UP] = up;
  buttons[PAD.DOWN] = down;
  buttons[PAD.LEFT] = left;
  buttons[PAD.RIGHT] = right;

  const lx = gp.axes[0] ?? 0;
  const ly = gp.axes[1] ?? 0;
  const rx = gp.axes[2] ?? 0;
  const ry = isSonyRaw && gp.axes.length >= 6 ? (gp.axes[5] ?? 0) : (gp.axes[3] ?? 0);
  const lt = isSonyRaw && gp.axes.length >= 6 && gp.buttons[6]?.value === (gp.buttons[6]?.pressed ? 1 : 0)
    ? Math.max(buttons[PAD.LT] ? 1 : 0, ((gp.axes[3] ?? -1) + 1) * 0.5)
    : (gp.buttons[6]?.value ?? (buttons[PAD.LT] ? 1 : 0));
  const rt = isSonyRaw && gp.axes.length >= 6 && gp.buttons[7]?.value === (gp.buttons[7]?.pressed ? 1 : 0)
    ? Math.max(buttons[PAD.RT] ? 1 : 0, ((gp.axes[4] ?? -1) + 1) * 0.5)
    : (gp.buttons[7]?.value ?? (buttons[PAD.RT] ? 1 : 0));

  return { id: gp.id, lx, ly, rx, ry, lt, rt, buttons };
}

function radialDeadzone(x: number, y: number, dz = 0.11): [number, number] {
  const m = Math.hypot(x, y);
  if (m <= dz) return [0, 0];
  const nm = Math.min(1, (m - dz) / (1 - dz));
  // slight cubic curve for fine low-end control
  const curved = nm * (0.65 + 0.35 * nm);
  return [(x / m) * curved, (y / m) * curved];
}

/**
 * Unified keyboard / mouse / gamepad / mobile input.
 * Supports full gameplay via gamepad (desktop & mobile) without requiring Pointer Lock.
 */
export class Input {
  private keys = new Set<string>();
  private virtualKeys = new Set<string>();
  private pressedKeys = new Set<string>();
  private virtualPressed = new Set<string>();
  virtualStick = { lx: 0, ly: 0, rx: 0, ry: 0, active: false, rightActive: false };
  touchControlsMode: 'auto' | 'on' | 'off' = 'auto';
  mouseDX = 0;
  mouseDY = 0;
  mouse = [false, false, false];
  private mousePressedFlags = [false, false, false];
  private mouseReleasedFlags = [false, false, false];
  locked = false;
  wheel = 0;

  readonly isTouch: boolean;
  readonly isMobile: boolean;
  /** True when the most recent input came from a gamepad (drives dynamic HUD prompts). */
  usingGamepad = false;
  private activeGamepad: Gamepad | null = null;
  private lastTouch: { id: number; x: number; y: number } | null = null;
  private lastUnlockedMouse: { x: number; y: number } | null = null;

  pad = {
    connected: false,
    name: '',
    lx: 0, ly: 0,
    rx: 0, ry: 0,
    rawLx: 0, rawLy: 0,
    rawRx: 0, rawRy: 0,
    lt: 0, rt: 0,
    prevLt: 0, prevRt: 0,
    buttons: [] as boolean[],
    prev: [] as boolean[],
  };

  constructor(private canvas: HTMLCanvasElement) {
    this.isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    this.isMobile = this.isTouch && (Math.min(window.screen.width, window.screen.height) < 950 || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));

    window.addEventListener('keydown', (e) => {
      const fnKey = /^F([1-9]|10)$/.test(e.code);
      const blockedCombo = (e.ctrlKey || e.metaKey) && ['KeyW', 'KeyR', 'KeyP', 'KeyF', 'KeyS', 'KeyG'].includes(e.code);
      const altNav = e.altKey && (e.code === 'ArrowLeft' || e.code === 'ArrowRight');
      if (fnKey || blockedCombo || altNav || ['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
      if (!e.repeat) this.pressedKeys.add(e.code);
      this.keys.add(e.code);
      this.usingGamepad = false;
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouse = [false, false, false];
      this.lastUnlockedMouse = null;
    });
    canvas.addEventListener('mouseleave', () => {
      this.lastUnlockedMouse = null;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    const isGameplayTarget = (t: EventTarget | null): boolean => {
      if (!this.canvas.classList.contains('activeScene')) return false;
      if (t === this.canvas) return true;
      if (t instanceof Element) {
        return !t.closest('.overlay, #loadingScreen, #bfLoader, button, a, input, select, #bigmap');
      }
      return false;
    };
    window.addEventListener('mousedown', (e) => {
      const onGame = isGameplayTarget(e.target);
      if (!this.locked && !onGame) return;
      if (!this.locked && onGame && !this.isMobile) {
        this.requestLock();
      }
      this.usingGamepad = false;
      if (e.button < 3) { this.mouse[e.button] = true; this.mousePressedFlags[e.button] = true; }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button < 3) {
        if (this.mouse[e.button]) this.mouseReleasedFlags[e.button] = true;
        this.mouse[e.button] = false;
      }
    });
    window.addEventListener('mousemove', (e) => {
      if (this.locked) {
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
        if (Math.abs(e.movementX) + Math.abs(e.movementY) > 2) this.usingGamepad = false;
        return;
      }
      // Smooth fallback mouse steering over the active game screen before pointer lock is acquired
      if (isGameplayTarget(e.target) && !this.isMobile) {
        if (this.lastUnlockedMouse) {
          const dx = Math.max(-48, Math.min(48, e.clientX - this.lastUnlockedMouse.x));
          const dy = Math.max(-48, Math.min(48, e.clientY - this.lastUnlockedMouse.y));
          this.mouseDX += dx;
          this.mouseDY += dy;
          if (Math.abs(dx) + Math.abs(dy) > 2) this.usingGamepad = false;
        }
        this.lastUnlockedMouse = { x: e.clientX, y: e.clientY };
      } else {
        this.lastUnlockedMouse = null;
      }
    });
    window.addEventListener('wheel', (e) => { this.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      this.lastUnlockedMouse = null;
      if (!this.locked) this.mouse = [false, false, false];
    });

    // Touch camera look on canvas when not actively dragging the right virtual stick
    canvas.addEventListener('touchstart', (e) => {
      if (this.lastTouch || this.virtualStick.rightActive) return;
      const t = e.changedTouches[0];
      if (!t) return;
      this.lastTouch = { id: t.identifier, x: t.clientX, y: t.clientY };
    }, { passive: true });
    canvas.addEventListener('touchmove', (e) => {
      if (!this.lastTouch) return;
      if (this.virtualStick.rightActive) {
        this.lastTouch = null;
        return;
      }
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === this.lastTouch.id) {
          const dx = t.clientX - this.lastTouch.x;
          const dy = t.clientY - this.lastTouch.y;
          if (Math.hypot(dx, dy) > 1.2) {
            this.mouseDX += dx * 0.55;
            this.mouseDY += dy * 0.55;
          }
          this.lastTouch.x = t.clientX;
          this.lastTouch.y = t.clientY;
          break;
        }
      }
    }, { passive: true });
    const endTouch = (e: TouchEvent) => {
      if (!this.lastTouch) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.lastTouch.id) { this.lastTouch = null; break; }
      }
    };
    canvas.addEventListener('touchend', endTouch, { passive: true });
    canvas.addEventListener('touchcancel', endTouch, { passive: true });

    window.addEventListener('gamepadconnected', (e) => {
      this.usingGamepad = true;
      console.info('[gamepad] connected:', e.gamepad.id);
    });
    window.addEventListener('gamepaddisconnected', () => {
      console.info('[gamepad] disconnected');
    });
  }

  requestLock() {
    if (this.isMobile) return;
    try {
      const res = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (res && typeof res.catch === 'function') res.catch(() => { /* ignore user-gesture/mobile rejection */ });
    } catch { /* unsupported (e.g. iOS Safari) */ }
  }

  exitLock() {
    if (document.pointerLockElement) document.exitPointerLock?.();
  }

  /** Inject a single-frame key press from on-screen mobile UI buttons. */
  virtualPress(code: string) { this.virtualPressed.add(code); }
  /** Hold or release a virtual key from on-screen mobile touch controls. */
  virtualHold(code: string, isDown: boolean) {
    if (isDown) {
      if (!this.virtualKeys.has(code)) this.virtualPressed.add(code);
      this.virtualKeys.add(code);
    } else {
      this.virtualKeys.delete(code);
    }
  }
  /** Hold or release a virtual mouse button (0 = LMB, 1 = MMB, 2 = RMB) from touch controls. */
  virtualMouse(btn: 0 | 1 | 2, isDown: boolean) {
    if (isDown) {
      if (!this.mouse[btn]) this.mousePressedFlags[btn] = true;
      this.mouse[btn] = true;
    } else {
      if (this.mouse[btn]) this.mouseReleasedFlags[btn] = true;
      this.mouse[btn] = false;
    }
  }

  down(code: string) { return this.keys.has(code) || this.virtualKeys.has(code); }
  pressed(code: string) { return this.pressedKeys.has(code) || this.virtualPressed.has(code); }
  mouseDown(b: number) { return this.mouse[b]; }
  mousePressed(b: number) { return this.mousePressedFlags[b]; }
  mouseReleased(b: number) { return this.mouseReleasedFlags[b]; }
  padDown(i: number) { return !!this.pad.buttons[i]; }
  padPressed(i: number) { return !!this.pad.buttons[i] && !this.pad.prev[i]; }
  padReleased(i: number) { return !this.pad.buttons[i] && !!this.pad.prev[i]; }
  ltPressed(th = 0.45) { return this.pad.lt >= th && this.pad.prevLt < th; }
  rtPressed(th = 0.45) { return this.pad.rt >= th && this.pad.prevRt < th; }
  anyPadPressed() {
    for (let i = 0; i < this.pad.buttons.length; i++) if (this.pad.buttons[i] && !this.pad.prev[i]) return true;
    return false;
  }

  /** Dual-rumble haptic feedback (silently ignored when unsupported). */
  rumble(durationMs: number, weak = 0.35, strong = 0.35) {
    const gp = this.activeGamepad as (Gamepad & { vibrationActuator?: { playEffect?: (type: string, p: Record<string, number>) => Promise<void> } }) | null;
    if (!gp?.vibrationActuator?.playEffect) return;
    try {
      gp.vibrationActuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: durationMs,
        weakMagnitude: Math.min(1, Math.max(0, weak)),
        strongMagnitude: Math.min(1, Math.max(0, strong)),
      })?.catch?.(() => {});
    } catch { /* ignore */ }
  }

  /** Movement axes in [-1,1]: x = right, y = forward. */
  move() {
    let x = (this.down('KeyD') ? 1 : 0) - (this.down('KeyA') ? 1 : 0);
    let y = (this.down('KeyW') ? 1 : 0) - (this.down('KeyS') ? 1 : 0);
    if (this.virtualStick.active && Math.hypot(this.virtualStick.lx, this.virtualStick.ly) > 0.005) {
      x = this.virtualStick.lx;
      y = -this.virtualStick.ly;
    }
    if (this.pad.connected && Math.hypot(this.pad.lx, this.pad.ly) > 0.01) {
      x = this.pad.lx;
      y = -this.pad.ly;
    }
    return { x, y };
  }

  /** Poll gamepad once per frame, before game logic. */
  beginFrame() {
    const gp = getBestGamepad();
    this.activeGamepad = gp;
    const p = this.pad;
    p.prev = p.buttons.slice();
    p.prevLt = p.lt;
    p.prevRt = p.rt;
    if (!gp) {
      p.connected = false; p.name = '';
      p.lx = this.virtualStick.active ? this.virtualStick.lx : 0;
      p.ly = this.virtualStick.active ? this.virtualStick.ly : 0;
      p.rx = this.virtualStick.rightActive ? this.virtualStick.rx : 0;
      p.ry = this.virtualStick.rightActive ? this.virtualStick.ry : 0;
      p.rawLx = p.lx; p.rawLy = p.ly; p.rawRx = p.rx; p.rawRy = p.ry;
      p.lt = 0; p.rt = 0;
      p.buttons = [];
      return;
    }
    const st = readGamepadState(gp);
    p.connected = true;
    p.name = st.id;
    p.rawLx = st.lx;
    p.rawLy = st.ly;
    p.rawRx = st.rx;
    p.rawRy = st.ry;
    const [lx, ly] = radialDeadzone(p.rawLx, p.rawLy, 0.11);
    const [rx, ry] = radialDeadzone(p.rawRx, p.rawRy, 0.11);
    p.lx = this.virtualStick.active ? this.virtualStick.lx : lx;
    p.ly = this.virtualStick.active ? this.virtualStick.ly : ly;
    p.rx = this.virtualStick.rightActive ? this.virtualStick.rx : rx;
    p.ry = this.virtualStick.rightActive ? this.virtualStick.ry : ry;
    p.buttons = st.buttons;
    p.lt = st.lt;
    p.rt = st.rt;
    if (Math.hypot(lx, ly) > 0.15 || Math.hypot(rx, ry) > 0.15 || p.lt > 0.2 || p.rt > 0.2 || p.buttons.some(Boolean)) {
      this.usingGamepad = true;
    }
  }

  endFrame() {
    this.pressedKeys.clear();
    this.virtualPressed.clear();
    this.mouseDX = 0; this.mouseDY = 0; this.wheel = 0;
    this.mousePressedFlags = [false, false, false];
    this.mouseReleasedFlags = [false, false, false];
  }
}
