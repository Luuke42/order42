import * as THREE from 'three';

interface SmokePuff {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  vel: THREE.Vector3;
  age: number;
  life: number;
  startSize: number;
  endSize: number;
  baseOpacity: number;
  active: boolean;
}

const _burstCol = new THREE.Color();
const _burstDir = new THREE.Vector3();
const _burstU = new THREE.Vector3();
const _burstV = new THREE.Vector3();

/** Cheap pooled particle system for sparks, explosions, dust, and volumetric smoke. */
export class FX {
  private max = 3000;
  private pos = new Float32Array(this.max * 3);
  private col = new Float32Array(this.max * 3);
  private vel = new Float32Array(this.max * 3);
  private life = new Float32Array(this.max);
  private maxLife = new Float32Array(this.max);
  private drag = new Float32Array(this.max);
  private grav = new Float32Array(this.max);
  private next = 0;
  points: THREE.Points;
  private flashes: { m: THREE.Mesh; t: number; dur: number; size: number }[] = [];
  private flashPool: THREE.Mesh[] = [];
  private smokePool: SmokePuff[] = [];
  private smokeNext = 0;
  private smokeTex: THREE.CanvasTexture;
  private readonly maxSmoke = 160;

  constructor(private scene: THREE.Scene) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    const sprite = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 32;
      const x = c.getContext('2d')!;
      const gr = x.createRadialGradient(16, 16, 0, 16, 16, 16);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = gr; x.fillRect(0, 0, 32, 32);
      return new THREE.CanvasTexture(c);
    })();
    const m = new THREE.PointsMaterial({ size: 0.35, map: sprite, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    scene.add(this.points);
    for (let i = 0; i < this.max; i++) this.pos[i * 3 + 1] = -9999;

    // Soft billowy normal-blended smoke puff texture (reads clearly against both bright Hoth snow and dark space!)
    this.smokeTex = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const x = c.getContext('2d')!;
      const gr = x.createRadialGradient(32, 32, 4, 32, 32, 31);
      gr.addColorStop(0, 'rgba(255,255,255,0.92)');
      gr.addColorStop(0.45, 'rgba(235,238,242,0.58)');
      gr.addColorStop(0.78, 'rgba(210,214,220,0.18)');
      gr.addColorStop(1, 'rgba(200,204,210,0)');
      x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
      return new THREE.CanvasTexture(c);
    })();
    for (let i = 0; i < this.maxSmoke; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.smokeTex,
        color: 0x262a30,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.frustumCulled = false;
      scene.add(sprite);
      this.smokePool.push({
        sprite,
        mat,
        vel: new THREE.Vector3(),
        age: 0,
        life: 1,
        startSize: 1,
        endSize: 3,
        baseOpacity: 0.6,
        active: false,
      });
    }
  }

  /** Spawn normal-blended expanding dark/grey smoke puffs for battle-damaged engines & hulls. */
  smoke(
    p: THREE.Vector3,
    driftVel: THREE.Vector3 | null,
    count = 1,
    opts: { color?: THREE.ColorRepresentation; life?: number; startSize?: number; endSize?: number; opacity?: number; spread?: number } = {},
  ) {
    const spread = opts.spread ?? 2.2;
    for (let k = 0; k < count; k++) {
      const s = this.smokePool[this.smokeNext];
      this.smokeNext = (this.smokeNext + 1) % this.maxSmoke;
      s.active = true;
      s.age = 0;
      s.life = (opts.life ?? 0.9) * (0.78 + Math.random() * 0.44);
      s.startSize = (opts.startSize ?? 1.0) * (0.85 + Math.random() * 0.3);
      s.endSize = (opts.endSize ?? 3.8) * (0.85 + Math.random() * 0.3);
      s.baseOpacity = opts.opacity ?? 0.62;
      s.mat.color.set(opts.color ?? 0x20242a);
      s.mat.opacity = s.baseOpacity;
      s.mat.rotation = Math.random() * Math.PI * 2;
      s.sprite.position.set(
        p.x + (Math.random() - 0.5) * 0.45,
        p.y + (Math.random() - 0.5) * 0.45,
        p.z + (Math.random() - 0.5) * 0.45,
      );
      s.sprite.scale.setScalar(s.startSize);
      s.sprite.visible = true;
      if (driftVel) {
        s.vel.set(
          driftVel.x + (Math.random() - 0.5) * spread,
          driftVel.y + (Math.random() - 0.5) * spread + 0.8,
          driftVel.z + (Math.random() - 0.5) * spread,
        );
      } else {
        s.vel.set((Math.random() - 0.5) * spread, 1.4 + Math.random() * spread * 0.5, (Math.random() - 0.5) * spread);
      }
    }
  }

  burst(
    p: THREE.Vector3,
    color: THREE.ColorRepresentation,
    count: number,
    speed: number,
    opts: { life?: number; gravity?: number; drag?: number; up?: number; dir?: THREE.Vector3; spread?: number } = {},
  ) {
    _burstCol.set(color);
    const hasDir = !!(opts.dir && opts.dir.lengthSq() > 1e-6);
    const spread = opts.spread ?? 0.48;
    if (hasDir) {
      _burstDir.copy(opts.dir!).normalize();
      if (Math.abs(_burstDir.y) < 0.92) _burstU.set(-_burstDir.z, 0, _burstDir.x).normalize();
      else _burstU.set(1, 0, 0);
      _burstV.crossVectors(_burstDir, _burstU).normalize();
    }
    for (let k = 0; k < count; k++) {
      const i = this.next; this.next = (this.next + 1) % this.max;
      const s = speed * (0.35 + Math.random() * 0.65);
      this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
      if (hasDir) {
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.random() * spread;
        const cu = Math.cos(ang) * rad;
        const cv = Math.sin(ang) * rad;
        const vx = _burstDir.x + _burstU.x * cu + _burstV.x * cv;
        const vy = _burstDir.y + _burstU.y * cu + _burstV.y * cv;
        const vz = _burstDir.z + _burstU.z * cu + _burstV.z * cv;
        const inv = 1 / (Math.hypot(vx, vy, vz) || 1);
        this.vel[i * 3] = vx * inv * s;
        this.vel[i * 3 + 1] = vy * inv * s + (opts.up ?? 0);
        this.vel[i * 3 + 2] = vz * inv * s;
      } else {
        const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u);
        this.vel[i * 3] = r * Math.cos(th) * s;
        this.vel[i * 3 + 1] = u * s + (opts.up ?? 0);
        this.vel[i * 3 + 2] = r * Math.sin(th) * s;
      }
      const l = (opts.life ?? 0.5) * (0.5 + Math.random() * 0.8);
      this.life[i] = l; this.maxLife[i] = l;
      this.drag[i] = opts.drag ?? 2; this.grav[i] = opts.gravity ?? 9.8;
      this.col[i * 3] = _burstCol.r; this.col[i * 3 + 1] = _burstCol.g; this.col[i * 3 + 2] = _burstCol.b;
    }
  }

  flash(p: THREE.Vector3, color: THREE.ColorRepresentation, size: number, dur = 0.25) {
    let m = this.flashPool.pop();
    if (!m) {
      m = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      this.scene.add(m);
    }
    (m.material as THREE.MeshBasicMaterial).color.set(color);
    m.position.copy(p); m.visible = true;
    this.flashes.push({ m, t: 0, dur, size });
  }

  explosion(p: THREE.Vector3, scale = 1) {
    this.flash(p, 0xffb347, 4 * scale, 0.45);
    this.burst(p, 0xffa040, 80, 18 * scale, { life: 1.0, gravity: 3, drag: 1.5 });
    this.burst(p, 0x555555, 40, 8 * scale, { life: 1.6, gravity: -1, drag: 1 });
  }

  update(dt: number) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.pos[i * 3 + 1] = -9999; continue; }
      const d = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= d; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d - this.grav[i] * dt; this.vel[i * 3 + 2] *= d;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      const f = this.life[i] / this.maxLife[i];
      this.col[i * 3] *= 0.5 + 0.5 * Math.min(1, f * 2) ** (dt * 4);
    }
    const g = this.points.geometry;
    (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    for (let k = this.flashes.length - 1; k >= 0; k--) {
      const f = this.flashes[k];
      f.t += dt;
      const a = f.t / f.dur;
      if (a >= 1) { f.m.visible = false; this.flashPool.push(f.m); this.flashes.splice(k, 1); continue; }
      f.m.scale.setScalar(f.size * (0.4 + a * 0.8));
      (f.m.material as THREE.MeshBasicMaterial).opacity = 1 - a;
    }
    for (let i = 0; i < this.smokePool.length; i++) {
      const s = this.smokePool[i];
      if (!s.active) continue;
      s.age += dt;
      const t = s.age / s.life;
      if (t >= 1) {
        s.active = false;
        s.sprite.visible = false;
        continue;
      }
      const drag = Math.exp(-1.6 * dt);
      s.vel.multiplyScalar(drag);
      s.sprite.position.addScaledVector(s.vel, dt);
      const sz = s.startSize + (s.endSize - s.startSize) * Math.sqrt(t);
      s.sprite.scale.setScalar(sz);
      // Smooth quick fade-in then gradual billowy dissipation
      const fade = t < 0.12 ? t / 0.12 : 1 - (t - 0.12) / 0.88;
      s.mat.opacity = s.baseOpacity * fade * fade;
      s.mat.rotation += dt * 0.45;
    }
  }
}
