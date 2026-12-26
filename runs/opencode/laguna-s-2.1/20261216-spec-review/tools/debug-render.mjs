import { chromium } from 'playwright';

const URL = 'http://localhost:5173';

(async () => {
  const browser = await chromium.launch({ headless: false });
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
    };
  });

  console.log('=== Render Debug ===');
  console.log(JSON.stringify(content, null, 2));

  // Скриншот для визуальной проверки
  await page.screenshot({ path: 'acceptance/debug-full-page.png', fullPage: true });

  await browser.close();
})();