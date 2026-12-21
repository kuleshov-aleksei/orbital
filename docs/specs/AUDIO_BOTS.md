# Audio bots in voice rooms (spec)

Status: the music bot is built: [`official-bots/music`](../../official-bots/music/README.md) (Node + TypeScript, `@livekit/rtc-node`) with NodeLink in both compose files. A screen share visualizer MVP is in (§6a): FFT analysis, one waveform visualization, H.264 through ffmpeg (NVENC confirmed on dev, rkmpp in production on the Orange Pi; 1080p30 there still to be measured). Off by default. The engine test is done (§5); the platform side (§6) too: bots can join voice ([BOTS.md §7.9](BOTS.md)).

## 1. Goal

Bots that play music (YouTube first) into voice rooms. Later, a Jellyfin bot for our own media. Constraints:

- **No media extraction of our own to maintain.** A yt-dlp + ffmpeg pipeline is ruled out: it runs out of process, so it has no real pause or seek, handles long videos and live streams badly, and needs regular patching.
- **Low ops cost:** few extra containers, little memory.

Bots join voice through the Bot API only (`POST /api/bot/v1/rooms/{id}/voice`); the user paths still refuse bot users ([BOTS.md §7.9](BOTS.md)).

## 2. Architecture

```
YouTube / YT Music / … ──► NodeLink (unmodified, own container)
                             │  GET /v4/loadtracks   search, resolve
                             │  GET /v4/loadstream   raw PCM s16le 48 kHz stereo
                             ▼
                   music bot (Node, official-bots/music)
                     ├─ Orbital Bot API: slash commands, voice join → LiveKit token
                     └─ @livekit/rtc-node AudioSource ◄─ PCM, paced at real time
                                            │
                                            ▼
                                  LiveKit room (MICROPHONE source)
```

- The bot owns the queue and the playback clock. Pause means it stops reading. Seek and resume reopen `loadstream` with `position`. Volume is applied in the bot (or with the `volume` parameter).
- The audio is published with source MICROPHONE, so users get the normal per-user volume slider.
- **License:** NodeLink is GPL-3.0. We run it unmodified as a separate service that the bot calls over HTTP. That makes neither the bot nor Orbital a derivative work, and GPL-3.0 has no network clause (unlike AGPL). A NodeLink fork or plugin that we distribute would have to be GPL. The bot lives in `official-bots/music` (MIT like the rest of Orbital).

## 3. Why NodeLink

How the Lavalink family works: an audio server resolves sources, decodes them in process and encodes 20 ms Opus frames. Only the last step (Koe for Lavalink, `@performanc/voice` for NodeLink) is Discord-specific. Clients such as AquaLink only drive the REST/WS API and never touch audio, so forking a client gains nothing.

| | NodeLink (chosen) | Lavalink (fallback) |
|---|---|---|
| Runtime | Node/TS, ~150–170 MiB measured | JVM, ~300–500 MB |
| Audio out without Discord | Built in: `/v4/loadstream` | Needs our own plugin that pulls each player's frames (`AudioPlayer.provide()`). Unproven whether the plugin API allows it |
| YouTube upkeep | 2 maintainers (1Lucas1apk, Toddy, who also wrote AquaLink) | lavalink-devs org, `youtube-source` plugin |
| Sources | YouTube, YT Music, SoundCloud, Twitch, Spotify, Deezer, Bandcamp, HTTP, HLS… | YouTube (plugin), SoundCloud, Twitch, Bandcamp, Vimeo, HTTP |

The main risk is NodeLink's small team when YouTube breaks. If that becomes a problem, the fallback is Lavalink with a frame-tap plugin and a bridge that publishes Opus frames through the LiveKit Go SDK (`NewLocalSampleTrack` + `WriteSample`).

## 4. NodeLink configuration

