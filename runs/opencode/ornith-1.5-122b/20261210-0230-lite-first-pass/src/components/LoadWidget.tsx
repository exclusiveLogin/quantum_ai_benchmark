import { useRef } from 'react'
import type { Engine } from '../scene/engine'
import { useEngineCanvas } from './useEngineCanvas'
import { getVar, hueToHex } from './themeVars'

interface Props { engine: Engine; theme: 'dark' | 'light' }

/**
 * Нагрузка ядра: сегментов ровно по числу узлов, цвет и длина каждого — живая нагрузка узла.
 * Стрелка показывает общую (среднюю) нагрузку. Фокус на узле подсвечивает его сегмент.
 * От узлов и их данных — не от осциллографа. Рисуется из подписки движка (без React-рендера).
 */
export function LoadWidget({ engine, theme }: Props): JSX.Element {
  const dark = theme === 'dark'

  const draw = (ctx: CanvasRenderingContext2D, W: number, H: number): void => {
    const e = engine
    ctx.clearRect(0, 0, W, H)
    const nodes = e.nodes
    const grid = getVar('--grid', dark)
    const inkDim = getVar('--ink-dim', dark)
    const padL = 34, padR = 8, padT = 6, padB = 16
    const plotW = W - padL - padR
    const rowH = (H - padT - padB) / nodes.length
    let sum = 0
    for (const n of nodes) sum += n.load
    const avg = sum / nodes.length

    ctx.strokeStyle = grid
    for (let i = 0; i <= nodes.length; i++) {
      const y = padT + i * rowH
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke()
    }

    for (let i = 0; i < nodes.length; i++) {
      const nd = nodes[i]
      const sel = e.selectedNodes.has(i)
      const col = hueToHex(nd.hue, dark ? 0.6 : 0.42)
      const y = padT + i * rowH
      const bw = Math.max(0, plotW * nd.load)
      ctx.globalAlpha = sel ? 1 : 0.78
      ctx.fillStyle = col
      ctx.fillRect(padL, y + rowH * 0.28, bw, rowH * 0.44)
      if (sel) {
        // дешёвое свечение без shadowBlur: широкая полупрозрачная заливка (shadowBlur GPU-тяжёлый)
        ctx.save()
        ctx.globalAlpha = 0.35
        ctx.fillStyle = col
        ctx.fillRect(padL, y + rowH * 0.28, bw, rowH * 0.44)
        ctx.restore()
      }
      // метка узла слева
      ctx.globalAlpha = 1
      ctx.fillStyle = inkDim
      ctx.font = '8px monospace'
      ctx.textAlign = 'left'
      ctx.fillText(nd.id, 4, y + rowH * 0.56)
    }
    ctx.globalAlpha = 1

    // стрелка общей нагрузки
    const nx = padL + plotW * avg
    ctx.strokeStyle = getVar('--accent', dark)
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.moveTo(nx, padT - 2); ctx.lineTo(nx, H - padB + 2)
    ctx.stroke()
    ctx.fillStyle = getVar('--accent', dark)
    ctx.beginPath()
    ctx.moveTo(nx - 3.5, padT - 2); ctx.lineTo(nx + 3.5, padT - 2); ctx.lineTo(nx, padT + 4); ctx.closePath()
    ctx.fill()

    ctx.fillStyle = inkDim
    ctx.font = '8px monospace'
    ctx.fillText(`${nodes.length} NODES · Σ ${(sum).toFixed(2)}`, padL, H - 4)
  }

  const canvasRef = useEngineCanvas(engine, [dark], draw)

  return (
    <div className="instr">
      <div className="instr-head"><span><b>НАГРУЗКА</b> • CORE LOAD</span><span className="tag">LOAD</span></div>
      <div className="instr-canvas-wrap"><canvas ref={canvasRef} /></div>
    </div>
  )
}
