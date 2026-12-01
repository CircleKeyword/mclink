# syntax=docker/dockerfile:1

# ---------- 构建阶段 ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/

RUN pnpm install --frozen-lockfile --filter @mclink/server... --filter @mclink/web... --filter @mclink/shared

COPY packages/shared packages/shared
COPY packages/server packages/server
COPY packages/web packages/web

RUN pnpm --filter @mclink/shared build \
 && pnpm --filter @mclink/server build \
 && pnpm --filter @mclink/web build \
 && pnpm deploy --filter @mclink/server --prod --legacy /app/deploy

# ---------- 运行阶段 ----------
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    MCLINK_DATA_DIR=/data \
    MCLINK_PORT=8787

WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl tini \
 && rm -rf /var/lib/apt/lists/*

COPY --from=build /app/deploy/node_modules ./node_modules
COPY --from=build /app/deploy/dist ./dist
COPY --from=build /app/deploy/package.json ./package.json
COPY --from=build /app/packages/web/dist ./public

VOLUME ["/data"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${MCLINK_PORT}/api/health" || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/index.js"]
