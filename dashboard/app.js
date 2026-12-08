/**
 * Дашборд стенда Quantum Neural Core: читает ТОЛЬКО финальный артефакт (reports/index.json),
 * валидирует его Zod-схемой ProjectReport и отображает телеметрический HUD (список моделей,
 * зачётки и ранкинг, страницу прогона #/run/<id> и страницу машинного каскада #/verify).
 */
import { ProjectReport, check } from '../schema/reports.mjs';

const app = document.getElementById('app');
const THEME_KEY = 'qnc-bench-theme';

/** Экранирование HTML-символов перед вставкой в разметку. */
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const VC = { PASS: 'ok', FAIL: 'bad', WARN: 'warn', SKIP: 'dim', UNVERIFIABLE: 'warn' };
const SRC_TAG = { journal: 'из журнала', folder: 'из папки', placeholder: 'не заполнено' };

const MODE_TXT = {
  ok: ['clean', 'проверен аудитом'],
  fail: ['bad', 'провален аудитом'],
  not_checked: ['off', 'аудитом не проверялся'],
  unknown: ['off', 'аудит не смотрел'],
};

/** Безопасное чтение/применение темы (dark/light) по канону DESIGN.md. */
function getTheme() {
  try { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
}
function applyTheme(theme) {
  if (theme === 'light') document.documentElement.setAttribute('data-theme', 'light');
  else document.documentElement.removeAttribute('data-theme');
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* ignore storage errors */ }
}
function themeButtonHtml() {
  const light = getTheme() === 'light';
  return `<button class="btn btn--ghost" id="theme-toggle" type="button" aria-label="переключить тему оформления">${light ? '☾ dark' : '☀ light'}</button>`;
}

applyTheme(getTheme());

/** Экран критической ошибки загрузки или валидации схемы. */
function renderFatal(title, detail) {
  app.innerHTML = `<section class="fatal">
    <h1>${esc(title)}</h1>
    <pre>${esc(detail)}</pre>
    <p class="hint">Собрать отчёты заново: <code>npm run reports</code></p>
  </section>`;
}

const badge = (label, value, cls) =>
  `<span class="badge ${cls || 'dim'}"><i>${esc(label)}</i>${esc(value ?? '—')}</span>`;

/** Значение метаинфы: незаполненное честно помечаем и подсказываем, как заполнить. */
function metaVal(f, empty = 'нет') {
  const isEmpty = !f || f.v === null || (Array.isArray(f.v) && f.v.length === 0);
  if (isEmpty) return `<span class="ph" title="не заполнено — node tools/meta.mjs &lt;папка прогона&gt;">${esc(empty)}</span>`;
  const text = Array.isArray(f.v) ? f.v.join(', ') : f.v;
  const tag = f.src && f.src !== 'meta' ? `<span class="src" title="источник: ${SRC_TAG[f.src] || f.src}">${esc(SRC_TAG[f.src] || f.src)}</span>` : '';
  return esc(text) + tag;
}

/** Режимы тремя состояниями: заказано · доставлено · подтверждено аудитом. */
function modesBlock(r) {
  return ['lite', 'full'].map((k) => {
    const ord = r.ordered[k]
      ? '<span class="chip on" title="заказано пользователем">заказан</span>'
      : '<span class="chip off" title="не заказан пользователем">не заказан</span>';
    const fact = `<span class="chip ${r.modes[k] ? 'on' : 'off'}" title="есть ли режим в папке прогона">${r.modes[k] ? 'есть' : 'нет'}</span>`;
    const st = (r.audit.modes && r.audit.modes[k]) || { state: 'unknown', how: '' };
    const [cls, txt] = MODE_TXT[st.state] || MODE_TXT.unknown;
    return `<div class="meta-line"><b>${k}:</b> ${ord}${fact}<span class="chip ${cls}" title="${esc(st.how || '')}">${txt}</span></div>`;
  }).join('');
}

/**
 * Длинный текст (заметка автора, примечание аудита) показываем КАК ЕСТЬ, но читаемо: разбиваем по строкам,
 * а сплошную длинную строку — по концам фраз. Слова не меняем, добавляем только переносы.
 */
