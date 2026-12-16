import * as THREE from 'three';
import { CELESTIAL_GLSL_NOISE } from './celestialBodies';

/**
 * Act II Star Cluster "Rebels Maelstrom" (v0.22.8).
 *
 * A colossal animated swirling cosmic funnel wrapped around the whole Star Cluster flight corridor:
 *  - Outer opaque dust curtain (depth-writing so distant stars never poke through the clouds)
 *  - Inner translucent domain-warped FBM spiral filament funnel twisting toward the eye
 *  - Blazing warm white-gold star core disc at the end of the funnel
 *  - 26 coiled-spiral imploding mini-vortex stars arrayed on the spiral walls (one InstancedMesh)
 *  - Warm golden stardust drift particles swirling down the funnel (GPU animated Points)
 * Palette: cosmic umber #18110c, bronze-sepia #6e4b30, smoky brown-violet, creamy gold #e8c896.
 * Pure ShaderMaterials, zero scene lights.
 */

export interface MaelstromOptions {
  /** World-space Z where the funnel mouth starts (behind the player start). */
  zStart: number;
  /** World-space Z where the funnel throat / star core sits (beyond Tython). */
  zEnd: number;
  /** Funnel axis X / Y. */
  axisX: number;
  axisY: number;
  /** Radius at the mouth, at 75% depth, and at the throat. */
  rMouth: number;
  rMid: number;
  rThroat: number;
  isMobile: boolean;
  starCount?: number;
}

const MAELSTROM_PALETTE_GLSL = /* glsl */ `
  const vec3 cUmber = vec3(0.094, 0.067, 0.047);   // #18110c
  const vec3 cBronze = vec3(0.431, 0.294, 0.188);  // #6e4b30
  const vec3 cSmoke = vec3(0.215, 0.145, 0.170);   // smoky brown-violet
  const vec3 cCream = vec3(0.910, 0.784, 0.588);   // #e8c896
  const vec3 cWhiteGold = vec3(1.0, 0.972, 0.878); // #fff8e0
  const vec3 cAmber = vec3(0.941, 0.627, 0.220);   // #f0a038
`;

function funnelRadius(v: number, o: MaelstromOptions): number {
  // Smooth mouth -> mid (v = 0.75) -> throat profile
  if (v < 0.75) {
    const t = v / 0.75;
    const s = t * t * (3 - 2 * t);
    return o.rMouth + (o.rMid - o.rMouth) * s;
  }
  const t = (v - 0.75) / 0.25;
  const s = t * t;
  return o.rMid + (o.rThroat - o.rMid) * s;
}

