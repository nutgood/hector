# syntax=docker/dockerfile:1.10
FROM --platform=$BUILDPLATFORM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS build
ARG TARGETARCH
WORKDIR /src
COPY package.json bun.lock ./
COPY apps/.gitkeep apps/
COPY apps/mobile/package.json apps/mobile/
COPY apps/cli/package.json apps/cli/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/protocol/package.json packages/protocol/
COPY packages/testkit/package.json packages/testkit/
COPY packages/agent-core/package.json packages/agent-core/
COPY services/api/package.json services/api/
RUN bun install --frozen-lockfile --production --ignore-scripts
COPY packages/ packages/
COPY services/ services/
COPY tsconfig.json tsconfig.base.json ./
RUN case "$TARGETARCH" in \
      amd64) arch=x64 ;; \
      arm64) arch=arm64 ;; \
      *) echo "unsupported TARGETARCH: $TARGETARCH" >&2; exit 1 ;; \
    esac && \
    bun build --compile --minify --sourcemap --target="bun-linux-${arch}" services/api/src/main.ts --outfile /out/hector-server
COPY packages/db/migrations /out/migrations

FROM --platform=$BUILDPLATFORM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS web
WORKDIR /src
COPY package.json bun.lock ./
COPY apps/.gitkeep apps/
COPY apps/mobile/package.json apps/mobile/
COPY apps/cli/package.json apps/cli/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/protocol/package.json packages/protocol/
COPY packages/testkit/package.json packages/testkit/
COPY packages/agent-core/package.json packages/agent-core/
COPY services/api/package.json services/api/
RUN bun install --frozen-lockfile --ignore-scripts
COPY apps/ apps/
COPY packages/ packages/
COPY tsconfig.json tsconfig.base.json ./
RUN cd apps/mobile && bunx expo export -p web --output-dir /out/web

FROM build AS cli
COPY apps/cli/ apps/cli/
RUN case "$TARGETARCH" in \
      amd64) arch=x64 ;; \
      arm64) arch=arm64 ;; \
      *) echo "unsupported TARGETARCH: $TARGETARCH" >&2; exit 1 ;; \
    esac && \
    bun build --compile --minify --target="bun-linux-${arch}" apps/cli/src/main.ts --outfile /out/hector

FROM debian:12-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS hector-sandbox
LABEL org.opencontainers.image.source="https://github.com/nutgood/hector" org.opencontainers.image.title="hector-sandbox"
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates curl git python3 jq bash && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd --gid 10001 hector && \
    useradd --uid 10001 --gid 10001 --home-dir /workspace --no-create-home --shell /bin/bash hector && \
    install -d -o 10001 -g 10001 /workspace
COPY --from=cli /out/hector /usr/local/bin/hector
USER 10001:10001
WORKDIR /workspace
ENTRYPOINT ["/usr/local/bin/hector"]
CMD ["runner", "run", "--sandbox"]

FROM gcr.io/distroless/cc-debian12:nonroot@sha256:9dac0a79194e45a7da0158a9c6da57b217585af0786db3845d1f0ec1a0dd182f
LABEL org.opencontainers.image.source="https://github.com/nutgood/hector" org.opencontainers.image.title="hector-server"
COPY --from=build /out/hector-server /app/hector-server
COPY --from=build /out/migrations /app/migrations
# the compiled binary cannot resolve migrations relative to a source tree
ENV HECTOR_MIGRATIONS_DIR=/app/migrations
COPY --from=web /out/web /app/web
ENV HECTOR_WEB_DIR=/app/web
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/app/hector-server"]
CMD ["serve"]
