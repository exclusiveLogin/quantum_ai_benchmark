import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base './' — сборка открывается из вложенного пути (runs/<...>/dist/ локально и на Pages),
// иначе браузер просит /assets/... от корня и получает 404.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
  },
  server: {
    port: 5178,
  },
})
