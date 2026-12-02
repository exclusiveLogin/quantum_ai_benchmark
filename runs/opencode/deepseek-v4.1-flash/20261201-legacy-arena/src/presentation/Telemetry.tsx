import { getZoneSlot } from '../application';
import { readRuntime } from '../infrastructure';

const zone = getZoneSlot('telemetry');
const readings = readRuntime();

export default function Telemetry() {
  return (
    <section className="zone zone--telemetry" aria-label={zone.title}>
      <h2 className="panel__title">{zone.title}</h2>
      <p className="panel__hint">{zone.hint}</p>
      <ul className="readings">
        {readings.map((reading) => (
          <li className="readings__item" key={reading.label}>
            <span className="readings__label">{reading.label}</span>
            <span className="readings__value">{reading.value}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
