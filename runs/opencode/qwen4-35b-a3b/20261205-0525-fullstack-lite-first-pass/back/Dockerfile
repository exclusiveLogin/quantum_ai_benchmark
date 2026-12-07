# Бек: сборка tsc (node), рантайм — node:20-alpine от непривилегированного пользователя (S32/E4).
# Все зависимости чистые JS (pg, ioredis, amqplib, bcryptjs, jsonwebtoken) — нативной сборки нет.
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

ARG BUILD_VERSION=0.1.0
ENV BUILD_VERSION=${BUILD_VERSION}

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
ARG BUILD_VERSION=0.1.0
ENV BUILD_VERSION=${BUILD_VERSION}
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]