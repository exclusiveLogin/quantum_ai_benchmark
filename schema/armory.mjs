/**
 * @fileoverview Схемы данных оверлея Armory Specs (Zod).
 *
 * Разделение уровней:
 *   - шаримый слой проекта `armory_spec/` (canon, graph, baseline, tasks, goals, history, codemode);
 *   - индивидуальный runtime `.armory/` (sessions, state/failures, bus, rsi, tick);
 *   - переносимое ядро не зависит от QNC-специфики (`audit/`, `runs/`, `.factory/`).
 */
import { z } from 'zod';

export const ARMORY_SCHEMA_VERSION = '1';

export const ArmoryRole = z.enum([
  'coordinator',
  'explorer',
  'proposer',
  'dev',
  'diffuser',
  'architect',
  'auditor',
]);

export const ArmoryHarness = z.enum(['cursor', 'opencode', 'claude', 'cli']);
export const ArmoryProfile = z.enum(['strict', 'balanced', 'relaxed', 'normal']).transform((value) => (
  value === 'balanced' || value === 'relaxed' ? 'normal' : value
));
/** Статус жизненного цикла сессии: busy (в работе), stopped (остановлена штатно), blocked (заблокирована сверху/гейтом). */
export const SessionStatus = z.enum(['busy', 'stopped', 'blocked']);
export const TaskPhase = z.enum(['propose', 'implement', 'diffuse', 'baseline', 'archived']);
export const TaskReadiness = z.enum(['cold', 'warm', 'hot']);
export const GateMode = z.enum(['confirm', 'auto']);
export const CoverageKind = z.enum(['full', 'partial', 'manual']);

/**
 * Правило верхнего уровня Canon (`CANON-*`).
 * Для неизмеримых общесистемных инвариантов используется `scope: ['global']`.
 */
export const CanonRule = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  statement: z.string().min(1),
  scope: z.array(z.string().min(1)).min(1),
  docs: z.array(z.string().min(1)).default([]),
  /** Явный домен правила; без него домен берётся из ссылающихся фич, иначе `global`. */
  domain: z.string().min(1).optional(),
  protected: z.literal(true).default(true),
  probeRef: z.string().nullable().default(null),
  hash: z.string().nullable().default(null),
});

export const CanonShardRef = z.object({
  path: z.string().min(1),
  hash: z.string().min(1),
});

export const CanonFile = z.object({
  schemaVersion: z.string().min(1).default(ARMORY_SCHEMA_VERSION),
  rootHash: z.string().nullable().default(null),
  shards: z.array(CanonShardRef).default([]),
  rules: z.array(CanonRule).default([]),
});

/**
 * Критерий готовности DoD, привязанный к требованию (Feature) и области кода (scope).
 * Проба может покрывать принцип частично (`partial`) или требовать ручного согласования (`manual`).
 */
export const DoDCriterion = z.object({
  id: z.string().min(1),
  featureId: z.string().min(1),
  statement: z.string().min(1),
  coverage: CoverageKind.default('full'),
  reviewScope: z.array(z.string().min(1)).default([]),
  scope: z.array(z.string().min(1)).default([]),
  probeRef: z.string().nullable().default(null),
  shadowedBy: z.string().nullable().default(null),
  /** Чем проверяется. Пустое поле выводится при чтении, в старых файлах его нет. */
  kind: z.enum(['probe', 'lint', 'verbal']).optional(),
  /** Обещание или «сейчас так работает». */
  basis: z.enum(['promise', 'characterization']).optional(),
  /** Свидетельство «красный на hot, зелёный на приёмке». Пишется на archive, не руками. */
  redGreen: z.boolean().optional(),
  /** Слова из закрытого словаря сигналов. Пустой список — сигнал не задан. */
  signals: z.array(z.string().min(1)).default([]),
  // Подтверждение приёмки по критерию (для защиты от потери DoD слабыми моделями):
  verified: z.boolean().default(false),
  verifiedBy: z.string().nullable().default(null),
  verifyNote: z.string().default(''),
  // Происхождение при SLAM-усыновлении Orphans (planned | investigated | wild):
  origin: z.enum(['planned', 'investigated', 'wild']).default('planned'),
  /** Проба не делит порт, файл и базу с соседними и может идти параллельно. */
  isolated: z.boolean().default(false),
});

