// Общий обход прогонов: одно правило и для генератора отчётов, и для подготовки.
// Держим в одном месте, чтобы «какие папки считаются прогонами» не разъезжалось.
import fs from 'node:fs';
import path from 'node:path';

export const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } };
export const isFile = (p) => { try { return fs.statSync(p).isFile() } catch { return false } };

/** Прогоны: runs/<песочница>/<модель>/<прогон>. Папки и файлы на `_` — служебные, не прогоны. */
export function scanRuns(runsDir) {
  const out = [];
  if (!isDir(runsDir)) return out;
  for (const sandbox of fs.readdirSync(runsDir).sort()) {
    if (sandbox.startsWith('_')) continue;
    const sbDir = path.join(runsDir, sandbox);
    if (!isDir(sbDir)) continue;
    for (const model of fs.readdirSync(sbDir).sort()) {
      if (model.startsWith('_')) continue;
      const mDir = path.join(sbDir, model);
      if (!isDir(mDir)) continue;
      for (const name of fs.readdirSync(mDir).sort()) {
        if (name.startsWith('_')) continue;
        const dir = path.join(mDir, name);
        if (!isDir(dir)) continue;
        out.push({ sandbox, model, name, dir, rel: `runs/${sandbox}/${model}/${name}` });
      }
    }
  }
  return out;
}

/** Тест прогона: по имени и по признакам в папке. */
export function detectTest(dir, name) {
  const l = name.toLowerCase();
  if (l.includes('fullstack')) return 'fullstack';
  if (l.includes('backend') || isFile(path.join(dir, 'docker-compose.yml')) || isFile(path.join(dir, 'docker-compose.yaml'))) return 'backend';
  return 'demo';
}

/** Самый свежий mtime в дереве (без служебных папок) — чтобы понимать, устарела ли сборка. */
export function newestMtime(dir, skip = new Set(['node_modules', 'dist', '.git', '.factory', 'acceptance'])) {
  let newest = 0;
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return }
    for (const e of entries) {
      if (skip.has(e.name)) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else { try { const m = fs.statSync(full).mtimeMs; if (m > newest) newest = m; } catch { /* пропускаем */ } }
    }
  };
  walk(dir);
  return newest;
}
