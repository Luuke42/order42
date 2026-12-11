import * as THREE from 'three';
import type { Game } from '../game';
import { cloneFotgModel, FotgModelKey } from '../entities/fotgModels';

const DEBRIS_KEYS: FotgModelKey[] = ['debris01', 'debris02', 'debris03', 'debris04'];

/**
 * 3D Star Wars Hyperspace Tunnel Respawn & Battle-Entry FX
 * Phase 1 (~1.0s): Pure enclosed lightspeed tunnel using the authentic Fate of the Galaxy
 *   `hyperspace-tunnel.glb` dual-layer scrolling vortex, deep-hyperspace outer enclosure,
 *   glowing bore apex, and 300 streaming 3D hyper-starlines.
 * Phase 2 (~0.72s): Reversion flash, sonic boom, outward vortex expansion, starline contraction,
 *   and realspace reveal (the classic launch exit animation).
 */
export class HyperspaceTunnelFX {
  readonly group = new THREE.Group();
  private enclosureMesh: THREE.Mesh;
  private enclosureMat: THREE.MeshBasicMaterial;
  private tunnelModel: THREE.Group | null = null;
  private tunnelMats: THREE.MeshStandardMaterial[] = [];
  private streakLines: THREE.LineSegments;
  private streakPos: Float32Array;
  private streakBase: { x: number; y: number; z: number; spd: number }[] = [];
  private apexSprite: THREE.Sprite;
  private apexMat: THREE.SpriteMaterial;
  private flashSprite: THREE.Sprite;
  private flashMat: THREE.SpriteMaterial;
  private active = false;
  private elapsed = 0;
  private tunnelDuration = 1.08;
  private exitDuration = 0.72;
  private jumpSoundPlayed = false;
  private exitPlayed = false;
  private built = false;

