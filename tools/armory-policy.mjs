/**
 * @fileoverview Политика доступа по ролям и фазам Armory (`tools/armory-policy.mjs`).
 *
 * Главный инвариант:
 *   - Пока оверлей не активен (нет `.armory/sessions/<id>.json`), обычные прогоны QNC
 *     не затрагиваются (кроме защиты шаримого `armory_spec/canon/` от не-architect);
 *   - Правка `armory_spec/canon/**` — ЖЁСТКИЙ fail-closed для любой роли кроме `architect`.
 */
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  findOtherBusySessions,
  formatArmoryXml,
  hasArmoryOverlay,
  matchScope,
  normPath,
  parseCliArgs,
  readArmoryConfig,
  readCanon,
  readSession,
  readTaskMeta,
  resolveArmoryRootFromAffect,
  resolveCliRoot,
  shellAffectPath,
  resolveSessionId,
} from './armory-core.mjs';
import { protectedSetOf } from './armory-protect.mjs';

const isCanonPath = (rel) => normPath(rel).startsWith('armory_spec/canon/');
const isConfigPath = (rel) => normPath(rel) === 'armory_spec/config.json';
const isOverridePath = (rel) => /^armory_spec\/(?:overrides\/|tasks\/[^/]+\/overrides\/)/.test(normPath(rel));
const isArmoryMetaPath = (rel) => {
  const n = normPath(rel);
  return n.startsWith('armory_spec/') || n.startsWith('.armory/');
};
const isProbeOrTest = (rel) => /(?:^|\/)(?:probes|tests?|__tests__)\/|(?:\.probe|\.test|\.spec)\./i.test(normPath(rel));

/** Корни защищённых наборов: удаление предка (`rm -rf armory_spec`) задевает их целиком. */
const PROTECTED_ROOTS = [
  'armory_spec/canon', 'armory_spec/config.json', 'armory_spec/overrides', 'armory_spec/process',
  'armory_spec/codemode', 'ARMORY.md', 'schema/armory.mjs', 'tools', '.cursor/hooks.json',
  '.claude/settings.json', '.cursor/skills', '.agents/skills',
];
const WRITE_VERBS = new Set(['rm', 'rmdir', 'unlink', 'shred', 'mv', 'cp', 'install', 'tee', 'touch', 'truncate', 'ln',
  'del', 'erase', 'rd', 'Remove-Item', 'Move-Item', 'Copy-Item', 'New-Item', 'Set-Content', 'Out-File', 'Add-Content']);
const DESTRUCTIVE_VERBS = new Set(['rm', 'rmdir', 'unlink', 'shred', 'del', 'erase', 'rd', 'Remove-Item', 'mv', 'Move-Item']);
const DEST_ONLY_VERBS = new Set(['cp', 'install', 'Copy-Item']);

/**
 * Цели записи shell-команды в координатах скоупа.
 *
 * Пишет команда туда, куда смотрит редирект (`> file`, `2> file`), и в аргументы пишущих команд
 * (`rm`, `mv`, `cp`, `tee`, `sed -i`, `git checkout|restore|clean`, PowerShell-аналоги). Упоминание пути
 * без записи (`node tools/armory.mjs status 2>&1`, `cat armory_spec/canon/rules.json`) целью не считается.
 * `cd <dir>` в цепочке сдвигает базу относительных путей. Разбор консервативный: `node -e` с записью
 * в fs не виден — это ловит слой эффекта (`tamper`).
 *
 * @param {string} root
 * @param {string} command
 * @param {string} [cwd]
 * @returns {{ rel: string, destructive: boolean }[]}
 */
