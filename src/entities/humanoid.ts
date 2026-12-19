import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assetUrl } from '../core/assetUrl';
import { runSerializedMobile } from './fotgModels';
import {
  DEFAULT_SABER_CONFIG,
  getCrystalSpec,
  getMaterialFinishSpec,
  type BladeConfigId,
  type SaberConfig,
} from '../core/saberConfig';

const UPV = new THREE.Vector3(0, 1, 0);
const _prevTip = new THREE.Vector3();
const _trailBase = new THREE.Vector3();
const _trailH = new THREE.Vector3();
const _trailT = new THREE.Vector3();
const _tmpCol = new THREE.Color();
const _unblockCol = new THREE.Color(0xff6b1a);
const _vaapadCol = new THREE.Color(0xd846ff);

let maceGlbTemplate: THREE.Group | null = null;
let maceGlbPromise: Promise<THREE.Group | null> | null = null;
let saberPartsTemplate: THREE.Group | null = null;
let saberPartsPromise: Promise<THREE.Group | null> | null = null;
let saberPartsMobileMode = false;

/** Preload and cache high-detail Blender saber modular kit (`assets/saber/saber_parts.glb`). */
export function loadSaberPartsKit(isMobile = false): Promise<THREE.Group | null> {
  if (saberPartsTemplate) return Promise.resolve(saberPartsTemplate);
  saberPartsMobileMode = saberPartsMobileMode || isMobile;
  if (!saberPartsPromise) {
    saberPartsPromise = runSerializedMobile(isMobile, () => {
      const loader = new GLTFLoader();
      return loader.loadAsync(assetUrl('assets/saber/saber_parts.glb'));
    })
      .then((gltf) => {
        const root = new THREE.Group();
        root.name = 'SaberPartsKitGLB';
        gltf.scene.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (!m.isMesh) return;
          m.castShadow = !saberPartsMobileMode;
          m.receiveShadow = !saberPartsMobileMode;
        });
        root.add(gltf.scene);
        saberPartsTemplate = root;
        return root;
      })
      .catch(() => null);
  }
  return saberPartsPromise;
}

// ============================================================================
// Procedural PBR Machined Hilt Textures & 4-Layer Volumetric Plasma Blade Cache
// ============================================================================

interface HiltPbrTextures {
  brushedBump: THREE.CanvasTexture;
  brushedRough: THREE.CanvasTexture;
  knurlBump: THREE.CanvasTexture;
}

let _hiltTextures: HiltPbrTextures | null = null;

function getHiltPbrTextures(): HiltPbrTextures {
  if (_hiltTextures) return _hiltTextures;

  // 1) Anisotropic lathe-brushed metal bump + micro-scratched roughness map
  const cBump = document.createElement('canvas');
  cBump.width = 256;
  cBump.height = 256;
  const bCtx = cBump.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 256, 256);
  let seed = 13371;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  // Fine horizontal lathe-turned brushed grooves
  for (let y = 0; y < 256; y++) {
    const v = Math.round(112 + (rnd() - 0.5) * 44);
    bCtx.fillStyle = `rgb(${v},${v},${v})`;
    bCtx.fillRect(0, y, 256, 1);
  }
  // Subtle micro-scratches from combat weathering
  bCtx.lineWidth = 1;
  for (let i = 0; i < 42; i++) {
    const x0 = rnd() * 256;
    const y0 = rnd() * 256;
    const ang = (rnd() - 0.5) * 1.1;
    const len = 10 + rnd() * 34;
    const shade = rnd() < 0.5 ? 72 : 178;
    bCtx.strokeStyle = `rgba(${shade},${shade},${shade},0.35)`;
    bCtx.beginPath();
    bCtx.moveTo(x0, y0);
    bCtx.lineTo(x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len);
    bCtx.stroke();
  }
  const brushedBump = new THREE.CanvasTexture(cBump);
  brushedBump.wrapS = THREE.RepeatWrapping;
  brushedBump.wrapT = THREE.RepeatWrapping;
  brushedBump.repeat.set(2, 2);

  const cRough = document.createElement('canvas');
  cRough.width = 256;
  cRough.height = 256;
  const rCtx = cRough.getContext('2d')!;
  rCtx.fillStyle = '#d4d4d4';
  rCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y++) {
    const v = Math.round(188 + (rnd() - 0.5) * 56);
    rCtx.fillStyle = `rgb(${v},${v},${v})`;
    rCtx.fillRect(0, y, 256, 1);
  }
  for (let i = 0; i < 36; i++) {
    const x0 = rnd() * 256;
    const y0 = rnd() * 256;
    const len = 12 + rnd() * 30;
    const ang = (rnd() - 0.5) * 1.3;
    rCtx.strokeStyle = 'rgba(248,248,248,0.45)';
    rCtx.beginPath();
    rCtx.moveTo(x0, y0);
    rCtx.lineTo(x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len);
    rCtx.stroke();
  }
  const brushedRough = new THREE.CanvasTexture(cRough);
  brushedRough.wrapS = THREE.RepeatWrapping;
  brushedRough.wrapT = THREE.RepeatWrapping;
  brushedRough.repeat.set(2, 2);

  // 2) Diamond-knurled matte rubber grip bump map
  const cKnurl = document.createElement('canvas');
  cKnurl.width = 128;
  cKnurl.height = 128;
  const kCtx = cKnurl.getContext('2d')!;
  kCtx.fillStyle = '#505050';
  kCtx.fillRect(0, 0, 128, 128);
  kCtx.strokeStyle = '#d8d8d8';
  kCtx.lineWidth = 2.2;
  for (let d = -128; d < 256; d += 10) {
    kCtx.beginPath();
    kCtx.moveTo(d, 0);
    kCtx.lineTo(d + 128, 128);
    kCtx.stroke();
    kCtx.beginPath();
    kCtx.moveTo(d + 128, 0);
    kCtx.lineTo(d, 128);
    kCtx.stroke();
  }
  const knurlBump = new THREE.CanvasTexture(cKnurl);
  knurlBump.wrapS = THREE.RepeatWrapping;
  knurlBump.wrapT = THREE.RepeatWrapping;
  knurlBump.repeat.set(4, 3);

  _hiltTextures = { brushedBump, brushedRough, knurlBump };
  return _hiltTextures;
}

