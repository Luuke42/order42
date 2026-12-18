import * as THREE from 'three';

export type TerrainPhotoKey =
  | 'tatooine_sand'
  | 'tatooine_sandstone'
  | 'hoth_snow'
  | 'sullust_basalt'
  | 'tython_meadow'
  | 'tython_granite'
  | 'tython_forest';

const ALL_KEYS: readonly TerrainPhotoKey[] = [
  'tatooine_sand',
  'tatooine_sandstone',
  'hoth_snow',
  'sullust_basalt',
  'tython_meadow',
  'tython_granite',
  'tython_forest',
];

const _texCache: Partial<Record<TerrainPhotoKey, THREE.Texture>> = {};
const _uniformCache: Partial<Record<TerrainPhotoKey, { value: THREE.Texture }>> = {};
const _normCache: Partial<Record<TerrainPhotoKey, THREE.Texture>> = {};
const _normUniformCache: Partial<Record<TerrainPhotoKey, { value: THREE.Texture }>> = {};
const _roughCache: Partial<Record<TerrainPhotoKey, THREE.Texture>> = {};
const _roughUniformCache: Partial<Record<TerrainPhotoKey, { value: THREE.Texture }>> = {};
let _wbwBannerTex: THREE.Texture | null = null;
let _wbwBannerLoaded = false;
let _placeholder: THREE.DataTexture | null = null;
let _normPlaceholder: THREE.DataTexture | null = null;
let _roughPlaceholder: THREE.DataTexture | null = null;
let _preloadPromise: Promise<void> | null = null;
let _currentAniso = 4;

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

function getNeutralNormalPlaceholder(): THREE.DataTexture {
  if (_normPlaceholder) return _normPlaceholder;
  const data = new Uint8Array([
    128, 128, 255, 255,
    128, 128, 255, 255,
    128, 128, 255, 255,
    128, 128, 255, 255,
  ]);
  const dt = new THREE.DataTexture(data, 2, 2, THREE.RGBAFormat);
  dt.wrapS = THREE.RepeatWrapping;
  dt.wrapT = THREE.RepeatWrapping;
  dt.colorSpace = THREE.NoColorSpace;
  dt.needsUpdate = true;
  _normPlaceholder = dt;
  return dt;
}

function getNeutralRoughnessPlaceholder(): THREE.DataTexture {
  if (_roughPlaceholder) return _roughPlaceholder;
  const data = new Uint8Array([
    204, 204, 204, 255,
    204, 204, 204, 255,
    204, 204, 204, 255,
    204, 204, 204, 255,
  ]);
  const dt = new THREE.DataTexture(data, 2, 2, THREE.RGBAFormat);
  dt.wrapS = THREE.RepeatWrapping;
  dt.wrapT = THREE.RepeatWrapping;
  dt.colorSpace = THREE.NoColorSpace;
  dt.needsUpdate = true;
  _roughPlaceholder = dt;
  return dt;
}

function downscaleForMobile(tex: THREE.Texture, maxDim = 512): void {
  const img = tex.image as (HTMLImageElement | HTMLCanvasElement) & { close?: () => void } | undefined;
  if (!img || !img.width || !img.height) return;
  if (img.width <= maxDim && img.height <= maxDim) return;
  const scale = maxDim / Math.max(img.width, img.height);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * scale));
  c.height = Math.max(1, Math.round(img.height * scale));
  const ctx = c.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(img, 0, 0, c.width, c.height);
  if (typeof img.close === 'function') {
    try { img.close(); } catch {}
  }
  tex.image = c;
}

