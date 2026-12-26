import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

/**
 * Точка входа: монтируем корневой компонент приложения.
 * Всё состояние (выбор узлов, акцент, топология) — на верхнем уровне App и
 * прокидывается в движок сцены без его пересоздания.
 */
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
