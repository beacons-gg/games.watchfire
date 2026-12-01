# syntax=docker/dockerfile:1.7
#
# The Watchfire SSH door. Build from the repo root:
#
#   docker build -f apps/door/Dockerfile -t watchfire-door .
#
# or `docker compose build` with compose.yaml. The image runs one bundled file on Node: no
# node_modules at run time.

# --- build: install, bundle the door into one file, build the website -----------------------------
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
RUN pnpm -C apps/door run build && pnpm -C apps/dashboard run build && mkdir /data

# --- run ------------------------------------------------------------------------------------
FROM node:24-bookworm-slim
ENV NODE_ENV=production \
    FORCE_COLOR=3 \
    TZ=UTC \
    WATCHFIRE_DOOR_HOME=/data \
    WATCHFIRE_DOOR_PORT=2222 \
    WATCHFIRE_WEB_ROOT=/app/web
WORKDIR /app
COPY --from=build /src/apps/door/dist/ ./
COPY --from=build /src/apps/dashboard/dist/ ./web/
# The door keeps its data in Postgres (WATCHFIRE_DOOR_DATABASE_URL), or else in files in /data,
# a volume, so a plain `docker run` doesn't lose its keepers with the container.
COPY --from=build --chown=node:node /data /data
USER node
VOLUME /data
# 2222: the game, over ssh. 8080: the website (the game explained, and its world live).
EXPOSE 2222 8080
# Is it taking calls? On the ssh port, or the website's when it runs alone (WATCHFIRE_DOOR_PORT=0).
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "door.mjs", "health"]
CMD ["node", "door.mjs"]
