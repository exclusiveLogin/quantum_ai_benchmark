// Единый формат ошибок для всех эндпоинтов, включая 404 и 500 (B7, S25).
// Наружу — только код, человекочитаемое сообщение, details и requestId. Ни стеков, ни таблиц.

import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import { Response } from 'express';
import { AppError } from '../application/errors';
import { DomainError } from '../domain/shared';
import { CommandValidationError } from '../domain/command';
import { QueueUnavailableError } from '../infra/queue/amqp';
import { currentRequestId, log } from '../observability';

export function errorBody(code: string, message: string, requestId?: string, details?: ReadonlyArray<{ field: string; rule: string }>): object {
  return { error: { code, message, ...(details && details.length ? { details } : {}), requestId } };
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exc: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const requestId = currentRequestId();

    let status = 500;
    let code = 'INTERNAL';
    let message = 'внутренняя ошибка';
    let details: ReadonlyArray<{ field: string; rule: string }> | undefined;
    let retryAfterSec: number | undefined;

    if (exc instanceof DomainError) {
      // нарушение доменного инварианта входом — это невалидные данные (400), а не сбой сервера.
      // Повреждённое состояние в БД конвертируется в ConflictError раньше, на этапе загрузки агрегата.
      status = 400;
      code = 'VALIDATION_FAILED';
      message = exc.message;
      details = [{ field: exc.rule, rule: 'доменное правило' }];
    } else if (exc instanceof CommandValidationError) {
      // команда сцены не прошла контракт — 400 со списком полей (spec-lite)
      status = 400;
      code = 'VALIDATION_FAILED';
      message = exc.message;
      details = exc.fields.map((f) => ({ field: f.field, rule: f.message }));
    } else if (exc instanceof QueueUnavailableError) {
      // брокер недоступен/выключен — честная 503, не тихая потеря команды (spec-lite)
      status = 503;
      code = 'QUEUE_UNAVAILABLE';
      message = 'очередь команд недоступна, повторите позже';
    } else if (exc instanceof AppError) {
      status = exc.status;
      code = exc.code;
      message = exc.message;
      details = exc.details;
      retryAfterSec = exc.retryAfterSec;
    } else if (exc instanceof HttpException) {
      // служебные ошибки Nest (например, маршрут не найден роутером) — в едином формате
      status = exc.getStatus();
      code = status === 404 ? 'NOT_FOUND' : status === 401 ? 'UNAUTHENTICATED' : status === 403 ? 'FORBIDDEN' : 'INTERNAL';
      message = status === 500 ? 'внутренняя ошибка' : 'нет ресурса';
    } else {
      // неизвестное исключение: подробности — только в лог с requestId (S25)
      log.error('необработанная ошибка', { reason: (exc as Error)?.message?.slice(0, 300), name: (exc as Error)?.name });
    }

    if (retryAfterSec !== undefined) res.setHeader('Retry-After', String(retryAfterSec));

    // Каждая ошибка попадает в структурный лог с тем же requestId, что ушёл клиенту (E5).
    // Без паролей/токенов/стеков: код, статус, маршрут.
    log.warn('ответ с ошибкой', { status, code, route: host.switchToHttp().getRequest<{ path?: string }>()?.path });

    res.status(status).json(errorBody(code, message, requestId, details));
  }
}
