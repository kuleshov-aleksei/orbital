#!/usr/bin/env bash
# Sends the test scene and a tone through a real LiveKit, from the bot's image
# and locked down like the bot, and measures what a second container receives.
#   scripts/live-check.sh            no GPU: libx264, 640x360
#   scripts/live-check.sh rkmpp      Orange Pi: Mali GPU, h264_rkmpp, 1080p
#   scripts/live-check.sh nvenc      NVIDIA GPU (Container Toolkit), h264_nvenc, 1080p
#   scripts/live-check.sh bench silk|stage|vinyl|tunnel [OPTIONS]
#                                    only draws and encodes that scene, on the
#                                    Orange Pi's GPU or else an NVIDIA one
# Environment: LIVEKIT_API_KEY, LIVEKIT_API_SECRET (default: the dev LiveKit's),
# LIVEKIT_URL (ws://127.0.0.1:7880: the containers use the host's network),
# VISUALIZER_SIZE, VISUALIZER_FPS, CHECK_SECONDS, IMAGE, CPUS,
# MUSIC_LIBMALI_DIR, OUT (where the received picture goes).
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE="${IMAGE:-orbital-bot-music-check}"
NAME="orbital-live-check-$$"
OUT="${OUT:-$(mktemp -d)/received.png}"
export LIVEKIT_URL="${LIVEKIT_URL:-ws://127.0.0.1:7880}"
export CHECK_SECONDS="${CHECK_SECONDS:-30}" VISUALIZER_FPS="${VISUALIZER_FPS:-30}"

HW=()
MODE="${1:-none}"
GPU="$MODE"
if [ "$MODE" = bench ]; then
  if [ -e /dev/mpp_service ]; then GPU=rkmpp; else GPU=nvenc; fi
fi
case "$GPU" in
  rkmpp)
    export VISUALIZER_ENCODER=h264_rkmpp VISUALIZER_SIZE="${VISUALIZER_SIZE:-1920x1080}"
    for d in /dev/mali0 /dev/dri /dev/mpp_service /dev/rga /dev/dma_heap; do HW+=(--device "$d"); done
    # The device nodes belong to root:video and root:render; the bot runs as nobody.
    for g in video render; do HW+=(--group-add "$(getent group "$g" | cut -d: -f3)"); done
    # Mali's libraries before the image's Mesa.
    HW+=(-v "${MUSIC_LIBMALI_DIR:-/usr/lib/aarch64-linux-gnu/libmali-x11}:/opt/libmali:ro" -e LD_LIBRARY_PATH=/opt/libmali)
    HW+=(--cpuset-cpus "${MUSIC_CPUSET:-4-7}") ;;
  nvenc)
    export VISUALIZER_ENCODER=h264_nvenc VISUALIZER_SIZE="${VISUALIZER_SIZE:-1920x1080}"
    # The runtime mounts the driver: NVENC is "video", OpenGL ES "graphics".
    HW+=(--gpus all -e NVIDIA_DRIVER_CAPABILITIES=compute,video,graphics,utility) ;;
  none) export VISUALIZER_ENCODER=libx264 VISUALIZER_SIZE="${VISUALIZER_SIZE:-640x360}" ;;
  *) echo "usage: live-check.sh [rkmpp|nvenc|none|bench SCENE]" >&2; exit 2 ;;
esac

# A made-up room: nobody in Orbital sees it.
ROOM="LiveCheck$RANDOM$RANDOM"
LOCKED=(--rm --network host --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --user 65534:65534
  -e LIVEKIT_URL -e LIVEKIT_TOKEN -e VISUALIZER_SIZE -e VISUALIZER_FPS -e VISUALIZER_ENCODER -e CHECK_SECONDS
  -e HTTP_PROXY= -e HTTPS_PROXY= -e http_proxy= -e https_proxy= -e ALL_PROXY= -e all_proxy=)
if [ "$MODE" = bench ]; then
  exec docker run --cpus "${CPUS:-3}" --memory 1g "${LOCKED[@]}" "${HW[@]}" "$IMAGE" bench --encode "$VISUALIZER_ENCODER" --scene "${@:2}"
fi
trap 'docker rm -f "$NAME-listen" "$NAME-publish" >/dev/null 2>&1 || true' EXIT

# Token by environment, not on the command line, where `ps` shows it.
LIVEKIT_TOKEN="$(scripts/livekit-token.py "$ROOM" listener)" \
  docker run --name "$NAME-listen" "${LOCKED[@]}" -e CHECK_PNG=- "$IMAGE" check listen >"$OUT" 2> >(sed 's/^/[listen]  /' >&2) &
LISTENER=$!
sleep 2

# The bot side's CPU, ffmpeg included, once it has settled.
( sleep $((CHECK_SECONDS / 2)); docker stats --no-stream --format '[bot]     CPU {{.CPUPerc}} (100 % = one core), memory {{.MemUsage}}' "$NAME-publish" >&2 ) &

PUBLISH=0
LIVEKIT_TOKEN="$(scripts/livekit-token.py "$ROOM" "qkUrdzLDoqslx8EEy2cM7Q==")" \
  docker run --name "$NAME-publish" --cpus "${CPUS:-3}" --memory 1g --pids-limit 256 "${LOCKED[@]}" "${HW[@]}" "$IMAGE" check publish 2> >(sed 's/^/[bot]     /' >&2) || PUBLISH=$?
LISTEN=0
wait "$LISTENER" || LISTEN=$?
echo "Received picture: $OUT"
[ "$PUBLISH" -eq 0 ] && [ "$LISTEN" -eq 0 ]
