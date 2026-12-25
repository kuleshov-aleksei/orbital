#!/usr/bin/env bash
# Sets up a fresh Docker Sandboxes (sbx) micro VM for Orbital: toolchain,
# project dependencies, sandbox quirks. Idempotent: safe to run again; steps
# that are already done are skipped. See docs/DEVELOPMENT.md "Docker sandbox (sbx)"
# for the host-side commands (create the sandbox, firewall, GitHub token).
#
# Everything here changes only the VM, never the host:
#   - apt packages for the CGO backend build and the dev scripts (cloc: make dev-stats)
#   - Node (nvm), pnpm, Go, golangci-lint, Rust (rustup), Playwright Chromium
#   - JDK 25 and the Android SDK (make build-android), mingw-w64 (make build-win-audiocap)
#   - container and backend data on VM disk (ORBITAL_DEV_DATA, DATABASE_PATH, DATA_DIR)
#   - a docker-compose shim (the Makefile calls the v1 binary; the VM has the v2 plugin)
#   - links node/npm/npx/pnpm/golangci-lint and the Rust tools into ~/.local/bin, because the
#     Claude Code harness resets PATH after sourcing the env file
#   - LiveKit advertises 127.0.0.1, so a host browser reaches media through
#     the published ports (LIVEKIT_NODE_IP, read by docker-compose.dev.yml)
#   - make install
set -euo pipefail

NODE_MAJOR="${NODE_MAJOR:-26}"
NVM_VERSION="${NVM_VERSION:-v0.42.0}"
GO_VERSION="${GO_VERSION:-1.27.5}"
GOLANGCI_LINT_VERSION="${GOLANGCI_LINT_VERSION:-v2.16.0}"
RUST_VERSION="${RUST_VERSION:-stable}"
APT_PACKAGES=(gcc g++ make pkgconf libvips-dev libopus-dev libopusfile-dev opus-tools sqlite3 openssl curl cloc)
# The music bot (Rust): LiveKit's crate compiles C++ with clang against the glib
# headers (21 or newer, and Debian's plain `clang` is 19), and Mesa draws the
# visualizer without a GPU, with these fonts.
CLANG_VERSION="${CLANG_VERSION:-22}"
APT_PACKAGES+=("clang-$CLANG_VERSION" libglib2.0-dev libegl1 libgles2 libgbm1 libegl-mesa0 libgl1-mesa-dri fonts-montserrat fonts-dejavu-core)
# Running the desktop AppImage (docs/notes/OTA_TEST_PLAN.md): it mounts itself with FUSE.
APT_PACKAGES+=(fuse3 libfuse2t64 libgtk-3-0t64)
# The Android app (make build-android) and the Windows audio helper (make build-win-audiocap).
APT_PACKAGES+=(openjdk-25-jdk-headless ca-certificates-java unzip gcc-mingw-w64-x86-64)
WIN_RUST_TARGET=x86_64-pc-windows-gnu

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${CLAUDE_ENV_FILE:-/etc/sandbox-persistent.sh}"
DATA_ROOT="${ORBITAL_DEV_DATA:-$HOME/orbital-dev-data}"
BIN_DIR="$HOME/.local/bin"
PNPM_HOME="${PNPM_HOME:-$HOME/.local/share/pnpm}"
NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
CARGO_BIN="${CARGO_HOME:-$HOME/.cargo}/bin"
ANDROID_HOME="${ANDROID_HOME:-$HOME/android-sdk}"
# Sandboxes set up before the move to JDK 25 have the old default in the env file.
OLD_ANDROID_JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
if [ "${ANDROID_JAVA_HOME:-}" = "$OLD_ANDROID_JAVA_HOME" ]; then unset ANDROID_JAVA_HOME; fi
ANDROID_JAVA_HOME="${ANDROID_JAVA_HOME:-/usr/lib/jvm/java-25-openjdk-amd64}"

step() { echo; echo "== $*"; }

add_env() { # add_env NAME VALUE: append `export NAME=VALUE` unless NAME is already exported
    if ! grep -q "^export $1=" "$ENV_FILE" 2>/dev/null; then
        echo "export $1=$2" >>"$ENV_FILE"
        echo "env: $1=$2"
    fi
}

