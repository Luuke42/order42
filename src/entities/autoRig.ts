import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { clamp, lerp } from '../core/math';

// ============================================================================
// Shared World-Space Skeletal Aiming & Sanitization Utilities (Zero Per-Frame Allocs)
// ============================================================================

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vFrom = new THREE.Vector3();
const _vTo = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vSide = new THREE.Vector3();
const _vZ = new THREE.Vector3();
const _qRot = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();
const _qBody = new THREE.Quaternion();
const _qBodyInv = new THREE.Quaternion();
const _qLocalDelta = new THREE.Quaternion();
const _qWorldDelta = new THREE.Quaternion();
const _qEul = new THREE.Quaternion();
const _qId = new THREE.Quaternion();
const _eul = new THREE.Euler();
const _mBasis = new THREE.Matrix4();
const _ikA = new THREE.Vector3();
const _ikB = new THREE.Vector3();
const _ikC = new THREE.Vector3();
const _ikT = new THREE.Vector3();
const _ikP = new THREE.Vector3();
const _ikDir = new THREE.Vector3();
const _ikBend = new THREE.Vector3();
const _ikElbow = new THREE.Vector3();
const _ikGoal = new THREE.Vector3();
const _ikTargetW = new THREE.Vector3();
const _ikPoleW = new THREE.Vector3();

/** Sanitize GLTF bone names identically to THREE.PropertyBinding.sanitizeNodeName while stripping dots/colons. */
export function sanitizeBoneName(name: string): string {
  return name.replace(/[:.\s]/g, '');
}

/**
 * Rotate `bone` so the vector `(boneChild - bone)` aligns with `worldDir` (world space).
 * Immune to arbitrary Frostbite/Mixamo/Blender local bone axes.
 */
