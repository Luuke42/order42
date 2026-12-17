import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { clamp, lerp, smoothstep } from '../core/math';
import {
  applyAtActCargoShaderToFotgWalker,
  cloneFotgAnimatedModel,
  cloneFotgModel,
} from './fotgModels';

// ============================================================================
// Articulated Ground Vehicle & Walker GPU Rigs (Wave P5D)
// - Load-time cached GPU SkinnedMesh / sub-mesh templates cloned per instance
//   via SkeletonUtils.clone / hierarchy clone (shared GPU vertex buffers).
// - Zero per-frame object allocations, zero dynamic lights.
// ============================================================================

const _vTmpA = new THREE.Vector3();
const _vTmpB = new THREE.Vector3();
const _vTmpC = new THREE.Vector3();
const _mBind = new THREE.Matrix4();

export type AtAtCollapseStyle = 'kneel' | 'topple' | 'side';

export interface AtAtPoseOptions {
  /** Monotonic walk cycle phase in radians (0 = standing neutral). */
  walkPhase: number;
  /** 0..1 gait stride amplitude (0 = standing still, 1 = full march). */
  strideAmp?: number;
  /** Head yaw relative to body forward (+Z), in radians. */
  headYaw?: number;
  /** Head pitch downward relative to horizontal, in radians. */
  headPitch?: number;
  /** 0..1 collapse progress (0 = upright, 1 = fully crumpled on ground). */
  collapse?: number;
  /** Collapse choreography: knee crumple, forward tow-cable topple, or side crash. */
  collapseStyle?: AtAtCollapseStyle;
  /** Collapse roll sign (-1 or +1). */
  collapseDir?: number;
  /** 0..1 tow-cable leg cinch factor (pulls lower legs inward before trip). */
  towCinch?: number;
}

export interface AtAtRigController {
  readonly root: THREE.Group;
  readonly bodyBone: THREE.Bone;
  readonly headBone: THREE.Bone;
  readonly boneCount: number;
  /** Current computed root vertical offset (in raw GLB mesh space) keeping fallen hull >= ground. */
  readonly baseOffsetY: number;
  update(opts: AtAtPoseOptions): void;
  reset(): void;
  /** Write live chin-cannon muzzle world position (-1 left, 0 center, +1 right) into `out`. */
  getMuzzleWorld(side: -1 | 0 | 1, out: THREE.Vector3): THREE.Vector3;
}

export interface AtStPoseOptions {
  walkPhase: number;
  strideAmp?: number;
  headYaw?: number;
  headPitch?: number;
  collapse?: number;
  collapseDir?: number;
}

export interface AtStRigController {
  readonly root: THREE.Group;
  readonly pelvisNode: THREE.Object3D | null;
  readonly headNode: THREE.Object3D | null;
  readonly legLeftNode: THREE.Object3D | null;
  readonly legRightNode: THREE.Object3D | null;
  update(opts: AtStPoseOptions): void;
  reset(): void;
}

export interface AtTePoseOptions {
  dt: number;
  /** Forward ground travel speed in m/s (0 = halted). */
  speed: number;
  /** Dorsal mass-driver cannon yaw relative to hull forward, radians. */
  turretYaw?: number;
  /** Dorsal mass-driver cannon pitch elevation, radians. */
  turretPitch?: number;
  /** 0..1 destruction slump. */
  collapse?: number;
  collapseDir?: number;
}

export interface AtTeRigController {
  readonly root: THREE.Group;
  readonly mixer: THREE.AnimationMixer | null;
  readonly action: THREE.AnimationAction | null;
  readonly turretYawBone: THREE.Object3D | null;
  readonly turretPitchBone: THREE.Object3D | null;
  update(opts: AtTePoseOptions): void;
  reset(): void;
}

export interface AtPtPoseOptions {
  walkPhase: number;
  strideAmp?: number;
  chinYaw?: number;
  chinPitch?: number;
  collapse?: number;
  collapseDir?: number;
}

export interface AtPtRigController {
  readonly root: THREE.Group;
  readonly boneCount: number;
  update(opts: AtPtPoseOptions): void;
  reset(): void;
}

export interface HailfirePoseOptions {
  dt: number;
  /** Ground travel speed in m/s (drives continuous twin wheel rotation). */
  speed: number;
  /** Missile rack elevation pitch in radians. */
  rackPitch?: number;
  /** Chassis roll/pitch vibration phase. */
  phase?: number;
  collapse?: number;
  collapseDir?: number;
}

export interface HailfireRigController {
  readonly root: THREE.Group;
  readonly leftWheelSpin: THREE.Object3D;
  readonly rightWheelSpin: THREE.Object3D;
  readonly missileRackPivot: THREE.Object3D;
  readonly chassisGroup: THREE.Object3D;
  update(opts: HailfirePoseOptions): void;
  reset(): void;
}

export interface SpiderDroidPoseOptions {
  walkPhase: number;
  strideAmp?: number;
  turretYaw?: number;
  turretPitch?: number;
  collapse?: number;
  collapseDir?: number;
}

export interface SpiderDroidRigController {
  readonly root: THREE.Group;
  readonly kind: 'homing_spider' | 'dwarf_spider';
  readonly boneCount: number;
  update(opts: SpiderDroidPoseOptions): void;
  reset(): void;
}

export interface AatPoseOptions {
  hoverPhase: number;
  turretYaw?: number;
  barrelPitch?: number;
  collapse?: number;
  collapseDir?: number;
}

export interface AatRigController {
  readonly root: THREE.Group;
  readonly boneCount: number;
  update(opts: AatPoseOptions): void;
  reset(): void;
}

// ============================================================================
// Shared SkinnedMesh Conversion Helper
// ============================================================================

type SkinWeightFn = (
  x: number,
  y: number,
  z: number,
  meshIndex: number,
  outIdx: [number, number, number, number],
  outW: [number, number, number, number],
) => void;

/**
 * Convert all meshes under `sourceRoot` (assumed in a clean baked single-space coordinate frame
 * or preserving each mesh's local geometry) into `THREE.SkinnedMesh` instances bound to `skeleton`.
 * Writes `skinIndex` and `skinWeight` attributes once at load time so clones share GPU buffers.
 */
function convertGroupToSkinnedTemplate(
  sourceRoot: THREE.Object3D,
  bones: THREE.Bone[],
  rootBone: THREE.Bone,
  weightFn: SkinWeightFn,
): THREE.Group {
  const tpl = new THREE.Group();
  tpl.name = sourceRoot.name || 'vehicle_rig_root';
  sourceRoot.updateMatrixWorld(true);

  const rootInv = new THREE.Matrix4().copy(sourceRoot.matrixWorld).invert();
  const meshes: THREE.Mesh[] = [];
  sourceRoot.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) meshes.push(obj as THREE.Mesh);
  });

  // Attach skeleton root bone to tpl
  tpl.add(rootBone);
  tpl.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);

  const outIdx: [number, number, number, number] = [0, 0, 0, 0];
  const outW: [number, number, number, number] = [1, 0, 0, 0];
  const meshToRoot = new THREE.Matrix4();

  for (let mi = 0; mi < meshes.length; mi++) {
    const srcMesh = meshes[mi];
    // Clone geometry once for the cached template and bake local transform relative to sourceRoot
    const geo = srcMesh.geometry.clone();
    meshToRoot.multiplyMatrices(rootInv, srcMesh.matrixWorld);
    const isIdentity =
      Math.abs(meshToRoot.elements[0] - 1) < 1e-5 &&
      Math.abs(meshToRoot.elements[5] - 1) < 1e-5 &&
      Math.abs(meshToRoot.elements[10] - 1) < 1e-5 &&
      Math.abs(meshToRoot.elements[12]) < 1e-5 &&
      Math.abs(meshToRoot.elements[13]) < 1e-5 &&
      Math.abs(meshToRoot.elements[14]) < 1e-5;
    if (!isIdentity) {
      geo.applyMatrix4(meshToRoot);
    }

    const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
    const vCount = posAttr.count;
    const skinIndices = new Uint16Array(vCount * 4);
    const skinWeights = new Float32Array(vCount * 4);

    for (let vi = 0; vi < vCount; vi++) {
      outIdx[0] = 0; outIdx[1] = 0; outIdx[2] = 0; outIdx[3] = 0;
      outW[0] = 1; outW[1] = 0; outW[2] = 0; outW[3] = 0;
      weightFn(posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi), mi, outIdx, outW);
      const sum = outW[0] + outW[1] + outW[2] + outW[3];
      const invSum = sum > 1e-6 ? 1 / sum : 1;
      const o = vi * 4;
      skinIndices[o] = outIdx[0];
      skinIndices[o + 1] = outIdx[1];
      skinIndices[o + 2] = outIdx[2];
      skinIndices[o + 3] = outIdx[3];
      skinWeights[o] = outW[0] * invSum;
      skinWeights[o + 1] = outW[1] * invSum;
      skinWeights[o + 2] = outW[2] * invSum;
      skinWeights[o + 3] = outW[3] * invSum;
    }

    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

    const skinned = new THREE.SkinnedMesh(geo, srcMesh.material);
    skinned.name = srcMesh.name || `skinned_${mi}`;
    skinned.castShadow = srcMesh.castShadow;
    skinned.receiveShadow = srcMesh.receiveShadow;
    skinned.frustumCulled = false;
    tpl.add(skinned);
    _mBind.identity();
    skinned.bind(skeleton, _mBind);
  }

  return tpl;
}

