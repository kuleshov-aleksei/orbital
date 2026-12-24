# Audio bots in voice rooms (spec)

Status: the music bot is built: [`official-bots/music`](../../official-bots/music/README.md) (Rust, LiveKit's Rust SDK), with NodeLink on a host of its own in production. Its screen share visualizer (§6a) draws on the GPU, holds 1080p30 on the Orange Pi, and is off by default. The engine test is done (§5); the platform side (§6) too: bots can join voice ([BOTS.md §7.9](BOTS.md)).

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
                   music bot (Rust, official-bots/music)
                     ├─ Orbital Bot API: slash commands, voice join → LiveKit token
                     └─ LiveKit audio source ◄─ PCM, paced at real time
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

Image `ghcr.io/performanc/nodelink:3.10.0`, pinned by digest in `docker/docker-compose.nodelink.yml` (production, stands alone) and `docker-compose.dev.yml` (the hardening is explained in [the bot's README](../../official-bots/music/README.md#nodelink)), configured only through env vars (names map to `config.default.js` paths):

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
- **NodeLink ignores `HTTP(S)_PROXY`.** Proxies are set per call site (3.10.0, checked in `dist/`): `sources.youtube.proxies` (YouTube search, streams, cipher service, captions) and the global pool `network.proxy` (`enabled` + `list`, used by the lyrics providers with a proxy hook: lrclib, musixmatch, unison, lrcRed). Both take `http`, `https`, `socks4` or `socks5` URLs with credentials in them (via `proxy-agent`). `docker-compose.nodelink.yml` fills both from one `.env` key, `NODELINK_PROXY_URL` (docs/DEPLOYMENT.md). Traps: env vars map only to keys that exist in `config.default.js`, and `network.proxy` has no default `url`, so `NODELINK_NETWORK_PROXY_URL` is silently ignored: use `NODELINK_NETWORK_PROXY_LIST`. An array env var that isn't JSON is split on commas. With `socks5://`, NodeLink still resolves DNS itself. Deezer lyrics, SoundCloud, Twitch stream fetches (`usher.ttvnw.net`), the other sources and some YouTube fallbacks connect directly. Tested Dec 2026 with a logging SOCKS5 proxy (user/pass): search, `loadstream` and YouTube captions went through it.
- The image has no shell tools beyond busybox, and logs are in UTC.
- **Read-only root needs four tmpfs mounts**: `/tmp` (cluster unix sockets; without it the workers can't talk), `/app/.nodelink` (state), `/app/.cache` (SQLite track cache) and `/app/plugins` (created at startup, else a crash). The `config.ts` write warning that remains is harmless.
- **The image runs `npm run start:dist` as root.** Its `node` user (uid 1000) can run the same command (`node --dns-result-order=ipv4first dist/src/index.js`) with `cap_drop: ALL`.
- **Sources that fetch any URL:** `http`, and `rss` (any `http(s)` URL ending in `.rss` or `/podcast/rss`, on any host). Both are off, with `local`. Most sources are on by default (47 in 3.10.0), and several contact their service at startup.
- **Behind a reverse proxy** (`docker/nginx-nodelink.conf.template`):
  - NodeLink bans an address for 15 min after 5 wrong passwords in a minute (`admission.ip.authProtection`), and by default it sees every client as the proxy's address, so any stranger could lock the bot out. It reads `X-Forwarded-For` only with `admission.trustProxy` on **and** the proxy's address in `admission.trustedProxies` (hence nginx's fixed address in the compose file); the `trustProxy` keys elsewhere in the config don't affect this ban. nginx also rejects wrong passwords itself.
  - Response buffering must be off: `loadstream` arrives faster than real time and would be spooled to disk.
  - Send and read timeouts must be longer than the bot's 4-minute pause, during which it holds the stream without reading. nginx's default is 60 s.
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

## 6a. Visualizer

The music bot streams a visualization as its screen share: four scenes, `silk`, `stage`, `vinyl` and `tunnel`, all but `silk` with timed lyrics. Off by default (`MUSIC_VISUALIZER=1`). How it works, its settings and which scene a song gets: [the bot's README](../../official-bots/music/README.md#how-it-works). Measurements: [notes/VISUAL_GPU_SPIKE.md](../notes/VISUAL_GPU_SPIKE.md).

**Pipeline.** Shaders draw on the GPU and pack the frame to NV12; ffmpeg encodes H.264 (rkmpp, NVENC or libx264); LiveKit sends that as is. The track **must** be published with the `PreEncoded` video encoder backend: without it LiveKit accepts every frame but sends none. Viewers negotiate constrained baseline (`42e01f`). A keyframe comes every second, which answers viewers' PLIs.

**Who is watching.** It draws only while someone watches. The share stays published, otherwise there is nothing to click "watch" on.

- LiveKit doesn't tell a publisher who subscribed. Orbital clients say it themselves: screen shares are opt-in (`autoSubscribe: false`), and on watch / stop watching the viewer sends the sharer only a reliable data packet `{type: "screen_viewer", action: "join" | "leave", sharerId, trackSid}` (`useLiveKitScreenShare.ts` `sendScreenViewerEvent`).
- **The viewer set** is kept the same way by the bot (`src/visual/viewers.rs`) and by the sharer's client (`frontend/src/services/screenViewers.ts`, which shows the sharer an eye chip with the names): accept only packets whose `sharerId` is me and whose `trackSid` is my current share (a missing one counts); the viewer is the packet's **sender identity**, never anything in the payload; `join` adds, `leave` removes, a participant disconnect removes (a dead tab never says "leave"); a new publication starts empty. No re-announce is needed: viewers drop their subscription whenever the share is unpublished or the sharer disconnects, so a new publication really has nobody watching.
- A bot token without `canSubscribe` (no `listen_voice`) still receives these data packets.
- **Pause and resume.** The bot pauses 5 s after the last viewer leaves (a quick rejoin doesn't restart ffmpeg). A resume starts a fresh ffmpeg, whose first frame is an IDR. LiveKit only forwards a fresh stream from a keyframe that comes after its own warm-up (~0.75 s on the dev SFU): with only the 1 s GOP the first picture took 3.2 s. So ffmpeg forces a keyframe every 0.2 s for its first 3 s (`-force_key_frames`, plus `-forced-idr 1` on NVENC so they are IDRs).
- Anyone in the room could send a fake `join` and make the bot draw; that costs little, so it's accepted.

**Scripts.** The image has Montserrat (Latin, Cyrillic) and DejaVu Sans Bold (Greek and more), about 1 MB. Japanese, Korean, Chinese, Thai and Indic letters leave gaps: a CJK font is 20 MB (`NotoSansCJK-Bold.ttc`), judged too large (Dec 2026).

## 7. Jellyfin (later)

Both engines are audio-only. Jellyfin music can go through NodeLink's HTTP source or straight from Jellyfin's stream URL to the bot. Jellyfin video needs server-side transcoding (HLS, `StartTimeTicks` for seek) plus decoding in the bot, published as a screen share.

## 8. Open questions

- Is the feature worth it compared with screen sharing a browser tab with audio?
- Long-mix seek latency: acceptable, or buffer in the bot?
- Live streams (YouTube live, Twitch) through `loadstream`: ask upstream, or use the player API?
- Run without `cipher.kikkia.dev` (self-host the cipher service)?
- Playback stability past 20 min with hibernation off, and SoundCloud/Twitch, need to be tested on a host with normal DNS.
