/**
 * `npm run verify` — самодостаточный каскад приёмки прогона (без стенда):
 *   build   — `npm run build` (exit 0);
 *   meta    — meta.json читается, обязательные поля на месте, modes = ["lite"];
 *   form    — двери, README с командами и разделом «Режимы», обязательные файлы, base './', запреты стека;
 *   data    — data.json в корне: форма сцены, срезы src/data совпадают с ним;
 *   journal — .factory/journal.jsonl: хеш-цепочка сходится, типы событий известны;
 *   modes   — lite: dist/ раздаётся из вложенного пути, index и assets отвечают, data.json рядом; full не заказан;
 *   accept  — прокликивание Playwright (spec/ACCEPTANCE.md) со скриншотами в acceptance/.
 * Артефакты: `.verify/verify_<шаг>.json` и `.verify/verify_summary.json` (форма — scripts/verify-schema.mjs),
 * отчёт приёмки — `acceptance/report.json` и `acceptance/REPORT.md`. Код возврата 1 — есть провалы.
 * Средозависимое (браузер) при отсутствии среды — «пропуск» с причиной, не зелёная галочка.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from './static-server.mjs';
import { sync } from './sync-data.mjs';
import { VERIFY_SCHEMA_VERSION, VerifyArtifact, VerifySummary } from './verify-schema.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CASCADE = 'qnc-lite-run-verify/1';
const norm = root.replace(/\\/g, '/');
const runId = norm.includes('/runs/') ? norm.slice(norm.lastIndexOf('/runs/') + 1) : norm.split('/').pop();
const checkedAt = new Date().toISOString();
const steps = [];
const skipBrowser = process.argv.includes('--no-browser');

/** Регистрирует шаг каскада. */
function addStep(id, title, how, facts, problems, skip = null) {
  const status = skip ? 'skip' : problems.length ? 'problem' : 'ok';
  steps.push({ id, title, status, how, facts, problems, skip });
  console.log(`[${status.toUpperCase().padEnd(7)}] ${id} — ${title}${skip ? ` (пропуск: ${skip})` : ''}`);
  for (const p of problems) console.log(`          ! ${p}`);
}

const readJson = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));

// ---------- build ----------
{
  console.log('> npm run build');
  const r = spawnSync(process.platform === 'win32' ? 'npm.cmd run build' : 'npm run build', { cwd: root, encoding: 'utf8', shell: true });
  writeFileSync(join(root, 'build.out'), (r.stdout || '') + (r.stderr || ''));
  const facts = [`exit ${r.status}`, `лог сборки: build.out (не коммитится)`];
  const problems = r.status === 0 ? [] : [`npm run build завершился с кодом ${r.status}`];
  if (existsSync(join(root, 'dist', 'index.html'))) facts.push('dist/index.html собран');
  addStep('build', 'Сборка: npm run build', 'npm run build', facts, problems);
}

// ---------- meta ----------
{
  const facts = [], problems = [];
  try {
    const m = readJson('meta.json');
    for (const k of ['author', 'driver', 'model', 'provider', 'startedAt', 'modes', 'skills', 'setup']) {
      if (m[k] === undefined) problems.push(`meta.json: нет поля ${k}`);
    }
    if (!Array.isArray(m.skills)) problems.push('meta.json: skills должен быть списком');
    if (JSON.stringify(m.modes) !== JSON.stringify(['lite'])) problems.push(`meta.json: modes = ${JSON.stringify(m.modes)}, ожидалось ["lite"]`);
    facts.push(`driver=${m.driver}, model=${m.model}, provider=${m.provider}`, `modes=${JSON.stringify(m.modes)}, skills=${JSON.stringify(m.skills)}`, `finishedAt=${m.finishedAt ?? 'ещё не проставлен'}`);
  } catch (e) {
    problems.push(`meta.json не читается: ${e.message}`);
  }
  addStep('meta', 'Мета прогона', 'meta.json', facts, problems);
}

