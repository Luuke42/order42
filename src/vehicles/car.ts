import * as THREE from 'three';
import type { Game } from '../game';
import { PAD } from '../core/input';
import { clamp, damp } from '../core/math';
import { Surface } from '../world/terrain';
import { TRACK_WIDTH } from '../world/layout';
import { createV5RCarMesh } from '../entities/v5rCarMesh';
import { applyPbrSurface } from '../world/pbrMaterials';

/**
 * GT3-style car: planar two-axle (bicycle) model with a Pacejka-like tyre curve,
 * longitudinal weight transfer, downforce, 6-speed sequential gearbox with rev limiter,
 * traction control / ABS and lap + sector timing. Clean-room simplified model; LibreCorsa's
 * AGPL-3.0 physics can later be ported for full fidelity.
 */
const M = 1300, IZ = 2150, A = 1.27, B = 1.33, L = A + B, HCG = 0.43, R = 0.34, G = 9.81;
const GEARS = [-3.0, 0, 3.1, 2.25, 1.75, 1.42, 1.19, 1.02]; // index 0 = R, 1 = N, 2.. = 1st..6th
const FINAL = 3.6, EFF = 0.88, IDLE = 1100, LIMIT = 8600;
const torqueAt = (rpm: number) => {
  const x = clamp(rpm, 1000, LIMIT);
  if (x < 6000) return 380 + (x - 1000) / 5000 * 180;
  return 560 - (x - 6000) / 2600 * 90;
};
const MU: Record<number, number> = { [Surface.Track]: 1.58, [Surface.Curb]: 1.38, [Surface.Road]: 1.48, [Surface.Paved]: 1.42, [Surface.Grass]: 0.78, [Surface.Sand]: 0.58, [Surface.Water]: 0.4 };
// Progressive GT3 slick curve: crisp turn-in stiffness without sudden post-peak grip collapse
const tyre = (alpha: number) => Math.sin(1.48 * Math.atan(10.5 * Math.abs(alpha))) * Math.sign(alpha);

const _g = { h: 0, normal: new THREE.Vector3(), structure: false };
const _n = new THREE.Vector3();

export class Car {
  group = new THREE.Group();
  private chassis = new THREE.Group();
  private wheels: THREE.Object3D[] = [];
  private wheelSpin = 0;
  private brakeMat: THREE.MeshStandardMaterial;
  private exhaustFlames: THREE.Object3D[] = [];
  private flameOuterMat: THREE.MeshBasicMaterial;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3(); // horizontal world velocity (y unused)
  vy = 0;
  yaw = 0;
  yawRate = 0;
  steer = 0;
  throttle = 0;
  brake = 0;
  rpm = IDLE;
  gear = 1; // N
  auto = true;
  tc = true;
  occupied = false;
  airborne = false;
  private ax = 0;
  private ay = 0;
  private shiftT = 0;
  private reverseHold = 0;
  private pitch = 0; private roll = 0;
  private backfireT = 0;
  private backfireCD = 0;
  private rumbleCD = 0;
  slip = 0;
  // timing
  lap = { active: false, start: 0, sector: 0, splits: [] as number[], last: 0, best: 0, valid: true, offT: 0, idx: -1, count: 0, delta: 0, bestSplits: [] as number[] };

