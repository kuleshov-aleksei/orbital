# Deployment

This describes my personal setup. Yours can, and WILL, be different. See [.github/workflows/deploy.yml](../.github/workflows/deploy.yml) for how it is deployed in the real world.

## What runs where

| Service | Required | Notes |
|---|---|---|
| Frontend (nginx) | yes | Static files, image `orbital-frontend` |
| Backend | yes | Single Go binary, SQLite database in `./data/backend/` |
| LiveKit | yes | Media server, host networking |
| Meilisearch | for text channels | Stores every text channel message. **Its volume is primary data** |
| Garage (S3) | for attachments | External instance, not part of the compose file |
| Immich ML | for search by image contents | External instance, not part of the compose file |

Without Meilisearch, the backend hides the text channel type. Without S3, attachments are off; without Immich ML, image contents are not indexed. Settings for all of them are in [CONFIGURATION.md](CONFIGURATION.md).

## Docker Compose

```bash
cp docker/docker-compose.deploy.yml /opt/orbital/docker-compose.yml
cd /opt/orbital && docker compose up -d
```

The compose file starts the frontend, backend, Meilisearch, LiveKit and the official bots. It reads `.env` and needs at least:

```bash
VERSION=...                     # image tag
JWT_SECRET=...
LIVEKIT_URL=wss://your-domain.com/livekit
LIVEKIT_API_KEY=...
LIVEKIT_API_SECRET=...
MEILI_MASTER_KEY=...            # at least 16 bytes
# Web frontend and the Electron app both call the API, so allow both origins
SERVER_CORS_ORIGINS=https://your-domain.com,orbital://app
```

Optional: `CHAT_MEDIA_S3_*` for attachments, `CHAT_ML_URL` for image search, and OAuth client IDs.

### Superadmin key

The superadmin runs the instance: accounts, bots, badges, logs, stats, system settings, and the first role assignments. It is a key, not an account. The backend creates one on its first start (also the first start after upgrading) and prints it once:

```bash
docker compose logs backend | grep Superadmin
```

Save it, then:

1. Open `https://your-domain.com/superadmin` and enter the key.
2. In **Roles**, give the **Moderator** role to whoever looks after the server. Until then nobody can manage roles or rooms.

Only a hash of the key is stored, so it can't be shown again. To replace a lost or leaked key, or to choose your own, set `SUPERADMIN_KEY` (at least 32 characters, e.g. `openssl rand -base64 48`) and restart the backend. While it is set, no other key works. Treat the key like a root password, and clear the first start's log if others can read it.

### Official bots

The official bots ([official-bots/README.md](../official-bots/README.md)) run as their own containers on the internal network, with no ports, and idle until they have a token. To turn one on, for example the HowLongToBeat bot (`/hltb`):

1. Settings → Developer → New bot, with the intents and permissions from its README (`hltb`: intent `interactions`; permissions `view_room`, `send_messages`), and privacy policy link `https://<server>/legal/bots/<name>` (here `/legal/bots/hltb`). Copy the token.
2. `/superadmin` → Bots: approve it, then "Mark as official" (the checkmark in its BOT badge).
3. Add `HLTB_BOT_TOKEN=<token>` to `/opt/orbital/.env`, then `docker compose up -d --no-deps bot-hltb`.

Only that variable reaches the bot container; it never sees the rest of `.env`.

Restart a bot with `--no-deps` after editing `.env`. `backend` and `livekit` load the whole `.env` (`env_file`), so any edit changes their configuration, and a plain `docker compose up -d <bot>` also brings the bot's dependencies up to date: it recreates the backend and LiveKit, dropping every call.

The music bot ([official-bots/music/README.md](../official-bots/music/README.md)) runs only when you opt in. It also needs NodeLink, which finds and streams the music: a separate container (~150–180 MiB) on a host of its own, outside this stack.

**1. NodeLink**, on the other host, behind an nginx container that adds TLS. It needs:

