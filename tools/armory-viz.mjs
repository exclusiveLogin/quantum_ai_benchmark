/**
 * @fileoverview Визуализатор карты Armory (`armory graph serve`): read-only HTTP-сервер на `127.0.0.1`.
 *
 * Маршруты:
 *   GET /                 — страница `tools/armory-viz/index.html` (cytoscape + fcose с CDN);
 *   GET /api/graph        — узлы, рёбра и индекс Триады (`rootHash`, `coherenceState`, домены);
 *   GET /api/node/:id     — карточка узла: поля, входящие/исходящие рёбра, артефакт-источник, драфты, prune;
 *   GET /api/events       — SSE: событие `graph` при смене `rootHash` (страница перечитывает граф).
 *
 * Сервер ничего не пишет и не читает содержимое файлов кода: только артефакты `armory_spec/`.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  armoryPaths,
  isFile,
  listFeatures,
  readCanon,
  readJson,
  readJsonl,
  readTriad,
} from './armory-core.mjs';

const VIZ_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'armory-viz');

/**
 * Полезная нагрузка `/api/graph`: плоские узлы и рёбра для cytoscape + сводка индекса.
 *
 * @param {string} root корень проекта с `armory_spec/`
 */
export function buildGraphPayload(root) {
  const g = readTriad(root);
  const nodes = (g.nodes || []).map((n) => ({
    id: n.id,
    slice: n.slice,
    domain: n.domain || 'global',
    title: n.title || n.id,
    status: n.status || null,
  }));
  const known = new Set(nodes.map((n) => n.id));
  // Рёбра на узлы вне индекса (DOMAIN:/ANCHOR:) cytoscape не нарисует — отдаём только связные.
  const edges = (g.edges || [])
    .filter((e) => known.has(e.from) && known.has(e.to))
    .map((e) => ({ id: `${e.from}|${e.kind}|${e.to}`, source: e.from, target: e.to, kind: e.kind, origin: e.source || 'triad' }));
  return {
    rootHash: g.rootHash || null,
    coherenceState: g.coherenceState || null,
    updatedAt: g.updatedAt || null,
    stats: g.stats || {},
    domains: Object.keys(g.domains || {}).sort(),
    nodes,
    edges,
  };
}

/**
 * Карточка узла для боковой панели: всё, что известно о нём в `armory_spec/`.
 *
 * @param {string} root
 * @param {string} id идентификатор узла (`F-…`, `CANON-…`, `DOD-…`, `CODE:<path>`, задача)
 * @returns {object|null} `null` — узла нет в карте
 */
export function buildNodeCard(root, id) {
  const p = armoryPaths(root);
  const g = readTriad(root);
  const node = (g.nodes || []).find((n) => n.id === id);
  if (!node) return null;
  const edges = g.edges || [];
  const card = {
    node,
    outgoing: edges.filter((e) => e.from === id).map((e) => ({ to: e.to, kind: e.kind, source: e.source || 'triad' })),
    incoming: edges.filter((e) => e.to === id).map((e) => ({ from: e.from, kind: e.kind, source: e.source || 'triad' })),
    artifact: null,
    file: null,
    drafts: [],
    prune: [],
  };

  if (id.startsWith('CODE:')) {
    const rel = id.slice(5);
    const abs = path.join(root, rel);
    const exists = isFile(abs);
    card.file = { path: rel, exists, bytes: exists ? fs.statSync(abs).size : null };
    card.artifact = { owners: listFeatures(root).filter((f) => (f.codeRefs || []).some((c) => c.file === rel)).map((f) => f.id) };
  } else if (node.slice === 'canon') {
    card.artifact = readCanon(root).rules.find((r) => r.id === id) || null;
  } else if (id.startsWith('F-')) {
    card.artifact = listFeatures(root).find((f) => f.id === id) || null;
  } else if (id.startsWith('DOD-')) {
    card.artifact = (readJson(p.baselineIndex, { criteria: [] }).criteria || []).find((c) => c.id === id) || null;
  } else {
    card.artifact = readJson(path.join(p.tasksDir, id, 'meta.json'), null);
  }

  const key = id.startsWith('CODE:') ? id.slice(5) : id;
  for (const slice of ['design', 'features', 'tasks']) {
    for (const r of readJsonl(path.join(root, 'armory_spec', 'drafts', `${slice}.jsonl`))) {
      if (r.key === key || r.file === key || r.key === `dod:${id}` || r.key === `canon:${id}` || r.key === `feature:${id}`) {
        card.drafts.push({ slice, key: r.key, status: r.status, reason: r.reason || '', origin: r.origin || null });
      }
    }
  }
  card.prune = readJsonl(path.join(p.historyDir, 'prune.jsonl'))
    .filter((r) => r.target === id || r.target === key || String(r.target || '').includes(key))
    .slice(-10);
  return card;
}

/** Ответ JSON с запретом кэша (граф меняется под руками). */
function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

/**
 * HTTP-сервер визуализатора без `listen` (selftest слушает порт 0 сам).
 *
 * @param {string} root
 * @param {{ pollMs?: number }} [opts] период опроса `rootHash` для SSE
 * @returns {http.Server}
 */
export function createVizServer(root, { pollMs = 1000 } = {}) {
  const clients = new Set();
  let lastHash = readTriad(root).rootHash || null;
  const timer = setInterval(() => {
    if (!clients.size) return;
    const h = readTriad(root).rootHash || null;
    if (h === lastHash) return;
    lastHash = h;
    for (const c of clients) c.write(`event: graph\ndata: ${JSON.stringify({ rootHash: h })}\n\n`);
  }, pollMs);
  timer.unref();

  const server = http.createServer((req, res) => {
    if (req.method !== 'GET') { sendJson(res, 405, { error: 'read-only' }); return; }
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    try {
      if (url.pathname === '/' || url.pathname === '/index.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end(fs.readFileSync(path.join(VIZ_DIR, 'index.html')));
        return;
      }
      if (url.pathname === '/api/graph') { sendJson(res, 200, buildGraphPayload(root)); return; }
      if (url.pathname.startsWith('/api/node/')) {
        const id = decodeURIComponent(url.pathname.slice('/api/node/'.length));
        const card = buildNodeCard(root, id);
        if (!card) { sendJson(res, 404, { error: `узла ${id} нет в карте` }); return; }
        sendJson(res, 200, card);
        return;
      }
      if (url.pathname === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(`event: hello\ndata: ${JSON.stringify({ rootHash: lastHash })}\n\n`);
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      sendJson(res, 500, { error: String(err?.message || err) });
    }
  });
  server.on('close', () => {
    clearInterval(timer);
    for (const c of clients) c.end();
  });
  return server;
}

/** Открыть URL в браузере по умолчанию (без ожидания процесса). */
function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32'
    ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
}

/**
 * Поднять визуализатор и держать процесс до Ctrl-C.
 *
 * @param {string} root
 * @param {{ port?: number, open?: boolean }} opts
 */
export function serveGraph(root, { port = 7420, open = false } = {}) {
  const server = createVizServer(root);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${server.address().port}/`;
      console.log(`graph serve: ${url} (read-only, Ctrl-C — стоп)`);
      if (open) openBrowser(url);
      const stop = () => server.close(() => resolve());
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
  });
}
