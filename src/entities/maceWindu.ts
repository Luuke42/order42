import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Avatar } from './avatar';
import { assetUrl } from '../core/assetUrl';
import { clamp, smoothstep } from '../core/math';
import { protectCustomShaderObject } from './fotgModels';
import { aimBoneBodyDir, applyBoneBodyEuler } from './autoRig';

interface MaceWinduSource {
  scene: THREE.Object3D;
  scale: number;
  yawFix: number;
  offset: THREE.Vector3;
}

let sourceCache: MaceWinduSource | null = null;
let sourcePending: Promise<MaceWinduSource | null> | null = null;

function cleanBoneName(name: string): string {
  return name.replace(/^mixamorig[:_]?/i, '').replace(/_\d+$/, '').split('_')[0];
}

function downscaleTexIfMobile(tex: THREE.Texture | null | undefined, maxDim: number): void {
  if (!tex || !tex.image) return;
  const img = tex.image as { width?: number; height?: number };
  const w = img.width ?? 0;
  const h = img.height ?? 0;
  if (w <= maxDim && h <= maxDim) return;
  if (typeof document === 'undefined') return;
  const scale = maxDim / Math.max(w, h);
  const nw = Math.max(4, Math.round(w * scale));
  const nh = Math.max(4, Math.round(h * scale));
  const c = document.createElement('canvas');
  c.width = nw;
  c.height = nh;
  const ctx = c.getContext('2d');
  if (!ctx) return;
  try {
    ctx.drawImage(tex.image as CanvasImageSource, 0, 0, nw, nh);
    tex.image = c;
    tex.needsUpdate = true;
  } catch {
    // Ignore cross-origin / non-drawable image sources
  }
}

