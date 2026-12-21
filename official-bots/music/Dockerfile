# Official bot: music. Build context: official-bots/ (as every official bot).
#   docker build -f official-bots/music/Dockerfile official-bots
# Node runs the TypeScript sources directly (type stripping); tsc only checks.
# Debian slim, not Alpine: @livekit/rtc-node ships glibc binaries.

# The visualizer's lyrics fonts (Skia finds them in the system font folder):
# Montserrat ExtraBold and SemiBold (SIL OFL, Latin and Cyrillic), and DejaVu
# Sans Bold for the letters Montserrat lacks (Greek and more). Only
# these three files, not the packages' 25 MB.
FROM node:26.13.0-trixie-slim AS fonts
RUN apt-get update \
 && apt-get install -y --no-install-recommends fonts-montserrat fonts-dejavu-core \
 && mkdir /fonts \
 && cp /usr/share/fonts/truetype/montserrat/Montserrat-ExtraBold.ttf \
       /usr/share/fonts/truetype/montserrat/Montserrat-SemiBold.ttf \
       /usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf \
       /usr/share/doc/fonts-montserrat/copyright /fonts/ \
 && rm -rf /var/lib/apt/lists/*

FROM node:26.13.0-trixie-slim AS build
# The visualization tests draw text.
COPY --from=fonts /fonts /usr/share/fonts/truetype/orbital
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
# ffmpeg for the visualizer's H.264 encoders: jellyfin-ffmpeg, the one build
# with Rockchip MPP (h264_rkmpp, production arm64) as well as NVENC
# (h264_nvenc, amd64 dev) and libx264 (everywhere). It is a separate program
# the bot runs, like NodeLink. The key is pinned by checksum; the package by version.
ARG JELLYFIN_FFMPEG_VERSION=8.1.3-2-trixie
ADD --checksum=sha256:a0cde241ae297fa6f0265c0bf15ce9eb9ee97c008904a59ab367a67d59532839 \
    https://repo.jellyfin.org/jellyfin_team.gpg.key /etc/apt/keyrings/jellyfin.asc
RUN chmod 644 /etc/apt/keyrings/jellyfin.asc \
 && apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && echo "deb [signed-by=/etc/apt/keyrings/jellyfin.asc] https://repo.jellyfin.org/debian trixie main" > /etc/apt/sources.list.d/jellyfin.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends "jellyfin-ffmpeg8=${JELLYFIN_FFMPEG_VERSION}" \
 && rm -rf /var/lib/apt/lists/*
ENV FFMPEG_PATH=/usr/lib/jellyfin-ffmpeg/ffmpeg
# The visualizer reads every frame out of Skia into a fresh buffer (8 MB at
# 1080p). The canvas library's allocator (mimalloc) gives freed memory back
# to the OS after 10 ms, so each frame faulted its 8 MB in again: ~5 ms of a
# 33 ms frame. Keep freed memory for a second instead (src/visual/bench.ts).
ENV MIMALLOC_PURGE_DELAY=1000
COPY --from=fonts /fonts /usr/share/fonts/truetype/orbital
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
