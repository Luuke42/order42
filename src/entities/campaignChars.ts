import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { assetUrl } from '../core/assetUrl';
import { clamp, lerp } from '../core/math';
import {
  offsetDirOnSphere,
  quatFromUpForward,
  surfaceBasis,
  type SphericalBody,
} from '../missions/tythonSphere';
import {
  isFotgUltraLowMode,
  protectCustomShaderObject,
  runSerializedMobile,
  stripSecondaryPbrMapsOnMobile,
} from './fotgModels';
import { buildBlasterRifle } from './characterGear';
import { applyPbrSurface } from '../world/pbrMaterials';
import {
  AutoRigController,
  type AutoRigState,
  B1DroidRigController,
  type B1PoseState,
  aimBoneBodyDir,
  applyBoneBodyEuler,
  buildAutoRiggedTemplate,
} from './autoRig';

export type CharPoseState =
  | 'idle'
  | 'walk'
  | 'attack_top'
  | 'attack_left'
  | 'attack_right'
  | 'parry'
  | 'shoot'
  | 'lightning'
  | 'leap'
  | 'hit'
  | 'dead';

interface NormalizedGlbSource {
  scene: THREE.Object3D;
  scale: number;
  offset: THREE.Vector3;
}

export interface DarthJarJarSource {
  scene: THREE.Object3D;
  scale: number;
  yawFix: number;
  offset: THREE.Vector3;
}

function cleanMixamoName(name: string): string {
  return name.replace(/^mixamorig[:_]?/i, '').replace(/_\d+$/, '').split('_')[0];
}

function getNormalizedAutoRigTemplate(src: NormalizedGlbSource, cacheKey: string, hasWings = false) {
  const wrap = new THREE.Group();
  const clone = src.scene.clone(true);
  clone.scale.setScalar(src.scale);
  clone.position.copy(src.offset);
  wrap.add(clone);
  wrap.updateMatrixWorld(true);
  return buildAutoRiggedTemplate(wrap, { cacheKey, hasWings });
}

function mapCharPoseToAutoRig(state: CharPoseState): AutoRigState {
  if (state === 'walk') return 'walk';
  if (state === 'shoot') return 'shoot';
  if (state === 'attack_top') return 'attack_top';
  if (state === 'attack_left') return 'attack_left';
  if (state === 'attack_right') return 'attack_right';
  if (state === 'parry') return 'parry';
  if (state === 'hit') return 'hit';
  if (state === 'dead') return 'dead';
  return 'idle';
}

function mapCharPoseToB1(state: CharPoseState): B1PoseState {
  if (state === 'walk') return 'walk';
  if (state === 'shoot') return 'shoot';
  if (state === 'hit') return 'hit';
  if (state === 'dead') return 'dead';
  return 'idle';
}

const _poseDir = new THREE.Vector3();
const _posePos = new THREE.Vector3();

function smooth01(x: number): number {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

export interface CharSyncOpts {
  attackPhase?: 'windup' | 'strike' | 'recover' | null;
  attackProgress?: number;
  moveSpeed01?: number;
}

const _charMartialRes = { sw: 0, hip: 0, chest: 0, drop: 0, lunge: 0, isAtk: false };

function charPhaseScalar(u: number, wf: number, se: number, coil: number, over: number): number {
  const p = clamp(u, 0, 1);
  if (p < wf) {
    const k = p / wf;
    return -coil * (1 - Math.pow(1 - k, 2.2));
  }
  if (p < se) {
    const k = (p - wf) / (se - wf);
    const snap = 1 - Math.pow(1 - k, 2.6);
    return -coil * (1 - snap) + (1 + over) * snap;
  }
  const k = (p - se) / Math.max(0.001, 1 - se);
  return 1 + over * (1 - smooth01(k));
}

function resolveCharMartialSwing(
  stateT: number,
  state: CharPoseState,
  opts?: CharSyncOpts,
  defaultPeriod = 1.08,
) {
  const isAtk = state === 'attack_top' || state === 'attack_left' || state === 'attack_right';
  if (!isAtk) {
    _charMartialRes.sw = 0;
    _charMartialRes.hip = 0;
    _charMartialRes.chest = 0;
    _charMartialRes.drop = 0;
    _charMartialRes.lunge = 0;
    _charMartialRes.isAtk = false;
    return _charMartialRes;
  }
  const wf = 0.34;
  const se = 0.66;
  let u = (((stateT % defaultPeriod) + defaultPeriod) % defaultPeriod) / defaultPeriod;
  if (opts?.attackPhase) {
    const ap = clamp(opts.attackProgress ?? 0, 0, 1);
    if (opts.attackPhase === 'windup') u = ap * wf;
    else if (opts.attackPhase === 'strike') u = wf + ap * (se - wf);
    else u = se + ap * (1 - se);
  }
  _charMartialRes.hip = charPhaseScalar(u, wf * 0.78, se * 0.86, 0.28, 0.04) * 2 - 1;
  _charMartialRes.chest = charPhaseScalar(u, wf * 0.92, se * 0.94, 0.30, 0.06) * 2 - 1;
  _charMartialRes.sw = charPhaseScalar(u, wf, se, 0.32, 0.08) * 2 - 1;
  if (u < wf) {
    _charMartialRes.drop = 0.45 * smooth01(u / wf);
    _charMartialRes.lunge = 0;
  } else if (u < se) {
    const k = smooth01((u - wf) / (se - wf));
    _charMartialRes.drop = 0.45 + 0.55 * k;
    _charMartialRes.lunge = k;
  } else {
    const k = (u - se) / Math.max(0.001, 1 - se);
    _charMartialRes.drop = Math.max(0, 1 - k * k);
    _charMartialRes.lunge = Math.max(0, 1 - k * 1.15);
  }
  _charMartialRes.isAtk = true;
  return _charMartialRes;
}

/**
 * Weighted saber swing curve for procedural duels:
 * coiled anticipation (-1) -> front-loaded slash (+1) -> Zanshin settle.
 */
export function swingCurve(t: number, period = 1.08, windFrac = 0.34): number {
  const u = (((t % period) + period) % period) / period;
  const wf = clamp(windFrac, 0.08, 0.66);
  const se = Math.min(0.86, wf + 0.30);
  return charPhaseScalar(u, wf, se, 0.30, 0.07) * 2 - 1;
}

/**
 * Smoothed rigid-body locomotion layer for unrigged character GLBs (troopers, droids):
 * blended walk weight (no snapping), phase-continuous stride with hip bob + roll + counter-yaw,
 * forward lean into the stride, breathing idle, shot kick and decaying hit-recoil stagger.
 */
export class RigidMotion {
  private walkW = 0;
  private phase = 0;
  private recoil = 0;
  private kick = 0;
  private hitSweepX = 0;
  private hitSweepY = 0;
  private hitSweepZ = -1;
  private hitArc = '';
  private deathDirSet = false;
  private deathSweepX = 0;
  private deathSweepY = 0;
  private deathSweepZ = -1;
  private deathArc = '';
  private lastState: CharPoseState = 'idle';
  constructor(
    private stride = 6.8,
    private bob = 0.068,
    private sway = 0.045,
    private lean = 0.065,
  ) {}

  triggerDirectionalHit(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.recoil = 1;
    this.hitSweepX = clamp(localSweepX, -1, 1);
    this.hitSweepY = clamp(localSweepY, -1, 1);
    this.hitSweepZ = clamp(localSweepZ, -1, 1);
    this.hitArc = arc;
  }

  triggerDirectionalDeath(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.deathDirSet = true;
    this.deathSweepX = clamp(localSweepX, -1, 1);
    this.deathSweepY = clamp(localSweepY, -1, 1);
    this.deathSweepZ = clamp(localSweepZ, -1, 1);
    this.deathArc = arc;
  }

  update(pivot: THREE.Object3D, time: number, state: CharPoseState, dt: number): void {
    const k = clamp(dt * 6.4, 0, 1);
    if (state === 'dead') {
      const sx = this.deathDirSet ? this.deathSweepX : 0;
      const sy = this.deathDirSet ? this.deathSweepY : 0;
      const sz = this.deathDirSet ? this.deathSweepZ : -1;
      const isOver = this.deathDirSet && (this.deathArc === 'overhead' || this.deathArc === 'dfa' || sy < -0.52);
      const isSide =
        this.deathDirSet &&
        !isOver &&
        (this.deathArc === 'lowsweep' || (Math.abs(sx) > 0.42 && Math.abs(sz) < 0.80));
      let dstRx = -Math.PI * 0.47;
      let dstRy = this.deathDirSet ? sx * 0.42 : 0;
      let dstRz = this.deathDirSet ? -sx * 0.30 : 0.12;
      if (isOver) {
        dstRx = Math.PI * 0.46;
        dstRy = sx * 0.25;
        dstRz = -sx * 0.22;
      } else if (isSide) {
        const dirSign = sx >= 0 ? 1 : -1;
        dstRx = -0.22 + sz * 0.22;
        dstRy = dirSign * 0.48;
        dstRz = -dirSign * Math.PI * 0.46;
      }
      pivot.rotation.x = lerp(pivot.rotation.x, dstRx, k);
      pivot.rotation.y = lerp(pivot.rotation.y, dstRy, k);
      pivot.rotation.z = lerp(pivot.rotation.z, dstRz, k);
      pivot.position.y = lerp(pivot.position.y, 0.14, k);
      this.lastState = state;
      return;
    }
    if (state === 'hit' && this.lastState !== 'hit') this.recoil = 1;
    if (state === 'shoot' && this.lastState !== 'shoot') this.kick = 1;
    if (state === 'shoot') this.kick = Math.max(this.kick, 0.35 + 0.35 * Math.max(0, Math.sin(time * 7.5)));
    this.lastState = state;
    this.recoil = Math.max(0, this.recoil - dt * 2.1);
    this.kick = Math.max(0, this.kick - dt * 4.8);

    this.walkW = lerp(this.walkW, state === 'walk' ? 1 : 0, clamp(dt * 5.2, 0, 1));
    this.phase += dt * this.stride * (0.30 + 0.70 * this.walkW);
    const w = this.walkW;
    const breathe = Math.sin(time * 1.35) * 0.008;
    const rc = this.recoil * this.recoil;
    const hitOver = this.hitArc === 'overhead' || this.hitArc === 'dfa' || this.hitSweepY < -0.52;
    const hitUpper = this.hitArc === 'uppercut' || this.hitSweepY > 0.52;
    const hitDrop = hitOver ? -0.16 * rc : hitUpper ? 0.05 * rc : -0.03 * rc;
    const hitPitch = hitOver ? 0.36 * rc : hitUpper ? -0.36 * rc : clamp(this.hitSweepZ * 0.30 - 0.12, -0.36, 0.26) * rc;

    pivot.position.x = this.hitSweepX * 0.07 * rc;
    pivot.position.y = (0.5 - 0.5 * Math.cos(this.phase * 2)) * this.bob * w + breathe * (1 - w) + hitDrop;
    pivot.position.z = clamp(this.hitSweepZ * 0.12 - 0.04, -0.14, 0.10) * rc;
    pivot.rotation.z = Math.sin(this.phase) * this.sway * w - this.hitSweepX * 0.24 * rc;
    pivot.rotation.y = Math.sin(this.phase) * 0.045 * w + this.hitSweepX * 0.38 * rc;
    pivot.rotation.x = this.lean * w + hitPitch - this.kick * 0.045 + Math.sin(time * 1.35 + 0.6) * 0.006;
  }
}

const _loader = new GLTFLoader();
const _sourceCache = new Map<string, NormalizedGlbSource>();
const _sourcePending = new Map<string, Promise<NormalizedGlbSource | null>>();
let _darthJarJarCache: DarthJarJarSource | null = null;
let _darthJarJarPending: Promise<DarthJarJarSource | null> | null = null;

function downscaleTexIfMobile(tex: THREE.Texture | null | undefined, maxDim: number): void {
  if (!tex || !tex.image) return;
  const img = tex.image as { width?: number; height?: number; close?: () => void };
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
    if (typeof img.close === 'function') {
      try { img.close(); } catch {}
    }
    tex.image = c;
    tex.needsUpdate = true;
  } catch {
    // Ignore non-drawable texture sources
  }
}