export function aimBoneWorldDir(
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

/**
 * Rotate `bone` so `(boneChild - bone)` aligns with `bodyDir` expressed in `bodyRoot`'s local space
 * (+X left, +Y up, +Z forward).
 */
export function aimBoneBodyDir(
  bone: THREE.Bone | null,
  boneChild: THREE.Object3D | null,
  bodyRoot: THREE.Object3D,
  bodyDir: THREE.Vector3,
  weight = 1,
): void {
  if (!bone || !boneChild || !bone.parent) return;
  bodyRoot.getWorldQuaternion(_qBody);
  _vDir.copy(bodyDir).applyQuaternion(_qBody);
  aimBoneWorldDir(bone, boneChild, _vDir, weight);
}

/**
 * Zero-alloc 2-bone analytic arm IK in `bodyRoot`'s local +X-left / +Y-up / +Z-forward space.
 * Positions `hand` cleanly on `targetBody` (e.g. pistol grip / barrel shroud) while orienting
 * the elbow naturally toward `poleBody`.
 */
export function solveArmBodyIK(
  arm: THREE.Bone | null,
  foreArm: THREE.Bone | null,
  hand: THREE.Object3D | null,
  bodyRoot: THREE.Object3D,
  targetBody: THREE.Vector3,
  poleBody: THREE.Vector3,
  weight = 1,
): void {
  if (!arm || !foreArm || !hand || !arm.parent || !foreArm.parent) return;
  bodyRoot.updateMatrixWorld(true);
  _ikTargetW.copy(targetBody);
  bodyRoot.localToWorld(_ikTargetW);
  _ikPoleW.copy(poleBody);
  bodyRoot.localToWorld(_ikPoleW);

  arm.getWorldPosition(_ikA);
  foreArm.getWorldPosition(_ikB);
  hand.getWorldPosition(_ikC);
  const lab = _ikA.distanceTo(_ikB);
  const lbc = _ikB.distanceTo(_ikC);
  if (lab < 1e-4 || lbc < 1e-4) return;

  _ikT.subVectors(_ikTargetW, _ikA);
  const dist = clamp(_ikT.length(), Math.abs(lab - lbc) + 0.015, (lab + lbc) * 0.992);
  if (_ikT.lengthSq() < 1e-10) return;

  _ikDir.copy(_ikT).normalize();
  const cosA = clamp((lab * lab + dist * dist - lbc * lbc) / (2 * lab * dist), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  _ikBend.subVectors(_ikPoleW, _ikA);
  _ikBend.addScaledVector(_ikDir, -_ikBend.dot(_ikDir));
  if (_ikBend.lengthSq() < 1e-8) {
    _ikP.set(0, -1, 0);
    _ikBend.copy(_ikP).addScaledVector(_ikDir, -_ikP.dot(_ikDir));
    if (_ikBend.lengthSq() < 1e-8) _ikBend.set(0, 0, -1);
  }
  _ikBend.normalize();

  _ikElbow.copy(_ikA).addScaledVector(_ikDir, cosA * lab).addScaledVector(_ikBend, sinA * lab);
  aimBoneWorldDir(arm, foreArm, _ikT.subVectors(_ikElbow, _ikA), weight);

  foreArm.getWorldPosition(_ikB);
  _ikGoal.copy(_ikA).addScaledVector(_ikDir, dist);
  aimBoneWorldDir(foreArm, hand, _ikT.subVectors(_ikGoal, _ikB), weight);
}

/**
 * Apply an Euler rotation `(rx, ry, rz)` defined in `bodyRoot`'s clean +Y-up / +Z-forward / +X-left space
 * on top of `bone`'s current orientation (typically reset to rest first).
 * Works cleanly regardless of the bone's native local rest axes!
 */
export function applyBoneBodyEuler(
  bone: THREE.Bone | null,
  restLocalQuat: THREE.Quaternion | undefined,
  bodyRoot: THREE.Object3D,
  rx: number,
  ry: number,
  rz: number,
): void {
  if (!bone || !bone.parent || !restLocalQuat) return;
  bone.quaternion.copy(restLocalQuat);
  if (Math.abs(rx) + Math.abs(ry) + Math.abs(rz) < 1e-5) {
    bone.updateMatrixWorld(true);
    return;
  }
  _eul.set(rx, ry, rz, 'YXZ');
  _qEul.setFromEuler(_eul);

  bodyRoot.getWorldQuaternion(_qBody);
  _qBodyInv.copy(_qBody).invert();
  _qWorldDelta.copy(_qBody).multiply(_qEul).multiply(_qBodyInv);

  bone.parent.getWorldQuaternion(_qParent);
  _qParentInv.copy(_qParent).invert();
  _qLocalDelta.copy(_qParentInv).multiply(_qWorldDelta).multiply(_qParent);
  bone.quaternion.premultiply(_qLocalDelta);
  bone.updateMatrixWorld(true);
}

/** Smooth cubic step 0..1. */
function smooth01(x: number): number {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

const _rigMartial = { hip: 0, chest: 0, blade: 0, drop: 0, lunge: 0 };

function martialPhaseScalar(u: number, wf: number, se: number, coil: number, over: number): number {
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

/** Ghost of Tsushima kinetic chain for auto-rigged duelists (hip -> chest -> blade, with Zanshin hold). */
function martialMeleeProfile(u01: number, windFrac = 0.34, strikeFrac = 0.66) {
  const u = clamp(u01, 0, 1);
  _rigMartial.hip = martialPhaseScalar(u, windFrac * 0.78, strikeFrac * 0.86, 0.28, 0.04) * 2 - 1;
  _rigMartial.chest = martialPhaseScalar(u, windFrac * 0.92, strikeFrac * 0.94, 0.30, 0.06) * 2 - 1;
  _rigMartial.blade = martialPhaseScalar(u, windFrac, strikeFrac, 0.32, 0.08) * 2 - 1;
  if (u < windFrac) {
    _rigMartial.drop = 0.45 * smooth01(u / windFrac);
    _rigMartial.lunge = 0;
  } else if (u < strikeFrac) {
    const k = smooth01((u - windFrac) / (strikeFrac - windFrac));
    _rigMartial.drop = 0.45 + 0.55 * k;
    _rigMartial.lunge = k;
  } else {
    const k = (u - strikeFrac) / Math.max(0.001, 1 - strikeFrac);
    _rigMartial.drop = Math.max(0, 1 - k * k);
    _rigMartial.lunge = Math.max(0, 1 - k * 1.15);
  }
  return _rigMartial;
}

/** Weighted melee swing curve: anticipation windup (-1) -> fast strike (+1) -> follow-through -> recover. */
function meleeSwingCurve(t: number, period = 1.12, windFrac = 0.34): number {
  const u = (((t % period) + period) % period) / period;
  return martialMeleeProfile(u, windFrac, 0.66).blade;
}

// ============================================================================
// Anatomical Auto-Skinner for Static A-Pose Humanoid GLBs
// ============================================================================

export type AutoRigState =
  | 'idle'
  | 'walk'
  | 'sprint'
  | 'brace_laat'
  | 'aim_rifle'
  | 'shoot'
  | 'revive_kneel'
  | 'attack'
  | 'attack_top'
  | 'attack_left'
  | 'attack_right'
  | 'parry'
  | 'hologram'
  | 'hit'
  | 'dead';

export type CommandoOrderGesture = 'form_up' | 'search_destroy' | 'secure' | 'none';

export interface AutoRigOptions {
  /** Include dorsal wingL / wingR bones for winged humanoids (geonosian_zombie.glb). */
  hasWings?: boolean;
  /** Optional cache key to reuse the skinned template if called multiple times. */
  cacheKey?: string;
}

export interface AutoRiggedTemplate {
  scene: THREE.Group;
  height: number;
  boneCount: number;
  hasWings: boolean;
}

const _autoRigCache = new Map<string, AutoRiggedTemplate>();

interface CapsuleSegment {
  boneIdx: number;
  a: THREE.Vector3;
  b: THREE.Vector3;
}

function distSqPointSegment(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const apx = p.x - a.x;
  const apy = p.y - a.y;
  const apz = p.z - a.z;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  let t = abLenSq > 1e-8 ? (apx * abx + apy * aby + apz * abz) / abLenSq : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const dx = apx - abx * t;
  const dy = apy - aby * t;
  const dz = apz - abz * t;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Convert an ALREADY-NORMALIZED upright (+Y up, +Z forward, soles at Y=0, centered X/Z) static A-pose
 * humanoid model ONCE at load time into an articulated `THREE.SkinnedMesh` template with 17 humanoid bones
 * (or 19 with `hasWings: true` for Geonosian zombies).
 *
 * CRITICAL anatomical weight gating prevents thigh welding across center, prevents arms pulling ribcage/thighs,
 * and binds dorsal Geonosian wing spans strictly to flapping wingL/wingR bones.
 */
export function buildAutoRiggedTemplate(
  normalizedStatic: THREE.Object3D,
  opts: AutoRigOptions = {},
): AutoRiggedTemplate {
  if (opts.cacheKey) {
    const hit = _autoRigCache.get(opts.cacheKey);
    if (hit) return hit;
  }

  const hasWings = !!opts.hasWings;
  normalizedStatic.updateMatrixWorld(true);

  // Collect static meshes WITHOUT mutating hierarchy during .traverse()
  const sourceMeshes: THREE.Mesh[] = [];
  normalizedStatic.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(m as THREE.SkinnedMesh).isSkinnedMesh && m.geometry) {
      sourceMeshes.push(m);
    }
  });

  // Compute upright bounds & anatomical landmarks across all baked vertices
  const box = new THREE.Box3();
  const bakedGeos: { geo: THREE.BufferGeometry; material: THREE.Material | THREE.Material[]; castShadow: boolean; receiveShadow: boolean; name: string }[] = [];
  const tmpP = new THREE.Vector3();

  for (let mi = 0; mi < sourceMeshes.length; mi++) {
    const sm = sourceMeshes[mi];
    const geo = sm.geometry.clone();
    geo.applyMatrix4(sm.matrixWorld);
    const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!posAttr || posAttr.count === 0) continue;
    for (let i = 0; i < posAttr.count; i++) {
      tmpP.fromBufferAttribute(posAttr, i);
      box.expandByPoint(tmpP);
    }
    bakedGeos.push({
      geo,
      material: sm.material,
      castShadow: sm.castShadow,
      receiveShadow: sm.receiveShadow,
      name: sm.name || `AutoRigMesh_${mi}`,
    });
  }

  const minY = Number.isFinite(box.min.y) ? box.min.y : 0;
  const maxY = Number.isFinite(box.max.y) ? box.max.y : 1.85;
  const H = Math.max(0.25, maxY - minY);
  const cx = Number.isFinite(box.min.x) ? (box.min.x + box.max.x) * 0.5 : 0;
  const cz = Number.isFinite(box.min.z) ? (box.min.z + box.max.z) * 0.5 : 0;

  // Shift baked geometries cleanly so soles sit at y = 0 and X/Z are centered around 0
  if (Math.abs(cx) > 1e-4 || Math.abs(minY) > 1e-4 || Math.abs(cz) > 1e-4) {
    for (let i = 0; i < bakedGeos.length; i++) {
      bakedGeos[i].geo.translate(-cx, -minY, -cz);
    }
  }

  // Measure actual torso half-width valley, leg/spine Z centerline, thigh span, and arm span from vertex distribution
  const waistBins = new Int32Array(40); // |x|/H in 0.00..0.40
  let armMaxX = 0.25;
  let armTipY = 0.52;
  let shZSum = 0;
  let shZCnt = 0;
  let handZSum = 0;
  let handZCnt = 0;
  let legZSum = 0;
  let legZCnt = 0;
  let thighMaxXn = 0.115;
  let shoulderSpanX = 0.18;

  for (let mi = 0; mi < bakedGeos.length; mi++) {
    const pos = bakedGeos[mi].geo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const ax = Math.abs(vx) / H;
      const yn = vy / H;
      const zn = vz / H;

      if (yn > 0.12 && yn < 0.44 && ax < 0.13) {
        legZSum += zn;
        legZCnt++;
      }
      if (yn > 0.16 && yn < 0.39 && ax < 0.16 && ax > thighMaxXn) {
        thighMaxXn = ax;
      }
      if (yn > 0.52 && yn < 0.67) {
        const bi = Math.min(39, Math.floor(ax * 100));
        waistBins[bi]++;
      }
      if (yn > 0.74 && yn < 0.83) {
        const cappedAx = hasWings && zn < -0.02 ? Math.min(ax, 0.16) : ax;
        if (cappedAx > shoulderSpanX && cappedAx < 0.30) shoulderSpanX = cappedAx;
      }
      // Arm reach & depth measurement (exclude dorsal wings on Geonosian)
      const isWing = hasWings && ax > 0.24 && zn < 0.0;
      if (!isWing) {
        if (yn > 0.72 && yn < 0.81 && ax > 0.12 && ax < 0.30) {
          shZSum += zn;
          shZCnt++;
        }
        if (yn > 0.45 && yn < 0.64 && ax > 0.18 && ax < 0.44) {
          handZSum += zn;
          handZCnt++;
        }
        if (yn > 0.42 && yn < 0.80 && ax > 0.15 && ax < 0.44 && ax > armMaxX) {
          armMaxX = ax;
          armTipY = yn;
        }
      }
    }
  }

  thighMaxXn = clamp(thighMaxXn, 0.095, 0.155);
  const bodyZn = legZCnt > 0 ? clamp(legZSum / legZCnt, -0.08, 0.08) : 0;
  const bodyZ = bodyZn * H;

  // Locate armpit / torso-arm gap valley in |x|/H in [0.10..0.19]
  let valleyIdx = 14;
  let minBin = Infinity;
  for (let b = 10; b <= 19; b++) {
    if (waistBins[b] < minBin) {
      minBin = waistBins[b];
      valleyIdx = b;
    }
  }
  const torsoHalfW = clamp((valleyIdx + 0.5) / 100, hasWings ? 0.115 : 0.125, 0.175);
  const shoulderX = clamp(Math.max(torsoHalfW + 0.008, shoulderSpanX * 0.76), 0.115, 0.165) * H;
  const shoulderY = (hasWings ? 0.72 : 0.765) * H;
  const handX = clamp(Math.max(armMaxX * 0.92, shoulderX / H + 0.08), 0.18, 0.36) * H;
  const handY = clamp(armTipY, 0.47, 0.64) * H;
  const elbowX = (shoulderX + handX) * 0.5;
  const elbowY = (shoulderY + handY) * 0.52;
  const shoulderZ = shZCnt > 0 ? clamp(shZSum / shZCnt, -0.06, 0.08) * H : bodyZ;
  const handZ = (handZCnt > 0 ? clamp(handZSum / handZCnt, -0.04, 0.14) : shoulderZ / H) * H;
  const elbowZ = lerp(shoulderZ, handZ, 0.45);
  const hipX = clamp(torsoHalfW * 0.68, 0.075, 0.125) * H;

  // Build hierarchical 17-bone (or 19-bone with wings) humanoid skeleton
  const makeBone = (name: string, wx: number, wy: number, wz: number, parent: THREE.Bone | null): THREE.Bone => {
    const b = new THREE.Bone();
    b.name = name;
    if (parent) {
      const pw = new THREE.Vector3();
      parent.updateMatrixWorld(true);
      parent.getWorldPosition(pw);
      b.position.set(wx - pw.x, wy - pw.y, wz - pw.z);
      parent.add(b);
    } else {
      b.position.set(wx, wy, wz);
    }
    return b;
  };

  const hips = makeBone('auto_hips', 0, 0.50 * H, bodyZ, null);
  const spine = makeBone('auto_spine', 0, 0.61 * H, bodyZ, hips);
  const chest = makeBone('auto_chest', 0, 0.73 * H, bodyZ, spine);
  const neck = makeBone('auto_neck', 0, 0.835 * H, bodyZ, chest);
  const head = makeBone('auto_head', 0, 0.895 * H, bodyZ, neck);

  const armL = makeBone('auto_armL', shoulderX, shoulderY, shoulderZ, chest);
  const foreArmL = makeBone('auto_foreArmL', elbowX, elbowY, elbowZ, armL);
  const handL = makeBone('auto_handL', handX, handY, handZ, foreArmL);

  const armR = makeBone('auto_armR', -shoulderX, shoulderY, shoulderZ, chest);
  const foreArmR = makeBone('auto_foreArmR', -elbowX, elbowY, elbowZ, armR);
  const handR = makeBone('auto_handR', -handX, handY, handZ, foreArmR);

  const thighL = makeBone('auto_thighL', hipX, 0.48 * H, bodyZ, hips);
  const shinL = makeBone('auto_shinL', hipX, 0.255 * H, bodyZ, thighL);
  const footL = makeBone('auto_footL', hipX, 0.055 * H, bodyZ, shinL);

  const thighR = makeBone('auto_thighR', -hipX, 0.48 * H, bodyZ, hips);
  const shinR = makeBone('auto_shinR', -hipX, 0.255 * H, bodyZ, thighR);
  const footR = makeBone('auto_footR', -hipX, 0.055 * H, bodyZ, shinR);

  const bones: THREE.Bone[] = [
    hips,     // 0
    spine,    // 1
    chest,    // 2
    neck,     // 3
    head,     // 4
    armL,     // 5
    foreArmL, // 6
    handL,    // 7
    armR,     // 8
    foreArmR, // 9
    handR,    // 10
    thighL,   // 11
    shinL,    // 12
    footL,    // 13
    thighR,   // 14
    shinR,    // 15
    footR,    // 16
  ];

  if (hasWings) {
    const wingL = makeBone('auto_wingL', 0.085 * H, 0.65 * H, bodyZ - 0.055 * H, chest);
    const wingR = makeBone('auto_wingR', -0.085 * H, 0.65 * H, bodyZ - 0.055 * H, chest);
    bones.push(wingL, wingR); // 17, 18
  }

  const root = new THREE.Group();
  root.name = 'AutoRiggedHumanoidRoot';
  root.add(hips);
  root.updateMatrixWorld(true);

  const bPos = bones.map((b) => b.getWorldPosition(new THREE.Vector3()));

  // Build bone capsules for smooth distance-capsule falloff inside each gated anatomical zone
  const segments: CapsuleSegment[] = [
    { boneIdx: 0, a: new THREE.Vector3(0, 0.46 * H, bodyZ), b: bPos[1] }, // hips
    { boneIdx: 1, a: bPos[1], b: bPos[2] }, // spine
    { boneIdx: 2, a: bPos[2], b: bPos[3] }, // chest
    { boneIdx: 3, a: bPos[3], b: bPos[4] }, // neck
    { boneIdx: 4, a: bPos[4], b: new THREE.Vector3(0, 1.0 * H, bodyZ) }, // head
    { boneIdx: 5, a: bPos[5], b: bPos[6] }, // armL
    { boneIdx: 6, a: bPos[6], b: bPos[7] }, // foreArmL
    { boneIdx: 7, a: bPos[7], b: bPos[7].clone().add(new THREE.Vector3(0.05 * H, -0.04 * H, 0)) }, // handL
    { boneIdx: 8, a: bPos[8], b: bPos[9] }, // armR
    { boneIdx: 9, a: bPos[9], b: bPos[10] }, // foreArmR
    { boneIdx: 10, a: bPos[10], b: bPos[10].clone().add(new THREE.Vector3(-0.05 * H, -0.04 * H, 0)) }, // handR
    { boneIdx: 11, a: bPos[11], b: bPos[12] }, // thighL
    { boneIdx: 12, a: bPos[12], b: bPos[13] }, // shinL
    { boneIdx: 13, a: bPos[13], b: new THREE.Vector3(hipX, 0.0, bodyZ + 0.08 * H) }, // footL
    { boneIdx: 14, a: bPos[14], b: bPos[15] }, // thighR
    { boneIdx: 15, a: bPos[15], b: bPos[16] }, // shinR
    { boneIdx: 16, a: bPos[16], b: new THREE.Vector3(-hipX, 0.0, bodyZ + 0.08 * H) }, // footR
  ];
  if (hasWings) {
    segments.push(
      { boneIdx: 17, a: bPos[17], b: new THREE.Vector3(0.58 * H, 0.50 * H, bodyZ - 0.09 * H) },
      { boneIdx: 18, a: bPos[18], b: new THREE.Vector3(-0.58 * H, 0.50 * H, bodyZ - 0.09 * H) },
    );
  }

  const skeleton = new THREE.Skeleton(bones);
  const epsSq = (0.042 * H) * (0.042 * H);

  // Anatomical candidate sets (allocated once, reused per vertex)
  const candLegL = [11, 12, 13];
  const candLegLHip = [0, 11, 12];
  const candLegR = [14, 15, 16];
  const candLegRHip = [0, 14, 15];
  const candArmL = [5, 6, 7];
  const candArmLSh = [2, 5, 6];
  const candArmR = [8, 9, 10];
  const candArmRSh = [2, 8, 9];
  const candTorso = [0, 1, 2, 3];
  const candHead = [3, 4];
  const candWingL = [17];
  const candWingLRoot = [2, 17];
  const candWingR = [18];
  const candWingRRoot = [2, 18];

  const topIdx = [0, 0, 0, 0];
  const topW = [0, 0, 0, 0];

  for (let mi = 0; mi < bakedGeos.length; mi++) {
    const entry = bakedGeos[mi];
    const geo = entry.geo;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const count = pos.count;
    const skinIndices = new Uint16Array(count * 4);
    const skinWeights = new Float32Array(count * 4);

    for (let i = 0; i < count; i++) {
      tmpP.fromBufferAttribute(pos, i);
      const xn = tmpP.x / H;
      const yn = tmpP.y / H;
      const zn = tmpP.z / H;
      const ax = Math.abs(xn);

      // STRICT ANATOMICAL WEIGHT GATING before capsule distance falloff
      let cands: number[];
      if (hasWings && yn > 0.36 && yn < 0.78 && ((ax > 0.28 && zn < 0.02) || (ax > 0.22 && zn < -0.015) || (ax > 0.14 && zn < -0.04))) {
        if (xn >= 0) cands = ax < 0.22 ? candWingLRoot : candWingL;
        else cands = ax < 0.22 ? candWingRRoot : candWingR;
      } else if (yn < 0.46) {
        // Guard dangling forearms/hands outside thigh width from sticking to legs
        if (yn > 0.37 && ax > thighMaxXn + 0.026) {
          cands = xn >= 0 ? candArmL : candArmR;
        } else if (xn >= 0) {
          cands = yn > 0.435 ? candLegLHip : candLegL;
        } else {
          cands = yn > 0.435 ? candLegRHip : candLegR;
        }
      } else if (yn >= 0.84) {
        cands = candHead;
      } else if (!hasWings && yn > 0.52 && yn < 0.90 && zn < bodyZn - 0.085) {
        // Keep dorsal Katarn backpack / comms antenna strictly anchored to chest/spine instead of arms
        cands = candTorso;
      } else {
        // Above crotch: dynamic torso width widens smoothly from waist to shoulder socket
        const uChest = smooth01((yn - 0.56) / 0.22);
        const edge = lerp(torsoHalfW, Math.max(torsoHalfW + 0.015, (shoulderX / H) * 0.94), uChest);
        if (ax > edge) {
          const nearShoulder = yn > 0.72 && ax < edge + 0.045;
          if (xn >= 0) cands = nearShoulder ? candArmLSh : candArmL;
          else cands = nearShoulder ? candArmRSh : candArmR;
        } else {
          cands = candTorso;
        }
      }

      // Compute soft inverse-distance capsule weights over gated candidates
      topIdx[0] = topIdx[1] = topIdx[2] = topIdx[3] = cands[0];
      topW[0] = topW[1] = topW[2] = topW[3] = 0;

      for (let ci = 0; ci < cands.length; ci++) {
        const bIdx = cands[ci];
        const seg = segments[bIdx];
        const dSq = distSqPointSegment(tmpP, seg.a, seg.b);
        const inv = 1 / (dSq + epsSq);
        const w = inv * inv;
        // Insert into top 4
        for (let slot = 0; slot < 4; slot++) {
          if (w > topW[slot]) {
            for (let sh = 3; sh > slot; sh--) {
              topW[sh] = topW[sh - 1];
              topIdx[sh] = topIdx[sh - 1];
            }
            topW[slot] = w;
            topIdx[slot] = bIdx;
            break;
          }
        }
      }

      const sum = topW[0] + topW[1] + topW[2] + topW[3];
      const invSum = sum > 1e-12 ? 1 / sum : 1;
      const base4 = i * 4;
      skinIndices[base4] = topIdx[0];
      skinIndices[base4 + 1] = topIdx[1];
      skinIndices[base4 + 2] = topIdx[2];
      skinIndices[base4 + 3] = topIdx[3];
      skinWeights[base4] = sum > 1e-12 ? topW[0] * invSum : 1;
      skinWeights[base4 + 1] = sum > 1e-12 ? topW[1] * invSum : 0;
      skinWeights[base4 + 2] = sum > 1e-12 ? topW[2] * invSum : 0;
      skinWeights[base4 + 3] = sum > 1e-12 ? topW[3] * invSum : 0;
    }

    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

    const skinned = new THREE.SkinnedMesh(geo, entry.material);
    skinned.name = entry.name;
    skinned.castShadow = entry.castShadow;
    skinned.receiveShadow = entry.receiveShadow;
    skinned.frustumCulled = false;
    skinned.bind(skeleton, new THREE.Matrix4());
    root.add(skinned);
  }

  root.updateMatrixWorld(true);
  const tpl: AutoRiggedTemplate = {
    scene: root,
    height: H,
    boneCount: bones.length,
    hasWings,
  };
  if (opts.cacheKey) {
    _autoRigCache.set(opts.cacheKey, tpl);
  }
  return tpl;
}

/**
 * Procedural skeletal animation controller for any AutoRiggedTemplate instance (cloned via SkeletonUtils.clone).
 * Drives full humanoid locomotion, LAAT overhead-rail bracing, two-handed rifle aim/recoil, kneeling Bacta revive,
 * melee/saber attacks, Geonosian wing flapping, hit flinch, and death collapse.
 */
export class AutoRigController {
  readonly root: THREE.Object3D;
  readonly height: number;
  readonly hasWings: boolean;
  readonly boundBoneCount: number;

