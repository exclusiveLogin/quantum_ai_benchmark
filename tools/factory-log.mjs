#!/usr/bin/env node
// factory-log — журнал прогона: единственный источник правды для метрик.
//
// Зачем: прогон должен оставлять машинно-читаемый след (нарезка задач, движения
// статусов, переключения ролей, вердикты, ошибки), из которого потом считаются
// метрики. Чат и доска — РЕНДЕР из журнала, а не отдельные файлы: иначе они
// расходятся с фактами.
//
// Почему CLI, а не «пиши JSON руками»: мелкие модели ломают рукописный JSON.
// Здесь схему держит скрипт, модель пишет одну строку вызова.
//
// Журнал: <dir>/.factory/journal.jsonl — append-only, каждое событие несёт хеш
// предыдущего (переписал историю — цепочка порвалась, это видно в `check`).
//
// Использование:
//   node tools/factory-log.mjs init [--dir <папка прогона>]
//   node tools/factory-log.mjs start --agent opencode --model qwen3.8-flash-next [--brief spec/PROMPT.md]
//   node tools/factory-log.mjs plan --task "T1|каркас 5 зон|src/|пять зон на месте, тема переключается" [--task ...]
//   DoD — свои слова. Нарезка по существу закрывает объём ТЗ (слайс-копия, без потерь и выдумки).
//   node tools/factory-log.mjs brief --id T1 --goal "..." --anchor "src/a.ts#fn" --contract "..." --pitfall "..." --step "src/a.ts|что сделать|проверка" [--verify "npm run build"]
//   node tools/factory-log.mjs brief --id T1 --show   # вывести self-contained карточку задачи для свежего исполнителя / субагента
//   node tools/factory-log.mjs task --id T1 --status doing --role developer [--parent T1] [--micro] [--why "..."]
//   node tools/factory-log.mjs role --to developer --why "нужен код" [--initiator self|prompt]
//   node tools/factory-log.mjs note --role lead --text "..."
//   node tools/factory-log.mjs verify --cmd "npm run build" --code 0 [--out build.out]
//   node tools/factory-log.mjs verdict --role developer --result PASS --dod "сборка=npm run build -> 0"
//   node tools/factory-log.mjs error --type build --text "..."
//   node tools/factory-log.mjs escalation --kind needs_environment --text "..."
//   node tools/factory-log.mjs escalations   # открытые эскалации и был ли ответ (код 1, если есть)
//   node tools/factory-log.mjs context --event compaction --peak 120000
//   node tools/factory-log.mjs board | chat | check
//   node tools/factory-log.mjs end --status done
//
// Статусы задачи: todo -> doing -> review -> done | failed | blocked

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const TASK_STATES = ['todo', 'doing', 'review', 'done', 'failed', 'blocked'];
const ROLES = ['lead', 'analyst', 'designer', 'developer', 'tester', 'techwriter', 'auditor'];

// ---------- утилиты ----------

function die(msg) {
  console.error('factory-log: ' + msg);
  process.exit(2);
}

function parseArgs(argv) {
  const out = { _: [], multi: {} };
  const multiKeys = new Set(['task', 'dod', 'anchor', 'contract', 'pitfall', 'step']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const val = (i + 1 < argv.length && !argv[i + 1].startsWith('--')) ? argv[++i] : true;
      if (multiKeys.has(key)) {
        (out.multi[key] ||= []).push(val);
      } else {
        out[key] = val;
      }
    } else {
      out._.push(a);
    }
  }
  return out;
}

function findRunDir(args) {
  const d = path.resolve(args.dir && args.dir !== true ? args.dir : process.cwd());
  if (!fs.existsSync(path.join(d, '.factory'))) {
    die(`нет .factory в ${d} — сначала \`factory-log init\` (или укажи --dir)`);
  }
  return d;
}

function factoryPaths(dir) {
  const f = path.join(dir, '.factory');
  return {
    root: f,
    journal: path.join(f, 'journal.jsonl'),
    board: path.join(f, 'board.md'),
    chat: path.join(f, 'chat.md'),
    tasks: path.join(f, 'tasks'),
    goals: path.join(f, 'goals'),
  };
}

