// Прикладные ошибки: код из таблицы API.md, HTTP-статус, details для валидации.
// Ни стектрейсов, ни имён таблиц — наружу уходит только то, что здесь объявлено (S25).

export type ErrorCode =
  | 'VALIDATION_FAILED' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND'
  | 'CONFLICT' | 'VERSION_CONFLICT' | 'RATE_LIMITED' | 'INTERNAL';

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status: number,
    message: string,
    readonly details?: ReadonlyArray<{ field: string; rule: string }>,
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class ValidationError extends AppError {
  constructor(details: ReadonlyArray<{ field: string; rule: string }>, message = 'вход не проходит правила') {
    super('VALIDATION_FAILED', 400, message, details);
  }
}

export class UnauthenticatedError extends AppError {
  constructor(message = 'нет/просрочен/невалиден токен') { super('UNAUTHENTICATED', 401, message); }
}

export class ForbiddenError extends AppError {
  constructor(message = 'прав не хватает') { super('FORBIDDEN', 403, message); }
}

export class NotFoundError extends AppError {
  /** Чужой ресурс отвечает так же, как отсутствующий — существование чужого не подтверждаем (S18). */
  constructor(message = 'нет ресурса') { super('NOT_FOUND', 404, message); }
}

export class ConflictError extends AppError {
  constructor(message: string) { super('CONFLICT', 409, message); }
}

export class VersionConflictError extends AppError {
  constructor(message = 'не совпала версия ресурса') { super('VERSION_CONFLICT', 409, message); }
}

export class RateLimitedError extends AppError {
  constructor(retryAfterSec: number) {
    super('RATE_LIMITED', 429, 'превышен лимит частоты', undefined, retryAfterSec);
  }
}
