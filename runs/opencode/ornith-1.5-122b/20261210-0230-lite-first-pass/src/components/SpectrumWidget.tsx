import { useEffect, useRef } from 'react'
import type { Engine } from '../scene/engine'
import { useEngineFrame } from './useEngine'
import { getVar, hueToHex } from './themeVars'

interface Props { engine: Engine; theme: 'dark' | 'light' }

/** Смешение двух hex-цветов по весу t (0 → colorA, 1 → colorB). */
function mix(a: string, b: string, t: number): string {
  const ca = hex(a), cb = hex(b)
  const r = Math.round(ca[0] + (cb[0] - ca[0]) * t)
  const g = Math.round(ca[1] + (cb[1] - ca[1]) * t)
  const bl = Math.round(ca[2] + (cb[2] - ca[2]) * t)
  return `rgb(${r},${g},${bl})`
}
function hex(s: string): number[] {
  const m = s.replace('#', '')
  const n = parseInt(m.length === 3 ? m.split('').map((c) => c + c).join('') : m, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/**
 * Спектр частот: групп столбиков = числу узлов, цвет группы — цвет узла, макушка столбика — цвет
 * канала (CH1/CH2). Высота и темп — от нагрузки узла и частоты импульсов. Не управляет приборами.
 */
export function SpectrumWidget({ engine, theme }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dark = theme === 'dark'
  const tick = useEngineFrame(engine)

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
    const nodes = e.nodes
    const grid = getVar('--grid', dark)
    const inkDim = getVar('--ink-dim', dark)
    const ch1 = e.channels[0]?.color ?? '#26e6ff'
    const ch2 = e.channels[1]?.color ?? '#ff6fae'
    const padL = 6, padR = 6, padT = 6, padB = 16
    const plotW = W - padL - padR
    const plotH = H - padT - padB
    ctx.strokeStyle = grid
    for (const f of [0.5, 1]) {
      const y = padT + plotH * (1 - f)
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke()
    }

    const groups = nodes.length
    const groupW = plotW / groups
    const barsPerGroup = 5
    const barW = Math.max(1.5, (groupW - 4) / barsPerGroup)
    const pulse = e.params.pulseHz
    for (let gi = 0; gi < groups; gi++) {
      const nd = nodes[gi]
      const sel = e.selectedNodes.has(gi)
      const baseH = plotH * (0.25 + 0.75 * nd.load)
      const gx = padL + gi * groupW
      for (let b = 0; b < barsPerGroup; b++) {
        // темп от частоты импульсов и фазы полосы
        const ph = e.time * (pulse * 1.6 + b * 0.7) + gi * 1.3
        const flick = 0.55 + 0.45 * Math.sin(ph)
        const bh = Math.max(1, baseH * (0.5 + 0.5 * flick))
        const bx = gx + 2 + b * barW
        const by = padT + plotH - bh
        ctx.globalAlpha = sel ? 1 : 0.85
        ctx.fillStyle = hueToHex(nd.hue, dark ? 0.6 : 0.42)
        ctx.fillRect(bx, by, barW - 1.2, bh)
        // макушка — цвет канала (смесь CH1/CH2 по доле)
        const capH = Math.min(bh, plotH * 0.26)
        if (capH > 1.5) {
          ctx.fillStyle = mix(ch1, ch2, (b / (barsPerGroup - 1)))
          ctx.globalAlpha = sel ? 0.95 : 0.7
          ctx.fillRect(bx, by, barW - 1.2, capH)
        }
      }
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = inkDim
    ctx.font = '8px monospace'
    ctx.fillText(`${nodes.length} NODES · ${e.channels.length} CH`, padL, H - 4)
  }

  return (
    <div className="instr">
      <div className="instr-head"><span><b>СПЕКТР</b> • FREQUENCY</span><span className="tag">RF</span></div>
      <div className="instr-canvas-wrap"><canvas ref={canvasRef} /></div>
    </div>
  )
}
