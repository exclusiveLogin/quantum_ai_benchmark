import { useSimulation } from '../hooks/useSimulation';

export const Telemetry = () => {
  const { logs, currentTime } = useSimulation();

  return (
    <div className="telemetry">
      <div className="terminal">
        <h3>TERMINAL</h3>
        <div className="log-container">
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
