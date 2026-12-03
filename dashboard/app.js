// Дашборд стенда: читает ТОЛЬКО финальный артефакт (reports/index.json) и валидирует его схемой.
// Никакой статики не генерируется: страница подтягивает отчёт в рантайме и рисует UI.
// Если артефакт не проходит схему — это видно сразу, с разбором от zod.
import { ProjectReport, check } from '../schema/reports.mjs';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const VERDICT_CLASS = { PASS: 'ok', FAIL: 'bad', WARN: 'warn', SKIP: 'dim', UNVERIFIABLE: 'warn' };

function renderFatal(title, detail) {
  app.innerHTML = `<section class="fatal">
    <h1>${esc(title)}</h1>
    <pre>${esc(detail)}</pre>
    <p class="hint">Собрать отчёты заново: <code>npm run reports</code></p>
  </section>`;
}

function badge(label, value, cls) {
  return `<span class="badge ${cls || 'dim'}"><i>${esc(label)}</i>${esc(value ?? '—')}</span>`;
}

function renderRun(r) {
  const self = badge('прогон', r.selfReport || 'нет отчёта', r.selfReport ? VERDICT_CLASS[r.selfReport] : 'dim');
  const aud = badge(r.audit.source === 'judge' ? 'аудит' : (r.audit.source === 'machine' ? 'аудит · маш.' : 'аудит'),
    r.audit.verdict || 'не проводился', r.audit.verdict ? VERDICT_CLASS[r.audit.verdict] : 'dim');
  const modes = ['static', 'fullstack', 'docker']
    .map((m) => `<span class="chip ${r.modes[m] ? 'on' : 'off'}">${m}</span>`).join('');
  const link = r.build.link
    ? `<a href="../${esc(r.build.link)}">открыть демо →</a>`   // страница на /dashboard/, ссылка — от корня
    : (r.build.hasDist
      ? '<span class="warn">сборка есть, но не открывается из своей папки (ресурсы от корня)</span>'
      : (r.test === 'demo' ? '<span class="dim">нет сборки</span>' : '<span class="dim">нужен сервер — из статики не запускается</span>'));
  const journal = r.journal.present
    ? `журнал: ${r.journal.events} событий${r.journal.chainOk === false ? ' · цепочка бита' : ''}`
    : 'журнал: нет';

  const blocks = r.audit.blocksList.length
    ? `<details><summary>блоки вердикта (${r.audit.blocksList.length})</summary><ul class="blocks">${
      r.audit.blocksList.map((b) => `<li><span class="v ${VERDICT_CLASS[b.verdict] || 'dim'}">${esc(b.verdict)}</span>
        <b>${esc(b.id)}</b> ${esc(b.title)}${b.note ? `<div class="note">${esc(b.note)}</div>` : ''}</li>`).join('')
    }</ul></details>` : '';

  const findings = r.audit.findingsList.length
    ? `<details><summary>замечания (${r.audit.findingsList.length})</summary><ul class="findings">${
      r.audit.findingsList.map((f) => `<li><span class="sev ${f.severity.toLowerCase()}">${esc(f.severity)}</span> ${esc(f.text)}</li>`).join('')
    }</ul></details>` : '';

  const problems = r.problems.length
    ? `<ul class="problems">${r.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : '';

  return `<article class="card">
    <header><b>${esc(r.model)}</b><span class="badges">${self}${aud}</span></header>
    <div class="meta">${esc(r.test)} · ${esc(r.date)} · ${esc(r.sandbox)}</div>
    <div class="name">${esc(r.name)}</div>
    <div class="chips">${modes}</div>
    <div class="foot">${link}<span class="dim">${esc(journal)}</span></div>
    ${r.audit.judge ? `<div class="meta">судья: ${esc(r.audit.judge)}</div>` : ''}
    ${r.audit.note ? `<div class="note">${esc(r.audit.note)}</div>` : ''}
    ${blocks}${findings}${problems}
  </article>`;
}

function render(data) {
  const c = data.counts;
  const byTest = Object.entries(c.byTest).map(([k, v]) => `${v} · ${esc(k)}`).join(' &nbsp;|&nbsp; ') || '—';
  const stand = data.stand.ok
    ? `<span class="ok">стенд связен</span>`
    : `<span class="bad">канон и стенд разошлись: проблем ${data.stand.problems}</span>`;
  app.innerHTML = `
    <header class="top">
      <h1>Quantum AI Benchmark <span>· отчёты прогонов</span></h1>
      <div class="stats">${c.runs} прогонов &nbsp;|&nbsp; ${byTest} &nbsp;|&nbsp; со сборкой: ${c.withBuild} &nbsp;|&nbsp; проверено аудитом: ${c.audited} &nbsp;|&nbsp; принято судьёй: ${c.passed}</div>
      <div class="stats">${stand} &nbsp;|&nbsp; артефакт от ${esc(data.generated)} &nbsp;|&nbsp; схема v${data.schemaVersion} — проверена zod</div>
    </header>
    <section class="grid">${data.runs.map(renderRun).join('') || '<p class="dim">прогонов нет</p>'}</section>
    <footer class="dim">Дашборд читает только <code>reports/index.json</code> и валидирует его схемой.
    Пересобрать: <code>npm run reports</code>. Демо без сервера публикуются статикой; серверные и fullstack запускаются локально.</footer>`;
}

// ---- рантайм ----
let raw;
try {
  const res = await fetch('../reports/index.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`reports/index.json -> ${res.status} ${res.statusText}`);
  raw = await res.json();
} catch (e) {
  renderFatal('Отчёт не найден', `${e.message}\n\nПохоже, отчёты ещё не собраны.`);
  throw e;
}

const v = check(ProjectReport, raw, 'reports/index.json');
if (!v.ok) {
  renderFatal('Артефакт не проходит схему', v.issues.join('\n'));
} else {
  render(v.data);
}
