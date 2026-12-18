import * as THREE from 'three';
import { assetUrl } from '../core/assetUrl';

let _sharedLightningTex: THREE.Texture | null = null;
function getLightningFilamentTex(): THREE.Texture {
  if (_sharedLightningTex) return _sharedLightningTex;
  _sharedLightningTex = new THREE.TextureLoader().load(assetUrl('assets/og/fx/lightning.png'), (loaded) => {
    loaded.colorSpace = THREE.SRGBColorSpace;
    loaded.wrapS = THREE.RepeatWrapping;
    loaded.wrapT = THREE.ClampToEdgeWrapping;
    loaded.needsUpdate = true;
  });
  _sharedLightningTex.colorSpace = THREE.SRGBColorSpace;
  return _sharedLightningTex;
}

const _dir = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _altUp = new THREE.Vector3(1, 0, 0);

/**
 * Multi-layered glowing 3D lightning bolt built from two orthogonal crossed ribbon strips
 * (bright white-hot inner core + wide additive colored plasma aura), so bolts look thick
 * and genuinely glowing from every camera angle at near-zero GPU cost.
 */
export class GlowingBolt {
  readonly group = new THREE.Group();
  private readonly segs: number;
  private readonly coreGeo: THREE.BufferGeometry;
  private readonly auraGeo: THREE.BufferGeometry;
  private readonly corePos: Float32Array;
  private readonly auraPos: Float32Array;
  private readonly coreMat: THREE.MeshBasicMaterial;
  private readonly auraMat: THREE.MeshBasicMaterial;
  private readonly coreHalfW: number;
  private readonly auraHalfW: number;

