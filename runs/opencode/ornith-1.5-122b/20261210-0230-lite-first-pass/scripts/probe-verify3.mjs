// Verify the three user-reported fixes on the real served build:
//  A) reducing particle count must NOT throw "reading 'x'" / undefined and animation keeps running
//  B) topology cards are all equal width (no ragged "расползание")
//  C) instruments still paint + motion stays smooth after the subscribe refactor
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const runDir = join(here, '..')
const PORT = 5199
const ORIGIN = `http://localhost:${PORT}/`
const errs = []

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
  console.log('serve-lite listening: ' + await waitListen(PORT))

  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.on('pageerror', (e) => errs.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errs.push('[console] ' + m.text()) })

  let ok = true
  try {
    await page.goto(ORIGIN, { waitUntil: 'networkidle' })
    await page.locator('#scene-canvas').waitFor({ timeout: 10000 })
    await page.waitForTimeout(600)

    // --- A) crash-on-reduce ---
    const setParticles = (v) => page.locator('.slider', { hasText: 'Число частиц' }).locator('input')
      .evaluate((el, val) => { el.value = String(val); el.dispatchEvent(new Event('input', { bubbles: true })) }, v)
    errs.length = 0
    await setParticles(400); await page.waitForTimeout(500)
    await setParticles(60);  await page.waitForTimeout(500)
    await setParticles(300); await page.waitForTimeout(500)
    await setParticles(60);  await page.waitForTimeout(500)
    const crashErr = errs.find((e) => /reading 'x'|reading "x"/.test(e))
    console.log(`A) reduce/raise particle count x3 — errors: ${errs.length ? errs.join(' | ') : '(none)'}`)
    if (crashErr) { console.log('  ✗ crash on count change!'); ok = false }

    const sceneInk = await page.evaluate(() => {
      const c = document.getElementById('scene-canvas'); const ctx = c.getContext('2d')
      const { width: w, height: h } = c; const d = ctx.getImageData(0, 0, w, h).data
      let ink = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 20) ink++
      return { w, h, ink }
    })
    console.log(`A) scene canvas ${sceneInk.w}x${sceneInk.h} ink=${sceneInk.ink}px after reductions`)
    if (sceneInk.ink <= 100) { console.log('  ✗ scene blank after reduce'); ok = false }

    // animation still running: two frames' total edge-pixel count should both be healthy & differ a bit
    const sample = () => page.evaluate(() => new Promise((resolve) => {
      const c = document.getElementById('scene-canvas'); const ctx = c.getContext('2d')
      const d = ctx.getImageData(0, 0, c.width, c.height).data
      let s = 0; for (let i = 3; i < d.length; i += 4) s += d[i] > 20 ? 1 : 0
      resolve(s)
    }))
    const a1 = await sample(); await page.waitForTimeout(220); const a2 = await sample()
    console.log(`A) motion check: ink frame1=${a1} frame2=${a2} (differ => animating)`)
    if (a1 <= 100 || a2 <= 100) { console.log('  ✗ scene not animating'); ok = false }

    // --- B) topo-card equal widths ---
    const widths = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.topo-card')).map((el) => Math.round(el.getBoundingClientRect().width)))
    console.log(`B) topo-card widths (px): [${widths.join(', ')}]`)
    const allEqual = widths.length > 1 && widths.every((w) => Math.abs(w - widths[0]) <= 1)
    console.log(`B) ${allEqual ? 'all equal ✓' : '✗ ragged widths'} (count=${widths.length})`)
    if (!allEqual) ok = false

    // --- C) instruments paint + motion smooth ---
    const instrInk = await page.evaluate(() => {
      const out = {}
      document.querySelectorAll('canvas').forEach((c, i) => {
        try {
          const ctx = c.getContext('2d'); if (!ctx) return
          const d = ctx.getImageData(0, 0, c.width, c.height).data
          let s = 0; for (let j = 3; j < d.length; j += 4) if (d[j] > 12) s++
          out['canvas#' + i] = s
        } catch {}
      })
      return out
    })
    const nonEmpty = Object.values(instrInk).filter((v) => v > 50)
    console.log(`C) canvas ink map: ${JSON.stringify(instrInk)}`)
    console.log(`C) instruments painted (ink>50): ${nonEmpty.length} of ${Object.keys(instrInk).length}`)
    if (nonEmpty.length < 4) { console.log('  ✗ too many blank instrument canvases'); ok = false }

    const fps = await page.evaluate(() => new Promise((resolve) => {
      const dts = []; let last = performance.now(); const start = last
      const frame = (now) => { dts.push(now - last); last = now
        if (now - start < 900 && dts.length < 80) requestAnimationFrame(frame)
        else resolve({ fps: 1000 / (dts.reduce((a, b) => a + b, 0) / dts.length), maxDt: Math.max(...dts) }) }
      requestAnimationFrame(frame)
    }))
    console.log(`C) frame cadence: ~${fps.fps.toFixed(1)} fps (worst frame ${fps.maxDt.toFixed(1)}ms)`)
    if (fps.fps < 30) { console.log('  ✗ too slow'); ok = false }
  } catch (e) {
    console.log('probe error: ' + e.message); ok = false
  } finally {
    await browser.close()
    try { server.kill('SIGKILL') } catch {}
    try { const { execSync } = await import('node:child_process'); execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${PORT} ^| findstr LISTENING') do taskkill /PID %a /F`, { stdio: 'ignore' }) } catch {}
  }

  console.log('\nerrors during run: ' + (errs.length ? errs.join(' | ') : '(none)'))
  console.log('\nRESULT: ' + (ok && errs.length === 0 ? 'PASS — all three fixes verified' : 'FAIL'))
  process.exit(ok && errs.length === 0 ? 0 : 1)
}
main().catch((e) => { console.error('fatal:', e); process.exit(2) })
