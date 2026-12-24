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

  // Pointer repulsion: canvas-pixel coords feed the engine 1:1, so the reticle
  // sits under the pointer and the push lands around it.
  const handlePointerMove = (x: number, y: number) => {
    engine.current?.setCursor(x, y, true);
  };
  const handlePointerLeave = () => {
    engine.current?.setCursor(0, 0, false);
  };
  const handleClick = (x: number, y: number) => {
    engine.current?.triggerWave(x, y);
    addLog('CORE', 'INFO', 'Shockwave triggered', 200);
  };

  return (
    <section className="scene-zone">
      <SimulationCanvas
        ref={canvasRef}
        width={600}
        height={450}
        onClick={handleClick}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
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
