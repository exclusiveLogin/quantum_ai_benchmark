import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base: './' обязателен: сборка открывается из вложенного пути
// (runs/<песочница>/<модель>/<прогон>/dist/ и так же на Pages), абсолютные /assets/... дают 404.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
  },
  server: {
    port: 5173,
  },
});
