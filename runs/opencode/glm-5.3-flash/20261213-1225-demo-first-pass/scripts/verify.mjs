// Машинный каскад приёмки (T10): форма дверей, README, данные, журнал и режимы
// прогона — факты без оценок, каждый шаг оставляет артефакт .verify/verify_*.json,
// сводка — verify_summary.json; обе формы проверяются схемой schema/verify.mjs.
// Прокликивание отдельным шагом вызывает scripts/clickthrough.mjs.
import { spawn } from 'node:child_process';
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'path';
import { VerifyArtifact, VerifySummary, checkVerify } from '../../../../../schema/verify.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const standRoot = path.resolve(root, '../../../..');
const runId = path.relative(standRoot, root).split(path.sep).join('/');
const checkedAt = new Date().toISOString();
const CASCADE = 'qnc-lite-verify-1';
await mkdir(path.join(root, '.verify'), { recursive: true });

/** Команда с таймаутом; код выхода и хвост вывода — в факты шага.
 *  Windows: .cmd-файлы (npm) требуют shell. */
function run(command, timeoutMs = 180_000) {
  return new Promise((resolve) => {
    const child = spawn(command, { cwd: root, shell: true });
    let out = '';
    let tail = '';
    child.stdout.on('data', (d) => {
      out += d;
      tail = out.slice(-400);
    });
    child.stderr.on('data', (d) => {
      out += d;
      tail = out.slice(-400);
    });
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, tail: tail.trim() });
    });
  });
}
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const steps = [];
const problems = [];

/** Шаг каскада: статус по коду выхода/проверкам, факты строками. */
function step(id, title, how, facts, foundProblems, skipReason = null) {
  const status = skipReason ? 'skip' : foundProblems.length ? 'problem' : 'ok';
  steps.push({ id, title, status, how, facts, problems: foundProblems, skip: skipReason });
  for (const p of foundProblems) problems.push(`${id}: ${p}`);
}

// --- 1. Двери прогона ------------------------------------------------------
{
  const f = [];
  const p = [];
  try {
    const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
    for (const door of ['build', 'lite', 'verify']) {
      if (pkg.scripts?.[door]) f.push(`дверь npm run ${door} объявлена: «${pkg.scripts[door]}»`);
      else p.push(`нет двери npm run ${door}`);
    }
  } catch (e) {
    p.push(`package.json не читается: ${e.message}`);
  }
  try {
    const readme = await readFile(path.join(root, 'README.md'), 'utf8');
    if (/npm run (build|lite|verify)/.test(readme)) f.push('README описывает двери сборки и приёмки');
    else p.push('README не упоминает двери npm run build/lite/verify');
  } catch {
    p.push('нет README.md в папке прогона');
  }
  try {
    await readFile(path.join(root, 'index.html'), 'utf8');
    f.push('корневой index.html приложения на месте');
  } catch {
    p.push('нет корневого index.html (точка входа vite)');
  }
  step('doors', 'Двери прогона: build/lite/verify и README', 'package.json, README.md, index.html', f, p);
}

// --- 2. Сборка --------------------------------------------------------------
{
  const r = await run(`${npm} run build`, 240_000);
  const f = [];
  const p = [];
  if (r.code === 0) f.push('npm run build — exit 0');
  else p.push(`npm run build — exit ${r.code}: ${r.tail}`);
  try {
    await readFile(path.join(root, 'dist', 'index.html'), 'utf8');
    f.push('dist/index.html собран');
  } catch {
    p.push('dist/index.html отсутствует после сборки');
  }
  step('build', 'Сборка без ошибок', 'npm run build', f, p);
}

