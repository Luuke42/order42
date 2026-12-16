import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { assetUrl } from '../core/assetUrl';
import { clamp, lerp } from '../core/math';
import { protectCustomShaderObject } from './fotgModels';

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
  return name.replace(/^mixamorig:/i, '').split('_')[0];
}

function smooth01(x: number): number {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Weighted saber swing curve for procedural duels (looping, period seconds):
 * windup (0 -> -1 cocked back), explosive strike (-1 -> +1), follow-through hold, recover to 0.
 * Replaces raw sin() flailing so every attack reads as anticipation -> impact -> recovery.
 */
export function swingCurve(t: number, period = 0.8, windFrac = 0.3): number {
  const u = (((t % period) + period) % period) / period;
  const wf = clamp(windFrac, 0.05, 0.66);
  const se = wf + 0.14;
  const he = se + 0.16;
  if (u < wf) return -smooth01(u / wf);
  if (u < se) return -1 + 2 * smooth01((u - wf) / 0.14);
  if (u < he) return 1 - 0.18 * smooth01((u - se) / 0.16);
  return 0.82 * (1 - smooth01((u - he) / Math.max(0.01, 1 - he)));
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
  private lastState: CharPoseState = 'idle';
  constructor(
    private stride = 8.6,
    private bob = 0.075,
    private sway = 0.05,
    private lean = 0.07,
  ) {}

  update(pivot: THREE.Object3D, time: number, state: CharPoseState, dt: number): void {
    const k = clamp(dt * 7, 0, 1);
    if (state === 'dead') {
      pivot.rotation.x = lerp(pivot.rotation.x, -Math.PI * 0.47, k);
      pivot.rotation.z = lerp(pivot.rotation.z, 0.12, k);
      pivot.position.y = lerp(pivot.position.y, 0.14, k);
      this.lastState = state;
      return;
    }
    if (state === 'hit' && this.lastState !== 'hit') this.recoil = 1;
    if (state === 'shoot' && this.lastState !== 'shoot') this.kick = 1;
    if (state === 'shoot') this.kick = Math.max(this.kick, 0.35 + 0.35 * Math.max(0, Math.sin(time * 9)));
    this.lastState = state;
    this.recoil = Math.max(0, this.recoil - dt * 2.6);
    this.kick = Math.max(0, this.kick - dt * 6);

    this.walkW = lerp(this.walkW, state === 'walk' ? 1 : 0, clamp(dt * 6, 0, 1));
    this.phase += dt * this.stride * (0.35 + 0.65 * this.walkW);
    const w = this.walkW;
    const breathe = Math.sin(time * 2.4) * 0.008;
    const rc = this.recoil * this.recoil;

    pivot.position.y = Math.abs(Math.sin(this.phase)) * this.bob * w + breathe * (1 - w) - rc * 0.03;
    pivot.position.z = -rc * 0.12;
    pivot.rotation.z = Math.sin(this.phase) * this.sway * w + rc * 0.1 * Math.sin(time * 17);
    pivot.rotation.y = Math.sin(this.phase) * 0.045 * w;
    pivot.rotation.x = this.lean * w - rc * 0.3 - this.kick * 0.045 + Math.sin(time * 2.4 + 0.6) * 0.006;
  }
}

const _loader = new GLTFLoader();
const _sourceCache = new Map<string, NormalizedGlbSource>();
const _sourcePending = new Map<string, Promise<NormalizedGlbSource | null>>();
let _darthJarJarCache: DarthJarJarSource | null = null;
let _darthJarJarPending: Promise<DarthJarJarSource | null> | null = null;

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

  let pending = _sourcePending.get(key);
  if (!pending) {
    pending = _loader
      .loadAsync(assetUrl(relPath))
      .then((gltf) => {
        const scene = gltf.scene;
        scene.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (!m.isMesh) return;
          m.castShadow = !isMobile;
          m.receiveShadow = true;
          if ((m as THREE.SkinnedMesh).isSkinnedMesh) {
            m.frustumCulled = false;
          }
          const mats = Array.isArray(m.material) ? m.material : [m.material];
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
      });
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

export function loadCloneP1AotcSource(isMobile = false): Promise<NormalizedGlbSource | null> {
  return loadNormalizedGlb('assets/campaign/clone_p1_aotc.glb', 1.83, isMobile, false);
}

/**
 * Load & bone-calibrate `assets/campaign/darth_jar_jar.glb` (Mixamo 25-joint rig).
 * Matches `loadMaceWinduSource` calibration so Jar Jar stands cleanly centered at (0,0,0) facing +Z at ~2.04m Gungan stature.
 */
export async function loadDarthJarJarSource(isMobile = false): Promise<DarthJarJarSource | null> {
  if (_darthJarJarCache) return _darthJarJarCache;
  if (!_darthJarJarPending) {
    _darthJarJarPending = _loader
      .loadAsync(assetUrl('assets/campaign/darth_jar_jar.glb'))
      .then((gltf) => {
        const scene = gltf.scene;
        scene.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (!m.isMesh) return;
          m.castShadow = !isMobile;
          m.receiveShadow = true;
          if ((m as THREE.SkinnedMesh).isSkinnedMesh) {
            m.frustumCulled = false;
          }
          const mats = Array.isArray(m.material) ? m.material : [m.material];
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
      });
  }
  return _darthJarJarPending;
}

export async function preloadAct3CharSources(isMobile = false): Promise<void> {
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
  private neckB: THREE.Bone | null = null;
  private headBone: THREE.Bone | null = null;
  private lShoulder: THREE.Bone | null = null;
  private lElbow: THREE.Bone | null = null;
  private rShoulder: THREE.Bone | null = null;
  private rElbow: THREE.Bone | null = null;
  private rWrist: THREE.Bone | null = null;
  private lThigh: THREE.Bone | null = null;
  private rThigh: THREE.Bone | null = null;
  private restQuats = new Map<THREE.Bone, THREE.Quaternion>();

  private saberSpinner = new THREE.Group();
  private saberGroup = new THREE.Group();
  private ready = false;
  private fallbackMesh: THREE.Group;

  constructor(isMobile = false) {
    this.group.add(this.bodyPivot);

    // Lightweight immediate silhouette fallback while GLBs resolve
    this.fallbackMesh = new THREE.Group();
    const armor = new THREE.MeshStandardMaterial({ color: 0x1e2028, roughness: 0.42, metalness: 0.65 });
    const chissSkin = new THREE.MeshStandardMaterial({ color: 0x2c56a8, roughness: 0.55, metalness: 0.08 });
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

    void this.initAsync(isMobile);
  }

  private buildInquisitorRingSaber(): void {
    const gunmetal = new THREE.MeshStandardMaterial({ color: 0x20242c, roughness: 0.32, metalness: 0.88 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x8c1e24, roughness: 0.35, metalness: 0.72 });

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

    // Locate key joints by name prefix
    cloned.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return;
      const b = o as THREE.Bone;
      const n = b.name.toLowerCase();
      if (n.includes('hip_03') || n === 'hip') this.hipBone = b;
      else if (n.includes('spinea')) this.spineA = b;
      else if (n.includes('spineb')) this.spineB = b;
      else if (n.includes('spinec')) this.spineC = b;
      else if (n.includes('neckb')) this.neckB = b;
      else if (n === 'head_09' || (n.startsWith('head') && !n.includes('tip') && !this.headBone)) this.headBone = b;
      else if (n.includes('l_shoulder')) this.lShoulder = b;
      else if (n.includes('l_elbow')) this.lElbow = b;
      else if (n.includes('r_shoulder')) this.rShoulder = b;
      else if (n.includes('r_elbow')) this.rElbow = b;
      else if (n.includes('r_wrist')) this.rWrist = b;
      else if ((n.includes('l_thigh') || n.includes('l_hip') || n.includes('l_upleg')) && !this.lThigh) this.lThigh = b;
      else if ((n.includes('r_thigh') || n.includes('r_hip') || n.includes('r_upleg')) && !this.rThigh) this.rThigh = b;
    });

    for (const b of [
      this.hipBone,
      this.spineA,
      this.spineB,
      this.spineC,
      this.neckB,
      this.headBone,
      this.lShoulder,
      this.lElbow,
      this.rShoulder,
      this.rElbow,
      this.rWrist,
      this.lThigh,
      this.rThigh,
    ]) {
      if (b) this.restQuats.set(b, b.quaternion.clone());
    }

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

  private applyBoneEuler(bone: THREE.Bone | null, rx: number, ry: number, rz: number): void {
    if (!bone) return;
    const rest = this.restQuats.get(bone);
    if (!rest) return;
    _eul.set(rx, ry, rz);
    _qTmp.setFromEuler(_eul);
    bone.quaternion.copy(rest).multiply(_qTmp);
  }

  syncPose(time: number, state: CharPoseState, dt = 0.016): void {
    if (state !== this.lastState) {
      if (state === 'hit') this.recoil = 1;
      this.stateT = 0;
      this.lastState = state;
    }
    this.stateT += dt;
    this.recoil = Math.max(0, this.recoil - dt * 2.6);
    this.walkW = lerp(this.walkW, state === 'walk' ? 1 : 0, clamp(dt * 6, 0, 1));
    this.phase += dt * 8.6 * (0.3 + 0.7 * this.walkW);

    const spinRate =
      state === 'attack_top' || state === 'attack_left' || state === 'attack_right'
        ? 16
        : state === 'parry'
          ? 10
          : state === 'dead'
            ? 0
            : 3.2;
    this.spinVel = lerp(this.spinVel, spinRate, clamp(dt * 6, 0, 1));
    this.saberSpinner.rotation.z += dt * this.spinVel;
    this.saberGroup.visible = state !== 'dead';

    if (state === 'dead') {
      this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, -Math.PI * 0.47, clamp(dt * 7, 0, 1));
      this.bodyPivot.position.y = lerp(this.bodyPivot.position.y, 0.16, clamp(dt * 7, 0, 1));
      return;
    }

    const w = this.walkW;
    const rc = this.recoil * this.recoil;
    const stride = Math.sin(this.phase) * w;
    this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, 0.05 * w - rc * 0.28, clamp(dt * 8, 0, 1));
    this.bodyPivot.rotation.z = lerp(this.bodyPivot.rotation.z, stride * 0.04 + rc * 0.08 * Math.sin(time * 16), clamp(dt * 8, 0, 1));
    this.bodyPivot.position.y = lerp(
      this.bodyPivot.position.y,
      Math.abs(Math.sin(this.phase)) * 0.075 * w + Math.sin(time * 2.5) * 0.012 * (1 - w) - rc * 0.03,
      clamp(dt * 10, 0, 1),
    );
    this.bodyPivot.position.z = lerp(this.bodyPivot.position.z, -rc * 0.14, clamp(dt * 10, 0, 1));

    if (!this.ready || !this.model) {
      this.saberGroup.rotation.x = state.startsWith('attack') ? 0.35 + swingCurve(this.stateT, 0.9, 0.62) * 1.1 : 0.35;
      return;
    }

    const breathe = Math.sin(time * 2.6) * 0.03;
    const counter = Math.cos(this.phase) * w;

    // Pelvis counter-rotation, spine lean & breathing; thighs swing with the stride
    this.applyBoneEuler(this.hipBone, 0, stride * 0.14, -counter * 0.04);
    this.applyBoneEuler(this.spineA, breathe * 0.5 + 0.04 * w, -stride * 0.08, 0);
    this.applyBoneEuler(this.spineB, breathe, -stride * 0.1, 0);
    this.applyBoneEuler(this.spineC, 0, 0, 0);
    this.applyBoneEuler(this.headBone, Math.sin(time * 1.9) * 0.03, stride * 0.06, 0);
    this.applyBoneEuler(this.lThigh, stride * 0.48, 0, 0);
    this.applyBoneEuler(this.rThigh, -stride * 0.48, 0, 0);

    const sw = swingCurve(this.stateT, 0.9, 0.62);
    if (state === 'attack_top') {
      this.applyBoneEuler(this.spineB, 0.12 + sw * 0.22, 0, 0);
      this.applyBoneEuler(this.rShoulder, -1.35 + sw * 0.95, 0.15, -0.25);
      this.applyBoneEuler(this.rElbow, -0.45 + Math.min(0, sw) * 0.3, 0, 0);
      this.applyBoneEuler(this.lShoulder, -0.55, -0.2, 0.3);
    } else if (state === 'attack_left') {
      this.applyBoneEuler(this.spineB, 0.1, 0.5 * sw, 0);
      this.applyBoneEuler(this.rShoulder, -0.65, 0.9 * sw, -0.45);
      this.applyBoneEuler(this.rElbow, -0.5, 0, 0);
      this.applyBoneEuler(this.lShoulder, -0.35, -0.4, 0.25);
    } else if (state === 'attack_right') {
      this.applyBoneEuler(this.spineB, 0.1, -0.5 * sw, 0);
      this.applyBoneEuler(this.rShoulder, -0.75, -0.9 * sw, 0.35);
      this.applyBoneEuler(this.rElbow, -0.4, 0, 0);
      this.applyBoneEuler(this.lShoulder, -0.4, 0.35, 0.2);
    } else if (state === 'parry') {
      const snap = smooth01(this.stateT / 0.11);
      this.applyBoneEuler(this.spineB, -0.06 * snap, 0.28 * snap, 0);
      this.applyBoneEuler(this.rShoulder, lerp(-0.48, -0.95, snap), 0.45, -0.3);
      this.applyBoneEuler(this.rElbow, -0.75, 0, 0);
      this.applyBoneEuler(this.lShoulder, -0.65, -0.35, 0.25);
    } else if (state === 'hit') {
      this.applyBoneEuler(this.spineB, -0.32 * (0.4 + 0.6 * rc), 0.22, -0.14);
      this.applyBoneEuler(this.headBone, 0.18 * rc, -0.15, 0.08);
      this.applyBoneEuler(this.rShoulder, -0.3, -0.5, 0.5);
      this.applyBoneEuler(this.lShoulder, -0.2, 0.5, -0.5);
    } else {
      // Inquisitor ready guard: saber ring held forward, off-hand swings counter to the stride
      this.applyBoneEuler(this.rShoulder, -0.48 + stride * 0.14, 0.24, -0.18);
      this.applyBoneEuler(this.rElbow, -0.52, 0, 0);
      this.applyBoneEuler(this.lShoulder, -0.25 - stride * 0.3, -0.15, 0.22);
      this.applyBoneEuler(this.lElbow, -0.32 - Math.max(0, stride) * 0.2, 0, 0);
    }
  }
  private stateT = 0;
  private lastState: CharPoseState = 'idle';
  private recoil = 0;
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
  private holoMats: THREE.MeshBasicMaterial[] = [];
  readonly hologram: boolean;
  readonly admiralUniformOnly: boolean;

  constructor(hologram: boolean, isMobile = false, admiralUniformOnly = false) {
    this.hologram = hologram;
    this.admiralUniformOnly = admiralUniformOnly;
    this.group.add(this.bodyPivot);

    if (!hologram && !admiralUniformOnly) {
      // Dark Inquisitor mantle collar + single crimson lightsaber for Twelfth Brother ambush
      const cloakMat = new THREE.MeshStandardMaterial({
        color: 0x161820,
        roughness: 0.78,
        metalness: 0.18,
        side: THREE.DoubleSide,
      });
      const cape = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.52, 1.32, 10, 1, true, Math.PI * 0.35, Math.PI * 1.3), cloakMat);
      cape.position.set(0, 0.94, -0.05);
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.045, 6, 16).rotateX(Math.PI * 0.5), cloakMat);
      collar.position.set(0, 1.54, -0.02);
      this.bodyPivot.add(cape, collar);

      const hilt = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.026, 0.28, 10),
        new THREE.MeshStandardMaterial({ color: 0x262a34, metalness: 0.85, roughness: 0.28 }),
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
        this.holoMats.push(mat);
        const r = new THREE.Mesh(new THREE.RingGeometry(0.55 + i * 0.28, 0.64 + i * 0.28, 28).rotateX(-Math.PI * 0.5), mat);
        r.position.y = 0.04 + i * 0.02;
        this.group.add(r);
        this.holoRings.push(r);
      }
    }

    void this.initAsync(isMobile);
  }

  private async initAsync(isMobile: boolean): Promise<void> {
    const src = await loadThrawnSource(isMobile);
    if (!src) return;
    const model = src.scene.clone(true);
    model.scale.setScalar(src.scale);
    model.position.copy(src.offset);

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
      this.holoMats.push(holoSolid, holoWire);
      model.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (!m.isMesh) return;
        m.castShadow = false;
        m.receiveShadow = false;
        m.material = holoSolid;
        const wireClone = new THREE.Mesh(m.geometry, holoWire);
        wireClone.scale.setScalar(1.006);
        m.add(wireClone);
      });
    }
    protectCustomShaderObject(model);
    this.bodyPivot.add(model);
  }

  syncPose(time: number, state: CharPoseState, dt = 0.016): void {
    if (this.hologram) {
      const flicker = 0.84 + Math.sin(time * 24) * 0.08 + Math.sin(time * 7.3) * 0.08;
      this.bodyPivot.position.y = 0.08 + Math.sin(time * 1.8) * 0.04;
      this.bodyPivot.rotation.y = Math.sin(time * 0.55) * 0.14;
      for (let i = 0; i < this.holoRings.length; i++) {
        this.holoRings[i].rotation.z += dt * (i === 0 ? 1.2 : -0.8);
      }
      if (this.holoMats[2]) this.holoMats[2].opacity = 0.38 * flicker;
      if (this.holoMats[3]) this.holoMats[3].opacity = 0.24 * flicker;
      return;
    }

    if (state === 'dead') {
      this.saberPivot.visible = false;
      this.motion.update(this.bodyPivot, time, state, dt);
      return;
    }

    this.saberPivot.visible = !this.admiralUniformOnly;
    if (state !== this.lastState) {
      this.stateT = 0;
      this.lastState = state;
    }
    this.stateT += dt;
    this.motion.update(this.bodyPivot, time, state, dt);

    // Weighted saber choreography: anticipation windup -> explosive strike -> follow-through
    const sw = swingCurve(this.stateT, 0.9, 0.62);
    const k = clamp(dt * 14, 0, 1);
    const r = this.saberPivot.rotation;
    if (state === 'attack_top') {
      r.set(lerp(r.x, 0.25 + sw * 1.2, k), lerp(r.y, 0, k), lerp(r.z, -0.1, k));
      this.bodyPivot.rotation.x += sw * 0.06;
    } else if (state === 'attack_left') {
      r.set(lerp(r.x, 0.8, k), lerp(r.y, sw * 1.15, k), lerp(r.z, 0.72, k));
      this.bodyPivot.rotation.y += sw * 0.12;
    } else if (state === 'attack_right') {
      r.set(lerp(r.x, 0.8, k), lerp(r.y, -sw * 1.15, k), lerp(r.z, -0.72, k));
      this.bodyPivot.rotation.y -= sw * 0.12;
    } else if (state === 'parry') {
      const snap = smooth01(this.stateT / 0.1);
      r.set(lerp(0.62, 0.45, snap), lerp(0.12, 0.45, snap), lerp(-0.22, 0.55, snap));
    } else {
      r.set(lerp(r.x, 0.62 + Math.sin(time * 2.6) * 0.06, k), lerp(r.y, 0.12, k), lerp(r.z, -0.22, k));
    }
  }
  private motion = new RigidMotion(8.2, 0.08, 0.05, 0.06);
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
  private fallback: THREE.Group;

  constructor(isMobile = false) {
    this.group.add(this.bodyPivot);
    this.muzzleAnchor.position.set(-0.22, 1.32, 0.68);
    this.bodyPivot.add(this.muzzleAnchor);

    this.fallback = new THREE.Group();
    const white = new THREE.MeshStandardMaterial({ color: 0xe6eaf0, roughness: 0.36, metalness: 0.22 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1e2228, roughness: 0.65, metalness: 0.2 });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.26), white);
    torso.position.y = 1.24;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, 0.28), white);
    head.position.y = 1.68;
    const legs = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.88, 0.22), dark);
    legs.position.y = 0.44;
    this.fallback.add(torso, head, legs);
    this.bodyPivot.add(this.fallback);

    void loadScoutTrooperSource(isMobile).then((src) => {
      if (!src) return;
      const m = src.scene.clone(true);
      m.scale.setScalar(src.scale);
      m.position.copy(src.offset);
      protectCustomShaderObject(m);
      this.bodyPivot.add(m);
      this.fallback.visible = false;
    });
  }

  getMuzzleWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return this.muzzleAnchor.getWorldPosition(out);
  }

  syncPose(time: number, state: CharPoseState, dt = 0.016): void {
    this.motion.update(this.bodyPivot, time, state, dt);
  }
  private motion = new RigidMotion(9.0, 0.085, 0.06, 0.07);
}

