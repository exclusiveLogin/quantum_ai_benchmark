// Доменные примитивы. Слой чистый: никаких импортов Nest, ORM, Redis, HTTP (DOMAIN.md «Границы»).

/** Нарушение доменного инварианта. Правило нельзя обойти ни одним вызовом. */
export class DomainError extends Error {
  constructor(public readonly rule: string, message: string) {
    super(message);
    this.name = 'DomainError';
  }
}

export interface DomainEvent {
  readonly type: string;
  /** момент подъёма события внутри агрегата */
  readonly occurredAt: Date;
  /** id корня агрегата */
  readonly aggregateId: string;
}

/** База агрегата: накапливает поднятые события; публикация — после фиксации транзакции. */
export abstract class AggregateRoot {
  private raised: DomainEvent[] = [];

  protected raise(event: DomainEvent): void {
    this.raised.push(event);
  }

  /** Забирает и очищает накопленные события (делает это приложение после save). */
  pullDomainEvents(): DomainEvent[] {
    const events = this.raised;
    this.raised = [];
    return events;
  }
}

/** Нарушение инварианта — DomainError; сигнатура asserts сужает типы вызывающего. */
export function assert(condition: boolean, rule: string, message: string): asserts condition {
  if (!condition) throw new DomainError(rule, message);
}
