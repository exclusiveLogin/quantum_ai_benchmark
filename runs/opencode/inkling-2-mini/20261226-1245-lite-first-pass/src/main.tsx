/**
 * Точка входа фронта. Монтирует App в #root; StrictMode включаем ради
 * двойной проверки эффектов в dev — поведение приложения от этого не меняется.
 * Токены тем и акцентов подключаются здесь, до монтирования App.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles/tokens.css';

const container = document.getElementById('root');
if (!container) throw new Error('корневой элемент #root отсутствует в index.html');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
