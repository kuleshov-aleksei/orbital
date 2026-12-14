#!/usr/bin/env bash
# Fails on hard-coded Tailwind palette colours in frontend/src (AGENTS.md,
# Themes row; docs/specs/THEMES.md). Themed surfaces use theme-* utilities,
# otherwise a theme only half-applies.
#
# Not reported:
#   - a line that also has bg-black: text and icons over photos, video and
#     dark media overlays stay white in every theme;
#   - a line that also has bg-white or bg-[#…]: fixed light surfaces and
#     brand buttons (Google, Discord) keep their colours;
#   - files listed in scripts/theme-colors-allow.txt (the colour is the
#     content: charts, canvases, colour pickers), each with a reason.
#
# Usage: scripts/check-theme-colors.sh
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

PALETTE='gray|slate|zinc|neutral|stone|indigo|red|green|blue|yellow|amber|emerald|purple|violet|pink|rose|orange|sky|cyan|teal|lime|fuchsia'
PREFIX='bg|text|border|ring|divide|outline|placeholder|from|via|to|fill|stroke|shadow|decoration|caret|accent'
CLASS="(${PREFIX})(-[trblxyse])?-(${PALETTE})-[0-9]{2,3}(/[0-9]+)?|text-white(/[0-9]+)?"
PATTERN="(^|[^a-zA-Z0-9_-])(${CLASS})([^a-zA-Z0-9_-]|$)"

# Paths from the allowlist (comments and blank lines dropped).
allowed="$(sed -e 's/#.*//' -e 's/[[:space:]]*$//' scripts/theme-colors-allow.txt | grep -v '^$' || true)"

hits="$(grep -rEn --include='*.vue' --include='*.ts' --exclude='*.test.ts' "$PATTERN" frontend/src || true)"

failed=0
while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  file="${hit%%:*}"
  rest="${hit#*:}"
  line="${rest%%:*}"
  text="${rest#*:}"
  if [ -n "$allowed" ] && grep -qxF "$file" <<<"$allowed"; then continue; fi
  case "$text" in
    *bg-black*|*bg-white*|*'bg-[#'*) continue ;;
  esac
  classes="$(grep -oE "$CLASS" <<<"$text" | sort -u | tr '\n' ' ')"
  echo "$file:$line: ${classes% }"
  failed=1
done <<<"$hits"

if [ "$failed" = "1" ]; then
  echo ""
  echo "Hard-coded colours on themed UI: use theme-* utilities instead (docs/specs/THEMES.md)."
  echo "Over photos/video add the dark overlay on the same element (bg-black/…);"
  echo "if the colour is the content, list the file in scripts/theme-colors-allow.txt with a reason."
  exit 1
fi
echo "theme colour check passed"
