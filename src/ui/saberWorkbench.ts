import * as THREE from 'three';
import type { Audio } from '../core/audio';
import {
  BLADE_CONFIGS,
  EMITTER_PARTS,
  getCrystalSpec,
  HILT_STYLES,
  KYBER_CRYSTALS,
  loadSaberConfig,
  MATERIAL_FINISHES,
  POMMEL_PARTS,
  type SaberConfig,
  saveSaberConfig,
  SLEEVE_PARTS,
  SWITCH_PARTS,
} from '../core/saberConfig';
import { loadMaceSaberModel, Saber } from '../entities/humanoid';

/**
 * Jedi: Fallen Order style full-screen 3D Lightsaber Workbench.
 * Renders a dedicated 3-point warm workshop stage with a rotating holoprojector pedestal,
 * live orbiting/zooming around the 3D hilt (Mace Windu GLB or modular procedural assembly),
 * live blade ignition & movie lightsaber audio, and instant persistence to `localStorage`.
 */
export class SaberWorkbench {
  public active = false;
  private scene: THREE.Scene | null = null;
  private cam: THREE.PerspectiveCamera | null = null;
  private stageGroup: THREE.Group | null = null;
  private holoRings: THREE.Mesh[] = [];
  private saber: Saber | null = null;
  private cfg: SaberConfig = loadSaberConfig();
  private yaw = 0.55;
  private pitch = 0.16;
  private dist = 0.78;
  private targetYaw = 0.55;
  private targetPitch = 0.16;
  private targetDist = 0.78;
  private autoSpin = true;
  private autoResumeT = 0;
  private bladeLit = false;
  private uiBound = false;
  private dragging = false;
  private dragPointerId = -1;
  private lastX = 0;
  private lastY = 0;
  private pinchDist = 0;
  private onApply?: (cfg: SaberConfig) => void;
  private onClose?: () => void;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private audio: Audio,
    private getEnvMap: () => THREE.Texture | null,
  ) {}

  public open(opts: { onApply?: (cfg: SaberConfig) => void; onClose?: () => void } = {}): void {
    this.onApply = opts.onApply;
    this.onClose = opts.onClose;
    this.cfg = loadSaberConfig();
    this.ensureScene();
    this.bindUI();
    void loadMaceSaberModel();

    if (this.scene) {
      this.scene.environment = this.getEnvMap();
    }
    this.applyConfig(this.cfg, false);
    this.bladeLit = false;
    if (this.saber) {
      this.saber.on = false;
      this.saber.update(0, true, false);
    }
    this.yaw = 0.42;
    this.pitch = 0.22;
    this.dist = this.cfg.bladeConfig === 'staff' ? 1.05 : 0.78;
    this.targetYaw = this.yaw;
    this.targetPitch = this.pitch;
    this.targetDist = this.dist;
    this.autoSpin = true;
    this.autoResumeT = 0;
    this.active = true;

    this.renderer.domElement.classList.add('activeScene');
    const overlay = document.getElementById('workbenchOverlay');
    if (overlay) overlay.style.display = 'flex';
    this.renderPanel();
    this.syncIgniteButton();
  }

  public close(): void {
    if (!this.active) return;
    this.active = false;
    this.dragging = false;
    if (this.bladeLit) {
      this.bladeLit = false;
      this.audio.saberOff();
    }
    this.audio.hum(0, 0);
    if (this.saber) this.saber.on = false;
    const overlay = document.getElementById('workbenchOverlay');
    if (overlay) overlay.style.display = 'none';
    const cb = this.onClose;
    this.onClose = undefined;
    cb?.();
  }

  public getConfig(): SaberConfig {
    return { ...this.cfg };
  }

  public orbit(dYaw: number, dPitch: number): void {
    this.targetYaw += dYaw;
    this.targetPitch = Math.max(-1.05, Math.min(1.05, this.targetPitch + dPitch));
    this.autoSpin = false;
    this.autoResumeT = 4.0;
  }

  public zoom(mult: number): void {
    const minD = 0.36;
    const maxD = this.bladeLit ? 3.8 : 2.1;
    this.targetDist = Math.max(minD, Math.min(maxD, this.targetDist * mult));
  }

  public toggleIgnite(): void {
    this.audio.init();
    this.bladeLit = !this.bladeLit;
    if (this.saber) {
      this.saber.on = this.bladeLit;
    }
    if (this.bladeLit) {
      this.audio.saberOn();
      // Pull camera out gracefully so the entire horizontal glowing plasma blade(s) frame cleanly left of the panel
      const wanted = this.cfg.bladeConfig === 'staff' ? 2.85 : 2.15;
      if (this.targetDist < wanted) this.targetDist = wanted;
    } else {
      this.audio.saberOff();
      if (this.targetDist > 1.35) this.targetDist = this.cfg.bladeConfig === 'staff' ? 1.05 : 0.78;
    }
    this.syncIgniteButton();
  }

  public render(dt: number, pad?: { connected: boolean; rx: number; ry: number; ly: number }): void {
    if (!this.active || !this.scene || !this.cam || !this.saber || !this.stageGroup) return;

    if (pad?.connected) {
      if (Math.abs(pad.rx) > 0.14 || Math.abs(pad.ry) > 0.14) {
        this.orbit(-pad.rx * 2.0 * dt, pad.ry * 1.5 * dt);
      }
      if (Math.abs(pad.ly) > 0.16) {
        this.zoom(1 + pad.ly * 1.25 * dt);
      }
    }

    if (this.autoResumeT > 0) {
      this.autoResumeT -= dt;
      if (this.autoResumeT <= 0) this.autoSpin = true;
    }
    if (this.autoSpin) {
      this.targetYaw += 0.34 * dt;
    }

    const dampK = 1 - Math.exp(-12 * dt);
    this.yaw += (this.targetYaw - this.yaw) * dampK;
    this.pitch += (this.targetPitch - this.pitch) * dampK;
    this.dist += (this.targetDist - this.dist) * dampK;

    // Horizontal orientation hovering cleanly above the holoprojector pedestal so neither single nor dual-blade clips!
    const now = performance.now() * 0.001;
    const isStaff = this.cfg.bladeConfig === 'staff';
    this.saber.group.position.set(
      this.bladeLit && !isStaff ? 0.42 : 0,
      0.08 + Math.sin(now * 1.9) * 0.014,
      0,
    );
    this.saber.group.rotation.set(0, 0, Math.PI * 0.5);
    this.saber.vaapadIntensity = this.cfg.crystalColor === 'amethyst' && this.bladeLit ? 0.42 : 0;
    this.saber.update(dt, true, false);
    this.audio.hum(this.saber.extended, this.bladeLit ? 3.2 : 0);

    for (let i = 0; i < this.holoRings.length; i++) {
      this.holoRings[i].rotation.z += (i % 2 === 0 ? 0.45 : -0.32) * dt;
    }

    // Offset look center slightly left so the horizontal hilt & blades sit cleanly beside the right selector panel
    const aspect = innerWidth / Math.max(1, innerHeight);
    if (Math.abs(this.cam.aspect - aspect) > 1e-4) {
      this.cam.aspect = aspect;
      this.cam.updateProjectionMatrix();
    }
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    const focusY = 0.08;
    const rightBias = innerWidth > 860 ? 0.16 * this.dist : 0;
    const cx = Math.sin(this.yaw) * cosP * this.dist;
    const cy = focusY + sinP * this.dist;
    const cz = Math.cos(this.yaw) * cosP * this.dist;

    const camRightX = Math.cos(this.yaw);
    const camRightZ = -Math.sin(this.yaw);
    this.cam.position.set(cx + camRightX * rightBias, cy, cz + camRightZ * rightBias);
    this.cam.lookAt(camRightX * rightBias, focusY, camRightZ * rightBias);

    this.renderer.setViewport(0, 0, innerWidth, innerHeight);
    this.renderer.setScissorTest(false);
    this.renderer.render(this.scene, this.cam);
  }

  private ensureScene(): void {
    if (this.scene) return;
    const sc = new THREE.Scene();
    sc.background = new THREE.Color(0x0c0b10);
    sc.fog = new THREE.FogExp2(0x0c0b10, 0.14);

    // 3-Point Warm Jedi Workshop Lighting (constant light count!)
    const keyWarm = new THREE.DirectionalLight(0xffe0b8, 2.85);
    keyWarm.position.set(2.4, 3.2, 2.8);
    sc.add(keyWarm);

    const rimCyan = new THREE.DirectionalLight(0x64d6ff, 1.55);
    rimCyan.position.set(-2.6, 1.4, -2.4);
    sc.add(rimCyan);

    const backAmber = new THREE.PointLight(0xff9e44, 2.2, 8.5, 1.6);
    backAmber.position.set(-1.6, 0.9, 1.8);
    sc.add(backAmber);

    const hemi = new THREE.HemisphereLight(0xf6dfc2, 0x1b1e2c, 0.95);
    sc.add(hemi);

    // Workshop workbench plinth & rotating holoprojector rings
    const stage = new THREE.Group();
    const benchMat = new THREE.MeshStandardMaterial({ color: 0x222028, metalness: 0.55, roughness: 0.58 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xc29246, metalness: 0.85, roughness: 0.30 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x14161c, metalness: 0.65, roughness: 0.45 });

    const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.08, 0.12, 32), benchMat);
    tableTop.position.y = -0.34;
    const emitterPad = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.05, 24), darkMat);
    emitterPad.position.y = -0.265;
    const emitterRim = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.012, 8, 32), brassMat);
    emitterRim.rotation.x = Math.PI / 2;
    emitterRim.position.y = -0.242;
    stage.add(tableTop, emitterPad, emitterRim);

    const holoMat = new THREE.MeshBasicMaterial({
      color: 0x5ce6ff,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.holoRings = [];
    for (const [r, tube, y] of [
      [0.29, 0.004, -0.22],
      [0.44, 0.003, -0.24],
      [0.62, 0.0025, -0.26],
    ] as const) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 6, 48), holoMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = y;
      stage.add(ring);
      this.holoRings.push(ring);
    }

    // Subtle upward workshop holo-cone glow
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0x62d8ff,
      transparent: true,
      opacity: 0.07,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.24, 0.42, 24, 1, true), coneMat);
    cone.position.y = -0.04;
    stage.add(cone);

    sc.add(stage);
    this.stageGroup = stage;

    this.saber = new Saber(getCrystalSpec(this.cfg.crystalColor).hex, true);
    this.saber.group.visible = true;
    sc.add(this.saber.group);

    this.scene = sc;
    this.cam = new THREE.PerspectiveCamera(40, innerWidth / Math.max(1, innerHeight), 0.05, 80);
  }

  private applyConfig(next: SaberConfig, persist = true): void {
    this.cfg = { ...next };
    if (persist) saveSaberConfig(this.cfg);
    this.saber?.applySaberConfig(this.cfg);
    if (this.saber) {
      this.saber.on = this.bladeLit;
    }
    this.onApply?.({ ...this.cfg });
    this.renderPanel();
  }

  private syncIgniteButton(): void {
    const btn = document.getElementById('wbIgniteBtn');
    if (btn) {
      btn.textContent = this.bladeLit ? 'Extinguish Blade (Space)' : 'Ignite Blade (Space)';
      btn.classList.toggle('lit', this.bladeLit);
    }
  }

  private renderPanel(): void {
    const body = document.getElementById('wbPanelBody');
    const title = document.getElementById('wbCrystalTitle');
    const lore = document.getElementById('wbCrystalLore');
    const crystal = getCrystalSpec(this.cfg.crystalColor);
    if (title) {
      title.textContent = `${crystal.name} // ${this.cfg.bladeConfig === 'staff' ? 'Dual-Blade Staff' : 'Single Blade'}`;
      title.style.color = crystal.css;
    }
    if (lore) lore.textContent = crystal.lore;
    if (!body) return;

    const section = <T extends string>(
      label: string,
      key: keyof SaberConfig,
      items: readonly { id: T; name: string; note?: string }[],
      selected: T,
    ) => {
      const pills = items
        .map(
          (it) =>
            `<button type="button" class="wbPill${it.id === selected ? ' active' : ''}" data-wb-key="${key}" data-wb-val="${it.id}" title="${it.note ?? it.name}">${it.name}</button>`,
        )
        .join('');
      return `<div class="wbSection"><div class="wbLabel">${label}</div><div class="wbGrid">${pills}</div></div>`;
    };

    const crystalSwatches = KYBER_CRYSTALS.map(
      (c) =>
        `<button type="button" class="wbSwatch${c.id === this.cfg.crystalColor ? ' active' : ''}" data-wb-key="crystalColor" data-wb-val="${c.id}" title="${c.name}" style="--sw:${c.css}"><i></i><span>${c.name.split(' ').pop()}</span></button>`,
    ).join('');

    const finishSwatches = MATERIAL_FINISHES.map(
      (f) =>
        `<button type="button" class="wbPill${f.id === this.cfg.materialFinish ? ' active' : ''}" data-wb-key="materialFinish" data-wb-val="${f.id}"><span class="wbDot" style="background:${f.swatch}"></span>${f.name}</button>`,
    ).join('');

    const maceHint =
      this.cfg.hiltStyle === 'mace_windu'
        ? '<div class="wbNote">Mace Windu canon GLB active. Selecting Emitter, Switch, Sleeve, or Pommel switches to modular assembly.</div>'
        : '';

    body.innerHTML =
      `<div class="wbSection"><div class="wbLabel">Kyber Crystal</div><div class="wbSwatches">${crystalSwatches}</div></div>` +
      section('Blade Configuration', 'bladeConfig', BLADE_CONFIGS, this.cfg.bladeConfig) +
      section('Hilt Style', 'hiltStyle', HILT_STYLES, this.cfg.hiltStyle) +
      maceHint +
      `<div class="wbSection"><div class="wbLabel">Material Finish</div><div class="wbGrid">${finishSwatches}</div></div>` +
      section('Emitter', 'emitter', EMITTER_PARTS, this.cfg.emitter) +
      section('Switch', 'switchPart', SWITCH_PARTS, this.cfg.switchPart) +
      section('Grip Sleeve', 'sleeve', SLEEVE_PARTS, this.cfg.sleeve) +
      section('Pommel', 'pommel', POMMEL_PARTS, this.cfg.pommel);
  }

  private bindUI(): void {
    if (this.uiBound) return;
    this.uiBound = true;

    const body = document.getElementById('wbPanelBody');
    body?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-wb-key]');
      if (!btn || !this.active) return;
      e.stopPropagation();
      const key = btn.dataset.wbKey as keyof SaberConfig;
      const val = btn.dataset.wbVal as string;
      const next: SaberConfig = { ...this.cfg, [key]: val } as SaberConfig;
      // If user clicks a modular part while on Mace Windu GLB, smoothly switch to Katana Ronin modular base
      if (
        this.cfg.hiltStyle === 'mace_windu' &&
        (key === 'emitter' || key === 'switchPart' || key === 'sleeve' || key === 'pommel')
      ) {
        next.hiltStyle = 'katana_ronin';
      }
      this.audio.init();
      if (key === 'crystalColor' || key === 'bladeConfig') {
        this.audio.saberOn();
        if (!this.bladeLit) {
          this.bladeLit = true;
          this.syncIgniteButton();
        }
        const wanted = next.bladeConfig === 'staff' ? 2.85 : 2.15;
        if (this.targetDist < wanted) this.targetDist = wanted;
      } else {
        this.audio.dialogueChime('passive');
      }
      this.applyConfig(next, true);
    });

    document.getElementById('wbIgniteBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.active) this.toggleIgnite();
    });
    document.getElementById('wbCloseBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.close();
    });

    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      e.preventDefault();
      this.dragging = true;
      this.dragPointerId = e.pointerId;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch { /* ignore unsupported capture */ }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.active || !this.dragging || e.pointerId !== this.dragPointerId) return;
      e.preventDefault();
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.orbit(-dx * 0.009, dy * 0.007);
    });
    const endDrag = (e: PointerEvent) => {
      if (!this.dragging || e.pointerId !== this.dragPointerId) return;
      this.dragging = false;
      this.dragPointerId = -1;
      try {
        if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      } catch { /* ignore */ }
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.active) return;
        e.preventDefault();
        this.zoom(e.deltaY > 0 ? 1.1 : 0.91);
      },
      { passive: false },
    );
    canvas.addEventListener(
      'touchstart',
      (e) => {
        if (!this.active) return;
        if (e.touches.length === 2) {
          this.dragging = false;
          this.pinchDist = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY,
          );
        }
      },
      { passive: true },
    );
    canvas.addEventListener(
      'touchmove',
      (e) => {
        if (!this.active) return;
        if (e.touches.length === 2 && this.pinchDist > 10) {
          const d = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY,
          );
          if (d > 10) {
            this.zoom(this.pinchDist / d);
            this.pinchDist = d;
          }
        }
      },
      { passive: true },
    );
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.active) return;
        if (e.code === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.close();
        } else if (e.code === 'Space') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.toggleIgnite();
        }
      },
      true,
    );
  }
}
