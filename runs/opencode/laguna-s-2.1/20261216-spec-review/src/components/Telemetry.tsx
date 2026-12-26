import { useEffect, useRef } from 'react';

interface SceneData {
  channels: Array<{ id: string; label: string; color: string; character: string }>;
  nodes: Array<{ id: string; name: string; voltage: number; load: number; hue: number }>;
}

interface TelemetryProps { data: SceneData; selectedNodes: Set<string>; pulseHz: number; activePresetId: string }

/** Правая колонка телеметрии: лог, осциллограф, приборы (EQ + Locus). */
export default function Telemetry({ data, selectedNodes, pulseHz, activePresetId }: TelemetryProps) {
  // ref на контейнер лога — для автоскролла к низу.
  const logContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, []);

  return (
    <aside className="qnc-telemetry">
      {/* Заголовок колонки */}
      <h2 className="qnc-zone-title">ТЕЛЕМЕТРИЯ • TERMINAL</h2>

      {/* Приборы — самый крупный блок, друг под другом, во всю ширину */}
      <div className="qnc-widgets">
        <EqualizerWidget data={data} />
        <LocusWidget data={data} />
      </div>

      {/* Осциллограф — второй canvas, ниже приборов (~88px) */}
      <Oscilloscope channels={data.channels} heightPx={88} />

      {/* Лог — компактный, ~26% высоты, минимум 88px. ref на контейнер для скролла. */}
      <TerminalLog data={data} containerRef={logContainerRef} />
    </aside>
  );
}

/** ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ: полос = узлов × 6, группы по цвету узла. */
function EqualizerWidget({ data }: { data: SceneData }) {
  const barCount = data.nodes.length * 6; // ровно NODES × 6

  return (
    <div className="qnc-widget qnc-equalizer">
      <canvas width={320} height={112} />
      <div className="qnc-widget-caption">
        ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ · {data.nodes.length} NODES • {barCount / data.nodes.length} BANDS
      </div>
    </div>
  );
}

/** ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ: эллипсы 1σ по каждому кластеру. */
function LocusWidget({ data }: { data: SceneData }) {
  return (
    <div className="qnc-widget qnc-locus">
      <canvas width={320} height={84} />
      <div className="qnc-widget-caption">
        ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ · {data.nodes.length} NODES • ΣE ...
      </div>
    </div>
  );
}

/** Осциллограф: сетка, два канала, шлейф затухания. */
function Oscilloscope({ channels, heightPx }: { channels: SceneData['channels']; heightPx: number }) {
  // Стиль через переменную — избегаем TS-кастов в JSX (SWC их плохо обрабатывает).
  const scopeStyle: Record<string, string> = { '--scope-height': `${heightPx}px` };

  return (
    <div className="qnc-scope" style={scopeStyle}>
      <canvas width={320} height={heightPx} />
      {/* Легенда цветом каналов под панелью */}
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

/** Терминальный лог: моноширинный, строки появляются мягкой анимацией. */
function TerminalLog({ data, containerRef }: { data: SceneData; containerRef: React.RefObject<HTMLDivElement> }) {
  // История ограничена ~240 строками; в моменте растёт.
  const logLines = generateStartupLog(data);

  return (
    <div className="qnc-log" ref={containerRef}>
      {logLines.map((line, i) => {
        // Цвет по источнику/уровню: CORE фиолетовый, NX- циан, PULSE циан, WARN красный, INFO серый.
        const color = line.level === 'CORE' ? '#b793ff'
          : line.source.startsWith('NX') && !line.level.includes('PULSE|WARN|INFO') ? '#00f0ff'
          : line.level === 'PULSE' ? '#00e6d6'
          : line.level === 'WARN' ? '#ff2a6d'
          : line.level === 'DRIFT' ? '#7fdbca'
          : '#888';

        return (
          <div key={`${line.time}-${i}`} className="qnc-log-line" style={{ color }}>
            [{line.time}] {line.source} • {line.level} • 0x{line.code.toString(16).toUpperCase().padStart(4, '0')} · {line.value.toFixed(3)} V
          </div>
        );
      })}
    </div>
  );
}

/** Сгенерировать стартовые строки лога (история растёт вживую). */
function generateStartupLog(data: SceneData) {
  const lines = [];
  // BOOT — ядро запускается.
  lines.push({ time: '00:00:01.234', source: 'CORE', level: 'BOOT', code: 0x0001, value: data.nodes[6].voltage });

  for (let i = 0; i < Math.min(5, data.nodes.length); i++) {
    const node = data.nodes[i];
    lines.push({
      time: `00:00:0${i + 2}.${String(Math.random() * 1000).slice(0, 3)}`,
      source: node.id, level: 'INFO', code: 0x6000 + i, value: node.voltage,
    });
  }

  // Первый PULSE — импульс ядра.
  lines.push({ time: '00:00:07.882', source: data.nodes[7].id, level: 'PULSE', code: 0x6D59, value: 0.958 });
  return lines;
}