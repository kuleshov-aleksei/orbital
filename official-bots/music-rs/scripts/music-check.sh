#!/usr/bin/env bash
# Plays real songs with the bot's own code: a throwaway NodeLink (the `nodelink`
# service of docker-compose.dev.yml, on a local port) into the dev LiveKit, and
# measures what a listener hears (src/music_check.rs). Takes about a minute.
#   cargo build --release && scripts/music-check.sh
#   scripts/music-check.sh visual    watches the screen share instead: with a
#     GPU at the size of VISUALIZER_SIZE, else small and drawn on the CPU.
#     Needs ffmpeg (FFMPEG_PATH); saves a picture to CHECK_PNG
# Needs the dev LiveKit (docker compose -f docker-compose.dev.yml up -d livekit)
# and internet access: it plays a YouTube search. Cleans up after itself.
# Environment: LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET (default: the dev
# LiveKit's), MUSIC_CHECK_QUERY, MUSIC_CHECK_PORT, BOT (the binary).
set -euo pipefail
cd "$(dirname "$0")/.."

MODE="${1:-music}"
export VISUALIZER=1 VISUALIZER_SOFTWARE_GL="${VISUALIZER_SOFTWARE_GL:-1}" VISUALIZER_SIZE="${VISUALIZER_SIZE:-640x360}"
BOT="${BOT:-target/release/orbital-bot-music}"
PORT="${MUSIC_CHECK_PORT:-3399}"
PROJECT=orbital-music-rs-check
export LIVEKIT_URL="${LIVEKIT_URL:-ws://127.0.0.1:7880}"
export NODELINK_URL="http://127.0.0.1:$PORT"
NODELINK_PASSWORD="$(openssl rand -hex 16)"
export NODELINK_PASSWORD

curl -fsS -o /dev/null "${LIVEKIT_URL/ws/http}" || { echo "LiveKit isn't answering at $LIVEKIT_URL" >&2; exit 1; }

# The dev compose file requires the Garage secrets even for services it doesn't
# start; placeholders are enough to run nodelink.
export GARAGE_RPC_SECRET="${GARAGE_RPC_SECRET:-unused}"
export GARAGE_DEFAULT_ACCESS_KEY="${GARAGE_DEFAULT_ACCESS_KEY:-unused}"
export GARAGE_DEFAULT_SECRET_KEY="${GARAGE_DEFAULT_SECRET_KEY:-unused}"
compose() { docker compose -p "$PROJECT" -f ../../docker-compose.dev.yml --profile bots "$@"; }
# `compose down` leaves containers started with `compose run`: remove it by name.
cleanup() {
  docker rm -f "$PROJECT-nodelink" >/dev/null 2>&1 || true
  compose down --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "Starting NodeLink on 127.0.0.1:$PORT..."
compose run -d --rm --name "$PROJECT-nodelink" -p "127.0.0.1:$PORT:3000" \
  -e NODELINK_SERVER_PASSWORD="$NODELINK_PASSWORD" nodelink >/dev/null
ready() { curl -fs -o /dev/null -H "Authorization: $NODELINK_PASSWORD" "$NODELINK_URL/v4/info"; }
for _ in $(seq 1 60); do
  if ready; then break; fi
  sleep 1
done
ready || { echo "NodeLink didn't start:" >&2; docker logs "$PROJECT-nodelink" 2>&1 | tail -20 >&2; exit 1; }

# A made-up room: nobody in Orbital hears it. LiveKit and NodeLink are local.
ROOM="MusicCheck$RANDOM$RANDOM"
LIVEKIT_TOKEN="$(scripts/livekit-token.py "$ROOM" "qkUrdzLDoqslx8EEy2cM7Q==")" \
LISTENER_TOKEN="$(scripts/livekit-token.py "$ROOM" listener)" \
  env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy -u ALL_PROXY -u all_proxy "$BOT" "$MODE-check"
