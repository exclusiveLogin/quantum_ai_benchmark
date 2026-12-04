import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' обязателен: сборка открывается из вложенного пути (runs/.../dist/ и папки на Pages).
// outDir '../dist': артефакт статики — в корне папки прогона (требование tools/run.mjs и дашборда).
// Прокси dev-сервера: /api и /health идут на локальный бек (fullstack-режим процессами, G2).
export default defineConfig({
  plugins: [react()],
  base: './',
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2020' },
  server: {
    host: '127.0.0.1', // иначе на Windows localhost может сесть на ::1, а прокси/приёмка стучатся в IPv4
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3020', changeOrigin: false },
      '/health': { target: 'http://127.0.0.1:3020', changeOrigin: false },
    },
  },
});
