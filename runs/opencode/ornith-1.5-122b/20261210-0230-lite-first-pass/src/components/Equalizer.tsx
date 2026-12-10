import { useEffect, useRef } from 'react'
import type { Engine } from '../scene/engine'
import { useEngineFrame } from './useEngine'
import { getVar, hueToHex } from './themeVars'

interface Props { engine: Engine; theme: 'dark' | 'light' }

/**
 * Эквалайзер-спектрограф. Полос ровно узлов×6 — по распределению частиц КАЖДОГО узла по глубине
 * (бин 0 — ближе к камере). Вращение/наклон/морфинг двигают полосы живьём. От частоты импульсов
 * не зависит. Выбранные узлы дышат темпом сцены.
 */
export function Equalizer({ engine, theme }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dark = theme === 'dark'
  const tick = useEngineFrame(engine)
  const peakRef = useRef<number[]>([])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const rect = canvas.getBoundingClientRect()
    canvas.width = Math.round(rect.width * dpr)
    canvas.height = Math.round(rect.height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    draw(ctx, rect.width, rect.height)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, dark, tick])

  const draw = (ctx: CanvasRenderingContext2D, W: number, H: number): void => {
    const e = engine
    ctx.clearRect(0, 0, W, H)
    const grid = getVar('--grid', dark)
    const inkDim = getVar('--ink-dim', dark)
    const bands = 6
    const hist = e.depthHistogram(bands) // [node][bin]
    // нормировка на общий максимум + пик-холд
    let max = 0.0001
    for (const row of hist) for (const v of row) if (v > max) max = v
    let peaks = peakRef.current
    if (peaks.length !== e.nodes.length) { peaks = new Array<number>(e.nodes.length).fill(0); peakRef.current = peaks }
    for (let n = 0; n < e.nodes.length; n++) {
      let gm = 0
      for (const v of hist[n]) if (v > gm) gm = v
      peaks[n] = Math.max(peaks[n] * 0.985, gm) // медленный спад пика
    }

    const nodes = e.nodes
    const padL = 26, padR = 6, padT = 6, padB = 18
    const plotW = W - padL - padR
    const plotH = H - padT - padB
    // сетка и шкала 25/50/75
    ctx.strokeStyle = grid
    ctx.fillStyle = inkDim
    ctx.font = '8px monospace'
    for (const frac of [0.25, 0.5, 0.75, 1]) {
      const y = padT + plotH * (1 - frac)
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke()
    }

    const groupW = plotW / nodes.length
    const barW = Math.max(2, (groupW - 4) / bands)
    const breathe = 0.5 + 0.5 * Math.sin(e.time * e.params.pulseHz * 1.4)
    for (let n = 0; n < nodes.length; n++) {
      const gx = padL + n * groupW
      const sel = e.selectedNodes.has(n)
      const col = hueToHex(nodes[n].hue, dark ? 0.6 : 0.42)
      for (let b = 0; b < bands; b++) {
        const v = hist[n][b] / max
        const bh = plotH * v
        const bx = gx + 2 + b * barW
        const by = padT + plotH - bh
        ctx.globalAlpha = sel ? 0.95 + 0.05 * breathe : 0.78
        ctx.fillStyle = col
        ctx.fillRect(bx, by, barW - 1.4, bh)
        // пик-холд
        const ph = plotH * (peaks[n] / max)
        if (ph > 1) {
          ctx.globalAlpha = 0.9
          ctx.fillStyle = dark ? '#fff' : '#0b1220'
          ctx.fillRect(bx, padT + plotH - ph, barW - 1.4, 1.6)
        }
      }
    }
    ctx.globalAlpha = 1

    // метки узлов внизу (малые точки цветом узла)
    for (let n = 0; n < nodes.length; n++) {
      const gx = padL + n * groupW + groupW / 2
      ctx.fillStyle = hueToHex(nodes[n].hue, dark ? 0.65 : 0.45)
      ctx.beginPath(); ctx.arc(gx, H - 6, 2, 0, 6.2832); ctx.fill()
    }
    // подписи
    ctx.fillStyle = inkDim
    ctx.font = '8px monospace'
    ctx.fillText('БЛИЖЕ', padL, padT - 1)
    ctx.textAlign = 'right'
    ctx.fillText('ДАЛЬШЕ', W - padR, padT - 1)
    ctx.textAlign = 'left'
    const selCount = e.selectedNodes.size
    ctx.fillStyle = getVar('--accent', dark)
    ctx.fillText(`${nodes.length} NODES · ${bands * nodes.length} BANDS · SEL ${selCount}`, padL, H - 6)
  }

  return (
    <div className="instr">
      <div className="instr-head"><span><b>ЭКВАЛАЙЗЕР</b> • SPECTROGRAPH</span><span className="tag">EQ</span></div>
      <div className="instr-canvas-wrap"><canvas ref={canvasRef} /></div>
    </div>
  )
}
