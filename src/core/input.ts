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

export interface GamepadSlotState {
  connected: boolean;
  name: string;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  rawLx: number;
  rawLy: number;
  rawRx: number;
  rawRy: number;
  lt: number;
  rt: number;
  prevLt: number;
  prevRt: number;
  buttons: boolean[];
  prev: boolean[];
}

export interface InputLike {
  mouseDX: number;
  mouseDY: number;
  locked: boolean;
  readonly isTouch: boolean;
  readonly isMobile: boolean;
  usingGamepad: boolean;
  virtualStick: {
    lx: number;
    ly: number;
    rx: number;
    ry: number;
    active: boolean;
    rightActive: boolean;
  };
  pad: GamepadSlotState;
  down(code: string): boolean;
  pressed(code: string): boolean;
  mouseDown(b: number): boolean;
  mousePressed(b: number): boolean;
  mouseReleased(b: number): boolean;
  padDown(i: number): boolean;
  padPressed(i: number): boolean;
  padReleased(i: number): boolean;
  ltPressed(th?: number): boolean;
  rtPressed(th?: number): boolean;
  rumble(durationMs: number, weak?: number, strong?: number): void;
  move(): { x: number; y: number };
}

export function makeEmptyPadSlot(): GamepadSlotState {
  return {
    connected: false,
    name: '',
    lx: 0,
    ly: 0,
    rx: 0,
    ry: 0,
    rawLx: 0,
    rawLy: 0,
    rawRx: 0,
    rawRy: 0,
    lt: 0,
    rt: 0,
    prevLt: 0,
    prevRt: 0,
    buttons: [],
    prev: [],
  };
}

export function getConnectedGamepads(): Gamepad[] {
  if (!navigator.getGamepads) return [];
  const pads = navigator.getGamepads();
  if (!pads) return [];
  const list = Array.from(pads).filter((p): p is Gamepad => !!p && p.connected);
  // Prefer standard-mapped pads first while preserving player index order
  list.sort((a, b) => {
    const aStd = a.mapping === 'standard' ? 0 : 1;
    const bStd = b.mapping === 'standard' ? 0 : 1;
    if (aStd !== bStd) return aStd - bStd;
    return a.index - b.index;
  });
  return list;
}

