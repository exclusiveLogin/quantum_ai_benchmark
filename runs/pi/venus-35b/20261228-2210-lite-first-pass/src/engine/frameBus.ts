/**
 * Единый rAF-цикл: все канвасы подписываются на один фрейм-баннер.
 * Порядок подписки = порядок колбэков; движок сцены подписан первым,
 * поэтому приборы в том же кадре видят уже обновлённую геометрию.
 */
type FrameCb = (dt: number) => void;

const subs = new Set<FrameCb>();
let raf = 0;
let last = 0;
let running = false;

function tick(t: number): void {
  const dt = Math.min(0.05, Math.max(0.001, (t - last) / 1000));
  last = t;
  for (const cb of subs) cb(dt);
  if (running) raf = requestAnimationFrame(tick);
}

/** Подписаться на кадры; возвращает функцию отписки. */
export function onFrame(cb: FrameCb): () => void {
  subs.add(cb);
  if (!running) {
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(tick);
  }
  return () => {
    subs.delete(cb);
    if (subs.size === 0) {
      running = false;
      cancelAnimationFrame(raf);
    }
  };
}
