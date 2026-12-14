#!/usr/bin/env bash
# WebRTC encode probe for Chromium hardware encoding (see ../NOTES.md).
# Usage: bash run.sh [case-name ...]   (no names = every case)
#   TIMELINE=1 prints per-second encoder stats.
# Each case writes <name>.out (RESULT line) and <name>.err (Chromium stderr)
# to $OUT (default: ${TMPDIR:-/tmp}/orbital-gpu-probe), never into the repo.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
E="${ELECTRON:-$DIR/../../../electron/node_modules/electron/dist/electron}"
OUT="${OUT:-${TMPDIR:-/tmp}/orbital-gpu-probe}"
OZONE="${OZONE:-wayland}"
mkdir -p "$OUT"

# name | env assignments (space separated) | ozone platform
# BASE_FEATURES (default on) = AcceleratedVideoEncoder,WebRtcAV1HWEncode.
CASES=(
  # GPU encode at a fixed 1080p30 (bitrate pinned via SDP): expect Vaapi*, pe=true.
  "h264-fixed|CODEC=h264 DURATION=10|$OZONE"
  "h264-fixed60|CODEC=h264 FPS=60 BITRATE=12000000 DURATION=10|$OZONE"
  # AV1: GPU process SIGFPE (exit 136) in Chromium 140 + Mesa radeonsi.
  "av1|CODEC=av1 DURATION=8|$OZONE"
  # Keyframe NAL order. Correct: [7,8,5] (SPS, PPS, IDR). Broken: [5,7,8].
  "inspect-hw|CODEC=h264 INSPECT=1 MUNGE=0 DURATION=12 DEGRADE=maintain-resolution RESIZES=4:1600x900,8:1920x1080|$OZONE"
  # Same check on OpenH264 (below 360p Chromium always encodes in software).
  "inspect-sw|CODEC=h264 INSPECT=1 WIDTH=480 HEIGHT=270 BITRATE=500000 DURATION=8 DEGRADE=maintain-resolution RESIZES=4:400x240|$OZONE"
  # Bandwidth ramp-up: WebRTC's quality scaler re-creates the encoder at new
  # sizes. Broken: fps drops to 0 ~11 s in, kernel "ring vcn_unified_0 timeout".
  "h264-ramp|CODEC=h264 MUNGE=0 DURATION=20|$OZONE"
  "h264-ramp60|CODEC=h264 MUNGE=0 FPS=60 DURATION=20|$OZONE"
  # Same ramp with the resolution held: was stable.
  "h264-ramp-keepres|CODEC=h264 MUNGE=0 DURATION=30 DEGRADE=maintain-resolution|$OZONE"
  # Source resizes (a shared window being resized): was stable.
  "h264-resize-storm|CODEC=h264 MUNGE=0 DURATION=30 DEGRADE=maintain-resolution RESIZES=3:1600x900,5:1280x720,7:1920x1080,9:1366x768,11:1920x1080,13:1000x700,15:1920x1080,17:1440x900,19:1280x720,21:1920x1080,23:1600x1000,25:1920x1080|$OZONE"
  # Orbital's Linux shell today (no AcceleratedVideoEncoder): software only.
  "no-vaapi-h264|CODEC=h264 BASE_FEATURES=0 DURATION=4|$OZONE"
  "no-vaapi-vp8|CODEC=vp8 BASE_FEATURES=0 DURATION=4|$OZONE"
)

want=("$@")
for c in "${CASES[@]}"; do
  IFS='|' read -r name vars ozone <<<"$c"
  if [ ${#want[@]} -gt 0 ] && [[ ! " ${want[*]} " == *" $name "* ]]; then continue; fi
  echo "=== $name ($vars, ozone=$ozone)"
  env $vars timeout 60 "$E" --ozone-platform="$ozone" --enable-logging=stderr --v=0 \
    --vmodule='*vaapi*=4,*h264*=4,*video_encode*=4,*rtc_video_encoder*=4,*gpu_video_encode*=4,*encoder_selector*=2' \
    "$DIR/main.js" >"$OUT/$name.out" 2>"$OUT/$name.err"
  echo "exit=$?"
  grep '^RESULT ' "$OUT/$name.out" | cut -c8- | node -e '
    const r = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const f = r.final || {};
    console.log(`  video_encode=${r.videoEncode} statsUnlocked=${r.statsUnlocked} mc=${JSON.stringify(r.encodingInfo)}`);
    if (process.env.TIMELINE) for (const l of r.timeline || []) console.log("    " + l);
    console.log(`  impl=${f.impl} pe=${f.powerEfficient} codec=${f.codec} fps=${f.fps} size=${f.size} svc=${f.svc} lim=${f.limitedBy} enc=${f.encodeMsPerFrame}ms`);
    for (const k of r.keyframes || []) console.log("    key " + k);
    if (r.gone.length) console.log("  GONE " + JSON.stringify(r.gone));
    if (r.error) console.log("  ERROR " + r.error);
  ' 2>/dev/null || echo "  (no RESULT line)"
  grep -aiE 'VESFW|vaapi.*(fail|error)|Failed to|exit_code|SIGFPE|Received signal' "$OUT/$name.err" | grep -v 'dbus' | head -8 | sed 's/^/  | /'
done
