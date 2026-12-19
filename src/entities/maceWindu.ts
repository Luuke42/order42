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
import { aimBoneBodyDir, applyBoneBodyEuler } from './autoRig';
import { applyPbrSurface, getPbrMapSet } from '../world/pbrMaterials';

interface MaceWinduSource {
  scene: THREE.Object3D;
  scale: number;
  yawFix: number;
  offset: THREE.Vector3;
  cyberArmScene?: THREE.Object3D | null;
}

let sourceCache: MaceWinduSource | null = null;
let sourcePending: Promise<MaceWinduSource | null> | null = null;
let cyberArmPending: Promise<THREE.Object3D | null> | null = null;

function loadMaceCyberArmScene(loader: GLTFLoader, isMobile: boolean): Promise<THREE.Object3D | null> {
  const ultraLow = isFotgUltraLowMode();
  const lowMem = isMobile || ultraLow;
  if (!cyberArmPending) {
    cyberArmPending = runSerializedMobile(lowMem, () =>
      loader
        .loadAsync(assetUrl('assets/fotg/mace_cyber_arm.glb'))
        .then((gltf) => {
          const armScene = gltf.scene;
          armScene.traverse((obj) => {
            const m = obj as THREE.Mesh;
            if (!m.isMesh) return;
            m.castShadow = !lowMem;
            m.receiveShadow = true;
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            for (const mat of mats) {
              const std = mat as THREE.MeshStandardMaterial;
              if (!std || !std.isMeshStandardMaterial) continue;
              if (lowMem) {
                downscaleTexIfMobile(std.map, 256);
                downscaleTexIfMobile(std.emissiveMap, 128);
                stripSecondaryPbrMapsOnMobile(std, ultraLow);
              } else {
                for (const t of [std.map, std.normalMap, std.roughnessMap, std.metalnessMap]) {
                  if (t) {
                    t.anisotropy = 8;
                    t.needsUpdate = true;
                  }
                }
              }
              std.envMapIntensity = 1.55;
              std.needsUpdate = true;
            }
          });
          return armScene;
        })
        .catch(() => null),
    );
  }
  return cyberArmPending;
}

function cleanBoneName(name: string): string {
  return name.replace(/^mixamorig[:_]?/i, '').replace(/_\d+$/, '').split('_')[0];
}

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

