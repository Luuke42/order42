import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { Saber } from './humanoid';
import { DenimJeans } from './jeansCloth';
import { CharacterGear } from './characterGear';
import type { MaceWinduSkin } from './maceWindu';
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
const _d = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _pq = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();

function rotateBoneWorld(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, weight = 1) {
  if (from.lengthSq() < 1e-10 || to.lengthSq() < 1e-10) return;
  _q.setFromUnitVectors(_a.copy(from).normalize(), _b.copy(to).normalize());
  if (weight < 1) _q.slerp(_q2.identity(), 1 - weight);
  bone.parent!.getWorldQuaternion(_pq);
  const m = _pq.clone().invert().multiply(_q).multiply(_pq);
  bone.quaternion.premultiply(m);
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
  private baseName = '';
  private shot: THREE.AnimationAction | null = null;
  private shotT = 0;
  hips: THREE.Bone; spine: THREE.Bone[]; head: THREE.Bone;
  arm: Record<'L' | 'R', [THREE.Bone, THREE.Bone, THREE.Bone]>;
  leg: Record<'L' | 'R', [THREE.Bone, THREE.Bone, THREE.Bone]>;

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
  setMaceWinduSkin(skin: MaceWinduSkin | null, missingRightArm = false) {
    if (this.maceWinduSkin && this.maceWinduSkin !== skin) {
      this.body.remove(this.maceWinduSkin.group);
    }
    this.maceWinduSkin = skin;
    this.maceWinduMissingArm = !!skin && missingRightArm;
    if (skin) {
      if (skin.group.parent !== this.body) {
        this.body.add(skin.group);
      }
      skin.setMissingRightArm(this.maceWinduMissingArm);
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

  /** Toggle Mace Windu's missing right forearm stump (true during Acts I & II, false for Act III). */
  setMaceWinduMissingArm(missing: boolean) {
    this.maceWinduMissingArm = missing;
    if (this.maceWinduSkin) {
      this.maceWinduSkin.setMissingRightArm(missing);
    }
  }

  /** Sync Mace Windu's rigged skeleton after all locomotion & IK passes have completed. */
  syncMaceWinduSkin() {
    if (this.maceWinduSkin) {
      this.maceWinduSkin.syncFromAvatar(this);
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

  private get proceduralBones(): THREE.Bone[] {
    return [
      ...this.spine,
      this.head,
      ...this.arm.L, ...this.arm.R,
      ...this.leg.L, ...this.leg.R,
    ];
  }

  private restoreProceduralBones() {
    for (const [b, q] of this.savedQuats) b.quaternion.copy(q);
  }

  private snapshotProceduralBones() {
    for (const b of this.proceduralBones) {
      let q = this.savedQuats.get(b);
      if (!q) { q = new THREE.Quaternion(); this.savedQuats.set(b, q); }
      q.copy(b.quaternion);
    }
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

  locomotion(speed: number, grounded: boolean, swimming: boolean, vy = 0, armed = false, blocking = false, localFwd = 1, localRight = 0) {
    this.body.position.set(0, 0, 0);
    this.body.rotation.set(0, 0, 0);
    if (swimming) { this.play(speed > 0.5 ? 'Swim_Fwd_Loop' : 'Swim_Idle_Loop', 0.25); return; }
    if (!grounded) { this.play(vy > 1.5 ? 'Jump_Start' : 'Jump_Loop', 0.14); return; }
    if (speed < 0.25) {
      // Use stable Idle_Loop when blocking so the torso stays planted firmly in guard (no swaying/spinning!)
      const idleClip = !blocking && armed && this.has('Sword_Idle') ? 'Sword_Idle' : 'Idle_Loop';
      this.play(idleClip, 0.16, blocking ? 0.45 : 1);
      return;
    }
    // Directional combat footwork when lightsaber is ignited
    if (armed && speed < 6.2) {
      const back = localFwd < -0.35;
      const clip = speed < 3.1 ? 'Walk_Loop' : 'Jog_Fwd_Loop';
      const rate = Math.max(0.65, speed / (speed < 3.1 ? 1.7 : 4.1));
      // Reverse stride playback smoothly when backpedaling in a duel!
      this.play(clip, 0.14, back ? -rate : rate);
      // Athletic combat strafe lean (tilt slightly into movement direction)
      const leanX = THREE.MathUtils.clamp(localFwd * 0.08, -0.09, 0.11);
      const leanZ = THREE.MathUtils.clamp(-localRight * 0.10, -0.12, 0.12);
      this.body.rotation.set(leanX, 0, leanZ);
      return;
    }
    if (speed < 2.8) this.play('Walk_Loop', 0.18, Math.max(0.55, speed / 1.55));
    else if (speed < 6.4) this.play('Jog_Fwd_Loop', 0.16, Math.max(0.75, speed / 4.0));
    else this.play('Sprint_Loop', 0.15, Math.max(0.85, speed / 6.8));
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

  ik(chain: [THREE.Bone, THREE.Bone, THREE.Bone], target: THREE.Vector3, pole: THREE.Vector3, weight = 1) {
    const [up, lo, end] = chain;
    const a = up.getWorldPosition(new THREE.Vector3());
    const b = lo.getWorldPosition(new THREE.Vector3());
    const c = end.getWorldPosition(new THREE.Vector3());
    const lab = a.distanceTo(b), lbc = b.distanceTo(c);
    _t.copy(target).sub(a);
    let dist = _t.length();
    if (dist < 1e-4) return;
    dist = Math.min(dist, (lab + lbc) * 0.996);
    dist = Math.max(dist, Math.abs(lab - lbc) + 0.02);
    const dir = _d.copy(_t).normalize();
    const cosA = THREE.MathUtils.clamp((lab * lab + dist * dist - lbc * lbc) / (2 * lab * dist), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    const bend = _p.copy(pole).sub(a);
    bend.addScaledVector(dir, -bend.dot(dir));
    if (bend.lengthSq() < 1e-8) bend.set(0, -1, 0).addScaledVector(dir, -dir.y);
    bend.normalize();
    const desiredB = _c.copy(a).addScaledVector(dir, cosA * lab).addScaledVector(bend, sinA * lab);
    rotateBoneWorld(up, b.clone().sub(a), desiredB.clone().sub(a), weight);
    const b2 = lo.getWorldPosition(new THREE.Vector3());
    const c2 = end.getWorldPosition(new THREE.Vector3());
    const goal = a.clone().addScaledVector(dir, dist);
    rotateBoneWorld(lo, c2.clone().sub(b2), goal.sub(b2), weight);
  }

  reach(side: 'L' | 'R', targetLocal: THREE.Vector3, weight = 1) {
    const t = this.root.localToWorld(targetLocal.clone());
    const sx = side === 'L' ? 1 : -1;
    const pole = this.root.localToWorld(new THREE.Vector3(sx * 0.65, 0.72, -0.55));
    this.ik(this.arm[side], t, pole, weight);
  }

  reachWorld(side: 'L' | 'R', targetWorld: THREE.Vector3, poleWorld: THREE.Vector3, weight = 1) {
    this.ik(this.arm[side], targetWorld, poleWorld, weight);
  }

  plantFoot(side: 'L' | 'R', soleWorld: THREE.Vector3, kneeDirWorld: THREE.Vector3, weight = 1) {
    const thigh = this.leg[side][0].getWorldPosition(new THREE.Vector3());
    const pole = thigh.addScaledVector(kneeDirWorld, 1.0);
    const rootUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.root.getWorldQuaternion(new THREE.Quaternion()));
    const ankleTarget = soleWorld.clone().addScaledVector(rootUp, 0.085);
    this.ik(this.leg[side], ankleTarget, pole, weight);
  }

  twist(yaw: number, pitch = 0, roll = 0) {
    if (Math.abs(yaw) + Math.abs(pitch) + Math.abs(roll) < 1e-4) return;
    const dq = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch / 3, yaw / 3, roll / 3, 'YXZ'));
    const rootQ = this.root.getWorldQuaternion(new THREE.Quaternion());
    const w = rootQ.clone().multiply(dq).multiply(rootQ.clone().invert());
    for (const s of this.spine) {
      s.parent!.getWorldQuaternion(_pq);
      s.quaternion.premultiply(_pq.clone().invert().multiply(w).multiply(_pq));
    }
    this.root.updateMatrixWorld(true);
  }

  look(yaw: number, pitch = 0) {
    const rootQ = this.root.getWorldQuaternion(new THREE.Quaternion());
    const dq = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
    this.head.parent!.getWorldQuaternion(_pq);
    const w = rootQ.clone().multiply(dq).multiply(rootQ.clone().invert());
    this.head.quaternion.premultiply(_pq.clone().invert().multiply(w).multiply(_pq));
    this.head.updateMatrixWorld(true);
  }

  setVisible(v: boolean) {
    this.root.visible = v;
    const showDefaultGear = v && !this.maceWinduSkin;
    if (this.jeans) this.jeans.setVisible(showDefaultGear);
    if (this.gear) this.gear.setVisible(showDefaultGear);
  }
}
