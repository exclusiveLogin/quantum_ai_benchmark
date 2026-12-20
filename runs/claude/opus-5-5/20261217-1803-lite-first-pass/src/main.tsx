import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles/app.css';

// Тема применяется до первого кадра, чтобы светлая тема не мигала тёмной при загрузке.
try {
  if (localStorage.getItem('qnc-theme') === 'light') document.documentElement.dataset.theme = 'light';
} catch {
  /* без хранилища — тёмная тема по умолчанию */
}

const el = document.getElementById('root');
if (el) {
  createRoot(el).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
