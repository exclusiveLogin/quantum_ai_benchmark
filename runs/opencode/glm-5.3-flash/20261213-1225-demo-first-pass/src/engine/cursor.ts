/**
 * Взаимодействие курсора с частицами в экранных пикселях: отталкивание с
 * монотонным затуханием по радиусу влияния, мягкая пружина возврата и ударные
 * волны от клика. Смещения живут в экранном пространстве поверх проекции —
 * вращение сцены продолжается под деформацией, а частицы возвращаются на место.
 */

export interface PointerState {
  x: number;
  y: number;
  inside: boolean;
}

/** Ударная волна: точка клика и возраст в секундах. */
export interface Wave {
  x: number;
  y: number;
  age: number;
}

/** Параметры курсора из CLICK-MAP: радиус влияния, сила, пружина возврата. */
export const CURSOR = {
  radiusPx: 160,
  force: 5200,
  spring: 3.4,
  damping: 2.6,
} as const;

/** Волна живёт около секунды, фронт расходится и затухает к краю жизни. */
export const WAVE = {
  lifeSec: 1.0,
  speedPxPerSec: 520,
  bandPx: 48,
  pushForce: 2600,
} as const;

/**
 * Подключает трекер указателя к холсту. pointerdown отдаётся наружу колбэком —
 * движок на нём рождает волну.
 */
export function attachPointer(
  canvas: HTMLCanvasElement,
  onDown: (x: number, y: number) => void,
): { state: PointerState; dispose(): void } {
  const state: PointerState = { x: 0, y: 0, inside: false };
  const rect = () => canvas.getBoundingClientRect();

  const onMove = (e: PointerEvent) => {
    const r = rect();
    state.x = e.clientX - r.left;
    state.y = e.clientY - r.top;
    state.inside = true;
  };
  const onLeave = () => {
    state.inside = false;
  };
  const down = (e: PointerEvent) => {
    const r = rect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    state.x = x;
    state.y = y;
    onDown(x, y);
  };

  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('pointerdown', down);

  return {
    state,
    dispose() {
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointerdown', down);
    },
  };
}

/**
 * Шаг интеграции экранных смещений: пружина тянет к нулю, курсор толкает от
 * себя по закону (1-d/R)²·F (монотонно затухает к границе радиуса), волны
 * выталкивают частицы из кольца фронта. Смещение и скорость хранятся попарно.
 *
 * @param sxBase экранные X базовых проекций без смещений
 * @param syBase экранные Y базовых проекций без смещений
 */
export function stepScreenOffsets(
  ox: Float32Array,
  oy: Float32Array,
  vx: Float32Array,
  vy: Float32Array,
  sxBase: Float32Array,
  syBase: Float32Array,
  pointer: PointerState,
  waves: Wave[],
  dt: number,
): void {
  const count = ox.length;
  for (let i = 0; i < count; i++) {
    let ax = -CURSOR.spring * ox[i] - CURSOR.damping * vx[i];
    let ay = -CURSOR.spring * oy[i] - CURSOR.damping * vy[i];

    if (pointer.inside) {
      const dx = sxBase[i] + ox[i] - pointer.x;
      const dy = syBase[i] + oy[i] - pointer.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      if (d < CURSOR.radiusPx) {
        // Монотонный закон ТЗ: |a| = (1-d/R)²·F — сила максимальна под
        // курсором и плавно ноль на краю радиуса. F в px/с², без делений.
        const falloff = 1 - d / CURSOR.radiusPx;
        const magnitude = CURSOR.force * falloff * falloff;
        ax += (dx / d) * magnitude;
        ay += (dy / d) * magnitude;
      }
    }

    for (const wave of waves) {
      const dx = sxBase[i] + ox[i] - wave.x;
      const dy = syBase[i] + oy[i] - wave.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      const front = wave.age * WAVE.speedPxPerSec;
      const band = Math.abs(d - front);
      if (band < WAVE.bandPx) {
        // Внутри кольца фронта: чем ближе к центру жизни волны, тем сильнее толчок.
        const fade = 1 - wave.age / WAVE.lifeSec;
        const edge = 1 - band / WAVE.bandPx;
        const magnitude = WAVE.pushForce * fade * fade * edge;
        ax += (dx / d) * magnitude;
        ay += (dy / d) * magnitude;
      }
    }

    vx[i] += ax * dt;
    vy[i] += ay * dt;
    ox[i] += vx[i] * dt;
    oy[i] += vy[i] * dt;
  }
}

/** Волны стареют; умершие снимаются с учёта. */
export function ageWaves(waves: Wave[], dt: number): void {
  for (let i = waves.length - 1; i >= 0; i--) {
    waves[i].age += dt;
    if (waves[i].age >= WAVE.lifeSec) waves.splice(i, 1);
  }
}