function noteText(text, cls = 'note') {
  const raw = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!raw) return '';
  const lines = [];
  for (const line of raw.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    if (t.length <= 180) { lines.push(t); continue; }
    for (const part of t.split(/(?<=[.!?…])\s+(?=[«"(А-ЯA-Z0-9])/)) if (part.trim()) lines.push(part.trim());
  }
  return `<div class="${cls}">${lines.map((l) => `<span class="note-line">${esc(l)}</span>`).join('')}</div>`;
}

/**
 * Журнал прогона — гридом, а не простынёй: время · событие · роль · что.
 * Первые 12 строк показываем сразу, остальные прячем под раскрытие.
 */
function journalBlock(r) {
  const jl = Array.isArray(r.journal.list) ? r.journal.list : [];
  const head = '<div class="jrow jrow--head"><span>время</span><span>событие</span><span>роль</span><span>что</span></div>';
  const row = (e) => `<div class="jrow"><span class="jts">${e.ts ? esc(String(e.ts).slice(11, 16)) : ''}</span>`
    + `<span class="jtype">${esc(e.type || '')}</span><span class="jrole">${esc(e.role || '')}</span>`
    + `<span class="jwhat">${esc(e.what || '')}</span></div>`;
  const summary = `<p class="dim">${r.journal.present
    ? `событий: ${r.journal.events}${r.journal.chainOk === false ? ' · цепочка журнала порвана' : ''}${r.journal.listTruncated ? ` · в отчёте первые ${jl.length}` : ''}`
    : 'журнала нет'}</p>`;
  if (!jl.length) return summary;
  const first = jl.slice(0, 12);
  const rest = jl.slice(12);
  return summary
    + `<div class="grid grid--journal">${head}${first.map(row).join('')}</div>`
    + (rest.length ? `<details><summary>показать остальные ${rest.length} событий</summary>`
      + `<div class="grid grid--journal">${head}${rest.map(row).join('')}</div></details>` : '');
}

/** Выбор цветовой тональности карточки по вердикту аудита / проблемам / самоотчёту. */
function runToneClass(r) {
  if (r.audit.verdict === 'FAIL' || r.selfReport === 'FAIL') return 'run--fail';
  if (r.problems.length > 0 || (r.verify && r.verify.status === 'problem')) return 'run--warn';
  const v = r.audit.verdict || r.selfReport;
  if (v === 'PASS') return 'run--pass';
  if (v === 'WARN' || v === 'UNVERIFIABLE') return 'run--warn';
  return 'run--idle';
}

/** Признак наличия проблем отчёта или каскада verify у прогона. */
function hasRunIssues(r) {
  return r.problems.length > 0 || Boolean(r.verify && r.verify.status === 'problem');
}

/** Короткая карточка прогона в списке моделей. */
function renderRun(r) {
  const m = r.meta;
  const self = badge('прогон', r.selfReport || 'нет отчёта', r.selfReport ? VC[r.selfReport] : 'dim');
  const aud = badge(r.audit.source === 'judge' ? 'судья' : (r.audit.source === 'machine' ? 'аудит · маш.' : 'аудит'),
    r.audit.verdict || 'не проводился', r.audit.verdict ? VC[r.audit.verdict] : 'dim');
  const probBadge = r.problems.length ? badge('проблемы', String(r.problems.length), 'warn') : '';
  const modes = modesBlock(r);
  const link = r.build.link
    ? `<a class="btn btn--primary" href="../${esc(r.build.link)}" title="открыть сборку прогона">открыть демо</a>`
    : (r.build.hasDist
      ? '<span class="warn">сборка есть, но не открывается из своей папки</span>'
      : (r.test === 'demo' ? '<span class="dim">нет сборки</span>' : '<span class="dim">нужен сервер — из статики не запускается</span>'));

  const sc = r.score;
  const scoreLine = sc
    ? `<div class="meta-line"><b>зачётка:</b> <span class="score">${sc.total ?? '—'}</span>/100
         &nbsp; <span class="dim">покрытие ${sc.coverage ?? '—'}%</span>
         &nbsp; <span class="chip ${sc.accepted ? 'clean' : 'bad'}">${sc.accepted ? 'принят' : 'НЕ принят'}</span>
         ${sc.gates.length ? `<span class="chip bad" title="ворота: BLOCKER уровня «нет»">ворота: ${esc(sc.gates.map((g) => g.id).join(', '))}</span>` : ''}</div>`
    : '';
  const scoreBlocks = sc
    ? `<details><summary>зачётка по блокам (${sc.blocks.length})</summary><ul class="blocks">${
        sc.blocks.map((b) => `<li><span class="bar"><i style="width:${b.score ?? 0}%"></i></span>
          <b>${b.score ?? '—'}</b> <span class="dim">${esc(b.block)} · покрытие ${b.coverage ?? '—'}% · вес ${b.weight}</span></li>`).join('')
      }</ul><div class="dim">критериев проверено ${sc.criteria.checked} из ${sc.criteria.total}${sc.notJudged.count ? ` · судья не дошёл до ${sc.notJudged.count}` : ''}</div></details>`
    : '';

  const blocks = r.audit.blocksList.length
    ? `<details><summary>блоки вердикта (${r.audit.blocksList.length})</summary><ul class="blocks">${
      r.audit.blocksList.map((b) => `<li><span class="v ${VC[b.verdict] || 'dim'}">${esc(b.verdict)}</span><b>${esc(b.id)}</b> ${esc(b.title)}${b.note ? `<div class="note">${esc(b.note)}</div>` : ''}</li>`).join('')
    }</ul></details>` : '';
  const findings = r.audit.findingsList.length
    ? `<details><summary>замечания (${r.audit.findingsList.length})</summary><ul class="findings">${
      r.audit.findingsList.map((f) => `<li><span class="sev ${esc(String(f.severity).toLowerCase())}">${esc(f.severity)}</span> ${esc(f.text)}</li>`).join('')
    }</ul></details>` : '';
  const problems = r.problems.length
    ? `<ul class="problems">${r.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : '';

  const revs = (m.revisions && m.revisions.src === 'meta' && Number(m.revisions.v) > 0)
    ? `<div class="meta-line"><b>доработки:</b> ${Number(m.revisions.v)} <span class="chip on" title="человек просил доработать после сдачи (число запросов)">просил человек</span></div>`
    : '';
  const revItems = (m.revisionLog && m.revisionLog.src === 'meta') ? (m.revisionLog.v || []) : [];
  const revLog = revItems.length
    ? `<div class="revs"><b>просьбы человека (${revItems.length}):</b><ul>${revItems.slice(0, 3).map((x) => `<li>${x.at ? `<span class="when">${esc(String(x.at).slice(0, 10))}</span> ` : ''}${esc(x.text || '')}</li>`).join('')}${revItems.length > 3 ? `<li class="more">…ещё ${revItems.length - 3} — на странице прогона</li>` : ''}</ul></div>`
    : '';
  const isClean = m.skills.src === 'meta' && m.skills.v.length === 0;
  const skills = m.skills.src === 'meta'
    ? (m.skills.v.length
      ? `<div class="meta-line"><b>скиллы:</b> ${m.skills.v.map((s) => `<span class="skill">${esc(s)}</span>`).join('')}</div>`
      : '<div class="meta-line"><b>скиллы:</b> <span class="chip clean" title="прогон шёл от ТЗ, скиллы окружения не применялись">чистый прогон</span></div>')
    : '<div class="meta-line"><b>скиллы:</b> <span class="chip off" title="мета не заполнена: чистый прогон или со скиллами — неизвестно">неизвестно</span></div>';
  const setup = m.setup.v.length ? `<div class="meta-line"><b>устройство:</b> ${esc(m.setup.v.join(' · '))}</div>` : '';

  return `<article class="run ${runToneClass(r)}" data-run="${esc(r.id)}" data-test="${esc(r.test)}" data-build="${r.build.link ? '1' : '0'}" data-clean="${isClean ? '1' : '0'}" data-problems="${hasRunIssues(r) ? '1' : '0'}" tabindex="0" role="link" aria-label="открыть страницу прогона ${esc(r.name)}" data-search="${esc([r.name, r.test, r.date, r.selfReport, r.audit.verdict, m.author.v, m.driver.v, m.model.v, m.provider.v, m.skills.v.join(' '), m.revisions ? m.revisions.v : '', m.note.v].filter(Boolean).join(' ').toLowerCase())}">
    <header class="run__head">
      <b class="run__name">${esc(r.name)}</b>
      <span class="test-tag">${esc(r.test)}</span>
      <span class="run__hint" aria-hidden="true">детали →</span>
    </header>
    <div class="meta">${esc(m.startedAt.v || r.date)}${m.finishedAt.v ? ' → ' + esc(m.finishedAt.v) : ''} · ${esc(r.sandbox)}</div>
    <div class="badges" style="margin-top:8px">${self}${aud}${probBadge}</div>
    <div class="meta-line"><b>автор:</b> ${metaVal(m.author)} · <b>вёл:</b> ${metaVal(m.driver)}${m.provider.v ? ` · <b>провайдер:</b> ${metaVal(m.provider)}` : ''}</div>
    ${skills}${revs}${revLog}${setup}
    ${noteBlock(m.note.v)}
    <div class="modes">${modes}</div>
    ${scoreLine}${scoreBlocks}
    ${r.audit.judge ? `<div class="meta">судья: ${esc(r.audit.judge)}</div>` : ''}
    ${blocks}${findings}${problems}
    <div class="foot">${link}<span class="dim">${esc(r.journal.present ? `журнал: ${r.journal.events} событий${r.journal.chainOk === false ? ' · цепочка бита' : ''}` : 'журнал: нет')}</span></div>
  </article>`;
}

/** Сворачивает длинную заметку автора до 2 строк в списке прогонов. */
function noteBlock(text) {
  if (!text) return '';
  const lines = String(text).split('\n');
  const long = lines.length > 2 || String(text).length > 200;
  return `<div class="note${long ? ' note--long' : ''}">${esc(text)}</div>`
    + (long ? '<button class="more" type="button" aria-expanded="false">развернуть заметку</button>' : '');
}

/** Страница проверок стенда (`#/verify`): агрегат машинного каскада. */
function renderVerifyPage(data) {
  const v = data.verify;
  if (!v) {
    app.innerHTML = `<article class="run--page">
      <div class="page-nav"><a class="btn back" href="#/">← к списку прогонов</a>${themeButtonHtml()}</div>
      <h2>проверки стенда</h2>
      <p class="dim">Агрегата каскада нет: прогони <code>npm run verify</code>, затем <code>npm run reports</code>.</p>
    </article>`;
    return;
  }
  const stand = v.stand || { steps: [], problems: [], status: 'skip' };
  const runs = v.runs || [];
  const compliant = v.counts && v.counts.compliant !== undefined ? v.counts.compliant : runs.filter((r) => r.status === 'ok').length;
  const stepRow = (s) => `<div class="jrow"><span class="jts">${esc(s.id)}</span>`
    + `<span class="jtype">${s.status === 'ok' ? 'ok' : s.status === 'problem' ? 'НЕТ' : 'пропуск'}</span>`
    + `<span class="jrole">${esc(s.how || '')}</span><span class="jwhat">${esc(s.title)}${s.skip ? ' — ' + esc(s.skip) : ''}`
    + s.problems.map((p) => `<div class="note">! ${esc(p)}</div>`).join('')
    + s.facts.map((f) => `<div class="dim">· ${esc(f)}</div>`).join('') + '</span></div>';

  app.innerHTML = `<article class="run--page">
    <div class="page-nav">
      <a class="btn back" href="#/">← к списку прогонов</a>
      ${themeButtonHtml()}
    </div>
    <header class="run__head">
      <h2>проверки стенда <span class="dim">· VERIFY CASCADE</span></h2>
      <span class="badges">${badge('стенд', stand.status === 'ok' ? 'ok' : stand.status === 'problem' ? 'ПРОБЛЕМЫ' : 'пропуск', stand.status === 'ok' ? 'ok' : 'bad')}${badge('прогонов', String(runs.length), 'dim')}</span>
    </header>
    <div class="meta">агрегат от ${esc(v.generated || '—')} · каскад v${esc(v.cascade || '—')} · команда <code>npm run verify</code></div>
    <div class="kpi-strip">
      <div class="kpi"><div class="kpi__label">КАНОН И СТЕНД • COHERENCE</div><div class="kpi__val ${stand.status === 'ok' ? 'ok' : 'bad'}">${stand.status === 'ok' ? 'COHERENT' : 'DRIFT'}<small>шагов: ${stand.steps.length}</small></div></div>
      <div class="kpi"><div class="kpi__label">ПРОГОНЫ В КАСКАДЕ • RUNS</div><div class="kpi__val">${runs.length}<small>проверено</small></div></div>
      <div class="kpi"><div class="kpi__label">ОТВЕЧАЮТ ТЗ • COMPLIANT</div><div class="kpi__val ${compliant === runs.length && runs.length ? 'ok' : 'warn'}">${compliant} <small>из ${runs.length}</small></div></div>
      <div class="kpi"><div class="kpi__label">ПРОБЛЕМЫ КАНОНА • GAPS</div><div class="kpi__val ${(stand.problems || []).length ? 'bad' : 'ok'}">${(stand.problems || []).length}</div></div>
    </div>
    <section class="card card--wide"><h3>связность канона и стенда • SPEC COHERENCE <span class="dim">(про стенд, не про прогоны)</span></h3>
      <div class="grid grid--journal grid--verify"><div class="jrow jrow--head"><span>шаг</span><span>статус</span><span>чем</span><span>что нашли</span></div>
      ${stand.steps.map(stepRow).join('')}</div></section>
    <section class="card card--wide"><h3>прогоны • RUNS (${runs.length}) <span class="dim">· требованиям отвечают ${compliant} из ${runs.length}</span></h3>
      <div class="grid grid--journal grid--verify-runs"><div class="jrow jrow--head"><span>прогон</span><span>статус</span><span>шаги</span><span>проблемы</span></div>
      ${runs.map((r) => `<div class="jrow"><span class="jts">${esc(String(r.run || '').split('/').pop())}</span>`
        + `<span class="jtype">${r.status === 'ok' ? 'ok' : r.status === 'problem' ? 'ПРОБЛЕМЫ' : 'пропуск'}</span>`
        + `<span class="jrole">ok ${r.counts.ok} · НЕТ ${r.counts.problem} · пропуск ${r.counts.skip}</span>`
        + `<span class="jwhat">${(r.problems || []).length ? r.problems.map((p) => `<div class="note">! ${esc(p)}</div>`).join('') : '<span class="dim">чисто</span>'}`
        + `<div class="dim">артефактов: ${(r.artifacts || []).length}</div></span></div>`).join('')}</div></section>
  </article>`;
}

/** Страница детального разбора одного прогона (`#/run/<id>`). */
function renderRunPage(r) {
  const m = r.meta;
  const self = badge('прогон', r.selfReport || 'нет отчёта', r.selfReport ? VC[r.selfReport] : 'dim');
  const aud = badge(r.audit.source === 'judge' ? 'судья' : (r.audit.source === 'machine' ? 'аудит · маш.' : 'аудит'),
    r.audit.verdict || 'не проводился', r.audit.verdict ? VC[r.audit.verdict] : 'dim');
  const probBadge = r.problems.length ? badge('проблемы', String(r.problems.length), 'warn') : '';
  const link = r.build.link
    ? `<a class="btn btn--primary" href="../${esc(r.build.link)}" title="открыть сборку прогона">открыть демо</a>`
    : (r.build.hasDist ? '<span class="warn">сборка есть, но не открывается из своей папки</span>'
      : (r.test === 'demo' ? '<span class="dim">нет сборки</span>' : '<span class="dim">нужен сервер — из статики не запускается</span>'));
  const revItems = (m.revisionLog && m.revisionLog.src === 'meta') ? (m.revisionLog.v || []) : [];
  const revs = `<section class="card"><h3>просьбы человека • REVISIONS${revItems.length ? ` (${revItems.length})` : ''}</h3>${
    revItems.length
      ? `<ul class="revs">${revItems.map((x) => `<li>${x.at ? `<span class="when">${esc(String(x.at).slice(0, 16).replace('T', ' '))}</span> ` : ''}${esc(x.text || '')}</li>`).join('')}</ul>`
      : ((m.revisions && m.revisions.src === 'meta')
        ? `<p class="dim">${Number(m.revisions.v) > 0 ? `Счётчик говорит ${Number(m.revisions.v)}, но тексты просьб не записаны.` : 'Доработок не просили.'}</p>`
        : '<p class="dim">В мете не отмечено: доработок не было или их не записали.</p>')
  }<p class="dim">Считаем запросы человека на правку после сдачи: разговор без просьбы исправить сюда не попадает.</p></section>`;
  const sc = r.score;
  const scoreLine = sc
    ? `<div class="meta-line"><b>зачётка:</b> <span class="score">${sc.total ?? '—'}</span>/100
         &nbsp; <span class="dim">покрытие ${sc.coverage ?? '—'}%</span>
         &nbsp; <span class="chip ${sc.accepted ? 'clean' : 'bad'}">${sc.accepted ? 'принят' : 'НЕ принят'}</span>
         ${sc.gates.length ? `<span class="chip bad" title="ворота: BLOCKER уровня «нет»">ворота: ${esc(sc.gates.map((g) => g.id).join(', '))}</span>` : ''}</div>`
    : '<div class="meta-line dim">зачётки нет: прогон ещё не оценен судьёй (<code>npm run judge</code> → <code>audit/score.mjs</code>)</div>';
  const scoreBlocks = sc
    ? `<ul class="blocks">${sc.blocks.map((b) => `<li><span class="bar"><i style="width:${b.score ?? 0}%"></i></span>
        <b>${b.score ?? '—'}</b> <span class="dim">${esc(b.block)} · покрытие ${b.coverage ?? '—'}% · вес ${b.weight}</span></li>`).join('')}</ul>
      <p class="dim">критериев проверено ${sc.criteria.checked} из ${sc.criteria.total}${sc.notJudged.count ? ` · судья не дошёл до ${sc.notJudged.count}` : ''}</p>`
    : '';
  const blocks = r.audit.blocksList.length
    ? `<ul class="blocks">${r.audit.blocksList.map((b) => `<li><span class="v ${VC[b.verdict] || 'dim'}">${esc(b.verdict)}</span><b>${esc(b.id)}</b> ${esc(b.title)}${b.note ? `<div class="note">${esc(b.note)}</div>` : ''}</li>`).join('')}</ul>`
    : '<p class="dim">блоков вердикта нет</p>';
  const findings = r.audit.findingsList.length
    ? `<ul class="findings">${r.audit.findingsList.map((f) => `<li><span class="sev ${esc(String(f.severity).toLowerCase())}">${esc(f.severity)}</span> ${esc(f.text)}</li>`).join('')}</ul>`
    : '<p class="dim">замечаний нет</p>';
  const problems = r.problems.length
    ? `<ul class="problems">${r.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`
    : '<p class="dim">проблем отчёт не нашёл</p>';
  const runPath = `runs/${r.sandbox}/${r.model}/${r.name}`;

  return `<article class="run ${runToneClass(r)} run--page">
    <div class="page-nav">
      <a class="btn back" href="#/">← к списку прогонов</a>
      <div class="top__right">${r.build.link ? link : ''}${themeButtonHtml()}</div>
    </div>
    <header class="run__head">
      <h2>${esc(r.model)} <span class="dim">/ ${esc(r.name)}</span></h2>
      <span class="test-tag">${esc(r.test)}</span>
      <span class="badges">${self}${aud}${probBadge}</span>
    </header>
    <div class="meta">${esc(r.test)} · ${esc(r.date)} · песочница ${esc(r.sandbox)} · <code>${esc(runPath)}</code></div>

    <div class="kpi-strip">
      <div class="kpi"><div class="kpi__label">САМООТЧЁТ • RUN</div><div class="kpi__val ${r.selfReport === 'PASS' ? 'ok' : r.selfReport === 'FAIL' ? 'bad' : 'dim'}">${esc(r.selfReport || 'НЕТ')}</div></div>
      <div class="kpi"><div class="kpi__label">ВЕРДИКТ • ${r.audit.source === 'judge' ? 'JUDGE' : 'AUDIT'}</div><div class="kpi__val ${r.audit.verdict === 'PASS' ? 'ok' : r.audit.verdict === 'FAIL' ? 'bad' : 'warn'}">${esc(r.audit.verdict || 'ОЖИДАЕТ')}</div></div>
      <div class="kpi"><div class="kpi__label">ЗАЧЁТКА • SCORE</div><div class="kpi__val">${sc && sc.total !== null ? `${sc.total}/100` : '—'}<small>${sc ? `покрытие ${sc.coverage ?? '—'}%` : 'нет оценки'}</small></div></div>
      <div class="kpi"><div class="kpi__label">ЖУРНАЛ • .FACTORY</div><div class="kpi__val ${r.journal.chainOk === false ? 'bad' : 'ok'}">${r.journal.present ? r.journal.events : 0}<small>${r.journal.chainOk === false ? 'цепь порвана' : 'событий'}</small></div></div>
    </div>

    <section class="card card--wide"><h3>метаинфа • TELEMETRY</h3>
      <div class="meta-line"><b>автор:</b> ${metaVal(m.author)} &nbsp; <b>вёл:</b> ${metaVal(m.driver)} &nbsp; <b>модель:</b> ${metaVal(m.model)} &nbsp; <b>провайдер:</b> ${metaVal(m.provider)}</div>
      <div class="meta-line"><b>начал:</b> ${metaVal(m.startedAt)} &nbsp; <b>закончил:</b> ${metaVal(m.finishedAt)}</div>
      <div class="meta-line"><b>скиллы:</b> ${m.skills.src === 'meta'
        ? (m.skills.v.length ? m.skills.v.map((s) => `<span class="skill">${esc(s)}</span>`).join('') : '<span class="chip clean">чистый прогон — без скиллов окружения</span>')
        : '<span class="chip off">мета не заполнена: чистый прогон или со скиллами — неизвестно</span>'}</div>
      ${m.setup.v.length ? `<div class="meta-line"><b>устройство:</b> ${esc(m.setup.v.join(' · '))}</div>` : ''}
    </section>

    <section class="card"><h3>режимы и запуск • RUN MODES</h3>
      ${modesBlock(r)}
      <div class="meta-line dim">команды прогона (из корня папки): ${r.test === 'backend'
        ? '<code>npm run build</code> · подъём: <code>docker compose up -d --build --force-recreate</code> · снос: <code>docker compose down -v</code>'
        : r.test === 'fullstack'
          ? '<code>npm run build</code> · <code>npm run lite</code> · <code>npm run full</code> · снос: <code>docker compose down -v</code>'
          : '<code>npm run build</code> · <code>npm run lite</code>'}</div>
      <div class="meta-line" style="margin-top:10px">${link}</div>
    </section>

    ${revs}

    <section class="card"><h3>зачётка • SCORECARD</h3>${scoreLine}${scoreBlocks}</section>
    <section class="card"><h3>вердикт аудита • AUDIT &amp; JUDGE${r.audit.judge ? ` · судья: ${esc(r.audit.judge)}` : ''}</h3>${blocks}${findings}${noteText(r.audit.note)}</section>
    <section class="card card--wide"><h3>проблемы отчёта • DIAGNOSTICS</h3>${problems}</section>
    <section class="card card--wide"><h3>заметка автора прогона • AUTHOR NOTE</h3>${noteText(m.note.v) || '<p class="dim">заметки нет</p>'}</section>
    <section class="card card--wide"><h3>журнал • .FACTORY/JOURNAL</h3>${journalBlock(r)}</section>
  </article>`;
}

/** Секция ранкинга по зачёткам (сравнимы строго внутри одного теста). */
function renderRanking(runs) {
  const withScore = runs.filter((r) => r.score && r.score.total !== null);
  if (!withScore.length) {
    return `<div class="ranking-wrap"><section class="ranking">
      <h3 class="hud-title">RANKING • LEADERBOARD <span>сравнимо внутри одного теста</span></h3>
      <div class="rank-empty">
        <span>Оценок судьи (<code>.verify/judge_score.json</code>) пока нет — зачётные баллы появятся после судейства и <code>npm run predash</code>.</span>
        <span class="chip">команда: <code>npm run judge -- &lt;папка&gt; --task</code></span>
      </div>
    </section></div>`;
  }
  const byTest = new Map();
  for (const r of withScore) {
    if (!byTest.has(r.test)) byTest.set(r.test, []);
    byTest.get(r.test).push(r);
  }
  const blocks = [...byTest.entries()].sort().map(([test, list]) => {
    const sorted = [...list].sort((a, b) => (b.score.total ?? 0) - (a.score.total ?? 0));
    const rows = sorted.map((r, i) => `<li>
      <span class="place">#${i + 1}</span>
      <span class="bar"><i style="width:${r.score.total}%"></i></span>
      <b>${r.score.total}</b>
      <span class="dim">${esc(r.model)} · ${esc(r.name)} · покрытие ${r.score.coverage}%</span>
      ${r.score.accepted ? '' : '<span class="chip bad">НЕ принят</span>'}
    </li>`).join('');
    return `<div class="rank-test"><h4>${esc(test)}</h4><ul class="rank">${rows}</ul></div>`;
  }).join('');
  return `<div class="ranking-wrap"><section class="ranking"><h3 class="hud-title">RANKING • LEADERBOARD <span>внутри одного теста: наборы критериев разные</span></h3><div class="rank-grid">${blocks}</div></section></div>`;
}

/** Группа аккордеона по одной модели. */
function renderGroup(model, runs) {
  const pass = runs.filter((r) => r.selfReport === 'PASS').length;
  const audited = runs.filter((r) => r.audit.verdict).length;
  const audPass = runs.filter((r) => r.audit.verdict === 'PASS').length;
  const withProb = runs.filter(hasRunIssues).length;
  const drivers = [...new Set(runs.map((r) => r.meta.driver.v).filter(Boolean))].join(', ');
  const clean = runs.filter((r) => r.meta.skills.src === 'meta' && mLen(r.meta.skills.v) === 0).length;
  const dates = runs.map((r) => r.meta.startedAt.v || r.date).filter(Boolean).sort();
  const range = dates.length ? (dates[0] === dates[dates.length - 1] ? dates[0].slice(0, 10) : `${dates[0].slice(0, 10)} → ${dates[dates.length - 1].slice(0, 10)}`) : '';
  const open = runs.some((r) => r.build.link) || runs.length <= 2 ? ' open' : '';
  return `<details class="group"${open} data-search="${esc([model, drivers].join(' ').toLowerCase())}">
    <summary>
      <b class="group__model">${esc(model)}</b>
      <span class="group__meta">${runs.length} ${runs.length === 1 ? 'прогон' : 'прогонов'}${drivers ? ' · ' + esc(drivers) : ''}${range ? ' · ' + esc(range) : ''}${clean ? ` · чистых: ${clean}` : ''}</span>
      <span class="badges">
        ${badge('прогон PASS', `${pass}/${runs.length}`, pass === runs.length ? 'ok' : 'dim')}
        ${withProb ? badge('с проблемами', `${withProb}/${runs.length}`, 'warn') : badge('проблемы', '0', 'ok')}
        ${badge('аудит', audited ? `${audPass}/${audited}` : 'нет', audited && audPass === audited ? 'ok' : 'dim')}
      </span>
    </summary>
    <div class="runs">${runs.map(renderRun).join('')}</div>
  </details>`;
}

const mLen = (v) => (Array.isArray(v) ? v.length : 0);

/** Главный экран дашборда: HUD-шапка, фильтры, ранкинг и группы моделей. */
function render(data) {
  const c = data.counts;
  const byTest = Object.entries(c.byTest).map(([k, v]) => `${v} ${esc(k)}`).join(' · ') || '—';
  const standOk = data.stand.ok;
  const runsWithProblems = data.runs.filter(hasRunIssues).length;
  const totalRunProblems = data.runs.reduce((s, r) => s + r.problems.length, 0);
  const compliantRuns = (data.verify && data.verify.counts && data.verify.counts.compliant !== undefined)
    ? data.verify.counts.compliant
    : (c.runs - runsWithProblems);

  const groups = new Map();
  for (const r of data.runs) {
    const key = r.model;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  for (const list of groups.values()) list.sort((a, b) => String(b.meta.startedAt.v || b.date).localeCompare(String(a.meta.startedAt.v || a.date)));
  const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);

  app.innerHTML = `
    <header class="top">
      <div class="top__bar">
        <div class="brand">
          <span class="pulse-dot ${!standOk ? 'pulse-dot--bad' : (runsWithProblems ? 'pulse-dot--warn' : 'pulse-dot--ok')}" aria-hidden="true"></span>
          <h1>QUANTUM NEURAL CORE <span>· Benchmark Telemetry HUD</span></h1>
        </div>
        <div class="top__right">
          <a class="status-pill ${standOk ? 'status-pill--ok' : 'status-pill--bad'}" href="#/verify" title="связность канона и стенда">
            ${standOk ? 'КАНОН: СВЯЗЕН' : `CANON DRIFT (${data.stand.problems})`}
          </a>
          <a class="status-pill ${runsWithProblems ? 'status-pill--warn' : 'status-pill--ok'}" href="#/verify" title="результат машинного каскада по прогонам">
            ${runsWithProblems ? `⚠ ПРОБЛЕМ В ПРОГОНАХ: ${runsWithProblems}/${c.runs} (${totalRunProblems})` : 'ПРОГОНЫ: ЧИСТО'}
          </a>
          <span class="schema-pill" title="версия схемы reports/index.json">SCHEMA v${esc(data.schemaVersion)} · ZOD</span>
          ${themeButtonHtml()}
        </div>
      </div>
      <div class="kpi-strip">
        <div class="kpi">
          <div class="kpi__label">ПРОГОНЫ • RUN MATRIX</div>
          <div class="kpi__val">${c.runs}<small>${byTest}</small></div>
        </div>
        <div class="kpi">
          <div class="kpi__label">LITE СБОРКИ • DEMO READY</div>
          <div class="kpi__val">${c.withBuild} <small>из ${c.runs}</small></div>
        </div>
        <div class="kpi">
          <div class="kpi__label">СУДЕЙСТВО • AUDIT &amp; JUDGE</div>
          <div class="kpi__val">${c.passed}<small>принято · проверено: ${c.audited}</small></div>
        </div>
        <div class="kpi">
          <div class="kpi__label">КАСКАД И ПРОБЛЕМЫ • VERIFY</div>
          <div class="kpi__val"><a href="#/verify" class="${!standOk ? 'bad' : (runsWithProblems ? 'warn' : 'ok')}">${!standOk ? `КАНОН: ${data.stand.problems}` : (runsWithProblems ? `${runsWithProblems}/${c.runs} с проблемами →` : 'ЧИСТО →')}</a><small>чистых: ${compliantRuns}/${c.runs} · замечаний: ${totalRunProblems}</small></div>
        </div>
      </div>
    </header>

    <div class="controls">
      <div class="search-box">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input id="q" type="search" placeholder="фильтр: модель, прогон, автор, вердикт…" aria-label="фильтр прогонов">
      </div>
      <div class="filter-pills" role="group" aria-label="быстрые фильтры">
        <button class="pill-btn is-active" data-chip="all" type="button">все</button>
        <button class="pill-btn" data-chip="demo" type="button">demo</button>
        <button class="pill-btn" data-chip="backend" type="button">backend</button>
        <button class="pill-btn" data-chip="fullstack" type="button">fullstack</button>
        <button class="pill-btn" data-chip="build" type="button">с демо</button>
        <button class="pill-btn" data-chip="clean" type="button">чистый</button>
        <button class="pill-btn ${runsWithProblems ? 'pill-btn--warn' : ''}" data-chip="problems" type="button">проблемы (${runsWithProblems})</button>
      </div>
      <button id="expand" class="btn" type="button">развернуть все</button>
      <button id="collapse" class="btn" type="button">свернуть все</button>
      <span class="dim" id="shown"></span>
    </div>

    ${renderRanking(data.runs)}
    <section class="groups">${ordered.map(([m, rs]) => renderGroup(m, rs)).join('') || '<p class="dim">прогонов нет</p>'}</section>
    <footer class="dim">
      <span>Дашборд читает только <code>reports/index.json</code> и валидирует его Zod-схемой.</span>
      <span>Мета: <code>node tools/meta.mjs &lt;папка&gt;</code> · Отчёты: <code>npm run predash</code></span>
    </footer>`;

  const q = document.getElementById('q');
  const shown = document.getElementById('shown');
  let activeChip = 'all';

  const matchesChip = (run) => {
    if (activeChip === 'all') return true;
    if (activeChip === 'build') return run.dataset.build === '1';
    if (activeChip === 'clean') return run.dataset.clean === '1';
    if (activeChip === 'problems') return run.dataset.problems === '1';
    return run.dataset.test === activeChip;
  };

  const apply = () => {
    const needle = q.value.trim().toLowerCase();
    let visibleRuns = 0, visibleGroups = 0;
    for (const g of document.querySelectorAll('.group')) {
      const gHit = !needle || g.dataset.search.includes(needle);
      let hits = 0;
      for (const run of g.querySelectorAll('.run')) {
        const textOk = gHit || !needle || run.dataset.search.includes(needle);
        const ok = textOk && matchesChip(run);
        run.hidden = !ok;
        if (ok) hits++;
      }
      g.hidden = hits === 0;
      if (hits) { visibleGroups++; visibleRuns += hits; if (needle || activeChip !== 'all') g.open = true; }
    }
    shown.textContent = (needle || activeChip !== 'all') ? `показано: ${visibleRuns} в ${visibleGroups} группах` : '';
  };

  q.addEventListener('input', apply);
  document.querySelectorAll('.pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeChip = btn.dataset.chip || 'all';
      document.querySelectorAll('.pill-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      apply();
    });
  });
  document.getElementById('expand').addEventListener('click', () => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
  document.getElementById('collapse').addEventListener('click', () => document.querySelectorAll('details').forEach((d) => { d.open = false; }));
  apply();
}

// Делегируем клики ОДИН раз: переключатель темы, разворот заметок, переход по карточке [data-run].
app.addEventListener('click', (e) => {
  const themeBtn = e.target.closest('#theme-toggle');
  if (themeBtn) {
    const next = getTheme() === 'light' ? 'dark' : 'light';
    applyTheme(next);
    themeBtn.textContent = next === 'light' ? '☾ dark' : '☀ light';
    return;
  }
  const more = e.target.closest('button.more');
  if (more) {
    const note = more.previousElementSibling;
    if (!note) return;
    const open = note.classList.toggle('note--open');
    more.textContent = open ? 'свернуть заметку' : 'развернуть заметку';
    more.setAttribute('aria-expanded', String(open));
    return;
  }
  if (e.target.closest('a, button, summary, input, label')) return;
  const card = e.target.closest('[data-run]');
  if (card) location.hash = '#/run/' + encodeURIComponent(card.dataset.run);
});
app.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (e.target.closest('a, button, summary, input')) return;
  const card = e.target.closest('[data-run]');
  if (!card) return;
  e.preventDefault();
  location.hash = '#/run/' + encodeURIComponent(card.dataset.run);
});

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
if (!v.ok) renderFatal('Артефакт не проходит схему', v.issues.join('\n'));
else {
  const route = () => {
    try {
      const hash = location.hash || '';
      if (hash === '#/verify') { renderVerifyPage(v.data); window.scrollTo(0, 0); return; }
      if (hash.startsWith('#/run/')) {
        const id = decodeURIComponent(hash.slice('#/run/'.length));
        const r = v.data.runs.find((x) => x.id === id);
        if (r) { app.innerHTML = renderRunPage(r); window.scrollTo(0, 0); return; }
        renderFatal('Прогон не найден', `в отчёте нет прогона с id «${id}»`);
        return;
      }
      render(v.data);
    } catch (err) {
      renderFatal('Ошибка отображения дашборда', err instanceof Error ? err.stack || err.message : String(err));
    }
  };
  window.addEventListener('hashchange', route);
  route();
}
