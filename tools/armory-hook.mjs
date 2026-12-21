#!/usr/bin/env node
/**
 * @fileoverview Универсальный тикер-хук и гейт-сторож Armory Specs (`tools/armory-hook.mjs`).
 *
 * Ровно две задачи:
 *   1. Тикер-напоминание (`<armory kind="..." look="...">`): МОЛЧИТ на штатном ходе и привлекает
 *      внимание модели только по реальному событию (вход/выход/сирота, рост `seq`, новый `rootHash`,
 *      непрочитанное в `.armory/bus/`, `pre-compact`, незакрытые хвосты на `stop`).
 *   2. Жёсткий гейт (`deny`/`blocked`): останавливает принудительно заблокированные сессии (`blocked`),
 *      защищает `armory_spec/canon/**` (fail-closed и от одновременной правки при чужих `busy`-сессиях),
 *      пресекает нарушения роли/scope с понятным объяснением, что нужно разрулить.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { ARMORY_SCHEMA_VERSION } from '../schema/armory.mjs';
import { diagnoseDrift, driftSummary, featureSealEvidence } from './armory-drift.mjs';
import {
  appendJsonl,
  armoryPaths,
  consumeOrphanedSessionMarker,
  endSessionCleanly,
  ensureArmoryLayout,
  formatArmoryXml,
  hasArmoryOverlay,
  isDir,
  listActiveTasks,
  listSessions,
  markFailuresStale,
  normPath,
  nowIso,
  openHitlAsk,
  parseCliArgs,
  readArmoryConfig,
  readCanon,
  readFailures,
  readRolesMerge,
  readSession,
  readTaskMeta,
  readUnreadBus,
  recordHitlDecision,
  resolveArmoryRoot,
  resolveArmoryRootFromAffect,
  shellAffectPath,
  resolveEffectiveProfile,
  resolveSessionId,
  renderRefusal,
  syncCanonHashes,
  writeSession,
} from './armory-core.mjs';
import { evaluatePolicy, gitPushBranches, isGitPushCommand, operatorPushBranches } from './armory-policy.mjs';
import { effectAfterTool } from './armory-protect.mjs';
import { overridesBrief, overridesHash } from './armory-overrides.mjs';
import { formatNextStep, nextStep } from './armory-fsm.mjs';

function parseRequestedProfile(text) {
  const s = String(text || '');
  if (/\bstrict\b|строг(?:ий|о|ом)\s*(?:режим|профил)/i.test(s)) return 'strict';
  if (/\brelaxed\b|мягк(?:ий|о|ом)\s*(?:режим|профил)/i.test(s)) return 'relaxed';
  if (/\bbalanced\b|сбалансированн(?:ый|о|ом)/i.test(s)) return 'balanced';
  return null;
}

function parseSwitchProfileIntent(text) {
  const s = String(text || '');
  const m = s.match(/(?:переключ[а-яёa-z]*|смени[а-яёa-z]*|постав[а-яёa-z]*|включ[а-яёa-z]*|измени[а-яёa-z]*|switch|change|set)\s+(?:(?:армори|armory)\s+)?(?:режим|профиль|mode|profile)(?:\s+(?:армори|armory))?\s*(?:на|в|to|=|:)?\s*(strict|balanced|relaxed|строг[а-яё]*|мягк[а-яё]*|сбалансирован[а-яё]*)(?=$|[\s.,!?;:)"'])/i)
    || s.match(/(?:переключ[а-яёa-z]*|смени[а-яёa-z]*|switch)\s+(?:на|в|to)\s+(strict|balanced|relaxed|строг[а-яё]*|мягк[а-яё]*|сбалансирован[а-яё]*)(?:\s+(?:режим|профиль|mode|profile))?(?=$|[\s.,!?;:)"'])/i);
  if (!m) return null;
  const tok = m[1].toLowerCase();
  if (tok.startsWith('strict') || tok.startsWith('строг')) return 'strict';
  if (tok.startsWith('relaxed') || tok.startsWith('мягк')) return 'relaxed';
  if (tok.startsWith('balanced') || tok.startsWith('сбалансирован')) return 'balanced';
  return null;
}

/** Строка оператора `armory: разрешаю push <ветка>[, <ветка>…]` (или `армори:`, `allow push`) — с начала строки. */
const operatorPushRx = () => /^\s*(?:armory|армори)\s*:\s*(?:разрешаю|allow)\s+push\s+(.+)$/i;

