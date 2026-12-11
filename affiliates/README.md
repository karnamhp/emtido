# affiliates/

Outbound link configuration. Stage 0: intentionally empty.

- Lives **outside `public/`** so it is never served as a static file.
- May be imported **only** by `src/components/OutboundCta.tsx`. ESLint fails the
  build for any other import, dynamic import, `import.meta.glob`, `require`, or
  `new URL(...)` reference to this folder.
- Never affects rankings. `tests/ranking-invariance.test.ts` proves rankings are
  identical no matter what this file contains.

See AGENTS.md → "Commission isolation".
