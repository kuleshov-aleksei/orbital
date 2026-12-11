#!/usr/bin/env bash
# Regenerates every app icon from the master logo (needs ImageMagick 7, `magick`):
# PWA icons, Android launcher icons + splash screens, and the Electron icon.
#
# Usage: scripts/generate-icons.sh [source.png]   (default frontend/public/orbital-logo-512.png)
#
# Writing files under mobile/android/ is a shell change: bump "android" in
# shell-api.json (AGENTS.md "Shell changes require a shell-api.json bump").
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

SRC="${1:-frontend/public/orbital-logo-512.png}"
BG="#1e1f22" # ic_launcher_background, Capacitor SplashScreen backgroundColor
PWA=frontend/public/icons
RES=mobile/android/app/src/main/res

# logo_on <canvas_w> <canvas_h> <logo_px> <background|none> <out>
logo_on() {
  magick -size "${1}x${2}" "xc:$4" \
    \( "$SRC" -filter Lanczos -resize "${3}x${3}" \) \
    -gravity center -composite "${@:6}" -depth 8 -strip "$5"
}

# opaque <canvas_w> <canvas_h> <logo_px> <out>: logo on the solid background, no alpha.
opaque() { logo_on "$1" "$2" "$3" "$BG" "$4" -alpha off; }

# --- PWA --------------------------------------------------------------------
magick "$SRC" -filter Lanczos -resize 192x192 -depth 8 -strip "$PWA/icon-192.png"
magick "$SRC" -filter Lanczos -resize 512x512 -depth 8 -strip "$PWA/icon-512.png"
# Maskable: content must stay inside the central 80% circle.
opaque 512 512 360 "$PWA/maskable-512.png"
# iOS fills transparency with black, so the touch icon is opaque.
opaque 180 180 152 "$PWA/apple-touch-icon.png"
# Notification badge: browsers use only the alpha channel.
magick "$SRC" -filter Lanczos -resize 96x96 -fill white -colorize 100 -depth 8 -strip "$PWA/badge-96.png"

# --- Android launcher -------------------------------------------------------
# density:legacy icon px (48dp):adaptive foreground px (108dp)
for spec in mdpi:48:108 hdpi:72:162 xhdpi:96:216 xxhdpi:144:324 xxxhdpi:192:432; do
  IFS=: read -r density icon fg <<<"$spec"
  dir="$RES/mipmap-$density"
  # Adaptive foreground: the 66dp safe zone is ~61% of the 108dp canvas.
  logo_on "$fg" "$fg" $((fg * 60 / 100)) none "$dir/ic_launcher_foreground.png"
  # Legacy square icon (pre-API 26 launchers).
  opaque "$icon" "$icon" $((icon * 82 / 100)) "$dir/ic_launcher.png"
  # Legacy round icon: same, masked to a circle.
  r=$((icon / 2))
  logo_on "$icon" "$icon" $((icon * 76 / 100)) "$BG" "$dir/ic_launcher_round.png" \
    -alpha set \( -size "${icon}x${icon}" xc:none -fill white -draw "circle $r,$r $r,0" \) \
    -compose DstIn -composite
done

# --- Android splash ---------------------------------------------------------
# Keep every splash at its current size; the logo takes a third of the short side.
find "$RES" -name splash.png -print0 | while IFS= read -r -d '' f; do
  w=$(magick identify -format '%w' "$f")
  h=$(magick identify -format '%h' "$f")
  short=$((w < h ? w : h))
  opaque "$w" "$h" $((short / 3)) "$f"
done

# --- Electron (tray, window, installers; electron-builder wants >= 256 px) ---
magick "$SRC" -filter Lanczos -resize 256x256 -depth 8 -strip electron/build/orbital-icon.png

echo "icons regenerated from $SRC"
