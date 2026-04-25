# Landing page parity (paperclip.ing)

Reference: [https://paperclip.ing](https://paperclip.ing) for **layout rhythm**, not for proprietary assets.

## Checklist (Paper marketing)

- [x] Hero (large type, CTA, GitHub, docs)
- [x] Onboarding: D1 + R2 via Worker bindings, with local Postgres/Redis and optional Minio documented in `docs/self-hosting.md` / `docs/docker.md`
- [x] Testimonial grid
- [x] 3-step “Manage X not Y” section
- [x] Bento feature grid
- [x] Deep-dive feature spotlights
- [x] Open source triad
- [x] Under the hood
- [x] Differentiation
- [x] FAQ
- [x] Final CTA

## Theme (current)

- **Light / pure white** background (`#ffffff`), **Instrument Serif** via `next/font/google` (requires `weight: '400'`), monospace code blocks use **JetBrains Mono**.
- Accent green (`--paper-accent`) for links and primary CTAs on white.

## A11y

- Semantic headings; sufficient contrast on white
- `prefers-reduced-motion` respected in any future motion

## Do not copy

- Logos, illustrations, and proprietary screenshots from Paperclip or third parties. Paper uses its own name and content.
