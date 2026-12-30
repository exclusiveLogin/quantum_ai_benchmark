#!/usr/bin/env node
/** factory-log.mjs — журнал прогона (единственный писатель .factory/). */
import fs from 'fs';
import path from 'path';

const JOURNAL_PATH = '.factory/journal.jsonl';

function appendEvent(event) {
  const dir = path.dirname(JOURNAL_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const line = JSON.stringify({ ...event, ts: new Date().toISOString() }) + '\n';
  fs.appendFileSync(JOURNAL_PATH, line);
}

function readEvents() {
  if (!fs.existsSync(JOURNAL_PATH)) return [];
  return fs.readFileSync(JOURNAL_PATH, 'utf8')
    .trim().split('\n')
    .filter(l => l.trim())
    .map(l => JSON.parse(l));
}

/** Проверить целостность цепочки журнала: plan → doing → done для каждой задачи. */
function checkChain() {
  const events = readEvents();
  const tasks = {};
  const broken = [];

  for (const e of events) {
    if (e.taskId) {
      if (!tasks[e.taskId]) tasks[e.taskId] = { plan: false, doing: false, done: false };
      if (e.type === 'plan') tasks[e.taskId].plan = true;
      if (e.type === 'task' && e.status === 'in_progress') tasks[e.taskId].doing = true;
      if (e.type === 'task' && e.status === 'complete') tasks[e.taskId].done = true;
    }
  }

  for (const [tid, state] of Object.entries(tasks)) {
    if (state.doing && !state.plan) broken.push(`task ${tid}: doing без plan`);
    if (state.done && !state.plan) broken.push(`task ${tid}: done без plan`);
  }

  if (broken.length > 0) {
    console.error('factory-log check: ПОРВАНА ЦЕПОЧКА:');
    broken.forEach(b => console.error('  - ' + b));
    process.exit(1);
  }
  console.log(`factory-log check: OK (${events.length} событий, ${Object.keys(tasks).length} задач)`);
}

function parseTaskArg(text) {
  if (!text) return null;
  const parts = text.split('|');
  return { id: parts[0]?.trim() || '', title: parts[1]?.trim() || '', scope: parts[2]?.trim() || '', dod: parts[3]?.trim() || '' };
}

function findTaskArg() {
  const idx = process.argv.indexOf('--task');
  if (idx > 0 && process.argv[idx + 1]) return parseTaskArg(process.argv[idx + 1]);
  // Поддержка --task="id|title|..."
  const eq = process.argv.find(a => a.startsWith('--task='));
  if (eq) return parseTaskArg(eq.slice(7));
  return null;
}

const cmd = process.argv[2];

switch (cmd) {
  case 'plan': {
    const task = findTaskArg();
    if (task) {
      appendEvent({ type: 'plan', taskId: task.id, title: task.title, scope: task.scope, dod: task.dod, status: 'planned' });
    } else {
      const text = process.argv[3];
      if (text) appendEvent({ type: 'plan', content: text, status: 'planned' });
      else console.log('factory-log: plan [--task "id|title|scope|DoD"] | plan "brief"');
    }
    break;
  }
  case 'doing': {
    const task = findTaskArg();
    if (task) appendEvent({ type: 'task', taskId: task.id, status: 'in_progress' });
    else appendEvent({ type: 'task', status: 'in_progress' });
    break;
  }
  case 'done': {
    const task = findTaskArg();
    if (task) appendEvent({ type: 'task', taskId: task.id, status: 'complete' });
    else appendEvent({ type: 'task', status: 'complete' });
    break;
  }
  case 'check':
    checkChain();
    break;
  default: {
    const text = process.argv[2] === 'brief' ? process.argv[3] : process.argv[2];
    if (text) appendEvent({ type: 'brief', content: text });
    else console.log('factory-log: plan [--task "id|title|scope|DoD"] | doing [--task id] | done [--task id] | brief "text" | check');
  }
}