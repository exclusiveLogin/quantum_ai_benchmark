import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, THEME_KEY } from './App';
import './styles/global.css';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root не найден в разметке');

// Тема ставится ДО рендера: все цветовые токены живут под [data-theme], а экраны boot/login
// монтируются без SceneApp — без этого у них --bg/--ink не определены (белая страница, «стили съехали»).
document.documentElement.dataset.theme = window.localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