  readonly hips: THREE.Bone | null = null;
  readonly spine: THREE.Bone | null = null;
  readonly chest: THREE.Bone | null = null;
  readonly neck: THREE.Bone | null = null;
  readonly head: THREE.Bone | null = null;
  readonly armL: THREE.Bone | null = null;
  readonly foreArmL: THREE.Bone | null = null;
  readonly handL: THREE.Bone | null = null;
  readonly armR: THREE.Bone | null = null;
  readonly foreArmR: THREE.Bone | null = null;
  readonly handR: THREE.Bone | null = null;
  readonly thighL: THREE.Bone | null = null;
  readonly shinL: THREE.Bone | null = null;
  readonly footL: THREE.Bone | null = null;
  readonly thighR: THREE.Bone | null = null;
  readonly shinR: THREE.Bone | null = null;
  readonly footR: THREE.Bone | null = null;
  readonly wingL: THREE.Bone | null = null;
  readonly wingR: THREE.Bone | null = null;

  private allBones: THREE.Bone[] = [];
  private restQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private prevPoseQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private lastOutQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private hipsRestPos = new THREE.Vector3();
  private prevHipsPos = new THREE.Vector3();
  private lastOutHipsPos = new THREE.Vector3();
  private footRestY = 0;
  private hasPoseSnap = false;
  private blendT = 0;
  private blendDur = 0.14;

  private walkW = 0;
  private sprintW = 0;
  private aimW = 0;
  private kneelW = 0;
  private braceW = 0;
  private deadW = 0;
  private crouchW = 0;
  private leanSm = 0;
  private signalKind: CommandoOrderGesture = 'none';
  private signalT = 0;
  private signalDur = 1.15;
  private signalW = 0;
  private recoil = 0;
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
  private phase = 0;
  private stateT = 0;
  private lastState: AutoRigState = 'idle';
  private phaseOffset: number;

