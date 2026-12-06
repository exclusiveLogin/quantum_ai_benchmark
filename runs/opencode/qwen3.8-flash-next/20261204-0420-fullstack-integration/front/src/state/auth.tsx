// Сессия пользователя (spec-fullstack C): access — только в памяти вкладки, refresh — в sessionStorage.
// Старт: тихое обновление по сохранённому refresh; сервер недоступен вовсе — офлайн-режим снимка.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiClient } from '../api/client';
import type { UserDto } from '../api/types';

export type SessionStatus = 'boot' | 'anon' | 'authed' | 'offline' | 'guest';

interface AuthContextValue {
  status: SessionStatus;
  user: UserDto | null;
  client: ApiClient;
  login(email: string, password: string): Promise<void>;
  register(email: string, password: string): Promise<void>;
  logout(): Promise<void>;
  enterGuest(): void;
  exitToLogin(): void;
}

const REFRESH_KEY = 'qnc-refresh';
const GUEST_KEY = 'qnc-guest'; // отметка гостевого входа на время вкладки (C6/C8)

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth вне AuthProvider');
  return ctx;
}

/** Есть ли живой бэкенд: GET /health должен ответить JSON со status. Статический хостинг (404/Pages) — «сервера нет». */
async function probeServer(): Promise<boolean> {
  try {
    const res = await fetch('/health', { method: 'GET', signal: AbortSignal.timeout(6000) });
    if (!res.ok || res.status >= 500) return false;
    const body = await res.json().catch(() => null) as { status?: unknown } | null;
    return typeof body?.status === 'string';
  } catch { return false; }
}

export function AuthProvider({ children }: { children: ReactNode }): JSX.Element {
  const [status, setStatus] = useState<SessionStatus>('boot');
  const [user, setUser] = useState<UserDto | null>(null);

  // access — только память (никакого localStorage/cookie), refresh — sessionStorage вкладки
  const memory = useRef<{ accessToken: string | null }>({ accessToken: null });
  const store = useMemo(() => ({
    get: () => ({ accessToken: memory.current.accessToken, refreshToken: sessionStorage.getItem(REFRESH_KEY) }),
    set: (t: { accessToken: string | null; refreshToken: string | null }) => {
      memory.current.accessToken = t.accessToken;
      if (t.refreshToken) sessionStorage.setItem(REFRESH_KEY, t.refreshToken);
      else sessionStorage.removeItem(REFRESH_KEY);
    },
  }), []);

  const client = useMemo(() => new ApiClient(store, () => {
    // refresh не помог (отзыв/истечение) — чистим сессию и возвращаем на вход (C3)
    memory.current.accessToken = null;
    sessionStorage.removeItem(REFRESH_KEY);
    setUser(null);
    setStatus('anon');
  }), [store]);

  // старт: есть refresh — пробуем тихо обновиться; нет — гость (отметка вкладки) или проверка сервера (C1 vs офлайн)
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        if (sessionStorage.getItem(REFRESH_KEY)) {
          const ok = await client.tryRefresh();
          if (!alive) return;
          if (ok) { setUser(await client.me()); setStatus('authed'); }
          else { setStatus((await probeServer()) ? 'anon' : 'offline'); }
        } else if (sessionStorage.getItem(GUEST_KEY)) {
          setStatus('guest'); // гость не стучится в auth; живость сервера покажет поллер сцены
        } else {
          setStatus((await probeServer()) ? 'anon' : 'offline');
        }
      } catch {
        if (alive) setStatus('offline'); // сеть легла прямо во время проверки
      }
    })();
    return () => { alive = false; };
  }, [client]);

  const login = useCallback(async (email: string, password: string): Promise<void> => {
    await client.login(email, password);
    setUser(await client.me());
    setStatus('authed');
  }, [client]);

  const register = useCallback(async (email: string, password: string): Promise<void> => {
    await client.register(email, password);
    setUser(await client.me());
    setStatus('authed');
  }, [client]);

  const logout = useCallback(async (): Promise<void> => {
    // локальная очистка — сразу (выход не может ждать сервер); отзыв на сервере — в фоне (C5)
    sessionStorage.removeItem(GUEST_KEY);
    const accessToken = memory.current.accessToken;
    const refreshToken = sessionStorage.getItem(REFRESH_KEY);
    memory.current.accessToken = null;
    sessionStorage.removeItem(REFRESH_KEY);
    setUser(null);
    setStatus('anon');
    if (accessToken && refreshToken) {
      try { await client.revokeSession(accessToken, refreshToken); } catch { /* сервер мог отвалиться — локально всё уже чисто */ }
    }
  }, [client]);

  /** Гостевой вход (C6): без токенов и запросов к auth; сцена читается на общих правах. */
  const enterGuest = useCallback((): void => {
    sessionStorage.setItem(GUEST_KEY, '1');
    memory.current.accessToken = null;
    setUser(null);
    setStatus('guest');
  }, []);

  /** Выход гостя / переход на полный вход (C8): снимает отметку и возвращает на экран входа. */
  const exitToLogin = useCallback((): void => {
    sessionStorage.removeItem(GUEST_KEY);
    memory.current.accessToken = null;
    setUser(null);
    setStatus('anon');
  }, []);

  return <AuthContext.Provider value={{ status, user, client, login, register, logout, enterGuest, exitToLogin }}>{children}</AuthContext.Provider>;
}
