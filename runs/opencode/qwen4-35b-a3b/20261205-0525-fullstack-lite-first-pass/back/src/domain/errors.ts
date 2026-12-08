/**
 * Доменные ошибки: код + человеческое описание (+ details для валидации).
 * Слой не импортирует HTTP — коды наружу маппит фильтр в api/filters.ts (D5: домен чист).
 */

export type DomainErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'VERSION_CONFLICT'
  | 'RATE_LIMITED'
  | 'INTERNAL';

export interface ErrorDetail {
  field: string;
  rule: string;
}

/** Ошибка домена или прикладного слоя. Наружу уходит код и сообщение, без стектрейсов (S25). */
export class DomainError extends Error {
  constructor(
    public readonly code: DomainErrorCode,
    message: string,
    public readonly details: ErrorDetail[] = [],
  ) {
    super(message);
    this.name = 'DomainError';
  }
}