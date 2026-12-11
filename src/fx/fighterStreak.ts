import * as THREE from 'three';
import { clamp, lerp } from '../core/math';

const KNOTS = 18;
const STEP_SEC = 0.022;

let _sharedIndices: THREE.Uint16BufferAttribute | null = null;
function getSharedRibbonIndex(): THREE.Uint16BufferAttribute {
  if (_sharedIndices) return _sharedIndices;
  const arr = new Uint16Array((KNOTS - 1) * 6);
  let ptr = 0;
  for (let i = 0; i < KNOTS - 1; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    arr[ptr++] = a;
    arr[ptr++] = b;
    arr[ptr++] = c;
    arr[ptr++] = b;
    arr[ptr++] = d;
    arr[ptr++] = c;
  }
  _sharedIndices = new THREE.Uint16BufferAttribute(arr, 1);
  return _sharedIndices;
}

const STREAK_VERT = `
  attribute vec2 aRibbonUv;
  varying vec2 vRibbonUv;
  void main() {
    vRibbonUv = aRibbonUv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const STREAK_FRAG = `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vRibbonUv;
  void main() {
    float u = clamp(vRibbonUv.x, 0.0, 1.0);
    float v = clamp(abs(vRibbonUv.y), 0.0, 1.0);
    // Feathery-soft transverse falloff so ribbon edges never look sharp or polygonal
    float across = pow(1.0 - v * v, 2.25);
    // Soft blend out of engine nozzle + smooth power-law fade to exact 0.0 at the tail
    float headIn = smoothstep(0.0, 0.10, u);
    float tailOut = pow(1.0 - u, 2.75);
    float alpha = uOpacity * across * headIn * tailOut;
    if (alpha < 0.0015) discard;
    vec3 col = mix(uColor, vec3(1.0), across * (1.0 - u) * 0.44);
    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * Translucent, camera-billboarded 3D starfighter ion wake ribbon that tapers and fades
 * smoothly to zero opacity at its tail with zero per-frame heap allocations.
 */
export class FighterStreak {
  readonly mesh: THREE.Mesh;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly uvAttr: THREE.BufferAttribute;
  private readonly knots = new Float32Array(KNOTS * 3);
  private readonly ribbonPos = new Float32Array(KNOTS * 2 * 3);
  private readonly ribbonUv = new Float32Array(KNOTS * 2 * 2);
  private readonly colorUniform: { value: THREE.Color };
  private readonly opacityUniform: { value: number };

  private activeCount = 1;
  private sampleAcc = 0;
  private enabled = true;
  private prevSideX = 1;
  private prevSideY = 0;
  private prevSideZ = 0;

  constructor(colorHex: number, opacity = 0.13) {
    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.ribbonPos, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.uvAttr = new THREE.BufferAttribute(this.ribbonUv, 2);
    this.uvAttr.setUsage(THREE.DynamicDrawUsage);

    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('aRibbonUv', this.uvAttr);
    this.geo.setIndex(getSharedRibbonIndex());
    this.geo.setDrawRange(0, 0);

    this.colorUniform = { value: new THREE.Color(colorHex) };
    this.opacityUniform = { value: opacity };

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: this.colorUniform,
        uOpacity: this.opacityUniform,
      },
      vertexShader: STREAK_VERT,
      fragmentShader: STREAK_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
  }

  setColor(colorHex: number): void {
    this.colorUniform.value.setHex(colorHex);
  }

  setOpacity(opacity: number): void {
    this.opacityUniform.value = opacity;
  }

  setVisible(v: boolean): void {
    this.enabled = v;
    this.mesh.visible = v && this.activeCount >= 2;
  }

  reset(x: number, y: number, z: number): void {
    for (let i = 0; i < KNOTS; i++) {
      this.knots[i * 3] = x;
      this.knots[i * 3 + 1] = y;
      this.knots[i * 3 + 2] = z;
    }
    this.activeCount = 1;
    this.sampleAcc = 0;
    this.geo.setDrawRange(0, 0);
    this.mesh.visible = false;
  }

  update(dt: number, sternX: number, sternY: number, sternZ: number, camPos: THREE.Vector3): void {
    if (!this.enabled) {
      this.mesh.visible = false;
      return;
    }

    // If teleported across the map, reset cleanly instead of stretching a line across space
    const jumpDx = sternX - this.knots[0];
    const jumpDy = sternY - this.knots[1];
    const jumpDz = sternZ - this.knots[2];
    if (jumpDx * jumpDx + jumpDy * jumpDy + jumpDz * jumpDz > 85 * 85) {
      this.reset(sternX, sternY, sternZ);
    }

    this.sampleAcc += Math.min(dt, 0.1);
    while (this.sampleAcc >= STEP_SEC) {
      this.sampleAcc -= STEP_SEC;
      for (let i = KNOTS - 1; i > 0; i--) {
        this.knots[i * 3] = this.knots[(i - 1) * 3];
        this.knots[i * 3 + 1] = this.knots[(i - 1) * 3 + 1];
        this.knots[i * 3 + 2] = this.knots[(i - 1) * 3 + 2];
      }
      this.knots[0] = sternX;
      this.knots[1] = sternY;
      this.knots[2] = sternZ;
      if (this.activeCount < KNOTS) this.activeCount++;
    }

    // Pin head knot directly to live thruster position every render frame
    this.knots[0] = sternX;
    this.knots[1] = sternY;
    this.knots[2] = sternZ;
    if (this.activeCount < 2) {
      const d1x = sternX - this.knots[3];
      const d1y = sternY - this.knots[4];
      const d1z = sternZ - this.knots[5];
      if (d1x * d1x + d1y * d1y + d1z * d1z > 0.25) {
        this.activeCount = 2;
      } else {
        this.mesh.visible = false;
        return;
      }
    }

    const n = this.activeCount;
    const frac = this.sampleAcc / STEP_SEC;
    const ageDenom = Math.max(1, n - 1.05);
    const camX = camPos.x;
    const camY = camPos.y;
    const camZ = camPos.z;

    let sx = this.prevSideX;
    let sy = this.prevSideY;
    let sz = this.prevSideZ;

    for (let k = 0; k < n; k++) {
      const kx = this.knots[k * 3];
      const ky = this.knots[k * 3 + 1];
      const kz = this.knots[k * 3 + 2];

      const prevIdx = k > 0 ? k - 1 : 0;
      const nextIdx = k < n - 1 ? k + 1 : n - 1;
      const tx = this.knots[prevIdx * 3] - this.knots[nextIdx * 3];
      const ty = this.knots[prevIdx * 3 + 1] - this.knots[nextIdx * 3 + 1];
      const tz = this.knots[prevIdx * 3 + 2] - this.knots[nextIdx * 3 + 2];

      const vx = camX - kx;
      const vy = camY - ky;
      const vz = camZ - kz;
      const viewDist = Math.sqrt(vx * vx + vy * vy + vz * vz);

      // Cross(tangent, view) -> camera-facing ribbon side axis
      const cx = ty * vz - tz * vy;
      const cy = tz * vx - tx * vz;
      const cz = tx * vy - ty * vx;
      const cLen = Math.sqrt(cx * cx + cy * cy + cz * cz);
      if (cLen > 1e-5) {
        const inv = 1 / cLen;
        sx = cx * inv;
        sy = cy * inv;
        sz = cz * inv;
      }

      const u = k === 0 ? 0 : clamp((k - 1 + frac) / ageDenom, 0, 1);
      const baseHalfW = lerp(0.58, 0.12, u);
      const minHalfW = Math.min(1.15, viewDist * 0.00085);
      const halfW = Math.max(baseHalfW, minHalfW * (1 - u * 0.6));

      const ox = sx * halfW;
      const oy = sy * halfW;
      const oz = sz * halfW;

      const vBase = k * 6;
      this.ribbonPos[vBase] = kx - ox;
      this.ribbonPos[vBase + 1] = ky - oy;
      this.ribbonPos[vBase + 2] = kz - oz;
      this.ribbonPos[vBase + 3] = kx + ox;
      this.ribbonPos[vBase + 4] = ky + oy;
      this.ribbonPos[vBase + 5] = kz + oz;

      const uBase = k * 4;
      this.ribbonUv[uBase] = u;
      this.ribbonUv[uBase + 1] = -1;
      this.ribbonUv[uBase + 2] = u;
      this.ribbonUv[uBase + 3] = 1;
    }

    this.prevSideX = sx;
    this.prevSideY = sy;
    this.prevSideZ = sz;

    this.geo.setDrawRange(0, (n - 1) * 6);
    this.posAttr.needsUpdate = true;
    this.uvAttr.needsUpdate = true;
    this.mesh.visible = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
