import { useEffect, useRef, useState } from 'react';
import { useSyncExternalStore } from 'react';
import type { SceneData } from '../types';
import { hexToRgb, rgba, ink, SceneEngine } from '../scene/engine';
import type { UiStore } from '../state';

declare global {
  interface Window {
    /** Измерительная ручка для приёмки (скрипт прогонки читает счётчики движка). */
    __qnc?: { engine: SceneEngine; store: UiStore };
  }
}
import { Header } from './Header';
import { Inspector } from './Inspector';
import { TerminalLog } from './TerminalLog';
import { Oscilloscope } from './Oscilloscope';
import { Equalizer } from './Equalizer';
import { Locus } from './Locus';
import { Dock } from './Dock';

/**
 * Ядро экрана: 5 зон, движок сцены (вне React), синхронизация параметров
 * и CSS-переменные темы/акцента. Акцент — один цвет на весь интерфейс и сцену.
 */
export function Core({ data, store }: { data: SceneData; store: UiStore }): React.JSX.Element {
  const st = useSyncExternalStore(store.subscribe, store.get);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<SceneEngine | null>(null);
  const [engine, setEngine] = useState<SceneEngine | null>(null);

  // движок создаётся один раз и живёт вне React-рендеров
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const s = store.get();
    const e = new SceneEngine(canvas, data, {
      topologyId: s.topologyId,
      speed: s.speed,
      linkDensity: s.linkDensity,
      particleCount: s.particleCount,
      selected: s.selected,
      accent: store.accentColor(data),
      theme: s.theme,
    });
    e.start();
    engineRef.current = e;
    setEngine(e);
    // измерительная ручка для приёмки: скрипт прогонки читает счётчики и снапшот движка
    window.__qnc = { engine: e, store };
    return () => {
      e.destroy();
      engineRef.current = null;
      if (window.__qnc?.engine === e) delete window.__qnc;
    };
  }, [data, store]);

  // параметры — подпиской: смена топологии/частиц морфится движком, без пересоздания
  useEffect(() => {
    const unsub = store.subscribe(() => {
      const s = store.get();
      engineRef.current?.setParams({
        topologyId: s.topologyId,
        speed: s.speed,
        linkDensity: s.linkDensity,
        particleCount: s.particleCount,
        selected: s.selected,
        accent: store.accentColor(data),
        theme: s.theme,
      });
    });
    return unsub;
  }, [data, store]);

  // тема и акцент — один набор переменных: переключение не требует правок в разметке
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', st.theme);
    const raw = store.accentColor(data);
    // светлая тема: тёмные чернила (множитель ~0.55) — светлое гало на белом не читается
    const accent = st.theme === 'light' ? ink(raw, 0.55) : raw;
    const [r, g, b] = hexToRgb(raw);
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-rgb', `${r},${g},${b}`);
    root.style.setProperty('--accent-soft', rgba(accent, 0.14));
    root.style.setProperty('--accent-glow', rgba(accent, 0.5));
    // скроллбары в теме: ползунок — из акцента (явные rgba, без color-mix)
    root.style.setProperty('--scroll-thumb', rgba(accent, 0.42));
    root.style.setProperty('--scroll-thumb-hot', rgba(accent, 0.82));
    root.style.setProperty(
      '--scroll-track',
      st.theme === 'light' ? 'rgba(20,30,50,0.07)' : 'rgba(255,255,255,0.04)',
    );
  }, [st.theme, st.accentId, st.presetId, data, store]);

  // курсор и клик по сцене
  const onPointerMove = (e: React.PointerEvent<HTMLElement>): void => {
    const rect = e.currentTarget.getBoundingClientRect();
    engineRef.current?.setCursor(e.clientX - rect.left, e.clientY - rect.top, true);
  };
  const onPointerLeave = (): void => {
    engineRef.current?.setCursor(0, 0, false);
  };
  const onPointerDown = (e: React.PointerEvent<HTMLElement>): void => {
    const rect = e.currentTarget.getBoundingClientRect();
    engineRef.current?.click(e.clientX - rect.left, e.clientY - rect.top);
  };

  return (
    <div className="app">
      <Header data={data} />
      <Inspector data={data} />
      <section
        className="scene-zone panel"
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
        onPointerDown={onPointerDown}
      >
        <canvas ref={canvasRef} className="scene-canvas" />
        <span className="scene-tag">SCENE · CANVAS 2D</span>
      </section>
      <div className="telemetry-zone">
        <TerminalLog data={data} />
        <Oscilloscope data={data} store={store} />
        <Equalizer data={data} store={store} engine={engine} />
        <Locus data={data} store={store} engine={engine} />
      </div>
      <Dock data={data} />
    </div>
  );
}
