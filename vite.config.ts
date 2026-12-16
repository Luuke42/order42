import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function scanAvailableFotgSfx(): string[] {
  try {
    const dir = path.resolve(__dirname, 'public/assets/fotg/sfx');
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => /\.(mp3|ogg|wav)$/i.test(f))
      .sort();
  } catch {
    return [];
  }
}

// Relative base so the built game works on GitHub Pages, Android WebViewAssetLoader, and Tauri v2.
export default defineConfig(({ mode }) => {
  const buildVer = process.env.VITE_APP_VERSION || process.env.npm_package_version || '0.23.4';
  const buildTag = buildVer.startsWith('v') ? buildVer : `v${buildVer}`;
  const isPcBuild = mode === 'pc' || process.env.VITE_PLATFORM === 'pc';
  const availableFotgSfx = scanAvailableFotgSfx();
  return {
    base: './',
    define: {
      __APP_BUILD_VERSION__: JSON.stringify(buildVer),
      __EO42_PC_BUILD__: JSON.stringify(isPcBuild),
      __AVAILABLE_FOTG_SFX__: JSON.stringify(availableFotgSfx),
    },
    plugins: [
      {
        name: 'stamp-bundle-version',
        transformIndexHtml(html) {
          return html.replace(
            /src="(\.\/assets\/game\.js)"/g,
            `src="$1?v=${encodeURIComponent(buildVer)}"`,
          );
        },
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'version.json',
            source: JSON.stringify(
              {
                name: 'Escape Order 42',
                version: buildVer,
                tag: buildTag,
                apk: 'Escape-Order-42.apk',
                bundle: 'web-bundle.zip',
                exe: 'Escape-Order-42.exe',
                pcExe: 'Escape-Order-42-PC.exe',
                setupExe: 'Escape-Order-42-Setup.exe',
              },
              null,
              2,
            ),
          });
        },
      },
    ],
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        output: {
          entryFileNames: 'assets/game.js',
          chunkFileNames: 'assets/[name].js',
          assetFileNames: 'assets/[name][extname]',
        },
      },
    },
  };
});