function buildFunnelGeometry(o: MaelstromOptions, radiusScale: number, segA: number, segZ: number): THREE.BufferGeometry {
  const verts = (segA + 1) * (segZ + 1);
  const pos = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2);
  const len = o.zStart - o.zEnd;
  let k = 0;
  for (let j = 0; j <= segZ; j++) {
    const v = j / segZ;
    const r = funnelRadius(v, o) * radiusScale;
    const z = o.zStart - v * len;
    for (let i = 0; i <= segA; i++) {
      const u = i / segA;
      const a = u * Math.PI * 2;
      pos[k * 3] = o.axisX + Math.cos(a) * r;
      pos[k * 3 + 1] = o.axisY + Math.sin(a) * r;
      pos[k * 3 + 2] = z;
      uv[k * 2] = u;
      uv[k * 2 + 1] = v;
      k++;
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < segZ; j++) {
    for (let i = 0; i < segA; i++) {
      const a = j * (segA + 1) + i;
      const b = a + segA + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

export class StarClusterMaelstrom {
  readonly group = new THREE.Group();
  private readonly uniforms = {
    uTime: { value: 0 },
  };
  private starsMesh: THREE.InstancedMesh | null = null;
  private dust: THREE.Points | null = null;
  readonly corePos = new THREE.Vector3();
  readonly starCount: number;
  readonly dustCount: number;

  constructor(private readonly opts: MaelstromOptions) {
    this.group.name = 'StarClusterMaelstrom';
    const mob = opts.isMobile;
    this.starCount = opts.starCount ?? 26;
    this.dustCount = mob ? 1400 : 3200;
    const len = opts.zStart - opts.zEnd;
    const octDefine = { OCT: mob ? 3 : 4 };

    // ---- 1. Outer opaque dust curtain (bed of the maelstrom) ----
    const curtainMat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.uniforms.uTime },
      defines: octDefine,
      side: THREE.DoubleSide,
      depthWrite: true,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        ${MAELSTROM_PALETTE_GLSL}
        ${CELESTIAL_GLSL_NOISE}
        float fbmO(vec3 p) {
          float a = 0.5; float s = 0.0;
          for (int i = 0; i < OCT; i++) { s += a * cNoise3(p); p = p * 2.07 + vec3(3.1, 1.7, 5.3); a *= 0.5; }
          return s;
        }
        void main() {
          float v = vUv.y;
          float ang = vUv.x * 6.2831853 - v * 7.5 + uTime * 0.018;
          vec3 p = vec3(cos(ang) * 1.6, sin(ang) * 1.6, v * 11.0 + uTime * 0.01);
          float w = fbmO(p * 0.9);
          float n = fbmO(p + vec3(w * 2.2, w * 1.4, 0.0));
          vec3 col = mix(cUmber * 0.75, cSmoke * 0.85, smoothstep(0.35, 0.7, n));
          col = mix(col, cBronze * 0.7, smoothstep(0.55, 0.85, w) * 0.6);
          float streak = pow(1.0 - abs(sin(ang * 4.0 + n * 5.0)), 10.0);
          col += cCream * streak * smoothstep(0.5, 0.8, n) * 0.22;
          // Warm glow building toward the star core end of the funnel
          col += cAmber * pow(v, 4.0) * 0.35 * (0.5 + n);
          // Distant embedded star specks
          float sp = cHash31(floor(vec3(vUv.x * 900.0, v * 1400.0, 3.0)));
          col += vec3(1.0, 0.93, 0.8) * step(0.9975, sp) * (0.6 + 0.4 * sin(uTime * 2.0 + sp * 40.0));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const curtain = new THREE.Mesh(buildFunnelGeometry(opts, 1.42, mob ? 48 : 72, mob ? 28 : 40), curtainMat);
    curtain.renderOrder = -30;
    curtain.frustumCulled = false;
    this.group.add(curtain);

    // ---- 2. Inner translucent swirling spiral filament funnel ----
    const funnelMat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.uniforms.uTime },
      defines: octDefine,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        ${MAELSTROM_PALETTE_GLSL}
        ${CELESTIAL_GLSL_NOISE}
        float fbmI(vec3 p) {
          float a = 0.5; float s = 0.0;
          for (int i = 0; i < OCT; i++) { s += a * cNoise3(p); p = p * 2.03 + vec3(1.7, 9.2, 4.1); a *= 0.5; }
          return s;
        }
        void main() {
          float v = vUv.y;
          // Spiral twist that tightens toward the throat and rotates continuously
          float twist = v * 13.0 + v * v * 9.0;
          float ang = vUv.x * 6.2831853 + twist - uTime * 0.11;
          vec3 p = vec3(cos(ang) * 2.2, sin(ang) * 2.2, v * 16.0 - uTime * 0.06);
          // Multi-octave domain warp
          vec3 q = vec3(fbmI(p), fbmI(p + vec3(5.2, 1.3, 2.8)), 0.0);
          float n = fbmI(p + vec3(q.xy * 1.9, q.x * 1.2));
          // Luminous spiral streaks (integer arm count keeps the pattern seamless around the funnel)
          float arms = sin(ang * 5.0 + n * 4.5 + v * 18.0);
          float streak = pow(1.0 - abs(arms), 7.0);
          float fine = pow(1.0 - abs(sin(ang * 11.0 + n * 7.0 - uTime * 0.2)), 18.0);

          vec3 col = mix(cUmber, cBronze, smoothstep(0.38, 0.74, n));
          col = mix(col, cSmoke, smoothstep(0.5, 0.85, q.y) * 0.55);
          col += cCream * (streak * 1.15 + fine * 0.5) * smoothstep(0.42, 0.78, n);
          float coreGlow = smoothstep(0.45, 1.0, v);
          col += mix(cAmber, cWhiteGold, coreGlow) * coreGlow * coreGlow * (0.35 + n * 0.9);

          float dens = smoothstep(0.3, 0.78, n);
          float alpha = clamp(dens * 0.78 + streak * 0.45 + fine * 0.2, 0.0, 0.94);
          alpha *= smoothstep(0.0, 0.06, v) * (1.0 - smoothstep(0.97, 1.0, v));
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    const funnel = new THREE.Mesh(buildFunnelGeometry(opts, 1.0, mob ? 56 : 96, mob ? 36 : 64), funnelMat);
    funnel.renderOrder = -29;
    funnel.frustumCulled = false;
    this.group.add(funnel);

    // ---- 3. Blazing white-gold star core at the throat ----
    this.corePos.set(opts.axisX, opts.axisY, opts.zEnd + 40);
    const coreSize = opts.rThroat * 1.42 * 2.4;
    const coreMat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.uniforms.uTime },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv * 2.0 - 1.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        ${MAELSTROM_PALETTE_GLSL}
        void main() {
          float r = length(vUv);
          float a = atan(vUv.y, vUv.x);
          float core = exp(-r * r * 60.0) * 2.2 + exp(-r * r * 9.0) * 0.8;
          float arms = pow(0.5 + 0.5 * cos(a * 3.0 - log(r + 0.02) * 6.0 + uTime * 0.7), 6.0);
          float halo = exp(-r * 2.6) * (0.35 + arms * 0.65) * (1.0 - smoothstep(0.7, 1.0, r));
          vec3 col = cWhiteGold * core + mix(cAmber, cCream, 0.5 + 0.5 * arms) * halo;
          col *= 0.92 + 0.08 * sin(uTime * 1.3);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const core = new THREE.Mesh(new THREE.PlaneGeometry(coreSize, coreSize), coreMat);
    core.position.copy(this.corePos);
    core.renderOrder = -28;
    core.frustumCulled = false;
    this.group.add(core);

    // ---- 4. Imploding coiled-spiral mini-vortex stars along the spiral walls ----
    this.buildMiniVortexStars(len);

    // ---- 5. Warm golden stardust swirling down the funnel ----
    this.buildStardust(len);
  }

  private buildMiniVortexStars(len: number): void {
    const o = this.opts;
    const n = this.starCount;
    const geo = new THREE.PlaneGeometry(1, 1);
    const seeds = new Float32Array(n);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.uniforms.uTime },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      vertexShader: /* glsl */ `
        attribute float aSeed;
        uniform float uTime;
        varying vec2 vUv;
        varying float vSeed;
        void main() {
          vUv = uv * 2.0 - 1.0;
          vSeed = aSeed;
          // Camera-facing billboard: instance centre + scale from the instance matrix
          vec4 centre = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float sc = length(instanceMatrix[0].xyz);
          float pulse = 1.0 + 0.08 * sin(uTime * (1.3 + aSeed) + aSeed * 20.0);
          centre.xy += position.xy * sc * pulse;
          gl_Position = projectionMatrix * centre;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        varying float vSeed;
        ${MAELSTROM_PALETTE_GLSL}
        void main() {
          float r = length(vUv);
          if (r > 1.0) discard;
          float a = atan(vUv.y, vUv.x);
          float spin = uTime * (0.9 + vSeed * 0.8) * (vSeed > 0.5 ? 1.0 : -1.0);
          // Tightly wound logarithmic spiral arms streaming inward (imploding)
          float spiral = a * 2.0 + log(r + 0.015) * (7.0 + vSeed * 4.0) + spin + uTime * 1.6;
          float arms = pow(0.5 + 0.5 * cos(spiral), 5.0);
          float fineArms = pow(0.5 + 0.5 * cos(spiral * 2.0 + 1.3), 9.0);
          float falloff = (1.0 - smoothstep(0.15, 1.0, r));
          float core = exp(-r * r * 55.0);
          float inner = exp(-r * r * 10.0);
          vec3 col = cWhiteGold * core * 2.4;
          col += cAmber * inner * 1.1;
          col += mix(cAmber, cCream, smoothstep(0.1, 0.7, r)) * (arms * 0.95 + fineArms * 0.4) * falloff * falloff;
          float halo = exp(-r * 4.0) * 0.25;
          col += cCream * halo;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const dummy = new THREE.Object3D();
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
      const v = 0.08 + (i + 0.5) / n * 0.62;
      const r = funnelRadius(v, o) * (0.62 + ((i * 37) % 11) / 11 * 0.22);
      const a = i * golden * 2.0 + v * 13.0;
      dummy.position.set(o.axisX + Math.cos(a) * r, o.axisY + Math.sin(a) * r, o.zStart - v * len);
      const size = 70 + ((i * 53) % 17) / 17 * 95;
      dummy.scale.setScalar(size);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      seeds[i] = ((i * 0.6180339) % 1 + 1) % 1;
    }
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.renderOrder = -20;
    this.starsMesh = mesh;
    this.group.add(mesh);
  }

  private buildStardust(len: number): void {
    const o = this.opts;
    const n = this.dustCount;
    const aR = new Float32Array(n);
    const aA = new Float32Array(n);
    const aV = new Float32Array(n);
    const aS = new Float32Array(n);
    const pos = new Float32Array(n * 3);
    let seed = 1337;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < n; i++) {
      aR[i] = 0.12 + Math.sqrt(rnd()) * 0.82;
      aA[i] = rnd() * Math.PI * 2;
      aV[i] = rnd();
      aS[i] = rnd();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aR', new THREE.BufferAttribute(aR, 1));
    g.setAttribute('aA', new THREE.BufferAttribute(aA, 1));
    g.setAttribute('aV', new THREE.BufferAttribute(aV, 1));
    g.setAttribute('aS', new THREE.BufferAttribute(aS, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: this.uniforms.uTime,
        uAxis: { value: new THREE.Vector2(o.axisX, o.axisY) },
        uZ: { value: new THREE.Vector2(o.zStart, len) },
        uR: { value: new THREE.Vector3(o.rMouth, o.rMid, o.rThroat) },
        uPx: { value: this.opts.isMobile ? 2.2 : 3.0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      vertexShader: /* glsl */ `
        attribute float aR;
        attribute float aA;
        attribute float aV;
        attribute float aS;
        uniform float uTime;
        uniform vec2 uAxis;
        uniform vec2 uZ;
        uniform vec3 uR;
        uniform float uPx;
        varying float vAlpha;
        varying float vWarm;
        float funnelR(float v) {
          if (v < 0.75) { float t = v / 0.75; t = t * t * (3.0 - 2.0 * t); return mix(uR.x, uR.y, t); }
          float t = (v - 0.75) / 0.25; return mix(uR.y, uR.z, t * t);
        }
        void main() {
          // Drift down the funnel toward the core while orbiting faster near the walls
          float v = fract(aV + uTime * (0.006 + aS * 0.006));
          float r = funnelR(v) * aR;
          float a = aA + uTime * (0.05 + aR * 0.09) + v * 13.0;
          vec3 wp = vec3(uAxis.x + cos(a) * r, uAxis.y + sin(a) * r, uZ.x - v * uZ.y);
          vec4 mv = modelViewMatrix * vec4(wp, 1.0);
          float dist = max(1.0, -mv.z);
          gl_PointSize = clamp(uPx * (0.6 + aS) * 900.0 / dist, 1.0, 9.0);
          vAlpha = smoothstep(0.0, 0.05, v) * (1.0 - smoothstep(0.92, 1.0, v)) * (0.55 + 0.45 * sin(uTime * 3.0 + aS * 50.0));
          vWarm = aS;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        varying float vWarm;
        void main() {
          vec2 c = gl_PointCoord * 2.0 - 1.0;
          float d = dot(c, c);
          if (d > 1.0) discard;
          float glow = exp(-d * 3.5);
          vec3 col = mix(vec3(1.0, 0.86, 0.56), vec3(1.0, 0.97, 0.88), vWarm);
          gl_FragColor = vec4(col * glow * vAlpha, 1.0);
        }
      `,
    });
    const pts = new THREE.Points(g, mat);
    pts.frustumCulled = false;
    pts.renderOrder = -19;
    this.dust = pts;
    this.group.add(pts);
  }

  update(elapsed: number): void {
    this.uniforms.uTime.value = elapsed;
  }

  /** Funnel radius at world Z (used to keep props inside the swirl walls). */
  radiusAtZ(z: number): number {
    const len = this.opts.zStart - this.opts.zEnd;
    const v = Math.min(1, Math.max(0, (this.opts.zStart - z) / len));
    return funnelRadius(v, this.opts);
  }

  get miniStarCount(): number {
    return this.starsMesh ? this.starsMesh.count : 0;
  }

  get stardustCount(): number {
    return this.dust ? this.dustCount : 0;
  }
}
