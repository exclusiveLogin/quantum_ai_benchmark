/**
 * Value objects: там, где есть правило — не примитив, а объект.
 * Создание только через проверку правила; невалидное значение не существует (DOMAIN.md).
 * Модуль чист: доменные константы из reference.ts, ничего внешнего (D5).
 */
import { DomainError } from './errors';
import { ACCENT_IDS, NODE_IDS, PRESET_IDS, SCENE, SLIDER_RANGES, TOPOLOGY_IDS } from './reference';

function invalid(field: string, rule: string): DomainError {
  return new DomainError('VALIDATION_FAILED', `поле «${field}» не проходит правило`, [{ field, rule }]);
}

function isPlainNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Число частиц: 60…400, шаг 10 (инвариант Core). */
export class ParticleCount {
  private constructor(public readonly value: number) {}
  static of(input: unknown): ParticleCount {
    const rule = '60..400 step 10';
    if (!isPlainNumber(input) || !Number.isInteger(input)) throw invalid('particleCount', rule);
    const n = input as number;
    if (n < SCENE.particleCount.min || n > SCENE.particleCount.max) throw invalid('particleCount', rule);
    if (n % SCENE.particleCount.step !== 0) throw invalid('particleCount', rule);
    return new ParticleCount(n);
  }
}

/** Темп вращения: 0.2…3. */
export class Speed {
  private constructor(public readonly value: number) {}
  static of(input: unknown): Speed {
    if (!isPlainNumber(input)) throw invalid('speed', '0.2..3');
    const n = input as number;
    if (n < SLIDER_RANGES.speed.min || n > SLIDER_RANGES.speed.max) throw invalid('speed', '0.2..3');
    return new Speed(n);
  }
}

/** Плотность связей: 0.05…1. */
export class LinkDensity {
  private constructor(public readonly value: number) {}
  static of(input: unknown): LinkDensity {
    if (!isPlainNumber(input)) throw invalid('linkDensity', '0.05..1');
    const n = input as number;
    if (n < SLIDER_RANGES.linkDensity.min || n > SLIDER_RANGES.linkDensity.max) throw invalid('linkDensity', '0.05..1');
    return new LinkDensity(n);
  }
}

/** Частота импульсов: 0.2…6. */
export class PulseHz {
  private constructor(public readonly value: number) {}
  static of(input: unknown): PulseHz {
    if (!isPlainNumber(input)) throw invalid('pulseHz', '0.2..6');
    const n = input as number;
    if (n < SLIDER_RANGES.pulseHz.min || n > SLIDER_RANGES.pulseHz.max) throw invalid('pulseHz', '0.2..6');
    return new PulseHz(n);
  }
}

/** Акцент: один из 7 идентификаторов; `auto` — действующий берётся из пресета. */
export class AccentId {
  private constructor(public readonly value: string) {}
  static of(input: unknown): AccentId {
    if (typeof input !== 'string' || !ACCENT_IDS.includes(input)) {
      throw invalid('accentId', `один из: ${ACCENT_IDS.join(', ')}`);
    }
    return new AccentId(input);
  }
}

/** Топология: одна из 14; смена только через команду. */
export class TopologyId {
  private constructor(public readonly value: string) {}
  static of(input: unknown): TopologyId {
    if (typeof input !== 'string' || !TOPOLOGY_IDS.includes(input)) {
      throw invalid('topologyId', `одна из 14: ${TOPOLOGY_IDS.join(', ')}`);
    }
    return new TopologyId(input);
  }
}

/** Пресет: один из 4. */
export function checkPresetId(input: unknown): string {
  if (typeof input !== 'string' || !PRESET_IDS.includes(input)) {
    throw invalid('presetId', `один из: ${PRESET_IDS.join(', ')}`);
  }
  return input;
}

/** Узел: NX-01…NX-08. */
export class NodeId {
  private constructor(public readonly value: string) {}
  static of(input: unknown): NodeId {
    if (typeof input !== 'string' || !NODE_IDS.includes(input)) {
      throw invalid('nodeId', `NX-01…NX-08`);
    }
    return new NodeId(input);
  }
}

/**
 * Выбор узлов: подмножество узлов ядра, без повторов, не больше числа узлов.
 * Повторное добавление — идемпотентно (возвращает false, событие не поднимается).
 */
export class Selection {
  private constructor(private readonly items: string[]) {}
  static empty(): Selection {
    return new Selection([]);
  }
  static of(input: unknown): Selection {
    if (!Array.isArray(input)) throw invalid('selection', 'массив идентификаторов узлов');
    if (input.length > NODE_IDS.length) throw invalid('selection', `не больше ${NODE_IDS.length} узлов`);
    const seen = new Set<string>();
    for (const raw of input) {
      const id = NodeId.of(raw).value;
      if (seen.has(id)) throw invalid('selection', 'без повторов');
      seen.add(id);
    }
    return new Selection([...seen]);
  }
  get values(): string[] {
    return [...this.items];
  }
  has(id: string): boolean {
    return this.items.includes(id);
  }
  /** Возвращает новый выбор и признак изменения (false — повтор, идемпотентно). */
  withAdded(id: string): { selection: Selection; changed: boolean } {
    const nodeId = NodeId.of(id).value;
    if (this.items.includes(nodeId)) return { selection: this, changed: false };
    return { selection: new Selection([...this.items, nodeId]), changed: true };
  }
  withRemoved(id: string): { selection: Selection; changed: boolean } {
    const nodeId = NodeId.of(id).value;
    if (!this.items.includes(nodeId)) return { selection: this, changed: false };
    return { selection: new Selection(this.items.filter((x) => x !== nodeId)), changed: true };
  }
  cleared(): { selection: Selection; changed: boolean } {
    if (this.items.length === 0) return { selection: this, changed: false };
    return { selection: Selection.empty(), changed: true };
  }
}

/** Email: нормализованный (trim + lowercase), формат проверен (S23). */
export class Email {
  private constructor(public readonly value: string) {}
  static of(input: unknown): Email {
    if (typeof input !== 'string') throw invalid('email', 'строка');
    const normalized = input.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized) || normalized.length > 254) {
      throw invalid('email', 'адрес вида name@example.com');
    }
    return new Email(normalized);
  }
}

/**
 * Правило пароля — одно на весь продукт (doc/dev-credentials.md):
 * не короче 12, минимум одна буква и одна цифра. Проверка в домене, не только в DTO (S11).
 */
export class PasswordPolicy {
  static check(input: unknown): void {
    if (typeof input !== 'string' || input.length < 12) {
      throw invalid('password', 'не короче 12 символов');
    }
    if (!/[a-zA-Zа-яА-ЯёЁ]/.test(input) || !/[0-9]/.test(input)) {
      throw invalid('password', 'минимум одна буква и одна цифра');
    }
  }
}

/** Хеш пароля: непрозрачная строка; хранится только хеш (S9/S10). Формат — bcrypt. */
export class PasswordHash {
  private constructor(public readonly value: string) {}
  static of(hash: string): PasswordHash {
    if (typeof hash !== 'string' || !/^\$2[aby]\$/.test(hash)) {
      throw new DomainError('INTERNAL', 'хеш пароля имеет неверный формат');
    }
    return new PasswordHash(hash);
  }
}

/** Роль: `user` или `admin`; смена роли — отдельная команда с проверкой прав (S19/S20). */
export class Role {
  private constructor(public readonly value: 'user' | 'admin') {}
  static of(input: unknown): Role {
    if (input !== 'user' && input !== 'admin') throw invalid('role', 'user или admin');
    return new Role(input);
  }
}