# AGENTS.md

Instructions for every human and AI contributor to Emtido. `CLAUDE.md` and
`GEMINI.md` are symlinks to this file; edit only this one.

Emtido (operated by Parmeon LLC, d/b/a Emtido) publishes deterministic,
source-linked total-cost-of-ownership comparisons. **v1 scope:** US wireless
plans (≤ 24 plans across ≤ 10 carriers), the "Free Phone Trap" device TCO, and
bundled streaming perks. Anything outside that scope needs an explicit decision
first.

## Stack and commands

Astro 7 (static output for Cloudflare Pages, no adapter, no SSR), TypeScript
(strictest), Tailwind CSS 4, Preact islands, Zod 4, Vitest, ESLint 10.

| Command | What it does |
| --- | --- |
| `npm run check` | The full gate: `astro sync && tsc --noEmit`, `validate:data`, `check:snapshots`, ESLint, Vitest, `astro build`. Must pass before every push. |
| `npm run check:freshness` | Fails if any non-example record has `offer_ends_at <= today + 3d` or `verified_at` older than 30 days. Runs daily in CI. Add `-- --now=<ISO>` to simulate a date. |
| `npm run validate:data` | Strict Zod validation of `data/us/**` plus cross-file rules. |
| `npm run snapshot:create -- --id=<slug> --title="…"` | Captures an immutable study snapshot and appends its hash to `SHA256SUMS`. |

## Layout

```
data/us/wireless-plans/{carrier}/{plan}.json   plan id = file name, carrier = folder
data/us/phones/{maker}/{model}.json            evergreen slug = file name, maker = folder
data/us/streaming-perks/{service}.json         id = file name
data/us/taxes/state-wireless-taxes.json        per-state taxes
data/us/snapshots/*.json + SHA256SUMS          immutable, hash-locked study snapshots
affiliates/us/wireless.json                    outbound links (outside public/)
src/schemas/                                   .strict() Zod schemas (single source of truth)
src/engines/wireless-tco.ts                    pure, deterministic TCO + perk solver
src/state/household.ts                         shared household state, URL serializer, attribution
src/components/OutboundCta.tsx                 the ONLY importer of affiliates/**
src/components/LiveFigure.tsx, EngineTable.tsx hydrated islands with SSR fallback
src/components/calculators/                    calculator islands, StudyDiffBanner, .ics generator
scripts/                                       validate-data, check-freshness, snapshot tooling
tests/                                         Vitest
tests/fixtures/bill-audits/                    anonymized bill fixtures, checked by tests/bill-audits.test.ts (format in its README)
```

## Data schemas (`src/schemas/`)

Every object schema is `.strict()`: unknown keys fail validation, and so do
`npm run check` and `astro build`. Never loosen a schema to make data fit; fix
the data or change the schema on purpose, with tests.

**Every record** requires `source_url` (https) and `verified_at` (`YYYY-MM-DD`,
the date a human checked the figure against the source). Synthetic fixtures set
`"example": true`: they're never presented as real offers, never eligible for
Top Winner, and skipped by `check:freshness`.

**Wireless plan** (`WirelessPlan`):
- `fcc_label_url`: the FCC broadband facts label. Required.
- `host_network`: `att | tmobile | verizon`. `plan_type`: `postpaid | prepaid`.
- `requires_port_in`: boolean. `lines: { min, max }`.
- Prices are **total monthly price for N lines** keyed `"1"…"12"`, before autopay, fees and taxes. Every line count in `lines.min..max` must be priced.
  - `monthly_rate_by_count`: the advertised price.
  - `offer_ends_at`: when the advertised deal stops being available to sign up for. It must carry a timezone (`Z` or `±HH:MM`); offset-less timestamps are rejected. It is a **separate** concept from intro pricing.
  - `intro_months` + `intro_monthly_rate_by_count`: intro pricing after sign-up. Both or neither.
  - `standard_monthly_rate_by_count`: the price after the promo. A `.superRefine()` **requires** it whenever any promo field exists.
