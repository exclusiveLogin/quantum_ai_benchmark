/**
 * Агрегат `Core` — корень: состояние ядра и его настройки.
 * Инварианты живут внутри агрегата и проверяются там же: не в контроллере,
 * не в сервисе, не в схеме БД (DOMAIN.md). Каждое изменение поднимает доменное событие.
 * Модуль чист: никаких импортов Nest/ORM/Redis/HTTP (D5).
 */
import { DomainError } from './errors';
import { ACCENTS, NODES, PRESETS, SCENE, SLIDER_RANGES } from './reference';
import {
  AccentId,
  LinkDensity,
  NodeId,
  ParticleCount,
  PulseHz,
  Selection,
  Speed,
  TopologyId,
  checkPresetId,
} from './value-objects';

/** Доменное событие: тип + данные. Публикуются после фиксации транзакции (DOMAIN.md). */
export interface CoreEvent {
  type:
    | 'CoreCreated'
    | 'PresetApplied'
    | 'TopologyChanged'
    | 'AccentChanged'
    | 'ParticleCountChanged'
    | 'SliderChanged'
    | 'NodeSelected'
    | 'NodeDeselected'
    | 'SelectionCleared';
  coreId: string;
  ownerId: string;
  at: string;
  data: Record<string, unknown>;
}

/** Строка хранилища — то, что репозиторий читает из БД. */
export interface CoreRow {
  id: string;
  ownerId: string;
  name: string;
  version: number;
  particleCount: number;
  speed: number;
  linkDensity: number;
  pulseHz: number;
  accentId: string;
  topologyId: string;
  activePresetId: string;
  selection: string[];
}

/** Проекция состояния ядра — формат ответа API (API.md). */
export interface CoreProjection {
  id: string;
  version: number;
  particleCount: number;
  speed: number;
  linkDensity: number;
  pulseHz: number;
  topologyId: string;
  activePresetId: string;
  accent: { mode: 'auto' | 'manual'; effectiveId: string; hex: string };
  selection: string[];
  nodeCount: number;
}

export class Core {
  private constructor(
    readonly id: string,
    readonly ownerId: string,
    readonly name: string,
    private version: number,
    private particleCount: ParticleCount,
    private speed: Speed,
    private linkDensity: LinkDensity,
    private pulseHz: PulseHz,
    private accentId: AccentId,
    private topologyId: TopologyId,
    private activePresetId: string,
    private selection: Selection,
  ) {}

  /** Новое ядро: значения по умолчанию из доменных справочных данных. */
  static create(id: string, ownerId: string, name: string): Core {
    const preset = PRESETS[0];
    const core = new Core(
      id,
      ownerId,
      name,
      1,
      ParticleCount.of(SCENE.particleCount.default),
      Speed.of(preset.speed),
      LinkDensity.of(preset.linkDensity),
      PulseHz.of(preset.pulseHz),
      AccentId.of('auto'),
      TopologyId.of(SCENE.topologyDefault),
      preset.id,
      Selection.empty(),
    );
    return core;
  }

  /**
   * Загрузка из хранилища ПОВТОРНО проверяет правила: даже если значение в БД испорчено
   * в обход домена, агрегат отказывается работать с невалидным состоянием.
   * Это и есть доказательство пробы D2: правило живёт в домене, а не в БД.
   */
  static fromRow(row: CoreRow): Core {
    return new Core(
      row.id,
      row.ownerId,
      row.name,
      row.version,
      ParticleCount.of(row.particleCount),
      Speed.of(row.speed),
      LinkDensity.of(row.linkDensity),
      PulseHz.of(row.pulseHz),
      AccentId.of(row.accentId),
      TopologyId.of(row.topologyId),
      checkPresetId(row.activePresetId),
      Selection.of(row.selection),
    );
  }

  get currentVersion(): number {
    return this.version;
  }

  /** Каждое изменение поднимает версию и добавляет событие. */
  private bump(events: CoreEvent[], type: CoreEvent['type'], data: Record<string, unknown>): void {
    this.version += 1;
    events.push({
      type,
      coreId: this.id,
      ownerId: this.ownerId,
      at: new Date().toISOString(),
      data: { version: this.version, ...data },
    });
  }

