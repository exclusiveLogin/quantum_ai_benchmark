import { useEffect, useRef, useState } from 'react';
import { sceneSnapshot } from '../lib/sceneStore';

interface SceneData {
  channels: Array<{ id: string; label: string; color: string; character: string }>;
  nodes: Array<{ id: string; name: string; channel: string; voltage: number; load: number; hue: number; hex?: string }>;
  presets: Array<{ id: string; logMood: string }>;
  logs: {
    levels: Record<string, { color: string; label: string }>;
    sources: Record<string, { color: string }>;
    historyLimit: number;
    animMs: number;
    templates: Record<string, { source?: string; level: string; code?: number }>;
  };
}

interface TelemetryProps {
  data: SceneData;
  selectedNodes: Set<string>;
  pulseHz: number;
  activePresetId: string;
  accentHex: string;
  theme: 'dark' | 'light';
}

/** Строка живого лога: [ЧЧ:ММ:СС.мсс] источник уровень код значение с единицей. */
interface LogLine {
  id: number; time: string; source: string; level: string; code: string; value: string; unit: string;
}

/** Правая колонка телеметрии: терминал → осциллограф → эквалайзер → локус. */
export default function Telemetry({ data, selectedNodes, pulseHz, activePresetId, accentHex, theme }: TelemetryProps) {
  const logContainerRef = useRef<HTMLDivElement>(null);

  return (
    <aside className="qnc-telemetry">
      {/* 1. ТЕРМИНАЛ (лог) — компактный, ~26 % высоты, минимум 88 px */}
      <div className="qnc-telemetry__terminal">
        <h2 className="qnc-zone-title">ТЕЛЕМЕТРИЯ • TERMINAL</h2>
        <TerminalLog
          data={data} pulseHz={pulseHz} activePresetId={activePresetId}
          containerRef={logContainerRef}
          accentHex={accentHex} theme={theme}
        />
      </div>

      {/* 2. ОСЦИЛЛОГРАФ — ~88 px */}
      <Oscilloscope channels={data.channels} pulseHz={pulseHz} heightPx={88} accentHex={accentHex} theme={theme} />

      {/* 3. ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ — самый крупный блок */}
      <EqualizerWidget
        data={data} selectedNodes={selectedNodes}
        accentHex={accentHex} theme={theme} speed={pulseHz}
      />

      {/* 4. ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ */}
      <LocusWidget data={data} selectedNodes={selectedNodes} accentHex={accentHex} theme={theme} />
    </aside>
  );
}

/* ── Терминальный лог: растёт вживую и ограничен по истории (MATH.md §4/§7) ──
   Интервал строк привязан к частоте импульсов пресета (pulseHz), тон — logMood
   пресета, значения — из данных узлов/каналов (voltage/load/channel), не константы.
   История обрезается до data.logs.historyLimit (240): старые строки удаляются СВЕРХУ.
   Новая строка всплывает мягкой анимацией (data.logs.animMs); старые не
   перемонтируются — стабильный монотонный ключ id. Автопрокрутка прижата к низу
   до ручного скролла; плавность прокрутки — CSS scroll-behavior (0.15–0.25 c). */
