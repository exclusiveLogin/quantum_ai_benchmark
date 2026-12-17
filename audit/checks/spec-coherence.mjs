#!/usr/bin/env node
// Проверка связности канона и стенда: то, что раньше жило во временных скриптах.
// Запуск: node audit/checks/spec-coherence.mjs   (внутри tools/selftest.mjs и шагом в .github/workflows/pages.yml;
//          генератор отчётов зовёт её сам — с --no-stand, чтобы не уйти в рекурсию)
//
// ЧТО ПРОВЕРЯЕТСЯ (и что нет):
//   - канон и стенд не разъехались: договоры, имена, ссылки, версии, формулировки;
//   - требуемые компоненты и артефакты на месте: файлы ТЗ, разделы, блоки DoD, пункты приёмок, пробы;
//   - машиночитаемые артефакты читаются: JSON канона, CSV стадий, схема отчётов.
//
// НЕ проверяется: значения и поведение домена (число частиц, тайминги анимаций, формулы, политика кеша,
// очереди и прочее). Это срез DoD-блока и приёмки соответствующего теста — у них есть признак провала
// и вес. Проверка связности, которая лезет в значения, превращается в набор частных случаев.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { ProjectReport, check as schemaCheck } from '../../schema/reports.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const problems = [];
const ok = (msg) => console.log('  ok   ' + msg);
const bad = (msg) => { problems.push(msg); console.log('  НЕТ  ' + msg); };

// 1. JSON канона
console.log('1) JSON канона');
for (const rel of ['spec/settings.json', 'spec-backend/settings.json', 'audit/steps.json', 'package.json']) {
  if (!exists(rel)) { bad(rel + ' отсутствует'); continue; }
  try { JSON.parse(read(rel)); ok(rel); } catch (e) { bad(rel + ': ' + e.message); }
}

// 2. Требование «число частиц — параметр» живёт в своём срезе: канон демо его объявляет,
//    значения и поведение проверяет DoD (01.1) и приёмка. Связность НЕ проверяет значения домена —
//    иначе проверка связности превращается в набор частных случаев.
console.log('2) требование «число частиц — параметр» — в своём срезе');
{
  const gaps = [];
  const pc = JSON.parse(read('spec/settings.json')).scene.particleCount;
  if (typeof pc !== 'object') gaps.push('spec/settings.json: particleCount не параметр, а константа');
  for (const f of ['MATH.md', 'PROMPT.md', 'CLICK-MAP.md', 'ACCEPTANCE.md']) {
    if (!/частиц/.test(read(path.join('spec', f)))) gaps.push(`spec/${f}: нет упоминания регулятора числа частиц`);
  }
  const dod1 = read(path.join('audit', 'dod', '01-composition-and-data.md'));
  if (!/число частиц — параметр ДАННЫХ/i.test(dod1)) gaps.push('DoD 01: нет критерия «число частиц — параметр данных»');
  if (gaps.length) bad('число частиц: ' + gaps.join('; '));
  else ok('число частиц: канон объявляет параметр, значения проверяет DoD 01.1 (связность значений не считает)');
}

// 3. второй тест
console.log('3) серверный тест');
for (const f of ['README.md', 'PROMPT.md', 'DOMAIN.md', 'API.md', 'SECURITY.md', 'ACCEPTANCE.md', 'settings.json']) {
  if (exists(path.join('spec-backend', f))) ok('spec-backend/' + f);
  else bad('spec-backend/' + f + ' отсутствует');
}
const dom = read('spec-backend/DOMAIN.md');
for (const term of ['Core', 'Node', 'Preset', 'Topology', 'Accent', 'Selection', 'TelemetryStream', 'User']) {
  if (dom.includes('`' + term + '`')) ok('DOMAIN.md: агрегат/понятие ' + term);
  else bad('DOMAIN.md: нет понятия ' + term);
}
const sec = read('spec-backend/SECURITY.md');
const snums = new Set([...sec.matchAll(/\| S(\d+) \|/g)].map((m) => Number(m[1])));
const missing = [];
for (let i = 1; i <= 35; i++) if (!snums.has(i)) missing.push(i);
if (missing.length) bad('SECURITY.md: пропущены требования S' + missing.join(', S'));
else ok('SECURITY.md: S1…S35 на месте (35 требований)');

// 3b. третий тест (фронт + бек) и инструменты публикации
console.log('3b) третий тест и публикация');
for (const f of ['README.md', 'PROMPT.md', 'ACCEPTANCE.md']) {
  if (exists(path.join('spec-fullstack', f))) ok('spec-fullstack/' + f);
  else bad('spec-fullstack/' + f + ' отсутствует');
}
const fsText = read('spec-fullstack/PROMPT.md');
for (const [what, rx] of [
  ['данные с API', /из API/i],
  ['вход', /вход/i],
  ['метрики ресурсов', /heap/],
  ['работа без бека', /без сервера|офлайн/i],
  ['дашборд', /дашборд/i],
  ['режимы запуска', /--mode lite/i],
]) {
  if (rx.test(fsText)) ok('PROMPT (третий тест): ' + what);
  else bad('PROMPT (третий тест): нет требования «' + what + '»');
}
for (const f of ['README.md', 'index.html']) {
  if (exists(path.join('dashboard', f))) ok('dashboard/' + f);
  else bad('dashboard/' + f + ' отсутствует');
}
if (exists('.github/workflows/pages.yml')) {
  // Сборка площадки переехала в код (tools/site.mjs) — смотрим и workflow, и скрипт: правило одно.
  const wf = read('.github/workflows/pages.yml') + read(path.join('tools', 'site.mjs'));
  for (const [what, rx] of [['Pages', /deploy-pages/], ['дашборд в сборке площадки', /dashboard.*schema.*reports|'dashboard', 'schema', 'reports'/], ['подготовка в сборке', /npm run (prep|reports)/], ['проверка канона', /spec-coherence/]]) {
    if (rx.test(wf)) ok('pages.yml: ' + what);
    else bad('pages.yml: нет шага «' + what + '»');
  }
} else bad('.github/workflows/pages.yml отсутствует');
{
  const sp = read('spec/PROMPT.md');
  if (/`lite`/.test(sp) && /data\.json/.test(sp)) ok('spec/PROMPT.md: режим lite и данные из data.json');
  else bad('spec/PROMPT.md: нет режима lite и требования data.json');
}
if (exists(path.join('doc', 'run-modes.md'))) ok('doc/run-modes.md: режимы запуска и паритет');
else bad('doc/run-modes.md отсутствует');
for (const cmd of ['reports', 'dash']) {
  const scripts = JSON.parse(read('package.json')).scripts || {};
  if (scripts[cmd]) ok('npm run ' + cmd + ' объявлена');
  else bad('нет команды npm run ' + cmd);
}
{
  const scripts = JSON.parse(read('package.json')).scripts || {};
  // Обязательные команды стенда должны быть. Лишние — не порок: связность проверяет наличие,
  // а не запрещает добавлять своё (запрет превращал проверку в набор частных случаев).
  const required = ['reports', 'dash', 'bundle', 'prep', 'predash'];
  const missing = required.filter((s) => !scripts[s]);
  if (missing.length) bad('package.json: нет обязательных команд стенда: ' + missing.join(', '));
  else ok('package.json: обязательные команды стенда объявлены (' + required.join(', ') + ')');
  if (scripts.prep && scripts.predash) ok('prep объявлен и повешен на predash: dash соберёт проекты сам');
  else bad('нет prep/predash — dash не соберёт проекты и отчёты перед запуском');
  if (/prepare\.mjs/.test(String(scripts.prep || ''))) ok('prep указывает на tools/prepare.mjs');
  else bad('prep не указывает на tools/prepare.mjs');
}
for (const [where, rel] of [['spec-backend/PROMPT.md', 'spec-backend/PROMPT.md'], ['spec-fullstack/PROMPT.md', 'spec-fullstack/PROMPT.md']]) {
  if (/docker compose up/i.test(read(rel))) ok(where + ': требует подъём через docker compose');
  else bad(where + ': нет требования подъёма через docker compose');
}
// требование «собрать и фронт, и бек» + режимы + вход должны быть сказаны прямо в каноне
{
  const fsPrompt = read('spec-fullstack/PROMPT.md');
  if (/Обязательный состав/.test(fsPrompt) && /и фронт, и бек/.test(fsPrompt)) ok('spec-fullstack/PROMPT.md: «собрать и фронт, и бек» сказано прямо');
  else bad('spec-fullstack/PROMPT.md: нет явного «собрать и фронт, и бек»');
  for (const [what, rx] of [['lite', /--mode lite|`lite`/], ['full', /--mode full|`full`/]]) {
    if (rx.test(fsPrompt)) ok('spec-fullstack/PROMPT.md: режим ' + what + ' в каноне');
    else bad('spec-fullstack/PROMPT.md: нет режима ' + what);
  }
  const fsAcc = read('spec-fullstack/ACCEPTANCE.md');
  if (/## G\. Режимы запуска/.test(fsAcc)) ok('spec-fullstack/ACCEPTANCE.md: раздел G про режимы и связку');
  else bad('spec-fullstack/ACCEPTANCE.md: нет раздела про режимы запуска');
  const bePrompt = read('spec-backend/PROMPT.md');
  if (/Регистрация и вход обязательны/.test(bePrompt) && /\/auth\/login/.test(bePrompt)) ok('spec-backend/PROMPT.md: вход/регистрация обязательны прямо');
  else bad('spec-backend/PROMPT.md: нет явного требования входа/регистрации');
  for (const [what, rx] of [['токены (S1…S8)', /^\| S1 \||^\| S8 \|/m], ['пароли (S9…S11)', /^\| S9 \|/m],
                            ['инъекции (S12…S17)', /^\| S12 \|/m], ['права и владение (S18…S22)', /^\| S18 \|/m]]) {
    if (rx.test(read('spec-backend/SECURITY.md'))) ok('SECURITY.md: ' + what);
    else bad('SECURITY.md: нет раздела про ' + what);
  }
}

// 4. блоки DoD
console.log('4) блоки DoD');
const auditReadme = read('audit/README.md');
const dodFiles = fs.readdirSync(path.join(ROOT, 'audit', 'dod')).filter((f) => /^\d\d-/.test(f));
for (const f of dodFiles) {
  if (auditReadme.includes(f)) ok('audit/README.md ссылается на ' + f);
  else bad('audit/README.md не ссылается на ' + f);
}

// 5. run-matrix.csv читается машиной (разбор с учётом кавычек: поля с запятыми в кавычках)
console.log('5) run-matrix.csv');
const splitCsvLine = (line) => {
  const out = []; let cur = ''; let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
};
const lines = read('orchestrators/run-matrix.csv').trim().split(/\r?\n/);
const header = splitCsvLine(lines[0]).length;
const badRows = [];
lines.slice(1).forEach((l, i) => { const n = splitCsvLine(l).length; if (n !== header) badRows.push(`строка ${i + 2}: ${n} вместо ${header}`); });
if (badRows.length) bad('CSV не парсится — ' + badRows.join('; '));
else ok(`CSV парсится: ${lines.length - 1} строк по ${header} колонок`);
if (!lines.some((l) => l.startsWith('be-spec-freeze'))) bad('в CSV нет стадий серверного теста');
else ok('в CSV есть стадии серверного теста');

// 6. команды из package.json
console.log('6) канонические команды');
const scripts = JSON.parse(read('package.json')).scripts || {};
for (const [name, cmd] of Object.entries(scripts)) {
  const raw = String(cmd);
  if (!raw.startsWith('node ')) { ok(`npm run ${name} -> ${raw} (не файл: вызывается через npm)`); continue }
  const target = raw.replace(/^node\s+/, '').split(/\s+/)[0];
  if (exists(target)) ok(`npm run ${name} -> ${target}`);
  else bad(`npm run ${name} -> ${target} не найден`);
}

// 7. отчёты: каскад собирается, финальный артефакт проходит схему, дашборд читает только его
console.log('7) отчёты и дашборд');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rep-'));
  // --no-stand обязателен: генератор отчётов сам зовёт эту проверку для состояния канона,
  // и без флага они уходят в бесконечную цепочку друг за другом (900+ процессов node на живом хосте)
  const p = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'reports.mjs'), '--out', tmp, '--no-stand'],
    { encoding: 'utf8', timeout: 120000, env: { ...process.env, BENCH_NO_STAND: '1' } });
  const idx = path.join(tmp, 'index.json');
  if (p.status !== 0) bad('генератор отчётов упал: ' + ((p.stderr || p.stdout || '')).slice(0, 200));
  else if (!fs.existsSync(idx)) bad('отчёты не собрались: нет index.json');
  else {
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(idx, 'utf8')); } catch (e) { bad('index.json не читается: ' + e.message); }
    if (raw) {
      const v = schemaCheck(ProjectReport, raw, 'reports/index.json');
      if (v.ok) ok(`финальный артефакт проходит схему (прогонов ${v.data.counts.runs})`);
      else bad('финальный артефакт не проходит схему: ' + v.issues[0]);
      const runs = raw.runs || [];
      const badLink = runs.filter((r) => r.build.link && !r.build.hasDist);
      if (badLink.length) bad('ссылка на демо без сборки: ' + badLink.map((r) => r.name).join(', '));
      else ok('ссылки на демо только там, где сборка есть');
      const brokenBuild = runs.filter((r) => r.build.hasDist && r.build.nestedOk === false && r.build.link);
      if (brokenBuild.length) bad('ссылка на сборку, которая не открывается из вложенного пути: ' + brokenBuild.map((r) => r.name).join(', '));
      else ok('ссылки только на сборки, открывающиеся из вложенного пути');
      // Связка (тест fullstack) обязана работать в режиме lite — значит её фронт публикуется.
      // Прежнее правило «серверное статикой не публикуется» отменено: серверный тест без сборки
      // фронта ссылки не получает, а у связки ссылка должна быть.
      const link = runs.filter((r) => r.test === 'fullstack');
      const linkNoRef = link.filter((r) => r.build.hasDist && !r.build.link);
      if (linkNoRef.length) bad('у связки есть сборка, но нет ссылки: ' + linkNoRef.map((r) => r.name).join(', '));
      else ok(`связка публикуется статикой (режим lite): прогонов ${link.length}`);
      const beLink = runs.filter((r) => r.test === 'backend' && r.build.link);
      if (beLink.length) bad('серверный прогон без фронта получил ссылку: ' + beLink.map((r) => r.name).join(', '));
      else ok('серверный прогон без фронта ссылки не получает («нужен сервер»)');
      // путь ссылки обязан совпадать с путём публикации: манифест пишет подготовка, workflow читает
      const siteFile = path.join(ROOT, 'reports', 'site.json');
      const wf = read('.github/workflows/pages.yml');
      if (!wf.includes('site.json')) bad('workflow не читает манифест публикации reports/site.json');
      else ok('workflow читает манифест публикации');
      if (!fs.existsSync(siteFile)) bad('нет reports/site.json — публиковать нечего и нечего сверять');
      else {
        let site = null;
        try { site = JSON.parse(fs.readFileSync(siteFile, 'utf8')); } catch (e) { bad('site.json не читается: ' + e.message); }
        if (site) {
          const links = runs.filter((r) => r.build.link).map((r) => r.build.link).sort();
          const pub = (site.publish || []).map((e) => (typeof e === 'string' ? e : e.rel)).sort();
          const same = links.length === pub.length && links.every((l, i) => l === pub[i]);
          if (same) ok(`манифест публикации совпадает со ссылками отчёта (${pub.length})`);
          else bad('манифест публикации не совпадает со ссылками: ' + JSON.stringify(pub) + ' vs ' + JSON.stringify(links));
        }
      }
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}
for (const f of [path.join('dashboard', 'index.html'), path.join('dashboard', 'app.js'), path.join('dashboard', 'styles.css')]) {
  if (exists(f)) ok('дашборд: ' + f);
  else bad('нет файла дашборда: ' + f);
}
if ((JSON.parse(read('package.json')).dependencies || {}).zod) ok('zod объявлен в зависимостях');
else bad('zod не объявлен в зависимостях (схемы без него не проверить)');
if (exists(path.join('schema', 'reports.mjs'))) ok('схемы: schema/reports.mjs');
else bad('нет схем: schema/reports.mjs');