function configureTerrainTex(tex: THREE.Texture, isMobile = false, ultraLow = false): THREE.Texture {
  if (ultraLow) downscaleForMobile(tex, 256);
  else if (isMobile) downscaleForMobile(tex, 512);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = isMobile || ultraLow ? 1 : _currentAniso;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function configureBannerTex(tex: THREE.Texture, isMobile = false, ultraLow = false): THREE.Texture {
  if (ultraLow) downscaleForMobile(tex, 256);
  else if (isMobile) downscaleForMobile(tex, 512);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = isMobile || ultraLow ? 1 : _currentAniso;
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
 * Preload all seamless photogrammetry terrain textures (plus the vertical World-Between-Worlds banner)
 * during boot with full GPU mipmap LoDs (1024x1024 -> 1x1 on PC, downscaled to 512x512 on mobile).
 */
function configureDataTex(tex: THREE.Texture): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = _currentAniso;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export async function preloadTerrainPhotoTextures(
  baseUrl = defaultBaseUrl(),
  isMobileDevice = false,
  ultraLow = false,
): Promise<void> {
  if (_preloadPromise) return _preloadPromise;
  const loader = new THREE.TextureLoader();
  const dir = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const lowMem = isMobileDevice || ultraLow;
  const loadKeyJob = async (key: TerrainPhotoKey) => {
    const tasks: Promise<void>[] = [];
    tasks.push(
      (async () => {
        try {
          const tex = configureTerrainTex(await loader.loadAsync(`${dir}${key}.jpg`), lowMem, ultraLow);
          _texCache[key] = tex;
          const u = _uniformCache[key];
          if (u) u.value = tex;
        } catch (e) {
          console.warn(`Terrain texture fallback (${key}):`, e);
        }
      })(),
    );
    if (!lowMem) {
      tasks.push(
        (async () => {
          try {
            const norm = configureDataTex(await loader.loadAsync(`${dir}${key}_n.jpg`));
            _normCache[key] = norm;
            const nu = _normUniformCache[key];
            if (nu) nu.value = norm;
          } catch {
            // Optional PBR normal fallback
          }
        })(),
        (async () => {
          try {
            const rough = configureDataTex(await loader.loadAsync(`${dir}${key}_r.jpg`));
            _roughCache[key] = rough;
            const ru = _roughUniformCache[key];
            if (ru) ru.value = rough;
          } catch {
            // Optional PBR roughness fallback
          }
        })(),
      );
    }
    await Promise.all(tasks);
  };
  const loadBanner = async () => {
    if (ultraLow) return;
    try {
      const loaded = await loader.loadAsync(`${dir}wbw_banner.jpg`);
      if (_wbwBannerTex) {
        _wbwBannerTex.image = loaded.image;
        configureBannerTex(_wbwBannerTex, lowMem, ultraLow);
        loaded.dispose();
      } else {
        _wbwBannerTex = configureBannerTex(loaded, lowMem, ultraLow);
      }
      _wbwBannerLoaded = true;
    } catch (e) {
      console.warn('WBW banner texture fallback:', e);
    }
  };
  if (lowMem) {
    _preloadPromise = (async () => {
      for (const key of ALL_KEYS) {
        await loadKeyJob(key);
      }
      await loadBanner();
    })();
    return _preloadPromise;
  }
  _preloadPromise = Promise.all([...ALL_KEYS.map((k) => loadKeyJob(k)), loadBanner()]).then(() => undefined);
  return _preloadPromise;
}

/** Dynamically adjust anisotropic filtering LoD across all cached photogrammetry terrain & banner textures (1x Mobile -> 16x Quality). */
export function applyTerrainTextureAnisotropy(aniso: number): void {
  const target = Math.max(1, Math.round(aniso));
  _currentAniso = target;
  for (const key of ALL_KEYS) {
    for (const t of [_texCache[key], _normCache[key], _roughCache[key]]) {
      if (t && t.anisotropy !== target) {
        t.anisotropy = target;
        t.needsUpdate = true;
      }
    }
  }
  if (_wbwBannerTex && _wbwBannerTex.anisotropy !== target) {
    _wbwBannerTex.anisotropy = target;
    _wbwBannerTex.needsUpdate = true;
  }
}

/**
 * Return the single cached non-tiling vertical World-Between-Worlds banner texture
 * (`assets/terrain/wbw_banner.jpg`, ClampToEdgeWrapping, sRGBColorSpace) shared across all banners.
 */
export function getWbwBannerTexture(baseUrl = defaultBaseUrl(), isMobileDevice = false): THREE.Texture {
  if (_wbwBannerTex) return _wbwBannerTex;
  const dir = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const loader = new THREE.TextureLoader();
  const tex = loader.load(`${dir}wbw_banner.jpg`, (loaded) => {
    if (isMobileDevice) downscaleForMobile(loaded, 512);
    loaded.needsUpdate = true;
    _wbwBannerLoaded = true;
  });
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = isMobileDevice ? 1 : _currentAniso;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  _wbwBannerTex = tex;
  if (!_wbwBannerLoaded && !_preloadPromise) {
    void preloadTerrainPhotoTextures(baseUrl, isMobileDevice);
  }
  return tex;
}

/**
 * Return a shared shader uniform `{ value: THREE.Texture }` for a photogrammetry terrain texture.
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

/**
 * Return a shared shader uniform `{ value: THREE.Texture }` for a photogrammetry terrain normal map (`*_n.jpg`).
 */
export function getTerrainNormalUniform(key: TerrainPhotoKey): { value: THREE.Texture } {
  let u = _normUniformCache[key];
  if (!u) {
    u = { value: _normCache[key] ?? getNeutralNormalPlaceholder() };
    _normUniformCache[key] = u;
  }
  if (!_normCache[key] && !_preloadPromise) {
    void preloadTerrainPhotoTextures();
  }
  return u;
}

/**
 * Return a shared shader uniform `{ value: THREE.Texture }` for a photogrammetry terrain roughness map (`*_r.jpg`).
 */
export function getTerrainRoughnessUniform(key: TerrainPhotoKey): { value: THREE.Texture } {
  let u = _roughUniformCache[key];
  if (!u) {
    u = { value: _roughCache[key] ?? getNeutralRoughnessPlaceholder() };
    _roughUniformCache[key] = u;
  }
  if (!_roughCache[key] && !_preloadPromise) {
    void preloadTerrainPhotoTextures();
  }
  return u;
}

/** Return the preloaded seamless photogrammetry `THREE.Texture` directly for MeshStandardMaterial maps/bumpMaps. */
export function getTerrainPhotoTexture(key: TerrainPhotoKey): THREE.Texture {
  return getTerrainPhotoUniform(key).value;
}
