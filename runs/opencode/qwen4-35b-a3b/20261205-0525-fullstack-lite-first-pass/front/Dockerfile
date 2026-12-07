# Фронт: сборка vite (node), раздача nginx-unprivileged (процесс не от root, S32/E4).
# Контекст сборки — КОРЕНЬ прогона (см. docker-compose.yml): data.json лежит вне
# front/, а плагин vite копирует его в dist на сборке (иначе анонимный режим
# и офлайн в контейнере дают 404 на /data.json).
FROM node:20-alpine AS build
WORKDIR /app
COPY front/package.json front/package-lock.json ./
RUN npm ci
COPY front/tsconfig.json front/vite.config.ts front/index.html ./
COPY front/src ./src
COPY data.json ./data.json
RUN npm run build
# Плагин vite копирует data.json в dist, но на всякий случай кладём ещё раз
# (на случай, если плагин не сработал по какой-то причине).
RUN cp data.json dist/data.json 2>/dev/null || true

FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY front/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
