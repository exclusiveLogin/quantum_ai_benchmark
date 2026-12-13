import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' — сборка открывается из вложенного пути (runs/<...>/dist/) и на Pages,
// иначе браузер просит /assets/... от корня и получает 404.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
    target: 'es2020',
  },
});