async function loadNormalizedGlb(
  relPath: string,
  targetHeight: number,
  isMobile = false,
  useBoneBounds = false,
): Promise<NormalizedGlbSource | null> {
  const key = `${relPath}|${targetHeight}`;
  const cached = _sourceCache.get(key);
  if (cached) return cached;

  const ultraLow = isFotgUltraLowMode();
  const lowMem = isMobile || ultraLow;
  let pending = _sourcePending.get(key);
  if (!pending) {
    pending = runSerializedMobile(lowMem, () =>
      _loader
        .loadAsync(assetUrl(relPath))
        .then((gltf) => {
          const scene = gltf.scene;
          scene.traverse((obj) => {
            const m = obj as THREE.Mesh;
            if (!m.isMesh) return;
            m.castShadow = !lowMem;
            m.receiveShadow = true;
            if ((m as THREE.SkinnedMesh).isSkinnedMesh) {
              m.frustumCulled = false;
            }
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            for (const mat of mats) {
              if (mat && (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
                const std = mat as THREE.MeshStandardMaterial;
                if (ultraLow) {
                  downscaleTexIfMobile(std.map, 256);
                  downscaleTexIfMobile(std.emissiveMap, 128);
                  stripSecondaryPbrMapsOnMobile(std, true);
                } else if (lowMem) {
                  downscaleTexIfMobile(std.map, 512);
                  downscaleTexIfMobile(std.normalMap, 256);
                  downscaleTexIfMobile(std.emissiveMap, 256);
                  stripSecondaryPbrMapsOnMobile(std, false);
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
          });

        scene.updateMatrixWorld(true);
        let rawH = 1;
        let minY = 0;
        let cx = 0;
        let cz = 0;

        if (useBoneBounds) {
          let loY = Infinity;
          let hiY = -Infinity;
          const tv = new THREE.Vector3();
          scene.traverse((o) => {
            if (!(o as THREE.Bone).isBone) return;
            o.getWorldPosition(tv);
            if (tv.y < loY) loY = tv.y;
            if (tv.y > hiY) hiY = tv.y;
          });
          if (Number.isFinite(loY) && hiY - loY > 0.1) {
            rawH = (hiY - loY) * 1.04;
            minY = loY;
          } else {
            const box = new THREE.Box3().setFromObject(scene, true);
            rawH = Math.max(0.1, box.max.y - box.min.y);
            minY = box.min.y;
            cx = (box.min.x + box.max.x) * 0.5;
            cz = (box.min.z + box.max.z) * 0.5;
          }
        } else {
          const box = new THREE.Box3().setFromObject(scene, true);
          rawH = Math.max(0.05, box.max.y - box.min.y);
          minY = box.min.y;
          cx = (box.min.x + box.max.x) * 0.5;
          cz = (box.min.z + box.max.z) * 0.5;
        }

        const scale = targetHeight > 0 ? targetHeight / rawH : 1;
        const offset = new THREE.Vector3(-cx * scale, -minY * scale, -cz * scale);
        protectCustomShaderObject(scene);
        const src: NormalizedGlbSource = { scene, scale, offset };
        _sourceCache.set(key, src);
        return src;
      })
      .catch((e) => {
        console.warn(`Campaign GLB load fallback (${relPath}):`, e);
        return null;
      }),
    );
    _sourcePending.set(key, pending);
  }
  return pending;
}

export function loadInquisitorBodySource(isMobile = false): Promise<NormalizedGlbSource | null> {
  return loadNormalizedGlb('assets/campaign/inquisitor_body.glb', 1.84, isMobile, true);
}

export function loadChissHeadSource(isMobile = false): Promise<NormalizedGlbSource | null> {
  return loadNormalizedGlb('assets/campaign/chiss_head.glb', 0.27, isMobile, false);
}

export function loadThrawnSource(isMobile = false): Promise<NormalizedGlbSource | null> {
  return loadNormalizedGlb('assets/campaign/thrawn.glb', 1.88, isMobile, false);
}

export function loadScoutTrooperSource(isMobile = false): Promise<NormalizedGlbSource | null> {
  return loadNormalizedGlb('assets/campaign/scout_trooper.glb', 1.83, isMobile, false);
}

export function loadRcDroidSource(kind: 'b1' | 'b2', isMobile = false): Promise<NormalizedGlbSource | null> {
  return loadNormalizedGlb(
    kind === 'b1' ? 'assets/rc/b1_droid.glb' : 'assets/rc/b2_droid.glb',
    kind === 'b1' ? 1.91 : 1.96,
    isMobile,
    false,
  );
}

let _b1BlasterCache: THREE.Group | null = null;
let _b1BlasterPending: Promise<THREE.Group | null> | null = null;

function loadB1BlasterSource(isMobile = false): Promise<THREE.Group | null> {
  if (_b1BlasterCache) return Promise.resolve(_b1BlasterCache);
  if (!_b1BlasterPending) {
    _b1BlasterPending = _loader
      .loadAsync(assetUrl('assets/rc/b1_blaster.glb'))
      .then((gltf) => {
        const raw = gltf.scene;
        raw.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (!m.isMesh) return;
          m.castShadow = !isMobile;
          m.receiveShadow = true;
        });
        raw.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(raw);
        const sz = box.getSize(new THREE.Vector3());
        const sc = 0.62 / Math.max(0.01, sz.x, sz.y, sz.z);
        raw.scale.multiplyScalar(sc);
        raw.rotation.y += Math.PI * 0.5;
        raw.updateMatrixWorld(true);
        const b2 = new THREE.Box3().setFromObject(raw);
        const c2 = b2.getCenter(new THREE.Vector3());
        raw.position.sub(c2);
        const wrap = new THREE.Group();
        wrap.add(raw);
        protectCustomShaderObject(wrap);
        _b1BlasterCache = wrap;
        return wrap;
      })
      .catch(() => null);
  }
  return _b1BlasterPending;
}

export function loadCloneP1AotcSource(isMobile = false): Promise<NormalizedGlbSource | null> {
  return loadNormalizedGlb('assets/campaign/clone_p1_aotc.glb', 1.83, isMobile, false);
}

/**
 * Load & bone-calibrate `assets/campaign/darth_jar_jar.glb` (Mixamo 25-joint rig).
 * Matches `loadMaceWinduSource` calibration so Jar Jar stands cleanly centered at (0,0,0) facing +Z at ~2.04m Gungan stature.
 */
export async function loadDarthJarJarSource(isMobile = false): Promise<DarthJarJarSource | null> {
  if (_darthJarJarCache) return _darthJarJarCache;
  const ultraLow = isFotgUltraLowMode();
  const lowMem = isMobile || ultraLow;
  if (!_darthJarJarPending) {
    _darthJarJarPending = runSerializedMobile(lowMem, () =>
      _loader
        .loadAsync(assetUrl('assets/campaign/darth_jar_jar.glb'))
        .then((gltf) => {
          const scene = gltf.scene;
          scene.traverse((obj) => {
            const m = obj as THREE.Mesh;
            if (!m.isMesh) return;
            m.castShadow = !lowMem;
            m.receiveShadow = true;
            if ((m as THREE.SkinnedMesh).isSkinnedMesh) {
              m.frustumCulled = false;
            }
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            for (const mat of mats) {
              if (mat && (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
                const std = mat as THREE.MeshStandardMaterial;
                if (ultraLow) {
                  downscaleTexIfMobile(std.map, 256);
                  downscaleTexIfMobile(std.emissiveMap, 128);
                  stripSecondaryPbrMapsOnMobile(std, true);
                } else if (lowMem) {
                  downscaleTexIfMobile(std.map, 512);
                  downscaleTexIfMobile(std.normalMap, 256);
                  downscaleTexIfMobile(std.emissiveMap, 256);
                  stripSecondaryPbrMapsOnMobile(std, false);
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
          const base = cleanMixamoName(o.name);
          if (base === 'Hips' && !hipsBone) hipsBone = o;
          else if (base === 'LeftFoot' && !footBone) footBone = o;
          else if (base === 'LeftToeBase' && !toeBone) toeBone = o;
        });

        // v0.22.8: darth_jar_jar.glb is pre-normalized at the asset level (nodes[3] rewritten):
        // +Y up, facing +Z, hips at X=Z=0, soles at Y=0, exact 2.04m height. Use it untouched.
        if (hipsBone) {
          (hipsBone as THREE.Object3D).getWorldPosition(tmpV);
          const toeY = toeBone ? (toeBone as THREE.Object3D).getWorldPosition(new THREE.Vector3()).y : 0.5;
          const isNormalized =
            Math.abs(tmpV.x) < 0.06 && Math.abs(tmpV.z) < 0.06 && tmpV.y > 0.9 && tmpV.y < 1.25 &&
            toeY > -0.03 && toeY < 0.12;
          if (isNormalized) {
            protectCustomShaderObject(scene);
            const srcN: DarthJarJarSource = { scene, scale: 1, yawFix: 0, offset: new THREE.Vector3() };
            _darthJarJarCache = srcN;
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
          // Account for ~3% sole below toes and ~6% eyestalk/crown height above Head joint
          groundY = minBoneY - rawH * 0.03;
          rawH = rawH * 1.09;
        }

        // Tall Gungan stature (~2.04m)
        const scale = 2.04 / rawH;

        // Self-calibrate facing (+Z) from LeftFoot -> LeftToeBase world vector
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

        protectCustomShaderObject(scene);
        const src: DarthJarJarSource = { scene, scale, yawFix, offset };
        _darthJarJarCache = src;
        return src;
      })
      .catch((e) => {
        console.warn('Darth Jar Jar GLB load fallback:', e);
        return null;
      }),
    );
  }
  return _darthJarJarPending;
}

export async function preloadAct3CharSources(isMobile = false): Promise<void> {
  const lowMem = isMobile || isFotgUltraLowMode();
  if (lowMem) {
    await loadInquisitorBodySource(true);
    await loadChissHeadSource(true);
    await loadThrawnSource(true);
    await loadScoutTrooperSource(true);
    await loadRcDroidSource('b1', true);
    await loadRcDroidSource('b2', true);
    return;
  }
  await Promise.all([
    loadInquisitorBodySource(isMobile),
    loadChissHeadSource(isMobile),
    loadThrawnSource(isMobile),
    loadScoutTrooperSource(isMobile),
    loadRcDroidSource('b1', isMobile),
    loadRcDroidSource('b2', isMobile),
  ]);
}

export async function preloadAct4CharSources(isMobile = false): Promise<void> {
  const lowMem = isMobile || isFotgUltraLowMode();
  if (lowMem) {
    await loadDarthJarJarSource(true);
    await loadCloneP1AotcSource(true);
    await loadThrawnSource(true);
    return;
  }
  await Promise.all([
    loadDarthJarJarSource(isMobile),
    loadCloneP1AotcSource(isMobile),
    loadThrawnSource(isMobile),
  ]);
}

function buildCrimsonBlade(length: number): THREE.Group {
  const g = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.018, length, 4, 8),
    new THREE.MeshBasicMaterial({ color: 0xffd8dc }),
  );
  core.position.y = length * 0.5 + 0.08;
  const glow = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.048, length + 0.04, 4, 8),
    new THREE.MeshBasicMaterial({
      color: 0xff1c24,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  glow.position.y = length * 0.5 + 0.08;
  g.add(core, glow);
  return g;
}

/**
 * Eleventh Sister (Chiss Female Inquisitor):
 * - Uses rigged `inquisitor_body.glb` (166 joints) scaled to ~1.84m
 * - Mounts `chiss_head.glb` onto head_09 / neckB_08 with glowing crimson Chiss eyes
 * - Equips spinning double-bladed red Inquisitor lightsaber ring in right hand
 */
export class InquisitorSkin {
  readonly group = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private model: THREE.Object3D | null = null;

  private hipBone: THREE.Bone | null = null;
  private spineA: THREE.Bone | null = null;
  private spineB: THREE.Bone | null = null;
  private spineC: THREE.Bone | null = null;
  private neckA: THREE.Bone | null = null;
  private neckB: THREE.Bone | null = null;
  private headBone: THREE.Bone | null = null;
  private lShoulder: THREE.Bone | null = null;
  private lElbow: THREE.Bone | null = null;
  private lWrist: THREE.Bone | null = null;
  private lWristEnd: THREE.Object3D | null = null;
  private rShoulder: THREE.Bone | null = null;
  private rElbow: THREE.Bone | null = null;
  private rWrist: THREE.Bone | null = null;
  private rWristEnd: THREE.Object3D | null = null;
  private lThigh: THREE.Bone | null = null;
  private lKnee: THREE.Bone | null = null;
  private lAnkle: THREE.Bone | null = null;
  private rThigh: THREE.Bone | null = null;
  private rKnee: THREE.Bone | null = null;
  private rAnkle: THREE.Bone | null = null;
  private controlledBones: THREE.Bone[] = [];
  private restQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private prevQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private lastOutQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private hasPoseSnap = false;
  private blendT = 0;
  private blendDur = 0.14;
  boundBoneCount = 0;

  private saberSpinner = new THREE.Group();
  private saberGroup = new THREE.Group();
  private ready = false;
  readonly readyPromise: Promise<void>;
  private fallbackMesh: THREE.Group;

  constructor(isMobile = false) {
    this.group.add(this.bodyPivot);

    // Lightweight immediate silhouette fallback while GLBs resolve
    this.fallbackMesh = new THREE.Group();
    const armor = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x1e2028, roughness: 0.42, metalness: 0.65 }), 'imperialDarkSteel');
    const chissSkin = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x2c56a8, roughness: 0.55, metalness: 0.08 }), 'jediCloth');
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.64, 0.26), armor);
    torso.position.y = 1.24;
    const legs = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.88, 0.22), armor);
    legs.position.y = 0.44;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.135, 12, 10), chissSkin);
    head.position.y = 1.72;
    this.fallbackMesh.add(torso, legs, head);
    this.bodyPivot.add(this.fallbackMesh);

    this.buildInquisitorRingSaber();
    this.saberGroup.position.set(-0.34, 1.12, 0.36);
    this.bodyPivot.add(this.saberGroup);

    this.readyPromise = this.initAsync(isMobile);
  }

  private buildInquisitorRingSaber(): void {
    const gunmetal = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x20242c, roughness: 0.32, metalness: 0.88 }), 'imperialDarkSteel');
    const trim = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x8c1e24, roughness: 0.35, metalness: 0.72 }), 'agedBronze');

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.022, 8, 24), gunmetal);
    const hiltBar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.34, 10), gunmetal);
    const guard = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.012, 6, 16, Math.PI), trim);
    this.saberSpinner.add(ring, hiltBar, guard);

    const bladeTop = buildCrimsonBlade(1.02);
    bladeTop.position.y = 0.12;
    const bladeBot = buildCrimsonBlade(1.02);
    bladeBot.rotation.z = Math.PI;
    bladeBot.position.y = -0.12;
    this.saberSpinner.add(bladeTop, bladeBot);

    this.saberGroup.add(this.saberSpinner);
  }

  private async initAsync(isMobile: boolean): Promise<void> {
    const [bodySrc, headSrc] = await Promise.all([
      loadInquisitorBodySource(isMobile),
      loadChissHeadSource(isMobile),
    ]);
    if (!bodySrc) return;

    const cloned = SkeletonUtils.clone(bodySrc.scene);
    cloned.scale.setScalar(bodySrc.scale);
    cloned.position.copy(bodySrc.offset);
    protectCustomShaderObject(cloned);
    this.model = cloned;
    this.bodyPivot.add(cloned);
    this.fallbackMesh.visible = false;

    // Locate key Frostbite joints (strictly excluding twist/inf helper bones!)
    cloned.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return;
      const b = o as THREE.Bone;
      const n = b.name.toLowerCase();
      const isHelper = n.includes('twist') || n.includes('_inf') || n.includes('cloth') || n.includes('skirt');
      if (isHelper) return;
      if ((n === 'hip_03' || n === 'hip') && !this.hipBone) this.hipBone = b;
      else if (n.startsWith('spinea') && !this.spineA) this.spineA = b;
      else if (n.startsWith('spineb') && !this.spineB) this.spineB = b;
      else if (n.startsWith('spinec') && !this.spineC) this.spineC = b;
      else if (n.startsWith('necka') && !this.neckA) this.neckA = b;
      else if (n.startsWith('neckb') && !this.neckB) this.neckB = b;
      else if ((n === 'head_09' || (n.startsWith('head_') && !n.includes('tip'))) && !this.headBone) this.headBone = b;
      else if (n.startsWith('l_shoulder') && !this.lShoulder) this.lShoulder = b;
      else if (n.startsWith('l_elbow') && !this.lElbow) this.lElbow = b;
      else if (n.startsWith('l_wristend') && !this.lWristEnd) this.lWristEnd = b;
      else if (n.startsWith('l_wrist') && !n.includes('end') && !this.lWrist) this.lWrist = b;
      else if (n.startsWith('r_shoulder') && !this.rShoulder) this.rShoulder = b;
      else if (n.startsWith('r_elbow') && !this.rElbow) this.rElbow = b;
      else if (n.startsWith('r_wristend') && !this.rWristEnd) this.rWristEnd = b;
      else if (n.startsWith('r_wrist') && !n.includes('end') && !this.rWrist) this.rWrist = b;
      else if (n.startsWith('l_thigh') && !this.lThigh) this.lThigh = b;
      else if (n.startsWith('l_knee') && !this.lKnee) this.lKnee = b;
      else if (n.startsWith('l_ankle') && !this.lAnkle) this.lAnkle = b;
      else if (n.startsWith('r_thigh') && !this.rThigh) this.rThigh = b;
      else if (n.startsWith('r_knee') && !this.rKnee) this.rKnee = b;
      else if (n.startsWith('r_ankle') && !this.rAnkle) this.rAnkle = b;
    });

    this.controlledBones = [];
    for (const b of [
      this.hipBone,
      this.spineA,
      this.spineB,
      this.spineC,
      this.neckA,
      this.neckB,
      this.headBone,
      this.lShoulder,
      this.lElbow,
      this.lWrist,
      this.rShoulder,
      this.rElbow,
      this.rWrist,
      this.lThigh,
      this.lKnee,
      this.lAnkle,
      this.rThigh,
      this.rKnee,
      this.rAnkle,
    ]) {
      if (b) {
        this.controlledBones.push(b);
        this.restQuats.set(b, b.quaternion.clone());
        this.prevQuats.set(b, b.quaternion.clone());
        this.lastOutQuats.set(b, b.quaternion.clone());
      }
    }
    this.boundBoneCount = this.controlledBones.length;

    cloned.updateMatrixWorld(true);

    // Mount Chiss cobalt-blue head + twin glowing crimson Chiss eyes cleanly onto head_09 / neckB_08
    const headAnchor = this.headBone ?? this.neckB;
    if (headAnchor && headSrc) {
      const ws = new THREE.Vector3(1, 1, 1);
      headAnchor.getWorldScale(ws);
      const invS = 1 / Math.max(1e-4, Math.abs(ws.y));

      const headHolder = new THREE.Group();
      headHolder.name = 'EleventhSisterChissHead';
      headHolder.scale.setScalar(invS);
      headHolder.position.set(0, -0.02 * invS, 0.01 * invS);

      const chissHead = headSrc.scene.clone(true);
      chissHead.scale.setScalar(headSrc.scale);
      chissHead.position.copy(headSrc.offset);
      headHolder.add(chissHead);

      // Glowing crimson Chiss eyes aligned on +Z face sockets
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff2030 });
      const eyeGeo = new THREE.SphereGeometry(0.0105, 8, 6);
      const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
      eyeL.position.set(0.032, 0.146, 0.098);
      eyeL.scale.set(1.25, 0.72, 0.65);
      const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
      eyeR.position.set(-0.032, 0.146, 0.098);
      eyeR.scale.set(1.25, 0.72, 0.65);
      headHolder.add(eyeL, eyeR);

      headAnchor.add(headHolder);
    }

    // Reparent spinning Inquisitor lightsaber to right wrist bone if present
    if (this.rWrist) {
      const ws = new THREE.Vector3(1, 1, 1);
      this.rWrist.getWorldScale(ws);
      const invS = 1 / Math.max(1e-4, Math.abs(ws.y));
      this.bodyPivot.remove(this.saberGroup);
      this.saberGroup.scale.setScalar(invS);
      this.saberGroup.position.set(0, 0.04 * invS, 0.04 * invS);
      this.saberGroup.rotation.set(Math.PI * 0.42, 0, 0);
      this.rWrist.add(this.saberGroup);
    }

    this.ready = true;
  }

  triggerDirectionalHit(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.recoil = 1;
    this.hitSweepX = clamp(localSweepX, -1, 1);
    this.hitSweepY = clamp(localSweepY, -1, 1);
    this.hitSweepZ = clamp(localSweepZ, -1, 1);
    this.hitArc = arc;
    if (this.hasPoseSnap) {
      for (let i = 0; i < this.controlledBones.length; i++) {
        const b = this.controlledBones[i];
        const dst = this.prevQuats.get(b);
        const src = this.lastOutQuats.get(b);
        if (dst && src) dst.copy(src);
      }
      this.blendDur = 0.07;
      this.blendT = 0.07;
    }
  }

  triggerDirectionalDeath(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.deathDirSet = true;
    this.deathSweepX = clamp(localSweepX, -1, 1);
    this.deathSweepY = clamp(localSweepY, -1, 1);
    this.deathSweepZ = clamp(localSweepZ, -1, 1);
    this.deathArc = arc;
  }

  syncPose(time: number, state: CharPoseState, dt = 0.016, opts?: CharSyncOpts): void {
    if (state !== this.lastState) {
      if (this.hasPoseSnap) {
        for (let i = 0; i < this.controlledBones.length; i++) {
          const b = this.controlledBones[i];
          const dst = this.prevQuats.get(b);
          const src = this.lastOutQuats.get(b);
          if (dst && src) dst.copy(src);
        }
        this.blendDur = state === 'hit' || state === 'parry' ? 0.11 : 0.18;
        this.blendT = this.blendDur;
      }
      if (state === 'hit') this.recoil = 1;
      if (state !== 'dead' && this.lastState === 'dead') {
        this.deathDirSet = false;
        this.deadW = 0;
      }
      this.stateT = 0;
      this.lastState = state;
    }
    this.stateT += dt;
    this.recoil = Math.max(0, this.recoil - dt * 2.1);
    this.walkW = lerp(this.walkW, state === 'walk' ? 1 : 0, clamp(dt * 5.2, 0, 1));
    this.phase += dt * 6.4 * (0.25 + 0.75 * this.walkW);

    const spinRate =
      state === 'attack_top' || state === 'attack_left' || state === 'attack_right'
        ? 11
        : state === 'parry'
          ? 7.5
          : state === 'dead'
            ? 0
            : 2.1;
    this.spinVel = lerp(this.spinVel, spinRate, clamp(dt * 5.5, 0, 1));
    this.saberSpinner.rotation.z += dt * this.spinVel;
    this.saberGroup.visible = state !== 'dead';

    if (state === 'dead') {
      const k = clamp(dt * 6.2, 0, 1);
      this.deadW = lerp(this.deadW, 1, k);
      const d = clamp(this.deadW * this.deadW * (1.85 - 0.85 * this.deadW), 0, 1);
      const sx = this.deathDirSet ? this.deathSweepX : 0;
      const sy = this.deathDirSet ? this.deathSweepY : 0;
      const sz = this.deathDirSet ? this.deathSweepZ : -1;
      const isOver = this.deathDirSet && (this.deathArc === 'overhead' || this.deathArc === 'dfa' || sy < -0.52);
      const isSide =
        this.deathDirSet &&
        !isOver &&
        (this.deathArc === 'lowsweep' || (Math.abs(sx) > 0.42 && Math.abs(sz) < 0.80));
      const isUpper = this.deathDirSet && (this.deathArc === 'uppercut' || sy > 0.52);
      const dirSign = sx >= 0 ? 1 : -1;

      let dstRx = -Math.PI * 0.47;
      let dstRy = this.deathDirSet ? sx * 0.44 : 0;
      let dstRz = this.deathDirSet ? -sx * 0.30 : 0.10;
      let dstY = 0.16;
      if (isOver) {
        dstRx = Math.PI * 0.46;
        dstRy = sx * 0.26;
        dstRz = -sx * 0.22;
        dstY = 0.14;
      } else if (isSide) {
        dstRx = -0.24 + sz * 0.22;
        dstRy = dirSign * 0.50;
        dstRz = -dirSign * Math.PI * 0.45;
        dstY = 0.15;
      }
      this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, dstRx, k);
      this.bodyPivot.rotation.y = lerp(this.bodyPivot.rotation.y, dstRy, k);
      this.bodyPivot.rotation.z = lerp(this.bodyPivot.rotation.z, dstRz, k);
      this.bodyPivot.position.y = lerp(this.bodyPivot.position.y, dstY, k);

      // Articulated limp death sprawl on Frostbite bones (no rigid plank!)
      if (this.ready && this.model) {
        for (let i = 0; i < this.controlledBones.length; i++) {
          const b = this.controlledBones[i];
          const rq = this.restQuats.get(b);
          if (rq) b.quaternion.copy(rq);
        }
        this.bodyPivot.updateMatrixWorld(true);
        applyBoneBodyEuler(this.spineA, this.restQuats.get(this.spineA!), this.bodyPivot, (isOver ? -0.14 : isUpper ? -0.18 : 0.16) * d, sx * 0.22 * d, -sx * 0.18 * d);
        applyBoneBodyEuler(this.spineB, this.restQuats.get(this.spineB!), this.bodyPivot, (isOver ? -0.14 : isUpper ? -0.16 : 0.14) * d, sx * 0.18 * d, 0);
        applyBoneBodyEuler(this.headBone, this.restQuats.get(this.headBone!), this.bodyPivot, (isOver ? -0.28 : isUpper ? -0.35 : 0.28) * d, dirSign * 0.48 * d, -dirSign * 0.24 * d);
        aimBoneBodyDir(this.lThigh, this.lKnee, this.bodyPivot, _poseDir.set(0.22 * dirSign, -0.78, 0.58), d);
        aimBoneBodyDir(this.lKnee, this.lAnkle, this.bodyPivot, _poseDir.set(0.16, -0.82, isOver ? -0.54 : -0.38), d);
        aimBoneBodyDir(this.rThigh, this.rKnee, this.bodyPivot, _poseDir.set(-0.20 * dirSign, -0.86, 0.44), d);
        aimBoneBodyDir(this.rKnee, this.rAnkle, this.bodyPivot, _poseDir.set(-0.14, -0.88, isOver ? -0.46 : -0.28), d);
        aimBoneBodyDir(this.rShoulder, this.rElbow, this.bodyPivot, _poseDir.set(-0.74, isOver ? -0.28 : -0.58, isOver ? 0.62 : 0.34), d);
        aimBoneBodyDir(this.rElbow, this.rWrist, this.bodyPivot, _poseDir.set(-0.48, -0.35, 0.80), d);
        aimBoneBodyDir(this.lShoulder, this.lElbow, this.bodyPivot, _poseDir.set(0.72, isOver ? -0.32 : -0.54, isOver ? 0.60 : 0.38), d);
        aimBoneBodyDir(this.lElbow, this.lWrist, this.bodyPivot, _poseDir.set(0.42, -0.32, 0.84), d);
      }
      return;
    }

    const w = this.walkW;
    const rc = this.recoil * this.recoil;
    const hitOver = this.hitArc === 'overhead' || this.hitArc === 'dfa' || this.hitSweepY < -0.52;
    const hitUpper = this.hitArc === 'uppercut' || this.hitSweepY > 0.52;
    const hitLow = this.hitArc === 'lowsweep';
    const hitDrop = hitOver ? -0.18 * rc : hitUpper ? 0.055 * rc : hitLow ? -0.11 * rc : -0.03 * rc;
    const hitPitch = hitOver ? 0.36 * rc : hitUpper ? -0.38 * rc : hitLow ? 0.20 * rc : clamp(this.hitSweepZ * 0.30 - 0.14, -0.34, 0.24) * rc;
    const hitYaw = this.hitSweepX * 0.54 * rc;
    const hitRoll = -this.hitSweepX * 0.26 * rc;

    const swProf = resolveCharMartialSwing(this.stateT, state, opts, 1.08);
    const sw = swProf.sw;
    const atkSign = state === 'attack_left' ? 1 : state === 'attack_right' ? -1 : 0;
    const atkDrop = swProf.isAtk ? -0.18 * swProf.drop : 0;
    const atkZ = swProf.isAtk ? 0.14 * swProf.lunge : 0;
    const stride = Math.sin(this.phase) * w;
    const cosPh = Math.cos(this.phase);
    this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, 0.05 * w + (swProf.isAtk ? 0.11 * swProf.lunge : 0) + hitPitch * 0.72, clamp(dt * 9, 0, 1));
    this.bodyPivot.rotation.y = lerp(this.bodyPivot.rotation.y, hitYaw * 0.35, clamp(dt * 9, 0, 1));
    this.bodyPivot.rotation.z = lerp(this.bodyPivot.rotation.z, stride * 0.04 + hitRoll * 0.65, clamp(dt * 9, 0, 1));
    this.bodyPivot.position.x = lerp(this.bodyPivot.position.x, cosPh * 0.028 * w + this.hitSweepX * 0.08 * rc, clamp(dt * 10, 0, 1));
    this.bodyPivot.position.y = lerp(
      this.bodyPivot.position.y,
      (0.5 - 0.5 * Math.cos(this.phase * 2)) * 0.058 * w + Math.sin(time * 1.35) * 0.010 * (1 - w) + atkDrop + hitDrop,
      clamp(dt * 10, 0, 1),
    );
    this.bodyPivot.position.z = lerp(this.bodyPivot.position.z, atkZ + clamp(this.hitSweepZ * 0.12 - 0.05, -0.16, 0.10) * rc, clamp(dt * 10, 0, 1));

    if (!this.ready || !this.model) {
      this.saberGroup.rotation.x = state.startsWith('attack') ? 0.35 + sw * 1.1 : 0.35;
      return;
    }

    // Reset all Frostbite bones to rest before applying clean world/body-space aiming (zero axis twist!)
    for (let i = 0; i < this.controlledBones.length; i++) {
      const b = this.controlledBones[i];
      const rq = this.restQuats.get(b);
      if (rq) b.quaternion.copy(rq);
    }
    this.bodyPivot.updateMatrixWorld(true);

    const breathe = Math.sin(time * 1.35) * 0.022;
    const counter = cosPh * w;
    const liftL = Math.pow(Math.max(0, -cosPh), 0.85) * w;
    const liftR = Math.pow(Math.max(0, cosPh), 0.85) * w;

    // Segmented hip -> spine -> target-locked head in body space (+X left, +Y up, +Z forward)
    let hipYaw = stride * 0.14;
    let hipRoll = -counter * 0.04;
    let spinePitch = breathe + 0.05 * w;
    let spineYaw = -stride * 0.10;
    let spineRoll = 0;
    if (state === 'attack_top') {
      hipYaw = 0.22 * swProf.hip;
      spinePitch = 0.14 + swProf.chest * 0.24;
      spineYaw = 0.18 * swProf.chest;
    } else if (state === 'attack_left' || state === 'attack_right') {
      hipYaw = atkSign * 0.48 * swProf.hip;
      hipRoll = atkSign * 0.10 * swProf.drop;
      spinePitch = 0.14 * swProf.drop;
      spineYaw = atkSign * 0.60 * swProf.chest;
      spineRoll = atkSign * 0.14 * swProf.drop;
    } else if (state === 'parry') {
      const snap = smooth01(this.stateT / 0.14);
      hipYaw = 0.16 * snap;
      spinePitch = -0.06 * snap;
      spineYaw = 0.22 * snap;
    } else if (state === 'hit') {
      const hScale = 0.35 + 0.65 * rc;
      spinePitch = hitOver ? 0.42 * hScale : hitUpper ? -0.44 * hScale : hitLow ? 0.26 * hScale : clamp(this.hitSweepZ * 0.36 - 0.16, -0.42, 0.32) * hScale;
      spineYaw = this.hitSweepX * 0.64 * hScale;
      spineRoll = -this.hitSweepX * 0.30 * hScale;
    }
    if (state !== 'hit' && rc > 0.01) {
      spinePitch += hitPitch * 0.85;
      spineYaw += hitYaw * 0.78;
      spineRoll += hitRoll * 0.75;
    }
    const headLockYaw = -(hipYaw + spineYaw) * 0.72;

    applyBoneBodyEuler(this.hipBone, this.restQuats.get(this.hipBone!), this.bodyPivot, hitLow ? 0.18 * rc : 0, hipYaw + hitYaw * 0.25, hipRoll + hitRoll * 0.35);
    applyBoneBodyEuler(this.spineA, this.restQuats.get(this.spineA!), this.bodyPivot, spinePitch * 0.35, spineYaw * 0.35, spineRoll * 0.35);
    applyBoneBodyEuler(this.spineB, this.restQuats.get(this.spineB!), this.bodyPivot, spinePitch * 0.45, spineYaw * 0.45, spineRoll * 0.45);
    applyBoneBodyEuler(this.spineC, this.restQuats.get(this.spineC!), this.bodyPivot, spinePitch * 0.2, spineYaw * 0.2, 0);
    applyBoneBodyEuler(this.neckB, this.restQuats.get(this.neckB!), this.bodyPivot, (hitOver ? 0.18 : hitUpper ? -0.22 : 0) * rc, stride * 0.04 + headLockYaw * 0.35 + hitYaw * 0.35, hitRoll * 0.25);
    applyBoneBodyEuler(
      this.headBone,
      this.restQuats.get(this.headBone!),
      this.bodyPivot,
      (state === 'hit' || rc > 0.01) ? (hitOver ? 0.34 : hitUpper ? -0.42 : -hitPitch * 0.4) * rc : Math.sin(time * 1.15) * 0.024,
      (state === 'hit' || rc > 0.01) ? hitYaw * 0.85 : stride * 0.06 + headLockYaw * 0.65 + Math.sin(time * 0.58) * 0.07,
      (state === 'hit' || rc > 0.01) ? hitRoll * 0.45 : 0,
    );

    // Wide planted samurai lunge stance during strikes + natural ankle heel-strike roll during walk
    const lungeW = swProf.drop;
    const leadSign = state === 'attack_right' ? -1 : 1;
    const lThighZ = stride * 0.44 + 0.06 + leadSign * 0.48 * lungeW;
    const lShinZ = lThighZ - (liftL * 0.68 + 0.08 + lungeW * 0.54);
    aimBoneBodyDir(this.lThigh, this.lKnee, this.bodyPivot, _poseDir.set(0.08 + lungeW * 0.20, -Math.sqrt(Math.max(0.22, 1 - lThighZ * lThighZ)), lThighZ), 1);
    aimBoneBodyDir(this.lKnee, this.lAnkle, this.bodyPivot, _poseDir.set(0.06 + lungeW * 0.10, -0.90, clamp(lShinZ, -0.82, 0.34)), 1);

    const rThighZ = -stride * 0.44 + 0.06 - leadSign * 0.48 * lungeW;
    const rShinZ = rThighZ - (liftR * 0.68 + 0.08 + lungeW * 0.54);
    aimBoneBodyDir(this.rThigh, this.rKnee, this.bodyPivot, _poseDir.set(-0.08 - lungeW * 0.20, -Math.sqrt(Math.max(0.22, 1 - rThighZ * rThighZ)), rThighZ), 1);
    aimBoneBodyDir(this.rKnee, this.rAnkle, this.bodyPivot, _poseDir.set(-0.06 - lungeW * 0.10, -0.90, clamp(rShinZ, -0.82, 0.34)), 1);

    const lAnkPitch = -Math.max(0, stride) * 0.22 * (1 - liftL * 0.4) + Math.max(0, -stride) * 0.32 * (0.35 + 0.65 * liftL);
    const rAnkPitch = -Math.max(0, -stride) * 0.22 * (1 - liftR * 0.4) + Math.max(0, stride) * 0.32 * (0.35 + 0.65 * liftR);
    applyBoneBodyEuler(this.lAnkle, this.restQuats.get(this.lAnkle!), this.bodyPivot, lAnkPitch, 0, 0);
    applyBoneBodyEuler(this.rAnkle, this.restQuats.get(this.rAnkle!), this.bodyPivot, rAnkPitch, 0, 0);

    // Arms & dynamic wrist/elbow follow-through for double-ring Inquisitor saber choreography
    let rWristX = 0.05;
    let rWristY = 0.14;
    let rWristZ = 0.98;
    let rWristRoll = 0;
    if (state === 'attack_top') {
      aimBoneBodyDir(this.rShoulder, this.rElbow, this.bodyPivot, _poseDir.set(-0.22, 0.56 - sw * 0.78, 0.68), 1);
      aimBoneBodyDir(this.rElbow, this.rWrist, this.bodyPivot, _poseDir.set(0.12 + sw * 0.08, 0.48 - sw * 0.92, 0.70), 1);
      aimBoneBodyDir(this.lShoulder, this.lElbow, this.bodyPivot, _poseDir.set(0.36, -0.52, 0.76), 1);
      aimBoneBodyDir(this.lElbow, this.lWrist, this.bodyPivot, _poseDir.set(-0.18, 0.14, 0.96), 1);
      rWristX = 0.10;
      rWristY = 0.34 - sw * 0.78;
      rWristZ = 0.74;
      rWristRoll = sw * 0.32;
    } else if (state === 'attack_left') {
      aimBoneBodyDir(this.rShoulder, this.rElbow, this.bodyPivot, _poseDir.set(-0.22 + sw * 0.72, 0.18 - sw * 0.32, 0.78), 1);
      aimBoneBodyDir(this.rElbow, this.rWrist, this.bodyPivot, _poseDir.set(sw * 0.85, -0.18 - sw * 0.24, 0.65), 1);
      aimBoneBodyDir(this.lShoulder, this.lElbow, this.bodyPivot, _poseDir.set(0.58, -0.28, -0.34), 1);
      aimBoneBodyDir(this.lElbow, this.lWrist, this.bodyPivot, _poseDir.set(0.52, -0.12, -0.62), 1);
      rWristX = sw * 0.94;
      rWristY = -0.18 - sw * 0.22;
      rWristZ = 0.56;
      rWristRoll = sw * 0.52;
    } else if (state === 'attack_right') {
      aimBoneBodyDir(this.rShoulder, this.rElbow, this.bodyPivot, _poseDir.set(-0.14 - sw * 0.76, -0.12, 0.76), 1);
      aimBoneBodyDir(this.rElbow, this.rWrist, this.bodyPivot, _poseDir.set(-sw * 0.90, 0.10 + sw * 0.06, 0.62), 1);
      aimBoneBodyDir(this.lShoulder, this.lElbow, this.bodyPivot, _poseDir.set(0.38, -0.56, 0.72), 1);
      aimBoneBodyDir(this.lElbow, this.lWrist, this.bodyPivot, _poseDir.set(-0.16, 0.12, 0.97), 1);
      rWristX = -sw * 0.94;
      rWristY = 0.08;
      rWristZ = 0.54;
      rWristRoll = -sw * 0.48;
    } else if (state === 'parry') {
      const snap = smooth01(this.stateT / 0.11);
      aimBoneBodyDir(this.rShoulder, this.rElbow, this.bodyPivot, _poseDir.set(-0.18, lerp(-0.42, 0.16, snap), 0.92), 1);
      aimBoneBodyDir(this.rElbow, this.rWrist, this.bodyPivot, _poseDir.set(lerp(0.14, 0.56, snap), 0.36, 0.74), 1);
      aimBoneBodyDir(this.lShoulder, this.lElbow, this.bodyPivot, _poseDir.set(0.24, -0.26, 0.93), 1);
      aimBoneBodyDir(this.lElbow, this.lWrist, this.bodyPivot, _poseDir.set(-0.32, 0.24, 0.91), 1);
      rWristX = 0.58 * snap;
      rWristY = 0.38;
      rWristZ = 0.72;
      rWristRoll = 0.36 * snap;
    } else if (state === 'hit') {
      aimBoneBodyDir(this.rShoulder, this.rElbow, this.bodyPivot, _poseDir.set(-0.62, -0.48, 0.62), 1);
      aimBoneBodyDir(this.rElbow, this.rWrist, this.bodyPivot, _poseDir.set(-0.35, -0.18, 0.92), 1);
      aimBoneBodyDir(this.lShoulder, this.lElbow, this.bodyPivot, _poseDir.set(0.65, -0.45, 0.61), 1);
      aimBoneBodyDir(this.lElbow, this.lWrist, this.bodyPivot, _poseDir.set(0.38, -0.15, 0.91), 1);
    } else {
      // Inquisitor ready guard: spinning ring saber held forward-right with subtle wrist flourish
      aimBoneBodyDir(this.rShoulder, this.rElbow, this.bodyPivot, _poseDir.set(-0.28, -0.66 + stride * 0.14, 0.68), 1);
      aimBoneBodyDir(this.rElbow, this.rWrist, this.bodyPivot, _poseDir.set(0.14, 0.08 + breathe * 1.6, 0.98), 1);
      aimBoneBodyDir(this.lShoulder, this.lElbow, this.bodyPivot, _poseDir.set(0.30, -0.74 - stride * 0.28, 0.54), 1);
      aimBoneBodyDir(this.lElbow, this.lWrist, this.bodyPivot, _poseDir.set(-0.12, -0.22 + Math.max(0, stride) * 0.2, 0.96), 1);
      rWristRoll = Math.sin(time * 1.35) * 0.11;
    }
    if (this.rWrist && this.rWristEnd) {
      aimBoneBodyDir(this.rWrist, this.rWristEnd, this.bodyPivot, _poseDir.set(rWristX, rWristY, rWristZ), 0.78);
    } else if (this.rWrist && Math.abs(rWristRoll) > 0.01) {
      applyBoneBodyEuler(this.rWrist, this.restQuats.get(this.rWrist), this.bodyPivot, 0, rWristRoll, rWristRoll * 0.5);
    }
    if (this.lWrist && this.lWristEnd) {
      aimBoneBodyDir(this.lWrist, this.lWristEnd, this.bodyPivot, _poseDir.set(-0.08, -0.12, 0.98), 0.5);
    }

    // Smooth pose-snapshot crossfade eliminates 1-frame arm/spine snaps across CharPoseState transitions
    if (this.blendT > 0 && this.hasPoseSnap) {
      this.blendT = Math.max(0, this.blendT - dt);
      const alpha = smooth01(1 - this.blendT / Math.max(0.001, this.blendDur));
      for (let i = 0; i < this.controlledBones.length; i++) {
        const b = this.controlledBones[i];
        const pq = this.prevQuats.get(b);
        if (pq) b.quaternion.slerpQuaternions(pq, b.quaternion, alpha);
      }
      this.bodyPivot.updateMatrixWorld(true);
    }
    for (let i = 0; i < this.controlledBones.length; i++) {
      const b = this.controlledBones[i];
      const out = this.lastOutQuats.get(b);
      if (out) out.copy(b.quaternion);
    }
    this.hasPoseSnap = true;
  }
  private stateT = 0;
  private lastState: CharPoseState = 'idle';
  private recoil = 0;
  private hitSweepX = 0;
  private hitSweepY = 0;
  private hitSweepZ = -1;
  private hitArc = '';
  private deathDirSet = false;
  private deathSweepX = 0;
  private deathSweepY = 0;
  private deathSweepZ = -1;
  private deathArc = '';
  private deadW = 0;
  private walkW = 0;
  private phase = 0;
  private spinVel = 3.2;
}

