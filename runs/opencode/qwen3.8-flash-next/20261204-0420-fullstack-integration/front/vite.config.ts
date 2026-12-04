import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' обязателен: сборка открывается из вложенного пути (front/dist/ и папки на Pages).
// outDir — front/dist: целевая форма прогона по doc/target-run.md («сборка → front/dist/»),
// её же читают tools/run.mjs (--mode lite), prepare (публикация) и дашборд.
// Прокси dev-сервера: /api и /health идут на локальный бек (:3020) — удобно процессами, но
// режимом стенда это не является (doc/target-run.md: режима «процессами» нет).
export default defineConfig({
  plugins: [react()],
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2020' },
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
