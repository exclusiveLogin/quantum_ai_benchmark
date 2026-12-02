import CanvasStage from './presentation/CanvasStage';
import Dock from './presentation/Dock';
import Header from './presentation/Header';
import Inspector from './presentation/Inspector';
import Telemetry from './presentation/Telemetry';

/**
 * Каркасная оболочка: пять зон встают прямыми детьми #root,
 * который раскладывает их сеткой 3×3 (см. styles.css).
 */
export default function App() {
  return (
    <>
      <Header />
      <Inspector />
      <CanvasStage />
      <Telemetry />
      <Dock />
    </>
  );
}
