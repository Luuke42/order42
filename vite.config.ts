import { defineConfig } from 'vite';

// Relative base so the built game can be hosted on GitHub Pages under any repo name.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
