# Build DeepFilterNet3 ourselves

RNNoise lets typing and fan noise through, and DeepFilterNet3 is the strongest filter we can
self-host. We compile the original author's Rust code to WASM (`noise-suppression/dfn3`) and serve it
from our updates bucket, instead of using an npm package.

## Considered Options

- **`@workadventure/noise-suppression`**: rejected. A young project, and installing it asked for a
  build script we didn't want to allow.
- **`deepfilternet3-noise-filter`** (Mezon): the package leaves out the WASM and model, and its CDN
  answered 403 to everyone. Users also reported crackling. It loads its worklet from a `blob:` URL,
  which our CSP blocks.
- **GTCRN**, already in `@sapphi-red/web-noise-suppressor`: works at 16 kHz, so voices lose
  everything above 8 kHz.

## Consequences

We maintain a patch that moves upstream to a newer inference engine, and new builds must be uploaded
before the frontend that uses them is deployed.