// ============================================================================
// 1. AT-AT & AT-ACT (atat.glb) -- 14-Bone Articulated GPU Rig
// ============================================================================
// Raw atat.glb hull mesh has node translation [0, 10.754, -4.793].
// Because we bake node 0's transform into the template geometry:
//   Y_baked = Y_mesh + 10.754 -> feet at Y = -22.04, hip split at Y_mesh = -8.0 => Y_baked = 2.754
//   Z_baked = Z_mesh - 4.793  -> neck bellows Z_mesh = 14.9..17.0 => Z_baked = 10.11..12.21
// Wait: to keep AT-ACT cargo shader (which reads bind-pose `position` in raw mesh coordinates!)
// 100% intact, we keep `hull` mesh geometry UN-BAKED in raw mesh space and attach the skeleton
// directly inside a child node preserving node 0's exact [0, 10.754, -4.793] offset!

export const ATAT_HALF_STRIDE_RAW = 5.0;
export const ATAT_STANCE_FRAC = 0.82;
export const ATAT_RAW_STRIDE_PER_CYCLE = (ATAT_HALF_STRIDE_RAW * 2) / ATAT_STANCE_FRAC;
export const ATAT_BEAT_STOMP_U = 0.22;

/** Returns monotonic stomp counter incrementing by +1 on each of the 4 sequential AT-AT footfalls per cycle. */
export function getAtAtStompIndex(walkPhase: number): number {
  return Math.floor((walkPhase / (Math.PI * 2) - ATAT_BEAT_STOMP_U) * 4);
}

const ATAT_LEG_BEAT_STARTS = [0.25, 0.75, 0.0, 0.5] as const; // RL (0.00) -> FL (0.25) -> RR (0.50) -> FR (0.75)
const ATAT_LEG_REST_SPECS = [
  { name: 'fl', hx: 4.12, hz: 9.35, kneeDz: -0.17 },
  { name: 'fr', hx: -4.12, hz: 9.35, kneeDz: 1.80 },
  { name: 'rl', hx: 4.12, hz: -9.35, kneeDz: -1.77 },
  { name: 'rr', hx: -4.12, hz: -9.35, kneeDz: 0.22 },
] as const;

let _atatTemplate: { root: THREE.Group; minY: number } | null = null;

function buildAtAtTemplate(): { root: THREE.Group; minY: number } | null {
  if (_atatTemplate) return _atatTemplate;
  const src = cloneFotgModel('atat');
  if (!src) return null;

  let hullMesh: THREE.Mesh | null = null;
  src.traverse((obj) => {
    if (!hullMesh && (obj as THREE.Mesh).isMesh) hullMesh = obj as THREE.Mesh;
  });
  if (!hullMesh) return null;

  const srcMesh = hullMesh as THREE.Mesh;
  const hullOffset = srcMesh.position.clone();

  // 14 bones in raw `hull` mesh space (y < -8.0 = legs, z > 14.9 & y > -5.5 = neck/head):
  // 0: body (root)
  // 1: neckHead
  // 2..4: FL (x>0, z>0) upper, lower, foot
  // 5..7: FR (x<0, z>0) upper, lower, foot
  // 8..10: RL (x>0, z<0) upper, lower, foot
  // 11..13: RR (x<0, z<0) upper, lower, foot
  const body = new THREE.Bone();
  body.name = 'atat_body';
  body.position.set(0, -2.0, 0);

  const neckHead = new THREE.Bone();
  neckHead.name = 'atat_neckHead';
  // Relative to body (0, -2.0, 0) -> world mesh pos (0, -0.8, 15.6)
  neckHead.position.set(0, 1.2, 15.6);
  body.add(neckHead);

  const bones: THREE.Bone[] = [body, neckHead];
  for (const ls of ATAT_LEG_REST_SPECS) {
    const upper = new THREE.Bone();
    upper.name = `atat_${ls.name}_upper`;
    // Hip drum at mesh y = -9.8 (relative to body y = -2.0 => -7.8)
    upper.position.set(ls.hx, -7.8, ls.hz);

    const lower = new THREE.Bone();
    lower.name = `atat_${ls.name}_lower`;
    // True bind knee drum at mesh y = -19.5 (relative to hip -9.8 => -9.7), preserving asymmetric bind Z
    lower.position.set(0, -9.7, ls.kneeDz);

    const foot = new THREE.Bone();
    foot.name = `atat_${ls.name}_foot`;
    // True ankle ball-joint at mesh y = -29.8 (relative to knee -19.5 => -10.3)
    foot.position.set(0, -10.3, 0);

    upper.add(lower);
    lower.add(foot);
    body.add(upper);
    bones.push(upper, lower, foot);
  }

  // Build GPU skin attributes in raw mesh space (preserving raw `position` for AT-ACT shader!)
  const geo = srcMesh.geometry.clone();
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const vCount = posAttr.count;
  const skinIndices = new Uint16Array(vCount * 4);
  const skinWeights = new Float32Array(vCount * 4);

  for (let vi = 0; vi < vCount; vi++) {
    const x = posAttr.getX(vi);
    const y = posAttr.getY(vi);
    const z = posAttr.getZ(vi);
    const o = vi * 4;

    if (y < -8.2) {
      // Clean 4-quadrant leg partition below y = -8.2:
      // FL(0): x>=0,z>=0  FR(1): x<0,z>=0  RL(2): x>=0,z<0  RR(3): x<0,z<0
      const quad = (z >= 0 ? 0 : 2) + (x >= 0 ? 0 : 1);
      const bUpper = 2 + quad * 3;
      const bLower = bUpper + 1;
      const bFoot = bUpper + 2;

      const legW = smoothstep(-8.2, -10.2, y);
      const lowerW = smoothstep(-18.3, -20.7, y);
      const footW = smoothstep(-28.6, -30.6, y);

      const wBody = 1 - legW;
      const wUpper = legW * (1 - lowerW);
      const wLower = legW * lowerW * (1 - footW);
      const wFoot = legW * lowerW * footW;

      skinIndices[o] = 0;
      skinIndices[o + 1] = bUpper;
      skinIndices[o + 2] = bLower;
      skinIndices[o + 3] = bFoot;
      skinWeights[o] = wBody;
      skinWeights[o + 1] = wUpper;
      skinWeights[o + 2] = wLower;
      skinWeights[o + 3] = wFoot;
    } else if (z > 14.9 && y > -5.5) {
      const headW = smoothstep(14.9, 17.0, z);
      skinIndices[o] = 0;
      skinIndices[o + 1] = 1;
      skinWeights[o] = 1 - headW;
      skinWeights[o + 1] = headW;
    } else {
      skinIndices[o] = 0;
      skinWeights[o] = 1;
    }
  }

  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

  const meshHolder = new THREE.Group();
  meshHolder.name = 'atat_hull_holder';
  meshHolder.add(body);

  const skinned = new THREE.SkinnedMesh(geo, srcMesh.material);
  skinned.name = 'atat_skinned_hull';
  skinned.castShadow = true;
  skinned.receiveShadow = true;
  skinned.frustumCulled = false;
  meshHolder.add(skinned);

  const root = new THREE.Group();
  root.name = 'atat_rig_root';
  root.add(meshHolder);
  // Bind at local origin so bindMatrix is strictly Identity and boneInverses live in raw mesh space
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  _mBind.identity();
  skinned.bind(skeleton, _mBind);
  // Now restore atat.glb's node 0 hull offset + foot-ground lift cleanly outside the bind matrix
  meshHolder.position.copy(hullOffset);
  root.updateMatrixWorld(true);

  // Measure foot ground baseline (raw feet at y = -32.79 + hullOffset.y = -22.04)
  const minY = -32.79 + hullOffset.y;
  _atatTemplate = { root, minY };
  return _atatTemplate;
}

const ATAT_REST_HEAD_PITCH = 0.98; // Corrects atat.glb's sky-staring rest head pitch to level horizon

