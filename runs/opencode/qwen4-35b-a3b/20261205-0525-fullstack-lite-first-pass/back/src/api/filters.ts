/**
 * Единый фильтр ошибок: все ответы об ошибке — в формате API.md, без стектрейсов,
 * имён таблиц, путей и текстов драйвера (S25/C7). Подробности — только в лог с requestId.
 */
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  type ExecutionContext,
} from '@nestjs/common';
import type { Response, Request } from 'express';
import { DomainError, type DomainErrorCode } from '../domain/errors';

const HTTP_BY_CODE: Record<DomainErrorCode, number> = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VERSION_CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL: 500,
};

/** Статус фреймворка → код ошибки API (обратное отображение для HttpException). */
const STATUS_TO_CODE: Record<number, DomainErrorCode> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'VALIDATION_FAILED',
  409: 'CONFLICT',
  429: 'RATE_LIMITED',
};

interface RequestWithMeta extends Request {
  requestId?: string;
  user?: { sub: string };
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<RequestWithMeta>();
    const requestId = req.requestId ?? 'unknown';

    let code: DomainErrorCode = 'INTERNAL';
    let message = 'внутренняя ошибка';
    let details: Array<{ field: string; rule: string }> = [];
    let status = 500;
    let retryAfter: number | null = null;

    if (exception instanceof DomainError) {
      code = exception.code;
      message = exception.message;
      details = exception.details;
      status = HTTP_BY_CODE[exception.code];
      if (exception.code === 'RATE_LIMITED') {
        const ra = (exception as DomainError & { retryAfterSec?: number }).retryAfterSec;
        retryAfter = typeof ra === 'number' ? ra : null;
      }
      // Внутренние подробности — в лог, наружу только код и сообщение.
      if (status >= 500) {
        console.error(JSON.stringify({ level: 'error', requestId, message: exception.message, stack: exception.stack }));
      }
    } else if (exception instanceof HttpException) {
      // Статические ответы фреймворка (неизвестный маршрут — 404, битый запрос — 400):
      // маппим статус в код API, тело наружу — без подробностей фреймворка (B7).
      const httpStatus = exception.getStatus();
      status = Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus <= 599 ? httpStatus : 500;
      code = STATUS_TO_CODE[status] ?? 'INTERNAL';
      message = status === 404 ? 'ресурс не найден' : 'запрос не обработан';
      if (status >= 500) {
        console.error(JSON.stringify({ level: 'error', requestId, message: exception.message, stack: exception.stack }));
      }
    } else {
      // Незахваченное: наружу — без подробностей (ни драйвера, ни пути, ни стектрейса).
      console.error(JSON.stringify({ level: 'error', requestId, message: exception instanceof Error ? exception.message : String(exception) }));
    }

    const body = {
      error: {
        code,
        message,
        details,
        requestId,
      },
    };
    if (retryAfter !== null) res.setHeader('Retry-After', String(retryAfter));
    if (res.headersSent) return;
    res.status(status).json(body);
  }
}

/** Тип для контроллеров: контекст с пользователем и requestId. */
export type HttpExecutionContext = ExecutionContext;