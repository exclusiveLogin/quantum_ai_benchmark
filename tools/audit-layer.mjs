#!/usr/bin/env node
/**
 * Слой «аудитор» — критик СО СТОРОНЫ ИСПОЛНИТЕЛЯ.
 *
 * Что делает инструмент (модель запускает человек или агент — сам стенд модели не поднимает):
 *   1) собирает задание для аудитора: прогон, ПУБЛИЧНАЯ часть требований (ТЗ и приёмки), артефакты каскада;
 *   2) проверяет пришедший ответ: `auditor_verdict.json` против схемы;
 *   3) следит за правилом видимости: в артефакте аудитора НЕ ДОЛЖНО быть id пунктов глобального DoD
 *      (он помогает исполнителю, а не подсказывает, что посмотрит судья).
 *
 * Запуск:
 *   node tools/audit-layer.mjs <папка прогона>              собрать задание и проверить, если ответ уже есть
 *   node tools/audit-layer.mjs <папка прогона> --task       только собрать задание
 *   node tools/audit-layer.mjs <папка прогона> --check      только проверить ответ
 *
 * Артефакты: <прогон>/.verify/auditor_task.md (задание), <прогон>/.verify/auditor_verdict.json (ответ).
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { AuditorVerdict, checkVerify } from '../schema/verify.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes('--' + n);
const target = args.find((a) => !a.startsWith('--'));
if (!target) { console.error('укажи папку прогона: node tools/audit-layer.mjs <папка>'); process.exit(2); }
const runDir = path.resolve(ROOT, target);
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const isFile = (p) => { try { return fs.statSync(p).isFile() } catch { return false } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } };
const read = (p) => fs.readFileSync(p, 'utf8');

/** Публичная часть требований: ТЗ и приёмки. Глобальный DoD (audit/dod) сюда НЕ входит. */
function publicSpecs() {
  const out = [];
  for (const dir of ['spec', 'spec-backend', 'spec-fullstack']) {
    const d = path.join(ROOT, dir);
    if (!isDir(d)) continue;
    for (const f of fs.readdirSync(d).sort()) {
      if (!/\.(md|json)$/.test(f)) continue;
      if (/^ACCEPTANCE|^PROMPT|^settings\.json$|^DESIGN|^CLICK-MAP|^MATH|^API|^DOMAIN|^SECURITY/.test(f)) {
        out.push({ file: `${dir}/${f}`, text: read(path.join(d, f)) });
      }
    }
  }
  return out;
}

/** Что проверено машинно: сводка каскада плюс его артефакты. */
function verifyFacts(runDir) {
  const dir = path.join(runDir, '.verify');
  if (!isDir(dir)) return { summary: null, artifacts: [] };
  let summary = null;
  const sf = path.join(dir, 'verify_summary.json');
  if (isFile(sf)) { try { summary = JSON.parse(read(sf)) } catch { /* проверку ниже скажет --check */ } }
  const artifacts = fs.readdirSync(dir).filter((f) => f.startsWith('verify_') && f.endsWith('.json')).sort();
  return { summary, artifacts };
}

/** Дерево прогона: что лежит, без содержимого node_modules и сборок. */
function tree(dir, prefix = '', depth = 0) {
  if (depth > 3) return '';
  const lines = [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return '' }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (['node_modules', 'dist', '.git', '.verify'].includes(e.name)) continue;
    lines.push(prefix + e.name + (e.isDirectory() ? '/' : ''));
    if (e.isDirectory()) lines.push(tree(path.join(dir, e.name), prefix + '  ', depth + 1));
  }
  return lines.filter(Boolean).join('\n');
}

