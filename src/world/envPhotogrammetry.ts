import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assetUrl } from '../core/assetUrl';
import {
  disposeObjectTree,
  disposeTextureCompletely,
  downscaleMobileTexture,
  isFotgUltraLowMode,
  protectCustomShaderObject,
  runSerializedMobile,
  stripSecondaryPbrMapsOnMobile,
} from '../entities/fotgModels';

export type EnvKitKey =
  | 'alpine_glarus'
  | 'desert_rocks'
  | 'geonosis_temple'
  | 'tatooine_kitbash'
  | 'vaporator'
  | 'death_star_parts';

export type EnvSkinKey =
  | 'hoth_snow'
  | 'kile2_sandstone'
  | 'nonnah_moss'
  | 'tython_granite'
  | 'geonosis_red'
  | 'kile2_copper'
  | 'sullust_basalt'
  | 'tatooine_sand';

interface CachedEnvKit {
  scene: THREE.Object3D;
  size: THREE.Vector3;
  minY: number;
  baseMat: THREE.MeshStandardMaterial | null;
}

const VALID_SKINS: Record<EnvKitKey, readonly EnvSkinKey[]> = {
  alpine_glarus: ['hoth_snow', 'kile2_sandstone', 'nonnah_moss', 'tython_granite'],
  desert_rocks: ['geonosis_red', 'kile2_copper', 'sullust_basalt', 'tatooine_sand'],
  geonosis_temple: ['geonosis_red', 'kile2_copper', 'sullust_basalt', 'tatooine_sand'],
  tatooine_kitbash: ['geonosis_red', 'kile2_copper', 'sullust_basalt', 'tatooine_sand'],
  vaporator: ['geonosis_red', 'kile2_copper', 'sullust_basalt', 'tatooine_sand'],
  death_star_parts: [],
};

const kitCache = new Map<EnvKitKey, CachedEnvKit>();
const kitPending = new Map<EnvKitKey, Promise<CachedEnvKit | null>>();
const skinTexCache = new Map<string, THREE.Texture>();
const skinTexPending = new Map<string, Promise<THREE.Texture | null>>();
const skinnedMatCache = new Map<string, THREE.MeshStandardMaterial>();

const gltfLoader = new GLTFLoader();
const texLoader = new THREE.TextureLoader();

function configureEnvMaterial(mat: THREE.Material, isMobile: boolean): void {
  const std = mat as THREE.MeshStandardMaterial;
  if (!std || !std.isMeshStandardMaterial) return;
  const ultraLow = isFotgUltraLowMode();
  const lowMem = isMobile || ultraLow;
  if (lowMem) {
    downscaleMobileTexture(std.map, ultraLow ? 256 : 512);
    if (std.emissiveMap) downscaleMobileTexture(std.emissiveMap, 128);
    stripSecondaryPbrMapsOnMobile(std, ultraLow);
  }
  const aniso = ultraLow ? 1 : isMobile ? 2 : 8;
  for (const t of [std.map, std.normalMap, std.roughnessMap, std.metalnessMap, std.aoMap, std.emissiveMap]) {
    if (t) {
      t.anisotropy = aniso;
      t.needsUpdate = true;
    }
  }
  std.envMapIntensity = 0.95;
  std.needsUpdate = true;
}

export function clearEnvKitCache(): void {
  for (const entry of kitCache.values()) {
    disposeObjectTree(entry.scene);
  }
  kitCache.clear();
  kitPending.clear();
  for (const tex of skinTexCache.values()) {
    disposeTextureCompletely(tex);
  }
  skinTexCache.clear();
  skinTexPending.clear();
  for (const mat of skinnedMatCache.values()) {
    try {
      mat.dispose();
    } catch {}
  }
  skinnedMatCache.clear();
}

