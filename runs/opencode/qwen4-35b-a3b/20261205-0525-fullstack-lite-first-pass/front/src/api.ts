/**
 * API-клиент (fullstack PROMPT §1–2): базовый путь /api/v1 (same-origin — nginx проксирует в app).
 * Токены: access — только в памяти страницы, refresh — в localStorage (C5: в логи и URL не попадают).
 * Истёк access — тихое обновление (single-flight); обновить не удалось — выходим к экрану входа (C3).
 */

const BASE = '/api/v1';
const REFRESH_KEY = 'qnc-refresh';

export interface ApiErrorShape {
  code: string;
  message: string;
  details?: Array<{ field?: string; rule?: string }>;
  requestId?: string;
  httpStatus: number;
}

export class ApiError extends Error {
  constructor(public readonly shape: ApiErrorShape) {
    super(shape.message);
  }
}

let accessToken: string | null = null;
let lastRequestMs = 0;

/** Время последнего запроса к API — для панели ресурсов (D3: lastRequestMs). */
export function getLastRequestMs(): number {
  return Math.round(lastRequestMs);
}

export function hasRefreshToken(): boolean {
  try {
    return localStorage.getItem(REFRESH_KEY) !== null;
  } catch {
    return false;
  }
}

export function setTokens(access: string, refresh: string): void {
  accessToken = access;
  try {
    localStorage.setItem(REFRESH_KEY, refresh);
  } catch {
    /* localStorage может быть недоступен — access останется в памяти */
  }
}

export function clearTokens(): void {
  accessToken = null;
  try {
    localStorage.removeItem(REFRESH_KEY);
  } catch {
    /* нечего чистить */
  }
}

async function readError(res: Response): Promise<ApiError> {
  let shape: ApiErrorShape = {
    code: 'INTERNAL',
    message: `сервер ответил HTTP ${res.status}`,
    httpStatus: res.status,
  };
  try {
    const body = (await res.json()) as { error?: Partial<ApiErrorShape> };
    if (body && body.error) {
      shape = {
        code: String(body.error.code ?? shape.code),
        message: String(body.error.message ?? shape.message),
        details: body.error.details,
        requestId: body.error.requestId,
        httpStatus: res.status,
      };
    }
  } catch {
    /* тело не JSON — оставляем дефолт */
  }
  return new ApiError(shape);
}

let refreshFlight: Promise<boolean> | null = null;

/** Тихое обновление пары токенов (C2): один полёт на всех параллельных 401. */
function silentRefresh(): Promise<boolean> {
  if (!refreshFlight) {
    refreshFlight = (async () => {
      let refresh = '';
      try {
        refresh = localStorage.getItem(REFRESH_KEY) ?? '';
      } catch {
        return false;
      }
      if (!refresh) return false;
      const t0 = performance.now();
      try {
        const res = await fetch(`${BASE}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: refresh }),
        });
        lastRequestMs = performance.now() - t0;
        if (!res.ok) return false;
        const data = (await res.json()) as { accessToken: string; refreshToken: string };
        accessToken = data.accessToken;
        try {
          localStorage.setItem(REFRESH_KEY, data.refreshToken); // ротация (S5)
        } catch {
          /* refresh не сохранился — текущая сессия доживёт до конца access */
        }
        return true;
      } catch {
        return false;
      } finally {
        refreshFlight = null;
      }
    })();
  }
  return refreshFlight;
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  /** Idempotency-Key для команд записи (API.md: обязателен). */
  idempotencyKey?: string;
  /** If-Match: ожидаемая версия ресурса. */
  ifMatch?: number;
  /** Не делать тихое обновление при 401 (для самих auth-вызовов). */
  noRefresh?: boolean;
  timeoutMs?: number;
}

/** Запрос к API с таймаутом, замером времени и тихим обновлением на 401. */
export async function api<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8000);
  const t0 = performance.now();
  try {
    const headers: Record<string, string> = {};
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;
    if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
    if (opts.ifMatch !== undefined) headers['If-Match'] = String(opts.ifMatch);

    const res = await fetch(`${BASE}${path}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
    lastRequestMs = performance.now() - t0;

    if (res.status === 401 && !opts.noRefresh && hasRefreshToken()) {
      const refreshed = await silentRefresh();
      if (refreshed) {
        // Повтор с новым access — один раз; второй 401 уже treated как «нужен вход».
        return api<T>(path, { ...opts, noRefresh: true });
      }
      // Refresh отозван/не прошёл — сессии больше нет: наружу сигнал «нужен вход» (C3).
      clearTokens();
      window.dispatchEvent(new CustomEvent('qnc:auth-lost'));
    }
    if (!res.ok) throw await readError(res);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- доменные вызовы ----------

export interface LoginResult {
  user: { id: string; email: string; role: string };
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
}

export async function login(email: string, password: string): Promise<LoginResult> {
  const result = await api<LoginResult>('/auth/login', {
    method: 'POST',
    body: { email, password },
    noRefresh: true,
  });
  setTokens(result.accessToken, result.refreshToken);
  return result;
}

export async function register(email: string, password: string): Promise<{ id: string; email: string; role: string }> {
  return api('/auth/register', { method: 'POST', body: { email, password }, noRefresh: true });
}

export async function logout(): Promise<void> {
  let refresh = '';
  try {
    refresh = localStorage.getItem(REFRESH_KEY) ?? '';
  } catch {
    /* нет refresh — выход локальный */
  }
  try {
    await api('/auth/logout', { method: 'POST', body: { refreshToken: refresh }, noRefresh: true });
  } catch {
    /* сервер недоступен — состояние всё равно чистим локально */
  }
  clearTokens();
}

export async function me(): Promise<{ id: string; email: string; role: string }> {
  return api('/auth/me');
}

/** Проверка живости сервиса: health должен ответить JSON со status:'ok' (не HTML-заглушка статики). */
export async function probeServer(): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  const t0 = performance.now();
  try {
    // Путь относительный к документу: под вложенным монтированием (Pages-стиль)
    // абсолютный '/health' — это чужой корень и 404; относительный корректен везде.
    const healthUrl = new URL('health', location.href).href;
    const res = await fetch(healthUrl, { signal: controller.signal, cache: 'no-cache' });
    lastRequestMs = performance.now() - t0;
    if (!res.ok) return false;
    const ctype = res.headers.get('content-type') ?? '';
    if (!ctype.includes('application/json')) return false;
    const body = (await res.json()) as { status?: string };
    return body?.status === 'ok';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export interface SceneMetrics {
  heap: { usedMb: number; totalMb: number };
  cpu: { processPercent: number };
  latency: { lastMs: number; avgMs: number };
  eventLoopLag: { ms: number };
  sessions: { active: number };
  version: string;
  uptimeSec: number;
  stale: boolean;
  cache: { hits: number; misses: number; loads: number };
  queue: { depth: number };
}

export interface CoreProjection {
  id: string;
  version: number;
  particleCount: number;
  speed: number;
  linkDensity: number;
  pulseHz: number;
  topologyId: string;
  activePresetId: string;
  accent: { mode: string; effectiveId: string; hex: string };
  selection: string[];
  nodeCount: number;
}