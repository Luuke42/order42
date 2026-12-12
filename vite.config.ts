import { defineConfig } from 'vite';

// Relative base so the built game works on GitHub Pages, Android WebViewAssetLoader, and Tauri v2.
export default defineConfig(({ mode }) => {
  const buildVer = process.env.VITE_APP_VERSION || process.env.npm_package_version || '0.19.9';
  const buildTag = buildVer.startsWith('v') ? buildVer : `v${buildVer}`;
  const isPcBuild = mode === 'pc' || process.env.VITE_PLATFORM === 'pc';
  return {
    base: './',
    define: {
      __APP_BUILD_VERSION__: JSON.stringify(buildVer),
      __EO42_PC_BUILD__: JSON.stringify(isPcBuild),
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
