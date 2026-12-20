import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Сборка открывается из вложенного пути (runs/<...>/dist/ локально и на Pages),
 * поэтому base './' — все ссылки на ассеты относительные.
 */
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false, chunkSizeWarningLimit: 800 },
});