export async function loadMaceWinduSource(isMobile = false): Promise<MaceWinduSource | null> {
  if (sourceCache) return sourceCache;
  if (!sourcePending) {
    const loader = new GLTFLoader();
    sourcePending = loader
      .loadAsync(assetUrl('assets/fotg/mace_windu.glb'))
      .then((gltf) => {
        const scene = gltf.scene;
        scene.traverse((obj) => {
          const sm = obj as THREE.SkinnedMesh;
          if ((obj as THREE.Mesh).isMesh) {
            obj.castShadow = !isMobile;
            obj.receiveShadow = true;
            if (sm.isSkinnedMesh) {
              sm.frustumCulled = false;
            }
            const mats = Array.isArray(sm.material) ? sm.material : [sm.material];
            for (const mat of mats) {
              if (mat && (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
                const std = mat as THREE.MeshStandardMaterial;
                if (isMobile) {
                  downscaleTexIfMobile(std.map, 512);
                  downscaleTexIfMobile(std.normalMap, 256);
                  downscaleTexIfMobile(std.roughnessMap, 256);
                  downscaleTexIfMobile(std.metalnessMap, 256);
                } else {
                  for (const t of [std.map, std.normalMap, std.roughnessMap, std.metalnessMap]) {
                    if (t) {
                      t.anisotropy = 8;
                      t.needsUpdate = true;
                    }
                  }
                }
                std.envMapIntensity = 1.15;
                std.needsUpdate = true;
              }
            }
          }
        });

        scene.updateMatrixWorld(true);
        let minBoneY = Infinity;
        let maxBoneY = -Infinity;
        let hipsBone: THREE.Object3D | null = null;
        let footBone: THREE.Object3D | null = null;
        let toeBone: THREE.Object3D | null = null;
        const tmpV = new THREE.Vector3();

        scene.traverse((o) => {
          if (!(o as THREE.Bone).isBone) return;
          o.getWorldPosition(tmpV);
          if (tmpV.y < minBoneY) minBoneY = tmpV.y;
          if (tmpV.y > maxBoneY) maxBoneY = tmpV.y;
          const base = cleanBoneName(o.name);
          if (base === 'Hips' && !hipsBone) hipsBone = o;
          else if (base === 'LeftFoot' && !footBone) footBone = o;
          else if (base === 'LeftToeBase' && !toeBone) toeBone = o;
        });

        // v0.22.8: mace_windu.glb is pre-normalized at the asset level (nodes[3] rewritten):
        // +Y up, facing +Z, hips at X=Z=0, soles at Y=0, exact 1.88m height. Trust it as-is so
        // the skeleton, bind matrices and hipsRestLocalPos all live in clean meter space.
        if (hipsBone) {
          (hipsBone as THREE.Object3D).getWorldPosition(tmpV);
          const toeY = toeBone ? (toeBone as THREE.Object3D).getWorldPosition(new THREE.Vector3()).y : 0.5;
          const isNormalized =
            Math.abs(tmpV.x) < 0.06 && Math.abs(tmpV.z) < 0.06 && tmpV.y > 0.85 && tmpV.y < 1.15 &&
            maxBoneY < 1.9 && toeY > -0.03 && toeY < 0.12;
          if (isNormalized) {
            const srcN: MaceWinduSource = { scene, scale: 1, yawFix: 0, offset: new THREE.Vector3() };
            sourceCache = srcN;
            return srcN;
          }
        }

        // Legacy fallback calibration (un-normalized Sketchfab export)
        let rawH = maxBoneY - minBoneY;
        let cx = 0;
        let cz = 0;
        let groundY = minBoneY;
        if (!Number.isFinite(rawH) || rawH < 0.05) {
          const box = new THREE.Box3().setFromObject(scene, true);
          rawH = Math.max(0.1, box.max.y - box.min.y);
          cx = (box.min.x + box.max.x) * 0.5;
          cz = (box.min.z + box.max.z) * 0.5;
          groundY = box.min.y;
        } else {
          if (hipsBone) {
            (hipsBone as THREE.Object3D).getWorldPosition(tmpV);
            cx = tmpV.x;
            cz = tmpV.z;
          }
          // Account for ~3% boot-sole thickness below LeftToeBase and ~6% crown height above Head joint
          groundY = minBoneY - rawH * 0.03;
          rawH = rawH * 1.09;
        }

        // Mace Windu canon height ~1.88m
        const scale = 1.88 / rawH;

        // Self-calibrate facing (+Z) using LeftFoot -> LeftToeBase world direction
        let yawFix = 0;
        if (footBone && toeBone) {
          const fp = new THREE.Vector3();
          const tp = new THREE.Vector3();
          (footBone as THREE.Object3D).getWorldPosition(fp);
          (toeBone as THREE.Object3D).getWorldPosition(tp);
          const dx = tp.x - fp.x;
          const dz = tp.z - fp.z;
          if (Math.hypot(dx, dz) > 0.001) {
            const footYaw = Math.atan2(dx, dz);
            yawFix = -footYaw;
          }
        }

        const cosY = Math.cos(yawFix);
        const sinY = Math.sin(yawFix);
        const rx = (cx * cosY + cz * sinY) * scale;
        const rz = (-cx * sinY + cz * cosY) * scale;
        const offset = new THREE.Vector3(-rx, -groundY * scale, -rz);

        const src: MaceWinduSource = { scene, scale, yawFix, offset };
        sourceCache = src;
        return src;
      })
      .catch((e) => {
        console.warn('Mace Windu GLB load fallback:', e);
        return null;
      });
  }
  return sourcePending;
}

/** Custom procedural Ronin Jedi robe & Verlet cloth are built directly on MaceWinduSkin; no external samurai GLB preload needed. */
export async function loadSamuraiJediSource(_isMobile = false): Promise<THREE.Object3D | null> {
  return null;
}

let _roninClothTex: THREE.CanvasTexture | null = null;
let _roninClothMat: THREE.MeshStandardMaterial | null = null;
let _roninTrimMat: THREE.MeshStandardMaterial | null = null;
let _roninSashMat: THREE.MeshStandardMaterial | null = null;

function getRoninMaterials(): {
  cloth: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  sash: THREE.MeshStandardMaterial;
} {
  if (_roninClothMat && _roninTrimMat && _roninSashMat) {
    return { cloth: _roninClothMat, trim: _roninTrimMat, sash: _roninSashMat };
  }
  const sz = 256;
  const c = document.createElement('canvas');
  c.width = sz;
  c.height = sz;
  const ctx = c.getContext('2d')!;
  // Deep Samurai-Jedi slate-indigo & charcoal umber linen weave with subtle electrum lower border
  ctx.fillStyle = '#232632';
  ctx.fillRect(0, 0, sz, sz);
  for (let y = 0; y < sz; y += 2) {
    const rowTone = 32 + ((y * 7) % 9);
    ctx.fillStyle = `rgba(${rowTone}, ${rowTone + 3}, ${rowTone + 12}, 0.28)`;
    ctx.fillRect(0, y, sz, 1);
  }
  for (let x = 0; x < sz; x += 2) {
    const colTone = 40 + ((x * 5) % 8);
    ctx.fillStyle = `rgba(${colTone}, ${colTone - 2}, ${colTone + 6}, 0.24)`;
    ctx.fillRect(x, 0, 1, sz);
  }
  // Subtle weathered hem stripe along bottom UVs (v near 1 -> bottom row of canvas)
  ctx.fillStyle = '#181a24';
  ctx.fillRect(0, sz - 24, sz, 24);
  ctx.fillStyle = '#a48440';
  ctx.fillRect(0, sz - 20, sz, 5);
  ctx.fillStyle = '#7c622c';
  ctx.fillRect(0, sz - 12, sz, 2);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  _roninClothTex = tex;

  _roninClothMat = new THREE.MeshStandardMaterial({
    map: _roninClothTex,
    roughness: 0.86,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  _roninTrimMat = new THREE.MeshStandardMaterial({
    color: 0xc29a42,
    roughness: 0.34,
    metalness: 0.72,
    side: THREE.DoubleSide,
  });
  _roninSashMat = new THREE.MeshStandardMaterial({
    color: 0x4b1d20,
    roughness: 0.80,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  return { cloth: _roninClothMat, trim: _roninTrimMat, sash: _roninSashMat };
}

interface ClothConstraint {
  a: number;
  b: number;
  rest: number;
  stiff: number;
}

/**
 * Lightweight Real-Time World-Space Verlet Cloth Simulation (162 vertices total:
 * flowing Samurai-Jedi back cloak + 4 split thigh kama skirt panels) with live
 * skeleton capsule push-out collisions so garments never clip through Mace Windu's legs or torso.
 */
class MaceClothSim {
  readonly mesh: THREE.Mesh;
  private readonly geo: THREE.BufferGeometry;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly cur: Float32Array;
  private readonly prev: Float32Array;
  private readonly count: number;
  private readonly pinnedAnchor: (THREE.Object3D | null)[];
  private readonly constraints: ClothConstraint[] = [];
  private readonly iterations: number;
  private initialized = false;
  private lastClock = 0;

  // Scratch vectors (zero per-frame heap allocations)
  private readonly vP = new THREE.Vector3();
  private readonly vDown = new THREE.Vector3();
  private readonly vA = new THREE.Vector3();
  private readonly vB = new THREE.Vector3();
  private readonly vQ = new THREE.Vector3();
  private readonly invGrp = new THREE.Matrix4();

  constructor(
    cloakCols: number,
    cloakRows: number,
    cloakAnchors: THREE.Object3D[],
    cloakDropLen: number,
    kamaPanels: { cols: number; rows: number; anchors: THREE.Object3D[]; dropLen: number; radialOut: THREE.Vector3[] }[],
    mat: THREE.Material,
    isMobile: boolean,
  ) {
    this.iterations = isMobile ? 2 : 3;
    let totalVerts = cloakCols * cloakRows;
    for (const kp of kamaPanels) totalVerts += kp.cols * kp.rows;
    this.count = totalVerts;
    this.cur = new Float32Array(totalVerts * 3);
    this.prev = new Float32Array(totalVerts * 3);
    this.pinnedAnchor = new Array<THREE.Object3D | null>(totalVerts).fill(null);

    const posBuf = new Float32Array(totalVerts * 3);
    const uvBuf = new Float32Array(totalVerts * 2);
    const indices: number[] = [];

    const addConstraint = (ia: number, ib: number, rest: number, stiff: number) => {
      this.constraints.push({ a: ia, b: ib, rest, stiff });
    };

    // Helper to build a single quad-grid cloth patch (pin row r=0, hanging rows r=1..rows-1)
    let vOff = 0;
    const buildPatch = (
      cols: number,
      rows: number,
      anchors: THREE.Object3D[],
      dropLen: number,
      outDirs: THREE.Vector3[] | null,
      uSpan: number,
    ) => {
      const restRow = dropLen / Math.max(1, rows - 1);
      for (let r = 0; r < rows; r++) {
        const vFrac = r / Math.max(1, rows - 1);
        for (let c = 0; c < cols; c++) {
          const idx = vOff + r * cols + c;
          const anc = anchors[c];
          if (r === 0) this.pinnedAnchor[idx] = anc;
          uvBuf[idx * 2] = (c / Math.max(1, cols - 1)) * uSpan;
          uvBuf[idx * 2 + 1] = 1 - vFrac;

          // Rest-space approximation for initial horizontal spacing
          const out = outDirs ? outDirs[c] : null;
          posBuf[idx * 3] = anc.position.x + (out ? out.x * vFrac * 0.08 : 0);
          posBuf[idx * 3 + 1] = anc.position.y - vFrac * dropLen;
          posBuf[idx * 3 + 2] = anc.position.z + (out ? out.z * vFrac * 0.08 : -vFrac * 0.14);
        }
      }
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i0 = vOff + r * cols + c;
          if (c + 1 < cols) {
            const iR = i0 + 1;
            const dx = posBuf[iR * 3] - posBuf[i0 * 3];
            const dy = posBuf[iR * 3 + 1] - posBuf[i0 * 3 + 1];
            const dz = posBuf[iR * 3 + 2] - posBuf[i0 * 3 + 2];
            const rest = Math.max(0.025, Math.hypot(dx, dy, dz) * (1 + (r / rows) * 0.14));
            addConstraint(i0, iR, rest, 0.85);
          }
          if (r + 1 < rows) {
            const iD = i0 + cols;
            addConstraint(i0, iD, restRow, 0.98);
          }
          if (c + 1 < cols && r + 1 < rows) {
            const iDR = i0 + cols + 1;
            const iDL = i0 + 1;
            const iD0 = i0 + cols;
            const diagW = Math.hypot(
              posBuf[iDL * 3] - posBuf[i0 * 3],
              restRow,
              posBuf[iDL * 3 + 2] - posBuf[i0 * 3 + 2],
            );
            addConstraint(i0, iDR, diagW, 0.45);
            addConstraint(iDL, iD0, diagW, 0.45);
          }
          if (r + 2 < rows) {
            addConstraint(i0, i0 + cols * 2, restRow * 2, 0.32);
          }
        }
      }
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const a = vOff + r * cols + c;
          const b = a + 1;
          const c0 = a + cols;
          const d = c0 + 1;
          indices.push(a, c0, b, b, c0, d);
        }
      }
      vOff += cols * rows;
    };

    buildPatch(cloakCols, cloakRows, cloakAnchors, cloakDropLen, null, 1.0);
    for (const kp of kamaPanels) {
      buildPatch(kp.cols, kp.rows, kp.anchors, kp.dropLen, kp.radialOut, 0.6);
    }

    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(posBuf, 3);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uvBuf, 2));
    this.geo.setIndex(indices);
    this.geo.computeVertexNormals();

    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.name = 'MaceRoninVerletCloth';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = !isMobile;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
  }

  private pushOutCapsule(idx: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, rad: number): void {
    const o = idx * 3;
    const px = this.cur[o];
    const py = this.cur[o + 1];
    const pz = this.cur[o + 2];
    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const abLenSq = abx * abx + aby * aby + abz * abz;
    const t = abLenSq > 1e-8 ? Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / abLenSq)) : 0;
    const cx = ax + abx * t;
    const cy = ay + aby * t;
    const cz = az + abz * t;
    const dx = px - cx;
    const dy = py - cy;
    const dz = pz - cz;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < rad * rad && dSq > 1e-10) {
      const d = Math.sqrt(dSq);
      const s = rad / d;
      this.cur[o] = cx + dx * s;
      this.cur[o + 1] = cy + dy * s;
      this.cur[o + 2] = cz + dz * s;
    }
  }

  update(
    rootGroup: THREE.Group,
    hips: THREE.Bone | null,
    spine2: THREE.Bone | null,
    upLegL: THREE.Bone | null,
    legL: THREE.Bone | null,
    footL: THREE.Bone | null,
    upLegR: THREE.Bone | null,
    legR: THREE.Bone | null,
    footR: THREE.Bone | null,
  ): void {
    if (!this.mesh.visible) return;
    rootGroup.updateMatrixWorld(true);
    const now = typeof performance !== 'undefined' ? performance.now() * 0.001 : 0;
    const dt = this.lastClock > 0 ? Math.max(0.004, Math.min(0.036, now - this.lastClock)) : 1 / 60;
    this.lastClock = now;

    // Local radial down direction (-Y in Mace's body space handles both flat ground & spherical Tython!)
    this.vDown.set(0, -1, 0).applyQuaternion(rootGroup.getWorldQuaternion(_qTarget)).normalize();

    // Detect teleport / initial snap (> 2.5m anchor jump)
    let firstAnchorJump = false;
    if (!this.initialized) {
      firstAnchorJump = true;
    } else if (this.pinnedAnchor[0]) {
      this.pinnedAnchor[0].getWorldPosition(this.vP);
      const dSq =
        (this.vP.x - this.cur[0]) * (this.vP.x - this.cur[0]) +
        (this.vP.y - this.cur[1]) * (this.vP.y - this.cur[1]) +
        (this.vP.z - this.cur[2]) * (this.vP.z - this.cur[2]);
      if (dSq > 6.25) firstAnchorJump = true;
    }

    if (firstAnchorJump) {
      this.initialized = true;
      const arr = this.posAttr.array as Float32Array;
      for (let i = 0; i < this.count; i++) {
        this.vP.set(arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]).applyMatrix4(rootGroup.matrixWorld);
        if (this.pinnedAnchor[i]) {
          this.pinnedAnchor[i]!.getWorldPosition(this.vP);
        }
        this.cur[i * 3] = this.prev[i * 3] = this.vP.x;
        this.cur[i * 3 + 1] = this.prev[i * 3 + 1] = this.vP.y;
        this.cur[i * 3 + 2] = this.prev[i * 3 + 2] = this.vP.z;
      }
      return;
    }

    // Back-trail bias slightly behind Mace's spine so the cloak flows cleanly off his back instead of hugging forward
    const backDir = this.vA.set(0, 0, -1).applyQuaternion(_qTarget).normalize();
    const windX = backDir.x * 1.45 + Math.sin(now * 2.3) * 0.45;
    const windY = backDir.y * 1.45 + Math.cos(now * 1.7) * 0.18;
    const windZ = backDir.z * 1.45 + Math.cos(now * 2.1) * 0.45;
    const dtSq = dt * dt;
    const gx = this.vDown.x * 13.5 + windX;
    const gy = this.vDown.y * 13.5 + windY;
    const gz = this.vDown.z * 13.5 + windZ;
    const damp = 0.90;

    // 1. Verlet step
    for (let i = 0; i < this.count; i++) {
      const o = i * 3;
      const anc = this.pinnedAnchor[i];
      if (anc) {
        anc.getWorldPosition(this.vP);
        this.cur[o] = this.prev[o] = this.vP.x;
        this.cur[o + 1] = this.prev[o + 1] = this.vP.y;
        this.cur[o + 2] = this.prev[o + 2] = this.vP.z;
      } else {
        const cx = this.cur[o];
        const cy = this.cur[o + 1];
        const cz = this.cur[o + 2];
        const vx = (cx - this.prev[o]) * damp;
        const vy = (cy - this.prev[o + 1]) * damp;
        const vz = (cz - this.prev[o + 2]) * damp;
        this.prev[o] = cx;
        this.prev[o + 1] = cy;
        this.prev[o + 2] = cz;
        this.cur[o] = cx + vx + gx * dtSq;
        this.cur[o + 1] = cy + vy + gy * dtSq;
        this.cur[o + 2] = cz + vz + gz * dtSq;
      }
    }

    // Gather live world-space collision capsules
    let hasTorso = false;
    let tAx = 0, tAy = 0, tAz = 0, tBx = 0, tBy = 0, tBz = 0;
    if (hips && spine2) {
      hips.getWorldPosition(this.vA);
      spine2.getWorldPosition(this.vB);
      tAx = this.vA.x; tAy = this.vA.y; tAz = this.vA.z;
      tBx = this.vB.x; tBy = this.vB.y; tBz = this.vB.z;
      hasTorso = true;
    }
    let hasLegL = false, lAx = 0, lAy = 0, lAz = 0, lBx = 0, lBy = 0, lBz = 0;
    if (upLegL && legL) {
      upLegL.getWorldPosition(this.vA);
      legL.getWorldPosition(this.vB);
      lAx = this.vA.x; lAy = this.vA.y; lAz = this.vA.z;
      lBx = this.vB.x; lBy = this.vB.y; lBz = this.vB.z;
      hasLegL = true;
    }
    let hasLegR = false, rAx = 0, rAy = 0, rAz = 0, rBx = 0, rBy = 0, rBz = 0;
    if (upLegR && legR) {
      upLegR.getWorldPosition(this.vA);
      legR.getWorldPosition(this.vB);
      rAx = this.vA.x; rAy = this.vA.y; rAz = this.vA.z;
      rBx = this.vB.x; rBy = this.vB.y; rBz = this.vB.z;
      hasLegR = true;
    }
    let hasShinL = false, slAx = 0, slAy = 0, slAz = 0, slBx = 0, slBy = 0, slBz = 0;
    if (legL && footL) {
      legL.getWorldPosition(this.vA);
      footL.getWorldPosition(this.vB);
      slAx = this.vA.x; slAy = this.vA.y; slAz = this.vA.z;
      slBx = this.vB.x; slBy = this.vB.y; slBz = this.vB.z;
      hasShinL = true;
    }
    let hasShinR = false, srAx = 0, srAy = 0, srAz = 0, srBx = 0, srBy = 0, srBz = 0;
    if (legR && footR) {
      legR.getWorldPosition(this.vA);
      footR.getWorldPosition(this.vB);
      srAx = this.vA.x; srAy = this.vA.y; srAz = this.vA.z;
      srBx = this.vB.x; srBy = this.vB.y; srBz = this.vB.z;
      hasShinR = true;
    }

    // 2. Constraint relaxation + body capsule push-out
    for (let it = 0; it < this.iterations; it++) {
      for (let c = 0; c < this.constraints.length; c++) {
        const cn = this.constraints[c];
        const ia = cn.a;
        const ib = cn.b;
        const oa = ia * 3;
        const ob = ib * 3;
        const dx = this.cur[ob] - this.cur[oa];
        const dy = this.cur[ob + 1] - this.cur[oa + 1];
        const dz = this.cur[ob + 2] - this.cur[oa + 2];
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 1e-6) continue;
        const diff = ((dist - cn.rest) / dist) * cn.stiff;
        const pinA = this.pinnedAnchor[ia] !== null;
        const pinB = this.pinnedAnchor[ib] !== null;
        if (pinA && pinB) continue;
        if (pinA) {
          this.cur[ob] -= dx * diff;
          this.cur[ob + 1] -= dy * diff;
          this.cur[ob + 2] -= dz * diff;
        } else if (pinB) {
          this.cur[oa] += dx * diff;
          this.cur[oa + 1] += dy * diff;
          this.cur[oa + 2] += dz * diff;
        } else {
          const half = diff * 0.5;
          this.cur[oa] += dx * half;
          this.cur[oa + 1] += dy * half;
          this.cur[oa + 2] += dz * half;
          this.cur[ob] -= dx * half;
          this.cur[ob + 1] -= dy * half;
          this.cur[ob + 2] -= dz * half;
        }
      }

      for (let i = 0; i < this.count; i++) {
        if (this.pinnedAnchor[i]) continue;
        if (hasTorso) this.pushOutCapsule(i, tAx, tAy, tAz, tBx, tBy, tBz, 0.215);
        if (hasLegL) this.pushOutCapsule(i, lAx, lAy, lAz, lBx, lBy, lBz, 0.145);
        if (hasLegR) this.pushOutCapsule(i, rAx, rAy, rAz, rBx, rBy, rBz, 0.145);
        if (hasShinL) this.pushOutCapsule(i, slAx, slAy, slAz, slBx, slBy, slBz, 0.125);
        if (hasShinR) this.pushOutCapsule(i, srAx, srAy, srAz, srBx, srBy, srBz, 0.125);
      }
    }

    // 3. Write simulated positions into rootGroup local space & recompute normals
    this.invGrp.copy(rootGroup.matrixWorld).invert();
    const outArr = this.posAttr.array as Float32Array;
    for (let i = 0; i < this.count; i++) {
      const o = i * 3;
      this.vQ.set(this.cur[o], this.cur[o + 1], this.cur[o + 2]).applyMatrix4(this.invGrp);
      outArr[o] = this.vQ.x;
      outArr[o + 1] = this.vQ.y;
      outArr[o + 2] = this.vQ.z;
    }
    this.posAttr.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.geo.computeBoundingSphere();
  }
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vFrom = new THREE.Vector3();
const _vTo = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vLeft = new THREE.Vector3();
const _vFwd = new THREE.Vector3();
const _qRot = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();
const _qLocalDelta = new THREE.Quaternion();
const _qBody = new THREE.Quaternion();
const _qTarget = new THREE.Quaternion();
const _qId = new THREE.Quaternion();
const _qTmp = new THREE.Quaternion();
const _qTmp2 = new THREE.Quaternion();
const _qSpine0 = new THREE.Quaternion();
const _qSpine1 = new THREE.Quaternion();
const _qSpine2 = new THREE.Quaternion();
const _qHead = new THREE.Quaternion();
const _qNeck = new THREE.Quaternion();
const _qCurFoot = new THREE.Quaternion();
const _qFlatFoot = new THREE.Quaternion();
const _eul = new THREE.Euler();
const _mBasis = new THREE.Matrix4();

