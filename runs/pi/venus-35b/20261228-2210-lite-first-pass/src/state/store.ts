/**
 * Глобальное состояние прогона: тема, акцент, пресет, ползунки, мультивыбор,
 * живой лог. Компоненты подписываются через useStoreVersion(); канвасы
 * читают движок напрямую по кадрам, не через React-состояние.
 */
import { useSyncExternalStore } from 'react';
import { ProceduralAudio } from '../engine/audio';
import { hash3 } from '../engine/color';
import type { SceneEngine } from '../engine/scene';
import type { LogLine, LogTemplate, NodeData, PresetData, SceneData } from '../engine/types';

export type SliderKind = 'speed' | 'linkDensity' | 'pulseHz' | 'particleCount';

/** Маркер события в логе: шаблон без id/min/max. */
export type LogMark = Omit<LogTemplate, 'id' | 'min' | 'max'>;

class Store {
  data: SceneData | null = null;
  theme: 'dark' | 'light' = 'dark';
  accentId = 'auto';
  presetId = 'neuronal-calm';
  speed = 1;
  linkDensity = 0.55;
  pulseHz = 1.2;
  particleCount = 150;
  selected: Set<number> = new Set();
  logs: LogLine[] = [];
  sound = false;
  uptime = 0;
  version = 0;
  audio: ProceduralAudio | null = null;
  engine: SceneEngine | null = null;

