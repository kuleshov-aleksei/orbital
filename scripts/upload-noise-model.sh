#!/usr/bin/env bash
# Upload the DeepFilterNet3 files built by `make dfn3-build` to the public
# updates bucket, where the frontend downloads them from.
# Run it BEFORE deploying a frontend with a new build id
# (frontend/src/services/audio/dfn3Assets.json).
#
# Requires the AWS_* env vars (credentials + endpoint), AWS_CLI_VERSION and Docker,
# like prune-s3-releases.sh.
#
# Usage: upload-noise-model.sh <bucket>

set -euo pipefail

BUCKET="${1:?usage: upload-noise-model.sh <bucket>}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIST="${SCRIPT_DIR}/../noise-suppression/dfn3/dist"
MANIFEST="${SCRIPT_DIR}/../frontend/src/services/audio/dfn3Assets.json"
MODEL="DeepFilterNet3_onnx.tar.gz"

: "${AWS_ENDPOINT_URL:?is not set}"
: "${AWS_CLI_VERSION:?is not set}"
AWS_IMAGE="${AWS_IMAGE:-amazon/aws-cli:${AWS_CLI_VERSION}}"

# The frontend refuses files that don't match its hashes: check them here first.
for file in dfn3.wasm "$MODEL"; do
  if ! grep -qF "sha256-$(openssl dgst -sha256 -binary "${DIST}/${file}" | base64)" "$MANIFEST"; then
    echo "ERROR: ${file} doesn't match dfn3Assets.json. Run 'make dfn3-build'." >&2
    exit 1
  fi
done
BUILD="$(sed -nE 's/.*"build": "([0-9a-f]+)".*/\1/p' "$MANIFEST")"

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
gzip -9 -n -c "${DIST}/dfn3.wasm" >"${STAGE}/dfn3.wasm"
cp "${DIST}/${MODEL}" "${DIST}/LICENSE-MIT" "${DIST}/LICENSE-APACHE" "$STAGE/"
cat >"${STAGE}/cors.json" <<'JSON'
{"CORSRules":[{"AllowedOrigins":["*"],"AllowedMethods":["GET","HEAD"],"AllowedHeaders":["*"],"MaxAgeSeconds":86400}]}
JSON
chmod -R a+rX "$STAGE"

aws() {
  docker run --rm \
    -v "${SCRIPT_DIR}/aws-cli-config:/aws/config:ro" -e AWS_CONFIG_FILE=/aws/config \
    -v "${STAGE}:/data:ro" \
    -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_DEFAULT_REGION -e AWS_ENDPOINT_URL \
    "${AWS_IMAGE}" "$@"
}

# The web app, orbital:// and the Android WebView are all other origins, so the
# bucket needs a CORS rule. Never replace one that is already there.
if CORS="$(aws s3api get-bucket-cors --bucket "$BUCKET" 2>&1)"; then
  echo "The bucket already has a CORS rule, leaving it alone:"
  echo "$CORS"
  if ! grep -qF '"*"' <<<"$CORS"; then
    echo "ERROR: it doesn't allow every origin. Add GET and HEAD from \"*\" to it, then run this again." >&2
    exit 1
  fi
elif grep -q NoSuchCORSConfiguration <<<"$CORS"; then
  aws s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration file:///data/cors.json
  echo "CORS rule added."
else
  echo "ERROR: could not read the bucket's CORS rule: ${CORS}" >&2
  exit 1
fi

DEST="s3://${BUCKET}/models/dfn3/${BUILD}"
CACHE="public, max-age=31536000, immutable"
aws s3 cp /data/dfn3.wasm "${DEST}/dfn3.wasm" \
  --content-type application/wasm --content-encoding gzip --cache-control "$CACHE"
# No Content-Encoding here: browsers would unpack the archive the model loader expects.
aws s3 cp "/data/${MODEL}" "${DEST}/${MODEL}" \
  --content-type application/octet-stream --cache-control "$CACHE"
for license in LICENSE-MIT LICENSE-APACHE; do
  aws s3 cp "/data/${license}" "${DEST}/${license}" --content-type text/plain --cache-control "$CACHE"
done
echo "Uploaded build ${BUILD}."
