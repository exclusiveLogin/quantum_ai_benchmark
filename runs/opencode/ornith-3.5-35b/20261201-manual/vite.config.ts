import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vite config for Quantum Neural Core.
// React 18 + TypeScript, Canvas API and Web Audio only (no Three.js / MUI / AntD).
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 2000,
  },
});
