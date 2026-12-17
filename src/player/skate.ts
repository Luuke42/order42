import * as THREE from 'three';
import type { Game } from '../game';
import { PAD } from '../core/input';
import { clamp, damp, dampAngle, distPointSeg3 } from '../core/math';
import { Rail } from '../world/physics';
import { SkateboardMesh } from '../entities/skateboardMesh';

/** Complete Skater XL 12-grab air catalog (+ 'none'). */
export type GrabType =
  | 'none'
  | 'indy'
  | 'melon'
  | 'mute'
  | 'stalefish'
  | 'nosegrab'
  | 'tailgrab'
  | 'method'
  | 'japan'
  | 'benihana'
  | 'christ'
  | 'cannonball'
  | 'rocket';

export type GrabKind = GrabType;

type TrickKind =
  | 'ollie'
  | 'kickflip'
  | 'heelflip'
  | 'shuv'
  | 'shuv360'
  | 'varialKick'
  | 'varialHeel'
  | 'treflip'
  | 'flip540'
  | 'laser'
  | 'hardflip'
  | 'inwardHeel'
  | 'hardflip360'
  | 'inwardHeel360'
  | 'impossible'
  | 'dolphin'
  | 'hospital'
  | 'lateKick'
  | 'lateHeel'
  | 'lateShuv';

/**
 * Skate 3 look & feel + Complete Skater XL dual-stick flip trick & 12-grab catalog:
 * - Gamepad: Left Stick = Left Foot, Right Stick = Right Foot, LT/RT = Carve & Air Spin,
 *   A = Push, B = Brake/Powerslide, LB = Front-Hand Grabs, RB = Back-Hand Grabs,
 *   LB+RB = Two-Hand Grabs, X = Switch Regular/Goofy stance.
 * - Stance-aware naming: Regular, Goofy/Switch, Nollie, and automatic Fakie detection
 *   when rolling tail-first (`vel` opposite `heading`, or after a 180 spin).
 * - Continuous real-time flip rotation (`rollRate`): holding the front-foot flick stick
 *   (or Q / E) after pop keeps spinning through Single, Double & Triple Kickflips/Heelflips.
 * - Full flip/shuv catalog: Ollie, Nollie, Kickflip, Heelflip (Single/Double/Triple),
 *   BS/FS Pop Shove-it, BS/FS 360 Shuv, Varial Kickflip, Varial Heelflip, 360 Flip (Tre Flip),
 *   Laser Flip, Hardflip, Inward Heelflip, 360 Hardflip, 360 Inward Heelflip, Impossible,
 *   Dolphin Flip, Hospital Flip, Late Kickflip, Late Heelflip, Late Shuv, plus automatic
 *   landing Body-Spin Combos (BS/FS Bigspin, Bigflip, Biggerflip, Ghetto Bird).
 * - 12 Grabs with live two-bone Avatar IK & tweaked board angles: Indy, Melon, Mute,
 *   Stalefish, Nosegrab, Tailgrab, Method, Japan Air, Benihana, Christ Air, Cannonball, Rocket Air.
 */
export interface Trick {
  name: string;
  roll: number;          // kickflip / heelflip target rotation (rad)
  shove: number;         // shuv / tre-flip yaw rotation (rad)
  pitch: number;         // nose-pop sinusoidal pitch arc peak (rad)
  pitchSpin: number;     // full pitch-axis flip rotation (rad): Impossible (+/-2pi), Dolphin (+/-pi)
  rollRate: number;      // continuous real-time roll angular velocity (rad/s)
  t: number;
  dur: number;
  pts: number;
  caught: boolean;
  kind: TrickKind;
  baseName: string;
  prefix: string;
  prefixBonus: number;
  flips: number;
  isKick: boolean;
  nollie: boolean;
  isOllie: boolean;
  continuousFlip: boolean;
}

export interface GrindState {
  rail: Rail;
  t: number;
  dir: number;
  speed: number;
  dirV: THREE.Vector3;
  kind: string;
  yawOff: number;
  pitchOff: number;
  rollOff: number;
}

interface PendingPop {
  kind: TrickKind;
  baseName: string;
  roll: number;
  shove: number;
  pitch?: number;
  pitchSpin?: number;
  dur: number;
  pts: number;
  nollie?: boolean;
  isKick?: boolean;
  continuousFlip?: boolean;
}

const GRAB_META: Record<Exclude<GrabType, 'none'>, { label: string; basePts: number; ratePts: number }> = {
  indy:       { label: 'Indy',        basePts: 140, ratePts: 260 },
  melon:      { label: 'Melon',       basePts: 140, ratePts: 260 },
  mute:       { label: 'Mute',        basePts: 150, ratePts: 270 },
  stalefish:  { label: 'Stalefish',   basePts: 165, ratePts: 285 },
  nosegrab:   { label: 'Nosegrab',    basePts: 160, ratePts: 280 },
  tailgrab:   { label: 'Tailgrab',    basePts: 160, ratePts: 280 },
  method:     { label: 'Method',      basePts: 210, ratePts: 340 },
  japan:      { label: 'Japan Air',   basePts: 230, ratePts: 360 },
  benihana:   { label: 'Benihana',    basePts: 240, ratePts: 370 },
  christ:     { label: 'Christ Air',  basePts: 290, ratePts: 420 },
  cannonball: { label: 'Cannonball',  basePts: 210, ratePts: 330 },
  rocket:     { label: 'Rocket Air',  basePts: 235, ratePts: 360 },
};

const FLIP_SINGLE_DUR = 0.29;
const FLIP_ROLL_SPEED = (Math.PI * 2) / FLIP_SINGLE_DUR; // ~21.7 rad/s crisp realistic street flip rate

const _g = { h: 0, normal: new THREE.Vector3(), structure: false };
const _tmp = new THREE.Vector3(), _tmp2 = new THREE.Vector3(), _tmp3 = new THREE.Vector3(), _c = new THREE.Vector3();
const _travelDir = new THREE.Vector3();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _grabLocalA = new THREE.Vector3(), _grabLocalB = new THREE.Vector3();
const _grabWorldA = new THREE.Vector3(), _grabWorldB = new THREE.Vector3();
const _poleA = new THREE.Vector3(), _poleB = new THREE.Vector3();
const _kneeFront = new THREE.Vector3(), _kneeBack = new THREE.Vector3();
const _footFront = new THREE.Vector3(), _footBack = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, 1), RIGHT = new THREE.Vector3(1, 0, 0);
const G = 20.5; // realistic grounded street-skate gravity (zero floatiness!)

export class Skate {
  deck = new SkateboardMesh();
  get board() { return this.deck.group; }
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  normal = new THREE.Vector3(0, 1, 0);
  heading = new THREE.Vector3(0, 0, 1);
  grounded = true;
  goofy = false; // false = regular (left foot front, right foot back); true = goofy / switch stance
  fakie = false; // true when rolling tail-first (vel opposite heading, or after a 180 spin)
  controlScheme: 'skaterxl' | 'skate3' = 'skaterxl';

  private airT = 0;
  private vertAir = false;
  private vertTurn = 0;
  private spin = 0;
  trick: Trick | null = null;
  private boardRoll = 0;
  private boardShove = 0;
  private boardPitch = 0;
  private landSquash = 0;
  private landSquashVis = 0;
  private catchPopVis = 0;
  private spinRateVis = 0;
  private carveVisual = 0;
  private powerslideVisual = 0;
  private powersliding = false;

  grind: GrindState | null = null;
  private grindCooldown = 0;
  manual: 'none' | 'manual' | 'nose' = 'none';
  private manualPts = 0;

  grab: GrabType = 'none';
  private grabT = 0;
  private scoredGrab: GrabType = 'none';
  private grabTimes: Partial<Record<Exclude<GrabType, 'none'>, number>> = {};
  // Smoothed visual blend states for tweaked board angles & IK poses
  private grabBlend = 0;
  private christBlend = 0;
  private benihanaBlend = 0;
  private grabRollVis = 0;
  private grabPitchVis = 0;
  private grabYawVis = 0;
  private grabLiftVis = 0;
  private grabBackVis = 0;
  private grabFwdVis = 0;

  bail = 0;
  private bailBoardPos = new THREE.Vector3();
  private bailBoardVel = new THREE.Vector3();
  private bailBoardSpin = new THREE.Vector3();

  private pushT = 0;
  private pushCD = 0;
  private pushFoot: 'back' | 'front' = 'back';

  // Dual-stick state (exposed for HUD dual-stick widget!)
  leftStick = new THREE.Vector2();
  rightStick = new THREE.Vector2();
  /** Legacy alias kept for compatibility / mouse flick widget */
  stick = new THREE.Vector2();
  stickTrail: THREE.Vector2[] = [];
  leftTrail: THREE.Vector2[] = [];
  rightTrail: THREE.Vector2[] = [];

  // Dual-stick gesture state machine
  private backLoad = 0;         // 0..1 crouch from back foot
  private frontLoad = 0;        // 0..1 crouch from front foot (nollie)
  private scoopX = 0;           // accumulated sideways scoop during crouch
  private flickX = 0;           // sideways flick detected near pop
  private flickY = 0;           // vertical flick detected near pop (Dolphin / Impossible)
  private flickWindow = 0;      // brief window right after ollie/nollie pop to catch simultaneous flick
  private airStickNeutral = false; // tracks stick return-to-center before firing mid-air Late flips
  private hospitalArmed = false;   // true once flick stick relaxes/reverses so Hospital Flip requires deliberate pull-back
  private lateDone = false;     // prevents spamming multiple late tricks in a single jump
  private popPrefix = '';       // stance prefix captured at takeoff for late tricks
  private popNollie = false;
  private mouseGesture: 'idle' | 'loaded' | 'nollie' = 'idle';
  private pendingPop: PendingPop | null = null;

  // Scoring
  line: { name: string; pts: number }[] = [];
  lineScore = 0;
  totalScore = 0;

  constructor(private game: Game) {
    this.deck.group.visible = false;
    game.scene.add(this.deck.group);
  }

  enter() {
    const p = this.game.player;
    this.pos.copy(p.pos);
    const hv = _tmp.set(p.vel.x, 0, p.vel.z);
    const yaw = hv.lengthSq() > 1 ? Math.atan2(hv.x, hv.z) : this.game.cam.yaw;
    this.heading.set(Math.sin(yaw), 0, Math.cos(yaw));
    this.vel.copy(this.heading).multiplyScalar(Math.max(3.0, hv.length()));
    this.grounded = true; this.grind = null; this.trick = null; this.bail = 0;
    this.fakie = false;
    this.manual = 'none'; this.grab = 'none'; this.scoredGrab = 'none'; this.grabT = 0; this.grabTimes = {};
    this.grabBlend = 0; this.christBlend = 0; this.benihanaBlend = 0;
    this.grabRollVis = 0; this.grabPitchVis = 0; this.grabYawVis = 0;
    this.grabLiftVis = 0; this.grabBackVis = 0; this.grabFwdVis = 0;
    this.powersliding = false;
    this.normal.set(0, 1, 0); this.line = []; this.lineScore = 0;
    this.backLoad = 0; this.frontLoad = 0; this.scoopX = 0; this.flickX = 0; this.flickY = 0;
    this.flickWindow = 0; this.lateDone = false;
    p.avatar.saber.on = false;
    this.deck.group.visible = true;
    this.game.hud.toast(
      this.game.input.usingGamepad
        ? 'Dual-stick skating: LS/RS feet | LT/RT carve | LB/RB 12 grabs | X stance'
        : 'Skate: W push | Space/Shift+Space ollie/nollie | Q-P flips | Z/C/V grabs',
      '#ffd84f',
    );
  }

  exit() {
    const p = this.game.player;
    p.pos.copy(this.pos);
    p.vel.copy(this.vel).multiplyScalar(0.5);
    p.yaw = Math.atan2(this.heading.x, this.heading.z);
    p.grounded = this.grounded;
    this.deck.group.visible = false;
    p.avatar.root.quaternion.identity();
    p.avatar.body.position.set(0, 0, 0);
    p.avatar.body.rotation.set(0, 0, 0);
    p.avatar.clearShot(0);
    this.game.audio.skateRoll(0, false);
    this.game.audio.powerslide(0);
  }

  get speed() { return this.vel.length(); }
  get frontFootStick() { return this.goofy ? this.rightStick : this.leftStick; }
  get backFootStick() { return this.goofy ? this.leftStick : this.rightStick; }

  /** Compute authentic skateboarding stance prefix (Regular, Nollie, Fakie, Switch, Switch Nollie). */
  private computeStancePrefix(nollie: boolean): { prefix: string; bonus: number } {
    if (this.fakie) {
      // Rolling tail-first: tail pop = Fakie; trailing nose pop (Fakie Nollie) = Switch!
      return nollie ? { prefix: 'Switch ', bonus: 70 } : { prefix: 'Fakie ', bonus: 50 };
    }
    if (this.goofy) {
      // Riding opposite/switch stance nose-first
      return nollie ? { prefix: 'Switch Nollie ', bonus: 90 } : { prefix: 'Switch ', bonus: 60 };
    }
    return nollie ? { prefix: 'Nollie ', bonus: 50 } : { prefix: '', bonus: 0 };
  }

