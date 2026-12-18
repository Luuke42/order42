declare const __ASSET_BUILD_STAMP__: string | undefined;

/**
 * Universal runtime asset URL resolver.
 * - In Vite dev (`localhost:5173`), Vite preview (`localhost:4173`), and inside the Android APK (`dist/`),
 *   `window.__ASSET_BASE__` is unset so assets resolve relative to `./` (e.g. `./assets/maps/galaxy.jpg`).
 * - On GitHub Pages branch deployment (`luuke42.github.io/order42/`), `index.html` sets
 *   `window.__ASSET_BASE__ = './public/'` so assets resolve to `./public/assets/maps/galaxy.jpg` (zero 404s).
 */
export function getAssetBase(): string {
  if (typeof window === 'undefined') return './';
  const raw = (window as unknown as { __ASSET_BASE__?: string }).__ASSET_BASE__;
  if (raw && raw.length > 0) {
    return raw.endsWith('/') ? raw : `${raw}/`;
  }
  return './';
}

export function withGlbCacheBust(url: string): string {
  if (
    typeof window !== 'undefined' &&
    window.location.protocol.startsWith('http') &&
    url.toLowerCase().endsWith('.glb') &&
    typeof __ASSET_BUILD_STAMP__ === 'string' &&
    __ASSET_BUILD_STAMP__.length > 0 &&
    !url.includes('?')
  ) {
    return `${url}?b=${__ASSET_BUILD_STAMP__}`;
  }
  return url;
}

export function assetUrl(relPath: string): string {
  const clean = relPath.replace(/^\.?\//, '').replace(/^public\//, '');
  return withGlbCacheBust(`${getAssetBase()}${clean}`);
}
