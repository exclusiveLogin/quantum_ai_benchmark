import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Vite-конфиг прогона. `base: './'` — открытие из вложенного пути
 * `runs/<...>/dist/` (и на Pages) без 404 на `assets/*`.
 */
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
  },
});
