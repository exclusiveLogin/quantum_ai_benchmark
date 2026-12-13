// Hammer runtime probe: serves the PROD build via serve-lite and drives HARD interactions
// that my first probe skipped — canvas clicks (fire shockwave -> wave arc, line 158),
// node selection (selected-particle radius path, line 126/138), topology cycle, low particle
// count (degenerate clusters). Dumps EVERY console msg + pageerror with location.
// Proves whether the committed bundle can throw IndexSizeError at runtime. Teardown in finally.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const runDir = join(here, '..')
const PORT = 5199
const ORIGIN = `http://localhost:${PORT}/`

const msgs = []
const errs = []
const reqFail = []
const badResp = []

async function waitListen(port, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(`http://localhost:${port}/`); if (r.ok) return true } catch {}
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}

async function main() {
  const server = spawn(process.execPath, [join(runDir, 'scripts', 'serve-lite.mjs')], { cwd: runDir, stdio: 'ignore' })
  const listening = await waitListen(PORT)
  console.log('serve-lite listening: ' + listening)

  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })

  page.on('console', (m) => {
    const loc = m.location()
    msgs.push({ type: m.type(), text: m.text(), at: `${loc.url}:${loc.lineNumber}` })
  })
  page.on('pageerror', (e) => errs.push(String(e)))
  page.on('requestfailed', (r) => { if (r.failure()) reqFail.push(`${r.request().method()} ${r.url()} :: ${r.failure().errorText}`) })
  page.on('response', (r) => { if (r.status() >= 400) badResp.push(`${r.status()} ${r.url()}`) })

  try {
    await page.goto(ORIGIN, { waitUntil: 'networkidle' })
    const cv = page.locator('#scene-canvas')
    await cv.waitFor({ timeout: 10000 })
    await page.waitForTimeout(800)

    // hammer: cycle presets
    for (const p of await page.locator('.preset-btn').all()) { await p.click().catch(() => {}); await page.waitForTimeout(350) }
    // select each node row (selected-particle radius path)
    for (const row of await page.locator('.node-row').all()) { await row.click().catch(() => {}); await page.waitForTimeout(250) }
    // cycle topologies
    for (const t of await page.locator('.topo-card, .topo-btn, [data-topo]').all()) { await t.click().catch(() => {}); await page.waitForTimeout(200) }
    // set particle count low + high via any control labelled 60/400
    for (const b of await page.locator('.count-btn, .particle-btn, [data-count]').all()) { await b.click().catch(() => {}); await page.waitForTimeout(150) }
    // fire shockwaves by clicking the canvas at several points (wave arc path)
    const box = await cv.boundingBox()
    if (box) {
      for (let k = 0; k < 6; k++) {
        const x = box.x + box.width * (0.2 + 0.6 * ((k * 37) % 10) / 10)
        const y = box.y + box.height * (0.2 + 0.6 * ((k * 53) % 10) / 10)
        await page.mouse.click(Math.floor(x), Math.floor(y))
        await page.waitForTimeout(180)
      }
    }
    // let waves decay across the age=0..1 boundary and rAF run many frames
    for (let i = 0; i < 8; i++) { await page.waitForTimeout(300) }
    // theme + sound toggles
    await page.locator('.theme-btn').click().catch(() => {})
    await page.waitForTimeout(300)
    await page.locator('.sound-btn').click().catch(() => {})
    await page.waitForTimeout(400)
  } catch (e) {
    console.log('probe interaction error: ' + e.message)
  } finally {
    await browser.close()
    try { server.kill('SIGKILL') } catch {}
    try {
      const { execSync } = await import('node:child_process')
      try { execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${PORT} ^| findstr LISTENING') do taskkill /PID %a /F`, { stdio: 'ignore' }) } catch {}
    } catch {}
  }

  console.log('\n===== CONSOLE (all levels) =====')
  console.log(msgs.length ? msgs.map((m) => `[${m.type}] ${m.text}  @ ${m.at}`).join('\n') : '(empty)')
  console.log('\n===== pageerror =====')
  console.log(errs.length ? errs.join('\n') : '(empty)')
  console.log('\nfailed: ' + (reqFail.length ? reqFail.join(' | ') : '(none)'))
  console.log('badResp: ' + (badResp.length ? badResp.join(' | ') : '(none)'))
  console.log('\nRESULT: console=' + msgs.length + ' pageerrors=' + errs.length + ' reqFail=' + reqFail.length + ' badResp=' + badResp.length)
  process.exit(0)
}
main().catch((e) => { console.error('probe fatal:', e); process.exit(2) })