function parseOperatorPushGrants(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(operatorPushRx());
    if (!m) continue;
    for (const tok of m[1].split(/[\s,]+/)) {
      const b = tok.replace(/^[`'"]+|[`'".;]+$/g, '');
      if (b && b !== 'и' && b !== 'and' && /^[\w./-]+$/.test(b)) out.push(b);
    }
  }
  return [...new Set(out)];
}

/** Строка оператора `armory: принимаю сверку <F-ID>[, <F-ID>…]` (или `печать`, `армори:`, `accept seal`) — с начала строки. */
const operatorSealRx = () => /^\s*(?:armory|армори)\s*:\s*(?:принимаю|accept)\s+(?:сверку|печать|seal)\s+(.+)$/i;

function parseOperatorSealGrants(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(operatorSealRx());
    if (!m) continue;
    for (const tok of m[1].split(/[\s,]+/)) {
      const id = tok.replace(/^[`'"]+|[`'".;]+$/g, '');
      if (id && id !== 'и' && id !== 'and' && /^[\w.-]+$/.test(id)) out.push(id);
    }
  }
  return [...new Set(out)];
}

/** Варианты ответа на вопрос Армори: `1` — да, `2` — нет, `3` — подробности (вопрос остаётся открытым). */
const ASK_CHOICE = { 1: 'yes', 2: 'no', 3: 'more' };

/**
 * Ответ оператора на открытые вопросы Армори. Ответом считается только всё сообщение целиком:
 * цифры вариантов (`1`; блиц `1 3` — по порядку вопросов) или «да» / «нет» (с номером вопроса — «да 2»).
 * Длинный текст ответом не считается: «да» внутри фразы ничего не разрешает.
 * @param {string} text
 * @param {Array<{ n: number }>} asks  открытые вопросы
 * @returns {null | { picks: Map<number, 'yes'|'no'|'more'>, ambiguous: string|null }}
 */
function parseAskReply(text, asks) {
  const s = String(text || '').trim();
  if (!s || s.length > 40 || s.includes('\n')) return null;
  const order = asks.map((a) => a.n).sort((a, b) => a - b);
  if (/^[1-3](?:[\s,;]+[1-3])*[\s.!]*$/.test(s)) {
    const digits = s.match(/[1-3]/g);
    if (digits.length !== order.length) {
      return { picks: new Map(), ambiguous: `вариантов ${digits.length}, а открытых вопросов ${order.length}` };
    }
    return { picks: new Map(order.map((n, i) => [n, ASK_CHOICE[digits[i]]])), ambiguous: null };
  }
  const tail = String.raw`(?:[\s,]+(?:да|давай|можно|выровняй|сверяй|пушь|разрешаю))?(?:[\s,]*(?:#|№)?\s*(\d+))?[\s.!)]*$`;
  const yes = s.match(new RegExp(String.raw`^(?:да|ага|ок|окей|ok|okay|yes|давай|согласен|подтверждаю|разрешаю|выровняй|сверяй)${tail}`, 'i'));
  const no = yes ? null : s.match(/^(?:нет|no|не надо|не нужно|отмена|отказ)(?:[\s,]*(?:#|№)?\s*(\d+))?[\s.!)]*$/i);
  const m = yes || no;
  if (!m) return null;
  const choice = yes ? 'yes' : 'no';
  if (m[1]) {
    const n = Number(m[1]);
    return order.includes(n) ? { picks: new Map([[n, choice]]), ambiguous: null } : { picks: new Map(), ambiguous: `вопроса #${n} нет` };
  }
  return order.length === 1
    ? { picks: new Map([[order[0], choice]]), ambiguous: null }
    : { picks: new Map(), ambiguous: 'вопросов несколько, а номера нет' };
}

function gitOut(root, args) {
  const run = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  return run.status === 0 ? String(run.stdout || '').trim() : null;
}

/** Репозиторий, куда идёт push: `cd <dir> && … git push` или `git -C <dir> push`, иначе каталог shell. */
function pushRepoDir(command, base) {
  const m = String(command).match(/(?:^|&&|;)\s*cd\s+("[^"]+"|'[^']+'|[^\s;&]+)\s*&&[^;]*\bgit\b/)
    || String(command).match(/\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)\s+push\b/);
  return m ? path.resolve(base, m[1].replace(/^['"]|['"]$/g, '')) : base;
}

/** Вопрос «разрешить push?» с фактами из git: сколько коммитов уходит и нет ли на origin чужих. */
function pushQuestion(root, branches) {
  const lines = branches.map((b) => {
    if (!gitOut(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`])) return `- \`${b}\`: такой ветки в этом репозитории нет — проверь, куда идёт push`;
    if (!gitOut(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${b}`])) return `- \`${b}\`: на origin её ещё нет — будет создана`;
    const ahead = gitOut(root, ['rev-list', '--count', `origin/${b}..${b}`]) || '?';
    const behind = gitOut(root, ['rev-list', '--count', `${b}..origin/${b}`]) || '0';
    const subj = (gitOut(root, ['log', '--format=%s', '-3', `origin/${b}..${b}`]) || '').split('\n').filter(Boolean);
    return `- \`${b}\`: коммитов поверх origin — ${ahead}${subj.length ? ` (${subj.join('; ')}${Number(ahead) > 3 ? '; …' : ''})` : ''}${behind !== '0' ? `; на origin есть ${behind} коммитов, которых нет локально — push отобьётся без rebase` : ''}`;
  });
  return [
    'Армори: разрешить push этих веток до конца сессии?',
    ...lines,
    'Риски: коммиты увидят все, запустится CI. Push с --force, --all, --tags и удалением так не разрешается.',
    'Да — push этих веток будет открыт до конца сессии. Нет — останется закрыт.',
    'Ответ: `1` — да · `2` — нет · `3` — покажи коммиты',
  ].join('\n');
}

function roleCommandsBrief(role) {
  switch (role) {
    case 'coordinator': return 'init | draft list|add|done | new [--from-draft <key>] | warm | reopen | task fsm | board | adopt | roles merge | discover | query | feature add|link | session list|role|block|unblock';
    case 'explorer': return 'init | draft add --slice design|features|tasks | adopt | discover | query | feature add|link | ground | impact';
    case 'proposer': return 'warm | investigate --task <id> | propose --task <id> --dod ... | impact | slice | slice plan | ready';
    case 'dev': return 'slice status --slice <S1|all> --status doing|review | run | pain | diffuse';
    case 'diffuser': return 'diffuse --confirm-review | reject --reason "..." | archive';
    case 'architect': return 'canon add | canon rehash | roles merge | coherence --rehash-sources --heal | session unblock --canon-lock';
    default: return 'status | board';
  }
}

function readStdinJson() {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/** Формирование ответа в формате конкретного харнеса. */
function emitHarnessResponse(harness, { allow = true, context = '', message = '' } = {}) {
  if (harness === 'cursor') {
    const out = {};
    if (!allow) {
      out.continue = false;
      out.permission = 'deny';
      out.user_message = message || context;
      out.agent_message = context || message;
    } else {
      out.continue = true;
      if (context) out.additional_context = context;
    }
    console.log(JSON.stringify(out));
    return;
  }

  if (harness === 'claude') {
    if (!allow) {
      console.error(context || message);
      process.exit(2);
    }
    if (context) {
      console.log(JSON.stringify({ hookSpecificOutput: { additionalContext: context } }));
    }
    return;
  }

  // OpenCode / CLI: отдаём JSON или чистый `<armory>` текст.
  if (context || !allow) {
    console.log(JSON.stringify({ allow, context, message }));
  }
  if (!allow) process.exit(2);
}

function logTick(root, sessionId, event, data = {}) {
  const p = armoryPaths(root, sessionId);
  if (!isDir(p.runtime)) return;
  appendJsonl(p.tickEvents, { ts: nowIso(), sessionId, event, ...data });
}

// ---------- main ----------

const argv = process.argv.slice(2);
const event = argv[0] || '';
const args = parseCliArgs(argv.slice(1));
const harness = String(args.harness && args.harness !== true ? args.harness : 'cli');
const payload = readStdinJson();

// Cursor исполняет и свой `.cursor/hooks.json`, и `.claude/settings.json`. Второй вызов под Cursor —
// дубль: гейт уже решён записью `--harness cursor`, а счётчики сессии удвоились бы.
if (harness === 'claude' && payload.cursor_version) {
  process.exit(0);
}

const startDir = payload.cwd || payload.workspace_roots?.[0] || process.cwd();
const toolInputEarly = payload.tool_input || payload.input || {};
const fileTargetEarly = payload.file_path || toolInputEarly.file_path || toolInputEarly.path || toolInputEarly.target_file || args.file || '';
const shellTargetEarly = toolInputEarly.command || payload.command || args.shell || '';

/**
 * Запасной корень, когда аффекта нет.
 * workspace сильнее cwd: вложенный cwd не должен выбирать скоуп.
 * cwd остаётся только если харнесс не передал workspace.
 */
function fallbackHookRoot() {
  const workspace = Array.isArray(payload.workspace_roots) ? payload.workspace_roots[0] : '';
  const base = workspace || payload.cwd || process.cwd();
  return resolveArmoryRootFromAffect(base, base) || path.resolve(base);
}

/**
 * Корень хука по аффекту.
 * 1) путь файла правки/чтения; 2) путь действия в команде; 3) флаг `--dir`.
 * Первый путь shell и cwd скоуп не выбирают. `--dir` только если аффекта нет.
 */
function resolveHookRoot() {
  if (fileTargetEarly) {
    const fromFile = resolveArmoryRootFromAffect(String(fileTargetEarly), startDir);
    if (fromFile) return fromFile;
  }
  if (event === 'before-shell' && shellTargetEarly) {
    const affect = shellAffectPath(shellTargetEarly, startDir);
    const fromAffect = affect ? resolveArmoryRootFromAffect(affect, startDir) : null;
    if (fromAffect) return fromAffect;
  }
  if (args.dir && args.dir !== true) return resolveArmoryRoot(startDir, args.dir);
  if (event === 'before-shell' && shellTargetEarly) {
    const dirFlag = String(shellTargetEarly).match(/--dir\s+(\S+)/);
    if (dirFlag) return resolveArmoryRoot(startDir, dirFlag[1].replace(/^['"]|['"]$/g, ''));
  }
  return fallbackHookRoot();
}

const root = resolveHookRoot();
const sid = resolveSessionId(args.session || payload.session_id || payload.conversation_id);
const activeOverlay = hasArmoryOverlay(root);
let session = activeOverlay ? readSession(root, sid) : null;

/**
 * Клиент без id сессии при живых сессиях скоупа: гейты считает строжайшая политика (strict coordinator).
 * Сессия не пишется на диск — это только мерка для `before-edit` / `before-shell`.
 */
const anonymousGate = !session && sid === 'default' && activeOverlay && listSessions(root).length > 0
  ? {
    schemaVersion: ARMORY_SCHEMA_VERSION, sessionId: 'default', harness, role: 'coordinator', status: 'busy', statusReason: '',
    blockedBy: null, taskId: null, phase: null, profile: 'strict', strict: true, gates: 'confirm',
    activeSkill: 'armory-coordinator', seq: 0, injectedSeq: 0, canonHash: null, seenCanon: [], overridesHash: null,
    lastBusAt: null, tickCount: 0, editsSinceLastRun: 0, startedAt: nowIso(), lastCheckAt: null, lastJournalAt: null, lastCompactAt: null,
  }
  : null;
const anonymousNote = (reason) => (anonymousGate ? `событие без id сессии (строжайшая политика): ${reason}` : reason);

if (event === 'after-tool') {
  const { goal, changes } = effectAfterTool(root, session);
  if (goal && session?.profile === 'strict') {
    writeSession(root, { ...session, status: 'blocked', statusReason: `tamper ${goal.id}`, blockedBy: 'tamper' });
  }
  const msg = goal
    ? renderRefusal({
      blocked: 'hook',
      reason: `цель tamper ${goal.id}`,
      why: changes.map((item) => item.path).join(', '),
      purpose: 'правка защищённого набора не из architect не засчитывается',
      instruction: `armory process done ${goal.id} --resolution accepted`,
      resume: 'повтори команду после закрытия цели',
    })
    : '';
  emitHarnessResponse(harness, { allow: true, context: msg ? formatArmoryXml('tamper', { process: goal.id }, msg) : '', message: msg });
  process.exit(0);
}

const promptText = String(payload.prompt || payload.user_prompt || payload.text || '');
const triggerRx = /(?:(?:используй|включи|запусти|активируй|через)\s+(?:армори|armory)|(?:use|enable|start|activate|with)\s+armory\b)/i;
const exitRx = /(?:(?:выключи|отключи|останови|убери|закрой)\s+(?:армори|armory)|(?:выйди|выход)\s+из\s+(?:армори|armory)|(?:disable|stop|exit|leave|quit)\s+armory\b)/i;

if (event === 'prompt-submit') {
  if (exitRx.test(promptText) && (activeOverlay || session)) {
    const prevTask = session?.taskId || null;
    endSessionCleanly(root, sid);
    logTick(root, sid, 'exit', { harness, prevTask });
    const rolesDoc = readRolesMerge(root);
    const exitXml = formatArmoryXml('exit', { active: 'false', session: sid }, [
      'Режим Armory Specs ОТКЛЮЧЁН для этой сессии.',
      'Сессии больше нет — НЕ следуй воркфлоу Armory (не нужны `new/propose/slice/diffuse/archive`, смены ролей и `armory run`), даже если ранее в чате читались правила Armory. Работай как обычный агент.',
      rolesDoc ? `Возвращён штатный воркфлоу проекта (${rolesDoc.fallbackWorkflow}) и исходные роли из ${rolesDoc.sourceDocs.map((d) => d.path).join(', ') || 'проекта'}.` : '',
      prevTask ? `Незавершённая задача ${prevTask} сохранена на диске в \`armory_spec/tasks/${prevTask}/\` (при необходимости поставь её на паузу: \`armory pause --task ${prevTask}\`).` : '',
      'Вернуться в Armory можно только новой командой («используй армори»).',
    ].filter(Boolean).join('\n'));
    emitHarnessResponse(harness, { allow: true, context: exitXml });
    process.exit(0);
  }

  if (!session && !triggerRx.test(promptText)) {
    const orphaned = activeOverlay ? consumeOrphanedSessionMarker(root, sid) : null;
    if (orphaned) {
      const openTasks = listActiveTasks(root).map((t) => `${t.id}(${t.phase})`).join(', ');
      const warnXml = formatArmoryXml('coherence_warn', { active: 'false', session: sid, reason: 'orphaned_session', look: `.armory/sessions/${sid}.json` }, [
        `ВНИМАНИЕ (нарушение когеренции): файл сессии Armory (\`.armory/sessions/${sid}.json\`) исчез без штатного выхода (\`session end\` / команды выхода).`,
        'Сейчас сессии НЕТ — режим Armory и его шлагбаумы НЕ работают (не следуй воркфлоу Armory, пока сессия не запущена заново).',
        openTasks ? `На диске остались активные задачи [${openTasks}] — правки кода в обход Armory могут нарушить их когеренцию и DoD.` : '',
        'Предупреди пользователя: если сессию удалили случайно — верни её («используй армори»); если намеренно — продолжай как обычный агент.',
      ].filter(Boolean).join('\n'));
      emitHarnessResponse(harness, { allow: true, context: warnXml });
      process.exit(0);
    }
    emitHarnessResponse(harness, { allow: true });
    process.exit(0);
  }

  if (!session) {
    ensureArmoryLayout(root);
    const requestedProfile = parseRequestedProfile(promptText);
    const requestedGates = /\bauto\b|автоворота/i.test(promptText)
      ? 'auto'
      : (/\bconfirm\b|подтверждени/i.test(promptText) ? 'confirm' : null);
    const profRes = resolveEffectiveProfile(root, { requestedProfile, requestedGates });
    const { profile, strict, gates } = profRes;
    const canon = readCanon(root);
    session = writeSession(root, {
      schemaVersion: ARMORY_SCHEMA_VERSION,
      sessionId: sid,
      harness,
      role: 'coordinator',
      status: 'busy',
      statusReason: '',
      blockedBy: null,
      taskId: null,
      phase: 'propose',
      profile,
      strict,
      gates,
      activeSkill: 'armory-coordinator',
      seq: 1,
      injectedSeq: 1,
      canonHash: canon.rootHash || null,
      seenCanon: [],
      lastBusAt: null,
      tickCount: 1,
      editsSinceLastRun: 0,
      startedAt: nowIso(),
      lastCheckAt: null,
      lastJournalAt: nowIso(),
      lastCompactAt: null,
    });
    logTick(root, sid, 'autostart', { harness, profile, strict, gates, locked: profRes.locked });
    const rolesDoc = readRolesMerge(root);
    const bootXml = formatArmoryXml('bootstrap', { role: 'coordinator', profile, strict, gates, override: profRes.locked ? 'true' : '', seq: 1, session: sid, look: 'ARMORY.md' },
      [
        `Armory Specs активирован по триггеру (profile=${profile}, gates=${gates}${profRes.locked ? ', override=true' : ''}).`,
        !profRes.ok ? `config_override: ${profRes.reason}` : null,
        rolesDoc
          ? `ПРИНУДИТЕЛЬНЫЙ ВОРКФЛОУ: пока Armory активен, действуй строго по воркфлоу Armory и объединённым внутренним ролям из \`armory_spec/roles.json\` (#${rolesDoc.hash || ''}); проектный воркфлоу (${rolesDoc.fallbackWorkflow}) заморожен до \`exit\`. Внешние роли [${rolesDoc.externalRoles.join(', ')}] не затронуты.`
          : null,
        'Стартовая роль: coordinator. Прочитай `ARMORY.md` (роутер и правила работы с тегами `<armory>`).',
        `Команды роли: ${roleCommandsBrief('coordinator')}.`,
      ].filter(Boolean).join('\n'));
    emitHarnessResponse(harness, { allow: true, context: bootXml });
    process.exit(0);
  }

  // Если сессия принудительно заблокирована сверху (координатором / canon_lock) — ставим жёсткий стоп-кран и объясняем причину.
  if (session.status === 'blocked') {
    const by = session.blockedBy || 'coordinator';
    const why = session.statusReason || 'ожидание разблокировки координатором/архитектором';
    const msg = `Сессия ${sid} поставлена на паузу (${by}): ${why}. Не продолжай правки в этом окне, пока сессия не будет разблокирована (\`node tools/armory.mjs session unblock --target ${sid}\` или \`--canon-lock\`).`;
    const blockedXml = formatArmoryXml('blocked', { session: sid, by, look: `.armory/sessions/${sid}.json` }, msg);
    logTick(root, sid, 'blocked-prompt', { by, why });
    emitHarnessResponse(harness, { allow: false, context: blockedXml, message: renderRefusal({ blocked: 'hook', reason: msg, why: msg, purpose: 'заблокированная сессия не пишет в репозиторий', instruction: 'сними блок или дождись architect', resume: 'повтори действие после разблокировки' }) });
    process.exit(2);
  }

  let hitlNote = null;

  // Ответ на вопрос Армори живёт ровно одно сообщение: «да» принимает то, что посчитал движок,
  // «нет» и любой другой текст снимают вопрос. Неоднозначное «да» (вопросов несколько, номера нет) ничего не решает.
  const openAsks = session.hitlAsks || [];
  if (openAsks.length) {
    const reply = parseAskReply(promptText, openAsks);
    if (reply?.ambiguous) {
      hitlNote = `hitl: ответ «${promptText.trim()}» не разобран — ${reply.ambiguous}; открыты [${openAsks.map((a) => `#${a.n}`).join(', ')}]. Попроси блиц по порядку вопросов («1 1») или «да N».`;
    } else {
      const entries = [];
      const notes = [];
      const keep = [];
      const allowed = operatorPushBranches(session);
      for (const ask of openAsks) {
        const choice = reply?.picks.get(ask.n);
        const note = `ответ «${promptText.trim().slice(0, 40)}» на вопрос #${ask.n}`;
        if (choice === 'yes' && ask.kind === 'push') {
          const fresh = ask.targets.filter((b) => !allowed.includes(b));
          entries.push(...fresh.map((branch) => recordHitlDecision(root,
            { kind: 'push', decision: 'allow', target: branch, note, source: 'operator' },
            { role: session.role, taskId: session.taskId })));
          notes.push(`#${ask.n}: оператор разрешил push [${ask.targets.join(', ')}] до конца сессии — повтори push`);
        } else if (choice === 'yes') {
          entries.push(...ask.targets.map((featureId) => recordHitlDecision(root,
            { kind: 'seal_accept', decision: 'accept', target: featureId, note, source: 'operator', evidence: ask.evidence?.[featureId] || {} },
            { role: session.role, taskId: session.taskId })));
          notes.push(`#${ask.n}: оператор подтвердил сверку [${ask.targets.join(', ')}] — выполни \`node tools/armory.mjs coherence --align --feature ${ask.targets.join(',')}\``);
        } else if (choice === 'no') {
          entries.push(...ask.targets.map((target) => recordHitlDecision(root,
            { kind: ask.kind, decision: 'decline', target, note, source: 'operator' },
            { role: session.role, taskId: session.taskId })));
          notes.push(`#${ask.n}: оператор ответил «нет» — ${ask.kind === 'push' ? 'push остаётся закрыт' : 'расхождение остаётся видимым'}, не повторяй вопрос без новых фактов`);
        } else if (choice === 'more') {
          keep.push(ask);
          notes.push(`#${ask.n}: оператор просит подробности — покажи ${ask.kind === 'push' ? 'коммиты веток' : '`git diff` путей вопроса'} и напомни варианты; вопрос открыт до следующего сообщения`);
        } else {
          notes.push(`#${ask.n}: вопрос снят — следующее сообщение оператора не было ответом на него`);
        }
      }
      session = writeSession(root, { ...session, hitlAsks: keep, hitlDecisions: [...(session.hitlDecisions || []), ...entries] });
      logTick(root, sid, 'hitl-ask', { picks: Object.fromEntries(reply?.picks || []), closed: openAsks.filter((a) => !keep.includes(a)).map((a) => a.n) });
      hitlNote = `hitl: ${notes.join('; ')}.`;
    }
  }

  // Решение оператора по push: только из текста промпта, агент CLI его не пишет. Действует на ветку до `session end`.
  const pushGrants = parseOperatorPushGrants(promptText)
    .filter((b) => !operatorPushBranches(session).includes(b));
  if (pushGrants.length) {
    const quote = promptText.split('\n').find((l) => operatorPushRx().test(l))?.trim().slice(0, 200) || '';
    const entries = pushGrants.map((branch) => recordHitlDecision(root,
      { kind: 'push', decision: 'allow', target: branch, note: quote, source: 'operator' },
      { role: session.role, taskId: session.taskId }));
    session = writeSession(root, { ...session, hitlDecisions: [...(session.hitlDecisions || []), ...entries] });
    logTick(root, sid, 'hitl', { kind: 'push', targets: pushGrants });
    hitlNote = [hitlNote, `hitl: оператор разрешил push веток [${pushGrants.join(', ')}] до конца сессии${session.taskId ? ` (записано в meta ${session.taskId})` : ''}.`].filter(Boolean).join('\n');
  }

  // Решение оператора по сверке фичи (явная строка): улика — хеши путей сейчас; что сдвинется позже, этим решением не принято.
  const sealIds = parseOperatorSealGrants(promptText);
  if (sealIds.length) {
    const quote = promptText.split('\n').find((l) => operatorSealRx().test(l))?.trim().slice(0, 200) || '';
    const notes = [];
    const entries = [];
    for (const featureId of sealIds) {
      const { evidence, missing } = featureSealEvidence(root, featureId);
      const paths = Object.keys(evidence);
      if (missing.length) notes.push(`${featureId}: звено исчезло [${missing.join(', ')}] — сверкой не принимается, нужен \`feature unref\` или \`feature remove\``);
      if (!paths.length) {
        if (!missing.length) notes.push(`${featureId}: расхождений со сверкой нет — принимать нечего`);
        continue;
      }
      entries.push(recordHitlDecision(root,
        { kind: 'seal_accept', decision: 'accept', target: featureId, note: quote, source: 'operator', evidence },
        { role: session.role, taskId: session.taskId }));
      notes.push(`${featureId}: принято ${paths.length} путей [${paths.join(', ')}] — выровняй \`node tools/armory.mjs coherence --align --feature ${featureId}\``);
    }
    if (entries.length) session = writeSession(root, { ...session, hitlDecisions: [...(session.hitlDecisions || []), ...entries] });
    logTick(root, sid, 'hitl', { kind: 'seal_accept', targets: entries.map((e) => e.target) });
    hitlNote = [hitlNote, `hitl: оператор принял сверку — ${notes.join('; ')}.`].filter(Boolean).join('\n');
  }

  // Применяем конфиг: если в config.json включён override=true, не даём переключить профиль и выравниваем текущую сессию.
  const cfg = readArmoryConfig(root);
  const switchReq = parseSwitchProfileIntent(promptText);
  let configNote = null;
  let profileBumped = false;

  if (cfg.override && session.profile !== cfg.defaultProfile) {
    const g = cfg.defaultGates || (cfg.defaultProfile === 'strict' ? 'confirm' : 'auto');
    session = writeSession(root, {
      ...session,
      profile: cfg.defaultProfile,
      strict: cfg.defaultProfile === 'strict',
      gates: g,
      seq: (session.seq || 0) + 1,
    });
    profileBumped = true;
    configNote = `config_override: профиль выровнен по armory_spec/config.json -> ${cfg.defaultProfile} (override=true).`;
  } else if (switchReq) {
    const swRes = resolveEffectiveProfile(root, { requestedProfile: switchReq });
    if (!swRes.ok) {
      configNote = swRes.reason;
    } else if (swRes.profile !== session.profile) {
      session = writeSession(root, {
        ...session,
        profile: swRes.profile,
        strict: swRes.strict,
        gates: swRes.gates,
        seq: (session.seq || 0) + 1,
      });
      profileBumped = true;
      configNote = `profile_switched: ${swRes.profile} (gates=${swRes.gates})${swRes.reason ? ` (${swRes.reason})` : ''}`;
    }
  }

  // Возобновление из штатной остановки (`stopped` -> `busy`) при новом промпте пользователя.
  const wasStopped = session.status === 'stopped';
  const ticks = session.tickCount + 1;
  const curSeq = session.seq || 0;
  const needBrief = curSeq > (session.injectedSeq || 0);
  const canon = readCanon(root);
  const canonChanged = Boolean(canon.rootHash && canon.rootHash !== session.canonHash);
  const bus = readUnreadBus(root, session);
  const hasUnreadBus = bus.messages.length > 0;
  const liveDrift = driftSummary(root, session.taskId || null, session.phase || null);
  const hasSourceDrift = Boolean(liveDrift);
  const ovHash = overridesHash(root);
  const overridesChanged = (ovHash || null) !== (session.overridesHash || null);

  const patch = {
    tickCount: ticks,
    overridesHash: ovHash,
    ...(wasStopped ? { status: 'busy', statusReason: '' } : {}),
  };
  if (needBrief || canonChanged) {
    patch.injectedSeq = curSeq;
    patch.canonHash = canon.rootHash || session.canonHash || null;
    if (canonChanged) patch.seenCanon = [];
  }
  if (hasUnreadBus && bus.latestTs) {
    patch.lastBusAt = bus.latestTs;
  }
  session = writeSession(root, { ...session, ...patch });

  // В штатном ходе без событий — полная тишина (не тратим контекст).
  const hasEvent = needBrief || canonChanged || hasUnreadBus || Boolean(configNote) || profileBumped || hasSourceDrift || overridesChanged || Boolean(hitlNote);
  logTick(root, sid, 'prompt-tick', { ticks, seq: curSeq, delta: hasEvent, needBrief, canonChanged, unreadBus: bus.messages.length, sourceDrift: hasSourceDrift });
  if (!hasEvent) {
    emitHarnessResponse(harness, { allow: true });
    process.exit(0);
  }

  const meta = session.taskId ? readTaskMeta(root, session.taskId) : null;
  const rolesDoc = readRolesMerge(root);
  const lines = [];
  let look = session.taskId ? `armory_spec/tasks/${session.taskId}/meta.json` : 'ARMORY.md';
  let kind = 'tick';

  if (configNote) {
    look = 'armory_spec/config.json';
    lines.push(configNote);
  }
  if (hitlNote) {
    look = `.armory/sessions/${sid}.json`;
    lines.push(hitlNote);
  }
  if (needBrief) {
    lines.push(`role=${session.role} profile=${session.profile} task=${session.taskId || '—'} phase=${session.phase || '—'} seq=${curSeq}`);
    lines.push(`cmds(${session.role}): ${roleCommandsBrief(session.role)}`);
    if (rolesDoc?.mergedRoles?.[session.role]) {
      const rm = rolesDoc.mergedRoles[session.role];
      lines.push(`workflow=armory | absorbed=[${rm.absorbedProjectRoles.join(',')}]${rm.injectedRules.length ? ` | rules=${rm.injectedRules.join(' ; ')}` : ''}`);
    }
    if (meta) {
      lines.push(`scope=${meta.scope.join(', ') || '—'} | readiness=${meta.readiness}`);
      lines.push(`next: ${formatNextStep(nextStep(meta))}`);
    }
  }
  if (needBrief || overridesChanged) {
    const brief = overridesBrief(root, { skill: session.activeSkill, role: session.role, taskId: session.taskId });
    if (overridesChanged && !needBrief) {
      look = 'armory_spec/overrides/';
      lines.push(`overrides_updated: правила команды изменились${brief ? ` — ${brief}` : ' (оверрайдов больше нет: работай по встроенной трассе)'}`);
    } else if (brief) {
      lines.push(`overrides: ${brief}`);
    }
  }
  if (hasSourceDrift) {
    look = 'armory_spec/graph/sources.jsonl';
    lines.push(liveDrift);
    if (!session.taskId) {
      const feats = [...new Set(diagnoseDrift(root, {}).filter((r) => r.seal && !r.missing && r.feature).map((r) => r.feature))];
      if (feats.length) lines.push(`сверка вне задачи: \`node tools/armory.mjs coherence --align --feature ${feats.join(',')}\` — Армори сам задаст оператору вопрос «отметить как сверенные?», ответ «да» пишет человек.`);
    }
  }
  if (canonChanged) {
    look = 'armory_spec/canon/rules.json';
    lines.push(`canon_updated(rootHash=${canon.rootHash}): сверь индекс \`armory_spec/canon/rules.json\`.`);
  }
  if (hasUnreadBus) {
    if (!needBrief && !canonChanged) {
      kind = 'comms';
      look = '.armory/bus/';
    }
    lines.push(`bus(+${bus.messages.length}): ` + bus.messages.slice(-3).map((m) => `${m.fromRole}(${m.fromWorker}): ${m.text}`).join(' | '));
  }

  emitHarnessResponse(harness, {
    allow: true,
    context: formatArmoryXml(kind, { role: session.role, task: session.taskId || '', seq: curSeq, look }, lines.join('\n')),
  });
  process.exit(0);
}

// Для остальных хуков: если оверлей не инициализирован и путь не в `armory_spec/canon/`, сразу выходим.
const toolInput = toolInputEarly;
const fileTarget = fileTargetEarly;
const shellTarget = shellTargetEarly;
const absFileTarget = fileTarget
  ? (path.isAbsolute(String(fileTarget)) ? String(fileTarget) : path.resolve(startDir, String(fileTarget)))
  : '';

if (!activeOverlay && !String(fileTarget).replace(/\\/g, '/').includes('armory_spec/canon')) {
  emitHarnessResponse(harness, { allow: true });
  process.exit(0);
}

if (event === 'before-edit') {
  if (!fileTarget) {
    emitHarnessResponse(harness, { allow: true });
    process.exit(0);
  }
  const res = evaluatePolicy(root, session || anonymousGate, { kind: 'edit', target: absFileTarget || fileTarget });
  res.reason = anonymousNote(res.reason);
  logTick(root, sid, 'before-edit', { file: fileTarget, decision: res.decision });
  if (res.decision === 'deny') {
    const denyLook = session?.status === 'blocked'
      ? `.armory/sessions/${sid}.json`
      : (String(fileTarget).replace(/\\/g, '/').includes('armory_spec/canon')
        ? 'armory_spec/canon/rules.json'
        : (session?.taskId ? `armory_spec/tasks/${session.taskId}/meta.json` : 'ARMORY.md'));
    const xml = formatArmoryXml('policy', { decision: 'deny', role: (session || anonymousGate)?.role || 'none', look: denyLook }, res.reason);
    emitHarnessResponse(harness, { allow: false, context: xml, message: renderRefusal({ code: 'hook-deny', reason: res.reason, why: res.reason }) });
    process.exit(2);
  }

  const ctxParts = [];
  if (session) {
    let seen = Array.isArray(session.seenCanon) ? [...session.seenCanon] : [];
    let curCanonHash = session.canonHash || null;
    if (res.canonRootHash && res.canonRootHash !== curCanonHash) {
      seen = [];
      curCanonHash = res.canonRootHash;
    }
    const relTarget = String(fileTarget).replace(/\\/g, '/');
    const freshRefs = [];
    for (const ref of res.canonRefs || []) {
      const key = ref.isGlobal ? `global:${ref.id}` : `file:${relTarget}:${ref.id}`;
      if (!seen.includes(key)) {
        seen.push(key);
        const docRef = ref.docs?.length ? ` -> ${ref.docs.join(', ')}` : ' -> armory_spec/canon/rules.json';
        freshRefs.push(`- ${ref.id}: ${ref.title}${docRef}`);
      }
    }
    if (freshRefs.length) {
      ctxParts.push(formatArmoryXml('canon', { file: fileTarget, rev: curCanonHash || '', look: 'armory_spec/canon/rules.json' },
        `Учитывай Canon перед правкой (см. ссылки):\n${freshRefs.join('\n')}`));
    }
    if (res.decision === 'warn') {
      const wKey = `warn:${session.role}:${relTarget}`;
      if (!seen.includes(wKey)) {
        seen.push(wKey);
        const warnLook = session.taskId ? `armory_spec/tasks/${session.taskId}/meta.json` : 'ARMORY.md';
        ctxParts.push(formatArmoryXml('policy', { decision: 'warn', role: session.role, look: warnLook }, res.reason));
      }
    }
    if (seen.length !== (session.seenCanon?.length || 0) || curCanonHash !== session.canonHash) {
      writeSession(root, { ...session, seenCanon: seen, canonHash: curCanonHash });
    }
  } else {
    if (res.canonHints.length) {
      ctxParts.push(formatArmoryXml('canon', { file: fileTarget, look: 'armory_spec/canon/rules.json' },
        `Учитывай Canon перед правкой:\n- ${res.canonHints.join('\n- ')}`));
    }
    if (res.decision === 'warn') {
      ctxParts.push(formatArmoryXml('policy', { decision: 'warn', role: 'none', look: 'ARMORY.md' }, res.reason));
    }
  }
  emitHarnessResponse(harness, { allow: true, context: ctxParts.join('\n') });
  process.exit(0);
}

if (event === 'before-shell') {
  if (!shellTarget) {
    emitHarnessResponse(harness, { allow: true });
    process.exit(0);
  }
  const res = evaluatePolicy(root, session || anonymousGate, { kind: 'shell', target: shellTarget, cwd: startDir });
  res.reason = anonymousNote(res.reason);
  logTick(root, sid, 'before-shell', { decision: res.decision });
  if (res.decision === 'deny') {
    // Push закрыт только отсутствием решения оператора — Армори сам заводит вопрос «разрешить?».
    // Опасный push (--force, --all, удаление) и ветки без имени вопросом не открываются.
    const pushBranches = session && session.status !== 'blocked' && isGitPushCommand(shellTarget) ? gitPushBranches(shellTarget) : null;
    const pending = pushBranches ? pushBranches.filter((b) => !operatorPushBranches(session).includes(b)) : [];
    if (pending.length) {
      const { ask } = openHitlAsk(root, session, { kind: 'push', targets: pending, question: pushQuestion(pushRepoDir(shellTarget, startDir), pending) });
      const others = (readSession(root, sid)?.hitlAsks || []).length;
      res.reason = `${res.reason}\nАрмори задал вопрос #${ask.n} — покажи оператору дословно и закончи ход; ответ цифрой (\`1\`) или «да» он пишет обычным сообщением в чат${others > 1 ? `, открыто вопросов: ${others} — блиц по порядку номеров («1 1»)` : ''}:\n${ask.question}`;
      logTick(root, sid, 'hitl-ask-open', { n: ask.n, kind: 'push', targets: pending });
    }
    const denyLook = session?.status === 'blocked' ? `.armory/sessions/${sid}.json` : 'ARMORY.md';
    const xml = formatArmoryXml('policy', { decision: 'deny', role: (session || anonymousGate)?.role || 'none', look: denyLook }, res.reason);
    emitHarnessResponse(harness, { allow: false, context: xml, message: renderRefusal({ code: 'hook-deny', reason: res.reason, why: res.reason }) });
    process.exit(2);
  }
  emitHarnessResponse(harness, { allow: true });
  process.exit(0);
}

if (event === 'after-edit') {
  const absOrRel = String(absFileTarget || fileTarget);
  const relNorm = normPath(path.isAbsolute(absOrRel) ? path.relative(root, absOrRel) : absOrRel);
  if (relNorm.includes('armory_spec/canon/')) {
    // Архитектор поправил файл в Canon -> каскадно обновляем оглавление (rules.json + rootHash).
    try { syncCanonHashes(root); } catch { /* ignore invalid partial JSON mid-edit */ }
  }
  effectAfterTool(root, session);
  if (!session) {
    emitHarnessResponse(harness, { allow: true });
    process.exit(0);
  }

  // Если правился код/проба (не служебные файлы сессии/мета-таски), сбрасываем актуальность отчёта проб (`stale: true`).
  const isMetaOnly = relNorm.startsWith('.armory/')
    || /^armory_spec\/tasks\/[^/]+\/(?:meta\.json|dod\.json|decisions\.md|handoffs\.jsonl)$/.test(relNorm);
  if (session.taskId && !isMetaOnly) {
    markFailuresStale(root, session.taskId, `изменён ${relNorm}`);
  }
  const edits = isMetaOnly ? session.editsSinceLastRun : session.editsSinceLastRun + 1;
  session = writeSession(root, { ...session, editsSinceLastRun: edits, tickCount: session.tickCount + 1 });
  logTick(root, sid, 'after-edit', { file: relNorm, editsSinceLastRun: edits });

  // Тихая работа без спама «5 правок» — гейты проверят отчёт и доску при переходе/остановке.
  emitHarnessResponse(harness, { allow: true });
  process.exit(0);
}

if (event === 'pre-compact') {
  if (!session) {
    emitHarnessResponse(harness, { allow: true });
    process.exit(0);
  }
  const meta = session.taskId ? readTaskMeta(root, session.taskId) : null;
  const fail = session.taskId ? readFailures(root, session.taskId) : null;
  // Сбрасываем injectedSeq и seenCanon, чтобы после сжатия диалога команды и ссылки на Canon подтянулись 1 раз заново.
  session = writeSession(root, { ...session, injectedSeq: 0, seenCanon: [], lastCompactAt: nowIso() });
  logTick(root, sid, 'pre-compact', { task: session.taskId, phase: session.phase });
  const look = session.taskId ? `armory_spec/tasks/${session.taskId}/meta.json` : 'ARMORY.md';
  const xml = formatArmoryXml('recovery', { role: session.role, status: session.status || 'busy', task: session.taskId || '', phase: session.phase || '', look }, [
    `Якорь после компактизации: session=${sid}, status=${session.status || 'busy'}, role=${session.role}, phase=${session.phase || '—'}, task=${session.taskId || '—'}`,
    meta ? `scope=${meta.scope.join(', ') || '—'} | readiness=${meta.readiness}` : '',
    fail ? `probe_report: failed=${fail.failed}, stale=${Boolean(fail.stale)}` : 'probe_report=none',
    'Для восстановления: `node tools/armory.mjs status` и `ARMORY.md`.',
  ].filter(Boolean).join('\n'));
  emitHarnessResponse(harness, { allow: true, context: xml });
  process.exit(0);
}

if (event === 'stop') {
  if (!session) {
    emitHarnessResponse(harness, { allow: true });
    process.exit(0);
  }
  const fail = session.taskId ? readFailures(root, session.taskId) : null;
  const meta = session.taskId ? readTaskMeta(root, session.taskId) : null;
  const notes = [];
  const profile = session.profile || (session.strict ? 'strict' : 'balanced');
  let look = session.taskId ? `.armory/state/${session.taskId}/failures.json` : 'ARMORY.md';

  if (profile !== 'relaxed') {
    if (session.editsSinceLastRun > 0) {
      if (!session.taskId) {
        notes.push(`Есть ${session.editsSinceLastRun} правок кода без привязанной задачи (\`armory new\` + \`propose\` + \`slice\`) и без \`armory run\`.`);
      } else {
        notes.push(`Есть ${session.editsSinceLastRun} правок после последнего прогона — отчёт проб сброшен, запусти \`armory run --task ${session.taskId}\`.`);
      }
    } else if (fail && fail.stale) {
      notes.push(`Отчёт проб ${session.taskId} устарел (${fail.staleReason}) — запусти \`armory run --task ${session.taskId}\`.`);
    }
    if (fail && fail.failed > 0) {
      notes.push(`В отчёте ${session.taskId} остаются ${fail.failed} непройденных проб.`);
    }
    if (meta && meta.slices.length) {
      const openSlices = meta.slices.filter((sl) => sl.status !== 'done').map((sl) => `${sl.id}:${sl.status}`);
      if (openSlices.length) {
        look = `armory_spec/tasks/${meta.id}/meta.json`;
        notes.push(`На доске ${meta.id} остаются незакрытые слайсы [${openSlices.join(', ')}].`);
      }
    }
  }

  // Если хвостов нет и сессия не заблокирована — штатно переводим в `stopped`, чтобы не держать lock на `architect`.
  if (notes.length === 0 && session.status === 'busy') {
    writeSession(root, { ...session, status: 'stopped', statusReason: 'ход завершён чисто' });
  }

  logTick(root, sid, 'stop', { notes: notes.length, status: notes.length ? session.status : 'stopped' });
  const ctx = notes.length
    ? formatArmoryXml('stop_check', { role: session.role, task: session.taskId || '', look }, notes.join('\n'))
    : '';
  emitHarnessResponse(harness, { allow: true, context: ctx });
  process.exit(0);
}

emitHarnessResponse(harness, { allow: true });
