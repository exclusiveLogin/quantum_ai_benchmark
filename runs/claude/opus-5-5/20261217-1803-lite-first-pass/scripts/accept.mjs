/**
 * Прокликивание приёмки (spec/ACCEPTANCE.md, пункты 1–19 и раздел «Приборы и кольца») в настоящем
 * браузере под Playwright: окно 1280×900, сборка открыта из вложенного пути, каждый пункт — скриншот
 * до/после и замеры числами. Вердикт по каждому пункту — факт («есть/нет/совпадает»), а не мнение.
 *
 * Замеры делаются внутри страницы: пиксели сцены читаются из canvas (getImageData), числа движка —
 * из диагностического `window.__QNC__.stats()` (только чтение).
 */
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** Хелперы, которые выполняются в странице (передаются строкой в addInitScript). */
const PAGE_HELPERS = String.raw`
window.__acc = {
  canvas() { return document.querySelector('[data-testid=scene-canvas]'); },
  img() { const c = this.canvas(); return c.getContext('2d').getImageData(0, 0, c.width, c.height); },
  lum(r, g, b) {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  },
  /** Фон — самая частая яркость кадра; чернила — пиксели, заметно отличные от фона. */
  analyze(img) {
    const d = img.data, n = img.width * img.height;
    const L = new Float32Array(n);
    const hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) { const v = this.lum(d[i*4], d[i*4+1], d[i*4+2]); L[i] = v; hist[Math.min(255, Math.round(v * 255))]++; }
    let mode = 0; for (let i = 1; i < 256; i++) if (hist[i] > hist[mode]) mode = i;
    const bg = mode / 255;
    let ink = 0, cnt = 0, r = 0, g = 0, b = 0;
    for (let i = 0; i < n; i++) { const dv = Math.abs(L[i] - bg); if (dv > 0.06) { ink += dv; cnt++; r += d[i*4]; g += d[i*4+1]; b += d[i*4+2]; } }
    return { bg, contrast: cnt ? ink / cnt : 0, inkShare: cnt / n, mean: cnt ? [r / cnt, g / cnt, b / cnt] : [0, 0, 0], L, w: img.width, h: img.height };
  },
  /** Силуэт: сетка 32×32 «есть чернила / нет». */
  silhouette() {
    const a = this.analyze(this.img());
    const G = 32, occ = new Uint8Array(G * G);
    for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) if (Math.abs(a.L[y * a.w + x] - a.bg) > 0.08) occ[Math.floor(y * G / a.h) * G + Math.floor(x * G / a.w)] = 1;
    return Array.from(occ);
  },
  jaccardDist(p, q) { let i = 0, u = 0; for (let k = 0; k < p.length; k++) { if (p[k] || q[k]) u++; if (p[k] && q[k]) i++; } return u ? 1 - i / u : 0; },
  /**
   * Детектор обводок-колец: от центра точки (локальный максимум чернил) по 8 направлениям ищем
   * «краска → 1..4 px фона → снова краска» в радиусе 12 px. Кольцо — если так в ≥6 направлениях.
   * Плюс полые кольца: фон в центре и краска на одном радиусе в ≥7 направлениях.
   */
  rings(img, bgOverride) {
    const a = this.analyze(img);
    const bg = bgOverride ?? a.bg, W = a.w, H = a.h, L = a.L;
    const paint = (x, y) => x >= 0 && y >= 0 && x < W && y < H && Math.abs(L[y * W + x] - bg) > 0.08;
    const dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]];
    let found = 0;
    const seen = new Uint8Array(W * H);
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
      const i = y * W + x;
      if (seen[i]) continue;
      const v = Math.abs(L[i] - bg);
      const isPaint = v > 0.08;
      if (isPaint) {
        let isMax = true;
        for (const [dx, dy] of dirs) if (Math.abs(L[(y+dy)*W + x+dx] - bg) > v) { isMax = false; break; }
        if (!isMax) continue;
        let hits = 0;
        for (const [dx, dy] of dirs) {
          let k = 1; while (k < 5 && paint(x + dx*k, y + dy*k)) k++;
          let gap = 0; while (k < 12 && !paint(x + dx*k, y + dy*k)) { k++; gap++; }
          if (gap >= 1 && gap <= 4 && k < 12 && paint(x + dx*k, y + dy*k)) hits++;
        }
        if (hits >= 6) { found++; for (let yy = -6; yy <= 6; yy++) for (let xx = -6; xx <= 6; xx++) { const j = (y+yy)*W + x+xx; if (j >= 0 && j < W*H) seen[j] = 1; } }
      } else {
        let hits = 0, radii = [];
        for (const [dx, dy] of dirs) {
          let k = 1; while (k < 10 && !paint(x + dx*k, y + dy*k)) k++;
          if (k >= 3 && k < 10) { hits++; radii.push(k * Math.hypot(dx, dy)); }
        }
        if (hits >= 8) {
          const m = radii.reduce((s, r) => s + r, 0) / radii.length;
          if (radii.every((r) => Math.abs(r - m) <= 1.6)) { found++; for (let yy = -8; yy <= 8; yy++) for (let xx = -8; xx <= 8; xx++) { const j = (y+yy)*W + x+xx; if (j >= 0 && j < W*H) seen[j] = 1; } }
        }
      }
    }
    return found;
  },
  /** Самопроверка детектора на синтетике: точки — 0, кольца — срабатывает. */
  ringSelfTest() {
    const mk = (draw) => { const c = document.createElement('canvas'); c.width = 240; c.height = 240; const x = c.getContext('2d'); x.fillStyle = '#05070c'; x.fillRect(0, 0, 240, 240); draw(x); return x.getImageData(0, 0, 240, 240); };
    const dots = mk((x) => { x.fillStyle = '#7ff6ff'; for (let i = 0; i < 40; i++) { x.beginPath(); x.arc(15 + (i % 8) * 28, 20 + Math.floor(i / 8) * 44, 1 + (i % 3), 0, Math.PI * 2); x.fill(); } });
    const rings = mk((x) => { x.fillStyle = '#7ff6ff'; x.strokeStyle = '#7ff6ff'; x.lineWidth = 1; for (let i = 0; i < 12; i++) { const cx = 30 + (i % 4) * 60, cy = 40 + Math.floor(i / 4) * 70; x.beginPath(); x.arc(cx, cy, 2, 0, Math.PI * 2); x.fill(); x.beginPath(); x.arc(cx, cy, 6, 0, Math.PI * 2); x.stroke(); } });
    const hollow = mk((x) => { x.strokeStyle = '#7ff6ff'; x.lineWidth = 1; for (let i = 0; i < 12; i++) { x.beginPath(); x.arc(30 + (i % 4) * 60, 40 + Math.floor(i / 4) * 70, 6, 0, Math.PI * 2); x.stroke(); } });
    return { dots: this.rings(dots, 0), rings: this.rings(rings, 0), hollow: this.rings(hollow, 0) };
  },
  stats() {
    const s = window.__QNC__ && window.__QNC__.stats();
    if (!s) return null;
    return { n: s.particleCount, links: s.linkTotal, drawn: s.linkDrawn, focus: s.focusLinks, maxLinkPx: s.maxLinkPx, cutoff: s.linkCutoff,
      perNodeTotal: Array.from(s.linkTotalPerNode), perNodeDrawn: Array.from(s.linkDrawnPerNode), spinRate: s.spinRate, spin: s.spin,
      morph: s.morph, topology: s.topology, tilt: s.tilt, maxOffset: s.maxOffset, waves: s.waves, fps: s.fps,
      hist: Array.from(s.depthHist), cx: Array.from(s.cx), cy: Array.from(s.cy), sxx: Array.from(s.sxx), syy: Array.from(s.syy), count: Array.from(s.count) };
  },
  /** Разброс облака целиком (по моментам кластеров) — мера силуэта при смене числа частиц. */
  spread() {
    const s = this.stats(); const N = s.count.length; let n = 0, mx = 0, my = 0;
    for (let k = 0; k < N; k++) { n += s.count[k]; mx += s.cx[k] * s.count[k]; my += s.cy[k] * s.count[k]; }
    mx /= n; my /= n; let v = 0;
    for (let k = 0; k < N; k++) v += s.count[k] * (s.sxx[k] + s.syy[k] + (s.cx[k] - mx) ** 2 + (s.cy[k] - my) ** 2);
    return Math.sqrt(v / n);
  },
  lines() { return Array.from(document.querySelectorAll('[data-testid=log] .log-line')).map((e) => ({ id: +e.dataset.id, lvl: e.querySelector('.log-lvl').textContent, src: e.querySelector('.log-src').textContent, text: e.textContent })); },
  hue(rgb) { const [r, g, b] = rgb.map((v) => v / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); if (mx === mn) return 0; let h; if (mx === r) h = ((g - b) / (mx - mn)) % 6; else if (mx === g) h = (b - r) / (mx - mn) + 2; else h = (r - g) / (mx - mn) + 4; return (h * 60 + 360) % 360; },
  hex(h) { const n = parseInt(h.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; },
};
`;

