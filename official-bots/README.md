# Official bots

Bots we write, ship and run with Orbital itself. They use the public Bot API (`/api/bot/v1`, docs served at `<server>/api/bot/v1/docs/llms.txt`, source in `backend/internal/botapi/devdocs/`) exactly as an outside bot does: no internal endpoints, no database access, no shortcuts. If an official bot needs something the API lacks, add it to the API (and its public docs) first.

| Bot | Commands | Intents | Permissions |
|---|---|---|---|
| [`hltb`](hltb/README.md) | `/howlongtobeat`, `/hltb <query>` | `interactions` | `view_room`, `send_messages` |
| [`music`](music/README.md) (Rust) | `/play <query>`, `/skip`, `/pause`, `/resume`, `/stop`, `/queue` | `interactions`, `voice_states` | `view_room`, `send_messages`, `connect`, `speak` |

Shared code:

- [`orbitalbot-go`](orbitalbot-go/): the Go client (gateway with heartbeats, dead-link detection and reconnects; REST with 429 retries and idempotency keys; `RegisterCommands`, which retries temporary failures). A port of `devdocs/examples/orbital-bot.mjs`. Outside bots use it too: they pin a server release by its tag (`go get …/orbitalbot-go/v3@3.17.0`, a pseudo-version), and the bot builder prompt pins the server's own version. Its module path ends in the server's major version (`…/orbitalbot-go/v3`): before releasing a new major, rename the module and update every bot's `require`/`replace` and imports, or `go get` at that release fails. Changes to it must stay backward compatible within a major.

## Rules

1. **One directory per bot**, `official-bots/<name>/`, a short lowercase name. It is its own module (`go.mod` with module `github.com/kuleshov-aleksei/orbital/official-bots/<name>`, or `Cargo.toml`, …), so its dependencies never touch the backend's. A Go bot imports the shared client with a `replace` directive:

   ```
   require github.com/kuleshov-aleksei/orbital/official-bots/orbitalbot-go/v3 v3.0.0
   replace github.com/kuleshov-aleksei/orbital/official-bots/orbitalbot-go/v3 => ../orbitalbot-go
   ```

   Put the full patch version in the `go` line (`go 1.27.5`), as in `backend/go.mod`. The builder image runs with `GOTOOLCHAIN=local`, so the build fails on a host whose cached `golang:1.27-alpine` is older: run `docker pull golang:1.27-alpine` there (the deploy workflow builds with `--pull`).

   Bots in another language follow the same rules. The music bot is a Rust package (`Cargo.toml`, `Cargo.lock`); its image build runs `cargo clippy` and `cargo test`. Its client (`music/src/orbital.rs`) follows `backend/internal/botapi/devdocs/examples/orbital-bot.mjs`.
2. **A `README.md` per bot** lists its commands, the intents and permissions to approve, its environment, the outside services it calls, and how to run it locally. Add it to the table above.
3. **Least privilege.** Ask only for the intents and permissions the bot uses. Most command bots need the `interactions` intent and `view_room` + `send_messages`. A bot that needs `members`, `manage_*` or `administrator` needs a reason in its README.
4. **Configuration from the environment.** `ORBITAL_URL` (default `http://backend:8080`) and `ORBITAL_BOT_TOKEN`. Never log the token, never put it in a URL (the Go client sends it only in the `Authorization` header).
5. **Register commands in `OnReady` with `RegisterCommands`**, passing the handler's `ctx`: it retries network errors and 5xx until that connection closes, and returns a `*CommandsRejectedError` (log its `Errors`) when the set itself is wrong. A single `PutCommands` that fails leaves the bot online without its commands until the next reconnect.
6. **Never exit on a refusal.** On a missing token or a fatal close code (`4001`–`4004`, `4010`–`4012`), log one clear line and wait for SIGTERM. Exiting makes `restart: unless-stopped` loop the bot against the server (and hit the identify limit). Reconnect with backoff on every other close (the shared client does).
7. **Answer interactions within 3 s.** Anything that calls an outside service sends `defer` first, then a follow-up, with a timeout. Errors and "nothing found" answer ephemerally; never leave the user with "didn't respond".
8. **Be polite to outside services:** a short cache, bounded concurrency, timeouts. Never log what users typed.
9. **Privacy.** Every official bot has its own short privacy policy, kept out of the main Privacy Policy (a server may run none of the bots): a component in `frontend/src/components/legal/bots/`, registered in `bots.ts` (with its own `lastUpdated`), served at `/legal/bots/<name>`. It says what the bot gets, who else sees it and what it keeps, in plain language: no hostnames, ports or protocols. A change in what the bot sends where (even a search term to a new outside service) updates it in the same change.
10. **Tests never hit the real outside service or a real server:** fake the upstream behind an interface and the Orbital API with `httptest`.

