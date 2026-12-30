import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Конфигурация Vite под режим lite.
 *
 * `base: './'` — критично: сборка открывается из вложенного пути
 * (runs/<песочница>/<модель>/<прогон>/dist/ и runs/<...>/ на Pages),
 * поэтому все ресурсы должны запрашиваться относительно index.html,
 * а не от корня домена. Иначе при открытии из папки прогона — 404 на assets/*.
 */
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    target: 'es2020',
    sourcemap: false,
    assetsInlineLimit: 4096,
  },
  server: { port: 5178, strictPort: false },
});