export async function loadEnvKit(key: EnvKitKey, isMobile = false): Promise<CachedEnvKit | null> {
  const cached = kitCache.get(key);
  if (cached) return cached;
  const lowMem = isMobile || isFotgUltraLowMode();
  let pending = kitPending.get(key);
  if (!pending) {
    pending = runSerializedMobile(lowMem, () =>
      gltfLoader
        .loadAsync(assetUrl(`assets/env/${key}.glb`))
        .then((gltf) => {
          const scene = gltf.scene;
          let baseMat: THREE.MeshStandardMaterial | null = null;
          scene.traverse((obj) => {
            const m = obj as THREE.Mesh;
            if (!m.isMesh) return;
            m.castShadow = !lowMem;
            m.receiveShadow = true;
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            for (const mat of mats) {
              configureEnvMaterial(mat, lowMem);
              if (!baseMat && (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
                baseMat = mat as THREE.MeshStandardMaterial;
              }
            }
          });
          scene.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(scene);
          const size = new THREE.Vector3();
          box.getSize(size);
          const entry: CachedEnvKit = {
            scene,
            size,
            minY: Number.isFinite(box.min.y) ? box.min.y : 0,
            baseMat,
          };
          kitCache.set(key, entry);
          return entry;
        })
        .catch(() => null),
    );
    kitPending.set(key, pending);
  }
  return pending;
}

export async function loadEnvSkinTexture(
  kit: EnvKitKey,
  skin: EnvSkinKey,
  isMobile = false,
): Promise<THREE.Texture | null> {
  if (!VALID_SKINS[kit].includes(skin)) return null;
  const ultraLow = isFotgUltraLowMode();
  const lowMem = isMobile || ultraLow;
  const cacheKey = `${kit}__${skin}`;
  const existing = skinTexCache.get(cacheKey);
  if (existing) return existing;
  let pending = skinTexPending.get(cacheKey);
  if (!pending) {
    pending = runSerializedMobile(
      lowMem,
      () =>
        new Promise<THREE.Texture | null>((resolve) => {
          texLoader.load(
            assetUrl(`assets/env/skins/${kit}_${skin}_albedo.jpg`),
            (tex) => {
              // CRITICAL for glTF 2.0 UVs: preserve top-left UV origin
              tex.flipY = false;
              tex.colorSpace = THREE.SRGBColorSpace;
              tex.wrapS = THREE.RepeatWrapping;
              tex.wrapT = THREE.RepeatWrapping;
              if (lowMem) {
                downscaleMobileTexture(tex, ultraLow ? 256 : 512);
              }
              tex.anisotropy = ultraLow ? 1 : lowMem ? 2 : 8;
              tex.needsUpdate = true;
              skinTexCache.set(cacheKey, tex);
              resolve(tex);
            },
            undefined,
            () => resolve(null),
          );
        }),
    );
    skinTexPending.set(cacheKey, pending);
  }
  return pending;
}

export async function preloadEnvKitsForMap(
  mapKey: string,
  isMobile = false,
  ultraLow = isFotgUltraLowMode(),
): Promise<void> {
  if (ultraLow) return;
  const jobs: (() => Promise<unknown>)[] = [];
  const loadWithSkin = (kit: EnvKitKey, skin?: EnvSkinKey) => {
    jobs.push(() => loadEnvKit(kit, isMobile));
    if (skin) jobs.push(() => loadEnvSkinTexture(kit, skin, isMobile));
  };

  switch (mapKey) {
    case 'tython':
      loadWithSkin('alpine_glarus', 'tython_granite');
      loadWithSkin('tatooine_kitbash', 'tatooine_sand');
      break;
    case 'hoth':
      loadWithSkin('alpine_glarus', 'hoth_snow');
      break;
    case 'geonosis':
      loadWithSkin('geonosis_temple', 'geonosis_red');
      loadWithSkin('desert_rocks', 'geonosis_red');
      break;
    case 'deathstar':
    case 'death_star':
    case 'endor_executor':
      loadWithSkin('death_star_parts');
      break;
    case 'tatooine_podrace':
    case 'podrace':
      loadWithSkin('desert_rocks', 'tatooine_sand');
      loadWithSkin('tatooine_kitbash', 'tatooine_sand');
      loadWithSkin('vaporator', 'tatooine_sand');
      loadWithSkin('desert_rocks', 'sullust_basalt');
      loadWithSkin('geonosis_temple', 'sullust_basalt');
      break;
    case 'sullust':
      loadWithSkin('desert_rocks', 'sullust_basalt');
      loadWithSkin('geonosis_temple', 'sullust_basalt');
      break;
    case 'nonnah':
      loadWithSkin('alpine_glarus', 'nonnah_moss');
      break;
    case 'kile2':
      loadWithSkin('alpine_glarus', 'kile2_sandstone');
      loadWithSkin('desert_rocks', 'kile2_copper');
      loadWithSkin('vaporator', 'kile2_copper');
      break;
    default:
      break;
  }

  if (jobs.length === 0) return;
  if (isMobile) {
    for (const j of jobs) {
      await j();
    }
    return;
  }
  await Promise.all(jobs.map((j) => j()));
}

export function getEnvKitBounds(key: EnvKitKey): { size: THREE.Vector3; minY: number } | null {
  const c = kitCache.get(key);
  if (!c) return null;
  return { size: c.size, minY: c.minY };
}

function getSharedSkinnedMaterial(
  kit: EnvKitKey,
  skin: EnvSkinKey,
  baseMat: THREE.MeshStandardMaterial | null,
): THREE.MeshStandardMaterial | null {
  const cacheKey = `${kit}__${skin}`;
  const cached = skinnedMatCache.get(cacheKey);
  if (cached) return cached;
  const skinTex = skinTexCache.get(cacheKey);
  if (!skinTex || !baseMat) return null;
  const mat = baseMat.clone();
  mat.map = skinTex;
  mat.needsUpdate = true;
  skinnedMatCache.set(cacheKey, mat);
  return mat;
}

/**
 * Clone a cached photogrammetry kit with an optional biome skin override.
 * Children share GPU geometries and cached biome-skinned materials for fast instanced-like draw efficiency.
 */
export function cloneEnvKit(
  key: EnvKitKey,
  skin?: EnvSkinKey,
  isMobile = false,
): THREE.Object3D | null {
  const cached = kitCache.get(key);
  if (!cached) return null;
  const clone = cached.scene.clone(true);
  const overrideMat = skin ? getSharedSkinnedMaterial(key, skin, cached.baseMat) : null;

  clone.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = !isMobile;
    m.receiveShadow = true;
    if (overrideMat) {
      m.material = overrideMat;
    }
  });
  protectCustomShaderObject(clone);
  return clone;
}
