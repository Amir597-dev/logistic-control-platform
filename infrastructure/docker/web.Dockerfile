# syntax=docker/dockerfile:1.7
# Web image: build from the repository root
#   docker build -f infrastructure/docker/web.Dockerfile -t lcs-web:<release> .

ARG NODE_IMAGE=node:26.9.0-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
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
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@lcs/web..."
COPY packages/configuration packages/configuration
COPY packages/contracts packages/contracts
COPY apps/web apps/web
# Optional: only for hosts with no reverse proxy routing /api/* (see next.config.ts).
ARG API_PROXY_URL=""
ENV API_PROXY_URL=${API_PROXY_URL}
RUN pnpm --filter @lcs/contracts build && pnpm --filter @lcs/web build

FROM ${NODE_IMAGE} AS runtime
# Debian security fixes released after the Node base image was published are
# applied here, so the shipped image carries no known fixable OS vulnerability.
# CI rebuilds this stage without cache on every run (see no-cache-filters).
RUN apt-get update \
 && apt-get upgrade -y --no-install-recommends \
 && apt-get install -y --no-install-recommends tini \
 && rm -rf /var/lib/apt/lists/*
# The base image ships npm (and yarn) with their own bundled dependencies, such
# as undici, which the image scan flags. Nothing runs them at runtime, so they
# are removed rather than shipped.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
# Standalone output keeps the monorepo layout: the server lives in apps/web.
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/web/server.js"]
