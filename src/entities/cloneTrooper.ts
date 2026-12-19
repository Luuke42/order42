import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Avatar } from './avatar';
import { assetUrl } from '../core/assetUrl';
import { clamp, smoothstep } from '../core/math';
import {
  isFotgUltraLowMode,
  protectCustomShaderObject,
  runSerializedMobile,
  stripSecondaryPbrMapsOnMobile,
} from './fotgModels';
import { aimBoneBodyDir, applyBoneBodyEuler, solveArmBodyIK } from './autoRig';

export type CloneGuardVariant = 'clone_p2' | 'clone_p1';

interface CloneSource {
  scene: THREE.Object3D;
  scale: number;
  yawFix: number;
  offset: THREE.Vector3;
}

const CLONE_FILES: Record<CloneGuardVariant, string> = {
  clone_p2: 'assets/fotg/clone_p2_guard.glb',
  clone_p1: 'assets/fotg/clone_p1_guard.glb',
};

const sourceCache: Partial<Record<CloneGuardVariant, CloneSource>> = {};
const sourcePending: Partial<Record<CloneGuardVariant, Promise<CloneSource | null>>> = {};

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
    // Ignore cross-origin / non-drawable image sources
  }
}

export async function loadCloneTrooperSource(
  variant: CloneGuardVariant,
  isMobile = false,
): Promise<CloneSource | null> {
  const cached = sourceCache[variant];
  if (cached) return cached;

  const ultraLow = isFotgUltraLowMode();
  const lowMem = isMobile || ultraLow;
  let pending = sourcePending[variant];
  if (!pending) {
    const loader = new GLTFLoader();
    pending = runSerializedMobile(lowMem, () =>
      loader
        // Resolve through assetUrl() at load time so window.__ASSET_BASE__ (GitHub Pages ./public/)
        // is always honored (fixes the hardcoded './assets/...' 404).
        .loadAsync(assetUrl(CLONE_FILES[variant]))
        .then((gltf) => {
          const scene = gltf.scene;
          scene.traverse((obj) => {
            const sm = obj as THREE.SkinnedMesh;
            if ((obj as THREE.Mesh).isMesh) {
              obj.castShadow = !lowMem;
              obj.receiveShadow = true;
              if (sm.isSkinnedMesh) {
                sm.frustumCulled = false;
              }
              const mats = Array.isArray(sm.material) ? sm.material : [sm.material];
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
                  std.envMapIntensity = 1.25;
                  std.needsUpdate = true;
                }
              }
            }
          });

        scene.updateMatrixWorld(true);
        // Measure true humanoid height & ground plane directly from the rigged skeleton bones
        // (FBX->GLTF SkinnedMesh bounding boxes include huge unskinned node transforms and are unreliable!)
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
          const base = o.name.split('_')[0];
          if (base === 'Hips' && !hipsBone) hipsBone = o;
          else if (base === 'LeftFoot' && !footBone) footBone = o;
          else if (base === 'LeftToeBase' && !toeBone) toeBone = o;
        });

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
          // Account for ~3% boot-sole thickness below LeftToeBase joint
          groundY = minBoneY - rawH * 0.03;
          rawH = rawH * 1.03;
        }
        const scale = 1.82 / rawH;

        // Self-calibrate facing (+Z) using LeftFoot -> LeftToeBase world direction
        let yawFix = 0;
        if (footBone && toeBone) {
          const fp = new THREE.Vector3();
          const tp = new THREE.Vector3();
          (footBone as THREE.Object3D).getWorldPosition(fp);
          (toeBone as THREE.Object3D).getWorldPosition(tp);
          if (tp.z - fp.z < -0.001) {
            yawFix = Math.PI;
          }
        }

        const cosY = Math.cos(yawFix);
        const offset = new THREE.Vector3(-cx * scale * cosY, -groundY * scale, -cz * scale * cosY);
        const src: CloneSource = { scene, scale, yawFix, offset };
        sourceCache[variant] = src;
        return src;
      })
      .catch((e) => {
        console.warn(`Clone Trooper GLB load fallback (${variant}):`, e);
        return null;
      }),
    );
    sourcePending[variant] = pending;
  }
  return pending;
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

