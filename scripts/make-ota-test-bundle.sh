#!/usr/bin/env bash
# Builds a fake OTA release for docs/notes/OTA_TEST_PLAN.md.
#
# make-ota-test-bundle.sh <srcDist> <electron|android> <version> <backendUrl> <label> [broken]
# Copies a built dist, stamps the bundle version into its JS (as a real release
# build would), adds a visible banner (or breaks it), and writes the OTA
# manifest + blobs into $OTA_TEST_ROOT/feed (default: ~/ota-test/feed).
set -euo pipefail
if [ $# -lt 5 ]; then
  echo "usage: $0 <srcDist> <electron|android> <version> <backendUrl> <label> [broken]" >&2
  exit 2
fi
SRC="$1" PLATFORM="$2" VERSION="$3" BACKEND="$4" LABEL="$5" MODE="${6:-}"
ROOT="${OTA_TEST_ROOT:-$HOME/ota-test}"
WORK="$ROOT/work-$PLATFORM-$VERSION" FEED="$ROOT/feed"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$FEED"
rm -rf "$WORK" && cp -r "$SRC" "$WORK"
# The dist reports the version it was built with; make it report $VERSION.
BT='`'
OLD=$(grep -rhoE 'Frontend version: [0-9]+\.[0-9]+\.[0-9]+[^ "`]*' "$WORK/assets" | head -1 | awk '{print $3}' || true)
[ -n "$OLD" ] || { echo "built-in version not found in $WORK/assets" >&2; exit 1; }
FILES=$(grep -rlF "$OLD" "$WORK/assets" || true)
[ -n "$FILES" ] && printf '%s\n' "$FILES" | xargs sed -i "s/${BT}${OLD//./\\.}${BT}/${BT}${VERSION}${BT}/g; s/Frontend version: ${OLD//./\\.}/Frontend version: ${VERSION}/g"
if [ "$MODE" = "broken" ]; then
  # Valid HTML that never loads the app, so it never calls confirmBoot.
  printf '<!doctype html><html><body>broken %s</body></html>\n' "$VERSION" > "$WORK/index.html"
else
  sed -i "s|<body>|<body><div style=\"position:fixed;top:0;left:0;z-index:99999;background:#d00;color:#fff;padding:2px 8px;font:12px monospace\">$LABEL</div>|" "$WORK/index.html"
fi
node "$REPO/scripts/ota-manifest.mjs" "$WORK" "$PLATFORM" "$VERSION" "$BACKEND" "$FEED"
