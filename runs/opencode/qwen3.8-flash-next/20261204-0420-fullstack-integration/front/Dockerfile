# Фронт Quantum Neural Core: сборка Vite → статика nginx (unprivileged, не root).
# /api и /health проксируются на сервис в той же сети compose — связка контейнеров (G4).

FROM node:20-slim AS build
WORKDIR /srv/app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
COPY public ./public
RUN npm run build   # outDir 'dist' → /srv/app/dist (форма канона: front/dist); public/data.json попадает в dist рядом с index.html

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY --from=build /srv/app/dist /usr/share/nginx/html
# шаблон конфигурации: entrypoint подставит BACKEND_HOST/BACKEND_PORT через envsubst
COPY nginx.template /etc/nginx/templates/default.conf.template
EXPOSE 8080
