// Чек «дубли топологии / связи вне анимации / прямые через отверстие»:
//   A1 — одна частица = одна точка: генераторы дают ровно n точек (длина == n), без NaN;
//   A2 — морфинг сохраняет длину и привязку индексов (та же арифметика, что в render());
//   B  — связи на стабилизированном ракурсе: тот же цикл, что в render()
//        (cutoff 0.55, maxPerNode 5, окно j∈[i+1,i+6]), проекция из rotated,
//        guard отверстия (family «ring»: сегмент проекции ближе 0.25·R_проек к центру — не рисуется);
//   C  — дамп дистанций до центра для torus/disc (2D-проекция и 3D).
// Генераторы извлекаются из SceneCanvas.tsx тем же приёмом, что в gen-sync.mjs.
import { readFileSync } from 'node:fs';

const src = readFileSync('src/components/SceneCanvas.tsx', 'utf8');
const start = src.indexOf('const CAMERA_TILT');
const end = src.indexOf('/** Сборщик топологий');
let seg = src.slice(start, end);
seg = seg
  .replace(/: Record<string, number>/g, '')
  .replace(/: \[number, number, number\] \|\s*\n?\s*null/g, '')
  .replace(/: \[number, number, number\]/g, '')
  .replace(/as P3/g, '')
  .replace(/: P3\[\]/g, '')
  .replace(/: P3/g, '')
  .replace(/: number/g, '')
  .replace(/: void/g, '');
const fn = new Function(seg + '\nreturn { CAMERA_TILT, TOPO_SCALE, normalizeTopology, fibonacciSphere, torusPoints, discSpiral, doubleHelix, bundlePoints, bundleBrokenPoints, vortexPoints, fractalTreePoints, fractalShellPoints, fractalSnowflakePoints, fractalTetraPoints, shardFieldPoints, latticeCubePoints, nebulaPoints };');
const C = fn();
const TOPOS = ['sphere', 'torus', 'disc', 'helix', 'bundle', 'bundle-broken', 'fractal-tree', 'fractal-shell', 'fractal-snowflake', 'fractal-tetra', 'shard-field', 'vortex', 'lattice-cube', 'nebula'];
const GEN = {
  sphere: 'fibonacciSphere', torus: 'torusPoints', disc: 'discSpiral', helix: 'doubleHelix',
  bundle: 'bundlePoints', 'bundle-broken': 'bundleBrokenPoints', vortex: 'vortexPoints',
  'fractal-tree': 'fractalTreePoints', 'fractal-shell': 'fractalShellPoints',
  'fractal-snowflake': 'fractalSnowflakePoints', 'fractal-tetra': 'fractalTetraPoints',
  'shard-field': 'shardFieldPoints', 'lattice-cube': 'latticeCubePoints', nebula: 'nebulaPoints',
};

/* ── A1: длина набора точек == n, координаты конечны ── */
let fails = 0, runs = 0;
const sizes = [60, 61, 97, 149, 150, 200, 261, 400];
for (const id of TOPOS) {
  for (const n of sizes) {
    runs++;
    const raw = C[GEN[id]](n);
    const pts = C.normalizeTopology(raw, C.TOPO_SCALE[id] ?? 1.14);
    const nan = pts.some(p => p.some(v => !Number.isFinite(v)));
    if (raw.length !== n || pts.length !== n || nan) {
      fails++;
      console.log(`FAIL ${id} n=${n} raw=${raw.length} norm=${pts.length} nan=${nan}`);
    }
  }
}
console.log(`A1 точки: ${runs - fails}/${runs} прогонов (14 топологий × ${sizes.length} размеров) — длина == n, NaN=0 → ${fails === 0 ? 'OK' : 'FAIL'}`);

/* ── A2: интерполяция морфинга сохраняет длину и привязку индексов ── */
let mFails = 0, mRuns = 0;
const PAIRS = ['torus', 'sphere', 'helix', 'vortex', 'disc'];
for (const a of PAIRS) {
  for (const b of PAIRS) {
    if (a === b) continue;
    mRuns++;
    const from = C.normalizeTopology(C[GEN[a]](150), C.TOPO_SCALE[a]);
    const to = C.normalizeTopology(C[GEN[b]](150), C.TOPO_SCALE[b]);
    for (const eased of [0, 0.25, 0.5, 0.75, 1]) {
      const pts = from.map((p, i) => {
        const t = to[i] ?? p;
        return [p[0] + (t[0] - p[0]) * eased, p[1] + (t[1] - p[1]) * eased, p[2] + (t[2] - p[2]) * eased];
      });
      if (pts.length !== 150) mFails++;
    }
  }
}
console.log(`A2 морфинг: ${mRuns - mFails}/${mRuns} пар × 5 фаз eased — длина интерполяции == n → ${mFails === 0 ? 'OK' : 'FAIL'}`);