/**
 * Grand Admiral Thrawn / Twelfth Brother skin (`assets/campaign/thrawn.glb`):
 * - `hologram = false`: Twelfth Brother ambush inquisitor with dark mantle cloak + crimson lightsaber (advancing the Thrawn fakeout before Act IV's Darth Jar Jar twist)
 * - `hologram = true`: Glowing cyan-blue holographic transmission inside Tython's Ancient Sith Temple
 */
export class ThrawnSkin {
  readonly group = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private saberPivot = new THREE.Group();
  private holoRings: THREE.Mesh[] = [];
  private holoRingMats: THREE.MeshBasicMaterial[] = [];
  private holoSolidMat: THREE.MeshBasicMaterial | null = null;
  private holoWireMat: THREE.MeshBasicMaterial | null = null;
  private autoRig: AutoRigController | null = null;
  readonly hologram: boolean;
  readonly admiralUniformOnly: boolean;
  readonly ready: Promise<void>;

  constructor(hologram: boolean, isMobile = false, admiralUniformOnly = false) {
    this.hologram = hologram;
    this.admiralUniformOnly = admiralUniformOnly;
    this.group.add(this.bodyPivot);

    if (!hologram && !admiralUniformOnly) {
      // Dark Inquisitor mantle collar + single crimson lightsaber for Twelfth Brother ambush
      const cloakMat = applyPbrSurface(
        new THREE.MeshStandardMaterial({
          color: 0x161820,
          roughness: 0.78,
          metalness: 0.18,
          side: THREE.DoubleSide,
        }),
        'jediCloth',
        { repeatX: 2, repeatY: 2 },
      );
      const cape = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.52, 1.32, 10, 1, true, Math.PI * 0.35, Math.PI * 1.3), cloakMat);
      cape.position.set(0, 0.94, -0.05);
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.045, 6, 16).rotateX(Math.PI * 0.5), cloakMat);
      collar.position.set(0, 1.54, -0.02);
      this.bodyPivot.add(cape, collar);

      const hilt = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.026, 0.28, 10),
        applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x262a34, metalness: 0.85, roughness: 0.28 }), 'imperialDarkSteel'),
      );
      const blade = buildCrimsonBlade(1.12);
      blade.position.y = 0.08;
      this.saberPivot.add(hilt, blade);
      this.saberPivot.position.set(-0.38, 1.12, 0.34);
      this.saberPivot.rotation.set(0.65, 0, -0.22);
      this.bodyPivot.add(this.saberPivot);
    } else if (hologram) {
      // Holographic projector emitter rings beneath feet
      for (let i = 0; i < 2; i++) {
        const mat = new THREE.MeshBasicMaterial({
          color: i === 0 ? 0x48e4ff : 0x8ef4ff,
          transparent: true,
          opacity: i === 0 ? 0.65 : 0.38,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        this.holoRingMats.push(mat);
        const r = new THREE.Mesh(new THREE.RingGeometry(0.55 + i * 0.28, 0.64 + i * 0.28, 28).rotateX(-Math.PI * 0.5), mat);
        r.position.y = 0.04 + i * 0.02;
        this.group.add(r);
        this.holoRings.push(r);
      }
    }

    this.ready = this.initAsync(isMobile);
  }

  private async initAsync(isMobile: boolean): Promise<void> {
    const src = await loadThrawnSource(isMobile);
    if (!src) return;
    const tpl = getNormalizedAutoRigTemplate(src, 'campaign_thrawn', false);
    const rig = new AutoRigController(tpl);
    this.autoRig = rig;
    const model = rig.root;

    if (this.hologram) {
      const holoSolid = new THREE.MeshBasicMaterial({
        color: 0x42d8ff,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const holoWire = new THREE.MeshBasicMaterial({
        color: 0xa6f6ff,
        transparent: true,
        opacity: 0.26,
        wireframe: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.holoSolidMat = holoSolid;
      this.holoWireMat = holoWire;
      const origMeshes: THREE.SkinnedMesh[] = [];
      model.traverse((obj) => {
        const m = obj as THREE.SkinnedMesh;
        if (m.isSkinnedMesh) origMeshes.push(m);
      });
      for (let i = 0; i < origMeshes.length; i++) {
        const m = origMeshes[i];
        m.castShadow = false;
        m.receiveShadow = false;
        m.material = holoSolid;
        // Skinned wireframe overlay bound to the SAME skeleton so holographic gestures deform cleanly!
        const wireClone = new THREE.SkinnedMesh(m.geometry, holoWire);
        wireClone.scale.setScalar(1.006);
        wireClone.castShadow = false;
        wireClone.receiveShadow = false;
        wireClone.frustumCulled = false;
        wireClone.bind(m.skeleton, m.bindMatrix);
        if (m.parent) m.parent.add(wireClone);
      }
    }
    protectCustomShaderObject(model);
    this.bodyPivot.add(model);
  }

  triggerDirectionalHit(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.autoRig?.triggerDirectionalHit(localSweepX, localSweepY, localSweepZ, arc);
    this.motion.triggerDirectionalHit(localSweepX, localSweepY, localSweepZ, arc);
  }

  triggerDirectionalDeath(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.autoRig?.triggerDirectionalDeath(localSweepX, localSweepY, localSweepZ, arc);
    this.motion.triggerDirectionalDeath(localSweepX, localSweepY, localSweepZ, arc);
  }

  syncPose(time: number, state: CharPoseState, dt = 0.016, opts?: CharSyncOpts): void {
    if (this.hologram) {
      const flicker = 0.84 + Math.sin(time * 24) * 0.08 + Math.sin(time * 7.3) * 0.08;
      this.bodyPivot.position.y = 0.08 + Math.sin(time * 1.4) * 0.032;
      this.bodyPivot.rotation.y = Math.sin(time * 0.42) * 0.12;
      if (this.autoRig) {
        this.autoRig.update(time, 'hologram', dt, { rifleStyle: 'saber' });
      }
      for (let i = 0; i < this.holoRings.length; i++) {
        this.holoRings[i].rotation.z += dt * (i === 0 ? 1.2 : -0.8);
        if (this.holoRingMats[i]) {
          this.holoRingMats[i].opacity = (i === 0 ? 0.62 : 0.36) * flicker;
        }
      }
      if (this.holoSolidMat) this.holoSolidMat.opacity = 0.38 * flicker;
      if (this.holoWireMat) this.holoWireMat.opacity = 0.24 * flicker;
      return;
    }

    if (state === 'dead') {
      this.saberPivot.visible = false;
      if (this.autoRig) {
        this.autoRig.update(time, 'dead', dt, { rifleStyle: 'saber' });
      } else {
        this.motion.update(this.bodyPivot, time, state, dt);
      }
      return;
    }

    this.saberPivot.visible = !this.admiralUniformOnly;
    if (state !== this.lastState) {
      this.stateT = 0;
      this.lastState = state;
    }
    this.stateT += dt;

    if (this.autoRig) {
      const rigState: AutoRigState = this.admiralUniformOnly && state === 'idle' ? 'hologram' : mapCharPoseToAutoRig(state);
      this.autoRig.update(time, rigState, dt, {
        rifleStyle: 'saber',
        moveSpeed01: opts?.moveSpeed01,
        attackPhase: opts?.attackPhase,
        attackProgress: opts?.attackProgress,
      });
      this.bodyPivot.position.set(0, 0, 0);
      this.bodyPivot.rotation.set(0, 0, 0);
      if (this.saberPivot.visible && this.autoRig.handR) {
        this.bodyPivot.updateMatrixWorld(true);
        this.autoRig.getRightHandWorldPos(_posePos);
        this.bodyPivot.worldToLocal(_posePos);
        this.saberPivot.position.copy(_posePos);
      }
    } else {
      this.motion.update(this.bodyPivot, time, state, dt);
    }

    // Weighted saber choreography synchronized with AI windup -> slash -> Zanshin hold
    const swProf = resolveCharMartialSwing(this.stateT, state, opts, 1.12);
    const sw = swProf.sw;
    const k = clamp(dt * 11, 0, 1);
    const r = this.saberPivot.rotation;
    if (state === 'attack_top') {
      r.set(lerp(r.x, 0.25 + sw * 1.2, k), lerp(r.y, 0, k), lerp(r.z, -0.1, k));
      if (!this.autoRig) this.bodyPivot.rotation.x += sw * 0.06;
    } else if (state === 'attack_left') {
      r.set(lerp(r.x, 0.8, k), lerp(r.y, sw * 1.15, k), lerp(r.z, 0.72, k));
      if (!this.autoRig) this.bodyPivot.rotation.y += sw * 0.12;
    } else if (state === 'attack_right') {
      r.set(lerp(r.x, 0.8, k), lerp(r.y, -sw * 1.15, k), lerp(r.z, -0.72, k));
      if (!this.autoRig) this.bodyPivot.rotation.y -= sw * 0.12;
    } else if (state === 'parry') {
      const pk = clamp(dt * 14, 0, 1);
      r.set(lerp(r.x, 0.45, pk), lerp(r.y, 0.45, pk), lerp(r.z, 0.55, pk));
    } else {
      r.set(lerp(r.x, 0.62 + Math.sin(time * 1.4) * 0.045, k), lerp(r.y, 0.12, k), lerp(r.z, -0.22, k));
    }
  }
  private motion = new RigidMotion(6.6, 0.070, 0.045, 0.055);
  private stateT = 0;
  private lastState: CharPoseState = 'idle';
}

/**
 * Imperial Scout Trooper (`assets/campaign/scout_trooper.glb`) with procedural stride/recoil/collapse.
 */
export class ScoutTrooperSkin {
  readonly group = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private muzzleAnchor = new THREE.Object3D();
  private blaster: THREE.Group;
  private fallback: THREE.Group;
  private autoRig: AutoRigController | null = null;
  readonly ready: Promise<void>;

  constructor(isMobile = false) {
    this.group.add(this.bodyPivot);
    this.muzzleAnchor.position.set(-0.22, 1.32, 0.68);
    this.bodyPivot.add(this.muzzleAnchor);
    this.blaster = buildBlasterRifle();
    this.blaster.scale.setScalar(0.88);
    this.blaster.visible = false;
    this.bodyPivot.add(this.blaster);

    this.fallback = new THREE.Group();
    const white = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0xe6eaf0, roughness: 0.36, metalness: 0.22 }), 'republicArmor');
    const dark = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x1e2228, roughness: 0.65, metalness: 0.2 }), 'jediCloth');
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.26), white);
    torso.position.y = 1.24;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, 0.28), white);
    head.position.y = 1.68;
    const legs = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.88, 0.22), dark);
    legs.position.y = 0.44;
    this.fallback.add(torso, head, legs);
    this.bodyPivot.add(this.fallback);

    this.ready = loadScoutTrooperSource(isMobile).then((src) => {
      if (!src) return;
      const tpl = getNormalizedAutoRigTemplate(src, 'campaign_scout_trooper', false);
      const rig = new AutoRigController(tpl);
      protectCustomShaderObject(rig.root);
      this.autoRig = rig;
      this.bodyPivot.add(rig.root);
      rig.update(0, 'idle', 0.016, { rifleStyle: 'commando' });
      this.blaster.visible = true;
      rig.alignTwoHandedProp(this.blaster, 1, 0.02);
      this.fallback.visible = false;
    });
  }

  getMuzzleWorldPos(out: THREE.Vector3): THREE.Vector3 {
    if (this.autoRig) {
      this.autoRig.getRightHandWorldPos(out);
      return out;
    }
    return this.muzzleAnchor.getWorldPosition(out);
  }

  triggerDirectionalHit(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.autoRig?.triggerDirectionalHit(localSweepX, localSweepY, localSweepZ, arc);
    this.motion.triggerDirectionalHit(localSweepX, localSweepY, localSweepZ, arc);
  }

  triggerDirectionalDeath(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.autoRig?.triggerDirectionalDeath(localSweepX, localSweepY, localSweepZ, arc);
    this.motion.triggerDirectionalDeath(localSweepX, localSweepY, localSweepZ, arc);
  }

  syncPose(time: number, state: CharPoseState, dt = 0.016, opts?: CharSyncOpts): void {
    if (this.autoRig) {
      this.autoRig.update(time, mapCharPoseToAutoRig(state), dt, { rifleStyle: 'commando', moveSpeed01: opts?.moveSpeed01 });
      this.autoRig.alignTwoHandedProp(this.blaster, 1, 0.02);
      return;
    }
    this.motion.update(this.bodyPivot, time, state, dt);
  }
  private motion = new RigidMotion(7.0, 0.075, 0.05, 0.065);
}

/**
 * B1 / B2 Battle Droid skin (`assets/rc/b1_droid.glb` / `b2_droid.glb`) for Tython outposts & First Temple salvaged B1 prop.
 * - B1: drives the real 53-bone SkeletonUtils-cloned rig (`B1DroidRigController`), respecting slumped props.
 * - B2: drives the cached auto-rigged Super Battle Droid skeleton (`AutoRigController`).
 */
export class DroidEnemySkin {
  readonly group = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private muzzleAnchor = new THREE.Object3D();
  private fallback: THREE.Group;
  private b1Rig: B1DroidRigController | null = null;
  private b2Rig: AutoRigController | null = null;
  private blaster: THREE.Object3D | null = null;
  readonly ready: Promise<void>;

  constructor(readonly kind: 'b1' | 'b2', private slumped = false, isMobile = false) {
    // B1: crisp Baktoid droid march; B2: heavy deliberate super-battle-droid tread
    this.motion = kind === 'b1' ? new RigidMotion(7.2, 0.06, 0.045, 0.03) : new RigidMotion(6.6, 0.05, 0.03, 0.03);
    this.group.add(this.bodyPivot);
    this.muzzleAnchor.position.set(-0.18, 1.36, 0.65);
    this.bodyPivot.add(this.muzzleAnchor);

    this.fallback = new THREE.Group();
    const mat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: kind === 'b1' ? 0xc2ab88 : 0x525a66,
        roughness: 0.45,
        metalness: 0.65,
      }),
      'cisMetal',
    );
    const body = new THREE.Mesh(new THREE.BoxGeometry(kind === 'b1' ? 0.34 : 0.62, 0.72, 0.28), mat);
    body.position.y = 1.24;
    const legs = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.88, 0.22), mat);
    legs.position.y = 0.44;
    this.fallback.add(body, legs);
    this.bodyPivot.add(this.fallback);

    if (slumped) {
      if (kind === 'b1') {
        // Keep B1 upright at dais level so the 53-bone B1DroidRigController seats it naturally on the stone
        this.bodyPivot.rotation.set(0, 0.28, 0);
        this.bodyPivot.position.set(0, 0, 0);
        body.position.set(0, 0.62, 0.04);
        body.rotation.x = 0.45;
        legs.position.set(0, 0.22, 0.34);
        legs.rotation.x = Math.PI * 0.42;
      } else {
        this.bodyPivot.rotation.set(-0.92, 0.35, 0.28);
        this.bodyPivot.position.set(0, 0.38, 0);
      }
    }

    this.ready = Promise.all([
      loadRcDroidSource(kind, isMobile),
      kind === 'b1' && !this.slumped ? loadB1BlasterSource(isMobile) : Promise.resolve(null),
    ]).then(([src, blasterSrc]) => {
      if (!src) return;
      if (kind === 'b1') {
        const rig = new B1DroidRigController(src.scene, Math.random() * 6.28, this.slumped, {
          scale: src.scale,
          offset: src.offset,
        });
        protectCustomShaderObject(rig.group);
        this.b1Rig = rig;
        this.bodyPivot.add(rig.group);
        if (blasterSrc && !this.slumped) {
          const blaster = blasterSrc.clone(true);
          this.bodyPivot.add(blaster);
          this.blaster = blaster;
          rig.update(0, 'idle', 0.016);
          rig.alignBlasterProp(blaster);
        }
      } else {
        const tpl = getNormalizedAutoRigTemplate(src, 'campaign_b2_droid', false);
        const rig = new AutoRigController(tpl, Math.random() * 6.28);
        protectCustomShaderObject(rig.root);
        this.b2Rig = rig;
        this.bodyPivot.add(rig.root);
      }
      this.fallback.visible = false;
    });
  }

  getMuzzleWorldPos(out: THREE.Vector3): THREE.Vector3 {
    if (this.b1Rig) return this.b1Rig.getRightHandWorldPos(out);
    if (this.b2Rig) return this.b2Rig.getRightHandWorldPos(out);
    return this.muzzleAnchor.getWorldPosition(out);
  }

  triggerDirectionalHit(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    if (this.slumped) return;
    this.b1Rig?.triggerDirectionalHit(localSweepX, localSweepY, localSweepZ, arc);
    this.b2Rig?.triggerDirectionalHit(localSweepX, localSweepY, localSweepZ, arc);
    this.motion.triggerDirectionalHit(localSweepX, localSweepY, localSweepZ, arc);
  }

  triggerDirectionalDeath(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    if (this.slumped) return;
    this.b1Rig?.triggerDirectionalDeath(localSweepX, localSweepY, localSweepZ, arc);
    this.b2Rig?.triggerDirectionalDeath(localSweepX, localSweepY, localSweepZ, arc);
    this.motion.triggerDirectionalDeath(localSweepX, localSweepY, localSweepZ, arc);
  }

  syncPose(time: number, state: CharPoseState, dt = 0.016, opts?: CharSyncOpts): void {
    if (this.slumped) return;
    if (this.b1Rig) {
      this.b1Rig.update(time, mapCharPoseToB1(state), dt);
      if (this.blaster) this.b1Rig.alignBlasterProp(this.blaster);
      return;
    }
    if (this.b2Rig) {
      this.b2Rig.update(time, mapCharPoseToAutoRig(state), dt, { rifleStyle: 'heavy_wrist', moveSpeed01: opts?.moveSpeed01 });
      return;
    }
    this.motion.update(this.bodyPivot, time, state, dt);
  }
  private motion: RigidMotion;
}

