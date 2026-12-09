import * as THREE from 'three';
import type { Game } from '../game';
import { clamp, damp, dampAngle, distPointSeg3 } from '../core/math';
import { Rail } from '../world/physics';

/**
 * Skateboarding with a "flick-it" style gesture system (clean-room, inspired by how Skate 3 plays).
 * Right stick (or RMB + mouse) gestures:
 *   down → up            Ollie         down → up-left   Kickflip    down → up-right  Heelflip
 *   down → left / right  Shove-it      up → down        Nollie (+ left/right = nollie flips)
 */
interface Trick { name: string; roll: number; shove: number; t: number; dur: number; pts: number }

const _g = { h: 0, normal: new THREE.Vector3(), structure: false };
const _tmp = new THREE.Vector3(), _tmp2 = new THREE.Vector3(), _c = new THREE.Vector3();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, 1);
const G = 9.81;

export class Skate {
  board = new THREE.Group();
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  normal = new THREE.Vector3(0, 1, 0);
  heading = new THREE.Vector3(0, 0, 1);
  grounded = true;
  private airT = 0;
  private vertAir = false;
  private vertTurn = 0;
  private spin = 0;
  trick: Trick | null = null;
  private boardRoll = 0;
  private boardShove = 0;
  grind: { rail: Rail; t: number; dir: number; speed: number; dirV: THREE.Vector3 } | null = null;
  private grindCooldown = 0;
  bail = 0;
  private pushT = 0;
  private pushCD = 0;
  // gesture
  stick = new THREE.Vector2();
  stickTrail: THREE.Vector2[] = [];
  private gesture: 'idle' | 'loaded' | 'nollie' = 'idle';
  private padIdleT = 0;
  private pendingPop: { name: string; roll: number; shove: number; dur: number; pts: number } | null = null;
  // scoring
  line: { name: string; pts: number }[] = [];
  lineScore = 0;
  totalScore = 0;
  private visRoll = 0;