/** Пошаговая инструкция лида для fresh-исполнителя внутри слайса. */
export const SliceStep = z.object({
  order: z.number().int().min(1),
  target: z.string().min(1),
  action: z.string().min(1),
  check: z.string().default(''),
});

/** Подзадача (блок) при нарезке таски на старте реализации — источник проекции `board`. */
export const TaskSlice = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  scope: z.array(z.string().min(1)).default([]),
  dodIds: z.array(z.string().min(1)).default([]),
  parallelizable: z.boolean().default(false),
  /** Слайс не пересекается с другими по scope. Пересечение снимает метку. */
  isolated: z.boolean().default(false),
  /** Слайс готов к передаче наружу: бриф, scope, DoD и пробы. */
  handoff: z.boolean().default(false),
  dependsOn: z.array(z.string().min(1)).default([]),
  status: z.enum(['todo', 'doing', 'review', 'done', 'blocked']).default('todo'),
  assigneeRole: ArmoryRole.default('dev'),
  // Инженерный бриф лида для fresh/слабого исполнителя (Deep Lead Plans -> Cheap Dev Executes):
  goal: z.string().default(''),
  anchors: z.array(z.string().min(1)).default([]),
  contracts: z.array(z.string().min(1)).default([]),
  pitfalls: z.array(z.string().min(1)).default([]),
  steps: z.array(SliceStep).default([]),
  verifyCmd: z.string().default(''),
  briefFile: z.string().nullable().default(null),
});

/** Решение HITL или отчёт об ослеплении пробы при диффузии. */
export const ShadowReportEntry = z.object({
  baselineProbe: z.string().min(1),
  baselineDodId: z.string().min(1),
  replacedByProbe: z.string().min(1),
  newDodId: z.string().min(1),
  reason: z.string().min(1),
  approvedBy: z.enum(['auto_coexist', 'hitl']).default('auto_coexist'),
  at: z.string().min(1),
});

/** Открытая неоднозначность на прогреве: пока не закрыта ответом, задача не проходит в hot. */
export const OpenQuestion = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  checkedSources: z.array(z.string().min(1)).default([]),
  answer: z.string().default(''),
  resolved: z.boolean().default(false),
});

/**
 * Решение человека (HITL) в мете задачи и в сессии.
 * `source=operator` пишет только хук промпта по тексту сообщения оператора; флаги CLI агента пишут `agent`.
 * Гейт push и выравнивание печати фичи верят только `operator`: запись агента — след, а не разрешение.
 * `evidence` у `seal_accept` — sha256 путей фичи на момент решения: принято ровно то, что видел оператор.
 */
export const HitlDecision = z.object({
  at: z.string().min(1),
  kind: z.enum(['gate_implement', 'dod_conflict', 'shadow_approve', 'canon_escalation', 'question_answer', 'slam_wild', 'push', 'seal_accept']),
  decision: z.string().min(1),
  target: z.string().nullable().default(null),
  note: z.string().default(''),
  source: z.enum(['operator', 'agent']).default('agent'),
  evidence: z.record(z.string(), z.string()).optional(),
});

/**
 * Открытый вопрос Армори оператору («отметить как сверенные?», «разрешить push?»).
 * Факты и улики считает движок, а не агент. Ответ «да» принимает только хук промпта,
 * и только следующим сообщением: любой другой ответ снимает вопрос.
 * `evidence` у сверки: фича → путь → sha256 на момент вопроса.
 */
export const HitlAsk = z.object({
  n: z.number().int().min(1),
  kind: z.enum(['seal_accept', 'push']),
  targets: z.array(z.string().min(1)).min(1),
  evidence: z.record(z.string(), z.record(z.string(), z.string())).optional(),
  question: z.string().min(1),
  at: z.string().min(1),
});

