# Bill-audit fixtures

**Synthetic only.** Every fixture here must be invented or fully anonymized:
no real names, addresses, cities, ZIP codes, phone numbers, account numbers,
IMEIs, emails, dates of birth or screenshots. Every file must set
`"synthetic": true`. `tests/fixture-privacy.test.ts` enforces this.

Never commit the bill itself (PDF, image or text export). Transcribe the
amounts below by hand and keep the original out of the repository. A bill
that belongs to someone else needs their consent first.

## Format

One JSON file per bill, validated by `tests/bill-audit-fixture.ts` and checked
by `tests/bill-audits.test.ts`, which prices the same household with the engine
and compares the bill month line by line.

| Field | Meaning |
| --- | --- |
| `synthetic` | Always `true`. |
| `origin` | `invented` (made up) or `anonymized` (amounts from a real bill, identifiers removed). An anonymized bill must use a real plan. |
| `description` | One line, no identifying details. |
| `plan_id` | Plan id under `data/us/wireless-plans`. |
| `plan_overrides` | Optional. Plan fields to replace before pricing, e.g. a legacy monthly rate. The merged plan must still pass `WirelessPlan`. |
| `lines`, `state`, `autopay`, `is_port_in` | The household. State only, never a city or ZIP. |
| `signed_up_on` | Sign-up date (`YYYY-MM-DD`), used as the engine's `asOf`. |
| `bill_month` | Which bill since sign-up (1 = first). Use a full month, not a prorated first bill. |
| `line_items` | Service charges only, as printed: `plan_charges`, `autopay_discount` (negative), `switch_discount` (negative, default 0), `carrier_fees`, `taxes_and_911` (every government tax and surcharge summed). Leave out device installments, device credits, add-ons and one-time charges. |
| `total_due` | Sum of the line items above, not the bill's grand total when it includes devices. |
| `taxes_tolerance` | Allowed dollar difference on `taxes_and_911` and `total_due` (default 0.01), because the engine uses a state-average tax rate. |
| `known_gaps` | `[{ field, engine, reason }]` where the engine is known to differ from the bill. The engine's value is pinned, so a gap that closes or moves fails the test until the fixture is updated. |
