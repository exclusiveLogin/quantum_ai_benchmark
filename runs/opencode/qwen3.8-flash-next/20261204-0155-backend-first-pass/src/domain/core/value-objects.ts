// Value objects: создание только через проверку правила; невалидное значение не может существовать.
// Слой чистый: никаких импортов инфраструктуры.

import { DomainError, assert } from '../shared';
import {
  ACCENTS, NODES, PRESETS, TOPOLOGIES,
  PARTICLE_COUNT_RULE, SPEED_RULE, LINK_DENSITY_RULE, PULSE_HZ_RULE,
} from '../catalog';

/** Число частиц: 60…400, шаг 10. */
export class ParticleCount {
  private constructor(readonly value: number) {}
  static readonly RULE = '60..400 step 10';
  static from(raw: unknown): ParticleCount {
    const n = typeof raw === 'number' ? raw : Number(raw);
    assert(Number.isInteger(n), 'particleCount', `число частиц должно быть целым`);
    assert(n >= PARTICLE_COUNT_RULE.min && n <= PARTICLE_COUNT_RULE.max, 'particleCount',
      `число частиц вне диапазона ${PARTICLE_COUNT_RULE.min}..${PARTICLE_COUNT_RULE.max}`);
    assert((n - PARTICLE_COUNT_RULE.min) % PARTICLE_COUNT_RULE.step === 0, 'particleCount',
      `число частиц должно быть кратно шагу ${PARTICLE_COUNT_RULE.step}`);
    return new ParticleCount(n);
  }
}

/** Темп вращения: 0.2…3. */
export class Speed {
  private constructor(readonly value: number) {}
  static readonly RULE = '0.2..3';
  static from(raw: unknown): Speed {
    const n = typeof raw === 'number' ? raw : Number(raw);
    assert(Number.isFinite(n), 'speed', 'темп должен быть числом');
    assert(n >= SPEED_RULE.min && n <= SPEED_RULE.max, 'speed', `темп вне диапазона ${SPEED_RULE.min}..${SPEED_RULE.max}`);
    return new Speed(n);
  }
}

/** Плотность связей: 0.05…1. */
export class LinkDensity {
  private constructor(readonly value: number) {}
  static readonly RULE = '0.05..1';
  static from(raw: unknown): LinkDensity {
    const n = typeof raw === 'number' ? raw : Number(raw);
    assert(Number.isFinite(n), 'linkDensity', 'плотность должна быть числом');
    assert(n >= LINK_DENSITY_RULE.min && n <= LINK_DENSITY_RULE.max, 'linkDensity',
      `плотность вне диапазона ${LINK_DENSITY_RULE.min}..${LINK_DENSITY_RULE.max}`);
    return new LinkDensity(n);
  }
}

/** Частота импульсов: 0.2…6. */
export class PulseHz {
  private constructor(readonly value: number) {}
  static readonly RULE = '0.2..6';
  static from(raw: unknown): PulseHz {
    const n = typeof raw === 'number' ? raw : Number(raw);
    assert(Number.isFinite(n), 'pulseHz', 'частота должна быть числом');
    assert(n >= PULSE_HZ_RULE.min && n <= PULSE_HZ_RULE.max, 'pulseHz',
      `частота вне диапазона ${PULSE_HZ_RULE.min}..${PULSE_HZ_RULE.max}`);
    return new PulseHz(n);
  }
}

/** Акцент: один из 7 идентификаторов справочника. */
export class AccentId {
  private constructor(readonly value: string) {}
  static readonly RULE = 'один из: ' + ACCENTS.map((a) => a.id).join(', ');
  static from(raw: unknown): AccentId {
    assert(typeof raw === 'string' && ACCENTS.some((a) => a.id === raw), 'accentId', `акцент должен быть ${AccentId.RULE}`);
    return new AccentId(raw as string);
  }
  /** hex-значение; для auto — акцент пресета (hexResolver даёт его из каталога). */
  effectiveHex(resolver: (id: string) => string): string {
    return resolver(this.value);
  }
}

/** Топология: одна из 14. */
export class TopologyId {
  private constructor(readonly value: string) {}
  static readonly RULE = 'одна из 14 топологий справочника';
  static from(raw: unknown): TopologyId {
    assert(typeof raw === 'string' && TOPOLOGIES.some((t) => t.id === raw), 'topologyId',
      `топология должна быть ${TopologyId.RULE}`);
    return new TopologyId(raw as string);
  }
}

/** Идентификатор узла: NX-01…NX-08 из справочника. */
export class NodeId {
  private constructor(readonly value: string) {}
  static readonly RULE = 'NX-01..NX-08';
  static from(raw: unknown): NodeId {
    assert(typeof raw === 'string' && NODES.some((n) => n.id === raw), 'nodeId', `узел должен быть ${NodeId.RULE}`);
    return new NodeId(raw as string);
  }
}

/** Пресет: один из четырёх. */
export class PresetId {
  private constructor(readonly value: string) {}
  static readonly RULE = 'один из 4 пресетов справочника';
  static from(raw: unknown): PresetId {
    assert(typeof raw === 'string' && PRESETS.some((p) => p.id === raw), 'presetId', `пресет должен быть ${PresetId.RULE}`);
    return new PresetId(raw as string);
  }
}

/** Выбор узлов: подмножество узлов ядра, без повторов. */
export class Selection {
  private constructor(readonly values: readonly string[]) {}
  static readonly RULE = 'подмножество NX-01..NX-08 без повторов';
  static empty(): Selection {
    return new Selection([]);
  }
  static from(raw: unknown): Selection {
    assert(Array.isArray(raw), 'selection', 'выбор должен быть списком');
    const ids = (raw as unknown[]).map((v) => NodeId.from(v).value);
    assert(new Set(ids).size === ids.length, 'selection', 'выбор не должен содержать повторов');
    return new Selection(Object.freeze([...ids]));
  }
  has(id: string): boolean {
    return this.values.includes(id);
  }
  withAdded(id: string): Selection {
    const nid = NodeId.from(id).value;
    if (this.has(nid)) return this; // повтор идемпотентен
    assert(this.values.length < NODES.length, 'selection', `выбор не может быть больше числа узлов (${NODES.length})`);
    return new Selection(Object.freeze([...this.values, nid]));
  }
  withRemoved(id: string): Selection {
    const nid = NodeId.from(id).value;
    return new Selection(Object.freeze(this.values.filter((v) => v !== nid)));
  }
}
