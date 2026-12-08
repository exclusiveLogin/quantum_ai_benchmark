import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, login, register } from '../api';

/**
 * Экран входа (fullstack PROMPT §2): карточка поверх страницы, без второго
 * index.html и роутинга. Анонимный вход — одна кнопка, без формы и регистрации (C6).
 * Состояния видно: кнопка занята при отправке; ошибка — с кодом; «сервер
 * недоступен» — отдельным сообщением. Enter отправляет (форма), фокус виден.
 */
export interface LoginCardProps {
  /** Успешный вход по форме: пользователь вошёл. */
  onAuthed: (email: string) => void;
  /** Анонимный вход одной кнопкой (C6). */
  onAnonymous: () => void;
}

type Mode = 'login' | 'register';

export function LoginCard({ onAuthed, onAnonymous }: LoginCardProps): JSX.Element {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [serverDown, setServerDown] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    emailRef.current?.focus();
  }, [mode]);

  const submit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setServerDown(false);
    try {
      if (mode === 'login') {
        const result = await login(email.trim(), password);
        onAuthed(result.user.email);
      } else {
        await register(email.trim(), password);
        // Регистрация прошла — входим тут же, чтобы не просить повторный ввод.
        const result = await login(email.trim(), password);
        onAuthed(result.user.email);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.shape.code === 'INTERNAL' && err.shape.httpStatus >= 500) {
          setServerDown(true);
        } else {
          setError({ code: err.shape.code, message: err.shape.message });
        }
      } else {
        // Сеть/таймаут: «сервер недоступен» — отдельным сообщением, не молчанием.
        setServerDown(true);
      }
    } finally {
      setBusy(false);
    }
  }, [busy, mode, email, password, onAuthed]);

  return (
    <div className="login-screen" data-testid="login-screen">
      <form className="login-card" onSubmit={submit} data-testid="login-card" aria-label="Вход в Quantum Neural Core">
        <h1 className="login-title">Quantum Neural Core</h1>
        <p className="login-sub">
          {mode === 'login' ? 'Вход по учётной записи' : 'Регистрация нового наблюдателя'}
        </p>

        <div className="login-tabs" role="tablist" aria-label="Режим">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={`login-tab ${mode === 'login' ? 'active' : ''}`}
            onClick={() => { setMode('login'); setError(null); }}
            data-testid="tab-login"
          >
            Вход
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={`login-tab ${mode === 'register' ? 'active' : ''}`}
            onClick={() => { setMode('register'); setError(null); }}
            data-testid="tab-register"
          >
            Регистрация
          </button>
        </div>

        <label className="login-field">
          <span>Email</span>
          <input
            ref={emailRef}
            type="email"
            value={email}
            autoComplete="email"
            onChange={(e) => setEmail(e.target.value)}
            data-testid="login-email"
            required
          />
        </label>
        <label className="login-field">
          <span>Пароль</span>
          <input
            type="password"
            value={password}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            onChange={(e) => setPassword(e.target.value)}
            data-testid="login-password"
            required
          />
        </label>

        {error && (
          <div className="login-error" role="alert" data-testid="login-error">
            <code>{error.code}</code> — {error.message}
          </div>
        )}
        {serverDown && (
          <div className="login-error login-server-down" role="alert" data-testid="login-server-down">
            Сервер недоступен. Проверьте, что сервис запущен, и повторите.
          </div>
        )}

        <button type="submit" className="login-submit" disabled={busy} data-testid="login-submit">
          {busy ? 'Подождите…' : mode === 'login' ? 'Войти' : 'Зарегистрироваться и войти'}
        </button>

        <div className="login-anon">
          <button type="button" className="login-anon-btn" onClick={onAnonymous} data-testid="anon-entry">
            Войти анонимно
          </button>
          <p className="login-anon-note">
            Анонимно: сцена откроется сразу, но запись и серверные метрики будут недоступны.
          </p>
        </div>
      </form>
    </div>
  );
}