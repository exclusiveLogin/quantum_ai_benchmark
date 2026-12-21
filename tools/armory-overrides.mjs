/**
 * @fileoverview Командные оверрайды трасс Armory и оптика траверса.
 *
 * Оверрайд — md-файл команды, который сливается со встроенной трассой скилла (по умолчанию `merge`).
 * Каскад совпадает с Canon: проект (`armory_spec/overrides/`) → домен (`overrides/domains/<d>/`) →
 * задача (`armory_spec/tasks/<id>/overrides/`). Внутри уровня: `workflow.md` → `roles/<role>.md` →
 * `traces/<skill>.md`. `traversal.md` задаёт оптику init/explorer (`exclude`/`include`).
 *
 * Шаги встроенной трассы размечены в SKILL.md маркерами `<!-- step: <id> [locked] -->`:
 * locked-шаги стерегут FSM и гейты, `replace`/`remove` на них отбиваются.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { OverrideFront, checkArmory } from '../schema/armory.mjs';
import { ENGINE_ROOT, gitPrefix, isDir, isFile, isInsideChildArmoryScope, listChildArmoryScopes, matchScope, normPath, scopeGitPath, sha256Text } from './armory-core.mjs';

/** Встроенные исключения оптики: служебное и мусор сборки. */
export const BUILD_DIRS = ['node_modules', 'dist', 'build', 'coverage', 'vendor'];

/** Сам движок Armory не размечается как продукт проекта (нулевой слой каскада оптики). */
export const ENGINE_EXCLUDE = [
  'tools/armory*.mjs',
  'tools/armory-viz/**',
  'schema/armory.mjs',
  'armory_spec/**',
  'ARMORY.md',
  '**/armory-plugin.mjs',
];

const OVERRIDE_OPS = ['after', 'before', 'replace', 'remove'];

// ---------- frontmatter и разбор файла оверрайда ----------

/**
 * Мини-парсер YAML-frontmatter: `key: value`, `key: [a, b]` и списки `- item`.
 * Полный YAML не нужен: схема оверрайда плоская.
 *
 * @param {string} text
 * @returns {{ front: Record<string, unknown>, body: string }}
 */
