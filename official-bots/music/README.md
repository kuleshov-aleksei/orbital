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

## Environment

| Variable | Default | |
|---|---|---|
| `ORBITAL_URL` | `http://backend:8080` | The Orbital server |
| `ORBITAL_BOT_TOKEN` | | The bot token. Compose passes `MUSIC_BOT_TOKEN` from `.env`. Empty: the bot logs why and idles |
| `NODELINK_URL` | `http://nodelink:3000` | NodeLink |
| `NODELINK_PASSWORD` | | NodeLink's server password, shared with the `nodelink` service (`NODELINK_PASSWORD` in `.env`). Empty: the bot idles |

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