// Канонический JSON: стабильный порядок ключей — иначе хеш «плывёт».
function canon(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
}

function hashEvent(e) {
  return createHash('sha256').update(canon({
    seq: e.seq, ts: e.ts, type: e.type, actor: e.actor, data: e.data, prev: e.prev,
  })).digest('hex');
}

function readJournal(p) {
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8')
    .split('\n').filter(Boolean)
    .map((line, i) => {
      try { return JSON.parse(line); } catch { die(`журнал битый: строка ${i + 1} не JSON`); }
    });
}

// ---------- запись события ----------

function appendEvent(dir, type, actor, data) {
  const p = factoryPaths(dir);
  const events = readJournal(p.journal);
  const prev = events.length ? events[events.length - 1].hash : 'genesis';
  // Прогоняем через JSON ДО хеширования: JSON.stringify выбрасывает ключи со значением
  // undefined, а canon() превращал их в null — хеш записанного события потом не сходился
  // при проверке. Теперь хеш считается ровно по тому, что ляжет в файл.
  const plain = (v) => JSON.parse(JSON.stringify(v ?? {}));
  const e = {
    seq: events.length + 1,
    ts: new Date().toISOString(),
    type,
    actor: plain(actor),
    data: plain(data),
    prev,
  };
  e.hash = hashEvent(e);
  fs.appendFileSync(p.journal, JSON.stringify(e) + '\n', 'utf8');
  renderBoard(dir, events.concat([e]));
  renderChat(dir, events.concat([e]));
  return e;
}

// ---------- init ----------

function cmdInit(args) {
  const dir = path.resolve(args.dir && args.dir !== true ? args.dir : process.cwd());
  const p = factoryPaths(dir);
  for (const d of [p.root, p.tasks, p.goals]) fs.mkdirSync(d, { recursive: true });
  if (!fs.existsSync(p.journal)) fs.writeFileSync(p.journal, '', 'utf8');
  fs.writeFileSync(path.join(p.root, 'README.md'), `# .factory — журнал прогона

Журнал ведёт агент прогона. Пишет ТОЛЬКО через CLI, руками JSON не правит:

    node ../../../../tools/factory-log.mjs <команда>

- \`journal.jsonl\` — ядро: append-only события с хеш-цепочкой. Источник правды.
- \`board.md\` — доска «где я сейчас». Рендер журнала, править нельзя.
- \`chat.md\` — читаемый чат прогона. Рендер журнала, править нельзя.
- \`tasks/\` — карточки нарезки (по одной на задачу).
- \`goals/\` — вердикты по стадиям.

Порядок: \`start\` -> \`plan\` -> дальше \`task\`/\`role\`/\`note\`/\`verify\`/\`verdict\` -> \`end\`.
Формат и смысл — \`doc/run-log.md\` в корне стенда.
`, 'utf8');
  renderBoard(dir, []);
  renderChat(dir, []);
  console.log(`init: ${p.root}`);
}

// ---------- start / end ----------

function cmdStart(args) {
  const dir = findRunDir(args);
  if (!args.agent || !args.model) die('start: нужны --agent и --model');
  const brief = args.brief && args.brief !== true ? args.brief : null;
  let briefHash = null;
  if (brief && fs.existsSync(path.resolve(dir, brief))) {
    briefHash = createHash('sha256').update(fs.readFileSync(path.resolve(dir, brief))).digest('hex');
  }
  const e = appendEvent(dir, 'run.start', { role: 'lead' }, {
    agent: args.agent, model: args.model,
    brief: brief, brief_sha256: briefHash,
    note: args.note && args.note !== true ? args.note : null,
  });
  console.log(`start: ${args.agent}/${args.model} (seq ${e.seq})`);
}