// ---------- form ----------
{
  const facts = [], problems = [];
  const pkg = readJson('package.json');
  for (const door of ['build', 'lite', 'verify']) {
    if (pkg.scripts?.[door]) facts.push(`дверь npm run ${door}: ${pkg.scripts[door]}`);
    else problems.push(`нет двери npm run ${door}`);
  }
  if (pkg.scripts?.full) problems.push('объявлена дверь full, но задание lite (сервера нет)');
  const readme = existsSync(join(root, 'README.md')) ? readFileSync(join(root, 'README.md'), 'utf8') : '';
  if (!/##\s*Режимы/.test(readme)) problems.push('README.md: нет раздела «Режимы»');
  for (const cmd of ['npm run build', 'npm run lite', 'npm run verify']) if (!readme.includes(cmd)) problems.push(`README.md: не описана команда ${cmd}`);
  if (/cd\s+front\//.test(readme)) problems.push('README.md: старт не из корня прогона');
  for (const f of ['data.json', 'meta.json', 'verdict.md', 'index.html', 'vite.config.ts', 'tsconfig.json', '.gitignore', '.factory/journal.jsonl']) {
    if (!existsSync(join(root, f))) problems.push(`нет файла ${f}`);
  }
  const vite = readFileSync(join(root, 'vite.config.ts'), 'utf8');
  if (!/base:\s*'\.\/'/.test(vite)) problems.push("vite.config.ts: нет base './'");
  else facts.push("vite base './' — пути ассетов относительные");
  const tsc = readJson('tsconfig.json');
  if (tsc.compilerOptions?.strict !== true) problems.push('tsconfig: strict выключен');
  const gi = readFileSync(join(root, '.gitignore'), 'utf8');
  for (const g of ['node_modules/', 'dist/', '*.out', '*.log']) if (!gi.includes(g)) problems.push(`.gitignore: нет ${g}`);
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const banned = Object.keys(deps).filter((d) => /^(three|@mui\/|antd|@react-three|babylonjs|pixi)/.test(d));
  if (banned.length) problems.push(`запрещённые библиотеки: ${banned.join(', ')}`);
  facts.push(`зависимости рантайма: ${Object.keys(pkg.dependencies || {}).join(', ')}`);
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  const src = walk(join(root, 'src'));
  const audio = src.filter((f) => /\.(mp3|wav|ogg|m4a|flac)$/i.test(f));
  if (audio.length) problems.push(`аудиофайлы в src: ${audio.length}`);
  const stubs = src.filter((f) => /\.(ts|tsx|css)$/.test(f)).filter((f) => /\b(TODO|FIXME)\b|not implemented/i.test(readFileSync(f, 'utf8')));
  if (stubs.length) problems.push(`заглушки TODO/FIXME/not implemented: ${stubs.map((f) => relative(root, f)).join(', ')}`);
  facts.push(`исходников в src/: ${src.length}, аудиофайлов ${audio.length}, заглушек ${stubs.length}`);
  facts.push('лицо прогона: одна часть (фронт) в корне — задание lite, бека нет');
  addStep('form', 'Форма прогона: двери, README, структура', 'package.json, README.md, файлы корня', facts, problems);
}

// ---------- data ----------
{
  const facts = [], problems = [];
  try {
    const d = readJson('data.json');
    const req = (cond, msg) => { if (!cond) problems.push(msg); };
    req(Array.isArray(d.nodes) && d.nodes.length === 8, `узлов ${d.nodes?.length}, ожидалось 8`);
    for (const n of d.nodes || []) req(/^NX-0\d$/.test(n.id) && n.name && /^QCH-0\d$/.test(n.channel) && typeof n.voltage === 'number' && typeof n.load === 'number' && /^#[0-9a-f]{6}$/i.test(n.hue), `узел ${n.id}: неполные поля`);
    const pids = (d.presets || []).map((p) => p.label);
    req(JSON.stringify(pids) === JSON.stringify(['Neuronal Calm', 'Synaptic Storm', 'Quantum Drift', 'Core Overclock']), `пресеты: ${pids.join(', ')}`);
    const need = ['sphere', 'torus', 'disc', 'helix', 'bundle', 'bundle-broken', 'fractal-tree', 'fractal-shell', 'fractal-snowflake', 'fractal-tetra', 'shard-field', 'vortex', 'lattice-cube', 'nebula'];
    const tids = (d.topologies || []).map((t) => t.id);
    const miss = need.filter((t) => !tids.includes(t));
    req(miss.length === 0, `нет топологий: ${miss.join(', ')}`);
    req((d.accents || []).length === 7 && d.accents[0].id === 'auto', 'акцентов не 7 или первый не «Авто»');
    req((d.channels || []).length === 2, 'каналов осциллографа не 2');
    req((d.log?.messages || []).length === 12, `сообщений лога ${d.log?.messages?.length}, ожидалось 12`);
    req(d.log?.history === 240, 'история лога не 240');
    const pc = d.scene?.particleCount;
    req(pc && pc.default === 150 && pc.min === 60 && pc.max === 400 && pc.step === 10, 'particleCount не 150 / 60…400 / 10');
    const drift = sync(true);
    req(drift.length === 0, `src/data расходится с data.json: ${drift.join(', ')}`);
    const slices = readdirSync(join(root, 'src', 'data')).filter((f) => f.endsWith('.json'));
    req(slices.length >= 4, 'в src/data меньше 4 JSON');
    const loader = readFileSync(join(root, 'src', 'data', 'load.ts'), 'utf8');
    const lits = loader.match(/import\('\.\/[a-z]+\.json'\)/g) || [];
    req(lits.length >= 4, 'нет ленивой загрузки import() с литеральными путями');
    facts.push(`узлов ${d.nodes.length}, пресетов ${d.presets.length}, топологий ${tids.length}, акцентов ${d.accents.length}, каналов ${d.channels.length}, сообщений лога ${d.log.messages.length}`,
      `частицы: ${pc.default} (${pc.min}…${pc.max}, шаг ${pc.step})`, `срезы src/data: ${slices.join(', ')} — совпадают с data.json`, `import() с литеральным путём: ${lits.length}`);
    if (existsSync(join(root, 'dist', 'data.json'))) {
      req(readFileSync(join(root, 'dist', 'data.json'), 'utf8') === readFileSync(join(root, 'data.json'), 'utf8'), 'dist/data.json отличается от data.json');
      facts.push('dist/data.json = data.json');
    }
  } catch (e) {
    problems.push(`data.json не читается: ${e.message}`);
  }
  addStep('data', 'Данные сцены: data.json и срезы src/data', 'data.json, src/data/*.json, scripts/sync-data.mjs --check', facts, problems);
}

// ---------- journal ----------
{
  const facts = [], problems = [];
  const known = new Set(['run.start', 'plan.cut', 'plan.brief', 'task.status', 'microtask.status', 'role.switch', 'note', 'verify.run', 'verdict', 'error', 'escalation', 'context.event', 'run.end']);
  /** Канонический JSON: ключи отсортированы рекурсивно (так считается хеш события). */
  const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v));
  try {
    const lines = readFileSync(join(root, '.factory', 'journal.jsonl'), 'utf8').split('\n').filter(Boolean);
    let prev = 'genesis';
    const types = {};
    lines.forEach((ln, i) => {
      const e = JSON.parse(ln);
      types[e.type] = (types[e.type] || 0) + 1;
      if (!known.has(e.type)) problems.push(`событие #${e.seq}: неизвестный тип ${e.type}`);
      if (e.seq !== i + 1) problems.push(`событие #${e.seq}: нарушен порядок seq`);
      if (e.prev !== prev) problems.push(`событие #${e.seq}: prev не совпадает с хешем предыдущего`);
      const h = createHash('sha256').update(canon({ seq: e.seq, ts: e.ts, type: e.type, actor: e.actor, data: e.data, prev: e.prev })).digest('hex');
      if (h !== e.hash) problems.push(`событие #${e.seq}: хеш не сходится`);
      prev = e.hash;
    });
    facts.push(`событий ${lines.length}; хеш-цепочка ${problems.length ? 'с расхождениями' : 'сходится'}`, `по типам: ${Object.entries(types).map(([k, v]) => `${k}=${v}`).join(', ')}`);
    if (!types['plan.cut']) problems.push('нет нарезки (plan.cut)');
  } catch (e) {
    problems.push(`журнал не читается: ${e.message}`);
  }
  addStep('journal', 'Журнал прогона', '.factory/journal.jsonl (sha256 канонического события, prev-цепочка)', facts, problems);
}

// ---------- modes + accept ----------
// Вложенный путь как на стенде/Pages: путь прогона от корня репозитория, а вне репозитория — /nested/<папка>/.
const mount = `/${runId.includes('/') ? runId : 'nested/' + runId}/dist/`;
let srv = null;
try {
  const facts = [], problems = [];
  const dist = join(root, 'dist');
  if (!existsSync(join(dist, 'index.html'))) problems.push('нет dist/index.html — режима lite нет');
  else {
    const html = readFileSync(join(dist, 'index.html'), 'utf8');
    const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith('data:'));
    const abs = refs.filter((u) => u.startsWith('/'));
    if (abs.length) problems.push(`ссылки от корня в index.html: ${abs.join(', ')}`);
    srv = await serveStatic({ root: dist, mount });
    const get = async (u) => (await fetch(new URL(u, srv.url))).status;
    const st = await get('');
    if (st !== 200) problems.push(`index.html из вложенного пути: HTTP ${st}`);
    for (const u of refs) {
      const s = await get(u);
      if (s !== 200) problems.push(`${u}: HTTP ${s}`);
    }
    const dj = await get('data.json');
    if (dj !== 200) problems.push(`data.json рядом со сборкой: HTTP ${dj}`);
    facts.push(`lite: статика dist/ раздана из вложенного пути ${mount} — index ${st}, ресурсов из index.html ${refs.length} (все 200: ${problems.length === 0}), data.json ${dj}`);
  }
  facts.push('full: не заказан (задание lite); docker-compose и дверь full не объявлены');
  addStep('modes', 'Режимы: lite открывается из вложенного пути', 'scripts/static-server.mjs + fetch', facts, problems);

  // ---------- accept ----------
  const candidates = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
  const exe = candidates.find((p) => existsSync(p));
  if (skipBrowser) addStep('accept', 'Прокликивание Playwright', 'scripts/accept.mjs', [], [], 'запущено с --no-browser');
  else if (!exe) addStep('accept', 'Прокликивание Playwright', 'scripts/accept.mjs', [], [], 'не найден Chrome/Chromium (задайте CHROME_PATH)');
  else if (!srv) addStep('accept', 'Прокликивание Playwright', 'scripts/accept.mjs', [], [], 'нет сборки для раздачи');
  else {
    const { chromium } = await import('playwright-core');
    const { clickthrough } = await import('./accept.mjs');
    const outDir = join(root, 'acceptance');
    console.log(`> прокликивание: ${srv.url} (${exe})`);
    srv.misses.length = 0;
    const res = await clickthrough({ chromium, executablePath: exe, url: srv.url, outDir, misses: srv.misses });
    const failed = res.steps.filter((s) => !s.ok);
    const report = { run: runId, checkedAt, url: srv.url, browser: exe, viewport: '1280x900', total: res.steps.length, passed: res.steps.length - failed.length, steps: res.steps };
    writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    const md = [`# Приёмка прокликиванием — ${runId}`, '', `Дата: ${checkedAt}. Браузер: Chrome headless, окно 1280×900. Адрес: \`${srv.url}\` (сборка из вложенного пути).`, '', `Итог: **${report.passed}/${report.total}** пунктов без провалов.`, ''];
    for (const s of res.steps) {
      md.push(`## ${s.id} — ${s.ok ? 'OK' : 'ПРОВАЛ'}: ${s.title}`, '');
      for (const f of s.facts) md.push(`- ${f}`);
      if (s.shots.length) md.push('', `Кадры: ${s.shots.map((f) => `[${f}](${f})`).join(', ')}`);
      md.push('');
    }
    writeFileSync(join(outDir, 'REPORT.md'), md.join('\n'));
    addStep('accept', 'Прокликивание Playwright (spec/ACCEPTANCE.md)', 'scripts/accept.mjs → acceptance/report.json, REPORT.md, *.jpg',
      [`пунктов ${report.total}, без провалов ${report.passed}`, `скриншотов: ${res.steps.reduce((a, s) => a + s.shots.length, 0)}`],
      failed.map((s) => `${s.id} ${s.title}: ${s.facts.join('; ')}`));
  }
} finally {
  if (srv) await srv.close();
}

