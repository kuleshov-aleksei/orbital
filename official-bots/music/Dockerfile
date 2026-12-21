# Official bot: music. Build context: official-bots/ (as every official bot).
#   docker build -f official-bots/music/Dockerfile official-bots
# Node runs the TypeScript sources directly (type stripping); tsc only checks.
# Debian slim, not Alpine: @livekit/rtc-node ships glibc binaries.
FROM node:26.13.0-trixie-slim AS build
RUN npm install -g pnpm@12.18.0
WORKDIR /app
COPY music/package.json music/pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY music/tsconfig.json ./
COPY music/src ./src
COPY music/test ./test
# Release quality gate: types and unit tests.
RUN pnpm run typecheck && pnpm test
# Runtime dependencies only.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    rm -rf node_modules && pnpm install --frozen-lockfile --prod --store-dir /pnpm/store

FROM node:26.13.0-trixie-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY music/package.json ./
COPY music/src ./src
ARG VERSION=dev
ENV VERSION=${VERSION}
# nobody: no root, nothing written to disk (the container runs read-only).
USER 65534:65534
ENTRYPOINT ["node", "src/main.ts"]