  /**
   * Применить пресет: акцент (если `auto`), топология, темп, плотность, частота.
   * Выбор узлов НЕ меняется (PROMPT: «применяет пресет; выбор узлов НЕ меняет»).
   */
  applyPreset(presetId: unknown, events: CoreEvent[]): void {
    const id = checkPresetId(presetId);
    const preset = PRESETS.find((p) => p.id === id);
    if (!preset) throw new DomainError('VALIDATION_FAILED', 'пресет не найден', [{ field: 'presetId', rule: 'один из 4' }]);
    this.activePresetId = preset.id;
    this.topologyId = TopologyId.of(preset.topology);
    this.speed = Speed.of(preset.speed);
    this.linkDensity = LinkDensity.of(preset.linkDensity);
    this.pulseHz = PulseHz.of(preset.pulseHz);
    this.bump(events, 'PresetApplied', {
      presetId: preset.id,
      topologyId: this.topologyId.value,
      speed: preset.speed,
      linkDensity: preset.linkDensity,
      pulseHz: preset.pulseHz,
      selectionUnchanged: this.selection.values,
    });
  }

  setTopology(topologyId: unknown, events: CoreEvent[]): void {
    this.topologyId = TopologyId.of(topologyId);
    this.bump(events, 'TopologyChanged', { topologyId: this.topologyId.value });
  }

  setAccent(accentId: unknown, events: CoreEvent[]): void {
    this.accentId = AccentId.of(accentId);
    this.bump(events, 'AccentChanged', { accentId: this.accentId.value });
  }

  setParticleCount(count: unknown, events: CoreEvent[]): void {
    this.particleCount = ParticleCount.of(count);
    this.bump(events, 'ParticleCountChanged', { particleCount: this.particleCount.value });
  }

  setSliders(input: { speed?: unknown; linkDensity?: unknown; pulseHz?: unknown }, events: CoreEvent[]): void {
    const changed: Record<string, unknown> = {};
    if (input.speed !== undefined) {
      this.speed = Speed.of(input.speed);
      changed.speed = this.speed.value;
    }
    if (input.linkDensity !== undefined) {
      this.linkDensity = LinkDensity.of(input.linkDensity);
      changed.linkDensity = this.linkDensity.value;
    }
    if (input.pulseHz !== undefined) {
      this.pulseHz = PulseHz.of(input.pulseHz);
      changed.pulseHz = this.pulseHz.value;
    }
    if (Object.keys(changed).length === 0) {
      throw new DomainError('VALIDATION_FAILED', 'не задано ни одно значение', [
        { field: 'speed', rule: 'или linkDensity, или pulseHz' },
      ]);
    }
    this.bump(events, 'SliderChanged', changed);
  }

  /** Выбрать узел. Повтор — идемпотентно: событие не поднимается, версия не растёт. */
  selectNode(nodeId: unknown, events: CoreEvent[]): void {
    const id = NodeId.of(nodeId).value;
    const { selection, changed } = this.selection.withAdded(id);
    if (!changed) return;
    this.selection = selection;
    this.bump(events, 'NodeSelected', { nodeId: id, selection: selection.values });
  }

  deselectNode(nodeId: unknown, events: CoreEvent[]): void {
    const id = NodeId.of(nodeId).value;
    const { selection, changed } = this.selection.withRemoved(id);
    if (!changed) return;
    this.selection = selection;
    this.bump(events, 'NodeDeselected', { nodeId: id, selection: selection.values });
  }

  clearSelection(events: CoreEvent[]): void {
    const { selection, changed } = this.selection.cleared();
    if (!changed) return;
    this.selection = selection;
    this.bump(events, 'SelectionCleared', { selection: [] });
  }

  /** Проекция состояния — ровно формат из API.md. */
  projection(): CoreProjection {
    const preset = PRESETS.find((p) => p.id === this.activePresetId) ?? PRESETS[0];
    const auto = this.accentId.value === 'auto';
    const effectiveId = auto ? preset.accent : this.accentId.value;
    const accent = ACCENTS.find((a) => a.id === effectiveId);
    return {
      id: this.id,
      version: this.version,
      particleCount: this.particleCount.value,
      speed: this.speed.value,
      linkDensity: this.linkDensity.value,
      pulseHz: this.pulseHz.value,
      topologyId: this.topologyId.value,
      activePresetId: this.activePresetId,
      accent: { mode: auto ? 'auto' : 'manual', effectiveId, hex: accent?.hex ?? '' },
      selection: this.selection.values,
      nodeCount: NODES.length,
    };
  }

  /** Справочные диапазоны — для сцены и валидации на границе. */
  static ranges() {
    return {
      particleCount: { ...SCENE.particleCount },
      speed: { ...SLIDER_RANGES.speed },
      linkDensity: { ...SLIDER_RANGES.linkDensity },
      pulseHz: { ...SLIDER_RANGES.pulseHz },
    };
  }
}