Image `ghcr.io/performanc/nodelink:3.10.0`, pinned by digest in both compose files (the full hardened service is there and in [the bot's README](../../official-bots/music/README.md#nodelink-hardening-both-compose-files)), configured only through env vars (names map to `config.default.js` paths):

```yaml
NODELINK_SERVER_HOST: "0.0.0.0"
NODELINK_SERVER_PORT: "3000"
NODELINK_SERVER_PASSWORD: "<secret>"
NODELINK_API_ENABLELOADSTREAMENDPOINT: "true"   # api.enableLoadStreamEndpoint, off by default
NODELINK_CLUSTER_HIBERNATION_ENABLED: "false"   # see trap below
NODELINK_SOURCES_YOUTUBE_CIPHER_URL: "https://cipher.kikkia.dev/api"
```

Sources turned off (the compose files list them): `http`, `rss` and `local` (they would reach internal services or files); `pandora` and `yandexmusic` (they only warn without an account); text-to-speech, which is `flowery`, `google-tts`, `lazypytts` and `pipertts` (off by default, set anyway); and `googledrive`. A key with a dash keeps it in the variable name: `NODELINK_SOURCES_GOOGLE-TTS_ENABLED`.

Lyrics are a separate subsystem: `GET /v4/loadlyrics?encodedTrack=…`. For a YouTube track it fetches the video's captions, then tries `lyrics.preferredSources` and every other enabled provider, stopping early only at word-timed lyrics. We keep three and turn the rest off (`NODELINK_LYRICS_<NAME>_ENABLED=false`), so the providers that see song titles are the ones the bot's privacy page names: `deezer` (anonymous token, word-timed when Deezer has it), `lrclib` (line-timed) and YouTube captions. `NODELINK_LYRICS_PREFERREDSOURCES=deezer,lrclib`. Answers are `{loadType: "lyrics", data: {synced, provider, timing: {granularity}, lines: [{time, duration, text, words?: [{text, timestamp, duration}]}]}}`. Traps: NodeLink rates manual YouTube captions (one segment per line) as `token` granularity; the bot counts a line as word-timed only with two or more words. LRCLIB's fallback is a free-text search whose first hit can be another song: the bot drops lyrics that run past the track or stop before 40 % of it. The visualizer's use: §6a.

Traps found:

- **The upstream sample `docker-compose.yml` names the variable `NODELINK_ENABLELOADSTREAMENDPOINT`**, which does nothing: the endpoint answers 404. The key lives under `api`, so the variable is `NODELINK_API_ENABLELOADSTREAMENDPOINT`.
- **Worker hibernation cuts `loadstream` streams.** By default the worker enters "hibernation mode (Efficiency Mode)" after `NODELINK_CLUSTER_HIBERNATION_TIMEOUTMS` (20 min) without *player* activity. A `loadstream` request doesn't count, so a stream playing at that moment is cut (a real-time read died at 15:17 of a 61-min track). Turn hibernation off.
- **YouTube signatures go through a third-party service** (`cipher.kikkia.dev`), as in the upstream sample. It's an outside dependency for reliability, and the music bot's privacy policy (`/legal/bots/music`) mentions it. Whether playback works without it was not tested.
- **NodeLink ignores `HTTP(S)_PROXY`.** Proxies are set per call site (3.10.0, checked in `dist/`): `sources.youtube.proxies` (YouTube search, streams, cipher service, captions) and the global pool `network.proxy` (`enabled` + `list`, used by the lyrics providers with a proxy hook: lrclib, musixmatch, unison, lrcRed). Both take `http`, `https`, `socks4` or `socks5` URLs with credentials in them (via `proxy-agent`). The deploy compose fills both from one `.env` key, `NODELINK_PROXY_URL` (docs/DEPLOYMENT.md). Traps: env vars map only to keys that exist in `config.default.js`, and `network.proxy` has no default `url`, so `NODELINK_NETWORK_PROXY_URL` is silently ignored: use `NODELINK_NETWORK_PROXY_LIST`. An array env var that isn't JSON is split on commas. With `socks5://`, NodeLink still resolves DNS itself. Deezer lyrics, SoundCloud, Twitch stream fetches (`usher.ttvnw.net`), the other sources and some YouTube fallbacks connect directly. Tested Dec 2026 with a logging SOCKS5 proxy (user/pass): search, `loadstream` and YouTube captions went through it.
- The image has no shell tools beyond busybox, and logs are in UTC.
- **Read-only root needs four tmpfs mounts**: `/tmp` (cluster unix sockets; without it the workers can't talk), `/app/.nodelink` (state), `/app/.cache` (SQLite track cache) and `/app/plugins` (created at startup, else a crash). The `config.ts` write warning that remains is harmless.
- **The image runs `npm run start:dist` as root.** Its `node` user (uid 1000) can run the same command (`node --dns-result-order=ipv4first dist/src/index.js`) with `cap_drop: ALL`.
- **Sources that fetch any URL:** `http`, and `rss` (any `http(s)` URL ending in `.rss` or `/podcast/rss`, on any host). Both are off, with `local`; NodeLink also sits on its own network. Most sources are on by default (47 in 3.10.0), and several contact their service at startup.
- `cluster.workers: 0` means one worker per CPU (up to 16): `NODELINK_CLUSTER_WORKERS=1`.

## 5. Test results (Dec 2026, sandbox, through the sandbox proxy)

Method: NodeLink plus a `node:22-alpine` tester in one compose project. The tester calls `loadtracks`, then `loadstream?format=raw`, at full speed or paced at real time (≤2 s ahead), and saves 10 s WAV snippets.

| Check | Result |
|---|---|
| Search (`ytsearch:`, `ytmsearch:`) | ✅ 0.2–1.0 s |
| First audio (first byte of `loadstream`) | ✅ 0.3–2.9 s (first request for a video is the slowest) |
| Short video (3:33) | ✅ full track at 121× real time and a clean end. Seeks to 1:00 and 3:00 start in 0.7 s / 0.24 s |
| Long video (61 min), full read | ✅ all audio at ~61× real time. ⚠️ The stream ends with an abrupt close (`terminated`) instead of a clean end: the bot must treat it as end of track when the position ≈ length |
| Seek accuracy | ✅ bit-exact, within 5 ms of the target (10 and 30 min checked by cross-correlation) |
| Seek speed on long videos | ❌ grows with the position, ~0.5 s per minute: 10 min → 5.5 s, 30 min → 18 s, 45 min → 27 s, 60 min → 31 s. NodeLink seems to decode from the start and skip |
| Pause | ✅ a held connection survives 5 min without reading. Resuming by reopening at 1:00 took 6.7 s |
| Real-time playback | ✅ steady 1.0× (worst gap between chunks ~720 ms, absorbed by the 2 s lead). ⚠️ Not yet verified past 20 min with hibernation off (the rerun was stopped at 4 min) |
| YouTube live | ❌ `loadstream` answers 504 "Source worker timed out" after 60 s (2 streams tried), although NodeLink demuxes the HLS. Looks like a `loadstream` limit with live sources |
| Twitch | ⚠️ resolves (LIVE track in 0.7 s). Stream fetch not tested (sandbox DNS, see §4) |
| SoundCloud | ⚠️ not tested (sandbox DNS, see §4) |
| Resources | ✅ 133–176 MiB, CPU ~7 % average with one or two streams (58 samples; peaks up to 59 % during seek tests) |

Consequences for the bot design:

- **Seek and resume on long tracks are slow** (seconds to tens of seconds). For music (3–6 min tracks) it doesn't matter. For hour-long mixes, the bot can resume a pause on the held connection instead of reopening it (this works for at least 5 min), and seek forward within audio it has already buffered. PCM arrives far faster than real time, but buffering a whole hour of PCM (~690 MB) is too much, so keep a bounded window, or let a long-mix seek take a while and show it.
- **Live streams** need another path: NodeLink's normal player API (built for Discord), or a fix upstream. Open question.

## 6. Orbital platform work

Done: see [BOTS.md §7.9](BOTS.md) for what was built. Voice permissions never reach a bot from `@everyone` (`permissions.BotVoiceMask`); `listen_voice` is role + room override.

Decisions so far: bot video shows as a **screen share** (SCREEN_SHARE + SCREEN_SHARE_AUDIO, gated by `Screenshare`). Hearing users needs a **new permission** (`listen_voice`). Without it the bot token has `canSubscribe=false`.

1. Bot voice join, additive Bot API: `POST /api/bot/v1/rooms/{id}/voice` → `{token, url}` and `DELETE` the same path. Checks `ViewRoom|Connect` through `PermissionService` with the bot `Subject`, rejects text rooms, respects `max_users`, and goes through `RoomService.JoinRoom` (presence, `room_user_joined`, `voice_state_update`). The gateway closing or timing out removes the bot from the room and from LiveKit. One room at a time.
2. Media state for bots: `PATCH /api/bot/v1/rooms/{id}/voice {screen_sharing, muted}`.
3. `listen_voice` permission: [PERMISSIONS.md checklist](../PERMISSIONS.md#adding-a-permission--checklist), live revoke through `UpdateParticipantPermissions` (`CanSubscribe`), a warning in the review UI, Privacy Policy.
4. Live permission changes reach bot participants (they have no `/ws` client).
5. Frontend: bot badge on voice tiles and lists; bot screen share in the usual viewer.
6. An optional bot URL for LiveKit (e.g. `LIVEKIT_BOT_URL`) for bots on the internal network.
7. Docs (`llms.txt`, BOTS.md §7.7), contract test (additive), `make e2e-bots` with the denied paths.

## 6a. Visualizer (MVP, Dec 2026)

Goal: 5–10 visualizations, a random one each song, streamed as the music bot's screen share. Built: the shared analysis step and one visualization (an animated waveform); see the music bot's README "How it works". Off by default (`MUSIC_VISUALIZER=1`).

Rendering: Skia through `@napi-rs/canvas` in a worker thread. The main thread only calls `captureFrame`. Pixels go to the encoder as RGBA.

Measured with `make visual-check`: bot in a container with 1 CPU and 512 MB, dev LiveKit, 25 s windows.

| Setting | Rendered | Received | Frame gap p95 | Bot CPU | Bot RSS |
|---|---|---|---|---|---|
| 1280×720, 3 Mbps | 59.6–59.8 fps | 50–56 fps | 33 ms | 84–88 % | 275 MiB |
| 1280×720, 8 Mbps | 58.1 fps (48 skipped) | 57.9 fps | 19 ms | 93 % | 277 MiB |
| 1280×720, 3 Mbps, 4 CPUs | 60.0 fps | 56.6 fps | 33 ms | 86 % | 278 MiB |
| 960×540, 4 Mbps | 60.0 fps | 59.7–60.2 fps | 18 ms | 64–70 % | 220 MiB |

- **Rendering is cheap.** Analysis takes 0.1 ms and drawing about 1 ms. The pixel readback, where Skia rasterizes, then copies, takes 6–9 ms at 720p under the 1-CPU cap (2.8 ms with idle cores). `canvas.data()` buffers can't be transferred to another thread, so each frame is copied once more into a pooled buffer.
- **The encoder sets the limit.** At 720p and 3 Mbps the encoder skips frames to stay under the cap. It encoded about 1560–1690 of about 1800 frames, with `targetBitrate` at the cap and `qualityLimitationReason` none. Nothing is lost on the way: the listener receives every frame sent. Raising the cap fixes the rate but makes the encoder need more than the one CPU. Glowing trails are costly to encode.
- **960×540 at 4 Mbps holds 60 fps** within 1 CPU. 1280×720 at 60 fps needs either more than 1 CPU or cheaper content.

**Encoding moved to ffmpeg (Dec 2026).** rtc-node's encoder can't use the Orange Pi's Rockchip MPP; it only drives NVENC and VA-API. But its FFI (`@livekit/rtc-ffi-bindings`) can publish pre-encoded frames, so ffmpeg now encodes H.264 and LiveKit sends it as is:

- A `VIDEO_SOURCE_ENCODED` source takes the frames (`CaptureEncodedVideoFrameRequest`).
- The track **must** be published with `videoEncoder: ENCODER_BACKEND_PRE_ENCODED` (plus `videoCodec: H264`, no simulcast). Without it, LiveKit accepts every frame but sends none: `framesSent` stays 0 while the viewer keeps sending PLIs. The Rust SDK's encoded pump sets that option; the docs don't mention it.

Encoders:
- `h264_rkmpp` in production (Orange Pi 5 Pro). It takes RGBA directly, and 1080p60 at 8 Mbps encodes at 195 fps in a container.
- `h264_nvenc` on the dev machine.
- `libx264` as the fallback.

Viewers negotiate `profile-level-id=42e01f` (constrained baseline). Keyframes come every 1 s, which answers viewers' PLIs.

Measured in the sandbox (x86 without a GPU, so libx264), bot container with 2 CPUs:

| Setting | Sent | Received | Frame gap p95 | Encode latency p95 | Bot CPU (ffmpeg included) |
|---|---|---|---|---|---|
| libx264 1280×720, 8 Mbps | 59.4–59.9 fps | 54.3–58.4 fps | 20–22 ms | 40 ms | 123–128 % |
| libx264 1920×1080, 8 Mbps | 54.8 fps (131 of 1505 frames skipped) | – | – | 36–63 ms | 184 % |

- **Rendering at 1080p** takes 10–17 ms p95 for the readback (Skia rasterizing, then the copy), against a 16.7 ms frame. That is the next limit after encoding, and the one to watch on the Pi's A76 cores.
- Software x264's uneven latency shows up as receive dips (54–58 fps); a hardware encoder shouldn't have them.
- **NVENC confirmed** on the dev machine (RTX 5060, `make visual-check` and `make bots-up`). **rkmpp confirmed** through the bot on the Orange Pi in production (Dec 2026); see "Orange Pi" below for what limited it.
- **Open:** in 2 of about 15 runs the received rate fell to about 12 fps for the whole run, while bot CPU dropped. The bot still rendered 60 fps. The cause is unknown (it didn't recur once the check logged RTP stats). Not seen in production yet.

**Renders only while someone watches (Dec 2026).** The share stays published (otherwise there is nothing to click "watch" on), but the worker is paused until a viewer appears: no Skia, no ffmpeg. Audio still feeds the analyzer, so the picture is current on resume.

- **Who watches.** LiveKit doesn't tell a publisher who subscribed (rtc-node's `LocalTrackSubscribed` fires once, for the first subscriber, and never on unsubscribe). Orbital clients say it themselves: screen shares are opt-in (`autoSubscribe: false`), and on watch / stop watching the viewer sends the sharer only a reliable data packet `{type: "screen_viewer", action: "join" | "leave", sharerId, trackSid}` (`useLiveKitScreenShare.ts` `sendScreenViewerEvent`).
- **The viewer set**, kept the same way by the bot (`src/visual/viewers.ts`) and by the sharer's client (`frontend/src/services/screenViewers.ts`, which shows the sharer an eye chip with the names): accept only packets whose `sharerId` is me and whose `trackSid` is my current share (a missing one counts); the viewer is the packet's **sender identity**, never anything in the payload; `join` adds, `leave` removes, a participant disconnect removes (a dead tab never says "leave"); a new publication starts empty. No re-announce is needed: viewers drop their subscription whenever the share is unpublished or the sharer disconnects, so a new publication really has nobody watching.
- A bot token without `canSubscribe` (no `listen_voice`) still receives these data packets.
- **Pause and resume.** The bot pauses 5 s after the last viewer leaves (a quick rejoin doesn't restart ffmpeg). A resume starts a fresh ffmpeg, whose first frame is an IDR. LiveKit only forwards a fresh stream from a keyframe that comes after its own warm-up (~0.75 s on the dev SFU): with only the 1 s GOP the first picture took 3.2 s. So ffmpeg forces a keyframe every 0.2 s for its first 3 s (`-force_key_frames`, plus `-forced-idr 1` on NVENC so they are IDRs). Skia is warmed up when the worker starts; without that, the first frame after a resume took ~0.5 s.
- Measured (sandbox, libx264 1280×720, `make visual-check`): first access unit 190–220 ms after the resume, first picture at the viewer **0.83–1.35 s** after it clicked watch. While paused the bot container used 14–18 % of one core (the audio path), against 111 % while rendering. Still to measure: NVENC and rkmpp start-up (the check reports `first frame … ms after resume`).
- Anyone in the room could send a fake `join` and make the bot render; that costs at most what the always-on visualizer did, so it's accepted.

**Lyrics (Dec 2026).** The `stage` visualization (`src/visual/stage.ts`) shows the song's title and timed lyrics. The visualizer asks NodeLink once per song, and only while someone watches (`Visualizer.askLyrics`, cached for the last 32 tracks); `VISUALIZER_LYRICS=0` turns it off.
- **The song clock** is the analyzer's playhead: the main thread posts `{type: "song"}` before the song's first audio frame, and the worker counts samples heard since. Pauses freeze it, skips reset it. A visualizer that starts mid-song (a join while music plays, a reconnect) gets the player's position as an offset.
- **Word-timed** lines: sung words lit, the current word wipes left to right and pops, later words dim. **Line-timed**: the whole line lights and pops when it starts. The next line waits dimmed below, the last fades away above. Between lines the sung line stays up; in a break over 5 s it fades out, leaving the scene and three countdown dots for the last 3 s. The title shows only before the first line and for songs without lyrics; after the last line, only the scene. A word's pop and shine ease out after its end (they used to snap back when a short word ended). The glow is blurred on its small canvas (`ctx.filter`) and drawn with unhinted text (`textRendering = "geometricPrecision"`): plain upscaling made the small glyphs shimmer as words popped. Long titles shrink before they are cut; the top bar uses the full width.
- **Picking the visualization:** a new song keeps `stage` while its lyrics are looked up, and the answer decides (lyrics: `stage`; none: possibly another). When the queue ends the scene stays (it used to switch to `waveform`).
- **Cost on the CPU:** the aurora is drawn at 1/8 size and the glow at 1/6, then scaled up (no `shadowBlur`). Sandbox, libx264 960×540: render and readback p95 ~7 ms, 60 fps, 93 % of one core with ffmpeg. Skia defers drawing to the readback, so the "draw" time in the stats is not the cost: watch draw plus readback.
- **Scripts:** the image has Montserrat (Latin, Cyrillic) and DejaVu Sans Bold (Greek and more), about 1 MB. Japanese, Korean, Chinese, Thai and Indic lyrics draw as boxes: a CJK font is 20 MB (`NotoSansCJK-Bold.ttc`), judged too large (Dec 2026). Arabic and Hebrew would also need right-to-left layout, not only a font.

**30 fps by default (Dec 2026).** At 1080p60 on NVENC (dev machine, `stage`) the bot sent only 40–50 fps. Each 5 s window had 60–100 `busy` frames (ffmpeg not ready), an encode p95 of 67–89 ms and a readback p95 of ~15 ms, while drawing took ~1.5 ms. The limit is moving the pixels: a 1080p RGBA frame is 8.3 MB, so 60 fps is ~500 MB/s through readback and the pipe. `VISUALIZER_FPS` now defaults to 30 (`MUSIC_VISUALIZER_FPS` in `.env`, 10–60). The 60 fps measurements above are kept as history. Animation constants were tuned per frame at 60 fps; they are now converted to the real time step (`decay`/`ease` in `analysis.ts`, and the `Analyzer(fps)` band smoothing and beat timing), so 30 fps looks the same, only less smooth. Sandbox `make visual-check`, `stage`, libx264: at 960×540, 30.0 fps sent, 0 skipped, render+readback p95 9 ms, 58 % of one core (93 % at 60 fps). At 1920×1080 (which failed at 60 fps), 30.0 fps sent, 0 skipped, render+readback p95 23 ms, 124 % of one core, first picture 0.72 s after watch. The check's frame-gap limit is 1.5 frame periods.

**Orange Pi, rkmpp in production (Dec 2026).** First deploy, 720p30: 30 fps on one visualization, 10–13 fps on another, and every switch after a lyrics lookup changed which one played. 1080p30: 3–8 fps. Not the cause, each measured on the Pi: the encoder (ffmpeg's encode thread ~3 % CPU, MPP <1 %), heat (47–49 °C, A76 cores at their 2256 MHz), the cgroup quota (`nr_throttled` flat) and core placement (the render thread was already on an A76; `docker update --cpuset-cpus 4-7` barely changed anything). The cause was the render worker, in two ways:
- **One thread did everything.** It drew, read the pixels back, and fed ffmpeg's pipe, whose 8 MB frames go through in 64 KiB chunks, one per event-loop turn. A slow draw starved ffmpeg as well: encode p95 rose from ~70 ms to 300+ ms and a third of the frames were `busy`. Now a **feeder** worker (`src/visual/feeder.ts`) owns ffmpeg. The render worker copies each frame into one of three `SharedArrayBuffer` slots (`slots.ts`; a `canvas.data()` buffer can't be transferred) and sends the slot number over a `MessageChannel`. The feeder writes it and returns the slot when the write completes. With no slot free, the frame is skipped before it is drawn. Access units go from the feeder straight to the main thread.
- **Per-scene cost at full size.** At 720p on the Pi (draw p50 / readback p95): vinyl 2.1 / 9.5 ms, stage 5.3 / 24 ms, waveform 6.4 / 35–42 ms. The stats line didn't name the scene; now it does (`visualizer (h264_rkmpp, waveform): …`).

What made frames cheaper (`src/visual/bench.ts`, a benchmark that runs in the deployed container; `--layers` forces Skia to draw at marks in each scene, which times each layer):
- **`canvas.data()` faulted 8 MB in every frame.** The canvas library's allocator (mimalloc) returns freed memory to the OS after 10 ms, so each frame's fresh buffer was new memory: `data()` alone took ~8 ms at 1080p against 0.25 ms for the copy itself. `MIMALLOC_PURGE_DELAY=1000` in the image: ~2.8 ms, and 4–6 ms off every frame's p95.
- **Lines ≤ 1 px wide are hairlines** (Skia's fast path). waveform's 1.5 px hems are now 1 px at proportionally more alpha (`hairline()`), the same ink.
- **Gradients as image patterns.** A linear gradient evaluated per pixel cost twice a solid colour. Drawn once into a 1-pixel-high strip and used as a `repeat-y` pattern, it costs nearly the same as solid, with identical colours (`GradientStrip`, waveform's colour ramp and glint).
- **Stage's glow** is scaled up only over its non-transparent box (`inkBox`), not the whole frame: text 7.2 → 2.6 ms.
- **Soft backgrounds** (stage's aurora, waveform's glow field) go bilinear to half size, then nearest-neighbour ×2 (`upscale.ts`): ~4.4 → ~2.5 ms. The 2×2 blocks don't show on fields this soft.
- Tried, no gain: `alpha: false` / `willReadFrequently` contexts, `copy` instead of `source-over` for the background, `getImageData` instead of `data()`.

Sandbox (x86), image with `--cpus 3`, bench at 1080p30 through libx264, total p95 (draw + readback + copy) before → after: waveform 25.8 → 18.6 ms, stage 20.5 → 14.9 ms, vinyl ~16 → 10.1 ms; all three ~30 fps out. Per pixel the Pi's A76 was roughly 2× slower than the sandbox, so waveform is the one to watch there. Still to measure on the Pi: `bench.ts --size 1920x1080 --encoder h264_rkmpp`. The rkmpp override now allows 3 CPUs on cores 4-7 (`MUSIC_CPUSET`).

## 7. Jellyfin (later)

Both engines are audio-only. Jellyfin music can go through NodeLink's HTTP source or straight from Jellyfin's stream URL to the bot. Jellyfin video needs server-side transcoding (HLS, `StartTimeTicks` for seek) plus decoding in the bot, published as a screen share.

## 8. Open questions

- Is the feature worth it compared with screen sharing a browser tab with audio?
- Long-mix seek latency: acceptable, or buffer in the bot?
- Live streams (YouTube live, Twitch) through `loadstream`: ask upstream, or use the player API?
- Run without `cipher.kikkia.dev` (self-host the cipher service)?
- Playback stability past 20 min with hibernation off, and SoundCloud/Twitch, need to be tested on a host with normal DNS.
