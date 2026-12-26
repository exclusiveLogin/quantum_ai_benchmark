import { chromium } from 'playwright';
import fs from 'fs';

const URL = 'http://localhost:5173';
const OUT = 'acceptance/';

if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch({ headless: false }); // headed for visual verification
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();

  try {
    console.log('Navigating to', URL);
    await page.goto(URL, { waitUntil: 'networkidle' });
    await new Promise(r => setTimeout(r, 1500)); // дать анимации стартовать

    /** Выполнить интеракцию → затем сделать скриншот */
    async function step(name, action) {
      if (action) await action();
      await page.screenshot({ path: `${OUT}${name}`, fullPage: true });
      console.log(`✓ ${name}`);
    }

    // 01. Начальный экран — Neuronal Calm (сфера), все зоны видны
    await step('01_initial_neuronal-calm.png');

    // 02. Мультивыбор узлов: кликнуть NX-01, потом NX-03 — оба свечатся
    await step('02_node-selection-multiselect.png', async () => {
      const rows = await page.$$('.qnc-node-row');
      if (rows.length >= 1) await rows[0].click(); // NX-01
      await new Promise(r => setTimeout(r, 200));
      if (rows.length >= 3) await rows[2].click(); // NX-03
      await new Promise(r => setTimeout(r, 500)); // дать анимации выделения
    });

    // 03. Переключить топологию на Torus — карточка становится активной, сцена морфируется
    await step('03_topology-switch-torus.png', async () => {
      const cards = await page.$$('.qnc-topology-card');
      if (cards.length >= 2) await cards[1].click(); // Torus (index 1)
      await new Promise(r => setTimeout(r, 800));
    });

    // 04. Ползунок плотности связей на максимум — в сцене больше связей
    await step('04_slider-density-max.png', async () => {
      const sliders = await page.$$('.qnc-slider-input');
      if (sliders.length >= 2) { // второй слайдер = Плотность связей
        await page.evaluate(() => {
          const inputs = document.querySelectorAll('.qnc-slider-input');
          for (const s of Array.from(inputs)) {
            if (s.labels?.[0]?.textContent?.includes('Плотность')) { s.value = '1.0'; s.dispatchEvent(new Event('input')); }
          }
        });
      }
      await new Promise(r => setTimeout(r, 500));
    });

    // 05. Клик по центру сцены — ударная волна (пунктирное кольцо расходится)
    await step('05_click-wave-on-canvas.png', async () => {
      const canvas = await page.$('.qnc-canvas-2d');
      if (canvas) {
        const box = await canvas.boundingBox();
        if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      }
      await new Promise(r => setTimeout(r, 600)); // дать волне распространиться
    });

    // 06. Пресет Synaptic Storm — bundle-broken топология + красный акцент
    await step('06_preset-synaptic-storm.png', async () => {
      const presetBtns = await page.$$('.qnc-preset-btn');
      if (presetBtns.length >= 2) await presetBtns[1].click(); // Synaptic Storm
      await new Promise(r => setTimeout(r, 800));
    });

    // ── Проверка структуры интерфейса ──
    const zones = await page.evaluate(() => ({
      header: !!document.querySelector('.qnc-header'),
      inspector: !!document.querySelector('.qnc-inspector'),
      scene: !!document.querySelector('.qnc-scene'),
      telemetry: !!document.querySelector('.qnc-telemetry'),
      dock: !!document.querySelector('.qnc-dock'),
    }));
    console.log('UI zones:', JSON.stringify(zones, null, 2));

    const canvasInfo = await page.evaluate(() => {
      const c = document.querySelector('.qnc-canvas-2d');
      return c ? { width: c.width, height: c.height, hasContext: !!c.getContext('2d') } : null;
    });
    console.log('Canvas:', JSON.stringify(canvasInfo));

  } finally {
    await browser.close();
  }
})();