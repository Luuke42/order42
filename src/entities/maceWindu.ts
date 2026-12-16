import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Avatar } from './avatar';
import { assetUrl } from '../core/assetUrl';
import { protectCustomShaderObject } from './fotgModels';

interface MaceWinduSource {
  scene: THREE.Object3D;
  scale: number;
  yawFix: number;
  offset: THREE.Vector3;
}

let sourceCache: MaceWinduSource | null = null;
let sourcePending: Promise<MaceWinduSource | null> | null = null;

function cleanBoneName(name: string): string {
  return name.replace(/^mixamorig:/i, '').split('_')[0];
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

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vFrom = new THREE.Vector3();
const _vTo = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vLeft = new THREE.Vector3();
const _vFwd = new THREE.Vector3();
const _qRot = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _qBody = new THREE.Quaternion();
const _qTarget = new THREE.Quaternion();
const _qId = new THREE.Quaternion();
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
  const localDelta = _qParent.clone().invert().multiply(_qRot).multiply(_qParent);
  bone.quaternion.premultiply(localDelta);
  bone.updateMatrixWorld(true);
}

function setBoneWorldQuat(bone: THREE.Bone | null, worldQuat: THREE.Quaternion): void {
  if (!bone || !bone.parent) return;
  bone.parent.getWorldQuaternion(_qParent);
  bone.quaternion.copy(_qParent.invert().multiply(worldQuat));
  bone.updateMatrixWorld(true);
}

/**
 * Playable rigged Mace Windu character skin (`assets/fotg/mace_windu.glb`).
 * Retargets Mixamo humanoid bones cleanly onto `Avatar`'s locomotion, Force powers, and combat IK.
 * Supports `setMissingRightArm(true)` for Acts I & II (collapsed RightForeArm/RightHand + seared dark tunic wrap).
 */
export class MaceWinduSkin {
  readonly group = new THREE.Group();
  readonly model: THREE.Object3D;

  private hips: THREE.Bone | null = null;
  private spine: THREE.Bone | null = null;
  private spine1: THREE.Bone | null = null;
  private spine2: THREE.Bone | null = null;
  private neck: THREE.Bone | null = null;
  private head: THREE.Bone | null = null;

  private armL: THREE.Bone | null = null;
  private foreArmL: THREE.Bone | null = null;
  private handL: THREE.Bone | null = null;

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
  private headRestBodyQuat = new THREE.Quaternion();
  private footLRestBodyQuat = new THREE.Quaternion();
  private footRRestBodyQuat = new THREE.Quaternion();

  private missingRightArm = false;
  private stumpWrap: THREE.Group | null = null;

  constructor(src: MaceWinduSource) {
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

    this.armL = byBase.get('LeftArm') ?? null;
    this.foreArmL = byBase.get('LeftForeArm') ?? null;
    this.handL = byBase.get('LeftHand') ?? null;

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
      this.armL,
      this.foreArmL,
      this.handL,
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
    if (this.head) this.head.getWorldQuaternion(this.headRestBodyQuat);
    if (this.footL) this.footL.getWorldQuaternion(this.footLRestBodyQuat);
    if (this.footR) this.footR.getWorldQuaternion(this.footRRestBodyQuat);

    this.buildRightStumpWrap();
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

  setMissingRightArm(missing: boolean): void {
    this.missingRightArm = missing;
    this.applyMissingRightArmScale();
  }

  isMissingRightArm(): boolean {
    return this.missingRightArm;
  }

  private applyMissingRightArmScale(): void {
    const s = this.missingRightArm ? 0.0001 : 1;
    if (this.foreArmR) {
      this.foreArmR.scale.setScalar(s);
    }
    if (this.handR) {
      this.handR.scale.setScalar(s);
    }
    if (this.stumpWrap) {
      this.stumpWrap.visible = this.missingRightArm;
    }
  }

  getLeftHandWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    if (this.handL) return this.handL.getWorldPosition(out);
    return this.group.getWorldPosition(out);
  }

  getRightHandWorldPosition(out: THREE.Vector3): THREE.Vector3 {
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

    // 1. Hips orientation + vertical stride bounce
    if (this.hips) {
      av.hips.getWorldPosition(_vA);
      const localHipsY = _vB.copy(_vA).applyMatrix4(_mBasis.copy(av.body.matrixWorld).invert()).y;
      const dyBody = Math.max(-0.55, Math.min(0.28, localHipsY - this.hipsRestBodyY));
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

    // 2. Spine Chain
    rotateBoneWorldDir(this.spine, this.spine1, av.hips, av.spine[0]);
    rotateBoneWorldDir(this.spine1, this.spine2, av.spine[0], av.spine[1]);
    rotateBoneWorldDir(this.spine2, this.neck ?? this.head, av.spine[1], av.head);

    // 3. Head tracking
    if (this.head) {
      av.head.getWorldPosition(_vB);
      av.spine[2].getWorldPosition(_vA);
      _vUp.subVectors(_vB, _vA);
      if (_vUp.lengthSq() < 1e-6) _vUp.set(0, 1, 0).applyQuaternion(_qBody);
      else _vUp.normalize();

      av.arm.L[0].getWorldPosition(_vFrom);
      av.arm.R[0].getWorldPosition(_vTo);
      _vLeft.subVectors(_vFrom, _vTo);
      _vLeft.addScaledVector(_vUp, -_vLeft.dot(_vUp));
      if (_vLeft.lengthSq() < 1e-6) _vLeft.set(1, 0, 0).applyQuaternion(_qBody);
      else _vLeft.normalize();

      _vFwd.crossVectors(_vLeft, _vUp).normalize();
      _vUp.crossVectors(_vFwd, _vLeft).normalize();
      _mBasis.makeBasis(_vLeft, _vUp, _vFwd);
      _qTarget.setFromRotationMatrix(_mBasis).multiply(this.headRestBodyQuat);
      setBoneWorldQuat(this.head, _qTarget);
    }

    // 4. Arms (left arm always intact; right upper arm moves naturally even with severed forearm!)
    rotateBoneWorldDir(this.armL, this.foreArmL, av.arm.L[0], av.arm.L[1]);
    rotateBoneWorldDir(this.foreArmL, this.handL, av.arm.L[1], av.arm.L[2]);
    rotateBoneWorldDir(this.armR, this.foreArmR, av.arm.R[0], av.arm.R[1]);
    if (!this.missingRightArm) {
      rotateBoneWorldDir(this.foreArmR, this.handR, av.arm.R[1], av.arm.R[2]);
    }

    // 5. Legs + planted boots
    rotateBoneWorldDir(this.upLegL, this.legL, av.leg.L[0], av.leg.L[1]);
    rotateBoneWorldDir(this.legL, this.footL, av.leg.L[1], av.leg.L[2]);
    rotateBoneWorldDir(this.upLegR, this.legR, av.leg.R[0], av.leg.R[1]);
    rotateBoneWorldDir(this.legR, this.footR, av.leg.R[1], av.leg.R[2]);

    if (this.footL) {
      _qTarget.copy(_qBody).multiply(this.footLRestBodyQuat);
      setBoneWorldQuat(this.footL, _qTarget);
    }
    if (this.footR) {
      _qTarget.copy(_qBody).multiply(this.footRRestBodyQuat);
      setBoneWorldQuat(this.footR, _qTarget);
    }

    // Re-apply missing right forearm collapse cleanly after retargeting
    this.applyMissingRightArmScale();
  }
}
