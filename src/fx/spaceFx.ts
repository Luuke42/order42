import * as THREE from 'three';
import type { Game } from '../game';
import { cloneFotgModel, FotgModelKey } from '../entities/fotgModels';

const DEBRIS_KEYS: FotgModelKey[] = ['debris01', 'debris02', 'debris03', 'debris04'];

/**
 * 3D Star Wars Hyperspace Tunnel Respawn & Battle-Entry FX
 * Uses the authentic Fate of the Galaxy `hyperspace-tunnel.glb` dual-layer scrolling vortex
 * plus 3D hyper-starlines and sonic reversion boom when launching or respawning a starfighter.
 */
export class HyperspaceTunnelFX {
  readonly group = new THREE.Group();
  private tunnelModel: THREE.Group | null = null;
  private tunnelMats: THREE.MeshStandardMaterial[] = [];
  private streakLines: THREE.LineSegments;
  private streakPos: Float32Array;
  private streakBase: { x: number; y: number; z: number; spd: number }[] = [];
  private flashSprite: THREE.Sprite;
  private flashMat: THREE.SpriteMaterial;
  private active = false;
  private elapsed = 0;
  private duration = 1.45;
  private exitPlayed = false;
  private built = false;

  constructor(private game: Game) {
    this.group.name = 'hyperspace-tunnel-fx';
    this.group.visible = false;

    // 280 additive 3D hyper-starlines streaming past the hull along -Z
    const count = 280;
    this.streakPos = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 5.5 + Math.random() * 24;
      const z = -90 + Math.random() * 220;
      const spd = 220 + Math.random() * 240;
      this.streakBase.push({ x: Math.cos(ang) * rad, y: Math.sin(ang) * rad, z, spd });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.streakPos, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0xc2f2ff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.streakLines = new THREE.LineSegments(geo, mat);
    this.streakLines.frustumCulled = false;
    this.group.add(this.streakLines);

    // Bright cyan-white reversion exit flash ahead of the tunnel nose
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.28, 'rgba(155,235,255,0.9)');
    g.addColorStop(0.62, 'rgba(42,155,255,0.28)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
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
    this.flashSprite.position.set(0, 0, 118);
    this.flashSprite.scale.set(95, 95, 1);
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
          cm.opacity = 0.85;
          cm.blending = THREE.AdditiveBlending;
          cm.side = THREE.DoubleSide;
          cm.depthWrite = false;
          cm.fog = false;
          cm.emissive = new THREE.Color(0x64d6ff);
          cm.emissiveIntensity = 1.9;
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
    // Authentic FotG tunnel spans Z=[-60, +60], radius ~1.5 -> scale wide around player ship!
    m.scale.set(13.5, 13.5, 2.8);
    m.position.set(0, 0, 32);
    this.tunnelModel = m;
    this.group.add(m);
  }

  trigger(duration = 1.45) {
    this.ensureTunnelModel();
    this.active = true;
    this.elapsed = 0;
    this.duration = Math.max(0.75, duration);
    this.exitPlayed = false;
    this.group.visible = true;
    this.game.audio.hyperspaceJump();
  }

  isActive(): boolean {
    return this.active;
  }

  update(dt: number) {
    if (!this.active) return;
    const ship = this.game.activeShip;
    if (!ship || ship.state === 'destroyed') {
      this.active = false;
      this.group.visible = false;
      return;
    }

    this.elapsed += dt;
    const u = Math.min(1, this.elapsed / this.duration);

    // Lock hyperspace tunnel seamlessly onto the player's ship frame!
    this.group.position.copy(ship.pos);
    this.group.quaternion.copy(ship.q);

    // Phase 1 (0..0.72): roaring blue-white hyperspace vortex
    // Phase 2 (0.72..1.0): reversion flash & crisp deceleration out into realspace
    const fadeIn = Math.min(1, u / 0.14);
    const fadeOut = u > 0.72 ? Math.max(0, 1 - (u - 0.72) / 0.28) : 1;
    const env = fadeIn * fadeOut;

    if (this.tunnelModel) {
      this.tunnelModel.rotation.z += dt * (2.6 + (1 - u) * 3.8);
      const shrink = u > 0.74 ? 1 + (u - 0.74) * 2.4 : 1;
      this.tunnelModel.scale.set(13.5 * shrink, 13.5 * shrink, 2.8);
    }

    for (let i = 0; i < this.tunnelMats.length; i++) {
      const m = this.tunnelMats[i];
      m.opacity = env * (i % 2 === 0 ? 0.82 : 0.64);
      if (m.map) {
        m.map.offset.y -= dt * (3.6 + i * 1.4);
        m.map.offset.x += dt * (i % 2 === 0 ? 0.35 : -0.28);
      }
    }

    // Update 3D hyper-starlines streaming past the wings
    const lenScale = 14 + (1 - u) * 34;
    const arr = this.streakPos;
    for (let i = 0; i < this.streakBase.length; i++) {
      const sb = this.streakBase[i];
      sb.z -= sb.spd * (0.45 + env * 0.9) * dt;
      if (sb.z < -95) sb.z += 225;
      const b = i * 6;
      arr[b] = sb.x;
      arr[b + 1] = sb.y;
      arr[b + 2] = sb.z;
      arr[b + 3] = sb.x;
      arr[b + 4] = sb.y;
      arr[b + 5] = sb.z + lenScale;
    }
    (this.streakLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.streakLines.material as THREE.LineBasicMaterial).opacity = env * 0.92;

    // Bright cyan reversion flash peaking at u = 0.74 + sonic boom!
    const flashPeak = u > 0.62 && u < 0.94 ? Math.sin(((u - 0.62) / 0.32) * Math.PI) : 0;
    this.flashMat.opacity = Math.max(0.32 * env, flashPeak * 0.95);
    const fSz = 78 + flashPeak * 125;
    this.flashSprite.scale.set(fSz, fSz, 1);

    if (!this.exitPlayed && u >= 0.68) {
      this.exitPlayed = true;
      this.game.audio.hyperspaceExit();
      this.game.hud.flare('#9eeeff', 0.88, 0.5, 0.5, 0.42);
      this.game.cam.shake(0.32);
    }

    if (u >= 1) {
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
