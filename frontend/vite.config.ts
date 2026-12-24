import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' keeps every asset path relative, so the built app works from any
// folder or static host (GitHub Pages, an artifact page, a file server).
export default defineConfig({
  base: './',
  plugins: [react()],
  // onnxruntime-web finds its .wasm file next to its own script. Vite's dev server pre-bundles
  // dependencies into node_modules/.vite, where that file does not exist, so `npm run dev` served
  // the app's index.html in its place and the AI detector could not start. Leaving the package out of
  // pre-bundling keeps the file where it expects it. Production builds were never affected.
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  build: { target: 'es2020', chunkSizeWarningLimit: 800 },
});
