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

export interface MaceFootGroundInfo {
  leftNormal: THREE.Vector3;
  rightNormal: THREE.Vector3;
  leftGroundH: number;
  rightGroundH: number;
  worldUp: THREE.Vector3;
  grounded: boolean;
}

interface MaceBodyEnvelope {
  neckCenterX: number;
  neckCenterZ: number;
  maxNeckR: number;
  maxChestFrontZ: number;
  minChestBackZ: number;
  maxChestHalfX: number;
  minShoulderBackZ: number;
  maxWaistFrontZ: number;
  minWaistBackZ: number;
  maxWaistHalfX: number;
  maxForearmR: number;
  maxShinR: number;
  maxShinFrontZ: number;
  footSoleOffset: number;
  toeSoleOffset: number;
}

interface ClothConstraint {
  a: number;
  b: number;
  rest: number;
  stiff: number;
}

interface ClothBodyColliders {
  rootGroup: THREE.Group;
  hips: THREE.Bone | null;
  spine2: THREE.Bone | null;
  armL: THREE.Bone | null;
  foreArmL: THREE.Bone | null;
  handL: THREE.Bone | null;
  armR: THREE.Bone | null;
  foreArmR: THREE.Bone | null;
  handR: THREE.Bone | null;
  upLegL: THREE.Bone | null;
  legL: THREE.Bone | null;
  footL: THREE.Bone | null;
  upLegR: THREE.Bone | null;
  legR: THREE.Bone | null;
  footR: THREE.Bone | null;
  skipRightForearm: boolean;
}

/**
 * Lightweight Real-Time World-Space Verlet Cloth Simulation (flowing Samurai-Jedi back cloak
 * + 4 split thigh kama skirt panels) with full-body skeleton capsule push-out collisions,
 * body-space back-plane & outward kama guards, and ground-floor hem clamp.
 */
class MaceClothSim {
  readonly mesh: THREE.Mesh;
  private readonly geo: THREE.BufferGeometry;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly cur: Float32Array;
  private readonly prev: Float32Array;
  private readonly count: number;
  private readonly pinnedAnchor: (THREE.Object3D | null)[];
  private readonly vertPatchKind: Uint8Array; // 0 = cloak, 1 = FL, 2 = FR, 3 = BL, 4 = BR
  private readonly kamaOutX: Float32Array;
  private readonly kamaOutZ: Float32Array;
  private readonly kamaRowFrac: Float32Array;
  private readonly constraints: ClothConstraint[] = [];
  private readonly iterations: number;
  private readonly cloakBackGuardZ: number;
  private readonly waistCenterZ: number;
  private readonly waistHalfX: number;
  private readonly waistHalfZ: number;
  private initialized = false;
  private lastClock = 0;
  private prevDt = 1 / 60;

  // Scratch vectors & matrices (zero per-frame heap allocations)
  private readonly vP = new THREE.Vector3();
  private readonly vDown = new THREE.Vector3();
  private readonly vA = new THREE.Vector3();
  private readonly vB = new THREE.Vector3();
  private readonly vC = new THREE.Vector3();
  private readonly vFwd = new THREE.Vector3();
  private readonly vQ = new THREE.Vector3();
  private readonly invGrp = new THREE.Matrix4();

  // Pre-allocated flat capsule & sphere collision storage (zero per-frame allocations)
  private readonly capData = new Float32Array(12 * 7);
  private capCount = 0;
  private readonly sphData = new Float32Array(6 * 4);
  private sphCount = 0;