export function getBestGamepad(): Gamepad | null {
  return getConnectedGamepads()[0] ?? null;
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
export class Input implements InputLike {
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
  public lockSuppressed = false;
  wheel = 0;

  readonly isTouch: boolean;
  readonly isMobile: boolean;
  /** True when the most recent input came from a gamepad (drives dynamic HUD prompts). */
  usingGamepad = false;
  private activeGamepad: Gamepad | null = null;
  private secondGamepad: Gamepad | null = null;
  private lastTouch: { id: number; x: number; y: number } | null = null;
  private lastUnlockedMouse: { x: number; y: number } | null = null;

  /** Optional WebXR motion-controller flight state injected per XR frame. */
  private xrPadOverride: StandardizedPadState | null = null;

  pad: GamepadSlotState = makeEmptyPadSlot();
  pad2: GamepadSlotState = makeEmptyPadSlot();

  constructor(private canvas: HTMLCanvasElement) {
    this.isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    this.isMobile = this.isTouch && (Math.min(window.screen.width, window.screen.height) < 950 || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));

    window.addEventListener('keydown', (e) => {
      const fnKey = /^F([1-9]|10)$/.test(e.code);
      const blockedCombo = (e.ctrlKey || e.metaKey) && ['KeyW', 'KeyR', 'KeyP', 'KeyF', 'KeyS', 'KeyG'].includes(e.code);
      const altNav = e.altKey && (e.code === 'ArrowLeft' || e.code === 'ArrowRight');
      const altStanceWheel = (e.code === 'AltLeft' || e.code === 'AltRight') && this.canvas.classList.contains('activeScene');
      if (fnKey || blockedCombo || altNav || altStanceWheel || ['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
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
      if (this.lockSuppressed) return false;
      if (!this.canvas.classList.contains('activeScene')) return false;
      if (t === this.canvas) return true;
      if (t instanceof Element) {
        return !t.closest('.overlay, #loadingScreen, #bfLoader, #workbenchOverlay, #showcase3dOverlay, #showcase3dDragLayer, #dialogueOverlay, #stanceDiamond, button, a, input, select, #bigmap');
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
    if (this.lockSuppressed) return;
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
    this.rumbleGamepad(this.activeGamepad, durationMs, weak, strong);
  }

  rumblePad2(durationMs: number, weak = 0.35, strong = 0.35) {
    this.rumbleGamepad(this.secondGamepad, durationMs, weak, strong);
  }

  private rumbleGamepad(rawGp: Gamepad | null, durationMs: number, weak: number, strong: number) {
    const gp = rawGp as (Gamepad & { vibrationActuator?: { playEffect?: (type: string, p: Record<string, number>) => Promise<void> } }) | null;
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

  /** Inject WebXR motion-controller flight axes/buttons (or null when inactive). */
  setXrControllerState(state: StandardizedPadState | null) {
    this.xrPadOverride = state;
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

  private updatePadSlot(slot: GamepadSlotState, gp: Gamepad | null, allowVirtualStick: boolean, xrState: StandardizedPadState | null) {
    slot.prev = slot.buttons.slice();
    slot.prevLt = slot.lt;
    slot.prevRt = slot.rt;
    if (!gp && !xrState) {
      slot.connected = false;
      slot.name = '';
      slot.lx = allowVirtualStick && this.virtualStick.active ? this.virtualStick.lx : 0;
      slot.ly = allowVirtualStick && this.virtualStick.active ? this.virtualStick.ly : 0;
      slot.rx = allowVirtualStick && this.virtualStick.rightActive ? this.virtualStick.rx : 0;
      slot.ry = allowVirtualStick && this.virtualStick.rightActive ? this.virtualStick.ry : 0;
      slot.rawLx = slot.lx;
      slot.rawLy = slot.ly;
      slot.rawRx = slot.rx;
      slot.rawRy = slot.ry;
      slot.lt = 0;
      slot.rt = 0;
      slot.buttons = [];
      return;
    }
    const baseSt = gp ? readGamepadState(gp) : null;
    const st: StandardizedPadState = baseSt && xrState
      ? {
          id: `${baseSt.id} + XR`,
          lx: Math.abs(xrState.lx) > Math.abs(baseSt.lx) ? xrState.lx : baseSt.lx,
          ly: Math.abs(xrState.ly) > Math.abs(baseSt.ly) ? xrState.ly : baseSt.ly,
          rx: Math.abs(xrState.rx) > Math.abs(baseSt.rx) ? xrState.rx : baseSt.rx,
          ry: Math.abs(xrState.ry) > Math.abs(baseSt.ry) ? xrState.ry : baseSt.ry,
          lt: Math.max(baseSt.lt, xrState.lt),
          rt: Math.max(baseSt.rt, xrState.rt),
          buttons: Array.from({ length: Math.max(baseSt.buttons.length, xrState.buttons.length) }, (_, i) =>
            !!(baseSt.buttons[i] || xrState.buttons[i]),
          ),
        }
      : (xrState ?? baseSt!);
    slot.connected = true;
    slot.name = st.id;
    slot.rawLx = st.lx;
    slot.rawLy = st.ly;
    slot.rawRx = st.rx;
    slot.rawRy = st.ry;
    const [lx, ly] = radialDeadzone(slot.rawLx, slot.rawLy, 0.11);
    const [rx, ry] = radialDeadzone(slot.rawRx, slot.rawRy, 0.11);
    slot.lx = allowVirtualStick && this.virtualStick.active ? this.virtualStick.lx : lx;
    slot.ly = allowVirtualStick && this.virtualStick.active ? this.virtualStick.ly : ly;
    slot.rx = allowVirtualStick && this.virtualStick.rightActive ? this.virtualStick.rx : rx;
    slot.ry = allowVirtualStick && this.virtualStick.rightActive ? this.virtualStick.ry : ry;
    slot.buttons = st.buttons;
    slot.lt = st.lt;
    slot.rt = st.rt;
  }

  /** Poll up to 2 gamepads once per frame, before game logic. */
  beginFrame() {
    const pads = getConnectedGamepads();
    this.activeGamepad = pads[0] ?? null;
    this.secondGamepad = pads[1] ?? null;
    this.updatePadSlot(this.pad, this.activeGamepad, true, this.xrPadOverride);
    this.updatePadSlot(this.pad2, this.secondGamepad, false, null);
    const p = this.pad;
    if (
      p.connected &&
      (Math.hypot(p.lx, p.ly) > 0.15 ||
        Math.hypot(p.rx, p.ry) > 0.15 ||
        p.lt > 0.2 ||
        p.rt > 0.2 ||
        p.buttons.some(Boolean))
    ) {
      this.usingGamepad = true;
    }
  }

  /**
   * Builds zero-crosstalk Player 1 & Player 2 InputLike adapters for 2-Player Local Splitscreen:
   * - 2+ Gamepads: P1 = Gamepad 1 + WASD/Mouse, P2 = Gamepad 2 + Arrows/IJKL
   * - 1 Gamepad:   P1 = WASD/Mouse ONLY,        P2 = Gamepad 1 + Arrows/IJKL
   * - 0 Gamepads:  P1 = WASD/Mouse,             P2 = Arrows/IJKL + Enter/Numpad0 + RightShift
   */
  createSplitscreenInputs(vehicleKind: 'ship' | 'podracer' = 'ship'): { p1: InputLike; p2: InputLike } {
    const host = this;
    const emptyStick = { lx: 0, ly: 0, rx: 0, ry: 0, active: false, rightActive: false };
    const disconnectedPad = makeEmptyPadSlot();
    const p2SynthPad = makeEmptyPadSlot();

    // Keys reserved exclusively for Player 2 on shared keyboard so they never trigger Player 1
    const p2ExclusiveKeys = new Set([
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'ShiftRight',
      'Enter',
      'NumpadEnter',
      'Numpad0',
      'NumpadDecimal',
      'NumpadAdd',
      'KeyI',
      'KeyJ',
      'KeyK',
      'KeyL',
      'KeyU',
      'KeyO',
      'KeyP',
      'Backslash',
      'Slash',
      'Period',
    ]);

    const getP1Pad = (): GamepadSlotState => {
      if (host.pad.connected && host.pad2.connected) return host.pad;
      return disconnectedPad;
    };

    const p1: InputLike = {
      get mouseDX() { return host.mouseDX; },
      set mouseDX(v: number) { host.mouseDX = v; },
      get mouseDY() { return host.mouseDY; },
      set mouseDY(v: number) { host.mouseDY = v; },
      get locked() { return host.locked; },
      set locked(v: boolean) { host.locked = v; },
      get isTouch() { return false; },
      get isMobile() { return false; },
      get usingGamepad() { return getP1Pad().connected; },
      set usingGamepad(_v: boolean) {},
      virtualStick: emptyStick,
      get pad() { return getP1Pad(); },
      down(code: string) {
        if (p2ExclusiveKeys.has(code)) return false;
        return host.down(code);
      },
      pressed(code: string) {
        if (p2ExclusiveKeys.has(code)) return false;
        return host.pressed(code);
      },
      mouseDown(b: number) { return host.mouseDown(b); },
      mousePressed(b: number) { return host.mousePressed(b); },
      mouseReleased(b: number) { return host.mouseReleased(b); },
      padDown(i: number) { return !!getP1Pad().buttons[i]; },
      padPressed(i: number) {
        const p = getP1Pad();
        return !!p.buttons[i] && !p.prev[i];
      },
      padReleased(i: number) {
        const p = getP1Pad();
        return !p.buttons[i] && !!p.prev[i];
      },
      ltPressed(th = 0.45) {
        const p = getP1Pad();
        return p.lt >= th && p.prevLt < th;
      },
      rtPressed(th = 0.45) {
        const p = getP1Pad();
        return p.rt >= th && p.prevRt < th;
      },
      rumble(durationMs: number, weak = 0.35, strong = 0.35) {
        if (host.pad.connected && host.pad2.connected) host.rumble(durationMs, weak, strong);
      },
      move() {
        const p = getP1Pad();
        if (p.connected && Math.hypot(p.lx, p.ly) > 0.01) {
          return { x: p.lx, y: -p.ly };
        }
        return {
          x: (host.down('KeyD') ? 1 : 0) - (host.down('KeyA') ? 1 : 0),
          y: (host.down('KeyW') ? 1 : 0) - (host.down('KeyS') ? 1 : 0),
        };
      },
    };

    // Map canonical vehicle keys requested by Ship / Podracer onto Player 2's right-hand keyboard cluster
    const mapP2Key = (canonicalCode: string): string[] => {
      const podArrows = vehicleKind === 'podracer';
      switch (canonicalCode) {
        case 'KeyW':
          return podArrows ? ['KeyI', 'ArrowUp'] : ['KeyI'];
        case 'KeyS':
          return podArrows ? ['KeyK', 'ArrowDown'] : ['KeyK'];
        case 'KeyA':
          return podArrows ? ['KeyJ', 'ArrowLeft'] : ['KeyJ'];
        case 'KeyD':
          return podArrows ? ['KeyL', 'ArrowRight'] : ['KeyL'];
        case 'ArrowUp':
        case 'ArrowDown':
        case 'ArrowLeft':
        case 'ArrowRight':
          return [];
        case 'ShiftLeft':
        case 'ShiftRight':
          return ['ShiftRight', 'NumpadAdd'];
        case 'KeyQ':
          return ['KeyU'];
        case 'KeyE':
          return ['KeyO', 'Backslash', 'NumpadDecimal'];
        case 'Space':
          return ['Enter', 'NumpadEnter', 'Numpad0'];
        case 'KeyC':
          return ['KeyP', 'Period'];
        case 'KeyX':
          return ['Slash'];
        case 'KeyR':
          return ['Backspace'];
        default:
          return [];
      }
    };

    const getP2Pad = (): GamepadSlotState => {
      if (host.pad.connected && host.pad2.connected) return host.pad2;
      if (host.pad.connected) return host.pad;
      if (vehicleKind === 'podracer') {
        p2SynthPad.connected = false;
        return p2SynthPad;
      }
      // Synthesize analog right-stick pitch/yaw from Arrow keys when flying 2P starfighters on a single keyboard!
      const rx = (host.down('ArrowRight') ? 1 : 0) - (host.down('ArrowLeft') ? 1 : 0);
      const ry = (host.down('ArrowDown') ? 1 : 0) - (host.down('ArrowUp') ? 1 : 0);
      p2SynthPad.connected = rx !== 0 || ry !== 0;
      p2SynthPad.name = 'Keyboard P2';
      p2SynthPad.rx = rx * 0.85;
      p2SynthPad.ry = ry * 0.85;
      p2SynthPad.rawRx = p2SynthPad.rx;
      p2SynthPad.rawRy = p2SynthPad.ry;
      p2SynthPad.lx = 0;
      p2SynthPad.ly = 0;
      p2SynthPad.lt = 0;
      p2SynthPad.rt = 0;
      return p2SynthPad;
    };

    const p2FireDown = () =>
      host.down('Enter') || host.down('NumpadEnter') || host.down('Numpad0');
    const p2FirePressed = () =>
      host.pressed('Enter') || host.pressed('NumpadEnter') || host.pressed('Numpad0');

    const p2: InputLike = {
      mouseDX: 0,
      mouseDY: 0,
      locked: false,
      isTouch: false,
      isMobile: false,
      get usingGamepad() { return getP2Pad().connected; },
      set usingGamepad(_v: boolean) {},
      virtualStick: emptyStick,
      get pad() { return getP2Pad(); },
      down(code: string) {
        const mapped = mapP2Key(code);
        for (let i = 0; i < mapped.length; i++) {
          if (host.down(mapped[i])) return true;
        }
        return false;
      },
      pressed(code: string) {
        const mapped = mapP2Key(code);
        for (let i = 0; i < mapped.length; i++) {
          if (host.pressed(mapped[i])) return true;
        }
        return false;
      },
      mouseDown(b: number) {
        if (b === 0) return p2FireDown();
        return false;
      },
      mousePressed(b: number) {
        if (b === 0) return p2FirePressed();
        return false;
      },
      mouseReleased(_b: number) { return false; },
      padDown(i: number) { return !!getP2Pad().buttons[i]; },
      padPressed(i: number) {
        const p = getP2Pad();
        return !!p.buttons[i] && !p.prev[i];
      },
      padReleased(i: number) {
        const p = getP2Pad();
        return !p.buttons[i] && !!p.prev[i];
      },
      ltPressed(th = 0.45) {
        const p = getP2Pad();
        return p.lt >= th && p.prevLt < th;
      },
      rtPressed(th = 0.45) {
        const p = getP2Pad();
        return p.rt >= th && p.prevRt < th;
      },
      rumble(durationMs: number, weak = 0.35, strong = 0.35) {
        if (host.pad.connected && host.pad2.connected) host.rumblePad2(durationMs, weak, strong);
        else if (host.pad.connected) host.rumble(durationMs, weak, strong);
      },
      move() {
        const p = getP2Pad();
        if ((host.pad.connected || host.pad2.connected) && Math.hypot(p.lx, p.ly) > 0.01) {
          return { x: p.lx, y: -p.ly };
        }
        return {
          x: (p2.down('KeyD') ? 1 : 0) - (p2.down('KeyA') ? 1 : 0),
          y: (p2.down('KeyW') ? 1 : 0) - (p2.down('KeyS') ? 1 : 0),
        };
      },
    };

    return { p1, p2 };
  }

  endFrame() {
    this.pressedKeys.clear();
    this.virtualPressed.clear();
    this.mouseDX = 0; this.mouseDY = 0; this.wheel = 0;
    this.mousePressedFlags = [false, false, false];
    this.mouseReleasedFlags = [false, false, false];
  }
}
