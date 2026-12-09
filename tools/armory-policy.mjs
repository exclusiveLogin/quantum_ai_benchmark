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
  formatArmoryXml,
  hasArmoryOverlay,
  matchScope,
  normPath,
  parseCliArgs,
  readCanon,
  readSession,
  readTaskMeta,
  resolveArmoryRoot,
  resolveSessionId,
} from './armory-core.mjs';

const isCanonPath = (rel) => normPath(rel).startsWith('armory_spec/canon/');
const isArmoryMetaPath = (rel) => {
  const n = normPath(rel);
  return n.startsWith('armory_spec/') || n.startsWith('.armory/');
};
const isProbeOrTest = (rel) => /(?:^|\/)(?:probes|tests?|__tests__)\/|(?:\.probe|\.test|\.spec)\./i.test(normPath(rel));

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
  const rel = action.kind === 'edit'
    ? normPath(path.isAbsolute(targetRaw) ? path.relative(root, targetRaw) : targetRaw)
    : targetRaw;

  const canon = hasArmoryOverlay(root) ? readCanon(root) : { rules: [] };
  const canonHints = action.kind === 'edit'
    ? canon.rules.filter((r) => r.scope.includes('global') || matchScope(rel, r.scope)).map((r) => `${r.id}: ${r.title}`)
    : [];

  // 1. Жёсткий fail-closed на Canon (даже если активной сессии нет, но кто-то пытается править canon).
  if (action.kind === 'edit' && isCanonPath(rel)) {
    if (!session || session.role !== 'architect') {
      return {
        decision: 'deny',
        reason: `Fail-closed: правка ${rel} разрешена только роли architect (текущая роль: ${session?.role || 'none'}).`,
        canonHints,
      };
    }
    return { decision: 'allow', reason: 'architect: правка Canon разрешена', canonHints };
  }

  if (action.kind === 'shell' && /armory_spec\/canon|armory_spec\\canon/i.test(targetRaw)) {
    const looksLikeWrite = /(?:>|>>|Set-Content|Out-File|Add-Content|sed\s+-i|tee\b|rm\b|del\b|mv\b)/i.test(targetRaw);
    if (looksLikeWrite && session?.role !== 'architect') {
      return {
        decision: 'deny',
        reason: `Fail-closed: shell-модификация Canon запрещена для роли ${session?.role || 'none'}.`,
        canonHints,
      };
    }
  }

  // Без активной сессии Armory — остальной workspace полностью свободен (чистый QNC / обычный режим).
  if (!session) {
    return { decision: 'allow', reason: 'no active armory session', canonHints: [] };
  }

  const role = session.role;
  const meta = session.taskId ? readTaskMeta(root, session.taskId) : null;

  if (action.kind === 'shell') {
    if (session.strict && /git\s+push\b/i.test(targetRaw)) {
      return {
        decision: 'deny',
        reason: 'strict: git push в активной Armory-сессии требует явного решения пользователя.',
        canonHints,
      };
    }
    return { decision: 'allow', reason: 'shell allowed', canonHints };
  }

  // Правки локального `.armory/` разрешены CLI/рантайму всегда (для handoff/bus/state).
  if (rel.startsWith('.armory/')) {
    return { decision: 'allow', reason: 'runtime state', canonHints };
  }

  // Матрица ролей для редактирования файлов:
  switch (role) {
    case 'coordinator':
    case 'explorer': {
      const ok = rel.startsWith('armory_spec/tasks/') || rel.startsWith('armory_spec/graph/');
      return ok
        ? { decision: 'allow', reason: `${role}: разрешена работа с tasks/graph`, canonHints }
        : {
          decision: 'deny',
          reason: `Роль ${role} не правит код (${rel}). Переключись в proposer (спека) или dev (реализация).`,
          canonHints,
        };
    }

    case 'proposer': {
      const ok = isArmoryMetaPath(rel) || isProbeOrTest(rel);
      return ok
        ? { decision: 'allow', reason: 'proposer: разрешены артефакты spec/probes', canonHints }
        : {
          decision: 'deny',
          reason: `Роль proposer не правит боевой код (${rel}). Сначала заверши спеку/DoD и переключись в dev.`,
          canonHints,
        };
    }

    case 'dev': {
      if (!meta) {
        return session.strict
          ? { decision: 'deny', reason: 'dev: нет активной задачи (--task). Запусти `armory new/propose` или `session task`.', canonHints }
          : { decision: 'warn', reason: 'dev: нет активной задачи', canonHints };
      }
      if (meta.paused) {
        return { decision: 'deny', reason: `Задача ${meta.id} на паузе (paused=true). Сними с паузы или выбери другую.`, canonHints };
      }
      if (session.strict && session.gates === 'confirm' && meta.readiness !== 'hot') {
        return {
          decision: 'deny',
          reason: `Ворота confirm: задача ${meta.id} в readiness=${meta.readiness} (нужно hot через \`armory ready\`).`,
          canonHints,
        };
      }
      // Разрешаем правку проб задачи и scope задачи; в armory_spec/tasks/<id>/ можно вести decisions.md / probes/.
      if (rel.startsWith(`armory_spec/tasks/${meta.id}/`) || isProbeOrTest(rel)) {
        return { decision: 'allow', reason: 'dev: артефакты/пробы текущей задачи', canonHints };
      }
      if (meta.scope.length && !matchScope(rel, meta.scope)) {
        return session.strict
          ? {
            decision: 'deny',
            reason: `Scope guard (strict): файл ${rel} вне scope задачи ${meta.id} [${meta.scope.join(', ')}].`,
            canonHints,
          }
          : {
            decision: 'warn',
            reason: `Файл ${rel} вне scope задачи ${meta.id} — не забудь обновить impact.`,
            canonHints,
          };
      }
      return { decision: 'allow', reason: 'dev: файл в scope текущей задачи', canonHints };
    }

    case 'diffuser': {
      const ok = rel.startsWith('armory_spec/baseline/')
        || rel.startsWith('armory_spec/history/')
        || rel.startsWith('armory_spec/goals/')
        || rel.startsWith('armory_spec/tasks/')
        || isProbeOrTest(rel)
        || (meta && meta.scope.length > 0 && matchScope(rel, meta.scope));
      return ok
        ? { decision: 'allow', reason: 'diffuser: разрешено слияние/выравнивание', canonHints }
        : { decision: 'deny', reason: `diffuser: файл ${rel} вне зоны диффузии и scope задачи.`, canonHints };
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
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const sid = resolveSessionId(args.session);
  const session = readSession(root, sid);
  const kind = args.shell ? 'shell' : 'edit';
  const target = String(args.shell && args.shell !== true ? args.shell : (args.file && args.file !== true ? args.file : (args._[0] || '')));
  if (!target) {
    console.error('armory-policy: укажи --file <path> или --shell "<cmd>"');
    process.exit(2);
  }
  const res = evaluatePolicy(root, session, { kind, target });
  console.log(formatArmoryXml('policy', { decision: res.decision, role: session?.role || 'none' },
    res.reason + (res.canonHints.length ? `\ncanon_hints: ${res.canonHints.join(' ; ')}` : '')));
  if (res.decision === 'deny') process.exit(1);
}
