import * as THREE from 'three';
import type { Game } from '../game';
import { Avatar } from '../entities/avatar';
import { PAD } from '../core/input';
import { clamp, damp, dampAngle, segSegDist } from '../core/math';
import { bladePose, poseAvatarToSaber, STANCES, Swing, swingFromInput } from '../combat/saber';
import { WATER_LEVEL } from '../world/terrain';
import type { ForceProp } from '../world/builders';
import type { GroundEnemy } from '../ai/enemies';

export type Mode = 'foot' | 'skate' | 'car' | 'ship' | 'hover';

const _g = { h: 0, normal: new THREE.Vector3(), structure: false };
const _h = new THREE.Vector3(), _d = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3();

/** Humanoid player avatar + on-foot movement + Jedi Academy-style energy-blade combat. */
export class Player {
  mode: Mode = 'foot';
  avatar: Avatar;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = Math.PI;
  grounded = true;
  swimming = false;
  health = 100;
  force = 100;
  lastHurt = -99;
  dead = false;
  deadT = 0;
  respawnPoint = new THREE.Vector3();

  // combat
  stance = 1;
  swing: Swing | null = null;
  lockTarget: GroundEnemy | null = null;
  private chain = 0;
  private recoverT = 0;
  private queued = false;
  private attackHeld = false;
  blockHeld = false;

  // "The Flash" Super Speed (Speed Force)
  flashActive = false;
  flashIntensity = 0; // 0..1 smooth visual/audio/FOV intensity
  private flashCharge = 0;
  private flashBank = 0;
  private flashWaterRun = false;
  private flashZapCD = 0;
  private flashSparkAcc = 0;
  private flashBoltTimer = 0;
  private flashBolts: { line: THREE.Line; pts: Float32Array }[] = [];
  private flashLight: THREE.PointLight;
  private flashAttackCD = 0;
  private flashStrikeT = 0;
  private flashStrikeOrigin = new THREE.Vector3();
  private flashStrikeTargets: THREE.Vector3[] = [];
  private flashStrikeBolts: { line: THREE.Line; pts: Float32Array }[] = [];
  private flashShockRing: THREE.Mesh;

  // Force Unleashed Telekinesis (Force Grip & Throw)
  gripTarget: { kind: 'prop'; prop: ForceProp } | { kind: 'enemy'; enemy: GroundEnemy } | null = null;
  private gripHeld = false;
  private gripHoldT = 0;
  private gripDist = 7.5;
  private gripHeightOff = 1.6;
  private gripSideOff = 0;
  private gripVel = new THREE.Vector3();
  private gripPrevPos = new THREE.Vector3();
  private gripThrowDir = new THREE.Vector3();
  private gripRing: THREE.Mesh;
  private gripBeam: THREE.Line;
  private gripBeamPts = new Float32Array(11 * 3);
  private gripAudioCD = 0;
  private rbHoldT = 0;
  private rbWasDown = false;
  private blockBlend = 0;
  private blockStartTime = -99;
  private autoBlock = 0;
  private spinCD = 0;
  private pushCD = 0;
  private rollT = 0;
  private rollCD = 0;
  private rollDir = new THREE.Vector3();
  private jumpQueued = false;
  private bladeActive = false;
  private lastTwistYaw = 0;
  private lastTwistPitch = 0;
  readonly bladeA = new THREE.Vector3();
  readonly bladeB = new THREE.Vector3();