function cmdEnd(args) {
  const dir = findRunDir(args);
  const e = appendEvent(dir, 'run.end', { role: args.role || 'lead' }, {
    status: args.status && args.status !== true ? args.status : 'done',
    note: args.note && args.note !== true ? args.note : null,
  });
  console.log(`end: ${e.data.status} (seq ${e.seq})`);
}

// ---------- plan: нарезка задач ----------

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40);
}

function cmdPlan(args) {
  const dir = findRunDir(args);
  const raw = args.multi.task || [];
  if (!raw.length) die('plan: нужен хотя бы один --task "id|заголовок|scope|DoD"');
  const tasks = raw.map(t => {
    const [id, title, scope, dod] = String(t).split('|').map(s => (s ?? '').trim());
    if (!id || !title) die(`plan: плохая задача "${t}" (ожидается id|заголовок|scope|DoD)`);
    return { id, title, scope: scope || '', dod: dod || '' };
  });
  const p = factoryPaths(dir);
  for (const t of tasks) {
    fs.writeFileSync(path.join(p.tasks, `${t.id}-${slug(t.title)}.md`),
      `# ${t.id} — ${t.title}\n\n- статус: todo\n- роль: lead\n- scope: ${t.scope || '—'}\n- DoD: ${t.dod || '—'}\n`,
      'utf8');
  }
  const e = appendEvent(dir, 'plan.cut', { role: args.role || 'lead' }, {
    tasks: tasks.map(t => ({ id: t.id, title: t.title, scope: t.scope, dod: t.dod })),
    count: tasks.length,
  });
  console.log(`plan: ${tasks.length} задач (seq ${e.seq})`);
}

// ---------- brief: инженерный план лида для fresh-исполнителя / субагента ----------

function cmdBrief(args) {
  const dir = findRunDir(args);
  const p = factoryPaths(dir);
  const id = String(args.id && args.id !== true ? args.id : (args._[0] || '')).trim();
  if (!id) die('brief: нужен --id <taskId>');

  if (args.show) {
    renderBoard(dir, readJournal(p.journal));
    const files = fs.existsSync(p.tasks) ? fs.readdirSync(p.tasks).filter(f => f.startsWith(`${id}-`) || f === `${id}.md`) : [];
    if (!files.length) die(`brief: карточка задачи ${id} не найдена в .factory/tasks/`);
    process.stdout.write(fs.readFileSync(path.join(p.tasks, files[0]), 'utf8'));
    return;
  }

  const goal = args.goal && args.goal !== true ? String(args.goal).trim() : '';
  const anchors = (args.multi.anchor || []).map(x => String(x).trim()).filter(Boolean);
  const contracts = (args.multi.contract || []).map(x => String(x).trim()).filter(Boolean);
  const pitfalls = (args.multi.pitfall || []).map(x => String(x).trim()).filter(Boolean);
  const verify = args.verify && args.verify !== true ? String(args.verify).trim() : '';
  const steps = (args.multi.step || []).map((raw, i) => {
    const [target = '', action = '', check = ''] = String(raw).split('|').map(s => s.trim());
    if (!target || !action) die(`brief: плохой --step "${raw}" (ожидается "target|действие|[проверка]")`);
    return { order: i + 1, target, action, check };
  });

  if (!goal && !steps.length && !contracts.length && !anchors.length && !pitfalls.length) {
    die('brief: укажи --goal, --anchor, --contract, --pitfall или --step "target|действие|проверка" (или --show)');
  }

  const e = appendEvent(dir, 'plan.brief', { role: args.role || 'lead' }, {
    id, goal, anchors, contracts, pitfalls, steps, verify,
  });
  console.log(`brief ${id}: шагов ${steps.length}, контрактов ${contracts.length} (seq ${e.seq})`);
}

// ---------- task / microtask ----------

