// Минимальный статический сервер для режима lite: разводит dist/ и корневой data.json.
// Открывается из вложенного пути (base './'); ресурсы запрашиваются относительно, 404 нет.
import { createServer } from 'node:http'
import { readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, extname, normalize } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const dist = join(root, 'dist')
const port = Number(process.env.PORT || 5199)

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.map': 'application/json',
}

const safe = (p) => { const q = normalize(p); if (q.startsWith(root) || q.startsWith(dist)) return q; return null }

const server = createServer((req, res) => {
  try {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0])
    let fsPath = null
    if (urlPath === '/' || urlPath === '/index.html') fsPath = join(dist, 'index.html')
    else if (urlPath === '/data.json') fsPath = join(root, 'data.json')
    else fsPath = join(dist, urlPath)
    const real = safe(fsPath)
    if (!real) { res.writeHead(403); res.end('forbidden'); return }
    let st
    try { st = statSync(real) } catch { /* not found → index fallback для SPA */ }
    if (!st || !st.isFile()) {
      const idx = join(dist, 'index.html')
      try { fsPath = idx; res.writeHead(200, { 'Content-Type': MIME['.html'] }); res.end(readFileSync(idx)); return }
      catch { res.writeHead(404); res.end('not found'); return }
    }
    res.writeHead(200, { 'Content-Type': MIME[extname(real)] || 'application/octet-stream' })
    res.end(readFileSync(real))
  } catch (e) {
    res.writeHead(500); res.end('error')
  }
})

server.listen(port, () => {
  console.log(`lite server: http://localhost:${port}/  (dist/, data.json из корня прогона)`)
})
process.on('SIGINT', () => { server.close(() => process.exit(0)) })
process.on('SIGTERM', () => { server.close(() => process.exit(0)) })