add_bashrc() { # add_bashrc MARKER [LINE]: append LINE (default: MARKER) unless ~/.bashrc already contains MARKER
    grep -qF "$1" "$HOME/.bashrc" 2>/dev/null || echo "${2:-$1}" >>"$HOME/.bashrc"
}

link_tool() { # link_tool PATH: symlink an executable into ~/.local/bin
    if [ -x "$1" ]; then
        ln -sf "$1" "$BIN_DIR/$(basename "$1")"
        echo "link: $(basename "$1") -> $1"
    fi
}

mkdir -p "$DATA_ROOT/backend" "$BIN_DIR"

step "Firewall"
# A 403 from the sandbox proxy means the host must allow or approve the host.
blocked=0
for url in http://azure.archive.ubuntu.com/ubuntu/ https://mcp.context7.com/mcp \
    https://sh.rustup.rs https://static.rust-lang.org/rustup/release-stable.toml \
    https://index.crates.io/config.json https://static.crates.io/crates/glow/glow-0.18.0.crate \
    https://dl.google.com/android/repository/repository2-3.xml https://services.gradle.org/versions/current; do
    code="$(curl -sS -o /dev/null -w '%{http_code}' -m 15 "$url" 2>/dev/null || true)"
    if [ "$code" = "403" ]; then
        echo "  BLOCKED  $url (see docs/DEVELOPMENT.md, host-side sbx policy commands)"
        blocked=1
    else
        echo "  ok       $url"
    fi
done

step "apt packages"
missing_pkgs=()
for p in "${APT_PACKAGES[@]}"; do
    dpkg -s "$p" >/dev/null 2>&1 || missing_pkgs+=("$p")
done
if [ "${#missing_pkgs[@]}" -gt 0 ]; then
    sudo apt-get update
    # Keep the image's config files: without a terminal, dpkg's question about a
    # changed one fails the install and leaves packages half configured.
    sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "${missing_pkgs[@]}"
else
    echo "all installed"
fi

step "Node $NODE_MAJOR (nvm $NVM_VERSION)"
# The sandbox sets NPM_CONFIG_PREFIX, which nvm refuses to work with.
unset NPM_CONFIG_PREFIX
if [ ! -s "$NVM_DIR/nvm.sh" ]; then
    curl -fsSL "https://raw.githubusercontent.com/nvm-sh/nvm/$NVM_VERSION/install.sh" | PROFILE=/dev/null bash
fi
set +u
# shellcheck disable=SC1091
. "$NVM_DIR/nvm.sh"
nvm ls "$NODE_MAJOR" >/dev/null 2>&1 || nvm install "$NODE_MAJOR"
nvm alias default "$NODE_MAJOR" >/dev/null
nvm use "$NODE_MAJOR" >/dev/null
set -u
node_bin="$(dirname "$(nvm which "$NODE_MAJOR")")"
echo "node $("$node_bin/node" --version)"

step "pnpm"
if [ ! -x "$PNPM_HOME/bin/pnpm" ] && [ ! -x "$PNPM_HOME/pnpm" ]; then
    curl -fsSL https://get.pnpm.io/install.sh | env PNPM_HOME="$PNPM_HOME" SHELL=/bin/bash sh -
fi
pnpm_bin="$PNPM_HOME/bin/pnpm"
[ -x "$pnpm_bin" ] || pnpm_bin="$PNPM_HOME/pnpm"
echo "pnpm $("$pnpm_bin" --version)"

step "Go"
if [ ! -x /usr/local/go/bin/go ]; then
    tarball="go$GO_VERSION.linux-amd64.tar.gz"
    tmp="$(mktemp -d)"
    curl -fsSL -o "$tmp/$tarball" "https://go.dev/dl/$tarball"
    sudo tar -C /usr/local -xzf "$tmp/$tarball"
    rm -rf "$tmp"
fi
export PATH="/usr/local/go/bin:$PATH"
gopath="$(go env GOPATH)"
echo "$(go version) (to replace it: sudo rm -rf /usr/local/go, then rerun)"