- `taxes_included`, `fees_included` (per plan). `carrier_monthly_fee_per_line` must be 0 when `fees_included`. `activation_fee_per_line`.
- `autopay_discount_per_line: { ach, debit, credit }`: all three are required (use 0 where it doesn't apply).
- `port_in_discount_per_line` (optional): a monthly per-line discount for households that switch carriers, for as long as the line stays active (Verizon's Switch discount). Applied before tax, only when the household ports in.
- `prepay_schedules: [{ term_months, total_by_count, first_term_only }]`. A `first_term_only` (new-customer) schedule may price only some line counts; renewal schedules together must price every count. The engine picks the first term with the lowest total over the horizon.
- Data-quality floor: `high_speed_data_gb`, `priority_data_gb`, `hotspot_high_speed_gb` (number or `"unlimited"`), `hotspot_throttled_kbps` (int or null).
- `perks`: a discriminated union on `mode`:
  - `included`: `{ service_id, perk_scope: household|per_line, min_lines? }`
  - `paid_addon`: `{ service_id, perk_scope, price_per_month }`
  - `pick_budget`: `{ picks_budget, picks_budget_scope: household|per_line, perk_scope, options: [{ service_id, pick_cost: 1-4 }] }`
  - Pick options plus paid add-ons are capped at **9 per plan**, so the exact solver visits at most 2⁹ = 512 states.

**Phone** (`Phone`): `slug` is **evergreen** (letters and hyphens only, no years
or model numbers). `model_name` may contain numbers but is never used in URLs.
`device_promos[]` hold `eligible_plan_ids` (each must exist and belong to the
promo's carrier), `trade_in_delivery: instant | monthly_credits`,
`total_credit`, `credit_months`, `financing_months`, `down_payment`, optional
`retail_price` (the carrier's price when it differs from `unlocked_msrp`; the carrier path
finances and taxes it), optional `offer_ends_at`, and a structured
`unlock_policy: { min_days_active, requires_paid_off, source_url, verified_at }`.

**State taxes**: `states.{CODE}: { combined_fed_state_local_pct, state_flat_911_fee_per_line, sales_tax_pct }`.

**Study snapshot**: household inputs, input file hashes, engine version and ranked results. It is immutable once committed (see Anti-staleness).

## Engine (`src/engines/wireless-tco.ts`)

- Pure and deterministic: no I/O, no `Date.now()`, no randomness. The sign-up instant arrives as `asOf`. All money is integer cents internally.
- Month by month: service price (intro, cliff, or standard if the offer has expired), autopay by method, carrier fees, activation, taxes and per-line 911 fees, device financing, credits, sales tax on the full retail price, and the remaining device balance paid off at the end of the horizon. Credits still owed at the horizon are reported as forfeited.
- The perk solver is exact: it enumerates every subset of pick options and paid add-ons, and values only services the household wants, at standalone retail price.
- Ranking: `total_net_of_perks`, then `total_cash`, then carrier, then plan id. Input order never matters.
- Any change to engine output must update the tests deliberately and bump `ENGINE_VERSION`.

## Rule: commission isolation (4 layers)

Commissions must never influence rankings, figures, inclusion, or eligibility.

1. **Location.** `affiliates/` lives at the repo root, **outside `public/`**. `validate:data` fails if anything affiliate-related appears under `public/`.
2. **Schemas.** `.strict()` Zod on every `data/us/**` file, so no commission or affiliate field can enter public data.
3. **ESLint.** `no-restricted-imports` plus `no-restricted-syntax` in `eslint.config.js` block static imports, re-exports, `import()` (literal, template or variable), `import.meta.glob` (affiliates patterns and root or parent sweeps), `require()` and `new URL()` references to `affiliates/**` **anywhere in `src/**`** except `src/components/OutboundCta.tsx`. `tests/affiliate-boundary.test.ts` proves each case is blocked.
4. **Vitest ranking invariance.** `tests/ranking-invariance.test.ts` renders `EngineTable` under several affiliate configurations and asserts identical order and figures. It also walks the import graph of the engine, state, schemas and lib to prove none of them reaches `affiliates/`.

`OutboundCta` is a leaf: it receives an already-ranked plan and chooses only the link target. Sponsored links use `rel="sponsored noopener noreferrer"` with a visible disclosure. Never add an exception to the ESLint rule.

## Rule: public-repo privacy

This repository is public.
- All Vitest bill-audit fixtures **must** be synthetic or fully anonymized, with zero PII, and set `"synthetic": true`. `tests/fixture-privacy.test.ts` scans `tests/fixtures/**` for emails, phone numbers, long digit runs (account numbers, IMEIs), street addresses, and images or PDFs.
- **Never commit** competitor teardowns, verification screenshots, private strategy notes, real customer bills, or credentials. Keep them out of the repo entirely. `.gitignore` blocks common locations (`private/`, `teardowns/`, `screenshots/`, `verification/`, `*.private.md`), but that's only a backstop.

## Rule: anti-staleness

- **Zero AI prose verdicts.** Don't write "X is the best plan" or any other generated judgement. Rankings come only from the engine.
- Comparison pages render every promo-sensitive figure through the `<LiveFigure />` or `<EngineTable />` Preact islands. Never hardcode a price, total or rank in page prose or Markdown.
- Flagship Study prose may cite **only** figures in an immutable, hash-locked `data/us/snapshots/*.json`, and must render `<StudyDiffBanner />` next to it. The banner recomputes live and discloses every difference.
- Snapshots are append-only. CI verifies `SHA256SUMS` and, on PRs, that no lock line from the base branch changed or disappeared. To revise a study, create a new snapshot.

## Rule: client-runtime freshness

Static HTML is built once and served for weeks, so freshness is evaluated **in the browser** inside Preact islands (`useClientNow` → `Date.now()`), using `src/lib/freshness.ts`:
- `Date.now() > Date.parse(offer_ends_at)` → the offer has ended. The engine prices standard rates and the UI says so.
- `verified_at` age > **21 days** → amber "Re-verifying" badge.
- `verified_at` age > **45 days** → excluded from Top Winner.

The CI gate is stricter: `check:freshness` fails at > 30 days or when an offer ends within 3 days, so humans re-verify before users ever see amber.

## Rule: attribution and evergreen slugs

- On landing, `captureAttributionOnLanding` (in `BaseLayout`) reads `utm_source`, `utm_medium` and the external referrer **origin** (never its path), registers them as **cookieless** session properties (PostHog `register_for_session` with memory persistence, if loaded), then removes the `utm_*` params with `history.replaceState`.
- "Copy link" (`buildShareUrl`) emits the page path, the household state params, and **only** `?utm_source=share&utm_medium=receipt`. All other incoming params are dropped.
- Never hardcode phone model years or numbers in URLs. URLs use evergreen slugs (enforced by `EvergreenSlug`).

## CI

- `.github/workflows/check.yml` (PR and push to main): `npm ci` then `npm run check`.
- `.github/workflows/freshness.yml` (daily and manual): `npm run check:freshness`.
- Zero repository secrets. `permissions: contents: read`. `persist-credentials: false`. Every third-party action is pinned to a full commit SHA. No AI actions. No auto-merge.

## Contribution checklist

- [ ] `npm run check` passes locally.
- [ ] Every new or changed figure has `source_url` (plus `fcc_label_url` for plans) and a fresh `verified_at`.
- [ ] No affiliate import outside `OutboundCta.tsx`, and no new ESLint exceptions.
- [ ] No hardcoded promo-sensitive numbers in prose. No AI verdicts.
- [ ] No PII, screenshots, teardowns or private notes.
