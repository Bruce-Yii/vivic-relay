import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Only used when you want to iterate on the panel outside Forge (`npm run dev:ui`).
 * `forge deploy` bundles src/frontend/index.jsx itself, so this file is not part of
 * the deployed artifact.
 */
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'work/ui-preview',
    emptyOutDir: true,
  },
});
