import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** Относительная база: сборка открывается из вложенного dist/, не от корня сайта. */
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
});
