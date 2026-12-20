/**
 * @fileoverview FSM задачи Armory: единая таблица переходов `phase × readiness × paused`.
 *
 * Все команды, меняющие `phase` / `readiness` задачи, спрашивают разрешение здесь
 * (`checkTransition`). Нелегальный переход возвращает текст ошибки с подсказкой скилла,
 * вызывающая команда завершает процесс. `nextStep` — подсказка следующего хода
 * для `board`, `warm` и тика хука.
 *
 * Состояние задачи: `phase` (propose|implement|diffuse|archived) + `readiness`
 * (cold|warm|hot) + флаг `paused`. Фаза `baseline` в TaskPhase зарезервирована
 * за слоем baseline и задачей не принимается.
 */
import { isSlicePlanReady } from './armory-core.mjs';

/**
 * Таблица переходов. `from` — допустимые исходные фазы (`null` — задачи ещё нет),
 * `relaxedFrom` — расширение для профиля relaxed / `--force`, `blockedWhenPaused` —
 * событие недоступно на паузе (сначала `warm`), `skill` — трасса, которая ведёт событие.
 *
 * @type {Record<string, { from: (string|null)[], relaxedFrom?: string[], blockedWhenPaused?: boolean, needHot?: boolean, to: string, gate?: string, skill: string }>}
 */
export const TASK_FSM = {
  new: { from: [null], to: 'propose / cold', skill: 'armory-task-create' },
  investigate: { from: ['propose', 'implement'], to: 'уточнения/ответы записаны в meta и decisions.md', skill: 'armory-task-warm' },
  propose: { from: ['propose', 'implement'], to: 'фаза сохраняется; cold -> warm при DoD + scope', skill: 'armory-task-warm' },
  warm: { from: ['propose', 'implement', 'diffuse'], to: 'paused=false; readiness пересчитан (hot сохраняется)', skill: 'armory-task-warm' },
  ready: { from: ['propose', 'implement'], to: 'readiness=hot', gate: 'DoD > 0, слайсы покрывают DoD, пробы на диске, slice plan', skill: 'armory-task-warm' },
  go: { from: ['propose', 'implement'], to: 'implement / hot, роль dev', gate: 'тот же, что ready', skill: 'armory-dev' },
  run: { from: ['propose', 'implement', 'diffuse'], needHot: true, blockedWhenPaused: true, to: 'propose -> implement; отчёт проб', skill: 'armory-dev' },
  diffuse: { from: ['implement', 'diffuse'], blockedWhenPaused: true, to: 'diffuse', gate: 'такт 1 (пробы) зелёный', skill: 'armory-diffuse' },
  reject: { from: ['implement', 'diffuse'], blockedWhenPaused: true, to: 'implement, слайсы -> doing, роль dev', skill: 'armory-diffuse' },
  archive: { from: ['diffuse'], relaxedFrom: ['implement', 'diffuse'], blockedWhenPaused: true, to: 'archived + baseline + goals/', gate: 'слайсы done, DoD verified, failures = 0', skill: 'armory-diffuse' },
  pause: { from: ['propose', 'implement', 'diffuse'], to: 'paused=true, сессия -> coordinator', skill: 'armory-coordinator' },
  drop: { from: ['propose', 'implement', 'diffuse'], to: 'archived + dropped', skill: 'armory-coordinator' },
  reopen: { from: ['archived'], to: 'новая задача <id>.rN: propose / cold, parentTask=<id>', skill: 'armory-task-warm' },
};

/** Команда, которой модель снимает задачу с паузы или поднимает из архива. */
const RECOVER_HINT = {
  paused: (id) => `задача на паузе — сначала \`node tools/armory.mjs warm ${id}\` (скилл armory-task-warm)`,
  archived: (id) => `задача в архиве — доработка только новой итерацией \`node tools/armory.mjs reopen ${id}\` (скилл armory-task-warm)`,
};

/**
 * Проверка перехода. Возвращает `null`, если переход легален, иначе текст ошибки с подсказкой.
 *
 * @param {object|null} meta - TaskMeta или null (для `new`)
 * @param {string} event - ключ TASK_FSM
 * @param {{ relaxed?: boolean }} [opts]
 * @returns {string|null}
 */
export function checkTransition(meta, event, { relaxed = false } = {}) {
  const rule = TASK_FSM[event];
  if (!rule) return `FSM: неизвестное событие ${event}`;
  const phase = meta ? meta.phase : null;
  const allowed = relaxed && rule.relaxedFrom ? rule.relaxedFrom : rule.from;
  if (!allowed.includes(phase)) {
    const id = meta?.id || '<id>';
    const hint = phase === 'archived' && event !== 'reopen'
      ? RECOVER_HINT.archived(id)
      : `${event} допустим из [${allowed.map((x) => x || '∅').join(', ')}]; дальше: ${formatNextStep(meta ? nextStep(meta) : null)}`;
    return `FSM: переход ${event} из phase=${phase || '∅'} запрещён — ${hint}`;
  }
  if (meta && rule.blockedWhenPaused && meta.paused) return `FSM: ${event} — ${RECOVER_HINT.paused(meta.id)}`;
  if (meta && rule.needHot && meta.phase === 'propose' && meta.readiness !== 'hot') {
    return `FSM: ${event} из propose/${meta.readiness} запрещён — задача не прошла ворота ready (скилл armory-task-warm: propose -> slice -> slice plan -> ready)`;
  }
  return null;
}

