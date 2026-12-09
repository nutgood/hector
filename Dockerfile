# syntax=docker/dockerfile:1.10
FROM --platform=$BUILDPLATFORM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS build
ARG TARGETARCH
WORKDIR /src
COPY package.json bun.lock ./
COPY apps/.gitkeep apps/
COPY apps/mobile/package.json apps/mobile/
COPY apps/web/package.json apps/web/
COPY apps/cli/package.json apps/cli/
COPY packages/client/package.json packages/client/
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
COPY apps/web/package.json apps/web/
COPY apps/cli/package.json apps/cli/
COPY packages/client/package.json packages/client/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/protocol/package.json packages/protocol/
COPY packages/testkit/package.json packages/testkit/
COPY packages/agent-core/package.json packages/agent-core/
COPY services/api/package.json services/api/
RUN bun install --frozen-lockfile --ignore-scripts
COPY apps/web/ apps/web/
COPY packages/ packages/
COPY third-party-licenses/ third-party-licenses/
COPY tsconfig.json tsconfig.base.json ./
RUN cd apps/web && bunx vite build --outDir /out/web --emptyOutDir

FROM build AS cli
COPY apps/cli/ apps/cli/
RUN case "$TARGETARCH" in \
      amd64) arch=x64 ;; \
      arm64) arch=arm64 ;; \
      *) echo "unsupported TARGETARCH: $TARGETARCH" >&2; exit 1 ;; \
    esac && \
    bun build --compile --minify --target="bun-linux-${arch}" apps/cli/src/main.ts --outfile /out/hector

FROM --platform=$BUILDPLATFORM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS playwright-mcp
WORKDIR /opt/hector/playwright-mcp
RUN echo '{"private":true,"dependencies":{"@playwright/mcp":"0.0.86","playwright":"1.66.0-alpha-2026-11-18","playwright-core":"1.66.0-alpha-2026-11-18"}}' > package.json && \
    bun install --production --ignore-scripts --linker hoisted && \
    rm -f package.json bun.lock

FROM nixos/nix:2.31.2@sha256:29fc5fe207f159ceb0143c25c19c774062fee02ce5eda118f3067547b3054894 AS nix-static
# cache.nixos.org has pkgsStatic.nix at this revision, so nothing compiles here
RUN out=$(nix --extra-experimental-features 'nix-command flakes' build --no-link --print-out-paths \
      github:NixOS/nixpkgs/b6018f87da91d19d0ab4cf979885689b469cdd41#pkgsStatic.nix | grep -v -- -man$) && \
    mkdir /out && cp -L "$out/bin/nix" /out/nix && chmod 755 /out/nix && /out/nix --version

FROM debian:12-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS hector-sandbox
LABEL org.opencontainers.image.source="https://github.com/nutgood/hector" org.opencontainers.image.title="hector-sandbox"
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates curl wget git python3 python3-pip python3-venv jq bash \
      ripgrep zip unzip xz-utils procps file less gnupg sqlite3 ffmpeg && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd --gid 10001 hector && \
    useradd --uid 10001 --gid 10001 --home-dir /workspace --no-create-home --shell /bin/bash hector && \
    install -d -o 10001 -g 10001 /workspace
COPY --from=playwright-mcp /opt/hector/playwright-mcp /opt/hector/playwright-mcp
COPY --from=cli /out/hector /usr/local/bin/hector
COPY --from=nix-static /out/nix /usr/local/bin/nix
# store = local: with auto, a fresh empty /nix makes nix fall back to a chroot store under ~/.local/share/nix, which cannot run binaries
RUN chmod 755 /usr/local/bin/nix && \
    install -d /etc/nix && \
    printf 'experimental-features = nix-command flakes\nstore = local\nsandbox = false\nbuild-users-group =\nauto-optimise-store = true\n' > /etc/nix/nix.conf && \
    printf '{"flakes":[{"from":{"id":"nixpkgs","type":"indirect"},"to":{"owner":"NixOS","repo":"nixpkgs","rev":"b6018f87da91d19d0ab4cf979885689b469cdd41","type":"github"}}],"version":2}\n' > /etc/nix/registry.json && \
    install -d -o 10001 -g 10001 /nix
# the root filesystem is read-only, so installs go to the user site and bun's global dir in the /workspace volume
RUN printf '[global]\nuser = true\nbreak-system-packages = true\n' > /etc/pip.conf && \
    printf '#!/bin/sh\nBUN_BE_BUN=1 exec /usr/local/bin/hector "$@"\n' > /usr/local/bin/bun && \
    printf '#!/bin/sh\nBUN_BE_BUN=1 exec /usr/local/bin/hector x "$@"\n' > /usr/local/bin/bunx && \
    ln -s bun /usr/local/bin/node && \
    chmod 755 /usr/local/bin/bun /usr/local/bin/bunx
ENV PATH=/workspace/.nix-profile/bin:/workspace/.local/bin:/workspace/.bun/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
ENV HECTOR_PLAYWRIGHT_MCP=/opt/hector/playwright-mcp/node_modules/@playwright/mcp/cli.js \
    PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright
# Playwright's debian12 chromium library list, without its xvfb and font-pack extras
RUN apt-get update && \
    apt-get install -y --no-install-recommends fonts-liberation libfontconfig1 libasound2 libatk-bridge2.0-0 \
      libatk1.0-0 libatspi2.0-0 libcairo2 libcups2 libdbus-1-3 libdrm2 libgbm1 libglib2.0-0 libnspr4 libnss3 \
      libpango-1.0-0 libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2 && \
    rm -rf /var/lib/apt/lists/* && \
    BUN_BE_BUN=1 hector "$HECTOR_PLAYWRIGHT_MCP" install-browser --only-shell chromium && \
    ln -s "$(find "$PLAYWRIGHT_BROWSERS_PATH" -name chrome-headless-shell -type f)" /usr/local/bin/chrome-headless-shell && \
    /usr/local/bin/chrome-headless-shell --version && \
    rm -rf /tmp/*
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
COPY integrations/ /app/integrations/
ENV HECTOR_INTEGRATIONS_DIR=/app/integrations
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/app/hector-server"]
CMD ["serve"]
