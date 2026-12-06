// HTTP-клиент фронта к /api/v1: единая обработка ошибок, тихое обновление access-токена при 401,
// различение «сервер недоступен» (NetworkError → офлайн) и «сервер ответил ошибкой» (ApiError).

import type { CommandAck, EventsPage, MetricsSnapshot, SceneResponse, TokenPair, UserDto } from './types';

export class NetworkError extends Error {
  constructor() { super('сервер недоступен'); this.name = 'NetworkError'; }
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly requestId?: string, readonly retryAfterSec?: number) {
    super(message); this.name = 'ApiError';
  }
}

export interface TokenStore {
  get(): { accessToken: string | null; refreshToken: string | null };
  set(tokens: { accessToken: string | null; refreshToken: string | null }): void;
}

const BASE = '/api/v1';

async function parseError(res: Response): Promise<ApiError> {
  let code = 'INTERNAL'; let message = `HTTP ${res.status}`; let requestId: string | undefined;
  try {
    const body = await res.json() as { error?: { code?: string; message?: string; requestId?: string } };
    if (body?.error) { code = body.error.code ?? code; message = body.error.message ?? message; requestId = body.error.requestId; }
  } catch { /* не JSON — оставляем код по статусу */ }
  const retryHeader = Number(res.headers.get('Retry-After'));
  return new ApiError(res.status, code, message, requestId, Number.isFinite(retryHeader) ? retryHeader : undefined);
}

export class ApiClient {
  private refreshInFlight: Promise<boolean> | null = null;

  constructor(private readonly store: TokenStore, private readonly onAuthFailure?: () => void) {}

  /** Низкоуровневый запрос. При 401 — одна попытка тихого обновления токена и повтор. */
  async request<T>(method: string, path: string, body?: unknown, opts: { authRetry?: boolean } = {}): Promise<T> {
    const doFetch = (): Promise<Response> => {
      const { accessToken } = this.store.get();
      const headers: Record<string, string> = {};
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
      return fetch(`${BASE}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
    };

    let res: Response;
    try {
      res = await doFetch();
    } catch {
      throw new NetworkError(); // fetch упал до ответа — сервер недоступен (офлайн-сигнал)
    }

    if (res.status === 401 && opts.authRetry !== false && this.store.get().refreshToken) {
      const refreshed = await this.tryRefresh();
      if (refreshed) {
        try { res = await doFetch(); } catch { throw new NetworkError(); }
      } else {
        // refresh не помог (отозван/истёк) — приложение возвращается на экран входа (C3)
        this.onAuthFailure?.();
      }
    }

    if (!res.ok) throw await parseError(res);
    if (res.status === 204) return undefined as T;
    return await res.json() as T;
  }

  /** Тихое обновление пары токенов (C2). Параллельные вызовы переиспользуют один refresh. */
  async tryRefresh(): Promise<boolean> {
    this.refreshInFlight ??= (async (): Promise<boolean> => {
      const { refreshToken } = this.store.get();
      if (!refreshToken) return false;
      try {
        const res = await fetch(`${BASE}/auth/refresh`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken }), signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return false; // refresh отозван/истёк — выход на экран входа (C3)
        const pair = await res.json() as TokenPair;
        this.store.set({ accessToken: pair.accessToken, refreshToken: pair.refreshToken });
        return true;
      } catch {
        throw new NetworkError(); // сеть легла во время refresh — это не «отказ токена»
      } finally {
        this.refreshInFlight = null;
      }
    })();
    return await this.refreshInFlight;
  }

  scene(): Promise<SceneResponse> { return this.request('GET', '/scene'); } // открыт и гостю (C6)
  metrics(): Promise<MetricsSnapshot> { return this.request('GET', '/metrics'); }
  me(): Promise<UserDto> { return this.request('GET', '/auth/me'); }

  /** Команда сцены (E7): контракт проверяет бэкенд, пишет воркер. Только для авторизованных. */
  command(type: string, payload: Record<string, unknown>): Promise<CommandAck> {
    return this.request('POST', '/scene/commands', { type, payload });
  }

  /** Последние события журнала — для панели (E7 «следы видны в БД/панели»). */
  events(limit = 5): Promise<EventsPage> { return this.request('GET', `/scene/events?limit=${limit}`); }

  async login(email: string, password: string): Promise<void> {
    const pair = await this.request<TokenPair>('POST', '/auth/login', { email, password }, { authRetry: false });
    this.store.set({ accessToken: pair.accessToken, refreshToken: pair.refreshToken });
  }

  async register(email: string, password: string): Promise<UserDto> {
    const user = await this.request<UserDto>('POST', '/auth/register', { email, password }, { authRetry: false });
    await this.login(email, password);
    return user;
  }

  /** Выход (C5): сервер отзывает refresh и банит access; клиент очищает всё. */
  async logout(): Promise<void> {
    const { refreshToken } = this.store.get();
    try { await this.request('POST', '/auth/logout', { refreshToken }, { authRetry: false }); } catch { /* уходим в любом случае */ }
    this.store.set({ accessToken: null, refreshToken: null });
  }

  /** Отзыв явными токенами — для logout после локальной очистки: заголовки не берутся из стора. */
  async revokeSession(accessToken: string, refreshToken: string): Promise<void> {
    try {
      await fetch(`${BASE}/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ refreshToken }),
        signal: AbortSignal.timeout(15000),
      });
    } catch { /* сервер недоступен — отзыв не блокирует выход */ }
  }
}
