import { useEffect, useRef, useCallback } from 'react';

interface SceneData {
  nodes: Array<{ id: string; name: string; voltage: number; load: number; hue: number }>;
  scene: { particleCount: { default: number }; cursorRadiusPx?: number; cursorForce?: number; springK?: number };
}

interface SceneParams {
  speed: number; linkDensity: number; pulseHz: number; particleCount: number;
  activeTopology: string; activePresetId: string; accentHex: string; theme: 'dark' | 'light';
}

interface SceneCanvasProps { data: SceneData; selectedNodes: Set<string>; sceneParams: SceneParams }

/** Сцена Canvas 2D — частицы по топологии, связи с градиентом прозрачности и мерцанием. */
export default function SceneCanvas({ data, selectedNodes, sceneParams }: SceneCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // ── Топологии частиц (14 штук по MATH.md §6; базовые 4 для lite) ──
  const buildTopology = useCallback((n: number, topology: string): Array<[number, number, number]> => {
    switch (topology) {
      case 'sphere': return fibonacciSphere(n);
      case 'torus':   return torusPoints(n);
      case 'disc':    return discSpiral(n);
      case 'helix':   return doubleHelix(n);
      default:        return fibonacciSphere(n); // база — всегда сфера для неизвестных топологий lite
    }
  }, []);

  const fibonacciSphere = (n: number): Array<[number, number, number]> => {
    const pts: Array<[number, number, number]> = [];
    const phi = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
      const y = 1 - (i / (n - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      pts.push([Math.cos(phi * i) * r, y, Math.sin(phi * i) * r]);
    }
    return pts;
  };

  /** Тор в плоскости XZ (иначе схлопывается в ленту при вращении вокруг Y). */
  const torusPoints = (n: number): Array<[number, number, number]> => {
    const R = 0.6, r = 0.25;
    const pts: Array<[number, number, number]> = [];
    for (let i = 0; i < n; i++) {
      const t1 = (i / n) * Math.PI * 2;
      const t2 = ((i / n) * 37.0) % (Math.PI * 2); // золотое сечение для распределения
      pts.push([(R + r * Math.cos(t1)) * Math.cos(t2), r * Math.sin(t1), (R + r * Math.cos(t1)) * Math.sin(t2)]);
    }
    return pts;
  };

  /** Плоский диск в XZ, частицы по спирали-заполнению. */
  const discSpiral = (n: number): Array<[number, number, number]> => {
    const pts: Array<[number, number, number]> = [];
    for (let i = 0; i < n; i++) {
      const f = i / n;
      const r = Math.sqrt(f); // равномерное заполнение круга
      const a = f * Math.PI * 2 * 5.3; // золотое сечение спирали
      pts.push([Math.cos(a) * r, 0, Math.sin(a) * r]);
    }
    return pts;
  };

  /** Двойная спираль: две нити со смещением 180°. */
  const doubleHelix = (n: number): Array<[number, number, number]> => {
    const pts: Array<[number, number, number]> = [];
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 6; // 3 витка на нить
      const strand = i % 2 === 0 ? 1 : -1; // смещение 180°
      pts.push([Math.cos(t) * 0.5, Math.sin(t) * strand * 0.1, t / (Math.PI * 3)]);
    }
    return pts;
  };

  /** Кластер узла — НЕПРЕРЫВНЫЙ блок индексов: k = floor(i·N/count). */
  const nodeOfParticle = useCallback((i: number, particleCount: number): number => {
    return Math.floor(i * data.nodes.length / particleCount);
  }, [data.nodes.length]);

  // ── Рендеринг сцены на Canvas 2D (без WebGL/Three.js) ──
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Размеры канваса под DPR.
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width  = canvas.offsetWidth  * dpr;
      canvas.height = canvas.offsetHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const particleCount = sceneParams.particleCount || data.scene.particleCount.default || 150;
    const topologyId = sceneParams.activeTopology || 'sphere'; // базовая топология (Neuronal Calm)
    const points = buildTopology(particleCount, topologyId);

    // Фазы мерцания связей — сеть «дышит».
    const linkPhases: number[] = [];
    for (let i = 0; i < particleCount * 3; i++) linkPhases.push(Math.random() * Math.PI * 2);

    let angleX = 0, angleY = 0; // вращение X/Y + перспектива
    let time = 0;
    const cursorPos: { x: number; y: number } = { x: -999, y: -999 };
    const waves: Array<{ x: number; y: number; age: number }> = [];

    /** Перспективный проектор (x,y,z) → экран. */
    const project = ([x, y, z]: [number, number, number], camZ: number, fov: number): [number, number] => {
      const s = fov / (camZ + z); return [x * s, y * s];
    };

    /** Расстояние в мире между двумя частицами. */
    const dist3 = (a: [number, number, number], b: [number, number, number]): number => {
      return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    };

    // Смещения частиц отклоняются от исходной позиции (пружина возврата).
    const offsets = points.map(() => ({ x: 0, y: 0 }));

    let frameId: number;

    const render = () => {
      time += 1 / 60;
      // Непрерывное вращение вокруг вертикали + управляемый наклон.
      angleY += 0.003 * sceneParams.speed;

      const camZ = 4;
      const fov = canvas.offsetWidth / 2;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save(); ctx.translate(canvas.offsetWidth / 2, canvas.offsetHeight / 2);

      // Координаты курсора в сцене.
      const cx = (cursorPos.x - canvas.offsetWidth / 2) * 0.3;
      const cy = (cursorPos.y - canvas.offsetHeight / 2) * 0.3;
      const R = data.scene.cursorRadiusPx || 160;

      // Сортировка по Z для корректного рисования спереди-сзади.
      const ordered = points.map((p, i) => ({ p, i })).sort((a, b) => a.p[2] - b.p[2]);

      for (const { p: pt, i } of ordered) {
        // Поворот X/Y + перспектива.
        const rotatedY: [number, number, number] = [
          Math.cos(angleY) * pt[0] - Math.sin(angleY) * pt[2], pt[1],
          Math.sin(angleY) * pt[0] + Math.cos(angleY) * pt[2]
        ];

        // Сила курсора: (1-d/R)^2 * F/d, затухает до 0 на границе радиуса.
        const dx = rotatedY[0] - cx;
        const dy = rotatedY[1] - cy;
        const d = Math.hypot(dx, dy);

        let fx = 0, fy = 0;
        if (d < R && d > 0.1) {
          const strength = ((1 - d / R) ** 2) * (data.scene.cursorForce || 5200) / d;
          fx += dx * strength; fy += dy * strength;
        }

        // Пружина возврата: сдвинутые частицы мягко возвращаются.
        const k = data.scene.springK || 3.4;
        offsets[i].x = offsets[i].x * 0.85 - fx * 0.001 + offsets[i].x * k * 0.02;
        offsets[i].y = offsets[i].y * 0.85 - fy * 0.001 + offsets[i].y * k * 0.02;

        const screen = project(rotatedY, camZ, fov);
        // Глубина: дальше — слабее и меньше (монотонно по глубине).
        const depthFactor = Math.max(0, 1 - (camZ + rotatedY[2]) / (camZ + 1.5));
        const size = Math.max(0.6, 1.8 * depthFactor);

        // Цвет частицы — по узлу (hue из данных). НЕ акцент!
        const nodeIdx = nodeOfParticle(i, particleCount);
        const hue = data.nodes[nodeIdx]?.hue ?? 200;
        const selectedId = `NX-${String(nodeIdx + 1).padStart(2, '0')}`;

        ctx.fillStyle = `hsl(${hue}, ${selectedNodes.has(selectedId) ? 95 : 70}%, ${45 + depthFactor * 30}%)`;

        if (selectedNodes.size > 0 && selectedNodes.has(selectedId)) {
          // Свечение только у выбранных — без контуров!
          ctx.shadowBlur = 8; ctx.shadowColor = `hsl(${hue},95%,75%)`;
        } else if (selectedNodes.size > 0) {
          // Прочие гаснут до ~35–40%.
          ctx.globalAlpha = Math.max(ctx.globalAlpha * 0.3, 0);
        }

        const oy = offsets[i];
        if (depthFactor > 0) {
          ctx.beginPath();
          ctx.arc(screen[0] + oy.x, screen[1] + oy.y, size / 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.shadowBlur = 0; ctx.globalAlpha = 1;

      // ── Связи: градиентная прозрачность + мерцание ──
      const cutoff = sceneParams.linkDensity * 0.84 || data.scene.particleCount.default ? 0.55 : 0.55; // плотность из слайдера → дистанция связи
      let linkIdx = 0;
      ctx.globalCompositeOperation = 'lighter';

      for (let i = 0; i < points.length; i++) {
        const pi = points[i];
        // Оптимизация: пропускаем частицы далеко от центра.
        if (dist3(pi, [cx, cy, 0]) > R * 2) continue;

        for (let j = i + 1; j < Math.min(i + 6, points.length); j++) {
          const d3 = dist3(pi, points[j]);
          // linkDensity управляет порогом: выше плотность → дальше связи.
          const densityCutoff = sceneParams.linkDensity * 0.84;
          if (d3 >= densityCutoff) continue; // только между близкими (≤5 связей на частицу)

          // Градиент: ярко у концевых точек, почти прозрачна в середине.
          const si = project(pi as [number, number, number], camZ, fov);
          const sj = project(points[j] as [number, number, number], camZ, fov);
          const piNodeIdx = nodeOfParticle(i, particleCount);
          const linkHue = data.nodes[piNodeIdx]?.hue ?? 200;

          // Мерцание: у каждой связи своя медленная фаза (сеть «дышит»).
          const alpha = 0.35 * (1 - d3 / densityCutoff) + Math.sin(time * sceneParams.pulseHz + linkPhases[linkIdx]) * 0.04;

          const grad = ctx.createLinearGradient(si[0], si[1], sj[0], sj[1]);
          grad.addColorStop(0,   `hsla(${linkHue},85%,75%,${Math.max(alpha, 0)})`);
          grad.addColorStop(0.5, `hsla(${linkHue},85%,75%,${alpha * 0.15})`); // почти прозрачна в середине
          grad.addColorStop(1,   `hsla(${linkHue},85%,75%,${Math.max(alpha, 0)})`);

          ctx.strokeStyle = grad; ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(si[0], si[1]);
          ctx.lineTo(sj[0], sj[1]);
          ctx.stroke();

          linkIdx++;
        }
      }

      // ── Ударная волна по клику — кольцо расходится (~секунда жизни) ──
      for (let k = waves.length - 1; k >= 0; k--) {
        const w = waves[k];
        w.age += 1 / 60;
        if (w.age > 1.2) { waves.splice(k, 1); continue; } // ~секунда жизни

        const radius = w.age * 280 * (1 - w.age / 1.5);
        ctx.strokeStyle = `hsla(196,90%,80%${w.age < 0.3 ? `, ${(1 - w.age / 0.3) * 0.4}` : ''})`;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 6]); // пунктир для волны
        ctx.beginPath();
        ctx.arc(w.x - canvas.offsetWidth / 2, w.y - canvas.offsetHeight / 2, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      frameId = requestAnimationFrame(render);
    };

    render();
    return () => { window.removeEventListener('resize', resize); cancelAnimationFrame(frameId); };
  }, [data, selectedNodes, sceneParams, buildTopology, nodeOfParticle]);

  // ── Обработчики курсора и клика ──
  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    cursorPos.x = e.clientX - rect.left;
    cursorPos.y = e.clientY - rect.top;
  };

  const handleClick = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // Ударная волна — кольцо расходится от точки клика (~секунда жизни).
    waves.push({ x: e.clientX, y: e.clientY, age: 0 });
  };

  return (
    <main className="qnc-scene" onPointerMove={handlePointerMove} onClick={handleClick}>
      <canvas ref={canvasRef} className="qnc-canvas-2d" />
    </main>
  );
}