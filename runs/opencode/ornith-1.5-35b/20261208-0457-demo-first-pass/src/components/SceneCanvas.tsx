/** Сцена: canvas 2D + постоянный объект Scene (не пересоздаётся при выборе/пресете). rAF-loop интегирует
 *  и рисует каждый кадр; параметры читаются из ref (свежие без ремаунта). Курсор → отталкивание, клик → волна. */

import { useEffect, useRef } from 'react';
import { useStore, resolveAccent } from '../store';
import { Scene } from '../engine/scene';
import type { SceneParams } from '../engine/scene';
import { useSceneRef } from './SceneContext';

export function SceneCanvas() {
  const { state } = useStore();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** Реф на движок — из SceneContext (общий с приборами; создаётся здесь, читается в Instruments). */
  const sceneRef = useSceneRef();
  const paramsRef = useRef<SceneParams>(emptyParams());
  const cursorRef = useRef<{ x: number; y: number; inside: boolean } | null>(null);
  const lastTopoRef = useRef<string | null>(null);
  const lastCountRef = useRef<number>(0);

  // параметры кадра — свежие на каждом рендере (без эффекта, без ремаунта движка)
  paramsRef.current = {
    speed: state.sliders.speed,
    linkDensity: state.sliders.linkDensity,
    pulseHz: state.sliders.pulseHz,
    accent: resolveAccent(state),
    selectedNodes: new Set(state.selectedNodes),
    litNodes: new Set(state.litNodes),
    cursor: cursorRef.current,
  };

  /** Инициализация движка после загрузки данных (один раз). */
  useEffect(() => {
    if (!state.loaded || sceneRef.current) return;
    const scene = new Scene(state.sliders.particleCount, state.nodes);
    scene.init(state.topology);
    sceneRef.current = scene;
    lastTopoRef.current = state.topology;
    lastCountRef.current = state.sliders.particleCount;
  }, [state.loaded, state.nodes, state.topology]);

  /** Морфинг при смене топологии. */
  useEffect(() => {
    const scene = sceneRef.current;
    if (scene && state.loaded && state.topology !== lastTopoRef.current) {
      scene.setTopology(state.topology, state.core?.morphMs ?? 850, performance.now());
      lastTopoRef.current = state.topology;
    }
  }, [state.topology]);

  /** Смена числа частиц — пересгенерация формы (легитимно: частиц стало больше/меньше). Дебаунс: при
   *  перетягивании слайдера не перес генерировать на каждом промежуточном значении — каждый вызов
   *  перезапускает морф ~0.85 с от нынешних позиций, и при цепочке сдвигов геометрия «чёрнит/дрейфует»
   *  в реальном времени (всегда в середине морфа). Применяем один раз когда слайдер остановился — одна
   *  чистая морф к финальному числу («при выборе количества»). */
  const countTimer = useRef(0);
  useEffect(() => {
    if (!state.loaded) return;
    clearTimeout(countTimer.current);
    countTimer.current = setTimeout(() => {
      const scene = sceneRef.current;
      if (scene && state.sliders.particleCount !== lastCountRef.current) {
        scene.setParticleCount(state.sliders.particleCount);
        lastCountRef.current = state.sliders.particleCount;
      }
    }, 160);
  }, [state.sliders.particleCount]);

  /** Буфер canvas = размер дисплея (иначе дефолт 300×150 растягивается CSS → размытие/искажение частиц).
   Синхронизируем при загрузке и при любом ресайзе окна. Рендер ниже рисует в CSS-пикселях (rect.w/h). */
  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const sync = () => { canvas.width = Math.round(canvas.clientWidth); canvas.height = Math.round(canvas.clientHeight); };
    sync();
    const ro = new ResizeObserver(sync); ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  /** rAF-loop: интеграция + рендер. */
  useEffect(() => {
    const canvas = canvasRef.current!;
    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      const scene = sceneRef.current;
      if (scene) {
        // курсор живёт в ref и не вызывает re-render — подтягиваем его свежим каждый кадр,
        // иначе paramsRef простывает (cursor: null) и сцена не реагирует на движение мыши.
        paramsRef.current.cursor = cursorRef.current;
        const rect = canvas.getBoundingClientRect();
        const w = rect.width, h = rect.height;
        // на ресайзе между кадрами буфер может отстать — догоняем перед рендером
        if (canvas.width !== Math.round(w) || canvas.height !== Math.round(h)) {
          canvas.width = Math.round(w); canvas.height = Math.round(h);
        }
        scene.update(dt, paramsRef.current, now, w, h);
        scene.render(canvas.getContext('2d')!, paramsRef.current, w, h);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const onMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    cursorRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top, inside: true };
  };
  const onLeave = () => { if (cursorRef.current) cursorRef.current = { ...cursorRef.current, inside: false }; };
  const onClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    sceneRef.current?.click(e.clientX - rect.left, e.clientY - rect.top);
  };

  return (
    <section className="zone scene">
      <canvas
        ref={canvasRef}
        className="scene-canvas"
        onMouseMove={onMove}
        onMouseLeave={onLeave}
        onClick={onClick}
      />
    </section>
  );
}

function emptyParams(): SceneParams {
  return { speed: 1, linkDensity: 0.55, pulseHz: 1.2, accent: '#00f0ff', selectedNodes: new Set(), litNodes: new Set(), cursor: null };
}
