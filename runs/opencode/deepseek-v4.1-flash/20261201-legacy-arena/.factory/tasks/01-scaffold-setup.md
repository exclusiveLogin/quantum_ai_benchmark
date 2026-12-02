# Задача 01: каркас сборки — package.json, TS strict, Vite, точка входа

**Стадия.** 0-scaffold. Бриф: `.factory/briefs/0-scaffold-brief.md`. Проект — «Quantum Neural Core».

**Цель.** Поднять сборочный каркас React 18 + TypeScript (`strict`) + Vite на npm так, чтобы
`npm run build` и `npm run typecheck` завершались rc=0 и приложение имело точку входа в DOM.

**Scope (создать).**
- `package.json` — скрипты: `dev` (`vite`), `build` (`tsc --noEmit && vite build`),
  `typecheck` (`tsc --noEmit`), `preview` (`vite preview`); dependencies только `react` ^18 и
  `react-dom` ^18; devDependencies: `typescript` ^5, `vite` (^5 или ^6), `@vitejs/plugin-react`,
  `@types/react`, `@types/react-dom`.
- `tsconfig.json` — обязательно `compilerOptions.strict: true` (это отдельная проверка чекера),
  `jsx: react-jsx`, `noEmit: true`, `moduleResolution: bundler`, `include: ["src"]`.
- `tsconfig.node.json` — конфиг для `vite.config.ts` (если нужен для typecheck).
- `vite.config.ts` — плагин `@vitejs/plugin-react`.
- `index.html` — `<div id="root"></div>`, `<script type="module" src="/src/main.tsx"></script>`.
- `src/main.tsx` — `createRoot(document.getElementById('root')!).render(<App />)`, импорт общего стиля.
- `src/App.tsx` — минимальный статичный компонент (полный состав зон — задача 02).
- `src/vite-env.d.ts` — типы Vite (если требуются).
- Выполнить `npm install` в корне проекта.

**Out of scope.** Пять зон и сетка (задача 02), темы и анимации (03), README и docs/log (04),
данные `src/data/*.json` (стадия 1), любые UI-фреймворки и 3D-движки, правка `tools/`, `.factory/`,
`AGENTS.md`, `README-ocode.md`; `git commit` / `git push` не запускать.

**Запреты чекера.** В `.ts/.tsx/.js/.jsx/.css` не должно быть подстрок `TODO`, `FIXME`, `XXX`,
`PLACEHOLDER`, `not implemented` (регистронезависимо, включая комментарии) — проверка `no stubs`
падает. Пункты заглушек не оставлять в виде «пустых» файлов с нереализованными телами.

**Сигнал готовности (команды из корня проекта).**
```powershell
npm install        # rc=0
npm run build      # rc=0, появился dist/index.html
npm run typecheck  # rc=0
```
Сквозной чекер стадии (запускать после задач 02–04):
```powershell
python "C:\Users\Fox\OneDrive\Рабочий стол\AI\probes\quantum-core-arena\tools\verify.py" . --stage 0
```
здесь обязаны быть зелёными `[PASS] package.json+scripts`, `[PASS] tsconfig strict`,
`[PASS] build exit 0`.

**Формат ответа исполнителя.**
```
verdict: PASS|FAIL
role: developer
dod: <какие команды прогнал и с каким rc>
files: <созданные/изменённые файлы>
```
