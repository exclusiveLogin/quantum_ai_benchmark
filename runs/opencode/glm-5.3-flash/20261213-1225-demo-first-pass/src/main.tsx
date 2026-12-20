import { createRoot } from 'react-dom/client';
import { App } from './App';
import { appState } from './state/appState';
import { audioEngine } from './audio/engine';
import './theme.css';

createRoot(document.getElementById('root')!).render(<App />);

// Хук для проб приёмки: снимок состояния приложения и звук читается со страницы.
if (typeof window !== 'undefined') {
  (window as unknown as { __appState?: typeof appState; __audio?: typeof audioEngine }).__appState =
    appState;
  (window as unknown as { __audio?: typeof audioEngine }).__audio = audioEngine;
}
