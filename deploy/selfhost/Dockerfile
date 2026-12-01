# syntax=docker/dockerfile:1.7
# Built from the repository root.
#
# The API and web app image (the default target):
#   docker compose -f deploy/selfhost/docker-compose.yml build
# NEXT_PUBLIC_* values and the URLs in the web app's CSP are fixed at build
# time, so the image is built for one domain from deploy/selfhost/.env.
#
# The Linux CLI tarball for `paradev hosts add-wsl --cli-tarball`:
#   docker build -f deploy/selfhost/Dockerfile --target cli-dist \
#     --output type=local,dest=deploy/selfhost/cli .

FROM oven/bun:1.4.3 AS bun

FROM node:22-bookworm-slim AS deps
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx \
	&& apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates curl git python3 make g++ \
	&& rm -rf /var/lib/apt/lists/*
WORKDIR /repo
ENV CI=1 \
	ELECTRON_SKIP_BINARY_DOWNLOAD=1 \
	PUPPETEER_SKIP_DOWNLOAD=1 \
	NEXT_TELEMETRY_DISABLED=1 \
	NODE_OPTIONS=--max-old-space-size=6144
COPY . .
RUN bun install --frozen-lockfile

FROM deps AS cli-build
RUN cd packages/cli && bun run scripts/build-dist.ts --target=linux-x64

FROM scratch AS cli-dist
COPY --from=cli-build /repo/packages/cli/dist/superset-linux-x64.tar.gz /

FROM deps AS build
RUN --mount=type=secret,id=selfhost_env,target=/repo/.env \
	bunx dotenv -e /repo/.env -- \
	bunx turbo run build --filter=@superset/api --filter=@superset/web --env-mode=loose

FROM node:22-bookworm-slim AS runtime
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates openssl \
	&& rm -rf /var/lib/apt/lists/*
WORKDIR /repo
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build /repo /repo