step "golangci-lint $GOLANGCI_LINT_VERSION"
if [ ! -x "$gopath/bin/golangci-lint" ]; then
    go install "github.com/golangci/golangci-lint/v2/cmd/golangci-lint@$GOLANGCI_LINT_VERSION"
fi
"$gopath/bin/golangci-lint" version | head -n1

step "Rust $RUST_VERSION (rustup)"
if [ ! -x "$CARGO_BIN/cargo" ]; then
    curl -fsSL https://sh.rustup.rs | sh -s -- -y --no-modify-path --profile minimal --default-toolchain "$RUST_VERSION"
fi
if [ ! -x "$CARGO_BIN/cargo-clippy" ] || ! "$CARGO_BIN/cargo" clippy --version >/dev/null 2>&1 || ! "$CARGO_BIN/cargo" fmt --version >/dev/null 2>&1; then
    "$CARGO_BIN/rustup" component add clippy rustfmt
fi
echo "$("$CARGO_BIN/cargo" --version) (to upgrade it: rustup update)"

if ! "$CARGO_BIN/rustup" target list --installed | grep -qx "$WIN_RUST_TARGET"; then
    "$CARGO_BIN/rustup" target add "$WIN_RUST_TARGET"
fi

step "Java certificates"
# The JDK package can leave Java without a truststore; Gradle then fails with
# "the trustAnchors parameter must be non-empty". The system bundle it is built
# from includes the sandbox proxy's CA.
if [ ! -s /etc/ssl/certs/java/cacerts ]; then
    sudo mkdir -p /etc/ssl/certs/java
    sudo update-ca-certificates -f >/dev/null
fi
if [ -s /etc/ssl/certs/java/cacerts ]; then
    echo "truststore: /etc/ssl/certs/java/cacerts"
else
    echo "Java has no truststore, make build-android would fail" >&2
    exit 1
fi

step "Android SDK ($ANDROID_HOME)"
# Versions come from the CI image, so the two can't drift apart.
android_dockerfile="$ROOT_DIR/docker/Dockerfile.android"
sdkmanager="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
if [ ! -x "$sdkmanager" ]; then
    tools_build="$(sed -n 's/^ARG ANDROID_CMDLINE_TOOLS_BUILD=//p' "$android_dockerfile")"
    tools_sha="$(sed -n 's/^ARG ANDROID_CMDLINE_TOOLS_SHA256=//p' "$android_dockerfile")"
    tmp="$(mktemp -d)"
    curl -fsSL -o "$tmp/tools.zip" "https://dl.google.com/android/repository/commandlinetools-linux-${tools_build}_latest.zip"
    echo "$tools_sha  $tmp/tools.zip" | sha256sum -c -
    unzip -q "$tmp/tools.zip" -d "$tmp"
    mkdir -p "$ANDROID_HOME/cmdline-tools"
    mv "$tmp/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"
    rm -rf "$tmp"
fi
mapfile -t sdk_packages < <(grep -oE '"(platform-tools|platforms;[^"]+|build-tools;[^"]+)"' "$android_dockerfile" | tr -d '"' | sort -u)
[ "${#sdk_packages[@]}" -gt 0 ] || { echo "no SDK packages found in $android_dockerfile" >&2; exit 1; }
missing_sdk=()
for p in "${sdk_packages[@]}"; do
    [ -f "$ANDROID_HOME/${p//;//}/package.xml" ] || missing_sdk+=("$p")
done
if [ "${#missing_sdk[@]}" -gt 0 ]; then
    # `yes` dies of SIGPIPE when sdkmanager is done, which pipefail would report.
    (yes || true) | JAVA_HOME="$ANDROID_JAVA_HOME" "$sdkmanager" --sdk_root="$ANDROID_HOME" --licenses >/dev/null
    JAVA_HOME="$ANDROID_JAVA_HOME" "$sdkmanager" --sdk_root="$ANDROID_HOME" --install "${missing_sdk[@]}" >/dev/null
fi
echo "installed: ${sdk_packages[*]}"

