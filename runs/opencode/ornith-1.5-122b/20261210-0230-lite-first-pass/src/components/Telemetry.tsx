import { useEffect, useRef, useState } from 'react'
import type { Engine } from '../scene/engine'
import type { LogLine } from '../scene/types'

const LEVEL_COLOR: Record<string, string> = {
  BOOT: 'var(--accent)',
  INFO: 'var(--ink-faint)',
  PULSE: 'var(--accent)',
  WARN: 'var(--warn)',
  DRIFT: 'var(--accent)',
}

function fmtTime(ms: number): string {
  const s = Math.floor(ms / 1000)
  const mm = String(Math.floor(s / 60)).padStart(2, '0')
  const ss = String(s % 60).padStart(2, '0')
  const mmm = String(Math.floor(ms % 1000)).padStart(3, '0')
  return `${mm}:${ss}.${mmm}`
}

/**
 * Терминальный лог. Анимация всплывает ТОЛЬКО новая строка (стабильный ключ — id, не индекс),
 * остальные съезжают вверх без перемонтажа списка → терминал не мерцает. Автопрокрутка плавным
 * твином и только пока пользователь у низа; отлистал вверх — не тащим насильно.
 */
export function Telemetry({ engine }: { engine: Engine }): JSX.Element {
  const [lines, setLines] = useState<LogLine[]>(engine.lines)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const nearBottomRef = useRef(true)
  const scrollRaf = useRef(0)
  const lastIdRef = useRef<number>(lines.length ? lines[lines.length - 1].id : -1)

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return

    // подписка: React-перерисовка ТОЛЬКО при появлении новой строки (не каждый кадр движка)
    const off = engine.store.subscribe(() => {
      const cur = engine.lines
      const last = cur[cur.length - 1]
      if (!last || last.id === lastIdRef.current) return
      lastIdRef.current = last.id
      setLines(cur)
      nearBottomRef.current = isNearBottom(scroller)
    })

    // плавная автопрокрутка к низу, пока пользователь у нижнего края
    const tick = (): void => {
      if (nearBottomRef.current && scroller) {
        const target = scroller.scrollHeight - scroller.clientHeight
        const delta = target - scroller.scrollTop
        if (Math.abs(delta) > 0.5) {
          scroller.scrollTop += delta * 0.18 // твин ~ease-out, без прыжка
        } else {
          scroller.scrollTop = target
        }
      }
      scrollRaf.current = requestAnimationFrame(tick)
    }
    scrollRaf.current = requestAnimationFrame(tick)

    const onScroll = (): void => {
      nearBottomRef.current = isNearBottom(scroller)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      off()
      cancelAnimationFrame(scrollRaf.current)
      scroller.removeEventListener('scroll', onScroll)
    }
  }, [engine])

  return (
    <div className="log-zone">
      <div className="zone-head"><span className="dot" /><span><b>ТЕЛЕМЕТРИЯ</b> • TERMINAL</span></div>
      <div className="log-body scroll" ref={scrollerRef}>
        {lines.map((ln, i) => (
          <div key={ln.id} className={i === lines.length - 1 ? 'log-line entering' : 'log-line'}>
            <span className="log-time">[{fmtTime(ln.timeMs)}]</span>{' '}
            <span className={ln.source === 'CORE' ? 'log-src-core' : 'log-src-c'}>{ln.source}</span>{' '}
            •{' '}
            <span className="log-lvl" style={{ color: LEVEL_COLOR[ln.level] }}>{ln.level}</span>{' '}
            • <span className="log-code">{ln.code}</span> · <span className="log-val">{ln.value}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function isNearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < 60
}
