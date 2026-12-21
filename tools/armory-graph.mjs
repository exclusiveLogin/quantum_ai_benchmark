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
  SourcesIndex,
  ToolRegistryEntry,
  TriadDomainShard,
  TriadGraph,
  checkArmory,
} from '../schema/armory.mjs';
import {
  appendEdgeRecord,
  appendJsonl,
  armoryPaths,
  computeCanonCascade,
  computeFeatureHash,
  ensureArmoryLayout,
  formatArmoryXml,
  isDir,
  isFile,
  linkDodsToFeature,
  listActiveTasks,
  listFeatures,
  matchScope,
  normPath,
  nowIso,
  readActiveEdges,
  readArmoryConfig,
  readCanon,
  readFeature,
  readJson,
  readJsonl,
  readRolesMerge,
  openHitlAsk,
  operatorSealEvidence,
  readSession,
  readSourcesIndex,
  readTaskMeta,
  recordHitlDecision,
  readTriad,
  resolveArmoryRoot,
  resolveSessionId,
  sha256File,
  sha256Text,
  syncCanonHashes,
  syncFactoryEvent,
  writeFeature,
  writeJson,
  writeSourcesCatalog,
  writeJsonl,
  writeRolesMerge,
  writeTaskMeta,
  renderRefusal,
} from './armory-core.mjs';
import {
  checkOverrides,
  isTraversable,
  listAllProjectFiles,
  listOverrideFiles,
  listProjectFiles,
  makeTraversalFilter,
} from './armory-overrides.mjs';
import { refreshIndex } from './armory-index.mjs';
import { guardProbeTouch } from './armory-honesty.mjs';
import { assertFeatureSignals, unknownSignal } from './armory-optics.mjs';
import { noteZombies, scanDocs, writeDocGraph } from './armory-docs.mjs';
import { chainBroken, diagnoseDrift, featureSealEvidence, featureSealQuestion, formatDriftReport, slicePaths } from './armory-drift.mjs';
import { writeSnapshot } from './armory-protect.mjs';
import { appendPruneLog, pruneArmory } from './armory-prune.mjs';

function die(msg, code = 2) {
  console.error(renderRefusal(msg));
  process.exit(code);
}

/** Файлы кода проекта через оптику траверса (встроенный дефолт + `overrides/traversal.md`). */
function walkCodeFiles(root) {
  return listProjectFiles(root).filter((rel) => /\.(m?js|cjs|ts|tsx|jsx|py|go|rs|css|html|json|ya?ml)$/i.test(rel));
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
  const features = listFeatures(root);
  const { manualEdges } = readActiveEdges(root);
  const tasks = listActiveTasks(root);
  const codeFiles = walkCodeFiles(root);
  const codeSet = new Set(codeFiles);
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
    const refDomains = [...new Set(features.filter((f) => (f.canonRefs || []).includes(r.id)).map((f) => f.domain))].sort();
    pushNode({
      id: r.id,
      slice: 'canon',
      title: r.title,
      status: r.probeRef || r.scope.includes('global') ? 'baseline' : 'debt',
      scope: r.scope,
      docs: r.docs,
      parentId: null,
      domain: r.domain || (r.scope.includes('global') ? 'global' : (refDomains[0] || 'global')),
      anchor: null,
    });
  }

  for (const f of features) {
    const fScope = (f.codeRefs || []).map((c) => normPath(c.file)).filter(Boolean);
    pushNode({
      id: f.id,
      slice: 'features_dod',
      title: f.title,
      status: f.status === 'deprecated' ? 'archived' : f.status,
      scope: fScope,
      docs: f.docs || [],
      parentId: null,
      domain: f.domain || 'core',
      anchor: null,
    });
    for (const cRef of f.canonRefs || []) {
      edges.push({ from: cRef, to: f.id, kind: 'scope' });
    }
    for (const dId of f.dodIds || []) {
      edges.push({ from: f.id, to: dId, kind: 'verifies' });
    }
    for (const cr of f.codeRefs || []) {
      if (codeSet.has(normPath(cr.file))) edges.push({ from: f.id, to: `CODE:${normPath(cr.file)}`, kind: 'implements' });
    }
    for (const dep of f.dependsOn || []) {
      edges.push({ from: f.id, to: dep, kind: 'depends_on' });
    }
  }

  const featureDomain = new Map(features.map((f) => [f.id, f.domain || 'core']));
  for (const c of baseline.criteria || []) {
    pushNode({
      id: c.id,
      slice: 'features_dod',
      title: c.statement || c.text || c.id,
      status: c.probeRef || c.coverage === 'manual' ? 'baseline' : 'debt',
      scope: c.scope || [],
      docs: c.reviewScope || [],
      parentId: c.featureId || null,
      domain: c.domain || featureDomain.get(c.featureId) || 'core',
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
    ...canon.rules.filter((r) => !r.scope.includes('global')).map((r) => ({ id: r.id, scope: r.scope, domain: null })),
    ...features.map((f) => ({ id: f.id, scope: (f.codeRefs || []).map((c) => normPath(c.file)).filter(Boolean), domain: f.domain || 'core', viaImplements: true })),
    ...(baseline.criteria || []).map((c) => ({ id: c.id, scope: [...(c.scope || []), ...(c.probeRef ? [normPath(c.probeRef)] : [])], domain: null })),
    ...tasks.map((t) => ({ id: `TASK:${t.id}`, scope: t.scope, domain: null })),
  ];

  for (const f of codeFiles) {
    const owners = allScopes.filter((o) => matchScope(f, o.scope));
    const fAnchors = anchorsByFile.get(f) || [];
    const primaryScope = fAnchors.find((a) => a.scope)?.scope || owners.find((o) => o.domain)?.domain || null;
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
      if (!o.viaImplements) edges.push({ from: o.id, to: nodeId, kind: 'scope' });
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

  // Ручные рёбра (`source: manual`) сохраняют своё `ts` — это история решений; производные пишутся без времени.
  const now = nowIso();
  const edgeMap = new Map();
  for (const e of edges) {
    const key = `${e.from}|${e.kind}|${e.to}`;
    if (!edgeMap.has(key)) edgeMap.set(key, { from: e.from, to: e.to, kind: e.kind, source: 'triad' });
  }
  for (const e of manualEdges) {
    const key = `${e.from}|${e.kind}|${e.to}`;
    edgeMap.set(key, { from: e.from, to: e.to, kind: e.kind, source: 'manual', ts: e.ts });
  }
  const byKey = (a, b) => `${a.from}|${a.kind}|${a.to}`.localeCompare(`${b.from}|${b.kind}|${b.to}`);
  const activeEdgesList = [...edgeMap.values()].sort(byKey);
  const plainEdges = activeEdgesList.map(({ from, to, kind }) => ({ from, to, kind }));
  const edgesHash = sha256Text(JSON.stringify(plainEdges));

  // Компакция журнала рёбер: снятые ручные связи (`unlink`) уходят в history/prune.jsonl, а не теряются.
  const rawRecords = readJsonl(p.edgesFile);
  for (const r of rawRecords) {
    if (r?.source !== 'manual' || r.op !== 'link') continue;
    const key = `${r.from}|${r.kind}|${r.to}`;
    if (!edgeMap.has(key) || edgeMap.get(key).source !== 'manual') {
      appendPruneLog(root, { kind: 'edge_unlinked', target: key, reason: 'ручное ребро снято unlink, журнал рёбер схлопнут', data: { ts: r.ts || null } });
    }
  }

  const sortedNodes = [...nodes].sort((a, b) => `${a.slice}|${a.id}`.localeCompare(`${b.slice}|${b.id}`));
  writeJsonl(p.nodesFile, sortedNodes);
  const triadLines = activeEdgesList.filter((e) => e.source === 'triad').map((e) => ({ op: 'link', from: e.from, to: e.to, kind: e.kind, source: 'triad' }));
  const manualLines = activeEdgesList.filter((e) => e.source === 'manual')
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts)) || byKey(a, b))
    .map((e) => ({ op: 'link', from: e.from, to: e.to, kind: e.kind, source: 'manual', ts: e.ts || now }));
  writeJsonl(p.edgesFile, [...triadLines, ...manualLines]);
  const nodesHash = sha256Text(JSON.stringify(sortedNodes.map((n) => ({ id: n.id, slice: n.slice, status: n.status, domain: n.domain }))));

  // Шардирование по `@scope`-доменам (`armory_spec/graph/domains/<domain>.json`) + каскадный Merkle rootHash.
  const domainsDir = path.join(p.graphDir, 'domains');
  fs.mkdirSync(domainsDir, { recursive: true });
  const domainGroups = new Map();
  for (const n of sortedNodes) {
    if (n.slice !== 'code_scope') continue;
    const dom = (n.domain || 'unscoped').replace(/[^a-zA-Z0-9._-]+/g, '_');
    const g = domainGroups.get(dom) || { nodes: [], edges: [] };
    g.nodes.push(n);
    domainGroups.set(dom, g);
  }
  const nodeById = new Map(sortedNodes.map((n) => [n.id, n]));
  for (const e of plainEdges) {
    const fromNode = nodeById.get(e.from);
    const toNode = nodeById.get(e.to);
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
      const abs = path.join(domainsDir, oldFile);
      const old = readJson(abs, null);
      try { fs.unlinkSync(abs); } catch {}
      appendPruneLog(root, { kind: 'shard_removed', target: normPath(path.relative(root, abs)), reason: 'в домене не осталось узлов кода', hash: old?.hash || null });
    }
  }

  for (const [dom, g] of [...domainGroups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const shardRel = normPath(path.join('armory_spec', 'graph', 'domains', `${dom}.json`));
    const hash = sha256Text(JSON.stringify({
      domain: dom,
      nodes: g.nodes.map((n) => ({ id: n.id, status: n.status, parentId: n.parentId, anchor: n.anchor })),
      edges: g.edges,
    }));
    const prevShard = readJson(path.join(root, shardRel), null);
    if (prevShard?.hash !== hash) {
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
    }
    domainsIndex[dom] = {
      file: shardRel,
      hash,
      nodeCount: g.nodes.length,
      edgeCount: g.edges.length,
    };
  }

  const featuresMap = {};
  for (const f of features) featuresMap[f.id] = f.hash || computeFeatureHash(f);
  const featuresHash = sha256Text(JSON.stringify(Object.entries(featuresMap).sort((a, b) => a[0].localeCompare(b[0]))));
  const sourcesDoc = readSourcesIndex(root);
  const sourcesRootHash = sourcesDoc?.sourcesRootHash || null;
  const coherenceState = sourcesDoc?.coherenceState || 'clean';

  const stats = {
    nodes: sortedNodes.length,
    edges: plainEdges.length,
    domains: Object.keys(domainsIndex).length,
    features: features.length,
    canons: canon.rules.length,
    baselineDods: (baseline.criteria || []).length,
    tasks: tasks.length,
    orphans: sortedNodes.filter((n) => n.slice === 'code_scope' && n.status === 'orphan').length,
  };

  const rootHash = sha256Text(JSON.stringify({
    domains: Object.entries(domainsIndex).map(([k, v]) => `${k}:${v.hash}`),
    nodesHash,
    featuresHash,
    edgesHash,
    sourcesRootHash,
    canonCount: canon.rules.length,
    baselineCount: (baseline.criteria || []).length,
    taskCount: tasks.length,
  }));

  // `triad.json` — строго лёгкий индекс без дублирования массивов nodes/edges (контент в nodes.jsonl и edges.jsonl).
  const triadIndex = {
    schemaVersion: ARMORY_SCHEMA_VERSION,
    updatedAt: prev?.rootHash === rootHash && prev?.coherenceState === coherenceState && prev?.updatedAt ? prev.updatedAt : now,
    rootHash,
    nodesHash,
    featuresHash,
    edgesHash,
    sourcesRootHash,
    coherenceState,
    stats,
    features: featuresMap,
    domains: domainsIndex,
  };
  const v = checkArmory(TriadGraph, triadIndex, 'triad.json');
  if (!v.ok) die(v.issues.join('; '));
  if (JSON.stringify(readJson(p.triadFile, null)) !== JSON.stringify(v.data)) writeJson(p.triadFile, v.data);
  return { ...v.data, nodes: sortedNodes, edges: plainEdges };
}