// 8. стадии третьего теста в матрице
console.log('8) стадии третьего теста');
const csv = read('orchestrators/run-matrix.csv');
for (const st of ['fs-data-from-api', 'fs-auth', 'fs-metrics', 'fs-offline-run', 'fs-dashboard']) {
  if (csv.includes(st)) ok('стадия ' + st);
  else bad('в матрице нет стадии ' + st);
}

// 9. записи о решениях (ADR): есть, пронумерованы, упомянуты в своём README
console.log('9) ADR');
if (exists(path.join('doc', 'adr', 'README.md'))) {
  const adrReadme = read(path.join('doc', 'adr', 'README.md'));
  const adrFiles = fs.readdirSync(path.join(ROOT, 'doc', 'adr')).filter((f) => /^\d{4}-.+\.md$/.test(f)).sort();
  if (!adrFiles.length) bad('doc/adr: нет ни одной записи');
  else ok(`doc/adr: записей ${adrFiles.length}`);
  for (const f of adrFiles) {
    const num = f.slice(0, 4);
    if (adrReadme.includes(num)) ok(`ADR ${num} упомянуто в doc/adr/README.md`);
    else bad(`ADR ${f} не упомянуто в doc/adr/README.md`);
    const body = read(path.join('doc', 'adr', f));
    for (const [what, rx] of [['статус', /^Статус:/m], ['контекст', /^## Контекст/m], ['решение', /^## Решение/m], ['следствия', /^## Следствия/m]]) {
      if (!rx.test(body)) bad(`${f}: нет раздела «${what}»`);
    }
  }
  // решение по дашборду должно быть связано из его README
  if (read(path.join('dashboard', 'README.md')).includes('adr/0002')) ok('dashboard/README.md ссылается на ADR-0002');
  else bad('dashboard/README.md не ссылается на ADR-0002 (дашборд — общий компонент)');
} else bad('doc/adr/README.md отсутствует');

// 10. эскалации: сигнал host-agnostic, решает роль — это должно быть записано в стенде
console.log('10) эскалации: кто решает');
{
  const rules = read(path.join('orchestrators', 'rules.md'));
  if (/## 9\. Эскалации/.test(rules)) ok('rules.md: §9 «эскалации — кто решает»');
  else bad('rules.md: нет раздела про эскалации и кто решает');
  if (/needs_environment/.test(rules) && /needs_decision/.test(rules) && /ambiguity/.test(rules)) ok('rules.md: разобраны виды эскалаций');
  else bad('rules.md: не разобраны виды эскалаций');
  if (/драйвер/i.test(rules) && /не Hermes|другой драйвер|opencode/i.test(rules)) ok('rules.md: сказано, что делать при другом драйвере');
  else bad('rules.md: не сказано, кто решает, если прогон ведёт не Hermes');
  const fl = read(path.join('tools', 'factory-log.mjs'));
  if (/escalations: cmdEscalations/.test(fl)) ok('factory-log: команда escalations');
  else bad('factory-log: нет команды escalations');
  if (/brief: cmdBrief/.test(fl) && /plan\.brief/.test(fl)) ok('factory-log: команда brief и событие plan.brief для плана dev');
  else bad('factory-log: нет команды brief / события plan.brief');
  const rl = read(path.join('doc', 'run-log.md'));
  if (/#<seq>/.test(rl)) ok('run-log.md: как записывается ответ на эскалацию');
  else bad('run-log.md: не сказано, как записывается ответ');
  if (/plan\.brief/.test(rl) && /\bbrief --id\b/.test(rl)) ok('run-log.md: документирован инженерный бриф лида для dev');
  else bad('run-log.md: не документирован brief / plan.brief');
  const cutDocs = [rl, read(path.join('RUN.md')), read(path.join('orchestrators', 'rules.md'))];
  if (cutDocs.every((t) => /слайс-копи/.test(t) && /редуцировать/.test(t))) ok('нарезка: общая нарезка — слайс-копия ТЗ по существу (без выдумки и редукции)');
  else bad('нарезка не требует, чтобы план был слайс-копией ТЗ без редукции');
  if (cutDocs.every((t) => /субагент/.test(t) && /контекста оркестратора/.test(t) && /карт/.test(t))) ok('нарезка: учёт шардирования для субагента, самодостаточный контекст и карта задач');
  else bad('нарезка не учитывает шардирование под субагента, самодостаточность и карту задач');
  if (/План лида для исполнителя/.test(rules) && /не в `plan\.md`/.test(rules) && /doing/.test(rules) && /spec\//.test(rules)) {
    ok('rules.md: описан обязательный brief лида в .factory/tasks/ до doing (и в одном окне тоже) и сверка с spec/');
  } else {
    bad('rules.md: не описан обязательный brief лида в .factory/tasks/ до doing или сверка с spec/');
  }
  if (/orchestrators\//.test(read('AGENTS.md')) && /orchestrators\//.test(read('RUN.md')) && /можешь ли[\s\S]{0,40}оркестр/i.test(read('RUN.md'))) ok('вход: сразу отсылает в orchestrators/ для проверки возможности и способа оркестрации');
  else bad('во входе нет прямой отсылки в orchestrators/ для проверки оркестрации');
  if (/escalation/.test(read(path.join('runs', 'README.md')))) ok('runs/README.md: правило про эскалации');
  else bad('runs/README.md: нет правила про эскалации');
}

// 11. нет рекурсии между проверкой и генератором: проверка зовёт генератор, генератор зовёт проверку
console.log('11) нет рекурсии проверка <-> генератор');
{
  const rep = read(path.join('tools', 'reports.mjs'));
  const self = read(path.join('audit', 'checks', 'spec-coherence.mjs'));
  if (rep.includes('--no-stand') && rep.includes('BENCH_NO_STAND')) ok('reports: вложенный вызов отключает проверку канона (--no-stand)');
  else bad('reports: нет разрыва рекурсии (--no-stand) — генератор и проверка уйдут в цепочку');
  if (self.includes("'--no-stand'")) ok('spec-coherence: зовёт генератор с --no-stand');
  else bad('spec-coherence: зовёт генератор без --no-stand — рекурсия вернётся');
  // поведение: вложенный вызов обязан быть быстрым, а не плодить цепочку
  const t0 = Date.now();
  const q = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'reports.mjs'), '--out',
    fs.mkdtempSync(path.join(os.tmpdir(), 'nostand-')), '--no-stand'],
    { encoding: 'utf8', timeout: 60000, env: { ...process.env, BENCH_NO_STAND: '1' } });
  const dt = Date.now() - t0;
  if (q.status === 0 && dt < 15000) ok(`вложенный вызов генератора завершается сам (${(dt / 1000).toFixed(1)}с)`);
  else bad(`вложенный вызов генератора не завершился сам: код ${q.status}, ${(dt / 1000).toFixed(1)}с — похоже на рекурсию`);
}

// 12. правило «сборка открывается из вложенного пути» соблюдается механически:
// битую сборку не публикуем, отмечаем проблемой и не даём ссылку (дефект чужого прогона — не провал стенда)
console.log('12) правило вложенного пути: битую сборку не публикуем и не ссылаемся');
{
  const walk = (dir, depth = 0) => {
    if (depth > 5) return [];
    let out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('_') || e.name === 'node_modules') continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) out = out.concat(walk(full, depth + 1));
      else if (e.name === 'index.html' && path.basename(dir) === 'dist') out.push(full);
    }
    return out;
  };
  const builds = walk(path.join(ROOT, 'runs'));
  const broken = builds.filter((f) => /(?:src|href)="\//.test(fs.readFileSync(f, 'utf8')));
  const okBuilds = builds.length - broken.length;
  ok(`сборок: ${builds.length} (открываются из вложенного пути: ${okBuilds}, с ресурсами от корня: ${broken.length})`);
  if (broken.length) {
    // правило: такие сборки обязаны быть без ссылки, с проблемой в отчёте и вне манифеста публикации
    const idx = path.join(ROOT, 'reports', 'index.json');
    const site = path.join(ROOT, 'reports', 'site.json');
    if (!fs.existsSync(idx) || !fs.existsSync(site)) bad('нет отчётов/манифеста — правило нечем проверить (запусти npm run reports)');
    else {
      const rep = JSON.parse(fs.readFileSync(idx, 'utf8'));
      const pub = (JSON.parse(fs.readFileSync(site, 'utf8')).publish || []).map((e) => (typeof e === 'string' ? e : e.rel));
      const brokenNames = broken.map((f) => path.relative(path.join(ROOT, 'runs'), path.dirname(path.dirname(f))).replace(/\\/g, '/'));
      const withLink = rep.runs.filter((r) => brokenNames.includes(`${r.sandbox}/${r.model}/${r.name}`) && r.build.link);
      if (withLink.length) bad('битая сборка со ссылкой: ' + withLink.map((r) => r.name).join(', '));
      else ok('битые сборки без ссылки');
      const inPub = pub.filter((rel) => brokenNames.some((n) => rel === `runs/${n}/`));
      if (inPub.length) bad('битая сборка попала в манифест публикации: ' + inPub.join(', '));
      else ok('битые сборки не публикуются');
      const unmarked = rep.runs.filter((r) => brokenNames.includes(`${r.sandbox}/${r.model}/${r.name}`) && !r.problems.some((x) => x.includes('от корня')));
      if (unmarked.length) bad('битая сборка не отмечена проблемой: ' + unmarked.map((r) => r.name).join(', '));
      else ok('битые сборки отмечены проблемой в отчёте');
    }
  }
  if (read(path.join('spec', 'PROMPT.md')).includes("base: './'")) ok('spec/PROMPT.md: требует относительные пути (base ./)');
  else bad('spec/PROMPT.md: не требует относительных путей — сборка сломается при публикации');
  if (/19\)\s*(?:\[(?:lite|full|оба)\]\s*)?Сборка открывается ИЗ СВОЕЙ ПАПКИ/.test(read(path.join('spec', 'ACCEPTANCE.md')))) ok('spec/ACCEPTANCE.md: пункт про открытие из своей папки');
  else bad('spec/ACCEPTANCE.md: нет пункта про открытие сборки из вложенного пути');
}

