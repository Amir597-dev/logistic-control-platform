# syntax=docker/dockerfile:1.7
# API image: build from the repository root
#   docker build -f infrastructure/docker/api.Dockerfile -t lcs-api:<release> .
# The same image runs the API (default command) and the migration job:
#   node_modules/.bin/prisma migrate deploy && node dist/database/cli.js sync-reference-data

ARG NODE_IMAGE=node:26.9.0-bookworm-slim

FROM ${NODE_IMAGE} AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
WORKDIR /repo
# Node 25+ no longer ships Corepack, so pnpm is installed with npm at the exact
# version pinned in package.json `packageManager` (single source of truth).
COPY package.json ./
RUN npm install --global --no-fund --no-audit \
      "$(node -p "require('./package.json').packageManager")" \
 && pnpm --version

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/configuration/package.json packages/configuration/
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@lcs/api..."
COPY packages/configuration packages/configuration
COPY packages/contracts packages/contracts
COPY apps/api apps/api
# `build` runs `prisma generate`; the generated client is compiled into dist/.
RUN pnpm --filter @lcs/contracts build \
 && pnpm --filter @lcs/api build \
 && pnpm --filter @lcs/api deploy --legacy --prod /out

FROM ${NODE_IMAGE} AS runtime
# Debian security fixes released after the Node base image was published are
# applied here, so the shipped image carries no known fixable OS vulnerability.
# CI rebuilds this stage without cache on every run (see no-cache-filters).
RUN apt-get update \
 && apt-get upgrade -y --no-install-recommends \
 && apt-get install -y --no-install-recommends openssl ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
# The base image ships npm (and yarn) with their own bundled dependencies, such
# as undici, which the image scan flags. Nothing runs them at runtime, so they
# are removed rather than shipped.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
RUN mkdir -p /app/storage && chown node:node /app/storage
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/server.js"]
