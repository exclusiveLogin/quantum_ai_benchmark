import type { AccentRec, CoreCfg } from '../domain/types';

interface Props {
  cfg: CoreCfg;
  uptimeMs: number;
  light: boolean;
  accents: AccentRec[];
  accentId: string;
  onToggleTheme: () => void;
  onAccent: (id: string) => void;
}

const pad = (v: number, n = 2): string => String(Math.floor(v)).padStart(n, '0');

function uptime(ms: number): string {
  const m = ms / 60000, s = (ms / 1000) % 60;
  return `${pad(m)}:${pad(s)}`;
}

export function Header({ cfg, uptimeMs, light, accents, accentId, onToggleTheme, onAccent }: Props): JSX.Element {
  return (
    <header className="zone zone--header panel">
      <div className="brand">
        <span className="brand__dot" />
        <h1>{cfg.name}</h1>
        <span className="brand__sub">{cfg.subtitle}</span>
      </div>
      <div className="header__right">
        <label className="accent-pick">
          <span className="accent-pick__label">АКЦЕНТ</span>
          <select
            className="select"
            aria-label="Акцентный цвет"
            value={accentId}
            onChange={(e) => onAccent(e.target.value)}
          >
            {accents.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
          <i className="accent-pick__dot" />
        </label>
        <span className="metric">UPTIME <b>{uptime(uptimeMs)}</b></span>
        <span className="status"><i />{cfg.status}</span>
        <button className="btn btn--theme" type="button" onClick={onToggleTheme}>
          {light ? '☾ dark' : '☀ light'}
        </button>
      </div>
    </header>
  );
}
