/**
 * Обвязка канвы для приборов: DPR, ResizeObserver и цикл отрисовки.
 *
 * Почему хук: у шести канв (сцена, осциллограф, эквалайзер, локус, нагрузка, спектр) одна и
 * та же возня с масштабом устройства и размером. Дублировать её — гарантированные расхождения
 * в резкости и масштабе между приборами.
 */

import { useEffect, useRef, type RefObject } from 'react';

/**
 * Монтирует канву в цикл requestAnimationFrame с корректным DPR.
 * @param draw функция отрисовки кадра: контекст, ширина и высота в CSS-пикселях
 * @returns ref на canvas
 */
export function useCanvas(
  draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
): RefObject<HTMLCanvasElement> {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 1;
    let height = 1;
    let frame = 0;

    const resize = (): void => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    const loop = (): void => {
      drawRef.current(ctx, width, height);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  return canvasRef;
}
