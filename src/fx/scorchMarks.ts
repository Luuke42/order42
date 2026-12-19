import * as THREE from 'three';

const _n = new THREE.Vector3();
const _t = new THREE.Vector3();
const _r = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _cHot = new THREE.Color(0xfff4d0);
const _cEmber = new THREE.Color(0xff6b1c);
const _cAsh = new THREE.Color(0x161214);
const _cTmp = new THREE.Color();

interface ScorchSlot {
  charMesh: THREE.Mesh;
  charMat: THREE.MeshBasicMaterial;
  glowMesh: THREE.Mesh;
  glowMat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  active: boolean;
}

/**
 * Pooled glowing lightsaber scorch / skidmark decals.
 * Zero per-stamp allocations: uses a fixed 48-slot ring buffer with two tiny textured quads
 * (charred dark groove + additive molten-orange cooling slit) that fade out over ~5 seconds.
 */
export class ScorchMarks {
  private static MAX = 48;
  private slots: ScorchSlot[] = [];
  private head = 0;
  private lastPos = new THREE.Vector3(1e9, 1e9, 1e9);
  private lastStampT = -10;
  private time = 0;
  readonly group = new THREE.Group();

  constructor(scene: THREE.Scene) {
    const charTex = this.buildCharTexture();
    const glowTex = this.buildGlowTexture();
    const geo = new THREE.PlaneGeometry(1, 1);

    for (let i = 0; i < ScorchMarks.MAX; i++) {
      const charMat = new THREE.MeshBasicMaterial({
        map: charTex,
        color: 0x161214,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        side: THREE.DoubleSide,
      });
      const glowMat = new THREE.MeshBasicMaterial({
        map: glowTex,
        color: 0xff8c28,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
        side: THREE.DoubleSide,
      });
      const charMesh = new THREE.Mesh(geo, charMat);
      const glowMesh = new THREE.Mesh(geo, glowMat);
      charMesh.visible = false;
      glowMesh.visible = false;
      charMesh.renderOrder = 3;
      glowMesh.renderOrder = 4;
      this.group.add(charMesh, glowMesh);
      this.slots.push({ charMesh, charMat, glowMesh, glowMat, age: 0, life: 5.0, active: false });
    }
    scene.add(this.group);
  }

  private buildCharTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 128;
    const g = c.getContext('2d');
    if (g) {
      g.clearRect(0, 0, 64, 128);
      // Elongated soft charred plasma gouge
      g.save();
      g.translate(32, 64);
      g.scale(0.52, 1.0);
      const grad = g.createRadialGradient(0, 0, 4, 0, 0, 56);
      grad.addColorStop(0, 'rgba(18, 12, 14, 0.95)');
      grad.addColorStop(0.45, 'rgba(26, 18, 18, 0.72)');
      grad.addColorStop(0.80, 'rgba(20, 16, 18, 0.24)');
      grad.addColorStop(1, 'rgba(12, 10, 12, 0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, 56, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  private buildGlowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 128;
    const g = c.getContext('2d');
    if (g) {
      g.clearRect(0, 0, 64, 128);
      // Narrow incandescent molten core slit along local +Y
      g.save();
      g.translate(32, 64);
      g.scale(0.32, 1.0);
      const outer = g.createRadialGradient(0, 0, 2, 0, 0, 54);
      outer.addColorStop(0, 'rgba(255, 255, 245, 1.0)');
      outer.addColorStop(0.25, 'rgba(255, 195, 90, 0.92)');
      outer.addColorStop(0.62, 'rgba(255, 92, 20, 0.45)');
      outer.addColorStop(1, 'rgba(255, 40, 0, 0)');
      g.fillStyle = outer;
      g.beginPath();
      g.arc(0, 0, 54, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * Stamp a glowing lightsaber scorch mark on a surface at `pos` with normal `normal`,
   * stretched along `dir`. Returns true if a new mark was stamped (respecting distance throttle).
   */
  stamp(pos: THREE.Vector3, normal: THREE.Vector3, dir: THREE.Vector3, width = 0.12, length = 0.42): boolean {
    if (this.time - this.lastStampT < 0.14 && pos.distanceToSquared(this.lastPos) < 0.24 * 0.24) {
      return false;
    }
    this.lastPos.copy(pos);
    this.lastStampT = this.time;

    _n.copy(normal);
    if (_n.lengthSq() < 1e-4) _n.set(0, 1, 0);
    else _n.normalize();

    // Project slash/drag direction onto the tangent plane of the surface
    _t.copy(dir).addScaledVector(_n, -dir.dot(_n));
    if (_t.lengthSq() < 1e-4) {
      _t.set(Math.abs(_n.y) < 0.9 ? 0 : 1, Math.abs(_n.y) < 0.9 ? 1 : 0, 0);
      _t.addScaledVector(_n, -_t.dot(_n));
    }
    _t.normalize();
    _r.crossVectors(_t, _n).normalize();
    _m.makeBasis(_r, _t, _n);

    const slot = this.slots[this.head];
    this.head = (this.head + 1) % ScorchMarks.MAX;
    slot.active = true;
    slot.age = 0;
    slot.life = 4.6 + Math.random() * 0.9;

    const w = width * (0.88 + Math.random() * 0.24);
    const l = length * (0.85 + Math.random() * 0.34);

    slot.charMesh.position.copy(pos).addScaledVector(_n, 0.016);
    slot.charMesh.quaternion.setFromRotationMatrix(_m);
    slot.charMesh.scale.set(w * 1.02, l * 0.94, 1);
    slot.charMesh.visible = true;
    slot.charMat.opacity = 0.85;

    slot.glowMesh.position.copy(pos).addScaledVector(_n, 0.022);
    slot.glowMesh.quaternion.copy(slot.charMesh.quaternion);
    slot.glowMesh.scale.set(w, l, 1);
    slot.glowMesh.visible = true;
    slot.glowMat.color.copy(_cHot);
    slot.glowMat.opacity = 0.98;
    return true;
  }

  clear() {
    this.lastPos.set(1e9, 1e9, 1e9);
    for (const s of this.slots) {
      s.active = false;
      s.charMesh.visible = false;
      s.glowMesh.visible = false;
    }
  }

  update(dt: number) {
    this.time += dt;
    for (const s of this.slots) {
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        s.charMesh.visible = false;
        s.glowMesh.visible = false;
        continue;
      }
      const p = s.age / s.life;
      // Glowing molten slit cools rapidly (0..0.52 of lifetime) from white-hot -> orange -> red -> off
      if (p < 0.56) {
        const gp = p / 0.56;
        if (gp < 0.28) {
          _cTmp.copy(_cHot).lerp(_cEmber, gp / 0.28);
          s.glowMat.opacity = 0.98;
        } else {
          const cool = (gp - 0.28) / 0.72;
          _cTmp.copy(_cEmber).lerp(_cAsh, cool * 0.82);
          s.glowMat.opacity = Math.max(0, (1 - cool) * (1 - cool) * 0.95);
        }
        s.glowMat.color.copy(_cTmp);
      } else {
        s.glowMesh.visible = false;
      }
      // Charred carbon groove stays crisp until 45% life, then fades smoothly
      if (p < 0.45) {
        s.charMat.opacity = 0.84;
      } else {
        const fp = (p - 0.45) / 0.55;
        s.charMat.opacity = Math.max(0, 0.84 * (1 - fp * fp));
      }
    }
  }
}
