import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * base: './' — обязательное условие ТЗ: сборка открывается из вложенного пути
 * (runs/<...>/dist/ локально и на Pages), поэтому все пути к ресурсам относительные.
 * Иначе браузер просит /assets/... от корня и получает 404.
 */
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
