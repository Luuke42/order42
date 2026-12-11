import { defineConfig } from 'vite';

// Relative base so the built game works on GitHub Pages, Android WebViewAssetLoader, and Tauri v2.
export default defineConfig(() => {
  const buildVer = process.env.VITE_APP_VERSION || process.env.npm_package_version || '0.18.1';
  return {
    base: './',
    define: {
      __APP_BUILD_VERSION__: JSON.stringify(buildVer),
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
