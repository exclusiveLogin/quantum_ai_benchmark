/**
 * Минимальная шина команд и запросов: один обработчик на сообщение (DOMAIN.md «CQRS»).
 * Команда: загрузка агрегата → доменное поведение → сохранение → публикация событий.
 * Запрос: отдельный путь, не мутирует состояние, отдаёт проекции/DTO.
 *
 * Диспетчер намеренно слабый по типам: kind — строка, вход — произвольный объект.
 * Строгая типизация входов живёт на границе HTTP (валидаторы) и в домене (value objects),
 * а шина — транспорт между ними; гнаться за типами здесь — значит тащить generics через весь слой.
 */
import { DomainError } from '../domain/errors';

/** Сообщения шины: обязательный kind + произвольные поля обработчика. */
export interface Message {
  readonly kind: string;
  [key: string]: unknown;
}

type Handler = (input: never) => Promise<unknown>;

/** Реестр обработчиков: регистрация при старте, вызов по kind. */
export class MessageBus {
  private readonly commandHandlers = new Map<string, (input: any) => Promise<unknown>>();
  private readonly queryHandlers = new Map<string, (input: any) => Promise<unknown>>();

  /** Зарегистрировать обработчик команды. Повторная регистрация того же kind — ошибка (один обработчик на сообщение). */
  onCommand(kind: string, handler: (input: any) => Promise<unknown>): void {
    if (this.commandHandlers.has(kind)) {
      throw new DomainError('INTERNAL', `обработчик команды «${kind}» уже зарегистрирован`);
    }
    this.commandHandlers.set(kind, handler);
  }

  onQuery(kind: string, handler: (input: any) => Promise<unknown>): void {
    if (this.queryHandlers.has(kind)) {
      throw new DomainError('INTERNAL', `обработчик запроса «${kind}» уже зарегистрирован`);
    }
    this.queryHandlers.set(kind, handler);
  }

  async execute<TOut>(command: Message): Promise<TOut> {
    const handler = this.commandHandlers.get(command.kind);
    if (!handler) throw new DomainError('INTERNAL', `нет обработчика команды «${command.kind}»`);
    return handler(command) as Promise<TOut>;
  }

  async ask<TOut>(query: Message): Promise<TOut> {
    const handler = this.queryHandlers.get(query.kind);
    if (!handler) throw new DomainError('INTERNAL', `нет обработчика запроса «${query.kind}»`);
    return handler(query) as Promise<TOut>;
  }
}

// Связывание типов для вызывающих кодов: execute/ask принимают Message, но обработчики
// объявлены с конкретными входами — this привязка не нужна, оставлено для читаемости.
export type { Handler };