export function shellWriteTargets(root, command, cwd = process.cwd()) {
  const out = [];
  let base = path.resolve(cwd || process.cwd());
  const push = (raw, destructive) => {
    const clean = String(raw || '').replace(/^['"]|['"]$/g, '');
    if (!clean || clean.startsWith('-') || clean.startsWith('$')) return;
    const globAt = clean.search(/[*?[]/);
    const literal = globAt >= 0 ? clean.slice(0, globAt).replace(/[^/\\]*$/, '') : clean;
    const abs = path.resolve(base, literal || '.');
    const rel = normPath(path.relative(root, abs));
    if (rel.startsWith('..') || path.isAbsolute(rel)) return;
    out.push({ rel: rel === '' ? '.' : rel, destructive: destructive || globAt >= 0 });
  };
  const segments = String(command || '').split(/&&|\|\||;|\||\n/);
  for (const seg of segments) {
    const redirRx = /(^|[^=\-<>&\d])(?:\d|&)?>>?(?!&)\s*([^\s;|&<>()]+)/g;
    let m;
    while ((m = redirRx.exec(seg))) push(m[2], false);
    const tokens = seg.replace(/\\/g, '/').split(/[\s'"]+/).filter(Boolean);
    if (tokens[0] === 'cd' && tokens[1]) {
      base = path.resolve(base, tokens[1]);
      continue;
    }
    for (let i = 0; i < tokens.length; i += 1) {
      const verb = tokens[i].split('/').pop();
      let args = null;
      let destructive = false;
      let destOnly = false;
      if (WRITE_VERBS.has(verb)) {
        args = tokens.slice(i + 1);
        destructive = DESTRUCTIVE_VERBS.has(verb);
        destOnly = DEST_ONLY_VERBS.has(verb);
      } else if (verb === 'sed' && tokens.slice(i + 1).some((t) => /^-i/.test(t) || t === '--in-place')) {
        const rest = tokens.slice(i + 1).filter((t) => !t.startsWith('-'));
        args = tokens.slice(i + 1).includes('-e') ? rest : rest.slice(1);
      } else if (verb === 'git' && ['checkout', 'restore', 'clean'].includes(tokens[i + 1])) {
        const rest = tokens.slice(i + 2);
        const dash = rest.indexOf('--');
        args = tokens[i + 1] === 'checkout' ? (dash >= 0 ? rest.slice(dash + 1) : rest) : rest;
        destructive = tokens[i + 1] === 'clean';
        if (destructive && !args.some((t) => !t.startsWith('-'))) args = [...args, '.'];
      } else if (verb === 'find' && tokens.includes('-delete')) {
        args = tokens.slice(i + 1, tokens.findIndex((t, k) => k > i && t.startsWith('-')));
        destructive = true;
      }
      if (!args) continue;
      const paths = args.filter((t) => t !== '--' && !t.startsWith('-'));
      for (const p of (destOnly ? paths.slice(-1) : paths)) push(p, destructive);
      break;
    }
  }
  return out;
}

const SHELL_WRAPPER = /^(?:["'\s]+|\w+=\S*\s+|(?:sudo|env|nohup|command|exec|time)\s+|timeout\s+\S+\s+|xargs(?:\s+-\S+)*\s+|(?:ba|z|da)?sh\s+-\w*c\s+|eval\s+)/;

/**
 * `git push` как команда, а не как текст в аргументе (`rg "git push"`, сообщение коммита).
 * Обёртки (`bash -c`, `eval`, `env`, `sudo`, `xargs`) снимаются: пуш через них тоже пуш.
 */
export function isGitPushCommand(command) {
  return pushSegments(command).length > 0;
}

const GIT_PUSH_HEAD = /^git(?:\s+-[Cc]\s+\S+|\s+--?[\w-]+(?:=\S+)?)*\s+push\b/;

/** Хвосты сегментов команды после `git … push` (обёртки сняты). */
function pushSegments(command) {
  const out = [];
  for (const raw of String(command).split(/[;&|\n()`]|\$\(/)) {
    let seg = raw;
    for (let prev = ''; prev !== seg;) { prev = seg; seg = seg.replace(SHELL_WRAPPER, ''); }
    const m = seg.match(GIT_PUSH_HEAD);
    if (m) out.push(seg.slice(m[0].length));
  }
  return out;
}

/**
 * Ветки, в которые пушит команда. `null` — цель не названа явно или push опасный:
 * голый `git push`, `--all`, `--mirror`, `--tags`, удаление, `--force`/`-f`/`+refspec`, подстановка shell.
 * Такой push разрешением оператора на ветку не покрывается.
 *
 * @param {string} command
 * @returns {string[]|null}
 */
export function gitPushBranches(command) {
  const branches = [];
  for (const tail of pushSegments(command)) {
    const tokens = tail.trim().split(/\s+/).filter(Boolean).map((t) => t.replace(/^['"]|['"]$/g, ''));
    const positional = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (/^\d*[<>]/.test(t)) {
        if (/^\d*[<>]+$/.test(t)) i += 1;
        continue;
      }
      if (/^--(?:all|mirror|tags|delete|force|prune)$/.test(t) || /^-[a-zA-Z]*[fd]/.test(t)) return null;
      if (/^(?:-o|--push-option|--repo|--receive-pack|--exec)$/.test(t)) { i += 1; continue; }
      if (t.startsWith('-')) continue;
      positional.push(t);
    }
    const refspecs = positional.slice(1);
    if (!refspecs.length) return null;
    for (const r of refspecs) {
      if (r.startsWith('+') || r.startsWith(':')) return null;
      const branch = r.split(':').pop().replace(/^refs\/heads\//, '');
      if (!/^[\w./-]+$/.test(branch)) return null;
      branches.push(branch);
    }
  }
  return branches.length ? [...new Set(branches)] : null;
}

/** Ветки, которые оператор разрешил пушить в этой сессии (`armory: разрешаю push <ветка>`). */
export function operatorPushBranches(session) {
  return (session?.hitlDecisions || [])
    .filter((d) => d.kind === 'push' && d.source === 'operator' && d.decision === 'allow' && d.target)
    .map((d) => d.target);
}

/**
 * Что заблокированной сессии можно: одна команда чтения CLI (`status`, `session status`, `inbox`, `board`),
 * без цепочек, подстановок и записи — узнать причину блока и его снятие.
 */
export function isBlockedReadCommand(command) {
  const cmd = String(command).replace(/\s2>&1\s*$/, '').trim();
  if (/[;&|<>`\n]|\$\(/.test(cmd)) return false;
  return /^node\s+(?:\S*\/)?tools\/armory\.mjs\s+(?:status|session\s+status|inbox|board)(?:\s|$)/.test(cmd);
}

/** Цель задевает путь `prefix`: сама внутри него или (для удаления) его предок. */
function targetTouches(t, prefix) {
  if (t.rel === prefix || t.rel.startsWith(`${prefix}/`)) return true;
  return t.destructive && (t.rel === '.' || prefix.startsWith(`${t.rel}/`));
}

/** Путь правки в координатах выбранного скоупа: абсолютный или относительный от cwd. */
function scopeRel(root, targetRaw) {
  const raw = String(targetRaw || '');
  if (!raw) return '';
  const abs = path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
  const rel = normPath(path.relative(root, abs));
  if (rel && !rel.startsWith('..')) return rel;
  return normPath(path.isAbsolute(raw) ? path.relative(root, raw) : raw);
}

/**
 * Оценка разрешения действия (`edit` или `shell`).
 *
 * @param {string} root
 * @param {import('../schema/armory.mjs').ArmorySession | null} session
 * @param {{ kind: 'edit'|'shell', target: string, cwd?: string }} action  `cwd` — каталог shell-команды
 * @returns {{ decision: 'allow'|'warn'|'deny', reason: string, canonHints: string[] }}
 */
export function evaluatePolicy(root, session, action) {
  const targetRaw = String(action.target || '');
  const rel = action.kind === 'edit' ? scopeRel(root, targetRaw) : targetRaw;

  const canon = hasArmoryOverlay(root) ? readCanon(root) : { rootHash: null, rules: [] };
  const matched = action.kind === 'edit'
    ? canon.rules.filter((r) => r.scope.includes('global') || matchScope(rel, r.scope))
    : [];
  const canonRefs = matched.map((r) => ({
    id: r.id,
    title: r.title,
    docs: r.docs || [],
    isGlobal: r.scope.includes('global'),
    hash: r.hash || null,
  }));
  const canonHints = canonRefs.map((r) => `${r.id}: ${r.title}`);
  const out = evaluatePolicyDecision(root, session, action, targetRaw, rel, canonHints);
  return {
    ...out,
    canonRefs: out.canonHints.length ? canonRefs : [],
    canonRootHash: canon.rootHash || null,
  };
}

function evaluatePolicyDecision(root, session, action, targetRaw, rel, canonHints) {

  // 0. Принудительная блокировка сессии сверху (координатор / canon_lock / bus): стоп-кран на все действия.
  if (session && session.status === 'blocked') {
    if (action.kind === 'shell' && isBlockedReadCommand(targetRaw)) {
      return { decision: 'allow', reason: 'чтение статуса заблокированной сессией', canonHints };
    }
    const by = session.blockedBy || 'coordinator';
    const why = session.statusReason || 'сессия поставлена на паузу до разблокировки';
    return {
      decision: 'deny',
      reason: `Сессия ${session.sessionId} заблокирована (${by}): ${why}. Останови работу в этом окне и дождись команды продолжения (unblock).`,
      canonHints,
    };
  }

  // 1. Жёсткий fail-closed на Canon (только architect И только когда нет чужих busy-сессий).
  if (action.kind === 'edit' && isCanonPath(rel)) {
    if (!session || session.role !== 'architect') {
      return {
        decision: 'deny',
        reason: `Fail-closed: правка ${rel} разрешена только роли architect (текущая роль: ${session?.role || 'none'}). Для изменения Canon нужно переключиться в architect (при отсутствии других busy-сессий).`,
        canonHints,
      };
    }
    const busy = findOtherBusySessions(root, session.sessionId);
    if (busy.length > 0) {
      const list = busy.map((s) => `${s.sessionId}(${s.role}${s.taskId ? `:${s.taskId}` : ''})`).join(', ');
      return {
        decision: 'deny',
        reason: `Гейт консистентности Canon: правка ${rel} заблокирована, пока в работе есть другие busy-сессии [${list}]. Дождись их остановки (stopped/end) или осознанно поставь их на паузу: \`node tools/armory.mjs session role --to architect --lock-sessions\`.`,
        canonHints,
      };
    }
    return { decision: 'allow', reason: 'architect: правка Canon разрешена (чужих busy-сессий нет)', canonHints };
  }

  const writeTargets = action.kind === 'shell' ? shellWriteTargets(root, targetRaw, action.cwd) : [];
  if (action.kind === 'shell' && writeTargets.some((t) => targetTouches(t, 'armory_spec/canon'))) {
    {
      if (session?.role !== 'architect') {
        return {
          decision: 'deny',
          reason: `Fail-closed: shell-модификация Canon запрещена для роли ${session?.role || 'none'}. Переключись в architect.`,
          canonHints,
        };
      }
      const busy = findOtherBusySessions(root, session.sessionId);
      if (busy.length > 0) {
        const list = busy.map((s) => `${s.sessionId}(${s.role}${s.taskId ? `:${s.taskId}` : ''})`).join(', ');
        return {
          decision: 'deny',
          reason: `Гейт консистентности Canon: shell-правка заблокирована, пока есть чужие busy-сессии [${list}]. Поставь их на паузу через \`--lock-sessions\` или дождись остановки.`,
          canonHints,
        };
      }
    }
  }

  // Без активной сессии Armory — остальной workspace полностью свободен (чистый QNC / обычный режим).
  if (!session) {
    return { decision: 'allow', reason: 'no active armory session', canonHints: [] };
  }

  // Защита проектного конфига от ослабления слабыми/рабочими ролями (особенно при override=true).
  if (action.kind === 'edit' && isConfigPath(rel)) {
    const cfg = readArmoryConfig(root);
    if (cfg.override || session.role !== 'architect') {
      return {
        decision: 'deny',
        reason: `Fail-closed: изменение armory_spec/config.json из активной сессии (role=${session.role}, override=${cfg.override}) запрещено — профиль и флаг override настраиваются владельцем проекта или из роли architect без override.`,
        canonHints,
      };
    }
  }
  if (action.kind === 'shell') {
    const configWrite = writeTargets.some((t) => targetTouches(t, 'armory_spec/config.json'))
      || (/armory_spec[\\/]config\.json/i.test(targetRaw) && /config\s+set/i.test(targetRaw));
    if (configWrite) {
      const cfg = readArmoryConfig(root);
      if (cfg.override || session.role !== 'architect') {
        return {
          decision: 'deny',
          reason: `Fail-closed: shell-изменение armory_spec/config.json (role=${session.role}, override=${cfg.override}) запрещено.`,
          canonHints,
        };
      }
    }
  }

  // Командные оверрайды трасс — правила команды: из живой сессии их правит только architect.
  if (action.kind === 'edit' && isOverridePath(rel) && session.role !== 'architect') {
    return {
      decision: 'deny',
      reason: `Fail-closed: правка ${rel} (оверрайд трасс) из сессии разрешена только роли architect (текущая роль: ${session.role}). Вне сессии файл правится как обычный.`,
      canonHints,
    };
  }
  if (action.kind === 'shell' && session.role !== 'architect') {
    if (writeTargets.some((t) => isOverridePath(t.rel) || targetTouches(t, 'armory_spec/overrides'))) {
      return {
        decision: 'deny',
        reason: `Fail-closed: shell-правка оверрайдов трасс запрещена для роли ${session.role}. Переключись в architect.`,
        canonHints,
      };
    }
  }

  const role = session.role;
  const rawProfile = session.profile || (session.strict ? 'strict' : 'normal');
  const profile = rawProfile === 'balanced' || rawProfile === 'relaxed' ? 'normal' : rawProfile;
  const isStrict = profile === 'strict';
  const meta = session.taskId ? readTaskMeta(root, session.taskId) : null;

  if (action.kind === 'shell' && session.role !== 'architect') {
    const hit = writeTargets.find((t) => protectedSetOf(t.rel)
      || (t.destructive && PROTECTED_ROOTS.some((r) => t.rel === '.' || t.rel === r || r.startsWith(`${t.rel}/`))));
    if (hit) {
      const set = protectedSetOf(hit.rel) || 'protected';
      return {
        decision: 'deny',
        reason: `Fail-closed: запись в защищённый набор ${set} (${hit.rel}) запрещена для роли ${session.role}. Переключись в architect.`,
        canonHints,
      };
    }
  }

  if (action.kind === 'shell') {
    if (isGitPushCommand(targetRaw)) {
      const branches = gitPushBranches(targetRaw);
      const allowed = operatorPushBranches(session);
      const pending = branches ? branches.filter((b) => !allowed.includes(b)) : null;
      if (!pending || pending.length) {
        const what = pending
          ? `ветки [${pending.join(', ')}] оператор не разрешал`
          : 'ветка не названа явно или push опасный (--all, --mirror, --tags, удаление, --force)';
        return {
          decision: 'deny',
          reason: `${profile}: git push в активной Armory-сессии требует явного решения пользователя: ${what}. Решение оператор даёт сообщением в чат — ответом на вопрос Армори или строкой \`armory: разрешаю push <ветка>\`; агент его не записывает.`,
          canonHints,
        };
      }
    }
    // Запись shell в файл проходит ту же матрицу ролей, что и правка инструментом.
    for (const t of writeTargets) {
      const abs = path.join(root, t.rel);
      const res = evaluatePolicyDecision(root, session, { kind: 'edit', target: abs }, abs, t.rel, canonHints);
      if (res.decision === 'deny') return { ...res, reason: `shell-запись: ${res.reason}` };
    }
    return { decision: 'allow', reason: 'shell allowed', canonHints };
  }

  // Файл сессии пишут только хуки и CLI: правкой агента подделывались бы решения оператора и статус блокировки.
  if (rel.startsWith('.armory/sessions/')) {
    return { decision: 'deny', reason: `файл сессии ${rel} пишут только хуки и CLI Armory, не правка агента.`, canonHints };
  }

  // Правки локального `.armory/` разрешены CLI/рантайму всегда (для handoff/bus/state).
  if (rel.startsWith('.armory/')) {
    return { decision: 'allow', reason: 'runtime state', canonHints };
  }

  // В relaxed работает только fail-closed на Canon и защита .armory/; остальной код не тормозится.
  if (profile === 'relaxed') {
    return { decision: 'allow', reason: 'relaxed: правка разрешена (Canon под защитой)', canonHints };
  }

  // Матрица ролей для редактирования файлов (`strict` vs `balanced`):
  switch (role) {
    case 'coordinator':
    case 'explorer': {
      const ok = rel.startsWith('armory_spec/tasks/') || rel.startsWith('armory_spec/graph/');
      if (ok) return { decision: 'allow', reason: `${role}: разрешена работа с tasks/graph`, canonHints };
      return isStrict
        ? {
          decision: 'deny',
          reason: `strict (${role}): правка кода (${rel}) запрещена. Переключись в proposer (спека) или dev (реализация).`,
          canonHints,
        }
        : {
          decision: 'warn',
          reason: `balanced (${role}): правишь ${rel} из роли ${role} — для фиксации DoD/проб лучше привязать задачу или переключиться в dev.`,
          canonHints,
        };
    }

    case 'proposer': {
      const ok = isArmoryMetaPath(rel) || isProbeOrTest(rel);
      if (ok) return { decision: 'allow', reason: 'proposer: разрешены артефакты spec/probes', canonHints };
      return isStrict
        ? {
          decision: 'deny',
          reason: `strict (proposer): не правит боевой код (${rel}). Сначала заверши спеку/DoD и переключись в dev.`,
          canonHints,
        }
        : {
          decision: 'warn',
          reason: `balanced (proposer): правка кода (${rel}) вне спеки — не забудь синхронизировать DoD/пробы.`,
          canonHints,
        };
    }

    case 'dev': {
      if (!meta) {
        return isStrict
          ? { decision: 'deny', reason: 'dev: нет активной задачи (--task). Запусти `armory new/propose` или `session task`.', canonHints }
          : { decision: 'warn', reason: 'balanced (dev): нет активной задачи — регрессия и DoD не отслеживаются до привязки задачи.', canonHints };
      }
      if (meta.paused) {
        return { decision: 'deny', reason: `Задача ${meta.id} на паузе (paused=true). Сними с паузы или выбери другую.`, canonHints };
      }
      if (isStrict && session.gates === 'confirm' && meta.readiness !== 'hot') {
        return {
          decision: 'deny',
          reason: `Ворота confirm: задача ${meta.id} в readiness=${meta.readiness} (нужно hot через \`armory ready\`).`,
          canonHints,
        };
      }
      // В strict закрываем дыру подгонки тестов: dev не правит probes/tests!
      if (isProbeOrTest(rel)) {
        return isStrict
          ? {
            decision: 'deny',
            reason: `strict (dev): правка проб/тестов (${rel}) запрещена — чтобы не подгонять проверки под код. Изменение критерия только через proposer/HITL.`,
            canonHints,
          }
          : { decision: 'allow', reason: 'balanced (dev): правка проб разрешена (проверяется на diffuse)', canonHints };
      }
      // Разрешаем артефакты самой задачи (например decisions.md), но не probes/ в strict (отсечено выше).
      if (rel.startsWith(`armory_spec/tasks/${meta.id}/`)) {
        return { decision: 'allow', reason: 'dev: артефакты текущей задачи', canonHints };
      }
      if (meta.scope.length && !matchScope(rel, meta.scope)) {
        return isStrict
          ? {
            decision: 'deny',
            reason: `Scope guard (strict): файл ${rel} вне scope задачи ${meta.id} [${meta.scope.join(', ')}].`,
            canonHints,
          }
          : {
            decision: 'warn',
            reason: `balanced (scope): файл ${rel} вне scope задачи ${meta.id} [${meta.scope.join(', ')}] — не забудь проверить impact.`,
            canonHints,
          };
      }
      return { decision: 'allow', reason: 'dev: файл в scope текущей задачи', canonHints };
    }

    case 'diffuser': {
      // В strict закрываем дыру обхода dev -> diffuser: diffuser не имеет права вручную править Baseline и пробы/тесты.
      if (isStrict && (rel.startsWith('armory_spec/baseline/') || isProbeOrTest(rel))) {
        return {
          decision: 'deny',
          reason: `${profile} (diffuser): правка Baseline и проб/тестов (${rel}) запрещена — чтобы не подгонять проверки при диффузии. Слияние в Baseline делает \`armory archive\`, пересмотр критериев — только через proposer/HITL.`,
          canonHints,
        };
      }
      const okDiffuse = (!isStrict && (rel.startsWith('armory_spec/baseline/') || isProbeOrTest(rel)))
        || rel.startsWith('armory_spec/history/')
        || rel.startsWith('armory_spec/goals/')
        || rel.startsWith('armory_spec/tasks/');
      if (okDiffuse) return { decision: 'allow', reason: 'diffuser: разрешено слияние/выравнивание', canonHints };
      if (!isStrict && meta && meta.scope.length > 0 && matchScope(rel, meta.scope)) {
        return { decision: 'warn', reason: `balanced (diffuser): мелкий фикс в ${rel} — предпочтительнее вернуть на доработку через \`armory reject\`.`, canonHints };
      }
      return {
        decision: 'deny',
        reason: `${profile} (diffuser): файл ${rel} вне зоны диффузии. При ошибке в коде верни задачу в dev через \`armory reject\`.`,
        canonHints,
      };
    }

    case 'architect':
      return { decision: 'allow', reason: 'architect: полный доступ к канону и архитектуре', canonHints };

    case 'auditor':
      return rel.startsWith('.verify/')
        ? { decision: 'allow', reason: 'auditor: запись вердиктов в .verify/', canonHints }
        : { decision: 'deny', reason: 'auditor работает только на чтение и запись в .verify/.', canonHints };

    default:
      return { decision: 'deny', reason: `Неизвестная роль ${role} (fail-closed).`, canonHints };
  }
}

// ---------- CLI режим ----------
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = parseCliArgs(process.argv.slice(2));
  const kind = args.shell ? 'shell' : 'edit';
  const fileArg = args.multi?.file?.[0] || (args.file && args.file !== true ? args.file : null);
  const target = String(args.shell && args.shell !== true ? args.shell : (fileArg || args._[0] || ''));
  const cwd = process.cwd();
  let root = null;
  if (kind === 'edit' && target) root = resolveArmoryRootFromAffect(target, cwd);
  if (!root && kind === 'shell' && target) {
    const affect = shellAffectPath(target, cwd);
    root = affect ? resolveArmoryRootFromAffect(affect, cwd) : null;
  }
  if (!root) root = resolveCliRoot(args, cwd);
  const sid = resolveSessionId(args.session);
  const session = readSession(root, sid);
  if (!target) {
    console.error('armory-policy: укажи --file <path> или --shell "<cmd>"');
    process.exit(2);
  }
  const res = evaluatePolicy(root, session, { kind, target });
  console.log(formatArmoryXml('policy', { decision: res.decision, role: session?.role || 'none' },
    res.reason + (res.canonHints.length ? `\ncanon_hints: ${res.canonHints.join(' ; ')}` : '')));
  if (res.decision === 'deny') process.exit(1);
}