  constructor(template: AutoRiggedTemplate, phaseOffset = 0) {
    this.root = SkeletonUtils.clone(template.scene);
    this.height = template.height;
    this.hasWings = template.hasWings;
    this.phaseOffset = phaseOffset;

    const byName = new Map<string, THREE.Bone>();
    this.root.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) {
        o.frustumCulled = false;
      }
      if ((o as THREE.Bone).isBone) {
        byName.set(o.name, o as THREE.Bone);
      }
    });

    this.hips = byName.get('auto_hips') ?? null;
    this.spine = byName.get('auto_spine') ?? null;
    this.chest = byName.get('auto_chest') ?? null;
    this.neck = byName.get('auto_neck') ?? null;
    this.head = byName.get('auto_head') ?? null;
    this.armL = byName.get('auto_armL') ?? null;
    this.foreArmL = byName.get('auto_foreArmL') ?? null;
    this.handL = byName.get('auto_handL') ?? null;
    this.armR = byName.get('auto_armR') ?? null;
    this.foreArmR = byName.get('auto_foreArmR') ?? null;
    this.handR = byName.get('auto_handR') ?? null;
    this.thighL = byName.get('auto_thighL') ?? null;
    this.shinL = byName.get('auto_shinL') ?? null;
    this.footL = byName.get('auto_footL') ?? null;
    this.thighR = byName.get('auto_thighR') ?? null;
    this.shinR = byName.get('auto_shinR') ?? null;
    this.footR = byName.get('auto_footR') ?? null;
    this.wingL = byName.get('auto_wingL') ?? null;
    this.wingR = byName.get('auto_wingR') ?? null;

    for (const b of [
      this.hips,
      this.spine,
      this.chest,
      this.neck,
      this.head,
      this.armL,
      this.foreArmL,
      this.handL,
      this.armR,
      this.foreArmR,
      this.handR,
      this.thighL,
      this.shinL,
      this.footL,
      this.thighR,
      this.shinR,
      this.footR,
      this.wingL,
      this.wingR,
    ]) {
      if (b) {
        this.allBones.push(b);
        this.restQuats.set(b, b.quaternion.clone());
        this.prevPoseQuats.set(b, b.quaternion.clone());
        this.lastOutQuats.set(b, b.quaternion.clone());
      }
    }
    this.boundBoneCount = this.allBones.length;
    if (this.hips) {
      this.hipsRestPos.copy(this.hips.position);
      this.prevHipsPos.copy(this.hips.position);
      this.lastOutHipsPos.copy(this.hips.position);
    }
    this.root.updateMatrixWorld(true);
    const fL = this.footL ? this.root.worldToLocal(this.footL.getWorldPosition(_vA)).y : 0.055 * this.height;
    const fR = this.footR ? this.root.worldToLocal(this.footR.getWorldPosition(_vB)).y : 0.055 * this.height;
    this.footRestY = Math.min(fL, fR);
  }

  /** Trigger a sharp weapon recoil impulse (blaster/rocket shot). */
  triggerShootRecoil(strength = 1): void {
    this.recoil = Math.max(this.recoil, strength);
  }

  /** Trigger a hit-stagger impulse. */
  triggerHit(): void {
    this.hitRecoil = 1;
    this.hitSweepX = 0;
    this.hitSweepY = 0;
    this.hitSweepZ = -1;
    this.hitArc = '';
  }

  /** Trigger a directional saber/melee hit stagger in body space (+X left, +Y up, +Z fwd). */
  triggerDirectionalHit(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.hitRecoil = 1;
    this.hitSweepX = clamp(localSweepX, -1, 1);
    this.hitSweepY = clamp(localSweepY, -1, 1);
    this.hitSweepZ = clamp(localSweepZ, -1, 1);
    this.hitArc = arc;
    this.beginPoseCrossfade(0.06);
  }

  /** Lock directional death collapse orientation in body space (+X left, +Y up, +Z fwd). */
  triggerDirectionalDeath(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.deathDirSet = true;
    this.deathSweepX = clamp(localSweepX, -1, 1);
    this.deathSweepY = clamp(localSweepY, -1, 1);
    this.deathSweepZ = clamp(localSweepZ, -1, 1);
    this.deathArc = arc;
    this.beginPoseCrossfade(0.10);
  }

  /** Trigger a crisp Republic Commando tactical left-hand order signal (keeps DC-17m braced in right hand). */
  triggerHandSignal(kind: CommandoOrderGesture, duration = 1.15): void {
    if (kind === 'none') {
      this.signalKind = 'none';
      this.signalT = 0;
      return;
    }
    this.beginPoseCrossfade(0.11);
    this.signalKind = kind;
    this.signalDur = Math.max(0.45, duration);
    this.signalT = this.signalDur;
  }

  /** True while left hand is raised performing a tactical hand signal (use alignOneHandedProp for rifle). */
  isSignaling(): boolean {
    return this.signalW > 0.12;
  }

  private beginPoseCrossfade(dur: number): void {
    if (!this.hasPoseSnap) return;
    for (let i = 0; i < this.allBones.length; i++) {
      const b = this.allBones[i];
      const dst = this.prevPoseQuats.get(b);
      const src = this.lastOutQuats.get(b);
      if (dst && src) dst.copy(src);
    }
    this.prevHipsPos.copy(this.lastOutHipsPos);
    this.blendDur = Math.max(0.05, dur);
    this.blendT = this.blendDur;
  }

  private finishPoseCrossfade(dt: number): void {
    if (this.blendT > 0 && this.hasPoseSnap) {
      this.blendT = Math.max(0, this.blendT - dt);
      const alpha = smooth01(1 - this.blendT / Math.max(0.001, this.blendDur));
      for (let i = 0; i < this.allBones.length; i++) {
        const b = this.allBones[i];
        if (b === this.wingL || b === this.wingR) continue;
        const pq = this.prevPoseQuats.get(b);
        if (pq) b.quaternion.slerpQuaternions(pq, b.quaternion, alpha);
      }
      if (this.hips) {
        this.hips.position.lerpVectors(this.prevHipsPos, this.hips.position, alpha);
      }
      this.root.updateMatrixWorld(true);
    }
    for (let i = 0; i < this.allBones.length; i++) {
      const b = this.allBones[i];
      const out = this.lastOutQuats.get(b);
      if (out) out.copy(b.quaternion);
    }
    if (this.hips) this.lastOutHipsPos.copy(this.hips.position);
    this.hasPoseSnap = true;
  }

  getBoneWorldPos(bone: THREE.Bone | null, out: THREE.Vector3): THREE.Vector3 {
    if (bone) return bone.getWorldPosition(out);
    return this.root.getWorldPosition(out);
  }

  getRightHandWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return this.getBoneWorldPos(this.handR ?? this.foreArmR, out);
  }

  getLeftHandWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return this.getBoneWorldPos(this.handL ?? this.foreArmL, out);
  }

  getHeadWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return this.getBoneWorldPos(this.head ?? this.neck, out);
  }

  /**
   * Align a weapon prop cleanly between right hand (grip) and left hand (foregrip) with upright roll stabilization.
   * Prop should be authored with its muzzle pointing +Z (or set `muzzleAxisSign = -1` if -Z).
   */
  alignTwoHandedProp(prop: THREE.Object3D, muzzleAxisSign: 1 | -1 = 1, handOffset = 0.08): void {
    if (!this.handR || !this.handL || !prop.parent) return;
    this.root.updateMatrixWorld(true);
    this.handR.getWorldPosition(_vA);
    this.handL.getWorldPosition(_vB);
    _vFrom.subVectors(_vB, _vA);
    if (_vFrom.lengthSq() < 1e-4) return;
    _vFrom.normalize();

    // Place prop in prop.parent local space at right hand slightly forward toward left hand
    _vTo.copy(_vA).addScaledVector(_vFrom, handOffset);
    prop.parent.worldToLocal(_vTo);
    prop.position.copy(_vTo);

    // Roll-stabilized orthonormal orientation so top rail/scope never twists upside-down
    prop.parent.getWorldQuaternion(_qParent);
    _qParentInv.copy(_qParent).invert();
    this.root.getWorldQuaternion(_qBody);
    _vZ.copy(_vFrom).multiplyScalar(muzzleAxisSign).applyQuaternion(_qParentInv).normalize();
    _vUp.set(0, 1, 0).applyQuaternion(_qBody).applyQuaternion(_qParentInv);
    _vSide.crossVectors(_vUp, _vZ);
    if (_vSide.lengthSq() < 1e-6) _vSide.set(1, 0, 0);
    else _vSide.normalize();
    _vUp.crossVectors(_vZ, _vSide).normalize();
    _mBasis.makeBasis(_vSide, _vUp, _vZ);
    prop.quaternion.setFromRotationMatrix(_mBasis);
  }

  /**
   * Align a rifle prop cleanly when only one hand holds it (or chest-slung during kneeling Bacta revive):
   * - `'brace_chest'`: LAAT drop-in grab-rail brace (DC-17m braced diagonally across front chest/right arm)
   * - `'sling_low'`: Kneeling Bacta revive (DC-17m slung safely downward along right chest/hip while both hands inject Bacta)
   * - `'one_hand_ready'`: Tactical left-hand order signal (DC-17m held steady low-ready in right hand)
   */
  alignOneHandedProp(
    prop: THREE.Object3D,
    muzzleAxisSign: 1 | -1 = 1,
    mode: 'brace_chest' | 'sling_low' | 'one_hand_ready' = 'brace_chest',
  ): void {
    if (!prop.parent) return;
    this.root.updateMatrixWorld(true);
    this.root.getWorldQuaternion(_qBody);

    if (mode === 'sling_low') {
      const anchor = this.chest ?? this.spine ?? this.hips;
      if (anchor) anchor.getWorldPosition(_vA);
      else this.root.getWorldPosition(_vA);
      _vTo.set(-0.20, -0.14, 0.16).applyQuaternion(_qBody).add(_vA);
      _vFrom.set(0.24, -0.78, 0.58).normalize().applyQuaternion(_qBody);
    } else if (mode === 'one_hand_ready') {
      if (this.handR) this.handR.getWorldPosition(_vA);
      else this.root.getWorldPosition(_vA);
      _vFrom.set(0.16, -0.14, 0.97).normalize().applyQuaternion(_qBody);
      _vTo.copy(_vA).addScaledVector(_vFrom, 0.09);
    } else {
      // 'brace_chest': braced tightly across chest & right forearm during LAAT/i turbulence
      if (this.handR) this.handR.getWorldPosition(_vA);
      else this.root.getWorldPosition(_vA);
      _vFrom.set(0.62, -0.26, 0.74).normalize().applyQuaternion(_qBody);
      _vTo.copy(_vA).addScaledVector(_vFrom, 0.10);
    }

    prop.parent.worldToLocal(_vTo);
    prop.position.copy(_vTo);

    prop.parent.getWorldQuaternion(_qParent);
    _qParentInv.copy(_qParent).invert();
    _vZ.copy(_vFrom).multiplyScalar(muzzleAxisSign).applyQuaternion(_qParentInv).normalize();
    _vUp.set(0, 1, 0).applyQuaternion(_qBody).applyQuaternion(_qParentInv);
    _vSide.crossVectors(_vUp, _vZ);
    if (_vSide.lengthSq() < 1e-6) _vSide.set(1, 0, 0);
    else _vSide.normalize();
    _vUp.crossVectors(_vZ, _vSide).normalize();
    _mBasis.makeBasis(_vSide, _vUp, _vZ);
    prop.quaternion.setFromRotationMatrix(_mBasis);
  }

  /**
   * Update skeletal pose for current state.
   * `opts.headYaw` / `opts.headPitch`: optional additive head scan angles (radians) synced to helmet beams.
   * `opts.rifleStyle`: `'commando' | 'heavy_wrist' | 'saber' | 'feral'` controls idle/aim arm silhouette.
   * `opts.orderGesture`: optional continuous tactical hand-signal override (`'form_up' | 'search_destroy' | 'secure' | 'none'`).
   * `opts.crouch01` / `opts.lean`: optional tactical combat crouch (0..1) and lateral lean (-1..1).
   */
  update(
    time: number,
    state: AutoRigState,
    dt: number,
    opts: {
      headYaw?: number;
      headPitch?: number;
      rifleStyle?: 'commando' | 'heavy_wrist' | 'saber' | 'feral';
      moveSpeed01?: number;
      orderGesture?: CommandoOrderGesture;
      crouch01?: number;
      lean?: number;
      attackPhase?: 'windup' | 'strike' | 'recover' | null;
      attackProgress?: number;
    } = {},
  ): void {
    const t = time + this.phaseOffset;
    const step = clamp(dt * 7.2, 0, 1);

    if (state !== this.lastState) {
      const fadeDur = state === 'hit' || state === 'parry' ? 0.11 : state === 'dead' ? 0.18 : 0.18;
      this.beginPoseCrossfade(fadeDur);
      if (state === 'hit') this.hitRecoil = 1;
      if (state === 'shoot') this.recoil = Math.max(this.recoil, 0.85);
      this.stateT = 0;
      this.lastState = state;
    }
    this.stateT += dt;
    if (state === 'shoot') {
      this.recoil = Math.max(this.recoil, 0.35 + 0.45 * Math.max(0, Math.sin(t * 11)));
    }
    this.recoil = Math.max(0, this.recoil - dt * 4.4);
    this.hitRecoil = Math.max(0, this.hitRecoil - dt * 2.1);

    if (this.signalT > 0) {
      this.signalT = Math.max(0, this.signalT - dt);
      if (this.signalT <= 0) {
        this.beginPoseCrossfade(0.13);
        this.signalKind = 'none';
      }
    }
    const activeGesture: CommandoOrderGesture =
      opts.orderGesture && opts.orderGesture !== 'none' ? opts.orderGesture : this.signalT > 0 ? this.signalKind : 'none';
    const wantSignal = activeGesture !== 'none' && state !== 'dead' && state !== 'brace_laat' && state !== 'revive_kneel' ? 1 : 0;
    this.signalW = lerp(this.signalW, wantSignal, clamp(dt * 12, 0, 1));

    const isMoving = state === 'walk' || state === 'sprint';
    const wantWalk = isMoving ? clamp(opts.moveSpeed01 ?? 1, 0.25, 1) : 0;
    const wantSprint = state === 'sprint' ? 1 : 0;
    const wantAim = state === 'aim_rifle' || state === 'shoot' ? 1 : 0;
    const wantKneel = state === 'revive_kneel' ? 1 : 0;
    const wantBrace = state === 'brace_laat' ? 1 : 0;
    const wantDead = state === 'dead' ? 1 : 0;
    const wantCrouch = clamp(opts.crouch01 ?? 0, 0, 1) * (1 - wantKneel) * (1 - wantBrace) * (1 - wantDead);

    this.walkW = lerp(this.walkW, wantWalk, step);
    this.sprintW = lerp(this.sprintW, wantSprint, step);
    this.aimW = lerp(this.aimW, wantAim, clamp(dt * 11, 0, 1));
    this.kneelW = lerp(this.kneelW, wantKneel, step);
    this.braceW = lerp(this.braceW, wantBrace, step);
    this.deadW = lerp(this.deadW, wantDead, clamp(dt * 6.2, 0, 1));
    this.crouchW = lerp(this.crouchW, wantCrouch, clamp(dt * 7.2, 0, 1));
    this.leanSm = lerp(this.leanSm, clamp(opts.lean ?? 0, -1, 1), clamp(dt * 7.2, 0, 1));

    const style = opts.rifleStyle ?? (this.hasWings ? 'feral' : 'commando');
    const gaitFreq = style === 'feral' ? 8.6 : style === 'heavy_wrist' ? 4.8 : lerp(5.4, 7.8, this.sprintW);
    this.phase += dt * gaitFreq * (0.15 + 0.85 * this.walkW);

    // Reset all bones to rest before applying procedural pose
    for (let i = 0; i < this.allBones.length; i++) {
      const b = this.allBones[i];
      const rq = this.restQuats.get(b);
      if (rq) b.quaternion.copy(rq);
    }
    if (this.hips) this.hips.position.copy(this.hipsRestPos);
    this.root.updateMatrixWorld(true);

    // Dead / DBNO collapse pose (gravity-accelerated drop with directional momentum)
    if (this.deadW > 0.02) {
      const dRaw = this.deadW;
      const d = clamp(dRaw * dRaw * (1.85 - 0.85 * dRaw), 0, 1);
      const sx = this.deathDirSet ? this.deathSweepX : 0;
      const sy = this.deathDirSet ? this.deathSweepY : 0;
      const sz = this.deathDirSet ? this.deathSweepZ : -1;
      const isOver = this.deathDirSet && (this.deathArc === 'overhead' || this.deathArc === 'dfa' || sy < -0.52);
      const isSide =
        this.deathDirSet &&
        !isOver &&
        (this.deathArc === 'lowsweep' || (Math.abs(sx) > 0.42 && Math.abs(sz) < 0.80));
      const isUpper = this.deathDirSet && (this.deathArc === 'uppercut' || sy > 0.52);

      if (isOver) {
        // Overhead cleave / DFA slam: face-down crumpled collapse
        const twist = sx * 0.28;
        if (this.hips) {
          this.hips.position.x = this.hipsRestPos.x + sx * 0.08 * this.height * d;
          this.hips.position.y = lerp(this.hipsRestPos.y, 0.13 * this.height, d);
          this.hips.position.z = 0.22 * this.height * d;
        }
        applyBoneBodyEuler(this.hips, this.restQuats.get(this.hips!), this.root, Math.PI * 0.46 * d, twist * d, -twist * 0.7 * d);
        applyBoneBodyEuler(this.spine, this.restQuats.get(this.spine!), this.root, -0.18 * d, twist * 0.5 * d, 0);
        applyBoneBodyEuler(this.head, this.restQuats.get(this.head!), this.root, -0.28 * d, (sx >= 0 ? 0.55 : -0.55) * d, 0);
        aimBoneBodyDir(this.thighL, this.shinL, this.root, _vDir.set(0.18, -0.74, 0.64), d);
        aimBoneBodyDir(this.shinL, this.footL, this.root, _vDir.set(0.14, -0.46, -0.88), d);
        aimBoneBodyDir(this.thighR, this.shinR, this.root, _vDir.set(-0.20, -0.78, 0.59), d);
        aimBoneBodyDir(this.shinR, this.footR, this.root, _vDir.set(-0.14, -0.50, -0.86), d);
        aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.54, -0.32, 0.78), d);
        aimBoneBodyDir(this.armR, this.foreArmR, this.root, _vDir.set(-0.56, -0.28, 0.78), d);
      } else if (isSide) {
        // Lateral slash / low sweep: roll sideways along cut direction (+X = left -> -roll tilts top toward +X)
        const dirSign = sx >= 0 ? 1 : -1;
        if (this.hips) {
          this.hips.position.x = this.hipsRestPos.x + dirSign * 0.18 * this.height * d;
          this.hips.position.y = lerp(this.hipsRestPos.y, 0.14 * this.height, d);
          this.hips.position.z = sz * 0.12 * this.height * d;
        }
        applyBoneBodyEuler(
          this.hips,
          this.restQuats.get(this.hips!),
          this.root,
          (-0.28 + sz * 0.24) * d,
          dirSign * 0.52 * d,
          -dirSign * 1.22 * d,
        );
        applyBoneBodyEuler(this.spine, this.restQuats.get(this.spine!), this.root, 0.24 * d, dirSign * 0.26 * d, dirSign * 0.22 * d);
        applyBoneBodyEuler(this.head, this.restQuats.get(this.head!), this.root, 0.30 * d, dirSign * 0.48 * d, -dirSign * 0.30 * d);
        aimBoneBodyDir(this.thighL, this.shinL, this.root, _vDir.set(0.28 * dirSign, -0.68, 0.68), d);
        aimBoneBodyDir(this.shinL, this.footL, this.root, _vDir.set(0.20 * dirSign, -0.76, -0.60), d);
        aimBoneBodyDir(this.thighR, this.shinR, this.root, _vDir.set(-0.22 * dirSign, -0.78, 0.58), d);
        aimBoneBodyDir(this.shinR, this.footR, this.root, _vDir.set(-0.14 * dirSign, -0.84, -0.50), d);
        aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.72, -0.52, 0.45), d);
        aimBoneBodyDir(this.armR, this.foreArmR, this.root, _vDir.set(-0.68, -0.62, 0.38), d);
      } else {
        // Thrust / uppercut / backward blast collapse with directional yaw & roll twist
        const sideRoll = this.deathDirSet ? -sx * 0.32 : 0.14;
        const sideYaw = this.deathDirSet ? sx * 0.44 : 0;
        if (this.hips) {
          this.hips.position.x = this.hipsRestPos.x + sx * 0.10 * this.height * d;
          this.hips.position.y = lerp(this.hipsRestPos.y, 0.14 * this.height, d);
          this.hips.position.z = -0.18 * this.height * d;
        }
        applyBoneBodyEuler(this.hips, this.restQuats.get(this.hips!), this.root, -Math.PI * 0.46 * d, sideYaw * d, sideRoll * d);
        applyBoneBodyEuler(this.spine, this.restQuats.get(this.spine!), this.root, (isUpper ? -0.22 : 0.18) * d, sideYaw * 0.35 * d, -sideRoll * 0.4 * d);
        applyBoneBodyEuler(this.head, this.restQuats.get(this.head!), this.root, (isUpper ? -0.34 : 0.25) * d, (this.deathDirSet ? sx * 0.52 : 0.22) * d, 0);
        aimBoneBodyDir(this.thighL, this.shinL, this.root, _vDir.set(0.16 + sx * 0.12, -0.82, 0.54), d);
        aimBoneBodyDir(this.shinL, this.footL, this.root, _vDir.set(0.12, -0.92, -0.35), d);
        aimBoneBodyDir(this.thighR, this.shinR, this.root, _vDir.set(-0.22 + sx * 0.10, -0.88, 0.40), d);
        aimBoneBodyDir(this.shinR, this.footR, this.root, _vDir.set(-0.18, -0.95, -0.25), d);
        aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.68, -0.64, 0.34), d);
        aimBoneBodyDir(this.armR, this.foreArmR, this.root, _vDir.set(-0.70, -0.58, 0.38), d);
      }
      if (this.hasWings) {
        applyBoneBodyEuler(this.wingL, this.restQuats.get(this.wingL!), this.root, 0, -0.4 * d, -0.3 * d);
        applyBoneBodyEuler(this.wingR, this.restQuats.get(this.wingR!), this.root, 0, 0.4 * d, 0.3 * d);
      }
      this.finishPoseCrossfade(dt);
      return;
    }

    const w = this.walkW * (1 - this.kneelW) * (1 - this.braceW);
    const sp = this.sprintW;
    const rc = this.hitRecoil * this.hitRecoil;
    const kick = this.recoil;
    // Asymmetric stance/swing gait curve: longer planted stance, brisker knee-lift swing phase!
    const rawS = Math.sin(this.phase);
    const stride = (rawS + 0.14 * Math.sin(this.phase * 2)) * w;
    const cosPh = Math.cos(this.phase);
    const liftL = Math.pow(Math.max(0, cosPh), 1.15) * w;
    const liftR = Math.pow(Math.max(0, -cosPh), 1.15) * w;
    const breathe = Math.sin(t * 1.35) * 0.022;

    const saberAtk =
      style === 'saber' &&
      (state === 'attack' || state === 'attack_top' || state === 'attack_left' || state === 'attack_right');
    let saberU = (((this.stateT % 1.15) + 1.15) % 1.15) / 1.15;
    if (opts.attackPhase) {
      const ap = clamp(opts.attackProgress ?? 0, 0, 1);
      if (opts.attackPhase === 'windup') saberU = ap * 0.34;
      else if (opts.attackPhase === 'strike') saberU = 0.34 + ap * 0.32;
      else saberU = 0.66 + ap * 0.34;
    }
    const saberProf = saberAtk ? martialMeleeProfile(saberU, 0.34, 0.66) : null;
    const atkSign = state === 'attack_left' ? 1 : state === 'attack_right' ? -1 : 0;
    const atkDropY = saberProf ? -0.14 * this.height * saberProf.drop : 0;
    const atkHipYaw = saberProf ? atkSign * 0.42 * saberProf.hip + (state === 'attack_top' ? 0.14 * saberProf.hip : 0) : 0;
    const atkChestYaw = saberProf ? atkSign * 0.46 * saberProf.chest + (state === 'attack_top' ? 0.12 * saberProf.chest : 0) : 0;
    const atkPitch = saberProf ? (state === 'attack_top' ? 0.24 * saberProf.chest : 0.14 * saberProf.lunge) : 0;
    const atkRoll = saberProf ? atkSign * 0.16 * saberProf.drop : 0;

    // Directional hit reaction terms in body space (+X left, +Y up, +Z fwd)
    const hitOver = this.hitArc === 'overhead' || this.hitArc === 'dfa' || this.hitSweepY < -0.52;
    const hitUpper = this.hitArc === 'uppercut' || this.hitSweepY > 0.52;
    const hitLow = this.hitArc === 'lowsweep';
    const hitDropY = hitOver
      ? -0.14 * this.height * rc
      : hitUpper
        ? 0.045 * this.height * rc
        : hitLow
          ? -0.09 * this.height * rc
          : -0.025 * this.height * rc;
    const hitPitch = hitOver
      ? 0.44 * rc
      : hitUpper
        ? -0.42 * rc
        : hitLow
          ? 0.24 * rc
          : clamp(this.hitSweepZ * 0.36 - 0.14, -0.42, 0.30) * rc;
    const hitYaw = this.hitSweepX * 0.56 * rc;
    const hitRoll = -this.hitSweepX * 0.30 * rc;

    // 1. Hips biomechanically grounded COG (dips gently at full stride extension, rises softly mid-stance)
    if (this.hips) {
      const smoothBob = (0.5 * Math.cos(this.phase * 2) - 0.5) * (0.032 + 0.016 * sp) * this.height * w;
      const idleBreathY = Math.sin(t * 1.35) * 0.003 * this.height * (1 - w);
      const kneelDrop = -0.24 * this.height * this.kneelW;
      const crouchDrop = -0.14 * this.height * this.crouchW;
      const braceDrop = -0.045 * this.height * this.braceW;
      const feralCrouch = style === 'feral' ? -0.055 * this.height : 0;
      const latShiftX =
        -cosPh * (0.014 + 0.006 * sp) * this.height * w +
        this.leanSm * 0.045 * this.height +
        this.hitSweepX * 0.065 * this.height * rc;
      this.hips.position.x = this.hipsRestPos.x + latShiftX;
      this.hips.position.y = this.hipsRestPos.y + smoothBob + idleBreathY + kneelDrop + crouchDrop + braceDrop + feralCrouch + hitDropY + atkDropY;
      this.hips.position.z = this.hipsRestPos.z + (clamp(this.hitSweepZ * 0.09 - 0.04, -0.11, 0.08) * rc + (saberProf ? 0.09 * saberProf.lunge : 0)) * this.height;
    }

    // 2. Pelvis, Spine, Chest, Neck, Head
    const forwardLean =
      (style === 'feral' ? 0.24 : 0.12 + 0.11 * sp) * w +
      0.24 * this.kneelW +
      0.16 * this.crouchW +
      0.08 * this.braceW +
      atkPitch +
      hitPitch -
      kick * 0.05;
    const hipYaw = stride * (0.12 + 0.06 * sp) + hitYaw * 0.35 + atkHipYaw;
    const hipRoll = -cosPh * 0.040 * w + Math.sin(t * 4.2) * 0.035 * this.braceW - this.leanSm * 0.08 + atkRoll * 0.45 + hitRoll * 0.45;

    const rifleBladeYaw =
      style === 'commando' && this.kneelW <= 0.15 && this.braceW <= 0.15 && state !== 'hologram'
        ? lerp(0.10, 0.25, this.aimW)
        : 0;

    applyBoneBodyEuler(this.hips, this.restQuats.get(this.hips!), this.root, forwardLean * 0.35, hipYaw, hipRoll);
    applyBoneBodyEuler(
      this.spine,
      this.restQuats.get(this.spine!),
      this.root,
      forwardLean * 0.45 + breathe * 0.6,
      -stride * (0.12 + 0.06 * sp) * 0.55 + atkChestYaw * 0.45 + hitYaw * 0.48 + rifleBladeYaw * 0.42,
      -hipRoll * 0.35 + this.leanSm * 0.12 + atkRoll * 0.35 + hitRoll * 0.45,
    );
    applyBoneBodyEuler(
      this.chest,
      this.restQuats.get(this.chest!),
      this.root,
      forwardLean * 0.3 + breathe - kick * 0.08,
      -stride * (0.12 + 0.06 * sp) * 0.55 + atkChestYaw * 0.55 + hitYaw * 0.52 + (state === 'hologram' ? Math.sin(t * 0.7) * 0.08 : 0) + rifleBladeYaw * 0.58,
      this.leanSm * 0.14 + atkRoll * 0.25 + hitRoll * 0.35,
    );

    const headHitPitch = hitOver ? 0.34 * rc : hitUpper ? -0.44 * rc : -hitPitch * 0.45;
    const headLockYaw = -(atkHipYaw + atkChestYaw) * 0.72;
    const scanYaw = (opts.headYaw ?? (state === 'hologram' ? Math.sin(t * 0.65) * 0.14 : Math.sin(t * 0.65) * 0.09)) + headLockYaw + hitYaw * 0.72;
    const scanPitch = (opts.headPitch ?? Math.sin(t * 0.55) * 0.04) + headHitPitch;
    applyBoneBodyEuler(this.neck, this.restQuats.get(this.neck!), this.root, scanPitch * 0.35, scanYaw * 0.35 - rifleBladeYaw * 0.35, -this.leanSm * 0.08 + hitRoll * 0.30);
    applyBoneBodyEuler(this.head, this.restQuats.get(this.head!), this.root, scanPitch * 0.65, scanYaw * 0.65 - rifleBladeYaw * 0.55, -this.leanSm * 0.10 + hitRoll * 0.38);

    // 3. Legs (Kneeling Bacta revive / LAAT wide stance / Athletic stride with stance extension, swing knee tuck & ankle pitch)
    if (this.kneelW > 0.15) {
      const k = this.kneelW;
      // Left knee bent forward planted; right knee dropped down on cavern floor
      aimBoneBodyDir(this.thighL, this.shinL, this.root, _vDir.set(0.08, -0.35, 0.93), k);
      aimBoneBodyDir(this.shinL, this.footL, this.root, _vDir.set(0.04, -0.96, -0.26), k);
      aimBoneBodyDir(this.thighR, this.shinR, this.root, _vDir.set(-0.08, -0.88, -0.46), k);
      aimBoneBodyDir(this.shinR, this.footR, this.root, _vDir.set(-0.04, -0.36, -0.93), k);
      applyBoneBodyEuler(this.footL, this.restQuats.get(this.footL!), this.root, 0.14 * k, 0, 0);
      applyBoneBodyEuler(this.footR, this.restQuats.get(this.footR!), this.root, 0.52 * k, 0, 0);
    } else if (this.braceW > 0.15) {
      const b = this.braceW;
      const sway = Math.sin(t * 4.8) * 0.06;
      aimBoneBodyDir(this.thighL, this.shinL, this.root, _vDir.set(0.24 + sway, -0.90, 0.36), b);
      aimBoneBodyDir(this.shinL, this.footL, this.root, _vDir.set(0.14, -0.97, -0.18), b);
      aimBoneBodyDir(this.thighR, this.shinR, this.root, _vDir.set(-0.24 + sway, -0.92, -0.28), b);
      aimBoneBodyDir(this.shinR, this.footR, this.root, _vDir.set(-0.14, -0.97, -0.18), b);
      applyBoneBodyEuler(this.footL, this.restQuats.get(this.footL!), this.root, -0.10 * b, 0, -0.06 * b);
      applyBoneBodyEuler(this.footR, this.restQuats.get(this.footR!), this.root, 0.10 * b, 0, 0.06 * b);
    } else {
      const amp = (style === 'heavy_wrist' ? 0.30 : style === 'feral' ? 0.52 : 0.46 + 0.18 * sp) * w;
      const lungeW = saberProf ? saberProf.drop : 0;
      const kneeBase = (style === 'feral' ? 0.24 : 0.08) + this.crouchW * 0.34 + lungeW * 0.38;
      // Stance phase stays straighter supporting weight; swing phase tucks knee crisply; saber lunge widens stance
      const lThighZ = stride * amp + kneeBase * 0.52 + lungeW * 0.28;
      const lSwingKnee = liftL * (0.56 + 0.24 * sp);
      const lStanceKnee = (1 - liftL) * (0.06 + Math.max(0, -stride) * 0.10);
      const lShinZ = lThighZ - (lSwingKnee + lStanceKnee + kneeBase);
      aimBoneBodyDir(this.thighL, this.shinL, this.root, _vDir.set(0.06 + this.crouchW * 0.06 + lungeW * 0.14, -Math.sqrt(Math.max(0.25, 1 - lThighZ * lThighZ)), lThighZ), 1);
      aimBoneBodyDir(this.shinL, this.footL, this.root, _vDir.set(0.03 + this.crouchW * 0.03 + lungeW * 0.08, -0.92, clamp(lShinZ, -0.80, 0.30)), 1);

      const rThighZ = -stride * amp + kneeBase * 0.52 - lungeW * 0.34;
      const rSwingKnee = liftR * (0.56 + 0.24 * sp);
      const rStanceKnee = (1 - liftR) * (0.06 + Math.max(0, stride) * 0.10);
      const rShinZ = rThighZ - (rSwingKnee + rStanceKnee + kneeBase);
      aimBoneBodyDir(this.thighR, this.shinR, this.root, _vDir.set(-0.06 - this.crouchW * 0.06 - lungeW * 0.14, -Math.sqrt(Math.max(0.25, 1 - rThighZ * rThighZ)), rThighZ), 1);
      aimBoneBodyDir(this.shinR, this.footR, this.root, _vDir.set(-0.03 - this.crouchW * 0.03 - lungeW * 0.08, -0.92, clamp(rShinZ, -0.80, 0.30)), 1);

      // Animated ankle/foot heel-strike dorsiflexion & toe-off plantarflexion
      const footLPitch = -Math.max(0, stride) * 0.22 * (1 - liftL * 0.4) + Math.max(0, -stride) * 0.30 * (0.35 + 0.65 * liftL) - this.crouchW * 0.12;
      const footRPitch = -Math.max(0, -stride) * 0.22 * (1 - liftR * 0.4) + Math.max(0, stride) * 0.30 * (0.35 + 0.65 * liftR) - this.crouchW * 0.12;
      applyBoneBodyEuler(this.footL, this.restQuats.get(this.footL!), this.root, footLPitch, 0, 0);
      applyBoneBodyEuler(this.footR, this.restQuats.get(this.footR!), this.root, footRPitch, 0, 0);
    }

    // Lock lowest foot cleanly onto cavern floor so crouched/striding commandos NEVER float or sink
    if (this.hips && this.footL && this.footR && this.kneelW < 0.5) {
      this.root.updateMatrixWorld(true);
      const yL = this.root.worldToLocal(this.footL.getWorldPosition(_vA)).y;
      const yR = this.root.worldToLocal(this.footR.getWorldPosition(_vB)).y;
      const minFootY = Math.min(yL, yR);
      const groundBlend = 1 - this.kneelW * 2;
      const corr = clamp(this.footRestY - minFootY, -0.32 * this.height, 0.24 * this.height) * groundBlend;
      this.hips.position.y += corr;
      this.root.updateMatrixWorld(true);
    }

    // 4. Arms (LAAT overhead grab rail / Kneeling Bacta injector / Commando hand signal / Rifle / Saber / Heavy B2 / Feral Geonosian)
    if (this.braceW > 0.15) {
      const b = this.braceW;
      const vib = Math.sin(t * 7.5) * 0.04;
      // Left hand grips overhead LAAT/i grab rail; right hand braces DC-17m across chest!
      aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.18, 0.72 + vib, 0.66), b);
      aimBoneBodyDir(this.foreArmL, this.handL, this.root, _vDir.set(-0.06, 0.94, 0.34), b);
      aimBoneBodyDir(this.armR, this.foreArmR, this.root, _vDir.set(-0.18, -0.68, 0.71), b);
      aimBoneBodyDir(this.foreArmR, this.handR, this.root, _vDir.set(0.32, 0.16, 0.93), b);
    } else if (this.kneelW > 0.15) {
      const k = this.kneelW;
      const pulse = Math.sin(t * 5.2) * 0.08;
      // Both arms extended downward administering Bacta revive dispenser
      aimBoneBodyDir(this.armR, this.foreArmR, this.root, _vDir.set(-0.14, -0.58 + pulse, 0.80), k);
      aimBoneBodyDir(this.foreArmR, this.handR, this.root, _vDir.set(0.22, -0.44, 0.87), k);
      aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.16, -0.64 - pulse, 0.75), k);
      aimBoneBodyDir(this.foreArmL, this.handL, this.root, _vDir.set(-0.24, -0.35, 0.90), k);
    } else if (state === 'hologram') {
      // Composed tactical command gesture (left hand behind back, right hand subtle command gesture)
      const g = Math.sin(t * 1.45) * 0.12;
      aimBoneBodyDir(this.armR, this.foreArmR, this.root, _vDir.set(-0.22, -0.78, 0.58), 1);
      aimBoneBodyDir(this.foreArmR, this.handR, this.root, _vDir.set(0.18, 0.18 + g, 0.96), 1);
      aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.22, -0.88, -0.42), 1);
      aimBoneBodyDir(this.foreArmL, this.handL, this.root, _vDir.set(-0.62, -0.45, -0.64), 1);
    } else if (style === 'saber') {
      const sw = saberProf ? saberProf.blade : meleeSwingCurve(this.stateT, 1.12, 0.34);
      if (state === 'attack' || state === 'attack_top') {
        aimBoneBodyDir(this.armR, this.foreArmR, this.root, _vDir.set(-0.22, 0.45 - sw * 0.72, 0.72), 1);
        aimBoneBodyDir(this.foreArmR, this.handR, this.root, _vDir.set(0.12, 0.32 - sw * 0.78, 0.78), 1);
        aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.32, -0.52, 0.78), 1);
        aimBoneBodyDir(this.foreArmL, this.handL, this.root, _vDir.set(-0.25, 0.08, 0.96), 1);
      } else if (state === 'attack_left') {
        aimBoneBodyDir(this.armR, this.foreArmR, this.root, _vDir.set(-0.35 + sw * 0.78, -0.18, 0.78), 1);
        aimBoneBodyDir(this.foreArmR, this.handR, this.root, _vDir.set(sw * 0.85, 0.05, 0.65), 1);
        aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.45, -0.45, 0.76), 1);
        aimBoneBodyDir(this.foreArmL, this.handL, this.root, _vDir.set(0.12, 0.14, 0.98), 1);
      } else if (state === 'attack_right') {
        aimBoneBodyDir(this.armR, this.foreArmR, this.root, _vDir.set(-0.15 - sw * 0.72, -0.15, 0.78), 1);
        aimBoneBodyDir(this.foreArmR, this.handR, this.root, _vDir.set(-sw * 0.82, 0.08, 0.68), 1);
        aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.38, -0.55, 0.74), 1);
        aimBoneBodyDir(this.foreArmL, this.handL, this.root, _vDir.set(-0.18, 0.12, 0.97), 1);
      } else if (state === 'parry') {
        aimBoneBodyDir(this.armR, this.foreArmR, this.root, _vDir.set(-0.12, 0.18, 0.97), 1);
        aimBoneBodyDir(this.foreArmR, this.handR, this.root, _vDir.set(0.55, 0.45, 0.70), 1);
        aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.18, -0.22, 0.95), 1);
        aimBoneBodyDir(this.foreArmL, this.handL, this.root, _vDir.set(-0.35, 0.28, 0.89), 1);
      } else {
        // Composed Makashi / Inquisitor officer ready guard with natural counter-stride off-hand swing
        aimBoneBodyDir(this.armR, this.foreArmR, this.root, _vDir.set(-0.22, -0.68 + stride * 0.18, 0.69 - stride * 0.12), 1);
        aimBoneBodyDir(this.foreArmR, this.handR, this.root, _vDir.set(0.15, -0.08 + breathe * 1.5, 0.98), 1);
        aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.28, -0.78 - stride * 0.30, 0.42 + stride * 0.26), 1);
        aimBoneBodyDir(this.foreArmL, this.handL, this.root, _vDir.set(-0.12, -0.35 + Math.max(0, stride) * 0.24, 0.92), 1);
      }
    } else if (style === 'heavy_wrist') {
      // B2 Super Battle Droid: heavy armored right wrist-cannon raised forward with recoil kick & counter-swing left arm
      const raise = lerp(0.52, 0.96, this.aimW);
      const rKickY = kick * 0.24;
      aimBoneBodyDir(this.armR, this.foreArmR, this.root, _vDir.set(-0.16, -0.82 + raise * 0.68 + rKickY, 0.42 + raise * 0.56), 1);
      aimBoneBodyDir(this.foreArmR, this.handR, this.root, _vDir.set(0.06, -0.18 + raise * 0.22 + rKickY * 1.3, 0.96), 1);
      aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.24, -0.86, 0.22 - stride * 0.34), 1);
      aimBoneBodyDir(this.foreArmL, this.handL, this.root, _vDir.set(0.08, -0.62, 0.72 - stride * 0.24), 1);
    } else if (style === 'feral') {
      // Geonosian Zombie: predatory forward-clawed lunge & swipe!
      const sw = state === 'attack' ? meleeSwingCurve(this.stateT, 0.68, 0.35) : 0;
      const slash = state === 'attack' ? sw * 0.72 : Math.sin(t * 4.2) * 0.12;
      aimBoneBodyDir(this.armR, this.foreArmR, this.root, _vDir.set(-0.24, -0.25 + slash, 0.90), 1);
      aimBoneBodyDir(this.foreArmR, this.handR, this.root, _vDir.set(0.12, -0.35 - slash * 0.5, 0.92), 1);
      aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.24, -0.25 - slash, 0.90), 1);
      aimBoneBodyDir(this.foreArmL, this.handL, this.root, _vDir.set(-0.12, -0.35 + slash * 0.5, 0.92), 1);
    } else {
      // Republic Commando / Clone P1 / Scout Trooper: rigid two-handed DC-17m rifle frame with low-ready sprint carry
      const a = this.aimW;
      const spCarry = sp * (1 - a);
      const rKick = kick * 0.14;
      const H = this.height;
      const hipsDy = this.hips ? this.hips.position.y - this.hipsRestPos.y : 0;
      const baseZ = this.hips ? this.hipsRestPos.z : 0;
      const carryBob = Math.cos(this.phase * 2) * (0.012 + 0.010 * sp) * w * (1 - a);
      const carrySway = Math.sin(this.phase) * (0.014 + 0.012 * sp) * w * (1 - a);

      // Cohesive right trigger hand & left foregrip moving together as a solid rifle
      const rReadyX = lerp(-0.105, -0.115, spCarry);
      const rReadyY = lerp(0.675, 0.625, spCarry);
      const rReadyZ = lerp(0.145, 0.145, spCarry);
      _vA.set(
        (lerp(rReadyX, -0.092, a) + carrySway) * H,
        (lerp(rReadyY, 0.735, a) + carryBob + rKick * 0.04) * H + hipsDy,
        baseZ + (lerp(rReadyZ, 0.125, a) - rKick * 0.055) * H,
      );
      _vB.set(-0.25 * H, 0.48 * H + hipsDy, baseZ - 0.10 * H);
      solveArmBodyIK(this.armR, this.foreArmR, this.handR, this.root, _vA, _vB, 1);

      if (this.signalW > 0.04 && activeGesture !== 'none') {
        // Crisp Republic Commando tactical left-hand signal while right arm holds DC-17m low-ready!
        const sigU = this.signalT > 0 ? clamp(1 - this.signalT / Math.max(0.01, this.signalDur), 0, 1) : ((t * 0.85) % 1);
        const swSig = this.signalW;
        if (activeGesture === 'form_up') {
          const circ = sigU * Math.PI * 4;
          aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.32 + Math.cos(circ) * 0.14, 0.72, 0.58 + Math.sin(circ) * 0.14), swSig);
          aimBoneBodyDir(this.foreArmL, this.handL, this.root, _vDir.set(0.10 + Math.cos(circ) * 0.24, 0.92, 0.28 + Math.sin(circ) * 0.24), swSig);
        } else if (activeGesture === 'search_destroy') {
          const chop = Math.sin(sigU * Math.PI * 4);
          aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.16, 0.26 + Math.max(0, chop) * 0.28, 0.92), swSig);
          aimBoneBodyDir(this.foreArmL, this.handL, this.root, _vDir.set(-0.04, 0.12 - chop * 0.42, 0.94), swSig);
        } else {
          // 'secure': palm press down twice
          const press = Math.sin(sigU * Math.PI * 4) * 0.22;
          aimBoneBodyDir(this.armL, this.foreArmL, this.root, _vDir.set(0.46, -0.08 + press, 0.84), swSig);
          aimBoneBodyDir(this.foreArmL, this.handL, this.root, _vDir.set(0.24, -0.34 + press * 1.4, 0.88), swSig);
        }
      } else {
        // Left support hand grips forward barrel handguard aiming forward (+Z)
        const lReadyX = lerp(-0.015, 0.075, spCarry);
        const lReadyY = lerp(0.670, 0.605, spCarry);
        const lReadyZ = lerp(0.270, 0.245, spCarry);
        _vA.set(
          (lerp(lReadyX, -0.045, a) + carrySway) * H,
          (lerp(lReadyY, 0.738, a) + carryBob + rKick * 0.04) * H + hipsDy,
          baseZ + (lerp(lReadyZ, 0.285, a) - rKick * 0.055) * H,
        );
        _vB.set(0.22 * H, 0.48 * H + hipsDy, baseZ + 0.08 * H);
        solveArmBodyIK(this.armL, this.foreArmL, this.handL, this.root, _vA, _vB, 1);
      }
    }

    // 5. Geonosian Dorsal Wings: rapid insectoid buzzing flap!
    if (this.hasWings && this.wingL && this.wingR) {
      const wingFreq = state === 'attack' || state === 'sprint' ? 32 : state === 'walk' ? 24 : 14;
      const wingAmp = state === 'attack' || state === 'sprint' ? 0.52 : state === 'walk' ? 0.36 : 0.16;
      const flap = Math.sin(t * wingFreq) * wingAmp;
      const pitchBuzz = Math.cos(t * wingFreq) * wingAmp * 0.35;
      applyBoneBodyEuler(this.wingL, this.restQuats.get(this.wingL), this.root, pitchBuzz, -0.18 + flap, 0.12 + flap * 0.45);
      applyBoneBodyEuler(this.wingR, this.restQuats.get(this.wingR), this.root, pitchBuzz, 0.18 - flap, -0.12 - flap * 0.45);
    }

    this.finishPoseCrossfade(dt);
  }
}