export function createAtAtRig(opts?: { isAtAct?: boolean }): AtAtRigController | null {
  const tpl = buildAtAtTemplate();
  if (!tpl) return null;

  const cloned = SkeletonUtils.clone(tpl.root) as THREE.Group;
  if (opts?.isAtAct) {
    applyAtActCargoShaderToFotgWalker(cloned);
  }

  // Lift holder so feet rest cleanly at local Y = 0
  const baseOffsetY = -tpl.minY;
  const holder = cloned.getObjectByName('atat_hull_holder') as THREE.Group;
  const restHolderY = holder ? holder.position.y : 10.754;
  if (holder) {
    holder.position.y = restHolderY + baseOffsetY;
  }

  const bodyBone = cloned.getObjectByName('atat_body') as THREE.Bone;
  const headBone = cloned.getObjectByName('atat_neckHead') as THREE.Bone;
  const legBones = ATAT_LEG_REST_SPECS.map((ls, i) => {
    const L1 = Math.hypot(9.7, ls.kneeDz);
    const L2 = 10.3;
    return {
      upper: cloned.getObjectByName(`atat_${ls.name}_upper`) as THREE.Bone,
      lower: cloned.getObjectByName(`atat_${ls.name}_lower`) as THREE.Bone,
      foot: cloned.getObjectByName(`atat_${ls.name}_foot`) as THREE.Bone,
      isFront: i < 2,
      isLeft: i % 2 === 0,
      hipXBase: ls.hx,
      hipZBase: ls.hz,
      L1,
      L2,
      restThighAlpha: Math.atan2(ls.kneeDz, 9.7),
      beatStart: ATAT_LEG_BEAT_STARTS[i],
    };
  });

  const restBodyY = bodyBone.position.y;
  const restBodyZ = bodyBone.position.z;

  const applyPose = (p: AtAtPoseOptions): void => {
    const col = clamp(p.collapse ?? 0, 0, 1);
    const colDir = p.collapseDir ?? 1;
    const style: AtAtCollapseStyle = p.collapseStyle ?? 'kneel';
    const tow = clamp(p.towCinch ?? 0, 0, 1);
    const amp = clamp(p.strideAmp ?? 1, 0, 1) * (1 - col);
    const headYaw = p.headYaw ?? 0;
    const headPitch = p.headPitch ?? 0.08;

    // 1. Head yaw + pitch aiming (with base horizon-leveling correction 0.98 rad)
    let extraHeadPitch = 0;
    let extraHeadYaw = 0;
    if (col > 0) {
      if (style === 'kneel') {
        extraHeadPitch = smoothstep(0.15, 0.85, col) * 0.34;
      } else if (style === 'topple') {
        extraHeadPitch = -smoothstep(0.0, 0.65, col) * 0.24;
      } else {
        extraHeadPitch = smoothstep(0.08, 0.5, col) * 0.52;
        extraHeadYaw = colDir * smoothstep(0.08, 0.5, col) * 0.38;
      }
    }
    headBone.rotation.order = 'YXZ';
    headBone.rotation.set(
      ATAT_REST_HEAD_PITCH + headPitch + extraHeadPitch,
      headYaw * (1 - col * 0.85) + extraHeadYaw,
      0,
    );

    if (col <= 1e-4) {
      // 2. Strict 4-Beat Sequential Lateral Gait (RL -> FL -> RR -> FR) with Exact 2-Bone Leg IK:
      // Only ONE leg ever lifts at any instant (18% swing + 7% hydraulic dwell = 25% per beat)
      // while the other 3 circular footpads stay planted on the terrain sweeping backward without slip.
      const ph = p.walkPhase;
      const u = ((ph / (Math.PI * 2)) % 1 + 1) % 1;
      const SWING_START = 0.04;
      const SWING_END = ATAT_BEAT_STOMP_U; // 0.22
      const SWING_DUR = SWING_END - SWING_START; // 0.18
      const STANCE_DUR = ATAT_STANCE_FRAC; // 0.82
      const halfStride = ATAT_HALF_STRIDE_RAW * amp;
      const liftMax = 4.2 * amp;

      const slotU = (u * 4) % 1;
      const activeBeat = Math.floor(u * 4); // 0: RL, 1: FL, 2: RR, 3: FR
      const activeIsFront = activeBeat === 1 || activeBeat === 3;

      // Lateral tripod weight shift away from the currently lifted leg (left beats shift right = -X)
      const sideShift = Math.tanh(Math.sin(u * Math.PI * 2) * 2.2);
      const stompAge = ((slotU - SWING_END * 4) % 1 + 1) % 1;
      const stompPulse = Math.exp(-stompAge * 14.0) * smoothstep(0.0, 0.045, stompAge);

      // Subtle hydraulic crouch during walking gives clean knee-flex headroom across full stride
      const bodyDrop = 1.15 * amp;
      const stompDip = -0.38 * amp * stompPulse;
      const bodyHeave = Math.sin(slotU * Math.PI) * 0.14 * amp + stompDip;
      const bodyX = -sideShift * 0.36 * amp;
      const bodyYOffset = -bodyDrop + bodyHeave;
      const bodyZ = Math.sin(u * Math.PI * 8) * 0.14 * amp;
      const bodyPitch =
        (activeIsFront ? 1 : -1) * 0.015 * amp * stompPulse + Math.sin(u * Math.PI * 4) * 0.008 * amp;
      const bodyRoll = sideShift * 0.020 * amp + Math.sin(ph * 5.2) * 0.028 * tow;

      bodyBone.position.set(bodyX, restBodyY + bodyYOffset, restBodyZ + bodyZ);
      bodyBone.rotation.set(bodyPitch, 0, bodyRoll);

      for (let i = 0; i < 4; i++) {
        const lb = legBones[i];
        const legU = (u - lb.beatStart + 1) % 1;
        let zNorm = 0;
        let footLiftY = 0;
        let toePitch = 0;

        if (legU >= SWING_START && legU < SWING_END) {
          // Single-leg active swing: hydraulic knee-cock lift -> heavy forward reach -> level flat stomp
          const s = (legU - SWING_START) / SWING_DUR;
          zNorm = -1 + 2 * smoothstep(0.10, 0.88, s);
          const lift = smoothstep(0.0, 0.26, s) * (1 - Math.pow(smoothstep(0.66, 1.0, s), 1.85));
          footLiftY = lift * liftMax;
          toePitch = 0.20 * lift * (1 - s) * amp;
        } else {
          // Stance phase (82% duty cycle): 3 feet firmly locked to ground sweeping linearly aft
          const stRaw = legU >= SWING_END ? legU - SWING_END : legU + 1 - SWING_END;
          const stU = stRaw / STANCE_DUR;
          zNorm = 1 - 2 * stU;
        }

        // Exact hip position in raw mesh space after body translation/pitch/roll
        const cosP = Math.cos(bodyPitch);
        const sinP = Math.sin(bodyPitch);
        const hipWorldY =
          -2.0 + bodyYOffset + (-7.8 * cosP - lb.hipZBase * sinP) + lb.hipXBase * Math.sin(bodyRoll);
        const hipWorldZ = bodyZ + (-7.8 * sinP + lb.hipZBase * cosP);

        const targetAnkleZ = lb.hipZBase + zNorm * halfStride;
        const targetAnkleY = -29.8 + footLiftY;

        const dz = targetAnkleZ - hipWorldZ;
        const dyDown = Math.max(4.0, hipWorldY - targetAnkleY);
        const d = clamp(Math.hypot(dz, dyDown), Math.abs(lb.L1 - lb.L2) + 0.6, lb.L1 + lb.L2 - 0.05);

        // 2-Bone Analytical Leg IK (forward-flexing ESB AT-AT knee)
        const baseAngle = Math.atan2(dz, dyDown);
        const cosBeta = clamp((lb.L1 * lb.L1 + d * d - lb.L2 * lb.L2) / (2 * lb.L1 * d), -1, 1);
        const beta = Math.acos(cosBeta);
        const alpha1 = baseAngle + beta;
        const kneeZ = lb.L1 * Math.sin(alpha1);
        const kneeDown = lb.L1 * Math.cos(alpha1);
        const alpha2 = Math.atan2(dz - kneeZ, dyDown - kneeDown);

        const rx1 = lb.restThighAlpha - alpha1 - bodyPitch;
        const rx2 = -alpha2 - bodyPitch - rx1;
        const rxFoot = -(bodyPitch + rx1 + rx2) + toePitch;

        const towRoll = (lb.isLeft ? -1 : 1) * tow * 0.14;
        const towInPitch = (lb.isFront ? -1 : 1) * tow * 0.16;

        lb.upper.rotation.set(rx1 + towInPitch, 0, towRoll - bodyRoll * 0.85);
        lb.lower.rotation.set(rx2, 0, 0);
        lb.foot.rotation.set(rxFoot - towInPitch * 0.6, 0, -towRoll * 0.6);
      }
    } else {
      // 3. Realistic knee-crumple collapse keeping fallen AT-AT visibly ON TOP of snow/cliffs!
      // Hull belly in raw mesh space sits at y = -8.0, feet at y = -32.79 (24.79 units of leg clearance).
      // Dropping body by at most ~16.5..19.5 mesh units lets folded knees & lower hull rest cleanly above Y=0!
      const eF = smoothstep(0.0, 0.58, col);
      const eR = smoothstep(0.20, 0.86, col);

      if (style === 'kneel') {
        const dropF = eF * 16.5;
        const dropR = eR * 15.0;
        const dropAvg = (dropF + dropR) * 0.5;
        const bodyPitch = Math.atan2(dropF - dropR, 21.0) * 0.85;
        const bodyRoll = colDir * smoothstep(0.55, 1.0, col) * 0.14;
        bodyBone.position.set(0, restBodyY - dropAvg, restBodyZ);
        bodyBone.rotation.set(bodyPitch, 0, bodyRoll);

        for (let i = 0; i < 4; i++) {
          const lb = legBones[i];
          const e = lb.isFront ? eF : eR;
          const dir = lb.isFront ? 1 : -1;
          // Front knees buckle forward, rear knees fold backward beneath the hull
          const hipA = -dir * e * 0.92 + lb.restThighAlpha * (1 - e);
          const kneeA = dir * e * 1.88 - lb.restThighAlpha * (1 - e);
          const footA = -(hipA + kneeA) * 0.82;
          lb.upper.rotation.set(hipA, 0, (lb.isLeft ? 1 : -1) * e * 0.08);
          lb.lower.rotation.set(kneeA, 0, 0);
          lb.foot.rotation.set(footA, 0, 0);
        }
      } else if (style === 'topple') {
        // Tow-cable nose-first trip: front knees buckle hard, rear legs stretch & slide, hull rests nose-down on snow
        const eTrip = Math.pow(smoothstep(0.0, 0.65, col), 1.6);
        const eSettle = smoothstep(0.55, 1.0, col);
        const drop = eTrip * 14.5 + eSettle * 3.8;
        const bodyPitch = eTrip * 0.42 - eSettle * 0.08;
        const bodyRoll = colDir * (eTrip * 0.16 + eSettle * 0.24);
        bodyBone.position.set(0, restBodyY - drop, restBodyZ + eTrip * 4.0);
        bodyBone.rotation.set(bodyPitch, 0, bodyRoll);

        for (let i = 0; i < 4; i++) {
          const lb = legBones[i];
          const towIn = (lb.isLeft ? -1 : 1) * (0.14 + eTrip * 0.12);
          if (lb.isFront) {
            const hipA = -eTrip * 1.08 + lb.restThighAlpha * (1 - eTrip);
            const kneeA = eTrip * 2.05 - lb.restThighAlpha * (1 - eTrip);
            lb.upper.rotation.set(hipA, 0, towIn);
            lb.lower.rotation.set(kneeA, 0, 0);
            lb.foot.rotation.set(-(hipA + kneeA) * 0.85, 0, -towIn * 0.5);
          } else {
            const hipA = eTrip * 0.72 + eSettle * 0.32 + lb.restThighAlpha * (1 - eTrip);
            const kneeA = -(eTrip * 1.15 + eSettle * 0.48) - lb.restThighAlpha * (1 - eTrip);
            lb.upper.rotation.set(hipA, 0, towIn);
            lb.lower.rotation.set(kneeA, 0, 0);
            lb.foot.rotation.set(-(hipA + kneeA) * 0.75, 0, -towIn * 0.5);
          }
        }
      } else {
        // Side crash (catastrophic explosion or Tython Force-pull topple):
        // Knees crumple first, then the entire hull rolls onto its side cleanly resting ON TOP of ground!
        // Note: half-width of hull is ~9.4 mesh units, feet at -32.79, body pivot at -2.0 -> height = 30.79 above feet.
        // When rolled 84 deg onto its side, body center must sit >= 10.5 mesh units above feet => max drop ~20.0!
        const eBuckle = smoothstep(0.0, 0.48, col);
        const eRoll = Math.pow(smoothstep(0.18, 0.96, col), 1.55);
        const rollAngle = colDir * eRoll * 1.44;
        const drop = eBuckle * 8.2 + eRoll * 11.4;
        bodyBone.position.set(colDir * eRoll * 6.5, restBodyY - drop, restBodyZ);
        bodyBone.rotation.set(eRoll * 0.10, 0, rollAngle);

        for (let i = 0; i < 4; i++) {
          const lb = legBones[i];
          const dir = lb.isFront ? 1 : -1;
          const hipA = -dir * eBuckle * 0.78 + lb.restThighAlpha * (1 - eBuckle);
          const kneeA = dir * eBuckle * 1.48 - lb.restThighAlpha * (1 - eBuckle);
          const splayZ = (lb.isLeft ? 1 : -1) * eRoll * 0.22;
          lb.upper.rotation.set(hipA, 0, splayZ);
          lb.lower.rotation.set(kneeA, 0, 0);
          lb.foot.rotation.set(-(hipA + kneeA) * 0.72, 0, 0);
        }
      }
    }
  };

  // Initialize neutral forward-looking standing pose immediately
  applyPose({ walkPhase: 0, strideAmp: 0, headYaw: 0, headPitch: 0.08, collapse: 0 });

  return {
    root: cloned,
    bodyBone,
    headBone,
    boneCount: 14,
    baseOffsetY,
    update: applyPose,
    reset() {
      applyPose({ walkPhase: 0, strideAmp: 0, headYaw: 0, headPitch: 0.08, collapse: 0, towCinch: 0 });
    },
    getMuzzleWorld(side: -1 | 0 | 1, out: THREE.Vector3): THREE.Vector3 {
      cloned.updateMatrixWorld(true);
      // In neckHead bone bind-pose local space (bone sits at mesh (0, -0.8, 15.6)):
      // Chin barrels live at mesh (side*1.9, 11.1, 25.8) => local (side*1.9, 11.9, 10.2) before 0.98 rad pitch-down.
      out.set(side * 1.9, 11.9, 10.2);
      headBone.localToWorld(out);
      return out;
    },
  };
}