/**
 * B1 / B2 Battle Droid skin (`assets/rc/b1_droid.glb` / `b2_droid.glb`) for Tython outposts & First Temple salvaged B1 prop.
 */
export class DroidEnemySkin {
  readonly group = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private muzzleAnchor = new THREE.Object3D();
  private fallback: THREE.Group;

  constructor(readonly kind: 'b1' | 'b2', private slumped = false, isMobile = false) {
    // B1: gangly quick clatter; B2: heavy deliberate super-battle-droid tread
    this.motion = kind === 'b1' ? new RigidMotion(9.6, 0.06, 0.045, 0.03) : new RigidMotion(6.6, 0.05, 0.03, 0.03);
    this.group.add(this.bodyPivot);
    this.muzzleAnchor.position.set(-0.18, 1.36, 0.65);
    this.bodyPivot.add(this.muzzleAnchor);

    this.fallback = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: kind === 'b1' ? 0xc2ab88 : 0x525a66,
      roughness: 0.45,
      metalness: 0.65,
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(kind === 'b1' ? 0.34 : 0.62, 0.72, 0.28), mat);
    body.position.y = 1.24;
    const legs = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.88, 0.22), mat);
    legs.position.y = 0.44;
    this.fallback.add(body, legs);
    this.bodyPivot.add(this.fallback);

    if (slumped) {
      this.bodyPivot.rotation.set(-0.92, 0.35, 0.28);
      this.bodyPivot.position.set(0, 0.38, 0);
    }

    void loadRcDroidSource(kind, isMobile).then((src) => {
      if (!src) return;
      const m = src.scene.clone(true);
      m.scale.setScalar(src.scale);
      m.position.copy(src.offset);
      protectCustomShaderObject(m);
      this.bodyPivot.add(m);
      this.fallback.visible = false;
    });
  }

  getMuzzleWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return this.muzzleAnchor.getWorldPosition(out);
  }

  syncPose(time: number, state: CharPoseState, dt = 0.016): void {
    if (this.slumped) return;
    this.motion.update(this.bodyPivot, time, state, dt);
  }
  private motion: RigidMotion;
}

