import { useEffect, useRef } from 'react'
import type { Engine } from '../scene/engine'

/**
 * Отрисовка прибора напрямую из подписки движка — БЕЗ React-перерисовки компонента каждый кадр.
 * Движок вызывает store.emit() на каждом шаге; здесь колбэк paint() делает clearRect + рисовку
 * императивно (тот же приём, что и в SceneCanvas). React пересобирается только при смене deps
 * (смена темы и пр.), чтобы замкнуть свежий dark/параметры в замыкание.
 *
 * Раньше приборы рисовались через useEngineFrame → setTick каждый кадр: React перерисовывал
 * subtree и заново запускал effect-рисовку сквозь планировщик React, конкурируя с rAF-циклом
 * сцены за главный поток → фризы при движении. Прямая подписка убирает React из per-frame пути.
 *
 * Возвращает ref на canvas — его и кладём в JSX (<canvas ref={...}>).
 */
export function useEngineCanvas(
  engine: Engine,
  deps: readonly unknown[],
  paint: (ctx: CanvasRenderingContext2D, W: number, H: number) => void,
): React.RefObject<HTMLCanvasElement> {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // свежий paint каждый рендер, чтобы effect не переподписывался на каждую анимацию
  const paintRef = useRef(paint)
  paintRef.current = paint

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let dpr = Math.min(window.devicePixelRatio || 1, 2)

    const resize = (): void => {
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      const rect = canvas.getBoundingClientRect()
      canvas.width = Math.max(1, Math.round(rect.width * dpr))
      canvas.height = Math.max(1, Math.round(rect.height * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      paintRef.current(ctx, rect.width, rect.height)
    }
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    resize()

    const off = engine.store.subscribe(() =>
      paintRef.current(ctx, canvas.width / dpr, canvas.height / dpr),
    )
    return () => {
      off()
      ro.disconnect()
    }
    // deps — только то, что меняет саму картину (тема); tick НЕ нужен: рисуем по emit напрямую
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, ...deps])

  return canvasRef
}
