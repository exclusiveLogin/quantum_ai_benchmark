// Агрегат Core: состояние ядра и его настройки. Инварианты живут здесь — не в контроллерах,
// не в сервисах, не в схеме БД. Сущность Node — внутри агрегата.

import { AggregateRoot, DomainError, assert } from '../shared';
import { NODES, PRESETS, ACCENTS, NodeDatum } from '../catalog';
import { events } from '../events';
import { ParticleCount, Speed, LinkDensity, PulseHz, AccentId, TopologyId, Selection } from './value-objects';

/** Границы напряжения узла (инвариант сущности; переиспользуется контрактом команды). */
export const MIN_VOLTAGE = 0;
export const MAX_VOLTAGE = 1.5;

/** Сущность внутри ядра: напряжение 0..1.5 В, нагрузка 0..1, оттенок — идентичность. */
export class NodeEntity {
  private constructor(
    readonly id: string,
    readonly name: string,
    readonly channel: string,
    readonly hue: number,
    public voltage: number,
    public load: number,
  ) {}

  static fromCatalog(datum: NodeDatum): NodeEntity {
    return new NodeEntity(datum.id, datum.name, datum.channel, datum.hue, datum.voltage, datum.load);
  }

  /** Проверка инвариантов сущности (вызывается при любой правке состояния узла). */
  setVoltage(v: number): void {
    assert(Number.isFinite(v) && v >= MIN_VOLTAGE && v <= MAX_VOLTAGE, 'voltage', `напряжение вне диапазона ${MIN_VOLTAGE}..${MAX_VOLTAGE} В`);
    this.voltage = v;
  }

  setLoad(l: number): void {
    assert(Number.isFinite(l) && l >= 0 && l <= 1, 'load', 'нагрузка вне диапазона 0..1');
    this.load = l;
  }
}

export interface CoreState {
  readonly id: string;
  readonly ownerId: string;
  readonly name: string;
  readonly particleCount: number;
  readonly speed: number;
  readonly linkDensity: number;
  readonly pulseHz: number;
  readonly accentId: string;      // 'auto' или явный акцент
  readonly topologyId: string;
  readonly activePresetId: string | null;
  readonly selection: readonly string[];
  readonly version: number;
}

export class Core extends AggregateRoot {
  private particleCountV: ParticleCount;
  private speedV: Speed;
  private linkDensityV: LinkDensity;
  private pulseHzV: PulseHz;
  private accentIdV: AccentId;
  private topologyIdV: TopologyId;
  private selectionV: Selection;

  private constructor(
    readonly id: string,
    readonly ownerId: string, // у ядра всегда есть владелец; менять владельца нельзя
    public name: string,
    state: CoreState,
    readonly nodes: NodeEntity[],
    public version: number,
  ) {
    super();
    this.particleCountV = ParticleCount.from(state.particleCount);
    this.speedV = Speed.from(state.speed);
    this.linkDensityV = LinkDensity.from(state.linkDensity);
    this.pulseHzV = PulseHz.from(state.pulseHz);
    this.accentIdV = AccentId.from(state.accentId);
    this.topologyIdV = TopologyId.from(state.topologyId);
    this.selectionV = Selection.from(state.selection);
  }

  /** Новый корень: значения по умолчанию домена, узлы из справочника. */
  static create(id: string, ownerId: string, name: string): Core {
    assert(typeof id === 'string' && id.length > 0, 'coreId', 'нужен идентификатор ядра');
    assert(typeof ownerId === 'string' && ownerId.length > 0, 'ownerId', 'у ядра всегда есть владелец');
    const trimmed = (name ?? '').toString().trim();
    assert(trimmed.length >= 1 && trimmed.length <= 120, 'coreName', 'имя ядра: 1..120 символов');

    const core = new Core(id, ownerId, trimmed, {
      id, ownerId, name: trimmed,
      particleCount: 150, speed: 1.0, linkDensity: 0.55, pulseHz: 1.2,
      accentId: 'auto', topologyId: 'sphere', activePresetId: null, selection: [], version: 1,
    }, NODES.map(NodeEntity.fromCatalog), 1);
    core.raise(events.coreCreated(id, ownerId, trimmed));
    return core;
  }

  /** Восстановление из хранилища: инварианты проверяются в конструкторе — невалидное состояние не загрузится. */
  static reconstitute(state: CoreState): Core {
    const core = new Core(
      state.id, state.ownerId, state.name, state,
      NODES.map(NodeEntity.fromCatalog), state.version,
    );
    core.presetIdInternal = state.activePresetId;
    return core;
  }

  // ---------- чтение ----------

