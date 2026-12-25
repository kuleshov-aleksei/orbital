# Orbital Backend Configuration System

## Overview

The Orbital backend uses a comprehensive configuration system that supports:

1. **YAML Configuration File** - Structured configuration with comments
2. **Environment Variable Overrides** - For Docker/deployment flexibility
3. **Sensible Defaults** - Works out of the box for development

## Configuration File

The main configuration file is located at:
```
backend/configs/config.yaml
```

### Example Configuration

```yaml
# Server configuration
server:
  port: "8080"
  mode: "development"
  external_url: "http://localhost:5173"
  electron_redirect_url: "orbital://auth/callback"
  cors_origins:
    - "*"

# Room configuration
room:
  min_users: 2
  max_users: 6
  default_max_users: 6

# Database configuration
database:
  path: "./data/orbital.db"

# Authentication & OAuth configuration
auth:
  jwt_secret: "change-this-in-production"
  discord:
    client_id: ""
    client_secret: ""
    redirect_url: "http://localhost:3000/api/auth/discord/callback"
  google:
    client_id: ""
    client_secret: ""
    redirect_url: "http://localhost:3000/api/auth/google/callback"

# Logging configuration
logging:
  level: "info"
  request_logging: true

# WebSocket configuration
websocket:
  ping_timeout: 30s
  ping_check_interval: 10s

# Rate limits and upload quotas
rate_limit:
  auth_per_minute: 10
  guest_per_hour: 10
  oauth_per_minute: 20
  guest_upload_per_hour: 5
  user_upload_per_hour: 20
  debug_log_per_minute: 1
  qr_challenge_per_minute: 10
  qr_approve_per_minute: 30
  audio_quota_mb: 512
  debug_log_quota_mb: 100
```

## Environment Variable Overrides

All configuration values can be overridden via environment variables:

