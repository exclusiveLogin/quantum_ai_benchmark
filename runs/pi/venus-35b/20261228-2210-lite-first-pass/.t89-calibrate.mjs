import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
const PORT = 4189, URL = `http://127.0.0.1:${PORT}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const med = (a) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)] || 0; };
const server = spawn('npm', ['run', 'lite', '--', '--port', String(PORT), '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', shell: true });
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
for (let k = 0; k < 60; k++) { try { await page.goto(URL, { waitUntil: 'networkidle', timeout: 2000 }); break; } catch { await sleep(1000); } }
await page.waitForFunction(() => !!window.__qnc, null, { timeout: 30000 });
await sleep(1200);
await page.evaluate(() => { window.__qnc.engine.debugPick = true; });
// все вычисления — в странице, наружу уходят только числа
const snap = () => page.evaluate(() => {
  const LUM = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  const md = (a) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)] || 0; };
  const c = document.querySelector('.scene-panel canvas');
  const off = document.createElement('canvas'); off.width = c.width; off.height = c.height;
  const cx = off.getContext('2d', { willReadFrequently: true }); cx.drawImage(c, 0, 0);
  const d = cx.getImageData(0, 0, off.width, off.height).data;
  const e = window.__qnc.engine;
  const pts = e.debugParticles || [];
  const at = (x, y) => LUM(d, (y * off.width + x) * 4);
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const ix = Math.round(p.x), iy = Math.round(p.y);
    if (ix < 9 || iy < 9 || ix + 9 > off.width || iy + 9 > off.height) { out.push(null); continue; }
    if (pts.some((q, j) => j !== i && Math.hypot(q.x - p.x, q.y - p.y) < 12)) { out.push(null); continue; }
    const vals = []; for (let y = iy - 3; y <= iy + 3; y++) for (let x = ix - 3; x <= ix + 3; x++) vals.push(at(x, y));
    const bg = md(vals), peak = Math.max(...vals);
    if (peak - bg < 30) { out.push(null); continue; }
    let area = 0; for (const l of vals) if (l > bg + 0.6 * (peak - bg)) area++;
    let cnt25 = 0; for (let y = iy - 4; y <= iy + 4; y++) for (let x = ix - 4; x <= ix + 4; x++) if (at(x, y) > bg + 25) cnt25++;
    const ring = []; for (let y = iy - 7; y <= iy + 7; y++) for (let x = ix - 7; x <= ix + 7; x++) { const dd = Math.max(Math.abs(x - ix), Math.abs(y - iy)); if (dd >= 5) ring.push(at(x, y)); }
    const bg2 = md(ring); let cnt12 = 0; for (let y = iy - 7; y <= iy + 7; y++) for (let x = ix - 7; x <= ix + 7; x++) if (at(x, y) > bg2 + 12) cnt12++;
    const thr = bg + 0.5 * (peak - bg); let w = 0;
    for (let x = ix; x <= ix + 4 && at(x, iy) > thr; x++) w++;
    for (let x = ix - 1; x >= ix - 4 && at(x, iy) > thr; x--) w--;
    // площадь по круглому окну r=5 с фиксированным порогом bg+20
    let circ = 0; for (let y = iy - 5; y <= iy + 5; y++) for (let x = ix - 5; x <= ix + 5; x++) { if (Math.hypot(x - ix, y - iy) <= 5 && at(x, y) > bg2 + 20) circ++; }
    out.push({ area, cnt25, cnt12, w, circ, node: p.node, sel: p.sel });
  }
  return { pts: pts.map((p) => ({ node: p.node, sel: p.sel })), out };
});
const collect = async (n) => { const out = []; for (let i = 0; i < n; i++) { out.push(await snap()); await sleep(150); } return out; };
const rest = await collect(10);
await page.evaluate(() => window.__qnc.store.toggleNode(2));
await sleep(500);
const sel = await collect(10);
await page.evaluate(() => window.__qnc.store.toggleNode(2));
console.error("DBG", JSON.stringify({restLen: rest.length, ptsLen: rest[0].pts.length, outLen: rest[0].out.length, nonNull: rest[0].out.filter(Boolean).length, selPts: sel[0].pts.length, selSel: sel[0].pts.filter(p=>p.sel).length, first: rest[0].out.filter(Boolean).slice(0,3)}));
const keys = ['area', 'cnt25', 'cnt12', 'w', 'circ'];
const res = {};
for (let i = 0; i < rest[0].pts.length; i++) {
  const rr = [], ss = [];
  for (const s of rest) { const m = s.out[i]; if (m) rr.push(m); }
  for (const s of sel) { const m = s.out[i]; if (m) ss.push(m); }
  if (rr.length < 7 || ss.length < 7) continue;
  const tag = `${ss[0].sel ? 'SEL' : 'ctl'}-n${ss[0].node}`;
  if (!res[tag]) res[tag] = { n: 0, acc: {} };
  res[tag].n++;
  for (const k of keys) {
    const a = ss.reduce((x, m) => x + m[k], 0) / ss.length / Math.max(1, rr.reduce((x, m) => x + m[k], 0) / rr.length);
    (res[tag].acc[k] ||= []).push(a);
  }
}
const out = {};
for (const [tag, v] of Object.entries(res)) { out[tag] = { n: v.n }; for (const k of keys) out[tag][k] = +med(v.acc[k]).toFixed(2); }
console.log(JSON.stringify(out, null, 1));
await browser.close(); server.kill('SIGTERM');
process.exit(0);
