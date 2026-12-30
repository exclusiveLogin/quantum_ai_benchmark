import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** Относительные ресурсы обязательны: сборка открывается из вложенного пути Pages. */
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5178, strictPort: false },
  preview: { host: '127.0.0.1', port: 5178, strictPort: false },
  build: {
    target: 'es2022',
    sourcemap: true,
    reportCompressedSize: false,
  },
});
