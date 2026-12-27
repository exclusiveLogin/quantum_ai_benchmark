// Временный кроп шапки из кадров принятия (для ревью контраста бренда).
import { chromium } from 'playwright';
import path from 'node:path';

const runRoot = path.resolve(import.meta.dirname, '..');
const jobs = [
  ['acceptance/06-light-theme.png', '.verify/crop-brand-light.png'],
  ['acceptance/01-start.png', '.verify/crop-brand-dark.png'],
];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 500 }, deviceScaleFactor: 3 });
for (const [src, out] of jobs) {
  await page.goto('file:///' + path.join(runRoot, src).replace(/\\/g, '/'));
  // PNG рисуется с margin 8px: пиксель кадра (0,0) = страница (8,8).
  await page.screenshot({ path: path.join(runRoot, out), clip: { x: 18, y: 12, width: 340, height: 24 } });
}
await browser.close();
console.log('crops done');
