import { useScene } from '../state/SceneContext';
import { SimulationCanvas } from './SimulationCanvas';

/**
 * Сцена • CANVAS 2D. Единственный view-слой, говорящий с движком напрямую:
 * рендерит канвас, гонит репульсию курсора (pointer move) и ударную волну
 * (клик), показывает живой readout вращения/связей/пульса/выбора.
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
    addLog('CORE', 'PULSE', 'Shockwave triggered');
  };

  return (
    <section className="scene-zone">
      <div className="zone-head">СЦЕНА • CANVAS 2D</div>
      <div className="scene-canvas-box">
        <SimulationCanvas
          ref={canvasRef}
          width={600}
          height={450}
          onClick={handleClick}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
        />
      </div>
      <div className="scene-info">
        <span className="info-item">Rotation: {rotationSpeed.toFixed(2)}x</span>
        <span className="info-item">Links: {(linkDensity * 100).toFixed(0)}%</span>
        <span className="info-item">Pulse: {pulseHz.toFixed(1)} Hz</span>
        <span className="info-item">Selected: {nodeSelection.length} nodes</span>
        <span className="info-item">Topology: {topology}</span>
      </div>
    </section>
  );
};
