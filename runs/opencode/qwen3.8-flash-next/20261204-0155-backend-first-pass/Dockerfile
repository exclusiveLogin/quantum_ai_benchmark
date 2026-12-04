# Многоступенчатая сборка: зависимости → сборка TypeScript → рантайм без dev-зависимостей.
# Рантайм — не от root (S32).

FROM node:20-slim AS deps
WORKDIR /srv/app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:20-slim AS build
WORKDIR /srv/app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:20-slim AS runtime
ENV NODE_ENV=production
WORKDIR /srv/app

RUN groupadd -g 10001 app \
 && useradd -u 10001 -g app -M -s /usr/sbin/nologin app

COPY --from=deps  --chown=app:app /srv/app/node_modules ./node_modules
COPY --from=build --chown=app:app /srv/app/dist ./dist
COPY --chown=app:app migrations ./migrations
COPY --chown=app:app package.json ./

USER app
EXPOSE 8080
CMD ["node", "dist/main.js"]