interface BladeGeoSet {
  core: THREE.BufferGeometry;
  inner: THREE.BufferGeometry;
  outer: THREE.BufferGeometry;
  throat: THREE.BufferGeometry;
}

let _bladeGeoSet: BladeGeoSet | null = null;

function buildTaperedOvoidBladeGeo(baseR: number, tipR: number, segs: number): THREE.BufferGeometry {
  // Episode III / Jedi: Fallen Order subtly tapered shaft ending in a pointed-ovoid tip (y = 0..1)
  const pts = [
    new THREE.Vector2(baseR * 0.82, 0.0),
    new THREE.Vector2(baseR, 0.045),
    new THREE.Vector2(baseR * 0.96, 0.35),
    new THREE.Vector2(THREE.MathUtils.lerp(baseR, tipR, 0.65), 0.72),
    new THREE.Vector2(tipR, 0.86),
    new THREE.Vector2(tipR * 0.80, 0.925),
    new THREE.Vector2(tipR * 0.48, 0.968),
    new THREE.Vector2(tipR * 0.18, 0.992),
    new THREE.Vector2(0.0004, 1.0),
  ];
  const g = new THREE.LatheGeometry(pts, segs);
  g.computeVertexNormals();
  return g;
}

function getBladeGeoSet(): BladeGeoSet {
  if (_bladeGeoSet) return _bladeGeoSet;
  const throatPts = [
    new THREE.Vector2(0.012, -0.005),
    new THREE.Vector2(0.056, 0.012),
    new THREE.Vector2(0.044, 0.036),
    new THREE.Vector2(0.028, 0.075),
    new THREE.Vector2(0.014, 0.118),
    new THREE.Vector2(0.001, 0.135),
  ];
  const throat = new THREE.LatheGeometry(throatPts, 16);
  throat.computeVertexNormals();
  _bladeGeoSet = {
    core: buildTaperedOvoidBladeGeo(0.0155, 0.0115, 16),
    inner: buildTaperedOvoidBladeGeo(0.026, 0.019, 18),
    outer: buildTaperedOvoidBladeGeo(0.056, 0.042, 18),
    throat,
  };
  return _bladeGeoSet;
}

interface VolumetricBladeUniforms {
  uTime: { value: number };
  uColor: { value: THREE.Color };
  uCoreColor: { value: THREE.Color };
  uUnstable: { value: number };
  uIntensity: { value: number };
}

