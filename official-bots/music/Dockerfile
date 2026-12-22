# Official bot: music (README.md). Build context: this folder.
#   docker build -t orbital-bot-music official-bots/music
# The visualizer's fonts: Montserrat (SIL OFL, Latin and Cyrillic), and DejaVu
# Sans Bold for the letters it lacks (Greek and more). Only these files, not
# the packages' 25 MB.
FROM debian:trixie-slim AS fonts
RUN apt-get update \
 && apt-get install -y --no-install-recommends fonts-montserrat fonts-dejavu-core \
 && mkdir /fonts \
 && cp /usr/share/fonts/truetype/montserrat/Montserrat-ExtraBold.ttf \
       /usr/share/fonts/truetype/montserrat/Montserrat-SemiBold.ttf \
       /usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf \
       /usr/share/doc/fonts-montserrat/copyright /fonts/ \
 && rm -rf /var/lib/apt/lists/*

FROM rust:1-trixie AS build
# LiveKit's crate compiles C++ with clang (21 or newer: from backports, trixie
# has 19) against the glib headers, and downloads its prebuilt WebRTC from GitHub.
RUN echo "deb http://deb.debian.org/debian trixie-backports main" > /etc/apt/sources.list.d/backports.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends libglib2.0-dev clang-21/trixie-backports \
 && rm -rf /var/lib/apt/lists/* \
 && rustup component add clippy
ENV CXX=clang++-21
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
# The dependencies in a layer of their own: they take most of the build, and
# only change with Cargo.lock.
RUN mkdir src && echo 'fn main() {}' > src/main.rs \
 && cargo build --locked --release \
 && rm -rf src
# The tests lay text out.
COPY --from=fonts /fonts /usr/share/fonts/truetype/orbital
COPY src ./src
# Release quality gate: lints and unit tests. The touch makes cargo see that
# main.rs changed from the stand-in above.
RUN touch src/main.rs \
 && cargo clippy --locked --release --all-targets -- -D warnings \
 && cargo test --locked --release \
 && cargo build --locked --release

FROM debian:trixie-slim
# OpenGL ES comes from Mesa, or from NVIDIA's driver, which the container
# runtime mounts. On the Orange Pi, Rockchip's libmali is mounted from the host
# and LD_LIBRARY_PATH puts it before Mesa; libdrm2 to libstdc++6 are what it
# links to.
# ffmpeg with Rockchip MPP, NVENC and libx264, for amd64 and arm64. A separate
# program the bot runs (GPL).
ARG JELLYFIN_FFMPEG_VERSION=8.1.3-2-trixie
ADD --checksum=sha256:a0cde241ae297fa6f0265c0bf15ce9eb9ee97c008904a59ab367a67d59532839 \
    https://repo.jellyfin.org/jellyfin_team.gpg.key /etc/apt/keyrings/jellyfin.asc
RUN chmod 644 /etc/apt/keyrings/jellyfin.asc \
 && apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && echo "deb [signed-by=/etc/apt/keyrings/jellyfin.asc] https://repo.jellyfin.org/debian trixie main" > /etc/apt/sources.list.d/jellyfin.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends "jellyfin-ffmpeg8=${JELLYFIN_FFMPEG_VERSION}" \
      libegl1 libgles2 libgbm1 libegl-mesa0 libgl1-mesa-dri \
      libdrm2 libwayland-client0 libwayland-server0 \
      libx11-6 libx11-xcb1 libxcb1 libxcb-dri2-0 libstdc++6 \
 && rm -rf /var/lib/apt/lists/*
ENV FFMPEG_PATH=/usr/lib/jellyfin-ffmpeg/ffmpeg
# Mesa's shader cache: there is nowhere to write it.
ENV MESA_SHADER_CACHE_DISABLE=true
ARG VERSION=dev
ENV VERSION=${VERSION}
COPY --from=fonts /fonts /usr/share/fonts/truetype/orbital
COPY --from=build /app/target/release/orbital-bot-music /usr/local/bin/orbital-bot-music
# nobody: no root, nothing written to disk (the container runs read-only).
USER 65534:65534
ENTRYPOINT ["orbital-bot-music"]
