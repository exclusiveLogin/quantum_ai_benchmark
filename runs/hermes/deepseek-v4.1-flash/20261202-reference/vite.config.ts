import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

/**
 * Кладёт data.json прогона рядом со сборкой.
 *
 * Данные сцены живут ОДНИМ файлом в корне прогона и читаются в рантайме (fetch), а не вшиваются в
 * бандл: только тогда правка файла видна в интерфейсе. Сборка обязана отдать этот файл рядом с
 * index.html — иначе fetch('./data.json') из сборки не найдёт его ни локально, ни на Pages.
 */
function emitSceneData(): Plugin {
  return {
    name: 'emit-scene-data',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'data.json',
        source: readFileSync(new URL('./data.json', import.meta.url), 'utf8'),
      });
    },
  };
}

export default defineConfig({
  // base './': пути к ресурсам относительные. Обязательно: сборка открывается из вложенного пути
  // (runs/<песочница>/<модель>/<прогон>/dist/ локально и runs/<...>/ на Pages). С base '/' браузер
  // просит /assets/... от корня и получает 404.
  base: './',
  plugins: [react(), emitSceneData()],
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