function hasTaskBrief(dir, id) {
  const ev = readJournal(factoryPaths(dir).journal);
  const [taskPart, slicePart] = String(id).includes(':') ? String(id).split(':', 2) : [String(id), null];
  let has = false;
  for (const e of ev) {
    if (e.type === 'plan.brief' && (e.data?.id === id || e.data?.id === taskPart)) {
      if ((e.data.steps || []).length > 0 || String(e.data.goal || '').trim()) has = true;
    }
    if (e.type === 'armory.slice_plan' && (e.data?.task === taskPart || e.data?.task === id)) {
      if (!slicePart || e.data?.sliceId === slicePart) {
        if ((e.data.steps || 0) > 0) has = true;
      }
    }
  }
  return has;
}

function cmdTask(args) {
  const dir = findRunDir(args);
  if (!args.id || !args.status) die('task: нужны --id и --status');
  const st = String(args.status);
  if (!TASK_STATES.includes(st)) die(`task: статус "${st}" не из ${TASK_STATES.join('|')}`);
  const prev = lastTaskState(dir, args.id);
  const missingBrief = !args.micro && st === 'doing' && !hasTaskBrief(dir, args.id);
  const e = appendEvent(dir, args.micro ? 'microtask.status' : 'task.status',
    { role: args.role || 'lead' }, {
      id: args.id,
      parent: args.parent && args.parent !== true ? args.parent : null,
      from: prev, to: st,
      why: args.why && args.why !== true ? args.why : null,
    });
  console.log(`${args.micro ? 'microtask' : 'task'} ${args.id}: ${prev ?? '—'} -> ${st} (seq ${e.seq})`);
  if (missingBrief) {
    console.error(`factory-log: ПРЕДУПРЕЖДЕНИЕ — задача ${args.id} переведена в doing без плана (план: ПУСТО). Заполни карточку через \`factory-log brief --id ${args.id} --goal "..." --anchor "..." --contract "..." --step "..."\`, не переноси детали в plan.md.`);
  }
}

function lastTaskState(dir, id) {
  const ev = readJournal(factoryPaths(dir).journal);
  let st = null;
  for (const e of ev) {
    if ((e.type === 'task.status' || e.type === 'microtask.status') && e.data.id === id) st = e.data.to;
  }
  return st;
}

// ---------- role / note / verify / verdict / error / escalation / context ----------

function cmdRole(args) {
  const dir = findRunDir(args);
  if (!args.to) die('role: нужен --to');
  const e = appendEvent(dir, 'role.switch', { role: args.to }, {
    from: args.from && args.from !== true ? args.from : lastRole(dir),
    to: args.to,
    why: args.why && args.why !== true ? args.why : null,
    initiator: args.initiator && args.initiator !== true ? args.initiator : 'self',
  });
  console.log(`role: ${e.data.from ?? '—'} -> ${args.to} (initiator=${e.data.initiator})`);
}

function lastRole(dir) {
  const ev = readJournal(factoryPaths(dir).journal);
  let r = null;
  for (const e of ev) if (e.actor && e.actor.role) r = e.actor.role;
  return r;
}

function cmdNote(args) {
  const dir = findRunDir(args);
  if (!args.text || args.text === true) die('note: нужен --text');
  const e = appendEvent(dir, 'note', { role: args.role || 'lead' }, {
    text: String(args.text),
    task: args.task && args.task !== true ? args.task : null,
  });
  console.log(`note (seq ${e.seq})`);
}

function cmdVerify(args) {
  const dir = findRunDir(args);
  if (!args.cmd || args.cmd === true) die('verify: нужен --cmd');
  const code = Number(args.code ?? 0);
  const e = appendEvent(dir, 'verify.run', { role: args.role || 'developer' }, {
    cmd: String(args.cmd), code: Number.isFinite(code) ? code : 0,
    out: args.out && args.out !== true ? args.out : null,
    task: args.task && args.task !== true ? args.task : null,
  });
  console.log(`verify: "${args.cmd}" -> ${e.data.code} (seq ${e.seq})`);
}

