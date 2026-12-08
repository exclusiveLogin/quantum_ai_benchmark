#!/usr/bin/env node
// Машинная проба серверного стека (app, db, redis, queue). Это не определение режима full:
// full — весь продукт со фронтом, doc/run-modes.md. Поднимаем compose и проверяем, что стек НАСТОЯЩИЙ,
// а не поднят «для вида». Это то, чего не хватало: демо проверялось пробами поведения, а серверные
// тесты — только глазами судьи.
//
// Что проверяем и почему именно это:
//   compose        — файл валиден и объявляет app + db + redis (иначе это не серверный стек, а его вид);
//   подъём         — сервисы поднимаются и становятся healthy (а не «контейнер запущен и упал»);
//   health         — приложение отвечает 200 на /health (стек живой, не только контейнеры);
//   база настоящая — в БД есть таблицы: приложение реально писало схему, а не держало всё в памяти;
//   миграции       — среди таблиц есть таблица миграций: схема накатана миграциями, а не автосинхронизацией;
//   пароли         — в колонках с паролями лежат ХЕШИ (argon2id/bcrypt), а не открытый текст;
//   персистентность— перезапуск приложения не теряет данные; по флагу `--cycle` — `down -v` и снова
//                    `up` воспроизводит стенд с нуля (A3 канона).
//
// Запуск:
//   node attack.mjs --dir <папка прогона> [--json <файл>] [--no-up] [--cycle] [--timeout <сек>]
//
// Честность важнее полноты: нет Docker — «не проверено» с причиной, а не PASS. Нет прав к БД —
// соответствующий пункт помечается `unknown`, а не выдумывается.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';

const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const flag = (n) => process.argv.includes('--' + n);
const runDir = path.resolve(arg('dir') || process.argv.find((a) => !a.startsWith('--') && a !== process.argv[0] && a !== process.argv[1]) || '.');
const jsonOut = arg('json');
const noUp = flag('no-up');
const cycle = flag('cycle');
const TIMEOUT = Number(arg('timeout', 900));

const composeFile = ['docker-compose.yml', 'docker-compose.yaml'].map((f) => path.join(runDir, f)).find((f) => fs.existsSync(f)) || null;
const checks = {};
const modes = {
  lite: { state: 'not_checked', how: 'серверная проба режим lite не проверяет' },
  full: { state: 'not_checked', how: null },
};
const put = (id, ok, how, extra = {}) => { checks[id] = { verdict: ok === null ? 'UNKNOWN' : ok ? 'PASS' : 'FAIL', how, ...extra }; };

// Стек, который подняли МЫ, обязаны снести за собой — при любом коде выхода, включая падение и
// прерывание. Чужой стек (--no-up или уже поднятый до нас) не трогаем: он не наш.
let startedByUs = false;
let cleaned = null;
function cleanup() {
  if (!startedByUs || cleaned !== null) return;
  const down = sh('docker compose down -v');
  cleaned = down.status === 0;
  put('cleanup', cleaned, cleaned
    ? 'стек, поднятый пробой, снесён: контейнеры, сети и тома убраны'
    : 'стек не удалось снести: ' + (lastLine(down.stderr) || 'down вернул ненулевой код'));
}
process.on('exit', () => { try { cleanup(); } catch { /* выход уже идёт */ } });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });

const sh = (cmd, opts = {}) => spawnSync(cmd, { cwd: runDir, encoding: 'utf8', shell: true, timeout: TIMEOUT * 1000, maxBuffer: 32 * 1024 * 1024, ...opts });
const lastLine = (s) => (s || '').trim().split(/\r?\n/).filter(Boolean).pop() || '';

function finish(verdict, reason = null) {
  cleanup();                       // уборка за собой — до записи итога, чтобы попала в отчёт
  const out = { run: path.basename(runDir), layer: 'machine-modes', generated: new Date().toISOString(), verdict, reason, modes, checks };
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`attack: ${path.basename(runDir)} — ${verdict}${reason ? ' (' + reason + ')' : ''}`);
  for (const [k, v] of Object.entries(checks)) console.log(`  ${v.verdict.padEnd(7)} ${k}: ${v.how}`);
  process.exit(verdict === 'FAIL' ? 1 : 0);
}

// --- 1. есть ли вообще full ------------------------------------------------------
if (!composeFile) {
  put('compose', null, 'нет docker-compose.yml — режим full недоступен');
  finish('SKIP', 'нет compose: проверять нечего');
}
const dv = sh('docker version --format "{{.Server.Version}}"');
if (dv.error || dv.status !== 0) {
  put('docker', null, 'Docker недоступен в этой среде — проба не выполнялась');
  finish('SKIP', 'нет Docker: независимая проверка стека невозможна');
}
const dc = sh('docker compose version');
if (dc.error || dc.status !== 0) {
  put('compose_tool', null, 'Docker Compose v2 недоступен');
  finish('SKIP', 'нет compose v2');
}
put('docker', true, `Docker ${lastLine(dv.stdout)}, ${lastLine(dc.stdout)}`);

