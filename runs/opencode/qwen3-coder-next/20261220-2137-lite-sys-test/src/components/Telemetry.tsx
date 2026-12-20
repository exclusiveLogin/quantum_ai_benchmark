import { useEffect, useRef } from 'react';
import { useSimulation } from '../hooks/useSimulation';

export const Telemetry = ({ terminalRef, onTerminalScroll, terminalScrolled }: { terminalRef: React.RefObject<HTMLDivElement>, onTerminalScroll?: (e: React.UIEvent<HTMLDivElement>) => void, terminalScrolled: boolean }) => {
  const { logs, currentTime } = useSimulation();

  useEffect(() => {
    if (terminalRef.current && !terminalScrolled) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [logs, terminalRef, terminalScrolled]);

  return (
    <div className="telemetry">
      <div className="terminal">
        <h3>TERMINAL</h3>
        <div 
          className="log-container"
          ref={terminalRef}
          onScroll={onTerminalScroll}
        >
          {logs.map((log) => (
            <div
              key={log.id}
              className="log-line"
              style={{ '--log-hue': log.hue } as React.CSSProperties}
            >
              <span className="timestamp">{log.timestamp}</span>
              <span className="source" style={{ color: `hsl(${log.hue}, 100%, 70%)` }}>
                {log.source}
              </span>
              <span className="level">{log.level}</span>
              <span className="message">{log.message}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
