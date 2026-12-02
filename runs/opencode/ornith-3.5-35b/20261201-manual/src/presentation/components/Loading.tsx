export function Loading() {
  return (
    <div className="loading-screen">
      <div className="loading-brand">
        <span className="header-dot" />
        <h1 className="header-title">QUANTUM NEURAL CORE</h1>
        <p className="header-sub">загрузка нейро-ядра…</p>
      </div>
      <div className="skeleton-stack">
        <div className="skeleton skeleton-header" />
        <div className="skeleton skeleton-inspector" />
        <div className="skeleton skeleton-canvas" />
        <div className="skeleton skeleton-telemetry" />
        <div className="skeleton skeleton-dock" />
      </div>
    </div>
  );
}
