import * as THREE from 'three';
import type { Game } from '../game';
import { PAD } from '../core/input';
import { clamp, damp, dampAngle, distPointSeg3 } from '../core/math';
import { Rail } from '../world/physics';
import { SkateboardMesh } from '../entities/skateboardMesh';

/**
 * Skate 3 look & feel + Skater XL dual-stick foot controls:
 * - Gamepad: Left Stick = Left Foot, Right Stick = Right Foot, LT/RT = Carve & Air Spin,
 *   A = Push, B = Brake/Powerslide, LB/RB = Grabs in air, X = Switch Regular/Goofy stance.
 * - Pull Back Foot stick down to crouch & load, release to pop Ollie; flick Front Foot stick
 *   left/right for Kickflip/Heelflip; scoop Back Foot for Shove-it / Varial / 360 Tre Flip.
 * - Push Front Foot stick up for Nollie + Nollie flips.
 * - Hold Back/Front stick gently halfway while rolling for Manual / Nose Manual.
 * - Land on rails/ledges/coping with stick offsets for 50-50, 5-0, Nosegrind, Crooked, Smith, Boardslide!
 * - Keyboard + Mouse fallback: W push, S brake, A/D carve/spin, Space ollie, RMB+mouse flick,
 *   Q/E kickflip/heelflip.
 */
interface Trick {
  name: string;
  roll: number;    // kickflip / heelflip total rotation (rad)
  shove: number;   // shuv / tre-flip yaw rotation (rad)
  pitch: number;   // subtle nose-pop pitch (rad)
  t: number;
  dur: number;
  pts: number;
  caught: boolean;
}

interface GrindState {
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

const _g = { h: 0, normal: new THREE.Vector3(), structure: false };
const _tmp = new THREE.Vector3(), _tmp2 = new THREE.Vector3(), _c = new THREE.Vector3();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, 1), RIGHT = new THREE.Vector3(1, 0, 0);
const G = 10.6; // slightly snappy Skate-3 gravity

export class Skate {
  deck = new SkateboardMesh();
  get board() { return this.deck.group; }
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  normal = new THREE.Vector3(0, 1, 0);
  heading = new THREE.Vector3(0, 0, 1);
  grounded = true;
  goofy = false; // false = regular (left foot front, right foot back)

  private airT = 0;
  private vertAir = false;
  private vertTurn = 0;
  private spin = 0;
  trick: Trick | null = null;
  private boardRoll = 0;
  private boardShove = 0;
  private boardPitch = 0;
  private landSquash = 0;
  private carveVisual = 0;
  private powerslideVisual = 0;
  private powersliding = false;

  grind: GrindState | null = null;
  private grindCooldown = 0;
  manual: 'none' | 'manual' | 'nose' = 'none';
  private manualPts = 0;
  grab: 'none' | 'melon' | 'indy' = 'none';
  private grabT = 0;

  bail = 0;
  private bailBoardPos = new THREE.Vector3();
  private bailBoardVel = new THREE.Vector3();
  private bailBoardSpin = new THREE.Vector3();

  private pushT = 0;
  private pushCD = 0;

  // Dual-stick state (exposed for HUD dual-stick widget!)
  leftStick = new THREE.Vector2();
  rightStick = new THREE.Vector2();
  /** Legacy alias kept for compatibility / mouse flick widget */
  stick = new THREE.Vector2();
  stickTrail: THREE.Vector2[] = [];
  leftTrail: THREE.Vector2[] = [];
  rightTrail: THREE.Vector2[] = [];

