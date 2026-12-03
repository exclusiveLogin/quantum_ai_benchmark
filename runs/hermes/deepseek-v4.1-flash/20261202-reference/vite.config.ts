import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // base './': пути к ресурсам относительные. Обязательно: сборка открывается из вложенного пути
  // (runs/<песочница>/<модель>/<прогон>/dist/ локально и runs/<...>/ на Pages). С base '/' браузер
  // просит /assets/... от корня и получает 404.
  base: './',
  plugins: [react()],
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
