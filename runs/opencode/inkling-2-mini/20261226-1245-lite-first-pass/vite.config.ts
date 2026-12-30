import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' — сборка открывается из вложенного пути (runs/<...>/dist/),
// без него браузер просит /assets/... от корня и получает 404.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0,
  },
});
