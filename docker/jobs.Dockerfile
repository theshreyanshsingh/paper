# syntax=docker/dockerfile:1.6
FROM oven/bun:1.3.5 AS base
WORKDIR /app

FROM base AS deps
COPY package.json bun.lock turbo.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/jobs/package.json apps/jobs/
RUN bun install --frozen-lockfile

FROM deps AS build
COPY packages packages
COPY apps/jobs apps/jobs
COPY tsconfig.json* ./
RUN bunx turbo run build --filter=@paper/shared --filter=@paper/jobs

FROM oven/bun:1.3.5 AS runner
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/apps/jobs/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/jobs/package.json ./
CMD ["bun", "run", "dist/main.js"]
