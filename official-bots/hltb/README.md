# HowLongToBeat bot

`/howlongtobeat <query>` and `/hltb <query>` look a game up on [HowLongToBeat](https://howlongtobeat.com) and post how long it takes to beat it: Main Story, Main + Extra and Completionist, with a link to the game's page and up to three other matches.

- Everyone in the channel sees the answer. "No games found" and errors are shown only to the user who asked.
- Times follow HowLongToBeat's style: minutes under an hour, otherwise hours rounded to the half hour; `—` when nobody has logged that kind of run.

## Approvals

| | |
|---|---|
| Intents | `interactions` |
| Permissions | `view_room`, `send_messages` |

## Environment

| Variable | Default | |
|---|---|---|
| `ORBITAL_URL` | `http://backend:8080` | The Orbital server (the internal Docker network in production) |
| `ORBITAL_BOT_TOKEN` | | The bot token. Compose passes `HLTB_BOT_TOKEN` from `.env`. Empty: the bot logs why and idles |

## Outside services

howlongtobeat.com, through [`github.com/forbiddencoding/howlongtobeat`](https://github.com/forbiddencoding/howlongtobeat) (unofficial; it scrapes the site's search API, so a site change can break it). The bot sends only the search text. Answers are cached for 10 minutes (256 queries), and searches run one at a time (the library's client isn't safe for concurrent use), each with a 10 s timeout. Its privacy policy: `frontend/src/components/legal/bots/HltbPolicy.vue` (`/legal/bots/hltb`).

## Run it locally

1. `make dev` (backend on `:8080`).
2. Settings → Developer → New bot ("HowLongToBeat", intents and permissions above, privacy policy link `https://<server>/legal/bots/hltb`; links must be https, so leave it empty on a plain-http dev server). Copy the token.
3. Admin → Bots: approve it, then "Mark as official".
4. Put `HLTB_BOT_TOKEN=<token>` in `.env`, then `make bots-up`. Logs: `docker logs -f orbital-bot-hltb`.
5. In a text channel: `/hltb elden ring`.

Without Docker: `cd official-bots/hltb && ORBITAL_URL=http://localhost:8080 ORBITAL_BOT_TOKEN=… go run .`

Tests: `go test ./...` here, or `make test-official-bots`. They use a fake HowLongToBeat and a fake Orbital API.
