import * as THREE from 'three';
import { assetUrl } from '../core/assetUrl';

export type FlipbookKind = 'explosion' | 'fireball' | 'tie';

interface FlipbookSlot {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  uTime: { value: number };
  uSize: { value: number };
  uGrid: { value: THREE.Vector2 };
  uTotal: { value: number };
  uAlpha: { value: number };
  age: number;
  dur: number;
  baseSize: number;
  active: boolean;
}

interface SmokePuff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  g: number;
  b: number;
  spin: number;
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

/** Cheap pooled particle system for sparks, explosions, dust, and instanced billboarded volumetric smoke. */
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
  private activeSparks = 0;
  points: THREE.Points;
  private flashes: { m: THREE.Mesh; t: number; dur: number; size: number }[] = [];
  private flashPool: THREE.Mesh[] = [];
  private flashGeo = new THREE.SphereGeometry(1, 12, 8);
  private smokePool: SmokePuff[] = [];
  private smokeNext = 0;
  private activeSmokeCount = 0;
  private smokeTex: THREE.CanvasTexture;
  private readonly maxSmoke = 160;
  private smokeOffsetSize = new Float32Array(this.maxSmoke * 4);
  private smokeColorAlpha = new Float32Array(this.maxSmoke * 4);
  private smokeSpin = new Float32Array(this.maxSmoke);
  private smokeOffsetAttr: THREE.InstancedBufferAttribute;
  private smokeColorAttr: THREE.InstancedBufferAttribute;
  private smokeSpinAttr: THREE.InstancedBufferAttribute;
  readonly smokeMesh: THREE.Mesh;
  private flipbookPool: FlipbookSlot[] = [];
  private flipbookNext = 0;
  private flipbookGeo = new THREE.PlaneGeometry(1, 1);
  private flipbookTexCache: Partial<Record<FlipbookKind, THREE.Texture>> = {};

  constructor(private scene: THREE.Scene) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    const sprite = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 32;
      const x = c.getContext('2d');
      if (x) {
        const gr = x.createRadialGradient(16, 16, 0, 16, 16, 16);
        gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = gr; x.fillRect(0, 0, 32, 32);
      }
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
      const x = c.getContext('2d');
      if (x) {
        const gr = x.createRadialGradient(32, 32, 4, 32, 32, 31);
        gr.addColorStop(0, 'rgba(255,255,255,0.92)');
        gr.addColorStop(0.45, 'rgba(235,238,242,0.58)');
        gr.addColorStop(0.78, 'rgba(210,214,220,0.18)');
        gr.addColorStop(1, 'rgba(200,204,210,0)');
        x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
      }
      return new THREE.CanvasTexture(c);
    })();

    // Single InstancedBufferGeometry billboard mesh replaces 160 separate THREE.Sprite draw calls
    const baseQuad = new THREE.PlaneGeometry(1, 1);
    const smokeGeo = new THREE.InstancedBufferGeometry();
    smokeGeo.index = baseQuad.index;
    smokeGeo.setAttribute('position', baseQuad.getAttribute('position'));
    smokeGeo.setAttribute('uv', baseQuad.getAttribute('uv'));
    this.smokeOffsetAttr = new THREE.InstancedBufferAttribute(this.smokeOffsetSize, 4);
    this.smokeOffsetAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeColorAttr = new THREE.InstancedBufferAttribute(this.smokeColorAlpha, 4);
    this.smokeColorAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeSpinAttr = new THREE.InstancedBufferAttribute(this.smokeSpin, 1);
    this.smokeSpinAttr.setUsage(THREE.DynamicDrawUsage);
    smokeGeo.setAttribute('aOffsetSize', this.smokeOffsetAttr);
    smokeGeo.setAttribute('aColorAlpha', this.smokeColorAttr);
    smokeGeo.setAttribute('aSpin', this.smokeSpinAttr);
    smokeGeo.instanceCount = this.maxSmoke;

    const smokeMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.smokeTex },
      },
      vertexShader: `
        attribute vec4 aOffsetSize;
        attribute vec4 aColorAlpha;
        attribute float aSpin;
        varying vec2 vUv;
        varying vec4 vColorAlpha;
        void main() {
          vUv = uv;
          vColorAlpha = aColorAlpha;
          if (aOffsetSize.w <= 0.0001 || aColorAlpha.a <= 0.001) {
            gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
            return;
          }
          float cs = cos(aSpin);
          float sn = sin(aSpin);
          vec2 rot = vec2(
            position.x * cs - position.y * sn,
            position.x * sn + position.y * cs
          ) * aOffsetSize.w;
          vec4 mvPos = viewMatrix * vec4(aOffsetSize.xyz, 1.0);
          mvPos.xy += rot;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        varying vec2 vUv;
        varying vec4 vColorAlpha;
        void main() {
          vec4 tex = texture2D(uMap, vUv);
          float a = tex.a * vColorAlpha.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(tex.rgb * vColorAlpha.rgb, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      fog: false,
    });

    this.smokeMesh = new THREE.Mesh(smokeGeo, smokeMat);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.visible = false;
    scene.add(this.smokeMesh);

    for (let i = 0; i < this.maxSmoke; i++) {
      this.smokePool.push({
        x: 0,
        y: -9999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        r: 0.15,
        g: 0.16,
        b: 0.19,
        spin: 0,
        age: 0,
        life: 1,
        startSize: 1,
        endSize: 3,
        baseOpacity: 0.6,
        active: false,
      });
    }
    this.initFlipbookTextures();
  }

  private initFlipbookTextures(): void {
    const loader = new THREE.TextureLoader();
    const loadSheet = (kind: FlipbookKind, path: string) => {
      const tex = loader.load(assetUrl(path));
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      this.flipbookTexCache[kind] = tex;
    };
    loadSheet('explosion', 'assets/og/fx/explosion_5x5.png');
    loadSheet('fireball', 'assets/og/fx/fireball_8x8.png');
    loadSheet('tie', 'assets/og/fx/tie_explosion.png');
  }

  /** Spawn an animated Open-Galaxy flipbook explosion billboard at world position `p`. */
  spawnFlipbook(p: THREE.Vector3, size = 8, kind: FlipbookKind = 'explosion', dur = 0.62): void {
    const tex = this.flipbookTexCache[kind] ?? this.flipbookTexCache.explosion;
    if (!tex) return;
    let slot: FlipbookSlot | undefined;
    if (this.flipbookPool.length < 28) {
      const uTime = { value: 0 };
      const uSize = { value: size };
      const uGrid = { value: new THREE.Vector2(kind === 'fireball' ? 8 : 5, kind === 'fireball' ? 8 : 5) };
      const uTotal = { value: kind === 'fireball' ? 64 : 25 };
      const uAlpha = { value: 1 };
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: tex },
          uTime,
          uSize,
          uGrid,
          uTotal,
          uAlpha,
        },
        vertexShader: `
          uniform float uSize;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            mv.xy += position.xy * uSize;
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          uniform sampler2D uMap;
          uniform float uTime;
          uniform vec2 uGrid;
          uniform float uTotal;
          uniform float uAlpha;
          varying vec2 vUv;
          void main() {
            float idx = floor(clamp(uTime, 0.0, 0.999) * uTotal);
            float col = mod(idx, uGrid.x);
            float row = floor(idx / uGrid.x);
            vec2 cellUv = vec2((col + vUv.x) / uGrid.x, 1.0 - (row + 1.0 - vUv.y) / uGrid.y);
            vec4 c = texture2D(uMap, cellUv);
            gl_FragColor = vec4(c.rgb * uAlpha, c.a * uAlpha);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.flipbookGeo, mat);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      slot = { mesh, mat, uTime, uSize, uGrid, uTotal, uAlpha, age: 0, dur, baseSize: size, active: false };
      this.flipbookPool.push(slot);
    } else {
      slot = this.flipbookPool.find((x) => !x.active) ?? this.flipbookPool[this.flipbookNext++ % this.flipbookPool.length];
    }
    const cols = kind === 'fireball' ? 8 : 5;
    slot.mat.uniforms.uMap.value = tex;
    slot.uGrid.value.set(cols, cols);
    slot.uTotal.value = cols * cols;
    slot.uTime.value = 0;
    slot.uAlpha.value = 1;
    slot.uSize.value = size;
    slot.baseSize = size;
    slot.age = 0;
    slot.dur = dur;
    slot.active = true;
    slot.mesh.position.copy(p);
    slot.mesh.visible = true;
  }

  /** Spawn normal-blended expanding dark/grey smoke puffs for battle-damaged engines & hulls. */
  smoke(
    p: THREE.Vector3,
    driftVel: THREE.Vector3 | null,
    count = 1,
    opts: { color?: THREE.ColorRepresentation; life?: number; startSize?: number; endSize?: number; opacity?: number; spread?: number } = {},
  ) {
    const spread = opts.spread ?? 2.2;
    _burstCol.set(opts.color ?? 0x20242a);
    let spawned = false;
    for (let k = 0; k < count; k++) {
      const idx = this.smokeNext;
      this.smokeNext = (this.smokeNext + 1) % this.maxSmoke;
      const s = this.smokePool[idx];
      if (!s.active) {
        s.active = true;
        this.activeSmokeCount++;
      }
      s.age = 0;
      s.life = (opts.life ?? 0.9) * (0.78 + Math.random() * 0.44);
      s.startSize = (opts.startSize ?? 1.0) * (0.85 + Math.random() * 0.3);
      s.endSize = (opts.endSize ?? 3.8) * (0.85 + Math.random() * 0.3);
      s.baseOpacity = opts.opacity ?? 0.62;
      s.r = _burstCol.r;
      s.g = _burstCol.g;
      s.b = _burstCol.b;
      s.spin = Math.random() * Math.PI * 2;
      s.x = p.x + (Math.random() - 0.5) * 0.45;
      s.y = p.y + (Math.random() - 0.5) * 0.45;
      s.z = p.z + (Math.random() - 0.5) * 0.45;
      if (driftVel) {
        s.vx = driftVel.x + (Math.random() - 0.5) * spread;
        s.vy = driftVel.y + (Math.random() - 0.5) * spread + 0.8;
        s.vz = driftVel.z + (Math.random() - 0.5) * spread;
      } else {
        s.vx = (Math.random() - 0.5) * spread;
        s.vy = 1.4 + Math.random() * spread * 0.5;
        s.vz = (Math.random() - 0.5) * spread;
      }
      const o4 = idx * 4;
      this.smokeOffsetSize[o4] = s.x;
      this.smokeOffsetSize[o4 + 1] = s.y;
      this.smokeOffsetSize[o4 + 2] = s.z;
      this.smokeOffsetSize[o4 + 3] = s.startSize;
      this.smokeColorAlpha[o4] = s.r;
      this.smokeColorAlpha[o4 + 1] = s.g;
      this.smokeColorAlpha[o4 + 2] = s.b;
      this.smokeColorAlpha[o4 + 3] = 0;
      this.smokeSpin[idx] = s.spin;
      spawned = true;
    }
    if (spawned) {
      this.smokeMesh.visible = true;
      this.smokeOffsetAttr.needsUpdate = true;
      this.smokeColorAttr.needsUpdate = true;
      this.smokeSpinAttr.needsUpdate = true;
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
      if (this.life[i] <= 0) this.activeSparks++;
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
      m = new THREE.Mesh(this.flashGeo, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      this.scene.add(m);
    }
    const mat = m.material as THREE.MeshBasicMaterial;
    mat.color.set(color);
    mat.opacity = 0.85;
    m.scale.setScalar(size * 0.4);
    m.position.copy(p); m.visible = true;
    this.flashes.push({ m, t: 0, dur, size });
  }

  /** Immediately clear all transient flashes, sparks, flipbooks, and smoke puffs. */
  clearTransient(): void {
    for (let k = this.flashes.length - 1; k >= 0; k--) {
      const f = this.flashes[k];
      f.m.visible = false;
      this.flashPool.push(f.m);
    }
    this.flashes.length = 0;
    if (this.activeSparks > 0) {
      for (let i = 0; i < this.max; i++) {
        this.life[i] = 0;
        this.pos[i * 3 + 1] = -9999;
      }
      this.activeSparks = 0;
      const g = this.points.geometry;
      (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }
    for (let k = 0; k < this.flipbookPool.length; k++) {
      const fb = this.flipbookPool[k];
      fb.active = false;
      fb.mesh.visible = false;
    }
    if (this.activeSmokeCount > 0 || this.smokeMesh.visible) {
      for (let i = 0; i < this.maxSmoke; i++) {
        this.smokePool[i].age = 999;
        this.smokeOffsetSize[i * 4 + 3] = 0;
        this.smokeColorAlpha[i * 4 + 3] = 0;
      }
      this.activeSmokeCount = 0;
      this.smokeOffsetAttr.needsUpdate = true;
      this.smokeColorAttr.needsUpdate = true;
      this.smokeMesh.visible = false;
    }
  }

  explosion(p: THREE.Vector3, scale = 1) {
    this.flash(p, 0xffb347, 4 * scale, 0.45);
    this.spawnFlipbook(p, 7.5 * scale, scale >= 2.1 ? 'fireball' : 'explosion', scale >= 2.1 ? 0.78 : 0.58);
    this.burst(p, 0xffa040, 80, 18 * scale, { life: 1.0, gravity: 3, drag: 1.5 });
    this.burst(p, 0x555555, 40, 8 * scale, { life: 1.6, gravity: -1, drag: 1 });
  }

  update(dt: number) {
    if (this.activeSparks > 0) {
      for (let i = 0; i < this.max; i++) {
        if (this.life[i] <= 0) continue;
        this.life[i] -= dt;
        if (this.life[i] <= 0) {
          this.pos[i * 3 + 1] = -9999;
          this.activeSparks = Math.max(0, this.activeSparks - 1);
          continue;
        }
        const d = Math.exp(-this.drag[i] * dt);
        this.vel[i * 3] *= d; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d - this.grav[i] * dt; this.vel[i * 3 + 2] *= d;
        this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
        const f = this.life[i] / this.maxLife[i];
        const dim = Math.max(0.82, 1 - dt * 1.4 * (1 - Math.min(1, f * 2)));
        this.col[i * 3] *= dim;
        this.col[i * 3 + 1] *= dim;
        this.col[i * 3 + 2] *= dim;
      }
      const g = this.points.geometry;
      (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (g.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    }
    for (let k = this.flashes.length - 1; k >= 0; k--) {
      const f = this.flashes[k];
      f.t += dt;
      const a = f.t / f.dur;
      if (a >= 1) { f.m.visible = false; this.flashPool.push(f.m); this.flashes.splice(k, 1); continue; }
      f.m.scale.setScalar(f.size * (0.4 + a * 0.8));
      (f.m.material as THREE.MeshBasicMaterial).opacity = 1 - a;
    }
    for (let k = 0; k < this.flipbookPool.length; k++) {
      const fb = this.flipbookPool[k];
      if (!fb.active) continue;
      fb.age += dt;
      const frac = fb.age / Math.max(0.05, fb.dur);
      if (frac >= 1) {
        fb.active = false;
        fb.mesh.visible = false;
        continue;
      }
      fb.uTime.value = frac;
      fb.uSize.value = fb.baseSize * (0.85 + frac * 0.42);
      fb.uAlpha.value = frac > 0.75 ? 1 - (frac - 0.75) / 0.25 : 1;
    }
    if (this.activeSmokeCount > 0) {
      const drag = Math.exp(-1.6 * dt);
      for (let i = 0; i < this.maxSmoke; i++) {
        const s = this.smokePool[i];
        if (!s.active) continue;
        s.age += dt;
        const t = s.age / s.life;
        const o4 = i * 4;
        if (t >= 1) {
          s.active = false;
          this.activeSmokeCount = Math.max(0, this.activeSmokeCount - 1);
          this.smokeOffsetSize[o4 + 3] = 0;
          this.smokeColorAlpha[o4 + 3] = 0;
          continue;
        }
        s.vx *= drag;
        s.vy *= drag;
        s.vz *= drag;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.z += s.vz * dt;
        s.spin += dt * 0.45;
        const sz = s.startSize + (s.endSize - s.startSize) * Math.sqrt(t);
        const fade = t < 0.12 ? t / 0.12 : 1 - (t - 0.12) / 0.88;
        this.smokeOffsetSize[o4] = s.x;
        this.smokeOffsetSize[o4 + 1] = s.y;
        this.smokeOffsetSize[o4 + 2] = s.z;
        this.smokeOffsetSize[o4 + 3] = sz;
        this.smokeColorAlpha[o4 + 3] = s.baseOpacity * fade * fade;
        this.smokeSpin[i] = s.spin;
      }
      this.smokeOffsetAttr.needsUpdate = true;
      this.smokeColorAttr.needsUpdate = true;
      this.smokeSpinAttr.needsUpdate = true;
      this.smokeMesh.visible = this.activeSmokeCount > 0;
    }
  }
}