  private formatTrickName(prefix: string, baseName: string): string {
    if (baseName === 'Ollie') {
      if (prefix === 'Nollie ') return 'Nollie';
      if (prefix === 'Switch Nollie ') return 'Switch Nollie';
      return prefix + 'Ollie';
    }
    return prefix + baseName;
  }

  private syncLineScore() {
    this.lineScore = this.line.length
      ? Math.round(this.line.reduce((a, b) => a + b.pts, 0) * (1 + 0.25 * (this.line.length - 1)))
      : 0;
  }

  private pushLineItem(name: string, pts: number) {
    this.line.push({ name, pts });
    this.syncLineScore();
  }

  private carveInput(): number {
    const inp = this.game.input;
    // Suppress A/D spin while holding Z or C mid-air so keyboard grab directional modifiers (Z+A/D, C+A/D) don't spin sideways
    const kbGrabDirHeld = !this.grounded && !this.grind && (inp.down('KeyZ') || inp.down('KeyC'));
    let c = kbGrabDirHeld ? 0 : (inp.down('KeyD') ? 1 : 0) - (inp.down('KeyA') ? 1 : 0);
    if (inp.down('ArrowRight')) c += 1;
    if (inp.down('ArrowLeft')) c -= 1;
    if (inp.pad.connected) {
      if (this.controlScheme === 'skate3') {
        if (Math.abs(inp.pad.lx) > 0.05) c = inp.pad.lx;
      } else {
        // Skater XL: LT turns left (-), RT turns right (+)
        const trig = inp.pad.rt - inp.pad.lt;
        if (Math.abs(trig) > 0.04) c = trig;
      }
    } else if (inp.virtualStick.active && Math.abs(inp.pad.lx) > 0.02) {
      c = inp.pad.lx;
    }
    return clamp(c, -1, 1);
  }

  private isHoldingGrabInput(): boolean {
    const inp = this.game.input;
    const s3Trig = this.controlScheme === 'skate3' && inp.pad.connected && (inp.pad.lt > 0.45 || inp.pad.rt > 0.45);
    return s3Trig || inp.padDown(PAD.LB) || inp.padDown(PAD.RB) || inp.down('KeyZ') || inp.down('KeyC') || inp.down('KeyV');
  }

  toggleControlScheme() {
    this.controlScheme = this.controlScheme === 'skaterxl' ? 'skate3' : 'skaterxl';
    this.backLoad = 0; this.frontLoad = 0; this.scoopX = 0; this.flickX = 0; this.flickY = 0;
    this.mouseGesture = 'idle';
    this.game.hud.toast(
      this.controlScheme === 'skate3'
        ? 'Skate 3 mode (LS steer/spin | RS Flick-It | LT/RT grabs)'
        : 'Skater XL mode (LS/RS dual-foot sticks | LT/RT carve | LB/RB grabs)',
      '#ffd84f',
    );
  }

  // ---------------------------------------------------------------- input (per frame)
  pre(dt: number) {
    const inp = this.game.input;
    if (this.bail > 0) return;

    // Toggle Regular / Goofy (Switch) stance on D-pad Right or G (so Cross/A and Square/X push with the two feet!)
    if (inp.padPressed(PAD.RIGHT) || inp.pressed('KeyG')) {
      this.goofy = !this.goofy;
      this.game.hud.toast(
        this.goofy
          ? 'Goofy / Switch stance (RS front / LS back)'
          : 'Regular stance (LS front / RS back)',
        '#7fd8ff',
      );
    }

    // Toggle Skater XL (2-stick) / Skate 3 (1-stick Flick-It) gamepad scheme on D-pad Left
    if (inp.padPressed(PAD.LEFT)) this.toggleControlScheme();

    const padDual = inp.pad.connected || inp.virtualStick.active || inp.virtualStick.rightActive;
    if (padDual) {
      this.leftStick.set(inp.pad.lx, inp.pad.ly);
      this.rightStick.set(inp.pad.rx, inp.pad.ry);
      if (this.controlScheme === 'skate3') {
        this.stick.copy(this.rightStick);
        this.updateSkate3FlickIt(dt);
      } else {
        this.stick.copy(this.backFootStick);
        this.updateDualStick(dt);
      }
    } else {
      // Mouse + keyboard fallback: RMB + flick mouse drives the back/front sticks smoothly
      const usingMouse = inp.mouseDown(2);
      if (usingMouse) {
        this.stick.x += inp.mouseDX * 0.022;
        this.stick.y += inp.mouseDY * 0.022;
        this.stick.multiplyScalar(Math.exp(-4.5 * dt));
        if (this.stick.length() > 1) this.stick.normalize();
        this.rightStick.copy(this.stick);
        this.leftStick.set(this.stick.x * 0.6, Math.min(0, this.stick.y));
        this.recogniseMouse(dt);
      } else {
        this.stick.multiplyScalar(Math.exp(-14 * dt));
        this.leftStick.multiplyScalar(Math.exp(-14 * dt));
        this.rightStick.multiplyScalar(Math.exp(-14 * dt));
        this.mouseGesture = 'idle';
      }
      this.game.cam.mouseLook(inp, this.game.time, !usingMouse, dt, false);
    }

    // Record stick trails for HUD widget
    this.leftTrail.push(this.leftStick.clone());
    this.rightTrail.push(this.rightStick.clone());
    this.stickTrail.push(this.stick.clone());
    if (this.leftTrail.length > 20) this.leftTrail.shift();
    if (this.rightTrail.length > 20) this.rightTrail.shift();
    if (this.stickTrail.length > 20) this.stickTrail.shift();

    // Keyboard trick shortcuts (accessible on ground/grind, plus mid-air Late flips & Hospital Flip!)
    this.handleKeyboardTricks();

    // Mid-air 12-grab selection, Hospital Flip reversal, Late tricks & manual catch
    if (!this.grounded && !this.grind) {
      this.updateAirActions();
    } else {
      this.grab = 'none';
    }
  }

  private handleKeyboardTricks() {
    const inp = this.game.input;
    const flipSign = this.goofy ? -1 : 1;
    const kbNollie = inp.down('ShiftLeft') || inp.down('ShiftRight');

    // Mid-air keyboard gestures (Hospital Flip reversal & Late tricks after > 0.22 s air!)
    if (!this.grounded && !this.grind) {
      if (
        this.trick &&
        this.trick.kind === 'kickflip' &&
        this.trick.flips === 1 &&
        !this.trick.caught &&
        this.trick.t > 0.06 &&
        this.trick.t < 0.34 &&
        inp.pressed('KeyE')
      ) {
        this.convertToHospitalFlip();
        return;
      }
      if (this.airT > 0.22 && !this.lateDone && !this.isHoldingGrabInput() && (!this.trick || this.trick.isOllie)) {
        if (inp.pressed('KeyQ')) { this.startLateTrick('lateKick'); return; }
        if (inp.pressed('KeyE')) { this.startLateTrick('lateHeel'); return; }
        if (inp.pressed('KeyO')) { this.startLateTrick('lateShuv', -flipSign); return; }
      }
      return;
    }

    // Ground / Grind keyboard trick catalog
    if (inp.pressed('Space')) {
      this.queuePop({ kind: 'ollie', baseName: 'Ollie', roll: 0, shove: 0, dur: 0, pts: 100, nollie: kbNollie });
    }
    if (inp.pressed('KeyQ')) {
      this.queuePop({
        kind: 'kickflip', baseName: 'Kickflip',
        roll: flipSign * Math.PI * 2, shove: 0, dur: FLIP_SINGLE_DUR, pts: 300,
        nollie: kbNollie, isKick: true, continuousFlip: true,
      });
    }
    if (inp.pressed('KeyE')) {
      this.queuePop({
        kind: 'heelflip', baseName: 'Heelflip',
        roll: -flipSign * Math.PI * 2, shove: 0, dur: FLIP_SINGLE_DUR, pts: 300,
        nollie: kbNollie, isKick: false, continuousFlip: true,
      });
    }
    if (inp.pressed('KeyR')) {
      this.queuePop({
        kind: 'treflip', baseName: '360 Flip',
        roll: flipSign * Math.PI * 2, shove: flipSign * Math.PI * 2, dur: 0.56, pts: 550,
        nollie: kbNollie, isKick: true,
      });
    }
    if (inp.pressed('KeyT')) {
      this.queuePop({
        kind: 'hardflip', baseName: 'Hardflip',
        roll: flipSign * Math.PI * 2, shove: -flipSign * Math.PI,
        pitch: kbNollie ? 1.05 : -1.05, dur: 0.50, pts: 480,
        nollie: kbNollie, isKick: true,
      });
    }
    if (inp.pressed('KeyY')) {
      this.queuePop({
        kind: 'impossible', baseName: 'Impossible',
        roll: 0, shove: 0, pitch: 0,
        pitchSpin: kbNollie ? Math.PI * 2 : -Math.PI * 2, dur: 0.54, pts: 520,
        nollie: kbNollie,
      });
    }
    if (inp.pressed('KeyU')) {
      this.queuePop({
        kind: 'dolphin', baseName: 'Dolphin Flip',
        roll: flipSign * Math.PI, shove: 0, pitch: 0,
        pitchSpin: kbNollie ? -Math.PI : Math.PI, dur: 0.50, pts: 500,
        nollie: kbNollie, isKick: true,
      });
    }
    if (inp.pressed('KeyI')) {
      this.queuePop({
        kind: 'laser', baseName: 'Laser Flip',
        roll: -flipSign * Math.PI * 2, shove: -flipSign * Math.PI * 2, dur: 0.56, pts: 580,
        nollie: kbNollie, isKick: false,
      });
    }
    if (inp.pressed('KeyO')) {
      this.queuePop({
        kind: 'varialKick', baseName: 'Varial Kickflip',
        roll: flipSign * Math.PI * 2, shove: flipSign * Math.PI, dur: 0.48, pts: 400,
        nollie: kbNollie, isKick: true,
      });
    }
    if (inp.pressed('KeyP')) {
      this.queuePop({
        kind: 'inwardHeel', baseName: 'Inward Heelflip',
        roll: -flipSign * Math.PI * 2, shove: flipSign * Math.PI,
        pitch: kbNollie ? 1.05 : -1.05, dur: 0.50, pts: 480,
        nollie: kbNollie, isKick: false,
      });
    }
  }

  /** Select active grab from Skater XL 12-grab catalog (Gamepad LB/RB + sticks or Keyboard Z/C/V + WASD). */
  private selectGrabInput(): GrabType {
    const inp = this.game.input;
    const s3 = this.controlScheme === 'skate3';
    const lb = inp.pad.connected && (inp.padDown(PAD.LB) || (s3 && inp.pad.lt > 0.45));
    const rb = inp.pad.connected && (inp.padDown(PAD.RB) || (s3 && inp.pad.rt > 0.45));
    const toeSign = this.goofy ? -1 : 1; // +x = toe-side in Regular, -x = toe-side in Goofy
    const TH = 0.36;

    if (lb && rb) {
      const front = s3 ? this.rightStick : this.frontFootStick;
      const back = s3 ? this.leftStick : this.backFootStick;
      if (front.y < -TH || back.y < -TH) return 'rocket';
      return 'cannonball';
    }
    if (lb) {
      const f = s3 ? (Math.hypot(this.rightStick.x, this.rightStick.y) > TH ? this.rightStick : this.leftStick) : this.frontFootStick;
      if (Math.hypot(f.x, f.y) > TH) {
        if (Math.abs(f.y) >= Math.abs(f.x)) {
          return f.y < 0 ? 'nosegrab' : 'japan';
        }
        return f.x * toeSign > 0 ? 'mute' : 'method';
      }
      return 'melon';
    }
    if (rb) {
      const b = s3 ? (Math.hypot(this.rightStick.x, this.rightStick.y) > TH ? this.rightStick : this.leftStick) : this.backFootStick;
      if (Math.hypot(b.x, b.y) > TH) {
        if (Math.abs(b.y) >= Math.abs(b.x)) {
          return b.y > 0 ? 'tailgrab' : 'benihana';
        }
        return b.x * toeSign < 0 ? 'stalefish' : 'christ';
      }
      return 'indy';
    }

    // Keyboard grab shortcuts: Z (front-hand), C (back-hand), V or Z+C (two-hand)
    const kz = inp.down('KeyZ');
    const kc = inp.down('KeyC');
    const kv = inp.down('KeyV');
    if (kv || (kz && kc)) {
      return inp.down('KeyW') ? 'rocket' : 'cannonball';
    }
    if (kz) {
      if (inp.down('KeyW')) return 'nosegrab';
      if (inp.down('KeyA')) return 'method';
      if (inp.down('KeyD')) return 'mute';
      if (inp.down('KeyS')) return 'japan';
      return 'melon';
    }
    if (kc) {
      if (inp.down('KeyS')) return 'tailgrab';
      if (inp.down('KeyA')) return 'stalefish';
      if (inp.down('KeyW')) return 'benihana';
      if (inp.down('KeyD')) return 'christ';
      return 'indy';
    }
    return 'none';
  }