// ============================================================================
// 2. AT-ST (atst.glb) -- 4-Part Hierarchical Chicken-Walker Rig
// ============================================================================

export function createAtStRig(): AtStRigController | null {
  const mdl = cloneFotgModel('atst');
  if (!mdl) return null;

  const pelvisNode = mdl.getObjectByName('Pelvis') ?? null;
  const legLeftNode = mdl.getObjectByName('LegLeft') ?? null;
  const legRightNode = mdl.getObjectByName('LegRight') ?? null;
  const headNode = mdl.getObjectByName('Head') ?? null;

  const restPelvisY = pelvisNode ? pelvisNode.position.y : 0;
  const restHeadY = headNode ? headNode.position.y : 5.75;
  const restLegLY = legLeftNode ? legLeftNode.position.y : 4.45;
  const restLegRY = legRightNode ? legRightNode.position.y : 4.45;

  const root = new THREE.Group();
  root.name = 'atst_rig_root';
  root.add(mdl);

  const applyPose = (p: AtStPoseOptions): void => {
    const col = clamp(p.collapse ?? 0, 0, 1);
    const colDir = p.collapseDir ?? 1;
    const amp = clamp(p.strideAmp ?? 1, 0, 1) * (1 - col);
    const ph = p.walkPhase;
    const s = Math.sin(ph);
    const c = Math.cos(ph);

    // Chicken-walker alternating stride + pelvis bob/sway + reverse-knee ankle feel
    const bob = Math.abs(s) * 0.24 * amp;
    const swayZ = s * 0.045 * amp;
    const pitchX = Math.sin(ph * 2) * 0.03 * amp;

    if (col <= 1e-4) {
      mdl.position.set(0, 0, 0);
      mdl.rotation.set(0, 0, 0);

      if (pelvisNode) {
        pelvisNode.position.y = restPelvisY + bob;
        pelvisNode.rotation.set(pitchX, s * 0.05 * amp, swayZ);
      }
      if (legLeftNode) {
        const liftL = Math.max(0, c) * 0.28 * amp;
        legLeftNode.position.y = restLegLY + bob * 0.65 + liftL;
        legLeftNode.rotation.set(s * 0.44 * amp, 0, -swayZ * 0.5);
      }
      if (legRightNode) {
        const liftR = Math.max(0, -c) * 0.28 * amp;
        legRightNode.position.y = restLegRY + bob * 0.65 + liftR;
        legRightNode.rotation.set(-s * 0.44 * amp, 0, -swayZ * 0.5);
      }
      if (headNode) {
        headNode.position.y = restHeadY + bob;
        headNode.rotation.order = 'YXZ';
        headNode.rotation.set(
          (p.headPitch ?? 0) + pitchX * 0.5,
          p.headYaw ?? 0,
          swayZ * 0.6,
        );
      }
    } else {
      const ease = col * col;
      // Legs splay & buckle as cockpit topples cleanly onto the ground (resting above Y=0)
      mdl.position.set(colDir * ease * 1.1, -ease * 1.9, 0);
      mdl.rotation.set(ease * 0.26, 0, colDir * ease * 1.18);
      if (legLeftNode) legLeftNode.rotation.set(-ease * 0.72, 0, ease * 0.22);
      if (legRightNode) legRightNode.rotation.set(ease * 0.58, 0, -ease * 0.22);
      if (headNode) {
        headNode.position.y = restHeadY;
        headNode.rotation.set(0.32 * ease, (p.headYaw ?? 0) * (1 - ease), 0);
      }
    }
  };

  applyPose({ walkPhase: 0, strideAmp: 0, headYaw: 0, headPitch: 0, collapse: 0 });

  return {
    root,
    pelvisNode,
    headNode,
    legLeftNode,
    legRightNode,
    update: applyPose,
    reset() {
      applyPose({ walkPhase: 0, strideAmp: 0, headYaw: 0, headPitch: 0, collapse: 0 });
    },
  };
}

