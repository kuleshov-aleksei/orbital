# Music bot

Plays music into voice rooms. `/play <search or link>` joins the voice room of the person who asked and plays, or adds to the queue: a search goes to YouTube, a link to the service it points to (YouTube, YouTube Music, SoundCloud, Spotify, Bandcamp, Deezer, Apple Music, Twitch…; links of services without their own audio are matched to YouTube by NodeLink). Written in Rust.

| Command | |
|---|---|
| `/play <query>` | First search result, or the linked song; a playlist link adds the whole playlist (the queue holds 100 songs) |
| `/skip`, `/pause`, `/resume` | Only people in the bot's voice room |
| `/stop` | Clears the queue and leaves the room. Only people in the bot's voice room |
| `/queue` | The song playing and the next ten, shown only to the caller |

- One voice room at a time (a bot can't be in two). While it plays, `/play` from another room is refused.
- "Now playing" goes to the text channel where the song was asked for. Errors and "nothing found" are shown only to the caller.
- It leaves after 2 minutes with nothing to play, or 30 s after the last person (bots don't count) left the room.
- People see it as deafened: it never hears the room (it doesn't ask for `listen_voice`).

## Approvals

| | |
|---|---|
| Intents | `interactions`; `voice_states` (to find the caller's room, and to leave an empty room) |
| Permissions | `view_room`, `send_messages`, `connect`, `speak` |

`connect` and `speak` never reach a bot through `@everyone` ([BOTS.md §7.9](../../docs/specs/BOTS.md)): ask for them when creating the bot, or grant them per room with an overwrite.

The visualizer (off by default) also needs `screenshare`. Without it the bot logs that the visualizer wasn't published and plays audio only.

## Environment

Compose passes the `VISUALIZER*` settings from `MUSIC_VISUALIZER*` in `.env`, except where noted.

| Variable | Default | |
|---|---|---|
| `ORBITAL_URL` | `http://backend:8080` | The Orbital server |
| `ORBITAL_BOT_TOKEN` | | The bot token (`MUSIC_BOT_TOKEN` in `.env`). Empty: the bot logs why and idles |
| `NODELINK_URL` | | NodeLink, e.g. `http://10.0.0.5:3000`. Empty: the bot idles. In dev, compose defaults to its own |
| `NODELINK_PASSWORD` | | NodeLink's server password, the same on both sides. Empty: the bot idles |
| `VISUALIZER` | `0` | `1` streams a music visualization as the bot's screen share |
| `VISUALIZER_SIZE` | `1920x1080` | Its size, `WIDTHxHEIGHT` |
| `VISUALIZER_FPS` | `30` | Its frame rate, 10 to 60 |
| `VISUALIZER_BITRATE` | `8000000` | Its bitrate, bits/s |
| `VISUALIZER_ENCODER` | `libx264` | `h264_rkmpp`, `h264_nvenc` or `libx264` (see below; set by the compose overrides) |
| `VISUALIZER_GOP_S` | `1` | Seconds between keyframes: the longest a new viewer waits for a picture. Not passed by compose |
| `VISUALIZER_STYLE` | | `silk`, `stage`, `vinyl` or `tunnel`: always that scene. Empty: see "Scenes". `waveform`, an older name, means `silk` |
| `VISUALIZER_LYRICS` | `1` | `0` never looks lyrics up. Lookups send the song's title and artist to Deezer and LRCLIB (the bot's privacy page says so) |
| `VISUALIZER_SOFTWARE_GL` | `0` | `1` draws on the CPU when there is no GPU, for checks. Not passed by compose |
| `FFMPEG_PATH` | image: `/usr/lib/jellyfin-ffmpeg/ffmpeg` | The ffmpeg binary |

The LiveKit URL comes from the server (`POST /rooms/{id}/voice`): it is `LIVEKIT_BOT_URL` if set, else `LIVEKIT_URL`. The bot's container must reach it. In production LiveKit runs on the host network, so either the public `wss://` URL works, or set `LIVEKIT_BOT_URL=ws://172.31.240.1:7880` (the host, as seen from `orbital-network`). In dev, set `LIVEKIT_BOT_URL=ws://host.docker.internal:7880`.

## How it works

```
/play ──► bot ── loadtracks ──► NodeLink ──► YouTube, SoundCloud, …
           │ ◄── loadstream: PCM 48 kHz stereo ──┘
           ├── audio ──► LiveKit (source: microphone)
           └── shaders on the GPU ──► ffmpeg (H.264) ──► LiveKit (source: screen share)
```

- **NodeLink** ([PerformanC/NodeLink](https://github.com/PerformanC/NodeLink), GPL-3.0) runs unmodified in its own container, called over HTTP, so the bot isn't a derivative work. Measurements and traps: [docs/specs/AUDIO_BOTS.md](../../docs/specs/AUDIO_BOTS.md).
- **Pacing:** the bot reads PCM no faster than LiveKit's 200 ms queue drains, so the NodeLink stream is read at real time (1.5 Mbit/s between the two hosts).
- **Pause** stops reading; the held stream survives a few minutes. After 4 minutes the bot drops it and reopens it at the position on `/resume` (slow on long tracks: NodeLink seeks ~0.5 s per minute of position).
- **Broken streams:** NodeLink sometimes closes a long track early. Unless the position is within 3 s of the end, the bot reopens it there, twice at most, then skips the song. After 30 s of good playback the count starts over.
- **Reconnects:** LiveKit drops are retried with a new token. A kick, the room deleted or losing `connect` stops the music. After a gateway reconnect the server has taken the bot out of voice; it rejoins the same room and goes on.
- **Threads:** audio and network run on Tokio. One plain thread owns the GPU, and ffmpeg has its own, so drawing can't hold up the sound. If the GPU or ffmpeg fails, the visualizer turns off and the music goes on.

### Scenes

`silk` is folds of silk without lyrics; `stage` (light beams), `vinyl` (a record) and `tunnel` (a steady flight through the central opening of a 3D Menger sponge, with colors that pulse on the beat) show timed lyrics, word by word where the provider times words. **A song keeps its scene to the end**, with one exception:

- While its lyrics are being looked up, a song starts on `silk`. If timed lyrics arrive, it switches once, to another of these three than the last song with lyrics had. If there are none, or the lookup fails or times out, it stays on `silk`.
- Without a lookup (live streams, `VISUALIZER_LYRICS=0`) it gets one scene at the start, another than the last song's.

Lyrics are looked up only while someone watches, once per song; the last answers are remembered.

**It draws only while someone watches.** The share stays published, but drawing and ffmpeg pause until a viewer's client says it is watching (`viewers.rs`, the `screen_viewer` data packets every Orbital client sends the sharer), and again 5 s after the last viewer leaves. The first picture comes about 1 s after clicking watch. Every 5 s a line says how it keeps up: `visualizer (h264_rkmpp, vinyl): 30.0 fps, … late 0, busy 0`.

The fonts have Latin, Cyrillic and Greek letters. Chinese, Japanese and Korean ones leave gaps.

### GPU and encoder

Without a GPU the bot plays audio only, and logs why.

| `VISUALIZER_ENCODER` | Where | Notes |
|---|---|---|
| `h264_rkmpp` | Production, Orange Pi 5 Pro (RK3588S) | Mali GPU and Rockchip's hardware encoder. Needs the Rockchip vendor kernel, libmali on the host and `docker/docker-compose.music-rkmpp.yml` ([DEPLOYMENT.md](../../docs/DEPLOYMENT.md)) |
| `h264_nvenc` | Dev machine with an NVIDIA GPU | Needs the NVIDIA Container Toolkit. `make bots-up` adds `docker-compose.dev.nvenc.yml` when Docker has the `nvidia` runtime |
| `libx264` | Default and fallback | Software, too slow for 1080p on the Orange Pi |

At startup the bot test-encodes a few frames. If that fails, it logs ffmpeg's error and uses `libx264`; if that fails too, it plays audio only.

ffmpeg comes from [jellyfin-ffmpeg](https://github.com/jellyfin/jellyfin-ffmpeg) (version pinned in the Dockerfile): the one build with Rockchip MPP, NVENC and libx264 on both arm64 and amd64. The bot runs it as a separate program; it is GPL, and linking it would make the combined program GPL too.

| If it fails | |
|---|---|
| `visualizer off … no GPU here, only llvmpipe` | The lines above it say what each attempt answered. On the Orange Pi, Mali's library wasn't used: `MUSIC_LIBMALI_DIR` is its folder on the host. With NVIDIA, `docker info` must list the `nvidia` runtime, and `NVIDIA_DRIVER_CAPABILITIES` must include `graphics` |
| `h264_rkmpp doesn't work here` | A device or group is missing |
| `loadstream 500 …` | NodeLink couldn't open the song: look at its own log |
| `lyrics lookup failed … timed out` | NodeLink got no answer from the lyrics providers in 20 s. The song stays on `silk` |
| The build stops in `webrtc-sys` | It needs GitHub (LiveKit's prebuilt WebRTC, 160 MB) and clang 21, which the Dockerfile takes from trixie-backports |

## NodeLink

In production it runs on a host of its own, from `docker/docker-compose.nodelink.yml`; dev has its own copy in `docker-compose.dev.yml`. Both are hardened the same way:

- Pinned by tag and digest. Before upgrading, read AUDIO_BOTS.md §4: env var names change between releases, and hibernation must stay off.
- Read-only root, `cap_drop: ALL`, `no-new-privileges`, the image's unprivileged `node` user (the image's own entry runs npm as root). It writes only to four small tmpfs mounts: `/tmp` (its sockets), `/app/.nodelink`, `/app/.cache` (track cache, lost on restart) and `/app/plugins`.
- The `http`, `rss` and `local` sources are off: they would fetch any URL (or file) a user names. Metrics are off. Pandora and Yandex Music are off too: they need accounts we don't have, so they only log errors at startup.
- It speaks plain HTTP, so in production it publishes no port: an nginx container next to it (`docker/nginx-nodelink.conf.template`) serves it over HTTPS, checks the password first and passes on only the endpoints the bot uses. In dev it is on the `music` network with only the bot, with no published port.

## Outside services

The music services named above (through NodeLink), and `cipher.kikkia.dev`, a third-party service NodeLink uses for YouTube signatures. NodeLink also checks most of its sources once at startup. Requests come from the host NodeLink runs on, not from users. Its privacy policy: `frontend/src/components/legal/bots/MusicPolicy.vue` (`/legal/bots/music`).

## Run it locally

1. `make dev` (backend on `:8080`), with LiveKit (`docker compose -f docker-compose.dev.yml up -d livekit`).
2. Settings → Developer → New bot ("Music", intents and permissions above, privacy policy link `https://<server>/legal/bots/music`; links must be https, so leave it empty on a plain-http dev server). Copy the token.
3. Admin → Bots: approve it, then "Mark as official".
4. In `.env`: `MUSIC_BOT_TOKEN=<token>`, `NODELINK_PASSWORD=<openssl rand -hex 32>`, `LIVEKIT_BOT_URL=ws://host.docker.internal:7880`, and `MUSIC_VISUALIZER=1` with an NVIDIA GPU; restart `make dev`, then `make bots-up`. Logs: `docker logs -f orbital-bot-music`. To use a NodeLink on another host, set `NODELINK_URL` and its password.
5. Join a voice room, then in a text channel: `/play lofi hip hop`.

## Development

```bash
cargo clippy --release --all-targets -- -D warnings   # also in make lint
cargo test --release                                  # also in make test-official-bots
cargo run --release -- bench --scene vinyl --at 9 --png frame.png   # look at a frame; Mesa draws it on the CPU without a GPU
make music-check      # real songs through NodeLink and the dev LiveKit: pacing, pause, skip, leave
make visual-check     # the same, watching the screen share
```

- The tests use a fake NodeLink, Orbital API, voice connection and ffmpeg: nothing calls a real service. Building the image runs the lints and tests too; PR CI doesn't.
- Run both `make` checks after changing `voice.rs`, `player.rs`, `src/visual/` or the `livekit` version: the unit tests can't see that layer.
- Needs clang 21 or newer as `clang++` (or `CXX`), `libglib2.0-dev`, and the fonts `fonts-montserrat` and `fonts-dejavu-core`. In the sandbox, `scripts/sandbox-setup.sh` installs them.
- The first build downloads LiveKit's prebuilt WebRTC from GitHub; `target/` grows to about 2 GB. `LK_CUSTOM_WEBRTC` points it at an unpacked copy instead.
- `reqwest` and `tokio-tungstenite` stay on the versions the `livekit` crate uses: newer ones bring a second TLS provider, and the bot then panics on `wss://`.
- `src/visual/`: `visualizer.rs` is the drawing thread, `show.rs` decides what is on, `scene.rs` picks the scene, `captions.rs` places the words, `render.rs` runs the shaders. The shaders are our own: most of Shadertoy is CC BY-NC-SA, which doesn't fit the bot's MIT licence, so take ideas from there, not code.

### Checking a machine's GPU

`scripts/live-check.sh` runs the image, locked down as in production, in a made-up LiveKit room, so nobody in Orbital sees or hears it. From the repo root:

```bash
docker build -t orbital-bot-music-check official-bots/music
official-bots/music/scripts/live-check.sh bench stage   # only draws and encodes; also silk, vinyl, tunnel
official-bots/music/scripts/live-check.sh rkmpp         # Orange Pi, through LiveKit; nvenc for NVIDIA, none without a GPU
```

It uses the dev LiveKit's keys. In production, first export the real ones:

```bash
export LIVEKIT_API_KEY="$(grep '^LIVEKIT_API_KEY=' /opt/orbital/.env | cut -d= -f2-)"
export LIVEKIT_API_SECRET="$(grep '^LIVEKIT_API_SECRET=' /opt/orbital/.env | cut -d= -f2-)"
```

Results on the Orange Pi: [docs/notes/VISUAL_GPU_SPIKE.md](../../docs/notes/VISUAL_GPU_SPIKE.md).
