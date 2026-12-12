import * as THREE from 'three';
import type { Game } from '../game';
import { PAD, type StandardizedPadState } from './input';
import { clamp } from './math';
import { Podracer } from '../vehicles/hover';

const _eyePos = new THREE.Vector3();
const _eyeFwd = new THREE.Vector3();
const _eyeUp = new THREE.Vector3();
const _vehQuat = new THREE.Quaternion();
const _qInv = new THREE.Quaternion();
const _qHead = new THREE.Quaternion();
const _eHead = new THREE.Euler();
const _leadLocal = new THREE.Vector3();
const _eyeOffset = new THREE.Vector3();

/**
 * PCVR (WebXR / OpenXR) & Desktop VR Stereo 360 Cockpit Manager for Escape Order 42.
 *
 * Features:
 * 1. Native OpenXR / WebXR `immersive-vr` stereo headset sessions (SteamVR, Quest Link / Air Link /
 *    Virtual Desktop, Valve Index, HTC Vive, WMR) at native headset refresh rate (72/90/120 Hz).
 * 2. Desktop VR Stereo 360 Cockpit Mode fallback when toggled without an HMD connected:
 *    dual-eye Side-by-Side (SBS) 64mm IPD stereoscopic rendering + full 360-degree cockpit head-look.
 * 3. Comfort-first 6DoF VR cockpit anchoring: locks Starfighters & Podracers into 1:1 3D Cockpit view,
 *    bypasses 2D screen-space post-processing / camera shake, and supports seated pose recentering.
 * 4. 3D Diegetic Holographic Cockpit HUD: collimated 3D reticle, world-converged 3D target lead pip,
 *    and angled 3D holographic telemetry display mounted directly inside the cockpit.
 * 5. WebXR Motion Controller flight/podrace input bridge (`session.inputSources` -> `Input`).
 */
export class VRManager {
  readonly vrRig = new THREE.Group();
  private readonly headMount = new THREE.Group();
  private readonly diegeticHudGroup = new THREE.Group();

  private readonly eyeCamL = new THREE.PerspectiveCamera(86, 1, 0.035, 32000);
  private readonly eyeCamR = new THREE.PerspectiveCamera(86, 1, 0.035, 32000);

  private xrSupported = false;
  private xrSession: XRSession | null = null;
  private previewStereo = false;

  // Desktop 360-degree VR preview head orientation (radians, relative to forward +Z cockpit axis)
  private previewYaw = 0;
  private previewPitch = 0;

  // Seated WebXR head recenter offset in vrRig space
  private recenterOffset = new THREE.Vector3();
  private recenterYaw = 0;
  private needsInitialRecenter = false;
  private prevRecenterBtn = false;

  // 3D Diegetic Holographic Cockpit HUD elements
  private reticleMesh: THREE.Mesh;
  private leadPipMesh: THREE.Mesh;
  private hudPanelMesh: THREE.Mesh;
  private hudCanvas: HTMLCanvasElement | null = null;
  private hudCtx: CanvasRenderingContext2D | null = null;
  private hudTex: THREE.CanvasTexture | null = null;
  private hudDrawAcc = 1.0;

  onStateChange?: (active: boolean, mode: 'off' | 'webxr' | 'stereo') => void;

  constructor(private readonly game: Game) {
    this.vrRig.name = 'VRCockpitRig';
    // Vehicle cockpits face +Z while Three.js/WebXR cameras look down -Z:
    // rotating headMount by PI around +Y aligns HMD forward (-Z), right (+X), and up (+Y) 1:1 with the cockpit!
    this.headMount.rotation.y = Math.PI;
    this.vrRig.add(this.headMount);

    this.diegeticHudGroup.name = 'VRDiegeticCockpitHud';
    this.diegeticHudGroup.visible = false;
    this.vrRig.add(this.diegeticHudGroup);

    this.reticleMesh = this.buildCollimatedReticle();
    this.leadPipMesh = this.buildCollimatedLeadPip();
    this.hudPanelMesh = this.buildDiegeticTelemetryPanel();
    this.diegeticHudGroup.add(this.reticleMesh, this.leadPipMesh, this.hudPanelMesh);

    this.game.scene.add(this.vrRig);
    void this.detectWebXRSupport();
  }