interface BirdAgent {
  group: THREE.Group;
  wingL: THREE.Mesh;
  wingR: THREE.Mesh;
  center: THREE.Vector3;
  radius: number;
  alt: number;
  angle: number;
  speed: number;
  flapPhase: number;
}

/** Flapping seabirds & Tythonian hawk-bats soaring above cliffs, forests, and temple spires. */
export class TythonBirdFlock {
  readonly group = new THREE.Group();
  private birds: BirdAgent[] = [];

  constructor(count: number, anchors: THREE.Vector3[], rng: () => number) {
    const bodyGeo = new THREE.ConeGeometry(0.16, 0.95, 5).rotateX(Math.PI * 0.5);
    const wingGeo = new THREE.BoxGeometry(1.15, 0.04, 0.36);
    wingGeo.translate(0.55, 0, 0);
    const wingGeoR = new THREE.BoxGeometry(1.15, 0.04, 0.36);
    wingGeoR.translate(-0.55, 0, 0);

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xdce4ec, roughness: 0.65, metalness: 0.05 });
    const wingMat = new THREE.MeshStandardMaterial({ color: 0x4a5566, roughness: 0.72, metalness: 0.05 });

    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      const wingL = new THREE.Mesh(wingGeo, wingMat);
      const wingR = new THREE.Mesh(wingGeoR, wingMat);
      g.add(body, wingL, wingR);
      const sc = 0.85 + rng() * 0.55;
      g.scale.setScalar(sc);
      this.group.add(g);

      const anchor = anchors[i % anchors.length];
      this.birds.push({
        group: g,
        wingL,
        wingR,
        center: anchor.clone(),
        radius: 42 + rng() * 95,
        alt: 28 + rng() * 68,
        angle: rng() * Math.PI * 2,
        speed: (0.22 + rng() * 0.25) * (i % 2 === 0 ? 1 : -1),
        flapPhase: rng() * Math.PI * 2,
      });
    }
  }

  update(dt: number, elapsed: number): void {
    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i];
      b.angle += b.speed * dt;
      const x = b.center.x + Math.cos(b.angle) * b.radius;
      const z = b.center.z + Math.sin(b.angle) * b.radius;
      const y = b.center.y + b.alt + Math.sin(elapsed * 0.9 + b.flapPhase) * 4.5;
      b.group.position.set(x, y, z);

      const tx = -Math.sin(b.angle) * Math.sign(b.speed);
      const tz = Math.cos(b.angle) * Math.sign(b.speed);
      b.group.rotation.y = Math.atan2(tx, tz);
      b.group.rotation.z = -Math.sign(b.speed) * 0.24;

      const flap = Math.sin(elapsed * 7.8 + b.flapPhase) * 0.52;
      b.wingL.rotation.z = flap;
      b.wingR.rotation.z = -flap;
    }
  }
}

