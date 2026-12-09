/**
 * Unified keyboard / mouse / gamepad input.
 * Edge-triggered state ("pressed") lives for one rendered frame.
 */
export class Input {
  private keys = new Set<string>();
  private pressedKeys = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  mouse = [false, false, false];
  private mousePressedFlags = [false, false, false];
  private mouseReleasedFlags = [false, false, false];
  locked = false;
  wheel = 0;

  // gamepad (first connected pad)
  pad = { connected: false, lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, buttons: [] as boolean[], prev: [] as boolean[] };

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.pressedKeys.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse = [false, false, false]; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      if (e.button < 3) { this.mouse[e.button] = true; this.mousePressedFlags[e.button] = true; }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button < 3) {
        if (this.mouse[e.button]) this.mouseReleasedFlags[e.button] = true;
        this.mouse[e.button] = false;
      }
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    window.addEventListener('wheel', (e) => { this.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) this.mouse = [false, false, false];
    });
  }

  requestLock() {
    this.canvas.requestPointerLock?.();
  }

  down(code: string) { return this.keys.has(code); }
  pressed(code: string) { return this.pressedKeys.has(code); }
  mouseDown(b: number) { return this.mouse[b]; }
  mousePressed(b: number) { return this.mousePressedFlags[b]; }
  mouseReleased(b: number) { return this.mouseReleasedFlags[b]; }
  padDown(i: number) { return !!this.pad.buttons[i]; }
  padPressed(i: number) { return !!this.pad.buttons[i] && !this.pad.prev[i]; }

  /** Movement axes in [-1,1]: x = right, y = forward. */
  move() {
    let x = (this.down('KeyD') ? 1 : 0) - (this.down('KeyA') ? 1 : 0);
    let y = (this.down('KeyW') ? 1 : 0) - (this.down('KeyS') ? 1 : 0);
    if (this.pad.connected && Math.hypot(this.pad.lx, this.pad.ly) > 0.15) { x = this.pad.lx; y = -this.pad.ly; }
    return { x, y };
  }

  /** Poll gamepad once per frame, before game logic. */
  beginFrame() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads && Array.from(pads).find((p) => p && p.connected);
    const p = this.pad;
    p.prev = p.buttons.slice();
    if (!gp) { p.connected = false; p.buttons = []; return; }
    const dz = (v: number) => (Math.abs(v) < 0.12 ? 0 : v);
    p.connected = true;
    p.lx = dz(gp.axes[0] ?? 0); p.ly = dz(gp.axes[1] ?? 0);
    p.rx = dz(gp.axes[2] ?? 0); p.ry = dz(gp.axes[3] ?? 0);
    p.buttons = gp.buttons.map((b) => b.pressed);
    p.lt = gp.buttons[6]?.value ?? 0; p.rt = gp.buttons[7]?.value ?? 0;
  }

  endFrame() {
    this.pressedKeys.clear();
    this.mouseDX = 0; this.mouseDY = 0; this.wheel = 0;
    this.mousePressedFlags = [false, false, false];
    this.mouseReleasedFlags = [false, false, false];
  }
}
