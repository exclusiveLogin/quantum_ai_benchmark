import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' — сборка обязана открываться из вложенного пути (dist внутри прогона, Pages),
// иначе браузер просит /assets/* от корня и получает 404.
export default defineConfig({
  base: './',
  plugins: [react()],
});