// -----------------------------------------------------------------------------
// Tython Realistic Wildlife Helpers (ASCII-safe, shared geometries, zero lights)
// -----------------------------------------------------------------------------

function prepWildlifePart(
  geo: THREE.BufferGeometry,
  colorFn: (x: number, y: number, z: number, out: THREE.Color) => void,
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g.attributes.uv) g.deleteAttribute('uv');
  g.computeVertexNormals();
  const pos = g.attributes.position as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    colorFn(pos.getX(i), pos.getY(i), pos.getZ(i), c);
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

function buildAirfoilSegmentGeo(
  side: 1 | -1,
  span: number,
  rootChord: number,
  tipChord: number,
  sweepZ: number,
  rootThick: number,
  tipThick: number,
  curlY: number,
  dorsalCol: THREE.Color,
  ventralCol: THREE.Color,
  tipCol: THREE.Color,
  tipStartU: number,
): THREE.BufferGeometry {
  const stations = 5;
  const ringPts = 6; // LE, upper-front, upper-back, TE, lower-back, lower-front
  const positions: number[] = [];
  const colors: number[] = [];
  const ring: THREE.Vector3[][] = [];
  const ringCols: THREE.Color[][] = [];

  for (let s = 0; s <= stations; s++) {
    const u = s / stations;
    const x = side * u * span;
    const chord = lerp(rootChord, tipChord, Math.pow(u, 0.85));
    const thick = lerp(rootThick, tipThick, u);
    const zLead = 0.10 - sweepZ * Math.pow(u, 1.15);
    const yOff = curlY * u * u;

    // 6 airfoil profile vertices around chord from leading edge (zLead) to trailing edge (zLead - chord)
    const pts = [
      new THREE.Vector3(x, yOff + thick * 0.08, zLead),
      new THREE.Vector3(x, yOff + thick * 0.92, zLead - chord * 0.28),
      new THREE.Vector3(x, yOff + thick * 0.45, zLead - chord * 0.68),
      new THREE.Vector3(x, yOff - thick * 0.04, zLead - chord),
      new THREE.Vector3(x, yOff - thick * 0.16, zLead - chord * 0.64),
      new THREE.Vector3(x, yOff - thick * 0.22, zLead - chord * 0.26),
    ];

    const tipBlend = tipStartU < 1 ? clamp((u - tipStartU) / (1 - tipStartU), 0, 1) : 0;
    const topC = dorsalCol.clone().lerp(tipCol, tipBlend);
    const botC = ventralCol.clone().lerp(tipCol, tipBlend * 0.82);
    const leC = topC.clone().lerp(botC, 0.35);
    const cols = [leC, topC, topC, topC.clone().lerp(botC, 0.5), botC, botC];

    ring.push(pts);
    ringCols.push(cols);
  }

  const pushTri = (
    a: THREE.Vector3, ca: THREE.Color,
    b: THREE.Vector3, cb: THREE.Color,
    c: THREE.Vector3, cc: THREE.Color,
  ) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    colors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
  };

  for (let s = 0; s < stations; s++) {
    const r0 = ring[s];
    const r1 = ring[s + 1];
    const c0 = ringCols[s];
    const c1 = ringCols[s + 1];
    for (let k = 0; k < ringPts; k++) {
      const kn = (k + 1) % ringPts;
      if (side > 0) {
        pushTri(r0[k], c0[k], r1[k], c1[k], r1[kn], c1[kn]);
        pushTri(r0[k], c0[k], r1[kn], c1[kn], r0[kn], c0[kn]);
      } else {
        pushTri(r0[k], c0[k], r1[kn], c1[kn], r1[k], c1[k]);
        pushTri(r0[k], c0[k], r0[kn], c0[kn], r1[kn], c1[kn]);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

interface BirdSpeciesGeos {
  body: THREE.BufferGeometry;
  innerL: THREE.BufferGeometry;
  innerR: THREE.BufferGeometry;
  outerL: THREE.BufferGeometry;
  outerR: THREE.BufferGeometry;
}

function buildBirdSpeciesGeos(
  breastColHex: number,
  backColHex: number,
  wingTipHex: number,
  beakHex: number,
): BirdSpeciesGeos {
  const breastC = new THREE.Color(breastColHex);
  const backC = new THREE.Color(backColHex);
  const tipC = new THREE.Color(wingTipHex);
  const beakC = new THREE.Color(beakHex);
  const eyeC = new THREE.Color(0x16181c);

  const parts: THREE.BufferGeometry[] = [];

  // 1. Streamlined avian torso (Lathe rotated so +Y maps to +Z forward)
  const profile = [
    new THREE.Vector2(0.004, -0.44),
    new THREE.Vector2(0.055, -0.34),
    new THREE.Vector2(0.115, -0.14),
    new THREE.Vector2(0.155, 0.08),
    new THREE.Vector2(0.145, 0.24),
    new THREE.Vector2(0.095, 0.37),
    new THREE.Vector2(0.055, 0.44),
  ];
  const torso = new THREE.LatheGeometry(profile, 9);
  torso.rotateX(Math.PI * 0.5);
  torso.scale(0.84, 0.72, 1.0);
  parts.push(
    prepWildlifePart(torso, (_x, y, _z, out) => {
      const topMix = smooth01((y + 0.09) / 0.18);
      out.copy(breastC).lerp(backC, topMix * 0.92);
    }),
  );

  // 2. Sculpted head
  const head = new THREE.SphereGeometry(0.082, 8, 6);
  head.scale(0.86, 0.84, 1.24);
  head.translate(0, 0.068, 0.48);
  parts.push(
    prepWildlifePart(head, (_x, y, _z, out) => {
      const cap = smooth01((y - 0.06) / 0.08);
      out.copy(breastC).lerp(backC, cap * 0.85);
    }),
  );

  // 3. Curved hooked raptor / gull beak (2 segments)
  const beakBase = new THREE.ConeGeometry(0.036, 0.14, 6);
  beakBase.rotateX(Math.PI * 0.5 + 0.10);
  beakBase.translate(0, 0.055, 0.61);
  parts.push(prepWildlifePart(beakBase, (_x, _y, _z, out) => out.copy(beakC)));

  const beakTip = new THREE.ConeGeometry(0.02, 0.085, 5);
  beakTip.rotateX(Math.PI * 0.5 + 0.48);
  beakTip.translate(0, 0.032, 0.68);
  parts.push(prepWildlifePart(beakTip, (_x, _y, _z, out) => out.copy(beakC).multiplyScalar(0.82)));

  // Small dark eye beads
  for (const s of [-1, 1]) {
    const eye = new THREE.SphereGeometry(0.015, 5, 4);
    eye.translate(s * 0.058, 0.086, 0.525);
    parts.push(prepWildlifePart(eye, (_x, _y, _z, out) => out.copy(eyeC)));
  }

  // 4. Feathered tail fan (tapered wide wedge)
  const tail = new THREE.BoxGeometry(0.28, 0.018, 0.44, 3, 1, 2);
  const tPos = tail.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i);
    const z = tPos.getZ(i);
    const tBack = clamp((-z + 0.22) / 0.44, 0, 1); // 0 at rump, 1 at trailing fan edge
    tPos.setX(i, x * lerp(0.32, 1.38, tBack));
    tPos.setY(i, tPos.getY(i) * lerp(1.0, 0.45, tBack) - tBack * 0.02 + Math.abs(x) * 0.06);
  }
  tail.translate(0, 0.01, -0.56);
  parts.push(
    prepWildlifePart(tail, (_x, _y, z, out) => {
      const band = smooth01((-z - 0.58) / 0.18);
      out.copy(backC).lerp(tipC, band * 0.85);
    }),
  );

  const body = mergeGeometries(parts)!;
  const innerL = buildAirfoilSegmentGeo(1, 0.68, 0.36, 0.27, 0.12, 0.046, 0.028, 0.01, backC, breastC, tipC, 0.86);
  const innerR = buildAirfoilSegmentGeo(-1, 0.68, 0.36, 0.27, 0.12, 0.046, 0.028, 0.01, backC, breastC, tipC, 0.86);
  const outerL = buildAirfoilSegmentGeo(1, 0.78, 0.27, 0.055, 0.34, 0.026, 0.008, 0.055, backC, breastC, tipC, 0.32);
  const outerR = buildAirfoilSegmentGeo(-1, 0.78, 0.27, 0.055, 0.34, 0.026, 0.008, 0.055, backC, breastC, tipC, 0.32);

  return { body, innerL, innerR, outerL, outerR };
}

interface BirdAgent {
  group: THREE.Group;
  bodyMesh: THREE.Mesh;
  innerL: THREE.Group;
  innerR: THREE.Group;
  outerL: THREE.Mesh;
  outerR: THREE.Mesh;
  center: THREE.Vector3;
  radiusX: number;
  radiusZ: number;
  lobeAmp: number;
  lobePhase: number;
  precessSpeed: number;
  driftPhase: number;
  alt: number;
  altAmp: number;
  altFreq: number;
  dipFreq: number;
  dipPhase: number;
  dipDepth: number;
  angle0: number;
  angSpeed: number;
  flapPhase: number;
  glideDihedral: number;
  mode: 'glide' | 'flap';
  modeTimer: number;
  flapBlend: number;
  beatClock: number;
  beatFreq: number;
  glideMin: number;
  glideMax: number;
  flapMin: number;
  flapMax: number;
}

/** Realistic soaring and gliding coastal gulls, ospreys, and highland hawks above Tython bays, cliffs, rivers, and canopies. */
export class TythonBirdFlock {
  readonly group = new THREE.Group();
  private birds: BirdAgent[] = [];

  constructor(count: number, anchors: THREE.Vector3[], rng: () => number) {
    const birdMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.74,
      metalness: 0.03,
      side: THREE.DoubleSide,
    });

    // 3 distinct organic avian species: coastal gull, Tythonian osprey, highland hawk
    const species: BirdSpeciesGeos[] = [
      buildBirdSpeciesGeos(0xf0f4f8, 0x8ea0b2, 0x222830, 0xe8ae38), // Coastal gull
      buildBirdSpeciesGeos(0xece7dc, 0x4b3c30, 0x1e1c1a, 0x3b3836), // Tythonian osprey
      buildBirdSpeciesGeos(0xe5d6bc, 0x7a4e32, 0x2b1d14, 0x5c4a2e), // Highland hawk
    ];

    for (let i = 0; i < count; i++) {
      const sp = species[i % species.length];
      const g = new THREE.Group();
      g.rotation.order = 'YXZ';

      const bodyMesh = new THREE.Mesh(sp.body, birdMat);

      const innerL = new THREE.Group();
      innerL.position.set(0.09, 0.04, 0.08);
      const innerMeshL = new THREE.Mesh(sp.innerL, birdMat);
      const outerL = new THREE.Mesh(sp.outerL, birdMat);
      outerL.position.set(0.66, 0.01, -0.10);
      innerL.add(innerMeshL, outerL);

      const innerR = new THREE.Group();
      innerR.position.set(-0.09, 0.04, 0.08);
      const innerMeshR = new THREE.Mesh(sp.innerR, birdMat);
      const outerR = new THREE.Mesh(sp.outerR, birdMat);
      outerR.position.set(-0.66, 0.01, -0.10);
      innerR.add(innerMeshR, outerR);

      g.add(bodyMesh, innerL, innerR);

      const sc = 0.88 + rng() * 0.52;
      g.scale.setScalar(sc);
      this.group.add(g);

      const anchor = anchors[i % anchors.length];
      const dirSign = rng() < 0.5 ? 1 : -1;
      const startGlide = rng() < 0.68;
      this.birds.push({
        group: g,
        bodyMesh,
        innerL,
        innerR,
        outerL,
        outerR,
        center: anchor.clone(),
        radiusX: 46 + rng() * 115,
        radiusZ: 38 + rng() * 105,
        lobeAmp: 12 + rng() * 34,
        lobePhase: rng() * Math.PI * 2,
        precessSpeed: (0.014 + rng() * 0.022) * -dirSign,
        driftPhase: rng() * Math.PI * 2,
        alt: 18 + rng() * 58,
        altAmp: 4.5 + rng() * 8.5,
        altFreq: 0.22 + rng() * 0.28,
        dipFreq: 0.08 + rng() * 0.11,
        dipPhase: rng() * Math.PI * 2,
        dipDepth: 7 + rng() * 14,
        angle0: rng() * Math.PI * 2,
        angSpeed: (0.14 + rng() * 0.15) * dirSign,
        flapPhase: rng() * Math.PI * 2,
        glideDihedral: 0.09 + rng() * 0.08,
        mode: startGlide ? 'glide' : 'flap',
        modeTimer: startGlide ? 2.5 + rng() * 5.0 : 0.8 + rng() * 1.4,
        flapBlend: startGlide ? 0 : 1,
        beatClock: rng(),
        beatFreq: 2.5 + rng() * 1.1,
        glideMin: 3.4,
        glideMax: 7.8,
        flapMin: 1.15,
        flapMax: 2.15,
      });
    }
  }

  private samplePath(b: BirdAgent, t: number, out: THREE.Vector3): void {
    const a = b.angle0 + t * b.angSpeed;
    const p = b.driftPhase + t * b.precessSpeed;
    const cosP = Math.cos(p);
    const sinP = Math.sin(p);
    const lx = Math.cos(a) * b.radiusX + Math.sin(a * 2 + b.lobePhase) * b.lobeAmp;
    const lz = Math.sin(a) * b.radiusZ;
    const x = b.center.x + lx * cosP - lz * sinP;
    const z = b.center.z + lx * sinP + lz * cosP;
    const thermal = Math.sin(t * b.altFreq + b.flapPhase) * b.altAmp;
    const dipWave = Math.sin(t * b.dipFreq + b.dipPhase);
    const dip = dipWave > 0.72 ? -Math.pow((dipWave - 0.72) / 0.28, 2) * b.dipDepth : 0;
    const y = Math.max(5.5, b.center.y + b.alt + thermal + dip);
    out.set(x, y, z);
  }

  private readonly _p0 = new THREE.Vector3();
  private readonly _p1 = new THREE.Vector3();
  private readonly _p2 = new THREE.Vector3();

  update(dt: number, elapsed: number, focusPos?: THREE.Vector3): void {
    const eps = 0.09;
    const blendStep = clamp(dt * 4.5, 0, 1);
    const maxDistSq = 420 * 420;

    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i];
      if (focusPos && b.center.distanceToSquared(focusPos) > maxDistSq) {
        if (b.group.visible) b.group.visible = false;
        continue;
      }
      if (!b.group.visible) b.group.visible = true;
      this.samplePath(b, elapsed, this._p0);
      this.samplePath(b, elapsed + eps, this._p1);
      this.samplePath(b, elapsed + eps * 2, this._p2);

      const vx0 = (this._p1.x - this._p0.x) / eps;
      const vy0 = (this._p1.y - this._p0.y) / eps;
      const vz0 = (this._p1.z - this._p0.z) / eps;
      const vx1 = (this._p2.x - this._p1.x) / eps;
      const vz1 = (this._p2.z - this._p1.z) / eps;

      const hSpd = Math.hypot(vx0, vz0) || 1;
      const yaw0 = Math.atan2(vx0, vz0);
      const yaw1 = Math.atan2(vx1, vz1);
      let dYaw = yaw1 - yaw0;
      if (dYaw > Math.PI) dYaw -= Math.PI * 2;
      if (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const turnRate = dYaw / eps;

      // Intermittent soaring-and-gliding state machine (3-5 wingbeats interleaved with long thermal glides)
      b.modeTimer -= dt;
      if (b.modeTimer <= 0) {
        const pseudoRnd = Math.abs(Math.sin(elapsed * 3.17 + i * 1.91 + b.flapPhase));
        if (b.mode === 'glide') {
          b.mode = 'flap';
          b.beatClock = 0;
          b.modeTimer = lerp(b.flapMin, b.flapMax, pseudoRnd);
        } else {
          b.mode = 'glide';
          const climbShorten = vy0 > 1.2 ? 0.55 : 1.0;
          b.modeTimer = lerp(b.glideMin, b.glideMax, pseudoRnd) * climbShorten;
        }
      }

      b.flapBlend = lerp(b.flapBlend, b.mode === 'flap' ? 1 : 0, blendStep);
      if (b.flapBlend > 0.01) {
        b.beatClock += dt * b.beatFreq;
      }

      const glideInner = b.glideDihedral + Math.sin(elapsed * 1.35 + b.flapPhase) * 0.032;
      const glideOuter = -0.10 + Math.sin(elapsed * 1.85 + b.flapPhase) * 0.028;

      const phase = b.beatClock * Math.PI * 2;
      const stroke = Math.sin(phase) - 0.22 * Math.sin(phase * 2);
      const flapInner = 0.08 + stroke * 0.54;
      const flapOuter = -0.18 + Math.sin(phase - 0.95) * 0.48;

      const innerAng = lerp(glideInner, flapInner, b.flapBlend);
      const outerAng = lerp(glideOuter, flapOuter, b.flapBlend);

      b.innerL.rotation.z = innerAng;
      b.innerR.rotation.z = -innerAng;
      b.outerL.rotation.z = outerAng;
      b.outerR.rotation.z = -outerAng;
      b.bodyMesh.position.y = -stroke * 0.045 * b.flapBlend;

      b.group.position.copy(this._p0);
      b.group.rotation.y = yaw0;
      b.group.rotation.x = clamp(-Math.atan2(vy0, hSpd), -0.44, 0.36);
      b.group.rotation.z = clamp(-turnRate * 0.58, -0.54, 0.54);
    }
  }
}

// -----------------------------------------------------------------------------
// Realistic Swimming & Breaching Fish Schools (Coastal Bays + Highland Rivers)
// -----------------------------------------------------------------------------

export interface TythonFishRiverPath {
  points: readonly [number, number][];
  width: number;
}

export interface TythonFishBaySpec {
  center: THREE.Vector3;
  radiusX: number;
  radiusZ: number;
  count: number;
}

interface FishAgent {
  root: THREE.Group;
  body: THREE.Mesh;
  tailPivot: THREE.Group;
  schoolIdx: number;
  offsetAlong: number;
  offsetLat: number;
  offsetDepth: number;
  swimPhase: number;
  swimFreq: number;
  leaping: boolean;
  leapT: number;
  leapDur: number;
  leapHeight: number;
  leapDist: number;
  leapStartX: number;
  leapStartZ: number;
  leapDirX: number;
  leapDirZ: number;
  leapWaterY: number;
  lastX: number;
  lastZ: number;
  lastYaw: number;
}

interface FishSchool {
  kind: 'bay' | 'river';
  waypoints: THREE.Vector3[];
  pathT: number;
  speed: number;
  dir: number;
  depthPhase: number;
  depthFreq: number;
  minDepth: number;
  maxDepth: number;
  nextLeapTimer: number;
  fishIndices: number[];
}

interface FishSplash {
  ring: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  dur: number;
}

function buildFishSpeciesGeos(
  dorsalHex: number,
  flankHex: number,
  bellyHex: number,
  finHex: number,
): { body: THREE.BufferGeometry; tail: THREE.BufferGeometry } {
  const dorsalC = new THREE.Color(dorsalHex);
  const flankC = new THREE.Color(flankHex);
  const bellyC = new THREE.Color(bellyHex);
  const finC = new THREE.Color(finHex);
  const eyeC = new THREE.Color(0x101418);

  const bodyParts: THREE.BufferGeometry[] = [];

  // Streamlined fusiform torso (+Z = nose, -Z = caudal peduncle)
  const profile = [
    new THREE.Vector2(0.018, -0.22),
    new THREE.Vector2(0.055, -0.10),
    new THREE.Vector2(0.095, 0.04),
    new THREE.Vector2(0.105, 0.16),
    new THREE.Vector2(0.082, 0.27),
    new THREE.Vector2(0.036, 0.34),
    new THREE.Vector2(0.004, 0.37),
  ];
  const fuselage = new THREE.LatheGeometry(profile, 10);
  fuselage.rotateX(Math.PI * 0.5);
  fuselage.scale(0.46, 1.0, 1.0);
  bodyParts.push(
    prepWildlifePart(fuselage, (_x, y, _z, out) => {
      if (y > 0.01) {
        out.copy(flankC).lerp(dorsalC, smooth01(y / 0.095));
      } else {
        out.copy(flankC).lerp(bellyC, smooth01(-y / 0.095));
      }
    }),
  );

  // Swept dorsal fin
  const dorsal = new THREE.ConeGeometry(0.075, 0.14, 4);
  dorsal.scale(0.18, 1.0, 1.55);
  dorsal.rotateX(-0.42);
  dorsal.translate(0, 0.115, 0.02);
  bodyParts.push(prepWildlifePart(dorsal, (_x, _y, _z, out) => out.copy(finC)));

  // Paired pectoral fins
  for (const s of [-1, 1]) {
    const pec = new THREE.ConeGeometry(0.052, 0.12, 4);
    pec.scale(0.22, 1.0, 0.85);
    pec.rotateZ(s * -1.18);
    pec.rotateY(s * -0.45);
    pec.translate(s * 0.064, -0.025, 0.12);
    bodyParts.push(prepWildlifePart(pec, (_x, _y, _z, out) => out.copy(finC).lerp(bellyC, 0.35)));
  }

  // Dark eyes near snout
  for (const s of [-1, 1]) {
    const eye = new THREE.SphereGeometry(0.014, 5, 4);
    eye.translate(s * 0.034, 0.026, 0.255);
    bodyParts.push(prepWildlifePart(eye, (_x, _y, _z, out) => out.copy(eyeC)));
  }

  // Articulated rear caudal peduncle + forked V-shaped tail fin (pivots at z = 0)
  const tailParts: THREE.BufferGeometry[] = [];
  const ped = new THREE.ConeGeometry(0.034, 0.12, 6);
  ped.rotateX(-Math.PI * 0.5);
  ped.scale(0.45, 1.1, 1.0);
  ped.translate(0, 0, -0.05);
  tailParts.push(prepWildlifePart(ped, (_x, y, _z, out) => out.copy(flankC).lerp(dorsalC, smooth01((y + 0.03) / 0.06))));

  for (const lobe of [-1, 1]) {
    const fin = new THREE.ConeGeometry(0.048, 0.19, 4);
    fin.scale(0.16, 1.0, 0.88);
    fin.rotateX(-Math.PI * 0.5 + lobe * 0.52);
    fin.translate(0, lobe * 0.048, -0.145);
    tailParts.push(prepWildlifePart(fin, (_x, _y, _z, out) => out.copy(finC)));
  }

  return {
    body: mergeGeometries(bodyParts)!,
    tail: mergeGeometries(tailParts)!,
  };
}

