import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assetUrl } from '../core/assetUrl';
import {
  DEFAULT_SABER_CONFIG,
  getCrystalSpec,
  getMaterialFinishSpec,
  type SaberConfig,
} from '../core/saberConfig';

const UPV = new THREE.Vector3(0, 1, 0);
const _prevTip = new THREE.Vector3();
const _tmpCol = new THREE.Color();
const _unblockCol = new THREE.Color(0xff6b1a);
const _vaapadCol = new THREE.Color(0xd846ff);

let maceGlbTemplate: THREE.Group | null = null;
let maceGlbPromise: Promise<THREE.Group | null> | null = null;

/** Preload and cache Mace Windu's pre-aligned GLB hilt (`assets/fotg/mace_saber.glb`). */
export function loadMaceSaberModel(): Promise<THREE.Group | null> {
  if (maceGlbTemplate) return Promise.resolve(maceGlbTemplate);
  if (!maceGlbPromise) {
    const loader = new GLTFLoader();
    maceGlbPromise = loader
      .loadAsync(assetUrl('assets/fotg/mace_saber.glb'))
      .then((gltf) => {
        const root = new THREE.Group();
        root.name = 'MaceWinduHiltGLB';
        gltf.scene.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (!m.isMesh) return;
          m.castShadow = true;
          m.receiveShadow = true;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            const sm = mat as THREE.MeshStandardMaterial;
            if (sm && sm.isMeshStandardMaterial) {
              sm.envMapIntensity = 1.35;
              sm.needsUpdate = true;
            }
          }
        });
        root.add(gltf.scene);
        maceGlbTemplate = root;
        return root;
      })
      .catch(() => null);
  }
  return maceGlbPromise;
}

function cloneMaceGlb(finishId: SaberConfig['materialFinish']): THREE.Group | null {
  if (!maceGlbTemplate) return null;
  const clone = maceGlbTemplate.clone(true);
  const finish = getMaterialFinishSpec(finishId);
  // Preserve authentic Chromgriff + Goldpanels + Hitzekacheln PBR on default 'chrome',
  // and subtly tint metallic alloy parts if the player selects another finish.
  if (finishId !== 'chrome') {
    const tint = new THREE.Color(finish.primaryHex);
    clone.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh) return;
      const tweak = (mat: THREE.Material) => {
        const cMat = mat.clone();
        const sm = cMat as THREE.MeshStandardMaterial;
        if (sm.isMeshStandardMaterial) {
          if (sm.metalness > 0.45) {
            sm.color.lerp(tint, 0.55);
            sm.roughness = THREE.MathUtils.lerp(sm.roughness, finish.roughness, 0.5);
            sm.metalness = THREE.MathUtils.lerp(sm.metalness, finish.metalness, 0.4);
          }
          sm.needsUpdate = true;
        }
        return cMat;
      };
      m.material = Array.isArray(m.material) ? m.material.map(tweak) : tweak(m.material);
    });
  }
  return clone;
}

function disposeGroup(grp: THREE.Group) {
  grp.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) mat?.dispose();
    }
  });
}

/**
 * Energy blade: modular metallic hilt (or Mace Windu GLB) + multi-layered glowing plasma blade
 * + Vaapad electrical resonance arcs + dynamic light + ribbon trail.
 * Positioned in its owner's root space.
 */
export class Saber {
  group = new THREE.Group();
  blade: THREE.Group;
  blade2: THREE.Group;
  private hiltRoot = new THREE.Group();
  private maceHolder = new THREE.Group();
  private staffHilt: THREE.Group;
  private staffSteelMat: THREE.MeshStandardMaterial;
  private staffAccentMat: THREE.MeshStandardMaterial;
  length = 1.44;
  on = false;
  staffMode = false;
  vaapadIntensity = 0; // 0..1 Vaapad electrical plasma arc intensity
  unblockableGlow = 0; // 0..1 orange unblockable telegraph intensity
  private baseColorHex: number;
  private ext = 0; // 0..1 ignition
  private ext2 = 0; // 0..1 second staff blade ignition
  hiltLocal = new THREE.Vector3();
  dirLocal = new THREE.Vector3(0, 1, 0);
  tipSpeed = 0;
  private lastTipWorld = new THREE.Vector3();
  private hasLastTip = false;
  private light: THREE.PointLight | null = null;
  private coreMesh: THREE.Mesh;
  private innerGlow: THREE.Mesh;
  private outerGlow: THREE.Mesh;
  private coreMesh2: THREE.Mesh;
  private innerGlow2: THREE.Mesh;
  private outerGlow2: THREE.Mesh;
  private vaapadArcs: { line: THREE.Line; pos: Float32Array; phase: number }[] = [];
  private vaapadArcMat: THREE.LineBasicMaterial;
  private flickerT = 0;
  private activeConfig: SaberConfig | null = null;
  private configToken = 0;

