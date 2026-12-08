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
