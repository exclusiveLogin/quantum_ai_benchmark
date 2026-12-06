// Экран входа/регистрации (spec-fullstack C). Ошибки сервера показываем честно, с кодом;
// недоступный сервер — отдельное сообщение (E3: не «нажимается и молчит»).

import { useState } from 'react';
import { ApiError, NetworkError } from '../api/client';
import { useAuth } from '../state/auth';

export function Login(): JSX.Element {
  const { login, register, enterGuest } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') await login(email, password);
      else await register(email, password);
    } catch (err) {
      if (err instanceof NetworkError) setError('Сервер недоступен — вход невозможен');
      else if (err instanceof ApiError) {
        if (err.status >= 500) setError('Сервер недоступен — вход невозможен'); // 502/503 от прокси при мёртвом app
        else if (err.retryAfterSec) setError(`Слишком много попыток. Повторите через ${err.retryAfterSec} с (${err.code})`);
        else setError(`${err.message} (${err.code})`);
      } else setError('Не удалось войти');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login" data-app="true">
      <form className="login__card" onSubmit={(e) => void submit(e)} noValidate>
        <h1 className="login__title">QUANTUM NEURAL CORE</h1>
        <p className="login__sub">{mode === 'login' ? 'Вход в систему мониторинга' : 'Регистрация нового наблюдателя'}</p>

        <label className="login__field">
          <span>Email</span>
          <input data-field="email" type="email" autoComplete="username" value={email}
            onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="login__field">
          <span>Пароль</span>
          <input data-field="password" type="password" autoComplete="current-password" value={password}
            onChange={(e) => setPassword(e.target.value)} required minLength={10} />
        </label>

        {error && <p className="login__error" data-error="true">{error}</p>}

        <button className="btn login__submit" type="submit" data-testid="submit-login" disabled={busy || !email || !password}>
          {busy ? 'Проверка…' : mode === 'login' ? 'Войти' : 'Зарегистрироваться'}
        </button>

        <button className="btn btn--ghost login__switch" type="button" data-testid="toggle-mode"
          onClick={() => { setMode((m) => (m === 'login' ? 'register' : 'login')); setError(null); }}>
          {mode === 'login' ? 'Нет аккаунта? Зарегистрироваться' : 'Уже есть аккаунт? Войти'}
        </button>

        {/* анонимный вход одним нажатием (C6): без формы, без токенов — сцена на публичном чтении */}
        <button className="btn login__guest" type="button" data-testid="guest-entry" onClick={enterGuest}>
          Войти как гость — без регистрации
        </button>
      </form>
    </div>
  );
}