/** Метаданные задачи (`armory_spec/tasks/<id>/meta.json`). */
export const TaskMeta = z.object({
  schemaVersion: z.string().min(1).default(ARMORY_SCHEMA_VERSION),
  id: z.string().min(1),
  title: z.string().min(1),
  phase: TaskPhase.default('propose'),
  readiness: TaskReadiness.default('cold'),
  paused: z.boolean().default(false),
  dropped: z.boolean().default(false),
  featureRefs: z.array(z.string().min(1)).default([]),
  dodIds: z.array(z.string().min(1)).default([]),
  scope: z.array(z.string().min(1)).default([]),
  canonRefs: z.array(z.string().min(1)).default([]),
  blastRadius: z.array(z.string().min(1)).default([]),
  investigatedSources: z.array(z.string().min(1)).default([]),
  openQuestions: z.array(OpenQuestion).default([]),
  slices: z.array(TaskSlice).default([]),
  hitlDecisions: z.array(HitlDecision).default([]),
  shadowedReport: z.array(ShadowReportEntry).default([]),
  /** Родительская задача для итерации `reopen` (`T1.r2` -> `T1`). */
  parentTask: z.string().min(1).nullable().default(null),
  /** Ключ драфта из `drafts/tasks.jsonl`, из которого заведена задача. */
  sourceDraft: z.string().min(1).nullable().default(null),
  /** Коммит чистого дерева в момент перехода в hot. Пусто, пока ready не прошёл. */
  readyAt: z.string().nullable().default(null),
  /** Хеш и код выхода проб на переходе в hot. */
  probeEvidence: z.array(z.object({
    probe: z.string().min(1),
    probeHash: z.string().min(1),
    exitCode: z.number().int(),
    klass: z.enum(['pass', 'fail', 'probe_error']),
  })).default([]),
  /** Где остановился `accept` и на каком отпечатке проб. */
  acceptCursor: z.object({
    fingerprint: z.string().min(1),
    step: z.enum(['probes', 'confirm', 'archive']),
  }).nullable().default(null),
  updatedAt: z.string().min(1),
});

/** Активная локальная сессия окна/воркера (`.armory/sessions/<sessionId>.json`). */
export const ArmorySession = z.object({
  schemaVersion: z.string().min(1).default(ARMORY_SCHEMA_VERSION),
  sessionId: z.string().min(1),
  harness: ArmoryHarness.default('cli'),
  role: ArmoryRole.default('coordinator'),
  status: SessionStatus.default('busy'),
  statusReason: z.string().default(''),
  blockedBy: z.string().nullable().default(null),
  taskId: z.string().nullable().default(null),
  phase: TaskPhase.nullable().default(null),
  profile: ArmoryProfile.default('balanced'),
  strict: z.boolean().default(false),
  gates: GateMode.default('auto'),
  activeSkill: z.string().nullable().default(null),
  seq: z.number().int().min(0).default(0),
  injectedSeq: z.number().int().min(0).default(0),
  canonHash: z.string().nullable().default(null),
  seenCanon: z.array(z.string()).default([]),
  overridesHash: z.string().nullable().default(null),
  lastBusAt: z.string().nullable().default(null),
  tickCount: z.number().int().min(0).default(0),
  editsSinceLastRun: z.number().int().min(0).default(0),
  startedAt: z.string().min(1),
  lastCheckAt: z.string().nullable().default(null),
  lastJournalAt: z.string().nullable().default(null),
  lastCompactAt: z.string().nullable().default(null),
  /** Решения оператора, живущие до `session end` (разрешённые ветки push). */
  hitlDecisions: z.array(HitlDecision).default([]),
  /** Вопросы Армори, ждущие ответа оператора следующим сообщением. */
  hitlAsks: z.array(HitlAsk).default([]),
});

/** Каскадный кодовый якорь `idom entry` (без дублирования словаря по всему поддереву). */
export const CodeAnchorRef = z.object({
  id: z.string().min(1),
  file: z.string().min(1),
  line: z.number().int().min(1).default(1),
  level: z.enum(['module', 'class', 'function']).default('module'),
  symbol: z.string().min(1),
  scope: z.string().nullable().default(null),
  feature: z.string().nullable().default(null),
  dod: z.array(z.string().min(1)).default([]),
  extern: z.array(z.string().min(1)).default([]),
  parentAnchor: z.string().nullable().default(null),
  sigHash: z.string().default(''),
  ctxHash: z.string().default(''),
});

