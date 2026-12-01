# syntax=docker/dockerfile:1.7
#
# The Watchfire DM: house keepers who tend fires so the world never goes quiet. Its own image, so
# it's deployed (or not) apart from the door. Build from the repo root:
#
#   docker build -f apps/dm/Dockerfile -t watchfire-dm .
#
# or `docker compose -f compose.dm.yaml build`. The image runs one bundled file on Node.

# --- build: install, bundle the DM into one file ------------------------------------------------
# Always on the machine doing the build: what it makes is plain JavaScript, the same for every
# platform, so an arm64 image is built without emulation.
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS build
WORKDIR /src
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json packages/core/
COPY apps/cli/package.json apps/cli/
COPY apps/door/package.json apps/door/
COPY apps/dm/package.json apps/dm/
COPY apps/dashboard/package.json apps/dashboard/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile
COPY . .
RUN pnpm -C apps/dm run build && mkdir /data

# --- run ------------------------------------------------------------------------------------
FROM node:24-bookworm-slim
ENV NODE_ENV=production \
    TZ=UTC \
    WATCHFIRE_DM_HOME=/data
WORKDIR /app
COPY --from=build /src/apps/dm/dist/ ./
# Its cast's wallets and its memory, sealed with the master key: a volume, so they outlive the
# container. Lose them and the DM starts again with a new cast.
COPY --from=build --chown=node:node /data /data
USER node
VOLUME /data
HEALTHCHECK --interval=1m --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "dm.mjs", "health"]
CMD ["node", "dm.mjs"]