/**
 * Пересборка с prune: Триада → prune (механика с журналом, смысловое в драфты) →
 * повторная Триада, если prune поменял фичи или рёбра.
 *
 * @param {string} root
 * @param {{ dryRun?: boolean, since?: string }} [opts] `since` — закрытые драфты новее этой отметки остаются в очереди
 */
export function rebuildGraph(root, { dryRun = false, since = null } = {}) {
  const graph = syncTriadGraph(root);
  const res = pruneArmory(root, { dryRun, since });
  const finalGraph = res.graphChanged && !dryRun ? syncTriadGraph(root) : graph;
  // Рёбра производные: чистый снимок источников подтягивает их хеш, иначе следующий rehash даст лишний diff.
  const src = dryRun ? null : readSourcesIndex(root);
  if (src && src.coherenceState === 'clean' && src.edgesHash !== finalGraph.edgesHash) {
    writeSourcesCatalog(root, { ...src, edgesHash: finalGraph.edgesHash, updatedAt: nowIso() });
  }
  return { ...res, graph: finalGraph };
}

/** Строка отчёта prune для CLI. */
export function formatPruneLine(res) {
  const head = `prune${res.dryRun ? ' (dry-run)' : ''}: removed=${res.removed.length} drafted=${res.drafted.length} -> armory_spec/history/prune.jsonl`;
  const items = [...res.removed.map((r) => `  - ${r.kind}: ${r.target}`), ...res.drafted.map((d) => `  + draft ${d.slice}/${d.key}: ${d.reason}`)];
  return [head, ...items.slice(0, 20)].join('\n');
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
    writeSnapshot(root);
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
      ...(args.domain && args.domain !== true ? { domain: String(args.domain).trim() } : {}),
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
    rebuildGraph(root);
    syncFactoryEvent(root, 'armory.canon', 'architect', null, { id, scope: v.data.scope, rootHash: hashed.rootHash, summary: `canon ${id} updated` });
    writeSnapshot(root);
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
  const badSignals = assertFeatureSignals(root);
  if (badSignals) die(badSignals);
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
  try {
    const refreshed = refreshIndex(root);
    if (refreshed.notice) lines.push(refreshed.notice);
  } catch { /* нет git или замок индекса: discover остаётся полным обходом */ }

  const docs = scanDocs(root);
  if (docs.errors.length) {
    die({
      blocked: 'discover документов',
      why: docs.errors.map((item) => `${item.path} ${item.kind} → ${item.target}`).join('; '),
      purpose: 'битая ссылка не должна молча выпасть из графа',
      instruction: `ближайшее: ${docs.errors.map((item) => item.nearest).filter(Boolean).join(', ') || 'нет похожих id'}`,
      resume: 'исправь frontmatter и повтори discover',
    });
  }
  writeDocGraph(root, docs);
  const zombies = noteZombies(root);
  lines.push(`docs(${docs.nodes.length}): ${docs.nodes.map((node) => node.id).join(', ') || 'нет'}`);
  if (docs.edges.length) lines.push(...docs.edges.map((edge) => `${edge.from} -${edge.kind}-> ${edge.to}`));
  if (zombies.length) lines.push(`zombie(${zombies.length}): ${zombies.map((goal) => goal.evidence.path).join(', ')}`);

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
  const signalWords = args.signals && args.signals !== true ? String(args.signals).split(',').map((s) => s.trim()).filter(Boolean) : [];
  const badSignal = unknownSignal(root, signalWords);
  if (badSignal) die(badSignal);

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
  if (slamMode === 'wild' && slamCtx.inProtectedZone && hitlApproved) {
    const taskId = args.task && args.task !== true ? String(args.task) : null;
    recordHitlDecision(root, {
      kind: 'slam_wild', decision: 'allow', target: file, note: String(args.reason && args.reason !== true ? args.reason : ''),
    }, { role: curSess?.role || 'explorer', taskId });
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
  const probeRef = args.probe && args.probe !== true ? normPath(String(args.probe)) : null;
  const groundedScope = [file];
  if (probeRef) {
    const refusal = guardProbeTouch(root, [{ probeRef, scope: groundedScope }], profile === 'balanced' || profile === 'relaxed' ? 'normal' : profile);
    if (refusal) die(refusal);
  }
  const idx = baseline.criteria.findIndex((c) => c.id === dodId);
  if (idx >= 0) {
    baseline.criteria[idx].scope = [...new Set([...(baseline.criteria[idx].scope || []), file])];
    baseline.criteria[idx].origin = origin;
    if (probeRef) {
      baseline.criteria[idx].probeRef = probeRef;
      delete baseline.criteria[idx].coverage;
    }
  } else {
    baseline.criteria.push({
      id: dodId,
      featureId,
      statement: String(args.statement && args.statement !== true ? args.statement : `Grounded ${file} (${origin})`),
      ...(probeRef ? {} : { coverage: 'manual' }),
      reviewScope: [file],
      scope: groundedScope,
      probeRef,
      shadowedBy: null,
      origin,
    });
  }
  baseline.updatedAt = nowIso();
  writeJson(p.baselineIndex, baseline);
  linkDodsToFeature(root, featureId, [dodId]);
  rebuildGraph(root);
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
    `baseline_dod_affected(${res.touchedBaseline.length}): ${res.touchedBaseline.map((c) => `${c.id}(${c.coverage || 'full'})`).join(', ') || 'нет'}`,
    `active_tasks_overlap(${res.touchedTasks.length}): ${res.touchedTasks.map((t) => t.id).join(', ') || 'нет'}`,
  ];
  console.log(formatArmoryXml('impact', { task: taskId || '' }, lines.join('\n')));
}

