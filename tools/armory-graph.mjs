/**
 * @fileoverview Ментальная карта Триады, Canon, Discovery, Grounding, Impact, Coherence и RSI/codemode.
 *
 * Универсальный слой графа работает над `armory_spec/` и `.armory/` без привязки к домену QNC.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  ARMORY_SCHEMA_VERSION,
  CanonFile,
  CanonRule,
  CodeAnchorRef,
  ToolRegistryEntry,
  TriadDomainShard,
  TriadGraph,
  checkArmory,
} from '../schema/armory.mjs';
import {
  armoryPaths,
  computeCanonCascade,
  ensureArmoryLayout,
  formatArmoryXml,
  isDir,
  isFile,
  listActiveTasks,
  matchScope,
  normPath,
  nowIso,
  readArmoryConfig,
  readCanon,
  readJson,
  readSession,
  readTaskMeta,
  readTriad,
  resolveArmoryRoot,
  resolveSessionId,
  sha256Text,
  syncCanonHashes,
  syncFactoryEvent,
  writeJson,
  writeTaskMeta,
} from './armory-core.mjs';

function die(msg, code = 2) {
  console.error('armory-graph: ' + msg);
  process.exit(code);
}

/** Сбор реальных файлов кода в проекте (с исключением служебных и чужих директорий). */
function walkCodeFiles(root, rel = '', depth = 0) {
  if (depth > 6) return [];
  const abs = path.join(root, rel);
  let entries = [];
  try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return []; }
  const skip = new Set([
    'node_modules', '.git', '.armory', 'armory_spec', 'dist', 'build',
    '.verify', '.factory', 'reports', 'runs', 'audit', '.cursor', '.agents', '.claude',
  ]);
  let out = [];
  for (const e of entries) {
    if (skip.has(e.name) || e.name.startsWith('.')) continue;
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out = out.concat(walkCodeFiles(root, childRel, depth + 1));
    else if (/\.(m?js|cjs|ts|tsx|jsx|py|go|rs|css|html|json)$/i.test(e.name)) out.push(normPath(childRel));
  }
  return out;
}

/** Парсинг локальных импортов файла для SLAM-исследования окружения orphan-модуля. */
function parseLocalImports(root, relFile) {
  const abs = path.join(root, relFile);
  if (!isFile(abs)) return [];
  const text = fs.readFileSync(abs, 'utf8');
  const out = [];
  const rx = /(?:import\s+[\s\S]*?\s+from\s+['"](\.[^'"]+)['"]|require\(\s*['"](\.[^'"]+)['"]\s*\))/g;
  let m;
  while ((m = rx.exec(text)) !== null) {
    const spec = m[1] || m[2];
    if (!spec) continue;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(normPath(relFile)), spec));
    const candidates = [base, `${base}.mjs`, `${base}.js`, `${base}.ts`, `${base}.tsx`, `${base}/index.mjs`, `${base}/index.js`, `${base}/index.ts`];
    const resolved = candidates.find((c) => isFile(path.join(root, c))) || base;
    out.push(normPath(resolved));
  }
  return [...new Set(out)];
}

/** Извлечение символа объявления из строки кода (для `idom entry` якорей и `heal`). */
function detectDeclOnLine(lineText) {
  const s = String(lineText || '').trim();
  let m = s.match(/^(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/);
  if (m) return { level: 'class', symbol: m[1], sig: s };
  m = s.match(/^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)\s*(\([^)]*\))?/);
  if (m) return { level: 'function', symbol: m[1], sig: `${m[1]}${m[2] || '()'}` };
  m = s.match(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/);
  if (m) return { level: 'function', symbol: m[1], sig: `${m[1]}${m[2]}` };
  m = s.match(/^(?:async\s+)?([A-Za-z_$][\w$]*)\s*(\([^)]*\))\s*\{/);
  if (m && !['if', 'for', 'while', 'switch', 'catch', 'constructor'].includes(m[1])) {
    return { level: 'function', symbol: m[1], sig: `${m[1]}${m[2]}` };
  }
  m = s.match(/^(?:async\s+)?def\s+([A-Za-z_][\w]*)\s*(\([^)]*\))?/);
  if (m) return { level: 'function', symbol: m[1], sig: `${m[1]}${m[2] || '()'}` };
  m = s.match(/^class\s+([A-Za-z_][\w]*)/);
  if (m) return { level: 'class', symbol: m[1], sig: s };
  m = s.match(/^(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][\w]*)\s*(\([^)]*\))?/);
  if (m) return { level: 'function', symbol: m[1], sig: `${m[1]}${m[2] || '()'}` };
  m = s.match(/^func\s+(?:\([^)]+\)\s*)?([A-Za-z_][\w]*)\s*(\([^)]*\))?/);
  if (m) return { level: 'function', symbol: m[1], sig: `${m[1]}${m[2] || '()'}` };
  return null;
}

/**
 * Извлечение каскадных кодовых якорей `idom entry` (`@scope`, `@feature`, `@dod`, `@extern`).
 * Якоря НЕ дублируются на каждый метод:
 *   - `index.*` директории передаёт `@scope` и родительскую `@feature` соседним файлам каталога;
 *   - модульный якорь передаёт `@scope` и `@feature` классам и функциям внутри файла;
 *   - классовый якорь передаёт `@scope` и уточнённую `@feature` методам;
 *   - функция/метод вешает точечный `@dod` / `@extern`.
 */
