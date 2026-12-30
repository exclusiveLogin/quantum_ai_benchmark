import { useEffect } from 'react';
import { useScene } from '../state/SceneContext';

/**
 * Телеметрия • TERMINAL. Формат строки (MATH §4 / DESIGN §Телеметрия):
 * `[ЧЧ:ММ:СС.мсс] источник уровень код значение` — время от старта сессии,
 * источник (CORE/NX-0N), уровень, hex-код, значение с единицей. Строки не
 * обрезаются, лог прижат к низу (автопрокрутка), история — 240 строк.
 */
export const Telemetry = () => {
  const { logs, terminalRef, terminalScrolled, handleTerminalScroll } = useScene();

  useEffect(() => {
    if (terminalRef.current && !terminalScrolled) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [logs, terminalRef, terminalScrolled]);

  return (
    <div
      className="log-container"
      ref={terminalRef}
      onScroll={handleTerminalScroll}
    >
      {logs.map((log) => (
        <div key={log.id} className="log-line" title={log.message}>
          <span className="log-time">[{log.time}]</span>
          <span className={`log-src ${log.source === 'CORE' ? 'core' : 'nx'}`}>{log.source}</span>
          <span className={`log-lvl ${log.level.toLowerCase()}`}>{log.level}</span>
          <span className="log-code">{log.code}</span>
          <span className="log-value">{log.value}</span>
        </div>
      ))}
    </div>
  );
};