/** Realistic swimming and occasionally breaching coastal bay mullet and highland river trout schools on Tython. */
export class TythonFishSchools {
  readonly group = new THREE.Group();
  private fish: FishAgent[] = [];
  private schools: FishSchool[] = [];
  private splashes: FishSplash[] = [];
  private splashCursor = 0;

  constructor(
    bays: readonly TythonFishBaySpec[],
    rivers: readonly TythonFishRiverPath[],
    private heightAt: (x: number, z: number) => number,
    isMobile: boolean,
    rng: () => number,
    private sphereBody?: SphericalBody,
  ) {
    const coastalMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.22,
      metalness: 0.42,
      side: THREE.DoubleSide,
    });
    const riverMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.28,
      metalness: 0.26,
      side: THREE.DoubleSide,
    });

    const coastalGeo = buildFishSpeciesGeos(0x165e76, 0xb8dde8, 0xeef7fa, 0x7cb8c8);
    const riverGeo = buildFishSpeciesGeos(0x475a2b, 0xc2a866, 0xf0e4c8, 0x9b8648);

    // 1. Coastal bay schools (organic looping ribbons strictly over shallow turquoise water)
    const bayLimit = isMobile ? Math.min(4, bays.length) : bays.length;
    const _bDir = new THREE.Vector3();
    const _wpDir = new THREE.Vector3();
    for (let bi = 0; bi < bayLimit; bi++) {
      const b = bays[bi];
      const wps: THREE.Vector3[] = [];
      const steps = 28;
      if (this.sphereBody) {
        const sb = this.sphereBody;
        _bDir.copy(b.center).sub(sb.center).normalize();
        const waterR = sb.oceanRadius > 0 ? sb.oceanRadius : sb.radius;
        for (let s = 0; s < steps; s++) {
          const a = (s / steps) * Math.PI * 2;
          let ox = Math.cos(a) * b.radiusX + Math.sin(a * 2) * b.radiusX * 0.18;
          let oz = Math.sin(a) * b.radiusZ;
          offsetDirOnSphere(sb, _bDir, ox, oz, _wpDir);
          for (let k = 0; k < 5 && sb.surfaceRadiusAt(_wpDir) > waterR - 1.35; k++) {
            ox *= 0.72;
            oz *= 0.72;
            offsetDirOnSphere(sb, _bDir, ox, oz, _wpDir);
          }
          wps.push(_wpDir.clone().multiplyScalar(waterR - 1.2).add(sb.center));
        }
      } else {
        for (let s = 0; s < steps; s++) {
          const a = (s / steps) * Math.PI * 2;
          let wx = b.center.x + Math.cos(a) * b.radiusX + Math.sin(a * 2) * b.radiusX * 0.18;
          let wz = b.center.z + Math.sin(a) * b.radiusZ;
          // Nudge toward bay center if too shallow so fish never clip dry beach sand
          for (let k = 0; k < 5 && this.heightAt(wx, wz) > -1.35; k++) {
            wx = lerp(wx, b.center.x, 0.28);
            wz = lerp(wz, b.center.z, 0.28);
          }
          wps.push(new THREE.Vector3(wx, 0, wz));
        }
      }

      const schoolIdx = this.schools.length;
      const count = isMobile ? Math.max(6, Math.round(b.count * 0.55)) : b.count;
      const fishIndices: number[] = [];

      for (let f = 0; f < count; f++) {
        const root = new THREE.Group();
        root.rotation.order = 'YXZ';
        const body = new THREE.Mesh(coastalGeo.body, coastalMat);
        const tailPivot = new THREE.Group();
        tailPivot.position.set(0, 0, -0.21);
        const tailMesh = new THREE.Mesh(coastalGeo.tail, coastalMat);
        tailPivot.add(tailMesh);
        root.add(body, tailPivot);

        const sc = 0.85 + rng() * 0.65;
        root.scale.setScalar(sc);
        this.group.add(root);

        const idx = this.fish.length;
        fishIndices.push(idx);
        this.fish.push({
          root,
          body,
          tailPivot,
          schoolIdx,
          offsetAlong: (f / count - 0.5) * 0.12 + (rng() - 0.5) * 0.025,
          offsetLat: (rng() - 0.5) * 5.2,
          offsetDepth: (rng() - 0.5) * 0.45,
          swimPhase: rng() * Math.PI * 2,
          swimFreq: 6.2 + rng() * 2.4,
          leaping: false,
          leapT: 0,
          leapDur: 0.85,
          leapHeight: 1.2,
          leapDist: 2.8,
          leapStartX: 0,
          leapStartZ: 0,
          leapDirX: 0,
          leapDirZ: 1,
          leapWaterY: 0,
          lastX: b.center.x,
          lastZ: b.center.z,
          lastYaw: 0,
        });
      }

      this.schools.push({
        kind: 'bay',
        waypoints: wps,
        pathT: rng(),
        speed: 0.011 + rng() * 0.008,
        dir: rng() < 0.5 ? 1 : -1,
        depthPhase: rng() * Math.PI * 2,
        depthFreq: 0.07 + rng() * 0.06,
        minDepth: 0.36,
        maxDepth: 2.15,
        nextLeapTimer: 2.5 + rng() * 5.5,
        fishIndices,
      });
    }

    // 2. Highland river trout schools swimming along TYTHON_RIVERS
    for (let ri = 0; ri < rivers.length; ri++) {
      const rv = rivers[ri];
      if (rv.points.length < 2) continue;
      const curve = new THREE.CatmullRomCurve3(rv.points.map(([x, z]) => new THREE.Vector3(x, 0, z)));
      const sampled = curve.getPoints(36);
      const riverSchools = isMobile ? 1 : 2;
      for (let rs = 0; rs < riverSchools; rs++) {
        const schoolIdx = this.schools.length;
        const count = isMobile ? 6 : 9;
        const fishIndices: number[] = [];

        for (let f = 0; f < count; f++) {
          const root = new THREE.Group();
          root.rotation.order = 'YXZ';
          const body = new THREE.Mesh(riverGeo.body, riverMat);
          const tailPivot = new THREE.Group();
          tailPivot.position.set(0, 0, -0.21);
          const tailMesh = new THREE.Mesh(riverGeo.tail, riverMat);
          tailPivot.add(tailMesh);
          root.add(body, tailPivot);

          const sc = 0.72 + rng() * 0.42;
          root.scale.setScalar(sc);
          this.group.add(root);

          const idx = this.fish.length;
          fishIndices.push(idx);
          this.fish.push({
            root,
            body,
            tailPivot,
            schoolIdx,
            offsetAlong: (f / count - 0.5) * 0.055 + (rng() - 0.5) * 0.012,
            offsetLat: (rng() - 0.5) * Math.min(rv.width * 0.55, 5.0),
            offsetDepth: (rng() - 0.5) * 0.16,
            swimPhase: rng() * Math.PI * 2,
            swimFreq: 7.4 + rng() * 2.2,
            leaping: false,
            leapT: 0,
            leapDur: 0.75,
            leapHeight: 0.95,
            leapDist: 2.2,
            leapStartX: 0,
            leapStartZ: 0,
            leapDirX: 0,
            leapDirZ: 1,
            leapWaterY: 0.4,
            lastX: sampled[0].x,
            lastZ: sampled[0].z,
            lastYaw: 0,
          });
        }

        this.schools.push({
          kind: 'river',
          waypoints: sampled,
          pathT: 0.22 + rs * 0.42 + rng() * 0.12,
          speed: 0.010 + rng() * 0.006,
          dir: rs % 2 === 0 ? 1 : -1,
          depthPhase: rng() * Math.PI * 2,
          depthFreq: 0.11 + rng() * 0.08,
          minDepth: 0.26,
          maxDepth: 0.56,
          nextLeapTimer: 4.0 + rng() * 7.0,
          fishIndices,
        });
      }
    }

    // 3. Pooled expanding white splash rings for breaching silver fish (zero per-frame allocations)
    const ringGeo = new THREE.RingGeometry(0.45, 0.78, 18);
    ringGeo.rotateX(-Math.PI * 0.5);
    const poolSize = isMobile ? 8 : 14;
    for (let i = 0; i < poolSize; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xeaf8ff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(ringGeo, mat);
      ring.visible = false;
      ring.renderOrder = 3;
      this.group.add(ring);
      this.splashes.push({ ring, mat, active: false, age: 0, dur: 1.05 });
    }
  }

  private spawnSplash(x: number, y: number, z: number): void {
    const sp = this.splashes[this.splashCursor];
    this.splashCursor = (this.splashCursor + 1) % this.splashes.length;
    sp.active = true;
    sp.age = 0;
    sp.dur = 1.05;
    sp.ring.position.set(x, y + 0.06, z);
    sp.ring.scale.setScalar(0.32);
    sp.mat.opacity = 0.86;
    sp.ring.visible = true;
  }

  private samplePolyline(
    wps: THREE.Vector3[],
    tNorm: number,
    closed: boolean,
    outPos: THREE.Vector3,
    outTan: THREE.Vector3,
  ): void {
    const n = wps.length;
    if (closed) {
      const u = ((tNorm % 1) + 1) % 1;
      const f = u * n;
      const i0 = Math.floor(f) % n;
      const i1 = (i0 + 1) % n;
      const frac = f - Math.floor(f);
      const p0 = wps[i0];
      const p1 = wps[i1];
      outPos.set(lerp(p0.x, p1.x, frac), 0, lerp(p0.z, p1.z, frac));
      outTan.set(p1.x - p0.x, 0, p1.z - p0.z).normalize();
    } else {
      const u = clamp(tNorm, 0.04, 0.96);
      const f = u * (n - 1);
      const i0 = Math.min(n - 2, Math.floor(f));
      const i1 = i0 + 1;
      const frac = f - i0;
      const p0 = wps[i0];
      const p1 = wps[i1];
      outPos.set(lerp(p0.x, p1.x, frac), 0, lerp(p0.z, p1.z, frac));
      outTan.set(p1.x - p0.x, 0, p1.z - p0.z).normalize();
    }
  }

  private readonly _pos = new THREE.Vector3();
  private readonly _tan = new THREE.Vector3();
  private readonly _sphUp = new THREE.Vector3(0, 1, 0);
  private readonly _sphLat = new THREE.Vector3(1, 0, 0);
  private readonly _sphFwd = new THREE.Vector3(0, 0, 1);
  private readonly _sphWorldUp = new THREE.Vector3(0, 1, 0);

  private samplePolyline3D(
    wps: THREE.Vector3[],
    tNorm: number,
    outPos: THREE.Vector3,
    outTan: THREE.Vector3,
  ): void {
    const n = wps.length;
    const u = ((tNorm % 1) + 1) % 1;
    const f = u * n;
    const i0 = Math.floor(f) % n;
    const i1 = (i0 + 1) % n;
    const frac = f - Math.floor(f);
    const p0 = wps[i0];
    const p1 = wps[i1];
    outPos.lerpVectors(p0, p1, frac);
    outTan.subVectors(p1, p0);
    if (outTan.lengthSq() > 1e-6) outTan.normalize();
  }

  update(dt: number, elapsed: number, focusPos?: THREE.Vector3): void {
    if (this.sphereBody) {
      const sb = this.sphereBody;
      const waterR = sb.oceanRadius > 0 ? sb.oceanRadius : sb.radius;
      const maxFishDistSq = 200 * 200;
      for (let si = 0; si < this.schools.length; si++) {
        const sc = this.schools[si];
        sc.pathT = (((sc.pathT + sc.speed * sc.dir * dt) % 1) + 1) % 1;
        if (focusPos && sc.waypoints.length > 0 && sc.waypoints[0].distanceToSquared(focusPos) > maxFishDistSq) {
          for (let k = 0; k < sc.fishIndices.length; k++) {
            const root = this.fish[sc.fishIndices[k]].root;
            if (root.visible) root.visible = false;
          }
          continue;
        }
        const depthWave = 0.5 + 0.5 * Math.sin(elapsed * sc.depthFreq + sc.depthPhase);
        const schoolDepth = lerp(sc.minDepth, sc.maxDepth, depthWave);
        for (let k = 0; k < sc.fishIndices.length; k++) {
          const fa = this.fish[sc.fishIndices[k]];
          if (!fa.root.visible) fa.root.visible = true;
          const tFish = sc.pathT + fa.offsetAlong * sc.dir;
          this.samplePolyline3D(sc.waypoints, tFish, this._pos, this._tan);
          this._sphFwd.copy(this._tan).multiplyScalar(sc.dir);
          this._sphUp.subVectors(this._pos, sb.center).normalize();
          this._sphFwd.addScaledVector(this._sphUp, -this._sphFwd.dot(this._sphUp));
          if (this._sphFwd.lengthSq() > 1e-6) this._sphFwd.normalize();
          this._sphLat.crossVectors(this._sphFwd, this._sphUp).normalize();

          const drift = Math.sin(elapsed * 0.85 + fa.swimPhase) * 0.75;
          this._pos.addScaledVector(this._sphLat, fa.offsetLat + drift);
          this._sphUp.subVectors(this._pos, sb.center).normalize();
          const bedR = sb.surfaceRadiusAt(this._sphUp);
          const desiredR = waterR - schoolDepth + fa.offsetDepth + Math.sin(elapsed * 1.3 + fa.swimPhase) * 0.08;
          const finR = clamp(desiredR, bedR + 0.25, waterR - 0.22);
          fa.root.position.copy(this._sphUp).multiplyScalar(finR).add(sb.center);
          quatFromUpForward(this._sphUp, this._sphFwd, fa.root.quaternion);

          const tailBeat = Math.sin(elapsed * fa.swimFreq + fa.swimPhase);
          fa.body.rotation.y = tailBeat * 0.11;
          fa.tailPivot.rotation.y = Math.sin(elapsed * fa.swimFreq + fa.swimPhase - 0.95) * 0.44;
        }
      }
      for (let i = 0; i < this.splashes.length; i++) {
        const sp = this.splashes[i];
        if (!sp.active) continue;
        sp.age += dt;
        if (sp.age >= sp.dur) {
          sp.active = false;
          sp.ring.visible = false;
        } else {
          const u = sp.age / sp.dur;
          sp.ring.scale.setScalar(0.32 + u * 2.8);
          sp.mat.opacity = (1 - u) * 0.82;
          sp.ring.quaternion.setFromUnitVectors(this._sphWorldUp, this._sphUp);
        }
      }
      return;
    }

    // Advance schools & schedule occasional breaching leaps
    for (let si = 0; si < this.schools.length; si++) {
      const sc = this.schools[si];
      sc.pathT += sc.speed * sc.dir * dt;
      if (sc.kind === 'bay') {
        sc.pathT = ((sc.pathT % 1) + 1) % 1;
      } else {
        if (sc.pathT > 0.92) {
          sc.pathT = 0.92;
          sc.dir = -1;
        } else if (sc.pathT < 0.08) {
          sc.pathT = 0.08;
          sc.dir = 1;
        }
      }

      const depthWave = 0.5 + 0.5 * Math.sin(elapsed * sc.depthFreq + sc.depthPhase);
      const schoolDepth = lerp(sc.minDepth, sc.maxDepth, depthWave);

      sc.nextLeapTimer -= dt;
      if (sc.nextLeapTimer <= 0) {
        const pseudo = Math.abs(Math.sin(elapsed * 4.31 + si * 2.17));
        sc.nextLeapTimer = sc.kind === 'bay' ? 3.2 + pseudo * 5.8 : 5.5 + pseudo * 7.5;
        if (schoolDepth < 1.35 && sc.fishIndices.length > 0) {
          const pick = sc.fishIndices[Math.floor(pseudo * sc.fishIndices.length) % sc.fishIndices.length];
          const fa = this.fish[pick];
          if (!fa.leaping) {
            fa.leaping = true;
            fa.leapT = 0;
            fa.leapDur = 0.72 + pseudo * 0.34;
            fa.leapHeight = sc.kind === 'bay' ? 0.95 + pseudo * 0.75 : 0.65 + pseudo * 0.45;
            fa.leapDist = sc.kind === 'bay' ? 2.4 + pseudo * 1.4 : 1.7 + pseudo * 0.9;
            fa.leapStartX = fa.lastX;
            fa.leapStartZ = fa.lastZ;
            fa.leapDirX = Math.sin(fa.lastYaw);
            fa.leapDirZ = Math.cos(fa.lastYaw);
            const bed = this.heightAt(fa.lastX, fa.lastZ);
            fa.leapWaterY = sc.kind === 'bay' ? 0 : Math.max(0.18, bed + 0.85);
            this.spawnSplash(fa.leapStartX, fa.leapWaterY, fa.leapStartZ);
          }
        }
      }

      const closed = sc.kind === 'bay';
      for (let k = 0; k < sc.fishIndices.length; k++) {
        const fa = this.fish[sc.fishIndices[k]];

        if (fa.leaping) {
          fa.leapT += dt / fa.leapDur;
          if (fa.leapT >= 1) {
            fa.leaping = false;
            const endX = fa.leapStartX + fa.leapDirX * fa.leapDist;
            const endZ = fa.leapStartZ + fa.leapDirZ * fa.leapDist;
            this.spawnSplash(endX, fa.leapWaterY, endZ);
          } else {
            const u = fa.leapT;
            const lx = fa.leapStartX + fa.leapDirX * fa.leapDist * u;
            const lz = fa.leapStartZ + fa.leapDirZ * fa.leapDist * u;
            const ly = fa.leapWaterY - 0.15 + 4 * fa.leapHeight * u * (1 - u);
            const dy = 4 * fa.leapHeight * (1 - 2 * u) / fa.leapDur;
            const dh = fa.leapDist / fa.leapDur;
            fa.root.position.set(lx, ly, lz);
            fa.root.rotation.y = Math.atan2(fa.leapDirX, fa.leapDirZ);
            fa.root.rotation.x = clamp(-Math.atan2(dy, dh), -0.95, 0.95);
            fa.root.rotation.z = Math.sin(u * Math.PI * 3) * 0.25;
            fa.body.rotation.y = Math.sin(elapsed * 22 + fa.swimPhase) * 0.14;
            fa.tailPivot.rotation.y = Math.sin(elapsed * 22 + fa.swimPhase - 1.1) * 0.58;
            fa.lastX = lx;
            fa.lastZ = lz;
            continue;
          }
        }

        const tFish = sc.pathT + fa.offsetAlong * sc.dir;
        this.samplePolyline(sc.waypoints, tFish, closed, this._pos, this._tan);
        const dirSign = sc.dir;
        const tx = this._tan.x * dirSign;
        const tz = this._tan.z * dirSign;
        const latX = -tz;
        const latZ = tx;

        const drift = Math.sin(elapsed * 0.85 + fa.swimPhase) * 0.75;
        const fx = this._pos.x + latX * (fa.offsetLat + drift);
        const fz = this._pos.z + latZ * (fa.offsetLat + drift);
        const bedH = this.heightAt(fx, fz);
        const waterY = sc.kind === 'bay' ? 0 : Math.max(0.18, bedH + 0.85);
        const desiredY = waterY - schoolDepth + fa.offsetDepth + Math.sin(elapsed * 1.3 + fa.swimPhase) * 0.08;
        const fy = clamp(desiredY, bedH + 0.22, waterY - 0.18);

        const yaw = Math.atan2(tx, tz);
        fa.root.position.set(fx, fy, fz);
        fa.root.rotation.y = yaw;
        fa.root.rotation.x = Math.sin(elapsed * 1.4 + fa.swimPhase) * 0.05;
        fa.root.rotation.z = 0;

        // Sinusoidal S-wave swimming motion (head -> body -> delayed tail whip)
        const sWave = elapsed * fa.swimFreq + fa.swimPhase;
        fa.body.rotation.y = Math.sin(sWave) * 0.11;
        fa.tailPivot.rotation.y = Math.sin(sWave - 1.25) * 0.46;

        fa.lastX = fx;
        fa.lastZ = fz;
        fa.lastYaw = yaw;
      }
    }

    // Update expanding white splash rings
    for (let i = 0; i < this.splashes.length; i++) {
      const sp = this.splashes[i];
      if (!sp.active) continue;
      sp.age += dt;
      if (sp.age >= sp.dur) {
        sp.active = false;
        sp.ring.visible = false;
        continue;
      }
      const u = sp.age / sp.dur;
      const easeOut = 1 - (1 - u) * (1 - u);
      sp.ring.scale.setScalar(0.32 + easeOut * 2.45);
      sp.mat.opacity = (1 - u) * (1 - u) * 0.82;
    }
  }
}

interface StagLegRig {
  upper: THREE.Group;
  lower: THREE.Group;
}

interface StagAgent {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  legFL: StagLegRig;
  legFR: StagLegRig;
  legBL: StagLegRig;
  legBR: StagLegRig;
  neckPivot: THREE.Group;
  pos: THREE.Vector3;
  home: THREE.Vector3;
  yaw: number;
  speed: number;
  state: 'graze' | 'wander' | 'flee';
  timer: number;
  phase: number;
}

interface StagSharedGeos {
  body: THREE.BufferGeometry;
  neckHead: THREE.BufferGeometry;
  antlers: THREE.BufferGeometry;
  upperFront: THREE.BufferGeometry;
  upperBack: THREE.BufferGeometry;
  lowerLeg: THREE.BufferGeometry;
}