  constructor(private game: Game) {
    const deckMat = new THREE.MeshStandardMaterial({ color: 0xc8813a, roughness: 0.7 });
    const grip = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 1 });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.025, 0.8), deckMat);
    deck.position.y = 0.075;
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.004, 0.78), grip);
    top.position.y = 0.09;
    this.board.add(deck, top);
    const wheelG = new THREE.CylinderGeometry(0.028, 0.028, 0.035, 10).rotateZ(Math.PI / 2);
    const wheelM = new THREE.MeshStandardMaterial({ color: 0xf2efe6 });
    for (const z of [-0.27, 0.27]) for (const x of [-0.085, 0.085]) {
      const w = new THREE.Mesh(wheelG, wheelM); w.position.set(x, 0.03, z); this.board.add(w);
    }
    this.board.traverse((o) => { o.castShadow = true; });
    this.board.visible = false;
    game.scene.add(this.board);
  }

  enter() {
    const p = this.game.player;
    this.pos.copy(p.pos);
    const hv = _tmp.set(p.vel.x, 0, p.vel.z);
    const yaw = hv.lengthSq() > 1 ? Math.atan2(hv.x, hv.z) : this.game.cam.yaw;
    this.heading.set(Math.sin(yaw), 0, Math.cos(yaw));
    this.vel.copy(this.heading).multiplyScalar(Math.max(2.5, hv.length()));
    this.grounded = true; this.grind = null; this.trick = null; this.bail = 0;
    this.normal.set(0, 1, 0); this.line = []; this.lineScore = 0;
    p.humanoid.saber.on = false;
    this.board.visible = true;
  }

  exit() {
    const p = this.game.player;
    p.pos.copy(this.pos);
    p.vel.copy(this.vel).multiplyScalar(0.5);
    p.yaw = Math.atan2(this.heading.x, this.heading.z);
    p.grounded = this.grounded;
    this.board.visible = false;
    p.humanoid.root.quaternion.identity();
  }

  get speed() { return this.vel.length(); }

  // ---------------------------------------------------------------- input (per frame)
  pre(dt: number) {
    const inp = this.game.input;
    const usingMouse = inp.mouseDown(2);
    const pad = inp.pad.connected && Math.hypot(inp.pad.rx, inp.pad.ry) > 0.05;
    if (pad) {
      this.stick.set(inp.pad.rx, inp.pad.ry);
    } else if (usingMouse) {
      this.stick.x += inp.mouseDX * 0.02;
      this.stick.y += inp.mouseDY * 0.02;
      this.stick.multiplyScalar(Math.exp(-5 * dt));
    } else {
      this.stick.multiplyScalar(Math.exp(-14 * dt));
      if (this.gesture !== 'idle' && !inp.pad.connected) this.gesture = 'idle';
    }
    if (this.stick.length() > 1) this.stick.normalize();
    this.stickTrail.push(this.stick.clone());
    if (this.stickTrail.length > 24) this.stickTrail.shift();
    this.game.cam.mouseLook(inp, this.game.time, !usingMouse);
    this.recognise(dt, pad);
    if (inp.pressed('Space') || inp.padPressed(0)) this.queuePop('Ollie', 0, 0, 0, 100);
  }

  private recognise(dt: number, pad: boolean) {
    const s = this.stick;
    switch (this.gesture) {
      case 'idle':
        if (s.y > 0.6) this.gesture = 'loaded';
        else if (s.y < -0.6) this.gesture = 'nollie';
        break;
      case 'loaded':
        if (s.y < -0.45) {
          if (s.x < -0.4) this.queuePop('Kickflip', Math.PI * 2, 0, 0.5, 300);
          else if (s.x > 0.4) this.queuePop('Heelflip', -Math.PI * 2, 0, 0.5, 300);
          else this.queuePop('Ollie', 0, 0, 0, 100);
          this.gesture = 'idle';
        } else if (Math.abs(s.x) > 0.75 && s.y < 0.45) {
          this.queuePop(s.x < 0 ? 'BS Pop Shove-it' : 'FS Pop Shove-it', 0, s.x < 0 ? Math.PI : -Math.PI, 0.45, 250);
          this.gesture = 'idle';
        }
        break;
      case 'nollie':
        if (s.y > 0.45) {
          if (s.x < -0.4) this.queuePop('Nollie Kickflip', Math.PI * 2, 0, 0.5, 350);
          else if (s.x > 0.4) this.queuePop('Nollie Heelflip', -Math.PI * 2, 0, 0.5, 350);
          else this.queuePop('Nollie', 0, 0, 0, 120);
          this.gesture = 'idle';
        }
        break;
    }
    if (pad && this.gesture !== 'idle' && s.length() < 0.2) {
      this.padIdleT += dt;
      if (this.padIdleT > 0.25) { this.gesture = 'idle'; this.padIdleT = 0; }
    } else this.padIdleT = 0;
  }

  private queuePop(name: string, roll: number, shove: number, dur: number, pts: number) {
    this.pendingPop = { name, roll, shove, dur, pts };
  }

  // ---------------------------------------------------------------- physics
  fixed(h: number) {
    const game = this.game, inp = game.input, phys = game.phys;
    if (this.bail > 0) {
      this.bail -= h;
      this.vel.multiplyScalar(Math.exp(-2.5 * h));
      this.vel.y -= G * h;
      this.pos.addScaledVector(this.vel, h);
      const g = phys.ground(this.pos.x, this.pos.z, this.pos.y + 1, _g);
      if (this.pos.y < g.h) { this.pos.y = g.h; this.vel.y = 0; }
      if (this.bail <= 0) { this.vel.set(0, 0, 0); this.grounded = true; this.normal.set(0, 1, 0); }
      return;
    }
    this.pushCD -= h; this.pushT = Math.max(0, this.pushT - h); this.grindCooldown -= h;
    const mv = inp.move();

    if (this.pendingPop) { this.pop(this.pendingPop); this.pendingPop = null; }

    if (this.grind) { this.grindStep(h); this.advanceTrick(h); return; }

    if (this.grounded) {
      // gravity along the surface
      const n = this.normal;
      _tmp.set(0, -G, 0);
      _tmp.addScaledVector(n, -_tmp.dot(n));
      this.vel.addScaledVector(_tmp, h);
      // push
      const sp = this.vel.length();
      if ((mv.y > 0.5 || inp.padDown(0)) && this.pushCD <= 0 && sp < 9.5) {
        this.vel.addScaledVector(this.heading, sp < 1 ? 2.6 : 1.9);
        this.pushCD = 0.6; this.pushT = 0.45;
      }
      if (mv.y < -0.5) this.vel.multiplyScalar(Math.exp(-2.8 * h)); // powerslide brake
      // carve: rotate velocity & heading about the surface normal
      if (Math.abs(mv.x) > 0.05) {
        const rate = -mv.x * clamp(1.0 + sp * 0.12, 1, 2.4);
        _q.setFromAxisAngle(n, rate * h);
        this.vel.applyQuaternion(_q);
        this.heading.applyQuaternion(_q);
      }
      this.vel.multiplyScalar(Math.exp(-0.05 * h));
      const s2 = this.vel.length();
      if (s2 > 22) this.vel.multiplyScalar(22 / s2);
      // heading follows travel direction (forward or fakie)
      if (s2 > 0.6) {
        _tmp.copy(this.vel).normalize();
        if (_tmp.dot(this.heading) < 0) _tmp.negate();
        this.heading.lerp(_tmp, 1 - Math.exp(-20 * h)).normalize();
      }
      this.heading.addScaledVector(n, -this.heading.dot(n)).normalize();

      // move along the surface
      const old = _tmp2.copy(this.pos);
      this.pos.addScaledVector(this.vel, h);
      const wallN = _c;
      if (phys.pushOut(this.pos, 0.3, 1.5, 0.3, wallN)) {
        const into = this.vel.dot(wallN);
        if (into < -7) { this.doBail('Slammed into a wall'); return; }
        if (into < 0) this.vel.addScaledVector(wallN, -into * 1.3);
      }
      const g = phys.ground(this.pos.x, this.pos.z, Math.max(old.y, this.pos.y) + 1.0, _g);
      const tol = 0.12 + this.vel.length() * h * 1.5;
      if (g.h - old.y > 0.35 && !g.structure) {
        // ran into a step
        this.pos.copy(old); this.vel.multiplyScalar(-0.2);
      } else if (this.pos.y <= g.h + tol) {
        this.pos.y = g.h;
        this.normal.lerp(g.normal, 1 - Math.exp(-40 * h)).normalize();
        if (g.normal.y < 0.35 && this.vel.y > 0) {
          // vert lip: launch straight up the ramp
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
      // airborne
      this.airT += h;
      this.vel.y -= G * h;
      if (this.vertAir) {
        const turn = Math.PI * h / Math.max(0.35, this.estimateAirTime());
        if (this.vertTurn < Math.PI) { const d = Math.min(turn, Math.PI - this.vertTurn); this.vertTurn += d; _q.setFromAxisAngle(UP, d); this.heading.applyQuaternion(_q); }
      }
      if (Math.abs(mv.x) > 0.05) {
        const r = -mv.x * 4.2 * h;
        this.spin += r;
        _q.setFromAxisAngle(UP, r);
        this.heading.applyQuaternion(_q);
      }
      // level the board in the air
      this.heading.y *= Math.exp(-6 * h); this.heading.normalize();
      this.normal.lerp(UP, 1 - Math.exp(-4 * h)).normalize();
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

  private estimateAirTime() {
    return Math.max(0.3, (2 * Math.max(this.vel.y, 0.1)) / G + 0.1);
  }

  private advanceTrick(h: number) {
    if (!this.trick) return;
    this.trick.t += h;
    const p = this.trick.dur > 0 ? Math.min(1, this.trick.t / this.trick.dur) : 1;
    this.boardRoll = this.trick.roll * p;
    this.boardShove = this.trick.shove * p;
  }

  private pop(p: { name: string; roll: number; shove: number; dur: number; pts: number }) {
    if (this.grind) {
      // ollie out of a grind
      this.vel.copy(this.grind.dirV).multiplyScalar(this.grind.speed);
      this.vel.y = 4.5;
      this.grind = null; this.grindCooldown = 0.3;
      this.startAir();
    } else if (this.grounded) {
      const pop = 3.8;
      this.vel.addScaledVector(this.normal, pop * 0.7);
      this.vel.y += pop * 0.5;
      this.startAir();
    } else return;
    this.trick = { name: p.name, roll: p.roll, shove: p.shove, t: 0, dur: p.dur, pts: p.pts };
    this.boardRoll = 0; this.boardShove = 0;
    this.game.audio.pop();
  }

  private startAir() {
    this.grounded = false; this.airT = 0; this.spin = 0; this.vertAir = false; this.vertTurn = 0;
  }

  private launch(vert: boolean) {
    this.startAir();
    this.vertAir = vert;
  }

  private land(h: number, n: THREE.Vector3) {
    // trick completion
    if (this.trick && this.trick.dur > 0 && this.trick.t < this.trick.dur * 0.8) { this.doBail('Didn\u2019t land the ' + this.trick.name); return; }
    // spin alignment (forward or fakie)
    const hv = _tmp.set(this.vel.x, 0, this.vel.z);
    if (hv.lengthSq() > 1) {
      hv.normalize();
      const hd = _tmp2.set(this.heading.x, 0, this.heading.z).normalize();
      const c = Math.abs(hv.dot(hd));
      if (c < 0.7) { this.doBail('Landed sideways'); return; }
    }
    if (this.trick) this.line.push({ name: this.trick.name, pts: this.trick.pts });
    const spinDeg = Math.round(Math.abs(this.spin) / Math.PI) * 180;
    if (spinDeg >= 180) this.line.push({ name: `${this.spin > 0 ? 'FS' : 'BS'} ${spinDeg}`, pts: spinDeg * 1.2 });
    if (this.vertAir && this.airT > 0.5) this.line.push({ name: 'Air', pts: Math.round(this.airT * 150) });
    else if (this.airT > 0.9) this.line.push({ name: 'Big air', pts: Math.round(this.airT * 100) });
    this.pos.y = h;
    this.normal.copy(n);
    this.vel.addScaledVector(n, -this.vel.dot(n));
    this.grounded = true;
    this.trick = null; this.boardRoll = 0; this.boardShove = 0;
    this.bankLine();
    this.game.audio.land();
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
    this.bail = 1.6;
    this.trick = null; this.grind = null; this.boardRoll = 0; this.boardShove = 0;
    this.grounded = true;
    if (this.line.length) this.game.hud.trick('Bailed \u2013 ' + reason, 0, false);
    else this.game.hud.trick('Bailed \u2013 ' + reason, 0, false);
    this.line = [];
    this.game.research.log('skate_bail', { reason });
    this.game.audio.bail();
  }

  private tryStartGrind(): boolean {
    if (this.grindCooldown > 0 || this.vel.y > 1.5) return false;
    for (const r of this.game.phys.rails) {
      const { d, t } = distPointSeg3(this.pos, r.a, r.b, _c);
      if (d > 0.9) continue;
      const dy = this.pos.y - _c.y;
      const hd = Math.hypot(this.pos.x - _c.x, this.pos.z - _c.z);
      if (hd > 0.5 || dy < -0.3 || dy > 0.6) continue;
      const dirV = new THREE.Vector3().subVectors(r.b, r.a).normalize();
      const along = this.vel.dot(dirV);
      if (Math.abs(along) < 1.5) continue;
      if (this.trick && this.trick.dur > 0 && this.trick.t < this.trick.dur * 0.8) continue;
      const dir = Math.sign(along);
      this.grind = { rail: r, t, dir, speed: Math.abs(along), dirV: dirV.multiplyScalar(dir) };
      if (this.trick) this.line.push({ name: this.trick.name, pts: this.trick.pts });
      this.trick = null; this.boardRoll = 0; this.boardShove = 0;
      this.heading.copy(this.grind.dirV);
      this.line.push({ name: `50-50 (${r.name})`, pts: 0 });
      this.game.audio.grind(true);
      return true;
    }
    return false;
  }

  private grindStep(h: number) {
    const gr = this.grind!;
    const len = gr.rail.a.distanceTo(gr.rail.b);
    gr.speed = Math.max(1.2, gr.speed - (0.6 + gr.dirV.y * G) * h);
    gr.t += (gr.dir * gr.speed * h) / len;
    const last = this.line[this.line.length - 1];
    if (last) last.pts += 120 * h * gr.speed / 4;
    if (gr.t < 0 || gr.t > 1) {
      this.vel.copy(gr.dirV).multiplyScalar(gr.speed); this.vel.y += 0.6;
      this.grind = null; this.grindCooldown = 0.35;
      this.startAir();
      this.game.audio.grind(false);
      return;
    }
    this.pos.lerpVectors(gr.rail.a, gr.rail.b, gr.t);
    this.vel.copy(gr.dirV).multiplyScalar(gr.speed);
    this.normal.set(0, 1, 0);
  }

  // ---------------------------------------------------------------- visuals
  frame(dt: number) {
    const hm = this.game.player.humanoid;
    // board orientation from heading + normal
    const up = this.normal;
    const fwd = _tmp.copy(this.heading).addScaledVector(up, -this.heading.dot(up)).normalize();
    const left = _tmp2.crossVectors(up, fwd).normalize();
    _m.makeBasis(left, up, fwd);
    _q.setFromRotationMatrix(_m);
    this.visRoll = this.boardRoll;
    const boardQ = _q2.copy(_q).multiply(new THREE.Quaternion().setFromAxisAngle(UP, this.boardShove)).multiply(new THREE.Quaternion().setFromAxisAngle(FWD, this.visRoll));
    const lift = this.trick && this.trick.dur > 0 ? Math.sin(Math.min(1, this.trick.t / this.trick.dur) * Math.PI) * 0.35 : 0;
    this.board.position.copy(this.pos).addScaledVector(up, lift);
    this.board.quaternion.copy(boardQ);
    if (this.bail > 0) {
      // rider tumbles off, board slides on its own
      hm.root.position.copy(this.pos);
      hm.body.rotation.x = Math.min(1.5, hm.body.rotation.x + dt * 5);
      hm.body.position.y = 0.1;
      return;
    }
    // rider stands sideways on the board (regular stance)
    hm.root.position.copy(this.pos).addScaledVector(up, 0.1 + lift * 0.6);
    hm.root.quaternion.copy(_q).multiply(new THREE.Quaternion().setFromAxisAngle(UP, -Math.PI / 2));
    const crouch = clamp(Math.max(0, this.stick.y) + (this.grind ? 0.4 : 0) + (this.trick ? 0.5 : 0), 0, 1);
    const mv = this.game.input.move();
    hm.skatePose(crouch, (this.grounded ? -mv.x : 0) * 0.25, this.pushT > 0 ? 1 - this.pushT / 0.45 : 0);
    hm.saber.update(dt, false, false);
    // camera: follow travel direction unless the player is looking around
    const cam = this.game.cam;
    if (this.game.time - cam.lastMouseTime > 0.6 && this.vel.lengthSq() > 2 && !this.vertAir) {
      const vy = Math.atan2(this.vel.x, this.vel.z);
      cam.yaw = dampAngle(cam.yaw, vy, 2.5, dt);
      cam.pitch = damp(cam.pitch, 0.22, 2, dt);
    }
    const target = new THREE.Vector3().copy(this.pos); target.y += 1.3;
    cam.orbit(target, 4.4, dt);
  }
}
