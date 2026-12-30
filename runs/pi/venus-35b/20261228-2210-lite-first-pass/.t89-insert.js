  // ---------- T8/T9: выбор сцены, приборы, слайдеры, карточки ----------
  let t89Scene = null;
  const t89Nodes = await ev(() => window.__qnc.store.data.nodes.map((n) => n.hex));
  await ev(() => {
    const e = window.__qnc.engine;
    e.debugPick = true;
    window.__qnc.store.setTheme('dark');
    window.__qnc.store.speed = 0; // морозим физику: координаты совпадут с readback'ом
    for (const n of [...window.__qnc.store.selected]) window.__qnc.store.toggleNode(n);
  });
  await sleep(600);
  await ev(() => { window.__qnc.engine.update = () => {}; });
  await sleep(300);

  const t89Read = (sel) => ev((s) => {
    const c = document.querySelector(s);
    const off = document.createElement('canvas');
    off.width = c.width; off.height = c.height;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(c, 0, 0);
    return { w: off.width, h: off.height, data: Array.from(ctx.getImageData(0, 0, off.width, off.height).data) };
  }, sel);
  const t89Save = async (sel, name) => {
    const url = await ev((s) => document.querySelector(s).toDataURL('image/png'), sel);
    fs.writeFileSync(path.join(outDir, name), Buffer.from(url.split(',')[1], 'base64'));
    return name;
  };
  const LUM = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  const med = (a) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)] || 0; };
  const t89SceneSnap = () => ev(() => {
    const e = window.__qnc.engine;
    const pts = e.debugParticles || [];
    const uns = pts.filter((p) => !p.sel);
    return {
      stats: {
        count: e.selectionStats.count, dimAlpha: e.selectionStats.dimAlpha,
        baseRadius: e.selectionStats.baseRadius, selectedRadius: e.selectionStats.selectedRadius,
        selectedColors: e.selectionStats.selectedColors,
      },
      unsMeanA: uns.length ? uns.reduce((a, p) => a + p.a, 0) / uns.length : 0,
      unsCount: uns.length,
      selected: [...window.__qnc.store.selected],
      pts: pts.map((p) => ({ x: p.x, y: p.y, r: p.r, a: p.a, sel: p.sel, node: p.node })),
    };
  });

  // 19 — T8: выбор частиц
  await step(19, 'T8 сцена: выбранное ×1.7, α=0.3, оттенок узла, снятие', async (rec) => {
    const rest = await t89SceneSnap();
    await t89Save('.scene-panel canvas', `${String(results.length + 1).padStart(2, '0')}-t89-scene-rest.png`);
    await ev(() => window.__qnc.store.toggleNode(2));
    await sleep(450);
    const sel = await t89SceneSnap();
    await t89Save('.scene-panel canvas', `${String(results.length + 1).padStart(2, '0')}-t89-scene-selected.png`);
    await shot('t89-scene-picked');
    t89Scene = { rest, sel, restPx: await t89Read('.scene-panel canvas') };
    await ev(() => window.__qnc.store.toggleNode(2));
    await sleep(350);
    const off = await t89SceneSnap();
    const ratio = sel.stats.selectedRadius / Math.max(0.0001, sel.stats.baseRadius);
    rec.facts.push(`ratio=${ratio.toFixed(3)}`, `baseR=${sel.stats.baseRadius.toFixed(3)}px`, `selR=${sel.stats.selectedRadius.toFixed(3)}px`,
      `dimAlpha=${sel.stats.dimAlpha}`, `невыбранных=${sel.unsCount}`,
      `alpha покой=${rest.unsMeanA.toFixed(3)} → выбор=${sel.unsMeanA.toFixed(3)} → снятие=${off.unsMeanA.toFixed(3)}`,
      `cvet выбранной=${sel.stats.selectedColors.join(',')} data.hex=${t89Nodes[2]}`);
    if (Math.abs(ratio - 1.7) > 0.01) rec.problems.push(`радиус выбранной ≠ ×1.7: ${ratio}`);
    if (sel.stats.count !== 1 || sel.stats.selectedColors[0]?.toLowerCase() !== t89Nodes[2].toLowerCase()) rec.problems.push('выбран не один узел или цвет не из data.hex');
    if (sel.stats.dimAlpha !== 0.3) rec.problems.push(`α пригашения=${sel.stats.dimAlpha} ≠ 0.3`);
    if (!(sel.unsMeanA <= rest.unsMeanA * 0.34)) rec.problems.push(`невыбранные не пригашены: ${rest.unsMeanA} → ${sel.unsMeanA}`);
    if (off.selected.length || Math.abs(off.unsMeanA - rest.unsMeanA) > 0.01) rec.problems.push('после снятия состояние не восстановлено');
    if (off.stats.dimAlpha !== 1) rec.problems.push(`α после снятия=${off.stats.dimAlpha} ≠ 1`);
  });

  // 20 — T8: пиксельное подтверждение роста ядра
  await step(20, 'T8 сцена: пиксельный рост ядра выбранной частицы', async (rec) => {
    const sel = await t89SceneSnap();
    const restPts = t89Scene.rest.pts.filter((p) => p.node === 2 || p.node === 3);
    const selPts = sel.pts.filter((p) => p.node === 2 || p.node === 3);
    const measure = (shot, pts) => {
      const out = [];
      for (const p of pts) {
        const cx = Math.round(p.x); const cy = Math.round(p.y); const R = 3;
        if (cx - R < 1 || cy - R < 1 || cx + R > shot.w - 2 || cy + R > shot.h - 2) continue;
        if (pts.some((q) => q !== p && Math.hypot(q.x - p.x, q.y - p.y) < 10)) continue;
        const vals = [];
        for (let y = cy - R; y <= cy + R; y++) for (let x = cx - R; x <= cx + R; x++) vals.push(LUM(shot.data, (y * shot.w + x) * 4));
        const bg = med(vals); const peak = Math.max(...vals);
        if (peak - bg < 30) continue;
        const thr = bg + 0.75 * (peak - bg);
        const at = (x, y) => LUM(shot.data, (y * shot.w + x) * 4);
        let w = 1;
        for (let x = cx; x <= cx + R && at(x, cy) > thr; x++) w++;
        for (let x = cx - 1; x >= cx - R && at(x, cy) > thr; x--) w++;
        let area = 0;
        const thr2 = bg + 0.6 * (peak - bg);
        for (const l of vals) if (l > thr2) area++;
        out.push({ w, area, x: p.x, y: p.y, sel: p.sel });
      }
      return out;
    };
    const pickedShot = await t89Read('.scene-panel canvas');
    const a = measure(t89Scene.restPx, restPts);
    const b = measure(pickedShot, selPts);
    const pairs = [];
    for (const r of a) {
      let best = null; let bd = 1.5;
      for (const q of b) { const d = Math.hypot(q.x - r.x, q.y - r.y); if (d < bd) { bd = d; best = q; } }
      if (best) pairs.push({ r, b: best });
    }
    const wr = pairs.filter((p) => p.b.sel).map((p) => p.b.w / Math.max(1, p.r.w));
    const ar = pairs.filter((p) => p.b.sel).map((p) => Math.sqrt(p.b.area / Math.max(1, p.r.area)));
    const cw = pairs.filter((p) => !p.b.sel).map((p) => p.b.w / Math.max(1, p.r.w));
    const ratio = med(wr);
    rec.facts.push(`медиана ширины ядра ×${ratio.toFixed(2)}`, `площадь ×${med(ar).toFixed(2)}`,
      `контроль невыбранных ×${med(cw).toFixed(2)}`, `пар выбрано=${wr.length}`, `пар контроль=${cw.length}`,
      'метод: readback canvas, 7×7 box, порог 0.75*(peak-bg); квант 1px при r≈1.15px');
    await t89Save('.scene-panel canvas', `${String(results.length + 1).padStart(2, '0')}-t89-scene-picked-readback.png`);
    if (wr.length < 5) rec.problems.push(`мало выбранных пар: ${wr.length}`);
    if (!(ratio >= 1.4 && ratio <= 2.2)) rec.problems.push(`пиксельный рост ядра ×${ratio} вне 1.4–2.2`);
    if (cw.length && med(cw) > 1.2) rec.problems.push(`невыбранный контроль вырос ×${med(cw)}`);
  });

  // 21 — T8: EQ оттенки узлов и высота
  await step(21, 'T8 эквалайзер: оттенки 8 узлов, +25% столбик, пригашение', async (rec) => {
    const eqGeo = await ev(() => { const c = document.querySelector('.equalizer canvas'); return { w: c.width, h: c.height }; });
    const gw = Math.max(12, Math.floor((eqGeo.w - 8 - 35) / 8));
    const bw = Math.max(1, Math.floor((gw - 5) / 6));
    const stepX = bw + 1;
    const groupStep = gw + 5;
    const barX = (g) => Math.round(4 + g * groupStep + 2 * stepX + bw / 2);
    const height = (shot, g) => {
      const x = barX(g); const bg = LUM(shot.data, 0);
      for (let y = 0; y < shot.h; y++) if (LUM(shot.data, (y * shot.w + x) * 4) - bg > 10) return shot.h - y;
      return 0;
    };
    const colorAt = (shot, g) => {
      const i = ((shot.h - 14) * shot.w + barX(g)) * 4;
      return [shot.data[i], shot.data[i + 1], shot.data[i + 2]];
    };
    const hue = ([r, g, b]) => {
      const R = r / 255, G = g / 255, B = b / 255;
      const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
      if (mx - mn < 0.03) return 6;
      let h;
      if (mx === R) h = ((G - B) / (mx - mn)) % 6; else if (mx === G) h = (B - R) / (mx - mn) + 2; else h = (R - G) / (mx - mn) + 4;
      return (h * 60 + 360) % 360;
    };
    const restPx = await t89Read('.equalizer canvas');
    await t89Save('.equalizer canvas', `${String(results.length + 1).padStart(2, '0')}-t89-eq-rest.png`);
    const hRest = []; const cRest = [];
    for (let g = 0; g < 8; g++) { hRest.push(height(restPx, g)); cRest.push(colorAt(restPx, g)); }
    await ev(() => window.__qnc.store.toggleNode(2));
    await sleep(450);
    const selPx = await t89Read('.equalizer canvas');
    await t89Save('.equalizer canvas', `${String(results.length + 1).padStart(2, '0')}-t89-eq-selected.png`);
    await shot('t89-eq-picked');
    const hSel = []; const cSel = [];
    for (let g = 0; g < 8; g++) { hSel.push(height(selPx, g)); cSel.push(colorAt(selPx, g)); }
    await ev(() => window.__qnc.store.toggleNode(2));
    await sleep(300);
    const hueErr = cRest.map((rgb, g) => Math.abs(hue(rgb) - hue([1, 3, 5].map((i) => parseInt(t89Nodes[g].slice(i, i + 2), 16)))) / 360);
    const boost = hRest[2] ? hSel[2] / hRest[2] : 0;
    rec.facts.push(`hue-невязка=макс ${Math.max(...hueErr).toFixed(3)}`, `высота NX-03=${hSel[2]}px vs ${hRest[2]}px (×${boost.toFixed(2)})`,
      `яркость выбранной=${Math.round(LUM(selPx.data, ((selPx.h - 14) * selPx.w + barX(2)) * 4))} vs ${Math.round(LUM(restPx.data, ((restPx.h - 14) * restPx.w + barX(2)) * 4))}`,
      `яркость g0 ${Math.round(LUM(restPx.data, ((restPx.h - 14) * restPx.w + barX(0)) * 4))} → ${Math.round(LUM(selPx.data, ((selPx.h - 14) * selPx.w + barX(0)) * 4))}`,
      `цвет g2=${cSel[2].join(',')}`, `полос=48`);
    if (Math.max(...hueErr) > 0.06) rec.problems.push(`оттенок группы не из data.hex: ${Math.max(...hueErr)}`);
    if (!(boost >= 1.2 && boost <= 1.3)) rec.problems.push(`высота столбика ×${boost} ≠ 1.25`);
    if (!(LUM(selPx.data, ((selPx.h - 14) * selPx.w + barX(2)) * 4) > LUM(restPx.data, ((restPx.h - 14) * restPx.w + barX(2)) * 4))) rec.problems.push('выбранная группа не ярче');
    if (!(LUM(selPx.data, ((selPx.h - 14) * selPx.w + barX(0)) * 4) < LUM(restPx.data, ((restPx.h - 14) * restPx.w + barX(0)) * 4))) rec.problems.push('невыбранная группа не пригашена');
  });

  // 22 — T8: локус
  await step(22, 'T8 локус: 8 эллипсов по оттенкам узлов, ядро +30%', async (rec) => {
    const stats = await ev(() => window.__qnc.engine.locus.map((s) => ({ node: s.node, ax: s.ax, ay: s.ay, angle: s.angle, energy: s.energy })));
    const restPx = await t89Read('.locus canvas');
    await t89Save('.locus canvas', `${String(results.length + 1).padStart(2, '0')}-t89-locus-rest.png`);
    await ev(() => window.__qnc.store.toggleNode(4));
    await sleep(450);
    const selPx = await t89Read('.locus canvas');
    await t89Save('.locus canvas', `${String(results.length + 1).padStart(2, '0')}-t89-locus-selected.png`);
    await shot('t89-locus-picked');
    await ev(() => window.__qnc.store.toggleNode(4));
    await sleep(300);
    const maxE = Math.max(...stats.map((s) => s.energy));
    const pad = 3; const gap = 6;
    const cellW = (restPx.w - 2 * pad - 3 * gap) / 4;
    const cellH = (restPx.h - 2 * pad - gap) / 2;
    const BG = [7, 9, 14];
    const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const tone = (rgb, t) => BG.map((b, i) => Math.round(b + (rgb[i] - b) * t));
    const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    const core = (shot, g, sel) => {
      const s = stats[g];
      const col = g % 4; const row = (g - col) / 4;
      const cx = pad + cellW * (col + 0.5) + gap * col;
      const cy = pad + cellH * (row + 0.5) + gap * row;
      const k = Math.max(0.01, Math.min((cellW / 2 - 2) / Math.max(0.001, s.ax), (cellH / 2 - 2) / Math.max(0.001, s.ay))) * (sel ? 1.12 : 1);
      const eN = Math.sqrt(Math.max(0, s.energy) / maxE);
      const boost = sel ? 1.3 : 1;
      const coreX = s.ax * k * (0.25 + 0.55 * eN) * boost;
      const coreY = s.ay * k * (0.25 + 0.55 * eN) * boost;
      const rgb = rgbOf(t89Nodes[g]);
      const cc = tone(rgb, sel ? 0.95 : 0.58);
      const oc = tone(rgb, sel ? 0.72 : 0.2);
      let area = 0; let box = 0;
      for (let y = Math.max(0, Math.floor(cy - coreY - 1)); y <= Math.min(shot.h - 1, Math.ceil(cy + coreY + 1)); y++) {
        for (let x = Math.max(0, Math.floor(cx - coreX - 1)); x <= Math.min(shot.w - 1, Math.ceil(cx + coreX + 1)); x++) {
          const i = (y * shot.w + x) * 4;
          const p = [shot.data[i], shot.data[i + 1], shot.data[i + 2]];
          box++;
          if (d2(p, cc) < d2(p, oc) && d2(p, cc) < d2(p, BG) * 2.25) area++;
        }
      }
      return { area, box, coreX, coreY };
    };
    const r0 = core(restPx, 4, false);
    const s4 = core(selPx, 4, true);
    const others = [];
    for (let g = 0; g < 8; g++) if (g !== 4) others.push(core(selPx, g, true).area);
    const ratio = Math.sqrt(s4.area / Math.max(1, r0.area)) / 1.12;
    rec.facts.push(`ядро NX-05=${s4.area}px² vs ${r0.area}px² (×${(s4.area / r0.area).toFixed(2)})`,
      `с учётом ×1.12 эллипс ядро ×${ratio.toFixed(2)}`, `coreX=${s4.coreX.toFixed(1)} vs ${r0.coreX.toFixed(1)}`,
      `остальные ячейки пригашены=${others.join(',')}`, `стат=эллипсов=${stats.length}`, `ax=${stats.map((s) => s.ax.toFixed(2)).join(',')}`);
    if (stats.length !== 8) rec.problems.push(`эллипсов=${stats.length} ≠ 8`);
    if (!(ratio >= 1.2 && ratio <= 1.55)) rec.problems.push(`ядерный рост ×${ratio} не ≈1.3`);
    if (others.some((a) => a > 40)) rec.problems.push(`остальные эллипсы не пригашены: ${others.join(',')}`);
  });

  // 23 — T9: слайдеры
  await step(23, 'T9 слайдеры: заправка по формуле на input и пресетах', async (rec) => {
    const rows = await ev(() => [...document.querySelectorAll('.slider')].map((s) => ({
      label: s.querySelector('.slider-label').textContent.trim(),
      value: s.querySelector('.slider-value').textContent.trim(),
      fill: s.querySelector('input').dataset.fill,
      raw: Number(s.querySelector('input').value),
      min: Number(s.querySelector('input').min),
      max: Number(s.querySelector('input').max),
    })));
    const err = rows.map((r) => Math.abs(Number(r.fill) - (r.raw - r.min) / (r.max - r.min) * 100));
    rec.facts.push(...rows.map((r) => `${r.label}=${Number(r.fill).toFixed(2)}% (value=${r.raw})`));
    if (Math.max(...err) > 0.5) rec.problems.push(`ошибка заправки ${Math.max(...err)} п.п.`);
    await ev(() => {
      const input = [...document.querySelectorAll('.slider')].find((s) => s.querySelector('.slider-label').textContent.trim() === 'СКОРОСТЬ').querySelector('input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, '1.5');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(120);
    const afterInput = await ev(() => {
      const s = [...document.querySelectorAll('.slider')].find((x) => x.querySelector('.slider-label').textContent.trim() === 'СКОРОСТЬ');
      return { fill: s.querySelector('input').dataset.fill, value: s.querySelector('.slider-value').textContent.trim(), store: window.__qnc.store.speed };
    });
    rec.facts.push(`после input: fill=${Number(afterInput.fill).toFixed(2)}%, value=${afterInput.value}, store=${afterInput.store}`);
    if (Math.abs(Number(afterInput.fill) - 50) > 0.5) rec.problems.push(`fill после input=${afterInput.fill} ≠ 50%`);
    const presetRows = [];
    for (const p of ['neuronal-calm', 'synaptic-storm', 'quantum-drift', 'core-overclock']) {
      await page.click(`.preset[data-preset="${p}"]`);
      await sleep(300);
      const row = await ev(() => [...document.querySelectorAll('.slider')].map((s) => Number(s.querySelector('input').dataset.fill).toFixed(2)));
      presetRows.push(`${p}:${row.join('/')}`);
    }
    rec.facts.push(...presetRows);
    const presets = await ev(() => window.__qnc.store.data.presets.map((p) => p.id));
    if (!presets.includes('neuronal-calm')) rec.problems.push('нет пресета neuronal-calm');
    const coreOver = await ev(() => [...document.querySelectorAll('.slider')].map((s) => Number(s.querySelector('input').dataset.fill)));
    if (coreOver[0] !== 100 || coreOver[1] !== 100 || coreOver[2] !== 100) rec.problems.push(`core-overclock fill=${coreOver.join('/')}`);
    await shot('t89-sliders-core-overclock');
  });

  // 24 — T9: 100% трек и карточки
  await step(24, 'T9 слайдер 100% и только 14 карточек топологий', async (rec) => {
    const track = await ev(() => {
      const s = [...document.querySelectorAll('.slider')].find((x) => x.querySelector('.slider-label').textContent.trim() === 'СКОРОСТЬ');
      const input = s.querySelector('input');
      const cs = getComputedStyle(input);
      const r = input.getBoundingClientRect();
      return { bg: cs.backgroundImage, left: r.left, top: r.top, width: r.width, height: r.height, fill: input.dataset.fill };
    });
    // пиксели трека: whole-page screenshot + bounding rect (без рамки элемента)
    const accentFrac = async () => {
      const buf = await page.screenshot();
      const img = await ev(async (b64) => {
        const im = new Image(); im.src = `data:image/png;base64,${b64}`; await im.decode();
        const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
        const cx = cv.getContext('2d'); cx.drawImage(im, 0, 0);
        return { w: cv.width, h: cv.height, data: Array.from(cx.getImageData(0, 0, cv.width, cv.height).data) };
      }, buf.toString('base64'));
      const x0 = Math.round(track.left); const y0 = Math.round(track.top);
      const w = Math.round(track.width); const h = Math.round(track.height);
      let accent = 0; let total = 0;
      for (let y = y0 + 2; y < y0 + h - 1; y++) {
        for (let x = x0 + 1; x < x0 + w - 1; x++) {
          const i = (y * img.w + x) * 4;
          const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
          total++;
          if (r > 120 && r > b * 1.5 && g > 40) accent++;
        }
      }
      return total ? accent / total : 0;
    };
    const fullFrac = await accentFrac();
    await setSlider('speed', 1.5);
    const halfFrac = await accentFrac();
    await setSlider('speed', 3);
    const fullFrac2 = await accentFrac();
    rec.facts.push('fill=100%', `gradient=${track.bg}`, `track=${Math.round(track.width)}×${Math.round(track.height)}`,
      `акцентных колонок при 100%=${(fullFrac * 100).toFixed(1)}% (повтор ${(fullFrac2 * 100).toFixed(1)}%)`,
      `при 50%=${(halfFrac * 100).toFixed(1)}%`);
    if (Number(track.fill) !== 100) rec.problems.push(`fill=${track.fill} ≠ 100`);
    if (!/100%/.test(track.bg)) rec.problems.push(`градиент не на 100%: ${track.bg}`);
    if (fullFrac < 0.97 || fullFrac2 < 0.97) rec.problems.push(`100% трек не залит: ${(fullFrac * 100).toFixed(1)}% / ${(fullFrac2 * 100).toFixed(1)}%`);
    if (Math.abs(halfFrac - 0.5) > 0.12) rec.problems.push(`50% трек не наполовину залит: ${(halfFrac * 100).toFixed(1)}%`);
    const cards = await ev(() => {
      const panel = document.querySelector('.spec-title')?.parentElement?.innerText || '';
      return {
        spec: document.querySelectorAll('.spec-card').length,
        topo: document.querySelectorAll('.topo-card').length,
        labels: [...document.querySelectorAll('.topo-card .topo-label')].map((e) => e.textContent),
        banned: ['Canvas 2D', 'Dual-channel scope', 'dual-channel scope'].filter((b) => panel.includes(b)),
        removed: ['particles on a golden-ratio spiral', 'custom X/Y/Z matrices and perspective', 'CH1 импульсы · CH2 энергия ядра'].filter((b) => panel.includes(b)),
      };
    });
    const labels = await ev(() => window.__qnc.store.data.scene.topologyLibrary.map((t) => t.label));
    rec.facts.push(`spec-card=${cards.spec}`, `topo-card=${cards.topo}`, `метки=данные (${labels.length})`,
      `запрещённые=${cards.banned.join(',') || 'нет'}`, `удалённые-строки=${cards.removed.join(',') || 'нет'}`);
    await shot('t89-cards');
    if (cards.spec !== 0) rec.problems.push(`spec-card=${cards.spec} ≠ 0`);
    if (cards.topo !== 14 || JSON.stringify(cards.labels) !== JSON.stringify(labels)) rec.problems.push('карточки не 14 шт. или метки ≠ data');
    if (cards.banned.length || cards.removed.length) rec.problems.push(`остатки удалённых карточек: ${cards.banned.join(',')}${cards.removed.join(',')}`);
  });

  await ev(() => {
    delete window.__qnc.engine.update;
    window.__qnc.store.speed = 1;
    for (const n of [...window.__qnc.store.selected]) window.__qnc.store.toggleNode(n);
  });

  // 17 — консоль
