  // 20 — T8: пиксельное подтверждение роста ядра (агрегаты по узлам, без парения по индексу)
  await step(20, 'T8 сцена: пиксельное подтверждение роста выбранной частицы', async (rec) => {
    // Наружу идут только медians по узлам: ниgetImageData-массив, ни координаты частиц не
    // переезжают через границу page.evaluate — прогон не тормозит, а mediana по 19 частицам узла
    // не зависит от порядка debugParticles в кадре.
    const snap = () => ev(() => {
      const LUM = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      const md = (a) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)] || 0; };
      const c = document.querySelector('.scene-panel canvas');
      const off = document.createElement('canvas'); off.width = c.width; off.height = c.height;
      const cx = off.getContext('2d', { willReadFrequently: true }); cx.drawImage(c, 0, 0);
      const d = cx.getImageData(0, 0, off.width, off.height).data;
      const pts = window.__qnc.engine.debugParticles || [];
      const at = (x, y) => LUM(d, (y * off.width + x) * 4);
      const byNode = {};
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const ix = Math.round(p.x), iy = Math.round(p.y);
        if (ix < 4 || iy < 4 || ix + 4 > off.width || iy + 4 > off.height) continue;
        if (pts.some((q, j) => j !== i && Math.hypot(q.x - p.x, q.y - p.y) < 10)) continue;
        const vals = [];
        for (let y = iy - 3; y <= iy + 3; y++) for (let x = ix - 3; x <= ix + 3; x++) vals.push(at(x, y));
        const bg = md(vals), peak = Math.max(...vals);
        if (peak - bg < 30) continue;
        let area = 0;
        for (const l of vals) if (l > bg + 0.6 * (peak - bg)) area++;
        const k = `n${p.node}`;
        (byNode[k] ||= []).push(area);
      }
      const nodes = Object.keys(byNode).map((k) => ({ node: k, n: byNode[k].length, med: md(byNode[k]) }));
      return { nodes, sel: window.__qnc.store.selected.size };
    });
    const samples = async (n) => { const out = []; for (let i = 0; i < n; i++) { out.push(await snap()); await sleep(150); } return out; };
    const restSamples = await samples(10);
    await ev(() => window.__qnc.store.toggleNode(2));
    await sleep(450);
    const selSamples = await samples(10);
    await ev(() => window.__qnc.store.toggleNode(2));
    await sleep(300);
    const medNode = (list, k) => {
      const vals = list.map((s) => s.nodes.find((x) => x.node === k)).filter(Boolean).map((x) => x.med);
      return vals.length ? med(vals) : 0;
    };
    const n2rest = medNode(restSamples, 'n2');
    const n2sel = medNode(selSamples, 'n2');
    const ratio = n2sel / Math.max(1, n2rest);
    const others = [];
    for (const k of restSamples[0].nodes.map((x) => x.node).filter((x) => x !== 'n2')) {
      const a = medNode(restSamples, k); const b = medNode(selSamples, k);
      if (a > 0) others.push({ k, r: b / a });
    }
    const ctrl = med(others.map((o) => o.r));
    rec.facts.push(
      `площадь ядра узла 2 ×${ratio.toFixed(2)} (линейно ≈×${Math.sqrt(ratio).toFixed(2)}): медiana ${Math.round(n2rest)}→${Math.round(n2sel)} px², 10 отсчётов на состояние`,
      `контроль 7 других узлов по площади ×${ctrl.toFixed(2)}`,
      `критерий: прирост над контролем ×${(ratio / Math.max(0.05, ctrl)).toFixed(2)} (порог ≥1.35) и абсолютный ×${ratio.toFixed(2)} (порог 1.35–5)`,
      `отсчётов по узлу 2: покой=${restSamples.filter((s) => s.nodes.some((x) => x.node === 'n2')).length}, выбор=${selSamples.filter((s) => s.nodes.some((x) => x.node === 'n2')).length}; selected=${selSamples[0].sel}`,
      'метод: mediana площадей box 7×7 (порог 0.6*(peak-bg)) по частицам узла, все вычисления в странице; 1-px квант — только грубое подтверждение, точный ×1.7 — в шаге 19');
    await t89Save('.scene-panel canvas', `${String(results.length + 1).padStart(2, '0')}-t89-scene-picked-readback.png`);
    if (!(n2rest > 0 && n2sel > 0)) rec.problems.push(`нет отсчётов узла 2: ${n2rest} → ${n2sel}`);
    if (!(ratio >= 1.35 && ratio <= 5)) rec.problems.push(`пиксельный рост площади ядра ×${ratio} вне 1.35–5`);
    if (!(ratio / Math.max(0.05, ctrl) >= 1.35)) rec.problems.push(`прирост над контролем ×${ratio / Math.max(0.05, ctrl)} < 1.35`);
    if (ctrl > 1.35) rec.problems.push(`невыбранные узлы выросли ×${ctrl}`);
  });