  private updateAirActions() {
    const inp = this.game.input;
    const wantGrab = this.selectGrabInput();

    if (wantGrab !== 'none') {
      // Wait until an active flip is mostly rotated before snatching the board into a grab
      if (this.trick && !this.trick.caught && this.trick.dur > 0) {
        if (this.trick.t >= this.trick.dur * 0.72 || Math.abs(this.boardRoll) >= Math.PI * 1.45) {
          this.catchTrick();
          this.grab = wantGrab;
        } else {
          this.grab = 'none';
        }
      } else {
        this.grab = wantGrab;
      }
    } else {
      this.grab = 'none';
    }

    // Manual early catch on R3 click (also stops continuous multi-flip immediately!)
    if (this.trick && !this.trick.caught && inp.padPressed(PAD.R3)) {
      const minReady = this.trick.continuousFlip
        ? Math.abs(this.boardRoll) >= Math.PI * 1.4
        : this.trick.t > this.trick.dur * 0.70;
      if (minReady) this.catchTrick();
    }
  }

  /** True Skater XL dual-stick trick recognition (ground load/pop + mid-air Hospital & Late tricks). */
  private updateDualStick(dt: number) {
    const front = this.frontFootStick;
    const back = this.backFootStick;
    const flipSign = this.goofy ? -1 : 1; // +1 regular, -1 goofy

    // Brief post-pop window (0.15 s) right after an Ollie/Nollie to catch simultaneous release + flick
    if (this.flickWindow > 0) {
      this.flickWindow -= dt;
      if (this.trick && this.trick.isOllie) {
        const nollie = this.trick.nollie;
        const flickStick = nollie ? back : front;
        const popStick = nollie ? front : back;

        // 1. Straight vertical front-foot flick UP -> Dolphin / Forward Flip!
        if ((!nollie && front.y < -0.55 && Math.abs(front.x) < 0.42) || (nollie && back.y > 0.55 && Math.abs(back.x) < 0.42)) {
          this.upgradePopTrick({
            kind: 'dolphin', baseName: 'Dolphin Flip',
            roll: flipSign * Math.PI, shove: 0, pitch: 0,
            pitchSpin: nollie ? -Math.PI : Math.PI, dur: 0.50, pts: 500,
            nollie, isKick: true,
          });
          this.flickWindow = 0;
        } else if (
          // 2. Straight down-then-up vertical scoop on pop foot -> Impossible!
          (!nollie && popStick.y < -0.52 && Math.abs(popStick.x) < 0.40) ||
          (nollie && popStick.y > 0.52 && Math.abs(popStick.x) < 0.40)
        ) {
          this.upgradePopTrick({
            kind: 'impossible', baseName: 'Impossible',
            roll: 0, shove: 0, pitch: 0,
            pitchSpin: nollie ? Math.PI * 2 : -Math.PI * 2, dur: 0.54, pts: 520,
            nollie,
          });
          this.flickWindow = 0;
        } else if (Math.abs(flickStick.x) > 0.46) {
          // 3. Sideways flick -> Kickflip / Heelflip (with continuous hold-to-double/triple!)
          const isKick = flickStick.x * flipSign < 0;
          this.upgradePopTrick({
            kind: isKick ? 'kickflip' : 'heelflip',
            baseName: isKick ? 'Kickflip' : 'Heelflip',
            roll: (isKick ? 1 : -1) * flipSign * Math.PI * 2,
            shove: 0,
            dur: FLIP_SINGLE_DUR,
            pts: 300,
            nollie,
            isKick,
            continuousFlip: true,
          });
          this.flickWindow = 0;
        }
      }
    }

    // Mid-air dual-stick gestures: Hospital Flip reversal & Late Kickflip / Heelflip / Shuv!
    if (!this.grounded && !this.grind) {
      this.backLoad = 0; this.frontLoad = 0; this.scoopX = 0; this.flickX = 0; this.flickY = 0;

      // Hospital Flip: flick kickflip halfway, then pull flick foot back UP or OPPOSITE!
      if (
        this.trick &&
        this.trick.kind === 'kickflip' &&
        this.trick.flips === 1 &&
        !this.trick.caught
      ) {
        const fs = this.trick.nollie ? back : front;
        if (fs.x * flipSign > -0.25) this.hospitalArmed = true;
        if (
          this.trick.t > 0.08 &&
          this.trick.t < 0.35 &&
          (fs.x * flipSign > 0.36 || (this.hospitalArmed && fs.y < -0.50 && Math.abs(fs.x) < 0.45))
        ) {
          this.convertToHospitalFlip();
          return;
        }
      }

      // Track stick neutral return after takeoff so held pop sticks don't misfire Late tricks
      if (Math.abs(front.x) < 0.28 && Math.abs(back.x) < 0.28) {
        this.airStickNeutral = true;
      }

      // Late Kickflip / Late Heelflip / Late Shuv: flick mid-air after > 0.22 s in air!
      if (
        this.airT > 0.22 &&
        this.airStickNeutral &&
        !this.lateDone &&
        !this.isHoldingGrabInput() &&
        (!this.trick || this.trick.isOllie)
      ) {
        if (Math.abs(front.x) > 0.54) {
          this.startLateTrick(front.x * flipSign < 0 ? 'lateKick' : 'lateHeel');
        } else if (Math.abs(back.x) > 0.54) {
          this.startLateTrick('lateShuv', -Math.sign(back.x));
        }
      }
      return;
    }

    // Powerslide: B button or both sticks pushed outward/opposite horizontally while rolling
    this.powersliding = this.grounded && !this.grind && this.speed > 2.5 &&
      (this.game.input.padDown(PAD.B) ||
        (Math.abs(this.leftStick.x) > 0.65 && Math.abs(this.rightStick.x) > 0.65 && this.leftStick.x * this.rightStick.x < 0));

    // ---- Load back foot (Ollie / Flip / Shuv / Combined / Impossible / Dolphin) ----
    if (back.y > 0.56) {
      this.backLoad = Math.min(1, this.backLoad + dt * 6);
      if (Math.abs(back.x) > Math.abs(this.scoopX)) this.scoopX = back.x;
      if (Math.abs(front.x) > 0.40) this.flickX = front.x;
      if (front.y < -0.50) this.flickY = Math.min(this.flickY, front.y);
    } else if (this.backLoad > 0.25 && back.y < 0.32) {
      // POP! Classify trick from back-foot scoop + front-foot flick
      const fx = Math.abs(front.x) > 0.40 ? front.x : this.flickX;
      const fy = Math.min(front.y, this.flickY);
      const backUpSnap = back.y < -0.38;
      this.fireDualTrick(false, this.scoopX, fx, fy, backUpSnap, flipSign);
      this.backLoad = 0; this.scoopX = 0; this.flickX = 0; this.flickY = 0;
    } else if (back.y <= 0.56) {
      this.backLoad = Math.max(0, this.backLoad - dt * 5);
      if (this.backLoad === 0) { this.scoopX = 0; this.flickX = 0; this.flickY = 0; }
    }

    // ---- Load front foot (Nollie / Nollie Flips) ----
    if (front.y < -0.56 && this.backLoad < 0.15) {
      this.frontLoad = Math.min(1, this.frontLoad + dt * 6);
      if (Math.abs(front.x) > Math.abs(this.scoopX)) this.scoopX = front.x;
      if (Math.abs(back.x) > 0.40) this.flickX = back.x;
      if (back.y > 0.50) this.flickY = Math.max(this.flickY, back.y);
    } else if (this.frontLoad > 0.25 && front.y > -0.32) {
      const fx = Math.abs(back.x) > 0.40 ? back.x : this.flickX;
      const fy = Math.max(back.y, this.flickY);
      const frontDownSnap = front.y > 0.38;
      this.fireDualTrick(true, this.scoopX, fx, fy, frontDownSnap, flipSign);
      this.frontLoad = 0; this.scoopX = 0; this.flickX = 0; this.flickY = 0;
    } else if (front.y >= -0.56) {
      this.frontLoad = Math.max(0, this.frontLoad - dt * 5);
    }

    // ---- Manuals (gentle halfway balance while rolling, not loaded for pop) ----
    if (this.grounded && !this.grind && !this.powersliding && this.speed > 1.0 && this.backLoad < 0.2 && this.frontLoad < 0.2) {
      if (back.y > 0.2 && back.y <= 0.54 && Math.abs(front.y) < 0.25) {
        if (this.manual !== 'manual') { this.manual = 'manual'; this.manualPts = 0; }
      } else if (front.y < -0.2 && front.y >= -0.54 && Math.abs(back.y) < 0.25) {
        if (this.manual !== 'nose') { this.manual = 'nose'; this.manualPts = 0; }
      } else {
        this.endManual(true);
      }
    } else if (this.manual !== 'none') {
      this.endManual(this.grounded);
    }
  }

  /** Skate 3 1-stick Flick-It mode on Right Stick (toggled via D-pad Left). */
  private updateSkate3FlickIt(dt: number) {
    const rs = this.rightStick;
    const flipSign = this.goofy ? -1 : 1;

    if (!this.grounded && !this.grind) {
      this.backLoad = 0; this.frontLoad = 0;
      if (
        this.trick &&
        this.trick.kind === 'kickflip' &&
        this.trick.flips === 1 &&
        !this.trick.caught &&
        this.trick.t > 0.08 &&
        this.trick.t < 0.35 &&
        rs.x * flipSign > 0.36
      ) {
        this.convertToHospitalFlip();
        return;
      }
      if (Math.abs(rs.x) < 0.28) this.airStickNeutral = true;
      if (
        this.airT > 0.22 &&
        this.airStickNeutral &&
        !this.lateDone &&
        !this.isHoldingGrabInput() &&
        (!this.trick || this.trick.isOllie)
      ) {
        if (Math.abs(rs.x) > 0.54 && rs.y < -0.15) {
          this.startLateTrick(rs.x * flipSign < 0 ? 'lateKick' : 'lateHeel');
        } else if (Math.abs(rs.x) > 0.62) {
          this.startLateTrick('lateShuv', -Math.sign(rs.x));
        }
      }
      return;
    }

    this.powersliding = this.grounded && !this.grind && this.speed > 2.5 && this.game.input.padDown(PAD.B);

    if (rs.y > 0.58) {
      this.backLoad = Math.min(1, this.backLoad + dt * 6);
      if (Math.abs(rs.x) > Math.abs(this.scoopX)) this.scoopX = rs.x;
    } else if (this.backLoad > 0.22 && rs.y < 0.15) {
      const flickUp = rs.y < -0.45;
      const fx = flickUp ? rs.x : 0;
      this.fireDualTrick(false, Math.abs(this.scoopX) > 0.38 ? this.scoopX : 0, fx, flickUp && Math.abs(rs.x) < 0.28 && this.backLoad > 0.78 ? -0.65 : 0, false, flipSign);
      this.backLoad = 0; this.scoopX = 0;
    } else if (rs.y <= 0.58) {
      this.backLoad = Math.max(0, this.backLoad - dt * 5);
      if (this.backLoad === 0) this.scoopX = 0;
    }

    if (rs.y < -0.58 && this.backLoad < 0.15) {
      this.frontLoad = Math.min(1, this.frontLoad + dt * 6);
      if (Math.abs(rs.x) > Math.abs(this.scoopX)) this.scoopX = rs.x;
    } else if (this.frontLoad > 0.22 && rs.y > -0.15) {
      const flickDown = rs.y > 0.45;
      this.fireDualTrick(true, Math.abs(this.scoopX) > 0.38 ? this.scoopX : 0, flickDown ? rs.x : 0, 0, false, flipSign);
      this.frontLoad = 0; this.scoopX = 0;
    } else if (rs.y >= -0.58) {
      this.frontLoad = Math.max(0, this.frontLoad - dt * 5);
    }

    if (this.grounded && !this.grind && !this.powersliding && this.speed > 1.0 && this.backLoad < 0.2 && this.frontLoad < 0.2) {
      if (rs.y > 0.22 && rs.y <= 0.54 && Math.abs(rs.x) < 0.3) {
        if (this.manual !== 'manual') { this.manual = 'manual'; this.manualPts = 0; }
      } else if (rs.y < -0.22 && rs.y >= -0.54 && Math.abs(rs.x) < 0.3) {
        if (this.manual !== 'nose') { this.manual = 'nose'; this.manualPts = 0; }
      } else {
        this.endManual(true);
      }
    } else if (this.manual !== 'none') {
      this.endManual(this.grounded);
    }
  }

  private endManual(bank: boolean) {
    if (this.manual === 'none') return;
    if (this.manualPts > 40) {
      const label = this.fakie
        ? (this.manual === 'manual' ? 'Fakie Manual' : 'Fakie Nose Manual')
        : (this.manual === 'manual' ? 'Manual' : 'Nose Manual');
      this.pushLineItem(label, Math.round(this.manualPts));
      if (bank && this.grounded) this.bankLine();
    }
    this.manual = 'none';
    this.manualPts = 0;
  }

