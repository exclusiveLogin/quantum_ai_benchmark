import type { Catalog } from '../domain/types';

/**
 * Ленивая загрузка снимка lite. Один файл в корне прогона, путь литеральный —
 * Vite вшивает его в сборку. Нарезка в src/data/ собирается в этот файл перед сборкой.
 */
export async function loadCatalog(): Promise<Catalog> {
  const snap = await import('../../data.json');
  return snap.default;
}
