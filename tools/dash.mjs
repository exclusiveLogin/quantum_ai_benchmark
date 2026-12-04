#!/usr/bin/env node
// Сборка дашборда: страница становится самодостаточной — zod и схема отчётов вшиваются в один файл.
//
// Зачем: раньше браузер тянул zod из `../node_modules/zod/index.js` по importmap, а схему — из
// `../schema/reports.mjs`. Из-за этого площадка везла с собой кусок `node_modules`, а workflow копировал
// его вручную. Сборка убирает эти приседания: один файл, ноль node_modules на сайте.
//
// Запуск: node tools/dash.mjs   (npm run bundle)
import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(ROOT, 'dashboard', 'app.js');
const outfile = path.join(ROOT, 'dashboard', 'app.bundle.js');

if (!fs.existsSync(entry)) {
  console.error('нет dashboard/app.js — собирать нечего');
  process.exit(2);
}

await esbuild.build({
  entryPoints: [entry],
  outfile,
  bundle: true,                 // zod и схема вшиваются: браузер ничего не дотягивает
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],            // app.js использует top-level await
  minify: true,                 // площадка везёт один файл — пусть он будет не раздутым
  keepNames: true,              // имена классов (ProjectReport, ZodError) остаются: их видно в проверках
  legalComments: 'none',
  logLevel: 'warning',
});

const kb = (fs.statSync(outfile).size / 1024).toFixed(1);
console.log(`дашборд собран: dashboard/app.bundle.js (${kb} КБ, zod и схема внутри)`);