  private fireDualTrick(
    nollie: boolean,
    scoopX: number,
    flickX: number,
    flickY: number,
    verticalWrapSnap: boolean,
    flipSign: number,
  ) {
    const hasFlip = Math.abs(flickX) > 0.40;
    const isKick = flickX * flipSign < 0;
    const hasScoop = Math.abs(scoopX) > 0.35;
    const bigScoop = Math.abs(scoopX) > 0.70;
    const scoopDir = Math.sign(scoopX); // negative = BS scoop (in regular)
    const dolphinFlick = !hasFlip && !hasScoop && ((!nollie && flickY < -0.55) || (nollie && flickY > 0.55));

    if (dolphinFlick) {
      this.queuePop({
        kind: 'dolphin', baseName: 'Dolphin Flip',
        roll: flipSign * Math.PI, shove: 0, pitch: 0,
        pitchSpin: nollie ? -Math.PI : Math.PI, dur: 0.36, pts: 500,
        nollie, isKick: true,
      });
      return;
    }

    if (!hasFlip && !hasScoop && verticalWrapSnap) {
      this.queuePop({
        kind: 'impossible', baseName: 'Impossible',
        roll: 0, shove: 0, pitch: 0,
        pitchSpin: nollie ? Math.PI * 2 : -Math.PI * 2, dur: 0.38, pts: 520,
        nollie,
      });
      return;
    }

    if (hasFlip && hasScoop) {
      const sameDir = (isKick && scoopDir * flipSign < 0) || (!isKick && scoopDir * flipSign > 0);
      const roll = (isKick ? 1 : -1) * flipSign * Math.PI * 2;
      if (sameDir && bigScoop) {
        this.queuePop({
          kind: isKick ? 'treflip' : 'laser',
          baseName: isKick ? '360 Flip' : 'Laser Flip',
          roll, shove: -scoopDir * Math.PI * 2,
          dur: 0.38, pts: isKick ? 550 : 580,
          nollie, isKick,
        });
      } else if (sameDir) {
        this.queuePop({
          kind: isKick ? 'varialKick' : 'varialHeel',
          baseName: isKick ? 'Varial Kickflip' : 'Varial Heelflip',
          roll, shove: -scoopDir * Math.PI,
          dur: 0.34, pts: 400,
          nollie, isKick,
        });
      } else if (bigScoop) {
        // Opposite deep scoop + flip -> 360 Hardflip / 360 Inward Heelflip (tilted vertical pitch!)
        this.queuePop({
          kind: isKick ? 'hardflip360' : 'inwardHeel360',
          baseName: isKick ? '360 Hardflip' : '360 Inward Heelflip',
          roll, shove: -scoopDir * Math.PI * 2,
          pitch: nollie ? 0.98 : -0.98,
          dur: 0.42, pts: 650,
          nollie, isKick,
        });
      } else {
        // Opposite 180 scoop + flip -> Hardflip / Inward Heelflip (tilted vertical pitch!)
        this.queuePop({
          kind: isKick ? 'hardflip' : 'inwardHeel',
          baseName: isKick ? 'Hardflip' : 'Inward Heelflip',
          roll, shove: -scoopDir * Math.PI,
          pitch: nollie ? 1.05 : -1.05,
          dur: 0.36, pts: 480,
          nollie, isKick,
        });
      }
    } else if (hasFlip) {
      const roll = (isKick ? 1 : -1) * flipSign * Math.PI * 2;
      this.queuePop({
        kind: isKick ? 'kickflip' : 'heelflip',
        baseName: isKick ? 'Kickflip' : 'Heelflip',
        roll, shove: 0,
        dur: FLIP_SINGLE_DUR, pts: 300,
        nollie, isKick, continuousFlip: true,
      });
    } else if (hasScoop) {
      const turns = bigScoop ? Math.PI * 2 : Math.PI;
      const side = scoopDir * flipSign < 0 ? 'BS ' : 'FS ';
      this.queuePop({
        kind: bigScoop ? 'shuv360' : 'shuv',
        baseName: side + (bigScoop ? '360 Shuv' : 'Pop Shove-it'),
        roll: 0, shove: -scoopDir * turns,
        dur: bigScoop ? 0.36 : 0.30, pts: bigScoop ? 420 : 260,
        nollie,
      });
    } else {
      this.queuePop({ kind: 'ollie', baseName: 'Ollie', roll: 0, shove: 0, dur: 0, pts: 100, nollie });
      this.flickWindow = 0.13;
    }
  }

  private convertToHospitalFlip() {
    if (!this.trick) return;
    const flipSign = this.goofy ? -1 : 1;
    // Hospital Flip: half kickflip wraps onto front foot, then pulls back reversing the half-flip + 180 FS shuv!
    this.trick.kind = 'hospital';
    this.trick.baseName = 'Hospital Flip';
    this.trick.name = this.formatTrickName(this.trick.prefix, 'Hospital Flip');
    this.trick.continuousFlip = false;
    this.trick.roll = 0; // returns to 0 after peaking at +/-pi halfway
    this.trick.shove = -flipSign * Math.PI;
    this.trick.pitch = this.trick.nollie ? 0.62 : -0.62;
    this.trick.dur = Math.max(0.52, this.trick.t + 0.30);
    this.trick.pts = 540 + this.trick.prefixBonus;
    this.game.input.rumble(35, 0.25, 0.15);
  }

  private startLateTrick(kind: 'lateKick' | 'lateHeel' | 'lateShuv', shuvSign = 1) {
    const flipSign = this.goofy ? -1 : 1;
    this.lateDone = true;
    this.flickWindow = 0;
    const { prefix, bonus } = this.popPrefix
      ? { prefix: this.popPrefix, bonus: 50 }
      : this.computeStancePrefix(this.popNollie);
    const baseName =
      kind === 'lateKick' ? 'Late Kickflip' :
      kind === 'lateHeel' ? 'Late Heelflip' :
      'Late Shuv';
    const roll =
      kind === 'lateKick' ? flipSign * Math.PI * 2 :
      kind === 'lateHeel' ? -flipSign * Math.PI * 2 :
      0;
    const shove = kind === 'lateShuv' ? shuvSign * Math.PI : 0;
    const dur = kind === 'lateShuv' ? 0.25 : 0.27;
    const pts = (kind === 'lateShuv' ? 380 : 430) + bonus;

    this.trick = {
      name: this.formatTrickName(prefix, baseName),
      roll,
      shove,
      pitch: -0.22,
      pitchSpin: 0,
      rollRate: roll !== 0 ? Math.sign(roll) * (Math.PI * 2 / dur) : 0,
      t: 0,
      dur,
      pts,
      caught: false,
      kind,
      baseName,
      prefix,
      prefixBonus: bonus,
      flips: roll !== 0 ? 1 : 0,
      isKick: kind === 'lateKick',
      nollie: this.popNollie,
      isOllie: false,
      continuousFlip: false,
    };
    this.boardRoll = 0;
    this.boardShove = 0;
    this.game.audio.pop();
    this.game.input.rumble(40, 0.28, 0.18);
  }

  private recogniseMouse(_dt: number) {
    const s = this.stick;
    const flipSign = this.goofy ? -1 : 1;

    // Mid-air mouse gestures: Hospital Flip & Late flips!
    if (!this.grounded && !this.grind) {
      if (
        this.trick &&
        this.trick.kind === 'kickflip' &&
        this.trick.flips === 1 &&
        !this.trick.caught &&
        this.trick.t > 0.08 &&
        this.trick.t < 0.35 &&
        s.x * flipSign > 0.38
      ) {
        this.convertToHospitalFlip();
        this.mouseGesture = 'idle';
        return;
      }
      if (this.airT > 0.22 && !this.lateDone && !this.isHoldingGrabInput() && (!this.trick || this.trick.isOllie)) {
        if (Math.abs(s.x) > 0.56 && s.y < -0.15) {
          this.startLateTrick(s.x * flipSign < 0 ? 'lateKick' : 'lateHeel');
          this.mouseGesture = 'idle';
        } else if (Math.abs(s.x) > 0.68) {
          this.startLateTrick('lateShuv', -Math.sign(s.x));
          this.mouseGesture = 'idle';
        }
      }
      return;
    }

    switch (this.mouseGesture) {
      case 'idle':
        if (s.y > 0.58) this.mouseGesture = 'loaded';
        else if (s.y < -0.58) this.mouseGesture = 'nollie';
        break;
      case 'loaded':
        if (s.y < -0.42) {
          if (s.x * flipSign < -0.38) {
            this.queuePop({
              kind: 'kickflip', baseName: 'Kickflip',
              roll: flipSign * Math.PI * 2, shove: 0, dur: FLIP_SINGLE_DUR, pts: 300,
              isKick: true, continuousFlip: true,
            });
          } else if (s.x * flipSign > 0.38) {
            this.queuePop({
              kind: 'heelflip', baseName: 'Heelflip',
              roll: -flipSign * Math.PI * 2, shove: 0, dur: FLIP_SINGLE_DUR, pts: 300,
              isKick: false, continuousFlip: true,
            });
          } else {
            this.queuePop({ kind: 'ollie', baseName: 'Ollie', roll: 0, shove: 0, dur: 0, pts: 100 });
          }
          this.mouseGesture = 'idle';
        } else if (Math.abs(s.x) > 0.72 && s.y < 0.45) {
          const isBS = s.x * flipSign < 0;
          this.queuePop({
            kind: 'shuv',
            baseName: isBS ? 'BS Pop Shove-it' : 'FS Pop Shove-it',
            roll: 0, shove: -Math.sign(s.x) * Math.PI, dur: 0.42, pts: 260,
          });
          this.mouseGesture = 'idle';
        }
        break;
      case 'nollie':
        if (s.y > 0.42) {
          if (s.x * flipSign < -0.38) {
            this.queuePop({
              kind: 'kickflip', baseName: 'Kickflip',
              roll: flipSign * Math.PI * 2, shove: 0, dur: FLIP_SINGLE_DUR, pts: 300,
              nollie: true, isKick: true, continuousFlip: true,
            });
          } else if (s.x * flipSign > 0.38) {
            this.queuePop({
              kind: 'heelflip', baseName: 'Heelflip',
              roll: -flipSign * Math.PI * 2, shove: 0, dur: FLIP_SINGLE_DUR, pts: 300,
              nollie: true, isKick: false, continuousFlip: true,
            });
          } else {
            this.queuePop({ kind: 'ollie', baseName: 'Ollie', roll: 0, shove: 0, dur: 0, pts: 100, nollie: true });
          }
          this.mouseGesture = 'idle';
        }
        break;
    }
  }

  private queuePop(p: PendingPop) {
    this.pendingPop = p;
  }

  private upgradePopTrick(p: PendingPop) {
    const nollie = !!p.nollie;
    const { prefix, bonus } = this.popPrefix
      ? { prefix: this.popPrefix, bonus: this.trick?.prefixBonus ?? 0 }
      : this.computeStancePrefix(nollie);
    const pts = p.pts + bonus;
    const rollRate = p.continuousFlip && p.roll !== 0 ? Math.sign(p.roll) * FLIP_ROLL_SPEED : 0;
    this.trick = {
      name: this.formatTrickName(prefix, p.baseName),
      roll: p.roll,
      shove: p.shove,
      pitch: p.pitch ?? (nollie ? 0.38 : -0.42),
      pitchSpin: p.pitchSpin ?? 0,
      rollRate,
      t: 0,
      dur: p.dur,
      pts,
      caught: p.dur === 0,
      kind: p.kind,
      baseName: p.baseName,
      prefix,
      prefixBonus: bonus,
      flips: p.roll !== 0 ? 1 : 0,
      isKick: !!p.isKick,
      nollie,
      isOllie: p.kind === 'ollie',
      continuousFlip: !!p.continuousFlip,
    };
    this.hospitalArmed = false;
  }