interface StagAgent {
  group: THREE.Group;
  legFL: THREE.Mesh;
  legFR: THREE.Mesh;
  legBL: THREE.Mesh;
  legBR: THREE.Mesh;
  neckPivot: THREE.Group;
  pos: THREE.Vector3;
  home: THREE.Vector3;
  yaw: number;
  speed: number;
  state: 'graze' | 'wander' | 'flee';
  timer: number;
  phase: number;
}

/** Articulated Tythonian Stags grazing peacefully in meadows and bounding away from Mace or low ships. */
export class TythonStagHerd {
  readonly group = new THREE.Group();
  private stags: StagAgent[] = [];

  constructor(
    spawns: THREE.Vector3[],
    private heightAt: (x: number, z: number) => number,
    rng: () => number,
  ) {
    const coatMat = new THREE.MeshStandardMaterial({ color: 0x7b5c42, roughness: 0.85, metalness: 0.04 });
    const bellyMat = new THREE.MeshStandardMaterial({ color: 0xb69c7e, roughness: 0.88, metalness: 0.02 });
    const antlerMat = new THREE.MeshStandardMaterial({ color: 0xd8cdb8, roughness: 0.65, metalness: 0.06 });

    const bodyGeo = new THREE.BoxGeometry(0.56, 0.52, 1.32);
    const legGeo = new THREE.BoxGeometry(0.11, 0.78, 0.12);
    legGeo.translate(0, -0.39, 0);
    const neckGeo = new THREE.BoxGeometry(0.24, 0.55, 0.26);
    neckGeo.translate(0, 0.25, 0.06);
    const headGeo = new THREE.BoxGeometry(0.22, 0.20, 0.38);

    for (let i = 0; i < spawns.length; i++) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, i % 3 === 0 ? bellyMat : coatMat);
      body.position.y = 0.96;
      const legFL = new THREE.Mesh(legGeo, coatMat);
      legFL.position.set(0.18, 0.78, 0.45);
      const legFR = new THREE.Mesh(legGeo, coatMat);
      legFR.position.set(-0.18, 0.78, 0.45);
      const legBL = new THREE.Mesh(legGeo, coatMat);
      legBL.position.set(0.18, 0.78, -0.45);
      const legBR = new THREE.Mesh(legGeo, coatMat);
      legBR.position.set(-0.18, 0.78, -0.45);