/**
 * Следующий ход по состоянию задачи: какой скилл ведёт и какая команда первой.
 *
 * @param {object} meta - TaskMeta
 * @param {{ dodVerified?: number }} [extra] - число подтверждённых DoD (для фазы diffuse)
 * @returns {{ skill: string, cmd: string, why: string }}
 */
export function nextStep(meta, { dodVerified = null } = {}) {
  const id = meta.id;
  const cli = (s) => `node tools/armory.mjs ${s}`;
  if (meta.phase === 'archived') {
    return { skill: 'armory-task-warm', cmd: cli(`reopen ${id}`), why: meta.dropped ? 'задача отменена' : 'задача принята в baseline' };
  }
  if (meta.paused) return { skill: 'armory-task-warm', cmd: cli(`warm ${id}`), why: 'задача на паузе' };
  const slices = meta.slices || [];
  if (meta.phase === 'propose') {
    const openQs = (meta.openQuestions || []).filter((q) => !q.resolved);
    if (openQs.length) {
      return {
        skill: 'armory-task-warm',
        cmd: cli(`investigate --task ${id} --answer "${openQs[0].id}|ответ"`),
        why: `warm: открыты вопросы [${openQs.map((q) => q.id).join(',')}]`,
      };
    }
    if (!meta.scope.length || !meta.dodIds.length) {
      return { skill: 'armory-task-warm', cmd: cli(`propose --task ${id} --scope <glob> --dod "DOD-1|F-ID|..."`), why: `cold: нет ${!meta.scope.length ? 'scope' : 'DoD'}` };
    }
    if (meta.readiness !== 'hot') {
      if (!slices.length) return { skill: 'armory-task-warm', cmd: cli(`slice ${id} --slice "S1|...|scope|DOD-1|parallel|"`), why: 'warm: нет слайсов' };
      const noPlan = slices.find((s) => !isSlicePlanReady(s));
      if (noPlan) return { skill: 'armory-task-warm', cmd: cli(`slice plan --task ${id} --slice ${noPlan.id} --goal "..." --step "..."`), why: `warm: у ${noPlan.id} нет плана для dev` };
      return { skill: 'armory-task-warm', cmd: cli(`ready --task ${id}`), why: 'warm: всё нарезано, осталось пройти ворота' };
    }
    return { skill: 'armory-dev', cmd: cli(`handoff --task ${id} --to dev --done "..." --need "..."`), why: 'hot: передать в dev' };
  }
  if (meta.phase === 'implement') {
    const open = slices.filter((s) => !['review', 'done'].includes(s.status));
    if (open.length) return { skill: 'armory-dev', cmd: cli(`slice status --task ${id} --slice ${open[0].id} --status doing`), why: `открыты слайсы [${open.map((s) => s.id).join(',')}]` };
    return { skill: 'armory-diffuse', cmd: cli(`diffuse --task ${id}`), why: 'все слайсы в review' };
  }
  if (meta.phase === 'diffuse') {
    const open = slices.filter((s) => s.status !== 'done');
    const unverified = dodVerified === null ? null : meta.dodIds.length - dodVerified;
    if (open.length || unverified) {
      return { skill: 'armory-diffuse', cmd: cli(`diffuse --task ${id} --confirm-review`), why: `вычитка: открыто ${open.length} слайсов${unverified ? `, не подтверждено DoD: ${unverified}` : ''} (или reject)` };
    }
    return { skill: 'armory-diffuse', cmd: cli(`archive --task ${id}`), why: 'всё подтверждено' };
  }
  return { skill: 'armory-coordinator', cmd: cli('board'), why: `неизвестная фаза ${meta.phase}` };
}

/** Однострочное представление подсказки следующего хода. */
export function formatNextStep(step) {
  if (!step) return '—';
  return `${step.skill}: \`${step.cmd}\` (${step.why})`;
}

/** Таблица FSM для модели (`armory task fsm`). */
export function formatFsmTable() {
  const rows = Object.entries(TASK_FSM).map(([ev, r]) => {
    const from = r.from.map((x) => x || '∅').join('|') + (r.relaxedFrom ? ` (relaxed: ${r.relaxedFrom.join('|')})` : '');
    const flags = [r.blockedWhenPaused ? 'не на паузе' : '', r.needHot ? 'propose только hot' : ''].filter(Boolean).join(', ');
    return `| ${ev} | ${from} | ${r.to} | ${[r.gate, flags].filter(Boolean).join('; ') || '—'} | ${r.skill} |`;
  });
  return ['| событие | из фазы | результат | гейт | скилл |', '|---|---|---|---|---|', ...rows].join('\n');
}