  // ---------------------------------------------------------------- physics
  fixed(h: number) {
    const game = this.game, inp = game.input, phys = game.phys;
    this.landSquash = Math.max(0, this.landSquash - h * 2.8);
    this.catchPopVis = Math.max(0, this.catchPopVis - h * 5.0);

    if (this.bail > 0) {
      this.bail -= h;
      this.vel.multiplyScalar(Math.exp(-2.4 * h));
      this.vel.y -= G * h;
      this.pos.addScaledVector(this.vel, h);
      const g = phys.ground(this.pos.x, this.pos.z, this.pos.y + 1, _g);
      if (this.pos.y < g.h) { this.pos.y = g.h; this.vel.y = 0; }
      // Detached board tumbles away!
      this.bailBoardVel.y -= G * h;
      this.bailBoardPos.addScaledVector(this.bailBoardVel, h);
      const bg = phys.ground(this.bailBoardPos.x, this.bailBoardPos.z, this.bailBoardPos.y + 1, _g);
      if (this.bailBoardPos.y < bg.h) {
        this.bailBoardPos.y = bg.h;
        this.bailBoardVel.y *= -0.35;
        this.bailBoardVel.x *= 0.85; this.bailBoardVel.z *= 0.85;
      }
      if (this.bail <= 0) {
        this.vel.set(0, 0, 0);
        this.grounded = true;
        this.fakie = false;
        this.normal.set(0, 1, 0);
        this.game.player.avatar.clearShot(0.15);
      }
      return;
    }

    this.pushCD -= h; this.pushT = Math.max(0, this.pushT - h); this.grindCooldown -= h;
    const carve = this.carveInput();
    // Dual-foot pushing: Cross/A (or W) pushes with back foot; Square/X pushes with front foot!
    const pushBack = inp.down('KeyW') || inp.padDown(PAD.A);
    const pushFront = inp.padDown(PAD.X);
    const pushing = pushBack || pushFront;
    const braking = inp.down('KeyS') || inp.padDown(PAD.B) || this.powersliding;

    if (this.pendingPop) { this.pop(this.pendingPop); this.pendingPop = null; }
    if (this.grind) { this.grindStep(h); this.advanceTrick(h); return; }

    if (this.grounded) {
      const n = this.normal;
      _tmp.set(0, -G, 0);
      _tmp.addScaledVector(n, -_tmp.dot(n));
      this.vel.addScaledVector(_tmp, h);

      // Dual-foot push rhythm (A/Cross = back foot, X/Square = front foot / mongo; works in Fakie too!)
      const sp = this.vel.length();
      if (pushing && !braking && this.pushCD <= 0 && sp < 10.8) {
        if (sp < 0.45) this.fakie = false;
        this.pushFoot = pushFront && !pushBack ? 'front' : 'back';
        const pushDir = this.fakie ? -1 : 1;
        this.vel.addScaledVector(this.heading, pushDir * (sp < 1.2 ? 3.1 : 2.2));
        this.pushCD = 0.56; this.pushT = 0.44;
        inp.rumble(45, 0.18, 0.12);
      }

      // Brake / Powerslide
      if (braking) {
        this.vel.multiplyScalar(Math.exp(-3.1 * h));
        if (sp > 3.2 && Math.random() < 0.45) {
          game.fx.burst(this.pos.clone().addScaledVector(UP, 0.06), 0xd8d8d8, 2, 1.8, { life: 0.45, gravity: 0.5 });
        }
      }

      // Carve
      if (Math.abs(carve) > 0.03) {
        const rate = -carve * clamp(1.25 + sp * 0.12, 1.25, 2.75);
        _q.setFromAxisAngle(n, rate * h);
        this.vel.applyQuaternion(_q);
        this.heading.applyQuaternion(_q);
      }

      // Rolling resistance & top speed clamp
      this.vel.multiplyScalar(Math.exp(-0.045 * h));
      const s2 = this.vel.length();
      if (s2 > 24) this.vel.multiplyScalar(24 / s2);

      // Manual scoring
      if (this.manual !== 'none' && s2 > 0.8) {
        this.manualPts += 95 * h;
      }

      // Update Fakie state & align board axis with velocity (preserving tail-first Fakie travel!)
      if (s2 > 0.5) {
        _tmp.copy(this.vel).normalize();
        const dot = _tmp.dot(this.heading);
        this.fakie = dot < -0.15;
        if (dot < 0) _tmp.negate();
        this.heading.lerp(_tmp, 1 - Math.exp(-20 * h)).normalize();
      }
      this.heading.addScaledVector(n, -this.heading.dot(n)).normalize();

      const old = _tmp2.copy(this.pos);
      this.pos.addScaledVector(this.vel, h);
      this.deck.spinWheels((this.fakie ? -1 : 1) * s2 * h);

      const wallN = _c;
      if (phys.pushOut(this.pos, 0.3, 1.5, 0.3, wallN)) {
        const into = this.vel.dot(wallN);
        if (into < -7.5) { this.doBail('Slammed into a wall'); return; }
        if (into < 0) this.vel.addScaledVector(wallN, -into * 1.25);
      }
      const g = phys.ground(this.pos.x, this.pos.z, Math.max(old.y, this.pos.y) + 1.0, _g);
      const tol = 0.12 + this.vel.length() * h * 1.5;
      if (g.h - old.y > 0.38 && !g.structure) {
        this.pos.copy(old); this.vel.multiplyScalar(-0.2);
      } else if (this.pos.y <= g.h + tol) {
        this.pos.y = g.h;
        this.normal.lerp(g.normal, 1 - Math.exp(-40 * h)).normalize();
        if (g.normal.y < 0.35 && this.vel.y > 0) {
          _tmp.set(g.normal.x, 0, g.normal.z).normalize();
          const vh = this.vel.dot(_tmp);
          if (vh < 0) this.vel.addScaledVector(_tmp, -vh);
          this.pos.addScaledVector(_tmp, 0.12);
          this.launch(true);
        } else {
          this.vel.addScaledVector(this.normal, -this.vel.dot(this.normal));
        }
      } else {
        this.launch(false);
      }
      if (this.game.terrain.heightAt(this.pos.x, this.pos.z) < -0.6 && !g.structure) { this.doBail('Into the sea'); return; }
    } else {
      // Airborne
      this.airT += h;
      this.vel.y -= G * h;
      if (this.grab !== 'none') {
        this.grabT += h;
        const prevT = (this.grabTimes[this.grab] ?? 0) + h;
        this.grabTimes[this.grab] = prevT;
        if (this.scoredGrab === 'none' || prevT >= (this.grabTimes[this.scoredGrab] ?? 0)) {
          this.scoredGrab = this.grab;
        }
      }
      if (this.vertAir) {
        const turn = (Math.PI * h) / Math.max(0.35, this.estimateAirTime());
        if (this.vertTurn < Math.PI) {
          const d = Math.min(turn, Math.PI - this.vertTurn);
          this.vertTurn += d;
          _q.setFromAxisAngle(UP, d);
          this.heading.applyQuaternion(_q);
        }
      }
      if (Math.abs(carve) > 0.04) {
        const r = -carve * 4.6 * h;
        this.spin += r;
        _q.setFromAxisAngle(UP, r);
        this.heading.applyQuaternion(_q);
      }
      this.heading.y *= Math.exp(-6 * h); this.heading.normalize();
      this.normal.lerp(UP, 1 - Math.exp(-5 * h)).normalize();
      const oldY = this.pos.y;
      this.pos.addScaledVector(this.vel, h);
      phys.pushOut(this.pos, 0.3, 1.5, 0.3, _c);
      if (this.tryStartGrind()) return;
      const g = phys.ground(this.pos.x, this.pos.z, Math.max(oldY, this.pos.y) + 0.4, _g);
      if (this.pos.y <= g.h && this.vel.y <= 0) this.land(g.h, g.normal);
      if (this.pos.y < -2) { this.doBail('Into the sea'); return; }
    }
    this.advanceTrick(h);
  }

  private estimateAirTime() { return Math.max(0.3, (2 * Math.max(this.vel.y, 0.1)) / G + 0.1); }

  private isHoldingFlipInput(tr: Trick): boolean {
    const inp = this.game.input;
    const flipSign = this.goofy ? -1 : 1;
    if (tr.isKick && inp.down('KeyQ')) return true;
    if (!tr.isKick && inp.down('KeyE')) return true;
    if (inp.pad.connected) {
      const fs = this.controlScheme === 'skate3' ? this.rightStick : (tr.nollie ? this.backFootStick : this.frontFootStick);
      if (tr.isKick && fs.x * flipSign < -0.44) return true;
      if (!tr.isKick && fs.x * flipSign > 0.44) return true;
    }
    return false;
  }

  private setMultiFlipCount(tr: Trick, flips: number) {
    const clamped = clamp(flips, 1, 3);
    tr.flips = clamped;
    const rollSign = Math.sign(tr.rollRate || tr.roll || 1);
    tr.roll = rollSign * clamped * Math.PI * 2;
    tr.dur = clamped * FLIP_SINGLE_DUR;
    const word = tr.isKick ? 'Kickflip' : 'Heelflip';
    tr.baseName = clamped === 1 ? word : clamped === 2 ? `Double ${word}` : `Triple ${word}`;
    tr.name = this.formatTrickName(tr.prefix, tr.baseName);
    const basePts = clamped === 1 ? 300 : clamped === 2 ? 520 : 800;
    tr.pts = basePts + tr.prefixBonus;
  }

  private catchTrick() {
    if (!this.trick || this.trick.caught) return;
    const tr = this.trick;
    if (tr.continuousFlip) {
      const done = clamp(Math.max(1, Math.round(Math.abs(this.boardRoll) / (Math.PI * 2))), 1, 3);
      this.setMultiFlipCount(tr, done);
    }
    tr.caught = true;
    if (tr.kind === 'dolphin') {
      // rotX(+/-pi) * rotZ(+/-pi) === rotY(pi): normalize to pure 180 deg shove so subsequent grab tweaks stay un-inverted with zero visual pop
      this.boardRoll = 0;
      this.boardPitch = 0;
      this.boardShove = Math.PI;
    } else {
      this.boardRoll = Math.round(tr.roll / (Math.PI * 2)) * Math.PI * 2;
      this.boardShove = Math.round(tr.shove / Math.PI) * Math.PI;
      this.boardPitch = 0;
    }
    this.catchPopVis = 1;
    this.game.audio.catchBoard();
    this.game.input.rumble(40, 0.25, 0.15);
  }

  private advanceTrick(h: number) {
    if (!this.trick) {
      this.boardRoll = damp(this.boardRoll, 0, 14, h);
      this.boardShove = damp(this.boardShove, 0, 14, h);
      this.boardPitch = damp(this.boardPitch, 0, 12, h);
      return;
    }
    const tr = this.trick;
    tr.t += h;

    if (tr.caught) {
      this.boardPitch = damp(this.boardPitch, 0, 16, h);
      return;
    }

    // Skater XL real-time continuous flip rotation while holding flick stick / Q / E!
    if (tr.continuousFlip && tr.rollRate !== 0) {
      const holding = this.isHoldingFlipInput(tr);
      this.boardRoll += tr.rollRate * h;
      const absRoll = Math.abs(this.boardRoll);
      const rotCount = absRoll / (Math.PI * 2);

      if (holding && rotCount >= 0.72 && tr.flips < 2) {
        this.setMultiFlipCount(tr, 2);
      } else if (holding && rotCount >= 1.70 && tr.flips < 3) {
        this.setMultiFlipCount(tr, 3);
      }

      const targetAbs = tr.flips * Math.PI * 2;
      this.boardPitch = Math.sin(Math.min(1, rotCount) * Math.PI) * tr.pitch;

      // Keep spinning past 1st/2nd flip while held (up to Triple); catch cleanly once target flip completes!
      if ((!holding || tr.flips >= 3) && absRoll >= targetAbs) {
        this.boardRoll = Math.sign(tr.rollRate) * targetAbs;
        this.catchTrick();
      }
      return;
    }

    // Extend 360 Flip into 540 Flip when holding R or deep scoop+flick mid-air (enables Biggerflip!)
    if (tr.kind === 'treflip' && tr.t > 0.24 && tr.t < 0.42) {
      const inp = this.game.input;
      const flipSign = this.goofy ? -1 : 1;
      const padHold = inp.pad.connected && this.backFootStick.x * flipSign < -0.55;
      if (inp.down('KeyR') || padHold) {
        tr.kind = 'flip540';
        tr.baseName = '540 Flip';
        tr.name = this.formatTrickName(tr.prefix, '540 Flip');
        tr.shove = flipSign * Math.PI * 3;
        tr.dur = 0.68;
        tr.pts = 700 + tr.prefixBonus;
      }
    }

    // Hospital Flip: roll halfway upside-down onto front foot, then reverse back while whipping 180 FS shuv!
    if (tr.kind === 'hospital') {
      const p = clamp(tr.t / tr.dur, 0, 1);
      const flipSign = this.goofy ? -1 : 1;
      if (p < 0.44) {
        const u = p / 0.44;
        this.boardRoll = flipSign * Math.PI * Math.sin(u * Math.PI * 0.5);
        this.boardShove = 0;
      } else {
        const u = (p - 0.44) / 0.56;
        const ease = 0.5 - 0.5 * Math.cos(u * Math.PI);
        this.boardRoll = flipSign * Math.PI * (1 - ease);
        this.boardShove = tr.shove * ease;
      }
      this.boardPitch = Math.sin(p * Math.PI) * tr.pitch;
      if (p >= 1) this.catchTrick();
      return;
    }

    const p = tr.dur > 0 ? Math.min(1, tr.t / tr.dur) : 1;
    const ease = 1 - Math.pow(1 - p, 1.55);
    this.boardRoll = tr.roll * ease;
    this.boardShove = tr.shove * ease;
    this.boardPitch = tr.pitchSpin !== 0
      ? tr.pitchSpin * ease
      : Math.sin(p * Math.PI) * tr.pitch;

    if (tr.dur > 0 && p >= 1 && !tr.caught) {
      this.catchTrick();
    }
  }

