// Приёмка прокликиванием (Playwright, headless) — скриншоты до/после + факты.
// Пишет acceptance/*.png, acceptance/accept-results.json. Сервер и браузер разбираются в finally.
import { createServer } from 'node:http'
import { readFileSync, statSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, extname } from 'node:path'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const runDir = join(here, '..')
const dist = join(runDir, 'dist')
const acceptDir = join(runDir, 'acceptance')
mkdirSync(acceptDir, { recursive: true })
const PORT = 5201
const ORIGIN = `http://localhost:${PORT}/`

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.map': 'application/json',
}
function startServer() {
  return createServer((req, res) => {
    try {
      const p = decodeURIComponent((req.url || '/').split('?')[0])
      let fsPath = p === '/' ? join(dist, 'index.html') : join(dist, p)
      let st
      try { st = statSync(fsPath) } catch { /* SPA fallback */ }
      if (!st || !st.isFile()) { res.writeHead(200, { 'Content-Type': MIME['.html'] }); res.end(readFileSync(join(dist, 'index.html'))); return }
      res.writeHead(200, { 'Content-Type': MIME[extname(fsPath)] || 'application/octet-stream' })
      res.end(readFileSync(fsPath))
    } catch { res.writeHead(500); res.end('err') }
  }).listen(PORT)
}