  constructor(
    cloakCols: number,
    cloakRows: number,
    cloakAnchors: THREE.Object3D[],
    cloakDropLen: number,
    kamaPanels: { cols: number; rows: number; anchors: THREE.Object3D[]; dropLen: number; radialOut: THREE.Vector3[]; kind: number }[],
    mat: THREE.Material,
    isMobile: boolean,
    env: MaceBodyEnvelope,
  ) {
    this.iterations = isMobile ? 2 : 3;
    this.cloakBackGuardZ = env.minChestBackZ - 0.025;
    this.waistCenterZ = (env.maxWaistFrontZ + env.minWaistBackZ) * 0.5;
    this.waistHalfX = env.maxWaistHalfX;
    this.waistHalfZ = (env.maxWaistFrontZ - env.minWaistBackZ) * 0.5;

    let totalVerts = cloakCols * cloakRows;
    for (const kp of kamaPanels) totalVerts += kp.cols * kp.rows;
    this.count = totalVerts;
    this.cur = new Float32Array(totalVerts * 3);
    this.prev = new Float32Array(totalVerts * 3);
    this.pinnedAnchor = new Array<THREE.Object3D | null>(totalVerts).fill(null);
    this.vertPatchKind = new Uint8Array(totalVerts);
    this.kamaOutX = new Float32Array(totalVerts);
    this.kamaOutZ = new Float32Array(totalVerts);
    this.kamaRowFrac = new Float32Array(totalVerts);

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
      patchKind: number,
    ) => {
      const restRow = dropLen / Math.max(1, rows - 1);
      for (let r = 0; r < rows; r++) {
        const vFrac = r / Math.max(1, rows - 1);
        for (let c = 0; c < cols; c++) {
          const idx = vOff + r * cols + c;
          const anc = anchors[c];
          if (r === 0) this.pinnedAnchor[idx] = anc;
          this.vertPatchKind[idx] = patchKind;
          this.kamaRowFrac[idx] = vFrac;
          uvBuf[idx * 2] = (c / Math.max(1, cols - 1)) * uSpan;
          uvBuf[idx * 2 + 1] = 1 - vFrac;

          const out = outDirs ? outDirs[c] : null;
          if (out) {
            this.kamaOutX[idx] = out.x;
            this.kamaOutZ[idx] = out.z;
          }
          // Rest-space initial positions strictly outside body surface
          posBuf[idx * 3] = anc.position.x + (out ? out.x * vFrac * 0.11 : 0);
          posBuf[idx * 3 + 1] = Math.max(0.05, anc.position.y - vFrac * dropLen);
          posBuf[idx * 3 + 2] = anc.position.z + (out ? out.z * vFrac * 0.11 : -vFrac * 0.18);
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
            addConstraint(i0, i0 + cols * 2, restRow * 2, 0.34);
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

    buildPatch(cloakCols, cloakRows, cloakAnchors, cloakDropLen, null, 1.0, 0);
    for (const kp of kamaPanels) {
      buildPatch(kp.cols, kp.rows, kp.anchors, kp.dropLen, kp.radialOut, 0.6, kp.kind);
    }

    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(posBuf, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uvBuf, 2));
    this.geo.setIndex(indices);
    this.geo.computeVertexNormals();
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.0, 0), 2.8);

    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.name = 'MaceRoninVerletCloth';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = !isMobile;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
  }

  private pushCap(ax: number, ay: number, az: number, bx: number, by: number, bz: number, rad: number): void {
    const o = this.capCount * 7;
    if (o + 7 > this.capData.length) return;
    this.capData[o] = ax;
    this.capData[o + 1] = ay;
    this.capData[o + 2] = az;
    this.capData[o + 3] = bx;
    this.capData[o + 4] = by;
    this.capData[o + 5] = bz;
    this.capData[o + 6] = rad;
    this.capCount++;
  }

  private pushSph(cx: number, cy: number, cz: number, rad: number): void {
    const o = this.sphCount * 4;
    if (o + 4 > this.sphData.length) return;
    this.sphData[o] = cx;
    this.sphData[o + 1] = cy;
    this.sphData[o + 2] = cz;
    this.sphData[o + 3] = rad;
    this.sphCount++;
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

  private pushOutSphere(idx: number, cx: number, cy: number, cz: number, rad: number): void {
    const o = idx * 3;
    const dx = this.cur[o] - cx;
    const dy = this.cur[o + 1] - cy;
    const dz = this.cur[o + 2] - cz;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < rad * rad && dSq > 1e-10) {
      const d = Math.sqrt(dSq);
      const s = rad / d;
      this.cur[o] = cx + dx * s;
      this.cur[o + 1] = cy + dy * s;
      this.cur[o + 2] = cz + dz * s;
    }
  }

  private enforceAllCollisions(rootMatrixWorld: THREE.Matrix4): void {
    const cData = this.capData;
    const sData = this.sphData;
    const nCaps = this.capCount;
    const nSphs = this.sphCount;
    const wCenZ = this.waistCenterZ;
    const minKamaBaseR = Math.max(this.waistHalfX, this.waistHalfZ) + 0.015;
    const cloakGuardZ = this.cloakBackGuardZ;

    for (let i = 0; i < this.count; i++) {
      if (this.pinnedAnchor[i]) continue;
      const o = i * 3;
      const preX = this.cur[o];
      const preY = this.cur[o + 1];
      const preZ = this.cur[o + 2];

      // 1. World-space skeleton spheres (pelvis/hip cluster + knees/greaves) & capsules (torso, shoulders, arms, forearms, thighs, shins)
      for (let si = 0; si < nSphs; si++) {
        const so = si * 4;
        this.pushOutSphere(i, sData[so], sData[so + 1], sData[so + 2], sData[so + 3]);
      }
      for (let ci = 0; ci < nCaps; ci++) {
        const co = ci * 7;
        this.pushOutCapsule(i, cData[co], cData[co + 1], cData[co + 2], cData[co + 3], cData[co + 4], cData[co + 5], cData[co + 6]);
      }

      // 2. Body-space guards: cloak back-plane, outward radial kama quadrant, and ground-floor hem clamp (y >= 0.04)
      this.vQ.set(this.cur[o], this.cur[o + 1], this.cur[o + 2]).applyMatrix4(this.invGrp);
      let clamped = false;
      const kind = this.vertPatchKind[i];

      if (kind === 0) {
        // Cloak back-plane guard: non-pinned cloak vertices stay strictly behind torso/hips so whirlwind spins never flip cloak through chest!
        if (this.vQ.y > 0.28 && this.vQ.y < 1.66 && this.vQ.z > cloakGuardZ) {
          this.vQ.z = cloakGuardZ;
          clamped = true;
        }
      } else {
        // Outward radial kama guard: keep each kama panel strictly outside its outward hip/thigh quadrant & never inverted between legs!
        const ox = this.kamaOutX[i];
        const oz = this.kamaOutZ[i];
        const relZ = this.vQ.z - wCenZ;
        const proj = this.vQ.x * ox + relZ * oz;
        const minOutR = minKamaBaseR * (1 - this.kamaRowFrac[i] * 0.16);
        if (proj < minOutR) {
          const push = minOutR - proj;
          this.vQ.x += ox * push;
          this.vQ.z += oz * push;
          clamped = true;
        }
        // Prevent left/right kama panels from crossing midline between thighs
        const isLeft = kind === 1 || kind === 3;
        if (isLeft && this.vQ.x < 0.035) {
          this.vQ.x = 0.035;
          clamped = true;
        } else if (!isLeft && this.vQ.x > -0.035) {
          this.vQ.x = -0.035;
          clamped = true;
        }
      }

      // Ground-floor hem clamp in character local ground space
      if (this.vQ.y < 0.04) {
        this.vQ.y = 0.04;
        clamped = true;
      }

      if (clamped) {
        this.vQ.applyMatrix4(rootMatrixWorld);
        this.cur[o] = this.vQ.x;
        this.cur[o + 1] = this.vQ.y;
        this.cur[o + 2] = this.vQ.z;
      }

      // Pull `prev` along collision push-out vector so normal constraint resolves never inject artificial bounce-buzz velocity
      const dxC = this.cur[o] - preX;
      const dyC = this.cur[o + 1] - preY;
      const dzC = this.cur[o + 2] - preZ;
      if (dxC * dxC + dyC * dyC + dzC * dzC > 1e-10) {
        this.prev[o] += dxC * 0.85;
        this.prev[o + 1] += dyC * 0.85;
        this.prev[o + 2] += dzC * 0.85;
      }
    }
  }

  update(col: ClothBodyColliders, simDt?: number): void {
    if (!this.mesh.visible) return;
    if (simDt !== undefined && simDt <= 0.0001) return;
    const rootGroup = col.rootGroup;
    rootGroup.updateMatrixWorld(true);
    const now = typeof performance !== 'undefined' ? performance.now() * 0.001 : 0;
    const dt =
      simDt !== undefined
        ? Math.max(0.002, Math.min(0.036, simDt))
        : this.lastClock > 0
          ? Math.max(0.004, Math.min(0.036, now - this.lastClock))
          : 1 / 60;
    this.lastClock = now;

    rootGroup.getWorldQuaternion(_qTarget);
    // Local radial down direction (-Y in Mace's body space handles both flat ground & spherical Tython!)
    this.vDown.set(0, -1, 0).applyQuaternion(_qTarget).normalize();
    this.vFwd.set(0, 0, 1).applyQuaternion(_qTarget).normalize();
    this.invGrp.copy(rootGroup.matrixWorld).invert();

    // Build full-body world-space collision spheres & capsules (zero heap allocations)
    this.capCount = 0;
    this.sphCount = 0;

    if (col.hips) {
      col.hips.getWorldPosition(this.vA);
      // Pelvis/hip cluster (center shifted slightly toward torso belly + L/R hip spheres, r = 0.235)
      this.pushSph(
        this.vA.x + this.vFwd.x * (this.waistCenterZ * 0.45),
        this.vA.y + this.vFwd.y * (this.waistCenterZ * 0.45),
        this.vA.z + this.vFwd.z * (this.waistCenterZ * 0.45),
        0.235,
      );
      if (col.upLegL) {
        col.upLegL.getWorldPosition(this.vB);
        this.vC.lerpVectors(this.vA, this.vB, 0.55);
        this.pushSph(this.vC.x, this.vC.y, this.vC.z, 0.22);
      }
      if (col.upLegR) {
        col.upLegR.getWorldPosition(this.vB);
        this.vC.lerpVectors(this.vA, this.vB, 0.55);
        this.pushSph(this.vC.x, this.vC.y, this.vC.z, 0.22);
      }
      if (col.spine2) {
        col.spine2.getWorldPosition(this.vB);
        const fwdOff = this.waistCenterZ * 0.4;
        this.pushCap(
          this.vA.x + this.vFwd.x * fwdOff,
          this.vA.y + this.vFwd.y * fwdOff,
          this.vA.z + this.vFwd.z * fwdOff,
          this.vB.x + this.vFwd.x * fwdOff,
          this.vB.y + this.vFwd.y * fwdOff,
          this.vB.z + this.vFwd.z * fwdOff,
          0.245,
        );
      }
    }
    // Shoulder bar (armL -> armR, r = 0.165)
    if (col.armL && col.armR) {
      col.armL.getWorldPosition(this.vA);
      col.armR.getWorldPosition(this.vB);
      this.pushCap(this.vA.x, this.vA.y, this.vA.z, this.vB.x, this.vB.y, this.vB.z, 0.165);
    }
    // Left & Right Upper Arms (r = 0.125) & Forearms (r = 0.105)
    if (col.armL && col.foreArmL) {
      col.armL.getWorldPosition(this.vA);
      col.foreArmL.getWorldPosition(this.vB);
      this.pushCap(this.vA.x, this.vA.y, this.vA.z, this.vB.x, this.vB.y, this.vB.z, 0.125);
    }
    if (col.foreArmL && col.handL) {
      col.foreArmL.getWorldPosition(this.vA);
      col.handL.getWorldPosition(this.vB);
      this.pushCap(this.vA.x, this.vA.y, this.vA.z, this.vB.x, this.vB.y, this.vB.z, 0.105);
    }
    if (col.armR && col.foreArmR) {
      col.armR.getWorldPosition(this.vA);
      col.foreArmR.getWorldPosition(this.vB);
      this.pushCap(this.vA.x, this.vA.y, this.vA.z, this.vB.x, this.vB.y, this.vB.z, 0.125);
    }
    if (!col.skipRightForearm && col.foreArmR && col.handR) {
      col.foreArmR.getWorldPosition(this.vA);
      col.handR.getWorldPosition(this.vB);
      this.pushCap(this.vA.x, this.vA.y, this.vA.z, this.vB.x, this.vB.y, this.vB.z, 0.105);
    }
    // Generous Thighs (r = 0.175), Knees/Greaves spheres (r = 0.150), Shins (r = 0.145)
    if (col.upLegL && col.legL) {
      col.upLegL.getWorldPosition(this.vA);
      col.legL.getWorldPosition(this.vB);
      this.pushCap(this.vA.x, this.vA.y, this.vA.z, this.vB.x, this.vB.y, this.vB.z, 0.175);
      this.pushSph(this.vB.x, this.vB.y, this.vB.z, 0.150);
    }
    if (col.upLegR && col.legR) {
      col.upLegR.getWorldPosition(this.vA);
      col.legR.getWorldPosition(this.vB);
      this.pushCap(this.vA.x, this.vA.y, this.vA.z, this.vB.x, this.vB.y, this.vB.z, 0.175);
      this.pushSph(this.vB.x, this.vB.y, this.vB.z, 0.150);
    }
    if (col.legL && col.footL) {
      col.legL.getWorldPosition(this.vA);
      col.footL.getWorldPosition(this.vB);
      this.pushCap(this.vA.x, this.vA.y, this.vA.z, this.vB.x, this.vB.y, this.vB.z, 0.145);
    }
    if (col.legR && col.footR) {
      col.legR.getWorldPosition(this.vA);
      col.footR.getWorldPosition(this.vB);
      this.pushCap(this.vA.x, this.vA.y, this.vA.z, this.vB.x, this.vB.y, this.vB.z, 0.145);
    }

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
      this.enforceAllCollisions(rootGroup.matrixWorld);
      for (let i = 0; i < this.count; i++) {
        const o = i * 3;
        this.prev[o] = this.cur[o];
        this.prev[o + 1] = this.cur[o + 1];
        this.prev[o + 2] = this.cur[o + 2];
        this.vQ.set(this.cur[o], this.cur[o + 1], this.cur[o + 2]).applyMatrix4(this.invGrp);
        arr[o] = this.vQ.x;
        arr[o + 1] = this.vQ.y;
        arr[o + 2] = this.vQ.z;
      }
      this.posAttr.needsUpdate = true;
      this.geo.computeVertexNormals();
      return;
    }

    // Back-trail bias slightly behind Mace's spine so the cloak flows cleanly off his back instead of hugging forward
    const backDir = this.vA.copy(this.vFwd).negate();
    const windX = backDir.x * 1.65 + Math.sin(now * 2.3) * 0.45;
    const windY = backDir.y * 1.65 + Math.cos(now * 1.7) * 0.18;
    const windZ = backDir.z * 1.65 + Math.cos(now * 2.1) * 0.45;
    const dtSq = dt * dt;
    const gx = this.vDown.x * 13.8 + windX;
    const gy = this.vDown.y * 13.8 + windY;
    const gz = this.vDown.z * 13.8 + windZ;
    const damp = 0.89;
    const velScale = damp * Math.max(0.55, Math.min(1.45, dt / Math.max(0.004, this.prevDt)));
    this.prevDt = dt;
    const maxStep = 0.11;
    const maxStepSq = maxStep * maxStep;

    // 1. Time-corrected Verlet step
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
        let vx = (cx - this.prev[o]) * velScale;
        let vy = (cy - this.prev[o + 1]) * velScale;
        let vz = (cz - this.prev[o + 2]) * velScale;
        const vSq = vx * vx + vy * vy + vz * vz;
        if (vSq > maxStepSq) {
          const s = maxStep / Math.sqrt(vSq);
          vx *= s;
          vy *= s;
          vz *= s;
        }
        this.prev[o] = cx;
        this.prev[o + 1] = cy;
        this.prev[o + 2] = cz;
        this.cur[o] = cx + vx + gx * dtSq;
        this.cur[o + 1] = cy + vy + gy * dtSq;
        this.cur[o + 2] = cz + vz + gz * dtSq;
      }
    }

    // 2. Constraint relaxation + interleaved body capsule/plane/floor push-out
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
      this.enforceAllCollisions(rootGroup.matrixWorld);
    }

    // FINAL collision push-out pass AFTER final constraint iteration so body collision ALWAYS wins!
    this.enforceAllCollisions(rootGroup.matrixWorld);

    // 3. Write simulated positions into rootGroup local space & recompute normals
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
const _qSlope = new THREE.Quaternion();
const _vNormClamped = new THREE.Vector3();
const _vSoleCheck = new THREE.Vector3();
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