  constructor(private game: Game, color: number, x: number, z: number, yaw: number, public name: string, originalLivery = false) {
    this.flameOuterMat = new THREE.MeshBasicMaterial({
      color: 0xff7b1a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flameCoreMat = new THREE.MeshBasicMaterial({
      color: 0xfff0a8,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flameOuterG = new THREE.ConeGeometry(0.085, 0.44, 8).translate(0, 0.22, 0).rotateX(-Math.PI / 2);
    const flameCoreG = new THREE.ConeGeometry(0.048, 0.26, 8).translate(0, 0.13, 0).rotateX(-Math.PI / 2);

    const v5r = createV5RCarMesh(originalLivery ? undefined : color, this.game.isMobileGraphics);
    if (v5r) {
      this.brakeMat = v5r.brakeMat;
      this.chassis.add(v5r.bodyGroup);
      for (const w of v5r.wheels) {
        this.chassis.add(w);
        this.wheels.push(w);
      }
      for (const ex of [-0.17, 0.17]) {
        const flamePivot = new THREE.Group();
        flamePivot.position.set(ex, 0.26, -2.35);
        flamePivot.add(new THREE.Mesh(flameOuterG, this.flameOuterMat), new THREE.Mesh(flameCoreG, flameCoreMat));
        flamePivot.visible = false;
        this.chassis.add(flamePivot);
        this.exhaustFlames.push(flamePivot);
      }
      this.group.add(this.chassis);
      game.scene.add(this.group);
      this.reset(x, z, yaw);
      return;
    }

    const isMobCar = this.game.isMobileGraphics;
    const paint = applyPbrSurface(
      isMobCar
        ? new THREE.MeshStandardMaterial({ color, roughness: 0.28, metalness: 0.46 })
        : new THREE.MeshPhysicalMaterial({ color, roughness: 0.18, metalness: 0.48, clearcoat: 1.0, clearcoatRoughness: 0.08, envMapIntensity: 1.55 }),
      'republicArmor',
      { repeatX: 2, repeatY: 2 },
    );
    const dark = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.58, metalness: 0.22 }), 'imperialDarkSteel', { repeatX: 2, repeatY: 2 });
    const glass = isMobCar
      ? new THREE.MeshStandardMaterial({ color: 0x15222e, roughness: 0.08, metalness: 0.85 })
      : new THREE.MeshPhysicalMaterial({ color: 0x15222e, roughness: 0.05, metalness: 0.75, clearcoat: 1.0, clearcoatRoughness: 0.04, envMapIntensity: 1.85 });
    const stripeM = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.35 }), 'republicArmor', { repeatX: 2, repeatY: 2 });
    const rimM = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0xb8bfc7, metalness: 0.9, roughness: 0.26 }), 'imperialSteel', { repeatX: 1, repeatY: 1 });
    const headlightM = new THREE.MeshStandardMaterial({
      color: 0xfff5dc,
      emissive: 0xffd98e,
      emissiveIntensity: 1.55,
      roughness: 0.15,
    });
    this.brakeMat = new THREE.MeshStandardMaterial({
      color: 0x7a0c0c,
      emissive: 0x990808,
      emissiveIntensity: 0.45,
      roughness: 0.2,
    });

    // Core lower tub & sculpted mid-body waist
    const tub = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.38, 4.42), paint);
    tub.position.set(0, 0.41, 0.06);
    const waist = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.34, 1.90), paint);
    waist.position.set(0, 0.43, 0.03);

    // Sloped hood, extractor vent & low aerodynamic nose
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.12, 1.50), paint);
    hood.position.set(0, 0.55, 1.62); hood.rotation.x = 0.155;
    const hoodVent = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.03, 0.46), dark);
    hoodVent.position.set(0, 0.59, 1.68); hoodVent.rotation.x = 0.155;
    const nose = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.23, 0.68), paint);
    nose.position.set(0, 0.33, 2.34);
    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.15, 0.10), dark);
    grille.position.set(0, 0.29, 2.65);
    const splitter = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.045, 0.56), dark);
    splitter.position.set(0, 0.18, 2.58);

    // Teardrop fastback cabin & louvered rear engine deck
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.36, 1.52), glass);
    cabin.position.set(0, 0.80, -0.08);
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.08, 0.82), glass);
    windshield.position.set(0, 0.78, 0.82); windshield.rotation.x = 0.42;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.055, 1.02), paint);
    roof.position.set(0, 0.99, -0.10);
    const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.12, 1.28), paint);
    rearDeck.position.set(0, 0.78, -1.26); rearDeck.rotation.x = -0.22;
    const rearLouvers = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.03, 0.88), dark);
    rearLouvers.position.set(0, 0.82, -1.24); rearLouvers.rotation.x = -0.22;
    const rearTail = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.32, 0.36), paint);
    rearTail.position.set(0, 0.52, -2.08);

    // Racing livery center stripes following body contours
    const hoodStripe = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.02, 1.46), stripeM);
    hoodStripe.position.set(0, 0.605, 1.62); hoodStripe.rotation.x = 0.155;
    const noseStripe = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.02, 0.64), stripeM);
    noseStripe.position.set(0, 0.448, 2.34);
    const roofStripe = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.02, 1.00), stripeM);
    roofStripe.position.set(0, 1.012, -0.10);

    // Sculpted rear diffuser + vertical strakes
    const diffuserTray = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.055, 0.50), dark);
    diffuserTray.position.set(0, 0.23, -2.12); diffuserTray.rotation.x = 0.20;
    this.chassis.add(
      tub, waist, hood, hoodVent, nose, grille, splitter,
      cabin, windshield, roof, rearDeck, rearLouvers, rearTail,
      hoodStripe, noseStripe, roofStripe, diffuserTray,
    );
    for (const sx of [-0.72, -0.44, 0, 0.44, 0.72]) {
      const strake = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.18, 0.44), dark);
      strake.position.set(sx, 0.23, -2.16);
      this.chassis.add(strake);
    }

    // Swan-neck rear GT3 wing + sculpted endplates
    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.055, 0.38), dark);
    wing.position.set(0, 1.24, -2.08); wing.rotation.x = 0.11;
    this.chassis.add(wing);
    for (const side of [1, -1]) {
      const upright = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.46, 0.24), dark);
      upright.position.set(side * 0.48, 1.01, -2.02);
      const endplate = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.28, 0.50), paint);
      endplate.position.set(side * 0.99, 1.22, -2.08);
      const endplateTrim = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.07, 0.48), dark);
      endplateTrim.position.set(side * 0.99, 1.10, -2.08);

      // Side skirts + side intake scoops + front dive-plane canards
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.055, 1.94), dark);
      skirt.position.set(side * 0.95, 0.195, 0.03);
      const skirtFin = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.16, 0.22), dark);
      skirtFin.position.set(side * 1.02, 0.25, -0.82);
      const sideScoop = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.21, 0.44), dark);
      sideScoop.position.set(side * 0.92, 0.47, -0.62);
      const canard = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.26), dark);
      canard.position.set(side * 0.97, 0.30, 2.50); canard.rotation.x = 0.22;

      // Warm emissive LED headlights
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.085, 0.24), headlightM);
      hl.position.set(side * 0.72, 0.46, 2.48);
      hl.rotation.set(0.18, side * -0.14, 0);

      // Outer brake lamp blades
      const bl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.10, 0.07), this.brakeMat);
      bl.position.set(side * 0.69, 0.63, -2.25);

      this.chassis.add(upright, endplate, endplateTrim, skirt, skirtFin, sideScoop, canard, hl, bl);
    }

    // Full-width GT3 LED tail / brake light bar
    const lightBar = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.06, 0.06), this.brakeMat);
    lightBar.position.set(0, 0.63, -2.25);
    this.chassis.add(lightBar);

    // Widebody wheel arches / flared fenders
    const archShape = new THREE.Shape();
    archShape.absarc(0, 0, 0.44, 0, Math.PI, false);
    archShape.absarc(0, 0, 0.37, Math.PI, 0, true);
    archShape.closePath();
    const archGeo = new THREE.ExtrudeGeometry(archShape, {
      depth: 0.32,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.02,
      bevelSegments: 2,
      curveSegments: 14,
    });
    archGeo.translate(0, 0, -0.16);
    archGeo.rotateY(Math.PI / 2);

    const wheelCoords: [number, number, boolean][] = [
      [0.88, 1.42, true],
      [-0.88, 1.42, true],
      [0.88, -1.36, false],
      [-0.88, -1.36, false],
    ];
    for (const [wx, wz, isFront] of wheelCoords) {
      const side = Math.sign(wx);
      const arch = new THREE.Mesh(archGeo, paint);
      arch.position.set(side * 0.87, R, wz);
      const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.88), paint);
      shoulder.position.set(side * 0.80, 0.59, wz);
      this.chassis.add(arch, shoulder);
      if (isFront) {
        const louver = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.025, 0.26), dark);
        louver.position.set(side * 0.86, 0.79, wz - 0.05);
        this.chassis.add(louver);
      }
    }

    // Twin rear exhaust pipes + additive backfire flame cones
    const pipeOuterG = new THREE.CylinderGeometry(0.062, 0.062, 0.26, 12).rotateX(Math.PI / 2);
    const pipeInnerG = new THREE.CylinderGeometry(0.046, 0.046, 0.27, 10).rotateX(Math.PI / 2);
    for (const ex of [-0.19, 0.19]) {
      const pipe = new THREE.Mesh(pipeOuterG, rimM);
      pipe.position.set(ex, 0.31, -2.24);
      const bore = new THREE.Mesh(pipeInnerG, dark);
      bore.position.set(ex, 0.31, -2.245);
      const flamePivot = new THREE.Group();
      flamePivot.position.set(ex, 0.31, -2.37);
      const fOuter = new THREE.Mesh(flameOuterG, this.flameOuterMat);
      const fCore = new THREE.Mesh(flameCoreG, flameCoreMat);
      flamePivot.add(fOuter, fCore);
      flamePivot.visible = false;
      this.chassis.add(pipe, bore, flamePivot);
      this.exhaustFlames.push(flamePivot);
    }

    // Wheels, multi-spoke rims & brake discs
    const tyreG = new THREE.CylinderGeometry(R, R, 0.3, 18).rotateZ(Math.PI / 2);
    const tyreM = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.88 }), 'darkBasalt', { repeatX: 2, repeatY: 2 });
    const discM = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x6e747c, metalness: 0.75, roughness: 0.4 }), 'imperialSteel', { repeatX: 1, repeatY: 1 });
    const rimG = new THREE.CylinderGeometry(R * 0.62, R * 0.62, 0.31, 8).rotateZ(Math.PI / 2);
    const discG = new THREE.CylinderGeometry(R * 0.46, R * 0.46, 0.18, 12).rotateZ(Math.PI / 2);
    for (const [wx, wz] of wheelCoords) {
      const pivot = new THREE.Group(); pivot.position.set(wx, R, wz);
      const w = new THREE.Mesh(tyreG, tyreM);
      const rim = new THREE.Mesh(rimG, rimM);
      const disc = new THREE.Mesh(discG, discM);
      w.add(rim, disc);
      pivot.add(w);
      this.chassis.add(pivot);
      this.wheels.push(pivot);
    }
    this.group.add(this.chassis);
    this.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && !this.exhaustFlames.some((f) => f.children.includes(o))) {
        o.castShadow = true;
      }
    });
    game.scene.add(this.group);
    this.reset(x, z, yaw);
  }

  reset(x: number, z: number, yaw: number) {
    const g = this.game.phys.ground(x, z, 500, _g);
    this.pos.set(x, g.h, z);
    this.vel.set(0, 0, 0); this.vy = 0; this.yaw = yaw; this.yawRate = 0; this.steer = 0;
    this.throttle = 0; this.brake = 0; this.backfireT = 0;
    this.gear = this.occupied ? 2 : 1;
    this.syncVisual(0);
  }

  get forward() { return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
  get speed() { return Math.hypot(this.vel.x, this.vel.z); }
  get gearLabel() { return this.gear === 0 ? 'R' : this.gear === 1 ? 'N' : String(this.gear - 1); }

  // ---------------------------------------------------------------- per-frame input
  pre() {
    const inp = this.game.input;
    if (inp.pressed('KeyE') || inp.padPressed(PAD.RB)) this.shift(1);
    if (inp.pressed('KeyQ') || inp.padPressed(PAD.LB)) this.shift(-1);
    if (inp.pressed('KeyT') || inp.padPressed(PAD.UP)) {
      this.auto = !this.auto;
      this.game.hud.toast(this.auto ? 'Automatic gearbox' : 'Manual gearbox (E/Q | RB/LB)');
    }
    if (inp.pressed('KeyC') || inp.padPressed(PAD.DOWN)) {
      this.tc = !this.tc;
      this.game.hud.toast(this.tc ? 'Traction control ON' : 'Traction control OFF');
    }
    if (inp.pressed('KeyR') || inp.padPressed(PAD.X)) this.resetToTrack();
  }

  private triggerBackfire() {
    if (this.backfireCD > 0) return;
    this.backfireT = 0.14;
    this.backfireCD = 0.12;
    if (this.occupied) {
      this.game.audio.backfire();
      this.game.input.rumble(55, 0.22, 0.14);
    }
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    this.game.fx.burst(
      new THREE.Vector3(this.pos.x - fx * 2.4, this.pos.y + 0.32, this.pos.z - fz * 2.4),
      0xff9830,
      6,
      3.5,
      { life: 0.12, gravity: 0, drag: 4 },
    );
  }

  private shift(d: number) {
    const ng = clamp(this.gear + d, this.speed < 3 ? 0 : 1, GEARS.length - 1);
    if (ng !== this.gear) {
      const downshift = ng < this.gear && ng >= 2;
      const wheelRpm = this.speed / R * 60 / (Math.PI * 2);
      const nextRpm = wheelRpm * Math.abs(GEARS[ng] * FINAL);
      this.gear = ng;
      this.shiftT = 0.075;
      if (downshift && (this.rpm > 4500 || nextRpm > 5000)) this.triggerBackfire();
    }
  }

  private resetToTrack() {
    const t = this.game.terrain.track;
    let best = 1e9, bi = -1;
    t.forEach((s, i) => { const d = Math.hypot(s.x - this.pos.x, s.z - this.pos.z); if (d < best) { best = d; bi = i; } });
    if (best < 60) { const s = t[bi]; this.reset(s.x, s.z, Math.atan2(s.hx, s.hz)); }
    else this.reset(this.pos.x, this.pos.z, this.yaw);
    this.lap.valid = false;
  }

  // ---------------------------------------------------------------- fixed-step physics (called at 120 Hz, 2 substeps)
  fixed(h: number) {
    const sub = 2, dt = h / sub;
    const inp = this.game.input;
    this.backfireCD = Math.max(0, this.backfireCD - h);
    this.rumbleCD = Math.max(0, this.rumbleCD - h);

    // Separate steering (LS / A-D) from pedals (RT/LT / W-S) so thumbstick Y never triggers brake/throttle
    const kbSteer = (inp.down('KeyD') || inp.down('ArrowRight') ? 1 : 0) - (inp.down('KeyA') || inp.down('ArrowLeft') ? 1 : 0);
    const hasAnalogSteer = inp.pad.connected || inp.virtualStick.active;
    const steerIn = this.occupied
      ? (hasAnalogSteer && Math.abs(inp.pad.lx) > 0.003 ? inp.pad.lx : kbSteer)
      : 0;
    const kbTh = inp.down('KeyW') || inp.down('ArrowUp') ? 1 : 0;
    const kbBr = inp.down('KeyS') || inp.down('ArrowDown') ? 1 : 0;
    const nitroBoost = this.occupied && (inp.down('ShiftLeft') || inp.down('ShiftRight'));
    let thIn = this.occupied ? Math.max(kbTh, nitroBoost ? 1 : 0, inp.pad.connected ? inp.pad.rt : 0) : 0;
    let brIn = this.occupied ? Math.max(kbBr, inp.pad.connected ? inp.pad.lt : 0) : 1;
    const hand = this.occupied && (inp.down('Space') || inp.padDown(PAD.A) || inp.padDown(PAD.B));

    // reverse logic: hold brake at standstill to engage R; in R the pedals swap
    const vLong0 = this.vel.x * Math.sin(this.yaw) + this.vel.z * Math.cos(this.yaw);
    if (this.occupied) {
      if (this.gear >= 1 && brIn > 0.5 && Math.abs(vLong0) < 0.6) { this.reverseHold += h; if (this.reverseHold > 0.35) { this.gear = 0; this.reverseHold = 0; } }
      else this.reverseHold = 0;
      if (this.gear === 0 && thIn > 0.5 && vLong0 > -0.6) this.gear = 2;
      if (this.gear === 1) this.gear = 2;
    }
    if (this.gear === 0) { const t = thIn; thIn = brIn; brIn = t; }
    this.throttle = damp(this.throttle, thIn, 12, h);
    this.brake = damp(this.brake, brIn, 16, h);
    if (nitroBoost && this.gear >= 2) this.backfireT = Math.max(this.backfireT, 0.06);
    for (let i = 0; i < sub; i++) this.step(dt, steerIn, hand, nitroBoost && this.gear >= 2);
  }

  private step(dt: number, steerIn: number, hand: boolean, nitroBoost = false) {
    const phys = this.game.phys;
    const inp = this.game.input;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const fx = sy, fz = cy;      // forward
    const lx = cy, lz = -sy;     // left
    let vLong = this.vel.x * fx + this.vel.z * fz;
    let vLat = this.vel.x * lx + this.vel.z * lz;
    const v = Math.hypot(vLong, vLat);

    // Responsive speed-sensitive steering + subtle self-aligning counter-steer assist
    const maxSteer = 0.56 / (1 + v / 16.5);
    const slipAngle = vLong > 4 ? Math.atan2(vLat, vLong) : 0;
    const counterAssist = vLong > 5 ? clamp(slipAngle * 0.34, -0.22, 0.22) : 0;
    const targetSteer = clamp(-steerIn * maxSteer + counterAssist, -0.58, 0.58);
    const steerRate = Math.abs(targetSteer) < Math.abs(this.steer) || targetSteer * this.steer < 0 ? 18 : 13.5;
    this.steer = damp(this.steer, targetSteer, steerRate, dt);

    const surf = this.game.terrain.surfaceAt(this.pos.x, this.pos.z);
    const mu = MU[surf] ?? 1.0;
    const offroad = surf === Surface.Grass || surf === Surface.Sand;

    // loads (GT3 rear-biased aero downforce for high-speed stability)
    const df = 1.85 * v * v;
    const dW = clamp(M * this.ax * HCG / L, -3600, 3600);
    let fzF = M * G * B / L - dW + df * 0.42;
    let fzR = M * G * A / L + dW + df * 0.58;
    fzF = Math.max(250, fzF); fzR = Math.max(250, fzR);

    let fLong = 0, fLat = 0, torque = 0;
    // engine
    const ratio = GEARS[this.gear] * FINAL;
    const wheelRpm = Math.abs(vLong) / R * 60 / (Math.PI * 2);
    let engRpm = Math.max(IDLE, wheelRpm * Math.abs(ratio));
    if (this.gear !== 1 && engRpm < 3000 && this.throttle > 0.05) engRpm = Math.max(engRpm, 1800 + this.throttle * 3000); // clutch slip at launch
    if (this.gear === 1) engRpm = IDLE + this.throttle * 6000;
    this.rpm = damp(this.rpm, engRpm, 18, dt);
    this.shiftT -= dt;
    let drive = 0;
    if (this.gear !== 1 && this.shiftT <= 0 && this.rpm < LIMIT) {
      drive = torqueAt(this.rpm) * this.throttle * ratio * EFF / R * (nitroBoost ? 1.24 : 1);
    }
    if (this.auto && this.gear >= 2) {
      if (this.rpm > 8200 && this.gear < GEARS.length - 1) {
        this.gear++; this.shiftT = 0.075;
      } else if (this.rpm < 4300 && this.gear > 2) {
        const nextRpm = wheelRpm * Math.abs(GEARS[this.gear - 1] * FINAL);
        this.gear--; this.shiftT = 0.05;
        if (nextRpm > 5100 && this.brake > 0.25) this.triggerBackfire();
      }
    }

    // tyres (wider rear GT3 slicks give slight rear grip margin to prevent snap oversteer at 120+ km/h)
    const absV = Math.max(Math.abs(vLong), 1.5);
    const sgn = vLong >= 0 ? 1 : -1;
    const alphaF = Math.atan2(vLat + this.yawRate * A, absV) - this.steer * sgn;
    const alphaR = Math.atan2(vLat - this.yawRate * B, absV);
    let fyF = -mu * fzF * tyre(alphaF);
    let fyR = -mu * 1.05 * fzR * tyre(alphaR) * (hand ? 0.42 : 1);

    // longitudinal: brakes on both axles, handbrake locks rear slightly for smooth drift initiation
    let brakeF = this.brake * 1.25 * M * G;
    if (hand) brakeF += 0.28 * M * G;
    const maxBrake = mu * (fzF + fzR) * 0.98; // ABS
    brakeF = Math.min(brakeF, maxBrake);
    const brakeForce = Math.abs(vLong) > 0.2 ? -Math.sign(vLong) * brakeF : -vLong * M * 2;
    const rearCap = Math.sqrt(Math.max(0, (mu * 1.05 * fzR) ** 2 - fyR * fyR));
    this.slip = 0;
    if (Math.abs(drive) > rearCap) {
      if (this.tc) drive = Math.sign(drive) * rearCap;
      else {
        this.slip = Math.min(1, (Math.abs(drive) - rearCap) / Math.max(400, rearCap));
        drive = Math.sign(drive) * rearCap * 0.88;
        fyR *= 1 - 0.42 * this.slip;
      }
    }
    if (this.airborne) { fyF = 0; fyR = 0; drive = 0; }
    fLong += drive + (this.airborne ? 0 : brakeForce) - fyF * Math.sin(this.steer);
    fLat += fyF * Math.cos(this.steer) + fyR;
    // Aerodynamic & tyre self-aligning yaw damping keeps high-speed slides controllable
    const yawDamp = this.airborne ? 0 : (280 + v * 20) * this.yawRate;
    torque += A * fyF * Math.cos(this.steer) - B * fyR - yawDamp;

    // resistances
    const drag = 0.55 * v;
    fLong -= drag * vLong + (offroad ? 160 : 14) * vLong;
    fLat -= drag * vLat;
    // slope
    if (!this.airborne) {
      const hf = phys.ground(this.pos.x + fx * 1.4, this.pos.z + fz * 1.4, this.pos.y + 1.5, _g).h;
      const hr = phys.ground(this.pos.x - fx * 1.4, this.pos.z - fz * 1.4, this.pos.y + 1.5, _g).h;
      fLong -= M * G * clamp((hf - hr) / 2.8, -0.6, 0.6);
    }
    this.ax = damp(this.ax, fLong / M, 8, dt);
    this.ay = damp(this.ay, fLat / M, 9, dt);
    this.vel.x += ((fx * fLong + lx * fLat) / M) * dt;
    this.vel.z += ((fz * fLong + lz * fLat) / M) * dt;
    this.yawRate += (torque / IZ) * dt;
    // low speed: blend to kinematic steering to avoid jitter
    vLong = this.vel.x * fx + this.vel.z * fz;
    if (Math.abs(vLong) < 4 && !this.airborne) {
      const kin = vLong * Math.tan(this.steer) / L;
      this.yawRate = damp(this.yawRate, kin, 10 * (1 - Math.abs(vLong) / 4) + 2, dt);
    }
    if (this.airborne) this.yawRate *= Math.exp(-0.5 * dt);
    if (v < 0.25 && this.throttle < 0.05) { this.vel.set(0, 0, 0); this.yawRate = 0; }
    this.yaw += this.yawRate * dt;
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;

    // vertical
    const prevY = this.pos.y;
    const wasAirborne = this.airborne;
    const prevVy = this.vy;
    const g = phys.ground(this.pos.x, this.pos.z, this.pos.y + 1.2, _g);
    this.vy -= G * dt;
    this.pos.y += this.vy * dt;
    if (!this.airborne && this.pos.y - g.h < 0.3 + v * dt * 0.5) {
      this.vy = clamp((g.h - prevY) / dt, -30, 30);
      this.pos.y = g.h;
    } else if (this.pos.y <= g.h) {
      this.pos.y = g.h; this.vy = 0; this.airborne = false;
      if (wasAirborne && this.occupied && prevVy < -3) {
        const jolt = clamp(-prevVy / 14, 0.18, 0.65);
        inp.rumble(90, jolt * 0.6, jolt);
        this.rumbleCD = 0.09;
      }
    } else this.airborne = true;
    if (!this.airborne && this.pos.y < g.h + 0.01) this.airborne = false;

    // walls
    if (phys.pushOut(this.pos, 1.7, 1.3, 0.45, _n)) {
      const vn = this.vel.x * _n.x + this.vel.z * _n.z;
      if (vn < 0) {
        this.vel.x -= 1.35 * vn * _n.x; this.vel.z -= 1.35 * vn * _n.z;
        this.yawRate *= 0.5;
        if (this.occupied && vn < -2.2) {
          const hitMag = clamp(-vn / 18, 0.2, 0.95);
          inp.rumble(140, hitMag * 0.7, hitMag);
          this.rumbleCD = 0.13;
        }
        if (vn < -8) { this.game.fx.burst(this.pos.clone().setY(this.pos.y + 0.6), 0xffd080, 25, 6); this.game.audio.hit(); }
      }
    }

    // Subtle surface & tyre-slip gamepad haptics (curbs, hard off-road bumps, wheelspin)
    if (this.occupied && !this.airborne && this.rumbleCD <= 0) {
      let weak = 0, strong = 0;
      if (surf === Surface.Curb && v > 2.5) {
        const f = clamp(v / 36, 0.16, 0.52);
        weak = Math.max(weak, f);
        strong = Math.max(strong, f * 0.45);
      }
      if (offroad && v > 5 && (Math.abs(this.vy) > 0.55 || v > 12)) {
        const bump = clamp(Math.abs(this.vy) * 0.10 + (v - 5) * 0.011, 0.12, 0.48);
        strong = Math.max(strong, bump);
        weak = Math.max(weak, bump * 0.5);
      }
      const slide = Math.max(this.slip, clamp((Math.abs(vLat) - 4.5) / 10, 0, 1));
      if (slide > 0.15 && v > 2) {
        weak = Math.max(weak, clamp(slide * 0.34, 0.08, 0.36));
        strong = Math.max(strong, clamp(slide * 0.16, 0.04, 0.18));
      }
      if (weak > 0.05 || strong > 0.05) {
        inp.rumble(65, weak, strong);
        this.rumbleCD = 0.055;
      }
    }

    if (this.game.terrain.heightAt(this.pos.x, this.pos.z) < -1.2) { this.vel.multiplyScalar(Math.exp(-3 * dt)); }
    this.pos.x = clamp(this.pos.x, -1350, 1350); this.pos.z = clamp(this.pos.z, -1350, 1350);
    this.timing(dt);
  }

  // ---------------------------------------------------------------- lap timing
  private timing(dt: number) {
    if (!this.occupied) return;
    const T = this.game.terrain, track = T.track, n = track.length;
    const lap = this.lap;
    // windowed nearest-sample search
    let best = 1e9, bi = lap.idx;
    const scan = (i: number) => { const s = track[(i + n) % n]; const d = (s.x - this.pos.x) ** 2 + (s.z - this.pos.z) ** 2; if (d < best) { best = d; bi = (i + n) % n; } };
    if (lap.idx < 0) for (let i = 0; i < n; i++) scan(i);
    else for (let k = -25; k <= 25; k++) scan(lap.idx + k);
    if (Math.sqrt(best) > 60) { lap.idx = -1; lap.active = false; return; }
    const start = this.game.world.trackStart;
    const rel = (i: number) => (i - start + n) % n;
    const prev = lap.idx;
    lap.idx = bi;
    if (prev < 0) return;
    const r0 = rel(prev), r1 = rel(bi);
    const now = this.game.time;
    // track limits
    const surf = T.surfaceAt(this.pos.x, this.pos.z);
    if (surf !== Surface.Track && surf !== Surface.Curb && Math.sqrt(best) > TRACK_WIDTH / 2 + 1) {
      lap.offT += dt;
      if (lap.offT > 0.5 && lap.valid && lap.active) { lap.valid = false; this.game.hud.toast('Track limits - lap invalidated', '#ff6060'); this.game.research.log('track_limits', { lap: lap.count }); }
    } else lap.offT = 0;
    // crossing start/finish forwards
    if (r0 > n - 40 && r1 < 40) {
      if (lap.active && lap.sector >= 2) {
        const t = now - lap.start;
        lap.last = t; lap.count++;
        const isBest = lap.valid && (lap.best === 0 || t < lap.best);
        if (isBest) { lap.best = t; lap.bestSplits = [...lap.splits, t]; }
        this.game.hud.toast(`Lap ${lap.count}: ${fmt(t)}${lap.valid ? '' : ' (invalid)'}${isBest ? ' - best' : ''}`, isBest ? '#b06cff' : '#ffffff');
        this.game.research.log('lap_complete', { time: t, valid: lap.valid, lap: lap.count });
      }
      lap.active = true; lap.start = now; lap.sector = 0; lap.splits = []; lap.valid = true;
    } else if (lap.active) {
      for (const [s, si] of [[Math.floor(n / 3), 0], [Math.floor((2 * n) / 3), 1]] as [number, number][]) {
        if (lap.sector === si && r0 < s && r1 >= s && r1 - r0 < 40) {
          const t = now - lap.start;
          lap.splits.push(t); lap.sector++;
          const ref = lap.bestSplits[si];
          lap.delta = ref ? t - ref : 0;
        }
      }
    }
  }

  // ---------------------------------------------------------------- visuals
  syncVisual(dt: number) {
    const phys = this.game.phys;
    this.group.position.copy(this.pos);
    this.group.rotation.set(0, this.yaw, 0);
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const lx = Math.cos(this.yaw), lz = -Math.sin(this.yaw);
    if (!this.airborne) {
      const y0 = this.pos.y + 1.5;
      const hF = phys.ground(this.pos.x + fx * 1.4, this.pos.z + fz * 1.4, y0, _g).h;
      const hB = phys.ground(this.pos.x - fx * 1.4, this.pos.z - fz * 1.4, y0, _g).h;
      const hL = phys.ground(this.pos.x + lx * 0.85, this.pos.z + lz * 0.85, y0, _g).h;
      const hR = phys.ground(this.pos.x - lx * 0.85, this.pos.z - lz * 0.85, y0, _g).h;
      // Realistic weight transfer: +ax (acceleration) squats rear & lifts nose (-pitch); -ax (braking) dives nose (+pitch).
      // Lateral acceleration +ay (cornering left, centripetal force +X left) transfers weight outward to the right (-X compresses -> +roll)!
      const tp = -Math.atan2(hF - hB, 2.8) - clamp(this.ax * 0.0055, -0.048, 0.048);
      const tr = Math.atan2(hL - hR, 1.7) + clamp(this.ay * 0.0046, -0.068, 0.068);
      this.pitch = dt > 0 ? damp(this.pitch, tp, 11, dt) : tp;
      this.roll = dt > 0 ? damp(this.roll, tr, 11, dt) : tr;
    }
    this.chassis.rotation.set(this.pitch, 0, this.roll);

    // Brake lights brighten sharply when braking
    const braking = this.brake > 0.1;
    this.brakeMat.color.setHex(braking ? 0xff2e1e : 0x7a0c0c);
    this.brakeMat.emissive.setHex(braking ? 0xff2210 : 0x990808);
    this.brakeMat.emissiveIntensity = braking ? 3.4 : 0.45;

    // Exhaust twin-pipe backfire flame flash
    if (this.backfireT > 0) {
      this.backfireT = Math.max(0, this.backfireT - dt);
      const life = this.backfireT / 0.14;
      this.flameOuterMat.opacity = 0.88 * life;
      for (let i = 0; i < this.exhaustFlames.length; i++) {
        const f = this.exhaustFlames[i];
        f.visible = this.backfireT > 0;
        const flicker = 0.75 + Math.random() * 0.55;
        f.scale.set(0.85 + Math.random() * 0.3, 0.85 + Math.random() * 0.3, life * flicker);
      }
    } else {
      for (const f of this.exhaustFlames) f.visible = false;
    }

    const vLong = this.vel.x * fx + this.vel.z * fz;
    this.wheelSpin += (vLong / R) * dt;
    this.wheels.forEach((w, i) => {
      w.rotation.set(0, i < 2 ? this.steer : 0, 0);
      w.children[0].rotation.x = this.wheelSpin;
    });
    // tyre smoke when sliding
    const vLat = this.vel.x * lx + this.vel.z * lz;
    if (!this.airborne && (Math.abs(vLat) > 4 || this.slip > 0.3) && Math.random() < 0.5) {
      this.game.fx.burst(new THREE.Vector3(this.pos.x - fx * 1.4, this.pos.y + 0.3, this.pos.z - fz * 1.4), 0x999999, 2, 1.5, { life: 1.2, gravity: -0.5, drag: 1 });
    }
  }
}

export const fmt = (t: number) => {
  if (!t) return '--:--.---';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
};
