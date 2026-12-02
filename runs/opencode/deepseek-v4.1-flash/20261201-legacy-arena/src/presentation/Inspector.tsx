import { getZoneSlot, listInspectorRows } from '../application';

const zone = getZoneSlot('inspector');
const rows = listInspectorRows();

export default function Inspector() {
  return (
    <aside className="zone zone--inspector" aria-label={zone.title}>
      <h2 className="panel__title">{zone.title}</h2>
      <p className="panel__hint">{zone.hint}</p>
      <dl className="rows">
        {rows.map((row) => (
          <div className="rows__item" key={row.label}>
            <dt className="rows__label">{row.label}</dt>
            <dd className="rows__value">{row.value}</dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}