  constructor(private game: Game) {
    this.avatar = new Avatar({ main: 0xdce3ec, joints: 0x2a4d7c, blade: 0x4fd8ff, bladeLight: true, jeans: true, gear: true });
    game.scene.add(this.avatar.root);
    game.scene.add(this.avatar.saber.trail);

    // 3D Speed Force golden lightning streams around the player
    const boltColors = [0xffe44d, 0xffaa22, 0xfff6b8, 0xffc830, 0xff8818];
    const segs = 12;
    for (let i = 0; i < boltColors.length; i++) {
      const pts = new Float32Array((segs + 1) * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
      const mat = new THREE.LineBasicMaterial({
        color: boltColors[i],
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      line.visible = false;
      game.scene.add(line);
      this.flashBolts.push({ line, pts });
    }
    this.flashLight = new THREE.PointLight(0xffcb38, 0, 11, 2);
    game.scene.add(this.flashLight);

    // Spectacular Flash Sprint Lightning Strike web (8 branching bolts + expanding shockwave ring)
    const strikeCols = [0xffffff, 0xffe44d, 0x5ff0ff, 0xffaa22, 0x9ef6ff, 0xfff4a8, 0x45d8ff, 0xffc830];
    for (let i = 0; i < strikeCols.length; i++) {
      const pts = new Float32Array(15 * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
      const mat = new THREE.LineBasicMaterial({ color: strikeCols[i], transparent: true, opacity: 0.96, blending: THREE.AdditiveBlending, depthWrite: false });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false; line.visible = false;
      game.scene.add(line);
      this.flashStrikeBolts.push({ line, pts });
    }
    this.flashShockRing = new THREE.Mesh(
      new THREE.RingGeometry(0.75, 1.0, 36).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffe870, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.flashShockRing.visible = false;
    game.scene.add(this.flashShockRing);

    // Force Unleashed Telekinesis aura ring + cyan-violet energy tether beam
    this.gripRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.95, 0.055, 8, 28).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x58d8ff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.gripRing.visible = false;
    game.scene.add(this.gripRing);
    const gripGeo = new THREE.BufferGeometry();
    gripGeo.setAttribute('position', new THREE.BufferAttribute(this.gripBeamPts, 3));
    this.gripBeam = new THREE.Line(
      gripGeo,
      new THREE.LineBasicMaterial({ color: 0x86c8ff, transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.gripBeam.frustumCulled = false;
    this.gripBeam.visible = false;
    game.scene.add(this.gripBeam);
  }

  /** Hide Speed Force & Force Grip visuals immediately (e.g. when entering a vehicle or dying). */
  clearFlashVisuals() {
    this.flashActive = false;
    this.flashIntensity = 0;
    this.flashCharge = 0;
    this.flashBank = 0;
    this.flashWaterRun = false;
    for (const b of this.flashBolts) b.line.visible = false;
    this.flashLight.intensity = 0;
    this.releaseForceGrip(false);
    this.avatar.body.rotation.set(0, 0, 0);
  }

  /** Backward-compatible alias for any callers referencing `.humanoid`. */
  get humanoid() { return this.avatar; }
  get saberOn() { return this.avatar.saber.on; }
  get forward() { return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
  get isRolling() { return this.rollT > 0; }

  place(x: number, z: number, yaw: number, fromY = 500) {
    const g = this.game.phys.ground(x, z, fromY, _g);
    const minY = this.game.phys.suppressIsland ? g.h : Math.max(g.h, WATER_LEVEL - 1.4);
    this.pos.set(x, minY, z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.game.cam.yaw = yaw;
    this.avatar.jeans?.reset();
    this.avatar.gear?.reset();
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3) {
    a.copy(this.pos).y += 0.25;
    b.copy(this.pos).y += 1.65;
  }

  /** True if the player blocks an incoming melee/ranged attack from `from`. */
  isBlocking(from: THREE.Vector3): boolean {
    if (this.mode !== 'foot' || this.dead || this.isRolling || !this.saberOn || this.avatar.saber.extended < 0.85) return false;
    if (this.swing && this.swing.kind !== 'normal') return false;
    if (this.swing && this.swing.t / this.swing.dur < 0.78) return false;
    _d.copy(from).sub(this.pos); _d.y = 0;
    if (_d.lengthSq() < 1e-6) return true;
    _d.normalize();
    const c = _d.dot(this.forward);
    return c > (this.blockHeld ? -0.4 : 0.2);
  }

  /** Perfect parry window: manual block tapped within 0.24 s of impact. */
  isPerfectParry(): boolean {
    return this.blockHeld && (this.game.time - this.blockStartTime) < 0.24;
  }

  onBlocked(perfect = false) {
    this.autoBlock = 1;
    if (perfect) {
      this.force = Math.min(100, this.force + 22);
      this.game.hitStop(0.055);
      this.game.cam.shake(0.45);
      this.game.input.rumble(140, 0.7, 0.8);
      this.game.hud.toast('PERFECT PARRY!', '#7fffff');
    } else {
      this.game.hitStop(0.03);
      this.game.cam.shake(0.22);
      this.game.input.rumble(80, 0.4, 0.4);
    }
  }

  takeDamage(n: number) {
    if (this.dead || this.isRolling) return;
    this.health -= n;
    this.lastHurt = this.game.time;
    this.game.hud.hurt();
    this.game.cam.shake(0.35);
    this.game.input.rumble(130, 0.5, 0.75);
    if (this.health <= 0) {
      this.health = 0;
      this.dead = true;
      this.deadT = 3.0;
      this.swing = null;
      this.lockTarget = null;
      this.avatar.oneShot('Death01', { hold: true });
      this.game.research.log('player_down', { mode: this.mode });
      if (this.mode !== 'foot') this.game.forceFoot();
    } else {
      this.avatar.oneShot('Hit_Chest', { timeScale: 1.25 });
    }
  }

  private toggleLockOn() {
    if (this.lockTarget && this.lockTarget.alive) {
      this.lockTarget = null;
      return;
    }
    let best: GroundEnemy | null = null, bestD = 26;
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      const d = e.pos.distanceTo(this.pos);
      if (d < bestD) { bestD = d; best = e; }
    }
    this.lockTarget = best;
    if (best) this.game.hud.toast('Locked onto target', '#ffd84f');
  }

  // ------------------------------------------------------------------ per-frame input
  footPre(_dt: number) {
    const inp = this.game.input;
    const sab = this.avatar.saber;
    if (this.dead) return;

    if (this.lockTarget && (!this.lockTarget.alive || this.lockTarget.pos.distanceTo(this.pos) > 34)) {
      this.lockTarget = null;
    }

    // Ignite / holster blade: Q or D-pad Right
    if (inp.pressed('KeyQ') || inp.padPressed(PAD.RIGHT)) {
      sab.on = !sab.on;
      this.game.audio.ignite(sab.on);
      this.game.input.rumble(70, 0.25, 0.2);
      this.game.hud.toast(sab.on ? `Blade ignited (${STANCES[this.stance].name})` : 'Blade holstered', sab.on ? STANCES[this.stance].color : '#ffffff');
      this.game.research.log('blade_toggle', { on: sab.on });
    }

    // Cycle stance: E or LB (Fast -> Medium -> Strong -> Dual-Blade Staff!)
    if (sab.on && (inp.pressed('KeyE') || inp.padPressed(PAD.LB))) {
      this.stance = (this.stance + 1) % STANCES.length;
      sab.staffMode = !!STANCES[this.stance].isStaff;
      this.game.audio.ignite(true);
      this.game.hud.toast(sab.staffMode ? 'Dual-Blade Lightsaber Staff!' : `${STANCES[this.stance].name} stance`, STANCES[this.stance].color);
    }
    // Quick toggle Dual-Blade Staff on KeyU or D-pad Left when saber is lit
    if (sab.on && (inp.pressed('KeyU') || inp.padPressed(PAD.LEFT))) {
      if (STANCES[this.stance].isStaff) { this.stance = 1; sab.staffMode = false; }
      else { this.stance = 3; sab.staffMode = true; }
      this.game.audio.ignite(true);
      this.game.hud.toast(sab.staffMode ? 'Dual-Blade Lightsaber Staff!' : 'Single Blade (Medium)', STANCES[this.stance].color);
    }

    // Lock-on: Tab or R3
    if (inp.pressed('Tab') || inp.padPressed(PAD.R3)) {
      this.toggleLockOn();
    }

    // Force Push (tap G / tap RB) & Force Unleashed Telekinesis Grip (hold V / MMB / hold RB while saber equipped!)
    const mv = inp.move();
    const moving = Math.hypot(mv.x, mv.y) > 0.25;
    const rbDown = inp.padDown(PAD.RB);
    if (sab.on && rbDown) {
      this.rbHoldT += Math.max(_dt, 1 / 60);
    } else {
      if (this.rbWasDown && this.rbHoldT > 0 && this.rbHoldT < 0.22 && !this.gripTarget) {
        this.forcePush();
      }
      this.rbHoldT = 0;
    }
    this.rbWasDown = rbDown;
    if (inp.pressed('KeyG') || (!sab.on && inp.padPressed(PAD.RB))) {
      this.forcePush();
    }

    const wantGrip = sab.on && !this.isRolling && !this.dead && (
      inp.down('KeyV') || inp.mouseDown(1) || (rbDown && this.rbHoldT >= 0.16)
    );
    if (wantGrip && !this.gripHeld) {
      this.tryStartForceGrip();
    } else if (!wantGrip && this.gripHeld) {
      this.releaseForceGrip(true);
    }
    this.gripHeld = wantGrip;
    if (this.gripTarget) {
      this.gripHoldT += Math.max(_dt, 1 / 60);
      // Track active directional push/whip input for Force Throw!
      const camYaw = this.game.cam.yaw;
      const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
      const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
      const stickX = inp.pad.connected ? inp.pad.lx : mv.x;
      const stickY = inp.pad.connected ? -inp.pad.ly : mv.y;
      if (Math.hypot(stickX, stickY) > 0.18) {
        this.gripDist = clamp(this.gripDist + stickY * 9.0 * Math.max(_dt, 1 / 60), 3.2, 16.5);
        this.gripSideOff = clamp(this.gripSideOff + stickX * 8.5 * Math.max(_dt, 1 / 60), -5.5, 5.5);
        this.gripThrowDir.set(fx * stickY + rx * stickX, clamp(-this.game.cam.pitch * 0.7 + 0.15, -0.4, 0.75), fz * stickY + rz * stickX).normalize();
      } else {
        this.gripSideOff = damp(this.gripSideOff, 0, 2.5, Math.max(_dt, 1 / 60));
        this.gripThrowDir.set(0, 0, 0);
      }
      if (inp.pad.connected && Math.abs(inp.pad.ry) > 0.12) {
        this.gripHeightOff = clamp(this.gripHeightOff - inp.pad.ry * 7.5 * Math.max(_dt, 1 / 60), 0.7, 7.5);
      }
    }

    // Dodge roll: KeyC / AltLeft or B on gamepad while moving
    if ((inp.pressed('KeyC') || inp.pressed('AltLeft') || (inp.padPressed(PAD.B) && moving)) && this.grounded && !this.swimming && this.rollCD <= 0 && !this.isRolling) {
      this.startRoll(mv.x, mv.y);
    } else if (inp.padPressed(PAD.B) && !moving && !this.gripTarget) {
      this.forcePush();
    }

    if (inp.pressed('Space') || inp.padPressed(PAD.A)) this.jumpQueued = true;

    const prevBlock = this.blockHeld;
    this.blockHeld = sab.on && !this.gripTarget && (inp.mouseDown(2) || inp.pad.lt > 0.45);
    if (this.blockHeld && !prevBlock) this.blockStartTime = this.game.time;

    // "The Flash" Super Speed: hold Ctrl on keyboard, or hold LT / LB (when blade holstered) on gamepad
    const padFlash = !sab.on && (inp.pad.lt > 0.35 || inp.padDown(PAD.LB));
    const kbFlash = inp.down('ControlLeft') || inp.down('ControlRight');
    const wasFlash = this.flashActive;
    this.flashActive = (kbFlash || padFlash) && !this.isRolling && !this.blockHeld && !this.swing && !this.gripTarget;
    if (this.flashActive && !wasFlash) {
      this.game.audio.lightningZap();
      this.game.input.rumble(110, 0.35, 0.45);
    }

    const attackPressed = inp.mousePressed(0) || inp.padPressed(PAD.X) || inp.rtPressed(0.45);
    const attackHeld = inp.mouseDown(0) || inp.padDown(PAD.X) || inp.pad.rt > 0.45;
    this.attackHeld = attackHeld;
    // Spin attack triggers when tapping LMB+RMB together (<0.16s), or RB+X on gamepad — holding RMB to block and then clicking LMB performs a crisp counter-slash instead of accidental spinning!
    const freshBlockTap = this.blockHeld && (this.game.time - this.blockStartTime) < 0.16;
    const spinCombo = freshBlockTap || inp.mousePressed(2) || (inp.padDown(PAD.RB) && inp.padPressed(PAD.X));

    if (attackPressed && !this.isRolling) {
      // SPECTACULAR FLASH SPRINT LIGHTNING ATTACK when attacking out of Flash super-speed!
      if ((this.flashActive || this.flashIntensity > 0.32) && this.flashAttackCD <= 0) {
        this.triggerFlashLightningAttack();
      } else if (this.gripTarget) {
        // Pressing attack while gripping blasts the held object forward like Force Throw!
        this.gripThrowDir.copy(this.game.cam.forward(new THREE.Vector3())).setY(0.18).normalize();
        this.releaseForceGrip(true, 34);
      } else if (!sab.on) {
        sab.on = true;
        this.game.audio.ignite(true);
      } else if (spinCombo && this.spinCD <= 0 && this.force >= 25 && !this.swing) {
        this.startSwing('spin');
      } else if (this.swing) {
        this.queued = true;
      } else if (this.recoverT <= 0) {
        this.startSwing('normal');
      }
    }

    // Jedi Academy hold-to-combo: holding attack repeats a fluid multi-hit combo chain!
    if (sab.on && !this.swing && !this.isRolling && !this.blockHeld && !this.gripTarget && !this.flashActive && this.recoverT <= 0 && attackHeld) {
      this.startSwing('normal');
    }
  }

  private startRoll(mx: number, my: number) {
    const camYaw = this.game.cam.yaw;
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
    let wx = fx * my + rx * mx, wz = fz * my + rz * mx;
    const l = Math.hypot(wx, wz);
    if (l > 0.01) { wx /= l; wz /= l; } else { wx = Math.sin(this.yaw); wz = Math.cos(this.yaw); }
    this.rollDir.set(wx, 0, wz);
    this.yaw = Math.atan2(wx, wz);
    this.rollT = 0.46;
    this.rollCD = 0.85;
    this.swing = null;
    this.avatar.oneShot('Roll', { timeScale: 2.2 });
    this.game.input.rumble(60, 0.25, 0.2);
  }

  private startSwing(kind: 'normal' | 'spin' | 'dfa') {
    const st = STANCES[this.stance];
    const mv = this.game.input.move();
    if (kind === 'normal' && this.stance === 2 && !this.grounded && mv.y > 0.25 && this.vel.y > -2) kind = 'dfa';
    if (kind === 'spin') {
      this.force -= 25; this.spinCD = 2.6;
      this.swing = { u: new THREE.Vector3(), t: 0, dur: 0.56, dmg: 38, kind, hit: new Set(), chain: 0, name: 'spin attack', lungeDone: false, whooshed: false };
    } else if (kind === 'dfa') {
      this.swing = { u: new THREE.Vector3(0, -1, 0), t: 0, dur: 0.62, dmg: 75, kind, hit: new Set(), chain: 0, name: 'death from above', lungeDone: false, whooshed: false };
      this.vel.y = Math.max(this.vel.y, 7.6);
    } else {
      const { u, name } = swingFromInput(mv.x, mv.y, this.chain);
      const isFinisher = this.chain === st.chain - 1;
      this.swing = {
        u, t: 0,
        dur: st.dur * (isFinisher ? 1.08 : 1.0),
        dmg: Math.round(st.dmg * (isFinisher ? 1.18 : 1.0)),
        kind, hit: new Set(), chain: this.chain, name, lungeDone: false, whooshed: false,
      };
      this.chain++;
    }
    this.queued = false;
    this.game.research.log('blade_attack', { kind, stance: st.name, dir: this.swing.name });
  }

  private triggerFlashLightningAttack() {
    this.flashAttackCD = 1.5;
    this.flashStrikeT = 0.48;
    const f = this.forward;
    const strikeCenter = this.pos.clone().addScaledVector(f, 4.2).setY(this.pos.y + 1.15);
    this.flashStrikeOrigin.copy(this.pos).setY(this.pos.y + 1.2);
    this.flashStrikeTargets = [];

    // Blazing forward lightning dash burst!
    this.vel.x = f.x * 26;
    this.vel.z = f.z * 26;
    this.vel.y = Math.max(this.vel.y, 4.2);
    this.avatar.oneShot('Spell_Simple_Shoot', { timeScale: 2.2 });

    // Chain lightning into nearby enemies (up to 13 m!) + radial ground impact bolts
    let hits = 0;
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      const dist = e.pos.distanceTo(strikeCenter);
      if (dist < 13.5) {
        e.damage(78, this.pos);
        const kb = _d.copy(e.pos).sub(this.pos).setY(0).normalize().multiplyScalar(18).setY(6.5);
        e.knockback(kb);
        this.flashStrikeTargets.push(e.pos.clone().setY(e.pos.y + 1.1));
        this.game.fx.burst(e.pos.clone().setY(e.pos.y + 1.1), 0xffe860, 26, 9, { life: 0.42, gravity: 4 });
        hits++;
      }
    }
    // Also blast nearby Force props outward!
    const props = (this.game.world as { forceProps?: ForceProp[] }).forceProps;
    if (props) {
      for (const pr of props) {
        const d = pr.pos.distanceTo(strikeCenter);
        if (d < 13) {
          pr.vel.copy(pr.pos).sub(this.pos).setY(0.45).normalize().multiplyScalar(22);
          pr.thrown = true;
        }
      }
    }
    // Fill remaining lightning arcs with dramatic radial thunderbolts hitting the ground ahead
    while (this.flashStrikeTargets.length < this.flashStrikeBolts.length) {
      const ang = this.yaw + (Math.random() - 0.5) * 1.9;
      const dist = 4.5 + Math.random() * 8.5;
      const gx = this.pos.x + Math.sin(ang) * dist;
      const gz = this.pos.z + Math.cos(ang) * dist;
      const gy = this.game.phys.floorAt(gx, gz) + 0.15;
      this.flashStrikeTargets.push(new THREE.Vector3(gx, gy, gz));
    }

    this.flashShockRing.position.set(strikeCenter.x, this.game.phys.floorAt(strikeCenter.x, strikeCenter.z) + 0.14, strikeCenter.z);
    this.flashShockRing.scale.setScalar(0.8);
    this.flashShockRing.visible = true;

    this.game.fx.burst(strikeCenter, 0xffe44d, 75, 16, { life: 0.52, gravity: 5 });
    this.game.fx.burst(strikeCenter, 0x5ff0ff, 55, 14, { life: 0.48, gravity: 2 });
    this.game.fx.flash(strikeCenter, 0xfff4a0, 3.2, 0.28);
    this.game.audio.lightningStrike();
    this.game.hitStop(0.058);
    this.game.cam.shake(0.72);
    this.game.input.rumble(260, 0.85, 0.95);
    this.game.hud.toast(hits > 0 ? `\u26a1 SPEED FORCE LIGHTNING STRIKE (${hits} HIT!)` : '\u26a1 SPEED FORCE LIGHTNING STRIKE!', '#ffe44d');
    this.game.research.log('flash_lightning_attack', { hits });
  }

  private tryStartForceGrip() {
    if (this.force < 12) return;
    const camPos = this.game.camera.position;
    const camFwd = this.game.cam.forward(new THREE.Vector3());
    let bestScore = 1e9;
    let pick: Player['gripTarget'] = null;

    // Check Force-interactive world props
    const props = (this.game.world as { forceProps?: ForceProp[] }).forceProps;
    if (props) {
      for (const pr of props) {
        _d.copy(pr.pos).sub(camPos);
        const dist = _d.length();
        if (dist > 26 || dist < 1.0) continue;
        const ang = camFwd.angleTo(_d.divideScalar(dist));
        if (ang < 0.48) {
          const score = dist + ang * 22;
          if (score < bestScore) { bestScore = score; pick = { kind: 'prop', prop: pr }; }
        }
      }
    }
    // Also allow gripping live enemies (Stormtroopers / Duelists) like The Force Unleashed!
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      _d.copy(e.pos).setY(e.pos.y + 1.0).sub(camPos);
      const dist = _d.length();
      if (dist > 22 || dist < 1.2) continue;
      const ang = camFwd.angleTo(_d.divideScalar(dist));
      if (ang < 0.42) {
        const score = dist + ang * 20;
        if (score < bestScore) { bestScore = score; pick = { kind: 'enemy', enemy: e }; }
      }
    }

    if (!pick) return;
    this.gripTarget = pick;
    this.gripHoldT = 0;
    this.gripSideOff = 0;
    this.gripVel.set(0, 0, 0);
    this.gripThrowDir.set(0, 0, 0);
    const tPos = pick.kind === 'prop' ? pick.prop.pos : pick.enemy.pos;
    if (pick.kind === 'prop') { pick.prop.held = true; pick.prop.thrown = false; }
    this.gripDist = clamp(tPos.distanceTo(this.pos), 4.0, 13.0);
    this.gripHeightOff = clamp(tPos.y - this.pos.y + 1.4, 1.4, 4.5);
    this.gripPrevPos.copy(tPos);
    this.game.audio.forceGripHum();
    this.game.input.rumble(75, 0.3, 0.25);
    this.game.hud.toast(pick.kind === 'prop' ? `Force Grip: ${pick.prop.name}` : 'Force Grip: Enemy levitated!', '#6fd8ff');
  }

  private releaseForceGrip(allowThrow: boolean, forcedSpeed = 0) {
    if (!this.gripTarget) return;
    const tgt = this.gripTarget;
    this.gripTarget = null;
    this.gripRing.visible = false;
    this.gripBeam.visible = false;

    const releaseVel = this.gripVel.clone();
    const hasDirThrow = allowThrow && (forcedSpeed > 0 || this.gripThrowDir.lengthSq() > 0.05 || releaseVel.length() > 3.6);
    if (hasDirThrow) {
      if (forcedSpeed > 0 || this.gripThrowDir.lengthSq() > 0.05) {
        const spd = forcedSpeed > 0 ? forcedSpeed : clamp(24 + releaseVel.length() * 0.45, 24, 38);
        releaseVel.copy(this.gripThrowDir).normalize().multiplyScalar(spd);
      } else {
        releaseVel.multiplyScalar(2.4).clampLength(16, 38);
      }
      this.game.audio.forcePush();
      this.game.input.rumble(140, 0.55, 0.65);
      this.game.hud.toast('FORCE THROW!', '#80e8ff');
    } else {
      releaseVel.multiplyScalar(0.25);
    }

    if (tgt.kind === 'prop') {
      tgt.prop.held = false;
      tgt.prop.thrown = hasDirThrow;
      tgt.prop.vel.copy(releaseVel);
      tgt.prop.angVel.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
    } else if (tgt.enemy.alive) {
      tgt.enemy.knockback(hasDirThrow ? releaseVel : new THREE.Vector3(0, -1, 0));
      if (hasDirThrow) tgt.enemy.damage(36, this.pos);
    }
  }

  private updateForceProps(h: number) {
    const props = (this.game.world as { forceProps?: ForceProp[] }).forceProps;
    if (!props) return;
    const phys = this.game.phys;

    // Move actively gripped object / enemy smoothly to target air anchor!
    if (this.gripTarget) {
      this.force = Math.max(0, this.force - 6 * h);
      if (this.force <= 1 || (this.gripTarget.kind === 'enemy' && !this.gripTarget.enemy.alive)) {
        this.releaseForceGrip(false);
      } else {
        const camYaw = this.game.cam.yaw;
        const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
        const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
        const pitchLift = clamp(-this.game.cam.pitch * this.gripDist * 0.85, -1.2, 6.5);
        const goalX = this.pos.x + fx * this.gripDist + rx * this.gripSideOff;
        const goalZ = this.pos.z + fz * this.gripDist + rz * this.gripSideOff;
        const floorY = phys.floorAt(goalX, goalZ);
        const goalY = Math.max(floorY + 1.1, this.pos.y + this.gripHeightOff + pitchLift);
        const tgtPos = this.gripTarget.kind === 'prop' ? this.gripTarget.prop.pos : this.gripTarget.enemy.pos;
        const k = 1 - Math.exp(-11 * h);
        const nx = tgtPos.x + (goalX - tgtPos.x) * k;
        const ny = tgtPos.y + (goalY - tgtPos.y) * k;
        const nz = tgtPos.z + (goalZ - tgtPos.z) * k;
        const instVx = (nx - this.gripPrevPos.x) / Math.max(h, 0.001);
        const instVy = (ny - this.gripPrevPos.y) / Math.max(h, 0.001);
        const instVz = (nz - this.gripPrevPos.z) / Math.max(h, 0.001);
        this.gripVel.set(
          damp(this.gripVel.x, instVx, 10, h),
          damp(this.gripVel.y, instVy, 10, h),
          damp(this.gripVel.z, instVz, 10, h),
        );
        tgtPos.set(nx, ny, nz);
        this.gripPrevPos.set(nx, ny, nz);
        if (this.gripTarget.kind === 'prop') {
          this.gripTarget.prop.vel.set(0, 0, 0);
          this.gripTarget.prop.mesh.position.copy(tgtPos);
          this.gripTarget.prop.mesh.rotation.x += h * 1.4;
          this.gripTarget.prop.mesh.rotation.y += h * 2.1;
        } else {
          this.gripTarget.enemy.vel.set(0, 0, 0);
          this.gripTarget.enemy.stagger?.(0.3);
        }
      }
    }

    // Physics for all free/thrown ForceProps (gravity, ground bounce, enemy smash impacts!)
    for (const pr of props) {
      if (pr.held) continue;
      if (pr.vel.lengthSq() > 0.02 || pr.pos.y > phys.floorAt(pr.pos.x, pr.pos.z) + pr.radius + 0.04) {
        pr.vel.y -= 18 * h;
        pr.pos.addScaledVector(pr.vel, h);
        pr.mesh.rotation.x += pr.angVel.x * h;
        pr.mesh.rotation.y += pr.angVel.y * h;
        pr.mesh.rotation.z += pr.angVel.z * h;
        const gh = phys.floorAt(pr.pos.x, pr.pos.z) + pr.radius;
        if (pr.pos.y <= gh) {
          pr.pos.y = gh;
          if (Math.abs(pr.vel.y) > 4.5) {
            this.game.fx.burst(pr.pos.clone(), 0xd8d0c0, 14, 5, { life: 0.35 });
            this.game.audio.hit();
          }
          pr.vel.y = Math.abs(pr.vel.y) > 2.4 ? -pr.vel.y * 0.32 : 0;
          pr.vel.x *= Math.exp(-6 * h);
          pr.vel.z *= Math.exp(-6 * h);
          pr.angVel.multiplyScalar(Math.exp(-5 * h));
          if (pr.vel.lengthSq() < 1.5) pr.thrown = false;
        }
        // Thrown prop smashes enemies for massive damage!
        if (pr.thrown && pr.vel.lengthSq() > 36) {
          for (const e of this.game.enemies.ground) {
            if (!e.alive) continue;
            if (e.pos.distanceTo(pr.pos) < pr.radius + e.radius + 0.85) {
              e.damage(85, this.pos);
              e.knockback(pr.vel.clone().setY(6).clampLength(10, 22));
              this.game.fx.burst(pr.pos, 0xffe090, 32, 9, { life: 0.45 });
              this.game.audio.clash();
              this.game.cam.shake(0.38);
              pr.vel.multiplyScalar(-0.25);
              pr.thrown = false;
              break;
            }
          }
        }
        // Respawn prop back home if thrown deep into the sea
        if (pr.pos.y < WATER_LEVEL - 4) {
          pr.pos.copy(pr.home);
          pr.vel.set(0, 0, 0);
          pr.angVel.set(0, 0, 0);
          pr.thrown = false;
        }
        pr.mesh.position.copy(pr.pos);
      }
    }
  }

  private forcePush() {
    if (this.pushCD > 0 || this.force < 28) return;
    this.force -= 28; this.pushCD = 1.4;
    const f = this.forward;
    const chest = this.pos.clone().add(new THREE.Vector3(0, 1.25, 0));
    this.game.fx.burst(chest.clone().addScaledVector(f, 1.5), 0x9fd8ff, 55, 13, { life: 0.45, gravity: 0 });
    this.game.fx.flash(chest.clone().addScaledVector(f, 1.1), 0x8ad8ff, 1.4, 0.22);
    this.game.audio.forcePush();
    this.game.cam.shake(0.28);
    this.game.input.rumble(140, 0.5, 0.7);
    this.avatar.oneShot('Spell_Simple_Shoot', { timeScale: 1.8 });
    let n = 0;
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      _d.copy(e.pos).sub(this.pos); const dist = _d.length(); _d.y = 0; _d.normalize();
      if (dist < 12.5 && _d.dot(f) > 0.55) { e.knockback(_d.clone().multiplyScalar(17).setY(5.5)); n++; }
    }
    for (const b of this.game.bolts.list) {
      if (!b.active || b.team !== 'enemy') continue;
      _d.copy(b.pos).sub(chest); const dist = _d.length(); _d.normalize();
      if (dist < 13 && _d.dot(f) > 0.35) { b.vel.reflect(_d).multiplyScalar(1.2); b.team = 'player'; b.deflected = true; }
    }
    this.game.research.log('force_push', { affected: n });
  }

  // ------------------------------------------------------------------ fixed-step physics
  footFixed(h: number) {
    const game = this.game, inp = game.input, phys = game.phys;
    if (this.dead) {
      this.deadT -= h;
      this.vel.x *= 0.9; this.vel.z *= 0.9;
      if (this.deadT <= 0) this.respawn();
      return;
    }
    this.spinCD -= h; this.pushCD -= h; this.recoverT -= h; this.rollCD -= h; this.flashAttackCD -= h;
    this.force = Math.min(100, this.force + 12 * h);
    if (game.time - this.lastHurt > 4.5) this.health = Math.min(100, this.health + 6 * h);
    this.updateForceProps(h);

    if (this.rollT > 0) {
      this.rollT -= h;
      const spd = 9.2 * (0.55 + 0.45 * (this.rollT / 0.46));
      this.vel.x = this.rollDir.x * spd;
      this.vel.z = this.rollDir.z * spd;
    } else {
      const mv = inp.move();
      const camYaw = game.cam.yaw;
      const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
      const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
      let wx = fx * mv.y + rx * mv.x, wz = fz * mv.y + rz * mv.x;
      const ml = Math.hypot(wx, wz);
      if (ml > 1) { wx /= ml; wz /= ml; }
      const sprint = inp.down('ShiftLeft') || inp.padDown(PAD.L3);
      if (this.flashActive) this.flashCharge = Math.min(1, this.flashCharge + h * 3.1);
      else this.flashCharge = Math.max(0, this.flashCharge - h * 4.5);

      let speed = sprint ? 8.6 : 5.3;
      if (this.saberOn) speed = sprint ? 7.8 : 5.5;
      if (this.flashCharge > 0.01 && !this.swing && !this.blockHeld) {
        // The Flash super speed ramp up to 48 m/s (~173 km/h)
        const flashTop = 18 + 30 * (this.flashCharge * this.flashCharge * (3 - 2 * this.flashCharge));
        speed = Math.max(speed, flashTop);
      }
      if (this.swing) speed *= this.swing.kind === 'spin' ? 0.60 : STANCES[this.stance].moveMul;
      if (this.blockHeld) speed *= 0.68;
      if (this.swimming && !this.flashWaterRun) speed = 2.8;
      const tx = wx * speed, tz = wz * speed;
      const acc = this.flashCharge > 0.15 ? 115 : this.saberOn && this.grounded ? 68 : (this.grounded || this.swimming ? 46 : 9);
      const dvx = tx - this.vel.x, dvz = tz - this.vel.z;
      const dl = Math.hypot(dvx, dvz), maxD = acc * h;
      if (dl > maxD) { this.vel.x += (dvx / dl) * maxD; this.vel.z += (dvz / dl) * maxD; }
      else { this.vel.x = tx; this.vel.z = tz; }

      // Forward lunge during swing windup -> strike (with soft melee magnetic aim toward nearby enemy!)
      if (this.swing && !this.swing.lungeDone && this.swing.t >= this.swing.dur * 0.16) {
        this.swing.lungeDone = true;
        let aimTarget: GroundEnemy | null = this.lockTarget?.alive ? this.lockTarget : null;
        if (!aimTarget) {
          let bestD = 5.5;
          for (const e of game.enemies.ground) {
            if (!e.alive) continue;
            const d = e.pos.distanceTo(this.pos);
            if (d < bestD) { bestD = d; aimTarget = e; }
          }
        }
        if (aimTarget) {
          const toE = _d.copy(aimTarget.pos).sub(this.pos);
          if (toE.lengthSq() > 0.25) {
            this.yaw = Math.atan2(toE.x, toE.z);
          }
        }
        const f = this.forward;
        const lunge = this.swing.kind === 'spin' ? 4.5 : STANCES[this.stance].lunge;
        const distToTarget = aimTarget ? aimTarget.pos.distanceTo(this.pos) : 99;
        const clampedLunge = distToTarget < 1.85 ? lunge * 0.25 : lunge;
        this.vel.x += f.x * clampedLunge;
        this.vel.z += f.z * clampedLunge;
      }

      // Facing: locked onto duel target > strafe-locked to camera when blade lit > movement direction
      const prevYaw = this.yaw;
      if (this.lockTarget && this.lockTarget.alive && !this.flashActive) {
        const toT = _d.copy(this.lockTarget.pos).sub(this.pos);
        this.yaw = dampAngle(this.yaw, Math.atan2(toT.x, toT.z), 18, h);
      } else if (this.saberOn && !this.flashActive) {
        this.yaw = dampAngle(this.yaw, camYaw, 18, h);
      } else if (ml > 0.1) {
        this.yaw = dampAngle(this.yaw, Math.atan2(wx, wz), this.flashActive ? 16 : 12, h);
      }
      // Compute banking lean into turns at super speed
      let dyaw = this.yaw - prevYaw;
      if (dyaw > Math.PI) dyaw -= Math.PI * 2;
      if (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const wantBank = this.flashCharge > 0.1 && ml > 0.1 ? clamp(-(dyaw / Math.max(h, 0.001)) * 0.085, -0.48, 0.48) : 0;
      this.flashBank = damp(this.flashBank, wantBank, 10, h);
    }

    if (this.jumpQueued) {
      if ((this.grounded || this.flashWaterRun) && !this.swimming && !this.isRolling) {
        this.vel.y = this.flashCharge > 0.35 ? 11.4 : (this.saberOn ? 7.2 : 6.4);
        this.grounded = false;
        this.flashWaterRun = false;
      }
      this.jumpQueued = false;
    }
    this.vel.y -= 18 * h;

    const oldX = this.pos.x, oldZ = this.pos.z, oldY = this.pos.y;
    this.pos.addScaledVector(this.vel, h);
    phys.pushOut(this.pos, 0.35, 1.7, 0.55);

    const g = phys.ground(this.pos.x, this.pos.z, oldY + 0.65, _g);
    const stepCap = this.flashCharge > 0.25 ? 1.15 : 0.6;
    if (this.grounded && g.h > oldY + stepCap) {
      this.pos.x = oldX; this.pos.z = oldZ;
    } else if (g.structure && g.normal.y < 0.55 && g.h > oldY + 0.05 && this.grounded && this.flashCharge < 0.25) {
      this.pos.x = oldX; this.pos.z = oldZ;
    }
    const g2 = phys.ground(this.pos.x, this.pos.z, Math.max(oldY, this.pos.y) + 0.85, _g);
    const snap = this.grounded ? (this.flashCharge > 0.25 ? 0.65 : 0.35) : 0;
    if (this.pos.y <= g2.h + snap && this.vel.y <= 0.01) {
      if (!this.grounded && this.swing?.kind === 'dfa') this.dfaImpact();
      this.pos.y = g2.h; this.vel.y = 0; this.grounded = true;
    } else {
      this.grounded = false;
    }

    // Flash hydroplane: run right across the ocean surface when moving fast!
    const horizSpd = Math.hypot(this.vel.x, this.vel.z);
    this.swimming = false;
    this.flashWaterRun = false;
    if (g2.h < WATER_LEVEL - 0.1 && this.flashCharge > 0.2 && horizSpd > 13 && this.pos.y <= WATER_LEVEL + 0.35 && this.vel.y <= 0.1) {
      this.pos.y = WATER_LEVEL + 0.04;
      this.vel.y = 0;
      this.grounded = true;
      this.flashWaterRun = true;
    } else if (g2.h < WATER_LEVEL - 1.4 && this.pos.y < WATER_LEVEL - 1.4) {
      this.pos.y = WATER_LEVEL - 1.4; this.vel.y = Math.max(0, this.vel.y); this.swimming = true; this.grounded = false;
    }
    this.clampWorld();

    // Swing progression + authentic Jedi Academy hold-to-chain transition window
    if (this.swing) {
      this.swing.t += h;
      if (!this.swing.whooshed && this.swing.t >= this.swing.dur * 0.18) {
        this.swing.whooshed = true;
        const basePitch = this.stance === 2 ? 1.42 : this.stance === 0 ? 0.90 : 1.12;
        game.audio.swing(basePitch + this.swing.chain * 0.06);
      }
      const st = STANCES[this.stance];
      const wantsChain = this.swing.kind === 'normal' && (this.queued || this.attackHeld) && this.chain < st.chain;
      // In JKA, chained attacks blend smoothly out of the strike follow-through (~78% of duration)
      const chainReady = wantsChain && this.swing.t >= this.swing.dur * 0.78;
      const done = this.swing.kind === 'dfa' ? this.grounded && this.swing.t > 0.25 : this.swing.t >= this.swing.dur;
      if (chainReady) {
        this.swing = null;
        this.startSwing('normal');
      } else if (done) {
        const kind = this.swing.kind;
        this.swing = null;
        if (kind === 'normal' && wantsChain) this.startSwing('normal');
        else { this.chain = 0; this.recoverT = st.recover; this.queued = false; }
      }
    } else if (this.recoverT < -0.45) {
      this.chain = 0;
    }

    this.updateBladeHits();
  }

  private dfaImpact() {
    const p = this.pos.clone();
    this.game.fx.burst(p.clone().setY(p.y + 0.25), 0xffe0a0, 85, 11, { life: 0.65 });
    this.game.fx.flash(p.clone().setY(p.y + 0.5), 0xffb060, 2.2, 0.25);
    this.game.cam.shake(0.65);
    this.game.hitStop(0.055);
    this.game.input.rumble(200, 0.8, 1.0);
    this.game.audio.clash();
    for (const e of this.game.enemies.ground) {
      if (!e.alive) continue;
      const d = e.pos.distanceTo(p);
      if (d < 4.2) {
        e.damage(68, this.pos);
        _d.copy(e.pos).sub(p).setY(0).normalize();
        e.knockback(_d.multiplyScalar(10).setY(4.5));
      }
    }
  }

  private updateBladeHits() {
    const sab = this.avatar.saber;
    const pose = bladePose(this.swing, this.stance, Math.max(this.blockHeld ? 1 : 0, this.autoBlock), _h, _d, this.game.time);
    this.bladeActive = pose.active;
    this.lastTwistYaw = pose.twistYaw;
    this.lastTwistPitch = pose.twistPitch;

    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    this.bladeA.set(this.pos.x + _h.x * c + _h.z * s, this.pos.y + _h.y, this.pos.z - _h.x * s + _h.z * c);
    const dx = _d.x * c + _d.z * s, dz = -_d.x * s + _d.z * c;
    this.bladeB.set(this.bladeA.x + dx * sab.length, this.bladeA.y + _d.y * sab.length, this.bladeA.z + dz * sab.length);
    const rearTip = sab.staffMode
      ? new THREE.Vector3(this.bladeA.x - dx * (sab.length + 0.42), this.bladeA.y - _d.y * (sab.length + 0.42), this.bladeA.z - dz * (sab.length + 0.42))
      : null;

    if (!this.swing || !this.bladeActive || !sab.on) return;

    // Ground scorch sparks if either blade tip grazes the floor
    const gh = this.game.phys.floorAt(this.bladeB.x, this.bladeB.z);
    if (this.bladeB.y < gh + 0.2 && Math.random() < 0.35) {
      this.game.fx.burst(new THREE.Vector3(this.bladeB.x, gh + 0.05, this.bladeB.z), 0xffb860, 4, 4, { life: 0.25 });
    }

    for (const e of this.game.enemies.ground) {
      if (!e.alive || this.swing.hit.has(e)) continue;
      if (e.pos.distanceToSquared(this.pos) > 22) continue;
      e.capsule(_a, _b);
      const dFront = segSegDist(this.bladeA, this.bladeB, _a, _b);
      const dRear = rearTip ? segSegDist(this.bladeA, rearTip, _a, _b) : 99;
      if (Math.min(dFront, dRear) < e.radius + 0.12) {
        this.swing.hit.add(e);
        const mid = _a.clone().lerp(_b, 0.55);
        if (e.tryBlock(this.pos, STANCES[this.stance].blockBreak)) {
          this.game.fx.burst(mid, 0xfff2b0, 40, 8, { life: 0.4 });
          this.game.fx.flash(mid, 0xffffff, 0.9, 0.14);
          this.game.audio.clash();
          this.game.hitStop(0.042);
          this.game.cam.shake(0.32);
          this.game.input.rumble(110, 0.6, 0.65);
          // Slight mutual recoil on clash
          const back = _d.copy(this.pos).sub(e.pos).setY(0).normalize();
          this.vel.addScaledVector(back, 3.2);
          if (this.swing.kind === 'normal' && this.stance < 2) {
            this.swing = null; this.recoverT = 0.2; this.chain = 0;
          }
          return;
        }
        e.damage(this.swing.dmg, this.pos);
        this.game.fx.burst(mid, 0xffa060, 26, 6, { life: 0.42 });
        this.game.fx.flash(mid, STANCES[this.stance].hex, 0.65, 0.12);
        this.game.audio.hit();
        this.game.hitStop(this.stance === 2 ? 0.052 : 0.032);
        this.game.cam.shake(this.stance === 2 ? 0.42 : 0.2);
        this.game.input.rumble(this.stance === 2 ? 150 : 85, 0.5, this.stance === 2 ? 0.85 : 0.45);
      }
    }
  }

  private respawn() {
    this.dead = false;
    this.health = 100; this.force = 100;
    this.avatar.clearShot(0);
    this.avatar.play('Idle_Loop', 0);
    this.place(this.respawnPoint.x, this.respawnPoint.z, this.yaw);
  }

  clampWorld() {
    const lim = this.game.order66?.active ? 2600 : 1350;
    this.pos.x = clamp(this.pos.x, -lim, lim);
    this.pos.z = clamp(this.pos.z, -lim, lim);
  }

  // ------------------------------------------------------------------ render-rate visuals
  footFrame(dt: number) {
    const av = this.avatar, sab = av.saber;
    av.setVisible(true);
    av.root.position.copy(this.pos);
    av.root.rotation.set(0, this.yaw, 0);

    if (this.dead) {
      this.clearFlashVisuals();
      av.update(dt);
      sab.on = false;
      sab.update(dt, true, false);
      return;
    }

    const horiz = Math.hypot(this.vel.x, this.vel.z);
    this.autoBlock = Math.max(0, this.autoBlock - dt * 3.5);
    const wantBlock = this.blockHeld ? 1 : this.autoBlock;
    this.blockBlend = dt > 0 ? damp(this.blockBlend, wantBlock, 18, dt) : wantBlock;
    const armed = sab.on || sab.extended > 0;

    // Smooth Flash intensity driven by charge + movement speed
    const speedRatio = clamp((horiz - 9) / 34, 0, 1);
    const targetFlash = this.flashActive ? Math.max(0.28, this.flashCharge * (0.42 + 0.58 * speedRatio)) : 0;
    this.flashIntensity = dt > 0 ? damp(this.flashIntensity, targetFlash, 10, dt) : targetFlash;

    // Compute movement relative to character facing for crisp combat strafing & backpedaling
    const sinY = Math.sin(this.yaw), cosY = Math.cos(this.yaw);
    const localFwd = horiz > 0.15 ? (this.vel.x * sinY + this.vel.z * cosY) / horiz : 0;
    const localRight = horiz > 0.15 ? (-this.vel.x * cosY + this.vel.z * sinY) / horiz : 0;

    if (!this.isRolling) {
      // Cap locomotion speed arg at 21 so Flash runs at a fierce ~3.1x cadence without jittering
      av.locomotion(Math.min(horiz, 21), this.grounded, this.swimming, this.vel.y, armed && !this.flashActive, this.blockHeld, localFwd, localRight);
    }

    // Layer athletic Flash forward lean / cornering bank OR grounded defensive block brace
    if (this.flashIntensity > 0.05 && horiz > 6) {
      const fwdLean = 0.24 * this.flashIntensity * speedRatio;
      av.body.rotation.set(fwdLean, 0, this.flashBank);
    } else if (armed && !this.isRolling && this.grounded) {
      av.body.position.y = -this.blockBlend * 0.06;
    }

    av.update(dt);

    // Update 3D Speed Force lightning bolts, lightning strike web, Force Grip visuals & FOV warp
    this.updateFlashFX(dt, horiz, speedRatio);
    this.updateStrikeAndGripFX(dt);

    if (armed && !this.isRolling) {
      const pose = bladePose(this.swing, this.stance, this.blockBlend, _h, _d, this.game.time);
      sab.pose(_h, _d);
      const twoHanded = !this.gripTarget && (STANCES[this.stance].twoHanded || !!this.swing || this.blockBlend > 0.25);
      poseAvatarToSaber(av, twoHanded, pose.twistYaw, pose.twistPitch);
      // Iconic Force Unleashed raised left palm telekinesis pose while gripping!
      if (this.gripTarget) {
        const tgtPos = this.gripTarget.kind === 'prop' ? this.gripTarget.prop.pos : this.gripTarget.enemy.pos;
        const handTarget = this.pos.clone().setY(this.pos.y + 1.38).addScaledVector(this.forward, 0.68).add(_d.set(Math.cos(this.yaw) * 0.24, 0, -Math.sin(this.yaw) * 0.24));
        const pole = this.pos.clone().setY(this.pos.y + 1.05).addScaledVector(this.forward, -0.3);
        av.reachWorld('L', handTarget, pole, 1);
        // Update cyan Force tether from raised left hand to floating object!
        const pts = this.gripBeamPts;
        const segs = pts.length / 3 - 1;
        for (let s = 0; s <= segs; s++) {
          const u = s / segs;
          const arch = Math.sin(u * Math.PI) * 0.25;
          pts[s * 3] = handTarget.x + (tgtPos.x - handTarget.x) * u + (Math.random() - 0.5) * 0.14 * arch;
          pts[s * 3 + 1] = handTarget.y + (tgtPos.y - handTarget.y) * u + arch + (Math.random() - 0.5) * 0.14 * arch;
          pts[s * 3 + 2] = handTarget.z + (tgtPos.z - handTarget.z) * u + (Math.random() - 0.5) * 0.14 * arch;
        }
        (this.gripBeam.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
        this.gripBeam.visible = true;
        this.gripRing.position.copy(tgtPos);
        this.gripRing.rotation.z += dt * 4.5;
        this.gripRing.scale.setScalar(0.85 + Math.sin(this.game.time * 12) * 0.12);
        this.gripRing.visible = true;
        if (dt > 0) {
          this.gripAudioCD -= dt;
          if (this.gripAudioCD <= 0) { this.gripAudioCD = 0.28; this.game.audio.forceGripHum(); }
          if (Math.random() < 0.35) this.game.fx.burst(tgtPos, 0x62d8ff, 2, 2.5, { life: 0.28, gravity: -2 });
        }
      }
    }
    sab.update(dt, armed && !this.isRolling, !!this.swing && this.bladeActive);
  }

  private updateStrikeAndGripFX(dt: number) {
    if (!this.gripTarget) {
      this.gripBeam.visible = false;
      this.gripRing.visible = false;
    }
    if (this.flashStrikeT > 0) {
      this.flashStrikeT = Math.max(0, this.flashStrikeT - dt);
      const life = this.flashStrikeT / 0.48;
      // Expanding golden-cyan electric ground shockwave ring
      const sc = 0.8 + (1 - life) * 14.5;
      this.flashShockRing.scale.setScalar(sc);
      (this.flashShockRing.material as THREE.MeshBasicMaterial).opacity = life * 0.9;
      this.flashShockRing.visible = life > 0.02;
      // Re-jagged the 8 branching chain-lightning bolts
      for (let i = 0; i < this.flashStrikeBolts.length; i++) {
        const b = this.flashStrikeBolts[i];
        const tgt = this.flashStrikeTargets[i];
        b.line.visible = life > 0.02 && !!tgt;
        if (!tgt) continue;
        (b.line.material as THREE.LineBasicMaterial).opacity = Math.min(1, life * 1.6);
        const pts = b.pts;
        const segs = pts.length / 3 - 1;
        for (let s = 0; s <= segs; s++) {
          const u = s / segs;
          const amp = Math.sin(u * Math.PI) * 1.15;
          pts[s * 3] = this.flashStrikeOrigin.x + (tgt.x - this.flashStrikeOrigin.x) * u + (Math.random() - 0.5) * amp;
          pts[s * 3 + 1] = this.flashStrikeOrigin.y + (tgt.y - this.flashStrikeOrigin.y) * u + Math.sin(u * Math.PI) * 1.2 + (Math.random() - 0.5) * amp * 0.7;
          pts[s * 3 + 2] = this.flashStrikeOrigin.z + (tgt.z - this.flashStrikeOrigin.z) * u + (Math.random() - 0.5) * amp;
        }
        (b.line.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      }
    } else if (this.flashShockRing.visible) {
      this.flashShockRing.visible = false;
      for (const b of this.flashStrikeBolts) b.line.visible = false;
    }
  }

  private updateFlashFX(dt: number, horiz: number, speedRatio: number) {
    const inten = this.flashIntensity;
    const active = inten > 0.06;

    // Dynamic FOV warp (70° -> 94°)
    const wantFov = 70 + inten * (10 + speedRatio * 15);
    this.game.camera.fov = dt > 0 ? damp(this.game.camera.fov, wantFov, 7, dt) : wantFov;
    this.game.camera.updateProjectionMatrix();

    if (!active) {
      for (const b of this.flashBolts) b.line.visible = false;
      this.flashLight.intensity = 0;
      return;
    }

    this.flashLight.position.set(this.pos.x, this.pos.y + 1.15, this.pos.z);
    this.flashLight.intensity = (1.6 + Math.sin(this.game.time * 48) * 0.6) * inten;

    // Re-jagged the 5 Speed Force lightning ribbons ~30 times/sec
    this.flashBoltTimer -= dt;
    if (this.flashBoltTimer <= 0) {
      this.flashBoltTimer = 0.032;
      const trailLen = 1.6 + speedRatio * 5.8;
      const vx = horiz > 1.5 ? -this.vel.x / horiz : -Math.sin(this.yaw);
      const vz = horiz > 1.5 ? -this.vel.z / horiz : -Math.cos(this.yaw);
      const rx = -vz, rz = vx;
      for (let bi = 0; bi < this.flashBolts.length; bi++) {
        const b = this.flashBolts[bi];
        b.line.visible = true;
        const pts = b.pts;
        const segs = pts.length / 3 - 1;
        const startY = 0.35 + (bi / this.flashBolts.length) * 1.25 + (Math.random() - 0.5) * 0.25;
        const startSide = (bi % 2 === 0 ? 1 : -1) * (0.28 + Math.random() * 0.24);
        for (let s = 0; s <= segs; s++) {
          const u = s / segs;
          const dist = u * trailLen * (0.7 + (bi % 3) * 0.22);
          const jitter = (0.14 + u * 0.55) * (0.5 + inten * 0.7);
          const side = startSide * (1 - u * 0.4) + (Math.random() - 0.5) * 2 * jitter;
          const yOff = startY + (Math.random() - 0.5) * 2 * jitter * 0.75 + u * 0.25;
          pts[s * 3] = this.pos.x + vx * dist + rx * side;
          pts[s * 3 + 1] = Math.max(this.pos.y + 0.08, this.pos.y + yOff);
          pts[s * 3 + 2] = this.pos.z + vz * dist + rz * side;
        }
        (b.line.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      }
    }

    // Golden sparks + boot dust / water hydroplane spray + periodic lightning crackle
    if (dt > 0) {
      this.flashSparkAcc += dt;
      if (this.flashSparkAcc >= 0.022) {
        this.flashSparkAcc = 0;
        const backX = horiz > 1 ? -this.vel.x / horiz : -Math.sin(this.yaw);
        const backZ = horiz > 1 ? -this.vel.z / horiz : -Math.cos(this.yaw);
        const origin = _a.set(this.pos.x + backX * 0.5, this.pos.y + 0.85, this.pos.z + backZ * 0.5);
        this.game.fx.burst(origin, Math.random() < 0.5 ? 0xffdc40 : 0xff9820, 2 + Math.floor(speedRatio * 3), 3.5 + speedRatio * 4, { life: 0.28, gravity: 0, drag: 3.5 });
        if (this.flashWaterRun) {
          this.game.fx.burst(_b.set(this.pos.x, WATER_LEVEL + 0.1, this.pos.z), 0xc8f0ff, 5, 7, { life: 0.35, gravity: 11 });
        } else if (this.grounded && speedRatio > 0.35) {
          this.game.fx.burst(_b.set(this.pos.x, this.pos.y + 0.12, this.pos.z), 0xffc860, 2, 4.5, { life: 0.22, gravity: 6 });
        }
      }
      this.flashZapCD -= dt;
      if (this.flashZapCD <= 0) {
        this.flashZapCD = 0.26 + Math.random() * 0.35;
        this.game.audio.lightningZap();
        if (speedRatio > 0.4) this.game.input.rumble(45, 0.18, 0.12);
      }
    }
  }
}