function buildStagSharedGeos(): StagSharedGeos {
  const dorsalC = new THREE.Color(0x9a7555);
  const flankC = new THREE.Color(0xc4a27d);
  const bellyC = new THREE.Color(0xe8dac2);
  const noseC = new THREE.Color(0x28221e);
  const hoofC = new THREE.Color(0x221d1a);
  const antlerBaseC = new THREE.Color(0xc2b398);
  const antlerTipC = new THREE.Color(0xece4d4);

  // 1. Sculpted organic torso: rounded barrel chest, slender loin, muscular haunches, short white tail
  const bodyParts: THREE.BufferGeometry[] = [];
  const torsoProfile = [
    new THREE.Vector2(0.01, -0.72),
    new THREE.Vector2(0.18, -0.64),
    new THREE.Vector2(0.29, -0.44),
    new THREE.Vector2(0.25, -0.14),
    new THREE.Vector2(0.27, 0.14),
    new THREE.Vector2(0.31, 0.38),
    new THREE.Vector2(0.22, 0.56),
    new THREE.Vector2(0.02, 0.64),
  ];
  const torso = new THREE.LatheGeometry(torsoProfile, 12);
  torso.rotateX(Math.PI * 0.5);
  torso.scale(0.84, 0.96, 1.0);
  bodyParts.push(
    prepWildlifePart(torso, (_x, y, z, out) => {
      if (z < -0.52 && y > -0.10) {
        out.copy(bellyC); // pale rump patch
      } else if (y > 0.04) {
        out.copy(flankC).lerp(dorsalC, smooth01((y - 0.04) / 0.24));
      } else {
        out.copy(flankC).lerp(bellyC, smooth01(-y / 0.24));
      }
    }),
  );

  // Sculpted shoulder blades & muscular haunches
  for (const s of [-1, 1]) {
    const shoulder = new THREE.SphereGeometry(0.16, 8, 6);
    shoulder.scale(0.68, 1.18, 0.95);
    shoulder.translate(s * 0.17, -0.02, 0.36);
    bodyParts.push(prepWildlifePart(shoulder, (_x, y, _z, out) => out.copy(flankC).lerp(dorsalC, smooth01((y + 0.12) / 0.26))));

    const haunch = new THREE.SphereGeometry(0.18, 8, 6);
    haunch.scale(0.72, 1.24, 1.05);
    haunch.translate(s * 0.17, -0.03, -0.42);
    bodyParts.push(prepWildlifePart(haunch, (_x, y, _z, out) => out.copy(flankC).lerp(dorsalC, smooth01((y + 0.12) / 0.28))));
  }

  // Short tapered deer tail
  const tail = new THREE.ConeGeometry(0.065, 0.24, 6);
  tail.rotateX(-Math.PI * 0.72);
  tail.translate(0, 0.04, -0.70);
  bodyParts.push(prepWildlifePart(tail, (_x, y, _z, out) => out.copy(y > 0.05 ? dorsalC : bellyC)));

  // 2. Graceful S-curved neck + sculpted cranium + tapered muzzle + alert cupped ears
  const nhParts: THREE.BufferGeometry[] = [];
  const neckLo = new THREE.CylinderGeometry(0.115, 0.175, 0.38, 8);
  neckLo.rotateX(0.34);
  neckLo.translate(0, 0.16, 0.07);
  nhParts.push(prepWildlifePart(neckLo, (_x, _y, z, out) => out.copy(z > 0.08 ? bellyC.clone().lerp(flankC, 0.45) : dorsalC)));

  const neckHi = new THREE.CylinderGeometry(0.088, 0.118, 0.34, 8);
  neckHi.rotateX(0.12);
  neckHi.translate(0, 0.44, 0.15);
  nhParts.push(prepWildlifePart(neckHi, (_x, _y, z, out) => out.copy(z > 0.17 ? flankC : dorsalC)));

  const skull = new THREE.SphereGeometry(0.115, 8, 6);
  skull.scale(0.86, 0.88, 1.18);
  skull.translate(0, 0.62, 0.22);
  nhParts.push(prepWildlifePart(skull, (_x, y, _z, out) => out.copy(flankC).lerp(dorsalC, smooth01((y - 0.56) / 0.12))));

  const muzzle = new THREE.CylinderGeometry(0.044, 0.082, 0.24, 8);
  muzzle.rotateX(Math.PI * 0.5 + 0.18);
  muzzle.translate(0, 0.575, 0.37);
  nhParts.push(
    prepWildlifePart(muzzle, (_x, _y, z, out) => {
      out.copy(z > 0.45 ? noseC : flankC);
    }),
  );

  for (const s of [-1, 1]) {
    // Cupped alert leaf-shaped ears
    const ear = new THREE.SphereGeometry(0.068, 6, 5);
    ear.scale(0.32, 1.55, 0.62);
    ear.rotateZ(s * -0.58);
    ear.rotateX(-0.22);
    ear.translate(s * 0.115, 0.72, 0.15);
    nhParts.push(prepWildlifePart(ear, (_x, _y, z, out) => out.copy(z > 0.155 ? bellyC : dorsalC)));

    const eye = new THREE.SphereGeometry(0.018, 5, 4);
    eye.translate(s * 0.084, 0.635, 0.275);
    nhParts.push(prepWildlifePart(eye, (_x, _y, _z, out) => out.copy(noseC)));
  }

  // 3. Branched multi-tine antlers (curved main beam + brow tine + trez tine + forked royal crown)
  const antParts: THREE.BufferGeometry[] = [];
  const addTine = (
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    r0: number,
    r1: number,
  ) => {
    const dir = p1.clone().sub(p0);
    const len = dir.length();
    const g = new THREE.CylinderGeometry(r1, r0, len, 5);
    g.translate(0, len * 0.5, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    g.applyQuaternion(q);
    g.translate(p0.x, p0.y, p0.z);
    antParts.push(
      prepWildlifePart(g, (_x, y, _z, out) => {
        out.copy(antlerBaseC).lerp(antlerTipC, smooth01((y - 0.72) / 0.56));
      }),
    );
  };

  for (const s of [-1, 1]) {
    const b0 = new THREE.Vector3(s * 0.055, 0.70, 0.18);
    const b1 = new THREE.Vector3(s * 0.17, 0.90, 0.11);
    const b2 = new THREE.Vector3(s * 0.30, 1.12, 0.07);
    const b3 = new THREE.Vector3(s * 0.35, 1.29, 0.16);
    addTine(b0, b1, 0.024, 0.02);
    addTine(b1, b2, 0.02, 0.016);
    addTine(b2, b3, 0.016, 0.006);
    // Brow tine forward
    addTine(b0.clone().lerp(b1, 0.42), new THREE.Vector3(s * 0.15, 0.89, 0.31), 0.015, 0.005);
    // Trez tine mid-beam
    addTine(b1.clone().lerp(b2, 0.52), new THREE.Vector3(s * 0.34, 1.13, 0.24), 0.014, 0.005);
    // Rear royal fork tine
    addTine(b2.clone().lerp(b3, 0.35), new THREE.Vector3(s * 0.42, 1.26, -0.02), 0.013, 0.005);
  }

  // 4. Articulated slender upper and lower legs + dark keratin hooves
  const uFront = new THREE.CylinderGeometry(0.052, 0.076, 0.42, 7);
  uFront.translate(0, -0.20, 0);
  const upperFront = prepWildlifePart(uFront, (_x, y, _z, out) => out.copy(flankC).lerp(dorsalC, smooth01((y + 0.35) / 0.35)));

  const uBack = new THREE.CylinderGeometry(0.056, 0.092, 0.44, 7);
  uBack.rotateX(-0.14);
  uBack.translate(0, -0.20, -0.02);
  const upperBack = prepWildlifePart(uBack, (_x, y, _z, out) => out.copy(flankC).lerp(dorsalC, smooth01((y + 0.35) / 0.35)));

  const lowParts: THREE.BufferGeometry[] = [];
  const cannon = new THREE.CylinderGeometry(0.030, 0.044, 0.40, 7);
  cannon.translate(0, -0.20, 0);
  lowParts.push(prepWildlifePart(cannon, (_x, y, _z, out) => out.copy(bellyC).lerp(flankC, smooth01((y + 0.36) / 0.32))));

  const hoof = new THREE.CylinderGeometry(0.036, 0.044, 0.08, 6);
  hoof.translate(0, -0.43, 0.01);
  lowParts.push(prepWildlifePart(hoof, (_x, _y, _z, out) => out.copy(hoofC)));

  return {
    body: mergeGeometries(bodyParts)!,
    neckHead: mergeGeometries(nhParts)!,
    antlers: mergeGeometries(antParts)!,
    upperFront,
    upperBack,
    lowerLeg: mergeGeometries(lowParts)!,
  };
}

/** Articulated sculpted Tythonian Stags and does grazing peacefully in meadows and bounding away from Mace or low ships. */
export class TythonStagHerd {
  readonly group = new THREE.Group();
  private stags: StagAgent[] = [];

  private readonly _sUp = new THREE.Vector3(0, 1, 0);
  private readonly _sEast = new THREE.Vector3(1, 0, 0);
  private readonly _sNorth = new THREE.Vector3(0, 0, -1);
  private readonly _sFwd = new THREE.Vector3(0, 0, 1);
  private readonly _sTmp = new THREE.Vector3();

  constructor(
    spawns: THREE.Vector3[],
    private heightAt: (x: number, z: number) => number,
    rng: () => number,
    private sphereBody?: SphericalBody,
  ) {
    const geos = buildStagSharedGeos();
    const coatMats = [
      new THREE.MeshStandardMaterial({ color: 0xb48a64, vertexColors: true, roughness: 0.84, metalness: 0.03 }), // Warm chestnut
      new THREE.MeshStandardMaterial({ color: 0xc9a47e, vertexColors: true, roughness: 0.86, metalness: 0.02 }), // Golden woodland fawn
      new THREE.MeshStandardMaterial({ color: 0x8e6b4e, vertexColors: true, roughness: 0.85, metalness: 0.03 }), // Deep highland stag
    ];
    const antlerMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.62,
      metalness: 0.05,
    });

    const makeLeg = (upperGeo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): StagLegRig => {
      const upper = new THREE.Group();
      upper.position.set(x, y, z);
      upper.add(new THREE.Mesh(upperGeo, mat));
      const lower = new THREE.Group();
      lower.position.set(0, -0.39, 0);
      lower.add(new THREE.Mesh(geos.lowerLeg, mat));
      upper.add(lower);
      return { upper, lower };
    };

    for (let i = 0; i < spawns.length; i++) {
      const g = new THREE.Group();
      const bodyPivot = new THREE.Group();
      const mat = coatMats[i % coatMats.length];

      const body = new THREE.Mesh(geos.body, mat);
      body.position.y = 0.98;

      const legFL = makeLeg(geos.upperFront, mat, 0.16, 0.84, 0.38);
      const legFR = makeLeg(geos.upperFront, mat, -0.16, 0.84, 0.38);
      const legBL = makeLeg(geos.upperBack, mat, 0.16, 0.86, -0.44);
      const legBR = makeLeg(geos.upperBack, mat, -0.16, 0.86, -0.44);

      const neckPivot = new THREE.Group();
      neckPivot.position.set(0, 1.06, 0.44);
      neckPivot.add(new THREE.Mesh(geos.neckHead, mat));
      // 3 out of 4 herd members are antlered stags; 1 in 4 is a graceful doe
      if (i % 4 !== 3) {
        neckPivot.add(new THREE.Mesh(geos.antlers, antlerMat));
      }

      bodyPivot.add(body, legFL.upper, legFR.upper, legBL.upper, legBR.upper, neckPivot);
      g.add(bodyPivot);

      const sc = 0.88 + rng() * 0.28;
      g.scale.setScalar(sc);
      const sp = spawns[i].clone();
      const yaw0 = rng() * Math.PI * 2;
      if (this.sphereBody) {
        const sb = this.sphereBody;
        this._sUp.subVectors(sp, sb.center).normalize();
        const sr = Math.max(sb.oceanRadius + 1.6, sb.surfaceRadiusAt(this._sUp));
        sp.copy(this._sUp).multiplyScalar(sr).add(sb.center);
        g.position.copy(sp);
        surfaceBasis(this._sUp, this._sEast, this._sNorth);
        this._sFwd
          .set(
            -this._sNorth.x * Math.cos(yaw0) + this._sEast.x * Math.sin(yaw0),
            -this._sNorth.y * Math.cos(yaw0) + this._sEast.y * Math.sin(yaw0),
            -this._sNorth.z * Math.cos(yaw0) + this._sEast.z * Math.sin(yaw0),
          )
          .normalize();
        quatFromUpForward(this._sUp, this._sFwd, g.quaternion);
      } else {
        sp.y = this.heightAt(sp.x, sp.z);
        g.position.copy(sp);
      }
      this.group.add(g);

      this.stags.push({
        group: g,
        bodyPivot,
        legFL,
        legFR,
        legBL,
        legBR,
        neckPivot,
        pos: sp.clone(),
        home: sp.clone(),
        yaw: yaw0,
        speed: 0,
        state: 'graze',
        timer: 2 + rng() * 4,
        phase: rng() * Math.PI * 2,
      });
    }
  }

  update(dt: number, elapsed: number, threatPos: THREE.Vector3, threatRadius = 24): void {
    const smoothK = clamp(dt * 5.5, 0, 1);
    for (let i = 0; i < this.stags.length; i++) {
      const s = this.stags[i];
      if (this.sphereBody) {
        if (s.pos.distanceToSquared(threatPos) > 240 * 240) {
          if (s.group.visible) s.group.visible = false;
          continue;
        }
        if (!s.group.visible) s.group.visible = true;
        const sb = this.sphereBody;
        this._sUp.subVectors(s.pos, sb.center).normalize();
        surfaceBasis(this._sUp, this._sEast, this._sNorth);
        const dSq3 = s.pos.distanceToSquared(threatPos);
        const fleeR = threatRadius;
        if (dSq3 < fleeR * fleeR) {
          s.state = 'flee';
          s.timer = 2.6;
          this._sTmp.subVectors(s.pos, threatPos);
          this._sTmp.addScaledVector(this._sUp, -this._sTmp.dot(this._sUp));
          if (this._sTmp.lengthSq() > 1e-4) {
            this._sTmp.normalize();
            s.yaw = Math.atan2(this._sTmp.dot(this._sEast), -this._sTmp.dot(this._sNorth));
          }
        }
        s.timer -= dt;
        if (s.timer <= 0) {
          if (s.state === 'flee' || s.state === 'wander') {
            s.state = 'graze';
            s.timer = 3.0 + (i % 4) * 1.2;
          } else {
            s.state = 'wander';
            s.timer = 3.5 + (i % 3) * 1.1;
            this._sTmp.subVectors(s.home, s.pos);
            this._sTmp.addScaledVector(this._sUp, -this._sTmp.dot(this._sUp));
            if (this._sTmp.length() > 48) {
              this._sTmp.normalize();
              s.yaw = Math.atan2(this._sTmp.dot(this._sEast), -this._sTmp.dot(this._sNorth));
            } else {
              s.yaw += Math.sin(elapsed + i) * 1.2;
            }
          }
        }

        const targetSpd = s.state === 'flee' ? 9.5 : s.state === 'wander' ? 2.6 : 0;
        s.speed = lerp(s.speed, targetSpd, clamp(dt * 4, 0, 1));
        const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
        this._sFwd
          .set(
            -this._sNorth.x * cy + this._sEast.x * sy,
            -this._sNorth.y * cy + this._sEast.y * sy,
            -this._sNorth.z * cy + this._sEast.z * sy,
          )
          .normalize();
        if (s.speed > 0.1) {
          this._sTmp.copy(s.pos).addScaledVector(this._sFwd, s.speed * dt);
          const nDir = this._sTmp.sub(sb.center).normalize();
          const nSurfR = sb.surfaceRadiusAt(nDir);
          if (nSurfR > sb.oceanRadius + 1.8) {
            this._sUp.copy(nDir);
            s.pos.copy(this._sUp).multiplyScalar(nSurfR).add(sb.center);
          } else {
            s.yaw += Math.PI * 0.75;
          }
        }
        s.group.position.copy(s.pos);
        quatFromUpForward(this._sUp, this._sFwd, s.group.quaternion);
      } else {
        const dx = s.pos.x - threatPos.x;
        const dz = s.pos.z - threatPos.z;
        const dSq = dx * dx + dz * dz;
        const fleeR = threatRadius;

        if (dSq < fleeR * fleeR && Math.abs(threatPos.y - s.pos.y) < 55) {
          s.state = 'flee';
          s.timer = 2.6;
          s.yaw = Math.atan2(dx, dz);
        }

        s.timer -= dt;
        if (s.timer <= 0) {
          if (s.state === 'flee' || s.state === 'wander') {
            s.state = 'graze';
            s.timer = 3.0 + (i % 4) * 1.2;
          } else {
            s.state = 'wander';
            s.timer = 3.5 + (i % 3) * 1.1;
            const hx = s.home.x - s.pos.x;
            const hz = s.home.z - s.pos.z;
            s.yaw = Math.hypot(hx, hz) > 48 ? Math.atan2(hx, hz) : s.yaw + Math.sin(elapsed + i) * 1.2;
          }
        }

        const targetSpd = s.state === 'flee' ? 9.5 : s.state === 'wander' ? 2.6 : 0;
        s.speed = lerp(s.speed, targetSpd, clamp(dt * 4, 0, 1));

        if (s.speed > 0.1) {
          const nx = s.pos.x + Math.sin(s.yaw) * s.speed * dt;
          const nz = s.pos.z + Math.cos(s.yaw) * s.speed * dt;
          const nh = this.heightAt(nx, nz);
          if (nh > 1.8) {
            s.pos.x = nx;
            s.pos.z = nz;
            s.pos.y = nh;
          } else {
            s.yaw += Math.PI * 0.75;
          }
        }

        s.group.position.copy(s.pos);
        s.group.rotation.y = s.yaw;
      }

      const isMoving = s.speed > 0.2;
      const isFlee = s.state === 'flee';
      const gaitFreq = isFlee ? 13.5 : 6.2;
      const gaitAmp = isFlee ? 0.68 : 0.34;
      const ph = elapsed * gaitFreq + s.phase;

      if (isMoving) {
        const frontL = Math.sin(ph) * gaitAmp;
        const frontR = Math.sin(ph + (isFlee ? 0.45 : Math.PI)) * gaitAmp;
        const backL = Math.sin(ph + Math.PI) * gaitAmp;
        const backR = Math.sin(ph + (isFlee ? Math.PI + 0.45 : 0)) * gaitAmp;

        s.legFL.upper.rotation.x = frontL;
        s.legFR.upper.rotation.x = frontR;
        s.legBL.upper.rotation.x = backL;
        s.legBR.upper.rotation.x = backR;

        // Articulated knee/hock flexion during swing phase
        s.legFL.lower.rotation.x = Math.max(0, -Math.cos(ph)) * (isFlee ? 0.85 : 0.42);
        s.legFR.lower.rotation.x = Math.max(0, -Math.cos(ph + (isFlee ? 0.45 : Math.PI))) * (isFlee ? 0.85 : 0.42);
        s.legBL.lower.rotation.x = -Math.max(0, Math.cos(ph + Math.PI)) * (isFlee ? 0.58 : 0.28);
        s.legBR.lower.rotation.x = -Math.max(0, Math.cos(ph + (isFlee ? Math.PI + 0.45 : 0))) * (isFlee ? 0.58 : 0.28);

        // Graceful bounding vertical hop & slight spine pitch while fleeing
        s.bodyPivot.position.y = isFlee ? Math.max(0, Math.sin(ph)) * 0.22 : Math.abs(Math.sin(ph)) * 0.03;
        s.bodyPivot.rotation.x = isFlee ? Math.cos(ph) * 0.09 : 0;
      } else {
        s.legFL.upper.rotation.x = lerp(s.legFL.upper.rotation.x, 0, smoothK);
        s.legFR.upper.rotation.x = lerp(s.legFR.upper.rotation.x, 0, smoothK);
        s.legBL.upper.rotation.x = lerp(s.legBL.upper.rotation.x, 0, smoothK);
        s.legBR.upper.rotation.x = lerp(s.legBR.upper.rotation.x, 0, smoothK);
        s.legFL.lower.rotation.x = lerp(s.legFL.lower.rotation.x, 0, smoothK);
        s.legFR.lower.rotation.x = lerp(s.legFR.lower.rotation.x, 0, smoothK);
        s.legBL.lower.rotation.x = lerp(s.legBL.lower.rotation.x, 0, smoothK);
        s.legBR.lower.rotation.x = lerp(s.legBR.lower.rotation.x, 0, smoothK);
        s.bodyPivot.position.y = lerp(s.bodyPivot.position.y, 0, smoothK);
        s.bodyPivot.rotation.x = lerp(s.bodyPivot.rotation.x, 0, smoothK);
      }

      const targetNeckPitch = s.state === 'graze' ? 0.86 + Math.sin(elapsed * 2.1 + s.phase) * 0.07 : isFlee ? -0.14 : -0.04;
      const targetNeckYaw = s.state === 'graze' ? Math.sin(elapsed * 0.65 + s.phase) * 0.14 : Math.sin(elapsed * 1.1 + s.phase) * 0.08;
      s.neckPivot.rotation.x = lerp(s.neckPivot.rotation.x, targetNeckPitch, smoothK);
      s.neckPivot.rotation.y = lerp(s.neckPivot.rotation.y, targetNeckYaw, smoothK);
    }
  }
}

const _djjQ = new THREE.Quaternion();
const _djjQ2 = new THREE.Quaternion();
const _djjQ3 = new THREE.Quaternion();
const _djjM = new THREE.Matrix4();
const _djjE = new THREE.Euler();
const _djjId = new THREE.Quaternion();
/** Shoulder-line pivot of the long Sith cloak (normalized rest body space). */
const DJJ_CAPE_PIVOT = new THREE.Vector3(-0.02, 1.62, 0.02);
/** Hood hinge behind the neck (normalized rest body space) & thrown-back pose. */
const DJJ_HOOD_REST = new THREE.Vector3(-0.035, 1.74, -0.06);
const DJJ_HOOD_BACK = new THREE.Vector3(-0.035, 1.6, -0.2);

/**
 * Darth Jar Jar - The Shadow Master (Act IV Final Boss):
 * - Mixamo-rigged `assets/campaign/darth_jar_jar.glb` calibrated to ~2.04m Gungan height facing +Z
 * - Flowing obsidian Sith robe mantle & articulated Sith cowl/hood (`revealHood(true/false)`)
 * - Glowing sulfur-yellow Sith eyes mounted to `mixamorig:Head_29`
 * - Blazing double-bladed crimson Sith lightsaber mounted to `mixamorig:RightHand_34`
 * - Agile drunken-master Sith procedural bone animations for For-Honor 3-direction boss duels
 */
export class DarthJarJarSkin {
  readonly group = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private model: THREE.Object3D | null = null;
  private fallbackMesh = new THREE.Group();

  // Mixamo bones
  private hips: THREE.Bone | null = null;
  private spine: THREE.Bone | null = null;
  private spine1: THREE.Bone | null = null;
  private spine2: THREE.Bone | null = null;
  private neck: THREE.Bone | null = null;
  private head: THREE.Bone | null = null;
  private lShoulder: THREE.Bone | null = null;
  private lArm: THREE.Bone | null = null;
  private lForeArm: THREE.Bone | null = null;
  private lHand: THREE.Bone | null = null;
  private rShoulder: THREE.Bone | null = null;
  private rArm: THREE.Bone | null = null;
  private rForeArm: THREE.Bone | null = null;
  private rHand: THREE.Bone | null = null;
  private lUpLeg: THREE.Bone | null = null;
  private lLeg: THREE.Bone | null = null;
  private lFoot: THREE.Bone | null = null;
  private rUpLeg: THREE.Bone | null = null;
  private rLeg: THREE.Bone | null = null;
  private rFoot: THREE.Bone | null = null;
  private controlledBones: THREE.Bone[] = [];
  private restQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private prevQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private lastOutQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private hasPoseSnap = false;
  private blendT = 0;
  private blendDur = 0.14;
  private lastKneeling = false;
  boundBoneCount = 0;

  // Sith robes, hood, double-bladed crimson saber & left-hand lightning emitter
  // capeGroup = rigid shoulder mantle + collar (spine2-mounted); capeHang = long flowing cloak
  // pivoting at the shoulder line (spine2-mounted, partially gravity-stabilized each frame).
  private capeGroup = new THREE.Group();
  private capeHang = new THREE.Group();
  private hoodPivot = new THREE.Group();
  private capeMount: THREE.Group | null = null;
  private spine2RestRelQ = new THREE.Quaternion();
  private saberGroup = new THREE.Group();
  private saberBlades = new THREE.Group();
  private leftHandAnchor = new THREE.Object3D();
  private eyeHolder = new THREE.Group();
  private hitRecoil = 0;
  private hitSweepX = 0;
  private hitSweepY = 0;
  private hitSweepZ = -1;
  private hitArc = '';
  private deathDirSet = false;
  private deathSweepX = 0;
  private deathSweepY = 0;
  private deathSweepZ = -1;
  private deathArc = '';
  private deadW = 0;
  private lastState: CharPoseState = 'idle';
  private stateT = 0;
  private walkW = 0;
  private stridePhase = 0;
  private capeBillow = 0;

  private hoodRevealTarget = 0; // 0 = hooded cowl, 1 = thrown back revealing Gungan face & ears
  private hoodReveal = 0;
  private saberIgnited = false;
  private bladeExt = 0;
  private kneeling = false;
  private ready = false;

