import { useEffect, useRef } from 'react'
import type { Engine } from '../scene/engine'
import { useEngineFrame } from './useEngine'
import { getVar, hueToHex } from './themeVars'

// Ellipse/arc бросают IndexSizeError на нечисловой (NaN) радиус — Math.max(2, NaN) = NaN.
// Вырожденный кластер (мало частиц / совпадающие центроиды) даёт NaN-моменты → защищаем оси.
const RAD_FLOOR = 2
const RAD_SAFE = (v: number): number => (Number.isFinite(v) && v > RAD_FLOOR ? v : RAD_FLOOR)
// ядро энергии не floored в 2 (умножается на коэффициент <1) — защищаем только от NaN/отрицательного
const CORE_FLOOR = 0.6
const CORE_SAFE = (v: number): number => (Number.isFinite(v) && v > CORE_FLOOR ? v : CORE_FLOOR)

interface Props { engine: Engine; theme: 'dark' | 'light' }

/**
 * Локус распределения энергии — математическая модель окна: по каждому кластеру узла фактические
 * моменты облака частиц (центроид, σ, ковариация → эллипс 1σ с наклоном), энергия = нагрузка×напряжение×частицы.
 * Единый масштаб по обеим осям (форма не искажается). Кривая идёт по центроидам в порядке узлов.
 * От частоты импульсов не зависит — темп задаёт сама сцена.
 */
export function Locus({ engine, theme }: Props): JSX.Element {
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
    const stats = e.clusterStats()
    if (!stats.length) return
    const grid = getVar('--grid', dark)
    const inkDim = getVar('--ink-dim', dark)

    // единый масштаб: нормируем экранную разбросанность центроидов в рамки виджета
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const s of stats) {
      if (s.cx < minX) minX = s.cx; if (s.cx > maxX) maxX = s.cx
      if (s.cy < minY) minY = s.cy; if (s.cy > maxY) maxY = s.cy
    }
    const spanX = Math.max(1, maxX - minX)
    const spanY = Math.max(1, maxY - minY)
    const pad = 16
    const scale = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanY)
    // центр масс центроидов → середина виджета
    let bxc = 0, byc = 0
    for (const s of stats) { bxc += s.cx; byc += s.cy }
    bxc /= stats.length; byc /= stats.length
    const toX = (cx: number): number => W / 2 + (cx - bxc) * scale
    const toY = (cy: number): number => H / 2 + (cy - byc) * scale

    // сетка-фон
    ctx.strokeStyle = grid
    ctx.beginPath()
    ctx.moveTo(W / 2, pad); ctx.lineTo(W / 2, H - pad)
    ctx.moveTo(pad, H / 2); ctx.lineTo(W - pad, H / 2)
    ctx.stroke()

    let maxE = 0.0001
    for (const s of stats) if (s.energy > maxE) maxE = s.energy

    // кривая локуса по центроидам в порядке узлов
    ctx.strokeStyle = getVar('--accent-line', dark)
    ctx.lineWidth = 1
    ctx.beginPath()
    stats.forEach((s, i) => {
      const x = toX(s.cx), y = toY(s.cy)
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
    })
    ctx.stroke()

    // эллипсы 1σ + ядра энергии
    for (const s of stats) {
      const x = toX(s.cx), y = toY(s.cy)
      const rx = RAD_SAFE(s.rx * scale)
      const ry = RAD_SAFE(s.ry * scale)
      const col = hueToHex(e.nodes[s.nodeIndex].hue, dark ? 0.6 : 0.42)
      ctx.strokeStyle = col
      ctx.globalAlpha = s.selected ? 0.95 : 0.5
      ctx.lineWidth = s.selected ? 1.6 : 1
      ctx.beginPath()
      ctx.ellipse(x, y, rx, ry, s.angle, 0, 6.2832)
      ctx.stroke()
      // ядро ∝ √энергии
      const coreR = CORE_SAFE(Math.max(2, 4 + 10 * Math.sqrt(s.energy / maxE)) * Math.min(1, scale / 40 + 0.3))
      ctx.globalAlpha = s.selected ? 1 : 0.7
      ctx.fillStyle = col
      ctx.beginPath()
      ctx.arc(x, y, coreR, 0, 6.2832)
      ctx.fill()
    }
    ctx.globalAlpha = 1

    let sumE = 0
    for (const s of stats) sumE += s.energy
    ctx.fillStyle = inkDim
    ctx.font = '8px monospace'
    ctx.fillText(`${stats.length} NODES · LOCUS · ΣE ${sumE.toFixed(0)}`, pad, H - 4)
  }

  return (
    <div className="instr">
      <div className="instr-head"><span><b>ЛОКУС</b> • ENERGY DISTRIBUTION</span><span className="tag">LOCUS</span></div>
      <div className="instr-canvas-wrap"><canvas ref={canvasRef} /></div>
    </div>
  )
}
