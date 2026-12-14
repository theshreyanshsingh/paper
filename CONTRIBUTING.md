# Contributing to Paper

Thank you for your interest in contributing. Paper is licensed under the GNU Affero General Public License v3.0 only (AGPL-3.0-only). By contributing, you agree that your contributions are licensed under the same terms.

## Development setup

- [Bun](https://bun.sh) 1.3+ (primary package manager; lockfile `bun.lock`)
- Node.js 20+ (for some tooling; Workers/Next use Node-compatible runtimes)
- Optional: Docker (see `docs/self-hosting.md`)

```bash
bun install
cp .env.example .env
# Optional: Postgres + Redis — see `docs/self-hosting.md`
docker compose up -d postgres redis
bun run migrate:pg
bun dev
```

## Conventions

- **TypeScript** with `strict` mode; **no** `class` in first-party `src` (use functions and factory functions).
- **D1 SQL** lives in `apps/workers/migrations` — not ORM-driven schema.
- **Zod** for API and event payload validation in `packages/shared` where possible.

## Pull requests

- Describe the change and link issues.
- Run `bun run lint`, `bun run typecheck`, and `bun run test` before opening a PR.
- For security issues, do not open a public issue; see `SECURITY.md`.