function cmdVerdict(args) {
  const dir = findRunDir(args);
  const result = String(args.result || '').toUpperCase();
  if (!['PASS', 'FAIL'].includes(result)) die('verdict: нужен --result PASS|FAIL');
  // Делим по ПЕРВОМУ '=': в самом тексте пункта знак встречается («полос = узлов x 6»),
  // и разделение по всем знакам рвало формулировку на куски.
  const dod = (args.multi.dod || []).map((s) => {
    const str = String(s);
    const i = str.indexOf('=');
    const item = (i >= 0 ? str.slice(0, i) : str).trim();
    const signal = i >= 0 ? str.slice(i + 1).trim() : '';
    return signal ? { item, signal } : { item };
  });
  const e = appendEvent(dir, 'verdict', { role: args.role || 'developer' }, {
    result, role: args.role || 'developer', dod,
    task: args.task && args.task !== true ? args.task : null,
  });
  console.log(`verdict: ${args.role || 'developer'} ${result} (seq ${e.seq})`);
}

function cmdError(args) {
  const dir = findRunDir(args);
  const e = appendEvent(dir, 'error', { role: args.role || 'developer' }, {
    kind: args.type && args.type !== true ? args.type : 'unknown',
    text: args.text && args.text !== true ? String(args.text) : '',
    task: args.task && args.task !== true ? args.task : null,
  });
  console.log(`error: ${e.data.kind} (seq ${e.seq})`);
}

function cmdEscalation(args) {
  const dir = findRunDir(args);
  const kind = args.kind && args.kind !== true ? args.kind : 'ambiguity';
  const e = appendEvent(dir, 'escalation', { role: args.role || 'lead' }, {
    kind, text: args.text && args.text !== true ? String(args.text) : '',
  });
  console.log(`escalation: ${kind} (seq ${e.seq})`);
}

// Открытые эскалации: что спросили и был ли ответ. Ответ — событие `note`, в тексте которого
// есть `#<seq>` эскалации. Так видно, что вопрос не потерялся, независимо от того, кто ведёт прогон.
function cmdEscalations(args) {
  const dir = findRunDir(args);
  const ev = readJournal(factoryPaths(dir).journal);
  const esc = ev.filter((e) => e.type === 'escalation');
  const notes = ev.filter((e) => e.type === 'note');
  const answeredBy = (seq) => notes.find((n) => new RegExp(`#${seq}\\b`).test(String(n.data?.text || '')));
  console.log(`эскалаций: ${esc.length}`);
  let open = 0;
  for (const e of esc) {
    const kind = String(e.data?.kind || 'ambiguity');
    const text = String(e.data?.text || '');
    const a = answeredBy(e.seq);
    if (!a) open++;
    console.log(`  seq ${String(e.seq).padStart(3)}  ${kind.padEnd(18)} ${text.slice(0, 110)}`);
    console.log(`        ответ: ${a ? `seq ${a.seq} — ${String(a.data?.text || '').slice(0, 90)}` : 'НЕТ'}`);
  }
  if (esc.length) {
    console.log(`открытых: ${open}`);
    console.log('решает: окружение/инструменты — владелец машины и сессии; смысл и двусмысленность — человек.');
    console.log('драйвер прогона (кто бы он ни был) сам такие вопросы не закрывает.');
  }
  process.exit(open ? 1 : 0);
}

function cmdContext(args) {
  const dir = findRunDir(args);
  const num = v => (v !== undefined && v !== true && Number.isFinite(Number(v))) ? Number(v) : null;
  const e = appendEvent(dir, 'context.event', { role: args.role || 'lead' }, {
    event: args.event && args.event !== true ? args.event : 'compaction',
    peak: num(args.peak), tokens: num(args.tokens),
    task: args.task && args.task !== true ? args.task : null,
  });
  console.log(`context: ${e.data.event} (seq ${e.seq})`);
}

