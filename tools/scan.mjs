// Общий обход прогонов: одно правило и для генератора отчётов, и для подготовки.
// Держим в одном месте, чтобы «какие папки считаются прогонами» не разъезжалось.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } };
export const isFile = (p) => { try { return fs.statSync(p).isFile() } catch { return false } };

/** Прогоны: runs/<песочница>/<модель>/<прогон>. Папки и файлы на `_` — служебные, не прогоны. */
/**
 * Прогоны, которые лежат в git ЭТОГО чекаута: ключ — `runs/<песочница>/<модель>/<прогон>`.
 * Правило стенда: на площадку уезжает только то, что в git, а на CI чекаут — это main, то есть Pages
 * получает прогоны из main. Прогон из ветки, рабочей копии или чужого дерева не публикуется.
 * git недоступен — возвращаем null: вызывающий решает, что делать, но обязан сказать об этом.
 */
export function trackedRuns(root) {
  const g = spawnSync('git', ['ls-files', 'runs'], { cwd: root, encoding: 'utf8', timeout: 120000 });
  if (g.status !== 0) return null;
  const set = new Set();
  for (const line of (g.stdout || '').split('\n')) {
    const parts = line.trim().split('/');
    if (parts.length >= 4 && parts[0] === 'runs') set.add(parts.slice(0, 4).join('/'));
  }
  return set;
}

/** Относительный путь прогона в git-форме: `runs/<песочница>/<модель>/<прогон>`. */
export function runKey(rel) {
  return String(rel).split(path.sep).join('/').replace(/^\.\//, '');
}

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

/** Файл compose, если он есть. */
export function composeFile(dir) {
  return ['docker-compose.yml', 'docker-compose.yaml'].map((f) => path.join(dir, f)).find(isFile) || null;
}

/**
 * Каталог сборки фронта: `front/dist` (когда частей две) либо `dist` в корне прогона
 * (когда часть одна — демо). Форма прогона — doc/target-run.md.
 */
export function buildDir(dir) {
  for (const base of [path.join(dir, 'front'), dir]) {
    const d = path.join(base, 'dist');
    if (isFile(path.join(d, 'index.html'))) return { dir: d, rel: path.relative(dir, d).replace(/\\/g, '/') };
  }
  return null;
}

/** Папка фронта: `front/` (частей две) либо корень прогона (часть одна). */
export function frontPart(dir) {
  for (const base of [path.join(dir, 'front'), dir]) {
    // Фронт — там, где есть index.html (вход страницы). Одного package.json мало: у серверного
    // прогона он тоже есть, и подготовка принимала бек за фронт, пыталась его «собрать» и писала
    // ложную ошибку «сборка прошла, но сборки фронта нет» (проверено на прогоне qwen).
    if (isFile(path.join(base, 'index.html'))) {
      return { dir: base, rel: path.relative(dir, base).replace(/\\/g, '/') || '.' };
    }
  }
  return null;
}

/** Папка сервера: `back/` (частей две) либо корень прогона (серверный тест). */
export function serverPart(dir) {
  for (const base of [path.join(dir, 'back'), dir]) {
    if (isFile(path.join(base, 'Dockerfile'))) return { dir: base, rel: path.relative(dir, base).replace(/\\/g, '/') || '.' };
  }
  return null;
}

/** Данные сцены одним файлом — в корне прогона. */
export function dataFile(dir) {
  const p = path.join(dir, 'data.json');
  return isFile(p) ? p : null;
}

/** Доступные режимы: lite — есть сборка фронта; full — есть compose. Определяются по факту. */
export function runModes(dir) {
  return { lite: Boolean(buildDir(dir)), full: Boolean(composeFile(dir)) };
}