export function parseFrontmatter(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { front: {}, body: src };
  const front = {};
  let listKey = null;
  for (const rawLine of m[1].split(/\r?\n/)) {
    const line = rawLine.replace(/\s+#.*$/, '');
    if (!line.trim()) continue;
    const item = line.match(/^\s*-\s+(.+)$/);
    if (item && listKey) {
      front[listKey].push(item[1].trim().replace(/^['"]|['"]$/g, ''));
      continue;
    }
    const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (!kv) continue;
    const [, key, valRaw] = kv;
    const val = valRaw.trim();
    if (val === '') {
      front[key] = [];
      listKey = key;
    } else if (val.startsWith('[') && val.endsWith(']')) {
      front[key] = val.slice(1, -1).split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
      listKey = null;
    } else {
      front[key] = val.replace(/^['"]|['"]$/g, '');
      listKey = null;
    }
  }
  return { front, body: src.slice(m[0].length) };
}

/**
 * Разбор файла оверрайда: frontmatter + общий текст + блоки `## after|before|replace|remove: <step>`.
 *
 * @param {string} text
 * @param {string} rel путь файла (для сообщений)
 */
export function parseOverrideText(text, rel) {
  const { front, body } = parseFrontmatter(text);
  const v = checkArmory(OverrideFront, front, rel);
  const errors = v.ok ? [] : v.issues.map((i) => `${rel}: ${i}`);
  const fm = v.ok ? v.data : { mode: 'merge', exclude: [], include: [] };
  const general = [];
  const blocks = [];
  let cur = null;
  for (const line of body.split(/\r?\n/)) {
    const h = line.match(/^##\s+(after|before|replace|remove)\s*:\s*([A-Za-z0-9_.-]+)\s*$/i);
    if (h) {
      cur = { op: h[1].toLowerCase(), step: h[2], lines: [] };
      blocks.push(cur);
      continue;
    }
    if (cur) cur.lines.push(line); else general.push(line);
  }
  return {
    file: rel,
    mode: fm.mode,
    exclude: fm.exclude,
    include: fm.include,
    general: general.join('\n').trim(),
    blocks: blocks.map((b) => ({ op: b.op, step: b.step, text: b.lines.join('\n').trim() })),
    errors,
  };
}

// ---------- каскад файлов ----------

/** Каталоги уровней каскада, которые существуют на диске. */
export function overrideLevelDirs(root, { domain = null, taskId = null } = {}) {
  const spec = path.join(root, 'armory_spec');
  const levels = [{ level: 'project', dir: path.join(spec, 'overrides') }];
  if (domain) levels.push({ level: `domain:${domain}`, dir: path.join(spec, 'overrides', 'domains', domain) });
  if (taskId) levels.push({ level: `task:${taskId}`, dir: path.join(spec, 'tasks', taskId, 'overrides') });
  return levels.filter((l) => isDir(l.dir));
}

function readOverrideAt(root, abs, level, type) {
  if (!isFile(abs)) return null;
  const rel = normPath(path.relative(root, abs));
  return { level, type, ...parseOverrideText(fs.readFileSync(abs, 'utf8'), rel) };
}

/**
 * Слои оверрайдов для скилла и роли по каскаду. `replace` во frontmatter
 * отбрасывает слои того же типа с уровней ниже.
 *
 * @param {string} root
 * @param {{ skill?: string|null, role?: string|null, domain?: string|null, taskId?: string|null }} ctx
 */
export function collectOverrides(root, { skill = null, role = null, domain = null, taskId = null } = {}) {
  const layers = [];
  for (const { level, dir } of overrideLevelDirs(root, { domain, taskId })) {
    const cand = [
      [path.join(dir, 'workflow.md'), 'workflow'],
      role ? [path.join(dir, 'roles', `${role}.md`), `role:${role}`] : null,
      skill ? [path.join(dir, 'traces', `${skill}.md`), `trace:${skill}`] : null,
    ].filter(Boolean);
    for (const [abs, type] of cand) {
      const layer = readOverrideAt(root, abs, level, type);
      if (layer) layers.push(layer);
    }
  }
  const kept = [];
  for (let i = 0; i < layers.length; i++) {
    const replacedLater = layers.slice(i + 1).some((l) => l.type === layers[i].type && l.mode === 'replace');
    if (!replacedLater) kept.push(layers[i]);
  }
  return kept;
}

/** Все md-файлы оверрайдов проекта (все уровни) — для `trace list|check`, хешей и `sources.json`. */
export function listOverrideFiles(root) {
  const out = [];
  const walk = (dir) => {
    if (!isDir(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else if (e.name.endsWith('.md')) out.push(normPath(path.relative(root, abs)));
    }
  };
  walk(path.join(root, 'armory_spec', 'overrides'));
  const tasksDir = path.join(root, 'armory_spec', 'tasks');
  if (isDir(tasksDir)) {
    for (const t of fs.readdirSync(tasksDir)) {
      if (t === 'archive' || t.startsWith('.')) continue;
      walk(path.join(tasksDir, t, 'overrides'));
    }
  }
  return out.sort();
}

/** Хеш всех оверрайдов: хук по нему замечает правку и один раз сигналит `overrides_updated`. */
export function overridesHash(root) {
  const files = listOverrideFiles(root);
  if (!files.length) return null;
  return sha256Text(JSON.stringify(files.map((f) => [f, fs.readFileSync(path.join(root, f), 'utf8')])));
}

// ---------- шаги встроенной трассы ----------

/** Путь к SKILL.md: сначала проект, затем движок; `.agents` — источник, `.cursor` — зеркало. */
export function findSkillFile(root, skill) {
  for (const base of [root, ENGINE_ROOT]) {
    for (const dir of ['.agents', '.cursor']) {
      const abs = path.join(base, dir, 'skills', skill, 'SKILL.md');
      if (isFile(abs)) return abs;
    }
  }
  return null;
}

/** Список скиллов Armory, известных проекту или движку. */
export function listArmorySkills(root) {
  const set = new Set();
  for (const base of [root, ENGINE_ROOT]) {
    const dir = path.join(base, '.agents', 'skills');
    if (!isDir(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith('armory-') && isFile(path.join(dir, name, 'SKILL.md'))) set.add(name);
    }
  }
  return [...set].sort();
}

/**
 * Шаги трассы по маркерам `<!-- step: <id> [locked] -->`. Текст шага — от маркера
 * до следующего маркера или заголовка `## `.
 *
 * @param {string} md
 * @returns {{ id: string, locked: boolean, text: string }[]}
 */
export function parseSkillSteps(md) {
  const steps = [];
  let cur = null;
  for (const line of String(md || '').split(/\r?\n/)) {
    const m = line.match(/<!--\s*step:\s*([A-Za-z0-9_.-]+)(\s+locked)?\s*-->/);
    if (m) {
      cur = { id: m[1], locked: Boolean(m[2]), lines: [line.replace(m[0], '').trimEnd()] };
      steps.push(cur);
      continue;
    }
    if (/^##\s/.test(line)) { cur = null; continue; }
    if (cur) cur.lines.push(line);
  }
  return steps.map((s) => ({ id: s.id, locked: s.locked, text: s.lines.join('\n').trim() }));
}

/**
 * Слияние встроенных шагов со слоями оверрайдов.
 * Якорь трассы скилла обязан существовать; якоря workflow/role, которых нет в этом скилле,
 * пропускаются (такие файлы общие для многих трасс).
 *
 * @param {{ id: string, locked: boolean, text: string }[]} steps
 * @param {ReturnType<typeof collectOverrides>} layers
 */
export function mergeTrace(steps, layers) {
  let list = steps.map((s) => ({ ...s, source: 'builtin', inserted: false }));
  const general = [];
  const errors = [];
  for (const layer of layers) {
    errors.push(...layer.errors);
    if (layer.general) general.push({ source: layer.file, level: layer.level, type: layer.type, text: layer.general });
    const strict = layer.type.startsWith('trace:');
    for (const b of layer.blocks) {
      const idx = list.findIndex((s) => s.id === b.step && !s.inserted);
      if (idx < 0) {
        if (strict) errors.push(`${layer.file}: якорь «${b.op}: ${b.step}» не найден в трассе (${steps.map((s) => s.id).join(', ') || 'шагов нет'})`);
        continue;
      }
      const target = list[idx];
      const entry = { id: `${b.step}:${b.op}`, locked: false, text: b.text, source: layer.file, inserted: true };
      if (b.op === 'after') {
        let at = idx + 1;
        while (at < list.length && list[at].inserted && list[at].id.startsWith(`${b.step}:`)) at++;
        list.splice(at, 0, entry);
      } else if (b.op === 'before') {
        list.splice(idx, 0, entry);
      } else if (target.locked) {
        errors.push(`${layer.file}: шаг «${b.step}» locked — ${b.op} запрещён (допиши рядом через after/before)`);
      } else if (b.op === 'replace') {
        list[idx] = { ...target, text: b.text, source: layer.file };
      } else if (b.op === 'remove') {
        list.splice(idx, 1);
      }
    }
  }
  return { steps: list, general, errors };
}

/**
 * Итоговая трасса скилла с учётом каскада.
 *
 * @param {string} root
 * @param {{ skill: string, role?: string|null, domain?: string|null, taskId?: string|null }} ctx
 */
export function resolveTrace(root, { skill, role = null, domain = null, taskId = null }) {
  const skillFile = findSkillFile(root, skill);
  const steps = skillFile ? parseSkillSteps(fs.readFileSync(skillFile, 'utf8')) : [];
  const layers = collectOverrides(root, { skill, role, domain, taskId });
  const merged = mergeTrace(steps, layers);
  if (!skillFile) merged.errors.unshift(`скилл ${skill} не найден (.agents/skills/${skill}/SKILL.md)`);
  const relSkill = skillFile ? normPath(path.relative(root, skillFile)) : null;
  return { skill, skillFile: relSkill && !relSkill.startsWith('..') ? relSkill : (skillFile ? normPath(skillFile) : null), layers, ...merged };
}

/**
 * Короткая сводка оверрайдов для системной вставки хука: правила команды и вставленные шаги
 * активного скилла. Пустая строка — оверрайдов нет.
 *
 * @param {string} root
 * @param {{ skill?: string|null, role?: string|null, taskId?: string|null }} ctx
 * @param {number} [limit] предел длины, дальше — отсылка к `trace show`
 */
export function overridesBrief(root, { skill = null, role = null, taskId = null }, limit = 600) {
  if (!listOverrideFiles(root).length) return '';
  const res = resolveTrace(root, { skill: skill || 'armory-coordinator', role, taskId });
  const parts = [
    ...res.general.map((g) => g.text.replace(/\s+/g, ' ')),
    ...res.steps.filter((s) => s.inserted || s.source !== 'builtin').map((s) => `${s.id}: ${s.text.replace(/\s+/g, ' ')}`),
  ];
  if (res.errors.length) parts.push(`ошибки: ${res.errors.length}`);
  if (!parts.length) return '';
  const text = parts.join(' | ');
  const cmd = `node tools/armory.mjs trace show ${res.skill}`;
  return text.length > limit ? `${text.slice(0, limit)}… полностью: \`${cmd}\`` : `${text} (\`${cmd}\`)`;
}

/** Текст итоговой трассы: общие правила слоёв, затем шаги с пометкой источника вставок. */
export function formatTrace(res) {
  const out = [];
  if (res.general.length) {
    out.push('Правила команды:');
    for (const g of res.general) out.push(`- [${g.level}/${g.type}] ${g.text.replace(/\n+/g, ' ')} (${g.source})`);
  }
  out.push(`Шаги (${res.steps.length}):`);
  for (const s of res.steps) {
    const tag = s.inserted ? `+ ${s.id} (${s.source})` : `${s.id}${s.locked ? ' [locked]' : ''}${s.source !== 'builtin' ? ` (заменён: ${s.source})` : ''}`;
    out.push(`- ${tag}${s.inserted ? `: ${s.text.replace(/\n+/g, ' ')}` : ''}`);
  }
  if (res.errors.length) out.push('Ошибки:', ...res.errors.map((e) => `- ${e}`));
  return out.join('\n');
}

/**
 * Проверка всех оверрайдов проекта: трасса каждого `traces/<skill>.md` и locked-шаги
 * под workflow/role-слоями во всех скиллах.
 *
 * @returns {string[]} ошибки
 */
export function checkOverrides(root) {
  const files = listOverrideFiles(root);
  if (!files.length) return [];
  const errors = new Set();
  const contexts = [];
  for (const rel of files) {
    const m = rel.match(/^armory_spec\/(?:overrides\/(?:domains\/([^/]+)\/)?|tasks\/([^/]+)\/overrides\/)(.+)$/);
    if (!m) continue;
    const [, domain = null, taskId = null, tail] = m;
    const trace = tail.match(/^traces\/(.+)\.md$/);
    const role = tail.match(/^roles\/(.+)\.md$/);
    if (trace) contexts.push({ skill: trace[1], role: null, domain, taskId });
    else if (role || tail === 'workflow.md') {
      for (const skill of listArmorySkills(root)) contexts.push({ skill, role: role ? role[1] : null, domain, taskId });
    } else if (tail === 'traversal.md') {
      const parsed = parseOverrideText(fs.readFileSync(path.join(root, rel), 'utf8'), rel);
      parsed.errors.forEach((e) => errors.add(e));
    } else {
      errors.add(`${rel}: неизвестный тип оверрайда (ожидается workflow.md, roles/<role>.md, traces/<skill>.md, traversal.md)`);
    }
  }
  for (const ctx of contexts) {
    for (const e of resolveTrace(root, ctx).errors) errors.add(e);
  }
  return [...errors].sort();
}

// ---------- оптика траверса ----------

/**
 * Оптика проекта: `traversal.md` уровня проекта (globs) + тексты доменных `traversal.md`.
 * Globs действуют на весь проект, доменные файлы дают только текст правил.
 */
export function readTraversal(root) {
  const proj = readOverrideAt(root, path.join(root, 'armory_spec', 'overrides', 'traversal.md'), 'project', 'traversal');
  const texts = [];
  if (proj?.general) texts.push({ source: proj.file, text: proj.general });
  const domDir = path.join(root, 'armory_spec', 'overrides', 'domains');
  if (isDir(domDir)) {
    for (const d of fs.readdirSync(domDir).sort()) {
      const layer = readOverrideAt(root, path.join(domDir, d, 'traversal.md'), `domain:${d}`, 'traversal');
      if (layer?.general) texts.push({ source: layer.file, text: layer.general });
    }
  }
  return {
    file: proj?.file || null,
    exclude: proj?.exclude || [],
    include: proj?.include || [],
    texts,
  };
}

/**
 * Фильтр оптики: `include` проекта → `exclude` проекта → встроенный дефолт
 * (скрытые сегменты, мусор сборки, сам движок).
 *
 * @param {string} root
 * @returns {(rel: string) => boolean}
 */
export function makeTraversalFilter(root) {
  const t = readTraversal(root);
  const childScopes = listChildArmoryScopes(root);
  return (relRaw) => {
    const rel = normPath(relRaw);
    if (!rel) return false;
    if (t.include.length && matchScope(rel, t.include)) return true;
    if (isInsideChildArmoryScope(root, rel, childScopes)) return false;
    if (t.exclude.length && matchScope(rel, t.exclude)) return false;
    const segs = rel.split('/');
    if (segs.some((s) => s.startsWith('.'))) return false;
    if (segs.some((s) => BUILD_DIRS.includes(s))) return false;
    if (matchScope(rel, ENGINE_EXCLUDE)) return false;
    return true;
  };
}

/** Разовая проверка файла по оптике (для точечных мест вроде `feature add --file`). */
export function isTraversable(root, rel) {
  return makeTraversalFilter(root)(rel);
}

function gitListFiles(root) {
  const r = spawnSync('git', ['-C', root, 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.'], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.status !== 0 || !r.stdout) return null;
  const prefix = gitPrefix(root);
  return r.stdout.split('\0').filter(Boolean).map((rel) => scopeGitPath(rel, prefix)).filter(Boolean);
}

function walkAll(root, rel = '', depth = 0, out = []) {
  if (depth > 40) return out;
  let entries = [];
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walkAll(root, childRel, depth + 1, out);
    else out.push(normPath(childRel));
  }
  return out;
}

/**
 * Все файлы проекта без оптики: git ls-files (уважает .gitignore), иначе обход диска.
 * Удалённые, но ещё учтённые git файлы отсекаются.
 */
export function listAllProjectFiles(root) {
  const fromGit = gitListFiles(root);
  const list = fromGit ?? walkAll(root);
  return [...new Set(list)].filter((rel) => isFile(path.join(root, rel))).sort();
}

/** Файлы проекта через оптику траверса. */
export function listProjectFiles(root) {
  const keep = makeTraversalFilter(root);
  return listAllProjectFiles(root).filter(keep);
}

export { OVERRIDE_OPS };
