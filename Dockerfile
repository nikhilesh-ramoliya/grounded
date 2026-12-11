# Render's free web service. Local development still uses docker-compose.yml.
# The browser talks to Next. Next proxies /api to the API on 127.0.0.1:4000.

FROM node:22-bookworm-slim AS web

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable

WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN pnpm install --frozen-lockfile --filter @grounded/web...

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web

ARG API_INTERNAL_URL=http://127.0.0.1:4000
ENV API_INTERNAL_URL=$API_INTERNAL_URL
RUN pnpm --filter @grounded/web build

FROM node:22-bookworm-slim AS api

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable

WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/prisma.config.ts apps/api/
COPY apps/api/prisma apps/api/prisma
COPY apps/web/package.json apps/web/package.json
RUN pnpm install --frozen-lockfile --filter @grounded/api...

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api

FROM node:22-bookworm-slim

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV API_INTERNAL_URL=http://127.0.0.1:4000

RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

COPY --from=api --chown=node:node /repo /repo
COPY --from=web --chown=node:node /repo/apps/web/.next/standalone /app
COPY --from=web --chown=node:node /repo/apps/web/.next/static /app/apps/web/.next/static
COPY --from=web --chown=node:node /repo/apps/web/public /app/apps/web/public
COPY --chown=node:node docker/render-entrypoint.sh /entrypoint.sh
RUN chmod 755 /entrypoint.sh

USER node
EXPOSE 3000
CMD ["sh", "/entrypoint.sh"]