/** Узел файловой ментальной карты Триады (`armory_spec/graph/triad.json` и `domains/<domain>.json`). */
export const TriadNode = z.object({
  id: z.string().min(1),
  slice: z.enum(['canon', 'features_dod', 'tasks', 'code_scope']),
  title: z.string().min(1),
  status: z.enum(['baseline', 'orphan', 'debt', 'void', 'active', 'archived']).default('active'),
  scope: z.array(z.string().min(1)).default([]),
  docs: z.array(z.string().min(1)).default([]),
  parentId: z.string().nullable().default(null),
  domain: z.string().nullable().default(null),
  anchor: CodeAnchorRef.nullable().default(null),
});

export const TriadEdge = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  kind: z.enum([
    'scope', 'implements', 'verifies', 'depends_on', 'touches',
    'grounds', 'idom', 'extern', 'adopted_from', 'belongs_to',
  ]),
});

/** Привязка Merkle-фичи к исходному файлу и его SHA-256 хешу. */
export const FeatureCodeRef = z.object({
  file: z.string().min(1),
  anchorId: z.string().nullable().default(null),
  symbol: z.string().nullable().default(null),
  fileHash: z.string().default(''),
});

/** Отдельный Merkle-файл фичи (`armory_spec/features/<F-ID>.json`). */
export const FeatureFile = z.object({
  schemaVersion: z.string().min(1).default(ARMORY_SCHEMA_VERSION),
  id: z.string().min(1),
  title: z.string().min(1),
  domain: z.string().min(1).default('core'),
  status: z.enum(['active', 'baseline', 'orphan', 'deprecated']).default('baseline'),
  origin: z.enum(['planned', 'investigated', 'wild', 'adopted']).default('adopted'),
  summary: z.string().default(''),
  canonRefs: z.array(z.string().min(1)).default([]),
  docs: z.array(z.string().min(1)).default([]),
  dodIds: z.array(z.string().min(1)).default([]),
  codeRefs: z.array(FeatureCodeRef).default([]),
  dependsOn: z.array(z.string().min(1)).default([]),
  signals: z.array(z.string().min(1)).default([]),
  hash: z.string().nullable().default(null),
  updatedAt: z.string().min(1),
});

/** Строка журнала/списка рёбер Триады (`armory_spec/graph/edges.jsonl`). */
export const EdgeRecord = z.object({
  op: z.enum(['link', 'unlink']).default('link'),
  from: z.string().min(1),
  to: z.string().min(1),
  kind: TriadEdge.shape.kind,
  source: z.enum(['manual', 'triad']).default('manual'),
  meta: z.record(z.string(), z.unknown()).default({}),
  /** Время есть только у ручных рёбер: производные (`source: triad`) пересобираются детерминированно. */
  ts: z.string().min(1).optional(),
});

/** Карта SHA-256 хешей размеченных исходников и маркеры когеренции (`armory_spec/graph/sources.json`). */
export const SourceHashEntry = z.object({
  sha256: z.string().min(1),
  kind: z.enum(['code', 'doc', 'role', 'probe', 'override']).default('code'),
  refs: z.array(z.string().min(1)).default([]),
});

export const SourcesIndex = z.object({
  schemaVersion: z.string().min(1).default(ARMORY_SCHEMA_VERSION),
  updatedAt: z.string().min(1),
  coherenceState: z.enum(['clean', 'drifted', 'stale']).default('clean'),
  sourcesRootHash: z.string().nullable().default(null),
  featuresRootHash: z.string().nullable().default(null),
  edgesHash: z.string().nullable().default(null),
  roleMergeHash: z.string().nullable().default(null),
  files: z.record(z.string(), SourceHashEntry).default({}),
  driftedFiles: z.array(z.string().min(1)).default([]),
});

