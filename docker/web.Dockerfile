# syntax=docker/dockerfile:1.6
FROM oven/bun:1.3.5 AS base
WORKDIR /app

# Every workspace manifest + the lockfile (see jobs.Dockerfile for why all of them are needed).
FROM base AS manifests
COPY . .
RUN find . -type f ! -name package.json ! -name bun.lock ! -name turbo.json -delete \
  && find . -type d -empty -delete

FROM base AS deps
COPY --from=manifests /app ./
RUN bun install --frozen-lockfile --filter '@paper/web'

FROM deps AS build
COPY packages packages
COPY apps/web apps/web
# `next build` runs through scripts/run-with-root-env.mjs (no .env in the image: it loads nothing).
COPY scripts scripts
COPY tsconfig.json* ./
RUN bunx turbo run build --filter=@paper/shared --filter=@paper/web

FROM node:20-bookworm-slim AS runner
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