// ============================================================================
// Real 53-Bone B1 Battle Droid Rig Controller (`assets/rc/b1_droid.glb`)
// ============================================================================

export type B1PoseState = 'idle' | 'walk' | 'aim_rifle' | 'shoot' | 'hit' | 'dead';

/**
 * Animates the real 53-bone `b1_droid.glb` (2 SkinnedMeshes + 40 bone-parented mechanical parts).
 * - Clones safely via `SkeletonUtils.clone` (NEVER `.clone(true)` on SkinnedMesh!).
 * - Maps sanitized dot-stripped bone names (`Bone_02` hips, `Bone006_03..Bone010_07` spine/neck/head,
 *   `Bone011_08..Bone014_011` & `Bone025_016..Bone028_019` arms, `Bone002_024..Bone005_026` & `Bone022_027..Bone024_029` legs).
 * - Auto-identifies Left/Right chains from rest world X sign after +Z facing normalization!
 * - Drives walk/aim/shoot/recoil/hit/death via clean world-space bone aiming.
 */
export class B1DroidRigController {
  readonly group = new THREE.Group();
  private yawPivot = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly boundBoneCount: number;

  private hips: THREE.Bone | null = null;
  private spine1: THREE.Bone | null = null;
  private spine2: THREE.Bone | null = null;
  private spine3: THREE.Bone | null = null;
  private neck: THREE.Bone | null = null;
  private head: THREE.Bone | null = null;
  private headEnd: THREE.Object3D | null = null;