// ---------- артефакты ----------
const vdir = join(root, '.verify');
mkdirSync(vdir, { recursive: true });
for (const s of steps) {
  const art = { schemaVersion: VERIFY_SCHEMA_VERSION, run: runId, step: s.id, checkedAt, status: s.status, how: s.how, facts: s.facts, problems: s.problems, skip: s.skip };
  const ok = VerifyArtifact.safeParse(art);
  if (!ok.success) throw new Error(`verify_${s.id}.json не проходит схему: ${ok.error.message}`);
  writeFileSync(join(vdir, `verify_${s.id}.json`), JSON.stringify(art, null, 2) + '\n');
}
const counts = { ok: 0, problem: 0, skip: 0 };
for (const s of steps) counts[s.status]++;
const summary = {
  schemaVersion: VERIFY_SCHEMA_VERSION,
  run: runId,
  checkedAt,
  cascade: CASCADE,
  status: counts.problem ? 'problem' : counts.skip ? 'skip' : 'ok',
  steps,
  counts,
  problems: steps.flatMap((s) => s.problems.map((p) => `${s.id}: ${p}`)),
};
const ok = VerifySummary.safeParse(summary);
if (!ok.success) throw new Error(`verify_summary.json не проходит схему: ${ok.error.message}`);
writeFileSync(join(vdir, 'verify_summary.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(`\nИтог: ok=${counts.ok} problem=${counts.problem} skip=${counts.skip} → .verify/verify_summary.json`);
process.exit(counts.problem ? 1 : 0);