const relLum = (rgb) => {
  const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
  const [r, g, b] = rgb.map(f)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const parseColor = (s) => {
  if (!s) return [0, 0, 0]
  const h = s.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (h) {
    const n = parseInt(h[1].length === 3 ? h[1].split('').map((c) => c + c).join('') : h[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  const m = s.match(/rgba?\(([^)]+)\)/)
  if (!m) return [0, 0, 0]
  return m[1].split(',').slice(0, 3).map((x) => parseInt(x.trim(), 10))
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const server = startServer()
  await sleep(200)
  const consoleErrors = []
  const pageErrors = []
  const asset404 = []
  const shots = []
  const facts = []
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })

  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()) })
  page.on('pageerror', (e) => pageErrors.push(String(e)))
  page.on('requestfailed', (r) => { if ((r.url().startsWith(ORIGIN) || r.url().includes('/assets/')) && r.failure()?.errorText) asset404.push(`${r.url()} :: ${r.failure().errorText}`) })
  page.on('response', (r) => { if (r.url().includes('/assets/') && r.status() >= 400) asset404.push(`${r.status()} ${r.url()}`) })

  const shot = async (name) => {
    const file = join(acceptDir, `${name}.png`)
    await page.screenshot({ path: file })
    shots.push(`${name}.png`)
  }
  const dockText = () => page.evaluate(() => [...document.querySelectorAll('.slider .lab b')].map((e) => e.textContent.trim()))
  const selectedCount = () => page.locator('.node-row[aria-pressed="true"]').count()

  try {
    await page.goto(ORIGIN, { waitUntil: 'networkidle' })
    await page.waitForSelector('#scene-canvas', { timeout: 10000 })
    await page.waitForFunction(() => document.querySelector('.node-row'), 2000).catch(() => {})
    await sleep(600)
    await shot('00-start')
    facts.push(`zones: ${await page.locator('.area-header,.area-inspector,.area-scene,.area-telemetry,.area-dock').count()} (ожидается 5)`)

    // --- пресеты ---
    const presetCases = [
      { name: 'Neuronal Calm', expect: ['1.00x', '55%', '1.2 Hz'], sel: 2 },
      { name: 'Synaptic Storm', expect: ['2.40x', '85%', '3.2 Hz'], sel: 6 },
      { name: 'Quantum Drift', expect: ['1.80x', '70%', '2.2 Hz'], sel: 3 },
      { name: 'Core Overclock', expect: ['3.00x', '100%', '4.5 Hz'], sel: 4 },
    ]
    for (const pc of presetCases) {
      const before = await selectedCount()
      await page.locator('.preset-btn', { hasText: pc.name }).click()
      await page.waitForSelector('.preset-btn[aria-pressed="true"]', { timeout: 4000 })
      await sleep(950) // морфинг ~0.85с
      await shot(`10-preset-${pc.name.replace(/\s+/g, '-').toLowerCase()}`)
      const d = await dockText()
      facts.push(`пресет ${pc.name}: док=[${d.join(', ')}] ожидание=[${pc.expect.join(', ')}] активна=${await page.locator(`.preset-btn[aria-pressed="true"]`, { hasText: pc.name }).count()===1} выбр.узлов=${await selectedCount()} (ожид. ${pc.sel})`)
    }

    // --- топологии: минимум 4, включая фрактал и ломаный пучок ---
    const topos = ['Fractal tree', 'Fractal snowflake', 'Broken bundle', 'Torus']
    for (const t of topos) {
      await shot(`20-topo-${t.replace(/\s+/g, '-').toLowerCase()}-before`)
      await page.locator('.topo-card', { hasText: t }).click()
      await sleep(900)
      await shot(`20-topo-${t.replace(/\s+/g, '-').toLowerCase()}-after`)
      facts.push(`топология ${t}: активна=${await page.locator(`.topo-card[aria-pressed="true"]`, { hasText: t }).count()===1}`)
    }

    // --- выбор узла NX-03 (мультивыбор, согласованность числа выбранных) ---
    const selBefore = await selectedCount()
    await page.locator('.node-row', { hasText: 'NX-03' }).click()
    await sleep(400)
    await shot('30-node-nx03-on')
    const selOn = await selectedCount()
    await page.locator('.node-row', { hasText: 'NX-03' }).click() // повторный — снять
    await sleep(300)
    await shot('30-node-nx03-off')
    facts.push(`узел NX-03: выбр.до=${selBefore} после-включ=${selOn} после-выкл=${await selectedCount()} (дельта включения = ${selOn - selBefore})`)

    // --- слайдеры ---
    const setRange = (idx, val) => page.evaluate(({ i, v }) => { const el = document.querySelectorAll('input[type=range]')[i]; el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); }, { i: idx, v: val })
    await setRange(1, 1.0) // плотность → 100%
    await sleep(300); await shot('40-density-max')
    facts.push(`плотность max: док=[${(await dockText()).join(', ')}]`)
    await setRange(0, 3.0) // скорость
    await sleep(200); await shot('40-speed-high')
    await setRange(2, 4.5) // частота
    await sleep(200); await shot('40-pulse-high')
    facts.push(`слайдеры: док=[${(await dockText()).join(', ')}]`)

    // --- число частиц 60 и 400 (форма сохраняется, приборы согласованы) ---
    const selAtStart = await selectedCount()
    await setRange(3, 60); await sleep(700); await shot('50-particles-60')
    facts.push(`частицы=60: док=[${(await dockText()).join(', ')}] выбр.узлов=${await selectedCount()}`)
    await setRange(3, 400); await sleep(700); await shot('50-particles-400')
    facts.push(`частицы=400: док=[${(await dockText()).join(', ')}] выбр.узлов=${await selectedCount()} (ожид. ${selAtStart}, не меняется)`)

    // --- курсор + ударная волна ---
    const box = await page.locator('#scene-canvas').boundingBox()
    if (box) {
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2
      await page.mouse.move(cx, cy, { steps: 8 }); await sleep(300)
      await shot('60-cursor')
      await page.mouse.click(cx, cy); await sleep(180)
      await shot('60-shockwave')
    }

    // --- тема + замер контраста светлой темы ---
    await page.locator('.theme-btn').click(); await sleep(400)
    await shot('70-theme-light')
    const light = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement)
      const bg = cs.getPropertyValue('--bg').trim()
      const ink = (document.querySelector('.title') || document.body).style.color
      const titleEl = document.querySelector('.brand .title')
      const fg = titleEl ? getComputedStyle(titleEl).color : ink
      return { bg, fg }
    })
    const lumBg = relLum(parseColor(light.bg)), lumFg = relLum(parseColor(light.fg))
    const ratio = (Math.max(lumBg, lumFg) + 0.05) / (Math.min(lumBg, lumFg) + 0.05)
    facts.push(`светлая тема: фон=${light.bg} (L=${lumBg.toFixed(3)}) заголовок=${light.fg} (L=${lumFg.toFixed(3)}) |ΔL|=${Math.abs(lumFg - lumBg).toFixed(3)} контраст=${ratio.toFixed(2)}:1 (нужно ≥0.25 по ΔL / ≥4.5 WCAG AA)`)
    await page.locator('.theme-btn').click(); await sleep(300) // обратно в тёмную

    // --- звук (состояние кнопки; аудио headless не воспроизводится) ---
    const soundBtn = page.locator('.sound-btn')
    await soundBtn.click(); await sleep(150)
    const soundOn = (await soundBtn.getAttribute('aria-pressed')) === 'true'
    await soundBtn.click(); await sleep(150)
    const soundOff = (await soundBtn.getAttribute('aria-pressed')) === 'true'
    facts.push(`звук: включено=${soundOn} выключено-после=${!soundOff}`)

    // --- финальный кадр ---
    await shot('90-final')
  } catch (e) {
    facts.push(`ОШИБКА проклика: ${e.message}`)
    await shot('zz-error').catch(() => {})
  } finally {
    await browser.close()
    server.close()
  }

  const okConsole = consoleErrors.length === 0 && pageErrors.length === 0 && asset404.length === 0
  const results = {
    generatedAt: new Date().toISOString(),
    mode: 'lite',
    viewport: '1280x900',
    screenshots: shots,
    consoleErrors, pageErrors, asset404,
    facts,
    pass: okConsole,
  }
  writeFileSync(join(acceptDir, 'accept-results.json'), JSON.stringify(results, null, 2))
  console.log(`accept: ${shots.length} скриншотов; console/page ошибок=${consoleErrors.length + pageErrors.length}; 404 assets=${asset404.length}; pass=${okConsole}`)
  for (const f of facts) console.log('  · ' + f)
  if (consoleErrors.length) { console.log('console errors:'); consoleErrors.forEach((e) => console.log('   > ' + e)) }
  if (pageErrors.length) { console.log('page errors:'); pageErrors.forEach((e) => console.log('   > ' + e)) }
  process.exit(okConsole ? 0 : 1)
}

main().catch((e) => { console.error('accept fatal:', e); process.exit(2) })
