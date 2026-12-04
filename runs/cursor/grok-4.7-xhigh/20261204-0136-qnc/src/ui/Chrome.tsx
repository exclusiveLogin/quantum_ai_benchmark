import type { Catalog } from '../domain/types';
import { fmtDensity, fmtHz, fmtSpeed, fmtUptime } from '../domain/format';

/** Живое состояние экрана. Стартует из снимка, дальше его двигают только жесты. */
export interface UiState {
  theme: 'dark' | 'light';
  accentId: string;
  presetId: string;
  topologyId: string;
  speed: number;
  density: number;
  pulseHz: number;
  particles: number;
  selected: number[];
}

interface HeaderProps {
  catalog: Catalog;
  state: UiState;
  accentHex: string;
  uptimeMs: number;
  onAccent: (id: string) => void;
  onTheme: () => void;
}

/**
 * Шапка: акцент, аптайм, статус ядра и метка источника данных.
 * Метка «ОФЛАЙН» обязана быть видна: в lite сервера нет, и это нельзя маскировать статусом ядра.
 */
export function Header({ catalog, state, accentHex, uptimeMs, onAccent, onTheme }: HeaderProps) {
  return (
    <header className="header panel" data-zone="header">
      <div className="brand">
        <i className="brand-dot" style={{ background: accentHex }} />
        <strong>{catalog.core.title}</strong>
        <span className="brand-sub">{catalog.core.subtitle}</span>
      </div>
      <div className="header-tools">
        <label className="accent-pick">
          <span>АКЦЕНТ</span>
          <i className="accent-dot" data-accent-dot="1" style={{ background: accentHex }} />
          <select
            data-accent={state.accentId}
            value={state.accentId}
            onChange={(e) => onAccent(e.target.value)}
          >
            {catalog.accents.map((item) => (
              <option key={item.id} value={item.id}>{item.label}</option>
            ))}
          </select>
        </label>
        <span className="uptime" data-uptime={fmtUptime(uptimeMs)}>
          UPTIME {fmtUptime(uptimeMs)}
        </span>
        <span className="status">
          <i className="status-dot" />
          {catalog.core.status}
        </span>
        <span className="link-state" data-link={catalog.core.linkState} title="сервера нет, сцена из снимка">
          {catalog.core.linkLabel}
        </span>
        <button type="button" className="theme-btn" data-theme={state.theme} onClick={onTheme}>
          {state.theme === 'dark' ? '☀ light' : '☾ dark'}
        </button>
      </div>
    </header>
  );
}

interface InspectorProps {
  catalog: Catalog;
  state: UiState;
  onNode: (index: number) => void;
  onTopology: (id: string) => void;
}

/**
 * Инспектор: восемь узлов и карточки топологий.
 * Повторный клик по узлу снимает выбор, пресет сюда не пишет.
 */
export function Inspector({ catalog, state, onNode, onTopology }: InspectorProps) {
  return (
    <aside className="inspector panel" data-zone="inspector" data-selected-count={state.selected.length}>
      <header className="zone-title">ИНСПЕКТОР • NODES</header>
      <div className="node-list">
        {catalog.nodes.map((node, index) => {
          const on = state.selected.includes(index);
          return (
            <button
              key={node.id}
              type="button"
              className={on ? 'node is-on' : 'node'}
              data-node={node.id}
              data-selected={on ? 'true' : 'false'}
              aria-pressed={on}
              onClick={() => onNode(index)}
            >
              <span className="node-id">{node.id}</span>
              <span className="node-name">{node.name}</span>
              <span className="node-ch">{node.channel} • {node.voltage.toFixed(2)} V</span>
            </button>
          );
        })}
      </div>
      <header className="zone-title">СПЕЦИФИКАЦИЯ ЯДРА</header>
      <div className="spec-scroll">
        {catalog.topologies.map((topo) => {
          const on = state.topologyId === topo.id;
          return (
            <button
              key={topo.id}
              type="button"
              className={on ? 'topo is-on' : 'topo'}
              data-topology={topo.id}
              aria-pressed={on}
              onClick={() => onTopology(topo.id)}
            >
              <strong>{topo.label}</strong>
              <small>{topo.blurb}</small>
            </button>
          );
        })}
      </div>
    </aside>
  );
}

interface DockProps {
  catalog: Catalog;
  state: UiState;
  sound: boolean;
  onSpeed: (v: number) => void;
  onDensity: (v: number) => void;
  onPulse: (v: number) => void;
  onParticles: (v: number) => void;
  onPreset: (id: string) => void;
  onSound: () => void;
}

/**
 * Док: четыре слайдера из диапазонов снимка, четыре пресета и звук.
 * Пресет возвращает ручки к эталону и сбрасывает ручной акцент на «авто».
 */
export function Dock({
  catalog, state, sound, onSpeed, onDensity, onPulse, onParticles, onPreset, onSound,
}: DockProps) {
  const { core } = catalog;
  return (
    <footer className="dock panel" data-zone="dock">
      <div className="sliders">
        <Slider
          name="Скорость вращения"
          slider="speed"
          min={core.speed.min}
          max={core.speed.max}
          step={core.speed.step}
          value={state.speed}
          text={fmtSpeed(state.speed)}
          onChange={onSpeed}
        />
        <Slider
          name="Плотность связей"
          slider="density"
          min={core.density.min}
          max={core.density.max}
          step={core.density.step}
          value={state.density}
          text={fmtDensity(state.density)}
          onChange={onDensity}
        />
        <Slider
          name="Частота импульсов"
          slider="pulse"
          min={core.pulse.min}
          max={core.pulse.max}
          step={core.pulse.step}
          value={state.pulseHz}
          text={fmtHz(state.pulseHz)}
          onChange={onPulse}
        />
        <Slider
          name="Число частиц"
          slider="particles"
          min={core.particleMin}
          max={core.particleMax}
          step={core.particleStep}
          value={state.particles}
          text={String(state.particles)}
          onChange={onParticles}
        />
      </div>
      <div className="presets" data-presets="1">
        <span className="zone-title">ПРЕСЕТЫ</span>
        <div className="preset-row">
          {catalog.presets.map((preset) => {
            const on = state.presetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={on ? 'preset is-on' : 'preset'}
                data-preset={preset.id}
                aria-pressed={on}
                onClick={() => onPreset(preset.id)}
              >
                <i style={{ background: preset.accent }} />
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>
      <button
        type="button"
        className={sound ? 'sound is-on' : 'sound'}
        data-sound={sound ? 'on' : 'off'}
        aria-pressed={sound}
        onClick={onSound}
      >
        ♪ Звук
      </button>
    </footer>
  );
}

interface SliderProps {
  name: string;
  slider: string;
  min: number;
  max: number;
  step: number;
  value: number;
  text: string;
  onChange: (v: number) => void;
}

function Slider({ name, slider, min, max, step, value, text, onChange }: SliderProps) {
  return (
    <label className="slider">
      <span className="slider-name">
        {name}
        <b data-readout={slider}>{text}</b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        data-slider={slider}
        data-value={text}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}