// ============================================================================
// 3. AT-TE (atte.glb) -- 132-Node Embedded Walk Clip + Dorsal Mass-Driver Aim
// ============================================================================

export function createAtTeRig(): AtTeRigController | null {
  const anim = cloneFotgAnimatedModel('atte');
  if (!anim) return null;

  const root = new THREE.Group();
  root.name = 'atte_rig_root';
  root.add(anim.root);

  let mixer: THREE.AnimationMixer | null = null;
  let action: THREE.AnimationAction | null = null;
  if (anim.clips.length > 0) {
    mixer = new THREE.AnimationMixer(anim.root);
    action = mixer.clipAction(anim.clips[0]);
    action.play();
    // Advance once to put bones in valid walk pose
    mixer.update(0.016);
  }

  // Locate dorsal mass-driver cannon bones inside the 132-node AT-TE skeleton
  const turretYawBone =
    anim.root.getObjectByName('Turret_Base_Pivot_13') ??
    anim.root.getObjectByName('Turret_12') ??
    null;
  const turretPitchBone =
    anim.root.getObjectByName('Turret_Barrel_11') ??
    anim.root.getObjectByName('Turret_12') ??
    null;

  const restYawQ = turretYawBone ? turretYawBone.quaternion.clone() : new THREE.Quaternion();
  const restPitchQ = turretPitchBone ? turretPitchBone.quaternion.clone() : new THREE.Quaternion();
  const qDeltaYaw = new THREE.Quaternion();
  const qDeltaPitch = new THREE.Quaternion();
  const axisY = new THREE.Vector3(0, 1, 0);
  const axisX = new THREE.Vector3(1, 0, 0);

  return {
    root,
    mixer,
    action,
    turretYawBone,
    turretPitchBone,
    update(opts: AtTePoseOptions): void {
      const col = clamp(opts.collapse ?? 0, 0, 1);
      if (mixer && action) {
        const rate = col > 0.05 ? 0 : clamp(opts.speed / 4.2, 0, 2.2);
        action.timeScale = rate;
        if (rate > 0.005) {
          mixer.update(opts.dt);
        }
      }

      // Layer dorsal mass-driver cannon yaw & pitch on top of the walk animation
      if (turretYawBone) {
        const yaw = clamp(opts.turretYaw ?? 0, -1.35, 1.35) * (1 - col);
        qDeltaYaw.setFromAxisAngle(axisY, yaw);
        turretYawBone.quaternion.copy(restYawQ).multiply(qDeltaYaw);
      }
      if (turretPitchBone && turretPitchBone !== turretYawBone) {
        const pitch = clamp(opts.turretPitch ?? 0, -0.35, 0.45) * (1 - col);
        qDeltaPitch.setFromAxisAngle(axisX, pitch);
        turretPitchBone.quaternion.copy(restPitchQ).multiply(qDeltaPitch);
      }

      if (col > 0) {
        const dir = opts.collapseDir ?? 1;
        const ease = col * col;
        anim.root.rotation.set(ease * 0.16, 0, dir * ease * 0.28);
        anim.root.position.y = -ease * 1.25;
      } else {
        anim.root.rotation.set(0, 0, 0);
        anim.root.position.y = 0;
      }
    },
    reset(): void {
      anim.root.rotation.set(0, 0, 0);
      anim.root.position.y = 0;
      if (turretYawBone) turretYawBone.quaternion.copy(restYawQ);
      if (turretPitchBone) turretPitchBone.quaternion.copy(restPitchQ);
      if (action) {
        action.reset();
        action.play();
        action.timeScale = 1;
      }
    },
  };
}

// ============================================================================
// 4. AT-PT (atpt.glb) -- 8-Bone Articulated GPU Chicken-Walker Rig
// ============================================================================

let _atptTemplate: THREE.Group | null = null;

function buildAtPtTemplate(): THREE.Group | null {
  if (_atptTemplate) return _atptTemplate;
  const src = cloneFotgModel('atpt');
  if (!src) return null;

  // atpt.glb bounds: X[-0.89..0.89], Y[0.00..3.50], Z[-1.12..1.12]
  // 8 bones:
  // 0: body (0, 2.05, -0.15)
  // 1: chinBlaster (0, 2.05, 0.56)
  // 2..4: left leg (x>=0): upper (0.44, 1.72, -0.45), lower (0, -0.78, -0.36), foot (0, -0.72, 0.28)
  // 5..7: right leg (x<0): upper (-0.44, 1.72, -0.45), lower (0, -0.78, -0.36), foot (0, -0.72, 0.28)
  const body = new THREE.Bone();
  body.name = 'atpt_body';
  body.position.set(0, 2.05, -0.15);

  const chin = new THREE.Bone();
  chin.name = 'atpt_chin';
  chin.position.set(0, 0.0, 0.71);
  body.add(chin);

  const bones: THREE.Bone[] = [body, chin];
  for (const side of [
    { name: 'l', sx: 1 },
    { name: 'r', sx: -1 },
  ]) {
    const upper = new THREE.Bone();
    upper.name = `atpt_${side.name}_upper`;
    upper.position.set(side.sx * 0.44, -0.33, -0.30);

    const lower = new THREE.Bone();
    lower.name = `atpt_${side.name}_lower`;
    lower.position.set(0, -0.78, -0.34);

    const foot = new THREE.Bone();
    foot.name = `atpt_${side.name}_foot`;
    foot.position.set(0, -0.72, 0.26);

    upper.add(lower);
    lower.add(foot);
    body.add(upper);
    bones.push(upper, lower, foot);
  }

  _atptTemplate = convertGroupToSkinnedTemplate(src, bones, body, (x, y, z, _mi, outIdx, outW) => {
    if (y < 1.72) {
      const base = x >= 0 ? 2 : 5;
      const legW = smoothstep(1.72, 1.48, y);
      const lowW = smoothstep(1.06, 0.80, y);
      const footW = smoothstep(0.36, 0.16, y);
      outIdx[0] = 0;
      outIdx[1] = base;
      outIdx[2] = base + 1;
      outIdx[3] = base + 2;
      outW[0] = 1 - legW;
      outW[1] = legW * (1 - lowW);
      outW[2] = legW * lowW * (1 - footW);
      outW[3] = legW * lowW * footW;
    } else if (z > 0.56 && y < 2.65) {
      const cw = smoothstep(0.56, 0.76, z);
      outIdx[0] = 0;
      outIdx[1] = 1;
      outW[0] = 1 - cw;
      outW[1] = cw;
    } else {
      outIdx[0] = 0;
      outW[0] = 1;
    }
  });
  return _atptTemplate;
}

