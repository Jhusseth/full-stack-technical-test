# syntax=docker/dockerfile:1.7
# Imagen multietapa, usuario no root, compatible con filesystem de solo lectura (solo /tmp escribible).

FROM node:24-alpine AS deps
WORKDIR /app
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# corepack usa la versión exacta fijada en packageManager (verificada por firma)
RUN corepack enable pnpm && pnpm install --frozen-lockfile --ignore-scripts

FROM node:24-alpine AS build
WORKDIR /app
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    PRISMA_CLI_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json tsconfig.build.json ./
COPY prisma ./prisma
COPY src ./src
RUN corepack enable pnpm && pnpm exec prisma generate && pnpm exec tsc -p tsconfig.build.json

FROM node:24-alpine AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    PRISMA_CLI_TELEMETRY_DISABLED=1
# Runtime mínimo: se elimina npm/npx/corepack (no se usan en producción y amplían la superficie de ataque)
RUN apk add --no-cache tini \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
            /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
  && addgroup -S nodejs -g 1001 \
  && adduser -S nestjs -u 1001 -G nodejs
WORKDIR /app
COPY --from=build --chown=nestjs:nodejs /app/node_modules ./node_modules
COPY --from=build --chown=nestjs:nodejs /app/dist ./dist
COPY --from=build --chown=nestjs:nodejs /app/prisma ./prisma
COPY --from=build --chown=nestjs:nodejs /app/package.json ./package.json
USER 1001:1001
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/v1/health/liveness || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