function rotateBoneWorldDir(
  bone: THREE.Bone | null,
  boneChild: THREE.Object3D | null,
  targetFrom: THREE.Object3D,
  targetTo: THREE.Object3D,
  weight = 1,
): void {
  if (!bone || !boneChild || !bone.parent) return;
  bone.getWorldPosition(_vA);
  boneChild.getWorldPosition(_vB);
  _vFrom.subVectors(_vB, _vA);
  targetFrom.getWorldPosition(_vA);
  targetTo.getWorldPosition(_vB);
  _vTo.subVectors(_vB, _vA);
  if (_vFrom.lengthSq() < 1e-10 || _vTo.lengthSq() < 1e-10) return;

  _qRot.setFromUnitVectors(_vFrom.normalize(), _vTo.normalize());
  if (weight < 1) _qRot.slerp(_qId, 1 - weight);
  bone.parent.getWorldQuaternion(_qParent);
  _qParentInv.copy(_qParent).invert();
  _qLocalDelta.copy(_qParentInv).multiply(_qRot).multiply(_qParent);
  bone.quaternion.premultiply(_qLocalDelta);
  bone.updateMatrixWorld(true);
}

function setBoneWorldQuat(bone: THREE.Bone | null, worldQuat: THREE.Quaternion): void {
  if (!bone || !bone.parent) return;
  bone.parent.getWorldQuaternion(_qParent);
  bone.quaternion.copy(_qParent.invert().multiply(worldQuat));
  bone.updateMatrixWorld(true);
}

