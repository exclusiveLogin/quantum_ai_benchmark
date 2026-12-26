import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Vite конфиг для Quantum Neural Core (lite).
 * ВАЖНО: base './' — иначе браузер просит /assets/... от корня и получает 404,
 * когда сборка открывается из вложенного пути runs/<агент>/<модель>/<прогон>/dist/.
 */
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5173 },
  preview: { port: 5173, host: true },
  build: {
    outDir: 'dist', sourcemap: false,
    rollupOptions: { output: { manualChunks: undefined } }
  },
  json: { stringify: false }
});