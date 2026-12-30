#!/usr/bin/env node
/**
 * Самоприёмка прогона (lite): поднимает свою же дверь `npm run lite`,
 * пробует статику и data.json, сносит сервер и выходит 0/1.
 *
 * Самодостаточна: не ссылается на инструменты стенда, живёт внутри прогона.
 * Запуск из корня прогона:  npm run verify
 */
import net from 'node:net';
import { spawn } from 'node:child_process';
import process from 'node:process';

const win = process.platform === 'win32';
const CANDIDATE_PORTS = [5191, 5192, 5193, 5194];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function portInUse(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(true));
    s.once('listening', () => s.close(() => resolve(false)));
    s.listen(port, '127.0.0.1');
  });
}

async function pickPort() {
  for (const p of CANDIDATE_PORTS) {
    if (!(await portInUse(p))) return p;
  }
  return null;
}

function get(url) {
  return new Promise((resolve, reject) => {
    const req = net.connect(url.split(':')[2], '127.0.0.1', () => {
      req.end();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    setTimeout(() => { req.destroy(); resolve(false); }, 1500);
  });
}

async function waitForServer(port, tries = 40) {
  for (let i = 0; i < tries; i++) {
    if (await get(`http://127.0.0.1:${port}`)) return true;
    await sleep(250);
  }
  return false;
}

async function httpGet(port, path) {
  return new Promise((resolve) => {
    const req = net.connect(port, '127.0.0.1', () => {
      req.write(`GET ${path} HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n`);
      let data = '';
      req.setEncoding('utf8');
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        const body = data.split('\r\n\r\n').slice(1).join('\r\n\r\n');
        const statusLine = data.split('\r\n')[0] || '';
        resolve({ status: parseInt(statusLine.split(' ')[1] || '0', 10), body });
      });
      req.on('error', () => resolve({ status: 0, body: '' }));
    });
    req.on('error', () => resolve({ status: 0, body: '' }));
    setTimeout(() => req.destroy(), 3000);
  });
}

function killTree(child) {
  try {
    if (win && child.pid) {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else if (child.pid) {
      process.kill(-child.pid, 'SIGTERM');
    }
  } catch { /* уже мёртв */ }
}

const port = await pickPort();
if (!port) {
  console.error('verify: все кандидатные порты заняты');
  process.exit(1);
}

console.log(`verify: поднимаю дверь прогона node scripts/lite-door.mjs на порту ${port}`);
const lite = spawn(process.execPath, ['scripts/lite-door.mjs', '--port', String(port)], {
  cwd: process.cwd(),
  stdio: 'ignore',
});

let code = 0;
let msg = '';
try {
  if (!(await waitForServer(port))) {
    msg = 'verify: сервер lite не поднялся за таймаут';
    code = 1;
  } else {
    const index = await httpGet(port, '/');
    if (index.status !== 200) {
      msg = `verify: / -> ${index.status} (ожидан 200)`;
      code = 1;
    } else if (!/<title/i.test(index.body) && !/<div/i.test(index.body) && !/<script/i.test(index.body)) {
      msg = 'verify: / не содержит HTML-разметки';
      code = 1;
    } else {
      console.log(`verify: / -> 200 (${index.body.length} bytes, HTML)`);
      const data = await httpGet(port, '/data.json');
      if (data.status !== 200) {
        msg = `verify: /data.json -> ${data.status} (ожидан 200)`;
        code = 1;
      } else {
        let json;
        try { json = JSON.parse(data.body); } catch {
          msg = 'verify: /data.json — невалидный JSON';
          code = 1;
        }
        if (code === 0 && (!Array.isArray(json.nodes) || json.nodes.length === 0)) {
          msg = 'verify: /data.json — нет массива nodes';
          code = 1;
        }
        if (code === 0) {
          console.log(`verify: /data.json -> 200 (${json.nodes.length} узлов, валидный JSON)`);
          console.log('verify: OK — lite самодостаточен, статика + data.json отдаются');
        } else if (!msg) {
          msg = 'verify: /data.json — проверка не пройдена';
          code = 1;
        }
      }
    }
  }
} catch (e) {
  msg = `verify: ошибка ${e?.message || e}`;
  code = 1;
}
if (msg) console.error(msg);
killTree(lite);
await sleep(400);
process.exit(code);