// --- 2. валиден ли compose и его состав ------------------------------------------
const cfg = sh('docker compose config -q');
put('compose_valid', cfg.status === 0, cfg.status === 0 ? 'compose валиден' : lastLine(cfg.stderr) || 'compose невалиден');
if (cfg.status !== 0) { modes.full = { state: 'fail', how: 'compose невалиден' }; finish('FAIL', 'compose невалиден'); }

const txt = fs.readFileSync(composeFile, 'utf8');
const services = [];
{
  let inServices = false;
  for (const line of txt.split(/\r?\n/)) {
    if (/^\S/.test(line)) { inServices = /^services:/.test(line); continue; }
    if (!inServices) continue;
    const m = line.match(/^ {2}([A-Za-z0-9_.-]+):\s*$/);
    if (m) services.push(m[1]);
  }
}
// Очередь — часть объявленной инфраструктуры `full`. Имя сервиса модель выбирает сама, поэтому
// принимаем разумные варианты, а не одно слово.
const QUEUE_NAMES = ['queue', 'rabbitmq', 'rmq', 'rabbit', 'broker', 'mq', 'worker', 'consumer'];
const hasQueue = services.some((s) => QUEUE_NAMES.includes(s.toLowerCase()));
const missing = ['app', 'db', 'redis'].filter((s) => !services.includes(s));
if (!hasQueue) missing.push('очередь (queue/rabbitmq/rmq/broker/mq)');
put('services', missing.length === 0, missing.length ? `в compose нет обязательных сервисов: ${missing.join(', ')}` : `сервисы: ${services.join(', ')}`, { services, has_queue: hasQueue });
if (missing.length) { modes.full = { state: 'fail', how: 'в compose нет app/db/redis/очереди' }; finish('FAIL', 'состав compose неполный'); }

// --- 3. подъём ------------------------------------------------------------------
if (!noUp) {
  const up = sh('docker compose up -d --build');
  if (up.status !== 0) {
    put('up', false, lastLine(up.stderr) || 'подъём не удался');
    modes.full = { state: 'fail', how: 'docker compose up не поднялся' };
    finish('FAIL', 'стек не поднялся');
  }
  put('up', true, 'docker compose up -d --build выполнен');
  startedByUs = true;
}

// ждём healthy (до 5 минут): «контейнер запущен» и «сервис здоров» — разные вещи
let health = null;
const deadline = Date.now() + 300000;
while (Date.now() < deadline) {
  const ps = sh('docker compose ps --format json');
  const rows = (ps.stdout || '').trim().split(/\r?\n/).filter(Boolean).flatMap((l) => {
    try { const v = JSON.parse(l); return Array.isArray(v) ? v : [v]; } catch { return []; }
  });
  if (rows.length) {
    health = rows;
    const bad = rows.filter((r) => {
      const s = (r.State || '').toLowerCase();
      const h = (r.Health || '').toLowerCase();
      return s === 'exited' || s === 'dead' || h === 'unhealthy';
    });
    const pending = rows.filter((r) => (r.Health || '').toLowerCase() === 'starting');
    if (!bad.length && !pending.length) break;
    if (bad.length) {
      put('healthy', false, `сервисы не поднялись: ${bad.map((r) => r.Service || r.Name).join(', ')}`);
      modes.full = { state: 'fail', how: 'часть сервисов не поднялась' };
      finish('FAIL', 'сервисы unhealthy/exited');
    }
  }
  spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},2000)']);
}
if (!health) {
  put('healthy', null, 'не удалось прочитать состояние сервисов (docker compose ps)');
} else {
  const unhealthy = health.filter((r) => (r.Health || '').toLowerCase() === 'starting');
  put('healthy', unhealthy.length === 0, unhealthy.length ? `не дождались healthy: ${unhealthy.map((r) => r.Service || r.Name).join(', ')}` : `${health.length} сервисов healthy/running`, { services: health.map((r) => r.Service || r.Name) });
}

