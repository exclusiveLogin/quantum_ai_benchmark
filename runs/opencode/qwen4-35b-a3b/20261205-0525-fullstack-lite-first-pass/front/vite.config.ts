import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * data.json Р¶РёРІС‘С‚ РІ РєРѕСЂРЅРµ РїСЂРѕРіРѕРЅР° (С‚СЂРµР±РѕРІР°РЅРёРµ СЂРµР¶РёРјР° lite: `node tools/run.mjs
 * <РїР°РїРєР°> --mode lite --check` РёС‰РµС‚ РµРіРѕ С‚Р°Рј Р¶Рµ, РіРґРµ front/dist). РџСЂРёР»РѕР¶РµРЅРёСЋ РѕРЅ
 * РЅСѓР¶РµРЅ РїРѕ РѕС‚РЅРѕСЃРёС‚РµР»СЊРЅРѕРјСѓ РїСѓС‚Рё './data.json' СЂСЏРґРѕРј СЃРѕ СЃР±РѕСЂРєРѕР№, РїРѕСЌС‚РѕРјСѓ:
 * РЅР° СЃР±РѕСЂРєРµ РєРѕРїРёСЂСѓРµРј РІ dist, РІ dev РѕС‚РґР°РµРј middleware. РљРѕРїРёСЏ РІ dist вЂ” Р°СЂС‚РµС„Р°РєС‚
 * СЃР±РѕСЂРєРё, РЅРµ РІС‚РѕСЂРѕР№ РёСЃС‚РѕС‡РЅРёРє РґР°РЅРЅС‹С….
 */
function dataJsonPlugin(): Plugin {
  const src = path.resolve(here, '..', 'data.json');
  return {
    name: 'qnc-data-json',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url && req.url.split('?')[0] === '/data.json' && fs.existsSync(src)) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          fs.createReadStream(src).pipe(res);
          return;
        }
        next();
      });
    },
    closeBundle() {
      const out = path.resolve(here, 'dist', 'data.json');
      if (fs.existsSync(src)) fs.copyFileSync(src, out);
    },
  };
}

// РЎР±РѕСЂРєР° РѕС‚РєСЂС‹РІР°РµС‚СЃСЏ РёР· РІР»РѕР¶РµРЅРЅРѕРіРѕ РїСѓС‚Рё (runs/.../front/dist/ Рё РЅР° Pages),
// РїРѕСЌС‚РѕРјСѓ base РѕР±СЏР·Р°РЅ Р±С‹С‚СЊ РѕС‚РЅРѕСЃРёС‚РµР»СЊРЅС‹Рј вЂ” РёРЅР°С‡Рµ 404 РЅР° assets/*.
export default defineConfig({
  plugins: [react(), dataJsonPlugin()],
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});