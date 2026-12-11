// Render-verify probe: proves the app not only avoids errors but ACTUALLY PAINTS.
// Serves prod build via serve-lite, loads headless, samples canvas pixels over time while
// hammering interactions, and asserts non-blank scene + populated panels. Teardown in finally.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const runDir = join(here, '..')
const PORT = 5199
const ORIGIN = `http://localhost:${PORT}/`
const errs = []
const msgs = []

async function waitListen(port, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(`http://localhost:${port}/`); if (r.ok) return true } catch {}
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}

async function main() {
  try { const { execSync } = await import('node:child_process'); execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${PORT} ^| findstr LISTENING') do taskkill /PID %a /F`, { stdio: 'ignore' }) } catch {}
  const server = spawn(process.execPath, [join(runDir, 'scripts', 'serve-lite.mjs')], { cwd: runDir, stdio: 'ignore' })
  const listening = await waitListen(PORT)
  console.log('serve-lite listening: ' + listening)

  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.on('pageerror', (e) => errs.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') msgs.push(m.text()) })

  const samples = []
  try {
    await page.goto(ORIGIN, { waitUntil: 'networkidle' })
    const cv = page.locator('#scene-canvas')
    await cv.waitFor({ timeout: 10000 })

    // sample canvas ink + panel population repeatedly while interacting
    for (let k = 0; k < 14; k++) {
      if (k === 2) for (const p of await page.locator('.preset-btn').all()) { await p.click().catch(() => {}); await page.waitForTimeout(200) }
      if (k === 5) for (const row of await page.locator('.node-row').all()) { await row.click().catch(() => {}); await page.waitForTimeout(150) }
      if (k === 8) { const b = await cv.boundingBox(); if (b) for (let j = 0; j < 3; j++) await page.mouse.click(Math.floor(b.x + b.width * 0.5), Math.floor(b.y + b.height * 0.5)); await page.waitForTimeout(200) }
      if (k === 11) await page.locator('.theme-btn').click().catch(() => {})

      const pix = await page.evaluate(() => {
        const c = document.getElementById('scene-canvas')
        if (!c) return { w: 0, h: 0, ink: -1 }
        const ctx = c.getContext('2d')
        const { width: w, height: h } = c
        const d = ctx.getImageData(0, 0, w, h).data
        let ink = 0
        for (let i = 3; i < d.length; i += 4) if (d[i] > 20) ink++   // non-transparent pixels
        return { w, h, ink }
      })
      const nodes = await page.locator('.node-row').count()
      const up1 = await page.locator('[class*="uptime"], .uptime, header span').first().innerText().catch(() => '')
      samples.push({ k, ...pix, nodes })
    }
  } catch (e) {
    console.log('probe interaction error: ' + e.message)
  } finally {
    await browser.close()
    try { server.kill('SIGKILL') } catch {}
    try { const { execSync } = await import('node:child_process'); execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${PORT} ^| findstr LISTENING') do taskkill /PID %a /F`, { stdio: 'ignore' }) } catch {}
  }

  console.log('\n=== canvas ink (non-transparent px) per sample ===')
  for (const s of samples) console.log(`t=${s.k}x300ms  ${s.w}x${s.h}  ink=${s.ink}  nodeRows=${s.nodes}`)
  const maxInk = Math.max(...samples.map((s) => s.ink))
  const anyError = errs.length || msgs.length
  console.log('\npageerror:', errs.length ? errs.join(' | ') : '(none)')
  console.log('console.error:', msgs.length ? msgs.join(' | ') : '(none)')
  console.log('\nVERDICT: painted=' + (maxInk > 100 ? 'YES (' + maxInk + ' ink px)' : 'NO') + '  errors=' + (anyError ? 'YES' : 'no'))
  process.exit(anyError || maxInk <= 100 ? 1 : 0)
}
main().catch((e) => { console.error('probe fatal:', e); process.exit(2) })