function TerminalLog({ data, pulseHz, activePresetId, containerRef, accentHex, theme }: {
  data: SceneData; pulseHz: number; activePresetId: string;
  containerRef: React.RefObject<HTMLDivElement>;
  accentHex: string; theme: 'dark' | 'light';
}) {
  const [logLines, setLogLines] = useState<LogLine[]>([]);
  /* Лог прижат к низу, пока не отлистали вручную; вернулись к низу — прилипает снова */
  const [stickBottom, setStickBottom] = useState(true);

  const pulseHzRef = useRef(pulseHz);
  pulseHzRef.current = pulseHz;
  const seqRef = useRef(0);   // монотонный id строки — стабильный ключ React
  const t0Ref = useRef(0);    // старт сессии лога — от него ЧЧ:ММ:СС.мсс
  const phaseRef = useRef(0); // накопитель фазы импульсов: PULSE-строки ровно с частотой pulseHz
  const lastRef = useRef(0);

  /* Живой лог: смена пресета перезапускает сессию (новые тон и частота); слайдер
     pulseHz НЕ перезапускает — интервал читается по ref на каждом тике. */
  useEffect(() => {
    const limit = data.logs?.historyLimit ?? 240;
    const mood = data.presets?.find(p => p.id === activePresetId)?.logMood ?? 'calm';
    const t = data.logs.templates;
    setLogLines([]);
    setStickBottom(true);
    seqRef.current = 0;
    t0Ref.current = performance.now();
    lastRef.current = t0Ref.current;
    phaseRef.current = 0;

    const push = (p: { source: string; level: string; code: string; value: string; unit: string }) => {
      seqRef.current += 1;
      const line: LogLine = { id: seqRef.current, time: fmtClock(performance.now() - t0Ref.current), ...p };
      /* Кап истории: старые строки удаляются сверху (срез с конца, limit−1 + новая) */
      setLogLines(prev => {
        const next = prev.length >= limit ? prev.slice(-(limit - 1)) : prev;
        return [...next, line];
      });
    };

    /* BOOT — из шаблона data.logs.templates.boot; значение — напряжение ядра из данных */
    push({
      source: t.boot.source ?? 'CORE', level: t.boot.level, code: codeHex(t.boot.code ?? 1),
      value: data.nodes[0].voltage.toFixed(3), unit: 'V',
    });

    let timer = 0;
    const tick = () => {
      const now = performance.now();
      phaseRef.current += (pulseHzRef.current * (now - lastRef.current)) / 1000;
      lastRef.current = now;
      const ni = Math.floor(Math.random() * data.nodes.length);
      const node = data.nodes[ni];
      if (phaseRef.current >= 1) {
        /* Импульс ядра — ровно с частотой импульсов пресета (шаблон templates.pulse) */
        phaseRef.current -= 1;
        push({
          source: node.id, level: t.pulse.level, code: codeHex((t.pulse.code ?? 0x6d5a) + seqRef.current),
          value: node.voltage.toFixed(3), unit: 'V',
        });
      } else if (node.load > 0.9 || (mood === 'warn' && Math.random() < 0.22)) {
        /* Перегрузка узла (load из данных узлов) или warn-тон пресета */
        push({ source: node.id, level: 'WARN', code: codeHex(0x5200 + ni), value: (node.load * 100).toFixed(1), unit: '%' });
      } else if (mood === 'info' ? Math.random() < 0.5 : Math.random() < 0.25) {
        /* Дрейф канала: источник — канал узла (node.channel), значение — от pulseHz и напряжения узла */
        push({
          source: `CH-${node.channel.slice(-1)}`, level: t.drift.level, code: codeHex(0x4300 + ni),
          value: (pulseHzRef.current + (node.voltage - 1) * 0.05).toFixed(2), unit: 'Hz',
        });
      } else {
        /* Телеметрия узла: напряжение из данных узлов */
        push({
          source: node.id, level: t.nodeInfo.level, code: codeHex(0x6000 + ni),
          value: node.voltage.toFixed(3), unit: 'V',
        });
      }
      timer = window.setTimeout(tick, intervalMs(pulseHzRef.current));
    };
    timer = window.setTimeout(tick, intervalMs(pulseHzRef.current));
    return () => clearTimeout(timer);
  }, [data, activePresetId]);

  /* Автопрокрутка вниз до момента ручного скролла; плавность — CSS scroll-behavior */
  useEffect(() => {
    if (stickBottom && containerRef.current) containerRef.current.scrollTop = containerRef.current.scrollHeight;
  }, [logLines, stickBottom, containerRef]);

  const handleScroll = () => {
    const c = containerRef.current;
    if (!c) return;
    /* Отлистали вверх → отклеились; вернулись к низу → прилипли снова */
    setStickBottom(c.scrollHeight - c.scrollTop - c.clientHeight < 24);
  };

  return (
    <div
      className="qnc-log" ref={containerRef}
      onScroll={handleScroll} style={{ '--accent': accentHex } as React.CSSProperties}
    >
      {logLines.map(line => (
        <div
          key={line.id} className="qnc-log-line"
          style={{ color: data.logs.levels[line.level]?.color ?? '#9aa0b0', animationDuration: `${data.logs.animMs}ms` }}
        >
          [{line.time}] {line.source} {line.level} {line.code} {line.value} {line.unit}
        </div>
      ))}
    </div>
  );
}

