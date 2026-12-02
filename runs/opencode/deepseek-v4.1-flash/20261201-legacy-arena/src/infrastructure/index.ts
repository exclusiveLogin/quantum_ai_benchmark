/**
 * Слой инфраструктуры.
 *
 * Единственная задача каркасной стадии — прочитать параметры среды исполнения
 * и отдать их представлению в виде простых пар «подпись — значение».
 */

export interface RuntimeReading {
  readonly label: string;
  readonly value: string;
}

function formatViewport(width: number, height: number): string {
  return `${width} × ${height} px`;
}

function formatDensity(ratio: number): string {
  return `${ratio.toFixed(2)}x`;
}

function readOutsideBrowser(): readonly RuntimeReading[] {
  return [
    { label: 'Среда', value: 'вне браузера' },
    { label: 'Окно', value: '—' },
    { label: 'Плотность', value: '—' },
    { label: 'Платформа', value: '—' },
    { label: 'Язык', value: '—' },
  ];
}

export function readRuntime(): readonly RuntimeReading[] {
  if (typeof window === 'undefined' || typeof window.navigator === 'undefined') {
    return readOutsideBrowser();
  }

  const { navigator: nav } = window;

  return [
    { label: 'Среда', value: 'браузер' },
    { label: 'Окно', value: formatViewport(window.innerWidth, window.innerHeight) },
    { label: 'Плотность', value: formatDensity(window.devicePixelRatio) },
    { label: 'Платформа', value: nav.platform === '' ? 'не определена' : nav.platform },
    { label: 'Язык', value: nav.language === '' ? 'не определён' : nav.language },
  ];
}
