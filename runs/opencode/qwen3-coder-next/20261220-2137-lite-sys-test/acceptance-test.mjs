// Self-contained browser smoke test: serve dist/ with a tiny static server,
// drive the app with Playwright, capture console errors, then tear everything
// down. One process, no external server lifecycle to babysit.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { chromium } = require('C:/Users/Fox/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright');
import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from 'fs';
import { join, extname } from 'path';

const ROOT = process.cwd();
const DIST = join(ROOT, 'dist');
const PORT = 4174;

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const server = (await import('http')).createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  let filePath = join(DIST, urlPath === '/' ? 'index.html' : urlPath);
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) filePath = join(DIST, 'index.html');
  const data = readFileSync(filePath);
  res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' });
  res.end(data);
});

await new Promise((r) => server.listen(PORT, r));
const URL = `http://localhost:${PORT}/`;
mkdirSync('acceptance', { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });

const errors = [];
const consoleMsgs = [];
page.on('console', (m) => {
  consoleMsgs.push(`${m.type()}: ${m.text()}`);
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

await page.goto(URL, { waitUntil: 'networkidle', timeout: 30000 });
await page.waitForTimeout(1200); // let the rAF loop + widgets settle

const out = { url: URL, errors: [], interactions: [] };

const appTitle = await page.locator('.app-title').innerText().catch(() => null);
out.interactions.push(`rendered: app-title = ${JSON.stringify(appTitle)}`);
const sceneCanvas = page.locator('.scene-zone canvas');
out.interactions.push(`scene canvas present: ${await sceneCanvas.count() === 1}`);
const widgetCanvases = page.locator('.widget canvas');
out.interactions.push(`widget canvases: ${await widgetCanvases.count()}`);
await page.screenshot({ path: 'acceptance/01-initial.png' });

const cards = page.locator('.topology-card');
const nCards = await cards.count();
out.interactions.push(`topology cards: ${nCards}`);
if (nCards > 1) {
  await cards.nth(1).click();
  await page.waitForTimeout(400);
  out.interactions.push(`active card count after click: ${await page.locator('.topology-card.active').count()}`);
}
await page.screenshot({ path: 'acceptance/02-topology.png' });

const beforeTheme = await page.evaluate(() => document.documentElement.dataset.theme);
await page.locator('.theme-toggle').click();
await page.waitForTimeout(200);
const afterTheme = await page.evaluate(() => document.documentElement.dataset.theme);
out.interactions.push(`theme toggled: ${beforeTheme} -> ${afterTheme}`);
await page.screenshot({ path: 'acceptance/03-theme.png' });

const nodeRows = page.locator('.node');
out.interactions.push(`node rows: ${await nodeRows.count()}`);
await nodeRows.nth(2).click();
await page.waitForTimeout(200);
out.interactions.push(`selected node row #3 -> selected class count: ${await page.locator('.node.selected').count()}`);
await page.screenshot({ path: 'acceptance/04-node-select.png' });

const sliders = page.locator('.dock-sliders input[type=range]');
out.interactions.push(`sliders: ${await sliders.count()}`);
const pulse = sliders.nth(2);
await pulse.evaluate((el) => { el.value = '7.5'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForTimeout(200);
out.interactions.push(`pulse slider set`);

await sceneCanvas.first().click({ position: { x: 300, y: 220 } });
await page.waitForTimeout(300);
out.interactions.push(`scene clicked (shockwave)`);
await page.screenshot({ path: 'acceptance/05-click.png' });

const presetBtns = page.locator('.preset-btn');
out.interactions.push(`preset buttons: ${await presetBtns.count()}`);
if (await presetBtns.count() > 0) {
  await presetBtns.nth(0).click();
  await page.waitForTimeout(500);
  out.interactions.push(`applied preset button #1`);
}
await page.screenshot({ path: 'acceptance/06-preset.png' });

out.errors = errors;
out.consoleErrors = consoleMsgs.filter((m) => m.startsWith('error'));
writeFileSync('acceptance/console-report.json', JSON.stringify(out, null, 2));
console.log('RESULT ' + JSON.stringify(out));

await browser.close();
await new Promise((r) => server.close(r));
