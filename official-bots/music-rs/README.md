# Music bot in Rust (in progress)

The replacement for the Node bot in [`../music`](../music/README.md): it draws the visualizer with shaders on the GPU, which is what lets the Orange Pi hold 1080p30. It doesn't play music yet. Plan, decisions and measurements: [docs/notes/VISUAL_GPU_SPIKE.md](../../docs/notes/VISUAL_GPU_SPIKE.md).

So far it has two test commands:

| Command | |
|---|---|
| `bench` | Draws the test scene, optionally encodes it, and reports the times. `bench --help` lists the options |
| `check publish`, `check listen` | Sends the scene and a tone through a real LiveKit, and measures what arrives. Use `scripts/live-check.sh`, which starts both |

## On the Orange Pi

From the repo root, while no music is playing. It uses a made-up room, so nobody in Orbital sees or hears it.

```bash
time docker build -t orbital-bot-music-rs official-bots/music-rs

# The keys LiveKit runs with
export LIVEKIT_API_KEY="$(grep '^LIVEKIT_API_KEY=' /opt/orbital/.env | cut -d= -f2-)"
export LIVEKIT_API_SECRET="$(grep '^LIVEKIT_API_SECRET=' /opt/orbital/.env | cut -d= -f2-)"
official-bots/music-rs/scripts/live-check.sh rkmpp
```

It passes when the listener gets 30 fps in even steps, unbroken sound and a real picture. The listener decodes the video on the CPU, on cores of its own choice, so watch the `[bot]` lines for the bot's cost.

| If it fails | |
|---|---|
| `renderer:` names llvmpipe | Mali's library wasn't used: the lines above it say what each attempt answered. `MUSIC_LIBMALI_DIR` is its folder on the host |
| `joining ws://…` fails | LiveKit isn't at `LIVEKIT_URL` (default `ws://127.0.0.1:7880`), or the keys are not its own |
| The build stops in `webrtc-sys` | It needs GitHub (LiveKit's prebuilt WebRTC) and clang 21, which the Dockerfile takes from trixie-backports |

## Development

```bash
cargo clippy --release --all-targets -- -D warnings
cargo test --release
cargo run --release -- bench --png frame.png        # look at a frame; Mesa draws it on the CPU without a GPU
scripts/live-check.sh                               # needs the image and the dev LiveKit
```

- Needs clang 21 or newer as `clang++` (or `CXX`), and `libglib2.0-dev`. In the sandbox, `scripts/sandbox-setup.sh` installs both.
- The first build downloads LiveKit's prebuilt WebRTC; `target/` grows to about 2 GB.
- `src/visual/encode.rs` runs ffmpeg as a separate program (`FFMPEG_PATH`). It is GPL; linking it would make the combined program GPL too.