  constructor(isMobile = false) {
    this.group.add(this.bodyPivot);

    // Lightweight immediate obsidian silhouette fallback while GLB loads
    const obsMat = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x101016, roughness: 0.72, metalness: 0.22 }), 'jediCloth');
    const trimMat = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x5c0e18, roughness: 0.55, metalness: 0.35 }), 'jediCloth');
    const fbTorso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.36, 1.32, 10), obsMat);
    fbTorso.position.y = 0.96;
    const fbHead = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), trimMat);
    fbHead.position.y = 1.82;
    this.fallbackMesh.add(fbTorso, fbHead);
    this.bodyPivot.add(this.fallbackMesh);

    this.leftHandAnchor.position.set(0.38, 1.32, 0.36);
    this.bodyPivot.add(this.leftHandAnchor);

    this.buildSithRobesAndHood();
    this.buildDoubleCrimsonSaber();
    this.saberGroup.position.set(-0.42, 1.18, 0.38);
    this.bodyPivot.add(this.saberGroup);

    void this.initAsync(isMobile);
  }

  private buildSithRobesAndHood(): void {
    const robeMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x0d0c12,
        roughness: 0.82,
        metalness: 0.14,
        side: THREE.DoubleSide,
      }),
      'jediCloth',
      { repeatX: 2, repeatY: 2 },
    );
    const crimsonTrim = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x6e0e1c,
        roughness: 0.52,
        metalness: 0.32,
        side: THREE.DoubleSide,
      }),
      'jediCloth',
    );

    // Rest-pose body-space landmarks measured from the normalized 2.04m GLB (hips at 0,1.06,0):
    // torso x -0.23..0.18 / z -0.08..0.16 / y 1.16..1.65, neck (-0.02,1.63,0.04),
    // shoulders y 1.60, head mesh y 1.60..2.04 / z -0.07..0.27 (snout), ears hang to y 1.26.
    const outerCape = new THREE.Mesh(
      new THREE.CylinderGeometry(0.235, 0.62, 1.56, 16, 1, true, Math.PI * 0.28, Math.PI * 1.44),
      robeMat,
    );
    outerCape.scale.set(1, 1, 0.82);
    const innerLin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.225, 0.6, 1.52, 14, 1, true, Math.PI * 0.31, Math.PI * 1.38),
      crimsonTrim,
    );
    innerLin.scale.set(1, 1, 0.8);
    // Long cloak hangs from a shoulder-line pivot so sway never tears it off the shoulders
    this.capeHang.position.copy(DJJ_CAPE_PIVOT);
    outerCape.position.set(0, 0.86 - DJJ_CAPE_PIVOT.y, -0.035);
    innerLin.position.set(0, 0.86 - DJJ_CAPE_PIVOT.y - 0.01, -0.03);
    this.capeHang.add(outerCape, innerLin);

    const shoulderMantle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.165, 0.42, 0.36, 16, 1, true),
      robeMat,
    );
    shoulderMantle.scale.set(1, 1, 0.74);
    shoulderMantle.position.set(-0.02, 1.53, 0.03);

    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(0.152, 0.042, 6, 20).rotateX(Math.PI * 0.5),
      crimsonTrim,
    );
    collar.scale.set(1, 1, 0.86);
    collar.position.set(-0.02, 1.665, 0.03);

    this.capeGroup.add(shoulderMantle, collar, this.capeHang);
    this.bodyPivot.add(this.capeGroup);

    // Dark Sith cowl/hood hinged behind the neck so revealHood(true) throws it cleanly back!
    // Face opening (+Z) left open so the glowing Sith eyes read from the front.
    this.hoodPivot.position.copy(DJJ_HOOD_REST);
    const cowlDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 16, 10, Math.PI * 0.5 + 0.95, Math.PI * 2 - 1.9, 0, Math.PI * 0.64),
      robeMat,
    );
    cowlDome.position.set(0, 0.12, 0.11);
    cowlDome.scale.set(0.9, 0.97, 1.08);

    const cowlBrim = new THREE.Mesh(
      new THREE.TorusGeometry(0.2, 0.03, 6, 18, Math.PI * 1.1),
      crimsonTrim,
    );
    cowlBrim.position.set(0, 0.1, 0.33);
    cowlBrim.rotation.z = -Math.PI * 0.05;

    this.hoodPivot.add(cowlDome, cowlBrim);
    this.bodyPivot.add(this.hoodPivot);
  }

  private buildDoubleCrimsonSaber(): void {
    const hiltMat = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x1a1c22, roughness: 0.28, metalness: 0.88 }), 'imperialDarkSteel');
    const accentMat = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x8a1622, roughness: 0.34, metalness: 0.72 }), 'agedBronze');

    const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.56, 10), hiltMat);
    const ringTop = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.008, 6, 12).rotateX(Math.PI * 0.5), accentMat);
    ringTop.position.y = 0.24;
    const ringBot = ringTop.clone();
    ringBot.position.y = -0.24;
    const gripBand = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.12, 10), accentMat);
    this.saberGroup.add(staff, ringTop, ringBot, gripBand);

    const bladeTop = buildCrimsonBlade(1.08);
    bladeTop.position.y = 0.22;
    const bladeBot = buildCrimsonBlade(1.08);
    bladeBot.rotation.z = Math.PI;
    bladeBot.position.y = -0.22;
    this.saberBlades.add(bladeTop, bladeBot);
    this.saberBlades.scale.set(1, 0.001, 1);
    this.saberBlades.visible = false;
    this.saberGroup.add(this.saberBlades);
  }

  private async initAsync(isMobile: boolean): Promise<void> {
    const src = await loadDarthJarJarSource(isMobile);
    if (!src) return;

    const cloned = SkeletonUtils.clone(src.scene);
    cloned.scale.setScalar(src.scale);
    cloned.rotation.y = src.yawFix;
    cloned.position.copy(src.offset);
    protectCustomShaderObject(cloned);
    this.model = cloned;
    this.bodyPivot.add(cloned);
    this.fallbackMesh.visible = false;

    const byBase = new Map<string, THREE.Bone>();
    cloned.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return;
      const base = cleanMixamoName(o.name);
      if (!byBase.has(base)) byBase.set(base, o as THREE.Bone);
    });

    this.hips = byBase.get('Hips') ?? null;
    this.spine = byBase.get('Spine') ?? null;
    this.spine1 = byBase.get('Spine1') ?? null;
    this.spine2 = byBase.get('Spine2') ?? null;
    this.neck = byBase.get('Neck') ?? null;
    this.head = byBase.get('Head') ?? null;
    this.lShoulder = byBase.get('LeftShoulder') ?? null;
    this.lArm = byBase.get('LeftArm') ?? null;
    this.lForeArm = byBase.get('LeftForeArm') ?? null;
    this.lHand = byBase.get('LeftHand') ?? null;
    this.rShoulder = byBase.get('RightShoulder') ?? null;
    this.rArm = byBase.get('RightArm') ?? null;
    this.rForeArm = byBase.get('RightForeArm') ?? null;
    this.rHand = byBase.get('RightHand') ?? null;
    this.lUpLeg = byBase.get('LeftUpLeg') ?? null;
    this.lLeg = byBase.get('LeftLeg') ?? null;
    this.lFoot = byBase.get('LeftFoot') ?? null;
    this.rUpLeg = byBase.get('RightUpLeg') ?? null;
    this.rLeg = byBase.get('RightLeg') ?? null;
    this.rFoot = byBase.get('RightFoot') ?? null;

    this.controlledBones = [];
    for (const b of [
      this.hips,
      this.spine,
      this.spine1,
      this.spine2,
      this.neck,
      this.head,
      this.lShoulder,
      this.lArm,
      this.lForeArm,
      this.lHand,
      this.rShoulder,
      this.rArm,
      this.rForeArm,
      this.rHand,
      this.lUpLeg,
      this.lLeg,
      this.lFoot,
      this.rUpLeg,
      this.rLeg,
      this.rFoot,
    ]) {
      if (b) {
        this.controlledBones.push(b);
        this.restQuats.set(b, b.quaternion.clone());
        this.prevQuats.set(b, b.quaternion.clone());
        this.lastOutQuats.set(b, b.quaternion.clone());
      }
    }
    this.boundBoneCount = this.controlledBones.length;

    cloned.updateMatrixWorld(true);
    this.bodyPivot.updateMatrixWorld(true);

    // Rest-pose bone mounting: every accessory is authored in normalized body space (feet at 0,
    // facing +Z) and re-expressed in its bone's local frame, so it sits flush at rest and then
    // rides the skeleton exactly through idle / walk / leap / duel poses.
    const spineMountBone = this.spine2 ?? this.spine1 ?? this.spine;
    if (spineMountBone) {
      this.capeMount = this.mountAtRest(spineMountBone, this.capeGroup);
      this.spine2RestRelQ.copy(this.boneRelQuat(spineMountBone, new THREE.Quaternion()));
    }
    const hoodBone = this.head ?? this.neck;
    if (hoodBone) this.mountAtRest(hoodBone, this.hoodPivot);

    // Glowing sulfur-yellow Sith eyes on the Gungan eyestalk tips (head mesh landmarks), zero dynamic lights
    {
      this.eyeHolder.name = 'DarthJarJarSithEyes';
      const coreMat = new THREE.MeshBasicMaterial({ color: 0xffe624 });
      const rimMat = new THREE.MeshBasicMaterial({
        color: 0xff5410,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const eyeCoreGeo = new THREE.SphereGeometry(0.02, 10, 8);
      const eyeRimGeo = new THREE.SphereGeometry(0.031, 10, 8);
      for (const ex of [-0.1, 0.009]) {
        const core = new THREE.Mesh(eyeCoreGeo, coreMat);
        core.position.set(ex, 1.99, 0.104);
        const rim = new THREE.Mesh(eyeRimGeo, rimMat);
        rim.position.copy(core.position);
        this.eyeHolder.add(core, rim);
      }
      if (this.head) this.mountAtRest(this.head, this.eyeHolder);
      else this.bodyPivot.add(this.eyeHolder);
    }

    // Double-bladed crimson staff gripped across the right palm (rest palm ~(-0.28,0.91,0.07)),
    // staff axis pointing forward (+Z) so attack swings sweep the blades through the guard lanes
    if (this.rHand) {
      this.bodyPivot.remove(this.saberGroup);
      this.saberGroup.scale.setScalar(1);
      this.saberGroup.position.set(-0.282, 0.915, 0.07);
      this.saberGroup.rotation.set(Math.PI * 0.5, 0, 0);
      this.mountAtRest(this.rHand, this.saberGroup);
    }

    if (this.lHand) {
      this.bodyPivot.remove(this.leftHandAnchor);
      this.leftHandAnchor.position.set(0.3, 0.915, 0.075);
      this.mountAtRest(this.lHand, this.leftHandAnchor);
    }

    this.ready = true;
  }

  /** Bone world rotation expressed relative to bodyPivot. */
  private boneRelQuat(bone: THREE.Object3D, out: THREE.Quaternion): THREE.Quaternion {
    bone.getWorldQuaternion(out);
    this.bodyPivot.getWorldQuaternion(_djjQ);
    return out.premultiply(_djjQ.invert());
  }

  /**
   * Parent `obj` (authored in rest body space) under `bone` through a mount group holding the
   * inverse of the bone's rest transform relative to bodyPivot. The mount's local space is then
   * identical to rest body space, so existing body-space offsets/animations stay valid.
   */
  private mountAtRest(bone: THREE.Object3D, obj: THREE.Object3D): THREE.Group {
    const mount = new THREE.Group();
    mount.name = `DJJMount_${bone.name}`;
    _djjM.copy(this.bodyPivot.matrixWorld).invert().multiply(bone.matrixWorld).invert();
    _djjM.decompose(mount.position, mount.quaternion, mount.scale);
    if (obj.parent) obj.parent.remove(obj);
    mount.add(obj);
    bone.add(mount);
    mount.updateMatrixWorld(true);
    return mount;
  }

  /** Smoothly slides/throws back the Sith cowl hood on the Act IV reveal cutscene while keeping floppy ears & face visible. */
  revealHood(revealed: boolean): void {
    this.hoodRevealTarget = revealed ? 1 : 0;
  }

  setSaberIgnited(on: boolean): void {
    this.saberIgnited = on;
  }

  setKneeling(on: boolean): void {
    this.kneeling = on;
  }

  getHandWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return this.leftHandAnchor.getWorldPosition(out);
  }

  private resetControlledBones(): void {
    for (let i = 0; i < this.controlledBones.length; i++) {
      const b = this.controlledBones[i];
      const rq = this.restQuats.get(b);
      if (rq) b.quaternion.copy(rq);
    }
    this.bodyPivot.updateMatrixWorld(true);
  }

  private beginPoseCrossfade(dur: number): void {
    if (!this.hasPoseSnap) return;
    for (let i = 0; i < this.controlledBones.length; i++) {
      const b = this.controlledBones[i];
      const dst = this.prevQuats.get(b);
      const src = this.lastOutQuats.get(b);
      if (dst && src) dst.copy(src);
    }
    this.blendDur = Math.max(0.05, dur);
    this.blendT = this.blendDur;
  }

  private finishPoseCrossfade(dt: number): void {
    if (this.blendT > 0 && this.hasPoseSnap) {
      this.blendT = Math.max(0, this.blendT - dt);
      const alpha = smooth01(1 - this.blendT / Math.max(0.001, this.blendDur));
      for (let i = 0; i < this.controlledBones.length; i++) {
        const b = this.controlledBones[i];
        const pq = this.prevQuats.get(b);
        if (pq) b.quaternion.slerpQuaternions(pq, b.quaternion, alpha);
      }
      this.bodyPivot.updateMatrixWorld(true);
    }
    for (let i = 0; i < this.controlledBones.length; i++) {
      const b = this.controlledBones[i];
      const out = this.lastOutQuats.get(b);
      if (out) out.copy(b.quaternion);
    }
    this.hasPoseSnap = true;
  }

  triggerDirectionalHit(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.hitRecoil = 1;
    this.hitSweepX = clamp(localSweepX, -1, 1);
    this.hitSweepY = clamp(localSweepY, -1, 1);
    this.hitSweepZ = clamp(localSweepZ, -1, 1);
    this.hitArc = arc;
    this.beginPoseCrossfade(0.07);
  }

  triggerDirectionalDeath(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.deathDirSet = true;
    this.deathSweepX = clamp(localSweepX, -1, 1);
    this.deathSweepY = clamp(localSweepY, -1, 1);
    this.deathSweepZ = clamp(localSweepZ, -1, 1);
    this.deathArc = arc;
  }

  syncPose(time: number, state: CharPoseState, dt = 0.016, opts?: CharSyncOpts): void {
    if (state !== this.lastState || this.kneeling !== this.lastKneeling) {
      this.beginPoseCrossfade(state === 'hit' || state === 'parry' ? 0.11 : 0.18);
      if (state === 'hit') this.hitRecoil = 1;
      if (state !== 'dead' && this.lastState === 'dead') {
        this.deathDirSet = false;
        this.deadW = 0;
      }
      this.stateT = 0;
      this.lastState = state;
      this.lastKneeling = this.kneeling;
    }
    this.stateT += dt;
    this.hitRecoil = Math.max(0, this.hitRecoil - dt * 1.9);
    this.walkW = lerp(this.walkW, state === 'walk' ? 1 : 0, clamp(dt * 5.2, 0, 1));
    this.stridePhase += dt * 6.8 * (0.25 + 0.75 * this.walkW);

    // Smooth hood throw-back on its neck hinge (mount space == rest body space)
    this.hoodReveal = lerp(this.hoodReveal, this.hoodRevealTarget, clamp(dt * 4.2, 0, 1));
    this.hoodPivot.rotation.x = -this.hoodReveal * 1.48;
    this.hoodPivot.position.lerpVectors(DJJ_HOOD_REST, DJJ_HOOD_BACK, this.hoodReveal);
    this.hoodPivot.scale.setScalar(lerp(1.0, 0.8, this.hoodReveal));

    // Smooth double-blade crimson ignition extension
    const wantExt = this.saberIgnited && state !== 'dead' && !this.kneeling ? 1 : 0;
    this.bladeExt = lerp(this.bladeExt, wantExt, clamp(dt * 11, 0, 1));
    this.saberBlades.visible = this.bladeExt > 0.02;
    this.saberBlades.scale.set(1, Math.max(0.01, this.bladeExt), 1);

    if (state === 'dead') {
      const k = clamp(dt * 5.8, 0, 1);
      this.deadW = lerp(this.deadW, 1, k);
      const d = clamp(this.deadW * this.deadW * (1.85 - 0.85 * this.deadW), 0, 1);
      const sx = this.deathDirSet ? this.deathSweepX : 0;
      const sy = this.deathDirSet ? this.deathSweepY : 0;
      const sz = this.deathDirSet ? this.deathSweepZ : -1;
      const isOver = this.deathDirSet && (this.deathArc === 'overhead' || this.deathArc === 'dfa' || sy < -0.52);
      const isSide =
        this.deathDirSet &&
        !isOver &&
        (this.deathArc === 'lowsweep' || (Math.abs(sx) > 0.42 && Math.abs(sz) < 0.80));
      const dirSign = sx >= 0 ? 1 : -1;
      let dstRx = -Math.PI * 0.46;
      let dstRy = this.deathDirSet ? sx * 0.40 : 0;
      let dstRz = this.deathDirSet ? -sx * 0.28 : 0.08;
      if (isOver) {
        dstRx = Math.PI * 0.45;
        dstRy = sx * 0.24;
        dstRz = -sx * 0.20;
      } else if (isSide) {
        dstRx = -0.22 + sz * 0.20;
        dstRy = dirSign * 0.46;
        dstRz = -dirSign * Math.PI * 0.44;
      }
      this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, dstRx, k);
      this.bodyPivot.rotation.y = lerp(this.bodyPivot.rotation.y, dstRy, k);
      this.bodyPivot.rotation.z = lerp(this.bodyPivot.rotation.z, dstRz, k);
      this.bodyPivot.position.y = lerp(this.bodyPivot.position.y, 0.18, k);
      if (this.ready && this.model) {
        this.resetControlledBones();
        applyBoneBodyEuler(this.spine, this.restQuats.get(this.spine!), this.bodyPivot, (isOver ? -0.14 : 0.16) * d, sx * 0.20 * d, -sx * 0.16 * d);
        applyBoneBodyEuler(this.spine2, this.restQuats.get(this.spine2!), this.bodyPivot, (isOver ? -0.14 : 0.14) * d, sx * 0.18 * d, 0);
        applyBoneBodyEuler(this.head, this.restQuats.get(this.head!), this.bodyPivot, (isOver ? -0.26 : 0.26) * d, dirSign * 0.44 * d, -dirSign * 0.22 * d);
        aimBoneBodyDir(this.lUpLeg, this.lLeg, this.bodyPivot, _poseDir.set(0.22 * dirSign, -0.78, 0.58), d);
        aimBoneBodyDir(this.lLeg, this.lFoot, this.bodyPivot, _poseDir.set(0.16, -0.82, isOver ? -0.52 : -0.38), d);
        aimBoneBodyDir(this.rUpLeg, this.rLeg, this.bodyPivot, _poseDir.set(-0.20 * dirSign, -0.86, 0.44), d);
        aimBoneBodyDir(this.rLeg, this.rFoot, this.bodyPivot, _poseDir.set(-0.14, -0.88, isOver ? -0.46 : -0.28), d);
        aimBoneBodyDir(this.rArm, this.rForeArm, this.bodyPivot, _poseDir.set(-0.74, isOver ? -0.28 : -0.58, isOver ? 0.62 : 0.34), d);
        aimBoneBodyDir(this.rForeArm, this.rHand, this.bodyPivot, _poseDir.set(-0.48, -0.35, 0.80), d);
        aimBoneBodyDir(this.lArm, this.lForeArm, this.bodyPivot, _poseDir.set(0.72, isOver ? -0.32 : -0.54, isOver ? 0.60 : 0.38), d);
        aimBoneBodyDir(this.lForeArm, this.lHand, this.bodyPivot, _poseDir.set(0.42, -0.32, 0.84), d);
        this.finishPoseCrossfade(dt);
      }
      this.updateCape(time, state, dt);
      return;
    }

    if (this.kneeling) {
      this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, 0.16, clamp(dt * 6, 0, 1));
      this.bodyPivot.rotation.y = lerp(this.bodyPivot.rotation.y, 0, clamp(dt * 6, 0, 1));
      this.bodyPivot.position.y = lerp(this.bodyPivot.position.y, -0.44, clamp(dt * 6, 0, 1));
      this.bodyPivot.rotation.z = lerp(this.bodyPivot.rotation.z, 0, clamp(dt * 6, 0, 1));
      if (this.ready) {
        this.resetControlledBones();
        applyBoneBodyEuler(this.spine, this.restQuats.get(this.spine!), this.bodyPivot, 0.20, 0, 0);
        applyBoneBodyEuler(this.spine2, this.restQuats.get(this.spine2!), this.bodyPivot, 0.24, 0, 0);
        applyBoneBodyEuler(this.head, this.restQuats.get(this.head!), this.bodyPivot, 0.30, Math.sin(time * 1.4) * 0.12, 0);
        aimBoneBodyDir(this.lUpLeg, this.lLeg, this.bodyPivot, _poseDir.set(0.10, -0.35, 0.93), 1);
        aimBoneBodyDir(this.lLeg, this.lFoot, this.bodyPivot, _poseDir.set(0.06, -0.95, -0.30), 1);
        aimBoneBodyDir(this.rUpLeg, this.rLeg, this.bodyPivot, _poseDir.set(-0.10, -0.86, -0.50), 1);
        aimBoneBodyDir(this.rLeg, this.rFoot, this.bodyPivot, _poseDir.set(-0.06, -0.34, -0.94), 1);
        applyBoneBodyEuler(this.lFoot, this.restQuats.get(this.lFoot!), this.bodyPivot, 0.16, 0, 0);
        applyBoneBodyEuler(this.rFoot, this.restQuats.get(this.rFoot!), this.bodyPivot, 0.50, 0, 0);
        aimBoneBodyDir(this.rArm, this.rForeArm, this.bodyPivot, _poseDir.set(-0.28, -0.82, 0.50), 1);
        aimBoneBodyDir(this.rForeArm, this.rHand, this.bodyPivot, _poseDir.set(0.14, -0.68, 0.72), 1);
        aimBoneBodyDir(this.lArm, this.lForeArm, this.bodyPivot, _poseDir.set(0.28, -0.82, 0.50), 1);
        aimBoneBodyDir(this.lForeArm, this.lHand, this.bodyPivot, _poseDir.set(-0.14, -0.68, 0.72), 1);
        this.finishPoseCrossfade(dt);
      }
      this.updateCape(time, state, dt);
      return;
    }

    const w = this.walkW;
    const ph = this.stridePhase;
    const rc = this.hitRecoil * this.hitRecoil;
    const cosPh = Math.cos(ph);
    const hitOver = this.hitArc === 'overhead' || this.hitArc === 'dfa' || this.hitSweepY < -0.52;
    const hitUpper = this.hitArc === 'uppercut' || this.hitSweepY > 0.52;
    const hitLow = this.hitArc === 'lowsweep';
    const hitDrop = hitOver ? -0.18 * rc : hitUpper ? 0.06 * rc : hitLow ? -0.11 * rc : -0.05 * rc;
    const hitPitch = hitOver ? 0.36 * rc : hitUpper ? -0.40 * rc : hitLow ? 0.22 * rc : clamp(this.hitSweepZ * 0.30 - 0.16, -0.36, 0.24) * rc;
    const hitYaw = this.hitSweepX * 0.54 * rc;
    const hitRoll = -this.hitSweepX * 0.28 * rc;

    // Calm drunken-master body sway + weighted double-frequency stride bob & directional saber hit flinch
    const swProf = resolveCharMartialSwing(this.stateT, state, opts, 1.12);
    const sw = swProf.sw;
    const atkSign = state === 'attack_left' ? 1 : state === 'attack_right' ? -1 : 0;
    const atkDrop = swProf.isAtk ? -0.11 * swProf.drop : 0;
    const atkZ = swProf.isAtk ? 0.10 * swProf.lunge : 0;
    const drunkSway = Math.sin(time * 1.55) * 0.055 + Math.cos(time * 2.9) * 0.025;
    this.bodyPivot.rotation.x = lerp(
      this.bodyPivot.rotation.x,
      state === 'leap' ? 0.28 : 0.05 * w + (swProf.isAtk ? 0.12 * swProf.lunge : 0) + hitPitch * 0.72,
      clamp(dt * 9, 0, 1),
    );
    this.bodyPivot.rotation.y = lerp(this.bodyPivot.rotation.y, hitYaw * 0.35, clamp(dt * 9, 0, 1));
    this.bodyPivot.rotation.z = lerp(
      this.bodyPivot.rotation.z,
      drunkSway * (0.65 + 0.65 * w) + Math.sin(ph) * 0.045 * w + hitRoll * 0.65,
      clamp(dt * 9, 0, 1),
    );
    this.bodyPivot.position.x = lerp(this.bodyPivot.position.x, cosPh * 0.032 * w + this.hitSweepX * 0.09 * rc, clamp(dt * 10, 0, 1));
    this.bodyPivot.position.y = lerp(
      this.bodyPivot.position.y,
      (0.5 - 0.5 * Math.cos(ph * 2)) * 0.075 * w + Math.sin(time * 1.45) * 0.014 * (1 - w) + atkDrop + hitDrop,
      clamp(dt * 10, 0, 1),
    );
    this.bodyPivot.position.z = lerp(this.bodyPivot.position.z, atkZ + clamp(this.hitSweepZ * 0.14 - 0.06, -0.18, 0.11) * rc, clamp(dt * 10, 0, 1));

    if (!this.ready || !this.model) {
      this.saberGroup.rotation.x = state.startsWith('attack') ? 0.45 + sw * 1.2 : 0.45;
      this.updateCape(time, state, dt);
      return;
    }

    this.resetControlledBones();

    const breathe = Math.sin(time * 1.45) * 0.025;
    const stride = Math.sin(ph) * w;
    const counter = cosPh * w;
    const liftL = Math.pow(Math.max(0, -cosPh), 0.85) * w;
    const liftR = Math.pow(Math.max(0, cosPh), 0.85) * w;

    // Segmented drunken-master kinetic chain: hips whip ahead of chest, eyes stay target-locked
    let hipYaw = stride * 0.16;
    let spine2Pitch = 0.06;
    let spine2Yaw = -drunkSway * 0.5 - stride * 0.06;
    let spine2Roll = 0;
    if (state === 'attack_top') {
      hipYaw = 0.24 * swProf.hip;
      spine2Pitch = 0.12 + swProf.chest * 0.24;
      spine2Yaw = 0.16 * swProf.chest;
    } else if (state === 'attack_left' || state === 'attack_right') {
      hipYaw = atkSign * 0.42 * swProf.hip;
      spine2Pitch = 0.12 * swProf.drop;
      spine2Yaw = atkSign * 0.48 * swProf.chest;
      spine2Roll = atkSign * 0.12 * swProf.drop;
    } else if (state === 'lightning' || state === 'shoot') {
      const castIn = smooth01(this.stateT / 0.38);
      spine2Pitch = -0.12 * castIn;
      spine2Yaw = 0.25 * castIn;
    } else if (state === 'leap') {
      spine2Pitch = 0.28;
    } else if (state === 'parry') {
      const snap = smooth01(this.stateT / 0.14);
      hipYaw = 0.18 * snap;
      spine2Pitch = -0.08 * snap;
      spine2Yaw = 0.26 * snap;
    } else if (state === 'hit') {
      const hScale = 0.35 + 0.65 * rc;
      spine2Pitch = hitOver ? 0.42 * hScale : hitUpper ? -0.44 * hScale : hitLow ? 0.24 * hScale : clamp(this.hitSweepZ * 0.34 - 0.18, -0.42, 0.30) * hScale;
      spine2Yaw = this.hitSweepX * 0.64 * hScale;
      spine2Roll = -this.hitSweepX * 0.32 * hScale;
    }
    if (state !== 'hit' && rc > 0.01) {
      spine2Pitch += hitPitch * 0.82;
      spine2Yaw += hitYaw * 0.78;
      spine2Roll += hitRoll * 0.72;
    }
    const headLockYaw = swProf.isAtk ? -(hipYaw + spine2Yaw) * 0.72 : 0;

    applyBoneBodyEuler(this.hips, this.restQuats.get(this.hips!), this.bodyPivot, hitLow ? 0.18 * rc : 0, hipYaw + hitYaw * 0.25, -counter * 0.05 + hitRoll * 0.35);
    applyBoneBodyEuler(this.spine, this.restQuats.get(this.spine!), this.bodyPivot, breathe * 0.6 + 0.04 * w + hitPitch * 0.35, drunkSway * 0.8 - stride * 0.1 + spine2Yaw * 0.25 + hitYaw * 0.35, drunkSway * 0.5 + hitRoll * 0.35);
    applyBoneBodyEuler(this.spine1, this.restQuats.get(this.spine1!), this.bodyPivot, breathe + hitPitch * 0.35, -stride * 0.12 + spine2Yaw * 0.35 + hitYaw * 0.35, hitRoll * 0.25);
    applyBoneBodyEuler(this.spine2, this.restQuats.get(this.spine2!), this.bodyPivot, spine2Pitch, spine2Yaw * 0.65, spine2Roll);
    applyBoneBodyEuler(this.neck, this.restQuats.get(this.neck!), this.bodyPivot, -0.03 * w + (hitOver ? 0.18 : hitUpper ? -0.22 : 0) * rc, stride * 0.08 + headLockYaw * 0.38 + hitYaw * 0.35, hitRoll * 0.25);
    applyBoneBodyEuler(
      this.head,
      this.restQuats.get(this.head!),
      this.bodyPivot,
      (state === 'hit' || rc > 0.01) ? (hitOver ? 0.36 : hitUpper ? -0.44 : -hitPitch * 0.42) * rc : -0.05 + Math.sin(time * 1.2) * 0.035,
      (state === 'hit' || rc > 0.01) ? hitYaw * 0.85 : headLockYaw * 0.62 + Math.sin(time * 0.85) * 0.10,
      (state === 'hit' || rc > 0.01) ? hitRoll * 0.48 : drunkSway * 0.5,
    );

    // Legs + natural foot/ankle heel-strike + crouched martial lunge stance on slashes
    if (state === 'leap') {
      aimBoneBodyDir(this.lUpLeg, this.lLeg, this.bodyPivot, _poseDir.set(0.18, -0.58, 0.79), 1);
      aimBoneBodyDir(this.lLeg, this.lFoot, this.bodyPivot, _poseDir.set(0.12, -0.82, -0.56), 1);
      aimBoneBodyDir(this.rUpLeg, this.rLeg, this.bodyPivot, _poseDir.set(-0.18, -0.78, 0.60), 1);
      aimBoneBodyDir(this.rLeg, this.rFoot, this.bodyPivot, _poseDir.set(-0.12, -0.86, -0.49), 1);
      applyBoneBodyEuler(this.lFoot, this.restQuats.get(this.lFoot!), this.bodyPivot, 0.38, 0, 0);
      applyBoneBodyEuler(this.rFoot, this.restQuats.get(this.rFoot!), this.bodyPivot, 0.42, 0, 0);
    } else {
      const lungeW = swProf.drop;
      const leadSign = state === 'attack_right' ? -1 : 1;
      const kneeIdle = 0.08 + 0.03 * Math.sin(time * 1.45) + lungeW * 0.42;
      const lThighZ = stride * 0.48 + kneeIdle * 0.45 + leadSign * 0.34 * lungeW;
      const lShinZ = lThighZ - (liftL * 0.72 + kneeIdle);
      aimBoneBodyDir(this.lUpLeg, this.lLeg, this.bodyPivot, _poseDir.set(0.06 + lungeW * 0.16, -Math.sqrt(Math.max(0.25, 1 - lThighZ * lThighZ)), lThighZ), 1);
      aimBoneBodyDir(this.lLeg, this.lFoot, this.bodyPivot, _poseDir.set(0.04 + lungeW * 0.08, -0.92, clamp(lShinZ, -0.78, 0.32)), 1);

      const rThighZ = -stride * 0.48 + kneeIdle * 0.45 - leadSign * 0.34 * lungeW;
      const rShinZ = rThighZ - (liftR * 0.72 + kneeIdle);
      aimBoneBodyDir(this.rUpLeg, this.rLeg, this.bodyPivot, _poseDir.set(-0.06 - lungeW * 0.16, -Math.sqrt(Math.max(0.25, 1 - rThighZ * rThighZ)), rThighZ), 1);
      aimBoneBodyDir(this.rLeg, this.rFoot, this.bodyPivot, _poseDir.set(-0.04 - lungeW * 0.08, -0.92, clamp(rShinZ, -0.78, 0.32)), 1);

      const footLPitch = -Math.max(0, stride) * 0.24 * (1 - liftL * 0.4) + Math.max(0, -stride) * 0.36 * (0.35 + 0.65 * liftL);
      const footRPitch = -Math.max(0, -stride) * 0.24 * (1 - liftR * 0.4) + Math.max(0, stride) * 0.36 * (0.35 + 0.65 * liftR);
      applyBoneBodyEuler(this.lFoot, this.restQuats.get(this.lFoot!), this.bodyPivot, footLPitch, 0, 0);
      applyBoneBodyEuler(this.rFoot, this.restQuats.get(this.rFoot!), this.bodyPivot, footRPitch, 0, 0);
    }

    // Clavicle follow & Dual-Blade Staff choreography with crisp wrist/elbow follow-through
    const rShElev = state === 'attack_top' ? Math.max(0, 0.22 - sw * 0.16) : state === 'leap' ? 0.26 : 0.04 + breathe * 0.6;
    const lShElev = state === 'leap' ? 0.22 : state === 'lightning' || state === 'shoot' ? 0.14 : 0.04 + breathe * 0.6;
    applyBoneBodyEuler(this.rShoulder, this.restQuats.get(this.rShoulder!), this.bodyPivot, 0, state === 'attack_left' ? sw * 0.14 : 0.08, -rShElev);
    applyBoneBodyEuler(this.lShoulder, this.restQuats.get(this.lShoulder!), this.bodyPivot, 0, state === 'lightning' || state === 'shoot' ? -0.18 : -0.06, lShElev);

    if (state === 'attack_top') {
      aimBoneBodyDir(this.rArm, this.rForeArm, this.bodyPivot, _poseDir.set(-0.24, 0.58 - sw * 0.84, 0.68), 1);
      aimBoneBodyDir(this.rForeArm, this.rHand, this.bodyPivot, _poseDir.set(0.14, 0.46 - sw * 0.96, 0.70), 1);
      applyBoneBodyEuler(this.rHand, this.restQuats.get(this.rHand!), this.bodyPivot, sw * 0.82, sw * 0.16, -sw * 0.18);
      aimBoneBodyDir(this.lArm, this.lForeArm, this.bodyPivot, _poseDir.set(0.38, -0.45, 0.80), 1);
      aimBoneBodyDir(this.lForeArm, this.lHand, this.bodyPivot, _poseDir.set(-0.18, 0.16, 0.96), 1);
    } else if (state === 'attack_left') {
      aimBoneBodyDir(this.rArm, this.rForeArm, this.bodyPivot, _poseDir.set(-0.34 + sw * 0.86, -0.14, 0.74), 1);
      aimBoneBodyDir(this.rForeArm, this.rHand, this.bodyPivot, _poseDir.set(sw * 0.94, 0.08 - sw * 0.06, 0.58), 1);
      applyBoneBodyEuler(this.rHand, this.restQuats.get(this.rHand!), this.bodyPivot, sw * 0.18, sw * 0.96, sw * 0.34);
      aimBoneBodyDir(this.lArm, this.lForeArm, this.bodyPivot, _poseDir.set(0.46, -0.45, 0.76), 1);
      aimBoneBodyDir(this.lForeArm, this.lHand, this.bodyPivot, _poseDir.set(0.12, 0.14, 0.98), 1);
    } else if (state === 'attack_right') {
      aimBoneBodyDir(this.rArm, this.rForeArm, this.bodyPivot, _poseDir.set(-0.14 - sw * 0.82, -0.12, 0.74), 1);
      aimBoneBodyDir(this.rForeArm, this.rHand, this.bodyPivot, _poseDir.set(-sw * 0.92, 0.10 + sw * 0.06, 0.60), 1);
      applyBoneBodyEuler(this.rHand, this.restQuats.get(this.rHand!), this.bodyPivot, -sw * 0.18, -sw * 0.96, -sw * 0.34);
      aimBoneBodyDir(this.lArm, this.lForeArm, this.bodyPivot, _poseDir.set(0.38, -0.54, 0.74), 1);
      aimBoneBodyDir(this.lForeArm, this.lHand, this.bodyPivot, _poseDir.set(-0.16, 0.12, 0.97), 1);
    } else if (state === 'lightning' || state === 'shoot') {
      const castIn = smooth01(this.stateT / 0.35);
      const trem = Math.sin(time * 26) * 0.07 * castIn;
      aimBoneBodyDir(this.lArm, this.lForeArm, this.bodyPivot, _poseDir.set(0.18, lerp(-0.52, 0.12, castIn) + trem, 0.94), 1);
      aimBoneBodyDir(this.lForeArm, this.lHand, this.bodyPivot, _poseDir.set(0.08, lerp(-0.22, 0.08, castIn) - trem, 0.98), 1);
      applyBoneBodyEuler(this.lHand, this.restQuats.get(this.lHand!), this.bodyPivot, -0.35 * castIn, 0, trem * 1.6);
      aimBoneBodyDir(this.rArm, this.rForeArm, this.bodyPivot, _poseDir.set(-0.34, -0.62, 0.70), 1);
      aimBoneBodyDir(this.rForeArm, this.rHand, this.bodyPivot, _poseDir.set(0.18, -0.12, 0.96), 1);
    } else if (state === 'leap') {
      aimBoneBodyDir(this.rArm, this.rForeArm, this.bodyPivot, _poseDir.set(-0.26, 0.68, 0.68), 1);
      aimBoneBodyDir(this.rForeArm, this.rHand, this.bodyPivot, _poseDir.set(0.08, 0.56, 0.82), 1);
      applyBoneBodyEuler(this.rHand, this.restQuats.get(this.rHand!), this.bodyPivot, -0.42, 0.18, 0);
      aimBoneBodyDir(this.lArm, this.lForeArm, this.bodyPivot, _poseDir.set(0.42, 0.38, 0.82), 1);
      aimBoneBodyDir(this.lForeArm, this.lHand, this.bodyPivot, _poseDir.set(0.15, 0.24, 0.96), 1);
    } else if (state === 'parry') {
      const snap = smooth01(this.stateT / 0.12);
      aimBoneBodyDir(this.rArm, this.rForeArm, this.bodyPivot, _poseDir.set(-0.18, lerp(-0.42, 0.18, snap), 0.92), 1);
      aimBoneBodyDir(this.rForeArm, this.rHand, this.bodyPivot, _poseDir.set(lerp(0.14, 0.58, snap), 0.36, 0.74), 1);
      applyBoneBodyEuler(this.rHand, this.restQuats.get(this.rHand!), this.bodyPivot, 0.18 * snap, 0.45 * snap, 0.24 * snap);
      aimBoneBodyDir(this.lArm, this.lForeArm, this.bodyPivot, _poseDir.set(0.24, -0.24, 0.94), 1);
      aimBoneBodyDir(this.lForeArm, this.lHand, this.bodyPivot, _poseDir.set(-0.34, 0.24, 0.90), 1);
    } else if (state === 'hit') {
      aimBoneBodyDir(this.rArm, this.rForeArm, this.bodyPivot, _poseDir.set(-0.62, -0.44, 0.64), 1);
      aimBoneBodyDir(this.rForeArm, this.rHand, this.bodyPivot, _poseDir.set(-0.32, -0.18, 0.92), 1);
      aimBoneBodyDir(this.lArm, this.lForeArm, this.bodyPivot, _poseDir.set(0.64, -0.44, 0.62), 1);
      aimBoneBodyDir(this.lForeArm, this.lHand, this.bodyPivot, _poseDir.set(0.32, -0.18, 0.92), 1);
    } else {
      // Poised drunken-master guard with calm agile sway & measured staff wrist flourish
      aimBoneBodyDir(this.rArm, this.rForeArm, this.bodyPivot, _poseDir.set(-0.28 + Math.sin(time * 1.15) * 0.06, -0.62 + drunkSway * 0.9 + stride * 0.18, 0.72), 1);
      aimBoneBodyDir(this.rForeArm, this.rHand, this.bodyPivot, _poseDir.set(0.16, 0.06 + breathe * 1.8, 0.98), 1);
      applyBoneBodyEuler(this.rHand, this.restQuats.get(this.rHand!), this.bodyPivot, Math.sin(time * 1.8) * 0.16, Math.cos(time * 0.95) * 0.14, Math.sin(time * 1.25) * 0.09);
      aimBoneBodyDir(this.lArm, this.lForeArm, this.bodyPivot, _poseDir.set(0.32 + drunkSway * 0.8, -0.72 - stride * 0.28, 0.56), 1);
      aimBoneBodyDir(this.lForeArm, this.lHand, this.bodyPivot, _poseDir.set(-0.14, -0.18 + Math.max(0, stride) * 0.18, 0.96), 1);
    }
    this.finishPoseCrossfade(dt);
    this.updateCape(time, state, dt);
  }

  /**
   * Cloak hangs from the spine2-mounted shoulder pivot: partially cancels torso bend so the hem
   * keeps hanging with gravity, then layers stride flutter / leap billow. The top edge never
   * leaves the shoulders because the pivot itself rides the bone.
   */
  private updateCape(time: number, state: CharPoseState, dt: number): void {
    const billowX = state === 'leap' ? 0.34 : state === 'dead' ? 0 : 0.03 + 0.16 * this.walkW;
    this.capeBillow = lerp(this.capeBillow, billowX, clamp(dt * 5, 0, 1));
    const flutter = Math.sin(time * 3.4 + this.stridePhase * 0.5) * (0.03 + 0.06 * this.walkW);
    _djjE.set(this.capeBillow, 0, flutter);
    _djjQ3.setFromEuler(_djjE);
    const bone = this.spine2 ?? this.spine1 ?? this.spine;
    if (!this.capeMount || !bone) {
      this.capeHang.quaternion.copy(_djjQ3);
      return;
    }
    bone.updateWorldMatrix(true, false);
    // delta = current spine rotation relative to its rest (body space)
    this.boneRelQuat(bone, _djjQ).multiply(_djjQ2.copy(this.spine2RestRelQ).invert());
    // desired body-space = slerp(I, delta, follow) * sway ; local = delta^-1 * desired
    _djjQ2.copy(_djjId).slerp(_djjQ, 0.35).multiply(_djjQ3);
    this.capeHang.quaternion.copy(_djjQ.invert()).multiply(_djjQ2);
  }
}

