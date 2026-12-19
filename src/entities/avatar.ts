import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { Saber } from './humanoid';
import { DenimJeans } from './jeansCloth';
import { CharacterGear } from './characterGear';
import type { MaceFootGroundInfo, MaceVehiclePose, MaceWinduSkin } from './maceWindu';
import { toonGradient } from '../core/toon';

/**
 * Animated humanoid based on Quaternius' Universal Animation Library mannequin (CC0).
 * Animation clips drive the body; analytic two-bone IK on arms and legs places hands
 * (energy blade hilt / skateboard grabs) and feet (skateboard deck) precisely.
 * Origin at the feet (y=0), faces +Z.
 */
interface Source { scene: THREE.Object3D; clips: Map<string, THREE.AnimationClip>; scale: number; yOffset: number }
let SRC: Source | null = null;

export async function loadAvatarAssets(
  url = 'assets/ual/AnimationLibrary_Godot_Standard.gltf',
  onProgress?: (ratio: number) => void,
) {
  const gltf = await new GLTFLoader().loadAsync(url, (evt) => {
    if (evt.lengthComputable && evt.total > 0) onProgress?.(Math.min(1, evt.loaded / evt.total));
  });
  onProgress?.(1);
  const clips = new Map<string, THREE.AnimationClip>();
  for (const c of gltf.animations) {
    // Keep animations strictly in-place
    c.tracks = c.tracks.filter((t) => !/^root\.(position|quaternion)$/.test(t.name));
    clips.set(c.name, c);
  }
  gltf.scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(gltf.scene, true);
  const h = box.max.y - box.min.y;
  const scale = h > 0.1 ? 1.78 / h : 1;
  SRC = { scene: gltf.scene, clips, scale, yOffset: -box.min.y * scale };
  gltf.scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isSkinnedMesh) { m.castShadow = true; m.frustumCulled = false; }
  });
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _t = new THREE.Vector3();
const _d = new THREE.Vector3(), _p = new THREE.Vector3();
const _vA = new THREE.Vector3(), _vB = new THREE.Vector3(), _vC = new THREE.Vector3();
const _vFrom = new THREE.Vector3(), _vTo = new THREE.Vector3(), _vGoal = new THREE.Vector3();
const _vTarget = new THREE.Vector3(), _vPole = new THREE.Vector3(), _vUp = new THREE.Vector3(), _vAnkle = new THREE.Vector3();
const _q = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _pqInv = new THREE.Quaternion();
const _q2 = new THREE.Quaternion(), _qLocal = new THREE.Quaternion();
const _qRoot = new THREE.Quaternion(), _qRootInv = new THREE.Quaternion(), _qDq = new THREE.Quaternion(), _qW = new THREE.Quaternion();
const _eul = new THREE.Euler();

function rotateBoneWorld(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, weight = 1) {
  if (from.lengthSq() < 1e-10 || to.lengthSq() < 1e-10) return;
  _q.setFromUnitVectors(_a.copy(from).normalize(), _b.copy(to).normalize());
  if (weight < 1) _q.slerp(_q2.identity(), 1 - weight);
  bone.parent!.getWorldQuaternion(_pq);
  _pqInv.copy(_pq).invert();
  _qLocal.copy(_pqInv).multiply(_q).multiply(_pq);
  bone.quaternion.premultiply(_qLocal);
  bone.updateMatrixWorld(true);
}

export interface AvatarColors { main: number; joints: number; blade?: number; bladeLight?: boolean; jeans?: boolean; gear?: boolean }

export class Avatar {
  root = new THREE.Group();
  body = new THREE.Group(); // extra crouch/lean/tumble offset cleanly layered under root
  model: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  saber: Saber;
  jeans: DenimJeans | null = null;
  gear: CharacterGear | null = null;
  maceWinduSkin: MaceWinduSkin | null = null;
  maceWinduMissingArm = false;
  private baseSkinnedMeshes: THREE.Object3D[] = [];
  private actions = new Map<string, THREE.AnimationAction>();
  private bones = new Map<string, THREE.Bone>();
  private savedQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private savedHipsPos = new THREE.Vector3();
  private hasSavedHipsPos = false;
  private proceduralBoneList: THREE.Bone[] = [];
  private baseName = '';
  private shot: THREE.AnimationAction | null = null;
  private shotT = 0;
  hips: THREE.Bone; spine: THREE.Bone[]; head: THREE.Bone;
  arm: Record<'L' | 'R', [THREE.Bone, THREE.Bone, THREE.Bone]>;
  leg: Record<'L' | 'R', [THREE.Bone, THREE.Bone, THREE.Bone]>;
  readonly spineRestWorldInv: [THREE.Quaternion, THREE.Quaternion, THREE.Quaternion];
  readonly headRestWorldInv: THREE.Quaternion;

