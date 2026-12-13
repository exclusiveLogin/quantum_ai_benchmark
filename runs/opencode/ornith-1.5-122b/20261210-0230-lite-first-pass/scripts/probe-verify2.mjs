// Verify both fixes on the real served build:
//  BUG1: preset changes scene accent; selecting/deselecting a node does NOT change it.
//  BUG2: at 400 particles the scene still paints and frames stay smooth (rAF cadence), no errors.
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

  const accent = () => page.evaluate(() => (getComputedStyle(document.documentElement).getPropertyValue('--accent') || '').trim().toLowerCase())
  let ok = true
  try {
    await page.goto(ORIGIN, { waitUntil: 'networkidle' })
    await page.locator('#scene-canvas').waitFor({ timeout: 10000 })
    await page.waitForTimeout(600)

    const base = await accent()
    console.log('BUG1 baseline accent (neuronal-calm): ' + base + '  (expect #00f0ff)')
    if (base !== '#00f0ff') { console.log('  ✗ baseline mismatch'); ok = false }

    // switch preset → accent must follow preset.accent (#ff0055)
    await page.locator('.preset-btn', { hasText: 'Synaptic Storm' }).click()
    await page.waitForTimeout(500)
    const afterPreset = await accent()
    console.log('BUG1 after preset Synaptic Storm: ' + afterPreset + '  (expect #ff0055)')
    if (afterPreset !== '#ff0055') { console.log('  ✗ preset did not set accent'); ok = false }

    // select a node → accent must NOT change
    await page.locator('.node-row').first().click()
    await page.waitForTimeout(350)
    const afterSelect = await accent()
    console.log('BUG1 accent after selecting a node: ' + afterSelect + '  (expect unchanged #ff0055)')
    if (afterSelect !== '#ff0055') { console.log('  ✗ node selection changed accent!'); ok = false }

    // deselect → still unchanged
    await page.locator('.node-row').first().click()
    await page.waitForTimeout(300)
    const afterDeselect = await accent()
    console.log('BUG1 accent after deselecting: ' + afterDeselect + '  (expect #ff0055)')
    if (afterDeselect !== '#ff0055') { console.log('  ✗ deselect changed accent'); ok = false }

    // BUG2: push to 400 particles, confirm paint + measure rAF cadence
    await page.locator('.slider', { hasText: 'Число частиц' }).locator('input').evaluate((el) => {
      el.value = '400'
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await page.waitForTimeout(700)
    const paint = await page.evaluate(() => {
      const c = document.getElementById('scene-canvas'); const ctx = c.getContext('2d')
      const { width: w, height: h } = c; const d = ctx.getImageData(0, 0, w, h).data
      let ink = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 20) ink++
      return { w, h, ink }
    })
    console.log(`BUG2 at 400 particles: canvas ${paint.w}x${paint.h} ink=${paint.ink}px`)
    if (paint.ink <= 100) { console.log('  ✗ scene blank'); ok = false }

    const fps = await page.evaluate(() => new Promise((resolve) => {
      const dts = []; let last = performance.now(); const start = last
      const frame = (now) => { dts.push(now - last); last = now
        if (now - start < 900 && dts.length < 80) requestAnimationFrame(frame)
        else resolve({ fps: 1000 / (dts.reduce((a, b) => a + b, 0) / dts.length), maxDt: Math.max(...dts) }) }
      requestAnimationFrame(frame)
    }))
    console.log(`BUG2 frame cadence @400: ~${fps.fps.toFixed(1)} fps (worst frame ${fps.maxDt.toFixed(1)}ms)`)
    if (fps.fps < 30) { console.log('  ✗ too slow'); ok = false }

    // light theme still fine + no errors
    await page.locator('.theme-btn').click().catch(() => {})
    await page.waitForTimeout(400)
  } catch (e) {
    console.log('probe error: ' + e.message); ok = false
  } finally {
    await browser.close()
    try { server.kill('SIGKILL') } catch {}
    try { const { execSync } = await import('node:child_process'); execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${PORT} ^| findstr LISTENING') do taskkill /PID %a /F`, { stdio: 'ignore' }) } catch {}
  }

  console.log('\nerrors during run: ' + (errs.length ? errs.join(' | ') : '(none)'))
  console.log('\nRESULT: ' + (ok && errs.length === 0 ? 'PASS — both fixes verified' : 'FAIL'))
  process.exit(ok && errs.length === 0 ? 0 : 1)
}
main().catch((e) => { console.error('fatal:', e); process.exit(2) })
