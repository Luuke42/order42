import * as THREE from 'three';

/** Cheap pooled particle system for sparks, explosions and dust. */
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
  }

  burst(p: THREE.Vector3, color: THREE.ColorRepresentation, count: number, speed: number, opts: { life?: number; gravity?: number; drag?: number; up?: number } = {}) {
    const c = new THREE.Color(color);
    for (let k = 0; k < count; k++) {
      const i = this.next; this.next = (this.next + 1) % this.max;
      const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u);
      const s = speed * (0.3 + Math.random() * 0.7);
      this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
      this.vel[i * 3] = r * Math.cos(th) * s; this.vel[i * 3 + 1] = u * s + (opts.up ?? 0); this.vel[i * 3 + 2] = r * Math.sin(th) * s;
      const l = (opts.life ?? 0.5) * (0.5 + Math.random() * 0.8);
      this.life[i] = l; this.maxLife[i] = l;
      this.drag[i] = opts.drag ?? 2; this.grav[i] = opts.gravity ?? 9.8;
      this.col[i * 3] = c.r; this.col[i * 3 + 1] = c.g; this.col[i * 3 + 2] = c.b;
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
  }
}
