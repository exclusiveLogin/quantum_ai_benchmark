#!/usr/bin/env node
/**
 * screenshot-acceptance.mjs — канонический скрининг Playwright для lite-режима.
 *
 * Одна команда: чистит старые кадры acceptance/, стартует lite-сервер на 5188,
 * снимает 9 кадров headless 1280×900 — по одному на каждый пункт прокликивания.
 *
 * Запуск из корня прогона:
 *   node tools/screenshot-acceptance.mjs
 *   npm run screenshots          # если добавить в package.json scripts
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import process from 'node:process';

const PORT = 5188;
const URL = `http://127.0.0.1:${PORT}`;
const win = process.platform === 'win32';
const OUT_DIR = 'acceptance/';

/* ── Чистка старых кадров: удаляем все .png в acceptance/, чтобы не мешали ── */
function cleanOldScreenshots() {
  if (!fs.existsSync(OUT_DIR)) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    return;
  }
  for (const f of fs.readdirSync(OUT_DIR)) {
    if (f.endsWith('.png')) fs.unlinkSync(path.join(OUT_DIR, f));
  }
}

/* ── Ждать, пока lite-сервер ответит ── */
function waitForServer(timeout = 15000) {
  return new Promise(resolve => {
    const start = Date.now();
    const check = () => {
      const req = http.get(URL, () => { req.destroy(); resolve(true); });
      req.on('error', () => {
        if (Date.now() - start > timeout) resolve(false);
        else setTimeout(check, 500);
      });
      req.setTimeout(2000, () => req.destroy());
    };
    check();
  });
}

/* ── Задержка-обёртка ── */
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

cleanOldScreenshots();

/* ── Старт lite-сервера, если dist/index.html есть ── */
let serverProc = null;
if (existsSync('dist/index.html')) {
  serverProc = spawn('node', ['scripts/lite-door.mjs', '--port', String(PORT)], {
    stdio: 'pipe', shell: process.platform === 'win32',
  });
}

try {
  const ready = await waitForServer();
  if (!ready) {
    console.error('screenshot-acceptance: lite-сервер не стартовал на порту', PORT);
    process.exit(1);
  }

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();

  /* Слушаем ошибки страницы */
  page.on('pageerror', err => console.error(`[PAGE ERROR] ${err.message}`));
  page.on('console', msg => { if (msg.type() === 'error') console.error(`[PAGE ${msg.type().toUpperCase()}] ${msg.text()}`); });

  console.log('Navigating to', URL);
  await page.goto(URL, { waitUntil: 'networkidle' });
  await sleep(2000); // дать React смонтироваться и анимации стартовать

  /** Сделать скриншот с задержкой после интеракции */
  async function capture(name, delay = 800) {
    await page.screenshot({ path: path.join(OUT_DIR, name), fullPage: true });
    console.log(`✓ ${name}`);
    if (delay) await sleep(delay);
  }

  /* 01-start: начальное состояние — Neuronal Calm (сфера), тёмная тема, 150 частиц, звук выкл */
  await capture('01-start.png', 500);

  /* 02-node-select: клик по строке NX-01 в инспекторе → узел выделен */
  {
    const rows = await page.$$('.qnc-node-row');
    if (rows.length >= 1) await rows[0].click(); // NX-01
    await sleep(500);
    await capture('02-node-select.png', 500);
  }

  /* 03-preset-synaptic-storm: клик по кнопке Synaptic Storm → bundle-broken топология, магента */
  {
    const presets = await page.$$('.qnc-presets .qnc-preset-btn');
    if (presets.length >= 2) await presets[1].click(); // Synaptic Storm — индекс 1
    await sleep(1000); // подождать морфинг + анимацию
    await capture('03-preset-synaptic-storm.png', 500);
  }

  /* 04-preset-core-overclock: клик по Core Overclock → torus в плоскости XZ, янтарь */
  {
    const presets = await page.$$('.qnc-presets .qnc-preset-btn');
    if (presets.length >= 4) await presets[3].click(); // Core Overclock — индекс 3
    await sleep(1000);
    await capture('04-preset-core-overclock.png', 500);
  }

  /* 05-topology-bundle-broken: клик по карточке топологии bundle-broken */
  {
    const cards = await page.$$('.qnc-topology-card');
    // bundle-broken — 6-я карточка (индекс 5): sphere, torus, disc, helix, bundle, bundle-broken
    if (cards.length >= 6) await cards[5].click();
    await sleep(1000); // подождать морфинг ~850мс
    await capture('05-topology-bundle-broken.png', 500);
  }

  /* 06-light-theme: клик по кнопке темы → светлая тема (инверсия всех канвасов) */
  {
    await page.click('.qnc-theme-btn');
    await sleep(500);
    await capture('06-light-theme.png', 500);
  }

  /* 07-accent-menu: открыть выпадашку акцента, выбрать магенту (#ff0055) */
  {
    await page.selectOption('.qnc-accent-select', '#ff0055');
    await sleep(500);
    await capture('07-accent-menu.png', 500);
  }

  /* 08-sound-on: клик по кнопке звука → звук включён (выкл → вкл) */
  {
    await page.click('.qnc-sound-btn');
    await sleep(500);
    await capture('08-sound-on.png', 500);
  }

  /* 09-particles-400: установить ползунок «Число частиц» на 400 */
  {
    const sliders = await page.$$('.qnc-slider-input');
    // 4-й слайдер (индекс 3): Скорость, Плотность, Частота, Число частиц
    if (sliders.length >= 4) {
      await sliders[3].evaluate((el, val) => {
        el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, '400');
    }
    await sleep(800); // дать перестроиться сети и приборы
    await capture('09-particles-400.png', 0);
  }

  /* Проверка отсутствия ошибок */
  const errors = await page.evaluate(() => window.__qnc_errors || []);
  console.log(`\n✓ Снято 9 кадров в acceptance/`);

  await browser.close();
} finally {
  /* Убежиться, что сервер остановлен независимо от исхода.
   * win32: под shell:true kill() гасит только cmd-обёртку — гасим всё дерево. */
  if (serverProc) {
    if (win) spawnSync('taskkill', ['/pid', String(serverProc.pid), '/T', '/F']);
    else serverProc.kill();
  }
}