export function createAtPtRig(): AtPtRigController | null {
  const tpl = buildAtPtTemplate();
  if (!tpl) return null;

  const cloned = SkeletonUtils.clone(tpl) as THREE.Group;
  const body = cloned.getObjectByName('atpt_body') as THREE.Bone;
  const chin = cloned.getObjectByName('atpt_chin') as THREE.Bone;
  const lU = cloned.getObjectByName('atpt_l_upper') as THREE.Bone;
  const lL = cloned.getObjectByName('atpt_l_lower') as THREE.Bone;
  const lF = cloned.getObjectByName('atpt_l_foot') as THREE.Bone;
  const rU = cloned.getObjectByName('atpt_r_upper') as THREE.Bone;
  const rL = cloned.getObjectByName('atpt_r_lower') as THREE.Bone;
  const rF = cloned.getObjectByName('atpt_r_foot') as THREE.Bone;
  const restBodyY = body.position.y;

  const applyPose = (p: AtPtPoseOptions): void => {
    const col = clamp(p.collapse ?? 0, 0, 1);
    const colDir = p.collapseDir ?? 1;
    const amp = clamp(p.strideAmp ?? 1, 0, 1) * (1 - col);
    const ph = p.walkPhase;
    const s = Math.sin(ph);
    const c = Math.cos(ph);

    chin.rotation.order = 'YXZ';
    chin.rotation.set(clamp(p.chinPitch ?? 0, -0.45, 0.45) * (1 - col), clamp(p.chinYaw ?? 0, -0.65, 0.65) * (1 - col), 0);

    if (col <= 1e-4) {
      body.position.y = restBodyY + Math.abs(s) * 0.14 * amp;
      body.rotation.set(Math.sin(ph * 2) * 0.05 * amp, s * 0.06 * amp, s * 0.055 * amp);

      const lLift = Math.max(0, c);
      const rLift = Math.max(0, -c);
      lU.rotation.set(s * 0.44 * amp, 0, 0);
      lL.rotation.set(-lLift * 0.46 * amp, 0, 0);
      lF.rotation.set(-(s * 0.44 - lLift * 0.46) * 0.72 * amp, 0, 0);

      rU.rotation.set(-s * 0.44 * amp, 0, 0);
      rL.rotation.set(-rLift * 0.46 * amp, 0, 0);
      rF.rotation.set(-(-s * 0.44 - rLift * 0.46) * 0.72 * amp, 0, 0);
    } else {
      const e = col * col;
      body.position.y = restBodyY - e * 1.15;
      body.rotation.set(e * 0.42, 0, colDir * e * 0.92);
      lU.rotation.set(-e * 0.85, 0, e * 0.18);
      lL.rotation.set(e * 1.35, 0, 0);
      lF.rotation.set(-e * 0.45, 0, 0);
      rU.rotation.set(-e * 0.75, 0, -e * 0.18);
      rL.rotation.set(e * 1.25, 0, 0);
      rF.rotation.set(-e * 0.45, 0, 0);
    }
  };

  applyPose({ walkPhase: 0, strideAmp: 0, chinYaw: 0, chinPitch: 0, collapse: 0 });

  return {
    root: cloned,
    boneCount: 8,
    update: applyPose,
    reset() {
      applyPose({ walkPhase: 0, strideAmp: 0, chinYaw: 0, chinPitch: 0, collapse: 0 });
    },
  };
}

// ============================================================================
// 5. Hailfire Droid (hailfire.glb) -- Twin Slanted Spoked Hoop Wheels + Rack
// ============================================================================
// hailfire.glb bounds: X[-4.26..4.25], Y[0.02..7.38], Z[-3.77..3.77]
// Exact GLB connected-component split isolates ONLY the two slanted hoop wheels
// around their true asymmetric planes while keeping cradles, hubs, axles & torso fixed.

let _hailfireTemplate: THREE.Group | null = null;

interface ComponentBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

function splitGeometryByComponents(
  geo: THREE.BufferGeometry,
  buckets: number,
  classifyComponent: (triStarts: number[], pos: THREE.BufferAttribute, bbox: ComponentBounds) => number,
): (THREE.BufferGeometry | null)[] {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  const pos = nonIndexed.getAttribute('position') as THREE.BufferAttribute;
  const norm = nonIndexed.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const uv = nonIndexed.getAttribute('uv') as THREE.BufferAttribute | undefined;

  const vertCount = pos.count;
  const triCount = Math.floor(vertCount / 3);
  const parent = new Int32Array(vertCount);
  const posKeyToRep = new Map<string, number>();

  for (let i = 0; i < vertCount; i++) {
    const key = `${Math.round(pos.getX(i) * 100)},${Math.round(pos.getY(i) * 100)},${Math.round(pos.getZ(i) * 100)}`;
    const existing = posKeyToRep.get(key);
    if (existing !== undefined) {
      parent[i] = existing;
    } else {
      posKeyToRep.set(key, i);
      parent[i] = i;
    }
  }

  const find = (a: number): number => {
    let r = a;
    while (parent[r] !== r) {
      parent[r] = parent[parent[r]];
      r = parent[r];
    }
    return r;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    union(i0, i0 + 1);
    union(i0 + 1, i0 + 2);
  }

  const comps = new Map<number, { triStarts: number[]; bbox: ComponentBounds }>();
  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    const root = find(i0);
    let comp = comps.get(root);
    if (!comp) {
      comp = {
        triStarts: [],
        bbox: { minX: 1e9, maxX: -1e9, minY: 1e9, maxY: -1e9, minZ: 1e9, maxZ: -1e9 },
      };
      comps.set(root, comp);
    }
    comp.triStarts.push(i0);
    const bb = comp.bbox;
    for (let k = 0; k < 3; k++) {
      const x = pos.getX(i0 + k);
      const y = pos.getY(i0 + k);
      const z = pos.getZ(i0 + k);
      if (x < bb.minX) bb.minX = x;
      if (x > bb.maxX) bb.maxX = x;
      if (y < bb.minY) bb.minY = y;
      if (y > bb.maxY) bb.maxY = y;
      if (z < bb.minZ) bb.minZ = z;
      if (z > bb.maxZ) bb.maxZ = z;
    }
  }

  const triLists: number[][] = Array.from({ length: buckets }, () => []);
  for (const comp of comps.values()) {
    const b = clamp(classifyComponent(comp.triStarts, pos, comp.bbox), 0, buckets - 1);
    const dst = triLists[b];
    for (let ti = 0; ti < comp.triStarts.length; ti++) {
      dst.push(comp.triStarts[ti]);
    }
  }

  const out = triLists.map((list) => {
    if (list.length === 0) return null;
    const vc = list.length * 3;
    const outPos = new Float32Array(vc * 3);
    const outNorm = norm ? new Float32Array(vc * 3) : null;
    const outUv = uv ? new Float32Array(vc * 2) : null;
    let w = 0;
    for (let li = 0; li < list.length; li++) {
      const base = list[li];
      for (let k = 0; k < 3; k++) {
        const si = base + k;
        outPos[w * 3] = pos.getX(si);
        outPos[w * 3 + 1] = pos.getY(si);
        outPos[w * 3 + 2] = pos.getZ(si);
        if (outNorm && norm) {
          outNorm[w * 3] = norm.getX(si);
          outNorm[w * 3 + 1] = norm.getY(si);
          outNorm[w * 3 + 2] = norm.getZ(si);
        }
        if (outUv && uv) {
          outUv[w * 2] = uv.getX(si);
          outUv[w * 2 + 1] = uv.getY(si);
        }
        w++;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
    if (outNorm) g.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
    if (outUv) g.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
    return g;
  });

  if (geo.index) nonIndexed.dispose();
  return out;
}

interface HailfireWheelPlane {
  cx: number;
  cy: number;
  cz: number;
  slant: number;
  nx: number;
  ny: number;
}

function measureWheelComponent(
  triStarts: number[],
  pos: THREE.BufferAttribute,
  w: HailfireWheelPlane,
): { rMin: number; rMax: number; pMax: number } {
  let rMin = 1e9;
  let rMax = 0;
  let pMax = 0;
  for (let ti = 0; ti < triStarts.length; ti++) {
    const base = triStarts[ti];
    for (let k = 0; k < 3; k++) {
      const dx = pos.getX(base + k) - w.cx;
      const dy = pos.getY(base + k) - w.cy;
      const dz = pos.getZ(base + k) - w.cz;
      const dp = Math.abs(dx * w.nx + dy * w.ny);
      const rad = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - dp * dp));
      if (rad < rMin) rMin = rad;
      if (rad > rMax) rMax = rad;
      if (dp > pMax) pMax = dp;
    }
  }
  return { rMin, rMax, pMax };
}