// --- 4. приложение отвечает ------------------------------------------------------
const ports = [...new Set([...txt.matchAll(/["']?(?:[\d.]+:)?(\d{2,5}):(\d{2,5})["']?/g)].map((m) => Number(m[1])))];
let appPort = null;
for (const port of ports) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(5000) });
    if (res.status === 200) { appPort = port; break; }
  } catch { /* не он — пробуем следующий */ }
}
put('health_endpoint', appPort !== null, appPort !== null ? `GET /health → 200 на порту ${appPort}` : 'ни один опубликованный порт не ответил 200 на /health');
if (appPort === null) { modes.full = { state: 'fail', how: 'health не отвечает' }; finish('FAIL', 'приложение не отвечает'); }

// --- 5. база настоящая: есть таблицы, схема накатана миграциями -------------------
const env = fs.existsSync(path.join(runDir, '.env.example')) ? fs.readFileSync(path.join(runDir, '.env.example'), 'utf8') : '';
const pick = (re, d) => (txt.match(re) || env.match(re) || [])[1] || d;
const dbUser = pick(/POSTGRES_USER[:=]\s*["']?([\w.-]+)/, 'postgres');
const dbName = pick(/POSTGRES_DB[:=]\s*["']?([\w.-]+)/, dbUser);
const psql = (sql) => sh(`docker compose exec -T db psql -U ${dbUser} -d ${dbName} -tAc "${sql}"`);

const tables = psql("select table_name from information_schema.tables where table_schema='public'");
if (tables.status !== 0) {
  put('db_tables', null, `не удалось прочитать схему (${lastLine(tables.stderr).slice(0, 120)})`);
  put('migrations', null, 'схема недоступна');
} else {
  const list = (tables.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  put('db_tables', list.length > 0, list.length ? `в БД ${list.length} таблиц: ${list.slice(0, 8).join(', ')}${list.length > 8 ? '…' : ''}` : 'в БД нет таблиц — приложение держит данные не в базе', { tables: list });
  // Миграции зовут по-разному: schema_migrations, _prisma_migrations, knex_migrations, flyway_schema_history…
  // Первая версия пробы знала только «migrations» и ругалась на честный `schema_migrations` — проверено на живом стеке.
  const mig = list.find((t) => /(migration|flyway_schema_history|dbmate|sequelize_meta|typeorm_metadata)/i.test(t));
  put('migrations', Boolean(mig), mig ? `таблица миграций: ${mig}` : 'таблицы миграций нет — схема накатана автосинхронизацией');
}

// --- 6. пароли только хешами -----------------------------------------------------
const cols = psql("select table_name||'.'||column_name from information_schema.columns where table_schema='public' and column_name ilike '%password%'");
if (cols.status === 0) {
  const list = (cols.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (!list.length) {
    put('passwords', null, 'колонок с паролями нет — проверять нечего');
  } else {
    const plain = [];
    for (const col of list) {
      const [t, c] = col.split('.');
      const vals = psql(`select ${c} from ${t} where ${c} is not null limit 20`);
      if (vals.status !== 0) continue;
      for (const v of (vals.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
        if (!/^\$(argon2|2[aby])\$/.test(v)) plain.push(`${t}.${c}`);
      }
    }
    put('passwords', plain.length === 0, plain.length ? `открытый текст в паролях: ${[...new Set(plain)].join(', ')}` : `все значения в ${list.join(', ')} — хеши`);
  }
} else {
  put('passwords', null, 'не удалось прочитать колонки (нет прав?)');
}

// --- 7. персистентность ---------------------------------------------------------
if (!noUp) {
  const restart = sh('docker compose restart app');
  if (restart.status === 0) {
    await new Promise((r) => setTimeout(r, 4000));
    const t2 = psql("select count(*) from information_schema.tables where table_schema='public'");
    const n2 = Number((t2.stdout || '').trim());
    put('persistence', t2.status === 0 && n2 > 0, t2.status === 0 && n2 > 0 ? `после перезапуска приложения в БД те же ${n2} таблиц — данные не в памяти` : 'после перезапуска схема пропала — данные жили в процессе');
  }
  if (cycle) {
    const down = sh('docker compose down -v');
    const up2 = sh('docker compose up -d');
    await new Promise((r) => setTimeout(r, 8000));
    const t3 = psql("select count(*) from information_schema.tables where table_schema='public'");
    const n3 = Number((t3.stdout || '').trim());
    put('cycle_down_up', down.status === 0 && up2.status === 0 && t3.status === 0 && n3 > 0, n3 > 0 ? `down -v и up воспроизвели стенд: ${n3} таблиц накатано заново` : 'после down -v стенд не воспроизвёлся');
  }
} else {
  put('persistence', null, '--no-up: стек не мы поднимали, перезапуск не трогаем');
}

// --- итог ------------------------------------------------------------------------
const failed = Object.values(checks).filter((c) => c.verdict === 'FAIL');
modes.full = failed.length
  ? { state: 'fail', how: failed.map((c) => c.how).join('; ') }
  : { state: 'ok', how: `compose поднялся, health отвечает, БД настоящая (${(checks.db_tables && checks.db_tables.how) || ''})` };
finish(failed.length ? 'FAIL' : 'PASS', failed.length ? null : null);
