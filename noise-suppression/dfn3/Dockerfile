# Builds dfn3.wasm (README.md): make dfn3-build
FROM rust:1.100.1-trixie AS build
RUN rustup target add wasm32-unknown-unknown
WORKDIR /src

# main on 2026-11-06. Newer than the last release (v0.5.6, 2023).
ARG DEEPFILTERNET_COMMIT=7b14b895fe7fc42cab72b4a4c1e49c982bd6404b
COPY libdf-tract-0.23.patch ./
RUN git init -q vendor/DeepFilterNet \
 && cd vendor/DeepFilterNet \
 && git fetch -q --depth 1 https://github.com/Rikorose/DeepFilterNet.git "$DEEPFILTERNET_COMMIT" \
 && git checkout -q FETCH_HEAD \
 && git apply /src/libdf-tract-0.23.patch \
 && echo "c94d91f70911001c946e0fabb4aa9adc37045f45a03b56008cb0c8244cb63616  models/DeepFilterNet3_onnx.tar.gz" | sha256sum -c -

COPY .cargo ./.cargo
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --locked --release

FROM scratch
COPY --from=build /src/target/wasm32-unknown-unknown/release/dfn3.wasm /
COPY --from=build /src/vendor/DeepFilterNet/models/DeepFilterNet3_onnx.tar.gz /
COPY --from=build /src/vendor/DeepFilterNet/assets/noisy_snr0.wav /
COPY --from=build /src/vendor/DeepFilterNet/LICENSE-MIT /src/vendor/DeepFilterNet/LICENSE-APACHE /