// События оверлея Armory (`armory.*`): принимаются через CLI без прямой правки JSONL руками.
function cmdArmoryEvent(args) {
  const dir = findRunDir(args);
  const kind = args.kind && args.kind !== true ? String(args.kind) : 'armory.phase';
  if (!kind.startsWith('armory.')) die(`armory-event: --kind должен начинаться с armory. (получено ${kind})`);
  let payload = {};
  if (args.json && args.json !== true) {
    try { payload = JSON.parse(String(args.json)); } catch (err) { die(`armory-event: битый --json: ${err.message}`); }
  }
  const e = appendEvent(dir, kind, { role: args.role || 'lead' }, {
    task: args.task && args.task !== true ? args.task : null,
    ...payload,
  });
  console.log(`${kind}: seq ${e.seq}`);
}

// ---------- рендеры ----------

function renderTaskCards(p, tasks) {
  for (const t of tasks.values()) {
    if (!t.fromPlan) continue;
    const b = t.brief;
    const hasPlan = Boolean(b && ((b.steps && b.steps.length) || b.goal));
    const lines = [
      `# ${t.id} — ${t.title}`,
      '',
      `- статус: ${t.status || 'todo'}`,
      `- роль: ${t.role || 'lead'}`,
      `- план: ${hasPlan ? `READY (${(b.steps || []).length} шагов)` : 'ПУСТО (дополни через `factory-log brief --id ' + t.id + ' ...`)'}`,
      `- scope: ${t.scope || '—'}`,
      `- DoD: ${t.dod || '—'}`,
    ];
    if (b) {
      lines.push('', '## Цель лида', b.goal || '—');
      if (b.anchors?.length) {
        lines.push('', '## Якоря (прочитать сначала)', ...b.anchors.map(a => `- \`${a}\``));
      }
      if (b.contracts?.length || b.pitfalls?.length) {
        lines.push('', '## Контракты и ограничения (чего НЕ делать)');
        for (const c of b.contracts || []) lines.push(`- **Контракт:** ${c}`);
        for (const x of b.pitfalls || []) lines.push(`- **НЕ делать:** ${x}`);
      }
      if (b.steps?.length) {
        lines.push('', '## Пошаговый план для dev');
        for (const s of b.steps) {
          lines.push(`${s.order}. **[${s.target}]** ${s.action}${s.check ? `\n   - *Проверка:* \`${s.check}\`` : ''}`);
        }
      }
      if (b.verify) lines.push('', '## Проверка', `- \`${b.verify}\``);
      lines.push('', '> *Примечание для исполнителя:* соблюдай контракты и ограничения лида; если в шагах не хватает мелких деталей (формул, порогов, текстов UI) — сверься с первоисточником в `spec/`.');
    }
    fs.writeFileSync(path.join(p.tasks, `${t.id}-${slug(t.title)}.md`), lines.join('\n') + '\n', 'utf8');
  }
}

function renderBoard(dir, events) {
  const p = factoryPaths(dir);
  const tasks = new Map();
  let role = null, model = null, started = null, ended = null;
  const errors = [], escalations = [], verdicts = [], contexts = [], verifies = [];
  for (const e of events) {
    const d = e.data || {};
    if (e.type === 'run.start') { model = `${d.agent}/${d.model}`; started = e.ts; }
    if (e.type === 'run.end') ended = `${d.status} @ ${e.ts}`;
    if (e.actor && e.actor.role) role = e.actor.role;
    if (e.type === 'plan.cut') for (const t of d.tasks || []) tasks.set(t.id, { ...t, status: 'todo', role: e.actor?.role || 'lead', micro: [], brief: null, fromPlan: true });
    if (e.type === 'plan.brief') {
      const t = tasks.get(d.id) || { id: d.id, title: d.id, scope: '', dod: '', status: 'todo', role: e.actor?.role || 'lead', micro: [], fromPlan: false };
      const prevB = t.brief || { goal: '', anchors: [], contracts: [], pitfalls: [], steps: [], verify: '' };
      t.brief = {
        goal: d.goal || prevB.goal,
        anchors: d.anchors?.length ? d.anchors : prevB.anchors,
        contracts: d.contracts?.length ? d.contracts : prevB.contracts,
        pitfalls: d.pitfalls?.length ? d.pitfalls : prevB.pitfalls,
        steps: d.steps?.length ? d.steps : prevB.steps,
        verify: d.verify || prevB.verify,
      };
      tasks.set(d.id, t);
    }
    if (e.type === 'task.status') {
      const t = tasks.get(d.id) || { id: d.id, title: d.id, scope: '', dod: '', brief: null, fromPlan: false };
      t.status = d.to; t.role = e.actor.role; tasks.set(d.id, t);
    }
    if (e.type === 'microtask.status') {
      const parent = d.parent || d.id;
      const t = tasks.get(parent) || { id: parent, title: parent, micro: new Map(), status: 'todo', brief: null, fromPlan: false };
      if (!(t.micro instanceof Map)) t.micro = new Map();
      t.micro.set(d.id, d.to);
      tasks.set(parent, t);
    }
    if (e.type === 'error') errors.push(d);
    if (e.type === 'escalation') escalations.push(d);
    if (e.type === 'verdict') verdicts.push(d);
    if (e.type === 'context.event') contexts.push(d);
    if (e.type === 'verify.run') verifies.push(d);
  }
  const icon = s => ({ todo: ' ', doing: '~', review: '?', done: 'x', failed: '!', blocked: '#' }[s] || ' ');
  const lines = [];
  lines.push('# Доска прогона');
  lines.push('');
  lines.push('> Рендер `journal.jsonl`. Править вручную нельзя — правки затрутся.');
  lines.push('');
  lines.push(`- прогон: ${model || '—'}`);
  lines.push(`- старт: ${started || '—'}`);
  lines.push(`- финиш: ${ended || '—'}`);
  lines.push(`- текущая роль: ${role || '—'}`);
  lines.push(`- событий в журнале: ${events.length}`);
  lines.push('');
  lines.push('## Задачи');
  lines.push('');
  if (!tasks.size) lines.push('_(нарезки ещё нет: `factory-log plan --task "id|заголовок|scope|DoD"`)_');
  else {
    lines.push('| | id | заголовок | роль | статус | план | микро |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const t of tasks.values()) {
      const micro = t.micro instanceof Map ? t.micro.size : (t.micro || []).length;
      const planTag = t.brief && ((t.brief.steps || []).length || t.brief.goal)
        ? `READY (${(t.brief.steps || []).length}ш)`
        : 'ПУСТО';
      lines.push(`| ${icon(t.status)} | ${t.id} | ${t.title} | ${t.role || '—'} | ${t.status} | ${planTag} | ${micro} |`);
    }
  }
  lines.push('');
  lines.push('## Сводка');
  lines.push('');
  lines.push(`- проверок (verify): ${verifies.length}, из них упало: ${verifies.filter(v => v.code !== 0).length}`);
  lines.push(`- ошибок: ${errors.length}`);
  lines.push(`- эскалаций: ${escalations.length}`);
  lines.push(`- компакций/событий контекста: ${contexts.length}`);
  lines.push(`- вердиктов: ${verdicts.length} (${verdicts.map(v => v.result).join(', ') || '—'})`);
  if (escalations.length) {
    lines.push('');
    lines.push('## Эскалации');
    lines.push('');
    for (const s of escalations) lines.push(`- ${s.kind}: ${s.text || '—'}`);
  }
  if (errors.length) {
    lines.push('');
    lines.push('## Последние ошибки');
    lines.push('');
    for (const s of errors.slice(-8)) lines.push(`- ${s.kind}: ${String(s.text || '').slice(0, 160)}`);
  }
  fs.writeFileSync(p.board, lines.join('\n') + '\n', 'utf8');
  renderTaskCards(p, tasks);
}

function renderChat(dir, events) {
  const p = factoryPaths(dir);
  const lines = ['# Чат прогона', '', '> Рендер `journal.jsonl` (append-only). Править вручную нельзя.', ''];
  for (const e of events) {
    const d = e.data || {};
    const role = (e.actor && e.actor.role) || '—';
    const t = e.ts.replace('T', ' ').slice(0, 19);
    let body = null;
    switch (e.type) {
      case 'run.start': body = `прогон ${d.agent}/${d.model}${d.brief ? `, ТЗ ${d.brief}` : ''}`; break;
      case 'plan.cut': body = `нарезка: ${(d.tasks || []).map(x => x.id).join(', ')}`; break;
      case 'plan.brief': body = `бриф ${d.id}: ${(d.goal || '').slice(0, 80)} (шагов: ${(d.steps || []).length})`; break;
      case 'task.status': body = `задача ${d.id}: ${d.from ?? '—'} -> ${d.to}${d.why ? ` (${d.why})` : ''}`; break;
      case 'microtask.status': body = `микротаск ${d.id}${d.parent ? ` [${d.parent}]` : ''}: ${d.from ?? '—'} -> ${d.to}${d.why ? ` (${d.why})` : ''}`; break;
      case 'role.switch': body = `роль: ${d.from ?? '—'} -> ${d.to}, инициатор ${d.initiator}${d.why ? ` (${d.why})` : ''}`; break;
      case 'note': body = d.text; break;
      case 'verify.run': body = `проверка \`${d.cmd}\` -> ${d.code}`; break;
      case 'verdict': body = `вердикт ${d.result}${d.task ? ` по ${d.task}` : ''}`; break;
      case 'error': body = `ошибка (${d.kind}): ${String(d.text || '').slice(0, 200)}`; break;
      case 'escalation': body = `эскалация (${d.kind}): ${String(d.text || '').slice(0, 200)}`; break;
      case 'context.event': body = `контекст: ${d.event}${d.peak ? `, пик ${d.peak}` : ''}`; break;
      case 'run.end': body = `финиш: ${d.status}`; break;
      default:
        body = e.type.startsWith('armory.')
          ? `${e.type}${d.task ? ` [${d.task}]` : ''}${d.summary ? `: ${d.summary}` : ''}`
          : e.type;
    }
    lines.push(`**${t} · ${role}** — ${body}`);
    lines.push('');
  }
  fs.writeFileSync(p.chat, lines.join('\n'), 'utf8');
}

// ---------- check ----------

function cmdCheck(args) {
  const dir = findRunDir(args);
  const ev = readJournal(factoryPaths(dir).journal);
  const problems = [];
  let prev = 'genesis';
  ev.forEach((e, i) => {
    if (e.seq !== i + 1) problems.push(`seq ${e.seq} на позиции ${i + 1}`);
    if (e.prev !== prev) problems.push(`seq ${e.seq}: prev=${e.prev} ожидался ${prev}`);
    const want = hashEvent(e);
    if (want !== e.hash) problems.push(`seq ${e.seq}: хеш не сходится (история правилась)`);
    prev = e.hash;
  });
  console.log(`check: событий ${ev.length}, проблем ${problems.length}`);
  for (const p of problems) console.log('  ! ' + p);
  process.exit(problems.length ? 1 : 0);
}

// ---------- main ----------

const argv = process.argv.slice(2);
const cmd = argv[0];
const args = parseArgs(argv.slice(1));
const table = {
  init: cmdInit, start: cmdStart, end: cmdEnd, plan: cmdPlan, brief: cmdBrief, 'plan-brief': cmdBrief, task: cmdTask,
  role: cmdRole, note: cmdNote, verify: cmdVerify, verdict: cmdVerdict,
  error: cmdError, escalation: cmdEscalation, escalations: cmdEscalations, context: cmdContext,
  'armory-event': cmdArmoryEvent, check: cmdCheck,
  board: a => { const d = findRunDir(a); renderBoard(d, readJournal(factoryPaths(d).journal)); console.log('board.md обновлён'); },
  chat: a => { const d = findRunDir(a); renderChat(d, readJournal(factoryPaths(d).journal)); console.log('chat.md обновлён'); },
};
if (!cmd || !table[cmd]) {
  console.error('команды: ' + Object.keys(table).join(', '));
  process.exit(2);
}
table[cmd](args);