step "Sandbox environment"
add_env ORBITAL_DEV_DATA "$DATA_ROOT"
add_env DATABASE_PATH "$DATA_ROOT/backend/orbital.db"
add_env DATA_DIR "$DATA_ROOT/backend"
add_env LIVEKIT_NODE_IP 127.0.0.1
add_env ANDROID_HOME "$ANDROID_HOME"
old_line="export ANDROID_JAVA_HOME=$OLD_ANDROID_JAVA_HOME"
if grep -qxF "$old_line" "$ENV_FILE" 2>/dev/null; then
    # Rewritten in place: /etc isn't writable, so `sed -i` can't make its temp file.
    kept="$(grep -vxF "$old_line" "$ENV_FILE" || true)"
    printf '%s\n' "$kept" >"$ENV_FILE"
fi
add_env ANDROID_JAVA_HOME "$ANDROID_JAVA_HOME"

# The harness ignores PATH changes in the env file; link into a dir already on PATH.
for t in node npm npx corepack; do link_tool "$node_bin/$t"; done
link_tool "$pnpm_bin"
link_tool "$gopath/bin/golangci-lint"
for t in rustup cargo rustc rustdoc cargo-clippy clippy-driver cargo-fmt rustfmt; do link_tool "$CARGO_BIN/$t"; done
# LiveKit's build script looks for `clang++`.
for t in clang clang++; do ln -sf "/usr/bin/$t-$CLANG_VERSION" "$BIN_DIR/$t"; done
echo "link: clang, clang++ -> clang $CLANG_VERSION"

if [ ! -x /usr/local/bin/docker-compose ]; then
    printf '#!/bin/sh\nexec docker compose "$@"\n' | sudo tee /usr/local/bin/docker-compose >/dev/null
    sudo chmod +x /usr/local/bin/docker-compose
    echo "shim: /usr/local/bin/docker-compose -> docker compose"
fi

# Interactive shells (`bash -l`, a terminal in the VM). The pnpm installer
# adds its own block; completions are fine here, never in the env file.
add_bashrc 'unset NPM_CONFIG_PREFIX' 'unset NPM_CONFIG_PREFIX'
add_bashrc 'nvm.sh' 'export NVM_DIR="$HOME/.nvm"; [ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"'
add_bashrc '/usr/local/go/bin' 'export PATH="$PATH:/usr/local/go/bin:$HOME/go/bin"'
add_bashrc '.cargo/' 'export PATH="$PATH:$HOME/.cargo/bin"'
add_bashrc 'export DISABLE_TELEMETRY=1'
add_bashrc 'export DISABLE_ERROR_REPORTING=1'
add_bashrc 'export CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1'
add_bashrc 'export DISABLE_FEEDBACK_COMMAND=1'

step "Project dependencies (make install)"
export PATH="$BIN_DIR:$PATH"
make -C "$ROOT_DIR" install

step "Playwright Chromium (for orbital-visual-check; make test-e2e-docker brings its own)"
(cd "$ROOT_DIR/frontend" && pnpm exec playwright install --with-deps chromium 2>&1 | tail -n1)

step "Tool check"
missing=0
for t in node pnpm go docker docker-compose golangci-lint cargo c++ clang++ x86_64-w64-mingw32-gcc java sqlite3; do
    if p="$(command -v "$t")"; then
        echo "  ok       $t ($p)"
    else
        echo "  MISSING  $t"
        missing=1
    fi
done

step "Docker disk (/var/lib/docker): the e2e image needs ~15G"
df -h /var/lib/docker 2>/dev/null | tail -n1 || true
avail_gb="$(df -BG --output=avail /var/lib/docker 2>/dev/null | tail -n1 | tr -dc '0-9' || true)"
if [ -n "$avail_gb" ] && [ "$avail_gb" -lt 15 ]; then
    echo "  WARNING: only ${avail_gb}G free; recreate the sandbox with a bigger Docker disk (docs/DEVELOPMENT.md)"
fi

echo
echo "Next: make meili-up garage-up && docker compose -f docker-compose.dev.yml up -d livekit && make build"
[ "$blocked" -eq 0 ] || echo "Some hosts are blocked by the sandbox firewall (see above)."
exit "$missing"