/** Gently articulate LeftShoulder / RightShoulder clavicle (22-28% follow of arm elevation & protraction). */
function driveClavicleFromArm(
  clav: THREE.Bone | null,
  sideSign: 1 | -1,
  chestBasis: THREE.Quaternion,
  armFrom: THREE.Object3D,
  armTo: THREE.Object3D,
): void {
  if (!clav || !clav.parent) return;
  armFrom.getWorldPosition(_vA);
  armTo.getWorldPosition(_vB);
  _vFrom.subVectors(_vB, _vA);
  if (_vFrom.lengthSq() < 1e-8) return;
  _vFrom.normalize();

  _qTmp.copy(chestBasis).invert();
  _vFrom.applyQuaternion(_qTmp);
  const elev = clamp((_vFrom.y + 0.32) / 1.12, 0, 1);
  const pro = clamp(_vFrom.z, -0.42, 1.0);
  if (elev < 1e-4 && Math.abs(pro) < 1e-4) return;

  _eul.set(0, -sideSign * pro * 0.22, sideSign * elev * 0.28, 'YXZ');
  _qRot.setFromEuler(_eul);
  _qTmp2.copy(chestBasis).multiply(_qRot).multiply(_qTmp);

  clav.parent.getWorldQuaternion(_qParent);
  _qParentInv.copy(_qParent).invert();
  _qLocalDelta.copy(_qParentInv).multiply(_qTmp2).multiply(_qParent);
  clav.quaternion.premultiply(_qLocalDelta);
  clav.updateMatrixWorld(true);
}

/** Smooth height-based ankle roll blending with natural heel-strike & toe-off stride pitch. */
function blendFootAnkle(
  foot: THREE.Bone | null,
  restBodyQuat: THREE.Quaternion,
  footLocal: THREE.Vector3,
  bodyQuat: THREE.Quaternion,
): void {
  if (!foot || !foot.parent) return;
  const air = smoothstep(0.06, 0.34, footLocal.y);
  const groundW = 1 - air;
  if (groundW <= 0.001) return;

  const z = footLocal.z;
  const heelStrike = z > 0.04 ? -clamp((z - 0.04) * 0.58, 0, 0.22) * (1 - smoothstep(0.05, 0.26, footLocal.y) * 0.35) : 0;
  const toeOff = z < -0.04 ? clamp((-z - 0.04) * 0.85, 0, 0.36) * clamp(footLocal.y / 0.22, 0.25, 1.0) : 0;
  const stridePitch = (heelStrike + toeOff) * groundW;

  foot.getWorldQuaternion(_qCurFoot);
  _eul.set(stridePitch, 0, 0, 'YXZ');
  _qRot.setFromEuler(_eul);
  _qFlatFoot.copy(bodyQuat).multiply(_qRot).multiply(restBodyQuat);
  _qTarget.copy(_qCurFoot).slerp(_qFlatFoot, groundW);
  setBoneWorldQuat(foot, _qTarget);
}

/**
 * Playable rigged Mace Windu character skin (`assets/fotg/mace_windu.glb`).
 * Retargets Mixamo humanoid bones cleanly onto `Avatar`'s locomotion, Force powers, and combat IK.
 * Supports `setMissingRightArm(true)` for Acts I & II (collapsed RightForeArm/RightHand + seared dark tunic wrap).
 */
export class MaceWinduSkin {
  readonly group = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly boundBoneCount: number;

  private hips: THREE.Bone | null = null;
  private spine: THREE.Bone | null = null;
  private spine1: THREE.Bone | null = null;
  private spine2: THREE.Bone | null = null;
  private neck: THREE.Bone | null = null;
  private head: THREE.Bone | null = null;

  private shoulderL: THREE.Bone | null = null;
  private armL: THREE.Bone | null = null;
  private foreArmL: THREE.Bone | null = null;
  private handL: THREE.Bone | null = null;

  private shoulderR: THREE.Bone | null = null;
  private armR: THREE.Bone | null = null;
  private foreArmR: THREE.Bone | null = null;
  private handR: THREE.Bone | null = null;

  private upLegL: THREE.Bone | null = null;
  private legL: THREE.Bone | null = null;
  private footL: THREE.Bone | null = null;

  private upLegR: THREE.Bone | null = null;
  private legR: THREE.Bone | null = null;
  private footR: THREE.Bone | null = null;

  private controlledBones: THREE.Bone[] = [];
  private restLocalQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private hipsRestLocalPos = new THREE.Vector3();
  private hipsRestBodyY = 0.96;
  private hipsParentWorldScale = 1.0;
  private hipsRestBodyQuat = new THREE.Quaternion();
  private spineRestBodyQuat = new THREE.Quaternion();
  private spine1RestBodyQuat = new THREE.Quaternion();
  private spine2RestBodyQuat = new THREE.Quaternion();
  private neckRestBodyQuat = new THREE.Quaternion();
  private headRestBodyQuat = new THREE.Quaternion();
  private footLRestBodyQuat = new THREE.Quaternion();
  private footRRestBodyQuat = new THREE.Quaternion();
  private hipsRestInv = new THREE.Matrix4();
  private spine2RestInv = new THREE.Matrix4();

  private missingRightArm = false;
  private prostheticDroidArm = false;
  private samuraiJediOutfit = false;
  private stumpWrap: THREE.Group | null = null;
  private droidArmUpperMount: THREE.Group | null = null;
  private droidForeArmProxy: THREE.Group | null = null;
  private droidHandProxy: THREE.Group | null = null;
  private droidHandTip: THREE.Object3D | null = null;
  private cloneArmorParts: THREE.Object3D[] = [];
  private samuraiTorsoMount: THREE.Group | null = null;
  private samuraiHipsMount: THREE.Group | null = null;
  private samuraiMounted = false;
  private clothSim: MaceClothSim | null = null;
  private isMobile = false;

  constructor(src: MaceWinduSource, isMobile = false) {
    this.isMobile = isMobile;
    this.model = SkeletonUtils.clone(src.scene);
    this.model.scale.setScalar(src.scale);
    this.model.rotation.y = src.yawFix;
    this.model.position.copy(src.offset);
    protectCustomShaderObject(this.model);
    this.group.add(this.model);

    const byBase = new Map<string, THREE.Bone>();
    this.model.traverse((o) => {
      if ((o as THREE.Bone).isBone) {
        const base = cleanBoneName(o.name);
        if (!byBase.has(base)) {
          byBase.set(base, o as THREE.Bone);
        }
      }
    });

    this.hips = byBase.get('Hips') ?? null;
    this.spine = byBase.get('Spine') ?? null;
    this.spine1 = byBase.get('Spine1') ?? null;
    this.spine2 = byBase.get('Spine2') ?? null;
    this.neck = byBase.get('Neck') ?? null;
    this.head = byBase.get('Head') ?? null;

    this.shoulderL = byBase.get('LeftShoulder') ?? null;
    this.armL = byBase.get('LeftArm') ?? null;
    this.foreArmL = byBase.get('LeftForeArm') ?? null;
    this.handL = byBase.get('LeftHand') ?? null;

    this.shoulderR = byBase.get('RightShoulder') ?? null;
    this.armR = byBase.get('RightArm') ?? null;
    this.foreArmR = byBase.get('RightForeArm') ?? null;
    this.handR = byBase.get('RightHand') ?? null;

    this.upLegL = byBase.get('LeftUpLeg') ?? null;
    this.legL = byBase.get('LeftLeg') ?? null;
    this.footL = byBase.get('LeftFoot') ?? null;

    this.upLegR = byBase.get('RightUpLeg') ?? null;
    this.legR = byBase.get('RightLeg') ?? null;
    this.footR = byBase.get('RightFoot') ?? null;

    for (const b of [
      this.hips,
      this.spine,
      this.spine1,
      this.spine2,
      this.neck,
      this.head,
      this.shoulderL,
      this.armL,
      this.foreArmL,
      this.handL,
      this.shoulderR,
      this.armR,
      this.foreArmR,
      this.handR,
      this.upLegL,
      this.legL,
      this.footL,
      this.upLegR,
      this.legR,
      this.footR,
    ]) {
      if (b) {
        this.controlledBones.push(b);
        this.restLocalQuats.set(b, b.quaternion.clone());
      }
    }
    this.boundBoneCount = this.controlledBones.length;

    this.group.position.set(0, 0, 0);
    this.group.quaternion.identity();
    this.group.scale.set(1, 1, 1);
    this.group.updateMatrixWorld(true);

    if (this.hips) {
      this.hipsRestLocalPos.copy(this.hips.position);
      this.hips.getWorldPosition(_vA);
      this.hipsRestBodyY = _vA.y;
      this.hips.getWorldQuaternion(this.hipsRestBodyQuat);
      this.hipsRestInv.copy(this.hips.matrixWorld).invert();
      if (this.hips.parent) {
        this.hips.parent.getWorldScale(_vB);
        this.hipsParentWorldScale = Math.max(1e-5, Math.abs(_vB.y));
      }
    }
    if (this.spine) this.spine.getWorldQuaternion(this.spineRestBodyQuat);
    if (this.spine1) this.spine1.getWorldQuaternion(this.spine1RestBodyQuat);
    if (this.spine2) {
      this.spine2.getWorldQuaternion(this.spine2RestBodyQuat);
      this.spine2RestInv.copy(this.spine2.matrixWorld).invert();
    }
    if (this.neck) this.neck.getWorldQuaternion(this.neckRestBodyQuat);
    if (this.head) this.head.getWorldQuaternion(this.headRestBodyQuat);
    if (this.footL) this.footL.getWorldQuaternion(this.footLRestBodyQuat);
    if (this.footR) this.footR.getWorldQuaternion(this.footRRestBodyQuat);

    this.buildRightStumpWrap();
    this.buildProstheticDroidArm();
    this.buildCloneArmorKitbash();
  }