  constructor(colors: AvatarColors) {
    if (!SRC) throw new Error('Avatar assets not loaded');
    this.model = SkeletonUtils.clone(SRC.scene);
    this.model.scale.setScalar(SRC.scale);
    this.model.position.y = SRC.yOffset;
    this.body.add(this.model);
    this.root.add(this.body);

    this.model.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isSkinnedMesh) {
        const recolor = (mat: THREE.Material) => {
          const isJoint = /joint/i.test(mat.name);
          return new THREE.MeshStandardMaterial({
            color: isJoint ? colors.joints : colors.main,
            roughness: isJoint ? 0.56 : 0.34,
            metalness: isJoint ? 0.22 : 0.14,
            envMapIntensity: 1.05,
          });
        };
        m.material = Array.isArray(m.material) ? m.material.map(recolor) : recolor(m.material);
        m.castShadow = true; m.frustumCulled = false;
        this.baseSkinnedMeshes.push(m);
      }
      if ((o as THREE.Bone).isBone) this.bones.set(norm(o.name), o as THREE.Bone);
    });

    const B = (n: string) => {
      const b = this.bones.get(norm(n));
      if (!b) throw new Error('missing bone ' + n);
      return b;
    };
    this.hips = B('DEF-hips');
    this.spine = [B('DEF-spine.001'), B('DEF-spine.002'), B('DEF-spine.003')];
    this.head = B('DEF-head');
    this.arm = {
      L: [B('DEF-upper_arm.L'), B('DEF-forearm.L'), B('DEF-hand.L')],
      R: [B('DEF-upper_arm.R'), B('DEF-forearm.R'), B('DEF-hand.R')],
    };
    this.leg = {
      L: [B('DEF-thigh.L'), B('DEF-shin.L'), B('DEF-foot.L')],
      R: [B('DEF-thigh.R'), B('DEF-shin.R'), B('DEF-foot.R')],
    };
    this.proceduralBoneList = [
      this.hips,
      ...this.spine,
      this.head,
      ...this.arm.L, ...this.arm.R,
      ...this.leg.L, ...this.leg.R,
    ];

    // Capture calibrated bind-pose world quaternion inverses (at identity root/body, facing +Z, +Y up)
    // so retargeted skins (MaceWinduSkin, CloneTrooperSkin) transfer full 3-axis spine twist & head look!
    this.root.updateMatrixWorld(true);
    this.spineRestWorldInv = [
      this.spine[0].getWorldQuaternion(new THREE.Quaternion()).invert(),
      this.spine[1].getWorldQuaternion(new THREE.Quaternion()).invert(),
      this.spine[2].getWorldQuaternion(new THREE.Quaternion()).invert(),
    ];
    this.headRestWorldInv = this.head.getWorldQuaternion(new THREE.Quaternion()).invert();

    this.mixer = new THREE.AnimationMixer(this.model);
    for (const [name, clip] of SRC.clips) this.actions.set(name, this.mixer.clipAction(clip));
    this.saber = new Saber(colors.blade ?? 0x4fd8ff, !!colors.bladeLight);
    this.root.add(this.saber.group);
    this.play('Idle_Loop', 0);
    // Snapshot initial bind/idle quaternions so procedural IK/twist/look never accumulate across frames
    this.snapshotProceduralBones();
    if (colors.jeans) this.jeans = new DenimJeans(this);
    if (colors.gear) this.gear = new CharacterGear(this);
  }

  updateJeans(dt: number) {
    if (this.maceWinduSkin) return;
    if (this.jeans) this.jeans.update(dt);
  }

  updateGear(dt: number) {
    if (this.maceWinduSkin) return;
    if (this.gear) this.gear.update(dt);
  }

  /** Attach or detach the rigged Mace Windu character skin (used in Escape the Order Story Campaign). */
  setMaceWinduSkin(skin: MaceWinduSkin | null, missingLeftArm = false) {
    if (this.maceWinduSkin && this.maceWinduSkin !== skin) {
      this.body.remove(this.maceWinduSkin.group);
    }
    this.maceWinduSkin = skin;
    this.maceWinduMissingArm = !!skin && missingLeftArm;
    if (skin) {
      if (skin.group.parent !== this.body) {
        this.body.add(skin.group);
      }
      skin.setMissingLeftArm(this.maceWinduMissingArm);
      for (const sm of this.baseSkinnedMeshes) sm.visible = false;
      if (this.jeans) this.jeans.setVisible(false);
      if (this.gear) this.gear.setVisible(false);
      skin.syncFromAvatar(this);
    } else {
      for (const sm of this.baseSkinnedMeshes) sm.visible = true;
      if (this.jeans) this.jeans.setVisible(this.root.visible);
      if (this.gear) this.gear.setVisible(this.root.visible);
    }
  }

  /** Toggle Mace Windu's missing left forearm stump (true during Acts I & II, false for Act III). */
  setMaceWinduMissingArm(missing: boolean) {
    this.maceWinduMissingArm = missing;
    if (this.maceWinduSkin) {
      this.maceWinduSkin.setMissingLeftArm(missing);
    }
  }

  /** Sync Mace Windu's rigged skeleton after all locomotion & IK passes have completed. */
  syncMaceWinduSkin(footGround?: MaceFootGroundInfo, dt = 1 / 60) {
    if (this.maceWinduSkin) {
      this.maceWinduSkin.syncFromAvatar(this, footGround, dt);
    }
  }

  /** Sync Mace Windu's rigged skeleton onto a Speeder Bike or Podracer with exact 3D seat & limb IK. */
  syncMaceWinduVehiclePose(pose: MaceVehiclePose, dt = 1 / 60) {
    if (this.maceWinduSkin) {
      this.maceWinduSkin.syncVehiclePose(this, pose, dt);
    }
  }

  /** Toggle the lightsaber blade state and play cinema-authentic `saberOn` / `saberOff` audio if provided. */
  setSaberOn(
    on: boolean,
    audio?: { saberOn: (at?: THREE.Vector3) => void; saberOff: (at?: THREE.Vector3) => void },
    at?: THREE.Vector3,
  ) {
    if (this.saber.on === on) return;
    this.saber.on = on;
    if (audio) {
      if (on) audio.saberOn(at);
      else audio.saberOff(at);
    }
  }

  private restoreProceduralBones() {
    for (const [b, q] of this.savedQuats) b.quaternion.copy(q);
    if (this.hasSavedHipsPos) this.hips.position.copy(this.savedHipsPos);
  }

  private snapshotProceduralBones() {
    for (let i = 0; i < this.proceduralBoneList.length; i++) {
      const b = this.proceduralBoneList[i];
      let q = this.savedQuats.get(b);
      if (!q) { q = new THREE.Quaternion(); this.savedQuats.set(b, q); }
      q.copy(b.quaternion);
    }
    this.savedHipsPos.copy(this.hips.position);
    this.hasSavedHipsPos = true;
  }

  /** Shift hips along root local +Y (world up) for combat dip / slope crouch without sinking grounded feet. */
  applyHipsVerticalOffset(dyBody: number) {
    if (Math.abs(dyBody) < 1e-5 || !this.hips.parent) return;
    this.hips.getWorldPosition(_vA);
    this.root.getWorldQuaternion(_qRoot);
    _vUp.set(0, 1, 0).applyQuaternion(_qRoot);
    _vA.addScaledVector(_vUp, dyBody);
    this.hips.parent.worldToLocal(_vA);
    this.hips.position.copy(_vA);
    this.root.updateMatrixWorld(true);
  }

  has(name: string) { return this.actions.has(name); }

  play(name: string, fade = 0.18, timeScale = 1) {
    const a = this.actions.get(name);
    if (!a) return;
    a.timeScale = timeScale;
    if (this.baseName === name) return;
    const prev = this.actions.get(this.baseName);
    a.reset(); a.setLoop(THREE.LoopRepeat, Infinity); a.clampWhenFinished = false; a.enabled = true;
    a.setEffectiveWeight(1);
    a.play();
    if (prev && fade > 0) prev.crossFadeTo(a, fade, false);
    else if (prev) prev.stop();
    this.baseName = name;
  }

  oneShot(name: string, opts: { timeScale?: number; fade?: number; hold?: boolean } = {}) {
    const a = this.actions.get(name);
    if (!a) return;
    if (this.shot && this.shot !== a) this.shot.fadeOut(0.08);
    a.reset();
    a.setLoop(THREE.LoopOnce, 1);
    a.clampWhenFinished = !!opts.hold;
    a.timeScale = opts.timeScale ?? 1;
    a.setEffectiveWeight(1);
    a.fadeIn(opts.fade ?? 0.06).play();
    this.shot = a;
    this.shotT = opts.hold ? Infinity : a.getClip().duration / a.timeScale;
  }

  clearShot(fade = 0.18) { if (this.shot) { this.shot.fadeOut(fade); this.shot = null; } }

  locomotion(
    speed: number,
    grounded: boolean,
    swimming: boolean,
    vy = 0,
    armed = false,
    blocking = false,
    localFwd = 1,
    localRight = 0,
    dt = 0.016,
    crouching = false,
  ) {
    const k = dt > 0 ? 1 - Math.exp(-9.5 * dt) : 1;
    let wantLeanX = 0;
    let wantLeanZ = 0;
    if (swimming) {
      this.play(speed > 0.5 ? 'Swim_Fwd_Loop' : 'Swim_Idle_Loop', 0.28);
    } else if (!grounded) {
      this.play(vy > 1.5 ? 'Jump_Start' : 'Jump_Loop', 0.16);
    } else if (crouching && this.has('Crouch_Idle_Loop')) {
      const hasWalk = speed > 0.35 && this.has('Crouch_Fwd_Loop');
      this.play(hasWalk ? 'Crouch_Fwd_Loop' : 'Crouch_Idle_Loop', 0.22, hasWalk ? Math.max(0.60, speed / 2.2) : 0.85);
      wantLeanX = hasWalk ? THREE.MathUtils.clamp(localFwd * 0.05, -0.05, 0.06) : 0.03;
    } else if (speed < 0.25) {
      // Poised, calm breathing guard when standing still (zero hurried jitter)
      const idleClip = !blocking && armed && this.has('Sword_Idle') ? 'Sword_Idle' : 'Idle_Loop';
      this.play(idleClip, 0.24, blocking ? 0.38 : 0.72);
    } else if (armed && speed < 5.6) {
      // Directional combat footwork when lightsaber is ignited
      const back = localFwd < -0.35;
      const clip = speed < 2.8 ? 'Walk_Loop' : 'Jog_Fwd_Loop';
      const rate = Math.max(0.55, speed / (speed < 2.8 ? 2.05 : 4.45));
      this.play(clip, 0.20, back ? -rate : rate);
      wantLeanX = THREE.MathUtils.clamp(localFwd * 0.08, -0.09, 0.11);
      wantLeanZ = THREE.MathUtils.clamp(-localRight * 0.10, -0.12, 0.12);
    } else if (speed < 2.6) {
      this.play('Walk_Loop', 0.22, Math.max(0.52, speed / 1.95));
    } else if (speed < 5.6) {
      this.play('Jog_Fwd_Loop', 0.20, Math.max(0.68, speed / 4.45));
      wantLeanX = 0.045;
    } else {
      this.play('Sprint_Loop', 0.18, Math.max(0.78, speed / 7.1));
      wantLeanX = 0.085;
    }

    // Smooth exponential damping prevents 1-frame hard snaps on sprint/stance/stop transitions
    this.body.position.x += (0 - this.body.position.x) * k;
    this.body.position.y += (0 - this.body.position.y) * k;
    this.body.position.z += (0 - this.body.position.z) * k;
    this.body.rotation.x += (wantLeanX - this.body.rotation.x) * k;
    this.body.rotation.y += (0 - this.body.rotation.y) * k;
    this.body.rotation.z += (wantLeanZ - this.body.rotation.z) * k;
  }

  update(dt: number) {
    // Restore pre-IK/pre-twist bone quaternions BEFORE updating the mixer so procedural rotations NEVER accumulate!
    this.restoreProceduralBones();
    this.mixer.update(dt);
    if (this.shot) {
      this.shotT -= dt;
      if (this.shotT <= 0) { this.shot.fadeOut(0.18); this.shot = null; }
    }
    this.snapshotProceduralBones();
    this.root.updateMatrixWorld(true);
  }

  boneWorld(b: THREE.Bone, out = new THREE.Vector3()) { return b.getWorldPosition(out); }

  getHandGripWorldPose(side: 'L' | 'R', outPos: THREE.Vector3, outDir: THREE.Vector3): void {
    const hand = this.arm[side][2];
    const elbow = this.arm[side][1];
    hand.getWorldPosition(outPos);
    elbow.getWorldPosition(_vA);
    this.hips.getWorldPosition(_vB);
    this.spine[2].getWorldPosition(_vC);

    _vTo.subVectors(outPos, _vA);
    if (_vTo.lengthSq() > 1e-6) _vTo.normalize();
    else _vTo.set(0, 1, 0);

    _vUp.subVectors(_vC, _vB);
    if (_vUp.lengthSq() > 1e-6) _vUp.normalize();
    else _vUp.set(0, 1, 0);

    _vB.subVectors(outPos, _vC);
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

  ik(chain: [THREE.Bone, THREE.Bone, THREE.Bone], target: THREE.Vector3, pole: THREE.Vector3, weight = 1) {
    const [up, lo, end] = chain;
    up.getWorldPosition(_vA);
    lo.getWorldPosition(_vB);
    end.getWorldPosition(_vC);
    const lab = _vA.distanceTo(_vB), lbc = _vB.distanceTo(_vC);
    _t.copy(target).sub(_vA);
    let dist = _t.length();
    if (dist < 1e-4) return;
    dist = Math.min(dist, (lab + lbc) * 0.996);
    dist = Math.max(dist, Math.abs(lab - lbc) + 0.02);
    const dir = _d.copy(_t).normalize();
    const cosA = THREE.MathUtils.clamp((lab * lab + dist * dist - lbc * lbc) / (2 * lab * dist), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    const bend = _p.copy(pole).sub(_vA);
    bend.addScaledVector(dir, -bend.dot(dir));
    if (bend.lengthSq() < 1e-8) bend.set(0, -1, 0).addScaledVector(dir, -dir.y);
    bend.normalize();
    _c.copy(_vA).addScaledVector(dir, cosA * lab).addScaledVector(bend, sinA * lab);
    _vFrom.subVectors(_vB, _vA);
    _vTo.subVectors(_c, _vA);
    rotateBoneWorld(up, _vFrom, _vTo, weight);
    lo.getWorldPosition(_vB);
    end.getWorldPosition(_vC);
    _vGoal.copy(_vA).addScaledVector(dir, dist);
    _vFrom.subVectors(_vC, _vB);
    _vTo.subVectors(_vGoal, _vB);
    rotateBoneWorld(lo, _vFrom, _vTo, weight);
  }

  reach(side: 'L' | 'R', targetLocal: THREE.Vector3, weight = 1) {
    _vTarget.copy(targetLocal);
    this.root.localToWorld(_vTarget);
    const sx = side === 'L' ? 1 : -1;
    // Dynamic biomechanical elbow pole: raises/forwards smoothly for overhead guards & flares out on cross-body cuts
    const overLift = Math.max(0, targetLocal.y - 1.30);
    const crossIn = Math.max(0, -targetLocal.x * sx);
    const poleX = sx * (0.64 + Math.min(0.32, crossIn * 0.72));
    const poleY = 0.74 + Math.min(0.55, overLift * 0.88) - Math.min(0.18, crossIn * 0.28);
    const poleZ = -0.52 + Math.min(0.46, overLift * 0.62) - Math.min(0.16, Math.max(0, -targetLocal.z) * 0.5);
    _vPole.set(poleX, poleY, poleZ);
    this.root.localToWorld(_vPole);
    this.ik(this.arm[side], _vTarget, _vPole, weight);
  }

  reachWorld(side: 'L' | 'R', targetWorld: THREE.Vector3, poleWorld: THREE.Vector3, weight = 1) {
    this.ik(this.arm[side], targetWorld, poleWorld, weight);
  }

  plantFoot(side: 'L' | 'R', soleWorld: THREE.Vector3, kneeDirWorld: THREE.Vector3, weight = 1) {
    this.leg[side][0].getWorldPosition(_vPole);
    _vPole.addScaledVector(kneeDirWorld, 1.0);
    this.root.getWorldQuaternion(_qRoot);
    _vUp.set(0, 1, 0).applyQuaternion(_qRoot);
    _vAnkle.copy(soleWorld).addScaledVector(_vUp, 0.085);
    this.ik(this.leg[side], _vAnkle, _vPole, weight);
  }

  twist(yaw: number, pitch = 0, roll = 0) {
    if (Math.abs(yaw) + Math.abs(pitch) + Math.abs(roll) < 1e-4) return;
    _eul.set(pitch / 3, yaw / 3, roll / 3, 'YXZ');
    _qDq.setFromEuler(_eul);
    this.root.getWorldQuaternion(_qRoot);
    _qRootInv.copy(_qRoot).invert();
    _qW.copy(_qRoot).multiply(_qDq).multiply(_qRootInv);
    for (let i = 0; i < this.spine.length; i++) {
      const s = this.spine[i];
      s.parent!.getWorldQuaternion(_pq);
      _pqInv.copy(_pq).invert();
      _qLocal.copy(_pqInv).multiply(_qW).multiply(_pq);
      s.quaternion.premultiply(_qLocal);
    }
    this.root.updateMatrixWorld(true);
  }

  /** Segmented Ghost-of-Tsushima kinetic chain: pelvis initiates turn, spine & shoulders whip sequentially. */
  twistSegmented(hipYaw: number, chestYaw: number, pitch = 0, roll = 0) {
    if (Math.abs(hipYaw) + Math.abs(chestYaw) + Math.abs(pitch) + Math.abs(roll) < 1e-4) return;
    this.root.getWorldQuaternion(_qRoot);
    _qRootInv.copy(_qRoot).invert();
    if (Math.abs(hipYaw) + Math.abs(roll) > 1e-4 && this.hips.parent) {
      _eul.set(pitch * 0.14, hipYaw, roll * 0.22, 'YXZ');
      _qDq.setFromEuler(_eul);
      _qW.copy(_qRoot).multiply(_qDq).multiply(_qRootInv);
      this.hips.parent.getWorldQuaternion(_pq);
      _pqInv.copy(_pq).invert();
      _qLocal.copy(_pqInv).multiply(_qW).multiply(_pq);
      this.hips.quaternion.premultiply(_qLocal);
      this.hips.updateMatrixWorld(true);
    }
    const wPitch = pitch * 0.86;
    const wRoll = roll * 0.78;
    const n = this.spine.length;
    for (let i = 0; i < n; i++) {
      const f = i === 0 ? 0.24 : i === 1 ? 0.36 : 0.40;
      const s = this.spine[i];
      _eul.set(wPitch * f, chestYaw * f, wRoll * f, 'YXZ');
      _qDq.setFromEuler(_eul);
      _qW.copy(_qRoot).multiply(_qDq).multiply(_qRootInv);
      s.parent!.getWorldQuaternion(_pq);
      _pqInv.copy(_pq).invert();
      _qLocal.copy(_pqInv).multiply(_qW).multiply(_pq);
      s.quaternion.premultiply(_qLocal);
      s.updateMatrixWorld(true);
    }
    this.root.updateMatrixWorld(true);
  }

  look(yaw: number, pitch = 0) {
    if (Math.abs(yaw) + Math.abs(pitch) < 1e-4) return;
    this.root.getWorldQuaternion(_qRoot);
    _qRootInv.copy(_qRoot).invert();
    _eul.set(pitch, yaw, 0, 'YXZ');
    _qDq.setFromEuler(_eul);
    _qW.copy(_qRoot).multiply(_qDq).multiply(_qRootInv);
    this.head.parent!.getWorldQuaternion(_pq);
    _pqInv.copy(_pq).invert();
    _qLocal.copy(_pqInv).multiply(_qW).multiply(_pq);
    this.head.quaternion.premultiply(_qLocal);
    this.head.updateMatrixWorld(true);
  }

  setVisible(v: boolean) {
    this.root.visible = v;
    const showDefaultGear = v && !this.maceWinduSkin;
    if (this.jeans) this.jeans.setVisible(showDefaultGear);
    if (this.gear) this.gear.setVisible(showDefaultGear);
  }
}