function buildTask() {
  const specs = publicSpecs();
  const { summary, artifacts } = verifyFacts(runDir);
  const outDir = path.join(runDir, '.verify');
  fs.mkdirSync(outDir, { recursive: true });
  const lines = [];
  lines.push('# Задание аудитору: проверь прогон изнутри');
  lines.push('');
  lines.push('Ты — **аудитор**: критик со стороны исполнителя. Твоя задача — найти, где исполнитель себе врёт,');
  lines.push('и подтвердить, что он сделал по требованиям. Глобальный DoD тебе недоступен и не нужен: смотри');
  lines.push('на требования ТЗ и приёмки и на то, что реально лежит в прогоне.');
  lines.push('');
  lines.push(`Прогон: \`${rel(runDir)}\``);
  lines.push('');
  lines.push('## Что проверено машиной (артефакты каскада)');
  if (summary) {
    lines.push(`Статус: ${summary.status}; шагов ${summary.steps.length}: ` + summary.steps.map((s) => `${s.id}=${s.status}`).join(', '));
    if (summary.problems.length) { lines.push('', 'Проблемы каскада:'); for (const p of summary.problems) lines.push('- ' + p); }
    lines.push('', 'Файлы: ' + artifacts.join(', '));
  } else lines.push('Каскад не гоняли — прогони `npm run verify` и посмотри артефакты.');
  lines.push('');
  lines.push('## Дерево прогона');
  lines.push('```');
  lines.push(tree(runDir));
  lines.push('```');
  lines.push('');
  lines.push('## Требования (публичная часть)');
  for (const s of specs) {
    lines.push('', `### ${s.file}`, '```', s.text.slice(0, 6000), '```');
  }
  lines.push('');
  lines.push('## Что вернуть');
  lines.push('Файл `.verify/auditor_verdict.json` строго по схеме:');
  lines.push('```json');
  lines.push(JSON.stringify({
    schemaVersion: '1', run: rel(runDir), role: 'аудитор', model: null,
    checkedAt: new Date().toISOString(), scope: ['что смотрел'],
    findings: [{ item: 'пункт требования или область', verdict: 'ok|gap|doubt', evidence: 'файл:строка / команда / кадр', note: '' }],
    summary: 'коротко: что нашёл', verdict: 'PASS|FAIL|WARN',
  }, null, 2));
  lines.push('```');
  lines.push('Правила: у каждой находки — доказательство; id пунктов глобального DoD не упоминай (его у тебя нет).');
  const taskFile = path.join(outDir, 'auditor_task.md');
  fs.writeFileSync(taskFile, lines.join('\n') + '\n', 'utf8');
  console.log('задание аудитору: ' + rel(taskFile));
  return taskFile;
}

function checkAnswer() {
  const f = path.join(runDir, '.verify', 'auditor_verdict.json');
  if (!isFile(f)) { console.log('ответа аудитора нет: ' + rel(f)); return 1; }
  let raw;
  try { raw = JSON.parse(read(f)); } catch (e) { console.error('auditor_verdict.json не читается: ' + e.message); return 1; }
  const v = checkVerify(AuditorVerdict, raw, 'auditor_verdict.json');
  if (!v.ok) { console.error('артефакт аудитора не прошёл схему:\n  ' + v.issues.join('\n  ')); return 1; }
  const problems = [];
  if (!v.data.findings.length) problems.push('ни одной находки: аудитор не сказал ничего');
  if (v.data.findings.some((x) => !x.evidence || x.evidence.length < 3)) problems.push('находка без доказательства');
  // Правило видимости: id пунктов глобального DoD (вида 12.20) в артефакте аудитора быть не должно.
  const text = JSON.stringify(v.data);
  const dodIds = [...new Set((text.match(/\b\d{1,2}\.\d{1,2}\b/g) || []))];
  const known = dodIds.filter((id) => isDir(path.join(ROOT, 'audit', 'dod')) && fs.readdirSync(path.join(ROOT, 'audit', 'dod')).some((f2) => {
    if (!/^\d\d-.*\.md$/.test(f2)) return false;
    return read(path.join(ROOT, 'audit', 'dod', f2)).includes('| ' + id + ' |');
  }));
  if (known.length) problems.push('в артефакте аудитора id пунктов глобального DoD (он их не видит): ' + known.join(', '));
  if (problems.length) { console.error('аудит не принят:\n  ' + problems.join('\n  ')); return 1; }
  console.log(`аудит принят: вердикт ${v.data.verdict}, находок ${v.data.findings.length}`);
  return 0;
}

if (!flag('check')) buildTask();
process.exit(flag('task') ? 0 : checkAnswer());
