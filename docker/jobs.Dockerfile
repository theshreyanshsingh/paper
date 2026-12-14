# syntax=docker/dockerfile:1.6
FROM oven/bun:1.3.5 AS base
WORKDIR /app

# Every workspace manifest + the lockfile, nothing else. `bun install --frozen-lockfile` checks the
# lockfile against *all* workspaces, so they must all be present (copying only some made Bun want
# to rewrite bun.lock). This stage changes only when a manifest changes, so installs stay cached.
FROM base AS manifests
COPY . .
RUN find . -type f ! -name package.json ! -name bun.lock ! -name turbo.json -delete \
  && find . -type d -empty -delete

# Build dependencies for jobs (+ @paper/shared). Bun uses its isolated layout: packages live in
# /app/node_modules/.bun and each workspace gets its own node_modules of symlinks.
FROM base AS deps
COPY --from=manifests /app ./
RUN bun install --frozen-lockfile --filter '@paper/jobs'

FROM deps AS build
COPY packages packages
COPY apps/jobs apps/jobs
COPY tsconfig.json* ./
RUN bunx turbo run build --filter=@paper/shared --filter=@paper/jobs

# Production-only dependencies, same layout.
FROM base AS prod-deps
COPY --from=manifests /app ./
RUN bun install --frozen-lockfile --filter '@paper/jobs' --production

FROM oven/bun:1.3.5 AS runner
ENV NODE_ENV=production
WORKDIR /app
# Keep the monorepo layout so the workspace symlinks resolve.
COPY --from=prod-deps /app ./
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/jobs/dist ./apps/jobs/dist
WORKDIR /app/apps/jobs
CMD ["bun", "dist/main.js"]
