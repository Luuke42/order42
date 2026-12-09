import * as THREE from 'three';
import type { Game } from '../game';
import { PAD } from '../core/input';
import { clamp, damp } from '../core/math';
import { WATER_LEVEL } from '../world/terrain';
import type { Fighter } from '../ai/enemies';
import { buildAWingMesh, buildTieInterceptorMesh } from '../entities/shipMeshes';

export type ShipVariant = 'starfighter' | 'awing' | 'tie_interceptor';

interface ShipSpec {
  name: string;
  cruiseMin: number;
  cruiseSpan: number;
  boostSpeed: number;
  agility: number;
  maxShields: number;
  shieldRegen: number;
  maxHull: number;
  fireCD: number;
  heatPerShot: number;
  laserColor: number;
  laserDmg: number;
  missileCD: number;
  camDist: number;
  camHeight: number;
}

export const SHIP_SPECS: Record<ShipVariant, ShipSpec> = {
  starfighter: {
    name: 'Vanguard Starfighter',
    cruiseMin: 35, cruiseSpan: 105, boostSpeed: 210, agility: 1.0,
    maxShields: 100, shieldRegen: 12, maxHull: 100,
    fireCD: 0.11, heatPerShot: 0.055, laserColor: 0x50ff70, laserDmg: 10, missileCD: 3.5,
    camDist: 14, camHeight: 3.6,
  },
  awing: {
    name: 'A-Wing Interceptor',
    cruiseMin: 44, cruiseSpan: 126, boostSpeed: 258, agility: 1.38,
    maxShields: 80, shieldRegen: 15, maxHull: 80,
    fireCD: 0.085, heatPerShot: 0.045, laserColor: 0xff4c4c, laserDmg: 9, missileCD: 2.5,
    camDist: 11.5, camHeight: 3.0,
  },
  tie_interceptor: {
    name: 'TIE Interceptor',
    cruiseMin: 42, cruiseSpan: 122, boostSpeed: 248, agility: 1.34,
    maxShields: 55, shieldRegen: 20, maxHull: 105,
    fireCD: 0.072, heatPerShot: 0.036, laserColor: 0x3eff5c, laserDmg: 8.5, missileCD: 3.0,
    camDist: 12.2, camHeight: 3.2,
  },
};

/**
 * Arcade starfighter in the spirit of Rogue Squadron / Battlefront II (2017) starfighter assault:
 * mouse or gamepad left-stick steers the nose, auto-banking, throttle + boost, alternating wing
 * lasers with overheat, lock-on missiles, vertical take-off and landing. Clean-room implementation.
 */
type State = 'landed' | 'takeoff' | 'flying' | 'landing' | 'destroyed';
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _cA = new THREE.Color(), _cB = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const _g = { h: 0, normal: new THREE.Vector3(), structure: false };

export class Ship {
  readonly variant: ShipVariant;
  readonly spec: ShipSpec;
  get name() { return this.spec.name; }
  group = new THREE.Group();
  private model = new THREE.Group();
  private engines: THREE.Mesh[] = [];
  private plumes: THREE.Group[] = [];
  private plumeOuterMat: THREE.MeshBasicMaterial;
  private plumeCoreMat: THREE.MeshBasicMaterial;
  private muzzleFlashes: THREE.Group[] = [];
  private muzzleOffsets: THREE.Vector3[] = [];
  private contrailOffsets: THREE.Vector3[] = [];
  private muzzleFlashT: number[] = [];
  private gearHeight = 1.5;
  private baseGlowHex = 0x74c4ff;
  private boostGlowHex = 0xffffff;
  private plumeOuterHex = 0x3ba4ff;
  private plumeCoreHex = 0xace6ff;
  private boostVis = 0;
  private contrailAcc = 0;
  private engineSoundOn = false;
  pos = new THREE.Vector3();
  q = new THREE.Quaternion();
  speed = 0;
  throttle = 0.4;
  boost = 100;
  heat = 0;
  overheated = false;
  shields = 100;
  hull = 100;
  state: State = 'landed';
  private stateT = 0;
  stick = new THREE.Vector2();
  private roll = 0;
  private fireCD = 0;
  private wing = 0;
  missileCD = 0;
  lock: { target: Fighter | null; t: number } = { target: null, t: 0 };
  occupied = false;
  boosting = false;
  private lastHit = -99;
  private home = { x: 0, z: 0, yaw: 0 };

