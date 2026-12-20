/**
 * Правая колонка телеметрии: терминальный лог + осциллограф (T4),
 * ниже — приборы от узлов: эквалайзер-спектрограф и локус энергии (T6).
 */

import { Log } from './Log';
import { Oscilloscope } from '../widgets/Oscilloscope';
import { Equalizer } from '../widgets/Equalizer';
import { Locus } from '../widgets/Locus';
import { getSceneData } from '../data/sceneData';
import { useStore } from '../state/useStore';
import { appState } from '../state/appState';

export function Telemetry() {
  // Зона оживает только с данными: до готовности приборы не монтируются,
  // чтобы их эффекты инициализировались уже с данными.
  const { dataStatus: status, selectedIds } = useStore(appState);
  const ready = status === 'ready';
  // Высоты приборов — параметры данных, не константы стилей.
  const data = getSceneData();
  const layoutStyle = data
    ? ({
        '--scope-h-px': `${data.core.layout.scopeHeightPx}px`,
        '--log-min-px': `${data.core.layout.logMinHeightPx}px`,
        '--sensor-min-px': `${data.core.layout.sensorMinHeightPx}px`,
      } as React.CSSProperties)
    : undefined;

  return (
    <section className="panel zone-telemetry" aria-label="Телеметрия">
      <div className="zone-head">
        ТЕЛЕМЕТРИЯ <span className="sep">•</span> TERMINAL
      </div>
      <div className="zone-body telemetry-col" style={layoutStyle}>
        {ready && (
          <>
            <Log />
            <Oscilloscope />
            {/* Датчики от узлов: друг под другом во всю ширину колонки.
                Мультивыбор (T8) общий со сценой и инспектором. */}
            <Equalizer selectedIds={selectedIds} />
            <Locus selectedIds={selectedIds} />
          </>
        )}
      </div>
    </section>
  );
}
