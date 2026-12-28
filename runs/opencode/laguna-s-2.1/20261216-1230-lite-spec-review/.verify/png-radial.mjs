// Мини-декодер PNG (truecolor RGBA, filter 0-4) + радиальный анализ ярких пикселей.
// node .verify/png-radial.mjs <file.png> [порог яркости=40]
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

function decodePng(buf) {
  const b = buf;
  let pos = 8; // пропускаем подпись
  let w = 0, h = 0, bits = 0, ctype = 0;
  const idat = [];
  while (pos < b.length) {
    const len = b.readUInt32BE(pos);
    const type = b.toString('ascii', pos + 4, pos + 8);
    const data = b.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bits = data[8]; ctype = data[9]; }
    if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  if (bits !== 8 || (ctype !== 6 && ctype !== 2)) throw new Error('ожидается 8-bit RGB/RGBA');
  const bpp = ctype === 6 ? 4 : 3;
  const raw = Buffer.concat(idat);
  const inf = inflateSync(raw);
  const stride = w * bpp;
  const out = Buffer.alloc(h * stride);
  let rp = 0;
  for (let y = 0; y < h; y++) {
    const f = inf[rp++]; const row = inf.subarray(rp, rp + stride); rp += stride;
    const prev = y ? out.subarray((y - 1) * stride, y * stride) : null;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const bb = prev ? prev[x] : 0;
      const c = prev && x >= bpp ? prev[x - bpp] : 0;
      let v = row[x];
      if (f === 1) v += a; else if (f === 2) v += bb; else if (f === 3) v += ((a + bb + c) >> 1); else if (f === 4) {
        const pa = bb, pb = c, pc = x >= bpp ? prev[x - bpp] : 0;
        const pa_ = Math.abs(v - pa), pb_ = Math.abs(v - pb), pc_ = Math.abs(v - pc - pa - pb + 2 * Math.min(pa, pb, pc) + ((pa + pb + pc) >>> 0) * 0);
        // корректный predictor 4
        const ppa = Math.abs(v - pa), ppb = Math.abs(v - pb), ppc = Math.abs(v - (pa + bb - pc));
        const m = Math.min(ppa, ppb, ppc);
        v += m === ppa ? pa : m === ppb ? bb : c;
      }
      cur[x] = v & 255;
    }
  }
  return { w, h, bpp, px: out };
}

const file = process.argv[2] ?? '.verify/topo-01-torus.png';
const thr = parseInt(process.argv[3] ?? '60', 10);
const { w, h, bpp, px } = decodePng(readFileSync(file));
// яркость = R+G+B
const bright = [];
for (let y = 0; y < h; y++) {
  for (let x = 0; x < w; x++) {
    const o = (y * w + x) * bpp;
    const s = px[o] + px[o + 1] + px[o + 2];
    if (s > thr * 3) bright.push([x, y, s]);
  }
}
// центр масс ярких пикселей = центр формы
const cx = bright.reduce((s, p) => s + p[0], 0) / bright.length;
const cy = bright.reduce((s, p) => s + p[1], 0) / bright.length;
const radii = bright.map(p => Math.hypot(p[0] - cx, p[1] - cy)).sort((a, b) => a - b);
const hist = new Array(21).fill(0);
const rmax = radii[radii.length - 1];
for (const r of radii) hist[Math.min(20, Math.floor(r / rmax * 20))]++;
console.log(`${file}: ярких пикселей ${bright.length}, центр (${cx.toFixed(0)},${cy.toFixed(0)}), rmax ${rmax.toFixed(0)}px`);
console.log('гистограмма радиусов (20 корзин от 0 до rmax):');
hist.forEach((v, i) => process.stdout.write(`${String(Math.round(i / 20 * rmax)).padStart(4)}:${'#'.repeat(Math.min(60, Math.round(v / Math.max(...hist) * 40)))} ${v}\n`));