// --- 3. Данные --------------------------------------------------------------
{
  const f = [];
  const p = [];
  try {
    const d = JSON.parse(await readFile(path.join(root, 'data.json'), 'utf8'));
    if (d.nodes?.items?.length === 8) f.push('узлов: 8');
    else p.push(`узлов ${d.nodes?.items?.length}, ожидалось 8`);
    const presets = d.presets?.items ?? [];
    if (presets.length === 4) f.push('пресетов: 4');
    else p.push(`пресетов ${presets.length}, ожидалось 4`);
    const presetFields = ['id', 'label', 'accent', 'topology', 'speed', 'linkDensity', 'pulseHz', 'activeNodes'];
    for (const pr of presets) {
      for (const k of presetFields) {
        if (!(k in pr)) p.push(`пресет ${pr.id ?? '?'} без поля ${k}`);
      }
    }
    if (!p.length && presets.length) f.push('у всех пресетов есть поля id/label/accent/topology/speed/linkDensity/pulseHz/activeNodes');
    const topo = d.topologies?.items ?? [];
    if (topo.length === 14) f.push('топологий: 14, morphMs ' + d.topologies.morphMs);
    else p.push(`топологий ${topo.length}, ожидалось 14`);
    if (d.accents?.items?.length === 7) f.push('акцентов: авто + 6 цветов');
    else p.push(`акцентов ${d.accents?.items?.length}, ожидалось 7 (авто + 6)`);
    if (d.channels?.items?.length === 2) f.push('каналов осциллографа: 2');
    else p.push(`каналов ${d.channels?.items?.length}, ожидалось 2`);
    const pc = d.core?.particleCount;
    if (pc?.min === 60 && pc?.max === 400) f.push('диапазон частиц 60–400');
    else p.push(`диапазон частиц ${JSON.stringify(pc)}, ожидался 60–400`);
    // Сгенерированные файлы src/data — то, что реально читает приложение.
    const expect = {
      nodes: 8,
      presets: 4,
      topologies: 14,
      accents: 7,
      channels: 2,
    };
    for (const [name, count] of Object.entries(expect)) {
      try {
        const g = JSON.parse(await readFile(path.join(root, 'src', 'data', `${name}.json`), 'utf8'));
        const got = g.items?.length ?? null;
        if (got === count) f.push(`src/data/${name}.json: ${count} записей`);
        else p.push(`src/data/${name}.json: ${got} записей, ожидалось ${count}`);
      } catch {
        p.push(`нет сгенерированного src/data/${name}.json`);
      }
    }
  } catch (e) {
    p.push(`data.json не читается: ${e.message}`);
  }
  step('data', 'Данные сцены: узлы, пресеты, топологии, акценты', 'data.json + src/data/*.json', f, p);
}

// --- 4. Журнал прогона ------------------------------------------------------
{
  const r = await run('node ../../../../tools/factory-log.mjs check', 60_000);
  const f = [];
  const p = [];
  if (r.code === 0) f.push('factory-log check — exit 0');
  else p.push(`factory-log check — exit ${r.code}: ${r.tail}`);
  try {
    const lines = (await readFile(path.join(root, '.factory', 'journal.jsonl'), 'utf8'))
      .split('\n')
      .filter((l) => l.trim());
    f.push(`событий в журнале: ${lines.length}`);
  } catch {
    p.push('.factory/journal.jsonl не читается');
  }
  step('journal', 'Журнал прогона без порванной цепочки', 'node tools/factory-log.mjs check', f, p);
}

