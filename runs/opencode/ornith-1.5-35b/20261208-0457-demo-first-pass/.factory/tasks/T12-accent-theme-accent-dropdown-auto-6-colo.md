# T12 — Accent + theme: accent dropdown (Auto + 6 colors from data), one color for UI+scene (borders/sliders/titles/widgets/log/scene), manual overrides Auto until Auto or new preset; theme dark/light remembered, light contrast abs(ink-bg) >=0.25 and not worse than 0.7 of dark; scrollbars in theme+accent (webkit rules, firefox @supports, scrollbar-color NOT set in chromium)

- статус: todo
- роль: lead
- scope: src/theme,globals.css
- DoD: accent change repaints border+slider value+scene; theme remembered; light contrast >=0.25 and <=0.7 of dark; scrollbar thumb accent-colored via webkit, no scrollbarColor in chromium
