#!/usr/bin/env bash
# Builds the noise suppression WASM in Docker into dist/, checks it, and records
# its hashes for the frontend and the upload script.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

MANIFEST=../../frontend/src/services/audio/dfn3Assets.json

docker build --output type=local,dest=dist .
node check.mjs dist/dfn3.wasm dist/DeepFilterNet3_onnx.tar.gz dist/noisy_snr0.wav
node - "$MANIFEST" <<'JS'
const fs = require("node:fs")
const { createHash } = require("node:crypto")
const sha256 = (file) => createHash("sha256").update(fs.readFileSync(`dist/${file}`)).digest()
const integrity = (file) => `sha256-${sha256(file).toString("base64")}`
const manifest = {
  build: sha256("dfn3.wasm").toString("hex").slice(0, 12),
  files: {
    "dfn3.wasm": integrity("dfn3.wasm"),
    "DeepFilterNet3_onnx.tar.gz": integrity("DeepFilterNet3_onnx.tar.gz"),
  },
}
fs.writeFileSync(process.argv[2], JSON.stringify(manifest, null, 2) + "\n")
console.log(`Build ${manifest.build}. Upload it with scripts/upload-noise-model.sh before deploying.`)
JS
