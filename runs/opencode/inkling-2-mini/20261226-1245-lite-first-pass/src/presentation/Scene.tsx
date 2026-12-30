/**
 * Сцена (Canvas 2D): частицы топологии, связи с градиентом и мерцанием,
 * вращение/перспектива/проекция из scene.ts, курсор-отталкивание, клик-волна,
 * морфинг 850 мс при смене топологии.
 *
 * Цвета — из CSS-переменных (токены в Scene.css) и данных (data.json: акцент
 * пресета/акцента, hex узлов), не хардкод. Canvas рисуется на одном
 * requestAnimationFrame; кадр отменяется при unmount.
 */
import { useEffect, useRef } from 'react';
import type { DataBundle, ThemeId, TopologyId } from '../domain/types';
import { generators } from '../domain/topologies';
import { nodeIndices } from '../domain/clusters';
import { buildLinks, linkAlpha } from '../domain/links';
import type { Link } from '../domain/links';
import { SceneEngine } from '../domain/scene';
import { inkHex } from '../application/store';
import './Scene.css';

/** Фиксированный seed генераторов — раскладка детерминирована. */
const SEED = 42;
/** Единичное поле сцены: 0.5 * min(w, h) в пикселях. */
const UNIT_FIT = 0.5;

/**
 * Целевой наклон камеры по ключу топологии (data.json: camera).
 * tiltX — крен X (наклон камеры), rollZ — крен Z.
 */
const CAMERA_TILTS: Record<string, { tiltX: number; rollZ: number }> = {
  'slight-tilt': { tiltX: 0.25, rollZ: 0 },
  'above-ring': { tiltX: 1.05, rollZ: 0 },
  'near-top': { tiltX: 1.30, rollZ: 0 },
  'along-axis': { tiltX: 1.15, rollZ: 0.1 },
  'across-axis': { tiltX: 0.1, rollZ: 0.35 },
  'into-root': { tiltX: -0.55, rollZ: 0 },
  'slow-orbit': { tiltX: 0.35, rollZ: 0.15 },
  'near-frontal': { tiltX: 0.12, rollZ: 0 },
  isometric: { tiltX: 0.7, rollZ: 0.5 },
  'low-orbit': { tiltX: 0.9, rollZ: -0.3 },
  'into-throat': { tiltX: 1.3, rollZ: 0 },
};

function cameraTilt(key: string | undefined): { tiltX: number; rollZ: number } {
  return CAMERA_TILTS[key ?? ''] ?? CAMERA_TILTS['slight-tilt'];
}

/** hex '#rrggbb' (или '#rgb') → [r, g, b]. */
function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '').trim();
  if (h.length === 3) {
    return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
  }
  if (h.length === 6) {
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  return [0, 240, 255];
}

function rgba([r, g, b]: [number, number, number], a: number): string {
  return `rgba(${r},${g},${b},${a.toFixed(3)})`;
}

function readToken(el: HTMLElement, name: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim();
}

/** Кадр сцены для приборов телеметрии: проекция всех частиц кадра. */
export interface SceneFrame {
  /** мс от старта сессии. */
  nowMs: number;
  /** Экранные координаты частиц (единичное поле, центр (0,0), y вниз). */
  positions: { x: number; y: number }[];
  /** Глубина 0..1 по одной позиции на частицу (0 — ближе к камере). */
  depths: number[];
  /** Индекс кластера (0..nodeCount-1) по одной позиции на частицу. */
  nodeIndices: number[];
  /** Средняя яркость частиц кадра (0..1) — медленная волна энергии ядра. */
  meanAlpha: number;
}

export interface SceneProps {
  bundle: DataBundle;
  /** Тема (для автозатемнения оттенков узлов в светлой теме). */
  theme?: ThemeId;
  topologyId?: TopologyId;
  particleCount?: number;
  speed?: number;
  linkDensity?: number;
  /** Акцент hex (из data.json; в светлой теме — затемнённая версия). */
  accent?: string;
  /** id выбранных узлов (мультивыбор). */
  selection?: string[];
  /** Вызывается каждый кадр с проекцией сцены (приборы телеметрии). */
  onFrame?: (frame: SceneFrame) => void;
}

