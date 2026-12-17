---
exclude:
  - runs/**
  - fixtures/**
  - reports/**
  - "**/acceptance/**"
  - doc/armory-*
  - package-lock.json
include:
  - .github/workflows/**
  - runs/_template/**
---
Домен в карте QNC — смысловая область стенда, а не технический слой. Доменов четыре:

- `qnc-task` — само задание: `spec*/`, `settings.json`, двери и чистота прогона (что строит модель);
- `run` — как идёт прогон: `RUN.md`, `runs/_template/`, `sandboxes/`, `orchestrators/`, журнал `factory-log`, мета прогона, обход прогонов `scan`;
- `acceptance` — как прогон принимают: `audit/**`, каскад `verify`, слои аудитора и судьи, selftest стенда, `schema/verify.mjs`, матрица ролей;
- `reporting` — что видит человек: `reports`/`metrics`/`prepare`, дашборд, раздача и сайт, `schema/reports.mjs`, workflow публикации.

Схемы, тулинг и доки отдельными доменами не становятся: файл идёт в домен, которому служит.
Прогоны моделей (`runs/<агент>/…`) и собранные отчёты (`reports/`) — генерируемые артефакты, в карту не входят; шаблон прогона `runs/_template/` — входит (это контракт стенда).
