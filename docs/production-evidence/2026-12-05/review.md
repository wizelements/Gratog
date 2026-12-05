# Diff challenge — 2026-12-05

This is the implementer's separate review pass, **not independent reviewer approval**. Independent review remains a release gate; Linux CI is an independent execution environment, not a human review.

Reviewed against PR #121 base ac8827f4b5a5f573d6557f06d5c401c269d79a68:

- Only runtime change is `lib/square-live-inventory.js`, a read-only adapter. No API destination/version changes; redirect following disabled. No catalog/stock/payment write added.
- Normalized timestamp uses strict valid calendar/time plus explicit offset, canonical UTC with nine fractional digits. Same-instant disagreements remain `conflict`; newer dated evidence supersedes older conflict. Any unorderable timestamp poisons only that variation for this read. No stock TTL inferred from last-change time.
- Negative counts remain non-purchasable. Whole decimal units such as `1.00000` are supported; fractional bottles, non-strings, coercions and unsafe integers are rejected. Explicit parent ITEM counts cannot act as variation stock. Missing object type is retained for existing provider/test compatibility; requested IDs must still be certified before payment.
- Existing consumers checked: Square menu audit marks any non-`reported` status unverified; checkout selected-variation validator requires `reported` plus safe whole quantity; direct catalog emits null quantity for invalid/conflict. No new permissive fallback.
- Malformed top-level/page payloads, provider error arrays, repeated cursors and pagination exhaustion throw without returning partial stock. Old API 2026-09-16 stays pinned. No retry loop or additional network request introduced.
- Existing Vitest assertions unchanged; only formerly incomplete timestamps in fixtures now follow the provider's RFC 3339 schema. New dependency-free suite tests actual read adapter plus existing payment admission function, permutations, page splits and repeated rows. A fake fetch is not a real Square delivery or a transactional database test.
- No persistence schema changed, hence no migration/down migration for this delta. The inherited observation-index migration and full Mongo/Turso restore/reverse-delta gates remain open.
- Branch-specific Vercel disable key affects only `ehla/gratog-reconciliation-20261205`; existing production settings retained. Current Vercel git documentation checked before edit.

Known inherited release blockers: catalog sync stale snapshot can overwrite stock/verification; webhook receipt compound key is not uniquely enforced here; event claims are not single-flight; store invalidation is read-then-write; payment holds are not atomic across the actual runtime ledger and POS; production authority is unresolved. No release or no-oversell certification follows from this patch. No UI/mobile/notification/fulfillment E2E is claimed.

Residual limitation of this patch: provider read timeouts use existing route infrastructure; no new measured latency SLO. One undated row can reduce availability for its SKU until the next clean read. This is deliberate conservative handling; verify real provider responses in protected staging before release.