  private clavicleL: THREE.Bone | null = null;
  private armL: THREE.Bone | null = null;
  private foreArmL: THREE.Bone | null = null;
  private handL: THREE.Bone | null = null;
  private handLTip: THREE.Object3D | null = null;

  private clavicleR: THREE.Bone | null = null;
  private armR: THREE.Bone | null = null;
  private foreArmR: THREE.Bone | null = null;
  private handR: THREE.Bone | null = null;
  private handRTip: THREE.Object3D | null = null;

  private thighL: THREE.Bone | null = null;
  private shinL: THREE.Bone | null = null;
  private footL: THREE.Bone | null = null;

  private thighR: THREE.Bone | null = null;
  private shinR: THREE.Bone | null = null;
  private footR: THREE.Bone | null = null;

  private controlledBones: THREE.Bone[] = [];
  private restQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private prevPoseQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private lastOutQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private hipsRestPos = new THREE.Vector3();
  private prevHipsPos = new THREE.Vector3();
  private lastOutHipsPos = new THREE.Vector3();
  private hipsParentScale = 1;
  private footRestY = 0;
  private hasPoseSnap = false;
  private blendT = 0;
  private blendDur = 0.13;

  private walkW = 0;
  private aimW = 0;
  private deadW = 0;
  private recoil = 0;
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
  private phase = 0;
  private lastState: B1PoseState = 'idle';
  private phaseOffset: number;
  private deathSeed: number;
  private servoYawSm = 0;
  private servoRollSm = 0;