function aimBoneWorldDir(
  bone: THREE.Bone | null,
  boneChild: THREE.Object3D | null,
  worldDir: THREE.Vector3,
  weight = 1,
): void {
  if (!bone || !boneChild || !bone.parent) return;
  bone.getWorldPosition(_vA);
  boneChild.getWorldPosition(_vB);
  _vFrom.subVectors(_vB, _vA);
  if (_vFrom.lengthSq() < 1e-10 || worldDir.lengthSq() < 1e-10) return;

  _vTo.copy(worldDir).normalize();
  _qRot.setFromUnitVectors(_vFrom.normalize(), _vTo);
  if (weight < 1) _qRot.slerp(_qId, 1 - weight);
  bone.parent.getWorldQuaternion(_qParent);
  _qParentInv.copy(_qParent).invert();
  _qLocalDelta.copy(_qParentInv).multiply(_qRot).multiply(_qParent);
  bone.quaternion.premultiply(_qLocalDelta);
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
 * Retargetable 3D Phase I / Phase II Coruscant Guard Clone Trooper rigged skin.
 * Attaches inside `Avatar.body` and aligns its humanoid skeleton in real time to `Avatar`'s
 * walk/sprint locomotion, cover crouch, blaster-rifle IK aim, Force-grab flail, and ragdoll physics.
 */
export class CloneTrooperSkin {
  readonly group = new THREE.Group();
  readonly model: THREE.Object3D;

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

  constructor(src: CloneSource) {
    this.model = SkeletonUtils.clone(src.scene);
    this.model.scale.setScalar(src.scale);
    this.model.rotation.y = src.yawFix;
    this.model.position.copy(src.offset);
    protectCustomShaderObject(this.model);
    this.group.add(this.model);

    const byBase = new Map<string, THREE.Bone>();
    this.model.traverse((o) => {
      if ((o as THREE.Bone).isBone) {
        const base = o.name.split('_')[0];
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

    // Measure rest-pose body-space transforms at identity group transform
    this.group.position.set(0, 0, 0);
    this.group.quaternion.identity();
    this.group.scale.set(1, 1, 1);
    this.group.updateMatrixWorld(true);

    if (this.hips) {
      this.hipsRestLocalPos.copy(this.hips.position);
      this.hips.getWorldPosition(_vA);
      this.hipsRestBodyY = _vA.y;
      this.hips.getWorldQuaternion(this.hipsRestBodyQuat);
      if (this.hips.parent) {
        this.hips.parent.getWorldScale(_vB);
        this.hipsParentWorldScale = Math.max(1e-5, Math.abs(_vB.y));
      }
    }
    if (this.spine) this.spine.getWorldQuaternion(this.spineRestBodyQuat);
    if (this.spine1) this.spine1.getWorldQuaternion(this.spine1RestBodyQuat);
    if (this.spine2) this.spine2.getWorldQuaternion(this.spine2RestBodyQuat);
    if (this.neck) this.neck.getWorldQuaternion(this.neckRestBodyQuat);
    if (this.head) this.head.getWorldQuaternion(this.headRestBodyQuat);
    if (this.footL) this.footL.getWorldQuaternion(this.footLRestBodyQuat);
    if (this.footR) this.footR.getWorldQuaternion(this.footRRestBodyQuat);
  }

  getRightHandWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    if (this.handR) {
      return this.handR.getWorldPosition(out);
    }
    return this.group.getWorldPosition(out);
  }

  getLeftHandWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    if (this.handL) {
      return this.handL.getWorldPosition(out);
    }
    return this.group.getWorldPosition(out);
  }

  getRightHandWorldQuaternion(out: THREE.Quaternion): THREE.Quaternion {
    if (this.handR) {
      return this.handR.getWorldQuaternion(out);
    }
    return this.group.getWorldQuaternion(out);
  }

  /** Align the Clone Trooper's rigged armor skeleton to `av`'s animated + IK-aimed pose. */
  syncFromAvatar(av: Avatar): void {
    for (const b of this.controlledBones) {
      const rq = this.restLocalQuats.get(b);
      if (rq) b.quaternion.copy(rq);
    }
    if (this.hips) {
      this.hips.position.copy(this.hipsRestLocalPos);
    }
    this.group.updateMatrixWorld(true);
    this.group.getWorldQuaternion(_qBody);

    // 1. Pelvis / Hips orientation + full 3D center-of-mass transfer from av.hips
    if (this.hips) {
      av.hips.getWorldPosition(_vA);
      // Convert av.hips position into av.body local space to track walk bounce, crouch & lunge weight cleanly
      const localHips = _vB.copy(_vA).applyMatrix4(_mBasis.copy(av.body.matrixWorld).invert());
      const avStandingHipY = 0.94;
      const scaleH = this.hipsRestBodyY / avStandingHipY;
      const dxBody = Math.max(-0.22, Math.min(0.22, localHips.x * scaleH));
      const dyBody = Math.max(-0.55, Math.min(0.28, (localHips.y - avStandingHipY) * scaleH));
      const dzBody = Math.max(-0.26, Math.min(0.26, localHips.z * scaleH));
      this.hips.position.x = this.hipsRestLocalPos.x + dxBody / this.hipsParentWorldScale;
      this.hips.position.y = this.hipsRestLocalPos.y + dyBody / this.hipsParentWorldScale;
      this.hips.position.z = this.hipsRestLocalPos.z + dzBody / this.hipsParentWorldScale;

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

    // 3. Armored Phase I / II Helmet Neck & Head tracking from av.head's true 3-axis world basis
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

    // 4. Clavicles (22-28% elevation & protraction follow so shouldered rifles never pinch deltoids)
    driveClavicleFromArm(this.shoulderL, 1, _qSpine2, av.arm.L[0], av.arm.L[1]);
    driveClavicleFromArm(this.shoulderR, -1, _qSpine2, av.arm.R[0], av.arm.R[1]);

    // 5. Left & Right Arms (handles A-pose -> T-pose / two-handed blaster rifle IK automatically!)
    rotateBoneWorldDir(this.armL, this.foreArmL, av.arm.L[0], av.arm.L[1]);
    rotateBoneWorldDir(this.foreArmL, this.handL, av.arm.L[1], av.arm.L[2]);
    rotateBoneWorldDir(this.armR, this.foreArmR, av.arm.R[0], av.arm.R[1]);
    rotateBoneWorldDir(this.foreArmR, this.handR, av.arm.R[1], av.arm.R[2]);

    // 6. Left & Right Legs + smooth height-blended ankle roll & stride heel-strike / toe-off pitch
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

    // Anti-sink sole clamp: keep both armored boots flush on av.root floor plane
    if (this.hips) {
      this.group.updateMatrixWorld(true);
      const baseFootOff = 0.055;
      let worstSink = 0;
      if (this.footL) {
        this.footL.getWorldPosition(_vFrom);
        av.root.worldToLocal(_vFrom);
        if (_vFrom.y - baseFootOff < worstSink) worstSink = _vFrom.y - baseFootOff;
      }
      if (this.footR) {
        this.footR.getWorldPosition(_vTo);
        av.root.worldToLocal(_vTo);
        if (_vTo.y - baseFootOff < worstSink) worstSink = _vTo.y - baseFootOff;
      }
      if (worstSink < -0.002) {
        this.hips.position.y += Math.min(0.42, -worstSink) / this.hipsParentWorldScale;
        this.group.updateMatrixWorld(true);
      }
    }
  }

  /** Apply a clean standing two-handed Republic guard patrol stance in character world space for hangar deck sentries. */
  poseHangarGuard(): void {
    for (const b of this.controlledBones) {
      const rq = this.restLocalQuats.get(b);
      if (rq) b.quaternion.copy(rq);
    }
    this.group.position.set(0, 0, 0);
    this.group.quaternion.identity();
    this.group.scale.set(1, 1, 1);
    this.group.updateMatrixWorld(true);

    _vA.set(-0.17, 1.22, 0.24);
    _vB.set(-0.44, 0.96, -0.10);
    solveArmBodyIK(this.armR, this.foreArmR, this.handR, this.group, _vA, _vB, 1);
    _vA.set(0.02, 1.19, 0.46);
    _vB.set(0.40, 0.98, 0.14);
    solveArmBodyIK(this.armL, this.foreArmL, this.handL, this.group, _vA, _vB, 1);

    this.group.updateMatrixWorld(true);
    this.model.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) {
        (o as THREE.SkinnedMesh).skeleton?.update();
      }
    });
  }

  /**
   * Subtle live idle breathing, rifle-ready micro-sway, and helmet head scanning for hangar deck sentries
   * and 3D Showcase guards.
   */
  updateHangarGuardIdle(time: number, actionActive = false, carbine?: THREE.Object3D | null): void {
    for (const b of this.controlledBones) {
      const rq = this.restLocalQuats.get(b);
      if (rq) b.quaternion.copy(rq);
    }
    if (this.hips) {
      this.hips.position.copy(this.hipsRestLocalPos);
    }
    this.group.updateMatrixWorld(true);
    this.group.getWorldQuaternion(_qBody);

    const breathPhase = Math.sin(time * 1.25);
    const breath2 = Math.sin(time * 1.25 - 0.55);
    const breathe = breathPhase * 0.020;
    const weightShift = Math.sin(time * 0.46);
    const scanYaw = actionActive ? Math.sin(time * 0.95) * 0.22 : Math.sin(time * 0.48) * 0.14;
    const scanPitch = actionActive ? -0.04 + Math.sin(time * 1.15) * 0.036 : Math.sin(time * 0.62) * 0.030;

    if (this.hips) {
      const drop = actionActive ? 0.045 : 0.008;
      this.hips.position.x = this.hipsRestLocalPos.x + (weightShift * (actionActive ? 0.020 : 0.015)) / this.hipsParentWorldScale;
      this.hips.position.y = this.hipsRestLocalPos.y - (drop - breathPhase * 0.006) / this.hipsParentWorldScale;
    }

    const blade = actionActive ? 0.22 : 0;
    applyBoneBodyEuler(this.hips, this.restLocalQuats.get(this.hips!), this.group, actionActive ? 0.04 : 0, actionActive ? -0.16 + weightShift * 0.04 : weightShift * 0.03, weightShift * 0.028);
    applyBoneBodyEuler(this.spine, this.restLocalQuats.get(this.spine!), this.group, breathe * 0.55 + (actionActive ? 0.04 : 0), (actionActive ? 0.06 : 0) + blade * 0.45, -weightShift * 0.015);
    applyBoneBodyEuler(this.spine1, this.restLocalQuats.get(this.spine1!), this.group, breath2 * 0.022 + (actionActive ? 0.04 : 0), scanYaw * 0.14 + (actionActive ? 0.06 : 0) + blade * 0.35, -weightShift * 0.012);
    applyBoneBodyEuler(this.spine2, this.restLocalQuats.get(this.spine2!), this.group, breathe * 1.1 + (actionActive ? 0.06 : 0), scanYaw * 0.20 + (actionActive ? 0.06 : 0) + blade * 0.25, 0);
    applyBoneBodyEuler(this.neck, this.restLocalQuats.get(this.neck!), this.group, scanPitch * 0.35, scanYaw * 0.36 - blade * 0.45, 0);
    applyBoneBodyEuler(this.head, this.restLocalQuats.get(this.head!), this.group, scanPitch * 0.65, scanYaw * 0.64 - blade * 0.60, -weightShift * 0.02);

    // Subtle clavicle poise & ribcage breath expansion
    applyBoneBodyEuler(this.shoulderR, this.restLocalQuats.get(this.shoulderR!), this.group, 0, actionActive ? 0.15 : 0.06, -(actionActive ? 0.08 : 0.02) - breathPhase * 0.028);
    applyBoneBodyEuler(this.shoulderL, this.restLocalQuats.get(this.shoulderL!), this.group, 0, actionActive ? -0.15 : -0.06, (actionActive ? 0.07 : 0.02) + breathPhase * 0.028);

    // Athletic combat alert stance vs poised Republic sentry footing + flat grounded boots
    if (actionActive) {
      aimBoneBodyDir(this.upLegL, this.legL, this.group, _vFrom.set(0.14 + weightShift * 0.02, -0.92, 0.30), 1);
      aimBoneBodyDir(this.legL, this.footL, this.group, _vFrom.set(0.10, -0.98, -0.14), 1);
      aimBoneBodyDir(this.upLegR, this.legR, this.group, _vFrom.set(-0.18 + weightShift * 0.02, -0.91, -0.32), 1);
      aimBoneBodyDir(this.legR, this.footR, this.group, _vFrom.set(-0.12, -0.97, -0.16), 1);
    } else {
      aimBoneBodyDir(this.upLegL, this.legL, this.group, _vFrom.set(0.08 + weightShift * 0.015, -0.99, 0.05), 1);
      aimBoneBodyDir(this.legL, this.footL, this.group, _vFrom.set(0.04, -0.994, -0.05), 1);
      aimBoneBodyDir(this.upLegR, this.legR, this.group, _vFrom.set(-0.08 + weightShift * 0.015, -0.99, -0.04), 1);
      aimBoneBodyDir(this.legR, this.footR, this.group, _vFrom.set(-0.04, -0.994, -0.05), 1);
    }
    if (this.footL) {
      _qTarget.copy(_qBody).multiply(this.footLRestBodyQuat);
      setBoneWorldQuat(this.footL, _qTarget);
    }
    if (this.footR) {
      _qTarget.copy(_qBody).multiply(this.footRRestBodyQuat);
      setBoneWorldQuat(this.footR, _qTarget);
    }

    const sway = Math.sin(time * 1.25) * 0.022;

    if (actionActive) {
      // Combat alert shouldered DC-15S stance (pistol grip at right chest/shoulder, left hand on forward shroud)
      _vA.set(-0.16, 1.35 + sway * 0.25, 0.22);
      _vB.set(-0.44, 1.00, -0.14);
      solveArmBodyIK(this.armR, this.foreArmR, this.handR, this.group, _vA, _vB, 1);
      _vA.set(-0.08, 1.36 + sway * 0.15, 0.49);
      _vB.set(0.38, 1.04, 0.16);
      solveArmBodyIK(this.armL, this.foreArmL, this.handL, this.group, _vA, _vB, 1);
    } else {
      // Standing Republic hangar guard chest-ready stance
      _vA.set(-0.17, 1.22 + sway * 0.20, 0.24);
      _vB.set(-0.44, 0.96, -0.10);
      solveArmBodyIK(this.armR, this.foreArmR, this.handR, this.group, _vA, _vB, 1);
      _vA.set(0.02, 1.19 + sway * 0.20, 0.46);
      _vB.set(0.40, 0.98, 0.14);
      solveArmBodyIK(this.armL, this.foreArmL, this.handL, this.group, _vA, _vB, 1);
    }

    if (carbine && this.handR && this.handL && carbine.parent) {
      this.group.updateMatrixWorld(true);
      this.handR.getWorldPosition(_vA);
      this.handL.getWorldPosition(_vB);
      _vFrom.subVectors(_vB, _vA);
      if (_vFrom.lengthSq() > 1e-4) {
        _vFrom.normalize();
        _vTo.copy(_vA);
        carbine.parent.worldToLocal(_vTo);
        carbine.position.copy(_vTo);
        carbine.parent.getWorldQuaternion(_qParent);
        _qParentInv.copy(_qParent).invert();
        _vFwd.copy(_vFrom).applyQuaternion(_qParentInv).normalize();
        _vUp.set(0, 1, 0).applyQuaternion(_qBody).applyQuaternion(_qParentInv);
        _vLeft.crossVectors(_vUp, _vFwd);
        if (_vLeft.lengthSq() < 1e-6) _vLeft.set(1, 0, 0);
        else _vLeft.normalize();
        _vUp.crossVectors(_vFwd, _vLeft).normalize();
        _mBasis.makeBasis(_vLeft, _vUp, _vFwd);
        carbine.quaternion.setFromRotationMatrix(_mBasis);
      }
    }
  }
}