  private listeners = new Set<() => void>();
  private logSeq = 0;
  private lastUptimeSec = -1;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  private emit(): void {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  attachEngine(engine: SceneEngine): void {
    this.engine = engine;
  }

  setData(d: SceneData): void {
    this.data = d;
    const preset = this.preset();
    this.speed = preset.speed;
    this.linkDensity = preset.linkDensity;
    this.pulseHz = preset.pulseHz;
    this.particleCount = d.scene.particleCount.default;
    this.restoreSaved();
    this.syncCssVars();
    this.emit();
  }

  /** Тема и акцент запоминаются между перезагрузками. */
  private restoreSaved(): void {
    if (typeof document === 'undefined') return;
    try {
      const t = localStorage.getItem('qnc-theme');
      if (t === 'dark' || t === 'light') {
        this.theme = t;
        document.documentElement.dataset.theme = t;
      }
      const a = localStorage.getItem('qnc-accent');
      if (a && (a === 'auto' || (this.data?.accents.list ?? []).some((x) => x.id === a))) this.accentId = a;
    } catch { /* хранилище недоступно */ }
  }

  preset(): PresetData {
    const list = this.data?.presets ?? [];
    return list.find((p) => p.id === this.presetId) ?? list[0];
  }

  accentHex(): string {
    if (!this.data) return '#00f0ff';
    if (this.accentId === 'auto') return this.preset().accent;
    const found = this.data.accents.list.find((a) => a.id === this.accentId);
    return found && found.hex ? found.hex : this.preset().accent;
  }

  /** CSS-переменные акцента и скроллбаров: все цвета из data, не из разметки. */
  syncCssVars(): void {
    if (typeof document === 'undefined' || !this.data) return;
    const root = document.documentElement.style;
    const accent = this.accentHex();
    root.setProperty('--accent', accent);
    root.setProperty('--accent-soft', this.hexA(accent, 0.13));
    root.setProperty('--accent-mid', this.hexA(accent, 0.38));
    root.setProperty('--accent-line', this.hexA(accent, 0.55));
    root.setProperty('--scroll-thumb', this.hexA(accent, 0.5));
    root.setProperty('--scroll-thumb-hot', this.hexA(accent, 0.85));
    root.setProperty(
      '--scroll-track',
      this.theme === 'dark' ? 'rgba(255,255,255,0.055)' : 'rgba(23,32,43,0.10)',
    );
  }

  private hexA(hex: string, a: number): string {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  setTheme(theme: 'dark' | 'light'): void {
    this.theme = theme;
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = theme;
      try { localStorage.setItem('qnc-theme', theme); } catch { /* хранилище недоступно */ }
    }
    this.syncCssVars();
    this.pushMark(this.data?.logs.themeMark, undefined, '1');
    this.audio?.blip(theme === 'dark' ? 420 : 640, 0.09);
    this.emit();
  }

  setAccent(id: string): void {
    this.accentId = id;
    if (typeof document !== 'undefined') {
      try { localStorage.setItem('qnc-accent', id); } catch { /* хранилище недоступно */ }
    }
    this.syncCssVars();
    const accent = this.data?.accents.list.find((a) => a.id === id);
    this.pushMark(this.data?.logs.accentMark, undefined, accent ? accent.label : 'auto');
    this.audio?.blip(760, 0.06);
    this.emit();
  }

  applyPreset(id: string): void {
    const preset = this.data?.presets.find((p) => p.id === id);
    if (!preset) return;
    this.presetId = id;
    this.speed = preset.speed;
    this.linkDensity = preset.linkDensity;
    this.pulseHz = preset.pulseHz;
    this.engine?.setTopology(preset.topology);
    this.audio?.setTempo(preset.pulseHz);
    // акцент «авто» следует пресету — пересчитать CSS-переменную
    this.syncCssVars();
    this.pushMark(this.data?.logs.presetMark, undefined, preset.label);
    this.audio?.blip(520 + (this.data?.presets.indexOf(preset) ?? 0) * 110, 0.1, 0.18, 'triangle');
    this.emit();
  }

  setTopology(id: string): void {
    this.engine?.setTopology(id);
    this.emit();
  }

  setSlider(kind: SliderKind, value: number): void {
    if (kind === 'speed') this.speed = value;
    else if (kind === 'linkDensity') this.linkDensity = value;
    else if (kind === 'pulseHz') {
      this.pulseHz = value;
      this.audio?.setTempo(value);
    } else if (kind === 'particleCount') {
      this.particleCount = value;
      this.engine?.setParticleCount(value);
    }
    this.emit();
  }

  toggleNode(index: number): void {
    if (this.selected.has(index)) this.selected.delete(index);
    else this.selected.add(index);
    const node = this.data?.nodes[index];
    if (node && this.selected.has(index)) this.pushMark(this.data?.logs.focusMark, node, node.voltage.toFixed(2));
    this.audio?.blip(440 + index * 36, 0.08, 0.14, 'triangle');
    this.emit();
  }

  toggleSound(): void {
    if (!this.audio) this.audio = new ProceduralAudio();
    if (this.sound) {
      this.audio.disable();
      this.sound = false;
      this.pushMark(this.data?.logs.soundMarkOff);
    } else {
      const ok = this.audio.enable();
      this.sound = ok;
      this.pushMark(this.data?.logs.soundMarkOn);
      if (ok) this.audio.setTempo(this.pulseHz);
    }
    this.emit();
  }

  // ---------- лог ----------

  private nextCode(salt: number): number {
    return Math.floor(hash3(salt, salt * 1.37, 7.7) * 0xffffff);
  }

  private fmtValue(tpl: LogMark, node: NodeData | null): number {
    switch (tpl.valueKind) {
      case 'const':
        return 1;
      case 'voltage':
        return (node ? node.voltage : 0.8) * (0.96 + hash3(this.logSeq, 3, 1) * 0.08);
      case 'load':
        return (node ? node.load : 0.5) * (0.7 + hash3(this.logSeq, 5, 2) * 0.6) * 3.2;
      case 'loadPercent':
        return (node ? node.load : 0.5) * 100 * (0.85 + hash3(this.logSeq, 6, 3) * 0.3);
      case 'particles':
        return this.particleCount * (0.96 + hash3(this.logSeq, 7, 4) * 0.08);
      case 'phase':
        return hash3(this.logSeq, 11, 5) * 6.283;
      case 'pulse':
        return (120 + hash3(this.logSeq, 13, 6) * 820) * (0.7 + this.pulseHz * 0.1);
      case 'resonance':
        return this.pulseHz * (0.9 + hash3(this.logSeq, 17, 7) * 0.2);
      case 'noise':
        return 3.1 + hash3(this.logSeq, 19, 8) * 6.7;
      case 'drift':
        return 0.4 + hash3(this.logSeq, 23, 9) * 8.5;
      default:
        return this.particleCount || 150;
    }
  }

  private buildLine(tpl: LogMark, node: NodeData | null, valueText?: string): LogLine {
    this.logSeq++;
    const value = valueText ?? this.fmtValue(tpl, node).toFixed(tpl.valueKind === 'const' ? 0 : 3);
    const sourceKind = tpl.sourceKind === 'NODE' && node ? 'NODE' : tpl.sourceKind;
    const source = node ? node.id : sourceKind === 'PULSE' ? 'PULSE' : 'CORE';
    return {
      id: this.logSeq,
      timeMs: Math.round(this.uptime * 1000),
      source,
      sourceKind: sourceKind as LogLine['sourceKind'],
      level: tpl.level,
      code: this.nextCode(this.logSeq * 7 + 3),
      text: tpl.text,
      value,
      unit: tpl.unit,
      fresh: true,
    };
  }

  pushLine(line: LogLine): void {
    // анимации подлежит только новая строка: предыдущая теряет флаг fresh
    if (this.logs.length) this.logs[this.logs.length - 1].fresh = false;
    this.logs.push(line);
    const limit = this.data?.logs.historyLimit ?? 240;
    if (this.logs.length > limit) this.logs.splice(0, this.logs.length - limit);
    this.emit();
  }

  pushMark(tpl: LogMark | undefined, node?: NodeData, value?: string): void {
    if (!tpl) return;
    this.pushLine(this.buildLine(tpl as LogTemplate, node ?? null, value));
  }

  randomLogLine(): LogLine {
    const d = this.data;
    if (!d) {
      this.logSeq++;
      return {
        id: this.logSeq, timeMs: 0, source: 'CORE', sourceKind: 'CORE', level: 'BOOT',
        code: 0x42, text: 'ожидание данных', value: '0', unit: '', fresh: true,
      };
    }
    const w = this.preset().logWeights;
    const entries = d.logs.pool.map((t) => ({ t, weight: w[t.level] ?? 1 }));
    const total = entries.reduce((s, e) => s + e.weight, 0);
    let pick = hash3(this.logSeq + 1, 29, 13) * total;
    let tpl = entries[0].t;
    for (const e of entries) {
      if (pick <= e.weight) { tpl = e.t; break; }
      pick -= e.weight;
    }
    const node = tpl.sourceKind === 'NODE'
      ? d.nodes[Math.floor(hash3(this.logSeq + 2, 31, 17) * d.nodes.length) % d.nodes.length]
      : null;
    return this.buildLine(tpl, node);
  }

  tick(dt: number): void {
    this.uptime += dt;
    const sec = Math.floor(this.uptime);
    if (sec !== this.lastUptimeSec) {
      this.lastUptimeSec = sec;
      this.emit();
    }
  }
}

export const store = new Store();

/** Подписка компонента на Any-изменение состояния; канвасы так не делают. */
export function useStoreVersion(): number {
  return useSyncExternalStore(store.subscribe, () => store.version);
}