export async function loadMaceWinduSource(isMobile = false): Promise<MaceWinduSource | null> {
  if (sourceCache) return sourceCache;
  const ultraLow = isFotgUltraLowMode();
  const lowMem = isMobile || ultraLow;
  if (!sourcePending) {
    const loader = new GLTFLoader();
    sourcePending = (async () => {
      const gltf = await runSerializedMobile(lowMem, () => loader.loadAsync(assetUrl('assets/fotg/mace_windu.glb')));
      const cyberArmScene = await loadMaceCyberArmScene(loader, lowMem);
      return [gltf, cyberArmScene] as const;
    })()
      .then(([gltf, cyberArmScene]) => {
        const scene = gltf.scene;
        const convertClothMat = !lowMem ? getPbrMapSet('jediCloth', 8, 8) : null;
        const processMaterial = (mat: THREE.Material): THREE.Material => {
          if (!mat || !(mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) return mat;
          const std = mat as THREE.MeshStandardMaterial;
          const isHead = (std.name || '').toLowerCase().includes('head');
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
            for (const t of [std.map, std.normalMap]) {
              if (t) {
                t.anisotropy = 8;
                t.needsUpdate = true;
              }
            }
          }
          if (isHead) {
            // Natural matte skin on Mace's head (never plastic or metallic)
            std.metalness = 0.0;
            std.metalnessMap = null;
            std.roughnessMap = null;
            std.roughness = 0.76;
            std.envMapIntensity = 0.28;
            std.needsUpdate = true;
            return std;
          }
          // Strip metallic factor (0.916 in GLB) and packed metalness map from Jedi robes/tunic
          std.metalness = 0.0;
          std.metalnessMap = null;
          if (convertClothMat) {
            const clothMat = new THREE.MeshPhysicalMaterial({
              name: std.name,
              color: std.color.clone(),
              map: std.map,
              normalMap: std.normalMap,
              normalScale: new THREE.Vector2(1.05, 1.05),
              aoMap: std.aoMap,
              aoMapIntensity: std.aoMapIntensity,
              emissive: std.emissive.clone(),
              emissiveMap: std.emissiveMap,
              emissiveIntensity: std.emissiveIntensity,
              side: std.side,
              transparent: std.transparent,
              opacity: std.opacity,
              alphaTest: std.alphaTest,
              vertexColors: std.vertexColors,
              metalness: 0.0,
              metalnessMap: null,
              roughness: 0.96,
              roughnessMap: convertClothMat.roughnessMap,
              envMapIntensity: 0.22,
              sheen: 0.52,
              sheenRoughness: 0.86,
              sheenColor: new THREE.Color(0xd2c4aa),
            });
            std.dispose();
            return clothMat;
          }
          std.roughnessMap = null;
          std.roughness = 0.93;
          std.envMapIntensity = 0.22;
          std.needsUpdate = true;
          return std;
        };

        scene.traverse((obj) => {
          const sm = obj as THREE.SkinnedMesh;
          if ((obj as THREE.Mesh).isMesh) {
            obj.castShadow = !lowMem;
            obj.receiveShadow = true;
            if (sm.isSkinnedMesh) {
              sm.frustumCulled = false;
            }
            if (Array.isArray(sm.material)) {
              sm.material = sm.material.map(processMaterial);
            } else if (sm.material) {
              sm.material = processMaterial(sm.material);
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
            const srcN: MaceWinduSource = {
              scene,
              scale: 1,
              yawFix: 0,
              offset: new THREE.Vector3(),
              cyberArmScene,
            };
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

        const src: MaceWinduSource = { scene, scale, yawFix, offset, cyberArmScene };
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

export interface MaceFootGroundInfo {
  leftNormal: THREE.Vector3;
  rightNormal: THREE.Vector3;
  leftGroundH: number;
  rightGroundH: number;
  worldUp: THREE.Vector3;
  grounded: boolean;
}

export interface MaceVehiclePose {
  seatWorld: THREE.Vector3;
  handLWorld: THREE.Vector3;
  handRWorld: THREE.Vector3;
  elbowPoleLWorld: THREE.Vector3;
  elbowPoleRWorld: THREE.Vector3;
  footLWorld: THREE.Vector3;
  footRWorld: THREE.Vector3;
  kneeDirLWorld: THREE.Vector3;
  kneeDirRWorld: THREE.Vector3;
  chassisQuat: THREE.Quaternion;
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
const _ikA = new THREE.Vector3();
const _ikB = new THREE.Vector3();
const _ikC = new THREE.Vector3();
const _ikT = new THREE.Vector3();
const _ikD = new THREE.Vector3();
const _ikP = new THREE.Vector3();
const _ikMid = new THREE.Vector3();
const _ikGoal = new THREE.Vector3();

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

function rotateBoneWorldVec(
  bone: THREE.Bone | null,
  fromVecWorld: THREE.Vector3,
  toVecWorld: THREE.Vector3,
  weight = 1,
): void {
  if (!bone || !bone.parent) return;
  if (fromVecWorld.lengthSq() < 1e-10 || toVecWorld.lengthSq() < 1e-10) return;
  _vFrom.copy(fromVecWorld).normalize();
  _vTo.copy(toVecWorld).normalize();
  _qRot.setFromUnitVectors(_vFrom, _vTo);
  if (weight < 1) _qRot.slerp(_qId, 1 - weight);
  bone.parent.getWorldQuaternion(_qParent);
  _qParentInv.copy(_qParent).invert();
  _qLocalDelta.copy(_qParentInv).multiply(_qRot).multiply(_qParent);
  bone.quaternion.premultiply(_qLocalDelta);
  bone.updateMatrixWorld(true);
}

/** Zero-allocation analytic two-bone IK directly in world space for Mace Windu's Mixamo limbs. */
function solveMixamoTwoBoneIK(
  up: THREE.Bone | null,
  lo: THREE.Bone | null,
  end: THREE.Object3D | null,
  targetWorld: THREE.Vector3,
  poleWorld: THREE.Vector3,
): void {
  if (!up || !lo || !end || !up.parent || !lo.parent) return;
  up.getWorldPosition(_ikA);
  lo.getWorldPosition(_ikB);
  end.getWorldPosition(_ikC);
  const lab = _ikA.distanceTo(_ikB);
  const lbc = _ikB.distanceTo(_ikC);
  if (lab < 1e-4 || lbc < 1e-4) return;

  _ikT.copy(targetWorld).sub(_ikA);
  let dist = _ikT.length();
  if (dist < 1e-4) return;
  dist = Math.min(dist, (lab + lbc) * 0.996);
  dist = Math.max(dist, Math.abs(lab - lbc) + 0.02);

  _ikD.copy(_ikT).normalize();
  const cosA = clamp((lab * lab + dist * dist - lbc * lbc) / (2 * lab * dist), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  _ikP.copy(poleWorld).sub(_ikA);
  _ikP.addScaledVector(_ikD, -_ikP.dot(_ikD));
  if (_ikP.lengthSq() < 1e-8) {
    _ikP.set(0, -1, 0).addScaledVector(_ikD, _ikD.y);
  }
  if (_ikP.lengthSq() < 1e-8) {
    _ikP.set(1, 0, 0).addScaledVector(_ikD, -_ikD.x);
  }
  _ikP.normalize();

  _ikMid.copy(_ikA).addScaledVector(_ikD, cosA * lab).addScaledVector(_ikP, sinA * lab);
  _vFrom.subVectors(_ikB, _ikA);
  _vTo.subVectors(_ikMid, _ikA);
  rotateBoneWorldVec(up, _vFrom, _vTo, 1);

  lo.getWorldPosition(_ikB);
  end.getWorldPosition(_ikC);
  _ikGoal.copy(_ikA).addScaledVector(_ikD, dist);
  _vFrom.subVectors(_ikC, _ikB);
  _vTo.subVectors(_ikGoal, _ikB);
  rotateBoneWorldVec(lo, _vFrom, _vTo, 1);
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
 * Supports `setMissingLeftArm(true)` for Acts I & II (collapsed LeftForeArm/LeftHand + seared dark tunic wrap).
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

  private missingLeftArm = false;
  private prostheticDroidArm = false;
  private smoothAntiSinkLift = 0;
  private stumpWrap: THREE.Group | null = null;
  private droidArmUpperMount: THREE.Group | null = null;
  private droidForeArmProxy: THREE.Group | null = null;
  private droidHandProxy: THREE.Group | null = null;
  private droidHandTip: THREE.Object3D | null = null;

  constructor(src: MaceWinduSource, _isMobile = false) {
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
      if (this.hips.parent) {
        this.hips.parent.getWorldScale(_vB);
        this.hipsParentWorldScale = Math.max(1e-5, Math.abs(_vB.y));
      }
    }
    if (this.spine) this.spine.getWorldQuaternion(this.spineRestBodyQuat);
    if (this.spine1) this.spine1.getWorldQuaternion(this.spine1RestBodyQuat);
    if (this.spine2) {
      this.spine2.getWorldQuaternion(this.spine2RestBodyQuat);
    }
    if (this.neck) this.neck.getWorldQuaternion(this.neckRestBodyQuat);
    if (this.head) this.head.getWorldQuaternion(this.headRestBodyQuat);
    if (this.footL) this.footL.getWorldQuaternion(this.footLRestBodyQuat);
    if (this.footR) this.footR.getWorldQuaternion(this.footRRestBodyQuat);

    // Scan exact rest-pose SkinnedMesh vertex envelope ONCE (zero runtime cost per frame)
    this.env = this.measureRestEnvelope();

    this.buildLeftStumpWrap();
    if (!this.tryAttachCyberArmGlb(src.cyberArmScene ?? null)) {
      this.buildProstheticDroidArm();
    }
  }

  private tryAttachCyberArmGlb(cyberScene: THREE.Object3D | null): boolean {
    if (!cyberScene || !this.armL || !this.foreArmL || !this.handL) return false;
    let srcUpper: THREE.Object3D | null = null;
    let srcFore: THREE.Object3D | null = null;
    cyberScene.traverse((o) => {
      if (!srcUpper && o.name && o.name.startsWith('MaceCyberUpper')) srcUpper = o;
      if (!srcFore && o.name && o.name.startsWith('MaceCyberForearm')) srcFore = o;
    });
    if (!srcUpper || !srcFore) return false;

    this.group.updateMatrixWorld(true);
    const armWs = new THREE.Vector3();
    this.armL.getWorldScale(armWs);
    const invScale = 1 / Math.max(0.01, armWs.y);

    const pElbow = new THREE.Vector3();
    const pWrist = new THREE.Vector3();
    this.foreArmL.getWorldPosition(pElbow);
    this.handL.getWorldPosition(pWrist);
    const foreLen = Math.max(0.22, pElbow.distanceTo(pWrist));
    const meshScale = foreLen / 0.275;

    const upperMount = new THREE.Group();
    upperMount.name = 'MaceDroidArmUpper';
    const upperClone = (srcUpper as THREE.Object3D).clone(true);
    upperClone.position.set(0, 0, 0);
    upperClone.rotation.set(0, 0, 0);
    upperClone.scale.setScalar(meshScale);
    upperMount.add(upperClone);
    upperMount.scale.setScalar(invScale);
    upperMount.position.copy(this.foreArmL.position);
    if (this.foreArmL.position.lengthSq() > 1e-6) {
      upperMount.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        this.foreArmL.position.clone().normalize(),
      );
    }
    upperMount.visible = false;
    protectCustomShaderObject(upperMount);
    this.armL.add(upperMount);
    this.droidArmUpperMount = upperMount;

    const foreProxy = new THREE.Group();
    foreProxy.name = 'MaceDroidForeArmProxy';
    foreProxy.position.copy(this.foreArmL.position);
    foreProxy.quaternion.copy(this.foreArmL.quaternion);

    const foreVisual = new THREE.Group();
    foreVisual.scale.setScalar(invScale);
    const foreClone = (srcFore as THREE.Object3D).clone(true);
    foreClone.position.set(0, 0, 0);
    foreClone.rotation.set(0, 0, 0);
    foreClone.scale.setScalar(meshScale);
    foreVisual.add(foreClone);

    const handProxy = new THREE.Group();
    handProxy.name = 'MaceDroidHandProxy';
    handProxy.position.y = foreLen;
    const tip = new THREE.Object3D();
    tip.position.set(0, 0.08, 0.01);
    handProxy.add(tip);
    this.droidHandTip = tip;

    foreVisual.add(handProxy);
    foreProxy.add(foreVisual);
    foreProxy.visible = false;
    protectCustomShaderObject(foreProxy);
    this.armL.add(foreProxy);
    this.droidForeArmProxy = foreProxy;
    this.droidHandProxy = handProxy;
    return true;
  }

  /** Measure exact outer radii & Z-bounds of Mace Windu's GLB rest-pose skinned geometry ONCE at load. */
  private measureRestEnvelope(): MaceBodyEnvelope {
    this.group.updateMatrixWorld(true);
    const neckP = new THREE.Vector3(0, 1.56, 0.015);
    if (this.neck) this.neck.getWorldPosition(neckP);
    const faRP = new THREE.Vector3();
    const haRP = new THREE.Vector3();
    const hasForeR = !!(this.foreArmR && this.handR);
    if (hasForeR) {
      this.foreArmR!.getWorldPosition(faRP);
      this.handR!.getWorldPosition(haRP);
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

    const faDir = haRP.clone().sub(faRP);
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
      const foreRIdx = this.foreArmR ? bones.indexOf(this.foreArmR) : -1;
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
        // Right forearm outer/front/back envelope (excludes loose inner-drape robe cuff on +X side)
        if (hasForeR && (domBone === foreRIdx || foreRIdx < 0)) {
          diff.subVectors(v, faRP);
          const t = diff.dot(faDir) / faLenSq;
          if (t >= 0.18 && t <= 0.90) {
            proj.copy(faRP).addScaledVector(faDir, t);
            const dx = v.x - proj.x;
            const dz = v.z - proj.z;
            if (dx <= 0.02) {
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

  private buildLeftStumpWrap(): void {
    if (!this.armL || !this.foreArmL) return;
    const wrap = new THREE.Group();
    wrap.name = 'MaceLeftArmStumpWrap';

    const armWorldScale = new THREE.Vector3(1, 1, 1);
    this.armL.getWorldScale(armWorldScale);
    const invScale = 1 / Math.max(1e-4, Math.abs(armWorldScale.y));

    const clothMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x2a1f18,
        roughness: 0.92,
        metalness: 0.04,
      }),
      'jediCloth',
      { repeatX: 2, repeatY: 2 },
    );
    const bandMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x171210,
        roughness: 0.85,
        metalness: 0.1,
      }),
      'leatherWrap',
      { repeatX: 2, repeatY: 1 },
    );
    const searMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x3b241c,
        roughness: 0.88,
        metalness: 0.06,
      }),
      'jediCloth',
    );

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

    // Position wrap at the left elbow joint along armL -> foreArmL
    const localElbow = this.foreArmL.position.clone();
    wrap.position.copy(localElbow);
    if (localElbow.lengthSq() > 1e-6) {
      const axis = localElbow.clone().normalize();
      wrap.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
    }
    wrap.visible = false;
    this.armL.add(wrap);
    this.stumpWrap = wrap;
  }

  /** Build articulated weathered B1 Battle-Droid prosthetic left forearm, brass pistons & mechanical claw hand. */
  private buildProstheticDroidArm(): void {
    if (!this.armL || !this.foreArmL || !this.handL) return;

    const armWorldScale = new THREE.Vector3(1, 1, 1);
    this.armL.getWorldScale(armWorldScale);
    const invScale = 1 / Math.max(1e-4, Math.abs(armWorldScale.y));

    const steelMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x8b929a,
        roughness: 0.36,
        metalness: 0.84,
      }),
      'imperialSteel',
      { repeatX: 2, repeatY: 2, normalScale: 0.65 },
    );
    const bronzeMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0xb08a52,
        roughness: 0.34,
        metalness: 0.82,
      }),
      'agedBronze',
      { repeatX: 2, repeatY: 2, normalScale: 0.65 },
    );
    const darkServoMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x262a32,
        roughness: 0.52,
        metalness: 0.72,
      }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2, normalScale: 0.65 },
    );
    const cableMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({
        color: 0x161920,
        roughness: 0.72,
        metalness: 0.25,
      }),
      'leatherWrap',
      { repeatX: 1, repeatY: 4 },
    );
    const ledMat = new THREE.MeshBasicMaterial({ color: 0x62e8ff });

    // Measure world rest length of left forearm (foreArmL -> handL)
    const pElbow = new THREE.Vector3();
    const pWrist = new THREE.Vector3();
    this.foreArmL.getWorldPosition(pElbow);
    this.handL.getWorldPosition(pWrist);
    const foreLen = Math.max(0.22, pElbow.distanceTo(pWrist));

    // Upper-arm cuff & rotary elbow servo housing attached to armL
    const upperMount = new THREE.Group();
    upperMount.name = 'MaceDroidArmUpper';
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.062, 0.095, 12), darkServoMat);
    cuff.position.y = -0.045;
    const elbowDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.075, 12).rotateZ(Math.PI * 0.5), steelMat);
    const elbowBolt = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.088, 10).rotateZ(Math.PI * 0.5), bronzeMat);
    upperMount.add(cuff, elbowDrum, elbowBolt);
    upperMount.scale.setScalar(invScale);
    upperMount.position.copy(this.foreArmL.position);
    if (this.foreArmL.position.lengthSq() > 1e-6) {
      upperMount.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), this.foreArmL.position.clone().normalize());
    }
    upperMount.visible = false;
    this.armL.add(upperMount);
    this.droidArmUpperMount = upperMount;

    // Forearm proxy attached to armL (sibling of foreArmL so collapsing organic foreArmL NEVER shrinks prosthetic!)
    const foreProxy = new THREE.Group();
    foreProxy.name = 'MaceDroidForeArmProxy';
    foreProxy.position.copy(this.foreArmL.position);
    foreProxy.quaternion.copy(this.foreArmL.quaternion);

    const foreVisual = new THREE.Group();
    foreVisual.scale.setScalar(invScale);

    // Align visual along local foreArmL -> handL axis
    const handLocalDir = this.handL.position.clone();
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

    // Mechanical 3-finger skeletal battle-droid left claw hand mounted at wrist
    const handProxy = new THREE.Group();
    handProxy.name = 'MaceDroidHandProxy';
    handProxy.position.y = foreLen;

    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.078, 0.030), steelMat);
    palm.position.y = 0.042;
    const knuckleBar = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.072, 8).rotateZ(Math.PI * 0.5), bronzeMat);
    knuckleBar.position.y = 0.082;
    handProxy.add(palm, knuckleBar);

    // Three articulated metallic battle-droid fingers + mirrored opposable left thumb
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
    thumb.position.set(-0.042, 0.048, 0.022);
    thumb.rotation.set(0.45, 0, 0.62);
    handProxy.add(thumb);

    const tip = new THREE.Object3D();
    tip.position.set(0, 0.075, 0.02);
    handProxy.add(tip);
    this.droidHandTip = tip;

    foreVisual.add(handProxy);
    foreProxy.add(foreVisual);
    foreProxy.visible = false;
    this.armL.add(foreProxy);
    this.droidForeArmProxy = foreProxy;
    this.droidHandProxy = handProxy;
  }

  /** Sever or restore Mace Windu's left forearm at the elbow. */
  setMissingLeftArm(missing: boolean): void {
    this.missingLeftArm = missing;
    this.applyArmVisualState();
  }

  isMissingLeftArm(): boolean {
    return this.missingLeftArm;
  }

  /** Equip or remove salvaged B1 battle-droid left forearm prosthetic. */
  setProstheticDroidArm(active: boolean): void {
    this.prostheticDroidArm = active;
    this.applyArmVisualState();
  }

  isProstheticDroidArm(): boolean {
    return this.prostheticDroidArm;
  }

  /** Legacy API no-op: Mace Windu stays in clean Jedi tunic without added robe or Clone armor plates. */
  setSamuraiJediOutfit(_active: boolean): void {}

  isSamuraiJediOutfit(): boolean {
    return false;
  }

  private applyArmVisualState(): void {
    const collapseOrganic = this.missingLeftArm || this.prostheticDroidArm;
    const s = collapseOrganic ? 0.0001 : 1;
    if (this.foreArmL) {
      this.foreArmL.scale.setScalar(s);
    }
    if (this.handL) {
      this.handL.scale.setScalar(s);
    }
    if (this.stumpWrap) {
      this.stumpWrap.visible = this.missingLeftArm && !this.prostheticDroidArm;
    }
    if (this.droidArmUpperMount) {
      this.droidArmUpperMount.visible = this.prostheticDroidArm;
    }
    if (this.droidForeArmProxy) {
      this.droidForeArmProxy.visible = this.prostheticDroidArm;
    }
  }

  getLeftHandWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    if (this.prostheticDroidArm && this.droidHandTip) {
      return this.droidHandTip.getWorldPosition(out);
    }
    if (this.missingLeftArm && this.foreArmL) {
      return this.foreArmL.getWorldPosition(out);
    }
    if (this.handL) return this.handL.getWorldPosition(out);
    return this.group.getWorldPosition(out);
  }

  getRightHandWorldPosition(out: THREE.Vector3): THREE.Vector3 {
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
      ? (this.prostheticDroidArm && this.droidForeArmProxy ? this.droidForeArmProxy : this.foreArmL)
      : this.foreArmR;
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
    if (this.foreArmL) this.foreArmL.scale.setScalar(1);
    if (this.handL) this.handL.scale.setScalar(1);
    if (this.foreArmR) this.foreArmR.scale.setScalar(1);
    if (this.handR) this.handR.scale.setScalar(1);

    this.group.updateMatrixWorld(true);
    this.group.getWorldQuaternion(_qBody);

    // 1. Hips orientation + full 3D center-of-mass transfer (calibrated against 0.94m Avatar standing hip height)
    if (this.hips) {
      av.hips.getWorldPosition(_vA);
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

    // 5. Arms (right arm always intact; left upper arm moves naturally even with severed forearm!)
    rotateBoneWorldDir(this.armL, this.foreArmL, av.arm.L[0], av.arm.L[1]);
    if (!this.missingLeftArm) {
      rotateBoneWorldDir(this.foreArmL, this.handL, av.arm.L[1], av.arm.L[2]);
    }
    rotateBoneWorldDir(this.armR, this.foreArmR, av.arm.R[0], av.arm.R[1]);
    rotateBoneWorldDir(this.foreArmR, this.handR, av.arm.R[1], av.arm.R[2]);

    // 5b. Subtle wrist grip alignment toward live lightsaber axis (eliminates frozen mannequin wrists!)
    const saberLive = av.saber.on || av.saber.extended > 0.1;
    if (saberLive && this.handR && this.foreArmR) {
      this.foreArmR.getWorldPosition(_vFrom);
      this.handR.getWorldPosition(_vTo);
      _vFwd.subVectors(_vTo, _vFrom);
      if (_vFwd.lengthSq() > 1e-6) {
        _vFwd.normalize();
        _vLeft.copy(av.saber.dirLocal).applyQuaternion(_qBody).normalize();
        const dot = clamp(_vFwd.dot(_vLeft), -1, 1);
        if (dot > -0.85) {
          _vTo.copy(_vFwd).lerp(_vLeft, 0.42).normalize();
          rotateBoneWorldVec(this.handR, _vFwd, _vTo, 0.55);
        }
      }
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
    // Natural toe-off dorsiflexion when boot pushes off behind pelvis
    if (this.toeL && _vA.z < -0.06 && _vA.y > 0.08) {
      const toeBend = clamp((-_vA.z - 0.06) * 2.2, 0, 0.42);
      applyBoneBodyEuler(this.toeL, this.restLocalQuats.get(this.toeL), this.group, -toeBend, 0, 0);
    }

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
    if (this.toeR && _vB.z < -0.06 && _vB.y > 0.08) {
      const toeBend = clamp((-_vB.z - 0.06) * 2.2, 0, 0.42);
      applyBoneBodyEuler(this.toeR, this.restLocalQuats.get(this.toeR), this.group, -toeBend, 0, 0);
    }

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

    // Sync Battle-Droid prosthetic left forearm proxy to live retargeted foreArmL before collapsing organic skin
    if (this.prostheticDroidArm && this.foreArmL && this.droidForeArmProxy) {
      this.droidForeArmProxy.position.copy(this.foreArmL.position);
      this.droidForeArmProxy.quaternion.copy(this.foreArmL.quaternion);
    }

    // Re-apply missing / prosthetic left forearm organic collapse cleanly after retargeting
    this.applyArmVisualState();
  }

  /**
   * Align Mace Windu's Mixamo skeleton onto a Speeder Bike or Podracer:
   * transfers torso tuck/look from `av`, seats hips onto the exact saddle world point,
   * and solves analytic 2-bone IK onto handlebars/throttles and footpegs/pedals.
   */
  syncVehiclePose(av: Avatar, pose: MaceVehiclePose, dt = 1 / 60): void {
    this.syncFromAvatar(av, undefined, dt);

    if (this.foreArmL) this.foreArmL.scale.setScalar(1);
    if (this.handL) this.handL.scale.setScalar(1);
    this.group.updateMatrixWorld(true);

    // 1. Seat Mixamo pelvis flush onto the exact 3D saddle / bucket anchor
    if (this.hips && this.hips.parent) {
      this.hips.getWorldPosition(_vA);
      _vB.copy(pose.seatWorld);
      this.hips.parent.worldToLocal(_vA);
      this.hips.parent.worldToLocal(_vB);
      this.hips.position.add(_vB).sub(_vA);
      this.group.updateMatrixWorld(true);
    }

    // 2. Lock right hand & intact/prosthetic left hand onto the handlebar grips / throttle levers
    solveMixamoTwoBoneIK(this.armR, this.foreArmR, this.handR, pose.handRWorld, pose.elbowPoleRWorld);
    if (!this.missingLeftArm || this.prostheticDroidArm) {
      solveMixamoTwoBoneIK(this.armL, this.foreArmL, this.handL, pose.handLWorld, pose.elbowPoleLWorld);
    } else if (this.armL && this.foreArmL) {
      this.armL.getWorldPosition(_vA);
      this.foreArmL.getWorldPosition(_vB);
      _vFrom.subVectors(_vB, _vA);
      _vTo.subVectors(pose.handLWorld, _vA);
      rotateBoneWorldVec(this.armL, _vFrom, _vTo, 0.85);
    }

    // 3. Plant both boots cleanly onto the footpegs / pedals with outward tucked knees
    _vUp.set(0, 1, 0).applyQuaternion(pose.chassisQuat);
    if (this.upLegL && this.legL && this.footL) {
      _vA.copy(pose.footLWorld).addScaledVector(_vUp, this.env.footSoleOffset * 0.82);
      this.upLegL.getWorldPosition(_vB);
      _vB.addScaledVector(pose.kneeDirLWorld, 1.0);
      solveMixamoTwoBoneIK(this.upLegL, this.legL, this.footL, _vA, _vB);
    }
    if (this.upLegR && this.legR && this.footR) {
      _vA.copy(pose.footRWorld).addScaledVector(_vUp, this.env.footSoleOffset * 0.82);
      this.upLegR.getWorldPosition(_vB);
      _vB.addScaledVector(pose.kneeDirRWorld, 1.0);
      solveMixamoTwoBoneIK(this.upLegR, this.legR, this.footR, _vA, _vB);
    }

    // Orient boots naturally along the chassis with gentle downward toe pitch
    _vLeft.set(1, 0, 0);
    _qTmp.setFromAxisAngle(_vLeft, 0.16);
    _qTmp2.copy(pose.chassisQuat).multiply(_qTmp);
    if (this.footL) {
      _qTarget.copy(_qTmp2).multiply(this.footLRestBodyQuat);
      setBoneWorldQuat(this.footL, _qTarget);
    }
    if (this.footR) {
      _qTarget.copy(_qTmp2).multiply(this.footRRestBodyQuat);
      setBoneWorldQuat(this.footR, _qTarget);
    }

    if (this.prostheticDroidArm && this.foreArmL && this.droidForeArmProxy) {
      this.droidForeArmProxy.position.copy(this.foreArmL.position);
      this.droidForeArmProxy.quaternion.copy(this.foreArmL.quaternion);
    }
    this.applyArmVisualState();
    this.group.updateMatrixWorld(true);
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
    if (this.foreArmL) this.foreArmL.scale.setScalar(1);
    if (this.handL) this.handL.scale.setScalar(1);
    if (this.foreArmR) this.foreArmR.scale.setScalar(1);
    if (this.handR) this.handR.scale.setScalar(1);
    this.group.updateMatrixWorld(true);
    this.group.getWorldQuaternion(_qBody);

    const breathPhase = Math.sin(time * 1.15);
    const breath2 = Math.sin(time * 1.15 - 0.55);
    const breathe = breathPhase * 0.022;
    const weightShift = Math.sin(time * 0.48);
    const sway = weightShift * 0.038;

    if (actionActive) {
      // Poised Vaapad Form VII combat guard: grounded weight shift, ribcage breath & measured figure-8 blade poise
      const fl = Math.sin(time * 1.25);
      const fl2 = Math.cos(time * 0.95);
      const flourish = Math.sin(time * 0.62) * 0.5 + 0.5;
      const fig8X = Math.sin(time * 1.25) * 0.11;
      const fig8Y = Math.sin(time * 2.50) * 0.07;
      if (this.hips) {
        this.hips.position.x = this.hipsRestLocalPos.x + (weightShift * 0.024) / this.hipsParentWorldScale;
        this.hips.position.y = this.hipsRestLocalPos.y - (0.056 + Math.abs(weightShift) * 0.012 - breathPhase * 0.008) / this.hipsParentWorldScale;
      }
      applyBoneBodyEuler(this.hips, this.restLocalQuats.get(this.hips!), this.group, 0.06, -0.24 + fl2 * 0.08, weightShift * 0.042);
      applyBoneBodyEuler(this.spine, this.restLocalQuats.get(this.spine!), this.group, 0.04 + breathe * 0.65, 0.09 + fl * 0.035, -weightShift * 0.028);
      applyBoneBodyEuler(this.spine1, this.restLocalQuats.get(this.spine1!), this.group, 0.045 + breath2 * 0.024, 0.12 + fl * 0.05, -weightShift * 0.018);
      applyBoneBodyEuler(this.spine2, this.restLocalQuats.get(this.spine2!), this.group, 0.02 + breathe * 1.1, 0.16 + fl * 0.085, 0);
      applyBoneBodyEuler(this.neck, this.restLocalQuats.get(this.neck!), this.group, -0.025, -0.07 - fl * 0.025, 0);
      applyBoneBodyEuler(this.head, this.restLocalQuats.get(this.head!), this.group, -0.03 + breathe * 0.65, -0.11 + Math.sin(time * 0.68) * 0.06, -weightShift * 0.022);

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

      // Vaapad blade-flourish & wrist poise (right hand always intact; left upper arm counterbalances when missing)
      aimBoneBodyDir(this.armR, this.foreArmR, this.group, _vFrom.set(-0.24 + fig8X * 0.45, -0.40 + fl * 0.15, 0.87), 1);
      aimBoneBodyDir(this.foreArmR, this.handR, this.group, _vFrom.set(0.26 + fig8X, 0.24 + fig8Y + fl * 0.16, 0.91), 1);
      applyBoneBodyEuler(this.handR, this.restLocalQuats.get(this.handR!), this.group, fl * 0.18, fl2 * 0.20, -fig8X * 0.9);
      if (this.missingLeftArm && !this.prostheticDroidArm) {
        aimBoneBodyDir(this.armL, this.foreArmL, this.group, _vFrom.set(0.28, -0.86, -0.14), 1);
      } else {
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
      applyBoneBodyEuler(this.neck, this.restLocalQuats.get(this.neck!), this.group, Math.sin(time * 0.68) * 0.012, Math.sin(time * 0.38) * 0.048, 0);
      applyBoneBodyEuler(this.head, this.restLocalQuats.get(this.head!), this.group, Math.sin(time * 0.68) * 0.024, Math.sin(time * 0.38) * 0.11, -weightShift * 0.018);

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

    if (this.prostheticDroidArm && this.foreArmL && this.droidForeArmProxy) {
      this.droidForeArmProxy.position.copy(this.foreArmL.position);
      this.droidForeArmProxy.quaternion.copy(this.foreArmL.quaternion);
    }
    this.applyArmVisualState();
    this.group.updateMatrixWorld(true);
  }
}
