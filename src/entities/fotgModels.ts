import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { ShipVariant } from '../vehicles/ship';
import type { BuiltShipMesh, FoilPivot } from './shipMeshes';
import { buildStaticHangarCloneGuard } from './cloneTrooper';
import { withGlbCacheBust } from '../core/assetUrl';
import { applyPbrSurface, getPbrQualityTier, setPbrQualityTier } from '../world/pbrMaterials';
import {
  OG_SHIP_GLB_SCALE,
  OG_SHIP_HIT_RADIUS,
  buildOgFighterMesh,
  getOgKeysForMap,
  isOgShipVariant,
  preloadOgModels,
} from './openGalaxyModels';

export type FotgModelKey =
  | 'starfighter'
  | 'awing'
  | 'ywing'
  | 'uwing'
  | 'bwing'
  | 'ewing'
  | 'yt1300'
  | 'arc170'
  | 'tie_fighter'
  | 'tie_interceptor'
  | 'tie_bomber'
  | 'tie_phantom'
  | 'lambda'
  | 'vwing'
  | 'xwing_t70'
  | 'ravenclaw'
  | 'z95'
  | 'n1'
  | 'delta7'
  | 'delta7_yellow'
  | 'delta7_blue'
  | 'delta7b'
  | 'eta2_anakin'
  | 'eta2_obiwan'
  | 'eta2_ahsoka'
  | 'eta2_mace'
  | 'eta2_mustafar'
  | 'eta2_utapau'
  | 'eta2_yoda'
  | 'firespray_jango'
  | 'vulture'
  | 'vulture_tpm'
  | 'tridroid'
  | 'hyena'
  | 'nantex'
  | 'cis_shuttle'
  | 'tie_defender'
  | 'tie_avenger'
  | 'firespray'
  | 'cloud_car'
  | 'snowspeeder'
  | 'v19'
  | 'laat'
  | 'xj6'
  | 'koro2'
  | 'isd'
  | 'interdictor'
  | 'homeone'
  | 'mc40'
  | 'cr90'
  | 'gr75'
  | 'atat'
  | 'atst'
  | 'probe'
  | 'venator'
  | 'arquitens'
  | 'nebulonb'
  | 'dreadnaught'
  | 'lucrehulk'
  | 'shield_gate'
  | 'hyperspace_tunnel'
  | 'debris01'
  | 'debris02'
  | 'debris03'
  | 'debris04'
  | 'vulture_walker'
  | 'aat'
  | 'dwarf_spider'
  | 'homing_spider'
  | 'hailfire'
  | 'core_ship'
  | 'atpt'
  | 't16_skyhopper'
  | 'sentinel_shuttle'
  | 'munificent'
  | 'gozanti'
  | 'executor'
  | 'venator_republic'
  | 'death_star_ii';

const MODEL_FILES: Record<FotgModelKey, string> = {
  starfighter: 'x-wing.glb',
  awing: 'a-wing.glb',
  ywing: 'y-wing.glb',
  uwing: 'u-wing.glb',
  bwing: 'b-wing.glb',
  ewing: 'e-wing.glb',
  yt1300: 'yt1300.glb',
  arc170: 'arc170.glb',
  tie_fighter: 'tie-fighter.glb',
  tie_interceptor: 'tie-interceptor.glb',
  tie_bomber: 'tie-bomber.glb',
  tie_phantom: 'tie-phantom.glb',
  lambda: 'lambda.glb',
  vwing: 'v-wing.glb',
  xwing_t70: 'x-wing.glb',
  ravenclaw: 'ravenclaw.glb',
  z95: 'z-95.glb',
  n1: 'n-1.glb',
  delta7: 'delta7.glb',
  delta7_yellow: 'delta7.glb',
  delta7_blue: 'delta7.glb',
  delta7b: 'delta7b.glb',
  eta2_anakin: 'eta2_anakin.glb',
  eta2_obiwan: 'eta2_obiwan.glb',
  // Ahsoka, Mustafar Green, Utapau Blue, and Mace fly canonical Eta-2 airframes repainted at load time; Jango shares Slave I hull
  eta2_ahsoka: 'eta2_obiwan.glb',
  eta2_mace: 'eta2_anakin.glb',
  eta2_mustafar: 'eta2_obiwan.glb',
  eta2_utapau: 'eta2_obiwan.glb',
  eta2_yoda: 'eta2_yoda.glb',
  firespray_jango: 'firespray.glb',
  vulture: 'vulture.glb',
  vulture_tpm: 'vulture.glb',
  tridroid: 'tridroid.glb',
  hyena: 'hyena.glb',
  nantex: 'nantex.glb',
  cis_shuttle: 'cis-shuttle.glb',
  tie_defender: 'tie-defender.glb',
  tie_avenger: 'tie-avenger.glb',
  firespray: 'firespray.glb',
  cloud_car: 'cloud_car.glb',
  snowspeeder: 'snowspeeder.glb',
  v19: 'v19.glb',
  laat: 'laat.glb',
  xj6: 'xj6.glb',
  koro2: 'koro2.glb',
  isd: 'isd.glb',
  interdictor: 'interdictor.glb',
  homeone: 'homeone.glb',
  mc40: 'mc40.glb',
  cr90: 'cr90.glb',
  gr75: 'gr75.glb',
  atat: 'atat.glb',
  atst: 'atst.glb',
  probe: 'probe.glb',
  venator: 'venator.glb',
  arquitens: 'arquitens.glb',
  nebulonb: 'nebulon-b.glb',
  dreadnaught: 'dreadnaught.glb',
  lucrehulk: 'lucrehulk.glb',
  shield_gate: 'shield-gate.glb',
  hyperspace_tunnel: 'hyperspace-tunnel.glb',
  debris01: 'debris01.glb',
  debris02: 'debris02.glb',
  debris03: 'debris03.glb',
  debris04: 'debris04.glb',
  // "Vulture Droid" by A308 Digital (CC BY 4.0): articulated walking-mode droid used for the landed / parked stance
  vulture_walker: 'vulture_walker.glb',
  // Lazy-loaded battle-specific vehicles, droids, walkers, and capital ships (loaded on demand in preloadFotgForMap)
  aat: 'aat.glb',
  dwarf_spider: 'dwarf_spider.glb',
  homing_spider: 'homing_spider.glb',
  hailfire: 'hailfire.glb',
  core_ship: 'core_ship.glb',
  atpt: 'atpt.glb',
  t16_skyhopper: 't16_skyhopper.glb',
  sentinel_shuttle: 'sentinel_shuttle.glb',
  munificent: 'munificent.glb',
  gozanti: 'gozanti.glb',
  executor: 'executor.glb',
  venator_republic: 'venator_republic.glb',
  death_star_ii: 'death_star_ii.glb',
};

/** Battle-specific GLBs excluded from initial boot preload so startup remains fast and RAM usage stays low. */
const LAZY_FOTG_MODELS: ReadonlySet<FotgModelKey> = new Set<FotgModelKey>([
  'vulture_tpm',
  'aat',
  'dwarf_spider',
  'homing_spider',
  'hailfire',
  'core_ship',
  'atpt',
  't16_skyhopper',
  'sentinel_shuttle',
  'munificent',
  'gozanti',
  'executor',
  'venator_republic',
  'death_star_ii',
]);

/** Canonical reference dimensions (meters) for normalized lazy-loaded FotG GLBs. */
export const FOTG_CANONICAL_SIZES: Partial<Record<FotgModelKey, { axis: 'x' | 'y' | 'z' | 'max'; meters: number }>> = {
  aat: { axis: 'z', meters: 9.7 },
  dwarf_spider: { axis: 'y', meters: 2.5 },
  homing_spider: { axis: 'y', meters: 7.5 },
  hailfire: { axis: 'max', meters: 8.5 },
  core_ship: { axis: 'y', meters: 140 },
  atpt: { axis: 'y', meters: 3.5 },
  t16_skyhopper: { axis: 'max', meters: 10.4 },
  sentinel_shuttle: { axis: 'z', meters: 38 },
  munificent: { axis: 'z', meters: 260 },
  gozanti: { axis: 'z', meters: 64 },
  executor: { axis: 'z', meters: 720 },
  venator_republic: { axis: 'z', meters: 420 },
};

const cache: Partial<Record<FotgModelKey, THREE.Group>> = {};
const modelPending: Partial<Record<FotgModelKey, Promise<THREE.Group | null>>> = {};
const cockpitCache: Partial<Record<ShipVariant, THREE.Group>> = {};
const cockpitPending: Partial<Record<ShipVariant, Promise<THREE.Group | null>>> = {};

export type FotgHangarAssetKey =
  | 'rebel_hangar'
  | 'imperial_hangar'
  | 'yellow_ladder'
  | 'gantry_platform'
  | 'container_green'
  | 'container_red'
  | 'hangar_light'
  | 'landing_platform'
  | 'droid_r2'
  | 'droid_r5'
  | 'droid_gonk'
  | 'droid_wed';

const HANGAR_ASSET_FILES: Record<FotgHangarAssetKey, string> = {
  rebel_hangar: 'rebel_hangar.glb',
  imperial_hangar: 'imperial_hangar.glb',
  yellow_ladder: 'yellow_ladder.glb',
  gantry_platform: 'gantry_platform.glb',
  container_green: 'container_green.glb',
  container_red: 'container_red.glb',
  hangar_light: 'hangar_light.glb',
  landing_platform: 'landing_platform.glb',
  droid_r2: 'droid_r2.glb',
  droid_r5: 'droid_r5.glb',
  droid_gonk: 'droid_gonk.glb',
  droid_wed: 'droid_wed.glb',
};

const hangarAssetCache: Partial<Record<FotgHangarAssetKey, THREE.Group>> = {};
const hangarAssetPending: Partial<Record<FotgHangarAssetKey, Promise<THREE.Group | null>>> = {};

let fotgBaseUrl = './assets/fotg/';
export function setFotgBaseUrl(base: string): void {
  if (base) fotgBaseUrl = base.endsWith('/') ? base : `${base}/`;
}
let coruscantTex: THREE.Texture | null = null;
let loaded = false;
let _ultraLowMode = false;
let _mobileLoadChain: Promise<void> = Promise.resolve();

export function setFotgUltraLowMode(on: boolean): void {
  _ultraLowMode = on;
  if (on) setPbrQualityTier(true, true);
}

export function isFotgUltraLowMode(): boolean {
  return _ultraLowMode;
}

export function runSerializedMobile<T>(useQueue: boolean, fn: () => Promise<T>): Promise<T> {
  if (!useQueue) return fn();
  const prev = _mobileLoadChain;
  let release!: () => void;
  _mobileLoadChain = new Promise<void>((r) => {
    release = r;
  });
  return prev.then(async () => {
    try {
      return await fn();
    } finally {
      await new Promise<void>((r) => setTimeout(r, 0));
      release();
    }
  });
}

export function disposeTextureCompletely(tex: THREE.Texture | null | undefined): void {
  if (!tex || tex.userData?.sharedPbrSingleton) return;
  const img = tex.image as { close?: () => void } | null | undefined;
  if (img && typeof img.close === 'function') {
    try {
      img.close();
    } catch {}
  }
  try {
    tex.dispose();
  } catch {}
}

export function stripSecondaryPbrMapsOnMobile(sm: THREE.MeshStandardMaterial, aggressive: boolean): void {
  const disposeField = (tex: THREE.Texture | null): null => {
    if (tex) disposeTextureCompletely(tex);
    return null;
  };
  if (sm.normalMap) {
    downscaleMobileTexture(sm.normalMap, 256);
  }
  if (aggressive) {
    const hadRoughMap = Boolean(sm.roughnessMap);
    const hadMetalMap = Boolean(sm.metalnessMap);
    const sharedOrm = sm.roughnessMap !== null && sm.roughnessMap === sm.metalnessMap;
    if (sharedOrm) {
      sm.roughnessMap = disposeField(sm.roughnessMap);
      sm.metalnessMap = null;
    } else {
      sm.roughnessMap = disposeField(sm.roughnessMap);
      sm.metalnessMap = disposeField(sm.metalnessMap);
    }
    sm.aoMap = disposeField(sm.aoMap);
    sm.bumpMap = disposeField(sm.bumpMap);
    // Preserve natural PBR scalar response after stripping glTF metallicRoughnessTexture (which defaults scalars to 1.0).
    if (hadRoughMap) {
      if (sm.roughness >= 0.92) sm.roughness = 0.56;
      else if (sm.roughness <= 0.05) sm.roughness = 0.35;
    }
    if (hadMetalMap) {
      if (sm.metalness >= 0.92) sm.metalness = 0.34;
    }
  } else {
    if (sm.roughnessMap) downscaleMobileTexture(sm.roughnessMap, 256);
    if (sm.metalnessMap) downscaleMobileTexture(sm.metalnessMap, 256);
    sm.aoMap = disposeField(sm.aoMap);
    if (sm.normalMap && sm.bumpMap) {
      sm.bumpMap = disposeField(sm.bumpMap);
    }
  }
}

export function disposeObjectTree(root: THREE.Object3D | null | undefined): void {
  if (!root) return;
  const seenTex = new Set<THREE.Texture>();
  const seenMat = new Set<THREE.Material>();
  const seenGeo = new Set<THREE.BufferGeometry>();
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh) return;
    if (m.geometry && !seenGeo.has(m.geometry)) {
      seenGeo.add(m.geometry);
      try {
        m.geometry.dispose();
      } catch {}
    }
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      if (!mat || seenMat.has(mat)) continue;
      seenMat.add(mat);
      const sm = mat as THREE.MeshStandardMaterial;
      for (const tex of [sm.map, sm.normalMap, sm.roughnessMap, sm.metalnessMap, sm.emissiveMap, sm.aoMap, sm.bumpMap]) {
        if (tex && !seenTex.has(tex)) {
          seenTex.add(tex);
          disposeTextureCompletely(tex);
        }
      }
      try {
        mat.dispose();
      } catch {}
    }
  });
}

export function evictFotgModelsExcept(keep: ReadonlySet<FotgModelKey>): void {
  for (const k of Object.keys(cache) as FotgModelKey[]) {
    if (keep.has(k)) continue;
    const tpl = cache[k];
    delete cache[k];
    if (tpl) disposeObjectTree(tpl);
  }
}

const COCKPIT_FILES: Partial<Record<ShipVariant, string>> = {
  starfighter: 'starfighter.glb',
  awing: 'awing.glb',
  ywing: 'ywing.glb',
  uwing: 'uwing.glb',
  bwing: 'bwing.glb',
  ewing: 'ewing.glb',
  yt1300: 'falcon.glb',
  arc170: 'arc170.glb',
  vwing: 'vwing.glb',
  xwing_t70: 'starfighter.glb',
  ravenclaw: 'uwing.glb',
  z95: 'z95.glb',
  n1: 'n1.glb',
  delta7: 'delta7.glb',
  delta7b: 'delta7.glb',
  eta2_anakin: 'eta2_anakin.glb',
  eta2_obiwan: 'eta2_obiwan.glb',
  eta2_ahsoka: 'eta2_obiwan.glb',
  eta2_mace: 'eta2_anakin.glb',
  eta2_mustafar: 'eta2_obiwan.glb',
  eta2_utapau: 'eta2_obiwan.glb',
  eta2_yoda: 'eta2_anakin.glb',
  tie_fighter: 'tie_interceptor.glb',
  tie_interceptor: 'tie_interceptor.glb',
  tie_bomber: 'tie_bomber.glb',
  tie_phantom: 'tie_phantom.glb',
  tie_defender: 'tie_interceptor.glb',
  tie_avenger: 'tie_interceptor.glb',
  nantex: 'nantex.glb',
  cis_shuttle: 'cis_shuttle.glb',
  lambda: 'lambda.glb',
  firespray: 'firespray.glb',
  cloud_car: 'cloud_car.glb',
  snowspeeder: 'snowspeeder.glb',
  v19: 'v19.glb',
};

let _flareTex: THREE.CanvasTexture | null = null;
function getEngineFlareTex(): THREE.CanvasTexture {
  if (_flareTex) return _flareTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.20, 'rgba(255,245,252,0.95)');
  g.addColorStop(0.50, 'rgba(180,220,255,0.38)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  _flareTex = t;
  return t;
}

let _turbineDiscTex: THREE.CanvasTexture | null = null;
/** Battlefront-style segmented Star Wars fusial turbine core disc (searing white plasma hub + 16 radial stator vanes). */
function getTurbineCoreTex(): THREE.CanvasTexture {
  if (_turbineDiscTex) return _turbineDiscTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);

  // Outer segmented plasma stator ring (white center handled separately by tHub so outer ring stays richly saturated!)
  const rg = ctx.createRadialGradient(64, 64, 14, 64, 64, 62);
  rg.addColorStop(0.0, 'rgba(255,255,255,0.45)');
  rg.addColorStop(0.32, 'rgba(255,255,255,1.0)');
  rg.addColorStop(0.74, 'rgba(255,255,255,0.96)');
  rg.addColorStop(0.90, 'rgba(255,255,255,0.42)');
  rg.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, 128, 128);

  // Carve 16 crisp radial turbine stator vane notches between r=22..56 (iconic Battlefront X-Wing / ARC-170 nozzle pattern!)
  ctx.save();
  ctx.translate(64, 64);
  ctx.globalCompositeOperation = 'destination-out';
  ctx.strokeStyle = 'rgba(0,0,0,0.82)';
  ctx.lineWidth = 3.0;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 21, Math.sin(a) * 21);
    ctx.lineTo(Math.cos(a) * 56, Math.sin(a) * 56);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, 0, 22.0, 0, Math.PI * 2);
  ctx.lineWidth = 2.6;
  ctx.stroke();
  ctx.restore();

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  _turbineDiscTex = t;
  return t;
}

let _plumeFadeTex: THREE.CanvasTexture | null = null;
/** Smooth longitudinal nozzle-to-tip alpha fade texture so engine exhaust wakes never look like hard triangle cones. */
function getPlumeFadeTex(): THREE.CanvasTexture {
  if (_plumeFadeTex) return _plumeFadeTex;
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 32, 128);
  // Three.js ConeGeometry maps uv.y = 0 at open base (nozzle) -> canvas y = 128, and uv.y = 1 at tip -> canvas y = 0
  const lg = ctx.createLinearGradient(0, 128, 0, 0);
  lg.addColorStop(0.0, 'rgba(255,255,255,0.92)');
  lg.addColorStop(0.22, 'rgba(255,255,255,0.52)');
  lg.addColorStop(0.55, 'rgba(255,255,255,0.16)');
  lg.addColorStop(0.85, 'rgba(255,255,255,0.03)');
  lg.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = lg;
  ctx.fillRect(0, 0, 32, 128);
  const t = new THREE.CanvasTexture(c);
  _plumeFadeTex = t;
  return t;
}

let _horizontalBarTex: THREE.CanvasTexture | null = null;
/** Soft rounded-stadium horizontal plasma bar texture for Lambda Shuttle wide sublight bays. */
function getHorizontalBarTex(): THREE.CanvasTexture {
  if (_horizontalBarTex) return _horizontalBarTex;
  const w = 128;
  const h = 32;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  // Stadium SDF in normalized pixel space: inner segment from x = 22..106 at y = 15.5, radius = 12.5
  const x0 = 22;
  const x1 = w - 22;
  const cy = (h - 1) * 0.5;
  const rad = 12.5;
  for (let py = 0; py < h; py++) {
    const dy = py - cy;
    for (let px = 0; px < w; px++) {
      const clampedX = Math.max(x0, Math.min(x1, px));
      const dx = px - clampedX;
      const dist = Math.hypot(dx, dy) / rad;
      const falloff = Math.max(0, 1 - dist);
      const a = Math.pow(falloff, 1.35);
      const core = Math.pow(falloff, 2.6);
      const idx = (py * w + px) * 4;
      const v = Math.round(Math.min(255, (0.72 * a + 0.28 * core) * 255));
      d[idx] = 255;
      d[idx + 1] = 255;
      d[idx + 2] = 255;
      d[idx + 3] = v;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  _horizontalBarTex = t;
  return t;
}

// ============================================================================
// Frostbite / Battlefront 2015 Tiled Aztec Hull Micro-Detail & Mobile Lambert Tier
// ============================================================================

let _aztecDetailTex: THREE.DataTexture | null = null;
let _brushedMetalTex: THREE.DataTexture | null = null;
const _aztecDetailStrength = { value: 0.0 };
const _shipMetalStrength = { value: 1.0 };
let _emergencyPhongFallback = false;
const _origMeshMaterials = new WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>();
const _mobilePhongMap = new WeakMap<THREE.MeshStandardMaterial, THREE.MeshPhongMaterial>();
const _phongToStdMap = new WeakMap<THREE.MeshPhongMaterial, THREE.MeshStandardMaterial>();
const _capAztecScaleMap = new WeakMap<THREE.MeshStandardMaterial, number>();
const _aztecHookedMats = new WeakSet<THREE.Material>();
const _shipMetalHookedMats = new WeakSet<THREE.Material>();
const _skipTierObjects = new WeakSet<THREE.Object3D>();
const _skipTierMaterials = new WeakSet<THREE.Material>();
const _downscaledMaxDim = new WeakMap<THREE.Texture, number>();

export function protectCustomShaderMaterial<T extends THREE.Material>(mat: T): T {
  _skipTierMaterials.add(mat);
  return mat;
}

export function protectCustomShaderObject<T extends THREE.Object3D>(obj: T): T {
  obj.traverse((o) => _skipTierObjects.add(o));
  return obj;
}

function isMaterialTierEligible(mt: THREE.Material | null | undefined): mt is THREE.MeshStandardMaterial {
  if (!mt || typeof mt !== 'object' || !(mt as THREE.MeshStandardMaterial).isMeshStandardMaterial) return false;
  if (_skipTierMaterials.has(mt)) return false;
  const hasCustomShader =
    !_aztecHookedMats.has(mt) &&
    !_shipMetalHookedMats.has(mt) &&
    typeof mt.onBeforeCompile === 'function' &&
    mt.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile;
  if (hasCustomShader) return false;
  return true;
}

/**
 * Seamless 512x512 procedural Star Wars Aztec armor-plate & micro-greeble detail map:
 * - R: Aztec plate reflectance/roughness variation (alternating matte weathered plates & glinting alloy tiles)
 * - G: Beveled armor panel seam & rivet cavity occlusion (0.35 in deep panel seams -> 1.0 on plate faces)
 * - B/A: Reserved micro-grain
 */
function getAztecDetailTexture(): THREE.DataTexture {
  if (_aztecDetailTex) return _aztecDetailTex;
  const N = 512;
  const data = new Uint8Array(N * N * 4);

  const hash2 = (ix: number, iy: number, seed: number): number => {
    const x = ((ix % N) + N) % N;
    const y = ((iy % N) + N) % N;
    let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
    h = ((h ^ (h >>> 13)) * 1274126177) | 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      // Tier 1: Macro rectangular Star Wars hull armor plates (16x16 grid with staggered row offsets)
      const row1 = (y >> 5) & 15;
      const xShift1 = (x + (row1 & 1) * 16) & (N - 1);
      const col1 = (xShift1 >> 5) & 15;
      const h1 = hash2(col1, row1, 11);
      const lx1 = xShift1 & 31;
      const ly1 = y & 31;
      const seam1 = lx1 === 0 || ly1 === 0 || lx1 === 31 || ly1 === 31;

      // Tier 2: Sub-divided Aztec L/T greeble sub-plates inside ~62% of macro plates (32x32 / 64x64)
      const subSplit = h1 > 0.36;
      const subShift = subSplit && h1 > 0.68 ? 8 : 0;
      const xShift2 = (x + subShift) & (N - 1);
      const col2 = (xShift2 >> 4) & 31;
      const row2 = (y >> 4) & 31;
      const h2 = hash2(col2, row2, 37);
      const lx2 = xShift2 & 15;
      const ly2 = y & 15;
      const seam2 = subSplit && (lx2 === 0 || ly2 === 0);

      // Tier 3: Fine technical access hatches & micro-rivet trenches inside ~35% of sub-plates
      const fineSplit = h2 > 0.64;
      const col3 = (x >> 3) & 63;
      const row3 = (y >> 3) & 63;
      const h3 = hash2(col3, row3, 73);
      const lx3 = x & 7;
      const ly3 = y & 7;
      const seam3 = fineSplit && (lx3 === 0 || ly3 === 0);

      // Subtle brushed durasteel micro-grain
      const grain = hash2(x, y, 109) * 0.04 - 0.02;

      // Full-range ILM studio-model hull plate tones (bright alloy plates, mid battleship grey, weathered slate, and recessed vent bays)
      const recessedBay = subSplit && h2 < 0.16 && lx2 >= 2 && lx2 <= 13 && ly2 >= 2 && ly2 <= 13;
      let plateTone =
        0.66 +
        (h1 - 0.5) * 0.44 +
        (subSplit ? (h2 - 0.5) * 0.30 : 0) +
        (fineSplit ? (h3 - 0.5) * 0.18 : 0) +
        grain;
      if (recessedBay) plateTone -= 0.24;
      plateTone = Math.max(0.22, Math.min(1.0, plateTone));

      // Beveled ILM armor panel seams & recessed technical vents (2-px beveled profile survives trilinear mipmapping cleanly!)
      let cavity = 1.0;
      if (seam1) cavity = 0.50;
      else if (lx1 === 1 || ly1 === 1 || lx1 === 30 || ly1 === 30) cavity = 0.82;
      else if (seam2) cavity = 0.64;
      else if (subSplit && (lx2 === 1 || ly2 === 1)) cavity = 0.88;
      else if (seam3) cavity = 0.76;

      if (recessedBay && (lx2 === 2 || lx2 === 13 || ly2 === 2 || ly2 === 13)) {
        cavity = Math.min(cavity, 0.56);
      } else if (!seam1 && (lx1 === 3 || lx1 === 28) && (ly1 === 3 || ly1 === 28) && h1 > 0.48) {
        cavity = Math.min(cavity, 0.68);
      }

      const idx = (y * N + x) * 4;
      data[idx] = Math.round(plateTone * 255);
      data[idx + 1] = Math.round(cavity * 255);
      data[idx + 2] = Math.round((0.5 + grain * 4) * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  _aztecDetailTex = tex;
  return tex;
}

/**
 * Seamless 512x512 procedural brushed aerospace durasteel / rolled-aluminum micro-detail map:
 * - R: Anisotropic longitudinal brushed-metal grain (stretched along airflow axis)
 * - G: Micro-burnish & fine alloy wear variation (breaks up uniform CG roughness)
 * - B: Subtle machined micro-height field for close-range metallic normal bite
 */
function getBrushedMetalDetailTexture(): THREE.DataTexture {
  if (_brushedMetalTex) return _brushedMetalTex;
  const N = 512;
  const data = new Uint8Array(N * N * 4);

  const hash2 = (ix: number, iy: number, seed: number): number => {
    const x = ((ix % N) + N) % N;
    const y = ((iy % N) + N) % N;
    let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
    h = ((h ^ (h >>> 13)) * 1274126177) | 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };

  const bilerpNoise = (fx: number, fy: number, period: number, seed: number): number => {
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const ux = tx * tx * (3 - 2 * tx);
    const uy = ty * ty * (3 - 2 * ty);
    const i0 = ((x0 % period) + period) % period;
    const i1 = (i0 + 1) % period;
    const j0 = ((y0 % period) + period) % period;
    const j1 = (j0 + 1) % period;
    const a = hash2(i0, j0, seed);
    const b = hash2(i1, j0, seed);
    const c = hash2(i0, j1, seed);
    const d = hash2(i1, j1, seed);
    return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
  };

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      // Smooth longitudinal brushed aluminum streaks (zero per-pixel hash noise so specular reflections stay liquid-smooth!)
      const streak1 = bilerpNoise((x / N) * 96, (y / N) * 10, 96, 17);
      const streak2 = bilerpNoise((x / N) * 192, (y / N) * 20, 192, 43);
      const crossLap = bilerpNoise((x / N) * 16, (y / N) * 64, 64, 71);
      const brush = Math.max(0, Math.min(1, 0.5 + (streak1 - 0.5) * 0.48 + (streak2 - 0.5) * 0.28 + (crossLap - 0.5) * 0.14));

      // Medium-scale rolled-sheet sheen patches (subtle hand-worked aircraft skin variation)
      const patchA = bilerpNoise((x / N) * 8, (y / N) * 8, 8, 97);
      const patchB = bilerpNoise((x / N) * 20, (y / N) * 20, 20, 131);
      const sheen = Math.max(0, Math.min(1, 0.5 + (patchA - 0.5) * 0.52 + (patchB - 0.5) * 0.30));
      const heightVal = Math.max(0, Math.min(1, brush * 0.58 + sheen * 0.42));

      const o = (y * N + x) * 4;
      data[o] = Math.round(brush * 255);
      data[o + 1] = Math.round(sheen * 255);
      data[o + 2] = Math.round(heightVal * 255);
      data[o + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  _brushedMetalTex = tex;
  return tex;
}

/**
 * Upgrade starfighter, freighter, walker, and cockpit PBR materials out of the legacy GLB
 * plastic zone (metalness ~0.28, flat roughness ~0.70) into authentic weathered Star Wars aerospace metal:
 * - High conductor metalness on bare alloy/chrome/engines (0.80..0.97) and metallic aircraft skin under paint (0.54..0.74)
 * - Expanded microfacet roughness contrast (0.14..0.46 across metal plates vs 0.72+ in carbon blast soot)
 * - Triplanar longitudinal brushed-durasteel micro-grain & geometric bevel edge burnishing
 * - Anodized gunmetal F0 floor on dark TIE solar grilles & dual-lobe grazing metallic Fresnel luster
 */
export type ShipMetalProfile = 'weathered' | 'alloy' | 'chrome' | 'anodized' | 'jedi_pbr';
export type CockpitCanopyStyle = 'bubble_hoop' | 'trapezoid' | 'tie_octagonal';

export function getCockpitCanopyStyle(variant: ShipVariant): CockpitCanopyStyle {
  if (variant.startsWith('tie_')) return 'tie_octagonal';
  if (
    variant === 'awing' ||
    variant === 'vwing' ||
    variant === 'n1' ||
    variant === 'delta7' ||
    variant === 'delta7b' ||
    variant === 'cloud_car' ||
    variant === 'nantex' ||
    variant.startsWith('eta2_')
  ) {
    return 'bubble_hoop';
  }
  return 'trapezoid';
}

const COCKPIT_LIGHT_UNIFORMS = {
  uCkSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.52) },
  uCkSunCol: { value: new THREE.Color(0xfff1dc) },
  uCkSkyCol: { value: new THREE.Color(0x7cb8ea) },
  uCkDashCol: { value: new THREE.Color(0x78ccff) },
  uCkMuzzleCol: { value: new THREE.Color(0x48ff70) },
  uCkMuzzleInt: { value: 0.0 },
  uCkTime: { value: 0.0 },
  uCkWorldToLocal: { value: new THREE.Matrix4() },
};
const _ckInvQuat = new THREE.Quaternion();
const _ckRootQuat = new THREE.Quaternion();

/** Zero-alloc per-frame sync for curved cockpit canopy glass reflections and moving strut shadows. */
export function syncCockpitShaderLighting(
  sunDirWorld: THREE.Vector3,
  cockpitRoot: THREE.Object3D,
  sunCol: THREE.Color,
  skyCol: THREE.Color,
  dashHex: number,
  muzzleHex: number,
  muzzleIntensity: number,
  timeSec: number,
): void {
  cockpitRoot.getWorldQuaternion(_ckRootQuat);
  _ckInvQuat.copy(_ckRootQuat).invert();
  COCKPIT_LIGHT_UNIFORMS.uCkSunDir.value.copy(sunDirWorld).applyQuaternion(_ckInvQuat);
  if (COCKPIT_LIGHT_UNIFORMS.uCkSunDir.value.lengthSq() < 1e-6) {
    COCKPIT_LIGHT_UNIFORMS.uCkSunDir.value.set(0.45, 0.72, 0.52);
  }
  COCKPIT_LIGHT_UNIFORMS.uCkSunDir.value.normalize();
  COCKPIT_LIGHT_UNIFORMS.uCkWorldToLocal.value.copy(cockpitRoot.matrixWorld).invert();
  COCKPIT_LIGHT_UNIFORMS.uCkSunCol.value.copy(sunCol);
  COCKPIT_LIGHT_UNIFORMS.uCkSkyCol.value.copy(skyCol);
  COCKPIT_LIGHT_UNIFORMS.uCkDashCol.value.setHex(dashHex);
  COCKPIT_LIGHT_UNIFORMS.uCkMuzzleCol.value.setHex(muzzleHex);
  COCKPIT_LIGHT_UNIFORMS.uCkMuzzleInt.value = muzzleIntensity;
  COCKPIT_LIGHT_UNIFORMS.uCkTime.value = timeSec;
}

const COCKPIT_GLASS_STRUT_GLSL = /* glsl */ `
float eo42SampleCanopyStrutLight(vec3 armPos, vec3 sunDir, const int ckStyle) {
  vec3 ellRad = vec3(0.48, 0.45, 0.96);
  vec3 ellCtr = vec3(0.0, -0.05, 0.16);
  vec3 p0 = (armPos - ellCtr) / ellRad;
  float rSq = dot(p0, p0);
  if (rSq > 1.75) return 1.0;
  vec3 d0 = normalize(sunDir / ellRad);
  float bb = dot(p0, d0);
  float cc = rSq - 1.0;
  float disc = max(bb * bb - cc, 0.0);
  float tHit = max(-bb + sqrt(disc), 0.0);
  vec3 hitU = p0 + d0 * tHit;
  vec3 hitL = hitU * ellRad + ellCtr;
  float clearVal = 1.0;
  if (ckStyle == 0) {
    float hoopMask = smoothstep(0.024, 0.074, abs(hitL.z - 0.14));
    float railX = 0.30 - 0.12 * clamp(hitL.z, -0.20, 1.15);
    float ribMask = smoothstep(0.022, 0.058, abs(abs(hitL.x) - railX));
    float sillMask = smoothstep(-0.14, 0.03, hitL.y);
    clearVal = sillMask * mix(0.22, 1.0, hoopMask * ribMask);
  } else if (ckStyle == 1) {
    float pillarX = 0.32 - 0.15 * clamp(hitL.z, 0.0, 1.15);
    float pillarMask = smoothstep(0.026, 0.068, abs(abs(hitL.x) - pillarX));
    float headerMask = smoothstep(0.028, 0.072, abs(hitL.z - 0.44));
    float spineMask = smoothstep(0.020, 0.052, abs(hitL.x) + step(0.34, hitL.z));
    float sillMask = smoothstep(-0.14, 0.03, hitL.y);
    clearVal = sillMask * mix(0.20, 1.0, pillarMask * headerMask * spineMask);
  } else {
    vec2 txy = hitL.xy / max(0.32, hitL.z + 0.24);
    float tr = length(txy);
    float inFwdPort = smoothstep(-0.12, 0.22, hitU.z);
    float rimPort = 1.0 - smoothstep(0.46, 0.64, tr);
    float innerRing = smoothstep(0.016, 0.052, abs(tr - 0.21));
    float angSpoke = abs(sin(atan(txy.y, txy.x) * 4.0));
    float spokeGap = smoothstep(0.14, 0.34, angSpoke + smoothstep(0.24, 0.03, tr) * 0.46);
    clearVal = inFwdPort * rimPort * mix(0.22, 1.0, innerRing * spokeGap);
  }
  float tubWeight = 1.0 - smoothstep(0.88, 1.32, sqrt(rSq));
  return mix(1.0, clearVal, tubWeight);
}
`;

function createCurvedCanopyGlassMaterial(
  name: string,
  style: CockpitCanopyStyle,
  tintHex = 0x7cb8ea,
): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    name,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: {
      uTint: { value: new THREE.Color(tintHex) },
      uStyle: { value: style === 'bubble_hoop' ? 0.0 : style === 'trapezoid' ? 1.0 : 2.0 },
      uCkSunDir: COCKPIT_LIGHT_UNIFORMS.uCkSunDir,
      uCkSunCol: COCKPIT_LIGHT_UNIFORMS.uCkSunCol,
      uCkSkyCol: COCKPIT_LIGHT_UNIFORMS.uCkSkyCol,
      uCkDashCol: COCKPIT_LIGHT_UNIFORMS.uCkDashCol,
      uCkMuzzleCol: COCKPIT_LIGHT_UNIFORMS.uCkMuzzleCol,
      uCkMuzzleInt: COCKPIT_LIGHT_UNIFORMS.uCkMuzzleInt,
      uCkTime: COCKPIT_LIGHT_UNIFORMS.uCkTime,
      uCkWorldToLocal: COCKPIT_LIGHT_UNIFORMS.uCkWorldToLocal,
    },
    vertexShader: /* glsl */ `
      uniform mat4 uCkWorldToLocal;
      varying vec3 vCkPos;
      varying vec3 vCkNorm;
      varying vec3 vCkView;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        mat3 inv3 = mat3(uCkWorldToLocal[0].xyz, uCkWorldToLocal[1].xyz, uCkWorldToLocal[2].xyz);
        mat3 mod3 = mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz);
        vCkPos = (uCkWorldToLocal * worldPos).xyz;
        vCkNorm = normalize(inv3 * (mod3 * normal));
        vec3 camLoc = (uCkWorldToLocal * vec4(cameraPosition, 1.0)).xyz;
        vec3 vd = camLoc - vCkPos;
        vCkView = length(vd) > 1e-4 ? normalize(vd) : vec3(0.0, 0.0, -1.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTint;
      uniform float uStyle;
      uniform vec3 uCkSunDir;
      uniform vec3 uCkSunCol;
      uniform vec3 uCkSkyCol;
      uniform vec3 uCkDashCol;
      uniform vec3 uCkMuzzleCol;
      uniform float uCkMuzzleInt;
      varying vec3 vCkPos;
      varying vec3 vCkNorm;
      varying vec3 vCkView;
      void main() {
        vec3 N = normalize(vCkNorm);
        vec3 V = normalize(vCkView);
        vec3 Nf = dot(N, V) >= 0.0 ? N : -N;
        float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
        vec3 R = reflect(-V, Nf);
        vec3 L = normalize(uCkSunDir);
        float sunAbove = smoothstep(-0.30, 0.16, L.y);

        float fres = pow(1.0 - ndv, 2.55);
        float fwdProj = length(vCkPos.xy / max(0.32, abs(vCkPos.z) + 0.30));
        float reticleClear = mix(0.28, 1.0, smoothstep(0.10, 0.44, fwdProj));

        // Curved sky & horizon gradient sweeping across curved bubble/arch canopy panes
        float skyGrad = smoothstep(-0.35, 0.58, R.y);
        float curveSweep = 0.72 + 0.28 * sin(vCkPos.x * 6.4 - vCkPos.z * 2.8 + R.x * 2.2);
        vec3 skyRefl = mix(uCkSkyCol * 0.22 + vec3(0.04, 0.06, 0.09), uCkSkyCol * 1.18, skyGrad) * curveSweep;

        // Curved sun highlight core + tangential aerospace curvature caustic flare
        float sunAlign = max(dot(R, L), 0.0);
        float tightGlint = pow(sunAlign, 46.0) * 0.92;
        float curveStreak = pow(sunAlign, 8.0) * 0.34 * (uStyle < 0.5 ? 1.30 : 1.0);
        vec3 sunRefl = uCkSunCol * (tightGlint + curveStreak) * (0.32 + 0.68 * fres) * sunAbove;

        // Subtle curved dashboard & instrument gauge ghost reflection on inner glass curve
        float dashBand = smoothstep(0.30, -0.18, vCkPos.y) * smoothstep(-0.20, 0.46, vCkPos.z);
        float gaugeBars = 0.52 + 0.48 * sin(vCkPos.x * 28.0) * cos(vCkPos.y * 22.0 + vCkPos.z * 11.0);
        vec3 dashGhost = uCkDashCol * (0.14 * dashBand * (0.32 + 0.68 * fres) * gaugeBars);

        // Live laser bolt muzzle flash shimmer across forward glass
        vec3 muzzleRefl = uCkMuzzleCol * (uCkMuzzleInt * (0.16 + 0.54 * fres) * smoothstep(-0.25, 0.75, vCkPos.z));

        // Optional perimeter bevel gleam for TIE octagonal viewport glass
        float edgeBevel = uStyle > 1.5 ? smoothstep(0.28, 0.47, length(vCkPos.xy)) * 0.26 : 0.0;

        vec3 col = uTint * (0.14 + 0.38 * fres + edgeBevel) + skyRefl * (0.16 + 0.58 * fres) + sunRefl + dashGhost + muzzleRefl;
        float alpha = clamp((0.032 + fres * 0.19 + (tightGlint * 0.34 + curveStreak * 0.24) * sunAbove + edgeBevel * 0.45 + uCkMuzzleInt * 0.14) * reticleClear, 0.018, 0.42);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  _skipTierMaterials.add(mat);
  return mat;
}

function enhanceGlbCockpitGlassMaterial(sm: THREE.MeshStandardMaterial, style: CockpitCanopyStyle): void {
  _skipTierMaterials.add(sm);
  sm.transparent = true;
  sm.depthWrite = false;
  sm.side = THREE.DoubleSide;
  sm.roughness = 0.05;
  sm.metalness = 0.16;
  sm.envMapIntensity = 2.05;
  const styleVal = style === 'bubble_hoop' ? 0.0 : style === 'trapezoid' ? 1.0 : 2.0;
  sm.customProgramCacheKey = () => `eo42-ck-glb-glass-v1-${style}`;
  sm.onBeforeCompile = (shader) => {
    shader.uniforms.uCkStyle = { value: styleVal };
    shader.uniforms.uCkSunDir = COCKPIT_LIGHT_UNIFORMS.uCkSunDir;
    shader.uniforms.uCkSunCol = COCKPIT_LIGHT_UNIFORMS.uCkSunCol;
    shader.uniforms.uCkSkyCol = COCKPIT_LIGHT_UNIFORMS.uCkSkyCol;
    shader.uniforms.uCkDashCol = COCKPIT_LIGHT_UNIFORMS.uCkDashCol;
    shader.uniforms.uCkMuzzleCol = COCKPIT_LIGHT_UNIFORMS.uCkMuzzleCol;
    shader.uniforms.uCkMuzzleInt = COCKPIT_LIGHT_UNIFORMS.uCkMuzzleInt;
    shader.uniforms.uCkWorldToLocal = COCKPIT_LIGHT_UNIFORMS.uCkWorldToLocal;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform mat4 uCkWorldToLocal;
        varying vec3 vCkGlbPos;
        varying vec3 vCkGlbNorm;
        varying vec3 vCkGlbView;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 eo42GlbW = modelMatrix * vec4(transformed, 1.0);
        mat3 eo42GlbInv3 = mat3(uCkWorldToLocal[0].xyz, uCkWorldToLocal[1].xyz, uCkWorldToLocal[2].xyz);
        mat3 eo42GlbMod3 = mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz);
        vCkGlbPos = (uCkWorldToLocal * eo42GlbW).xyz;
        vCkGlbNorm = normalize(eo42GlbInv3 * (eo42GlbMod3 * normal));
        vec3 eo42GlbCamLoc = (uCkWorldToLocal * vec4(cameraPosition, 1.0)).xyz;
        vec3 eo42GlbVd = eo42GlbCamLoc - vCkGlbPos;
        vCkGlbView = length(eo42GlbVd) > 1e-4 ? normalize(eo42GlbVd) : vec3(0.0, 0.0, -1.0);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uCkStyle;
        uniform vec3 uCkSunDir;
        uniform vec3 uCkSunCol;
        uniform vec3 uCkSkyCol;
        uniform vec3 uCkDashCol;
        uniform vec3 uCkMuzzleCol;
        uniform float uCkMuzzleInt;
        varying vec3 vCkGlbPos;
        varying vec3 vCkGlbNorm;
        varying vec3 vCkGlbView;`,
      )
      .replace(
        '#include <dithering_fragment>',
        `vec3 gN = normalize(vCkGlbNorm);
        vec3 gV = normalize(vCkGlbView);
        vec3 gNf = dot(gN, gV) >= 0.0 ? gN : -gN;
        float gNdv = clamp(abs(dot(gN, gV)), 0.0, 1.0);
        vec3 gR = reflect(-gV, gNf);
        vec3 gL = normalize(uCkSunDir);
        float gSunUp = smoothstep(-0.30, 0.16, gL.y);
        float gFres = pow(1.0 - gNdv, 2.5);
        float gFwdProj = length(vCkGlbPos.xy / max(0.32, abs(vCkGlbPos.z) + 0.30));
        float gClear = mix(0.28, 1.0, smoothstep(0.10, 0.44, gFwdProj));
        float gSunAlign = max(dot(gR, gL), 0.0);
        float gStreak = (pow(gSunAlign, 44.0) * 0.85 + pow(gSunAlign, 8.0) * 0.30 * (uCkStyle < 0.5 ? 1.25 : 1.0)) * gSunUp;
        float gDashBand = smoothstep(0.30, -0.18, vCkGlbPos.y) * smoothstep(-0.20, 0.46, vCkGlbPos.z);
        float gGauges = 0.55 + 0.45 * sin(vCkGlbPos.x * 26.0) * cos(vCkGlbPos.y * 22.0 + vCkGlbPos.z * 10.0);
        vec3 gAdd = uCkSkyCol * (0.14 + 0.44 * gFres) * smoothstep(-0.35, 0.55, gR.y)
          + uCkSunCol * gStreak * (0.35 + 0.65 * gFres)
          + uCkDashCol * (0.12 * gDashBand * (0.35 + 0.65 * gFres) * gGauges)
          + uCkMuzzleCol * (uCkMuzzleInt * (0.15 + 0.48 * gFres));
        gl_FragColor.rgb += gAdd * gClear;
        gl_FragColor.a = clamp(max(gl_FragColor.a * 0.65, (0.04 + gFres * 0.18 + gStreak * 0.25 + uCkMuzzleInt * 0.12) * gClear), 0.03, 0.44);
        #include <dithering_fragment>`,
      );
  };
  sm.needsUpdate = true;
}

/**
 * Film-grade curved smoked aerospace canopy glass for exterior Jedi Interceptors & Starfighters:
 * deep smoked obsidian slate tint with crisp dielectric Schlick Fresnel clearcoat sheen,
 * bright curved overhead hangar/sunlight specular strips, and transparent head-on cockpit view.
 */
function enhanceExteriorCanopyGlassMaterial(sm: THREE.MeshStandardMaterial): void {
  _skipTierMaterials.add(sm);
  sm.color.setRGB(0.032, 0.050, 0.076);
  sm.roughness = 0.035;
  sm.metalness = 0.14;
  sm.transparent = true;
  sm.opacity = 0.70;
  sm.depthWrite = false;
  sm.side = THREE.FrontSide;
  sm.envMapIntensity = 3.2;
  sm.customProgramCacheKey = () => 'eo42-jedi-ext-glass-v1';
  sm.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGlassWorldPos;
        varying vec3 vGlassWorldNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 eo42GlassW = modelMatrix * vec4(transformed, 1.0);
        mat3 eo42GlassM3 = mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz);
        vGlassWorldPos = eo42GlassW.xyz;
        vGlassWorldNorm = normalize(eo42GlassM3 * normal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGlassWorldPos;
        varying vec3 vGlassWorldNorm;`,
      )
      .replace(
        '#include <dithering_fragment>',
        `{
          vec3 gWPos = vGlassWorldPos;
          vec3 gV = normalize(cameraPosition - gWPos);
          vec3 gN = normalize(vGlassWorldNorm);
          vec3 gNf = dot(gN, gV) >= 0.0 ? gN : -gN;
          float gNdv = clamp(abs(dot(gN, gV)), 0.0, 1.0);
          vec3 gR = reflect(-gV, gNf);

          // Dielectric clearcoat Schlick Fresnel (low head-on opacity, mirror-gloss grazing curves)
          float gFres = 0.06 + 0.94 * pow(1.0 - gNdv, 3.6);

          // Curved overhead hangar / sky light-strip reflection across canopy bubble
          float gOverheadBand = smoothstep(0.18, 0.78, gR.y) * (0.65 + 0.35 * smoothstep(0.25, 0.85, abs(sin(gR.x * 3.2 + gR.z * 2.1))));
          vec3 gStripCol = vec3(0.86, 0.93, 1.0) * (gOverheadBand * (0.14 + 0.56 * gFres));

          // Razor-sharp curved crown specular flare + aerospace clearcoat sweep
          vec3 gKeyDir = normalize(vec3(0.45, 0.78, 0.42));
          vec3 gH = normalize(gKeyDir + gV);
          float gHdn = max(dot(gNf, gH), 0.0);
          float gSpecTight = pow(gHdn, 160.0) * 1.15;
          float gSpecBroad = pow(gHdn, 22.0) * 0.24;
          vec3 gSpecCol = vec3(1.0, 0.98, 0.94) * (gSpecTight + gSpecBroad) * (0.45 + 0.55 * gFres);

          // Cool cyan-silver horizon rim reflection on curved side panes
          float gHorizonRim = pow(1.0 - abs(gR.y), 3.0) * 0.16 * (0.30 + 0.70 * gFres);
          vec3 gRimCol = vec3(0.55, 0.78, 1.0) * gHorizonRim;

          gl_FragColor.rgb += gStripCol + gSpecCol + gRimCol;
          gl_FragColor.a = clamp(0.46 + gFres * 0.48 + gSpecTight * 0.35 + gOverheadBand * gFres * 0.22, 0.44, 0.95);
        }
        #include <dithering_fragment>`,
      );
  };
  sm.needsUpdate = true;
}

export function attachStarshipMetalShader(
  sm: THREE.MeshStandardMaterial,
  objGrainScale: number,
  profileOrChrome: ShipMetalProfile | boolean = 'weathered',
  cockpitCanopyStyle?: CockpitCanopyStyle,
): void {
  if (!isMaterialTierEligible(sm) || sm.transparent || sm.blending === THREE.AdditiveBlending || _shipMetalHookedMats.has(sm)) {
    return;
  }
  const lowerName = (sm.name || '').toLowerCase();
  if (lowerName.includes('glow') || lowerName.includes('hud') || lowerName.includes('glass') || lowerName.includes('trans')) {
    return;
  }
  _shipMetalHookedMats.add(sm);
  const profile: ShipMetalProfile =
    typeof profileOrChrome === 'boolean' ? (profileOrChrome ? 'chrome' : 'alloy') : profileOrChrome;
  const isChromeCraft = profile === 'chrome';
  const isJediPbr = profile === 'jedi_pbr';
  // uRoughProfile: 0.0 = Republic satin alloy (ARC-170) / Naboo chrome (N-1) / Jedi PBR, 1.0 = Crisp rough weathered Rebel armor (X-Wing), 0.55 = Imperial cold satin steel
  const roughProfileVal = profile === 'weathered' ? 1.0 : profile === 'anodized' ? 0.55 : 0.0;
  const grainScaleUniform = { value: objGrainScale };
  const chromeFlagUniform = { value: isChromeCraft ? 1.0 : 0.0 };
  const jediPbrUniform = { value: isJediPbr ? 1.0 : 0.0 };
  const roughProfileUniform = { value: roughProfileVal };
  const ckStyleId = cockpitCanopyStyle === 'bubble_hoop' ? 0 : cockpitCanopyStyle === 'trapezoid' ? 1 : cockpitCanopyStyle === 'tie_octagonal' ? 2 : -1;
  const keyStr = `${objGrainScale.toFixed(3)}-${profile}${cockpitCanopyStyle ? `-ck-${cockpitCanopyStyle}` : ''}`;

  sm.customProgramCacheKey = () => `eo42-starship-metal-pbr-v6-${keyStr}`;
  sm.onBeforeCompile = (shader) => {
    shader.uniforms.uBrushMetalTex = { value: getBrushedMetalDetailTexture() };
    shader.uniforms.uMetalGrainScale = grainScaleUniform;
    shader.uniforms.uShipMetalStrength = _shipMetalStrength;
    shader.uniforms.uIsChromeCraft = chromeFlagUniform;
    shader.uniforms.uIsJediPbr = jediPbrUniform;
    shader.uniforms.uRoughProfile = roughProfileUniform;
    if (cockpitCanopyStyle) {
      shader.uniforms.uCkSunDir = COCKPIT_LIGHT_UNIFORMS.uCkSunDir;
      shader.uniforms.uCkSunCol = COCKPIT_LIGHT_UNIFORMS.uCkSunCol;
      shader.uniforms.uCkSkyCol = COCKPIT_LIGHT_UNIFORMS.uCkSkyCol;
      shader.uniforms.uCkDashCol = COCKPIT_LIGHT_UNIFORMS.uCkDashCol;
      shader.uniforms.uCkMuzzleCol = COCKPIT_LIGHT_UNIFORMS.uCkMuzzleCol;
      shader.uniforms.uCkMuzzleInt = COCKPIT_LIGHT_UNIFORMS.uCkMuzzleInt;
      shader.uniforms.uCkWorldToLocal = COCKPIT_LIGHT_UNIFORMS.uCkWorldToLocal;
    }

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vMetalObjPos;
        varying vec3 vMetalObjNorm;${
          cockpitCanopyStyle
            ? `
        uniform mat4 uCkWorldToLocal;
        varying vec3 vCkArmPos;
        varying vec3 vCkArmNorm;
        varying vec3 vCkArmView;`
            : ''
        }`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vMetalObjPos = position;
        vMetalObjNorm = normal;${
          cockpitCanopyStyle
            ? `
        vec4 eo42CkW = modelMatrix * vec4(transformed, 1.0);
        mat3 eo42CkInv3 = mat3(uCkWorldToLocal[0].xyz, uCkWorldToLocal[1].xyz, uCkWorldToLocal[2].xyz);
        mat3 eo42CkMod3 = mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz);
        vCkArmPos = (uCkWorldToLocal * eo42CkW).xyz;
        vCkArmNorm = normalize(eo42CkInv3 * (eo42CkMod3 * normal));
        vec3 eo42CkCamLoc = (uCkWorldToLocal * vec4(cameraPosition, 1.0)).xyz;
        vec3 eo42CkVd = eo42CkCamLoc - vCkArmPos;
        vCkArmView = length(eo42CkVd) > 1e-4 ? normalize(eo42CkVd) : vec3(0.0, 0.0, -1.0);`
            : ''
        }`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uBrushMetalTex;
        uniform float uMetalGrainScale;
        uniform float uShipMetalStrength;
        uniform float uIsChromeCraft;
        uniform float uIsJediPbr;
        uniform float uRoughProfile;
        varying vec3 vMetalObjPos;
        varying vec3 vMetalObjNorm;${
          cockpitCanopyStyle
            ? `
        uniform vec3 uCkSunDir;
        uniform vec3 uCkSunCol;
        uniform vec3 uCkSkyCol;
        uniform vec3 uCkDashCol;
        uniform vec3 uCkMuzzleCol;
        uniform float uCkMuzzleInt;
        varying vec3 vCkArmPos;
        varying vec3 vCkArmNorm;
        varying vec3 vCkArmView;
        ${COCKPIT_GLASS_STRUT_GLSL}`
            : ''
        }

        vec3 sampleBrushedMetalTri(vec3 pIn, vec3 n) {
          vec3 p = vec3(pIn.x * 1.15, pIn.y * 1.15, pIn.z * 0.36);
          vec3 w = pow(abs(normalize(n + vec3(1e-5))), vec3(4.0));
          w /= max(w.x + w.y + w.z, 1e-4);
          vec3 tx = texture2D(uBrushMetalTex, p.zy).rgb;
          vec3 ty = texture2D(uBrushMetalTex, p.xz).rgb;
          vec3 tz = texture2D(uBrushMetalTex, p.xy).rgb;
          return tx * w.x + ty * w.y + tz * w.z;
        }`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        float eo42BrushFade = uShipMetalStrength * (1.0 - smoothstep(45.0, 160.0, length(vViewPosition)));
        vec3 eo42Brush = vec3(0.5);
        if (eo42BrushFade > 0.005) {
          eo42Brush = sampleBrushedMetalTri(vMetalObjPos * uMetalGrainScale, vMetalObjNorm);
        }
        float eo42Lum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        float eo42MaxC = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
        float eo42MinC = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
        float eo42Chroma = eo42MaxC - eo42MinC;
        float eo42Sat = eo42Chroma / max(eo42MaxC, 1e-4);
        float eo42ChromeMask = 0.0;

        if (uShipMetalStrength > 0.01 && uIsJediPbr > 0.5) {
          // Preserve authored Jedi PBR roughnessMap & metalnessMap; add crisp close-range triplanar anisotropic shimmer
          float cleanMetalFade = 1.0 - smoothstep(0.68, 0.85, roughnessFactor);
          float jediRoughDelta = ((eo42Brush.r - 0.5) * 0.036 + (eo42Brush.g - 0.5) * 0.028) * eo42BrushFade * cleanMetalFade;
          roughnessFactor = clamp(roughnessFactor + jediRoughDelta, 0.09, 0.90);
          diffuseColor.rgb *= 1.0 + (eo42Brush.r - 0.5) * 0.048 * eo42BrushFade;
        } else if (uShipMetalStrength > 0.01) {
          // Separate carbon blast-scorch / exhaust soot from painted military alloy & exposed bare mechanical steel
          float sootMask = smoothstep(0.74, 0.86, roughnessFactor) * (1.0 - smoothstep(0.05, 0.24, eo42Lum));
          float bareAlloy = clamp(
            smoothstep(0.32, 0.58, metalnessFactor) +
            (1.0 - smoothstep(0.04, 0.15, eo42Sat)) * smoothstep(0.16, 0.56, eo42Lum) * (1.0 - smoothstep(0.68, 0.86, eo42Lum)) * 0.52,
            0.0,
            1.0
          ) * (1.0 - sootMask);

          // Royal Naboo mirror chromium on neutral N-1 forward cowling & nacelles (handles underexposed 0.08..0.14 linear GLB chrome!)
          // while lifting N-1's dark-baked yellow tail into rich Episode I Royal Naboo Yellow metallic lacquer!
          eo42ChromeMask = uIsChromeCraft * (1.0 - smoothstep(0.08, 0.19, eo42Sat)) * smoothstep(0.025, 0.085, eo42Lum);
          float nabooYellowMask =
            uIsChromeCraft *
            smoothstep(0.18, 0.36, eo42Sat) *
            smoothstep(0.020, 0.065, eo42Lum) *
            step(diffuseColor.b * 1.25, diffuseColor.r);
          if (nabooYellowMask > 0.01) {
            vec3 liftedGold = clamp(diffuseColor.rgb * vec3(5.6, 4.7, 1.7), vec3(0.0), vec3(0.96, 0.68, 0.07));
            diffuseColor.rgb = mix(diffuseColor.rgb, liftedGold, nabooYellowMask * 0.90);
          }

          // Remap metallic response out of 0.28 plastic zone:
          // - uRoughProfile == 0.0 (ARC-170 / N-1): Republic satin alloy (0.62..0.88) & Royal Naboo mirror chrome (0.97)
          // - uRoughProfile == 1.0 (X-Wing / Falcon / Rebel fleet): Crisp, rough battle-worn matte-satin military paint (0.24..0.34)
          //   with contrasting machined dark-steel cannons, actuators, and R2 hardware (0.58..0.70)
          float alloyPaintedMetal = mix(0.66, 0.34, smoothstep(0.18, 0.56, eo42Sat));
          float alloyTargetMetal = mix(alloyPaintedMetal, 0.88, bareAlloy);

          float darkMachinedSteel =
            (1.0 - smoothstep(0.05, 0.16, eo42Sat)) *
            smoothstep(0.10, 0.18, eo42Lum) *
            (1.0 - smoothstep(0.32, 0.46, eo42Lum)) *
            (1.0 - sootMask);
          float weatheredPaintMetal = mix(0.28, 0.18, smoothstep(0.14, 0.50, eo42Sat));
          float weatheredTargetMetal = mix(weatheredPaintMetal, 0.64, darkMachinedSteel);

          float targetMetal = mix(alloyTargetMetal, weatheredTargetMetal, uRoughProfile);
          targetMetal = mix(targetMetal, 0.26, nabooYellowMask);
          targetMetal = mix(targetMetal, 0.18, sootMask);
          targetMetal = mix(targetMetal, 0.97, eo42ChromeMask);
          float darkAnodized = (1.0 - smoothstep(0.03, 0.13, eo42Lum)) * (1.0 - uIsChromeCraft);
          targetMetal = mix(targetMetal, mix(0.56, 0.44, uRoughProfile), darkAnodized * (1.0 - sootMask));
          metalnessFactor = mix(metalnessFactor, clamp(targetMetal, 0.14, 0.98), uShipMetalStrength);

          // Roughness calibration:
          // - ARC-170 / N-1 (uRoughProfile=0): sleek satin aerospace alloy (0.21..0.36) & mirror chrome (0.085)
          // - X-Wing / Rebel fleet (uRoughProfile=1): crisp, tactile, rough weathered military hull armor (0.48..0.64) + satin dark steel (0.35)
          float alloyRough = mix(clamp(0.30 + (roughnessFactor - 0.69) * 1.95, 0.20, 0.70), 0.21, bareAlloy * 0.75);
          float weatheredRough = mix(
            clamp(0.54 + (roughnessFactor - 0.69) * 1.65, 0.44, 0.72),
            0.35,
            darkMachinedSteel * 0.82
          );
          float targetRough = mix(alloyRough, weatheredRough, uRoughProfile);
          targetRough = mix(targetRough, 0.18, nabooYellowMask * 0.85);
          targetRough = mix(targetRough, mix(0.24, 0.36, uRoughProfile), darkAnodized * 0.68);
          targetRough = mix(targetRough, 0.78, sootMask);
          targetRough = mix(targetRough, 0.085, eo42ChromeMask);
          float grainAmp = mix(0.040, 0.072, uRoughProfile);
          float grainDelta = ((eo42Brush.r - 0.5) * grainAmp + (eo42Brush.g - 0.5) * (grainAmp * 0.85)) * eo42BrushFade * (1.0 - eo42ChromeMask * 0.85);
          roughnessFactor = mix(roughnessFactor, clamp(targetRough + grainDelta, 0.075, 0.88), uShipMetalStrength);

          // Crisp micro-scuff & armor plate contrast on weathered hulls + mirror chromium F0 lift on N-1
          diffuseColor.rgb *= 1.0 + (eo42Brush.r - 0.5) * mix(0.042, 0.075, uRoughProfile) * eo42BrushFade;
          if (eo42ChromeMask > 0.02) {
            float chromeDetail = clamp(0.80 + (eo42Lum - 0.08) * 1.4, 0.72, 1.02);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.90, 0.96) * chromeDetail, eo42ChromeMask * 0.92);
          }
        }`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        vec3 eo42BaseNorm = normal;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (uShipMetalStrength > 0.01) {
          vec3 nmDelta = normal - eo42BaseNorm;
          if (uIsJediPbr > 0.5) {
            // Preserve fine synthesized procedural panel seams, rivets, and brushed grain without JPEG gating
            normal = normalize(eo42BaseNorm + nmDelta * 1.12);
          } else {
            // Suppress 8x8 JPEG DCT mosquito noise on smooth chrome/alloy while boosting crisp panel seams & rivets on weathered X-Wing hulls!
            float nmMag = length(nmDelta);
            float gateGain = mix(0.88, 1.24, uRoughProfile);
            float cleanGate = smoothstep(mix(0.026, 0.018, uRoughProfile), mix(0.095, 0.068, uRoughProfile), nmMag) * mix(gateGain, 0.25, eo42ChromeMask);
            normal = normalize(eo42BaseNorm + nmDelta * cleanGate);
          }
        }`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
        if (uShipMetalStrength > 0.01 && uIsJediPbr > 0.5) {
          // Aerospace lacquer F0 on satin painted panels + high conductor F0 on brushed titanium plates, suppressed inside matte soot
          float sootCalm = 1.0 - smoothstep(0.65, 0.84, material.roughness);
          vec3 lacquerF0 = mix(vec3(0.068), vec3(0.110), clamp(eo42Sat * 1.2, 0.0, 1.0));
          float condLum = smoothstep(0.05, 0.34, eo42Lum);
          vec3 tiSteelF0 = mix(vec3(0.62), vec3(0.86), condLum) * vec3(0.95, 0.98, 1.04);
          vec3 jediSpecF0 = mix(lacquerF0, tiSteelF0, metalnessFactor) * mix(0.38, 1.0, sootCalm);
          material.specularColor = mix(material.specularColor, max(material.specularColor, jediSpecF0), uShipMetalStrength * 0.86);
        } else if (uShipMetalStrength > 0.01) {
          // Physical conductor F0 on alloy/chrome (ARC-170, N-1) vs restrained matte-armor F0 on weathered painted Rebel craft (X-Wing)!
          vec3 hueNorm = diffuseColor.rgb / max(eo42MaxC, 0.08);
          float f0Scale = mix(0.58, 0.24, uRoughProfile);
          vec3 steelF0 = mix(vec3(f0Scale * 0.94, f0Scale, f0Scale * 1.08), hueNorm * (f0Scale * 1.05), 0.42) * smoothstep(0.035, 0.24, eo42Lum);
          vec3 gunmetalFloor = mix(vec3(0.18, 0.20, 0.24), vec3(0.08, 0.09, 0.11), uRoughProfile) * (1.0 - material.roughness * 0.30);
          vec3 targetSpecF0 = mix(vec3(0.048), max(steelF0, gunmetalFloor), metalnessFactor);
          targetSpecF0 = mix(targetSpecF0, vec3(0.88, 0.91, 0.96), eo42ChromeMask);
          material.specularColor = mix(material.specularColor, max(material.specularColor, targetSpecF0), uShipMetalStrength * mix(0.88, 0.62, uRoughProfile));
          material.diffuseColor = mix(
            material.diffuseColor,
            diffuseColor.rgb * mix(0.96, mix(0.34, 0.68, uRoughProfile), metalnessFactor) * (1.0 - eo42ChromeMask * 0.86),
            uShipMetalStrength * 0.75
          );
        }`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        if (uShipMetalStrength > 0.01) {
          // Dual-lobe anodized aerospace metal luster + smooth grazing Schlick Fresnel metallic rim
          vec3 viewDirM = normalize(vViewPosition);
          float ndvM = clamp(dot(normal, viewDirM), 0.0, 1.0);
          float smoothnessM = clamp(1.0 - roughnessFactor, 0.0, 1.0);
          float fresnelM = pow(1.0 - ndvM, 3.6) * (0.30 + 0.70 * smoothnessM);
          vec3 metalTint = mix(vec3(0.80, 0.87, 0.96), max(diffuseColor.rgb, vec3(0.30, 0.33, 0.38)), 0.45);
          float rimWeight = mix(mix(0.24, 0.065, uRoughProfile), 0.34, uIsJediPbr);
          float dirSpecBoost = mix(mix(0.28, 0.06, uRoughProfile), 0.36, uIsJediPbr);
          reflectedLight.indirectSpecular += metalTint * (fresnelM * rimWeight * uShipMetalStrength);
          reflectedLight.directSpecular *= 1.0 + dirSpecBoost * smoothnessM * uShipMetalStrength;
        }${
          cockpitCanopyStyle
            ? `
        // Dynamic cockpit canopy strut shadows & curved glass light sweep across dashboard armatures
        {
          vec3 ckSunL = normalize(uCkSunDir);
          float ckSunVis = smoothstep(-0.28, 0.14, ckSunL.y);
          float ckStrutClear = eo42SampleCanopyStrutLight(vCkArmPos, ckSunL, ${ckStyleId});
          float ckTubFade = 1.0 - smoothstep(1.10, 1.65, length(vCkArmPos * vec3(1.15, 1.25, 0.72)));
          float ckGate = mix(0.32, 1.22, ckStrutClear);
          reflectedLight.directDiffuse *= mix(1.0, ckGate, 0.72 * ckSunVis * ckTubFade);
          reflectedLight.directSpecular *= mix(1.0, ckGate, 0.90 * ckSunVis * ckTubFade);
          vec3 ckN = normalize(vCkArmNorm);
          vec3 ckV = normalize(vCkArmView);
          vec3 ckH = normalize(ckSunL + ckV);
          float ckSpec = pow(max(dot(ckN, ckH), 0.0), mix(20.0, 6.0, clamp(roughnessFactor, 0.0, 1.0)));
          float ckTopWash = max(dot(ckN, ckSunL), 0.0);
          reflectedLight.directSpecular += uCkSunCol * (ckSpec * 0.30 * ckStrutClear * ckSunVis * ckTubFade);
          reflectedLight.indirectDiffuse += (uCkSunCol * (ckTopWash * 0.075 * ckStrutClear * ckSunVis) + uCkSkyCol * (0.04 + 0.06 * max(ckN.y, 0.0)) * (0.40 + 0.60 * ckStrutClear)) * ckTubFade;
          float ckDashGlow = smoothstep(0.18, -0.36, vCkArmPos.y) * smoothstep(-0.25, 0.68, vCkArmPos.z) * (0.45 + 0.55 * max(-ckN.z, 0.0));
          reflectedLight.indirectDiffuse += uCkDashCol * (0.065 * ckDashGlow * ckTubFade);
          reflectedLight.directSpecular += uCkMuzzleCol * (uCkMuzzleInt * (0.14 * max(ckN.z, 0.0) + 0.10 * ckStrutClear) * ckTubFade);
        }`
            : ''
        }`,
      );
  };
  sm.needsUpdate = true;
}

/** Attach Frostbite-style object-space triplanar Aztec hull micro-detail to a Capital-Ship PBR MeshStandardMaterial. */
export function attachAztecDetailShader(sm: THREE.MeshStandardMaterial, objTileFreq: number): void {
  if (!isMaterialTierEligible(sm) || sm.transparent || sm.blending === THREE.AdditiveBlending || _aztecHookedMats.has(sm)) return;
  _aztecHookedMats.add(sm);
  const scaleVal = { value: objTileFreq };

  const scaleKey = objTileFreq.toFixed(4);
  sm.customProgramCacheKey = () => `eo42-aztec-pbr-v4-${scaleKey}`;
  sm.onBeforeCompile = (shader) => {
    shader.uniforms.uAztecTex = { value: getAztecDetailTexture() };
    shader.uniforms.uAztecScale = scaleVal;
    shader.uniforms.uAztecStrength = _aztecDetailStrength;
    shader.uniforms.uShipMetalStrength = _shipMetalStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vAztecObjPos;
        varying vec3 vAztecObjNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vAztecObjPos = position;
        vAztecObjNorm = normal;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uAztecTex;
        uniform float uAztecScale;
        uniform float uAztecStrength;
        uniform float uShipMetalStrength;
        varying vec3 vAztecObjPos;
        varying vec3 vAztecObjNorm;

        vec2 sampleAztecTri(vec3 pIn, vec3 n) {
          // Elongate plates longitudinally along the capital ship hull wedge (fore-to-aft Z) like ILM Star Destroyer plating
          vec3 p = vec3(pIn.x * 1.18, pIn.y * 1.05, pIn.z * 0.64);
          vec3 w = pow(abs(normalize(n + vec3(1e-5))), vec3(4.0));
          w /= max(w.x + w.y + w.z, 1e-4);
          vec2 tx = texture2D(uAztecTex, p.zy).rg;
          vec2 ty = texture2D(uAztecTex, p.xz).rg;
          vec2 tz = texture2D(uAztecTex, p.xy).rg;
          return tx * w.x + ty * w.y + tz * w.z;
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float azDistFade = uAztecStrength * (1.0 - smoothstep(420.0, 1450.0, length(vViewPosition)));
        vec2 azSample = vec2(0.66, 1.0);
        if (azDistFade > 0.005) {
          azSample = sampleAztecTri(vAztecObjPos * uAztecScale, vAztecObjNorm);
          float azAlbedoMod = mix(1.0, (0.74 + azSample.r * 0.42) * mix(0.54, 1.0, azSample.g), azDistFade * 0.86);
          diffuseColor.rgb *= azAlbedoMod;
        }`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        if (uShipMetalStrength > 0.01) {
          // Upgrade Capital Ship hull from 0.28/0.71 plastic into crisp battle-worn warship durasteel armor plating (non-glossy!)
          float capPlateMetal = mix(0.38, 0.62, smoothstep(0.45, 0.92, azSample.r)) * mix(0.68, 1.0, azSample.g);
          metalnessFactor = mix(metalnessFactor, clamp(capPlateMetal, 0.28, 0.66), uShipMetalStrength);
          float capBaseRough = clamp(0.46 + (roughnessFactor - 0.70) * 1.75, 0.34, 0.72);
          float capPlateRough = capBaseRough + (0.66 - azSample.r) * 0.22 + (1.0 - azSample.g) * 0.22;
          roughnessFactor = mix(roughnessFactor, clamp(capPlateRough, 0.32, 0.84), uShipMetalStrength);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (azDistFade > 0.005) {
          float azH = azSample.g * 0.72 + azSample.r * 0.28;
          vec3 dPdx = dFdx(vViewPosition);
          vec3 dPdy = dFdy(vViewPosition);
          float dHdx = clamp(dFdx(azH), -0.09, 0.09);
          float dHdy = clamp(dFdy(azH), -0.09, 0.09);
          vec3 r1 = cross(dPdy, normal);
          vec3 r2 = cross(normal, dPdx);
          float det = dot(dPdx, r1);
          vec3 surfGrad = sign(det) * (dHdx * r1 + dHdy * r2);
          normal = normalize(abs(det) * normal - surfGrad * (0.13 * azDistFade));
        }`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        if (uShipMetalStrength > 0.01) {
          float ilmNdv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
          float ilmSmooth = clamp(1.0 - roughnessFactor, 0.0, 1.0);
          float ilmRim = pow(1.0 - ilmNdv, 3.8) * (0.38 + 0.62 * ilmSmooth);
          reflectedLight.indirectSpecular += diffuseColor.rgb * (ilmRim * 0.28) + vec3(0.76, 0.88, 1.0) * (ilmRim * 0.16);
          reflectedLight.directSpecular *= 1.0 + 0.30 * ilmSmooth;
        }`,
      );
  };
  sm.needsUpdate = true;
}

/**
 * Dedicated ILM Return-of-the-Jedi / Battlefront II procedural PBR hull shader for the 5.2 km Executor SSD:
 * - Zero UV tiling distortion or blotchy JPEG artifacts across any viewing distance (10 m to 12 km).
 * - Multi-tier beveled durasteel warship armor plating, recessed cityscape tiering, and subtle window/hangar glow.
 */
function attachExecutorHullShader(
  sm: THREE.MeshStandardMaterial,
  role: 'armor' | 'trim' | 'cityscape' | 'trench',
): void {
  if (_aztecHookedMats.has(sm)) return;
  _aztecHookedMats.add(sm);
  protectCustomShaderMaterial(sm);

  sm.map = null;
  sm.bumpMap = null;
  sm.metalnessMap = null;
  sm.roughnessMap = null;
  sm.side = THREE.DoubleSide;
  if (role === 'armor') {
    sm.color.setHex(0xaab4c2);
    sm.metalness = 0.30;
    sm.roughness = 0.48;
    sm.envMapIntensity = 1.0;
  } else if (role === 'trim') {
    sm.color.setHex(0x5a6574);
    sm.metalness = 0.42;
    sm.roughness = 0.48;
    sm.envMapIntensity = 0.98;
  } else if (role === 'cityscape') {
    // Faithful ILM studio model: slate-grey superstructure contrasting cleanly without black crush
    sm.color.setHex(0x727e8e);
    sm.metalness = 0.32;
    sm.roughness = 0.54;
    sm.envMapIntensity = 0.94;
  } else {
    sm.color.setHex(0x3e4756);
    sm.metalness = 0.40;
    sm.roughness = 0.58;
    sm.envMapIntensity = 0.88;
  }

  const roleCode = role === 'armor' ? '0.0' : role === 'cityscape' ? '1.0' : role === 'trench' ? '2.0' : '3.0';
  sm.customProgramCacheKey = () => `eo42-executor-ilm-pbr-v2-${role}`;
  sm.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vExecObjPos;
        varying vec3 vExecObjNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vExecObjPos = position;
        vExecObjNorm = normal;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vExecObjPos;
        varying vec3 vExecObjNorm;

        float execHash21(vec2 p) {
          p = fract(p * vec2(234.34, 435.345));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }

        // Returns vec3(toneVariation, bevelMask, wallSeamStrength) in raw object plate space
        vec3 execPlateSample(vec2 uv, vec2 cellScale, float jitterAmp) {
          vec2 q = uv / cellScale;
          vec2 cid = floor(q);
          vec2 f = fract(q);
          float h0 = execHash21(cid);
          float splitU = step(0.45, h0);
          vec2 subCid = cid + vec2(splitU * step(0.5 + (h0 - 0.5) * 0.25, f.x), (1.0 - splitU) * step(0.5, f.y)) * 0.37;
          float tone = execHash21(subCid);
          vec2 edge = min(f, 1.0 - f);
          float seam = 1.0 - smoothstep(0.015, 0.055, min(edge.x, edge.y));
          float ridge = 1.0 - smoothstep(0.0, 0.14, min(edge.x, edge.y));
          return vec3(0.5 + (tone - 0.5) * jitterAmp, clamp(1.0 - seam, 0.0, 1.0), ridge);
        }

        vec3 execTriSample(vec3 p, vec3 n, vec2 cellScale, float jitterAmp) {
          vec3 w = pow(abs(n), vec3(4.0));
          w /= max(w.x + w.y + w.z, 1e-4);
          vec3 sx = execPlateSample(p.zy, cellScale, jitterAmp);
          vec3 sy = execPlateSample(p.xz, cellScale, jitterAmp);
          vec3 sz = execPlateSample(p.xy, cellScale, jitterAmp);
          return sx * w.x + sy * w.y + sz * w.z;
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 execP = vExecObjPos;
        vec3 execN = normalize(vExecObjNorm + vec3(1e-5));
        float execFw = length(fwidth(execP));
        float execRole = ${roleCode};

        // 1. Macro warship hull armor plates (always sharp from orbital range to trench run)
        vec3 execMacro = execTriSample(execP, execN, vec2(12.5, 31.0), 0.24);
        // 2. Medium secondary armor deck plating (AA-attenuated cleanly with distance)
        float execMedAA = 1.0 - smoothstep(0.55, 2.8, execFw);
        vec3 execMed = execMedAA > 0.01 ? execTriSample(execP + vec3(4.1, 1.7, 7.3), execN, vec2(3.6, 8.8), 0.28) : vec3(0.5, 1.0, 0.0);
        // 3. Fine hatch & greeble micro-plating (crisp during low-altitude trench runs)
        float execFineAA = 1.0 - smoothstep(0.16, 0.85, execFw);
        vec3 execFine = execFineAA > 0.01 ? execTriSample(execP * vec3(1.0, 1.35, 1.0) + vec3(9.2, 2.3, 5.1), execN, vec2(1.15, 2.4), 0.22) : vec3(0.5, 1.0, 0.0);
        // 4. Ultra-close-up micro-panel & maintenance hatch seams (razor sharp 5-20 m from hull)
        float execMicroAA = 1.0 - smoothstep(0.05, 0.30, execFw);
        vec3 execMicro = execMicroAA > 0.01 ? execTriSample(execP + vec3(1.9, 5.7, 3.3), execN, vec2(0.32, 0.72), 0.24) : vec3(0.5, 1.0, 0.0);

        float macroTone = 0.88 + execMacro.x * 0.24;
        float medTone = mix(1.0, 0.86 + execMed.x * 0.28, execMedAA * 0.88);
        float fineTone = mix(1.0, 0.90 + execFine.x * 0.20, execFineAA * 0.65);
        float microTone = mix(1.0, 0.90 + execMicro.x * 0.20, execMicroAA * 0.75);
        float seamDark =
          mix(0.80, 1.0, execMacro.y) *
          mix(1.0, mix(0.84, 1.0, execMed.y), execMedAA) *
          mix(1.0, mix(0.90, 1.0, execFine.y), execFineAA) *
          mix(1.0, mix(0.88, 1.0, execMicro.y), execMicroAA);
        diffuseColor.rgb *= macroTone * medTone * fineTone * microTone * seamDark;

        float execWallMask = 1.0 - smoothstep(0.45, 0.72, abs(execN.y));
        if (execRole < 0.5 || execRole > 2.5) {
          // Longitudinal bow-to-stern warship armor tonal striping & subtle wing edge depth accent
          float streakH = execHash21(vec2(floor(execP.x * 0.42), floor(execP.z * 0.05)));
          float stripK = mix(0.96, 1.04, streakH);
          float ridgeAccent = execRole < 0.5 ? (0.94 + 0.06 * smoothstep(0.0, 5.5, abs(execP.x))) * (0.94 + 0.06 * smoothstep(2.0, 9.0, execP.y)) : 0.96;
          diffuseColor.rgb *= stripK * ridgeAccent;
        } else if (execRole < 1.5) {
          // Cityscape horizontal floor deck tiers on skyscraper walls + top roof recess AO
          float deckBands = mix(1.0, 0.80 + 0.30 * step(0.44, fract(execP.y * 1.65)), execWallMask * (1.0 - smoothstep(0.6, 3.2, execFw)));
          float cityBasinAO = mix(0.76, 1.0, smoothstep(-3.0, 12.0, execP.y));
          diffuseColor.rgb *= deckBands * cityBasinAO;
        } else {
          // Equatorial trench vertical rib bulkheads & recessed structural shadow
          float rib = mix(1.0, 0.76 + 0.26 * step(0.54, fract((execP.z + execP.x) * 0.48)), execWallMask * execMedAA);
          diffuseColor.rgb *= rib;
        }`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        float panelVar = clamp((execMacro.x - 0.5) * 0.85 + (execMed.x - 0.5) * 0.65 * execMedAA, -0.35, 0.35);
        metalnessFactor = clamp(metalnessFactor + panelVar * 0.18, 0.24, 0.56);
        float baseR = execRole < 0.5 ? 0.47 : execRole > 2.5 ? 0.46 : execRole < 1.5 ? 0.52 : 0.58;
        roughnessFactor = clamp(baseR - panelVar * 0.18 + (1.0 - execMacro.y) * 0.16, 0.32, 0.78);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (execRole > 0.5 && execRole < 1.5) {
          float winAA = 1.0 - smoothstep(0.85, 3.6, execFw);
          if (execWallMask > 0.05 && winAA > 0.01) {
            float uCoord = abs(execN.x) > abs(execN.z) ? execP.z : execP.x;
            vec2 wCell = floor(vec2(uCoord * 1.45, execP.y * 2.25));
            vec2 wFrac = fract(vec2(uCoord * 1.45, execP.y * 2.25));
            float wSeed = execHash21(wCell + vec2(floor(execP.x * 0.18), floor(execP.z * 0.11)));
            float wBox = step(0.22, wFrac.x) * step(wFrac.x, 0.78) * step(0.30, wFrac.y) * step(wFrac.y, 0.70);
            float wOn = step(0.85, wSeed) * wBox * execWallMask * winAA;
            vec3 winCol = mix(vec3(0.76, 0.90, 1.0), vec3(1.0, 0.84, 0.60), step(0.93, wSeed));
            totalEmissiveRadiance += winCol * (wOn * 0.88);
          }
        } else if (execRole > 1.5 && execRole < 2.5) {
          float trAA = 1.0 - smoothstep(0.95, 4.0, execFw);
          if (execWallMask > 0.1 && trAA > 0.01 && execP.y > -6.4 && execP.y < -0.9) {
            vec2 tCell = floor(vec2(execP.z * 0.56, execP.y * 1.25));
            vec2 tFrac = fract(vec2(execP.z * 0.56, execP.y * 1.25));
            float tSeed = execHash21(tCell);
            float slit = step(0.18, tFrac.x) * step(tFrac.x, 0.82) * step(0.36, tFrac.y) * step(tFrac.y, 0.64);
            float slitOn = step(0.90, tSeed) * slit * execWallMask * trAA;
            vec3 tCol = mix(vec3(0.68, 0.90, 1.0), vec3(1.0, 0.82, 0.56), step(0.96, tSeed));
            totalEmissiveRadiance += tCol * (slitOn * 0.82);
          }
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float bevelH = execMacro.z * 0.48 + execMed.z * 0.28 * execMedAA + execFine.z * 0.16 * execFineAA + execMicro.z * 0.10 * execMicroAA;
        vec3 exDpdx = dFdx(vViewPosition);
        vec3 exDpdy = dFdy(vViewPosition);
        float exDhdx = clamp(dFdx(bevelH), -0.09, 0.09);
        float exDhdy = clamp(dFdy(bevelH), -0.09, 0.09);
        vec3 exR1 = cross(exDpdy, normal);
        vec3 exR2 = cross(normal, exDpdx);
        float exDet = dot(exDpdx, exR1);
        vec3 exGrad = sign(exDet) * (exDhdx * exR1 + exDhdy * exR2);
        normal = normalize(abs(exDet) * normal - exGrad * (0.24 + 0.12 * execMedAA + 0.08 * execFineAA));`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        float exNdv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        float exSmooth = clamp(1.0 - roughnessFactor, 0.0, 1.0);
        float exRim = pow(1.0 - exNdv, 3.8) * (0.36 + 0.56 * exSmooth);
        reflectedLight.indirectSpecular += diffuseColor.rgb * (exRim * 0.26) + vec3(0.76, 0.88, 1.0) * (exRim * 0.14);`,
      );
  };
  sm.needsUpdate = true;
}

/**
 * Clean triplanar Imperial durasteel hull plating shader for Death Star II (R = 380 m):
 * crisp panel seams and subtle tone contrast from orbital range with zero UV distortion or idle green glow.
 */
function attachDeathStarHullShader(
  sm: THREE.MeshStandardMaterial,
  role: 'armor' | 'city' | 'dish' | 'skeleton' | 'trench',
): void {
  if (_aztecHookedMats.has(sm)) return;
  _aztecHookedMats.add(sm);
  protectCustomShaderMaterial(sm);

  sm.map = null;
  sm.bumpMap = null;
  sm.metalnessMap = null;
  sm.roughnessMap = null;
  sm.customProgramCacheKey = () => `eo42-ds2-ilm-pbr-v1-${role}`;
  sm.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vDsObjPos;
        varying vec3 vDsObjNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vDsObjPos = position;
        vDsObjNorm = normal;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vDsObjPos;
        varying vec3 vDsObjNorm;

        float ds2Hash21(vec2 p) {
          p = fract(p * vec2(214.17, 463.81));
          p += dot(p, p + 29.43);
          return fract(p.x * p.y);
        }

        vec3 ds2PlateSample(vec2 uv, vec2 cellScale, float jitterAmp) {
          vec2 q = uv / cellScale;
          vec2 cid = floor(q);
          vec2 f = fract(q);
          float h0 = ds2Hash21(cid);
          float splitU = step(0.45, h0);
          vec2 subCid = cid + vec2(splitU * step(0.5, f.x), (1.0 - splitU) * step(0.5, f.y)) * 0.41;
          float tone = ds2Hash21(subCid);
          vec2 edge = min(f, 1.0 - f);
          float seam = 1.0 - smoothstep(0.014, 0.052, min(edge.x, edge.y));
          float ridge = 1.0 - smoothstep(0.0, 0.13, min(edge.x, edge.y));
          return vec3(0.5 + (tone - 0.5) * jitterAmp, clamp(1.0 - seam, 0.0, 1.0), ridge);
        }

        vec3 ds2TriSample(vec3 p, vec3 n, vec2 cellScale, float jitterAmp) {
          vec3 w = pow(abs(n), vec3(4.0));
          w /= max(w.x + w.y + w.z, 1e-4);
          vec3 sx = ds2PlateSample(p.zy, cellScale, jitterAmp);
          vec3 sy = ds2PlateSample(p.xz, cellScale, jitterAmp);
          vec3 sz = ds2PlateSample(p.xy, cellScale, jitterAmp);
          return sx * w.x + sy * w.y + sz * w.z;
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 dsP = vDsObjPos;
        vec3 dsN = normalize(vDsObjNorm + vec3(1e-5));
        float dsFw = length(fwidth(dsP));
        vec3 dsMacro = ds2TriSample(dsP, dsN, vec2(18.0, 26.0), 0.24);
        float dsMedAA = 1.0 - smoothstep(1.4, 7.5, dsFw);
        vec3 dsMed = dsMedAA > 0.01 ? ds2TriSample(dsP + vec3(6.3, 3.1, 8.7), dsN, vec2(6.5, 10.5), 0.26) : vec3(0.5, 1.0, 0.0);
        float macroTone = 0.88 + dsMacro.x * 0.24;
        float medTone = mix(1.0, 0.88 + dsMed.x * 0.24, dsMedAA * 0.85);
        float seamK = mix(0.80, 1.0, dsMacro.y) * mix(1.0, mix(0.86, 1.0, dsMed.y), dsMedAA);
        diffuseColor.rgb *= macroTone * medTone * seamK;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float dsBevel = dsMacro.z * 0.45 + dsMed.z * 0.24 * dsMedAA;
        vec3 dsDpdx = dFdx(vViewPosition);
        vec3 dsDpdy = dFdy(vViewPosition);
        float dsDhdx = clamp(dFdx(dsBevel), -0.08, 0.08);
        float dsDhdy = clamp(dFdy(dsBevel), -0.08, 0.08);
        vec3 dsR1 = cross(dsDpdy, normal);
        vec3 dsR2 = cross(normal, dsDpdx);
        float dsDet = dot(dsDpdx, dsR1);
        vec3 dsGrad = sign(dsDet) * (dsDhdx * dsR1 + dsDhdy * dsR2);
        normal = normalize(abs(dsDet) * normal - dsGrad * (0.22 + 0.10 * dsMedAA));`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        float dsNdv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        float dsRim = pow(1.0 - dsNdv, 3.6) * 0.22;
        reflectedLight.indirectSpecular += diffuseColor.rgb * dsRim + vec3(0.76, 0.86, 0.98) * (dsRim * 0.45);`,
      );
  };
  sm.needsUpdate = true;
}

function getOrCreateMobilePhong(sm: THREE.MeshStandardMaterial): THREE.MeshPhongMaterial {
  const existing = _mobilePhongMap.get(sm);
  if (existing) return existing;
  const rough = Math.max(0.06, Math.min(0.96, sm.roughness ?? 0.5));
  const metal = Math.max(0.0, Math.min(1.0, sm.metalness ?? 0.3));
  const shininess = Math.round(16 + (1 - rough) * 82);
  const specColor = new THREE.Color(0x3a4a5c).lerp(sm.color, metal * 0.65).multiplyScalar(0.52 + (1 - rough) * 0.58);
  const pm = new THREE.MeshPhongMaterial({
    color: sm.color.clone(),
    map: sm.map ?? null,
    normalMap: sm.normalMap ?? null,
    normalScale: sm.normalScale ? sm.normalScale.clone() : new THREE.Vector2(1, 1),
    bumpMap: sm.bumpMap ?? null,
    bumpScale: sm.bumpScale ?? 1,
    specular: specColor,
    shininess,
    emissive: sm.emissive.clone(),
    emissiveMap: sm.emissiveMap ?? null,
    emissiveIntensity: sm.emissiveIntensity,
    transparent: sm.transparent,
    opacity: sm.opacity,
    blending: sm.blending,
    alphaTest: sm.alphaTest,
    side: sm.side,
    vertexColors: sm.vertexColors,
    depthWrite: sm.depthWrite,
  });
  const capAzScale = _capAztecScaleMap.get(sm);
  if (capAzScale && !sm.transparent && sm.blending !== THREE.AdditiveBlending) {
    const scaleUniform = { value: capAzScale };
    const mobKey = capAzScale.toFixed(4);
    pm.customProgramCacheKey = () => `eo42-mob-aztec-phong-v2-${mobKey}`;
    pm.onBeforeCompile = (shader) => {
      shader.uniforms.uAztecTex = { value: getAztecDetailTexture() };
      shader.uniforms.uAztecScale = scaleUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uAztecScale;
          varying vec2 vMobAzUv;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vMobAzUv = vec2(position.x * 1.15 + position.y * 0.52, position.z * 0.62 + position.y * 0.31) * uAztecScale;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uAztecTex;
          varying vec2 vMobAzUv;`,
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec2 mobAz = texture2D(uAztecTex, vMobAzUv).rg;
          float mobAzFade = 1.0 - smoothstep(340.0, 1020.0, length(vViewPosition));
          float mobAzMod = mix(1.0, (0.72 + mobAz.r * 0.42) * mix(0.58, 1.0, mobAz.g), mobAzFade * 0.85);
          diffuseColor.rgb *= mobAzMod;`,
        )
        .replace(
          '#include <specularmap_fragment>',
          `#include <specularmap_fragment>
          specularStrength *= mix(1.0, (0.55 + mobAz.r * 0.75) * mobAz.g, mobAzFade * 0.82);`,
        );
    };
  }
  _mobilePhongMap.set(sm, pm);
  _phongToStdMap.set(pm, sm);
  return pm;
}

/**
 * Switch scene & cached FotG materials between:
 * - 'mobile': Lightweight PBR MeshStandardMaterial with metallic sheen & compact IBL reflections (optional Phong only if emergency fallback is enabled)
 * - 'standard': Clean PBR MeshStandardMaterial
 * - 'quality': Battlefront 2015 Photorealistic PBR + Tiled Aztec Hull Micro-Detail & Beveled Seam Normals
 */
export function syncSceneMaterialTier(
  sceneRoot: THREE.Object3D | null | undefined,
  tier: 'mobile' | 'standard' | 'quality',
): void {
  const useEmergencyPhong = tier === 'mobile' && _emergencyPhongFallback;
  _aztecDetailStrength.value = tier === 'quality' ? 1.0 : 0.0;
  _shipMetalStrength.value = useEmergencyPhong ? 0.0 : 1.0;

  const resolveCanonical = (mt: THREE.Material): THREE.Material => {
    const std = _phongToStdMap.get(mt as THREE.MeshPhongMaterial);
    return std ?? mt;
  };

  const processRoot = (root: THREE.Object3D | null | undefined) => {
    if (!root) return;
    root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const m = obj as THREE.Mesh;
      if (_skipTierObjects.has(m)) return;

      let orig = _origMeshMaterials.get(m);
      if (!orig) {
        const cur = m.material;
        if (!cur) return;
        if (Array.isArray(cur)) {
          const canon = cur.map(resolveCanonical);
          if (!canon.some((mt) => isMaterialTierEligible(mt))) return;
          orig = canon;
        } else {
          const canon = resolveCanonical(cur);
          if (!isMaterialTierEligible(canon)) return;
          orig = canon;
        }
        _origMeshMaterials.set(m, orig);
      }

      if (useEmergencyPhong) {
        if (Array.isArray(orig)) {
          m.material = orig.map((mt) => (isMaterialTierEligible(mt) ? getOrCreateMobilePhong(mt) : mt));
        } else if (isMaterialTierEligible(orig)) {
          m.material = getOrCreateMobilePhong(orig);
        }
      } else {
        m.material = orig;
      }
    });
  };

  for (const k of Object.keys(cache) as FotgModelKey[]) processRoot(cache[k]);
  processRoot(sceneRoot);
}

/** Downscale huge 2K/4K GLB textures on phones while keeping trilinear mipmaps and freeing original ImageBitmap memory. */
export function downscaleMobileTexture(tex: THREE.Texture | null | undefined, maxDim: number): void {
  if (!tex) return;
  const prevMax = _downscaledMaxDim.get(tex);
  if (prevMax !== undefined && prevMax <= maxDim) return;
  _downscaledMaxDim.set(tex, maxDim);
  const img = tex.image as { width?: number; height?: number; close?: () => void } | null | undefined;
  if (!img || typeof img.width !== 'number' || typeof img.height !== 'number') return;
  const w = img.width;
  const h = img.height;
  if (w <= maxDim && h <= maxDim) return;
  const scale = maxDim / Math.max(w, h);
  // Snap to even dimensions for clean hardware mipmap pyramid generation
  const nw = Math.max(16, Math.round((w * scale) / 2) * 2);
  const nh = Math.max(16, Math.round((h * scale) / 2) * 2);
  try {
    const c = document.createElement('canvas');
    c.width = nw;
    c.height = nh;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(img as CanvasImageSource, 0, 0, nw, nh);
    if (typeof img.close === 'function') {
      try { img.close(); } catch {}
    }
    tex.image = c;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
  } catch {}
}

// ============================================================================
// Canon livery repaint (Boba / Jango Firespray, Ahsoka Eta-2)
// ============================================================================

/** Slave I paint scheme: Boba = weathered green / maroon / yellow, Jango = silver / royal blue. */
export type FiresprayLivery = 'boba' | 'jango';

/** Episode II Delta-7 Aethersprite color variant: Red (Obi-Wan/canon), Yellow (golden-yellow & warm off-white), Blue (cobalt-blue & crisp white). */
export type Delta7Color = 'red' | 'yellow' | 'blue';

type Rgb = readonly [number, number, number];

interface Uv3dBuffer {
  w: number;
  h: number;
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  mask: Uint8Array;
}

const CANONICAL_REF_MIN: Record<string, { minY: number; minZ: number }> = {
  Eta2_Body: { minY: -0.52, minZ: -4.12 },
  Eta2_Wings: { minY: -0.49, minZ: -3.48 },
  Delta7_hull: { minY: -0.42, minZ: -2.77 },
  Delta7_other: { minY: -0.57, minZ: -4.64 },
};

/** Compute hull Y/Z offset relative to exterior GLB coords so cockpits align identically in 3D space. */
function measureHullCoordShift(root: THREE.Object3D, matName: string): { dy: number; dz: number } {
  const ref = CANONICAL_REF_MIN[matName];
  if (!ref) return { dy: 0, dz: 0 };
  root.updateMatrixWorld(true);
  let minY = Infinity;
  let minZ = Infinity;
  const v = new THREE.Vector3();
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material) || m.material?.name !== matName) return;
    if (m.name.startsWith('Wing') || m.name === 'gear') return;
    const pos = m.geometry.attributes.position;
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      if (v.y < minY) minY = v.y;
      if (v.z < minZ) minZ = v.z;
    }
  });
  if (!Number.isFinite(minY) || !Number.isFinite(minZ)) return { dy: 0, dz: 0 };
  const dy = minY - ref.minY;
  const dz = minZ - ref.minZ;
  if (Math.abs(dy) < 0.08 && Math.abs(dz) < 0.08) return { dy: 0, dz: 0 };
  return { dy, dz };
}

/** Deterministic 2D hash in [0, 1) for crisp panel/rivet synthesis without GC allocations. */
function jediHash2(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 2D value noise in [0, 1) for organic airflow soot, paint wear, and patina. */
function jediValueNoise2(fx: number, fy: number, seed: number): number {
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const ux = tx * tx * (3 - 2 * tx);
  const uy = ty * ty * (3 - 2 * ty);
  const a = jediHash2(x0, y0, seed);
  const b = jediHash2(x0 + 1, y0, seed);
  const c = jediHash2(x0, y0 + 1, seed);
  const d = jediHash2(x0 + 1, y0 + 1, seed);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

/** Lightweight 3-octave 2D fBM noise in [0, 1). */
function jediFbm2(fx: number, fy: number, seed: number): number {
  const n0 = jediValueNoise2(fx, fy, seed);
  const n1 = jediValueNoise2(fx * 2.07 + 13.7, fy * 2.07 - 9.3, seed + 29);
  const n2 = jediValueNoise2(fx * 4.31 - 5.1, fy * 4.31 + 17.4, seed + 67);
  return n0 * 0.56 + n1 * 0.29 + n2 * 0.15;
}

/** Barycentrically rasterize 3D world positions onto UV texels for seam-free aerospace paneling & weathering. */
function rasterizeMesh3dToUv(root: THREE.Object3D, matName: string, w: number, h: number): Uv3dBuffer {
  const total = w * h;
  const px = new Float32Array(total);
  const py = new Float32Array(total);
  const pz = new Float32Array(total);
  const mask = new Uint8Array(total);
  const shift = measureHullCoordShift(root, matName);
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material) || m.material?.name !== matName) return;
    const pos = m.geometry.attributes.position;
    const uv = m.geometry.attributes.uv;
    if (!pos || !uv) return;
    const idx = m.geometry.index;
    const n = idx ? idx.count : pos.count;
    for (let i = 0; i + 2 < n; i += 3) {
      const i0 = idx ? idx.getX(i) : i;
      const i1 = idx ? idx.getX(i + 1) : i + 1;
      const i2 = idx ? idx.getX(i + 2) : i + 2;
      v0.fromBufferAttribute(pos, i0).applyMatrix4(m.matrixWorld);
      v1.fromBufferAttribute(pos, i1).applyMatrix4(m.matrixWorld);
      v2.fromBufferAttribute(pos, i2).applyMatrix4(m.matrixWorld);
      const u0 = uv.getX(i0), u1 = uv.getX(i1), u2 = uv.getX(i2);
      const tv0 = uv.getY(i0), tv1 = uv.getY(i1), tv2 = uv.getY(i2);
      const fu = Math.floor((u0 + u1 + u2) / 3);
      const fv = Math.floor((tv0 + tv1 + tv2) / 3);
      const x0 = (u0 - fu) * w, y0 = (tv0 - fv) * h;
      const x1 = (u1 - fu) * w, y1 = (tv1 - fv) * h;
      const x2 = (u2 - fu) * w, y2 = (tv2 - fv) * h;
      const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
      if (Math.abs(den) < 1e-4) continue;

      const bx0 = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
      const bx1 = Math.min(w - 1, Math.ceil(Math.max(x0, x1, x2)));
      const by0 = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
      const by1 = Math.min(h - 1, Math.ceil(Math.max(y0, y1, y2)));
      const p0x = v0.x, p0y = v0.y - shift.dy, p0z = v0.z - shift.dz;
      const p1x = v1.x, p1y = v1.y - shift.dy, p1z = v1.z - shift.dz;
      const p2x = v2.x, p2y = v2.y - shift.dy, p2z = v2.z - shift.dz;

      for (let pyY = by0; pyY <= by1; pyY++) {
        const sy = pyY + 0.5;
        for (let pxX = bx0; pxX <= bx1; pxX++) {
          const sx = pxX + 0.5;
          const b0 = ((y1 - y2) * (sx - x2) + (x2 - x1) * (sy - y2)) / den;
          const b1 = ((y2 - y0) * (sx - x2) + (x0 - x2) * (sy - y2)) / den;
          const b2 = 1 - b0 - b1;
          if (b0 < -0.05 || b1 < -0.05 || b2 < -0.05) continue;
          const pidx = pyY * w + pxX;
          if (mask[pidx] === 1 && (b0 < 0 || b1 < 0 || b2 < 0)) continue;
          const cw0 = Math.max(0, b0), cw1 = Math.max(0, b1), cw2 = Math.max(0, b2);
          const sum = Math.max(1e-5, cw0 + cw1 + cw2);
          px[pidx] = (p0x * cw0 + p1x * cw1 + p2x * cw2) / sum;
          py[pidx] = (p0y * cw0 + p1y * cw1 + p2y * cw2) / sum;
          pz[pidx] = (p0z * cw0 + p1z * cw1 + p2z * cw2) / sum;
          mask[pidx] = 1;
        }
      }
    }
  });

  // 2-pixel bleed dilation into UV margin gutters to eliminate harsh island border seams
  for (let pass = 0; pass < 2; pass++) {
    const srcMask = mask.slice();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (srcMask[idx]) continue;
        let count = 0;
        let sx = 0, sy = 0, sz = 0;
        for (let oy = -1; oy <= 1; oy++) {
          const yy = y + oy;
          if (yy < 0 || yy >= h) continue;
          for (let ox = -1; ox <= 1; ox++) {
            const xx = x + ox;
            if (xx < 0 || xx >= w) continue;
            const ni = yy * w + xx;
            if (!srcMask[ni]) continue;
            sx += px[ni];
            sy += py[ni];
            sz += pz[ni];
            count++;
          }
        }
        if (count > 0) {
          px[idx] = sx / count;
          py[idx] = sy / count;
          pz[idx] = sz / count;
          mask[idx] = 2;
        }
      }
    }
  }
  return { w, h, px, py, pz, mask };
}

/** Generate paired tangent-space normalMap and ORM (AO + roughness + metalness) CanvasTextures from height & PBR scalars. */
function applyPbrMapsToJediMaterial(
  sm: THREE.MeshStandardMaterial,
  w: number,
  h: number,
  height: Float32Array,
  rough: Float32Array,
  metal: Float32Array,
  ao: Float32Array,
  normalStrength = 2.6,
): void {
  disposeTextureCompletely(sm.normalMap);
  disposeTextureCompletely(sm.roughnessMap);
  disposeTextureCompletely(sm.metalnessMap);
  disposeTextureCompletely(sm.bumpMap);
  sm.bumpMap = null;

  const nmCanvas = document.createElement('canvas');
  nmCanvas.width = w;
  nmCanvas.height = h;
  const nmCtx = nmCanvas.getContext('2d');
  const ormCanvas = document.createElement('canvas');
  ormCanvas.width = w;
  ormCanvas.height = h;
  const ormCtx = ormCanvas.getContext('2d');
  if (!nmCtx || !ormCtx) return;

  const nmImg = nmCtx.createImageData(w, h);
  const ormImg = ormCtx.createImageData(w, h);
  const nmPx = nmImg.data;
  const ormPx = ormImg.data;

  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < h - 1 ? y + 1 : h - 1;
    const row = y * w;
    const rowM = ym * w;
    const rowP = yp * w;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < w - 1 ? x + 1 : w - 1;
      const idx = row + x;

      // Sobel gradient for crisp, anti-aliased tangent normals
      const dhdx =
        (height[rowM + xp] + 2 * height[row + xp] + height[rowP + xp]) -
        (height[rowM + xm] + 2 * height[row + xm] + height[rowP + xm]);
      const dhdy =
        (height[rowP + xm] + 2 * height[rowP + x] + height[rowP + xp]) -
        (height[rowM + xm] + 2 * height[rowM + x] + height[rowM + xp]);

      const nx = -dhdx * normalStrength;
      const ny = dhdy * normalStrength;
      const nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);

      const o = idx * 4;
      nmPx[o] = Math.max(0, Math.min(255, Math.round(((nx * invLen) * 0.5 + 0.5) * 255)));
      nmPx[o + 1] = Math.max(0, Math.min(255, Math.round(((ny * invLen) * 0.5 + 0.5) * 255)));
      nmPx[o + 2] = Math.max(0, Math.min(255, Math.round(((nz * invLen) * 0.5 + 0.5) * 255)));
      nmPx[o + 3] = 255;

      ormPx[o] = Math.max(0, Math.min(255, Math.round(ao[idx] * 255)));
      ormPx[o + 1] = Math.max(0, Math.min(255, Math.round(rough[idx] * 255)));
      ormPx[o + 2] = Math.max(0, Math.min(255, Math.round(metal[idx] * 255)));
      ormPx[o + 3] = 255;
    }
  }
  nmCtx.putImageData(nmImg, 0, 0);
  ormCtx.putImageData(ormImg, 0, 0);

  const nmTex = new THREE.CanvasTexture(nmCanvas);
  nmTex.flipY = false;
  nmTex.wrapS = THREE.RepeatWrapping;
  nmTex.wrapT = THREE.RepeatWrapping;
  nmTex.colorSpace = THREE.NoColorSpace;
  nmTex.anisotropy = 8;
  nmTex.needsUpdate = true;

  const ormTex = new THREE.CanvasTexture(ormCanvas);
  ormTex.flipY = false;
  ormTex.wrapS = THREE.RepeatWrapping;
  ormTex.wrapT = THREE.RepeatWrapping;
  ormTex.colorSpace = THREE.NoColorSpace;
  ormTex.anisotropy = 8;
  ormTex.needsUpdate = true;

  sm.normalMap = nmTex;
  sm.normalScale.set(1.28, 1.28);
  sm.roughnessMap = ormTex;
  sm.metalnessMap = ormTex;
  sm.roughness = 1.0;
  sm.metalness = 1.0;
  sm.needsUpdate = true;
}

/** Anti-alias jagged MS-Paint color borders on Eta-2 & Delta-7 base textures (outside emblems/decals). */
function smoothJediPaintBorders(
  px: Uint8ClampedArray,
  w: number,
  h: number,
  isProtected: (u: number, v: number) => boolean,
  isPaintedFn: (r: number, g: number, b: number, sat: number, lum: number) => boolean,
): Float32Array {
  const total = w * h;
  const srcMask = new Float32Array(total);
  for (let i = 0, j = 0; i < total; i++, j += 4) {
    const r = px[j] / 255, g = px[j + 1] / 255, b = px[j + 2] / 255;
    const mx = Math.max(r, g, b);
    const sat = (mx - Math.min(r, g, b)) / Math.max(mx, 1e-3);
    const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
    const u = (i % w) / w;
    const v = Math.floor(i / w) / h;
    if (!isProtected(u, v) && isPaintedFn(r, g, b, sat, lum)) {
      srcMask[i] = 1.0;
    }
  }

  // Two-pass separable radius-5 blur turns 25px MS-Paint staircase borders into silky aerospace curves
  let cur = srcMask;
  const radius = Math.max(2, Math.round((w / 1024) * 5));
  for (let pass = 0; pass < 2; pass++) {
    const tmp = new Float32Array(total);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const i = row + x;
        const lum = (px[i * 4] * 0.2126 + px[i * 4 + 1] * 0.7152 + px[i * 4 + 2] * 0.0722) / 255;
        if (lum <= 0.14) continue;
        let acc = 0, cnt = 0;
        const x0 = Math.max(0, x - radius), x1 = Math.min(w - 1, x + radius);
        for (let k = x0; k <= x1; k++) {
          const ki = row + k;
          const klum = (px[ki * 4] * 0.2126 + px[ki * 4 + 1] * 0.7152 + px[ki * 4 + 2] * 0.0722) / 255;
          if (klum <= 0.14) continue;
          acc += cur[ki];
          cnt++;
        }
        tmp[i] = cnt > 0 ? acc / cnt : cur[i];
      }
    }
    const nxt = new Float32Array(total);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const i = row + x;
        const lum = (px[i * 4] * 0.2126 + px[i * 4 + 1] * 0.7152 + px[i * 4 + 2] * 0.0722) / 255;
        if (lum <= 0.14) continue;
        let acc = 0, cnt = 0;
        const y0 = Math.max(0, y - radius), y1 = Math.min(h - 1, y + radius);
        for (let k = y0; k <= y1; k++) {
          const ki = k * w + x;
          const klum = (px[ki * 4] * 0.2126 + px[ki * 4 + 1] * 0.7152 + px[ki * 4 + 2] * 0.0722) / 255;
          if (klum <= 0.14) continue;
          acc += tmp[ki];
          cnt++;
        }
        nxt[i] = cnt > 0 ? acc / cnt : tmp[i];
      }
    }
    cur = nxt;
  }

  for (let i = 0; i < total; i++) {
    const u = (i % w) / w;
    const v = Math.floor(i / w) / h;
    if (isProtected(u, v)) {
      cur[i] = srcMask[i];
      continue;
    }
    const t = Math.max(0, Math.min(1, (cur[i] - 0.34) / 0.32));
    cur[i] = t * t * (3 - 2 * t);
  }
  return cur;
}

interface JediDetailOpts {
  isEta2: boolean;
  isWingMap: boolean;
  isDelta7Hull: boolean;
  bareMetalRgb: Rgb;
  chipMetalRgb: Rgb;
  weatheringStrength?: number;
  paintMask?: Float32Array;
  isProtected?: (u: number, v: number) => boolean;
}

/**
 * Synthesize film-grade 3D-aligned aerospace panels, beveled seams, rivets, brushed titanium grain,
 * edge paint chipping, carbon blast scorch, and airflow oil streaks + paired normalMap & ORM map.
 */
function synthesizeEta2AndDelta7Detail(
  root: THREE.Object3D,
  sm: THREE.MeshStandardMaterial,
  opts: JediDetailOpts,
  generateSecondaryMaps: boolean,
): void {
  const tex = sm.map;
  const img = tex?.image as { width?: number; height?: number } | null | undefined;
  if (!tex || !img || !img.width || !img.height) return;
  const w = img.width;
  const h = img.height;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.drawImage(img as unknown as CanvasImageSource, 0, 0);
  const imgData = ctx.getImageData(0, 0, w, h);
  const px = imgData.data;
  const total = w * h;

  const matName = opts.isEta2
    ? opts.isWingMap
      ? 'Eta2_Wings'
      : 'Eta2_Body'
    : opts.isDelta7Hull
      ? 'Delta7_hull'
      : 'Delta7_other';
  const uv3d = rasterizeMesh3dToUv(root, matName, w, h);

  const height = new Float32Array(total);
  const rough = new Float32Array(total);
  const metal = new Float32Array(total);
  const ao = new Float32Array(total);
  const wStr = opts.weatheringStrength ?? 1.0;

  // Build paint mask from current albedo if caller didn't precompute an anti-aliased boundary mask
  const paintM = opts.paintMask ?? new Float32Array(total);
  if (!opts.paintMask) {
    for (let i = 0, j = 0; i < total; i++, j += 4) {
      const r = px[j] / 255, g = px[j + 1] / 255, b = px[j + 2] / 255;
      const mx = Math.max(r, g, b);
      const sat = (mx - Math.min(r, g, b)) / Math.max(mx, 1e-3);
      paintM[i] = Math.max(0, Math.min(1, (sat - 0.14) / 0.16));
    }
  }

  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const i = y * w + x;
      const j = i * 4;

      const r0 = px[j] / 255;
      const g0 = px[j + 1] / 255;
      const b0 = px[j + 2] / 255;
      const mx = Math.max(r0, g0, b0);
      const sat = (mx - Math.min(r0, g0, b0)) / Math.max(mx, 1e-3);
      const lum = r0 * 0.2126 + g0 * 0.7152 + b0 * 0.0722;

      const prot = opts.isProtected ? opts.isProtected(u, v) : false;
      const isHoneycomb = opts.isEta2 && !opts.isWingMap && u >= 0.618 && u <= 0.768 && v <= 0.612;
      const isDarkVoid = lum <= 0.10;

      const wx = uv3d.mask[i] ? uv3d.px[i] : (u - 0.5) * 6.0;
      const wy = uv3d.mask[i] ? uv3d.py[i] : 0.0;
      const wz = uv3d.mask[i] ? uv3d.pz[i] : (v - 0.5) * 6.0;
      const ax = Math.abs(wx);

      // Compute paint-boundary gradient on paintMask for realistic combat edge chipping
      let paintEdge = 0;
      if (!prot && !isHoneycomb && !isDarkVoid && paintM[i] > 0.18) {
        const xm = Math.max(0, x - 3), xp = Math.min(w - 1, x + 3);
        const ym = Math.max(0, y - 3), yp = Math.min(h - 1, y + 3);
        const pMin = Math.min(paintM[y * w + xm], paintM[y * w + xp], paintM[ym * w + x], paintM[yp * w + x]);
        paintEdge = Math.max(0, paintM[i] - pMin);
      }

      // 3D aircraft structural plating grid + staggered aerospace access panels
      let seam = 0;
      let bevel = 0;
      let rivet = 0;
      let plateHash = 0.5;
      if (!isHoneycomb && !isDarkVoid) {
        let cellU: number;
        let cellV: number;
        if (opts.isEta2 && !opts.isWingMap) {
          // Eta-2 cockpit pod & S-foil flaps: spherical bulkhead rings along Z & radial ribs
          const ang = Math.atan2(wy, Math.max(0.18, Math.abs(wx) + 0.06)) * 1.45;
          cellU = ax > 2.2 ? Math.abs(wy) * 2.1 : ang * 2.2 + ax * 0.9;
          cellV = wz * 1.85;
        } else if (opts.isEta2 && opts.isWingMap) {
          // Eta-2 forward dagger wings: ribs spanning |x| and chordwise swept Z
          cellU = ax * 1.68;
          cellV = wz * 1.18 + ax * 0.42;
        } else {
          // Delta-7 Aethersprite: swept delta wing ribs & centerline spine hatches
          cellU = ax * 1.85;
          cellV = wz * 1.12 + ax * 0.52;
        }
        const iu = Math.floor(cellU);
        const iv = Math.floor(cellV);
        const stagger = (iu & 1) * 0.44;
        const sv = cellV + stagger;
        const isv = Math.floor(sv);
        const fu = cellU - iu;
        const fv = sv - isv;
        plateHash = jediHash2(iu, isv, opts.isWingMap ? 19 : 7);

        // Sub-hatch split inside ~45% of plates
        const subSplit = plateHash > 0.55;
        const dfu = Math.min(fu, 1 - fu);
        const dfv = Math.min(fv, 1 - fv);
        const minEdge = Math.min(dfu, dfv);
        if (minEdge < 0.024) seam = 1.0 - minEdge / 0.024;
        else if (minEdge < 0.044) bevel = 1.0 - (minEdge - 0.024) / 0.020;

        if (subSplit) {
          const s2 = cellU * 2.0 + 0.35;
          const fs2 = s2 - Math.floor(s2);
          const dsub = Math.min(fs2, 1 - fs2);
          if (dsub < 0.028) seam = Math.max(seam, (1.0 - dsub / 0.028) * 0.85);
          plateHash = plateHash * 0.65 + jediHash2(Math.floor(s2), isv, 53) * 0.35;
        }

        // Tiny recessed fastener rivets lined cleanly beside major plate seams
        if (!prot && ((dfu > 0.052 && dfu < 0.082) || (dfv > 0.052 && dfv < 0.082))) {
          const along = dfu < dfv ? fv * 14.0 : fu * 14.0;
          const fa = Math.abs(along - Math.round(along));
          if (fa < 0.16 && jediHash2(iu + 3, isv + 9, 101) > 0.25) {
            rivet = (1.0 - fa / 0.16) * 0.85;
          }
        }
      }

      // Anisotropic longitudinal brushed titanium-aluminum grain stretched along Z flight axis
      const streak =
        jediValueNoise2(wx * 22.0 + wy * 9.0, wz * 3.4, 31) * 0.62 +
        jediValueNoise2(wx * 54.0 - wy * 16.0, wz * 7.8, 79) * 0.38;
      const brushMod = (streak - 0.5) * 0.085;

      // Edge paint chipping along paint boundaries, wing tips, & upper fuselage ridge -> exposes gleaming bare aluminum!
      const ridgeExposure =
        (opts.isEta2 && opts.isWingMap && (ax > 2.85 || ax < 1.12 || wz > 2.35)) ||
        (opts.isEta2 && !opts.isWingMap && wy > 0.82 && wz > -2.35) ||
        (!opts.isEta2 && (ax > 1.95 || wz > 3.2))
          ? 0.28
          : 0.0;
      const chipNoise = jediFbm2(wx * 8.5 + wz * 1.4, wy * 8.5 + wz * 2.2, 137);
      const chipScore = (paintEdge * 1.35 + ridgeExposure * 0.55) * chipNoise;
      const chipMask =
        !prot && !isHoneycomb && !isDarkVoid && paintM[i] > 0.25
          ? Math.max(0, Math.min(1, (chipScore - 0.24) / 0.14)) * wStr
          : 0;

      // Airflow oil streaks (stretched strongly along -Z airflow) + cannon blast carbon scorch
      const streakFlow = jediFbm2(wx * 5.2 + wy * 3.1, wz * 0.95, 211);
      const oilStreaks =
        !prot && !isDarkVoid
          ? Math.max(0, Math.min(1, (streakFlow - 0.56) * 2.4)) * (0.28 + 0.52 * seam + (seam > 0.1 ? 0.35 : 0))
          : 0;

      let gunScorch = 0;
      if (opts.isEta2) {
        const dIn = Math.hypot(ax - 1.32, Math.max(0, wz - 0.4) * 0.35) + Math.max(0, -wz + 0.4) * 0.4;
        const dOut = Math.hypot(ax - 2.88, (wz - 0.1) * 0.48);
        const dAstro = Math.hypot(wx - 1.06, wz + 0.06);
        gunScorch =
          Math.max(0, 1 - dIn / 0.85) * 0.32 +
          Math.max(0, 1 - dOut / 0.72) * 0.28 +
          Math.max(0, 1 - dAstro / 0.65) * 0.22;
      } else {
        const dD7 = Math.hypot(ax - 1.05, (wz - 1.1) * 0.45);
        gunScorch = Math.max(0, 1 - dD7 / 0.75) * 0.30;
      }
      const soot = Math.max(0, Math.min(0.82, (oilStreaks * 0.55 + gunScorch * chipNoise) * wStr));

      let rOut = r0;
      let gOut = g0;
      let bOut = b0;
      let hVal = 0.52;
      let roughVal = 0.32;
      let metalVal = 0.45;
      let aoVal = 1.0;

      if (isDarkVoid) {
        // Deep mechanical intakes / thruster cavities / shadow slits
        rOut *= 0.85;
        gOut *= 0.85;
        bOut *= 0.85;
        hVal = 0.15;
        roughVal = 0.76;
        metalVal = 0.35;
        aoVal = 0.45;
      } else if (isHoneycomb) {
        // Eta-2 S-foil solar radiator cooling mesh
        const cellDark = 1.0 - Math.min(1, lum / 0.36);
        hVal = 0.62 - cellDark * 0.32;
        roughVal = 0.28 + cellDark * 0.36;
        metalVal = 0.76 - cellDark * 0.38;
        aoVal = 1.0 - cellDark * 0.42;
      } else {
        const isPainted = paintM[i] > 0.38 && !prot;
        const isGunmetalHardware = !isPainted && !prot && lum < 0.32 && sat < 0.16;

        // Per-plate tonal & micro-grain modulation
        const plateTone = 1.0 + (plateHash - 0.5) * 0.11 + brushMod;
        if (!prot) {
          rOut *= plateTone;
          gOut *= plateTone * (0.996 + plateHash * 0.008);
          bOut *= plateTone * (0.994 + plateHash * 0.012);
        } else {
          // Subtle brushed metal luster underneath painted roundels & cogs
          const emblemBrush = 1.0 + brushMod * 0.55;
          rOut *= emblemBrush;
          gOut *= emblemBrush;
          bOut *= emblemBrush;
        }

        // Exposed paint chipping reveals bright bare aluminum
        if (chipMask > 0.02) {
          const cm = opts.chipMetalRgb;
          rOut = rOut * (1 - chipMask) + cm[0] * (1 + brushMod) * chipMask;
          gOut = gOut * (1 - chipMask) + cm[1] * (1 + brushMod) * chipMask;
          bOut = bOut * (1 - chipMask) + cm[2] * (1 + brushMod) * chipMask;
        }

        // Physical PBR classification (matte painted vs satin lacquered vs bare titanium vs blued gunmetal)
        if (prot) {
          metalVal = 0.34;
          roughVal = 0.28 + (1 - streak) * 0.06;
        } else if (isGunmetalHardware) {
          metalVal = 0.84;
          roughVal = 0.26 + (1 - streak) * 0.10;
        } else if (isPainted) {
          // Satin/gloss Republic fighter enamel -> paint chips jump up to bright aluminum
          metalVal = 0.28 + chipMask * 0.60;
          roughVal = 0.24 + (plateHash - 0.5) * 0.07 - chipMask * 0.08 + brushMod * 0.35;
        } else {
          // Bare weathered aerospace titanium-aluminum plates
          metalVal = 0.78 + (plateHash - 0.5) * 0.08;
          roughVal = 0.21 + (plateHash - 0.5) * 0.09 + brushMod * 0.45;
        }

        // Paint thickness step & brushed relief height
        hVal = 0.52 + (isPainted ? 0.04 * (1 - chipMask) : 0.0) + (plateHash - 0.5) * 0.05 + brushMod * 0.55;

        // Apply recessed panel seams, bright beveled lips & tiny rivets
        if (seam > 0.01) {
          const seamShade = 1.0 - seam * 0.54;
          rOut *= seamShade;
          gOut *= seamShade;
          bOut *= seamShade;
          hVal -= seam * 0.44;
          roughVal = Math.max(roughVal, 0.78 * seam);
          metalVal *= 1.0 - seam * 0.68;
          aoVal *= 1.0 - seam * 0.52;
        } else if (bevel > 0.01) {
          const lip = 1.0 + bevel * 0.08;
          rOut *= lip;
          gOut *= lip;
          bOut *= lip;
          hVal += bevel * 0.07;
          roughVal = Math.max(0.14, roughVal - bevel * 0.06);
        }

        if (rivet > 0.01) {
          const rShade = 1.0 - rivet * 0.30;
          rOut *= rShade;
          gOut *= rShade;
          bOut *= rShade;
          hVal -= rivet * 0.24;
          roughVal = Math.min(0.86, roughVal + rivet * 0.26);
          aoVal *= 1.0 - rivet * 0.32;
        }

        // Apply airflow oil & weapon blast soot streaks (warm dark charcoal & matte grime!)
        if (soot > 0.02) {
          const sootDark = 1.0 - soot * 0.52;
          rOut = rOut * sootDark + 0.06 * soot * 0.32;
          gOut = gOut * sootDark + 0.052 * soot * 0.32;
          bOut = bOut * sootDark + 0.046 * soot * 0.32;
          roughVal = Math.min(0.90, roughVal + soot * 0.46);
          metalVal = Math.max(0.14, metalVal * (1.0 - soot * 0.68));
          aoVal *= 1.0 - soot * 0.28;
        }
      }

      px[j] = Math.max(0, Math.min(255, Math.round(rOut * 255)));
      px[j + 1] = Math.max(0, Math.min(255, Math.round(gOut * 255)));
      px[j + 2] = Math.max(0, Math.min(255, Math.round(bOut * 255)));

      height[i] = Math.max(0, Math.min(1, hVal));
      rough[i] = Math.max(0.08, Math.min(0.92, roughVal));
      metal[i] = Math.max(0.10, Math.min(0.96, metalVal));
      ao[i] = Math.max(0.20, Math.min(1.0, aoVal));
    }
  }

  ctx.putImageData(imgData, 0, 0);
  tex.image = c;
  tex.needsUpdate = true;

  if (generateSecondaryMaps) {
    applyPbrMapsToJediMaterial(sm, w, h, height, rough, metal, ao, 2.8);
  } else {
    disposeTextureCompletely(sm.bumpMap);
    sm.bumpMap = null;
    sm.roughness = 0.29;
    sm.metalness = 0.56;
    sm.needsUpdate = true;
  }
}

/**
 * Upgrade the exterior Eta-2_Interior 206-byte flat placeholder PNG into a detailed 512x512
 * dark machined gunmetal aerospace frame with ribs, fasteners, and subtle cockpit avionics dashes.
 */
function upgradeEta2InteriorMaterial(sm: THREE.MeshStandardMaterial, generateSecondaryMaps: boolean): void {
  const img = sm.map?.image as { width?: number; height?: number } | null | undefined;
  // Preserve cockpits/eta2_*.glb's own authored 1024x1024 interior diffuse/normal/roughness maps
  if (img && img.width && img.width > 256) {
    sm.envMapIntensity = 1.75;
    return;
  }
  const N = 512;
  const c = document.createElement('canvas');
  c.width = N;
  c.height = N;
  const ctx = c.getContext('2d');
  if (!ctx) return;
  const imgData = ctx.createImageData(N, N);
  const px = imgData.data;
  const height = new Float32Array(N * N);
  const rough = new Float32Array(N * N);
  const metal = new Float32Array(N * N);
  const ao = new Float32Array(N * N);

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const o = i * 4;
      const cellX = x >> 6;
      const cellY = y >> 6;
      const hCell = jediHash2(cellX, cellY, 41);
      const lx = x & 63;
      const ly = y & 63;
      const seam = lx <= 1 || ly <= 1 || lx >= 62 || ly >= 62;
      const brush = jediValueNoise2(x * 0.45, y * 0.08, 83);
      const rivet =
        ((lx === 5 || lx === 58) && (ly === 5 || ly === 58 || ly === 32)) ||
        ((ly === 5 || ly === 58) && lx === 32);

      const baseTone = 0.145 + (hCell - 0.5) * 0.045 + (brush - 0.5) * 0.025;
      let r = baseTone * 0.94;
      let g = baseTone * 1.00;
      let b = baseTone * 1.12;
      let hv = 0.52 + (hCell - 0.5) * 0.06 + (brush - 0.5) * 0.06;
      let rv = 0.34 + (hCell - 0.5) * 0.08;
      let mv = 0.74;
      let av = 1.0;

      // Subtle dark padded seat/grip ribs on one quadrant + tiny avionics indicator dashes
      if (cellX === 1 && cellY === 1 && (lx >= 12 && lx <= 52) && (ly & 7) < 4) {
        r *= 0.74;
        g *= 0.76;
        b *= 0.78;
        hv -= 0.08;
        rv = 0.62;
        mv = 0.25;
      } else if (cellX === 3 && cellY === 2 && ly >= 26 && ly <= 34 && (lx >= 14 && lx <= 48)) {
        if ((lx & 7) < 4) {
          r = 0.18;
          g = 0.46;
          b = 0.64;
          rv = 0.22;
          mv = 0.25;
        }
      }

      if (seam) {
        r *= 0.55;
        g *= 0.55;
        b *= 0.55;
        hv = 0.22;
        rv = 0.78;
        mv = 0.28;
        av = 0.52;
      } else if (rivet) {
        r *= 1.16;
        g *= 1.16;
        b *= 1.16;
        hv = 0.72;
        rv = 0.24;
        mv = 0.86;
      }

      px[o] = Math.max(0, Math.min(255, Math.round(r * 255)));
      px[o + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
      px[o + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
      px[o + 3] = 255;
      height[i] = hv;
      rough[i] = rv;
      metal[i] = mv;
      ao[i] = av;
    }
  }
  ctx.putImageData(imgData, 0, 0);

  if (sm.map) {
    disposeTextureCompletely(sm.map);
  }
  const mapTex = new THREE.CanvasTexture(c);
  mapTex.flipY = false;
  mapTex.wrapS = THREE.RepeatWrapping;
  mapTex.wrapT = THREE.RepeatWrapping;
  mapTex.colorSpace = THREE.SRGBColorSpace;
  mapTex.anisotropy = 8;
  mapTex.needsUpdate = true;
  sm.map = mapTex;
  sm.color.setHex(0xffffff);
  sm.envMapIntensity = 1.75;

  if (generateSecondaryMaps) {
    applyPbrMapsToJediMaterial(sm, N, N, height, rough, metal, ao, 2.2);
  } else {
    disposeTextureCompletely(sm.bumpMap);
    sm.bumpMap = null;
    sm.metalness = 0.70;
    sm.roughness = 0.36;
  }
  sm.needsUpdate = true;
}

/**
 * Upgrade baked single-material Jedi Starfighters (`eta2_yoda`, `delta7b`) out of flat specular plastic
 * by deriving a crisp Sobel + brushed-metal normalMap and physical roughnessMap/metalnessMap from the baked albedo.
 */
function enhanceBakedJediStarfighterPbr(sm: THREE.MeshStandardMaterial, generateSecondaryMaps: boolean): void {
  const tex = sm.map;
  const img = tex?.image as { width?: number; height?: number } | null | undefined;
  if (!tex || !img || !img.width || !img.height) return;
  const w = img.width;
  const h = img.height;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.drawImage(img as unknown as CanvasImageSource, 0, 0);
  const imgData = ctx.getImageData(0, 0, w, h);
  const px = imgData.data;
  const total = w * h;

  const height = new Float32Array(total);
  const rough = new Float32Array(total);
  const metal = new Float32Array(total);
  const ao = new Float32Array(total);
  const lumArr = new Float32Array(total);

  for (let i = 0, j = 0; i < total; i++, j += 4) {
    lumArr[i] = (px[j] * 0.2126 + px[j + 1] * 0.7152 + px[j + 2] * 0.0722) / 255;
  }

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const j = i * 4;
      const r0 = px[j] / 255, g0 = px[j + 1] / 255, b0 = px[j + 2] / 255;
      const lum = lumArr[i];
      const mx = Math.max(r0, g0, b0);
      const sat = (mx - Math.min(r0, g0, b0)) / Math.max(mx, 1e-3);

      // Local average luminance to detect baked panel grooves vs flat faces
      const xm = x > 1 ? x - 2 : 0;
      const xp = x < w - 2 ? x + 2 : w - 1;
      const ym = y > 1 ? y - 2 : 0;
      const yp = y < h - 2 ? y + 2 : h - 1;
      const locMean = 0.25 * (lumArr[y * w + xm] + lumArr[y * w + xp] + lumArr[ym * w + x] + lumArr[yp * w + x]);
      const crevice = Math.max(0, Math.min(1, (locMean - lum) * 4.5));

      const brush = jediValueNoise2(x * 0.22, y * 0.07, 151);
      const brushMod = (brush - 0.5) * 0.055;

      const isCanopyBaked = lum < 0.16 && sat < 0.18;
      const isBareMetal = !isCanopyBaked && sat < 0.15 && lum >= 0.20 && lum < 0.74;

      let rOut = r0, gOut = g0, bOut = b0;
      if (isCanopyBaked) {
        // Deep smoked glossy canopy glass feel on baked Jedi canopies
        rOut *= 0.76;
        gOut *= 0.80;
        bOut *= 0.88;
        height[i] = 0.56;
        rough[i] = 0.09;
        metal[i] = 0.26;
        ao[i] = 0.95;
      } else {
        rOut *= 1.0 + brushMod * 0.85;
        gOut *= 1.0 + brushMod * 0.85;
        bOut *= 1.0 + brushMod * 0.85;
        if (crevice > 0.15) {
          const cs = 1.0 - crevice * 0.22;
          rOut *= cs;
          gOut *= cs;
          bOut *= cs;
        }
        height[i] = Math.max(0.10, Math.min(0.95, 0.45 + lum * 0.35 - crevice * 0.32 + brushMod));
        if (isBareMetal) {
          metal[i] = 0.78 - crevice * 0.42;
          rough[i] = 0.23 + (1 - brush) * 0.08 + crevice * 0.45;
        } else {
          metal[i] = 0.34 - crevice * 0.18;
          rough[i] = 0.27 + (1 - brush) * 0.09 + crevice * 0.42;
        }
        ao[i] = 1.0 - crevice * 0.45;
      }

      px[j] = Math.max(0, Math.min(255, Math.round(rOut * 255)));
      px[j + 1] = Math.max(0, Math.min(255, Math.round(gOut * 255)));
      px[j + 2] = Math.max(0, Math.min(255, Math.round(bOut * 255)));
    }
  }

  ctx.putImageData(imgData, 0, 0);
  tex.image = c;
  tex.needsUpdate = true;
  sm.envMapIntensity = 2.05;

  if (generateSecondaryMaps) {
    applyPbrMapsToJediMaterial(sm, w, h, height, rough, metal, ao, 2.1);
  } else {
    disposeTextureCompletely(sm.bumpMap);
    sm.bumpMap = null;
    sm.roughness = 0.30;
    sm.metalness = 0.52;
    sm.needsUpdate = true;
  }
}

/** Rewrite the pixels of a GLB base-colour texture once at load time (image orientation and UV flags are preserved). */
function repaintTexture(
  tex: THREE.Texture | null | undefined,
  paint: (px: Uint8ClampedArray, w: number, h: number) => void,
): void {
  const img = tex?.image as { width?: number; height?: number } | null | undefined;
  if (!tex || !img || !img.width || !img.height) return;
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.drawImage(img as unknown as CanvasImageSource, 0, 0);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  paint(data.data, c.width, c.height);
  ctx.putImageData(data, 0, 0);
  tex.image = c;
  tex.needsUpdate = true;
}

/** Rasterize hull triangles into UV space so paint zones follow the real 3D hull shape (returns zone index per texel). */
function rasterizeUvZones(
  root: THREE.Object3D,
  matName: string,
  w: number,
  h: number,
  zoneOf: (x: number, y: number, z: number) => number,
): Uint8Array {
  const out = new Uint8Array(w * h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return out;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D(), new Path2D()];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const d = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material) || m.material.name !== matName) return;
    const pos = m.geometry.attributes.position;
    const uv = m.geometry.attributes.uv;
    if (!pos || !uv) return;
    const idx = m.geometry.index;
    const n = idx ? idx.count : pos.count;
    for (let i = 0; i + 2 < n; i += 3) {
      const i0 = idx ? idx.getX(i) : i;
      const i1 = idx ? idx.getX(i + 1) : i + 1;
      const i2 = idx ? idx.getX(i + 2) : i + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(m.matrixWorld);
      b.fromBufferAttribute(pos, i1).applyMatrix4(m.matrixWorld);
      d.fromBufferAttribute(pos, i2).applyMatrix4(m.matrixWorld);
      const zone = zoneOf((a.x + b.x + d.x) / 3, (a.y + b.y + d.y) / 3, (a.z + b.z + d.z) / 3);
      if (zone <= 0 || zone > paths.length) continue;
      const u0 = uv.getX(i0), u1 = uv.getX(i1), u2 = uv.getX(i2);
      const v0 = uv.getY(i0), v1 = uv.getY(i1), v2 = uv.getY(i2);
      const fu = Math.floor((u0 + u1 + u2) / 3);
      const fv = Math.floor((v0 + v1 + v2) / 3);
      const p = paths[zone - 1];
      p.moveTo((u0 - fu) * w, (v0 - fv) * h);
      p.lineTo((u1 - fu) * w, (v1 - fv) * h);
      p.lineTo((u2 - fu) * w, (v2 - fv) * h);
      p.closePath();
    }
  });
  const cols = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff'];
  for (let k = 0; k < paths.length; k++) {
    ctx.fillStyle = cols[k];
    ctx.strokeStyle = cols[k];
    ctx.lineWidth = 1.5;
    ctx.fill(paths[k], 'nonzero');
    ctx.stroke(paths[k]);
  }
  const px = ctx.getImageData(0, 0, w, h).data;
  for (let i = 0; i < out.length; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], bl = px[i * 4 + 2];
    const rHi = r > 110;
    const gHi = g > 110;
    const bHi = bl > 110;
    if (rHi && gHi && !bHi) out[i] = 4;
    else if (rHi && bHi && !gHi) out[i] = 5;
    else if (rHi && r >= g && r >= bl) out[i] = 1;
    else if (gHi && g >= bl) out[i] = 2;
    else if (bHi) out[i] = 3;
  }
  return out;
}

const FIRESPRAY_PAINT: Record<
  FiresprayLivery,
  { body: Rgb; skirt: Rgb; stripe: Rgb; collar: Rgb; wing: Rgb; wingEdge: Rgb; accent: Rgb }
> = {
  boba: {
    // Weathered olive-sage green upper hull (#4f6646)
    body: [0.310, 0.400, 0.275],
    // Weathered crimson-maroon rounded base skirt (#6e2620)
    skirt: [0.431, 0.149, 0.125],
    // Ochre-yellow spine & collar trim stripe (#c89a28)
    stripe: [0.784, 0.604, 0.157],
    // Deep sage-olive crown / cockpit housing
    collar: [0.275, 0.365, 0.245],
    // Battered warm sand-gray stabilizer wings
    wing: [0.760, 0.715, 0.615],
    // Weathered rust-maroon stabilizer edge trim
    wingEdge: [0.490, 0.265, 0.205],
    // Warm ochre-gold accent tint
    accent: [0.96, 0.78, 0.32],
  },
  jango: {
    // Clean metallic silver-steel upper hull (#c8d2de)
    body: [0.784, 0.824, 0.871],
    // Royal Mandalorian blue rounded base skirt (#1e4fa8)
    skirt: [0.118, 0.310, 0.659],
    // Cobalt-blue racing spine & trim (#2256b8)
    stripe: [0.133, 0.337, 0.722],
    // Cobalt-blue upper cockpit racing panel (#2256b8)
    collar: [0.133, 0.337, 0.722],
    // Crisp cool silver-white stabilizer wings
    wing: [0.855, 0.895, 0.955],
    // Royal cobalt-blue wing edge trim
    wingEdge: [0.133, 0.337, 0.722],
    // Deep royal blue/silver accent override
    accent: [0.16, 0.38, 0.84],
  },
};

function paintFirespray(root: THREE.Object3D, map: THREE.Texture, livery: FiresprayLivery): void {
  const pal = FIRESPRAY_PAINT[livery];
  repaintTexture(map, (px, w, h) => {
    // Zones in firespray.glb space (+Z forward hull/cockpit, -Z rounded skirt, -Y lower nose, +/-X wings):
    // 1 = rounded base skirt/saucer rim, 2 = spine & collar trim stripe, 3 = upper cockpit crown,
    // 4 = wing stabilizers, 5 = outer wing edge trim, 0 = main upper hull/nose spine
    const zones = rasterizeUvZones(root, 'firespray', w, h, (x, y, z) => {
      const ax = Math.abs(x);
      if (ax > 6.35) return 5;
      if (ax > 4.25) return 4;
      if (z < -0.15) return 1;
      if ((y < -2.4 && ax < 0.72 && z > 0.65) || (Math.abs(y - 2.3) < 0.55 && z > 0.45 && ax < 3.6)) return 2;
      if (y > 2.85 && z > 0.2) return 3;
      return 0;
    });
    for (let i = 0, j = 0; i < zones.length; i++, j += 4) {
      const r = px[j] / 255, g = px[j + 1] / 255, b = px[j + 2] / 255;
      const mx = Math.max(r, g, b);
      const sat = (mx - Math.min(r, g, b)) / Math.max(mx, 1e-3);
      const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
      // Preserve dark cockpit canopy glass & recessed panel gaps (lum <= 0.14)
      if (lum <= 0.14) continue;

      let c: Rgb | null = null;
      let k = 1;
      if (sat > 0.35 && r > b * 1.35 && mx > 0.30) {
        // Repaint warm yellow/orange trim bands cleanly per pilot livery
        c = pal.accent;
        k = Math.min(1.22, Math.max(0.45, mx / 0.78));
      } else if (sat < 0.34) {
        // Repaint ALL neutral-gray, cool slate-gray, and bright-white hull/skirt/wing panels with zero gray patches left behind
        const zone = zones[i];
        c =
          zone === 1
            ? pal.skirt
            : zone === 2
              ? pal.stripe
              : zone === 3
                ? pal.collar
                : zone === 4
                  ? pal.wing
                  : zone === 5
                    ? pal.wingEdge
                    : pal.body;
        const refLum = zone === 4 ? 0.58 : 0.46;
        k = Math.min(1.28, Math.max(0.32, lum / refLum));
      }
      if (c) {
        px[j] = Math.min(255, c[0] * k * 255);
        px[j + 1] = Math.min(255, c[1] * k * 255);
        px[j + 2] = Math.min(255, c[2] * k * 255);
      }
    }
  });
}

/**
 * Paint all 4 flat outer Eta-2 S-foil flap panels in true 3D local flap space `(z, absY)` mapped onto their
 * non-overlapping `Eta2_Body` UV trapezoids (`u in [0.614..0.835], v in [0.642..0.996]`), preserving recessed panel shade.
 */
function paintOuterEta2Flaps(
  root: THREE.Object3D,
  px: Uint8ClampedArray,
  origPx: Uint8ClampedArray,
  w: number,
  h: number,
  sampler: (z: number, absY: number) => Rgb,
): void {
  const seen = new Uint8Array(w * h);
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material) || m.material?.name !== 'Eta2_Body') return;
    const nodeName = m.name.startsWith('Wing') ? m.name : (m.parent?.name ?? '');
    if (!nodeName.startsWith('Wing')) return;
    const sideSign = nodeName.includes('Left') ? 1 : -1;
    const pos = m.geometry.attributes.position;
    const uv = m.geometry.attributes.uv;
    if (!pos || !uv) return;
    const idx = m.geometry.index;
    const n = idx ? idx.count : pos.count;

    for (let i = 0; i + 2 < n; i += 3) {
      const i0 = idx ? idx.getX(i) : i;
      const i1 = idx ? idx.getX(i + 1) : i + 1;
      const i2 = idx ? idx.getX(i + 2) : i + 2;

      const u0 = uv.getX(i0), v0 = uv.getY(i0);
      const u1 = uv.getX(i1), v1 = uv.getY(i1);
      const u2 = uv.getX(i2), v2 = uv.getY(i2);
      const uc = (u0 + u1 + u2) / 3;
      const vc = (v0 + v1 + v2) / 3;
      if (uc < 0.612 || uc > 0.836 || vc < 0.640 || vc > 0.996) continue;

      const ax0 = pos.getX(i0), ay0 = pos.getY(i0), az0 = pos.getZ(i0);
      const ax1 = pos.getX(i1), ay1 = pos.getY(i1), az1 = pos.getZ(i1);
      const ax2 = pos.getX(i2), ay2 = pos.getY(i2), az2 = pos.getZ(i2);

      const nx = (ay1 - ay0) * (az2 - az0) - (az1 - az0) * (ay2 - ay0);
      const ny = (az1 - az0) * (ax2 - ax0) - (ax1 - ax0) * (az2 - az0);
      const nz = (ax1 - ax0) * (ay2 - ay0) - (ay1 - ay0) * (ax2 - ax0);
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen < 1e-6 || (nx * sideSign) / nLen < 0.65) continue;

      const x0 = u0 * w, y0 = v0 * h;
      const x1 = u1 * w, y1 = v1 * h;
      const x2 = u2 * w, y2 = v2 * h;
      const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
      if (Math.abs(den) < 1e-3) continue;

      const bx0 = Math.max(0, Math.floor(Math.min(x0, x1, x2)) - 1);
      const bx1 = Math.min(w - 1, Math.ceil(Math.max(x0, x1, x2)) + 1);
      const by0 = Math.max(0, Math.floor(Math.min(y0, y1, y2)) - 1);
      const by1 = Math.min(h - 1, Math.ceil(Math.max(y0, y1, y2)) + 1);

      for (let py = by0; py <= by1; py++) {
        const sy = py + 0.5;
        for (let pxX = bx0; pxX <= bx1; pxX++) {
          const sx = pxX + 0.5;
          const w0 = ((y1 - y2) * (sx - x2) + (x2 - x1) * (sy - y2)) / den;
          const w1 = ((y2 - y0) * (sx - x2) + (x0 - x2) * (sy - y2)) / den;
          const w2 = 1 - w0 - w1;
          if (w0 < -0.04 || w1 < -0.04 || w2 < -0.04) continue;

          const pidx = py * w + pxX;
          if (seen[pidx]) continue;
          seen[pidx] = 1;

          const j = pidx * 4;
          const r0 = origPx[j] / 255, g0 = origPx[j + 1] / 255, b0 = origPx[j + 2] / 255;
          const lum = r0 * 0.2126 + g0 * 0.7152 + b0 * 0.0722;
          if (lum <= 0.12) continue;

          const bw0 = Math.max(0, w0), bw1 = Math.max(0, w1), bw2 = Math.max(0, w2);
          const bSum = Math.max(1e-5, bw0 + bw1 + bw2);
          const zz = (az0 * bw0 + az1 * bw1 + az2 * bw2) / bSum;
          const yy = Math.abs((ay0 * bw0 + ay1 * bw1 + ay2 * bw2) / bSum);

          const c = sampler(zz, yy);
          const k = Math.min(1.16, Math.max(0.45, lum / 0.46));
          px[j] = Math.min(255, c[0] * k * 255);
          px[j + 1] = Math.min(255, c[1] * k * 255);
          px[j + 2] = Math.min(255, c[2] * k * 255);
        }
      }
    }
  });
}

const ETA2_WING_ROUNDELS: readonly [number, number, number][] = [
  [0.1596, 0.0819, 0.023],
  [0.2520, 0.0829, 0.023],
  [0.5385, 0.4038, 0.023],
  [0.3994, 0.5083, 0.023],
];

function isInsideEta2WingEmblem(u: number, v: number): boolean {
  for (let i = 0; i < ETA2_WING_ROUNDELS.length; i++) {
    const [ru, rv, rr] = ETA2_WING_ROUNDELS[i];
    const du = u - ru;
    const dv = v - rv;
    if (du * du + dv * dv <= rr * rr) return true;
  }
  const cu = u - 0.197;
  const cv = v - 0.608;
  return cu * cu + cv * cv <= 0.025 * 0.025;
}

/** Anakin's Episode III Yellow Eta-2: Sun-Gold Yellow over dark titanium slate with 3D panels, rivets & oil weathering. */
function paintAnakinEta2(
  root: THREE.Object3D,
  sm: THREE.MeshStandardMaterial,
  isWingMap: boolean,
  generateSecondaryMaps: boolean,
): void {
  const map = sm.map;
  if (!map) return;
  const anakinYellow: Rgb = [0.855, 0.615, 0.105];
  const anakinYellowHi: Rgb = [0.915, 0.705, 0.175];
  const darkTitanium: Rgb = [0.365, 0.395, 0.445];
  const gunmetalDark: Rgb = [0.220, 0.240, 0.275];

  let aaMask: Float32Array | undefined;
  const isProtected = (u: number, v: number): boolean => {
    if (isWingMap) {
      if (isInsideEta2WingEmblem(u, v)) return true;
      return u < 0.25 && v > 0.25 && v < 0.65;
    }
    if (u >= 0.618 && u <= 0.768 && v <= 0.612) return true;
    return u >= 0.42 && u <= 0.58 && v >= 0.16 && v <= 0.42;
  };

  repaintTexture(map, (px, w, h) => {
    const origPx = px.slice();
    aaMask = smoothJediPaintBorders(
      origPx,
      w,
      h,
      isProtected,
      (r, _g, b, sat) => sat > 0.24 && r > b * 1.32,
    );
    const total = w * h;
    for (let i = 0, j = 0; i < total; i++, j += 4) {
      const r = origPx[j] / 255, g = origPx[j + 1] / 255, b = origPx[j + 2] / 255;
      const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
      if (lum <= 0.12) continue;
      const u = (i % w) / w;
      const v = Math.floor(i / w) / h;
      if (isProtected(u, v)) continue;

      const mx = Math.max(r, g, b);
      const sat = (mx - Math.min(r, g, b)) / Math.max(mx, 1e-3);
      const pm = aaMask[i];

      if (pm > 0.02 || (sat > 0.22 && r > b * 1.25)) {
        const yCol = lum > 0.52 ? anakinYellowHi : anakinYellow;
        const metalBase = lum < 0.34 ? gunmetalDark : darkTitanium;
        const kY = Math.min(1.16, Math.max(0.55, lum / 0.54));
        const kM = Math.min(1.14, Math.max(0.42, lum / 0.40));
        px[j] = Math.min(255, (metalBase[0] * kM * (1 - pm) + yCol[0] * kY * pm) * 255);
        px[j + 1] = Math.min(255, (metalBase[1] * kM * (1 - pm) + yCol[1] * kY * pm) * 255);
        px[j + 2] = Math.min(255, (metalBase[2] * kM * (1 - pm) + yCol[2] * kY * pm) * 255);
      } else if (sat <= 0.16 && (!isWingMap ? u <= 0.618 && v <= 0.615 : u < 0.75)) {
        const metalBase = lum < 0.34 ? gunmetalDark : darkTitanium;
        const k = Math.min(1.16, Math.max(0.42, lum / 0.40));
        px[j] = Math.min(255, metalBase[0] * k * 255);
        px[j + 1] = Math.min(255, metalBase[1] * k * 255);
        px[j + 2] = Math.min(255, metalBase[2] * k * 255);
      }
    }

    if (!isWingMap) {
      paintOuterEta2Flaps(root, px, origPx, w, h, (z, absY) => {
        if (Math.abs(absY) < 0.08 || z < -1.04) return gunmetalDark;
        return anakinYellow;
      });
      // Mark outer flap UV coords as painted in aaMask so paint chipping & satin enamel PBR hit them accurately
      for (let y = 0; y < h; y++) {
        const vv = y / h;
        if (vv < 0.642 || vv > 0.996) continue;
        for (let x = 0; x < w; x++) {
          const uu = x / w;
          if (uu >= 0.614 && uu <= 0.835) aaMask[y * w + x] = 1.0;
        }
      }
    }
  });

  synthesizeEta2AndDelta7Detail(
    root,
    sm,
    {
      isEta2: true,
      isWingMap,
      isDelta7Hull: false,
      bareMetalRgb: darkTitanium,
      chipMetalRgb: [0.76, 0.80, 0.84],
      paintMask: aaMask,
      isProtected,
    },
    generateSecondaryMaps,
  );
}

/**
 * Ahsoka Tano's Clone Wars Eta-2 Actis Livery (3D-space UV zone painting + full PBR weathering):
 * - Brushed pearl-titanium rear cockpit sphere & upper canopy arch (#d8d6d0)
 * - Deep weathered burgundy-maroon wings, outer S-foil flaps & forward cheeks (#7a1c22)
 * - Crisp white 8-pointed Clone Wars starburst emblem & trim border on all 4 outer S-foil flaps
 * - Bold white curved wing crests, white inner wing fangs & subtle olive-yellow cheek accent
 */
function paintAhsokaEta2(
  root: THREE.Object3D,
  sm: THREE.MeshStandardMaterial,
  isWingMap: boolean,
  generateSecondaryMaps: boolean,
): void {
  const map = sm.map;
  if (!map) return;
  const burgundyDark: Rgb = [0.465, 0.112, 0.135];
  const burgundyMid: Rgb = [0.545, 0.148, 0.172];
  const crispWhite: Rgb = [0.855, 0.852, 0.832];
  const oliveYellow: Rgb = [0.645, 0.612, 0.205];
  const gunmetal: Rgb = [0.165, 0.180, 0.205];

  const matName = isWingMap ? 'Eta2_Wings' : 'Eta2_Body';
  const shift = measureHullCoordShift(root, matName);
  const paintM = new Float32Array((map.image as { width: number }).width * (map.image as { height: number }).height);
  const isProtected = (u: number, v: number): boolean => {
    if (isWingMap) return isInsideEta2WingEmblem(u, v);
    if (u >= 0.618 && u <= 0.768 && v <= 0.612) return true;
    return u >= 0.42 && u <= 0.58 && v >= 0.16 && v <= 0.42;
  };

  repaintTexture(map, (px, w, h) => {
    const origPx = px.slice();
    const zones = rasterizeUvZones(root, matName, w, h, (x, yIn, zIn) => {
      const y = yIn - shift.dy;
      const z = zIn - shift.dz;
      const ax = Math.abs(x);
      if (isWingMap) {
        if (ax < 1.08 && z > 0.35) return 1;
        const crestCenter = 2.08 - 0.17 * (z + 0.35) + 0.14 * Math.sin((z + 1.2) * 0.65);
        if (z > -2.35 && z < 2.28 && Math.abs(ax - crestCenter) < 0.32) return 2;
        const fang1 = z > -1.85 && z < -0.55 && ax >= 0.96 && ax < 1.08 + 0.56 * (1 - Math.abs(z + 1.2) / 0.68);
        const fang2 = z > 0.45 && z < 1.85 && ax >= 0.96 && ax < 1.06 + 0.58 * (1 - Math.abs(z - 1.15) / 0.72);
        if (fang1 || fang2) return 2;
        if (ax > 0.82 && ax < 1.26 && y < 0.05 && z > -2.2 && z < 0.48) return 3;
        return 0;
      } else {
        if (ax > 0.46 && ax < 1.04 && y <= -0.02 && y > -0.22 && z > -1.78 && z < -0.52) return 3;
        if (ax < 1.05 && y <= -0.24) return 4;
        if (ax < 1.10 && (z < -1.36 || y > 0.32)) return 1;
        return 2;
      }
    });

    for (let i = 0, j = 0; i < zones.length; i++, j += 4) {
      const r = origPx[j] / 255, g = origPx[j + 1] / 255, b = origPx[j + 2] / 255;
      const mx = Math.max(r, g, b);
      const sat = (mx - Math.min(r, g, b)) / Math.max(mx, 1e-3);
      const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
      if (lum <= 0.11) continue;

      const u = (i % w) / w;
      const v = Math.floor(i / w) / h;
      if (isProtected(u, v)) continue;
      const zone = zones[i];
      let c: Rgb | null = null;
      let refLum = 0.48;
      let paintedFlag = 1.0;

      if (isWingMap) {
        if (lum < 0.34 && sat < 0.14) continue;
        if (zone === 1) {
          c = gunmetal;
          refLum = 0.38;
          paintedFlag = 0.0;
        } else if (zone === 2) {
          c = crispWhite;
          refLum = 0.62;
          paintedFlag = 0.5;
        } else if (zone === 3) {
          c = oliveYellow;
          refLum = 0.50;
        } else {
          c = lum > 0.52 ? burgundyMid : burgundyDark;
          refLum = 0.52;
        }
      } else {
        if (u >= 0.768 && v <= 0.642) {
          c = burgundyDark;
          refLum = 0.40;
        } else if (u <= 0.61 && v >= 0.78) {
          if (sat > 0.15 && r > b * 1.15) {
            c = burgundyDark;
            refLum = 0.40;
          } else {
            continue;
          }
        } else if (u >= 0.41 && u <= 0.59 && v >= 0.41 && v <= 0.57) {
          c = crispWhite;
          refLum = 0.58;
          paintedFlag = 0.0;
        } else if (zone === 1) {
          c = crispWhite;
          refLum = 0.58;
          paintedFlag = 0.0;
        } else if (zone === 3) {
          c = oliveYellow;
          refLum = 0.50;
        } else if (zone === 4) {
          c = gunmetal;
          refLum = 0.36;
          paintedFlag = 0.0;
        } else {
          c = sat > 0.18 && r > b * 1.18 ? burgundyMid : burgundyDark;
          refLum = 0.50;
        }
      }

      if (c) {
        const k = Math.min(1.16, Math.max(0.38, lum / refLum));
        px[j] = Math.min(255, c[0] * k * 255);
        px[j + 1] = Math.min(255, c[1] * k * 255);
        px[j + 2] = Math.min(255, c[2] * k * 255);
        paintM[i] = paintedFlag;
      }
    }

    if (!isWingMap) {
      paintOuterEta2Flaps(root, px, origPx, w, h, (z, absY) => {
        if (z > 0.88 || z < -0.94 || absY > 1.50 || absY < 0.15) {
          return crispWhite;
        }
        const dz = z + 0.04;
        const dy = absY - 0.82;
        const rr = Math.hypot(dz, dy);
        if (rr < 0.13) return burgundyDark;
        if (rr < 0.19) return crispWhite;
        for (let ray = 0; ray < 8; ray++) {
          const ang = ray * (Math.PI * 0.25);
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          const along = dz * ca + dy * sa;
          const perp = Math.abs(-dz * sa + dy * ca);
          const rayLen = ray % 2 === 0 ? 0.62 : 0.42;
          const halfW = ray % 2 === 0 ? 0.125 : 0.095;
          if (along > 0 && along < rayLen && perp < halfW * (1 - along / rayLen)) {
            return crispWhite;
          }
        }
        return burgundyMid;
      });
      for (let y = 0; y < h; y++) {
        const vv = y / h;
        if (vv < 0.642 || vv > 0.996) continue;
        for (let x = 0; x < w; x++) {
          const uu = x / w;
          if (uu >= 0.614 && uu <= 0.835) {
            const idx = y * w + x;
            paintM[idx] = px[idx * 4] > px[idx * 4 + 2] * 1.4 ? 1.0 : 0.4;
          }
        }
      }
    }
  });

  synthesizeEta2AndDelta7Detail(
    root,
    sm,
    {
      isEta2: true,
      isWingMap,
      isDelta7Hull: false,
      bareMetalRgb: crispWhite,
      chipMetalRgb: [0.80, 0.84, 0.88],
      paintMask: paintM,
      isProtected,
    },
    generateSecondaryMaps,
  );
}

/**
 * Shared film-grade recolor + PBR weathering pipeline for Obi-Wan Crimson (`eta2_obiwan`),
 * Obi-Wan Utapau Blue (`eta2_utapau`), Anakin Mustafar Green (`eta2_mustafar`), and Mace Purple (`eta2_mace`).
 */
function paintRecoloredEta2(
  root: THREE.Object3D,
  sm: THREE.MeshStandardMaterial,
  isWingMap: boolean,
  isYellowSource: boolean,
  primary: Rgb,
  primaryHi: Rgb,
  hullSilver: Rgb,
  flapSampler: (z: number, absY: number) => Rgb,
  generateSecondaryMaps: boolean,
): void {
  const map = sm.map;
  if (!map) return;
  let aaMask: Float32Array | undefined;
  const isProtected = (u: number, v: number): boolean => {
    if (isWingMap) {
      return isInsideEta2WingEmblem(u, v);
    }
    if (u >= 0.618 && u <= 0.768 && v <= 0.612) return true;
    return u >= 0.42 && u <= 0.58 && v >= 0.16 && v <= 0.42;
  };

  repaintTexture(map, (px, w, h) => {
    const origPx = px.slice();
    aaMask = smoothJediPaintBorders(
      origPx,
      w,
      h,
      isProtected,
      (r, _g, b, sat) => sat > 0.15 && r > b * (isYellowSource ? 1.32 : 1.15),
    );
    const total = w * h;
    for (let i = 0, j = 0; i < total; i++, j += 4) {
      const r = origPx[j] / 255, g = origPx[j + 1] / 255, b = origPx[j + 2] / 255;
      const mx = Math.max(r, g, b);
      const sat = (mx - Math.min(r, g, b)) / Math.max(mx, 1e-3);
      const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
      if (lum <= 0.12) continue;

      const u = (i % w) / w;
      const v = Math.floor(i / w) / h;
      if (isProtected(u, v)) continue;
      // Preserve ONLY the crisp white Republic kill-mark tally dashes on the wing panel without protecting maroon paint around them
      if (isWingMap && u >= 0.045 && u <= 0.098 && v >= 0.320 && v <= 0.585 && sat <= 0.22 && lum >= 0.54) {
        continue;
      }

      const pm = aaMask[i];
      const isOrigPaint = sat > 0.15 && r > b * (isYellowSource ? 1.32 : 1.15);
      const blend = isOrigPaint ? Math.max(pm, 0.92) : pm;
      if (isWingMap) {
        if (blend > 0.02) {
          const pCol = lum > 0.44 ? primaryHi : primary;
          const kP = Math.min(1.18, Math.max(0.55, lum / 0.36));
          const kS = Math.min(1.14, Math.max(0.54, lum / 0.64));
          px[j] = Math.min(255, (hullSilver[0] * kS * (1 - blend) + pCol[0] * kP * blend) * 255);
          px[j + 1] = Math.min(255, (hullSilver[1] * kS * (1 - blend) + pCol[1] * kP * blend) * 255);
          px[j + 2] = Math.min(255, (hullSilver[2] * kS * (1 - blend) + pCol[2] * kP * blend) * 255);
          aaMask[i] = blend;
        } else if (lum > 0.46 && sat <= 0.16 && u < 0.75) {
          const k = Math.min(1.15, Math.max(0.52, lum / 0.64));
          px[j] = Math.min(255, hullSilver[0] * k * 255);
          px[j + 1] = Math.min(255, hullSilver[1] * k * 255);
          px[j + 2] = Math.min(255, hullSilver[2] * k * 255);
        }
      } else {
        if (u >= 0.768 && v <= 0.642) {
          const k = Math.min(1.16, Math.max(0.55, lum / 0.36));
          px[j] = Math.min(255, primary[0] * k * 255);
          px[j + 1] = Math.min(255, primary[1] * k * 255);
          px[j + 2] = Math.min(255, primary[2] * k * 255);
          aaMask[i] = 1.0;
        } else if (blend > 0.02) {
          const kP = Math.min(1.16, Math.max(0.55, lum / 0.36));
          const kS = Math.min(1.14, Math.max(0.50, lum / 0.54));
          px[j] = Math.min(255, (hullSilver[0] * kS * (1 - blend) + primary[0] * kP * blend) * 255);
          px[j + 1] = Math.min(255, (hullSilver[1] * kS * (1 - blend) + primary[1] * kP * blend) * 255);
          px[j + 2] = Math.min(255, (hullSilver[2] * kS * (1 - blend) + primary[2] * kP * blend) * 255);
          aaMask[i] = blend;
        } else if (u <= 0.618 && v <= 0.615 && lum > 0.34 && sat <= 0.16) {
          const k = Math.min(1.14, Math.max(0.52, lum / 0.54));
          px[j] = Math.min(255, hullSilver[0] * k * 255);
          px[j + 1] = Math.min(255, hullSilver[1] * k * 255);
          px[j + 2] = Math.min(255, hullSilver[2] * k * 255);
        }
      }
    }

    if (!isWingMap) {
      paintOuterEta2Flaps(root, px, origPx, w, h, flapSampler);
      for (let y = 0; y < h; y++) {
        const vv = y / h;
        if (vv < 0.642 || vv > 0.996) continue;
        for (let x = 0; x < w; x++) {
          const uu = x / w;
          if (uu >= 0.614 && uu <= 0.835) {
            const idx = y * w + x;
            const r = px[idx * 4] / 255, g = px[idx * 4 + 1] / 255, b = px[idx * 4 + 2] / 255;
            const mx = Math.max(r, g, b);
            const st = (mx - Math.min(r, g, b)) / Math.max(mx, 1e-3);
            aaMask[idx] = st > 0.16 ? 1.0 : 0.0;
          }
        }
      }
    }
  });

  synthesizeEta2AndDelta7Detail(
    root,
    sm,
    {
      isEta2: true,
      isWingMap,
      isDelta7Hull: false,
      bareMetalRgb: hullSilver,
      chipMetalRgb: [0.82, 0.85, 0.89],
      paintMask: aaMask,
      isProtected,
    },
    generateSecondaryMaps,
  );
}

/** Obi-Wan Kenobi's Episode III Crimson-Red Eta-2 (Coruscant Opening Battle): deep crimson over brushed titanium silver. */
function paintObiWanRedEta2(
  root: THREE.Object3D,
  sm: THREE.MeshStandardMaterial,
  isWingMap: boolean,
  generateSecondaryMaps: boolean,
): void {
  const crimsonDark: Rgb = [0.475, 0.105, 0.135];
  const crimsonHi: Rgb = [0.575, 0.145, 0.175];
  const brushedSilver: Rgb = [0.710, 0.735, 0.765];
  paintRecoloredEta2(
    root,
    sm,
    isWingMap,
    false,
    crimsonDark,
    crimsonHi,
    brushedSilver,
    (z, absY) => {
      if (z > 0.92 || z < -0.96 || absY > 1.54) return crimsonDark;
      const diag = absY - 0.18 * z;
      if (z > -0.92 && z < 0.56 && (Math.abs(diag - 0.62) < 0.075 || Math.abs(diag - 1.04) < 0.075)) {
        return crimsonDark;
      }
      return brushedSilver;
    },
    generateSecondaryMaps,
  );
}

/** Anakin's Episode III Green Mustafar Eta-2: deep emerald wings, brushed titanium cockpit & flaps with 4 crimson stripes. */
function paintMustafarEta2(
  root: THREE.Object3D,
  sm: THREE.MeshStandardMaterial,
  isWingMap: boolean,
  generateSecondaryMaps: boolean,
): void {
  const forestGreen: Rgb = [0.105, 0.355, 0.210];
  const forestHi: Rgb = [0.145, 0.440, 0.270];
  const brushedSilver: Rgb = [0.690, 0.720, 0.750];
  const stripeCrimson: Rgb = [0.470, 0.120, 0.135];
  const stripeYs = [0.40, 0.68, 0.96, 1.24];
  paintRecoloredEta2(
    root,
    sm,
    isWingMap,
    false,
    forestGreen,
    forestHi,
    brushedSilver,
    (z, absY) => {
      if (z >= -0.94 && z <= 0.10) {
        for (let s = 0; s < stripeYs.length; s++) {
          if (Math.abs(absY - stripeYs[s]) < 0.046) return stripeCrimson;
        }
      }
      return brushedSilver;
    },
    generateSecondaryMaps,
  );
}

/**
 * Obi-Wan's Episode III Utapau Blue Eta-2 (matches Venator hangar & ILM studio reference):
 * rich Republic cobalt-sapphire blue (#18529F / #2670C8) over weathered brushed titanium-silver (#BBC2C9) + twin blue S-foil stripes.
 */
function paintUtapauEta2(
  root: THREE.Object3D,
  sm: THREE.MeshStandardMaterial,
  isWingMap: boolean,
  generateSecondaryMaps: boolean,
): void {
  const utapauBlue: Rgb = [0.095, 0.320, 0.625];
  const utapauBlueHi: Rgb = [0.150, 0.440, 0.785];
  const brushedTitanium: Rgb = [0.735, 0.760, 0.790];
  paintRecoloredEta2(
    root,
    sm,
    isWingMap,
    false,
    utapauBlue,
    utapauBlueHi,
    brushedTitanium,
    (z, absY) => {
      if (z > 0.92 || z < -0.96 || absY > 1.54) return utapauBlue;
      const diag = absY - 0.18 * z;
      if (z > -0.92 && z < 0.56 && (Math.abs(diag - 0.62) < 0.075 || Math.abs(diag - 1.04) < 0.075)) {
        return utapauBlue;
      }
      return brushedTitanium;
    },
    generateSecondaryMaps,
  );
}

/** Mace Windu's Eta-2: Deep Royal Amethyst Purple over weathered brushed titanium-ivory with S-foil stripes. */
function paintMaceEta2(
  root: THREE.Object3D,
  sm: THREE.MeshStandardMaterial,
  isWingMap: boolean,
  generateSecondaryMaps: boolean,
): void {
  const deepAmethyst: Rgb = [0.310, 0.145, 0.550];
  const royalAmethystHi: Rgb = [0.405, 0.205, 0.680];
  const brushedIvory: Rgb = [0.770, 0.780, 0.800];
  paintRecoloredEta2(
    root,
    sm,
    isWingMap,
    true,
    deepAmethyst,
    royalAmethystHi,
    brushedIvory,
    (z, absY) => {
      if (z > 0.92 || z < -0.96 || absY > 1.54) return deepAmethyst;
      const diag = absY - 0.18 * z;
      if (z > -0.92 && z < 0.56 && (Math.abs(diag - 0.62) < 0.075 || Math.abs(diag - 1.04) < 0.075)) {
        return deepAmethyst;
      }
      return brushedIvory;
    },
    generateSecondaryMaps,
  );
}

/** Repaint T-65B X-Wing hull (`xwing`) into Poe Dameron's Black One stealth black & orange scheme (`xwing_t70`). */
function paintBlackOneXWing(map: THREE.Texture): void {
  const stealthBlack: Rgb = [0.095, 0.105, 0.125];
  const slateTrim: Rgb = [0.18, 0.20, 0.24];
  const poeOrange: Rgb = [0.95, 0.34, 0.06];

  repaintTexture(map, (px) => {
    for (let j = 0; j < px.length; j += 4) {
      const r = px[j] / 255, g = px[j + 1] / 255, b = px[j + 2] / 255;
      const mx = Math.max(r, g, b);
      const sat = (mx - Math.min(r, g, b)) / Math.max(mx, 1e-3);
      const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
      if (lum <= 0.06) continue;

      let c: Rgb;
      let k: number;
      if (sat > 0.22 && r > g * 1.24 && r > b * 1.24) {
        c = poeOrange;
        k = Math.min(1.22, Math.max(0.55, mx / 0.52));
      } else if (lum < 0.36) {
        c = stealthBlack;
        k = Math.max(0.45, lum / 0.26);
      } else {
        c = lum > 0.62 ? stealthBlack : slateTrim;
        k = Math.min(1.35, Math.max(0.60, lum / 0.52));
      }
      px[j] = Math.min(255, c[0] * k * 255);
      px[j + 1] = Math.min(255, c[1] * k * 255);
      px[j + 2] = Math.min(255, c[2] * k * 255);
    }
  });
}

/**
 * Upgrade & repaint Delta-7 Aethersprite hull (`Delta7_hull`, `Delta7_other`) & R4 dome (`Astromech_VW`)
 * into weathered Episode II Crimson (`red`), Golden-Ochre (`yellow`), or Republic Slate-Blue (`blue`)
 * with anti-aliased wing borders and full 3D aerospace panels, rivets, edge chipping & PBR maps.
 */
function paintDelta7Color(
  root: THREE.Object3D,
  sm: THREE.MeshStandardMaterial,
  color: Delta7Color,
  isDome: boolean,
  generateSecondaryMaps: boolean,
): void {
  const map = sm.map;
  if (!map) return;
  const accentCol: Rgb =
    color === 'yellow' ? [0.85, 0.64, 0.12] : color === 'blue' ? [0.12, 0.30, 0.48] : [0.51, 0.12, 0.15];
  const deepAccent: Rgb =
    color === 'yellow' ? [0.72, 0.50, 0.08] : color === 'blue' ? [0.09, 0.22, 0.36] : [0.42, 0.09, 0.12];
  const hullWhite: Rgb =
    color === 'yellow' ? [0.84, 0.81, 0.75] : color === 'blue' ? [0.78, 0.81, 0.85] : [0.79, 0.80, 0.82];
  const domeSec: Rgb =
    color === 'yellow' ? [0.16, 0.40, 0.84] : color === 'blue' ? [0.78, 0.83, 0.90] : [0.78, 0.80, 0.84];

  const isDelta7Hull = sm.name === 'Delta7_hull';
  const isProtected = (u: number, v: number): boolean => {
    if (isDome) return true;
    if (isDelta7Hull) {
      // Preserve Republic cog roundel
      const cu = u - 0.582, cv = v - 0.702;
      if (cu * cu + cv * cv <= 0.036 * 0.036) return true;
      return false;
    }
    const c1u = u - 0.105, c1v = v - 0.855;
    const c2u = u - 0.255, c2v = v - 0.855;
    return c1u * c1u + c1v * c1v <= 0.025 * 0.025 || c2u * c2u + c2v * c2v <= 0.025 * 0.025;
  };

  let aaMask: Float32Array | undefined;
  repaintTexture(map, (px, w, h) => {
    const origPx = px.slice();
    if (!isDome) {
      aaMask = smoothJediPaintBorders(
        origPx,
        w,
        h,
        isProtected,
        (r, g, b, sat) => sat > 0.22 && r > g * 1.22 && r > b * 1.22,
      );
    }
    const total = w * h;
    for (let i = 0, j = 0; i < total; i++, j += 4) {
      const r = origPx[j] / 255, g = origPx[j + 1] / 255, b = origPx[j + 2] / 255;
      const mx = Math.max(r, g, b);
      const sat = (mx - Math.min(r, g, b)) / Math.max(mx, 1e-3);
      const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
      if (lum <= 0.10) continue;

      const u = (i % w) / w;
      const v = Math.floor(i / w) / h;

      if (isDome) {
        if (color === 'red') continue;
        let c: Rgb | null = null;
        let k = 1.0;
        if (sat > 0.22 && r > b * 1.2) {
          c = lum > 0.34 ? accentCol : domeSec;
          k = Math.min(1.22, Math.max(0.42, lum / 0.38));
        } else if (sat < 0.20 && lum > 0.50) {
          c = color === 'yellow' ? hullWhite : domeSec;
          k = Math.min(1.12, Math.max(0.58, lum / 0.72));
        }
        if (c) {
          px[j] = Math.min(255, c[0] * k * 255);
          px[j + 1] = Math.min(255, c[1] * k * 255);
          px[j + 2] = Math.min(255, c[2] * k * 255);
        }
        continue;
      }

      if (isProtected(u, v)) continue;
      // Preserve lime-green accent wedges on Delta-7
      if (sat > 0.30 && g > r * 1.05 && g > b * 1.35) continue;

      const pm = aaMask ? aaMask[i] : 0;
      if (pm > 0.02 || (sat > 0.22 && r > g * 1.22 && r > b * 1.22)) {
        const pCol = lum > 0.28 ? accentCol : deepAccent;
        const kP = Math.min(1.18, Math.max(0.46, mx / 0.64));
        const kH = Math.min(1.14, Math.max(0.54, lum / 0.72));
        px[j] = Math.min(255, (hullWhite[0] * kH * (1 - pm) + pCol[0] * kP * pm) * 255);
        px[j + 1] = Math.min(255, (hullWhite[1] * kH * (1 - pm) + pCol[1] * kP * pm) * 255);
        px[j + 2] = Math.min(255, (hullWhite[2] * kH * (1 - pm) + pCol[2] * kP * pm) * 255);
      } else if (sat < 0.20 && lum > 0.46) {
        const k = Math.min(1.14, Math.max(0.54, lum / 0.74));
        px[j] = Math.min(255, hullWhite[0] * k * 255);
        px[j + 1] = Math.min(255, hullWhite[1] * k * 255);
        px[j + 2] = Math.min(255, hullWhite[2] * k * 255);
      }
    }
  });

  if (!isDome) {
    synthesizeEta2AndDelta7Detail(
      root,
      sm,
      {
        isEta2: false,
        isWingMap: false,
        isDelta7Hull,
        bareMetalRgb: hullWhite,
        chipMetalRgb: [0.82, 0.85, 0.89],
        paintMask: aaMask,
        isProtected,
      },
      generateSecondaryMaps,
    );
  }
}

/**
 * Repaint CIS Vulture Droid (`d_vulture`) into uniform Episode I Trade Federation sandy tan-brown
 * (`vulture_tpm`) matching Canon Ep. I appearance: strips all CIS cobalt-blue stripes and hex emblems,
 * keeps panel seams subtle, and preserves gunmetal blaster pods/inner struts and dark optic slits.
 */
function paintVultureTpm(map: THREE.Texture): void {
  const hullTan: Rgb = [0.76, 0.59, 0.39];
  const gunmetal: Rgb = [0.38, 0.40, 0.44];
  const darkVoid: Rgb = [0.09, 0.09, 0.10];

  repaintTexture(map, (px, w, h) => {
    for (let y = 0; y < h; y++) {
      const v = y / h;
      for (let x = 0; x < w; x++) {
        const u = x / w;
        const j = (y * w + x) * 4;
        const r = px[j] / 255, g = px[j + 1] / 255, b = px[j + 2] / 255;
        const lum = r * 0.299 + g * 0.587 + b * 0.114;
        const blueExcess = Math.max(0, b - r);

        // Preserve crimson photoreceptor optic glow on eye texture regions if present
        if (r > 0.42 && r - Math.max(g, b) > 0.16) continue;

        let c: Rgb;
        let k: number;
        if (lum < 0.14 && blueExcess < 0.10) {
          c = darkVoid;
          k = Math.max(0.25, lum / 0.14);
        } else if (u < 0.355 && v > 0.445 && v < 0.815 && lum < 0.36 && blueExcess < 0.075) {
          c = gunmetal;
          k = 0.45 + (lum / 0.36) * 0.72;
        } else if (
          (u > 0.675 && v < 0.245 && r < 0.62) ||
          (u > 0.605 && u <= 0.680 && v < 0.080 && r < 0.56) ||
          (u > 0.730 && v < 0.230 && r < 0.72) ||
          (u > 0.860 && v < 0.310 && lum < 0.46 && blueExcess < 0.16)
        ) {
          c = gunmetal;
          k = Math.max(0.55, Math.min(1.05, 0.78 + (lum - 0.30) * 0.55));
        } else if (
          (u > 0.195 && u < 0.265 && v > 0.370 && v < 0.435) ||
          (u > 0.575 && u < 0.635 && v > 0.465 && v < 0.530)
        ) {
          c = hullTan;
          k = 0.96;
        } else {
          // Linear color-space projection orthogonal to CIS cobalt paint vector (zero stripe/halo ghosts)
          const unBlueLum = Math.min(0.96, Math.max(lum * 0.72, 1.759 * b - 0.905 * r));
          c = hullTan;
          k = Math.max(0.68, Math.min(1.04, 0.96 + (unBlueLum - 0.85) * 0.75));
        }
        px[j] = Math.min(255, c[0] * k * 255);
        px[j + 1] = Math.min(255, c[1] * k * 255);
        px[j + 2] = Math.min(255, c[2] * k * 255);
      }
    }
  });
}

/** Tint cloned walker/droid props into warm Episode I Trade Federation bronze-tan without mutating shared source materials. */
export function tintObjectToTpmBrown(root: THREE.Object3D): void {
  const matCache = new Map<THREE.Material, THREE.Material>();
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh || !m.material) return;
    const swapMat = (mat: THREE.Material): THREE.Material => {
      const hit = matCache.get(mat);
      if (hit) return hit;
      const cloned = mat.clone();
      const sm = cloned as THREE.MeshStandardMaterial;
      if (sm.color) {
        sm.color.multiply(new THREE.Color(0xc89664));
      }
      matCache.set(mat, cloned);
      return cloned;
    };
    if (Array.isArray(m.material)) {
      m.material = m.material.map(swapMat);
    } else {
      m.material = swapMat(m.material);
    }
  });
}

/** Apply the canon paint scheme & Jedi PBR upgrade to a freshly loaded GLB (preserves shader hooks). */
function paintCustomLivery(key: FotgModelKey, root: THREE.Object3D, generateSecondaryMaps = true): void {
  if (
    key !== 'firespray' &&
    key !== 'firespray_jango' &&
    key !== 'xwing_t70' &&
    key !== 'eta2_anakin' &&
    key !== 'eta2_obiwan' &&
    key !== 'eta2_ahsoka' &&
    key !== 'eta2_mace' &&
    key !== 'eta2_mustafar' &&
    key !== 'eta2_utapau' &&
    key !== 'eta2_yoda' &&
    key !== 'delta7' &&
    key !== 'delta7_yellow' &&
    key !== 'delta7_blue' &&
    key !== 'delta7b' &&
    key !== 'vulture_tpm'
  ) {
    return;
  }
  const seen = new Set<THREE.Material>();
  try {
    root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || Array.isArray(m.material) || seen.has(m.material)) return;
      const sm = m.material as THREE.MeshStandardMaterial;
      seen.add(sm);
      if (key === 'vulture_tpm') {
        if (sm.map && (sm.name === 'd_vulture' || !sm.name)) {
          paintVultureTpm(sm.map);
        }
        if (sm.emissiveMap) {
          repaintTexture(sm.emissiveMap, (px) => {
            for (let j = 0; j < px.length; j += 4) {
              // Suppress blue aft vent emissive dashes on Ep. I brown livery, keeping only crimson optic eyes
              if (px[j + 2] > px[j] + 15) {
                px[j] = 0;
                px[j + 1] = 0;
                px[j + 2] = 0;
              }
            }
          });
        }
      } else if (key === 'xwing_t70') {
        if (sm.map && sm.name === 'xwing') {
          paintBlackOneXWing(sm.map);
        }
      } else if (key === 'delta7' || key === 'delta7_yellow' || key === 'delta7_blue') {
        const dCol: Delta7Color = key === 'delta7_yellow' ? 'yellow' : key === 'delta7_blue' ? 'blue' : 'red';
        if (sm.map && (sm.name === 'Delta7_hull' || sm.name === 'Delta7_other' || sm.name === 'Astromech_VW')) {
          paintDelta7Color(root, sm, dCol, sm.name === 'Astromech_VW', generateSecondaryMaps);
        }
      } else if (key === 'eta2_yoda' || key === 'delta7b') {
        if (sm.map && !sm.transparent) {
          enhanceBakedJediStarfighterPbr(sm, generateSecondaryMaps);
        }
      } else if (key === 'eta2_anakin') {
        if (sm.name === 'Eta2_Interior') {
          upgradeEta2InteriorMaterial(sm, generateSecondaryMaps);
        } else if (sm.map && (sm.name === 'Eta2_Body' || sm.name === 'Eta2_Wings')) {
          paintAnakinEta2(root, sm, sm.name === 'Eta2_Wings', generateSecondaryMaps);
        }
      } else if (key === 'eta2_obiwan') {
        if (sm.name === 'Eta2_Interior') {
          upgradeEta2InteriorMaterial(sm, generateSecondaryMaps);
        } else if (sm.map && (sm.name === 'Eta2_Body' || sm.name === 'Eta2_Wings')) {
          paintObiWanRedEta2(root, sm, sm.name === 'Eta2_Wings', generateSecondaryMaps);
        }
      } else if (key === 'eta2_ahsoka') {
        if (sm.name === 'R2_Dome') sm.color.setRGB(0.60, 0.58, 0.54);
        else if (sm.name === 'Eta2_Interior') upgradeEta2InteriorMaterial(sm, generateSecondaryMaps);
        else if (sm.map && (sm.name === 'Eta2_Body' || sm.name === 'Eta2_Wings')) {
          paintAhsokaEta2(root, sm, sm.name === 'Eta2_Wings', generateSecondaryMaps);
        }
      } else if (key === 'eta2_mustafar') {
        if (sm.name === 'R2_Dome') sm.color.setRGB(0.24, 0.44, 0.92);
        else if (sm.name === 'Eta2_Interior') upgradeEta2InteriorMaterial(sm, generateSecondaryMaps);
        else if (sm.map && (sm.name === 'Eta2_Body' || sm.name === 'Eta2_Wings')) {
          paintMustafarEta2(root, sm, sm.name === 'Eta2_Wings', generateSecondaryMaps);
        }
      } else if (key === 'eta2_utapau') {
        if (sm.name === 'R2_Dome') sm.color.setRGB(0.68, 0.37, 0.20);
        else if (sm.name === 'Eta2_Interior') upgradeEta2InteriorMaterial(sm, generateSecondaryMaps);
        else if (sm.map && (sm.name === 'Eta2_Body' || sm.name === 'Eta2_Wings')) {
          paintUtapauEta2(root, sm, sm.name === 'Eta2_Wings', generateSecondaryMaps);
        }
      } else if (key === 'eta2_mace') {
        if (sm.name === 'R2_Dome') sm.color.setRGB(0.68, 0.54, 0.88);
        else if (sm.name === 'Eta2_Interior') upgradeEta2InteriorMaterial(sm, generateSecondaryMaps);
        else if (sm.map && (sm.name === 'Eta2_Body' || sm.name === 'Eta2_Wings')) {
          paintMaceEta2(root, sm, sm.name === 'Eta2_Wings', generateSecondaryMaps);
        }
      } else if (sm.map && sm.name === 'firespray') {
        paintFirespray(root, sm.map, key === 'firespray_jango' ? 'jango' : 'boba');
      }
    });
  } catch (e) {
    console.warn(`Livery repaint skipped (${key}):`, e);
  }
}

/** Swap an already-built Delta-7 mesh between Red, Yellow, and Blue paint schemes without geometry rebuild. */
export function applyDelta7Color(root: THREE.Object3D, color: Delta7Color): void {
  const key: FotgModelKey = color === 'yellow' ? 'delta7_yellow' : color === 'blue' ? 'delta7_blue' : 'delta7';
  const src = cache[key];
  if (src) {
    const matByName = new Map<string, THREE.MeshStandardMaterial>();
    src.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || Array.isArray(m.material)) return;
      const std = (_phongToStdMap.get(m.material as THREE.MeshPhongMaterial) ?? m.material) as THREE.MeshStandardMaterial;
      if (std.name === 'Delta7_hull' || std.name === 'Delta7_other' || std.name === 'Astromech_VW') {
        matByName.set(std.name, std);
      }
    });
    if (matByName.size > 0) {
      root.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (!m.isMesh || Array.isArray(m.material)) return;
        const std = _phongToStdMap.get(m.material as THREE.MeshPhongMaterial);
        const cur = (std ?? m.material) as THREE.MeshStandardMaterial;
        const target = matByName.get(cur.name);
        if (!target || cur === target) return;
        _origMeshMaterials.set(m, target);
        m.material = std ? getOrCreateMobilePhong(target) : target;
      });
    }
  }

  // Keep mounted R4 astromech dome harmonized with Red / Yellow / Blue Delta-7 hull livery
  const astroStyle: AstromechStyle = color === 'yellow' ? 'r4_yellow' : color === 'blue' ? 'r4_blue' : 'r4p17';
  const pal = ASTROMECH_PALETTES[astroStyle];
  const domeMesh = root.getObjectByName('AstromechDomeShell') as THREE.Mesh | undefined;
  if (domeMesh && domeMesh.material && !Array.isArray(domeMesh.material)) {
    const std = (_phongToStdMap.get(domeMesh.material as THREE.MeshPhongMaterial) ?? domeMesh.material) as THREE.MeshStandardMaterial;
    if (std.isMeshStandardMaterial) {
      std.map = getAstromechDomeTexture(astroStyle);
      std.roughnessMap = getAstromechDomeRoughnessTexture();
      std.roughness = Math.min(1.0, pal.roughness * 1.35);
      std.metalness = pal.metalness;
      std.envMapIntensity = 2.0;
      std.needsUpdate = true;
    }
  }
  const collarMesh = root.getObjectByName('AstromechCollar') as THREE.Mesh | undefined;
  if (collarMesh && collarMesh.material && !Array.isArray(collarMesh.material)) {
    const std = (_phongToStdMap.get(collarMesh.material as THREE.MeshPhongMaterial) ?? collarMesh.material) as THREE.MeshStandardMaterial;
    if (std.isMeshStandardMaterial) {
      std.color.setHex(pal.collarHex);
      std.needsUpdate = true;
    }
  }
  const ledMesh = root.getObjectByName('AstromechLed') as THREE.Mesh | undefined;
  if (ledMesh && ledMesh.material && !Array.isArray(ledMesh.material)) {
    const bm = ledMesh.material as THREE.MeshBasicMaterial;
    if (bm.color) bm.color.setHex(pal.ledHex);
  }
}

/** Canonical standard-tier hull material for one Firespray livery, or null while assets are still loading. */
function getFiresprayHullMaterial(livery: FiresprayLivery): THREE.MeshStandardMaterial | null {
  const src = cache[livery === 'jango' ? 'firespray_jango' : 'firespray'];
  let found: THREE.MeshStandardMaterial | null = null;
  src?.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (found || !m.isMesh || Array.isArray(m.material)) return;
    const std = (_phongToStdMap.get(m.material as THREE.MeshPhongMaterial) ?? m.material) as THREE.MeshStandardMaterial;
    if (std.name === 'firespray') found = std;
  });
  return found;
}

/** Swap an already built Firespray between Boba's and Jango's paint schemes (no geometry rebuild). */
export function applyFiresprayLivery(root: THREE.Object3D, livery: FiresprayLivery): void {
  const target = getFiresprayHullMaterial(livery);
  if (!target) return;
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material)) return;
    const std = _phongToStdMap.get(m.material as THREE.MeshPhongMaterial);
    const cur = (std ?? m.material) as THREE.MeshStandardMaterial;
    if (cur.name !== 'firespray' || cur === target) return;
    _origMeshMaterials.set(m, target);
    m.material = std ? getOrCreateMobilePhong(target) : target;
  });
}

export function isFotgLoaded(): boolean {
  return loaded;
}

export function getCoruscantSkyboxTexture(): THREE.Texture | null {
  return coruscantTex;
}

/**
 * Splits topologically disconnected left/right wing sub-components out of a single merged FotG `hull` Mesh
 * at asset load time into real named `WingLeft` and `WingRight` sibling Meshes pivoted at their exact hinge drums.
 */
function splitConnectedWingSubmeshes(
  root: THREE.Object3D,
  classifyComp: (minX: number, maxX: number) => 'left' | 'right' | 'hull',
  leftPivot: THREE.Vector3,
  rightPivot: THREE.Vector3,
): void {
  let hullMesh: THREE.Mesh | null = null;
  root.traverse((obj) => {
    if (!hullMesh && (obj as THREE.Mesh).isMesh) {
      hullMesh = obj as THREE.Mesh;
    }
  });
  if (!hullMesh) return;
  const hm = hullMesh as THREE.Mesh;
  const srcGeo = hm.geometry;
  const posAttr = srcGeo.attributes.position;
  if (!posAttr || posAttr.count < 3) return;

  const vCount = posAttr.count;
  const idxAttr = srcGeo.index;
  const triVertCount = idxAttr ? idxAttr.count : vCount;

  // Union-find across triangles and welded 2 mm spatial positions
  const parent = new Int32Array(vCount);
  for (let i = 0; i < vCount; i++) parent[i] = i;
  const find = (x: number): number => {
    let cur = x;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  const posWelder = new Map<string, number>();
  for (let i = 0; i < vCount; i++) {
    const k = `${Math.round(posAttr.getX(i) * 500)},${Math.round(posAttr.getY(i) * 500)},${Math.round(posAttr.getZ(i) * 500)}`;
    const prev = posWelder.get(k);
    if (prev !== undefined) union(i, prev);
    else posWelder.set(k, i);
  };

  for (let t = 0; t + 2 < triVertCount; t += 3) {
    const i0 = idxAttr ? idxAttr.getX(t) : t;
    const i1 = idxAttr ? idxAttr.getX(t + 1) : t + 1;
    const i2 = idxAttr ? idxAttr.getX(t + 2) : t + 2;
    union(i0, i1);
    union(i1, i2);
  }

  const compBounds = new Map<number, { minX: number; maxX: number }>();
  for (let i = 0; i < vCount; i++) {
    const r = find(i);
    const x = posAttr.getX(i);
    let b = compBounds.get(r);
    if (!b) {
      b = { minX: x, maxX: x };
      compBounds.set(r, b);
    } else {
      if (x < b.minX) b.minX = x;
      if (x > b.maxX) b.maxX = x;
    }
  }

  const compRole = new Map<number, 'left' | 'right' | 'hull'>();
  for (const [r, b] of compBounds.entries()) {
    compRole.set(r, classifyComp(b.minX, b.maxX));
  }

  const hullTris: number[] = [];
  const leftTris: number[] = [];
  const rightTris: number[] = [];
  for (let t = 0; t + 2 < triVertCount; t += 3) {
    const i0 = idxAttr ? idxAttr.getX(t) : t;
    const i1 = idxAttr ? idxAttr.getX(t + 1) : t + 1;
    const i2 = idxAttr ? idxAttr.getX(t + 2) : t + 2;
    const role = compRole.get(find(i0)) ?? 'hull';
    if (role === 'left') leftTris.push(i0, i1, i2);
    else if (role === 'right') rightTris.push(i0, i1, i2);
    else hullTris.push(i0, i1, i2);
  }

  if (leftTris.length === 0 || rightTris.length === 0) return;

  const buildSubGeo = (tris: number[], pivotOffset: THREE.Vector3): THREE.BufferGeometry => {
    const remap = new Int32Array(vCount).fill(-1);
    const usedOld: number[] = [];
    const newIdxArr: number[] = new Array(tris.length);
    for (let i = 0; i < tris.length; i++) {
      const oldVi = tris[i];
      let nvi = remap[oldVi];
      if (nvi < 0) {
        nvi = usedOld.length;
        remap[oldVi] = nvi;
        usedOld.push(oldVi);
      }
      newIdxArr[i] = nvi;
    }

    const out = new THREE.BufferGeometry();
    const outCount = usedOld.length;
    for (const [name, attr] of Object.entries(srcGeo.attributes)) {
      const itemSize = attr.itemSize;
      const arr = new Float32Array(outCount * itemSize);
      const isPos = name === 'position';
      for (let i = 0; i < outCount; i++) {
        const ovi = usedOld[i];
        const base = i * itemSize;
        arr[base] = attr.getX(ovi) - (isPos ? pivotOffset.x : 0);
        if (itemSize >= 2) arr[base + 1] = attr.getY(ovi) - (isPos ? pivotOffset.y : 0);
        if (itemSize >= 3) arr[base + 2] = attr.getZ(ovi) - (isPos ? pivotOffset.z : 0);
        if (itemSize >= 4) arr[base + 3] = attr.getW(ovi);
      }
      out.setAttribute(name, new THREE.BufferAttribute(arr, itemSize));
    }

    const indexBuf = outCount > 65535 ? new Uint32Array(newIdxArr) : new Uint16Array(newIdxArr);
    out.setIndex(new THREE.BufferAttribute(indexBuf, 1));
    out.computeBoundingBox();
    out.computeBoundingSphere();
    return out;
  };

  const parentObj = hm.parent ?? root;
  const zeroOff = new THREE.Vector3(0, 0, 0);
  hm.geometry = buildSubGeo(hullTris, zeroOff);

  const wingLeft = new THREE.Mesh(buildSubGeo(leftTris, leftPivot), hm.material);
  wingLeft.name = 'WingLeft';
  wingLeft.position.copy(hm.position).add(leftPivot);
  wingLeft.quaternion.copy(hm.quaternion);
  wingLeft.scale.copy(hm.scale);
  wingLeft.castShadow = hm.castShadow;
  wingLeft.receiveShadow = hm.receiveShadow;

  const wingRight = new THREE.Mesh(buildSubGeo(rightTris, rightPivot), hm.material);
  wingRight.name = 'WingRight';
  wingRight.position.copy(hm.position).add(rightPivot);
  wingRight.quaternion.copy(hm.quaternion);
  wingRight.scale.copy(hm.scale);
  wingRight.castShadow = hm.castShadow;
  wingRight.receiveShadow = hm.receiveShadow;

  parentObj.add(wingLeft, wingRight);
  srcGeo.dispose();
}

/**
 * Split Alpha-3 Nimbus V-Wing (`v-wing.glb`) vertical radiator wings from `prim[0]` into 4 named
 * sub-meshes (`WingUpperLeft`, `WingUpperRight`, `WingLowerLeft`, `WingLowerRight`) pivoted around
 * the circular rotary hubs at `(+-1.68, +0.15, -1.75)` in root space while keeping hull & side
 * laser cannon barrels intact.
 */
function splitVWingLandingWings(root: THREE.Group): void {
  let hullMesh: THREE.Mesh | null = null;
  root.traverse((obj) => {
    if (!hullMesh && (obj as THREE.Mesh).isMesh) {
      hullMesh = obj as THREE.Mesh;
    }
  });
  if (!hullMesh) return;
  const hm = hullMesh as THREE.Mesh;
  const srcGeo = hm.geometry;
  const posAttr = srcGeo.attributes.position;
  if (!posAttr || posAttr.count < 3) return;

  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(hm.matrixWorld);
  const fromRoot = new THREE.Matrix4().copy(toRoot).invert();

  const vCount = posAttr.count;
  const idxAttr = srcGeo.index;
  const triVertCount = idxAttr ? idxAttr.count : vCount;

  const parent = new Int32Array(vCount);
  for (let i = 0; i < vCount; i++) parent[i] = i;
  const find = (x: number): number => {
    let cur = x;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  const posWelder = new Map<string, number>();
  for (let i = 0; i < vCount; i++) {
    const k = `${Math.round(posAttr.getX(i) * 500)},${Math.round(posAttr.getY(i) * 500)},${Math.round(posAttr.getZ(i) * 500)}`;
    const prev = posWelder.get(k);
    if (prev !== undefined) union(i, prev);
    else posWelder.set(k, i);
  }

  for (let t = 0; t + 2 < triVertCount; t += 3) {
    const i0 = idxAttr ? idxAttr.getX(t) : t;
    const i1 = idxAttr ? idxAttr.getX(t + 1) : t + 1;
    const i2 = idxAttr ? idxAttr.getX(t + 2) : t + 2;
    union(i0, i1);
    union(i1, i2);
  }

  const tmp = new THREE.Vector3();
  const compBounds = new Map<
    number,
    { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }
  >();
  for (let i = 0; i < vCount; i++) {
    const r = find(i);
    tmp.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)).applyMatrix4(toRoot);
    let b = compBounds.get(r);
    if (!b) {
      b = { minX: tmp.x, maxX: tmp.x, minY: tmp.y, maxY: tmp.y, minZ: tmp.z, maxZ: tmp.z };
      compBounds.set(r, b);
    } else {
      if (tmp.x < b.minX) b.minX = tmp.x;
      if (tmp.x > b.maxX) b.maxX = tmp.x;
      if (tmp.y < b.minY) b.minY = tmp.y;
      if (tmp.y > b.maxY) b.maxY = tmp.y;
      if (tmp.z < b.minZ) b.minZ = tmp.z;
      if (tmp.z > b.maxZ) b.maxZ = tmp.z;
    }
  }

  type VWingPart = 'hull' | 'upperLeft' | 'upperRight' | 'lowerLeft' | 'lowerRight';
  const compRole = new Map<number, VWingPart>();
  for (const [r, b] of compBounds.entries()) {
    const minAbsX = b.minX <= 0 && b.maxX >= 0 ? 0 : Math.min(Math.abs(b.minX), Math.abs(b.maxX));
    if (minAbsX >= 1.48 && b.maxZ <= -0.90) {
      const isLeft = (b.minX + b.maxX) * 0.5 > 0;
      const isUpper = b.maxY > 0.55;
      compRole.set(
        r,
        isUpper ? (isLeft ? 'upperLeft' : 'upperRight') : (isLeft ? 'lowerLeft' : 'lowerRight'),
      );
    } else {
      compRole.set(r, 'hull');
    }
  }

  const buckets: Record<VWingPart, number[]> = {
    hull: [],
    upperLeft: [],
    upperRight: [],
    lowerLeft: [],
    lowerRight: [],
  };
  for (let t = 0; t + 2 < triVertCount; t += 3) {
    const i0 = idxAttr ? idxAttr.getX(t) : t;
    const i1 = idxAttr ? idxAttr.getX(t + 1) : t + 1;
    const i2 = idxAttr ? idxAttr.getX(t + 2) : t + 2;
    const role = compRole.get(find(i0)) ?? 'hull';
    buckets[role].push(i0, i1, i2);
  }

  if (
    buckets.upperLeft.length === 0 ||
    buckets.upperRight.length === 0 ||
    buckets.lowerLeft.length === 0 ||
    buckets.lowerRight.length === 0
  ) {
    return;
  }

  const buildSubGeo = (tris: number[], pivotOffset: THREE.Vector3): THREE.BufferGeometry => {
    const remap = new Int32Array(vCount).fill(-1);
    const usedOld: number[] = [];
    const newIdxArr: number[] = new Array(tris.length);
    for (let i = 0; i < tris.length; i++) {
      const oldVi = tris[i];
      let nvi = remap[oldVi];
      if (nvi < 0) {
        nvi = usedOld.length;
        remap[oldVi] = nvi;
        usedOld.push(oldVi);
      }
      newIdxArr[i] = nvi;
    }

    const out = new THREE.BufferGeometry();
    const outCount = usedOld.length;
    for (const [name, attr] of Object.entries(srcGeo.attributes)) {
      const itemSize = attr.itemSize;
      const arr = new Float32Array(outCount * itemSize);
      const isPos = name === 'position';
      for (let i = 0; i < outCount; i++) {
        const ovi = usedOld[i];
        const base = i * itemSize;
        arr[base] = attr.getX(ovi) - (isPos ? pivotOffset.x : 0);
        if (itemSize >= 2) arr[base + 1] = attr.getY(ovi) - (isPos ? pivotOffset.y : 0);
        if (itemSize >= 3) arr[base + 2] = attr.getZ(ovi) - (isPos ? pivotOffset.z : 0);
        if (itemSize >= 4) arr[base + 3] = attr.getW(ovi);
      }
      out.setAttribute(name, new THREE.BufferAttribute(arr, itemSize));
    }

    const indexBuf = outCount > 65535 ? new Uint32Array(newIdxArr) : new Uint16Array(newIdxArr);
    out.setIndex(new THREE.BufferAttribute(indexBuf, 1));
    out.computeBoundingBox();
    out.computeBoundingSphere();
    return out;
  };

  const leftPivotLocal = new THREE.Vector3(1.68, 0.15, -1.75).applyMatrix4(fromRoot);
  const rightPivotLocal = new THREE.Vector3(-1.68, 0.15, -1.75).applyMatrix4(fromRoot);

  const parentObj = hm.parent ?? root;
  hm.geometry = buildSubGeo(buckets.hull, new THREE.Vector3(0, 0, 0));

  const makeWingMesh = (name: string, tris: number[], pivotLocal: THREE.Vector3): THREE.Mesh => {
    const m = new THREE.Mesh(buildSubGeo(tris, pivotLocal), hm.material);
    m.name = name;
    m.position.copy(hm.position).add(pivotLocal);
    m.quaternion.copy(hm.quaternion);
    m.scale.copy(hm.scale);
    m.castShadow = hm.castShadow;
    m.receiveShadow = hm.receiveShadow;
    return m;
  };

  parentObj.add(
    makeWingMesh('WingUpperLeft', buckets.upperLeft, leftPivotLocal),
    makeWingMesh('WingUpperRight', buckets.upperRight, rightPivotLocal),
    makeWingMesh('WingLowerLeft', buckets.lowerLeft, leftPivotLocal),
    makeWingMesh('WingLowerRight', buckets.lowerRight, rightPivotLocal),
  );
  srcGeo.dispose();
}

/**
 * Reconstruct the missing two-piece teardrop bubble canopy windshield & seated Rebel pilot silhouette
 * on external `a-wing.glb` (whose transparent glass subobject was omitted from the FotG POF->GLB export).
 */
function attachAWingExternalCanopy(root: THREE.Group): void {
  let hullMesh: THREE.Mesh | null = null;
  root.traverse((o) => {
    if (!hullMesh && (o as THREE.Mesh).isMesh) hullMesh = o as THREE.Mesh;
  });
  const targetParent = hullMesh ? ((hullMesh as THREE.Mesh).parent ?? root) : root;

  // Measured millimeter sill/arch stations [z, halfWidth, sillY, topY] along a-wing.glb cockpit tub
  const ctrl: readonly [number, number, number, number][] = [
    [-1.34, 0.480, 0.680, 1.270],
    [-1.00, 0.530, 0.680, 1.335],
    [-0.55, 0.562, 0.682, 1.405],
    [-0.10, 0.572, 0.690, 1.468],
    [0.25, 0.576, 0.696, 1.448],
    [0.50, 0.576, 0.702, 1.418], // transverse canopy hoop arch
    [0.92, 0.570, 0.696, 1.355],
    [1.36, 0.558, 0.688, 1.258],
    [1.82, 0.534, 0.670, 1.115],
    [2.22, 0.484, 0.642, 0.955],
    [2.60, 0.412, 0.608, 0.785],
    [2.86, 0.308, 0.574, 0.646],
    [3.04, 0.195, 0.550, 0.560], // forward nose coaming apex
  ];

  const sampleStation = (u: number): [number, number, number, number] => {
    const f = Math.max(0, Math.min(ctrl.length - 1.0001, u * (ctrl.length - 1)));
    const i0 = Math.floor(f);
    const t = f - i0;
    const s = t * t * (3 - 2 * t);
    const a = ctrl[i0];
    const b = ctrl[Math.min(ctrl.length - 1, i0 + 1)];
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * s,
      a[2] + (b[2] - a[2]) * s,
      a[3] + (b[3] - a[3]) * s,
    ];
  };

  const nz = 28;
  const nx = 22;
  const positions = new Float32Array((nz + 1) * (nx + 1) * 3);
  const indices: number[] = [];
  let pOff = 0;
  for (let iz = 0; iz <= nz; iz++) {
    const [z, hw, sillY, topY] = sampleStation(iz / nz);
    const spanY = Math.max(0.008, topY - sillY);
    for (let ix = 0; ix <= nx; ix++) {
      const theta = ((ix / nx) * 2 - 1) * (Math.PI * 0.5);
      const x = Math.sin(theta) * hw;
      const arch = Math.pow(Math.max(0, Math.cos(theta)), 0.80);
      const y = sillY + spanY * arch;
      positions[pOff++] = x;
      positions[pOff++] = y;
      positions[pOff++] = z;
    }
  }
  const rowStride = nx + 1;
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const a = iz * rowStride + ix;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const glassGeo = new THREE.BufferGeometry();
  glassGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  glassGeo.setIndex(indices);
  glassGeo.computeVertexNormals();

  const glassMat = new THREE.MeshStandardMaterial({
    name: 'awing_canopy_glass',
    color: 0x0b1522,
    emissive: 0x071422,
    emissiveIntensity: 0.24,
    roughness: 0.05,
    metalness: 0.22,
    envMapIntensity: 2.65,
    transparent: true,
    opacity: 0.88,
    depthWrite: true,
    side: THREE.DoubleSide,
  });

  const canopyWrap = new THREE.Group();
  canopyWrap.name = 'AWingCanopyGroup';
  if (hullMesh) {
    const hm = hullMesh as THREE.Mesh;
    canopyWrap.position.copy(hm.position);
    canopyWrap.quaternion.copy(hm.quaternion);
    canopyWrap.scale.copy(hm.scale);
  }

  const glassMesh = new THREE.Mesh(glassGeo, glassMat);
  glassMesh.name = 'AWingCanopyGlass';
  canopyWrap.add(glassMesh);

  // Transverse tilt-up windshield arch frame at z = +0.50 & forward nose brow trim
  const frameMat = new THREE.MeshStandardMaterial({
    name: 'awing_canopy_frame',
    color: 0x7b838e,
    roughness: 0.30,
    metalness: 0.78,
  });
  const hoopPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 18; i++) {
    const th = ((i / 18) * 2 - 1) * (Math.PI * 0.5);
    hoopPts.push(
      new THREE.Vector3(
        Math.sin(th) * 0.582,
        0.70 + 0.724 * Math.pow(Math.max(0, Math.cos(th)), 0.80),
        0.50,
      ),
    );
  }
  const hoopGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hoopPts), 18, 0.036, 8, false);
  canopyWrap.add(new THREE.Mesh(hoopGeo, frameMat));

  // Seated Rebel A-Wing pilot silhouette (flight torso + white/crimson flight helmet & dark blast visor)
  const suitMat = new THREE.MeshStandardMaterial({
    name: 'awing_pilot_suit',
    color: 0x2a4032,
    roughness: 0.65,
    metalness: 0.15,
  });
  const helmetMat = new THREE.MeshStandardMaterial({
    name: 'awing_pilot_helmet',
    color: 0xd8dce2,
    roughness: 0.26,
    metalness: 0.35,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    name: 'awing_pilot_visor',
    color: 0x080c12,
    roughness: 0.08,
    metalness: 0.45,
  });
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.36, 0.34), suitMat);
  torso.position.set(0, 0.78, -0.06);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.165, 14, 12), helmetMat);
  helmet.position.set(0, 1.07, -0.02);
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 10), visorMat);
  visor.scale.set(0.95, 0.58, 0.85);
  visor.position.set(0, 1.08, 0.055);
  const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.54, 0.14), frameMat);
  headrest.position.set(0, 0.96, -0.30);
  canopyWrap.add(torso, helmet, visor, headrest);

  targetParent.add(canopyWrap);
}

/**
 * Extract the ARC-170 dorsal aft twin-barrel laser turret out of `arc170.glb`'s merged `hull` mesh
 * into an articulated 2-axis mount (`Arc170TailYaw` -> `Arc170TailPitch`), rotating the twin barrels
 * -90 deg around X from their FreeSpace 2 POF vertical (+Y) bind pose to a natural horizontal aft (-Z) aim!
 */
function splitArc170TailTurret(root: THREE.Group): void {
  // Multi-material GLBs split `hull` into a Group with `hull_1` / `hull_2` child meshes;
  // always pick the largest `hull` / `hull_*` mesh so pilot/glass primitives are never mistaken for the hull.
  let hullMesh: THREE.Mesh | null = null;
  let hullVertCount = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if (m.name === 'hull' || m.name.startsWith('hull_')) {
      const cnt = (m.geometry?.getAttribute('position') as THREE.BufferAttribute | undefined)?.count ?? 0;
      if (cnt > hullVertCount) {
        hullVertCount = cnt;
        hullMesh = m;
      }
    }
  });
  if (!hullMesh) {
    let bestCnt = 0;
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const cnt = (m.geometry?.getAttribute('position') as THREE.BufferAttribute | undefined)?.count ?? 0;
      if (cnt > bestCnt) {
        bestCnt = cnt;
        hullMesh = m;
      }
    });
  }
  if (!hullMesh) return;
  const hm = hullMesh as THREE.Mesh;
  const srcGeo = hm.geometry;
  const posAttr = srcGeo.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!posAttr) return;

  const idxAttr = srcGeo.getIndex();
  const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);
  if (triCount <= 0) return;

  const getVi = (k: number) => (idxAttr ? idxAttr.getX(k) : k);
  const posToTris = new Map<string, number[]>();
  for (let t = 0; t < triCount; t++) {
    for (let j = 0; j < 3; j++) {
      const vi = getVi(t * 3 + j);
      const key = `${Math.round(posAttr.getX(vi) * 1000)},${Math.round(posAttr.getY(vi) * 1000)},${Math.round(posAttr.getZ(vi) * 1000)}`;
      let arr = posToTris.get(key);
      if (!arr) {
        arr = [];
        posToTris.set(key, arr);
      }
      arr.push(t);
    }
  }

  const visited = new Uint8Array(triCount);
  const hullTris: number[] = [];
  const yawBaseTris: number[] = [];
  const barrelTris: number[] = [];
  const queue = new Int32Array(triCount);

  for (let t0 = 0; t0 < triCount; t0++) {
    if (visited[t0]) continue;
    let qHead = 0;
    let qTail = 0;
    queue[qTail++] = t0;
    visited[t0] = 1;

    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    const comp: number[] = [];

    while (qHead < qTail) {
      const t = queue[qHead++];
      comp.push(t);
      for (let j = 0; j < 3; j++) {
        const vi = getVi(t * 3 + j);
        const x = posAttr.getX(vi);
        const y = posAttr.getY(vi);
        const z = posAttr.getZ(vi);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;

        const key = `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
        const nbrs = posToTris.get(key);
        if (nbrs) {
          for (let n = 0; n < nbrs.length; n++) {
            const nt = nbrs[n];
            if (!visited[nt]) {
              visited[nt] = 1;
              queue[qTail++] = nt;
            }
          }
        }
      }
    }

    // All 7 dorsal tail-turret sub-components sit strictly inside |X| < 0.50, minY > 1.05, Z in [-5.05, -4.05]
    if (minX > -0.50 && maxX < 0.50 && minY > 1.05 && maxZ < -4.05 && minZ > -5.05) {
      if (minY >= 1.38) {
        for (let k = 0; k < comp.length; k++) barrelTris.push(comp[k]);
      } else {
        for (let k = 0; k < comp.length; k++) yawBaseTris.push(comp[k]);
      }
    } else {
      for (let k = 0; k < comp.length; k++) hullTris.push(comp[k]);
    }
  }

  if (barrelTris.length === 0) return;

  const normAttr = srcGeo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const uvAttr = srcGeo.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const buildSubGeo = (tris: number[], pivot: THREE.Vector3, rotNeg90X = false): THREE.BufferGeometry => {
    const vCount = tris.length * 3;
    const pArr = new Float32Array(vCount * 3);
    const nArr = normAttr ? new Float32Array(vCount * 3) : null;
    const uArr = uvAttr ? new Float32Array(vCount * 2) : null;
    let pOff = 0, uOff = 0;
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i];
      for (let j = 0; j < 3; j++) {
        const vi = getVi(t * 3 + j);
        const lx = posAttr.getX(vi) - pivot.x;
        const ly = posAttr.getY(vi) - pivot.y;
        const lz = posAttr.getZ(vi) - pivot.z;
        if (rotNeg90X) {
          // Rotate -90 deg around X: (x, y, z) -> (x, z, -y) so +Y barrels point straight aft (-Z)!
          pArr[pOff] = lx;
          pArr[pOff + 1] = lz;
          pArr[pOff + 2] = -ly;
        } else {
          pArr[pOff] = lx;
          pArr[pOff + 1] = ly;
          pArr[pOff + 2] = lz;
        }
        if (nArr && normAttr) {
          const nx = normAttr.getX(vi);
          const ny = normAttr.getY(vi);
          const nz = normAttr.getZ(vi);
          if (rotNeg90X) {
            nArr[pOff] = nx;
            nArr[pOff + 1] = nz;
            nArr[pOff + 2] = -ny;
          } else {
            nArr[pOff] = nx;
            nArr[pOff + 1] = ny;
            nArr[pOff + 2] = nz;
          }
        }
        if (uArr && uvAttr) {
          uArr[uOff++] = uvAttr.getX(vi);
          uArr[uOff++] = uvAttr.getY(vi);
        }
        pOff += 3;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
    if (nArr) g.setAttribute('normal', new THREE.BufferAttribute(nArr, 3));
    else g.computeVertexNormals();
    if (uArr) g.setAttribute('uv', new THREE.BufferAttribute(uArr, 2));
    return g;
  };

  const parentObj = hm.parent ?? root;
  const zeroOff = new THREE.Vector3(0, 0, 0);
  const yawPivot = new THREE.Vector3(0.0, 1.326, -4.543);
  const pitchPivot = new THREE.Vector3(0.0, 1.710, -4.3055);

  hm.geometry = buildSubGeo(hullTris, zeroOff, false);

  const yawGroup = new THREE.Group();
  yawGroup.name = 'Arc170TailYaw';
  yawGroup.position.copy(hm.position).add(yawPivot);
  yawGroup.quaternion.copy(hm.quaternion);
  yawGroup.scale.copy(hm.scale);

  if (yawBaseTris.length > 0) {
    const baseMesh = new THREE.Mesh(buildSubGeo(yawBaseTris, yawPivot, false), hm.material);
    baseMesh.name = 'Arc170TailBaseMesh';
    baseMesh.castShadow = hm.castShadow;
    baseMesh.receiveShadow = hm.receiveShadow;
    yawGroup.add(baseMesh);
  }

  const pitchGroup = new THREE.Group();
  pitchGroup.name = 'Arc170TailPitch';
  pitchGroup.position.copy(pitchPivot).sub(yawPivot);
  const barrelMesh = new THREE.Mesh(buildSubGeo(barrelTris, pitchPivot, true), hm.material);
  barrelMesh.name = 'Arc170TailBarrelsMesh';
  barrelMesh.castShadow = hm.castShadow;
  barrelMesh.receiveShadow = hm.receiveShadow;
  pitchGroup.add(barrelMesh);

  // Millimeter-exact muzzle tip anchors on the twin aft barrels (pointing along -Z after -90 deg X rest fix)
  const muzL = new THREE.Object3D();
  muzL.name = 'Arc170TailMuzzleL';
  muzL.position.set(-0.119, 0.0, -1.98);
  const muzR = new THREE.Object3D();
  muzR.name = 'Arc170TailMuzzleR';
  muzR.position.set(0.119, 0.0, -1.98);
  pitchGroup.add(muzL, muzR);

  yawGroup.add(pitchGroup);
  parentObj.add(yawGroup);
  srcGeo.dispose();
}

/**
 * Reconstruct the missing Alpha-3 Nimbus V-Wing external canopy windshield glass, gunmetal frame struts,
 * and seated Clone V-Wing pilot on `v-wing.glb` (whose transparent glass subobject was omitted from the FotG export).
 */
function attachVWingExternalCanopy(root: THREE.Group): void {
  let hullMesh: THREE.Mesh | null = null;
  root.traverse((o) => {
    if (!hullMesh && (o as THREE.Mesh).isMesh) hullMesh = o as THREE.Mesh;
  });
  const targetParent = hullMesh ? ((hullMesh as THREE.Mesh).parent ?? root) : root;

  // Measured hull-local cockpit rim stations [z, halfWidth, sillY, topY] from raised spine (-0.22) to nose coaming (+1.68)
  const ctrl: readonly [number, number, number, number][] = [
    [-0.24, 0.375, 0.30, 1.125],
    [-0.02, 0.440, 0.24, 1.075],
    [0.24, 0.515, 0.20, 0.995],
    [0.52, 0.535, 0.18, 0.875],
    [0.80, 0.534, 0.17, 0.720], // main transverse canopy frame arch
    [1.08, 0.465, 0.13, 0.520],
    [1.34, 0.345, 0.07, 0.295],
    [1.54, 0.205, 0.02, 0.125],
    [1.68, 0.080, -0.01, 0.015], // forward nose coaming apex
  ];

  const sampleStation = (u: number): [number, number, number, number] => {
    const f = Math.max(0, Math.min(ctrl.length - 1.0001, u * (ctrl.length - 1)));
    const i0 = Math.floor(f);
    const t = f - i0;
    const s = t * t * (3 - 2 * t);
    const a = ctrl[i0];
    const b = ctrl[Math.min(ctrl.length - 1, i0 + 1)];
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * s,
      a[2] + (b[2] - a[2]) * s,
      a[3] + (b[3] - a[3]) * s,
    ];
  };

  const nz = 24;
  const nx = 18;
  const positions = new Float32Array((nz + 1) * (nx + 1) * 3);
  const indices: number[] = [];
  let pOff = 0;
  for (let iz = 0; iz <= nz; iz++) {
    const [z, hw, sillY, topY] = sampleStation(iz / nz);
    const spanY = Math.max(0.01, topY - sillY);
    for (let ix = 0; ix <= nx; ix++) {
      const theta = ((ix / nx) * 2 - 1) * (Math.PI * 0.5);
      const x = Math.sin(theta) * hw;
      const arch = Math.pow(Math.max(0, Math.cos(theta)), 0.74);
      const y = sillY + spanY * arch;
      positions[pOff++] = x;
      positions[pOff++] = y;
      positions[pOff++] = z;
    }
  }
  const rowStride = nx + 1;
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const a = iz * rowStride + ix;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const glassGeo = new THREE.BufferGeometry();
  glassGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  glassGeo.setIndex(indices);
  glassGeo.computeVertexNormals();

  const glassMat = new THREE.MeshStandardMaterial({
    name: 'vwing_canopy_glass',
    color: 0x0b1624,
    emissive: 0x081626,
    emissiveIntensity: 0.24,
    roughness: 0.05,
    metalness: 0.24,
    envMapIntensity: 2.65,
    transparent: true,
    opacity: 0.86,
    depthWrite: true,
    side: THREE.DoubleSide,
  });

  const canopyWrap = new THREE.Group();
  canopyWrap.name = 'VWingCanopyGroup';
  if (hullMesh) {
    const hm = hullMesh as THREE.Mesh;
    canopyWrap.position.copy(hm.position);
    canopyWrap.quaternion.copy(hm.quaternion);
    canopyWrap.scale.copy(hm.scale);
  }

  const glassMesh = new THREE.Mesh(glassGeo, glassMat);
  glassMesh.name = 'VWingCanopyGlass';
  canopyWrap.add(glassMesh);

  // Republic Alpha-3 Nimbus gunmetal canopy framing: transverse arch rib + twin raked windscreen struts
  const frameMat = new THREE.MeshStandardMaterial({
    name: 'vwing_canopy_frame',
    color: 0x5c6470,
    roughness: 0.34,
    metalness: 0.76,
  });
  for (const archZ of [0.22, 0.80]) {
    const uArch = (archZ - ctrl[0][0]) / (ctrl[ctrl.length - 1][0] - ctrl[0][0]);
    const [, hw, sillY, topY] = sampleStation(uArch);
    const hoopPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 16; i++) {
      const th = ((i / 16) * 2 - 1) * (Math.PI * 0.5);
      hoopPts.push(
        new THREE.Vector3(
          Math.sin(th) * (hw + 0.012),
          sillY + (topY - sillY + 0.014) * Math.pow(Math.max(0, Math.cos(th)), 0.74),
          archZ,
        ),
      );
    }
    canopyWrap.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hoopPts), 16, 0.028, 7, false), frameMat));
  }
  for (const side of [-1, 1]) {
    const strutPts = [
      new THREE.Vector3(side * 0.21, 0.85, 0.22),
      new THREE.Vector3(side * 0.24, 0.62, 0.80),
      new THREE.Vector3(side * 0.16, 0.26, 1.34),
      new THREE.Vector3(side * 0.06, 0.02, 1.66),
    ];
    canopyWrap.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(strutPts), 12, 0.022, 6, false), frameMat));
  }

  // Seated Republic Clone V-Wing Pilot inside the cockpit tub (dark flight suit + white/maroon sealed Clone helmet)
  const suitMat = new THREE.MeshStandardMaterial({
    name: 'vwing_pilot_suit',
    color: 0x262a32,
    roughness: 0.65,
    metalness: 0.15,
  });
  const helmetMat = new THREE.MeshStandardMaterial({
    name: 'vwing_pilot_helmet',
    color: 0xe2e6ec,
    roughness: 0.28,
    metalness: 0.30,
  });
  const maroonMat = new THREE.MeshStandardMaterial({
    name: 'vwing_pilot_crest',
    color: 0x7c1d22,
    roughness: 0.36,
    metalness: 0.22,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    name: 'vwing_pilot_visor',
    color: 0x070a10,
    roughness: 0.08,
    metalness: 0.45,
  });
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.36, 0.32), suitMat);
  torso.position.set(0, 0.38, 0.32);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 12), helmetMat);
  helmet.position.set(0, 0.67, 0.34);
  const crest = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.07, 0.22), maroonMat);
  crest.position.set(0, 0.81, 0.32);
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.135, 12, 10), visorMat);
  visor.scale.set(0.95, 0.56, 0.85);
  visor.position.set(0, 0.68, 0.415);
  const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.52, 0.14), frameMat);
  headrest.position.set(0, 0.56, 0.08);
  canopyWrap.add(torso, helmet, crest, visor, headrest);

  // Seal the hollow aft dorsal channel under the floating R2 astromech dome (hull-local z in [-1.76..-0.22])
  // with a watertight Republic dorsal deck, sloped aft spine fairing, and beveled astromech socket collar.
  const deckMat = new THREE.MeshStandardMaterial({
    name: 'vwing_hull_deck',
    color: 0xc2c8d0,
    roughness: 0.48,
    metalness: 0.36,
    envMapIntensity: 1.25,
  });
  attachStarshipMetalShader(deckMat, 4.2, false);
  const darkWellMat = new THREE.MeshStandardMaterial({
    name: 'vwing_droid_well',
    color: 0x1a1e26,
    roughness: 0.68,
    metalness: 0.35,
  });

  const deckStations: readonly [number, number, number, number][] = [
    [-0.22, 0.41, -0.32, 0.66],
    [-0.50, 0.40, -0.44, 0.61],
    [-0.81, 0.39, -0.46, 0.585],
    [-1.12, 0.37, -0.46, 0.57],
    [-1.44, 0.33, -0.45, 0.54],
    [-1.76, 0.29, -0.42, 0.50],
  ];
  const deckVerts: number[] = [];
  const deckIdx: number[] = [];
  const pushDeckBox = (
    z0: number, hw0: number, b0: number, t0: number,
    z1: number, hw1: number, b1: number, t1: number,
  ) => {
    const vBase = deckVerts.length / 3;
    const crown0 = t0 + 0.04;
    const crown1 = t1 + 0.04;
    // 6-point cross-section (bottom-L, top-L, crown, top-R, bottom-R, bottom-mid) -> watertight hull fairing
    deckVerts.push(
      -hw0, b0, z0,  -hw0, t0, z0,  0, crown0, z0,  hw0, t0, z0,  hw0, b0, z0,
      -hw1, b1, z1,  -hw1, t1, z1,  0, crown1, z1,  hw1, t1, z1,  hw1, b1, z1,
    );
    const quad = (a: number, b: number, c: number, d: number) => {
      deckIdx.push(vBase + a, vBase + b, vBase + c, vBase + a, vBase + c, vBase + d);
    };
    quad(0, 1, 6, 5); // left wall
    quad(1, 2, 7, 6); // upper-left deck bevel
    quad(2, 3, 8, 7); // upper-right deck bevel
    quad(3, 4, 9, 8); // right wall
    quad(4, 0, 5, 9); // bottom seal
  };
  for (let i = 0; i < deckStations.length - 1; i++) {
    const s0 = deckStations[i];
    const s1 = deckStations[i + 1];
    pushDeckBox(s0[0], s0[1], s0[2], s0[3], s1[0], s1[1], s1[2], s1[3]);
  }
  // Front & aft end-caps
  deckIdx.push(0, 4, 3, 0, 3, 2, 0, 2, 1);
  const lastBase = (deckStations.length - 2) * 10 + 5;
  deckIdx.push(lastBase, lastBase + 1, lastBase + 2, lastBase, lastBase + 2, lastBase + 3, lastBase, lastBase + 3, lastBase + 4);

  const deckGeo = new THREE.BufferGeometry();
  deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckVerts, 3));
  deckGeo.setIndex(deckIdx);
  deckGeo.computeVertexNormals();
  const deckMesh = new THREE.Mesh(deckGeo, deckMat);
  deckMesh.name = 'VWingDorsalDeck';
  canopyWrap.add(deckMesh);

  // Armored astromech socket well + beveled gunmetal ring collar cradling the R2 dome (center z = -0.807, y = 0.585)
  const droidZ = -0.807;
  const socketWell = new THREE.Mesh(new THREE.CylinderGeometry(0.252, 0.245, 0.44, 20), darkWellMat);
  socketWell.position.set(0, 0.39, droidZ);
  const socketCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.278, 0.332, 0.13, 22), deckMat);
  socketCollar.position.set(0, 0.565, droidZ);
  const socketBezel = new THREE.Mesh(
    new THREE.TorusGeometry(0.270, 0.025, 8, 24).rotateX(Math.PI * 0.5),
    frameMat,
  );
  socketBezel.position.set(0, 0.625, droidZ);
  const spineFairing = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.22, 0.36), frameMat);
  spineFairing.position.set(0, 0.64, -0.34);
  spineFairing.rotation.x = 0.22;
  canopyWrap.add(socketWell, socketCollar, socketBezel, spineFairing);

  targetParent.add(canopyWrap);
}

/**
 * Add subtle curved interior aerospace windshield glass reflection to first-person `cockpits/awing.glb`
 * (matching the existing sculpted A-Wing canopy arch & latch handles without obstructing pilot sightlines).
 */
function attachAWingCockpitCanopy(root: THREE.Group): void {
  const fpCtrl: readonly [number, number, number, number][] = [
    [-0.45, 0.355, -0.10, 0.320],
    [-0.10, 0.366, -0.095, 0.358],
    [0.20, 0.368, -0.090, 0.368],
    [0.55, 0.352, -0.098, 0.312],
    [0.88, 0.310, -0.118, 0.195],
    [1.12, 0.230, -0.140, 0.035],
    [1.21, 0.175, -0.150, -0.125],
  ];
  const nz = 14;
  const nx = 16;
  const pos = new Float32Array((nz + 1) * (nx + 1) * 3);
  const idx: number[] = [];
  let po = 0;
  for (let iz = 0; iz <= nz; iz++) {
    const f = (iz / nz) * (fpCtrl.length - 1);
    const i0 = Math.min(fpCtrl.length - 2, Math.floor(f));
    const t = f - i0;
    const a = fpCtrl[i0];
    const b = fpCtrl[i0 + 1];
    const z = a[0] + (b[0] - a[0]) * t;
    const hw = a[1] + (b[1] - a[1]) * t;
    const sy = a[2] + (b[2] - a[2]) * t;
    const ty = a[3] + (b[3] - a[3]) * t;
    for (let ix = 0; ix <= nx; ix++) {
      const th = ((ix / nx) * 2 - 1) * (Math.PI * 0.5);
      pos[po++] = Math.sin(th) * hw;
      pos[po++] = sy + Math.max(0.01, ty - sy) * Math.pow(Math.max(0, Math.cos(th)), 0.82);
      pos[po++] = z;
    }
  }
  const rs = nx + 1;
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const a = iz * rs + ix;
      const b = a + 1;
      const c = a + rs;
      const d = c + 1;
      idx.push(a, d, b, a, c, d); // inward-facing normals for 1st-person interior dome
    }
  }
  const fpGlassGeo = new THREE.BufferGeometry();
  fpGlassGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  fpGlassGeo.setIndex(idx);
  fpGlassGeo.computeVertexNormals();
  const fpGlassMat = createCurvedCanopyGlassMaterial('awing_fp_canopy_glass', 'bubble_hoop', 0x7cb8ea);
  const fpGlassMesh = new THREE.Mesh(fpGlassGeo, fpGlassMat);
  fpGlassMesh.frustumCulled = false;
  root.add(fpGlassMesh);
}

function pushExecutorQuad(
  arr: number[],
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  dx: number, dy: number, dz: number,
  wx: number, wy: number, wz: number,
): void {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  if (nx * wx + ny * wy + nz * wz >= 0) {
    arr.push(
      ax, ay, az, bx, by, bz, cx, cy, cz,
      ax, ay, az, cx, cy, cz, dx, dy, dz,
    );
  } else {
    arr.push(
      ax, ay, az, dx, dy, dz, cx, cy, cz,
      ax, ay, az, cx, cy, cz, bx, by, bz,
    );
  }
}

function makeExecutorBufferMesh(pos: number[], mat: THREE.Material): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const cnt = pos.length / 3;
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(cnt * 2), 2));
  const m = new THREE.Mesh(g, mat);
  m.castShadow = false;
  m.receiveShadow = true;
  return m;
}

/**
 * Watertight ILM hull plating shell calibrated strictly to measured executor.glb stations.
 * Replaces the broken sparse outer primitives (which left 40% of the dagger deck missing and inverted)
 * while keeping the molded rim ribs, 3D cityscape canyons, ventral structures, and all 13 stern bells 100% open.
 */
function buildExecutorWatertightHull(armorMat: THREE.Material, trenchMat: THREE.Material): THREE.Group {
  const grp = new THREE.Group();
  grp.name = 'executor-watertight-shell';
  const armorPos: number[] = [];
  const trenchPos: number[] = [];

  // Full bow-to-stern outer dagger contour & rim coordinates calibrated to executor.glb prim 9/10/11
  const outerRimX = (z: number): number => {
    if (z >= 116) {
      const t = Math.max(0, Math.min(1, (354.5 - z) / (354.5 - 116)));
      return t * 42.6;
    }
    if (z >= -198) {
      const t = Math.max(0, Math.min(1, (116 - z) / (116 + 198)));
      return 42.6 + t * (89.8 - 42.6);
    }
    return 89.8;
  };
  const outerRimBotY = (z: number): number => {
    const t = Math.max(0, Math.min(1, (354.5 - z) / (354.5 + 198)));
    return -12.8 - t * 1.9;
  };
  const keelYAt = (z: number): number => {
    if (z >= 210) {
      const t = Math.max(0, Math.min(1, (354.5 - z) / (354.5 - 210)));
      return -12.9 - t * 3.0;
    }
    if (z >= 10) {
      const t = (210 - z) / 200;
      return -15.9 - t * 4.5;
    }
    if (z >= -145) {
      const t = (10 - z) / 155;
      return -20.4 - t * 4.0;
    }
    const t = Math.max(0, Math.min(1, (-145 - z) / 40));
    return -24.4 + t * 0.7;
  };

  // 1. Dorsal Bow Nose Dagger (z = 354.5 -> 116)
  const bowStations: [number, number, number][] = [
    [354.5, 0.0, -0.16],
    [340, 4.2, 0.45],
    [310, 9.6, 1.05],
    [260, 17.8, 1.95],
    [210, 26.2, 3.05],
    [160, 34.4, 4.10],
    [116, 42.6, 5.10],
  ];
  for (let i = 0; i < bowStations.length - 1; i++) {
    const [z0, x0, ry0] = bowStations[i];
    const [z1, x1, ry1] = bowStations[i + 1];
    for (const s of [1, -1]) {
      pushExecutorQuad(
        armorPos,
        0, ry0, z0,
        s * x0, -0.16, z0,
        s * x1, -0.16, z1,
        0, ry1, z1,
        0, 1, 0,
      );
    }
  }
  // Forward transition wedge bridging bow ridge (0, 5.10, 116) into mid-hull canyon lip (+/-27.5, 2.35, 116)
  for (const s of [1, -1]) {
    pushExecutorQuad(
      trenchPos,
      0, 5.10, 116,
      s * 27.5, 2.35, 116,
      s * 27.5, -4.4, 116,
      0, -4.4, 116,
      0, 0, -1,
    );
  }

  // 2. Mid-Hull Dorsal Wings, Cityscape Canyon Walls & Floor + Stern Swept Armor Wings (z = 116 -> -356)
  // Columns: [z, cityX, innerY, outerX, outerY, cityFloorY]
  const hullStations: [number, number, number, number, number, number][] = [
    [116, 27.5, 2.35, 42.6, -0.16, -4.4],
    [80, 29.5, 2.15, 48.2, -0.16, -4.4],
    [40, 32.5, 2.35, 55.0, -0.16, -4.2],
    [0, 36.0, 3.20, 62.0, -0.16, -3.5],
    [-40, 41.0, 3.80, 69.0, -0.16, -2.8],
    [-80, 45.2, 3.90, 75.2, -0.16, -2.0],
    [-120, 45.5, 4.55, 81.8, -0.16, -1.8],
    [-160, 47.2, 5.55, 87.5, -0.16, -1.5],
    [-198, 42.5, 7.60, 89.8, -0.16, -1.2],
    [-222, 35.0, 9.20, 58.0, 5.60, 1.2],
    [-250, 30.0, 10.50, 41.0, 8.50, 3.2],
    [-285, 24.5, 12.20, 32.5, 10.90, 5.8],
    [-320, 14.0, 14.80, 30.2, 12.60, 8.4],
    [-346, 0.0, 16.80, 24.8, 13.70, 12.0],
    [-356, 0.0, 17.40, 0.0, 17.40, 15.2],
  ];
  for (let i = 0; i < hullStations.length - 1; i++) {
    const [z0, cx0, iy0, ox0, oy0, fy0] = hullStations[i];
    const [z1, cx1, iy1, ox1, oy1, fy1] = hullStations[i + 1];

    // Cityscape solid recessed floor (so gaps between cityscape buildings never expose stars!)
    pushExecutorQuad(
      trenchPos,
      -cx0 - 2.0, fy0, z0,
      cx0 + 2.0, fy0, z0,
      cx1 + 2.0, fy1, z1,
      -cx1 - 2.0, fy1, z1,
      0, 1, 0,
    );

    for (const s of [1, -1]) {
      // Sloped outer dorsal warship armor wing
      pushExecutorQuad(
        armorPos,
        s * cx0, iy0, z0,
        s * ox0, oy0, z0,
        s * ox1, oy1, z1,
        s * cx1, iy1, z1,
        0, 1, 0,
      );
      // Inner armored cityscape canyon wall
      pushExecutorQuad(
        trenchPos,
        s * cx0, iy0, z0,
        s * cx0, fy0, z0,
        s * cx1, fy1, z1,
        s * cx1, iy1, z1,
        -s, 0, 0,
      );
      // Underside plate on the aft swept tail wings (z <= -198)
      if (z0 <= -198) {
        pushExecutorQuad(
          trenchPos,
          s * ox0, oy0 - 0.35, z0,
          s * cx0, Math.min(fy0, oy0 - 0.4), z0,
          s * cx1, Math.min(fy1, oy1 - 0.4), z1,
          s * ox1, oy1 - 0.35, z1,
          0, -1, 0,
        );
      }
    }
  }

  // 3. Equatorial Side-Trench Backing Wall & Lip Caps (z = 354.5 -> -198)
  const trenchZ = [354.5, 310, 260, 210, 160, 116, 60, 0, -60, -120, -160, -198];
  for (let i = 0; i < trenchZ.length - 1; i++) {
    const z0 = trenchZ[i];
    const z1 = trenchZ[i + 1];
    const ox0 = outerRimX(z0);
    const ox1 = outerRimX(z1);
    const ix0 = Math.max(0.25, ox0 - 4.2);
    const ix1 = Math.max(0.25, ox1 - 4.2);
    const by0 = outerRimBotY(z0);
    const by1 = outerRimBotY(z1);
    for (const s of [1, -1]) {
      // Recessed vertical equatorial trench inner wall
      pushExecutorQuad(
        trenchPos,
        s * ix0, -0.16, z0,
        s * ix0, by0, z0,
        s * ix1, by1, z1,
        s * ix1, -0.16, z1,
        s, 0, 0,
      );
      // Upper trench overhang ceiling
      pushExecutorQuad(
        trenchPos,
        s * ox0, -0.22, z0,
        s * ix0, -0.22, z0,
        s * ix1, -0.22, z1,
        s * ox1, -0.22, z1,
        0, -1, 0,
      );
      // Lower trench lip shelf
      pushExecutorQuad(
        trenchPos,
        s * ix0, by0, z0,
        s * ox0, by0, z0,
        s * ox1, by1, z1,
        s * ix1, by1, z1,
        0, 1, 0,
      );
    }
  }

  // 4. Watertight Ventral Belly Dagger Armor (preserves protruding ventral cityscape z = 10..212 completely!)
  const ventralZ = [354.5, 310, 260, 212, 160, 110, 60, 10, -40, -90, -145, -184];
  for (let i = 0; i < ventralZ.length - 1; i++) {
    const z0 = ventralZ[i];
    const z1 = ventralZ[i + 1];
    const ox0 = outerRimX(z0);
    const ox1 = outerRimX(z1);
    const by0 = outerRimBotY(z0);
    const by1 = outerRimBotY(z1);
    const ky0 = keelYAt(z0);
    const ky1 = keelYAt(z1);
    const inVentralCity = z0 <= 212 && z1 >= 10;
    if (inVentralCity) {
      // Flank ventral armor blades + recessed solid deck above the protruding ventral buildings (y = -9.6)
      const vcX0 = Math.min(ox0 - 1.5, z0 > 120 ? 19.0 : 28.0);
      const vcX1 = Math.min(ox1 - 1.5, z1 > 120 ? 19.0 : 28.0);
      pushExecutorQuad(
        trenchPos,
        -vcX0 - 1.5, -9.6, z0,
        vcX0 + 1.5, -9.6, z0,
        vcX1 + 1.5, -9.6, z1,
        -vcX1 - 1.5, -9.6, z1,
        0, -1, 0,
      );
      for (const s of [1, -1]) {
        pushExecutorQuad(
          armorPos,
          s * ox0, by0, z0,
          s * vcX0, ky0 * 0.72, z0,
          s * vcX1, ky1 * 0.72, z1,
          s * ox1, by1, z1,
          0, -1, 0,
        );
        pushExecutorQuad(
          trenchPos,
          s * vcX0, ky0 * 0.72, z0,
          s * vcX0, -9.6, z0,
          s * vcX1, -9.6, z1,
          s * vcX1, ky1 * 0.72, z1,
          -s, 0, 0,
        );
      }
    } else {
      for (const s of [1, -1]) {
        pushExecutorQuad(
          armorPos,
          s * ox0, by0, z0,
          0, ky0, z0,
          0, ky1, z1,
          s * ox1, by1, z1,
          0, -1, 0,
        );
      }
    }
  }
  // Forward & aft end bulkheads sealing the ventral city recess box cleanly
  pushExecutorQuad(trenchPos, -19.5, -9.6, 212, 19.5, -9.6, 212, 19.5, -16.0, 212, -19.5, -16.0, 212, 0, 0, -1);
  pushExecutorQuad(trenchPos, -29.0, -9.6, 10, 29.0, -9.6, 10, 0, -20.4, 10, -29.0, -14.2, 10, 0, 0, 1);

  // 5. Aft Engine Bay Armored Bulkhead (forward of all 13 engine bells: z = -174..-269 stay 100% exposed!)
  for (const s of [1, -1]) {
    // Wing-trailing vertical fairing (-198, outerX=89.8) -> stepped rear engine bay corner
    pushExecutorQuad(
      trenchPos,
      s * 89.8, -0.16, -198,
      s * 89.8, -14.7, -198,
      s * 58.0, -14.2, -172,
      s * 58.0, 5.6, -222,
      0, 0, -1,
    );
    // Mid-stern sloped bulkhead behind the lower/middle engines (-172..-212)
    pushExecutorQuad(
      trenchPos,
      0, -23.7, -184,
      s * 58.0, -14.2, -172,
      s * 41.0, -3.5, -214,
      0, -6.5, -214,
      0, -0.4, -1,
    );
    // Upper stern bulkhead behind the innermost upper engine cluster (-214..-254)
    pushExecutorQuad(
      trenchPos,
      0, -6.5, -214,
      s * 41.0, -3.5, -214,
      s * 30.0, 8.5, -254,
      0, 8.5, -254,
      0, -0.2, -1,
    );
  }

  grp.add(makeExecutorBufferMesh(armorPos, armorMat));
  grp.add(makeExecutorBufferMesh(trenchPos, trenchMat));
  return grp;
}

function mergeStaticModelByMaterial(root: THREE.Group): void {
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  const relMat = new THREE.Matrix4();
  const buckets = new Map<
    THREE.Material,
    { geos: THREE.BufferGeometry[]; castShadow: boolean; receiveShadow: boolean }
  >();
  const toRemove: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = obj as THREE.Mesh;
    if (Array.isArray(m.material) || !m.material || !m.geometry) return;
    const srcGeo = m.geometry;
    if (!srcGeo.getAttribute('position')) return;
    relMat.multiplyMatrices(invRoot, m.matrixWorld);
    const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
    g.applyMatrix4(relMat);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const cnt = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(cnt * 2), 2));
    }
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') {
        g.deleteAttribute(k);
      }
    }
    let b = buckets.get(m.material);
    if (!b) {
      b = { geos: [], castShadow: false, receiveShadow: false };
      buckets.set(m.material, b);
    }
    b.geos.push(g);
    if (m.castShadow) b.castShadow = true;
    if (m.receiveShadow) b.receiveShadow = true;
    toRemove.push(m);
  });
  if (buckets.size === 0) return;
  for (const m of toRemove) m.parent?.remove(m);
  for (let i = root.children.length - 1; i >= 0; i--) {
    const ch = root.children[i];
    let hasMesh = false;
    ch.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) hasMesh = true;
    });
    if (!hasMesh) root.remove(ch);
  }
  for (const [mat, b] of buckets.entries()) {
    const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
    if (b.geos.length > 1) {
      for (const g of b.geos) g.dispose();
    }
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mergedMesh = new THREE.Mesh(merged, mat);
    mergedMesh.castShadow = b.castShadow;
    mergedMesh.receiveShadow = b.receiveShadow;
    root.add(mergedMesh);
  }
}

/** Load and cache a single FotG PBR GLB model on demand (deduplicated with loadFotgAssets). */
export async function loadFotgModel(
  key: FotgModelKey,
  isMobileDevice = false,
  baseUrlOverride?: string,
): Promise<THREE.Group | null> {
  if (!MODEL_FILES[key]) return null;
  if (cache[key]) return cache[key]!.clone(true);
  if (modelPending[key]) {
    const res = await modelPending[key];
    return res ? res.clone(true) : null;
  }

  const base = baseUrlOverride ?? fotgBaseUrl;
  const ultraLow = _ultraLowMode;
  const lowMem = isMobileDevice || ultraLow;
  const pending = runSerializedMobile(lowMem, async (): Promise<THREE.Group | null> => {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(withGlbCacheBust(`${base}${MODEL_FILES[key]}`));
      const root = gltf.scene;
      if (key === 'uwing') {
        // Split UT-60D U-Wing port/starboard variable-geometry strike foils around their circular shoulder pivot drums
        splitConnectedWingSubmeshes(
          root,
          (minX, maxX) => (maxX > 2.60 ? 'left' : minX < -2.60 ? 'right' : 'hull'),
          new THREE.Vector3(1.55, 0.151, -0.34),
          new THREE.Vector3(-1.55, 0.151, -0.34),
        );
      } else if (key === 'bwing') {
        // Split A/SF-01 B-Wing port/starboard S-foils & wingtip laser pods around their cylindrical fuselage hinge drums
        splitConnectedWingSubmeshes(
          root,
          (minX, maxX) => (maxX > 2.50 ? 'left' : minX < -2.50 ? 'right' : 'hull'),
          new THREE.Vector3(0.76, -1.228, 0.0),
          new THREE.Vector3(-0.76, -1.228, 0.0),
        );
      } else if (key === 'awing') {
        // Reconstruct RZ-1 A-Wing curved teardrop bubble canopy windshield & Rebel pilot silhouette
        attachAWingExternalCanopy(root);
      } else if (key === 'vwing') {
        // Split Alpha-3 Nimbus V-Wing vertical radiator wings around circular side rotary hubs
        splitVWingLandingWings(root);
        // Reconstruct Alpha-3 Nimbus V-Wing external teardrop canopy windshield, frame struts & Clone pilot
        attachVWingExternalCanopy(root);
      } else if (key === 'arc170') {
        // Split ARC-170 dorsal aft twin-barrel laser turret into 2-axis aiming mount pointing horizontally aft (-Z)
        splitArc170TailTurret(root);
      }
      const isCap =
        key === 'isd' ||
        key === 'interdictor' ||
        key === 'homeone' ||
        key === 'mc40' ||
        key === 'venator' ||
        key === 'venator_republic' ||
        key === 'dreadnaught' ||
        key === 'lucrehulk' ||
        key === 'core_ship' ||
        key === 'munificent' ||
        key === 'gozanti' ||
        key === 'executor' ||
        key === 'sentinel_shuttle' ||
        key === 'nebulonb' ||
        key === 'arquitens' ||
        key === 'gr75' ||
        key === 'shield_gate';
      const isWalker =
        key === 'atat' ||
        key === 'atst' ||
        key === 'atpt' ||
        key === 'aat' ||
        key === 'dwarf_spider' ||
        key === 'homing_spider' ||
        key === 'hailfire';
      const isTunnel = key === 'hyperspace_tunnel';
      const isDs2 = key === 'death_star_ii';

      // Enforce canonical meter scale for newly packed normalized GLBs if ever out of range
      const canonSpec = FOTG_CANONICAL_SIZES[key];
      if (canonSpec) {
        const preBox = new THREE.Box3().setFromObject(root);
        const preSize = new THREE.Vector3();
        preBox.getSize(preSize);
        const curDim =
          canonSpec.axis === 'x'
            ? preSize.x
            : canonSpec.axis === 'y'
              ? preSize.y
              : canonSpec.axis === 'z'
                ? preSize.z
                : Math.max(preSize.x, preSize.y, preSize.z);
        if (curDim > 1e-4 && Math.abs(curDim - canonSpec.meters) / canonSpec.meters > 0.08) {
          root.scale.multiplyScalar(canonSpec.meters / curDim);
          root.updateMatrixWorld(true);
        }
      }

      // Calibrate object-space Aztec hull armor plate frequency automatically from model dimensions
      const bbox = new THREE.Box3().setFromObject(root);
      const bSize = new THREE.Vector3();
      bbox.getSize(bSize);
      const maxSpan = Math.max(1, bSize.x, bSize.y, bSize.z);
      const aztecFreq = isCap ? (26.0 / maxSpan) : isWalker ? (9.5 / maxSpan) : (5.5 / maxSpan);
      void aztecFreq;

      root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.castShadow = !isTunnel && !isDs2 && key !== 'executor';
          m.receiveShadow = !isTunnel && !isDs2;
          if (isTunnel || isDs2) _skipTierObjects.add(m);
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
              const sm = mat as THREE.MeshStandardMaterial;
              if (isDs2) {
                protectCustomShaderMaterial(sm);
                const ds2Name = (sm.name || '').toLowerCase();
                if (ds2Name.includes('ds2_lightscool')) {
                  sm.color.setHex(0xc8e8ff);
                  sm.emissive.setHex(0xaad8ff);
                  sm.emissiveIntensity = 1.15;
                  sm.fog = false;
                } else if (ds2Name.includes('ds2_lightswarm')) {
                  sm.color.setHex(0xffd296);
                  sm.emissive.setHex(0xffb862);
                  sm.emissiveIntensity = 1.05;
                  sm.fog = false;
                } else if (ds2Name.startsWith('ds2_')) {
                  const ds2Role: 'armor' | 'city' | 'dish' | 'skeleton' | 'trench' =
                    ds2Name.includes('dish')
                      ? 'dish'
                      : ds2Name.includes('skeleton') || ds2Name.includes('armordark')
                        ? 'skeleton'
                        : ds2Name.includes('trench') || ds2Name.includes('innercore')
                          ? 'trench'
                          : ds2Name.includes('surfacecity')
                            ? 'city'
                            : 'armor';
                  const ds2Palette = {
                    armor: { hex: 0xb6c0ce, metal: 0.28, rough: 0.50 },
                    city: { hex: 0x94a0b0, metal: 0.30, rough: 0.52 },
                    dish: { hex: 0x8692a2, metal: 0.34, rough: 0.48 },
                    skeleton: { hex: 0x687484, metal: 0.42, rough: 0.50 },
                    trench: { hex: 0x3c4552, metal: 0.40, rough: 0.58 },
                  }[ds2Role];
                  sm.color.setHex(ds2Palette.hex);
                  sm.metalness = ds2Palette.metal;
                  sm.roughness = ds2Palette.rough;
                  sm.envMapIntensity = 0.92;
                  sm.fog = false;
                  sm.depthWrite = true;
                  sm.side = THREE.FrontSide;
                  if (!ultraLow) {
                    attachDeathStarHullShader(sm, ds2Role);
                  } else {
                    applyPbrSurface(
                      sm,
                      ds2Role === 'trench' || ds2Role === 'skeleton' ? 'imperialDarkSteel' : 'imperialSteel',
                      { repeatX: 4, repeatY: 4, normalScale: 0.72 },
                    );
                  }
                } else {
                  sm.fog = false;
                  sm.side = THREE.DoubleSide;
                  sm.depthWrite = true;
                  sm.roughness = 0.72;
                  sm.metalness = 0.24;
                  sm.envMapIntensity = 0.78;
                  if (lowMem) {
                    downscaleMobileTexture(sm.map, 512);
                    downscaleMobileTexture(sm.emissiveMap, 256);
                    downscaleMobileTexture(sm.normalMap, 256);
                    stripSecondaryPbrMapsOnMobile(sm, ultraLow);
                  }
                  if (sm.transparent || sm.alphaTest > 0) {
                    sm.alphaTest = Math.max(sm.alphaTest, 0.42);
                    sm.transparent = false;
                  }
                  if (sm.emissiveMap) {
                    sm.emissive.setHex(0xffe0a8);
                    sm.emissiveIntensity = 2.4;
                  }
                }
              } else if (isTunnel) {
                _skipTierMaterials.add(sm);
                sm.transparent = true;
                sm.opacity = 0.82;
                sm.blending = THREE.AdditiveBlending;
                sm.side = THREE.DoubleSide;
                sm.depthWrite = false;
                sm.emissive.setHex(0x68d4ff);
                sm.emissiveIntensity = 1.65;
                if (sm.map) {
                  sm.map.wrapS = THREE.RepeatWrapping;
                  sm.map.wrapT = THREE.RepeatWrapping;
                  if (lowMem) downscaleMobileTexture(sm.map, 256);
                }
              } else {
                const isJediCraft =
                  key === 'delta7' ||
                  key === 'delta7_yellow' ||
                  key === 'delta7_blue' ||
                  key === 'delta7b' ||
                  key === 'eta2_anakin' ||
                  key === 'eta2_obiwan' ||
                  key === 'eta2_ahsoka' ||
                  key === 'eta2_mace' ||
                  key === 'eta2_mustafar' ||
                  key === 'eta2_utapau' ||
                  key === 'eta2_yoda';
                const isHeroOrCap =
                  isCap ||
                  isJediCraft ||
                  key === 'yt1300' ||
                  key === 'firespray' ||
                  key === 'firespray_jango' ||
                  key === 'ravenclaw' ||
                  key === 'n1' ||
                  key === 'starfighter' ||
                  key === 'xwing_t70' ||
                  key === 'arc170' ||
                  key === 'atat' ||
                  key === 'atst';
                if (lowMem) {
                  downscaleMobileTexture(sm.map, isHeroOrCap ? 512 : 384);
                  downscaleMobileTexture(sm.emissiveMap, isHeroOrCap ? 256 : 192);
                  downscaleMobileTexture(sm.normalMap, 256);
                  stripSecondaryPbrMapsOnMobile(sm, ultraLow);
                }
                const isAlloyCraft =
                  key === 'v19' ||
                  key === 'laat' ||
                  key === 'xj6' ||
                  key === 'koro2' ||
                  key === 'vwing' ||
                  key === 'vulture' ||
                  key === 'vulture_tpm' ||
                  key === 'vulture_walker' ||
                  key === 'tridroid';
                const isAnodizedCraft =
                  key === 'tie_fighter' ||
                  key === 'tie_interceptor' ||
                  key === 'tie_bomber' ||
                  key === 'tie_defender' ||
                  key === 'tie_avenger' ||
                  key === 'tie_phantom' ||
                  key === 'lambda' ||
                  key === 'hyena' ||
                  key === 'nantex' ||
                  key === 'cis_shuttle' ||
                  isWalker ||
                  key === 'probe';
                const isArc170Pbr = key === 'arc170';
                const shipProfile: ShipMetalProfile =
                  key === 'n1' ? 'chrome' : isJediCraft || isArc170Pbr ? 'jedi_pbr' : isAlloyCraft ? 'alloy' : isAnodizedCraft ? 'anodized' : 'weathered';

                const matNameLower = (sm.name || '').toLowerCase();
                const isGlassMat = sm.transparent || matNameLower.includes('glass') || matNameLower.includes('canopy');
                if (isGlassMat) {
                  if (isJediCraft || isArc170Pbr) {
                    enhanceExteriorCanopyGlassMaterial(sm);
                  } else {
                    sm.roughness = Math.min(sm.roughness ?? 0.12, 0.07);
                    sm.metalness = Math.min(sm.metalness ?? 0.25, 0.24);
                    sm.envMapIntensity = 2.45;
                  }
                } else {
                  sm.envMapIntensity = isCap ? 1.24 : isJediCraft ? 2.05 : isArc170Pbr ? 1.65 : shipProfile === 'weathered' ? 1.12 : shipProfile === 'anodized' ? 1.32 : 1.58;
                  if (sm.normalMap) {
                    const nBoost = isCap ? 1.45 : shipProfile === 'weathered' ? 1.26 : isJediCraft || isArc170Pbr ? 1.28 : 1.08;
                    sm.normalScale.set(nBoost, nBoost);
                  } else if (!lowMem && !isJediCraft && !isArc170Pbr && sm.map && !sm.bumpMap) {
                    sm.bumpMap = sm.map;
                    sm.bumpScale = 0.016;
                  }
                }
                if (sm.emissiveMap) {
                  sm.emissive.setHex(0xffffff);
                  sm.emissiveIntensity = isCap ? 2.25 : key === 'vulture' || key === 'vulture_tpm' ? 2.75 : key === 'tridroid' ? 2.25 : 1.85;
                } else if (key === 'xj6' && matNameLower.includes('headlights')) {
                  sm.emissive.setHex(0xfff0c8);
                  sm.emissiveIntensity = 2.15;
                } else if (key === 'xj6' && matNameLower.includes('taillights')) {
                  sm.emissive.setHex(0xff3818);
                  sm.emissiveIntensity = 2.05;
                } else if (key === 'executor') {
                  if (matNameLower.includes('redengine')) {
                    sm.color.setHex(0xff5a32);
                    sm.emissive.setHex(0xff421c);
                    sm.emissiveIntensity = 3.0;
                  } else if (matNameLower.includes('bluelight')) {
                    sm.color.setHex(0x8ad8ff);
                    sm.emissive.setHex(0xa2e8ff);
                    sm.emissiveIntensity = 1.95;
                  } else if (matNameLower.includes('warmlight')) {
                    sm.color.setHex(0xffcf88);
                    sm.emissive.setHex(0xffb858);
                    sm.emissiveIntensity = 1.65;
                  } else if (matNameLower.includes('glass')) {
                    sm.color.setHex(0x24384e);
                    sm.emissive.setHex(0x6ec4fa);
                    sm.emissiveIntensity = 0.85;
                    sm.roughness = 0.16;
                    sm.metalness = 0.62;
                    sm.envMapIntensity = 1.4;
                  }
                } else if (key === 'venator_republic' && matNameLower.includes('emission')) {
                  sm.emissive.setHex(0x88e8ff);
                  sm.emissiveIntensity = 2.4;
                } else if (key === 'venator_republic') {
                  // Crisp Republic matte light-durasteel hull armor & crimson spine livery catching orbital sunlight sharply
                  sm.color.setRGB(1.18, 1.20, 1.24);
                  sm.roughness = 0.44;
                  sm.metalness = 0.34;
                  sm.envMapIntensity = 1.05;
                } else if (key === 'dwarf_spider' && matNameLower.includes('eye')) {
                  sm.emissive.setHex(0xff2c1a);
                  sm.emissiveIntensity = 2.2;
                } else if (key === 'sentinel_shuttle' && matNameLower.includes('engines')) {
                  sm.emissive.setHex(0x70d8ff);
                  sm.emissiveIntensity = 1.9;
                }
                // Capital Ships receive tiled ILM Aztec durasteel plating (Executor gets dedicated ILM warship shader below)
                if (isCap && key !== 'executor') {
                  const capTileScale = 11.5 / maxSpan;
                  _capAztecScaleMap.set(sm, capTileScale);
                  attachAztecDetailShader(sm, capTileScale);
                } else if (!isCap && !isGlassMat) {
                  const shipGrainScale = (isWalker ? 16.0 : 11.0) / maxSpan;
                  attachStarshipMetalShader(sm, shipGrainScale, matNameLower.includes('r2') ? 'alloy' : shipProfile);
                }
                // Universal safety net: ensure opaque non-glass/non-emissive GLB materials always carry PBR textures
                if (
                  key !== 'executor' &&
                  !sm.map &&
                  !sm.normalMap &&
                  !isGlassMat &&
                  !sm.transparent &&
                  (sm.emissiveIntensity ?? 0) < 0.5 &&
                  !matNameLower.includes('glow') &&
                  !matNameLower.includes('light') &&
                  !matNameLower.includes('engine')
                ) {
                  applyPbrSurface(sm, isCap ? 'imperialSteel' : 'republicArmor', {
                    repeatX: 2,
                    repeatY: 2,
                    normalScale: 0.45,
                  });
                }
              }
              sm.needsUpdate = true;
            }
          }
        }
      });
      paintCustomLivery(key, root, !lowMem && !ultraLow);
      if (key === 'executor') {
        const armorMat = new THREE.MeshStandardMaterial({ color: 0xc4cedb, metalness: 0.34, roughness: 0.48 });
        const trimMat = new THREE.MeshStandardMaterial({ color: 0x6e7b8c, metalness: 0.42, roughness: 0.46 });
        const cityMat = new THREE.MeshStandardMaterial({ color: 0x9aa6b6, metalness: 0.32, roughness: 0.52 });
        const trenchMat = new THREE.MeshStandardMaterial({ color: 0x4b5666, metalness: 0.40, roughness: 0.56 });
        if (!ultraLow) {
          attachExecutorHullShader(armorMat, 'armor');
          attachExecutorHullShader(trimMat, 'trim');
          attachExecutorHullShader(cityMat, 'cityscape');
          attachExecutorHullShader(trenchMat, 'trench');
        } else {
          applyPbrSurface(armorMat, 'imperialSteel', { repeatX: 4, repeatY: 8, normalScale: 0.72 });
          applyPbrSurface(trimMat, 'imperialDarkSteel', { repeatX: 4, repeatY: 8, normalScale: 0.72 });
          applyPbrSurface(cityMat, 'cityTowerSteel', { repeatX: 6, repeatY: 12, normalScale: 0.72 });
          applyPbrSurface(trenchMat, 'imperialDarkSteel', { repeatX: 4, repeatY: 8, normalScale: 0.72 });
        }

        let hasAaaExecutor = false;
        root.traverse((obj) => {
          if (!(obj as THREE.Mesh).isMesh) return;
          const m = obj as THREE.Mesh;
          if (Array.isArray(m.material) || !m.material) return;
          const mName = (m.material.name || '').toLowerCase();
          if (
            mName.includes('executorarmor') ||
            mName.includes('executorcityscape') ||
            mName.includes('executortrench')
          ) {
            hasAaaExecutor = true;
          }
        });

        const toDrop: THREE.Mesh[] = [];
        const tmpBox = new THREE.Box3();
        const tmpSz = new THREE.Vector3();
        root.traverse((obj) => {
          if (!(obj as THREE.Mesh).isMesh) return;
          const m = obj as THREE.Mesh;
          if (Array.isArray(m.material) || !m.material || !m.geometry) return;
          const mName = (m.material.name || '').toLowerCase();
          if (
            mName.includes('redengine') ||
            mName.includes('bluelight') ||
            mName.includes('warmlight') ||
            mName.includes('glass')
          ) {
            return;
          }

          if (hasAaaExecutor) {
            if (mName.includes('executorarmordark')) {
              m.material = trimMat;
            } else if (mName.includes('executorarmor')) {
              m.material = armorMat;
            } else if (mName.includes('executorcityscape')) {
              m.material = cityMat;
            } else {
              m.material = trenchMat;
            }
            return;
          }

          const geo = m.geometry;
          const triCount = geo.index ? geo.index.count / 3 : (geo.getAttribute('position')?.count ?? 0) / 3;
          tmpBox.setFromBufferAttribute(geo.getAttribute('position') as THREE.BufferAttribute);
          tmpBox.getSize(tmpSz);

          // Remove broken coarse N-gon hull shells (prim 52 & 53) that caused holes, inverted faces & UVs -87..+100
          if (
            (mName === 'scratchedmetal' || mName === 'scratchedmetaldark') &&
            triCount < 100 &&
            tmpSz.x > 90 &&
            tmpSz.z > 400
          ) {
            toDrop.push(m);
            return;
          }
          if (mName === 'scratchedmetal') {
            m.material = tmpSz.x > 150 && tmpSz.z > 650 && triCount > 500 ? armorMat : cityMat;
          } else {
            m.material = trenchMat;
          }
        });
        if (!hasAaaExecutor) {
          for (const m of toDrop) m.parent?.remove(m);
          root.add(buildExecutorWatertightHull(armorMat, trenchMat));
        }
      }
      if (key === 'executor' || key === 'gozanti') {
        mergeStaticModelByMaterial(root);
      }
      cache[key] = root;
      return root;
    } catch (e) {
      console.warn(`FotG model fallback (${key}):`, e);
      return null;
  } finally {
    delete modelPending[key];
  }
});

  modelPending[key] = pending;
  const res = await pending;
  return res ? res.clone(true) : null;
}

const MAP_PRELOAD_STANDARD: Record<string, readonly FotgModelKey[]> = {
  geonosis: ['delta7_yellow', 'delta7_blue', 'aat', 'homing_spider', 'dwarf_spider', 'hailfire', 'core_ship', 'vulture_walker'],
  naboo: ['lucrehulk', 'vulture_tpm', 'n1', 'cr90', 'vulture_walker', 'aat'],
  coruscant: ['munificent'],
  kamino: ['munificent'],
  lucrehulk_dock: ['lucrehulk', 'munificent'],
  endor_executor: ['executor', 'death_star_ii', 'gozanti', 'sentinel_shuttle'],
  hoth: ['executor', 'gozanti', 'sentinel_shuttle'],
  bespin: ['gozanti', 'sentinel_shuttle'],
  cloud_city: ['gozanti', 'sentinel_shuttle'],
  cloud_city_day: ['gozanti', 'sentinel_shuttle'],
  sullust: ['executor', 'gozanti', 'sentinel_shuttle'],
  scarif: ['gozanti', 'sentinel_shuttle'],
  death_star: ['gozanti', 'sentinel_shuttle'],
  nonnah: ['atpt', 'sentinel_shuttle'],
  corellia: ['atpt', 'isd'],
  kile2: ['atpt', 'sentinel_shuttle', 'gozanti'],
  tython: ['venator_republic', 'venator', 'isd', 'arquitens', 'cr90', 'gozanti', 'homeone', 'nebulonb', 'sentinel_shuttle', 'atpt', 'laat'],
  rogue: ['starfighter', 'ywing', 'awing', 'bwing', 'tie_fighter', 'tie_interceptor', 'tie_bomber'],
  tatooine_podrace: ['t16_skyhopper'],
};

const MAP_PRELOAD_MOBILE: Record<string, readonly FotgModelKey[]> = {
  geonosis: ['delta7', 'laat', 'vulture', 'aat', 'homing_spider', 'dwarf_spider', 'hailfire', 'core_ship', 'vulture_walker'],
  naboo: ['n1', 'vulture_tpm', 'lucrehulk', 'vulture_walker', 'aat'],
  coruscant: ['arc170', 'vulture', 'venator', 'munificent', 'isd', 'homeone'],
  kamino: ['arc170', 'vulture', 'venator', 'munificent', 'isd', 'homeone'],
  lucrehulk_dock: ['arc170', 'vulture', 'lucrehulk', 'venator', 'munificent', 'isd'],
  endor_executor: ['starfighter', 'tie_fighter', 'isd', 'homeone', 'executor', 'death_star_ii', 'gozanti'],
  hoth: ['snowspeeder', 'tie_fighter', 'atat', 'atst', 'isd', 'executor', 'gozanti'],
  bespin: ['cloud_car', 'starfighter', 'tie_fighter', 'isd', 'homeone', 'gozanti'],
  cloud_city: ['cloud_car', 'starfighter', 'tie_fighter', 'isd', 'homeone', 'gozanti'],
  cloud_city_day: ['cloud_car', 'starfighter', 'tie_fighter', 'isd', 'homeone', 'gozanti'],
  sullust: ['starfighter', 'tie_fighter', 'isd', 'executor', 'gozanti', 'sentinel_shuttle'],
  scarif: ['starfighter', 'tie_fighter', 'isd', 'shield_gate', 'mc40', 'gozanti'],
  death_star: ['starfighter', 'tie_fighter', 'isd', 'homeone', 'gozanti'],
  nonnah: ['starfighter', 'tie_fighter', 'atpt', 'sentinel_shuttle'],
  corellia: ['starfighter', 'tie_fighter', 'atpt', 'isd'],
  kile2: ['starfighter', 'tie_fighter', 'atpt', 'sentinel_shuttle', 'gozanti'],
  tython: ['starfighter', 'eta2_mace', 'venator_republic', 'gozanti', 'sentinel_shuttle', 'atpt', 'arquitens', 'isd', 'laat'],
  rogue: ['starfighter', 'tie_fighter', 'tie_interceptor', 'tie_bomber'],
  tatooine_podrace: ['t16_skyhopper'],
};

const MAP_PRELOAD_ULTRA_LOW: Record<string, readonly FotgModelKey[]> = {
  geonosis: ['delta7', 'laat', 'vulture', 'core_ship'],
  naboo: ['n1', 'vulture_tpm', 'lucrehulk'],
  coruscant: ['arc170', 'vulture', 'venator', 'munificent', 'isd'],
  kamino: ['arc170', 'vulture', 'venator', 'munificent', 'isd'],
  lucrehulk_dock: ['arc170', 'vulture', 'lucrehulk', 'venator'],
  endor_executor: ['starfighter', 'tie_fighter', 'isd', 'homeone', 'executor', 'death_star_ii'],
  hoth: ['snowspeeder', 'tie_fighter', 'atat', 'isd', 'executor'],
  bespin: ['starfighter', 'tie_fighter', 'isd', 'homeone'],
  cloud_city: ['starfighter', 'tie_fighter', 'isd', 'homeone'],
  cloud_city_day: ['starfighter', 'tie_fighter', 'isd', 'homeone'],
  sullust: ['starfighter', 'tie_fighter', 'isd', 'executor'],
  scarif: ['starfighter', 'tie_fighter', 'isd', 'shield_gate'],
  death_star: ['starfighter', 'tie_fighter', 'isd', 'homeone'],
  nonnah: ['starfighter', 'tie_fighter', 'atpt'],
  corellia: ['starfighter', 'tie_fighter', 'isd'],
  kile2: ['starfighter', 'tie_fighter', 'atpt'],
  tython: ['starfighter', 'eta2_mace', 'venator', 'isd'],
  rogue: ['starfighter', 'tie_fighter', 'tie_interceptor'],
  tatooine_podrace: ['t16_skyhopper'],
};

export function getEssentialKeysForMap(
  mapId: string,
  extraKeys?: readonly FotgModelKey[],
): Set<FotgModelKey> {
  const keep = new Set<FotgModelKey>(['starfighter', 'tie_fighter', 'hyperspace_tunnel']);
  const table = _ultraLowMode ? MAP_PRELOAD_ULTRA_LOW : MAP_PRELOAD_MOBILE;
  for (const k of table[mapId] ?? []) {
    if (k in MODEL_FILES) keep.add(k);
  }
  if (extraKeys) {
    for (const k of extraKeys) {
      if (k in MODEL_FILES) keep.add(k);
    }
  }
  return keep;
}

/** Preload Fate of the Galaxy PBR GLB models & Coruscant skybox texture (sequential minimal boot on mobile/ultra-low). */
export async function loadFotgAssets(
  baseUrl: string,
  onProgress?: (ratio: number) => void,
  isMobileDevice = false,
  minimalBoot = false,
): Promise<void> {
  fotgBaseUrl = baseUrl;
  const texLoader = new THREE.TextureLoader();
  const minimalKeys: readonly FotgModelKey[] = ['starfighter', 'tie_fighter', 'hyperspace_tunnel'];
  const keys = minimalBoot
    ? [...minimalKeys]
    : (Object.keys(MODEL_FILES) as FotgModelKey[]).filter((k) => !LAZY_FOTG_MODELS.has(k));
  const loadSkyTex = !(minimalBoot && _ultraLowMode);
  const total = keys.length + (loadSkyTex ? 1 : 0);
  let done = 0;
  const bump = () => {
    done++;
    onProgress?.(done / Math.max(1, total));
  };

  const loadSingleKey = async (key: FotgModelKey) => {
    try {
      await loadFotgModel(key, isMobileDevice || _ultraLowMode, baseUrl);
    } finally {
      bump();
    }
  };

  const skyPromise = loadSkyTex
    ? texLoader
        .loadAsync(`${baseUrl}bp_coruscant.webp`)
        .then((t) => {
          t.colorSpace = THREE.SRGBColorSpace;
          if (_ultraLowMode || isMobileDevice) downscaleMobileTexture(t, 512);
          else t.anisotropy = 4;
          coruscantTex = t;
        })
        .catch((e) => console.warn('FotG Coruscant texture fallback:', e))
        .finally(bump)
    : Promise.resolve();

  if (isMobileDevice || minimalBoot || _ultraLowMode) {
    for (const k of keys) {
      await loadSingleKey(k);
    }
    await skyPromise;
  } else {
    await Promise.all([...keys.map(loadSingleKey), skyPromise]);
  }
  loaded = true;
}

/** Preload an explicit list of lazy FotG GLB models on demand (sequential on mobile/ultra-low). */
export async function preloadFotgModels(
  keys: readonly FotgModelKey[],
  isMobileDevice = false,
): Promise<void> {
  const unique = Array.from(new Set(keys)).filter((k) => k in MODEL_FILES);
  if (isMobileDevice || _ultraLowMode) {
    for (const k of unique) {
      await loadFotgModel(k, true).catch(() => null);
    }
    return;
  }
  await Promise.all(unique.map((k) => loadFotgModel(k, false).catch(() => null)));
}

/** Preload battle/mode-specific lazy GLBs when entering a map so initial boot stays fast and lean. */
export async function preloadFotgForMap(
  mapId: string,
  isMobileDevice = false,
  extraKeys?: readonly FotgModelKey[],
): Promise<void> {
  const table = _ultraLowMode
    ? MAP_PRELOAD_ULTRA_LOW
    : isMobileDevice
      ? MAP_PRELOAD_MOBILE
      : MAP_PRELOAD_STANDARD;
  const list: FotgModelKey[] = [...(table[mapId] ?? [])];
  if (extraKeys) {
    for (const k of extraKeys) {
      if (k in MODEL_FILES) list.push(k);
    }
  }
  const ogKeys = getOgKeysForMap(mapId);
  if (isMobileDevice || _ultraLowMode) {
    if (list.length > 0) {
      await preloadFotgModels(list, true);
    }
    if (ogKeys.length > 0) {
      await preloadOgModels(ogKeys, true);
    }
    if (mapId === 'geonosis' && !_ultraLowMode) {
      await loadFotgAnimatedModel('atte', true).catch(() => null);
    }
    return;
  }
  const tasks: Promise<unknown>[] = [];
  if (list.length > 0) {
    tasks.push(preloadFotgModels(list, false));
  }
  if (ogKeys.length > 0) {
    tasks.push(preloadOgModels(ogKeys, false));
  }
  if (mapId === 'geonosis') {
    tasks.push(loadFotgAnimatedModel('atte', false).catch(() => null));
  }
  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}

/** Check whether a FotG PBR model is already loaded in the template cache (zero-alloc). */
export function hasFotgModel(key: FotgModelKey): boolean {
  return Boolean(cache[key]);
}

/** Return a clean clone of a loaded FotG PBR model (shares GPU geometries & textures). */
export function cloneFotgModel(key: FotgModelKey): THREE.Group | null {
  const src = cache[key];
  if (!src) return null;
  return src.clone(true);
}

function hookAtActOrangeCargoShader(mat: THREE.Material, cacheKey: string): void {
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vAtActPos;
        varying vec3 vAtActNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vAtActPos = position;
        vAtActNorm = objectNormal;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vAtActPos;
        varying vec3 vAtActNorm;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 objN = normalize(vAtActNorm);
          float sideFacing = sign(vAtActPos.x) * objN.x;
          if (abs(vAtActPos.x) > 4.2 && sideFacing > 0.85 && abs(objN.z) < 0.14) {
            float zIn = smoothstep(-3.98, -3.88, vAtActPos.z) * (1.0 - smoothstep(5.48, 5.58, vAtActPos.z));
            float yIn = smoothstep(-2.78, -2.68, vAtActPos.y) * (1.0 - smoothstep(6.28, 6.38, vAtActPos.y));
            float bayMask = zIn * yIn;
            if (bayMask > 0.005) {
              float zInner = smoothstep(-3.72, -3.62, vAtActPos.z) * (1.0 - smoothstep(5.22, 5.32, vAtActPos.z));
              float yInner = smoothstep(-2.52, -2.42, vAtActPos.y) * (1.0 - smoothstep(6.02, 6.12, vAtActPos.y));
              float orangeCore = zInner * yInner;

              // 3 vertical modular cargo ribs + 1 horizontal container tie-down seam
              float vRib1 = 1.0 - smoothstep(0.05, 0.13, abs(vAtActPos.z - (-1.45)));
              float vRib2 = 1.0 - smoothstep(0.05, 0.13, abs(vAtActPos.z - 0.80));
              float vRib3 = 1.0 - smoothstep(0.05, 0.13, abs(vAtActPos.z - 3.05));
              float hRib  = 1.0 - smoothstep(0.04, 0.11, abs(vAtActPos.y - 1.80));
              float ribSeam = clamp(max(max(vRib1, vRib2), max(vRib3, hRib * 0.72)), 0.0, 1.0);

              float bakedLum = clamp(dot(diffuseColor.rgb, vec3(0.3333)) * 1.52, 0.30, 1.28);
              vec3 cargoOrange = vec3(0.88, 0.305, 0.038) * bakedLum;
              vec3 darkSteel = diffuseColor.rgb * 0.28;
              vec3 moduleCol = mix(darkSteel, mix(cargoOrange, cargoOrange * 0.40, ribSeam), orangeCore);
              diffuseColor.rgb = mix(diffuseColor.rgb, moduleCol, bayMask);
            }
          }
        }`,
      );
  };
  mat.needsUpdate = true;
}

/**
 * Apply Rogue One industrial safety-orange AT-ACT modular cargo bay flanks directly onto a cloned
 * Fate of the Galaxy atat.glb walker while preserving full PBR normal/AO detail and Mobile Phong tier support.
 */
export function applyAtActCargoShaderToFotgWalker(walkerRoot: THREE.Object3D): void {
  let matSeq = 0;
  walkerRoot.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = obj as THREE.Mesh;
    const cur = m.material;
    if (!cur || Array.isArray(cur)) return;
    const isCurrentlyPhong = !!(cur as THREE.MeshPhongMaterial).isMeshPhongMaterial;
    const baseStd = (_phongToStdMap.get(cur as THREE.MeshPhongMaterial) ?? cur) as THREE.MeshStandardMaterial;
    if (!baseStd.isMeshStandardMaterial) return;
    const seq = ++matSeq;
    const stdClone = baseStd.clone();
    hookAtActOrangeCargoShader(stdClone, `eo42-atact-std-v1-${seq}`);
    const phongClone = getOrCreateMobilePhong(stdClone);
    hookAtActOrangeCargoShader(phongClone, `eo42-atact-phong-v1-${seq}`);
    m.material = isCurrentlyPhong ? phongClone : stdClone;
  });
}

/** Dynamically adjust texture anisotropy across all cached & shared FotG PBR hull/cockpit textures. */
export function applyFotgTextureAnisotropy(aniso: number): void {
  const target = Math.max(1, Math.round(aniso));
  const seen = new Set<THREE.Texture>();
  const touchTex = (t: THREE.Texture | null | undefined) => {
    if (!t || typeof t !== 'object' || !(t as THREE.Texture).isTexture || seen.has(t)) return;
    seen.add(t);
    if (t.anisotropy !== target) {
      t.anisotropy = target;
      t.needsUpdate = true;
    }
  };
  touchTex(coruscantTex);
  const scanRoot = (root?: THREE.Object3D | null) => {
    if (!root) return;
    root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const m = obj as THREE.Mesh;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        const sm = mat as THREE.MeshStandardMaterial;
        if (!sm) continue;
        touchTex(sm.map);
        touchTex(sm.normalMap);
        touchTex(sm.roughnessMap);
        touchTex(sm.metalnessMap);
        touchTex(sm.emissiveMap);
        touchTex(sm.bumpMap);
        touchTex(sm.aoMap);
      }
    });
  };
  for (const k of Object.keys(cache) as FotgModelKey[]) scanRoot(cache[k]);
  for (const k of Object.keys(cockpitCache) as ShipVariant[]) scanRoot(cockpitCache[k]);
  for (const k of Object.keys(hangarAssetCache) as FotgHangarAssetKey[]) scanRoot(hangarAssetCache[k]);
}

/** Synchronously clone an already-preloaded Open-Galaxy hangar hall, prop, or droid (returns null if not yet cached). */
export function cloneFotgHangarAssetSync(key: FotgHangarAssetKey): THREE.Group | null {
  const existing = hangarAssetCache[key];
  return existing ? existing.clone(true) : null;
}

/** Load and cache an Open-Galaxy 3D hangar architecture, deck prop, landing platform, or service droid GLB. */
export async function loadFotgHangarAsset(
  key: FotgHangarAssetKey,
  isMobile = _ultraLowMode,
): Promise<THREE.Group | null> {
  const existing = hangarAssetCache[key];
  if (existing) return existing.clone(true);

  const lowMem = isMobile || _ultraLowMode;
  let pending = hangarAssetPending[key];
  if (!pending) {
    pending = runSerializedMobile(lowMem, () => {
      const loader = new GLTFLoader();
      return loader
        .loadAsync(withGlbCacheBust(`${fotgBaseUrl}hangar/${HANGAR_ASSET_FILES[key]}`))
        .then((gltf) => {
          const root = gltf.scene;
          const isHall = key === 'rebel_hangar' || key === 'imperial_hangar';
          root.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              const m = obj as THREE.Mesh;
              m.castShadow = !isHall && !lowMem;
              m.receiveShadow = true;
              const mats = Array.isArray(m.material) ? m.material : [m.material];
              for (const mat of mats) {
                if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
                  const sm = mat as THREE.MeshStandardMaterial;
                  if (isHall) {
                    // Calibrate Open-Galaxy interior carrier steel plates & rafters for bright diffuse + specular deck readability
                    sm.metalness = 0.30;
                    sm.roughness = 0.88;
                    sm.envMapIntensity = 1.45;
                  } else if (key === 'droid_r2' || key === 'droid_r5') {
                    // Preserve high-resolution sculpted/photogrammetry astromech textures & calibrated PBR response
                    sm.envMapIntensity = key === 'droid_r2' ? 1.35 : 1.05;
                  } else {
                    sm.envMapIntensity = 1.25;
                  }
                  if (lowMem) {
                    downscaleMobileTexture(sm.map, 512);
                    downscaleMobileTexture(sm.emissiveMap, 256);
                    downscaleMobileTexture(sm.normalMap, 256);
                    stripSecondaryPbrMapsOnMobile(sm, _ultraLowMode);
                    for (const tex of [sm.map, sm.normalMap, sm.emissiveMap]) {
                      if (tex) {
                        tex.anisotropy = 4;
                        tex.needsUpdate = true;
                      }
                    }
                  } else {
                    for (const tex of [sm.map, sm.normalMap, sm.roughnessMap, sm.metalnessMap, sm.emissiveMap]) {
                      if (tex) {
                        tex.anisotropy = 16;
                        tex.needsUpdate = true;
                      }
                    }
                  }
                  if (sm.emissiveMap) {
                    sm.emissive.setHex(0xffffff);
                    sm.emissiveIntensity = isHall ? 2.15 : 1.75;
                  } else {
                    sm.emissive.setHex(0x000000);
                    sm.emissiveIntensity = 0;
                  }
                  if (!isHall && !lowMem && key !== 'droid_r2' && key !== 'droid_r5') {
                    attachStarshipMetalShader(sm, 4.5, 'weathered');
                  }
                  sm.needsUpdate = true;
                }
              }
            }
          });
          hangarAssetCache[key] = root;
          return root;
        })
        .catch((e) => {
          console.warn(`Open-Galaxy hangar asset load failed (${key}):`, e);
          return null;
        });
    });
    hangarAssetPending[key] = pending;
  }
  const src = await pending;
  return src ? src.clone(true) : null;
}

// ---------------------------------------------------------------------------------------------
// Lazily loaded skinned / animated FotG models (AT-TE walkers). Kept out of the eager startup
// queue because the rigged GLB is large; cloned per instance with SkeletonUtils so every walker
// owns an independent skeleton for its own AnimationMixer.
// ---------------------------------------------------------------------------------------------
const ANIMATED_MODEL_FILES = {
  // "AT-TE Walker (Animated)" by R3negadeAidan (CC BY 4.0) - clip 'Action' is the walk cycle
  atte: 'atte.glb',
} as const;
export type FotgAnimatedModelKey = keyof typeof ANIMATED_MODEL_FILES;

export interface FotgAnimatedModel {
  root: THREE.Object3D;
  clips: THREE.AnimationClip[];
}

const animatedCache: Partial<Record<FotgAnimatedModelKey, FotgAnimatedModel>> = {};
const animatedPending: Partial<Record<FotgAnimatedModelKey, Promise<FotgAnimatedModel | null>>> = {};

/** Load (once) and cache an animated FotG GLB including its animation clips. */
export function loadFotgAnimatedModel(
  key: FotgAnimatedModelKey,
  isMobileDevice = false,
  baseUrlOverride?: string,
): Promise<FotgAnimatedModel | null> {
  const existing = animatedCache[key];
  if (existing) return Promise.resolve(existing);
  let pending = animatedPending[key];
  if (!pending) {
    const base = baseUrlOverride ?? fotgBaseUrl;
    const lowMem = isMobileDevice || _ultraLowMode;
    pending = runSerializedMobile(lowMem, () => {
      const loader = new GLTFLoader();
      return loader
        .loadAsync(withGlbCacheBust(`${base}${ANIMATED_MODEL_FILES[key]}`))
        .then((gltf) => {
          const root = gltf.scene;
          root.traverse((obj) => {
            const m = obj as THREE.Mesh;
            if (!m.isMesh) return;
            m.castShadow = !lowMem;
            m.receiveShadow = true;
            // Skinned meshes animate far outside their bind-pose bounds; never let them pop out of view
            m.frustumCulled = false;
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            for (const mat of mats) {
              const sm = mat as THREE.MeshStandardMaterial;
              if (!sm || !sm.isMeshStandardMaterial) continue;
              if (lowMem) {
                downscaleMobileTexture(sm.map, 512);
                downscaleMobileTexture(sm.emissiveMap, 256);
                downscaleMobileTexture(sm.normalMap, 256);
                stripSecondaryPbrMapsOnMobile(sm, _ultraLowMode);
              }
              sm.envMapIntensity = 1.12;
              if (sm.emissiveMap) {
                sm.emissive.setHex(0xffffff);
                sm.emissiveIntensity = 1.6;
              }
              sm.needsUpdate = true;
            }
          });
          const tpl: FotgAnimatedModel = { root, clips: gltf.animations ?? [] };
          animatedCache[key] = tpl;
          delete animatedPending[key];
          return tpl;
        })
        .catch((e) => {
          delete animatedPending[key];
          console.warn(`FotG animated model load failed (${key}):`, e);
          return null;
        });
    });
    animatedPending[key] = pending;
  }
  return pending;
}

/** Synchronously clone a loaded animated model with an independent skeleton (null if not loaded yet). */
export function cloneFotgAnimatedModel(key: FotgAnimatedModelKey): FotgAnimatedModel | null {
  const tpl = animatedCache[key];
  if (!tpl) return null;
  return { root: skeletonClone(tpl.root), clips: tpl.clips };
}

// ---------------------------------------------------------------------------------------------
// Capital ship engine nozzles (measured from the GLB vertex data, model space, bow = +Z).
// x/y = nozzle centre, z = aft edge of the bell exit rim, r = inner bell radius at the exit.
// Every capital engine glow (disc, hot core, plume and flare) is placed from this table so glows
// sit dead-on the bells. Values re-measured with a rasterised rear z-buffer of each GLB (raw model
// frame, no normalisation: every placement scales the cloned model, so the table scales with it).
// The glow disc sits `inset` metres forward of z (default 0.18 r, i.e. just inside the bell mouth
// and always aft of the visible recessed nozzle face); negative inset = just aft of a flush face.
// ---------------------------------------------------------------------------------------------
export interface CapitalEngineNozzle {
  x: number;
  y: number;
  z: number;
  r: number;
  inset?: number;
}

const nz = (x: number, y: number, z: number, r: number, inset?: number): CapitalEngineNozzle => ({ x, y, z, r, inset });
const mirrorNz = (x: number, y: number, z: number, r: number, inset?: number): CapitalEngineNozzle[] => [
  nz(-x, y, z, r, inset),
  nz(x, y, z, r, inset),
];

export const FOTG_CAPITAL_ENGINES: Partial<Record<FotgModelKey, readonly CapitalEngineNozzle[]>> = {
  // ISD (360 m raw): 3 main bells (rim aft edge -169.1, inner r 9.9, deep conical throat) +
  // 4 auxiliary bells stacked 6.8 m above / below the main row (rim -166.3, inner r ~5.0)
  isd: [
    nz(0, -22.66, -168.8, 9.5),
    ...mirrorNz(47.89, -22.66, -168.8, 9.5),
    ...mirrorNz(24.63, -15.6, -166.2, 4.8),
    ...mirrorNz(24.63, -29.72, -166.2, 4.8),
  ],
  // Venator (350 m raw): twin main bells (rim -173.0, r 7.0, throat face ~16 m deep) + small
  // centreline booster on the aft keel face (-174.6)
  venator: [...mirrorNz(18.29, -27.46, -172.9, 6.5), nz(0, -21.2, -174.6, 1.9)],
  // Dreadnaught / CIS heavy cruiser (245 m raw): 5 straight tubes, flange/mouth at -118.7, the
  // nozzle face is recessed 13.5 m deep at -105.2, so the glow fills the tube mouth instead
  dreadnaught: [
    ...mirrorNz(18.73, 3.35, -118.6, 5.0),
    nz(0, -15.77, -118.6, 3.15),
    ...mirrorNz(10.81, -11.97, -118.6, 3.15),
  ],
  // MC80 Home One (300 m raw, model centreline at x = +1.1): 4 stern pods on the domed stern.
  // Upper pods: rim -139.9, face -136.25 (r 1.9); lower pods: rim -145.1, face -143.25 (r 1.6)
  homeone: [
    nz(11.08, -5.53, -145.0, 2.2),
    nz(-8.87, -5.53, -145.0, 2.2),
    nz(9.56, 4.95, -139.6, 2.4),
    nz(-7.35, 4.95, -139.6, 2.4),
  ],
  // MC40a (260 m raw): centre bell (rim -118.8), twin main bells (rim -117.2, conical throat to
  // the face at -105.7) + 2 outboard pod nozzles under the aft overhang (rim -107.7)
  mc40: [
    nz(0.26, 1.2, -118.7, 3.4),
    ...mirrorNz(8.5, -3.75, -117.1, 4.2),
    ...mirrorNz(20.14, -2.8, -107.5, 2.9),
  ],
  // Interdictor (310 m raw): big centre bell (rim -155.0, r 10.1, face -148.2) + 4 outboard bells
  // (rims -150.8 / -150.3, r 5.6, visible faces at -146.3 / -145.8)
  interdictor: [
    nz(0, -11.81, -154.9, 9.6),
    ...mirrorNz(24.92, -11.78, -150.7, 5.3),
    ...mirrorNz(46.6, -11.78, -150.2, 5.3),
  ],
  // Arquitens (135 m raw): 3 bells, rim aft edge -67.5 (r 4.6), shallow face at -64.6 (r 3.7)
  arquitens: [nz(0, -2.91, -67.3, 4.3), ...mirrorNz(19.82, -2.91, -67.3, 4.3)],
  // Nebulon-B (175 m raw): 4 upper engine-block bells (rim -86.1, face -82.7) + 2 lower bells
  // (rim -84.1, face -80.7) + centre nozzle (rim -81.0, face -77.9)
  nebulonb: [
    ...mirrorNz(6.73, -0.67, -84.0, 2.6),
    nz(0, -4.79, -81.0, 2.4),
    ...mirrorNz(8.0, 9.62, -86.0, 2.6),
    ...mirrorNz(14.9, 9.62, -86.0, 2.6),
  ],
  // CR90 (78 m raw): canonical 11-thruster bank. Flat slightly domed thruster faces flush at the
  // stern (-39.0, face r ~1.9), so the glow disc sits 0.1 m aft of the face
  cr90: [
    nz(0, -0.6, -39, 1.9, -0.1),
    ...mirrorNz(6.13, -0.6, -39, 1.9, -0.1),
    ...mirrorNz(3.04, 4.46, -39, 1.9, -0.1),
    ...mirrorNz(9.24, 4.46, -39, 1.9, -0.1),
    ...mirrorNz(3.04, -5.67, -39, 1.9, -0.1),
    ...mirrorNz(9.24, -5.67, -39, 1.9, -0.1),
  ],
  gr75: [nz(0, -4.4, -37.9, 1.2), ...mirrorNz(3.78, -3.67, -36.9, 1.15)],
  // Munificent-Class Star Frigate (260 m canonical): twin primary + twin secondary stern bells
  munificent: [
    ...mirrorNz(16.0, -2.0, -100.0, 6.2),
    ...mirrorNz(30.0, -4.0, -96.0, 3.6),
  ],
  // Gozanti-Class Light Cruiser (64 m canonical): 3 stern ion nozzles
  gozanti: [
    nz(0, 0.2, -31.8, 2.3),
    ...mirrorNz(6.2, -0.4, -31.6, 2.1),
  ],
  // Executor-Class Super Star Destroyer (720 m raw GLB): exact 13 measured stern crimson-orange ion thrusters
  executor: [
    nz(0, -7.0, -332.0, 4.0),
    ...mirrorNz(15.5, -7.0, -330.0, 3.8),
    ...mirrorNz(19.0, -9.8, -292.0, 3.8),
    ...mirrorNz(33.5, -8.8, -292.0, 4.0),
    ...mirrorNz(16.0, -14.2, -248.0, 3.6),
    ...mirrorNz(31.5, -13.5, -248.0, 4.4),
    ...mirrorNz(47.0, -12.8, -248.0, 3.8),
  ],
  // Venator-Class Star Destroyer Republic (420 m canonical): 8 exact measured stern ion nozzles
  venator_republic: [
    ...mirrorNz(23.1, -33.8, -201.0, 8.2),
    ...mirrorNz(43.0, -25.7, -171.6, 6.2),
    ...mirrorNz(19.2, -14.4, -165.0, 3.6),
    ...mirrorNz(10.1, -29.0, -150.5, 3.6),
  ],
  // Lucrehulk-Class CIS Battleship (400 m raw GLB): stern ion thruster array
  lucrehulk: [
    nz(0, -2.0, -199.0, 11.5),
    ...mirrorNz(28.0, -2.0, -197.5, 9.8),
    ...mirrorNz(52.0, -2.0, -194.5, 8.2),
  ],
  // Sentinel-Class Landing Craft (38 m canonical): twin aft sublight thruster ports
  sentinel_shuttle: [
    ...mirrorNz(4.6, -5.3, -17.1, 1.85),
  ],
};

export interface CapitalEngineGlowOptions {
  color: number;
  /** Plume length in nozzle radii (0 disables the plume). */
  plumeLen?: number;
  /** Additive flare sprites per nozzle (skipped automatically in lite mode for clusters > 4). */
  flares?: boolean;
  /** Mobile / distant lite mode: single merged disc mesh, no plumes, at most 3 flares. */
  lite?: boolean;
  flareScale?: number;
}

const _capGlowMatCache = new Map<string, THREE.Material>();
function capGlowMat(kind: 'disc' | 'core' | 'plume', color: number): THREE.Material {
  const key = `${kind}:${color}`;
  let m = _capGlowMatCache.get(key);
  if (m) return m;
  if (kind === 'disc') {
    m = new THREE.MeshBasicMaterial({
      map: getTurbineCoreTex(),
      color: new THREE.Color(color).multiplyScalar(1.6),
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
  } else if (kind === 'core') {
    m = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.72).multiplyScalar(1.8),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
  } else {
    m = new THREE.MeshBasicMaterial({
      color,
      alphaMap: getPlumeFadeTex(),
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }
  _skipTierMaterials.add(m);
  _capGlowMatCache.set(key, m);
  return m;
}

const _capFlareMatCache = new Map<number, THREE.SpriteMaterial>();
function capFlareMat(color: number): THREE.SpriteMaterial {
  let m = _capFlareMatCache.get(color);
  if (!m) {
    m = new THREE.SpriteMaterial({
      map: getEngineFlareTex(),
      color,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    _capFlareMatCache.set(color, m);
  }
  return m;
}

/**
 * Attach physically aligned engine glows to a capital ship. `target` must share the model's local
 * frame (either the cloned FotG model itself or a parent group holding the model at identity).
 * Discs, hot cores and plumes of all nozzles are merged into 3 draw calls per ship.
 */
export function attachCapitalEngineGlows(target: THREE.Object3D, key: FotgModelKey, opts: CapitalEngineGlowOptions): THREE.Group | null {
  const nozzles = FOTG_CAPITAL_ENGINES[key];
  if (!nozzles || nozzles.length === 0) return null;
  const grp = new THREE.Group();
  grp.name = `capital-engines-${key}`;
  const discGeos: THREE.BufferGeometry[] = [];
  const coreGeos: THREE.BufferGeometry[] = [];
  const plumeGeos: THREE.BufferGeometry[] = [];
  const plumeLen = opts.lite ? 0 : opts.plumeLen ?? 3.4;
  for (const n of nozzles) {
    // Disc recessed just inside the bell exit so the rim frames it; faces aft (-Z)
    const inset = n.inset ?? n.r * 0.18;
    discGeos.push(new THREE.CircleGeometry(n.r * 0.97, 24).rotateY(Math.PI).translate(n.x, n.y, n.z + inset));
    coreGeos.push(new THREE.CircleGeometry(n.r * 0.42, 16).rotateY(Math.PI).translate(n.x, n.y, n.z + inset - 0.05));
    if (plumeLen > 0) {
      const len = n.r * plumeLen;
      plumeGeos.push(
        new THREE.ConeGeometry(n.r * 0.9, len, 14, 1, true)
          .rotateX(-Math.PI / 2)
          .translate(n.x, n.y, n.z + inset - len * 0.5),
      );
    }
  }
  const addMerged = (geos: THREE.BufferGeometry[], mat: THREE.Material, order: number) => {
    if (geos.length === 0) return;
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (geos.length > 1) for (const g of geos) g.dispose();
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = order;
    _skipTierObjects.add(mesh);
    grp.add(mesh);
  };
  addMerged(discGeos, capGlowMat('disc', opts.color), 2);
  addMerged(coreGeos, capGlowMat('core', opts.color), 3);
  addMerged(plumeGeos, capGlowMat('plume', opts.color), 4);

  if (opts.flares !== false) {
    const fm = capFlareMat(opts.color);
    const fs = opts.flareScale ?? 3.6;
    let list: readonly CapitalEngineNozzle[] = nozzles;
    if (opts.lite && nozzles.length > 3) {
      // Lite: keep the 3 largest bells only
      list = [...nozzles].sort((a, b) => b.r - a.r).slice(0, 3);
    }
    for (const n of list) {
      const sp = new THREE.Sprite(fm);
      sp.position.set(n.x, n.y, n.z - n.r * 0.35);
      sp.scale.set(n.r * fs, n.r * fs, 1);
      sp.renderOrder = 5;
      grp.add(sp);
    }
  }
  target.add(grp);
  return grp;
}

// ---------------------------------------------------------------------------------------------
// Venator open deep dorsal hangar bay: splayed open crimson-and-durasteel armored blast doors,
// deep recessed illuminated bay floor & bulkheads, warm amber runway + cyan interior floodstrips,
// shimmering mag-con forcefield, and parked miniature Republic starfighter silhouettes!
// ---------------------------------------------------------------------------------------------
// [z, rimY, halfWidth] measured along dorsal spine centerline
const VENATOR_SPINE_PROFILE: readonly [number, number, number][] = [
  [118, -10.4, 5.0],
  [96, -9.5, 5.3],
  [76, -8.6, 5.6],
  [52, -6.6, 6.0],
  [28, -5.7, 6.2],
  [10, -6.9, 6.2],
];

// Measured directly from public/assets/fotg/venator_republic.glb Venator_Body_Top inner dorsal slot rim
const VENATOR_REPUBLIC_SPINE_PROFILE: readonly [number, number, number][] = [
  [196, -22.2, 9.6],
  [168, -20.2, 11.5],
  [130, -18.0, 13.4],
  [92, -15.8, 15.2],
  [54, -14.0, 16.4],
  [18, -12.6, 17.0],
];

export interface VenatorDorsalHangar {
  group: THREE.Group;
  /** Model-space launch points along the sleek dorsal spine, ordered bow to stern. */
  launchPoints: THREE.Vector3[];
  fieldMat: THREE.MeshBasicMaterial;
}

/** Return empty group + dorsal spine scramble launch points for Venator AI spawns (no boxy dorsal hangar geometry). */
export function buildVenatorDorsalHangar(
  _lite = false,
  variant: 'venator' | 'venator_republic' = 'venator',
): VenatorDorsalHangar {
  const group = new THREE.Group();
  group.name = `venator-dorsal-hangar-${variant}`;
  const isRep = variant === 'venator_republic';
  const prof = isRep ? VENATOR_REPUBLIC_SPINE_PROFILE : VENATOR_SPINE_PROFILE;

  const sampleProfile = (z: number): [number, number] => {
    for (let i = 1; i < prof.length; i++) {
      const [z0, y0, w0] = prof[i - 1];
      const [z1, y1, w1] = prof[i];
      if (z <= z0 && z >= z1) {
        const t = (z - z0) / (z1 - z0);
        return [y0 + t * (y1 - y0), w0 + t * (w1 - w0)];
      }
    }
    const last = prof[prof.length - 1];
    return [last[1], last[2]];
  };

  const launchZs = isRep ? [170, 128, 86, 44] : [96, 70, 44, 20];
  const launchPoints = launchZs.map((z) => {
    const [rimY] = sampleProfile(z);
    return new THREE.Vector3(0, rimY + (isRep ? 5.5 : 7.0), z);
  });
  const fieldMat = new THREE.MeshBasicMaterial({ color: 0x5ee8ff, transparent: true, opacity: 0.62 });
  return { group, launchPoints, fieldMat };
}

// ---------------------------------------------------------------------------------------------
// Vulture Droid landed stance: continuously animates the articulated vulture.glb in place so
// its four wing blades fold downward into crossed-X walker legs and its head rises on a neck.
// ---------------------------------------------------------------------------------------------
export interface VultureStanceRig {
  /** 0 = flight wings, 1 = standing/walking on four crossed-X wing-legs with upright red-eyed head. */
  setStance(k: number, timeSec?: number, walkPhase?: number, walkAmp?: number): void;
  readonly root: THREE.Object3D;
}

/**
 * Attach the walking-mode animation rig to a built Vulture fighter (`vulture` or `vulture_tpm`).
 * Animates `VultureLegFL/RL/FR/RR`, `VultureNeck`, and `VultureHead` continuously in place.
 */
export function attachVultureWalkerStance(builtRoot: THREE.Object3D, flightCraft: THREE.Object3D, gearHeight: number): VultureStanceRig | null {
  const legSpecs: readonly { name: string; side: number; front: number }[] = [
    { name: 'VultureLegFL', side: -1, front: 1 },
    { name: 'VultureLegRL', side: -1, front: -1 },
    { name: 'VultureLegFR', side: 1, front: 1 },
    { name: 'VultureLegRR', side: 1, front: -1 },
  ];

  const legs: {
    hipRoll: THREE.Group;
    legPitch: THREE.Group;
    side: number;
    front: number;
    restX: number;
    restY: number;
    restZ: number;
  }[] = [];

  for (const spec of legSpecs) {
    const legNode = flightCraft.getObjectByName(spec.name);
    if (!legNode || !legNode.parent) return null;
    const parent = legNode.parent;
    const hipRoll = new THREE.Group();
    hipRoll.name = `${spec.name}_HipRoll`;
    hipRoll.position.copy(legNode.position);
    parent.add(hipRoll);

    const legPitch = new THREE.Group();
    legPitch.name = `${spec.name}_LegPitch`;
    hipRoll.add(legPitch);

    legNode.position.set(0, 0, 0);
    legNode.rotation.set(0, 0, 0);
    legPitch.add(legNode);

    legs.push({
      hipRoll,
      legPitch,
      side: spec.side,
      front: spec.front,
      restX: hipRoll.position.x,
      restY: hipRoll.position.y,
      restZ: hipRoll.position.z,
    });
  }

  const head = flightCraft.getObjectByName('VultureHead') ?? null;
  const neck = flightCraft.getObjectByName('VultureNeck') ?? null;
  if (head) head.rotation.order = 'YXZ';
  const headRest = head ? head.position.clone() : null;
  const neckRest = neck ? neck.position.clone() : null;
  const restCraftY = flightCraft.position.y;

  // Collect ONLY articulated airframe meshes for ground-clearance sampling (ignore plumes / muzzle flashes)
  const hullMeshes: THREE.Mesh[] = [];
  const collectPartMeshes = (obj: THREE.Object3D | null) => {
    if (!obj) return;
    obj.traverse((c) => {
      const m = c as THREE.Mesh;
      if (m.isMesh && m.geometry) hullMeshes.push(m);
    });
  };
  collectPartMeshes(flightCraft.getObjectByName('VultureFuselage') ?? null);
  collectPartMeshes(head);
  collectPartMeshes(neck);
  for (const l of legs) collectPartMeshes(l.legPitch);
  if (hullMeshes.length === 0) return null;

  const smoothstep = (e0: number, e1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-6, e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  const PI_2 = Math.PI * 0.5;
  const applyPose = (kk: number, walkPhase = 0, walkAmp = 0): number => {
    const eTurn = smoothstep(0.0, 0.72, kk);
    const eSplay = smoothstep(0.20, 1.0, kk);
    const eHead = smoothstep(0.36, 1.0, kk);
    const eNeck = smoothstep(0.32, 0.92, kk);
    const wBlend = smoothstep(0.72, 1.0, kk) * Math.max(0, Math.min(1, walkAmp));

    const basePitch = PI_2 * eTurn;
    const splay = 0.21 * eSplay;

    for (const l of legs) {
      // Diagonal quadruped gait pairs: (FL + RR) vs (FR + RL)
      const diagOff = l.side * l.front < 0 ? 0 : Math.PI;
      const legPh = walkPhase + diagOff;
      const swing = Math.max(0, Math.sin(legPh)) * wBlend;
      const stridePitch = 0.22 * Math.cos(legPh) * wBlend;
      const hipX = l.restX + (l.front > 0 ? l.side * 0.07 : -l.side * 0.03) * eSplay;
      const hipY = l.restY + 0.34 * swing;
      l.hipRoll.position.set(hipX, hipY, l.restZ);
      l.legPitch.rotation.set(basePitch - l.front * splay + stridePitch, 0, 0);
      l.hipRoll.rotation.set(0, 0, l.side * ((l.front > 0 ? 0.065 : 0.045) * eSplay + 0.045 * swing));
    }

    if (neck && neckRest) {
      if (kk < 0.32) {
        neck.visible = false;
        neck.scale.set(0.01, 0.01, 0.01);
        neck.position.copy(neckRest);
        neck.rotation.set(0, 0, 0);
      } else {
        neck.visible = true;
        neck.position.set(neckRest.x, neckRest.y, neckRest.z + 0.35 * eNeck);
        neck.scale.set(1, 0.20 + 1.18 * eNeck, 1);
        neck.rotation.set(0.48 * eNeck, 0, 0);
      }
    }

    if (head && headRest) {
      head.position.set(headRest.x, headRest.y + 1.02 * eHead, headRest.z + 1.05 * eHead);
      head.rotation.x = 0.66 * eHead - 0.05 * wBlend * Math.abs(Math.sin(walkPhase));
      if (kk < 0.84) head.rotation.y = 0;
    }

    flightCraft.rotation.set(
      0.045 * wBlend + Math.cos(walkPhase * 2) * 0.015 * wBlend,
      0,
      Math.sin(walkPhase) * 0.032 * wBlend,
    );
    return Math.abs(Math.sin(walkPhase)) * 0.16 * wBlend;
  };

  // Sample minimum hull vertex Y across k = 0..1 in builtRoot local space for flush grounding
  const SAMPLES = 16;
  const lowest = new Float32Array(SAMPLES + 1);
  const v = new THREE.Vector3();
  const inv = new THREE.Matrix4();
  const mm = new THREE.Matrix4();
  for (let i = 0; i <= SAMPLES; i++) {
    applyPose(i / SAMPLES, 0, 0);
    flightCraft.position.y = restCraftY;
    builtRoot.updateMatrixWorld(true);
    inv.copy(builtRoot.matrixWorld).invert();
    let minY = Infinity;
    for (const mesh of hullMeshes) {
      const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (!pos) continue;
      mm.multiplyMatrices(inv, mesh.matrixWorld);
      for (let vi = 0; vi < pos.count; vi++) {
        v.fromBufferAttribute(pos, vi).applyMatrix4(mm);
        if (v.y < minY) minY = v.y;
      }
    }
    lowest[i] = Number.isFinite(minY) ? minY : -gearHeight;
  }
  const standLift = restCraftY + (-gearHeight - lowest[SAMPLES]);
  applyPose(0, 0, 0);
  flightCraft.position.y = restCraftY;

  let lastK = -1;
  let lastWalkAmp = 0;
  let curBaseY = restCraftY;
  return {
    root: flightCraft,
    setStance(k: number, timeSec?: number, walkPhase = 0, walkAmp = 0) {
      const kk = Math.max(0, Math.min(1, k));
      const amp = Math.max(0, Math.min(1, walkAmp));
      if (Math.abs(kk - lastK) >= 1e-4 || amp > 1e-4 || lastWalkAmp > 1e-4) {
        lastK = kk;
        lastWalkAmp = amp;
        const bodyBob = applyPose(kk, walkPhase, amp);
        const f = kk * SAMPLES;
        const i0 = Math.min(SAMPLES - 1, Math.floor(f));
        const low = lowest[i0] + (lowest[i0 + 1] - lowest[i0]) * (f - i0);
        const eLift = smoothstep(0.0, 0.92, kk);
        const yLerp = restCraftY + (standLift - restCraftY) * eLift;
        const yFloor = restCraftY + (-gearHeight - low);
        curBaseY = kk <= 1e-4 ? restCraftY : Math.max(yLerp, yFloor);
        flightCraft.position.y = curBaseY + bodyBob;
      }
      if (head) {
        const eScan = smoothstep(0.84, 1.0, kk);
        const scanRate = amp > 0.05 ? 1.15 : 0.85;
        head.rotation.y = eScan > 0 && typeof timeSec === 'number' ? Math.sin(timeSec * scanRate) * 0.24 * eScan : 0;
      }
    },
  };
}

/** Preload all Open-Galaxy hangar halls, deck equipment props, and maintenance droids before entering a 3D hangar. */
export async function preloadFotgHangarAssets(): Promise<void> {
  const keys = Object.keys(HANGAR_ASSET_FILES) as FotgHangarAssetKey[];
  await Promise.all(keys.map((k) => loadFotgHangarAsset(k)));
}

/** Animate all astromech droid domes mounted inside a carrier hangar scene. */
export function animateHangarAstromechs(hangarGroup: THREE.Object3D | null | undefined, dt: number): void {
  if (!hangarGroup || dt <= 0) return;
  const domes = hangarGroup.userData.astromechDomes as THREE.Object3D[] | undefined;
  if (!domes || domes.length === 0) return;
  for (let i = 0; i < domes.length; i++) {
    animateAstromechDome(domes[i], dt, false);
  }
}

/**
 * Populate a 3D Carrier Hangar Bay with authentic Open-Galaxy hangar hall architecture,
 * yellow starfighter boarding ladders, maintenance gantries, cargo containers, deck floodlights,
 * and R2-D2 / R5-D4 / GNK Gonk / WED-15 Treadwell maintenance droids around each parked starfighter bay.
 */
export function populateOpenGalaxyHangarScene(
  hangarGroup: THREE.Group,
  opts: {
    style: 'rebel' | 'republic';
    origin: THREE.Vector3;
    bays: { pos: THREE.Vector3; padRadius: number }[];
  },
): void {
  const { style, origin, bays } = opts;
  const ox = origin.x;
  const oy = origin.y;
  const oz = origin.z;

  const hangarDomes: THREE.Object3D[] = [];
  hangarGroup.userData.astromechDomes = hangarDomes;

  const hallKey: FotgHangarAssetKey = style === 'rebel' ? 'rebel_hangar' : 'imperial_hangar';
  const mountHall = (hall: THREE.Group) => {
    if (style === 'rebel') {
      hall.position.set(ox, oy, oz + 12.0);
      hall.scale.set(0.98, 1.08, 0.76);
    } else {
      // imperial_hangar.glb internal flight-deck floor plane sits at raw_y = +0.65 (+0.377 m at 0.58 scale)
      hall.position.set(ox, oy - 0.65 * 0.58, oz + 8.0);
      hall.scale.set(0.92, 0.58, 0.82);
    }
    hangarGroup.add(hall);
  };
  const syncHall = cloneFotgHangarAssetSync(hallKey);
  if (syncHall) {
    mountHall(syncHall);
  } else {
    void loadFotgHangarAsset(hallKey).then((hall) => {
      if (hall) mountHall(hall);
    });
  }

  // Dress each starfighter bay with authentic Open-Galaxy yellow boarding ladder, droids & ordnance containers
  const propKeys: FotgHangarAssetKey[] = [
    'yellow_ladder',
    'gantry_platform',
    'container_green',
    'container_red',
    'hangar_light',
    'droid_r2',
    'droid_r5',
    'droid_gonk',
    'droid_wed',
  ];
  const mountProps = ([
    ladderTpl,
    gantryTpl,
    contGreenTpl,
    contRedTpl,
    lightTpl,
    r2Tpl,
    r5Tpl,
    gonkTpl,
    wedTpl,
  ]: (THREE.Group | null)[]) => {
    const propsRoot = new THREE.Group();
    propsRoot.name = 'OpenGalaxyHangarProps';

    const registerDroid = (inst: THREE.Group) => {
      const dome = inst.getObjectByName('AstromechDome');
      if (dome) {
        dome.userData.astroYaw = 0;
        dome.userData.astroTarget = (Math.random() - 0.5) * 1.4;
        dome.userData.astroTimer = 1.2 + Math.random() * 2.5;
        hangarDomes.push(dome);
      }
      propsRoot.add(inst);
    };

    for (let i = 0; i < bays.length; i++) {
      const bay = bays[i];
      const bx = bay.pos.x;
      const bz = bay.pos.z;
      const r = bay.padRadius;

      // Yellow starfighter cockpit boarding ladder angled right alongside the parked fighter
      if (ladderTpl) {
        const lad = ladderTpl.clone(true);
        const side = i % 2 === 0 ? -1 : 1;
        lad.position.set(bx + side * Math.min(r * 0.62, 5.2), oy, bz - Math.min(r * 0.25, 2.2));
        lad.rotation.y = side < 0 ? 0.42 : -0.42;
        propsRoot.add(lad);
      }

      // Authentic Star Wars Hangar Droids (R2-D2, R5-D4, GNK Gonk Power Droid, WED-15 Treadwell Repair Droid)
      const droidTpl = i % 4 === 0 ? r2Tpl : i % 4 === 1 ? r5Tpl : i % 4 === 2 ? wedTpl : gonkTpl;
      if (droidTpl) {
        const dr = droidTpl.clone(true);
        dr.position.set(bx - r * 0.74, oy, bz + r * 0.62);
        dr.rotation.y = 2.35 + (i % 3) * 0.4;
        registerDroid(dr);
      }
      const auxAstroTpl = i % 2 === 1 ? r2Tpl : r5Tpl;
      if (auxAstroTpl) {
        const astro = auxAstroTpl.clone(true);
        astro.position.set(bx + r * 0.72, oy, bz - r * 0.48);
        astro.rotation.y = -1.9 + (i % 2) * 0.65;
        registerDroid(astro);
      }

      // Stacked green & red Star Wars cargo/ordnance containers aft of each bay
      const contA = (i % 2 === 0 ? contRedTpl : contGreenTpl)?.clone(true);
      if (contA) {
        contA.position.set(bx + r * 0.72, oy, bz + r * 0.78);
        contA.rotation.y = 0.28 * (i % 2 === 0 ? 1 : -1);
        propsRoot.add(contA);
      }
      if (contGreenTpl && i % 2 === 0) {
        const contB = contGreenTpl.clone(true);
        contB.position.set(bx + r * 0.72 + 2.6, oy, bz + r * 0.86);
        contB.rotation.y = -0.52;
        propsRoot.add(contB);
      }

      // Deck floodlight stanchions illuminating the launch lane ahead of outer/alternate bays
      if (lightTpl && (i === 0 || i === bays.length - 1 || i % 2 === 1)) {
        const lt = lightTpl.clone(true);
        lt.position.set(bx + (i < bays.length / 2 ? -1 : 1) * (r * 0.82), oy, bz - r * 0.82);
        lt.rotation.y = i < bays.length / 2 ? 0.65 : -0.65;
        propsRoot.add(lt);
      }
    }

    // Rear & flank maintenance service gantries overlooking the squadron line
    if (gantryTpl && bays.length >= 2) {
      const minX = bays[0].pos.x;
      const maxX = bays[bays.length - 1].pos.x;
      for (const gx of [minX - 11.5, 0, maxX + 11.5]) {
        const g = gantryTpl.clone(true);
        g.position.set(gx === 0 ? ox : gx, oy, gx === 0 ? oz + 27.5 : oz + 14.0);
        g.rotation.y = gx === 0 ? 0 : (gx < ox ? Math.PI * 0.5 : -Math.PI * 0.5);
        propsRoot.add(g);
      }
    }

    hangarGroup.add(propsRoot);

    if (style === 'republic') {
      for (let i = 0; i < bays.length; i++) {
        if (i % 2 !== 0 && i !== bays.length - 1) continue;
        const bay = bays[i];
        const variant = i % 4 === 0 ? 'clone_p1' : 'clone_p2';
        void buildStaticHangarCloneGuard(variant).then((guard) => {
          if (!guard) return;
          const side = i % 2 === 0 ? 1 : -1;
          guard.position.set(bay.pos.x + side * Math.min(bay.padRadius * 0.68, 6.2), oy, bay.pos.z - Math.min(bay.padRadius * 0.42, 3.8));
          guard.rotation.y = Math.PI + side * 0.36;
          propsRoot.add(guard);
        });
      }
    }
  };

  if (propKeys.every((k) => Boolean(hangarAssetCache[k]))) {
    mountProps(propKeys.map((k) => hangarAssetCache[k] ?? null));
  } else {
    void Promise.all(propKeys.map((k) => loadFotgHangarAsset(k))).then(mountProps);
  }
}

let _cisDroidVisorTex: THREE.CanvasTexture | null = null;
function getCisDroidVisorTex(): THREE.CanvasTexture {
  if (_cisDroidVisorTex) return _cisDroidVisorTex;
  const W = 512;
  const H = 320;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  // Armored peripheral CIS photoreceptor optic vignette
  const vg = ctx.createRadialGradient(W * 0.5, H * 0.5, H * 0.34, W * 0.5, H * 0.5, W * 0.56);
  vg.addColorStop(0.0, 'rgba(0,0,0,0.0)');
  vg.addColorStop(0.68, 'rgba(24,4,4,0.06)');
  vg.addColorStop(0.88, 'rgba(18,3,4,0.48)');
  vg.addColorStop(1.0, 'rgba(6,2,3,0.88)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);

  // Subtle crimson CIS droid neural rangefinder arcs & telemetry ticks
  ctx.strokeStyle = 'rgba(255, 56, 38, 0.34)';
  ctx.lineWidth = 1.6;
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(W * 0.5, H * 0.5, 118, s > 0 ? -0.44 : Math.PI - 0.44, s > 0 ? 0.44 : Math.PI + 0.44);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(W * 0.5 + s * 134, H * 0.5 - 48);
    ctx.lineTo(W * 0.5 + s * 148, H * 0.5 - 48);
    ctx.moveTo(W * 0.5 + s * 138, H * 0.5);
    ctx.lineTo(W * 0.5 + s * 156, H * 0.5);
    ctx.moveTo(W * 0.5 + s * 134, H * 0.5 + 48);
    ctx.lineTo(W * 0.5 + s * 148, H * 0.5 + 48);
    ctx.stroke();
  }

  // Top & bottom crimson photoreceptor bezel framing bars
  ctx.strokeStyle = 'rgba(255, 44, 28, 0.45)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(76, 22);
  ctx.lineTo(192, 22);
  ctx.lineTo(208, 34);
  ctx.moveTo(W - 76, 22);
  ctx.lineTo(W - 192, 22);
  ctx.lineTo(W - 208, 34);
  ctx.stroke();

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  _cisDroidVisorTex = t;
  return t;
}

export const CANON_SHIP_GLB_SCALE: Record<ShipVariant, number> = {
  starfighter: 1.025, // T-65B X-Wing: 12.20m GLB -> 12.50m canon length (11.24m span)
  xwing_t70: 1.025, // Poe Dameron Black One T-70 X-Wing: 12.50m canon length
  awing: 0.720, // RZ-1 A-Wing: 9.60m GLB -> 6.91m canon length (4.51m width)
  ywing: 1.177, // BTL-A4 Y-Wing: 13.80m GLB -> 16.24m canon length (8.24m width)
  uwing: 1.280, // UT-60D U-Wing: 14.60m GLB -> 18.69m hull / 24.98m folded canon length (27.3m open span)
  bwing: 1.018, // A/SF-01 B-Wing: 16.61m GLB -> 16.91m canon airfoil span
  ewing: 1.000, // E-Wing Escort: 11.20m canon length
  yt1300: 1.782, // YT-1300 Millennium Falcon: 19.50m GLB -> 34.75m canon length (25.48m width)
  arc170: 0.947, // ARC-170 Heavy Fighter: 23.87m GLB -> 22.60m canon wingspan (13.45m length)
  tie_fighter: 0.941, // TIE/ln Fighter: 6.80m GLB -> 6.40m canon length (7.57m panel height)
  tie_interceptor: 1.000, // TIE/IN Interceptor: 9.60m canon length
  tie_bomber: 0.755, // TIE/sa Bomber: 10.60m GLB -> 8.00m canon length (8.69m width)
  tie_phantom: 0.860, // V38 TIE Phantom: 11.40m GLB -> 9.80m canon length
  lambda: 1.282, // Lambda T-4a Shuttle: 15.60m GLB -> 20.00m canon length
  vwing: 0.963, // Alpha-3 Nimbus V-Wing: 8.20m GLB -> 7.90m canon length
  z95: 1.035, // Z-95 Headhunter: 11.40m GLB -> 11.80m canon length
  n1: 1.038, // Naboo N-1 Starfighter: 10.60m GLB -> 11.00m canon length
  delta7: 0.860, // Delta-7 Aethersprite: 9.30m GLB -> 8.00m canon length (3.90m width)
  delta7b: 1.000, // Anakin's Delta-7B Aethersprite: baked 8.00m canon length (3.87m width)
  eta2_anakin: 0.724, // Eta-2 Actis Interceptor: 7.56m GLB -> 5.47m canon length (4.60m width)
  eta2_obiwan: 0.724, // Eta-2 Actis Interceptor: 7.56m GLB -> 5.47m canon length (4.60m width)
  eta2_ahsoka: 0.724,
  eta2_mace: 0.724,
  eta2_mustafar: 0.724,
  eta2_utapau: 0.724,
  eta2_yoda: 1.000, // Yoda's Custom Eta-2 Starfighter: baked 4.65m canon length (3.90m width)
  vulture: 0.967, // CIS Navy Vulture Droid: 7.20m GLB -> 6.96m canon length
  vulture_tpm: 0.967, // Episode I Trade Federation Brown Vulture Droid: 7.20m GLB -> 6.96m canon length
  tridroid: 0.794, // Droid Tri-Fighter: 6.80m GLB -> 5.40m canon length (3.30m width)
  hyena: 1.377, // CIS Hyena Droid Bomber: 9.06m GLB -> 12.48m canon length (9.21m width)
  nantex: 0.931, // Geonosian Nantex: 10.53m GLB -> 9.80m canon length
  cis_shuttle: 1.033, // CIS Sheathipede Shuttle: 19.36m GLB -> 20.00m canon length
  tie_defender: 0.955, // TIE/D Defender: 9.63m GLB -> 9.20m canon length
  tie_avenger: 1.030, // TIE/ad Avenger: 9.49m GLB -> 9.77m canon length
  firespray: 1.327, // Firespray-31 Patrol Craft: 16.20m GLB -> 21.50m canon flight length
  cloud_car: 0.891, // Storm IV Twin-Pod Cloud Car: 7.86m GLB -> 7.00m canon length
  snowspeeder: 0.656, // T-47 Snowspeeder: 8.08m GLB -> 5.30m canon length
  v19: 0.955, // V-19 Torrent: 12.56m GLB -> 12.00m canon open wingspan
  laat: 1.000, // LAAT/i Coruscant Guard Gunship: 17.00m canon length (18.62m wingspan)
  ravenclaw: 1.000, // Raven's Claw Moldy Crow successor: 17.50m packed canon length
  ...OG_SHIP_GLB_SCALE,
};

export const CANON_SHIP_HIT_RADIUS: Record<ShipVariant, number> = {
  starfighter: 6.6,
  xwing_t70: 6.6,
  awing: 4.8,
  ywing: 7.6,
  uwing: 10.2,
  bwing: 8.4,
  ewing: 6.2,
  yt1300: 14.5,
  arc170: 8.8,
  tie_fighter: 5.4,
  tie_interceptor: 5.8,
  tie_bomber: 6.4,
  tie_phantom: 6.4,
  lambda: 10.8,
  vwing: 5.2,
  z95: 6.4,
  n1: 5.8,
  delta7: 5.0,
  delta7b: 5.0,
  eta2_anakin: 4.5,
  eta2_obiwan: 4.5,
  eta2_ahsoka: 4.5,
  eta2_mace: 4.5,
  eta2_mustafar: 4.5,
  eta2_utapau: 4.5,
  eta2_yoda: 4.2,
  vulture: 5.0,
  vulture_tpm: 5.0,
  tridroid: 4.5,
  hyena: 7.2,
  nantex: 5.4,
  cis_shuttle: 10.2,
  tie_defender: 6.6,
  tie_avenger: 6.0,
  firespray: 9.8,
  cloud_car: 5.5,
  snowspeeder: 4.6,
  v19: 6.4,
  laat: 8.8,
  ravenclaw: 8.4,
  ...OG_SHIP_HIT_RADIUS,
};

/**
 * Compute exact visible hull & landing-gear bounding box (excluding invisible flash helpers)
 * so parked starships in every hangar bay rest flush on the deck at true 1:1 canon scale.
 */
export function computeParkedShipBounds(rootObj: THREE.Object3D): {
  minY: number;
  maxY: number;
  spanX: number;
  spanZ: number;
  center: THREE.Vector3;
  size: THREE.Vector3;
} {
  const prevPos = rootObj.position.clone();
  rootObj.position.set(0, 0, 0);
  rootObj.updateMatrixWorld(true);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const v = new THREE.Vector3();

  rootObj.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    let cur: THREE.Object3D | null = o;
    while (cur) {
      if (!cur.visible) return;
      if (cur === rootObj) break;
      cur = cur.parent;
    }
    const geom = (o as THREE.Mesh).geometry;
    const pos = geom?.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos) return;
    const mat = o.matrixWorld;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mat);
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
      if (v.z < minZ) minZ = v.z;
      if (v.z > maxZ) maxZ = v.z;
    }
  });

  rootObj.position.copy(prevPos);
  rootObj.updateMatrixWorld(true);

  if (!Number.isFinite(minY)) {
    return {
      minY: -1.4,
      maxY: 1.6,
      spanX: 8,
      spanZ: 10,
      center: new THREE.Vector3(0, 0.1, 0),
      size: new THREE.Vector3(8, 3, 10),
    };
  }
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const spanZ = maxZ - minZ;
  return {
    minY,
    maxY,
    spanX,
    spanZ,
    center: new THREE.Vector3((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5),
    size: new THREE.Vector3(spanX, spanY, spanZ),
  };
}

function buildCisDroidOpticCockpit(variant: 'tridroid' | 'vulture' | 'hyena'): THREE.Group | null {
  const hull = cloneFotgModel(variant);
  if (!hull) return null;
  const s = CANON_SHIP_GLB_SCALE[variant] ?? 1.0;
  hull.scale.setScalar(s);
  const root = new THREE.Group();
  // Anchor camera eye (0,0,0) directly at the droid brain's red photoreceptor core
  // looking forward (+Z) past the real 3D nose cannon & outer arms/prongs
  if (variant === 'tridroid') {
    hull.position.set(0, -0.34 * s, -1.98 * s);
  } else if (variant === 'hyena') {
    hull.position.set(0.84 * s, -0.92 * s, -0.95 * s);
  } else {
    hull.position.set(0, -0.36 * s, -1.52 * s);
  }
  hull.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      m.castShadow = false;
      m.receiveShadow = false;
      m.frustumCulled = false;
    }
  });
  root.add(hull);

  // 360-degree stereo-safe 3D CIS Armored Photoreceptor Cranial Chamber for VR & Cockpit head-look
  const armorMat = new THREE.MeshStandardMaterial({
    name: 'cis_vr_cranial_armor',
    color: 0x1b2029,
    roughness: 0.34,
    metalness: 0.78,
    envMapIntensity: 1.45,
    side: THREE.DoubleSide,
  });
  attachStarshipMetalShader(armorMat, 4.5, 'anodized');

  const crimsonBusMat = new THREE.MeshBasicMaterial({ color: 0xff3b28 });
  const amberNodeMat = new THREE.MeshBasicMaterial({ color: 0xff9a38 });

  // Rear & peripheral armored cranial shell (open only across the forward +Z photoreceptor viewport!)
  const rearShellGeo = new THREE.SphereGeometry(0.82, 24, 18, Math.PI * 0.22, Math.PI * 1.56, 0.14, Math.PI * 0.86);
  rearShellGeo.rotateY(Math.PI * 0.5);
  const rearShell = new THREE.Mesh(rearShellGeo, armorMat);
  rearShell.frustumCulled = false;
  root.add(rearShell);

  // Physical 3D forward armored optic bezel ring at z = +0.58m (true stereo depth in VR!)
  const opticRing = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.048, 12, 32), armorMat);
  opticRing.scale.set(1.32, 0.86, 1.0);
  opticRing.position.set(0, 0.0, 0.58);
  opticRing.frustumCulled = false;
  root.add(opticRing);

  const innerLaserRing = new THREE.Mesh(new THREE.TorusGeometry(0.425, 0.008, 8, 32), crimsonBusMat);
  innerLaserRing.scale.set(1.32, 0.86, 1.0);
  innerLaserRing.position.set(0, 0.0, 0.59);
  innerLaserRing.frustumCulled = false;
  root.add(innerLaserRing);

  // 6 Structural cranial ribs & glowing neural processor conduits arching back from the optic bezel
  for (let i = 0; i < 6; i++) {
    const ang = (i / 5 - 0.5) * Math.PI * 1.35 + Math.PI * 0.5;
    const cx = Math.cos(ang) * 0.58;
    const cy = Math.sin(ang) * 0.44 - 0.06;
    const ribCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(cx * 0.95, cy * 0.85, 0.56),
      new THREE.Vector3(cx * 1.25, cy * 1.15, 0.05),
      new THREE.Vector3(cx * 0.85, cy * 0.90, -0.58),
    ]);
    const rib = new THREE.Mesh(new THREE.TubeGeometry(ribCurve, 10, 0.026, 7, false), armorMat);
    rib.frustumCulled = false;
    root.add(rib);

    const bus = new THREE.Mesh(
      new THREE.TubeGeometry(ribCurve, 10, 0.007, 6, false),
      i % 2 === 0 ? crimsonBusMat : amberNodeMat,
    );
    bus.position.y -= 0.018;
    bus.frustumCulled = false;
    root.add(bus);
  }

  // Lower droid gyroscopic stabilizer core & stereo-safe curved photoreceptor lens glass (depthTest: true!)
  const gyroCore = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.22, 16), armorMat);
  gyroCore.position.set(0, -0.64, -0.05);
  gyroCore.frustumCulled = false;
  root.add(gyroCore);

  const visorGeo = new THREE.PlaneGeometry(1.16, 0.72, 14, 1);
  const pos = visorGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    pos.setZ(i, -x * x * 0.16);
  }
  visorGeo.rotateY(Math.PI);
  visorGeo.computeVertexNormals();
  const visorMat = new THREE.MeshBasicMaterial({
    map: getCisDroidVisorTex(),
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    depthTest: true,
  });
  const visorMesh = new THREE.Mesh(visorGeo, visorMat);
  visorMesh.position.set(0, 0, 0.60);
  visorMesh.frustumCulled = false;
  root.add(visorMesh);
  return root;
}

/**
 * Build a complete 360-degree VR-ready cockpit cabin enclosure around the pilot's eye (0, 0, 0)
 * so looking down, up, left, right, or over your shoulder in WebXR VR reveals a fully sculpted
 * ejection seat, rear pressure bulkhead, side switch consoles, rudder pedals, headless flight-suit
 * pilot legs & gloved hands, live-moving 3D flight stick/yoke & throttle lever, and overhead canopy glass!
 */
function augmentStarfighterCockpitForVR(root: THREE.Group, variant: ShipVariant): void {
  root.updateMatrixWorld(true);
  const bbox = new THREE.Box3().setFromObject(root);
  const rawHalfW = Number.isFinite(bbox.max.x) ? Math.max(Math.abs(bbox.min.x), Math.abs(bbox.max.x)) : 0.46;
  const stationW = Math.max(0.32, Math.min(0.48, rawHalfW * 0.88));
  const floorY = Number.isFinite(bbox.min.y) ? Math.max(-0.88, Math.min(-0.68, bbox.min.y + 0.08)) : -0.78;
  const hasOpenBack = !Number.isFinite(bbox.min.z) || bbox.min.z > -0.78;
  const hasMissingSides = !Number.isFinite(bbox.min.z) || bbox.min.z > -0.05; // e.g. nantex & cis_shuttle (minZ = +0.09)
  const rearZ = hasMissingSides ? -0.62 : Math.min(-0.40, Math.max(-0.82, (Number.isFinite(bbox.min.z) ? bbox.min.z : -0.52) + 0.05));

  const isImperial =
    variant.startsWith('tie_') || variant === 'lambda';
  const isRepublic =
    variant === 'arc170' || variant === 'vwing' || variant === 'v19' || variant === 'laat' || variant === 'n1' || variant === 'delta7' || variant.startsWith('eta2_');
  const isJedi = variant === 'delta7' || variant === 'delta7b' || variant.startsWith('eta2_');
  const isYokeCraft =
    isImperial || variant === 'yt1300' || variant === 'cloud_car' || variant === 'cis_shuttle' || variant === 'uwing' || variant === 'ravenclaw';
  const hasAstromech =
    variant === 'starfighter' || variant === 'xwing_t70' || variant === 'ywing' || variant === 'arc170' || variant === 'n1' || variant === 'ewing';

  const cabinColor = isImperial ? 0x161a21 : isRepublic ? 0x262b34 : 0x22262e;
  const trimColor = isImperial ? 0x2c3340 : variant === 'n1' ? 0x8b939e : 0x454d59;
  const seatColor = isImperial ? 0x111419 : isRepublic ? 0x3b2322 : 0x2e2620;
  const suitColor = isImperial ? 0x14171c : isJedi ? 0x5c4028 : isRepublic ? 0xcfd6e0 : 0xd4581a;
  const gloveColor = isImperial ? 0x0c0e12 : 0x1f2228;
  const canopyStyle = getCockpitCanopyStyle(variant);

  const cabinMat = new THREE.MeshStandardMaterial({
    name: 'vr_ck_cabin',
    color: cabinColor,
    roughness: 0.56,
    metalness: 0.52,
    envMapIntensity: 1.15,
    side: THREE.DoubleSide,
  });
  attachStarshipMetalShader(cabinMat, 4.4, isImperial ? 'anodized' : 'alloy', canopyStyle);
  const trimMat = new THREE.MeshStandardMaterial({
    name: 'vr_ck_trim',
    color: trimColor,
    roughness: variant === 'n1' ? 0.14 : 0.34,
    metalness: variant === 'n1' ? 0.92 : 0.74,
    envMapIntensity: 1.45,
  });
  attachStarshipMetalShader(
    trimMat,
    4.4,
    variant === 'n1' ? 'chrome' : isImperial ? 'anodized' : 'alloy',
    canopyStyle,
  );
  const seatMat = new THREE.MeshStandardMaterial({
    name: 'vr_ck_seat',
    color: seatColor,
    roughness: 0.72,
    metalness: 0.14,
  });
  const suitMat = new THREE.MeshStandardMaterial({
    name: 'vr_ck_suit',
    color: suitColor,
    roughness: 0.68,
    metalness: 0.10,
  });
  const gloveMat = new THREE.MeshStandardMaterial({
    name: 'vr_ck_glove',
    color: gloveColor,
    roughness: 0.48,
    metalness: 0.20,
  });
  const ledCyan = new THREE.MeshBasicMaterial({ color: isImperial ? 0x48ff82 : 0x5ce4ff });
  const ledAmber = new THREE.MeshBasicMaterial({ color: isImperial ? 0xff4238 : 0xffae42 });

  const vrStation = new THREE.Group();
  vrStation.name = 'VRCockpitEnclosure';

  // 1. Ribbed Armored Floor Deck & Lower Side Console Skirts (seals bottom hemisphere 100%)
  const deckLen = 0.72 - rearZ;
  const floorDeck = new THREE.Mesh(new THREE.BoxGeometry(stationW * 2.08, 0.05, deckLen), cabinMat);
  floorDeck.position.set(0, floorY, rearZ + deckLen * 0.5 - 0.04);
  vrStation.add(floorDeck);

  for (let r = 0; r < 5; r++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(stationW * 1.85, 0.018, 0.028), trimMat);
    rib.position.set(0, floorY + 0.032, rearZ + 0.16 + r * 0.19);
    vrStation.add(rib);
  }

  for (const s of [-1, 1] as const) {
    const consoleBox = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.28, deckLen * 0.88), cabinMat);
    consoleBox.position.set(s * (stationW - 0.035), floorY + 0.16, rearZ + deckLen * 0.44);
    vrStation.add(consoleBox);

    const topPlate = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.022, deckLen * 0.84), trimMat);
    topPlate.position.set(s * (stationW - 0.035), floorY + 0.305, rearZ + deckLen * 0.44);
    topPlate.rotation.z = s * -0.14;
    vrStation.add(topPlate);

    // Illuminated side diagnostic rocker switches & MFD strip
    for (let k = 0; k < 4; k++) {
      const sw = new THREE.Mesh(
        new THREE.BoxGeometry(0.022, 0.014, 0.032),
        (k + (s > 0 ? 1 : 0)) % 2 === 0 ? ledCyan : ledAmber,
      );
      sw.position.set(s * (stationW - 0.045), floorY + 0.32, -0.06 + k * 0.095);
      vrStation.add(sw);
    }

    // Dual metal rudder pedals in forward footwell
    const pedal = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.13, 0.028), trimMat);
    pedal.position.set(s * 0.135, floorY + 0.10, 0.54);
    pedal.rotation.x = -0.42;
    vrStation.add(pedal);
  }

  // 2. Curved Rear Pressure Bulkhead & Side Cabin Walls (eliminates open back/side gaps in 360 VR!)
  if (hasOpenBack) {
    const vStr = variant as string;
    const wallTopY = isImperial || vStr === 'lambda' || vStr === 'cis_shuttle' ? 0.56 : 0.14;
    const wallH = Math.max(0.45, wallTopY - floorY);
    const rearArcGeo = new THREE.CylinderGeometry(
      stationW * 1.06,
      stationW * 1.08,
      wallH,
      18,
      1,
      true,
      Math.PI * 0.58,
      Math.PI * 0.84,
    );
    const rearWall = new THREE.Mesh(rearArcGeo, cabinMat);
    rearWall.position.set(0, floorY + wallH * 0.5, rearZ + stationW * 0.36);
    vrStation.add(rearWall);

    // Vertical rear bulkhead stiffening ribs & life-support junction box
    for (const rx of [-0.22, 0, 0.22]) {
      const vRib = new THREE.Mesh(new THREE.BoxGeometry(0.038, wallH * 0.92, 0.045), trimMat);
      vRib.position.set(rx, floorY + wallH * 0.48, rearZ + 0.02);
      vrStation.add(vRib);
    }
  }

  // Full side cockpit walls & forward canopy struts for minimal-mesh cockpits (nantex & cis_shuttle where minZ = +0.09)
  if (hasMissingSides) {
    for (const s of [-1, 1] as const) {
      const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.58, 0.92), cabinMat);
      sideWall.position.set(s * (stationW + 0.02), floorY + 0.42, -0.16);
      vrStation.add(sideWall);

      const archPts = [
        new THREE.Vector3(s * stationW, 0.02, -0.58),
        new THREE.Vector3(s * stationW * 0.88, 0.38, -0.10),
        new THREE.Vector3(s * stationW * 0.72, 0.22, 0.46),
      ];
      const archStrut = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(archPts), 12, 0.024, 7, false),
        trimMat,
      );
      vrStation.add(archStrut);
    }
    const fwdDash = new THREE.Mesh(new THREE.BoxGeometry(stationW * 1.85, 0.22, 0.32), cabinMat);
    fwdDash.position.set(0, -0.34, 0.42);
    fwdDash.rotation.x = -0.22;
    vrStation.add(fwdDash);
  }

  // 3. Sculpted Armored Ejection Seat, Ribbed Backrest, Padded Headrest & 4-Point Flight Harness
  const seatPanY = Math.max(floorY + 0.20, -0.56);
  const seatZ = Math.max(rearZ + 0.14, -0.27);
  const seatCushion = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.08, 0.36), seatMat);
  seatCushion.position.set(0, seatPanY, seatZ + 0.06);
  const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.50, 0.075), seatMat);
  seatBack.position.set(0, seatPanY + 0.27, seatZ - 0.10);
  seatBack.rotation.x = -0.14;
  const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.07), seatMat);
  headrest.position.set(0, seatPanY + 0.56, seatZ - 0.145);
  headrest.rotation.x = -0.10;
  vrStation.add(seatCushion, seatBack, headrest);

  // Astromech R2 unit perched visibly behind the rear canopy on X-Wing / Y-Wing / ARC-170 / N-1 / E-Wing!
  if (hasAstromech && bbox.min.z > -1.55) {
    const r2Mat = new THREE.MeshStandardMaterial({
      name: 'vr_r2_dome',
      color: 0xc8d2de,
      roughness: 0.24,
      metalness: 0.82,
      envMapIntensity: 1.65,
    });
    const r2Blue = new THREE.MeshStandardMaterial({
      name: 'vr_r2_panel',
      color: variant === 'arc170' || variant === 'ywing' ? 0x9e2b25 : variant === 'xwing_t70' ? 0xef6016 : 0x1f56a8,
      roughness: 0.32,
      metalness: 0.55,
    });
    const r2Group = new THREE.Group();
    r2Group.position.set(0, 0.12, rearZ - 0.34);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.23, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), r2Mat);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.235, 0.245, 0.07, 18), r2Blue);
    collar.position.y = -0.03;
    const optic = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.04, 12).rotateX(Math.PI * 0.5), gloveMat);
    optic.position.set(0, 0.11, 0.21);
    const holoLed = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), ledCyan);
    holoLed.position.set(0.07, 0.08, 0.21);
    r2Group.add(dome, collar, optic, holoLed);
    vrStation.add(r2Group);
  }

  // 4. Headless VR Pilot Flight-Suit Torso, Articulated Legs & Flight Boots on Pedals
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.32, 0.19), suitMat);
  torso.position.set(0, seatPanY + 0.21, seatZ - 0.01);
  torso.rotation.x = 0.10;
  vrStation.add(torso);

  if (!isImperial && !isJedi) {
    // Rebel / Republic white armored flak vest & chest life-support box
    const flakVest = new THREE.Mesh(
      new THREE.BoxGeometry(0.315, 0.21, 0.205),
      new THREE.MeshStandardMaterial({ color: 0xdbe0e8, roughness: 0.52, metalness: 0.16 }),
    );
    flakVest.position.set(0, seatPanY + 0.24, seatZ);
    flakVest.rotation.x = 0.10;
    const chestBox = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.10, 0.045), trimMat);
    chestBox.position.set(0, seatPanY + 0.24, seatZ + 0.11);
    vrStation.add(flakVest, chestBox);
  }

  for (const s of [-1, 1] as const) {
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.058, 0.36, 10).rotateX(Math.PI * 0.5), suitMat);
    thigh.position.set(s * 0.115, seatPanY + 0.055, seatZ + 0.21);
    thigh.rotation.x = -0.10;
    thigh.rotation.y = s * 0.06;

    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.046, 0.32, 10), suitMat);
    shin.position.set(s * 0.13, floorY + 0.22, 0.45);
    shin.rotation.x = -0.46;

    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.075, 0.16), gloveMat);
    boot.position.set(s * 0.135, floorY + 0.11, 0.52);
    boot.rotation.x = -0.35;
    vrStation.add(thigh, shin, boot);
  }

  // 5. Live-Animated 3D Center Flight Control Stick / Twin-Horn Yoke + Gloved Right Hand!
  const stickBase = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.075, 0.06, 12), gloveMat);
  stickBase.position.set(0, floorY + 0.04, 0.33);
  vrStation.add(stickBase);

  const stickPivot = new THREE.Group();
  stickPivot.name = 'vrFlightStickPivot';
  stickPivot.position.set(0, floorY + 0.07, 0.33);
  const stickHeight = Math.max(0.22, seatPanY + 0.16 - (floorY + 0.07));
  const stickShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, stickHeight, 10), trimMat);
  stickShaft.position.y = stickHeight * 0.5;
  stickPivot.add(stickShaft);

  if (isYokeCraft) {
    const yokeBar = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.032, 0.036), trimMat);
    yokeBar.position.set(0, stickHeight, 0);
    stickPivot.add(yokeBar);
    for (const s of [-1, 1] as const) {
      const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.020, 0.11, 10), gloveMat);
      horn.position.set(s * 0.115, stickHeight + 0.045, -0.01);
      horn.rotation.x = 0.22;
      const trig = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.014, 0.018), ledAmber);
      trig.position.set(s * 0.115, stickHeight + 0.095, -0.02);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 8), gloveMat);
      hand.scale.set(0.88, 1.12, 1.15);
      hand.position.set(s * 0.115, stickHeight + 0.038, -0.015);
      stickPivot.add(horn, trig, hand);
    }
  } else {
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.022, 0.125, 10), gloveMat);
    grip.position.set(0, stickHeight + 0.05, -0.01);
    grip.rotation.x = 0.20;
    const hatGuard = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.026, 0.048), trimMat);
    hatGuard.position.set(0, stickHeight + 0.11, -0.02);
    const fireBtn = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 8), ledAmber);
    fireBtn.position.set(0, stickHeight + 0.115, -0.042);
    const rightHand = new THREE.Mesh(new THREE.SphereGeometry(0.040, 10, 8), gloveMat);
    rightHand.scale.set(0.92, 1.10, 1.18);
    rightHand.position.set(0.012, stickHeight + 0.042, -0.018);
    stickPivot.add(grip, hatGuard, fireBtn, rightHand);
  }
  vrStation.add(stickPivot);

  // 6. Live-Animated Left-Hand Side Throttle Lever Quadrant (for center-stick fighters)
  const thrPivot = new THREE.Group();
  thrPivot.name = 'vrThrottlePivot';
  thrPivot.position.set(-(stationW - 0.045), floorY + 0.31, 0.17);
  const thrStalk = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.10, 0.024), trimMat);
  thrStalk.position.y = 0.05;
  const thrHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 0.088, 10).rotateZ(Math.PI * 0.5), gloveMat);
  thrHandle.position.set(0.01, 0.10, 0);
  thrPivot.add(thrStalk, thrHandle);
  if (!isYokeCraft) {
    const leftHand = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 8), gloveMat);
    leftHand.scale.set(1.10, 0.88, 1.15);
    leftHand.position.set(0.015, 0.105, -0.01);
    thrPivot.add(leftHand);
  }
  vrStation.add(thrPivot);

  // 7. Curved Overhead Interior Canopy Windshield Glass Dome on open-top fighter cockpits & V-Wing bubble
  if (variant !== 'awing' && !isImperial && (!Number.isFinite(bbox.max.y) || bbox.max.y < 0.44)) {
    const domeW = variant === 'vwing' ? 0.44 : Math.min(0.56, stationW + 0.06);
    const domeCtrl: readonly [number, number, number, number][] =
      variant === 'vwing'
        ? [
            [-0.42, 0.36, -0.05, 0.33],
            [-0.10, 0.43, -0.02, 0.44],
            [0.34, 0.42, -0.02, 0.41],
            [0.80, 0.34, -0.06, 0.29],
            [1.18, 0.23, -0.11, 0.15],
            [1.48, 0.13, -0.14, 0.03],
          ]
        : [
            [rearZ, domeW * 0.92, 0.04, 0.38],
            [-0.15, domeW, 0.02, 0.46],
            [0.25, domeW * 0.98, 0.00, 0.44],
            [0.68, domeW * 0.88, -0.04, 0.34],
            [1.08, domeW * 0.68, -0.10, 0.18],
            [1.38, domeW * 0.44, -0.15, -0.02],
          ];
    const nz = 12;
    const nx = 14;
    const gPos = new Float32Array((nz + 1) * (nx + 1) * 3);
    const gIdx: number[] = [];
    let po = 0;
    for (let iz = 0; iz <= nz; iz++) {
      const f = (iz / nz) * (domeCtrl.length - 1);
      const i0 = Math.min(domeCtrl.length - 2, Math.floor(f));
      const t = f - i0;
      const a = domeCtrl[i0];
      const b = domeCtrl[i0 + 1];
      const z = a[0] + (b[0] - a[0]) * t;
      const hw = a[1] + (b[1] - a[1]) * t;
      const sy = a[2] + (b[2] - a[2]) * t;
      const ty = a[3] + (b[3] - a[3]) * t;
      for (let ix = 0; ix <= nx; ix++) {
        const th = ((ix / nx) * 2 - 1) * (Math.PI * 0.5);
        gPos[po++] = Math.sin(th) * hw;
        gPos[po++] = sy + Math.max(0.01, ty - sy) * Math.pow(Math.max(0, Math.cos(th)), 0.82);
        gPos[po++] = z;
      }
    }
    const rs = nx + 1;
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = iz * rs + ix;
        const b = a + 1;
        const c = a + rs;
        const d = c + 1;
        gIdx.push(a, d, b, a, c, d);
      }
    }
    const domeGeo = new THREE.BufferGeometry();
    domeGeo.setAttribute('position', new THREE.BufferAttribute(gPos, 3));
    domeGeo.setIndex(gIdx);
    domeGeo.computeVertexNormals();
    const domeGlassMat = createCurvedCanopyGlassMaterial('vr_ck_overhead_glass', canopyStyle, 0x7cb8ea);
    const domeMesh = new THREE.Mesh(domeGeo, domeGlassMat);
    domeMesh.frustumCulled = false;
    vrStation.add(domeMesh);

    // Subtle overhead canopy longitudinal / transverse arch rib on X-Wing / Snowspeeder / V-19 / V-Wing / ARC-170
    if (variant === 'starfighter' || variant === 'snowspeeder' || variant === 'arc170' || variant === 'z95' || variant === 'v19' || variant === 'vwing') {
      const hoopPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 16; i++) {
        const th = ((i / 16) * 2 - 1) * (Math.PI * 0.5);
        hoopPts.push(
          new THREE.Vector3(
            Math.sin(th) * domeW * 0.99,
            0.01 + 0.44 * Math.pow(Math.max(0, Math.cos(th)), 0.82),
            0.14,
          ),
        );
      }
      const hoop = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hoopPts), 16, 0.014, 7, false),
        trimMat,
      );
      hoop.frustumCulled = false;
      vrStation.add(hoop);
    }

    // Twin sleek raked windscreen bow ribs framing V-Wing curved bubble canopy
    if (variant === 'vwing') {
      for (const s of [-1, 1] as const) {
        const bow = new THREE.Mesh(
          new THREE.TubeGeometry(
            new THREE.CatmullRomCurve3([
              new THREE.Vector3(s * 0.36, 0.12, 0.16),
              new THREE.Vector3(s * 0.28, 0.26, 0.66),
              new THREE.Vector3(s * 0.18, 0.16, 1.12),
              new THREE.Vector3(s * 0.10, 0.02, 1.44),
            ]),
            12,
            0.011,
            6,
            false,
          ),
          trimMat,
        );
        bow.frustumCulled = false;
        vrStation.add(bow);
      }
    }
  } else if (canopyStyle === 'tie_octagonal') {
    // Curved forward TIE octagonal viewport glass lens catching Fresnel sheen and muzzle glint
    const nr = 7;
    const ns = 16;
    const tiePos = new Float32Array((nr + 1) * (ns + 1) * 3);
    const tieIdx: number[] = [];
    const maxR = 0.46;
    let tp = 0;
    for (let ir = 0; ir <= nr; ir++) {
      const rf = (ir / nr) * maxR;
      const zCurve = 0.78 - 0.08 * ((ir / nr) * (ir / nr));
      for (let is = 0; is <= ns; is++) {
        const ang = (is / ns) * Math.PI * 2;
        tiePos[tp++] = Math.cos(ang) * rf;
        tiePos[tp++] = Math.sin(ang) * rf;
        tiePos[tp++] = zCurve;
      }
    }
    const trs = ns + 1;
    for (let ir = 0; ir < nr; ir++) {
      for (let is = 0; is < ns; is++) {
        const a = ir * trs + is;
        const b = a + 1;
        const c = a + trs;
        const d = c + 1;
        tieIdx.push(a, c, b, b, c, d);
      }
    }
    const tieGlassGeo = new THREE.BufferGeometry();
    tieGlassGeo.setAttribute('position', new THREE.BufferAttribute(tiePos, 3));
    tieGlassGeo.setIndex(tieIdx);
    tieGlassGeo.computeVertexNormals();
    const tieGlassMat = createCurvedCanopyGlassMaterial('tie_fp_viewport_glass', 'tie_octagonal', 0x74a8cc);
    const tieGlassMesh = new THREE.Mesh(tieGlassGeo, tieGlassMat);
    tieGlassMesh.frustumCulled = false;
    vrStation.add(tieGlassMesh);
  }

  vrStation.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.frustumCulled = false;
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });
  root.add(vrStation);

  // Jedi Starfighters (Delta-7 / Delta-7B Aethersprite & Eta-2 Actis): hide legacy GLB astromech meshes
  // and mount our sculpted/32-seg LatheGeometry astromech dome cleanly as JediCockpitDroidDome!
  if (variant === 'delta7' || variant === 'delta7b' || variant === 'eta2_anakin' || variant === 'eta2_obiwan' || variant === 'eta2_ahsoka' || variant === 'eta2_mace' || variant === 'eta2_mustafar' || variant === 'eta2_utapau' || variant === 'eta2_yoda') {
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.material) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      if (mats.some((mt) => /^(Astromech_VW|R2D2_eye|R2_glow|R2_glow_green|BlueGlow|BlueGlow_trans|RedGlow|WhiteGlow|R2_Dome)$/i.test(mt.name ?? ''))) {
        m.visible = false;
      }
    });
    const ckAstroStyle: AstromechStyle =
      variant === 'delta7b' || variant === 'eta2_anakin' || variant === 'eta2_mustafar' || variant === 'eta2_yoda'
        ? 'r2d2'
        : variant === 'eta2_utapau'
          ? 'r4g9'
          : variant === 'eta2_ahsoka'
            ? 'r7a7'
            : variant === 'eta2_mace'
              ? 'r8b7'
              : 'r4p17';
    const ckDome = buildAstromechDroid(ckAstroStyle, variant === 'delta7' || variant === 'delta7b' ? 0.288 : 0.345);
    ckDome.name = 'JediCockpitDroidDome';
    if (variant === 'delta7' || variant === 'delta7b') {
      ckDome.position.set(0.759, -0.698, 1.815);
    } else {
      ckDome.position.set(1.062, -0.420, 1.856);
    }
    ckDome.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.frustumCulled = false;
        o.castShadow = false;
        o.receiveShadow = false;
      }
    });
    root.add(ckDome);
  }
}

/** Animate 3D cockpit flight stick / yoke, throttle lever & Jedi Astromech dome in real time during Cockpit & VR flight! */
export function updateCockpitVrControls(
  cockpitRoot: THREE.Object3D | null | undefined,
  stickX: number,
  stickY: number,
  throttle: number,
  dt = 0,
  time = 0,
): void {
  if (!cockpitRoot) return;
  const stick = cockpitRoot.getObjectByName('vrFlightStickPivot');
  if (stick) {
    stick.rotation.z = -Math.max(-1, Math.min(1, stickX)) * 0.30;
    stick.rotation.x = Math.max(-1, Math.min(1, stickY)) * 0.26;
  }
  const thr = cockpitRoot.getObjectByName('vrThrottlePivot');
  if (thr) {
    thr.rotation.x = -0.32 + Math.max(0, Math.min(1, throttle)) * 0.68;
  }
  const dome = cockpitRoot.getObjectByName('JediCockpitDroidDome');
  if (dome) {
    // Expressive R2-D2 / R4-P17 dome scanning: periodic curious head turns + glancing into banks
    const slowScan = Math.sin(time * 0.42) * 0.52 + Math.sin(time * 1.13) * 0.24;
    const targetYaw = Math.max(-1.35, Math.min(1.35, slowScan - stickX * 0.55));
    const blend = dt > 0 ? 1 - Math.exp(-3.6 * dt) : 1;
    dome.rotation.y += (targetYaw - dome.rotation.y) * blend;
  }
}

/**
 * Lazily load and clone an authentic Fate of the Galaxy 3D first-person cockpit GLB
 * centered directly on the pilot's EYE point (0, 0, 0), or CIS photoreceptor visor for droid fighters.
 */
function buildLaatGunshipCockpit(): THREE.Group | null {
  const hull = cloneFotgModel('laat');
  if (!hull) return null;
  const root = new THREE.Group();
  // Anchor pilot eye (0, 0, 0) inside the upper command/pilot bubble canopy at (0, +0.96, +4.25),
  // looking forward (+Z) over the lower forward canopy, twin chin cannons, and wide Republic gunship wings!
  hull.position.set(0, -0.96, -4.25);
  hull.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      m.castShadow = false;
      m.receiveShadow = false;
      m.frustumCulled = false;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial && mat.transparent) {
          const glassClone = mat.clone() as THREE.MeshStandardMaterial;
          enhanceGlbCockpitGlassMaterial(glassClone, 'trapezoid');
          glassClone.opacity = 0.14;
          m.material = glassClone;
        }
      }
    }
  });
  root.add(hull);

  // Interior Republic Gunship instrument console, armored pilot seat, and animated flight stick + throttle
  const consoleMat = new THREE.MeshStandardMaterial({
    name: 'laat_ck_console',
    color: 0x242932,
    roughness: 0.46,
    metalness: 0.65,
    envMapIntensity: 1.25,
  });
  attachStarshipMetalShader(consoleMat, 4.4, 'alloy', 'trapezoid');
  const maroonTrim = new THREE.MeshStandardMaterial({
    name: 'laat_ck_maroon',
    color: 0x7c1d20,
    roughness: 0.40,
    metalness: 0.45,
  });
  attachStarshipMetalShader(maroonTrim, 4.4, 'alloy', 'trapezoid');
  const dash = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.24, 0.34), consoleMat);
  dash.position.set(0, -0.34, 0.56);
  dash.rotation.x = -0.28;
  const visorLip = new THREE.Mesh(new THREE.BoxGeometry(0.70, 0.04, 0.14), maroonTrim);
  visorLip.position.set(0, -0.21, 0.48);
  const holoScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.28, 0.12),
    new THREE.MeshBasicMaterial({ color: 0x48e884, transparent: true, opacity: 0.75 }),
  );
  holoScreen.position.set(0, -0.24, 0.41);
  holoScreen.rotation.x = -0.32;
  root.add(dash, visorLip, holoScreen);

  augmentStarfighterCockpitForVR(root, 'laat');
  return root;
}

export async function loadFotgCockpit(variant: ShipVariant): Promise<THREE.Group | null> {
  if (variant === 'laat') {
    const cachedLaat = cockpitCache.laat;
    if (cachedLaat) return cachedLaat.clone(true);
    const builtLaat = buildLaatGunshipCockpit();
    if (builtLaat) {
      cockpitCache.laat = builtLaat;
      return builtLaat.clone(true);
    }
    return null;
  }
  if (variant === 'tridroid' || variant === 'vulture' || variant === 'vulture_tpm' || variant === 'hyena') {
    const cachedDroid = cockpitCache[variant];
    if (cachedDroid) return cachedDroid.clone(true);
    const cockpitKind = variant === 'vulture_tpm' ? 'vulture' : variant;
    const builtDroid = buildCisDroidOpticCockpit(cockpitKind);
    if (builtDroid) {
      cockpitCache[variant] = builtDroid;
      return builtDroid.clone(true);
    }
    return null;
  }
  const file = COCKPIT_FILES[variant];
  if (!file) return null;
  const existing = cockpitCache[variant];
  if (existing) return existing.clone(true);

  let pending = cockpitPending[variant];
  if (!pending) {
    const ultraLow = _ultraLowMode;
    const lowMemCockpit = ultraLow || getPbrQualityTier() !== 'desktop';
    pending = runSerializedMobile(lowMemCockpit, () => {
      const loader = new GLTFLoader();
      return loader
        .loadAsync(withGlbCacheBust(`${fotgBaseUrl}cockpits/${file}`))
        .then((gltf) => {
          const root = gltf.scene;
          const cockpitCanopyStyle = getCockpitCanopyStyle(variant);
          const isJediCockpit = variant === 'delta7' || variant === 'delta7b' || variant.startsWith('eta2_');
          const cockpitProfile: ShipMetalProfile =
            variant === 'n1' ? 'chrome' : isJediCockpit ? 'jedi_pbr' : variant.startsWith('tie_') ? 'anodized' : 'alloy';
          root.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              const m = obj as THREE.Mesh;
              m.castShadow = false;
              m.receiveShadow = false;
              m.frustumCulled = false;
              const mats = Array.isArray(m.material) ? m.material : [m.material];
              for (const mat of mats) {
                if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
                  const sm = mat as THREE.MeshStandardMaterial;
                  const ckName = (sm.name || '').toLowerCase();
                  if (lowMemCockpit) {
                    downscaleMobileTexture(sm.map, 512);
                    downscaleMobileTexture(sm.emissiveMap, 256);
                    downscaleMobileTexture(sm.normalMap, 256);
                    stripSecondaryPbrMapsOnMobile(sm, ultraLow);
                  }
                  sm.envMapIntensity = isJediCockpit ? 2.0 : 1.65;
                  if (ckName.includes('hud')) {
                    sm.transparent = true;
                    sm.opacity = 0.28;
                    sm.depthWrite = false;
                  } else if (sm.transparent || ckName.includes('glass')) {
                    enhanceGlbCockpitGlassMaterial(sm, cockpitCanopyStyle);
                  } else {
                    if (sm.normalMap) sm.normalScale.set(isJediCockpit ? 1.25 : 1.08, isJediCockpit ? 1.25 : 1.08);
                    attachStarshipMetalShader(sm, 4.2, cockpitProfile, cockpitCanopyStyle);
                  }
                  if (sm.emissiveMap) {
                    sm.emissive.setHex(0xffffff);
                    sm.emissiveIntensity = 1.6;
                  }
                  sm.needsUpdate = true;
                }
              }
            }
          });
          if (isJediCockpit) {
            const ckLiveryKey: FotgModelKey =
              variant === 'delta7b' ? 'delta7_yellow' : variant === 'eta2_yoda' ? 'eta2_mustafar' : (variant as FotgModelKey);
            paintCustomLivery(ckLiveryKey, root, !ultraLow);
          }
          if (variant === 'awing') {
            attachAWingCockpitCanopy(root);
          }
          augmentStarfighterCockpitForVR(root, variant);
          cockpitCache[variant] = root;
          return root;
        })
        .catch((e) => {
          console.warn(`FotG cockpit load failed (${variant}):`, e);
          return null;
        });
    });
    cockpitPending[variant] = pending;
  }
  const src = await pending;
  return src ? src.clone(true) : null;
}

/**
 * Preload all 3D starfighter cockpit GLBs into RAM during startup (concurrency-throttled)
 * so switching cameras to Cockpit / VR view during gameplay never stalls on network or GLB parsing.
 */
export async function preloadFotgCockpits(
  onProgress?: (ratio: number) => void,
  isMobile = false,
): Promise<void> {
  // On low-RAM mobile devices, cockpits load during the mission loading screen for the chosen ship instead
  if (isMobile) {
    onProgress?.(1);
    return;
  }
  const variants: ShipVariant[] = [
    ...(Object.keys(COCKPIT_FILES) as ShipVariant[]),
    'laat',
    'tridroid',
    'vulture',
    'vulture_tpm',
    'hyena',
  ];
  // Deduplicate GLB fetches where variants share a cockpit file, while populating every cockpitCache slot
  let done = 0;
  let cursor = 0;
  const total = variants.length;
  const workers = Array.from({ length: 4 }, async () => {
    while (cursor < variants.length) {
      const v = variants[cursor++];
      try {
        await loadFotgCockpit(v);
      } catch {
        // Ignore individual cockpit failures
      }
      done++;
      onProgress?.(done / total);
    }
  });
  await Promise.all(workers);
}

let _speederFlapMats: {
  skin: THREE.MeshStandardMaterial;
  stripe: THREE.MeshStandardMaterial;
  well: THREE.MeshStandardMaterial;
} | null = null;

/**
 * Articulated T-47 control surfaces, hinged flush on the GLB hull (each named node rotates about its local X axis):
 * - SnowspeederAirbrakeL / R: dorsal aft airbrake panels, hinged at their front edge on the engine shroud
 * - SnowspeederFlapL / R: trailing-edge steering flaps that follow the sloped outer hull
 * Positive rotation.x lifts the trailing edge on both. +X is the port (left) side.
 */
function attachSnowspeederControlSurfaces(model: THREE.Object3D): void {
  if (!_speederFlapMats) {
    const mk = (name: string, color: number, roughness: number, metalness: number) => {
      const mat = new THREE.MeshStandardMaterial({ color, roughness, metalness });
      mat.name = name;
      return mat;
    };
    _speederFlapMats = {
      skin: mk('speeder_flap_skin', 0xb9bab4, 0.52, 0.34),
      stripe: mk('speeder_flap_stripe', 0x9c2018, 0.58, 0.22),
      well: mk('speeder_flap_well', 0x24272c, 0.62, 0.55),
    };
  }
  const { skin, stripe, well } = _speederFlapMats;
  const addBox = (
    parent: THREE.Object3D,
    mat: THREE.Material,
    sx: number, sy: number, sz: number,
    x: number, y: number, z: number,
    rx = 0,
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    m.position.set(x, y, z);
    m.rotation.x = rx;
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
  };
  for (const s of [1, -1]) {
    const suffix = s > 0 ? 'L' : 'R';

    const brake = new THREE.Group();
    brake.name = `SnowspeederAirbrake${suffix}`;
    brake.position.set(s * 1.46, 0.735, -1.98);
    addBox(brake, skin, 1.0, 0.045, 0.92, 0, 0, -0.46);
    addBox(brake, stripe, 0.8, 0.012, 0.22, 0, 0.026, -0.5);
    addBox(brake, well, 0.86, 0.02, 0.8, 0, -0.03, -0.46);
    // Twin hydraulic actuator rams visible from the chase camera once the panel is open
    addBox(brake, skin, 0.06, 0.06, 0.56, -0.28, -0.07, -0.4, 0.16);
    addBox(brake, skin, 0.06, 0.06, 0.56, 0.28, -0.07, -0.4, 0.16);
    model.add(brake);

    // Matching ventral underside flap (negative rotation.x opens trailing edge downward)
    const ventral = new THREE.Group();
    ventral.name = `SnowspeederVentral${suffix}`;
    ventral.position.set(s * 1.64, -0.665, -2.06);
    addBox(ventral, skin, 0.98, 0.045, 0.90, 0, 0, -0.45);
    addBox(ventral, stripe, 0.78, 0.012, 0.22, 0, -0.026, -0.49);
    addBox(ventral, well, 0.84, 0.02, 0.78, 0, 0.03, -0.45);
    addBox(ventral, skin, 0.06, 0.06, 0.54, -0.26, 0.07, -0.39, -0.16);
    addBox(ventral, skin, 0.06, 0.06, 0.54, 0.26, 0.07, -0.39, -0.16);
    model.add(ventral);

    const mount = new THREE.Group();
    mount.position.set(s * 3.0, -0.63, -3.44);
    mount.rotation.z = -s * 0.49;
    const flap = new THREE.Group();
    flap.name = `SnowspeederFlap${suffix}`;
    addBox(flap, skin, 1.04, 0.05, 0.44, 0, 0, -0.2);
    addBox(flap, stripe, 1.04, 0.054, 0.06, 0, 0, -0.41);
    mount.add(flap);
    model.add(mount);
  }
}

export type AstromechStyle = 'r2d2' | 'r4p17' | 'r4_yellow' | 'r4_blue' | 'r4g9' | 'r7a7' | 'r8b7' | 'r5' | 'bb8';

interface AstromechPalette {
  domeHex: string;
  panelHex: string;
  accentHex: string;
  collarHex: number;
  ledHex: number;
  metalness: number;
  roughness: number;
}

const ASTROMECH_PALETTES: Record<AstromechStyle, AstromechPalette> = {
  // R2-D2: brushed silver metallic dome, royal cobalt-blue panels (#1c52b8), red status LED
  r2d2: { domeHex: '#d4dbe4', panelHex: '#1c52b8', accentHex: '#2c6be0', collarHex: 0x3b424c, ledHex: 0xff2c2c, metalness: 0.84, roughness: 0.20 },
  // R4-P17 (Obi-Wan Red Delta-7 / Eta-2 / ARC-170): burgundy-crimson dome matching hull with brushed titanium panels
  r4p17: { domeHex: '#861e26', panelHex: '#dce0e6', accentHex: '#b8c0ca', collarHex: 0x3b4048, ledHex: 0x66e4ff, metalness: 0.68, roughness: 0.24 },
  // R4 Yellow Squadron (Geonosis Delta-7 Gold): warm golden-ochre dome with brushed silver panels
  r4_yellow: { domeHex: '#c89422', panelHex: '#e0e4e8', accentHex: '#c4cad2', collarHex: 0x42464e, ledHex: 0x66e4ff, metalness: 0.66, roughness: 0.25 },
  // R4 Blue Squadron (Geonosis Delta-7 Slate-Blue): Republic slate-blue dome with silver-white panels
  r4_blue: { domeHex: '#1c4c72', panelHex: '#dde2e8', accentHex: '#c0c8d2', collarHex: 0x343e4c, ledHex: 0x68e8ff, metalness: 0.70, roughness: 0.24 },
  // R4-G9 (Obi-Wan Utapau Blue Eta-2): canonical burnished metallic copper-bronze dome with weathered bronze & crimson collar
  r4g9: { domeHex: '#a85a30', panelHex: '#8c4420', accentHex: '#c6ccd4', collarHex: 0x5c2e26, ledHex: 0x68e8ff, metalness: 0.88, roughness: 0.22 },
  // R7-A7 (Ahsoka): pearl-white/silver dome, burgundy-maroon & lime-green panels/trim, cyan optic, maroon collar
  r7a7: { domeHex: '#e4e8ec', panelHex: '#7ab836', accentHex: '#7e2428', collarHex: 0x6e2024, ledHex: 0x56f0ff, metalness: 0.64, roughness: 0.25 },
  // R8-B7 (Mace Windu): pearl-white dome, royal amethyst-purple & brushed gold panels, cyan optic
  r8b7: { domeHex: '#eae7e0', panelHex: '#662ec4', accentHex: '#c8a64a', collarHex: 0x3d2462, ledHex: 0x62f0ff, metalness: 0.64, roughness: 0.25 },
  // R5 / R2 Rebel Y-Wing unit: off-white dome, crimson-red & slate panels, amber optic
  r5: { domeHex: '#e4e0d6', panelHex: '#a82a26', accentHex: '#505864', collarHex: 0x424852, ledHex: 0xffaa38, metalness: 0.52, roughness: 0.30 },
  // BB-8 / Poe Dameron Resistance dome: pearl white dome, Resistance orange panels, slate trim
  bb8: { domeHex: '#f0eee8', panelHex: '#ef6016', accentHex: '#6c7480', collarHex: 0x2c3038, ledHex: 0x54d8ff, metalness: 0.56, roughness: 0.24 },
};

const _astromechTexCache = new Map<AstromechStyle, THREE.CanvasTexture>();
let _astromechBumpTex: THREE.CanvasTexture | null = null;
let _astromechRoughTex: THREE.CanvasTexture | null = null;

function getAstromechDomeRoughnessTexture(): THREE.CanvasTexture {
  if (_astromechRoughTex) return _astromechRoughTex;
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const imgData = ctx.createImageData(w, h);
  const px = imgData.data;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Horizontal lathe-turned spun metal streaks + subtle hammered burnish patches
      const lathe = jediValueNoise2(x * 0.04, y * 0.85, 311);
      const patina = jediFbm2(x * 0.06, y * 0.06, 337);
      const val = Math.max(0.55, Math.min(0.88, 0.72 + (lathe - 0.5) * 0.14 + (patina - 0.5) * 0.18));
      const b = Math.round(val * 255);
      const o = (y * w + x) * 4;
      px[o] = b;
      px[o + 1] = b;
      px[o + 2] = b;
      px[o + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);

  // Gritty high-roughness recessed grooves & panel seams
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 44, w, 4);
  ctx.fillRect(0, 132, w, 4);
  ctx.fillRect(0, 204, w, 4);
  ctx.fillRect(0, 232, w, 6);

  const panels = 10;
  const step = w / panels;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  for (let i = 0; i < panels; i++) {
    const cx = (i + 0.5) * step;
    const hwTop = step * 0.31;
    const hwBot = step * 0.37;
    ctx.beginPath();
    ctx.moveTo(cx - hwTop, 56);
    ctx.lineTo(cx + hwTop, 56);
    ctx.lineTo(cx + hwBot, 124);
    ctx.lineTo(cx - hwBot, 124);
    ctx.closePath();
    ctx.stroke();
    ctx.strokeRect(cx - hwBot + 2, 144, hwBot * 2 - 4, 52);
  }

  const rTex = new THREE.CanvasTexture(c);
  rTex.wrapS = THREE.RepeatWrapping;
  rTex.colorSpace = THREE.NoColorSpace;
  rTex.anisotropy = 4;
  rTex.needsUpdate = true;
  _astromechRoughTex = rTex;
  return rTex;
}

function getAstromechDomeBumpTexture(): THREE.CanvasTexture {
  if (_astromechBumpTex) return _astromechBumpTex;
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#c8c8c8';
  ctx.fillRect(0, 0, w, h);

  // Recessed machined circumferential seam grooves (v=1 is canvasY=0, v=0 is canvasY=256)
  ctx.fillStyle = '#606060';
  ctx.fillRect(0, 44, w, 4);
  ctx.fillRect(0, 132, w, 4);
  ctx.fillRect(0, 204, w, 4);
  ctx.fillRect(0, 232, w, 6);

  // Recessed seams around 10 symmetrically spaced trapezoid & rectangular panels
  const panels = 10;
  const step = w / panels;
  ctx.strokeStyle = '#585858';
  ctx.lineWidth = 3;
  for (let i = 0; i < panels; i++) {
    const cx = (i + 0.5) * step;
    const hwTop = step * 0.31;
    const hwBot = step * 0.37;
    ctx.beginPath();
    ctx.moveTo(cx - hwTop, 56);
    ctx.lineTo(cx + hwTop, 56);
    ctx.lineTo(cx + hwBot, 124);
    ctx.lineTo(cx - hwBot, 124);
    ctx.closePath();
    ctx.stroke();

    ctx.strokeRect(cx - hwBot + 2, 144, hwBot * 2 - 4, 52);
  }

  const bump = new THREE.CanvasTexture(c);
  bump.wrapS = THREE.RepeatWrapping;
  bump.anisotropy = 4;
  bump.needsUpdate = true;
  _astromechBumpTex = bump;
  return bump;
}

function getAstromechDomeTexture(style: AstromechStyle): THREE.CanvasTexture {
  const cached = _astromechTexCache.get(style);
  if (cached) return cached;
  const pal = ASTROMECH_PALETTES[style];
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Smooth vertical shading gradient on main dome surface (brighter crown, gentle shadow toward skirt lip)
  const baseGrad = ctx.createLinearGradient(0, 0, 0, h);
  baseGrad.addColorStop(0.0, pal.domeHex);
  baseGrad.addColorStop(0.84, pal.domeHex);
  baseGrad.addColorStop(1.0, '#32363e');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle concentric crown cap ring (y = 0..42)
  ctx.fillStyle = pal.panelHex;
  ctx.fillRect(0, 0, w, style === 'r7a7' ? 40 : 34);
  ctx.fillStyle = 'rgba(18, 22, 28, 0.28)';
  ctx.fillRect(0, 44, w, 3);

  // 10 cleanly proportioned ILM-style astromech radar panels (u=0 / x=0,512 sits cleanly between panels 9 and 0!)
  const panels = 10;
  const step = w / panels;
  for (let i = 0; i < panels; i++) {
    const cx = (i + 0.5) * step;
    const hwTop = step * 0.31;
    const hwBot = step * 0.37;

    // Upper curved-bevel trapezoid panel
    const upperCol =
      (style === 'r8b7' || style === 'r7a7') && i % 2 === 1
        ? pal.accentHex
        : pal.panelHex;
    ctx.fillStyle = upperCol;
    ctx.beginPath();
    ctx.moveTo(cx - hwTop, 56);
    ctx.lineTo(cx + hwTop, 56);
    ctx.lineTo(cx + hwBot, 124);
    ctx.lineTo(cx - hwBot, 124);
    ctx.closePath();
    ctx.fill();

    // Subtle crisp dark panel groove & bright upper metallic rim highlight
    ctx.strokeStyle = 'rgba(16, 20, 26, 0.34)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Lower rectangular utility bay panels (skip rear slot behind logic display around x = 256)
    ctx.fillStyle =
      style === 'r5' && i % 2 === 1
        ? pal.accentHex
        : pal.panelHex;
    ctx.fillRect(cx - hwBot + 2, 144, hwBot * 2 - 4, 52);
    ctx.strokeStyle = 'rgba(16, 20, 26, 0.30)';
    ctx.strokeRect(cx - hwBot + 2, 144, hwBot * 2 - 4, 52);
  }

  // Horizontal mid seam groove & clean continuous lower trim band (ZERO jagged triangles!)
  ctx.fillStyle = 'rgba(16, 20, 26, 0.30)';
  ctx.fillRect(0, 132, w, 3);
  ctx.fillRect(0, 204, w, 3);

  ctx.fillStyle = pal.accentHex;
  ctx.fillRect(0, 209, w, 22);

  // Clean uniform dark gunmetal skirt bevel right down to bottom rim (y = 232..256)
  ctx.fillStyle = '#252932';
  ctx.fillRect(0, 232, w, 24);

  // R4-G9 Utapau crimson/silver alternating base collar trim matching film reference
  if (style === 'r4g9') {
    for (let i = 0; i < panels; i++) {
      const segX = Math.round(i * step);
      ctx.fillStyle = i % 2 === 0 ? '#782622' : '#c2c8d0';
      ctx.fillRect(segX + 2, 210, Math.round(step) - 4, 20);
      ctx.fillStyle = '#262930';
      ctx.fillRect(segX, 209, 2, 22);
    }
  }

  // Horizontal spun-metal lathe grain, hammered copper/alloy patina, & oil grime in recessed panel seams
  const imgData = ctx.getImageData(0, 0, w, h);
  const px = imgData.data;
  const patinaAmp = style === 'r4g9' ? 0.16 : 0.085;
  for (let y = 0; y < h; y++) {
    const grooveBand =
      Math.exp(-Math.pow((y - 45) * 0.42, 2)) +
      Math.exp(-Math.pow((y - 133) * 0.42, 2)) +
      Math.exp(-Math.pow((y - 205) * 0.42, 2)) +
      Math.exp(-Math.pow((y - 233) * 0.35, 2));
    for (let x = 0; x < w; x++) {
      const lathe = jediValueNoise2(x * 0.05, y * 0.9, 401);
      const patch = jediFbm2(x * 0.055, y * 0.055, 439);
      const tone = 1.0 + (lathe - 0.5) * 0.08 + (patch - 0.5) * patinaAmp - grooveBand * 0.18;
      const o = (y * w + x) * 4;
      px[o] = Math.max(0, Math.min(255, Math.round(px[o] * tone)));
      px[o + 1] = Math.max(0, Math.min(255, Math.round(px[o + 1] * tone)));
      px[o + 2] = Math.max(0, Math.min(255, Math.round(px[o + 2] * tone)));
    }
  }
  ctx.putImageData(imgData, 0, 0);

  // Rear sensor strip micro-bars centered at u = 0.5 (-Z rear) between panels 4 and 5
  ctx.fillStyle = '#181c24';
  ctx.fillRect(236, 86, 40, 24);
  ctx.fillStyle = '#62d4ff';
  ctx.fillRect(241, 92, 12, 12);
  ctx.fillStyle = '#8ef5a8';
  ctx.fillRect(259, 92, 12, 12);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  _astromechTexCache.set(style, tex);
  return tex;
}

/**
 * Clone the sculpted GLB dome of R2-D2 or R5-D4 scaled cleanly to `radius` at local y = 0 (+Z forward).
 * Returns null if the corresponding hangar GLB is not yet cached.
 */
function cloneSculptedAstromechDome(style: 'r2d2' | 'r5', radius: number): THREE.Group | null {
  const key: FotgHangarAssetKey = style === 'r2d2' ? 'droid_r2' : 'droid_r5';
  const cached = hangarAssetCache[key];
  if (!cached) return null;
  const srcDome = cached.getObjectByName('AstromechDome');
  if (!srcDome) return null;

  const domeClone = srcDome.clone(true);
  domeClone.position.set(0, 0, 0);
  domeClone.rotation.set(0, 0, 0);
  domeClone.scale.set(1, 1, 1);

  const wrap = new THREE.Group();
  wrap.name = `SculptedAstromechDome_${style}`;
  domeClone.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.material) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      const sm = mat as THREE.MeshStandardMaterial;
      if (sm && sm.isMeshStandardMaterial && (sm.emissiveIntensity ?? 0) < 0.5) {
        sm.envMapIntensity = Math.max(sm.envMapIntensity ?? 1.0, 1.9);
        sm.needsUpdate = true;
      }
    }
  });
  wrap.add(domeClone);

  if (style === 'r2d2') {
    const sc = radius / 0.2354;
    wrap.scale.setScalar(sc);
    wrap.position.set(0, -radius * 0.04, 0);
  } else {
    const box = new THREE.Box3().setFromObject(domeClone);
    const rx = (box.max.x - box.min.x) * 0.5;
    const rz = (box.max.z - box.min.z) * 0.5;
    const rRaw = Math.max(0.14, 0.5 * (rx + rz));
    const cx = 0.5 * (box.min.x + box.max.x);
    const cz = 0.5 * (box.min.z + box.max.z);
    const sc = radius / rRaw;
    domeClone.position.set(-cx, 0, -cz);
    wrap.scale.setScalar(sc);
    wrap.position.set(0, -radius * 0.04, 0);
  }
  return wrap;
}

/**
 * Build a crisp Canon Astromech Droid Dome seated cleanly at local y = 0 (+Y up, +Z forward).
 * Uses the sculpted R2-D2 / R5-D4 GLB domes when cached (upgrading asynchronously if still loading),
 * and procedural 32-segment LatheGeometry with sculpted holoprojectors for colored R4 / R7 / R8 / BB-8 units.
 */
export function buildAstromechDroid(style: AstromechStyle, radius: number): THREE.Group {
  const pal = ASTROMECH_PALETTES[style];
  const root = new THREE.Group();
  root.name = `CanonAstromech_${style}`;

  if (style === 'r2d2' || style === 'r5') {
    const sculpted = cloneSculptedAstromechDome(style, radius);
    if (sculpted) {
      root.add(sculpted);
      root.userData.astroYaw = 0;
      root.userData.astroTarget = (Math.random() - 0.5) * 1.4;
      root.userData.astroTimer = 1.6 + Math.random() * 2.4;
      return root;
    }
  }

  const content = new THREE.Group();
  content.name = 'FallbackAstromechDome';
  root.add(content);

  // Recessed inner neck plug strictly narrower than outer skirt (0.88r < 1.00r -> never clips through dome shell!)
  const collarMat = new THREE.MeshStandardMaterial({
    color: pal.collarHex,
    roughness: 0.36,
    metalness: 0.68,
    envMapIntensity: 1.45,
  });
  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.88, radius * 0.90, radius * 0.22, 24),
    collarMat,
  );
  collar.name = 'AstromechCollar';
  collar.position.y = -radius * 0.13;
  content.add(collar);

  // Sleek machined base flange ring cleanly grounding the dome rim
  const metalTrimMat = new THREE.MeshStandardMaterial({
    color: 0x3b424c,
    roughness: 0.26,
    metalness: 0.82,
    envMapIntensity: 1.85,
  });
  const baseFlange = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.995, radius * 0.024, 10, 32).rotateX(Math.PI * 0.5),
    metalTrimMat,
  );
  baseFlange.position.y = -radius * 0.042;
  content.add(baseFlange);

  // Single seamless 32-segment LatheGeometry shell: cylindrical base skirt -> smooth hemisphere apex
  const yC = radius * 0.14;
  const lathePts: THREE.Vector2[] = [
    new THREE.Vector2(radius * 0.96, -radius * 0.07),
    new THREE.Vector2(radius, -radius * 0.04),
    new THREE.Vector2(radius, yC),
  ];
  const arcSteps = 16;
  for (let i = 1; i <= arcSteps; i++) {
    const a = (i / arcSteps) * (Math.PI * 0.5);
    lathePts.push(new THREE.Vector2(Math.max(0.001, Math.cos(a) * radius), yC + Math.sin(a) * radius));
  }
  const domeGeo = new THREE.LatheGeometry(lathePts, 32);
  const domeMat = new THREE.MeshStandardMaterial({
    map: getAstromechDomeTexture(style),
    bumpMap: getAstromechDomeBumpTexture(),
    bumpScale: 0.018,
    roughnessMap: getAstromechDomeRoughnessTexture(),
    roughness: Math.min(1.0, pal.roughness * 1.35),
    metalness: pal.metalness,
    envMapIntensity: 2.0,
  });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.name = 'AstromechDomeShell';
  content.add(dome);

  // Sculpted front photoreceptor bezel + dark chamfered radar eye housing + glossy curved optical lens (+Z)
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x161a22,
    roughness: 0.22,
    metalness: 0.80,
    envMapIntensity: 1.65,
  });
  const housing = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.36, radius * 0.23, radius * 0.14), darkMat);
  housing.position.set(0, yC + radius * 0.44, radius * 0.85);
  housing.rotation.x = -0.44;
  content.add(housing);

  const lensRing = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.115, radius * 0.115, radius * 0.06, 16).rotateX(Math.PI * 0.5),
    metalTrimMat,
  );
  lensRing.position.set(0, yC + radius * 0.455, radius * 0.905);
  lensRing.rotation.x = -0.44;
  content.add(lensRing);

  const lens = new THREE.Mesh(
    new THREE.SphereGeometry(radius * 0.09, 14, 10),
    new THREE.MeshStandardMaterial({ color: 0x080b10, roughness: 0.04, metalness: 0.95, envMapIntensity: 2.6 }),
  );
  lens.scale.set(1, 1, 0.55);
  lens.position.set(0, yC + radius * 0.46, radius * 0.92);
  lens.rotation.x = -0.44;
  content.add(lens);

  // Proportional recessed status indicator bezel & crisp miniature LED beside photoreceptor
  const ledBezel = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.068, radius * 0.072, radius * 0.05, 12).rotateX(Math.PI * 0.5),
    darkMat,
  );
  ledBezel.position.set(radius * 0.26, yC + radius * 0.29, radius * 0.88);
  ledBezel.rotation.set(-0.30, 0.26, 0);
  content.add(ledBezel);

  const led = new THREE.Mesh(
    new THREE.SphereGeometry(radius * 0.044, 10, 8),
    new THREE.MeshBasicMaterial({ color: pal.ledHex }),
  );
  led.name = 'AstromechLed';
  led.position.set(radius * 0.265, yC + radius * 0.295, radius * 0.90);
  content.add(led);

  // Front-left metallic holoprojector bezel & curved lens sphere
  const holo = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.078, radius * 0.09, radius * 0.08, 12).rotateX(Math.PI * 0.35),
    metalTrimMat,
  );
  holo.position.set(-radius * 0.30, yC + radius * 0.58, radius * 0.72);
  holo.rotation.y = -0.35;
  content.add(holo);

  const holoEye = new THREE.Mesh(
    new THREE.SphereGeometry(radius * 0.052, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0x0b1118, roughness: 0.06, metalness: 0.94, envMapIntensity: 2.6 }),
  );
  holoEye.position.set(-radius * 0.315, yC + radius * 0.60, radius * 0.745);
  content.add(holoEye);

  // Crown & rear holoprojector turrets matching ILM R2/R4 silhouette
  const topHolo = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.068, radius * 0.082, radius * 0.085, 12),
    metalTrimMat,
  );
  topHolo.position.set(radius * 0.16, yC + radius * 0.95, -radius * 0.28);
  topHolo.rotation.set(-0.28, 0, -0.15);
  content.add(topHolo);

  const rearHolo = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.072, radius * 0.085, radius * 0.08, 12).rotateX(-Math.PI * 0.38),
    metalTrimMat,
  );
  rearHolo.position.set(radius * 0.14, yC + radius * 0.48, -radius * 0.80);
  content.add(rearHolo);

  // Flush rear sensor housing (-Z)
  const rearStrip = new THREE.Mesh(
    new THREE.BoxGeometry(radius * 0.34, radius * 0.13, radius * 0.08),
    darkMat,
  );
  rearStrip.position.set(0, yC + radius * 0.34, -radius * 0.90);
  rearStrip.rotation.x = 0.28;
  content.add(rearStrip);

  // Asynchronously upgrade uncached R2-D2 / R5-D4 sockets once hangar asset finishes loading
  if ((style === 'r2d2' || style === 'r5') && !_ultraLowMode) {
    const key: FotgHangarAssetKey = style === 'r2d2' ? 'droid_r2' : 'droid_r5';
    void loadFotgHangarAsset(key).then(() => {
      const upgraded = cloneSculptedAstromechDome(style, radius);
      if (!upgraded || !content.parent) return;
      upgraded.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.frustumCulled = dome.frustumCulled;
        m.castShadow = dome.castShadow;
        m.receiveShadow = dome.receiveShadow;
      });
      content.parent.remove(content);
      root.add(upgraded);
    });
  }

  // Initialize smooth scanning animation state on userData
  root.userData.astroYaw = 0;
  root.userData.astroTarget = (Math.random() - 0.5) * 1.4;
  root.userData.astroTimer = 1.6 + Math.random() * 2.4;
  return root;
}

/**
 * Smoothly animate a Canon Astromech Droid Dome:
 * - Idle / cruise: turns to a new look angle in [-1.15, +1.15] rad every ~2.2-5.2 seconds with damped ease.
 * - Alert (boosting, firing, taking hits, or buzz droids): rapid alert scanning!
 */
export function animateAstromechDome(dome: THREE.Object3D | null | undefined, dt: number, alert = false): void {
  if (!dome || dt <= 0) return;
  const ud = dome.userData;
  if (typeof ud.astroTimer !== 'number') {
    ud.astroYaw = dome.rotation.y;
    ud.astroTarget = 0;
    ud.astroTimer = 1.5;
  }
  ud.astroTimer -= dt * (alert ? 3.2 : 1.0);
  if (ud.astroTimer <= 0) {
    ud.astroTimer = alert ? 0.55 + Math.random() * 0.75 : 2.2 + Math.random() * 3.0;
    ud.astroTarget = (Math.random() * 2 - 1) * 1.15;
  }
  const easeSpeed = alert ? 8.5 : 3.4;
  const k = 1 - Math.exp(-easeSpeed * dt);
  ud.astroYaw += (ud.astroTarget - ud.astroYaw) * k;
  dome.rotation.y = ud.astroYaw;
}

const landedGearHeightCache: Partial<Record<ShipVariant, number>> = {};

/**
 * Wrap a Fate of the Galaxy PBR starfighter GLB into the exact BuiltShipMesh contract,
 * using millimeter-exact POF FUEL thruster nozzle coordinates and proper S-foil wing folding
 * (X-Wing & ARC-170 models start in open attack pose, so openAngle = 0 and closedAngle folds flat!).
 */
export function buildFotgFighterMesh(
  variant: ShipVariant,
  mobileAiLite = false,
  livery?: FiresprayLivery,
  delta7Color?: Delta7Color,
  preserveSfoils = false,
): BuiltShipMesh | null {
  if (isOgShipVariant(variant)) return buildOgFighterMesh(variant, mobileAiLite);
  if (!(variant in MODEL_FILES)) return null;
  const model =
    (variant === 'firespray' && livery === 'jango' ? cloneFotgModel('firespray_jango') : null) ??
    (variant === 'delta7' && delta7Color === 'yellow' ? cloneFotgModel('delta7_yellow') : null) ??
    (variant === 'delta7' && delta7Color === 'blue' ? cloneFotgModel('delta7_blue') : null) ??
    cloneFotgModel(variant as FotgModelKey);
  if (!model) return null;

  const canonScale = CANON_SHIP_GLB_SCALE[variant] ?? 1.0;
  const root = new THREE.Group();
  const craft = new THREE.Group();
  craft.scale.setScalar(canonScale);
  craft.add(model);
  root.add(craft);
  const gearObj = model.getObjectByName('gear');
  if (gearObj) gearObj.visible = false;
  if (mobileAiLite) {
    // Distant AI dogfighters skip directional shadow-map passes (~350k fewer shadow triangles per frame on PC!)
    model.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = false;
        obj.receiveShadow = false;
      }
    });
  }

  const isTie =
    variant === 'tie_fighter' ||
    variant === 'tie_interceptor' ||
    variant === 'tie_bomber' ||
    variant === 'tie_phantom' ||
    variant === 'tie_defender' ||
    variant === 'tie_avenger';
  const isVulture = variant === 'vulture' || variant === 'vulture_tpm' || variant === 'tridroid' || variant === 'hyena' || variant === 'nantex';
  const isArc170 = variant === 'arc170';
  const isJediHero = variant === 'delta7' || variant === 'delta7b' || variant === 'eta2_anakin' || variant === 'eta2_obiwan' || variant === 'eta2_ahsoka' || variant === 'eta2_mace' || variant === 'eta2_mustafar' || variant === 'eta2_utapau' || variant === 'eta2_yoda';
  const isSnowspeeder = variant === 'snowspeeder';
  const isBlueIon = variant === 'ywing' || variant === 'vwing' || variant === 'v19' || variant === 'laat' || variant === 'firespray' || variant === 'n1' || variant === 'uwing' || variant === 'yt1300' || variant === 'ravenclaw' || variant === 'lambda' || variant === 'cis_shuttle' || variant === 'ewing' || variant === 'cloud_car' || isJediHero;
  // Authentic Battlefront turbine palette:
  // - TIE Twin Ion Engine ports = recessed ruby-red ion pinpoints (Ref Image 3 & films!)
  // - ARC-170 = blazing crimson-red segmented stator turbines (Ref Image 1)
  // - X-Wing / A-Wing / B-Wing = electric magenta-pink segmented stator turbines (Ref Image 2)
  const baseGlowHex = isTie ? 0xff2a1e : isVulture || isSnowspeeder ? 0xff7828 : isArc170 ? 0xff1c28 : isBlueIon ? 0x3ad8ff : 0xff2290;
  const boostGlowHex = isTie ? 0xffb8a0 : isSnowspeeder ? 0xffe4b0 : isArc170 ? 0xffa8b0 : isBlueIon ? 0xd8f6ff : 0xffb8e4;
  const plumeOuterHex = isTie ? 0xff1c14 : isVulture || isSnowspeeder ? 0xff541c : isArc170 ? 0xff101c : isBlueIon ? 0x26c2ff : 0xff1682;
  const plumeCoreHex = isSnowspeeder ? 0xfff0d4 : isArc170 ? 0xffdce0 : isBlueIon ? 0xebfaff : 0xffe0f4;

  const plumeFade = getPlumeFadeTex();
  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: plumeOuterHex,
    alphaMap: plumeFade,
    transparent: true,
    opacity: 0.36,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: plumeCoreHex,
    alphaMap: plumeFade,
    transparent: true,
    opacity: 0.54,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const muzzleFlashes: THREE.Group[] = [];
  const foilPivots: FoilPivot[] = [];

  const flareMat = new THREE.SpriteMaterial({
    map: getEngineFlareTex(),
    color: baseGlowHex,
    transparent: true,
    opacity: isTie ? 0.58 : 0.70,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const turbineDiscMat = new THREE.MeshBasicMaterial({
    map: getTurbineCoreTex(),
    color: new THREE.Color(baseGlowHex).multiplyScalar(1.75),
    transparent: true,
    opacity: 0.98,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const turbineHubMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffffff).multiplyScalar(2.3),
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const pendingMobileNozzles: {
    parent: THREE.Object3D;
    x: number;
    y: number;
    z: number;
    effR: number;
    effLen: number;
  }[] = [];

  const makePlume = (inParent: THREE.Object3D, x: number, y: number, z: number, r = 0.24, len = 2.6) => {
    const parent = inParent === root ? craft : inParent;
    const effR = isTie ? r * 0.72 : r;
    const effLen = Math.max(0.20, len * (isTie ? 0.14 : 0.28));

    let measuredGearHeight = landedGearHeightCache[variant];
  if (measuredGearHeight === undefined) {
    const prevPlumeVis = plumes.map((p) => p.visible);
    const prevFlashVis = muzzleFlashes.map((f) => f.visible);
    for (const p of plumes) p.visible = false;
    for (const f of muzzleFlashes) f.visible = false;
    if (gearObj) gearObj.visible = true;
    for (const fp of foilPivots) {
      const ax = fp.axis ?? 'z';
      fp.group.rotation[ax] = fp.closedAngle;
    }
    const landedBounds = computeParkedShipBounds(root);
    for (const fp of foilPivots) {
      const ax = fp.axis ?? 'z';
      fp.group.rotation[ax] = fp.openAngle;
    }
    if (gearObj) gearObj.visible = false;
    for (let i = 0; i < plumes.length; i++) plumes[i].visible = prevPlumeVis[i];
    for (let i = 0; i < muzzleFlashes.length; i++) muzzleFlashes[i].visible = prevFlashVis[i];
    measuredGearHeight = Math.max(0.42, -landedBounds.minY + 0.04);
    landedGearHeightCache[variant] = measuredGearHeight;
  }

  if (mobileAiLite) {
      if (preserveSfoils && parent !== craft) {
        const tDisc = new THREE.Mesh(new THREE.CircleGeometry(effR * 1.15, 14).rotateY(Math.PI), turbineDiscMat);
        tDisc.castShadow = false;
        tDisc.receiveShadow = false;
        tDisc.position.set(x, y, z + 0.01);
        parent.add(tDisc);
        engines.push(tDisc);

        const pGroup = new THREE.Group();
        pGroup.position.set(x, y, z - 0.03);
        const cone = new THREE.Mesh(
          new THREE.ConeGeometry(effR * 0.90, effLen, 10, 1, true).rotateX(-Math.PI / 2),
          plumeOuterMat,
        );
        cone.castShadow = false;
        cone.receiveShadow = false;
        cone.position.z = -effLen * 0.5;
        pGroup.add(cone);
        parent.add(pGroup);
        plumes.push(pGroup);
        return;
      }
      pendingMobileNozzles.push({ parent, x, y, z, effR, effLen });
      return;
    }

    const glow = new THREE.Mesh(
      new THREE.SphereGeometry(effR * 0.62, 10, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(baseGlowHex).multiplyScalar(1.45) }),
    );
    glow.castShadow = false;
    glow.receiveShadow = false;
    glow.position.set(x, y, z + effR * 0.15);
    parent.add(glow);
    engines.push(glow);

    const pGroup = new THREE.Group();
    pGroup.position.set(x, y, z - 0.03);

    // Segmented Battlefront circular turbine stator ring + blazing white-hot plasma hub recessed inside the engine bell!
    const tDisc = new THREE.Mesh(new THREE.CircleGeometry(effR * 1.14, 20).rotateY(Math.PI), turbineDiscMat);
    tDisc.castShadow = false;
    tDisc.receiveShadow = false;
    tDisc.position.z = 0.02;
    const tHub = new THREE.Mesh(new THREE.CircleGeometry(effR * 0.42, 14).rotateY(Math.PI), turbineHubMat);
    tHub.castShadow = false;
    tHub.receiveShadow = false;
    tHub.position.z = 0.01;

    // Compact, longitudinally alpha-faded plasma heat wake (never blocks the 16-vane turbine ring or forms sharp solid cones!)
    const outer = new THREE.Mesh(
      new THREE.ConeGeometry(effR * 0.92, effLen, 12, 1, true).rotateX(-Math.PI / 2),
      plumeOuterMat,
    );
    outer.castShadow = false;
    outer.receiveShadow = false;
    outer.position.z = -effLen * 0.5;
    const core = new THREE.Mesh(
      new THREE.ConeGeometry(effR * 0.40, effLen * 0.62, 10, 1, true).rotateX(-Math.PI / 2),
      plumeCoreMat,
    );
    core.castShadow = false;
    core.receiveShadow = false;
    core.position.z = -effLen * 0.31;
    const sp = new THREE.Sprite(flareMat);
    const spSz = effR * (isTie ? 3.2 : 4.4);
    sp.scale.set(spSz, spSz, 1);
    pGroup.add(tDisc, tHub, outer, core, sp);
    parent.add(pGroup);
    plumes.push(pGroup);
  };

  const makeHorizontalBarPlume = (
    inParent: THREE.Object3D,
    cx: number,
    y: number,
    z: number,
    width: number,
    height: number,
    len = 3.2,
  ) => {
    const parent = inParent === root ? craft : inParent;
    const effLen = Math.max(0.45, len * 0.42);

    const barMesh = new THREE.Mesh(
      new THREE.BoxGeometry(width * 0.92, height * 0.54, 0.14),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(baseGlowHex).multiplyScalar(1.55) }),
    );
    barMesh.castShadow = false;
    barMesh.receiveShadow = false;
    barMesh.position.set(cx, y, z + 0.02);
    barMesh.userData.isHorizontalBar = true;
    parent.add(barMesh);
    engines.push(barMesh);

    const pGroup = new THREE.Group();
    pGroup.position.set(cx, y, z - 0.05);
    pGroup.userData.isHorizontalBar = true;

    const barTex = getHorizontalBarTex();
    const faceOuter = new THREE.Mesh(
      new THREE.PlaneGeometry(width * 1.04, height * 1.08).rotateY(Math.PI),
      new THREE.MeshBasicMaterial({
        map: barTex,
        color: new THREE.Color(baseGlowHex).multiplyScalar(1.85),
        transparent: true,
        opacity: 0.98,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    faceOuter.castShadow = false;
    faceOuter.receiveShadow = false;
    faceOuter.position.z = 0.01;

    const faceCore = new THREE.Mesh(
      new THREE.PlaneGeometry(width * 0.88, height * 0.44).rotateY(Math.PI),
      new THREE.MeshBasicMaterial({
        map: barTex,
        color: new THREE.Color(plumeCoreHex).multiplyScalar(2.35),
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    faceCore.castShadow = false;
    faceCore.receiveShadow = false;
    faceCore.position.z = -0.01;
    pGroup.add(faceOuter, faceCore);

    let measuredGearHeight = landedGearHeightCache[variant];
  if (measuredGearHeight === undefined) {
    const prevPlumeVis = plumes.map((p) => p.visible);
    const prevFlashVis = muzzleFlashes.map((f) => f.visible);
    for (const p of plumes) p.visible = false;
    for (const f of muzzleFlashes) f.visible = false;
    if (gearObj) gearObj.visible = true;
    for (const fp of foilPivots) {
      const ax = fp.axis ?? 'z';
      fp.group.rotation[ax] = fp.closedAngle;
    }
    const landedBounds = computeParkedShipBounds(root);
    for (const fp of foilPivots) {
      const ax = fp.axis ?? 'z';
      fp.group.rotation[ax] = fp.openAngle;
    }
    if (gearObj) gearObj.visible = false;
    for (let i = 0; i < plumes.length; i++) plumes[i].visible = prevPlumeVis[i];
    for (let i = 0; i < muzzleFlashes.length; i++) muzzleFlashes[i].visible = prevFlashVis[i];
    measuredGearHeight = Math.max(0.42, -landedBounds.minY + 0.04);
    landedGearHeightCache[variant] = measuredGearHeight;
  }

  if (mobileAiLite) {
      const sheet = new THREE.Mesh(
        new THREE.PlaneGeometry(width * 0.86, effLen).rotateX(-Math.PI / 2),
        plumeOuterMat,
      );
      sheet.castShadow = false;
      sheet.receiveShadow = false;
      sheet.position.z = -effLen * 0.5;
      pGroup.add(sheet);
    } else {
      for (const tilt of [-0.20, 0.20]) {
        const wake = new THREE.Mesh(
          new THREE.PlaneGeometry(width * 0.92, effLen).rotateX(-Math.PI / 2 + tilt),
          plumeOuterMat,
        );
        wake.castShadow = false;
        wake.receiveShadow = false;
        wake.position.set(0, -tilt * height * 0.35, -effLen * 0.48);
        pGroup.add(wake);
      }
      const innerSheet = new THREE.Mesh(
        new THREE.PlaneGeometry(width * 0.78, effLen * 0.58).rotateX(-Math.PI / 2),
        plumeCoreMat,
      );
      innerSheet.castShadow = false;
      innerSheet.receiveShadow = false;
      innerSheet.position.z = -effLen * 0.29;
      pGroup.add(innerSheet);
    }

    parent.add(pGroup);
    plumes.push(pGroup);
  };

  const laserColor = isTie || variant === 'lambda' ? 0x48ff70 : isVulture || variant === 'firespray' ? 0xff4632 : variant === 'vwing' || variant === 'v19' || variant === 'laat' || variant === 'n1' || isJediHero ? 0x44ff72 : variant === 'ywing' ? 0xff6e38 : 0xff463c;
  const flashGeo = new THREE.SphereGeometry(0.34, 8, 6);
  const makeFlash = (inParent: THREE.Object3D, x: number, y: number, z: number) => {
    const parent = inParent === root ? craft : inParent;
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    if (mobileAiLite) return grp;
    const fl = new THREE.Mesh(
      flashGeo,
      new THREE.MeshBasicMaterial({
        color: laserColor,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    grp.add(fl);
    grp.visible = false;
    parent.add(grp);
    muzzleFlashes.push(grp);
    return grp;
  };

  const wrapWingPivot = (node: THREE.Object3D): THREE.Group => {
    const piv = new THREE.Group();
    piv.position.copy(node.position);
    piv.quaternion.copy(node.quaternion);
    piv.scale.copy(node.scale);
    const parent = node.parent ?? model;
    parent.add(piv);
    node.position.set(0, 0, 0);
    node.quaternion.identity();
    node.scale.set(1, 1, 1);
    piv.add(node);
    return piv;
  };

  let muzzleOffsets: THREE.Vector3[] = [];
  let contrailOffsets: THREE.Vector3[] = [];
  let gearHeight = 1.55;

  if (variant === 'starfighter' || variant === 'xwing_t70') {
    gearHeight = 1.65;
    // Exact POF FUEL coordinates for x-wing.pof:
    // Each Wing* pivot sits at (0, 0, -3.50); FUEL nozzles sit at world (+/-1.25, +/-1.25, -6.18) -> local (+/-1.25, +/-1.25, -2.68)!
    // x-wing.pof is modeled in the open X attack position, so openAngle = 0 and closedAngle folds the wings inward toward flat!
    const wingSpecs = [
      { name: 'WingTopLeft', side: 1, vert: 1 },
      { name: 'WingBottomRight', side: -1, vert: -1 },
      { name: 'WingTopRight', side: -1, vert: 1 },
      { name: 'WingBottomLeft', side: 1, vert: -1 },
    ];
    for (const ws of wingSpecs) {
      const node = model.getObjectByName(ws.name);
      if (node) {
        const piv = wrapWingPivot(node);
        const tipX = ws.side * 5.05;
        const tipY = ws.vert * 1.65;
        const muzzleObj = new THREE.Object3D();
        muzzleObj.position.set(tipX, tipY, 5.75);
        piv.add(muzzleObj);
        const contrailObj = new THREE.Object3D();
        contrailObj.position.set(tipX, tipY, 0.25);
        piv.add(contrailObj);
        makeFlash(piv, tipX, tipY, 5.75);
        // Millimeter-exact inside each X-Wing turbine nozzle!
        makePlume(piv, ws.side * 1.25, ws.vert * 1.25, -2.68, 0.29, 3.0);
        foilPivots.push({
          group: piv,
          openAngle: 0,
          closedAngle: -ws.side * ws.vert * 0.2618, // Exact canonical FotG 15.0 deg fold
          muzzleObj,
          contrailObj,
        });
      }
    }
    muzzleOffsets = [
      new THREE.Vector3(5.05, 1.65, 2.25),
      new THREE.Vector3(-5.05, -1.65, 2.25),
      new THREE.Vector3(-5.05, 1.65, 2.25),
      new THREE.Vector3(5.05, -1.65, 2.25),
    ];
    contrailOffsets = [
      new THREE.Vector3(5.05, 1.65, -3.25),
      new THREE.Vector3(-5.05, 1.65, -3.25),
      new THREE.Vector3(5.05, -1.65, -3.25),
      new THREE.Vector3(-5.05, -1.65, -3.25),
    ];
  } else if (variant === 'arc170') {
    gearHeight = 1.75;
    // Exact POF FUEL coordinates for arc170.pof: (-2.35, -0.52, -6.16) & (+2.35, -0.52, -6.16), r = 0.43!
    // S-foil wing subobjects are modeled open in attack pose -> openAngle = 0, closedAngle folds flat during boost!
    const wingSpecs = [
      { name: 'WingTopLeft_A', side: 1, vert: 1 },
      { name: 'WingBottomRight_A', side: -1, vert: -1 },
      { name: 'WingTopRight_A', side: -1, vert: 1 },
      { name: 'WingBottomLeft_A', side: 1, vert: -1 },
    ];
    for (const ws of wingSpecs) {
      const node = model.getObjectByName(ws.name);
      if (node) {
        const piv = wrapWingPivot(node);
        const muzzleObj = new THREE.Object3D();
        muzzleObj.position.set(ws.side * 8.4, ws.vert * 0.9, 2.8);
        piv.add(muzzleObj);
        const contrailObj = new THREE.Object3D();
        contrailObj.position.set(ws.side * 8.4, ws.vert * 0.9, -2.0);
        piv.add(contrailObj);
        makeFlash(piv, ws.side * 8.4, ws.vert * 0.9, 2.8);
        foilPivots.push({
          group: piv,
          openAngle: 0,
          // Exact canonical FotG fotg-anim.tbm S-foil angles: top foils fold 24.8 deg (0.4328 rad), bottom foils 15.3 deg (0.2670 rad) flush onto Wing_A!
          closedAngle: -ws.side * ws.vert * (ws.vert > 0 ? 0.4328 : 0.2670),
          muzzleObj,
          contrailObj,
        });
      }
    }
    makePlume(root, -2.35, -0.52, -6.16, 0.43, 3.8);
    makePlume(root, 2.35, -0.52, -6.16, 0.43, 3.8);
    muzzleOffsets = [new THREE.Vector3(10.2, -0.4, 2.2), new THREE.Vector3(-10.2, -0.4, 2.2)];
    contrailOffsets = [new THREE.Vector3(10.2, -0.4, -2.4), new THREE.Vector3(-10.2, -0.4, -2.4)];
  } else if (variant === 'awing') {
    gearHeight = 1.35;
    // Exact calibrated GLB emissive nozzle rings for a-wing.glb: (+/-1.51, -0.21, -3.39)
    makePlume(root, -1.51, -0.21, -3.39, 0.41, 3.0);
    makePlume(root, 1.51, -0.21, -3.39, 0.41, 3.0);
    muzzleOffsets = [new THREE.Vector3(-2.95, -0.22, 1.55), new THREE.Vector3(2.95, -0.22, 1.55)];
    contrailOffsets = [new THREE.Vector3(-2.95, 0.1, -3.5), new THREE.Vector3(2.95, 0.1, -3.5)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'ywing') {
    gearHeight = 1.55;
    // Exact calibrated GLB emissive engine bells ahead of stabilizer struts for y-wing.glb: (+/-2.874, -0.14, -3.835)
    makePlume(root, -2.874, -0.14, -3.835, 0.36, 3.6);
    makePlume(root, 2.874, -0.14, -3.835, 0.36, 3.6);
    muzzleOffsets = [new THREE.Vector3(-0.55, -0.15, 6.2), new THREE.Vector3(0.55, -0.15, 6.2)];
    contrailOffsets = [new THREE.Vector3(-2.87, -0.14, -5.8), new THREE.Vector3(2.87, -0.14, -5.8)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'tie_fighter') {
    gearHeight = 1.9;
    // Exact calibrated GLB red ion port faces for tie-fighter.glb
    makePlume(root, -0.825, -0.007, -0.945, 0.14, 1.9);
    makePlume(root, 0.825, -0.007, -0.945, 0.14, 1.9);
    muzzleOffsets = [new THREE.Vector3(-0.45, -0.65, 2.2), new THREE.Vector3(0.45, -0.65, 2.2)];
    contrailOffsets = [new THREE.Vector3(-2.8, 0.0, -1.2), new THREE.Vector3(2.8, 0.0, -1.2)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'tie_phantom') {
    gearHeight = 2.0;
    // Exact calibrated GLB tri-wing red ion port faces for tie-phantom.glb (z = -5.70)
    makePlume(root, 1.227, -0.593, -5.70, 0.16, 2.5);
    makePlume(root, 0.0, -2.723, -5.70, 0.16, 2.5);
    makePlume(root, -1.227, -0.593, -5.70, 0.16, 2.5);
    muzzleOffsets = [
      new THREE.Vector3(-2.6, 1.45, 3.6),
      new THREE.Vector3(2.6, 1.45, 3.6),
      new THREE.Vector3(0.0, -2.6, 3.6),
    ];
    contrailOffsets = [
      new THREE.Vector3(-3.4, 1.8, -2.2),
      new THREE.Vector3(3.4, 1.8, -2.2),
    ];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'yt1300') {
    gearHeight = 2.5;
    // Exact calibrated GLB curved rear rim sublight vent for yt1300.glb (y = -0.25, z = -8.08..-9.10)
    for (const [fx, fz] of [[-4.08, -8.08], [-2.72, -8.72], [-1.36, -9.02], [0.0, -9.10], [1.36, -9.02], [2.72, -8.72], [4.08, -8.08]] as const) {
      makePlume(root, fx, -0.25, fz, 0.38, 3.4);
    }
    muzzleOffsets = [new THREE.Vector3(0.0, 2.2, 1.8), new THREE.Vector3(0.0, -1.8, 1.8)];
    contrailOffsets = [new THREE.Vector3(-7.4, 0.0, -3.2), new THREE.Vector3(7.4, 0.0, -3.2)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'ravenclaw') {
    gearHeight = 1.85;
    // Calibrated twin outboard stern engine pods of packed ravenclaw.glb (length 17.5m, +Z forward)
    makePlume(root, -3.55, 0.04, -8.25, 0.56, 3.8);
    makePlume(root, 3.55, 0.04, -8.25, 0.56, 3.8);
    muzzleOffsets = [new THREE.Vector3(-1.35, -0.32, 5.40), new THREE.Vector3(1.35, -0.32, 5.40)];
    contrailOffsets = [new THREE.Vector3(-5.70, 0.0, -6.20), new THREE.Vector3(5.70, 0.0, -6.20)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'ewing') {
    gearHeight = 1.55;
    // Exact calibrated GLB emissive aft nozzles for e-wing.glb: (+/-2.91, -0.925, -3.97)
    makePlume(root, -2.91, -0.925, -3.97, 0.28, 3.2);
    makePlume(root, 2.91, -0.925, -3.97, 0.28, 3.2);
    muzzleOffsets = [
      new THREE.Vector3(-3.3, -0.85, 3.6),
      new THREE.Vector3(3.3, -0.85, 3.6),
      new THREE.Vector3(0.0, 1.25, 3.2),
    ];
    contrailOffsets = [new THREE.Vector3(-3.5, -0.85, -2.8), new THREE.Vector3(3.5, -0.85, -2.8)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'lambda') {
    gearHeight = 2.8;
    // Folding trihedral Imperial Lambda Shuttle lateral wings (openAngle = 0 downward flight V, closedAngle folds UP!)
    for (const ws of [{ name: 'WingLeft', side: 1 }, { name: 'WingRight', side: -1 }] as const) {
      const node = model.getObjectByName(ws.name);
      if (node) {
        const piv = wrapWingPivot(node);
        const muzzleObj = new THREE.Object3D();
        muzzleObj.position.set(ws.side * 1.4, -0.4, 4.2);
        piv.add(muzzleObj);
        const contrailObj = new THREE.Object3D();
        contrailObj.position.set(ws.side * 8.2, -11.8, -1.6);
        piv.add(contrailObj);
        makeFlash(piv, ws.side * 1.4, -0.4, 4.2);
        foilPivots.push({
          group: piv,
          openAngle: 0,
          closedAngle: ws.side * 2.05,
          muzzleObj,
          contrailObj,
        });
      }
    }
    // Exact calibrated GLB wide horizontal cyan sublight bars inside lambda.glb stern thruster bays (y = -2.135, z = -5.92)
    makeHorizontalBarPlume(root, -1.895, -2.135, -5.92, 3.26, 0.72, 3.2);
    makeHorizontalBarPlume(root, 1.895, -2.135, -5.92, 3.26, 0.72, 3.2);

    // Articulated Imperial Lambda T-4a stern twin-barrel laser turret cupola mounted aft of the dorsal stabilizer
    const turretArmorMat = new THREE.MeshStandardMaterial({
      name: 'lambda_tail_armor',
      color: 0xc6cbd2,
      roughness: 0.46,
      metalness: 0.42,
      envMapIntensity: 1.25,
    });
    const turretMetalMat = new THREE.MeshStandardMaterial({
      name: 'lambda_tail_gunmetal',
      color: 0x3b424c,
      roughness: 0.34,
      metalness: 0.78,
      envMapIntensity: 1.35,
    });
    attachStarshipMetalShader(turretArmorMat, 4.2, false);
    attachStarshipMetalShader(turretMetalMat, 4.2, false);

    const lambdaYaw = new THREE.Group();
    lambdaYaw.name = 'LambdaTailYaw';
    lambdaYaw.position.set(0, 1.50, -6.55);

    const cupolaBase = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.46, 0.24, 16), turretArmorMat);
    cupolaBase.position.set(0, 0.06, 0);
    const cupolaDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.22, 14), turretMetalMat);
    cupolaDrum.position.set(0, 0.20, 0);
    lambdaYaw.add(cupolaBase, cupolaDrum);
    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, 0.34), turretMetalMat);
      cheek.position.set(side * 0.16, 0.24, -0.06);
      lambdaYaw.add(cheek);
    }

    const lambdaPitch = new THREE.Group();
    lambdaPitch.name = 'LambdaTailPitch';
    lambdaPitch.position.set(0, 0.24, -0.14);

    const breech = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.20, 0.44), turretArmorMat);
    breech.position.set(0, 0, -0.14);
    lambdaPitch.add(breech);

    for (const bs of [
      { side: -1, name: 'LambdaTailMuzzleL' },
      { side: 1, name: 'LambdaTailMuzzleR' },
    ] as const) {
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.032, 0.056, 1.85, 8).rotateX(Math.PI * 0.5),
        turretMetalMat,
      );
      barrel.position.set(bs.side * 0.21, 0, -1.04);
      const collar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.062, 0.062, 0.28, 8).rotateX(Math.PI * 0.5),
        turretArmorMat,
      );
      collar.position.set(bs.side * 0.21, 0, -0.34);
      const flashSupp = new THREE.Mesh(
        new THREE.CylinderGeometry(0.044, 0.036, 0.16, 8).rotateX(Math.PI * 0.5),
        turretMetalMat,
      );
      flashSupp.position.set(bs.side * 0.21, 0, -1.94);
      const muz = new THREE.Object3D();
      muz.name = bs.name;
      muz.position.set(bs.side * 0.21, 0, -2.04);
      lambdaPitch.add(barrel, collar, flashSupp, muz);
    }

    lambdaYaw.add(lambdaPitch);
    root.add(lambdaYaw);

    muzzleOffsets = [new THREE.Vector3(-4.2, -1.9, 2.4), new THREE.Vector3(4.2, -1.9, 2.4)];
    contrailOffsets = [new THREE.Vector3(-11.5, -12.5, -3.6), new THREE.Vector3(11.5, -12.5, -3.6)];
  } else if (variant === 'tie_interceptor') {
    gearHeight = 1.95;
    // Exact calibrated GLB red ion port faces for tie-interceptor.glb: (+/-0.921, -0.007, -3.045)
    makePlume(root, -0.921, -0.007, -3.045, 0.16, 2.1);
    makePlume(root, 0.921, -0.007, -3.045, 0.16, 2.1);
    muzzleOffsets = [
      new THREE.Vector3(-2.45, 1.35, 3.8),
      new THREE.Vector3(2.45, -1.35, 3.8),
      new THREE.Vector3(2.45, 1.35, 3.8),
      new THREE.Vector3(-2.45, -1.35, 3.8),
    ];
    contrailOffsets = [
      new THREE.Vector3(-2.4, 1.35, -2.5),
      new THREE.Vector3(2.4, 1.35, -2.5),
    ];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'tie_bomber') {
    gearHeight = 1.95;
    // Exact POF FUEL coordinates for t-bomber.pof: (-1.95, 0.0, -2.39) & (+1.95, 0.0, -2.39)
    makePlume(root, -1.95, 0.0, -2.39, 0.22, 2.4);
    makePlume(root, 1.95, 0.0, -2.39, 0.22, 2.4);
    muzzleOffsets = [new THREE.Vector3(-1.35, -0.25, 3.4), new THREE.Vector3(1.35, -0.25, 3.4)];
    contrailOffsets = [new THREE.Vector3(-3.3, 0, -2.2), new THREE.Vector3(3.3, 0, -2.2)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'uwing') {
    gearHeight = 1.8;
    // UT-60D U-Wing variable-geometry strike foils: wide swept combat configuration (openAngle = 0),
    // sweeping forward around vertical Y axis into the sleek parallel forward-pointing "U" during boost/hyperspace!
    for (const ws of [{ name: 'WingLeft', side: 1 }, { name: 'WingRight', side: -1 }] as const) {
      const node = model.getObjectByName(ws.name);
      if (node) {
        const piv = wrapWingPivot(node);
        const contrailObj = new THREE.Object3D();
        contrailObj.position.set(ws.side * 9.1, 0.0, -7.6);
        piv.add(contrailObj);
        foilPivots.push({
          group: piv,
          axis: 'y',
          openAngle: 0,
          closedAngle: -ws.side * 2.20,
          contrailObj,
        });
      }
    }
    // Exact POF FUEL coordinates for u-wing.pof (quad Incom 4J.7 fusial thrust engines)
    makePlume(root, -1.99, 0.61, -3.02, 0.27, 3.2);
    makePlume(root, 1.99, 0.61, -3.02, 0.27, 3.2);
    makePlume(root, -1.99, -0.56, -3.02, 0.27, 3.2);
    makePlume(root, 1.99, -0.56, -3.02, 0.27, 3.2);
    muzzleOffsets = [new THREE.Vector3(-2.3, 0.12, 7.1), new THREE.Vector3(2.3, 0.12, 7.1)];
    contrailOffsets = [new THREE.Vector3(-10.2, 0.0, -3.2), new THREE.Vector3(10.2, 0.0, -3.2)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'bwing') {
    gearHeight = 2.8;
    // A/SF-01 B-Wing S-foils: cross-foil "+" attack pose (openAngle = 0), folding 90 deg downward
    // flush alongside the lower main vertical airfoil blade "|" during boost/hyperspace!
    muzzleOffsets = [
      new THREE.Vector3(0.0, -7.76, 1.70),
      new THREE.Vector3(-5.22, 2.33, 3.17),
      new THREE.Vector3(5.22, 2.33, 3.17),
    ];
    contrailOffsets = [new THREE.Vector3(-5.3, 2.33, -2.1), new THREE.Vector3(5.3, 2.33, -2.1)];
    // Slot 0: fixed ventral heavy laser cannon on lower main blade
    makeFlash(root, muzzleOffsets[0].x, muzzleOffsets[0].y, muzzleOffsets[0].z);
    for (const ws of [
      { name: 'WingRight', side: -1, muzzleIdx: 1 },
      { name: 'WingLeft', side: 1, muzzleIdx: 2 },
    ] as const) {
      const node = model.getObjectByName(ws.name);
      if (node) {
        const piv = wrapWingPivot(node);
        const muzzleObj = new THREE.Object3D();
        muzzleObj.position.set(ws.side * 4.46, -0.01, 4.16);
        piv.add(muzzleObj);
        const contrailObj = new THREE.Object3D();
        contrailObj.position.set(ws.side * 4.54, -0.01, -1.1);
        piv.add(contrailObj);
        makeFlash(piv, ws.side * 4.46, -0.01, 4.16);
        foilPivots.push({
          group: piv,
          axis: 'z',
          openAngle: 0,
          closedAngle: -ws.side * 1.54,
          muzzleObj,
          muzzleIdx: ws.muzzleIdx,
          contrailObj,
        });
      } else {
        const m = muzzleOffsets[ws.muzzleIdx];
        makeFlash(root, m.x, m.y, m.z);
      }
    }
    // Exact POF FUEL coordinates for b-wing.pof scaled to len=6.5 (quad Slayn & Korpil engines)
    makePlume(root, -0.51, 3.07, -3.32, 0.34, 3.4);
    makePlume(root, 0.51, 3.07, -3.32, 0.34, 3.4);
    makePlume(root, -0.51, 4.08, -3.32, 0.34, 3.4);
    makePlume(root, 0.51, 4.08, -3.32, 0.34, 3.4);
  } else if (variant === 'vwing') {
    gearHeight = 1.48;
    // Alpha-3 Nimbus V-Wing rotating radiator landing wings: vertical in flight (0),
    // upper blades sweep forward-up (+1.05 rad) and lower blades sweep forward-down (-1.24 rad) when landed.
    for (const ws of [
      { name: 'WingUpperLeft', closedAngle: 1.05, vert: 1 },
      { name: 'WingUpperRight', closedAngle: 1.05, vert: 1 },
      { name: 'WingLowerLeft', closedAngle: -1.24, vert: -1 },
      { name: 'WingLowerRight', closedAngle: -1.24, vert: -1 },
    ] as const) {
      const node = model.getObjectByName(ws.name);
      if (node) {
        const piv = wrapWingPivot(node);
        const contrailObj = new THREE.Object3D();
        contrailObj.position.set(0, ws.vert * 2.8, -0.45);
        piv.add(contrailObj);
        foilPivots.push({
          group: piv,
          axis: 'x',
          openAngle: 0,
          closedAngle: ws.closedAngle,
          contrailObj,
        });
      }
    }
    // Exact POF FUEL coordinates for v-wing.pof: stacked vertical twin ion turbines (0, 0.83, -3.86) & (0, -0.02, -3.86)
    makePlume(root, 0.0, 0.83, -3.86, 0.25, 2.9);
    makePlume(root, 0.0, -0.02, -3.86, 0.25, 2.9);
    muzzleOffsets = [new THREE.Vector3(-1.7, 0.15, 2.2), new THREE.Vector3(1.7, 0.15, 2.2)];
    contrailOffsets = [new THREE.Vector3(-1.8, 0.2, -2.2), new THREE.Vector3(1.8, 0.2, -2.2)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'z95') {
    gearHeight = 1.45;
    // Exact POF FUEL coordinates for z-95.pof (quad Incom/Subpro engines)
    makePlume(root, -1.49, 0.42, -5.73, 0.25, 2.8);
    makePlume(root, 1.49, 0.42, -5.73, 0.25, 2.8);
    makePlume(root, -1.49, -0.67, -5.73, 0.25, 2.8);
    makePlume(root, 1.49, -0.67, -5.73, 0.25, 2.8);
    muzzleOffsets = [new THREE.Vector3(-4.54, 0.12, 2.75), new THREE.Vector3(4.54, 0.12, 2.75)];
    contrailOffsets = [new THREE.Vector3(-4.75, 0.12, -2.5), new THREE.Vector3(4.75, 0.12, -2.5)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'n1') {
    gearHeight = 1.35;
    // Exact calibrated GLB emissive aft nacelle nozzles for n-1.glb: (+/-2.65, -0.306, 2.656)
    makePlume(root, -2.65, -0.306, 2.656, 0.28, 2.9);
    makePlume(root, 2.65, -0.306, 2.656, 0.28, 2.9);
    muzzleOffsets = [new THREE.Vector3(-0.34, 0.03, 3.68), new THREE.Vector3(0.34, 0.03, 3.68)];
    contrailOffsets = [new THREE.Vector3(-2.72, -0.41, -1.9), new THREE.Vector3(2.72, -0.41, -1.9)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'delta7') {
    gearHeight = 1.45;
    // Episode II Delta-7 Aethersprite twin J-type sublight nozzles calibrated to delta7.glb: (+/-0.665, -0.22, -3.17)
    makePlume(root, -0.665, -0.22, -3.17, 0.29, 3.0);
    makePlume(root, 0.665, -0.22, -3.17, 0.29, 3.0);
    muzzleOffsets = [new THREE.Vector3(-1.05, -0.05, 1.45), new THREE.Vector3(1.05, -0.05, 1.45)];
    contrailOffsets = [new THREE.Vector3(-2.45, -0.14, -1.9), new THREE.Vector3(2.45, -0.14, -1.9)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'delta7b') {
    gearHeight = 0.85;
    // Clone Wars Anakin Delta-7B Aethersprite twin aft exhausts flanking dorsal stabilizer + forward cannon pods
    makePlume(root, -0.27, 0.02, -3.85, 0.22, 2.8);
    makePlume(root, 0.27, 0.02, -3.85, 0.22, 2.8);
    muzzleOffsets = [new THREE.Vector3(-0.72, -0.29, 0.60), new THREE.Vector3(0.72, -0.29, 0.60)];
    contrailOffsets = [new THREE.Vector3(-1.93, -0.54, -1.92), new THREE.Vector3(1.93, -0.54, -1.92)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'eta2_yoda') {
    gearHeight = 1.42;
    // Grand Master Yoda's Custom Eta-2 Starfighter twin rear Kuat engines + twin forward fork cannon tips
    makePlume(root, -0.395, -0.496, -2.266, 0.20, 2.5);
    makePlume(root, 0.418, -0.529, -2.291, 0.20, 2.5);
    muzzleOffsets = [new THREE.Vector3(-0.943, -0.267, 2.325), new THREE.Vector3(1.075, -0.300, 2.321)];
    contrailOffsets = [new THREE.Vector3(-1.95, -0.35, -1.45), new THREE.Vector3(2.04, -0.35, -1.45)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'eta2_anakin' || variant === 'eta2_obiwan' || variant === 'eta2_ahsoka' || variant === 'eta2_mace' || variant === 'eta2_mustafar' || variant === 'eta2_utapau') {
    gearHeight = 1.5;
    // Episode III Eta-2 Actis Jedi Interceptor: 4 articulated S-foil radiator wings + twin Kuat ion engines
    const wingSpecs = [
      { name: 'WingTopLeft', side: 1, vert: 1 },
      { name: 'WingBottomRight', side: -1, vert: -1 },
      { name: 'WingTopRight', side: -1, vert: 1 },
      { name: 'WingBottomLeft', side: 1, vert: -1 },
    ];
    for (const ws of wingSpecs) {
      const node = model.getObjectByName(ws.name);
      if (node) {
        const piv = wrapWingPivot(node);
        const contrailObj = new THREE.Object3D();
        contrailObj.position.set(-ws.side * 0.56, ws.vert * 1.82, -0.75);
        piv.add(contrailObj);
        foilPivots.push({
          group: piv,
          axis: 'z',
          openAngle: 0,
          // Anhedral-calibrated flush closure: top flaps fold 1.04 rad onto upper sloped wing pocket; bottom flaps tuck 1.44 rad against lower wing pocket!
          closedAngle: ws.side * ws.vert * (ws.vert > 0 ? 1.04 : 1.44),
          contrailObj,
        });
      }
    }
    makePlume(root, -0.42, -0.09, -4.05, 0.25, 3.0);
    makePlume(root, 0.42, -0.09, -4.05, 0.25, 3.0);
    muzzleOffsets = [
      new THREE.Vector3(-1.32, -0.10, 2.68),
      new THREE.Vector3(1.32, -0.10, 2.68),
      new THREE.Vector3(-2.88, -0.08, 0.35),
      new THREE.Vector3(2.88, -0.08, 0.35),
    ];
    contrailOffsets = [new THREE.Vector3(-3.12, 0.0, -1.9), new THREE.Vector3(3.12, 0.0, -1.9)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'vulture' || variant === 'vulture_tpm') {
    gearHeight = 1.25;
    // Clone Wars CIS / Episode I Trade Federation Vulture Droid central aft thruster calibrated to vulture.glb (0.0, 0.04, -3.22)
    makePlume(root, 0.0, 0.04, -3.22, 0.18, 2.4);
    muzzleOffsets = [new THREE.Vector3(-1.8, 0.0, 2.4), new THREE.Vector3(1.8, 0.0, 2.4)];
    contrailOffsets = [new THREE.Vector3(-1.9, 0.0, -2.4), new THREE.Vector3(1.9, 0.0, -2.4)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'tridroid') {
    gearHeight = 1.35;
    // Clone Wars CIS Droid Tri-Fighter: exact calibrated GLB emissive nozzle rings at z = -2.875
    makePlume(root, 0.0, 0.70, -2.875, 0.19, 2.5);
    makePlume(root, -0.604, -0.346, -2.875, 0.19, 2.5);
    makePlume(root, 0.604, -0.346, -2.875, 0.19, 2.5);
    muzzleOffsets = [
      new THREE.Vector3(0.0, 0.003, 3.41),
      new THREE.Vector3(0.0, 1.96, 2.10),
      new THREE.Vector3(-1.72, -1.01, 2.10),
      new THREE.Vector3(1.72, -1.01, 2.10),
    ];
    contrailOffsets = [
      new THREE.Vector3(0.0, 2.30, -0.45),
      new THREE.Vector3(-2.02, -1.18, -0.45),
      new THREE.Vector3(2.02, -1.18, -0.45),
    ];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'tie_defender') {
    gearHeight = 2.8;
    // Open-Galaxy TIE/D Defender: exact calibrated GLB tri-symmetric red ion ports at z = -2.04
    makePlume(root, -0.806, 0.470, -2.04, 0.14, 2.3);
    makePlume(root, 0.806, 0.470, -2.04, 0.14, 2.3);
    makePlume(root, 0.0, -0.932, -2.04, 0.14, 2.3);
    muzzleOffsets = [
      new THREE.Vector3(0.0, 2.55, 4.55),
      new THREE.Vector3(-2.25, -1.30, 4.55),
      new THREE.Vector3(2.25, -1.30, 4.55),
      new THREE.Vector3(0.0, -0.58, 1.45),
    ];
    contrailOffsets = [
      new THREE.Vector3(0.0, 4.02, -1.5),
      new THREE.Vector3(-4.42, -2.55, -1.5),
      new THREE.Vector3(4.42, -2.55, -1.5),
    ];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'tie_avenger') {
    gearHeight = 1.95;
    // Open-Galaxy TIE/ad Avenger: twin ion drive ports + quad forward dagger-wing laser cannons
    makePlume(root, -0.64, 0.05, -2.96, 0.17, 2.3);
    makePlume(root, 0.64, 0.05, -2.96, 0.17, 2.3);
    muzzleOffsets = [
      new THREE.Vector3(-2.05, 1.45, 5.32),
      new THREE.Vector3(2.05, 1.45, 5.32),
      new THREE.Vector3(-2.05, -1.45, 5.32),
      new THREE.Vector3(2.05, -1.45, 5.32),
    ];
    contrailOffsets = [
      new THREE.Vector3(-2.45, 1.75, -2.2),
      new THREE.Vector3(2.45, 1.75, -2.2),
      new THREE.Vector3(-2.45, -1.75, -2.2),
      new THREE.Vector3(2.45, -1.75, -2.2),
    ];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'hyena') {
    gearHeight = 1.35;
    // Open-Galaxy CIS Hyena Droid Bomber: calibrated twin fuselage thruster faces (+/-0.80, 0.06, -3.38)
    makePlume(root, -0.80, 0.06, -3.38, 0.21, 2.6);
    makePlume(root, 0.80, 0.06, -3.38, 0.21, 2.6);
    muzzleOffsets = [
      new THREE.Vector3(-3.05, 0.0, 4.55),
      new THREE.Vector3(3.05, 0.0, 4.55),
    ];
    contrailOffsets = [
      new THREE.Vector3(-3.28, 0.85, -3.6),
      new THREE.Vector3(3.28, 0.85, -3.6),
    ];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'nantex') {
    gearHeight = 1.3;
    // Open-Galaxy Geonosian Nantex-class Starfighter: calibrated central plasma thruster (0.0, 0.04, -4.72)
    makePlume(root, 0.0, 0.04, -4.72, 0.22, 2.8);
    muzzleOffsets = [
      new THREE.Vector3(-0.08, 0.04, 5.75),
      new THREE.Vector3(0.08, 0.04, 5.75),
    ];
    contrailOffsets = [
      new THREE.Vector3(-1.02, 0.06, -1.8),
      new THREE.Vector3(1.02, 0.06, -1.8),
    ];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'cis_shuttle') {
    gearHeight = 2.6;
    // Open-Galaxy CIS Sheathipede Armored Shuttle: calibrated quad emissive ion drive bars (y = -2.02, z = -9.11)
    makePlume(root, -3.85, -2.02, -9.11, 0.38, 3.3);
    makePlume(root, -1.55, -2.02, -9.11, 0.38, 3.3);
    makePlume(root, 1.55, -2.02, -9.11, 0.38, 3.3);
    makePlume(root, 3.85, -2.02, -9.11, 0.38, 3.3);
    muzzleOffsets = [
      new THREE.Vector3(-2.65, -2.05, 6.85),
      new THREE.Vector3(2.65, -2.05, 6.85),
    ];
    contrailOffsets = [
      new THREE.Vector3(-6.85, -2.1, -4.5),
      new THREE.Vector3(6.85, -2.1, -4.5),
    ];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'cloud_car') {
    gearHeight = 1.75;
    // Bespin Motors Storm IV Twin-Pod Cloud Car: stacked central cyan ion thrusters + twin pod nose blasters
    makePlume(root, 0.0, -0.58, -0.38, 0.25, 2.7);
    makePlume(root, 0.0, -0.98, -0.38, 0.25, 2.7);
    muzzleOffsets = [
      new THREE.Vector3(-2.82, -0.61, 5.42),
      new THREE.Vector3(2.82, -0.61, 5.42),
    ];
    contrailOffsets = [
      new THREE.Vector3(-4.02, -0.60, 0.45),
      new THREE.Vector3(4.02, -0.60, 0.45),
    ];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'snowspeeder') {
    gearHeight = 1.22;
    // Open-Galaxy Rebel T-47 Snowspeeder: atmospheric airspeeder with zero glowing thruster lights
    muzzleOffsets = [
      new THREE.Vector3(-1.62, 0.07, 4.18),
      new THREE.Vector3(1.62, 0.07, 4.18),
    ];
    contrailOffsets = [
      new THREE.Vector3(-3.82, -0.18, -1.85),
      new THREE.Vector3(3.82, -0.18, -1.85),
    ];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
    attachSnowspeederControlSurfaces(model);
  } else if (variant === 'v19') {
    gearHeight = 1.08;
    // Open-Galaxy Clone Wars Republic V-19 Torrent: calibrated shoulder turbine mouths (+/-1.877, 0.224, -1.94)
    makePlume(root, -1.877, 0.224, -1.94, 0.23, 2.65);
    makePlume(root, 1.877, 0.224, -1.94, 0.23, 2.65);
    muzzleOffsets = [
      new THREE.Vector3(6.088, -3.044, 4.284),
      new THREE.Vector3(-6.144, -3.044, 4.284),
    ];
    contrailOffsets = [
      new THREE.Vector3(6.24, -3.36, 0.26),
      new THREE.Vector3(-6.24, -3.36, 0.26),
      new THREE.Vector3(0.0, -4.98, -1.38),
    ];

    const wLeft = model.getObjectByName('WingLeft');
    const wRight = model.getObjectByName('WingRight');
    const wCenter = model.getObjectByName('WingCenter');
    if (wLeft && wRight && wCenter) {
      const pivL = wrapWingPivot(wLeft);
      const muzL = makeFlash(pivL, 4.005, -3.050, 3.174);
      const ctrL = new THREE.Object3D();
      ctrL.position.set(4.15, -3.36, -0.85);
      pivL.add(ctrL);
      foilPivots.push({
        group: pivL,
        axis: 'z',
        openAngle: 0,
        closedAngle: 1.92,
        muzzleObj: muzL,
        contrailObj: ctrL,
        muzzleIdx: 0,
      });

      const pivR = wrapWingPivot(wRight);
      const muzR = makeFlash(pivR, -4.060, -3.050, 3.174);
      const ctrR = new THREE.Object3D();
      ctrR.position.set(-4.15, -3.36, -0.85);
      pivR.add(ctrR);
      foilPivots.push({
        group: pivR,
        axis: 'z',
        openAngle: 0,
        closedAngle: -1.92,
        muzzleObj: muzR,
        contrailObj: ctrR,
        muzzleIdx: 1,
      });

      const pivC = wrapWingPivot(wCenter);
      // Auxiliary 3rd ventral S-foil thruster in WingCenter local space (world z=-0.70 minus pivot z=-0.527 = -0.173)
      makePlume(pivC, 0.0, -3.129, -0.175, 0.18, 2.2);
      const ctrC = new THREE.Object3D();
      ctrC.position.set(0.0, -5.02, -0.85);
      pivC.add(ctrC);
      foilPivots.push({
        group: pivC,
        axis: 'x',
        openAngle: 0,
        closedAngle: 2.88,
        contrailObj: ctrC,
      });
    } else {
      for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
    }
  } else if (variant === 'laat') {
    gearHeight = 3.25;
    // Republic LAAT/i Coruscant Guard Gunship (17.0m length x 18.6m wingspan):
    // Exact twin upper dorsal turbine exhaust rings measured from laat.glb (X=+/-1.51, Y=+2.81, Z=-7.74, r=0.50)
    makePlume(root, -1.51, 2.81, -7.74, 0.50, 3.6);
    makePlume(root, 1.51, 2.81, -7.74, 0.50, 3.6);
    muzzleOffsets = [
      new THREE.Vector3(-0.74, -2.12, 8.38),
      new THREE.Vector3(0.74, -2.12, 8.38),
      new THREE.Vector3(-9.11, -1.38, -2.53),
      new THREE.Vector3(9.11, -1.38, -2.53),
    ];
    contrailOffsets = [
      new THREE.Vector3(-9.25, -1.42, -1.25),
      new THREE.Vector3(9.25, -1.42, -1.25),
    ];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else {
    // firespray: exact calibrated GLB emissive main drives (+/-1.43, 0.96, -2.07) & upper thruster bar (y = 3.83, z = -1.95)
    gearHeight = 2.6;
    makePlume(root, -1.43, 0.96, -2.07, 0.56, 3.6);
    makePlume(root, 1.43, 0.96, -2.07, 0.56, 3.6);
    makePlume(root, -1.45, 3.83, -1.95, 0.35, 3.0);
    makePlume(root, 0.0, 3.83, -1.95, 0.35, 3.0);
    makePlume(root, 1.45, 3.83, -1.95, 0.35, 3.0);
    muzzleOffsets = [new THREE.Vector3(-0.6, -6.2, 2.2), new THREE.Vector3(0.6, -6.2, 2.2)];
    contrailOffsets = [new THREE.Vector3(-6.2, 2.6, -1.6), new THREE.Vector3(6.2, 2.6, -1.6)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  }

  let measuredGearHeight = landedGearHeightCache[variant];
  if (measuredGearHeight === undefined) {
    const prevPlumeVis = plumes.map((p) => p.visible);
    const prevFlashVis = muzzleFlashes.map((f) => f.visible);
    for (const p of plumes) p.visible = false;
    for (const f of muzzleFlashes) f.visible = false;
    if (gearObj) gearObj.visible = true;
    for (const fp of foilPivots) {
      const ax = fp.axis ?? 'z';
      fp.group.rotation[ax] = fp.closedAngle;
    }
    const landedBounds = computeParkedShipBounds(root);
    for (const fp of foilPivots) {
      const ax = fp.axis ?? 'z';
      fp.group.rotation[ax] = fp.openAngle;
    }
    if (gearObj) gearObj.visible = false;
    for (let i = 0; i < plumes.length; i++) plumes[i].visible = prevPlumeVis[i];
    for (let i = 0; i < muzzleFlashes.length; i++) muzzleFlashes[i].visible = prevFlashVis[i];
    measuredGearHeight = Math.max(0.42, -landedBounds.minY + 0.04);
    landedGearHeightCache[variant] = measuredGearHeight;
  }

  if (mobileAiLite) {
    // Collapse all static hull/wing submeshes & multi-engine nozzles of AI starfighters into 1 draw call per material
    craft.updateMatrixWorld(true);
    const invCraft = craft.matrixWorld.clone().invert();

    if (pendingMobileNozzles.length > 0) {
      const worldPt = new THREE.Vector3();
      const rootPts: { x: number; y: number; z: number; effR: number; effLen: number }[] = [];
      let zSum = 0;
      for (const nz of pendingMobileNozzles) {
        worldPt.set(nz.x, nz.y, nz.z).applyMatrix4(nz.parent.matrixWorld).applyMatrix4(invCraft);
        rootPts.push({ x: worldPt.x, y: worldPt.y, z: worldPt.z, effR: nz.effR, effLen: nz.effLen });
        zSum += worldPt.z;
      }
      const zRef = zSum / rootPts.length;
      const discGeos: THREE.BufferGeometry[] = [];
      const hubGeos: THREE.BufferGeometry[] = [];
      const coneGeos: THREE.BufferGeometry[] = [];
      for (const pt of rootPts) {
        const dg = new THREE.CircleGeometry(pt.effR * 1.15, 16);
        dg.rotateY(Math.PI);
        dg.translate(pt.x, pt.y, pt.z + 0.01);
        discGeos.push(dg);

        const hg = new THREE.CircleGeometry(pt.effR * 0.42, 12);
        hg.rotateY(Math.PI);
        hg.translate(pt.x, pt.y, pt.z);
        hubGeos.push(hg);

        const cg = new THREE.ConeGeometry(pt.effR * 0.90, pt.effLen, 10, 1, true);
        cg.rotateX(-Math.PI / 2);
        cg.translate(pt.x, pt.y, pt.z - zRef - pt.effLen * 0.5 - 0.02);
        coneGeos.push(cg);
      }
      const mergedDiscGeo = discGeos.length === 1 ? discGeos[0] : mergeGeometries(discGeos, false);
      if (discGeos.length > 1) for (const g of discGeos) g.dispose();
      if (mergedDiscGeo) {
        const discMesh = new THREE.Mesh(mergedDiscGeo, turbineDiscMat);
        discMesh.castShadow = false;
        discMesh.receiveShadow = false;
        craft.add(discMesh);
        engines.push(discMesh);
      }
      const mergedHubGeo = hubGeos.length === 1 ? hubGeos[0] : mergeGeometries(hubGeos, false);
      if (hubGeos.length > 1) for (const g of hubGeos) g.dispose();
      if (mergedHubGeo) {
        const hubMesh = new THREE.Mesh(mergedHubGeo, turbineHubMat);
        hubMesh.castShadow = false;
        hubMesh.receiveShadow = false;
        craft.add(hubMesh);
      }
      const mergedConeGeo = coneGeos.length === 1 ? coneGeos[0] : mergeGeometries(coneGeos, false);
      if (coneGeos.length > 1) for (const g of coneGeos) g.dispose();
      if (mergedConeGeo) {
        const pGroup = new THREE.Group();
        pGroup.position.set(0, 0, zRef);
        const coneMesh = new THREE.Mesh(mergedConeGeo, plumeOuterMat);
        coneMesh.castShadow = false;
        coneMesh.receiveShadow = false;
        pGroup.add(coneMesh);
        craft.add(pGroup);
        plumes.push(pGroup);
      }
    }

    // Merge visible static hull/S-foil submeshes inside `model` by material (collapses 5-7 wing submeshes into 1 draw call!)
    const preservedFoilGroups = preserveSfoils && foilPivots.length > 0
      ? new Set<THREE.Object3D>(foilPivots.map((fp) => fp.group))
      : null;
    const invModel = model.matrixWorld.clone().invert();
    const hullBuckets = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; cast: boolean; recv: boolean }>();
    const toRemove: THREE.Mesh[] = [];
    model.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh || !obj.visible) return;
      const m = obj as THREE.Mesh;
      if (Array.isArray(m.material) || !m.material || !m.geometry) return;
      let anc: THREE.Object3D | null = m.parent;
      while (anc && anc !== model) {
        if (!anc.visible) return;
        if (preservedFoilGroups && preservedFoilGroups.has(anc)) return;
        anc = anc.parent;
      }
      const rel = new THREE.Matrix4().multiplyMatrices(invModel, m.matrixWorld);
      const srcG = m.geometry;
      const g = srcG.index ? srcG.toNonIndexed() : srcG.clone();
      g.applyMatrix4(rel);
      for (const k of Object.keys(g.attributes)) {
        if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
      }
      if (!g.attributes.uv) {
        g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      }
      let b = hullBuckets.get(m.material);
      if (!b) {
        b = { geos: [], cast: false, recv: false };
        hullBuckets.set(m.material, b);
      }
      b.geos.push(g);
      if (m.castShadow) b.cast = true;
      if (m.receiveShadow) b.recv = true;
      toRemove.push(m);
    });
    if (hullBuckets.size > 0 && toRemove.length > hullBuckets.size) {
      for (const m of toRemove) m.parent?.remove(m);
      if (!preservedFoilGroups) foilPivots.length = 0;
      for (const [mat, b] of hullBuckets.entries()) {
        const mg = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
        if (b.geos.length > 1) for (const g of b.geos) g.dispose();
        if (!mg) continue;
        const mm = new THREE.Mesh(mg, mat);
        mm.castShadow = false;
        mm.receiveShadow = b.recv;
        model.add(mm);
      }
    }
  }

  // Mount animated rotating Canon Astromech Droid Dome at calibrated millimeter GLB socket coordinates (zero z-fighting!)
  let astromechDome: THREE.Object3D | undefined;
  if (!mobileAiLite) {
    const astroSpec: {
      style: AstromechStyle;
      pos: [number, number, number];
      radius: number;
      hideMatRe?: RegExp;
    } | null =
      variant === 'eta2_anakin' || variant === 'eta2_mustafar'
        ? { style: 'r2d2', pos: [1.062, 0.14, -0.064], radius: 0.345 }
        : variant === 'delta7b'
          ? { style: 'r2d2', pos: [0.0, 0.26, -1.65], radius: 0.235 }
          : variant === 'eta2_yoda'
            ? { style: 'r2d2', pos: [0.0, 0.50, -1.16], radius: 0.25 }
            : variant === 'eta2_obiwan'
          ? { style: 'r4p17', pos: [1.062, 0.14, -0.064], radius: 0.345 }
          : variant === 'eta2_utapau'
            ? { style: 'r4g9', pos: [1.062, 0.14, -0.064], radius: 0.345 }
            : variant === 'eta2_ahsoka'
              ? { style: 'r7a7', pos: [1.062, 0.14, -0.064], radius: 0.345 }
              : variant === 'eta2_mace'
                ? { style: 'r8b7', pos: [1.062, 0.14, -0.064], radius: 0.345 }
                : variant === 'delta7'
                  ? {
                      style: delta7Color === 'yellow' ? 'r4_yellow' : delta7Color === 'blue' ? 'r4_blue' : 'r4p17',
                      pos: [0.759, 0.242, -0.605],
                      radius: 0.288,
                      hideMatRe: /^(Astromech_VW|R2D2_eye|R2_glow|R2_glow_green|BlueGlow|BlueGlow_trans|RedGlow|WhiteGlow)$/i,
                    }
                : variant === 'starfighter'
                  ? { style: 'r2d2', pos: [0.0, 0.98, -2.0], radius: 0.35, hideMatRe: /^r2red$/i }
                  : variant === 'xwing_t70'
                    ? { style: 'bb8', pos: [0.0, 0.98, -2.0], radius: 0.35, hideMatRe: /^r2red$/i }
                  : variant === 'ywing'
                    ? { style: 'r5', pos: [0.0, 0.35, 1.44], radius: 0.255, hideMatRe: /^r2red$/i }
                    : variant === 'n1'
                      ? { style: 'r2d2', pos: [0.0, 0.5, 0.56], radius: 0.21, hideMatRe: /^r2red$/i }
                      : variant === 'arc170'
                        ? { style: 'r4p17', pos: [0.0, 1.3, -3.0], radius: 0.35 }
                        : null;

    if (astroSpec) {
      if (astroSpec.hideMatRe) {
        const re = astroSpec.hideMatRe;
        model.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh || !m.material) return;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          if (mats.some((mt) => re.test(mt.name ?? ''))) {
            m.visible = false;
          }
        });
      }
      const dome = buildAstromechDroid(astroSpec.style, astroSpec.radius);
      dome.position.set(astroSpec.pos[0], astroSpec.pos[1], astroSpec.pos[2]);
      craft.add(dome);
      astromechDome = dome;
    }
  }

  if (canonScale !== 1.0) {
    for (const m of muzzleOffsets) m.multiplyScalar(canonScale);
    for (const c of contrailOffsets) c.multiplyScalar(canonScale);
  }
  const scaledFallbackGear = gearHeight * canonScale;
  gearHeight = variant === 'vulture' || variant === 'vulture_tpm'
    ? Math.max(scaledFallbackGear, measuredGearHeight)
    : measuredGearHeight;

  return {
    model: root,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets,
    contrailOffsets,
    foilPivots: foilPivots.length ? foilPivots : undefined,
    astromechDome,
    gearHeight,
    baseGlowHex,
    boostGlowHex,
    plumeOuterHex,
    plumeCoreHex,
  };
}

export interface CoruscantHeroBuildingPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
}

export interface CoruscantHeroBuildingTemplate {
  name: string;
  parts: CoruscantHeroBuildingPart[];
}

let _coruscantBuildingTemplates: CoruscantHeroBuildingTemplate[] | null = null;
let _coruscantBuildingPending: Promise<CoruscantHeroBuildingTemplate[]> | null = null;

/**
 * Lazily load and unit-box-normalize the 5 curated 3D Coruscant skyscrapers (`coruscant_buildings.glb`)
 * so each building's submesh geometries sit in `[-0.5..+0.5]^3` and drop directly onto procedural
 * Coruscant block tower slots `(tx, pedTop + th * 0.5, tz)` with `scale(tw, th, td)`.
 */
export async function loadCoruscantBuildingTemplates(isMobile = false): Promise<CoruscantHeroBuildingTemplate[]> {
  if (_coruscantBuildingTemplates) return _coruscantBuildingTemplates;
  if (!_coruscantBuildingPending) {
    const loader = new GLTFLoader();
    _coruscantBuildingPending = loader
      .loadAsync(withGlbCacheBust(`${fotgBaseUrl}coruscant_buildings.glb`))
      .then((gltf) => {
        const scene = gltf.scene;
        scene.updateMatrixWorld(true);

        const touchedMats = new Set<THREE.Material>();
        scene.traverse((obj) => {
          if (!(obj as THREE.Mesh).isMesh) return;
          const m = obj as THREE.Mesh;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            if (!mat || touchedMats.has(mat)) continue;
            touchedMats.add(mat);
            if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
              const sm = mat as THREE.MeshStandardMaterial;
              const nm = (sm.name || '').toLowerCase();
              if (isMobile) {
                downscaleMobileTexture(sm.map, 512);
                downscaleMobileTexture(sm.normalMap, 256);
                downscaleMobileTexture(sm.roughnessMap, 256);
                downscaleMobileTexture(sm.metalnessMap, 256);
                for (const tex of [sm.map, sm.normalMap, sm.roughnessMap, sm.metalnessMap, sm.emissiveMap]) {
                  if (tex) {
                    tex.anisotropy = 4;
                    tex.needsUpdate = true;
                  }
                }
              } else {
                for (const tex of [sm.map, sm.normalMap, sm.roughnessMap, sm.metalnessMap, sm.emissiveMap]) {
                  if (tex) {
                    tex.anisotropy = 8;
                    tex.needsUpdate = true;
                  }
                }
              }
              if (nm.includes('whitelight')) {
                sm.emissive.setHex(0xffeac4);
                sm.emissiveIntensity = 2.35;
              } else if (nm.includes('bluelight')) {
                sm.emissive.setHex(0x3caeff);
                sm.emissiveIntensity = 2.75;
              } else if (nm.includes('yellowlight')) {
                sm.emissive.setHex(0xffc83c);
                sm.emissiveIntensity = 2.40;
              } else if (nm.includes('windows')) {
                if (sm.map && !sm.emissiveMap) {
                  sm.emissiveMap = sm.map;
                }
                sm.emissive.setHex(0xffd69a);
                sm.emissiveIntensity = 0.92;
                sm.roughness = Math.min(sm.roughness ?? 0.35, 0.28);
                sm.metalness = Math.max(sm.metalness ?? 0.45, 0.55);
                sm.envMapIntensity = 1.45;
              } else {
                if (!sm.map) {
                  applyPbrSurface(sm, nm.includes('2') ? 'imperialDarkSteel' : 'cityTowerSteel', {
                    repeatX: 4,
                    repeatY: 6,
                    normalScale: 0.55,
                  });
                }
                sm.envMapIntensity = 1.22;
              }
              sm.needsUpdate = true;
            }
          }
        });

        const keepOrder = ['Building1', 'Building5', 'Building7', 'Building8', 'Building12'];
        const templates: CoruscantHeroBuildingTemplate[] = [];
        const vTmp = new THREE.Vector3();

        for (const bName of keepOrder) {
          const bNode = scene.getObjectByName(bName);
          if (!bNode) continue;

          // Measure structural hull bounds (excluding thin rooftop spire antennas so walls match tower AABB!)
          const bodyBox = new THREE.Box3();
          const fullBox = new THREE.Box3();
          const meshes: THREE.Mesh[] = [];
          bNode.traverse((o) => {
            if (!(o as THREE.Mesh).isMesh) return;
            const m = o as THREE.Mesh;
            if (!m.geometry || !m.material || Array.isArray(m.material)) return;
            meshes.push(m);
            const matName = ((m.material as THREE.Material).name || '').toLowerCase();
            const isSpireOnly = matName === 'metal' || matName === 'bluelight';
            const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
            if (!pos) return;
            for (let i = 0; i < pos.count; i++) {
              vTmp.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
              fullBox.expandByPoint(vTmp);
              if (!isSpireOnly) bodyBox.expandByPoint(vTmp);
            }
          });
          if (meshes.length === 0) continue;
          const refBox = bodyBox.isEmpty() ? fullBox : bodyBox;
          if (refBox.isEmpty()) continue;

          const center = new THREE.Vector3();
          const size = new THREE.Vector3();
          refBox.getCenter(center);
          refBox.getSize(size);
          const normMat = new THREE.Matrix4()
            .makeScale(
              1 / Math.max(0.1, size.x),
              1 / Math.max(0.1, size.y),
              1 / Math.max(0.1, size.z),
            )
            .multiply(new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z));

          const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
          for (const m of meshes) {
            const mat = m.material as THREE.Material;
            const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
            g.applyMatrix4(m.matrixWorld);
            g.applyMatrix4(normMat);
            g.computeVertexNormals();
            for (const attrKey of Object.keys(g.attributes)) {
              if (attrKey !== 'position' && attrKey !== 'normal' && attrKey !== 'uv') {
                g.deleteAttribute(attrKey);
              }
            }
            if (!g.attributes.uv) {
              g.setAttribute(
                'uv',
                new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2),
              );
            }
            let arr = byMat.get(mat);
            if (!arr) {
              arr = [];
              byMat.set(mat, arr);
            }
            arr.push(g);
          }

          const parts: CoruscantHeroBuildingPart[] = [];
          for (const [mat, geos] of byMat.entries()) {
            const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
            if (geos.length > 1) for (const g of geos) g.dispose();
            if (!merged) continue;
            merged.computeBoundingSphere();
            const matName = (mat.name || '').toLowerCase();
            const isLight = matName.includes('light');
            parts.push({
              geometry: merged,
              material: mat,
              castShadow: false,
              receiveShadow: !isLight,
            });
          }
          if (parts.length > 0) {
            templates.push({ name: bName, parts });
          }
        }

        _coruscantBuildingTemplates = templates;
        return templates;
      })
      .catch((e) => {
        console.warn('Coruscant 3D buildings load fallback:', e);
        _coruscantBuildingTemplates = [];
        return [];
      });
  }
  return _coruscantBuildingPending;
}
