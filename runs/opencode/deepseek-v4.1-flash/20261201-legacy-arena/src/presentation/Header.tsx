import { getZoneSlot, STAGE_SUMMARY } from '../application';
import { CORE_NAME, CORE_VERSION } from '../domain';

const zone = getZoneSlot('header');

const stageLabel = `стадия ${STAGE_SUMMARY.code} · ${STAGE_SUMMARY.title}`;

export default function Header() {
  return (
    <header className="zone zone--header" aria-label={zone.title}>
      <div className="brand">
        <span className="brand__eyebrow">{zone.hint}</span>
        <h1 className="brand__title">{CORE_NAME}</h1>
      </div>
      <div className="badges">
        <span className="badge">версия {CORE_VERSION}</span>
        <span className="badge">{stageLabel}</span>
      </div>
    </header>
  );
}
