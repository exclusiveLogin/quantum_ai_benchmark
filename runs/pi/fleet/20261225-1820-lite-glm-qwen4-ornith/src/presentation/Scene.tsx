import { useEffect, useRef, useState } from 'react';
import type { AppData, NodeId, TopologyId } from '../types';
import { SceneEngine } from '../domain/engine';
import { loadAppData } from '../data';
import './Scene.css';

/**
 * Scene.tsx (T4) — канвас сцены. Только рендер + вызовы engine: вся математика
 * (вращение, перспектива, курсор, волна, морфинг, пулс) живёт в SceneEngine
 * (src/domain/engine.ts) и берётся оттуда, здесь нет своих формул сцены.
 *
 * Кадр: engine.tick(dt) → чтение projected()/links()/wavesView()/cursorView()
 * → отрисовка Canvas 2D. Один requestAnimationFrame на компонент, отмена в
 * unmount. Цвета — из CSS-переменных темы/акцента и hex узлов из data.json
 * (светлая тема: чернила по правилу автозатемнения UI-CONTRACT §3.2).
 * Canvas учитывает devicePixelRatio; resize — ResizeObserver, без пересоздания.
 */

export interface SceneProps {
  /** Внешний движок (store, T6). Без него сцена создаёт свой engine из данных. */
  engine?: SceneEngine;
  /** Данные приложения; без них грузятся через loadAppData() (кэш). */
  data?: AppData;
  /** Опциональная синхронизация engine с состоянием UI (для store-интеграции). */
  topologyId?: TopologyId;
  focus?: NodeId[];
  speed?: number;
  linkDensity?: number;
  pulseHz?: number;
  particles?: number;
  /** Кадр для приборов (один rAF на приложение): вызывает Telemetry в том же кадре. */
  onFrame?: (frame: { engine: SceneEngine; data: AppData; time: number }) => void;
}

// ── цветовые утилиты (роль цвета — UI-CONTRACT §3.2; геометрию не трогают) ──

type Rgb = readonly [number, number, number];

function parseRgbTriple(csv: string): Rgb | null {
  const parts = csv.split(',').map((s) => Number(s.trim()));
  if (parts.length !== 3 || parts.some((v) => !Number.isFinite(v))) return null;
  return [parts[0]!, parts[1]!, parts[2]!] as const;
}

