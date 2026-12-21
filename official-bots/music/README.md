# Music bot

Plays music into voice rooms. `/play <search or link>` joins the voice room of the person who asked and plays, or adds to the queue: a search goes to YouTube, a link to the service it points to (YouTube, YouTube Music, SoundCloud, Spotify, Bandcamp, Deezer, Apple Music, Twitch…; links of services without their own audio are matched to YouTube by NodeLink).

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

The visualizer (experimental, off by default) also needs `screenshare`. Without it the bot logs that the visualizer wasn't published and plays audio only.

## Environment

| Variable | Default | |
|---|---|---|
| `ORBITAL_URL` | `http://backend:8080` | The Orbital server |
| `ORBITAL_BOT_TOKEN` | | The bot token. Compose passes `MUSIC_BOT_TOKEN` from `.env`. Empty: the bot logs why and idles |
| `NODELINK_URL` | `http://nodelink:3000` | NodeLink |
| `NODELINK_PASSWORD` | | NodeLink's server password, shared with the `nodelink` service (`NODELINK_PASSWORD` in `.env`). Empty: the bot idles |
| `VISUALIZER` | `0` | `1` streams a music visualization as the bot's screen share (compose: `MUSIC_VISUALIZER`) |
| `VISUALIZER_SIZE` | `1920x1080` | Its size, `WIDTHxHEIGHT` (compose: `MUSIC_VISUALIZER_SIZE`) |
| `VISUALIZER_FPS` | `30` | Its frame rate (10–60). Animation is timed, not counted in frames, so it looks the same at any rate. At 1080p60 even NVENC drops frames: moving the pixels into ffmpeg is the limit |
| `VISUALIZER_BITRATE` | `8000000` | Its bitrate, bits/s (compose: `MUSIC_VISUALIZER_BITRATE`) |
| `VISUALIZER_ENCODER` | `libx264` | `h264_rkmpp`, `h264_nvenc`, `libx264` or `webrtc` (see below; compose: `MUSIC_VISUALIZER_ENCODER`, set by the overrides) |
| `VISUALIZER_GOP_S` | `1` | Seconds between keyframes: the longest a new viewer waits for a picture |
| `VISUALIZER_STYLE` | | `waveform`, `stage` or `vinyl`: always that visualization (compose: `MUSIC_VISUALIZER_STYLE`). Empty: a random one per song; songs with timed lyrics alternate between `stage` and `vinyl` |
| `VISUALIZER_LYRICS` | `1` | `0` never looks lyrics up (compose: `MUSIC_VISUALIZER_LYRICS`). Lookups send the song's title and artist to Deezer and LRCLIB (the bot's privacy page says so) |
| `FFMPEG_PATH` | image: `/usr/lib/jellyfin-ffmpeg/ffmpeg` | The ffmpeg binary |

The LiveKit URL comes from the server (`POST /rooms/{id}/voice`): it is `LIVEKIT_BOT_URL` if set, else `LIVEKIT_URL`. The bot's container must reach it. In production LiveKit runs on the host network, so either the public `wss://` URL works, or set `LIVEKIT_BOT_URL=ws://172.31.240.1:7880` (the host, as seen from `orbital-network`). In dev, set `LIVEKIT_BOT_URL=ws://host.docker.internal:7880`.

## How it works

```
/play ──► bot ── loadtracks ──► NodeLink ──► YouTube, SoundCloud, …
           │ ◄── loadstream: PCM 48 kHz stereo ──┘
           └── @livekit/rtc-node AudioSource ──► LiveKit (source: microphone)
```

