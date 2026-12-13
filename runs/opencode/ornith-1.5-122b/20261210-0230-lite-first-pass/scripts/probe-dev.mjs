// Dev-launch probe: starts the REAL `npm run dev` (vite) — the "запуск" that prints console
// errors/warnings — loads it headlessly, hammers interactions, and dumps EVERY console line +
// pageerror with UNMINIFIED src file:line (vite sourcemaps). This is the lint-equivalent check.
// Teardowns vite process tree + port in finally.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const runDir = join(here, '..')
const PORT = 5188
const ORIGIN = `http://localhost:${PORT}/`

const msgs = []
const errs = []

async function waitListen(port, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(`http://localhost:${port}/`); if (r.ok) return true } catch {}
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}
function killTree(pid) {
  try { require('node:child_process').execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' }) } catch {}
}

async function main() {
  // clear any lingering listener
  try { const { execSync } = await import('node:child_process'); execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${PORT} ^| findstr LISTENING') do taskkill /PID %a /F`, { stdio: 'ignore' }) } catch {}
  const dev = spawn('npm run dev -- --port ' + PORT + ' --strictPort', { cwd: runDir, stdio: 'pipe', shell: true })
  dev.stderr.on('data', (d) => process.stdout.write('[vite-err] ' + d))
  const listening = await waitListen(PORT)
  console.log('vite dev listening: ' + listening)

  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.on('console', (m) => { const l = m.location(); msgs.push({ type: m.type(), text: m.text(), at: `${l.url}:${l.lineNumber}` }) })
  page.on('pageerror', (e) => errs.push(String(e)))

  try {
    await page.goto(ORIGIN, { waitUntil: 'networkidle', timeout: 60000 })
    const cv = page.locator('#scene-canvas')
    await cv.waitFor({ timeout: 15000 })
    await page.waitForTimeout(800)
    for (const p of await page.locator('.preset-btn').all()) { await p.click().catch(() => {}); await page.waitForTimeout(300) }
    for (const row of await page.locator('.node-row').all()) { await row.click().catch(() => {}); await page.waitForTimeout(220) }
    const box = await cv.boundingBox()
    if (box) for (let k = 0; k < 5; k++) { await page.mouse.click(Math.floor(box.x + box.width * 0.5), Math.floor(box.y + box.height * 0.5)); await page.waitForTimeout(180) }
    await page.locator('.theme-btn').click().catch(() => {})
    await page.waitForTimeout(300)
    for (let i = 0; i < 6; i++) await page.waitForTimeout(300)
  } catch (e) {
    console.log('probe interaction error: ' + e.message)
  } finally {
    await browser.close()
    try { dev.kill('SIGKILL') } catch {}
    killTree(dev.pid)
    try { const { execSync } = await import('node:child_process'); execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${PORT} ^| findstr LISTENING') do taskkill /PID %a /F`, { stdio: 'ignore' }) } catch {}
  }

  console.log('\n===== DEV CONSOLE (all levels, unminified) =====')
  console.log(msgs.length ? msgs.map((m) => `[${m.type}] ${m.text}\n    @ ${m.at}`).join('\n') : '(empty)')
  console.log('\n===== pageerror =====')
  console.log(errs.length ? errs.join('\n') : '(empty)')
  console.log('\nRESULT: console=' + msgs.length + ' pageerrors=' + errs.length)
  process.exit(0)
}
main().catch((e) => { console.error('probe fatal:', e); process.exit(2) })
