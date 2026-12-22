# Music bot in Rust

The replacement for the Node bot in [`../music`](../music/README.md): the same commands and settings, but it draws the visualizer with shaders on the GPU, which is what lets the Orange Pi hold 1080p30. Both folders exist until the trial on the Pi has passed. Plan, decisions and measurements: [docs/notes/VISUAL_GPU_SPIKE.md](../../docs/notes/VISUAL_GPU_SPIKE.md).

What differs from the Node bot:

- **Three new scenes:** `silk` (no lyrics), `stage` and `vinyl` (both with timed lyrics). `VISUALIZER_STYLE` pins one; `waveform` still works and means `silk`.
- **No GPU, no visualizer:** the bot then plays audio only, and logs why. `VISUALIZER_SOFTWARE_GL=1` draws on the CPU anyway, for checks.
- `VISUALIZER_ENCODER` is `h264_rkmpp`, `h264_nvenc` or `libx264` (also the fallback); `webrtc` is gone.
- A long mix is no longer given up at its third broken stream: breaks more than 30 s apart don't add up.

## Try it on a dev machine

In your dev Orbital, in place of the Node bot. It needs `make dev` and the same `.env` lines as the Node bot (`MUSIC_BOT_TOKEN`, `NODELINK_PASSWORD`, `LIVEKIT_BOT_URL`: [../music/README.md](../music/README.md)):

```bash
MUSIC_VISUALIZER=0 MUSIC_BOT=rust make bots-up   # sound only, no GPU needed
MUSIC_VISUALIZER=1 MUSIC_BOT=rust make bots-up   # with the visualizer, on an NVIDIA GPU
docker logs -f orbital-bot-music
make bots-up                                     # back to the Node bot
```

The visualizer needs the [NVIDIA Container Toolkit](../../docs/DEVELOPMENT.md); the log should say `with h264_nvenc, drawn by` your card. The GPU alone, without Orbital:

```bash
docker build -t orbital-bot-music-rs official-bots/music-rs
official-bots/music-rs/scripts/live-check.sh bench stage   # draws and encodes; also silk, vinyl
official-bots/music-rs/scripts/live-check.sh nvenc         # through the dev LiveKit, in a made-up room
```

This says nothing about speed on the Orange Pi: its GPU and encoder are different.

## Trial on the Orange Pi

**1. Build and check**, from the repo root, while no music is playing. The checks use a made-up room, so nobody in Orbital sees or hears them.

```bash
time docker build -t orbital-bot-music-rs official-bots/music-rs

# The keys LiveKit runs with
export LIVEKIT_API_KEY="$(grep '^LIVEKIT_API_KEY=' /opt/orbital/.env | cut -d= -f2-)"
export LIVEKIT_API_SECRET="$(grep '^LIVEKIT_API_SECRET=' /opt/orbital/.env | cut -d= -f2-)"
official-bots/music-rs/scripts/live-check.sh rkmpp

# How long each scene takes to draw
for scene in silk stage vinyl; do official-bots/music-rs/scripts/live-check.sh bench $scene; done
```

**2. Swap it in** for the Node bot (same token, never both at once):

```bash
cp docker/docker-compose.music-rs.yml /opt/orbital/
cd /opt/orbital
export COMPOSE_FILE=docker-compose.yml:docker-compose.music-rkmpp.yml:docker-compose.music-rs.yml
docker compose up -d --no-deps bot-music
docker compose logs -f bot-music
```

The log should say `drawn by Mali-G610` and `with h264_rkmpp`. Play music and watch the bot's screen share: every 5 s a line says how it keeps up. The goal is 30.0 fps with `late 0, busy 0`, in every scene, and an hour of music without a dropout. A deploy during the trial brings the Node bot back; run this step again after it.

**Back to the Node bot:**

```bash
cd /opt/orbital && unset COMPOSE_FILE && docker compose up -d --no-deps bot-music
```

| If it fails | |
|---|---|
| `visualizer off … no GPU here, only llvmpipe` | Mali's library wasn't used: the lines above it say what each attempt answered. `MUSIC_LIBMALI_DIR` is its folder on the host |
| The same on an NVIDIA machine | The container got no OpenGL driver: `docker info` must list the `nvidia` runtime, and `NVIDIA_DRIVER_CAPABILITIES` must include `graphics` |
| `h264_rkmpp doesn't work here` | A device or group is missing; it falls back to libx264, which is too slow for 1080p here |
| `joining ws://…` fails in the check | LiveKit isn't at `LIVEKIT_URL` (default `ws://127.0.0.1:7880`), or the keys are not its own |
| The build stops in `webrtc-sys` | It needs GitHub (LiveKit's prebuilt WebRTC, 160 MB) and clang 21, which the Dockerfile takes from trixie-backports |

## Development

```bash
cargo clippy --release --all-targets -- -D warnings
cargo test --release
cargo run --release -- bench --scene vinyl --at 9 --png frame.png   # look at a frame; Mesa draws it on the CPU without a GPU
scripts/music-check.sh            # real songs through NodeLink and the dev LiveKit: pacing, pause, skip, leave
scripts/music-check.sh visual     # the same, watching the screen share
scripts/live-check.sh             # the image, locked down as in production
```

- Needs clang 21 or newer as `clang++` (or `CXX`), `libglib2.0-dev`, and the fonts `fonts-montserrat` and `fonts-dejavu-core`. In the sandbox, `scripts/sandbox-setup.sh` installs them.
- The first build downloads LiveKit's prebuilt WebRTC from GitHub; `target/` grows to about 2 GB. `LK_CUSTOM_WEBRTC` points it at an unpacked copy instead.
- `src/visual/encode.rs` runs ffmpeg as a separate program (`FFMPEG_PATH`). It is GPL; linking it would make the combined program GPL too.
- `src/visual/`: `visualizer.rs` is the drawing thread, `show.rs` decides what is on, `captions.rs` places the words, `render.rs` runs the shaders.
