#!/usr/bin/env bash
# Live media check of the music bot (`make music-check`). Starts a throwaway
# NodeLink from the `nodelink` service of docker-compose.dev.yml (same image,
# hardening and settings), on a local port, then runs
# official-bots/music/scripts/media-check.ts against the dev LiveKit.
# Needs: LiveKit dev running (docker compose -f docker-compose.dev.yml up -d
# livekit), `pnpm install` in official-bots/music, and internet access for
# NodeLink (it plays a real YouTube search). Cleans up after itself.
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${MUSIC_CHECK_PORT:-3399}"
LIVEKIT_URL="${MUSIC_CHECK_LIVEKIT_URL:-ws://127.0.0.1:7880}"
PROJECT=orbital-music-check
PASSWORD="$(openssl rand -hex 16)"

if ! curl -fsS -o /dev/null "${LIVEKIT_URL/ws/http}"; then
  echo "LiveKit isn't answering at $LIVEKIT_URL. Start it: docker compose -f docker-compose.dev.yml up -d livekit" >&2
  exit 1
fi
if [ ! -d official-bots/music/node_modules ]; then
  echo "Run pnpm install in official-bots/music first." >&2
  exit 1
fi

# The dev compose file requires the Garage secrets even for services it
# doesn't start; placeholders are enough to run nodelink.
export GARAGE_RPC_SECRET="${GARAGE_RPC_SECRET:-unused}"
export GARAGE_DEFAULT_ACCESS_KEY="${GARAGE_DEFAULT_ACCESS_KEY:-unused}"
export GARAGE_DEFAULT_SECRET_KEY="${GARAGE_DEFAULT_SECRET_KEY:-unused}"
compose() { docker compose -p "$PROJECT" -f docker-compose.dev.yml --profile bots "$@"; }

# `compose down` leaves containers started with `compose run`: remove it by name.
cleanup() {
  docker rm -f "$PROJECT-nodelink" >/dev/null 2>&1 || true
  compose down --remove-orphans >/dev/null 2>&1 || true
  docker network rm "${PROJECT}_music" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "Starting NodeLink on 127.0.0.1:$PORT..."
compose run -d --rm --name "$PROJECT-nodelink" -p "127.0.0.1:$PORT:3000" \
  -e NODELINK_SERVER_PASSWORD="$PASSWORD" nodelink >/dev/null

for _ in $(seq 1 60); do
  if curl -fs -o /dev/null -H "Authorization: $PASSWORD" "http://127.0.0.1:$PORT/v4/info"; then break; fi
  sleep 1
done
curl -fsS -o /dev/null -H "Authorization: $PASSWORD" "http://127.0.0.1:$PORT/v4/info" \
  || { echo "NodeLink didn't start:" >&2; docker logs "$PROJECT-nodelink" 2>&1 | tail -20 >&2; exit 1; }

# rtc-node honours proxy variables; LiveKit and NodeLink are local.
cd official-bots/music
env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy -u ALL_PROXY -u all_proxy \
  NODELINK_URL="http://127.0.0.1:$PORT" NODELINK_PASSWORD="$PASSWORD" LIVEKIT_URL="$LIVEKIT_URL" \
  node scripts/media-check.ts 2>&1 | grep -v '^{"level"'
exit "${PIPESTATUS[0]}"
