// Собственный каскад приёмки прогона (детерминированные ФАКТЫ, без оценок).
// Оставляет .verify/verify_<шаг>.json + verify_summary.json. Форма — по schema/verify.mjs.
// Средозависимое (браузер) проверяется в accept.mjs; здесь только то, что гоняется без браузера.
import { readFileSync, existsSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const runDir = join(here, '..')
const repoRoot = resolve(runDir, '..', '..', '..', '..')
const runRel = relative(repoRoot, runDir).split('\\').join('/')
const schemaVersion = '1'
const cascade = 'lite-facts-1'
const checkedAt = new Date().toISOString()
const verifyDir = join(runDir, '.verify')
mkdirSync(verifyDir, { recursive: true })

/** Зарегистрировать шаг: записать артефакт + накопить для сводки. */
const steps = []
function step(id, title, status, opts = {}) {
  const obj = {
    schemaVersion, run: runRel, step: id, checkedAt,
    status, how: opts.how ?? '', facts: opts.facts ?? [], problems: opts.problems ?? [],
    skip: status === 'skip' ? (opts.skip ?? 'без причины') : null,
  }
  writeFileSync(join(verifyDir, `verify_${id}.json`), JSON.stringify(obj, null, 2))
  steps.push(obj)
  return obj
}

// --- 1. сборка: двери build/lite существуют и dist собран ---
const pkg = JSON.parse(readFileSync(join(runDir, 'package.json'), 'utf8'))
const scripts = pkg.scripts || {}
const doorFacts = []
for (const d of ['build', 'lite', 'verify']) doorFacts.push(`${d}: ${scripts[d] ? 'есть' : 'нет'}`)
const distIndex = join(runDir, 'dist', 'index.html')
step('build', 'Двери и сборка', existsSync(distIndex) ? 'ok' : 'problem', {
  how: 'package.json scripts + dist/index.html',
  facts: [...doorFacts, `dist/index.html: ${existsSync(distIndex) ? 'есть' : 'нет'}`],
  problems: existsSync(distIndex) ? [] : ['dist/index.html отсутствует — сборка не выполнена'],
})

// --- 2. данные одним файлом data.json в корне ---
const dataPath = join(runDir, 'data.json')
let dataOk = false, dataFacts = [], dataProblems = []
try {
  const d = JSON.parse(readFileSync(dataPath, 'utf8'))
  dataFacts = [`data.json: есть`, `узлов: ${d.nodes?.length}`, `пресетов: ${d.presets?.length}`, `топологий: ${d.topologyCards?.length}`]
  dataOk = Array.isArray(d.nodes) && d.nodes.length === 8 && Array.isArray(d.presets) && d.presets.length === 4
  if (!dataOk) dataProblems.push('data.json не содержит 8 узлов и 4 пресета')
} catch (e) { dataProblems.push(`data.json не прочитан: ${e.message}`) }
step('data-json', 'data.json в корне прогона', dataOk ? 'ok' : 'problem', {
  how: 'read + JSON.parse data.json', facts: dataFacts, problems: dataProblems,
})

// --- 3. источник данных отделён от кода (≥4 JSON в src/data; разметка без вшитых значений) ---
const dataDir = join(runDir, 'src', 'data')
const jsonFiles = existsSync(dataDir) ? readdirSync(dataDir).filter((f) => f.endsWith('.json')) : []
const htmlIndex = readFileSync(distIndex, 'utf8')
const hardcodedHit = /0\.84|0\.77|1\.12/.test(htmlIndex) // напряжения из узлов не должны быть в разметке
step('data-source', 'Источник данных отделён', (!hardcodedHit && jsonFiles.length >= 4) ? 'ok' : 'problem', {
  how: 'src/data/*.json count + dist/index.html grep',
  facts: [`src/data JSON файлов: ${jsonFiles.length}`, `index.html содержит вшитое напряжение: ${hardcodedHit}`],
  problems: hardcodedHit ? ['index.html содержит значения данных'] : [],
})

// --- 4. форма: обязательные файлы прогона ---
const required = ['README.md', 'verdict.md', 'meta.json', join('.factory', 'journal.jsonl')]
const missing = required.filter((f) => !existsSync(join(runDir, f)))
step('form-files', 'Обязательные файлы формы', missing.length ? 'problem' : 'ok', {
  how: 'existsSync обязательных артефактов',
  facts: required.map((f) => `${f}: ${existsSync(join(runDir, f)) ? 'есть' : 'нет'}`),
  problems: missing.length ? [`нет: ${missing.join(', ')}`] : [],
})

// --- 5. ресурсы относительные (base './'): нет /assets в index.html + base './' в конфиге ---
const viteCfg = existsSync(join(runDir, 'vite.config.ts')) ? readFileSync(join(runDir, 'vite.config.ts'), 'utf8') : ''
const absAsset = /(?:src|href)=["']\/assets/.test(htmlIndex)
const baseRelative = /base\s*:\s*["']\.\//.test(viteCfg)
step('assets-relative', 'Относительные пути к ресурсам', (absAsset || !baseRelative) ? 'problem' : 'ok', {
  how: 'grep dist/index.html за /assets/ + vite.config.ts base',
  facts: [`абсолютных /assets ссылок: ${absAsset ? 'есть' : 'нет'}`, `vite base './': ${baseRelative ? 'да' : 'нет'}`],
  problems: absAsset ? ['index.html ссылается на /assets/ от корня'] : (!baseRelative ? ['vite.config.ts: base не относительный'] : []),
})

// --- 6. журнал прогона цел (factory-log check) ---
{
  const logPath = join(runDir, '..', '..', '..', '..', 'tools', 'factory-log.mjs')
  const r = spawnSync(process.execPath, [logPath, 'check'], { cwd: runDir, encoding: 'utf8' })
  const ok = r.status === 0
  step('journal', 'Журнал прогона цел', ok ? 'ok' : 'skip', {
    how: 'node tools/factory-log.mjs check',
    facts: [(ok ? 'check: ' : 'check FAILED: ') + (r.stdout || r.stderr || '').trim().split('\n').slice(0, 2).join(' | ')],
    problems: ok ? [] : [(r.stderr || r.stdout || '').trim()],
    skip: ok ? null : 'factory-log недоступен из среды',
  })
}

// --- сводка ---
const counts = steps.reduce(
  (a, s) => { a[s.status] = (a[s.status] || 0) + 1; return a },
  { ok: 0, problem: 0, skip: 0 },
)
const problems = steps.flatMap((s) => s.problems)
const summaryStatus = problems.length ? 'problem' : 'ok'
const summary = {
  schemaVersion, run: runRel, checkedAt, cascade,
  status: summaryStatus,
  steps, counts, problems,
}
writeFileSync(join(verifyDir, 'verify_summary.json'), JSON.stringify(summary, null, 2))
console.log(`verify: ${counts.ok} ok / ${counts.problem} problem / ${counts.skip} skip — ${join('.verify', 'verify_summary.json')}`)
if (problems.length) { console.log('проблемы:'); problems.forEach((p) => console.log('  - ' + p)) }
process.exit(problems.length ? 1 : 0)