function createVolumetricBladeMaterials(colorHex: number): {
  uniforms: VolumetricBladeUniforms;
  coreMat: THREE.ShaderMaterial;
  innerMat: THREE.ShaderMaterial;
  outerMat: THREE.ShaderMaterial;
  throatMat: THREE.ShaderMaterial;
} {
  const uniforms: VolumetricBladeUniforms = {
    uTime: { value: 0 },
    uColor: { value: new THREE.Color(colorHex) },
    uCoreColor: { value: new THREE.Color(0xffffff) },
    uUnstable: { value: 0 },
    uIntensity: { value: 1 },
  };

  const sharedVert = `
    varying vec3 vNormalV;
    varying vec3 vViewDir;
    varying vec3 vObjPos;
    void main() {
      vObjPos = position;
      vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
      vNormalV = normalize(normalMatrix * normal);
      vViewDir = normalize(-mvPos.xyz);
      gl_Position = projectionMatrix * mvPos;
    }
  `;

  // Layer 1: Blazing Tapered White-Hot Fresnel Core with 24 Hz micro-flicker shimmer
  const coreMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: uniforms.uTime,
      uColor: uniforms.uColor,
      uCoreColor: uniforms.uCoreColor,
      uUnstable: uniforms.uUnstable,
    },
    vertexShader: sharedVert,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uCoreColor;
      uniform float uUnstable;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vObjPos;
      void main() {
        float ndotv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float fresnelCore = pow(ndotv, 1.45);
        // Authentic 24 Hz film-frame plasma micro-flicker + subtle unstable crackle
        float f24 = 0.955 + 0.045 * sin(uTime * 150.796 + vObjPos.y * 12.0);
        float crack = sin(vObjPos.y * 42.0 - uTime * 36.0) * sin(vObjPos.y * 71.0 + uTime * 27.0);
        float shimmer = f24 + crack * 0.14 * uUnstable;
        vec3 col = mix(uColor * 1.35, uCoreColor * 1.45, smoothstep(0.14, 0.72, fresnelCore));
        col *= shimmer;
        float alpha = smoothstep(0.04, 0.42, ndotv);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: true,
    side: THREE.FrontSide,
  });

  // Layer 2: Inner Saturated Chromatic Plasma Sheath with animated longitudinal 3D flow turbulence
  const innerMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: uniforms.uTime,
      uColor: uniforms.uColor,
      uCoreColor: uniforms.uCoreColor,
      uUnstable: uniforms.uUnstable,
    },
    vertexShader: sharedVert,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uCoreColor;
      uniform float uUnstable;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vObjPos;
      void main() {
        float ndotv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float ang = atan(vObjPos.z, vObjPos.x);
        // Longitudinal plasma stream rising rapidly from emitter to tip
        float flow1 = 0.5 + 0.5 * sin(vObjPos.y * 18.0 - uTime * 16.0 + ang * 2.0);
        float flow2 = 0.5 + 0.5 * sin(vObjPos.y * 34.0 - uTime * 26.0 - ang * 3.0);
        float turb = flow1 * 0.62 + flow2 * 0.38;
        // Electric crackle bursts when Vaapad / unstable mode is active
        float crackle = pow(max(0.0, sin(vObjPos.y * 54.0 - uTime * 42.0 + ang * 5.0)), 6.0) * uUnstable;
        float f24 = 0.94 + 0.06 * sin(uTime * 150.796 + vObjPos.y * 8.0);
        float sheath = pow(ndotv, 1.45) * (0.76 + 0.32 * turb + crackle * 0.85) * f24;
        float tipFade = smoothstep(1.0, 0.90, vObjPos.y) * smoothstep(0.0, 0.04, vObjPos.y);
        vec3 col = mix(uColor, uCoreColor, clamp(pow(ndotv, 2.4) * 0.42 + crackle * 0.55, 0.0, 1.0));
        gl_FragColor = vec4(col * 1.15, clamp(sheath * tipFade * 0.78, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });

  // Layer 3: Soft Exponential Outer Bloom Aura (pow(ndotv, 2.2) Gaussian halo, ZERO hard cylinder edges!)
  const outerMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: uniforms.uTime,
      uColor: uniforms.uColor,
      uUnstable: uniforms.uUnstable,
    },
    vertexShader: sharedVert,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uUnstable;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vObjPos;
      void main() {
        float ndotv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float gauss = pow(ndotv, 2.2) * exp(-1.65 * (1.0 - ndotv));
        float axial = smoothstep(0.0, 0.07, vObjPos.y) * smoothstep(1.0, 0.86, vObjPos.y);
        float pulse = 0.94 + 0.06 * sin(uTime * 150.796) + 0.08 * uUnstable * sin(uTime * 68.0 + vObjPos.y * 22.0);
        float alpha = clamp(gauss * axial * pulse * (0.26 + 0.10 * uUnstable), 0.0, 0.60);
        gl_FragColor = vec4(uColor * 1.1, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });

  // Layer 4: Incandescent Emitter Throat Flare crown right at the emitter mouth
  const throatMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: uniforms.uTime,
      uColor: uniforms.uColor,
      uCoreColor: uniforms.uCoreColor,
      uIntensity: uniforms.uIntensity,
    },
    vertexShader: sharedVert,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uCoreColor;
      uniform float uIntensity;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vObjPos;
      void main() {
        float ndotv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float h = clamp(vObjPos.y / 0.135, 0.0, 1.0);
        float throatEnv = exp(-h * 4.2) * smoothstep(0.0, 0.08, h + 0.04);
        float flare = pow(ndotv, 1.35) * throatEnv;
        float flick = 0.90 + 0.10 * sin(uTime * 150.796 + vObjPos.x * 40.0);
        vec3 col = mix(uColor * 1.25, uCoreColor * 1.65, exp(-h * 3.0) * pow(ndotv, 1.2));
        gl_FragColor = vec4(col * flick, clamp(flare * 0.92 * uIntensity, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });

  return { uniforms, coreMat, innerMat, outerMat, throatMat };
}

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
              // Boost Mace Windu canon GLB specular polish (crisp gold electrum & chrome contrast!)
              sm.envMapIntensity = 1.65;
              if (sm.metalness > 0.45) {
                sm.metalness = Math.min(0.97, Math.max(0.90, sm.metalness));
                sm.roughness = Math.min(0.24, Math.max(0.14, sm.roughness));
              }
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
      // Never dispose shared BufferGeometry owned by cached Blender kit templates
      if (!m.userData?.sharedKitGeo) {
        m.geometry?.dispose();
      }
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
  private crossguardHilt: THREE.Group;
  private shotoCollar: THREE.Group;
  private crossBladeL: THREE.Group;
  private crossBladeR: THREE.Group;
  private staffSteelMat: THREE.MeshStandardMaterial;
  private staffAccentMat: THREE.MeshStandardMaterial;
  length = 1.44;
  private targetLength = 1.44;
  private bladeWidthMul = 1.0;
  private targetWidthMul = 1.0;
  on = false;
  staffMode = false;
  weaponForm: BladeConfigId = 'single';
  vaapadIntensity = 0; // 0..1 Vaapad electrical plasma arc intensity
  unblockableGlow = 0; // 0..1 orange unblockable telegraph intensity
  private baseColorHex: number;
  private ext = 0; // 0..1 ignition
  private ext2 = 0; // 0..1 second staff blade ignition
  private crossExt = 0; // 0..1 staggered crossguard side quillon ignition
  hiltLocal = new THREE.Vector3();
  dirLocal = new THREE.Vector3(0, 1, 0);
  tipSpeed = 0;
  tipSpeed2 = 0;
  private lastTipWorld = new THREE.Vector3();
  private hasLastTip = false;
  private lastTip2World = new THREE.Vector3();
  private hasLastTip2 = false;
  public lightColor = new THREE.Color(0xa84cff);
  public lightIntensity = 0;
  private bladeUniforms: VolumetricBladeUniforms;
  private coreMesh: THREE.Mesh;
  private innerGlow: THREE.Mesh;
  private outerGlow: THREE.Mesh;
  private throatFlare: THREE.Mesh;
  private coreMesh2: THREE.Mesh;
  private innerGlow2: THREE.Mesh;
  private outerGlow2: THREE.Mesh;
  private throatFlare2: THREE.Mesh;
  private kyberVentMats: THREE.MeshStandardMaterial[] = [];
  private chamberDoorL: THREE.Object3D | null = null;
  private chamberDoorR: THREE.Object3D | null = null;
  private chamberCrystal: THREE.Object3D | null = null;
  private chamberOpenTarget = 0;
  private chamberOpen = 0;
  private useMobileMaterials = false;
  private vaapadArcs: { line: THREE.Line; pos: Float32Array; phase: number }[] = [];
  private vaapadArcMat: THREE.LineBasicMaterial;
  private flickerT = 0;
  private shaderTime = 0;
  private activeConfig: SaberConfig | null = null;
  private configToken = 0;

  // ribbon trails in world space (trail2 parented under trailMesh so scene.add(saber.trail) renders both!)
  private trailMesh: THREE.Mesh;
  private trailPos: Float32Array;
  private trailAlpha: Float32Array;
  private history: { h: THREE.Vector3; t: THREE.Vector3; age: number }[] = [];
  private historyCount = 0;
  private trailMesh2: THREE.Mesh;
  private trailPos2: Float32Array;
  private trailAlpha2: Float32Array;
  private history2: { h: THREE.Vector3; t: THREE.Vector3; age: number }[] = [];
  private history2Count = 0;
  private static TRAIL = 12;
  private static TRAIL_MAX_AGE = 0.052;

  constructor(color: number, _withLight = false) {
    this.baseColorHex = color;
    this.lightColor.setHex(color);
    const pbrTex = getHiltPbrTextures();
    this.staffSteelMat = new THREE.MeshStandardMaterial({
      color: 0xc2ccd8,
      metalness: 0.94,
      roughness: 0.22,
      bumpMap: pbrTex.brushedBump,
      bumpScale: 0.0024,
      roughnessMap: pbrTex.brushedRough,
      envMapIntensity: 1.55,
    });
    this.staffAccentMat = new THREE.MeshStandardMaterial({
      color: 0xd8aa4c,
      metalness: 0.92,
      roughness: 0.24,
      bumpMap: pbrTex.brushedBump,
      bumpScale: 0.0020,
      envMapIntensity: 1.5,
    });
    const darkIron = new THREE.MeshStandardMaterial({
      color: 0x1e222b,
      metalness: 0.82,
      roughness: 0.34,
      bumpMap: pbrTex.brushedBump,
      bumpScale: 0.0022,
    });
    const gripMat = new THREE.MeshStandardMaterial({
      color: 0x161920,
      metalness: 0.14,
      roughness: 0.86,
      bumpMap: pbrTex.knurlBump,
      bumpScale: 0.0048,
    });

    this.group.add(this.hiltRoot);
    this.group.add(this.maceHolder);
    this.maceHolder.visible = false;

    // Default procedural hilt (replaced on applySaberConfig)
    this.rebuildProceduralHilt({ ...DEFAULT_SABER_CONFIG, hiltStyle: 'katana_ronin' });

    // Cinema-grade 4-Layer Custom GLSL Volumetric Plasma Blade Assembly (shared identically on single & dual staff!)
    const bladeGeos = getBladeGeoSet();
    const bladeMats = createVolumetricBladeMaterials(color);
    this.bladeUniforms = bladeMats.uniforms;

    this.blade = new THREE.Group();
    this.coreMesh = new THREE.Mesh(bladeGeos.core, bladeMats.coreMat);
    this.innerGlow = new THREE.Mesh(bladeGeos.inner, bladeMats.innerMat);
    this.outerGlow = new THREE.Mesh(bladeGeos.outer, bladeMats.outerMat);
    this.throatFlare = new THREE.Mesh(bladeGeos.throat, bladeMats.throatMat);
    this.coreMesh.renderOrder = 1;
    this.innerGlow.renderOrder = 2;
    this.outerGlow.renderOrder = 3;
    this.throatFlare.renderOrder = 4;
    this.blade.add(this.coreMesh, this.innerGlow, this.outerGlow, this.throatFlare);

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

    // Dual-blade Lightsaber Staff extension hilt + opposite 4-layer volumetric plasma blade (-Y)
    this.staffHilt = new THREE.Group();
    const extBody = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.28, 16), this.staffSteelMat);
    extBody.position.y = -0.34;
    const extGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.13, 16), gripMat);
    extGrip.position.y = -0.32;
    const extRing = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.016, 16), this.staffAccentMat);
    extRing.position.y = -0.435;
    const extTsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.050, 0.052, 0.010, 16), darkIron);
    extTsuba.position.y = -0.452;
    const extEmitter = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.030, 0.044, 16), this.staffSteelMat);
    extEmitter.position.y = -0.472;
    const extScorch = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0252, 0.0258, 0.010, 16),
      new THREE.MeshStandardMaterial({ color: 0x1a1520, metalness: 0.88, roughness: 0.36 }),
    );
    extScorch.position.y = -0.490;
    this.staffHilt.add(extBody, extGrip, extRing, extTsuba, extEmitter, extScorch);
    this.staffHilt.visible = false;
    this.group.add(this.staffHilt);

    // Crossguard side quillon vents & extended two-hand greatsaber counterweight grip
    this.crossguardHilt = new THREE.Group();
    const cgVentGeo = new THREE.CylinderGeometry(0.016, 0.02, 0.056, 10);
    cgVentGeo.rotateZ(Math.PI * 0.5);
    const cgCollarGeo = new THREE.CylinderGeometry(0.019, 0.019, 0.012, 10);
    cgCollarGeo.rotateZ(Math.PI * 0.5);
    const cgVentL = new THREE.Mesh(cgVentGeo, this.staffSteelMat);
    cgVentL.position.set(0.022, -0.016, 0);
    const cgVentR = new THREE.Mesh(cgVentGeo, this.staffSteelMat);
    cgVentR.position.set(-0.022, -0.016, 0);
    const cgCollarL = new THREE.Mesh(cgCollarGeo, this.staffAccentMat);
    cgCollarL.position.set(0.044, -0.016, 0);
    const cgCollarR = new THREE.Mesh(cgCollarGeo, this.staffAccentMat);
    cgCollarR.position.set(-0.044, -0.016, 0);
    const cgSpine = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.019, 0.042, 12), this.staffAccentMat);
    cgSpine.position.y = -0.016;
    const cgExtGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.0175, 0.0195, 0.135, 12), this.staffSteelMat);
    cgExtGrip.position.y = -0.255;
    const cgPommel = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.015, 0.036, 10), this.staffAccentMat);
    cgPommel.position.y = -0.335;
    this.crossguardHilt.add(cgVentL, cgVentR, cgCollarL, cgCollarR, cgSpine, cgExtGrip, cgPommel);
    this.crossguardHilt.visible = false;
    this.group.add(this.crossguardHilt);

    // Sleek speed-shoto tapered emitter shroud
    this.shotoCollar = new THREE.Group();
    const shShroud = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.022, 0.036, 12), this.staffAccentMat);
    shShroud.position.y = -0.012;
    this.shotoCollar.add(shShroud);
    this.shotoCollar.visible = false;
    this.group.add(this.shotoCollar);

    // Twin unstable crossguard plasma quillons (share bladeGeos & bladeMats, zero extra lights)
    const makeQuillonGroup = (rotZ: number, posX: number): THREE.Group => {
      const g = new THREE.Group();
      const c = new THREE.Mesh(bladeGeos.core, bladeMats.coreMat);
      const ig = new THREE.Mesh(bladeGeos.inner, bladeMats.innerMat);
      const og = new THREE.Mesh(bladeGeos.outer, bladeMats.outerMat);
      const tf = new THREE.Mesh(bladeGeos.throat, bladeMats.throatMat);
      c.renderOrder = 1;
      ig.renderOrder = 2;
      og.renderOrder = 3;
      tf.renderOrder = 4;
      g.add(c, ig, og, tf);
      g.position.set(posX, -0.016, 0);
      g.rotation.z = rotZ;
      g.visible = false;
      this.group.add(g);
      return g;
    };
    this.crossBladeL = makeQuillonGroup(-Math.PI * 0.5, 0.044);
    this.crossBladeR = makeQuillonGroup(Math.PI * 0.5, -0.044);

    this.blade2 = new THREE.Group();
    this.coreMesh2 = new THREE.Mesh(bladeGeos.core, bladeMats.coreMat);
    this.innerGlow2 = new THREE.Mesh(bladeGeos.inner, bladeMats.innerMat);
    this.outerGlow2 = new THREE.Mesh(bladeGeos.outer, bladeMats.outerMat);
    this.throatFlare2 = new THREE.Mesh(bladeGeos.throat, bladeMats.throatMat);
    this.coreMesh2.renderOrder = 1;
    this.innerGlow2.renderOrder = 2;
    this.outerGlow2.renderOrder = 3;
    this.throatFlare2.renderOrder = 4;
    this.blade2.add(this.coreMesh2, this.innerGlow2, this.outerGlow2, this.throatFlare2);
    this.blade2.position.y = -0.492;
    this.blade2.rotation.x = Math.PI;
    this.blade2.visible = false;
    this.group.add(this.blade2);

    // World-space trail (fixed preallocated sample pool, zero per-frame allocations)
    const n = Saber.TRAIL;
    this.trailPos = new Float32Array(n * 2 * 3);
    this.trailAlpha = new Float32Array(n * 2);
    const edge = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      this.history.push({ h: new THREE.Vector3(), t: new THREE.Vector3(), age: 1 });
      this.history2.push({ h: new THREE.Vector3(), t: new THREE.Vector3(), age: 1 });
      edge[i * 2] = 0;
      edge[i * 2 + 1] = 1;
    }
    const idx: number[] = [];
    for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.trailAlpha, 1));
    g.setAttribute('edge', new THREE.BufferAttribute(edge, 1));
    g.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Color(color) } },
      vertexShader: 'attribute float alpha; attribute float edge; varying float vA; varying float vE; void main(){ vA = alpha; vE = edge; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 color; varying float vA; varying float vE; void main(){ float edgeFade = smoothstep(0.0, 0.35, vE) * (1.0 - smoothstep(0.86, 1.0, vE)); float tipCore = smoothstep(0.55, 0.92, vE); vec3 c = mix(color, vec3(1.0), tipCore * 0.28 * vA); gl_FragColor = vec4(c, vA * edgeFade * (0.14 + 0.26 * tipCore)); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.trailMesh = new THREE.Mesh(g, mat);
    this.trailMesh.frustumCulled = false;

    // Second trail ribbon for dual-blade Staff rear blade
    this.trailPos2 = new Float32Array(n * 2 * 3);
    this.trailAlpha2 = new Float32Array(n * 2);
    const g2 = new THREE.BufferGeometry();
    g2.setAttribute('position', new THREE.BufferAttribute(this.trailPos2, 3));
    g2.setAttribute('alpha', new THREE.BufferAttribute(this.trailAlpha2, 1));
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

  setWeaponForm(form: BladeConfigId, immediate = false): void {
    this.weaponForm = form;
    this.staffMode = form === 'staff';
    if (form === 'shoto') {
      this.targetLength = 1.10;
      this.targetWidthMul = 0.78;
    } else if (form === 'staff') {
      this.targetLength = 1.28;
      this.targetWidthMul = 0.96;
    } else if (form === 'crossguard') {
      this.targetLength = 1.72;
      this.targetWidthMul = 1.34;
    } else {
      this.targetLength = 1.44;
      this.targetWidthMul = 1.0;
    }
    if (immediate) {
      this.length = this.targetLength;
      this.bladeWidthMul = this.targetWidthMul;
    }
  }

  /**
   * Apply a Fallen-Order style SaberConfig live: swaps Kyber crystal color, single/shoto/staff/crossguard mode,
   * and either mounts Mace Windu's GLB (`assets/fotg/mace_saber.glb`) or builds the modular hilt parts.
   */
  applySaberConfig(cfg: SaberConfig): void {
    this.activeConfig = { ...cfg };
    const token = ++this.configToken;

    const crystal = getCrystalSpec(cfg.crystalColor);
    const fin = getMaterialFinishSpec(cfg.materialFinish);
    this.setColor(crystal.hex);
    this.bladeUniforms.uCoreColor.value.setHex(crystal.coreHex);
    this.setWeaponForm(cfg.bladeConfig, true);

    const secFin = getMaterialFinishSpec(cfg.secondaryFinish ?? 'electrum_gold');
    const polishedMetal = cfg.materialFinish === 'obsidian' ? 0.80 : Math.max(0.92, Math.min(0.96, fin.metalness));
    const polishedRough = cfg.materialFinish === 'obsidian' ? 0.38 : Math.max(0.16, Math.min(0.32, fin.roughness));
    this.staffSteelMat.color.setHex(fin.primaryHex);
    this.staffSteelMat.metalness = polishedMetal;
    this.staffSteelMat.roughness = polishedRough;
    this.staffAccentMat.color.setHex(secFin.primaryHex);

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

  public setMobileMaterials(isMobile: boolean): void {
    this.useMobileMaterials = isMobile;
  }

  public setChamberOpen(amount: number): void {
    this.chamberOpenTarget = Math.max(0, Math.min(1, amount));
  }

  private buildHiltMaterial(
    finishId: SaberConfig['materialFinish'],
    polish: SaberConfig['polish'],
    pbrTex: HiltPbrTextures,
    overrideHex?: number,
    isGrip = false,
  ): THREE.MeshStandardMaterial {
    const fin = getMaterialFinishSpec(finishId);
    const wearRoughBoost = polish === 2 ? 0.22 : polish === 1 ? 0.11 : 0.0;
    const wearMetalDrop = polish === 2 ? 0.16 : polish === 1 ? 0.07 : 0.0;
    const baseHex = overrideHex ?? fin.primaryHex;
    const col = new THREE.Color(baseHex);
    if (polish === 2) col.lerp(new THREE.Color(0x52463a), 0.24);
    else if (polish === 1) col.lerp(new THREE.Color(0x6e6a64), 0.08);
    const metalness = isGrip
      ? Math.max(0.08, Math.min(0.65, fin.metalness * 0.42 - wearMetalDrop * 0.5))
      : Math.max(0.18, Math.min(0.96, fin.metalness - wearMetalDrop));
    const roughness = isGrip
      ? Math.max(0.45, Math.min(0.92, fin.roughness + 0.34 + wearRoughBoost * 0.5))
      : Math.max(0.12, Math.min(0.84, fin.roughness + wearRoughBoost));
    const common = {
      color: col,
      metalness,
      roughness,
      bumpMap: isGrip ? pbrTex.knurlBump : pbrTex.brushedBump,
      bumpScale: isGrip ? 0.0046 : polish === 2 ? 0.0036 : 0.0022,
      roughnessMap: isGrip ? undefined : pbrTex.brushedRough,
      envMapIntensity: polish === 0 ? 1.65 : polish === 1 ? 1.35 : 0.95,
    };
    if (!this.useMobileMaterials && polish < 2 && metalness > 0.35) {
      return new THREE.MeshPhysicalMaterial({
        ...common,
        clearcoat: polish === 0 ? 0.28 : 0.10,
        clearcoatRoughness: polish === 0 ? 0.14 : 0.30,
      });
    }
    return new THREE.MeshStandardMaterial(common);
  }

  private tryBuildGlbKitHilt(cfg: SaberConfig, pbrTex: HiltPbrTextures, primary: THREE.MeshStandardMaterial, secondary: THREE.MeshStandardMaterial, gripMat: THREE.MeshStandardMaterial, darkMetal: THREE.MeshStandardMaterial, scorchMat: THREE.MeshStandardMaterial, kyberVentMat: THREE.MeshStandardMaterial): boolean {
    if (!saberPartsTemplate) return false;
    const needed = new Set<string>([
      `Emitter_${cfg.emitter}`,
      `Switch_${cfg.switchPart}`,
      `Sleeve_${cfg.sleeve}`,
      `Pommel_${cfg.pommel}`,
      'ChamberCore',
      'ChamberCrystal',
      'ChamberDoorL',
      'ChamberDoorR',
    ]);
    if (cfg.bladeConfig === 'crossguard') needed.add('CrossguardVents');
    if (cfg.bladeConfig === 'staff') needed.add('StaffCoupler');

    const mapMat = (origName: string): THREE.Material => {
      const n = origName.toLowerCase();
      if (n.includes('mat_kyber')) return kyberVentMat;
      if (n.includes('mat_scorch')) return scorchMat;
      if (n.includes('mat_darkmetal')) return darkMetal;
      if (n.includes('mat_grip')) return gripMat;
      if (n.includes('mat_secondary')) return secondary;
      return primary;
    };

    let matched = 0;
    const cloneGroup = new THREE.Group();
    cloneGroup.name = 'SaberKitAssembly';
    saberPartsTemplate.traverse((obj) => {
      if (!needed.has(obj.name)) return;
      const src = obj.clone(true);
      src.traverse((child) => {
        const m = child as THREE.Mesh;
        if (!m.isMesh) return;
        m.userData.sharedKitGeo = true;
        m.castShadow = !this.useMobileMaterials;
        m.receiveShadow = !this.useMobileMaterials;
        const origMats = Array.isArray(m.material) ? m.material : [m.material];
        const rebound = origMats.map((om) => mapMat((om as THREE.Material)?.name || ''));
        m.material = rebound.length === 1 ? rebound[0] : rebound;
      });
      if (obj.name === 'ChamberDoorL') this.chamberDoorL = src;
      else if (obj.name === 'ChamberDoorR') this.chamberDoorR = src;
      else if (obj.name === 'ChamberCrystal') this.chamberCrystal = src;
      cloneGroup.add(src);
      matched++;
    });

    if (matched < 4) return false;
    void pbrTex;
    this.hiltRoot.add(cloneGroup);
    return true;
  }

  private rebuildProceduralHilt(cfg: SaberConfig): void {
    disposeGroup(this.hiltRoot);
    while (this.hiltRoot.children.length > 0) {
      this.hiltRoot.remove(this.hiltRoot.children[0]);
    }
    this.kyberVentMats = [];
    this.chamberDoorL = null;
    this.chamberDoorR = null;
    this.chamberCrystal = null;

    const pbrTex = getHiltPbrTextures();
    const polish = cfg.polish ?? 0;
    const primary = this.buildHiltMaterial(cfg.materialFinish, polish, pbrTex);
    const secondary = this.buildHiltMaterial(cfg.secondaryFinish ?? 'electrum_gold', polish, pbrTex);
    const gripMat = this.buildHiltMaterial(
      cfg.gripFinish ?? 'obsidian',
      polish,
      pbrTex,
      cfg.sleeve === 'leather_wrap' && (cfg.gripFinish ?? 'obsidian') === 'obsidian' ? 0x3d281a : undefined,
      true,
    );
    const accent = secondary;
    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x1b1f28,
      metalness: 0.84,
      roughness: polish === 2 ? 0.50 : polish === 1 ? 0.40 : 0.32,
      bumpMap: pbrTex.brushedBump,
      bumpScale: 0.0022,
      envMapIntensity: 1.35,
    });
    const scorchMat = new THREE.MeshStandardMaterial({
      color: 0x1c1722,
      metalness: 0.88,
      roughness: 0.36,
      bumpMap: pbrTex.brushedBump,
      bumpScale: 0.0026,
      envMapIntensity: 1.25,
    });
    const crystalHex = getCrystalSpec(cfg.crystalColor).hex;
    const kyberVentMat = new THREE.MeshStandardMaterial({
      color: crystalHex,
      emissive: crystalHex,
      emissiveIntensity: 1.55,
      roughness: 0.16,
      metalness: 0.12,
    });
    this.kyberVentMats.push(kyberVentMat);

    // Prefer high-detail Blender saber modular kit GLB when loaded
    if (
      cfg.hiltStyle !== 'mace_windu' &&
      this.tryBuildGlbKitHilt(cfg, pbrTex, primary, secondary, gripMat, darkMetal, scorchMat, kyberVentMat)
    ) {
      return;
    }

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
    // Subtle darkened heat-scorch ring around the emitter mouth from plasma ignition heat
    const scorchRing = new THREE.Mesh(
      new THREE.CylinderGeometry(
        cfg.emitter === 'flared' ? 0.0355 : 0.0278,
        cfg.emitter === 'flared' ? 0.0325 : 0.0268,
        0.009,
        16,
      ),
      scorchMat,
    );
    scorchRing.position.y = 0.068;
    const innerBore = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.004, 14), kyberVentMat);
    innerBore.position.y = 0.0715;
    this.hiltRoot.add(scorchRing, innerBore);

    // 3) Switch section (y = -0.03..+0.02) + glowing internal kyber chamber vent slits!
    for (let v = 0; v < 3; v++) {
      const a = (v / 3) * Math.PI * 2 + 0.52;
      const slit = new THREE.Mesh(new THREE.BoxGeometry(0.0032, 0.024, 0.0045), kyberVentMat);
      slit.position.set(Math.cos(a) * 0.0242, -0.006, Math.sin(a) * 0.0242);
      slit.rotation.y = -a;
      this.hiltRoot.add(slit);
    }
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
    this.bladeUniforms.uColor.value.setHex(color);
    for (const vm of this.kyberVentMats) {
      vm.color.setHex(color);
      vm.emissive.setHex(color);
    }
    ((this.trailMesh.material as THREE.ShaderMaterial).uniforms.color.value as THREE.Color).setHex(color);
    this.lightColor.setHex(color);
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
    const isStaff = this.weaponForm === 'staff';
    const isCrossguard = this.weaponForm === 'crossguard';
    const isShoto = this.weaponForm === 'shoto';
    this.staffMode = isStaff;
    this.staffHilt.visible = isStaff;
    this.crossguardHilt.visible = isCrossguard;
    this.shotoCollar.visible = isShoto;
    const shapeLerp = Math.min(1, 14 * dt);
    this.length += (this.targetLength - this.length) * shapeLerp;
    this.bladeWidthMul += (this.targetWidthMul - this.bladeWidthMul) * shapeLerp;
    this.ext = Math.max(0, Math.min(1, this.ext + (this.on ? 7.5 : -6.5) * dt));
    this.ext2 = Math.max(0, Math.min(1, this.ext2 + (this.on && isStaff ? 7.5 : -7.5) * dt));
    const crossActive = this.on && isCrossguard && this.ext > 0.42;
    this.crossExt = Math.max(0, Math.min(1, this.crossExt + (crossActive ? 11.0 : -9.0) * dt));
    this.blade.visible = this.ext > 0.01;
    this.blade2.visible = this.ext2 > 0.01;
    const showCross = this.crossExt > 0.01;
    this.crossBladeL.visible = showCross;
    this.crossBladeR.visible = showCross;
    this.flickerT += dt * (45 + this.vaapadIntensity * 32 + (isCrossguard ? 14 : 0));
    this.shaderTime += dt;
    const isCrimsonBled = this.activeConfig?.crystalColor === 'crimson';
    const unstableAmt = Math.min(
      1,
      this.vaapadIntensity + this.unblockableGlow * 0.85 + (isCrimsonBled ? 0.35 : 0) + (isCrossguard ? 0.42 : 0),
    );
    const instability = 1 + this.vaapadIntensity * 0.9 + this.unblockableGlow * 0.6 + (isCrossguard ? 0.45 : 0);
    const pulse = 1 + (Math.sin(this.flickerT) * 0.035 + Math.sin(this.flickerT * 2.3) * 0.022) * instability;
    const wScale = pulse * this.bladeWidthMul;
    this.blade.scale.set(wScale, this.ext * this.length, wScale);
    this.blade2.scale.set(wScale, this.ext2 * this.length, wScale);
    this.crossBladeL.scale.set(wScale * 0.54, this.crossExt * 0.22, wScale * 0.54);
    this.crossBladeR.scale.set(wScale * 0.54, this.crossExt * 0.22, wScale * 0.54);
    this.throatFlare.visible = this.ext > 0.05;
    this.throatFlare2.visible = this.ext2 > 0.05;

    // Dynamic blade color & shader uniform modulation for Unblockable Heavy orange glow & Vaapad resonance shimmer
    _tmpCol.setHex(this.baseColorHex);
    if (this.vaapadIntensity > 0.04) {
      _tmpCol.lerp(_vaapadCol, this.vaapadIntensity * 0.35);
    }
    if (this.unblockableGlow > 0.02) {
      _tmpCol.lerp(_unblockCol, Math.min(1, this.unblockableGlow * 0.88));
    }
    this.bladeUniforms.uTime.value = this.shaderTime;
    this.bladeUniforms.uColor.value.copy(_tmpCol);
    this.bladeUniforms.uUnstable.value = unstableAmt;
    this.bladeUniforms.uIntensity.value = Math.max(this.ext, this.ext2);
    for (const vm of this.kyberVentMats) {
      vm.emissive.copy(_tmpCol);
      vm.emissiveIntensity = 0.72 + this.ext * 1.65 + this.chamberOpen * 1.15 + Math.sin(this.shaderTime * 14) * 0.15;
    }
    this.chamberOpen += (this.chamberOpenTarget - this.chamberOpen) * (1 - Math.exp(-10 * dt));
    if (this.chamberDoorL) {
      this.chamberDoorL.position.x = this.chamberOpen * 0.034;
      this.chamberDoorL.rotation.z = -this.chamberOpen * 0.18;
    }
    if (this.chamberDoorR) {
      this.chamberDoorR.position.x = -this.chamberOpen * 0.034;
      this.chamberDoorR.rotation.z = this.chamberOpen * 0.18;
    }
    if (this.chamberCrystal) {
      this.chamberCrystal.rotation.y += dt * (0.85 + this.chamberOpen * 1.4);
      const cs = 1 + Math.sin(this.shaderTime * 3.5) * 0.04;
      this.chamberCrystal.scale.setScalar(cs);
    }
    ((this.trailMesh.material as THREE.ShaderMaterial).uniforms.color.value as THREE.Color).copy(_tmpCol);
    this.lightColor.copy(_tmpCol);
    this.lightIntensity = visible
      ? this.ext *
        (4.5 +
          (emitTrail ? 2.5 : 0) +
          (this.staffMode ? 1.5 : isCrossguard ? 1.3 : isShoto ? -0.4 : 0) +
          this.vaapadIntensity * 1.8 +
          this.unblockableGlow * 2.2)
      : 0;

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
        const rad = (0.016 + this.vaapadIntensity * 0.024) * env;
        const jit = (Math.random() - 0.5) * 0.014 * this.vaapadIntensity * env;
        arc.pos[i * 3] = Math.cos(ang) * rad + jit;
        arc.pos[i * 3 + 1] = 0.04 + u * 0.92;
        arc.pos[i * 3 + 2] = Math.sin(ang) * rad - jit;
      }
      (arc.line.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }

    if (dt <= 0) {
      // Preserve trails during hitstop freeze-frame unless blade itself is hidden
      if (!visible) {
        this.trailMesh.visible = false;
        this.trailMesh2.visible = false;
      }
      return;
    }

    this.worldSegment(_trailH, _trailT);
    this.tipSpeed = this.hasLastTip
      ? _prevTip.copy(_trailT).distanceTo(this.lastTipWorld) / dt
      : 0;
    this.lastTipWorld.copy(_trailT);
    this.hasLastTip = visible && this.ext > 0.5;

    const pushPrimary = visible && this.ext > 0.85 && (
      (emitTrail && this.tipSpeed > 3.6) || this.tipSpeed > 21.0
    );
    _trailBase.lerpVectors(_trailH, _trailT, 0.48);
    this.historyCount = this.stepTrailBuffer(
      this.history, this.historyCount, this.trailPos, this.trailAlpha,
      this.trailMesh, _trailBase, _trailT, pushPrimary, dt,
    );

    // Rear staff blade ribbon trail
    if (this.ext2 > 0.5 && visible) {
      this.worldSegment2(_trailH, _trailT);
      this.tipSpeed2 = this.hasLastTip2
        ? _prevTip.copy(_trailT).distanceTo(this.lastTip2World) / dt
        : 0;
      this.lastTip2World.copy(_trailT);
      this.hasLastTip2 = true;
    } else {
      this.tipSpeed2 = 0;
      this.hasLastTip2 = false;
    }
    const pushSecondary = visible && this.ext2 > 0.85 && (
      (emitTrail && this.tipSpeed2 > 3.6) || this.tipSpeed2 > 21.0
    );
    _trailBase.lerpVectors(_trailH, _trailT, 0.48);
    this.history2Count = this.stepTrailBuffer(
      this.history2, this.history2Count, this.trailPos2, this.trailAlpha2,
      this.trailMesh2, _trailBase, _trailT, pushSecondary, dt,
    );
    this.trailMesh.visible = this.historyCount > 1 || this.history2Count > 1;
    this.trailMesh2.visible = this.history2Count > 1;
  }

  private stepTrailBuffer(
    samples: { h: THREE.Vector3; t: THREE.Vector3; age: number }[],
    count: number,
    posArr: Float32Array,
    alphaArr: Float32Array,
    mesh: THREE.Mesh,
    hWorld: THREE.Vector3,
    tWorld: THREE.Vector3,
    pushNew: boolean,
    dt: number,
  ): number {
    const n = Saber.TRAIL;
    const maxAge = Saber.TRAIL_MAX_AGE;

    // Age existing samples and drop expired entries from the tail
    let alive = 0;
    for (let i = 0; i < count; i++) {
      samples[i].age += dt;
      if (samples[i].age <= maxAge) alive = i + 1;
    }
    count = alive;

    if (pushNew) {
      const cap = Math.min(count, n - 1);
      for (let i = cap; i > 0; i--) {
        const dst = samples[i];
        const src = samples[i - 1];
        dst.h.copy(src.h);
        dst.t.copy(src.t);
        dst.age = src.age;
      }
      samples[0].h.copy(hWorld);
      samples[0].t.copy(tWorld);
      samples[0].age = 0;
      count = Math.min(n, cap + 1);
    }

    if (count < 2) {
      posArr.fill(0);
      alphaArr.fill(0);
    } else {
      for (let i = 0; i < n; i++) {
        const e = samples[Math.min(i, count - 1)];
        const o = i * 6;
        posArr[o] = e.h.x; posArr[o + 1] = e.h.y; posArr[o + 2] = e.h.z;
        posArr[o + 3] = e.t.x; posArr[o + 4] = e.t.y; posArr[o + 5] = e.t.z;
        const life = i >= count ? 0 : Math.max(0, 1 - e.age / maxAge);
        const tailAtten = 1 - i / (n - 1);
        const a = life * life * tailAtten;
        alphaArr[i * 2] = a;
        alphaArr[i * 2 + 1] = a;
      }
    }

    (mesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (mesh.geometry.getAttribute('alpha') as THREE.BufferAttribute).needsUpdate = true;
    return count;
  }

  worldSegment(hiltOut: THREE.Vector3, tipOut: THREE.Vector3) {
    this.group.updateWorldMatrix(true, false);
    hiltOut.set(0, 0.070, 0).applyMatrix4(this.group.matrixWorld);
    tipOut.set(0, 0.070 + this.length * Math.max(this.ext, 0.001), 0).applyMatrix4(this.group.matrixWorld);
  }

  /** World-space anchor for the permanent scene-root player saber PointLight. */
  getLightWorldPos(out: THREE.Vector3): THREE.Vector3 {
    this.group.updateWorldMatrix(true, false);
    return out.set(0, 0.70, 0).applyMatrix4(this.group.matrixWorld);
  }

  /** World-space segment for the second (rear) staff blade when `staffMode` is active. */
  worldSegment2(hiltOut: THREE.Vector3, tipOut: THREE.Vector3) {
    this.group.updateWorldMatrix(true, false);
    hiltOut.set(0, -0.492, 0).applyMatrix4(this.group.matrixWorld);
    tipOut.set(0, -0.492 - this.length * Math.max(this.ext2, 0.001), 0).applyMatrix4(this.group.matrixWorld);
  }
}
