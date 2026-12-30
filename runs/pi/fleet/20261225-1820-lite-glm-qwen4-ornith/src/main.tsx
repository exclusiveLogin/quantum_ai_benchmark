import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/app.css';

/**
 * Точка входа. Считает сохранённые тему и акцент из localStorage и ставит их
 * на <html> (data-theme / data-accent), после чего монтирует каркас. Токены
 * живут только в CSS — никаких цветов в коде.
 */
function applyStoredChrome(): void {
  try {
    const theme = localStorage.getItem('theme');
    if (theme === 'light' || theme === 'dark') {
      document.documentElement.setAttribute('data-theme', theme);
    }
    const accent = localStorage.getItem('accent');
    if (accent) {
      document.documentElement.setAttribute('data-accent', accent);
    }
  } catch {
    /* localStorage может быть недоступен (приватный режим / файлы) — оставляем тему по умолчанию */
  }
}

applyStoredChrome();

createRoot(document.getElementById('root')!).render(<App />);