  get particleCount(): number { return this.particleCountV.value; }
  get speed(): number { return this.speedV.value; }
  get linkDensity(): number { return this.linkDensityV.value; }
  get pulseHz(): number { return this.pulseHzV.value; }
  get accentId(): string { return this.accentIdV.value; }
  get topologyId(): string { return this.topologyIdV.value; }
  private presetIdInternal: string | null = null;
  get activePresetId(): string | null { return this.presetIdInternal; }
  get selection(): readonly string[] { return this.selectionV.values; }

  /** При `auto` действующий акцент = акцент активного пресета (иначе — cyan-по умолчанию ядра). */
  effectiveAccent(): { mode: string; effectiveId: string; hex: string } {
    if (this.accentIdV.value !== 'auto') {
      const a = ACCENTS.find((x) => x.id === this.accentIdV.value)!;
      return { mode: 'manual', effectiveId: a.id, hex: a.hex };
    }
    const preset = PRESETS.find((p) => p.id === this.presetIdInternal);
    const effId = preset ? preset.accentId : 'cyan';
    const a = ACCENTS.find((x) => x.id === effId)!;
    return { mode: 'auto', effectiveId: a.id, hex: a.hex };
  }

  // ---------- поведение (каждое изменение поднимает событие) ----------

  applyPreset(presetIdRaw: unknown): void {
    const preset = PRESETS.find((p) => p.id === presetIdRaw);
    if (!preset) throw new DomainError('presetId', 'пресет должен быть одним из 4 справочника');
    this.presetIdInternal = preset.id;
    // пресет меняет темп, плотность, частоту и топологию — но НЕ выбор узлов;
    // акцент меняется только когда режим auto (явный выбор пользователя перебивает)
    this.speedV = Speed.from(preset.speed);
    this.linkDensityV = LinkDensity.from(preset.linkDensity);
    this.pulseHzV = PulseHz.from(preset.pulseHz);
    this.topologyIdV = TopologyId.from(preset.topologyId);
    this.raise(events.presetApplied(this.id, preset.id));
  }

  setTopology(topologyIdRaw: unknown): void {
    this.topologyIdV = TopologyId.from(topologyIdRaw);
    this.raise(events.topologyChanged(this.id, this.topologyIdV.value));
  }

  setAccent(accentIdRaw: unknown): void {
    this.accentIdV = AccentId.from(accentIdRaw);
    this.raise(events.accentChanged(this.id, this.accentIdV.value));
  }

  setParticleCount(raw: unknown): void {
    this.particleCountV = ParticleCount.from(raw);
    this.raise(events.particleCountChanged(this.id, this.particleCountV.value));
  }

  /** Слайдеры: меняются только переданные поля; каждое — через свой VO. */
  setSliders(input: { speed?: unknown; linkDensity?: unknown; pulseHz?: unknown }): void {
    const changed: string[] = [];
    if (input.speed !== undefined) { this.speedV = Speed.from(input.speed); changed.push('speed'); }
    if (input.linkDensity !== undefined) { this.linkDensityV = LinkDensity.from(input.linkDensity); changed.push('linkDensity'); }
    if (input.pulseHz !== undefined) { this.pulseHzV = PulseHz.from(input.pulseHz); changed.push('pulseHz'); }
    assert(changed.length > 0, 'sliders', 'должно быть передано хотя бы одно поле слайдеров');
    this.raise(events.sliderChanged(this.id, changed));
  }

  selectNode(nodeIdRaw: unknown): void {
    const before = this.selectionV;
    this.selectionV = this.selectionV.withAdded(String(nodeIdRaw));
    if (this.selectionV !== before) this.raise(events.nodeSelected(this.id, String(nodeIdRaw)));
    // повтор выбора — идемпотентен и не поднимает события повторно
  }

  deselectNode(nodeIdRaw: unknown): void {
    const nid = String(nodeIdRaw);
    if (!this.selectionV.has(nid)) return; // снятие невыбранного — идемпотентно, без события
    this.selectionV = this.selectionV.withRemoved(nid);
    this.raise(events.nodeDeselected(this.id, nid));
  }

  clearSelection(): void {
    if (this.selectionV.values.length === 0) return;
    this.selectionV = Selection.empty();
    this.raise(events.selectionCleared(this.id));
  }

  /** Снимок для сохранения. */
  snapshot(): CoreState & { activePresetId: string | null } {
    return {
      id: this.id, ownerId: this.ownerId, name: this.name,
      particleCount: this.particleCountV.value, speed: this.speedV.value,
      linkDensity: this.linkDensityV.value, pulseHz: this.pulseHzV.value,
      accentId: this.accentIdV.value, topologyId: this.topologyIdV.value,
      activePresetId: this.presetIdInternal, selection: this.selectionV.values, version: this.version,
    };
  }

  /** Инкремент версии делает репозиторий при оптимистичной записи. */
  markSaved(newVersion: number): void {
    this.version = newVersion;
  }
}
