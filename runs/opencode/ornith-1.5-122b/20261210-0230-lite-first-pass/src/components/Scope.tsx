import { useEffect, useRef } from 'react'
import type { Engine } from '../scene/engine'
import { useEngineFrame } from './useEngine'
import { getVar } from './themeVars'

interface Props { engine: Engine; theme: 'dark' | 'light' }

/**
 * Осциллограф (второй canvas): сетка, два канала — CH1 импульсы (циан), CH2 энергия ядра (розовый),
 * скользящее окно времени и горизонтальный градиентный шлейф затухания («ЭПТ-луч»). Управляется
 * частотой импульсов; приборы от него не зависят.
 */
export function Scope({ engine, theme }: Props): JSX.Element {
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
    const grid = getVar('--grid', dark)
    const padL = 4, padR = 4, padT = 4, padB = 4
    const plotW = W - padL - padR
    const plotH = H - padT - padB

    // сетка
    ctx.strokeStyle = grid
    ctx.lineWidth = 1
    for (let i = 0; i <= 4; i++) {
      const x = padL + (plotW * i) / 4
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, H - padB); ctx.stroke()
    }
    for (let i = 0; i <= 3; i++) {
      const y = padT + (plotH * i) / 3
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke()
    }

    const { ch1, ch2 } = engine.scope()
    drawChannel(ctx, ch1, '#26e6ff', padL, plotW, plotH, padT)
    drawChannel(ctx, ch2, '#ff6fae', padL, plotW, plotH, padT)
  }

  return (
    <div className="scope-zone">
      <div className="zone-head"><span className="dot" /><span><b>ОСЦИЛЛОГРАФ</b> • OSCILLOSCOPE</span></div>
      <div className="instr" style={{ flex: '1 1 auto', minHeight: 0 }}>
        <div className="instr-canvas-wrap" style={{ height: '100%' }}><canvas ref={canvasRef} /></div>
      </div>
      <div className="scope-legend">
        <span><i style={{ background: '#26e6ff' }} />CH1 импульсы</span>
        <span><i style={{ background: '#ff6fae' }} />CH2 энергия ядра</span>
      </div>
    </div>
  )
}

/** Один канал: полилиния по времени с горизонтальным градиентным шлейфом (хвост прозрачен). */
function drawChannel(
  ctx: CanvasRenderingContext2D,
  buf: number[],
  color: string,
  padL: number,
  plotW: number,
  plotH: number,
  padT: number,
): void {
  if (buf.length < 2) return
  const rgb = hexRgb(color)
  // градиент вдоль оси времени: правый край (луч) яркий, левый (шлейф) затухает
  const grad = ctx.createLinearGradient(padL, 0, padL + plotW, 0)
  grad.addColorStop(0, `rgba(${rgb}, 0.05)`)
  grad.addColorStop(0.7, `rgba(${rgb}, 0.55)`)
  grad.addColorStop(1, `rgba(${rgb}, 0.95)`)
  ctx.strokeStyle = grad
  ctx.lineWidth = 1.3
  ctx.beginPath()
  for (let i = 0; i < buf.length; i++) {
    const x = padL + (i / (buf.length - 1)) * plotW
    const y = padT + (1 - buf[i]) * plotH
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
  }
  ctx.stroke()
  // мягкое свечение головы луча
  ctx.save()
  ctx.globalAlpha = 0.5
  ctx.strokeStyle = `rgba(${rgb}, 0.9)`
  ctx.lineWidth = 2.4
  ctx.beginPath()
  const i0 = Math.max(0, buf.length - 6)
  for (let i = i0; i < buf.length; i++) {
    const x = padL + (i / (buf.length - 1)) * plotW
    const y = padT + (1 - buf[i]) * plotH
    if (i === i0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
  }
  ctx.stroke()
  ctx.restore()
}

function hexRgb(hex: string): string {
  const m = hex.replace('#', '')
  const n = parseInt(m.length === 3 ? m.split('').map((c) => c + c).join('') : m, 16)
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`
}