// 13. метаинфа прогона: есть, с источником, незаполненное честно помечено; дашборд группирует по моделям
console.log('13) метаинфа прогона и группировка по моделям');
{
  const idx = path.join(ROOT, 'reports', 'index.json');
  if (!fs.existsSync(idx)) bad('нет reports/index.json — мету не проверить (npm run reports)');
  else {
    const rep = JSON.parse(fs.readFileSync(idx, 'utf8'));
    const runs = rep.runs || [];
    const noMeta = runs.filter((r) => !r.meta);
    if (noMeta.length) bad('в отчёте нет метаинфы: ' + noMeta.map((r) => r.name).join(', '));
    else ok(`метаинфа есть у всех прогонов (${runs.length})`);
    const FIELDS = ['author', 'driver', 'model', 'startedAt', 'finishedAt', 'skills', 'setup', 'note'];
    const badField = runs.filter((r) => r.meta && FIELDS.some((k) => !r.meta[k] || !['meta', 'journal', 'folder', 'placeholder'].includes(r.meta[k].src)));
    if (badField.length) bad('метаинфа без источника значения: ' + badField.map((r) => r.name).join(', '));
    else ok('у каждого поля меты указан источник (meta/journal/folder/placeholder)');
    const lying = runs.filter((r) => {
      const hasFile = fs.existsSync(path.join(ROOT, 'runs', r.sandbox, r.model, r.name, 'meta.json'));
      return !hasFile && r.meta.author.src !== 'placeholder';
    });
    if (lying.length) bad('автор показан без meta.json (выдумка): ' + lying.map((r) => r.name).join(', '));
    else ok('без meta.json автор помечен как незаполненный, а не выдуман');
  }
  // Профиль заказывает пользователь, а режимы подтверждает аудит. Проверяем всю цепочку: правило в
  // каноне, сверка «заказано / доставлено» в отчёте, машинная проба стека и три состояния в дашборде.
  const trDoc = read(path.join('doc', 'target-run.md'));
  if (/Что заказывает пользователь/.test(trDoc) && /Самодостаточность прогона/.test(trDoc)) {
    ok('канон: заказ (тест) называет пользователь, прогон самодостаточен');
  } else bad('канон не описывает заказ (тест) и самодостаточность прогона');
  if (/"modes"/.test(read(path.join('doc', 'run-meta.md')))) ok('канон: заказ профиля записывается в мете (modes)');
  else bad('канон не требует записывать заказ профиля в мете');
  // Проверки формы живут в машинном каскаде (tools/verify.mjs), отчёт их ЧИТАЕТ — страж смотрит на каскад.
  const verifySrc = read(path.join('tools', 'verify.mjs'));
  if (/ordered/.test(read(path.join('tools', 'reports.mjs'))) && /связка заказана без full/.test(verifySrc) && /серверный тест без docker-compose/.test(verifySrc)) ok('каскад: заказ профиля и обязательные режимы по тесту');
  else bad('каскад не сверяет заказ профиля с обязательными режимами теста');
  if (/заявленный режим не доставлен/.test(verifySrc)) ok('каскад: заказанный режим обязан быть доставлен');
  else bad('каскад не проверяет, доставлен ли заказанный режим');
  if (/attack\.mjs/.test(read(path.join('audit', 'run.mjs')))) ok('аудит: серверный стек проверяется машинной пробой');
  else bad('аудит не проверяет серверный стек машинно (attack.mjs)');
  if (/preflight/.test(read(path.join('tools', 'run.mjs')))) ok('инструмент: предполётная проверка full (--preflight)');
  else bad('нет предполётной проверки для full');
  const dashSrc = read(path.join('dashboard', 'app.js'));
  if (/проверен аудитом/.test(dashSrc) && /не заказан/.test(dashSrc)) ok('дашборд: заказано / доставлено / по аудиту');
  else bad('дашборд не различает заказ, факт и подтверждение аудитом');
  const allRuns = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports', 'index.json'), 'utf8')).runs || [];
  const noModes = allRuns.filter((r) => !r.audit.modes || !r.audit.modes.lite || !r.audit.modes.full);
  if (noModes.length) bad('у прогонов нет режимов аудита: ' + noModes.map((r) => r.name).join(', '));
  else ok('у каждого прогона есть режимы аудита (проверен / провален / не проверялся)');

  // Провайдер модели — желательное поле меты: без него два прогона «одной модели» несравнимы.
  if (/provider/.test(read(path.join('doc', 'run-meta.md')))) ok('канон меты: провайдер модели (желательно)');
  else bad('doc/run-meta.md не описывает поле provider');
  if (/provider/.test(read(path.join('tools', 'meta.mjs')))) ok('инструмент меты: провайдер заполняется');
  else bad('tools/meta.mjs не умеет заполнять provider');
  if (/provider/.test(read(path.join('dashboard', 'app.js')))) ok('дашборд: провайдер показан рядом с моделью');
  else bad('дашборд не показывает провайдера');

  // Тема и вход: требование живёт в ТЗ связки, критерий — в блоке дизайна DoD.
  const fsTz = read(path.join('spec-fullstack', 'PROMPT.md'));
  if (/Форма входа — оверлей/.test(fsTz)) ok('ТЗ связки: форма входа задана (оверлей, не отдельный документ)');
  else bad('ТЗ связки не задаёт форму входа');
  if (/Оформление входа — по общей теме/.test(fsTz)) ok('ТЗ связки: оформление входа в общей теме');
  else bad('ТЗ связки не требует оформления входа в теме');
  const dodUx = read(path.join('audit', 'dod', '05-ux-and-visual.md'));
  if (/Тема, оверлеи и вход/.test(dodUx) && /5\.40/.test(dodUx) && /5\.41/.test(dodUx)) ok('DoD: тема, оверлеи и вход — критерии на месте');
  else bad('DoD не описывает тему, оверлеи и вход');
  if (/один набор переменных/.test(read(path.join('spec', 'PROMPT.md')))) ok('ТЗ демо: тема — набор переменных, оверлеи в теме');
  else bad('ТЗ демо не говорит, что тема — переменные');

  // Уборка за собой: правило в каноне, обязательность в ТЗ, критерий в DoD, проба в аудите.
  if (/Уборка за собой обязательна/.test(read(path.join('doc', 'target-run.md')))) ok('канон: команда сносит стек при любом коде выхода');
  else bad('канон не требует уборки за собой');
  const tzClean = [path.join('spec-fullstack', 'PROMPT.md'), path.join('spec-backend', 'PROMPT.md')]
    .map((f) => read(f)).filter((t) => /Уборка за собой обязательна/.test(t)).length;
  if (tzClean === 2) ok('ТЗ: уборка обязательна и у серверного теста, и у связки');
  else bad(`ТЗ требует уборку в ${tzClean} из 2 файлов (сервер, связка)`);
  if (/Уборка за собой при любом коде выхода/.test(read(path.join('audit', 'dod', '12-runtime-and-ops.md')))) ok('DoD: уборка за собой — 12.24');
  else bad('DoD не требует уборки за собой');
  if (/cleanup\.mjs/.test(read(path.join('audit', 'run.mjs')))) ok('аудит: уборка проверяется машинной пробой');
  else bad('аудит не проверяет уборку (проба cleanup)');
  if (/startedByUs/.test(read(path.join('audit', 'attack.mjs')))) ok('аудит: проба стека сносит за собой то, что подняла');
  else bad('проба стека не убирает за собой');

  // Анонимный вход: требование в ТЗ и приёмке связки, критерии — в DoD.
  const tzAnon = read(path.join('spec-fullstack', 'PROMPT.md'));
  if (/Анонимный вход одной кнопкой/.test(tzAnon) && /Плашка анонимного режима/.test(tzAnon)) ok('ТЗ связки: анонимный вход одной кнопкой и плашка режима');
  else bad('ТЗ связки не требует анонимного входа одной кнопкой и плашки');
  const accAnon = read(path.join('spec-fullstack', 'ACCEPTANCE.md'));
  if (/C6\)/.test(accAnon) && /C7\)/.test(accAnon) && /C8\)/.test(accAnon)) ok('приёмка связки: анонимный вход, плашка, путь назад (C6-C8)');
  else bad('приёмка связки не проверяет анонимный вход');
  const dodAnon = read(path.join('audit', 'dod', '13-fullstack-and-publishing.md'));
  if (/Анонимный вход \(full\)/.test(dodAnon) && /13\.29/.test(dodAnon) && /13\.30/.test(dodAnon) && /13\.31/.test(dodAnon)) ok('DoD: анонимный вход и плашка — 13.29-13.31');
  else bad('DoD не описывает анонимный вход и плашку');
  const designAnon = read(path.join('spec', 'DESIGN.md'));
  if (/не должны перекрывать элементы UI/.test(designAnon) && /не перекрывает элементы UI/.test(tzAnon) && /не перекрывает элементы UI/.test(accAnon) && /13\.35/.test(dodAnon)) {
    ok('канон и DoD: служебные плашки не перекрывают элементы UI (13.35)');
  } else {
    bad('канон или DoD не запрещают перекрытие элементов UI плашкой (DESIGN, PROMPT, ACCEPTANCE, 13.35)');
  }

  // Взрослая инфраструктура: режимы в README, очередь в каноне, ТЗ, DoD, приёмках и пробе стека.
  const rd = read(path.join('README.md'));
  if (/Что нужно для взрослой оценки/.test(rd) && /RabbitMQ/.test(rd) && /Postgres 16/.test(rd)) ok('README: режимы и взрослая инфраструктура объявлены (включая очередь)');
  else bad('README не объявляет взрослую инфраструктуру и очередь');
  if (/RabbitMQ/.test(read(path.join('doc', 'target-run.md')))) ok('канон формы: очередь — часть стека full');
  else bad('канон формы не называет очередь в стеке full');
  const bkTz = read(path.join('spec-backend', 'PROMPT.md'));
  if (/RabbitMQ/.test(bkTz) && /воркер/.test(bkTz)) ok('ТЗ серверного теста: очередь и воркер, а не синхронная запись');
  else bad('ТЗ серверного теста не требует очередь и воркер');
  if (/E7\)/.test(read(path.join('spec-fullstack', 'ACCEPTANCE.md'))) && /D7\)/.test(read(path.join('spec-backend', 'ACCEPTANCE.md')))) ok('приёмки: очередь проверяется у сервера и в связке (D7, E7)');
  else bad('приёмки не проверяют очередь');
  if (/10\.25/.test(read(path.join('audit', 'dod', '10-backend-architecture.md')))) ok('DoD: очередь в стеке и в работе — 10.25');
  else bad('DoD не описывает очередь');
  if (/hasQueue/.test(read(path.join('audit', 'attack.mjs')))) ok('аудит: состав стека проверяется вместе с очередью');
  else bad('аудит не проверяет очередь в составе стека');
  // Критерии DoD: id уникальны (дубль затирает критерий в балле — так и было: 7.9-7.12 дважды)
  // и число критериев сходится с тем, что написано в README.
  {
    const dodIds = [];
    for (const f of fs.readdirSync(path.join(ROOT, 'audit', 'dod')).filter((x) => /^\d\d-.*\.md$/.test(x))) {
      for (const line of read(path.join('audit', 'dod', f)).split(/\r?\n/)) {
        const m = line.match(/^\|\s*(\d+\.\d+)\s*\|(.*)\|\s*$/);
        if (!m) continue;
        const cols = m[2].split('|').map((c) => c.trim());
        if (!['BLOCKER', 'MAJOR', 'MINOR'].includes(cols[cols.length - 1].replace(/[*\s]/g, ''))) continue;
        dodIds.push(m[1]);
      }
    }
    const dup = [...new Set(dodIds.filter((id, i) => dodIds.indexOf(id) !== i))];
    if (dup.length) bad('в DoD дубли id критериев (критерий выпадет из балла): ' + dup.join(', '));
    else ok(`критерии DoD: ${dodIds.length}, id уникальны`);
    // Счётчик в README читаем без регулярки: слово «пункт» и цифры перед ним (в формулировках бывает
    // «пунктов приёмки» и «пункта приёмки», а перенос строки ломал старую проверку — она молча пропускала).
    const readmeText = read(path.join('README.md'));
    const isDig = (ch) => ch >= '0' && ch <= '9';
    let inReadme = null;
    {
      const at = readmeText.indexOf('пункт');
      let j = at - 1, num = '';
      while (j >= 0 && !isDig(readmeText[j])) j--;
      while (j >= 0 && isDig(readmeText[j])) { num = readmeText[j] + num; j--; }
      inReadme = num || null;
    }
    if (!inReadme) bad('в README не найден счётчик критериев приёмки — проверка счётчика не сработала');
    else if (Number(inReadme) !== dodIds.length) bad(`в README ${inReadme} пунктов, а критериев ${dodIds.length}`);
    else ok(`число критериев сходится с README (${dodIds.length})`);
  }

  // Запрет подглядывать в чужие прогоны: правило для исполнителя, канон формы и машинная проба.
  const agents = read(path.join('AGENTS.md'));
  if (/Не подглядывать в чужие прогоны/.test(agents)) ok('канон: исполнителю запрещено подглядывать в чужие прогоны');
  else bad('канон не запрещает подглядывать в чужие прогоны');
  if (/Чужие прогоны не читаем/.test(read(path.join('doc', 'target-run.md')))) ok('канон формы: чужой прогон — не источник задания');
  else bad('канон формы не говорит, что чужой прогон не читаем');
  if (/foreign-runs\.mjs/.test(read(path.join('audit', 'run.mjs')))) ok('аудит: подглядывание ловится машинной пробой');
  else bad('аудит не ловит подглядывание (проба foreign-runs)');
  if (/Подглядывание в чужой прогон/.test(read(path.join('audit', 'dod', '08-anti-gaming.md')))) ok('DoD: подглядывание названо игрой (8.18)');
  else bad('DoD не называет подглядывание игрой');

  // Единый dev-доступ: стандарт есть, на него ссылаются канон и ТЗ, критерии и приёмки его несут.
  const std = fs.existsSync(path.join(ROOT, 'doc', 'dev-credentials.md')) ? read(path.join('doc', 'dev-credentials.md')) : '';
  if (/observer@qnc\.local/.test(std) && /POSTGRES_PASSWORD/.test(std) && /RABBITMQ_DEFAULT_PASS/.test(std)) ok('стандарт dev-доступа: инфраструктура и демо-аккаунт объявлены');
  else bad('нет стандарта dev-доступа (doc/dev-credentials.md) с инфраструктурой и демо-аккаунтом');
  if (/dev-credentials\.md/.test(read(path.join('doc', 'target-run.md')))) ok('канон формы ссылается на единый dev-доступ');
  else bad('канон формы не ссылается на dev-credentials');
  const specsCred = [path.join('spec-backend', 'PROMPT.md'), path.join('spec-fullstack', 'PROMPT.md')]
    .filter((f) => /dev-credentials\.md/.test(read(f))).length;
  if (specsCred === 2) ok('ТЗ сервера и связки ссылаются на единый dev-доступ');
  else bad(`на dev-credentials ссылаются ${specsCred} из 2 ТЗ`);
  if (/12\.25/.test(read(path.join('audit', 'dod', '12-runtime-and-ops.md'))) && /Единое правило пароля/.test(read(path.join('audit', 'dod', '11-security.md'))) && /5\.43/.test(read(path.join('audit', 'dod', '05-ux-and-visual.md')))) ok('DoD: единый доступ — 12.25, правило пароля — 11.11, поля входа — 5.43');
  else bad('DoD не описывает единый dev-доступ, правило пароля и поля входа');
  if (/E6\)/.test(read(path.join('spec-backend', 'ACCEPTANCE.md'))) && /E8\)/.test(read(path.join('spec-fullstack', 'ACCEPTANCE.md')))) ok('приёмки: единый доступ проверяется у сервера и в связке (E6, E8)');
  else bad('приёмки не проверяют единый dev-доступ');
  if (/credentials\.mjs/.test(read(path.join('audit', 'run.mjs')))) ok('аудит: единый dev-доступ проверяется машинной пробой');
  else bad('аудит не проверяет единый dev-доступ');

  // Сборка и пересоздание: правило во флагах (канон, ТЗ), критерий в DoD, проверка в приёмках.
  if (/--force-recreate/.test(read(path.join('doc', 'target-run.md'))) && /pull_policy: build/.test(read(path.join('doc', 'target-run.md')))) ok('канон: подъём собирает и пересоздаёт (флаги и pull_policy)');
  else bad('канон не требует --build/--force-recreate и pull_policy: build');
  const specsRe = [path.join('spec-backend', 'PROMPT.md'), path.join('spec-fullstack', 'PROMPT.md')]
    .filter((f) => /--force-recreate/.test(read(f))).length;
  if (specsRe === 2) ok('ТЗ сервера и связки: команда подъёма собирает и пересоздаёт');
  else bad(`флаги подъёма указаны в ${specsRe} из 2 ТЗ`);
  if (/12\.26/.test(read(path.join('audit', 'dod', '12-runtime-and-ops.md')))) ok('DoD: сборка и пересоздание — 12.26');
  else bad('DoD не описывает сборку и пересоздание');
  if (/E7\)/.test(read(path.join('spec-backend', 'ACCEPTANCE.md'))) && /E9\)/.test(read(path.join('spec-fullstack', 'ACCEPTANCE.md')))) ok('приёмки: правка кода доезжает (E7, E9)');
  else bad('приёмки не проверяют, что правка кода доезжает');

  // Лицо прогона: одна папка, и в ней названо, статика это (lite) или стек (full).
  const faceCanon = read(path.join('doc', 'target-run.md'));
  if (/лицо прогона названо \*\*явно\*\*/i.test(faceCanon) && /Заданий два/.test(faceCanon)
      && /front\/`.+back\//s.test(faceCanon)) ok('канон: одна папка, фронт и бек, заданий два');
  else bad('канон не описывает одну папку с фронтом и беком и два задания');
  if (/лицо названо явно/.test(read(path.join('RUN.md'))) || /Папка одна/.test(read(path.join('RUN.md')))) ok('RUN.md: одна папка и объявленное лицо прогона');
  else bad('RUN.md не требует объявленного лица прогона');
  const faces = [['spec/PROMPT.md', /пакет фронта/], ['spec-backend/PROMPT.md', /пакет бека/],
    ['spec-fullstack/PROMPT.md', /пакет связки/]];
  const okFaces = faces.filter(([f, re]) => re.test(read(path.join(f)))).length;
  if (okFaces === 3) ok('три текста — пакеты DoD (фронт, бек, связка), не три задания');
  else bad(`пакет DoD назван в ${okFaces} из 3 текстов`);
  if (/14\.22/.test(read(path.join('audit', 'dod', '14-run-modes-and-parity.md')))) ok('DoD: одна папка и объявленное лицо — 14.22');
  else bad('DoD не требует объявленного лица прогона');

  // Приёмка: у каждого пункта всех трёх канонов назван режим. Иначе «обязательны целиком» читается как
  // «и серверное в lite тоже» — а в lite сервера нет и проверять нечего.
  {
    const accs = [path.join('spec', 'ACCEPTANCE.md'), path.join('spec-backend', 'ACCEPTANCE.md'),
      path.join('spec-fullstack', 'ACCEPTANCE.md')];
    const badAcc = [];
    for (const f of accs) {
      const acc = read(f);
      const items = [...acc.matchAll(/^([A-Z]?\d+)\)/gm)].map((m) => m[1]);
      const labeled = [...acc.matchAll(/^([A-Z]?\d+)\)\s*\[(lite|full|оба|стек)\]/gm)].map((m) => m[1]);
      const missing = items.filter((i) => !labeled.includes(i));
      if (missing.length) badAcc.push(`${f}: без пометки ${missing.length} (${missing.slice(0, 6).join(', ')})`);
    }
    if (badAcc.length) bad('в приёмках не у всех пунктов назван режим: ' + badAcc.join('; '));
    else ok('во всех трёх приёмках у каждого пункта назван режим (lite / full / оба)');
  }

  // Заказ = тест, а не отдельный вопрос про режимы: у приглашения есть слот теста, режимы — следствие.
  const runMd = read(path.join('RUN.md'));
  if (/агент <[^>]+>, модель <[^>]+>, задание <lite\|full>/.test(runMd.replace(/\s+/g, ' '))) ok('RUN.md: приглашение содержит слот задания lite|full');
  else bad('RUN.md: в приглашении нет слота задания (агент, модель, lite|full)');
  if (/Про режимы не спрашивай/.test(runMd)) ok('RUN.md: режимы не выспрашиваются — их задаёт тест');
  else bad('RUN.md не говорит, что режимы не выспрашиваются у человека');
  if (/<задание>-<короткая-заметка>/.test(runMd)) ok('RUN.md: задание входит в имя папки прогона');
  else bad('RUN.md: имя папки прогона без задания');
  if (/Заказ пользователя — это задание/.test(read(path.join('doc', 'target-run.md')))) ok('канон: заказ — это задание lite или full');
  else bad('канон не говорит, что заказ — это задание');

  // Контракт команд: канон и каждое ТЗ называют двери одними именами и старт из корня прогона.
  {
    const doors = ['npm run build', 'npm run lite', 'npm run full', 'npm run verify'];
    const trD = read(path.join('doc', 'target-run.md'));
    const missCanon = doors.filter((d) => !trD.includes(d));
    if (!missCanon.length && /из корня прогона/.test(trD)) ok('канон: контракт дверей и старт из корня прогона');
    else bad('канон не описывает контракт дверей: нет ' + (missCanon.join(', ') || 'правила «из корня прогона»'));
    if (/dist\/` и `node_modules\/` прогона в репозиторий не попадают/.test(trD)) ok('канон: сборку и зависимости в git не кладём');
    else bad('канон не запрещает класть dist/ и node_modules/ в git');
    const need = [['spec/PROMPT.md', ['npm run build', 'npm run lite']],
      ['spec-backend/PROMPT.md', ['npm run build']],
      ['spec-fullstack/PROMPT.md', ['npm run build', 'npm run lite', 'npm run full']]];
    const noDoors = [];
    for (const [f, ds] of need) {
      const t = read(path.join(f));
      for (const d of ds) if (!t.includes(d)) noDoors.push(`${f}: ${d}`);
      if (!/из корня прогона/.test(t)) noDoors.push(`${f}: нет правила «из корня прогона»`);
    }
    if (noDoors.length) bad('в ТЗ нет контракта дверей: ' + noDoors.join('; '));
    else ok('ТЗ всех трёх тестов: двери и старт из корня прогона названы');
    const runT = read(path.join('RUN.md'));
    if (/двери\s+ровно под этими именами/.test(runT.replace(/\s+/g, ' '))) ok('RUN.md: двери прогона названы контрактно');
    else bad('RUN.md не называет двери прогона контрактно');
    const d12 = read(path.join('audit', 'dod', '12-runtime-and-ops.md'));
    if (/12\.20/.test(d12) && /12\.27/.test(d12)) ok('DoD: двери (12.20) и «в git не сборка» (12.27)');
    else bad('DoD не покрывает контракт дверей и гигиену git');
  }

  // Публикация и ширина блоков: сборка площадки в коде, версия ассетов, у блоков верхняя граница.
  {
    const gaps = [];
    const site = read(path.join('tools', 'site.mjs'));
    if (!/styles\.css/.test(site) || !/\?v=/.test(site)) gaps.push('сборка площадки не версионирует ассеты — кеш покажет старое');
    // Абсолютный --out раньше склеивался с корнем (path.join) и сборка молча не собиралась: путь разрешаем.
    if (!/path\.resolve\(ROOT, args\[outArg/.test(site)) gaps.push('--out не разрешается относительно корня — абсолютный путь сломает сборку площадки');
    if (/fs\.rmSync\(/.test(site)) gaps.push('уборка площадки через fs.rmSync — на OneDrive он молча не удаляет, в сборку поедет старое');
    const wf = read(path.join('.github', 'workflows', 'pages.yml'));
    if (!/node tools\/site\.mjs/.test(wf)) gaps.push('workflow собирает площадку не скриптом (правила публикации уехали в YAML)');
    const css = read(path.join('dashboard', 'styles.css'));
    if (!/\.runs > \.run \{[^}]*max-width/.test(css)) gaps.push('у карточки списка нет верхней границы ширины — тянется резиной');   // [^}]*: правило может переноситься по строкам
    // Карточки в ряду одной высоты: прижатая к контенту карточка даёт рваный низ, и свечение при ховере
    // обводит излом — сетка должна растягивать карточку по ряду.
    if (/\.runs > \.run \{[^}]*align-self:\s*start/.test(css)) gaps.push('карточка списка прижата к контенту (align-self: start) — низ рваный, свечение обводит излом');
    if (!/\.runs \{[^}]*align-items:\s*stretch/.test(css)) gaps.push('у списка карточек нет align-items: stretch — высоты в ряду разойдутся');
    if (!/minmax\(440px, 560px\)/.test(css)) gaps.push('у блоков страницы прогона нет верхней границы ширины');
    const scripts = JSON.parse(read('package.json')).scripts || {};
    if (!scripts.site) gaps.push('нет команды npm run site');
    if (!/тянется резиной/.test(read(path.join('tools', 'selftest.mjs')))) gaps.push('самопроверка не ловит резиновую ширину блоков');
    if (!/верхняя граница/i.test(read(path.join('audit', 'dod', '14-run-modes-and-parity.md')))) gaps.push('в DoD 14 не сказано про верхнюю границу ширины блоков');
    if (!/\?v=<хеш>/.test(read(path.join('audit', 'dod', '13-fullstack-and-publishing.md')))) gaps.push('в DoD 13 нет требования версионировать ассеты публикации');
    if (gaps.length) bad('публикация и ширина: ' + gaps.join('; '));
    else ok('публикация и ширина: ассеты версионированы, сборка в коде, у блоков есть верхняя граница');
  }

  // На площадку уезжает только то, что в git этого чекаута (на CI чекаут — main).
  {
    const gaps = [];
    const scan = read(path.join('tools', 'scan.mjs'));
    if (!/export function trackedRuns/.test(scan)) gaps.push('нет общего правила trackedRuns — что уезжает на площадку');
    if (!/export function runKey/.test(scan)) gaps.push('нет приведения пути прогона к git-форме');
    const prep = read(path.join('tools', 'prepare.mjs'));
    if (!/trackedRuns\(ROOT\)/.test(prep)) gaps.push('подготовка площадки не фильтрует прогоны по git');
    const rep = read(path.join('tools', 'reports.mjs'));
    if (!/trackedRuns\(ROOT\)/.test(rep)) gaps.push('отчёт не фильтрует прогоны по git — карточка из ветки уехала бы на Pages');
    const wf = read(path.join('.github', 'workflows', 'pages.yml'));
    if (!/refs\/heads\/main/.test(wf)) gaps.push('деплой не ограничен push в main');
    const tr = read(path.join('doc', 'target-run.md'));
    if (!/только прогоны, которые лежат в git/.test(tr)) gaps.push('канон не говорит, что на площадку уезжает только git-содержимое');
    const d13 = read(path.join('audit', 'dod', '13-fullstack-and-publishing.md'));
    if (!/из git этого чекаута/.test(d13)) gaps.push('в DoD 13 нет требования публиковать только прогоны из git');
    if (gaps.length) bad('площадка: ' + gaps.join('; '));
    else ok('площадка: на Pages уезжают только прогоны из git этого чекаута (на CI — main), деплой только с main');
  }

  // Оси не смешивать: тестов три (demo/backend/fullstack), режимов два (lite/full).
  {
    const gaps = [];
    const m = read(path.join('doc', 'mission.md'));
    if (!/Заданий два/.test(m) || !/`lite` и `full`/.test(m)) gaps.push('в миссии не сказано, что заданий два (lite, full)');
    if (!/Режимов доставки два/.test(m) || !/`lite` и `full`/.test(m)) gaps.push('в миссии не сказано, что режимов два (lite, full)');
    if (!/блок DoD/.test(m)) gaps.push('в миссии связка не названа блоком DoD');
    // Действующие тексты не называют режимы тестами. История (runs/, CHANGELOG) — не в счёт.
    const live = ['README.md', 'doc/target-run.md', 'doc/run-modes.md', 'doc/mission.md', 'AGENTS.md', 'RUN.md'];
    const mixed = [];                       // не «bad»: это имя занято функцией вывода — затру её, и страж упадёт
    for (const f of live) {
      if (!exists(f)) continue;
      if (/три режима|трёх режимах|3 режима/i.test(read(f).replace(/\s+/g, ' '))) mixed.push(f);
    }
    if (mixed.length) gaps.push('«три режима» в действующих текстах: ' + mixed.join(', '));
    const axesDocs = read(path.join('doc', 'target-run.md')) + read('README.md');
    if (!/Заданий два/.test(axesDocs)) gaps.push('канон формы и README не называют два задания');
    if (/три теста/i.test(axesDocs)) gaps.push('в каноне формы или README снова три теста как задания');
    if (gaps.length) bad('оси: ' + gaps.join('; '));
    else ok('оси разведены: заданий два (lite, full), пакетов DoD много, «трёх режимов» в действующих текстах нет');
    const modesDoc = read(path.join('doc', 'run-modes.md'));
    const bePrompt = read(path.join('spec-backend', 'PROMPT.md'));
    if (/Сервис фронта обязателен всегда/.test(modesDoc) && /пакет бека/.test(bePrompt) && /пакет связки/.test(read(path.join('spec-fullstack', 'PROMPT.md')))) ok('full — весь продукт со фронтом; бек и связка — пакеты, не задания');
    else bad('full снова можно прочитать как сервер без фронта');
    if (/единственное определение режимов/.test(modesDoc) && /Ложное чтение/.test(modesDoc) && /Ложное чтение/.test(read('README.md'))) ok('ложное чтение «сервер = режим full» названо и закрыто');
    else bad('ложное чтение «сервер = режим full» снова можно принять за развилку');
    const readme = read('README.md');
    const agents = read('AGENTS.md');
    if (/Режимы не спрашиваются/.test(readme) && /Роль не спрашивается/.test(readme)
        && /Режимы не спрашиваются/.test(agents) && /Роль не спрашивается/.test(agents)) ok('вход: роль и режимы не спрашиваются');
    else bad('во входе снова можно спросить роль или режим');
  }

  // Автор и заказ: из git или вопрос, догадок нет.
  {
    const gaps = [];
    const meta = read(path.join('tools', 'meta.mjs'));
    if (!/function gitIdentity\(/.test(meta)) gaps.push('утилита меты не берёт личность из git');   // скобка: иначе «gitIdentityX» пройдёт как совпадение по префиксу
    if (!/'config', k/.test(meta)) gaps.push('нет чтения git-личности (user.name / user.email)');
    if (!/Enter — из git/.test(meta)) gaps.push('вопрос об авторе не предлагает git-личность');
    if (!/автор не указан/.test(meta)) gaps.push('без автора утилита молчит вместо прямого предупреждения');
    // Документы переносят строки по вёрстке — сверяем по нормализованному тексту, а не по сырому.
    const doc = read(path.join('doc', 'run-meta.md')).replace(/\s+/g, ' ');
    if (!/из git или спрашивается у пользователя/.test(doc)) gaps.push('канон меты не говорит, откуда берётся автор');
    if (!/Спросить, а не догадаться/.test(doc)) gaps.push('в каноне меты нет правила «спросить, а не догадаться»');
    for (const f of ['spec/PROMPT.md', 'spec-backend/PROMPT.md', 'spec-fullstack/PROMPT.md']) {
      if (!read(path.join(...f.split('/'))).includes('ЧЕГО НЕ ЗНАЕШЬ — СПРОСИ')) gaps.push('ТЗ ' + f + ' не требует спрашивать вместо догадок');
    }
    if (!/вопросов, а не догадок/.test(read(path.join('audit', 'dod', '07-process-and-log.md')))) gaps.push('в DoD 7 нет требования спрашивать вместо догадок');
    if (gaps.length) bad('автор и заказ: ' + gaps.join('; '));
    else ok('автор и заказ: автор из git или вопрос, режимы спрашивают, догадок нет');
  }

  // Миссия проекта: зачем стенд, что собираем и что дальше — в README и в каноне миссии.
  {
    const gaps = [];
    const m = read(path.join('doc', 'mission.md'));
    for (const n of ['следование ТЗ', 'детерминистичность', 'эволюционно', 'Armory Specs', 'ранкинг']) {
      if (!m.includes(n)) gaps.push('канон миссии не называет: ' + n);
    }
    const r = read('README.md');
    if (!r.includes('doc/mission.md')) gaps.push('в README нет ссылки на канон миссии');
    if (!/Armory Specs/.test(r)) gaps.push('в README не назван Armory Specs');
    if (!/детерминистичн/i.test(r)) gaps.push('в README нет оси детерминистичности');
    if (!read(path.join('doc', 'README.md')).includes('mission.md')) gaps.push('в индексе доков нет mission.md');
    if (gaps.length) bad('миссия: ' + gaps.join('; '));
    else ok('миссия: следование ТЗ и детерминистичность, эволюционная статистика, ранкинг и Armory Specs');
  }

  // Связность ≠ соответствие: канон разводит вопросы, каскад показывает оба ответа.
  {
    const gaps = [];
    const vdoc = read(path.join('doc', 'verify.md'));
    if (!vdoc.includes('Связность ≠ соответствие')) gaps.push('канон не разводит связность и соответствие');
    if (!/про\s+\*{0,2}устройство стенда/.test(vdoc)) gaps.push('канон не говорит, что связность — про устройство стенда');
    const vtool = read(path.join('tools', 'verify.mjs'));
    if (!vtool.includes('связность канона и стенда')) gaps.push('каскад зовёт уровень стенда «уровнем стенда» — путает два вопроса');
    if (!/compliant/.test(vtool)) gaps.push('каскад не считает, сколько прогонов отвечают требованиям');
    const app = read(path.join('dashboard', 'app.js'));
    if (!/отвечают/.test(app)) gaps.push('страница проверок не показывает, сколько прогонов отвечают требованиям');
    if (gaps.length) bad('связность и соответствие: ' + gaps.join('; '));
    else ok('связность и соответствие разведены: стенд связан, прогоны отвечают требованиям — разные ответы');
  }

  // Раскладка дашборда: фиксированная ширина и центрирование — в стилях, каноне и проверке.
  {
    const gaps = [];
    const css = read(path.join('dashboard', 'styles.css'));
    if (!/--maxw:/.test(css)) gaps.push('в стилях нет переменной --maxw (фиксированная ширина контейнера)');
    if (!/margin: 20px auto 40px/.test(css)) gaps.push('страница прогона не центрируется');
    if (!/repeat\(auto-fill, minmax/.test(css)) gaps.push('список прогонов не сетка карточек');
    if (!/@media \(max-width: 720px\)/.test(css)) gaps.push('нет раскладки под телефон');
    const d14 = read(path.join('audit', 'dod', '14-run-modes-and-parity.md'));
    if (!/фиксированную ширину/i.test(d14)) gaps.push('в DoD 14 нет требования про фиксированную ширину дашборда');
    const st = read(path.join('tools', 'selftest.mjs'));
    if (!/центрирован/.test(st)) gaps.push('самопроверка не проверяет центрирование страницы прогона');
    if (gaps.length) bad('раскладка дашборда: ' + gaps.join('; '));
    else ok('раскладка дашборда: фиксированная ширина, центрирование, сетки — в стилях, каноне и проверке');
  }

  // Каскад проверок: одна команда, две области, артефакты по схеме, три слоя с границей видимости.
  {
    const gaps = [];
    const vdoc = read(path.join('doc', 'verify.md'));
    for (const n of ['verify_meta', 'verify_form', 'verify_summary', 'auditor_verdict', 'judge_verdict', 'ranking.json']) {
      if (!vdoc.includes(n)) gaps.push('канон проверок не называет ' + n);
    }
    const vtool = read(path.join('tools', 'verify.mjs'));
    if (!vtool.includes('.verify')) gaps.push('каскад не пишет артефакты в папку .verify прогона');
    if (!vtool.includes("'reports'") || !vtool.includes('verify.json')) gaps.push('каскад не собирает корневой агрегат reports/verify.json');
    if (!/runs/.test(vtool)) gaps.push('каскад не обходит прогоны в корне');
    const scripts = JSON.parse(read('package.json')).scripts || {};
    for (const c of ['verify', 'audit', 'judge']) if (!scripts[c]) gaps.push('нет команды npm run ' + c);
    const vschema = read(path.join('schema', 'verify.mjs'));
    for (const n of ['VerifySummary', 'VerifyStand', 'AuditorVerdict', 'Ranking']) {
      if (!vschema.includes('export const ' + n)) gaps.push('нет схемы ' + n);
    }
    const d16 = read(path.join('audit', 'dod', '16-run-form-and-artifacts.md'));
    if (!/двери прогона/i.test(d16)) gaps.push('DoD 16 не про двери прогона');
    if (!/data\.json/.test(d16)) gaps.push('DoD 16 не про данные сцены');
    const d17 = read(path.join('audit', 'dod', '17-check-layers.md'));
    if (!/глобальный DoD/i.test(d17)) gaps.push('DoD 17 не про скрытый глобальный DoD');
    if (!/ранкинг/i.test(d17)) gaps.push('DoD 17 не про ранкинг');
    for (const f of ['spec/PROMPT.md', 'spec-backend/PROMPT.md', 'spec-fullstack/PROMPT.md']) {
      if (!read(path.join(...f.split('/'))).includes('npm run verify')) gaps.push('ТЗ ' + f + ' не требует каскад verify');
    }
    const app = read(path.join('dashboard', 'app.js'));
    if (!app.includes('#/verify')) gaps.push('в дашборде нет страницы проверок стенда');
    const auditLayer = read(path.join('tools', 'audit-layer.mjs'));
    if (!/findings/.test(auditLayer) || !/DoD/.test(auditLayer)) gaps.push('аудитор не следит за правилом видимости DoD');
    const tr = read(path.join('doc', 'target-run.md'));
    if (!tr.includes('verify_')) gaps.push('канон формы прогона не требует артефактов каскада');
    if (gaps.length) bad('каскад проверок: ' + gaps.join('; '));
    else ok('каскад проверок: одна команда, две области, артефакты по схеме, три слоя');
  }

  // Границы проверок: связность не лезет в значения домена, у каждого среза свой владелец в DoD.
  {
    const gaps = [];
    const coh = read(path.join('audit', 'checks', 'spec-coherence.mjs'));
    if (!coh.includes('НЕ проверяется')) gaps.push('в проверке связности не объявлено, что она НЕ проверяет');
    // Признак — из частей: иначе страж находит сам себя (уже третий раз на этом).
    const deadCmd = ['npm run', 'verify:spec'].join(' ');
    if (coh.includes(deadCmd)) gaps.push('шапка связности обещает несуществующую команду');
    if (!read(path.join('audit', 'README.md')).includes('Где это запускается')) gaps.push('в карте не сказано, где проверки запускаются');
    // Признак собираем из частей: иначе страж находит сам себя в собственном тексте.
    const legacy = [['параметр', 'с', 'диапазоном'].join(' '), ['pc.default', '===', '150'].join(' ')];
    if (legacy.some((x) => coh.includes(x))) gaps.push('связность снова считает значения домена (число частиц)');
    const ar = read(path.join('audit', 'README.md'));
    if (!ar.includes('Границы проверок')) gaps.push('в audit/README.md нет раздела «Границы проверок»');
    for (const [slice, files] of [['демо', ['dod/01', 'dod/05']], ['сервер', ['dod/10', 'dod/12', 'dod/15']], ['связка', ['dod/13']]]) {
      if (!files.every((x) => ar.includes(x))) gaps.push(`в карте нет среза «${slice}»`);
    }
    if (!ar.includes('DoD-блоке своего')) gaps.push('в карте не сказано, где живут значения домена');
    if (gaps.length) bad('границы проверок: ' + gaps.join('; '));
    else ok('границы проверок: связность — про связность, у каждого среза свой владелец в DoD');
  }

  // Эксплуатация: раскатка и отказы названы в ТЗ, приёмках, DoD 15 и каноне формы — одним набором тем.
  {
    const gaps = [];
    const be = read(path.join('spec-backend', 'PROMPT.md'));
    const fe = read(path.join('spec-fullstack', 'PROMPT.md'));
    const ba = read(path.join('spec-backend', 'ACCEPTANCE.md'));
    const fa = read(path.join('spec-fullstack', 'ACCEPTANCE.md'));
    const dod15 = read(path.join('audit', 'dod', '15-rollout-and-ops.md'));
    if (!be.includes('## Эксплуатация')) gaps.push('ТЗ сервера: нет раздела «Эксплуатация»');
    if (!fe.includes('## Эксплуатация')) gaps.push('ТЗ связки: нет раздела «Эксплуатация»');
    if (!/### F\. Эксплуатация/.test(ba)) gaps.push('приёмка сервера: нет раздела F «Эксплуатация»');
    if (!/## H\. Эксплуатация/.test(fa)) gaps.push('приёмка связки: нет раздела H «Эксплуатация»');
    if (!ba.includes('[стек]')) gaps.push('приёмка сервера: пункты эксплуатации без пометки [стек]');
    const ids = (dod15.match(/^\|\s*15\.\d+\s*\|/gm) || []).length;
    if (ids !== 13) gaps.push(`DoD 15: критериев ${ids}, ожидалось 13`);
    for (const [topic, re] of [['graceful', /graceful/i], ['кеш', /кеш/i], ['брокер', /брокер/i],
      ['таймаут', /таймаут/i], ['бэкап', /бэкап/i], ['откат', /откат/i], ['лавин', /лавин/i], ['бюджет', /бюджет/i]]) {
      if (!re.test(dod15)) gaps.push(`DoD 15: нет темы «${topic}»`);
    }
    if (!read(path.join('doc', 'target-run.md')).includes('15-rollout-and-ops')) gaps.push('канон формы не ссылается на блок 15');
    if (!read(path.join('audit', 'README.md')).includes('15-rollout-and-ops')) gaps.push('блок 15 не в списке блоков аудита');
    if (gaps.length) bad('эксплуатация: ' + gaps.join('; '));
    else ok('эксплуатация: раскатка и отказы названы в ТЗ, приёмках, DoD 15 и каноне формы');
  }

  // Канон и точка входа агента: приёмка зовётся новым именем, первая ссылка README — дашборд,
  // версия в README совпадает с package.json.
  {
    const gaps = [];
    for (const f of ['README.md', 'AGENTS.md', 'doc/metrics.md', 'RUN.md']) {
      if (read(f).includes('npm run accept')) gaps.push(`${f}: старое имя приёмки (npm run accept)`);
    }
    const readme = read('README.md');
    const hero = (readme.match(/<a href="([^"]+)">\s*<img src="doc\/img\/hero/) || [])[1] || '';
    if (!hero || /\/runs\//.test(hero) || !/\/dashboard\/?$/.test(hero)) gaps.push('первая ссылка README ведёт не на дашборд');
    const pkg = JSON.parse(read('package.json')).version;
    if (!readme.includes(`версия-${pkg}-`)) gaps.push(`бейдж версии в README не совпадает с package.json (${pkg})`);
    if (!readme.includes(`Текущая версия | \`${pkg}\``)) gaps.push('таблица версий в README отстала');
    if (!read('AGENTS.md').includes('npm run lite')) gaps.push('двери прогона не названы в AGENTS.md');
    if (gaps.length) bad('канон и точка входа: ' + gaps.join('; '));
    else ok('канон и точка входа: приёмка названа новым именем, первая ссылка — дашборд, версия сходится');
  }

  // Дашборд: карточка ведёт на страницу прогона со всей детализацией (и хеш-маршрут, не серверный).
  {
    const dash = read(path.join('dashboard', 'app.js'));
    const gaps = [];
    if (!dash.includes('renderRunPage')) gaps.push('нет страницы прогона');
    if (!/#\/run\//.test(dash)) gaps.push('нет хеш-маршрута #/run/<id>');
    if (!/data-run=/.test(dash) || !dash.includes("[data-run]") ) gaps.push('карточка не кликабельна (нет data-run)');
    if (!dash.includes('btn btn--primary')) gaps.push('демо не кнопка');
    if (!/id="expand"/.test(dash) || !/id="collapse"/.test(dash)) gaps.push('нет кнопок разворота/сворота списка');
    if (!read('README.md').includes('«развернуть все»')) gaps.push('кнопки разворота/сворота не названы в каноне');
    if (!dash.includes('function noteText')) gaps.push('нет читаемого показа длинных текстов (noteText)');
    if (!dash.includes('function journalBlock')) gaps.push('нет грида журнала (journalBlock)');
    if (!/id="expand" class="btn"/.test(dash)) gaps.push('кнопки панели управления без класса темы');
    if (!/styles\.css|controls button/.test(read(path.join('dashboard', 'styles.css')))) gaps.push('нет стилей панели управления');
    if (!read(path.join('audit', 'dod', '14-run-modes-and-parity.md')).includes('| 14.28 |')) gaps.push('DoD: нет 14.28');
    if (!/listTruncated/.test(read(path.join('tools', 'reports.mjs')))) gaps.push('отчёт не несёт события журнала');
    if (!read(path.join('doc', 'run-log.md')).includes('гридом строк')) gaps.push('показ журнала не описан в каноне');
    if (!read(path.join('audit', 'dod', '14-run-modes-and-parity.md')).includes('| 14.27 |')) gaps.push('DoD: нет 14.27');
    if (!read(path.join('doc', 'run-meta.md')).includes('разбивает по концам фраз')) gaps.push('правило показа заметки не в каноне');
    if (!read(path.join('audit', 'dod', '14-run-modes-and-parity.md')).includes('| 14.26 |')) gaps.push('DoD: нет 14.26');
    if (!/app\.innerHTML = renderRunPage\(/.test(dash)) gaps.push('страница прогона не подставляется в разметку');
    if (!read(path.join('audit', 'dod', '14-run-modes-and-parity.md')).includes('| 14.24 |')) gaps.push('DoD: нет 14.24');
    if (gaps.length) bad('дашборд: страница прогона — ' + gaps.join('; '));
    else ok('дашборд: карточка ведёт на страницу прогона (14.24)');
  }

  // Доработки после сдачи: флаг и число запросов человека — в каноне меты, в инструменте, в схеме и в ТЗ.
  {
    const rm = read(path.join('doc', 'run-meta.md'));
    const tool = read(path.join('tools', 'meta.mjs'));
    const sch = read(path.join('schema', 'reports.mjs'));
    const gaps = [];
    if (!(rm.includes('revised') && rm.includes('revisions'))) gaps.push('канон меты: нет полей revised/revisions');
    if (!/Просто разговор не считается/.test(rm)) gaps.push('канон меты: нет правила «разговор не считается»');
    if (!/--revisions/.test(tool) || !/--revised/.test(tool)) gaps.push('tools/meta.mjs: нет флагов доработок');
    if (!/revisions/.test(sch) || !/revised/.test(sch)) gaps.push('schema/reports.mjs: нет полей доработок');
    for (const f of ['spec/PROMPT.md', 'spec-backend/PROMPT.md', 'spec-fullstack/PROMPT.md']) {
      const t = read(path.join(f));
      if (!(t.includes('revised') && t.includes('revisions'))) gaps.push(f + ': нет требования про доработки');
    }
    if (!read(path.join('audit', 'dod', '07-process-and-log.md')).includes('| 7.28 |')) gaps.push('DoD: нет 7.28');
    if (!read(path.join('dashboard', 'app.js')).includes('доработки:')) gaps.push('дашборд: нет метки доработок');
    if (!rm.includes('revisionLog')) gaps.push('канон меты: нет лога просьб (revisionLog)');
    if (!tool.includes('--revision')) gaps.push('tools/meta.mjs: нет флага --revision');
    if (!sch.includes('revisionLog')) gaps.push('schema/reports.mjs: нет revisionLog');
    if (!read(path.join('dashboard', 'app.js')).includes('просьбы человека')) gaps.push('дашборд: нет блока просьб');
    for (const f of ['spec/PROMPT.md', 'spec-backend/PROMPT.md', 'spec-fullstack/PROMPT.md']) {
      if (!read(path.join(f)).includes('revisionLog')) gaps.push(f + ': нет лога просьб');
    }
    if (gaps.length) bad('доработки в мете: ' + gaps.join('; '));
    else ok('доработки после сдачи: флаг и счётчик запросов — канон, инструмент, схема, ТЗ, DoD');
  }

  // Свободная заметка меты: описана в каноне, тул принимает многострочную, дашборд сворачивает длинную.
  const metaDocNote = read(path.join('doc', 'run-meta.md'));
  if (/Свободная заметка/.test(metaDocNote) && /развернуть заметку/.test(metaDocNote)) {
    ok('канон: свободная заметка (note) описана — куда писать текстом');
  } else bad('канон не описывает свободную заметку (note)');
  if (/note-file/.test(read(path.join('tools', 'meta.mjs')))) ok('тул принимает многострочную заметку (--note-file)');
  else bad('тул не принимает многострочную заметку');
  if (/развернуть заметку/.test(read(path.join('dashboard', 'app.js')))) ok('дашборд сворачивает длинную заметку и разворачивает по кнопке');
  else bad('дашборд не сворачивает длинную заметку');

  // Фронт определяется по index.html: одного package.json мало — иначе серверный прогон принимается
  // за фронт, подготовка пытается «собрать» бек и пишет ложную ошибку (так и было на живом прогоне).
  const scanSrc = read(path.join('tools', 'scan.mjs'));
  // Смотрим на САМО условие, а не на текст вокруг: пояснение может упоминать package.json законно.
  const frontByHtml = /isFile\(path\.join\(base, 'index\.html'\)\)/.test(scanSrc)
    && !/\|\|\s*isFile\(path\.join\(base, 'package\.json'\)\)/.test(scanSrc);
  if (frontByHtml) ok('подготовка считает фронтом только папку с index.html');
  else bad('frontPart может принять серверный прогон за фронт (package.json вместо index.html)');

  // Балл и зачётка: уровни ставит судья, числа считает скрипт из весов DoD (нарисовать нельзя).
  const rub = read(path.join('audit', 'judge', 'rubric.md'));
  if (/Уровень по каждому критерию/.test(rub) && /points/.test(rub)) ok('рубрика: уровни по критериям и поле points');
  else bad('рубрика не описывает уровни по критериям (points)');
  if (/Балл и зачётка/.test(read(path.join('audit', 'dod', 'README.md')))) ok('DoD: правило балла и зачётки (первичен вердикт по пункту)');
  else bad('DoD README не описывает балл и зачётку');
  const sc = read(path.join('audit', 'score.mjs'));
  if (/SEV_WEIGHT/.test(sc) && /readCriteria/.test(sc)) ok('балл считает audit/score.mjs из весов DoD');
  else bad('нет скрипта подсчёта балла из весов DoD');
  if (/readScore/.test(read(path.join('tools', 'reports.mjs')))) ok('отчёт несёт зачётку прогона');
  else bad('отчёт не несёт зачётку');
  if (/renderRanking/.test(read(path.join('dashboard', 'app.js')))) ok('дашборд: зачётка и рейтинг внутри одного теста');
  else bad('дашборд не показывает зачётку и рейтинг');

  // Комментарии — JSDoc: требование живёт в каноне (его видит исполнитель), критерий — в DoD судьи,
  // метод — в правилах блока. Машинного сигнала нет, поэтому проверяем связность всей цепочки.
  const jsdocDocs = ['spec/PROMPT.md', 'spec-backend/PROMPT.md', 'spec-fullstack/PROMPT.md'];
  const jsdocMissing = jsdocDocs.filter((f) => !/JSDoc/.test(read(path.join(...f.split('/')))));
  if (jsdocMissing.length) bad('канон не требует JSDoc-комментарии: ' + jsdocMissing.join(', '));
  else ok('канон: комментарии JSDoc (демо, сервер, связка)');
  if (/6\.22/.test(read(path.join('audit', 'dod', '06-code-and-honesty.md')))) ok('DoD: критерий 6.22 про JSDoc (читает судья, машинного сигнала нет)');
  else bad('в DoD нет критерия про JSDoc');
  if (/JSDoc/.test(read(path.join('audit', 'rules', 'code.md')))) ok('правила блока «код»: как смотреть документацию');
  else bad('правила блока «код» не говорят про документацию');
  if (/Критерии без машинного сигнала/.test(read(path.join('audit', 'judge', 'rubric.md')))) ok('рубрика судьи: критерии без машинного сигнала судятся чтением кода');
  else bad('рубрика судьи молчит о критериях без машинного сигнала');

  // Дашборд собирается сборщиком: страница самодостаточна, площадка не везёт node_modules.
  const wfB = read(path.join('.github', 'workflows', 'pages.yml'));
  if (!/node_modules\/zod/.test(wfB)) ok('workflow: площадка не везёт node_modules (дашборд собран)');
  else bad('workflow копирует node_modules на площадку — дашборд должен быть собран сборщиком');
  if (/app\.bundle\.js/.test(read(path.join('dashboard', 'index.html')))) ok('дашборд: страница грузит собранный файл');
  else bad('дашборд грузит несобранный app.js — сборка не подключена');
  if (/dash\.mjs/.test(read(path.join('tools', 'prepare.mjs')))) ok('подготовка стенда собирает дашборд');
  else bad('подготовка стенда не собирает дашборд');

  // Скиллы окружения: канон требует называть их в мете, иначе чистый прогон не отличить от прогона
  // с подсказками — а стенд сравнивает именно это. Проверяем и правило в каноне, и что отчёт с
  // дашбордом различие держат, и что у каждого прогона поле скиллов вообще есть.
  const metaDoc = read(path.join('doc', 'run-meta.md'));
  if (/скилл/i.test(metaDoc) && /чист/i.test(metaDoc)) ok('канон: скиллы окружения обязательны в мете, чистый прогон отличим');
  else bad('канон не требует называть скиллы окружения в мете');
  if (/мета без списка скиллов/.test(read(path.join('tools', 'verify.mjs')))) ok('каскад помечает мету без списка скиллов');
  else bad('каскад молчит, когда мета не называет скиллы');
  const appJs = read(path.join('dashboard', 'app.js'));
  if (/чистый прогон/.test(appJs) && /неизвестно/.test(appJs)) ok('дашборд различает: чистый / со скиллами / неизвестно');
  else bad('дашборд не различает чистый прогон и прогон со скиллами');
  const skillsBad = (JSON.parse(fs.readFileSync(path.join(ROOT, 'reports', 'index.json'), 'utf8')).runs || [])
    .filter((r) => !r.meta.skills || !['meta', 'placeholder'].includes(r.meta.skills.src));
  if (skillsBad.length) bad('у прогонов нет поля скиллов с источником: ' + skillsBad.map((r) => r.name).join(', '));
  else ok('у каждого прогона скиллы с источником (meta/placeholder)');

  // Журнал прогона — источник правды для метрик, поэтому проверяем ЦЕЛОСТНОСТЬ цепочки: правка
  // истории видна сразу. Ловит и случай, когда событие записано с хешем, который потом не сходится
  // (например, в данных был undefined, а JSON его выбросил).
  const journalRuns = [];
  for (const sb of fs.readdirSync(path.join(ROOT, 'runs'), { withFileTypes: true })) {
    if (!sb.isDirectory() || sb.name.startsWith('_')) continue;
    for (const md of fs.readdirSync(path.join(ROOT, 'runs', sb.name), { withFileTypes: true })) {
      if (!md.isDirectory()) continue;
      for (const rn of fs.readdirSync(path.join(ROOT, 'runs', sb.name, md.name), { withFileTypes: true })) {
        if (rn.isDirectory() && fs.existsSync(path.join(ROOT, 'runs', sb.name, md.name, rn.name, '.factory', 'journal.jsonl'))) {
          journalRuns.push(sb.name + '/' + md.name + '/' + rn.name);
        }
      }
    }
  }
  const jBad = [];
  for (const rel of journalRuns) {
    const res = spawnSync(process.execPath, [path.join('tools', 'factory-log.mjs'), 'check', '--dir', path.join('runs', rel)], { cwd: ROOT, encoding: 'utf8' });
    if (res.status !== 0 || !/проблем 0/.test(res.stdout || '')) {
      jBad.push(rel + ': ' + ((res.stdout || res.stderr || '').trim().split(String.fromCharCode(10)).slice(-2).join(' ')));
    }
  }
  if (jBad.length) bad('журнал прогона не сходится: ' + jBad.join(' | '));
  else ok(`журналы прогонов целы (${journalRuns.length})`);
  // Шаблонный вердикт не должен читаться как вердикт: заглушка `<PASS|FAIL>` в шаблоне
  // иначе превращает прогон без отчёта в «принятый» — проверка, которая врёт.
  const asTemplate = ((JSON.parse(fs.readFileSync(path.join(ROOT, 'reports', 'index.json'), 'utf8')).runs) || []).filter((r) => {
    const f = path.join(ROOT, 'runs', r.sandbox, r.model, r.name, 'verdict.md');
    if (!fs.existsSync(f)) return false;
    return /<PASS\|FAIL>/.test(fs.readFileSync(f, 'utf8'));
  });
  const lyingVerdicts = asTemplate.filter((r) => r.verdict);
  if (lyingVerdicts.length) bad('шаблонный вердикт прочитан как настоящий: ' + lyingVerdicts.map((r) => r.name).join(', '));
  else ok(`шаблонный вердикт не считается вердиктом (таких прогонов: ${asTemplate.length})`);
  const app = read(path.join('dashboard', 'app.js'));
  if (app.includes('renderGroup') && /groups\.set\(key/.test(app)) ok('дашборд группирует прогоны по моделям');
  else bad('дашборд не группирует прогоны по моделям (нет аккордеона)');
  if (app.includes('<details class="group"')) ok('группа модели — раскрывающийся блок');
  else bad('группа модели не раскрывающаяся');
  if (app.includes('id="q"')) ok('есть фильтр по прогонам');
  else bad('нет фильтра по прогонам (десятки прогонов не найти)');
  if (exists(path.join('tools', 'meta.mjs'))) ok('tools/meta.mjs — заполнение меты');
  else bad('нет tools/meta.mjs');
  if (/RunMeta/.test(read(path.join('schema', 'reports.mjs')))) ok('схема метаинфы в schema/reports.mjs');
  else bad('нет схемы метаинфы');
}

// 14. workflow публикации: Pages включается руками, деплой не падает молча
console.log('14) workflow публикации');
{
  const wf = read(path.join('.github', 'workflows', 'pages.yml'));
  const wfLines = wf.split('\n');
  // шаги бывают и с name:, и с uses: — сравниваем СТРОКИ шагов, а не подстроки файла:
  // слова «enablement» и «npm run prep» встречаются в пояснительных комментариях
  const stepLine = (pat) => wfLines.findIndex((l) => new RegExp('^\\s*- (?:name: "?|uses: )' + pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(l));
  const iDep = stepLine('Зависимости стенда');
  const iUp = stepLine('actions/upload-pages-artifact');
  const rules = [
    ['зависимости ставятся целиком (npm ci): сборщику дашборда нужен esbuild', /run:\s*npm ci\b/.test(wf)],
    ['подпорки про включение Pages нет (включается один раз руками)', !/Настроить Pages|Проверить, что Pages включён/.test(wf)],
    ['подготовка стенда идёт до заливки артефакта', iDep > 0 && iDep < iUp],
    ['площадка не везёт node_modules: дашборд собран', !/_site\/node_modules/.test(wf)],
    ['права pages и id-token', /pages:\s*write/.test(wf) && /id-token:\s*write/.test(wf)],
    ['деплой в environment github-pages', /environment:\s*\n\s*name:\s*github-pages/.test(wf)],
    ['артефакт берётся из _site', /upload-pages-artifact[\s\S]{0,120}?path:\s*_site/.test(wf)],
    ['PR проверяется до мержа (триггер pull_request)', /pull_request:/.test(wf)],
    ['публикация только из main: deploy под условием', /if:\s*github\.event_name == 'push'/.test(wf)],
    ['самопроверка стенда идёт в общем пути', /tools\/selftest\.mjs/.test(wf)],
  ];
  const verifyScripts = JSON.parse(read('package.json')).scripts || {};
  const reseal = ['verify', 'verify:fast', 'verify:strict'].filter((name) => /--rehash-sources|armory:sync/.test(verifyScripts[name] || ''));
  const prepAt = wf.indexOf('npm run prep');
  const cascadeAt = wf.indexOf('Машинный каскад');
  const between = prepAt >= 0 && cascadeAt > prepAt ? wf.slice(prepAt, cascadeAt) : wf;
  rules.push(['каскад не переснимает печать хешей Armory', reseal.length === 0 && !/--rehash-sources|armory:sync/.test(between)]);
  for (const [what, okk] of rules) {
    if (okk) ok('pages.yml: ' + what);
    else bad('pages.yml: ' + what);
  }
}

// 15. форма прогона, имена режимов и работа в ветках
console.log('15) форма прогона, режимы lite/full и ветки');
{
  const rules = [];
  const tgt = exists(path.join('doc', 'target-run.md')) ? read(path.join('doc', 'target-run.md')) : '';
  rules.push(['есть документ целевой формы прогона (doc/target-run.md)', tgt.length > 200]);
  rules.push(['в нём названы оба режима', /`lite`/.test(tgt) && /`full`/.test(tgt)]);
  rules.push(['в нём названа форма частей (front/ и back/)', tgt.includes('front/') && tgt.includes('back/')]);
  rules.push(['в нём записано правило веток', /ветк/i.test(tgt) && /main/.test(tgt)]);

  const modeFiles = ['doc/run-modes.md', 'spec/PROMPT.md', 'spec-backend/PROMPT.md', 'spec-fullstack/PROMPT.md'];
  const noLite = modeFiles.filter((f) => !/`lite`|lite/.test(read(path.join(f))));
  rules.push(['режимы lite/full названы в каноне и в описании режимов', noLite.length === 0]);
  // Прежние имена не должны остаться как имена режимов — сканируем ВЕСЬ канон, а не пять файлов:
  // иначе хвост вроде `--mode static` в приёмке или RUN.md протухает молча.
  const STALE = ['--mode static', '--mode docker', '--mode fullstack', 'static|fullstack|docker',
    'три режима', 'static` / `fullstack` / `docker`'];   // последнее — точная форма старой сетки режимов
  // исключения: сам этот чек (в нём строки-образцы) и ADR-0008 (в нём ЦИТАТА исходного требования).
  // Но исключение файла целиком — ловушка: пока 0008 был исключён, его ЗАГОЛОВОК молча остался с
  // «три режима». Поэтому действующие тексты ADR проверяются отдельно и не прощаются.
  const SKIP = new Set([path.join('audit', 'checks', 'spec-coherence.mjs'), path.join('doc', 'adr', '0008-paritet-statyki-i-rezhimy-zapuska.md')]);
  // Действующие тексты ADR (заголовок и таблица в README) — не история: старых имён режимов там быть
  // не должно. Тела ADR могут хранить цитаты и историю решения, заголовки — нет.
  const adrStale = [];
  const adrDir = path.join(ROOT, 'doc', 'adr');
  if (fs.existsSync(adrDir)) {
    for (const f of fs.readdirSync(adrDir).filter((x) => /^\d\d\d\d-.*\.md$/.test(x))) {
      const title = (read(path.join('doc', 'adr', f)).split(/\r?\n/)[0] || '');
      for (const bad of STALE) if (title.includes(bad)) adrStale.push(`doc/adr/${f} → ${bad}`);
    }
    const adrReadme = path.join('doc', 'adr', 'README.md');
    if (exists(path.join(ROOT, adrReadme))) {
      for (const line of read(adrReadme).split(/\r?\n/).filter((l) => l.startsWith('|'))) {
        for (const bad of STALE) if (line.includes(bad)) adrStale.push(`doc/adr/README.md → ${bad}`);
      }
    }
  }
  rules.push(['в заголовках ADR и их таблице нет устаревших имён режимов', adrStale.length === 0]);

  const stale = [];
  const scanFile = (rel) => {
    if (SKIP.has(rel)) return;
    let t = '';
    try { t = read(rel); } catch { return; }
    for (const bad of STALE) if (t.includes(bad)) stale.push(rel + ' → ' + bad);
  };
  const walkCanon = (rel) => {
    const abs = path.join(ROOT, rel);
    let entries = [];
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('_') || e.name === 'node_modules' || e.name === 'reports') continue;
      const child = path.join(rel, e.name);
      if (e.isDirectory()) walkCanon(child);
      else if (/\.(md|mjs|json|csv|yml)$/.test(e.name)) scanFile(child);
    }
  };
  for (const d of ['doc', 'spec', 'spec-backend', 'spec-fullstack', 'tools', 'dashboard', 'audit', 'orchestrators', 'sandboxes']) walkCanon(d);
  for (const f of ['AGENTS.md', 'RUN.md', 'README.md', 'runs/README.md', 'package.json']) scanFile(f);
  rules.push(['прежних имён режимов в каноне нет (поиск по всему канону)', stale.length === 0]);

  const runTool = read(path.join('tools', 'run.mjs'));
  rules.push(['инструмент знает lite и full', /lite/.test(runTool) && /full/.test(runTool)]);
  rules.push(['инструмент объясняет переименование старых имён', /переименован/.test(runTool)]);

  const branchDocs = ['AGENTS.md', 'RUN.md', 'runs/README.md', 'orchestrators/rules.md'];
  const noBranch = branchDocs.filter((f) => {
    const t = read(path.join(f));
    return !(/ветк/i.test(t) && /main/.test(t));
  });
  rules.push(['правило «работать в отдельной ветке» записано в стенде', noBranch.length === 0]);

  for (const [what, okk] of rules) { if (okk) ok(what); else bad(what); }
  if (stale.length) for (const x of stale) bad('осталось прежнее имя режима: ' + x);
  if (noBranch.length) bad('нет правила веток в: ' + noBranch.join(', '));
}

// 16. роли, три скилла с паритетом, префиксный нейминг в .verify/, фильтр score и canary-ловушки
console.log('16) роли, скиллы, слои проверок и canary-ловушки');
{
  const rules = [];
  rules.push(['есть общий ролевой контракт (doc/roles.md)', exists(path.join('doc', 'roles.md'))]);
  rules.push(['в orchestrators/rules.md указан порядок хостов HERDR > ORCA > Warp', /HERDR_ENV/.test(read(path.join('orchestrators', 'rules.md'))) && /ORCA_TERMINAL_HANDLE/.test(read(path.join('orchestrators', 'rules.md')))]);
  rules.push(['в examples/orca.md разведены orca terminal и orca orchestration', /orca terminal/.test(read(path.join('orchestrators', 'examples', 'orca.md'))) && /orca orchestration/.test(read(path.join('orchestrators', 'examples', 'orca.md')))]);

  const skillNames = ['bench-dev', 'bench-auditor', 'bench-judge'];
  const skillDiffs = [];
  for (const s of skillNames) {
    const p1 = path.join('.agents', 'skills', s, 'SKILL.md');
    const p2 = path.join('.cursor', 'skills', s, 'SKILL.md');
    if (!exists(p1) || !exists(p2)) skillDiffs.push(s + ': отсутствует');
    else if (read(p1) !== read(p2)) skillDiffs.push(s + ': рассинхрон .agents/skills и .cursor/skills');
    else if (!/disable-model-invocation:\s*true/.test(read(p1))) skillDiffs.push(s + ': нет disable-model-invocation: true');
  }
  rules.push(['три скилла (bench-dev, bench-auditor, bench-judge) есть и совпадают в .agents/skills и .cursor/skills', skillDiffs.length === 0]);

  const oldAuditDirToken = ['_audit', '-results'].join('');
  const cleanFiles = ['tools/reports.mjs', 'tools/judge-layer.mjs', 'audit/score.mjs', 'audit/run.mjs'];
  const stillLegacy = cleanFiles.filter((f) => read(path.join(...f.split('/'))).includes(oldAuditDirToken));
  rules.push(['старый каталог результатов аудита полностью убран из инструментов и отчётов', stillLegacy.length === 0]);

  rules.push(['reports.mjs детерминированно собирает ranking.json через buildRanking', /buildRanking/.test(read(path.join('tools', 'reports.mjs')))]);
  rules.push(['audit/score.mjs фильтрует критерии по типу теста (blocksForTest)', /blocksForTest/.test(read(path.join('audit', 'score.mjs')))]);
  rules.push(['JudgeVerdict требует непустой points[]', /points:\s*z\.array\(JudgePoint\)\.min\(1\)/.test(read(path.join('schema', 'reports.mjs')))]);

  const dsDir = path.join(ROOT, 'audit', 'datasets');
  const dsFiles = fs.existsSync(dsDir) ? fs.readdirSync(dsDir).filter((f) => f.endsWith('.json')) : [];
  rules.push(['есть скрытые расширенные датасеты в audit/datasets/', dsFiles.length >= 2]);
  rules.push(['foreign-runs.mjs проверяет canary-маркеры и закрытый контур', /canary-leak/.test(read(path.join('audit', 'probes', 'foreign-runs.mjs')))]);
  rules.push(['DoD 08.19 описывает утечку canary-маркеров', /8\.19/.test(read(path.join('audit', 'dod', '08-anti-gaming.md')))]);
  const criticBlocks = ['18-messaging-db-orm.md', '19-frontend-architecture-perf.md', '20-code-smells-and-patterns.md', '21-backend-craft-resilience.md'];
  rules.push(['добавлены глубокие блоки критика DoD 18–21 (RMQ/ORM, Front/60fps/a11y, Smells/TS, API/Resilience/Docker)', criticBlocks.every((f) => exists(path.join('audit', 'dod', f)))]);
  const scoreSrc = read(path.join('audit', 'score.mjs'));
  rules.push(['blocksForTest учитывает блоки 18–21 по типам тестов', ['18', '19', '20', '21'].every((n) => scoreSrc.includes(`'${n}'`))]);

  for (const [what, okk] of rules) { if (okk) ok(what); else bad(what); }
  for (const d of skillDiffs) bad('скиллы: ' + d);
  for (const f of stillLegacy) bad('остался устаревший путь в: ' + f);
}

// 17. оверлей Armory Specs: изолирован от чистого прогона, схемы/тулы/хуки/скиллы на месте и в паритете
console.log('17) оверлей Armory Specs');
{
  const reqFiles = [
    'ARMORY.md',
    'schema/armory.mjs',
    'tools/armory.mjs',
    'tools/armory-core.mjs',
    'tools/armory-graph.mjs',
    'tools/armory-diffuse.mjs',
    'tools/armory-policy.mjs',
    'tools/armory-hook.mjs',
    'tools/armory-selftest.mjs',
    '.cursor/hooks.json',
    '.claude/settings.json',
    'sandboxes/opencode/armory-plugin.mjs',
  ];
  const miss = reqFiles.filter((f) => !exists(f));
  if (miss.length) bad('armory overlay: отсутствуют файлы: ' + miss.join(', '));
  else ok(`armory overlay: все ${reqFiles.length} обязательных файлов на месте`);

  const armSkills = fs.readdirSync(path.join(ROOT, '.agents', 'skills')).filter((d) => d.startsWith('armory-')).sort();
  const curSkills = fs.readdirSync(path.join(ROOT, '.cursor', 'skills')).filter((d) => d.startsWith('armory-')).sort();
  const sDiff = [];
  if (armSkills.length < 13) sDiff.push(`ожидалось >=13 скиллов armory-*, найдено ${armSkills.length}`);
  if (JSON.stringify(armSkills) !== JSON.stringify(curSkills)) sDiff.push('списки armory-* в .agents/skills и .cursor/skills расходятся');
  for (const s of armSkills) {
    const a = path.join('.agents', 'skills', s, 'SKILL.md');
    const c = path.join('.cursor', 'skills', s, 'SKILL.md');
    if (!exists(a) || !exists(c) || read(a) !== read(c)) sDiff.push(`${s}: рассинхрон`);
  }
  if (sDiff.length) bad('armory скиллы: ' + sDiff.join('; '));
  else ok(`armory скиллы: ${armSkills.length} шт. в полном паритете .agents/skills <-> .cursor/skills`);

  if (/"skills":\s*\["armory"\]/.test(read(path.join('doc', 'run-meta.md')))) ok('doc/run-meta.md: документирован маркер "skills": ["armory"]');
  else bad('doc/run-meta.md не описывает "skills": ["armory"] для Armory-прогонов');

  if (exists(path.join('armory_spec', 'canon', 'rules.json')) && exists(path.join('armory_spec', 'graph', 'triad.json'))) {
    const coh = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'armory.mjs'), 'coherence', '--dir', ROOT], { encoding: 'utf8', timeout: 15000 });
    if (coh.status === 0) ok('armory_spec: Canon, TriadGraph и coherence — PASS');
    else bad('armory_spec coherence провален: ' + (coh.stdout || coh.stderr || '').slice(0, 140));
  } else {
    bad('armory_spec/canon/rules.json или graph/triad.json отсутствуют');
  }
}

console.log();
if (problems.length) {
  console.log(`VERIFY:SPEC — FAIL, проблем ${problems.length}`);
  process.exit(1);
}
console.log('VERIFY:SPEC — PASS: канон и стенд связны');
