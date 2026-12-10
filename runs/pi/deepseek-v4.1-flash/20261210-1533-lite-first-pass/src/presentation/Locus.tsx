/**
 * ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ: математическая модель облака частиц.
 *
 * Канон требует не «красивых точек», а моментов облака последнего кадра: центроид, σ, ковариация,
 * эллипс 1σ с наклоном главной оси и энергия узла (нагрузка × напряжение × частицы). Масштаб
 * единый по обеим осям — иначе шар превратился бы в эллипс и модель перестала быть честной.
 */

import type { NodeDatum, Theme } from '../types';
import type { SceneEngine } from '../domain/engine';
import { accentColor, chrome, nodeColor } from './paint';
import { useCanvas } from './useCanvas';

interface LocusProps {
  engine: SceneEngine;
  nodes: NodeDatum[];
  theme: Theme;
  accentHex: string;
}

/**
 * Прибор распределения (локус).
 */
export function Locus({ engine, nodes, theme, accentHex }: LocusProps): JSX.Element {
  const canvasRef = useCanvas((ctx, width, height) => {
    const paint = chrome(theme);
    const frame = engine.frame;
    ctx.clearRect(0, 0, width, height);

    const cx = width / 2;
    const cy = height / 2;
    // Единый масштаб по обеим осям (форма не искажается), но подобранный под кадр: облако
    // занимает прибор, а не ютится точкой в центре.
    let extent = 0.001;
    for (const cluster of frame.clusters) {
      extent = Math.max(
        extent,
        Math.abs(cluster.centroid.x) + cluster.major,
        Math.abs(cluster.centroid.y) + cluster.major,
      );
    }
    const scale = Math.min(width, height) * 0.44 / extent;
    const maxEnergy = Math.max(1, ...frame.clusters.map((cluster) => cluster.energy));

    ctx.strokeStyle = paint.grid;
    ctx.lineWidth = 1;
    for (const level of [-0.33, 0, 0.33]) {
      const gx = cx + level * width * 0.5;
      const gy = cy + level * height * 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
      ctx.stroke();
    }

    // Локус-кривая по центроидам в порядке узлов.
    ctx.strokeStyle = accentColor(accentHex, theme, 0.25).css;
    ctx.lineWidth = 1;
    ctx.beginPath();
    frame.clusters.forEach((cluster, index) => {
      const x = cx + cluster.centroid.x * scale;
      const y = cy + cluster.centroid.y * scale;
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    for (const cluster of frame.clusters) {
      const datum = nodes[cluster.nodeIndex];
      const selected = frame.selected[cluster.nodeIndex] === true;
      const x = cx + cluster.centroid.x * scale;
      const y = cy + cluster.centroid.y * scale;
      const major = Math.max(2, cluster.major * scale);
      const minor = Math.max(1, cluster.minor * scale);
      const radius = 2 + Math.sqrt(Math.max(0, cluster.energy) / maxEnergy) * 11;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(cluster.angle);
      ctx.strokeStyle = nodeColor(datum ? datum.hue : 200, theme, selected ? 0.95 : 0.45, selected);
      ctx.lineWidth = selected ? 1.6 : 1;
      ctx.beginPath();
      ctx.ellipse(0, 0, major, minor, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      if (selected) {
        ctx.shadowColor = nodeColor(datum ? datum.hue : 200, theme, 0.7, true);
        ctx.shadowBlur = theme === 'light' ? 0 : 14;
      }
      ctx.fillStyle = nodeColor(datum ? datum.hue : 200, theme, selected ? 1 : 0.8, true);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  });

  return (
    <div className="widget widget--sensor" data-testid="locus">
      <div className="zone__title zone__title--sub">
        <span>ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ</span>
        <span className="zone__divider">•</span>
        <span className="zone__term">LOCUS</span>
      </div>
      <canvas ref={canvasRef} className="widget__canvas" />
      <div className="widget__caption">
        {nodes.length} NODES · LOCUS · ΣE{' '}
        {nodes.reduce((sum, node) => sum + node.load * node.voltage, 0).toFixed(2)}
      </div>
    </div>
  );
}
