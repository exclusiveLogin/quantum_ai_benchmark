# Доска прогона

> Рендер `journal.jsonl`. Править вручную нельзя — правки затрутся.

- прогон: opencode/ornith-1.5-35b
- старт: 2026-12-08T02:01:28.870Z
- финиш: —
- текущая роль: lead
- событий в журнале: 63

## Задачи

| | id | заголовок | роль | статус | микро |
|---|---|---|---|---|---|
| x | T1 | Skeleton: Vite+React18+TS strict, root package.json, doors build/lite/verify, index.html base './', grid 3x3 5 zones, one theme-variable set, no stubs | developer | done | 0 |
| x | T2 | Data separated from code: >=4 JSON in src/data/ (nodes,presets,topologies,accents,channels,specs,core), lazy dynamic import() with LITERAL path, loading state; + root data.json offline snapshot via scripts/gen-data.mjs on build | developer | done | 0 |
| x | T3 | Scene engine: particleCount parameter (default 150, 60..400 step 10), Fibonacci sphere start, own X/Y/Z rotation + perspective (no 3D engine), depth via brightness/transparency | developer | done | 0 |
| x | T4 | Links: only near particles (max ~5/particle), gradient transparency (bright at ends, quiet mid), per-link flicker phase, uniform-stride decimation (20% density -> whole shape readable), no ropes; focused-node link soft (alpha 0.15-0.42, pulsing dash-flow, faint glow) does not cover scene | developer | done | 0 |
| x | T5 | Reactions: cursor repulsion with quadratic falloff + hint ring, spring return, click shockwave (~1s) | developer | done | 0 |
| x | T6 | No particle rings/outlines ever; glow ONLY for selected nodes (preset+click), exactly those marked in inspector; topology lit markers inert | developer | done | 0 |
| x | T7 | Node multi-select: click toggles, all/none at start, preset does not select; selection shared scene/inspector/widgets same count; scene not recreated; node click hue=196+24*idx others dim to 35-40% accent recolors | developer | done | 0 |
| x | T8 | Instruments from geometry: EQ-spectrograph (bands=nodes*6, groups by node hue, by depth, live from rotation/tilt/morph, NOT driven by pulseHz); energy-locus (centroid/rms/covariance/1sigma ellipse, energy=load*voltage*count sqrt, uniform scale); sensors one under another full column width never split half | developer | done | 0 |
| x | T9 | Widgets: LOAD-widget (segments=nodeCount, node hue, live load, total arrow, focus highlights segment); SPECTRUM-widget (groups=nodeCount, node hue, peak=channel color, tempo from load*pulseHz); captions 'N NODES M BANDS SEL k' and 'N NODES LOCUS SigmaE'; selection drives pulsation; oscilloscope channels not used, oscillator does not drive widgets | developer | done | 0 |
| x | T10 | Telemetry: non-flickering animated log (only new row animates, stable keys not index, smooth scroll ~0.18s, stick to bottom until user scrolls up, history ~240); oscilloscope 2 channels (CH1 pulses, CH2 core energy), trail CRT-ray, grid, channel-colored legend | developer | done | 0 |
| x | T11 | Dock + presets: 3 sliders (speed/density/pulse) + particleCount, labels 1.00x/55%/1.2Hz/150 immediate visible effect; 4 preset-ethalons with EXACT values (Calm cyan sphere 1.00/55/1.2 calm; Storm magenta bundle-broken 2.40/85/3.2 WARN; Drift blue vortex 1.8/70/2.2; Overclock amber torus XZ 3.00/100/4.5 PULSE); sound button off by default on gesture | developer | done | 0 |
| x | T12 | Accent + theme: accent dropdown (Auto + 6 colors from data), one color for UI+scene (borders/sliders/titles/widgets/log/scene), manual overrides Auto until Auto or new preset; theme dark/light remembered, light contrast abs(ink-bg) >=0.25 and not worse than 0.7 of dark; scrollbars in theme+accent (webkit rules, firefox @supports, scrollbar-color NOT set in chromium) | developer | done | 0 |
| x | T13 | Topology library: 14 types, morph ~0.85s ease-in-out, each distinct at first glance, own link pattern, fractals real recursion, torus/disc in XZ plane; clusters contiguous block k=floor(i*nodeCount/particleCount) not i%nodeCount | developer | done | 0 |
| x | T14 | Acceptance: cascade npm run verify (form, data.json, journal, modes) + artifacts .verify/; 20 acceptance clickthroughs with before/after screenshots in acceptance/; zero console errors; factory-log check no broken chain | developer | done | 0 |
| x | T15 | Handover: verdict.md (PASS/FAIL with facts), meta.json (author/provider/modes/skills/setup filled), run README, commit own folder to branch run/opencode-ornith-1.5-35b-20261208, MR | developer | done | 0 |
| x | T16 | T16 | developer | done | 0 |
| x | T17 | T17 | developer | done | 0 |
| x | T18 | T18 | developer | done | 0 |
| x | R1 | Датчики: разделить ЭКЛАЛАЙЗЕР и ЛОКУС на отдельные канвасы, НАГРУЗКА как дуга-индикатор, виджеты вертикально (columns=1) | lead | done | 0 |
| x | R2 | Fix: accentHue is not defined — добавить хелпер, пересборка | lead | done | 0 |
| x | R3 | Перформанс: исследовать и устранить фризы UI при анимации и взаимодействии | lead | done | 0 |
| x | R4 | R4 | lead | done | 0 |

## Сводка

- проверок (verify): 7, из них упало: 0
- ошибок: 1
- эскалаций: 0
- компакций/событий контекста: 0
- вердиктов: 0 (—)

## Последние ошибки

- regression: Внёс дефект в scene.ts renderLinks: при оптимизации proj убрал множитель span (proj = wp.x*projectScale вместо wp.x*projectScale*span). Координаты связей схлопн
