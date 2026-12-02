import { getZoneSlot } from '../application';

const zone = getZoneSlot('canvas');

export default function CanvasStage() {
  return (
    <main className="zone zone--canvas" aria-label={zone.title}>
      <div className="stage">
        <canvas
          className="stage__surface"
          width={960}
          height={540}
          aria-label="Полотно сцены ядра"
        />
      </div>
      <p className="panel__hint">{zone.hint}</p>
    </main>
  );
}