  constructor(
    segs: number,
    auraColor: number,
    coreWidth = 0.045,
    auraWidth = 0.24,
    coreColor = 0xffffff,
  ) {
    this.segs = segs;
    this.coreHalfW = coreWidth * 0.5;
    this.auraHalfW = auraWidth * 0.5;

    // 2 crossed strips per bolt -> 4 vertices per sample point, 4 triangles (12 indices) per segment
    const vCount = (segs + 1) * 4;
    const iCount = segs * 12;
    const indices = new Uint16Array(iCount);
    let idx = 0;
    for (let s = 0; s < segs; s++) {
      const a0 = s * 4;
      const b0 = (s + 1) * 4;
      // Strip 1 (verts 0, 1)
      indices[idx++] = a0; indices[idx++] = a0 + 1; indices[idx++] = b0;
      indices[idx++] = a0 + 1; indices[idx++] = b0 + 1; indices[idx++] = b0;
      // Strip 2 (verts 2, 3)
      indices[idx++] = a0 + 2; indices[idx++] = a0 + 3; indices[idx++] = b0 + 2;
      indices[idx++] = a0 + 3; indices[idx++] = b0 + 3; indices[idx++] = b0 + 2;
    }

    this.corePos = new Float32Array(vCount * 3);
    this.auraPos = new Float32Array(vCount * 3);
    const uvs = new Float32Array(vCount * 2);
    for (let s = 0; s <= segs; s++) {
      const v = s / Math.max(1, segs);
      const b = s * 8;
      uvs[b] = 0; uvs[b + 1] = v;
      uvs[b + 2] = 1; uvs[b + 3] = v;
      uvs[b + 4] = 0; uvs[b + 5] = v;
      uvs[b + 6] = 1; uvs[b + 7] = v;
    }

    this.coreGeo = new THREE.BufferGeometry();
    this.coreGeo.setAttribute('position', new THREE.BufferAttribute(this.corePos, 3));
    this.coreGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.coreGeo.setIndex(new THREE.BufferAttribute(indices, 1));

    this.auraGeo = new THREE.BufferGeometry();
    this.auraGeo.setAttribute('position', new THREE.BufferAttribute(this.auraPos, 3));
    this.auraGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.auraGeo.setIndex(new THREE.BufferAttribute(indices, 1));

    const filamentTex = getLightningFilamentTex();
    this.auraMat = new THREE.MeshBasicMaterial({
      color: auraColor,
      map: filamentTex,
      transparent: true,
      opacity: 0.70,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.coreMat = new THREE.MeshBasicMaterial({
      color: coreColor,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const auraMesh = new THREE.Mesh(this.auraGeo, this.auraMat);
    const coreMesh = new THREE.Mesh(this.coreGeo, this.coreMat);
    auraMesh.frustumCulled = false;
    coreMesh.frustumCulled = false;
    this.group.add(auraMesh, coreMesh);
    this.group.visible = false;
  }

  get visible(): boolean { return this.group.visible; }
  set visible(v: boolean) { this.group.visible = v; }

  setOpacity(alpha: number) {
    this.coreMat.opacity = Math.min(1, alpha);
    this.auraMat.opacity = Math.min(0.75, alpha * 0.68);
  }

  /** Rebuild crossed ribbon quads along `points` (length = (segs + 1) * 3 flat XYZ floats). */
  setPath(points: Float32Array, widthScale = 1) {
    const n = this.segs;
    const cw = this.coreHalfW * widthScale;
    const aw = this.auraHalfW * widthScale;
    for (let s = 0; s <= n; s++) {
      const px = points[s * 3], py = points[s * 3 + 1], pz = points[s * 3 + 2];
      const sPrev = s > 0 ? s - 1 : 0;
      const sNext = s < n ? s + 1 : n;
      _dir.set(
        points[sNext * 3] - points[sPrev * 3],
        points[sNext * 3 + 1] - points[sPrev * 3 + 1],
        points[sNext * 3 + 2] - points[sPrev * 3 + 2],
      );
      if (_dir.lengthSq() < 1e-8) _dir.set(0, 1, 0);
      else _dir.normalize();

      const ref = Math.abs(_dir.y) > 0.92 ? _altUp : _up;
      _p1.crossVectors(_dir, ref).normalize();
      _p2.crossVectors(_dir, _p1).normalize();

      // Taper slightly at tip ends for crisp electric feel
      const u = s / n;
      const taper = 0.55 + 0.45 * Math.sin(u * Math.PI);
      const rc = cw * taper;
      const ra = aw * taper;

      const base = s * 12;
      // Core crossed verts
      this.corePos[base] = px - _p1.x * rc; this.corePos[base + 1] = py - _p1.y * rc; this.corePos[base + 2] = pz - _p1.z * rc;
      this.corePos[base + 3] = px + _p1.x * rc; this.corePos[base + 4] = py + _p1.y * rc; this.corePos[base + 5] = pz + _p1.z * rc;
      this.corePos[base + 6] = px - _p2.x * rc; this.corePos[base + 7] = py - _p2.y * rc; this.corePos[base + 8] = pz - _p2.z * rc;
      this.corePos[base + 9] = px + _p2.x * rc; this.corePos[base + 10] = py + _p2.y * rc; this.corePos[base + 11] = pz + _p2.z * rc;

      // Aura crossed verts
      this.auraPos[base] = px - _p1.x * ra; this.auraPos[base + 1] = py - _p1.y * ra; this.auraPos[base + 2] = pz - _p1.z * ra;
      this.auraPos[base + 3] = px + _p1.x * ra; this.auraPos[base + 4] = py + _p1.y * ra; this.auraPos[base + 5] = pz + _p1.z * ra;
      this.auraPos[base + 6] = px - _p2.x * ra; this.auraPos[base + 7] = py - _p2.y * ra; this.auraPos[base + 8] = pz - _p2.z * ra;
      this.auraPos[base + 9] = px + _p2.x * ra; this.auraPos[base + 10] = py + _p2.y * ra; this.auraPos[base + 11] = pz + _p2.z * ra;
    }
    (this.coreGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.auraGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  /** Convenience helper: generate jagged lightning path between `from` and `to` with mid-arc jitter. */
  setArc(from: THREE.Vector3, to: THREE.Vector3, ptsBuf: Float32Array, jitterAmp: number, archY = 0, widthScale = 1) {
    const n = this.segs;
    for (let s = 0; s <= n; s++) {
      const u = s / n;
      const env = Math.sin(u * Math.PI);
      const j = env * jitterAmp;
      ptsBuf[s * 3] = from.x + (to.x - from.x) * u + (Math.random() - 0.5) * 2 * j;
      ptsBuf[s * 3 + 1] = from.y + (to.y - from.y) * u + env * archY + (Math.random() - 0.5) * 1.4 * j;
      ptsBuf[s * 3 + 2] = from.z + (to.z - from.z) * u + (Math.random() - 0.5) * 2 * j;
    }
    this.setPath(ptsBuf, widthScale);
  }
}
