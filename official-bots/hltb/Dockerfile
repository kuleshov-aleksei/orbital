# Official bot: HowLongToBeat. Build context: official-bots/ (the bot imports
# the shared client ../orbitalbot-go through a replace directive).
#   docker build -f official-bots/hltb/Dockerfile official-bots
FROM golang:1.27-alpine AS builder

# Release quality gate, as in docker/Dockerfile.backend (same version).
COPY --from=golangci/golangci-lint:v2.15.0-alpine /usr/bin/golangci-lint /usr/bin/golangci-lint

WORKDIR /src
COPY orbitalbot-go/go.mod orbitalbot-go/go.sum* ./orbitalbot-go/
COPY hltb/go.mod hltb/go.sum ./hltb/
WORKDIR /src/hltb
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY orbitalbot-go/ /src/orbitalbot-go/
COPY hltb/ /src/hltb/
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache \
    golangci-lint run ./... && cd ../orbitalbot-go && golangci-lint run ./...

ARG VERSION=dev
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache \
    CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/hltb .

FROM alpine:3.24
RUN apk --no-cache add ca-certificates
COPY --from=builder /out/hltb /usr/local/bin/hltb
# nobody: no root, no writable files needed (the container runs read-only).
USER 65534:65534
ENTRYPOINT ["/usr/local/bin/hltb"]
