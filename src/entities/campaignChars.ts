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
  | 'hit'
  | 'dead';

interface NormalizedGlbSource {
  scene: THREE.Object3D;
  scale: number;
  offset: THREE.Vector3;
}

const _loader = new GLTFLoader();
const _sourceCache = new Map<string, NormalizedGlbSource>();
const _sourcePending = new Map<string, Promise<NormalizedGlbSource | null>>();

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
    const spinRate =
      state === 'attack_top' || state === 'attack_left' || state === 'attack_right'
        ? 16
        : state === 'parry'
          ? 10
          : state === 'dead'
            ? 0
            : 3.2;
    this.saberSpinner.rotation.z += dt * spinRate;
    this.saberGroup.visible = state !== 'dead';

    if (state === 'dead') {
      this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, -Math.PI * 0.47, clamp(dt * 7, 0, 1));
      this.bodyPivot.position.y = lerp(this.bodyPivot.position.y, 0.16, clamp(dt * 7, 0, 1));
      return;
    }

    this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, 0, clamp(dt * 8, 0, 1));
    this.bodyPivot.position.y = lerp(this.bodyPivot.position.y, 0, clamp(dt * 8, 0, 1));

    if (!this.ready || !this.model) {
      // Animate fallback cleanly
      this.bodyPivot.position.y = state === 'walk' ? Math.abs(Math.sin(time * 8)) * 0.08 : Math.sin(time * 2.5) * 0.02;
      this.saberGroup.rotation.x = state.startsWith('attack') ? Math.sin(time * 14) * 1.1 : 0.35;
      return;
    }

    const breathe = Math.sin(time * 2.6) * 0.03;
    const walkCyc = state === 'walk' ? Math.sin(time * 8.5) : 0;

    this.applyBoneEuler(this.spineA, breathe * 0.5, 0, 0);
    this.applyBoneEuler(this.spineB, breathe, state === 'walk' ? walkCyc * 0.08 : 0, 0);
    this.applyBoneEuler(this.spineC, 0, 0, 0);
    this.applyBoneEuler(this.lThigh, walkCyc * 0.42, 0, 0);
    this.applyBoneEuler(this.rThigh, -walkCyc * 0.42, 0, 0);

    if (state === 'attack_top') {
      const sw = Math.sin(time * 12);
      this.applyBoneEuler(this.spineB, 0.18 + sw * 0.16, 0, 0);
      this.applyBoneEuler(this.rShoulder, -1.35 + sw * 0.85, 0.15, -0.25);
      this.applyBoneEuler(this.rElbow, -0.45, 0, 0);
      this.applyBoneEuler(this.lShoulder, -0.55, -0.2, 0.3);
    } else if (state === 'attack_left') {
      const sw = Math.sin(time * 12);
      this.applyBoneEuler(this.spineB, 0.1, 0.45 * sw, 0);
      this.applyBoneEuler(this.rShoulder, -0.65, 0.85 * sw, -0.45);
      this.applyBoneEuler(this.rElbow, -0.5, 0, 0);
      this.applyBoneEuler(this.lShoulder, -0.35, -0.4, 0.25);
    } else if (state === 'attack_right') {
      const sw = Math.sin(time * 12);
      this.applyBoneEuler(this.spineB, 0.1, -0.45 * sw, 0);
      this.applyBoneEuler(this.rShoulder, -0.75, -0.85 * sw, 0.35);
      this.applyBoneEuler(this.rElbow, -0.4, 0, 0);
      this.applyBoneEuler(this.lShoulder, -0.4, 0.35, 0.2);
    } else if (state === 'parry') {
      this.applyBoneEuler(this.spineB, -0.06, 0.28, 0);
      this.applyBoneEuler(this.rShoulder, -0.95, 0.45, -0.3);
      this.applyBoneEuler(this.rElbow, -0.75, 0, 0);
      this.applyBoneEuler(this.lShoulder, -0.65, -0.35, 0.25);
    } else if (state === 'hit') {
      this.applyBoneEuler(this.spineB, -0.32, 0.22, -0.14);
      this.applyBoneEuler(this.rShoulder, -0.3, -0.5, 0.5);
      this.applyBoneEuler(this.lShoulder, -0.2, 0.5, -0.5);
    } else {
      // Combat ready idle / stalk
      this.applyBoneEuler(this.rShoulder, -0.48 + walkCyc * 0.18, 0.24, -0.18);
      this.applyBoneEuler(this.rElbow, -0.52, 0, 0);
      this.applyBoneEuler(this.lShoulder, -0.25 - walkCyc * 0.24, -0.15, 0.22);
      this.applyBoneEuler(this.lElbow, -0.32, 0, 0);
    }
  }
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

  constructor(hologram: boolean, isMobile = false) {
    this.hologram = hologram;
    this.group.add(this.bodyPivot);

    if (!hologram) {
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
    } else {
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
      this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, -Math.PI * 0.47, clamp(dt * 7, 0, 1));
      this.bodyPivot.position.y = lerp(this.bodyPivot.position.y, 0.16, clamp(dt * 7, 0, 1));
      return;
    }

    this.saberPivot.visible = true;
    this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, state === 'hit' ? -0.22 : 0, clamp(dt * 8, 0, 1));
    this.bodyPivot.position.y = state === 'walk' ? Math.abs(Math.sin(time * 8.2)) * 0.09 : Math.sin(time * 2.2) * 0.015;
    this.bodyPivot.rotation.z = state === 'walk' ? Math.sin(time * 4.1) * 0.05 : 0;

    if (state === 'attack_top') {
      this.saberPivot.rotation.set(0.15 + Math.sin(time * 13) * 1.15, 0, 0);
    } else if (state === 'attack_left') {
      this.saberPivot.rotation.set(0.8, Math.sin(time * 13) * 1.05, 0.72);
    } else if (state === 'attack_right') {
      this.saberPivot.rotation.set(0.8, -Math.sin(time * 13) * 1.05, -0.72);
    } else if (state === 'parry') {
      this.saberPivot.rotation.set(0.45, 0.45, 0.55);
    } else {
      this.saberPivot.rotation.set(0.62 + Math.sin(time * 2.6) * 0.06, 0.12, -0.22);
    }
  }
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
    if (state === 'dead') {
      this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, -Math.PI * 0.47, clamp(dt * 7, 0, 1));
      this.bodyPivot.position.y = lerp(this.bodyPivot.position.y, 0.14, clamp(dt * 7, 0, 1));
      return;
    }
    this.bodyPivot.position.y = state === 'walk' ? Math.abs(Math.sin(time * 9)) * 0.09 : 0;
    this.bodyPivot.rotation.z = state === 'walk' ? Math.sin(time * 4.5) * 0.06 : 0;
    const targetPitch = state === 'shoot' ? -0.06 : state === 'hit' ? -0.25 : 0;
    this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, targetPitch, clamp(dt * 12, 0, 1));
  }
}

/**
 * B1 / B2 Battle Droid skin (`assets/rc/b1_droid.glb` / `b2_droid.glb`) for Tython outposts & First Temple salvaged B1 prop.
 */
export class DroidEnemySkin {
  readonly group = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private muzzleAnchor = new THREE.Object3D();
  private fallback: THREE.Group;

  constructor(readonly kind: 'b1' | 'b2', slumped = false, isMobile = false) {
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
    if (state === 'dead') {
      this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, -Math.PI * 0.48, clamp(dt * 7, 0, 1));
      this.bodyPivot.position.y = lerp(this.bodyPivot.position.y, 0.14, clamp(dt * 7, 0, 1));
      return;
    }
    this.bodyPivot.position.y = state === 'walk' ? Math.abs(Math.sin(time * 7.8)) * 0.07 : 0;
    this.bodyPivot.rotation.z = state === 'walk' ? Math.sin(time * 3.9) * 0.05 : 0;
    const targetPitch = state === 'shoot' ? -0.05 : state === 'hit' ? -0.22 : 0;
    this.bodyPivot.rotation.x = lerp(this.bodyPivot.rotation.x, targetPitch, clamp(dt * 12, 0, 1));
  }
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
