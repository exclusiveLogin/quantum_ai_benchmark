/**
 * stats.ts — приборы сцены (spec/MATH.md §5): гистограммы глубин для
 * эквалайзера и моменты облака частиц каждого узла для локуса.
 * Чистые функции: без React/DOM; энергия узла — из его данных (load × voltage,
 * с учётом размера кластера), а не константа.
 */

import type { ClusterStat, DepthHistograms, NodeId, NodeIdentity, Vec3 } from '../types';

/**
 * Гистограмма глубин по кластерам узлов: bins=6, бин 0 — ближайшие к камере.
 * Глубина — rz после вращения/наклона (больше rz — ближе к камере).
 * Бины — по единому диапазону глубин всей сцены, чтобы группы были сопоставимы.
 */
export function clusterDepthHistograms(
  positions: Float32Array,
  nodeOf: Int32Array,
  nodeIds: NodeId[],
  bins = 6,
): DepthHistograms {
  const p = Math.floor(positions.length / 3);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < p; i++) {
    const z = positions[i * 3 + 2];
    if (z < min) min = z;
    if (z > max) max = z;
  }
  const span = max - min || 1;
  const out: DepthHistograms = [];
  for (let k = 0; k < nodeIds.length; k++) {
    const counts = new Float32Array(bins);
    for (let i = 0; i < p; i++) {
      if (nodeOf[i] !== k) continue;
      // бин 0 — ближайшие: rz max → bin 0
      const t = (positions[i * 3 + 2] - min) / span; // 0 — дальняя, 1 — ближняя
      const b = Math.min(bins - 1, Math.floor((1 - t) * bins));
      counts[b]! += 1;
    }
    out.push({ node: nodeIds[k]!, bins: counts });
  }
  return out;
}

/** Собственные значения симметричной 3×3 (тригонометрический метод). */
function eigen3(m: [number, number, number, number, number, number]): [number, number, number] {
  // m = [a11, a12, a13, a22, a23, a33]
  const [a, b, c, d, e, f] = m;
  const q = (a + d + f) / 3;
  const p1 = Math.sqrt(Math.max(0, ((a - q) ** 2 + (d - q) ** 2 + (f - q) ** 2 + 2 * (b * b + c * c + e * e)) / 6));
  if (p1 < 1e-12) return [q, q, q];
  const b11 = (a - q) / p1, b22 = (d - q) / p1, b33 = (f - q) / p1;
  const b12 = b / p1, b13 = c / p1, b23 = e / p1;
  let r = Math.sqrt(Math.max(0, (b11 * b11 + b22 * b22 + b33 * b33 + 2 * (b12 * b12 + b13 * b13 + b23 * b23)) / 2));
  r = Math.max(1e-12, r);
  const det =
    (b11 * b22 * b33 - b11 * b23 * b23 - b22 * b13 * b13 - b33 * b12 * b12 + 2 * b12 * b13 * b23) / (r * r * r);
  const phi = Math.acos(Math.min(1, Math.max(-1, det))) / 3;
  const e1 = q + 2 * p1 * r * Math.cos(phi);
  const e3 = q + 2 * p1 * r * Math.cos(phi + (Math.PI * 2) / 3);
  const e2 = 3 * q - e1 - e3;
  const vals = [e1, e2, e3].sort((x, y) => y - x);
  return [vals[0]!, vals[1]!, vals[2]!];
}

/**
 * Моменты облака частиц узла: центроид, rms, 3 собственных значения ковариации,
 * 1σ-эллипс проекции на экранную плоскость (XX/YY/XY) и энергия из данных узла.
 * Энергия = voltage × load × √(размер кластера) — монотонно растёт и от
 * напряжения, и от нагрузки, и от числа частиц кластера.
 */
export function clusterStats(
  positions: Float32Array,
  nodeOf: Int32Array,
  nodes: NodeIdentity[],
): ClusterStat[] {
  const p = Math.floor(positions.length / 3);
  const out: ClusterStat[] = [];
  for (let k = 0; k < nodes.length; k++) {
    const node = nodes[k]!;
    let count = 0;
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < p; i++) {
      if (nodeOf[i] !== k) continue;
      count++;
      cx += positions[i * 3];
      cy += positions[i * 3 + 1];
      cz += positions[i * 3 + 2];
    }
    const centroid: Vec3 = count > 0 ? { x: cx / count, y: cy / count, z: cz / count } : { x: 0, y: 0, z: 0 };
    // второй момент
    let sxx = 0, syy = 0, szz = 0, sxy = 0, sxz = 0, syz = 0, rmsSum = 0;
    for (let i = 0; i < p; i++) {
      if (nodeOf[i] !== k) continue;
      const dx = positions[i * 3] - centroid.x;
      const dy = positions[i * 3 + 1] - centroid.y;
      const dz = positions[i * 3 + 2] - centroid.z;
      sxx += dx * dx; syy += dy * dy; szz += dz * dz;
      sxy += dx * dy; sxz += dx * dz; syz += dy * dz;
      rmsSum += dx * dx + dy * dy + dz * dz;
    }
    const n = Math.max(1, count);
    const rms = Math.sqrt(rmsSum / n);
    const covariance = eigen3([sxx / n, sxy / n, sxz / n, syy / n, syz / n, szz / n]);
    // 1σ-эллипс экранный (проекция XX/YY/XY)
    const axx = sxx / n, ayy = syy / n, axy = sxy / n;
    const mean2 = (axx + ayy) / 2;
    const rad = Math.sqrt(Math.max(0, ((axx - ayy) / 2) ** 2 + axy * axy));
    const major = Math.sqrt(Math.max(0, mean2 + rad));
    const minor = Math.sqrt(Math.max(0, mean2 - rad));
    const angle = 0.5 * Math.atan2(2 * axy, axx - ayy);
    out.push({
      node: node.id,
      centroid,
      rms,
      covariance,
      ellipse: { major, minor, angle },
      energy: node.voltage * node.load * Math.sqrt(count),
    });
  }
  return out;
}