export function extractCodeAnchors(root, codeFiles = walkCodeFiles(root)) {
  const fileImports = new Map();
  const rawPerFile = [];

  for (const rel of codeFiles) {
    const abs = path.join(root, rel);
    if (!isFile(abs)) continue;
    const text = fs.readFileSync(abs, 'utf8');
    const imports = parseLocalImports(root, rel);
    fileImports.set(rel, imports);
    const lines = text.split(/\r?\n/);

    let pendingTags = null;
    let sawDecl = false;
    let fileScope = null;
    let fileFeature = null;
    let moduleAnchorId = null;
    let curClass = null;
    let braceDepth = 0;
    const fileAnchors = [];

    const parseTagsFromLine = (line) => {
      if (!/^(?:\/\/|\/\*+|\*|#)\s*@(?:scope|feature|dod|extern)\b/.test(line)) return null;
      const mScope = line.match(/@scope\s+([A-Za-z0-9_./-]+)/);
      const mFeat = line.match(/@feature\s+([A-Za-z0-9_.-]+)/);
      const mDod = [...line.matchAll(/@dod\s+([A-Za-z0-9_.,-]+)/g)].flatMap((x) => x[1].split(',')).map((x) => x.trim()).filter(Boolean);
      const mExt = [...line.matchAll(/@extern\s+([A-Za-z0-9_.,/-]+)/g)].flatMap((x) => x[1].split(',')).map((x) => x.trim()).filter(Boolean);
      if (!mScope && !mFeat && !mDod.length && !mExt.length) return null;
      return {
        scope: mScope ? mScope[1] : null,
        feature: mFeat ? mFeat[1] : null,
        dod: mDod,
        extern: mExt,
      };
    };

    const mergeTag = (acc, t) => ({
      scope: t.scope || acc?.scope || null,
      feature: t.feature || acc?.feature || null,
      dod: [...new Set([...(acc?.dod || []), ...t.dod])],
      extern: [...new Set([...(acc?.extern || []), ...t.extern])],
    });

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      const isComment = trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('#');

      if (isComment) {
        const parsed = parseTagsFromLine(trimmed);
        if (parsed) pendingTags = mergeTag(pendingTags, parsed);
      }

      const decl = !isComment ? detectDeclOnLine(line) : null;
      if (pendingTags && !sawDecl && !decl && trimmed !== '' && !isComment) {
        // Тег в шапке файла до импортов/кода — модульный `idom entry`!
        const id = `ANCHOR:${rel}#module`;
        fileScope = pendingTags.scope || fileScope;
        fileFeature = pendingTags.feature || fileFeature;
        moduleAnchorId = id;
        fileAnchors.push({
          id,
          file: rel,
          line: i + 1,
          level: 'module',
          symbol: path.posix.basename(rel),
          scope: fileScope,
          feature: fileFeature,
          dod: pendingTags.dod,
          extern: pendingTags.extern,
          parentAnchor: null,
          sigHash: sha256Text(`module:${rel}`),
          ctxHash: sha256Text(`imports:${imports.join(',')}`),
        });
        pendingTags = null;
      }

      if (decl) {
        sawDecl = true;
        if (decl.level === 'class') {
          const id = `ANCHOR:${rel}#${decl.symbol}`;
          const effScope = pendingTags?.scope || fileScope;
          const effFeat = pendingTags?.feature || fileFeature;
          if (pendingTags || fileScope || fileFeature) {
            fileAnchors.push({
              id,
              file: rel,
              line: i + 1,
              level: 'class',
              symbol: decl.symbol,
              scope: effScope,
              feature: effFeat,
              dod: pendingTags?.dod || [],
              extern: pendingTags?.extern || [],
              parentAnchor: moduleAnchorId,
              sigHash: sha256Text(`class:${decl.sig}`),
              ctxHash: sha256Text(`file:${rel}|imports:${imports.join(',')}`),
            });
            curClass = { id, scope: effScope, feature: effFeat, enterDepth: braceDepth };
          }
          pendingTags = null;
        } else if (decl.level === 'function') {
          const inClass = curClass && braceDepth > curClass.enterDepth;
          const parent = inClass ? curClass : { id: moduleAnchorId, scope: fileScope, feature: fileFeature };
          const effScope = pendingTags?.scope || parent.scope || null;
          const effFeat = pendingTags?.feature || parent.feature || null;
          const hasOwnOrInherited = Boolean(pendingTags || effScope || effFeat);
          if (hasOwnOrInherited && (pendingTags || inClass || moduleAnchorId)) {
            const sym = inClass && curClass.id ? `${curClass.id.split('#')[1]}.${decl.symbol}` : decl.symbol;
            fileAnchors.push({
              id: `ANCHOR:${rel}#${sym}`,
              file: rel,
              line: i + 1,
              level: 'function',
              symbol: sym,
              scope: effScope,
              feature: effFeat,
              dod: pendingTags?.dod || [],
              extern: pendingTags?.extern || [],
              parentAnchor: parent.id || null,
              sigHash: sha256Text(`fn:${decl.sig}`),
              ctxHash: sha256Text(`parent:${parent.id || rel}|imports:${imports.join(',')}`),
            });
          }
          pendingTags = null;
        }
      }

      const opens = (line.match(/\{/g) || []).length;
      const closes = (line.match(/\}/g) || []).length;
      braceDepth = Math.max(0, braceDepth + opens - closes);
      if (curClass && braceDepth <= curClass.enterDepth) curClass = null;
    }

    // Если в конце файла остался не привязанный к объявлению тег (например, файл только с комментарием-якорем)
    if (pendingTags) {
      const id = `ANCHOR:${rel}#module`;
      fileScope = pendingTags.scope || fileScope;
      fileFeature = pendingTags.feature || fileFeature;
      fileAnchors.push({
        id,
        file: rel,
        line: 1,
        level: 'module',
        symbol: path.posix.basename(rel),
        scope: fileScope,
        feature: fileFeature,
        dod: pendingTags.dod,
        extern: pendingTags.extern,
        parentAnchor: null,
        sigHash: sha256Text(`module:${rel}`),
        ctxHash: sha256Text(`imports:${imports.join(',')}`),
      });
    }

    rawPerFile.push({ file: rel, anchors: fileAnchors, imports });
  }

  // Наследование `idom entry` между файлами директории (от `index.*` / `__init__.py` / `mod.rs` вниз на файлы каталога).
  const dirEntry = new Map();
  for (const item of rawPerFile) {
    const base = path.posix.basename(item.file);
    if (/^(index|mod|__init__)\./i.test(base)) {
      const mod = item.anchors.find((a) => a.level === 'module' && (a.scope || a.feature)) || item.anchors.find((a) => a.scope || a.feature);
      if (mod) dirEntry.set(path.posix.dirname(item.file), mod);
    }
  }

  const allAnchors = [];
  for (const item of rawPerFile) {
    // Ищем ближайшего предка среди директорий (от самой глубокой вверх).
    let dir = path.posix.dirname(item.file);
    let inheritedMod = null;
    while (dir && dir !== '.') {
      if (dirEntry.has(dir)) {
        const cand = dirEntry.get(dir);
        if (cand.file !== item.file) { inheritedMod = cand; break; }
      }
      const next = path.posix.dirname(dir);
      if (next === dir) break;
      dir = next;
    }

    if (inheritedMod) {
      if (!item.anchors.length) {
        // Неразмеченный сосед внутри домена наследует idom-вход каталога без дублирования комментариев!
        allAnchors.push({
          id: `ANCHOR:${item.file}#module`,
          file: item.file,
          line: 1,
          level: 'module',
          symbol: path.posix.basename(item.file),
          scope: inheritedMod.scope,
          feature: inheritedMod.feature,
          dod: [],
          extern: [],
          parentAnchor: inheritedMod.id,
          sigHash: sha256Text(`module:${item.file}`),
          ctxHash: sha256Text(`dir_idom:${inheritedMod.id}|imports:${item.imports.join(',')}`),
        });
      } else {
        for (const a of item.anchors) {
          allAnchors.push({
            ...a,
            scope: a.scope || inheritedMod.scope,
            feature: a.feature || inheritedMod.feature,
            parentAnchor: a.parentAnchor || inheritedMod.id,
          });
        }
      }
    } else {
      allAnchors.push(...item.anchors);
    }
  }

  return { anchors: allAnchors, fileImports };
}

/** Пересборка `armory_spec/graph/triad.json` и доменных шардов `armory_spec/graph/domains/<domain>.json`. */
export function syncTriadGraph(root) {
  const p = ensureArmoryLayout(root);
  const prev = readTriad(root);
  const canon = readCanon(root);
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const tasks = listActiveTasks(root);
  const codeFiles = walkCodeFiles(root);
  const { anchors } = extractCodeAnchors(root, codeFiles);

  const anchorsByFile = new Map();
  for (const a of anchors) {
    const arr = anchorsByFile.get(a.file) || [];
    arr.push(a);
    anchorsByFile.set(a.file, arr);
  }

  const nodes = [];
  const edges = [];
  const seenIds = new Set();
  const pushNode = (n) => {
    if (seenIds.has(n.id)) return;
    seenIds.add(n.id);
    nodes.push(n);
  };

  for (const r of canon.rules) {
    pushNode({
      id: r.id,
      slice: 'canon',
      title: r.title,
      status: r.probeRef || r.scope.includes('global') ? 'baseline' : 'debt',
      scope: r.scope,
      docs: r.docs,
      parentId: null,
      domain: r.scope.includes('global') ? 'global' : (r.scope[0]?.split('/')[1] || 'core'),
      anchor: null,
    });
  }

  for (const c of baseline.criteria || []) {
    pushNode({
      id: c.id,
      slice: 'features_dod',
      title: c.statement,
      status: c.probeRef || c.coverage === 'manual' ? 'baseline' : 'debt',
      scope: c.scope || [],
      docs: c.reviewScope || [],
      parentId: c.featureId,
      domain: c.featureId || 'core',
      anchor: null,
    });
  }

  for (const t of tasks) {
    pushNode({
      id: `TASK:${t.id}`,
      slice: 'tasks',
      title: t.title,
      status: t.paused ? 'debt' : (t.dodIds.length ? 'active' : 'orphan'),
      scope: t.scope,
      docs: [],
      parentId: null,
      domain: 'tasks',
      anchor: null,
    });
    for (const d of t.dodIds) {
      edges.push({ from: `TASK:${t.id}`, to: d, kind: 'implements' });
    }
  }

  const allScopes = [
    ...canon.rules.filter((r) => !r.scope.includes('global')).map((r) => ({ id: r.id, scope: r.scope })),
    ...(baseline.criteria || []).map((c) => ({ id: c.id, scope: c.scope || [] })),
    ...tasks.map((t) => ({ id: `TASK:${t.id}`, scope: t.scope })),
  ];

  for (const f of codeFiles) {
    const owners = allScopes.filter((o) => matchScope(f, o.scope));
    const fAnchors = anchorsByFile.get(f) || [];
    const primaryScope = fAnchors.find((a) => a.scope)?.scope || null;
    const nodeId = `CODE:${f}`;
    pushNode({
      id: nodeId,
      slice: 'code_scope',
      title: f,
      status: (owners.length || fAnchors.length) ? 'baseline' : 'orphan',
      scope: [f],
      docs: [],
      parentId: null,
      domain: primaryScope || 'unscoped',
      anchor: null,
    });
    for (const o of owners) {
      edges.push({ from: o.id, to: nodeId, kind: 'scope' });
    }
  }

  // Добавляем каскадные узлы кодовых якорей (`ANCHOR:...`) и связи `idom`, `verifies`, `extern`.
  for (const a of anchors) {
    const validAnchor = checkArmory(CodeAnchorRef, a, a.id);
    if (!validAnchor.ok) continue;
    const dom = a.scope || 'core';
    pushNode({
      id: a.id,
      slice: 'code_scope',
      title: `${a.symbol} (${a.level})`,
      status: (a.dod.length || a.feature) ? 'baseline' : 'active',
      scope: [a.file],
      docs: [],
      parentId: a.parentAnchor || `CODE:${a.file}`,
      domain: dom,
      anchor: validAnchor.data,
    });
    edges.push({ from: a.parentAnchor || `CODE:${a.file}`, to: a.id, kind: 'idom' });
    for (const d of a.dod) {
      edges.push({ from: a.id, to: d, kind: 'verifies' });
    }
    for (const ext of a.extern) {
      edges.push({ from: a.id, to: `DOMAIN:${ext}`, kind: 'extern' });
    }
  }

  // Сохраняем пользовательские рёбра (`grounds`, `depends_on`, `touches`), если оба конца ещё существуют.
  for (const e of prev.edges || []) {
    if (['grounds', 'depends_on', 'touches', 'verifies'].includes(e.kind) && seenIds.has(e.from) && seenIds.has(e.to)) {
      const dup = edges.some((x) => x.from === e.from && x.to === e.to && x.kind === e.kind);
      if (!dup) edges.push(e);
    }
  }

  // Шардирование по `@scope`-доменам (`armory_spec/graph/domains/<domain>.json`) + каскадный Merkle rootHash.
  const domainsDir = path.join(p.graphDir, 'domains');
  fs.mkdirSync(domainsDir, { recursive: true });
  const domainGroups = new Map();
  for (const n of nodes) {
    if (n.slice !== 'code_scope') continue;
    const dom = (n.domain || 'unscoped').replace(/[^a-zA-Z0-9._-]+/g, '_');
    const g = domainGroups.get(dom) || { nodes: [], edges: [] };
    g.nodes.push(n);
    domainGroups.set(dom, g);
  }
  for (const e of edges) {
    const fromNode = nodes.find((n) => n.id === e.from);
    const toNode = nodes.find((n) => n.id === e.to);
    const domRaw = (toNode?.domain && toNode.slice === 'code_scope' ? toNode.domain : null)
      || (fromNode?.domain && fromNode.slice === 'code_scope' ? fromNode.domain : null);
    if (!domRaw) continue;
    const dom = domRaw.replace(/[^a-zA-Z0-9._-]+/g, '_');
    const g = domainGroups.get(dom);
    if (g) g.edges.push(e);
  }

  const domainsIndex = {};
  const existingShardFiles = fs.existsSync(domainsDir) ? fs.readdirSync(domainsDir) : [];
  for (const oldFile of existingShardFiles) {
    const domName = oldFile.replace(/\.json$/i, '');
    if (!domainGroups.has(domName)) {
      try { fs.unlinkSync(path.join(domainsDir, oldFile)); } catch {}
    }
  }

  const now = nowIso();
  for (const [dom, g] of [...domainGroups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const shardRel = normPath(path.join('armory_spec', 'graph', 'domains', `${dom}.json`));
    const hash = sha256Text(JSON.stringify({
      domain: dom,
      nodes: g.nodes.map((n) => ({ id: n.id, status: n.status, parentId: n.parentId, anchor: n.anchor })),
      edges: g.edges,
    }));
    const shardDoc = {
      schemaVersion: ARMORY_SCHEMA_VERSION,
      domain: dom,
      updatedAt: now,
      hash,
      nodes: g.nodes,
      edges: g.edges,
    };
    const sv = checkArmory(TriadDomainShard, shardDoc, shardRel);
    if (!sv.ok) die(sv.issues.join('; '));
    writeJson(path.join(root, shardRel), sv.data);
    domainsIndex[dom] = {
      file: shardRel,
      hash,
      nodeCount: g.nodes.length,
      edgeCount: g.edges.length,
    };
  }

  const rootHash = sha256Text(JSON.stringify({
    domains: Object.entries(domainsIndex).map(([k, v]) => `${k}:${v.hash}`),
    canonCount: canon.rules.length,
    baselineCount: (baseline.criteria || []).length,
    taskCount: tasks.length,
  }));

  const graph = {
    schemaVersion: ARMORY_SCHEMA_VERSION,
    updatedAt: now,
    rootHash,
    domains: domainsIndex,
    nodes,
    edges,
  };
  const v = checkArmory(TriadGraph, graph, 'triad.json');
  if (!v.ok) die(v.issues.join('; '));
  writeJson(p.triadFile, v.data);
  return v.data;
}

// ---------- canon ----------

export function cmdCanon(args) {
  const sub = args._[0] || 'list';
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const doc = readCanon(root);

  if (sub === 'list') {
    const scopeFilter = args.scope && args.scope !== true ? normPath(args.scope) : null;
    const rows = scopeFilter
      ? doc.rules.filter((r) => r.scope.includes('global') || matchScope(scopeFilter, r.scope))
      : doc.rules;
    console.log(formatArmoryXml('canon', { count: rows.length, rootHash: doc.rootHash || '' },
      rows.map((r) => `- ${r.id} [${r.scope.join(', ')}]${r.hash ? ` #${r.hash}` : ''}: ${r.title}${r.docs.length ? ` (docs: ${r.docs.join(', ')})` : ''} — ${r.statement}`).join('\n') || '(пусто)'));
    return;
  }

  if (sub === 'rehash' || sub === 'sync') {
    const res = syncCanonHashes(root);
    syncTriadGraph(root);
    syncFactoryEvent(root, 'armory.canon', 'architect', null, { rootHash: res.rootHash, count: res.rules.length, summary: `canon rehash rootHash=${res.rootHash}` });
    console.log(`canon rehash: rootHash=${res.rootHash} (rules=${res.rules.length}, shards=${res.shards.length})`);
    return;
  }

  if (sub === 'add') {
    const id = String(args.id && args.id !== true ? args.id : '').trim();
    const title = String(args.title && args.title !== true ? args.title : id).trim();
    const statement = String(args.statement && args.statement !== true ? args.statement : '').trim();
    const scopes = [...(args.multi.scope || [])];
    if (args.scope && args.scope !== true) scopes.push(...String(args.scope).split(',').map((s) => s.trim()).filter(Boolean));
    if (!id || !statement || !scopes.length) die('canon add: нужны --id, --statement и --scope (<glob>|global)');

    const v = checkArmory(CanonRule, {
      id,
      title,
      statement,
      scope: scopes.map(normPath),
      docs: (args.multi.doc || []).map(normPath),
      protected: true,
      probeRef: args.probe && args.probe !== true ? normPath(args.probe) : null,
      hash: null,
    }, `canon:${id}`);
    if (!v.ok) die(v.issues.join('; '));

    // Опциональная запись в доменный шард (`--shard armory_spec/canon/auth/rules.json`) + каскадный пересчёт оглавления.
    const shardArg = args.shard && args.shard !== true ? normPath(String(args.shard)) : null;
    const targetFile = shardArg ? path.join(root, shardArg) : p.canonRules;
    const targetRaw = readJson(targetFile, { schemaVersion: ARMORY_SCHEMA_VERSION, rootHash: null, shards: [], rules: [] });
    const targetV = checkArmory(CanonFile, targetRaw, shardArg || 'canon/rules.json');
    const targetDoc = targetV.ok ? targetV.data : { schemaVersion: ARMORY_SCHEMA_VERSION, rootHash: null, shards: [], rules: [] };

    const idx = targetDoc.rules.findIndex((r) => r.id === id);
    if (idx >= 0) targetDoc.rules[idx] = v.data; else targetDoc.rules.push(v.data);
    writeJson(targetFile, targetDoc);
    const hashed = syncCanonHashes(root);
    syncTriadGraph(root);
    syncFactoryEvent(root, 'armory.canon', 'architect', null, { id, scope: v.data.scope, rootHash: hashed.rootHash, summary: `canon ${id} updated` });
    console.log(`canon add: ${id} (scope=${v.data.scope.join(',')}, rootHash=${hashed.rootHash})`);
    return;
  }

  die(`canon: неизвестная подкоманда ${sub}`);
}

// ---------- discover / ground / impact ----------

/** Сборка SLAM-контекста для orphan-файла (импорты, обратные импорты, затронутый Canon/@extern, ближайший домен). */
function buildOrphanSlamContext(root, relFile, codeFiles, fileImports, liveAnchors) {
  const canon = readCanon(root);
  const imports = fileImports.get(relFile) || parseLocalImports(root, relFile);
  const importedBy = [];
  for (const f of codeFiles) {
    if (f === relFile) continue;
    const imps = fileImports.get(f) || [];
    if (imps.includes(relFile)) importedBy.push(f);
  }
  const touchedCanon = canon.rules.filter((r) => !r.scope.includes('global') && matchScope(relFile, r.scope));
  const ownExterns = liveAnchors.filter((a) => a.file === relFile).flatMap((a) => a.extern || []);
  const neighborExterns = [...imports, ...importedBy].flatMap((nf) =>
    liveAnchors.filter((a) => a.file === nf).flatMap((a) => a.extern || []));
  const externs = [...new Set([...ownExterns, ...neighborExterns])];

  // Ищем ближайший домен по соседям импорта или якорям каталога.
  const neighborScopes = [...imports, ...importedBy]
    .flatMap((nf) => liveAnchors.filter((a) => a.file === nf).map((a) => a.scope))
    .filter(Boolean);
  const dirPart = path.posix.dirname(relFile).split('/').filter((x) => x && x !== 'src')[0] || 'core';
  const suggestedScope = neighborScopes[0] || dirPart;

  return {
    file: relFile,
    imports,
    importedBy,
    touchedCanon: touchedCanon.map((r) => r.id),
    externs,
    inProtectedZone: touchedCanon.length > 0 || externs.length > 0,
    suggestedScope,
  };
}

export function cmdDiscover(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const cfg = readArmoryConfig(root);
  const graph = syncTriadGraph(root);
  const canon = readCanon(root);
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const tasks = listActiveTasks(root);
  const codeFiles = walkCodeFiles(root);
  const { anchors: liveAnchors, fileImports } = extractCodeAnchors(root, codeFiles);

  const orphans = graph.nodes.filter((n) => n.slice === 'code_scope' && n.status === 'orphan').map((n) => n.title);
  const debtRules = canon.rules.filter((r) => !r.scope.includes('global') && !r.probeRef).map((r) => r.id);
  const debtDod = (baseline.criteria || []).filter((c) => c.coverage !== 'manual' && !c.probeRef).map((c) => c.id);
  const coldTasks = tasks.filter((t) => t.paused || t.dodIds.length === 0).map((t) => `${t.id}(${t.paused ? 'paused' : 'no-dod'})`);
  const domainCount = Object.keys(graph.domains || {}).length;

  const lines = [
    `nodes=${graph.nodes.length} edges=${graph.edges.length} domains=${domainCount} rootHash=${graph.rootHash || ''}`,
    `voids_orphan_files(${orphans.length}): ${orphans.slice(0, 12).join(', ') || 'нет'}`,
    `debt_canon_without_probe(${debtRules.length}): ${debtRules.join(', ') || 'нет'}`,
    `debt_baseline_dod_without_probe(${debtDod.length}): ${debtDod.join(', ') || 'нет'}`,
    `debt_tasks(${coldTasks.length}): ${coldTasks.join(', ') || 'нет'}`,
    `slam_default=${cfg.slamDefault || 'ask'}`,
  ];

  // Поэтапное SLAM-исследование orphan-файлов (`--investigate` или `--file <path> --investigate`).
  const targetFile = (args.multi.file && args.multi.file[0]) || (args.file && args.file !== true ? normPath(args.file) : null);
  const targets = targetFile ? [targetFile] : (args.investigate ? orphans.slice(0, 8) : []);
  if (targets.length && (args.investigate || targetFile)) {
    lines.push('--- SLAM investigate ---');
    for (const f of targets) {
      const ctx = buildOrphanSlamContext(root, f, codeFiles, fileImports, liveAnchors);
      const modeHint = ctx.inProtectedZone ? 'ONLY --investigate (в зоне Canon/@extern wild без HITL запрещён в strict)' : '--investigate или --wild';
      lines.push(
        `orphan=${f} | imports=[${ctx.imports.join(',') || '—'}] | imported_by=[${ctx.importedBy.join(',') || '—'}] | canon=[${ctx.touchedCanon.join(',') || 'нет'}] | extern=[${ctx.externs.join(',') || 'нет'}] | idom_hint="// @scope ${ctx.suggestedScope}" | slam=${modeHint}`,
      );
    }
  }

  console.log(formatArmoryXml('discover', { role: 'explorer', slam: cfg.slamDefault || 'ask' }, lines.join('\n')));
  return { orphans, debtRules, debtDod, coldTasks };
}

export function cmdGround(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const cfg = readArmoryConfig(root);
  const sid = resolveSessionId(args.session);
  const curSess = readSession(root, sid);
  const profile = curSess?.profile || cfg.defaultProfile || 'balanced';
  const fileRaw = (args.multi.file && args.multi.file[0]) || (args.file && args.file !== true ? args.file : null);
  const file = fileRaw ? normPath(fileRaw) : null;
  if (!file) die('ground: нужен --file <path>');

  const codeFiles = walkCodeFiles(root);
  const { anchors: liveAnchors, fileImports } = extractCodeAnchors(root, codeFiles);
  const slamCtx = buildOrphanSlamContext(root, file, codeFiles, fileImports, liveAnchors);

  // Определяем режим SLAM: investigate | wild (с учётом флагов и config.slamDefault).
  const reqWild = Boolean(args.wild || String(args.mode || '').toLowerCase() === 'wild');
  const reqInv = Boolean(args.investigate || String(args.mode || '').toLowerCase() === 'investigate');
  let slamMode = reqWild ? 'wild' : (reqInv ? 'investigate' : (cfg.slamDefault === 'wild' ? 'wild' : 'investigate'));
  const hitlApproved = Boolean(args['hitl-approve'] || args.hitlApprove);

  // Гейт на Canon и @extern: в strict режим wild в защищённой зоне без HITL запрещён!
  if (slamMode === 'wild' && slamCtx.inProtectedZone && !hitlApproved) {
    const why = `файл ${file} задевает Canon=[${slamCtx.touchedCanon.join(',') || '—'}] / @extern=[${slamCtx.externs.join(',') || '—'}]`;
    if (profile === 'strict') {
      die(`ground (SLAM gate): в профиле strict режим --wild запрещён без --hitl-approve --reason "..." (${why}). Выполни \`armory discover --file ${file} --investigate\` и приземли через --investigate.`);
    }
    console.error(`WARN (SLAM wild): ${why} — усыновлён с меткой origin="wild" (рекомендуется допроверить).`);
  }

  if (args.task && args.task !== true) {
    const taskId = String(args.task);
    const meta = readTaskMeta(root, taskId);
    if (!meta) die(`ground: задача ${taskId} не найдена`);
    const scope = [...new Set([...meta.scope, file])];
    writeTaskMeta(root, { ...meta, scope });
    syncTriadGraph(root);
    console.log(`ground (${slamMode}): ${file} привязан к задаче ${taskId}`);
    return;
  }

  // Либо приземление напрямую в Baseline (с указанием Feature, DoD и origin: investigated|wild).
  const dodRaw = (args.multi.dod && args.multi.dod[0]) || (args.dod && args.dod !== true ? args.dod : null);
  const dodId = dodRaw ? String(dodRaw) : null;
  const featRaw = (args.multi.feature && args.multi.feature[0]) || (args.feature && args.feature !== true ? args.feature : null);
  const featureId = featRaw ? String(featRaw) : 'GROUNDED';
  if (!dodId) die('ground: укажи --task <id> или --dod <DOD-ID> [--feature <F-ID>]');
  const origin = slamMode === 'wild' ? 'wild' : 'investigated';
  const baseline = readJson(p.baselineIndex, { schemaVersion: ARMORY_SCHEMA_VERSION, updatedAt: nowIso(), criteria: [] });
  const idx = baseline.criteria.findIndex((c) => c.id === dodId);
  if (idx >= 0) {
    baseline.criteria[idx].scope = [...new Set([...(baseline.criteria[idx].scope || []), file])];
    baseline.criteria[idx].origin = origin;
  } else {
    baseline.criteria.push({
      id: dodId,
      featureId,
      statement: String(args.statement && args.statement !== true ? args.statement : `Grounded ${file} (${origin})`),
      coverage: 'manual',
      reviewScope: [file],
      scope: [file],
      probeRef: null,
      shadowedBy: null,
      origin,
    });
  }
  baseline.updatedAt = nowIso();
  writeJson(p.baselineIndex, baseline);
  const graph = syncTriadGraph(root);
  if (!graph.edges.some((e) => e.from === dodId && e.to === `CODE:${file}` && e.kind === 'grounds')) {
    graph.edges.push({ from: dodId, to: `CODE:${file}`, kind: 'grounds' });
    writeJson(p.triadFile, graph);
  }
  syncFactoryEvent(root, 'armory.slam', curSess?.role || 'explorer', null, {
    file, dodId, origin, inProtectedZone: slamCtx.inProtectedZone, summary: `SLAM ground (${origin}): ${file} -> ${dodId}`,
  });
  console.log(`ground (${origin}): ${file} -> baseline ${dodId} (canon=[${slamCtx.touchedCanon.join(',') || 'нет'}], idom_hint="// @scope ${slamCtx.suggestedScope}")`);
}

/** Расчёт blast radius: какие Canon, Baseline DoD и активные таски задевает файл/задача. */
export function computeImpact(root, { files = [], taskId = null } = {}) {
  const p = armoryPaths(root);
  const canon = readCanon(root);
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const tasks = listActiveTasks(root);

  let targetFiles = [...files.map(normPath)];
  if (taskId) {
    const meta = readTaskMeta(root, taskId);
    if (meta) targetFiles = [...new Set([...targetFiles, ...meta.scope])];
  }

  const touchedCanon = canon.rules.filter(
    (r) => r.scope.includes('global') || targetFiles.some((f) => matchScope(f, r.scope)),
  );
  const touchedBaseline = (baseline.criteria || []).filter(
    (c) => targetFiles.some((f) => matchScope(f, c.scope || [])),
  );
  const touchedTasks = tasks.filter(
    (t) => t.id !== taskId && targetFiles.some((f) => matchScope(f, t.scope || [])),
  );
  return { targetFiles, touchedCanon, touchedBaseline, touchedTasks };
}

export function cmdImpact(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const files = [...(args.multi.file || [])];
  if (args.file && args.file !== true) files.push(args.file);
  const taskId = args.task && args.task !== true ? String(args.task) : null;
  if (!files.length && !taskId) die('impact: нужен --file <path> или --task <id>');

  const res = computeImpact(root, { files, taskId });
  const lines = [
    `target_scope: ${res.targetFiles.join(', ') || '—'}`,
    `canon_affected(${res.touchedCanon.length}): ${res.touchedCanon.map((r) => `${r.id}${r.scope.includes('global') ? '[global]' : ''}`).join(', ') || 'нет'}`,
    `baseline_dod_affected(${res.touchedBaseline.length}): ${res.touchedBaseline.map((c) => `${c.id}(${c.coverage})`).join(', ') || 'нет'}`,
    `active_tasks_overlap(${res.touchedTasks.length}): ${res.touchedTasks.map((t) => t.id).join(', ') || 'нет'}`,
  ];
  console.log(formatArmoryXml('impact', { task: taskId || '' }, lines.join('\n')));
}

// ---------- graph ----------

export function cmdGraph(args) {
  const sub = args._[0] || 'init';
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);

  if (sub === 'init') {
    const g = syncTriadGraph(root);
    console.log(`graph init: nodes=${g.nodes.length} edges=${g.edges.length}`);
    return;
  }

  if (sub === 'link') {
    const from = String(args.from && args.from !== true ? args.from : '').trim();
    const to = String(args.to && args.to !== true ? args.to : '').trim();
    const kind = String(args.kind && args.kind !== true ? args.kind : 'touches').trim();
    if (!from || !to) die('graph link: нужны --from и --to');
    const g = readTriad(root);
    g.edges.push({ from, to, kind });
    g.updatedAt = nowIso();
    writeJson(p.triadFile, g);
    console.log(`graph link: ${from} -[${kind}]-> ${to}`);
    return;
  }

  if (sub === 'export') {
    const g = syncTriadGraph(root);
    if (args.obsidian) {
      // Генерация Obsidian Canvas JSON (группировка по трём осям Триады + Canon).
      const cols = { canon: 0, features_dod: 360, tasks: 720, code_scope: 1080 };
      const yPos = { canon: 0, features_dod: 0, tasks: 0, code_scope: 0 };
      const canvasNodes = g.nodes.slice(0, 80).map((n) => {
        const x = cols[n.slice] ?? 0;
        const y = yPos[n.slice] ?? 0;
        yPos[n.slice] = y + 120;
        return {
          id: n.id.replace(/[^a-zA-Z0-9_-]/g, '_'),
          type: 'text',
          text: `[${n.slice} | ${n.status}]\n**${n.id}**\n${n.title}`,
          x,
          y,
          width: 300,
          height: 95,
        };
      });
      const outPath = path.join(p.graphDir, 'triad.canvas');
      writeJson(outPath, { nodes: canvasNodes, edges: [] });
      console.log(`graph export (obsidian): ${normPath(path.relative(root, outPath))} (nodes=${canvasNodes.length})`);
      return;
    }

    const lines = ['flowchart LR'];
    for (const n of g.nodes.slice(0, 60)) {
      const safe = n.id.replace(/[^a-zA-Z0-9_]/g, '_');
      lines.push(`  ${safe}["${n.id}: ${n.title.replace(/"/g, "'")} (${n.status})"]`);
    }
    for (const e of g.edges.slice(0, 100)) {
      const a = e.from.replace(/[^a-zA-Z0-9_]/g, '_');
      const b = e.to.replace(/[^a-zA-Z0-9_]/g, '_');
      lines.push(`  ${a} -->|${e.kind}| ${b}`);
    }
    const mmdPath = path.join(p.graphDir, 'triad.mmd');
    fs.writeFileSync(mmdPath, lines.join('\n') + '\n', 'utf8');
    console.log(lines.join('\n'));
    return;
  }

  die(`graph: неизвестная подкоманда ${sub}`);
}

// ---------- RSI / codemode ----------

export function cmdTool(args) {
  const sub = args._[0] || 'list';
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const sharedReg = readJson(p.codemodeRegistry, { schemaVersion: ARMORY_SCHEMA_VERSION, tools: [] });
  const localReg = readJson(p.rsiRegistry, { schemaVersion: ARMORY_SCHEMA_VERSION, tools: [] });

  if (sub === 'list') {
    const all = [...sharedReg.tools, ...localReg.tools];
    console.log(formatArmoryXml('rsi', { count: all.length },
      all.map((t) => `- ${t.id} [${t.visibility}/${t.platform}] script=${t.script} <-> artifact=${t.artifactRef}`).join('\n') || '(пусто)'));
    return;
  }

  if (sub === 'register') {
    const id = String(args.id && args.id !== true ? args.id : '').trim();
    const script = normPath(args.script && args.script !== true ? args.script : '');
    const artifactRef = String(args.artifact && args.artifact !== true ? args.artifact : '').trim();
    if (!id || !script || !artifactRef) die('tool register: нужны --id, --script и --artifact');

    const shared = Boolean(args.shared);
    const visibility = shared ? 'shared' : 'local';
    const platform = String(args.platform && args.platform !== true ? args.platform : 'any');

    // Защита кроссплатформенного тулинга: не перезаписывать скрипт другой платформы.
    const reg = shared ? sharedReg : localReg;
    const regFile = shared ? p.codemodeRegistry : p.rsiRegistry;
    const conflict = reg.tools.find((t) => t.id === id && t.platform !== platform && t.script === script);
    if (conflict) {
      die(`tool register: конфликт платформ (${conflict.platform} vs ${platform}) на одном пути ${script}; используй <name>.${platform}.mjs`);
    }

    const entry = checkArmory(ToolRegistryEntry, {
      id,
      script,
      artifactRef,
      visibility,
      platform,
      contract: String(args.contract && args.contract !== true ? args.contract : 'exit 0 = PASS, exit != 0 = FAIL'),
      createdByRole: String(args.role && args.role !== true ? args.role : 'proposer'),
      createdAt: nowIso(),
    }, `tool:${id}`);
    if (!entry.ok) die(entry.issues.join('; '));

    const idx = reg.tools.findIndex((t) => t.id === id && t.platform === platform);
    if (idx >= 0) reg.tools[idx] = entry.data; else reg.tools.push(entry.data);
    writeJson(regFile, reg);
    console.log(`tool register (${visibility}/${platform}): ${id} -> ${script}`);
    return;
  }

  if (sub === 'promote') {
    const id = String(args.id && args.id !== true ? args.id : (args._[1] || '')).trim();
    if (!id) die('tool promote: нужен --id <toolId>');
    const item = localReg.tools.find((t) => t.id === id);
    if (!item) die(`tool promote: локальный инструмент ${id} не найден в .armory/rsi/`);
    const absOld = path.isAbsolute(item.script) ? item.script : path.join(root, item.script);
    const baseName = path.basename(item.script);
    const absNew = path.join(p.codemodeDir, baseName);
    if (isFile(absOld) && absOld !== absNew) fs.copyFileSync(absOld, absNew);
    const promoted = { ...item, visibility: 'shared', script: normPath(path.relative(root, absNew)) };
    sharedReg.tools = [...sharedReg.tools.filter((t) => !(t.id === id && t.platform === item.platform)), promoted];
    localReg.tools = localReg.tools.filter((t) => !(t.id === id && t.platform === item.platform));
    writeJson(p.codemodeRegistry, sharedReg);
    writeJson(p.rsiRegistry, localReg);
    console.log(`tool promote: ${id} -> ${promoted.script} (shared)`);
    return;
  }

  if (sub === 'check') {
    const problems = [];
    for (const t of [...sharedReg.tools, ...localReg.tools]) {
      const abs = path.isAbsolute(t.script) ? t.script : path.join(root, t.script);
      if (!isFile(abs)) problems.push(`tool ${t.id}: отсутствует скрипт ${t.script}`);
    }
    if (problems.length) {
      console.log('COHERENCE:TOOL FAIL — ' + problems.join('; '));
      process.exit(1);
    }
    console.log(`tool check: ok (${sharedReg.tools.length} shared, ${localReg.tools.length} local)`);
    return;
  }

  die(`tool: неизвестная подкоманда ${sub}`);
}

// ---------- coherence & tree heal (S(u,v)) ----------

/** Сходство строк (Dice по биграммам) для расчёта Sim_name при самолечении дерева. */
function diceSimilarity(a, b) {
  const s1 = String(a || '').toLowerCase().trim();
  const s2 = String(b || '').toLowerCase().trim();
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return s1 === s2 ? 1 : 0;
  const bigrams = (s) => {
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) {
      const bg = s.slice(i, i + 2);
      m.set(bg, (m.get(bg) || 0) + 1);
    }
    return m;
  };
  const m1 = bigrams(s1);
  const m2 = bigrams(s2);
  let inter = 0;
  for (const [k, v] of m1.entries()) inter += Math.min(v, m2.get(k) || 0);
  return (2 * inter) / ((s1.length - 1) + (s2.length - 1));
}

/** Сбор всех объявлений (символов) в живых файлах как кандидатов для перепривязки в `heal`. */
function extractDeclCandidates(root, codeFiles, liveAnchors) {
  const anchorLines = new Set(liveAnchors.map((a) => `${a.file}:${a.line}`));
  const cands = [];
  for (const a of liveAnchors) {
    cands.push({
      id: a.id,
      file: a.file,
      level: a.level,
      symbol: a.symbol,
      scope: a.scope,
      feature: a.feature,
      parentAnchor: a.parentAnchor,
      sigHash: a.sigHash,
      ctxHash: a.ctxHash,
      fromAnchor: true,
    });
  }
  for (const rel of codeFiles) {
    const abs = path.join(root, rel);
    if (!isFile(abs)) continue;
    const text = fs.readFileSync(abs, 'utf8');
    const imports = parseLocalImports(root, rel);
    const lines = text.split(/\r?\n/);
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      const decl = detectDeclOnLine(line);
      if (!decl) continue;
      if (anchorLines.has(`${rel}:${li + 1}`)) continue;
      const candId = `DECL:${rel}#${decl.symbol}`;
      cands.push({
        id: candId,
        file: rel,
        level: decl.level,
        symbol: decl.symbol,
        scope: null,
        feature: null,
        parentAnchor: null,
        sigHash: sha256Text(`${decl.level === 'class' ? 'class' : 'fn'}:${decl.sig}`),
        ctxHash: sha256Text(`file:${rel}|imports:${imports.join(',')}`),
        fromAnchor: false,
      });
    }
  }
  return cands;
}

/** Расчёт сходства узлов S(u, v) = 0.45*Sim_name + 0.30*Sim_sig + 0.25*Sim_ctx. */
function scoreAnchorMatch(u, v) {
  const symU = u.symbol.includes('.') ? u.symbol.split('.').pop() : u.symbol;
  const symV = v.symbol.includes('.') ? v.symbol.split('.').pop() : v.symbol;
  const baseSim = diceSimilarity(symU, symV);
  const fileSim = diceSimilarity(path.posix.basename(u.file), path.posix.basename(v.file));
  const simName = (symU === symV)
    ? Math.max(0.88, 0.75 + 0.25 * fileSim)
    : (0.75 * baseSim + 0.25 * fileSim);

  const simSig = (u.sigHash && v.sigHash && u.sigHash === v.sigHash)
    ? 1.0
    : (u.level === v.level ? 0.45 : 0);

  let simCtx = 0;
  if (u.ctxHash && v.ctxHash && u.ctxHash === v.ctxHash) simCtx = 1.0;
  else if (u.scope && v.scope && u.scope === v.scope) simCtx = 0.85;
  else if (u.feature && v.feature && u.feature === v.feature) simCtx = 0.75;
  else if (path.posix.dirname(u.file) === path.posix.dirname(v.file)) simCtx = 0.55;

  const score = Number((0.45 * simName + 0.30 * simSig + 0.25 * simCtx).toFixed(3));
  return { score, simName, simSig, simCtx };
}

/** Диагностика и автолечение (`heal`) оторванных кодовых узлов в Триаде по наложению деревьев. */
function analyzeTriadHeal(root, prevTriad, codeFiles, liveAnchors) {
  const liveIds = new Set(liveAnchors.map((a) => a.id));
  const prevAnchorNodes = (prevTriad.nodes || []).filter((n) => n.slice === 'code_scope' && n.anchor && (n.anchor.dod?.length || n.anchor.feature || n.anchor.level !== 'module'));
  const prevIds = new Set(prevAnchorNodes.map((n) => n.id));
  const orphanedAnchors = prevAnchorNodes.filter((n) => !liveIds.has(n.id));
  if (!orphanedAnchors.length) return { reattached: [], ambiguous: [], missing: [] };

  const allCands = extractDeclCandidates(root, codeFiles, liveAnchors).filter((c) => !prevIds.has(c.id));
  const reattached = [];
  const ambiguous = [];
  const missing = [];

  for (const oldNode of orphanedAnchors) {
    const u = oldNode.anchor;
    const pool = allCands.filter((c) => c.level === u.level);
    const scored = pool
      .map((c) => ({ cand: c, ...scoreAnchorMatch(u, c) }))
      .sort((a, b) => b.score - a.score);

    const best = scored[0];
    const second = scored[1];
    if (best && best.score >= 0.80 && (!second || (best.score - second.score) >= 0.15)) {
      reattached.push({ oldNode, cand: best.cand, score: best.score });
    } else if (best && best.score >= 0.55) {
      ambiguous.push({ oldNode, candidates: scored.slice(0, 3) });
    } else {
      missing.push({ oldNode, bestScore: best ? best.score : 0 });
    }
  }
  return { reattached, ambiguous, missing };
}

export function cmdCoherence(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = armoryPaths(root);
  const issues = [];

  if (!isDir(p.spec)) issues.push('нет armory_spec/');
  let canon = readCanon(root);

  // 1. Проверка каскадного Merkle-оглавления Canon (`canon/rules.json` <-> шарды и файлы `.md` внутри `canon/`).
  const cascade = computeCanonCascade(root);
  if (canon.rootHash && canon.rootHash !== cascade.rootHash) {
    if (args.heal) {
      syncCanonHashes(root);
      canon = readCanon(root);
    } else {
      const drifted = cascade.allRules
        .filter((cr) => {
          const prev = canon.rules.find((r) => r.id === cr.id);
          return prev && prev.hash && prev.hash !== cr.hash;
        })
        .map((r) => r.id);
      issues.push(
        `canon rootHash mismatch (stored=${canon.rootHash} actual=${cascade.rootHash}${drifted.length ? `, drifted=[${drifted.join(',')}]` : ''}) — проверь несанкционированные правки в canon/ или запусти \`armory canon rehash\` / \`coherence --heal\``,
      );
    }
  }

  // 2. Проверка доменных шардов `armory_spec/graph/domains/*.json` и дерево-сшивка `heal` (`S(u,v)`).
  const prevTriad = readTriad(root);
  const codeFiles = walkCodeFiles(root);
  const { anchors: liveAnchors } = extractCodeAnchors(root, codeFiles);

  // Проверка хэшей шардов `domains/*.json` (если в triad.json уже зафиксированы домены).
  for (const [dom, ref] of Object.entries(prevTriad.domains || {})) {
    const absShard = path.join(root, ref.file);
    if (!isFile(absShard)) {
      if (!args.heal) issues.push(`triad shard missing: ${ref.file} (domain=${dom}) — запусти \`armory coherence --heal\``);
    } else {
      const shardDoc = readJson(absShard, null);
      if (!shardDoc || shardDoc.hash !== ref.hash) {
        if (!args.heal) issues.push(`triad shard hash mismatch: ${ref.file} (domain=${dom}) — запусти \`armory coherence --heal\``);
      }
    }
  }

  const healPlan = analyzeTriadHeal(root, prevTriad, codeFiles, liveAnchors);
  if (healPlan.ambiguous.length) {
    const details = healPlan.ambiguous.map((a) =>
      `${a.oldNode.id} -> кандидаты: ${a.candidates.map((c) => `${c.cand.id}(S=${c.score})`).join(', ')}`);
    if (args.heal) {
      console.log(formatArmoryXml('heal_hitl', { status: 'ambiguous', count: healPlan.ambiguous.length },
        `HITL STOP: неоднозначная привязка при самолечении дерева (${healPlan.ambiguous.length}):\n${details.join('\n')}`));
      process.exit(3);
    }
    issues.push(...details.map((d) => `triad ambiguous anchor (нужен HITL): ${d}`));
  }

  if (healPlan.missing.length) {
    for (const m of healPlan.missing) {
      issues.push(`triad missing anchor: ${m.oldNode.id} (best S=${m.bestScore}) — символ/файл исчез`);
    }
  }

  let healedCount = 0;
  if (healPlan.reattached.length) {
    if (args.heal) {
      const baselineDoc = readJson(p.baselineIndex, { schemaVersion: ARMORY_SCHEMA_VERSION, updatedAt: nowIso(), criteria: [] });
      let baseChanged = false;
      const activeTasks = listActiveTasks(root);

      for (const r of healPlan.reattached) {
        const oldFile = r.oldNode.anchor.file;
        const newFile = r.cand.file;
        if (oldFile !== newFile) {
          for (const c of baselineDoc.criteria || []) {
            if ((c.scope || []).includes(oldFile)) {
              c.scope = [...new Set(c.scope.map((x) => (x === oldFile ? newFile : x)))];
              baseChanged = true;
            }
            if ((c.reviewScope || []).includes(oldFile)) {
              c.reviewScope = [...new Set(c.reviewScope.map((x) => (x === oldFile ? newFile : x)))];
              baseChanged = true;
            }
          }
          for (const t of activeTasks) {
            if ((t.scope || []).includes(oldFile)) {
              const nextScope = [...new Set(t.scope.map((x) => (x === oldFile ? newFile : x)))];
              writeTaskMeta(root, { ...t, scope: nextScope });
            }
          }
        }
        healedCount++;
        console.log(`heal(auto_reattach, S=${r.score}): ${r.oldNode.id} -> ${r.cand.id}`);
      }
      if (baseChanged) {
        baselineDoc.updatedAt = nowIso();
        writeJson(p.baselineIndex, baselineDoc);
      }
      syncTriadGraph(root);
    } else {
      for (const r of healPlan.reattached) {
        issues.push(`triad detached anchor (auto_reattach ready S=${r.score}): ${r.oldNode.id} -> ${r.cand.id} (запусти \`armory coherence --heal\`)`);
      }
    }
  } else if (args.heal) {
    syncTriadGraph(root);
  }

  // 3. Проверка целостности ссылок DoD из @dod якорей кода, проб и RSI-тулинга.
  for (const r of canon.rules) {
    if (r.probeRef && !isFile(path.join(root, r.probeRef))) issues.push(`${r.id}: не найден файл пробы ${r.probeRef}`);
  }
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const knownDods = new Set((baseline.criteria || []).map((c) => c.id));
  for (const c of baseline.criteria || []) {
    if (c.probeRef && !isFile(path.join(root, c.probeRef))) issues.push(`baseline ${c.id}: нет пробы ${c.probeRef}`);
  }

  const tasks = listActiveTasks(root);
  for (const t of tasks) {
    const dodDoc = readJson(path.join(p.tasksDir, t.id, 'dod.json'), { criteria: [] });
    const idsInFile = new Set((dodDoc.criteria || []).map((c) => c.id));
    for (const id of idsInFile) knownDods.add(id);
    for (const id of t.dodIds) {
      if (!idsInFile.has(id)) issues.push(`task ${t.id}: висячий DoD ${id}`);
    }
    for (const c of dodDoc.criteria || []) {
      if (c.probeRef && !isFile(path.join(root, c.probeRef))) issues.push(`task ${t.id} ${c.id}: нет пробы ${c.probeRef}`);
    }
  }

  for (const a of liveAnchors) {
    for (const dodRef of a.dod || []) {
      if (!knownDods.has(dodRef)) {
        issues.push(`code anchor ${a.id}: ссылка @dod ${dodRef} не найдена ни в baseline, ни в активных tasks`);
      }
    }
  }

  const sharedReg = readJson(p.codemodeRegistry, { tools: [] });
  const localReg = readJson(p.rsiRegistry, { tools: [] });
  for (const t of [...(sharedReg.tools || []), ...(localReg.tools || [])]) {
    if (!isFile(path.join(root, t.script))) issues.push(`tool ${t.id}: отсутствует ${t.script}`);
  }

  if (issues.length) {
    console.log(formatArmoryXml('coherence', { status: 'fail', count: issues.length }, issues.join('\n')));
    process.exit(1);
  }
  console.log(formatArmoryXml('coherence', { status: 'pass', tasks: tasks.length, canon: canon.rules.length, healed: healedCount, anchors: liveAnchors.length },
    `Когеренция Armory PASS (canon=${canon.rules.length}, baseline=${(baseline.criteria || []).length}, tasks=${tasks.length}, anchors=${liveAnchors.length}${healedCount ? `, healed=${healedCount}` : ''})`));
}
