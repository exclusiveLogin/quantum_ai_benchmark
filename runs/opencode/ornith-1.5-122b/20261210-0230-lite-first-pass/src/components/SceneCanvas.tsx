import { useEffect, useRef } from 'react'
import type { Engine } from '../scene/engine'
import type { Projected } from '../scene/types'
import { getVar, hueToHex } from './themeVars'

interface Props { engine: Engine; theme: 'dark' | 'light' }

/**
 * Canvas 2D-сцена: частицы, связи, реакции. Рисуем ТОЛЬКО заполненные точки — обводок-колец вокруг
 * частиц нет (дефект по ТЗ). Глоу — мягкий и только у выбранных узлов. Связи — градиент по
 * прозрачности (яркие у концов), мерцают своей фазой, прореживаются равномерно по плотности.
 */
export function SceneCanvas({ engine, theme }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dark = theme === 'dark'

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    let dpr = Math.min(window.devicePixelRatio || 1, 2)

    const resize = (): void => {
      const rect = canvas.getBoundingClientRect()
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.max(1, Math.round(rect.width * dpr))
      canvas.height = Math.max(1, Math.round(rect.height * dpr))
      engine.resize(rect.width, rect.height)
    }
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    resize()

    const onMove = (e: MouseEvent): void => {
      const r = canvas.getBoundingClientRect()
      engine.setCursor({ x: e.clientX - r.left, y: e.clientY - r.top })
    }
    const onLeave = (): void => engine.setCursor(null)
    const onClick = (e: MouseEvent): void => {
      const r = canvas.getBoundingClientRect()
      engine.shockwave(e.clientX - r.left, e.clientY - r.top)
    }
    canvas.addEventListener('mousemove', onMove)
    canvas.addEventListener('mouseleave', onLeave)
    canvas.addEventListener('click', onClick)

    // --- отрисовка кадра (внутри эффекта → ловит dpr/dark) ---
    const render = (cw: number, ch: number): void => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, cw, ch)

      // мягкая виньетка — глубина через прозрачности, не заливку
      if (dark) {
        const vg = ctx.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.15, cw / 2, ch / 2, Math.max(cw, ch) * 0.75)
        vg.addColorStop(0, 'rgba(20,28,44,0.35)')
        vg.addColorStop(1, 'rgba(0,0,0,0)')
        ctx.fillStyle = vg
      } else {
        ctx.fillStyle = getVar('--bg', false)
      }
      ctx.fillRect(0, 0, cw, ch)

      const proj = engine.proj
      if (!proj.length) return
      const accentRgb = hexToRgb(engine.sceneAccentHex())
      const selected = engine.selectedNodes
      const anySel = selected.size > 0
      const time = engine.time

      // --- связи ---
      ctx.lineCap = 'round'
      const links = engine.links
      const phase = engine.linkPhase
      for (let li = 0; li < links.length; li++) {
        const [a, b] = links[li]
        const pa: Projected = proj[a]
        const pb: Projected = proj[b]
        if (!pa || !pb) continue
        // равномерное прореживание по всему набору (золотое сечение → рассыпается равномерно)
        if ((li * 0.61803398875) % 1 >= engine.params.linkDensity) continue

        const belongSel = anySel && (selected.has(pa.nodeIndex) || selected.has(pb.nodeIndex))
        const flick = 0.5 + 0.5 * Math.sin(time * 1.6 + (phase[li] ?? 0) * 6.283)
        let baseAlpha = 0.16 + 0.22 * flick
        if (anySel && !belongSel) baseAlpha *= 0.4
        if (belongSel) baseAlpha = 0.22 + 0.18 * flick

        const x1 = pa.x + engine.disp[a].x, y1 = pa.y + engine.disp[a].y
        const x2 = pb.x + engine.disp[b].x, y2 = pb.y + engine.disp[b].y
        const grad = ctx.createLinearGradient(x1, y1, x2, y2)
        grad.addColorStop(0.0, `rgba(${accentRgb}, ${baseAlpha * 0.9})`)
        grad.addColorStop(0.28, `rgba(${accentRgb}, ${baseAlpha * 0.35})`)
        grad.addColorStop(0.5, `rgba(${accentRgb}, ${baseAlpha * 0.12})`)
        grad.addColorStop(0.72, `rgba(${accentRgb}, ${baseAlpha * 0.35})`)
        grad.addColorStop(1.0, `rgba(${accentRgb}, ${baseAlpha * 0.9})`)
        ctx.strokeStyle = grad
        ctx.lineWidth = belongSel ? 1.0 : 0.7
        ctx.setLineDash(belongSel ? [3, 3] : [])
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke()
        ctx.setLineDash([])

        if (belongSel && dark) {
          ctx.save()
          ctx.strokeStyle = `rgba(${accentRgb}, ${baseAlpha * 0.5})`
          ctx.lineWidth = 3
          ctx.shadowColor = `rgba(${accentRgb}, 0.6)`
          ctx.shadowBlur = 7
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke()
          ctx.restore()
        }
      }

      // --- частицы (только заполнение; глоу — мягкий, только у выбранных) ---
      for (let i = 0; i < proj.length; i++) {
        const pr = proj[i]
        const px = pr.x + engine.disp[i].x
        const py = pr.y + engine.disp[i].y
        const selNode = selected.has(pr.nodeIndex)
        const depthScale = Math.max(0.5, Math.min(1.8, pr.scale / 1200))
        const node = engine.nodes[pr.nodeIndex]
        const voltage = node?.voltage ?? 0.7
        let r = (0.9 + 0.9 * pr.brightness) * depthScale
        let alpha = dark ? (0.55 + 0.4 * pr.brightness) : (0.8 + 0.2 * pr.brightness)
        let color = dark ? '#dfe8f4' : '#1b2733'
        if (selNode) {
          r = (2.2 + 1.4 * voltage) * depthScale
          alpha = dark ? 1 : 0.95
          color = hueToHex(node!.hue, dark ? 0.66 : 0.42)
        }
        ctx.fillStyle = color
        ctx.globalAlpha = alpha
        ctx.beginPath(); ctx.arc(px, py, r, 0, 6.2832); ctx.fill()
        if (selNode) {
          ctx.save()
          ctx.globalAlpha = dark ? 0.5 : 0.22
          ctx.shadowColor = dark ? color : 'rgba(20,40,70,0.5)'
          ctx.shadowBlur = dark ? 12 : 8
          ctx.beginPath(); ctx.arc(px, py, r * (dark ? 0.9 : 1.15), 0, 6.2832); ctx.fill()
          ctx.restore()
        }
        ctx.globalAlpha = 1
      }

      // --- курсор: мягкое кольцо-подсказка (не обводка частицы) ---
      if (engine.cursor) {
        const c = engine.cursor
        const pulse = 0.5 + 0.5 * Math.sin(time * 3)
        ctx.strokeStyle = `rgba(${accentRgb}, ${0.18 + 0.12 * pulse})`
        ctx.lineWidth = 1
        ctx.beginPath(); ctx.arc(c.x, c.y, 14 + 4 * pulse, 0, 6.2832); ctx.stroke()
      }
      // --- ударная волна: расходящееся кольцо ---
      if (engine.wave) {
        const life = engine.wave.age / 1.0
        if (life < 1) {
          ctx.strokeStyle = `rgba(${accentRgb}, ${(1 - life) * 0.3})`
          ctx.lineWidth = 2
          ctx.beginPath(); ctx.arc(engine.wave.cx, engine.wave.cy, 720 * life, 0, 6.2832); ctx.stroke()
        }
      }
    }

    const draw = (): void => render(canvas.width / dpr, canvas.height / dpr)
    const off = engine.store.subscribe(draw)
    draw()

    return () => {
      off()
      ro.disconnect()
      canvas.removeEventListener('mousemove', onMove)
      canvas.removeEventListener('mouseleave', onLeave)
      canvas.removeEventListener('click', onClick)
    }
  }, [engine, dark])

  return <canvas id="scene-canvas" ref={canvasRef} />
}

function hexToRgb(hex: string): string {
  const m = hex.replace('#', '')
  const n = parseInt(m.length === 3 ? m.split('').map((c) => c + c).join('') : m, 16)
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`
}