/**
 * Frontmatter командного оверрайда (`armory_spec/overrides/**.md`, `tasks/<id>/overrides/**.md`).
 * `mode: replace` отбрасывает слои того же типа с уровней каскада ниже; `exclude`/`include` — globs оптики
 * (читаются только из `traversal.md`).
 */
export const OverrideFront = z.object({
  mode: z.enum(['merge', 'replace']).default('merge'),
  exclude: z.array(z.string().min(1)).default([]),
  include: z.array(z.string().min(1)).default([]),
}).passthrough();

/** Запись слияния проектных ролей в роль Armory (`armory_spec/roles.json`). */
export const RoleMergeEntry = z.object({
  role: ArmoryRole,
  absorbedProjectRoles: z.array(z.string().min(1)).default([]),
  workflowFocus: z.string().default(''),
  injectedRules: z.array(z.string().min(1)).default([]),
});

export const RoleMergeFile = z.object({
  schemaVersion: z.string().min(1).default(ARMORY_SCHEMA_VERSION),
  updatedAt: z.string().min(1),
  workflowOwner: z.literal('armory').default('armory'),
  fallbackWorkflow: z.literal('project').default('project'),
  forcePromptSwitch: z.boolean().default(true),
  sourceDocs: z.array(z.object({
    path: z.string().min(1),
    sha256: z.string().min(1),
  })).default([]),
  externalRoles: z.array(z.string().min(1)).default([]),
  mergedRoles: z.record(z.string(), RoleMergeEntry).default({}),
  hash: z.string().nullable().default(null),
});

export const TriadDomainRef = z.object({
  file: z.string().min(1),
  hash: z.string().min(1),
  nodeCount: z.number().int().min(0).default(0),
  edgeCount: z.number().int().min(0).default(0),
});

export const TriadDomainShard = z.object({
  schemaVersion: z.string().min(1).default(ARMORY_SCHEMA_VERSION),
  domain: z.string().min(1),
  updatedAt: z.string().min(1),
  hash: z.string().min(1),
  nodes: z.array(TriadNode).default([]),
  edges: z.array(TriadEdge).default([]),
});

export const TriadStats = z.object({
  nodes: z.number().int().min(0).default(0),
  edges: z.number().int().min(0).default(0),
  domains: z.number().int().min(0).default(0),
  features: z.number().int().min(0).default(0),
  canons: z.number().int().min(0).default(0),
  baselineDods: z.number().int().min(0).default(0),
  tasks: z.number().int().min(0).default(0),
  orphans: z.number().int().min(0).default(0),
});

export const TriadGraph = z.object({
  schemaVersion: z.string().min(1).default(ARMORY_SCHEMA_VERSION),
  updatedAt: z.string().min(1),
  rootHash: z.string().nullable().default(null),
  nodesHash: z.string().nullable().default(null),
  featuresHash: z.string().nullable().default(null),
  edgesHash: z.string().nullable().default(null),
  sourcesRootHash: z.string().nullable().default(null),
  coherenceState: z.enum(['clean', 'drifted', 'stale']).default('clean'),
  stats: TriadStats.optional(),
  features: z.record(z.string(), z.string()).default({}),
  domains: z.record(z.string(), TriadDomainRef).default({}),
  nodes: z.array(TriadNode).optional(),
  edges: z.array(TriadEdge).optional(),
});

/** Элемент системы боли — сигнал сбоя или конфликта (`failures.json`). */
export const FailureItem = z.object({
  testId: z.string().min(1),
  probe: z.string().min(1),
  signalKind: z.enum(['probe_fail', 'conflict', 'probe_error']).default('probe_fail'),
  scope: z.array(z.string().min(1)).default([]),
  dodId: z.string().nullable().default(null),
  featureId: z.string().nullable().default(null),
  reviewScope: z.array(z.string().min(1)).default([]),
  expected: z.string().default(''),
  actual: z.string().default(''),
});