  constructor(private game: Game, x: number, z: number, yaw: number, variant: ShipVariant = 'starfighter') {
    this.variant = variant;
    this.spec = SHIP_SPECS[variant];
    this.home = { x, z, yaw };

    if (variant === 'awing' || variant === 'tie_interceptor') {
      const built = variant === 'awing' ? buildAWingMesh() : buildTieInterceptorMesh({ eliteStripe: false });
      this.model = built.model;
      this.engines = built.engines;
      this.plumes = built.plumes;
      this.plumeOuterMat = built.plumeOuterMat;
      this.plumeCoreMat = built.plumeCoreMat;
      this.muzzleFlashes = built.muzzleFlashes;
      this.muzzleOffsets = built.muzzleOffsets;
      this.contrailOffsets = built.contrailOffsets;
      this.muzzleFlashT = new Array(this.muzzleFlashes.length).fill(0);
      this.gearHeight = built.gearHeight;
      this.baseGlowHex = built.baseGlowHex;
      this.boostGlowHex = built.boostGlowHex;
      this.plumeOuterHex = built.plumeOuterHex;
      this.plumeCoreHex = built.plumeCoreHex;
      this.group.add(this.model);
      game.scene.add(this.group);
      this.resetHome();
      return;
    }

    this.muzzleFlashT = [0, 0];
    this.muzzleOffsets = [new THREE.Vector3(-3.9, 0.25, 1.68), new THREE.Vector3(3.9, 0.25, 1.68)];
    this.contrailOffsets = [new THREE.Vector3(-4.02, 0.20, -1.95), new THREE.Vector3(4.02, 0.20, -1.95)];
    const hullM = new THREE.MeshStandardMaterial({ color: 0xdbe0e6, roughness: 0.42, metalness: 0.52 });
    const panelM = new THREE.MeshStandardMaterial({ color: 0x9aa4b0, roughness: 0.48, metalness: 0.55 });
    const accent = new THREE.MeshStandardMaterial({ color: 0xd85a2b, roughness: 0.48, metalness: 0.2 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x262b33, roughness: 0.58, metalness: 0.35 });
    const glass = new THREE.MeshStandardMaterial({
      color: 0x183a56,
      roughness: 0.06,
      metalness: 0.25,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    const helmetM = new THREE.MeshStandardMaterial({ color: 0xf0f4f8, roughness: 0.24, metalness: 0.15 });
    const visorM = new THREE.MeshStandardMaterial({ color: 0x091018, roughness: 0.06, metalness: 0.92 });
    const hudM = new THREE.MeshStandardMaterial({
      color: 0x142634,
      emissive: 0x38d4ff,
      emissiveIntensity: 0.95,
      roughness: 0.2,
    });

    this.plumeOuterMat = new THREE.MeshBasicMaterial({
      color: 0x3da8ff,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.plumeCoreMat = new THREE.MeshBasicMaterial({
      color: 0xb8ecff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0x9effb2,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // Sleek faceted fuselage, dorsal spine & accented nose radome
    const fus = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.86, 7.6, 8).rotateX(Math.PI / 2), hullM);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.48, 2.65, 8).rotateX(Math.PI / 2), hullM);
    nose.position.z = 5.12;
    const noseTip = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.72, 8).rotateX(Math.PI / 2), dark);
    noseTip.position.z = 6.12;
    const noseBand = new THREE.Mesh(new THREE.CylinderGeometry(0.51, 0.55, 0.52, 8).rotateX(Math.PI / 2), accent);
    noseBand.position.z = 3.25;
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.34, 3.85), panelM);
    spine.position.set(0, 0.47, -1.65);
    const spineAccent = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.36, 2.85), accent);
    spineAccent.position.set(0, 0.48, -1.85);
    const belly = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.22, 4.6), dark);
    belly.position.set(0, -0.52, -0.4);

    // Cockpit interior: tub, seat headrest, glowing HUD console & pilot with helmet + dark visor
    const cockpitTub = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.30, 1.38), dark);
    cockpitTub.position.set(0, 0.35, 1.18);
    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.44, 0.12), dark);
    seatBack.position.set(0, 0.56, 0.72); seatBack.rotation.x = -0.16;
    const hudConsole = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.14, 0.24), hudM);
    hudConsole.position.set(0, 0.48, 1.66); hudConsole.rotation.x = -0.36;
    const pilotTorso = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.24, 0.28), accent);
    pilotTorso.position.set(0, 0.46, 1.05);
    const pilotHelmet = new THREE.Mesh(new THREE.SphereGeometry(0.175, 12, 10), helmetM);
    pilotHelmet.position.set(0, 0.67, 1.08);
    const pilotVisor = new THREE.Mesh(new THREE.SphereGeometry(0.155, 10, 8).scale(0.96, 0.68, 0.88), visorM);
    pilotVisor.position.set(0, 0.675, 1.14);

    // Translucent canopy + structural cockpit frame arches & rails
    const canopy = new THREE.Mesh(
      new THREE.SphereGeometry(0.58, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.9, 0.82, 2.05),
      glass,
    );
    canopy.position.set(0, 0.44, 1.2);
    canopy.renderOrder = 2;
    const frameFwd = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.028, 6, 14, Math.PI), dark);
    frameFwd.position.set(0, 0.44, 1.66); frameFwd.rotation.x = -0.34;
    const frameMid = new THREE.Mesh(new THREE.TorusGeometry(0.51, 0.028, 6, 14, Math.PI), dark);
    frameMid.position.set(0, 0.44, 1.02); frameMid.rotation.x = 0.08;
    const frameSpine = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.038, 1.44), dark);
    frameSpine.position.set(0, 0.90, 1.16); frameSpine.rotation.x = 0.05;

    this.model.add(
      fus, nose, noseTip, noseBand, spine, spineAccent, belly,
      cockpitTub, seatBack, hudConsole, pilotTorso, pilotHelmet, pilotVisor,
      canopy, frameFwd, frameMid, frameSpine,
    );

    const plumeOuterG = new THREE.ConeGeometry(0.34, 2.15, 14, 1, true).translate(0, 1.075, 0).rotateX(-Math.PI / 2);
    const plumeCoreG = new THREE.ConeGeometry(0.19, 1.38, 12).translate(0, 0.69, 0).rotateX(-Math.PI / 2);
    const flashCoreG = new THREE.SphereGeometry(0.17, 8, 6);
    const flashSpikeG = new THREE.ConeGeometry(0.11, 0.56, 6).translate(0, 0.28, 0).rotateX(Math.PI / 2);

    // Note: in ship local coords (+Z forward, +Y up), +X (side = +1) is PORT (left) and -X (side = -1) is STARBOARD (right).
    // Index 0 = side -1 (starboard, wing === 0), Index 1 = side +1 (port, wing === 1) to match fireLaser() side mapping.
    for (const side of [-1, 1]) {
      // Fuselage cheek chines & wing-root fairings
      const chine = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.26, 4.45), panelM);
      chine.position.set(side * 0.62, -0.04, 1.05); chine.rotation.y = side * 0.075;
      const fairing = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.22, 3.2), panelM);
      fairing.position.set(side * 0.92, -0.06, -1.42);
      const sill = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 2.2), dark);
      sill.position.set(side * 0.50, 0.45, 1.2);

      // Swept wing, leading-edge slat & squadron paneling
      const w = new THREE.Mesh(new THREE.BoxGeometry(3.45, 0.11, 2.22), hullM);
      w.position.set(side * 2.22, 0, -1.2); w.rotation.z = side * 0.115; w.rotation.y = side * -0.255;
      const slat = new THREE.Mesh(new THREE.BoxGeometry(3.38, 0.08, 0.36), panelM);
      slat.position.set(side * 2.22, 0.01, -0.22); slat.rotation.copy(w.rotation);
      const inboardPanel = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.125, 1.65), panelM);
      inboardPanel.position.set(side * 1.55, -0.05, -1.32); inboardPanel.rotation.copy(w.rotation);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.128, 2.02), accent);
      stripe.position.set(side * 3.18, 0.115, -1.12); stripe.rotation.copy(w.rotation);

      // Engine pod, intake face, nozzle cowl & glowing plasma exhaust cone
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.45, 3.4, 12).rotateX(Math.PI / 2), dark);
      pod.position.set(side * 1.25, -0.15, -2.4);
      const intakeRing = new THREE.Mesh(new THREE.CylinderGeometry(0.40, 0.38, 0.32, 12).rotateX(Math.PI / 2), panelM);
      intakeRing.position.set(side * 1.25, -0.15, -0.68);
      const intakeDark = new THREE.Mesh(new THREE.CircleGeometry(0.34, 12), new THREE.MeshBasicMaterial({ color: 0x0b0e13 }));
      intakeDark.position.set(side * 1.25, -0.15, -0.51);
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.43, 0.35, 0.42, 12).rotateX(Math.PI / 2), panelM);
      nozzle.position.set(side * 1.25, -0.15, -4.12);
      const glow = new THREE.Mesh(new THREE.CircleGeometry(0.33, 14), new THREE.MeshBasicMaterial({ color: 0x8fd0ff }));
      glow.position.set(side * 1.25, -0.15, -4.34); glow.rotation.y = Math.PI;

      const plumePivot = new THREE.Group();
      plumePivot.position.set(side * 1.25, -0.15, -4.33);
      plumePivot.add(
        new THREE.Mesh(plumeOuterG, this.plumeOuterMat),
        new THREE.Mesh(plumeCoreG, this.plumeCoreMat),
      );
      plumePivot.visible = false;

      // Wingtip weapon pod, laser cannon barrel & additive muzzle flash
      const weaponPod = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 1.85), panelM);
      weaponPod.position.set(side * 3.9, 0.24, -0.45);
      const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 2.45, 8).rotateX(Math.PI / 2), dark);
      cannon.position.set(side * 3.9, 0.25, 0.40);
      const barrelTip = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.18, 8).rotateX(Math.PI / 2), hullM);
      barrelTip.position.set(side * 3.9, 0.25, 1.48);

      const mFlash = new THREE.Group();
      mFlash.position.set(side * 3.9, 0.25, 1.66);
      mFlash.add(new THREE.Mesh(flashCoreG, flashMat), new THREE.Mesh(flashSpikeG, flashMat));
      mFlash.visible = false;

      // Wingtip navigation light: red on port (side = +1), green on starboard (side = -1)
      const navHex = side > 0 ? 0xff2828 : 0x28ff68;
      const navBulb = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 6), new THREE.MeshBasicMaterial({ color: navHex }));
      navBulb.position.set(side * 4.03, 0.24, -1.32);
      const navHalo = new THREE.Mesh(
        new THREE.SphereGeometry(0.20, 8, 6),
        new THREE.MeshBasicMaterial({
          color: navHex,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      navHalo.position.copy(navBulb.position);

      // Canted dorsal tail fin + ventral stabilizer strake
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.15, 1.42), accent);
      fin.position.set(side * 0.54, 0.76, -3.02); fin.rotation.z = side * -0.28;
      const finCap = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.20, 1.12), hullM);
      finCap.position.set(side * 0.70, 1.28, -3.10); finCap.rotation.z = side * -0.28;
      const ventralFin = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.40, 1.05), dark);
      ventralFin.position.set(side * 1.25, -0.50, -2.85); ventralFin.rotation.z = side * 0.22;

      this.model.add(
        chine, fairing, sill, w, slat, inboardPanel, stripe,
        pod, intakeRing, intakeDark, nozzle, glow, plumePivot,
        weaponPod, cannon, barrelTip, mFlash,
        navBulb, navHalo, fin, finCap, ventralFin,
      );
      this.engines.push(glow);
      this.plumes.push(plumePivot);
      this.muzzleFlashes.push(mFlash);
    }

    const gear = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.0, 0.2), dark); gear.position.set(0, -1.0, 2.5);
    const gl = gear.clone(); gl.position.set(1.3, -1.0, -2.2); const gr = gear.clone(); gr.position.set(-1.3, -1.0, -2.2);
    gear.name = gl.name = gr.name = 'gear';
    this.model.add(gear, gl, gr);
    this.model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !(m.material as THREE.Material).transparent) m.castShadow = true;
    });
    this.group.add(this.model);
    game.scene.add(this.group);
    this.resetHome();
  }

  resetHome() {
    const g = this.game.phys.ground(this.home.x, this.home.z, 500, _g);
    this.pos.set(this.home.x, g.h + this.gearHeight, this.home.z);
    this.q.setFromAxisAngle(UP, this.home.yaw);
    this.state = 'landed'; this.speed = 0; this.throttle = 0.4;
    this.hull = this.spec.maxHull; this.shields = this.spec.maxShields; this.heat = 0; this.boost = 100;
    this.boosting = false; this.boostVis = 0; this.muzzleFlashT.fill(0);
    if (this.engineSoundOn) { this.game.audio.shipEngine(false, 0, false); this.engineSoundOn = false; }
    this.group.visible = true;
    this.sync();
  }

  /** Relocate this ship landed at (x, z, yaw) — used by the Debug Spawner. */
  placeLanded(x: number, z: number, yaw: number) {
    const g = this.game.phys.ground(x, z, 500, _g);
    this.occupied = false;
    this.state = 'landed'; this.speed = 0; this.throttle = 0.4;
    this.hull = this.spec.maxHull; this.shields = this.spec.maxShields; this.heat = 0; this.boost = 100;
    this.boosting = false; this.boostVis = 0; this.muzzleFlashT.fill(0);
    this.pos.set(x, Math.max(g.h, WATER_LEVEL) + this.gearHeight, z);
    this.q.setFromAxisAngle(UP, yaw);
    this.group.visible = true;
    this.sync();
  }

  get forward() { return _v.set(0, 0, 1).applyQuaternion(this.q).clone(); }
  get up() { return _v.set(0, 1, 0).applyQuaternion(this.q).clone(); }
  get altitude() { return this.pos.y - this.game.phys.floorAt(this.pos.x, this.pos.z); }

  // ---------------------------------------------------------------- input (per frame)
  pre(dt: number) {
    const inp = this.game.input;
    // When gamepad is active, follow LS directly without fighting mouse exponential decay
    const padSteering = inp.pad.connected && (inp.usingGamepad || Math.hypot(inp.pad.lx, inp.pad.ly) > 0.02) && inp.mouseDX === 0 && inp.mouseDY === 0;
    if (padSteering) {
      this.stick.x = damp(this.stick.x, clamp(inp.pad.lx, -1, 1), 20, dt);
      this.stick.y = damp(this.stick.y, clamp(inp.pad.ly, -1, 1), 20, dt);
    } else {
      this.stick.x = clamp(this.stick.x + inp.mouseDX * 0.0065, -1, 1);
      this.stick.y = clamp(this.stick.y + inp.mouseDY * 0.0065, -1, 1);
      this.stick.multiplyScalar(Math.exp(-3.5 * dt));
    }

    if (
      this.state === 'landed' &&
      (inp.pressed('Space') || inp.pressed('KeyW') || inp.padPressed(PAD.A) || inp.rtPressed())
    ) {
      this.state = 'takeoff'; this.stateT = 0;
      inp.rumble(180, 0.25, 0.42);
      this.game.hud.toast('Lift-off');
      this.game.research.log('ship_takeoff', {});
    }

    if (
      this.state === 'flying' &&
      this.missileCD <= 0 &&
      (inp.ltPressed() || inp.padPressed(PAD.B))
    ) {
      const cand = this.game.enemies.bestTarget(this.pos, this.forward, 1300, 0.18);
      if (cand) inp.rumble(40, 0.14, 0.06);
    }
  }

  tryLand(): boolean {
    if (this.state !== 'flying') return false;
    const g = this.game.phys.ground(this.pos.x, this.pos.z, this.pos.y, _g);
    if (this.speed < 90 && this.pos.y - Math.max(g.h, WATER_LEVEL) < 45 && g.h > WATER_LEVEL + 0.5 && g.normal.y > 0.9) {
      this.state = 'landing'; this.stateT = 0;
      this.boosting = false;
      this.game.hud.toast('Landing\u2026');
      return true;
    }
    this.game.hud.toast('Too fast or too high to land (slow down, < 45 m above flat ground)', '#ffb060');
    return false;
  }

  damage(n: number) {
    if (this.state === 'destroyed') return;
    this.lastHit = this.game.time;
    const hadShields = this.shields > 0;
    if (this.shields > 0) { this.shields -= n; if (this.shields < 0) { this.hull += this.shields; this.shields = 0; } }
    else this.hull -= n;
    if (this.occupied) {
      this.game.hud.hurt();
      if (this.hull > 0) {
        if (hadShields) this.game.input.rumble(145, 0.48, 0.52);
        else this.game.input.rumble(190, 0.62, 0.8);
      }
    }
    if (this.hull <= 0) this.destroy();
  }

  private destroy() {
    this.state = 'destroyed'; this.stateT = 0;
    this.boosting = false;
    if (this.engineSoundOn) { this.game.audio.shipEngine(false, 0, false); this.engineSoundOn = false; }
    if (this.occupied) this.game.input.rumble(420, 0.88, 1.0);
    this.game.fx.explosion(this.pos, 2);
    this.game.audio.explosion();
    this.group.visible = false;
    this.game.research.log('ship_destroyed', {});
    if (this.occupied) this.game.hud.toast('Ship destroyed \u2013 returning to the Skyport', '#ff6060');
  }

  // ---------------------------------------------------------------- physics
  fixed(h: number) {
    const game = this.game, inp = game.input;
    this.stateT += h;
    this.fireCD -= h; this.missileCD -= h;
    this.heat = Math.max(0, this.heat - (this.overheated ? 0.35 : 0.22) * h);
    if (this.overheated && this.heat < 0.25) this.overheated = false;
    if (game.time - this.lastHit > 4) this.shields = Math.min(this.spec.maxShields, this.shields + this.spec.shieldRegen * h);

    switch (this.state) {
      case 'destroyed':
        if (this.stateT > 3) { if (this.occupied) game.forceFoot(); this.resetHome(); }
        return;
      case 'landed':
        this.speed = 0;
        this.boosting = false;
        return;
      case 'takeoff': {
        this.pos.y += 7 * h;
        this.levelOut(h, 3);
        if (this.stateT > 3.5) { this.state = 'flying'; this.speed = 45; this.throttle = 0.35; }
        this.sync();
        return;
      }
      case 'landing': {
        this.boosting = false;
        this.speed = damp(this.speed, 0, 2, h);
        this.pos.addScaledVector(this.forward, this.speed * h);
        this.levelOut(h, 3);
        const g = game.phys.ground(this.pos.x, this.pos.z, this.pos.y + 1, _g);
        const target = g.h + this.gearHeight;
        this.pos.y = Math.max(target, this.pos.y - Math.max(2, (this.pos.y - target) * 1.2) * h);
        if (this.pos.y <= target + 0.02 && this.speed < 2) {
          this.state = 'landed'; this.speed = 0;
          if (this.occupied) inp.rumble(110, 0.22, 0.35);
          game.hud.toast('Landed \u2013 press F to exit');
          game.research.log('ship_landed', {});
        }
        this.sync();
        return;
      }
    }

    // ---- flying ----
    if (!this.occupied) { this.state = 'landing'; return; }

    // Throttle: W/S (or Up/Down arrows), D-pad UP/DOWN, or right stick Y (separate from LS pitch!)
    const kbThr = (inp.down('KeyW') || inp.down('ArrowUp') ? 1 : 0) - (inp.down('KeyS') || inp.down('ArrowDown') ? 1 : 0);
    const padBtnThr = (inp.padDown(PAD.UP) ? 1 : 0) - (inp.padDown(PAD.DOWN) ? 1 : 0);
    const padStickThr = inp.pad.connected ? -inp.pad.ry : 0;
    const thrIn = clamp(kbThr + padBtnThr + padStickThr, -1, 1);
    this.throttle = clamp(this.throttle + thrIn * 0.7 * h, 0, 1);

    // Boost: Shift, L3, or A
    const wasBoosting = this.boosting;
    this.boosting = (inp.down('ShiftLeft') || inp.down('ShiftRight') || inp.padDown(PAD.L3) || inp.padDown(PAD.A)) && this.boost > 0;
    if (this.boosting && !wasBoosting) inp.rumble(190, 0.36, 0.64);
    if (this.boosting) this.boost = Math.max(0, this.boost - 28 * h);
    else this.boost = Math.min(100, this.boost + 9 * h);

    const target = this.boosting ? this.spec.boostSpeed : this.spec.cruiseMin + this.throttle * this.spec.cruiseSpan;
    this.speed = damp(this.speed, target, this.boosting ? 1.8 : 1.15, h);

    // Roll: A/D, LB/RB, or right stick X (leaves LS strictly for smooth pitch & yaw + auto-bank)
    const kbRoll = (inp.down('KeyD') || inp.down('ArrowRight') ? 1 : 0) - (inp.down('KeyA') || inp.down('ArrowLeft') ? 1 : 0);
    const padBtnRoll = (inp.padDown(PAD.RB) ? 1 : 0) - (inp.padDown(PAD.LB) ? 1 : 0);
    const padStickRoll = inp.pad.connected ? inp.pad.rx : 0;
    const rollIn = clamp(kbRoll + padBtnRoll + padStickRoll, -1, 1);

    // rotation rates (local)
    const agility = clamp(1.25 - this.speed / 460, 0.72, 1.25) * this.spec.agility;
    const pitchRate = this.stick.y * 1.7 * agility;
    const yawRate = -this.stick.x * 0.8 * agility;
    let rollRate = rollIn * 2.6;
    // auto-bank into turns, auto-level otherwise
    const fwd = this.forward, right = _v2.set(-1, 0, 0).applyQuaternion(this.q);
    const bank = Math.asin(clamp(-right.y, -1, 1));
    if (Math.abs(rollIn) < 0.05 && Math.abs(fwd.y) < 0.9) {
      const targetBank = clamp(this.stick.x * 1.1, -1.1, 1.1);
      rollRate += (targetBank - bank) * 3.0;
    }
    _q.setFromEuler(_e.set(pitchRate * h, yawRate * h, rollRate * h, 'XYZ'));
    this.q.multiply(_q).normalize();
    // coordinated turn: banked flight turns the nose around world up
    _q.setFromAxisAngle(UP, -bank * 0.75 * h * Math.min(1, this.speed / 60));
    this.q.premultiply(_q).normalize();
    this.roll = bank;
    this.pos.addScaledVector(this.forward, this.speed * h);
    if (this.pos.y > 1400) this.pos.y = 1400;
    const lim = 2600;
    if (Math.abs(this.pos.x) > lim || Math.abs(this.pos.z) > lim) {
      // soft boundary: turn back towards the island
      _v.set(-this.pos.x, 0, -this.pos.z).normalize();
      const look = new THREE.Matrix4().lookAt(new THREE.Vector3(), _v.negate(), UP);
      this.q.slerp(_q.setFromRotationMatrix(look), 1 - Math.exp(-1.5 * h));
      if (this.occupied && Math.random() < 0.01) game.hud.toast('Leaving the area \u2013 turning back', '#ffb060');
    }
    // crashes
    const floor = game.phys.floorAt(this.pos.x, this.pos.z);
    if (this.pos.y < floor + 1.8 || game.phys.insideOBB(this.pos, 1.0)) { this.hull = 0; this.destroy(); return; }
    // weapons: RT / X / LMB fires lasers; hold/release LT / B / RMB locks & fires missile
    const fireHeld = inp.mouseDown(0) || inp.pad.rt > 0.35 || inp.padDown(PAD.RT) || inp.padDown(PAD.X);
    if (fireHeld && this.fireCD <= 0 && !this.overheated) this.fireLaser();
    this.updateLock(h);
    this.sync();
  }

  private levelOut(h: number, rate: number) {
    const f = this.forward; f.y = 0;
    if (f.lengthSq() < 1e-4) f.set(0, 0, 1);
    f.normalize();
    _q.setFromAxisAngle(UP, Math.atan2(f.x, f.z));
    this.q.slerp(_q, 1 - Math.exp(-rate * h));
  }

  private fireLaser() {
    this.fireCD = this.spec.fireCD;
    const count = Math.max(1, this.muzzleOffsets.length);
    this.wing = (this.wing + 1) % count;
    const muzzle = this.muzzleOffsets[this.wing].clone().applyQuaternion(this.q).add(this.pos);
    // converge on a point 250 m ahead (slight aim assist toward the lead marker if close)
    let aim = this.pos.clone().addScaledVector(this.forward, 250);
    const lead = this.game.enemies.leadPoint(this.pos, this.forward, 560 + this.speed);
    if (lead && lead.angle < 0.05) aim = lead.point;
    const dir = aim.sub(muzzle).normalize();
    this.game.bolts.fire(muzzle, dir.multiplyScalar(560 + this.speed), 'player', {
      color: this.spec.laserColor,
      damage: this.spec.laserDmg,
      life: 1.6,
      length: 5,
      width: 1.6,
    });

    // Muzzle flash on active cannon + subtle spark + very light haptic tick
    this.muzzleFlashT[this.wing] = 0.055;
    this.game.fx.burst(muzzle, this.spec.laserColor, 3, 4.5, { life: 0.09, gravity: 0, drag: 5 });
    if (this.occupied) this.game.input.rumble(40, 0.13, 0.05);

    this.heat += this.spec.heatPerShot;
    if (this.heat >= 1) { this.overheated = true; this.heat = 1; this.game.hud.toast('Lasers overheated!', '#ff8040'); }
    this.game.audio.laser();
  }

  private updateLock(h: number) {
    const inp = this.game.input;
    const holding = inp.mouseDown(2) || inp.pad.lt > 0.45 || inp.padDown(PAD.LT) || inp.padDown(PAD.B);
    if (holding && this.missileCD <= 0) {
      const cand = this.game.enemies.bestTarget(this.pos, this.forward, 1300, 0.18);
      if (cand && cand === this.lock.target) {
        const prevT = this.lock.t;
        this.lock.t += h;
        if (prevT < 1.0 && this.lock.t >= 1.0 && this.occupied) inp.rumble(65, 0.28, 0.18);
      } else {
        this.lock.target = cand; this.lock.t = 0;
      }
    } else if (!holding) {
      if (this.lock.target && this.lock.t >= 1.0 && this.lock.target.alive) this.fireMissile(this.lock.target);
      this.lock.target = null; this.lock.t = 0;
    }
  }

  private fireMissile(t: Fighter) {
    this.missileCD = this.spec.missileCD;
    const muzzle = new THREE.Vector3(0, -0.6, 2).applyQuaternion(this.q).add(this.pos);
    this.game.bolts.fire(muzzle, this.forward.multiplyScalar(this.speed + 120), 'player', { kind: 'missile', damage: 100, life: 7, homing: { target: t, turn: 2.8 } });
    if (this.occupied) this.game.input.rumble(220, 0.45, 0.72);
    this.game.hud.toast('Missile away');
    this.game.audio.missile();
  }

  sync() {
    this.group.position.copy(this.pos);
    this.group.quaternion.copy(this.q);
    const showGear = this.state === 'landed' || this.state === 'landing' || (this.state === 'takeoff' && this.stateT < 1.2);
    this.model.children.forEach((c) => { if (c.name === 'gear') c.visible = showGear; });
    if (this.state === 'landed' || this.state === 'destroyed') {
      for (const p of this.plumes) p.visible = false;
      for (const f of this.muzzleFlashes) f.visible = false;
      for (const e of this.engines) {
        (e.material as THREE.MeshBasicMaterial).color.setHex(0x2d3f52);
        e.scale.setScalar(1);
      }
    }
    if ((!this.occupied || this.state === 'landed' || this.state === 'destroyed') && this.engineSoundOn) {
      this.game.audio.shipEngine(false, 0, false);
      this.engineSoundOn = false;
    }
  }

  frame(dt: number) {
    const active = this.state !== 'landed' && this.state !== 'destroyed';
    this.boostVis = dt > 0 ? damp(this.boostVis, active && this.boosting ? 1 : 0, 10, dt) : (active && this.boosting ? 1 : 0);

    // Engine roar audio
    const soundOn = this.occupied && active && dt > 0;
    this.game.audio.shipEngine(soundOn, this.speed, this.boosting);
    this.engineSoundOn = soundOn;

    // Twin plasma engine cones: lengthen & shift white-blue during boost
    const flick = 0.94 + Math.sin(this.game.time * 54) * 0.06;
    if (!active) {
      for (const e of this.engines) {
        (e.material as THREE.MeshBasicMaterial).color.setHex(0x2d3f52);
        e.scale.setScalar(1);
      }
      for (const p of this.plumes) p.visible = false;
    } else {
      _cA.setHex(this.baseGlowHex).lerp(_cB.setHex(this.boostGlowHex), this.boostVis);
      for (const e of this.engines) {
        (e.material as THREE.MeshBasicMaterial).color.copy(_cA);
        e.scale.setScalar(1 + this.boostVis * 0.36);
      }
      this.plumeOuterMat.color.setHex(this.plumeOuterHex).lerp(_cB.setHex(this.boostGlowHex), this.boostVis * 0.65);
      this.plumeOuterMat.opacity = 0.48 + this.boostVis * 0.36;
      this.plumeCoreMat.color.setHex(this.plumeCoreHex).lerp(_cB.setHex(0xffffff), this.boostVis);
      this.plumeCoreMat.opacity = 0.78 + this.boostVis * 0.22;

      const plumeLen = (0.55 + this.throttle * 0.75 + this.boostVis * 1.65) * flick;
      const plumeRad = 0.92 + this.throttle * 0.12 + this.boostVis * 0.32;
      for (const p of this.plumes) {
        p.visible = true;
        p.scale.set(plumeRad, plumeRad, plumeLen);
      }
    }

    // Laser muzzle flash decay
    for (let i = 0; i < this.muzzleFlashes.length; i++) {
      if (this.muzzleFlashT[i] > 0) {
        this.muzzleFlashT[i] = Math.max(0, this.muzzleFlashT[i] - dt);
        const f = this.muzzleFlashes[i];
        f.visible = this.muzzleFlashT[i] > 0;
        const s = 0.7 + (this.muzzleFlashT[i] / 0.055) * 0.55;
        f.scale.set(s, s, s);
      } else if (this.muzzleFlashes[i]) {
        this.muzzleFlashes[i].visible = false;
      }
    }

    // Wingtip contrail particles when banking hard or boosting
    const hardBank = Math.abs(this.roll) > 0.50 || Math.hypot(this.stick.x, this.stick.y) > 0.62;
    if (this.state === 'flying' && dt > 0 && (this.boosting || hardBank)) {
      this.contrailAcc = Math.min(0.06, this.contrailAcc + dt);
      while (this.contrailAcc >= 0.018) {
        this.contrailAcc -= 0.018;
        for (const off of this.contrailOffsets) {
          _v2.copy(off).applyQuaternion(this.q).add(this.pos);
          this.game.fx.burst(
            _v2,
            this.boosting ? 0x9ee4ff : 0xddeeff,
            1,
            this.boosting ? 1.3 : 0.65,
            { life: this.boosting ? 0.42 : 0.30, gravity: 0, drag: 3.2 },
          );
        }
      }
    } else {
      this.contrailAcc = 0;
    }

    if (!this.occupied) return;
    const cam = this.game.cam;
    if (this.state === 'landed' || this.state === 'destroyed') {
      cam.mouseLook(this.game.input, this.game.time);
      cam.resetUp();
      cam.orbit(this.pos.clone().setY(this.pos.y + 1.5), this.spec.camDist + 1.5, dt);
    } else {
      const fwd = this.forward, up = this.up;
      const fov = 70 + (this.boosting ? 13 : 0) + this.speed * 0.032;
      cam.camera.fov = damp(cam.camera.fov, fov, 4, dt);
      cam.camera.updateProjectionMatrix();
      cam.chase(this.pos, fwd, up, this.spec.camDist + this.speed * 0.014, this.spec.camHeight, 40, dt, 7.5);
    }
  }
}
