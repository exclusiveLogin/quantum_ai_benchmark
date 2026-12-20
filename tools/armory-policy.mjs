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
  resolveArmoryRoot,
  resolveArmoryRootForTarget,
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
 * @param {{ kind: 'edit'|'shell', target: string }} action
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

  if (action.kind === 'shell' && /armory_spec\/canon|armory_spec\\canon/i.test(targetRaw)) {
    const looksLikeWrite = /(?:>|>>|Set-Content|Out-File|Add-Content|sed\s+-i|tee\b|rm\b|del\b|mv\b)/i.test(targetRaw);
    if (looksLikeWrite) {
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
  if (action.kind === 'shell' && /armory_spec\/config\.json|armory_spec\\config\.json/i.test(targetRaw)) {
    const looksLikeWrite = /(?:>|>>|Set-Content|Out-File|Add-Content|sed\s+-i|tee\b|rm\b|del\b|mv\b|config\s+set)/i.test(targetRaw);
    if (looksLikeWrite) {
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
  if (action.kind === 'shell' && session.role !== 'architect' && /armory_spec[\\/](?:overrides|tasks[\\/][^\\/\s]+[\\/]overrides)/i.test(targetRaw)) {
    if (/(?:>|>>|Set-Content|Out-File|Add-Content|sed\s+-i|tee\b|rm\b|del\b|mv\b)/i.test(targetRaw)) {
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
    const looksLikeWrite = /(?:>|>>|Set-Content|Out-File|Add-Content|sed\s+-i|tee\b|rm\b|del\b|mv\b|cp\b|git\s+checkout)/i.test(targetRaw);
    const mentioned = String(targetRaw).replace(/\\/g, '/').split(/[\s'"]+/).map((part) => normPath(part));
    const hit = mentioned.find((part) => protectedSetOf(part));
    if (looksLikeWrite && hit) {
      return {
        decision: 'deny',
        reason: `Fail-closed: запись в защищённый набор ${protectedSetOf(hit)} (${hit}) запрещена для роли ${session.role}. Переключись в architect.`,
        canonHints,
      };
    }
  }

  if (action.kind === 'shell') {
    if (profile !== 'relaxed' && /git\s+push\b/i.test(targetRaw)) {
      return {
        decision: 'deny',
        reason: `${profile}: git push в активной Armory-сессии требует явного решения пользователя.`,
        canonHints,
      };
    }
    return { decision: 'allow', reason: 'shell allowed', canonHints };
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
      const okDiffuse = rel.startsWith('armory_spec/baseline/')
        || rel.startsWith('armory_spec/history/')
        || rel.startsWith('armory_spec/goals/')
        || rel.startsWith('armory_spec/tasks/')
        || isProbeOrTest(rel);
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
  const root = kind === 'edit' && target
    ? resolveArmoryRootForTarget(target, process.cwd(), args.dir)
    : resolveArmoryRoot(process.cwd(), args.dir);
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