  private async detectWebXRSupport(): Promise<void> {
    try {
      const nav = navigator as Navigator & { xr?: XRSystem };
      if (nav.xr && typeof nav.xr.isSessionSupported === 'function') {
        this.xrSupported = await nav.xr.isSessionSupported('immersive-vr');
      }
    } catch {
      this.xrSupported = false;
    }
  }

  isWebXrAvailable(): boolean {
    return this.xrSupported;
  }

  isActive(): boolean {
    return this.xrSession !== null || this.previewStereo;
  }

  isWebXrSessionActive(): boolean {
    return this.xrSession !== null;
  }

  isStereoPreviewActive(): boolean {
    return this.previewStereo && this.xrSession === null;
  }

  getModeLabel(): string {
    if (this.xrSession) return 'OpenXR Active';
    if (this.previewStereo) return 'Stereo 360';
    return this.xrSupported ? 'Ready (OpenXR)' : 'Off';
  }

  /** Programmatically set 360-degree cockpit head-look angles (yaw/pitch in radians) in Stereo/VR preview. */
  setPreviewHeadAngles(yawRad: number, pitchRad: number): void {
    this.previewYaw = yawRad;
    this.previewPitch = clamp(pitchRad, -1.38, 1.38);
  }

  getPreviewHeadAngles(): { yaw: number; pitch: number } {
    return { yaw: this.previewYaw, pitch: this.previewPitch };
  }

  recenterPose(): void {
    this.previewYaw = 0;
    this.previewPitch = 0;
    if (this.xrSession) {
      this.needsInitialRecenter = true;
    }
  }

  async toggleVR(): Promise<boolean> {
    if (this.isActive()) {
      await this.exitVR();
      return false;
    }
    return this.enterVR();
  }

  async enterVR(): Promise<boolean> {
    if (this.isActive()) return true;

    const nav = navigator as Navigator & { xr?: XRSystem };
    if (nav.xr && typeof nav.xr.requestSession === 'function') {
      try {
        const supported = await nav.xr.isSessionSupported('immersive-vr').catch(() => false);
        if (supported) {
          const session = await nav.xr.requestSession('immersive-vr', {
            optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'],
          });
          this.xrSession = session;
          this.previewStereo = false;
          this.needsInitialRecenter = true;

          const renderer = this.game.renderer;
          renderer.xr.enabled = true;
          renderer.xr.setReferenceSpaceType('local');
          await renderer.xr.setSession(session);

          this.headMount.position.set(0, 0, 0);
          this.headMount.rotation.set(0, Math.PI, 0);
          this.headMount.add(this.game.camera);
          this.game.camera.position.set(0, 0, 0);
          this.game.camera.quaternion.identity();

          this.diegeticHudGroup.visible = true;
          this.hudDrawAcc = 1.0;
          this.game.setCockpitView(true);
          this.game.podCamMode = 'cockpit';

          session.addEventListener('end', () => {
            this.handleXrSessionEnded();
          });

          this.game.hud.toast('OpenXR Headset Active - Press V or Left Stick Click to recenter', '#7ef4ff');
          this.onStateChange?.(true, 'webxr');
          return true;
        }
      } catch (err) {
        console.warn('[vr] OpenXR session request fell back to Desktop Stereo 360 mode:', err);
      }
    }

    // Fallback: Desktop VR Stereo 360 Cockpit Mode (works on any PC monitor for testing & SBS stereo displays!)
    this.previewStereo = true;
    this.previewYaw = 0;
    this.previewPitch = 0;
    this.vrRig.visible = true;
    this.diegeticHudGroup.visible = true;
    this.hudDrawAcc = 1.0;
    this.game.setCockpitView(true);
    this.game.podCamMode = 'cockpit';
    this.game.hud.toast('VR Stereo 360 Cockpit Active - Alt+Mouse / Brackets look 360, V exit', '#7ef4ff');
    this.onStateChange?.(true, 'stereo');
    return true;
  }

  async exitVR(): Promise<void> {
    if (this.xrSession) {
      const s = this.xrSession;
      this.xrSession = null;
      try {
        await s.end();
      } catch {
        this.handleXrSessionEnded();
      }
      return;
    }
    if (this.previewStereo) {
      this.previewStereo = false;
      this.previewYaw = 0;
      this.previewPitch = 0;
      this.diegeticHudGroup.visible = false;
      this.game.input.setXrControllerState(null);
      this.game.hud.toast('VR Mode Off', '#a8d8ff');
      this.onStateChange?.(false, 'off');
    }
  }