/**
 * Episode II: Attack of the Clones Phase I Clone Trooper (`assets/campaign/clone_p1_aotc.glb`)
 * Normalized upright to 1.83m with subtle breathing/patrol/salute sway & procedural DC-15A rifle prop.
 */
export class CloneP1AotcSkin {
  readonly group = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private rifleGroup = new THREE.Group();
  private muzzleAnchor = new THREE.Object3D();
  private fallback = new THREE.Group();
  private autoRig: AutoRigController | null = null;
  private phaseOffset: number;
  readonly ready: Promise<void>;

  constructor(isMobile = false, phaseOffset = 0) {
    this.phaseOffset = phaseOffset;
    this.group.add(this.bodyPivot);

    // Lightweight immediate Phase I armor silhouette fallback while GLB loads
    const white = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0xeaf0f6, roughness: 0.32, metalness: 0.24 }), 'republicArmor');
    const dark = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.65, metalness: 0.22 }), 'jediCloth');
    const visor = new THREE.MeshStandardMaterial({ color: 0x0b0e14, roughness: 0.16, metalness: 0.88 });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.64, 0.26), white);
    torso.position.y = 1.24;
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.145, 10, 8), white);
    helm.position.y = 1.70;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.08, 0.22), white);
    fin.position.set(0, 1.82, -0.02);
    const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 0.08), visor);
    vBar.position.set(0, 1.69, 0.11);
    const legs = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.88, 0.22), dark);
    legs.position.y = 0.44;
    this.fallback.add(torso, helm, fin, vBar, legs);
    this.bodyPivot.add(this.fallback);

    // Procedural DC-15A Blaster Rifle with origin (0,0,0) centered at the right-hand pistol grip
    const gunmetal = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x262c36, roughness: 0.38, metalness: 0.78 }), 'imperialDarkSteel');
    const steel = applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x525d70, roughness: 0.32, metalness: 0.86 }), 'imperialSteel');
    const cellGlow = new THREE.MeshStandardMaterial({
      color: 0x3898ff,
      emissive: 0x1a6be0,
      emissiveIntensity: 0.85,
      roughness: 0.25,
    });
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.105, 0.044), gunmetal);
    grip.position.set(0, -0.045, 0);
    grip.rotation.x = -0.24;
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.082, 0.24), gunmetal);
    stock.position.set(0, 0.014, -0.12);
    const buttPad = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.095, 0.025), steel);
    buttPad.position.set(0, 0.010, -0.24);
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.072, 0.27), gunmetal);
    receiver.position.set(0, 0.026, 0.11);
    const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.018, 0.24), steel);
    topRail.position.set(0, 0.068, 0.10);
    const powerCell = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.014, 0.10), cellGlow);
    powerCell.position.set(0, 0.026, 0.12);
    const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.058, 0.24), steel);
    handguard.position.set(0, 0.024, 0.35);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.019, 0.34, 8).rotateX(Math.PI * 0.5), gunmetal);
    barrel.position.set(0, 0.025, 0.62);
    const flashHider = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.017, 0.055, 8).rotateX(Math.PI * 0.5), steel);
    flashHider.position.set(0, 0.025, 0.78);
    this.muzzleAnchor.position.set(0, 0.025, 0.80);
    this.rifleGroup.add(grip, stock, buttPad, receiver, topRail, powerCell, handguard, barrel, flashHider, this.muzzleAnchor);
    this.rifleGroup.position.set(-0.18, 1.24, 0.26);
    this.rifleGroup.rotation.set(0.04, 0.22, -0.04);
    this.bodyPivot.add(this.rifleGroup);

    this.ready = loadCloneP1AotcSource(isMobile).then((src) => {
      if (!src) return;
      const tpl = getNormalizedAutoRigTemplate(src, 'campaign_clone_p1_aotc', false);
      const rig = new AutoRigController(tpl, this.phaseOffset);
      protectCustomShaderObject(rig.root);
      this.autoRig = rig;
      this.bodyPivot.add(rig.root);
      this.fallback.visible = false;
    });
  }

  getMuzzleWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return this.muzzleAnchor.getWorldPosition(out);
  }

  triggerDirectionalHit(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.autoRig?.triggerDirectionalHit(localSweepX, localSweepY, localSweepZ, arc);
    this.motion.triggerDirectionalHit(localSweepX, localSweepY, localSweepZ, arc);
  }

  triggerDirectionalDeath(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.autoRig?.triggerDirectionalDeath(localSweepX, localSweepY, localSweepZ, arc);
    this.motion.triggerDirectionalDeath(localSweepX, localSweepY, localSweepZ, arc);
  }

  syncPose(time: number, state: CharPoseState, dt = 0.016, opts?: CharSyncOpts): void {
    const t = time + this.phaseOffset;
    if (this.autoRig) {
      const scanYaw = state === 'shoot' ? 0 : Math.sin(t * 0.58) * 0.12;
      const scanPitch = state === 'shoot' ? -0.02 : Math.sin(t * 0.45) * 0.035;
      this.autoRig.update(time, mapCharPoseToAutoRig(state), dt, {
        rifleStyle: 'commando',
        headYaw: scanYaw,
        headPitch: scanPitch,
        moveSpeed01: opts?.moveSpeed01,
      });
      this.rifleGroup.visible = state !== 'dead';
      if (this.rifleGroup.visible) {
        this.autoRig.alignTwoHandedProp(this.rifleGroup, 1, 0.0);
      }
      return;
    }
    if (state === 'dead') {
      this.motion.update(this.bodyPivot, t, state, dt);
      return;
    }
    // Blended patrol stride / breathing idle / shot kick / hit stagger (no snapping)
    this.motion.update(this.bodyPivot, t, state, dt);
    this.bodyPivot.rotation.z += Math.sin(t * 0.55) * 0.010;
    // Rifle: ready sway, shouldered aim when shooting, recoil kick
    const aimK = clamp(dt * 10, 0, 1);
    const wantX = state === 'shoot' ? -0.04 - Math.max(0, Math.sin(t * 7.5)) * 0.08 : 0.12 + Math.sin(t * 1.25) * 0.025;
    this.rifleGroup.rotation.x = lerp(this.rifleGroup.rotation.x, wantX, aimK);
    this.rifleGroup.rotation.y = lerp(this.rifleGroup.rotation.y, state === 'shoot' ? 0.06 : 0.26 + Math.sin(t * 0.55) * 0.06, aimK);
  }
  private motion = new RigidMotion(6.8, 0.068, 0.045, 0.055);
}
