/**
 * Middleware запроса: requestId (структурные логи, E5), замер задержки для метрик,
 * заголовки безопасности (S28), лимит тела 256 КБ (S24), отбрасывание неизвестных полей
 * делает валидация на границе (S23).
 */
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { recordLatency } from '../application/metrics-service';

interface RequestWithMeta extends Request {
  requestId?: string;
}

/** requestId + замер времени ответа. */
export const requestContextMiddleware: RequestHandler = (req: RequestWithMeta, res: Response, next: NextFunction) => {
  req.requestId = randomUUID();
  const started = Date.now();
  res.setHeader('X-Request-Id', req.requestId);
  res.on('finish', () => {
    recordLatency(Date.now() - started);
    // Структурный лог (E5): requestId связывает ответ клиенту и запись в логе.
    // Токены, пароли и тела запросов сюда не попадают (S26).
    console.log(JSON.stringify({
      level: 'info',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      ms: Date.now() - started,
    }));
  });
  next();
};

/** Заголовки безопасности (S28): nosniff, DENY, Referrer-Policy, базовый CSP; стек не раскрывается. */
export const securityHeadersMiddleware: RequestHandler = (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  );
  res.removeHeader('X-Powered-By');
  next();
};