  // Dual-stick gesture state machine
  private backLoad = 0;      // 0..1 crouch from back foot
  private frontLoad = 0;     // 0..1 crouch from front foot (nollie)
  private scoopX = 0;        // accumulated scoop sideways during crouch
  private flickX = 0;        // flick sideways detected near pop
  private flickWindow = 0;   // brief window right after pop to detect a late flip flick
  private mouseGesture: 'idle' | 'loaded' | 'nollie' = 'idle';
  private pendingPop: { name: string; roll: number; shove: number; dur: number; pts: number; nollie?: boolean } | null = null;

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
    this.manual = 'none'; this.grab = 'none'; this.powersliding = false;
    this.normal.set(0, 1, 0); this.line = []; this.lineScore = 0;
    this.backLoad = 0; this.frontLoad = 0; this.scoopX = 0; this.flickX = 0;
    p.avatar.saber.on = false;
    this.deck.group.visible = true;
    this.game.hud.toast(
      this.game.input.usingGamepad
        ? 'Dual-stick skating: LS/RS feet · LT/RT carve · A push · B brake'
        : 'Skateboard: W push · A/D carve · Space ollie · Q/E flips · RMB+mouse flick',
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

  private carveInput(): number {
    const inp = this.game.input;
    let c = (inp.down('KeyD') ? 1 : 0) - (inp.down('KeyA') ? 1 : 0);
    if (inp.pad.connected) {
      // Skater XL: LT turns left (-), RT turns right (+)
      const trig = inp.pad.rt - inp.pad.lt;
      if (Math.abs(trig) > 0.04) c = trig;
    }
    return clamp(c, -1, 1);
  }

  // ---------------------------------------------------------------- input (per frame)
  pre(dt: number) {
    const inp = this.game.input;
    if (this.bail > 0) return;

    // Toggle Regular / Goofy stance
    if (inp.padPressed(PAD.X) || inp.pressed('KeyG')) {
      this.goofy = !this.goofy;
      this.game.hud.toast(this.goofy ? 'Goofy stance (RS front / LS back)' : 'Regular stance (LS front / RS back)', '#7fd8ff');
    }

    const padDual = inp.pad.connected;
    if (padDual) {
      this.leftStick.set(inp.pad.lx, inp.pad.ly);
      this.rightStick.set(inp.pad.rx, inp.pad.ry);
      this.stick.copy(this.backFootStick);
      this.updateDualStick(dt);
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

    // Keyboard quick tricks (accessible alongside mouse flick)
    if (inp.pressed('Space')) this.queuePop('Ollie', 0, 0, 0, 100);
    if (inp.pressed('KeyQ')) this.queuePop('Kickflip', Math.PI * 2, 0, 0.44, 300);
    if (inp.pressed('KeyE')) this.queuePop('Heelflip', -Math.PI * 2, 0, 0.44, 300);
    if (inp.pressed('KeyR')) this.queuePop('360 Flip', Math.PI * 2, Math.PI * 2, 0.56, 550);

    // Mid-air grabs: LB (Melon) / RB (Indy) or keyboard Shift / C
    if (!this.grounded && !this.grind) {
      if (inp.padDown(PAD.LB) || inp.down('KeyZ')) this.grab = 'melon';
      else if (inp.padDown(PAD.RB) || inp.down('KeyC')) this.grab = 'indy';
      else this.grab = 'none';
      // Manual early catch on L3/R3 click
      if (this.trick && !this.trick.caught && this.trick.t > this.trick.dur * 0.72 && (inp.padPressed(PAD.L3) || inp.padPressed(PAD.R3))) {
        this.catchTrick();
      }
    } else {
      this.grab = 'none';
    }
  }

  /** True Skater XL dual-stick trick recognition. */
  private updateDualStick(dt: number) {
    const front = this.frontFootStick;
    const back = this.backFootStick;
    const flipSign = this.goofy ? -1 : 1; // +1 regular, -1 goofy

    // Late flick window right after ollie/nollie pop (0.14 s) to catch simultaneous release + flick
    if (this.flickWindow > 0) {
      this.flickWindow -= dt;
      if (this.trick && this.trick.roll === 0 && this.trick.shove === 0) {
        const fx = this.trick.name.startsWith('Nollie') ? back.x : front.x;
        if (Math.abs(fx) > 0.48) {
          const isKick = fx * flipSign < 0;
          const nollie = this.trick.name.startsWith('Nollie');
          this.trick.name = (nollie ? 'Nollie ' : '') + (isKick ? 'Kickflip' : 'Heelflip');
          this.trick.roll = (isKick ? 1 : -1) * flipSign * Math.PI * 2;
          this.trick.dur = 0.44;
          this.trick.pts = nollie ? 360 : 300;
          this.flickWindow = 0;
        }
      }
    }

    if (!this.grounded && !this.grind) {
      this.backLoad = 0; this.frontLoad = 0; this.scoopX = 0; this.flickX = 0;
      return;
    }

    // Powerslide: both sticks pushed outward/opposite horizontally while rolling
    this.powersliding = this.grounded && !this.grind && this.speed > 2.5 &&
      (this.game.input.padDown(PAD.B) || (Math.abs(this.leftStick.x) > 0.65 && Math.abs(this.rightStick.x) > 0.65 && this.leftStick.x * this.rightStick.x < 0));

    // ---- Load back foot (Ollie / Flip / Shuv / Tre) ----
    if (back.y > 0.56) {
      this.backLoad = Math.min(1, this.backLoad + dt * 6);
      if (Math.abs(back.x) > Math.abs(this.scoopX)) this.scoopX = back.x;
      if (Math.abs(front.x) > 0.42) this.flickX = front.x;
    } else if (this.backLoad > 0.25 && back.y < 0.32) {
      // POP! Classify trick from scoop (back foot X) + flick (front foot X)
      const fx = Math.abs(front.x) > 0.42 ? front.x : this.flickX;
      this.fireDualTrick(false, this.scoopX, fx, flipSign);
      this.backLoad = 0; this.scoopX = 0; this.flickX = 0;
    } else if (back.y <= 0.56) {
      this.backLoad = Math.max(0, this.backLoad - dt * 5);
      if (this.backLoad === 0) { this.scoopX = 0; this.flickX = 0; }
    }

    // ---- Load front foot (Nollie / Nollie Flips) ----
    if (front.y < -0.56 && this.backLoad < 0.15) {
      this.frontLoad = Math.min(1, this.frontLoad + dt * 6);
      if (Math.abs(front.x) > Math.abs(this.scoopX)) this.scoopX = front.x;
      if (Math.abs(back.x) > 0.42) this.flickX = back.x;
    } else if (this.frontLoad > 0.25 && front.y > -0.32) {
      const fx = Math.abs(back.x) > 0.42 ? back.x : this.flickX;
      this.fireDualTrick(true, this.scoopX, fx, flipSign);
      this.frontLoad = 0; this.scoopX = 0; this.flickX = 0;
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

  private endManual(bank: boolean) {
    if (this.manual === 'none') return;
    if (this.manualPts > 40) {
      this.line.push({ name: this.manual === 'manual' ? 'Manual' : 'Nose Manual', pts: Math.round(this.manualPts) });
      if (bank && this.grounded) this.bankLine();
    }
    this.manual = 'none';
    this.manualPts = 0;
  }

  private fireDualTrick(nollie: boolean, scoopX: number, flickX: number, flipSign: number) {
    const pre = nollie ? 'Nollie ' : '';
    const hasFlip = Math.abs(flickX) > 0.42;
    const isKick = flickX * flipSign < 0;
    const hasScoop = Math.abs(scoopX) > 0.36;
    const bigScoop = Math.abs(scoopX) > 0.72;
    const scoopDir = Math.sign(scoopX); // negative = BS scoop (in regular)

    if (hasFlip && hasScoop) {
      const sameDir = (isKick && scoopDir * flipSign < 0) || (!isKick && scoopDir * flipSign > 0);
      const roll = (isKick ? 1 : -1) * flipSign * Math.PI * 2;
      if (sameDir && bigScoop) {
        const name = pre + (isKick ? '360 Flip' : 'Laser Flip');
        this.queuePop(name, roll, -scoopDir * Math.PI * 2, 0.55, 550, nollie);
      } else if (sameDir) {
        const name = pre + (isKick ? 'Varial Kickflip' : 'Varial Heelflip');
        this.queuePop(name, roll, -scoopDir * Math.PI, 0.48, 400, nollie);
      } else {
        const name = pre + (isKick ? 'Hardflip' : 'Inward Heelflip');
        this.queuePop(name, roll, -scoopDir * Math.PI, 0.5, 480, nollie);
      }
    } else if (hasFlip) {
      const roll = (isKick ? 1 : -1) * flipSign * Math.PI * 2;
      this.queuePop(pre + (isKick ? 'Kickflip' : 'Heelflip'), roll, 0, 0.44, nollie ? 350 : 300, nollie);
    } else if (hasScoop) {
      const turns = bigScoop ? Math.PI * 2 : Math.PI;
      const side = scoopDir * flipSign < 0 ? 'BS ' : 'FS ';
      const name = pre + side + (bigScoop ? '360 Shuv' : 'Pop Shove-it');
      this.queuePop(name, 0, -scoopDir * turns, bigScoop ? 0.5 : 0.42, bigScoop ? 420 : 260, nollie);
    } else {
      this.queuePop(nollie ? 'Nollie' : 'Ollie', 0, 0, 0, nollie ? 120 : 100, nollie);
      this.flickWindow = 0.14;
    }
  }

  private recogniseMouse(_dt: number) {
    const s = this.stick;
    switch (this.mouseGesture) {
      case 'idle':
        if (s.y > 0.58) this.mouseGesture = 'loaded';
        else if (s.y < -0.58) this.mouseGesture = 'nollie';
        break;
      case 'loaded':
        if (s.y < -0.42) {
          if (s.x < -0.38) this.queuePop('Kickflip', Math.PI * 2, 0, 0.44, 300);
          else if (s.x > 0.38) this.queuePop('Heelflip', -Math.PI * 2, 0, 0.44, 300);
          else this.queuePop('Ollie', 0, 0, 0, 100);
          this.mouseGesture = 'idle';
        } else if (Math.abs(s.x) > 0.72 && s.y < 0.45) {
          this.queuePop(s.x < 0 ? 'BS Pop Shove-it' : 'FS Pop Shove-it', 0, s.x < 0 ? Math.PI : -Math.PI, 0.42, 260);
          this.mouseGesture = 'idle';
        }
        break;
      case 'nollie':
        if (s.y > 0.42) {
          if (s.x < -0.38) this.queuePop('Nollie Kickflip', Math.PI * 2, 0, 0.44, 350, true);
          else if (s.x > 0.38) this.queuePop('Nollie Heelflip', -Math.PI * 2, 0, 0.44, 350, true);
          else this.queuePop('Nollie', 0, 0, 0, 120, true);
          this.mouseGesture = 'idle';
        }
        break;
    }
  }

  private queuePop(name: string, roll: number, shove: number, dur: number, pts: number, nollie = false) {
    this.pendingPop = { name, roll, shove, dur, pts, nollie };
  }

  // ---------------------------------------------------------------- physics
  fixed(h: number) {
    const game = this.game, inp = game.input, phys = game.phys;
    this.landSquash = Math.max(0, this.landSquash - h * 4.5);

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
        this.normal.set(0, 1, 0);
        this.game.player.avatar.clearShot(0.15);
      }
      return;
    }

    this.pushCD -= h; this.pushT = Math.max(0, this.pushT - h); this.grindCooldown -= h;
    const carve = this.carveInput();
    const pushing = inp.down('KeyW') || inp.padDown(PAD.A);
    const braking = inp.down('KeyS') || inp.padDown(PAD.B) || this.powersliding;

    if (this.pendingPop) { this.pop(this.pendingPop); this.pendingPop = null; }
    if (this.grind) { this.grindStep(h); this.advanceTrick(h); return; }

    if (this.grounded) {
      const n = this.normal;
      _tmp.set(0, -G, 0);
      _tmp.addScaledVector(n, -_tmp.dot(n));
      this.vel.addScaledVector(_tmp, h);

      // Push rhythm
      const sp = this.vel.length();
      if (pushing && !braking && this.pushCD <= 0 && sp < 10.8) {
        this.vel.addScaledVector(this.heading, sp < 1.2 ? 3.1 : 2.2);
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

      // Smooth pumping on transitions (crouched going up/down ramp preserves/adds speed slightly)
      this.vel.multiplyScalar(Math.exp(-0.045 * h));
      const s2 = this.vel.length();
      if (s2 > 24) this.vel.multiplyScalar(24 / s2);

      // Manual scoring
      if (this.manual !== 'none' && s2 > 0.8) {
        this.manualPts += 95 * h;
      }

      if (s2 > 0.5) {
        _tmp.copy(this.vel).normalize();
        if (_tmp.dot(this.heading) < 0) _tmp.negate();
        this.heading.lerp(_tmp, 1 - Math.exp(-20 * h)).normalize();
      }
      this.heading.addScaledVector(n, -this.heading.dot(n)).normalize();

      const old = _tmp2.copy(this.pos);
      this.pos.addScaledVector(this.vel, h);
      this.deck.spinWheels(s2 * h);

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
      if (this.grab !== 'none') this.grabT += h;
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

  private catchTrick() {
    if (!this.trick || this.trick.caught) return;
    this.trick.caught = true;
    this.boardRoll = Math.round(this.trick.roll / (Math.PI * 2)) * Math.PI * 2;
    this.boardShove = Math.round(this.trick.shove / Math.PI) * Math.PI;
    this.boardPitch = 0;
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
    this.trick.t += h;
    if (this.trick.caught) {
      this.boardPitch = damp(this.boardPitch, 0, 16, h);
      return;
    }
    const p = this.trick.dur > 0 ? Math.min(1, this.trick.t / this.trick.dur) : 1;
    // Smooth snappy spin with realistic nose-pop pitch arc
    const ease = 1 - Math.pow(1 - p, 1.6);
    this.boardRoll = this.trick.roll * ease;
    this.boardShove = this.trick.shove * ease;
    this.boardPitch = Math.sin(p * Math.PI) * this.trick.pitch;
    if (this.trick.dur > 0 && p >= 1 && !this.trick.caught) {
      this.catchTrick();
    }
  }

  private pop(p: { name: string; roll: number; shove: number; dur: number; pts: number; nollie?: boolean }) {
    if (this.manual !== 'none') this.endManual(false);
    if (this.grind) {
      this.vel.copy(this.grind.dirV).multiplyScalar(this.grind.speed);
      this.vel.y = 4.6;
      this.grind = null; this.grindCooldown = 0.28;
      this.game.audio.grind(false);
      this.startAir();
    } else if (this.grounded) {
      const pop = 4.55;
      this.vel.addScaledVector(this.normal, pop * 0.65);
      this.vel.y += pop * 0.52;
      this.startAir();
    } else return;
    this.trick = {
      name: p.name, roll: p.roll, shove: p.shove,
      pitch: p.nollie ? 0.38 : -0.42,
      t: 0, dur: p.dur, pts: p.pts, caught: p.dur === 0,
    };
    this.boardRoll = 0; this.boardShove = 0;
    this.game.audio.pop();
    this.game.input.rumble(55, 0.35, 0.25);
  }

  private startAir() {
    this.grounded = false; this.airT = 0; this.spin = 0;
    this.vertAir = false; this.vertTurn = 0; this.grabT = 0;
  }

  private launch(vert: boolean) {
    this.startAir();
    this.vertAir = vert;
  }

  private land(h: number, n: THREE.Vector3) {
    if (this.trick && this.trick.dur > 0 && this.trick.t < this.trick.dur * 0.76) {
      this.doBail('Didn\u2019t catch the ' + this.trick.name);
      return;
    }
    const hv = _tmp.set(this.vel.x, 0, this.vel.z);
    if (hv.lengthSq() > 1.2) {
      hv.normalize();
      const hd = _tmp2.set(this.heading.x, 0, this.heading.z).normalize();
      if (Math.abs(hv.dot(hd)) < 0.65) { this.doBail('Landed sideways'); return; }
    }
    if (this.trick) this.line.push({ name: this.trick.name, pts: this.trick.pts });
    const spinDeg = Math.round(Math.abs(this.spin) / Math.PI) * 180;
    if (spinDeg >= 180) this.line.push({ name: `${this.spin > 0 ? 'FS' : 'BS'} ${spinDeg}`, pts: Math.round(spinDeg * 1.25) });
    if (this.grabT > 0.25) this.line.push({ name: this.grab === 'melon' ? 'Melon Grab' : 'Indy Grab', pts: Math.round(this.grabT * 260) });
    if (this.vertAir && this.airT > 0.5) this.line.push({ name: 'Vert Air', pts: Math.round(this.airT * 160) });
    else if (this.airT > 0.9) this.line.push({ name: 'Big Air', pts: Math.round(this.airT * 110) });

    this.pos.y = h;
    this.normal.copy(n);
    this.vel.addScaledVector(n, -this.vel.dot(n));
    this.grounded = true;
    this.landSquash = clamp(this.airT * 1.15, 0.25, 1.0);
    this.trick = null; this.boardRoll = 0; this.boardShove = 0; this.boardPitch = 0;
    this.grab = 'none'; this.grabT = 0;
    this.game.fx.burst(this.pos.clone().setY(this.pos.y + 0.05), 0xd8d2c8, 10, 2.2, { life: 0.35 });
    this.game.audio.land();
    this.game.input.rumble(75, 0.3, 0.45);
    this.game.cam.shake(clamp(this.airT * 0.14, 0.05, 0.24));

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
    if (!this.line.length) return;
    const pts = Math.round(this.line.reduce((a, b) => a + b.pts, 0) * (1 + 0.25 * (this.line.length - 1)));
    this.totalScore += pts;
    this.game.hud.trick(this.line.map((l) => l.name).join(' + '), pts, true);
    this.game.research.log('skate_line', { tricks: this.line.map((l) => l.name), points: pts });
    this.line = [];
  }

  private doBail(reason: string) {
    this.bail = 1.65;
    this.trick = null; this.grind = null; this.manual = 'none'; this.grab = 'none';
    this.boardRoll = 0; this.boardShove = 0; this.boardPitch = 0;
    this.grounded = true;
    this.bailBoardPos.copy(this.pos).setY(this.pos.y + 0.1);
    this.bailBoardVel.copy(this.vel).multiplyScalar(1.15).add(new THREE.Vector3((Math.random() - 0.5) * 3, 2.5, (Math.random() - 0.5) * 3));
    this.bailBoardSpin.set(6, 4, 8);
    this.game.player.avatar.oneShot('Death01', { timeScale: 1.4, hold: true });
    this.game.hud.trick('Bailed \u2013 ' + reason, 0, false);
    this.line = [];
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
      if (this.trick && this.trick.dur > 0 && this.trick.t < this.trick.dur * 0.72) continue;
      const dir = Math.sign(along);
      const style = this.pickGrindStyle(r.name);
      this.grind = { rail: r, t, dir, speed: Math.max(3.2, Math.abs(along)), dirV: dirV.multiplyScalar(dir), ...style };
      if (this.trick) this.line.push({ name: this.trick.name, pts: this.trick.pts });
      this.trick = null; this.boardRoll = 0; this.boardShove = 0; this.boardPitch = 0;
      this.heading.copy(this.grind.dirV);
      this.line.push({ name: style.kind, pts: 40 });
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
    if (last) last.pts += (135 * h * gr.speed) / 4;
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

  // ---------------------------------------------------------------- visuals (Skate 3 look + Avatar IK)
  frame(dt: number) {
    const av = this.game.player.avatar;
    const carve = this.carveInput();
    this.carveVisual = damp(this.carveVisual, this.grounded ? carve : 0, 10, dt);
    this.powerslideVisual = damp(this.powerslideVisual, this.powersliding ? 1 : 0, 10, dt);

    // Continuous audio
    this.game.audio.skateRoll(this.speed, this.grounded && !this.grind && this.bail <= 0);
    this.game.audio.powerslide(this.powersliding && this.speed > 2 ? clamp(this.speed / 10, 0.2, 1) : 0);

    // Board orientation from heading + surface normal
    const up = this.normal;
    const fwd = _tmp.copy(this.heading).addScaledVector(up, -this.heading.dot(up)).normalize();
    const left = _tmp2.crossVectors(up, fwd).normalize();
    _m.makeBasis(left, up, fwd);
    _q.setFromRotationMatrix(_m);

    if (this.bail > 0) {
      this.deck.group.position.copy(this.bailBoardPos);
      this.deck.group.rotation.x += this.bailBoardSpin.x * dt;
      this.deck.group.rotation.y += this.bailBoardSpin.y * dt;
      this.deck.group.rotation.z += this.bailBoardSpin.z * dt;
      av.root.position.copy(this.pos);
      av.update(dt);
      this.game.cam.skateCam(this.pos, fwd, this.speed, 0, false, dt);
      return;
    }

    // Visual pitch & yaw from manual / grind / powerslide / crouch
    const manualPitch = this.manual === 'manual' ? -0.3 : this.manual === 'nose' ? 0.3 : 0;
    const grindYaw = this.grind ? this.grind.yawOff : this.powerslideVisual * (this.goofy ? -0.85 : 0.85);
    const grindPitch = this.grind ? this.grind.pitchOff : 0;
    const grindRoll = this.grind ? this.grind.rollOff : -this.carveVisual * 0.16;

    this.deck.setCarve(this.carveVisual);
    const boardQ = _q2.copy(_q)
      .multiply(new THREE.Quaternion().setFromAxisAngle(UP, this.boardShove + grindYaw))
      .multiply(new THREE.Quaternion().setFromAxisAngle(RIGHT, this.boardPitch + manualPitch + grindPitch))
      .multiply(new THREE.Quaternion().setFromAxisAngle(FWD, this.boardRoll + grindRoll));

    const flipping = !!this.trick && this.trick.dur > 0 && !this.trick.caught;
    const flipArc = flipping ? Math.sin(Math.min(1, this.trick!.t / this.trick!.dur) * Math.PI) : 0;
    const lift = flipArc * 0.18 + (this.manual !== 'none' ? 0.04 : 0);

    this.deck.group.position.copy(this.pos).addScaledVector(up, lift);
    this.deck.group.quaternion.copy(boardQ);
    this.deck.group.updateMatrixWorld(true);

    // Rider stands sideways on the board (Regular: chest faces right/left; Goofy: mirrored)
    const stanceYaw = this.goofy ? Math.PI / 2 : -Math.PI / 2;
    const crouch = clamp(
      Math.max(this.backLoad, this.frontLoad, this.landSquash * 0.9, Math.max(0, this.stick.y) * 0.7) +
      (this.grind ? 0.35 : 0) + (!this.grounded ? 0.45 : 0) + (this.powersliding ? 0.45 : 0),
      0, 1,
    );

    av.play('Idle_Loop', 0.15);
    av.root.position.copy(this.pos).addScaledVector(up, 0.08 + lift * 0.45);
    av.root.quaternion.copy(_q).multiply(new THREE.Quaternion().setFromAxisAngle(UP, stanceYaw));
    // Drop hips for crouch/ollie tuck/landing squash and lean into carves
    av.body.position.set(0, -crouch * 0.26 + (flipping ? 0.12 : 0), 0);
    av.body.rotation.set(0.14 + crouch * 0.24, 0, -this.carveVisual * (this.goofy ? -0.18 : 0.18));
    av.update(dt);

    // Compute exact world positions for Left & Right feet on the deck bolts!
    const noseW = this.deck.noseFootLocal.clone().applyMatrix4(this.deck.group.matrixWorld);
    const tailW = this.deck.tailFootLocal.clone().applyMatrix4(this.deck.group.matrixWorld);
    // When flipping mid-air, tuck feet slightly above the spinning deck so you see the board flip between them!
    if (flipping) {
      noseW.addScaledVector(up, 0.22);
      tailW.addScaledVector(up, 0.22);
    }
    const frontSide: 'L' | 'R' = this.goofy ? 'R' : 'L';
    const backSide: 'L' | 'R' = this.goofy ? 'L' : 'R';
    // Knee bends toward rider's chest (which is sideways relative to board)
    const riderFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(av.root.quaternion);

    // During a push, swing the back foot off the tail to kick along the ground!
    if (this.pushT > 0 && this.grounded && !this.grind) {
      const p = 1 - this.pushT / 0.44;
      const swing = Math.sin(p * Math.PI);
      const pushFoot = this.pos.clone()
        .addScaledVector(riderFwd, 0.28)
        .addScaledVector(fwd, 0.28 - p * 0.75)
        .addScaledVector(up, (1 - swing) * 0.16);
      av.plantFoot(frontSide, noseW, riderFwd, 1);
      av.plantFoot(backSide, pushFoot, riderFwd, 1);
    } else {
      av.plantFoot(frontSide, noseW, riderFwd, 1);
      av.plantFoot(backSide, tailW, riderFwd, 1);
    }

    // Dynamic arms for Skate-3 balance & grabs!
    const sway = Math.sin(this.game.time * (this.grind || this.manual !== 'none' ? 5.5 : 2.2)) * (this.grind || this.manual !== 'none' ? 0.18 : 0.04);
    const armOut = 0.52 + crouch * 0.14 + (this.grind || !this.grounded ? 0.16 : 0);
    const armY = 1.05 - crouch * 0.22;
    const armLTarget = new THREE.Vector3(armOut, armY + sway, 0.16 - this.carveVisual * 0.12);
    const armRTarget = new THREE.Vector3(-armOut, armY - sway, 0.14 + this.carveVisual * 0.12);

    if (this.grab === 'melon') {
      const deckMid = this.deck.group.position.clone().addScaledVector(up, 0.08);
      av.reachWorld(frontSide, deckMid, deckMid.clone().addScaledVector(up, 0.5).addScaledVector(riderFwd, -0.4), 1);
      av.reach(backSide, backSide === 'R' ? armRTarget : armLTarget, 0.9);
    } else if (this.grab === 'indy') {
      const deckMid = this.deck.group.position.clone().addScaledVector(up, 0.08);
      av.reachWorld(backSide, deckMid, deckMid.clone().addScaledVector(up, 0.5).addScaledVector(riderFwd, -0.4), 1);
      av.reach(frontSide, frontSide === 'L' ? armLTarget : armRTarget, 0.9);
    } else {
      av.reach('L', armLTarget, 0.85);
      av.reach('R', armRTarget, 0.85);
    }

    // Turn the head so the rider looks forward along the board!
    av.look(this.goofy ? -1.15 : 1.15, 0.06);
    av.saber.update(dt, false, false);

    // Skate 3 dynamic low follow camera
    const cam = this.game.cam;
    if (this.game.time - cam.lastMouseTime > 0.45 && this.vel.lengthSq() > 1.2 && !this.vertAir) {
      const vy = Math.atan2(this.vel.x, this.vel.z);
      cam.yaw = dampAngle(cam.yaw, vy, 3.2, dt);
      cam.pitch = damp(cam.pitch, 0.17, 2.5, dt);
    }
    cam.skateCam(this.pos, fwd, this.speed, this.carveVisual, !this.grounded, dt);
  }
}