export const FailuresReport = z.object({
  schemaVersion: z.string().min(1).default(ARMORY_SCHEMA_VERSION),
  taskId: z.string().min(1),
  checkedAt: z.string().min(1),
  layer: z.enum(['task', 'all']).default('task'),
  stale: z.boolean().default(false),
  staleReason: z.string().default(''),
  staleAt: z.string().nullable().default(null),
  passed: z.number().int().min(0),
  failed: z.number().int().min(0),
  failures: z.array(FailureItem).default([]),
});

/** Проектный конфиг оверлея (`armory_spec/config.json`). */
export const ArmoryConfig = z.object({
  schemaVersion: z.string().min(1).default(ARMORY_SCHEMA_VERSION),
  defaultProfile: ArmoryProfile.default('balanced'),
  defaultGates: GateMode.nullable().default(null),
  /**
   * При `override: true` конфиг жёстко блокирует переключение профиля из промпта/CLI
   * (предохранитель для слабых моделей); при `false` конфиг перебивает только дефолт хуков,
   * но уступает явной просьбе переключить режим.
   */
  override: z.boolean().default(false),
  /** Требование детального пошагового плана для dev (`steps` + `goal`) на гейте `ready`: strict | always | off. */
  requireDevPlan: z.enum(['strict', 'always', 'off']).default('strict'),
  slamDefault: z.enum(['ask', 'investigate', 'wild']).default('ask'),
  /** Пути, которые не мешают чистой точке ready. Модель этот список не расширяет. */
  cleanCheck: z.object({
    ignore: z.array(z.string()).default([]),
  }).default({ ignore: [] }),
  adoption: z.object({
    maxPerTask: z.number().int().min(0).default(2),
    reofferChurn: z.number().int().min(1).default(5),
    churnWindowDays: z.number().int().min(1).default(90),
  }).default({ maxPerTask: 2, reofferChurn: 5, churnWindowDays: 90 }),
  dossier: z.object({
    budget: z.number().int().min(200).default(4000),
  }).default({ budget: 4000 }),
  /** Лимит одновременных isolated-проб. Пусто — число ядер минус один. */
  probes: z.object({
    concurrency: z.number().int().min(1).optional(),
  }).default({}),
  /** Какие markdown-файлы входят в граф документов. */
  docs: z.object({
    include: z.array(z.string()).default(['doc/**/*.md']),
    exclude: z.array(z.string()).default(['doc/archive/**']),
  }).default({ include: ['doc/**/*.md'], exclude: ['doc/archive/**'] }),
  /** Дополнительные точки входа, которые не считаются мёртвым кодом. */
  entryPoints: z.array(z.string()).default([]),
  zombie: z.object({
    windowDays: z.number().int().min(1).default(180),
  }).default({ windowDays: 180 }),
  /** Порог калибровки и шаблон fix-коммита. До порога веса не пишутся. */
  evolve: z.object({
    minOutcomes: z.number().int().min(1).default(30),
    fixPattern: z.string().default('^(?:fix(?:\\(.+\\))?!?:|revert(?:\\b|!?:))'),
  }).default({}),
});

/** Реестр инструментов RSI/codemode — минимум для проверки когеренции артефакт <-> тулинг. */
export const ToolRegistryEntry = z.object({
  id: z.string().min(1),
  script: z.string().min(1),
  artifactRef: z.string().min(1),
  visibility: z.enum(['shared', 'local']),
  platform: z.enum(['any', 'win32', 'linux', 'darwin']).default('any'),
  contract: z.string().default('exit 0 = PASS, exit != 0 = FAIL'),
  createdByRole: ArmoryRole.default('proposer'),
  createdAt: z.string().min(1),
});

/**
 * Проверка произвольного объекта Zod-схемой в едином формате стенда.
 *
 * @template T
 * @param {z.ZodType<T>} schema
 * @param {unknown} raw
 * @param {string} [label]
 * @returns {{ ok: boolean, issues: string[], data: T | null }}
 */
export function checkArmory(schema, raw, label = 'armory') {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, issues: [], data: parsed.data };
  const issues = parsed.error.issues.map((i) => `${label}: ${i.path.join('.') || '(root)'} — ${i.message}`);
  return { ok: false, issues, data: null };
}
