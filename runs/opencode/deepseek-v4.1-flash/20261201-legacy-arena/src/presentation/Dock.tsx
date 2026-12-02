import { getZoneSlot, listDockSteps } from '../application';

const zone = getZoneSlot('dock');
const steps = listDockSteps();

export default function Dock() {
  return (
    <footer className="zone zone--dock" aria-label={zone.title}>
      <span className="dock__label">{zone.title}</span>
      <ul className="dock__steps">
        {steps.map((step) => (
          <li className="dock__step" key={step.code}>
            <span className="dock__code">{step.code}</span>
            <span className="dock__title">{step.title}</span>
          </li>
        ))}
      </ul>
    </footer>
  );
}
