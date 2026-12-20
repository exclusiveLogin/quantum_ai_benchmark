import { useRef, useEffect } from 'react';
import { useSimulation } from '../hooks/useSimulation';

export const EqualizerWidget = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { nodeSelection, particleCount } = useSimulation();
  const animationRef = useRef<number>();

  useEffect(() => {
    if (!canvasRef.current) return;
    
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const nodesCount = 8;
    const barsPerNode = 6;
    const totalBars = nodesCount * barsPerNode;
    const barWidth = canvas.width / totalBars;
    const barGap = 2;

    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      for (let i = 0; i < totalBars; i++) {
        const nodeIndex = Math.floor(i / barsPerNode);
        const barInNode = i % barsPerNode;
        const isSelected = nodeSelection.includes(nodeIndex);

        const hue = 180 + nodeIndex * 20;
        const alpha = isSelected ? 1 : 0.3;
        const value = 0.4 + 0.3 * Math.sin(Date.now() / 200 + i * 0.1);

        ctx.fillStyle = `hsla(${hue}, 100%, ${value * 50}%, ${alpha})`;
        ctx.fillRect(
          i * barWidth + barGap,
          canvas.height - canvas.height * value,
          barWidth - barGap * 2,
          canvas.height * value
        );
      }
      animationRef.current = requestAnimationFrame(draw);
    };

    draw();

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, [nodeSelection, particleCount]);

  return (
    <canvas
      ref={canvasRef}
      width={200}
      height={150}
      className="equalizer"
    />
  );
};
