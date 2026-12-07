import { useState } from 'react';

/**
 * Служебные плашки (fullstack PROMPT §2, C7, T15): крепятся СВЕРХУ страницы
 * в потоке и вытесняют всё вниз — не наезжают на шапку, сцену и панели.
 * Каждая плашка сворачивается в компактный чип: статус и путь к полному входу
 * остаются доступными (требование «скрыть можно, потерять нельзя»).
 */
export interface NoticeProps {
  id: string;
  kind: 'anonymous' | 'offline' | 'error';
  text: string;
  /** Что недоступно в этом режиме — честный список (C7/C8). */
  unavailable?: string[];
  /** Путь к полному входу (для анонимной плашки). */
  onFullLogin?: () => void;
  /** Повторить подключение (для офлайн-плашки). */
  onRetry?: () => void;
}

function Notice({ id, kind, text, unavailable, onFullLogin, onRetry }: NoticeProps): JSX.Element {
  const [collapsed, setCollapsed] = useState(false);

  if (collapsed) {
    return (
      <div className={`notice notice-${kind} notice-collapsed`} data-testid={`notice-${id}`}>
        <span className="notice-dot" aria-hidden="true" />
        <span className="notice-short">{kind === 'anonymous' ? 'анонимный режим' : kind === 'offline' ? 'офлайн' : 'ошибка'}</span>
        <button type="button" className="notice-expand" onClick={() => setCollapsed(false)} aria-label="Развернуть плашку">
          развернуть
        </button>
        {onFullLogin && (
          <button type="button" className="notice-action" onClick={onFullLogin} data-testid={`notice-full-login-${id}`}>
            полный вход
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={`notice notice-${kind}`} data-testid={`notice-${id}`}>
      <span className="notice-dot" aria-hidden="true" />
      <div className="notice-body">
        <div className="notice-text">{text}</div>
        {unavailable && unavailable.length > 0 && (
          <ul className="notice-unavailable">
            {unavailable.map((u) => <li key={u}>{u}</li>)}
          </ul>
        )}
      </div>
      <div className="notice-actions">
        {onFullLogin && (
          <button type="button" className="notice-action" onClick={onFullLogin} data-testid={`notice-full-login-${id}`}>
            Полный вход
          </button>
        )}
        {onRetry && (
          <button type="button" className="notice-action" onClick={onRetry} data-testid={`notice-retry-${id}`}>
            Повторить
          </button>
        )}
        <button type="button" className="notice-collapse" onClick={() => setCollapsed(true)} aria-label="Свернуть плашку">
          свернуть
        </button>
      </div>
    </div>
  );
}

export interface NoticesProps {
  anonymous: boolean;
  offline: boolean;
  onFullLogin: () => void;
  onRetry: () => void;
}

/** Stack плашек: анонимный режим и офлайн — каждая сворачивается, ни одна не перекрывает UI. */
export function Notices({ anonymous, offline, onFullLogin, onRetry }: NoticesProps): JSX.Element | null {
  if (!anonymous && !offline) return null;
  return (
    <div className="notices" data-testid="notices">
      {anonymous && (
        <Notice
          id="anonymous"
          kind="anonymous"
          text="Вход анонимный: сцена работает на встроенном снимке данных."
          unavailable={['запись изменений (нужен вход)', 'серверные метрики ресурсов (нужен вход)']}
          onFullLogin={onFullLogin}
        />
      )}
      {offline && (
        <Notice
          id="offline"
          kind="offline"
          text="Офлайн: сервер недоступен, данные — из снимка data.json."
          unavailable={['вход и запись', 'серверные метрики ресурсов']}
          onRetry={onRetry}
        />
      )}
    </div>
  );
}