  private handleXrSessionEnded(): void {
    this.xrSession = null;
    this.previewStereo = false;
    this.diegeticHudGroup.visible = false;
    this.game.renderer.xr.enabled = false;
    this.game.input.setXrControllerState(null);
    if (this.game.camera.parent === this.headMount) {
      this.headMount.remove(this.game.camera);
    }
    this.onStateChange?.(false, 'off');
  }

  /** Poll WebXR motion controllers (and Desktop Stereo 360 head-look keys/Alt+Mouse) before vehicle input runs. */
  pollXrControllers(dt = 1 / 60): void {
    if (this.previewStereo) {
      const inp = this.game.input;
      const lookHeld = inp.down('AltLeft') || inp.down('AltRight') || inp.mouseDown(1);
      if (lookHeld) {
        this.previewYaw -= inp.mouseDX * 0.0055;
        this.previewPitch = clamp(this.previewPitch - inp.mouseDY * 0.0055, -1.38, 1.38);
        inp.mouseDX = 0;
        inp.mouseDY = 0;
      }
      const keyYaw =
        (inp.down('BracketLeft') || inp.down('Numpad4') ? 1 : 0) -
        (inp.down('BracketRight') || inp.down('Numpad6') ? 1 : 0);
      const keyPitch =
        (inp.down('Numpad8') || inp.down('PageUp') ? 1 : 0) -
        (inp.down('Numpad2') || inp.down('PageDown') ? 1 : 0);
      if (keyYaw !== 0) this.previewYaw += keyYaw * 1.85 * dt;
      if (keyPitch !== 0) this.previewPitch = clamp(this.previewPitch + keyPitch * 1.45 * dt, -1.38, 1.38);
      if (inp.pressed('Home') || inp.pressed('Numpad5')) {
        this.previewYaw = 0;
        this.previewPitch = 0;
      }
    }
    if (!this.xrSession) return;
    const buttons = new Array<boolean>(16).fill(false);
    let lx = 0;
    let ly = 0;
    let rx = 0;
    let ry = 0;
    let lt = 0;
    let rt = 0;
    let hasPad = false;
    let recenterDown = false;

    for (const src of this.xrSession.inputSources) {
      const gp = src.gamepad;
      if (!gp) continue;
      hasPad = true;
      const axX = gp.axes.length >= 4 ? (gp.axes[2] ?? 0) : (gp.axes[0] ?? 0);
      const axY = gp.axes.length >= 4 ? (gp.axes[3] ?? 0) : (gp.axes[1] ?? 0);
      const trig = gp.buttons[0]?.value ?? (gp.buttons[0]?.pressed ? 1 : 0);
      const grip = !!(gp.buttons[1]?.pressed || (gp.buttons[1]?.value ?? 0) > 0.5);
      const stickClick = !!gp.buttons[3]?.pressed;
      const btnPrimary = !!gp.buttons[4]?.pressed;
      const btnSecondary = !!gp.buttons[5]?.pressed;

      if (src.handedness === 'left') {
        lx = axX;
        ly = axY;
        lt = Math.max(lt, trig);
        if (grip) buttons[PAD.LB] = true;
        if (btnPrimary) buttons[PAD.X] = true;
        if (btnSecondary) buttons[PAD.Y] = true;
        if (stickClick) recenterDown = true;
      } else {
        rx = axX;
        ry = axY;
        rt = Math.max(rt, trig);
        if (grip) buttons[PAD.RB] = true;
        if (btnPrimary) buttons[PAD.A] = true;
        if (btnSecondary) buttons[PAD.B] = true;
        if (stickClick) buttons[PAD.R3] = true;
      }
    }

    if (recenterDown && !this.prevRecenterBtn) {
      this.recenterPose();
    }
    this.prevRecenterBtn = recenterDown;

    if (hasPad) {
      const st: StandardizedPadState = {
        id: 'OpenXR Motion Controllers',
        lx,
        ly,
        rx,
        ry,
        lt,
        rt,
        buttons,
      };
      this.game.input.setXrControllerState(st);
    } else {
      this.game.input.setXrControllerState(null);
    }
  }

