import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Avatar } from './avatar';
import { assetUrl } from '../core/assetUrl';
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
let samuraiSourceCache: THREE.Object3D | null = null;
let samuraiSourcePending: Promise<THREE.Object3D | null> | null = null;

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

export async function loadSamuraiJediSource(isMobile = false): Promise<THREE.Object3D | null> {
  if (samuraiSourceCache) return samuraiSourceCache;
  if (!samuraiSourcePending) {
    const loader = new GLTFLoader();
    samuraiSourcePending = loader
      .loadAsync(assetUrl('assets/campaign/samurai_jedi.glb'))
      .then((gltf) => {
        const scene = gltf.scene;
        scene.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (m.isMesh) {
            m.castShadow = !isMobile;
            m.receiveShadow = true;
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            for (const mat of mats) {
              if (mat && (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
                const std = mat as THREE.MeshStandardMaterial;
                if (isMobile) {
                  downscaleTexIfMobile(std.map, 512);
                  downscaleTexIfMobile(std.normalMap, 256);
                  downscaleTexIfMobile(std.roughnessMap, 256);
                } else {
                  for (const t of [std.map, std.normalMap, std.roughnessMap]) {
                    if (t) {
                      t.anisotropy = 8;
                      t.needsUpdate = true;
                    }
                  }
                }
                std.envMapIntensity = 1.1;
                std.side = THREE.DoubleSide;
                std.needsUpdate = true;
              }
            }
          }
        });
        scene.updateMatrixWorld(true);
        protectCustomShaderObject(scene);
        samuraiSourceCache = scene;
        return scene;
      })
      .catch((e) => {
        console.warn('Samurai Jedi GLB load fallback:', e);
        return null;
      });
  }
  return samuraiSourcePending;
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
  readonly boundBoneCount: number;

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
  private samuraiLoading = false;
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
    if (this.spine2) {
      this.spine2RestInv.copy(this.spine2.matrixWorld).invert();
    }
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

  private mountSamuraiParts(src: THREE.Object3D): void {
    if (this.samuraiMounted || !this.spine2 || !this.hips) return;
    this.samuraiMounted = true;
    const cloned = src.clone(true);

    // Prepare bone-local anchor groups using captured rest-pose inverse matrices
    const torsoMount = new THREE.Group();
    torsoMount.name = 'MaceSamuraiTorsoMount';
    const torsoMat = this.spine2RestInv.clone();
    torsoMat.decompose(torsoMount.position, torsoMount.quaternion, torsoMount.scale);
    torsoMount.scale.multiplyScalar(1.03);
    torsoMount.visible = this.samuraiJediOutfit;
    this.spine2.add(torsoMount);
    this.samuraiTorsoMount = torsoMount;

    const hipsMount = new THREE.Group();
    hipsMount.name = 'MaceSamuraiHipsMount';
    const hipsMat = this.hipsRestInv.clone();
    hipsMat.decompose(hipsMount.position, hipsMount.quaternion, hipsMount.scale);
    hipsMount.scale.multiplyScalar(1.03);
    hipsMount.visible = this.samuraiJediOutfit;
    this.hips.add(hipsMount);
    this.samuraiHipsMount = hipsMount;

    // Sort named samurai_jedi.glb parts onto torso vs hips (keep Sombrero & Calzado hidden!)
    const torsoParts: THREE.Object3D[] = [];
    const hipsParts: THREE.Object3D[] = [];
    const hiddenNames = new Set(['sombrero', 'calzado']);
    const torsoNames = new Set(['capa', 'parte_arriba']);
    const hipsNames = new Set(['lompa', 'frasco']);

    cloned.updateMatrixWorld(true);
    cloned.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh) return;
      let cur: THREE.Object3D | null = obj;
      let bucket: 'torso' | 'hips' | 'hide' = 'torso';
      while (cur) {
        const lower = cur.name.toLowerCase();
        if (hiddenNames.has(lower) || lower.includes('sombrero') || lower.includes('calzado')) {
          bucket = 'hide';
          break;
        }
        if (hipsNames.has(lower) || lower.includes('lompa') || lower.includes('frasco')) {
          bucket = 'hips';
          break;
        }
        if (torsoNames.has(lower) || lower.includes('capa') || lower.includes('parte_arriba')) {
          bucket = 'torso';
          break;
        }
        cur = cur.parent;
      }
      if (bucket === 'hide') {
        m.visible = false;
        return;
      }
      const bake = m.clone();
      bake.matrixAutoUpdate = true;
      m.matrixWorld.decompose(bake.position, bake.quaternion, bake.scale);
      if (bucket === 'hips') hipsParts.push(bake);
      else torsoParts.push(bake);
    });

    for (const part of torsoParts) torsoMount.add(part);
    for (const part of hipsParts) hipsMount.add(part);
  }

  setMissingRightArm(missing: boolean): void {
    this.missingRightArm = missing;
    if (missing) this.prostheticDroidArm = false;
    this.applyArmVisualState();
  }

  isMissingRightArm(): boolean {
    return this.missingRightArm;
  }

  /** Equip or remove Mace Windu's metallic Battle-Droid prosthetic right forearm & claw hand (Act III). */
  setProstheticDroidArm(active: boolean): void {
    this.prostheticDroidArm = active;
    if (active) this.missingRightArm = false;
    this.applyArmVisualState();
  }

  isProstheticDroidArm(): boolean {
    return this.prostheticDroidArm;
  }

  /** Equip or remove Mace Windu's Samurai-Jedi garments (samurai_jedi.glb) + Clone Wars General armor kitbash. */
  setSamuraiJediOutfit(active: boolean): void {
    this.samuraiJediOutfit = active;
    for (const p of this.cloneArmorParts) {
      p.visible = active;
    }
    if (this.samuraiTorsoMount) this.samuraiTorsoMount.visible = active;
    if (this.samuraiHipsMount) this.samuraiHipsMount.visible = active;

    if (active && !this.samuraiMounted && !this.samuraiLoading) {
      if (samuraiSourceCache) {
        this.mountSamuraiParts(samuraiSourceCache);
      } else {
        this.samuraiLoading = true;
        void loadSamuraiJediSource(this.isMobile).then((src) => {
          this.samuraiLoading = false;
          if (src) this.mountSamuraiParts(src);
        });
      }
    }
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

    // 5. Legs + planted boots (preserve dynamic kick angle when a foot is lifted high during Typhoon Kick!)
    rotateBoneWorldDir(this.upLegL, this.legL, av.leg.L[0], av.leg.L[1]);
    rotateBoneWorldDir(this.legL, this.footL, av.leg.L[1], av.leg.L[2]);
    rotateBoneWorldDir(this.upLegR, this.legR, av.leg.R[0], av.leg.R[1]);
    rotateBoneWorldDir(this.legR, this.footR, av.leg.R[1], av.leg.R[2]);

    const footLY = av.root.worldToLocal(av.leg.L[2].getWorldPosition(_vA)).y;
    const footRY = av.root.worldToLocal(av.leg.R[2].getWorldPosition(_vB)).y;
    if (this.footL && footLY < 0.38) {
      _qTarget.copy(_qBody).multiply(this.footLRestBodyQuat);
      setBoneWorldQuat(this.footL, _qTarget);
    }
    if (this.footR && footRY < 0.38) {
      _qTarget.copy(_qBody).multiply(this.footRRestBodyQuat);
      setBoneWorldQuat(this.footR, _qTarget);
    }

    // Sync Battle-Droid prosthetic forearm proxy to live retargeted foreArmR before collapsing organic skin
    if (this.prostheticDroidArm && this.foreArmR && this.droidForeArmProxy) {
      this.droidForeArmProxy.position.copy(this.foreArmR.position);
      this.droidForeArmProxy.quaternion.copy(this.foreArmR.quaternion);
    }

    // Re-apply missing / prosthetic right forearm organic collapse cleanly after retargeting
    this.applyArmVisualState();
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

    const breathe = Math.sin(time * 2.1) * 0.025;
    const sway = Math.sin(time * 1.15) * 0.04;

    if (actionActive) {
      const fl = Math.sin(time * 2.6);
      const fl2 = Math.cos(time * 1.9);
      if (this.hips) {
        this.hips.position.y = this.hipsRestLocalPos.y - (0.045 / this.hipsParentWorldScale);
      }
      applyBoneBodyEuler(this.hips, this.restLocalQuats.get(this.hips!), this.group, 0.05, -0.22 + fl2 * 0.08, 0);
      applyBoneBodyEuler(this.spine, this.restLocalQuats.get(this.spine!), this.group, 0.04 + breathe, 0.08, 0);
      applyBoneBodyEuler(this.spine1, this.restLocalQuats.get(this.spine1!), this.group, 0.04 + breathe, 0.10, 0);
      applyBoneBodyEuler(this.spine2, this.restLocalQuats.get(this.spine2!), this.group, 0.02, 0.14 + fl * 0.08, 0);
      applyBoneBodyEuler(this.neck, this.restLocalQuats.get(this.neck!), this.group, -0.02, -0.06, 0);
      applyBoneBodyEuler(this.head, this.restLocalQuats.get(this.head!), this.group, -0.03 + breathe, -0.10 + Math.sin(time * 1.3) * 0.06, 0);

      // Athletic Vaapad Form VII wide duelist stance
      aimBoneBodyDir(this.upLegL, this.legL, this.group, _vFrom.set(0.18, -0.92, 0.34), 1);
      aimBoneBodyDir(this.legL, this.footL, this.group, _vFrom.set(0.12, -0.98, -0.14), 1);
      aimBoneBodyDir(this.upLegR, this.legR, this.group, _vFrom.set(-0.22, -0.90, -0.36), 1);
      aimBoneBodyDir(this.legR, this.footR, this.group, _vFrom.set(-0.14, -0.97, -0.18), 1);

      // Right arm holds purple saber forward in poised Vaapad guard; left arm balanced for Force push
      aimBoneBodyDir(this.armR, this.foreArmR, this.group, _vFrom.set(-0.24, -0.42 + fl * 0.14, 0.87), 1);
      aimBoneBodyDir(this.foreArmR, this.handR, this.group, _vFrom.set(0.28 + fl2 * 0.10, 0.24 + fl * 0.16, 0.92), 1);
      aimBoneBodyDir(this.armL, this.foreArmL, this.group, _vFrom.set(0.32, -0.45 - fl * 0.08, 0.82), 1);
      aimBoneBodyDir(this.foreArmL, this.handL, this.group, _vFrom.set(-0.18, 0.22 + fl2 * 0.08, 0.95), 1);
    } else {
      // Serene Jedi Council Master standing idle with subtle breathing & head scan
      applyBoneBodyEuler(this.hips, this.restLocalQuats.get(this.hips!), this.group, 0, sway * 0.5, 0);
      applyBoneBodyEuler(this.spine, this.restLocalQuats.get(this.spine!), this.group, breathe * 0.6, 0, 0);
      applyBoneBodyEuler(this.spine1, this.restLocalQuats.get(this.spine1!), this.group, breathe * 0.8, -sway * 0.3, 0);
      applyBoneBodyEuler(this.spine2, this.restLocalQuats.get(this.spine2!), this.group, breathe, -sway * 0.3, 0);
      applyBoneBodyEuler(this.head, this.restLocalQuats.get(this.head!), this.group, Math.sin(time * 1.4) * 0.03, Math.sin(time * 0.75) * 0.14, 0);

      aimBoneBodyDir(this.upLegL, this.legL, this.group, _vFrom.set(0.08, -0.99, 0.06), 1);
      aimBoneBodyDir(this.legL, this.footL, this.group, _vFrom.set(0.04, -0.995, -0.06), 1);
      aimBoneBodyDir(this.upLegR, this.legR, this.group, _vFrom.set(-0.08, -0.99, -0.04), 1);
      aimBoneBodyDir(this.legR, this.footR, this.group, _vFrom.set(-0.04, -0.995, -0.06), 1);

      // Relaxed poised Jedi hands at sides / hip saber ready
      aimBoneBodyDir(this.armR, this.foreArmR, this.group, _vFrom.set(-0.18, -0.92, 0.34), 1);
      aimBoneBodyDir(this.foreArmR, this.handR, this.group, _vFrom.set(0.08, -0.58 + breathe, 0.81), 1);
      aimBoneBodyDir(this.armL, this.foreArmL, this.group, _vFrom.set(0.22, -0.95, 0.22), 1);
      aimBoneBodyDir(this.foreArmL, this.handL, this.group, _vFrom.set(-0.04, -0.82, 0.56), 1);
    }

    if (this.prostheticDroidArm && this.foreArmR && this.droidForeArmProxy) {
      this.droidForeArmProxy.position.copy(this.foreArmR.position);
      this.droidForeArmProxy.quaternion.copy(this.foreArmR.quaternion);
    }
    this.applyArmVisualState();
    this.group.updateMatrixWorld(true);
  }
}
