import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { existsSync } from 'node:fs';
import process from 'node:process';

const PORT = 5173;
const URL = `http://127.0.0.1:${PORT}`;

/** Ждать, пока сервер ответит. */
function waitForServer(timeout = 15000) {
  return new Promise(resolve => {
    const start = Date.now();
    const check = () => {
      const req = http.get(URL, () => resolve(true));
      req.on('error', () => {
        if (Date.now() - start > timeout) resolve(false);
        else setTimeout(check, 500);
      });
      req.setTimeout(2000, () => { req.destroy(); });
    };
    check();
  });
}

// Запускаем lite-сервер, если dist/ есть
let serverProc = null;
if (existsSync('dist/index.html')) {
  serverProc = spawn('node', ['scripts/lite-door.mjs', '--port', String(PORT)], {
    stdio: 'pipe', shell: process.platform === 'win32',
  });
}

try {
  const ready = await waitForServer();
  if (!ready) {
    console.error('debug-render: lite-сервер не стартовал');
    process.exit(1);
  }

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();

  // Слушаем консоль и ошибки
  page.on('console', msg => console.log(`[PAGE CONSOLE] ${msg.text()}`));
  page.on('pageerror', err => console.error(`[PAGE ERROR] ${err.message}`));

  await page.goto(URL, { waitUntil: 'networkidle' });
  await new Promise(r => setTimeout(r, 3000)); // дать React смонтироваться

  const content = await page.evaluate(() => {
    return {
      rootInnerHTML: document.getElementById('root')?.innerHTML?.substring(0, 500),
      bodyText: document.body.innerText?.substring(0, 200),
      allClasses: Array.from(document.querySelectorAll('*')).map(el => el.className).filter(c => c && typeof c === 'string' && (c.includes('qnc') || c.includes('react'))).slice(0, 30),
      hasReactRoot: !!document.getElementById('root'),
      rootChildren: document.getElementById('root')?.children.length ?? -1,
      hasCanvas: !!document.querySelector('canvas'),
      canvasCount: document.querySelectorAll('canvas').length,
    };
  });

  console.log('=== Render Debug ===');
  console.log(JSON.stringify(content, null, 2));

  // Скриншот для визуальной проверки
  await page.screenshot({ path: 'acceptance/debug-full-page.png', fullPage: true });

  await browser.close();

  const ok = content.hasReactRoot && content.rootChildren > 0 && content.hasCanvas;
  console.log(`\ndebug-render: ${ok ? 'PASS' : 'FAIL'} (root=${content.hasReactRoot}, children=${content.rootChildren}, canvas=${content.canvasCount})`);
  process.exit(ok ? 0 : 1);
} finally {
  if (serverProc) {
    serverProc.kill();
  }
}