  /**
   * Synchronize the 6DoF VR cockpit rig & 3D Diegetic Holographic HUD to the active Starfighter or Podracer
   * right before rendering.
   */
  syncToActiveVehicle(dt: number): void {
    if (!this.isActive()) {
      this.diegeticHudGroup.visible = false;
      return;
    }
    this.vrRig.visible = true;

    const p = this.game.player;
    const ship = this.game.activeShip;
    const hover = this.game.activeHover;

    if (p.mode === 'ship' && ship && ship.state !== 'destroyed') {
      _eyePos.copy(ship.pos);
      _vehQuat.copy(ship.q);
      // CIS unmanned droids mount their cranial chamber slightly forward on the nose
      if (ship.variant === 'vulture' || ship.variant === 'tridroid' || ship.variant === 'hyena') {
        const fwd = ship.forward;
        const up = ship.up;
        _eyePos
          .addScaledVector(fwd, ship.variant === 'tridroid' ? 1.85 : ship.variant === 'hyena' ? 1.05 : 1.45)
          .addScaledVector(up, ship.variant === 'hyena' ? 0.65 : 0.36);
      }
      this.vrRig.position.copy(_eyePos);
      this.vrRig.quaternion.copy(_vehQuat);
      this.updateDiegeticHudForShip(dt, ship);
    } else if (p.mode === 'hover' && hover instanceof Podracer && !hover.destroyed) {
      hover.setFirstPersonMode(true);
      hover.getCockpitCameraPose(_eyePos, _eyeFwd, _eyeUp, _vehQuat);
      this.vrRig.position.copy(_eyePos);
      this.vrRig.quaternion.copy(_vehQuat);
      this.updateDiegeticHudForPodracer(dt, hover);
    } else {
      // Foot / Speeder / Hangar fallback: lock rig to standard main camera pose
      this.vrRig.position.copy(this.game.camera.position);
      this.vrRig.quaternion.copy(this.game.camera.quaternion).multiply(
        _qHead.setFromAxisAngle(_eyeUp.set(0, 1, 0), Math.PI),
      );
      this.diegeticHudGroup.visible = false;
    }

    if (this.xrSession && this.needsInitialRecenter) {
      const xrCam = this.game.renderer.xr.getCamera();
      // Cancel seated headset translation offset inside headMount so pilot's eyes start centered at (0,0,0)
      this.recenterOffset.copy(xrCam.position);
      _eHead.setFromQuaternion(xrCam.quaternion, 'YXZ');
      this.recenterYaw = _eHead.y;
      this.headMount.rotation.set(0, Math.PI - this.recenterYaw, 0);
      this.headMount.position.set(
        Math.cos(this.recenterYaw) * this.recenterOffset.x - Math.sin(this.recenterYaw) * this.recenterOffset.z,
        -this.recenterOffset.y,
        Math.sin(this.recenterYaw) * this.recenterOffset.x + Math.cos(this.recenterYaw) * this.recenterOffset.z,
      );
      this.needsInitialRecenter = false;
    }
  }