// ---------- graph ----------

export async function cmdGraph(args) {
  const sub = args._[0] || 'init';
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);

  if (sub === 'init') {
    const pr = rebuildGraph(root);
    console.log(`graph init: nodes=${pr.graph.nodes.length} edges=${pr.graph.edges.length}`);
    if (pr.removed.length || pr.drafted.length) console.log(formatPruneLine(pr));
    return;
  }

  if (sub === 'serve') {
    const { serveGraph } = await import('./armory-viz.mjs');
    await serveGraph(root, { port: Number(args.port && args.port !== true ? args.port : 7420), open: Boolean(args.open) });
    return;
  }

  if (sub === 'link') {
    const from = String(args.from && args.from !== true ? args.from : '').trim();
    const to = String(args.to && args.to !== true ? args.to : '').trim();
    const kind = String(args.kind && args.kind !== true ? args.kind : 'touches').trim();
    if (!from || !to) die('graph link: нужны --from и --to');
    appendEdgeRecord(root, { op: args.unlink ? 'unlink' : 'link', from, to, kind, source: 'manual' });
    syncTriadGraph(root);
    console.log(`graph ${args.unlink ? 'unlink' : 'link'}: ${from} -[${kind}]-> ${to}`);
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

  if (sub === 'query') {
    return cmdQuery({ ...args, _: args._.slice(1) });
  }

  die(`graph: неизвестная подкоманда ${sub}`);
}