/** Build a lightweight DC-15S blaster carbine (origin centered at pistol grip, muzzle +Z). */
function buildStaticDc15Carbine(): THREE.Group {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0x222730, metalness: 0.74, roughness: 0.34 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x4e586a, metalness: 0.84, roughness: 0.30 });
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.030, 0.10, 0.042), metal);
  grip.position.set(0, -0.04, 0);
  grip.rotation.x = -0.24;
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.075, 0.20), metal);
  stock.position.set(0, 0.015, -0.10);
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.074, 0.28), metal);
  receiver.position.set(0, 0.025, 0.14);
  const shroud = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.052, 0.18), steel);
  shroud.position.set(0, 0.022, 0.35);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.020, 0.24, 8).rotateX(Math.PI * 0.5), metal);
  barrel.position.set(0, 0.024, 0.40);
  const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.18, 8).rotateX(Math.PI * 0.5), steel);
  scope.position.set(0, 0.072, 0.12);
  g.add(grip, stock, receiver, shroud, barrel, scope);
  return g;
}

export async function buildStaticHangarCloneGuard(
  variant: CloneGuardVariant,
  isMobile = false,
): Promise<THREE.Group | null> {
  const src = await loadCloneTrooperSource(variant, isMobile);
  if (!src) return null;
  const skin = new CloneTrooperSkin(src);
  skin.poseHangarGuard();

  const carbine = buildStaticDc15Carbine();
  const handRPos = new THREE.Vector3();
  const handLPos = new THREE.Vector3();
  skin.getRightHandWorldPosition(handRPos);
  skin.getLeftHandWorldPosition(handLPos);
  const aimDir = handLPos.clone().sub(handRPos);
  if (aimDir.lengthSq() < 1e-4) {
    aimDir.set(0.18, 0.02, 0.98);
  } else {
    aimDir.normalize();
  }
  carbine.position.copy(handRPos);
  const side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), aimDir).normalize();
  const up = new THREE.Vector3().crossVectors(aimDir, side).normalize();
  carbine.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up, aimDir));
  skin.group.add(carbine);

  // Expose subtle idle breathing & head-scan update hook for hangar sentries and Showcase
  skin.group.userData.cloneSkin = skin;
  skin.group.userData.carbine = carbine;
  skin.group.userData.updateIdle = (time: number, actionActive = false) => {
    skin.updateHangarGuardIdle(time, actionActive, carbine);
  };
  return skin.group;
}

/** Drive subtle breathing & head-scan animation on any guard built by `buildStaticHangarCloneGuard`. */
export function updateHangarCloneGuard(guard: THREE.Object3D | null | undefined, time: number, actionActive = false): void {
  const fn = guard?.userData?.updateIdle as ((t: number, act?: boolean) => void) | undefined;
  if (fn) fn(time, actionActive);
}