- a DNS record for `nodelink.encamy.com` pointing at that host, and TCP port 3612 reachable from the Orbital host;
- a publicly trusted certificate for that name, in `/root/cert/live/current_host/` (`fullchain.pem`, `privkey.pem`). The bot refuses a self-signed one.

For another name or path, edit the template (and the `/root/cert` mount). Copy [`docker/docker-compose.nodelink.yml`](../docker/docker-compose.nodelink.yml) into a folder there as `docker-compose.yml`, and [`docker/nginx-nodelink.conf.template`](../docker/nginx-nodelink.conf.template) under its own name, with a `.env` next to them:

```
NODELINK_PASSWORD=<openssl rand -hex 32>
```

Then `docker compose up -d`. Keep the password hex, as that command prints it: it is pasted into the nginx config. Only nginx publishes a port (`NODELINK_PORT`, 3612 by default; Docker's published ports bypass `ufw`). It answers 401 without the password, and only passes on the four endpoints the bot and the check below use.

- After a certificate renewal, nginx must reload; add this to the renewal hook, run in that folder: `docker compose exec -T nginx nginx -s reload`.
- The deploy doesn't touch this host: update by copying the files again. After changing only the template, run `docker compose up -d --force-recreate nginx`, as Compose doesn't notice the change.

Check it from the Orbital host (it prints NodeLink's version as JSON):

```bash
curl -H "Authorization: <the password>" https://nodelink.encamy.com:3612/v4/info
```

**2. The bot**, on the Orbital host:

1. Create and approve the bot as above: intents `interactions`, `voice_states`; permissions `view_room`, `send_messages`, `connect`, `speak`; privacy policy link `/legal/bots/music`.
2. In `/opt/orbital/.env`:
   ```
   COMPOSE_PROFILES=music
   MUSIC_BOT_TOKEN=<token>
   NODELINK_URL=https://nodelink.encamy.com:3612
   NODELINK_PASSWORD=<the same password>
   ```
   The bot's container must reach LiveKit at the URL the backend hands bots: the public `wss://` URL works; to stay inside the host, set `LIVEKIT_BOT_URL=ws://172.31.240.1:7880` (the host on `orbital-network`, where LiveKit listens with host networking).
3. `docker compose up -d --no-deps bot-music` (the next deploy keeps it running, as it reads `COMPOSE_PROFILES` from `.env`).

**Outbound proxy for NodeLink** (optional). NodeLink can't read the outbound proxy set in the superadmin console, and it ignores `HTTP(S)_PROXY`. Set `NODELINK_PROXY_URL=socks5://user:pass@proxy:1080` in NodeLink's `.env` (an `http://` proxy works too; the value must not contain a comma, so write one in the password as `%2C`), then run `docker compose up -d` there. Through it: YouTube (search, streams, the signature cipher service, captions) and the lyrics providers that have a proxy hook (LRCLIB). Still direct: Deezer lyrics, SoundCloud, Twitch, other sources and some YouTube fallbacks, plus the source checks at startup. Use `socks5://` and not `socks5h://`: NodeLink resolves host names itself. Details: [specs/AUDIO_BOTS.md §4](specs/AUDIO_BOTS.md#4-nodelink-configuration).

**Visualizer on the Orange Pi 5 Pro** (optional): the bot streams a music visualization as its screen share, 1080p30, drawn by the Mali GPU and encoded by the RK3588S's hardware encoder. Without a GPU the bot plays audio only.

1. The host needs the Rockchip vendor kernel (5.10 or 6.1, `uname -r` ends in `-rockchip`), which provides `/dev/mali0`, `/dev/mpp_service`, `/dev/rga`, `/dev/dri` and `/dev/dma_heap` (mainline kernels don't have MPP), and Rockchip's libmali in `/usr/lib/aarch64-linux-gnu/libmali-x11` (`MUSIC_LIBMALI_DIR` if it is elsewhere).
2. Give the bot the `screenshare` permission as well (in its role, or per room).
3. In `/opt/orbital/.env`:
   ```
   MUSIC_VISUALIZER=1
   COMPOSE_FILE=docker-compose.yml:docker-compose.music-rkmpp.yml
   MUSIC_VIDEO_GID=<getent group video | cut -d: -f3>
   MUSIC_RENDER_GID=<getent group render | cut -d: -f3>
   ```
   The deploy copies `docker/docker-compose.music-rkmpp.yml` next to the compose file. It gives bot-music those devices and libmali, adds it to the two groups (the device nodes are `root:video`/`root:render` 660; the bot runs as `nobody`), allows 3 CPUs and pins it to the fast cores 4-7 (`MUSIC_CPUSET` to change that). It stays read-only, with no capabilities.
4. `docker compose up -d --no-deps bot-music`. The log should show `visualizer: 1920x1080 at 30 fps with h264_rkmpp, drawn by Mali-G610`. If not, see the failure table in [the bot's README](../official-bots/music/README.md#gpu-and-encoder).
5. While someone watches, a line every 5 s shows how it keeps up, e.g. `visualizer (h264_rkmpp, vinyl): 30.0 fps, … late 0, busy 0`. To measure without a viewer, use `live-check.sh` from a repo checkout ([Checking a machine's GPU](../official-bots/music/README.md#checking-a-machines-gpu)).

## Reverse proxy (Traefik)

Traffic is split:

- **Traefik** terminates SSL for the app, the API/WebSocket and LiveKit signaling (path `/livekit`).
- **LiveKit** uses host networking, so media goes straight to it with no proxy overhead.

```yaml
routers:
  livekit:
    entryPoints:
      - "https"
    rule: "Host(`your-domain.com`) && PathPrefix(`/livekit`)"
    middlewares:
      - strip-livekit-prefix
      - default-headers
    tls: {}
    service: livekit

middlewares:
  strip-livekit-prefix:
    stripPrefix:
      prefixes:
        - "/livekit"

services:
  livekit:
    loadBalancer:
      servers:
        - url: "http://your-livekit-host:7880"
      passHostHeader: true
```

Then set `LIVEKIT_URL=wss://your-domain.com/livekit`.

The backend takes client IPs for rate limiting from the first `X-Forwarded-For` entry, so keep it behind a proxy that sets that header.

## Ports

LiveKit (`livekit/livekit.yaml`):

| Port | Protocol | Purpose | Route |
|---|---|---|---|
| 7880 | TCP | API/WebSocket | Via Traefik (SSL, path `/livekit`) |
| 7881 | TCP | ICE/TCP fallback | Direct |
| 3478 | UDP | TURN/UDP relay | Direct |
| 62000-65535 | UDP | WebRTC media | Direct |
| 5349 | TCP | TURN/TLS (disabled by default) | Direct, or 443 without a load balancer |

Meilisearch and Immich ML must not be reachable from the internet. The S3 endpoint signed into attachment URLs (`CHAT_MEDIA_S3_PUBLIC_ENDPOINT`) must be reachable by browsers over HTTPS.

## Optional services

- **Garage**: create the `orbital-chat-media` bucket and a read/write key, then set `CHAT_MEDIA_S3_*`. No bucket CORS or website access is needed.
- **Immich ML**: it usually listens only on Immich's internal network. Attach the backend to that network, or publish port 3003 on a private interface, and set `CHAT_ML_URL`. Asking it for a CLIP model other than Immich's own loads a second model into RAM.

## Backups and upgrades

- Meilisearch is backed up before every release by `scripts/backup-release.sh` in the deploy workflow ([spec](specs/MEILI_RELEASE_BACKUP.md)). The compose file also takes a daily snapshot.
- Restore: [notes/BACKUP_RESTORE.md](notes/BACKUP_RESTORE.md).
- Meilisearch upgrades: take a snapshot and a dump first, then start once with `MEILI_UPGRADE_DB=true`.
- Desktop app releases and updates: [notes/MIGRATION_TO_S3.md](notes/MIGRATION_TO_S3.md).