function buildHailfireTemplate(): THREE.Group | null {
  if (_hailfireTemplate) return _hailfireTemplate;
  const src = cloneFotgModel('hailfire');
  if (!src) return null;

  src.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(src.matrixWorld).invert();
  const meshToRoot = new THREE.Matrix4();

  const tpl = new THREE.Group();
  tpl.name = 'hailfire_rig_root';

  // Exact GLB-measured asymmetric hoop centers & slant planes
  const LW: HailfireWheelPlane = {
    cx: 3.1094,
    cy: 3.6887,
    cz: -0.0052,
    slant: 0.23414,
    nx: Math.cos(0.23414),
    ny: -Math.sin(0.23414),
  };
  const RW: HailfireWheelPlane = {
    cx: -3.2509,
    cy: 3.6987,
    cz: -0.0095,
    slant: -0.19406,
    nx: Math.cos(-0.19406),
    ny: -Math.sin(-0.19406),
  };

  // Left wheel tilted mount -> direct spin container around local +X plane normal
  const leftWheelMount = new THREE.Group();
  leftWheelMount.name = 'hf_left_mount';
  leftWheelMount.position.set(LW.cx, LW.cy, LW.cz);
  leftWheelMount.rotation.z = -LW.slant;
  const leftWheelSpin = new THREE.Group();
  leftWheelSpin.name = 'hf_left_spin';
  leftWheelMount.add(leftWheelSpin);

  // Right wheel tilted mount -> direct spin container around local +X plane normal
  const rightWheelMount = new THREE.Group();
  rightWheelMount.name = 'hf_right_mount';
  rightWheelMount.position.set(RW.cx, RW.cy, RW.cz);
  rightWheelMount.rotation.z = -RW.slant;
  const rightWheelSpin = new THREE.Group();
  rightWheelSpin.name = 'hf_right_spin';
  rightWheelMount.add(rightWheelSpin);

  const chassisGroup = new THREE.Group();
  chassisGroup.name = 'hf_chassis';

  const rackPivot = new THREE.Group();
  rackPivot.name = 'hf_rack_pivot';
  rackPivot.position.set(0, 3.35, 0.72);
  chassisGroup.add(rackPivot);

  tpl.add(leftWheelMount, rightWheelMount, chassisGroup);

  // Pre-build inverse transforms for placing split component triangles cleanly into their local containers
  tpl.updateMatrixWorld(true);
  const invLeft = new THREE.Matrix4().copy(leftWheelSpin.matrixWorld).invert();
  const invRight = new THREE.Matrix4().copy(rightWheelSpin.matrixWorld).invert();
  const invRack = new THREE.Matrix4().copy(rackPivot.matrixWorld).invert();

  src.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = obj as THREE.Mesh;
    const baked = m.geometry.clone();
    meshToRoot.multiplyMatrices(rootInv, m.matrixWorld);
    baked.applyMatrix4(meshToRoot);

    // Buckets: 0 = left hoop wheel, 1 = right hoop wheel, 2 = upper twin rocket pods, 3 = stationary chassis/cradles/hubs
    const parts = splitGeometryByComponents(baked, 4, (triStarts, pos, bbox) => {
      if (bbox.minX > 1.85) {
        const ml = measureWheelComponent(triStarts, pos, LW);
        if (ml.rMin >= 2.90 && ml.pMax <= 0.40) return 0;
      }
      if (bbox.maxX < -1.85) {
        const mr = measureWheelComponent(triStarts, pos, RW);
        if (mr.rMin >= 2.90 && mr.pMax <= 0.40) return 1;
      }
      if (bbox.minY >= 2.95 && bbox.minX > -1.95 && bbox.maxX < 1.95 && bbox.maxZ <= 1.85) {
        return 2;
      }
      return 3;
    });
    baked.dispose();

    const mountPart = (g: THREE.BufferGeometry | null, parent: THREE.Group, invMat: THREE.Matrix4 | null, name: string) => {
      if (!g) return;
      if (invMat) g.applyMatrix4(invMat);
      const pm = new THREE.Mesh(g, m.material);
      pm.name = name;
      pm.castShadow = m.castShadow;
      pm.receiveShadow = m.receiveShadow;
      parent.add(pm);
    };

    mountPart(parts[0], leftWheelSpin, invLeft, 'hf_wheel_l');
    mountPart(parts[1], rightWheelSpin, invRight, 'hf_wheel_r');
    mountPart(parts[2], rackPivot, invRack, 'hf_rack');
    mountPart(parts[3], chassisGroup, null, 'hf_body');
  });

  _hailfireTemplate = tpl;
  return _hailfireTemplate;
}

export function createHailfireRig(): HailfireRigController | null {
  const tpl = buildHailfireTemplate();
  if (!tpl) return null;

  const cloned = tpl.clone(true);
  const leftWheelSpin = cloned.getObjectByName('hf_left_spin')!;
  const rightWheelSpin = cloned.getObjectByName('hf_right_spin')!;
  const missileRackPivot = cloned.getObjectByName('hf_rack_pivot')!;
  const chassisGroup = cloned.getObjectByName('hf_chassis')!;
  const WHEEL_RADIUS = 3.69;

  let wheelAngle = 0;

  return {
    root: cloned,
    leftWheelSpin,
    rightWheelSpin,
    missileRackPivot,
    chassisGroup,
    update(opts: HailfirePoseOptions): void {
      const col = clamp(opts.collapse ?? 0, 0, 1);
      const colDir = opts.collapseDir ?? 1;
      if (col <= 1e-4) {
        // Spin ONLY the twin giant slanted spoked hoop wheels proportional to ground speed
        wheelAngle += (opts.speed / WHEEL_RADIUS) * opts.dt;
        leftWheelSpin.rotation.x = wheelAngle;
        rightWheelSpin.rotation.x = wheelAngle;

        // Keep chassis, wheel-drive cradles, hubs & axles upright with subtle suspension micro-vibration only
        const ph = opts.phase ?? wheelAngle * 2.0;
        const moving = Math.min(1, Math.abs(opts.speed) / 4.0);
        chassisGroup.position.y = Math.sin(ph * 2.0) * 0.025 * moving;
        chassisGroup.rotation.set(Math.sin(ph * 0.7) * 0.012 * moving, 0, Math.sin(ph * 0.5) * 0.008 * moving);
        missileRackPivot.rotation.x = clamp(opts.rackPitch ?? 0, -0.45, 0.35);
        cloned.rotation.set(0, 0, 0);
        cloned.position.y = 0;
      } else {
        const e = col * col;
        cloned.rotation.set(e * 0.22, 0, colDir * e * 0.72);
        cloned.position.y = -e * 0.85;
        missileRackPivot.rotation.x = e * 0.38;
      }
    },
    reset(): void {
      wheelAngle = 0;
      leftWheelSpin.rotation.x = 0;
      rightWheelSpin.rotation.x = 0;
      missileRackPivot.rotation.set(0, 0, 0);
      chassisGroup.position.set(0, 0, 0);
      chassisGroup.rotation.set(0, 0, 0);
      cloned.rotation.set(0, 0, 0);
      cloned.position.y = 0;
    },
  };
}

// ============================================================================
// 6. Homing Spider Droid (homing_spider.glb) & Dwarf Spider Droid (dwarf_spider.glb)
// ============================================================================

let _homingSpiderTemplate: THREE.Group | null = null;
let _dwarfSpiderTemplate: THREE.Group | null = null;

function buildSpiderTemplate(kind: 'homing_spider' | 'dwarf_spider'): THREE.Group | null {
  if (kind === 'homing_spider' && _homingSpiderTemplate) return _homingSpiderTemplate;
  if (kind === 'dwarf_spider' && _dwarfSpiderTemplate) return _dwarfSpiderTemplate;

  const src = cloneFotgModel(kind);
  if (!src) return null;

  const isHoming = kind === 'homing_spider';
  // Pre-classify each primitive sub-mesh cleanly by its bounding box center so legs and turret never bleed!
  src.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(src.matrixWorld).invert();
  const mTmp = new THREE.Matrix4();
  const bTmp = new THREE.Box3();
  const cTmp = new THREE.Vector3();
  const primRole: number[] = []; // -1 = turret/body, 0..3 = leg quadrant (FL, FR, RL, RR)

  const zMid = isHoming ? 0.0 : -0.38;
  const centerR = isHoming ? 1.35 : 0.22;

  src.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = obj as THREE.Mesh;
    m.geometry.computeBoundingBox();
    bTmp.copy(m.geometry.boundingBox!);
    mTmp.multiplyMatrices(rootInv, m.matrixWorld);
    bTmp.applyMatrix4(mTmp);
    bTmp.getCenter(cTmp);
    const isTurret = isHoming
      ? Math.hypot(cTmp.x, cTmp.z - zMid) < centerR
      : Math.abs(cTmp.x) < centerR;
    if (isTurret) {
      primRole.push(-1);
    } else {
      const q = (cTmp.z >= zMid ? 0 : 2) + (cTmp.x >= 0 ? 0 : 1);
      primRole.push(q);
    }
  });

  // 10 bones:
  // 0: body (root)
  // 1: turret (yaw + pitch tracking dish / dome)
  // 2..9: 4 legs x 2 bones (upper hip, lower knee/shin)
  const body = new THREE.Bone();
  body.name = `${kind}_body`;
  body.position.set(0, isHoming ? 3.4 : 0.95, isHoming ? 0 : -0.35);

  const turret = new THREE.Bone();
  turret.name = `${kind}_turret`;
  turret.position.set(0, isHoming ? 0.25 : 0.08, 0);
  body.add(turret);

  const bones: THREE.Bone[] = [body, turret];
  const hipR = isHoming ? 1.25 : 0.24;
  const hipZ = isHoming ? 0.90 : 0.20;
  const kneeR = isHoming ? 2.45 : 0.56;
  const kneeZ = isHoming ? 1.75 : 0.40;
  const legDefs = [
    { name: 'fl', sx: 1, sz: 1 },
    { name: 'fr', sx: -1, sz: 1 },
    { name: 'rl', sx: 1, sz: -1 },
    { name: 'rr', sx: -1, sz: -1 },
  ];
  for (const ld of legDefs) {
    const upper = new THREE.Bone();
    upper.name = `${kind}_${ld.name}_upper`;
    upper.position.set(ld.sx * hipR, isHoming ? 0.45 : -0.15, ld.sz * hipZ);

    const lower = new THREE.Bone();
    lower.name = `${kind}_${ld.name}_lower`;
    lower.position.set(ld.sx * (kneeR - hipR), isHoming ? 0.65 : -0.22, ld.sz * (kneeZ - hipZ));

    upper.add(lower);
    body.add(upper);
    bones.push(upper, lower);
  }

  const kneeRadialSplit = isHoming ? 3.2 : 0.62;
  const tpl = convertGroupToSkinnedTemplate(src, bones, body, (x, y, z, mi, outIdx, outW) => {
    const role = primRole[mi] ?? -1;
    if (role < 0) {
      outIdx[0] = 1;
      outW[0] = 1;
      return;
    }
    const bUpper = 2 + role * 2;
    const bLower = bUpper + 1;
    const r = Math.hypot(x, z - zMid);
    const lowW = isHoming
      ? smoothstep(kneeRadialSplit - 0.5, kneeRadialSplit + 0.5, r) * smoothstep(5.4, 3.4, y)
      : smoothstep(kneeRadialSplit - 0.14, kneeRadialSplit + 0.14, r);
    outIdx[0] = bUpper;
    outIdx[1] = bLower;
    outW[0] = 1 - lowW;
    outW[1] = lowW;
  });

  if (isHoming) _homingSpiderTemplate = tpl;
  else _dwarfSpiderTemplate = tpl;
  return tpl;
}