  /**
   * @param normalizedSource An already-normalized upright `b1_droid.glb` scene (standing at Y=0..H).
   *   If raw `b1_droid.glb` still faces +X (shoulders span Z instead of X), this constructor automatically
   *   applies `-Math.PI / 2` Y rotation inside `this.group` so the droid faces +Z cleanly!
   */
  constructor(
    normalizedSource: THREE.Object3D,
    phaseOffset = 0,
    private slumped = false,
    norm?: { scale?: number; offset?: THREE.Vector3 },
  ) {
    this.phaseOffset = phaseOffset;
    this.deathSeed = Math.abs(Math.sin(phaseOffset * 12.9898 + 1.37) * 43758.5453) % 1;
    this.model = SkeletonUtils.clone(normalizedSource);
    if (norm?.scale !== undefined) {
      this.model.scale.multiplyScalar(norm.scale);
    }
    if (norm?.offset) {
      this.model.position.copy(norm.offset);
    }
    this.model.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) {
        o.frustumCulled = false;
      }
    });
    this.yawPivot.add(this.model);
    this.group.add(this.yawPivot);

    // Map sanitized dot-stripped bone names
    const bySan = new Map<string, THREE.Bone>();
    this.model.traverse((o) => {
      if ((o as THREE.Bone).isBone) {
        const san = sanitizeBoneName(o.name);
        if (!bySan.has(san)) bySan.set(san, o as THREE.Bone);
      }
    });

    const getB = (san: string) => bySan.get(san) ?? null;

    this.hips = getB('Bone_02');
    this.spine1 = getB('Bone006_03');
    this.spine2 = getB('Bone007_04');
    this.spine3 = getB('Bone008_05');
    this.neck = getB('Bone009_06');
    this.head = getB('Bone010_07');
    this.headEnd = getB('Bone010_end_037');

    // Candidate arm & leg chains (dot-stripped names)
    const armChainA = [getB('Bone011_08'), getB('Bone012_09'), getB('Bone013_010'), getB('Bone014_011'), getB('Bone017_012')];
    const armChainB = [getB('Bone025_016'), getB('Bone026_017'), getB('Bone027_018'), getB('Bone028_019'), getB('Bone031_020')];
    const legChainA = [getB('Bone002_024'), getB('Bone003_025'), getB('Bone005_026')];
    const legChainB = [getB('Bone022_027'), getB('Bone023_028'), getB('Bone024_029')];

    // Auto-calibrate facing (+Z): check if shoulder span is along Z instead of X (raw Sketchfab B1 faces +X!)
    this.group.updateMatrixWorld(true);
    if (armChainA[1] && armChainB[1]) {
      armChainA[1].getWorldPosition(_vA);
      armChainB[1].getWorldPosition(_vB);
      const dx = Math.abs(_vA.x - _vB.x);
      const dz = Math.abs(_vA.z - _vB.z);
      if (dz > dx * 1.5) {
        // Check snout direction (head -> headEnd) to pick exact -PI/2 vs +PI/2
        let yawFix = -Math.PI * 0.5;
        if (this.head && this.headEnd) {
          this.head.getWorldPosition(_vA);
          this.headEnd.getWorldPosition(_vB);
          if (_vB.x - _vA.x < 0) yawFix = Math.PI * 0.5;
        }
        this.yawPivot.rotation.y += yawFix;
        this.group.updateMatrixWorld(true);
      }
    }

    // Auto-identify Left (+X) vs Right (-X) chains from rest world X sign!
    const xOf = (b: THREE.Object3D | null): number => {
      if (!b) return 0;
      b.getWorldPosition(_vA);
      return _vA.x;
    };

    const aIsLeftArm = xOf(armChainA[1]) >= xOf(armChainB[1]);
    const leftArm = aIsLeftArm ? armChainA : armChainB;
    const rightArm = aIsLeftArm ? armChainB : armChainA;

    this.clavicleL = leftArm[0];
    this.armL = leftArm[1];
    this.foreArmL = leftArm[2];
    this.handL = leftArm[3];
    this.handLTip = leftArm[4];

    this.clavicleR = rightArm[0];
    this.armR = rightArm[1];
    this.foreArmR = rightArm[2];
    this.handR = rightArm[3];
    this.handRTip = rightArm[4];

    const aIsLeftLeg = xOf(legChainA[0]) >= xOf(legChainB[0]);
    const leftLeg = aIsLeftLeg ? legChainA : legChainB;
    const rightLeg = aIsLeftLeg ? legChainB : legChainA;

    this.thighL = leftLeg[0];
    this.shinL = leftLeg[1];
    this.footL = leftLeg[2];

    this.thighR = rightLeg[0];
    this.shinR = rightLeg[1];
    this.footR = rightLeg[2];

    for (const b of [
      this.hips,
      this.spine1,
      this.spine2,
      this.spine3,
      this.neck,
      this.head,
      this.clavicleL,
      this.armL,
      this.foreArmL,
      this.handL,
      this.clavicleR,
      this.armR,
      this.foreArmR,
      this.handR,
      this.thighL,
      this.shinL,
      this.footL,
      this.thighR,
      this.shinR,
      this.footR,
    ]) {
      if (b) {
        this.controlledBones.push(b);
        this.restQuats.set(b, b.quaternion.clone());
        this.prevPoseQuats.set(b, b.quaternion.clone());
        this.lastOutQuats.set(b, b.quaternion.clone());
      }
    }
    this.boundBoneCount = this.controlledBones.length;

    if (this.hips) {
      this.hipsRestPos.copy(this.hips.position);
      this.prevHipsPos.copy(this.hips.position);
      this.lastOutHipsPos.copy(this.hips.position);
      if (this.hips.parent) {
        this.hips.parent.getWorldScale(_vB);
        this.hipsParentScale = Math.max(1e-5, Math.abs(_vB.y));
      }
    }
    this.group.updateMatrixWorld(true);
    const fL = this.footL ? this.group.worldToLocal(this.footL.getWorldPosition(_vA)).y : 0.06;
    const fR = this.footR ? this.group.worldToLocal(this.footR.getWorldPosition(_vB)).y : 0.06;
    this.footRestY = Math.min(fL, fR);

    if (this.slumped) {
      this.applySlumpedPropPose();
    }
  }

  /** Fold limbs naturally for salvaged / powered-down seated B1 Battle Droid props (First Temple salvage). */
  private applySlumpedPropPose(): void {
    this.group.updateMatrixWorld(true);
    // Lower pelvis cleanly onto seated height on the stone dais / low plinth (never tilted like a rigid plank)
    if (this.hips) {
      this.hips.position.set(
        this.hipsRestPos.x,
        this.hipsRestPos.y - 0.62 / this.hipsParentScale,
        this.hipsRestPos.z,
      );
      applyBoneBodyEuler(this.hips, this.restQuats.get(this.hips), this.group, -0.14, 0.08, 0.05);
    }
    // Slump torso forward & droop head downward in powered-down sleep posture
    applyBoneBodyEuler(this.spine1, this.restQuats.get(this.spine1!), this.group, 0.24, 0.05, 0.06);
    applyBoneBodyEuler(this.spine2, this.restQuats.get(this.spine2!), this.group, 0.34, 0.10, 0.10);
    applyBoneBodyEuler(this.spine3, this.restQuats.get(this.spine3!), this.group, 0.20, 0.04, 0.05);
    applyBoneBodyEuler(this.neck, this.restQuats.get(this.neck!), this.group, 0.30, -0.10, 0.12);
    applyBoneBodyEuler(this.head, this.restQuats.get(this.head!), this.group, 0.52, -0.22, 0.22);
    // Seated thighs angled forward & knees bent so shins/feet rest naturally on stone dais
    aimBoneBodyDir(this.thighL, this.shinL, this.group, _vDir.set(0.26, -0.20, 0.94), 1);
    aimBoneBodyDir(this.shinL, this.footL, this.group, _vDir.set(0.14, -0.82, 0.56), 1);
    aimBoneBodyDir(this.thighR, this.shinR, this.group, _vDir.set(-0.24, -0.18, 0.95), 1);
    aimBoneBodyDir(this.shinR, this.footR, this.group, _vDir.set(-0.12, -0.84, 0.52), 1);
    // Right forearm resting near knee/stone; left salvageable arm hanging relaxed beside stone
    aimBoneBodyDir(this.armR, this.foreArmR, this.group, _vDir.set(-0.24, -0.78, 0.58), 1);
    aimBoneBodyDir(this.foreArmR, this.handR, this.group, _vDir.set(0.22, -0.44, 0.87), 1);
    aimBoneBodyDir(this.armL, this.foreArmL, this.group, _vDir.set(0.32, -0.84, 0.44), 1);
    aimBoneBodyDir(this.foreArmL, this.handL, this.group, _vDir.set(0.14, -0.68, 0.72), 1);
    this.group.updateMatrixWorld(true);
  }

  triggerShootRecoil(strength = 1): void {
    this.recoil = Math.max(this.recoil, strength);
  }

  triggerHit(): void {
    this.hitRecoil = 1;
    this.hitSweepX = 0;
    this.hitSweepY = 0;
    this.hitSweepZ = -1;
    this.hitArc = '';
  }

  triggerDirectionalHit(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.hitRecoil = 1;
    this.hitSweepX = clamp(localSweepX, -1, 1);
    this.hitSweepY = clamp(localSweepY, -1, 1);
    this.hitSweepZ = clamp(localSweepZ, -1, 1);
    this.hitArc = arc;
    this.beginPoseCrossfade(0.06);
  }

  triggerDirectionalDeath(localSweepX: number, localSweepY: number, localSweepZ: number, arc = ''): void {
    this.deathDirSet = true;
    this.deathSweepX = clamp(localSweepX, -1, 1);
    this.deathSweepY = clamp(localSweepY, -1, 1);
    this.deathSweepZ = clamp(localSweepZ, -1, 1);
    this.deathArc = arc;
    this.beginPoseCrossfade(0.09);
  }

  getRightHandWorldPos(out: THREE.Vector3): THREE.Vector3 {
    if (this.handR) return this.handR.getWorldPosition(out);
    return this.group.getWorldPosition(out);
  }

  getLeftHandWorldPos(out: THREE.Vector3): THREE.Vector3 {
    if (this.handL) return this.handL.getWorldPosition(out);
    return this.group.getWorldPosition(out);
  }

  /** Align an E-5 blaster prop cleanly between B1's animated right and left hands with upright roll stabilization. */
  alignBlasterProp(prop: THREE.Object3D): void {
    if (!this.handR || !this.handL || !prop.parent) return;
    this.group.updateMatrixWorld(true);
    this.handR.getWorldPosition(_vA);
    this.handL.getWorldPosition(_vB);
    _vFrom.subVectors(_vB, _vA);
    if (_vFrom.lengthSq() < 1e-4) return;
    _vFrom.normalize();

    _vTo.copy(_vA).addScaledVector(_vFrom, 0.14);
    prop.parent.worldToLocal(_vTo);
    prop.position.copy(_vTo);

    prop.parent.getWorldQuaternion(_qParent);
    _qParentInv.copy(_qParent).invert();
    this.group.getWorldQuaternion(_qBody);
    _vZ.copy(_vFrom).applyQuaternion(_qParentInv).normalize();
    _vUp.set(0, 1, 0).applyQuaternion(_qBody).applyQuaternion(_qParentInv);
    _vSide.crossVectors(_vUp, _vZ);
    if (_vSide.lengthSq() < 1e-6) _vSide.set(1, 0, 0);
    else _vSide.normalize();
    _vUp.crossVectors(_vZ, _vSide).normalize();
    _mBasis.makeBasis(_vSide, _vUp, _vZ);
    prop.quaternion.setFromRotationMatrix(_mBasis);
  }

  private beginPoseCrossfade(dur: number): void {
    if (!this.hasPoseSnap) return;
    for (let i = 0; i < this.controlledBones.length; i++) {
      const b = this.controlledBones[i];
      const dst = this.prevPoseQuats.get(b);
      const src = this.lastOutQuats.get(b);
      if (dst && src) dst.copy(src);
    }
    this.prevHipsPos.copy(this.lastOutHipsPos);
    this.blendDur = Math.max(0.05, dur);
    this.blendT = this.blendDur;
  }

  private finishPoseCrossfade(dt: number): void {
    if (this.blendT > 0 && this.hasPoseSnap) {
      this.blendT = Math.max(0, this.blendT - dt);
      const alpha = smooth01(1 - this.blendT / Math.max(0.001, this.blendDur));
      for (let i = 0; i < this.controlledBones.length; i++) {
        const b = this.controlledBones[i];
        const pq = this.prevPoseQuats.get(b);
        if (pq) b.quaternion.slerpQuaternions(pq, b.quaternion, alpha);
      }
      if (this.hips) {
        this.hips.position.lerpVectors(this.prevHipsPos, this.hips.position, alpha);
      }
      this.group.updateMatrixWorld(true);
    }
    for (let i = 0; i < this.controlledBones.length; i++) {
      const b = this.controlledBones[i];
      const out = this.lastOutQuats.get(b);
      if (out) out.copy(b.quaternion);
    }
    if (this.hips) this.lastOutHipsPos.copy(this.hips.position);
    this.hasPoseSnap = true;
  }

  update(time: number, state: B1PoseState, dt: number): void {
    if (this.slumped) return;
    const t = time + this.phaseOffset;
    const step = clamp(dt * 8.5, 0, 1);

    if (state !== this.lastState) {
      this.beginPoseCrossfade(state === 'hit' ? 0.08 : 0.13);
      if (state === 'hit') this.hitRecoil = 1;
      if (state === 'shoot') this.recoil = Math.max(this.recoil, 0.9);
      this.lastState = state;
    }
    if (state === 'shoot') {
      this.recoil = Math.max(this.recoil, 0.35 + 0.45 * Math.max(0, Math.sin(t * 11)));
    }
    this.recoil = Math.max(0, this.recoil - dt * 4.5);
    this.hitRecoil = Math.max(0, this.hitRecoil - dt * 2.1);

    this.walkW = lerp(this.walkW, state === 'walk' ? 1 : 0, step);
    this.aimW = lerp(this.aimW, state === 'aim_rifle' || state === 'shoot' ? 1 : state === 'walk' ? 0.25 : 0.35, step);
    this.deadW = lerp(this.deadW, state === 'dead' ? 1 : 0, clamp(dt * 6.0, 0, 1));
    this.phase += dt * 5.4 * (0.20 + 0.80 * this.walkW);

    // Reset all controlled bones to rest
    for (let i = 0; i < this.controlledBones.length; i++) {
      const b = this.controlledBones[i];
      const rq = this.restQuats.get(b);
      if (rq) b.quaternion.copy(rq);
    }
    if (this.hips) this.hips.position.copy(this.hipsRestPos);
    this.group.updateMatrixWorld(true);

    // Directional saber/melee death collapse (gravity-accelerated drop)
    if (this.deadW > 0.02) {
      const dRaw = this.deadW;
      const d = clamp(dRaw * dRaw * (1.85 - 0.85 * dRaw), 0, 1);
      const sx = this.deathDirSet ? this.deathSweepX : 0;
      const sy = this.deathDirSet ? this.deathSweepY : 0;
      const sz = this.deathDirSet ? this.deathSweepZ : -1;
      let mode: 'back' | 'side' | 'front';
      let sideSign: number;
      if (this.deathDirSet) {
        if (this.deathArc === 'overhead' || this.deathArc === 'dfa' || sy < -0.52) {
          mode = 'front';
        } else if (this.deathArc === 'lowsweep' || (Math.abs(sx) > 0.42 && Math.abs(sz) < 0.80)) {
          mode = 'side';
        } else {
          mode = 'back';
        }
        sideSign = sx >= 0 ? 1 : -1;
      } else {
        mode = this.deathSeed < 0.36 ? 'back' : this.deathSeed < 0.70 ? 'side' : 'front';
        sideSign = this.deathSeed < 0.5 ? 1 : -1;
      }

      if (mode === 'back') {
        // Archetype 1: Dramatic backward blast-stumble (with directional twist from strike)
        const yawTwist = this.deathDirSet ? sx * 0.46 : sideSign * 0.24;
        const rollTwist = this.deathDirSet ? -sx * 0.30 : sideSign * 0.18;
        const isUpper = this.deathDirSet && (this.deathArc === 'uppercut' || sy > 0.52);
        if (this.hips) {
          this.hips.position.x = this.hipsRestPos.x + (sx * 0.14 * d) / this.hipsParentScale;
          this.hips.position.y = this.hipsRestPos.y - (0.84 * d) / this.hipsParentScale;
          this.hips.position.z = this.hipsRestPos.z - (0.28 * d) / this.hipsParentScale;
        }
        applyBoneBodyEuler(this.hips, this.restQuats.get(this.hips!), this.group, -Math.PI * 0.48 * d, yawTwist * d, rollTwist * d);
        applyBoneBodyEuler(this.spine2, this.restQuats.get(this.spine2!), this.group, (isUpper ? -0.22 : 0.18) * d, -yawTwist * 0.5 * d, -rollTwist * 0.6 * d);
        applyBoneBodyEuler(this.head, this.restQuats.get(this.head!), this.group, (isUpper ? -0.34 : 0.44) * d, (this.deathDirSet ? sx * 0.52 : sideSign * 0.34) * d, 0);
        applyBoneBodyEuler(this.clavicleL, this.restQuats.get(this.clavicleL!), this.group, 0, -0.18 * d, 0.24 * d);
        applyBoneBodyEuler(this.clavicleR, this.restQuats.get(this.clavicleR!), this.group, 0, 0.18 * d, -0.24 * d);
        aimBoneBodyDir(this.thighL, this.shinL, this.group, _vDir.set(0.24, -0.05, 0.96), d);
        aimBoneBodyDir(this.shinL, this.footL, this.group, _vDir.set(0.18, -0.04, 0.98), d);
        aimBoneBodyDir(this.thighR, this.shinR, this.group, _vDir.set(-0.26, -0.05, 0.96), d);
        aimBoneBodyDir(this.shinR, this.footR, this.group, _vDir.set(-0.18, -0.04, 0.98), d);
        aimBoneBodyDir(this.armL, this.foreArmL, this.group, _vDir.set(0.76, -0.06, 0.62), d);
        aimBoneBodyDir(this.armR, this.foreArmR, this.group, _vDir.set(-0.76, -0.06, 0.62), d);
      } else if (mode === 'side') {
        // Archetype 2: Sideways mechanical crumple lying flat along cut direction
        if (this.hips) {
          this.hips.position.x = this.hipsRestPos.x + (sideSign * 0.26 * d) / this.hipsParentScale;
          this.hips.position.y = this.hipsRestPos.y - (0.86 * d) / this.hipsParentScale;
          this.hips.position.z = this.hipsRestPos.z + (sz * 0.12 * d) / this.hipsParentScale;
        }
        applyBoneBodyEuler(this.hips, this.restQuats.get(this.hips!), this.group, (-0.18 + sz * 0.18) * d, sideSign * 0.42 * d, -sideSign * 1.48 * d);
        applyBoneBodyEuler(this.spine1, this.restQuats.get(this.spine1!), this.group, 0.12 * d, 0, sideSign * 0.14 * d);
        applyBoneBodyEuler(this.spine2, this.restQuats.get(this.spine2!), this.group, 0.16 * d, sideSign * 0.20 * d, sideSign * 0.12 * d);
        applyBoneBodyEuler(this.head, this.restQuats.get(this.head!), this.group, 0.24 * d, sideSign * 0.40 * d, -sideSign * 0.24 * d);
        applyBoneBodyEuler(this.clavicleL, this.restQuats.get(this.clavicleL!), this.group, 0, 0.12 * d, -0.18 * d);
        applyBoneBodyEuler(this.clavicleR, this.restQuats.get(this.clavicleR!), this.group, 0, -0.12 * d, 0.18 * d);
        aimBoneBodyDir(this.thighL, this.shinL, this.group, _vDir.set(0.32 * sideSign, -0.04, 0.94), d);
        aimBoneBodyDir(this.shinL, this.footL, this.group, _vDir.set(0.18 * sideSign, -0.04, 0.98), d);
        aimBoneBodyDir(this.thighR, this.shinR, this.group, _vDir.set(-0.22 * sideSign, -0.04, 0.97), d);
        aimBoneBodyDir(this.shinR, this.footR, this.group, _vDir.set(-0.14 * sideSign, -0.04, 0.99), d);
        aimBoneBodyDir(this.armL, this.foreArmL, this.group, _vDir.set(0.68, -0.06, 0.72), d);
        aimBoneBodyDir(this.armR, this.foreArmR, this.group, _vDir.set(-0.68, -0.06, 0.72), d);
      } else {
        // Archetype 3: Forward knee-buckle faceplant lying flat (overhead cleave / DFA slam)
        const yawTwist = this.deathDirSet ? sx * 0.28 : sideSign * 0.18;
        if (this.hips) {
          this.hips.position.x = this.hipsRestPos.x + (sx * 0.10 * d) / this.hipsParentScale;
          this.hips.position.y = this.hipsRestPos.y - (0.86 * d) / this.hipsParentScale;
          this.hips.position.z = this.hipsRestPos.z + (0.28 * d) / this.hipsParentScale;
        }
        applyBoneBodyEuler(this.hips, this.restQuats.get(this.hips!), this.group, Math.PI * 0.48 * d, yawTwist * d, -yawTwist * 0.6 * d);
        applyBoneBodyEuler(this.spine2, this.restQuats.get(this.spine2!), this.group, -0.16 * d, 0, 0);
        applyBoneBodyEuler(this.head, this.restQuats.get(this.head!), this.group, -0.28 * d, sideSign * 0.34 * d, 0);
        applyBoneBodyEuler(this.clavicleL, this.restQuats.get(this.clavicleL!), this.group, 0, -0.22 * d, 0.14 * d);
        applyBoneBodyEuler(this.clavicleR, this.restQuats.get(this.clavicleR!), this.group, 0, 0.22 * d, -0.14 * d);
        aimBoneBodyDir(this.thighL, this.shinL, this.group, _vDir.set(0.18, -0.04, -0.98), d);
        aimBoneBodyDir(this.shinL, this.footL, this.group, _vDir.set(0.12, -0.04, -0.99), d);
        aimBoneBodyDir(this.thighR, this.shinR, this.group, _vDir.set(-0.18, -0.04, -0.98), d);
        aimBoneBodyDir(this.shinR, this.footR, this.group, _vDir.set(-0.12, -0.04, -0.99), d);
        aimBoneBodyDir(this.armL, this.foreArmL, this.group, _vDir.set(0.56, -0.06, 0.82), d);
        aimBoneBodyDir(this.armR, this.foreArmR, this.group, _vDir.set(-0.56, -0.06, 0.82), d);
      }
      this.finishPoseCrossfade(dt);
      return;
    }

    const w = this.walkW;
    const idleW = 1 - w;
    const rc = this.hitRecoil * this.hitRecoil;
    const kick = this.recoil;
    const stride = Math.sin(this.phase) * w;
    const cosPh = Math.cos(this.phase);
    // Swing knee flexion aligns with forward sweep (cosPh > 0 for L, cosPh < 0 for R)
    const swingL = Math.pow(Math.max(0, cosPh), 0.85) * w;
    const swingR = Math.pow(Math.max(0, -cosPh), 0.85) * w;

    // Directional hit reaction terms for clanky B1 droid torso & head whip
    const hitOver = this.hitArc === 'overhead' || this.hitArc === 'dfa' || this.hitSweepY < -0.52;
    const hitUpper = this.hitArc === 'uppercut' || this.hitSweepY > 0.52;
    const hitLow = this.hitArc === 'lowsweep';
    const hitDropY = hitOver ? -0.18 * rc : hitUpper ? 0.06 * rc : hitLow ? -0.12 * rc : -0.03 * rc;
    const hitPitch = hitOver ? 0.44 * rc : hitUpper ? -0.42 * rc : hitLow ? 0.24 * rc : clamp(this.hitSweepZ * 0.34 - 0.14, -0.42, 0.30) * rc;
    const hitYaw = this.hitSweepX * 0.58 * rc;
    const hitRoll = -this.hitSweepX * 0.32 * rc;

    // Authentic damped B1 "roger-roger" mechanical servo idle shifts (smooth damped steps, zero teleport snaps)
    const tickCycle = ((t * 0.28) % 1 + 1) % 1;
    const rogerNod = idleW * (smooth01(tickCycle / 0.10) * (1 - smooth01((tickCycle - 0.16) / 0.12))) * 0.13;
    const servoTargetYaw = idleW * Math.sin(Math.floor(t * 0.55) * 2.31) * 0.15;
    const servoTargetRoll = idleW * Math.cos(Math.floor(t * 0.42) * 1.97) * 0.09;
    this.servoYawSm = lerp(this.servoYawSm, servoTargetYaw, clamp(dt * 9.0, 0, 1));
    this.servoRollSm = lerp(this.servoRollSm, servoTargetRoll, clamp(dt * 9.0, 0, 1));
    const servoSnap = this.servoYawSm;
    const servoRoll = this.servoRollSm;
    const rifleShift = idleW * Math.sin(t * 0.95) * 0.025;

    // Biomechanical hip vault: highest at mid-stance (cos(2*ph)=+1), drops smoothly at split (cos(2*ph)=-1)
    if (this.hips) {
      const bob = (0.5 * Math.cos(this.phase * 2) - 0.5) * 0.052 * w;
      const waddleX = -cosPh * 0.018 * w + this.hitSweepX * 0.08 * rc;
      this.hips.position.x = this.hipsRestPos.x + waddleX / this.hipsParentScale;
      this.hips.position.y = this.hipsRestPos.y + (bob + hitDropY) / this.hipsParentScale;
      this.hips.position.z = this.hipsRestPos.z + (clamp(this.hitSweepZ * 0.10 - 0.04, -0.12, 0.09) * rc) / this.hipsParentScale;
    }

    // Crisp mechanical B1 march counter-rotation + iconic battle-droid forward hunch + idle "roger-roger" scan
    applyBoneBodyEuler(this.hips, this.restQuats.get(this.hips!), this.group, 0.14 * w + hitPitch * 0.45, stride * 0.12 + hitYaw * 0.35, -cosPh * 0.036 * w + hitRoll * 0.45);
    applyBoneBodyEuler(this.spine1, this.restQuats.get(this.spine1!), this.group, 0.08 * w + hitPitch * 0.38 + rogerNod * 0.25, -stride * 0.06 + servoSnap * 0.18 + hitYaw * 0.45, hitRoll * 0.38);
    applyBoneBodyEuler(this.spine2, this.restQuats.get(this.spine2!), this.group, 0.06 * w - kick * 0.08 + hitPitch * 0.34 + rogerNod * 0.3, -stride * 0.06 + servoSnap * 0.22 + hitYaw * 0.50, hitRoll * 0.32);
    applyBoneBodyEuler(this.spine3, this.restQuats.get(this.spine3!), this.group, Math.sin(t * 1.35) * 0.018 + rogerNod * 0.25 + hitPitch * 0.2, hitYaw * 0.25, 0);
    const headTwitch = (idleW * 0.85 + 0.15) * (Math.sin(t * 0.95) * 0.12 + Math.sin(t * 2.8) * 0.025) + servoSnap;
    const headHitPitch = hitOver ? 0.36 * rc : hitUpper ? -0.45 * rc : -hitPitch * 0.45;
    applyBoneBodyEuler(this.neck, this.restQuats.get(this.neck!), this.group, 0.04 + headHitPitch * 0.4 + rogerNod * 0.45, headTwitch * 0.38 + hitYaw * 0.45, servoRoll * 0.35 + hitRoll * 0.30);
    applyBoneBodyEuler(this.head, this.restQuats.get(this.head!), this.group, Math.sin(t * 1.25) * 0.024 - kick * 0.06 + rogerNod + headHitPitch * 0.65, headTwitch * 0.62 + hitYaw * 0.72, Math.sin(t * 0.75) * 0.025 * idleW + servoRoll + hitRoll * 0.38);

    // Mechanical clavicle articulation (steady forward brace while marching + shot recoil kick)
    const a = this.aimW;
    const rKick = kick * 0.22;
    applyBoneBodyEuler(
      this.clavicleR,
      this.restQuats.get(this.clavicleR!),
      this.group,
      -rKick * 0.24,
      0.08 * a + stride * 0.03 - rKick * 0.18,
      -0.06 * a - rKick * 0.26,
    );
    applyBoneBodyEuler(
      this.clavicleL,
      this.restQuats.get(this.clavicleL!),
      this.group,
      -rKick * 0.20,
      -0.10 * a + stride * 0.03 + rKick * 0.14,
      0.06 * a + rKick * 0.22,
    );

    // Biomechanical B1 leg march: forward thigh swing with knee tuck, straight weighted stance leg, smooth heel-toe pitch
    const amp = 0.46 * w;
    const lThighZ = clamp(stride * amp + 0.11 * swingL + 0.03, -0.55, 0.62);
    const lSwingKnee = swingL * 0.62;
    const lStanceKnee = (1 - swingL) * (0.04 + Math.max(0, -stride) * 0.12);
    const lShinZ = clamp(lThighZ - (lSwingKnee + lStanceKnee + 0.03), -0.78, 0.36);
    aimBoneBodyDir(this.thighL, this.shinL, this.group, _vDir.set(0.03, -Math.sqrt(Math.max(0.22, 1 - lThighZ * lThighZ)), lThighZ), 1);
    aimBoneBodyDir(this.shinL, this.footL, this.group, _vDir.set(0.02, -Math.sqrt(Math.max(0.22, 1 - lShinZ * lShinZ)), lShinZ), 1);

    const rThighZ = clamp(-stride * amp + 0.11 * swingR + 0.03, -0.55, 0.62);
    const rSwingKnee = swingR * 0.62;
    const rStanceKnee = (1 - swingR) * (0.04 + Math.max(0, stride) * 0.12);
    const rShinZ = clamp(rThighZ - (rSwingKnee + rStanceKnee + 0.03), -0.78, 0.36);
    aimBoneBodyDir(this.thighR, this.shinR, this.group, _vDir.set(-0.03, -Math.sqrt(Math.max(0.22, 1 - rThighZ * rThighZ)), rThighZ), 1);
    aimBoneBodyDir(this.shinR, this.footR, this.group, _vDir.set(-0.02, -Math.sqrt(Math.max(0.22, 1 - rShinZ * rShinZ)), rShinZ), 1);

    // Heel-strike / toe-off B1 foot march pitch
    const b1FootLPitch = -Math.max(0, stride) * 0.16 * (1 - swingL * 0.5) + Math.max(0, -stride) * 0.26 * (0.4 + 0.6 * swingL);
    const b1FootRPitch = -Math.max(0, -stride) * 0.16 * (1 - swingR * 0.5) + Math.max(0, stride) * 0.26 * (0.4 + 0.6 * swingR);
    applyBoneBodyEuler(this.footL, this.restQuats.get(this.footL!), this.group, b1FootLPitch, 0, 0);
    applyBoneBodyEuler(this.footR, this.restQuats.get(this.footR!), this.group, b1FootRPitch, 0, 0);

    // Lock lowest planted foot flush onto ground (prevents striding legs from floating or sinking)
    if (this.hips && this.footL && this.footR) {
      this.group.updateMatrixWorld(true);
      const yL = this.group.worldToLocal(this.footL.getWorldPosition(_vA)).y;
      const yR = this.group.worldToLocal(this.footR.getWorldPosition(_vB)).y;
      const minFootY = Math.min(yL, yR);
      const corr = clamp(this.footRestY - minFootY, -0.18, 0.14);
      this.hips.position.y += corr / this.hipsParentScale;
      this.group.updateMatrixWorld(true);
    }

    // Cohesive two-handed E-5 blaster rifle stance (both hands sway in unison with E-5 receiver + barrel!)
    const armBob = (0.5 * Math.cos(this.phase * 2) - 0.5) * 0.035 * w;
    const sway = Math.sin(this.phase) * 0.035 * w + rifleShift;
    aimBoneBodyDir(this.armR, this.foreArmR, this.group, _vDir.set(-0.20, lerp(-0.76, -0.38, a) + rKick * 0.42 + armBob, lerp(0.58, 0.88, a) + sway), 1);
    aimBoneBodyDir(this.foreArmR, this.handR, this.group, _vDir.set(0.24, lerp(0.06, 0.24, a) + rKick + armBob * 0.5, 0.94), 1);
    if (this.handR && this.handRTip) {
      aimBoneBodyDir(this.handR, this.handRTip, this.group, _vDir.set(0.18, 0.08 + rKick, 0.98), 0.75);
    }

    aimBoneBodyDir(this.armL, this.foreArmL, this.group, _vDir.set(0.18, lerp(-0.66, -0.28, a) + rKick * 0.36 + armBob, lerp(0.70, 0.92, a) + sway), 1);
    aimBoneBodyDir(this.foreArmL, this.handL, this.group, _vDir.set(-0.38, lerp(0.10, 0.22, a) + rKick + armBob * 0.5, 0.90), 1);
    if (this.handL && this.handLTip) {
      aimBoneBodyDir(this.handL, this.handLTip, this.group, _vDir.set(-0.28, 0.08 + rKick, 0.95), 0.75);
    }

    this.finishPoseCrossfade(dt);
  }
}