  constructor(private game: Game) {
    this.group.name = 'hyperspace-tunnel-fx';
    this.group.visible = false;

    // Seamless deep-hyperspace outer ellipsoid shell (blocks external sky/terrain during the 1s tunnel
    // while depthTest keeps the player's own starfighter & cockpit crisp in the foreground)
    const bgCanvas = document.createElement('canvas');
    bgCanvas.width = 256;
    bgCanvas.height = 256;
    const bgCtx = bgCanvas.getContext('2d')!;
    const bgGrad = bgCtx.createLinearGradient(0, 0, 0, 256);
    bgGrad.addColorStop(0, '#072454');
    bgGrad.addColorStop(0.26, '#041638');
    bgGrad.addColorStop(0.62, '#02091d');
    bgGrad.addColorStop(1, '#01040d');
    bgCtx.fillStyle = bgGrad;
    bgCtx.fillRect(0, 0, 256, 256);
    // Smooth periodic cosine bands around circumference so u=0..1 wraps with zero seam
    for (let x = 0; x < 256; x += 2) {
      const a = (x / 256) * Math.PI * 2;
      const wave = 0.5 + 0.3 * Math.sin(a * 5) + 0.2 * Math.cos(a * 11 + 0.9);
      const streakG = bgCtx.createLinearGradient(0, 0, 0, 256);
      streakG.addColorStop(0, `rgba(68, 182, 255, ${(0.22 * wave).toFixed(3)})`);
      streakG.addColorStop(0.45, `rgba(26, 96, 204, ${(0.10 * wave).toFixed(3)})`);
      streakG.addColorStop(1, 'rgba(0, 0, 0, 0)');
      bgCtx.fillStyle = streakG;
      bgCtx.fillRect(x, 0, 2, 256);
    }
    const bgTex = new THREE.CanvasTexture(bgCanvas);
    bgTex.wrapS = THREE.RepeatWrapping;
    bgTex.colorSpace = THREE.SRGBColorSpace;
    this.enclosureMat = new THREE.MeshBasicMaterial({
      map: bgTex,
      side: THREE.BackSide,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    // Align sphere poles along -Z / +Z tunnel bore so longitudinal streaks converge dead-ahead into the apex!
    const encGeo = new THREE.SphereGeometry(1, 36, 24);
    encGeo.rotateX(Math.PI / 2);
    this.enclosureMesh = new THREE.Mesh(encGeo, this.enclosureMat);
    this.enclosureMesh.scale.set(26, 26, 74);
    this.enclosureMesh.position.set(0, 0, 12);
    this.enclosureMesh.renderOrder = 1;
    this.enclosureMesh.frustumCulled = false;
    this.group.add(this.enclosureMesh);

    // 300 additive 3D hyper-starlines streaming past the hull along -Z inside the vortex
    const count = 300;
    this.streakPos = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 4.8 + Math.random() * 15.0;
      const z = -54 + Math.random() * 128;
      const spd = 250 + Math.random() * 240;
      this.streakBase.push({ x: Math.cos(ang) * rad, y: Math.sin(ang) * rad, z, spd });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.streakPos, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0xc8f4ff,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.streakLines = new THREE.LineSegments(geo, mat);
    this.streakLines.renderOrder = 3;
    this.streakLines.frustumCulled = false;
    this.group.add(this.streakLines);

    // Bright cyan-white radial glow texture shared by tunnel bore apex & reversion exit flash
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.26, 'rgba(162,238,255,0.92)');
    g.addColorStop(0.58, 'rgba(48,162,255,0.34)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;

    this.apexMat = new THREE.SpriteMaterial({
      map: tex,
      color: 0x9ce8ff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.apexSprite = new THREE.Sprite(this.apexMat);
    this.apexSprite.position.set(0, 0, 72);
    this.apexSprite.scale.set(46, 46, 1);
    this.apexSprite.renderOrder = 3;
    this.apexSprite.frustumCulled = false;
    this.group.add(this.apexSprite);

    this.flashMat = new THREE.SpriteMaterial({
      map: tex,
      color: 0xb8f0ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.flashSprite = new THREE.Sprite(this.flashMat);
    this.flashSprite.position.set(0, 0, 68);
    this.flashSprite.scale.set(84, 84, 1);
    this.flashSprite.renderOrder = 4;
    this.flashSprite.frustumCulled = false;
    this.group.add(this.flashSprite);

    this.game.scene.add(this.group);
  }

  private ensureTunnelModel() {
    if (this.built) return;
    this.built = true;
    const m = cloneFotgModel('hyperspace_tunnel');
    if (!m) return;
    // Clone materials so UV scroll & opacity animate independently
    this.tunnelMats = [];
    m.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.frustumCulled = false;
        mesh.renderOrder = 2;
        const cloneMat = (src: THREE.Material) => {
          const cm = src.clone() as THREE.MeshStandardMaterial;
          cm.transparent = true;
          cm.opacity = 0.9;
          cm.blending = THREE.AdditiveBlending;
          cm.side = THREE.DoubleSide;
          cm.depthWrite = false;
          cm.fog = false;
          cm.emissive = new THREE.Color(0x6ae0ff);
          cm.emissiveIntensity = 2.05;
          if (cm.map) {
            cm.map = cm.map.clone();
            cm.map.wrapS = THREE.RepeatWrapping;
            cm.map.wrapT = THREE.RepeatWrapping;
            cm.map.repeat.set(2, 4);
            cm.map.needsUpdate = true;
          }
          this.tunnelMats.push(cm);
          return cm;
        };
        mesh.material = Array.isArray(mesh.material)
          ? mesh.material.map(cloneMat)
          : cloneMat(mesh.material);
      }
    });
    // Authentic FotG tunnel spans Z=[-60, +60], radius ~1.35..1.5 -> fits concentrically inside 26m enclosure!
    m.scale.set(15.2, 15.2, 1.15);
    m.position.set(0, 0, 12);
    this.tunnelModel = m;
    this.group.add(m);
  }

  /**
   * Trigger a 2-stage Star Wars hyperspace arrival:
   * 1) `tunnelDuration` (~1.08s) of pure enclosed lightspeed tunnel flight
   * 2) `exitDuration` (~0.72s) reversion flash, boom & tunnel expansion into realspace
   */
  trigger(tunnelDuration = 1.08, exitDuration = 0.72) {
    this.ensureTunnelModel();
    this.active = true;
    this.elapsed = 0;
    this.tunnelDuration = Math.max(0.5, tunnelDuration);
    this.exitDuration = Math.max(0.45, exitDuration);
    this.jumpSoundPlayed = false;
    this.exitPlayed = false;
    this.group.visible = true;

    const ship = this.game.activeShip;
    if (ship) {
      this.group.position.copy(ship.pos);
      this.group.quaternion.copy(ship.q);
      ship.onHyperspaceEnter();
    }

    // Play tunnel roar immediately if gameplay is already live (e.g. respawn);
    // otherwise defer until BattlefrontLoader finishes and `game.isRunning` becomes true!
    if (this.game.isRunning) {
      this.jumpSoundPlayed = true;
      this.game.audio.hyperspaceJump();
    }
    this.syncVisualState(0);
  }

  cancel() {
    this.active = false;
    this.group.visible = false;
  }

  isActive(): boolean {
    return this.active;
  }

  /** True during the ~1s enclosed lightspeed tunnel phase before the realspace reversion flash. */
  isInTunnel(): boolean {
    return this.active && this.elapsed < this.tunnelDuration;
  }

  private syncVisualState(dt: number) {
    const inTunnel = this.elapsed < this.tunnelDuration;
    const tunnelU = Math.min(1, this.elapsed / this.tunnelDuration);
    const exitU = inTunnel ? 0 : Math.min(1, (this.elapsed - this.tunnelDuration) / this.exitDuration);

    // Phase 1 (0..tunnelDuration): 1s enclosed roaring blue-white lightspeed vortex
    // Phase 2 (exitU 0..1): reversion flash, outer enclosure opens, vortex widens & fades into realspace
    const fadeIn = Math.min(1, this.elapsed / 0.09 + 0.35);
    const fadeOut = inTunnel ? 1 : Math.max(0, 1 - exitU);
    const env = Math.min(1, fadeIn) * fadeOut;

    this.enclosureMat.opacity = inTunnel ? 1 : Math.max(0, 1 - exitU / 0.24);
    this.enclosureMesh.visible = this.enclosureMat.opacity > 0.005;

    if (this.tunnelModel) {
      const spinRate = inTunnel ? 4.4 : 2.2 + (1 - exitU) * 2.2;
      this.tunnelModel.rotation.z += dt * spinRate;
      const shrink = inTunnel ? 1 : 1 + exitU * 2.5;
      const zStretch = inTunnel ? 1.15 : 1.15 + exitU * 1.45;
      this.tunnelModel.scale.set(15.2 * shrink, 15.2 * shrink, zStretch);
    }

    for (let i = 0; i < this.tunnelMats.length; i++) {
      const m = this.tunnelMats[i];
      m.opacity = env * (i % 2 === 0 ? 0.92 : 0.74);
      if (m.map && dt > 0) {
        const scrollSpd = inTunnel ? 4.8 + i * 1.6 : (2.2 + i * 0.9) * (1 - exitU * 0.6);
        m.map.offset.y -= dt * scrollSpd;
        m.map.offset.x += dt * (i % 2 === 0 ? 0.42 : -0.34);
      }
    }

    // Update 300 3D hyper-starlines streaming past the wings (long in tunnel -> snap shorter on exit)
    const lenScale = inTunnel ? 44 : 8 + (1 - exitU) * 36;
    const arr = this.streakPos;
    const streakSpeedMult = inTunnel ? 1.35 : 0.45 + fadeOut * 0.85;
    for (let i = 0; i < this.streakBase.length; i++) {
      const sb = this.streakBase[i];
      if (dt > 0) {
        sb.z -= sb.spd * streakSpeedMult * dt;
        if (sb.z < -56) sb.z += 130;
      }
      const b = i * 6;
      arr[b] = sb.x;
      arr[b + 1] = sb.y;
      arr[b + 2] = sb.z;
      arr[b + 3] = sb.x;
      arr[b + 4] = sb.y;
      arr[b + 5] = Math.min(76, sb.z + lenScale);
    }
    (this.streakLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.streakLines.material as THREE.LineBasicMaterial).opacity = env * 0.94;

    // Pulsing bore vanishing-point glow during tunnel -> absorbed into reversion flash on exit
    const pulse = 0.88 + Math.sin(this.elapsed * 18) * 0.12;
    this.apexMat.opacity = inTunnel ? 0.86 * pulse : Math.max(0, (1 - exitU * 2.5) * 0.75);
    const apexSz = (inTunnel ? 46 : 46 + exitU * 60) * pulse;
    this.apexSprite.scale.set(apexSz, apexSz, 1);

    // Pre-reversion buildup in final 0.12s of tunnel -> blinding cyan reversion flash at exitU = 0..0.5!
    const preBuild = inTunnel && tunnelU > 0.88 ? ((tunnelU - 0.88) / 0.12) * 0.45 : 0;
    const exitFlash = !inTunnel && exitU < 0.62 ? Math.sin((exitU / 0.62) * Math.PI) : 0;
    const flashPeak = Math.max(preBuild, exitFlash);
    this.flashMat.opacity = Math.max(0.22 * env, flashPeak * 0.98);
    const fSz = 68 + flashPeak * 135;
    this.flashSprite.scale.set(fSz, fSz, 1);
  }

  update(dt: number) {
    if (!this.active) return;
    const ship = this.game.activeShip;
    if (!ship || ship.state === 'destroyed') {
      this.active = false;
      this.group.visible = false;
      return;
    }

    // Lock hyperspace tunnel seamlessly onto the player's ship frame
    this.group.position.copy(ship.pos);
    this.group.quaternion.copy(ship.q);

    // Do not consume tunnel time during off-screen loading warm-up ticks before gameplay actually begins
    if (!this.game.isRunning) {
      this.syncVisualState(0);
      return;
    }

    if (!this.jumpSoundPlayed) {
      this.jumpSoundPlayed = true;
      this.game.audio.hyperspaceJump();
    }

    this.elapsed += dt;

    if (!this.exitPlayed && this.elapsed >= this.tunnelDuration) {
      this.exitPlayed = true;
      this.game.audio.hyperspaceExit();
      this.game.hud.flare('#9eeeff', 0.88, 0.5, 0.5, 0.42);
      this.game.cam.shake(0.32);
      // Surge forward out of lightspeed into combat cruise!
      ship.speed = Math.max(ship.speed, ship.spec.cruiseMin + ship.spec.cruiseSpan * 0.92);
    }

    this.syncVisualState(dt);

    if (this.elapsed >= this.tunnelDuration + this.exitDuration) {
      this.active = false;
      this.group.visible = false;
    }
  }
}

interface ActiveDebris {
  mesh: THREE.Group;
  vel: THREE.Vector3;
  rotSpd: THREE.Vector3;
  life: number;
  maxLife: number;
  baseScale: number;
  smokeAcc: number;
}

/**
 * Dynamic & Ambient 3D Hull Debris Chunk System using authentic Fate of the Galaxy
 * `debris01..04.glb` scorched warship armor fragments.
 */
export class HullDebrisField {
  readonly group = new THREE.Group();
  private active: ActiveDebris[] = [];
  private maxChunks = 44;

  constructor(private game: Game) {
    this.group.name = 'fotg-hull-debris-fx';
    this.game.scene.add(this.group);
  }

  /** Blast authentic tumbling scorched FotG hull debris chunks outward from an explosion. */
  burst(pos: THREE.Vector3, count = 6, scale = 1.0, speed = 38) {
    this.group.visible = true;
    const n = Math.min(count, 12);
    for (let i = 0; i < n; i++) {
      // Recycle oldest chunk cleanly when at pool cap
      if (this.active.length >= this.maxChunks) {
        const old = this.active.shift()!;
        this.group.remove(old.mesh);
      }
      const key = DEBRIS_KEYS[Math.floor(Math.random() * DEBRIS_KEYS.length)];
      const m = cloneFotgModel(key);
      if (!m) return;

      const s = scale * (0.45 + Math.random() * 0.95);
      m.position.copy(pos);
      m.rotation.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      m.scale.setScalar(s);
      this.group.add(m);

      // Random spherical ejection impulse
      const theta = Math.random() * Math.PI * 2;
      const u = Math.random() * 2 - 1;
      const r = Math.sqrt(1 - u * u);
      const spd = speed * (0.45 + Math.random() * 0.95);
      const vel = new THREE.Vector3(r * Math.cos(theta) * spd, u * spd, r * Math.sin(theta) * spd);
      const rotSpd = new THREE.Vector3(
        (Math.random() - 0.5) * 4.8,
        (Math.random() - 0.5) * 4.8,
        (Math.random() - 0.5) * 4.8,
      );
      const maxLife = 4.5 + Math.random() * 3.8;
      this.active.push({ mesh: m, vel, rotSpd, life: maxLife, maxLife, baseScale: s, smokeAcc: 0 });
    }
  }

  update(dt: number) {
    if (this.active.length === 0) return;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const d = this.active[i];
      d.life -= dt;
      if (d.life <= 0) {
        this.group.remove(d.mesh);
        this.active.splice(i, 1);
        continue;
      }
      d.mesh.position.addScaledVector(d.vel, dt);
      d.vel.multiplyScalar(Math.max(0.85, 1 - dt * 0.28));
      d.mesh.rotation.x += d.rotSpd.x * dt;
      d.mesh.rotation.y += d.rotSpd.y * dt;
      d.mesh.rotation.z += d.rotSpd.z * dt;

      // Trailing fiery ember + dark smoke puffs during first half of flight
      const frac = d.life / d.maxLife;
      if (frac > 0.35) {
        d.smokeAcc += dt;
        if (d.smokeAcc >= 0.14) {
          d.smokeAcc = 0;
          this.game.fx.burst(d.mesh.position, 0xff762a, 1, 5, { life: 0.35, gravity: 0 });
          this.game.fx.burst(d.mesh.position, 0x262c34, 1, 4, { life: 0.75, gravity: 0 });
        }
      }
      // Smooth shrink-out in final 1.2s
      if (d.life < 1.2) {
        d.mesh.scale.setScalar(d.baseScale * Math.max(0.01, d.life / 1.2));
      }
    }
  }

  clear() {
    for (const d of this.active) this.group.remove(d.mesh);
    this.active.length = 0;
  }

  /**
   * Populate an ambient, non-colliding battlefield hull-debris wreckage belt around
   * capital ship broadsides (returns animated references for gentle zero-G drift).
   */
  static buildAmbientWreckage(
    parent: THREE.Group,
    center: THREE.Vector3,
    rx: number,
    ry: number,
    rz: number,
    count: number,
    scaleMin: number,
    scaleMax: number,
    rnd: () => number,
  ): { mesh: THREE.Group; rotSpd: THREE.Vector3 }[] {
    const items: { mesh: THREE.Group; rotSpd: THREE.Vector3 }[] = [];
    for (let i = 0; i < count; i++) {
      const key = DEBRIS_KEYS[i % DEBRIS_KEYS.length];
      const m = cloneFotgModel(key);
      if (!m) continue;
      const ang = rnd() * Math.PI * 2;
      const rad = 0.25 + Math.sqrt(rnd()) * 0.75;
      m.position.set(
        center.x + Math.cos(ang) * rx * rad,
        center.y + (rnd() - 0.5) * 2 * ry,
        center.z + Math.sin(ang) * rz * rad,
      );
      m.rotation.set(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28);
      m.scale.setScalar(scaleMin + rnd() * (scaleMax - scaleMin));
      parent.add(m);
      items.push({
        mesh: m,
        rotSpd: new THREE.Vector3((rnd() - 0.5) * 0.24, (rnd() - 0.5) * 0.24, (rnd() - 0.5) * 0.24),
      });
    }
    return items;
  }
}