const SPIDER_LEG_PHASES = [0, Math.PI, Math.PI, 0]; // Diagonal alternating tripod/quadruped scuttle

export function createSpiderDroidRig(kind: 'homing_spider' | 'dwarf_spider'): SpiderDroidRigController | null {
  const tpl = buildSpiderTemplate(kind);
  if (!tpl) return null;

  const cloned = SkeletonUtils.clone(tpl) as THREE.Group;
  const body = cloned.getObjectByName(`${kind}_body`) as THREE.Bone;
  const turret = cloned.getObjectByName(`${kind}_turret`) as THREE.Bone;
  const legs = (['fl', 'fr', 'rl', 'rr'] as const).map((n) => ({
    upper: cloned.getObjectByName(`${kind}_${n}_upper`) as THREE.Bone,
    lower: cloned.getObjectByName(`${kind}_${n}_lower`) as THREE.Bone,
    sx: n === 'fl' || n === 'rl' ? 1 : -1,
    sz: n === 'fl' || n === 'fr' ? 1 : -1,
  }));
  const restBodyY = body.position.y;
  const isHoming = kind === 'homing_spider';

  const applyPose = (p: SpiderDroidPoseOptions): void => {
    const col = clamp(p.collapse ?? 0, 0, 1);
    const colDir = p.collapseDir ?? 1;
    const amp = clamp(p.strideAmp ?? 1, 0, 1) * (1 - col);
    const ph = p.walkPhase;

    turret.rotation.order = 'YXZ';
    turret.rotation.set(
      clamp(p.turretPitch ?? 0, -0.35, 0.35) * (1 - col),
      clamp(p.turretYaw ?? 0, -1.25, 1.25) * (1 - col),
      0,
    );

    if (col <= 1e-4) {
      const bobAmp = isHoming ? 0.34 : 0.08;
      body.position.y = restBodyY + Math.abs(Math.sin(ph * 2)) * bobAmp * amp;
      body.rotation.set(Math.sin(ph) * 0.03 * amp, 0, Math.cos(ph) * 0.035 * amp);

      for (let i = 0; i < 4; i++) {
        const lg = legs[i];
        const lph = ph + SPIDER_LEG_PHASES[i];
        const swing = Math.sin(lph) * amp;
        const lift = Math.max(0, Math.cos(lph)) * amp;
        // Swing horizontally around hip Y and lift leg outward around hip Z/X
        lg.upper.rotation.set(
          lg.sz * lift * 0.16,
          swing * (isHoming ? 0.22 : 0.30),
          lg.sx * lift * (isHoming ? 0.18 : 0.24),
        );
        lg.lower.rotation.set(
          -lg.sz * lift * 0.22,
          0,
          -lg.sx * lift * (isHoming ? 0.28 : 0.34),
        );
      }
    } else {
      const e = col * col;
      // Legs splay outward as spider droid slumps onto ground
      body.position.y = restBodyY - e * (isHoming ? 2.1 : 0.52);
      body.rotation.set(e * 0.24, 0, colDir * e * 0.42);
      for (let i = 0; i < 4; i++) {
        const lg = legs[i];
        lg.upper.rotation.set(lg.sz * e * 0.32, 0, lg.sx * e * 0.48);
        lg.lower.rotation.set(0, 0, -lg.sx * e * 0.62);
      }
    }
  };

  applyPose({ walkPhase: 0, strideAmp: 0, turretYaw: 0, turretPitch: 0, collapse: 0 });

  return {
    root: cloned,
    kind,
    boneCount: 10,
    update: applyPose,
    reset() {
      applyPose({ walkPhase: 0, strideAmp: 0, turretYaw: 0, turretPitch: 0, collapse: 0 });
    },
  };
}

// ============================================================================
// 7. AAT Hover Tank (aat.glb) -- 3-Bone Turret Yaw + Main Cannon Pitch + Hover
// ============================================================================

let _aatTemplate: THREE.Group | null = null;

function buildAatTemplate(): THREE.Group | null {
  if (_aatTemplate) return _aatTemplate;
  const src = cloneFotgModel('aat');
  if (!src) return null;

  // aat.glb bounds: X[-3.87..3.87], Y[0.00..4.60], Z[-4.85..4.85]
  // Dorsal turret sits above y = 2.95 centered around (0, 3.05, -2.55).
  // Main cannon barrel extends along +Z from z = -0.35 to z = +3.74 at y = 3.52, |x| < 0.38.
  const hull = new THREE.Bone();
  hull.name = 'aat_hull';
  hull.position.set(0, 1.5, 0);

  const turret = new THREE.Bone();
  turret.name = 'aat_turret';
  turret.position.set(0, 1.55, -2.55); // world (0, 3.05, -2.55)
  hull.add(turret);

  const barrel = new THREE.Bone();
  barrel.name = 'aat_barrel';
  barrel.position.set(0, 0.47, 2.20); // world (0, 3.52, -0.35)
  turret.add(barrel);

  const bones: THREE.Bone[] = [hull, turret, barrel];
  _aatTemplate = convertGroupToSkinnedTemplate(src, bones, hull, (x, y, z, _mi, outIdx, outW) => {
    if (y > 2.90) {
      const turW = smoothstep(2.90, 3.04, y);
      if (z > -0.35 && Math.abs(x) < 0.42 && y > 3.15) {
        const barW = smoothstep(-0.35, 0.12, z);
        outIdx[0] = 0;
        outIdx[1] = 1;
        outIdx[2] = 2;
        outW[0] = 1 - turW;
        outW[1] = turW * (1 - barW);
        outW[2] = turW * barW;
      } else {
        outIdx[0] = 0;
        outIdx[1] = 1;
        outW[0] = 1 - turW;
        outW[1] = turW;
      }
    } else {
      outIdx[0] = 0;
      outW[0] = 1;
    }
  });
  return _aatTemplate;
}

export function createAatRig(): AatRigController | null {
  const tpl = buildAatTemplate();
  if (!tpl) return null;

  const cloned = SkeletonUtils.clone(tpl) as THREE.Group;
  const hull = cloned.getObjectByName('aat_hull') as THREE.Bone;
  const turret = cloned.getObjectByName('aat_turret') as THREE.Bone;
  const barrel = cloned.getObjectByName('aat_barrel') as THREE.Bone;
  const restHullY = hull.position.y;

  const applyPose = (p: AatPoseOptions): void => {
    const col = clamp(p.collapse ?? 0, 0, 1);
    const colDir = p.collapseDir ?? 1;
    const ph = p.hoverPhase;

    if (col <= 1e-4) {
      hull.position.y = restHullY + Math.sin(ph) * 0.24;
      hull.rotation.set(Math.sin(ph * 0.65) * 0.028, 0, Math.cos(ph * 0.55) * 0.036);
      turret.rotation.y = clamp(p.turretYaw ?? 0, -1.55, 1.55);
      barrel.rotation.x = clamp(p.barrelPitch ?? 0, -0.38, 0.18);
    } else {
      const e = col * col;
      hull.position.y = restHullY - e * 0.65;
      hull.rotation.set(e * 0.18, 0, colDir * e * 0.34);
      turret.rotation.y = (p.turretYaw ?? 0) * (1 - e * 0.6) + colDir * e * 0.35;
      barrel.rotation.x = e * 0.26;
    }
  };

  applyPose({ hoverPhase: 0, turretYaw: 0, barrelPitch: 0, collapse: 0 });

  return {
    root: cloned,
    boneCount: 3,
    update: applyPose,
    reset() {
      applyPose({ hoverPhase: 0, turretYaw: 0, barrelPitch: 0, collapse: 0 });
    },
  };
}

// Re-export helpers for zero-alloc callers
export { lerp, _vTmpA, _vTmpB, _vTmpC };
