#!/usr/bin/env bash
# Live media check of the music bot (`make music-check`). Starts a throwaway
# NodeLink from the `nodelink` service of docker-compose.dev.yml (same image,
# hardening and settings), on a local port, then runs
# official-bots/music/scripts/media-check.ts against the dev LiveKit.
#
# `scripts/music-check.sh visual` (`make visual-check`) checks the screen share
# visualizer instead: the bot side runs in the built bot image (with its
# ffmpeg) under the production limits (2 CPUs, 512 MB, read-only, as nobody)
# and a listener in this shell measures the frames it receives
# (scripts/visual-check.ts). Saved frames go to $VISUAL_CHECK_OUT (default: a
# temp dir, printed). The encoder hardware:
#   VISUAL_CHECK_DEVICES=nvenc  NVIDIA GPU (--gpus all), h264_nvenc
#   VISUAL_CHECK_DEVICES=rkmpp  Rockchip MPP devices (Orange Pi), h264_rkmpp
#   VISUAL_CHECK_DEVICES=none   no devices, libx264
#   unset: nvenc when Docker has the nvidia runtime, else none.
# VISUALIZER_ENCODER overrides the encoder (e.g. webrtc for rtc-node's VP8).
# Needs: LiveKit dev running (docker compose -f docker-compose.dev.yml up -d
# livekit), `pnpm install` in official-bots/music, and internet access for
# NodeLink (it plays a real YouTube search). Cleans up after itself.
set -euo pipefail
cd "$(dirname "$0")/.."

MODE="${1:-audio}"
BOT_IMAGE=orbital-bot-music:visual-check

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
  docker rm -f "$PROJECT-nodelink" "$PROJECT-bot" >/dev/null 2>&1 || true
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
NO_PROXY_ENV=(-u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy -u ALL_PROXY -u all_proxy)

if [ "$MODE" = visual ]; then
  DEVICES="${VISUAL_CHECK_DEVICES:-}"
  if [ -z "$DEVICES" ]; then
    if docker info --format '{{json .Runtimes}}' 2>/dev/null | grep -q nvidia; then DEVICES=nvenc; else DEVICES=none; fi
  fi
  HW=()
  case "$DEVICES" in
    nvenc)
      HW=(--gpus all -e NVIDIA_DRIVER_CAPABILITIES=compute,video,utility)
      ENCODER="${VISUALIZER_ENCODER:-h264_nvenc}" ;;
    rkmpp)
      for d in /dev/mpp_service /dev/rga /dev/dri /dev/dma_heap; do
        if [ -e "$d" ]; then HW+=(--device "$d"); fi
      done
      # The device nodes are root:video / root:render 660; the bot runs as nobody.
      for g in video render; do
        gid="$(getent group "$g" | cut -d: -f3 || true)"
        if [ -n "$gid" ]; then HW+=(--group-add "$gid"); fi
      done
      ENCODER="${VISUALIZER_ENCODER:-h264_rkmpp}" ;;
    none) ENCODER="${VISUALIZER_ENCODER:-libx264}" ;;
    *) echo "VISUAL_CHECK_DEVICES must be nvenc, rkmpp or none" >&2; exit 1 ;;
  esac
  CPUS="${VISUAL_CHECK_CPUS:-2}"
  echo "Visualizer check: $ENCODER ($DEVICES), ${VISUALIZER_SIZE:-1920x1080}, $CPUS CPUs"

  # The real bot image, so its ffmpeg and runtime are what's tested.
  echo "Building the bot image..."
  docker build -q -t "$BOT_IMAGE" -f Dockerfile .. >/dev/null

  ROOM="20261221120000Visual$RANDOM"
  OUT="${VISUAL_CHECK_OUT:-$(mktemp -d)}"
  env "${NO_PROXY_ENV[@]}" LIVEKIT_URL="$LIVEKIT_URL" VISUAL_CHECK_ROOM="$ROOM" VISUAL_CHECK_OUT="$OUT" \
    VISUALIZER_ENCODER="$ENCODER" \
    node scripts/visual-check.ts --role listen 2>&1 | grep -v '^{"level"' &
  LISTENER=$!
  # The bot as deployed: its image, production limits, read-only, as nobody;
  # only the check script is mounted in. host.docker.internal reaches the dev
  # LiveKit, as LIVEKIT_BOT_URL does.
  BOT_STATUS=0
  docker run --rm --name "$PROJECT-bot" --network "${PROJECT}_music" \
    --add-host host.docker.internal:host-gateway \
    --cpus "$CPUS" --memory 512m --pids-limit 256 --read-only --tmpfs /tmp:size=64m \
    --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 "${HW[@]}" \
    -v "$PWD/scripts:/app/scripts:ro" --entrypoint node \
    -e HTTP_PROXY= -e HTTPS_PROXY= -e http_proxy= -e https_proxy= -e ALL_PROXY= -e all_proxy= \
    -e NODELINK_URL="http://$PROJECT-nodelink:3000" -e NODELINK_PASSWORD="$PASSWORD" \
    -e LIVEKIT_URL="${LIVEKIT_URL/127.0.0.1/host.docker.internal}" -e VISUAL_CHECK_ROOM="$ROOM" \
    -e VISUALIZER_SIZE -e VISUALIZER_FPS -e VISUALIZER_BITRATE -e VISUALIZER_GOP_S -e VISUALIZER_STYLE -e MUSIC_CHECK_QUERY \
    -e VISUALIZER_ENCODER="$ENCODER" -e VISUAL_CHECK_CPUS="$CPUS" \
    "$BOT_IMAGE" scripts/visual-check.ts --role bot 2>&1 | grep -v '^{"level"' || BOT_STATUS=$?
  LISTEN_STATUS=0
  wait "$LISTENER" || LISTEN_STATUS=$?
  echo "Saved frames: $OUT"
  [ "$BOT_STATUS" -eq 0 ] && [ "$LISTEN_STATUS" -eq 0 ]
  exit
fi

env "${NO_PROXY_ENV[@]}" \
  NODELINK_URL="http://127.0.0.1:$PORT" NODELINK_PASSWORD="$PASSWORD" LIVEKIT_URL="$LIVEKIT_URL" \
  node scripts/media-check.ts 2>&1 | grep -v '^{"level"'
exit "${PIPESTATUS[0]}"
