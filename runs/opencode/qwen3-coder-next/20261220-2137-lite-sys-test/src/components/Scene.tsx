import { useScene } from '../state/SceneContext';
import { SimulationCanvas } from './SimulationCanvas';

/**
 * The scene zone: the 3D particle cloud plus its readout. This is the one view
 * layer that talks to the engine directly — it renders the canvas, drives the
 * cursor repulsion (pointer move) and the click shockwave, and shows the live
 * rotation / link / pulse / selection readout.
 */
export const Scene = () => {
  const {
    canvasRef,
    engine,
    topology,
    rotationSpeed,
    linkDensity,
    pulseHz,
    nodeSelection,
    addLog,
  } = useScene();

  // Pointer repulsion: map DOM pointer to world coords, feed the engine.
  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const el = engine.current;
    if (!el) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const y = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    el.setCursor(x, y, 0.34);
  };
  const handlePointerLeave = () => {
    engine.current?.setCursor(0, 0, 1000);
  };
  const handleClick = (nx: number, ny: number) => {
    // Expand [-1,1] to the particle extent and fire the shockwave.
    engine.current?.triggerWave(nx * 1.4, ny * 1.4);
    addLog('CORE', 'INFO', 'Shockwave triggered', 200);
  };

  return (
    <section
      className="scene-zone"
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <SimulationCanvas
        ref={canvasRef}
        width={600}
        height={450}
        onClick={handleClick}
      />
      <div className="scene-info">
        <div className="info-item">Rotation: {rotationSpeed.toFixed(2)}x</div>
        <div className="info-item">Links: {(linkDensity * 100).toFixed(0)}%</div>
        <div className="info-item">Pulse: {pulseHz.toFixed(1)} Hz</div>
        <div className="info-item">Selected: {nodeSelection.length} nodes</div>
        <div className="info-item">Topology: {topology}</div>
      </div>
    </section>
  );
};