  private pop(p: PendingPop) {
    if (this.manual !== 'none') this.endManual(false);
    const nollie = !!p.nollie;
    const { prefix, bonus } = this.computeStancePrefix(nollie);

    if (this.grind) {
      this.vel.copy(this.grind.dirV).multiplyScalar(this.grind.speed);
      this.vel.y = 5.65;
      this.grind = null; this.grindCooldown = 0.26;
      this.game.audio.grind(false);
      this.startAir();
    } else if (this.grounded) {
      // Realistic street ollie height (~0.92 m tap to ~1.16 m full crouch pop under G=20.5)
      const charge = clamp(Math.max(this.backLoad, this.frontLoad, 0.55), 0.55, 1.0);
      const pop = 5.35 + charge * 1.45;
      this.vel.addScaledVector(this.normal, pop * 0.58);
      this.vel.y += pop * 0.45;
      this.startAir();
    } else return;

    this.popPrefix = prefix;
    this.popNollie = nollie;
    const rollRate = p.continuousFlip && p.roll !== 0 ? Math.sign(p.roll) * FLIP_ROLL_SPEED : 0;
    this.trick = {
      name: this.formatTrickName(prefix, p.baseName),
      roll: p.roll,
      shove: p.shove,
      pitch: p.pitch ?? (nollie ? 0.38 : -0.42),
      pitchSpin: p.pitchSpin ?? 0,
      rollRate,
      t: 0,
      dur: p.dur,
      pts: p.pts + bonus,
      caught: p.dur === 0,
      kind: p.kind,
      baseName: p.baseName,
      prefix,
      prefixBonus: bonus,
      flips: p.roll !== 0 ? 1 : 0,
      isKick: !!p.isKick,
      nollie,
      isOllie: p.kind === 'ollie',
      continuousFlip: !!p.continuousFlip,
    };
    this.hospitalArmed = false;
    this.boardRoll = 0; this.boardShove = 0; this.boardPitch = 0;
    this.game.audio.pop();
    this.game.input.rumble(55, 0.35, 0.25);
  }

  private startAir() {
    this.grounded = false; this.airT = 0; this.spin = 0;
    this.vertAir = false; this.vertTurn = 0;
    this.grab = 'none'; this.grabT = 0; this.scoredGrab = 'none'; this.grabTimes = {};
    this.lateDone = false;
    this.airStickNeutral =
      Math.abs(this.frontFootStick.x) < 0.28 && Math.abs(this.backFootStick.x) < 0.28;
    this.popPrefix = '';
    this.popNollie = false;
  }

  private launch(vert: boolean) {
    const { prefix } = this.computeStancePrefix(false);
    this.startAir();
    this.popPrefix = prefix;
    this.vertAir = vert;
  }

  /** Validate whether an in-progress trick is caught (or close enough to stomp) on touchdown / rail lock. */
  private checkCatchOnImpact(): boolean {
    if (!this.trick || this.trick.dur <= 0 || this.trick.caught) return true;
    const tr = this.trick;
    if (tr.continuousFlip) {
      const nearest = clamp(Math.max(1, Math.round(Math.abs(this.boardRoll) / (Math.PI * 2))), 1, 3);
      const err = Math.abs(Math.abs(this.boardRoll) - nearest * Math.PI * 2);
      if (Math.abs(this.boardRoll) < Math.PI * 1.48 || err > Math.PI * 0.52) return false;
      this.setMultiFlipCount(tr, nearest);
      this.catchTrick();
      return true;
    }
    if (tr.t < tr.dur * 0.74) return false;
    this.catchTrick();
    return true;
  }

  /** Score flip trick + automatic Body-Spin Combos (BS/FS Bigspin, Bigflip, Biggerflip, Ghetto Bird) + Grabs! */
  private scoreAirTricks(includeAirBonus: boolean) {
    const flipSign = this.goofy ? -1 : 1;
    const spinSteps = Math.round(Math.abs(this.spin) / Math.PI);
    const spinDeg = spinSteps * 180;
    const spinIsFS = this.spin * flipSign > 0;
    const spinSide = spinIsFS ? 'FS' : 'BS';

    let spinConsumedByCombo = false;
    if (this.trick) {
      const tr = this.trick;
      let finalName = tr.name;
      let finalPts = tr.pts;

      if (spinDeg === 180) {
        if (tr.kind === 'hardflip' && !spinIsFS) {
          // Hardflip + BS 180 -> Ghetto Bird!
          finalName = this.formatTrickName(tr.prefix, 'Ghetto Bird');
          finalPts = 820 + tr.prefixBonus;
          spinConsumedByCombo = true;
        } else if (tr.kind === 'shuv360' || (tr.kind === 'shuv' && (tr.shove * flipSign > 0) === !spinIsFS)) {
          // 180 body + 360 shuv (or matching 180 body + 180 shuv = 360 world board rotation) -> BS/FS Bigspin!
          const shuvIsBS = tr.shove * flipSign > 0;
          const comboSide = shuvIsBS ? 'BS' : 'FS';
          finalName = this.formatTrickName(tr.prefix, `${comboSide} Bigspin`);
          finalPts = 680 + tr.prefixBonus;
          spinConsumedByCombo = true;
        } else if (tr.kind === 'treflip' && tr.flips <= 1) {
          // 180 body + 360 flip -> Bigflip!
          finalName = this.formatTrickName(tr.prefix, 'Bigflip');
          finalPts = 780 + tr.prefixBonus;
          spinConsumedByCombo = true;
        } else if (
          tr.kind === 'flip540' ||
          (tr.kind === 'treflip' && tr.flips >= 2) ||
          ((tr.kind === 'kickflip' || tr.kind === 'heelflip') && tr.flips >= 2)
        ) {
          // 180 body + 540 flip / double flip -> Biggerflip!
          finalName = this.formatTrickName(tr.prefix, 'Biggerflip');
          finalPts = 940 + tr.prefixBonus;
          spinConsumedByCombo = true;
        }
      }

      this.pushLineItem(finalName, finalPts);
    }

    if (spinDeg >= 180 && !spinConsumedByCombo) {
      this.pushLineItem(`${spinSide} ${spinDeg}`, Math.round(spinDeg * 1.25));
    }

    // Score held grab name + hold duration!
    const grabKey = this.scoredGrab !== 'none' ? this.scoredGrab : this.grab !== 'none' ? this.grab : 'none';
    if (grabKey !== 'none' && this.grabT > 0.16) {
      const meta = GRAB_META[grabKey];
      const holdPts = Math.round(meta.basePts + this.grabT * meta.ratePts);
      this.pushLineItem(`${meta.label} (${this.grabT.toFixed(1)}s)`, holdPts);
    }

    if (includeAirBonus) {
      if (this.vertAir && this.airT > 0.5) this.pushLineItem('Vert Air', Math.round(this.airT * 160));
      else if (this.airT > 0.9) this.pushLineItem('Big Air', Math.round(this.airT * 110));
    }
  }

  private land(h: number, n: THREE.Vector3) {
    if (!this.checkCatchOnImpact()) {
      this.doBail('Didn\u2019t catch the ' + this.trick!.name);
      return;
    }

    const hv = _tmp.set(this.vel.x, 0, this.vel.z);
    const hvSq = hv.lengthSq();
    if (hvSq > 1.2) {
      hv.normalize();
      const hd = _tmp2.set(this.heading.x, 0, this.heading.z).normalize();
      if (Math.abs(hv.dot(hd)) < 0.62) { this.doBail('Landed sideways'); return; }
      // Detect rolling tail-first (Fakie) immediately on touchdown!
      this.fakie = hv.dot(hd) < -0.15;
    } else {
      // Stationary 180 spin toggles Fakie stance cleanly
      const spinSteps = Math.round(Math.abs(this.spin) / Math.PI);
      if (spinSteps % 2 === 1) this.fakie = !this.fakie;
    }

    this.scoreAirTricks(true);

    const impactVy = Math.abs(this.vel.y);
    this.pos.y = h;
    this.normal.copy(n);
    this.vel.addScaledVector(n, -this.vel.dot(n));
    this.grounded = true;
    // Deep, realistic impact crouch scaled directly by downward landing velocity (stair drops compress deeply!)
    this.landSquash = clamp(impactVy / 8.8, 0.44, 1.35);
    this.trick = null; this.boardRoll = 0; this.boardShove = 0; this.boardPitch = 0;
    this.grab = 'none'; this.grabT = 0; this.scoredGrab = 'none'; this.grabTimes = {};
    this.game.fx.burst(this.pos.clone().setY(this.pos.y + 0.05), 0xd8d2c8, Math.round(8 + impactVy * 1.1), 2.5, { life: 0.32 });
    this.game.audio.land();
    this.game.input.rumble(Math.round(55 + impactVy * 5), clamp(impactVy / 14, 0.25, 0.6), clamp(impactVy / 12, 0.3, 0.75));
    this.game.cam.shake(clamp(impactVy * 0.022, 0.04, 0.28));

    // If holding manual position on landing, chain directly into manual instead of banking!
    const back = this.backFootStick, front = this.frontFootStick;
    if (this.game.input.pad.connected && back.y > 0.2 && back.y <= 0.55) {
      this.manual = 'manual'; this.manualPts = 0;
    } else if (this.game.input.pad.connected && front.y < -0.2 && front.y >= -0.55) {
      this.manual = 'nose'; this.manualPts = 0;
    } else {
      this.bankLine();
    }
  }

  private bankLine() {
    if (!this.line.length) { this.lineScore = 0; return; }
    const pts = Math.round(this.line.reduce((a, b) => a + b.pts, 0) * (1 + 0.25 * (this.line.length - 1)));
    this.totalScore += pts;
    this.game.hud.trick(this.line.map((l) => l.name).join(' + '), pts, true);
    this.game.research.log('skate_line', { tricks: this.line.map((l) => l.name), points: pts });
    this.line = [];
    this.lineScore = 0;
  }

  private doBail(reason: string) {
    this.bail = 1.65;
    this.trick = null; this.grind = null; this.manual = 'none';
    this.grab = 'none'; this.scoredGrab = 'none'; this.grabT = 0; this.grabTimes = {};
    this.boardRoll = 0; this.boardShove = 0; this.boardPitch = 0;
    this.grounded = true;
    this.bailBoardPos.copy(this.pos).setY(this.pos.y + 0.1);
    this.bailBoardVel.copy(this.vel).multiplyScalar(1.15).add(new THREE.Vector3((Math.random() - 0.5) * 3, 2.5, (Math.random() - 0.5) * 3));
    this.bailBoardSpin.set(6, 4, 8);
    this.game.player.avatar.oneShot('Death01', { timeScale: 1.4, hold: true });
    this.game.hud.trick('Bailed \u2013 ' + reason, 0, false);
    this.line = [];
    this.lineScore = 0;
    this.game.research.log('skate_bail', { reason });
    this.game.audio.grind(false);
    this.game.audio.bail();
    this.game.cam.shake(0.5);
    this.game.input.rumble(220, 0.7, 0.9);
  }

  /** Skater XL directional grind selection from left/right foot stick placement! */
  private pickGrindStyle(railName: string): { kind: string; yawOff: number; pitchOff: number; rollOff: number } {
    const front = this.frontFootStick, back = this.backFootStick;
    if (Math.abs(front.x) > 0.45 && Math.abs(back.x) > 0.45) {
      return { kind: `Boardslide (${railName})`, yawOff: Math.PI / 2, pitchOff: 0, rollOff: 0.08 };
    }
    if (front.y < -0.38 && Math.abs(front.x) > 0.35) {
      return { kind: `Crooked Grind (${railName})`, yawOff: Math.sign(front.x) * 0.42, pitchOff: 0.24, rollOff: 0.18 };
    }
    if (back.y > 0.38 && Math.abs(back.x) > 0.35) {
      return { kind: `Smith Grind (${railName})`, yawOff: Math.sign(back.x) * 0.4, pitchOff: -0.22, rollOff: -0.18 };
    }
    if (back.y > 0.38) {
      return { kind: `5-0 Grind (${railName})`, yawOff: 0, pitchOff: -0.28, rollOff: 0 };
    }
    if (front.y < -0.38) {
      return { kind: `Nosegrind (${railName})`, yawOff: 0, pitchOff: 0.28, rollOff: 0 };
    }
    return { kind: `50-50 (${railName})`, yawOff: 0, pitchOff: 0, rollOff: 0 };
  }

  private tryStartGrind(): boolean {
    if (this.grindCooldown > 0 || this.vel.y > 1.8) return false;
    for (const r of this.game.phys.rails) {
      const { d, t } = distPointSeg3(this.pos, r.a, r.b, _c);
      if (d > 0.95) continue;
      const dy = this.pos.y - _c.y;
      const hd = Math.hypot(this.pos.x - _c.x, this.pos.z - _c.z);
      if (hd > 0.55 || dy < -0.35 || dy > 0.65) continue;
      const dirV = new THREE.Vector3().subVectors(r.b, r.a).normalize();
      const along = this.vel.dot(dirV);
      if (Math.abs(along) < 1.3) continue;
      if (!this.checkCatchOnImpact()) continue;
      const dir = Math.sign(along);
      const style = this.pickGrindStyle(r.name);
      this.grind = { rail: r, t, dir, speed: Math.max(3.2, Math.abs(along)), dirV: dirV.multiplyScalar(dir), ...style };
      this.scoreAirTricks(false);
      this.trick = null; this.boardRoll = 0; this.boardShove = 0; this.boardPitch = 0;
      this.grab = 'none'; this.grabT = 0; this.scoredGrab = 'none'; this.grabTimes = {};
      this.fakie = false;
      this.heading.copy(this.grind.dirV);
      this.pushLineItem(style.kind, 40);
      this.game.audio.grind(true);
      this.game.input.rumble(80, 0.45, 0.35);
      return true;
    }
    return false;
  }

