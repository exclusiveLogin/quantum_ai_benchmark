import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' обязателен: сборка открывается из вложенного пути (runs/.../dist/ и папки на Pages).
export default defineConfig({
  plugins: [react()],
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2020' },
});