/** Быстрая навигация по графу Триады, Merkle-фичам, edges.jsonl и sources.json без чтения всего репозитория. */
export function cmdQuery(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = armoryPaths(root);
  const triad = readTriad(root);
  const features = listFeatures(root);
  const { edges: jsonlEdges } = readActiveEdges(root);
  const srcIdx = readSourcesIndex(root);
  const canon = readCanon(root);
  const baseline = readJson(p.baselineIndex, { criteria: [] });

  const fileRaw = args.multi?.file?.[0] || (args.file && args.file !== true ? args.file : null);
  const fileQ = fileRaw ? normPath(String(fileRaw)) : null;
  const idQ = args.id && args.id !== true ? String(args.id).trim() : (args._[0] ? String(args._[0]).trim() : null);
  const domainQ = args.domain && args.domain !== true ? String(args.domain).trim() : null;
  const kindQ = args['edge-kind'] && args['edge-kind'] !== true ? String(args['edge-kind']).trim() : null;
  const grepQ = args.grep && args.grep !== true ? String(args.grep).trim().toLowerCase() : null;

  const lines = [];
  if (fileQ) {
    const srcEntry = srcIdx?.files?.[fileQ];
    const isDrifted = (srcIdx?.driftedFiles || []).includes(fileQ);
    const owningFeatures = features.filter((f) => (f.codeRefs || []).some((c) => normPath(c.file) === fileQ));
    const touchedCanon = canon.rules.filter((r) => r.scope.includes('global') || matchScope(fileQ, r.scope));
    const touchedDods = (baseline.criteria || []).filter((c) => matchScope(fileQ, c.scope || []));
    const node = (triad.nodes || []).find((n) => n.id === `CODE:${fileQ}`);
    const relEdges = [...jsonlEdges, ...(triad.edges || [])].filter((e) =>
      e.from === `CODE:${fileQ}` || e.to === `CODE:${fileQ}` || owningFeatures.some((f) => e.from === f.id || e.to === f.id));
    const uniqEdges = [...new Map(relEdges.map((e) => [`${e.from}|${e.kind}|${e.to}`, e])).values()];

    lines.push(`file=${fileQ} | status=${node?.status || 'unknown'} | domain=${node?.domain || '—'} | shard=${node?.domain ? `armory_spec/graph/domains/${node.domain}.json` : '—'}`);
    lines.push(`source_hash=${srcEntry?.sha256 || 'none'} | marker=${isDrifted ? 'drifted' : (srcIdx?.coherenceState || 'none')}`);
    lines.push(`features(${owningFeatures.length}): ${owningFeatures.map((f) => `${f.id}(#${f.hash}) -> armory_spec/features/${f.id}.json`).join(', ') || 'нет'}`);
    lines.push(`canon(${touchedCanon.length}): ${touchedCanon.map((r) => `${r.id}${r.scope.includes('global') ? '[global]' : ''}`).join(', ') || 'нет'}`);
    lines.push(`baseline_dod(${touchedDods.length}): ${touchedDods.map((c) => `${c.id}(probe=${c.probeRef || 'none'})`).join(', ') || 'нет'}`);
    if (uniqEdges.length) lines.push(`edges(${uniqEdges.length}):\n` + uniqEdges.slice(0, 20).map((e) => `  ${e.from} -[${e.kind}]-> ${e.to}`).join('\n'));
  } else if (idQ) {
    const feat = features.find((f) => f.id === idQ);
    const node = (triad.nodes || []).find((n) => n.id === idQ);
    const rule = canon.rules.find((r) => r.id === idQ);
    const dod = (baseline.criteria || []).find((c) => c.id === idQ);
    const allEdges = [...jsonlEdges, ...(triad.edges || [])];
    const out = [...new Map(allEdges.filter((e) => e.from === idQ).map((e) => [`${e.from}|${e.kind}|${e.to}`, e])).values()];
    const inc = [...new Map(allEdges.filter((e) => e.to === idQ).map((e) => [`${e.from}|${e.kind}|${e.to}`, e])).values()];

    lines.push(`id=${idQ} | slice=${node?.slice || (feat ? 'features_dod' : 'unknown')} | domain=${node?.domain || feat?.domain || '—'} | status=${node?.status || feat?.status || '—'}`);
    if (feat) {
      lines.push(`feature_file=armory_spec/features/${feat.id}.json | hash=${feat.hash} | dods=[${feat.dodIds.join(',')}] | canon=[${feat.canonRefs.join(',')}]`);
      lines.push(`codeRefs(${feat.codeRefs.length}): ${feat.codeRefs.map((c) => c.file).join(', ')}`);
    } else if (rule) {
      lines.push(`canon_file=armory_spec/canon/rules.json | scope=[${rule.scope.join(', ')}] | docs=[${rule.docs.join(', ')}]`);
    } else if (dod) {
      lines.push(`dod_file=armory_spec/baseline/index.json | feature=${dod.featureId} | probe=${dod.probeRef || 'none'}`);
    }
    if (inc.length) lines.push(`incoming(${inc.length}):\n` + inc.slice(0, 20).map((e) => `  ${e.from} -[${e.kind}]-> ${e.to}`).join('\n'));
    if (out.length) lines.push(`outgoing(${out.length}):\n` + out.slice(0, 20).map((e) => `  ${e.from} -[${e.kind}]-> ${e.to}`).join('\n'));
  } else if (domainQ) {
    const shard = triad.domains?.[domainQ];
    if (!shard) die(`query: домен ${domainQ} не найден (доступны: ${Object.keys(triad.domains || {}).join(', ') || 'нет'})`);
    const shardDoc = readJson(path.join(root, shard.file), { nodes: [], edges: [] });
    lines.push(`domain=${domainQ} | file=${shard.file} | hash=${shard.hash} | nodes=${shardDoc.nodes.length} | edges=${shardDoc.edges.length}`);
    for (const n of shardDoc.nodes.slice(0, 30)) lines.push(`  - ${n.id} [${n.status}]`);
  } else {
    let matchedNodes = triad.nodes || [];
    let matchedEdges = [...jsonlEdges, ...(triad.edges || [])];
    if (kindQ) matchedEdges = matchedEdges.filter((e) => e.kind === kindQ);
    if (grepQ) {
      matchedNodes = matchedNodes.filter((n) => `${n.id} ${n.title} ${n.domain}`.toLowerCase().includes(grepQ));
      matchedEdges = matchedEdges.filter((e) => `${e.from} ${e.kind} ${e.to}`.toLowerCase().includes(grepQ));
    }
    const uniqEdges = [...new Map(matchedEdges.map((e) => [`${e.from}|${e.kind}|${e.to}`, e])).values()];
    lines.push(`triad_rootHash=${triad.rootHash || '—'} | featuresHash=${triad.featuresHash || '—'} | edgesHash=${triad.edgesHash || '—'} | coherence=${srcIdx?.coherenceState || triad.coherenceState}`);
    lines.push(`domains=[${Object.keys(triad.domains || {}).join(', ')}] | features=${features.length} | nodes_matched=${matchedNodes.length} | edges_matched=${uniqEdges.length}`);
    if (grepQ || kindQ) {
      for (const n of matchedNodes.slice(0, 15)) lines.push(`  node: ${n.id} [${n.slice}/${n.status}] (${n.domain})`);
      for (const e of uniqEdges.slice(0, 20)) lines.push(`  edge: ${e.from} -[${e.kind}]-> ${e.to}`);
    }
  }

  console.log(formatArmoryXml('query', {
    file: fileQ || '',
    id: idQ || '',
    domain: domainQ || '',
    look: 'armory_spec/graph/triad.json',
  }, lines.join('\n')));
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

/**
 * Сверка фичи вне задачи — только по решению оператора (`seal_accept` в сессии).
 * Атомарно: если хоть один путь сдвинулся после решения или решения нет, печать не трогается.
 * Без решения команда сама заводит вопрос Армори в сессии: оператору остаётся ответить «да».
 * Пропавшие звенья сверкой не лечатся: это `feature unref` / `feature remove`.
 */
function alignFeatureSeals(root, featureIds, args) {
  const session = readSession(root, resolveSessionId(args.session));
  const only = [];
  const problems = [];
  const asking = [];
  const notes = [];
  for (const id of featureIds) {
    const { evidence, missing } = featureSealEvidence(root, id);
    const granted = operatorSealEvidence(session, id);
    const paths = Object.keys(evidence);
    if (missing.length) notes.push(`${id}: звено исчезло [${missing.join(', ')}] — сверкой не лечится, нужен \`feature unref\` или \`feature remove\``);
    if (!paths.length) { notes.push(`${id}: расхождений со сверкой нет`); continue; }
    if (!Object.keys(granted).length) { problems.push(`${id}: оператор не подтверждал сверку в этой сессии`); asking.push(id); continue; }
    const stale = paths.filter((rel) => granted[rel] !== evidence[rel]);
    if (stale.length) { problems.push(`${id}: после ответа оператора изменились [${stale.join(', ')}]`); asking.push(id); continue; }
    only.push(...paths);
  }
  if (problems.length) {
    const q = session && asking.length ? featureSealQuestion(root, asking) : null;
    const opened = q?.targets.length
      ? openHitlAsk(root, session, { kind: 'seal_accept', targets: q.targets, evidence: q.evidence, question: q.question }).ask
      : null;
    if (opened) console.log(`\n${opened.question}\n`);
    die({
      blocked: `coherence --align --feature ${featureIds.join(',')}`,
      why: problems.join('; '),
      purpose: 'сверка — утверждение, что фича всё ещё про то же требование; это решает человек, агент его не пишет',
      instruction: opened
        ? `Армори задал вопрос #${opened.n} (текст выше). Покажи его оператору дословно и закончи ход: ответ цифрой (\`1\`) или «да» он пишет обычным сообщением в чат, на несколько вопросов — блиц по порядку (\`1 1\`); кнопка формы мимо хука не проходит`
        : `покажи оператору, что изменилось, и попроси строку с начала строки: \`armory: принимаю сверку ${featureIds.join(', ')}\``,
      resume: `повтори \`coherence --align --feature ${featureIds.join(',')}\` после ответа оператора`,
    }, 1);
  }
  if (only.length) syncSourcesSnapshot(root, { rehash: true, only });
  for (const n of notes) console.log(n);
  console.log(`сверка фич [${featureIds.join(', ')}]: ${only.length} путей отмечены сверенными по решению оператора. Остальные фичи и Baseline не переписывались.`);
  if (only.length) {
    syncFactoryEvent(root, 'armory.feature', session?.role || 'lead', session?.taskId || null, {
      summary: `seal aligned [${featureIds.join(', ')}]: ${only.join(', ')}`,
    });
  }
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

  // 4. Проверка Merkle-фич (`armory_spec/features/*.json`), Role Merge и SHA-256 хешей размеченных исходников.
  const features = listFeatures(root);
  const { edgesHash } = readActiveEdges(root);
  const rolesDoc = readRolesMerge(root);
  const explicitRehash = Boolean(args['rehash-sources'] || args.rehashSources);
  const rehashSources = explicitRehash || (Boolean(args.heal) && isFile(p.sourcesFile));
  const keepFile = makeTraversalFilter(root);

  // 5. Оверрайды трасс: неизвестный якорь `traces/<skill>.md` и правка locked-шага — ошибка канона команды.
  for (const e of checkOverrides(root)) issues.push(`overrides: ${e}`);

  for (const f of features) {
    const expected = computeFeatureHash(f);
    if (f.hash && f.hash !== expected) {
      if (rehashSources) {
        writeFeature(root, f);
      } else {
        issues.push(`feature ${f.id}: Merkle-хеш устарел (stored=${f.hash} actual=${expected}) — запусти \`armory coherence --rehash-sources\``);
      }
    }
    for (const dId of f.dodIds || []) {
      if (!knownDods.has(dId)) issues.push(`feature ${f.id}: ссылка на неизвестный DoD ${dId}`);
    }
    for (const cr of f.codeRefs || []) {
      const abs = path.join(root, normPath(cr.file));
      if (isFile(abs) && !keepFile(normPath(cr.file))) continue;
      if (!isFile(abs)) {
        issues.push(`feature ${f.id}: отсутствует привязанный исходник ${cr.file}`);
      }
    }
  }

  if (rolesDoc) {
    for (const sd of rolesDoc.sourceDocs || []) {
      const abs = path.join(root, normPath(sd.path));
      if (!isFile(abs)) {
        issues.push(`roles.json: отсутствует источник ролей ${sd.path}`);
      } else {
        const cur = sha256File(abs);
        if (cur && cur !== sd.sha256) {
          issues.push(`roles.json: документ ролей ${sd.path} изменился после Role Merge — обнови через \`armory roles merge\``);
        }
      }
    }
  }

  const align = Boolean(args.align);
  const phase = args.phase && args.phase !== true ? String(args.phase) : null;
  const driftTask = args.task && args.task !== true ? String(args.task) : null;
  const sealFeatures = [...(args.multi?.feature || []), ...(args.feature && args.feature !== true ? [args.feature] : [])]
    .flatMap((v) => String(v).split(',')).map((v) => v.trim()).filter(Boolean);
  if (align && sealFeatures.length) {
    if (driftTask) die('coherence --align: либо --task <id> (срез задачи), либо --feature <F-ID> (сверка фичи по решению оператора)');
    alignFeatureSeals(root, [...new Set(sealFeatures)], args);
  } else if (align) {
    if (!driftTask) die('coherence --align: нужен --task <id> (срез задачи) или --feature <F-ID> (сверка фичи по решению оператора)');
    const only = slicePaths(root, driftTask, diagnoseDrift(root, { taskId: driftTask, phase }));
    syncSourcesSnapshot(root, { rehash: true, only });
    console.log(`выровнен срез ${driftTask}: ${only.length} путей. Остальные фичи и Baseline не переписывались.`);
  }

  let sourceMarker = 'none';
  let pruneRes = null;
  if (isFile(p.sourcesFile) || explicitRehash) {
    const snap = syncSourcesSnapshot(root, { rehash: rehashSources, persist: rehashSources });
    sourceMarker = snap.coherenceState;
    if (explicitRehash && !align) {
      console.log('риск: печать переснята без сверки цепочки. Утверждения фичи этой командой не проверялись.');
    }
    // Чистое дерево не пересобираем: иначе каждый прогон каскада переписывает triad.json одним updatedAt.
    if (rehashSources && snap.changed) pruneRes = rebuildGraph(root);
  }
  const pruneAttrs = pruneRes ? { prune_removed: pruneRes.removed.length, prune_drafted: pruneRes.drafted.length } : {};

  const driftRows = diagnoseDrift(root, { taskId: driftTask, phase });
  if (driftRows.length || driftTask || phase) console.log(formatDriftReport(driftRows, { phase, taskId: driftTask }));
  const pruneNote = pruneRes ? `\n${formatPruneLine(pruneRes)}` : '';
  if (issues.length) {
    console.log(formatArmoryXml('coherence', { status: 'fail', count: issues.length, sources: sourceMarker, ...pruneAttrs }, issues.join('\n') + pruneNote));
    process.exit(1);
  }
  console.log(formatArmoryXml('coherence', {
    status: 'pass',
    tasks: tasks.length,
    canon: canon.rules.length,
    features: features.length,
    sources: sourceMarker,
    edgesHash,
    healed: healedCount,
    anchors: liveAnchors.length,
    ...pruneAttrs,
  },
    `Когеренция Armory PASS (canon=${canon.rules.length}, features=${features.length}, baseline=${(baseline.criteria || []).length}, tasks=${tasks.length}, anchors=${liveAnchors.length}, sources=${sourceMarker}${healedCount ? `, healed=${healedCount}` : ''})${pruneNote}`));
  if (chainBroken(driftRows)) process.exit(2);
}

// ---------- Хеши размеченных исходников и маркер когеренции (`graph/sources.json`) ----------

function collectTrackedSources(root) {
  const p = armoryPaths(root);
  const canon = readCanon(root);
  const baseline = readJson(p.baselineIndex, { criteria: [] });
  const features = listFeatures(root);
  const rolesDoc = readRolesMerge(root);
  const filesMap = new Map();
  const keep = makeTraversalFilter(root);

  const addRef = (relRaw, kind, refId) => {
    const rel = normPath(relRaw);
    if (!rel || rel.includes('*')) return;
    if (!isFile(path.join(root, rel))) return;
    if (kind !== 'override' && kind !== 'role' && !keep(rel)) return;
    const prev = filesMap.get(rel) || { kind, refs: new Set() };
    prev.refs.add(refId);
    filesMap.set(rel, prev);
  };

  for (const r of canon.rules) {
    for (const d of r.docs || []) addRef(d, 'doc', r.id);
    for (const s of r.scope || []) addRef(s, 'code', r.id);
    if (r.probeRef) addRef(r.probeRef, 'probe', r.id);
  }
  for (const f of features) {
    for (const d of f.docs || []) addRef(d, 'doc', f.id);
    for (const cr of f.codeRefs || []) addRef(cr.file, 'code', f.id);
  }
  for (const c of baseline.criteria || []) {
    for (const s of c.scope || []) addRef(s, 'code', c.id);
    if (c.probeRef) addRef(c.probeRef, 'probe', c.id);
  }
  if (rolesDoc) {
    for (const sd of rolesDoc.sourceDocs || []) addRef(sd.path, 'role', 'ROLE_MERGE');
  }
  for (const rel of listOverrideFiles(root)) addRef(rel, 'override', 'OVERRIDES');
  return filesMap;
}

export function syncSourcesSnapshot(root, { rehash = false, only = null, persist = true } = {}) {
  const p = ensureArmoryLayout(root);
  const tracked = collectTrackedSources(root);
  const features = listFeatures(root);
  const { edgesHash } = readActiveEdges(root);
  const rolesDoc = readRolesMerge(root);
  const prev = readSourcesIndex(root);
  const limit = Array.isArray(only) ? new Set(only.map((rel) => normPath(rel))) : null;

  if (rehash || !prev) {
    const files = limit && prev?.files ? { ...prev.files } : {};
    const hashedPaths = [];
    for (const [rel, info] of [...tracked.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (limit && !limit.has(rel)) continue;
      const h = sha256File(path.join(root, rel));
      if (!h) continue;
      files[rel] = { sha256: h, kind: info.kind, refs: [...info.refs].sort() };
      hashedPaths.push(rel);
    }
    for (const rel of limit || []) {
      if (files[rel] || !isFile(path.join(root, rel))) continue;
      const h = sha256File(path.join(root, rel));
      if (!h) continue;
      files[rel] = { sha256: h, kind: 'code', refs: [rel] };
      hashedPaths.push(rel);
    }
    // Синхронизируем fileHash внутри Merkle-файлов фич.
    const nextFeatureHashes = {};
    for (const f of features) {
      let changed = false;
      const nextRefs = (f.codeRefs || []).map((cr) => {
        const rel = normPath(cr.file);
        const h = files[rel]?.sha256 || sha256File(path.join(root, rel)) || cr.fileHash || '';
        if (h !== cr.fileHash) changed = true;
        return { ...cr, file: rel, fileHash: h };
      });
      const updatedF = changed ? writeFeature(root, { ...f, codeRefs: nextRefs }) : f;
      nextFeatureHashes[updatedF.id] = updatedF.hash || computeFeatureHash(updatedF);
    }
    const featuresRootHash = sha256Text(JSON.stringify(Object.entries(nextFeatureHashes).sort((a, b) => a[0].localeCompare(b[0]))));
    const sourcesRootHash = sha256Text(JSON.stringify(Object.entries(files).map(([k, v]) => `${k}:${v.sha256}`)));
    const unchanged = prev && prev.coherenceState === 'clean' && prev.sourcesRootHash === sourcesRootHash
      && prev.featuresRootHash === featuresRootHash && prev.edgesHash === edgesHash
      && (prev.roleMergeHash || null) === (rolesDoc?.hash || null)
      && JSON.stringify(prev.files) === JSON.stringify(files);
    if (unchanged && isFile(p.sourcesJsonl)) return { ...prev, clean: true, changed: false };
    if (unchanged) {
      writeSourcesCatalog(root, { ...prev, files });
      return { ...prev, clean: true, changed: false };
    }
    const doc = {
      schemaVersion: ARMORY_SCHEMA_VERSION,
      updatedAt: nowIso(),
      coherenceState: 'clean',
      sourcesRootHash,
      featuresRootHash,
      edgesHash,
      roleMergeHash: rolesDoc?.hash || null,
      files,
      driftedFiles: [],
    };
    const written = writeSourcesCatalog(root, doc);
    return { ...written, clean: true, hashedPaths, changed: true };
  }

  const driftedFiles = [];
  for (const [rel, entry] of Object.entries(prev.files || {})) {
    const abs = path.join(root, rel);
    if (!isFile(abs)) { driftedFiles.push(rel); continue; }
    const cur = sha256File(abs);
    if (cur !== entry.sha256) driftedFiles.push(rel);
  }
  for (const rel of tracked.keys()) {
    if (!prev.files?.[rel]) driftedFiles.push(rel);
  }
  const uniqueDrift = [...new Set(driftedFiles)].sort();
  const clean = uniqueDrift.length === 0;
  const nextState = clean ? 'clean' : 'drifted';
  if (!persist) return { ...prev, coherenceState: nextState, driftedFiles: uniqueDrift, clean, changed: false };
  if (prev.coherenceState === nextState && JSON.stringify(prev.driftedFiles || []) === JSON.stringify(uniqueDrift)) {
    return { ...prev, clean };
  }
  const nextDoc = {
    ...prev,
    updatedAt: nowIso(),
    coherenceState: clean ? 'clean' : 'drifted',
    driftedFiles: uniqueDrift,
  };
  const written = writeSourcesCatalog(root, nextDoc);
  return { ...written, clean };
}

// ---------- Merkle-фичи и JSONL-рёбра (`armory feature`) ----------

export function cmdFeature(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const sub = args._[0] || 'list';

  if (sub === 'list') {
    const list = listFeatures(root);
    console.log(formatArmoryXml('features', { count: list.length },
      list.map((f) => `- ${f.id} [${f.domain}/${f.status}] #${f.hash || ''} (${f.codeRefs.length} файлов, ${f.dodIds.length} DoD): ${f.title}`).join('\n') || '(пусто)'));
    return;
  }

  if (sub === 'show') {
    const id = String(args.id && args.id !== true ? args.id : (args._[1] || '')).trim();
    if (!id) die('feature show: нужен --id <F-ID>');
    const f = readFeature(root, id);
    if (!f) die(`feature show: фича ${id} не найдена`);
    console.log(JSON.stringify(f, null, 2));
    return;
  }

  if (sub === 'link') {
    const from = String(args.from && args.from !== true ? args.from : '').trim();
    const to = String(args.to && args.to !== true ? args.to : '').trim();
    const kind = String(args.kind && args.kind !== true ? args.kind : 'implements').trim();
    if (!from || !to) die('feature link: нужны --from <id> --to <id> [--kind <kind>]');
    const op = args.unlink ? 'unlink' : 'link';
    appendEdgeRecord(root, { op, from, to, kind });
    syncTriadGraph(root);
    console.log(`edge ${op}: ${from} -[${kind}]-> ${to}`);
    return;
  }

  if (sub === 'add') {
    const id = String(args.id && args.id !== true ? args.id : (args._[1] || '')).trim();
    if (!id) die('feature add: нужен --id <F-ID>');
    const prev = readFeature(root, id);
    const title = String(args.title && args.title !== true ? args.title : (prev?.title || id)).trim();
    const domain = String(args.domain && args.domain !== true ? args.domain : (prev?.domain || 'core')).trim();
    const status = String(args.status && args.status !== true ? args.status : (prev?.status || 'baseline')).trim();
    const origin = String(args.origin && args.origin !== true ? args.origin : (prev?.origin || 'adopted')).trim();
    const summary = String(args.summary && args.summary !== true ? args.summary : (prev?.summary || '')).trim();

    const canonRefs = [...new Set([
      ...(prev?.canonRefs || []),
      ...(args.multi.canon || []),
      ...(args.canon && args.canon !== true ? String(args.canon).split(',').map((x) => x.trim()).filter(Boolean) : []),
    ])];
    const docs = [...new Set([...(prev?.docs || []), ...(args.multi.doc || []).map(normPath)])];
    const dodIds = [...new Set([...(prev?.dodIds || []), ...(args.multi.dod || [])])];
    const dependsOn = [...new Set([...(prev?.dependsOn || []), ...(args.multi.depends || [])])];

    const files = [...(args.multi.file || [])];
    if (args.file && args.file !== true) files.push(args.file);
    const keep = makeTraversalFilter(root);
    const hidden = files.map(normPath).filter((rel) => !keep(rel));
    if (hidden.length) {
      die(`feature add: файлы вне оптики траверса [${hidden.join(', ')}] — это движок Armory, скрытое, мусор сборки или exclude из armory_spec/overrides/traversal.md. Вернуть в карту можно через include в traversal.md.`);
    }
    const codeRefsMap = new Map((prev?.codeRefs || []).map((c) => [normPath(c.file), c]));
    for (const rawF of files) {
      const rel = normPath(rawF);
      const abs = path.join(root, rel);
      const fileHash = isFile(abs) ? (sha256File(abs) || '') : '';
      codeRefsMap.set(rel, {
        file: rel,
        anchorId: codeRefsMap.get(rel)?.anchorId || null,
        symbol: codeRefsMap.get(rel)?.symbol || null,
        fileHash,
      });
    }

    const saved = writeFeature(root, {
      id,
      title,
      domain,
      status,
      origin,
      summary,
      canonRefs,
      docs,
      dodIds,
      codeRefs: [...codeRefsMap.values()],
      dependsOn,
    });

    syncSourcesSnapshot(root, { rehash: true });
    const pr = rebuildGraph(root);
    syncFactoryEvent(root, 'armory.feature', 'explorer', null, { id: saved.id, hash: saved.hash, summary: `feature ${saved.id} (${saved.codeRefs.length} files, #${saved.hash})` });
    console.log(`feature ${saved.id}: hash=${saved.hash} files=${saved.codeRefs.length} dods=${saved.dodIds.length}`);
    if (pr.removed.length || pr.drafted.length) console.log(formatPruneLine(pr));
    return;
  }

  // Снять с фичи отдельные файлы, не пересоздавая её: история и DoD остаются.
  if (sub === 'unref') {
    const id = String(args.id && args.id !== true ? args.id : (args._[1] || '')).trim();
    const files = [...(args.multi.file || []), ...(args.file && args.file !== true ? [args.file] : [])].map(normPath);
    if (!id || !files.length) die('feature unref: нужны --id <F-ID> и --file <path>');
    const feat = readFeature(root, id);
    if (!feat) die(`feature unref: фича ${id} не найдена`);
    const missing = files.filter((rel) => !feat.codeRefs.some((c) => normPath(c.file) === rel));
    if (missing.length) die(`feature unref: у ${id} нет codeRef [${missing.join(', ')}]`);
    const codeRefs = feat.codeRefs.filter((c) => !files.includes(normPath(c.file)));
    if (!codeRefs.length) die(`feature unref: у ${id} не останется файлов — сними фичу целиком: \`feature remove --id ${id}\``);
    appendPruneLog(root, { kind: 'coderef_removed', target: id, reason: 'feature unref', hash: feat.hash || null, data: { files } });
    const saved = writeFeature(root, { ...feat, codeRefs });
    syncSourcesSnapshot(root, { rehash: true });
    const pr = rebuildGraph(root);
    syncFactoryEvent(root, 'armory.feature', 'explorer', null, { id: saved.id, hash: saved.hash, summary: `feature unref ${saved.id}: -[${files.join(', ')}]` });
    console.log(`feature ${saved.id}: hash=${saved.hash} files=${saved.codeRefs.length} (снято: ${files.join(', ')})`);
    if (pr.removed.length || pr.drafted.length) console.log(formatPruneLine(pr));
    return;
  }

  if (sub === 'remove') {
    const id = String(args.id && args.id !== true ? args.id : (args._[1] || '')).trim();
    if (!id) die('feature remove: нужен --id <F-ID>');
    const p = armoryPaths(root);
    const feat = readFeature(root, id);
    if (!feat) die(`feature remove: фича ${id} не найдена`);
    const activeTasks = listActiveTasks(root);
    const keepDod = Boolean(args['keep-dod']);
    const dodIds = new Set(feat.dodIds || []);
    const baselineDoc = readJson(p.baselineIndex, { schemaVersion: ARMORY_SCHEMA_VERSION, updatedAt: nowIso(), criteria: [] });
    const ownDods = (baselineDoc.criteria || []).filter((c) => dodIds.has(c.id) || c.featureId === id);
    const otherFeatures = listFeatures(root).filter((f) => f.id !== id);
    const sharedDods = ownDods.filter((c) => otherFeatures.some((f) => (f.dodIds || []).includes(c.id)));
    const blocking = activeTasks.filter((t) => (t.blastRadius || []).some((x) => dodIds.has(x)) || (t.dodIds || []).some((x) => dodIds.has(x)));
    if (blocking.length && !args.force) {
      die(`feature remove: на DoD фичи ${id} ссылаются активные задачи [${blocking.map((t) => t.id).join(', ')}]; закрой их или --force`);
    }
    // Файл фичи и её DoD уходят в журнал prune целиком, чтобы снятие можно было восстановить.
    appendPruneLog(root, { kind: 'feature_removed', target: id, reason: 'feature remove', hash: feat.hash || null, data: feat });
    fs.unlinkSync(path.join(p.featuresDir, `${id}.json`));
    if (!keepDod) {
      const drop = ownDods.filter((c) => !sharedDods.includes(c));
      for (const c of drop) appendPruneLog(root, { kind: 'dod_removed', target: c.id, reason: `вместе с фичей ${id}`, data: c });
      if (drop.length) {
        baselineDoc.criteria = baselineDoc.criteria.filter((c) => !drop.includes(c));
        baselineDoc.updatedAt = nowIso();
        writeJson(p.baselineIndex, baselineDoc);
      }
    }
    const { manualEdges } = readActiveEdges(root);
    for (const e of manualEdges.filter((x) => x.from === id || x.to === id)) {
      appendEdgeRecord(root, { op: 'unlink', from: e.from, to: e.to, kind: e.kind, source: 'manual' });
    }
    syncSourcesSnapshot(root, { rehash: true });
    const pr = rebuildGraph(root);
    console.log(`feature remove: ${id} (dods=${keepDod ? 'оставлены' : ownDods.length - sharedDods.length}${sharedDods.length ? `, общие с другими фичами: ${sharedDods.map((c) => c.id).join(',')}` : ''})`);
    if (pr.removed.length || pr.drafted.length) console.log(formatPruneLine(pr));
    return;
  }

  die(`feature: неизвестная подкоманда ${sub}`);
}

// ---------- Role Merge (`armory roles merge|show`) ----------

export function cmdRoles(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  ensureArmoryLayout(root);
  const sub = args._[0] || 'show';

  if (sub === 'show') {
    const cur = readRolesMerge(root);
    if (!cur) {
      console.log('roles: Role Merge ещё не выполнен (`armory roles merge`)');
      return;
    }
    const rows = Object.values(cur.mergedRoles || {}).map((m) =>
      `- ${m.role} <- [${m.absorbedProjectRoles.join(', ') || '—'}]: ${m.workflowFocus} | rules=${m.injectedRules.length}`);
    console.log(formatArmoryXml('roles', {
      workflow: cur.workflowOwner,
      fallback: cur.fallbackWorkflow,
      hash: cur.hash || '',
      external: cur.externalRoles.join(','),
    }, rows.join('\n')));
    return;
  }

  if (sub === 'merge') {
    const docPaths = [...(args.multi.doc || []).map(normPath)];
    if (docPaths.length === 0) {
      for (const cand of ['doc/roles.md', 'orchestrators/rules.md', '.agents/skills/bench-dev/SKILL.md']) {
        if (isFile(path.join(root, cand))) docPaths.push(cand);
      }
    }
    const sourceDocs = docPaths
      .filter((d) => isFile(path.join(root, d)))
      .map((d) => ({ path: d, sha256: sha256File(path.join(root, d)) || '' }));

    const hasQncRoles = isFile(path.join(root, 'doc', 'roles.md'));
    const mergedRoles = {
      coordinator: {
        role: 'coordinator',
        absorbedProjectRoles: hasQncRoles ? ['lead', 'analyst'] : ['lead'],
        workflowFocus: 'Разведка, нарезка slices, брифы slice plan и эскалация ambiguity; при активном Armory ведёт воркфлоу Armory',
        injectedRules: hasQncRoles
          ? ['Не читать audit/ и чужие runs/', 'При противоречии ТЗ — escalation ambiguity / HITL, не угадывать', 'Детальный план каждого слайса писать через slice plan до ready/doing']
          : ['Детальный план каждого слайса писать через slice plan до ready/doing'],
      },
      explorer: {
        role: 'explorer',
        absorbedProjectRoles: hasQncRoles ? ['analyst'] : [],
        workflowFocus: 'Усыновление L1/L2/L3, поиск orphans/debt и привязка якорей без правки src/',
        injectedRules: hasQncRoles
          ? ['Не читать audit/ и чужие runs/ (только свой прогон или открытые отчёты стенда)']
          : [],
      },
      proposer: {
        role: 'proposer',
        absorbedProjectRoles: hasQncRoles ? ['lead', 'analyst'] : ['lead'],
        workflowFocus: 'Формальные DoD, связь с global Canon, расчёт blast radius до старта кода',
        injectedRules: hasQncRoles
          ? ['Требования из spec*/ нельзя редуцировать или переписывать под реализацию']
          : [],
      },
      dev: {
        role: 'dev',
        absorbedProjectRoles: hasQncRoles ? ['developer', 'designer'] : ['developer'],
        workflowFocus: 'Реализация hot-слайсов строго в scope по брифу, JSDoc и прогон проб',
        injectedRules: hasQncRoles
          ? ['Строго без audit/ и чужих прогонов', 'Токены темы, JSDoc по делу, base: "./" и data.json без заглушек']
          : ['Сверять детали с первоисточником при нехватке параметров в slice brief'],
      },
      diffuser: {
        role: 'diffuser',
        absorbedProjectRoles: hasQncRoles ? ['tester', 'techwriter'] : ['tester'],
        workflowFocus: 'Двухтактная проверка DoD/Canon, прокликивание, оформление вердикта/меты и archive',
        injectedRules: hasQncRoles
          ? ['Живая приёмка с кадрами/пробами + verdict.md + meta.json с skills: ["armory"] + docker down при full']
          : ['Не править src/ напрямую в diffuser — возвращать через armory reject'],
      },
      architect: {
        role: 'architect',
        absorbedProjectRoles: ['architect'],
        workflowFocus: 'Единственная роль для изменения armory_spec/canon/** и рехеша при --lock-sessions',
        injectedRules: ['Перед правкой Canon убедиться, что нет чужих busy-сессий или заблокировать через --lock-sessions'],
      },
    };

    for (const rawAbsorb of args.multi.absorb || []) {
      const [rName = '', listRaw = ''] = String(rawAbsorb).split('=');
      const rKey = rName.trim();
      if (mergedRoles[rKey] && listRaw) {
        mergedRoles[rKey].absorbedProjectRoles = listRaw.split(',').map((x) => x.trim()).filter(Boolean);
      }
    }
    for (const rawRule of args.multi.rule || []) {
      const [rName = '', text = ''] = String(rawRule).split('=');
      const rKey = rName.trim();
      if (mergedRoles[rKey] && text.trim()) {
        mergedRoles[rKey].injectedRules = [...new Set([...mergedRoles[rKey].injectedRules, text.trim()])];
      }
    }

    const externalRoles = (args.multi.external && args.multi.external.length)
      ? args.multi.external.flatMap((x) => String(x).split(',').map((s) => s.trim()).filter(Boolean))
      : (hasQncRoles ? ['auditor', 'judge'] : []);

    const saved = writeRolesMerge(root, {
      workflowOwner: 'armory',
      fallbackWorkflow: 'project',
      forcePromptSwitch: true,
      sourceDocs,
      externalRoles,
      mergedRoles,
    });
    if (isFile(armoryPaths(root).sourcesFile)) syncSourcesSnapshot(root, { rehash: true });
    syncFactoryEvent(root, 'armory.roles', 'coordinator', null, { hash: saved.hash, docs: sourceDocs.length, summary: `role merge #${saved.hash}` });
    console.log(`roles merge: hash=${saved.hash} sourceDocs=${sourceDocs.length} merged=${Object.keys(mergedRoles).length} external=[${externalRoles.join(',')}]`);
    return;
  }

  die(`roles: неизвестная подкоманда ${sub}`);
}

// ---------- 3-уровневое усыновление проекта (`armory adopt`) ----------

export function cmdAdopt(args) {
  const root = resolveArmoryRoot(process.cwd(), args.dir);
  const p = ensureArmoryLayout(root);
  const levelRaw = String(args.level && args.level !== true ? args.level : 'all').toLowerCase();
  const levels = levelRaw === 'all' ? ['1', '2', '3'] : levelRaw.split(',').map((x) => x.trim());
  const report = [];

  if (levels.includes('1')) {
    const canonRes = syncCanonHashes(root);
    let roles = readRolesMerge(root);
    if (!roles) {
      cmdRoles({ _: ['merge'], multi: {}, dir: args.dir });
      roles = readRolesMerge(root);
    }
    report.push(`L1(Canon+RoleMerge): canon=${canonRes.rules.length} rootHash=${canonRes.rootHash} | rolesHash=${roles?.hash || '—'} external=[${(roles?.externalRoles || []).join(',')}]`);
  }

  if (levels.includes('2')) {
    const features = listFeatures(root);
    const snap = syncSourcesSnapshot(root, { rehash: Boolean(args.rehash || args['rehash-sources'] || !isFile(p.sourcesFile)) });
    const triad = syncTriadGraph(root);
    const orphans = triad.nodes.filter((n) => n.slice === 'code_scope' && n.status === 'orphan').length;
    report.push(`L2(Code+Features+DoD): features=${features.length} edges=${triad.edges.length}(#${triad.edgesHash}) sources=${Object.keys(snap.files).length} marker=${snap.coherenceState} orphans=${orphans}`);
  }

  if (levels.includes('3')) {
    const canon = readCanon(root);
    const hasAuditIsolation = canon.rules.some((r) => r.id === 'CANON-AUDIT-ISOLATION');
    const explicitRun = args.run && args.run !== true ? path.resolve(root, String(args.run)) : null;
    const adoptedEntries = [];

    if (explicitRun && isDir(explicitRun)) {
      const meta = readJson(path.join(explicitRun, 'meta.json'), null);
      const jPath = path.join(explicitRun, '.factory', 'journal.jsonl');
      const events = isFile(jPath) ? readJsonl(jPath) : [];
      const relRun = normPath(path.relative(root, explicitRun));
      const entry = {
        at: nowIso(),
        source: relRun,
        kind: 'run_telemetry',
        model: meta?.model || null,
        driver: meta?.driver || null,
        skills: meta?.skills || [],
        eventsCount: events.length,
        hasVerdict: isFile(path.join(explicitRun, 'verdict.md')),
      };
      adoptedEntries.push(entry);
    } else if (!hasAuditIsolation && isDir(path.join(root, '.factory'))) {
      const jPath = path.join(root, '.factory', 'journal.jsonl');
      const events = isFile(jPath) ? readJsonl(jPath) : [];
      adoptedEntries.push({
        at: nowIso(),
        source: '.factory/journal.jsonl',
        kind: 'project_factory_journal',
        eventsCount: events.length,
      });
    } else if (isFile(path.join(root, 'reports', 'index.json'))) {
      const idx = readJson(path.join(root, 'reports', 'index.json'), { runs: [] });
      adoptedEntries.push({
        at: nowIso(),
        source: 'reports/index.json',
        kind: 'aggregated_reports',
        runsCount: (idx.runs || []).length,
        note: 'CANON-AUDIT-ISOLATION: сырые чужие runs/ не читаются, взят агрегат отчётов',
      });
    }

    for (const item of adoptedEntries) appendJsonl(p.adoptedRunsFile, item);
    report.push(`L3(Telemetry+Meta): entries=${adoptedEntries.length} -> armory_spec/history/adopted-runs.jsonl${hasAuditIsolation && !explicitRun ? ' (соблюдена изоляция CANON-AUDIT-ISOLATION)' : ''}`);
  }

  console.log(formatArmoryXml('adopt', { levels: levels.join(','), look: 'armory_spec/graph/triad.json' }, report.join('\n')));
}