/** Smooth height-based ankle roll blending with slope-normal alignment & natural heel-strike / toe-off stride pitch. */
function blendFootAnkle(
  foot: THREE.Bone | null,
  restBodyQuat: THREE.Quaternion,
  footLocal: THREE.Vector3,
  bodyQuat: THREE.Quaternion,
  groundNormal?: THREE.Vector3,
  worldUp?: THREE.Vector3,
): void {
  if (!foot || !foot.parent) return;
  const air = smoothstep(0.08, 0.34, footLocal.y);
  const groundW = 1 - air;
  if (groundW <= 0.001) return;

  const z = footLocal.z;
  const heelStrike = z > 0.04 ? -clamp((z - 0.04) * 0.52, 0, 0.20) * (1 - smoothstep(0.05, 0.26, footLocal.y) * 0.35) : 0;
  const toeOff = z < -0.04 ? clamp((-z - 0.04) * 0.78, 0, 0.34) * clamp(footLocal.y / 0.22, 0.22, 1.0) : 0;
  // Damp stride pitch when planted firmly on a slope so boots sit flush on stairs/ramps
  const stridePitch = (heelStrike + toeOff) * groundW * (0.35 + 0.65 * smoothstep(0.02, 0.14, footLocal.y));

  foot.getWorldQuaternion(_qCurFoot);
  _eul.set(stridePitch, 0, 0, 'YXZ');
  _qRot.setFromEuler(_eul);
  _qFlatFoot.copy(bodyQuat).multiply(_qRot).multiply(restBodyQuat);

  if (groundNormal && worldUp && groundNormal.lengthSq() > 0.25 && worldUp.lengthSq() > 0.25) {
    const dot = clamp(groundNormal.dot(worldUp), -1, 1);
    if (dot > 0.45 && dot < 0.9999) {
      // Clamp extreme vertical cliff normals to max ~38 deg boot pitch
      const minDot = 0.78;
      if (dot < minDot) {
        _vNormClamped.copy(worldUp).lerp(groundNormal, (1 - minDot) / Math.max(0.01, 1 - dot)).normalize();
      } else {
        _vNormClamped.copy(groundNormal).normalize();
      }
      _qSlope.setFromUnitVectors(worldUp, _vNormClamped);
      _qFlatFoot.premultiply(_qSlope);
    }
  }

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
  private toeL: THREE.Bone | null = null;

  private upLegR: THREE.Bone | null = null;
  private legR: THREE.Bone | null = null;
  private footR: THREE.Bone | null = null;
  private toeR: THREE.Bone | null = null;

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
  private env: MaceBodyEnvelope = {
    neckCenterX: 0,
    neckCenterZ: 0.015,
    maxNeckR: 0.125,
    maxChestFrontZ: 0.215,
    minChestBackZ: -0.135,
    maxChestHalfX: 0.22,
    minShoulderBackZ: -0.13,
    maxWaistFrontZ: 0.22,
    minWaistBackZ: -0.11,
    maxWaistHalfX: 0.21,
    maxForearmR: 0.095,
    maxShinR: 0.095,
    maxShinFrontZ: 0.085,
    footSoleOffset: 0.116,
    toeSoleOffset: 0.016,
  };
  private clothColliders: ClothBodyColliders;

  private missingRightArm = false;
  private prostheticDroidArm = false;
  private samuraiJediOutfit = false;
  private smoothAntiSinkLift = 0;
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
    this.toeL = byBase.get('LeftToeBase') ?? null;

    this.upLegR = byBase.get('RightUpLeg') ?? null;
    this.legR = byBase.get('RightLeg') ?? null;
    this.footR = byBase.get('RightFoot') ?? null;
    this.toeR = byBase.get('RightToeBase') ?? null;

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

    this.clothColliders = {
      rootGroup: this.group,
      hips: this.hips,
      spine2: this.spine2,
      armL: this.armL,
      foreArmL: this.foreArmL,
      handL: this.handL,
      armR: this.armR,
      foreArmR: this.foreArmR,
      handR: this.handR,
      upLegL: this.upLegL,
      legL: this.legL,
      footL: this.footL,
      upLegR: this.upLegR,
      legR: this.legR,
      footR: this.footR,
      skipRightForearm: false,
    };

    // Scan exact rest-pose SkinnedMesh vertex envelope ONCE (zero runtime cost per frame)
    this.env = this.measureRestEnvelope();

    this.buildRightStumpWrap();
    this.buildProstheticDroidArm();
    this.buildCloneArmorKitbash();
  }

  /** Measure exact outer radii & Z-bounds of Mace Windu's GLB rest-pose skinned geometry ONCE at load. */
  private measureRestEnvelope(): MaceBodyEnvelope {
    this.group.updateMatrixWorld(true);
    const neckP = new THREE.Vector3(0, 1.56, 0.015);
    if (this.neck) this.neck.getWorldPosition(neckP);
    const faLP = new THREE.Vector3();
    const haLP = new THREE.Vector3();
    const hasForeL = !!(this.foreArmL && this.handL);
    if (hasForeL) {
      this.foreArmL!.getWorldPosition(faLP);
      this.handL!.getWorldPosition(haLP);
    }
    const legLP = new THREE.Vector3();
    const footLP = new THREE.Vector3();
    const hasShinL = !!(this.legL && this.footL);
    if (hasShinL) {
      this.legL!.getWorldPosition(legLP);
      this.footL!.getWorldPosition(footLP);
    }
    const legRP = new THREE.Vector3();
    const footRP = new THREE.Vector3();
    const hasShinR = !!(this.legR && this.footR);
    if (hasShinR) {
      this.legR!.getWorldPosition(legRP);
      this.footR!.getWorldPosition(footRP);
    }
    const toeLP = new THREE.Vector3();
    const hasToeL = !!this.toeL;
    if (hasToeL) this.toeL!.getWorldPosition(toeLP);

    const faDir = haLP.clone().sub(faLP);
    const faLenSq = Math.max(1e-6, faDir.lengthSq());
    const shLDir = footLP.clone().sub(legLP);
    const shLLenSq = Math.max(1e-6, shLDir.lengthSq());
    const shRDir = footRP.clone().sub(legRP);
    const shRLenSq = Math.max(1e-6, shRDir.lengthSq());

    let maxNeckR = 0;
    let maxChestFrontZ = -Infinity;
    let minChestBackZ = Infinity;
    let maxChestHalfX = 0;
    let minShoulderBackZ = Infinity;
    let maxWaistFrontZ = -Infinity;
    let minWaistBackZ = Infinity;
    let maxWaistHalfX = 0;
    let maxForearmR = 0;
    let maxShinR = 0;
    let maxShinFrontZ = 0;
    let minSoleY = Infinity;

    const v = new THREE.Vector3();
    const proj = new THREE.Vector3();
    const diff = new THREE.Vector3();

    this.model.traverse((obj) => {
      const sm = obj as THREE.SkinnedMesh;
      if (!sm.isSkinnedMesh || !sm.geometry) return;
      const posAttr = sm.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (!posAttr || posAttr.count === 0) return;
      const skinIdxAttr = sm.geometry.getAttribute('skinIndex') as THREE.BufferAttribute | undefined;
      const skinWAttr = sm.geometry.getAttribute('skinWeight') as THREE.BufferAttribute | undefined;
      const bones = sm.skeleton?.bones ?? [];
      const foreLIdx = this.foreArmL ? bones.indexOf(this.foreArmL) : -1;
      const legLIdx = this.legL ? bones.indexOf(this.legL) : -1;
      const legRIdx = this.legR ? bones.indexOf(this.legR) : -1;

      for (let i = 0; i < posAttr.count; i++) {
        v.fromBufferAttribute(posAttr, i);
        sm.applyBoneTransform(i, v);
        v.applyMatrix4(sm.matrixWorld);

        if (v.y < minSoleY) minSoleY = v.y;

        let domBone = -1;
        if (skinIdxAttr && skinWAttr) {
          let bestW = -1;
          for (let k = 0; k < 4; k++) {
            const w = skinWAttr.getComponent(i, k);
            if (w > bestW) {
              bestW = w;
              domBone = skinIdxAttr.getComponent(i, k);
            }
          }
        }

        const ax = Math.abs(v.x);
        // Neck cylinder envelope around neck joint
        if (v.y >= 1.50 && v.y <= 1.60 && ax < 0.14) {
          const r = Math.hypot(v.x - neckP.x, v.z - neckP.z);
          if (r > maxNeckR) maxNeckR = r;
        }
        // Chest & torso envelope (exclude outstretched arms beyond |x| > 0.235)
        if (v.y >= 1.18 && v.y <= 1.48 && ax <= 0.235) {
          if (v.z > maxChestFrontZ) maxChestFrontZ = v.z;
          if (v.z < minChestBackZ) minChestBackZ = v.z;
          if (ax > maxChestHalfX) maxChestHalfX = ax;
        }
        // Upper shoulder / back cloak pin line
        if (v.y >= 1.40 && v.y <= 1.56 && ax <= 0.24) {
          if (v.z < minShoulderBackZ) minShoulderBackZ = v.z;
        }
        // Waist / Obi sash envelope
        if (v.y >= 0.96 && v.y <= 1.16 && ax <= 0.24) {
          if (v.z > maxWaistFrontZ) maxWaistFrontZ = v.z;
          if (v.z < minWaistBackZ) minWaistBackZ = v.z;
          if (ax > maxWaistHalfX) maxWaistHalfX = ax;
        }
        // Left forearm outer/front/back envelope (excludes loose inner-drape robe cuff on -X side)
        if (hasForeL && (domBone === foreLIdx || foreLIdx < 0)) {
          diff.subVectors(v, faLP);
          const t = diff.dot(faDir) / faLenSq;
          if (t >= 0.18 && t <= 0.90) {
            proj.copy(faLP).addScaledVector(faDir, t);
            const dx = v.x - proj.x;
            const dz = v.z - proj.z;
            if (dx >= -0.02) {
              const r = Math.hypot(dx, dz);
              if (r < 0.15 && r > maxForearmR) maxForearmR = r;
            }
          }
        }
        // Left & Right shin / boot envelope
        if (hasShinL && (domBone === legLIdx || (legLIdx < 0 && v.x > 0 && v.y > footLP.y && v.y < legLP.y))) {
          diff.subVectors(v, legLP);
          const t = diff.dot(shLDir) / shLLenSq;
          if (t >= 0.08 && t <= 0.88) {
            proj.copy(legLP).addScaledVector(shLDir, t);
            const r = v.distanceTo(proj);
            const fz = v.z - proj.z;
            if (r < 0.15 && r > maxShinR) maxShinR = r;
            if (fz < 0.15 && fz > maxShinFrontZ) maxShinFrontZ = fz;
          }
        }
        if (hasShinR && (domBone === legRIdx || (legRIdx < 0 && v.x < 0 && v.y > footRP.y && v.y < legRP.y))) {
          diff.subVectors(v, legRP);
          const t = diff.dot(shRDir) / shRLenSq;
          if (t >= 0.08 && t <= 0.88) {
            proj.copy(legRP).addScaledVector(shRDir, t);
            const r = v.distanceTo(proj);
            const fz = v.z - proj.z;
            if (r < 0.15 && r > maxShinR) maxShinR = r;
            if (fz < 0.15 && fz > maxShinFrontZ) maxShinFrontZ = fz;
          }
        }
      }
    });

    const soleBase = Number.isFinite(minSoleY) ? minSoleY : 0;
    const rawFootSole = hasShinL ? footLP.y - soleBase : 0.116;
    const rawToeSole = hasToeL ? toeLP.y - soleBase : 0.016;

    return {
      neckCenterX: clamp(neckP.x, -0.04, 0.04),
      neckCenterZ: clamp(neckP.z, -0.04, 0.05),
      maxNeckR: clamp(maxNeckR > 0.04 ? maxNeckR : 0.125, 0.08, 0.155),
      maxChestFrontZ: clamp(Number.isFinite(maxChestFrontZ) ? maxChestFrontZ : 0.215, 0.12, 0.26),
      minChestBackZ: clamp(Number.isFinite(minChestBackZ) ? minChestBackZ : -0.135, -0.22, -0.09),
      maxChestHalfX: clamp(maxChestHalfX > 0.10 ? maxChestHalfX : 0.22, 0.16, 0.25),
      minShoulderBackZ: clamp(Number.isFinite(minShoulderBackZ) ? minShoulderBackZ : -0.13, -0.22, -0.09),
      maxWaistFrontZ: clamp(Number.isFinite(maxWaistFrontZ) ? maxWaistFrontZ : 0.22, 0.12, 0.26),
      minWaistBackZ: clamp(Number.isFinite(minWaistBackZ) ? minWaistBackZ : -0.11, -0.20, -0.08),
      maxWaistHalfX: clamp(maxWaistHalfX > 0.10 ? maxWaistHalfX : 0.21, 0.16, 0.25),
      maxForearmR: clamp(maxForearmR > 0.04 ? maxForearmR : 0.098, 0.055, 0.125),
      maxShinR: clamp(maxShinR > 0.04 ? maxShinR : 0.095, 0.065, 0.125),
      maxShinFrontZ: clamp(maxShinFrontZ > 0.04 ? maxShinFrontZ : 0.085, 0.06, 0.12),
      footSoleOffset: clamp(rawFootSole, 0.045, 0.125),
      toeSoleOffset: clamp(rawToeSole, 0.014, 0.032),
    };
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

  /** Build Clone Wars General white-and-gold armor kitbash plates (pauldrons, left vambrace, open-back shin greaves). */
  private buildCloneArmorKitbash(): void {
    const plastoidWhite = new THREE.MeshStandardMaterial({
      color: 0xe6eaf0,
      roughness: 0.34,
      metalness: 0.22,
      side: THREE.DoubleSide,
    });
    const weatheredWhite = new THREE.MeshStandardMaterial({
      color: 0xc8ccd2,
      roughness: 0.48,
      metalness: 0.26,
      side: THREE.DoubleSide,
    });
    const goldTrim = new THREE.MeshStandardMaterial({
      color: 0xd4a43e,
      roughness: 0.28,
      metalness: 0.78,
      side: THREE.DoubleSide,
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

    // Helper: attach an armor group aligned cleanly to (limbAxis = +Y, bodyRefForward = +Z) in bone's rest frame (zero bone twist!)
    const addAlignedLimbAttachment = (
      bone: THREE.Bone,
      childBone: THREE.Bone,
      refBodyFwd: THREE.Vector3,
      child: THREE.Object3D,
    ): number => {
      this.group.updateMatrixWorld(true);
      const p0 = new THREE.Vector3();
      const p1 = new THREE.Vector3();
      bone.getWorldPosition(p0);
      childBone.getWorldPosition(p1);
      const len = Math.max(0.22, p0.distanceTo(p1));

      const yAxis = p1.clone().sub(p0).normalize();
      const zAxis = refBodyFwd.clone().addScaledVector(yAxis, -refBodyFwd.dot(yAxis));
      if (zAxis.lengthSq() < 1e-6) zAxis.set(0, 0, 1);
      else zAxis.normalize();
      const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();
      zAxis.crossVectors(xAxis, yAxis).normalize();

      const basisWorld = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
      const targetWorldQ = new THREE.Quaternion().setFromRotationMatrix(basisWorld);
      const boneWorldQ = new THREE.Quaternion();
      bone.getWorldQuaternion(boneWorldQ);

      const ws = new THREE.Vector3(1, 1, 1);
      bone.getWorldScale(ws);
      const inv = 1 / Math.max(1e-4, Math.abs(ws.y));

      const wrap = new THREE.Group();
      wrap.position.set(0, 0, 0);
      wrap.quaternion.copy(boneWorldQ).invert().multiply(targetWorldQ);
      wrap.scale.setScalar(inv);
      wrap.add(child);
      wrap.visible = false;
      bone.add(wrap);
      this.cloneArmorParts.push(wrap);
      return len;
    };

    // 1. Left & Right Clone Shoulder Pauldrons (positioned cleanly outside deltoid/robe shoulders)
    for (const side of ['L', 'R'] as const) {
      const bone = side === 'L' ? this.armL : this.armR;
      if (!bone) continue;
      const pauldron = new THREE.Group();
      const shell = new THREE.Mesh(
        new THREE.SphereGeometry(0.118, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
        side === 'L' ? plastoidWhite : weatheredWhite,
      );
      shell.scale.set(1.22, 0.82, 1.10);
      shell.position.set(side === 'L' ? 0.018 : -0.018, 0.022, 0);
      const rim = new THREE.Mesh(
        new THREE.TorusGeometry(0.116, 0.011, 6, 18).rotateX(Math.PI * 0.5),
        goldTrim,
      );
      rim.position.set(side === 'L' ? 0.018 : -0.018, 0.002, 0);
      pauldron.add(shell, rim);
      pauldron.rotation.z = side === 'L' ? 0.34 : -0.34;
      addBoneAttachment(bone, pauldron, new THREE.Vector3(0, 0, 0));
    }

    // 2. Left Clone Forearm Vambrace / Gauntlet sized strictly outside measured maxForearmR + 0.014
    if (this.foreArmL && this.handL) {
      const vambrace = new THREE.Group();
      const len = addAlignedLimbAttachment(this.foreArmL, this.handL, new THREE.Vector3(1, 0, 0), vambrace);
      const rVam = this.env.maxForearmR + 0.014;
      // Open-inner sculpted outer/dorsal forearm vambrace plate (zero inner Jedi sleeve Z-fighting!)
      const cuff = new THREE.Mesh(
        new THREE.CylinderGeometry(rVam * 0.90, rVam * 1.02, len * 0.64, 16, 1, true, -Math.PI * 0.56, Math.PI * 1.12),
        plastoidWhite,
      );
      cuff.position.y = len * 0.54;
      const comm = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.068, 0.022), darkStrap);
      comm.position.set(0, len * 0.56, rVam + 0.008);
      const stripe = new THREE.Mesh(
        new THREE.CylinderGeometry(rVam * 0.93 + 0.003, rVam * 0.95 + 0.003, 0.022, 16, 1, true, -Math.PI * 0.54, Math.PI * 1.08),
        goldTrim,
      );
      stripe.position.y = len * 0.78;
      const vamStrap = new THREE.Mesh(
        new THREE.TorusGeometry(rVam * 0.98 + 0.003, 0.006, 6, 16, Math.PI * 1.16).rotateX(Math.PI * 0.5),
        darkStrap,
      );
      vamStrap.rotation.y = -Math.PI * 0.58 + Math.PI * 0.5;
      vamStrap.position.y = len * 0.34;
      vambrace.add(cuff, comm, stripe, vamStrap);
    }

    // 3. Left & Right Sculpted Outer Front/Side Plastoid Shin Armor Plates + Forward-Offset Knee Cops
    const rShin = this.env.maxShinR + 0.015;
    const kneeFrontZ = Math.max(rShin, this.env.maxShinFrontZ) + 0.022;
    for (const [legBone, footBone] of [
      [this.legL, this.footL],
      [this.legR, this.footR],
    ] as const) {
      if (!legBone || !footBone) continue;
      const greave = new THREE.Group();
      const len = addAlignedLimbAttachment(legBone, footBone, new THREE.Vector3(0, 0, 1), greave);
      // Open-back sculpted front/side shin armor plate (+Z front wrap, open behind calf -> zero boot Z-fighting!)
      const shinPlate = new THREE.Mesh(
        new THREE.CylinderGeometry(rShin * 0.88, rShin * 1.02, len * 0.68, 16, 1, true, -Math.PI * 0.60, Math.PI * 1.20),
        plastoidWhite,
      );
      shinPlate.position.y = len * 0.50;
      const shinRidge = new THREE.Mesh(new THREE.BoxGeometry(0.024, len * 0.60, 0.014), plastoidWhite);
      shinRidge.position.set(0, len * 0.50, rShin * 0.98 + 0.004);
      const shinGold = new THREE.Mesh(new THREE.BoxGeometry(0.014, len * 0.44, 0.008), goldTrim);
      shinGold.position.set(0, len * 0.52, rShin * 0.98 + 0.011);

      // Forward-offset sculpted knee cop strictly clear of Mace's knee/trouser mesh
      const kneeCop = new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.084, 0.026), plastoidWhite);
      kneeCop.position.set(0, len * 0.07, kneeFrontZ);
      const kneeTrim = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.018, 0.012), goldTrim);
      kneeTrim.position.set(0, len * 0.07, kneeFrontZ + 0.015);

      // Clean outer leather buckle straps wrapping strictly outside rShin
      const strapTop = new THREE.Mesh(
        new THREE.TorusGeometry(rShin * 1.01 + 0.004, 0.007, 6, 18).rotateX(Math.PI * 0.5),
        darkStrap,
      );
      strapTop.position.y = len * 0.24;
      const strapBot = new THREE.Mesh(
        new THREE.TorusGeometry(rShin * 0.93 + 0.004, 0.0065, 6, 18).rotateX(Math.PI * 0.5),
        darkStrap,
      );
      strapBot.position.y = len * 0.68;

      greave.add(shinPlate, shinRidge, shinGold, kneeCop, kneeTrim, strapTop, strapBot);
    }
  }

  /**
   * Build Mace Windu's anatomically fitted sleeveless Ronin chest surcoat & stand collar (spine2),
   * wrapped Obi waist sash & electrum clasp (hips), and world-space Verlet cloth cloak + 4 thigh kama panels.
   * Every panel is sized strictly outside `this.env` measured from the real GLB rest-pose vertices.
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

    const zChestFront = this.env.maxChestFrontZ + 0.015;
    const zChestBack = this.env.minChestBackZ - 0.015;
    const chestHalfX = this.env.maxChestHalfX + 0.015;
    const chestCenterZ = (zChestFront + zChestBack) * 0.5;
    const chestHalfZ = (zChestFront - zChestBack) * 0.5;
    const rCollar = this.env.maxNeckR + 0.016;

    // 1. Slim sculpted outer-surface Ronin V-overlap front lapels + dorsal mantle + curved outer shoulder yoke
    for (const side of [-1, 1]) {
      const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.33, 0.016), cloth);
      lapel.position.set(side * 0.088, 1.32, zChestFront + 0.008);
      lapel.rotation.z = side * 0.22;
      lapel.rotation.y = side * 0.16;
      const trimBand = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.335, 0.018), trim);
      trimBand.position.set(side * 0.032, 1.32, zChestFront + 0.014);
      trimBand.rotation.z = side * 0.22;
      trimBand.rotation.y = side * 0.12;
      torsoMount.add(lapel, trimBand);
    }
    // Slim dorsal vest strictly behind measured back surface (zero torso interior intersection!)
    const dorsalVest = new THREE.Mesh(new THREE.BoxGeometry(chestHalfX * 1.48, 0.34, 0.018), cloth);
    dorsalVest.position.set(0, 1.33, zChestBack - 0.009);
    // Curved outer shoulder yoke shell wrapping outside measured chest/shoulder contour
    const shoulderYoke = new THREE.Mesh(
      new THREE.CylinderGeometry(1.0, 1.04, 0.085, 20, 1, true, Math.PI * 0.14, Math.PI * 1.72),
      cloth,
    );
    shoulderYoke.scale.set(chestHalfX + 0.006, 1, chestHalfZ + 0.006);
    shoulderYoke.position.set(0, 1.475, chestCenterZ);
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(rCollar, rCollar + 0.014, 0.072, 16, 1, true, -Math.PI * 0.62, Math.PI * 1.24),
      cloth,
    );
    collar.position.set(this.env.neckCenterX, 1.525, this.env.neckCenterZ);
    collar.rotation.y = Math.PI;
    const collarRim = new THREE.Mesh(
      new THREE.TorusGeometry(rCollar + 0.003, 0.008, 6, 16, Math.PI * 1.22),
      trim,
    );
    collarRim.position.set(this.env.neckCenterX, 1.56, this.env.neckCenterZ);
    collarRim.rotation.set(Math.PI * 0.5, 0, Math.PI - (Math.PI * 1.22) * 0.5);
    torsoMount.add(dorsalVest, shoulderYoke, collar, collarRim);

    // 2. Wrapped Obi waist sash + belt ellipse strictly outside measured waist bounds (+0.016m)
    const wFront = this.env.maxWaistFrontZ + 0.016;
    const wBack = this.env.minWaistBackZ - 0.016;
    const wCenterZ = (wFront + wBack) * 0.5;
    const wHalfZ = (wFront - wBack) * 0.5;
    const wHalfX = this.env.maxWaistHalfX + 0.016;

    const obiWrap = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.04, 0.128, 20, 1, true), sash);
    obiWrap.scale.set(wHalfX, 1, wHalfZ);
    obiWrap.position.set(0, 1.065, wCenterZ);
    const obiBelt = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.02, 0.04, 20, 1, true), cloth);
    obiBelt.scale.set(wHalfX + 0.008, 1, wHalfZ + 0.008);
    obiBelt.position.set(0, 1.065, wCenterZ);
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.052, 0.024), trim);
    buckle.position.set(0, 1.065, wCenterZ + wHalfZ + 0.014);
    const obiKnot = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.068, 0.044), sash);
    obiKnot.position.set(0, 1.075, wCenterZ - wHalfZ - 0.022);
    hipsMount.add(obiWrap, obiBelt, buckle, obiKnot);

    // 3. Real-Time Verlet Cloth Cloak (9x10) pinned strictly behind measured upper-back/shoulder surface (z <= minShoulderBackZ - 0.022)
    const cloakCols = 9;
    const cloakRows = 10;
    const cloakPinBackZ = Math.min(this.env.minShoulderBackZ, this.env.minChestBackZ) - 0.022;
    const cloakAnchors: THREE.Object3D[] = [];
    for (let c = 0; c < cloakCols; c++) {
      const u = (c / (cloakCols - 1)) * 2 - 1; // -1 right shoulder .. +1 left shoulder
      const anc = new THREE.Object3D();
      anc.position.set(
        u * (chestHalfX + 0.010),
        1.505 - Math.abs(u) * 0.032,
        cloakPinBackZ - (1 - Math.abs(u)) * 0.028,
      );
      torsoMount.add(anc);
      cloakAnchors.push(anc);
    }

    // 4. Four Split Samurai-Jedi Thigh Kama Panels (3x6 each) pinned strictly outside Obi waist sash (+0.020m clearance)
    const panelSpecs: { startDeg: number; endDeg: number; kind: number }[] = [
      { startDeg: 28, endDeg: 82, kind: 1 },    // Front-Left
      { startDeg: -82, endDeg: -28, kind: 2 },  // Front-Right
      { startDeg: 98, endDeg: 166, kind: 3 },   // Back-Left
      { startDeg: -166, endDeg: -98, kind: 4 }, // Back-Right
    ];
    const kamaRadX = wHalfX + 0.020;
    const kamaRadZ = wHalfZ + 0.020;
    const kamaPanels: { cols: number; rows: number; anchors: THREE.Object3D[]; dropLen: number; radialOut: THREE.Vector3[]; kind: number }[] = [];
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
        anc.position.set(nx * kamaRadX, 1.025, wCenterZ + nz * kamaRadZ);
        hipsMount.add(anc);
        anchors.push(anc);
        radialOut.push(new THREE.Vector3(nx, 0, nz).normalize());
      }
      kamaPanels.push({ cols, rows, anchors, dropLen: 0.48, radialOut, kind: ps.kind });
    }

    this.clothSim = new MaceClothSim(cloakCols, cloakRows, cloakAnchors, 1.08, kamaPanels, cloth, this.isMobile, this.env);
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

  getHandGripWorldPose(useLeftHand: boolean, outPos: THREE.Vector3, outDir: THREE.Vector3): void {
    if (useLeftHand) {
      this.getLeftHandWorldPosition(outPos);
    } else {
      this.getRightHandWorldPosition(outPos);
    }
    const elbowObj = useLeftHand
      ? this.foreArmL
      : (this.prostheticDroidArm && this.droidForeArmProxy ? this.droidForeArmProxy : this.foreArmR);
    if (elbowObj) elbowObj.getWorldPosition(_vA);
    else this.group.getWorldPosition(_vA);
    const hipsObj = this.hips ?? this.group;
    const chestObj = this.spine2 ?? this.spine ?? this.group;
    hipsObj.getWorldPosition(_vB);
    chestObj.getWorldPosition(_vFrom);

    _vTo.subVectors(outPos, _vA);
    if (_vTo.lengthSq() > 1e-6) _vTo.normalize();
    else _vTo.set(0, 1, 0);

    _vUp.subVectors(_vFrom, _vB);
    if (_vUp.lengthSq() > 1e-6) _vUp.normalize();
    else _vUp.set(0, 1, 0);

    _vB.subVectors(outPos, _vFrom);
    if (_vB.lengthSq() > 1e-6) _vB.normalize();
    else _vB.copy(_vTo);

    outDir
      .set(0, 0, 0)
      .addScaledVector(_vTo, 0.68)
      .addScaledVector(_vUp, 0.42)
      .addScaledVector(_vB, 0.34);
    if (outDir.lengthSq() > 1e-6) outDir.normalize();
    else outDir.set(0, 1, 0);
  }

  /** Align Mace Windu's Mixamo skeleton in real time to `av`'s locomotion, Force-cast, and combat IK pose. */
  syncFromAvatar(av: Avatar, footGround?: MaceFootGroundInfo, dt = 1 / 60): void {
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

    // 6. Legs + slope-aligned ankle roll & stride heel-strike / toe-off pitch
    rotateBoneWorldDir(this.upLegL, this.legL, av.leg.L[0], av.leg.L[1]);
    rotateBoneWorldDir(this.legL, this.footL, av.leg.L[1], av.leg.L[2]);
    rotateBoneWorldDir(this.upLegR, this.legR, av.leg.R[0], av.leg.R[1]);
    rotateBoneWorldDir(this.legR, this.footR, av.leg.R[1], av.leg.R[2]);

    const useGround = !!(footGround && footGround.grounded);
    av.leg.L[2].getWorldPosition(_vA);
    av.root.worldToLocal(_vA);
    blendFootAnkle(
      this.footL,
      this.footLRestBodyQuat,
      _vA,
      _qBody,
      useGround ? footGround!.leftNormal : undefined,
      useGround ? footGround!.worldUp : undefined,
    );

    av.leg.R[2].getWorldPosition(_vB);
    av.root.worldToLocal(_vB);
    blendFootAnkle(
      this.footR,
      this.footRRestBodyQuat,
      _vB,
      _qBody,
      useGround ? footGround!.rightNormal : undefined,
      useGround ? footGround!.worldUp : undefined,
    );

    // 7. FINAL mathematical anti-sink sole clamp: guarantee neither boot heel nor toe ever penetrates below flat ground, slopes, or stairs!
    if (useGround && this.hips) {
      this.group.updateMatrixWorld(true);
      const up = footGround!.worldUp;
      const footOff = this.env.footSoleOffset;
      const toeOff = this.env.toeSoleOffset;
      let worstClr = 0;

      if (this.footL) {
        this.footL.getWorldPosition(_vSoleCheck);
        const heelL = _vSoleCheck.dot(up) - footOff - footGround!.leftGroundH;
        if (heelL < worstClr) worstClr = heelL;
      }
      if (this.toeL) {
        this.toeL.getWorldPosition(_vSoleCheck);
        const toeClrL = _vSoleCheck.dot(up) - toeOff - footGround!.leftGroundH;
        if (toeClrL < worstClr) worstClr = toeClrL;
      }
      if (this.footR) {
        this.footR.getWorldPosition(_vSoleCheck);
        const heelR = _vSoleCheck.dot(up) - footOff - footGround!.rightGroundH;
        if (heelR < worstClr) worstClr = heelR;
      }
      if (this.toeR) {
        this.toeR.getWorldPosition(_vSoleCheck);
        const toeClrR = _vSoleCheck.dot(up) - toeOff - footGround!.rightGroundH;
        if (toeClrR < worstClr) worstClr = toeClrR;
      }
      const wantLift = worstClr < -0.002 ? clamp(-worstClr, 0, 0.48) : 0;
      const liftRate = wantLift > this.smoothAntiSinkLift ? 28 : 14;
      const liftAlpha = dt > 0 ? 1 - Math.exp(-liftRate * dt) : 1;
      this.smoothAntiSinkLift += (wantLift - this.smoothAntiSinkLift) * liftAlpha;
      if (this.smoothAntiSinkLift > 0.0005) {
        this.hips.position.y += this.smoothAntiSinkLift / this.hipsParentWorldScale;
        this.group.updateMatrixWorld(true);
      }
    } else {
      this.smoothAntiSinkLift = 0;
    }

    // Sync Battle-Droid prosthetic forearm proxy to live retargeted foreArmR before collapsing organic skin
    if (this.prostheticDroidArm && this.foreArmR && this.droidForeArmProxy) {
      this.droidForeArmProxy.position.copy(this.foreArmR.position);
      this.droidForeArmProxy.quaternion.copy(this.foreArmR.quaternion);
    }

    // Re-apply missing / prosthetic right forearm organic collapse cleanly after retargeting
    this.applyArmVisualState();
    if (this.samuraiJediOutfit && this.clothSim) {
      this.clothColliders.skipRightForearm = this.missingRightArm && !this.prostheticDroidArm;
      this.clothSim.update(this.clothColliders, dt);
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

    // Anti-sink sole clamp against showcase pedestal plane (local Y = 0)
    if (this.hips) {
      this.group.updateMatrixWorld(true);
      _vUp.set(0, 1, 0).applyQuaternion(_qBody);
      const baseH = this.group.getWorldPosition(_vA).dot(_vUp);
      let worstClr = 0;
      if (this.footL) {
        this.footL.getWorldPosition(_vSoleCheck);
        worstClr = Math.min(worstClr, _vSoleCheck.dot(_vUp) - this.env.footSoleOffset - baseH);
      }
      if (this.toeL) {
        this.toeL.getWorldPosition(_vSoleCheck);
        worstClr = Math.min(worstClr, _vSoleCheck.dot(_vUp) - this.env.toeSoleOffset - baseH);
      }
      if (this.footR) {
        this.footR.getWorldPosition(_vSoleCheck);
        worstClr = Math.min(worstClr, _vSoleCheck.dot(_vUp) - this.env.footSoleOffset - baseH);
      }
      if (this.toeR) {
        this.toeR.getWorldPosition(_vSoleCheck);
        worstClr = Math.min(worstClr, _vSoleCheck.dot(_vUp) - this.env.toeSoleOffset - baseH);
      }
      if (worstClr < -0.002) {
        this.hips.position.y += clamp(-worstClr, 0, 0.35) / this.hipsParentWorldScale;
      }
    }

    if (this.prostheticDroidArm && this.foreArmR && this.droidForeArmProxy) {
      this.droidForeArmProxy.position.copy(this.foreArmR.position);
      this.droidForeArmProxy.quaternion.copy(this.foreArmR.quaternion);
    }
    this.applyArmVisualState();
    this.group.updateMatrixWorld(true);
    if (this.samuraiJediOutfit && this.clothSim) {
      this.clothColliders.skipRightForearm = this.missingRightArm && !this.prostheticDroidArm;
      this.clothSim.update(this.clothColliders);
    }
  }
}