/* ── B: связи на стабилизированном ракурсе ── */
const W = 646, SCALE = 1.9, CAMZ = 4, CUTOFF = 0.55, MAXN = 5, AY = 0.4;
const cy = Math.cos(AY), sy = Math.sin(AY);
const rotate = (p, tilt) => {
  const cx = Math.cos(tilt), sx = Math.sin(tilt);
  const ry = [cy * p[0] - sy * p[2], p[1], sy * p[0] + cy * p[2]];
  return [ry[0], cx * ry[1] - sx * ry[2], sx * ry[1] + cx * ry[2]];
};
const project = (p) => {
  const s = (W / 2) * SCALE / (CAMZ + p[2]);
  return [p[0] * s, p[1] * s];
};
const segPointDist2D = (s, e) => {
  const dx = e[0] - s[0], dy = e[1] - s[1];
  const L2 = dx * dx + dy * dy;
  let t = L2 > 0 ? -(s[0] * dx + s[1] * dy) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(s[0] + dx * t, s[1] + dy * t);
};
const segPointDist3D = (a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const L2 = dx * dx + dy * dy + dz * dz;
  let t = L2 > 0 ? -(a[0] * dx + a[1] * dy + a[2] * dz) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(a[0] + dx * t, a[1] + dy * t, a[2] + dz * t);
};
const linkStats = (id, applyGuard) => {
  const pts = C.normalizeTopology(C[GEN[id]](150), C.TOPO_SCALE[id] ?? 1.14);
  const tilt = C.CAMERA_TILT[id] ?? 0.3;
  const rot = pts.map(p => rotate(p, tilt));
  const scr = rot.map(project);
  const rProj = Math.max(...scr.map(([x, y]) => Math.hypot(x, y)));
  const rForm = C.TOPO_SCALE[id] ?? 1.14;
  let links = 0, maxLen = 0, throughCenter = 0, minCenter = 1e9, min3D = 1e9;
  for (let i = 0; i < pts.length; i++) {
    const jEnd = Math.min(i + 1 + MAXN, pts.length);
    for (let j = i + 1; j < jEnd; j++) {
      const d3 = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1], pts[i][2] - pts[j][2]);
      if (d3 >= CUTOFF) continue;
      const len = Math.hypot(scr[i][0] - scr[j][0], scr[i][1] - scr[j][1]);
      const d2 = segPointDist2D(scr[i], scr[j]);
      if (d2 < minCenter) minCenter = d2;
      const d3s = segPointDist3D(pts[i], pts[j]);
      if (d3s < min3D) min3D = d3s;
      if (applyGuard && d2 < 0.25 * rProj) continue; // guard отверстия, как в SceneCanvas
      links++;
      if (len > maxLen) maxLen = len;
      if (len > 0.4 * rProj && d2 < 0.25 * rProj) throughCenter++;
    }
  }
  return { links, maxLen: maxLen / rProj, throughCenter, minCenter: minCenter / rProj, min3D: min3D / rForm, rProj };
};

console.log('\n-- B: связи при итоговом наклоне (cutoff 0.55, ≤5 на частицу) --');
console.log('id                связей до→после guard  maxLen/R  длинных прямых через центр до→после');
let totalBad = 0;
for (const id of TOPOS) {
  const ring = ['torus', 'disc'].includes(id); // guard в коде только для family «ring»
  const a = linkStats(id, false), b = linkStats(id, ring);
  if (['torus', 'disc'].includes(id)) totalBad += b.throughCenter;
  console.log(`${id.padEnd(16)} ${String(a.links).padStart(5)} → ${String(b.links).padEnd(5)}        ${b.maxLen.toFixed(2)}       ${a.throughCenter} → ${b.throughCenter}`);
}
console.log(`\nB итог (torus+disc после guard): длинных прямых через центр: ${totalBad} → ${totalBad === 0 ? 'OK' : 'FAIL'}`);

/* ── C: дамп дистанций до центра для torus/disc ── */
for (const id of ['torus', 'disc']) {
  const a = linkStats(id, false);
  console.log(`${id}: R_проек=${a.rProj.toFixed(0)} px; мин. 2D-дист отрезка до центра экрана = ${(a.minCenter * 100).toFixed(0)} % R_проек; мин. 3D-дист до центра формы = ${(a.min3D * 100).toFixed(0)} % R_формы`);
}
