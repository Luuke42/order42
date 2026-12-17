import * as THREE from 'three';
import type { Audio } from '../core/audio';
import type { UiNavInput } from '../game';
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

interface TythonRelicPreset {
  id: string;
  name: string;
  note: string;
  patch: Partial<SaberConfig>;
}

const TYTHON_POI_UNLOCKS_KEY = 'eo42_tython_poi_unlocks_v1';

const TYTHON_RELIC_PRESETS: readonly TythonRelicPreset[] = [
  {
    id: 'venator_wreck',
    name: 'Republic Gold Hilt',
    note: 'Venator Wreck Force Echo relic',
    patch: { hiltStyle: 'jedi_temple', materialFinish: 'electrum_gold', crystalColor: 'gold', sleeve: 'engraved' },
  },
  {
    id: 'relay_spire',
    name: 'Azure Signal Crystal',
    note: 'Imperial Relay Force Echo relic',
    patch: { crystalColor: 'cyan', switchPart: 'chron_toggle', materialFinish: 'beskar' },
  },
  {
    id: 'lighthouse',
    name: 'Seafoam Emitter',
    note: 'Ancient Lighthouse Force Echo relic',
    patch: { hiltStyle: 'katana_ronin', emitter: 'flared', crystalColor: 'cyan', materialFinish: 'chrome', pommel: 'ring_hook' },
  },
  {
    id: 'stone_circle',
    name: 'Emerald Harmony Crystal',
    note: 'Je-daii Stone Circle Force Echo relic',
    patch: { hiltStyle: 'whills_ancient', crystalColor: 'green', materialFinish: 'weathered_bronze', emitter: 'shroud' },
  },
  {
    id: 'ashla_moon',
    name: 'Ashla White Focus',
    note: 'Moon Ashla Obelisk Force Echo relic',
    patch: { hiltStyle: 'whills_ancient', crystalColor: 'white', materialFinish: 'chrome', bladeConfig: 'staff' },
  },
];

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
  private bladeBounceLight: THREE.PointLight | null = null;
  private bounceIntensity = 0;
  private dustPoints: THREE.Points | null = null;
  private dustBasePos: Float32Array | null = null;
  private dustPos: Float32Array | null = null;
  private dustMat: THREE.PointsMaterial | null = null;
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
  private focusIdx = 0;
  private gamepadMode = false;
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
    this.dist = this.formViewDistances().unlit;
    this.targetYaw = this.yaw;
    this.targetPitch = this.pitch;
    this.targetDist = this.dist;
    this.autoSpin = true;
    this.autoResumeT = 0;
    this.focusIdx = 0;
    this.active = true;

    this.renderer.domElement.classList.add('activeScene');
    const overlay = document.getElementById('workbenchOverlay');
    if (overlay) overlay.style.display = 'flex';
    this.renderPanel();
    this.syncFocusVisual(false);
    this.syncIgniteButton();
    this.syncChromeHints();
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

  private formViewDistances(form: SaberConfig['bladeConfig'] = this.cfg.bladeConfig): { unlit: number; lit: number } {
    if (form === 'staff') return { unlit: 1.05, lit: 2.85 };
    if (form === 'crossguard') return { unlit: 0.90, lit: 2.55 };
    if (form === 'shoto') return { unlit: 0.72, lit: 1.88 };
    return { unlit: 0.78, lit: 2.15 };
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

  public resetCamera(): void {
    this.targetYaw = 0.42;
    this.targetPitch = 0.22;
    const vd = this.formViewDistances();
    this.targetDist = this.bladeLit ? vd.lit : vd.unlit;
    this.autoSpin = true;
    this.autoResumeT = 0;
    this.audio.dialogueChime('passive');
  }

  public setGamepadMode(usingPad: boolean): void {
    if (this.gamepadMode === usingPad) return;
    this.gamepadMode = usingPad;
    this.syncIgniteButton();
    this.syncChromeHints();
  }

  private getPanelButtons(): HTMLButtonElement[] {
    const body = document.getElementById('wbPanelBody');
    if (!body) return [];
    return Array.from(body.querySelectorAll<HTMLButtonElement>('button[data-wb-key]'));
  }

  private syncFocusVisual(scroll = true): void {
    const btns = this.getPanelButtons();
    if (!btns.length) return;
    this.focusIdx = ((this.focusIdx % btns.length) + btns.length) % btns.length;
    btns.forEach((b, i) => b.classList.toggle('wbFocus', i === this.focusIdx));
    if (scroll) {
      btns[this.focusIdx]?.scrollIntoView({ block: 'nearest' });
    }
  }

  private navigate2D(btns: HTMLButtonElement[], curIdx: number, dx: number, dy: number): number {
    if (btns.length <= 1) return 0;
    const idx = Math.max(0, Math.min(btns.length - 1, curIdx));
    const rects = btns.map((el) => el.getBoundingClientRect());
    const hasLayout = rects[0].width > 0 && rects[0].height > 0;
    const rows: number[][] = [];
    if (hasLayout) {
      let rowTop = -1e9;
      for (let i = 0; i < btns.length; i++) {
        if (rows.length === 0 || Math.abs(rects[i].top - rowTop) > 16) {
          rows.push([i]);
          rowTop = rects[i].top;
        } else {
          rows[rows.length - 1].push(i);
        }
      }
    } else {
      for (let i = 0; i < btns.length; i++) rows.push([i]);
    }
    let rIdx = 0;
    let cIdx = 0;
    for (let r = 0; r < rows.length; r++) {
      const c = rows[r].indexOf(idx);
      if (c >= 0) {
        rIdx = r;
        cIdx = c;
        break;
      }
    }
    if (dy !== 0) {
      if (rows.length === 1) return (idx + dy + btns.length) % btns.length;
      const nextR = (rIdx + dy + rows.length) % rows.length;
      const targetRow = rows[nextR];
      if (hasLayout) {
        const curCx = rects[idx].left + rects[idx].width * 0.5;
        let best = targetRow[0];
        let bestDist = Infinity;
        for (const cand of targetRow) {
          const d = Math.abs(rects[cand].left + rects[cand].width * 0.5 - curCx);
          if (d < bestDist) {
            bestDist = d;
            best = cand;
          }
        }
        return best;
      }
      return targetRow[Math.min(cIdx, targetRow.length - 1)];
    }
    if (dx !== 0) {
      const row = rows[rIdx];
      if (row.length > 1) {
        const nextC = cIdx + dx;
        if (nextC >= 0 && nextC < row.length) return row[nextC];
      }
      return (idx + dx + btns.length) % btns.length;
    }
    return idx;
  }

  private getUnlockedTythonRelics(): Set<string> {
    try {
      const raw = localStorage.getItem(TYTHON_POI_UNLOCKS_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set();
    } catch {
      return new Set();
    }
  }

  private equipButton(btn: HTMLButtonElement): void {
    const key = btn.dataset.wbKey as keyof SaberConfig | 'relicPreset';
    const val = btn.dataset.wbVal as string;
    if (!key || !val) return;
    const btns = this.getPanelButtons();
    const bIdx = btns.indexOf(btn);
    if (bIdx >= 0) this.focusIdx = bIdx;

    if (key === 'relicPreset') {
      const relic = TYTHON_RELIC_PRESETS.find((r) => r.id === val);
      if (!relic) return;
      const next: SaberConfig = { ...this.cfg, ...relic.patch };
      this.audio.init();
      this.audio.saberOn();
      if (!this.bladeLit) {
        this.bladeLit = true;
        this.syncIgniteButton();
      }
      const wanted = this.formViewDistances(next.bladeConfig).lit;
      if (this.targetDist < wanted) this.targetDist = wanted;
      this.applyConfig(next, true);
      return;
    }

    const next: SaberConfig = { ...this.cfg, [key]: val } as SaberConfig;
    // If user selects a modular part while on Mace Windu GLB, smoothly switch to Katana Ronin modular base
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
      const wanted = this.formViewDistances(next.bladeConfig).lit;
      if (this.targetDist < wanted) this.targetDist = wanted;
    } else {
      this.audio.dialogueChime('passive');
    }
    this.applyConfig(next, true);
  }

  public handleUiNav(nav: UiNavInput): void {
    if (!this.active) return;
    if (nav.cancel || nav.start) {
      this.close();
      return;
    }
    if (nav.actionX) {
      this.toggleIgnite();
      return;
    }
    if (nav.actionY) {
      this.resetCamera();
      return;
    }

    const btns = this.getPanelButtons();
    if (!btns.length) return;

    if (nav.prevTab || nav.nextTab) {
      const body = document.getElementById('wbPanelBody');
      const sections = body ? Array.from(body.querySelectorAll<HTMLElement>('.wbSection')) : [];
      if (sections.length > 0) {
        const curBtn = btns[Math.max(0, Math.min(btns.length - 1, this.focusIdx))];
        const curSec = curBtn?.closest<HTMLElement>('.wbSection');
        const curSecIdx = curSec ? Math.max(0, sections.indexOf(curSec)) : 0;
        const dir = nav.nextTab ? 1 : -1;
        const nextSec = sections[(curSecIdx + dir + sections.length) % sections.length];
        const firstInSec = nextSec?.querySelector<HTMLButtonElement>('button[data-wb-key]');
        if (firstInSec) {
          const nextIdx = btns.indexOf(firstInSec);
          if (nextIdx >= 0) {
            this.focusIdx = nextIdx;
            this.syncFocusVisual(true);
          }
        }
      }
      return;
    }

    if (nav.dx !== 0 || nav.dy !== 0) {
      this.focusIdx = this.navigate2D(btns, this.focusIdx, nav.dx, nav.dy);
      this.syncFocusVisual(true);
      return;
    }

    if (nav.confirm) {
      const curBtn = btns[Math.max(0, Math.min(btns.length - 1, this.focusIdx))];
      if (curBtn) this.equipButton(curBtn);
    }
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
      const wanted = this.formViewDistances().lit;
      if (this.targetDist < wanted) this.targetDist = wanted;
    } else {
      this.audio.saberOff();
      if (this.targetDist > 1.35) this.targetDist = this.formViewDistances().unlit;
    }
    this.syncIgniteButton();
  }

  public render(dt: number, pad?: { connected: boolean; rx: number; ry: number; lt: number; rt: number }): void {
    if (!this.active || !this.scene || !this.cam || !this.saber || !this.stageGroup) return;

    if (pad?.connected) {
      if (Math.abs(pad.rx) > 0.14 || Math.abs(pad.ry) > 0.14) {
        this.orbit(-pad.rx * 2.0 * dt, pad.ry * 1.5 * dt);
      }
      const trigZoom = pad.rt - pad.lt;
      if (Math.abs(trigZoom) > 0.08) {
        this.zoom(1 - trigZoom * 1.25 * dt);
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
    const xOffset =
      this.bladeLit && !isStaff
        ? (this.cfg.bladeConfig === 'crossguard' ? 0.50 : this.cfg.bladeConfig === 'shoto' ? 0.34 : 0.42)
        : 0;
    this.saber.group.position.set(
      xOffset,
      0.08 + Math.sin(now * 1.9) * 0.014,
      0,
    );
    this.saber.group.rotation.set(0, 0, Math.PI * 0.5);
    this.saber.vaapadIntensity = this.cfg.crystalColor === 'amethyst' && this.bladeLit ? 0.42 : 0;
    this.saber.update(dt, true, false);
    this.audio.hum(this.saber.extended, this.bladeLit ? 3.2 : 0);

    // Smoothly ramp permanent bladeBounceLight (0 extinguished -> 3.2 lit) to bathe the hilt & brushed-steel table in Kyber color!
    const crystal = getCrystalSpec(this.cfg.crystalColor);
    const targetBounce = this.bladeLit ? 3.2 * Math.max(0.15, this.saber.extended) : 0;
    this.bounceIntensity += (targetBounce - this.bounceIntensity) * (1 - Math.exp(-9 * dt));
    if (this.bladeBounceLight) {
      this.bladeBounceLight.color.setHex(crystal.hex);
      const shimmer = this.bladeLit ? 0.94 + 0.06 * Math.sin(now * 150.8) : 1.0;
      this.bladeBounceLight.intensity = this.bounceIntensity * shimmer;
      this.bladeBounceLight.position.set(isStaff ? 0 : -0.18, -0.02, 0.22);
    }

    // Drift subtle warm workshop dust motes gently through the glowing Kyber blade light
    if (this.dustPoints && this.dustBasePos && this.dustPos && this.dustMat) {
      const count = this.dustBasePos.length / 3;
      for (let i = 0; i < count; i++) {
        const bx = this.dustBasePos[i * 3];
        const by = this.dustBasePos[i * 3 + 1];
        const bz = this.dustBasePos[i * 3 + 2];
        this.dustPos[i * 3] = bx + Math.sin(now * 0.42 + i * 1.17) * 0.08;
        this.dustPos[i * 3 + 1] = by + Math.cos(now * 0.35 + i * 0.83) * 0.06 + ((now * 0.018 + i * 0.13) % 0.45) - 0.22;
        this.dustPos[i * 3 + 2] = bz + Math.sin(now * 0.38 + i * 1.53) * 0.08;
      }
      (this.dustPoints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      const warmDust = new THREE.Color(0xffdfa8);
      const kyberTint = new THREE.Color(crystal.hex);
      this.dustMat.color.copy(warmDust).lerp(kyberTint, Math.min(0.62, this.bounceIntensity / 3.2 * 0.62));
      this.dustMat.opacity = 0.34 + (this.bounceIntensity / 3.2) * 0.32;
    }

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

    // ONE permanent Kyber bladeBounceLight mounted once (NEVER dynamically added/removed or toggled .visible!)
    this.bladeBounceLight = new THREE.PointLight(getCrystalSpec(this.cfg.crystalColor).hex, 0, 5.2, 1.5);
    this.bladeBounceLight.position.set(-0.18, -0.02, 0.22);
    sc.add(this.bladeBounceLight);

    // Procedural brushed steel / weathered dark-alloy micro-grain texture for the workbench table surface
    const makeTableTextures = () => {
      const N = 256;
      const cDiff = document.createElement('canvas');
      cDiff.width = N;
      cDiff.height = N;
      const dCtx = cDiff.getContext('2d')!;
      dCtx.fillStyle = '#242730';
      dCtx.fillRect(0, 0, N, N);

      const cRough = document.createElement('canvas');
      cRough.width = N;
      cRough.height = N;
      const rCtx = cRough.getContext('2d')!;
      rCtx.fillStyle = '#7c7c7c';
      rCtx.fillRect(0, 0, N, N);

      let s = 90871;
      const rnd = () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
      };
      // Brushed alloy grain lines + circular workbench lathe rings
      for (let y = 0; y < N; y++) {
        const d = Math.round(32 + (rnd() - 0.5) * 16);
        dCtx.fillStyle = `rgb(${d},${d + 2},${d + 7})`;
        dCtx.fillRect(0, y, N, 1);
        const r = Math.round(92 + (rnd() - 0.5) * 44);
        rCtx.fillStyle = `rgb(${r},${r},${r})`;
        rCtx.fillRect(0, y, N, 1);
      }
      // Subtle weathered workshop scuffs & seam grooves
      dCtx.strokeStyle = 'rgba(10, 12, 16, 0.45)';
      dCtx.lineWidth = 1.5;
      for (let i = 0; i < 6; i++) {
        dCtx.beginPath();
        dCtx.arc(N * 0.5, N * 0.5, 22 + i * 19, 0, Math.PI * 2);
        dCtx.stroke();
      }
      for (let i = 0; i < 48; i++) {
        const x0 = rnd() * N;
        const y0 = rnd() * N;
        const a = rnd() * Math.PI * 2;
        const l = 12 + rnd() * 36;
        dCtx.strokeStyle = rnd() < 0.5 ? 'rgba(90,98,112,0.22)' : 'rgba(12,14,18,0.28)';
        dCtx.beginPath();
        dCtx.moveTo(x0, y0);
        dCtx.lineTo(x0 + Math.cos(a) * l, y0 + Math.sin(a) * l);
        dCtx.stroke();
        rCtx.strokeStyle = 'rgba(215,215,215,0.35)';
        rCtx.beginPath();
        rCtx.moveTo(x0, y0);
        rCtx.lineTo(x0 + Math.cos(a) * l, y0 + Math.sin(a) * l);
        rCtx.stroke();
      }
      const map = new THREE.CanvasTexture(cDiff);
      map.colorSpace = THREE.SRGBColorSpace;
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.repeat.set(2, 2);
      const rough = new THREE.CanvasTexture(cRough);
      rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
      rough.repeat.set(2, 2);
      return { map, rough };
    };
    const tblTex = makeTableTextures();

    // Workshop workbench plinth & rotating holoprojector rings
    const stage = new THREE.Group();
    const benchMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tblTex.map,
      roughnessMap: tblTex.rough,
      bumpMap: tblTex.rough,
      bumpScale: 0.004,
      metalness: 0.78,
      roughness: 0.36,
      envMapIntensity: 1.35,
    });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xd09e4c, metalness: 0.92, roughness: 0.24, envMapIntensity: 1.5 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x161922, metalness: 0.74, roughness: 0.38, envMapIntensity: 1.25 });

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

    // Subtle warm workshop dust motes drifting through the glowing Kyber blade light
    const dustCount = 96;
    const dustBase = new Float32Array(dustCount * 3);
    const dustPos = new Float32Array(dustCount * 3);
    let ds = 42773;
    const drnd = () => {
      ds = (ds * 1664525 + 1013904223) >>> 0;
      return ds / 4294967296;
    };
    for (let i = 0; i < dustCount; i++) {
      const ang = drnd() * Math.PI * 2;
      const rad = 0.14 + drnd() * 1.18;
      const px = Math.cos(ang) * rad;
      const py = -0.20 + drnd() * 0.92;
      const pz = Math.sin(ang) * rad;
      dustBase[i * 3] = px;
      dustBase[i * 3 + 1] = py;
      dustBase[i * 3 + 2] = pz;
      dustPos[i * 3] = px;
      dustPos[i * 3 + 1] = py;
      dustPos[i * 3 + 2] = pz;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const cMote = document.createElement('canvas');
    cMote.width = 32;
    cMote.height = 32;
    const mCtx = cMote.getContext('2d')!;
    const mg = mCtx.createRadialGradient(16, 16, 0, 16, 16, 16);
    mg.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    mg.addColorStop(0.45, 'rgba(255,244,218,0.52)');
    mg.addColorStop(1.0, 'rgba(0,0,0,0.0)');
    mCtx.fillStyle = mg;
    mCtx.fillRect(0, 0, 32, 32);
    const moteTex = new THREE.CanvasTexture(cMote);
    moteTex.colorSpace = THREE.SRGBColorSpace;
    this.dustMat = new THREE.PointsMaterial({
      map: moteTex,
      color: 0xffdfa8,
      size: 0.022,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(dustGeo, this.dustMat);
    this.dustBasePos = dustBase;
    this.dustPos = dustPos;
    stage.add(this.dustPoints);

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
      const keyLbl = this.gamepadMode ? 'X' : 'Space';
      btn.textContent = this.bladeLit ? `Extinguish Blade (${keyLbl})` : `Ignite Blade (${keyLbl})`;
      btn.classList.toggle('lit', this.bladeLit);
    }
  }

  private syncChromeHints(): void {
    const hint = document.getElementById('wbHint');
    if (hint) {
      hint.textContent = this.gamepadMode
        ? 'D-Pad/L-Stick Navigate | LB/RB Section | A Equip | X Ignite | Y Reset Cam | R-Stick Orbit | LT/RT Zoom | B Apply & Exit'
        : 'Arrows/WASD Navigate | Q/E Section | Enter Equip | Space/X Ignite | Y Reset Cam | Drag/R-Stick Orbit | Wheel/LT-RT Zoom | Esc Exit';
    }
    const closeBtn = document.getElementById('wbCloseBtn');
    if (closeBtn) {
      closeBtn.textContent = this.gamepadMode ? 'Apply & Exit [B]' : 'Apply & Exit (Esc)';
    }
  }

  private renderPanel(): void {
    const body = document.getElementById('wbPanelBody');
    const title = document.getElementById('wbCrystalTitle');
    const lore = document.getElementById('wbCrystalLore');
    const crystal = getCrystalSpec(this.cfg.crystalColor);
    if (title) {
      const formLabel = BLADE_CONFIGS.find((b) => b.id === this.cfg.bladeConfig)?.name ?? 'Single Blade';
      title.textContent = `${crystal.name} // ${formLabel}`;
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

    const unlockedRelics = this.getUnlockedTythonRelics();
    const relicPills = TYTHON_RELIC_PRESETS.map((r) =>
      unlockedRelics.has(r.id)
        ? `<button type="button" class="wbPill" data-wb-key="relicPreset" data-wb-val="${r.id}" title="${r.note}">${r.name}</button>`
        : `<span class="wbPill" style="opacity:0.42;cursor:default" title="Discover on Tython to unlock">[Locked] ${r.name}</span>`,
    ).join('');

    body.innerHTML =
      `<div class="wbSection"><div class="wbLabel">Kyber Crystal</div><div class="wbSwatches">${crystalSwatches}</div></div>` +
      section('Blade Configuration', 'bladeConfig', BLADE_CONFIGS, this.cfg.bladeConfig) +
      section('Hilt Style', 'hiltStyle', HILT_STYLES, this.cfg.hiltStyle) +
      maceHint +
      `<div class="wbSection"><div class="wbLabel">Material Finish</div><div class="wbGrid">${finishSwatches}</div></div>` +
      section('Emitter', 'emitter', EMITTER_PARTS, this.cfg.emitter) +
      section('Switch', 'switchPart', SWITCH_PARTS, this.cfg.switchPart) +
      section('Grip Sleeve', 'sleeve', SLEEVE_PARTS, this.cfg.sleeve) +
      section('Pommel', 'pommel', POMMEL_PARTS, this.cfg.pommel) +
      `<div class="wbSection"><div class="wbLabel">Tython Force Echo Relics (${unlockedRelics.size}/${TYTHON_RELIC_PRESETS.length})</div><div class="wbGrid">${relicPills}</div></div>`;

    this.syncFocusVisual(false);
  }

  private bindUI(): void {
    if (this.uiBound) return;
    this.uiBound = true;

    const body = document.getElementById('wbPanelBody');
    body?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-wb-key]');
      if (!btn || !this.active) return;
      e.stopPropagation();
      this.equipButton(btn);
    });
    body?.addEventListener('mouseover', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-wb-key]');
      if (!btn || !this.active) return;
      const btns = this.getPanelButtons();
      const idx = btns.indexOf(btn);
      if (idx >= 0 && idx !== this.focusIdx) {
        this.focusIdx = idx;
        this.syncFocusVisual(false);
      }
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
        if (e.code === 'Space') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.toggleIgnite();
        }
      },
      true,
    );
  }
}