function parseHex(hex: string): Rgb {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function relLuminance([r, g, b]: Rgb): number {
  const ch = (v: number): number => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

/** Автозатемнение чернил светлой темы — детерминированное правило UI-CONTRACT §3.2. */
function inkFor(rgb: Rgb): Rgb {
  const L = relLuminance(rgb);
  const k = L > 0.55 ? 0.3 : L > 0.4 ? 0.42 : 0.55;
  const c = (v: number): number => Math.max(0, Math.min(255, Math.round(v * k)));
  return [c(rgb[0]), c(rgb[1]), c(rgb[2])] as const;
}

function rgba([r, g, b]: Rgb, alpha: number): string {
  return `rgba(${r},${g},${b},${alpha})`;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Палитра кадра: всё из CSS-переменных и data.json, литералов-цветов нет. */
interface Palette {
  accentRgb: Rgb;
  canvasBg: string;
  light: boolean;
  /** Цвета узлов (тёмная тема: hex; светлая: чернила ink). */
  nodeColors: Rgb[];
}

function readPalette(data: AppData): Palette {
  const cs = getComputedStyle(document.documentElement);
  const accent =
    parseRgbTriple(cs.getPropertyValue('--accent-rgb')) ?? ([0, 240, 255] as const);
  const light = document.documentElement.getAttribute('data-theme') === 'light';
  return {
    // акцент-чернила сцены: в светлой теме автозатемнение по правилу
    // UI-CONTRACT §3.2 (тот же inkFor, что и у узлов), иначе яркий акцент
    // на светлом канвасе растворяет частицы, связи, волну и кольцо курсора
    accentRgb: light ? inkFor(accent) : accent,
    canvasBg: cs.getPropertyValue('--canvas-bg').trim() || '#05070c',
    light,
    nodeColors: data.nodes.map((n) => {
      const rgb = parseHex(n.hex);
      return light ? inkFor(rgb) : rgb;
    }),
  };
}

// ── отрисовка кадра ─────────────────────────────────────────────────────────

function drawFrame(
  ctx: CanvasRenderingContext2D,
  engine: SceneEngine,
  data: AppData,
  pal: Palette,
  w: number,
  h: number,
  timeSec: number,
): void {
  const scene = data.scene;
  const S = Math.min(w, h); // единый масштаб осей: форма не искажается
  const toPxX = (nx: number): number => w / 2 + (nx - 0.5) * S;
  const toPxY = (ny: number): number => h / 2 + (ny - 0.5) * S;

  // фон канваса и фоновое свечение сцены (UI-CONTRACT §7.1)
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = pal.canvasBg;
  ctx.fillRect(0, 0, w, h);
  const glow = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, S * 0.7);
  glow.addColorStop(0, rgba(pal.accentRgb, 0.06));
  glow.addColorStop(1, rgba(pal.accentRgb, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  const proj = engine.projected();
  const n = proj.x.length;
  const pulse = engine.pulse();

  // пол непрозрачности: в светлой теме выше (минимум 0.65 против 0.55)
  const floor = pal.light ? 0.65 : 0.55;

  // нормировка глубины по монотонному масштабу кадра: дальше — мельче и слабее
  let sMin = Infinity;
  let sMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const s = proj.scale[i]!;
    if (s < sMin) sMin = s;
    if (s > sMax) sMax = s;
  }
  const sSpan = Math.max(1e-6, sMax - sMin);

  // принадлежность частицы узлу: непрерывный блок k = floor(i * nodeCount / P)
  const nodeCount = data.nodes.length;
  const focus = new Set(engine.focused());
  const nodeOfParticle = (i: number): number =>
    Math.floor((i * nodeCount) / n) % nodeCount;
  const isFocused = (i: number): boolean => focus.has(data.nodes[nodeOfParticle(i)]!.id);

  const sizeUnit = Math.max(0.8, Math.min(1.4, S / 560)); // px-единица под размер окна

  // ── связи: градиент по прозрачности, медленное мерцание фазой ──
  const links = engine.links();
  ctx.lineCap = 'round';
  for (let li = 0; li < links.length; li++) {
    const { a, b } = links[li]!;
    const x1 = toPxX(proj.x[a]!);
    const y1 = toPxY(proj.y[a]!);
    const x2 = toPxX(proj.x[b]!);
    const y2 = toPxY(proj.y[b]!);
    const focusLink = isFocused(a) || isFocused(b);

    if (focusLink) {
      // связь выбранного узла: alpha пульсом [0.15…0.42], 1.25 px, пунктир 6/7
      const [aLo, aHi] = scene.focusLink.alpha;
      const alpha = pulse ? lerp(aLo, aHi, pulse) : (aLo + aHi) / 2;
      ctx.save();
      ctx.strokeStyle = rgba(pal.accentRgb, alpha);
      ctx.lineWidth = scene.focusLink.lineWidth;
      ctx.setLineDash(scene.focusLink.dashFlow);
      ctx.lineDashOffset = -timeSec * 24;
      ctx.shadowColor = rgba(pal.accentRgb, 0.5);
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.restore();
      continue;
    }

    // мерцание фазой: сеть «дышит», ярче у концов, тише в середине
    const phase = Math.sin(timeSec * 1.3 + li * 2.399); // 2.399 рад — почти irrationale, без узоров
    const flicker = 0.8 + 0.2 * phase;
    const endAlpha = Math.max(floor, 0.34 * flicker) * (pal.light ? 1.6 : 1);
    const midAlpha = endAlpha * 0.3;
    const grad = ctx.createLinearGradient(x1, y1, x2, y2);
    grad.addColorStop(0, rgba(pal.accentRgb, Math.min(1, endAlpha)));
    grad.addColorStop(0.5, rgba(pal.accentRgb, midAlpha));
    grad.addColorStop(1, rgba(pal.accentRgb, Math.min(1, endAlpha)));
    ctx.strokeStyle = grad;
    ctx.lineWidth = scene.linkWidth;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // ── частицы: размер/яркость монотонны по глубине ──
  for (let i = 0; i < n; i++) {
    const depth = (proj.scale[i]! - sMin) / sSpan; // 0 — далеко, 1 — близко
    const x = toPxX(proj.x[i]!);
    const y = toPxY(proj.y[i]!);
    const selected = isFocused(i);

    if (selected) {
      // выбранный кластер: 2.5–3.5 px, цвет узла (ink в светлой теме), свечение
      const color = pal.nodeColors[nodeOfParticle(i)]!;
      const r = lerp(2.5, 3.5, depth) * sizeUnit;
      ctx.save();
      ctx.fillStyle = rgba(color, Math.max(floor, lerp(0.75, 1, depth)));
      ctx.shadowColor = rgba(color, 0.9);
      ctx.shadowBlur = 10 * sizeUnit;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      // покой: точка 1–2 px цвета акцента, без обводок и колец
      const r = lerp(0.8, 1.8, depth) * sizeUnit;
      const alpha = Math.max(floor * 0.75, lerp(0.4, 1, depth));
      ctx.fillStyle = rgba(pal.accentRgb, alpha);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ── ударные волны: кольцо акцента, толщина 2→0 px, затухает ──
  for (const wave of engine.wavesView()) {
    const cx = toPxX(wave.x);
    const cy = toPxY(wave.y);
    ctx.strokeStyle = rgba(pal.accentRgb, Math.min(1, wave.alpha * 0.9));
    ctx.lineWidth = Math.max(0.1, 2 * wave.alpha) * sizeUnit;
    ctx.beginPath();
    ctx.arc(cx, cy, wave.radius * S, 0, Math.PI * 2);
    ctx.stroke();
  }

  // ── кольцо курсора: акцент, 1.5 px, opacity 0.8 ──
  const cursor = engine.cursorView();
  if (cursor) {
    ctx.save();
    ctx.strokeStyle = rgba(pal.accentRgb, 0.8);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(toPxX(cursor.x), toPxY(cursor.y), cursor.radius * S, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

// ── компонент ───────────────────────────────────────────────────────────────

export default function Scene(props: SceneProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<SceneEngine | null>(null);
  const dataRef = useRef<AppData | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  // данные + создание engine (если не пришёл внешний)
  useEffect(() => {
    let live = true;
    const source = props.data ? Promise.resolve(props.data) : loadAppData();
    source
      .then((data) => {
        if (!live) return;
        dataRef.current = data;
        if (!props.engine) engineRef.current = new SceneEngine(data);
        setReady(true);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [props.data, props.engine]);

  // синхронизация engine с UI-состоянием (store, T6); без пропсов — покой
  useEffect(() => {
    const engine = engineRef.current ?? props.engine ?? null;
    const data = dataRef.current;
    if (!engine || !data) return;
    if (props.topologyId !== undefined) engine.setTopology(props.topologyId, data.scene.morphMs);
    if (props.focus !== undefined) engine.setFocus(props.focus);
    if (props.speed !== undefined) engine.setSpeed(props.speed);
    if (props.linkDensity !== undefined) engine.setLinkDensity(props.linkDensity);
    if (props.pulseHz !== undefined) engine.setPulseHz(props.pulseHz);
    if (props.particles !== undefined) engine.setParticleCount(props.particles);
  }, [props.engine, props.topologyId, props.focus, props.speed, props.linkDensity, props.pulseHz, props.particles, ready]);

  // canvas: размер по devicePixelRatio + ResizeObserver, rAF-цикл, ввод
  useEffect(() => {
    const canvas = canvasRef.current;
    const engine = engineRef.current ?? props.engine;
    if (!canvas || !engine || !ready) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let w = 0;
    let h = 0;

    const resize = (): void => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      w = Math.max(1, Math.round(rect.width));
      h = Math.max(1, Math.round(rect.height));
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    // единственный rAF-цикл сцены; dt — секунды от прошлого кадра
    let raf = 0;
    let last = performance.now();
    const loop = (now: number): void => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      const data = dataRef.current;
      if (data && w > 0 && h > 0) {
        engine.tick(dt);
        drawFrame(ctx, engine, data, readPalette(data), w, h, now / 1000);
        // кадр для приборов (один rAF на приложение): осциллограф/эквалайзер/локус
        props.onFrame?.({ engine, data, time: now / 1000 });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    // ввод: курсор и клик-волна в координатах, согласованных с масштабом кадра
    const S = (): number => Math.min(w, h);
    const toNormX = (px: number): number => (px - w / 2) / S() + 0.5;
    const toNormY = (py: number): number => (py - h / 2) / S() + 0.5;
    const onMove = (e: PointerEvent): void => {
      const rect = canvas.getBoundingClientRect();
      engine.cursorAt(toNormX(e.clientX - rect.left), toNormY(e.clientY - rect.top));
    };
    const onLeave = (): void => engine.leaveCursor();
    const onDown = (e: PointerEvent): void => {
      const rect = canvas.getBoundingClientRect();
      engine.applyWave(toNormX(e.clientX - rect.left), toNormY(e.clientY - rect.top));
    };
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('pointerdown', onDown);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointerdown', onDown);
      engine.leaveCursor();
    };
  }, [ready, props.engine]);

  if (failed) {
    return (
      <section className="zone zone--scene" data-testid="scene-zone">
        <p className="scene-error" role="alert">SCENE · DATA ERROR</p>
      </section>
    );
  }

  return (
    <section className="zone zone--scene" data-testid="scene-zone">
      <canvas ref={canvasRef} className="scene-canvas" data-testid="scene-canvas" />
    </section>
  );
}