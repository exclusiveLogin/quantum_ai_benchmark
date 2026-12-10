// Decisive motion proof: the Scope CH1 channel pushes random impulses each frame, so its canvas
// ink MUST change over time if engine.step()/render are advancing. Static content => frozen.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const runDir = join(here, '..')
const PORT = 5199
const ORIGIN = `http://localhost:${PORT}/`

async function waitListen(port, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(`http://localhost:${port}/`); if (r.ok) return true } catch {}
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}

async function inkOfScope(page) {
  // find the scope canvas by its channel colours is fragile; instead read ALL canvases and return
  // the one whose ink varies most across samples (the scope/eq/load/spectrum all animate).
  return page.evaluate(() => Array.from(document.querySelectorAll('canvas')).map((c) => {
    try { const ctx = c.getContext('2d'); const d = ctx.getImageData(0, 0, c.width, c.height).data
      let s = 0; for (let j = 3; j < d.length; j += 4) if (d[j] > 12) s++; return s } catch { return 0 }
  }))
}

async function main() {
  try { const { execSync } = await import('node:child_process'); execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${PORT} ^| findstr LISTENING') do taskkill /PID %a /F`, { stdio: 'ignore' }) } catch {}
  const server = spawn(process.execPath, [join(runDir, 'scripts', 'serve-lite.mjs')], { cwd: runDir, stdio: 'ignore' })
  console.log('listening: ' + await waitListen(PORT))
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  let ok = false
  try {
    await page.goto(ORIGIN, { waitUntil: 'networkidle' })
    await page.locator('#scene-canvas').waitFor({ timeout: 10000 })
    // reduce then raise count to reproduce the exact scenario that used to freeze
    const set = (v) => page.locator('.slider', { hasText: 'Число частиц' }).locator('input')
      .evaluate((el, val) => { el.value = String(val); el.dispatchEvent(new Event('input', { bubbles: true })) }, v)
    await set(400); await page.waitForTimeout(400)
    await set(60); await page.waitForTimeout(400)

    const s1 = await inkOfScope(page); await page.waitForTimeout(250)
    const s2 = await inkOfScope(page); await page.waitForTimeout(250)
    const s3 = await inkOfScope(page)
    console.log('ink samples across 500ms:', JSON.stringify(s1))
    // any canvas whose ink changed between samples proves the frame loop is advancing
    const changedAny = s1.some((v, i) => v !== s2[i] || v !== s3[i])
    const allIdentical = s1.every((v, i) => v === s2[i] && v === s3[i])
    console.log(`changed canvases: ${s1.filter((v, i) => v !== s2[i] || v !== s3[i]).length} of ${s1.length}`)
    console.log(`all identical (frozen?): ${allIdentical}`)
    ok = changedAny && !allIdentical
    console.log('\nMOTION: ' + (ok ? 'animation advancing ✓' : '✗ appears frozen'))
  } finally {
    await browser.close()
    try { server.kill('SIGKILL') } catch {}
    try { const { execSync } = await import('node:child_process'); execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${PORT} ^| findstr LISTENING') do taskkill /PID %a /F`, { stdio: 'ignore' }) } catch {}
  }
  process.exit(ok ? 0 : 1)
}
main().catch((e) => { console.error('fatal:', e); process.exit(2) })
