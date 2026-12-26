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

const cmd = process.argv[2];
switch (cmd) {
  case 'plan':   appendEvent({ type: 'plan', status: 'planned' }); break;
  case 'doing':  appendEvent({ type: 'task', status: 'in_progress' }); break;
  case 'done':   appendEvent({ type: 'task', status: 'complete' }); break;
  default: {
    const text = process.argv[3];
    if (text) appendEvent({ type: 'brief', content: text }); else console.log('factory-log: plan | doing | done | brief "<text>"');
  }
}
