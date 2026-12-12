import * as THREE from 'three';

export type TerrainPhotoKey =
  | 'tatooine_sand'
  | 'tatooine_sandstone'
  | 'hoth_snow'
  | 'sullust_basalt';

const ALL_KEYS: readonly TerrainPhotoKey[] = [
  'tatooine_sand',
  'tatooine_sandstone',
  'hoth_snow',
  'sullust_basalt',
];

const _texCache: Partial<Record<TerrainPhotoKey, THREE.Texture>> = {};
const _uniformCache: Partial<Record<TerrainPhotoKey, { value: THREE.Texture }>> = {};
let _placeholder: THREE.DataTexture | null = null;
let _preloadPromise: Promise<void> | null = null;

function getNeutralPlaceholder(): THREE.DataTexture {
  if (_placeholder) return _placeholder;
  const data = new Uint8Array([
    196, 196, 196, 255,
    196, 196, 196, 255,
    196, 196, 196, 255,
    196, 196, 196, 255,
  ]);
  const dt = new THREE.DataTexture(data, 2, 2, THREE.RGBAFormat);
  dt.wrapS = THREE.RepeatWrapping;
  dt.wrapT = THREE.RepeatWrapping;
  dt.colorSpace = THREE.SRGBColorSpace;
  dt.needsUpdate = true;
  _placeholder = dt;
  return dt;
}

function configureTerrainTex(tex: THREE.Texture): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function defaultBaseUrl(): string {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL || './';
  const normalized = base.endsWith('/') ? base : `${base}/`;
  return `${normalized}assets/terrain/`;
}

/**
 * Preload all 4 seamless 1024x1024 photogrammetry terrain textures during boot
 * so WebGL2 allocates full 1024x1024 mipmapped GPU storage on the very first frame.
 */
export async function preloadTerrainPhotoTextures(baseUrl = defaultBaseUrl()): Promise<void> {
  if (_preloadPromise) return _preloadPromise;
  const loader = new THREE.TextureLoader();
  const dir = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  _preloadPromise = Promise.all(
    ALL_KEYS.map(async (key) => {
      try {
        const tex = configureTerrainTex(await loader.loadAsync(`${dir}${key}.jpg`));
        _texCache[key] = tex;
        const u = _uniformCache[key];
        if (u) u.value = tex;
      } catch (e) {
        console.warn(`Terrain texture fallback (${key}):`, e);
      }
    }),
  ).then(() => undefined);
  return _preloadPromise;
}

/**
 * Return a shared shader uniform `{ value: THREE.Texture }` for a photogrammetry terrain texture.
 * Swaps in the freshly allocated 1024x1024 mipmapped Texture instance as soon as loaded (avoiding WebGL2 1x1 texStorage2D lock).
 */
export function getTerrainPhotoUniform(key: TerrainPhotoKey): { value: THREE.Texture } {
  let u = _uniformCache[key];
  if (!u) {
    u = { value: _texCache[key] ?? getNeutralPlaceholder() };
    _uniformCache[key] = u;
  }
  if (!_texCache[key] && !_preloadPromise) {
    void preloadTerrainPhotoTextures();
  }
  return u;
}