  private grindStep(h: number) {
    const gr = this.grind!;
    const len = gr.rail.a.distanceTo(gr.rail.b);
    gr.speed = Math.max(1.4, gr.speed - (0.55 + gr.dirV.y * G) * h);
    gr.t += (gr.dir * gr.speed * h) / len;
    const last = this.line[this.line.length - 1];
    if (last) {
      last.pts += (135 * h * gr.speed) / 4;
      this.syncLineScore();
    }
    // Metallic sparks during grind!
    if (Math.random() < 0.55) {
      this.game.fx.burst(this.pos.clone().setY(this.pos.y + 0.04), 0xffd270, 2, 3.2, { life: 0.25, gravity: 9 });
    }
    if (gr.t < 0 || gr.t > 1) {
      this.vel.copy(gr.dirV).multiplyScalar(gr.speed); this.vel.y += 0.9;
      this.grind = null; this.grindCooldown = 0.35;
      this.startAir();
      this.game.audio.grind(false);
      return;
    }
    this.pos.lerpVectors(gr.rail.a, gr.rail.b, gr.t);
    this.vel.copy(gr.dirV).multiplyScalar(gr.speed);
    this.normal.set(0, 1, 0);
  }

  // ---------------------------------------------------------------- visuals (Skate 3 look + 12-Grab Avatar IK)
  frame(dt: number) {
    const av = this.game.player.avatar;
    const carve = this.carveInput();
    this.carveVisual = damp(this.carveVisual, this.grounded ? carve : 0, 10, dt);
    this.powerslideVisual = damp(this.powerslideVisual, this.powersliding ? 1 : 0, 10, dt);

    // Continuous audio
    this.game.audio.skateRoll(this.speed, this.grounded && !this.grind && this.bail <= 0, dt);
    this.game.audio.powerslide(this.powersliding && this.speed > 2 ? clamp(this.speed / 10, 0.2, 1) : 0);

    // Board basis from heading (+Z nose) + surface normal (+Y up)
    const up = this.normal;
    const fwd = _tmp.copy(this.heading).addScaledVector(up, -this.heading.dot(up)).normalize();
    const left = _tmp2.crossVectors(up, fwd).normalize();
    _m.makeBasis(left, up, fwd);
    _q.setFromRotationMatrix(_m);

    const travelDir = this.fakie && this.speed > 0.5 ? _travelDir.copy(fwd).negate() : _travelDir.copy(fwd);

    if (this.bail > 0) {
      this.deck.group.position.copy(this.bailBoardPos);
      this.deck.group.rotation.x += this.bailBoardSpin.x * dt;
      this.deck.group.rotation.y += this.bailBoardSpin.y * dt;
      this.deck.group.rotation.z += this.bailBoardSpin.z * dt;
      av.root.position.copy(this.pos);
      av.update(dt);
      av.syncMaceWinduSkin(undefined, dt);
      this.game.cam.skateCam(this.pos, travelDir, this.speed, 0, false, dt);
      return;
    }

    const flipSign = this.goofy ? -1 : 1;
    const frontSide: 'L' | 'R' = this.goofy ? 'R' : 'L';
    const backSide: 'L' | 'R' = this.goofy ? 'L' : 'R';
    // Deck local rail X coordinates: Regular rider faces -X (toe-side = -0.105, heel-side = +0.105); Goofy mirrored
    const toeDeckX = this.goofy ? 0.105 : -0.105;
    const heelDeckX = -toeDeckX;

    // ---- Tweaked board orientation & spatial offsets for all 12 Grabs ----
    let wantRoll = 0, wantPitch = 0, wantYaw = 0, wantLift = 0, wantBack = 0, wantFwd = 0;
    switch (this.grab) {
      case 'melon':
        wantRoll = 0.28 * flipSign; wantPitch = -0.16; wantLift = 0.12; wantBack = 0.04;
        break;
      case 'indy':
        wantRoll = -0.24 * flipSign; wantPitch = -0.08; wantLift = 0.12;
        break;
      case 'mute':
        wantRoll = -0.32 * flipSign; wantPitch = 0.14; wantYaw = -0.16 * flipSign; wantLift = 0.14;
        break;
      case 'stalefish':
        wantRoll = 0.36 * flipSign; wantPitch = -0.10; wantYaw = -0.22 * flipSign; wantLift = 0.14; wantBack = 0.05;
        break;
      case 'nosegrab':
        wantPitch = -0.58; wantLift = 0.16; wantFwd = -0.04;
        break;
      case 'tailgrab':
        wantPitch = 0.56; wantLift = 0.16; wantFwd = 0.04;
        break;
      case 'method':
        // Tweaked Method: board pulled up high behind shins/back with dramatic roll + pitch!
        wantRoll = 0.94 * flipSign; wantPitch = -0.34; wantYaw = 0.46 * flipSign;
        wantLift = 0.26; wantBack = 0.20;
        break;
      case 'japan':
        // Japan Air: front-hand mute grab tucked dramatically behind the back!
        wantRoll = 1.08 * flipSign; wantPitch = -0.42; wantYaw = -0.56 * flipSign;
        wantLift = 0.28; wantBack = 0.26; wantFwd = 0.08;
        break;
      case 'benihana':
        // Benihana: tail pulled to back hand while front foot bones the nose forward!
        wantRoll = -0.20 * flipSign; wantPitch = 0.40; wantYaw = 0.30 * flipSign;
        wantLift = 0.16; wantFwd = 0.06;
        break;
      case 'cannonball':
        // Cannonball: tight nose + tail two-hand tuck right under the chest!
        wantPitch = -0.06; wantLift = 0.26;
        break;
      case 'rocket':
        // Rocket Air: both hands on the nose, board pointed dramatically skyward!
        wantPitch = -1.16; wantLift = 0.20; wantFwd = 0.10;
        break;
      case 'christ':
        wantLift = 0.16;
        break;
    }

    this.grabBlend = damp(this.grabBlend, this.grab !== 'none' ? 1 : 0, 14, dt);
    this.christBlend = damp(this.christBlend, this.grab === 'christ' ? 1 : 0, 12, dt);
    this.benihanaBlend = damp(this.benihanaBlend, this.grab === 'benihana' ? 1 : 0, 13, dt);
    this.grabRollVis = damp(this.grabRollVis, wantRoll, 13, dt);
    this.grabPitchVis = damp(this.grabPitchVis, wantPitch, 13, dt);
    this.grabYawVis = damp(this.grabYawVis, wantYaw, 13, dt);
    this.grabLiftVis = damp(this.grabLiftVis, wantLift, 13, dt);
    this.grabBackVis = damp(this.grabBackVis, wantBack, 13, dt);
    this.grabFwdVis = damp(this.grabFwdVis, wantFwd, 13, dt);

    // Rider stands sideways on the board (Regular: chest faces -left; Goofy: chest faces +left)
    const stanceYaw = this.goofy ? Math.PI / 2 : -Math.PI / 2;
    av.root.quaternion.copy(_q).multiply(_q3.setFromAxisAngle(UP, stanceYaw));
    const riderFwd = _tmp3.set(0, 0, 1).applyQuaternion(av.root.quaternion).normalize();

    // Visual pitch & yaw from manual / grind / powerslide / carve / grab tweak
    const manualPitch = this.manual === 'manual' ? -0.3 : this.manual === 'nose' ? 0.3 : 0;
    const grindYaw = this.grind ? this.grind.yawOff : this.powerslideVisual * (this.goofy ? -0.85 : 0.85);
    const grindPitch = this.grind ? this.grind.pitchOff : 0;
    const grindRoll = this.grind ? this.grind.rollOff : this.carveVisual * 0.20;

    this.deck.setCarve(this.carveVisual);
    const boardQ = _q2.copy(_q)
      .multiply(_q3.setFromAxisAngle(UP, this.boardShove + grindYaw + this.grabYawVis))
      .multiply(new THREE.Quaternion().setFromAxisAngle(RIGHT, this.boardPitch + manualPitch + grindPitch + this.grabPitchVis))
      // Negate boardRoll so Kickflip spins heel-edge down (clockwise from tail in Regular) & Heelflip spins toe-edge down!
      .multiply(new THREE.Quaternion().setFromAxisAngle(FWD, -this.boardRoll + grindRoll + this.grabRollVis));

    const flipping = !!this.trick && this.trick.dur > 0 && !this.trick.caught;
    const flipArc = flipping ? Math.sin(Math.min(1, this.trick!.t / Math.max(0.25, this.trick!.dur)) * Math.PI) : 0;
    const lift = flipArc * 0.18 + (this.manual !== 'none' ? 0.04 : 0) + this.grabLiftVis;

    this.deck.group.position
      .copy(this.pos)
      .addScaledVector(up, lift)
      .addScaledVector(riderFwd, -this.grabBackVis)
      .addScaledVector(fwd, this.grabFwdVis);
    this.deck.group.quaternion.copy(boardQ);

    // Christ Air: smoothly hoist the skateboard out into the back hand at shoulder height!
    if (this.christBlend > 0.002) {
      const christPos = _c.copy(this.pos)
        .addScaledVector(up, 1.30)
        .addScaledVector(fwd, -0.74)
        .addScaledVector(riderFwd, 0.06);
      const christQ = new THREE.Quaternion().copy(_q)
        .multiply(new THREE.Quaternion().setFromAxisAngle(UP, -0.25 * flipSign))
        .multiply(new THREE.Quaternion().setFromAxisAngle(RIGHT, 0.32))
        .multiply(new THREE.Quaternion().setFromAxisAngle(FWD, 1.42 * flipSign));
      this.deck.group.position.lerp(christPos, this.christBlend);
      this.deck.group.quaternion.slerp(christQ, this.christBlend);
    }
    this.deck.group.updateMatrixWorld(true);

    // Smooth spring-damped landing impact absorption (snaps down fast on touchdown, springs back smoothly!)
    const squashRate = this.landSquash > this.landSquashVis ? 28 : 6.2;
    this.landSquashVis = damp(this.landSquashVis, this.landSquash, squashRate, dt);
    const wantSpinLead = !this.grounded ? clamp(-carve * 0.62, -0.65, 0.65) : 0;
    this.spinRateVis = damp(this.spinRateVis, wantSpinLead, 11, dt);

    // Ramp transition pumping (compresses naturally into quarter pipes & sloped banks like Skate 3!)
    const rampPump = this.grounded && !this.grind ? clamp((1 - this.normal.y) * 2.4, 0, 0.55) : 0;

    // Expressive realistic skater posture: pre-pop coil, ramp pump, mid-air knee tuck, and deep landing crouch!
    const prePopCoil = this.grounded ? Math.max(this.backLoad, this.frontLoad, Math.max(0, this.stick.y) * 0.75) : 0;
    const airKneeTuck = !this.grounded ? clamp(0.46 + Math.max(0, 1 - Math.abs(this.vel.y) / 6.5) * 0.40, 0.35, 0.88) : 0;
    const baseCrouch = clamp(
      Math.max(prePopCoil * 0.94, this.landSquashVis * 1.08, airKneeTuck, rampPump) +
      (this.grind ? 0.38 : 0) + (this.powersliding ? 0.50 : 0) + this.catchPopVis * 0.16,
      0, 1.25,
    );
    const grabExtraCrouch =
      this.grab === 'cannonball' ? 0.45 :
      this.grab === 'method' || this.grab === 'japan' ? 0.25 :
      this.grab === 'rocket' ? 0.22 :
      this.grab === 'christ' ? -0.38 : 0;
    const crouch = clamp(baseCrouch + grabExtraCrouch * this.grabBlend, 0, 1.25);

    av.play('Idle_Loop', 0.15);
    av.root.position.copy(this.pos).addScaledVector(up, 0.08 + lift * (1 - this.christBlend) * 0.35);

    const torsoPitch =
      this.grab === 'method' ? -0.16 * this.grabBlend :
      this.grab === 'christ' ? -0.10 * this.christBlend :
      this.grab === 'cannonball' ? 0.50 * this.grabBlend :
      this.grab === 'rocket' ? 0.44 * this.grabBlend :
      0.13 + crouch * 0.28 + this.landSquashVis * 0.22 + this.carveVisual * (this.goofy ? -0.22 : 0.22);
    const manualLean = this.manual === 'manual' ? 0.22 * flipSign : this.manual === 'nose' ? -0.22 * flipSign : 0;
    const grindLean = this.grind ? (this.grind.pitchOff * -0.65 * flipSign) : 0;
    const coilShiftRoll = (this.grounded ? (this.backLoad * 0.14 - this.frontLoad * 0.14) * flipSign : 0) + manualLean + grindLean;
    const torsoRoll = coilShiftRoll +
      (this.grab === 'nosegrab' ? -0.18 * flipSign * this.grabBlend :
       this.grab === 'tailgrab' || this.grab === 'benihana' ? 0.18 * flipSign * this.grabBlend : 0);

    const hipDrop = -crouch * 0.33 + (flipping ? 0.16 : 0);
    av.body.position.set(0, hipDrop, 0);
    av.body.rotation.set(torsoPitch, 0, torsoRoll);
    av.update(dt);

    // Athletic Skate 3 shoulder counter-rotation on air spins, boardslides, powerslides, and cross-body grabs!
    let extraTwistYaw = this.spinRateVis;
    let extraTwistPitch = 0;
    if (this.grind && Math.abs(this.grind.yawOff) > 0.5) {
      extraTwistYaw += -0.68 * flipSign;
      extraTwistPitch += 0.12;
    } else if (this.powerslideVisual > 0.05) {
      extraTwistYaw += -0.52 * flipSign * this.powerslideVisual;
    }
    if (this.grabBlend > 0.01) {
      let twistYaw = 0, twistPitch = 0;
      switch (this.grab) {
        case 'japan':     twistYaw = -0.52 * flipSign; twistPitch = 0.18; break;
        case 'stalefish': twistYaw = 0.46 * flipSign; twistPitch = 0.16; break;
        case 'mute':      twistYaw = -0.32 * flipSign; twistPitch = 0.14; break;
        case 'method':    twistYaw = 0.34 * flipSign; twistPitch = -0.14; break;
        case 'nosegrab':  twistYaw = -0.28 * flipSign; twistPitch = 0.22; break;
        case 'tailgrab':
        case 'benihana':  twistYaw = 0.28 * flipSign; twistPitch = 0.18; break;
        case 'rocket':    twistPitch = 0.28; break;
        case 'cannonball': twistPitch = 0.32; break;
      }
      extraTwistYaw += twistYaw * this.grabBlend;
      extraTwistPitch += twistPitch * this.grabBlend;
    }
    if (Math.abs(extraTwistYaw) > 0.01 || Math.abs(extraTwistPitch) > 0.01) {
      av.twist(extraTwistYaw, extraTwistPitch, 0);
    }

    // ---- Compute exact world positions for Left & Right feet ----
    const rawNoseW = _footFront.copy(this.deck.noseFootLocal).applyMatrix4(this.deck.group.matrixWorld);
    const rawTailW = _footBack.copy(this.deck.tailFootLocal).applyMatrix4(this.deck.group.matrixWorld);
    // If deck is caught 180 deg-swapped (e.g. Pop Shove-it / Varial / Hardflip / Dolphin), plant front foot on whichever bolts lead!
    const deckSwapped = !flipping && this.christBlend < 0.2 &&
      _c.subVectors(rawNoseW, rawTailW).dot(fwd) < 0;
    const noseW = deckSwapped ? rawTailW : rawNoseW;
    const tailW = deckSwapped ? rawNoseW : rawTailW;
    const deckEndSign = deckSwapped ? -1 : 1;
    if (flipping) {
      // Realistic directional flick & mid-air knee tuck: Kickflip kicks heel-side off nose, Heelflip kicks toe-side off nose!
      const flickPhase = Math.sin(Math.min(1, this.trick!.t / Math.max(0.22, this.trick!.dur)) * Math.PI);
      const flickSide = this.trick!.isKick ? -0.11 : 0.11;
      noseW.addScaledVector(up, 0.18 + flickPhase * 0.18).addScaledVector(fwd, flickPhase * 0.20).addScaledVector(riderFwd, flickPhase * flickSide);
      tailW.addScaledVector(up, 0.16 + flickPhase * 0.14);
    } else if (!this.grounded && this.airT < 0.12 && this.trick && !this.trick.nollie) {
      // Crisp tail-pop snap right off takeoff!
      const popSnap = 1 - this.airT / 0.12;
      tailW.addScaledVector(up, -popSnap * 0.11);
      noseW.addScaledVector(up, popSnap * 0.14);
    }

    // Outward athletic knee bend poles
    _kneeFront.copy(riderFwd).addScaledVector(fwd, 0.24).normalize();
    _kneeBack.copy(riderFwd).addScaledVector(fwd, -0.24).normalize();

    if (this.christBlend > 0.002) {
      // Christ Air: both legs hang cleanly together beneath the upright crucifix torso!
      const hangFront = _grabWorldA.copy(av.root.position).addScaledVector(up, 0.02).addScaledVector(fwd, 0.09);
      const hangBack = _grabWorldB.copy(av.root.position).addScaledVector(up, 0.02).addScaledVector(fwd, -0.09);
      noseW.lerp(hangFront, this.christBlend);
      tailW.lerp(hangBack, this.christBlend);
    }
    if (this.benihanaBlend > 0.002) {
      // Benihana: back foot kicks dramatically off the tail downward & behind!
      const kickFoot = _grabWorldB.copy(this.pos)
        .addScaledVector(fwd, -0.60)
        .addScaledVector(riderFwd, -0.34)
        .addScaledVector(up, -0.08);
      tailW.lerp(kickFoot, this.benihanaBlend);
    }

    if (this.pushT > 0 && this.grounded && !this.grind) {
      const p = 1 - this.pushT / 0.44;
      const swing = Math.sin(p * Math.PI);
      const pushTravel = this.fakie ? -1 : 1;
      const pushFootPos = _grabWorldB.copy(this.pos)
        .addScaledVector(riderFwd, 0.28)
        .addScaledVector(fwd, (0.28 - p * 0.75) * pushTravel)
        .addScaledVector(up, (1 - swing) * 0.16);
      if (this.pushFoot === 'front') {
        // Front-foot (Square / X) push: back foot stays planted on tail while front foot swings alongside!
        av.plantFoot(frontSide, pushFootPos, _kneeFront, 1);
        av.plantFoot(backSide, tailW, _kneeBack, 1);
      } else {
        // Back-foot (Cross / A) push: front foot stays planted on nose while back foot swings alongside!
        av.plantFoot(frontSide, noseW, _kneeFront, 1);
        av.plantFoot(backSide, pushFootPos, _kneeBack, 1);
      }
    } else {
      av.plantFoot(frontSide, noseW, _kneeFront, 1);
      av.plantFoot(backSide, tailW, _kneeBack, 1);
    }

    // ---- Dynamic realistic balance arms (flare outward & drop slightly to absorb landing impacts!) ----
    const sway = Math.sin(this.game.time * (this.grind || this.manual !== 'none' ? 5.5 : 2.2)) *
      (this.grind || this.manual !== 'none' ? 0.18 : 0.04);
    const armOut = 0.50 + crouch * 0.14 + this.landSquashVis * 0.16 + (this.grind || !this.grounded ? 0.16 : 0);
    const armY = 1.06 - crouch * 0.26 - this.landSquashVis * 0.12 + (!this.grounded ? 0.12 : 0);
    const armLTarget = new THREE.Vector3(armOut, armY + sway, 0.16 - this.carveVisual * 0.12);
    const armRTarget = new THREE.Vector3(-armOut, armY - sway, 0.14 + this.carveVisual * 0.12);
    // High expressive counterbalance free-arm targets during one-hand grabs
    const freeFrontLocal = new THREE.Vector3((frontSide === 'L' ? 1 : -1) * 0.68, 1.38, 0.12);
    const freeBackLocal = new THREE.Vector3((backSide === 'L' ? 1 : -1) * 0.68, 1.38, 0.08);

    const deckPointWorld = (lx: number, ly: number, lz: number, out: THREE.Vector3) =>
      out.set(lx * deckEndSign, ly, lz * deckEndSign).applyMatrix4(this.deck.group.matrixWorld);
    const frontPole = (pt: THREE.Vector3) =>
      _poleA.copy(pt).addScaledVector(up, 0.46).addScaledVector(riderFwd, -0.42).addScaledVector(fwd, 0.30);
    const backPole = (pt: THREE.Vector3) =>
      _poleB.copy(pt).addScaledVector(up, 0.46).addScaledVector(riderFwd, -0.42).addScaledVector(fwd, -0.30);

    switch (this.grab) {
      case 'melon': {
        const pt = deckPointWorld(heelDeckX, 0.095, 0.04, _grabLocalA);
        av.reachWorld(frontSide, pt, frontPole(pt), 1);
        av.reach(backSide, freeBackLocal, 0.92);
        break;
      }
      case 'indy': {
        const pt = deckPointWorld(toeDeckX, 0.095, -0.02, _grabLocalA);
        av.reachWorld(backSide, pt, backPole(pt), 1);
        av.reach(frontSide, freeFrontLocal, 0.92);
        break;
      }
      case 'mute': {
        const pt = deckPointWorld(toeDeckX, 0.095, 0.08, _grabLocalA);
        av.reachWorld(frontSide, pt, frontPole(pt), 1);
        av.reach(backSide, freeBackLocal, 0.92);
        break;
      }
      case 'stalefish': {
        const pt = deckPointWorld(heelDeckX, 0.095, -0.06, _grabLocalA);
        av.reachWorld(backSide, pt, backPole(pt), 1);
        av.reach(frontSide, freeFrontLocal, 0.92);
        break;
      }
      case 'nosegrab': {
        const pt = deckPointWorld(0, 0.125, 0.395, _grabLocalA);
        av.reachWorld(frontSide, pt, frontPole(pt), 1);
        av.reach(backSide, freeBackLocal, 0.92);
        break;
      }
      case 'tailgrab':
      case 'benihana': {
        const pt = deckPointWorld(0, 0.125, -0.395, _grabLocalA);
        av.reachWorld(backSide, pt, backPole(pt), 1);
        av.reach(frontSide, freeFrontLocal, 0.95);
        break;
      }
      case 'method': {
        const pt = deckPointWorld(heelDeckX, 0.095, 0.06, _grabLocalA);
        av.reachWorld(frontSide, pt, frontPole(pt), 1);
        av.reach(backSide, new THREE.Vector3((backSide === 'L' ? 1 : -1) * 0.62, 1.52, -0.08), 0.95);
        break;
      }
      case 'japan': {
        const pt = deckPointWorld(toeDeckX, 0.095, 0.10, _grabLocalA);
        av.reachWorld(frontSide, pt, frontPole(pt), 1);
        av.reach(backSide, new THREE.Vector3((backSide === 'L' ? 1 : -1) * 0.72, 1.44, -0.10), 0.95);
        break;
      }
      case 'christ': {
        // Back hand grips the hoisted deck rail out wide; front arm spreads wide opposite in crucifix pose!
        const pt = deckPointWorld(toeDeckX, 0.095, 0.0, _grabLocalA);
        av.reachWorld(backSide, pt, backPole(pt), 1);
        av.reach(frontSide, new THREE.Vector3((frontSide === 'L' ? 1 : -1) * 0.86, 1.36, -0.06), 1);
        break;
      }
      case 'cannonball': {
        // Both hands grab nose & tail tucked tight!
        const nosePt = deckPointWorld(0, 0.125, 0.395, _grabLocalA);
        const tailPt = deckPointWorld(0, 0.125, -0.395, _grabLocalB);
        av.reachWorld(frontSide, nosePt, frontPole(nosePt), 1);
        av.reachWorld(backSide, tailPt, backPole(tailPt), 1);
        break;
      }
      case 'rocket': {
        // Both hands wrap left/right around the skyward-pointing nose!
        const noseFront = deckPointWorld(heelDeckX * 0.62, 0.12, 0.365, _grabLocalA);
        const noseBack = deckPointWorld(toeDeckX * 0.62, 0.12, 0.365, _grabLocalB);
        av.reachWorld(frontSide, noseFront, frontPole(noseFront), 1);
        av.reachWorld(backSide, noseBack, backPole(noseBack), 1);
        break;
      }
      default: {
        av.reach('L', armLTarget, 0.85);
        av.reach('R', armRTarget, 0.85);
        break;
      }
    }

    // Turn head to look along direction of travel (looks over back shoulder when rolling Fakie!)
    const lookYaw = (this.goofy ? -1.15 : 1.15) * (this.fakie ? -1 : 1);
    const lookPitch = this.grab === 'christ' ? -0.18 : 0.06;
    av.look(lookYaw, lookPitch);
    av.syncMaceWinduSkin(undefined, dt);
    av.saber.update(dt, false, false);

    // Skate 3 dynamic low follow camera
    const cam = this.game.cam;
    if (this.game.time - cam.lastMouseTime > 0.45 && this.vel.lengthSq() > 1.2 && !this.vertAir) {
      const vy = Math.atan2(this.vel.x, this.vel.z);
      cam.yaw = dampAngle(cam.yaw, vy, 3.2, dt);
      cam.pitch = damp(cam.pitch, 0.17, 2.5, dt);
    }
    cam.skateCam(this.pos, travelDir, this.speed, this.carveVisual, !this.grounded, dt);
  }
}
