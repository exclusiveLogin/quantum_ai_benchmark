// Runtime console probe: поднимает serve-lite, грузит приложение в headless Chromium,
// взаимодействует с ним и вываливает ВЕСЬ консоль браузера (log/warn/error) + pageerror
// с локацией. Пишет факты, не оценки. Сервер разбирается в finally по порту.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const runDir = join(here, '..')
const PORT = 5199
const ORIGIN = `http://localhost:${PORT}/`

const consoleMsgs = []
const pageErrs = []
const reqFail = []
const badResp = []

function killByPort(port) {
  // best-effort через child; основной способ — kill самого spawn-нутого node
}

async function waitListen(port, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(`http://localhost:${port}/`)
      if (r.ok) return true
    } catch {}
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
    consoleMsgs.push({ type: m.type(), text: m.text(), at: `${loc.url}:${loc.lineNumber}` })
  })
  page.on('pageerror', (e) => pageErrs.push({ text: String(e), stack: e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : '' }))
  page.on('requestfailed', (r) => { if (r.failure()) reqFail.push(`${r.request().method()} ${r.url()} :: ${r.failure().errorText}`) })
  page.on('response', (r) => { if (r.status() >= 400) badResp.push(`${r.status()} ${r.url()}`) })

  try {
    await page.goto(ORIGIN, { waitUntil: 'networkidle' })
    await page.waitForSelector('#scene-canvas', { timeout: 10000 }).catch((e) => pageErrs.push({ text: 'waitForSelector #scene-canvas failed: ' + e.message }))
    // даём движку отшагать несколько кадров rAF (рантайм-ошибки в цикле вылезут сюда)
    await page.waitForTimeout(1500)

    // интеракция: пресет, тема, звук, узел — чтобы прогнать обработчики
    const presetBtn = page.locator('.preset-btn').first()
    if (await presetBtn.count()) { await presetBtn.click(); await page.waitForTimeout(400) }
    const themeBtn = page.locator('.theme-btn')
    if (await themeBtn.count()) { await themeBtn.click(); await page.waitForTimeout(300) }
    const soundBtn = page.locator('.sound-btn')
    if (await soundBtn.count()) { await soundBtn.click(); await page.waitForTimeout(300) }
    const nodeRow = page.locator('.node-row').first()
    if (await nodeRow.count()) { await nodeRow.click(); await page.waitForTimeout(300) }
    await page.waitForTimeout(500)

    // второй кадр — убедиться, что повторные рендеры не сыплют
    await page.waitForTimeout(500)
  } catch (e) {
    console.log('probe interaction error: ' + e.message)
  } finally {
    await browser.close()
    try { server.kill('SIGKILL') } catch {}
    // резервный снос по порту
    try {
      const { execSync } = await import('node:child_process')
      // Windows: найти PID по порту и убить
      try { execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${PORT} ^| findstr LISTENING') do taskkill /PID %a /F`, { stdio: 'ignore' }) } catch {}
    } catch {}
  }

  console.log('\n===== КОНСОЛЬ БРАУЗЕРА (все уровни) =====')
  if (!consoleMsgs.length) console.log('(пусто)')
  for (const m of consoleMsgs) console.log(`[${m.type}] ${m.text}\n    @ ${m.at}`)
  console.log('\n===== pageerror (uncaught) =====')
  if (!pageErrs.length) console.log('(пусто)')
  for (const e of pageErrs) console.log(`- ${e.text}\n    ${e.stack}`)
  console.log('\n===== requestfailed / bad response =====')
  console.log('failed: ' + (reqFail.length ? reqFail.join(' | ') : '(нет)'))
  console.log('badResp: ' + (badResp.length ? badResp.join(' | ') : '(нет)'))
  console.log('\nИТОГ: console msgs=' + consoleMsgs.length + ' pageerrors=' + pageErrs.length + ' reqFail=' + reqFail.length + ' badResp=' + badResp.length)
  process.exit(0)
}

main().catch((e) => { console.error('probe fatal:', e); process.exit(2) })
