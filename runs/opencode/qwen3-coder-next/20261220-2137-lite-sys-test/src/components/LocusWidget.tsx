import { useRef, useEffect } from 'react';
import { useSimulation } from '../hooks/useSimulation';

export const LocusWidget = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { nodeSelection } = useSimulation();
  const animationRef = useRef<number>();

  useEffect(() => {
    if (!canvasRef.current) return;
    
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const centerX = canvas.width / 2;
    const centerY = canvas.height / 2;
    const maxRadius = Math.min(canvas.width, canvas.height) / 2 - 20;
    const nodesCount = 8;
    const angleStep = (Math.PI * 2) / nodesCount;

    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Draw grid
      ctx.strokeStyle = '#666';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      for (let r = 20; r < maxRadius; r += 20) {
        ctx.arc(centerX, centerY, r, 0, Math.PI * 2);
      }
      ctx.stroke();

      // Draw nodes with animation
      for (let i = 0; i < nodesCount; i++) {
        const isSelected = nodeSelection.includes(i);
        const hue = 180 + i * 20;
        const angle = i * angleStep;
        const time = Date.now() / 1000;
        const radius = 30 + Math.sin(time + i * 0.5) * 20;
        const x = centerX + Math.cos(angle) * radius;
        const y = centerY + Math.sin(angle) * radius;

        ctx.beginPath();
        ctx.arc(x, y, isSelected ? 6 : 4, 0, Math.PI * 2);
        ctx.fillStyle = `hsla(${hue}, 100%, 60%, 1)`;
        ctx.fill();

        // Draw energy ellipse
        ctx.beginPath();
        ctx.ellipse(
          x,
          y,
          isSelected ? 15 : 10,
          isSelected ? 10 : 7,
          angle + Math.PI / 4,
          0,
          Math.PI * 2
        );
        ctx.strokeStyle = `hsla(${hue}, 100%, 60%, ${isSelected ? 0.6 : 0.3})`;
        ctx.lineWidth = isSelected ? 1.5 : 1;
        ctx.stroke();
      }

      // Draw locus curve
      ctx.beginPath();
      for (let i = 0; i < nodesCount; i++) {
        const angle = i * angleStep;
        const time = Date.now() / 1000;
        const radius = 35 + Math.sin(time + i * 0.3) * 15;
        const x = centerX + Math.cos(angle) * radius;
        const y = centerY + Math.sin(angle) * radius;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 0.5;
      ctx.stroke();
    };

    draw();
    const id = requestAnimationFrame(function anim() {
      draw();
      animationRef.current = requestAnimationFrame(anim);
    });

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, [nodeSelection]);

  return (
    <canvas
      ref={canvasRef}
      width={200}
      height={150}
      className="locus"
    />
  );
};