  /** Render Side-by-Side (SBS) dual-eye 64mm IPD stereoscopic VR view on desktop monitors. */
  renderStereoPreview(): void {
    const renderer = this.game.renderer;
    const scene = this.game.scene;
    const fullW = window.innerWidth;
    const fullH = window.innerHeight;
    const halfW = Math.max(1, Math.floor(fullW * 0.5));
    const eyeAspect = halfW / Math.max(1, fullH);

    this.vrRig.updateMatrixWorld(true);

    // Base head orientation in world space: vrRig (+Z fwd) -> rotate Y by PI (+ previewYaw), pitch by previewPitch
    _eHead.set(this.previewPitch, Math.PI + this.previewYaw, 0, 'YXZ');
    _qHead.copy(this.vrRig.quaternion).multiply(_qInv.setFromEuler(_eHead));

    const ipdHalf = 0.032; // 64mm human interpupillary distance -> +/-32mm per eye

    for (let eye = 0; eye < 2; eye++) {
      const cam = eye === 0 ? this.eyeCamL : this.eyeCamR;
      cam.fov = 88;
      cam.near = 0.035;
      cam.far = this.game.camera.far;
      cam.aspect = eyeAspect;
      cam.updateProjectionMatrix();

      _eyeOffset.set(eye === 0 ? -ipdHalf : ipdHalf, 0, 0).applyQuaternion(_qHead);
      cam.position.copy(this.vrRig.position).add(_eyeOffset);
      cam.quaternion.copy(_qHead);
      cam.updateMatrixWorld(true);

      this.game.syncSkyboxesToCamera(cam);

      const vx = eye === 0 ? 0 : halfW;
      const vw = eye === 0 ? halfW : fullW - halfW;
      renderer.setViewport(vx, 0, vw, fullH);
      renderer.setScissor(vx, 0, vw, fullH);
      renderer.setScissorTest(true);
      renderer.render(scene, cam);
    }

    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, fullW, fullH);
  }

  // ---------------------------------------------------------------------------
  // 3D Diegetic Holographic Cockpit HUD Builders & Updaters
  // ---------------------------------------------------------------------------

  private buildCollimatedReticle(): THREE.Mesh {
    const size = 128;
    const cv = document.createElement('canvas');
    cv.width = size;
    cv.height = size;
    const ctx = cv.getContext('2d')!;
    const c = size * 0.5;
    ctx.strokeStyle = '#6cf4ff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(c, c, 34, -0.55, 0.55);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c, c, 34, Math.PI - 0.55, Math.PI + 0.55);
    ctx.stroke();
    ctx.fillStyle = '#d8fcff';
    ctx.beginPath();
    ctx.arc(c, c, 3.2, 0, Math.PI * 2);
    ctx.fill();
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(c + s * 16, c);
      ctx.lineTo(c + s * 28, c);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.90,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.19, 0.19), mat);
    m.position.set(0, 0, 1.45);
    m.rotation.y = Math.PI;
    m.frustumCulled = false;
    m.renderOrder = 995;
    return m;
  }

  private buildCollimatedLeadPip(): THREE.Mesh {
    const size = 96;
    const cv = document.createElement('canvas');
    cv.width = size;
    cv.height = size;
    const ctx = cv.getContext('2d')!;
    const c = size * 0.5;
    ctx.strokeStyle = '#ff6438';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(c, c - 26);
    ctx.lineTo(c + 26, c);
    ctx.lineTo(c, c + 26);
    ctx.lineTo(c - 26, c);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c, c, 10, 0, Math.PI * 2);
    ctx.stroke();
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.14), mat);
    m.rotation.y = Math.PI;
    m.visible = false;
    m.frustumCulled = false;
    m.renderOrder = 996;
    return m;
  }

  private buildDiegeticTelemetryPanel(): THREE.Mesh {
    const cv = document.createElement('canvas');
    cv.width = 384;
    cv.height = 128;
    this.hudCanvas = cv;
    this.hudCtx = cv.getContext('2d');
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.hudTex = tex;

    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.125), mat);
    m.position.set(0, -0.145, 0.74);
    m.rotation.set(0.24, Math.PI, 0);
    m.frustumCulled = false;
    m.renderOrder = 995;
    return m;
  }

  private updateDiegeticHudForShip(dt: number, ship: NonNullable<Game['activeShip']>): void {
    this.diegeticHudGroup.visible = true;
    this.reticleMesh.visible = true;
    this.hudPanelMesh.position.set(0, -0.145, 0.74);
    this.hudPanelMesh.rotation.set(0.24, Math.PI, 0);

    // Project 3D enemy lead point onto a 1.62m collimated shell inside vrRig (+Z forward)
    const leadWorld = this.game.getActiveLeadWorldPoint();
    if (leadWorld) {
      _qInv.copy(this.vrRig.quaternion).invert();
      _leadLocal.copy(leadWorld).sub(this.vrRig.position).applyQuaternion(_qInv);
      if (_leadLocal.z > 2.0) {
        _leadLocal.normalize().multiplyScalar(1.62);
        if (Math.abs(_leadLocal.x) < 1.15 && Math.abs(_leadLocal.y) < 0.85) {
          this.leadPipMesh.visible = true;
          this.leadPipMesh.position.copy(_leadLocal);
        } else {
          this.leadPipMesh.visible = false;
        }
      } else {
        this.leadPipMesh.visible = false;
      }
    } else {
      this.leadPipMesh.visible = false;
    }

    this.hudDrawAcc += dt;
    if (!this.hudCtx || !this.hudTex || (dt > 0 && this.hudDrawAcc < 0.08)) return;
    this.hudDrawAcc = 0;

    const ctx = this.hudCtx;
    const W = 384;
    const H = 128;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(4, 13, 24, 0.80)';
    ctx.fillRect(2, 2, W - 4, H - 4);
    ctx.strokeStyle = 'rgba(92, 224, 255, 0.68)';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(3, 3, W - 6, H - 6);

    const kmh = Math.round(ship.speed * 3.6);
    ctx.fillStyle = '#e8fbff';
    ctx.font = 'bold 28px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${kmh}`, 14, 34);
    ctx.fillStyle = '#78cde8';
    ctx.font = 'bold 11px Consolas, monospace';
    ctx.fillText('KM/H', 82, 33);

    // Battle / Mission status top-right
    let statusLine = ship.spec.name.toUpperCase();
    if (this.game.assault?.active) {
      const st = this.game.assault.getStatus();
      statusLine = `${st.allianceTickets} VS ${st.empireTickets}`;
    } else if (this.game.sullust?.active) {
      statusLine = `SULLUST STG ${this.game.sullust.stage + 1}/4`;
    }
    ctx.fillStyle = '#8ce8ff';
    ctx.font = 'bold 13px Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(statusLine, W - 14, 28);

    const shdFrac = ship.spec.maxShields > 0 ? clamp(ship.shields / ship.spec.maxShields, 0, 1) : 0;
    const hullFrac = clamp(ship.hull / Math.max(1, ship.spec.maxHull), 0, 1);
    const heatFrac = clamp(ship.heat, 0, 1);
    const ab1 = ship.getAbilityStatus(1);
    const ab2 = ship.getAbilityStatus(2);

    const drawBar = (x: number, y: number, w: number, label: string, frac: number, col: string) => {
      ctx.fillStyle = '#8ab8d0';
      ctx.font = 'bold 11px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(label, x, y + 10);
      ctx.fillStyle = 'rgba(18, 38, 58, 0.9)';
      ctx.fillRect(x + 42, y, w - 42, 11);
      ctx.fillStyle = col;
      ctx.fillRect(x + 42, y, Math.round((w - 42) * frac), 11);
    };

    drawBar(14, 48, 172, 'SHD', shdFrac, '#48e4ff');
    drawBar(14, 68, 172, 'HULL', hullFrac, hullFrac < 0.35 ? '#ff4438' : '#4ce88e');
    drawBar(14, 88, 172, 'HEAT', heatFrac, ship.overheated ? '#ff2e1c' : '#ffaa38');

    drawBar(202, 54, 168, 'AB1', ab1.fillFrac, ab1.active ? '#ffffff' : ab1.accent);
    drawBar(202, 80, 168, 'AB2', ab2.fillFrac, ab2.active ? '#ffffff' : ab2.accent);

    this.hudTex.needsUpdate = true;
  }

  private updateDiegeticHudForPodracer(dt: number, pod: Podracer): void {
    // Podracer already has a live physical 3D dashboard screen inside podGroup;
    // float a sleek collimated race rank/lap holographic strip just above the windscreen coaming!
    this.diegeticHudGroup.visible = true;
    this.reticleMesh.visible = false;
    this.leadPipMesh.visible = false;
    this.hudPanelMesh.position.set(0, 0.13, 1.12);
    this.hudPanelMesh.rotation.set(0.08, Math.PI, 0);

    this.hudDrawAcc += dt;
    if (!this.hudCtx || !this.hudTex || (dt > 0 && this.hudDrawAcc < 0.08)) return;
    this.hudDrawAcc = 0;

    const ctx = this.hudCtx;
    const W = 384;
    const H = 128;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(6, 15, 26, 0.64)';
    ctx.fillRect(4, 24, W - 8, 76);
    ctx.strokeStyle = pod.onFire ? 'rgba(255, 68, 36, 0.85)' : 'rgba(92, 224, 255, 0.62)';
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 24, W - 8, 76);

    const pr = this.game.podrace?.active ? this.game.podrace.getStatus() : null;
    const rankStr = pr ? `POS ${pr.place}/${pr.totalRacers}` : 'PODRACER';
    const lapStr = pr ? `LAP ${pr.lap}/${pr.totalLaps}` : '';
    const kmh = `${Math.round(pod.speed * 3.6)} KM/H`;

    ctx.fillStyle = '#ffd866';
    ctx.font = 'bold 22px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(rankStr, 18, 68);

    ctx.fillStyle = '#d8f6ff';
    ctx.textAlign = 'center';
    ctx.fillText(lapStr, W * 0.5, 68);

    ctx.fillStyle = pod.boosting ? '#6cf8ff' : '#ecfaff';
    ctx.textAlign = 'right';
    ctx.fillText(kmh, W - 18, 68);

    this.hudTex.needsUpdate = true;
  }
}