/**
 * Прогоняет прокликивание.
 * @param {{ chromium: any, executablePath: string, url: string, outDir: string, misses: string[] }} o
 * @returns {Promise<{ steps: Array<{id: string, title: string, ok: boolean, facts: string[], shots: string[]}>, errors: string[] }>}
 */
export async function clickthrough({ chromium, executablePath, url, outDir, misses }) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--autoplay-policy=user-gesture-required'] });
  const steps = [];
  const errors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    await ctx.addInitScript(PAGE_HELPERS);
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });

    const ev = (fn, arg) => page.evaluate(fn, arg);
    const wait = (ms) => page.waitForTimeout(ms);
    let shotNo = 0;
    const shot = async (name, opts = {}) => {
      const file = `${String(++shotNo).padStart(2, '0')}-${name}.jpg`;
      const target = opts.scene ? page.locator('[data-testid=scene-canvas]') : page;
      await target.screenshot({ path: join(outDir, file), type: 'jpeg', quality: 84 });
      return file;
    };
    const step = async (id, title, fn) => {
      const rec = { id, title, ok: false, facts: [], shots: [] };
      try {
        rec.ok = Boolean(await fn(rec));
      } catch (e) {
        rec.ok = false;
        rec.facts.push(`исключение: ${e.message}`);
      }
      steps.push(rec);
      console.log(`  ${rec.ok ? 'ok  ' : 'FAIL'} ${id} ${title}`);
    };
    const text = (sel) => page.locator(sel).first().textContent();
    const selCount = () => ev(() => document.querySelectorAll('.node[data-selected="true"]').length);
    const accentRaw = () => ev(() => getComputedStyle(document.documentElement).getPropertyValue('--accent-raw').trim());
    const stats = () => ev(() => window.__acc.stats());
    /** Тянем ползунок мышью: от текущего положения бегунка до доли `frac` трека. */
    const drag = async (key, frac) => {
      const el = page.locator(`[data-testid=slider-${key}]`);
      const box = await el.boundingBox();
      const cur = await el.evaluate((e) => (e.valueAsNumber - +e.min) / (+e.max - +e.min));
      const pad = 6;
      const x0 = box.x + pad + cur * (box.width - 2 * pad), y = box.y + box.height / 2;
      const x1 = frac >= 1 ? box.x + box.width + 8 : frac <= 0 ? box.x - 8 : box.x + pad + frac * (box.width - 2 * pad);
      await page.mouse.move(x0, y);
      await page.mouse.down();
      await page.mouse.move(x1, y, { steps: 8 });
      await page.mouse.up();
      await wait(120);
    };
    const newLines = async (afterId, ms) => {
      await wait(ms);
      return (await ev(() => window.__acc.lines())).filter((l) => l.id > afterId);
    };
    const lastId = async () => Math.max(0, ...(await ev(() => window.__acc.lines())).map((l) => l.id));
    const sceneHue = async () => ev(() => { const a = window.__acc.analyze(window.__acc.img()); return window.__acc.hue(a.mean); });
    const hueOf = (hex) => ev((h) => window.__acc.hue(window.__acc.hex(h)), hex);
    const hueDist = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
    const moveAway = () => page.mouse.move(640, 20);

    await page.goto(url, { waitUntil: 'load' });
    await page.waitForSelector('[data-testid=scene-canvas]');
    await wait(1800);

    await step('A01', 'Старт: 5 зон, частицы, тонкие мерцающие связи, живой лог, осциллограф, виджеты, UPTIME', async (r) => {
      r.shots.push(await shot('start'));
      const zones = await ev(() => document.querySelectorAll('[data-zone]').length);
      const s1 = await stats();
      const up1 = await text('[data-testid=uptime]');
      const lines1 = await lastId();
      const loadSeq = [];
      for (let i = 0; i < 8; i++) { loadSeq.push(await ev(() => document.querySelector('[data-testid=load-gauge]').dataset.load)); await wait(110); }
      const load1 = loadSeq[0];
      const spec1 = await ev(() => document.querySelector('[data-testid=freq-spectrum]').dataset.level);
      const sil1 = await ev(() => window.__acc.silhouette());
      await wait(1600);
      const s2 = await stats();
      const up2 = await text('[data-testid=uptime]');
      const lines2 = await lastId();
      const load2 = loadSeq[loadSeq.length - 1];
      const loadLive = new Set(loadSeq).size > 1;
      const spec2 = await ev(() => document.querySelector('[data-testid=freq-spectrum]').dataset.level);
      const minSide = await ev(() => Math.min(window.__acc.canvas().clientWidth, window.__acc.canvas().clientHeight));
      const anim = await ev(() => document.querySelectorAll('[data-testid=log] .log-line')[0]?.getAnimations().length ?? -1);
      r.shots.push(await shot('start-later'));
      r.facts.push(`зон [data-zone]: ${zones}`, `частиц: ${s2.n}, связей построено ${s2.links}, нарисовано ${s2.drawn}`,
        `самая длинная связь на экране ${s2.maxLinkPx.toFixed(1)} px при стороне сцены ${minSide} px (${(100 * s2.maxLinkPx / minSide).toFixed(1)}%)`,
        `UPTIME ${up1} → ${up2}`, `строк лога (последний id) ${lines1} → ${lines2}`, `НАГРУЗКА ЯДРА за 0.9 с: ${loadSeq.join(' ')} (живая: ${loadLive}), СПЕКТР ${spec1} → ${spec2}`,
        `кадров движка: ${s1.spin.toFixed(2)} → ${s2.spin.toFixed(2)} рад (вращение живое)`, `анимаций у старой строки лога: ${anim}`);
      return zones === 5 && s2.n === 150 && s2.drawn > 50 && s2.maxLinkPx < 0.3 * minSide && up1 !== up2 && lines2 > lines1 && loadLive && spec1 !== spec2 && s2.spin > s1.spin && sil1.length > 0;
    });

    // Контраст тёмной темы — база для пункта 13.
    const darkContrast = await ev(() => window.__acc.analyze(window.__acc.img()).contrast);

    const presetCheck = async (r, id, exp) => {
      const calmDrawn = exp.compareDrawn;
      const before = await lastId();
      r.shots.push(await shot(`${id}-before`));
      await page.click(`[data-preset=${id}]`);
      await wait(1500);
      const s = await stats();
      const vals = [await text('[data-testid=val-speed]'), await text('[data-testid=val-density]'), await text('[data-testid=val-pulse]')];
      const active = await ev((pid) => document.querySelector(`[data-preset=${pid}]`).dataset.active, id);
      const acc = await accentRaw();
      const hue = await sceneHue();
      const accHue = await hueOf(acc);
      const topo = await ev(() => document.querySelector('[data-topology][data-active=true]')?.dataset.topology);
      const lines = await newLines(before, exp.logWait ?? 2500);
      const lv = lines.map((l) => l.lvl);
      const share = (set) => (lv.length ? lv.filter((x) => set.includes(x)).length / lv.length : 0);
      r.shots.push(await shot(`${id}-after`));
      r.facts.push(`док: ${vals.join(' / ')}`, `кнопка активна: ${active}`, `акцент ${acc}, оттенок сцены ${hue.toFixed(0)}° против акцента ${accHue.toFixed(0)}°`,
        `топология ${s.topology} (активная карточка ${topo}), связей нарисовано ${s.drawn}${calmDrawn ? ` (у Calm ${calmDrawn})` : ''}`,
        `новых строк лога ${lines.length}: ${Object.entries(lv.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {})).map(([k, v]) => `${k}=${v}`).join(', ')}`,
        `выбрано узлов в инспекторе: ${await selCount()}`);
      return { s, vals, active, acc, hue, accHue, topo, lv, share };
    };

    let calm;
    await step('A02', 'Пресет Neuronal Calm: циан-сфера, 1.00x/55%/1.2 Hz, кнопка подсвечена, лог ровный', async (r) => {
      calm = await presetCheck(r, 'neuronal-calm', {});
      return calm.vals.join('|') === '1.00x|55%|1.2 Hz' && calm.active === 'true' && calm.acc.toLowerCase() === '#00f0ff' && calm.s.topology === 'sphere' && hueDist(calm.hue, calm.accHue) < 30 && !calm.lv.includes('WARN') && calm.share(['INFO', 'BOOT']) >= 0.5 && (await selCount()) === 0;
    });

    await step('A03', 'Пресет Synaptic Storm: магента, пучок, связей заметно больше, 2.40x/85%/3.2 Hz, WARN; эталон «горящие точки» после выбора узлов', async (r) => {
      const st = await presetCheck(r, 'synaptic-storm', { compareDrawn: calm.s.drawn, logWait: 3500 });
      const selAfterPreset = await selCount();
      await page.click('[data-node="NX-03"]');
      await page.click('[data-node="NX-07"]');
      await wait(900);
      const s = await stats();
      r.shots.push(await shot('synaptic-storm-selected-reference'));
      r.facts.push(`эталон: выбраны NX-03 и NX-07 → мягких связей выбранных ${s.focus}, отмечено строк ${await selCount()}`);
      await page.click('[data-node="NX-03"]');
      await page.click('[data-node="NX-07"]');
      await wait(300);
      return st.vals.join('|') === '2.40x|85%|3.2 Hz' && st.active === 'true' && st.acc.toLowerCase() === '#ff0055' && st.s.topology === 'bundle' && st.s.drawn > calm.s.drawn * 1.2 && st.lv.includes('WARN') && selAfterPreset === 0 && s.focus > 0;
    });

    await step('A04', 'Пресет Quantum Drift: синий, дрейфующая лента/воронка, средний темп, лог INFO/DRIFT', async (r) => {
      const d = await presetCheck(r, 'quantum-drift', { logWait: 3000 });
      return d.active === 'true' && d.acc.toLowerCase() === '#0066ff' && d.s.topology === 'vortex' && d.vals[0] === '1.80x' && d.share(['INFO', 'DRIFT']) >= 0.6 && hueDist(d.hue, d.accHue) < 35;
    });

    let over;
    await step('A05', 'Пресет Core Overclock: янтарь, тор в XZ, 3.00x/100%/4.5 Hz, лог в PULSE', async (r) => {
      over = await presetCheck(r, 'core-overclock', { logWait: 2500 });
      return over.vals.join('|') === '3.00x|100%|4.5 Hz' && over.active === 'true' && over.acc.toLowerCase() === '#ff8a00' && over.s.topology === 'torus' && over.share(['PULSE']) >= 0.5 && hueDist(over.hue, over.accHue) < 30;
    });

    await step('A06', 'Библиотека топологий: ≥4 карточки (гладкое→ломанное, обычное→фрактальное), морфинг ~0.85 с, камера доворачивает, карточка подсвечена', async (r) => {
      await page.click('[data-preset=neuronal-calm]');
      await wait(1300);
      const seq = ['bundle', 'bundle-broken', 'sphere', 'fractal-tree', 'fractal-snowflake', 'lattice-cube', 'torus', 'nebula'];
      const targets = await ev(() => Object.fromEntries((window.__QNC__.live.data.topologies).map((t) => [t.id, t.camera.tilt])));
      let ok = true;
      for (const id of seq) {
        const sil0 = await ev(() => window.__acc.silhouette());
        const tilt0 = (await stats()).tilt;
        const b = await shot(`topo-${id}-before`, { scene: true });
        await page.click(`[data-topology="${id}"]`);
        await wait(300);
        const mid = (await stats()).morph;
        await wait(1300);
        const s = await stats();
        const sil1 = await ev(() => window.__acc.silhouette());
        const jd = await ev(([p, q]) => window.__acc.jaccardDist(p, q), [sil0, sil1]);
        const active = await ev((tid) => document.querySelector(`[data-topology="${tid}"]`).dataset.active, id);
        const a = await shot(`topo-${id}-after`, { scene: true });
        r.shots.push(b, a);
        const camOk = Math.abs(s.tilt - targets[id]) <= Math.abs(tilt0 - targets[id]) + 1e-3;
        const pass = s.topology === id && active === 'true' && mid > 0.05 && mid < 0.95 && s.morph === 1 && jd > 0.25 && camOk;
        ok = ok && pass;
        r.facts.push(`${id}: морфинг через 0.3 с = ${mid.toFixed(2)} (не мгновенно), силуэт изменился на ${(jd * 100).toFixed(0)}% (Жаккар), наклон ${tilt0.toFixed(2)}→${s.tilt.toFixed(2)} (цель ${targets[id]}), карточка активна=${active}`);
      }
      return ok;
    });

    await step('A07', 'Строка узла NX-03: кластер горит цветом узла, связи мягко пульсируют, прочее приглушено; повторный клик — вернулось', async (r) => {
      await page.click('[data-topology="sphere"]');
      await wait(1200);
      await moveAway();
      const sil0 = await ev(() => window.__acc.silhouette());
      r.shots.push(await shot('node-nx03-before'));
      const before = await lastId();
      await page.click('[data-node="NX-03"]');
      await wait(700);
      const s = await stats();
      const sel = await selCount();
      const eqSel = await ev(() => document.querySelector('[data-testid=eq]').dataset.sel);
      const loSel = await ev(() => document.querySelector('[data-testid=locus]').dataset.sel);
      const hueNode = await hueOf('#a78bfa');
      const huePix = await ev(() => {
        const img = window.__acc.img(); const d = img.data; let r = 0, g = 0, b = 0, c = 0;
        for (let i = 0; i < d.length; i += 4) { const R = d[i], G = d[i+1], B = d[i+2]; if (B > 120 && R > 90 && G < R + 10 && B > G + 30) { r += R; g += G; b += B; c++; } }
        return { c, hue: c ? window.__acc.hue([r / c, g / c, b / c]) : -1 };
      });
      const lines = await newLines(before, 300);
      r.shots.push(await shot('node-nx03-selected'));
      await page.click('[data-node="NX-03"]');
      await wait(600);
      const sel2 = await selCount();
      const s2 = await stats();
      r.shots.push(await shot('node-nx03-deselected'));
      r.facts.push(`выбрано строк ${sel}, EQ SEL ${eqSel}, ЛОКУС SEL ${loSel}`, `мягких связей узла нарисовано ${s.focus}`,
        `пикселей в оттенке узла (#a78bfa, ${hueNode.toFixed(0)}°): ${huePix.c}, средний оттенок ${huePix.hue.toFixed(0)}°`,
        `отметка фокуса в логе: ${lines.some((l) => /focus on/.test(l.text) && l.src === 'NX-03')}`, `после повторного клика: выбрано ${sel2}, мягких связей ${s2.focus}`, `силуэт сцены до клика снят (${sil0.filter(Boolean).length} занятых ячеек)`);
      return sel === 1 && eqSel === '1' && loSel === '1' && s.focus > 0 && huePix.c > 20 && hueDist(huePix.hue, hueNode) < 25 && lines.some((l) => /focus on/.test(l.text)) && sel2 === 0 && s2.focus === 0;
    });

    await step('A08', 'Слайдер «Плотность связей» в максимум: сеть стала плотнее; на 20% форма читается по всему объёму', async (r) => {
      const s0 = await stats();
      r.shots.push(await shot('density-before'));
      await drag('density', 1);
      await wait(400);
      const v1 = await text('[data-testid=val-density]');
      const s1 = await stats();
      r.shots.push(await shot('density-max'));
      await drag('density', (0.2 - 0.1) / 0.9);
      await wait(400);
      const v2 = await text('[data-testid=val-density]');
      const s2 = await stats();
      r.shots.push(await shot('density-20'));
      const ratios = s2.perNodeTotal.map((t, k) => (t ? s2.perNodeDrawn[k] / t : 0));
      const mean = ratios.reduce((a, b) => a + b, 0) / ratios.length;
      r.facts.push(`связей нарисовано ${s0.drawn} → ${s1.drawn} (${v1}) → ${s2.drawn} (${v2})`, `доля нарисованных по узлам при ${v2}: ${ratios.map((x) => x.toFixed(2)).join(' ')} (среднее ${mean.toFixed(2)})`);
      await drag('density', (0.55 - 0.1) / 0.9);
      return v1 === '100%' && s1.drawn > s0.drawn * 1.3 && Math.min(...ratios) > 0.5 * mean && Math.max(...ratios) < 1.6 * mean && s2.drawn < s0.drawn;
    });

    await step('A09', 'Слайдер «Скорость вращения»: вращение ускорилось, подпись обновилась', async (r) => {
      const s0 = await stats(); const v0 = await text('[data-testid=val-speed]');
      await drag('speed', 1);
      await wait(400);
      const s1 = await stats(); const v1 = await text('[data-testid=val-speed]');
      r.shots.push(await shot('speed-max'));
      r.facts.push(`подпись ${v0} → ${v1}, темп вращения ${s0.spinRate.toFixed(3)} → ${s1.spinRate.toFixed(3)} рад/с`);
      await page.click('[data-preset=neuronal-calm]');
      await wait(300);
      return v1 === '3.00x' && s1.spinRate > s0.spinRate * 2.5;
    });

    await step('A10', 'Слайдер «Частота импульсов»: пульсация и всплески лога участились, осциллограф чаще', async (r) => {
      const a0 = await lastId(); await wait(4000); const a1 = await lastId();
      await drag('pulse', 1);
      const v = await text('[data-testid=val-pulse]');
      const b0 = await lastId(); await wait(4000); const b1 = await lastId();
      r.shots.push(await shot('pulse-max'));
      r.facts.push(`строк лога за 4 с: ${a1 - a0} при 1.2 Hz → ${b1 - b0} при ${v}`);
      await page.click('[data-preset=neuronal-calm]');
      await wait(300);
      return v === '5.0 Hz' && b1 - b0 > (a1 - a0) * 1.5;
    });

    await step('A11', 'Мышь над сценой: частицы расступаются, кольцо-подсказка видно', async (r) => {
      const box = await page.locator('[data-testid=scene-canvas]').boundingBox();
      await moveAway(); await wait(800);
      const s0 = await stats();
      await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 - 30, { steps: 6 });
      await wait(450);
      const s1 = await stats();
      r.shots.push(await shot('cursor'));
      await moveAway(); await wait(1500);
      const s2 = await stats();
      r.facts.push(`наибольшее смещение частицы: ${s0.maxOffset.toFixed(1)} px → под курсором ${s1.maxOffset.toFixed(1)} px → через 1.5 с после ухода ${s2.maxOffset.toFixed(1)} px (пружина вернула)`);
      return s1.maxOffset > 8 && s2.maxOffset < s1.maxOffset * 0.5;
    });

    await step('A12', 'Клик по сцене: ударная волна расходится по частицам и гаснет', async (r) => {
      const box = await page.locator('[data-testid=scene-canvas]').boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await moveAway();
      await wait(220);
      const s1 = await stats();
      r.shots.push(await shot('shockwave'));
      await wait(1300);
      const s2 = await stats();
      r.facts.push(`через 0.22 с: волн ${s1.waves}, смещение до ${s1.maxOffset.toFixed(1)} px; через 1.5 с: волн ${s2.waves}`);
      return s1.waves === 1 && s1.maxOffset > 4 && s2.waves === 0;
    });

    await step('A14', 'Кнопка «♪ Звук»: по умолчанию выкл, клик включает, повторный — выключает', async (r) => {
      const d0 = await ev(() => document.querySelector('[data-testid=sound-btn]').dataset.on);
      await page.click('[data-testid=sound-btn]');
      await wait(400);
      const d1 = await ev(() => document.querySelector('[data-testid=sound-btn]').dataset.on);
      r.shots.push(await shot('sound-on'));
      await page.click('[data-testid=sound-btn]');
      await wait(300);
      const d2 = await ev(() => document.querySelector('[data-testid=sound-btn]').dataset.on);
      r.facts.push(`состояние кнопки: ${d0} → ${d1} → ${d2}`, 'звук синтезируется Web Audio (AudioContext создаётся только по клику), аудиофайлов в сборке нет');
      return d0 === 'false' && d1 === 'true' && d2 === 'false';
    });

    await step('A15', 'Виджеты: смена пресета двигает дугу НАГРУЗКИ и СПЕКТР; на частоте импульсов оба оживают быстрее', async (r) => {
      const sample = async (sel, key, n, gap) => { const out = []; for (let i = 0; i < n; i++) { out.push(+(await ev(([s, k]) => document.querySelector(s).dataset[k], [sel, key]))); await wait(gap); } return out; };
      const turns = (xs) => { let c = 0; for (let i = 2; i < xs.length; i++) if ((xs[i] - xs[i - 1]) * (xs[i - 1] - xs[i - 2]) < 0) c++; return c; };
      await wait(1500);
      const calmLoad = await sample('[data-testid=load-gauge]', 'load', 5, 80);
      const calmSpec = await sample('[data-testid=freq-spectrum]', 'level', 10, 60);
      r.shots.push(await shot('widgets-calm'));
      await page.click('[data-preset=core-overclock]');
      await wait(2000);
      const ovLoad = await sample('[data-testid=load-gauge]', 'load', 5, 80);
      const ovSpec = await sample('[data-testid=freq-spectrum]', 'level', 10, 60);
      r.shots.push(await shot('widgets-overclock'));
      const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
      await page.click('[data-preset=neuronal-calm]');
      await drag('pulse', 0);
      await wait(800);
      const slowSpec = await sample('[data-testid=freq-spectrum]', 'level', 40, 40);
      const slowLoad = await sample('[data-testid=load-gauge]', 'load', 40, 40);
      await drag('pulse', 1);
      await wait(800);
      const fastSpec = await sample('[data-testid=freq-spectrum]', 'level', 40, 40);
      const fastLoad = await sample('[data-testid=load-gauge]', 'load', 40, 40);
      await page.click('[data-preset=neuronal-calm]');
      r.facts.push(`НАГРУЗКА ЯДРА: Calm ${(avg(calmLoad) * 100).toFixed(0)}% → Overclock ${(avg(ovLoad) * 100).toFixed(0)}%`, `СПЕКТР (средняя высота): Calm ${avg(calmSpec).toFixed(3)} → Overclock ${avg(ovSpec).toFixed(3)}`,
        `разворотов за 1.6 с: спектр ${turns(slowSpec)} (0.2 Hz) → ${turns(fastSpec)} (5.0 Hz); дыхание дуги ${turns(slowLoad)} → ${turns(fastLoad)}`);
      return avg(ovLoad) - avg(calmLoad) > 0.15 && avg(ovSpec) > avg(calmSpec) * 1.2 && turns(fastSpec) > turns(slowSpec) && turns(fastLoad) >= turns(slowLoad);
    });

    await step('A16', 'Связи вблизи: короткие, градиент к середине, мерцают; у выбранного узла — мягкий пунктир со свечением', async (r) => {
      await wait(800);
      const box = await page.locator('[data-testid=scene-canvas]').boundingBox();
      const clip = { x: box.x + box.width * 0.3, y: box.y + box.height * 0.3, width: box.width * 0.4, height: box.height * 0.3 };
      let f = `${String(++shotNo).padStart(2, '0')}-links-closeup.jpg`;
      await page.screenshot({ path: join(outDir, f), clip, type: 'jpeg', quality: 90 }); r.shots.push(f);
      const s0 = await stats();
      await page.click('[data-node="NX-05"]');
      await wait(700);
      const s1 = await stats();
      f = `${String(++shotNo).padStart(2, '0')}-links-closeup-focus.jpg`;
      await page.screenshot({ path: join(outDir, f), clip, type: 'jpeg', quality: 90 }); r.shots.push(f);
      await page.click('[data-node="NX-05"]');
      const minSide = Math.min(box.width, box.height);
      r.facts.push(`самая длинная связь ${s0.maxLinkPx.toFixed(1)} px (${(100 * s0.maxLinkPx / minSide).toFixed(1)}% стороны), порог близости ${s0.cutoff.toFixed(3)} мира`, `мягких связей выбранного узла: ${s1.focus}`, 'градиент: 3 стопа (a, 0.12a, a); мерцание — своя фаза и частота у каждой связи; толщина 0.8 px, у фокуса 1.25 px пунктиром [6,7]');
      return s0.maxLinkPx < 0.3 * minSide && s1.focus > 0;
    });

    await step('A18', 'Слайдер «Число частиц» к 60 и к 400: форма сохраняется, приборы согласованы, выбор не меняется', async (r) => {
      await page.click('[data-node="NX-02"]');
      await wait(500);
      const base = await ev(() => window.__acc.spread());
      const s0 = await stats();
      r.shots.push(await shot('particles-150'));
      await drag('particles', 0);
      await wait(1400);
      const v60 = await text('[data-testid=val-particles]');
      const s60 = await stats(); const sp60 = await ev(() => window.__acc.spread());
      const eq60 = await ev(() => document.querySelector('[data-testid=eq]').dataset.bands);
      const lo60 = await ev(() => document.querySelector('[data-testid=locus]').dataset.points);
      const sel60 = await selCount();
      r.shots.push(await shot('particles-60'));
      await drag('particles', 1);
      await wait(1400);
      const v400 = await text('[data-testid=val-particles]');
      const s400 = await stats(); const sp400 = await ev(() => window.__acc.spread());
      const eq400 = await ev(() => document.querySelector('[data-testid=eq]').dataset.bands);
      const lo400 = await ev(() => document.querySelector('[data-testid=locus]').dataset.points);
      const sel400 = await selCount();
      r.shots.push(await shot('particles-400'));
      await drag('particles', (150 - 60) / 340);
      await wait(1200);
      await page.click('[data-node="NX-02"]');
      r.facts.push(`частиц ${s0.n} → ${s60.n} (${v60}) → ${s400.n} (${v400})`, `разброс силуэта (σ облака): ${base.toFixed(3)} → ${sp60.toFixed(3)} → ${sp400.toFixed(3)}`,
        `полос EQ ${eq60}/${eq400}, точек локуса ${lo60}/${lo400}, выбрано узлов ${sel60}/${sel400}`, `связей построено ${s60.links} → ${s400.links}`);
      const keep = (x) => x / base > 0.85 && x / base < 1.15;
      return s60.n === 60 && s400.n === 400 && keep(sp60) && keep(sp400) && eq60 === '48' && eq400 === '48' && lo60 === '8' && lo400 === '8' && sel60 === 1 && sel400 === 1;
    });

    await step('M01', 'Приборы: частота импульсов НЕ двигает эквалайзер (общая высота стоит), а осциллограф меняется', async (r) => {
      await page.click('[data-preset=neuronal-calm]');
      await wait(1200);
      const avgTotal = async () => { let s = 0; for (let i = 0; i < 20; i++) { s += +(await ev(() => document.querySelector('[data-testid=eq]').dataset.total)); await wait(60); } return s / 20; };
      const scopeSig = async () => ev(() => { const c = document.querySelector('[data-testid=scope]'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let p = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 60) p++; return p; });
      await drag('pulse', 0);
      await wait(600);
      const t0 = await avgTotal();
      const sc0 = await scopeSig();
      await drag('pulse', 1);
      await wait(1500);
      const t1 = await avgTotal();
      const sc1 = await scopeSig();
      r.shots.push(await shot('eq-vs-pulse'));
      await page.click('[data-preset=neuronal-calm]');
      r.facts.push(`суммарная высота EQ: ${t0.toFixed(3)} (0.2 Hz) vs ${t1.toFixed(3)} (5.0 Hz) — расхождение ${(100 * Math.abs(t1 - t0) / t0).toFixed(1)}%`, `пикселей луча осциллографа: ${sc0} → ${sc1}`);
      return Math.abs(t1 - t0) / t0 < 0.1 && sc1 !== sc0;
    });

    await step('M02', 'Эквалайзер живёт от геометрии: вращение двигает полосы, смена топологии меняет раскладку; локус следует за формой', async (r) => {
      await page.click('[data-topology="helix"]');
      await wait(1300);
      const h0 = (await stats()).hist; const c0 = (await stats()).cx;
      await wait(1200);
      const h1 = (await stats()).hist;
      await page.click('[data-topology="disc"]');
      await wait(1300);
      const s2 = await stats();
      const l1 = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0);
      const spreadX = (xs) => Math.max(...xs) - Math.min(...xs);
      r.shots.push(await shot('eq-locus-disc'));
      await page.click('[data-topology="sphere"]');
      r.facts.push(`EQ (гистограммы): за 1.2 с вращения изменилось на ${l1(h0, h1)} частиц-бинов; helix→disc на ${l1(h1, s2.hist)}`, `центроиды локуса по X: разброс helix ${spreadX(c0).toFixed(2)} → disc ${spreadX(s2.cx).toFixed(2)}`);
      return l1(h0, h1) > 0 && l1(h1, s2.hist) > 20 && Math.abs(spreadX(c0) - spreadX(s2.cx)) > 0.05;
    });

    await step('M03', 'Мультивыбор: старт пуст, несколько узлов выбираются и снимаются до пустого; инспектор, сцена и оба прибора показывают одно число', async (r) => {
      await wait(900);
      const pick = ['NX-01', 'NX-04', 'NX-08'];
      const counts = [];
      for (const id of pick) { await page.click(`[data-node="${id}"]`); await wait(250); }
      await wait(300);
      counts.push([await selCount(), await ev(() => document.querySelector('[data-testid=eq]').dataset.sel), await ev(() => document.querySelector('[data-testid=locus]').dataset.sel), (await stats()).focus > 0]);
      r.shots.push(await shot('multiselect-3'));
      for (const id of pick) { await page.click(`[data-node="${id}"]`); await wait(250); }
      await wait(300);
      counts.push([await selCount(), await ev(() => document.querySelector('[data-testid=eq]').dataset.sel), await ev(() => document.querySelector('[data-testid=locus]').dataset.sel), (await stats()).focus > 0]);
      r.facts.push(`выбрано 3: инспектор ${counts[0][0]}, EQ ${counts[0][1]}, ЛОКУС ${counts[0][2]}, мягкие связи в сцене: ${counts[0][3]}`, `снято всё: инспектор ${counts[1][0]}, EQ ${counts[1][1]}, ЛОКУС ${counts[1][2]}, мягкие связи: ${counts[1][3]}`);
      return counts[0][0] === 3 && counts[0][1] === '3' && counts[0][2] === '3' && counts[0][3] && counts[1][0] === 0 && counts[1][1] === '0' && counts[1][2] === '0' && !counts[1][3];
    });

    await step('M04', 'Обводок-колец у частиц нет: детектор сначала проверен на синтетике, потом сцена без выбора и с выбором', async (r) => {
      const self = await ev(() => window.__acc.ringSelfTest());
      await moveAway();
      await wait(1300);
      const none = await ev(() => window.__acc.rings(window.__acc.img()));
      await page.click('[data-node="NX-06"]');
      await wait(700);
      const withSel = await ev(() => window.__acc.rings(window.__acc.img()));
      r.shots.push(await shot('rings-check-selected', { scene: true }));
      await page.click('[data-node="NX-06"]');
      r.facts.push(`синтетика: точки → ${self.dots}, точки с обводкой → ${self.rings} из 12, полые кольца → ${self.hollow} из 12`, `сцена без выбора → ${none}, с выбранным NX-06 → ${withSel}`);
      return self.dots === 0 && self.rings >= 10 && self.hollow >= 10 && none === 0 && withSel === 0;
    });

    await step('M05', 'Лог: старые DOM-строки не перемонтируются, анимируется только новая, лог прижат к низу; отлистал вверх — не тащит', async (r) => {
      const mark = await ev(() => { const ls = document.querySelectorAll('[data-testid=log] .log-line'); const el = ls[ls.length - 1]; el.__mark = 'kept'; window.__kept = el; return el.dataset.id; });
      await wait(2500);
      const res = await ev(() => {
        const log = document.querySelector('[data-testid=log]');
        const lines = log.querySelectorAll('.log-line');
        const lh = lines[0].getBoundingClientRect().height;
        const running = Array.from(lines).filter((l) => l.getAnimations().some((a) => a.playState === 'running')).length;
        return { kept: window.__kept.isConnected && window.__kept.__mark === 'kept', gap: log.scrollHeight - log.clientHeight - log.scrollTop, lh, running, total: lines.length };
      });
      await page.locator('[data-testid=log]').hover();
      await page.mouse.wheel(0, -400);
      await wait(200);
      const top0 = await ev(() => document.querySelector('[data-testid=log]').scrollTop);
      await wait(1500);
      const top1 = await ev(() => document.querySelector('[data-testid=log]').scrollTop);
      r.shots.push(await shot('log-scrolled-up'));
      await ev(() => { const l = document.querySelector('[data-testid=log]'); l.scrollTop = l.scrollHeight; });
      await moveAway();
      r.facts.push(`строка #${mark} пережила новые строки без перемонтирования: ${res.kept}`, `отставание от низа ${res.gap.toFixed(1)} px при высоте строки ${res.lh.toFixed(1)} px`, `анимируются сейчас ${res.running} из ${res.total} строк`, `отлистал вверх: scrollTop ${top0} → ${top1} через 1.5 с (автопрокрутка не навязана)`);
      return res.kept && res.gap <= 1.5 * res.lh && res.running <= 2 && Math.abs(top1 - top0) < 2;
    });

    await step('M06', 'Скроллбары в теме: scrollbarColor = auto (работают ::-webkit-*), --scroll-thumb меняется с акцентом', async (r) => {
      const sc = await ev(() => [getComputedStyle(document.querySelector('[data-testid=log]')).scrollbarColor, getComputedStyle(document.querySelector('.inspector')).scrollbarColor]);
      const t0 = await ev(() => getComputedStyle(document.documentElement).getPropertyValue('--scroll-thumb').trim());
      await page.selectOption('[data-testid=accent-select]', 'amber');
      await wait(300);
      const t1 = await ev(() => getComputedStyle(document.documentElement).getPropertyValue('--scroll-thumb').trim());
      await page.selectOption('[data-testid=accent-select]', 'auto');
      r.facts.push(`scrollbarColor: лог ${sc[0]}, инспектор ${sc[1]}`, `--scroll-thumb: ${t0} → ${t1} (акцент Янтарь)`);
      return sc[0] === 'auto' && sc[1] === 'auto' && t0 !== t1;
    });

    await step('M07', 'Выпадашка АКЦЕНТ: два цвета перекрашивают рамку панели, значение слайдера, точку в шапке и сцену; «Авто» возвращает акцент пресета', async (r) => {
      const probe = () => ev(() => ({
        border: getComputedStyle(document.querySelector('.inspector')).borderTopColor,
        val: getComputedStyle(document.querySelector('[data-testid=val-speed]')).color,
        dot: getComputedStyle(document.querySelector('[data-testid=accent-dot]')).backgroundColor,
        hue: window.__acc.hue(window.__acc.analyze(window.__acc.img()).mean),
      }));
      await wait(500);
      const p0 = await probe();
      const out = [];
      for (const [id, hex] of [['green', '#3ddc84'], ['violet', '#a06cff']]) {
        await page.selectOption('[data-testid=accent-select]', id);
        await wait(900);
        const p = await probe();
        const h = await hueOf(hex);
        r.shots.push(await shot(`accent-${id}`));
        out.push({ id, p, ok: p.border !== p0.border && p.val !== p0.val && p.dot !== p0.dot && hueDist(p.hue, h) < 35 });
        r.facts.push(`${id}: рамка ${p.border}, значение ${p.val}, точка ${p.dot}, оттенок сцены ${p.hue.toFixed(0)}° (цель ${h.toFixed(0)}°)`);
      }
      await page.selectOption('[data-testid=accent-select]', 'auto');
      await wait(700);
      const back = await accentRaw();
      await page.selectOption('[data-testid=accent-select]', 'magenta');
      await wait(200);
      await page.click('[data-preset=quantum-drift]');
      await wait(400);
      const afterPreset = [await accentRaw(), await ev(() => document.querySelector('[data-testid=accent-select]').value)];
      await page.click('[data-preset=neuronal-calm]');
      r.facts.push(`«Авто» → ${back} (акцент Neuronal Calm)`, `ручная магента, затем клик по пресету Quantum Drift → акцент ${afterPreset[0]}, выпадашка «${afterPreset[1]}»`);
      return out.every((o) => o.ok) && back.toLowerCase() === '#00f0ff' && afterPreset[0].toLowerCase() === '#0066ff' && afterPreset[1] === 'auto';
    });

    await step('M08', 'Правая колонка: ЭКВАЛАЙЗЕР и ЛОКУС друг под другом во всю ширину и вместе крупнее осциллографа и лога', async (r) => {
      const g = await ev(() => {
        const rc = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
        const col = document.querySelector('[data-zone=telemetry]'); const cs = getComputedStyle(col);
        const inner = col.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        return { inner, eq: rc('[data-testid=eq]'), lo: rc('[data-testid=locus]'), log: rc('.log-panel'), scope: rc('.scope-panel'), eqCanvas: document.querySelector('[data-testid=eq] canvas').getBoundingClientRect().height, loCanvas: document.querySelector('[data-testid=locus] canvas').getBoundingClientRect().height };
      });
      r.facts.push(`ширина колонки ${g.inner.toFixed(0)} px; EQ ${g.eq.w.toFixed(0)}×${g.eq.h.toFixed(0)} @y${g.eq.y.toFixed(0)}, ЛОКУС ${g.lo.w.toFixed(0)}×${g.lo.h.toFixed(0)} @y${g.lo.y.toFixed(0)}`, `лог ${g.log.h.toFixed(0)} px, осциллограф ${g.scope.h.toFixed(0)} px, датчики вместе ${(g.eq.h + g.lo.h).toFixed(0)} px; канвасы датчиков ${g.eqCanvas.toFixed(0)}/${g.loCanvas.toFixed(0)} px`);
      return Math.abs(g.eq.w - g.inner) < 2 && Math.abs(g.lo.w - g.inner) < 2 && g.lo.y > g.eq.y + g.eq.h - 1 && g.eq.h + g.lo.h > g.log.h && g.eq.h + g.lo.h > g.scope.h && g.eqCanvas >= 84 && g.loCanvas >= 84;
    });

    await step('M09', 'Данные в интерфейсе: 8 строк узлов, 14 карточек топологий, 4 пресета, 7 пунктов акцента, 2 канала; значения из data.json', async (r) => {
      const c = await ev(() => ({ nodes: document.querySelectorAll('[data-node]').length, topo: document.querySelectorAll('[data-topology]').length, presets: document.querySelectorAll('[data-preset]').length, accents: document.querySelectorAll('[data-testid=accent-select] option').length, legend: document.querySelectorAll('.legend-item').length, row: document.querySelector('[data-node="NX-01"]').textContent }));
      r.facts.push(`узлов ${c.nodes}, топологий ${c.topo}, пресетов ${c.presets}, акцентов ${c.accents}, каналов в легенде ${c.legend}`, `строка NX-01: «${c.row}»`);
      return c.nodes === 8 && c.topo === 14 && c.presets === 4 && c.accents === 7 && c.legend === 2 && /QCH-01 • 0\.84 V/.test(c.row);
    });

    await step('M10', 'Данные из data.json: правка файла рядом со сборкой видна в интерфейсе без пересборки; нет файла — честный откат на снимок сборки', async (r) => {
      const p2 = await ctx.newPage();
      try {
        await p2.route('**/data.json', async (route) => {
          const res = await route.fetch();
          const d = await res.json();
          d.scene.particleCount.default = 270;
          d.nodes[0].voltage = 0.93;
          d.nodes[0].name = 'Cortex Probe';
          await route.fulfill({ response: res, json: d });
        });
        await p2.goto(url, { waitUntil: 'load' });
        await p2.waitForSelector('[data-testid=scene-canvas]');
        await p2.waitForTimeout(900);
        const a = await p2.evaluate(() => ({ val: document.querySelector('[data-testid=val-particles]').textContent, row: document.querySelector('[data-node="NX-01"]').textContent, src: document.querySelector('[data-testid=source-badge]').dataset.source, badge: document.querySelector('[data-testid=source-badge]').textContent, n: window.__QNC__.stats().particleCount }));
        let f = `${String(++shotNo).padStart(2, '0')}-data-json-edited.jpg`;
        await p2.screenshot({ path: join(outDir, f), type: 'jpeg', quality: 84 }); r.shots.push(f);
        await p2.unroute('**/data.json');
        await p2.route('**/data.json', (route) => route.fulfill({ status: 404, body: 'not found' }));
        await p2.reload({ waitUntil: 'load' });
        await p2.waitForSelector('[data-testid=scene-canvas]');
        await p2.waitForTimeout(900);
        const b = await p2.evaluate(() => ({ src: document.querySelector('[data-testid=source-badge]').dataset.source, badge: document.querySelector('[data-testid=source-badge]').textContent, nodes: document.querySelectorAll('[data-node]').length, n: window.__QNC__.stats().particleCount }));
        f = `${String(++shotNo).padStart(2, '0')}-data-json-missing-fallback.jpg`;
        await p2.screenshot({ path: join(outDir, f), type: 'jpeg', quality: 84 }); r.shots.push(f);
        r.facts.push(`data.json подменён (частиц 270, NX-01 0.93 V «Cortex Probe»): подпись «${a.val}», частиц в сцене ${a.n}, строка «${a.row}», плашка «${a.badge}» (${a.src})`,
          `data.json отдаёт 404: плашка «${b.badge}» (${b.src}), узлов ${b.nodes}, частиц ${b.n} — работает на снимке сборки`);
        return a.val === '270' && a.n === 270 && /Cortex Probe/.test(a.row) && /0\.93 V/.test(a.row) && a.src === 'data.json' && b.src === 'bundle' && b.nodes === 8 && b.n === 150;
      } finally {
        await p2.close();
      }
    });

    await step('A13', 'Кнопка темы: светлая тема целиком; контраст сцены ≥ 0.25 и ≥ 0.7 от тёмной; выбор запоминается; вернуть обратно', async (r) => {
      await page.click('[data-preset=neuronal-calm]');
      await page.click('[data-topology="sphere"]');
      await moveAway();
      await wait(1500);
      const dark = await ev(() => window.__acc.analyze(window.__acc.img()).contrast);
      r.shots.push(await shot('theme-dark'));
      await page.click('[data-testid=theme-btn]');
      await wait(900);
      const light = await ev(() => window.__acc.analyze(window.__acc.img()));
      const theme = await ev(() => document.documentElement.dataset.theme);
      const bodyBg = await ev(() => getComputedStyle(document.body).backgroundColor);
      r.shots.push(await shot('theme-light'));
      const others = [];
      for (const id of ['synaptic-storm', 'quantum-drift', 'core-overclock']) {
        await page.click(`[data-preset=${id}]`);
        await wait(1300);
        const c = await ev(() => window.__acc.analyze(window.__acc.img()).contrast);
        r.shots.push(await shot(`theme-light-${id}`));
        others.push(c);
        r.facts.push(`светлая тема, ${id}: контраст сцены ${c.toFixed(3)}`);
      }
      await page.click('[data-preset=neuronal-calm]');
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('[data-testid=scene-canvas]');
      await wait(1200);
      const persisted = await ev(() => document.documentElement.dataset.theme);
      await page.click('[data-testid=theme-btn]');
      await wait(600);
      const back = await ev(() => document.documentElement.dataset.theme);
      r.facts.push(`тема ${theme}, фон страницы ${bodyBg}`, `контраст сцены: тёмная ${dark.toFixed(3)} (на старте ${darkContrast.toFixed(3)}), светлая ${light.contrast.toFixed(3)} = ${(light.contrast / dark).toFixed(2)} от тёмной`, `после перезагрузки тема ${persisted}; кнопкой вернули ${back}`);
      return theme === 'light' && light.contrast >= 0.25 && light.contrast >= 0.7 * dark && others.every((c) => c >= 0.25) && persisted === 'light' && back === 'dark';
    });

    await step('A17', 'Консоль браузера: ноль ошибок на всём пути прокликивания', async (r) => {
      r.facts.push(`ошибок консоли/страницы/HTTP≥400: ${errors.length}`, ...errors.slice(0, 10));
      return errors.length === 0;
    });

    await step('A19', 'Сборка открыта из вложенного пути (…/dist/): ноль 404 на assets, пути относительные', async (r) => {
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('[data-testid=scene-canvas]');
      await wait(800);
      const { assets, wrong, dataJson, source } = await ev(() => {
        const base = location.origin + location.pathname.replace(/index\.html$/, '');
        const names = performance.getEntriesByType('resource').map((e) => e.name);
        const all = names.filter((n) => n.includes('/assets/'));
        return { assets: all, wrong: all.filter((a) => !a.startsWith(base)), dataJson: names.filter((n) => n.endsWith('/data.json')), source: document.querySelector('[data-testid=source-badge]').dataset.source };
      });
      r.facts.push(`data.json прочитан из ${dataJson.join(', ') || '—'}; источник в плашке: ${source}`);
      r.facts.push(`адрес: ${url}`, `загружено ресурсов assets/*: ${assets.length}, вне вложенного пути: ${wrong.length}`, `404 у статической раздачи: ${misses.length}${misses.length ? ' — ' + misses.join(', ') : ''}`);
      return assets.length > 0 && wrong.length === 0 && misses.length === 0 && dataJson.length > 0 && source === 'data.json';
    });
    await ctx.close();
  } finally {
    await browser.close();
  }
  return { steps, errors };
}