// --- 5. Режим lite: сборка из вложенного пути -------------------------------
{
  const r = await run(`${npm} run lite`, 240_000);
  const f = [];
  const p = [];
  if (r.code === 0) f.push('npm run lite — exit 0');
  else p.push(`npm run lite — exit ${r.code}: ${r.tail}`);
  try {
    const html = await readFile(path.join(root, 'dist', 'index.html'), 'utf8');
    const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
    if (refs.length && refs.every((x) => !x.startsWith('/') && !/^https?:/.test(x))) {
      f.push(`пути к ресурсам относительные (${refs.length} ссылок, base './')`);
    } else {
      p.push(`абсолютные пути в dist/index.html: ${JSON.stringify(refs.slice(0, 3))}`);
    }
    let missing = 0;
    for (const ref of refs.filter((x) => x.includes('assets/'))) {
      const file = path.join(root, 'dist', ...ref.replace(/^\.?\//, '').split('/'));
      try {
        await readFile(file);
      } catch {
        missing++;
        p.push(`ресурс не собран: ${ref}`);
      }
    }
    if (!missing) f.push('все ресурсы из index.html лежат в dist/');
  } catch (e) {
    p.push(`dist/index.html не читается: ${e.message}`);
  }
  step('modes-lite', 'Режим lite: сборка открывается из вложенного пути', 'npm run lite + разбор dist/index.html', f, p);
}

// --- 6. Прокликивание -------------------------------------------------------
{
  const r = await run('node scripts/clickthrough.mjs', 420_000);
  const f = [];
  const p = [];
  if (r.code === 0) f.push('clickthrough — exit 0');
  else p.push(`clickthrough — exit ${r.code}: ${r.tail}`);
  try {
    const shots = (await readdir(path.join(root, 'acceptance'))).filter((n) => n.startsWith('ct-'));
    f.push(`кадров прокликивания ct-*.png: ${shots.length}`);
    if (shots.length < 20) p.push(`кадров ${shots.length}, ожидалось не меньше 20`);
  } catch {
    p.push('acceptance/ не читается');
  }
  step('clickthrough', 'Прокликивание 20 пунктов ACCEPTANCE', 'node scripts/clickthrough.mjs', f, p);
}

// --- артефакты и сводка -----------------------------------------------------
const counts = {
  ok: steps.filter((s) => s.status === 'ok').length,
  problem: steps.filter((s) => s.status === 'problem').length,
  skip: steps.filter((s) => s.status === 'skip').length,
};
const summaryStatus = counts.problem ? 'problem' : 'ok';

let schemaOk = true;
for (const s of steps) {
  const artifact = {
    schemaVersion: '1',
    run: runId,
    step: s.id,
    checkedAt,
    status: s.status,
    how: s.how,
    facts: s.facts,
    problems: s.problems,
    skip: s.skip,
  };
  const file = path.join(root, '.verify', `verify_${s.id}.json`);
  await writeFile(file, JSON.stringify(artifact, null, 2), 'utf8');
  // Артефакт обязан проходить схему стенда — иначе это не проверка.
  try {
    const raw = JSON.parse(await readFile(file, 'utf8'));
    const v = checkVerify(VerifyArtifact, raw, `verify_${s.id}.json`);
    if (!v.ok) {
      schemaOk = false;
      problems.push(...v.issues);
      console.log(`ПРОВАЛ схемы: ${v.issues.join('; ')}`);
    }
  } catch (e) {
    schemaOk = false;
    problems.push(`${s.id}: артефакт не читается — ${e.message}`);
  }
}
const summary = {
  schemaVersion: '1',
  run: runId,
  checkedAt,
  cascade: CASCADE,
  status: summaryStatus,
  steps,
  counts,
  problems,
};
const summaryFile = path.join(root, '.verify', 'verify_summary.json');
await writeFile(summaryFile, JSON.stringify(summary, null, 2), 'utf8');
try {
  const raw = JSON.parse(await readFile(summaryFile, 'utf8'));
  const v = checkVerify(VerifySummary, raw, 'verify_summary.json');
  if (!v.ok) {
    schemaOk = false;
    console.log(`ПРОВАЛ схемы сводки: ${v.issues.join('; ')}`);
  }
} catch (e) {
  schemaOk = false;
  problems.push(`сводка не читается — ${e.message}`);
}

console.log(
  `каскад ${CASCADE}: ok=${counts.ok} problem=${counts.problem} skip=${counts.skip}` +
    (problems.length ? `; проблемы: ${problems.join('; ')}` : '; проблем нет'),
);
if (!schemaOk || counts.problem > 0) process.exit(1);