export function Scene(props: SceneProps) {
  const { bundle } = props;
  const preset = bundle.presets[0];
  const topologyId = props.topologyId ?? preset?.topology ?? 'sphere';
  const particleCount = props.particleCount ?? bundle.particleCountDefault;
  const speed = props.speed ?? preset?.speed ?? 1;
  const linkDensity = props.linkDensity ?? preset?.linkDensity ?? 1;
  const accent = props.accent ?? preset?.accent ?? '';
  const selection = props.selection ?? [];
  const nodeCount = bundle.nodes.length;
  const topologyDef = bundle.topologies.find((t) => t.id === topologyId);

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<SceneEngine | null>(null);
  const linksRef = useRef<Link[]>([]);
  const sizeRef = useRef({ w: 1, h: 1 });
  const startRef = useRef(0);
  const lastNowRef = useRef(0);
  const prevTopologyRef = useRef<TopologyId | null>(null);
  const prevCountRef = useRef<number>(particleCount);
  // Колбэк кадра телеметрии — читается из ref, чтобы не пересоздавать цикл.
  const onFrameRef = useRef(props.onFrame);
  onFrameRef.current = props.onFrame;

  const light = props.theme === 'light';

  const latestRef = useRef({
    topologyId,
    particleCount,
    speed,
    linkDensity,
    accent,
    selection,
    nodeCount,
    /** Оттенки узлов; в светлой теме — автозатемнённые (канон §1). */
    nodeHex: bundle.nodes.map((n) => inkHex(n.hex, light)),
    cameraKey: topologyDef?.camera,
  });
  latestRef.current = {
    topologyId,
    particleCount,
    speed,
    linkDensity,
    accent,
    selection,
    nodeCount,
    nodeHex: bundle.nodes.map((n) => inkHex(n.hex, light)),
    cameraKey: topologyDef?.camera,
  };

  // Пересчёт связей при смене топологии/количества/плотности/выбора.
  useEffect(() => {
    const points = generators[topologyId](particleCount, SEED);
    const indices = nodeIndices(particleCount, nodeCount);
    const focused = selection
      .map((id) => bundle.nodes.findIndex((n) => n.id === id))
      .filter((i) => i >= 0);
    linksRef.current = buildLinks(points, indices, { density: linkDensity, focusedNodes: focused });
  }, [topologyId, particleCount, linkDensity, selection, bundle, nodeCount]);

  // Основной цикл: один requestAnimationFrame, отмена при unmount.
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrapper = wrapperRef.current;
    if (!canvas || !wrapper) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const p = latestRef.current;
    const engine = new SceneEngine({ particleCount: p.particleCount, nodeCount: p.nodeCount });
    engineRef.current = engine;
    startRef.current = performance.now();
    lastNowRef.current = startRef.current;
    const now = () => performance.now() - startRef.current;

    const points = generators[p.topologyId](p.particleCount, SEED);
    engine.reset(points, nodeIndices(p.particleCount, p.nodeCount), now());
    const cam = cameraTilt(p.cameraKey);
    engine.setCameraTarget(cam.tiltX, cam.rollZ);

    prevTopologyRef.current = p.topologyId;
    prevCountRef.current = p.particleCount;

    const resize = () => {
      const rect = wrapper.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      sizeRef.current = { w, h };
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrapper);

    const draw = () => {
      const cur = latestRef.current;
      const nowMs = now();
      const { w, h } = sizeRef.current;
      const unitScale = Math.min(w, h) * UNIT_FIT;
      const cx = w / 2;
      const cy = h / 2;

      const bg = readToken(canvas, '--scene-bg') || 'transparent';
      const accentHex = readToken(canvas, '--scene-accent') || '#00f0ff';
      const accent = hexToRgb(accentHex);
      const glowOpacity = parseFloat(readToken(canvas, '--scene-glow-opacity')) || 0.14;
      const ringOpacity = parseFloat(readToken(canvas, '--scene-ring-opacity')) || 0.22;
      const waveOpacity = parseFloat(readToken(canvas, '--scene-wave-opacity')) || 0.55;
      // Светлая тема: тонкие линии и ядра ярче (канон §1, «пол непрозрачности выше»).
      const lineBoost = parseFloat(readToken(canvas, '--scene-line-boost')) || 1;

      // Фон и свечение по центру.
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.min(w, h) * 0.55);
      glow.addColorStop(0, rgba(accent, glowOpacity));
      glow.addColorStop(1, rgba(accent, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      const projected = engine.project();

      // Выбор — исключение на сцене (spec/DESIGN.md §4, spec/CLICK-MAP.md §3):
      // кластер выбранного узла уходит с акцента на оттенок узла, становится
      // крупнее и ярче, связи кластера — оттенок узла, остальные связи гаснут;
      // без выбора всё в акценте. Волна, кольцо курсора и свечение — всегда
      // на акценте (клик узел не красит).
      const selectedNodes = new Set(
        cur.selection
          .map((id) => bundle.nodes.findIndex((n) => n.id === id))
          .filter((i) => i >= 0),
      );
      const hasSelection = selectedNodes.size > 0;
      const restDim = hasSelection ? 0.38 : 1;

      // Связи: градиент прозрачности вдоль отрезка + мерцание.
      const links = linksRef.current;
      for (const link of links) {
        const a = projected[link.a];
        const b = projected[link.b];
        if (!a || !b) continue;
        const x0 = cx + a.x * unitScale;
        const y0 = cy + a.y * unitScale;
        const x1 = cx + b.x * unitScale;
        const y1 = cy + b.y * unitScale;
        // Связь выбранного кластера — оттенок узла (первый конец), покой — акцент.
        const linkRgb = link.focused ? hexToRgb(cur.nodeHex[a.node] ?? accentHex) : accent;
        const la = (t: number) =>
          Math.min(
            1,
            linkAlpha(link, t, nowMs, { gradient: true, flicker: true }) *
              lineBoost *
              (link.focused ? 1 : restDim),
          );
        const grad = ctx.createLinearGradient(x0, y0, x1, y1);
        grad.addColorStop(0, rgba(linkRgb, la(0)));
        grad.addColorStop(0.5, rgba(linkRgb, la(0.5)));
        grad.addColorStop(1, rgba(linkRgb, la(1)));
        ctx.strokeStyle = grad;
        ctx.lineWidth = link.width * unitScale * 0.0055 * (lineBoost > 1 ? 1.25 : 1);
        ctx.setLineDash(link.dash ?? []);
        if (link.focused) {
          ctx.shadowColor = rgba(linkRgb, 0.8);
          ctx.shadowBlur = 6;
        } else {
          ctx.shadowBlur = 0;
        }
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.setLineDash([]);
      }

      // Частицы: покой — акцент, выбранные кластеры — hex узла, крупнее и ярче.
      for (let i = 0; i < projected.length; i++) {
        const p = projected[i];
        const px = cx + p.x * unitScale;
        const py = cy + p.y * unitScale;
        const nodeHex = cur.nodeHex[p.node] ?? '';
        const isSelected = hasSelection && nodeHex !== '' && selectedNodes.has(p.node);
        const r = Math.max(1.2, 0.011 * p.scale * unitScale) * (isSelected ? 1.7 : 1);
        if (isSelected) {
          const rgb = hexToRgb(nodeHex);
          ctx.fillStyle = rgba(rgb, Math.min(1, Math.max(0.75, p.alpha) * lineBoost));
          ctx.shadowColor = rgba(rgb, 0.9);
          ctx.shadowBlur = 10;
        } else {
          ctx.fillStyle = rgba(accent, Math.min(1, p.alpha * lineBoost));
          ctx.shadowBlur = 0;
        }
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      // Клик-волна: кольцо расходится от точки клика.
      const wave = engine.waveState(nowMs);
      if (wave) {
        const wx = cx + wave.x * unitScale;
        const wy = cy + wave.y * unitScale;
        const wr = wave.radius * unitScale;
        ctx.strokeStyle = rgba(accent, wave.amplitude * waveOpacity);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(wx, wy, wr, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Кольцо курсора.
      if (engine.cursor.active) {
        const rx = cx + engine.cursor.x * unitScale;
        const ry = cy + engine.cursor.y * unitScale;
        const rr = engine.cursorRadius * unitScale;
        ctx.strokeStyle = rgba(accent, ringOpacity);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(rx, ry, rr, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Кадр для приборов телеметрии: проекция + глубина + индекс кластера.
      const positions = new Array<{ x: number; y: number }>(projected.length);
      const depths = new Array<number>(projected.length);
      const nodeIndices = new Array<number>(projected.length);
      let alphaSum = 0;
      for (let i = 0; i < projected.length; i++) {
        positions[i] = { x: projected[i].x, y: projected[i].y };
        depths[i] = projected[i].depth01;
        nodeIndices[i] = projected[i].node;
        alphaSum += projected[i].alpha;
      }
      onFrameRef.current?.({
        nowMs,
        positions,
        depths,
        nodeIndices,
        meanAlpha: projected.length > 0 ? alphaSum / projected.length : 0,
      });
    };

    const loop = () => {
      const nowMs = now();
      const dt = Math.min(100, Math.max(0, nowMs - lastNowRef.current));
      lastNowRef.current = nowMs;
      const cur = latestRef.current;
      engine.update(dt, cur.speed, nowMs);
      draw();
      raf = requestAnimationFrame(loop);
    };
    let raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Реакция на смену топологии/количества частиц.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const p = latestRef.current;
    const nowMs = performance.now() - startRef.current;
    const points = generators[p.topologyId](p.particleCount, SEED);
    if (prevCountRef.current !== p.particleCount) {
      prevCountRef.current = p.particleCount;
      engine.reset(points, nodeIndices(p.particleCount, p.nodeCount), nowMs);
    } else if (prevTopologyRef.current !== p.topologyId) {
      prevTopologyRef.current = p.topologyId;
      engine.setTopology(points, nodeIndices(p.particleCount, p.nodeCount), nowMs);
    }
    const cam = cameraTilt(p.cameraKey);
    engine.setCameraTarget(cam.tiltX, cam.rollZ);
  }, [topologyId, particleCount, bundle]);

  const unitCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const { w, h } = sizeRef.current;
    const unitScale = Math.min(w, h) * UNIT_FIT;
    return {
      x: (e.clientX - rect.left - w / 2) / unitScale,
      y: (e.clientY - rect.top - h / 2) / unitScale,
    };
  };

  return (
    <div
      ref={wrapperRef}
      className="scene"
      data-testid="scene-stage"
      data-topology={topologyId}
      style={{ ['--scene-accent' as string]: accent } as React.CSSProperties}
    >
      <canvas
        ref={canvasRef}
        className="scene__canvas"
        data-testid="scene-canvas"
        aria-label="Quantum Neural Core — сцена"
        onPointerMove={(e) => {
          const c = engineRef.current;
          const pos = unitCoords(e);
          if (!c || !pos) return;
          c.setCursor(pos.x, pos.y, true);
        }}
        onPointerDown={(e) => {
          const c = engineRef.current;
          const pos = unitCoords(e);
          if (!c || !pos) return;
          c.setCursor(pos.x, pos.y, true);
          c.triggerWave(pos.x, pos.y, performance.now() - startRef.current);
        }}
        onPointerLeave={() => {
          const c = engineRef.current;
          if (c) c.setCursor(0, 0, false);
        }}
      />
    </div>
  );
}