## Container

`<name>/Dockerfile`, built with the context `official-bots/` (so it can copy the shared client):

```sh
docker build -f official-bots/<name>/Dockerfile official-bots
```

- Multi-stage. For Go: `golang:1.27-alpine`, `golangci-lint run` as a gate (same version as `docker/Dockerfile.backend`), `CGO_ENABLED=0 go build -trimpath -ldflags "-X main.version=${VERSION}"`.
- Runtime: a small base (`alpine:3.24` + `ca-certificates`), `USER 65534:65534`, no `EXPOSE`, nothing written to disk.
- For Node: `node:<version>-trixie-slim` (native LiveKit binaries need glibc), `pnpm install --frozen-lockfile`, typecheck and tests as the gate, then production dependencies only in the runtime stage; same user, no `EXPOSE`.

## Compose

Every bot is a service in **both** `docker/docker-compose.deploy.yml` and `docker-compose.dev.yml`, with this hardening:

```yaml
  bot-<name>:
    image: orbital-bot-<name>:${VERSION}          # dev: build: {context: ./official-bots, dockerfile: <name>/Dockerfile}
    restart: unless-stopped
    environment:
      - ORBITAL_URL=http://backend:8080          # dev: http://host.docker.internal:8080 + extra_hosts host-gateway
      - ORBITAL_BOT_TOKEN=${<NAME>_BOT_TOKEN:-}
    depends_on: [backend]                         # dev: none (the backend runs on the host)
    networks: [orbital-network]                   # dev: the default network
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    deploy:
      resources:
        limits: {cpus: "1", memory: 512M, pids: 64}
```

- **No `ports:`.** Nothing reaches a bot from outside; it only connects out.
- **Internal network only** for the backend: `http://backend:8080` on `orbital-network`. Plain HTTP is fine there; it never leaves the host.
- **Never `env_file: .env`**: it would hand the bot every secret of the stack. Pass the bot's own token by interpolation, `<NAME>_BOT_TOKEN` in the host's `.env`.
- Dev services carry `profiles: ["bots"]`, so `docker compose up` alone doesn't start them; `make bots-up` does.
- **1 CPU / 512 MB is the rule.** One exception: the music bot, whose visualizer (opt-in) draws and pipes 1080p30 video, gets 2 CPUs and 1 GB, and 3 CPUs (pinned to the Orange Pi's fast cores) in `docker/docker-compose.music-rkmpp.yml`. That file and `docker-compose.dev.nvenc.yml` add only the GPU and encoder devices it needs.

## Wiring a new bot

- [ ] `official-bots/<name>/`: module, code, tests, `Dockerfile`, `README.md`; a row in the table above.
- [ ] Both compose files (above); `<NAME>_BOT_TOKEN` in `.env.example`.
- [ ] `.github/workflows/deploy.yml`: build `orbital-bot-<name>:${VERSION}` and add it to the image-cleanup loop.
- [ ] `.github/workflows/pr-tests.yml`: add a Go module to the `official-bots` matrix (the Rust music bot is left out: its image build runs its tests). `make test-official-bots` and `make lint` pick up every Go module and Rust package by themselves.
- [ ] `Makefile`: add the service to `bots-up` / `bots-down`.
- [ ] Its privacy policy page (`frontend/src/components/legal/bots/`, rule 9).
- [ ] `docs/DEPLOYMENT.md`: the token step.

## Running one

1. In Orbital, Settings → Developer → New bot: the name, avatar and description users see, and the intents and permissions from the bot's README. Copy the token (shown once).
2. In the bot's settings, set "Privacy policy link" to `https://<server>/legal/bots/<name>`, so its profile links to it. The superadmin approves it in the console (`/superadmin` → Bots), then clicks "Mark as official" so its BOT badge shows the checkmark ("Official Orbital Bot"). Until approval the gateway refuses it (`4002`) and the bot idles. Transferring the bot to another owner removes the mark.
3. Put the token in `.env` as `<NAME>_BOT_TOKEN` (production: `/opt/orbital/.env`), then `docker compose up -d bot-<name>` (dev: `make bots-up`, with `make dev` running).

A bot with a helper service (the music bot's NodeLink) gets the same hardening for the helper, and in production a compose profile, so the operator opts in (`COMPOSE_PROFILES=music`). In dev the helper has a network of its own, shared only with the bot. In production NodeLink runs on another host (`docker/docker-compose.nodelink.yml`), so it is the one service here with a published port: on a private address only.

Tests: `make test-official-bots`. Lint: `make lint` (or `make lint-official-bots`).
