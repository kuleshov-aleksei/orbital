# Orbital Bot API v1

What a bot developer needs to build a bot for an Orbital server. Every server serves these files for the API version it runs at `https://<server>/api/bot/v1/docs/` (no token needed).

**Building with an AI agent?** Point it at [`llms.txt`](llms.txt): a complete guide written for agents. Settings → Developer has a ready prompt for each bot.

| File | What it is |
|---|---|
| [`llms.txt`](llms.txt) | The guide for AI agents (and people): protocol, endpoints, limits, permission bits, a checklist |
| [`openapi.yaml`](openapi.yaml) | REST API (OpenAPI 3.1): every endpoint, its checks and errors |
| [`gateway.schema.json`](gateway.schema.json) | Gateway frames (JSON Schema 2020-12): ops, events by intent, close codes |
| [`schemas.json`](schemas.json) | Every request, response and event type. **Generated** from the server's Go types; don't edit |
| [`examples/orbital-bot.mjs`](examples/orbital-bot.mjs) | A complete client in ~200 lines (Node ≥ 22, no dependencies): gateway, heartbeats, reconnects, REST with rate-limit retries |
| [`examples/dice-bot.mjs`](examples/dice-bot.mjs) | An example bot: `/roll` with a button, a form, a reply to pings |

## Getting a bot running

1. **Create the bot:** Settings → Developer → New bot. Pick the permissions and **intents** (event families) it needs. Copy the token: it is shown once.
2. **Wait for review:** the server owner approves it (possibly with fewer permissions). Until then the gateway closes with `4002`.
3. **Run it:** download `examples/orbital-bot.mjs` and `examples/dice-bot.mjs` into one folder, then `ORBITAL_URL=https://your.server ORBITAL_BOT_TOKEN=… node dice-bot.mjs`.

## How it works

- **Events** come over one WebSocket, `GET /api/bot/v1/gateway?v=1`: `hello` → you send `identify {token, intents}` → `ready` (a snapshot: the bot, the rooms it can view, roles, its commands) → `heartbeat` every `heartbeat_interval_ms` → events as `dispatch {t, s, d}`. One connection per bot.
- **Missed events are lost.** There is no resume or replay: after a reconnect, re-read what you need (`ready`, `GET /rooms`, `GET /members`).
- **Actions** go through REST at `/api/bot/v1` with `Authorization: Bot <token>`.
- **A bot only hears what concerns it:** messages that ping it (mention, its role, a reply, a DM), its interactions, and the intents it was approved for. It never receives all traffic.
- **Permissions** are a member's: the bot's role holds what the owner approved, and every action runs the checks a member would get. A room it can't view answers `404`.
- **Slash commands:** `PUT /commands` after every `ready`. Commands of a bot offline for 12 h are removed.
- **Interactions** (commands, button clicks, form submits) must be answered within **3 s** through `POST /interactions/{id}/{token}/callback`; `defer` buys 15 minutes for follow-ups.

| Intent | Events |
|---|---|
| `pings` | `message_create`, `message_update`, `message_delete` |
| `interactions` | `interaction_create` |
| `voice_states` | `voice_state_update` |
| `members` | `member_add`, `member_update`, `member_remove` (and `GET /members`) |
| `rooms` | `room_create`, `room_update`, `room_delete` |
| (always) | `bot_permissions_update` |

## Rules worth knowing

- **Never put the token in a URL or a log.** Regenerating it closes the live connection with `4011`.
- **Close codes** `4001`–`4004`, `4010`–`4012` mean "don't reconnect"; others: reconnect with backoff, at most one `identify` per 5 s.
- **Rate limits:** 50 requests/s per bot, 5 messages per 5 s per channel. Honour `429 retry_after_ms`.
- **Idempotency:** send `Idempotency-Key` on POSTs you may retry.
- **Components** (panels, buttons, galleries) always come with plain-text `content`: older apps and pushes show that.

## Compatibility

v1 only grows: new optional fields, new enum values, new events behind new intents. **Ignore what you don't know** (fields, events, ops, enum values; each type says how to treat unknown values). A breaking change would be v2, with v1 kept for at least 6 months.

For Orbital server developers: these files live in `backend/internal/botapi/devdocs/` and are built into the server binary. The design is in `docs/specs/BOTS.md`. `go test ./internal/botapi/ -run TestContract` pins the JSON of every type (`backend/internal/botapi/testdata/`), keeps `schemas.json` in step with the Go types, and fails when a route, event or permission bit is missing from these docs. Regenerate after an additive change with `-update` and review the diff. `make e2e-bots` runs scripted bots and this folder's example bot against a throwaway server.