  // ribbon trails in world space (trail2 parented under trailMesh so scene.add(saber.trail) renders both!)
  private trailMesh: THREE.Mesh;
  private trailPos: Float32Array;
  private history: { h: THREE.Vector3; t: THREE.Vector3 }[] = [];
  private trailMesh2: THREE.Mesh;
  private trailPos2: Float32Array;
  private history2: { h: THREE.Vector3; t: THREE.Vector3 }[] = [];
  private static TRAIL = 26;

  constructor(color: number, withLight = false) {
    this.baseColorHex = color;
    this.staffSteelMat = new THREE.MeshStandardMaterial({ color: 0xb4bec8, metalness: 0.92, roughness: 0.25 });
    this.staffAccentMat = new THREE.MeshStandardMaterial({ color: 0xd4a44a, metalness: 0.85, roughness: 0.28 });
    const darkIron = new THREE.MeshStandardMaterial({ color: 0x22262e, metalness: 0.78, roughness: 0.36 });
    const gripMat = new THREE.MeshStandardMaterial({ color: 0x1a1e26, metalness: 0.35, roughness: 0.8 });

    this.group.add(this.hiltRoot);
    this.group.add(this.maceHolder);
    this.maceHolder.visible = false;

    // Default procedural hilt (replaced on applySaberConfig)
    this.rebuildProceduralHilt({ ...DEFAULT_SABER_CONFIG, hiltStyle: 'katana_ronin' });

    // Multi-layer plasma blade (longer, sleek katana-saber reach)
    this.blade = new THREE.Group();
    this.coreMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.013, 0.96, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    this.innerGlow = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.034, 0.97, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.68, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.outerGlow = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.074, 0.98, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.blade.add(this.coreMesh, this.innerGlow, this.outerGlow);

    // Pre-mounted Vaapad Form VII electrical plasma arc wisps (2 jagged ribbons around the blade)
    this.vaapadArcMat = new THREE.LineBasicMaterial({
      color: 0xe668ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let k = 0; k < 2; k++) {
      const segs = 14;
      const pos = new Float32Array((segs + 1) * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const line = new THREE.Line(geo, this.vaapadArcMat);
      line.visible = false;
      this.blade.add(line);
      this.vaapadArcs.push({ line, pos, phase: k * Math.PI });
    }

    this.blade.position.y = 0.070;
    this.group.add(this.blade);

    // Dual-blade Lightsaber Staff extension hilt + opposite plasma blade (-Y)
    this.staffHilt = new THREE.Group();
    const extBody = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.28, 12), this.staffSteelMat);
    extBody.position.y = -0.34;
    const extGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.13, 12), gripMat);
    extGrip.position.y = -0.32;
    const extRing = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.016, 12), this.staffAccentMat);
    extRing.position.y = -0.435;
    const extTsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.050, 0.052, 0.010, 12), darkIron);
    extTsuba.position.y = -0.452;
    const extEmitter = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.030, 0.044, 12), this.staffSteelMat);
    extEmitter.position.y = -0.472;
    this.staffHilt.add(extBody, extGrip, extRing, extTsuba, extEmitter);
    this.staffHilt.visible = false;
    this.group.add(this.staffHilt);

    this.blade2 = new THREE.Group();
    this.coreMesh2 = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.013, 0.96, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    this.innerGlow2 = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.034, 0.97, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.68, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.outerGlow2 = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.074, 0.98, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.blade2.add(this.coreMesh2, this.innerGlow2, this.outerGlow2);
    this.blade2.position.y = -0.492;
    this.blade2.rotation.x = Math.PI;
    this.blade2.visible = false;
    this.group.add(this.blade2);

    if (withLight) {
      this.light = new THREE.PointLight(color, 0, 8.8, 1.75);
      this.light.position.y = 0.70;
      this.group.add(this.light);
    }

    // World-space trail
    const n = Saber.TRAIL;
    this.trailPos = new Float32Array(n * 2 * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3));
    const alpha = new Float32Array(n * 2);
    const edge = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const a = Math.pow(1 - i / (n - 1), 1.5);
      alpha[i * 2] = a;
      alpha[i * 2 + 1] = a;
      edge[i * 2] = 0;
      edge[i * 2 + 1] = 1;
    }
    g.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1));
    g.setAttribute('edge', new THREE.BufferAttribute(edge, 1));
    const idx: number[] = [];
    for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Color(color) } },
      vertexShader: 'attribute float alpha; attribute float edge; varying float vA; varying float vE; void main(){ vA = alpha; vE = edge; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 color; varying float vA; varying float vE; void main(){ vec3 c = mix(color, vec3(1.0), smoothstep(0.55, 1.0, vE) * 0.45 * vA); gl_FragColor = vec4(c, vA * (0.28 + 0.42 * vE)); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.trailMesh = new THREE.Mesh(g, mat);
    this.trailMesh.frustumCulled = false;

    // Second trail ribbon for dual-blade Staff rear blade
    this.trailPos2 = new Float32Array(n * 2 * 3);
    const g2 = new THREE.BufferGeometry();
    g2.setAttribute('position', new THREE.BufferAttribute(this.trailPos2, 3));
    g2.setAttribute('alpha', new THREE.BufferAttribute(alpha.slice(), 1));
    g2.setAttribute('edge', new THREE.BufferAttribute(edge.slice(), 1));
    g2.setIndex(idx.slice());
    this.trailMesh2 = new THREE.Mesh(g2, mat);
    this.trailMesh2.frustumCulled = false;
    this.trailMesh2.visible = false;
    this.trailMesh.add(this.trailMesh2);
    this.group.visible = false;
  }

  get trail() { return this.trailMesh; }
  get extended() { return this.ext; }
  get config(): SaberConfig | null { return this.activeConfig; }

  /**
   * Apply a Fallen-Order style SaberConfig live: swaps Kyber crystal color, single/staff mode,
   * and either mounts Mace Windu's GLB (`assets/fotg/mace_saber.glb`) or builds the modular hilt parts.
   */
  applySaberConfig(cfg: SaberConfig): void {
    this.activeConfig = { ...cfg };
    const token = ++this.configToken;

    const crystal = getCrystalSpec(cfg.crystalColor);
    const finish = getMaterialFinishSpec(cfg.materialFinish);
    this.setColor(crystal.hex);
    (this.coreMesh.material as THREE.MeshBasicMaterial).color.setHex(crystal.coreHex);
    (this.coreMesh2.material as THREE.MeshBasicMaterial).color.setHex(crystal.coreHex);
    this.staffMode = cfg.bladeConfig === 'staff';

    this.staffSteelMat.color.setHex(finish.primaryHex);
    this.staffSteelMat.metalness = finish.metalness;
    this.staffSteelMat.roughness = finish.roughness;
    this.staffAccentMat.color.setHex(finish.accentHex);

    // Clear previous Mace GLB clone if any
    while (this.maceHolder.children.length > 0) {
      this.maceHolder.remove(this.maceHolder.children[0]);
    }

    if (cfg.hiltStyle === 'mace_windu') {
      // Build procedural fallback visible until GLB finishes loading
      this.rebuildProceduralHilt(cfg);
      const cached = cloneMaceGlb(cfg.materialFinish);
      if (cached) {
        this.maceHolder.add(cached);
        this.maceHolder.visible = true;
        this.hiltRoot.visible = false;
      } else {
        this.maceHolder.visible = false;
        this.hiltRoot.visible = true;
        void loadMaceSaberModel().then((tpl) => {
          if (!tpl || this.configToken !== token) return;
          const inst = cloneMaceGlb(cfg.materialFinish);
          if (!inst) return;
          while (this.maceHolder.children.length > 0) {
            this.maceHolder.remove(this.maceHolder.children[0]);
          }
          this.maceHolder.add(inst);
          this.maceHolder.visible = true;
          this.hiltRoot.visible = false;
        });
      }
    } else {
      this.maceHolder.visible = false;
      this.hiltRoot.visible = true;
      this.rebuildProceduralHilt(cfg);
    }
  }

  private rebuildProceduralHilt(cfg: SaberConfig): void {
    disposeGroup(this.hiltRoot);
    while (this.hiltRoot.children.length > 0) {
      this.hiltRoot.remove(this.hiltRoot.children[0]);
    }

    const fin = getMaterialFinishSpec(cfg.materialFinish);
    const primary = new THREE.MeshStandardMaterial({
      color: fin.primaryHex,
      metalness: fin.metalness,
      roughness: fin.roughness,
    });
    const accent = new THREE.MeshStandardMaterial({
      color: fin.accentHex,
      metalness: 0.88,
      roughness: 0.26,
    });
    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x1b1f28,
      metalness: 0.72,
      roughness: 0.42,
    });
    const gripMat = new THREE.MeshStandardMaterial({
      color: cfg.sleeve === 'leather_wrap' ? 0x3b2618 : 0x181c24,
      metalness: cfg.sleeve === 'leather_wrap' ? 0.14 : 0.42,
      roughness: cfg.sleeve === 'leather_wrap' ? 0.86 : 0.62,
    });

    // 1) Core body shaft (Pommel at y = -0.23, Emitter tip at y = +0.070)
    const coreRadius = cfg.hiltStyle === 'whills_ancient' ? 0.0235 : cfg.hiltStyle === 'jedi_temple' ? 0.0205 : 0.022;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(coreRadius, coreRadius + 0.002, 0.29, 14), primary);
    body.position.y = -0.08;
    this.hiltRoot.add(body);

    // Style-specific signature motif
    if (cfg.hiltStyle === 'katana_ronin') {
      const tsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.068, 0.011, 16), darkMetal);
      tsuba.position.y = 0.028;
      const tsubaRim = new THREE.Mesh(new THREE.TorusGeometry(0.066, 0.0045, 6, 18), accent);
      tsubaRim.rotation.x = Math.PI / 2;
      tsubaRim.position.y = 0.028;
      this.hiltRoot.add(tsuba, tsubaRim);
    } else if (cfg.hiltStyle === 'jedi_temple') {
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        const flute = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.19, 0.006), accent);
        flute.position.set(Math.cos(a) * 0.021, -0.075, Math.sin(a) * 0.021);
        this.hiltRoot.add(flute);
      }
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.004, 8, 16), accent);
      collar.rotation.x = Math.PI / 2;
      collar.position.y = 0.022;
      this.hiltRoot.add(collar);
    } else if (cfg.hiltStyle === 'whills_ancient') {
      for (const ry of [0.026, -0.015, -0.175]) {
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.027, 0.005, 8, 16), accent);
        band.rotation.x = Math.PI / 2;
        band.position.y = ry;
        this.hiltRoot.add(band);
      }
    }

    // 2) Emitter (top y = +0.035..+0.072)
    if (cfg.emitter === 'flared') {
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.023, 0.046, 14), primary);
      bell.position.y = 0.050;
      const lip = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.004, 6, 16), accent);
      lip.rotation.x = Math.PI / 2;
      lip.position.y = 0.069;
      this.hiltRoot.add(bell, lip);
    } else if (cfg.emitter === 'shroud') {
      const baseEm = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.023, 0.042, 14), primary);
      baseEm.position.y = 0.048;
      const cowl = new THREE.Mesh(
        new THREE.CylinderGeometry(0.030, 0.029, 0.064, 14, 1, true, -Math.PI * 0.55, Math.PI * 1.1),
        accent,
      );
      cowl.position.y = 0.068;
      this.hiltRoot.add(baseEm, cowl);
    } else if (cfg.emitter === 'vented') {
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.029, 0.024, 0.044, 14), primary);
      crown.position.y = 0.050;
      for (const sx of [-1, 1]) {
        const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.010, 0.024, 8), accent);
        vent.rotation.z = sx * Math.PI * 0.5;
        vent.position.set(sx * 0.030, 0.054, 0);
        this.hiltRoot.add(vent);
      }
      this.hiltRoot.add(crown);
    } else {
      const em = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.023, 0.042, 14), primary);
      em.position.y = 0.050;
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.014, 14), accent);
      ring.position.y = 0.022;
      this.hiltRoot.add(em, ring);
    }

    // 3) Switch section (y = -0.03..+0.02)
    if (cfg.switchPart === 'gold_panel') {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.052, 0.012), accent);
      plate.position.set(0, -0.006, 0.023);
      const stud = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.008, 8), darkMetal);
      stud.rotation.x = Math.PI / 2;
      stud.position.set(0, 0.006, 0.029);
      this.hiltRoot.add(plate, stud);
    } else if (cfg.switchPart === 'chron_toggle') {
      const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.046, 0.018), darkMetal);
      clamp.position.set(0, -0.008, 0.021);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.010, 0.010), accent);
      bar.position.set(0, -0.008, 0.030);
      this.hiltRoot.add(clamp, bar);
    } else if (cfg.switchPart === 'obsidian_band') {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0265, 0.0265, 0.044, 14), darkMetal);
      band.position.y = -0.008;
      this.hiltRoot.add(band);
    } else {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.0248, 0.0248, 0.026, 14), accent);
      ring.position.y = -0.006;
      this.hiltRoot.add(ring);
    }

    // 4) Grip Sleeve (y = -0.185..-0.045)
    if (cfg.sleeve === 'heat_tiles') {
      const baseSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.0245, 0.0245, 0.135, 12), gripMat);
      baseSleeve.position.y = -0.115;
      this.hiltRoot.add(baseSleeve);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.0055, 0.125, 0.0065), darkMetal);
        rail.position.set(Math.cos(a) * 0.0245, -0.115, Math.sin(a) * 0.0245);
        rail.rotation.y = -a;
        this.hiltRoot.add(rail);
      }
    } else if (cfg.sleeve === 'ribbed_grip') {
      for (let i = 0; i < 6; i++) {
        const rib = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.0042, 6, 14), i % 2 === 0 ? darkMetal : primary);
        rib.rotation.x = Math.PI / 2;
        rib.position.y = -0.058 - i * 0.022;
        this.hiltRoot.add(rib);
      }
    } else if (cfg.sleeve === 'leather_wrap') {
      const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.0255, 0.0255, 0.135, 14), gripMat);
      wrap.position.y = -0.115;
      this.hiltRoot.add(wrap);
      for (let i = 0; i < 5; i++) {
        const seam = new THREE.Mesh(new THREE.TorusGeometry(0.0252, 0.0022, 6, 14), accent);
        seam.rotation.x = Math.PI / 2 + 0.18;
        seam.position.y = -0.065 - i * 0.025;
        this.hiltRoot.add(seam);
      }
    } else {
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.0248, 0.0252, 0.135, 14), accent);
      sleeve.position.y = -0.115;
      const trimTop = new THREE.Mesh(new THREE.TorusGeometry(0.0258, 0.003, 6, 14), darkMetal);
      trimTop.rotation.x = Math.PI / 2;
      trimTop.position.y = -0.048;
      const trimBot = trimTop.clone();
      trimBot.position.y = -0.180;
      this.hiltRoot.add(sleeve, trimTop, trimBot);
    }

    // 5) Pommel (bottom y = -0.235..-0.195)
    if (cfg.pommel === 'spiked') {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.022, 0.034, 10), primary);
      cap.position.y = -0.214;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.032, 8), accent);
      spike.rotation.x = Math.PI;
      spike.position.y = -0.244;
      this.hiltRoot.add(cap, spike);
    } else if (cfg.pommel === 'ring_hook') {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.023, 0.032, 12), primary);
      cap.position.y = -0.214;
      const dring = new THREE.Mesh(new THREE.TorusGeometry(0.015, 0.0035, 6, 14), accent);
      dring.position.set(0, -0.240, 0);
      this.hiltRoot.add(cap, dring);
    } else if (cfg.pommel === 'beveled') {
      const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.014, 0.044, 12), primary);
      cone.position.y = -0.220;
      const trim = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.0035, 6, 14), accent);
      trim.rotation.x = Math.PI / 2;
      trim.position.y = -0.200;
      this.hiltRoot.add(cone, trim);
    } else {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.023, 0.036, 12), primary);
      cap.position.y = -0.216;
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.022, 12, 8, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5), accent);
      dome.position.y = -0.232;
      this.hiltRoot.add(cap, dome);
    }
  }

  setColor(color: number) {
    this.baseColorHex = color;
    (this.innerGlow.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.outerGlow.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.innerGlow2.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.outerGlow2.material as THREE.MeshBasicMaterial).color.setHex(color);
    ((this.trailMesh.material as THREE.ShaderMaterial).uniforms.color.value as THREE.Color).setHex(color);
    if (this.light) this.light.color.setHex(color);
  }

  pose(hilt: THREE.Vector3, dir: THREE.Vector3) {
    this.hiltLocal.copy(hilt);
    this.dirLocal.copy(dir).normalize();
    this.group.position.copy(hilt);
    this.group.quaternion.setFromUnitVectors(UPV, this.dirLocal);
  }

  /** Position and orient the saber directly in world space (used during Lightsaber Throw). */
  poseWorld(worldPos: THREE.Vector3, worldDir: THREE.Vector3) {
    const parent = this.group.parent;
    if (!parent) return;
    parent.updateWorldMatrix(true, false);
    const localP = parent.worldToLocal(worldPos.clone());
    const invParentQ = parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    const localD = worldDir.clone().normalize().applyQuaternion(invParentQ);
    this.pose(localP, localD);
  }

  update(dt: number, visible: boolean, emitTrail: boolean) {
    this.group.visible = visible;
    this.staffHilt.visible = this.staffMode;
    this.ext = Math.max(0, Math.min(1, this.ext + (this.on ? 7.5 : -6.5) * dt));
    this.ext2 = Math.max(0, Math.min(1, this.ext2 + (this.on && this.staffMode ? 7.5 : -7.5) * dt));
    this.blade.visible = this.ext > 0.01;
    this.blade2.visible = this.ext2 > 0.01;
    this.flickerT += dt * (45 + this.vaapadIntensity * 32);
    const instability = 1 + this.vaapadIntensity * 0.9 + this.unblockableGlow * 0.6;
    const pulse = 1 + (Math.sin(this.flickerT) * 0.04 + Math.sin(this.flickerT * 2.3) * 0.025) * instability;
    this.blade.scale.set(pulse, this.ext * this.length, pulse);
    this.blade2.scale.set(pulse, this.ext2 * this.length, pulse);

    // Dynamic blade color modulation for Unblockable Heavy orange glow & Vaapad resonance shimmer
    _tmpCol.setHex(this.baseColorHex);
    if (this.vaapadIntensity > 0.04) {
      _tmpCol.lerp(_vaapadCol, this.vaapadIntensity * 0.35);
    }
    if (this.unblockableGlow > 0.02) {
      _tmpCol.lerp(_unblockCol, Math.min(1, this.unblockableGlow * 0.88));
    }
    (this.innerGlow.material as THREE.MeshBasicMaterial).color.copy(_tmpCol);
    (this.outerGlow.material as THREE.MeshBasicMaterial).color.copy(_tmpCol);
    (this.innerGlow2.material as THREE.MeshBasicMaterial).color.copy(_tmpCol);
    (this.outerGlow2.material as THREE.MeshBasicMaterial).color.copy(_tmpCol);
    ((this.trailMesh.material as THREE.ShaderMaterial).uniforms.color.value as THREE.Color).copy(_tmpCol);
    if (this.light) {
      this.light.color.copy(_tmpCol);
      this.light.intensity = visible
        ? this.ext * (4.5 + (emitTrail ? 2.5 : 0) + (this.staffMode ? 1.5 : 0) + this.vaapadIntensity * 1.8 + this.unblockableGlow * 2.2)
        : 0;
    }

    // Animate Vaapad Form VII electrical plasma arc wisps along the blade
    const showArcs = visible && this.ext > 0.45 && this.vaapadIntensity > 0.08;
    this.vaapadArcMat.opacity = showArcs ? Math.min(0.92, 0.28 + this.vaapadIntensity * 0.68) : 0;
    this.vaapadArcMat.color.setHex(this.vaapadIntensity > 0.85 ? 0xff44a8 : 0xdc62ff);
    for (let k = 0; k < this.vaapadArcs.length; k++) {
      const arc = this.vaapadArcs[k];
      arc.line.visible = showArcs;
      if (!showArcs) continue;
      const segs = arc.pos.length / 3 - 1;
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const env = Math.sin(u * Math.PI);
        const ang = u * 11.0 + this.flickerT * 0.24 + arc.phase;
        const rad = (0.024 + this.vaapadIntensity * 0.042) * env;
        const jit = (Math.random() - 0.5) * 0.024 * this.vaapadIntensity * env;
        arc.pos[i * 3] = Math.cos(ang) * rad + jit;
        arc.pos[i * 3 + 1] = 0.04 + u * 0.92;
        arc.pos[i * 3 + 2] = Math.sin(ang) * rad - jit;
      }
      (arc.line.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }

    const hw = new THREE.Vector3(), tw = new THREE.Vector3();
    this.worldSegment(hw, tw);
    if (this.hasLastTip && dt > 0) {
      this.tipSpeed = _prevTip.copy(tw).distanceTo(this.lastTipWorld) / dt;
    } else {
      this.tipSpeed = 0;
    }
    this.lastTipWorld.copy(tw);
    this.hasLastTip = visible && this.ext > 0.5;

    if ((emitTrail || this.tipSpeed > 5.5) && this.ext > 0.85 && visible) {
      this.history.unshift({ h: hw, t: tw });
    } else if (this.history.length) {
      this.history.pop();
      if (this.history.length) this.history.pop();
    }
    if (this.history.length > Saber.TRAIL) this.history.length = Saber.TRAIL;

    const n = Saber.TRAIL;
    for (let i = 0; i < n; i++) {
      const e = this.history[Math.min(i, this.history.length - 1)];
      const o = i * 6;
      if (!e) { this.trailPos.fill(0); break; }
      this.trailPos[o] = e.h.x; this.trailPos[o + 1] = e.h.y; this.trailPos[o + 2] = e.h.z;
      this.trailPos[o + 3] = e.t.x; this.trailPos[o + 4] = e.t.y; this.trailPos[o + 5] = e.t.z;
    }
    this.trailMesh.visible = this.history.length > 1 || this.history2.length > 1;
    (this.trailMesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;

    // Rear staff blade ribbon trail
    if ((emitTrail || this.tipSpeed > 5.0) && this.ext2 > 0.85 && visible) {
      const hw2 = new THREE.Vector3(), tw2 = new THREE.Vector3();
      this.worldSegment2(hw2, tw2);
      this.history2.unshift({ h: hw2, t: tw2 });
    } else if (this.history2.length) {
      this.history2.pop();
      if (this.history2.length) this.history2.pop();
    }
    if (this.history2.length > Saber.TRAIL) this.history2.length = Saber.TRAIL;
    for (let i = 0; i < n; i++) {
      const e = this.history2[Math.min(i, this.history2.length - 1)];
      const o = i * 6;
      if (!e) { this.trailPos2.fill(0); break; }
      this.trailPos2[o] = e.h.x; this.trailPos2[o + 1] = e.h.y; this.trailPos2[o + 2] = e.h.z;
      this.trailPos2[o + 3] = e.t.x; this.trailPos2[o + 4] = e.t.y; this.trailPos2[o + 5] = e.t.z;
    }
    this.trailMesh2.visible = this.history2.length > 1;
    (this.trailMesh2.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  worldSegment(hiltOut: THREE.Vector3, tipOut: THREE.Vector3) {
    this.group.updateWorldMatrix(true, false);
    hiltOut.set(0, 0.070, 0).applyMatrix4(this.group.matrixWorld);
    tipOut.set(0, 0.070 + this.length * Math.max(this.ext, 0.001), 0).applyMatrix4(this.group.matrixWorld);
  }

  /** World-space segment for the second (rear) staff blade when `staffMode` is active. */
  worldSegment2(hiltOut: THREE.Vector3, tipOut: THREE.Vector3) {
    this.group.updateWorldMatrix(true, false);
    hiltOut.set(0, -0.492, 0).applyMatrix4(this.group.matrixWorld);
    tipOut.set(0, -0.492 - this.length * Math.max(this.ext2, 0.001), 0).applyMatrix4(this.group.matrixWorld);
  }
}