      const neckPivot = new THREE.Group();
      neckPivot.position.set(0, 1.08, 0.54);
      const neck = new THREE.Mesh(neckGeo, coatMat);
      const head = new THREE.Mesh(headGeo, coatMat);
      head.position.set(0, 0.52, 0.18);
      const antL = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.45, 5), antlerMat);
      antL.position.set(0.12, 0.74, 0.10);
      antL.rotation.set(-0.25, 0, -0.42);
      const antR = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.45, 5), antlerMat);
      antR.position.set(-0.12, 0.74, 0.10);
      antR.rotation.set(-0.25, 0, 0.42);
      neckPivot.add(neck, head, antL, antR);

      g.add(body, legFL, legFR, legBL, legBR, neckPivot);
      const sc = 0.88 + rng() * 0.28;
      g.scale.setScalar(sc);
      const sp = spawns[i].clone();
      sp.y = this.heightAt(sp.x, sp.z);
      g.position.copy(sp);
      this.group.add(g);

      this.stags.push({
        group: g,
        legFL,
        legFR,
        legBL,
        legBR,
        neckPivot,
        pos: sp.clone(),
        home: sp.clone(),
        yaw: rng() * Math.PI * 2,
        speed: 0,
        state: 'graze',
        timer: 2 + rng() * 4,
        phase: rng() * Math.PI * 2,
      });
    }
  }

  update(dt: number, elapsed: number, threatPos: THREE.Vector3, threatRadius = 24): void {
    for (let i = 0; i < this.stags.length; i++) {
      const s = this.stags[i];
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
          s.yaw = Math.hypot(hx, hz) > 48 ? Math.atan2(hx, hz) : s.yaw + (Math.sin(elapsed + i) * 1.2);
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

      const stride = s.speed > 0.2 ? Math.sin(elapsed * (s.state === 'flee' ? 14 : 6.5) + s.phase) * (s.state === 'flee' ? 0.65 : 0.35) : 0;
      s.legFL.rotation.x = stride;
      s.legBR.rotation.x = stride;
      s.legFR.rotation.x = -stride;
      s.legBL.rotation.x = -stride;
      const targetNeckPitch = s.state === 'graze' ? 0.92 + Math.sin(elapsed * 2 + s.phase) * 0.08 : -0.1;
      s.neckPivot.rotation.x = lerp(s.neckPivot.rotation.x, targetNeckPitch, clamp(dt * 5, 0, 1));
    }
  }
}