  private buildRightStumpWrap(): void {
    if (!this.armR || !this.foreArmR) return;
    const wrap = new THREE.Group();
    wrap.name = 'MaceRightArmStumpWrap';

    const armWorldScale = new THREE.Vector3(1, 1, 1);
    this.armR.getWorldScale(armWorldScale);
    const invScale = 1 / Math.max(1e-4, Math.abs(armWorldScale.y));

    const clothMat = new THREE.MeshStandardMaterial({
      color: 0x2a1f18,
      roughness: 0.92,
      metalness: 0.04,
    });
    const bandMat = new THREE.MeshStandardMaterial({
      color: 0x171210,
      roughness: 0.85,
      metalness: 0.1,
    });
    const searMat = new THREE.MeshStandardMaterial({
      color: 0x3b241c,
      roughness: 0.88,
      metalness: 0.06,
    });

    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.064, 0.105, 12), clothMat);
    sleeve.position.y = -0.028;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.054, 12, 8), searMat);
    cap.scale.set(1, 0.72, 1);
    cap.position.y = 0.022;
    const wrapBand1 = new THREE.Mesh(new THREE.TorusGeometry(0.056, 0.009, 6, 14).rotateX(Math.PI * 0.5), bandMat);
    wrapBand1.position.y = -0.004;
    const wrapBand2 = new THREE.Mesh(new THREE.TorusGeometry(0.059, 0.008, 6, 14).rotateX(Math.PI * 0.5), bandMat);
    wrapBand2.position.y = -0.044;

    wrap.add(sleeve, cap, wrapBand1, wrapBand2);
    wrap.scale.setScalar(invScale);

    // Position wrap at the right elbow joint along armR -> foreArmR
    const localElbow = this.foreArmR.position.clone();
    wrap.position.copy(localElbow);
    if (localElbow.lengthSq() > 1e-6) {
      const axis = localElbow.clone().normalize();
      wrap.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
    }
    wrap.visible = false;
    this.armR.add(wrap);
    this.stumpWrap = wrap;
  }

  /** Build articulated weathered B1 Battle-Droid prosthetic right forearm, brass pistons & mechanical claw hand. */
  private buildProstheticDroidArm(): void {
    if (!this.armR || !this.foreArmR || !this.handR) return;

    const armWorldScale = new THREE.Vector3(1, 1, 1);
    this.armR.getWorldScale(armWorldScale);
    const invScale = 1 / Math.max(1e-4, Math.abs(armWorldScale.y));

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x8b929a,
      roughness: 0.36,
      metalness: 0.84,
    });
    const bronzeMat = new THREE.MeshStandardMaterial({
      color: 0xb08a52,
      roughness: 0.34,
      metalness: 0.82,
    });
    const darkServoMat = new THREE.MeshStandardMaterial({
      color: 0x262a32,
      roughness: 0.52,
      metalness: 0.72,
    });
    const cableMat = new THREE.MeshStandardMaterial({
      color: 0x161920,
      roughness: 0.72,
      metalness: 0.25,
    });
    const ledMat = new THREE.MeshBasicMaterial({ color: 0x62e8ff });

    // Measure world rest length of forearm (foreArmR -> handR)
    const pElbow = new THREE.Vector3();
    const pWrist = new THREE.Vector3();
    this.foreArmR.getWorldPosition(pElbow);
    this.handR.getWorldPosition(pWrist);
    const foreLen = Math.max(0.22, pElbow.distanceTo(pWrist));

    // Upper-arm cuff & rotary elbow servo housing attached to armR
    const upperMount = new THREE.Group();
    upperMount.name = 'MaceDroidArmUpper';
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.062, 0.095, 12), darkServoMat);
    cuff.position.y = -0.045;
    const elbowDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.075, 12).rotateZ(Math.PI * 0.5), steelMat);
    const elbowBolt = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.088, 10).rotateZ(Math.PI * 0.5), bronzeMat);
    upperMount.add(cuff, elbowDrum, elbowBolt);
    upperMount.scale.setScalar(invScale);
    upperMount.position.copy(this.foreArmR.position);
    if (this.foreArmR.position.lengthSq() > 1e-6) {
      upperMount.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), this.foreArmR.position.clone().normalize());
    }
    upperMount.visible = false;
    this.armR.add(upperMount);
    this.droidArmUpperMount = upperMount;

    // Forearm proxy attached to armR (sibling of foreArmR so collapsing organic foreArmR NEVER shrinks prosthetic!)
    const foreProxy = new THREE.Group();
    foreProxy.name = 'MaceDroidForeArmProxy';
    foreProxy.position.copy(this.foreArmR.position);
    foreProxy.quaternion.copy(this.foreArmR.quaternion);

    const foreVisual = new THREE.Group();
    foreVisual.scale.setScalar(invScale);

    // Align visual along local foreArmR -> handR axis
    const handLocalDir = this.handR.position.clone();
    if (handLocalDir.lengthSq() > 1e-6) {
      foreVisual.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), handLocalDir.clone().normalize());
    }

    // Twin B1 skeletal forearm struts + central brass hydraulic piston + actuator cable + wrist collar
    const mainShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.034, foreLen * 0.88, 10), steelMat);
    mainShaft.position.y = foreLen * 0.45;
    const outerPlate = new THREE.Mesh(new THREE.BoxGeometry(0.058, foreLen * 0.62, 0.048), steelMat);
    outerPlate.position.set(0, foreLen * 0.42, -0.012);
    const pistonL = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, foreLen * 0.78, 8), bronzeMat);
    pistonL.position.set(0.024, foreLen * 0.46, 0.016);
    const pistonR = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, foreLen * 0.78, 8), bronzeMat);
    pistonR.position.set(-0.024, foreLen * 0.46, 0.016);
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, foreLen * 0.72, 6), cableMat);
    cable.position.set(0, foreLen * 0.44, 0.028);
    const midBand = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.007, 6, 14).rotateX(Math.PI * 0.5), darkServoMat);
    midBand.position.y = foreLen * 0.52;
    const wristCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.030, 0.042, 10), darkServoMat);
    wristCollar.position.y = foreLen * 0.90;
    const statusLed = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.018, 0.008), ledMat);
    statusLed.position.set(0, foreLen * 0.56, -0.036);
    foreVisual.add(mainShaft, outerPlate, pistonL, pistonR, cable, midBand, wristCollar, statusLed);

    // Mechanical 3-finger skeletal battle-droid claw hand mounted at wrist
    const handProxy = new THREE.Group();
    handProxy.name = 'MaceDroidHandProxy';
    handProxy.position.y = foreLen;

    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.078, 0.030), steelMat);
    palm.position.y = 0.042;
    const knuckleBar = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.072, 8).rotateZ(Math.PI * 0.5), bronzeMat);
    knuckleBar.position.y = 0.082;
    handProxy.add(palm, knuckleBar);

    // Three articulated metallic battle-droid fingers + opposable thumb
    const fingerOffsets: [number, number][] = [
      [-0.024, 0.072],
      [0.0, 0.082],
      [0.024, 0.070],
    ];
    for (const [fx, flen] of fingerOffsets) {
      const prox = new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.0085, flen * 0.58, 6), steelMat);
      prox.position.set(fx, 0.082 + flen * 0.26, 0.008);
      prox.rotation.x = 0.28;
      const dist = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0072, flen * 0.48, 6), darkServoMat);
      dist.position.set(fx, 0.082 + flen * 0.66, 0.028);
      dist.rotation.x = 0.68;
      handProxy.add(prox, dist);
    }
    const thumb = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.009, 0.056, 6), bronzeMat);
    thumb.position.set(0.042, 0.048, 0.022);
    thumb.rotation.set(0.45, 0, -0.62);
    handProxy.add(thumb);

    const tip = new THREE.Object3D();
    tip.position.set(0, 0.075, 0.02);
    handProxy.add(tip);
    this.droidHandTip = tip;

    foreVisual.add(handProxy);
    foreProxy.add(foreVisual);
    foreProxy.visible = false;
    this.armR.add(foreProxy);
    this.droidForeArmProxy = foreProxy;
    this.droidHandProxy = handProxy;
  }

  /** Build Clone Wars General white-and-gold armor kitbash plates (pauldrons, left vambrace, shin greaves). */
  private buildCloneArmorKitbash(): void {
    const plastoidWhite = new THREE.MeshStandardMaterial({
      color: 0xe6eaf0,
      roughness: 0.34,
      metalness: 0.22,
    });
    const weatheredWhite = new THREE.MeshStandardMaterial({
      color: 0xc8ccd2,
      roughness: 0.48,
      metalness: 0.26,
    });
    const goldTrim = new THREE.MeshStandardMaterial({
      color: 0xd4a43e,
      roughness: 0.28,
      metalness: 0.78,
    });
    const darkStrap = new THREE.MeshStandardMaterial({
      color: 0x1e222a,
      roughness: 0.72,
      metalness: 0.24,
    });

    const addBoneAttachment = (bone: THREE.Bone | null, child: THREE.Object3D, localPos: THREE.Vector3) => {
      if (!bone) return;
      const ws = new THREE.Vector3(1, 1, 1);
      bone.getWorldScale(ws);
      const inv = 1 / Math.max(1e-4, Math.abs(ws.y));
      const wrap = new THREE.Group();
      wrap.position.copy(localPos);
      wrap.scale.setScalar(inv);
      wrap.add(child);
      wrap.visible = false;
      bone.add(wrap);
      this.cloneArmorParts.push(wrap);
    };

    // 1. Left & Right Clone Shoulder Pauldrons (mounted on upper arms near shoulder sockets)
    for (const side of ['L', 'R'] as const) {
      const bone = side === 'L' ? this.armL : this.armR;
      if (!bone) continue;
      const pauldron = new THREE.Group();
      const shell = new THREE.Mesh(
        new THREE.SphereGeometry(0.105, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
        side === 'L' ? plastoidWhite : weatheredWhite,
      );
      shell.scale.set(1.18, 0.85, 1.05);
      const rim = new THREE.Mesh(
        new THREE.TorusGeometry(0.102, 0.011, 6, 18).rotateX(Math.PI * 0.5),
        goldTrim,
      );
      rim.position.y = -0.018;
      pauldron.add(shell, rim);
      pauldron.rotation.z = side === 'L' ? 0.36 : -0.36;
      addBoneAttachment(bone, pauldron, new THREE.Vector3(0, 0, 0));
    }

    // 2. Left Clone Forearm Vambrace / Gauntlet with wrist comm panel
    if (this.foreArmL && this.handL) {
      const p0 = new THREE.Vector3();
      const p1 = new THREE.Vector3();
      this.foreArmL.getWorldPosition(p0);
      this.handL.getWorldPosition(p1);
      const len = Math.max(0.22, p0.distanceTo(p1));
      const vambrace = new THREE.Group();
      const dir = this.handL.position.clone();
      if (dir.lengthSq() > 1e-6) {
        vambrace.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      }
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.056, len * 0.72, 12), plastoidWhite);
      cuff.position.y = len * 0.48;
      const comm = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.068, 0.022), darkStrap);
      comm.position.set(0, len * 0.52, -0.046);
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.047, 0.049, 0.022, 12), goldTrim);
      stripe.position.y = len * 0.74;
      vambrace.add(cuff, comm, stripe);
      addBoneAttachment(this.foreArmL, vambrace, new THREE.Vector3(0, 0, 0));
    }

    // 3. Left & Right Clone Shin Greaves + Knee Plates
    for (const [legBone, footBone] of [
      [this.legL, this.footL],
      [this.legR, this.footR],
    ] as const) {
      if (!legBone || !footBone) continue;
      const p0 = new THREE.Vector3();
      const p1 = new THREE.Vector3();
      legBone.getWorldPosition(p0);
      footBone.getWorldPosition(p1);
      const len = Math.max(0.32, p0.distanceTo(p1));
      const greave = new THREE.Group();
      const dir = footBone.position.clone();
      if (dir.lengthSq() > 1e-6) {
        greave.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      }
      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.072, len * 0.76, 12), plastoidWhite);
      shin.position.y = len * 0.48;
      const knee = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.088, 0.058), plastoidWhite);
      knee.position.set(0, len * 0.06, 0.048);
      const kneeTrim = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.018, 0.064), goldTrim);
      kneeTrim.position.set(0, len * 0.06, 0.052);
      const strap = new THREE.Mesh(new THREE.TorusGeometry(0.064, 0.008, 6, 14).rotateX(Math.PI * 0.5), darkStrap);
      strap.position.y = len * 0.25;
      greave.add(shin, knee, kneeTrim, strap);
      addBoneAttachment(legBone, greave, new THREE.Vector3(0, 0, 0));
    }
  }

  /**
   * Build Mace Windu's anatomically fitted sleepless Ronin chest surcoat & stand collar (spine2),
   * wrapped Obi waist sash & electrum clasp (hips), and world-space Verlet cloth cloak + 4 thigh kama panels.
   */
  private buildFittedRoninGarment(): void {
    if (this.samuraiMounted || !this.spine2 || !this.hips) return;
    this.samuraiMounted = true;
    const { cloth, trim, sash } = getRoninMaterials();

    const torsoMount = new THREE.Group();
    torsoMount.name = 'MaceRoninTorsoMount';
    this.spine2RestInv.clone().decompose(torsoMount.position, torsoMount.quaternion, torsoMount.scale);
    torsoMount.visible = this.samuraiJediOutfit;
    this.spine2.add(torsoMount);
    this.samuraiTorsoMount = torsoMount;

    const hipsMount = new THREE.Group();
    hipsMount.name = 'MaceRoninHipsMount';
    this.hipsRestInv.clone().decompose(hipsMount.position, hipsMount.quaternion, hipsMount.scale);
    hipsMount.visible = this.samuraiJediOutfit;
    this.hips.add(hipsMount);
    this.samuraiHipsMount = hipsMount;

    // 1. Fitted sleeveless Ronin V-overlap surcoat lapels + structured stand collar (calibrated to 1.88m Mixamo chest)
    for (const side of [-1, 1]) {
      const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.34, 0.255), cloth);
      lapel.position.set(side * 0.082, 1.32, 0.012);
      lapel.rotation.z = side * 0.22;
      lapel.rotation.y = side * 0.14;
      const trimBand = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.345, 0.264), trim);
      trimBand.position.set(side * 0.025, 1.32, 0.016);
      trimBand.rotation.z = side * 0.22;
      torsoMount.add(lapel, trimBand);
    }
    const dorsalVest = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.34, 0.055), cloth);
    dorsalVest.position.set(0, 1.33, -0.105);
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.112, 0.128, 0.075, 14, 1, true, -Math.PI * 0.62, Math.PI * 1.24),
      cloth,
    );
    collar.position.set(0, 1.505, -0.01);
    collar.rotation.y = Math.PI;
    const collarRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.114, 0.008, 6, 14, Math.PI * 1.22),
      trim,
    );
    collarRim.position.set(0, 1.54, -0.01);
    collarRim.rotation.set(Math.PI * 0.5, 0, Math.PI - (Math.PI * 1.22) * 0.5);
    torsoMount.add(dorsalVest, collar, collarRim);

    // 2. Wrapped Obi waist sash + dorsal knot + electrum belt clasp mounted on hips
    const obiWrap = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.212, 0.125, 16), sash);
    obiWrap.scale.set(1.06, 1, 0.72);
    obiWrap.position.set(0, 1.07, 0.005);
    const obiBelt = new THREE.Mesh(new THREE.CylinderGeometry(0.198, 0.215, 0.036, 16), cloth);
    obiBelt.scale.set(1.07, 1, 0.74);
    obiBelt.position.set(0, 1.065, 0.005);
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.052, 0.032), trim);
    buckle.position.set(0, 1.065, 0.158);
    const obiKnot = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.068, 0.052), sash);
    obiKnot.position.set(0, 1.075, -0.155);
    hipsMount.add(obiWrap, obiBelt, buckle, obiKnot);

    // 3. Real-Time Verlet Cloth Cloak (9x10) pinned across shoulders/nape
    const cloakCols = 9;
    const cloakRows = 10;
    const cloakAnchors: THREE.Object3D[] = [];
    for (let c = 0; c < cloakCols; c++) {
      const u = (c / (cloakCols - 1)) * 2 - 1; // -1 right shoulder .. +1 left shoulder
      const anc = new THREE.Object3D();
      anc.position.set(u * 0.205, 1.505 - Math.abs(u) * 0.035, -0.095 - (1 - Math.abs(u)) * 0.045);
      torsoMount.add(anc);
      cloakAnchors.push(anc);
    }

    // 4. Four Split Samurai-Jedi Thigh Kama Panels (3x6 each) pinned cleanly around Obi waist sash
    const panelSpecs: { startDeg: number; endDeg: number }[] = [
      { startDeg: 28, endDeg: 82 },    // Front-Left
      { startDeg: -82, endDeg: -28 },  // Front-Right
      { startDeg: 98, endDeg: 166 },   // Back-Left
      { startDeg: -166, endDeg: -98 }, // Back-Right
    ];
    const kamaPanels: { cols: number; rows: number; anchors: THREE.Object3D[]; dropLen: number; radialOut: THREE.Vector3[] }[] = [];
    for (const ps of panelSpecs) {
      const cols = 3;
      const rows = 6;
      const anchors: THREE.Object3D[] = [];
      const radialOut: THREE.Vector3[] = [];
      for (let c = 0; c < cols; c++) {
        const ang = THREE.MathUtils.degToRad(ps.startDeg + (c / (cols - 1)) * (ps.endDeg - ps.startDeg));
        const nx = Math.sin(ang);
        const nz = Math.cos(ang);
        const anc = new THREE.Object3D();
        anc.position.set(nx * 0.215, 1.03, nz * 0.155);
        hipsMount.add(anc);
        anchors.push(anc);
        radialOut.push(new THREE.Vector3(nx, 0, nz).normalize());
      }
      kamaPanels.push({ cols, rows, anchors, dropLen: 0.48, radialOut });
    }

    this.clothSim = new MaceClothSim(cloakCols, cloakRows, cloakAnchors, 1.08, kamaPanels, cloth, this.isMobile);
    this.clothSim.mesh.visible = this.samuraiJediOutfit;
    this.group.add(this.clothSim.mesh);
  }

  /** Sever or restore Mace Windu's right forearm at the elbow. */
  setMissingRightArm(missing: boolean): void {
    this.missingRightArm = missing;
    this.applyArmVisualState();
  }

  isMissingRightArm(): boolean {
    return this.missingRightArm;
  }

  /** Equip or remove salvaged B1 battle-droid right forearm prosthetic. */
  setProstheticDroidArm(active: boolean): void {
    this.prostheticDroidArm = active;
    this.applyArmVisualState();
  }

  isProstheticDroidArm(): boolean {
    return this.prostheticDroidArm;
  }

  /** Equip or remove Mace Windu's Samurai-Jedi Ronin garment, Verlet cloth cloak/kama & Clone Wars General armor kitbash. */
  setSamuraiJediOutfit(active: boolean): void {
    this.samuraiJediOutfit = active;
    for (const p of this.cloneArmorParts) {
      p.visible = active;
    }
    if (active && !this.samuraiMounted) {
      this.buildFittedRoninGarment();
    }
    if (this.samuraiTorsoMount) this.samuraiTorsoMount.visible = active;
    if (this.samuraiHipsMount) this.samuraiHipsMount.visible = active;
    if (this.clothSim) this.clothSim.mesh.visible = active;
  }

  isSamuraiJediOutfit(): boolean {
    return this.samuraiJediOutfit;
  }

  private applyArmVisualState(): void {
    const collapseOrganic = this.missingRightArm || this.prostheticDroidArm;
    const s = collapseOrganic ? 0.0001 : 1;
    if (this.foreArmR) {
      this.foreArmR.scale.setScalar(s);
    }
    if (this.handR) {
      this.handR.scale.setScalar(s);
    }
    if (this.stumpWrap) {
      this.stumpWrap.visible = this.missingRightArm && !this.prostheticDroidArm;
    }
    if (this.droidArmUpperMount) {
      this.droidArmUpperMount.visible = this.prostheticDroidArm;
    }
    if (this.droidForeArmProxy) {
      this.droidForeArmProxy.visible = this.prostheticDroidArm;
    }
  }

  getLeftHandWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    if (this.handL) return this.handL.getWorldPosition(out);
    return this.group.getWorldPosition(out);
  }

  getRightHandWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    if (this.prostheticDroidArm && this.droidHandTip) {
      return this.droidHandTip.getWorldPosition(out);
    }
    if (this.missingRightArm && this.foreArmR) {
      return this.foreArmR.getWorldPosition(out);
    }
    if (this.handR) return this.handR.getWorldPosition(out);
    return this.group.getWorldPosition(out);
  }

  /** Align Mace Windu's Mixamo skeleton in real time to `av`'s locomotion, Force-cast, and combat IK pose. */
  syncFromAvatar(av: Avatar): void {
    for (const b of this.controlledBones) {
      const rq = this.restLocalQuats.get(b);
      if (rq) b.quaternion.copy(rq);
    }
    if (this.hips) {
      this.hips.position.copy(this.hipsRestLocalPos);
    }
    // Temporarily restore full scale while reading bone directions, then re-apply stump collapse
    if (this.foreArmR) this.foreArmR.scale.setScalar(1);
    if (this.handR) this.handR.scale.setScalar(1);

    this.group.updateMatrixWorld(true);
    this.group.getWorldQuaternion(_qBody);

    // 1. Hips orientation + vertical stride bounce (calibrated against 0.94m Avatar standing hip height)
    if (this.hips) {
      av.hips.getWorldPosition(_vA);
      const localHipsY = _vB.copy(_vA).applyMatrix4(_mBasis.copy(av.body.matrixWorld).invert()).y;
      const avStandingHipY = 0.94;
      const dyBody = Math.max(-0.55, Math.min(0.28, (localHipsY - avStandingHipY) * (this.hipsRestBodyY / avStandingHipY)));
      this.hips.position.y = this.hipsRestLocalPos.y + dyBody / this.hipsParentWorldScale;

      av.spine[0].getWorldPosition(_vB);
      _vUp.subVectors(_vB, _vA);
      if (_vUp.lengthSq() < 1e-6) _vUp.set(0, 1, 0).applyQuaternion(_qBody);
      else _vUp.normalize();

      av.leg.L[0].getWorldPosition(_vFrom);
      av.leg.R[0].getWorldPosition(_vTo);
      _vLeft.subVectors(_vFrom, _vTo);
      _vLeft.addScaledVector(_vUp, -_vLeft.dot(_vUp));
      if (_vLeft.lengthSq() < 1e-6) _vLeft.set(1, 0, 0).applyQuaternion(_qBody);
      else _vLeft.normalize();

      _vFwd.crossVectors(_vLeft, _vUp).normalize();
      _vUp.crossVectors(_vFwd, _vLeft).normalize();
      _mBasis.makeBasis(_vLeft, _vUp, _vFwd);
      _qTarget.setFromRotationMatrix(_mBasis).multiply(this.hipsRestBodyQuat);
      setBoneWorldQuat(this.hips, _qTarget);
    }

    // 2. Spine Chain (full 3-axis calibrated basis transfers both swing AND axial torso twist!)
    av.spine[0].getWorldQuaternion(_qTmp);
    _qSpine0.copy(_qTmp).multiply(av.spineRestWorldInv[0]);
    if (this.spine) {
      _qTarget.copy(_qSpine0).multiply(this.spineRestBodyQuat);
      setBoneWorldQuat(this.spine, _qTarget);
    }

    av.spine[1].getWorldQuaternion(_qTmp);
    _qSpine1.copy(_qTmp).multiply(av.spineRestWorldInv[1]);
    if (this.spine1) {
      _qTarget.copy(_qSpine1).multiply(this.spine1RestBodyQuat);
      setBoneWorldQuat(this.spine1, _qTarget);
    }

    av.spine[2].getWorldQuaternion(_qTmp);
    _qSpine2.copy(_qTmp).multiply(av.spineRestWorldInv[2]);
    if (this.spine2) {
      _qTarget.copy(_qSpine2).multiply(this.spine2RestBodyQuat);
      setBoneWorldQuat(this.spine2, _qTarget);
    }

    // 3. Neck & Head tracking from av.head's true 3-axis world basis (preserves av.look(yaw, pitch)!)
    av.head.getWorldQuaternion(_qTmp);
    _qHead.copy(_qTmp).multiply(av.headRestWorldInv);
    if (this.neck) {
      _qNeck.copy(_qSpine2).slerp(_qHead, 0.42);
      _qTarget.copy(_qNeck).multiply(this.neckRestBodyQuat);
      setBoneWorldQuat(this.neck, _qTarget);
    }
    if (this.head) {
      _qTarget.copy(_qHead).multiply(this.headRestBodyQuat);
      setBoneWorldQuat(this.head, _qTarget);
    }

    // 4. Clavicles (22-28% elevation & protraction follow so overhead slashes & Force Push never pinch deltoids)
    driveClavicleFromArm(this.shoulderL, 1, _qSpine2, av.arm.L[0], av.arm.L[1]);
    driveClavicleFromArm(this.shoulderR, -1, _qSpine2, av.arm.R[0], av.arm.R[1]);

    // 5. Arms (left arm always intact; right upper arm moves naturally even with severed forearm!)
    rotateBoneWorldDir(this.armL, this.foreArmL, av.arm.L[0], av.arm.L[1]);
    rotateBoneWorldDir(this.foreArmL, this.handL, av.arm.L[1], av.arm.L[2]);
    rotateBoneWorldDir(this.armR, this.foreArmR, av.arm.R[0], av.arm.R[1]);
    if (!this.missingRightArm) {
      rotateBoneWorldDir(this.foreArmR, this.handR, av.arm.R[1], av.arm.R[2]);
    }

    // 6. Legs + smooth height-blended ankle roll & stride heel-strike / toe-off pitch
    rotateBoneWorldDir(this.upLegL, this.legL, av.leg.L[0], av.leg.L[1]);
    rotateBoneWorldDir(this.legL, this.footL, av.leg.L[1], av.leg.L[2]);
    rotateBoneWorldDir(this.upLegR, this.legR, av.leg.R[0], av.leg.R[1]);
    rotateBoneWorldDir(this.legR, this.footR, av.leg.R[1], av.leg.R[2]);

    av.leg.L[2].getWorldPosition(_vA);
    av.root.worldToLocal(_vA);
    blendFootAnkle(this.footL, this.footLRestBodyQuat, _vA, _qBody);

    av.leg.R[2].getWorldPosition(_vB);
    av.root.worldToLocal(_vB);
    blendFootAnkle(this.footR, this.footRRestBodyQuat, _vB, _qBody);

    // Sync Battle-Droid prosthetic forearm proxy to live retargeted foreArmR before collapsing organic skin
    if (this.prostheticDroidArm && this.foreArmR && this.droidForeArmProxy) {
      this.droidForeArmProxy.position.copy(this.foreArmR.position);
      this.droidForeArmProxy.quaternion.copy(this.foreArmR.quaternion);
    }

    // Re-apply missing / prosthetic right forearm organic collapse cleanly after retargeting
    this.applyArmVisualState();
    if (this.samuraiJediOutfit && this.clothSim) {
      this.clothSim.update(this.group, this.hips, this.spine2, this.upLegL, this.legL, this.footL, this.upLegR, this.legR, this.footR);
    }
  }

  /**
   * Standalone procedural idle & Vaapad Form VII combat pose for 3D Showcase & Menu Preview
   * (no Avatar instance required). Keeps all 18 Mixamo joints aligned without twisted axes.
   */
  syncShowcasePose(time: number, actionActive: boolean): void {
    for (const b of this.controlledBones) {
      const rq = this.restLocalQuats.get(b);
      if (rq) b.quaternion.copy(rq);
    }
    if (this.hips) {
      this.hips.position.copy(this.hipsRestLocalPos);
    }
    if (this.foreArmR) this.foreArmR.scale.setScalar(1);
    if (this.handR) this.handR.scale.setScalar(1);
    this.group.updateMatrixWorld(true);
    this.group.getWorldQuaternion(_qBody);

    const breathPhase = Math.sin(time * 2.05);
    const breath2 = Math.sin(time * 2.05 - 0.55);
    const breathe = breathPhase * 0.026;
    const weightShift = Math.sin(time * 0.92);
    const sway = weightShift * 0.045;

    if (actionActive) {
      // Dynamic Vaapad Form VII combat poise: athletic weight shift, ribcage breath & figure-8 blade-flourish wrist arc
      const fl = Math.sin(time * 2.4);
      const fl2 = Math.cos(time * 1.85);
      const flourish = Math.sin(time * 1.2) * 0.5 + 0.5;
      const fig8X = Math.sin(time * 2.4) * 0.14;
      const fig8Y = Math.sin(time * 4.8) * 0.09;
      if (this.hips) {
        this.hips.position.x = this.hipsRestLocalPos.x + (weightShift * 0.026) / this.hipsParentWorldScale;
        this.hips.position.y = this.hipsRestLocalPos.y - (0.056 + Math.abs(weightShift) * 0.012 - breathPhase * 0.008) / this.hipsParentWorldScale;
      }
      applyBoneBodyEuler(this.hips, this.restLocalQuats.get(this.hips!), this.group, 0.06, -0.24 + fl2 * 0.09, weightShift * 0.045);
      applyBoneBodyEuler(this.spine, this.restLocalQuats.get(this.spine!), this.group, 0.04 + breathe * 0.65, 0.09 + fl * 0.04, -weightShift * 0.03);
      applyBoneBodyEuler(this.spine1, this.restLocalQuats.get(this.spine1!), this.group, 0.045 + breath2 * 0.028, 0.12 + fl * 0.06, -weightShift * 0.02);
      applyBoneBodyEuler(this.spine2, this.restLocalQuats.get(this.spine2!), this.group, 0.02 + breathe * 1.15, 0.16 + fl * 0.10, 0);
      applyBoneBodyEuler(this.neck, this.restLocalQuats.get(this.neck!), this.group, -0.025, -0.07 - fl * 0.03, 0);
      applyBoneBodyEuler(this.head, this.restLocalQuats.get(this.head!), this.group, -0.03 + breathe * 0.7, -0.11 + Math.sin(time * 1.25) * 0.07, -weightShift * 0.025);

      // Clavicle lift & protraction matching Vaapad blade guard & ribcage breathing
      applyBoneBodyEuler(this.shoulderR, this.restLocalQuats.get(this.shoulderR!), this.group, 0, 0.14 + flourish * 0.06, -0.10 - breathPhase * 0.035);
      applyBoneBodyEuler(this.shoulderL, this.restLocalQuats.get(this.shoulderL!), this.group, 0, -0.12, 0.08 + breathPhase * 0.035);

      // Athletic Vaapad Form VII wide duelist stance with subtle knee flexion & weight transfer
      aimBoneBodyDir(this.upLegL, this.legL, this.group, _vFrom.set(0.18 + weightShift * 0.03, -0.90, 0.36), 1);
      aimBoneBodyDir(this.legL, this.footL, this.group, _vFrom.set(0.12, -0.97, -0.16), 1);
      aimBoneBodyDir(this.upLegR, this.legR, this.group, _vFrom.set(-0.22 + weightShift * 0.03, -0.89, -0.37), 1);
      aimBoneBodyDir(this.legR, this.footR, this.group, _vFrom.set(-0.14, -0.96, -0.20), 1);

      // Ground boots cleanly flat onto the showcase pedestal
      if (this.footL) {
        _qTarget.copy(_qBody).multiply(this.footLRestBodyQuat);
        setBoneWorldQuat(this.footL, _qTarget);
      }
      if (this.footR) {
        _qTarget.copy(_qBody).multiply(this.footRRestBodyQuat);
        setBoneWorldQuat(this.footR, _qTarget);
      }

      // Vaapad blade-flourish & wrist poise (handles single-arm missing right forearm cleanly too)
      if (this.missingRightArm && !this.prostheticDroidArm) {
        aimBoneBodyDir(this.armL, this.foreArmL, this.group, _vFrom.set(0.24 - fig8X * 0.5, -0.40 + fl * 0.14, 0.87), 1);
        aimBoneBodyDir(this.foreArmL, this.handL, this.group, _vFrom.set(-0.24 - fig8X, 0.24 + fig8Y + fl * 0.14, 0.91), 1);
        applyBoneBodyEuler(this.handL, this.restLocalQuats.get(this.handL!), this.group, fl * 0.16, -fl2 * 0.18, fig8X * 0.8);
        aimBoneBodyDir(this.armR, this.foreArmR, this.group, _vFrom.set(-0.28, -0.86, -0.14), 1);
      } else {
        aimBoneBodyDir(this.armR, this.foreArmR, this.group, _vFrom.set(-0.24 + fig8X * 0.45, -0.40 + fl * 0.15, 0.87), 1);
        aimBoneBodyDir(this.foreArmR, this.handR, this.group, _vFrom.set(0.26 + fig8X, 0.24 + fig8Y + fl * 0.16, 0.91), 1);
        applyBoneBodyEuler(this.handR, this.restLocalQuats.get(this.handR!), this.group, fl * 0.18, fl2 * 0.20, -fig8X * 0.9);
        aimBoneBodyDir(this.armL, this.foreArmL, this.group, _vFrom.set(0.32, -0.44 - fl * 0.08, 0.82), 1);
        aimBoneBodyDir(this.foreArmL, this.handL, this.group, _vFrom.set(-0.18, 0.22 + fl2 * 0.09, 0.95), 1);
        applyBoneBodyEuler(this.handL, this.restLocalQuats.get(this.handL!), this.group, -0.10 + fl2 * 0.08, 0, 0);
      }
    } else {
      // Serene Jedi Council Master standing idle with natural weight shift, ribcage breathing & calm gaze scan
      if (this.hips) {
        this.hips.position.x = this.hipsRestLocalPos.x + (weightShift * 0.018) / this.hipsParentWorldScale;
        this.hips.position.y = this.hipsRestLocalPos.y + (breathPhase * 0.007 - Math.abs(weightShift) * 0.006) / this.hipsParentWorldScale;
      }
      applyBoneBodyEuler(this.hips, this.restLocalQuats.get(this.hips!), this.group, 0.01, sway * 0.55, weightShift * 0.032);
      applyBoneBodyEuler(this.spine, this.restLocalQuats.get(this.spine!), this.group, breathe * 0.6, -sway * 0.15, -weightShift * 0.018);
      applyBoneBodyEuler(this.spine1, this.restLocalQuats.get(this.spine1!), this.group, breath2 * 0.022, -sway * 0.28, -weightShift * 0.014);
      applyBoneBodyEuler(this.spine2, this.restLocalQuats.get(this.spine2!), this.group, breathe * 1.15, -sway * 0.25, 0);
      applyBoneBodyEuler(this.neck, this.restLocalQuats.get(this.neck!), this.group, Math.sin(time * 1.3) * 0.015, Math.sin(time * 0.72) * 0.055, 0);
      applyBoneBodyEuler(this.head, this.restLocalQuats.get(this.head!), this.group, Math.sin(time * 1.3) * 0.028, Math.sin(time * 0.72) * 0.13, -weightShift * 0.02);

      // Subtle breathing clavicle rise
      applyBoneBodyEuler(this.shoulderL, this.restLocalQuats.get(this.shoulderL!), this.group, 0, 0, breathPhase * 0.032);
      applyBoneBodyEuler(this.shoulderR, this.restLocalQuats.get(this.shoulderR!), this.group, 0, 0, -breathPhase * 0.032);

      aimBoneBodyDir(this.upLegL, this.legL, this.group, _vFrom.set(0.08 + weightShift * 0.015, -0.985, 0.07), 1);
      aimBoneBodyDir(this.legL, this.footL, this.group, _vFrom.set(0.04, -0.992, -0.07), 1);
      aimBoneBodyDir(this.upLegR, this.legR, this.group, _vFrom.set(-0.08 + weightShift * 0.015, -0.985, -0.05), 1);
      aimBoneBodyDir(this.legR, this.footR, this.group, _vFrom.set(-0.04, -0.992, -0.07), 1);

      if (this.footL) {
        _qTarget.copy(_qBody).multiply(this.footLRestBodyQuat);
        setBoneWorldQuat(this.footL, _qTarget);
      }
      if (this.footR) {
        _qTarget.copy(_qBody).multiply(this.footRRestBodyQuat);
        setBoneWorldQuat(this.footR, _qTarget);
      }

      // Relaxed poised Jedi hands at sides / hip saber ready with gentle breath micro-motion
      aimBoneBodyDir(this.armR, this.foreArmR, this.group, _vFrom.set(-0.18, -0.91 + breathe * 0.4, 0.34), 1);
      aimBoneBodyDir(this.foreArmR, this.handR, this.group, _vFrom.set(0.08, -0.56 + breathe * 1.1, 0.81), 1);
      aimBoneBodyDir(this.armL, this.foreArmL, this.group, _vFrom.set(0.22, -0.94 + breathe * 0.4, 0.22), 1);
      aimBoneBodyDir(this.foreArmL, this.handL, this.group, _vFrom.set(-0.04, -0.80 + breathe * 0.8, 0.56), 1);
    }

    if (this.prostheticDroidArm && this.foreArmR && this.droidForeArmProxy) {
      this.droidForeArmProxy.position.copy(this.foreArmR.position);
      this.droidForeArmProxy.quaternion.copy(this.foreArmR.quaternion);
    }
    this.applyArmVisualState();
    this.group.updateMatrixWorld(true);
    if (this.samuraiJediOutfit && this.clothSim) {
      this.clothSim.update(this.group, this.hips, this.spine2, this.upLegL, this.legL, this.footL, this.upLegR, this.legR, this.footR);
    }
  }
}
