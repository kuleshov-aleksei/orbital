# Development

## Tech stack

| Part | Stack |
|---|---|
| Frontend | Vue 3 + TypeScript + Tailwind CSS, Pinia, LiveKit Client SDK, PixiJS (spatial world) |
| Backend | Go, gorilla/mux + gorilla/websocket, LiveKit Server SDK, SQLite |
| Media | LiveKit SFU |
| Text channels | Meilisearch (message store and search) |
| Attachments | S3 via Garage, libvips for thumbnails |
| Image search | Immich machine-learning service (OCR + CLIP) |
| Desktop | Electron + Vite (`electron/`) |

Agent and contributor guidelines, including common traps, are in [AGENTS.md](../AGENTS.md). Area notes: [accounts & legal](specs/ACCOUNTS.md), [text channels](specs/CHAT_DEV_NOTES.md), [offline](specs/OFFLINE.md), [soundboard](specs/SOUNDBOARD.md), [Electron](specs/ELECTRON.md), [Android](specs/ANDROID.md), [PWA](PWA.md), [permissions](PERMISSIONS.md#for-developers).

## Prerequisites

- Node.js 26 and pnpm (the Docker images build with `node:26`)
- Go 1.27 (see `backend/go.mod`)
- libvips (the backend uses it through bimg)
- Docker & Docker Compose (LiveKit and the optional services run in containers)

## Running locally

```bash
make install   # frontend + backend dependencies
docker compose -f docker-compose.dev.yml up -d livekit   # `make dev` does not start LiveKit
make dev       # frontend (:3000) + backend (:8080)
```

The development defaults point at the containers below, so each feature works once its container is up:

| Command | Starts | Needed for |
|---|---|---|
| `make meili-up` | Meilisearch | Text channels |
| `make garage-up` | Garage S3 (single node; creates the dev key and bucket) | Attachments. The backend reads the key from `GARAGE_DEFAULT_*` in `.env` |
| `make ml-up` | Immich ML | Search by image contents; also set `CHAT_ML_URL=http://localhost:3003` |

Each one has a matching `*-down` command. Without a service, its feature turns itself off.

**Official bots** run in Docker against `make dev`: `make bots-up` / `make bots-down` (tokens from `.env`, see each bot's README). The music bot's visualizer (`MUSIC_VISUALIZER=1`) needs a GPU:

- **NVIDIA GPU** (the dev machine): install the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) and check that `docker info | grep -i runtimes` lists `nvidia`. `make bots-up` then adds `docker-compose.dev.nvenc.yml`, and the bot draws and encodes on the card. Blackwell cards (RTX 50xx) need driver 570 or newer.
- **No GPU**, or `BOTS_GPU=none make bots-up`: audio only. `make visual-check` draws on the CPU, small (see [official-bots/music/README.md](../official-bots/music/README.md)).

The music bot is written in Rust: `make lint` and `make test-official-bots` cover it when `cargo` is installed, and say so when they skip it.

## Commands

| Command | Description |
|---|---|
| `make help` | List all commands |
| `make install` | Install all dependencies |
| `make dev` | Run development servers |
| `make dev-public` | Run development servers on 0.0.0.0 with HTTPS |
| `make dev-electron` | Run the Electron app in dev mode |
| `make build` | Build frontend and backend |
| `make run-built` | Run the production build locally (nginx + binary) |
| `make lint` | Lint changed and untracked files (ESLint runs with `--fix`), typecheck frontend and Electron |
| `make lint-full` | Lint all frontend sources |
| `make check` | Frontend type check |
| `make test` | Full test suite (Playwright e2e in Docker) |
| `make test-headed` | Playwright tests in headed mode |
| `make test-unit` | Frontend unit tests |
| `make test-backend` | Backend Go unit tests (what PR CI runs) |
| `make test-integration` | Backend integration tests (starts Meilisearch and Garage) |
| `make e2e-textchat` | Live text channel check on a throwaway backend and index |
| `make docker-build` | Build Docker images |
| `make docker-up` / `make docker-down` | Run / stop with Docker Compose |
| `make build-electron` | Build the Electron app |
| `make build-electron-linux` | Linux build (.AppImage, .deb, .tar.gz) |
| `make build-electron-win` | Windows build |
| `make build-electron-all` | All platforms |
| `make licenses` | Generate license information for dependencies |
| `make clean` | Remove build artifacts |

Use `make build` rather than running `go build` / `pnpm build` by hand.

## Docker sandbox (sbx)

Agents can run in a Docker Sandboxes micro VM (`sbx`). The repo is mounted from the host over virtiofs, so edits show up on the host at once, but the VM has its own Docker daemon, disk and network firewall. The steps below recreate, from scratch, a sandbox that can run, build, lint and test the app (including `make test-e2e-docker`, `make e2e-textchat` and the `orbital-visual-check` screenshots) without touching the host's data.

### 1. Create the sandbox (on the host)

Run from the repo folder (`~/github/orbital`). The e2e image (Playwright base, browsers, Go and Node dependencies) does not fit the default 10 GB Docker disk, and the size is fixed when the sandbox is created, so set it up front:

```bash
sbx settings set sandbox.disk.dockerVolume 30g             # default for every new sandbox (optional)
DOCKER_SANDBOXES_DOCKER_SIZE=50g sbx run --name orbital claude   # this sandbox; the env var wins over the setting
```

Then, with the sandbox name from above, open the firewall for the hosts the setup and tests need. Everything else they use (npm, Go proxy, GitHub, nodejs.org, Docker Hub, the Playwright CDN, Debian apt) is reachable by default.

```bash
# Dockerfile.playwright (make test-e2e-docker) installs from Ubuntu's Azure mirror
sbx policy allow network --sandbox orbital azure.archive.ubuntu.com
# Toolchain installers used by scripts/sandbox-setup.sh (pnpm, Go) and the linter docs
sbx policy allow network --sandbox orbital get.pnpm.io,go.dev,golangci-lint.run
# Rust: rustup, the toolchain, and crates (the music bot). LiveKit's crate also
# downloads its prebuilt WebRTC from GitHub releases (github.com, release-assets.githubusercontent.com)
sbx policy allow network --sandbox orbital sh.rustup.rs,static.rust-lang.org,crates.io,index.crates.io,static.crates.io
# context7 docs MCP: the MCP endpoint is mcp.context7.com, context7.com alone is not enough
sbx policy allow network --sandbox orbital context7.com,mcp.context7.com
# maven build
sbx policy allow network --sandbox orbital maven.google.com
# STUN services
sbx policy allow network --sandbox orbital stun.l.google.com,stun1.l.google.com,global.stun.twilio.com
# Optional, only for `make ml-up` (Immich ML downloads its models from Hugging Face)
sbx policy allow network --sandbox orbital huggingface.co,cdn-lfs.hf.co,cdn-lfs-us-1.hf.co,cas-bridge.xethub.hf.co,cas-server.xethub.hf.co,us.aws.cdn.hf.co,transfer.xethub.hf.co
```

The sandbox gets no GitHub credentials: agents don't commit, and pushes are done by hand on the host.

A blocked request comes back as HTTP 403 with a body that says why. "Approval required for <host>" means a pending approval: answer it with `sbx policy approval ls` / `sbx policy approval respond`, or add the allow rule above.

### 2. Set up the sandbox (inside the VM)

```bash
bash scripts/sandbox-setup.sh     # toolchain + make install; idempotent, prints a tool check and free Docker disk
make meili-up garage-up
docker compose -f docker-compose.dev.yml up -d livekit
make build
```

`scripts/sandbox-setup.sh` installs what the VM image lacks, at the versions it pins at the top (override with env vars, e.g. `GO_VERSION=1.27.6`): the apt packages for the CGO backend build and the dev scripts (`gcc`, `g++`, `libvips-dev`, `libopus-dev`, `libopusfile-dev`, `pkgconf`, `opus-tools`, `sqlite3` for `make e2e-textchat`) and the music bot (`clang-22`: LiveKit needs 21 or newer; `libglib2.0-dev`; Mesa's EGL and GLES; the fonts it draws with), FUSE and GTK (`fuse3`, `libfuse2t64`, `libgtk-3-0t64`) to run the desktop AppImage, nvm and Node 26, pnpm, Go (from go.dev into `/usr/local/go`), golangci-lint, Rust (rustup into `~/.cargo`, with clippy and rustfmt), JDK 21 and the Android SDK for `make build-android` (into `~/android-sdk`, at the versions in `docker/Dockerfile.android`), mingw-w64 and the Rust Windows target for `make build-win-audiocap`, and Playwright Chromium for the visual-check skill (the e2e image brings its own). It also runs `make install` and checks the firewall for the hosts above. Steps that are already done are skipped; to upgrade Go, `sudo rm -rf /usr/local/go` and rerun; to upgrade Rust, `rustup update`.

### 3. Open the app from the host (optional)

Services in the VM are not reachable from the host until you publish their ports. Inside the VM, `localhost` works as usual. To use `make dev` in a host browser, publish these ports on the host:

```bash
sbx port publish orbital 3000:3000          # Vite dev server; it proxies /api and /ws to the backend (:8080)
sbx port publish orbital 7880:7880          # LiveKit signalling (the browser connects to ws://localhost:7880)
sbx port publish orbital 7881:7881          # LiveKit media, ICE over TCP (fallback)
sbx port publish orbital 7881:7881/udp4     # LiveKit media, ICE over UDP
sbx port publish orbital 3900:3900          # Garage S3: chat attachments load from presigned http://localhost:3900 URLs
```

Optional, when you use them: `8025:8025` (Mailpit UI, `make mail-up`) and `3090:3090` (the `make screenshots-seed` demo frontend). `sbx port ls orbital` lists what is published; `sbx port unpublish orbital 3000:3000` removes one.

- **LiveKit ports must keep their numbers** (`7880:7880`, not `17880:7880`): the backend hands the browser `ws://localhost:7880`, and LiveKit advertises `127.0.0.1:7881` in its ICE candidates. Stop the host's own LiveKit (`docker compose -f docker-compose.dev.yml stop livekit`) before publishing them. Vite can move (`3001:3000`) if the host already uses 3000.
- **LiveKit advertises 127.0.0.1.** By default it advertises the VM's own address, which the host can't reach, so calls would connect but carry no audio. The setup script sets `LIVEKIT_NODE_IP=127.0.0.1`, which `docker-compose.dev.yml` passes as `--node-ip`. If LiveKit was started before that, recreate it: `docker compose -f docker-compose.dev.yml up -d --force-recreate livekit`. In-VM clients (Playwright) reach `127.0.0.1` too.

### Quirks, and what the setup script does about them

- **The host's `data/` is unreadable inside the VM.** Host Docker (root) created `data/meilisearch` and `data/garage`, and virtiofs checks access as the host user, so everything under `data/` returns EACCES for the agent, `sudo` and containers alike. Meilisearch fails with "Permission denied (os error 13)" and Garage panics with "Unable to read or generate node ID". Even if it were readable, a second Meilisearch/Garage must not share the host's live data. The script sets `ORBITAL_DEV_DATA=~/orbital-dev-data`, which `docker-compose.dev.yml` uses in place of `./data`.
- **The backend's data is shared with the host.** `backend/data/` (SQLite DB, avatars, audio, soundboard, emojis, badges, debug logs) is readable, but it is the host's real dev data. The script sets `DATABASE_PATH` and `DATA_DIR` to `~/orbital-dev-data/backend`, so the sandbox starts with an empty database.
- **`docker-compose` is missing.** The VM has only the Compose v2 plugin (`docker compose`), and the Makefile calls `docker-compose`, so the script installs a shim at `/usr/local/bin/docker-compose`.
- **New PATH entries never take effect.** Claude Code's Bash tool resets PATH after sourcing `/etc/sandbox-persistent.sh`, so PATH changes there are lost, and Node/pnpm from `~/.bashrc` are not found (`bash -l -c` works). The script symlinks `node`, `npm`, `npx`, `pnpm`, `golangci-lint` and the Rust tools (`cargo`, `rustc`, `rustup`, `rustfmt`, clippy) and clang 22 as `clang` into `~/.local/bin`, which is already on the harness PATH. After `nvm install` of a new Node version, rerun the script. Plain `export VAR=value` lines in the env file do work.
- **The Docker disk fills up.** A failed image build leaves gigabytes of build cache. Check with `df -h /var/lib/docker` and `docker system df`, and free space with `docker builder prune -af`.
- **nvm refuses to run.** The VM sets `NPM_CONFIG_PREFIX`, which nvm rejects. The script unsets it, and adds `unset NPM_CONFIG_PREFIX` to `~/.bashrc` for interactive shells.
- **No `git push`.** `origin` uses SSH (port 22 is closed) and the sandbox has no GitHub credentials. That is intended: push from the host. Fetching works over HTTPS (`git fetch https://github.com/kuleshov-aleksei/orbital`).
- **Push notifications are off.** `FCM_CREDENTIALS_FILE` in `.env` points at a host path that doesn't exist in the VM. The backend only logs a warning and turns mobile push off.
- **The advent calendar and Wrapped are off in test servers.** Playwright e2e and `make screenshots-seed` start their backends with `NY2026_ENABLED=false` and `WRAPPED_ENABLED=false`; in season both pop up over the app and block clicks. `make dev` keeps it on.

## Related docs

- [CONFIGURATION.md](CONFIGURATION.md): settings and environment variables
- [specs/CHAT_SYSTEM.md](specs/CHAT_SYSTEM.md): text channel design
- [notes/MIGRATION_TO_S3.md](notes/MIGRATION_TO_S3.md): release and update storage
- [SPATIAL_WORLDS.md](SPATIAL_WORLDS.md), [SOUND_PACKS.md](SOUND_PACKS.md): content pipelines

## Building on Windows

Don't... Simply don't. If you value your time, avoid building this project on Windows at any cost.

- Make scripts won't work out of the box.
- The backend fails with odd libvips errors (`h2non\bimg@v1.1.9\image.go:93:49: undefined: Gravity`), so you will have to run it in Docker.
