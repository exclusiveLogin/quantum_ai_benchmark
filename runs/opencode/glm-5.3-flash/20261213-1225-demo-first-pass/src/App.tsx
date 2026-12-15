import { useEffect } from 'react';
import { inkDarkenFor, mixHex, srgbLuminance } from './lib/ink';
import { audioEngine } from './audio/engine';
import { appState, hexToRgbTriplet, resolveAccentHex } from './state/appState';
import { applySelectionFromPreset } from './state/selection';
import { useStore } from './state/useStore';
import { sceneBridge } from './state/sceneBridge';
import { loadSceneData, getSceneData } from './data/sceneData';
import { logFeed } from './state/logFeed';
import { Header } from './components/Header';
import { Inspector } from './components/Inspector';
import { SceneView } from './components/SceneView';
import { Telemetry } from './components/Telemetry';
import { Dock } from './components/Dock';

/**
 * Корень приложения: сетка 3×3 из пяти зон (шапка, инспектор, сцена,
 * телеметрия, док). Тема и акцент применяются к <html> одним движением —
 * компоненты о них не знают и правок разметки не требуют.
 */
export function App() {
  const state = useStore(appState);

  // Тема: атрибут на <html>, чернила автозатемняются по luminance фона
  // (окно 0.3–0.6, T9) — базу читаем из CSS-правил, инлайн перекрывает её;
  // сцена получает тему тем же движением (мост догоняет движок в mount).
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = state.theme;
    root.style.removeProperty('--ink');
    root.style.removeProperty('--ink-dim');
    const cs = getComputedStyle(root);
    const bgHex = cs.getPropertyValue('--bg').trim() || '#07090e';
    const t = inkDarkenFor(srgbLuminance(bgHex));
    root.style.setProperty(
      '--ink',
      mixHex(cs.getPropertyValue('--ink').trim() || '#c9d4e3', '#0d1520', t),
    );
    root.style.setProperty(
      '--ink-dim',
      mixHex(cs.getPropertyValue('--ink-dim').trim() || '#71828f', '#22303d', t),
    );
    sceneBridge.setTheme(state.theme);
  }, [state.theme]);

  // Звук (T9): мягкие клики наведения и нажатия на кнопках интерфейса.
  // Контекст Web Audio создаётся только внутри жеста кнопки «ЗВУК» — здесь
  // лишь диспетчеризация событий, движок молчит, пока звук выключен.
  useEffect(() => {
    let lastHover = 0;
    const over = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.('button')) return;
      const now = performance.now();
      if (now - lastHover < 80) return;
      lastHover = now;
      audioEngine.hover();
    };
    const press = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.('button')) audioEngine.click();
    };
    document.addEventListener('pointerover', over);
    document.addEventListener('mousedown', press);
    return () => {
      document.removeEventListener('pointerover', over);
      document.removeEventListener('mousedown', press);
    };
  }, []);

  // Ленивая загрузка данных сцены: статус в стор, палитра акцентов — в шапку.
  useEffect(() => {
    let cancelled = false;
    appState.set({ dataStatus: 'loading' });
    loadSceneData()
      .then((data) => {
        if (cancelled) return;
        const options = data.accents.items
          .filter((a) => a.id !== 'auto')
          .map((a) => ({ id: a.id, label: a.label, hex: a.hex }));
        // Стартовое состояние — первый пресет-эталон (Neuronal Calm):
        // параметры дока и активная кнопка приходят из данных.
        const first = data.presets.items[0];
        appState.set({
          dataStatus: 'ready',
          accentOptions: options,
          sceneParams: {
            speed: first.speed,
            linkDensity: first.linkDensity,
            pulseHz: first.pulseHz,
            particleCount: data.core.particleCount.default,
          },
          activePresetId: first.id,
          // Стартовая топология — default из данных (сфера), движок уже на ней.
          activeTopologyId: data.topologies.default,
        });
        // Выбор узлов первого пресета (арбитр ACCEPTANCE: Calm 2 / Storm 6);
        // мост запомнит его и догонит движок, когда тот смонтируется.
        applySelectionFromPreset(first.activeNodes);
        logFeed.start(); // терминал оживает вместе с данными сцены
      })
      .catch(() => {
        if (!cancelled) appState.set({ dataStatus: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const accentHex = resolveAccentHex(state);
  // Фокус узла (T8): акцент сцены перекрашивается под цвет узла; хром
  // остаётся на resolved-акценте (пресет или ручной выбор из выпадашки).
  const focusHue = state.focusNodeId
    ? getSceneData()?.nodes.items.find((n) => n.id === state.focusNodeId)?.hue ?? null
    : null;
  const sceneAccentHex = focusHue ?? accentHex;
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--accent', accentHex);
    root.style.setProperty('--accent-rgb', hexToRgbTriplet(accentHex));
    // Акцент живёт и в сцене: свечение ядра, кольцо курсора, волны.
    sceneBridge.setAccent(sceneAccentHex);
  }, [accentHex, sceneAccentHex]);

  // Пульсы движка → пульсовые строки лога: слайдер «Частота импульсов»
  // учащает и всплески в терминале (осциллограф питается тем же источником).
  useEffect(() => sceneBridge.onPulse(() => logFeed.pulse()), []);

  return (
    <div className="app-grid">
      <Header />
      <Inspector />
      <SceneView />
      <Telemetry />
      <Dock />
    </div>
  );
}