- **NodeLink** ([PerformanC/NodeLink](https://github.com/PerformanC/NodeLink), GPL-3.0) runs unmodified in its own container, called over HTTP, so the bot isn't a derivative work. Measurements and traps: [docs/specs/AUDIO_BOTS.md](../../docs/specs/AUDIO_BOTS.md).
- **Pacing:** the bot reads PCM no faster than LiveKit's 200 ms source queue drains, so the NodeLink stream is read at real time.
- **Pause** stops reading; the held stream survives a few minutes. After 4 minutes the bot drops it and reopens it at the position on `/resume` (slow on long tracks: NodeLink seeks ~0.5 s per minute of position).
- **Broken streams:** NodeLink sometimes closes a long track early. Unless the position is within 3 s of the end, the bot reopens it there (twice at most), then skips the song.
- **Visualizer** (`src/visual/`, with `VISUALIZER=1`): every 20 ms frame the bot writes is also posted to a worker thread. The worker keeps the last ~1.4 s of audio and runs a 30 fps clock (`VISUALIZER_FPS`). For each frame it analyses the audio at the listeners' playhead (written minus the 200 ms queue) with `analysis.ts`, the step every visualization shares: an FFT over a 2048-sample Hann window, giving 64 log-spaced bands, bass/mid/treble, RMS, spectral flux, beats, and a zero-crossing-aligned waveform. It then draws one visualization with Skia (`@napi-rs/canvas`) and copies the RGBA pixels into one of three shared frame slots (`slots.ts`). A second worker, the feeder (`feeder.ts`), pipes each slot to ffmpeg, which encodes H.264 (`encoder.ts`), and hands the slot back once ffmpeg has it; with no slot free, the frame is skipped before it is drawn. The pipe has a thread of its own because an 8 MB frame goes through it in 64 KiB chunks: on the render thread those waited behind every draw and starved ffmpeg. The access units come back on ffmpeg's stdout (`annexb.ts` splits them), the feeder posts them to the main thread, and the main thread hands them to LiveKit through a pre-encoded source (`encoded-source.ts`), published as a screen share. LiveKit sends them without re-encoding. Each song picks a visualization and palette (`visualizations.ts`): `waveform.ts`, a pair of flowing silk ribbons shaped by the audio waveform, with bass-driven folds, treble highlights, beat-triggered sparks and a row of spectrum bars, or `stage.ts`, a concert backdrop (aurora, light rays, a warp starfield, beat shockwaves, a mirrored spectrum) with the song's title and its **lyrics karaoke-style**. While someone watches, the bot asks NodeLink for the song's timed lyrics once (`lyrics.ts`, `/v4/loadlyrics`). Word-timed lyrics light up word by word (a colour wipe and a pop); line-timed ones light whole lines; plain text is ignored. Between lines the sung line stays up; the title shows only before the first line or without lyrics. Forcing `waveform` skips lyrics lookup and keeps the ribbons for every track. In automatic mode a song with timed lyrics gets either `stage` or `vinyl` (a spinning record with a radial spectrum, large left-aligned lyrics and a progress equalizer), and a new song keeps the current lyric visualization until its lyrics lookup answers. The fonts (Montserrat, DejaVu Sans Bold for other scripts) are copied into the image. Late frames are skipped, never queued; so is a frame ffmpeg isn't ready for. The stats line every 5 s names the visualization: `visualizer (h264_rkmpp, waveform): 30 fps, …`. **It renders only while someone watches:** the share stays published, but the worker and ffmpeg are paused until a viewer's client says it is watching (`viewers.ts`, the `screen_viewer` data packets every Orbital client sends the sharer), and pause again 5 s after the last viewer leaves. A viewer sees the first picture about 1 s after clicking watch.

### Visualizer encoders

| `VISUALIZER_ENCODER` | Where | Notes |
|---|---|---|
| `h264_rkmpp` | Production, Orange Pi 5 Pro (RK3588S) | Rockchip MPP hardware encoder; takes the RGBA frames directly. Needs the Rockchip vendor kernel (`/dev/mpp_service`) and `docker/docker-compose.music-rkmpp.yml` (devices, groups, 2 CPUs) |
| `h264_nvenc` | Dev machine with an NVIDIA GPU | NVENC; needs the NVIDIA Container Toolkit. `make bots-up` adds `docker-compose.dev.nvenc.yml` when Docker has the `nvidia` runtime |
| `libx264` | Anywhere (default, fallback) | Software. 720p60 takes ~1.3 cores, 1080p60 ~1.8 cores and drops frames (the default is 30 fps) |
| `webrtc` | Comparison only | rtc-node's own software VP8 encoder (raw frames in, no ffmpeg) |

At startup the bot test-encodes a few frames with the configured encoder (once per process). If it fails (no GPU or devices, a driver mismatch), the bot logs ffmpeg's error and uses `libx264`; if that fails too, it plays audio only.

The pre-encoded source uses the FFI of `@livekit/rtc-ffi-bindings`, which rtc-node 1.2.4 doesn't wrap yet. The bindings are pinned to the exact version rtc-node depends on (a test checks it), so only one native module loads. **When upgrading rtc-node, pin the bindings to its new dependency**, then run `make visual-check`.

ffmpeg comes from [jellyfin-ffmpeg](https://github.com/jellyfin/jellyfin-ffmpeg) (repo.jellyfin.org, version pinned in the Dockerfile): the one build with Rockchip MPP, NVENC and libx264 on both arm64 and amd64. Like NodeLink, it is a separate program the bot runs.
- **Reconnects:** LiveKit drops are retried with a new token. A kick, the room deleted or losing `connect` stops the music. After a gateway reconnect the server has taken the bot out of voice; it rejoins the same room and goes on.

## NodeLink hardening (both compose files)

- Pinned by tag and digest. Before upgrading, read AUDIO_BOTS.md §4: env var names change between releases, and hibernation must stay off.
- Read-only root, `cap_drop: ALL`, `no-new-privileges`, the image's unprivileged `node` user (the image's own entry runs npm as root). It writes only to four small tmpfs mounts: `/tmp` (its sockets), `/app/.nodelink`, `/app/.cache` (track cache, lost on restart) and `/app/plugins`.
- On its own `music` network with only the bot: nothing it fetches can reach the backend, Meilisearch or other services. No published port.
- The `http`, `rss` and `local` sources are off: they would fetch any URL (or file) a user names. Metrics are off. Pandora and Yandex Music are off too: they need accounts we don't have, so they only log errors at startup.
- Production runs both containers only with `COMPOSE_PROFILES=music` in `.env`; dev starts them with `make bots-up`.

## Outside services

The music services named above (through NodeLink), and `cipher.kikkia.dev`, a third-party service NodeLink uses for YouTube signatures. NodeLink also checks most of its sources once at startup. Requests come from the server, not from users. Its privacy policy: `frontend/src/components/legal/bots/MusicPolicy.vue` (`/legal/bots/music`).

## Run it locally

1. `make dev` (backend on `:8080`), with LiveKit (`docker compose -f docker-compose.dev.yml up -d livekit`).
2. Settings → Developer → New bot ("Music", intents and permissions above, privacy policy link `https://<server>/legal/bots/music`; links must be https, so leave it empty on a plain-http dev server). Copy the token.
3. Admin → Bots: approve it, then "Mark as official".
4. In `.env`: `MUSIC_BOT_TOKEN=<token>`, `NODELINK_PASSWORD=<openssl rand -hex 32>`, `LIVEKIT_BOT_URL=ws://host.docker.internal:7880`; restart `make dev`, then `make bots-up`. Logs: `docker logs -f orbital-bot-music`.
5. Join a voice room, then in a text channel: `/play lofi hip hop`.

Tests: `pnpm test` and `pnpm run typecheck` here, or `make test-official-bots` / `make lint`. They use a fake NodeLink, a fake Orbital API and a fake voice connection; nothing calls a real service.

Live media check: `make music-check` (needs the dev LiveKit running and internet access). It starts a throwaway NodeLink from the dev compose service and runs `scripts/media-check.ts`: the bot's own voice, player and NodeLink code against the real LiveKit, with a listener that checks real-time pacing, pause, resume, skip and leaving. The Orbital API is faked, so it needs no backend. Run it after changing `src/voice.ts`, `src/player.ts` or the rtc-node version: the unit tests can't see that layer.

Visualizer check: `make visual-check` (same needs). It builds the bot image and runs the bot side (`scripts/visual-check.ts --role bot`) in it, with the production limits (2 CPUs, 512 MB, read-only, as `nobody`). A listener in a second process acts as a viewer: it checks no frames come before it says it is watching, sends the `screen_viewer` "join" and times the first picture, measures the frames it receives, checks it decodes H.264, saves three frames as PNG (the path is printed), then sends "leave" and checks the frames stop. The bot side checks it stays paused (and its CPU) until then, and pauses again after the leave. Both print the WebRTC encoder and decoder stats. The check fails if the bot fell back to another encoder than the one asked for. In the sandbox 1080p30 passes with libx264 (Dec 2026: waveform, 31 fps received, render p95 15 ms); for 60 fps use `VISUALIZER_SIZE=960x540`. `VISUALIZER_STYLE=waveform` skips lyrics lookup just as in production so captions cannot switch it to Stage. `VISUALIZER_STYLE=stage` or `VISUALIZER_STYLE=vinyl` checks a lyrics visualization (the bot logs `lyrics timed by words|lines`); `MUSIC_CHECK_QUERY` picks the songs. NodeLink can't reach Deezer or LRCLIB from the sandbox (it resolves names itself), so there only YouTube captions come back.

Benchmark, no LiveKit needed, runs in the deployed container: `docker exec orbital-bot-music-1 node src/visual/bench.ts --size 1920x1080` draws 300 frames of each visualization on synthetic audio (with lyrics) and prints draw, readback and copy times against the frame budget. `--encoder h264_rkmpp` (or another) also runs the frames through the feeder and ffmpeg at `--fps` and reports the frame rate out; `--style NAME` picks one visualization; `--layers` times each layer of a scene, to find what costs. The budget at 30 fps is 33 ms for draw + readback + copy; keep each visualization's p95 well under it on the slowest machine it runs on.

| Machine | Command |
|---|---|
| Dev with an NVIDIA GPU | `make visual-check` (picks NVENC when Docker has the `nvidia` runtime) |
| Orange Pi 5 Pro | `VISUAL_CHECK_DEVICES=rkmpp make visual-check` (adds the MPP devices and the `video`/`render` groups) |
| No GPU | `make visual-check` (libx264) |

Other settings: `VISUALIZER_SIZE`, `VISUALIZER_BITRATE`, `VISUALIZER_ENCODER`, `VISUALIZER_GOP_S`, `VISUAL_CHECK_CPUS`, `VISUAL_CHECK_SECONDS`, e.g. `VISUALIZER_SIZE=1280x720 make visual-check`.