const _eul = new THREE.Euler();
const _qTmp = new THREE.Quaternion();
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
  private rUpLeg: THREE.Bone | null = null;
  private rLeg: THREE.Bone | null = null;
  private restQuats = new Map<THREE.Bone, THREE.Quaternion>();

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
    const obsMat = new THREE.MeshStandardMaterial({ color: 0x101016, roughness: 0.72, metalness: 0.22 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x5c0e18, roughness: 0.55, metalness: 0.35 });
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
    const robeMat = new THREE.MeshStandardMaterial({
      color: 0x0d0c12,
      roughness: 0.82,
      metalness: 0.14,
      side: THREE.DoubleSide,
    });
    const crimsonTrim = new THREE.MeshStandardMaterial({
      color: 0x6e0e1c,
      roughness: 0.52,
      metalness: 0.32,
      side: THREE.DoubleSide,
    });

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
    const hiltMat = new THREE.MeshStandardMaterial({ color: 0x1a1c22, roughness: 0.28, metalness: 0.88 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0x8a1622, roughness: 0.34, metalness: 0.72 });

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
    this.rUpLeg = byBase.get('RightUpLeg') ?? null;
    this.rLeg = byBase.get('RightLeg') ?? null;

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
      this.rUpLeg,
      this.rLeg,
    ]) {
      if (b) this.restQuats.set(b, b.quaternion.clone());
    }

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

  private applyBoneEuler(bone: THREE.Bone | null, rx: number, ry: number, rz: number): void {
    if (!bone) return;
    const rest = this.restQuats.get(bone);
    if (!rest) return;
    _eul.set(rx, ry, rz);
    _qTmp.setFromEuler(_eul);
    bone.quaternion.copy(rest).multiply(_qTmp);
  }

  syncPose(time: number, state: CharPoseState, dt = 0.016): void {
    if (state !== this.lastState) {
      if (state === 'hit') this.hitRecoil = 1;
      this.stateT = 0;
      this.lastState = state;
    }
    this.stateT += dt;
    this.hitRecoil = Math.max(0, this.hitRecoil - dt * 2.4);
    this.walkW = lerp(this.walkW, state === 'walk' ? 1 : 0, clamp(dt * 6, 0, 1));
    this.stridePhase += dt * 9.5 * (0.3 + 0.7 * this.walkW);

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
      this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, -Math.PI * 0.46, clamp(dt * 6, 0, 1));
      this.bodyPivot.position.y = lerp(this.bodyPivot.position.y, 0.18, clamp(dt * 6, 0, 1));
      this.updateCape(time, state, dt);
      return;
    }

    if (this.kneeling) {
      this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, 0.24, clamp(dt * 6, 0, 1));
      this.bodyPivot.position.y = lerp(this.bodyPivot.position.y, -0.44, clamp(dt * 6, 0, 1));
      this.bodyPivot.rotation.z = lerp(this.bodyPivot.rotation.z, 0, clamp(dt * 6, 0, 1));
      if (this.ready) {
        this.applyBoneEuler(this.spine, 0.22, 0, 0);
        this.applyBoneEuler(this.spine2, 0.28, 0, 0);
        this.applyBoneEuler(this.head, 0.35, Math.sin(time * 1.4) * 0.12, 0);
        this.applyBoneEuler(this.rArm, 0.35, 0, -0.35);
        this.applyBoneEuler(this.lArm, 0.35, 0, 0.35);
        this.applyBoneEuler(this.lUpLeg, -1.1, 0, 0);
        this.applyBoneEuler(this.lLeg, 1.55, 0, 0);
        this.applyBoneEuler(this.rUpLeg, -0.45, 0, 0);
        this.applyBoneEuler(this.rLeg, 1.35, 0, 0);
      }
      this.updateCape(time, state, dt);
      return;
    }

    const w = this.walkW;
    const ph = this.stridePhase;
    const rc = this.hitRecoil * this.hitRecoil;

    // Agile drunken-master Sith body sway + weighted gangly Gungan stride bob
    const drunkSway = Math.sin(time * 3.1) * 0.075 + Math.cos(time * 5.7) * 0.035;
    this.bodyPivot.rotation.x = lerp(
      this.bodyPivot.rotation.x,
      state === 'leap' ? 0.35 : 0.05 * w - rc * 0.32,
      clamp(dt * 8, 0, 1),
    );
    this.bodyPivot.rotation.z = lerp(
      this.bodyPivot.rotation.z,
      drunkSway * (0.7 + 0.7 * w) + Math.sin(ph) * 0.05 * w + rc * 0.12 * Math.sin(time * 15),
      clamp(dt * 8, 0, 1),
    );
    this.bodyPivot.position.y = lerp(
      this.bodyPivot.position.y,
      Math.abs(Math.sin(ph)) * 0.1 * w + Math.sin(time * 2.8) * 0.022 * (1 - w) - rc * 0.05,
      clamp(dt * 10, 0, 1),
    );
    this.bodyPivot.position.z = lerp(this.bodyPivot.position.z, -rc * 0.18, clamp(dt * 10, 0, 1));

    if (!this.ready || !this.model) {
      this.saberGroup.rotation.x = state.startsWith('attack') ? 0.45 + swingCurve(this.stateT, 0.86, 0.62) * 1.2 : 0.45;
      this.updateCape(time, state, dt);
      return;
    }

    const breathe = Math.sin(time * 2.8) * 0.04;
    const stride = Math.sin(ph) * w;
    const counter = Math.cos(ph) * w;

    // Pelvis counter-rotation against shoulders, spine lean into stride
    this.applyBoneEuler(this.hips, 0, stride * 0.16, -counter * 0.05);
    this.applyBoneEuler(this.spine, breathe * 0.6 + 0.04 * w, drunkSway * 0.8 - stride * 0.1, drunkSway * 0.5);
    this.applyBoneEuler(this.spine1, breathe, -stride * 0.12, 0);
    this.applyBoneEuler(this.spine2, 0.06, -drunkSway * 0.5 - stride * 0.06, 0);
    this.applyBoneEuler(this.neck, -0.03 * w, stride * 0.08, 0);
    this.applyBoneEuler(this.head, -0.05 + Math.sin(time * 2.2) * 0.05, Math.sin(time * 1.7) * 0.14, drunkSway * 0.6);

    // Legs: hip swing + knee bend on the passing/recovery half of each stride
    if (state === 'leap') {
      this.applyBoneEuler(this.lUpLeg, -0.85, 0, 0.18);
      this.applyBoneEuler(this.lLeg, 1.15, 0, 0);
      this.applyBoneEuler(this.rUpLeg, -0.55, 0, -0.18);
      this.applyBoneEuler(this.rLeg, 0.95, 0, 0);
    } else {
      const kneeIdle = 0.06 + 0.04 * Math.sin(time * 2.8);
      this.applyBoneEuler(this.lUpLeg, -stride * 0.55 - kneeIdle * 0.5, 0, 0);
      this.applyBoneEuler(this.lLeg, Math.max(0, -Math.sin(ph + 0.9)) * 0.85 * w + kneeIdle, 0, 0);
      this.applyBoneEuler(this.rUpLeg, stride * 0.55 - kneeIdle * 0.5, 0, 0);
      this.applyBoneEuler(this.rLeg, Math.max(0, Math.sin(ph + 0.9)) * 0.85 * w + kneeIdle, 0, 0);
    }

    // Arms & Double-Bladed Sith Staff choreography (windup -> strike -> follow-through)
    const sw = swingCurve(this.stateT, 0.86, 0.62);
    if (state === 'attack_top') {
      this.applyBoneEuler(this.spine2, 0.12 + sw * 0.26, 0.15, 0);
      this.applyBoneEuler(this.rArm, -1.5 + sw * 1.0, 0.22, -0.35);
      this.applyBoneEuler(this.rForeArm, -0.42 + Math.min(0, sw) * 0.4, 0, 0);
      this.applyBoneEuler(this.rHand, sw * 0.75, 0, 0);
      this.applyBoneEuler(this.lArm, -0.75, -0.3, 0.45);
      this.applyBoneEuler(this.lForeArm, -0.55, 0, 0);
    } else if (state === 'attack_left') {
      this.applyBoneEuler(this.spine2, 0.12, 0.6 * sw, 0.12);
      this.applyBoneEuler(this.rArm, -0.68, 1.0 * sw, -0.55);
      this.applyBoneEuler(this.rForeArm, -0.48, 0.35 * sw, 0);
      this.applyBoneEuler(this.rHand, 0, sw * 0.95, 0);
      this.applyBoneEuler(this.lArm, -0.45, -0.55, 0.38);
      this.applyBoneEuler(this.lForeArm, -0.42, 0, 0);
    } else if (state === 'attack_right') {
      this.applyBoneEuler(this.spine2, 0.12, -0.6 * sw, -0.12);
      this.applyBoneEuler(this.rArm, -0.78, -1.0 * sw, 0.45);
      this.applyBoneEuler(this.rForeArm, -0.38, -0.35 * sw, 0);
      this.applyBoneEuler(this.rHand, 0, -sw * 0.95, 0);
      this.applyBoneEuler(this.lArm, -0.42, 0.48, 0.28);
      this.applyBoneEuler(this.lForeArm, -0.45, 0, 0);
    } else if (state === 'lightning' || state === 'shoot') {
      const castIn = smooth01(this.stateT / 0.35);
      const trem = Math.sin(time * 26) * 0.08 * castIn;
      this.applyBoneEuler(this.spine2, -0.14 * castIn, 0.25 * castIn, 0);
      this.applyBoneEuler(this.lArm, lerp(-0.4, -1.25, castIn) + trem, -0.15, 0.15);
      this.applyBoneEuler(this.lForeArm, -0.18, 0, 0);
      this.applyBoneEuler(this.lHand, -0.5 * castIn, 0, 0);
      this.applyBoneEuler(this.rArm, -0.55, 0.35, -0.45);
      this.applyBoneEuler(this.rForeArm, -0.65, 0, 0);
    } else if (state === 'leap') {
      this.applyBoneEuler(this.spine2, 0.32, 0, 0);
      this.applyBoneEuler(this.rArm, -1.75, 0.2, -0.3);
      this.applyBoneEuler(this.rForeArm, -0.35, 0, 0);
      this.applyBoneEuler(this.lArm, -1.15, -0.35, 0.55);
      this.applyBoneEuler(this.lForeArm, -0.4, 0, 0);
    } else if (state === 'parry') {
      const snap = smooth01(this.stateT / 0.12);
      this.applyBoneEuler(this.spine2, -0.08 * snap, 0.36 * snap, 0);
      this.applyBoneEuler(this.rArm, lerp(-0.52, -1.02, snap), 0.52, -0.35);
      this.applyBoneEuler(this.rForeArm, -0.72, 0, 0);
      this.applyBoneEuler(this.lArm, -0.72, -0.38, 0.32);
      this.applyBoneEuler(this.lForeArm, -0.52, 0, 0);
    } else if (state === 'hit') {
      this.applyBoneEuler(this.spine2, -0.36 * (0.4 + 0.6 * rc), 0.28, -0.18);
      this.applyBoneEuler(this.head, 0.2 * rc, -0.2, 0.1);
      this.applyBoneEuler(this.rArm, -0.25, -0.55, 0.58);
      this.applyBoneEuler(this.lArm, -0.22, 0.55, -0.52);
    } else {
      // Drunken-master Sith guard with arm swing counter to the stride
      this.applyBoneEuler(this.rArm, -0.52 + drunkSway * 1.1 + stride * 0.2, 0.32 + Math.sin(time * 2.1) * 0.16, -0.28);
      this.applyBoneEuler(this.rForeArm, -0.58, 0, 0);
      this.applyBoneEuler(this.rHand, Math.sin(time * 3.8) * 0.24, 0, 0);
      this.applyBoneEuler(this.lArm, -0.34 - stride * 0.34, -0.24, 0.36 + drunkSway);
      this.applyBoneEuler(this.lForeArm, -0.48 - Math.max(0, stride) * 0.2, 0, 0);
    }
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
  private phaseOffset: number;

  constructor(isMobile = false, phaseOffset = 0) {
    this.phaseOffset = phaseOffset;
    this.group.add(this.bodyPivot);

    // Lightweight immediate Phase I armor silhouette fallback while GLB loads
    const white = new THREE.MeshStandardMaterial({ color: 0xeaf0f6, roughness: 0.32, metalness: 0.24 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.65, metalness: 0.22 });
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

    // Procedural DC-15A Clone Blaster Rifle held at ready across chest
    const gunmetal = new THREE.MeshStandardMaterial({ color: 0x1e222a, roughness: 0.38, metalness: 0.82 });
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, 0.46), gunmetal);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.72, 8).rotateX(Math.PI * 0.5), gunmetal);
    barrel.position.set(0, 0.015, 0.48);
    const shroud = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.055, 0.34), gunmetal);
    shroud.position.set(0, 0.01, 0.36);
    this.muzzleAnchor.position.set(0, 0.015, 0.86);
    this.rifleGroup.add(stock, barrel, shroud, this.muzzleAnchor);
    this.rifleGroup.position.set(-0.22, 1.18, 0.28);
    this.rifleGroup.rotation.set(0.12, 0.26, -0.08);
    this.bodyPivot.add(this.rifleGroup);

    void loadCloneP1AotcSource(isMobile).then((src) => {
      if (!src) return;
      const m = src.scene.clone(true);
      m.scale.setScalar(src.scale);
      m.position.copy(src.offset);
      protectCustomShaderObject(m);
      this.bodyPivot.add(m);
      this.fallback.visible = false;
    });
  }

  getMuzzleWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return this.muzzleAnchor.getWorldPosition(out);
  }

  syncPose(time: number, state: CharPoseState, dt = 0.016): void {
    const t = time + this.phaseOffset;
    if (state === 'dead') {
      this.motion.update(this.bodyPivot, t, state, dt);
      return;
    }
    // Blended patrol stride / breathing idle / shot kick / hit stagger (no snapping)
    this.motion.update(this.bodyPivot, t, state, dt);
    this.bodyPivot.rotation.z += Math.sin(t * 0.85) * 0.012;
    // Rifle: ready sway, shouldered aim when shooting, recoil kick
    const aimK = clamp(dt * 12, 0, 1);
    const wantX = state === 'shoot' ? -0.04 - Math.max(0, Math.sin(t * 9)) * 0.08 : 0.12 + Math.sin(t * 1.9) * 0.03;
    this.rifleGroup.rotation.x = lerp(this.rifleGroup.rotation.x, wantX, aimK);
    this.rifleGroup.rotation.y = lerp(this.rifleGroup.rotation.y, state === 'shoot' ? 0.06 : 0.26 + Math.sin(t * 0.7) * 0.08, aimK);
  }
  private motion = new RigidMotion(8.4, 0.075, 0.05, 0.06);
}