| Environment Variable | Description | Default |
|---------------------|-------------|---------|
| `SERVER_PORT` | Server port | 8080 |
| `SERVER_MODE` | Server mode (`development` or `production`) | development |
| `EXTERNAL_URL` | Frontend URL for OAuth redirects | http://localhost:5173 |
| `ELECTRON_REDIRECT_URL` | Deep link URL for Electron OAuth callback | orbital://auth/callback |
| `SERVER_CORS_ORIGINS` | CORS and WebSocket origins (comma-separated) | * |
| `LIVEKIT_URL` | LiveKit WebSocket URL | ws://localhost:7880 |
| `LIVEKIT_API_KEY` | LiveKit API key | dev_key |
| `LIVEKIT_API_SECRET` | LiveKit API secret | this_is_a_development_secret_key_32chars |
| `RELEASES_URL` | Where the desktop app's downloads and updates are served from | https://orbital-updates.encamy.com |
| `ROOM_MIN_USERS` | Minimum users per room | 2 |
| `ROOM_MAX_USERS` | Maximum users per room | 6 in `configs/config.yaml` (10 without a config file; the deploy compose sets 20) |
| `ROOM_DEFAULT_MAX_USERS` | Default max users | 6 in `configs/config.yaml` (10 without a config file and in the deploy compose) |
| `JWT_SECRET` | JWT secret for token signing | change-this-in-production |
| `SUPERADMIN_KEY` | The superadmin key, at least 32 characters. While set, it is the only valid key. See [Superadmin key](DEPLOYMENT.md#superadmin-key) | generated on the first start |
| `LOG_LEVEL` | Log level (debug, info, warn, error) | info |
| `LOG_REQUESTS` | Enable request logging | true |
| `METRICS_ADDR` | Listen address of the Prometheus endpoint (`/metrics`), e.g. `:9090`. See [Metrics](#metrics-prometheus) | unset (off) |
| `DATABASE_PATH` | SQLite database path | ./data/orbital.db |
| `DATA_DIR` | Uploaded files (avatars, audio, soundboard, emojis, badges, debug logs) | data |
| `NY2026_ENABLED` | Christmas 2026 advent calendar and trees. `false` reports the season inactive (no popup, no trees) and refuses opening days and decorating; test servers set it | true |
| `WRAPPED_ENABLED` | Orbital Wrapped 2026 (year-end personal stats, desktop only). `false` computes nothing and hides it; test servers set it | true |
| `WS_PING_TIMEOUT` | WebSocket ping timeout | 30s |
| `WS_PING_CHECK_INTERVAL` | WebSocket ping check interval | 10s |
| `RATE_LIMIT_AUTH_PER_MINUTE` | Login/register attempts per IP per minute | 10 |
| `RATE_LIMIT_GUEST_PER_HOUR` | Guest logins per IP per hour | 10 |
| `RATE_LIMIT_OAUTH_PER_MINUTE` | OAuth URL generations per IP per minute | 20 |
| `RATE_LIMIT_GUEST_UPLOAD_PER_HOUR` | Audio uploads per guest IP per hour | 5 |
| `RATE_LIMIT_USER_UPLOAD_PER_HOUR` | Audio uploads per logged-in IP per hour | 20 |
| `RATE_LIMIT_DEBUG_LOG_PER_MINUTE` | Debug-log uploads per user per minute | 1 |
| `RATE_LIMIT_QR_CHALLENGE_PER_MINUTE` | QR challenge creations per IP per minute | 10 |
| `RATE_LIMIT_QR_APPROVE_PER_MINUTE` | QR approvals per IP per minute | 30 |
| `RATE_LIMIT_AUDIO_QUOTA_MB` | Audio storage quota per user in MB | 512 |
| `RATE_LIMIT_DEBUG_LOG_QUOTA_MB` | Debug-log storage quota per user in MB | 100 |
| `EMOJI_MAX_CUSTOM` | Maximum number of custom emojis in the server library (clients page through it) | 2000 |
| `DISCORD_CLIENT_ID` | Discord OAuth client ID | (empty) |
| `DISCORD_CLIENT_SECRET` | Discord OAuth client secret | (empty) |
| `DISCORD_REDIRECT_URL` | Discord OAuth redirect URL | http://localhost:3000/api/auth/discord/callback |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID | (empty) |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret | (empty) |
| `GOOGLE_REDIRECT_URL` | Google OAuth redirect URL | http://localhost:3000/api/auth/google/callback |

## Rate Limits and Upload Quotas

Limits are enforced in memory per backend process and reset on restart. Client
IPs come from the first `X-Forwarded-For` entry because Orbital is deployed
behind Traefik; the direct peer address is the fallback.

Audio uploads are limited per IP and role. Debug-log uploads are limited per
authenticated user. Both upload types also enforce a per-user storage quota;
debug logs have no count cap. Existing debug-log files are measured at startup
so the storage quota includes logs created before the quota column existed.

## LiveKit Configuration

The Orbital uses LiveKit SFU for real-time voice/video communication. LiveKit is configured separately via `livekit/livekit.yaml`.

### Environment Variables for LiveKit

| Environment Variable | Description | Default |
|---------------------|-------------|---------|
| `LIVEKIT_URL` | WebSocket URL to LiveKit server | ws://localhost:7880 |
| `LIVEKIT_API_KEY` | API key for token generation | dev_key |
| `LIVEKIT_API_SECRET` | Secret for signing tokens | this_is_a_development_secret_key_32chars |
| `LIVEKIT_BOT_URL` | LiveKit URL given to bots that join voice (`POST /api/bot/v1/rooms/{id}/voice`), e.g. `ws://livekit:7880` for bots on the server's Docker network | `LIVEKIT_URL` |

### Production LiveKit URL

When deploying behind Traefik with SSL termination and path-based routing:
```bash
LIVEKIT_URL=wss://your-domain.com/livekit
```

For Docker Compose (internal communication):
```bash
LIVEKIT_URL=ws://livekit:7880
```

## Text Channels (Meilisearch)

Text channel messages are stored only in Meilisearch (`docs/specs/CHAT_SYSTEM.md`). Without `MEILI_URL`, text channels are disabled: the "Text" room type is hidden and creating one is rejected.

| Variable | Description | Default |
|----------|-------------|---------|
| `MEILI_URL` | Meilisearch base URL | development: `http://localhost:7700`; production: unset (disabled); deploy compose sets `http://meilisearch:7700` |
| `MEILI_API_KEY` | API key the backend uses. Falls back to `MEILI_MASTER_KEY` | development: `orbital-dev-meili-key` |
| `MEILI_MASTER_KEY` | Meilisearch master key (read by the Meilisearch container; production needs at least 16 bytes) | dev compose: `orbital-dev-meili-key` |
| `MEILI_INDEX` | Index name for messages | `text_messages` |
| `MEILI_MAX_INDEXING_MEMORY` | Indexing memory cap for the deploy container | `1Gb` |

Local development: `make meili-up` (starts the `meilisearch` service of `docker-compose.dev.yml`), then `make dev`; the development defaults match that container. Data lives in `./data/meilisearch`.

**The Meilisearch volume holds primary data.** Back it up before every release (`docs/specs/MEILI_RELEASE_BACKUP.md`). The deploy compose takes a daily snapshot (`MEILI_SCHEDULE_SNAPSHOT=86400`). `/api/health` reports `text_channels: ok | unavailable | disabled`; Meilisearch being down degrades text channels only.

## Attachments (S3 / Garage)

Text channel attachments are stored in an S3 bucket (Garage). Without endpoint, bucket and keys, attachments are disabled and the attachment button is hidden. YAML section: `chat_media`.

| Variable | Description | Default |
|----------|-------------|---------|
| `CHAT_MEDIA_S3_ENDPOINT` | S3 endpoint the backend uses (may be internal) | development: `http://localhost:3900`; production: unset (disabled) |
| `CHAT_MEDIA_S3_PUBLIC_ENDPOINT` | Host signed into presigned URLs; must be reachable by browsers and Electron (HTTPS in production) | `CHAT_MEDIA_S3_ENDPOINT` |
| `CHAT_MEDIA_S3_BUCKET` | Bucket name | `orbital-chat-media` |
| `CHAT_MEDIA_S3_ACCESS_KEY` / `CHAT_MEDIA_S3_SECRET_KEY` | Read/write key | development: `GARAGE_DEFAULT_ACCESS_KEY` / `GARAGE_DEFAULT_SECRET_KEY` from `.env` |
| `CHAT_MEDIA_S3_REGION` | S3 region | `garage` |
| `CHAT_MEDIA_MAX_IMAGE_MB` / `CHAT_MEDIA_MAX_AUDIO_MB` / `CHAT_MEDIA_MAX_VIDEO_MB` | Size limit per file | 20 / 25 / 100 |
| `CHAT_MEDIA_QUOTA_MB` | Storage per user; oldest unprotected files are removed when it is full | 5120 |
| `RATE_LIMIT_CHAT_UPLOAD_PER_HOUR` | Uploads per user per hour | 120 |

Local development: `make garage-up` (single-node Garage that creates the dev key and bucket). Production uses an external Garage; no bucket CORS or website access is needed.

## Search by image contents (Immich ML)

OCR and CLIP embeddings for image attachments come from an Immich machine-learning service. Without `CHAT_ML_URL` (or without attachments) the feature is off. YAML section: `chat_ml`. Details: `docs/specs/CHAT_SYSTEM.md` §7.13.

| Variable | Description | Default |
|----------|-------------|---------|
| `CHAT_ML_URL` | Immich ML base URL (port 3003) | unset (disabled); dev: `make ml-up`, then `http://localhost:3003` |
| `CHAT_ML_OCR_ENABLED` / `CHAT_ML_CLIP_ENABLED` | Turn OCR or image embeddings off separately | true / true |
| `CHAT_ML_OCR_MODEL` | OCR model, with a language prefix | `ESLAV__PP-OCRv5_mobile`/`PP-OCRv5_mobile` |
| `CHAT_ML_CLIP_MODEL` | CLIP model; must be multilingual. Changing it re-indexes every image | `XLM-Roberta-Large-Vit-B-16Plus` |
| `CHAT_ML_SEMANTIC_THRESHOLD` | Minimum score (0..1) of an image found only by meaning | 0.6 |
| `CHAT_ML_TIMEOUT_SECONDS` | Per request timeout (the first one may wait for a model download) | 120 |

Never expose Immich ML publicly. In production, attach the backend to Immich's network or publish port 3003 on a private interface.

## Noise suppression model (DeepFilterNet3)

The frontend downloads the DeepFilterNet3 files (about 13 MB, once per user, only for users who pick
it) from `https://orbital-updates.encamy.com/models/dfn3`. To host them yourself, build and upload
them ([noise-suppression/dfn3](../noise-suppression/dfn3/README.md)) and set `VITE_DFN3_ASSETS_URL`
when building the frontend. The server must allow cross-origin `GET` requests. Without the files,
DeepFilterNet3 falls back to RNNoise.

## Metrics (Prometheus)

Set `METRICS_ADDR` (YAML: `server.metrics_addr`), e.g. `:9090`, to serve Prometheus metrics at `http://<backend>:9090/metrics`. It is a separate listener on purpose: nginx forwards all of `/api` to the backend, and this port is never proxied. Don't publish it beyond the network Prometheus scrapes from. Code: `backend/internal/metrics`.

| Metric | Labels | Meaning |
|--------|--------|---------|
| `orbital_http_requests_total` | `method`, `route`, `code` | Requests served. `route` is the mux template (`/api/rooms/{id}`), never a raw path |
| `orbital_http_request_duration_seconds` | `method`, `route` | Latency histogram |
| `orbital_http_requests_in_flight` | | Requests being served now |
| `orbital_websocket_clients` / `orbital_websocket_room_clients` | | Connected WebSocket clients / those subscribed to a room |
| `orbital_external_requests_total` | `service` | Calls to outside services |
| `orbital_external_errors_total` | `service`, `reason` | Failed calls |
| `orbital_external_request_duration_seconds` | `service` | Latency histogram of outside calls |
| `orbital_build_info` | `version` | Always 1 |
| `go_*`, `process_*` | | Go runtime and process |

`service` is `link_preview` (link previews and theme image copies), `ml` (Immich ML predict), `email` (SMTP), `push_fcm` or `push_webpush`. `reason` is `timeout`, `canceled`, `proxy` (the outbound proxy refused or is down), `dns`, `tls`, `network`, `http_4xx`, `http_5xx` or `other`. Link previews of dead or private pages show up as `http_4xx`/`dns`, so alert on the ratio and on `proxy`/`timeout`, not on every error. GIF search (KLIPY/Giphy) runs in the browser and is not measured.

Example scrape config:

```yaml
scrape_configs:
  - job_name: orbital
    static_configs:
      - targets: ["orbital-backend:9090"]
```

### Grafana dashboard

[`docs/monitoring/grafana-dashboard.json`](monitoring/grafana-dashboard.json) covers the backend and LiveKit (enable LiveKit metrics with `prometheus: port: 7789` in `livekit.yaml`). Import it in Grafana (Dashboards → New → Import) and pick the Prometheus data source. It expects both targets in one job, told apart by a `name` label; the `Backend`/`LiveKit` variables at the top select them (defaults `orbital-backend` and `orbital-livekit`):

```yaml
  - job_name: orbital
    static_configs:
      - targets: ["orbital-backend:9090"]
        labels:
          name: orbital-backend
      - targets: ["livekit:7789"]
        labels:
          name: orbital-livekit
```

The top row answers "is something wrong?" (up/down, restarts, 5xx ratio, p95 latency, outside call errors, call quality, packet loss, join latency). The rows below say where: 5xx/4xx by route, a per-route table for the selected range, outside call errors by service and reason, the LiveKit join funnel, and loss/jitter/RTT split by direction (incoming = the sender's network, outgoing = the listener's). Restarts of either process show as annotations.

### Alerts

[`docs/monitoring/orbital-alerts.yml`](monitoring/orbital-alerts.yml) holds Prometheus alerting rules for failing outside calls; [`docs/monitoring/alertmanager.yml`](monitoring/alertmanager.yml) routes them (fill in one receiver first). Email failures are critical. Push and Immich ML failures are warnings, and become critical when ≥90% of calls fail for 15 minutes. Link previews alert only on causes that are on our side: a failing outbound proxy, or more than 20% timeouts/network/5xx errors; dead links (`http_4xx`, `dns`) never alert. `canceled` is ignored. Error series appear only on the first failure, so the rules also match a series that is new within 10 minutes; otherwise `increase()` would miss the first failure after a restart. A backend that can't be scraped alerts as well, because without a scrape there are no error metrics either. The rules match the backend by the `name="orbital-backend"` scrape label.

Example alert expression (more than 20% of link previews failing because of the proxy or timeouts):

```promql
sum(rate(orbital_external_errors_total{service="link_preview",reason=~"proxy|timeout"}[10m]))
  / sum(rate(orbital_external_requests_total{service="link_preview"}[10m])) > 0.2
```

## Usage

### Running with Default Config

```bash
cd backend
go run ./cmd/server
# Uses configs/config.yaml
```

### Running with Custom Config File

```bash
cd backend
go run ./cmd/server -config=/path/to/custom.yaml
```

### Running with Environment Variables

```bash
# Override specific values
cd backend
SERVER_PORT=9090 LIVEKIT_URL=ws://localhost:7880 go run ./cmd/server
```

### Docker Usage

```bash
# With environment variables
docker run -e SERVER_PORT=8080 -e LIVEKIT_URL=ws://livekit:7880 orbital-backend

# With custom config file (mounted)
docker run -v /path/to/config.yaml:/app/configs/config.yaml orbital-backend
```

## Configuration Priority

The system loads configuration in this priority order (highest to lowest):

1. **Environment Variables** - Override everything
2. **YAML Config File** - Custom config file path
3. **Default Config** - Hardcoded defaults

## Development vs Production

### Development (Default)

```yaml
server:
  port: "8080"
  mode: "development"
  cors_origins:
    - "*"

logging:
  level: "debug"
  request_logging: true
```

### Production

```yaml
server:
  port: "8080"
  mode: "production"
  external_url: "https://yourdomain.com"
  cors_origins:
    - "https://yourdomain.com"
    - "https://app.yourdomain.com"

logging:
  level: "warn"
  request_logging: false

```

Or via environment variables:

```bash
export SERVER_MODE=production
export SERVER_CORS_ORIGINS=https://yourdomain.com
export LOG_LEVEL=warn
export LOG_REQUESTS=false
export LIVEKIT_URL=wss://your-domain.com/livekit
```

## Security Notes

1. **JWT_SECRET**: Change this to a secure random string in production!
   ```bash
   openssl rand -base64 32
   ```

2. **LIVEKIT_API_SECRET**: Change this to a secure random string in production!
   ```bash
   openssl rand -base64 32
   ```

3. **CORS Origins**: In production, specify exact domains instead of using `*`.

4. **OAuth Secrets**: Never commit `DISCORD_CLIENT_SECRET` or `GOOGLE_CLIENT_SECRET` to version control.

5. **Security self-check**: Open `/superadmin` with the superadmin key, then **Security**, to review the running backend configuration. Each check includes an exact remediation step. Restart the backend after changing environment variables.

## Deployment

Check `.github/workflows/deploy.yml` to see how it is deployed in the real world

### Docker Compose

The production deployment uses host networking for LiveKit:

```bash
# Copy the deployment compose file
cp docker/docker-compose.deploy.yml /opt/orbital/docker-compose.yml

# Start services
cd /opt/orbital && docker compose up -d
```

### Required Ports

| Port | Protocol | Purpose |
|------|----------|---------|
| 7880 | TCP | API/WebSocket signaling |
| 7881 | TCP | ICE/TCP fallback |
| 3478 | UDP | TURN/UDP relay |
| 62000-65535 | UDP | WebRTC media |
| 5349 | TCP | TURN/TLS |

## Files

### Configuration Files

- `.env.example` - Example environment variables
- `backend/configs/config.yaml` - Main YAML configuration

### Source Files

- `backend/internal/config/config.go` - Config loader with YAML + env var support
- `backend/internal/config/livekit.go` - LiveKit configuration
- `backend/cmd/server/main.go` - Application entry point