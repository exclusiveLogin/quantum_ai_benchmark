/**
 * Приёмка прокликиванием: собранная статика из своей папки, окно 1280×900.
 * Скриншоты до/после лежат рядом. Провал — ненулевой код выхода.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const runDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoDir = path.resolve(runDir, '..', '..', '..', '..');
const shotDir = path.join(runDir, 'acceptance');
const port = 4179;
const fails = [];
const notes = [];

function fail(step, text) {
  fails.push(`${step}: ${text}`);
  console.error(`FAIL ${step}: ${text}`);
}

function note(text) {
  notes.push(text);
  console.log(text);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function serve(root) {
  return http.createServer((req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = url === '/' ? '/dist/index.html' : url;
    const file = path.normalize(path.join(root, rel));
    if (!file.startsWith(root)) {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }
    fs.readFile(file, (err, buf) => {
      if (err) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(buf);
    });
  });
}

async function shot(page, name) {
  const file = path.join(shotDir, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  return file;
}

async function readout(page, name) {
  return page.locator(`[data-readout="${name}"]`).innerText();
}

async function sig(page, selector) {
  return page.locator(selector).evaluate((canvas) => {
    const c = canvas;
    const ctx = c.getContext('2d');
    if (!ctx || c.width < 2) return 0;
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    let n = 0;
    let ink = 0;
    for (let i = 0; i < data.length; i += 16) {
      n = (n + data[i] * 3 + data[i + 1] * 5 + data[i + 2] * 7 + data[i + 3]) % 10000019;
      if (data[i + 3] > 20) ink += 1;
    }
    return { n, ink };
  });
}

async function main() {
  fs.mkdirSync(shotDir, { recursive: true });
  const server = serve(runDir);
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(`${res.status()} ${res.url()}`);
  });

  try {
    await page.goto(`http://127.0.0.1:${port}/dist/index.html`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-ready="1"]', { timeout: 15000 });
    await page.waitForTimeout(700);
    await shot(page, '01-start');
    for (const zone of ['header', 'inspector', 'scene', 'telemetry', 'dock']) {
      const n = await page.locator(`[data-zone="${zone}"]`).count();
      if (n !== 1) fail('01', `зона ${zone} не найдена`);
    }
    const up1 = await page.locator('[data-uptime]').getAttribute('data-uptime');
    await page.waitForTimeout(1200);
    const up2 = await page.locator('[data-uptime]').getAttribute('data-uptime');
    if (up1 === up2) fail('01', `uptime не идёт: ${up1}`);
    else note(`uptime ${up1} -> ${up2}`);
    const link = await page.locator('[data-link="offline"]').innerText();
    if (!link.includes('ОФЛАЙН')) fail('01', `нет явного офлайна: ${link}`);
    const scene0 = await sig(page, '[data-scene="core"]');
    if (!scene0.ink) fail('01', 'сцена пустая');
    const selected0 = await page.locator('[data-selected="true"]').count();
    if (selected0 !== 0) fail('01', `на старте выбрано ${selected0} узлов`);

    await shot(page, '02-calm-before');
    await page.locator('[data-preset="neuronal-calm"]').click();
    await page.waitForTimeout(1000);
    await shot(page, '02-calm-after');
    const calm = [await readout(page, 'speed'), await readout(page, 'density'), await readout(page, 'pulse')];
    if (calm.join(' ') !== '1.00x 55% 1.2 Hz') fail('02', `calm док ${calm.join(' ')}`);
    if (await page.locator('[data-preset="neuronal-calm"]').getAttribute('aria-pressed') !== 'true') fail('02', 'calm не подсвечен');

    await shot(page, '03-storm-before');
    await page.locator('[data-preset="synaptic-storm"]').click();
    await page.waitForTimeout(1100);
    await shot(page, '03-storm-after');
    const storm = [await readout(page, 'speed'), await readout(page, 'density'), await readout(page, 'pulse')];
    if (storm.join(' ') !== '2.40x 85% 3.2 Hz') fail('03', `storm док ${storm.join(' ')}`);
    const warn = await page.locator('[data-level="WARN"]').count();
    if (warn < 1) fail('03', 'в логе нет WARN');
    if (await page.locator('[data-topology="bundle"]').getAttribute('aria-pressed') !== 'true') fail('03', 'пучок не активен');

    await shot(page, '04-drift-before');
    await page.locator('[data-preset="quantum-drift"]').click();
    await page.waitForTimeout(1100);
    await shot(page, '04-drift-after');
    if (await page.locator('[data-topology="vortex"]').getAttribute('aria-pressed') !== 'true') fail('04', 'воронка не активна');
    const driftSpeed = await readout(page, 'speed');
    if (driftSpeed !== '1.80x') fail('04', `drift скорость ${driftSpeed}`);

    await shot(page, '05-overclock-before');
    await page.locator('[data-preset="core-overclock"]').click();
    await page.waitForTimeout(1100);
    await shot(page, '05-overclock-after');
    const hot = [await readout(page, 'speed'), await readout(page, 'density'), await readout(page, 'pulse')];
    if (hot.join(' ') !== '3.00x 100% 4.5 Hz') fail('05', `overclock док ${hot.join(' ')}`);
    const pulseLines = await page.locator('[data-level="PULSE"]').count();
    if (pulseLines < 1) fail('05', 'в логе нет PULSE');

    const topologies = ['sphere', 'bundle-broken', 'fractal-tree', 'lattice-cube'];
    let prev = (await sig(page, '[data-scene="core"]')).n;
    for (const id of topologies) {
      await shot(page, `06-${id}-before`);
      await page.locator(`[data-topology="${id}"]`).click();
      await page.waitForTimeout(1100);
      await shot(page, `06-${id}-after`);
      if (await page.locator(`[data-topology="${id}"]`).getAttribute('aria-pressed') !== 'true') fail('06', `${id} не подсвечен`);
      const now = (await sig(page, '[data-scene="core"]')).n;
      if (now === prev) fail('06', `сцена не изменилась на ${id}`);
      prev = now;
    }

    await shot(page, '07-node-before');
    await page.locator('[data-node="NX-03"]').click();
    await page.waitForTimeout(400);
    await shot(page, '07-node-on');
    if (await page.locator('[data-node="NX-03"]').getAttribute('data-selected') !== 'true') fail('07', 'NX-03 не отмечен');
    await page.locator('[data-node="NX-01"]').click();
    if (await page.locator('[data-selected="true"]').count() !== 2) fail('07', 'мультивыбор не держит два узла');
    await page.locator('[data-node="NX-03"]').click();
    await page.locator('[data-node="NX-01"]').click();
    await shot(page, '07-node-off');
    if (await page.locator('[data-selected="true"]').count() !== 0) fail('07', 'выбор не снялся');

    await shot(page, '08-density-before');
    await page.locator('[data-slider="density"]').fill('1');
    await page.waitForTimeout(400);
    await shot(page, '08-density-after');
    if ((await readout(page, 'density')) !== '100%') fail('08', 'плотность не 100%');

    await shot(page, '09-speed-before');
    await page.locator('[data-slider="speed"]').fill('0.20');
    await page.waitForTimeout(200);
    await shot(page, '09-speed-after');
    if ((await readout(page, 'speed')) !== '0.20x') fail('09', `скорость ${await readout(page, 'speed')}`);

    const scopeBefore = (await sig(page, '[data-scope="dual"]')).n;
    const eqBefore = (await sig(page, '[data-eq="bands"]')).n;
    await shot(page, '10-pulse-before');
    await page.locator('[data-slider="pulse"]').fill('6');
    await page.waitForTimeout(500);
    await shot(page, '10-pulse-after');
    if ((await readout(page, 'pulse')) !== '6.0 Hz') fail('10', `частота ${await readout(page, 'pulse')}`);
    const scopeAfter = (await sig(page, '[data-scope="dual"]')).n;
    const eqAfter = (await sig(page, '[data-eq="bands"]')).n;
    if (scopeBefore === scopeAfter) fail('10', 'осциллограф не изменился от частоты');
    note(`eq sig ${eqBefore} -> ${eqAfter}, scope ${scopeBefore} -> ${scopeAfter}`);

    await page.mouse.move(640, 420);
    await page.waitForTimeout(250);
    await shot(page, '11-cursor');
    const cursorSig = (await sig(page, '[data-scene="core"]')).n;
    await page.mouse.move(700, 460);
    await page.waitForTimeout(200);
    await shot(page, '11-cursor-moved');
    if (cursorSig === (await sig(page, '[data-scene="core"]')).n) note('11 курсор: подпись кадра совпала, смотреть скрин');

    await shot(page, '12-wave-before');
    await page.mouse.click(640, 430);
    await page.waitForTimeout(180);
    await shot(page, '12-wave-after');

    const darkContrast = await page.evaluate(() => {
      const scene = document.querySelector('[data-scene="core"]');
      const sc = scene.getContext('2d');
      const { data, width, height } = sc.getImageData(0, 0, scene.width, scene.height);
      const lum = (i) => (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
      const corners = [0, (width - 1) * 4, (height - 1) * width * 4, ((height - 1) * width + width - 1) * 4];
      const bg = corners.reduce((s, i) => s + lum(i), 0) / corners.length;
      const marks = [];
      for (let y = 0; y < height; y += 2) {
        for (let x = 0; x < width; x += 2) {
          const i = (y * width + x) * 4;
          const L = lum(i);
          const d = Math.abs(L - bg);
          if (d > 0.08) marks.push({ L, d });
        }
      }
      marks.sort((a, b) => b.d - a.d);
      const take = marks.slice(0, Math.max(40, Math.floor(marks.length * 0.12)));
      const ink = take.length ? take.reduce((s, p) => s + p.L, 0) / take.length : bg;
      return { bg, ink, contrast: Math.abs(ink - bg), samples: take.length };
    });
    await shot(page, '13-theme-before');
    await page.locator('.theme-btn').click();
    await page.waitForTimeout(400);
    await shot(page, '13-theme-light');
    const lightContrast = await page.evaluate(() => {
      const scene = document.querySelector('[data-scene="core"]');
      const sc = scene.getContext('2d');
      const { data, width, height } = sc.getImageData(0, 0, scene.width, scene.height);
      const lum = (i) => (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
      const corners = [0, (width - 1) * 4, (height - 1) * width * 4, ((height - 1) * width + width - 1) * 4];
      const bg = corners.reduce((s, i) => s + lum(i), 0) / corners.length;
      const marks = [];
      for (let y = 0; y < height; y += 2) {
        for (let x = 0; x < width; x += 2) {
          const i = (y * width + x) * 4;
          const L = lum(i);
          const d = Math.abs(L - bg);
          if (d > 0.08) marks.push({ L, d });
        }
      }
      marks.sort((a, b) => b.d - a.d);
      const take = marks.slice(0, Math.max(40, Math.floor(marks.length * 0.12)));
      const ink = take.length ? take.reduce((s, p) => s + p.L, 0) / take.length : bg;
      return { bg, ink, contrast: Math.abs(ink - bg), samples: take.length };
    });
    note(`контраст dark ${darkContrast.contrast.toFixed(3)} light ${lightContrast.contrast.toFixed(3)}`);
    if (lightContrast.contrast < 0.25) fail('13', `светлый контраст ${lightContrast.contrast.toFixed(3)}`);
    if (darkContrast.contrast > 0 && lightContrast.contrast < darkContrast.contrast * 0.7) {
      fail('13', `светлый контраст хуже 0.7 тёмного (${lightContrast.contrast.toFixed(3)} vs ${darkContrast.contrast.toFixed(3)})`);
    }
    await page.locator('.theme-btn').click();
    await page.waitForTimeout(200);

    await shot(page, '14-sound-before');
    await page.locator('[data-sound="off"]').click();
    await page.waitForTimeout(200);
    if (await page.locator('[data-sound]').getAttribute('data-sound') !== 'on') fail('14', 'звук не включился');
    await shot(page, '14-sound-on');
    await page.locator('[data-sound="on"]').click();
    if (await page.locator('[data-sound]').getAttribute('data-sound') !== 'off') fail('14', 'звук не выключился');

    const eqBox = await page.locator('[data-instrument="eq"]').boundingBox();
    const locusBox = await page.locator('[data-instrument="locus"]').boundingBox();
    const scopeBox = await page.locator('[data-instrument="scope"]').boundingBox();
    const logBox = await page.locator('[data-instrument="log"]').boundingBox();
    const col = await page.locator('[data-zone="telemetry"]').boundingBox();
    if (!eqBox || !locusBox || !scopeBox || !logBox || !col) fail('15', 'нет коробок приборов');
    else {
      note(`колонка w=${col.width.toFixed(0)} eq=${eqBox.width.toFixed(0)}x${eqBox.height.toFixed(0)} locus=${locusBox.width.toFixed(0)}x${locusBox.height.toFixed(0)} scope=${scopeBox.height.toFixed(0)} log=${logBox.height.toFixed(0)}`);
      if (Math.abs(eqBox.width - col.width) > 24) fail('15', 'эквалайзер уже колонки');
      if (Math.abs(locusBox.width - col.width) > 24) fail('15', 'локус уже колонки');
      if (eqBox.y + eqBox.height > locusBox.y + 2 && locusBox.y + locusBox.height > eqBox.y + 2) {
        /* stacked if one is not beside the other */
      }
      if (Math.abs(eqBox.x - locusBox.x) > 8) fail('15', 'приборы стоят рядом, а не друг под другом');
      const sensors = eqBox.height + locusBox.height;
      if (sensors < scopeBox.height || sensors < logBox.height) fail('15', 'датчики не крупнее осциллографа и лога');
      const caption = await page.locator('[data-eq-caption]').innerText();
      if (!caption.includes('48 BANDS')) fail('15', `подпись эквалайзера: ${caption}`);
    }

    const rings = await page.evaluate(() => {
      const paintAt = (data, i) => data[i + 3] > 160 && (data[i] + data[i + 1] + data[i + 2]) > 140;
      const count = (data, w, h) => {
        let hits = 0;
        for (let y = 1; y < h - 1; y += 1) {
          for (let x = 0; x < w - 3; x += 1) {
            const i = (y * w + x) * 4;
            if (paintAt(data, i) && !paintAt(data, i + 4) && !paintAt(data, i + 8) && paintAt(data, i + 12)) hits += 1;
          }
        }
        return hits;
      };
      const ring = document.createElement('canvas');
      ring.width = 48;
      ring.height = 48;
      const rc = ring.getContext('2d');
      rc.fillStyle = '#000';
      rc.fillRect(0, 0, 48, 48);
      rc.strokeStyle = '#fff';
      rc.lineWidth = 1;
      rc.beginPath();
      rc.arc(24, 24, 2.15, 0, Math.PI * 2);
      rc.stroke();
      rc.fillStyle = '#fff';
      rc.fillRect(8, 30, 1, 1);
      rc.fillRect(11, 30, 1, 1);
      const dot = document.createElement('canvas');
      dot.width = 48;
      dot.height = 48;
      const dc = dot.getContext('2d');
      dc.fillStyle = '#000';
      dc.fillRect(0, 0, 48, 48);
      dc.fillStyle = '#fff';
      dc.fillRect(22, 22, 3, 3);
      const scene = document.querySelector('[data-scene="core"]');
      const sc = scene.getContext('2d');
      return {
        ringHits: count(rc.getImageData(0, 0, 48, 48).data, 48, 48),
        dotHits: count(dc.getImageData(0, 0, 48, 48).data, 48, 48),
        sceneHits: count(sc.getImageData(0, 0, scene.width, scene.height).data, scene.width, scene.height),
      };
    });
    note(`кольца synthetic ring=${rings.ringHits} dot=${rings.dotHits} scene=${rings.sceneHits}`);
    if (rings.ringHits < 1) fail('16', 'детектор колец не сработал на синтетике');
    if (rings.dotHits > 2) fail('16', `детектор шумит на точке: ${rings.dotHits}`);
    if (rings.sceneHits > Math.max(8, rings.dotHits)) fail('16', `в сцене обводки: ${rings.sceneHits}`);

    await page.locator('[data-preset="neuronal-calm"]').click();
    await page.waitForTimeout(900);
    await shot(page, '18-count-before');
    const bandsBefore = await page.locator('[data-eq-caption]').innerText();
    await page.locator('[data-slider="particles"]').fill('60');
    await page.waitForTimeout(1000);
    await shot(page, '18-count-60');
    await page.locator('[data-slider="particles"]').fill('400');
    await page.waitForTimeout(1000);
    await shot(page, '18-count-400');
    const bandsAfter = await page.locator('[data-eq-caption]').innerText();
    if (!bandsBefore.includes('48 BANDS') || !bandsAfter.includes('48 BANDS')) {
      fail('18', `полосы разъехались: ${bandsBefore} / ${bandsAfter}`);
    }
    if ((await readout(page, 'particles')) !== '400') fail('18', 'число частиц не 400');
    const calmAgain = [await readout(page, 'speed'), await readout(page, 'density'), await readout(page, 'pulse')];
    note(`после частиц док ${calmAgain.join(' ')}`);

    await page.locator('[data-accent]').selectOption('magenta');
    await page.waitForTimeout(300);
    await shot(page, '19-accent-magenta');
    const accentVar = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    if (accentVar.toLowerCase() !== '#ff0055') fail('19', `акцент ${accentVar}`);
    const scrollColor = await page.evaluate(() => getComputedStyle(document.querySelector('.log-scroll')).scrollbarColor);
    if (scrollColor && scrollColor !== 'auto') fail('19', `scrollbar-color=${scrollColor}`);

    if (errors.length) fail('17', errors.slice(0, 6).join(' | '));
    else note('консоль без ошибок, 404 нет');
  } finally {
    await browser.close();
    server.close();
  }

  const check = spawn(process.execPath, [path.join(repoDir, 'tools', 'run.mjs'), runDir, '--mode', 'lite', '--check', '--port', '5521'], {
    cwd: repoDir,
    stdio: 'inherit',
  });
  const code = await new Promise((resolve) => check.on('close', resolve));
  const { pathToFileURL } = await import('node:url');
  const stand = await import(pathToFileURL(path.join(repoDir, 'tools', 'serve.mjs')).href);
  const dist = path.join(runDir, 'dist');
  const probe = await stand.listen(stand.createHandler(dist), 5523);
  const index = await stand.get('http://127.0.0.1:5523/index.html');
  const asset = await stand.get('http://127.0.0.1:5523/assets/' + fs.readdirSync(path.join(dist, 'assets')).find((name) => name.endsWith('.js')));
  probe.close();
  note(`lite --check код ${code}; index.html ${index.code}; asset ${asset.code}`);
  if (!(index.code === 200 && /<html/i.test(index.body) && asset.code === 200)) {
    fail('20', `сборка не отдаётся: index ${index.code}, asset ${asset.code}`);
  }
  if (code !== 0) fail('19', 'режим lite --check не прошёл');

  const report = { fails, notes, shots: fs.readdirSync(shotDir).filter((f) => f.endsWith('.png')) };
  fs.writeFileSync(path.join(shotDir, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`шагов с провалом: ${fails.length}, кадров: ${report.shots.length}`);
  if (fails.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