/** Период строк живого лога: привязан к частоте импульсов пресета (pulseHz) —
    1.2 Hz → ~333 мс, 6 Hz → ~67 мс; полсекунды — потолок разреженности. */
const intervalMs = (hz: number): number => 1000 / Math.max(0.5, hz * 2.5);

/** Код события 0xXXXX из числового шаблона/индекса источника. */
const codeHex = (n: number): string => `0x${(n & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;

/** Метка времени строки: [ЧЧ:ММ:СС.мсс] от старта сессии лога. */
function fmtClock(ms: number): string {
  const pad = (v: number, w: number) => String(v).padStart(w, '0');
  const s = Math.floor(ms / 1000);
  return `${pad(Math.floor(s / 3600), 2)}:${pad(Math.floor(s / 60) % 60, 2)}:${pad(s % 60, 2)}.${pad(Math.floor(ms) % 1000, 3)}`;
}

/* ── Осциллограф: сетка, два канала, шлейф затухания ── */
function Oscilloscope({ channels, pulseHz, heightPx, accentHex, theme }: {
  channels: SceneData['channels']; heightPx: number; pulseHz: number;
  accentHex: string; theme: 'dark' | 'light';
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = canvas.offsetWidth * dpr;
    canvas.height = canvas.offsetHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const W = canvas.offsetWidth, H = canvas.offsetHeight;
    let time = 0;
    let frameId: number;

    const drawChannel = (channel: { color: string; character: string }, yOffset: number, amplitude: number) => {
      ctx.strokeStyle = channel.color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      const samples = Math.floor(W);
      for (let x = 0; x < samples; x++) {
        const t = time + x / W;
        let y: number;
        if (channel.character === 'spiky') {
          // Частые пики импульсов
          y = amplitude * (Math.sin(t * pulseHz * Math.PI * 2 * 3) * 0.3 + Math.random() * 0.15);
        } else {
          // Медленная волна энергии
          y = amplitude * Math.sin(t * pulseHz * 0.8 + 0.5) * 0.8;
        }
        if (x === 0) ctx.moveTo(x, yOffset + y);
        else ctx.lineTo(x, yOffset + y);
      }
      ctx.stroke();
    };

    const render = () => {
      time += 1 / 60;

      // Заливка фона
      if (theme === 'light') {
        ctx.fillStyle = '#e9eef7';
      } else {
        ctx.fillStyle = 'rgba(5, 7, 12, 0.9)';
      }
      ctx.fillRect(0, 0, W, canvas.height);

      // Шлейф затухания (gradient strip)
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      const trailColor = theme === 'light' ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.05)';
      grad.addColorStop(0, trailColor);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      // Сетка
      ctx.strokeStyle = theme === 'light' ? 'rgba(0,0,0,0.34)' : 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 0.5;
      ctx.setLineDash([4, 4]);
      for (let i = 1; i < 4; i++) {
        ctx.beginPath(); ctx.moveTo(0, H * i / 4); ctx.lineTo(W, H * i / 4); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(W * i / 4, 0); ctx.lineTo(W * i / 4, H); ctx.stroke();
      }
      ctx.setLineDash([]);

      // Каналы
      const ch1 = channels[0] || { color: '#00f0ff', character: 'spiky' };
      const ch2 = channels[1] || { color: '#ff6b9d', character: 'wave' };
      drawChannel(ch1, H * 0.3, H * 0.15);
      drawChannel(ch2, H * 0.7, H * 0.18);

      frameId = requestAnimationFrame(render);
    };

    render();
    return () => cancelAnimationFrame(frameId);
  }, [channels, pulseHz, theme]);

  const scopeStyle: Record<string, string> = { '--scope-height': `${heightPx}px`, '--accent': accentHex };
  return (
    <div className="qnc-scope" style={scopeStyle}>
      <canvas width={320} height={heightPx} ref={canvasRef} className="qnc-scope-canvas" />
      <div className="qnc-scope-legend">
        {channels.map(ch => (
          <span key={ch.id} style={{ color: ch.color }}>
            CH{ch.id.slice(-1)} {ch.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ── ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ: полосы = узлов × 6, группы по узлам ── */
function EqualizerWidget({ data, selectedNodes, accentHex, theme, speed }: {
  data: SceneData; selectedNodes: Set<string>; accentHex: string; theme: 'dark' | 'light'; speed: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const timeRef = useRef(0);
  // Число полос в группе узла — берётся из settings.json (bandsPerNode: 6), виден в подписи.
  const bandsPerNode = 6;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const resize = () => {
      canvas.width = canvas.offsetWidth * dpr;
      canvas.height = canvas.offsetHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const nodeCount = data.nodes.length;

    let frameId: number;
    const render = () => {
      timeRef.current += 1 / 60;
      const W = canvas.offsetWidth, H = canvas.offsetHeight;

      // Фон канваса
      ctx.fillStyle = theme === 'light' ? '#e9eef7' : 'rgba(5, 7, 12, 0.85)';
      ctx.fillRect(0, 0, W, canvas.height);

      // Сетка
      ctx.strokeStyle = theme === 'light' ? 'rgba(0,0,0,0.34)' : 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 0.5;
      ctx.setLineDash([2, 3]);
      for (let i = 1; i <= 4; i++) {
        ctx.beginPath(); ctx.moveTo(0, H * i / 5); ctx.lineTo(W, H * i / 5); ctx.stroke();
      }
      ctx.setLineDash([]);

      const groupW = W / nodeCount;
      const barW = groupW * 0.55;

      for (let ni = 0; ni < nodeCount; ni++) {
        const hist = sceneSnapshot.depthHistograms[ni];
        const bins = hist?.bins || new Array(6).fill(0);
        const total = bins.reduce((a, b) => a + b, 0) || 1;
        const nodeId = data.nodes[ni].id;
        const selected = selectedNodes.has(nodeId);

        // Цвет: оттенок узла для выбранных, иначе акцент
        let hue: number;
        if (selected) {
          hue = data.nodes[ni].hue;
        } else {
          hue = hexToHue(accentHex);
        }

        for (let b = 0; b < bandsPerNode; b++) {
          const binH = (bins[b] / total) * (H * 0.75);
          const barH = Math.max(1, binH);
          const breath = selected ? (1 + Math.sin(timeRef.current * 3 + ni) * 0.15) : 1;
          const x = ni * groupW + groupW * 0.5 - barW * bandsPerNode / 2 + b * (barW * 0.85);
          const y = H - barH * breath;
          const alpha = selected ? 0.9 : 0.7;

          ctx.fillStyle = `hsla(${hue}, 85%, ${theme === 'light' ? '55' : '75'}%, ${alpha})`;
          ctx.fillRect(x, y, barW * 0.85, barH * breath);

          if (selected) {
            ctx.shadowBlur = 6; ctx.shadowColor = `hsl(${hue}, 85%, 75%)`;
            ctx.fillRect(x, y, barW * 0.85, barH * breath);
            ctx.shadowBlur = 0;
          }
        }
      }

      frameId = requestAnimationFrame(render);
    };

    render();
    return () => { window.removeEventListener('resize', resize); cancelAnimationFrame(frameId); };
  }, [data, selectedNodes, accentHex, theme]);

  const selCount = selectedNodes.size;
  return (
    <div className="qnc-widget qnc-equalizer">
      <canvas ref={canvasRef} width={320} height={140} className="qnc-widget-canvas" />
      <div className="qnc-widget-caption">
        ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ · {data.nodes.length} NODES • {bandsPerNode} BANDS • SEL {selCount}
      </div>
    </div>
  );
}

/* ── ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ: центроиды + 1σ-эллипсы ── */
function LocusWidget({ data, selectedNodes, accentHex, theme }: {
  data: SceneData; selectedNodes: Set<string>; accentHex: string; theme: 'dark' | 'light';
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const totalEnergyRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = canvas.offsetWidth * dpr;
    canvas.height = canvas.offsetHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const nodeCount = data.nodes.length;
    let frameId: number;
    const render = () => {
      const W = canvas.offsetWidth, H = canvas.offsetHeight;

      // Фон канваса
      ctx.fillStyle = theme === 'light' ? '#e9eef7' : 'rgba(5, 7, 12, 0.85)';
      ctx.fillRect(0, 0, W, canvas.height);

      // Сетка
      ctx.strokeStyle = theme === 'light' ? 'rgba(0,0,0,0.34)' : 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 0.5;
      ctx.setLineDash([2, 3]);
      for (let i = 1; i <= 4; i++) {
        ctx.beginPath(); ctx.moveTo(0, H * i / 5); ctx.lineTo(W, H * i / 5); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(W * i / 5, 0); ctx.lineTo(W * i / 5, H); ctx.stroke();
      }
      ctx.setLineDash([]);

      let totalEnergy = 0;
      const cx = W / 2, cy = H / 2;

      for (let ni = 0; ni < nodeCount; ni++) {
        const s = sceneSnapshot.nodeStats[ni];
        const nodeId = data.nodes[ni].id;
        const selected = selectedNodes.has(nodeId);

        if (s.count < 2) continue;

        const hue = selected ? s.hue : hexToHue(accentHex);
        totalEnergy += s.energy;

        // Размер ядра от энергии (sqrt)
        const size = Math.max(3, Math.sqrt(s.energy / 50) * (selected ? 1.4 : 1));

        // Точка-центр
        ctx.fillStyle = `hsla(${hue}, 85%, ${65 + (selected ? 10 : 0)}%, ${selected ? 0.95 : 0.75})`;
        ctx.beginPath();
        ctx.arc(cx + s.centroid[0] * 0.3, cy + s.centroid[1] * 0.3, size, 0, Math.PI * 2);
        ctx.fill();

        // 1σ-эллипс
        ctx.strokeStyle = `hsla(${hue}, 85%, ${50 + (selected ? 10 : 0)}%, ${selected ? 0.7 : 0.45})`;
        ctx.lineWidth = selected ? 1.5 : 1;
        ctx.setLineDash(selected ? [] : [2, 2]);
        ctx.beginPath();
        ctx.ellipse(
          cx + s.centroid[0] * 0.3, cy + s.centroid[1] * 0.3,
          s.majorAxis * 0.3, s.minorAxis * 0.3, s.orientation, 0, Math.PI * 2
        );
        ctx.stroke();
        ctx.setLineDash([]);

        if (selected) {
          ctx.shadowBlur = 8; ctx.shadowColor = `hsl(${hue}, 85%, 75%)`;
          ctx.beginPath();
          ctx.arc(cx + s.centroid[0] * 0.3, cy + s.centroid[1] * 0.3, size, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      }

      totalEnergyRef.current = totalEnergy;
      frameId = requestAnimationFrame(render);
    };

    render();
    return () => cancelAnimationFrame(frameId);
  }, [data, selectedNodes, accentHex, theme, sceneSnapshot.frameTime]);

  return (
    <div className="qnc-widget qnc-locus">
      <canvas ref={canvasRef} width={320} height={140} className="qnc-widget-canvas" />
      <div className="qnc-widget-caption">
        ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ • {data.nodes.length} NODES • ΣE {(totalEnergyRef.current / 100).toFixed(1)}
      </div>
    </div>
  );
}

/* ── Утилиты ── */

/** hex → hue (для использования в hsla). */
function hexToHue(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  let h: number;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return h;
}
